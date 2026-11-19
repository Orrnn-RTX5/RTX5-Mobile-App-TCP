// =============================================================================
// FILE: src/config/pendingOrderAvailability.ts
//
// WHAT THIS FILE DOES
//   Two ON/OFF switches for "pending orders", plus one message text.
//
// WHAT IS A PENDING ORDER
//   An order that waits until the price reaches a level you chose, for
//   example "buy EURUSD if the price drops to 1.0800". (The opposite is a
//   market order, which is carried out right now at the current price.)
//   The six pending order types are: Buy Limit, Sell Limit, Buy Stop,
//   Sell Stop, Buy Stop Limit and Sell Stop Limit.
//
// WHO USES IT
//   - src/features/trade/tradeBackendCapabilities.ts turns the two switches
//     into the capabilities that the trade screens check.
//   - src/api/orders/placePendingOrder.ts and src/api/sltpCapabilityGuard.ts
//     check the placement switch before anything is sent to the broker.
//   - OrderTicketScreen.tsx, ChartScreen.native.tsx and ChartTradeFeature.tsx
//     show the message text.
// =============================================================================

// The Gateway v2 pending-order contract supports all six order types.
// true = people may fill in and preview a pending order on screen.
export const PENDING_ORDER_PREVIEW_AVAILABLE = true;

// true = the app may really send a pending order to the broker.
// (false would turn pending orders into "preview only".)
export const PENDING_ORDER_PLACEMENT_AVAILABLE = true;

// The note shown under the pending-order form when placement is switched OFF.
// The screens show it only when pending-order placement is locked, and it is
// ON (true) above, so right now this text is not shown anywhere.
export const PENDING_ORDER_PREVIEW_MESSAGE =
  'Preview only. Order placement is not available yet.';
