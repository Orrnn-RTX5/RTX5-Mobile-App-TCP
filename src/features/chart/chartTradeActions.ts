// =============================================================================
// FILE: chartTradeActions.ts
//
// Fixed details for the Buy and Sell buttons on the chart, and the request body for a market
// order. A market order buys or sells right now at the current price:
// Buy uses the ask price (the price you pay), Sell uses the bid price (the price you get). Main
// pieces, in order:
// - ChartTradeActionMeta: the text, test IDs and price source of one button.
// - CHART_TRADE_ACTIONS: the Buy and Sell entries.
// - CHART_TRADE_ACTION_ROW: the button order on screen (Sell left, Buy right, like MT5).
// - getChartTradeAction: safe lookup by side.
// - buildChartMarketOrderPayload: builds the data sent to the server to open a trade.
// MT5 = MetaTrader 5, the trading server and app this one copies in look and behaviour.
// =============================================================================

// Imports: the order request type, and the buy / sell side helpers.
import type { PlaceOrderPayload } from '../../api/orders';
import { assertTradeSide, TRADE_SIDE, type TradeSide } from '../../domain/tradeSide';

/**
 * Everything the chart needs to draw and use one trade button. Labels are fixed English words;
 * testIDs let automated tests find the buttons.
 */
export type ChartTradeActionMeta = {
  side: TradeSide;
  buttonPressed: TradeSide;
  displayLabel: 'BUY' | 'SELL';
  marketLabel: 'Buy' | 'Sell';
  accessibilityLabel: 'Buy' | 'Sell';
  marketAccessibilityLabel: 'Buy' | 'Sell';
  testID: 'chart-trade-buy-button' | 'chart-trade-sell-button';
  marketTestID: 'chart-trade-buy-market-button' | 'chart-trade-sell-market-button';

  // Which price the button shows and trades at.
  priceSource: 'ask' | 'bid';
  orderType: 'market';
};

/**
 * The Buy and Sell button details, looked up by side.
 */
export const CHART_TRADE_ACTIONS: Record<TradeSide, ChartTradeActionMeta> = {
  // Buy button: trades at the ask price.
  [TRADE_SIDE.buy]: {
    side: TRADE_SIDE.buy,
    buttonPressed: TRADE_SIDE.buy,
    displayLabel: 'BUY',

    // MT5 parity: the trade sheet's execution buttons read plain "Buy"/"Sell".
    marketLabel: 'Buy',
    accessibilityLabel: 'Buy',
    marketAccessibilityLabel: 'Buy',
    testID: 'chart-trade-buy-button',
    marketTestID: 'chart-trade-buy-market-button',
    priceSource: 'ask',
    orderType: 'market',
  },

  // Sell button: trades at the bid price.
  [TRADE_SIDE.sell]: {
    side: TRADE_SIDE.sell,
    buttonPressed: TRADE_SIDE.sell,
    displayLabel: 'SELL',
    marketLabel: 'Sell',
    accessibilityLabel: 'Sell',
    marketAccessibilityLabel: 'Sell',
    testID: 'chart-trade-sell-button',
    marketTestID: 'chart-trade-sell-market-button',
    priceSource: 'bid',
    orderType: 'market',
  },
};

/**
 * The two buttons in screen order, from left to right: Sell, then Buy (as in MT5).
 */
export const CHART_TRADE_ACTION_ROW: readonly ChartTradeActionMeta[] = [
  CHART_TRADE_ACTIONS[TRADE_SIDE.sell],
  CHART_TRADE_ACTIONS[TRADE_SIDE.buy],
];

/**
 * Returns the button details for a side. Throws an error if the side is not buy or sell, so a
 * wrong value can never place the opposite trade.
 */
export function getChartTradeAction(side: TradeSide): ChartTradeActionMeta {
  return CHART_TRADE_ACTIONS[assertTradeSide(side)];
}

/**
 * Builds the request body for a market order placed from the chart.
 * - accountLogin: the trading account number.
 * - symbol: what to trade, for example EURUSD.
 * - volume: the size of the trade in lots.
 * - stopLossPrice / takeProfitPrice: optional SL / TP prices (stop loss = close at a loss here,
 *   take profit = close at a profit here).
 * - comment: optional note saved with the trade.
 */
export function buildChartMarketOrderPayload({
  accountLogin,
  symbol,
  side,
  volume,
  comment,
  stopLossPrice,
  takeProfitPrice,
  executionMode,
  price,
  deviation,

// Types of the inputs listed above. Account login may be a number or text.
}: {
  accountLogin: number | string;
  symbol: string;
  side: TradeSide;
  volume: number;
  comment?: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  executionMode?: PlaceOrderPayload['executionMode'];
  price?: number;
  deviation?: number;
}): PlaceOrderPayload {
  // Check the side, and remove spaces around the comment.
  const action = getChartTradeAction(side);
  const trimmedComment = typeof comment === 'string' ? comment.trim() : '';

  // Only add SL, TP, comment, and instant-execution reference fields when valid. A price of
  // zero or less means "not set", so it is left out.
  return {
    account_login: accountLogin,
    symbol,
    side: action.side,
    volume,
    ...(typeof stopLossPrice === 'number' && stopLossPrice > 0 ? { price_sl: stopLossPrice } : {}),
    ...(typeof takeProfitPrice === 'number' && takeProfitPrice > 0 ? { price_tp: takeProfitPrice } : {}),
    ...(trimmedComment ? { comment: trimmedComment } : {}),
    ...(executionMode ? { executionMode } : {}),
    ...(typeof price === 'number' && Number.isFinite(price) && price > 0 ? { price } : {}),
    ...(typeof deviation === 'number' && Number.isFinite(deviation) && deviation >= 0 ? { deviation } : {}),
  };
}
