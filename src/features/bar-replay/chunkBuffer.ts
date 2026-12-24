/**
 * Windowed bounded-memory chunk buffer for Bar Replay base bars (`M1` or `D1`).
 *
 * Parity & performance features:
 * - Bounded memory cap: 25,000 base bars per symbol (70% behind cursor / 30% ahead eviction).
 * - Chunk windows: M1 = 3 days (259,200s), D1 = 365 days (31,536,000s).
 * - Warmup compatibility fallback when broker ignores `to` without `from`.
 * - Synchronous seed hydration (`tryHydrateFromSeed`) for <2ms instant cuts.
 * - Non-blocking cold cut (`awaitForwardBuffer: false`) unlocking Play immediately.
 * - Weekend/holiday gap bridging in `getNextStepSlice` and up to 3 empty forward windows.
 * - Dynamic high-speed prefetch override (used when speed >= 5x).
 * - Hermes-safe AbortError (never uses DOMException).
 */

import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';
import { createAbortError, isAbortError } from './abortError';
import { repairCandleOhlc } from './aggregation';
import type { ReplayBaseTimeframe, ReplayCandle, ReplayHistoryFetcher } from './types';

export const REPLAY_MAX_CACHED_BASE_BARS_PER_SYMBOL = 25_000;
export const REPLAY_M1_WINDOW_SECONDS = 3 * 24 * 60 * 60; // 259,200s
export const REPLAY_D1_WINDOW_SECONDS = 365 * 24 * 60 * 60; // 31,536,000s
export const REPLAY_PREFETCH_THRESHOLD_BARS = 240;
export const REPLAY_DEFAULT_WARMUP_BARS = 500;
export const REPLAY_MAX_FETCH_LIMIT = 5_000;
export const REPLAY_INITIAL_FORWARD_LIMIT = 1_500;
export const REPLAY_BACKGROUND_FORWARD_LIMIT = 3_000;
export const REPLAY_DEFAULT_RETRY_DELAYS_MS = [250, 500, 1_000] as const;

export interface ReplayChunkBufferOptions {
  symbol: string;
  baseTimeframe: ReplayBaseTimeframe;
  fetcher: ReplayHistoryFetcher;
  nowSecProvider?: () => number;
  maxCachedBars?: number;
  prefetchThresholdBars?: number;
  retryDelaysMs?: readonly number[];
  maxEmptyForwardWindows?: number;
}

export interface InitialWindowLoadOptions {
  awaitForwardBuffer?: boolean;
  seedBars?: readonly ReplayCandle[];
}

export interface InitialWindowLoadResult {
  actualCursorSec: number;
  clampedToEarliest: boolean;
  warmupCount: number;
  hydratedFromSeed: boolean;
}

export interface ReplayStepSlice {
  bars: ReplayCandle[];
  nextCursorSec: number;
  remainingAhead: number;
  needsBuffering: boolean;
  reachedDataEnd: boolean;
}

function lowerBoundTime(bars: readonly ReplayCandle[], targetSec: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time < targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function upperBoundTime(bars: readonly ReplayCandle[], targetSec: number): number {
  let lo = 0;
  let hi = bars.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (bars[mid].time <= targetSec) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function dedupeAndSortBars(bars: readonly ReplayCandle[]): ReplayCandle[] {
  if (bars.length === 0) return [];
  const byTime = new Map<number, ReplayCandle>();
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    if (
      !bar ||
      !Number.isFinite(bar.time) ||
      !Number.isFinite(bar.open) ||
      !Number.isFinite(bar.high) ||
      !Number.isFinite(bar.low) ||
      !Number.isFinite(bar.close)
    ) {
      continue;
    }
    const t = Math.floor(bar.time);
    byTime.set(t, repairCandleOhlc({ ...bar, time: t }));
  }
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class ReplayChunkBuffer {
  readonly symbol: string;
  readonly baseTimeframe: ReplayBaseTimeframe;
  readonly windowSeconds: number;
  readonly baseStepSeconds: number;

  private readonly fetcher: ReplayHistoryFetcher;
  private readonly nowSecProvider: () => number;
  private readonly maxCachedBars: number;
  private readonly prefetchThresholdBars: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly maxEmptyForwardWindows: number;

  private bars: ReplayCandle[] = [];
  private loadedToSec: number | null = null;
  private reachedDataEnd = false;
  private reachedDataStart = false;
  private earliestKnownTimeSec: number | null = null;
  private inFlightForward: Promise<void> | null = null;
  private inFlightEarlier: Promise<ReplayCandle[]> | null = null;
  private abortController = new AbortController();
  private prefetchAbortController = new AbortController();
  private prefetchGeneration = 0;
  private disposed = false;

  constructor(options: ReplayChunkBufferOptions) {
    this.symbol = options.symbol;
    this.baseTimeframe = options.baseTimeframe;
    this.fetcher = options.fetcher;
    this.nowSecProvider = options.nowSecProvider ?? (() => Math.floor(Date.now() / 1_000));
    const defaultMaxCachedBars = shouldConserveDeviceMemory()
      ? 8_000
      : REPLAY_MAX_CACHED_BASE_BARS_PER_SYMBOL;
    this.maxCachedBars = Math.max(
      500,
      Math.floor(options.maxCachedBars ?? defaultMaxCachedBars),
    );
    this.prefetchThresholdBars = Math.max(
      10,
      Math.floor(options.prefetchThresholdBars ?? REPLAY_PREFETCH_THRESHOLD_BARS),
    );
    this.retryDelaysMs = options.retryDelaysMs ?? REPLAY_DEFAULT_RETRY_DELAYS_MS;
    this.maxEmptyForwardWindows = Math.max(1, Math.floor(options.maxEmptyForwardWindows ?? 3));
    this.windowSeconds =
      options.baseTimeframe === 'D1' ? REPLAY_D1_WINDOW_SECONDS : REPLAY_M1_WINDOW_SECONDS;
    this.baseStepSeconds = options.baseTimeframe === 'D1' ? 86_400 : 60;
  }

  getSize(): number {
    return this.bars.length;
  }

  getEarliestBufferedTimeSec(): number | null {
    return this.bars.length > 0 ? this.bars[0].time : null;
  }

  getLatestBufferedTimeSec(): number | null {
    return this.bars.length > 0 ? this.bars[this.bars.length - 1].time : null;
  }

  isAtDataEnd(): boolean {
    return this.reachedDataEnd;
  }

  isAtDataStart(): boolean {
    return this.reachedDataStart;
  }

  getAllBufferedBarsCopy(): ReplayCandle[] {
    return this.bars.map((b) => ({ ...b }));
  }

  hasDataAtOrBefore(cursorSec: number): boolean {
    if (this.bars.length === 0) return false;
    return this.bars[0].time <= Math.floor(cursorSec);
  }

  getRemainingBarsAhead(cursorSec: number): number {
    if (this.bars.length === 0) return 0;
    const startIdx = upperBoundTime(this.bars, Math.floor(cursorSec));
    return Math.max(0, this.bars.length - startIdx);
  }

  getBaseBarsUpTo(cursorSec: number): ReplayCandle[] {
    if (this.bars.length === 0) return [];
    const endIdx = upperBoundTime(this.bars, Math.floor(cursorSec));
    return this.bars.slice(0, endIdx).map((b) => ({ ...b }));
  }

  dispose(): void {
    this.disposed = true;
    this.prefetchGeneration += 1;
    this.prefetchAbortController.abort();
    this.abortController.abort();
    this.inFlightForward = null;
    this.inFlightEarlier = null;
    this.bars = [];
  }

  /**
   * Cancels any in-flight forward prefetch / retry timer (e.g. on pause() or app background)
   * without disposing buffered bars so playback can resume cleanly later.
   */
  cancelBackgroundPrefetch(): void {
    if (this.disposed) return;
    this.prefetchGeneration += 1;
    this.prefetchAbortController.abort();
    this.prefetchAbortController = new AbortController();
    this.inFlightForward = null;
  }

  /**
   * Trims the cached bar array around `cursorSec` under memory pressure or backgrounding
   * while preserving ~70% behind the cursor and ~30% lookahead so paused replay can resume cleanly.
   */
  trimToMemoryBudget(cursorSec: number | null, maxBars = 3_000): void {
    if (this.disposed || this.bars.length === 0) return;
    const budget = Math.max(500, Math.min(this.maxCachedBars, Math.floor(maxBars)));
    if (this.bars.length <= budget) return;

    const safeCursor =
      cursorSec !== null && Number.isFinite(cursorSec)
        ? Math.floor(cursorSec)
        : this.bars[this.bars.length - 1].time;
    const cursorIdx = lowerBoundTime(this.bars, safeCursor);
    const keepBehind = Math.min(cursorIdx, Math.floor(budget * 0.7));
    let startIdx = Math.max(0, cursorIdx - keepBehind);
    let endIdx = startIdx + budget;
    if (endIdx > this.bars.length) {
      endIdx = this.bars.length;
      startIdx = Math.max(0, endIdx - budget);
    }

    const droppedFront = startIdx > 0;
    const droppedBack = endIdx < this.bars.length;
    this.bars = this.bars.slice(startIdx, endIdx);
    if (droppedFront) {
      this.reachedDataStart = false;
    }
    if (droppedBack) {
      this.reachedDataEnd = false;
      const latest = this.getLatestBufferedTimeSec();
      if (latest !== null) {
        this.loadedToSec = Math.min(this.loadedToSec ?? latest, latest);
      }
    }
  }

  private ensureActive(): void {
    if (this.disposed || this.abortController.signal.aborted) {
      throw createAbortError();
    }
  }

  private async fetchWithRetry(params: {
    from?: number;
    to?: number;
    limit: number;
    prefetchGeneration?: number;
    prefetchSignal?: AbortSignal;
  }): Promise<ReplayCandle[]> {
    let lastError: unknown = null;
    const totalAttempts = 1 + this.retryDelaysMs.length;
    const isPrefetchCancelled = () =>
      (params.prefetchGeneration !== undefined &&
        params.prefetchGeneration !== this.prefetchGeneration) ||
      params.prefetchSignal?.aborted === true;
    const effectiveSignal = params.prefetchSignal ?? this.abortController.signal;

    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      this.ensureActive();
      if (isPrefetchCancelled()) {
        throw createAbortError();
      }
      try {
        const result = await this.fetcher.fetchCandles({
          symbol: this.symbol,
          timeframe: this.baseTimeframe,
          from: params.from,
          to: params.to,
          limit: Math.min(REPLAY_MAX_FETCH_LIMIT, Math.max(1, Math.floor(params.limit))),
          signal: effectiveSignal,
        });
        this.ensureActive();
        if (isPrefetchCancelled()) {
          throw createAbortError();
        }
        return dedupeAndSortBars(result);
      } catch (error) {
        if (
          this.disposed ||
          this.abortController.signal.aborted ||
          isPrefetchCancelled() ||
          isAbortError(error)
        ) {
          throw createAbortError();
        }
        lastError = error;
        if (attempt < this.retryDelaysMs.length) {
          await sleepAbortable(this.retryDelaysMs[attempt], effectiveSignal);
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to fetch historical candles for Bar Replay');
  }

  private ingestBars(incoming: readonly ReplayCandle[], activeCursorSec: number): void {
    if (incoming.length === 0) return;
    const merged = dedupeAndSortBars([...this.bars, ...incoming]);
    this.bars = this.evictToMemoryCap(merged, activeCursorSec);
  }

  /**
   * Evicts oldest bars far behind cursor first when exceeding `maxCachedBars`,
   * retaining ~70% behind cursor and ~30% lookahead.
   */
  private evictToMemoryCap(
    sortedBars: ReplayCandle[],
    activeCursorSec: number,
  ): ReplayCandle[] {
    if (sortedBars.length <= this.maxCachedBars) {
      return sortedBars;
    }

    const cursorIdx = lowerBoundTime(sortedBars, Math.floor(activeCursorSec));
    const keepBehind = Math.min(cursorIdx, Math.floor(this.maxCachedBars * 0.7));
    let startIdx = Math.max(0, cursorIdx - keepBehind);
    let endIdx = startIdx + this.maxCachedBars;

    if (endIdx > sortedBars.length) {
      endIdx = sortedBars.length;
      startIdx = Math.max(0, endIdx - this.maxCachedBars);
    }

    const sliced = sortedBars.slice(startIdx, endIdx);
    if (startIdx > 0) {
      this.reachedDataStart = false;
    }
    if (endIdx < sortedBars.length) {
      this.reachedDataEnd = false;
      const latestRetained = sliced[sliced.length - 1]?.time ?? null;
      if (latestRetained !== null) {
        this.loadedToSec =
          this.loadedToSec === null ? latestRetained : Math.min(this.loadedToSec, latestRetained);
      }
    }
    return sliced;
  }

  /**
   * Synchronous seed hydration (<2ms) from warm snapshots (previous replay buffer,
   * live candle memory cache, chart candles on base TF, and selection prewarm buffer).
   * Returns `null` if warm bars do not sufficiently cover `requestedCursorSec`.
   */
  tryHydrateFromSeed(
    requestedCursorSec: number,
    seedBars: readonly ReplayCandle[],
    warmupBars = REPLAY_DEFAULT_WARMUP_BARS,
  ): InitialWindowLoadResult | null {
    if (!seedBars || seedBars.length === 0 || !Number.isFinite(requestedCursorSec)) {
      return null;
    }

    const nowSec = Math.floor(this.nowSecProvider());
    const clampedRequest = Math.min(Math.floor(requestedCursorSec), nowSec);
    const sorted = dedupeAndSortBars(seedBars);
    if (sorted.length === 0) return null;

    const endIdx = upperBoundTime(sorted, clampedRequest);
    if (endIdx <= 0) return null;

    const latestBefore = sorted[endIdx - 1];
    const newestSeed = sorted[sorted.length - 1];
    const straddlesCut = sorted[0].time <= clampedRequest && newestSeed.time >= clampedRequest;
    const maxRightEdgeLagSec = this.baseTimeframe === 'D1' ? 4 * 86_400 : 15 * 60;
    const coversRightEdge =
      sorted[0].time <= clampedRequest &&
      clampedRequest - latestBefore.time <= maxRightEdgeLagSec;

    if (!straddlesCut && !coversRightEdge) {
      return null;
    }

    const minWarmupNeeded = Math.min(
      Math.max(1, Math.floor(warmupBars)),
      this.baseTimeframe === 'D1' ? 15 : 60,
    );
    if (endIdx < minWarmupNeeded) {
      return null;
    }

    const actualCursorSec = latestBefore.time;
    this.bars = this.evictToMemoryCap(sorted, actualCursorSec);
    this.loadedToSec = this.getLatestBufferedTimeSec() ?? newestSeed.time;
    this.reachedDataEnd = false;

    this.prefetchForwardIfNeeded(actualCursorSec);

    return {
      actualCursorSec,
      clampedToEarliest: false,
      warmupCount: endIdx,
      hydratedFromSeed: true,
    };
  }

  /**
   * Loads the initial warmup window ending at `requestedCursorSec`.
   * Includes warmup compatibility fallback if a broker ignores `to` without `from`,
   * and earliest-available clamping when `requestedCursorSec` precedes available history.
   */
  async loadInitialWindow(
    requestedCursorSec: number,
    warmupBars = REPLAY_DEFAULT_WARMUP_BARS,
    options?: InitialWindowLoadOptions,
  ): Promise<InitialWindowLoadResult> {
    this.ensureActive();

    if (options?.seedBars && options.seedBars.length > 0) {
      const hydrated = this.tryHydrateFromSeed(requestedCursorSec, options.seedBars, warmupBars);
      if (hydrated) {
        return hydrated;
      }
    }

    const nowSec = Math.floor(this.nowSecProvider());
    const clampedRequest = Math.min(Math.floor(requestedCursorSec), nowSec);
    const warmupLimit = Math.min(REPLAY_MAX_FETCH_LIMIT, Math.max(Math.floor(warmupBars), 200));

    let warmup = await this.fetchWithRetry({
      to: clampedRequest,
      limit: warmupLimit,
    });

    let warmupBefore = warmup.filter((bar) => bar.time <= clampedRequest);

    // Compatibility fallback: some brokers ignore `to` unless `from` is also provided.
    if (warmup.length > 0 && warmupBefore.length === 0) {
      const rangeFrom = Math.max(
        0,
        clampedRequest - Math.max(warmupLimit, 500) * this.baseStepSeconds * 2,
      );
      const ranged = await this.fetchWithRetry({
        from: rangeFrom,
        to: clampedRequest,
        limit: warmupLimit,
      });
      warmup = dedupeAndSortBars([...ranged, ...warmup]);
      warmupBefore = warmup.filter((bar) => bar.time <= clampedRequest);
    }

    let actualCursorSec = clampedRequest;
    let clampedToEarliest = false;

    if (warmupBefore.length > 0) {
      actualCursorSec = warmupBefore[warmupBefore.length - 1].time;
      this.ingestBars(warmup, actualCursorSec);
      if (warmupBefore.length < warmupLimit) {
        this.earliestKnownTimeSec = warmupBefore[0].time;
      }
      const latestLoaded = this.getLatestBufferedTimeSec();
      this.loadedToSec = latestLoaded !== null ? Math.max(latestLoaded, actualCursorSec) : actualCursorSec;
    } else {
      // Requested cursor is earlier than available data: probe forward to find earliest bar.
      const forwardBars = await this.fetchForwardFrom(clampedRequest, nowSec);
      if (forwardBars.length > 0) {
        actualCursorSec = forwardBars[0].time;
        clampedToEarliest = actualCursorSec > clampedRequest;
        this.reachedDataStart = true;
        this.earliestKnownTimeSec = actualCursorSec;
        this.ingestBars(forwardBars, actualCursorSec);
        this.loadedToSec = forwardBars[forwardBars.length - 1].time;
      } else {
        const unconstrained = await this.fetchWithRetry({ limit: warmupLimit });
        if (unconstrained.length === 0) {
          throw new Error('No historical data available for this symbol');
        }
        actualCursorSec = unconstrained[0].time;
        clampedToEarliest = actualCursorSec > clampedRequest;
        this.reachedDataStart = true;
        this.earliestKnownTimeSec = actualCursorSec;
        this.ingestBars(unconstrained, actualCursorSec);
        this.loadedToSec = unconstrained[unconstrained.length - 1].time;
      }
    }

    if (options?.seedBars && options.seedBars.length > 0) {
      // Only merge seed bars that are at/before the historical cut cursor OR contiguous with
      // the already-loaded historical window. Ingesting a disjoint present-day tail after
      // fetching a past date creates a time gap that teleports Step 1 into live future candles.
      const contiguousMaxSec =
        this.loadedToSec !== null
          ? Math.max(actualCursorSec, this.loadedToSec + this.windowSeconds)
          : actualCursorSec;
      const safeSeedBars = options.seedBars.filter(
        (bar) => Number.isFinite(bar.time) && bar.time <= contiguousMaxSec,
      );
      if (safeSeedBars.length > 0) {
        this.ingestBars(safeSeedBars, actualCursorSec);
      }
    }

    this.reachedDataEnd = false;

    if (options?.awaitForwardBuffer) {
      await this.ensureForwardBuffer(actualCursorSec);
    } else {
      // Non-blocking cold cut: unlock Play immediately while forward lookahead streams in background.
      this.prefetchForwardIfNeeded(actualCursorSec);
    }

    return {
      actualCursorSec,
      clampedToEarliest,
      warmupCount: upperBoundTime(this.bars, actualCursorSec),
      hydratedFromSeed: false,
    };
  }

  private async fetchForwardFrom(startSec: number, nowSec: number): Promise<ReplayCandle[]> {
    const firstTo = Math.min(nowSec, startSec + this.windowSeconds);
    const firstChunk = await this.fetchWithRetry({
      from: startSec,
      to: firstTo,
      limit: REPLAY_INITIAL_FORWARD_LIMIT,
    });
    const validFirst = firstChunk.filter((b) => b.time >= startSec && b.time <= nowSec);
    if (validFirst.length > 0 || firstTo >= nowSec) {
      return validFirst;
    }
    const restChunk = await this.fetchWithRetry({
      from: firstTo + 1,
      to: nowSec,
      limit: REPLAY_INITIAL_FORWARD_LIMIT,
    });
    return restChunk.filter((b) => b.time >= startSec && b.time <= nowSec);
  }

  /**
   * Slices the next step of base bars after `cursorSec`.
   * Automatically bridges weekend/holiday gaps so playback never stalls on empty time intervals.
   */
  getNextStepSlice(cursorSec: number, stepSeconds: number): ReplayStepSlice {
    const safeCursor = Math.floor(cursorSec);
    const startIdx = upperBoundTime(this.bars, safeCursor);

    if (startIdx >= this.bars.length) {
      return {
        bars: [],
        nextCursorSec: safeCursor,
        remainingAhead: 0,
        needsBuffering: !this.reachedDataEnd,
        reachedDataEnd: this.reachedDataEnd,
      };
    }

    const safeStep = Math.max(this.baseStepSeconds, Math.floor(stepSeconds));
    const nominalTarget = safeCursor + safeStep;
    const firstNextBar = this.bars[startIdx];

    // Gap bridging across weekends/holidays: snap forward to the next real bar's bucket.
    const effectiveTarget =
      firstNextBar.time > nominalTarget
        ? firstNextBar.time + Math.max(0, safeStep - this.baseStepSeconds)
        : nominalTarget;

    const rawEndIdx = upperBoundTime(this.bars, effectiveTarget);
    const endIdx = Math.max(startIdx + 1, rawEndIdx);
    const sliceBars = this.bars.slice(startIdx, endIdx).map((b) => ({ ...b }));
    const nextCursorSec = sliceBars[sliceBars.length - 1].time;
    const remainingAhead = Math.max(0, this.bars.length - endIdx);

    return {
      bars: sliceBars,
      nextCursorSec,
      remainingAhead,
      needsBuffering: remainingAhead === 0 && !this.reachedDataEnd,
      reachedDataEnd: remainingAhead === 0 && this.reachedDataEnd,
    };
  }

  prefetchForwardIfNeeded(cursorSec: number, minBarsAhead?: number): void {
    if (this.disposed || this.reachedDataEnd || this.inFlightForward) return;
    const threshold = Math.max(
      this.prefetchThresholdBars,
      minBarsAhead !== undefined && Number.isFinite(minBarsAhead) ? Math.ceil(minBarsAhead) : 0,
    );
    if (this.getRemainingBarsAhead(cursorSec) >= threshold) return;
    void this.ensureForwardBuffer(cursorSec, threshold).catch(() => {
      // Background prefetch errors will surface cleanly if playback later reaches the buffer edge.
    });
  }

  async ensureForwardBuffer(cursorSec: number, minBarsAhead?: number): Promise<void> {
    this.ensureActive();
    if (this.reachedDataEnd) return;

    const threshold = Math.max(
      this.prefetchThresholdBars,
      minBarsAhead !== undefined && Number.isFinite(minBarsAhead) ? Math.ceil(minBarsAhead) : 0,
    );
    if (this.getRemainingBarsAhead(cursorSec) >= threshold) return;

    if (this.inFlightForward) {
      await this.inFlightForward;
      this.ensureActive();
      if (this.reachedDataEnd || this.getRemainingBarsAhead(cursorSec) >= threshold) {
        return;
      }
    }

    const prefetchGen = this.prefetchGeneration;
    const prefetchSignal = this.prefetchAbortController.signal;

    const task = (async () => {
      const safeCursor = Math.floor(cursorSec);
      const nowSec = Math.floor(this.nowSecProvider());
      const latestBuffered = this.getLatestBufferedTimeSec();

      let windowStart = Math.max(
        safeCursor + 1,
        (latestBuffered ?? safeCursor) + 1,
        (this.loadedToSec ?? safeCursor) + 1,
      );

      if (windowStart > nowSec) {
        this.reachedDataEnd = true;
        return;
      }

      const fetchLimit =
        this.getRemainingBarsAhead(safeCursor) === 0
          ? REPLAY_INITIAL_FORWARD_LIMIT
          : REPLAY_BACKGROUND_FORWARD_LIMIT;

      let emptyWindows = 0;
      let fetchedChunks = 0;
      const maxChunksPerPrefetch = threshold > REPLAY_BACKGROUND_FORWARD_LIMIT ? 3 : 2;

      while (windowStart <= nowSec && emptyWindows < this.maxEmptyForwardWindows) {
        this.ensureActive();
        if (prefetchGen !== this.prefetchGeneration || prefetchSignal.aborted) {
          throw createAbortError();
        }
        const windowEnd = Math.min(nowSec, windowStart + this.windowSeconds);
        const fetched = await this.fetchWithRetry({
          from: windowStart,
          to: windowEnd,
          limit: fetchLimit,
          prefetchGeneration: prefetchGen,
          prefetchSignal,
        });

        const strictlyNew = fetched.filter(
          (bar) => bar.time >= windowStart && bar.time <= nowSec,
        );

        if (strictlyNew.length > 0) {
          const maxFetchedTime = strictlyNew[strictlyNew.length - 1].time;
          // Only advance `loadedToSec` all the way to `windowEnd` when the server did NOT
          // hit `fetchLimit`; otherwise resume from `maxFetchedTime` so no middle bars are skipped!
          const coveredTo =
            strictlyNew.length >= fetchLimit ? maxFetchedTime : Math.max(windowEnd, maxFetchedTime);
          this.loadedToSec = Math.max(this.loadedToSec ?? 0, coveredTo);
          this.ingestBars(strictlyNew, safeCursor);
          fetchedChunks += 1;
          emptyWindows = 0;

          if (
            windowEnd >= nowSec &&
            strictlyNew.length < fetchLimit
          ) {
            const latestRetained = this.getLatestBufferedTimeSec();
            if (
              latestRetained !== null &&
              latestRetained >= maxFetchedTime &&
              this.getRemainingBarsAhead(safeCursor) < threshold
            ) {
              this.reachedDataEnd = true;
            }
            return;
          }

          if (
            this.getRemainingBarsAhead(safeCursor) >= threshold ||
            fetchedChunks >= maxChunksPerPrefetch
          ) {
            return;
          }

          const nextStart = Math.max(coveredTo + 1, windowStart + 1);
          if (nextStart <= windowStart) {
            return;
          }
          windowStart = nextStart;
          continue;
        }

        this.loadedToSec = Math.max(this.loadedToSec ?? 0, windowEnd);
        emptyWindows += 1;
        windowStart = windowEnd + 1;
      }

      if (windowStart > nowSec || emptyWindows >= this.maxEmptyForwardWindows) {
        this.reachedDataEnd = true;
      }
    })();

    this.inFlightForward = task;
    try {
      await task;
    } finally {
      if (this.inFlightForward === task) {
        this.inFlightForward = null;
      }
    }
  }

  /**
   * Loads earlier historical bars on left-scroll pagination strictly `<= min(beforeSec - 1, cursorSec)`.
   */
  async loadEarlierHistory(beforeSec: number, cursorSec: number): Promise<ReplayCandle[]> {
    this.ensureActive();
    const safeCursor = Math.floor(cursorSec);
    if (this.reachedDataStart) {
      return this.getBaseBarsUpTo(safeCursor);
    }
    if (this.inFlightEarlier) {
      return this.inFlightEarlier;
    }

    const task = (async () => {
      const targetTo = Math.min(Math.floor(beforeSec) - 1, safeCursor);
      if (targetTo <= 0) {
        this.reachedDataStart = true;
        return this.getBaseBarsUpTo(safeCursor);
      }

      const fetched = await this.fetchWithRetry({
        to: targetTo,
        limit: REPLAY_MAX_FETCH_LIMIT,
      });
      const strictlyEarlier = fetched.filter((bar) => bar.time <= targetTo);

      if (strictlyEarlier.length === 0) {
        this.reachedDataStart = true;
      } else {
        const prevEarliest = this.getEarliestBufferedTimeSec();
        this.ingestBars(strictlyEarlier, safeCursor);
        const newEarliest = this.getEarliestBufferedTimeSec();
        if (prevEarliest !== null && newEarliest !== null && newEarliest >= prevEarliest) {
          this.reachedDataStart = true;
        }
      }

      return this.getBaseBarsUpTo(safeCursor);
    })();

    this.inFlightEarlier = task;
    try {
      return await task;
    } finally {
      if (this.inFlightEarlier === task) {
        this.inFlightEarlier = null;
      }
    }
  }

  /**
   * Probes backwards up to `maxProbes` (default 12) pages of 5,000 bars to locate
   * the earliest available historical timestamp for this symbol & base timeframe.
   */
  async findEarliestAvailableTime(referenceSec?: number, maxProbes = 12): Promise<number | null> {
    this.ensureActive();
    if (this.earliestKnownTimeSec !== null && this.reachedDataStart) {
      return this.earliestKnownTimeSec;
    }

    let cursorTo = Math.floor(referenceSec ?? this.nowSecProvider());
    let earliest: number | null = this.getEarliestBufferedTimeSec();
    const probes = Math.max(1, Math.floor(maxProbes));

    for (let i = 0; i < probes; i += 1) {
      this.ensureActive();
      const page = await this.fetchWithRetry({
        to: cursorTo,
        limit: REPLAY_MAX_FETCH_LIMIT,
      });
      const valid = page.filter((bar) => bar.time <= cursorTo);
      if (valid.length === 0) {
        this.reachedDataStart = true;
        break;
      }

      const firstBarTime = valid[0].time;
      if (earliest !== null && firstBarTime >= earliest) {
        this.reachedDataStart = true;
        break;
      }

      earliest = firstBarTime;
      this.earliestKnownTimeSec = earliest;

      if (valid.length < REPLAY_MAX_FETCH_LIMIT) {
        this.reachedDataStart = true;
        break;
      }

      cursorTo = firstBarTime - 1;
      if (cursorTo <= 0) {
        this.reachedDataStart = true;
        break;
      }
    }

    return earliest;
  }
}
