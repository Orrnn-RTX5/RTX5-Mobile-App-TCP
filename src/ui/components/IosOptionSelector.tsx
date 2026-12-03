// =============================================================================
// FILE: src/ui/components/IosOptionSelector.tsx
//
// A "pick one" control in the iPhone style.
//
// Closed, it is a single row: the chosen option on the left and a small down arrow on the right.
// Tapping the row opens it in place into a list of every option, with a tick next to the chosen
// one. Tapping an option chooses it and closes the list again; tapping the ticked option just
// closes the list.
//
// Used on iOS by the New Order screen (Market Execution, Buy Limit, Sell Limit, ...) and by the
// History screen (Orders, Positions, Deals, Deals & Orders).
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useCallback, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

import { FastPressable } from './FastPressable';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';

// One choice in the list.
export type IosOption<V extends string = string> = Readonly<{
  // What is given back when this option is chosen.
  value: V;

  // The text shown for it.
  label: string;

  // Its own text color (for example blue for buy orders, red for sell orders).
  color?: string;

  // A locked option is shown faded with a padlock and cannot be chosen.
  locked?: boolean;
}>;

export type IosOptionSelectorProps<V extends string = string> = Readonly<{
  options: readonly IosOption<V>[];
  value: V;
  onSelect: (value: V) => void;

  // Colors: normal option text, the arrow and padlock, and the tick.
  textColor: string;
  mutedColor: string;
  accentColor: string;

  // Prefix for the tap-timing labels, for example "orderTicket.orderType".
  latencyLabel: string;

  // Optional look overrides for the rows and their text.
  rowStyle?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  testID?: string;
}>;

/**
 * The closed row, or the open list. See the top of this file.
 */
export function IosOptionSelector<V extends string = string>({
  options,
  value,
  onSelect,
  textColor,
  mutedColor,
  accentColor,
  latencyLabel,
  rowStyle,
  textStyle,
  testID,
}: IosOptionSelectorProps<V>) {
  // True while the list of options is showing.
  const [open, setOpen] = useState(false);

  const selected = options.find((option) => option.value === value) ?? options[0];

  const handleToggle = useCallback(() => {
    setOpen((current) => !current);
  }, []);

  // Closed: one row with the chosen option and a down arrow.
  if (!open) {
    return (
      <FastPressable
        onPress={handleToggle}
        latencyLabel={`${latencyLabel}.open`}
        unstable_pressDelay={0}
        accessibilityRole="button"
        accessibilityLabel={selected?.label}
        accessibilityState={{ expanded: false }}
        testID={testID}
        style={[styles.row, rowStyle]}
      >
        <Text numberOfLines={1} style={[styles.label, { color: selected?.color ?? textColor }, textStyle]}>
          {selected?.label ?? ''}
        </Text>
        <Ionicons name="chevron-down" size={18} color={textColor} />
      </FastPressable>
    );
  }

  // Open: every option, with a tick on the chosen one.
  return (
    <View testID={testID}>
      {options.map((option) => {
        const isSelected = option.value === value;

        return (
          <FastPressable
            key={option.value}
            onPress={() => {
              // A locked option does nothing. The chosen one only closes the list.
              if (option.locked) return;
              if (!isSelected) onSelect(option.value);
              setOpen(false);
            }}
            latencyLabel={`${latencyLabel}.${option.value}`}
            unstable_pressDelay={0}
            disabled={option.locked}
            accessibilityRole="button"
            accessibilityLabel={option.locked ? `${option.label}. Locked` : option.label}
            accessibilityState={{ selected: isSelected, disabled: Boolean(option.locked) }}
            style={[styles.row, rowStyle, option.locked && styles.rowLocked]}
          >
            <Text numberOfLines={1} style={[styles.label, { color: option.color ?? textColor }, textStyle]}>
              {option.label}
            </Text>

            {isSelected ? (
              <Ionicons name="checkmark" size={22} color={accentColor} />
            ) : option.locked ? (
              <Ionicons name="lock-closed" size={14} color={mutedColor} />
            ) : null}
          </FastPressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // One row: text on the left, arrow / tick / padlock on the right.
  row: {
    minHeight: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
  },

  rowLocked: {
    opacity: 0.5,
  },

  label: {
    flexShrink: 1,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
  },
});
