// =============================================================================
// FILE: app/chart/price-source.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/price-source" (Price Source),
// opened from Chart Preferences so the user can choose whether the chart plots
// the live Bid (sell) price stream or the live Ask (buy) price stream.
//
// Why it is structured this way:
// Directly re-exporting ChartPriceSourceScreen registers "/chart/price-source"
// as a navigable route while allowing ChartConfigDestinationHost to reuse the
// exact same component in fast hosted-overlay mode.
// =============================================================================

// Import the ChartPriceSourceScreen UI component from the chart features folder.
import { ChartPriceSourceScreen } from '../../src/features/chart/ChartPriceSourceScreen';

// Export ChartPriceSourceScreen as the default route component so Expo Router displays it at "/chart/price-source".
export default ChartPriceSourceScreen;
