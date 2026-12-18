// =============================================================================
// FILE: liveQuoteSnapshot.ts
//
// What this file does:
// Defines the "live quote snapshot": the newest known price data for one symbol (EURUSD, XAUUSD,
// ...), and the rules for building it and updating it when a new tick arrives.
//
// Trading words: bid = the price you can sell at, ask = the price you can buy at, spread = the gap
// between them (in points), tick = one price update from the server, digits = how many decimals
// the price shows.
//
// Main pieces, in order:
// - The snapshot type and the "stale after" time.
// - Small checks: when was the quote last updated, is it fresh, does it have a price to show.
// - buildInitialLiveQuoteSnapshot: makes the first snapshot from a quote already saved in app
//   state.
// - applyLiveQuoteTickToSnapshot: merges one incoming tick into the previous snapshot.
//
// Used by: useLiveQuotes.ts (the in-memory price store) and the screens that check freshness. This
// file only does calculations; it stores nothing.
// =============================================================================

// Imports: time and symbol cleaning helpers, the quote and tick types, and helpers for price
// change, spread, digits and volume.
import { normalizeQuoteTickTimestampToMs } from '../../api/ws/quoteTimestamp';
import type { QuoteTickEvent } from '../../api/ws/quoteTickNormalizer';
import { normalizeSymbol } from '../../domain/symbols';
import type { QuoteItem } from '../../domain/tradingModels';
import { hasQuotePriceChange } from '../../utils/quotePriceChange';
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from '../../utils/quoteSpread';
import { resolveBackendQuoteVolume } from '../../utils/quoteVolume';
import {
  isQuoteStatusExecutable,
  MARKET_QUOTE_FUTURE_SKEW_MS,
  MARKET_QUOTE_STALE_AFTER_MS,
} from '../../market/quotePolicy';

// A price with no update for this long (the app-wide market rule, 15 seconds) counts as stale (too
// old to trust).
export const LIVE_QUOTE_STALE_MS = MARKET_QUOTE_STALE_AFTER_MS;
export const LIVE_QUOTE_FUTURE_SKEW_MS = MARKET_QUOTE_FUTURE_SKEW_MS;
export { isQuoteStatusExecutable };

/**
 * The newest price data for one symbol. All normal quote fields are optional, plus:
 * - symbol: the cleaned symbol name (always present).
 * - dailyOpen / previousClose: the day's opening price and yesterday's closing price, when the
 *   server sends them.
 * - updateSeq: a number that grows with every accepted update, so a newer snapshot can be told
 *   apart.
 */
export type LiveQuoteSnapshot = Partial<QuoteItem> & {
  symbol: string;
  dailyOpen?: number;
  previousClose?: number;
  bidHigh?: number;
  bidLow?: number;
  askHigh?: number;
  askLow?: number;
  high24h?: number;
  low24h?: number;
  dailyChange?: number;
  bidVolume?: number;
  askVolume?: number;
  updateSeq?: number;

  // A last-known volume that is only shown on screen until the real one arrives.
  // Last-known backend volume restored from disk on cold open. Display-only
  // fallback shown until the live REST volume lands; deliberately kept separate
  // from volume/volumeSource so it never feeds the refetch logic.
  cachedVolume?: number;
  /** True when the broker returned explicit null/dead quotes (e.g. bid: null, ask: null while tradeMode="full"). */
  quoteUnavailable?: boolean;
  quoteUnavailableReason?: string;
};

const MS_PER_UTC_DAY = 86_400_000;

const getUtcQuoteDay = (timestamp: unknown): number | null => {
  const ms = normalizeQuoteTickTimestampToMs(timestamp);
  return typeof ms === 'number' && Number.isFinite(ms) && ms > 0
    ? Math.floor(ms / MS_PER_UTC_DAY)
    : null;
};

const toPositiveFinite = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);
  return parsed !== undefined && parsed > 0 ? parsed : undefined;
};

const toNonNegativeFinite = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);
  return parsed !== undefined && parsed >= 0 ? parsed : undefined;
};

const maxPositive = (
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
): number | undefined => {
  let best = toPositiveFinite(a);
  if (b !== undefined) {
    const nb = toPositiveFinite(b);
    if (nb !== undefined && (best === undefined || nb > best)) {
      best = nb;
    }
  }
  if (c !== undefined) {
    const nc = toPositiveFinite(c);
    if (nc !== undefined && (best === undefined || nc > best)) {
      best = nc;
    }
  }
  if (d !== undefined) {
    const nd = toPositiveFinite(d);
    if (nd !== undefined && (best === undefined || nd > best)) {
      best = nd;
    }
  }
  return best;
};

const minPositive = (
  a?: unknown,
  b?: unknown,
  c?: unknown,
  d?: unknown,
): number | undefined => {
  let best = toPositiveFinite(a);
  if (b !== undefined) {
    const nb = toPositiveFinite(b);
    if (nb !== undefined && (best === undefined || nb < best)) {
      best = nb;
    }
  }
  if (c !== undefined) {
    const nc = toPositiveFinite(c);
    if (nc !== undefined && (best === undefined || nc < best)) {
      best = nc;
    }
  }
  if (d !== undefined) {
    const nd = toPositiveFinite(d);
    if (nd !== undefined && (best === undefined || nd < best)) {
      best = nd;
    }
  }
  return best;
};

// Turns a value into a real number, or undefined. Accepts numbers and number text ("1.0845").
// Rejects empty text, NaN and Infinity.
const toFiniteNumber = (value: unknown): number | undefined => {
  // Already a normal number: use it.
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  // Non-empty text: try to read it as a number.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  // Anything else (null, objects, empty text) is not a number.
  return undefined;
};

/**
 * Returns the time (milliseconds) the quote was last updated, used to judge how fresh it is.
 * Prefers the time the app received it; if that is missing, uses the market's tick time. Returns
 * undefined when neither is known.
 */
export const getQuoteFreshnessAnchor = (
  quote: Partial<QuoteItem> | undefined,
): number | undefined => {
  // The time this phone received the last update.
  const lastReceivedAt = toFiniteNumber(quote?.lastReceivedAt);
  if (lastReceivedAt !== undefined) {
    return lastReceivedAt;
  }

  // Fallback: the time of the last tick.
  return toFiniteNumber(quote?.lastTickAt);
};

/**
 * True when the quote has both a bid and an ask and was updated within the stale time (15
 * seconds).
 */
export const hasFreshLiveQuote = (
  quote: Partial<QuoteItem> | undefined,
  now = Date.now(),
): boolean => {
  // When the quote was last updated.
  const freshnessAnchor = getQuoteFreshnessAnchor(quote);

  // Fresh only when all are true: a quote exists, it has a bid and an ask, its update time is
  // known, and that time is not older than the stale limit.
  return (
    !!quote &&
    toFiniteNumber(quote.bid) !== undefined &&
    toFiniteNumber(quote.ask) !== undefined &&
    freshnessAnchor !== undefined &&
    now - freshnessAnchor <= LIVE_QUOTE_STALE_MS
  );
};

/**
 * True when the quote has both a bid and an ask number, no matter how old. Used to decide whether
 * a price can be shown at all.
 */
export const hasDisplayableLiveQuotePrice = (
  quote: Partial<QuoteItem> | undefined,
): boolean =>
  !!quote &&
  quote.quoteUnavailable !== true &&
  toFiniteNumber(quote.bid) !== undefined &&
  toFiniteNumber(quote.ask) !== undefined;

/**
 * Records an explicit dead/null quote response from the broker (e.g. `USOIL` returning
 * `bid: null, ask: null` while `enabled: true, tradeMode: "full"`), so UI surfaces can
 * distinguish "broker has no live feed for this symbol" from generic loading/missing state
 * without overwriting any already-valid live price.
 */
export const buildUnavailableQuoteSnapshot = (
  rawSymbol: string,
  reason: string,
  previous: LiveQuoteSnapshot | undefined,
  updateSeq: number,
  now = Date.now(),
): LiveQuoteSnapshot | undefined => {
  const symbol = normalizeSymbol(rawSymbol);
  if (!symbol) return previous;
  if (hasDisplayableLiveQuotePrice(previous)) {
    return previous;
  }

  return {
    ...(previous ?? {}),
    symbol,
    bid: undefined,
    ask: undefined,
    transport: 'rest_snapshot',
    tradable: false,
    stale: true,
    degraded: true,
    quoteUnavailable: true,
    quoteUnavailableReason: reason,
    lastReceivedAt: now,
    updateSeq,
  };
};

/**
 * Builds the first snapshot for a symbol from a quote that is already saved in the app's trading
 * state. Returns undefined when the symbol is empty or there is no saved quote.
 */
export const buildInitialLiveQuoteSnapshot = (
  rawSymbol: string,
  liveQuote?: Partial<QuoteItem>,
): LiveQuoteSnapshot | undefined => {
  // Clean the symbol name (upper case, no spaces or "/").
  const symbol = normalizeSymbol(rawSymbol);

  // Empty symbol: nothing to build.
  if (!symbol) {
    return undefined;
  }

  // No saved quote for this symbol yet: nothing to build.
  if (!liveQuote) {
    return undefined;
  }

  // Start from the saved quote, with the cleaned symbol name.
  const merged = {
    ...liveQuote,
    symbol,
  };

  // Work out how many decimals to show.
  // Spread is a display calculation from bid/ask; volume is backend-owned.
  // This avoids trusting stale spread fields or mock volume after live ticks.
  const digits = resolveQuoteDisplayDigits(symbol, merged.bid, merged.digits, merged.point);

  // Recalculate the spread from bid and ask, instead of trusting an old saved spread value.
  const spread = calculateQuoteSpreadPoints(merged.bid, merged.ask, digits);

  // Keep the volume only if it is a real value from the server.
  const volume = resolveBackendQuoteVolume({ incoming: liveQuote?.volume, previous: liveQuote });
  const tickVolume = resolveBackendQuoteVolume({
    incoming: liveQuote?.tickVolume,
    previous: liveQuote?.volumeSource === 'backend' ? { volume: liveQuote.tickVolume, volumeSource: 'backend' } : undefined,
  });
  const realVolume = resolveBackendQuoteVolume({
    incoming: liveQuote?.realVolume,
    previous: liveQuote?.volumeSource === 'backend' ? { volume: liveQuote.realVolume, volumeSource: 'backend' } : undefined,
  });

  // The finished snapshot. The volume source is marked "backend" only when a volume is present,
  // and the spread is only set when it could be calculated.
  return {
    ...merged,
    digits,
    volume,
    ...(tickVolume === undefined ? {} : { tickVolume }),
    ...(realVolume === undefined ? {} : { realVolume }),
    volumeSource: volume === undefined ? undefined : 'backend',
    ...(spread === undefined ? {} : { spread }),
  };
};

/**
 * Merges one incoming tick into the previous snapshot and returns the new snapshot. If the tick is
 * not usable (wrong symbol, missing price, or ask lower than bid), the previous snapshot is
 * returned unchanged, so a bad tick never replaces a good price. Fields the tick does not carry
 * (high, low, open, ...) keep their previous values.
 */
export const applyLiveQuoteTickToSnapshot = (
  rawSymbol: string,
  previous: LiveQuoteSnapshot | undefined,
  tick: QuoteTickEvent,
  updateSeq: number,
  now = Date.now(),
): LiveQuoteSnapshot | undefined => {
  // The symbol this snapshot is for, and the symbol the tick says it is for.
  const requestedSymbol = normalizeSymbol(rawSymbol);
  const tickSymbol = normalizeSymbol(tick.symbol);

  // Use the requested symbol, or the tick's own symbol if none was given.
  const symbol = requestedSymbol || tickSymbol;

  // No symbol at all, or the tick belongs to a different symbol: ignore the tick.
  if (!symbol || (tickSymbol && tickSymbol !== symbol)) {
    return previous;
  }

  // Read the new sell and buy prices.
  const bid = toFiniteNumber(tick.bid);
  const ask = toFiniteNumber(tick.ask);

  // A price is missing, or the buy price is below the sell price (impossible in a real market):
  // ignore the tick.
  if (bid === undefined || ask === undefined || ask < bid) {
    return previous;
  }

  // The snapshot the tick is merged into (may be undefined for the first tick).
  const base = previous;

  // When the phone received the tick, in milliseconds (or "now" if unknown).
  const receivedAt = normalizeQuoteTickTimestampToMs(tick.receivedAt) ?? now;

  // The market's own time for the tick, if the feed sent one.
  const feedTickAt = normalizeQuoteTickTimestampToMs(tick.feedTickAt);

  // The tick's time: the market time when known, otherwise the receive time.
  const lastTickAt = feedTickAt ?? receivedAt;

  // How many decimals to show. Uses the tick's value, or the previous one when the tick has none.
  const digits = resolveQuoteDisplayDigits(
    symbol,
    bid,
    tick.digits ?? base?.digits,
    tick.point ?? base?.point,
  );

  // Did the sell price and buy price change? Used to remember the previous prices for the up/down
  // color.
  const bidChanged = base?.bid !== bid;
  const askChanged = base?.ask !== ask;

  // Did the price change at all compared with the last snapshot?
  const priceChanged = hasQuotePriceChange(base, tick);

  // Determine whether the prior snapshot and incoming tick belong to the same UTC quote day.
  const prevUtcDay = getUtcQuoteDay(base?.feedTickAt ?? base?.lastTickAt ?? base?.lastReceivedAt);
  const tickUtcDay = getUtcQuoteDay(feedTickAt ?? lastTickAt ?? receivedAt);
  const sameUtcDay = prevUtcDay !== null && tickUtcDay !== null && prevUtcDay === tickUtcDay;
  const isUtcDayRollover = prevUtcDay !== null && tickUtcDay !== null && prevUtcDay !== tickUtcDay;

  // Yesterday's close and today's open: preserve across sparse WS ticks within the same UTC quote day.
  const previousClose = toPositiveFinite(tick.previousClose)
    ?? (sameUtcDay ? toPositiveFinite(base?.previousClose) : undefined);
  const dailyOpen = toFiniteNumber(tick.dailyOpen)
    ?? (sameUtcDay ? toFiniteNumber(base?.dailyOpen) : undefined);

  // The open price: the day's open, else the tick's open, else the previous value (reset on UTC day rollover).
  const open = dailyOpen
    ?? toFiniteNumber(tick.open)
    ?? (!isUtcDayRollover ? toFiniteNumber(base?.open) : undefined);

  // Monotonically widen session highs/lows within the UTC quote day, resetting on UTC day rollover.
  const bidHigh = maxPositive(sameUtcDay ? base?.bidHigh : undefined, tick.bidHigh, bid);
  const bidLow = minPositive(sameUtcDay ? base?.bidLow : undefined, tick.bidLow, bid);
  const askHigh = maxPositive(sameUtcDay ? base?.askHigh : undefined, tick.askHigh, ask);
  const askLow = minPositive(sameUtcDay ? base?.askLow : undefined, tick.askLow, ask);
  const high = maxPositive(!isUtcDayRollover ? base?.high : undefined, tick.high, tick.bidHigh, bid);
  const low = minPositive(!isUtcDayRollover ? base?.low : undefined, tick.low, tick.bidLow, bid);
  const high24h = maxPositive(sameUtcDay ? base?.high24h : undefined, tick.high24h);
  const low24h = minPositive(sameUtcDay ? base?.low24h : undefined, tick.low24h);

  // Daily change is backend-owned; preserve prior value only across sparse ticks on the same UTC quote day
  // when the tick omits changePct (never when invalid NaN/Infinity is explicitly passed, or across untimestamped base).
  const incomingChangePct = toFiniteNumber(tick.changePct);
  const hasInvalidExplicitChangePct = tick.changePct !== undefined && incomingChangePct === undefined;
  const changePct = incomingChangePct !== undefined
    ? incomingChangePct
    : (sameUtcDay && !hasInvalidExplicitChangePct ? toFiniteNumber(base?.changePct) : undefined);

  const incomingDailyChange = toFiniteNumber(tick.dailyChange);
  const hasInvalidExplicitDailyChange = tick.dailyChange !== undefined && incomingDailyChange === undefined;
  const dailyChange = incomingDailyChange !== undefined
    ? incomingDailyChange
    : (sameUtcDay && !hasInvalidExplicitDailyChange ? toFiniteNumber(base?.dailyChange) : undefined);

  const bidVolume = toNonNegativeFinite(tick.bidVolume)
    ?? (sameUtcDay ? toNonNegativeFinite(base?.bidVolume) : undefined);
  const askVolume = toNonNegativeFinite(tick.askVolume)
    ?? (sameUtcDay ? toNonNegativeFinite(base?.askVolume) : undefined);

  // Volume: the tick's value if it has one, else the previous server value.
  // Live tick volume is optional. If the feed omits it, keep only a previous
  // backend-sourced value; never replace it with built-in quote defaults.
  const volume = resolveBackendQuoteVolume({ incoming: tick.volume, previous: base });
  const tickVolume = resolveBackendQuoteVolume({
    incoming: tick.tickVolume,
    previous: base?.volumeSource === 'backend' ? { volume: base.tickVolume, volumeSource: 'backend' } : undefined,
  });
  const realVolume = resolveBackendQuoteVolume({
    incoming: tick.realVolume,
    previous: base?.volumeSource === 'backend' ? { volume: base.realVolume, volumeSource: 'backend' } : undefined,
  });

  // Spread in points, calculated from the new bid and ask (falls back to the previous spread, then
  // 0).
  const spread = calculateQuoteSpreadPoints(bid, ask, digits) ?? base?.spread ?? 0;

  // Build the new snapshot in a single allocation (no intermediate spread objects).
  const next: LiveQuoteSnapshot = base ? { ...base, symbol } : { symbol };
  if (isUtcDayRollover) {
    delete next.changePct;
    delete next.dailyChange;
    delete next.previousClose;
    delete next.dailyOpen;
    delete next.open;
    delete next.high;
    delete next.low;
    delete next.bidHigh;
    delete next.bidLow;
    delete next.askHigh;
    delete next.askLow;
    delete next.high24h;
    delete next.low24h;
    delete next.bidVolume;
    delete next.askVolume;
  }

  next.symbol = symbol;
  next.bid = bid;
  next.ask = ask;
  if (tick.rawBid !== undefined) {
    next.rawBid = tick.rawBid;
  } else {
    delete next.rawBid;
  }
  if (tick.rawAsk !== undefined) {
    next.rawAsk = tick.rawAsk;
  } else {
    delete next.rawAsk;
  }
  if (tick.spreadMarkup !== undefined) {
    next.spreadMarkup = tick.spreadMarkup;
  } else {
    delete next.spreadMarkup;
  }

  // When a price changed, keep the old price as "previous", so the row can color the change up
  // (green) or down (red). Otherwise keep the older "previous" value.
  next.prevBid = bidChanged ? base?.bid : base?.prevBid;
  next.prevAsk = askChanged ? base?.ask : base?.prevAsk;
  next.digits = digits;
  next.spread = spread;
  next.high = high;
  next.low = low;
  if (bidHigh !== undefined) next.bidHigh = bidHigh;
  if (bidLow !== undefined) next.bidLow = bidLow;
  if (askHigh !== undefined) next.askHigh = askHigh;
  if (askLow !== undefined) next.askLow = askLow;
  if (high24h !== undefined) next.high24h = high24h;
  if (low24h !== undefined) next.low24h = low24h;
  next.open = open;

  // The last traded price, else the previous one.
  next.close = toFiniteNumber(tick.last) ?? base?.close;
  next.volume = volume;
  if (tickVolume !== undefined) next.tickVolume = tickVolume;
  if (realVolume !== undefined) next.realVolume = realVolume;
  if (bidVolume !== undefined) next.bidVolume = bidVolume;
  if (askVolume !== undefined) next.askVolume = askVolume;

  // Mark the volume as server data only when there is a volume.
  next.volumeSource = volume === undefined ? undefined : 'backend';

  // Daily change is backend-owned; missing data must not become a derived percentage.
  next.changePct = changePct;
  if (dailyChange !== undefined) next.dailyChange = dailyChange;

  // Times: the market tick time (or the previous one), the tick time, and the receive time.
  next.feedTickAt = feedTickAt ?? base?.feedTickAt;
  next.lastTickAt = lastTickAt;
  next.lastReceivedAt = receivedAt;

  // The time the price last really moved. It stays the same when a tick repeats the same price.
  next.lastPriceChangedAt = priceChanged ? receivedAt : base?.lastPriceChangedAt;
  next.previousClose = previousClose;
  next.dailyOpen = dailyOpen;

  // Where the price came from and which server is in charge of it, kept from before when
  // missing.
  next.source = tick.source ?? base?.source;
  next.authority = tick.authority ?? base?.authority;

  // Status flags from this tick: how it arrived (websocket or REST), stale, tradable, market
  // state (for example open or closed), source mismatch / revision / stale reason, degraded
  // (lower quality) and why. They are not carried over, so they always describe the newest tick.
  next.transport = tick.transport;
  next.stale = tick.stale;
  next.tradable = tick.tradable;
  next.sourceMismatch = tick.sourceMismatch;
  next.sourceRevision = tick.sourceRevision;
  next.staleReason = tick.staleReason;
  next.marketState = tick.marketState;
  next.degraded = tick.degraded;
  next.degradationReason = tick.degradationReason;
  delete next.quoteUnavailable;
  delete next.quoteUnavailableReason;

  // Identity and age information sent with the tick.
  next.sequence = tick.sequence;
  next.tickId = tick.tickId;
  next.ageMs = tick.ageMs;
  next.ageSec = tick.ageSec;

  // The new update number from the store.
  next.updateSeq = updateSeq;

  return next;
};
