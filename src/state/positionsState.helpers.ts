// ============================================================================
// FILE: src/state/positionsState.helpers.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Pure ledger reconciliation, deduplication, equivalence, and cache-signature
//   helpers for `positionsState.ts`:
//     1. `isTerminalPositionUpdate(dto)`: Detects closed/removed position DTOs
//        from Contract v3 `close_reason` values (`SL`, `TP`, `STOP OUT`,
//        `NETTING CLOSE`, `NETTING REVERSE`), `closed === true`, positive
//        `time_close`, or terminal lifecycle event/status strings.
//     2. `dedupePositionsById`, `arePositionListsEquivalent`, and
//        `buildOpenPositionsCacheSignature`: Deduplicate tickets, preserve
//        row/array reference identities when unchanged so React subscribers skip
//        re-renders, and compute a tick-insensitive cache signature so
//        AsyncStorage writes happen only on structural ledger changes.
//     3. `hasPositionPresenceConverged`: Checks whether an optimistic position
//        has been authoritatively confirmed by a full REST snapshot
//        (`clientCreatedAt === undefined`) or removed.
//     4. `buildMergedPositions(currentPositions, dtos, options)`: Merges full
//        REST snapshots or incremental WebSocket batches into `currentPositions`
//        in $O(N)$ time, preserving recent optimistic opens (`clientCreatedAt`)
//        and recent SL/TP modifications (`clientModifiedAt`) while evicting
//        terminal tickets and sorting newest-first.
// ============================================================================

// Domain model for an open trading position.
import type { PositionItem } from '../domain/tradingModels';

// Position DTO mapper and symbol validity helpers.
import {
  UNKNOWN_POSITION_SYMBOL,
  isRenderablePositionSymbol,
  mapPositionToItem,
} from './positionsMapper';

// Normalized uppercase lifecycle state/event strings that indicate a position is closed or removed.
const TERMINAL_POSITION_STATES = new Set([
  'CLOSED',
  'CLOSE',
  'POSITION CLOSE',
  'POSITION CLOSED',
  'POSITION CLOSE BY',
  'CLOSED BY',
  'CLOSE BY',
  'SL HIT',
  'TP HIT',
  'SL TRIGGERED',
  'TP TRIGGERED',
  'STOP LOSS HIT',
  'TAKE PROFIT HIT',
  'POSITION SL HIT',
  'POSITION TP HIT',
  'POSITION STOP LOSS HIT',
  'POSITION TAKE PROFIT HIT',
  'STOP OUT',
  'POSITION STOP OUT',
  'REMOVED',
  'DELETED',
]);

/** `close_reason` values sent with `position_closed` (normalized). */
const TERMINAL_CLOSE_REASONS = new Set([
  'SL',
  'TP',
  'STOP LOSS',
  'TAKE PROFIT',
  'SL HIT',
  'TP HIT',
  'SL TRIGGERED',
  'TP TRIGGERED',
  'STOP OUT',
  'NETTING CLOSE',
  'NETTING REVERSE',
]);

// Finds the position in `positions` whose `id` matches `dto`'s ticket/id field.
export function findExistingPosition(positions: PositionItem[], dto: any): PositionItem | undefined {
  const incomingId = dto?.ticket ?? dto?.position_ticket ?? dto?.position_id ?? dto?.order_ticket ?? dto?.id;
  if (incomingId !== undefined && incomingId !== null) {
    return positions.find((position) => String(position.id) === String(incomingId));
  }

  return undefined;
}

// Normalizes an event/status/reason string to uppercase words separated by single spaces.
export function normalizeLifecycleState(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/[._-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

// Returns `true` if `dto` represents a closed, stopped-out, or removed position.
export function isTerminalPositionUpdate(dto: any): boolean {
  if (!dto || typeof dto !== 'object') {
    return false;
  }

  const source = dto as Record<string, unknown>;

  // Contract v3: SL/TP hits, stop-outs and netting closes arrive as
  // `position_closed` rows carrying `close_reason`. A row with a known close
  // reason is terminal even when the event name was stripped from it.
  if (TERMINAL_CLOSE_REASONS.has(normalizeLifecycleState(source.close_reason))) {
    return true;
  }

  if (source.closed === true) {
    return true;
  }

  const isPositiveTimestamp = (value: unknown): boolean => {
    if (typeof value === 'number') {
      return Number.isFinite(value) && value > 0;
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!trimmed || trimmed === '0') {
        return false;
      }

      const numeric = Number(trimmed);
      if (Number.isFinite(numeric)) {
        return numeric > 0;
      }

      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) && parsed > 0;
    }

    return false;
  };

  if (
    isPositiveTimestamp(source.time_close) ||
    isPositiveTimestamp(source.closed_at) ||
    isPositiveTimestamp(source.close_time) ||
    isPositiveTimestamp(source.closeTime)
  ) {
    return true;
  }

  // Gateway close frames (e.g. NATS position_closed / binary 0x3A) carry
  // `volume_remaining: 0` or `volume: 0` even when status/action was omitted.
  // Only treat `volume: 0` as terminal when no alternate volume alias carries
  // a positive open lot size (e.g. `volume_lots`, `opened_volume`, `lots`).
  const hasExplicitZeroRemainingVolume =
    source.volume_remaining !== undefined &&
    source.volume_remaining !== null &&
    source.volume_remaining !== '' &&
    Number.isFinite(Number(source.volume_remaining)) &&
    Number(source.volume_remaining) <= 0;
  if (hasExplicitZeroRemainingVolume) {
    return true;
  }

  const hasPositiveAlternateVolume = [
    source.volume_lots,
    source.opened_volume,
    source.volume_current,
    source.volume_remaining,
    source.lots,
    source.quantity,
    source.qty,
    source.size,
  ].some((candidate) => (
    candidate !== undefined &&
    candidate !== null &&
    candidate !== '' &&
    Number.isFinite(Number(candidate)) &&
    Number(candidate) > 0
  ));

  const hasExplicitZeroVolume =
    !hasPositiveAlternateVolume &&
    source.volume !== undefined &&
    source.volume !== null &&
    source.volume !== '' &&
    Number.isFinite(Number(source.volume)) &&
    Number(source.volume) <= 0;
  if (hasExplicitZeroVolume) {
    return true;
  }

  return [
    source.status,
    source.state,
    source.position_state,
    source.positionStatus,
    source.action,
    source.event,
    source.type,
  ].some((value) => TERMINAL_POSITION_STATES.has(normalizeLifecycleState(value)));
}

// Extracts the trimmed ticket/position ID string from `dto`, or `null` if absent.
function resolveIncomingPositionId(dto: unknown): string | null {
  if (!dto || typeof dto !== 'object') {
    return null;
  }

  const source = dto as Record<string, unknown>;
  const value =
    source.ticket ??
    source.position_ticket ??
    source.position_id ??
    source.closed_ticket ??
    source.order_ticket ??
    source.id;
  if (value === null || value === undefined) {
    return null;
  }

  const id = String(value).trim();

  return id || null;
}

// Returns `true` when switching from a non-null `currentLogin` to a different `nextLogin`.
export function shouldClearPositionsForLoginSwitch(
  currentLogin: string | null,
  nextLogin: string,
): boolean {
  return Boolean(currentLogin && currentLogin !== nextLogin);
}

// Options controlling optimistic preservation windows and incremental merge behavior in `buildMergedPositions`.
type BuildMergedPositionsOptions = {
  // How long (ms) to preserve an unconfirmed optimistic position (`clientCreatedAt`) across full snapshots.
  preserveOptimisticMs?: number;

  // How long (ms) to preserve an optimistic SL/TP edit (`clientModifiedAt`) before accepting older server values.
  preserveModifiedMs?: number;

  // When `true` (incremental WS batches), keeps existing positions that are absent from `dtos`.
  preserveMissingExisting?: boolean;

  // Optional ticket IDs whose 60s optimistic `clientCreatedAt` retention must be bypassed
  // on an authoritative REST snapshot (e.g. a newly opened trade that hit a tight SL/TP).
  bypassOptimisticPreserveIds?: ReadonlySet<string>;

  // When `true` alongside `preserveMissingExisting: false` (e.g. authoritative WS
  // `positions_snapshot`), remove absent tickets immediately instead of holding closed
  // ghosts for 60s under `clientCreatedAt`.
  clearClientCreatedAtOnAbsence?: boolean;
};

// Compares two monotonic `stateVersion` values (supports numeric and 64-bit integer strings without 53-bit loss).
const compareRemotePositionStateVersions = (
  incoming: string | number | undefined,
  existing: string | number | undefined,
): number | null => {
  if (incoming === undefined || incoming === null || existing === undefined || existing === null) {
    return null;
  }
  const a = String(incoming).trim();
  const b = String(existing).trim();
  if (!a || !b) return null;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const strip = (s: string) => s.replace(/^0+(?=\d)/, '');
    const sa = strip(a);
    const sb = strip(b);
    if (sa.length !== sb.length) return sa.length > sb.length ? 1 : -1;
    if (sa === sb) return 0;
    return sa > sb ? 1 : -1;
  }
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return na === nb ? 0 : na > nb ? 1 : -1;
  }
  return null;
};

// Returns true when an incoming server position carries a strictly newer `stateVersion`
// or `timeUpdate` than `existing`, allowing remote SL/TP updates from WebTerminal or
// another device to override the local 10s `clientModifiedAt` lock immediately.
const hasStrictlyNewerRemoteVersionOrUpdate = (
  incoming: PositionItem,
  existing: PositionItem,
): boolean => {
  const versionCmp = compareRemotePositionStateVersions(
    incoming.stateVersion,
    existing.stateVersion,
  );
  if (versionCmp !== null && versionCmp > 0) {
    return true;
  }

  const incomingTimeUpdate = incoming.timeUpdate;
  if (
    typeof incomingTimeUpdate === 'number' &&
    Number.isFinite(incomingTimeUpdate) &&
    incomingTimeUpdate > 0
  ) {
    const incomingMs = incomingTimeUpdate > 4.2e10 ? incomingTimeUpdate : incomingTimeUpdate * 1000;
    if (
      typeof existing.timeUpdate === 'number' &&
      Number.isFinite(existing.timeUpdate) &&
      existing.timeUpdate > 0
    ) {
      const existingMs = existing.timeUpdate > 4.2e10 ? existing.timeUpdate : existing.timeUpdate * 1000;
      if (incomingMs > existingMs) {
        return true;
      }
    } else if (existing.clientModifiedAt && incomingMs > existing.clientModifiedAt) {
      return true;
    }
  }

  return false;
};

// Deduplicates `positions` by trimmed `id`, keeping the first occurrence of each ID.
export function dedupePositionsById<T extends Pick<PositionItem, 'id'>>(positions: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];

  for (const position of positions) {
    const key = String(position.id ?? '').trim();
    if (!key) {
      unique.push(position);
      continue;
    }

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    unique.push(position);
  }

  return unique;
}

// Returns `true` if `position` has a non-empty `id` and a valid, non-placeholder `symbol`.
function isRenderablePosition(position: PositionItem): boolean {
  return (
    String(position.id ?? '').trim().length > 0 &&
    isRenderablePositionSymbol(position.symbol) &&
    position.symbol !== UNKNOWN_POSITION_SYMBOL
  );
}

// Performs a shallow `Object.is` property comparison between two `PositionItem` objects.
export const arePositionItemsShallowEqual = (a: PositionItem, b: PositionItem): boolean => {
  if (a === b) {
    return true;
  }

  const aKeys = Object.keys(a) as Array<keyof PositionItem>;
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }

  for (const key of aKeys) {
    if (!Object.is(a[key], (b as Record<string, unknown>)[key as string])) {
      return false;
    }
  }

  return true;
};

// Returns `true` if `current` and `next` have the same length and every row is shallowly equal in order.
export function arePositionListsEquivalent(
  current: PositionItem[],
  next: PositionItem[],
): boolean {
  if (current === next) {
    return true;
  }

  if (current.length !== next.length) {
    return false;
  }

  for (let index = 0; index < next.length; index += 1) {
    if (!arePositionItemsShallowEqual(current[index], next[index])) {
      return false;
    }
  }

  return true;
}

// Identity-keyed signature cache. Position arrays are treated as immutable
// snapshots (a changed ledger arrives as a new array), so the array reference
// itself is a safe cache key and dead snapshots are released automatically.
const openPositionsCacheSignatures = new WeakMap<PositionItem[], string>();

/**
 * Builds the identity used to decide whether the recoverable open-position
 * ledger needs another AsyncStorage write. Live currentPrice / pnl ticks are
 * intentionally excluded: they are immediately stale after a cold start and
 * are replaced by the next broker update. Everything that describes the
 * position itself remains included so opens, closes, partial closes, costs,
 * SL/TP edits, and optimistic convergence are persisted promptly.
 */
export function buildOpenPositionsCacheSignature(positions: PositionItem[]): string {
  const cachedSignature = openPositionsCacheSignatures.get(positions);
  if (cachedSignature !== undefined) {
    return cachedSignature;
  }

  if (positions.length === 0) {
    openPositionsCacheSignatures.set(positions, '0:0:0');
    return '0:0:0';
  }

  // Streaming dual 32-bit FNV-1a: two independent hashes are advanced code
  // unit by code unit (h1 uses the standard FNV offset basis 2166136261 and
  // prime 16777619; h2 uses a second offset basis and prime). Fields are
  // picked one at a time into a plain string, so no temporary row objects
  // are built per position. Each field mixes its length before its code
  // units and a terminator after them, keeping field boundaries unambiguous.
  let h1 = 2166136261;
  let h2 = 0x1f2be47c;

  for (let index = 0; index < positions.length; index += 1) {
    const position = positions[index];

    for (let field = 0; field < 13; field += 1) {
      let fieldValue = '';

      if (field === 0) {
        fieldValue = String(position.id);
      } else if (field === 1) {
        fieldValue = String(position.symbol);
      } else if (field === 2) {
        fieldValue = position.side === 'sell' ? 'sell' : 'buy';
      } else if (field === 3) {
        fieldValue = String(Number(position.volume) || 0);
      } else if (field === 4) {
        fieldValue = String(Number(position.openPrice) || 0);
      } else if (field === 5) {
        fieldValue = String(Number(position.swap) || 0);
      } else if (field === 6) {
        fieldValue = String(Number(position.commission) || 0);
      } else if (field === 7) {
        fieldValue = String(position.pnlReported);
      } else if (field === 8) {
        fieldValue = String(position.openTime);
      } else if (field === 9) {
        fieldValue = String(Number(position.sl) || 0);
      } else if (field === 10) {
        fieldValue = String(Number(position.tp) || 0);
      } else if (field === 11) {
        fieldValue =
          (typeof position.clientCreatedAt === 'number' &&
          Number.isFinite(position.clientCreatedAt)
            ? String(position.clientCreatedAt)
            : null) ?? 'n';
      } else {
        fieldValue =
          (typeof position.clientModifiedAt === 'number' &&
          Number.isFinite(position.clientModifiedAt)
            ? String(position.clientModifiedAt)
            : null) ?? 'n';
      }

      h1 = Math.imul(h1 ^ fieldValue.length, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ fieldValue.length, 0x85ebca6b) >>> 0;

      for (let characterIndex = 0; characterIndex < fieldValue.length; characterIndex += 1) {
        const code = fieldValue.charCodeAt(characterIndex);
        h1 = Math.imul(h1 ^ code, 16777619) >>> 0;
        h2 = Math.imul(h2 ^ code, 0x85ebca6b) >>> 0;
      }

      h1 = Math.imul(h1 ^ 0xff, 16777619) >>> 0;
      h2 = Math.imul(h2 ^ 0xff, 0x85ebca6b) >>> 0;
    }
  }

  const signature = `${positions.length}:${h1.toString(16)}:${h2.toString(16)}`;
  openPositionsCacheSignatures.set(positions, signature);
  return signature;
}

// Returns `true` once `positionId` is authoritatively confirmed open (`expectedPresence: true`) or absent (`false`).
export function hasPositionPresenceConverged(
  positions: PositionItem[],
  positionId: string | number,
  expectedPresence: boolean,
): boolean {
  const matchingPosition = positions.find(
    (position) => String(position.id) === String(positionId),
  );

  // A locally inserted row still carries clientCreatedAt. Its presence proves
  // only that the optimistic paint worked, not that authoritative REST has
  // caught up. Full-ledger confirmation clears that marker.
  return expectedPresence
    ? Boolean(matchingPosition && matchingPosition.clientCreatedAt === undefined)
    : matchingPosition === undefined;
}

// Compares two ticket IDs deterministically (numeric ascending when both are integer strings,
// else lexicographical ascending) so positions sharing the same `openTime` never shuffle across
// partial WebSocket ticks or randomized REST map-iteration snapshots.
export function comparePositionIdsAscending(leftId: unknown, rightId: unknown): number {
  const left = String(leftId ?? '').trim();
  const right = String(rightId ?? '').trim();
  if (left === right) {
    return 0;
  }

  const leftDigits = /^\d+$/.test(left);
  const rightDigits = /^\d+$/.test(right);
  if (leftDigits && rightDigits) {
    const leftNorm = left.replace(/^0+(?=\d)/, '');
    const rightNorm = right.replace(/^0+(?=\d)/, '');
    if (leftNorm.length !== rightNorm.length) {
      return leftNorm.length < rightNorm.length ? -1 : 1;
    }
    if (leftNorm !== rightNorm) {
      return leftNorm < rightNorm ? -1 : 1;
    }
  }

  return left < right ? -1 : 1;
}

// Deterministic comparator sorting positions newest `openTime` first, with a stable ticket-ID
// tie-breaker so rows opened in the same second stay locked in place on every live tick/poll.
export function comparePositionsNewestFirst(
  a: Pick<PositionItem, 'id' | 'openTime'>,
  b: Pick<PositionItem, 'id' | 'openTime'>,
  openTimeMsA?: number,
  openTimeMsB?: number,
): number {
  const rawA = openTimeMsA ?? Date.parse(a.openTime);
  const rawB = openTimeMsB ?? Date.parse(b.openTime);
  const timeA = Number.isFinite(rawA) ? rawA : 0;
  const timeB = Number.isFinite(rawB) ? rawB : 0;
  if (timeB !== timeA) {
    return timeB - timeA;
  }

  return comparePositionIdsAscending(a.id, b.id);
}

// Merges incoming position `dtos` with `currentPositions`, preserving unchanged row/array identities.
export function buildMergedPositions(
  currentPositions: PositionItem[],
  dtos: any[],
  options: BuildMergedPositionsOptions = {},
): PositionItem[] {
  const preserveOptimisticMs = options.preserveOptimisticMs ?? 60000;
  const preserveModifiedMs = options.preserveModifiedMs ?? 10000;

  // A full snapshot can contain thousands of rows. Index once instead of
  // scanning the whole ledger twice for every incoming position. Keep the
  // first occurrence, matching the previous Array.find behavior.
  const currentById = new Map<PositionItem['id'], PositionItem>();
  const currentByIncomingId = new Map<string, PositionItem>();
  for (const position of currentPositions) {
    if (!currentById.has(position.id)) currentById.set(position.id, position);
    const incomingId = String(position.id);
    if (!currentByIncomingId.has(incomingId)) currentByIncomingId.set(incomingId, position);
  }

  // Collect IDs of any terminal (closed/stopped-out) rows in `dtos`.
  const terminalPositionIds = new Set(
    dtos
      .filter(isTerminalPositionUpdate)
      .map(resolveIncomingPositionId)
      .filter((id): id is string => Boolean(id)),
  );

  // Map all non-terminal DTOs (ignoring orphan `'pnl'` ticks for unknown tickets) into `PositionItem` rows.
  const mapped = dtos
    .filter((dto) => !isTerminalPositionUpdate(dto))
    .filter((dto) => {
      const updateKind = String(dto?.update_kind ?? dto?.updateKind ?? '')
        .trim()
        .toLowerCase();

      if (updateKind !== 'pnl') return true;
      const incomingId = dto?.ticket ?? dto?.position_ticket ?? dto?.position_id ?? dto?.order_ticket ?? dto?.id;

      return incomingId != null && currentByIncomingId.has(String(incomingId));
    })
    .map((dto) => {
      const incomingId = dto?.ticket ?? dto?.position_ticket ?? dto?.position_id ?? dto?.order_ticket ?? dto?.id;

      return mapPositionToItem(
        dto,
        incomingId == null ? undefined : currentByIncomingId.get(String(incomingId)),
        { preserveMissingProtection: options.preserveMissingExisting === true },
      );
    })
    .filter(isRenderablePosition);

  const now = Date.now();
  const mappedIds = new Set(mapped.map((position) => position.id));

  // Identify existing positions that were not present in `mapped` and were not marked terminal.
  const missingCurrentPositions = currentPositions.filter(
    (position) =>
      isRenderablePosition(position)
      && !mappedIds.has(position.id)
      && !terminalPositionIds.has(String(position.id)),
  );

  // Retain unconfirmed optimistic positions within `preserveOptimisticMs` even on full snapshots,
  // unless the ticket was explicitly confirmed crossed by live SL/TP and absent from authoritative REST.
  const bypassOptimisticPreserveIds = options.bypassOptimisticPreserveIds;
  const optimisticPositions = options.clearClientCreatedAtOnAbsence
    ? []
    : missingCurrentPositions.filter((position) => {
        if (bypassOptimisticPreserveIds?.has(String(position.id))) {
          return false;
        }

        const clientCreatedAt = position.clientCreatedAt ?? 0;
        if (!clientCreatedAt || preserveOptimisticMs <= 0) return false;

        const ageMs = now - clientCreatedAt;
        const isRecent = ageMs >= 0 && ageMs < preserveOptimisticMs;

        return isRecent;
      });

  const preservedMissingPositions = options.preserveMissingExisting
    ? missingCurrentPositions
    : optimisticPositions;

  // Reconcile each mapped position against its prior `existing` row, preserving recent SL/TP edits and row references.
  const mergedMapped = mapped.map((mappedPosition) => {
    const existing = currentById.get(mappedPosition.id);
    const { clientCreatedAt: mappedClientCreatedAt, ...confirmedPosition } = mappedPosition;

    // Incremental websocket batches must not clear the post-order convergence
    // marker. The next partial/empty batch could otherwise remove the new row
    // before the authoritative REST ledger has caught up. Full snapshots keep
    // the existing behavior and clear the marker once they confirm the ticket.
    const retainedClientCreatedAt = options.preserveMissingExisting
      ? existing?.clientCreatedAt ?? mappedClientCreatedAt
      : undefined;

    if (existing?.clientModifiedAt) {
      const modAgeMs = now - existing.clientModifiedAt;
      const remoteSupersedesLocalEdit = hasStrictlyNewerRemoteVersionOrUpdate(
        confirmedPosition,
        existing,
      );
      if (modAgeMs >= 0 && modAgeMs < preserveModifiedMs && !remoteSupersedesLocalEdit) {
        const next = {
          ...confirmedPosition,
          ...(retainedClientCreatedAt !== undefined
            ? { clientCreatedAt: retainedClientCreatedAt }
            : {}),
          sl: existing.sl,
          tp: existing.tp,
          clientModifiedAt: existing.clientModifiedAt,
        };

        return arePositionItemsShallowEqual(existing, next) ? existing : next;
      }

      if (remoteSupersedesLocalEdit) {
        const next = {
          ...confirmedPosition,
          ...(retainedClientCreatedAt !== undefined
            ? { clientCreatedAt: retainedClientCreatedAt }
            : {}),
          clientModifiedAt: undefined,
        };
        return arePositionItemsShallowEqual(existing, next) ? existing : next;
      }
    }

    const next = {
      ...confirmedPosition,
      ...(retainedClientCreatedAt !== undefined
        ? { clientCreatedAt: retainedClientCreatedAt }
        : {}),
      clientModifiedAt: existing?.clientModifiedAt,
    };

    // A changed row must not invalidate every other row's selector/memo.
    return existing && arePositionItemsShallowEqual(existing, next) ? existing : next;
  });

  // Combine preserved and newly mapped positions, deduplicate by ID, and sort newest-first by `openTime`.
  const merged = dedupePositionsById([...preservedMissingPositions, ...mergedMapped]);

  // Parse timestamps once per row rather than twice per sort comparison, with a deterministic
  // ticket-ID tie-breaker so equal-timestamp positions never jump or reorder on WS ticks / REST polls.
  const openTimes = new Map(merged.map((position) => {
    const parsed = Date.parse(position.openTime);
    return [position, Number.isFinite(parsed) ? parsed : 0] as const;
  }));
  merged.sort((a, b) => comparePositionsNewestFirst(a, b, openTimes.get(a), openTimes.get(b)));

  // Refresh polls usually return the same ledger. Keeping the previous array
  // identity lets every subscribed screen (retained tabs, warmed action
  // routes) skip re-rendering instead of reconciling on each 3s poll.
  return arePositionListsEquivalent(currentPositions, merged) ? currentPositions : merged;
}
