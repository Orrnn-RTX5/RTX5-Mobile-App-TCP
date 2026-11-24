// =============================================================================
// FILE: app/settings/backtest-reports.tsx
// PURPOSE: Expo Router Stack screen for Backtest Reports & 2D Optimization
//   Heatmap viewer (`/settings/backtest-reports`).
// =============================================================================

import { Stack, useLocalSearchParams } from 'expo-router';

import { BacktestReportViewerScreen } from '../../src/features/algo-bots';

/** Route component rendered by Expo Router for `/settings/backtest-reports`. */
export default function BacktestReportsRoute() {
  const { reportId } = useLocalSearchParams<{ reportId?: string }>();
  const initialReportId = typeof reportId === 'string' && reportId.trim() ? reportId.trim() : undefined;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <BacktestReportViewerScreen initialReportId={initialReportId} />
    </>
  );
}
