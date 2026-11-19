// =============================================================================
// FILE: src/ui/theme/useTheme.ts
//
// What this file does in the UI (in simple words):
// Provides the `useTheme()` React hook that every screen and UI component calls
// (`const T = useTheme()`) to get the active Light (`GLight`) or Dark (`GDark`)
// visual color palette. When the user toggles the theme in the Sidebar Drawer
// or Settings, `useTheme()` automatically returns the new palette so the UI
// re-colors immediately.
// =============================================================================

import { useMemo } from 'react';
import { GDark, GLight, ThemeColors } from './glass';
import { useThemeMode } from '../../state/themeMode';

export type { ThemeColors };

/**
 * Returns the active UI color/token palette (`GLight` or `GDark`) so screens,
 * cards, texts, and charts automatically re-style when the user switches between
 * Light and Dark mode.
 *
 * Hidden/off-screen retained UI hosts pass `{ active: false }` so visible UI
 * (such as the sidebar drawer and active screen) paints the new theme on the
 * very first frame before hidden trees reconcile.
 */
export function useTheme(options?: { active?: boolean }): ThemeColors {
  const themeMode = useThemeMode(options);

  // Selects and memoizes the full Light (`GLight`) or Dark (`GDark`) UI token palette for component styles
  return useMemo(() => (themeMode === 'light' ? GLight : GDark), [themeMode]);
}
