// ============================================================================
// FILE: src/api/orrnnDemoPublicMarket.ts
// PURPOSE: Provides anonymous public market data (instrument catalog, quote
//          snapshots, historical OHLC candles, and market status) when browsing
//          a verified broker in Guest Mode before logging into a trading account.
//
// WHAT IT DOES IN THE UI:
//   - Powers the Guest Mode Watchlist and Dashboard with real-time/snapshot
//     symbols and quotes (`getOrrnnDemoPublicMarketCatalog`,
//     `getOrrnnDemoPublicQuotePayloads`).
//   - Powers the Guest Mode interactive OHLC Chart across timeframes M1..MN
//     (`getOrrnnDemoPublicCandles`), including automatic fallback to
//     `/api/v1/candles` when `/api/v2/candles` returns empty rows on weekend
//     crypto feeds.
//   - Updates the public market status state (`setPublicMarketStatus('empty')`)
//     and feed availability indicators (`getOrrnnDemoPublicFeedStatus`) so the
//     UI shows accurate empty or offline banners in Guest Mode.
// ============================================================================

// Import symbol normalization helper for case-insensitive lookup indexing.
import { normalizeSymbol } from '../domain/symbols';

// Import strict timeframe normalizer (M1, M5, M15, M30, H1, H4, D1, W1, MN).
import { normalizeTimeframeStrict } from '../domain/candles/core/candles';

// Import anonymous public broker context and fetch helpers.
import { requirePublicBrokerContext, getPublicBrokerContext, publicBrokerFetch, isPublicBrokerContextCurrent, subscribePublicBrokerContext } from '../state/publicBrokerContext';

// Import the bounded loopback bridge readiness wait for guest market reads.
import { isLoopbackBridgeUrl, waitForLoopbackBridgeReady } from '../utils/loopbackBridgeReady';
import { isAbortOrLifecycleSuspensionError } from '../utils/apiLatency';

// Import public market status setter to notify the UI when a broker has no instruments.
import { setPublicMarketStatus } from '../state/publicMarketStatus';

// Re-export public market configuration constants.
export * from '../config/orrnnDemoPublicMarket';

// Mapping from canonical UI/v2 timeframes (M1..MN) to v1 feed timeframe codes ('1m'..'1M').
const TF = { M1: '1m', M5: '5m', M15: '15m', M30: '30m', H1: '1h', H4: '4h', D1: '1d', W1: '1w', MN: '1M' } as const;

// Union of supported v1 public candle timeframe strings ('1m' | '5m' | ... | '1M').
export type OrrnnDemoPublicCandleTimeframe = (typeof TF)[keyof typeof TF];

// Selection descriptor used to check if the app is currently in Guest Mode for a verified public broker.
export type OrrnnDemoPublicMarketSelection = { brokerId: string | null | undefined; isLoggedIn: boolean };

// Joined public catalog containing enabled symbol names, supported timeframes, raw instruments, and initial quotes.
export type OrrnnDemoPublicCatalog = { symbols: string[]; timeframes: OrrnnDemoPublicCandleTimeframe[]; instruments: Record<string, unknown>[]; quotes: Record<string, unknown>[] };

// Normalized response returned to Guest Mode chart consumers when loading public OHLC candles.
export type OrrnnDemoPublicCandlesResponse = { symbol: string; tf: OrrnnDemoPublicCandleTimeframe; count: number; candles: unknown[] };

// Public feed status summary indicating market availability and upstream connectivity.
export type OrrnnDemoPublicFeedStatus = { market_available: boolean; upstream_connected: boolean; feed_auth_required: boolean };

// Extract an array of object rows from a bare array, a nested `{ [key]: [...] }` / `{ data: [...] }` envelope,
// or a symbol-keyed object map (`{ quotes: { EURUSD: { bid, ask, volume } } }`).
export function publicRows(payload: unknown, key: 'instruments' | 'quotes' | 'candles'): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload.filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object' && !Array.isArray(row));
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;

  const nestedCandidate = record[key] ?? record.data ?? (key === 'quotes' ? record.symbols ?? record.ticks ?? record.items : undefined);
  if (nestedCandidate !== undefined && nestedCandidate !== payload) {
    const nestedRows = publicRows(nestedCandidate, key);
    if (nestedRows.length > 0) return nestedRows;
  }

  // Handle symbol-keyed quote maps such as `{ EURUSD: { bid, ask, volume } }`.
  if (key === 'quotes' && typeof record.symbol !== 'string' && typeof record.Symbol !== 'string') {
    const mapped: Record<string, unknown>[] = [];
    for (const [entryKey, entryVal] of Object.entries(record)) {
      if (entryVal && typeof entryVal === 'object' && !Array.isArray(entryVal)) {
        const entryRecord = entryVal as Record<string, unknown>;
        if ('bid' in entryRecord || 'ask' in entryRecord || 'Bid' in entryRecord || 'Ask' in entryRecord || 'volume' in entryRecord || 'tick_volume' in entryRecord || 'tickVolume' in entryRecord || 'tick_count' in entryRecord || 'tickCount' in entryRecord || 'ticks' in entryRecord || 'real_volume' in entryRecord || 'realVolume' in entryRecord) {
          mapped.push({ symbol: entryKey, ...entryRecord });
        }
      }
    }

    if (mapped.length > 0) return mapped;
  }

  return [];
}

// Propagate outer envelope metadata (`source_revision`, `broker_id`, `authority`) from
// `{"type":"snapshot","source_revision":N,"symbols":[...]}` onto child entries when omitted.
const inheritPublicQuoteEnvelope = (
  envelope: Record<string, unknown>,
  items: unknown[],
): unknown[] => {
  const outerSourceRevision = envelope.source_revision ?? envelope.sourceRevision;
  const outerBrokerId = envelope.broker_id ?? envelope.brokerId;
  const outerAuthority = envelope.authority;
  if (outerSourceRevision === undefined && outerBrokerId === undefined && outerAuthority === undefined) {
    return items;
  }
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const entry = item as Record<string, unknown>;
    const needsRevision =
      outerSourceRevision !== undefined &&
      entry.source_revision === undefined &&
      entry.sourceRevision === undefined;
    const needsBroker =
      outerBrokerId !== undefined &&
      entry.broker_id === undefined &&
      entry.brokerId === undefined;
    const needsAuthority = outerAuthority !== undefined && entry.authority === undefined;
    if (!needsRevision && !needsBroker && !needsAuthority) return item;
    return {
      ...entry,
      ...(needsRevision ? { source_revision: outerSourceRevision } : {}),
      ...(needsBroker ? { broker_id: outerBrokerId } : {}),
      ...(needsAuthority ? { authority: outerAuthority } : {}),
    };
  });
};

// Unwrap quote rows from WebSocket/HTTP `snapshot`, `ticks`, `quotes`, bare array, or single-tick payloads for the Guest Watchlist.
export const getOrrnnDemoPublicQuotePayloads = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;

  if (Array.isArray(record.symbols) && record.type === 'snapshot') {
    return inheritPublicQuoteEnvelope(record, record.symbols);
  }
  if (Array.isArray(record.ticks)) {
    return inheritPublicQuoteEnvelope(record, record.ticks);
  }
  if (Array.isArray(record.quotes)) {
    return inheritPublicQuoteEnvelope(record, record.quotes);
  }
  return [payload];
};

// Return true when the user is unauthenticated (Guest Mode) and the selected broker matches the active public broker context.
export const isOrrnnDemoPublicMarketSelection = ({ isLoggedIn, brokerId }: OrrnnDemoPublicMarketSelection) =>
  !isLoggedIn && Boolean(brokerId) && getPublicBrokerContext()?.brokerId === brokerId;

// Convert any timeframe input into a valid `OrrnnDemoPublicCandleTimeframe` ('1m'..'1M') or null if unsupported.
export const resolveOrrnnDemoPublicCandleTimeframe = (timeframe: unknown): OrrnnDemoPublicCandleTimeframe | null => {
  const canonical = normalizeTimeframeStrict(timeframe);
  return canonical ? TF[canonical as keyof typeof TF] ?? null : null;
};

// 5-minute in-memory cache of the most recent public market catalog for the active public broker namespace.
let cached: { namespace: string; at: number; value: OrrnnDemoPublicCatalog } | null = null;

// Single-flight promise tracker so concurrent Guest Mode components share one catalog fetch.
let pending: { namespace: string; promise: Promise<OrrnnDemoPublicCatalog> } | null = null;

// Internal O(1) lookup index mapping exact and case-normalized symbols to their wire spelling.
type WireSymbolIndex = { exact: Set<string>; normalized: Map<string, string | null> };

// Catalog arrays are replaced on each response. Weak keys release indexes when
// old catalog/query consumers go away instead of accumulating broker catalogs.
let wireSymbolIndexes = new WeakMap<readonly string[], WireSymbolIndex>();

// Clear the cached catalog, in-flight promise, and symbol indexes whenever the public broker context changes.
export const resetOrrnnDemoPublicMarketCatalogCache = () => { cached = null; pending = null; wireSymbolIndexes = new WeakMap(); };
subscribePublicBrokerContext(resetOrrnnDemoPublicMarketCatalogCache);

// Parse a JSON response or throw an Error labeled with the operation name and HTTP status code.
async function json(response: Response, label: string): Promise<unknown> {
  if (!response.ok) throw new Error(label + ' failed with HTTP ' + response.status + '.');
  return response.json();
}

/**
 * Fetches and caches the public broker's `/instruments` and `/quotes` in parallel for Guest Mode UI screens.
 * Coalesces concurrent requests and caches the joined catalog for 5 minutes (300,000 ms) per broker namespace.
 */
export async function getOrrnnDemoPublicMarketCatalog(signal?: AbortSignal): Promise<OrrnnDemoPublicCatalog> {
  signal?.throwIfAborted?.();
  const context = requirePublicBrokerContext();

  // Return the cached catalog if it belongs to the current broker namespace and is less than 5 minutes old.
  if (cached?.namespace === context.cacheNamespace && Date.now() - cached.at < 300000) return cached.value;

  // Join an already in-flight catalog request for the same broker namespace.
  if (pending?.namespace === context.cacheNamespace) {
    const sharedResult = await pending.promise;
    signal?.throwIfAborted?.();
    return sharedResult;
  }

  // Issue parallel anonymous requests for `/instruments` and `/quotes`.
  // `/quotes` is only a best-effort cold-start display seed — `/ws/feed` delivers
  // the authoritative live snapshot immediately upon connect, so a transient
  // `/quotes` HTTP error must never block the instrument catalog or live feed.
  const promise = (async () => {
    const isLoopback = isLoopbackBridgeUrl(context.apiBase);
    // A loopback guest broker first waits briefly for the local bridge to
    // accept connections AND finish its upstream TCP handshake, so the catalog
    // reads never race cold-start 4G/5G bridge startup.
    if (isLoopback) {
      await waitForLoopbackBridgeReady(context.apiBase, {
        maxWaitMs: 2500,
        shouldContinue: () => isPublicBrokerContextCurrent(context),
      });
      if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.');
    }

    const fetchCatalogPair = () =>
      Promise.all([
        publicBrokerFetch('/instruments').then(response => json(response, 'Instrument catalog')),
        publicBrokerFetch('/quotes')
          .then(response => json(response, 'Quote snapshots'))
          .catch(() => []),
      ]);

    let instrumentPayload: unknown;
    let quotePayload: unknown;
    try {
      [instrumentPayload, quotePayload] = await fetchCatalogPair();
    } catch (firstError) {
      if (!isLoopback || isAbortOrLifecycleSuspensionError(firstError) || !isPublicBrokerContextCurrent(context)) {
        throw firstError;
      }
      await waitForLoopbackBridgeReady(context.apiBase, {
        maxWaitMs: 2500,
        shouldContinue: () => isPublicBrokerContextCurrent(context),
      });
      if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.');
      [instrumentPayload, quotePayload] = await fetchCatalogPair();
    }

    // Keep only instruments with a non-empty symbol that are not explicitly disabled.
    const instruments = publicRows(instrumentPayload, 'instruments').filter(row => typeof row.symbol === 'string' && row.symbol.length > 0 && row.enabled !== false);
    const availableSymbols = new Set(instruments.map(row => String(row.symbol)));
    const symbols = Array.from(availableSymbols);

    // If the broker has no enabled symbols, update the UI status to 'empty' and throw.
    if (!symbols.length) { setPublicMarketStatus('empty'); throw new Error('This broker has no available instruments.'); }

    // Filter quote snapshots to only include symbols present in the enabled instrument list,
    // matching exact wire spelling first and unambiguous case-insensitive spelling second.
    const normalizedWireByKey = new Map<string, string | null>();
    for (const wireSymbol of symbols) {
      const normKey = normalizeSymbol(wireSymbol);
      normalizedWireByKey.set(normKey, normalizedWireByKey.has(normKey) ? null : wireSymbol);
    }

    const quotes: Record<string, unknown>[] = [];
    for (const row of publicRows(quotePayload, 'quotes')) {
      const rawRowSymbol = String(row.symbol ?? row.Symbol ?? row.s ?? '').trim();
      if (!rawRowSymbol) continue;
      const matchedWire = availableSymbols.has(rawRowSymbol)
        ? rawRowSymbol
        : normalizedWireByKey.get(normalizeSymbol(rawRowSymbol)) ?? null;
      if (!matchedWire) continue;
      quotes.push(matchedWire === rawRowSymbol ? row : { ...row, symbol: matchedWire });
    }

    const value: OrrnnDemoPublicCatalog = { symbols, timeframes: Object.values(TF), instruments, quotes };

    // Verify the user has not switched brokers while the catalog was loading.
    if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.');
    cached = { namespace: context.cacheNamespace, at: Date.now(), value };

    return value;
  })();

  pending = { namespace: context.cacheNamespace, promise };
  try {
    const result = await promise;
    signal?.throwIfAborted?.();
    return result;
  } finally {
    if (pending?.promise === promise) pending = null;
  }
}

/** UI normalization is allowed only as a unique lookup; wire identifiers stay exact. */
export function resolvePublicWireSymbol(symbol: string, catalog: OrrnnDemoPublicCatalog): string | null {
  // Build and memoize the symbol index once per catalog.symbols array reference.
  let index = wireSymbolIndexes.get(catalog.symbols);
  if (!index) {
    index = { exact: new Set(catalog.symbols), normalized: new Map() };
    for (const candidate of catalog.symbols) {
      const key = normalizeSymbol(candidate);

      // More than one wire spelling of a normalized key is ambiguous. Exact
      // matches still win, and no broker suffix/base alias is introduced.
      index.normalized.set(key, index.normalized.has(key) ? null : candidate);
    }

    wireSymbolIndexes.set(catalog.symbols, index);
  }

  // Prefer an exact case-sensitive match first, then fall back to an unambiguous case-insensitive match.
  if (index.exact.has(symbol)) return symbol;

  return index.normalized.get(normalizeSymbol(symbol)) ?? null;
}

/**
 * Fetches historical OHLC candle bars for the Guest Mode Chart screen.
 * Queries `/candles/{symbol}` first and falls back to `/api/v1/candles` if v2 returns empty rows,
 * deduplicating and sorting bars chronologically by timestamp.
 */
export async function getOrrnnDemoPublicCandles(symbol: string, timeframe: string, limit = 500, signal?: AbortSignal): Promise<OrrnnDemoPublicCandlesResponse> {
  const context = requirePublicBrokerContext();
  const catalog = await getOrrnnDemoPublicMarketCatalog(signal);

  // Resolve the exact broker wire symbol and timeframe code.
  const wire = resolvePublicWireSymbol(symbol, catalog);
  const tf = resolveOrrnnDemoPublicCandleTimeframe(timeframe);
  if (!wire || !tf) throw new Error('This candle selection is unavailable for the selected broker.');
  const canonical = Object.entries(TF).find(([, value]) => value === tf)![0];

  // Clamp requested bar count between 1 and 500.
  const safeLimit = Math.min(500, Math.max(1, Math.floor(limit)));
  const response = await publicBrokerFetch('/candles/' + encodeURIComponent(wire) + '?timeframe=' + canonical + '&limit=' + safeLimit, signal);
  const payload: any = await json(response, 'Candle history');
  if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.');

  // Guard against backend responses returning a different symbol or timeframe than requested.
  // Normalize symbol case (`EURUSD.pro` vs `EURUSD.PRO`) and timeframe aliases (`MN` vs `MN1`).
  const matchesWireSymbol = (returned: unknown): boolean =>
    returned === undefined || String(returned).trim().toUpperCase() === wire.trim().toUpperCase();
  const matchesCanonicalTf = (returned: unknown): boolean => {
    if (returned === undefined) return true;
    const raw = String(returned).trim();
    const mapped = resolveOrrnnDemoPublicCandleTimeframe(raw);
    return raw.toUpperCase() === canonical || (mapped !== null && mapped === tf);
  };
  if (!matchesWireSymbol(payload.symbol) || !matchesCanonicalTf(payload.timeframe)) {
    throw new Error('Candle history selection mismatch.');
  }
  const byTime = new Map<number, unknown>();
  let rows = publicRows(payload, 'candles');

  // Fall back to `/api/v1/candles` when `/api/v2/candles` returns an empty list (e.g., weekend crypto feeds).
  // Bridge `/api/v1/candles` does not support W1/MN (`1w`/`1M` returns 400); skip those to avoid wasted calls.
  if (!rows.length && canonical !== 'W1' && canonical !== 'MN') {
    try {
      const feedPayload: any = await json(await publicBrokerFetch('/api/v1/candles?symbol=' + encodeURIComponent(wire) + '&tf=' + encodeURIComponent(tf) + '&limit=' + safeLimit, signal), 'Candle history');
      if (!isPublicBrokerContextCurrent(context)) throw new Error('Broker selection changed.');
      if (matchesWireSymbol(feedPayload.symbol) && (feedPayload.tf === undefined || feedPayload.tf === tf) && matchesCanonicalTf(feedPayload.timeframe)) {
        rows = publicRows(feedPayload, 'candles');
      }
    } catch (error) {
      if (!isPublicBrokerContextCurrent(context) || signal?.aborted) throw error;
    }
  }

  // Deduplicate candle rows by Unix timestamp (`time` or `timestamp`), keeping the latest entry per bucket.
  for (const row of rows) {
    const time = Number(row.time ?? row.timestamp);
    if (Number.isFinite(time) && time > 0) byTime.set(time, row);
  }

  // Sort ascending by timestamp and trim to the most recent `safeLimit` bars.
  const candles = [...byTime].sort(([a], [b]) => a - b).map(([, row]) => row).slice(-safeLimit);

  return { symbol: wire, tf, count: candles.length, candles };
}

/**
 * Fetches `/market/status` for the active public broker to report feed availability in Guest Mode.
 */
export async function getOrrnnDemoPublicFeedStatus(signal?: AbortSignal): Promise<OrrnnDemoPublicFeedStatus> {
  const payload: any = await json(await publicBrokerFetch('/market/status', signal), 'Market status');
  const available = payload.market_available === true || payload.trade_open === true || payload.market_state === 'open';
  return { market_available: available, upstream_connected: payload.upstream_connected === true, feed_auth_required: false };
}
