// =============================================================================
// FILE: app/settings/charts.tsx
//
// What this file does (in simple words):
// Defines the Expo Router screen for "/settings/charts" ("Chart Schema &
// Colors"), which opens when the user taps the Charts appearance option from
// Settings. It lets the user preview changes on a live mini-chart, pick a color
// preset (Green on Black, Black on White, Yellow on Black, or Custom), and
// customize individual canvas and candlestick colors.
//
// Why it is structured this way:
// Re-exporting ChartPropertiesScreen directly keeps this route wrapper clean
// and lets both the Settings flow ("/settings/charts") and the Chart settings
// flow ("/chart/schema-colors" and its fast hosted overlay) share one single
// screen implementation without duplicating code.
// =============================================================================

// Import the shared ChartPropertiesScreen UI component from the settings features folder.
import { ChartPropertiesScreen } from '../../src/features/settings/ChartPropertiesScreen';

// Export ChartPropertiesScreen as the default route component so Expo Router displays it at "/settings/charts".
export default ChartPropertiesScreen;
