// =============================================================================
// FILE: app/chart/specification.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/specification" (Contract
// Specification), opened from the chart's "More" menu to display a symbol's
// trading rules (lot size limits, contract size, spread, swap rates, margin
// requirements) along with live market open/close status and trading hours.
//
// Why it is structured this way:
// Keeping this route file as a clean re-export registers "/chart/specification"
// in Expo Router while keeping all instrument metadata hooks, countdown timers,
// and UI layout inside ChartSpecificationScreen in "src/features/chart/".
// =============================================================================

// Import the ChartSpecificationScreen UI component from the chart features folder.
import { ChartSpecificationScreen } from '../../src/features/chart/ChartSpecificationScreen';

// Export ChartSpecificationScreen as the default route component so Expo Router displays it at "/chart/specification".
export default ChartSpecificationScreen;
