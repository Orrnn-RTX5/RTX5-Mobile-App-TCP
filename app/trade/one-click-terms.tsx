// =============================================================================
// FILE: app/trade/one-click-terms.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/one-click-terms". Shows the One-Click
// Trading disclaimer and acceptance screen (One-Click Trading lets users place
// or close trades with a single tap without an extra confirmation ticket).
// =============================================================================

import { OneClickTermsScreen } from '../../src/features/trade/OneClickTermsScreen';

// Mounts the One-Click Trading terms and acceptance screen for this route.
export default function OneClickTermsRoute() {
  return <OneClickTermsScreen />;
}
