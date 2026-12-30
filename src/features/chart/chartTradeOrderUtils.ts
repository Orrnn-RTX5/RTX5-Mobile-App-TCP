// =============================================================================
// FILE: chartTradeOrderUtils.ts
//
// Rules for the order types in the chart's trade panel. The trade panel opens from the chart and
// lets the user place a market order (buy or sell now) or a pending order (an order that waits
// until the price reaches a level):
// - Market Execution: buy at the ask price or sell at the bid price right now.
// - Buy Limit: buy later at a LOWER price than now. Sell Limit: sell later at a HIGHER price.
// - Buy Stop: buy later at a HIGHER price than now. Sell Stop: sell later at a LOWER price.
// - Buy / Sell Stop Limit: when the price reaches the stop price, a limit order is placed at a
//   second "stop limit" price.
// This file has small helpers that the trade panel uses:
// - order type checks (pending? stop limit? which side? fill policy allowed?),
// - SL / TP checks (stop loss must be on the losing side of the entry, take profit on the winning
//   side),
// - a default stop limit price,
// - the fill policy to use for a symbol,
// - a check that a pending order price is valid against the live bid / ask.
// =============================================================================

/**
 * All order types offered in the trade panel, in menu order.
 */
export const CHART_ORDER_TYPES = [
  'Market Execution',
  'Buy Limit',
  'Sell Limit',
  'Buy Stop',
  'Sell Stop',
  'Buy Stop Limit',
  'Sell Stop Limit',
] as const;

/**
 * One of the order type names above.
 */
export type ChartOrderType = (typeof CHART_ORDER_TYPES)[number];

// How the server fills an order when not all the volume (trade size) is available at once:
// FOK = fill all or cancel, IOC = fill what you can now and cancel the rest, Return = fill what
// you can and keep the rest waiting, BOC = only place it in the order book.
type ChartTradeFillPolicyLabel = 'FOK' | 'IOC' | 'Return' | 'BOC';

// Inputs for the pending order check: the order type, the chosen price, the live bid (sell price)
// and ask (buy price), the size of one price step (point), and the broker's minimum distance.
type PendingChartTradeValidationInput = {
  orderType: ChartOrderType;
  entryPrice: number;
  stopLimitPrice?: number;
  bid: number;
  ask: number;
  pointSize: number;
  minDistance?: number;
};

// Same inputs plus whether the button was enabled before (no longer used, see below).
type StablePendingChartTradeValidationInput = PendingChartTradeValidationInput & {
  previouslyEnabled: boolean;
};

// Inputs for the SL / TP check: trade side, entry price, and both levels with their on / off
// switch.
type ChartTradeProtectionValidationInput = {
  side: 'buy' | 'sell';
  entryPrice: number;
  slEnabled: boolean;
  slPrice: number;
  tpEnabled: boolean;
  tpPrice: number;
  pointSize: number;
};

/**
 * Result of the SL / TP check: valid, or not valid with a message for the user.
 */
export type ChartTradeProtectionValidationResult =
  | { valid: true; message: '' }
  | { valid: false; message: string };

/**
 * True for every order type that waits for a price (everything except Market Execution).
 */
export const isPendingChartOrderType = (orderType: ChartOrderType) => orderType !== 'Market Execution';

/**
 * True for order types where the fill policy choice applies (market, limit and stop limit; not
 * plain stop orders).
 */
export const supportsChartTradeFillPolicy = (orderType: ChartOrderType) =>
  orderType === 'Market Execution'
  || orderType === 'Buy Limit'
  || orderType === 'Sell Limit'
  || orderType === 'Buy Stop Limit'
  || orderType === 'Sell Stop Limit';

/**
 * True for Buy Stop Limit and Sell Stop Limit, which need a second price.
 */
export const isStopLimitChartOrderType = (
  orderType: ChartOrderType,
): orderType is 'Buy Stop Limit' | 'Sell Stop Limit' =>
  orderType === 'Buy Stop Limit' || orderType === 'Sell Stop Limit';

/**
 * Returns buy or sell for an order type. For Market Execution the side comes from the button the
 * user pressed.
 */
export const getChartOrderSide = (
  orderType: ChartOrderType,
  marketSide: 'buy' | 'sell' = 'buy',
): 'buy' | 'sell' => {
  if (orderType === 'Market Execution') {
    return marketSide;
  }

  // Pending types start with their side in the name ("Sell Limit" means sell).
  return orderType.toLowerCase().startsWith('sell') ? 'sell' : 'buy';
};

/**
 * Checks the SL (stop loss) and TP (take profit) prices against the entry price. For a buy: SL
 * must be below the entry and TP above it. For a sell it is the other way round. Returns a message
 * for the first problem found.
 */
export const validateChartTradeProtectionLevels = ({
  side,
  entryPrice,
  slEnabled,
  slPrice,
  tpEnabled,
  tpPrice,
  pointSize,
}: ChartTradeProtectionValidationInput): ChartTradeProtectionValidationResult => {
  // Neither SL nor TP is switched on: nothing to check.
  if (!slEnabled && !tpEnabled) {
    return { valid: true, message: '' };
  }

  // No entry price yet (for example no live price): SL / TP cannot be checked.
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return { valid: false, message: 'Entry price is required before setting SL/TP.' };
  }

  // A tiny margin (a tenth of one price step) so equal prices count as "not below / not above"
  // even with rounding errors.
  const epsilon = Math.max(pointSize / 10, 1e-9);
  const hasValidPrice = (price: number) => Number.isFinite(price) && price > 0;

  // Stop loss checks: a real price, on the losing side of the entry.
  if (slEnabled) {
    if (!hasValidPrice(slPrice)) {
      return { valid: false, message: 'Stop Loss price must be greater than 0.' };
    }

    if (side === 'buy' && slPrice >= entryPrice - epsilon) {
      return { valid: false, message: 'Stop Loss must be below entry for buy orders.' };
    }

    if (side === 'sell' && slPrice <= entryPrice + epsilon) {
      return { valid: false, message: 'Stop Loss must be above entry for sell orders.' };
    }
  }

  // Take profit checks: a real price, on the winning side of the entry.
  if (tpEnabled) {
    if (!hasValidPrice(tpPrice)) {
      return { valid: false, message: 'Take Profit price must be greater than 0.' };
    }

    if (side === 'buy' && tpPrice <= entryPrice + epsilon) {
      return { valid: false, message: 'Take Profit must be above entry for buy orders.' };
    }

    if (side === 'sell' && tpPrice >= entryPrice - epsilon) {
      return { valid: false, message: 'Take Profit must be below entry for sell orders.' };
    }
  }

  // All checks passed.
  return { valid: true, message: '' };
};

/**
 * Suggests the second price of a stop limit order when the user picks the entry price. Buy Stop
 * Limit: the limit price sits below the stop price by the offset. Sell Stop Limit: it sits above.
 * Other order types or no entry price give 0 (not set).
 */
export const resolveDefaultStopLimitPrice = (
  orderType: ChartOrderType,
  entryPrice: number,
  stopLimitOffset: number,
  roundPrice: (value: number) => number,
) => {
  if (!isStopLimitChartOrderType(orderType) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return 0;
  }

  // A negative offset is treated as zero.
  const normalizedOffset = Math.max(0, stopLimitOffset);

  return orderType === 'Buy Stop Limit'
    ? roundPrice(Math.max(0, entryPrice - normalizedOffset))
    : roundPrice(entryPrice + normalizedOffset);
};

// Turns one fill policy text from the server into one of our four labels. Accepts short and long
// spellings in any case, with or without spaces, dashes or underscores (for example
// "fill_or_kill"). Unknown text gives null.
const normalizeChartTradeFillPolicyLabel = (value: unknown): ChartTradeFillPolicyLabel | null => {
  if (typeof value !== 'string') {
    return null;
  }

  // Lower case without spaces, dashes or underscores, so different spellings look the same.
  const normalized = value.trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!normalized) {
    return null;
  }

  // Fill or kill.
  if (normalized === 'fok' || normalized === 'fillorkill') {
    return 'FOK';
  }

  // Immediate or cancel.
  if (normalized === 'ioc' || normalized === 'immediateorcancel') {
    return 'IOC';
  }

  // Return (keep the unfilled rest as an order).
  if (normalized === 'return') {
    return 'Return';
  }

  // Book or cancel.
  if (normalized === 'boc' || normalized === 'bookorcancel') {
    return 'BOC';
  }

  return null;
};

// Reads one server field that may hold a fill policy. It can be a list, a comma-separated text, or
// a single value. Returns the first known policy.
const resolveChartTradeFillPolicyCandidate = (value: unknown): ChartTradeFillPolicyLabel | null => {
  // A list: check each item in order.
  if (Array.isArray(value)) {
    for (const item of value) {
      const normalized = resolveChartTradeFillPolicyCandidate(item);
      if (normalized) {
        return normalized;
      }
    }

    return null;
  }

  // A text like "IOC, FOK": check each part in order.
  if (typeof value === 'string' && value.includes(',')) {
    for (const item of value.split(',')) {
      const normalized = normalizeChartTradeFillPolicyLabel(item);
      if (normalized) {
        return normalized;
      }
    }

    return null;
  }

  // A single value.
  return normalizeChartTradeFillPolicyLabel(value);
};

/**
 * Picks the fill policy to show and use for a symbol, from the symbol details the server sends.
 * Different servers use different field names, so several are tried in order. When none is known,
 * FOK (fill all or cancel) is used.
 */
export const resolveChartTradeFillPolicyLabel = (
  meta?: unknown,
): ChartTradeFillPolicyLabel => {
  // Only a real object can hold the fields.
  const metaRecord = typeof meta === 'object' && meta !== null
    ? meta as Record<string, unknown>
    : null;

  if (metaRecord) {
    // Possible field names, in both camelCase and snake_case, single and plural.
    const candidates = [
      metaRecord.fillPolicy,
      metaRecord.fill_policy,
      metaRecord.fillPolicies,
      metaRecord.fill_policies,
      metaRecord.fillingMode,
      metaRecord.filling_mode,
      metaRecord.fillingModes,
      metaRecord.filling_modes,
    ];

    // Use the first field that holds a known policy.
    for (const candidate of candidates) {
      const normalized = resolveChartTradeFillPolicyCandidate(candidate);
      if (normalized) {
        return normalized;
      }
    }
  }

  return 'FOK';
};

/**
 * Checks that a pending order price is on the correct side of the live price and far enough away.
 * This is the same rule the server uses, so the Place button is only active when the server would
 * accept the price.
 */
export const isPendingChartTradeValid = ({
  orderType,
  entryPrice,
  stopLimitPrice,
  bid,
  ask,
  pointSize,
  minDistance = 0,
}: PendingChartTradeValidationInput) => {
  // Not a pending order, or no usable price: not valid.
  if (!isPendingChartOrderType(orderType) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return false;
  }

  // Live prices; null while the server has not sent a real price yet.
  const liveBid = Number.isFinite(bid) && bid > 0 ? bid : null;
  const liveAsk = Number.isFinite(ask) && ask > 0 ? ask : null;

  // A very small margin so rounding errors do not decide the result.
  const epsilon = Math.max(Math.abs(pointSize) * 1e-5, Number.EPSILON * Math.max(1, entryPrice) * 8);

  // The price gap must be above zero and at least the broker's minimum distance.
  const farEnough = (delta: number) => delta > epsilon && delta + epsilon >= minDistance;

  switch (orderType) {
    // Buy Limit: entry must be below the ask.
    case 'Buy Limit':
      return liveAsk !== null && farEnough(liveAsk - entryPrice);

    // Sell Limit: entry must be above the bid.
    case 'Sell Limit':
      return liveBid !== null && farEnough(entryPrice - liveBid);

    // Buy Stop: entry must be above the ask.
    case 'Buy Stop':
      return liveAsk !== null && farEnough(entryPrice - liveAsk);

    // Sell Stop: entry must be below the bid.
    case 'Sell Stop':
      return liveBid !== null && farEnough(liveBid - entryPrice);

    // Stop limit orders: trigger must sit on the valid stop side of market, and the
    // resulting limit execution price must sit on the valid pullback/bounce side of the trigger
    // (Buy Stop Limit: Stop Limit Price < Trigger; Sell Stop Limit: Stop Limit Price > Trigger).
    case 'Buy Stop Limit':
      return (
        liveAsk !== null
        && farEnough(entryPrice - liveAsk)
        && Number.isFinite(stopLimitPrice)
        && Number(stopLimitPrice) > 0
        && entryPrice - Number(stopLimitPrice) > epsilon
      );
    case 'Sell Stop Limit':
      return (
        liveBid !== null
        && farEnough(liveBid - entryPrice)
        && Number.isFinite(stopLimitPrice)
        && Number(stopLimitPrice) > 0
        && Number(stopLimitPrice) - entryPrice > epsilon
      );
    default:
      return false;
  }
};

/**
 * Decides if the pending order Place button is enabled. The "previously enabled" input is ignored
 * on purpose: the result always comes from the strict check against the latest price, so the
 * screen never allows a price the server would refuse.
 */
export const resolveStablePendingChartTradeEnabled = ({
  orderType,
  entryPrice,
  stopLimitPrice,
  bid,
  ask,
  pointSize,
  previouslyEnabled,
  minDistance,
}: StablePendingChartTradeValidationInput) => {
  // UI stability must not invent a broker minimum distance. Re-evaluate the
  // same strict backend rule against the latest authoritative quote.
  void previouslyEnabled;

  return isPendingChartTradeValid({
    orderType,
    entryPrice,
    stopLimitPrice,
    bid,
    ask,
    pointSize,
    minDistance,
  });
};

/**
 * Canonical visual-trading palette for pending orders, Stop Limit price, Stop Loss, and Take Profit.
 */
export const CHART_PENDING_BUY_LINE_COLOR = '#3183FF';
export const CHART_PENDING_SELL_LINE_COLOR = '#EA4C4C';
export const CHART_TRADE_SL_LINE_COLOR_DARK = '#EC7017';
export const CHART_TRADE_SL_LINE_COLOR_LIGHT = '#D95F08';
export const CHART_TRADE_TP_LINE_COLOR_DARK = '#36B34B';
export const CHART_TRADE_TP_LINE_COLOR_LIGHT = '#1F9D45';
export const CHART_STOP_LIMIT_LINE_COLOR_DARK = '#FFFFFF';
export const CHART_STOP_LIMIT_LINE_COLOR_LIGHT = '#111827';
export const CHART_TRADE_SL_PILL_ACTIVE_DARK = '#C46315';
export const CHART_TRADE_SL_PILL_ACTIVE_LIGHT = '#EC7017';
export const CHART_TRADE_TP_PILL_ACTIVE_DARK = '#389448';
export const CHART_TRADE_TP_PILL_ACTIVE_LIGHT = '#2E9E43';
export const CHART_PENDING_BUY_CTA_DARK = '#3183FF';
export const CHART_PENDING_BUY_CTA_LIGHT = '#2563EB';
export const CHART_PENDING_SELL_CTA_DARK = '#E5461E';
export const CHART_PENDING_SELL_CTA_LIGHT = '#DC2626';

const BUILTIN_DEFAULT_TP_COLORS = new Set([
  '#089981',
  '#4597ff',
  '#1d4ed8',
  '#2962ff',
  '#10b981',
  '#36b34b',
  '#1f9d45',
]);

const BUILTIN_DEFAULT_SL_COLORS = new Set([
  '#dc2626',
  '#f23645',
  '#ef4444',
  '#ec7017',
  '#d95f08',
]);

const normalizeChartPaletteColor = (value?: string | null): string =>
  typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, '') : '';

export const isLightChartCanvasColor = (background?: string | null): boolean => {
  const normalized = normalizeChartPaletteColor(background);
  if (!normalized) return false;
  if (normalized === 'white' || normalized === '#fff' || normalized === '#ffffff') return true;
  const hexMatch = /^#([0-9a-f]{6})$/.exec(normalized);
  if (!hexMatch) return false;
  const r = parseInt(hexMatch[1].slice(0, 2), 16);
  const g = parseInt(hexMatch[1].slice(2, 4), 16);
  const b = parseInt(hexMatch[1].slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) >= 160;
};

/**
 * Resolves exact chart trade level colors for pending triggers, Stop Limit price, SL (orange),
 * and TP (green), while respecting any explicit custom chart-color override set by the user.
 */
export const resolveChartTradeLevelColors = ({
  isDark,
  tradeTpSl,
  tradeStopOut,
}: {
  isDark: boolean;
  tradeTpSl?: string | null;
  tradeStopOut?: string | null;
}) => {
  const normalizedTp = normalizeChartPaletteColor(tradeTpSl);
  const normalizedSl = normalizeChartPaletteColor(tradeStopOut);
  const defaultTp = isDark ? CHART_TRADE_TP_LINE_COLOR_DARK : CHART_TRADE_TP_LINE_COLOR_LIGHT;
  const defaultSl = isDark ? CHART_TRADE_SL_LINE_COLOR_DARK : CHART_TRADE_SL_LINE_COLOR_LIGHT;

  const tpColor = !normalizedTp || BUILTIN_DEFAULT_TP_COLORS.has(normalizedTp)
    ? defaultTp
    : String(tradeTpSl);
  const slColor = !normalizedSl || BUILTIN_DEFAULT_SL_COLORS.has(normalizedSl)
    ? defaultSl
    : String(tradeStopOut);

  return {
    buyEntryColor: CHART_PENDING_BUY_LINE_COLOR,
    sellEntryColor: CHART_PENDING_SELL_LINE_COLOR,
    stopLimitColor: isDark ? CHART_STOP_LIMIT_LINE_COLOR_DARK : CHART_STOP_LIMIT_LINE_COLOR_LIGHT,
    slColor,
    tpColor,
    slPillActiveBg: isDark ? CHART_TRADE_SL_PILL_ACTIVE_DARK : CHART_TRADE_SL_PILL_ACTIVE_LIGHT,
    tpPillActiveBg: isDark ? CHART_TRADE_TP_PILL_ACTIVE_DARK : CHART_TRADE_TP_PILL_ACTIVE_LIGHT,
    buyCtaColor: isDark ? CHART_PENDING_BUY_CTA_DARK : CHART_PENDING_BUY_CTA_LIGHT,
    sellCtaColor: isDark ? CHART_PENDING_SELL_CTA_DARK : CHART_PENDING_SELL_CTA_LIGHT,
  };
};

/**
 * When dragging a pending order's trigger line across the live market price,
 * automatically switches between the Buy and Sell counterpart of the same order pair:
 * - Limit pair:      Buy Limit (below Ask)       <-> Sell Limit (above Bid)
 * - Stop pair:       Buy Stop (above Ask)        <-> Sell Stop (below Bid)
 * - Stop Limit pair: Buy Stop Limit (above Ask)  <-> Sell Stop Limit (below Bid)
 * Inside the Bid..Ask spread deadzone, keeps the current type to avoid rapid flickering.
 */
export const resolveDraggedPendingOrderType = ({
  currentOrderType,
  draggedPrice,
  bid,
  ask,
  isOrderTypeLocked,
}: {
  currentOrderType: ChartOrderType;
  draggedPrice: number;
  bid: number;
  ask: number;
  isOrderTypeLocked?: (orderType: ChartOrderType) => boolean;
}): ChartOrderType => {
  if (
    !isPendingChartOrderType(currentOrderType)
    || !Number.isFinite(draggedPrice)
    || draggedPrice <= 0
  ) {
    return currentOrderType;
  }

  const liveBid = Number.isFinite(bid) && bid > 0 ? bid : null;
  const liveAsk = Number.isFinite(ask) && ask > 0 ? ask : null;
  if (liveBid === null || liveAsk === null) {
    return currentOrderType;
  }

  const lowerEdge = Math.min(liveBid, liveAsk);
  const upperEdge = Math.max(liveBid, liveAsk);
  const isAboveMarket = draggedPrice > upperEdge;
  const isBelowMarket = draggedPrice < lowerEdge;
  if (!isAboveMarket && !isBelowMarket) {
    return currentOrderType;
  }

  let nextType: ChartOrderType = currentOrderType;
  switch (currentOrderType) {
    case 'Buy Limit':
    case 'Sell Limit':
      nextType = isAboveMarket ? 'Sell Limit' : 'Buy Limit';
      break;
    case 'Buy Stop':
    case 'Sell Stop':
      nextType = isAboveMarket ? 'Buy Stop' : 'Sell Stop';
      break;
    case 'Buy Stop Limit':
    case 'Sell Stop Limit':
      nextType = isAboveMarket ? 'Buy Stop Limit' : 'Sell Stop Limit';
      break;
    default:
      return currentOrderType;
  }

  if (nextType !== currentOrderType && isOrderTypeLocked?.(nextType)) {
    return currentOrderType;
  }

  return nextType;
};

/**
 * Computes a clearly visible starting trigger price on the chart when opening
 * or switching to a pending order (~18% of visible chart height away from live Bid/Ask,
 * bounded to stay inside the visible pane and strictly outside broker stopsLevel).
 */
export const resolveVisiblePendingOrderPrice = ({
  orderType,
  bid,
  ask,
  baseOffset,
  minDistance,
  tickSize,
  visibleRange,
  roundPrice,
}: {
  orderType: ChartOrderType;
  bid: number;
  ask: number;
  baseOffset: number;
  minDistance: number;
  tickSize: number;
  visibleRange?: { from: number; to: number } | null;
  roundPrice: (value: number) => number;
}): number => {
  if (!isPendingChartOrderType(orderType)) {
    return 0;
  }

  const isBuy = getChartOrderSide(orderType) === 'buy';
  const reference = isBuy ? ask : bid;
  if (!Number.isFinite(reference) || reference <= 0) {
    return 0;
  }

  const above =
    orderType === 'Sell Limit'
    || orderType === 'Buy Stop'
    || orderType === 'Buy Stop Limit';
  const direction = above ? 1 : -1;
  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.00001;
  const minOffset = Math.max(
    safeTick * 2,
    (Number.isFinite(minDistance) && minDistance > 0 ? minDistance : 0) + safeTick,
  );
  const safeBaseOffset = Math.max(
    minOffset,
    Number.isFinite(baseOffset) && baseOffset > 0 ? baseOffset : minOffset,
  );

  const rangeFrom = Number(visibleRange?.from);
  const rangeTo = Number(visibleRange?.to);
  if (
    Number.isFinite(rangeFrom)
    && Number.isFinite(rangeTo)
    && rangeFrom !== rangeTo
  ) {
    const lowerBound = Math.min(rangeFrom, rangeTo);
    const upperBound = Math.max(rangeFrom, rangeTo);
    const rangeSpan = upperBound - lowerBound;
    const edgePadding = rangeSpan * 0.14;
    const directionalRoom = above
      ? (upperBound - edgePadding) - reference
      : reference - (lowerBound + edgePadding);
    const desiredVisibleOffset = Math.max(minOffset, safeBaseOffset, rangeSpan * 0.18);
    if (directionalRoom >= minOffset) {
      const chosenOffset = Math.max(minOffset, Math.min(desiredVisibleOffset, directionalRoom * 0.72));
      const candidate = roundPrice(reference + direction * chosenOffset);
      if (Number.isFinite(candidate) && candidate > 0) {
        return candidate;
      }
    }
  }

  const resolved = roundPrice(reference + direction * safeBaseOffset);
  return Number.isFinite(resolved) && resolved > 0 ? resolved : 0;
};

/**
 * Computes a clearly visible, valid starting Stop Limit Price on the chart for two-step
 * Stop Limit orders:
 * - Buy Stop Limit:  Stop Limit Price sits BELOW the Trigger price (buy pullback after breakout).
 * - Sell Stop Limit: Stop Limit Price sits ABOVE the Trigger price (sell bounce after breakdown).
 * Falls back to `resolveDefaultStopLimitPrice` when no visible chart range is active.
 */
export const resolveVisibleStopLimitPrice = ({
  orderType,
  entryPrice,
  baseOffset,
  minDistance,
  tickSize,
  visibleRange,
  roundPrice,
}: {
  orderType: ChartOrderType;
  entryPrice: number;
  baseOffset: number;
  minDistance: number;
  tickSize: number;
  visibleRange?: { from: number; to: number } | null;
  roundPrice: (value: number) => number;
}): number => {
  if (!isStopLimitChartOrderType(orderType) || !Number.isFinite(entryPrice) || entryPrice <= 0) {
    return 0;
  }

  const safeTick = Number.isFinite(tickSize) && tickSize > 0 ? tickSize : 0.00001;
  const minOffset = Math.max(
    safeTick * 2,
    (Number.isFinite(minDistance) && minDistance > 0 ? minDistance : 0) + safeTick,
  );
  const safeBaseOffset = Math.max(
    minOffset,
    Number.isFinite(baseOffset) && baseOffset > 0 ? baseOffset : minOffset,
  );
  const direction = orderType === 'Buy Stop Limit' ? -1 : 1;

  const rangeFrom = Number(visibleRange?.from);
  const rangeTo = Number(visibleRange?.to);
  if (
    Number.isFinite(rangeFrom)
    && Number.isFinite(rangeTo)
    && rangeFrom !== rangeTo
  ) {
    const lowerBound = Math.min(rangeFrom, rangeTo);
    const upperBound = Math.max(rangeFrom, rangeTo);
    const rangeSpan = upperBound - lowerBound;
    const edgePadding = rangeSpan * 0.1;
    const directionalRoom = direction < 0
      ? entryPrice - (lowerBound + edgePadding)
      : (upperBound - edgePadding) - entryPrice;
    const desiredOffset = Math.max(minOffset, safeBaseOffset, rangeSpan * 0.24);
    if (directionalRoom >= minOffset) {
      const chosenOffset = Math.max(minOffset, Math.min(desiredOffset, directionalRoom * 0.8));
      const candidate = roundPrice(Math.max(safeTick, entryPrice + direction * chosenOffset));
      if (
        Number.isFinite(candidate)
        && candidate > 0
        && (direction < 0 ? candidate < entryPrice : candidate > entryPrice)
      ) {
        return candidate;
      }
    }
  }

  return resolveDefaultStopLimitPrice(orderType, entryPrice, safeBaseOffset, roundPrice);
};
