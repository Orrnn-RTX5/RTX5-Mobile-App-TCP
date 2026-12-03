// =============================================================================
// FILE: index.ts
//
// Entry point of the Price Alerts screen folder. Other code imports the screen from here.
// =============================================================================

/**
 * Public entry for PriceAlertsScreen:
 *   - `PriceAlertsScreen.tsx`  — main screen
 *   - `AlertRow.tsx`           — list row
 *   - `styles.ts`              — co-located StyleSheet
 *   - `alertParityModel.ts`    — domain types, parsers, and trigger evaluator
 *   - `alertActionDispatch.ts` — sound, local notification, and banner dispatch
 */
export { PriceAlertsScreen } from './PriceAlertsScreen';
export * from './alertParityModel';
export * from './alertActionDispatch';
