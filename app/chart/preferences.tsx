// =============================================================================
// FILE: app/chart/preferences.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/preferences" (Chart Preferences),
// where the user configures chart appearance, scale controls, One-Click trading
// panel placement, on-chart display switches (OHLC, grid, trade levels, trade
// history), and price alerts.
//
// Why it is structured this way:
// Re-exporting ChartPreferencesScreen (an alias of ChartSettingsScreen) keeps
// the "app/chart/" route layer minimal so navigating directly to
// "/chart/preferences" renders the exact same screen used by ChartSettingsHost.
// =============================================================================

// Import the ChartPreferencesScreen UI component from the chart features folder.
import { ChartPreferencesScreen } from '../../src/features/chart/ChartPreferencesScreen';

// Export ChartPreferencesScreen as the default route component so Expo Router displays it at "/chart/preferences".
export default ChartPreferencesScreen;
