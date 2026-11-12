// =============================================================================
// FILE: index.ts
//
// Entry point of the Price Alerts screen folder. Other code imports the screen from here. The
// folder holds the screen, the alert row and the styles.
// =============================================================================

// The Price Alerts screen.
/**
 * Public entry for PriceAlertsScreen. Split for the 500-line ceiling:
 *   - `PriceAlertsScreen.tsx`  — main screen
 *   - `AlertRow.tsx`           — list row
 *   - `styles.ts`              — co-located StyleSheet
 */
export { PriceAlertsScreen } from './PriceAlertsScreen';
