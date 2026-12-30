// =============================================================================
// FILE: chartLiveTickAccumulator.ts
//
// What this file does:
// Moves the newest candle on the chart with every live price, at once. A candle is one price bar
// (open, high, low, close) for a time slot such as one minute. The candle store updates on its own
// schedule, so the chart screen also keeps a small "accumulator": the forming candle built from
// the live bid prices (bid = the sell price, which the chart draws). Each new bid updates its
// high, low and close right away.
//
// Main pieces, in order:
// 1. Time helpers: which time of a quote to use for ordering and for picking the time slot.
// 2. makeTickCandle and mergeBidIntoCandle: start a candle from one price, or add a price to one.
// 3. accumulateChartBidTick: adds one quote to the accumulator, ignoring old or out-of-place
//    quotes.
// 4. projectChartLiveTickCandles: joins the stored candles and the accumulator into the list sent
//    to the chart WebView, without changing the stored candles.
//
// A "context key" names the account, symbol and timeframe. The accumulator is only used for the
// same context it was built for. Used by the chart screen on the phone.
// =============================================================================

// Time reader for quote times, the candle type, time slot helpers and the type of one exact quote.
import { normalizeQuoteTickTimestampToMs } from '../../api/ws/quoteTimestamp';
import type { Candle } from '../../domain/candles/core/candleTypes';
import {
  getBucketStart,
  getExpectedNextCandleTime,
  getTimeframeSeconds,
  normalizeTimeframe,
} from '../../domain/candles/core/timeframeUtils';
import type { ExactChartQuoteSnapshot } from './exactChartQuote';

// Maximum broker server timezone offset from UTC (covers UTC-12..UTC+14).
const MAX_BROKER_CLOCK_OFFSET_SECONDS = 14 * 60 * 60;

// Computes the exclusive end timestamp (Unix seconds) of a broker-aligned active candle.
// Handles broker-server-offset candles (e.g. Sunday-open W1, UTC+2/UTC+3 D1/H4/MN).
const resolveAlignedCandleEndTime = (candleTimeSec: number, timeframe: string): number => {
  const normalizedTf = normalizeTimeframe(timeframe);
  if (normalizedTf === 'MN') {
    const nextUtcMonth = getExpectedNextCandleTime(candleTimeSec, 'MN');
    // If a broker opens its monthly candle in UTC+2/+3 (e.g. 21:00 UTC on the last day of the
    // prior UTC month), the candle actually spans the upcoming calendar month, not 3 hours.
    if (nextUtcMonth - candleTimeSec <= MAX_BROKER_CLOCK_OFFSET_SECONDS) {
      return getExpectedNextCandleTime(nextUtcMonth, 'MN');
    }
    return nextUtcMonth;
  }
  return candleTimeSec + getTimeframeSeconds(normalizedTf);
};

// The server's tick time is trusted when it is at most 5 seconds older than the time the phone
// received the quote, and at most 60 seconds ahead of it. Otherwise the phone's receive time is
// used.
const FRESH_FEED_CLOCK_WINDOW_MS = 5_000;
const MAX_FEED_CLOCK_AHEAD_MS = 60_000;

/**
 * The accumulator: its context key and timeframe, the time of the last quote used (wall clock and
 * a steady clock), the forming candle, and the last bid.
 */
export type ChartLiveTickAccumulator = Readonly<{
  contextKey: string;
  timeframe: string;
  quoteOrderMs: number | null;
  quoteMonotonicOrderMs: number | null;
  quoteRef?: ExactChartQuoteSnapshot;
  candle: Candle;
  bid: number;
}>;

// Input for one quote: context key, timeframe, the newest stored candle (if any), and the quote.
type AccumulateChartBidTickInput = {
  contextKey: string;
  timeframe: string;
  canonicalTail?: Candle | null;
  quote: ExactChartQuoteSnapshot;
};

/**
 * Result sent to the chart: the candle list, the forming candle, whether the accumulator was used,
 * and whether the list is only the accumulator (no stored candles yet).
 */
export type ChartLiveTickProjection = Readonly<{
  candles: Candle[];
  activeCandle: Candle | null;
  usedAccumulator: boolean;
  quoteOnlyBootstrap: boolean;
}>;

// Time used to order quotes: when the phone received it, else the server's tick time.
const getQuoteOrderMs = (quote: ExactChartQuoteSnapshot): number | null =>
  normalizeQuoteTickTimestampToMs(quote.receivedAt) ??
  normalizeQuoteTickTimestampToMs(quote.feedTickAt);

// Receive time from a steady clock that never jumps back (unlike the phone's wall clock). Null
// when the quote has none.
const getQuoteMonotonicOrderMs = (quote: ExactChartQuoteSnapshot): number | null =>
  typeof quote.receiptMonotonicAt === 'number' &&
  Number.isFinite(quote.receiptMonotonicAt) &&
  quote.receiptMonotonicAt > 0
    ? quote.receiptMonotonicAt
    : null;

// Time used to pick the candle slot of a quote.
const getQuoteCandleTimeMs = (quote: ExactChartQuoteSnapshot): number | null => {
  const receivedAtMs = normalizeQuoteTickTimestampToMs(quote.receivedAt);
  const feedTickAtMs = normalizeQuoteTickTimestampToMs(quote.feedTickAt);

  // Use the server's tick time when there is no receive time, or when both times are close (see
  // the limits above).
  if (
    feedTickAtMs !== null &&
    (receivedAtMs === null ||
      (receivedAtMs - feedTickAtMs <= FRESH_FEED_CLOCK_WINDOW_MS &&
        feedTickAtMs - receivedAtMs <= MAX_FEED_CLOCK_AHEAD_MS))
  ) {
    return feedTickAtMs;
  }

  // Otherwise use the receive time (or the tick time if that is all there is).
  return receivedAtMs ?? feedTickAtMs;
};

const mergeOptionalMaxVolume = (left?: number, right?: number): number | undefined => {
  const hasLeft = typeof left === 'number' && Number.isFinite(left);
  const hasRight = typeof right === 'number' && Number.isFinite(right);
  if (!hasLeft && !hasRight) return undefined;
  return Math.max(hasLeft ? left! : 0, hasRight ? right! : 0);
};

const isSameCandleValues = (left: Candle, right: Candle): boolean =>
  left.time === right.time &&
  left.open === right.open &&
  left.high === right.high &&
  left.low === right.low &&
  left.close === right.close &&
  left.volume === right.volume &&
  left.tickVolume === right.tickVolume &&
  left.realVolume === right.realVolume &&
  left.closed === right.closed;

// A new candle made from one live price tick: starts with volume=1, tickVolume=1, closed=false.
const makeTickCandle = (time: number, bid: number): Candle => ({
  time,
  open: bid,
  high: bid,
  low: bid,
  close: bid,
  volume: 1,
  tickVolume: 1,
  closed: false,
});

// Adds one live bid tick to a forming candle: updates high, low, close and increments
// volume & tickVolume by +1 (unless starting a fresh bucket which already starts at 1).
// Never lets a delayed server candle shrink the forming candle's volume.
const mergeBidIntoCandle = (
  base: Candle,
  bid: number,
  canonicalTail?: Candle | null,
  incrementVolume: boolean = true,
): Candle => {
  // The stored candle, only when it is for the same time slot.
  const sameBucketTail = canonicalTail?.time === base.time ? canonicalTail : null;
  if (sameBucketTail?.closed === true) {
    return sameBucketTail;
  }

  const delta = incrementVolume ? 1 : 0;
  const nextLocalVolume = (base.volume ?? 0) + delta;
  const baseTickVolume =
    typeof base.tickVolume === 'number' && Number.isFinite(base.tickVolume)
      ? base.tickVolume
      : (base.volume ?? 0);
  const nextLocalTickVolume = baseTickVolume + delta;
  const mergedVolume = Math.max(nextLocalVolume, sameBucketTail?.volume ?? 0);
  const mergedTickVolume = mergeOptionalMaxVolume(
    nextLocalTickVolume,
    sameBucketTail?.tickVolume,
  );
  const mergedRealVolume = mergeOptionalMaxVolume(
    base.realVolume,
    sameBucketTail?.realVolume,
  );

  return {
    time: base.time,

    // A history/candle frame can arrive after quote-only public traffic has
    // already opened this bucket locally. Once available, its canonical open
    // is authoritative; Bid still owns only the forming close.
    open: sameBucketTail?.open ?? base.open,
    high: Math.max(base.high, sameBucketTail?.high ?? base.high, bid),
    low: Math.min(base.low, sameBucketTail?.low ?? base.low, bid),
    close: bid,
    volume: mergedVolume,
    ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
    ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
    closed: false,
  };
};

/**
 * Synchronously projects one normalized backend Bid into the selected forming
 * candle. The context key already contains cache namespace/account, symbol,
 * and timeframe, so this path is independent of broker names and transports.
 */
export const accumulateChartBidTick = (
  previous: ChartLiveTickAccumulator | null | undefined,
  input: AccumulateChartBidTickInput,
): ChartLiveTickAccumulator | null => {
  // Clean the inputs: context key, timeframe name and un-widened feed Bid.
  // Forming candles must use un-widened `rawBid` when account spread shaping is active
  // so they align 1:1 with REST `/candles`, `/ws/feed` `candle` frames, and WebTerminal
  // without snapping back on every bar close or history refresh.
  const contextKey = input.contextKey.trim();
  const timeframe = normalizeTimeframe(input.timeframe);
  const bid =
    typeof input.quote.rawBid === 'number' &&
    Number.isFinite(input.quote.rawBid) &&
    input.quote.rawBid > 0
      ? input.quote.rawBid
      : input.quote.bid;

  // No context or no usable price: keep the old accumulator as it is.
  if (!contextKey || !Number.isFinite(bid) || bid <= 0) {
    return previous ?? null;
  }

  // Find the time slot (in seconds) the quote belongs to.
  const quoteTimeMs = getQuoteCandleTimeMs(input.quote);
  let bucketTime = quoteTimeMs === null ? null : getBucketStart(quoteTimeMs, timeframe);

  // The quote has no usable time: keep the old accumulator if it is for this context.
  if (quoteTimeMs === null || bucketTime === null) {
    return previous?.contextKey === contextKey ? previous : null;
  }

  // True when the old accumulator is for the same account, symbol and timeframe.
  const sameContext =
    previous?.contextKey === contextKey && previous.timeframe === timeframe;

  // Read the order times of the new quote.
  const quoteOrderMs = getQuoteOrderMs(input.quote);
  const quoteMonotonicOrderMs = getQuoteMonotonicOrderMs(input.quote);

  // Is the new quote older than the last one used? Use the steady clock when both quotes have it,
  // else the wall-clock order time. A quote without any order time counts as older.
  const bothHaveMonotonicOrder =
    previous?.quoteMonotonicOrderMs !== null &&
    previous?.quoteMonotonicOrderMs !== undefined &&
    quoteMonotonicOrderMs !== null;

  const isOlderQuote = sameContext && (
    bothHaveMonotonicOrder
      ? quoteMonotonicOrderMs < previous.quoteMonotonicOrderMs!
      : previous?.quoteOrderMs !== null &&
        previous?.quoteOrderMs !== undefined &&
        (quoteOrderMs === null || quoteOrderMs < previous.quoteOrderMs)
  );

  // Quotes can arrive out of order: never let an older price overwrite a newer one.
  if (isOlderQuote) {
    return previous;
  }

  // Exact duplicate quote replay (for example: retainLatestChartTradeDisplayQuote ->
  // paintCanonicalLiveTick -> LiveCandleStreamManager echo using the same retained
  // quote snapshot). Return the previous accumulator unchanged so volume/tickVolume
  // are never incremented 2x-3x for a single market tick. Two distinct ticks in the
  // same ms with a different bid (or different feed/monotonic timestamp) still apply.
  const isDuplicateQuote =
    sameContext &&
    previous !== null &&
    previous !== undefined &&
    previous.bid === bid &&
    (
      previous.quoteRef === input.quote ||
      ((bothHaveMonotonicOrder
        ? quoteMonotonicOrderMs === previous.quoteMonotonicOrderMs
        : previous.quoteMonotonicOrderMs === quoteMonotonicOrderMs &&
          quoteOrderMs !== null &&
          quoteOrderMs === previous.quoteOrderMs) &&
        (previous.quoteRef === undefined ||
          normalizeQuoteTickTimestampToMs(previous.quoteRef.feedTickAt) ===
            normalizeQuoteTickTimestampToMs(input.quote.feedTickAt)))
    );

  if (isDuplicateQuote && previous) {
    if (input.canonicalTail?.time === previous.candle.time) {
      const reconciled = mergeBidIntoCandle(
        previous.candle,
        bid,
        input.canonicalTail,
        false,
      );
      if (!isSameCandleValues(previous.candle, reconciled)) {
        return {
          ...previous,
          candle: reconciled,
        };
      }
    }
    return previous;
  }

  // Slot of the receive time, slot of the server tick time, and slot of the stored newest candle.
  const quoteTimeSec = Math.floor(quoteTimeMs / 1000);
  const timeframeSeconds = getTimeframeSeconds(timeframe);
  const receiptBucketTime = getBucketStart(input.quote.receivedAt, timeframe);
  const feedBucketTime =
    input.quote.feedTickAt !== null && input.quote.feedTickAt !== undefined
      ? getBucketStart(input.quote.feedTickAt, timeframe)
      : null;

  const canonicalTailBucketTime = input.canonicalTail
    ? getBucketStart(input.canonicalTail.time, timeframe)
    : null;

  // The stored newest candle is in the same slot, OR is an unclosed broker-aligned bar
  // (e.g. Sunday-open W1, UTC+2/UTC+3 D1/H4/MN) whose active span contains this tick:
  // keep updating that exact bar instead of spawning a bogus synthetic UTC bar.
  if (input.canonicalTail) {
    if (
      canonicalTailBucketTime !== null &&
      canonicalTailBucketTime === bucketTime &&
      input.canonicalTail.time >= bucketTime
    ) {
      bucketTime = input.canonicalTail.time;
    } else if (
      input.canonicalTail.closed !== true &&
      quoteTimeSec >= input.canonicalTail.time &&
      quoteTimeSec < resolveAlignedCandleEndTime(input.canonicalTail.time, timeframe)
    ) {
      bucketTime = input.canonicalTail.time;
    }
  }

  // The newest slot already known: from the stored candles, or from the accumulator.
  const currentKnownBucket =
    input.canonicalTail?.time ??
    (previous?.contextKey === contextKey ? previous.candle.time : null);

  // Maximum clock/timezone lead allowed when a broker's active higher-timeframe bar
  // (M5..MN) opens ahead of strict UTC (e.g. UTC+2/UTC+3 midnight on D1/H4/W1/MN).
  const maxAheadAllowanceSeconds = Math.max(
    60,
    Math.min(timeframeSeconds, MAX_BROKER_CLOCK_OFFSET_SECONDS),
  );

  // The known slot is newer than the quote's slot, but the quote clearly belongs to it (one of its
  // times is in that slot, it is at most 60 seconds behind, or the unclosed canonical bar is ahead
  // within the broker timezone/timeframe window): put the quote in the known slot.
  if (
    currentKnownBucket !== null &&
    currentKnownBucket > bucketTime &&
    (receiptBucketTime === currentKnownBucket ||
      feedBucketTime === currentKnownBucket ||
      currentKnownBucket - bucketTime <= 60 ||
      (input.canonicalTail?.closed !== true &&
        currentKnownBucket - quoteTimeSec <= maxAheadAllowanceSeconds))
  ) {
    // Near rollover (or when device wall-clock / UTC trails the broker server clock
    // that opened the canonical bucket), keep accepting newer Bids into the
    // already-open current bucket instead of freezing the live price marker
    // and OHLC header until the trailing clock crosses the boundary.
    bucketTime = currentKnownBucket;
  }

  // The quote is for an older slot than the accumulator: ignore it.
  if (sameContext && previous && bucketTime < previous.candle.time) {
    return previous;
  }

  // The stored candles already moved past this slot: ignore the quote.
  if (input.canonicalTail && input.canonicalTail.time > bucketTime) {
    return sameContext ? previous ?? null : null;
  }

  // Pick the candle to add the price to: the accumulator's candle (same slot), the stored newest
  // candle (same slot), or a new candle started from this price.
  let base: Candle;
  let isNewBucketCandle = false;
  if (sameContext && previous?.candle.time === bucketTime) {
    base = previous.candle;
  } else if (input.canonicalTail?.time === bucketTime) {
    base = input.canonicalTail;
  } else {
    base = makeTickCandle(bucketTime, bid);
    isNewBucketCandle = true;
  }

  // The new accumulator with the price merged in.
  return {
    contextKey,
    timeframe,
    quoteOrderMs,
    quoteMonotonicOrderMs,
    quoteRef: input.quote,
    candle: mergeBidIntoCandle(base, bid, input.canonicalTail, !isNewBucketCandle),
    bid,
  };
};

/** Build the exact series sent to the WebView without mutating canonical data. */
export const projectChartLiveTickCandles = (
  canonicalCandles: readonly Candle[],
  accumulator: ChartLiveTickAccumulator | null | undefined,
  contextKey: string,
): ChartLiveTickProjection => {
  // No accumulator for this context: send the stored candles as they are.
  if (!accumulator || accumulator.contextKey !== contextKey) {
    const candles = canonicalCandles as Candle[];

    return {
      candles,
      activeCandle: candles[candles.length - 1] ?? null,
      usedAccumulator: false,
      quoteOnlyBootstrap: false,
    };
  }

  const accumulated = accumulator.candle;

  // No stored candles yet: show only the forming candle built from live prices.
  if (canonicalCandles.length === 0) {
    return {
      candles: [accumulated],
      activeCandle: accumulated,
      usedAccumulator: true,
      quoteOnlyBootstrap: true,
    };
  }

  // The newest stored candle.
  const tail = canonicalCandles[canonicalCandles.length - 1];

  // The stored candles are already ahead of the accumulator: use them alone.
  if (tail.time > accumulated.time) {
    const candles = canonicalCandles as Candle[];
    return { candles, activeCandle: tail, usedAccumulator: false, quoteOnlyBootstrap: false };
  }

  // A new slot started that the store does not have yet: mark the prior candle closed
  // and append the newly forming candle at the end.
  if (tail.time < accumulated.time) {
    const closedTail: Candle = tail.closed === true ? tail : { ...tail, closed: true };
    const candles = [...canonicalCandles.slice(0, -1), closedTail, accumulated];
    return { candles, activeCandle: accumulated, usedAccumulator: true, quoteOnlyBootstrap: false };
  }

  // If the canonical server candle is already finalized (`closed: true`), trust its final values.
  if (tail.closed === true) {
    const candles = canonicalCandles as Candle[];
    return { candles, activeCandle: tail, usedAccumulator: false, quoteOnlyBootstrap: false };
  }

  // Same forming slot: replace the newest stored candle with a merge of both. Keep the
  // stored open, expand high/low, set close to latest bid, and keep Math.max for volume fields.
  const mergedTickVolume = mergeOptionalMaxVolume(accumulated.tickVolume, tail.tickVolume);
  const mergedRealVolume = mergeOptionalMaxVolume(accumulated.realVolume, tail.realVolume);
  const merged: Candle = {
    time: accumulated.time,
    open: tail.open,
    high: Math.max(accumulated.high, tail.high, accumulator.bid),
    low: Math.min(accumulated.low, tail.low, accumulator.bid),
    close: accumulator.bid,
    volume: Math.max(accumulated.volume ?? 0, tail.volume ?? 0),
    ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
    ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
    closed: false,
  };

  const candles = [...canonicalCandles.slice(0, -1), merged];

  return { candles, activeCandle: merged, usedAccumulator: true, quoteOnlyBootstrap: false };
};
