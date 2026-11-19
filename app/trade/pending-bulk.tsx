// =============================================================================
// FILE: app/trade/pending-bulk.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/pending-bulk". Renders the Bulk Pending
// Order Operations screen so traders can cancel multiple waiting pending orders
// (such as Buy Limit or Sell Stop orders) in one step.
// =============================================================================

// Re-export the bulk pending order cancellation screen as the default route component.
export { PendingBulkOperationScreen as default } from '../../src/features/trade/PendingBulkOperationScreen';
