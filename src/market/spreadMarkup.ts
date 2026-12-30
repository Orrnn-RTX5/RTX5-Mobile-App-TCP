// ============================================================================
// FILE: src/market/spreadMarkup.ts
// PURPOSE: Exact float64 port of broker-backend-v2-tcp-new (v1.35.38) MT5
//          two-layer visible spread shaping:
//            Layer 1 — Instrument base shaping (`ram_symbol_reload_tcp.go:
//              shapeInstrumentBaseQuoteParams`): `fixed_spread_points` (S),
//              `spread_balance_points` (SB), `symbol_spread_diff_points` (SymD),
//              and `symbol_spread_diff_balance_points` (SymB, applied only when
//              SymD != 0 per EXE-005), rounded to instrument `digits`.
//            Layer 2 — Account-group shaping (`spread_markup.go:
//              widenQuoteForSpreadTermsUnits`): `spread_markup` (m, in tick_size
//              units), `spread_diff_points` (D, in point units), and
//              `spread_diff_balance_points` (B, in point units), rounded to
//              instrument `digits` with positive-price guards.
//
//          Quote feeds stay raw on the wire. Widened quotes keep `rawBid`,
//          `rawAsk`, and `spreadMarkup` so re-application on live `catalogue`
//          spread updates is 100% idempotent and chart candles stay on raw Bid.
// ============================================================================

export interface SpreadMarkupEntry {
  /** Total visible legacy markup m in instrument points (ticks), >= 0. */
  points: number;
  /** Price value of one tick (`tick_size`). */
  tickSize: number;
  /** Price digits used to round shaped prices. */
  digits: number;
  /** MT5 IMTConSymbol::Spread (S) in points; 0 = floating spread. */
  fixedSpreadPoints?: number;
  /** MT5 IMTConSymbol::SpreadBalance (SB) in points, signed. */
  spreadBalancePoints?: number;
  /** Instrument-level MT5 SpreadDiff (SymD) in points, signed. */
  symbolSpreadDiffPoints?: number;
  /** Instrument-level MT5 SpreadDiffBalance (SymB) in points, signed. */
  symbolSpreadDiffBalancePoints?: number;
  /** Account-group MT5 IMTConGroupSymbol::SpreadDiff (D) in points, signed. */
  spreadDiffPoints?: number;
  /** Account-group MT5 IMTConGroupSymbol::SpreadDiffBalance (B) in points, signed. */
  spreadDiffBalancePoints?: number;
  // Non-enumerable hot-path precomputations attached by prepareEntry:
  pointSize?: number;
  hasSymbolShaping?: boolean;
  groupBidDelta?: number;
  groupAskDelta?: number;
}

export type SpreadMarkupMap = ReadonlyMap<string, SpreadMarkupEntry>;

export const EMPTY_SPREAD_MARKUP_MAP: SpreadMarkupMap = new Map();

export interface SpreadMarkupQuoteTag {
  rawBid?: number;
  rawAsk?: number;
  spreadMarkup?: number;
}

export interface SpreadMarkupInstrument {
  symbol: string;
  spreadMarkup?: number;
  tickSize?: number;
  digits?: number;
  fixedSpreadPoints?: number;
  spreadBalancePoints?: number;
  symbolSpreadDiffPoints?: number;
  symbolSpreadDiffBalancePoints?: number;
  spreadDiffPoints?: number;
  spreadDiffBalancePoints?: number;
}

type QuoteLike = {
  bid?: unknown;
  ask?: unknown;
} & SpreadMarkupQuoteTag;

const MAX_DIGITS = 18;
const LEGACY_MAX_DIGITS = 10;
const MAX_POINTS = 2147483647;

const POW10: readonly number[] = [
  1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9,
  1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18,
];

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

export const normalizeSpreadMarkupSymbol = (symbol: unknown): string =>
  typeof symbol === 'string' ? symbol.trim().replace(/\//g, '').toUpperCase() : '';

export const readSpreadMarkupPoints = (raw: unknown): number | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  for (const key of ['spread_markup', 'spreadMarkup']) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const value = record[key];
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return Math.max(0, Math.round(parsed));
  }
  return undefined;
};

const readSpreadPointsValue = (raw: unknown, keys: readonly string[]): number | undefined => {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, unknown>;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const value = record[key];
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }
  return undefined;
};

const clampPoints = (value: number, min: number): number => Math.min(MAX_POINTS, Math.max(min, value));

export const readSignedSpreadPoints = (raw: unknown, keys: readonly string[]): number | undefined => {
  const value = readSpreadPointsValue(raw, keys);
  return value === undefined ? undefined : clampPoints(value, -MAX_POINTS);
};

export const readNonNegativeSpreadPoints = (raw: unknown, keys: readonly string[]): number | undefined => {
  const value = readSpreadPointsValue(raw, keys);
  return value === undefined ? undefined : clampPoints(value, 0);
};

const countDecimals = (value: number): number => {
  if (!Number.isFinite(value) || value <= 0) return 0;
  for (let digits = 0; digits <= LEGACY_MAX_DIGITS; digits += 1) {
    const scaled = value * 10 ** digits;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-9 * Math.max(1, scaled)) return digits;
  }
  return LEGACY_MAX_DIGITS;
};

const normalizeDigits = (digits: unknown): number | undefined => {
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return Math.min(MAX_DIGITS, Math.floor(parsed));
};

/** Exact Go `math.Round` semantics: nearest integer, halves away from zero. */
const goRound = (value: number): number => {
  const whole = Math.trunc(value);
  const fraction = value - whole;
  if (fraction >= 0.5) return whole + 1;
  if (fraction <= -0.5) return whole - 1;
  return whole === 0 ? 0 : whole;
};

/** Mirrors broker `roundPrice(value, digits)` literally in float64. */
export const roundPriceToDigits = (value: number, digits: number): number => {
  if (!Number.isFinite(value)) return value;
  const pow = POW10[Math.min(MAX_DIGITS, Math.max(0, Math.floor(digits)))];
  const rounded = goRound(value * pow) / pow;
  return rounded === 0 ? 0 : rounded;
};

const keptRaw = (raw: number, digits: number): number => {
  const rounded = roundPriceToDigits(raw, digits);
  return rounded > 0 ? rounded : raw;
};

export const getSpreadMarkupAskPoints = (points: number): number => (points > 0 ? Math.floor(points / 2) : 0);

export const getSpreadMarkupBidPoints = (points: number): number => (
  points > 0 ? points - Math.floor(points / 2) : 0
);

/** Mirrors Go `sdkSpreadDiffPoints` (`spread_markup.go:114-122`). */
const sdkBidPoints = (diff: number, balance: number): number => {
  const bidPoints = diff - Math.trunc(diff / 2);
  return diff < 0 ? bidPoints + balance : bidPoints - balance;
};

export const computeSdkSpreadDiffPoints = (
  diff: number,
  balance: number,
): { bidPoints: number; askPoints: number } => {
  const bidPoints = sdkBidPoints(diff, balance);
  return { bidPoints, askPoints: diff - bidPoints };
};

const applySpreadPriceDeltas = (
  bid: number,
  ask: number,
  bidDelta: number,
  askDelta: number,
): [number, number] => {
  let outBid = bid - bidDelta;
  const outAsk = ask + askDelta;
  if (!Number.isFinite(outBid) || !Number.isFinite(outAsk)) {
    return [bid, ask];
  }
  if (!(outBid > 0)) {
    outBid = bid;
  }
  if (!(outAsk > 0) || outBid > outAsk) {
    return [bid, ask];
  }
  return [outBid, outAsk];
};

const widenQuoteForSpread = (
  bid: number,
  ask: number,
  point: number,
  total: number,
  balance: number,
): [number, number] => {
  if (!(point > 0) || !Number.isFinite(point) || !Number.isFinite(total) || !Number.isFinite(balance)) {
    return [bid, ask];
  }
  if (total === 0 && balance === 0) {
    return [bid, ask];
  }
  const { bidPoints, askPoints } = computeSdkSpreadDiffPoints(total, balance);
  return applySpreadPriceDeltas(bid, ask, bidPoints * point, askPoints * point);
};

const groupSideDelta = (
  side: 'bid' | 'ask',
  points: number,
  tickSize: number,
  pointSize: number,
  diff: number,
  diffBalance: number,
): number => {
  if (diff >= 0 && tickSize === pointSize) {
    const total = points + diff;
    const askPoints = Math.floor(total / 2) + diffBalance;
    return (side === 'ask' ? askPoints : total - askPoints) * pointSize;
  }
  const sdkBid = sdkBidPoints(diff, diffBalance);
  const legacyPoints = side === 'ask' ? getSpreadMarkupAskPoints(points) : getSpreadMarkupBidPoints(points);
  const sdkPoints = side === 'ask' ? diff - sdkBid : sdkBid;
  const legacyDelta = tickSize > 0 && Number.isFinite(tickSize) ? legacyPoints * tickSize : 0;
  return legacyDelta + sdkPoints * pointSize;
};

const PREPARED: unique symbol = Symbol('spreadMarkup.prepared');

type PreparedEntry = SpreadMarkupEntry & {
  fixedSpreadPoints: number;
  spreadBalancePoints: number;
  symbolSpreadDiffPoints: number;
  symbolSpreadDiffBalancePoints: number;
  spreadDiffPoints: number;
  spreadDiffBalancePoints: number;
  pointSize: number;
  hasSymbolShaping: boolean;
  groupBidDelta: number;
  groupAskDelta: number;
  readonly [PREPARED]: true;
};

type MarkedEntry = SpreadMarkupEntry & { readonly [PREPARED]?: true };

interface SpreadTerms {
  points: number;
  tickSize: number;
  digits: number;
  fixedSpreadPoints: number;
  spreadBalancePoints: number;
  symbolSpreadDiffPoints: number;
  symbolSpreadDiffBalancePoints: number;
  spreadDiffPoints: number;
  spreadDiffBalancePoints: number;
}

const prepareEntry = (terms: SpreadTerms, forceShaping = false): PreparedEntry | null => {
  const points = Number.isFinite(terms.points) && terms.points > 0 ? Math.round(terms.points) : 0;
  const fixedSpreadPoints = Number.isFinite(terms.fixedSpreadPoints) && terms.fixedSpreadPoints > 0
    ? Math.round(terms.fixedSpreadPoints)
    : 0;
  const spreadBalancePoints = Number.isFinite(terms.spreadBalancePoints) ? Math.round(terms.spreadBalancePoints) : 0;
  const symbolSpreadDiffPoints = Number.isFinite(terms.symbolSpreadDiffPoints)
    ? Math.round(terms.symbolSpreadDiffPoints)
    : 0;
  const symbolSpreadDiffBalancePoints = Number.isFinite(terms.symbolSpreadDiffBalancePoints)
    ? Math.round(terms.symbolSpreadDiffBalancePoints)
    : 0;
  const spreadDiffPoints = Number.isFinite(terms.spreadDiffPoints) ? Math.round(terms.spreadDiffPoints) : 0;
  const spreadDiffBalancePoints = Number.isFinite(terms.spreadDiffBalancePoints)
    ? Math.round(terms.spreadDiffBalancePoints)
    : 0;

  // EXE-005: instrument-level SpreadDiffBalance only activates when symbolSpreadDiffPoints !== 0.
  const hasSymbolDiff = symbolSpreadDiffPoints !== 0;
  const hasSymbolShaping = forceShaping || fixedSpreadPoints > 0 || spreadBalancePoints !== 0 || hasSymbolDiff;
  if (points === 0 && !hasSymbolShaping && spreadDiffPoints === 0 && spreadDiffBalancePoints === 0) return null;

  const { tickSize, digits } = terms;
  if (!Number.isFinite(tickSize) || !Number.isInteger(digits) || digits < 0 || digits > MAX_DIGITS) return null;

  const pointSize = 1 / POW10[digits];
  const prepared = {
    points,
    tickSize,
    digits,
    fixedSpreadPoints,
    spreadBalancePoints,
    symbolSpreadDiffPoints,
    symbolSpreadDiffBalancePoints,
    spreadDiffPoints,
    spreadDiffBalancePoints,
  } as PreparedEntry;

  Object.defineProperties(prepared, {
    pointSize: { value: pointSize },
    hasSymbolShaping: { value: hasSymbolShaping },
    groupBidDelta: { value: groupSideDelta('bid', points, tickSize, pointSize, spreadDiffPoints, spreadDiffBalancePoints) },
    groupAskDelta: { value: groupSideDelta('ask', points, tickSize, pointSize, spreadDiffPoints, spreadDiffBalancePoints) },
    [PREPARED]: { value: true },
  });
  return Object.freeze(prepared);
};

const isPrepared = (entry: SpreadMarkupEntry): entry is PreparedEntry => (entry as MarkedEntry)[PREPARED] === true;

const preparedOf = (entry: SpreadMarkupEntry | null | undefined): PreparedEntry | null => {
  if (!entry) return null;
  if (isPrepared(entry)) return entry;
  return prepareEntry({
    points: entry.points,
    tickSize: entry.tickSize,
    digits: entry.digits,
    fixedSpreadPoints: entry.fixedSpreadPoints ?? 0,
    spreadBalancePoints: entry.spreadBalancePoints ?? 0,
    symbolSpreadDiffPoints: entry.symbolSpreadDiffPoints ?? 0,
    symbolSpreadDiffBalancePoints: entry.symbolSpreadDiffBalancePoints ?? 0,
    spreadDiffPoints: entry.spreadDiffPoints ?? 0,
    spreadDiffBalancePoints: entry.spreadDiffBalancePoints ?? 0,
  }, entry.hasSymbolShaping === true);
};

export const resolveSpreadMarkupEntry = (
  instrument: Omit<SpreadMarkupInstrument, 'symbol'>,
): SpreadMarkupEntry | null => {
  const digits = normalizeDigits(instrument.digits);
  const tickSize = typeof instrument.tickSize === 'number' && Number.isFinite(instrument.tickSize)
    ? instrument.tickSize
    : digits !== undefined ? 1 / POW10[digits] : null;
  if (tickSize === null) return null;

  return prepareEntry({
    points: Number(instrument.spreadMarkup ?? 0),
    tickSize,
    digits: digits ?? countDecimals(tickSize),
    fixedSpreadPoints: Number(instrument.fixedSpreadPoints ?? 0),
    spreadBalancePoints: Number(instrument.spreadBalancePoints ?? 0),
    symbolSpreadDiffPoints: Number(instrument.symbolSpreadDiffPoints ?? 0),
    symbolSpreadDiffBalancePoints: Number(instrument.symbolSpreadDiffBalancePoints ?? 0),
    spreadDiffPoints: Number(instrument.spreadDiffPoints ?? 0),
    spreadDiffBalancePoints: Number(instrument.spreadDiffBalancePoints ?? 0),
  });
};

export const buildSpreadMarkupMap = (
  instruments: readonly SpreadMarkupInstrument[],
): SpreadMarkupMap => {
  const map = new Map<string, SpreadMarkupEntry>();
  for (let i = 0; i < instruments.length; i += 1) {
    const instrument = instruments[i];
    const symbol = normalizeSpreadMarkupSymbol(instrument?.symbol);
    if (!symbol) continue;
    const entry = resolveSpreadMarkupEntry(instrument);
    if (entry) map.set(symbol, entry);
  }
  return map.size > 0 ? map : EMPTY_SPREAD_MARKUP_MAP;
};

const sameShaping = (left: SpreadMarkupEntry, right: SpreadMarkupEntry): boolean =>
  (left.fixedSpreadPoints ?? 0) === (right.fixedSpreadPoints ?? 0)
  && (left.spreadBalancePoints ?? 0) === (right.spreadBalancePoints ?? 0)
  && (left.symbolSpreadDiffPoints ?? 0) === (right.symbolSpreadDiffPoints ?? 0)
  && (left.symbolSpreadDiffBalancePoints ?? 0) === (right.symbolSpreadDiffBalancePoints ?? 0)
  && (left.spreadDiffPoints ?? 0) === (right.spreadDiffPoints ?? 0)
  && (left.spreadDiffBalancePoints ?? 0) === (right.spreadDiffBalancePoints ?? 0);

export const areSpreadMarkupMapsEqual = (left: SpreadMarkupMap, right: SpreadMarkupMap): boolean => {
  if (left === right) return true;
  if (left.size !== right.size) return false;
  for (const [symbol, entry] of left) {
    const other = right.get(symbol);
    if (
      !other
      || other.points !== entry.points
      || other.tickSize !== entry.tickSize
      || other.digits !== entry.digits
      || !sameShaping(entry, other)
    ) return false;
  }
  return true;
};

export function getRawQuoteSides<T extends QuoteLike>(quote: T): T;
export function getRawQuoteSides<T extends QuoteLike>(quote: T | null | undefined): T | null | undefined;
export function getRawQuoteSides<T extends QuoteLike>(quote: T | null | undefined): T | null | undefined {
  if (!quote || typeof quote !== 'object') return quote;
  if (quote.rawBid === undefined && quote.rawAsk === undefined) return quote;
  return {
    ...quote,
    bid: quote.rawBid ?? quote.bid,
    ask: quote.rawAsk ?? quote.ask,
  };
}

const stripSpreadMarkupTag = <T extends QuoteLike>(quote: T): T => {
  const { rawBid, rawAsk, spreadMarkup: _spreadMarkup, ...rest } = quote;
  void _spreadMarkup;
  const bid = rawBid ?? (quote.bid as number);
  const ask = rawAsk ?? (quote.ask as number);
  return { ...rest, bid, ask } as T;
};

interface MarketSides {
  bid: number;
  ask: number;
  storedBid: number;
  storedAsk: number;
  bidShift: number;
  askShift: number;
  bidKept: boolean;
  askKept: boolean;
}

const marketScratch: MarketSides = {
  bid: 0,
  ask: 0,
  storedBid: 0,
  storedAsk: 0,
  bidShift: 0,
  askShift: 0,
  bidKept: false,
  askKept: false,
};

const marketSides = (
  prepared: PreparedEntry,
  rawBid: number,
  rawAsk: number,
  hasBid: boolean,
  hasAsk: boolean,
  out: MarketSides,
): void => {
  const digits = prepared.digits;
  const point = prepared.pointSize;
  let baseBid = rawBid;
  let baseAsk = rawAsk;
  let baseBidShift = 0;
  let baseAskShift = 0;

  // Layer 1: Instrument-level shaping (`ram_symbol_reload_tcp.go:shapeInstrumentBaseQuoteParams`)
  if (prepared.hasSymbolShaping) {
    const fixed = prepared.fixedSpreadPoints;
    const balance = prepared.spreadBalancePoints;
    if (fixed > 0) {
      if (hasBid && hasAsk) {
        const fixedSpread = fixed * point;
        const spread = rawAsk - rawBid;
        if (Math.abs(spread - fixedSpread) <= point * 1e-6) {
          baseBid = rawBid + balance * point;
        } else {
          const offset = (Math.trunc(fixed / 2) - balance) * point;
          baseBid = (rawAsk + rawBid) / 2 - offset;
        }
        if (digits >= 0) {
          baseBid = roundPriceToDigits(baseBid, digits);
          baseAsk = roundPriceToDigits(baseBid + fixedSpread, digits);
        } else {
          baseAsk = baseBid + fixedSpread;
        }
      }
    } else if (balance !== 0) {
      const bal = balance * point;
      if (hasBid) baseBid = rawBid + bal;
      if (hasAsk) baseAsk = rawAsk + bal;
    }

    // EXE-005: instrument-level SpreadDiff (and its balance only when SymD !== 0).
    if (prepared.symbolSpreadDiffPoints !== 0 && hasBid && hasAsk) {
      [baseBid, baseAsk] = widenQuoteForSpread(
        baseBid,
        baseAsk,
        point,
        prepared.symbolSpreadDiffPoints,
        prepared.symbolSpreadDiffBalancePoints,
      );
    }

    if (hasBid && hasAsk && (baseBid > baseAsk || !(baseBid > 0) || !(baseAsk > 0) || !Number.isFinite(baseBid) || !Number.isFinite(baseAsk))) {
      baseBid = rawBid;
      baseAsk = rawAsk;
    }

    baseBidShift = hasBid ? baseBid - rawBid : 0;
    baseAskShift = hasAsk ? baseAsk - rawAsk : 0;
  }

  const storedBid = hasBid ? roundPriceToDigits(baseBid, digits) : 0;
  const storedAsk = hasAsk ? roundPriceToDigits(baseAsk, digits) : 0;

  // Layer 2: Account-group shaping (`spread_markup.go:widenQuoteForSpreadTermsUnits`)
  let outBid = storedBid - prepared.groupBidDelta;
  let outAsk = storedAsk + prepared.groupAskDelta;
  let bidKept = false;
  let askKept = false;
  if (hasBid && hasAsk) {
    if (!(outBid > 0)) {
      outBid = storedBid;
      bidKept = true;
    }
    if (!(outAsk > 0) || outBid > outAsk) {
      outBid = storedBid;
      outAsk = storedAsk;
      bidKept = true;
      askKept = true;
    }
  } else if (hasBid) {
    if (!(outBid > 0)) {
      outBid = storedBid;
      bidKept = true;
    }
  } else if (hasAsk) {
    if (!(outAsk > 0)) {
      outAsk = storedAsk;
      askKept = true;
    }
  }

  let effBid = hasBid ? roundPriceToDigits(outBid, digits) : 0;
  let effAsk = hasAsk ? roundPriceToDigits(outAsk, digits) : 0;

  // R3(c) positive-price guard: displayed prices are never zero or negative.
  if (hasBid && hasAsk) {
    if (!(effBid > 0) || !(effAsk > 0)) {
      let candBid = effBid > 0 ? effBid : storedBid > 0 ? storedBid : keptRaw(rawBid, digits);
      let candAsk = effAsk > 0 ? effAsk : storedAsk > 0 ? storedAsk : keptRaw(rawAsk, digits);
      if (candBid > candAsk) {
        candBid = keptRaw(rawBid, digits);
        candAsk = keptRaw(rawAsk, digits);
        bidKept = true;
        askKept = true;
      }
      if (!(effBid > 0)) bidKept = true;
      if (!(effAsk > 0)) askKept = true;
      effBid = candBid;
      effAsk = candAsk;
    }
  } else if (hasBid) {
    if (!(effBid > 0)) {
      effBid = storedBid > 0 ? storedBid : keptRaw(rawBid, digits);
      bidKept = true;
    }
  } else if (hasAsk) {
    if (!(effAsk > 0)) {
      effAsk = storedAsk > 0 ? storedAsk : keptRaw(rawAsk, digits);
      askKept = true;
    }
  }

  out.bid = effBid;
  out.ask = effAsk;
  out.storedBid = storedBid;
  out.storedAsk = storedAsk;
  out.bidShift = baseBidShift;
  out.askShift = baseAskShift;
  out.bidKept = bidKept;
  out.askKept = askKept;
};

/**
 * Applies account-group spread shaping idempotently from `rawBid`/`rawAsk`.
 * Returns the original quote reference unchanged when no shaping is active or
 * the widened result already matches.
 */
export const applySpreadMarkupToQuote = <T extends QuoteLike>(
  quote: T,
  entry: SpreadMarkupEntry | null | undefined,
): T & SpreadMarkupQuoteTag => {
  if (!quote || typeof quote !== 'object') return quote;
  const tagged = quote.rawBid !== undefined || quote.rawAsk !== undefined || quote.spreadMarkup !== undefined;
  const prepared: PreparedEntry | null = entry && (entry as MarkedEntry)[PREPARED] === true
    ? (entry as PreparedEntry)
    : preparedOf(entry);
  if (!prepared) return tagged ? stripSpreadMarkupTag(quote) : quote;

  const rawBid = quote.rawBid !== undefined ? quote.rawBid : Number(quote.bid);
  const rawAsk = quote.rawAsk !== undefined ? quote.rawAsk : Number(quote.ask);
  const hasBid = isPositiveFinite(rawBid);
  const hasAsk = isPositiveFinite(rawAsk);
  if (!hasBid && !hasAsk) return tagged ? stripSpreadMarkupTag(quote) : quote;

  marketSides(prepared, rawBid, rawAsk, hasBid, hasAsk, marketScratch);
  const shownBid = hasBid ? marketScratch.bid : quote.bid;
  const shownAsk = hasAsk ? marketScratch.ask : quote.ask;
  const rawBidTag = hasBid ? rawBid : undefined;
  const rawAskTag = hasAsk ? rawAsk : undefined;

  if (
    tagged
    && quote.bid === shownBid
    && quote.ask === shownAsk
    && quote.rawBid === rawBidTag
    && quote.rawAsk === rawAskTag
    && quote.spreadMarkup === prepared.points
  ) {
    return quote as T & SpreadMarkupQuoteTag;
  }

  return {
    ...quote,
    bid: shownBid,
    ask: shownAsk,
    rawBid: rawBidTag,
    rawAsk: rawAskTag,
    spreadMarkup: prepared.points,
  } as T & SpreadMarkupQuoteTag;
};

export const applySpreadMarkupFromMap = <T extends QuoteLike>(
  symbol: unknown,
  quote: T,
  map: SpreadMarkupMap,
): T & SpreadMarkupQuoteTag => applySpreadMarkupToQuote(quote, map.get(normalizeSpreadMarkupSymbol(symbol)));

export interface PriceLevelLike {
  price: number;
}

/**
 * Widens Depth-of-Market levels so top-of-book matches the shown account quote
 * and deeper levels preserve strict price ordering.
 */
export const applySpreadMarkupToBookLevels = <L extends PriceLevelLike>(
  levels: readonly L[],
  side: 'bid' | 'ask',
  entry: SpreadMarkupEntry | null | undefined,
  opposite: readonly PriceLevelLike[],
): L[] => {
  const prepared: PreparedEntry | null = entry && (entry as MarkedEntry)[PREPARED] === true
    ? (entry as PreparedEntry)
    : preparedOf(entry);
  if (!prepared || levels.length === 0) return levels as L[];
  const top = levels[0];
  const rawTop = top.price;
  if (!isPositiveFinite(rawTop)) return levels as L[];
  const otherTop = opposite?.[0];
  const rawOther = otherTop ? otherTop.price : Number.NaN;
  const twoSided = isPositiveFinite(rawOther);
  const bidSide = side === 'bid';
  const rawBid = bidSide ? rawTop : rawOther;
  const rawAsk = bidSide ? rawOther : rawTop;
  const hasBid = isPositiveFinite(rawBid);
  const hasAsk = isPositiveFinite(rawAsk);
  marketSides(prepared, rawBid, rawAsk, hasBid, hasAsk, marketScratch);
  const sc = marketScratch;
  const digits = prepared.digits;
  const groupBid = prepared.groupBidDelta;
  const groupAsk = prepared.groupAskDelta;
  const shownTop = bidSide ? sc.bid : sc.ask;
  const shift = bidSide ? sc.bidShift : sc.askShift;
  const keepLevels = twoSided && (bidSide ? sc.bidKept : sc.askKept);

  const result: L[] = [top.price === shownTop ? top : { ...top, price: shownTop }];
  let changed = top.price !== shownTop;
  let last = shownTop;
  for (let i = 1; i < levels.length; i += 1) {
    const level = levels[i];
    const stored = roundPriceToDigits(level.price + shift, digits);
    let shown = stored;
    if (!keepLevels) {
      const moved = bidSide ? stored - groupBid : stored + groupAsk;
      if (!(moved > 0)) {
        changed = true;
        continue;
      }
      shown = roundPriceToDigits(moved, digits);
    }
    if (!(shown > 0) || (bidSide ? shown > last : shown < last)) {
      changed = true;
      continue;
    }
    last = shown;
    if (shown === level.price) {
      result.push(level);
    } else {
      changed = true;
      result.push({ ...level, price: shown });
    }
  }
  return changed ? result : (levels as L[]);
};
