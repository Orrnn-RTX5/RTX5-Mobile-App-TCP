// =============================================================================
// FILE: app/(tabs)/chart.tsx
//
// What this file does (in simple words):
// This file is the Expo Router entry point for the "Chart" bottom tab
// (the URL path `/chart`).
//
// Why it is so small:
// In this app's architecture, route files inside `app/` act as thin connectors
// while the real screen UI, state, and business logic live inside `src/features/`.
// When the user switches to the Chart tab, Expo Router renders `ChartRoute`,
// which simply displays the main `ChartScreen` component.
// =============================================================================

import { memo } from 'react';
import { ChartScreen } from '../../src/features/chart/ChartScreen';
import { LazyTabGate } from '../../src/ui/components/RetainedRoutePrewarm';

const MemoChartScreen = memo(ChartScreen);

// Export the default route component required by Expo Router for the `/chart` tab.
export default function ChartRoute() {
  // Defer mounting the heavy Chart subtree until the tab is focused (stopping iOS 26
  // NativeTabs Frame-0 eager mount while letting ChartScreen manage WebView eviction).
  return (
    <LazyTabGate tabName="chart" evictOnMemoryWarning={false}>
      <MemoChartScreen />
    </LazyTabGate>
  );
}
