// =============================================================================
// FILE: ChartToolbarMenuFeature.tsx
//
// Buttons and a menu for the chart toolbar. Pieces, in order:
// - ChartToolbarObjectsButton: the "layers" button that opens Objects (the list of drawings and
//   indicators on the chart).
// - ChartToolbarMoreButton: the three-dots "more" button.
// - ChartToolbarMoreActionSheet: the bottom sheet the "more" button opens, with Remove from
//   favorites, Trading calculator, Analytics and Specification (the symbol's trading details).
// The Chart screen passes the theme, icon color and what each tap should do.
// =============================================================================

// Imports: the fast button, icons, the shared bottom sheet and the layers icon.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { ActionSheet } from '../../../ui/components/ActionSheet';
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

// Props of the "more" menu: open or not, close, one callback per menu row, and the icon color.
type ChartToolbarMoreActionSheetProps = {
  onClose: () => void;
  onOpenAnalytics: () => void;
  onOpenBarReplay?: () => void;
  isReplayActive?: boolean;
  onOpenSpecification: () => void;
  onOpenTradingCalculator: () => void;
  onRemoveFromFavorites: () => void;
  textMutedColor: string;
  visible: boolean;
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

/**
 * The "more" menu as a bottom sheet in the MT5 style, sized to its content.
 */
export function ChartToolbarMoreActionSheet({
  onClose,
  onOpenAnalytics,
  onOpenBarReplay,
  isReplayActive = false,
  onOpenSpecification,
  onOpenTradingCalculator,
  onRemoveFromFavorites,
  textMutedColor,
  visible,
}: ChartToolbarMoreActionSheetProps) {
  return (
    <ActionSheet
      visible={visible}
      onClose={onClose}
      presentation="mt5Plain"
      showActionIcons
      detent="adaptive"
      instantOpen

      // The menu rows: each has a label, an icon and the action to run.
      actions={[
        ...(onOpenBarReplay
          ? [
              {
                label: isReplayActive ? 'Exit Bar Replay' : 'Bar Replay',
                icon: <Ionicons name="play-back-outline" size={20} color={textMutedColor} />,
                onPress: onOpenBarReplay,
              },
            ]
          : []),
        // Remove the current symbol from the favorites list.
        {
          label: 'Remove from favorites',
          icon: <Ionicons name="star" size={20} color={textMutedColor} />,
          onPress: onRemoveFromFavorites,
        },

        // Open the trading calculator.
        {
          label: 'Trading calculator',
          icon: <Ionicons name="calculator-outline" size={20} color={textMutedColor} />,
          onPress: onOpenTradingCalculator,
        },

        // Open analytics for the symbol.
        {
          label: 'Analytics',
          icon: <Ionicons name="analytics-outline" size={20} color={textMutedColor} />,
          onPress: onOpenAnalytics,
        },

        // Open the symbol specification (contract size, digits, trading hours and so on).
        {
          label: 'Specification',
          icon: <Ionicons name="clipboard-outline" size={20} color={textMutedColor} />,
          onPress: onOpenSpecification,
        },
      ]}
    />
  );
}
