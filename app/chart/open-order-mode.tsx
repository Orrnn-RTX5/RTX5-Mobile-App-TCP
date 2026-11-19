// =============================================================================
// FILE: app/chart/open-order-mode.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/open-order-mode" (Open Order Mode),
// opened from Chart Preferences so the user can choose how chart trade orders
// open: Regular, Risk Calculator, or One-Click trading.
//
// Why it is structured this way:
// Directly re-exporting ChartOpenOrderModeScreen gives Expo Router a route at
// "/chart/open-order-mode" while letting ChartConfigDestinationHost also mount
// the exact same screen component in fast hosted-overlay mode without duplicating
// any UI or preference-saving code.
// =============================================================================

// Import the ChartOpenOrderModeScreen UI component from the chart features folder.
import { ChartOpenOrderModeScreen } from '../../src/features/chart/ChartOpenOrderModeScreen';

// Export ChartOpenOrderModeScreen as the default route component so Expo Router displays it at "/chart/open-order-mode".
export default ChartOpenOrderModeScreen;
