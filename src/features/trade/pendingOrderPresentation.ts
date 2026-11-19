// =============================================================================
// FILE: src/features/trade/pendingOrderPresentation.ts
//
// WHAT THIS FILE DOES (in simple words):
// Adapter/mapper that converts pending order records (`PendingOrderReadModel`)
// from the pending-orders API into the `LoginOrder` shape expected by the chart
// overlay renderer so pending price lines (entry, SL, TP, stop-limit price) can
// be drawn directly on the candlestick chart.
// =============================================================================

import type { PendingOrderReadModel } from '../../api/orders/pendingOrders';
import type { LoginOrder } from '../../api/orders/types';

// Maps pending order API models into the chart overlay order shape for drawing entry/SL/TP lines.
export const pendingOrdersToChartOrders = (orders: readonly PendingOrderReadModel[]): LoginOrder[] => orders.map(order => ({
  ticket: order.ticket, account_login: order.accountLogin, symbol: order.symbol, type: order.type,
  side: order.type.startsWith('sell') ? 'sell' : 'buy', volume: Number(order.volume),
  price_open: Number(order.price), price_sl: Number(order.sl) || 0, price_tp: Number(order.tp) || 0,
  price_limit: order.priceLimit ? Number(order.priceLimit) : null,
  stopLimitPrice: order.priceLimit ? Number(order.priceLimit) : null,
  status: order.status, comment: order.comment ?? '', time_setup: order.timeSetup, time_done: order.timeDone ?? 0,
  time_in_force: order.timeInForce, expiry: order.expiry,
}));
