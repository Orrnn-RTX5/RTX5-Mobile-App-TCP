// =============================================================================
// FILE: app/chart/indicator-line-style.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/indicator-line-style" (Indicator
// Line Style Editor), which opens when the user taps one of an indicator's
// plotted lines (such as a Moving Average line or MACD's main/signal line) in
// Indicator Settings to choose its color, solid/dashed/dotted style, and width.
//
// Why it is structured this way:
// A minimal route wrapper function maps the "/chart/indicator-line-style" URL
// in Expo Router while keeping all color-palette, preview, and edit-store code
// inside "src/features/chart/IndicatorLineStyleScreen".
// =============================================================================

// Import the IndicatorLineStyleScreen component that edits the visual appearance of one indicator line.
import { IndicatorLineStyleScreen } from '../../src/features/chart/IndicatorLineStyleScreen';

// Default route component rendered by Expo Router when navigating to "/chart/indicator-line-style".
export default function IndicatorLineStyleRoute() {
  // Render the IndicatorLineStyleScreen component on screen.
  return <IndicatorLineStyleScreen />;
}
