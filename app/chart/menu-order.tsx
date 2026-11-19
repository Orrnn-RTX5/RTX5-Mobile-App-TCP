// =============================================================================
// FILE: app/chart/menu-order.tsx
//
// What this file does:
// Defines the Expo Router screen for "/chart/menu-order" ("Order of menu items"
// inside chart settings), providing the dedicated screen shell and back header
// for chart menu ordering.
//
// Why it is structured this way:
// Keeping this route file as a direct re-export registers "/chart/menu-order"
// in Expo Router while keeping all screen layout and theme styling inside
// ChartMenuOrderScreen in "src/features/chart/".
// =============================================================================

// Import the ChartMenuOrderScreen UI component from the chart features folder.
import { ChartMenuOrderScreen } from '../../src/features/chart/ChartMenuOrderScreen';

// Export ChartMenuOrderScreen as the default route component so Expo Router displays it at "/chart/menu-order".
export default ChartMenuOrderScreen;
