// =============================================================================
// FILE: app/trade/pending-order.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/pending-order". Renders the Pending Order
// screen where traders create, edit, or cancel waiting orders that trigger
// automatically when the market reaches a chosen target price.
// =============================================================================

// Re-export the pending order create/edit screen as the default route component.
export { PendingOrderScreen as default } from '../../src/features/trade/PendingOrderScreen';
