// =============================================================================
// FILE: lineBuilders.ts
//
// What this file does:
// Builds horizontal price lines for the chart (see types for the line shape):
// 1. buildPendingOrderLines: lines for pending orders (orders waiting for a price), plus their
//    stop-limit, TP (take profit) and SL (stop loss) prices.
// 2. buildPriceAlertLines: dotted lines for price alerts the user set on this symbol.
// 3. buildPotentialStopOutLine: a rough "STOP OUT" warning line, the price where the account would
//    be closed out for lack of margin.
//
// Trading words: a stop-limit order turns into a limit order at a second price when the first
// price is reached; margin is the money locked by open trades; equity is balance plus open
// profit/loss; stop-out is when the broker closes trades because equity is too low.
//
// The main payload builder (buildPayload) uses the pending order lines.
// =============================================================================

// Types and helpers used to build the lines.
import { resolveLiveChartPnlColor } from './livePnlColors';

/**
 * Builders for the price-line layer of chart overlays — pending orders,
 * price alerts, and the potential stop-out warning line.
 */
import type { PriceAlert } from '../../../api/alerts';
import type { LoginOrder } from '../../../api/orders';
import type { PositionItem, QuoteItem } from '../../../domain/tradingModels';
import type { ChartColorsConfig } from '../../../state/userPreferences';
import {
  resolvePositionPriceToAccountPnlFactor,
  type ConversionQuotesMap,
} from '../../../utils/currencyConversion';
import {
  buildPendingOrderLabel,
  calculatePositionTargetPnlDetails,
  formatTpSlOverlayLabel,
  formatTpSlOverlayValueLabel,
  isActivePendingOrder,
  normalizeOrderType,
  type TpSlProjectionOptions,
} from './orderHelpers';
import { formatPositionLots } from '../chartPositionControls';
import { isLightChartCanvasColor, resolveChartTradeLevelColors } from '../chartTradeOrderUtils';
import { normalizeChartOverlaySymbol } from './symbolUtils';
import {
  CHART_LINE_STYLE,
  STOP_OUT_MARGIN_LEVEL_FRACTION,
  type ChartOverlayCandle,
  type ChartOverlayLiveAccount,
  type ChartOverlayPriceLine,
} from './types';

export type PendingOrderProjectionContext = {
  accountCurrency?: string | null;
  liveQuote?: Partial<QuoteItem> | null;
  priceDigits?: number | null;
  conversionQuotes?: ConversionQuotesMap;
};

/**
 * Makes up to four lines for each still-waiting pending order: the order price, the stop-limit
 * price (only for stop-limit orders), TP and SL. Sell orders use the sell colour, buy orders the
 * "open trade" colour. When a scope is given, the order line also carries what the chart needs to
 * show a cancel/edit control for this order.
 */
export const buildPendingOrderLines = (
  orders: LoginOrder[],
  colors: ChartColorsConfig,
  sellColor: string,
  scope?: import('../chartPositionControls').ChartPositionScope,
  projectionContext?: PendingOrderProjectionContext,
): ChartOverlayPriceLine[] => {
  const tpSlOptions: TpSlProjectionOptions = {
    accountCurrency: projectionContext?.accountCurrency || 'USD',
    quote: projectionContext?.liveQuote,
    digits: projectionContext?.priceDigits ?? projectionContext?.liveQuote?.digits,
    point: projectionContext?.liveQuote?.point,
    conversionQuotes: projectionContext?.conversionQuotes,
  };

  const isDarkCanvas = !isLightChartCanvasColor(colors.background);
  const levelColors = resolveChartTradeLevelColors({
    isDark: isDarkCanvas,
    tradeTpSl: colors.tradeTpSl,
    tradeStopOut: colors.tradeStopOut,
  });

  return orders.reduce<ChartOverlayPriceLine[]>((accumulator, order) => {
    // Skip market orders and orders that are already filled, cancelled or expired.
    if (!isActivePendingOrder(order)) return accumulator;

    // Read the order's prices. The stop-limit price has had different field names on the server,
    // so all of them are tried.
    const entryPrice = Number(order.price_open);
    const slValue = Number(order.price_sl);
    const tpValue = Number(order.price_tp);
    const stopLimitValue = Number(order.stopLimitPrice ?? order.stop_limit_price ?? order.price_stop_limit);

    // Order type in capitals, for example "SELL LIMIT". The order counts as a sell when its side
    // says so or its type contains SELL. Only Buy Stop Limit and Sell Stop Limit carry a second
    // limit-execution price line.
    const pendingType = normalizeOrderType(order.type).toUpperCase();
    const isSell = order.side === 'sell' || /\bSELL\b/.test(pendingType);
    const isStopLimitOrder = pendingType.includes('STOP LIMIT');
    const entryColor = isSell ? levelColors.sellEntryColor : levelColors.buyEntryColor;

    // Label for the side part, for example "BUY LIMIT". Adds the side in front when the type does
    // not say it.
    const typeLabel = /BUY|SELL/.test(pendingType)
      ? pendingType
      : `${isSell ? 'SELL' : 'BUY'} ${pendingType}`;

    // Dotted line at the pending order trigger/entry price, labelled with the type and the lots.
    // Once triggered and executed as an open trade, the position uses the normal open-trade line.
    if (Number.isFinite(entryPrice) && entryPrice > 0) {
      accumulator.push({
        id: `order-entry-${order.ticket}`,
        price: entryPrice,
        color: entryColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dotted,
        axisLabelVisible: false,

        // Full text such as "#123 BUY LIMIT 0.10 @ 1.0850", plus the two label parts: type and
        // lots.
        title: buildPendingOrderLabel(order),
        labelSideText: typeLabel,
        labelValueText: formatPositionLots(Number(order.volume)),
        labelSideColor: entryColor,
        labelValueColor: entryColor,
        labelPlacement: 'line',

        // Only when the chart knows the current login session: attach the order's ticket so the
        // chart can offer actions for it.
        ...(scope ? { pendingOrderControl: { ...scope, ticket: order.ticket, symbol: order.symbol } } : {}),
      });
    }

    // Stop-limit orders ONLY (Buy Stop Limit / Sell Stop Limit) get a second dotted line at their
    // limit execution price in high-contrast white/charcoal so it stands apart from trigger/SL/TP.
    if (isStopLimitOrder && Number.isFinite(stopLimitValue) && stopLimitValue > 0) {
      const stopLimitColor = levelColors.stopLimitColor;
      accumulator.push({
        id: `order-stop-limit-${order.ticket}`,
        price: stopLimitValue,
        color: stopLimitColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dotted,
        axisLabelVisible: false,

        // Clear label identifying the secondary limit execution price.
        title: `STOP LIMIT PRICE ${Number(order.volume).toFixed(2)}`,
        labelSideText: 'STOP LIMIT PRICE',
        labelValueText: formatPositionLots(Number(order.volume)),
        labelSideColor: stopLimitColor,
        labelValueColor: stopLimitColor,
        labelPlacement: 'line',
        ...(scope ? { pendingOrderControl: { ...scope, ticket: order.ticket, symbol: order.symbol } } : {}),
      });
    }

    // Effective execution entry price for SL/TP P&L projection: Stop-Limit orders fill
    // at their limit execution price (`stopLimitValue`), whereas Limit/Stop orders fill at `price_open`.
    const stopProjectionEntryPrice =
      isStopLimitOrder && Number.isFinite(stopLimitValue) && stopLimitValue > 0
        ? stopLimitValue
        : entryPrice;
    const orderSide: 'buy' | 'sell' = isSell ? 'sell' : 'buy';
    const orderVolume = Number(order.volume);

    // The order has a take profit: solid line in green with projected profit as label.
    if (Number.isFinite(tpValue) && tpValue > 0) {
      const tpColor = levelColors.tpColor || resolveLiveChartPnlColor(1, colors.background, '#36B34B');
      const tpDetails = calculatePositionTargetPnlDetails({
        symbol: order.symbol,
        side: orderSide,
        volume: orderVolume,
        entryPrice: stopProjectionEntryPrice,
        targetPrice: tpValue,
        ...tpSlOptions,
      });
      const tpValueLabel = formatTpSlOverlayValueLabel(
        order.symbol,
        orderSide,
        stopProjectionEntryPrice,
        tpValue,
        orderVolume,
        tpSlOptions,
      );
      accumulator.push({
        id: `order-tp-${order.ticket}`,
        price: tpValue,

        // The user's TP/SL colour, or the profit colour that reads best on the background.
        color: tpColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Solid,
        axisLabelVisible: false,

        // Label such as "TP, +327.00 USD, 764 points", measured from the order execution price.
        title: formatTpSlOverlayLabel(
          'tp',
          order.symbol,
          orderSide,
          stopProjectionEntryPrice,
          tpValue,
          orderVolume,
          tpSlOptions,
        ),
        labelSideText: 'TP',
        ...(tpValueLabel ? { labelValueText: tpValueLabel } : {}),
        labelSideColor: tpColor,
        labelValueColor: tpColor,
        labelPlacement: 'line',
        ...(tpDetails ? {
          dragPnlFactor: tpDetails.factor,
          dragEntryPrice: stopProjectionEntryPrice,
          dragPositionSide: orderSide,
          dragPointSize: tpDetails.pointSize,
          dragCurrency: tpDetails.currency,
          dragReferencePrice: tpDetails.referencePrice,
          dragSelfConverted: tpDetails.selfConverted,
        } : {}),
        ...(scope ? { pendingOrderControl: { ...scope, ticket: order.ticket, symbol: order.symbol, levelRole: 'tp' as const } } : {}),
      });
    }

    // The order has a stop loss: solid line in orange with projected loss as label.
    if (Number.isFinite(slValue) && slValue > 0) {
      const slColor = levelColors.slColor;
      const slDetails = calculatePositionTargetPnlDetails({
        symbol: order.symbol,
        side: orderSide,
        volume: orderVolume,
        entryPrice: stopProjectionEntryPrice,
        targetPrice: slValue,
        ...tpSlOptions,
      });
      const slValueLabel = formatTpSlOverlayValueLabel(
        order.symbol,
        orderSide,
        stopProjectionEntryPrice,
        slValue,
        orderVolume,
        tpSlOptions,
      );
      accumulator.push({
        id: `order-sl-${order.ticket}`,
        price: slValue,
        color: slColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Solid,
        axisLabelVisible: false,

        // Label such as "SL, -195.60 USD, 457 points", measured from the order execution price.
        title: formatTpSlOverlayLabel(
          'sl',
          order.symbol,
          orderSide,
          stopProjectionEntryPrice,
          slValue,
          orderVolume,
          tpSlOptions,
        ),
        labelSideText: 'SL',
        ...(slValueLabel ? { labelValueText: slValueLabel } : {}),
        labelSideColor: slColor,
        labelValueColor: slColor,
        labelPlacement: 'line',
        ...(slDetails ? {
          dragPnlFactor: slDetails.factor,
          dragEntryPrice: stopProjectionEntryPrice,
          dragPositionSide: orderSide,
          dragPointSize: slDetails.pointSize,
          dragCurrency: slDetails.currency,
          dragReferencePrice: slDetails.referencePrice,
          dragSelfConverted: slDetails.selfConverted,
        } : {}),
        ...(scope ? { pendingOrderControl: { ...scope, ticket: order.ticket, symbol: order.symbol, levelRole: 'sl' as const } } : {}),
      });
    }

    return accumulator;
  }, []);
};

/**
 * Dotted lines for price alerts on this chart's symbol that have not fired yet. Green for "price
 * goes above", blue for "price crosses", orange for "price goes below".
 */
export const buildPriceAlertLines = (
  alerts: PriceAlert[],
  chartSymbol: string,
): ChartOverlayPriceLine[] => {
  const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);

  // Keep only alerts that are still waiting and belong to this symbol.
  return alerts
    .filter((alert) => !alert.triggered)
    .filter((alert) => normalizeChartOverlaySymbol(alert.symbol) === normalizedChartSymbol)
    .map((alert) => ({
      id: `alert-${alert.id}`,
      price: alert.price,

      // Colour and label depend on the alert condition.
      color: alert.condition === 'above'
        ? '#10B981'
        : alert.condition === 'cross'
          ? '#60A5FA'
          : '#F59E0B',
      lineWidth: 1,
      lineStyle: CHART_LINE_STYLE.SparseDotted,
      axisLabelVisible: false,

      // Label text for the three alert kinds.
      title: alert.condition === 'above'
        ? 'ALERT ABOVE'
        : alert.condition === 'cross'
          ? 'ALERT CROSS'
          : 'ALERT BELOW',
    }));
};

/**
 * Estimates the price where the account would hit stop-out if price moved against all open trades
 * together. Returns null when there are no trades, no account data, or the answer makes no sense.
 *
 * How: stop-out happens when equity falls to half of the margin. The money we can still lose is
 * equity minus that level. Divide it by the total open size (buys minus sells, in units) to get
 * how far price may move, then step that far from the current price in the losing direction.
 */
export const buildPotentialStopOutLine = (
  positions: PositionItem[],
  candles: ChartOverlayCandle[],
  liveAccount: ChartOverlayLiveAccount | null | undefined,
  colors: ChartColorsConfig,
  options?: {
    accountCurrency?: string | null;
    conversionQuotes?: ConversionQuotesMap;
  },
): ChartOverlayPriceLine | null => {
  // No open trades or no live account numbers yet.
  if (positions.length === 0 || !liveAccount) return null;

  const equity = Number(liveAccount.equity ?? 0);
  const margin = Number(liveAccount.margin ?? 0);

  // Equity or margin missing or zero: cannot estimate.
  if (!Number.isFinite(equity) || !Number.isFinite(margin) || equity <= 0 || margin <= 0) {
    return null;
  }

  // How much money can still be lost before stop-out. None left: no line.
  const stopOutEquity = margin * STOP_OUT_MARGIN_LEVEL_FRACTION;
  const lossBudget = equity - stopOutEquity;
  if (!Number.isFinite(lossBudget) || lossBudget <= 0) return null;

  // Total exposure in account currency per 1.0 price move (converted from each position's
  // quote/profit currency to account currency): buys count as plus, sells as minus.
  const totalExposure = positions.reduce((sum, position) => {
    const resolved = resolvePositionPriceToAccountPnlFactor({
      symbol: position.symbol,
      volume: position.volume,
      accountCurrency: options?.accountCurrency,
      position,
      entryPrice: position.openPrice,
      targetPrice: position.currentPrice || position.openPrice,
      conversionQuotes: options?.conversionQuotes,
    });
    if (!resolved || !resolved.converted) return sum;
    const sign = position.side === 'buy' ? 1 : -1;
    return sum + sign * resolved.factor;
  }, 0);

  // Buys and sells cancel out: price movement does not change the result, so there is no line.
  if (!Number.isFinite(totalExposure) || Math.abs(totalExposure) < 0.000001) return null;

  // Current price: the last candle's close, or else an average of the trades' current prices
  // weighted by their size.
  const candlePrice = candles[candles.length - 1]?.close;
  const weightedPositionPrice =
    positions.reduce((sum, position) => sum + position.currentPrice * Math.abs(position.volume), 0) /
    Math.max(1, positions.reduce((sum, position) => sum + Math.abs(position.volume), 0));

  const currentPrice = Number.isFinite(candlePrice) && candlePrice! > 0 ? candlePrice! : weightedPositionPrice;

  // No usable current price.
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return null;

  // How far price may move. Overall long (more buys): stop-out is below; overall short: above.
  const priceDelta = lossBudget / Math.abs(totalExposure);
  const stopOutPrice = currentPrice - Math.sign(totalExposure) * priceDelta;

  // The estimate falls below zero: no line.
  if (!Number.isFinite(stopOutPrice) || stopOutPrice <= 0) return null;

  // The red, large-dashed "STOP OUT" line.
  return {
    id: 'potential-stop-out',
    price: stopOutPrice,
    color: colors.tradeStopOut || '#DC2626',
    lineWidth: 1,
    lineStyle: CHART_LINE_STYLE.LargeDashed,
    axisLabelVisible: false,
    title: 'STOP OUT',
  };
};
