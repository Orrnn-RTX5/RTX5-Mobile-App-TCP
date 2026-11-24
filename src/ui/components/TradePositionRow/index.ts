// =============================================================================
// FILE: src/ui/components/TradePositionRow/index.ts
//
// What this file does in the UI (in simple words):
// Public barrel export for the `TradePositionRow` open-position card rendered
// inside the Trade tab list (`TradeScreen.tsx`).
// Keeps the component modular by splitting the UI across three focused files:
//   - `TradePositionRow.tsx` — Main position card UI (collapsed summary row,
//                              SL/TP pills, tap-to-expand 2x3 detail grid,
//                              swipe-to-reveal gesture, and live tick updates).
//   - `OverlayActions.tsx`   — Right-side slide-in circular icon drawer for
//                              quick trade actions (Close, Modify, New Order,
//                              Chart, Bulk Operations, Close Sell).
//   - `styles.ts`            — Co-located React Native StyleSheet rules for the
//                              card, expanded details grid, and swipe drawer.
// =============================================================================

/**
 * Public entry for TradePositionRow. Split for the 500-line ceiling:
 *   - `TradePositionRow.tsx`  — main row component + memo
 *   - `OverlayActions.tsx`    — swipe-to-reveal action drawer
 *   - `styles.ts`             — co-located StyleSheet
 */
// Re-export the memoized `TradePositionRow` UI component and single-open-row swipe coordinator for parent screens.
export { TradePositionRow, closeActiveTradeSwipeRow } from './TradePositionRow';
