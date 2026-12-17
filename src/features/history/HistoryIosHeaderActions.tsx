// =============================================================================
// FILE: src/features/history/HistoryIosHeaderActions.tsx
//
// The icon on the right of the "History" title in the iPhone look. Android does not use
// this file (there the same controls are a row inside the list, with four tabs).
//
// History filter (a clock): opens the date filter. Sort By is the "..." on the list band,
// not an icon in this bar.
//
// The icon has no background, like the rest of the iPhone look. It fires when the finger
// is lifted, like the other buttons in iOS top bars.
//
// Used by HistoryScreen.tsx, which owns the action.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { FastPressable } from '../../ui/components/FastPressable';

// Full 44pt/44dp touch target (Apple HIG & Material) so the top-right clock button
// opens History Filter reliably on the first tap without parent-bounds clipping.
const BUTTON_SIZE = 44;

const FILTER_BUTTON_HIT_SLOP = { top: 10, bottom: 10, left: 10, right: 12 } as const;

/**
 * Width of the button. The History screen gives this number to the top bar, so
 * both of the bar's side slots get this width and the title stays in the middle.
 */
export const HISTORY_IOS_HEADER_ACTIONS_WIDTH = BUTTON_SIZE;

export const HistoryIosHeaderActions = memo(function HistoryIosHeaderActions({
  color,
  filterLabel,
  onFilter,
}: {
  // Icon color (the top bar's text color).
  color: string;

  // Name read out by screen readers for the button.
  filterLabel: string;

  // Opens the date filter.
  onFilter: () => void;
}) {
  return (
    <View style={styles.row}>
      {/* History filter (the date range). */}
      <FastPressable
        onPress={onFilter}
        activateOnPressIn={Platform.OS !== 'ios'}
        activateOnTouchStart={Platform.OS !== 'ios'}
        latencyLabel="history.range.open"
        unstable_pressDelay={0}
        hitSlop={FILTER_BUTTON_HIT_SLOP}
        accessibilityRole="button"
        accessibilityLabel={filterLabel}
        testID="history-ios-header-filter"
        style={styles.button}
      >
        <Ionicons name="time-outline" size={22} color={color} />
      </FastPressable>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
