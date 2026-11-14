// =============================================================================
// FILE: app/chart/indicator-level.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/indicator-level" (Indicator Level
// Editor), which opens when the user taps a horizontal level row (such as 30 or
// 70 on RSI) inside Indicator Settings to edit its value, description, color,
// line style, stroke width, or delete the level.
//
// Why it is structured this way:
// Providing a dedicated thin route wrapper keeps file-based routing in "app/"
// separate from the level editor UI and shared indicator edit store inside
// "src/features/chart/IndicatorLevelScreen".
// =============================================================================

// Import the IndicatorLevelScreen component that edits a single horizontal level of an indicator.
import { IndicatorLevelScreen } from '../../src/features/chart/IndicatorLevelScreen';

// Default route component rendered by Expo Router when navigating to "/chart/indicator-level".
export default function IndicatorLevelRoute() {
  // Render the IndicatorLevelScreen component on screen.
  return <IndicatorLevelScreen />;
}
