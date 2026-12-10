// =============================================================================
// FILE: ChartToolbarMenuFeature.tsx
//
// Buttons and a menu for the chart toolbar. Pieces, in order:
// - ChartToolbarObjectsButton: the "layers" button that opens Objects (the list of drawings and
//   indicators on the chart).
// - ChartToolbarMoreButton: the three-dots "more" button.
// The Chart screen passes the theme, icon color and what each tap should do.
// =============================================================================

// Imports: the fast button, icons, and the layers icon.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { TvLayers } from './ChartToolbarIcons';

// Props of the two toolbar buttons: theme, tap action and icon color.
type ChartToolbarObjectsButtonProps = {
  isDark: boolean;
  onPress: () => void;
  textMutedColor: string;
};

type ChartToolbarMoreButtonProps = {
  isDark: boolean;
  onPress: () => void;
  textMutedColor: string;
};

// Styles shared by light and dark mode.
const baseStyles = StyleSheet.create({
  // One toolbar slot that takes an equal share of the width, with a thin line on its left.
  toolbarSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderLeftWidth: 1,
  },

  // The small square button inside the slot.
  toolbarIconButton: {
    width: 26,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Color of the slot's left line in light mode, then in dark mode.
const lightStyles = StyleSheet.create({
  toolbarSlot: {
    borderLeftColor: 'rgba(0,0,0,0.08)',
  },
});

const darkStyles = StyleSheet.create({
  toolbarSlot: {
    borderLeftColor: 'rgba(255,255,255,0.08)',
  },
});

/**
 * Toolbar button with the layers icon. Tapping it opens Objects.
 */
export function ChartToolbarObjectsButton({
  isDark,
  onPress,
  textMutedColor,
}: ChartToolbarObjectsButtonProps) {
  // Pick the light or dark colors.
  const themeStyles = isDark ? darkStyles : lightStyles;

  return (
    <View style={[baseStyles.toolbarSlot, themeStyles.toolbarSlot]}>
      {/* The action runs on the first touch (press in) with no delay, for a fast feel. The touch
          area is a bit larger than the icon. */}
      <Pressable
        style={baseStyles.toolbarIconButton}
        onPressIn={onPress}
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <TvLayers color={textMutedColor} size={16} />
      </Pressable>
    </View>
  );
}

/**
 * Toolbar button with three vertical dots. Tapping it opens the "more" menu.
 */
export function ChartToolbarMoreButton({
  isDark,
  onPress,
  textMutedColor,
}: ChartToolbarMoreButtonProps) {
  const themeStyles = isDark ? darkStyles : lightStyles;

  return (
    <View style={[baseStyles.toolbarSlot, themeStyles.toolbarSlot]}>
      {/* Same fast button as above. */}
      <Pressable
        style={baseStyles.toolbarIconButton}
        onPressIn={onPress}
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Ionicons name="ellipsis-vertical" size={16} color={textMutedColor} />
      </Pressable>
    </View>
  );
}
