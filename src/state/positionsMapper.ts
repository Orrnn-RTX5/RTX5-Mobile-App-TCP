// ============================================================================
// FILE: src/state/positionsMapper.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Normalizes raw open-position DTOs from REST (`GET /positions/{login}`) and
//   WebSocket (`positions_snapshot`, `position_update`, `pnl` fast-path frames)
//   into canonical `PositionItem` domain objects:
//     1. `normalizeStateVersion` / `compareStateVersions`: Parses and compares
//        64-bit integer state versions (`bigint`, `number`, or decimal string)
//        without precision loss so out-of-order updates are ignored.
//     2. `isRenderablePositionSymbol(symbol)`: Rejects blank and placeholder
//        symbol strings (`'undefined'`, `'null'`, `'nan'`, `'unknown'`,
//        `'unknow'`, `'n/a'`, `'--'`, `'---'`).
//     3. `mapPositionToItem(dto, existing, options)`:
//        - Enforces `stateVersion` and `priceTimeMsc` monotonicity against
//          `existing`.
//        - Provides a fast path for `updateKind === 'pnl'` ticks that updates
//          only `currentPrice`, `pnl` (`profit + existing.swap + existing.commission`),
//          `margin`, `priceTimeMsc`, and `stateVersion`.
//        - Resolves net `pnl` (`baseProfit + swap + commission`), protection
//          levels (`sl`, `tp`), ISO `openTime`, and deterministic fallback IDs.
// ============================================================================

// Domain model representing a normalized open trading position.
import type { PositionItem } from '../domain/tradingModels';

// Canonical symbol normalizer (uppercases and trims instrument symbols).
import { normalizeSymbol } from '../domain/symbols';

// Safe numeric parser for backend numbers and numeric strings.
import { readBackendNumber } from '../utils/accountCurrency';

// Sentinel symbol assigned when neither the incoming DTO nor `existing` has a valid symbol.
export const UNKNOWN_POSITION_SYMBOL = 'UNKNOWN';

// Parses `value` into a finite number, or returns `undefined`.
function toFiniteNumber(value: unknown): number | undefined {
  return readBackendNumber(value);
}

// Normalizes a `bigint`, non-negative integer `number`, or decimal digits string into a canonical decimal string.
export function normalizeStateVersion(value: unknown): string | undefined {
  if (typeof value === 'bigint') {
    return value >= 0n ? value.toString(10) : undefined;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) return undefined;
    return String(value);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return undefined;

    // Strip leading zeros while keeping a single `'0'` if the value is zero.
    return trimmed.replace(/^0+(?=\d)/, '');
  }

  return undefined;
}

// Compares two state versions (`-1` if `a < b`, `0` if equal or incomparable, `1` if `a > b`).
export function compareStateVersions(a: unknown, b: unknown): number {
  const normA = normalizeStateVersion(a);
  const normB = normalizeStateVersion(b);
  if (normA === undefined || normB === undefined) return 0;
  if (normA === normB) return 0;

  // Longer decimal digit strings represent larger positive integers.
  if (normA.length !== normB.length) {
    return normA.length < normB.length ? -1 : 1;
  }

  return normA < normB ? -1 : 1;
}

// Trims `value` and returns `undefined` if blank or a known placeholder sentinel string.
function toCleanString(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') {
    return undefined;
  }

  const trimmed = String(value).trim();
  if (!trimmed) {
    return undefined;
  }

  const normalized = trimmed.toLowerCase();

  // Reject common placeholder/sentinel strings emitted by partial or malformed payloads.
  if (
    normalized === 'undefined' ||
    normalized === 'null' ||
    normalized === 'nan' ||
    normalized === 'unknown' ||
    normalized === 'unknow' ||
    normalized === 'n/a' ||
    normalized === 'na' ||
    normalized === '--' ||
    normalized === '---'
  ) {
    return undefined;
  }

  return trimmed;
}

// Resolves a Stop Loss or Take Profit level from `source`, distinguishing explicit `null`/`''` clears from omitted fields.
function resolveProtectionLevel(
  source: Record<string, unknown>,
  keys: readonly string[],
  existingValue: number | undefined,
  preserveMissing: boolean,
): number {
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) {
      continue;
    }

    const value = source[key];

    // Canonical REST snapshots may use null for an unset SL/TP. Treat an
    // explicit null/blank as a cleared level, while omitted fields in sparse
    // websocket updates continue to preserve the current value.
    if (value === null || value === '') {
      return 0;
    }

    const parsed = toFiniteNumber(value);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  // When the key is omitted, keep `existingValue` on sparse updates or reset to `0` on authoritative snapshots.
  return preserveMissing ? (existingValue ?? 0) : 0;
}

// Options controlling how `mapPositionToItem` handles omitted protection fields (`sl` / `tp`).
type MapPositionOptions = Readonly<{
  preserveMissingProtection?: boolean;
}>;

// Returns `true` if `symbol` is a non-empty, non-sentinel instrument symbol string.
export function isRenderablePositionSymbol(symbol: unknown): boolean {
  return toCleanString(symbol) !== undefined;
}

// Resolves and normalizes the instrument symbol from `source` or `existing`, falling back to `UNKNOWN_POSITION_SYMBOL`.
function resolvePositionSymbol(source: Record<string, unknown>, existing?: PositionItem): string {
  const rawSymbol =
    toCleanString(source.symbol) ??
    toCleanString(source.Symbol) ??
    toCleanString(source.instrument) ??
    toCleanString(source.symbol_name) ??
    toCleanString(existing?.symbol);

  if (!rawSymbol) {
    return UNKNOWN_POSITION_SYMBOL;
  }

  return normalizeSymbol(rawSymbol) || rawSymbol;
}

// Resolves `time_create` or `openTime` (Unix seconds, Unix ms, or ISO string) into an ISO-8601 timestamp string.
function resolveOpenTime(dto: Record<string, unknown>, existing?: PositionItem): string {
  const rawTime = dto.time_create ?? dto.openTime;

  // Handle numeric Unix seconds (`<= 4.2e10`) or Unix milliseconds (`> 4.2e10`).
  if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
    const ms = rawTime > 4.2e10 ? Math.floor(rawTime) : Math.floor(rawTime * 1000);
    const parsed = new Date(ms);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  // Handle ISO-8601 or date string representations.
  if (typeof rawTime === 'string' && rawTime.trim() !== '') {
    const parsed = new Date(rawTime);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  return existing?.openTime ?? new Date().toISOString();
}

// Builds a deterministic fallback position ID when `ticket` / `id` is absent from `dto`.
function buildStableFallbackId(dto: Record<string, unknown>, existing?: PositionItem): string {
  if (existing?.id) {
    return existing.id;
  }

  const symbol = resolvePositionSymbol(dto, existing);
  return `pos_${symbol}_${dto.side || 'na'}_${dto.time_create || dto.openTime || 0}_${dto.volume || 0}_${dto.price_open || dto.openPrice || 0}`;
}

// Maps a raw backend position DTO into a canonical `PositionItem`, merging with `existing` when provided.
export function mapPositionToItem(
  dto: unknown,
  existing?: PositionItem,
  options: MapPositionOptions = { preserveMissingProtection: true },
): PositionItem {
  const source =
    dto && typeof dto === 'object'
      ? (dto as Record<string, unknown>)
      : {};

  // Extract and normalize the incoming state version (`state_version_text`, `state_version`, or `stateVersion`).
  const incomingStateVersion = normalizeStateVersion(
    source.state_version_text ?? source.state_version ?? source.stateVersion,
  );

  // Ignore out-of-order updates whose `stateVersion` is older than `existing.stateVersion`.
  if (
    existing?.stateVersion !== undefined &&
    incomingStateVersion !== undefined &&
    compareStateVersions(incomingStateVersion, existing.stateVersion) < 0
  ) {
    return existing;
  }

  // Extract optional quote price timestamp (`price_time_msc`) and `update_kind`.
  const incomingPriceTimeMsc = toFiniteNumber(source.price_time_msc ?? source.priceTimeMsc);
  const updateKind = toCleanString(source.update_kind ?? source.updateKind)?.toLowerCase();

  // Fast path for incremental `'pnl'` ticks on an existing open position.
  if (updateKind === 'pnl' && existing) {
    // Reject PnL ticks whose quote timestamp moves backward relative to `existing.priceTimeMsc`.
    if (
      incomingPriceTimeMsc !== undefined &&
      existing.priceTimeMsc !== undefined &&
      incomingPriceTimeMsc < existing.priceTimeMsc
    ) {
      return existing;
    }

    // Resolve updated current market price, noting whether this payload
    // actually carried a fresh price alongside any refreshed profit.
    const freshPriceValue = toFiniteNumber(
      source.price_current ?? source.currentPrice ?? source.current_price ?? source.price,
    );
    const hasFreshPrice = freshPriceValue !== undefined;
    const nextCurrentPrice = freshPriceValue ?? existing.currentPrice;

    // Resolve updated raw profit and add `existing.swap` + `existing.commission` to form net `pnl`.
    const explicitPatchProfit = toFiniteNumber(
      source.profit ??
        source.unrealizedPnL ??
        source.unrealized_pnl ??
        source.unrealized_pl ??
        source.pnl ??
        source.pl ??
        source.floating,
    );

    const nextPnl =
      explicitPatchProfit !== undefined
        ? explicitPatchProfit + (existing.swap ?? 0) + (existing.commission ?? 0)
        : existing.pnl;

    // Profit refreshed WITHOUT a matching fresh price leaves a mismatched
    // profit/price pair: keeping the old priceTimeMsc would let downstream
    // calibration pair the new profit with the stale snapshot price. Mark the
    // pairing invalid by clearing priceTimeMsc (live estimators skip
    // calibration for unpaired `'pnl'` snapshots) and never claim a fresh
    // backend price that this payload did not carry.
    const profitRefreshedWithoutPrice = explicitPatchProfit !== undefined && !hasFreshPrice;

    // Backend `ram_mt5_tick_push.go` (`appendTickPnLRow`) emits paired `price_current` + `profit`
    // in `update_kind: "pnl"` frames without `price_time_msc`. Preserve explicit `incomingPriceTimeMsc`
    // when present, and stamp a pairing timestamp when BOTH fresh price and profit arrived together
    // so downstream live P&L calibration recognizes the pair as trusted while unpaired profit-only
    // ticks continue clearing `priceTimeMsc`.
    const pairedPriceTimeMsc =
      !profitRefreshedWithoutPrice
        ? (incomingPriceTimeMsc ??
            (hasFreshPrice && explicitPatchProfit !== undefined
              ? (existing.priceTimeMsc ??
                  toFiniteNumber(source.time_msc ?? source.timestamp_msc ?? source.timestamp) ??
                  Date.now())
              : undefined))
        : undefined;

    const nextMargin = toFiniteNumber(
      source.used_margin ?? source.margin_used ?? source.margin,
    );

    const incomingTimeUpdate = toFiniteNumber(source.time_update ?? source.timeUpdate);
    const merged: PositionItem = {
      ...existing,
      currentPrice: nextCurrentPrice,
      pnl: nextPnl,
      pnlReported: explicitPatchProfit !== undefined ? true : existing.pnlReported,
      pnl_available: true,
      hasBackendProfit: true,
      hasBackendCurrentPrice: hasFreshPrice ? true : (existing.hasBackendCurrentPrice ?? false),
      ...(hasFreshPrice && explicitPatchProfit !== undefined ? { snapshotReceivedAt: Date.now() } : {}),
      ...(nextMargin !== undefined && nextMargin >= 0
        ? { margin: nextMargin, hasBackendMargin: true }
        : {}),
      ...(pairedPriceTimeMsc !== undefined ? { priceTimeMsc: pairedPriceTimeMsc } : {}),
      ...(incomingTimeUpdate !== undefined ? { timeUpdate: incomingTimeUpdate } : {}),
      ...(incomingStateVersion !== undefined
        ? { stateVersion: incomingStateVersion }
        : existing.stateVersion !== undefined
          ? { stateVersion: existing.stateVersion }
          : {}),
      updateKind: 'pnl',
    };

    if (profitRefreshedWithoutPrice) {
      delete merged.priceTimeMsc;
    }

    return merged;
  }

  // Resolve `swap` and `commission` costs, falling back to `existing` or `0`.
  const swap = toFiniteNumber(source.swap ?? source.storage) ?? existing?.swap ?? 0;
  const commission = toFiniteNumber(source.commission) ?? existing?.commission ?? 0;

  // Recover `existing`'s raw base profit (excluding swap and commission) so costs are never double-added.
  const existingBaseProfit = existing
    ? existing.pnl - (existing.swap ?? 0) - (existing.commission ?? 0)
    : 0;

  const explicitProfit = toFiniteNumber(
    source.profit ?? source.unrealizedPnL ?? source.unrealized_pnl ?? source.unrealized_pl,
  );

  const netProfitAlias = toFiniteNumber(source.pnl ?? source.pl ?? source.floating);

  // Detect whether `source` is already a mapped `PositionItem` (whose `.pnl` already includes swap + commission).
  const isAlreadyMappedItem =
    source.openPrice !== undefined &&
    source.currentPrice !== undefined &&
    source.profit === undefined &&
    source.unrealizedPnL === undefined &&
    source.unrealized_pnl === undefined &&
    source.unrealized_pl === undefined;

  const baseProfit =
    explicitProfit ??
    (netProfitAlias !== undefined
      ? (isAlreadyMappedItem ? netProfitAlias - swap - commission : netProfitAlias)
      : existingBaseProfit);

  // Resolve entry price (`openPrice`) and current market price (`currentPrice`).
  const openPrice =
    toFiniteNumber(source.price_open ?? source.openPrice ?? source.open_price) ??
    existing?.openPrice ??
    0;

  const currentPrice =
    toFiniteNumber(source.price_current ?? source.currentPrice ?? source.current_price ?? source.price) ??
    existing?.currentPrice ??
    openPrice;

  // Resolve ticket/position ID string (supporting `position_id` alias alongside `ticket`/`position_ticket`).
  const id = String(
    source.ticket ??
    source.position_ticket ??
    source.position_id ??
    source.order_ticket ??
    source.id ??
    buildStableFallbackId(source, existing),
  );

  // Normalize position direction (`'buy'` or `'sell'`), supporting string `'buy'`/`'sell'`
  // and MT5 numeric action/type enums (`0` = buy, `1` = sell).
  const rawSideCandidate = source.side ?? source.type ?? existing?.side;
  const rawSide = String(rawSideCandidate ?? '').trim().toLowerCase();
  const side =
    rawSide === 'sell' || rawSide === 'short' || rawSide === '1'
      ? 'sell'
      : rawSide === 'buy' || rawSide === 'long' || rawSide === '0'
        ? 'buy'
        : (existing?.side ?? 'buy');
  const symbol = resolvePositionSymbol(source, existing);

  // Resolve optional margin, contract size, state version, time_update, and quote timestamp.
  const margin = toFiniteNumber(source.used_margin ?? source.margin_used ?? source.margin) ?? existing?.margin;
  const contractSize = toFiniteNumber(source.contractSize ?? source.contract_size) ?? existing?.contractSize;
  const stateVersion = incomingStateVersion ?? existing?.stateVersion;
  const timeUpdate = toFiniteNumber(source.time_update ?? source.timeUpdate) ?? existing?.timeUpdate;
  const priceTimeMsc = incomingPriceTimeMsc ?? existing?.priceTimeMsc;

  // Resolve traded lot size across all broker field aliases. Prefer any
  // explicit positive volume so sparse updates carrying `volume: 0` or alias
  // fields (`volume_lots`, `lots`, `volume_current`, `opened_volume`) never
  // zero out an active position's traded lot size.
  const volumeCandidates = [
    source.volume,
    source.volume_lots,
    source.opened_volume,
    source.volume_current,
    source.volume_remaining,
    source.lots,
    source.quantity,
    source.qty,
    source.size,
  ];
  let resolvedVolume: number | undefined;
  let explicitZeroVolume = false;
  for (const candidate of volumeCandidates) {
    const parsed = toFiniteNumber(candidate);
    if (parsed !== undefined) {
      if (parsed > 0) {
        resolvedVolume = parsed;
        break;
      }

      if (parsed === 0) {
        explicitZeroVolume = true;
      }
    }
  }

  const volume =
    resolvedVolume ??
    (existing && Number.isFinite(existing.volume) && existing.volume > 0
      ? existing.volume
      : explicitZeroVolume
        ? 0
        : existing?.volume ?? 0);

  const hasExplicitServerPrice =
    toFiniteNumber(source.price_current ?? source.currentPrice ?? source.current_price ?? source.price) !== undefined;
  const hasExplicitServerProfit =
    toFiniteNumber(
      source.profit ??
        source.unrealizedPnL ??
        source.unrealized_pnl ??
        source.unrealized_pl ??
        source.pnl ??
        source.pl ??
        source.floating,
    ) !== undefined;
  const snapshotReceivedAt =
    hasExplicitServerPrice && hasExplicitServerProfit && source.pnlReported !== false
      ? (toFiniteNumber(source.snapshotReceivedAt) ?? Date.now())
      : existing?.snapshotReceivedAt;

  // Return the complete normalized `PositionItem`.
  return {
    id,
    symbol,
    side,
    volume,
    openPrice,
    currentPrice,
    pnl: baseProfit + swap + commission,
    pnlReported:
      source.pnlReported === false || source.pnl_available === false || source.hasBackendProfit === false
        ? false
        : hasExplicitServerProfit
          ? true
          : existing?.pnlReported ?? false,
    swap,
    commission,
    ...(margin !== undefined && margin >= 0 ? { margin } : {}),
    ...(contractSize !== undefined && contractSize > 0 ? { contractSize } : {}),
    openTime: resolveOpenTime(source, existing),
    sl: resolveProtectionLevel(
      source,
      ['price_sl', 'sl'],
      existing?.sl,
      options.preserveMissingProtection !== false,
    ),
    tp: resolveProtectionLevel(
      source,
      ['price_tp', 'tp'],
      existing?.tp,
      options.preserveMissingProtection !== false,
    ),
    ...(stateVersion !== undefined ? { stateVersion } : {}),
    ...(priceTimeMsc !== undefined ? { priceTimeMsc } : {}),
    ...(timeUpdate !== undefined ? { timeUpdate } : {}),
    ...(snapshotReceivedAt !== undefined ? { snapshotReceivedAt } : {}),
    ...(updateKind !== undefined ? { updateKind } : {}),
    ...(typeof source.pnl_available === 'boolean' ? { pnl_available: source.pnl_available } : {}),
    ...(typeof source.hasBackendProfit === 'boolean' ? { hasBackendProfit: source.hasBackendProfit } : {}),
    ...(typeof source.hasBackendMargin === 'boolean' ? { hasBackendMargin: source.hasBackendMargin } : {}),
    ...(typeof source.hasBackendCurrentPrice === 'boolean'
      ? { hasBackendCurrentPrice: source.hasBackendCurrentPrice }
      : {}),
    clientCreatedAt: existing?.clientCreatedAt,
    clientModifiedAt: existing?.clientModifiedAt,
  };
}
