// =============================================================================
// FILE: app/chart/indicators.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/indicators" (Technical Indicators
// List), opened from the chart menu so the user can browse and add technical
// indicators grouped into Trend, Oscillators, Volumes, and Bill Williams.
//
// Why it is structured this way:
// Using a thin route wrapper registers "/chart/indicators" in Expo Router while
// keeping the categorized indicator list, fast launch cover handoff, and
// navigation to Indicator Settings inside "src/features/chart/IndicatorsScreen".
// =============================================================================

// Import the IndicatorsScreen component that displays the categorized list of technical indicators.
import { IndicatorsScreen } from '../../src/features/chart/IndicatorsScreen';

// Default route component rendered by Expo Router when navigating to "/chart/indicators".
export default function IndicatorsRoute() {
  // Render the IndicatorsScreen component on screen.
  return <IndicatorsScreen />;
}
