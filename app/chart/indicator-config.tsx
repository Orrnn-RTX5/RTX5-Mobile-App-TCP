// =============================================================================
// FILE: app/chart/indicator-config.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/indicator-config" (Indicator
// Settings), which opens when the user taps an indicator in the Indicators list
// or edits an active chart indicator (configuring its parameters, line styles,
// horizontal levels, and timeframe visibility).
//
// Why it is structured this way:
// Wrapping IndicatorConfigScreen in a small route function gives Expo Router a
// clean default component for "/chart/indicator-config" without forwarding
// router props, while all indicator registry lookups and edit-store logic stay
// inside "src/features/chart/IndicatorConfigScreen".
// =============================================================================

// Import the IndicatorConfigScreen component that renders the MT5-style indicator settings UI.
import { IndicatorConfigScreen } from '../../src/features/chart/IndicatorConfigScreen';

// Default route component rendered by Expo Router when navigating to "/chart/indicator-config".
export default function IndicatorConfigRoute() {
  // Render the IndicatorConfigScreen component on screen.
  return <IndicatorConfigScreen />;
}
