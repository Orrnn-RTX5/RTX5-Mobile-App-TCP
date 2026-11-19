// =============================================================================
// FILE: src/features/trade/TradeScreen/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Barrel export for the TradeScreen folder so the rest of the app can import
// `TradeScreen` from a clean folder path without knowing its internal file split.
// =============================================================================

/**
 * Public entry for the Trade tab. Split for the 500-line ceiling:
 *   - `TradeScreen.tsx`     — main screen
 *   - `SummaryHeader.tsx`   — live floating Profit/Loss + balance/equity/margin header
 *   - `styles.ts`           — co-located StyleSheet
 */
// Re-export the main Trade tab screen component.
export { TradeScreen } from './TradeScreen';
