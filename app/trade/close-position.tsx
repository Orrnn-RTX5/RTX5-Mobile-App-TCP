// =============================================================================
// FILE: app/trade/close-position.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/close-position". Renders the screen used
// to fully or partially close a single open trading position at the current
// market price.
// =============================================================================

import { ClosePositionScreen } from '../../src/features/trade/ClosePositionScreen';

// Mounts the single-position close screen directly for this route.
export default function ClosePositionRoute() {
  return <ClosePositionScreen />;
}
