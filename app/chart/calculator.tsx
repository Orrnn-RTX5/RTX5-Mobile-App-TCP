// =============================================================================
// FILE: app/chart/calculator.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/calculator" (Trading Calculator),
// opened from the chart's "More" menu so the user can simulate a Buy or Sell
// trade (lot size, entry price, and close price) and preview required margin,
// free margin, spread, swap, pip value, and projected profit or loss.
//
// Why it is structured this way:
// This route file acts as a lightweight entry point for Expo Router while all
// live market data hooks, server margin/profit calculations, and UI rendering
// live inside ChartTradingCalculatorScreen in "src/features/chart/".
// =============================================================================

// Import the ChartTradingCalculatorScreen UI component from the chart features folder.
import { ChartTradingCalculatorScreen } from '../../src/features/chart/ChartTradingCalculatorScreen';

// Export ChartTradingCalculatorScreen as the default route component so Expo Router displays it at "/chart/calculator".
export default ChartTradingCalculatorScreen;
