// =============================================================================
// FILE: app/chart/schema-colors.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/schema-colors" (Chart Schema &
// Colors), where the user can preview changes on a live mini-chart, choose
// preset color schemes (such as Green on Black or Black on White), customize
// individual chart element colors, and adjust chart display options.
//
// Why it is structured this way:
// Re-exporting the shared ChartPropertiesScreen component from
// "src/features/settings/" lets both the Chart Preferences flow
// ("/chart/schema-colors" and its fast hosted overlay) and the main Settings
// flow share one single implementation without duplicating code.
// =============================================================================

// Import the shared ChartPropertiesScreen UI component from the settings features folder.
import { ChartPropertiesScreen } from '../../src/features/settings/ChartPropertiesScreen';

// Export ChartPropertiesScreen as the default route component so Expo Router displays it at "/chart/schema-colors".
export default ChartPropertiesScreen;
