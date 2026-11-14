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

// Import the full interactive candlestick/trading Chart screen from the chart feature module.
import { ChartScreen } from '../../src/features/chart/ChartScreen';

// Export the default route component required by Expo Router for the `/chart` tab.
export default function ChartRoute() {
  // Render the main ChartScreen component directly inside this tab slot.
  return <ChartScreen />;
}
