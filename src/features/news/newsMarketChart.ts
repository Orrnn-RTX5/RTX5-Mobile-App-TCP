/**
 * Live broker instrument & OHLC candle resolver for Market News charts.
 *
 * ZERO hardcoded symbols, ZERO hardcoded price series, and ZERO synthetic curves:
 * - Resolves candidate instruments exclusively against the active broker's live
 *   instrument catalog (`GET /api/v2/instruments` + live quotes/candles in memory).
 * - Fetches real historical OHLCV bars from `GET /api/v2/candles/{symbol}`
 *   (with `/api/v1/candles` fallback when v2 returns empty bars).
 * - Returns `null` when an article does not match a real broker instrument or
 *   when live candles are unavailable so the UI never renders fabricated charts.
 */

import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { subscribeTcpBrokerSwitch } from '../../state/tcpBrokerSwitchEvents';
import {
  deriveSymbolCurrencies,
  isNewsAbortError,
  resolveActiveNewsEndpointContext,
  resolveNewsApiRootBaseUrl,
  type FetchNewsEndpointContext,
} from './newsService';
import type { NewsItem } from './types';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { getMemoryBudgetScale, shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';

export interface NewsChartCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface NewsChartSeries {
  symbol: string;
  candles: readonly NewsChartCandle[];
  changePct: number | null;
  isPositive: boolean;
}

export interface NewsBrokerInstrument {
  symbol: string;
  marginCurrency?: string;
  profitCurrency?: string;
}

export interface NewsMarketChartFetchRuntime {
  apiRootBaseUrl?: string;
  brokerId?: string;
  accessToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const NEWS_CHART_CANDLE_LIMIT = 24;
const NEWS_CHART_REQUEST_TIMEOUT_MS = 10_000;
const INSTRUMENT_CATALOG_TTL_MS = 10 * 60 * 1000;
const CANDLE_SERIES_TTL_MS = 5 * 60 * 1000;
const MAX_CACHED_CANDLE_SERIES = 64;

interface TimedCacheEntry<T> {
  value: T;
  fetchedAt: number;
}

const instrumentCatalogCache = new Map<string, TimedCacheEntry<NewsBrokerInstrument[]>>();
const instrumentCatalogInFlight = new Map<string, Promise<NewsBrokerInstrument[]>>();
const candleSeriesCache = new Map<string, TimedCacheEntry<NewsChartSeries | null>>();
const candleSeriesInFlight = new Map<string, Promise<NewsChartSeries | null>>();

function toPositiveFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function toNonNegativeFiniteNumber(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  }
  return 0;
}

function normalizeTimestampSec(raw: unknown): number | null {
  const num = toPositiveFiniteNumber(raw);
  if (num === null) return null;
  if (num >= 1e17) return Math.floor(num / 1_000_000_000);
  if (num >= 1e14) return Math.floor(num / 1_000_000);
  if (num >= 1e12) return Math.floor(num / 1_000);
  return Math.floor(num);
}

function stripSymbolSuffix(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (!upper) return '';
  const head = upper.split(/[^A-Z0-9]/, 1)[0] ?? upper;
  return head;
}

/**
 * Normalizes `/api/v2/instruments` payloads into lightweight broker instrument descriptors.
 */
export function normalizeNewsBrokerInstruments(payload: unknown): NewsBrokerInstrument[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? ((payload as { instruments?: unknown; data?: unknown; items?: unknown }).instruments ??
        (payload as { data?: unknown }).data ??
        (payload as { items?: unknown }).items)
      : undefined;
  if (!Array.isArray(rows)) return [];

  const seen = new Set<string>();
  const out: NewsBrokerInstrument[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    if (rec.enabled === false) continue;

    const rawSymbol = typeof rec.symbol === 'string' ? rec.symbol.trim() : '';
    if (!rawSymbol) continue;
    const key = rawSymbol.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const marginCurrency =
      typeof rec.margin_currency === 'string'
        ? rec.margin_currency.trim().toUpperCase()
        : typeof rec.currency_base === 'string'
          ? rec.currency_base.trim().toUpperCase()
          : undefined;
    const profitCurrency =
      typeof rec.currency_profit === 'string'
        ? rec.currency_profit.trim().toUpperCase()
        : typeof rec.profit_currency === 'string'
          ? rec.profit_currency.trim().toUpperCase()
          : undefined;

    out.push({
      symbol: rawSymbol,
      marginCurrency: marginCurrency || undefined,
      profitCurrency: profitCurrency || undefined,
    });
  }

  return out;
}

/**
 * Extracts valid, chronologically ordered OHLCV candles from `/api/v2/candles` or `/api/v1/candles`.
 */
export function normalizeNewsChartCandles(
  payload: unknown,
  maxBars: number = NEWS_CHART_CANDLE_LIMIT,
): NewsChartCandle[] {
  const rows = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object'
      ? ((payload as { candles?: unknown; data?: unknown; bars?: unknown; items?: unknown }).candles ??
        (payload as { data?: unknown }).data ??
        (payload as { bars?: unknown }).bars ??
        (payload as { items?: unknown }).items)
      : undefined;
  if (!Array.isArray(rows)) return [];

  const byTime = new Map<number, NewsChartCandle>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row) continue;

    let time: number | null = null;
    let open: number | null = null;
    let high: number | null = null;
    let low: number | null = null;
    let close: number | null = null;
    let volume = 0;

    if (Array.isArray(row)) {
      if (row.length < 5) continue;
      time = normalizeTimestampSec(row[0]);
      open = toPositiveFiniteNumber(row[1]);
      high = toPositiveFiniteNumber(row[2]);
      low = toPositiveFiniteNumber(row[3]);
      close = toPositiveFiniteNumber(row[4]);
      volume = toNonNegativeFiniteNumber(row[5]);
    } else if (typeof row === 'object') {
      const obj = row as Record<string, unknown>;
      time = normalizeTimestampSec(
        obj.time ?? obj.t ?? obj.timestamp ?? obj.openTime ?? obj.open_time ?? obj.ts,
      );
      open = toPositiveFiniteNumber(obj.open ?? obj.o);
      high = toPositiveFiniteNumber(obj.high ?? obj.h);
      low = toPositiveFiniteNumber(obj.low ?? obj.l);
      close = toPositiveFiniteNumber(obj.close ?? obj.c);
      volume = toNonNegativeFiniteNumber(
        obj.volume ?? obj.tick_volume ?? obj.tickVolume ?? obj.real_volume ?? obj.v,
      );
    }

    if (time === null || open === null || high === null || low === null || close === null) {
      continue;
    }

    const safeHigh = Math.max(high, open, close);
    const safeLow = Math.min(low, open, close);
    byTime.set(time, {
      time,
      open,
      high: safeHigh,
      low: safeLow,
      close,
      volume,
    });
  }

  return Array.from(byTime.values())
    .sort((a, b) => a.time - b.time)
    .slice(-Math.max(2, maxBars));
}

/**
 * Computes live percentage change and directional sign purely from real OHLCV candles.
 * Returns `null` if fewer than 2 valid bars exist.
 */
export function buildNewsChartSeries(
  symbol: string,
  candles: readonly NewsChartCandle[],
): NewsChartSeries | null {
  if (!symbol || candles.length < 2) return null;
  const firstOpen = candles[0].open;
  const lastClose = candles[candles.length - 1].close;
  const changePct =
    firstOpen > 0 && Number.isFinite(firstOpen) && Number.isFinite(lastClose)
      ? ((lastClose - firstOpen) / firstOpen) * 100
      : null;

  return {
    symbol,
    candles,
    changePct,
    isPositive: lastClose >= firstOpen,
  };
}

const SLASH_PAIR_REGEX = /\b([A-Za-z]{3})[\/\-]([A-Za-z]{3})\b/g;
const EXCHANGE_PREFIXED_REGEX = /\b[A-Za-z0-9_]+:([A-Za-z0-9._-]{4,12})\b/g;
const UPPERCASE_TOKEN_REGEX = /\b([A-Z]{3,10})\b/g;

/**
 * Extracts explicit uppercase ticker / pair candidates written inside a headline
 * (e.g. `USD/CAD`, `OANDA:EURUSD`, `GBPUSD`, `XAU/USD`, `BTC-USD`).
 */
function extractTitleSymbolCandidates(title: string): {
  pairs: string[];
  words: Set<string>;
} {
  const pairs: string[] = [];
  const seenPairs = new Set<string>();
  const words = new Set<string>();
  if (!title) return { pairs, words };

  const addPair = (candidate: string) => {
    const clean = candidate.toUpperCase();
    if (clean.length >= 6 && !seenPairs.has(clean)) {
      seenPairs.add(clean);
      pairs.push(clean);
    }
  };

  // Explicit slash/hyphen/colon pairs like `USD/CAD`, `XAU-USD`, `EXCHANGE:EURUSD`
  SLASH_PAIR_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SLASH_PAIR_REGEX.exec(title)) !== null) {
    addPair(`${match[1]}${match[2]}`);
  }

  EXCHANGE_PREFIXED_REGEX.lastIndex = 0;
  while ((match = EXCHANGE_PREFIXED_REGEX.exec(title)) !== null) {
    const token = match[1].toUpperCase();
    if (!seenPairs.has(token)) {
      seenPairs.add(token);
      pairs.push(token);
    }
  }

  // Standalone uppercase tokens in the headline (e.g. `EURUSD`, `USD`, `CAD`, `XAUUSD`)
  UPPERCASE_TOKEN_REGEX.lastIndex = 0;
  while ((match = UPPERCASE_TOKEN_REGEX.exec(title)) !== null) {
    const token = match[1];
    words.add(token);
    if (token.length >= 6) {
      addPair(token);
    }
  }

  return { pairs, words };
}

function hasTrailingSuffix(symbol: string): boolean {
  return /[^A-Za-z0-9]/.test(symbol);
}

interface IndexedCurrencyCandidate {
  symbol: string;
  upper: string;
  base: string;
  hasPairMatch: boolean;
  isBaseCurrency: boolean;
  counterCurrency: string | null;
  baseScore: number;
}

export interface NewsInstrumentIndex {
  size: number;
  exactByUpper: ReadonlyMap<string, string>;
  baseByUpper: ReadonlyMap<string, string>;
  byCurrency: ReadonlyMap<string, readonly IndexedCurrencyCandidate[]>;
}

const instrumentIndexCache = new WeakMap<readonly NewsBrokerInstrument[], NewsInstrumentIndex>();

/**
 * Builds an O(1)-lookup symbol & currency index once per broker instrument list
 * so resolving all news articles avoids O(items * instruments) scans and map rebuilds.
 */
export function buildNewsInstrumentIndex(
  instruments: readonly NewsBrokerInstrument[],
): NewsInstrumentIndex {
  const cached = instrumentIndexCache.get(instruments);
  if (cached) return cached;

  const exactByUpper = new Map<string, string>();
  const baseByUpper = new Map<string, string>();
  const byCurrency = new Map<string, IndexedCurrencyCandidate[]>();

  const pushCandidate = (currency: string, candidate: IndexedCurrencyCandidate) => {
    let bucket = byCurrency.get(currency);
    if (!bucket) {
      bucket = [];
      byCurrency.set(currency, bucket);
    }
    bucket.push(candidate);
  };

  for (let i = 0; i < instruments.length; i += 1) {
    const inst = instruments[i];
    const sym = inst.symbol;
    const upper = sym.toUpperCase();
    const suffixed = hasTrailingSuffix(sym);
    if (!exactByUpper.has(upper)) {
      exactByUpper.set(upper, sym);
    }
    const base = stripSymbolSuffix(sym);
    if (base) {
      const existing = baseByUpper.get(base);
      if (!existing || (hasTrailingSuffix(existing) && !suffixed)) {
        baseByUpper.set(base, sym);
      }
    }

    const pairCurrencies = deriveSymbolCurrencies(sym);
    const cleanBonus = suffixed ? 0 : 6;
    const coveredByPair = new Set<string>();

    if (pairCurrencies.length === 2) {
      const [c0, c1] = pairCurrencies;
      coveredByPair.add(c0);
      coveredByPair.add(c1);

      pushCandidate(c0, {
        symbol: sym,
        upper,
        base,
        hasPairMatch: true,
        isBaseCurrency: true,
        counterCurrency: c1,
        baseScore: 20 + cleanBonus + 2 + (c0 !== 'USD' && c1 === 'USD' ? 12 : 0),
      });

      if (c1 !== c0) {
        pushCandidate(c1, {
          symbol: sym,
          upper,
          base,
          hasPairMatch: true,
          isBaseCurrency: false,
          counterCurrency: c0,
          baseScore: 20 + cleanBonus + (c1 !== 'USD' && c0 === 'USD' ? 12 : 0),
        });
      }
    }

    const metaCurrencies: string[] = [];
    if (inst.marginCurrency && !coveredByPair.has(inst.marginCurrency)) {
      metaCurrencies.push(inst.marginCurrency);
    }
    if (
      inst.profitCurrency &&
      !coveredByPair.has(inst.profitCurrency) &&
      inst.profitCurrency !== inst.marginCurrency
    ) {
      metaCurrencies.push(inst.profitCurrency);
    }
    for (let m = 0; m < metaCurrencies.length; m += 1) {
      pushCandidate(metaCurrencies[m], {
        symbol: sym,
        upper,
        base,
        hasPairMatch: false,
        isBaseCurrency: false,
        counterCurrency: null,
        baseScore: 8 + cleanBonus,
      });
    }
  }

  const index: NewsInstrumentIndex = {
    size: instruments.length,
    exactByUpper,
    baseByUpper,
    byCurrency,
  };
  instrumentIndexCache.set(instruments, index);
  return index;
}

/**
 * Resolves an article symbol using a prebuilt `NewsInstrumentIndex`.
 */
export function resolveNewsArticleSymbolWithIndex(
  item: Pick<NewsItem, 'title' | 'currency' | 'category'>,
  index: NewsInstrumentIndex,
  preferredSymbol?: string | null,
): string | null {
  if (index.size === 0) return null;

  const { pairs, words } = extractTitleSymbolCandidates(item.title || '');

  // Priority 1: Direct symbol/pair explicitly present in the headline
  for (let i = 0; i < pairs.length; i += 1) {
    const candidate = pairs[i];
    const direct =
      index.exactByUpper.get(candidate) ?? index.baseByUpper.get(stripSymbolSuffix(candidate));
    if (direct) return direct;
  }

  // Priority 2: Backend-supplied `item.currency` matched against pre-indexed currency bucket
  const currency = (item.currency || '').trim().toUpperCase();
  if (!currency || currency.length < 3) return null;

  const candidates = index.byCurrency.get(currency);
  if (!candidates || candidates.length === 0) return null;

  const preferredUpper = (preferredSymbol || '').trim().toUpperCase();
  const preferredBase = preferredUpper ? stripSymbolSuffix(preferredUpper) : '';

  let bestSymbol: string | null = null;
  let bestScore = -1;

  for (let i = 0; i < candidates.length; i += 1) {
    const cand = candidates[i];
    let score = cand.baseScore;

    if (cand.hasPairMatch && cand.counterCurrency && words.has(cand.counterCurrency)) {
      score += 30;
    }

    if (preferredUpper && (cand.upper === preferredUpper || cand.base === preferredBase)) {
      score += 18;
    }

    if (score > bestScore) {
      bestScore = score;
      bestSymbol = cand.symbol;
    }
  }

  return bestSymbol;
}

/**
 * Dynamically matches a news article to a real broker wire symbol from the
 * active broker's live instrument catalog.
 */
export function resolveNewsArticleSymbol(
  item: Pick<NewsItem, 'title' | 'currency' | 'category'>,
  instruments: readonly NewsBrokerInstrument[],
  preferredSymbol?: string | null,
): string | null {
  if (!instruments.length) return null;
  return resolveNewsArticleSymbolWithIndex(
    item,
    buildNewsInstrumentIndex(instruments),
    preferredSymbol,
  );
}

function resolveRuntimeContext(
  runtime?: NewsMarketChartFetchRuntime,
): (FetchNewsEndpointContext & { accessToken?: string }) | null {
  if (runtime?.apiRootBaseUrl) {
    const apiRootBaseUrl = resolveNewsApiRootBaseUrl(runtime.apiRootBaseUrl);
    return apiRootBaseUrl
      ? {
          apiRootBaseUrl,
          brokerId: runtime.brokerId,
          accessToken: runtime.accessToken,
        }
      : null;
  }

  const baseCtx = resolveActiveNewsEndpointContext();
  if (!baseCtx) return null;
  const active = captureActiveBrokerSession();
  return {
    ...baseCtx,
    accessToken: active?.credentials?.accessToken || undefined,
  };
}

function buildRequestHeaders(
  ctx: FetchNewsEndpointContext & { accessToken?: string },
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (ctx.brokerId) {
    headers['X-Broker-ID'] = ctx.brokerId;
  }
  if (ctx.accessToken) {
    headers.Authorization = `Bearer ${ctx.accessToken}`;
  }
  return headers;
}

type FetchJsonResult =
  | { ok: true; data: unknown }
  | { ok: false; transient: boolean; status?: number };

function isTransientHttpStatus(status: number): boolean {
  return status === 401 || status === 408 || status === 429 || status >= 500;
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<FetchJsonResult> {
  if (signal?.aborted) return { ok: false, transient: true };

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        transient: isTransientHttpStatus(response.status),
        status: response.status,
      };
    }
    return { ok: true, data: await response.json() };
  } catch (error) {
    if (signal?.aborted || isNewsAbortError(error)) {
      return { ok: false, transient: true };
    }
    return { ok: false, transient: true };
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function trimCandleCacheIfNeeded(): void {
  const scale = getMemoryBudgetScale();
  const maxEntries =
    scale >= 1
      ? MAX_CACHED_CANDLE_SERIES
      : Math.min(MAX_CACHED_CANDLE_SERIES, Math.max(12, Math.round(MAX_CACHED_CANDLE_SERIES * scale)));
  if (candleSeriesCache.size <= maxEntries) return;
  const excess = candleSeriesCache.size - maxEntries;
  let removed = 0;
  for (const key of candleSeriesCache.keys()) {
    candleSeriesCache.delete(key);
    removed += 1;
    if (removed >= excess) break;
  }
}

/**
 * Fetches & caches the active broker's live `/api/v2/instruments` catalog.
 */
export async function fetchNewsBrokerInstruments(
  signal?: AbortSignal,
  runtime?: NewsMarketChartFetchRuntime,
): Promise<NewsBrokerInstrument[]> {
  const ctx = resolveRuntimeContext(runtime);
  if (!ctx) return [];

  const cacheKey = `${ctx.apiRootBaseUrl}|${ctx.brokerId ?? ''}`;
  const cached = instrumentCatalogCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < INSTRUMENT_CATALOG_TTL_MS) {
    return cached.value;
  }

  const inFlight = instrumentCatalogInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const fetchImpl = runtime?.fetchImpl ?? fetch;
  const timeoutMs = runtime?.timeoutMs ?? NEWS_CHART_REQUEST_TIMEOUT_MS;
  const headers = buildRequestHeaders(ctx);

  const task = (async () => {
    const result = await fetchJsonWithTimeout(
      `${ctx.apiRootBaseUrl}/api/v2/instruments`,
      headers,
      signal,
      fetchImpl,
      timeoutMs,
    );
    const normalized = result.ok ? normalizeNewsBrokerInstruments(result.data) : [];
    if (normalized.length > 0) {
      instrumentCatalogCache.set(cacheKey, {
        value: normalized,
        fetchedAt: Date.now(),
      });
    }
    return normalized;
  })();

  instrumentCatalogInFlight.set(cacheKey, task);
  void task.finally(() => {
    if (instrumentCatalogInFlight.get(cacheKey) === task) {
      instrumentCatalogInFlight.delete(cacheKey);
    }
  });

  return task;
}

/**
 * Reads a non-expired cached live candle series synchronously when available.
 */
export function getCachedNewsChartSeries(
  symbol: string,
  runtime?: NewsMarketChartFetchRuntime,
): NewsChartSeries | null | undefined {
  const ctx = resolveRuntimeContext(runtime);
  if (!ctx || !symbol) return undefined;
  const cacheKey = `${ctx.apiRootBaseUrl}|${ctx.brokerId ?? ''}|${symbol.toUpperCase()}`;
  const cached = candleSeriesCache.get(cacheKey);
  if (!cached) return undefined;
  if (Date.now() - cached.fetchedAt >= CANDLE_SERIES_TTL_MS) {
    candleSeriesCache.delete(cacheKey);
    return undefined;
  }
  return cached.value;
}

/**
 * Fetches real historical H1 OHLCV candles for a live broker symbol from
 * `/api/v2/candles/{symbol}` (falling back to `/api/v1/candles` when v2 is empty).
 */
export async function fetchNewsSymbolCandles(
  symbol: string,
  signal?: AbortSignal,
  runtime?: NewsMarketChartFetchRuntime,
): Promise<NewsChartSeries | null> {
  if (!symbol) return null;
  const ctx = resolveRuntimeContext(runtime);
  if (!ctx) return null;

  const cacheKey = `${ctx.apiRootBaseUrl}|${ctx.brokerId ?? ''}|${symbol.toUpperCase()}`;
  const cached = candleSeriesCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CANDLE_SERIES_TTL_MS) {
    return cached.value;
  }

  const inFlight = candleSeriesInFlight.get(cacheKey);
  if (inFlight) return inFlight;

  const fetchImpl = runtime?.fetchImpl ?? fetch;
  const timeoutMs = runtime?.timeoutMs ?? NEWS_CHART_REQUEST_TIMEOUT_MS;
  const headers = buildRequestHeaders(ctx);
  const encoded = encodeURIComponent(symbol);

  const task = (async () => {
    let hadTransientError = false;
    const v2Result = await fetchJsonWithTimeout(
      `${ctx.apiRootBaseUrl}/api/v2/candles/${encoded}?timeframe=H1&limit=${NEWS_CHART_CANDLE_LIMIT}`,
      headers,
      signal,
      fetchImpl,
      timeoutMs,
    );
    if (!v2Result.ok && v2Result.transient) {
      hadTransientError = true;
    }
    let candles = v2Result.ok
      ? normalizeNewsChartCandles(v2Result.data, NEWS_CHART_CANDLE_LIMIT)
      : [];

    if (candles.length < 2 && !signal?.aborted) {
      const v1Result = await fetchJsonWithTimeout(
        `${ctx.apiRootBaseUrl}/api/v1/candles?symbol=${encoded}&tf=1h&limit=${NEWS_CHART_CANDLE_LIMIT}`,
        headers,
        signal,
        fetchImpl,
        timeoutMs,
      );
      if (!v1Result.ok && v1Result.transient) {
        hadTransientError = true;
      }
      const v1Candles = v1Result.ok
        ? normalizeNewsChartCandles(v1Result.data, NEWS_CHART_CANDLE_LIMIT)
        : [];
      if (v1Candles.length > candles.length) {
        candles = v1Candles;
      }
    }

    const series = buildNewsChartSeries(symbol, candles);
    // Never negative-cache transient HTTP 401/408/429/5xx, timeout, or network errors as null
    // for 5 minutes so retries and re-focuses recover immediately.
    if (!signal?.aborted && (series !== null || !hadTransientError)) {
      candleSeriesCache.set(cacheKey, {
        value: series,
        fetchedAt: Date.now(),
      });
      trimCandleCacheIfNeeded();
    }
    return series;
  })();

  candleSeriesInFlight.set(cacheKey, task);
  void task.finally(() => {
    if (candleSeriesInFlight.get(cacheKey) === task) {
      candleSeriesInFlight.delete(cacheKey);
    }
  });

  return task;
}

/** Clears in-memory news chart caches (used in unit tests). */
export function clearNewsMarketChartCaches(): void {
  instrumentCatalogCache.clear();
  instrumentCatalogInFlight.clear();
  candleSeriesCache.clear();
  candleSeriesInFlight.clear();
}

/** Returns read-only diagnostics about the news chart cache sizes. */
export function getNewsMarketChartCacheStats(): {
  instrumentCatalogCount: number;
  candleSeriesCount: number;
} {
  return {
    instrumentCatalogCount: instrumentCatalogCache.size,
    candleSeriesCount: candleSeriesCache.size,
  };
}

// Register memory pressure listener to trim news chart caches on memory warnings,
// manual trims, or backgrounding when memory conservation is active.
registerMemoryPressureListener((reason) => {
  if (
    instrumentCatalogCache.size === 0 &&
    instrumentCatalogInFlight.size === 0 &&
    candleSeriesCache.size === 0 &&
    candleSeriesInFlight.size === 0
  ) {
    return;
  }
  if (
    reason === 'memoryWarning' ||
    reason === 'manual' ||
    (reason === 'background' && shouldConserveDeviceMemory())
  ) {
    instrumentCatalogCache.clear();
    instrumentCatalogInFlight.clear();
    candleSeriesCache.clear();
    candleSeriesInFlight.clear();
  }
});

// Clear cached instruments and candles immediately whenever the active broker
// session, guest broker context, or TCP bridge target changes to prevent
// cross-broker stale candle leakage.
try {
  subscribeActiveBrokerSession((event) => {
    if (event.type === 'activated' || event.type === 'transition') {
      clearNewsMarketChartCaches();
    }
  });
  subscribePublicBrokerContext(() => {
    clearNewsMarketChartCaches();
  });
  subscribeTcpBrokerSwitch(() => {
    clearNewsMarketChartCaches();
  });
} catch {
  // Ignore in stripped unit-test sandboxes without broker session subscriptions.
}
