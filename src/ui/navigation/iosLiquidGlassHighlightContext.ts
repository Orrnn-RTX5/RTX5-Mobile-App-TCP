// ============================================================================
// FILE: src/ui/navigation/iosLiquidGlassHighlightContext.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a lightweight React Context carrying each tab slot's index and a
//   120Hz Reanimated SharedValue (`highlightedIndexShared`) from
//   `IosLiquidGlassTabBar` down to `FastTabVisualItem` in `app/(tabs)/_layout.tsx`.
//
//   Because React Native Fabric ignores `setNativeProps` style arrays on iOS,
//   driving each tab's active (blue + filled icon) vs inactive layer opacity
//   from `highlightedIndexShared` via `useAnimatedStyle` guarantees instant,
//   100%-reliable live blue highlighting directly underneath the moving Liquid
//   Glass droplet while the user drags across tabs without lifting their finger.
// ============================================================================

import { createContext } from 'react';
import type { SharedValue } from 'react-native-reanimated';

export type IosLiquidGlassTabSlotHighlightValue = {
  /** Zero-based slot index (0..N-1) for this tab inside the iOS Liquid Glass bar. */
  slotIndex: number;
  /**
   * 120Hz UI-thread Reanimated SharedValue holding the tab index currently
   * highlighted in active blue — tracks both the committed tab at rest and
   * the live hovered tab beneath the Liquid Glass droplet while dragging.
   */
  highlightedIndexShared: SharedValue<number>;
};

export const IosLiquidGlassTabSlotHighlightContext =
  createContext<IosLiquidGlassTabSlotHighlightValue | null>(null);
