// =============================================================================
// FILE: app/chart/analytics.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/analytics" (Chart Analytics),
// opened from the chart's "More" menu to show a symbol's performance snapshot,
// daily price range, high-margin requirement windows, trading signals, upcoming
// economic events, and market news.
//
// Why it is structured this way:
// Keeping this route file as a thin re-export lets Expo Router register the
// "/chart/analytics" URL while keeping all live quote/candle subscriptions,
// calculations, and card layouts neatly organized in ChartAnalyticsScreen.
// =============================================================================

// Import the ChartAnalyticsScreen UI component from the chart features folder.
import { ChartAnalyticsScreen } from '../../src/features/chart/ChartAnalyticsScreen';

// Export ChartAnalyticsScreen as the default route component so Expo Router displays it at "/chart/analytics".
export default ChartAnalyticsScreen;
