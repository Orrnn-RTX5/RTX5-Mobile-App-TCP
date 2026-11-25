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

let cachedIsIosRuntime: boolean | undefined;
function isIosRuntime(): boolean {
  if (cachedIsIosRuntime !== undefined) {
    return cachedIsIosRuntime;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    cachedIsIosRuntime = rn?.Platform?.OS === 'ios';
  } catch {
    cachedIsIosRuntime = false;
  }
  return cachedIsIosRuntime;
}

// ----------------------------------------------------------------------------
// SECTION 2: TIMING CONSTANTS
// ----------------------------------------------------------------------------

// Wait time when the screen frame helper does not exist (for example in
// tests). 16 ms is about one frame at 60 frames per second.
const QUOTE_STORE_FLUSH_INTERVAL_MS = 16;

// On iOS ProMotion (60-120Hz), cap full `{ ...quotes }` store map clones to
// ~15Hz (64ms) instead of 60-120 rAF+setTimeout pairs per second.
const IOS_QUOTE_STORE_FLUSH_INTERVAL_MS = 64;

// Backup wait time. If the screen frame callback has not run after 100 ms
// (frames can be paused or lost), this timer does the flush instead, so
// prices never get stuck in the waiting list.
const QUOTE_STORE_FLUSH_FALLBACK_MS = 100;

// ----------------------------------------------------------------------------
// SECTION 3: THE STATE THE FLUSH NEEDS
// The live price socket object itself has these fields, so the socket passes
// itself in as this state.
// ----------------------------------------------------------------------------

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

  // Optional check: may we still write? It answers false when the broker
  // session changed, so prices from an old session are dropped.
  canCommitPendingUpdates?: () => boolean;

  // Optional counter of flush plans. Each new plan and each cancel raises it.
  flushGeneration?: number;

  // Optional one-shot wakeup handle armed when an iOS scroll defers store flush.
  iosScrollPauseUnsubscribe?: (() => void) | null;
}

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
          if (state.pendingUpdates.size > 0) {
            scheduleFlush(state);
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

  // On iOS, coalesce full `quotes` map clones onto a single 64ms timer (~15Hz)
  // rather than arming both rAF and a 100ms fallback timer 60-120 times/sec.
  if (isIosRuntime()) {
    state.flushTimer = setTimeout(commitFlush, IOS_QUOTE_STORE_FLUSH_INTERVAL_MS);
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
};

// ----------------------------------------------------------------------------
// SECTION 6: WRITE THE WAITING PRICES INTO THE STORE
// This is the flush itself.
// ----------------------------------------------------------------------------

export const flushUpdates = (state: FlushPipelineState): void => {
  // Nothing waits: nothing to write.
  if (state.pendingUpdates.size === 0) return;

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
          if (state.pendingUpdates.size > 0) {
            scheduleFlush(state);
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

    // Stop here.
    return;
  }

  // Take the waiting list ...
  const updates = state.pendingUpdates;

  // ... and put a new, empty list in its place. Prices that arrive while we
  // write wait there for the next flush.
  state.pendingUpdates = new Map();

  // The time now, in ms. Used when a price has no time of its own.
  const now = Date.now();

  // Change the store in ONE update. The function gets the current store state
  // and returns the parts to change (or the same state for "no change").
  useTradingState.setState((tradingState) => {
    // Check the session again: it may have changed just now.
    if (state.canCommitPendingUpdates?.() === false) {
      // Give back the same state. The store then sees "no change" and does
      // not wake up any screen.
      return tradingState;
    }

    // A copy of the price table. A new object tells the screens that
    // something changed; the old table is never edited.
    const newQuotes = { ...tradingState.quotes };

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

      // This symbol will be written; count it.
      appliedUpdateCount += 1;

      // The entry the store already has for this symbol (may be missing).
      const existing = newQuotes[symbol];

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
        // The new bid.
        bid,

        // The new ask.
        ask,

        // The highest bid seen in this batch.
        bidHigh: data.bidHigh,

        // The lowest bid seen in this batch.
        bidLow: data.bidLow,
      });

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

        // Start the new store entry with the main fields.
        const entry: any = {
          // The symbol name.
          symbol,

          // The digits, when known.
          ...(digits === undefined ? {} : { digits }),

          // Mark that the digits came from the server, when it sent them.
          ...(data.digits !== undefined ? { digitsSource: 'backend' } : {}),

          // The four times worked out above.
          feedTickAt,
          lastTickAt,
          lastReceivedAt,
          lastPriceChangedAt,

          // The checked prices.
          bid,
          ask,
        };

        // Copy every other field the server sent (all except the symbol name).
        for (const k in data) { if (k !== 'symbol') entry[k] = data[k]; }

        // The copy above may have put raw server values into the time fields.
        // Set the clean values again. A missing feed time is left undefined.
        entry.feedTickAt = feedTickAt ?? undefined;
        entry.lastTickAt = lastTickAt;
        entry.lastReceivedAt = lastReceivedAt;
        entry.lastPriceChangedAt = lastPriceChangedAt;

        // Missing live volume should stay missing. A mock/default volume would
        // make the Quotes screen look more certain than the feed really is.
        if (volume === undefined) {
          // No server volume: remove any volume fields the copy brought in.
          delete entry.volume;
          delete entry.volumeSource;
        } else {
          // Server volume: store it and mark where it came from.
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
          // The symbol name.
          symbol,

          // The new bid price.
          bid,

          // New digits, or the stored digits.
          data.digits ?? existing.digits,

          // New point size, or the stored point size.
          data.point ?? existing.point,
        );

        // The volume: the new server volume, or the stored one if that also
        // came from the server.
        const volume = resolveBackendQuoteVolume({ incoming: data.volume, previous: existing });

        // Single object creation — merge existing + server data in one allocation
        const updated: any = {};

        // Copy existing (cheapest — already has spec baked in from first tick)
        for (const k in existing) { updated[k] = (existing as any)[k]; }

        // Overlay server-sent fields
        for (const k in data) { updated[k] = data[k]; }

        // Override computed fields
        // The symbol name and the checked prices.
        updated.symbol = symbol;
        updated.bid = bid;
        updated.ask = ask;

        // Live WebSocket ticks own their own integrity/freshness flags. Never inherit
        // stale/degraded/non-tradable/delayed provenance from a prior REST snapshot or
        // disconnect marker when a live tick omits those optional fields.
        updated.transport = data.transport ?? 'websocket';
        updated.stale = data.stale;
        updated.tradable = data.tradable;
        updated.degraded = data.degraded;
        updated.degradationReason = data.degradationReason;
        updated.marketState = data.marketState;
        updated.ageMs = data.ageMs;
        updated.ageSec = data.ageSec;

        // Store the digits when they are known.
        if (digits !== undefined) {
          // Use the digits worked out above.
          updated.digits = digits;
        }

        // The server sent digits with this price.
        if (data.digits !== undefined) {
          // Mark that the digits came from the server. Server digits win over
          // an older cached guess.
          updated.digitsSource = 'backend';
        }

        // Keep volume backend-owned across coalesced ticks.
        if (volume === undefined) {
          // No server volume at all: remove the volume fields.
          delete updated.volume;
          delete updated.volumeSource;
        } else {
          // Store the server volume and mark where it came from.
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

        // Remember the bid and ask before the last real change. Screens compare
        // with them to colour a price green (up) or red (down). If the price
        // did not change, the older remembered value is kept.
        updated.prevBid = bid !== existing.bid ? existing.bid : existing.prevBid;
        updated.prevAsk = ask !== existing.ask ? existing.ask : existing.prevAsk;

        // Put the merged entry into the price table.
        newQuotes[symbol] = updated;
      }

      // The price really moved for this symbol.
      if (priceChanged) {
        // Count it.
        priceChangeCount += 1;
      }
    });

    // Always bump tickCount per flushed symbol so live-feed subscribers
    // re-render on every tick — including identical-price heartbeats.
    // priceChangeCount is retained as a hint but not used for gating.
    void priceChangeCount;

    // No symbol was written (all prices were broken): keep the same state, so
    // no screen redraws for nothing.
    if (appliedUpdateCount === 0) return tradingState;

    // Save the new price table and raise the tick counter by the number of
    // symbols written. Screens that watch the counter redraw once.
    return { quotes: newQuotes, tickCount: tradingState.tickCount + appliedUpdateCount };
  });
};
