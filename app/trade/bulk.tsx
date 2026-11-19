// =============================================================================
// FILE: app/trade/bulk.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/bulk". Renders the Bulk Operations screen
// where traders can close multiple open positions at once (for example, Close
// All, Close Profitable, or Close Losing positions).
// =============================================================================

import { BulkOperationScreen } from '../../src/features/trade/BulkOperationScreen';

// Mounts the bulk position operations screen directly for this route.
export default function BulkOperationRoute() {
  return <BulkOperationScreen />;
}
