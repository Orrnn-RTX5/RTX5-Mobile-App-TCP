// =============================================================================
// FILE: index.ts
//
// Entry point of the indicator settings screen folder. The app route imports the screen from here.
// The folder holds the screen file (finds the indicator), the body file (all sections) and the
// styles file.
// =============================================================================

// The indicator settings screen.
/**
 * Public entry for IndicatorConfigScreen. Split for the 500-line ceiling:
 *   - `IndicatorConfigScreen.tsx`  — screen wrapper, meta resolution
 *   - `ConfigBody.tsx`             — inner body (parameters, style, levels, visualization)
 *   - `styles.ts`                  — co-located StyleSheet
 */
export { IndicatorConfigScreen } from './IndicatorConfigScreen';
