import type { DomLevel, TickSample, TradeValidationQuote } from '../types';

export const QUOTE_MAX_AGE_MS = 60_000;
export const DEFAULT_PROTECTION_BUFFER_POINTS = 5;

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function normalizeBrokerDigits(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  if (!Number.isInteger(value) || value < 0 || value > 12) {
    return null;
  }
  return value;
}

export function normalizePositiveFinite(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

export function isValidSideTowardLower(
  side: 'BUY' | 'SELL',
  role: 'SL' | 'TP',
): boolean {
  return (side === 'BUY' && role === 'SL') || (side === 'SELL' && role === 'TP');
}

export function roundLevelOutwardToTick(
  price: number,
  towardLower: boolean,
  digits: number,
  tickSize?: number | null,
): number {
  const step = tickSize && tickSize > 0 ? tickSize : Math.pow(10, -digits);
  const scaled = price / step;
  const tol = Math.max(1e-6, Math.abs(scaled) * Number.EPSILON * 16);
  const ticks = Math.abs(scaled - Math.round(scaled)) <= tol
    ? Math.round(scaled)
    : towardLower
      ? Math.floor(scaled)
      : Math.ceil(scaled);
  return Number((ticks * step).toFixed(digits));
}

export function roundLevelToTickGrid(
  price: number,
  digits: number | null,
  tickSize?: number | null,
): number {
  if (digits === null || !(price > 0)) {
    return price;
  }
  const step = tickSize && tickSize > 0 ? tickSize : Math.pow(10, -digits);
  return Number((Math.round(price / step) * step).toFixed(digits));
}

export function isOnTickGrid(
  price: number,
  digits: number | null,
  tickSize?: number | null,
): boolean {
  if (digits === null) {
    return true;
  }
  const step = tickSize && tickSize > 0 ? tickSize : Math.pow(10, -digits);
  const scaled = price / step;
  const tol = Math.max(1e-6, Math.abs(scaled) * Number.EPSILON * 16);
  if (Math.abs(scaled - Math.round(scaled)) > tol) {
    return false;
  }
  const scaledDigits = price * Math.pow(10, digits);
  const digitsTol = Math.max(
    1e-6,
    Math.abs(scaledDigits) * Number.EPSILON * 16,
  );
  return Math.abs(scaledDigits - Math.round(scaledDigits)) <= digitsTol;
}

export function formatPriceWithDigits(
  price: number,
  digits: number | null,
): string {
  if (!Number.isFinite(price)) {
    return '';
  }
  if (digits === null) {
    return String(price);
  }
  return price.toFixed(digits);
}

export function formatPriceWithCommas(
  price: number,
  digits: number | null,
): string {
  const formatted = formatPriceWithDigits(price, digits);
  if (formatted === '' || digits === null) {
    return formatted;
  }
  const isNegative = formatted.startsWith('-');
  const unsigned = isNegative ? formatted.slice(1) : formatted;
  const dotIndex = unsigned.indexOf('.');
  const intPart = dotIndex >= 0 ? unsigned.slice(0, dotIndex) : unsigned;
  const fracPart = dotIndex >= 0 ? unsigned.slice(dotIndex) : '';
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${isNegative ? '-' : ''}${grouped}${fracPart}`;
}

export function splitQuotePriceParts(
  price: number,
  digits: number | null,
): { prefix: string; emphasis: string } {
  const formatted = formatPriceWithDigits(price, digits);
  if (formatted === '') {
    return { prefix: '', emphasis: '' };
  }
  if (digits !== null && digits < 2) {
    return {
      prefix: formatted.slice(0, -1),
      emphasis: formatted.slice(-1),
    };
  }
  return {
    prefix: formatted.slice(0, -2),
    emphasis: formatted.slice(-2),
  };
}

export function defaultProtectionLevel(
  side: 'BUY' | 'SELL',
  role: 'SL' | 'TP',
  bid: number,
  ask: number,
  digits: number | null,
  tickSize?: number | null,
  stopsLevel?: number | null,
): number | null {
  const close = side === 'BUY' ? bid : ask;
  if (!(close > 0) || digits === null) {
    return null;
  }
  const step = Math.pow(10, -digits);
  const liveSpreadPts = ask >= bid && bid > 0
    ? (ask - bid) * Math.pow(10, digits)
    : 0;
  const distPts = Math.max(
    stopsLevel && stopsLevel > 0 ? stopsLevel : 0,
    liveSpreadPts,
    DEFAULT_PROTECTION_BUFFER_POINTS,
  );
  const dist = distPts * step;
  const raw = role === 'SL'
    ? (side === 'BUY' ? close - dist : close + dist)
    : (side === 'BUY' ? close + dist : close - dist);
  const rounded = roundLevelOutwardToTick(
    raw,
    isValidSideTowardLower(side, role),
    digits,
    tickSize,
  );
  return rounded > 0 ? rounded : null;
}

export function parseProtectionInput(raw: string): {
  isEmpty: boolean;
  isNegative: boolean;
  isInvalidNumber: boolean;
  value: number;
} {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { isEmpty: true, isNegative: false, isInvalidNumber: false, value: 0 };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { isEmpty: false, isNegative: false, isInvalidNumber: true, value: 0 };
  }
  if (parsed < 0) {
    return { isEmpty: false, isNegative: true, isInvalidNumber: false, value: parsed };
  }
  return { isEmpty: false, isNegative: false, isInvalidNumber: false, value: parsed };
}

export function protectionLevelViolation(params: {
  side: 'BUY' | 'SELL';
  role: 'SL' | 'TP';
  rawInput?: string;
  price?: number;
  liveQuote: TradeValidationQuote | null;
  digits: number | null;
  tickSize?: number | null;
}): string | null {
  const { side, role, rawInput, price, liveQuote, digits, tickSize } = params;

  if (rawInput !== undefined) {
    const parsed = parseProtectionInput(rawInput);
    if (parsed.isNegative) {
      return role === 'SL'
        ? 'Stop Loss cannot be negative'
        : 'Take Profit cannot be negative';
    }
    if (parsed.isInvalidNumber) {
      return role === 'SL'
        ? 'Stop Loss must be a valid price'
        : 'Take Profit must be a valid price';
    }
  }

  if (typeof price === 'number' && price < 0) {
    return role === 'SL'
      ? 'Stop Loss cannot be negative'
      : 'Take Profit cannot be negative';
  }
  if (typeof price !== 'number' || !(price > 0)) {
    return null;
  }

  if (digits !== null && !isOnTickGrid(price, digits, tickSize)) {
    return `${role} ${formatPriceWithCommas(price, digits)} must be on the ${digits}-digit price grid`;
  }

  if (liveQuote != null) {
    const close = side === 'BUY' ? liveQuote.bid : liveQuote.ask;
    if (side === 'BUY' && role === 'SL' && price >= close) {
      return `SL ${formatPriceWithCommas(price, digits)} must be below Bid ${formatPriceWithCommas(close, digits)}`;
    }
    if (side === 'BUY' && role === 'TP' && price <= close) {
      return `TP ${formatPriceWithCommas(price, digits)} must be above Bid ${formatPriceWithCommas(close, digits)}`;
    }
    if (side === 'SELL' && role === 'SL' && price <= close) {
      return `SL ${formatPriceWithCommas(price, digits)} must be above Ask ${formatPriceWithCommas(close, digits)}`;
    }
    if (side === 'SELL' && role === 'TP' && price >= close) {
      return `TP ${formatPriceWithCommas(price, digits)} must be below Ask ${formatPriceWithCommas(close, digits)}`;
    }
  }

  return null;
}

export function pendingOrderPriceViolation(params: {
  orderType: string;
  side: 'BUY' | 'SELL';
  price: number;
  limitPrice?: number | null;
  liveQuote: TradeValidationQuote | null;
  digits: number | null;
  tickSize?: number | null;
  stopsLevel?: number | null;
}): string | null {
  const {
    orderType,
    side,
    price,
    limitPrice,
    liveQuote,
    digits,
    tickSize,
    stopsLevel,
  } = params;

  if (!(price > 0)) {
    return 'Price must be greater than zero';
  }

  if (digits !== null && !isOnTickGrid(price, digits, tickSize)) {
    return `Price ${formatPriceWithCommas(price, digits)} must be on the ${digits}-digit price grid`;
  }

  const typeLower = orderType.toLowerCase();

  if (typeLower.includes('stop_limit')) {
    if (typeof limitPrice !== 'number' || !(limitPrice > 0)) {
      return 'Limit Price must be greater than zero';
    }
    if (digits !== null && !isOnTickGrid(limitPrice, digits, tickSize)) {
      return `Limit Price ${formatPriceWithCommas(limitPrice, digits)} must be on the ${digits}-digit price grid`;
    }
    const isBuy = typeLower.includes('buy')
      || (!typeLower.includes('sell') && side === 'BUY');
    if (isBuy) {
      if (limitPrice >= price) {
        return 'Limit Price must be below trigger Price for Buy Stop Limit';
      }
    } else if (limitPrice <= price) {
      return 'Limit Price must be above trigger Price for Sell Stop Limit';
    }
  }

  if (liveQuote != null) {
    const minDist = digits !== null && stopsLevel && stopsLevel > 0
      ? stopsLevel * Math.pow(10, -digits)
      : 0;

    if (typeLower.includes('buy_limit')) {
      if (price >= liveQuote.ask - minDist) {
        return `Buy Limit price must be below Ask ${formatPriceWithCommas(liveQuote.ask, digits)}`;
      }
    } else if (typeLower.includes('sell_limit')) {
      if (price <= liveQuote.bid + minDist) {
        return `Sell Limit price must be above Bid ${formatPriceWithCommas(liveQuote.bid, digits)}`;
      }
    } else if (typeLower.includes('buy_stop')) {
      if (price <= liveQuote.ask + minDist) {
        return `Buy Stop price must be above Ask ${formatPriceWithCommas(liveQuote.ask, digits)}`;
      }
    } else if (typeLower.includes('sell_stop')) {
      if (price >= liveQuote.bid - minDist) {
        return `Sell Stop price must be below Bid ${formatPriceWithCommas(liveQuote.bid, digits)}`;
      }
    }
  }

  return null;
}

export function pendingProtectionViolation(params: {
  side: 'BUY' | 'SELL';
  role: 'SL' | 'TP';
  rawInput?: string;
  price?: number;
  orderPrice: number;
  limitPrice?: number | null;
  isStopLimit: boolean;
  digits: number | null;
  tickSize?: number | null;
}): string | null {
  const {
    side,
    role,
    rawInput,
    price,
    orderPrice,
    limitPrice,
    isStopLimit,
    digits,
    tickSize,
  } = params;

  if (rawInput !== undefined) {
    const parsed = parseProtectionInput(rawInput);
    if (parsed.isNegative) {
      return role === 'SL'
        ? 'Stop Loss cannot be negative'
        : 'Take Profit cannot be negative';
    }
    if (parsed.isInvalidNumber) {
      return role === 'SL'
        ? 'Stop Loss must be a valid price'
        : 'Take Profit must be a valid price';
    }
  }

  if (typeof price === 'number' && price < 0) {
    return role === 'SL'
      ? 'Stop Loss cannot be negative'
      : 'Take Profit cannot be negative';
  }
  if (typeof price !== 'number' || !(price > 0)) {
    return null;
  }
  const level = price;

  if (digits !== null && !isOnTickGrid(level, digits, tickSize)) {
    return `${role} ${formatPriceWithCommas(level, digits)} must be on the ${digits}-digit price grid`;
  }

  const refPrice = isStopLimit && typeof limitPrice === 'number' && limitPrice > 0
    ? limitPrice
    : orderPrice;

  if (refPrice > 0) {
    if (side === 'BUY' && role === 'SL' && level >= refPrice) {
      return `SL ${formatPriceWithCommas(level, digits)} must be below order price ${formatPriceWithCommas(refPrice, digits)}`;
    }
    if (side === 'BUY' && role === 'TP' && level <= refPrice) {
      return `TP ${formatPriceWithCommas(level, digits)} must be above order price ${formatPriceWithCommas(refPrice, digits)}`;
    }
    if (side === 'SELL' && role === 'SL' && level <= refPrice) {
      return `SL ${formatPriceWithCommas(level, digits)} must be above order price ${formatPriceWithCommas(refPrice, digits)}`;
    }
    if (side === 'SELL' && role === 'TP' && level >= refPrice) {
      return `TP ${formatPriceWithCommas(level, digits)} must be below order price ${formatPriceWithCommas(refPrice, digits)}`;
    }
  }

  return null;
}

export function priceToPoints(
  level: number,
  refPrice: number,
  digits: number | null,
): number {
  return digits !== null && level > 0 && refPrice > 0
    ? Math.abs(Math.round((level - refPrice) * Math.pow(10, digits)))
    : 0;
}

export function pointsToPrice(
  points: number,
  side: 'BUY' | 'SELL',
  role: 'SL' | 'TP',
  refPrice: number,
  digits: number | null,
): string {
  if (
    digits === null
    || !Number.isFinite(points)
    || points <= 0
    || !(refPrice > 0)
  ) {
    return '';
  }
  const step = Math.pow(10, -digits);
  let val: number;
  if (role === 'SL') {
    val = side === 'BUY' ? refPrice - points * step : refPrice + points * step;
  } else {
    val = side === 'BUY' ? refPrice + points * step : refPrice - points * step;
  }
  if (val <= 0) {
    return refPrice > step ? formatPriceWithDigits(step, digits) : '';
  }
  return formatPriceWithDigits(val, digits);
}

export function computeSpreadPoints(
  bid: number,
  ask: number,
  digits: number | null,
): number | null {
  if (digits === null || !(bid > 0) || !(ask > 0)) {
    return null;
  }
  return Math.max(0, Math.round((ask - bid) * Math.pow(10, digits)));
}

export function readTradeValidationQuote(
  snapshot: {
    bid?: number;
    ask?: number;
    lastReceivedAt?: number;
    lastTickAt?: number;
    feedActivityMs?: number;
  } | null | undefined,
  nowMs = Date.now(),
  maxAgeMs = QUOTE_MAX_AGE_MS,
): TradeValidationQuote | null {
  if (snapshot == null) {
    return null;
  }
  const bid = toFiniteNumber(snapshot.bid);
  const ask = toFiniteNumber(snapshot.ask);
  if (bid === null || ask === null || !(bid > 0) || !(ask > 0)) {
    return null;
  }
  const tsRaw = snapshot.feedActivityMs ?? snapshot.lastReceivedAt ?? snapshot.lastTickAt;
  const ts = toFiniteNumber(tsRaw);
  if (ts === null || !(ts > 0)) {
    return null;
  }
  if (nowMs - ts > maxAgeMs) {
    return null;
  }
  return { bid, ask, feedActivityMs: ts };
}

export function computeTickChartScale(
  samples: readonly TickSample[],
  digits: number | null,
): { min: number; max: number; span: number; startTs: number; endTs: number } {
  if (samples.length === 0) {
    return { min: 0, max: 0, span: 0, startTs: 0, endTs: 0 };
  }

  const valid = samples.filter(
    (sample) => Number.isFinite(sample.bid)
      && Number.isFinite(sample.ask)
      && Number.isFinite(sample.timestamp),
  );
  if (valid.length === 0) {
    return { min: 0, max: 0, span: 0, startTs: 0, endTs: 0 };
  }

  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const sample of valid) {
    min = Math.min(min, sample.bid, sample.ask);
    max = Math.max(max, sample.bid, sample.ask);
  }

  const last = valid[valid.length - 1];
  const currentSpread = Math.max(0, last.ask - last.bid);
  const priceStep = digits !== null ? Math.pow(10, -digits) : 0;
  const minimumRange = Math.max(priceStep * 10, currentSpread * 3.2);

  let lo = min;
  let hi = max;
  let span = hi - lo;

  if (span < minimumRange) {
    const midpoint = (lo + hi) / 2;
    const half = minimumRange / 2;
    lo = midpoint - half;
    hi = midpoint + half;
    span = hi - lo;
  }

  if (!(span > 0)) {
    const midpoint = (lo + hi) / 2;
    const pad = Math.max(Math.abs(midpoint) * 0.005, priceStep * 5);
    if (pad > 0) {
      lo = midpoint - pad;
      hi = midpoint + pad;
      span = hi - lo;
    }
  }

  const rawSpan = span;
  const rangePadding = Math.max(rawSpan * 0.12, priceStep * 4);
  lo -= rangePadding;
  hi += rangePadding;
  span = hi - lo;

  let startTs = valid[0].timestamp;
  let endTs = last.timestamp;
  if (valid.length === 1 || !(endTs > startTs)) {
    endTs = last.timestamp;
    startTs = endTs - 60_000;
  }

  return { min: lo, max: hi, span, startTs, endTs };
}

export function resolveChartTagPositions(params: {
  askY: number;
  bidY: number;
  plotTop: number;
  plotBottom: number;
  tagHeight?: number;
}): {
  askTagY: number;
  bidTagY: number;
  askNeedsLeader: boolean;
  bidNeedsLeader: boolean;
} {
  const { askY, bidY, plotTop, plotBottom } = params;
  const requestedTagHeight = params.tagHeight ?? 20;
  const tagHeight = Number.isFinite(requestedTagHeight) && requestedTagHeight > 0
    ? requestedTagHeight
    : 20;
  const halfTag = tagHeight / 2;
  const minTagGap = tagHeight + 2;
  const minCenterY = plotTop + halfTag;
  const maxCenterY = plotBottom - halfTag;
  const degenerate = maxCenterY < minCenterY;

  const clampTagY = (value: number): number => {
    if (degenerate) {
      return (plotTop + plotBottom) / 2;
    }
    return Math.min(maxCenterY, Math.max(minCenterY, value));
  };

  let askTagY = clampTagY(askY);
  let bidTagY = clampTagY(bidY);

  if (!degenerate) {
    if (askY <= bidY) {
      if (bidTagY - askTagY < minTagGap) {
        if (askTagY + minTagGap <= maxCenterY) {
          bidTagY = askTagY + minTagGap;
        } else {
          bidTagY = maxCenterY;
          askTagY = Math.max(minCenterY, maxCenterY - minTagGap);
        }
      }
    } else if (askTagY - bidTagY < minTagGap) {
      if (bidTagY + minTagGap <= maxCenterY) {
        askTagY = bidTagY + minTagGap;
      } else {
        askTagY = maxCenterY;
        bidTagY = Math.max(minCenterY, maxCenterY - minTagGap);
      }
    }
  }

  return {
    askTagY,
    bidTagY,
    askNeedsLeader: Math.abs(askTagY - askY) > 3,
    bidNeedsLeader: Math.abs(bidTagY - bidY) > 3,
  };
}

export function buildDomLadder(params: {
  bid: number;
  ask: number;
  digits: number | null;
  levelsCount?: number;
  contractSize?: number | null;
}): { asks: DomLevel[]; bids: DomLevel[]; spreadPoints: number | null } {
  const { bid, ask, digits, contractSize } = params;
  const requestedCount = params.levelsCount;
  const levelsCount = typeof requestedCount === 'number'
    && Number.isFinite(requestedCount)
    && requestedCount > 0
    ? Math.floor(requestedCount)
    : 4;

  if (
    !Number.isFinite(bid)
    || !Number.isFinite(ask)
    || !(bid > 0)
    || !(ask > 0)
  ) {
    return { asks: [], bids: [], spreadPoints: null };
  }

  const spreadPoints = computeSpreadPoints(bid, ask, digits);
  const step = digits !== null ? Math.pow(10, -digits) : 0;
  const baseVolume = contractSize != null
    && Number.isFinite(contractSize)
    && contractSize > 0
    ? Math.min(50, Math.max(2, contractSize / 100))
    : 10;

  const distanceFactors = [1, 0.68, 0.46, 0.31, 0.22, 0.16, 0.12, 0.09];
  const factorForDistance = (distance: number): number => (
    distanceFactors[distance] ?? Math.pow(0.68, distance)
  );
  const volumeForDistance = (distance: number, sideFactor: number): number => (
    Number((baseVolume * factorForDistance(distance) * sideFactor).toFixed(2))
  );

  interface RawLevel {
    price: number;
    volume: number;
    isBest: boolean;
  }

  const rawAsks: RawLevel[] = [];
  for (let distance = levelsCount - 1; distance >= 0; distance -= 1) {
    rawAsks.push({
      price: ask + distance * step,
      volume: volumeForDistance(distance, distance === 0 ? 0.92 : 1),
      isBest: distance === 0,
    });
  }

  const rawBids: RawLevel[] = [];
  for (let distance = 0; distance < levelsCount; distance += 1) {
    rawBids.push({
      price: bid - distance * step,
      volume: volumeForDistance(distance, 1),
      isBest: distance === 0,
    });
  }

  let maxVolume = 0;
  for (const level of rawAsks) {
    maxVolume = Math.max(maxVolume, level.volume);
  }
  for (const level of rawBids) {
    maxVolume = Math.max(maxVolume, level.volume);
  }

  const toDomLevel = (level: RawLevel): DomLevel => ({
    price: level.price,
    formattedPrice: formatPriceWithDigits(level.price, digits),
    volume: level.volume,
    formattedVolume: level.volume.toFixed(2),
    intensity: maxVolume > 0 ? level.volume / maxVolume : 0,
    isBest: level.isBest,
  });

  return {
    asks: rawAsks.map(toDomLevel),
    bids: rawBids.map(toDomLevel),
    spreadPoints,
  };
}
