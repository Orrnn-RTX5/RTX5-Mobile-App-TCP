// =============================================================================
// FILE: src/domain/candles/stream/liveCandleStream/manager.ts
//
// WHAT THIS FILE DOES (in simple words):
// Implements `LiveCandleStreamManager`, the central chart-data engine for the
// app. Each open `(symbol, timeframe)` chart subscribes here to receive one
// clean, sorted, immutable array of candles that smoothly combines historical
// REST bars with real-time WebSocket candle snapshots and live Bid price ticks.
//
// HOW A CHART STREAM WORKS FROM START TO FINISH:
// 1. Subscribe (`subscribe` -> `ensureEntry`): Creates a stream entry if needed,
//    seeds it right away from RAM (`candleMemoryCache`) or phone disk storage
//    (`persistedCandleCache`), and starts loading fresh REST history (or joins
//    an in-flight background prefetch so duplicate requests never fire).
// 2. Live updates (`ingestLiveCandle`, `extendActiveCandlesFromQuoteTick`):
//    Buffers real-time events while cold history is loading, then batches and
//    flushes them at up to ~60fps (`FLUSH_INTERVAL_MS = 16ms` + `requestAnimationFrame`)
//    so rapid market bursts never freeze the UI.
// 3. Left-scroll pagination (`paginateHistory`): Reveals already-retained older
//    bars synchronously first, then fetches older pages from the backend.
// 4. Commit & notify (`commit`): Merges history + live bars, sanitizes them,
//    updates the RAM cache, skips notifying if nothing observable changed, and
//    freezes the array before notifying subscribed React hooks.
// 5. Cleanup (`unsubscribeListener` -> `disposeEntry`): When the last subscriber
//    leaves, aborts active requests and cancels all timers/frames.
//
// WORDS USED:
// - Prefetch / warm-up: Downloading chart history in the background before the
//   user even taps into the Chart tab.
// - Pagination cursor: The oldest timestamp already requested, so scrolling left
//   over weekend/holiday gaps keeps moving backward instead of looping.
// - `requestAnimationFrame` (rAF): Syncing a batch update to the screen's next
//   display refresh (paired with a 16ms `setTimeout` fallback for hidden Android
//   views where rAF can pause).
// =============================================================================

import { normalizeLiveCandle } from '../../normalization/candleNormalizer';
import {
  applyLiveCandleToCandleMap,
  applyQuoteTickExtensionToCandleMap,
} from '../../series/liveCandleAggregator';
import {
  buildFreshHistoryLiveCandleSeries,
  materializeLiveCandleMap,
} from '../../series/freshHistoryLiveSeries';
import { hydratePersistedCandleCache } from '../../state/persistedCandleCache';
import {
  createCandleStreamKey,
  getTimeframeSeconds,
  normalizeSymbol,
  normalizeTimeframeStrict,
  normalizeTimestampToSeconds,
} from '../../core/timeframeUtils';
import { logCandleSeriesDiagnosticsInDevelopment } from '../../core/candleValidator';
import { sanitizeCandlesForChart } from '../../normalization/chartAdapter';
import type { Candle, CandleStreamState, MutableCandle, Timeframe } from '../../core/candleTypes';
import { candleMemoryCache, markCandlesDeepFrozen, markCandlesPreSanitized } from '../candleMemoryCache';
import {
  DEFAULT_HISTORY_LIMIT,
  EMPTY_CANDLES,
  FLUSH_INTERVAL_MS,
  INITIAL_HISTORY_LIMIT,
  PAGINATED_HISTORY_LIMIT,
  getEffectiveMaxBufferedLiveEvents,
  getEffectiveMaxRenderedHistoryCandles,
  getEffectiveMaxRetainedHistoryCandles,
  type BufferedLiveEvent,
  type CandleParams,
  type StreamEntry,
  type StreamListener,
  type UnorderedLiveEvent,
} from './types';
import {
  getMemoryBudgetScale,
  shouldConserveDeviceMemory,
} from '../../../../utils/devicePerformanceTier';
import {
  getEventTime,
  hasLiveEdgeHistoryGap,
  isSameSeries,
  isStaleHistorySeed,
  logDebug,
  shouldLog,
  toCandleParams,
} from './helpers';
import {
  runLoadHistory,
  runPrefetchHistory,
  waitForHistoryPrefetchSettlement,
  defaultCandleHistoryFetcher,
  HISTORY_REQUEST_TIMEOUT_MS,
  type CandleHistoryFetcher,
  type HistoryPrefetchRecord,
  type HistoryFetchManagerBridge,
} from './historyFetching';
import { splitRestHistoryCandles, getConfiguredCandlePriceBasis } from '../../core/candleProvenance';

// Resolve platform once at module load instead of calling `require('react-native')`
// on every 16ms candle flush tick.
const isIosRuntime: boolean = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native')?.Platform?.OS === 'ios';
  } catch {
    return false;
  }
})();

const isAndroidRuntime: boolean = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native')?.Platform?.OS === 'android';
  } catch {
    return false;
  }
})();

// Cap Android candle flush cadence to ~30Hz (33ms) so 90-120Hz displays don't
// churn Hermes/WebView candle array allocations on every 8-11ms vsync.
const ANDROID_FLUSH_INTERVAL_MS = 33;

// Global LRU cap on live stream entries; evicts idle (`consumers === 0`) entries oldest-first.
const MAX_LIVE_STREAM_ENTRIES = 16;

const getEffectiveMaxLiveStreamEntries = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_LIVE_STREAM_ENTRIES;
  }
  return Math.min(
    MAX_LIVE_STREAM_ENTRIES,
    Math.max(3, Math.round(MAX_LIVE_STREAM_ENTRIES * scale)),
  );
};

// Slack above `MAX_BUFFERED_LIVE_EVENTS` before batch-splicing so stalled history
// loading trims in amortized chunks instead of copying 4,096 refs on every tick.
const LIVE_BUFFER_TRIM_SLACK = 512;

/**
 * `Map<string, StreamEntry>` subclass maintaining a secondary symbol index so
 * `extendActiveCandlesFromQuoteTick` and `hasActiveEntriesForSymbol` stay
 * O(matching entries) / O(1) even when tests mutate `manager.entries` directly.
 */
class IndexedStreamEntryMap extends Map<string, StreamEntry> {
  private readonly bySymbol = new Map<string, Set<StreamEntry>>();

  public override set(key: string, entry: StreamEntry): this {
    const previous = super.get(key);
    if (previous && previous !== entry) {
      this.removeFromSymbolIndex(previous);
    }

    super.set(key, entry);
    const normalizedSymbol = normalizeSymbol(entry.symbol);
    if (normalizedSymbol) {
      let bucket = this.bySymbol.get(normalizedSymbol);
      if (!bucket) {
        bucket = new Set();
        this.bySymbol.set(normalizedSymbol, bucket);
      }
      bucket.add(entry);
    }

    return this;
  }

  public override delete(key: string): boolean {
    const previous = super.get(key);
    if (previous) {
      this.removeFromSymbolIndex(previous);
    }
    return super.delete(key);
  }

  public override clear(): void {
    this.bySymbol.clear();
    super.clear();
  }

  public touch(key: string): void {
    const existing = super.get(key);
    if (!existing) {
      return;
    }
    super.delete(key);
    super.set(key, existing);
  }

  public getBySymbol(normalizedSymbol: string): ReadonlySet<StreamEntry> | undefined {
    return this.bySymbol.get(normalizedSymbol);
  }

  public hasSymbol(normalizedSymbol: string): boolean {
    const bucket = this.bySymbol.get(normalizedSymbol);
    return bucket !== undefined && bucket.size > 0;
  }

  private removeFromSymbolIndex(entry: StreamEntry): void {
    const normalizedSymbol = normalizeSymbol(entry.symbol);
    if (!normalizedSymbol) {
      return;
    }
    const bucket = this.bySymbol.get(normalizedSymbol);
    if (!bucket) {
      return;
    }
    bucket.delete(entry);
    if (bucket.size === 0) {
      this.bySymbol.delete(normalizedSymbol);
    }
  }
}

type LastCommittedSeriesMeta = {
  historyCandles: unknown;
  historyLastTime: number | null;
  historyMaxTime: number | null;
  renderHistoryLimit: number;
  liveMapRef: Map<number, MutableCandle>;
  liveMapSize: number;
  lastLiveBucketTime: number | null;
  pendingMaxLiveBucketTime: number | null;
  dirtyNonTailLive: boolean;
};

const lastCommittedSeriesMeta = new WeakMap<StreamEntry, LastCommittedSeriesMeta>();
const lastFlushAtByEntry = new WeakMap<StreamEntry, number>();

// Materializes a single live map entry into the same shape `materializeLiveCandleMap`
// produces, avoiding O(k log k) full-map sorting and array allocation on 60Hz ticks.
const materializeSingleLiveCandle = (candle: MutableCandle): CandleParams => {
  const out: CandleParams = {
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume ?? 0,
  };
  if (typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume)) {
    out.tickVolume = candle.tickVolume;
  }
  if (typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume)) {
    out.realVolume = candle.realVolume;
  }
  if (candle.source !== undefined) out.source = candle.source;
  if (candle.closed !== undefined) out.closed = candle.closed;
  if (candle.firstUpdateTime !== undefined) out.firstUpdateTime = candle.firstUpdateTime;
  if (candle.lastUpdateTime !== undefined) out.lastUpdateTime = candle.lastUpdateTime;
  if (candle.lastBackendUpdateTime !== undefined) out.lastBackendUpdateTime = candle.lastBackendUpdateTime;
  if (candle.lastQuoteTime !== undefined) out.lastQuoteTime = candle.lastQuoteTime;
  return out;
};

// Finds the newest live bucket timestamp strictly after `historyLastTime` without
// allocating intermediate key arrays or sorting.
const findNewestLiveBucketTime = (
  liveCandleMap: Map<number, MutableCandle>,
  historyLastTime: number | null,
): number | null => {
  let maxTime: number | null = null;
  for (const time of liveCandleMap.keys()) {
    if (historyLastTime !== null && time <= historyLastTime) {
      continue;
    }
    if (maxTime === null || time > maxTime) {
      maxTime = time;
    }
  }
  return maxTime;
};

// Finds the oldest live bucket timestamp strictly after `historyLastTime`
// without allocating intermediate key arrays or sorting. This is the first
// live bucket the live-edge gap check compares against closed history.
const findFirstLiveBucketTime = (
  liveCandleMap: Map<number, MutableCandle>,
  historyLastTime: number | null,
): number | null => {
  let minTime: number | null = null;
  for (const time of liveCandleMap.keys()) {
    if (historyLastTime !== null && time <= historyLastTime) {
      continue;
    }
    if (minTime === null || time < minTime) {
      minTime = time;
    }
  }
  return minTime;
};

const isTailBarValuesEqual = (prevTail: CandleParams, nextTail: CandleParams): boolean =>
  prevTail.time === nextTail.time &&
  prevTail.open === nextTail.open &&
  prevTail.high === nextTail.high &&
  prevTail.low === nextTail.low &&
  prevTail.close === nextTail.close &&
  prevTail.volume === nextTail.volume &&
  prevTail.tickVolume === nextTail.tickVolume &&
  prevTail.realVolume === nextTail.realVolume &&
  prevTail.source === nextTail.source &&
  prevTail.closed === nextTail.closed;

// Multiplier widening the `from..to` time window requested during left-scroll
// pagination so weekend/session gaps don't cause repeated empty pages.
const getHistoryPageLookbackMultiplier = (timeframe: Timeframe): number => {
  if (timeframe === 'W1' || timeframe === 'MN') {
    return 1;
  }

  if (timeframe === 'D1') {
    return 3;
  }

  return 6;
};

/**
 * The central orchestrator for charting data in the RTX5 application.
 * 
 * Responsibilities:
 * - Manages concurrent streams of (symbol x timeframe) candle data.
 * - Handles the async fetching of REST historical data and coordinates it with real-time WS ticks.
 * - Buffers, sorts, and flushes high-frequency WebSocket ticks at a controlled mobile cadence to prevent React render-thrashing.
 * - Caches and deduplicates state to avoid memory leaks or redundant network requests.
 * 
 * Note: Implements `HistoryFetchManagerBridge` to allow history fetching logic to live in a separate, testable file.
 */
export type LiveCandleStreamManagerOptions = Readonly<{
  fetchHistory?: CandleHistoryFetcher;
  historyRequestTimeoutMs?: number;
}>;

export class LiveCandleStreamManager implements HistoryFetchManagerBridge {
  /** @internal Exposed only for sibling modules in this folder. */
  public readonly entries = new IndexedStreamEntryMap();

  /** @internal Exposed only for sibling modules in this folder. */
  public readonly historyPrefetches = new Map<string, HistoryPrefetchRecord>();

  /** @internal Injectable so request lifecycle tests never depend on network timing. */
  public readonly fetchHistory: CandleHistoryFetcher;
  public readonly historyRequestTimeoutMs: number;

  public constructor(options: LiveCandleStreamManagerOptions = {}) {
    this.fetchHistory = options.fetchHistory ?? defaultCandleHistoryFetcher;
    this.historyRequestTimeoutMs = Number.isFinite(options.historyRequestTimeoutMs)
      ? Math.max(1, Math.floor(options.historyRequestTimeoutMs as number))
      : HISTORY_REQUEST_TIMEOUT_MS;
  }

  /**
   * Subscribes a UI component to a specific (symbol, timeframe) candle stream.
   * If the stream doesn't exist, it boots it up and initiates the initial REST fetch.
   * 
   * @param symbol The market symbol (e.g. 'EURUSD').
   * @param timeframe The requested bucket size (e.g. 'M1').
   * @param listener A callback fired whenever the canonical UI series changes.
   * @returns A cleanup function to unsubscribe and eventually GC the stream.
   */
  public subscribe(symbol: string, timeframe: string, listener: StreamListener): () => void {
    const normalizedSymbol = normalizeSymbol(symbol);
    const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
    if (!normalizedSymbol || !normalizedTimeframe) {
      return () => { };
    }

    const entry = this.ensureEntry(normalizedSymbol, normalizedTimeframe);
    const wasAlreadySubscribed = entry.listeners.has(listener);
    entry.listeners.add(listener);
    if (!wasAlreadySubscribed) {
      entry.consumers += 1;
    }
    this.reloadEmptyIdleHistory(entry);

    if (entry.candles.length > 0 || entry.error) {
      listener();
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;
      this.unsubscribeListener(entry.key, listener);
    };
  }

  /** O(1) check whether any active chart stream is currently open for `symbol`. */
  public hasActiveEntriesForSymbol(symbol: string): boolean {
    const normalizedSymbol = normalizeSymbol(symbol);
    if (!normalizedSymbol) {
      return false;
    }
    return this.entries.hasSymbol(normalizedSymbol);
  }

  /** Synchronously returns the currently materialized, UI-ready candle array. */
  public getCandles(symbol: string, timeframe: string): CandleParams[] {
    return this.entries.get(this.getKey(symbol, timeframe))?.candles ?? (EMPTY_CANDLES as CandleParams[]);
  }

  /** Returns metadata about the stream (loading status, error states, etc.) for UI overlays. */
  public getState(symbol: string, timeframe: string): CandleStreamState | null {
    const entry = this.entries.get(this.getKey(symbol, timeframe));
    if (!entry) {
      return null;
    }

    return {
      symbol: entry.symbol,
      timeframe: entry.timeframe,
      streamKey: entry.streamKey,
      requestId: entry.requestId,
      candles: entry.candles,
      loading: entry.loading,
      error: entry.error,
      isLiveConnected: entry.isLiveConnected,
      lastUpdateTime: entry.lastUpdateTime,
      seededFromCache: entry.seededFromCache,
    };
  }

  /** Forces a hard reset and re-fetch of the historical baseline for a given stream. */
  public refresh(symbol: string, timeframe: string): void {
    const entry = this.entries.get(this.getKey(symbol, timeframe));
    if (!entry) {
      return;
    }

    this.loadFreshHistory(entry);
  }

  /**
   * Requests a fresh REST baseline for an already-known chart context.
   * If the target stream does not exist yet, the next `subscribe()` call owns
   * the first load so symbol/timeframe switches never issue duplicate requests.
   */
  public refreshHistoryForContext(symbol: string, timeframe: string): void {
    const normalizedSymbol = normalizeSymbol(symbol);
    const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    const entry = this.entries.get(this.getKey(normalizedSymbol, normalizedTimeframe));
    if (!entry || this.isHistoryRequestActive(entry)) {
      return;
    }

    this.loadFreshHistory(entry);
  }

  /**
   * Backfills candle history after a live socket reconnect.
   *
   * A socket drop (for example WebSocket code 1006) stops live ticks while the
   * chart keeps its last history. When ticks resume, the first live bucket can
   * sit far ahead of that history, leaving a huge blank span of missing
   * candles. This sweep runs once per reconnect: every active subscribed
   * stream that already holds history and is not already fetching gets one
   * bounded REST refresh when either a live-edge gap is present or its
   * history seed is stale (more than two timeframe buckets old). The
   * `lastLiveEdgeGapRefreshBoundary` guard fires at most once per distinct
   * history boundary, so reconnect flapping cannot loop REST requests.
   */
  public refreshHistoryAfterReconnect(): void {
    for (const entry of Array.from(this.entries.values())) {
      if (entry.consumers <= 0 && entry.listeners.size === 0) {
        continue;
      }
      if (entry.historyCandles.length === 0 || entry.historyLastTime === null) {
        continue;
      }
      if (this.isHistoryRequestActive(entry)) {
        continue;
      }
      if (entry.lastLiveEdgeGapRefreshBoundary === entry.historyLastTime) {
        continue;
      }

      const firstLiveBucketTime = findFirstLiveBucketTime(entry.liveCandleMap, entry.historyLastTime);
      const hasGap = hasLiveEdgeHistoryGap(entry.historyLastTime, firstLiveBucketTime, entry.timeframe);
      if (!hasGap && !isStaleHistorySeed(entry.historyCandles, entry.timeframe)) {
        continue;
      }

      entry.lastLiveEdgeGapRefreshBoundary = entry.historyLastTime;
      logDebug('reconnect_history_refresh', {
        symbol: entry.symbol,
        timeframe: entry.timeframe,
        historyLastTime: entry.historyLastTime,
        firstLiveBucketTime,
      });
      this.loadFreshHistory(entry);
    }
  }

  /**
   * Fires one bounded history refresh when the first live bucket jumps past
   * missing intermediate candles (a live-edge gap). Returns false without
   * side effects when there is no gap, when a history request is already in
   * flight, or when this exact history boundary already triggered a refresh.
   */
  private tryRefreshLiveEdgeGap(
    entry: StreamEntry,
    firstLiveBucketTime: number | null | undefined,
  ): boolean {
    if (entry.historyCandles.length === 0 || entry.historyLastTime === null) {
      return false;
    }
    if (entry.lastLiveEdgeGapRefreshBoundary === entry.historyLastTime) {
      return false;
    }
    if (this.isHistoryRequestActive(entry)) {
      return false;
    }
    if (!hasLiveEdgeHistoryGap(entry.historyLastTime, firstLiveBucketTime, entry.timeframe)) {
      return false;
    }

    entry.lastLiveEdgeGapRefreshBoundary = entry.historyLastTime;
    logDebug('live_edge_gap_refresh', {
      symbol: entry.symbol,
      timeframe: entry.timeframe,
      historyLastTime: entry.historyLastTime,
      firstLiveBucketTime,
    });
    this.loadFreshHistory(entry);
    return true;
  }

  /**
   * Fetches the next chunk of older historical data when the user scrolls
   * to the left edge of the chart.
   */
  public paginateHistory(symbol: string, timeframe: string): void {
    const entry = this.entries.get(this.getKey(symbol, timeframe));
    if (!entry || entry.loading || entry.historyPageLoading || entry.historyCandles.length === 0) {
      return;
    }

    const effectiveMaxRendered = getEffectiveMaxRenderedHistoryCandles();
    const activeRenderLimit = Math.min(
      effectiveMaxRendered,
      Math.max(INITIAL_HISTORY_LIMIT, entry.renderHistoryLimit || INITIAL_HISTORY_LIMIT),
    );

    if (entry.historyCandles.length > activeRenderLimit) {
      // Cache hydration retains older exact backend bars internally. Reveal
      // those first; pagination should hit the network only after local truth
      // has been exhausted.
      entry.renderHistoryLimit = Math.min(
        effectiveMaxRendered,
        entry.historyCandles.length,
        activeRenderLimit + PAGINATED_HISTORY_LIMIT,
      );

      this.commit(entry);
      return;
    }

    if (activeRenderLimit >= effectiveMaxRendered && entry.candles.length >= effectiveMaxRendered) {
      return;
    }

    const pageToTime = entry.historyPaginationCursorTime ?? entry.historyCandles[0].time;
    if (!(pageToTime > 1)) {
      return;
    }

    const requestToTime = Math.max(1, pageToTime - 1);
    // Omit `from` on backward pagination: `history-backend/handlers/candles.go` runs
    // `ORDER BY time ASC LIMIT 500` whenever BOTH `from` and `to` are sent (creating a
    // ~2,500-bar gap and triggering 400/503 archive caps on H4/D1/MN). Sending ONLY `to`
    // keeps `latestWindow = true` and returns the contiguous 500 bars right before `to`.
    runLoadHistory(this, entry, PAGINATED_HISTORY_LIMIT, { to: requestToTime });
  }

  /** Proactively fetches and caches REST history in the background before a user explicitly opens the chart. */
  public async prefetchHistory(
    symbol: string,
    timeframe: string,
    limit = INITIAL_HISTORY_LIMIT,
  ): Promise<number> {
    const normalizedSymbol = normalizeSymbol(symbol);
    const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
    if (!normalizedSymbol || !normalizedTimeframe) {
      return 0;
    }

    const finiteRequestedLimit = Number.isFinite(limit)
      ? Math.floor(limit)
      : INITIAL_HISTORY_LIMIT;

    const requestedLimit = Math.min(
      getEffectiveMaxRenderedHistoryCandles(),
      Math.max(INITIAL_HISTORY_LIMIT, finiteRequestedLimit),
    );

    const key = this.getKey(normalizedSymbol, normalizedTimeframe);
    const entry = this.entries.get(key);
    const shouldLoadIntoActiveEntry = Boolean(
      entry && (
        requestedLimit > entry.renderHistoryLimit ||
        (
          requestedLimit === entry.renderHistoryLimit &&
          entry.historyCandles.length < requestedLimit &&
          !this.isHistoryRequestActive(entry)
        )
      ),
    );

    if (entry && shouldLoadIntoActiveEntry) {
      entry.renderHistoryLimit = requestedLimit;
      if (entry.historyCandles.length >= requestedLimit) {
        // Older exact bars are already retained: reveal them synchronously and
        // avoid another REST round trip.
        this.commit(entry);
        return entry.candles.length;
      }

      const pendingPrefetch = this.historyPrefetches.get(key);
      if (pendingPrefetch && pendingPrefetch.limit >= requestedLimit) {
        // A Quotes/action-sheet warm-up may already own this exact deep
        // request. Reuse it instead of launching a duplicate 500-bar request
        // when the retained Chart subscribes before that warm-up completes.
        return pendingPrefetch.promise;
      }

      // Upgrade an in-flight shallow initial load when backend status confirms
      // closure. runLoadHistory safely aborts/supersedes the old request.
      runLoadHistory(this, entry, requestedLimit);

      return entry.candles.length;
    }

    return runPrefetchHistory(
      this,
      normalizedSymbol,
      normalizedTimeframe,
      (s, t) => this.getKey(s, t),
      requestedLimit,
    );
  }

  /**
   * Restores a stream's initial state from local storage (SQLite/AsyncStorage)
   * to provide a zero-latency chart render while fresh REST history fetches in the background.
   */
  public hydrateFromCache(
    symbol: string,
    timeframe: string,
    candles: CandleParams[],
    renderLimit = INITIAL_HISTORY_LIMIT,
  ): void {
    const entry = this.entries.get(this.getKey(symbol, timeframe));

    // Show saved candles only until fresh history arrives.
    // Fresh history always replaces this cached starting point.
    if (!entry || candles.length === 0 || entry.historyCandles.length > 0) {
      return;
    }

    const finiteRenderLimit = Number.isFinite(renderLimit)
      ? Math.floor(renderLimit)
      : INITIAL_HISTORY_LIMIT;

    const safeRenderLimit = Math.min(
      getEffectiveMaxRenderedHistoryCandles(),
      Math.max(INITIAL_HISTORY_LIMIT, finiteRenderLimit),
    );

    // Retain validated older bars even though the first viewport materializes a
    // much smaller tail. A closed-market recovery can expose these exact bars
    // synchronously instead of throwing them away and calling REST again.
    const safeCandles = sanitizeCandlesForChart(candles, { timeframe: entry.timeframe })
      .slice(-getEffectiveMaxRetainedHistoryCandles());
    if (safeCandles.length === 0) {
      return;
    }

    entry.historyCandles = safeCandles;

    // Preserve any live ticks that arrived while saved candles were loading.
    entry.renderHistoryLimit = safeRenderLimit;
    entry.historyPaginationCursorTime = null;
    entry.seededFromCache = true;

    const { closedHistory } = splitRestHistoryCandles(
      safeCandles,
      entry.timeframe,
      getConfiguredCandlePriceBasis(),
    );

    entry.historyLastTime = closedHistory[closedHistory.length - 1]?.time ?? null;
    this.commit(entry);
  }

  /**
   * Enqueues an authoritative live candle update from the WebSocket backend.
   * This is buffered and eventually flushed into the UI state.
   */
  public ingestLiveCandle(rawCandle: unknown, symbol?: string, timeframe?: string): void {
    const candle = normalizeLiveCandle(rawCandle);
    if (!candle) {
      return;
    }

    const normalizedSymbol = normalizeSymbol(candle.symbol ?? symbol ?? '');
    let normalizedTimeframe =
      normalizeTimeframeStrict(candle.timeframe) ??
      normalizeTimeframeStrict(timeframe);

    if (!normalizedSymbol) {
      return;
    }

    if (!normalizedTimeframe) {
      const candidates = Array.from(this.entries.values()).filter((entry) => entry.symbol === normalizedSymbol);
      if (candidates.length !== 1) {
        logDebug('live_candle_ignored', {
          symbol: normalizedSymbol,
          reason: 'missing_timeframe_context',
          activeTimeframes: candidates.map((entry) => entry.timeframe),
        });

        return;
      }

      normalizedTimeframe = candidates[0].timeframe;
    }

    const entry = this.entries.get(this.getKey(normalizedSymbol, normalizedTimeframe));
    if (!entry) {
      return;
    }

    this.enqueueLiveEvent(entry, this.makeLiveEvent(entry, { type: 'live_candle', candle }));
  }

  /**
   * Extend the active candle of every (symbol, *) subscription using a single
   * real-time price tick from the quote feed.
   *   - Updates an existing backend bucket when one is present.
   *   - Opens the current tick bucket when the candle backend is stale, while
   *     preserving any missing backend buckets as visible gaps.
   *   - Never modifies closed history (gated by `historyLastTime`).
   *   - Backend `live_candle` snapshots can still overwrite a bucket, but
   *     only when the server-candle source mode is explicitly enabled.
   *
   * Why this exists: most broker WS candle channels emit on bar-close (or on
   * a slow cadence), but real-time price movement within the active bar
   * arrives only via the quote feed. This forwards tick data into a live
   * bucket so the forming candle visibly ticks in real time even when the
   * candle backend is late or only publishes history.
   */
  public extendActiveCandlesFromQuoteTick(
    symbol: string,
    options: {
      price: number;
      time: unknown;
      volume?: number;
      high?: number;
      low?: number;
      allowFlatNewBucket?: boolean;
    },
  ): void {
    const normalizedSymbol = normalizeSymbol(symbol);
    if (!normalizedSymbol) {
      return;
    }

    if (!Number.isFinite(options.price) || options.price <= 0) {
      return;
    }

    const timeSeconds = normalizeTimestampToSeconds(options.time);
    if (timeSeconds === null) {
      return;
    }

    const matchingEntries = this.entries.getBySymbol(normalizedSymbol);
    if (!matchingEntries || matchingEntries.size === 0) {
      return;
    }

    const high = Number.isFinite(options.high) && (options.high as number) > 0
      ? Math.max(options.price, options.high as number)
      : options.price;

    const low = Number.isFinite(options.low) && (options.low as number) > 0
      ? Math.min(options.price, options.low as number)
      : options.price;

    for (const entry of matchingEntries) {
      this.enqueueLiveEvent(
        entry,
        this.makeLiveEvent(entry, {
          type: 'quote_tick_extension',
          price: options.price,
          high,
          low,
          time: timeSeconds,
          volume: options.volume,
          allowFlatNewBucket: options.allowFlatNewBucket,
        }),
      );
    }
  }

  public dispose(): void {
    for (const key of Array.from(this.entries.keys())) {
      this.disposeEntry(key);
    }
  }

  /** @internal Used by historyFetching helpers; not part of the public API. */
  public notify(entry: StreamEntry): void {
    entry.listeners.forEach((listener) => {
      try {
        listener();
      } catch (error) {
        console.error('[CANDLE-STREAM] listener failed', error);
      }
    });
  }

  /** @internal Used by historyFetching helpers; not part of the public API. */
  public applyLiveEvents(entry: StreamEntry, events: BufferedLiveEvent[]): boolean {
    let changed = false;
    const prevMeta = lastCommittedSeriesMeta.get(entry);
    for (const event of events) {
      if (event.type === 'live_candle') {
        if (event.candle.symbol && normalizeSymbol(event.candle.symbol) !== entry.symbol) {
          continue;
        }

        if (event.candle.timeframe !== undefined) {
          const candleTimeframe = normalizeTimeframeStrict(event.candle.timeframe);
          if (!candleTimeframe || candleTimeframe !== entry.timeframe) {
            continue;
          }
        }

        const result = applyLiveCandleToCandleMap(entry.liveCandleMap, event.candle, entry.timeframe, {
          historyCutoffTime: entry.historyLastTime,
        });

        if (result.ignored && shouldLog()) {
          logDebug('live_candle_ignored', {
            symbol: entry.symbol,
            timeframe: entry.timeframe,
            reason: result.reason,
            candleTime: event.candle.time,
            historyLastTime: entry.historyLastTime,
          });
        }

        if (result.changed) {
          changed = true;
          if (prevMeta) {
            const mutatedTime = result.candle?.time ?? null;
            if (
              mutatedTime === null ||
              (prevMeta.lastLiveBucketTime !== null && mutatedTime < prevMeta.lastLiveBucketTime)
            ) {
              prevMeta.dirtyNonTailLive = true;
            } else if (entry.historyLastTime === null || mutatedTime > entry.historyLastTime) {
              if (
                prevMeta.pendingMaxLiveBucketTime === null ||
                mutatedTime > prevMeta.pendingMaxLiveBucketTime
              ) {
                prevMeta.pendingMaxLiveBucketTime = mutatedTime;
              }
            }
          }
        }
      } else if (event.type === 'quote_tick_extension') {
        const result = this.applyQuoteTickExtension(entry, event);
        if (result.changed) {
          changed = true;
          if (prevMeta) {
            const mutatedTime = result.candle?.time ?? null;
            if (
              mutatedTime === null ||
              (prevMeta.lastLiveBucketTime !== null && mutatedTime < prevMeta.lastLiveBucketTime)
            ) {
              prevMeta.dirtyNonTailLive = true;
            } else if (entry.historyLastTime === null || mutatedTime > entry.historyLastTime) {
              if (
                prevMeta.pendingMaxLiveBucketTime === null ||
                mutatedTime > prevMeta.pendingMaxLiveBucketTime
              ) {
                prevMeta.pendingMaxLiveBucketTime = mutatedTime;
              }
            }
          }
        }
      }
    }

    return changed;
  }

  /** @internal Used by historyFetching helpers; not part of the public API. */
  public commit(entry: StreamEntry): void {
    // Keep the live forming-candle map bounded on long-running sessions so old buckets
    // covered by history or beyond the retention window cannot grow indefinitely.
    const scale = getMemoryBudgetScale();
    const effectiveLiveHistoryLimit =
      scale >= 1
        ? DEFAULT_HISTORY_LIMIT
        : Math.min(DEFAULT_HISTORY_LIMIT, Math.max(500, Math.round(DEFAULT_HISTORY_LIMIT * scale)));
    const maxLiveMapSize = effectiveLiveHistoryLimit + 128;
    if (entry.liveCandleMap.size > maxLiveMapSize) {
      const cutoff = entry.historyLastTime;
      if (cutoff !== null) {
        for (const time of entry.liveCandleMap.keys()) {
          if (time <= cutoff) {
            entry.liveCandleMap.delete(time);
          }
        }
      }
      if (entry.liveCandleMap.size > maxLiveMapSize) {
        const sortedTimes = Array.from(entry.liveCandleMap.keys()).sort((a, b) => a - b);
        const dropCount = sortedTimes.length - effectiveLiveHistoryLimit;
        for (let i = 0; i < dropCount; i += 1) {
          entry.liveCandleMap.delete(sortedTimes[i]);
        }
      }
      lastCommittedSeriesMeta.delete(entry);
    }

    // History is fetched ONLY on a fresh load (app open / symbol / timeframe
    // change) and on user-driven pagination. We deliberately do NOT auto-refresh
    // here: live ticks update the forming candle in place, and a closed candle is
    // never re-pulled or replaced, so a finalized candle stays exactly as it
    // looked while forming (no reload/flicker, no live→history shape change).
    const renderHistoryLimit = Math.min(
      getEffectiveMaxRenderedHistoryCandles(),
      Math.max(INITIAL_HISTORY_LIMIT, entry.renderHistoryLimit || INITIAL_HISTORY_LIMIT),
    );

    // O(1) tail-only fast path for 60Hz live forming-candle ticks (and single-bar
    // rollover appends): runs BEFORE `materializeLiveCandleMap` and works regardless
    // of how many closed live bars have accumulated in `entry.liveCandleMap`, so
    // long sessions never fall back to rebuilding/sorting/cloning 4,000+ bars every 16ms.
    const prevMeta = lastCommittedSeriesMeta.get(entry);
    const previousCandles = entry.candles;
    if (
      prevMeta &&
      !prevMeta.dirtyNonTailLive &&
      previousCandles.length > 0 &&
      prevMeta.historyCandles === entry.historyCandles &&
      prevMeta.historyLastTime === entry.historyLastTime &&
      prevMeta.renderHistoryLimit === renderHistoryLimit &&
      prevMeta.liveMapRef === entry.liveCandleMap
    ) {
      const currentLiveSize = entry.liveCandleMap.size;
      const isSameSizeUpdate = currentLiveSize === prevMeta.liveMapSize && currentLiveSize > 0;
      const isSingleNewBarAppend =
        currentLiveSize === prevMeta.liveMapSize + 1 &&
        previousCandles.length < renderHistoryLimit;

      if (isSameSizeUpdate || isSingleNewBarAppend) {
        // Use incrementally tracked `lastLiveBucketTime` / `pendingMaxLiveBucketTime`
        // instead of scanning all `liveCandleMap.keys()` (up to 2,628 keys) on every tick.
        const maxLiveTime = isSameSizeUpdate
          ? prevMeta.lastLiveBucketTime
          : (prevMeta.pendingMaxLiveBucketTime ?? findNewestLiveBucketTime(entry.liveCandleMap, entry.historyLastTime));
        const prevTail = previousCandles[previousCandles.length - 1];

        if (isSameSizeUpdate && maxLiveTime !== null && maxLiveTime === prevTail.time && prevMeta.lastLiveBucketTime === maxLiveTime) {
          const rawTail = entry.liveCandleMap.get(maxLiveTime);
          if (rawTail && (prevMeta.historyMaxTime === null || maxLiveTime > prevMeta.historyMaxTime)) {
            const safeTailArr = sanitizeCandlesForChart([materializeSingleLiveCandle(rawTail)], {
              timeframe: entry.timeframe,
            });
            if (safeTailArr.length === 1) {
              const nextTailParam = toCandleParams(safeTailArr)[0];
              const previousLoading = entry.loading;
              const previousLiveConnected = entry.isLiveConnected;
              entry.loading = entry.historyLoading || entry.historyPageLoading;
              entry.isLiveConnected = true;
              entry.lastUpdateTime = Date.now();
              prevMeta.pendingMaxLiveBucketTime = null;

              if (isTailBarValuesEqual(prevTail, nextTailParam)) {
                if (entry.loading !== previousLoading || entry.isLiveConnected !== previousLiveConnected) {
                  this.notify(entry);
                }
                return;
              }

              const nextFrozen = previousCandles.slice();
              nextFrozen[nextFrozen.length - 1] = Object.freeze({ ...nextTailParam });
              const frozenSeries = Object.freeze(nextFrozen) as unknown as CandleParams[];
              entry.candles = frozenSeries;
              markCandlesDeepFrozen(frozenSeries as unknown as typeof safeTailArr);
              candleMemoryCache.setSanitized(
                entry.symbol,
                entry.timeframe,
                frozenSeries as unknown as typeof safeTailArr,
                { hasCommittedHistory: entry.historyCandles.length > 0 },
              );
              this.notify(entry);
              return;
            }
          }
        } else if (
          isSingleNewBarAppend &&
          maxLiveTime !== null &&
          maxLiveTime > prevTail.time &&
          (prevMeta.lastLiveBucketTime === null || prevMeta.lastLiveBucketTime === prevTail.time) &&
          (prevMeta.historyMaxTime === null || maxLiveTime > prevMeta.historyMaxTime)
        ) {
          // Ensure the previous tail bar did not also change OHLCV in the same batch;
          // if it did, fall through to the full merge path so both bars update together.
          const prevLiveBar = entry.liveCandleMap.get(prevTail.time);
          const prevTailPriceIntact =
            !prevLiveBar ||
            (prevLiveBar.open === prevTail.open &&
              prevLiveBar.high === prevTail.high &&
              prevLiveBar.low === prevTail.low &&
              prevLiveBar.close === prevTail.close &&
              (prevLiveBar.volume ?? 0) === (prevTail.volume ?? 0) &&
              prevLiveBar.tickVolume === prevTail.tickVolume &&
              prevLiveBar.realVolume === prevTail.realVolume);

          const rawNewTail = entry.liveCandleMap.get(maxLiveTime);
          if (prevTailPriceIntact && rawNewTail) {
            const safeTailArr = sanitizeCandlesForChart([materializeSingleLiveCandle(rawNewTail)], {
              timeframe: entry.timeframe,
            });
            if (safeTailArr.length === 1) {
              const nextTailParam = toCandleParams(safeTailArr)[0];
              entry.loading = entry.historyLoading || entry.historyPageLoading;
              entry.isLiveConnected = true;
              entry.lastUpdateTime = Date.now();

              const nextFrozen = previousCandles.slice();
              nextFrozen.push(Object.freeze({ ...nextTailParam }));
              if (prevLiveBar?.closed === true && prevTail.closed !== true) {
                nextFrozen[nextFrozen.length - 2] = Object.freeze({ ...prevTail, closed: true });
              }
              const frozenSeries = Object.freeze(nextFrozen) as unknown as CandleParams[];
              entry.candles = frozenSeries;
              markCandlesDeepFrozen(frozenSeries as unknown as typeof safeTailArr);
              candleMemoryCache.setSanitized(
                entry.symbol,
                entry.timeframe,
                frozenSeries as unknown as typeof safeTailArr,
                { hasCommittedHistory: entry.historyCandles.length > 0 },
              );
              prevMeta.liveMapSize = currentLiveSize;
              prevMeta.lastLiveBucketTime = maxLiveTime;
              prevMeta.pendingMaxLiveBucketTime = null;
              prevMeta.dirtyNonTailLive = false;
              this.notify(entry);
              // Only the first-ever live bucket can open a live-edge gap here;
              // later appends were already checked when their first bucket
              // appeared, and same-size tail updates never create a new gap.
              if (currentLiveSize === 1) {
                this.tryRefreshLiveEdgeGap(entry, maxLiveTime);
              }
              return;
            }
          }
        }
      }
    }

    const liveCandles = materializeLiveCandleMap(entry.liveCandleMap, entry.historyLastTime, {
      preserveProvenance: true,
    });

    // Incremental tail merge when history is unchanged and every live bucket sits
    // strictly after `prevMeta.historyMaxTime`: reuse the already-sanitized history
    // prefix from `previousCandles` instead of rebuilding/sorting a 6,000-entry Map.
    let safeNextCandles: Candle[] | null = null;
    if (
      prevMeta &&
      prevMeta.historyCandles === entry.historyCandles &&
      prevMeta.historyLastTime === entry.historyLastTime &&
      prevMeta.renderHistoryLimit === renderHistoryLimit &&
      prevMeta.historyMaxTime !== null &&
      previousCandles.length > 0 &&
      liveCandles.length > 0 &&
      liveCandles[0].time > prevMeta.historyMaxTime
    ) {
      let histEnd = previousCandles.length;
      while (histEnd > 0 && previousCandles[histEnd - 1].time > prevMeta.historyMaxTime) {
        histEnd -= 1;
      }
      const safeLiveTail = sanitizeCandlesForChart(liveCandles, { timeframe: entry.timeframe });
      const maxHistoryNeeded = Math.max(0, renderHistoryLimit - safeLiveTail.length);
      const expectedHistoryCount = Math.min(entry.historyCandles.length, maxHistoryNeeded);
      if (histEnd >= expectedHistoryCount) {
        const histStart = histEnd - expectedHistoryCount;
        const mergedTailSeries = new Array<Candle>(expectedHistoryCount + safeLiveTail.length);
        for (let i = 0; i < expectedHistoryCount; i += 1) {
          mergedTailSeries[i] = previousCandles[histStart + i];
        }
        for (let i = 0; i < safeLiveTail.length; i += 1) {
          mergedTailSeries[expectedHistoryCount + i] = safeLiveTail[i];
        }
        safeNextCandles = mergedTailSeries;
      }
    }

    if (safeNextCandles === null) {
      const nextCandles = buildFreshHistoryLiveCandleSeries(
        entry.historyCandles,
        liveCandles,
        entry.timeframe,
        renderHistoryLimit,
        { closedHistoryLastTime: entry.historyLastTime, preserveProvenance: true },
      );

      safeNextCandles = sanitizeCandlesForChart(nextCandles, { timeframe: entry.timeframe });
    }

    logCandleSeriesDiagnosticsInDevelopment(
      'live_stream_commit',
      safeNextCandles,
      {
        symbol: entry.symbol,
        timeframe: entry.timeframe,
        source: 'history_live_merge',
        requestId: entry.requestId,
        subscriptionId: entry.streamKey,
        componentName: 'LiveCandleStreamManager',
        timeframeMs: getTimeframeSeconds(entry.timeframe) * 1000,
      },
    );

    const nextParams = toCandleParams(safeNextCandles);
    const previousLoading = entry.loading;
    const previousLiveConnected = entry.isLiveConnected;
    entry.loading = entry.historyLoading || entry.historyPageLoading;
    entry.isLiveConnected = true;
    entry.lastUpdateTime = Date.now();

    let historyMaxTime: number | null =
      prevMeta && prevMeta.historyCandles === entry.historyCandles
        ? prevMeta.historyMaxTime
        : null;
    if (historyMaxTime === null && entry.historyCandles.length > 0) {
      for (let i = 0; i < entry.historyCandles.length; i += 1) {
        const t = entry.historyCandles[i].time;
        if (historyMaxTime === null || t > historyMaxTime) {
          historyMaxTime = t;
        }
      }
    }

    lastCommittedSeriesMeta.set(entry, {
      historyCandles: entry.historyCandles,
      historyLastTime: entry.historyLastTime,
      historyMaxTime,
      renderHistoryLimit,
      liveMapRef: entry.liveCandleMap,
      liveMapSize: entry.liveCandleMap.size,
      lastLiveBucketTime: liveCandles.length > 0 ? liveCandles[liveCandles.length - 1].time : null,
      pendingMaxLiveBucketTime: null,
      dirtyNonTailLive: false,
    });

    if (isSameSeries(entry.candles, nextParams)) {
      markCandlesPreSanitized(safeNextCandles);
      candleMemoryCache.set(entry.symbol, entry.timeframe, safeNextCandles, {
        hasCommittedHistory: entry.historyCandles.length > 0,
      });
      if (
        entry.loading !== previousLoading
        || entry.isLiveConnected !== previousLiveConnected
      ) {
        this.notify(entry);
      }

      this.tryRefreshLiveEdgeGap(entry, liveCandles[0]?.time);
      return;
    }

    // Reuse already-frozen historical prefix objects across live tick commits
    // so only changed tail candle(s) are cloned and frozen instead of allocating
    // 2,500+ fresh objects on every commit.
    const frozen = new Array<CandleParams>(nextParams.length);
    for (let i = 0; i < nextParams.length; i += 1) {
      const nextBar = nextParams[i];
      const prevBar = i < previousCandles.length ? previousCandles[i] : undefined;
      if (
        prevBar &&
        (prevBar === nextBar || (
          prevBar.time === nextBar.time &&
          prevBar.open === nextBar.open &&
          prevBar.high === nextBar.high &&
          prevBar.low === nextBar.low &&
          prevBar.close === nextBar.close &&
          prevBar.volume === nextBar.volume &&
          prevBar.tickVolume === nextBar.tickVolume &&
          prevBar.realVolume === nextBar.realVolume &&
          prevBar.source === nextBar.source &&
          prevBar.closed === nextBar.closed
        ))
      ) {
        frozen[i] = prevBar;
      } else {
        frozen[i] = Object.freeze({ ...nextBar });
      }
    }
    const frozenSeries = Object.freeze(frozen) as unknown as CandleParams[];
    entry.candles = frozenSeries;

    // Store the deep-frozen immutable series directly in `candleMemoryCache` so
    // reads avoid cloning up to 2,500 candle objects and writes skip re-sanitizing.
    markCandlesDeepFrozen(frozenSeries as unknown as Candle[]);
    candleMemoryCache.setSanitized(entry.symbol, entry.timeframe, frozenSeries as unknown as Candle[], {
      hasCommittedHistory: entry.historyCandles.length > 0,
    });

    this.notify(entry);

    // The first live bucket is the head of the materialized live overlay
    // (already filtered to buckets after closed history). If it jumped past
    // missing intermediate candles, backfill them with one bounded refresh.
    this.tryRefreshLiveEdgeGap(entry, liveCandles[0]?.time);
  }

  // Creates (or returns) the internal StreamEntry for a (symbol, timeframe)
  // pair, immediately seeding it from RAM or disk cache before requesting REST.
  private ensureEntry(symbol: string, timeframe: Timeframe): StreamEntry {
    const key = this.getKey(symbol, timeframe);
    const existing = this.entries.get(key);
    if (existing) {
      // Refresh LRU insertion order so active streams stay at the newest tail.
      this.entries.touch(key);
      return existing;
    }

    // Enforce global LRU cap on live stream entries by evicting oldest idle
    // (`consumers === 0`) entries first before allocating a new stream.
    const maxLiveEntries = getEffectiveMaxLiveStreamEntries();
    if (this.entries.size >= maxLiveEntries) {
      for (const [candidateKey, candidate] of this.entries) {
        if (this.entries.size < maxLiveEntries) {
          break;
        }
        if (candidate.consumers <= 0 && candidate.listeners.size === 0) {
          this.disposeEntry(candidateKey);
        }
      }
    }

    const entry: StreamEntry = {
      key,
      symbol,
      timeframe,
      requestId: 0,
      streamKey: createCandleStreamKey(symbol, timeframe),
      historyCandles: [],
      liveCandleMap: new Map(),
      historyLastTime: null,
      lastLiveEdgeGapRefreshBoundary: null,
      historyPaginationCursorTime: null,
      renderHistoryLimit: INITIAL_HISTORY_LIMIT,
      candles: EMPTY_CANDLES as CandleParams[],
      listeners: new Set(),
      consumers: 0,
      loading: true,
      historyLoading: false,
      historyPageLoading: false,
      error: null,
      isLiveConnected: false,
      lastUpdateTime: null,
      abortController: null,
      historyRequestTimeoutTimer: null,
      bufferedEvents: [],
      pendingEvents: [],
      flushFrame: null,
      flushTimer: null,
      eventOrder: 0,
      historyRetryTimer: null,
      historyRetryResumeUnsubscribe: null,
      historyRetryAttempt: 0,
      seededFromCache: false,
    };

    this.entries.set(key, entry);

    const memoryCachedCandles = candleMemoryCache.get(symbol, timeframe);
    if (memoryCachedCandles.length > 0) {
      // Startup prefetch stores fresh history in memory before the Chart tab is
      // opened.  Seed the new stream from it synchronously so first tab entry
      // can paint immediately while REST refreshes in the background.
      this.hydrateFromCache(
        symbol,
        timeframe,
        memoryCachedCandles as CandleParams[],
        Math.min(PAGINATED_HISTORY_LIMIT, memoryCachedCandles.length),
      );
    } else {
      void hydratePersistedCandleCache(symbol, timeframe).then((persisted) => {
        const live = this.entries.get(key);
        if (!live || live.historyCandles.length > 0 || persisted.length === 0) {
          return;
        }

        this.hydrateFromCache(symbol, timeframe, persisted as CandleParams[]);
      });
    }

    // A live-edge gap refresh fired by the seed commit above already owns
    // the fresh fetch; starting another load here would supersede and
    // duplicate it.
    if (!this.isHistoryRequestActive(entry)) {
      this.loadFreshHistory(entry);
    }

    return entry;
  }

  private isHistoryRequestActive(entry: StreamEntry): boolean {
    // A pending background prefetch deliberately does NOT count as active:
    // loadFreshHistory chains onto it and issues a real load only if the
    // prefetch yields no candles. Treating it as active made a failed
    // prefetch permanently swallow the history load for symbol switches and
    // re-subscribes (blank history while live ticks keep painting).
    return (
      entry.historyLoading ||
      entry.historyPageLoading ||
      Boolean(entry.abortController)
    );
  }

  // Initiates a fresh REST history load — or joins an already in-flight
  // background prefetch for the same key to avoid duplicate network calls.
  private loadFreshHistory(entry: StreamEntry): void {
    const initialLoadLimit = Math.min(
      PAGINATED_HISTORY_LIMIT,
      Math.max(INITIAL_HISTORY_LIMIT, entry.renderHistoryLimit || INITIAL_HISTORY_LIMIT),
    );

    entry.renderHistoryLimit = initialLoadLimit;
    entry.historyPaginationCursorTime = null;

    const pendingPrefetchRecord = this.historyPrefetches.get(entry.key);
    if (pendingPrefetchRecord) {
      // If a warm-up is already fetching this history, wait for it.
      // Start another request only if it produced no usable candles.
      // A warm-up join is background work when a cache seed already exists.
      // Keep that seed visible and keep live ticks flowing while it settles.
      entry.loading = entry.historyCandles.length === 0;
      this.notify(entry);
      this.joinPendingHistoryPrefetch(entry, pendingPrefetchRecord, initialLoadLimit);

      return;
    }

    runLoadHistory(this, entry, initialLoadLimit);
  }

  private joinPendingHistoryPrefetch(
    entry: StreamEntry,
    pendingPrefetchRecord: HistoryPrefetchRecord,
    initialLoadLimit: number,
  ): void {
    const settlePendingPrefetch = (result: 'settled' | 'timed_out') => {
      // A timed-out warm-up must stop owning this key. Otherwise every future
      // A -> B -> A revisit joins the same never-settling promise and only a
      // full JS-runtime/app restart can recover it.
      if (
        result === 'timed_out'
        && this.historyPrefetches.get(entry.key) === pendingPrefetchRecord
      ) {
        this.historyPrefetches.delete(entry.key);
      }

      const live = this.entries.get(entry.key);
      if (!live) {
        return;
      }

      if (
        live.historyLoading ||
        live.historyPageLoading ||
        live.abortController
      ) {
        // A real load is in flight and owns the flag (settleIdleLoading
        // leaves it raised in that case). Settle here instead of leaving
        // the spinner up until some unrelated live tick commits.
        this.settleIdleLoading(live);
        return;
      }

      // A deeper warm-up (market-closed history depth) replaced the shallow
      // one joined here; the replaced request settles with 0 while the deeper
      // response is still in flight. Join that one instead of issuing a third
      // request for the same history.
      const supersedingPrefetchRecord = this.historyPrefetches.get(entry.key);
      if (supersedingPrefetchRecord && supersedingPrefetchRecord !== pendingPrefetchRecord) {
        this.joinPendingHistoryPrefetch(live, supersedingPrefetchRecord, initialLoadLimit);
        return;
      }

      if (
        live.historyCandles.length > 0 &&
        !isStaleHistorySeed(live.historyCandles, live.timeframe)
      ) {
        // The warm-up supplied fresh renderable history (or the cached seed
        // is still within two buckets of now), so no extra REST request is
        // needed. Settle loading here because a revisit seeded from cache
        // reaches this branch by construction and nothing else would ever
        // recompute it.
        this.settleIdleLoading(live);
        return;
      }

      // No usable fresh history: either there is no seed at all, or the only
      // seed is stale cache history. A stale seed must not suppress a fresh
      // REST fetch after a failed or timed-out warm-up — that trap left the
      // chart painted with old candles and a permanent blank live-edge gap.
      // Remember this history boundary so the fallback fires at most once
      // per boundary, exactly like the live-edge gap refresh.
      if (live.historyCandles.length > 0 && live.historyLastTime !== null) {
        live.lastLiveEdgeGapRefreshBoundary = live.historyLastTime;
      }

      const fallbackLoadLimit = Math.min(
        PAGINATED_HISTORY_LIMIT,
        Math.max(INITIAL_HISTORY_LIMIT, live.renderHistoryLimit || initialLoadLimit),
      );

      runLoadHistory(this, live, fallbackLoadLimit);
    };

    // Rejections and transport-level hangs both settle this join. The latter
    // falls back after a bounded wait instead of gating this context forever.
    void waitForHistoryPrefetchSettlement(pendingPrefetchRecord.promise)
      .then(settlePendingPrefetch);
  }

  /**
   * Recomputes `loading` from the two flags that actually own it and publishes
   * the result. Used on paths that finish without issuing a history request of
   * their own, where no `commit()` is guaranteed to follow and would otherwise
   * leave `loading` stranded true for the lifetime of the entry.
   */
  private settleIdleLoading(entry: StreamEntry): void {
    const previousLoading = entry.loading;
    entry.loading = entry.historyLoading || entry.historyPageLoading;
    if (entry.loading !== previousLoading) {
      this.notify(entry);
    }
  }

  private reloadEmptyIdleHistory(entry: StreamEntry): void {
    if (this.isHistoryRequestActive(entry)) {
      return;
    }

    if (entry.historyCandles.length === 0) {
      this.loadFreshHistory(entry);
      return;
    }

    // Re-subscribing to a stream whose only history is a stale cache seed
    // must not strand the chart on that seed: refresh it once per history
    // boundary (the same guard the live-edge gap refresh uses), so a fresh
    // REST fetch always replaces stale cached history.
    if (
      entry.seededFromCache &&
      entry.historyLastTime !== null &&
      entry.lastLiveEdgeGapRefreshBoundary !== entry.historyLastTime &&
      isStaleHistorySeed(entry.historyCandles, entry.timeframe)
    ) {
      entry.lastLiveEdgeGapRefreshBoundary = entry.historyLastTime;
      logDebug('stale_seed_history_refresh', {
        symbol: entry.symbol,
        timeframe: entry.timeframe,
        historyLastTime: entry.historyLastTime,
      });
      this.loadFreshHistory(entry);
    }
  }

  private unsubscribeListener(key: string, listener: StreamListener): void {
    const entry = this.entries.get(key);
    if (!entry) {
      return;
    }

    if (entry.listeners.delete(listener)) {
      entry.consumers = Math.max(0, entry.consumers - 1);
    }
    if (entry.consumers === 0 && entry.listeners.size === 0) {
      this.disposeEntry(key);
    }
  }

  // Aborts in-flight requests, cancels all timers/animation frames, clears
  // event buffers, and removes the stream entry from memory.
  private disposeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) {
      return;
    }

    entry.abortController?.abort();
    if (entry.historyRequestTimeoutTimer) {
      clearTimeout(entry.historyRequestTimeoutTimer);
      entry.historyRequestTimeoutTimer = null;
    }

    if (entry.flushFrame !== null) {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(entry.flushFrame);
      }

      entry.flushFrame = null;
    }

    if (entry.flushTimer) {
      clearTimeout(entry.flushTimer);
      entry.flushTimer = null;
    }

    if (entry.historyRetryTimer) {
      clearTimeout(entry.historyRetryTimer);
      entry.historyRetryTimer = null;
    }

    if (entry.historyRetryResumeUnsubscribe) {
      entry.historyRetryResumeUnsubscribe();
      entry.historyRetryResumeUnsubscribe = null;
    }

    entry.bufferedEvents = [];
    entry.pendingEvents = [];
    entry.listeners.clear();
    lastFlushAtByEntry.delete(entry);
    this.entries.delete(key);
  }

  // Queues an incoming live candle or quote tick: holds it in `bufferedEvents`
  // while initial cold history loads, or schedules a batched frame flush otherwise.
  private enqueueLiveEvent(entry: StreamEntry, event: BufferedLiveEvent): void {
    if (!this.entries.has(entry.key)) {
      return;
    }

    // Amortized chunked trim avoids copying 4,096 refs on every tick when
    // `historyLoading` stalls or a burst exceeds the scaled event buffer cap.
    const maxBufferedEvents = getEffectiveMaxBufferedLiveEvents();
    const trimSlack = Math.min(
      LIVE_BUFFER_TRIM_SLACK,
      Math.max(128, Math.round(LIVE_BUFFER_TRIM_SLACK * getMemoryBudgetScale())),
    );
    if (entry.historyLoading) {
      entry.bufferedEvents.push(event);
      if (entry.bufferedEvents.length > maxBufferedEvents + trimSlack) {
        entry.bufferedEvents.splice(0, entry.bufferedEvents.length - maxBufferedEvents);
      }

      return;
    }

    entry.pendingEvents.push(event);
    if (entry.pendingEvents.length > maxBufferedEvents + trimSlack) {
      // Burst of live events: keep only the most recent ones and flush them. We
      // intentionally do NOT re-pull history here — history loads only on a fresh
      // open / symbol / timeframe change, never as an automatic resync.
      entry.pendingEvents.splice(0, entry.pendingEvents.length - maxBufferedEvents);
    }

    this.scheduleFlush(entry);
  }

  // Schedules a single coalesced flush of queued live events using both
  // `requestAnimationFrame` and a 16ms timeout fallback (whichever fires first wins).
  private scheduleFlush(entry: StreamEntry): void {
    if (entry.flushFrame !== null || entry.flushTimer) {
      return;
    }

    const flushPendingEvents = () => {
      if (entry.flushFrame !== null) {
        try {
          if (typeof globalThis.cancelAnimationFrame === 'function') {
            globalThis.cancelAnimationFrame(entry.flushFrame);
          }
        } catch (_error) {
          // The frame may already be executing.
        }
      }

      if (entry.flushTimer) {
        clearTimeout(entry.flushTimer);
      }

      entry.flushFrame = null;
      entry.flushTimer = null;
      const live = this.entries.get(entry.key);
      if (!live || live.pendingEvents.length === 0) {
        return;
      }

      lastFlushAtByEntry.set(live, Date.now());

      const events = live.pendingEvents.splice(0);
      if (events.length > 1) {
        events.sort((left, right) => getEventTime(left) - getEventTime(right) || left.order - right.order);
      }

      const changed = this.applyLiveEvents(live, events);
      if (changed) {
        this.commit(live);
      }
    };

    // Paint on the next frame while merging bursts, but arm a simultaneous
    // timeout. Android can indefinitely defer a retained/hidden surface rAF;
    // whichever callback wins cancels the other and clears both handles.
    // On iOS ProMotion (120Hz), gate rAF by `lastFlushAt` (>= FLUSH_INTERVAL_MS)
    // so leading-edge ticks merge on the next vsync (0-8.33ms) while bursts
    // within 16ms coalesce via a trailing timeout at <=60Hz.
    if (isIosRuntime) {
      const lastFlushAt = lastFlushAtByEntry.get(entry) ?? 0;
      const elapsed = Date.now() - lastFlushAt;
      if (elapsed >= FLUSH_INTERVAL_MS && typeof globalThis.requestAnimationFrame === 'function') {
        entry.flushTimer = setTimeout(flushPendingEvents, FLUSH_INTERVAL_MS);
        try {
          entry.flushFrame = globalThis.requestAnimationFrame(flushPendingEvents);
        } catch (_error) {
          entry.flushFrame = null;
        }
      } else {
        entry.flushTimer = setTimeout(
          flushPendingEvents,
          elapsed >= FLUSH_INTERVAL_MS ? FLUSH_INTERVAL_MS : Math.max(1, FLUSH_INTERVAL_MS - elapsed),
        );
      }
      return;
    }

    // On Android (90-120Hz), gate rAF by `lastFlushAt` (>= ANDROID_FLUSH_INTERVAL_MS, 33ms / ~30Hz)
    // so leading-edge ticks paint on the next vsync while rapid bursts coalesce via a single
    // trailing timeout instead of churning Hermes/WebView candle arrays every 8-11ms.
    if (isAndroidRuntime) {
      const lastFlushAt = lastFlushAtByEntry.get(entry) ?? 0;
      const elapsed = Date.now() - lastFlushAt;
      if (elapsed >= ANDROID_FLUSH_INTERVAL_MS && typeof globalThis.requestAnimationFrame === 'function') {
        entry.flushTimer = setTimeout(flushPendingEvents, ANDROID_FLUSH_INTERVAL_MS);
        try {
          entry.flushFrame = globalThis.requestAnimationFrame(flushPendingEvents);
        } catch (_error) {
          entry.flushFrame = null;
        }
      } else {
        entry.flushTimer = setTimeout(
          flushPendingEvents,
          elapsed >= ANDROID_FLUSH_INTERVAL_MS
            ? ANDROID_FLUSH_INTERVAL_MS
            : Math.max(1, ANDROID_FLUSH_INTERVAL_MS - elapsed),
        );
      }
      return;
    }

    entry.flushTimer = setTimeout(flushPendingEvents, FLUSH_INTERVAL_MS);
    if (typeof globalThis.requestAnimationFrame === 'function') {
      try {
        entry.flushFrame = globalThis.requestAnimationFrame(flushPendingEvents);
      } catch (_error) {
        entry.flushFrame = null;
      }
    }
  }

  private applyQuoteTickExtension(
    entry: StreamEntry,
    event: {
      price: number;
      time: number;
      volume?: number;
      high?: number;
      low?: number;
      allowFlatNewBucket?: boolean;
    },
  ): { changed: boolean; candle: Candle | null } {
    const restTail = entry.historyCandles[entry.historyCandles.length - 1] ?? null;
    const result = applyQuoteTickExtensionToCandleMap(
      entry.liveCandleMap,
      {
        price: event.price,
        high: event.high,
        low: event.low,
        time: event.time,
        volume: event.volume,
      },
      entry.timeframe,
      {
        historyCutoffTime: entry.historyLastTime,
        latestHistoryCandle: restTail,
        allowFlatNewBucket: event.allowFlatNewBucket,
      },
    );

    return result;
  }

  private makeLiveEvent(
    entry: StreamEntry,
    event: UnorderedLiveEvent,
  ): BufferedLiveEvent {
    entry.eventOrder += 1;
    return { ...event, order: entry.eventOrder } as BufferedLiveEvent;
  }

  /**
   * Releases idle candle streams, stale prefetches, and deep off-screen candle history
   * under OS memory warnings or app backgrounding so constrained devices stay well under
   * Jetsam / Android LMK limits without clearing the active visible viewport.
   */
  public trimMemoryForPressure(reason: 'background' | 'memoryWarning' | 'manual' | 'tradeClose' | 'tradeBurst'): void {
    const scale = getMemoryBudgetScale();
    const maxRetainedBars =
      reason === 'memoryWarning' || reason === 'manual'
        ? Math.max(200, Math.round(400 * scale))
        : Math.max(400, Math.round(1200 * scale));

    // Drop speculative history prefetches immediately.
    if (this.historyPrefetches.size > 0) {
      this.historyPrefetches.clear();
    }

    for (const [key, entry] of Array.from(this.entries.entries())) {
      // Any stream with zero active UI consumers can be disposed completely.
      if (entry.consumers <= 0 && entry.listeners.size === 0) {
        this.disposeEntry(key);
        continue;
      }

      // Cancel any pending 16ms flush timer/rAF on backgrounding so no trailing
      // flush executes after the app enters background, draining any already-queued
      // live events synchronously first so ticks are never stranded.
      if (reason === 'background') {
        if (entry.flushFrame !== null) {
          try {
            if (typeof globalThis.cancelAnimationFrame === 'function') {
              globalThis.cancelAnimationFrame(entry.flushFrame);
            }
          } catch (_error) {
            // Ignore if already cancelled.
          }
          entry.flushFrame = null;
        }
        if (entry.flushTimer) {
          clearTimeout(entry.flushTimer);
          entry.flushTimer = null;
        }
        if (Array.isArray(entry.pendingEvents) && entry.pendingEvents.length > 0) {
          lastFlushAtByEntry.set(entry, Date.now());
          const pendingToFlush = entry.pendingEvents.splice(0);
          if (pendingToFlush.length > 1) {
            pendingToFlush.sort((left, right) => getEventTime(left) - getEventTime(right) || left.order - right.order);
          }
          const changed = this.applyLiveEvents(entry, pendingToFlush);
          if (changed) {
            this.commit(entry);
          }
          if (!this.entries.has(key)) {
            continue;
          }
        }
      }

      let trimmed = false;
      if (entry.historyCandles.length > maxRetainedBars) {
        entry.historyCandles = entry.historyCandles.slice(-maxRetainedBars);
        entry.historyPaginationCursorTime = entry.historyCandles[0]?.time ?? null;
        trimmed = true;
      }

      if (entry.candles.length > maxRetainedBars) {
        entry.candles = entry.candles.slice(-maxRetainedBars);
        entry.renderHistoryLimit = Math.min(entry.renderHistoryLimit, maxRetainedBars);
        trimmed = true;
      }

      if (entry.bufferedEvents.length > 256) {
        entry.bufferedEvents.splice(0, entry.bufferedEvents.length - 256);
      }

      if (entry.liveCandleMap.size > 64) {
        const sortedTimes = Array.from(entry.liveCandleMap.keys()).sort((a, b) => a - b);
        const dropCount = sortedTimes.length - 64;
        for (let idx = 0; idx < dropCount; idx += 1) {
          entry.liveCandleMap.delete(sortedTimes[idx]);
        }
        trimmed = true;
      }

      if (trimmed) {
        lastCommittedSeriesMeta.delete(entry);
      }
    }
  }

  /**
   * Foreground housekeeping sweep that evicts idle (`consumers === 0`) candle
   * streams above the capability-scaled idle budget and trims retained candle
   * arrays on remaining streams according to `getMemoryBudgetScale()`.
   * Returns the count of evicted or trimmed stream entries.
   */
  public trimIdleStreamsForForegroundSweep(): number {
    const scale = getMemoryBudgetScale();
    const maxIdleStreams = shouldConserveDeviceMemory()
      ? (scale <= 0.25 ? 0 : 1)
      : Math.max(1, Math.round(4 * scale));
    const maxRetainedBars = getEffectiveMaxRetainedHistoryCandles();
    const maxRenderedBars = getEffectiveMaxRenderedHistoryCandles();
    const maxLiveBuckets = Math.max(64, Math.round(256 * scale));

    let affectedCount = 0;

    // Collect idle streams in oldest-to-newest LRU order.
    const idleKeys: string[] = [];
    for (const [key, entry] of this.entries) {
      if (entry.consumers <= 0 && entry.listeners.size === 0) {
        idleKeys.push(key);
      }
    }

    const idleToEvict = Math.max(0, idleKeys.length - maxIdleStreams);
    for (let i = 0; i < idleToEvict; i += 1) {
      this.disposeEntry(idleKeys[i]);
      affectedCount += 1;
    }

    // Enforce the capability-scaled total entry cap against any remaining idle entries.
    const maxTotalEntries = getEffectiveMaxLiveStreamEntries();
    if (this.entries.size > maxTotalEntries) {
      for (let i = idleToEvict; i < idleKeys.length && this.entries.size > maxTotalEntries; i += 1) {
        if (this.entries.has(idleKeys[i])) {
          this.disposeEntry(idleKeys[i]);
          affectedCount += 1;
        }
      }
    }

    for (const entry of this.entries.values()) {
      let trimmed = false;
      if (entry.historyCandles.length > maxRetainedBars) {
        entry.historyCandles = entry.historyCandles.slice(-maxRetainedBars);
        entry.historyPaginationCursorTime = entry.historyCandles[0]?.time ?? null;
        trimmed = true;
      }

      if (entry.candles.length > maxRenderedBars) {
        entry.candles = entry.candles.slice(-maxRenderedBars);
        entry.renderHistoryLimit = Math.min(entry.renderHistoryLimit, maxRenderedBars);
        trimmed = true;
      }

      if (
        entry.consumers <= 0 &&
        entry.listeners.size === 0 &&
        entry.liveCandleMap.size > maxLiveBuckets
      ) {
        const sortedTimes = Array.from(entry.liveCandleMap.keys()).sort((a, b) => a - b);
        const dropCount = sortedTimes.length - maxLiveBuckets;
        for (let i = 0; i < dropCount; i += 1) {
          entry.liveCandleMap.delete(sortedTimes[i]);
        }
        trimmed = true;
      }

      if (trimmed) {
        lastCommittedSeriesMeta.delete(entry);
        affectedCount += 1;
      }
    }

    return affectedCount;
  }

  /** Returns read-only memory statistics for diagnostics. */
  public getMemoryStats(): {
    streamCount: number;
    totalCandleCount: number;
    totalBufferedEventCount: number;
    prefetchCount: number;
  } {
    let totalCandleCount = 0;
    let totalBufferedEventCount = 0;

    for (const entry of this.entries.values()) {
      totalCandleCount += entry.candles.length;
      totalBufferedEventCount += entry.bufferedEvents.length;
    }

    return {
      streamCount: this.entries.size,
      totalCandleCount,
      totalBufferedEventCount,
      prefetchCount: this.historyPrefetches.size,
    };
  }

  private getKey(symbol: string, timeframe: string): string {
    return createCandleStreamKey(symbol, timeframe);
  }
}
