// =============================================================================
// FILE: src/ui/navigation/IosLiquidGlassFastTabLayers.tsx
//
// 120Hz UI-thread active/inactive layer switcher for the iOS Liquid Glass tab
// bar. Isolated into its own module so `app/(tabs)/_layout.tsx` never eagerly
// imports `react-native-reanimated` on Android Frame 0 (`RTX5-MOBILE-3X` /
// `RTX5-MOBILE-3W`).
// =============================================================================

import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import type { IosLiquidGlassTabSlotHighlightValue } from './iosLiquidGlassHighlightContext';

export const IosLiquidGlassFastTabLayers = memo(function IosLiquidGlassFastTabLayers({
  slotHighlight,
  inlineLabels,
  inactiveContent,
  activeContent,
}: {
  slotHighlight: IosLiquidGlassTabSlotHighlightValue;
  inlineLabels: boolean;
  inactiveContent: ReactNode;
  activeContent: ReactNode;
}) {
  const { slotIndex, highlightedIndexShared } = slotHighlight;

  const inactiveLayerAnimatedStyle = useAnimatedStyle(
    () => ({
      opacity: highlightedIndexShared.value === slotIndex ? 0 : 1,
    }),
    [highlightedIndexShared, slotIndex],
  );

  const activeLayerAnimatedStyle = useAnimatedStyle(
    () => ({
      opacity: highlightedIndexShared.value === slotIndex ? 1 : 0,
    }),
    [highlightedIndexShared, slotIndex],
  );

  return (
    <View
      collapsable={false}
      pointerEvents="none"
      style={styles.tabVisualItemRoot}
    >
      <Animated.View
        collapsable={false}
        pointerEvents="none"
        style={[
          styles.tabVisualItemLayer,
          inlineLabels && styles.tabVisualItemLayerLandscape,
          inactiveLayerAnimatedStyle,
        ]}
      >
        {inactiveContent}
      </Animated.View>
      <Animated.View
        collapsable={false}
        pointerEvents="none"
        style={[
          styles.tabVisualItemLayer,
          inlineLabels && styles.tabVisualItemLayerLandscape,
          activeLayerAnimatedStyle,
        ]}
      >
        {activeContent}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  tabVisualItemRoot: {
    width: '100%',
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    position: 'relative',
  },
  tabVisualItemLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  tabVisualItemLayerLandscape: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 2,
  },
});
