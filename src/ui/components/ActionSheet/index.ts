// =============================================================================
// FILE: src/ui/components/ActionSheet/index.ts
//
// What this file does (in simple words):
// Public barrel export for the global bottom ActionSheet UI component.
// Other screens and layout hosts import `{ ActionSheet }` from this folder,
// while the implementation is split across focused UI modules:
//   - `ActionSheet.tsx`                        — Bottom sheet UI component, animations, gestures, and JSX
//   - `styles.ts`                              — Dark & Light theme StyleSheet rules for all sheet variants
//   - `layout.ts`                              — Screen height, safe-area inset, and detent floor math for the UI
//   - `dismissTimer.ts`                        — Visual frame scheduler for smooth close and route handoff
//   - `retainedActionSheetVisualController.ts` — Instant touch-down/release native visibility controller
//   - `search.ts`                              — Search bar filtering for searchable action sheets
// =============================================================================

/**
 * Public entry for the global ActionSheet. Split for the 500-line ceiling:
 *   - `ActionSheet.tsx`   — component (JSX + behaviour)
 *   - `styles.ts`         — co-located StyleSheet for the component
 *   - `dismissTimer.ts`   — settle-frames dismiss helper
 */
// Re-export the main `ActionSheet` UI component so callers can import from `.../ActionSheet`.
export { ActionSheet, dismissTopmostOpenActionSheet } from './ActionSheet';
