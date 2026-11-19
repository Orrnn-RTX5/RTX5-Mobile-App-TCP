// =============================================================================
// FILE: app/trade/close-by.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Expo Router route entry for "/trade/close-by". Renders the Close By screen
// where traders can close two opposite open positions on the same symbol
// (a BUY and a SELL) against each other to save spread cost.
// =============================================================================

import { Stack } from 'expo-router';
import { CloseByScreen } from '../../src/features/trade/CloseByScreen';

// Mounts the Close By screen and keeps the navigation header title centered.
export default function CloseByRoute() {
  return (
    <>
      <Stack.Screen options={{ headerTitleAlign: 'center' }} />
      <CloseByScreen />
    </>
  );
}
