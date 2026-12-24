/**
 * Pure state-machine playback controller for Bar Replay.
 *
 * Parity guarantees:
 * - 8 states: idle | selecting | ready | playing | paused | buffering | ended | error
 * - 9 speeds: [0.1, 0.25, 0.5, 1, 2, 3, 5, 10, 30] updates/sec (stepMs = 1000 / speed)
 * - Drift-compensated timer (prevents burst catch-up after backgrounding/stalls)
 * - High-speed prefetch: when speed >= 5, prefetches ceil(speed * 4 * baseBarsPerStep) bars
 * - 4 start modes: bar, date (with earliest clamp notice), first-available, random (avoids repeat & snaps to real bar)
 * - Step forward / step back (both pause playback; stepBack emits full non-incremental rebuild with zero broker ticks)
 * - Mid-replay timeframe switch: 0 network calls on same base TF; rollback + "Data point unavailable" warning on cross-base miss
 * - Buffering auto-resume unless user explicitly paused
 */

import { isAbortError } from './abortError';
import {
  aggregateBaseBarsUpToCursor,
  applyIncrementalBaseBarsInPlace,
  getReplayBaseTimeframe,
  getSupportedUpdateIntervals,
  resolveUpdateIntervalSeconds,
} from './aggregation';
import {
  REPLAY_DEFAULT_WARMUP_BARS,
  REPLAY_PREFETCH_THRESHOLD_BARS,
  ReplayChunkBuffer,
} from './chunkBuffer';
import {
  REPLAY_SPEED_OPTIONS,
  type ReplayBaseTimeframe,
  type ReplayCandle,
  type ReplayDataOutput,
  type ReplayHistoryFetcher,
  type ReplayNotice,
  type ReplaySpeed,
  type ReplayStatus,
  type ReplayTimeframe,
  type ReplayUpdateInterval,
} from './types';

export const REPLAY_NOTICE_EARLY_DATE_CLAMPED =
  'Start time is earlier than available data. Jumped to the first available bar.';
export const REPLAY_NOTICE_END_OF_REPLAY = 'End of replay';
export const REPLAY_NOTICE_DATA_POINT_UNAVAILABLE = 'Data point unavailable';

const RANDOM_BAR_MIN_WARMUP_BARS = 60;
const RANDOM_BAR_MIN_LOOKAHEAD_BARS = 30;
const RANDOM_BAR_TAIL_LIMIT = 500;
const RANDOM_BAR_SNAP_LIMIT = 10;
export const REPLAY_MAX_RENDERED_CANDLES = 4_000;

export type ReplayControllerNotice = Omit<ReplayNotice, 'id'>;

export interface ReplayControllerState {
  status: ReplayStatus;
  symbol: string;
  timeframe: ReplayTimeframe;
  cursorSec: number | null;
  speed: ReplaySpeed;
  updateInterval: ReplayUpdateInterval;
  autoSelectInterval: boolean;
  availableIntervals: ReplayUpdateInterval[];
  canStepBack: boolean;
}

export interface ReplayControllerCallbacks {
  onStateChange?: (state: ReplayControllerState) => void;
  onData?: (output: ReplayDataOutput) => void;
  /** Called ONLY on forward base-bar steps (never on stepBack rewind). */
  onStepBaseBars?: (bars: readonly ReplayCandle[]) => void;
  onNotice?: (notice: ReplayControllerNotice) => void;
}

export interface ReplayControllerOptions {
  symbol: string;
  timeframe: ReplayTimeframe;
  fetcher: ReplayHistoryFetcher;
  callbacks?: ReplayControllerCallbacks;
  boundaryOffsetSeconds?: number;
  seedBarsProvider?: (symbol: string, baseTimeframe: ReplayBaseTimeframe) => ReplayCandle[];
  nowMsProvider?: () => number;
  nowSecProvider?: () => number;
  randomProvider?: () => number;
  retryDelaysMs?: readonly number[];
  maxCachedBars?: number;
  prefetchThresholdBars?: number;
}

export class ReplayController {
  private readonly symbol: string;
  private readonly fetcher: ReplayHistoryFetcher;
  private readonly callbacks: ReplayControllerCallbacks;
  private readonly boundaryOffsetSeconds: number;
  private readonly seedBarsProvider?: (
    symbol: string,
    baseTimeframe: ReplayBaseTimeframe,
  ) => ReplayCandle[];
  private readonly nowMsProvider: () => number;
  private readonly nowSecProvider: () => number;
  private readonly randomProvider: () => number;
  private readonly retryDelaysMs?: readonly number[];
  private readonly maxCachedBars?: number;
  private readonly prefetchThresholdBars?: number;

  private status: ReplayStatus = 'selecting';
  private timeframe: ReplayTimeframe;
  private cursorSec: number | null = null;
  private speed: ReplaySpeed = 1;
  private updateInterval: ReplayUpdateInterval = 'auto';
  private autoSelectInterval = true;
  private availableIntervals: ReplayUpdateInterval[];

  private buffer: ReplayChunkBuffer | null = null;
  private renderedCandles: ReplayCandle[] = [];
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private nextTickDueMs: number | null = null;
  private resumeAfterBuffering = false;
  private sessionEpoch = 0;
  private lastRandomCursorSec: number | null = null;
  private disposed = false;

  constructor(options: ReplayControllerOptions) {
    this.symbol = options.symbol;
    this.timeframe = options.timeframe;
    this.fetcher = options.fetcher;
    this.callbacks = options.callbacks ?? {};
    this.boundaryOffsetSeconds = options.boundaryOffsetSeconds ?? 0;
    this.seedBarsProvider = options.seedBarsProvider;
    this.nowMsProvider = options.nowMsProvider ?? (() => Date.now());
    this.nowSecProvider = options.nowSecProvider ?? (() => Math.floor(this.nowMsProvider() / 1_000));
    this.randomProvider = options.randomProvider ?? Math.random;
    this.retryDelaysMs = options.retryDelaysMs;
    this.maxCachedBars = options.maxCachedBars;
    this.prefetchThresholdBars = options.prefetchThresholdBars;

    this.availableIntervals = getSupportedUpdateIntervals([this.timeframe]);
    this.reconcileUpdateIntervalForTimeframe();
  }

  getState(): ReplayControllerState {
    const earliest = this.buffer?.getEarliestBufferedTimeSec() ?? null;
    const canStepBack =
      earliest !== null && this.cursorSec !== null && earliest < this.cursorSec;
    return {
      status: this.status,
      symbol: this.symbol,
      timeframe: this.timeframe,
      cursorSec: this.cursorSec,
      speed: this.speed,
      updateInterval: this.updateInterval,
      autoSelectInterval: this.autoSelectInterval,
      availableIntervals: this.availableIntervals.slice(),
      canStepBack,
    };
  }

  getRenderedCandles(): ReplayCandle[] {
    return this.renderedCandles.slice();
  }

  dispose(): void {
    this.disposed = true;
    this.sessionEpoch += 1;
    this.stopTimer();
    this.resumeAfterBuffering = false;
    this.buffer?.dispose();
    this.buffer = null;
    this.renderedCandles = [];
  }

  /**
   * Trims replay buffers under OS memory pressure or backgrounding when replay is not actively
   * playing, capping both raw base bars and aggregated rendered candles.
   */
  trimMemory(reason: 'background' | 'memoryWarning' | 'manual' | 'tradeClose' | 'tradeBurst'): void {
    if (this.disposed || this.status === 'playing') return;
    if (reason === 'background' || reason === 'memoryWarning') {
      this.buffer?.cancelBackgroundPrefetch();
    }
    const bufferBudget = reason === 'memoryWarning' ? 2_000 : 4_000;
    const renderedBudget = reason === 'memoryWarning' ? 1_500 : REPLAY_MAX_RENDERED_CANDLES;
    this.buffer?.trimToMemoryBudget(this.cursorSec, bufferBudget);
    this.capRenderedCandles(renderedBudget, reason === 'memoryWarning');
  }

  private capRenderedCandles(maxBars = REPLAY_MAX_RENDERED_CANDLES, exact = false): void {
    const safeMax = Math.max(500, Math.floor(maxBars));
    if (exact) {
      if (this.renderedCandles.length > safeMax) {
        this.renderedCandles = this.renderedCandles.slice(-safeMax);
      }
      return;
    }
    // Chunked front-trim: wait until renderedCandles exceeds cap + 256 (4,256), then trim
    // down to 3,500 once so steady-state playback avoids per-step 4,000-ref array copies.
    const trimThreshold = safeMax + 256;
    if (this.renderedCandles.length > trimThreshold) {
      const trimTarget = Math.max(500, Math.min(3_500, safeMax - 500));
      this.renderedCandles = this.renderedCandles.slice(-trimTarget);
    }
  }

  enterSelectionMode(): void {
    if (this.disposed) return;
    this.stopTimer();
    this.resumeAfterBuffering = false;
    this.status = 'selecting';
    this.emitState();
  }

  private emitState(): void {
    if (this.disposed) return;
    this.callbacks.onStateChange?.(this.getState());
  }

  private emitNotice(notice: ReplayControllerNotice): void {
    if (this.disposed) return;
    this.callbacks.onNotice?.(notice);
  }

  private emitData(output: ReplayDataOutput): void {
    if (this.disposed) return;
    this.callbacks.onData?.(output);
  }

  private createBuffer(baseTimeframe: ReplayBaseTimeframe): ReplayChunkBuffer {
    return new ReplayChunkBuffer({
      symbol: this.symbol,
      baseTimeframe,
      fetcher: this.fetcher,
      nowSecProvider: this.nowSecProvider,
      retryDelaysMs: this.retryDelaysMs,
      maxCachedBars: this.maxCachedBars,
      prefetchThresholdBars: this.prefetchThresholdBars,
    });
  }

  private reconcileUpdateIntervalForTimeframe(): void {
    this.availableIntervals = getSupportedUpdateIntervals([this.timeframe]);
    if (this.timeframe === 'W1' || this.timeframe === 'MN') {
      this.autoSelectInterval = false;
      this.updateInterval = 'D1';
      return;
    }
    if (this.autoSelectInterval) {
      this.updateInterval = 'auto';
      return;
    }
    if (!this.availableIntervals.includes(this.updateInterval)) {
      this.autoSelectInterval = true;
      this.updateInterval = 'auto';
    }
  }

  private getEffectiveStepSeconds(): number {
    const effective = this.autoSelectInterval ? 'auto' : this.updateInterval;
    return resolveUpdateIntervalSeconds(effective, this.timeframe);
  }

  private getRequiredPrefetchBarsAhead(): number {
    const baseStepSec = getReplayBaseTimeframe(this.timeframe) === 'D1' ? 86_400 : 60;
    const stepSec = this.getEffectiveStepSeconds();
    const baseBarsPerStep = Math.max(1, Math.ceil(stepSec / baseStepSec));
    if (this.speed >= 5) {
      return Math.max(
        this.prefetchThresholdBars ?? REPLAY_PREFETCH_THRESHOLD_BARS,
        Math.ceil(this.speed * 4 * baseBarsPerStep),
      );
    }
    return this.prefetchThresholdBars ?? REPLAY_PREFETCH_THRESHOLD_BARS;
  }

  private stopTimer(): void {
    if (this.timerHandle !== null) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.nextTickDueMs = null;
  }

  private scheduleInitialTimerTick(immediateFastSwitch = false): void {
    this.stopTimer();
    const stepMs = 1_000 / this.speed;
    const now = this.nowMsProvider();
    const initialDelay = immediateFastSwitch
      ? Math.min(Math.round(stepMs), 16)
      : Math.max(0, Math.round(stepMs));
    this.nextTickDueMs = now + initialDelay;
    this.timerHandle = setTimeout(() => {
      this.timerHandle = null;
      void this.onPlaybackTimerTick();
    }, Math.max(0, initialDelay));
  }

  private scheduleDriftCompensatedNextTick(stepsExecuted = 1): void {
    if (this.disposed || this.status !== 'playing') return;
    const stepMs = 1_000 / this.speed;
    const now = this.nowMsProvider();
    let due = (this.nextTickDueMs ?? now) + stepsExecuted * stepMs;

    // Prevent burst catch-up spiral after app backgrounding or prolonged event-loop stall.
    if (now - due > Math.max(600, stepMs * 4)) {
      due = now + stepMs;
    }
    this.nextTickDueMs = due;
    // Keep at least 16ms (~1 frame) breathing room between timers at high speed so
    // touch gestures (Pause / Speed / Buy / Sell) remain 100% responsive on mobile.
    const minFrameGap = this.speed >= 10 ? 16 : 4;
    const delay = Math.max(minFrameGap, Math.round(due - now));
    this.timerHandle = setTimeout(() => {
      this.timerHandle = null;
      void this.onPlaybackTimerTick();
    }, delay);
  }

  private async onPlaybackTimerTick(): Promise<void> {
    if (this.disposed || this.status !== 'playing' || !this.buffer || this.cursorSec === null) {
      return;
    }

    const stepSec = this.getEffectiveStepSeconds();
    const stepMs = 1_000 / this.speed;
    const now = this.nowMsProvider();

    // Clamp stale due timestamps after backgrounding before computing catch-up steps.
    if (this.nextTickDueMs !== null && now - this.nextTickDueMs > Math.max(600, stepMs * 4)) {
      this.nextTickDueMs = now;
    }

    let stepsDue = 1;
    if (this.speed >= 5 && this.nextTickDueMs !== null && now >= this.nextTickDueMs) {
      const maxStepsPerWakeup = Math.min(8, Math.max(2, Math.ceil(this.speed / 5)));
      stepsDue = Math.min(
        maxStepsPerWakeup,
        1 + Math.floor((now - this.nextTickDueMs) / stepMs),
      );
    }

    const allStepBaseBars: ReplayCandle[] = [];
    const changedByTime = new Map<number, ReplayCandle>();
    let executedSteps = 0;
    let reachedDataEnd = false;
    let nextCursor = this.cursorSec;
    const catchupBudgetMs = 8;
    const loopStartMs = this.nowMsProvider();

    for (let s = 0; s < stepsDue; s += 1) {
      if (s > 0 && this.nowMsProvider() - loopStartMs >= catchupBudgetMs) {
        break;
      }
      const slice = this.buffer.getNextStepSlice(nextCursor, stepSec);
      if (slice.bars.length === 0) {
        if (slice.reachedDataEnd || this.buffer.isAtDataEnd()) {
          reachedDataEnd = true;
        }
        break;
      }

      nextCursor = slice.nextCursorSec;
      executedSteps += 1;

      for (let i = 0; i < slice.bars.length; i += 1) {
        allStepBaseBars.push(slice.bars[i]);
      }

      const inc = applyIncrementalBaseBarsInPlace(
        this.renderedCandles,
        slice.bars,
        this.timeframe,
        nextCursor,
        this.boundaryOffsetSeconds,
      );
      this.renderedCandles = inc.candles;
      for (let i = 0; i < inc.changedBars.length; i += 1) {
        const bar = inc.changedBars[i];
        changedByTime.set(bar.time, bar);
      }

      if (slice.reachedDataEnd) {
        reachedDataEnd = true;
        break;
      }
    }

    if (executedSteps > 0) {
      this.capRenderedCandles();
      this.cursorSec = nextCursor;
      // Evaluate simulated broker on EVERY base bar in exact chronological order.
      this.callbacks.onStepBaseBars?.(allStepBaseBars);

      const changedBars = Array.from(changedByTime.values()).sort((a, b) => a.time - b.time);
      const latestCandle =
        this.renderedCandles.length > 0
          ? this.renderedCandles[this.renderedCandles.length - 1]
          : null;
      this.emitData({
        candles: this.renderedCandles,
        latestCandle,
        changedBars,
        cursorSec: nextCursor,
        incremental: true,
      });
      this.emitState();

      this.buffer.prefetchForwardIfNeeded(nextCursor, this.getRequiredPrefetchBarsAhead());
      if (reachedDataEnd) {
        this.transitionToEnded();
        return;
      }
      this.scheduleDriftCompensatedNextTick(executedSteps);
      return;
    }

    if (reachedDataEnd || this.buffer.isAtDataEnd()) {
      this.transitionToEnded();
      return;
    }

    await this.bufferAndApplyStep(true);
  }

  private applyStepSlice(stepBars: readonly ReplayCandle[], nextCursorSec: number): void {
    this.cursorSec = nextCursorSec;
    const inc = applyIncrementalBaseBarsInPlace(
      this.renderedCandles,
      stepBars,
      this.timeframe,
      nextCursorSec,
      this.boundaryOffsetSeconds,
    );
    this.renderedCandles = inc.candles;
    this.capRenderedCandles();

    // Evaluate simulated broker on EVERY base bar in the slice sequentially.
    this.callbacks.onStepBaseBars?.(stepBars);

    const latestCandle =
      this.renderedCandles.length > 0 ? this.renderedCandles[this.renderedCandles.length - 1] : null;
    this.emitData({
      candles: this.renderedCandles,
      latestCandle,
      changedBars: inc.changedBars,
      cursorSec: nextCursorSec,
      incremental: true,
    });
    this.emitState();
  }

  private transitionToEnded(): void {
    this.stopTimer();
    this.resumeAfterBuffering = false;
    this.status = 'ended';
    this.emitState();
    this.emitNotice({
      kind: 'info',
      message: REPLAY_NOTICE_END_OF_REPLAY,
      placement: 'top',
    });
  }

  private async bufferAndApplyStep(fromPlaybackTimer: boolean): Promise<boolean> {
    if (this.disposed || !this.buffer || this.cursorSec === null) return false;
    const epoch = this.sessionEpoch;
    const activeBuffer = this.buffer;
    const cursor = this.cursorSec;

    this.stopTimer();
    this.resumeAfterBuffering = fromPlaybackTimer;
    this.status = 'buffering';
    this.emitState();

    try {
      await activeBuffer.ensureForwardBuffer(cursor, this.getRequiredPrefetchBarsAhead());
    } catch (error) {
      if (this.disposed || epoch !== this.sessionEpoch || isAbortError(error)) {
        return false;
      }
      this.resumeAfterBuffering = false;
      this.status = 'error';
      this.emitState();
      this.emitNotice({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Failed to load replay candles',
        placement: 'top',
      });
      return false;
    }

    if (this.disposed || epoch !== this.sessionEpoch || this.status !== 'buffering') {
      // User paused, stepped, re-cut, or exited while buffering.
      return false;
    }

    const stepSec = this.getEffectiveStepSeconds();
    const slice = activeBuffer.getNextStepSlice(cursor, stepSec);

    if (slice.bars.length === 0) {
      if (slice.reachedDataEnd || activeBuffer.isAtDataEnd()) {
        this.transitionToEnded();
        return false;
      }
      this.resumeAfterBuffering = false;
      this.status = 'paused';
      this.emitState();
      return false;
    }

    if (fromPlaybackTimer && this.resumeAfterBuffering) {
      this.status = 'playing';
      this.applyStepSlice(slice.bars, slice.nextCursorSec);
      activeBuffer.prefetchForwardIfNeeded(
        slice.nextCursorSec,
        this.getRequiredPrefetchBarsAhead(),
      );
      if (slice.reachedDataEnd) {
        this.transitionToEnded();
      } else {
        this.scheduleInitialTimerTick();
      }
      return true;
    }

    this.status = 'paused';
    this.applyStepSlice(slice.bars, slice.nextCursorSec);
    activeBuffer.prefetchForwardIfNeeded(slice.nextCursorSec, this.getRequiredPrefetchBarsAhead());
    if (slice.reachedDataEnd) {
      this.transitionToEnded();
    }
    return true;
  }

  /**
   * Starts (or re-cuts) replay at `requestedTimeSec`.
   * Uses synchronous <2ms seed hydration when warm base bars cover the cut point;
   * otherwise runs a non-blocking cold cut (`awaitForwardBuffer: false`).
   */
  async startAtTime(
    requestedTimeSec: number,
    warmupBars = REPLAY_DEFAULT_WARMUP_BARS,
    extraSeedBars?: readonly ReplayCandle[],
  ): Promise<boolean> {
    if (this.disposed || !Number.isFinite(requestedTimeSec)) return false;

    this.sessionEpoch += 1;
    const epoch = this.sessionEpoch;
    this.stopTimer();
    this.resumeAfterBuffering = false;

    const baseTf = getReplayBaseTimeframe(this.timeframe);
    const prevBuffer = this.buffer;
    const combinedSeeds: ReplayCandle[] = [];

    if (prevBuffer && prevBuffer.baseTimeframe === baseTf) {
      combinedSeeds.push(...prevBuffer.getAllBufferedBarsCopy());
    }
    if (this.seedBarsProvider) {
      try {
        const provided = this.seedBarsProvider(this.symbol, baseTf);
        if (provided.length > 0) combinedSeeds.push(...provided);
      } catch {
        // Ignore seed provider failures safely.
      }
    }
    if (extraSeedBars && extraSeedBars.length > 0) {
      combinedSeeds.push(...extraSeedBars);
    }

    const nextBuffer = this.createBuffer(baseTf);

    // Fast path: synchronous <2ms hydration without flashing `buffering`.
    const fastHydrated =
      combinedSeeds.length > 0
        ? nextBuffer.tryHydrateFromSeed(requestedTimeSec, combinedSeeds, warmupBars)
        : null;

    if (fastHydrated) {
      prevBuffer?.dispose();
      this.buffer = nextBuffer;
      this.cursorSec = fastHydrated.actualCursorSec;
      this.status = 'paused';
      this.rebuildAndEmitFullSeries(fastHydrated.actualCursorSec);
      nextBuffer.prefetchForwardIfNeeded(
        fastHydrated.actualCursorSec,
        this.getRequiredPrefetchBarsAhead(),
      );
      return true;
    }

    // Cold path: enter buffering, fetch warmup, unlock Play immediately while forward buffer streams.
    this.status = 'buffering';
    this.emitState();

    try {
      const result = await nextBuffer.loadInitialWindow(requestedTimeSec, warmupBars, {
        awaitForwardBuffer: false,
        seedBars: combinedSeeds,
      });

      if (this.disposed || epoch !== this.sessionEpoch) {
        nextBuffer.dispose();
        return false;
      }

      prevBuffer?.dispose();
      this.buffer = nextBuffer;
      this.cursorSec = result.actualCursorSec;
      this.status = 'paused';
      this.rebuildAndEmitFullSeries(result.actualCursorSec);

      if (result.clampedToEarliest) {
        this.emitNotice({
          kind: 'info',
          message: REPLAY_NOTICE_EARLY_DATE_CLAMPED,
          placement: 'top',
        });
      }

      nextBuffer.prefetchForwardIfNeeded(
        result.actualCursorSec,
        this.getRequiredPrefetchBarsAhead(),
      );
      return true;
    } catch (error) {
      nextBuffer.dispose();
      if (this.disposed || epoch !== this.sessionEpoch || isAbortError(error)) {
        return false;
      }
      this.status = 'error';
      this.emitState();
      this.emitNotice({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Unable to start Bar Replay',
        placement: 'top',
      });
      return false;
    }
  }

  async startAtFirstAvailable(): Promise<boolean> {
    if (this.disposed) return false;
    this.sessionEpoch += 1;
    const epoch = this.sessionEpoch;
    this.stopTimer();
    this.resumeAfterBuffering = false;
    this.status = 'buffering';
    this.emitState();

    const baseTf = getReplayBaseTimeframe(this.timeframe);
    const probeBuffer = this.createBuffer(baseTf);

    try {
      const earliest = await probeBuffer.findEarliestAvailableTime(this.nowSecProvider(), 12);
      probeBuffer.dispose();

      if (this.disposed || epoch !== this.sessionEpoch) {
        return false;
      }
      if (earliest === null) {
        this.status = 'error';
        this.emitState();
        this.emitNotice({
          kind: 'error',
          message: 'No historical data available for this symbol',
          placement: 'top',
        });
        return false;
      }

      return this.startAtTime(earliest);
    } catch (error) {
      probeBuffer.dispose();
      if (this.disposed || epoch !== this.sessionEpoch || isAbortError(error)) {
        return false;
      }
      this.status = 'error';
      this.emitState();
      this.emitNotice({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Unable to locate earliest bar',
        placement: 'top',
      });
      return false;
    }
  }

  async startAtRandomBar(): Promise<boolean> {
    if (this.disposed) return false;
    this.sessionEpoch += 1;
    const epoch = this.sessionEpoch;
    this.stopTimer();
    this.resumeAfterBuffering = false;
    this.status = 'buffering';
    this.emitState();

    const baseTf = getReplayBaseTimeframe(this.timeframe);
    const baseStepSec = baseTf === 'D1' ? 86_400 : 60;
    const nowSec = Math.floor(this.nowSecProvider());
    const probeBuffer = this.createBuffer(baseTf);
    const prevCursor = this.cursorSec ?? this.lastRandomCursorSec;

    try {
      const earliest = await probeBuffer.findEarliestAvailableTime(nowSec, 12);
      const tail = await this.fetcher.fetchCandles({
        symbol: this.symbol,
        timeframe: baseTf,
        to: nowSec,
        limit: RANDOM_BAR_TAIL_LIMIT,
      });
      probeBuffer.dispose();

      if (this.disposed || epoch !== this.sessionEpoch) {
        return false;
      }

      const sortedTail = tail
        .filter((b) => Number.isFinite(b.time) && b.time <= nowSec)
        .sort((a, b) => a.time - b.time);

      if (earliest === null && sortedTail.length === 0) {
        this.status = 'error';
        this.emitState();
        this.emitNotice({
          kind: 'error',
          message: 'No historical data available for this symbol',
          placement: 'top',
        });
        return false;
      }

      const effectiveEarliest = earliest ?? sortedTail[0].time;
      const latestTimeSec =
        sortedTail.length > 0 ? sortedTail[sortedTail.length - 1].time : nowSec;

      const sampleUnit = (): number =>
        Math.min(0.999999999, Math.max(0, Number(this.randomProvider())));

      let selectedTimeSec: number;

      if (sortedTail.length > 0 && sortedTail[0].time <= effectiveEarliest) {
        // Case A: full available history fits inside the tail sample.
        const minIdx =
          sortedTail.length > RANDOM_BAR_MIN_WARMUP_BARS + RANDOM_BAR_MIN_LOOKAHEAD_BARS
            ? RANDOM_BAR_MIN_WARMUP_BARS
            : Math.min(sortedTail.length - 1, Math.floor(sortedTail.length * 0.5));
        const maxIdx =
          sortedTail.length > RANDOM_BAR_MIN_WARMUP_BARS + RANDOM_BAR_MIN_LOOKAHEAD_BARS
            ? sortedTail.length - 1 - RANDOM_BAR_MIN_LOOKAHEAD_BARS
            : Math.max(minIdx, sortedTail.length - 1 - Math.floor(sortedTail.length * 0.25));

        let pickedIdx = minIdx + Math.floor(sampleUnit() * (maxIdx - minIdx + 1));
        if (prevCursor !== null && sortedTail[pickedIdx].time === prevCursor && maxIdx > minIdx) {
          pickedIdx = pickedIdx + 1 <= maxIdx ? pickedIdx + 1 : minIdx;
        }
        selectedTimeSec = sortedTail[pickedIdx].time;
      } else {
        // Case B: longer history — sample timestamp in [minTarget, maxTarget] and snap to a real bar.
        const minTarget = effectiveEarliest + RANDOM_BAR_MIN_WARMUP_BARS * baseStepSec;
        const maxTarget = latestTimeSec - RANDOM_BAR_MIN_LOOKAHEAD_BARS * baseStepSec;

        if (minTarget <= maxTarget) {
          let rawTarget = Math.floor(minTarget + sampleUnit() * (maxTarget - minTarget));
          if (prevCursor !== null && Math.abs(rawTarget - prevCursor) < baseStepSec) {
            const shifted = rawTarget + Math.max(baseStepSec * 5, Math.floor((maxTarget - minTarget) / 7));
            rawTarget = shifted <= maxTarget ? shifted : minTarget;
          }
          selectedTimeSec = await this.snapTimestampToBar(
            baseTf,
            rawTarget,
            minTarget,
            maxTarget,
            sortedTail,
          );
        } else if (sortedTail.length > 0) {
          const idx = Math.floor(sampleUnit() * sortedTail.length);
          selectedTimeSec = sortedTail[idx].time;
        } else {
          selectedTimeSec = Math.floor(
            effectiveEarliest + sampleUnit() * Math.max(0, latestTimeSec - effectiveEarliest),
          );
        }
      }

      if (this.disposed || epoch !== this.sessionEpoch) {
        return false;
      }

      this.lastRandomCursorSec = selectedTimeSec;
      const earliestTailTime = sortedTail.length > 0 ? sortedTail[0].time : Infinity;
      const relevantSeedTail = selectedTimeSec >= earliestTailTime ? sortedTail : undefined;
      return this.startAtTime(selectedTimeSec, REPLAY_DEFAULT_WARMUP_BARS, relevantSeedTail);
    } catch (error) {
      probeBuffer.dispose();
      if (this.disposed || epoch !== this.sessionEpoch || isAbortError(error)) {
        return false;
      }
      this.status = 'error';
      this.emitState();
      this.emitNotice({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Unable to choose random replay bar',
        placement: 'top',
      });
      return false;
    }
  }

  private async snapTimestampToBar(
    baseTf: ReplayBaseTimeframe,
    rawTarget: number,
    minTarget: number,
    maxTarget: number,
    fallbackTail: readonly ReplayCandle[],
  ): Promise<number> {
    try {
      const before = await this.fetcher.fetchCandles({
        symbol: this.symbol,
        timeframe: baseTf,
        to: rawTarget,
        limit: RANDOM_BAR_SNAP_LIMIT,
      });
      const validBefore = before
        .filter((b) => Number.isFinite(b.time) && b.time <= rawTarget)
        .sort((a, b) => a.time - b.time);
      const lastBefore = validBefore.length > 0 ? validBefore[validBefore.length - 1] : null;
      if (lastBefore && lastBefore.time >= minTarget) {
        return lastBefore.time;
      }

      const after = await this.fetcher.fetchCandles({
        symbol: this.symbol,
        timeframe: baseTf,
        from: rawTarget,
        to: maxTarget,
        limit: RANDOM_BAR_SNAP_LIMIT,
      });
      const validAfter = after
        .filter((b) => Number.isFinite(b.time) && b.time >= rawTarget && b.time <= maxTarget)
        .sort((a, b) => a.time - b.time);
      if (validAfter.length > 0) {
        return validAfter[0].time;
      }
      if (lastBefore) {
        return lastBefore.time;
      }
    } catch {
      // Fallback to tail or rawTarget if snap probe fails.
    }

    if (fallbackTail.length > 0) {
      return fallbackTail[0].time;
    }
    return rawTarget;
  }

  play(): void {
    if (this.disposed || !this.buffer || this.cursorSec === null) return;
    if (this.status === 'playing' || this.status === 'selecting' || this.status === 'ended') {
      return;
    }
    if (this.status === 'buffering') {
      this.resumeAfterBuffering = true;
      return;
    }
    this.status = 'playing';
    this.emitState();
    this.buffer.prefetchForwardIfNeeded(this.cursorSec, this.getRequiredPrefetchBarsAhead());
    this.scheduleInitialTimerTick();
  }

  pause(): void {
    if (this.disposed) return;
    this.stopTimer();
    this.resumeAfterBuffering = false;
    // Cancel in-flight forward prefetch & retry timers so paused/backgrounded sessions
    // do not keep hammering the network or waking JS timers.
    this.buffer?.cancelBackgroundPrefetch();
    if (this.status === 'playing' || this.status === 'buffering') {
      if (this.status === 'buffering') {
        this.sessionEpoch += 1;
      }
      this.status = 'paused';
      this.emitState();
    }
  }

  togglePlayPause(): void {
    if (this.status === 'playing') {
      this.pause();
    } else {
      this.play();
    }
  }

  async stepForward(): Promise<boolean> {
    if (this.disposed || !this.buffer || this.cursorSec === null) return false;
    if (this.status === 'selecting' || this.status === 'ended') return false;

    this.stopTimer();
    this.resumeAfterBuffering = false;

    const stepSec = this.getEffectiveStepSeconds();
    const slice = this.buffer.getNextStepSlice(this.cursorSec, stepSec);

    if (slice.bars.length > 0) {
      this.status = 'paused';
      this.applyStepSlice(slice.bars, slice.nextCursorSec);
      this.buffer.prefetchForwardIfNeeded(
        slice.nextCursorSec,
        this.getRequiredPrefetchBarsAhead(),
      );
      if (slice.reachedDataEnd) {
        this.transitionToEnded();
      }
      return true;
    }

    if (slice.reachedDataEnd || this.buffer.isAtDataEnd()) {
      this.transitionToEnded();
      return false;
    }

    return this.bufferAndApplyStep(false);
  }

  async stepBack(): Promise<boolean> {
    if (this.disposed || !this.buffer || this.cursorSec === null) return false;
    if (this.status === 'selecting') return false;

    this.stopTimer();
    this.resumeAfterBuffering = false;

    const prevBars = this.buffer.getBaseBarsUpTo(this.cursorSec - 1);
    if (prevBars.length === 0) {
      return false;
    }

    const stepSec = this.getEffectiveStepSeconds();
    const nominalTarget = this.cursorSec - stepSec;
    let nextCursor = prevBars[0].time;
    for (let i = prevBars.length - 1; i >= 0; i -= 1) {
      if (prevBars[i].time <= nominalTarget) {
        nextCursor = prevBars[i].time;
        break;
      }
    }

    this.cursorSec = nextCursor;
    this.status = 'paused';
    // Rewind emits a full non-incremental rebuild with ZERO simulated broker ticks.
    this.rebuildAndEmitFullSeries(nextCursor);
    return true;
  }

  setSpeed(nextSpeed: ReplaySpeed): void {
    if (!REPLAY_SPEED_OPTIONS.includes(nextSpeed)) return;
    if (this.speed === nextSpeed) return;
    const wasSlower = nextSpeed > this.speed;
    this.speed = nextSpeed;
    if (this.status === 'playing') {
      // Switching to a faster speed responds immediately (<= 16ms) instead of waiting out the old slow timer.
      this.scheduleInitialTimerTick(wasSlower);
      if (this.buffer && this.cursorSec !== null) {
        this.buffer.prefetchForwardIfNeeded(this.cursorSec, this.getRequiredPrefetchBarsAhead());
      }
    }
    this.emitState();
  }

  setUpdateInterval(interval: ReplayUpdateInterval): void {
    if (this.timeframe === 'W1' || this.timeframe === 'MN') {
      this.autoSelectInterval = false;
      this.updateInterval = 'D1';
      this.emitState();
      return;
    }
    if (interval === 'auto') {
      this.autoSelectInterval = true;
      this.updateInterval = 'auto';
      this.emitState();
      return;
    }
    if (!this.availableIntervals.includes(interval)) {
      return;
    }
    this.autoSelectInterval = false;
    this.updateInterval = interval;
    this.emitState();
  }

  setAutoSelectInterval(auto: boolean): void {
    if (this.timeframe === 'W1' || this.timeframe === 'MN') {
      this.autoSelectInterval = false;
      this.updateInterval = 'D1';
      this.emitState();
      return;
    }
    this.autoSelectInterval = auto;
    if (auto) {
      this.updateInterval = 'auto';
    } else if (this.updateInterval === 'auto') {
      const firstConcrete = this.availableIntervals.find((i) => i !== 'auto');
      this.updateInterval = firstConcrete ?? 'M1';
    }
    this.emitState();
  }

  /**
   * Switches timeframe mid-replay:
   * - Same base TF (M1..D1 <-> M1..D1 or W1 <-> MN): 0 network calls, instant re-aggregate.
   * - Cross-base TF (M1 <-> D1): probes candidate base buffer; rolls back cleanly with
   *   bottom-left warning "Data point unavailable" if cursor data is unavailable.
   */
  async switchTimeframe(nextTimeframe: ReplayTimeframe): Promise<boolean> {
    if (this.disposed) return false;
    if (nextTimeframe === this.timeframe) return true;

    if (this.cursorSec === null || !this.buffer) {
      this.timeframe = nextTimeframe;
      this.reconcileUpdateIntervalForTimeframe();
      this.emitState();
      return true;
    }

    const prevBase = getReplayBaseTimeframe(this.timeframe);
    const nextBase = getReplayBaseTimeframe(nextTimeframe);

    // Same base resolution: 0 network calls!
    if (prevBase === nextBase) {
      this.timeframe = nextTimeframe;
      this.reconcileUpdateIntervalForTimeframe();
      this.rebuildAndEmitFullSeries(this.cursorSec);
      return true;
    }

    // Cross-base resolution (M1 <-> D1): bump sessionEpoch so any earlier in-flight
    // async fetches (buffering, pagination, or prior TF switches) are cleanly discarded.
    const wasPlaying = this.status === 'playing';
    const prevStatus = this.status;
    const prevBuffer = this.buffer;
    const cursor = this.cursorSec;
    this.sessionEpoch += 1;
    const epoch = this.sessionEpoch;

    this.stopTimer();
    this.status = 'buffering';
    this.emitState();

    const candidateBuffer = this.createBuffer(nextBase);
    const seedBars = this.seedBarsProvider?.(this.symbol, nextBase) ?? [];

    try {
      const loadResult = await candidateBuffer.loadInitialWindow(
        cursor,
        REPLAY_DEFAULT_WARMUP_BARS,
        { awaitForwardBuffer: false, seedBars },
      );

      if (this.disposed || epoch !== this.sessionEpoch) {
        candidateBuffer.dispose();
        return false;
      }

      if (loadResult.clampedToEarliest || !candidateBuffer.hasDataAtOrBefore(cursor)) {
        candidateBuffer.dispose();
        this.restoreAfterFailedTimeframeSwitch(prevStatus, wasPlaying);
        this.emitNotice({
          kind: 'warning',
          message: REPLAY_NOTICE_DATA_POINT_UNAVAILABLE,
          placement: 'bottom-left',
        });
        return false;
      }

      this.buffer = candidateBuffer;
      prevBuffer.dispose();
      this.timeframe = nextTimeframe;
      this.reconcileUpdateIntervalForTimeframe();

      if (wasPlaying) {
        this.status = 'playing';
      } else if (prevStatus === 'ended' && candidateBuffer.getRemainingBarsAhead(cursor) > 0) {
        this.status = 'paused';
      } else {
        this.status = prevStatus === 'buffering' ? 'paused' : prevStatus;
      }

      this.rebuildAndEmitFullSeries(cursor);
      candidateBuffer.prefetchForwardIfNeeded(cursor, this.getRequiredPrefetchBarsAhead());
      if (wasPlaying) {
        this.scheduleInitialTimerTick();
      }
      return true;
    } catch (error) {
      candidateBuffer.dispose();
      if (this.disposed || epoch !== this.sessionEpoch || isAbortError(error)) {
        return false;
      }
      this.restoreAfterFailedTimeframeSwitch(prevStatus, wasPlaying);
      this.emitNotice({
        kind: 'warning',
        message: REPLAY_NOTICE_DATA_POINT_UNAVAILABLE,
        placement: 'bottom-left',
      });
      return false;
    }
  }

  private restoreAfterFailedTimeframeSwitch(prevStatus: ReplayStatus, wasPlaying: boolean): void {
    if (wasPlaying) {
      this.status = 'playing';
      this.emitState();
      this.scheduleInitialTimerTick();
    } else {
      this.status = prevStatus === 'buffering' ? 'paused' : prevStatus;
      this.emitState();
    }
  }

  async loadEarlierHistory(beforeSec: number): Promise<ReplayCandle[]> {
    if (this.disposed || !this.buffer || this.cursorSec === null) {
      return this.renderedCandles.slice();
    }
    const epoch = this.sessionEpoch;
    const cursor = this.cursorSec;
    try {
      await this.buffer.loadEarlierHistory(beforeSec, cursor);
      if (this.disposed || epoch !== this.sessionEpoch) {
        return this.renderedCandles.slice();
      }
      this.rebuildAndEmitFullSeries(cursor);
      return this.renderedCandles.slice();
    } catch {
      return this.renderedCandles.slice();
    }
  }

  private rebuildAndEmitFullSeries(cursorSec: number): void {
    if (!this.buffer) return;
    const baseBars = this.buffer.getBaseBarsUpTo(cursorSec);
    const aggregated = aggregateBaseBarsUpToCursor(
      baseBars,
      this.timeframe,
      cursorSec,
      this.boundaryOffsetSeconds,
    );
    this.renderedCandles = aggregated;
    this.capRenderedCandles();
    const latestCandle =
      this.renderedCandles.length > 0 ? this.renderedCandles[this.renderedCandles.length - 1] : null;
    this.emitData({
      candles: this.renderedCandles.slice(),
      latestCandle,
      cursorSec,
      incremental: false,
    });
    this.emitState();
  }
}
