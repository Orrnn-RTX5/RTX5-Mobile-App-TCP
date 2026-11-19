// =============================================================================
// FILE: app/trade/modify-position.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/modify-position". Renders the screen
// where traders edit the Stop Loss (SL) and Take Profit (TP) protection prices
// on an existing open position.
// =============================================================================

import { ModifyPositionScreen } from '../../src/features/trade/ModifyPositionScreen';

// Mounts the position Stop Loss / Take Profit editor screen for this route.
export default function ModifyPositionRoute() {
  return <ModifyPositionScreen />;
}
