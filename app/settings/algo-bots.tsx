// =============================================================================
// FILE: app/settings/algo-bots.tsx
// PURPOSE: Expo Router Stack screen for Live Algo Bots (`/settings/algo-bots`).
//   Renders `AlgoBotsScreen` and navigates directly to `/settings/backtest-reports`
//   when the user opens backtest reports from the header action.
// =============================================================================

import { router, Stack } from 'expo-router';

import { AlgoBotsScreen } from '../../src/features/algo-bots';

/** Route component rendered by Expo Router for `/settings/algo-bots`. */
export default function AlgoBotsRoute() {
  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <AlgoBotsScreen
        onOpenBacktestReport={() => {
          router.push('/settings/backtest-reports');
        }}
      />
    </>
  );
}
