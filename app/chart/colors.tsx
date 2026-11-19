// =============================================================================
// FILE: app/chart/colors.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/colors" (Chart Colors), where the
// user can customize individual colors for candles (uptrend and downtrend),
// hollow candles, bars, and price lines, saving those choices into a "Custom"
// chart color scheme in user preferences.
//
// Why it is structured this way:
// Keeping this file as a simple re-export registers the "/chart/colors" stack
// screen in Expo Router (with its header configured in "app/_layout.tsx") while
// keeping the color palette picker and preference-saving logic inside
// ChartColorsScreen in "src/features/chart/".
// =============================================================================

// Import the ChartColorsScreen UI component from the chart features folder.
import { ChartColorsScreen } from '../../src/features/chart/ChartColorsScreen';

// Export ChartColorsScreen as the default route component so Expo Router displays it at "/chart/colors".
export default ChartColorsScreen;
