/**
 * ============================================================================
 * FILE: flushPipeline.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   New prices arrive from the live price socket very often. This file
 *   collects them in a waiting list and writes the whole list into the app's
 *   price store in one go, about once per screen frame. Writing the list is
 *   called a "flush".
 *
 * WHY WE NEED IT
 *   The server can send many prices in a short burst, faster than a phone can
 *   draw the screen. If the store were changed once per message, every screen
 *   that reads prices would redraw again and again, and taps and scrolling
 *   would feel slow. So we keep only the newest price of each symbol in the
 *   waiting list and write them all together, once per frame. The user still
 *   sees the newest price, and the app stays smooth.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket in this folder). It plans
 *     a flush after each message that added prices, cancels the flush when
 *     the socket is torn down, and can run a flush at once for tests.
 *   - The test file with the same name.
 *
 * HOW IT WORKS (step by step)
 *   1. The tick processor puts the newest price of each symbol into the
 *      waiting list (a Map: one entry per symbol).
 *   2. The socket plans a flush. The plan asks for a call at the next screen
 *      frame, and also starts a backup timer (100 ms) in case the frame never
 *      comes. Whichever comes first does the work and stops the other.
 *   3. The flush checks that the prices still belong to the current broker
 *      session. If not, the list is thrown away.
 *   4. It takes the list and puts a new, empty list in its place, so prices
 *      that arrive meanwhile wait for the next flush.
 *   5. For each symbol it checks the price, works out the times, the number of
 *      digits, the spread and the volume, and builds a new store entry.
 *   6. It writes all entries into the store in ONE update, and raises the
 *      tick counter, so screens redraw once.
 *
 * WORDS YOU WILL SEE
 *   - tick       : one new price update for one symbol.
 *   - bid / ask  : the price to sell / the price to buy. Ask is never below bid.
 *   - spread     : the gap between ask and bid, shown in "points".
 *   - point      : the smallest price step of a symbol.
 *   - digits     : how many numbers to show after the decimal dot.
 *   - flush      : write everything that waits into the store, in one go.
 *   - frame      : one drawing of the screen (about 60 per second).
 *   - store      : the shared app memory that screens read (Zustand library).
 *   - generation : a counter that grows with each new flush plan. A late
 *                  callback from an older plan sees a different number and
 *                  does nothing.
 *   - epoch      : one broker login session. A new login starts a new epoch;
 *                  prices from an old epoch must never reach the screen.
 *   - ms         : milliseconds (1000 ms = 1 second).
 */
/**
 * Pending-tick flush pipeline.
 *
 * Quote ticks are coalesced to the next frame so React isn't asked to re-render
 * once per WS message. The broker can deliver bursts that are faster than a
 * mobile chart can paint; keeping only the latest per-symbol snapshot per
 * frame preserves the current price while leaving touch/navigation work room
 * on the JS thread.
 *
 * Extracted from `QuotesWebSocketService` so the service stays under the
 * 500-line ceiling.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The app's shared trading store. The prices of all symbols live in it.
import { useTradingState } from '../../../state/tradingState';

// Tells if the new price is different from the price the store already has.
import { hasQuotePriceChange } from '../../../utils/quotePriceChange';

// Works out the spread in points, and how many digits to show for a price.
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from '../../../utils/quoteSpread';

// Picks the volume to show. It only trusts volume that came from the server.
import { resolveBackendQuoteVolume } from '../../../utils/quoteVolume';

// Turns a time in seconds, ms, microseconds or nanoseconds into ms.
import { normalizeQuoteTickTimestampToMs } from '../quoteTimestamp';
import { shouldConserveDeviceMemory } from '../../../utils/devicePerformanceTier';

type IosScrollPauseModule = {
  isIosScrollPaused: () => boolean;
  subscribeIosScrollPause: (listener: (paused: boolean) => void) => () => void;
};

let cachedIosScrollPause: IosScrollPauseModule | null | undefined;
function getIosScrollPause(): IosScrollPauseModule | null {
  if (cachedIosScrollPause !== undefined) {
    return cachedIosScrollPause;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../../utils/iosScrollPauseState') as Partial<IosScrollPauseModule>;
    cachedIosScrollPause =
      typeof mod?.isIosScrollPaused === 'function' && typeof mod?.subscribeIosScrollPause === 'function'
        ? (mod as IosScrollPauseModule)
        : null;
  } catch {
    cachedIosScrollPause = null;
  }
  return cachedIosScrollPause;
}

let cachedMobileRuntimeOs: 'ios' | 'android' | 'other' | undefined;
function getMobileRuntimeOs(): 'ios' | 'android' | 'other' {
  if (cachedMobileRuntimeOs !== undefined) {
    return cachedMobileRuntimeOs;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    const os = rn?.Platform?.OS;
    cachedMobileRuntimeOs = os === 'ios' ? 'ios' : os === 'android' ? 'android' : 'other';
  } catch {
    cachedMobileRuntimeOs = 'other';
  }
  return cachedMobileRuntimeOs;
}

function isIosRuntime(): boolean {
  return getMobileRuntimeOs() === 'ios';
}

function isMobileNativeRuntime(): boolean {
  const os = getMobileRuntimeOs();
  return os === 'ios' || os === 'android';
}

// ----------------------------------------------------------------------------
// SECTION 2: TIMING CONSTANTS
// ----------------------------------------------------------------------------

// Wait time when the screen frame helper does not exist (for example in
// tests). 16 ms is about one frame at 60 frames per second.
const QUOTE_STORE_FLUSH_INTERVAL_MS = 16;

// On iOS ProMotion and Android 90-120Hz displays, cap full `{ ...quotes }` store
// map clones to ~30Hz (33ms) instead of 60-120 rAF+setTimeout pairs per second.
// When device memory conservation is active, step down to 120ms (~8Hz) to
// cut Hermes GC and Fabric commit load by >2x on low-RAM devices while
// remaining smooth enough for price display.
const IOS_QUOTE_STORE_FLUSH_INTERVAL_MS = 33;
const ANDROID_QUOTE_STORE_FLUSH_INTERVAL_MS = 33;
const LOW_MEMORY_QUOTE_STORE_FLUSH_INTERVAL_MS = 120;

export const resolveNativeQuoteFlushIntervalMs = (
  isIos = isIosRuntime(),
  conserveMemory = shouldConserveDeviceMemory(),
): number =>
  conserveMemory
    ? LOW_MEMORY_QUOTE_STORE_FLUSH_INTERVAL_MS
    : isIos
      ? IOS_QUOTE_STORE_FLUSH_INTERVAL_MS
      : ANDROID_QUOTE_STORE_FLUSH_INTERVAL_MS;

// Backup wait time. If the screen frame callback has not run after 100 ms
// (frames can be paused or lost), this timer does the flush instead, so
// prices never get stuck in the waiting list.
const QUOTE_STORE_FLUSH_FALLBACK_MS = 100;

// ----------------------------------------------------------------------------
// SECTION 3: THE STATE THE FLUSH NEEDS
// The live price socket object itself has these fields, so the socket passes
// itself in as this state.
// ----------------------------------------------------------------------------

export interface StagedCandleQuoteTick {
  price: number;
  high: number;
  low: number;
  time: number;
  volume?: number;
  allowFlatNewBucket: boolean;
  minuteBucket: number;
}

// The fields that the three flush helpers read and change.
export interface FlushPipelineState {
  // True while a flush is planned and has not run yet. It stops us from
  // planning a second flush on top of the first.
  flushScheduled: boolean;

  // The id of the requested screen frame callback, or null when none waits.
  // We need the id to cancel the request.
  flushAnimationFrame: number | null;

  // The backup timer (or the only timer, when there are no frames), or null.
  flushTimer: ReturnType<typeof setTimeout> | null;

  // The waiting list: symbol name -> newest price data for that symbol.
  pendingUpdates: Map<string, any>;

  // Preallocated double-buffer swap map so flushes reuse Maps without `new Map()` churn.
  sparePendingUpdates?: Map<string, any>;

  // Coalesced per-symbol active-candle quote ticks flushed at the same ~30Hz cadence.
  pendingCandleTicks?: Map<string, StagedCandleQuoteTick>;

  // Spare swap map for coalesced candle ticks.
  sparePendingCandleTicks?: Map<string, StagedCandleQuoteTick>;

  // Callback invoked once per symbol during flush to extend active chart candles.
  flushCandleTick?: (symbol: string, tick: StagedCandleQuoteTick) => void;

  // Optional check: may we still write? It answers false when the broker
  // session changed, so prices from an old session are dropped.
  canCommitPendingUpdates?: () => boolean;

  // Optional counter of flush plans. Each new plan and each cancel raises it.
  flushGeneration?: number;

  // Optional one-shot wakeup handle armed when an iOS scroll defers store flush.
  iosScrollPauseUnsubscribe?: (() => void) | null;
}

const hasPendingFlushWork = (state: FlushPipelineState): boolean =>
  state.pendingUpdates.size > 0 ||
  (state.pendingCandleTicks !== undefined && state.pendingCandleTicks.size > 0);

// ----------------------------------------------------------------------------
// SECTION 4: PLAN A FLUSH
// Called by the socket after a message added prices to the waiting list.
// ----------------------------------------------------------------------------

export const scheduleFlush = (state: FlushPipelineState): void => {
  // While an iOS scroll view is actively dragging or decelerating, avoid arming
  // requestAnimationFrame + 100ms fallback timers on every incoming quote tick.
  // Register a single one-shot scroll-settle wakeup instead so ticks coalesce
  // with zero per-tick timer/rAF churn during iOS momentum scrolling.
  const iosScrollPause = getIosScrollPause();
  if (iosScrollPause?.isIosScrollPaused()) {
    if (!state.iosScrollPauseUnsubscribe) {
      state.iosScrollPauseUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
        if (!paused) {
          state.iosScrollPauseUnsubscribe?.();
          state.iosScrollPauseUnsubscribe = null;
          if (hasPendingFlushWork(state)) {
            flushUpdates(state);
          }
        }
      });
    }
    return;
  }

  // A flush is already planned. It will also write the new prices, so there
  // is nothing more to do.
  if (state.flushScheduled) {
    // Stop here.
    return;
  }

  // Mark that a flush is now planned.
  state.flushScheduled = true;

  // Raise the plan counter and remember the new number for this plan.
  const generation = state.flushGeneration = (state.flushGeneration ?? 0) + 1;

  // The work that runs when the frame or the timer fires. Both may fire, so
  // it must be safe to call more than once.
  const commitFlush = () => {
    // Do nothing if the plan was already done or cancelled, or if this call
    // belongs to an older plan. A late callback must not flush new data early.
    if (!state.flushScheduled || state.flushGeneration !== generation) return;

    // A frame request is still waiting (the timer fired first).
    if (state.flushAnimationFrame !== null) {
      // Cancel it, so it does not run later. The question mark skips the call
      // where this helper does not exist.
      globalThis.cancelAnimationFrame?.(state.flushAnimationFrame);

      // Forget its id.
      state.flushAnimationFrame = null;
    }

    // A timer is still waiting (the frame fired first).
    if (state.flushTimer) {
      // Stop the timer.
      clearTimeout(state.flushTimer);

      // Forget it.
      state.flushTimer = null;
    }

    // The plan is done; a new message may plan the next flush.
    state.flushScheduled = false;

    // Write the waiting prices into the store now.
    flushUpdates(state);
  };

  // On iOS and Android, coalesce full `quotes` map clones onto a single 33ms timer (~30Hz,
  // or 120ms when conserving device memory) rather than arming both rAF and a 100ms fallback
  // timer 60-120 times/sec.
  if (isMobileNativeRuntime()) {
    state.flushTimer = setTimeout(commitFlush, resolveNativeQuoteFlushIntervalMs());
    return;
  }

  // The normal case on a phone: the screen frame helper exists.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    // Ask to run the work right before the next screen frame is drawn.
    state.flushAnimationFrame = globalThis.requestAnimationFrame(commitFlush);

    // Also start the backup timer, in case the frame callback never comes.
    state.flushTimer = setTimeout(commitFlush, QUOTE_STORE_FLUSH_FALLBACK_MS);

    // Both are set up; stop here.
    return;
  }

  // No frame helper (for example in tests): use a short timer instead.
  state.flushTimer = setTimeout(commitFlush, QUOTE_STORE_FLUSH_INTERVAL_MS);
};

// ----------------------------------------------------------------------------
// SECTION 5: CANCEL A PLANNED FLUSH
// Called when the socket is torn down. Waiting prices are thrown away.
// ----------------------------------------------------------------------------

export const cancelFlush = (state: FlushPipelineState): void => {
  // Raise the plan counter. Any callback that is already queued now belongs
  // to an old plan and will do nothing when it runs.
  state.flushGeneration = (state.flushGeneration ?? 0) + 1;

  // A frame request is waiting.
  if (state.flushAnimationFrame !== null) {
    // Cancel it (when the helper exists) and forget its id.
    globalThis.cancelAnimationFrame?.(state.flushAnimationFrame);
    state.flushAnimationFrame = null;
  }

  // A timer is waiting.
  if (state.flushTimer) {
    // Stop it and forget it.
    clearTimeout(state.flushTimer);
    state.flushTimer = null;
  }

  // Clear any pending iOS scroll-settle wakeup listener.
  if (state.iosScrollPauseUnsubscribe) {
    state.iosScrollPauseUnsubscribe();
    state.iosScrollPauseUnsubscribe = null;
  }

  // No flush is planned any more.
  state.flushScheduled = false;

  // Throw away the waiting prices. They belong to the socket that is closing.
  state.pendingUpdates.clear();
  state.sparePendingUpdates?.clear();
  state.pendingCandleTicks?.clear();
  state.sparePendingCandleTicks?.clear();
};

// ----------------------------------------------------------------------------
// SECTION 6: WRITE THE WAITING PRICES INTO THE STORE
// This is the flush itself.
// ----------------------------------------------------------------------------

export const flushUpdates = (state: FlushPipelineState): void => {
  // Nothing waits: nothing to write.
  if (!hasPendingFlushWork(state)) return;

  // Defer Zustand store writes while an iOS scroll view is dragging or
  // decelerating. Incoming ticks continue merging into `state.pendingUpdates`
  // so no latest bid/ask/high/low is lost, and a single coalesced flush fires
  // as soon as scrolling settles.
  const iosScrollPause = getIosScrollPause();
  if (iosScrollPause?.isIosScrollPaused()) {
    if (!state.iosScrollPauseUnsubscribe) {
      state.iosScrollPauseUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
        if (!paused) {
          state.iosScrollPauseUnsubscribe?.();
          state.iosScrollPauseUnsubscribe = null;
          if (hasPendingFlushWork(state)) {
            flushUpdates(state);
          }
        }
      });
    }
    return;
  }

  if (state.iosScrollPauseUnsubscribe) {
    state.iosScrollPauseUnsubscribe();
    state.iosScrollPauseUnsubscribe = null;
  }

  // The broker session changed since these prices came in.
  if (state.canCommitPendingUpdates?.() === false) {
    // Drop them: old session prices must never reach the screen.
    state.pendingUpdates.clear();
    state.pendingCandleTicks?.clear();

    // Stop here.
    return;
  }

  // Drain coalesced active-candle quote ticks once per flush (~30Hz on mobile)
  // instead of synchronously on every incoming quote tick.
  if (state.pendingCandleTicks && state.pendingCandleTicks.size > 0) {
    const candleBatch = state.pendingCandleTicks;
    const nextPendingCandles =
      state.sparePendingCandleTicks && state.sparePendingCandleTicks !== candleBatch
        ? state.sparePendingCandleTicks
        : new Map<string, StagedCandleQuoteTick>();
    nextPendingCandles.clear();
    state.pendingCandleTicks = nextPendingCandles;
    state.sparePendingCandleTicks = candleBatch;
    try {
      const flushCandleTick = state.flushCandleTick;
      if (flushCandleTick) {
        candleBatch.forEach((tick, symbol) => {
          try {
            flushCandleTick(symbol, tick);
          } catch {
            // Isolate individual candle consumer failures.
          }
        });
      }
    } finally {
      candleBatch.clear();
    }
  }

  if (state.pendingUpdates.size === 0) return;

  // Swap two preallocated Maps instead of allocating `new Map()` on every flush.
  const updates = state.pendingUpdates;
  const nextPending =
    state.sparePendingUpdates && state.sparePendingUpdates !== updates
      ? state.sparePendingUpdates
      : new Map<string, any>();
  nextPending.clear();
  state.pendingUpdates = nextPending;
  state.sparePendingUpdates = updates;

  // The time now, in ms. Used when a price has no time of its own.
  const now = Date.now();

  try {
    // Change the store in ONE update. The function gets the current store state
    // and returns the parts to change (or the same state for "no change").
    useTradingState.setState((tradingState) => {
      // Check the session again: it may have changed just now.
      if (state.canCommitPendingUpdates?.() === false) {
        // Give back the same state. The store then sees "no change" and does
        // not wake up any screen.
        return tradingState;
      }

      // Allocate the cloned quotes map lazily only if at least one symbol changes.
      let newQuotes: typeof tradingState.quotes | null = null;

      // How many symbols really got a new price (kept only as a hint).
      let priceChangeCount = 0;

      // How many symbols were written at all.
      let appliedUpdateCount = 0;

      // Handle each waiting symbol, one after the other.
      updates.forEach((data, symbol) => {
        // The new bid price.
        const bid: number = data.bid;

        // The new ask price.
        const ask: number = data.ask;

        // Skip a broken price: bid must be a real number above zero, ask must
        // be a real number, and ask must not be below bid.
        if (!Number.isFinite(bid) || bid <= 0 || !Number.isFinite(ask) || ask < bid) {
          // Leave this symbol as it is.
          return;
        }

        // The entry the store already has for this symbol (may be missing).
        const existing = (newQuotes ?? tradingState.quotes)[symbol];

        // The time the feed gave to this price, in ms. Several field names are
        // tried in order. It is null when the feed gave no time.
        const feedTickAt =
          normalizeQuoteTickTimestampToMs(data.feedTickAt ?? data.lastTickAt ?? data.timestamp ?? data.time ?? data.t);

        // The time the phone received the price, in ms; if unknown, now.
        const lastReceivedAt =
          normalizeQuoteTickTimestampToMs(data.lastReceivedAt) ?? now;

        // The time of this price: the feed time, or now when there is none.
        const lastTickAt = feedTickAt ?? now;

        // Did bid or ask (or the highest or lowest bid seen since the last
        // flush) change compared with the stored entry?
        const priceChanged = hasQuotePriceChange(existing, {
          bid,
          ask,
          bidHigh: data.flushBidHigh ?? data.bidHigh,
          bidLow: data.flushBidLow ?? data.bidLow,
        });

        const existingAny = existing as any;
        const changePctChanged =
          'changePct' in data && data.changePct !== existingAny?.changePct;

        // Skip cloning `newQuotes` and `existing` for rapid identical-price heartbeats
        // within 1s when status/flags/OHLC/session/volume/digits/metadata are unchanged.
        // Heartbeats >= 1s still commit so feed freshness (`lastReceivedAt`) stays current.
        if (
          existing &&
          !priceChanged &&
          !changePctChanged &&
          existing.rawBid === data.rawBid &&
          existing.rawAsk === data.rawAsk &&
          existing.spreadMarkup === data.spreadMarkup &&
          data.transport !== 'rest_snapshot' &&
          existing.transport === (data.transport ?? 'websocket') &&
          existing.stale === data.stale &&
          existing.tradable === data.tradable &&
          existing.sourceMismatch === data.sourceMismatch &&
          existing.sourceRevision === data.sourceRevision &&
          existing.staleReason === data.staleReason &&
          existing.degraded === data.degraded &&
          existing.degradationReason === data.degradationReason &&
          existing.marketState === data.marketState &&
          existing.ageMs === data.ageMs &&
          existing.ageSec === data.ageSec &&
          (data.volume === undefined || data.volume === existing.volume) &&
          (data.volumeSource === undefined || data.volumeSource === existing.volumeSource) &&
          (data.tickVolume === undefined || data.tickVolume === existing.tickVolume) &&
          (data.realVolume === undefined || data.realVolume === existing.realVolume) &&
          (data.high === undefined || data.high === existing.high) &&
          (data.low === undefined || data.low === existing.low) &&
          (data.open === undefined || data.open === existing.open) &&
          (data.dailyOpen === undefined || data.dailyOpen === existingAny.dailyOpen) &&
          (data.previousClose === undefined || data.previousClose === existingAny.previousClose) &&
          (data.last === undefined || data.last === existingAny.last) &&
          (data.digits === undefined || data.digits === existing.digits) &&
          (data.point === undefined || data.point === existing.point) &&
          (data.tickSize === undefined || data.tickSize === existing.tickSize) &&
          (data.source === undefined || data.source === existing.source) &&
          (data.authority === undefined || data.authority === existing.authority) &&
          (data.sequence === undefined || data.sequence === existing.sequence) &&
          (data.tickId === undefined || data.tickId === existing.tickId) &&
          (data.bidHigh === undefined || data.bidHigh === existingAny.bidHigh) &&
          (data.bidLow === undefined || data.bidLow === existingAny.bidLow) &&
          (data.askHigh === undefined || data.askHigh === existingAny.askHigh) &&
          (data.askLow === undefined || data.askLow === existingAny.askLow) &&
          (data.high24h === undefined || data.high24h === existingAny.high24h) &&
          (data.low24h === undefined || data.low24h === existingAny.low24h) &&
          (data.dailyChange === undefined || data.dailyChange === existingAny.dailyChange) &&
          (data.bidVolume === undefined || data.bidVolume === existingAny.bidVolume) &&
          (data.askVolume === undefined || data.askVolume === existingAny.askVolume) &&
          typeof existing.lastReceivedAt === 'number' &&
          lastReceivedAt >= existing.lastReceivedAt &&
          lastReceivedAt - existing.lastReceivedAt < 1_000
        ) {
          return;
        }

        // This symbol will be written; count it and materialize `newQuotes` once.
        appliedUpdateCount += 1;
        if (!newQuotes) {
          newQuotes = { ...tradingState.quotes };
        }

        // When the price last really moved: now (the receive time) if it moved,
        // or the old moment if it did not. A repeat of the same price does not
        // change this time.
        const lastPriceChangedAt = priceChanged
          ? lastReceivedAt
          : existing?.lastPriceChangedAt;

        // CASE 1: the first price ever for this symbol.
        if (!existing) {
          // How many digits to show (from the server, or worked out from the
          // point size or the price itself).
          const digits = resolveQuoteDisplayDigits(symbol, bid, data.digits, data.point);

          // The volume, only if the server sent one.
          const volume = resolveBackendQuoteVolume({ incoming: data.volume });
          const omitVolume = volume === undefined;

          // Start the new store entry with the main fields (never mutating with `delete`
          // so Hermes keeps quote objects in fast monomorphic hidden classes).
          const entry: any = {
            symbol,
            feedTickAt,
            lastTickAt,
            lastReceivedAt,
            lastPriceChangedAt,
            bid,
            ask,
          };
          if (digits !== undefined) entry.digits = digits;
          if (data.digits !== undefined) entry.digitsSource = 'backend';

          // Copy every other field the server sent (skip symbol, internal flush markers, and omitted volume keys).
          for (const k in data) {
            if (
              k === 'symbol' ||
              k === 'flushBidHigh' ||
              k === 'flushBidLow' ||
              (omitVolume && (k === 'volume' || k === 'volumeSource'))
            ) {
              continue;
            }
            entry[k] = data[k];
          }

          // Re-apply resolved computed fields.
          if (digits !== undefined) entry.digits = digits;
          if (data.digits !== undefined) entry.digitsSource = 'backend';
          entry.feedTickAt = feedTickAt ?? undefined;
          entry.lastTickAt = lastTickAt;
          entry.lastReceivedAt = lastReceivedAt;
          entry.lastPriceChangedAt = lastPriceChangedAt;

          // Missing live volume stays omitted (never copied above). A mock/default
          // volume would make the Quotes screen look more certain than the feed really is.
          if (!omitVolume) {
            entry.volume = volume;
            entry.volumeSource = 'backend';
          }

          // Work out the spread in points from bid and ask. If that is not
          // possible, keep the spread the server sent.
          entry.spread = calculateQuoteSpreadPoints(bid, ask, digits) ?? entry.spread;

          // Put the new entry into the price table.
          newQuotes[symbol] = entry;

        // CASE 2: the store already has an entry for this symbol.
        } else {
          // How many digits to show. When this price has no digits or point
          // size, use the ones the stored entry already has.
          const digits = resolveQuoteDisplayDigits(
            symbol,
            bid,
            data.digits ?? existing.digits,
            data.point ?? existing.point,
          );

          // The volume: the new server volume, or the stored one if that also
          // came from the server.
          const volume = resolveBackendQuoteVolume({ incoming: data.volume, previous: existing });
          const omitRawBid = data.rawBid === undefined;
          const omitRawAsk = data.rawAsk === undefined;
          const omitSpreadMarkup = data.spreadMarkup === undefined;
          const omitVolume = volume === undefined;

          // Single object creation — merge existing + server data in one allocation
          // without `delete` mutations so Hermes preserves fast hidden classes.
          const updated: any = {};

          // Copy existing (skip keys that must stay absent on the merged quote)
          for (const k in existing) {
            if (
              (omitRawBid && k === 'rawBid') ||
              (omitRawAsk && k === 'rawAsk') ||
              (omitSpreadMarkup && k === 'spreadMarkup') ||
              (omitVolume && (k === 'volume' || k === 'volumeSource'))
            ) {
              continue;
            }
            updated[k] = (existing as any)[k];
          }

          // Overlay server-sent fields (skip internal flush markers and omitted optional keys)
          for (const k in data) {
            if (
              k === 'flushBidHigh' ||
              k === 'flushBidLow' ||
              (omitRawBid && k === 'rawBid') ||
              (omitRawAsk && k === 'rawAsk') ||
              (omitSpreadMarkup && k === 'spreadMarkup') ||
              (omitVolume && (k === 'volume' || k === 'volumeSource'))
            ) {
              continue;
            }
            updated[k] = data[k];
          }

          // Override computed fields
          updated.symbol = symbol;
          updated.bid = bid;
          updated.ask = ask;
          if (!omitRawBid) {
            updated.rawBid = data.rawBid;
          }
          if (!omitRawAsk) {
            updated.rawAsk = data.rawAsk;
          }
          if (!omitSpreadMarkup) {
            updated.spreadMarkup = data.spreadMarkup;
          }

          // Live WebSocket ticks own their own integrity/freshness flags. Never inherit
          // stale/degraded/non-tradable/delayed provenance from a prior REST snapshot or
          // disconnect marker when a live tick omits those optional fields.
          updated.transport = data.transport ?? 'websocket';
          updated.stale = data.stale;
          updated.tradable = data.tradable;
          updated.sourceMismatch = data.sourceMismatch;
          updated.sourceRevision = data.sourceRevision;
          updated.staleReason = data.staleReason;
          updated.degraded = data.degraded;
          updated.degradationReason = data.degradationReason;
          updated.marketState = data.marketState;
          updated.ageMs = data.ageMs;
          updated.ageSec = data.ageSec;

          if (digits !== undefined) {
            updated.digits = digits;
          }

          if (data.digits !== undefined) {
            updated.digitsSource = 'backend';
          }

          // Keep volume backend-owned across coalesced ticks.
          if (!omitVolume) {
            updated.volume = volume;
            updated.volumeSource = 'backend';
          }

          // Set the clean time values (the copies above may have raw values).
          updated.feedTickAt = feedTickAt ?? undefined;
          updated.lastTickAt = lastTickAt;
          updated.lastReceivedAt = lastReceivedAt;
          updated.lastPriceChangedAt = lastPriceChangedAt;

          // Work out the spread in points; if not possible, keep the old spread.
          updated.spread = calculateQuoteSpreadPoints(bid, ask, digits) ?? updated.spread;

          // Remember the bid and ask before the last real change.
          updated.prevBid = bid !== existing.bid ? existing.bid : existing.prevBid;
          updated.prevAsk = ask !== existing.ask ? existing.ask : existing.prevAsk;

          // Put the merged entry into the price table.
          newQuotes[symbol] = updated;
        }

        // The price really moved for this symbol.
        if (priceChanged) {
          priceChangeCount += 1;
        }
      });

      // priceChangeCount is retained as a hint; appliedUpdateCount counts all committed symbols.
      void priceChangeCount;

      // No symbol was written: keep the exact same state without notifying subscribers.
      if (appliedUpdateCount === 0 || !newQuotes) return tradingState;

      // Save the new price table and raise the tick counter by the number of
      // symbols written. Screens that watch the counter redraw once.
      return { quotes: newQuotes, tickCount: tradingState.tickCount + appliedUpdateCount };
    });
  } finally {
    updates.clear();
  }
};
