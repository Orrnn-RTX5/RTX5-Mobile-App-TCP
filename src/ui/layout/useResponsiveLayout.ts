// =============================================================================
// FILE: src/ui/layout/useResponsiveLayout.ts
//
// What this file does in the UI (in simple words):
// React hook that subscribes to live window dimensions (`useWindowDimensions`)
// and device safe-area insets (`useSafeAreaInsets`), and returns the memoized
// responsive layout object from `resolveResponsiveLayout`.
//
// Where UI components use this hook:
//   - `AppHeader.tsx`: Reads `availableWidth` and `isShort` to tighten top/bottom
//     and horizontal header padding on narrow or landscape screens.
//   - `TradeScreen.tsx` & `HistoryScreen.tsx`: Passes the layout into
//     `shouldScrollTradingSummary(...)` so the account summary header scrolls
//     with the list instead of staying pinned when vertical space is tight or
//     accessibility font size is large.
//   - `SettingsEnterpriseComponents.tsx`: Uses `availableWidth` and `fontScale`
//     to switch `SettingsEnterpriseHeader` between a stacked compact header and
//     a 3-column wide row.
// =============================================================================

// Import `useMemo` so the returned layout object reference stays stable across renders when dimensions and insets have not changed.
import { useMemo } from 'react';

// Import `useWindowDimensions` to reactively read live app-window `width`, `height`, and OS accessibility `fontScale`.
import { useWindowDimensions } from 'react-native';

// Import `useSafeAreaInsets` to reactively read the device's `top`, `right`, `bottom`, and `left` safe-area insets.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import the pure responsive breakpoint and usable-space calculator.
import { resolveResponsiveLayout } from './responsiveLayout';

/** Recomputes when the app window, safe area, or system text size changes. */
export function useResponsiveLayout() {
  // Subscribe to current window width, height, and system text scale (automatically updates on rotation, split-screen resize, or font size change).
  const { width, height, fontScale } = useWindowDimensions();

  // Subscribe to current safe-area insets (notch, status bar, home indicator, and landscape side cutouts).
  const { top, right, bottom, left } = useSafeAreaInsets();

  // Memoize and return the derived layout metrics so consumer UI components only re-compute when a dimension, font scale, or inset value actually changes.
  return useMemo(
    () => resolveResponsiveLayout({ width, height, fontScale }, { top, right, bottom, left }),
    [width, height, fontScale, top, right, bottom, left],
  );
}
