/**
 * ReplayIndicatorSyncScheduler
 *
 * Keeps indicator OHLC mirrors in sync during Bar Replay with zero wasted work:
 * - O(1) OHLC mirror updates on incremental ticks (no full array clone per tick).
 * - Zero work when `hasActiveIndicators()` returns `false`.
 * - Synchronous dispatch when `!isPlaying || speed < 5`.
 * - Throttled at `120ms` + `requestAnimationFrame` when `isPlaying && speed >= 5`.
 * - Always flushes synchronously on `flush()` (pause / step / jump / end).
 */

import type { ReplayCandle, ReplaySpeed } from './types';

export const REPLAY_INDICATOR_THROTTLE_MS = 120;

export interface ReplayIndicatorSyncSchedulerOptions {
  hasActiveIndicators: () => boolean;
  onSyncOhlc: (candles: readonly ReplayCandle[]) => void;
  throttleMs?: number;
  nowMsProvider?: () => number;
}

export class ReplayIndicatorSyncScheduler {
  private readonly hasActiveIndicators: () => boolean;
  private readonly onSyncOhlc: (candles: readonly ReplayCandle[]) => void;
  private readonly throttleMs: number;
  private readonly nowMsProvider: () => number;

  private ohlcMirror: ReplayCandle[] = [];
  private dirty = false;
  private lastFlushAtMs = 0;
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private rafHandle: number | null = null;
  private disposed = false;

  constructor(options: ReplayIndicatorSyncSchedulerOptions) {
    this.hasActiveIndicators = options.hasActiveIndicators;
    this.onSyncOhlc = options.onSyncOhlc;
    this.throttleMs = Math.max(16, Math.floor(options.throttleMs ?? REPLAY_INDICATOR_THROTTLE_MS));
    this.nowMsProvider = options.nowMsProvider ?? (() => Date.now());
  }

  getMirroredLength(): number {
    return this.ohlcMirror.length;
  }

  /**
   * Replaces the full OHLC mirror (initial cut, step back, timeframe switch, earlier history).
   */
  replaceAll(candles: readonly ReplayCandle[], options: { isPlaying: boolean; speed: ReplaySpeed }): void {
    if (this.disposed) return;
    if (!this.hasActiveIndicators()) {
      this.ohlcMirror = [];
      this.dirty = false;
      this.cancelPending();
      return;
    }

    this.ohlcMirror = candles.slice();
    this.dirty = true;
    this.scheduleOrFlush(options.isPlaying, options.speed);
  }

  /**
   * O(1) incremental mirror update for a single updated/appended chart candle.
   */
  applyIncremental(
    latestCandle: ReplayCandle | null,
    options: { isPlaying: boolean; speed: ReplaySpeed },
  ): void {
    if (this.disposed || !latestCandle) return;
    if (!this.hasActiveIndicators()) {
      this.dirty = false;
      this.cancelPending();
      return;
    }

    const lastIdx = this.ohlcMirror.length - 1;
    if (lastIdx >= 0 && this.ohlcMirror[lastIdx].time === latestCandle.time) {
      this.ohlcMirror[lastIdx] = latestCandle;
    } else if (lastIdx < 0 || latestCandle.time > this.ohlcMirror[lastIdx].time) {
      if (lastIdx >= 0 && !this.ohlcMirror[lastIdx].closed) {
        this.ohlcMirror[lastIdx] = { ...this.ohlcMirror[lastIdx], closed: true };
      }
      this.ohlcMirror.push(latestCandle);
    }

    this.dirty = true;
    this.scheduleOrFlush(options.isPlaying, options.speed);
  }

  private scheduleOrFlush(isPlaying: boolean, speed: ReplaySpeed): void {
    if (!isPlaying || speed < 5) {
      this.flush();
      return;
    }

    const now = this.nowMsProvider();
    const elapsed = now - this.lastFlushAtMs;

    if (elapsed >= this.throttleMs) {
      this.scheduleRafFlush();
      return;
    }

    if (this.timerHandle === null && this.rafHandle === null) {
      const remaining = Math.max(0, this.throttleMs - elapsed);
      this.timerHandle = setTimeout(() => {
        this.timerHandle = null;
        this.scheduleRafFlush();
      }, remaining);
    }
  }

  private scheduleRafFlush(): void {
    if (this.disposed || !this.dirty || this.rafHandle !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.rafHandle = requestAnimationFrame(() => {
        this.rafHandle = null;
        this.flush();
      });
    } else {
      this.flush();
    }
  }

  /**
   * Immediately flushes any pending OHLC updates synchronously (call on pause / step / jump / end).
   */
  flush(): void {
    this.cancelPending();
    if (this.disposed || !this.dirty) return;
    if (!this.hasActiveIndicators()) {
      this.dirty = false;
      return;
    }
    this.dirty = false;
    this.lastFlushAtMs = this.nowMsProvider();
    this.onSyncOhlc(this.ohlcMirror);
  }

  cancelPending(): void {
    if (this.timerHandle !== null) {
      clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    if (this.rafHandle !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(this.rafHandle);
        }
      } catch {
        // Ignore already-fired frame handle.
      }
      this.rafHandle = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelPending();
    this.ohlcMirror = [];
    this.dirty = false;
  }
}
