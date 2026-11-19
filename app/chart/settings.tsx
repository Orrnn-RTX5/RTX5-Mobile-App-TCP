// =============================================================================
// FILE: app/chart/settings.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/settings" (Chart Settings / Chart
// Preferences), giving the app a direct stack route to configure chart scale,
// color/price-source links, One-Click trading placement, visible chart lines,
// and price alerts.
//
// Why it is structured this way:
// Keeping this file as a thin re-export connects the "/chart/settings" URL in
// Expo Router directly to ChartSettingsScreen in "src/features/chart/", sharing
// the exact same UI used by "/chart/preferences" and ChartSettingsHost.
// =============================================================================

// Import the ChartSettingsScreen UI component from the chart features folder.
import { ChartSettingsScreen } from '../../src/features/chart/ChartSettingsScreen';

// Export ChartSettingsScreen as the default route component so Expo Router displays it at "/chart/settings".
export default ChartSettingsScreen;
