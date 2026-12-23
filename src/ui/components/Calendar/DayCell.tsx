// =============================================================================
// FILE: src/ui/components/Calendar/DayCell.tsx
//
// High-performance leaf calendar day cell wrapped in `React.memo`.
// Accepts strictly primitive props + a stable `onPress(date)` handler so
// tapping a day only re-renders the previously selected cell and the newly
// selected cell (2 cells out of 42 instead of the entire month grid).
// =============================================================================

import React, { memo, useCallback } from 'react';
import { Text, View } from 'react-native';
import { FastPressable } from '../FastPressable';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../theme/typography';
import type { DayCellProps } from './types';

export const DayCell = memo(function DayCell({
  date,
  day,
  isToday,
  isSelected,
  isInRange,
  isRangeStart,
  isRangeEnd,
  isDisabled,
  isOutsideMonth,
  isWeekend,
  eventCount,
  dotColor1,
  dotColor2,
  dotColor3,
  showEventCountBadge,
  accessibilityLabel,
  onPress,
  styles,
  testID,
}: DayCellProps) {
  const handlePress = useCallback(() => {
    if (isDisabled) return;
    onPress(date);
  }, [date, isDisabled, onPress]);

  const isEndpoint = isRangeStart || isRangeEnd;
  const isEmphasizedSelection = isSelected || isEndpoint;
  const isMultiDayRange = isInRange && !(isRangeStart && isRangeEnd);
  const showFullRangeFill = isMultiDayRange && !isRangeStart && !isRangeEnd;
  const showRightHalfFill = isMultiDayRange && isRangeStart && !isRangeEnd;
  const showLeftHalfFill = isMultiDayRange && isRangeEnd && !isRangeStart;
  const showCountBadge = showEventCountBadge && eventCount > 3 && !isOutsideMonth;
  const showDots = eventCount > 0 && !showCountBadge;

  return (
    <View style={styles.dayCellSlot}>
      {showFullRangeFill ? <View pointerEvents="none" style={styles.rangeFillFull} /> : null}
      {showRightHalfFill ? <View pointerEvents="none" style={styles.rangeFillRightHalf} /> : null}
      {showLeftHalfFill ? <View pointerEvents="none" style={styles.rangeFillLeftHalf} /> : null}

      <FastPressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{
          selected: isEmphasizedSelection,
          disabled: isDisabled,
        }}
        disabled={isDisabled}
        hitSlop={2}
        onPress={handlePress}
        style={({ pressed }) => [
          styles.dayButton,
          isToday && !isEmphasizedSelection && styles.dayButtonToday,
          isEmphasizedSelection && styles.dayButtonSelected,
          pressed && !isDisabled && styles.dayButtonPressed,
        ]}
        testID={testID ?? `calendar-day-${date}`}
      >
        <Text
          allowFontScaling
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
          numberOfLines={1}
          style={[
            styles.dayText,
            isWeekend && !isOutsideMonth && styles.dayTextWeekend,
            isOutsideMonth && styles.dayTextOutsideMonth,
            isInRange && !isEmphasizedSelection && styles.dayTextInRange,
            isToday && !isEmphasizedSelection && styles.dayTextToday,
            isDisabled && styles.dayTextDisabled,
            isEmphasizedSelection && styles.dayTextSelected,
          ]}
        >
          {day}
        </Text>

        {showDots ? (
          <View pointerEvents="none" style={styles.eventIndicatorRow}>
            {dotColor1 !== null ? (
              <View
                key="dot-1"
                style={[
                  styles.eventDot,
                  isEmphasizedSelection
                    ? styles.eventDotOnSelected
                    : { backgroundColor: dotColor1 },
                ]}
              />
            ) : null}
            {dotColor2 !== null ? (
              <View
                key="dot-2"
                style={[
                  styles.eventDot,
                  isEmphasizedSelection
                    ? styles.eventDotOnSelected
                    : { backgroundColor: dotColor2 },
                ]}
              />
            ) : null}
            {dotColor3 !== null ? (
              <View
                key="dot-3"
                style={[
                  styles.eventDot,
                  isEmphasizedSelection
                    ? styles.eventDotOnSelected
                    : { backgroundColor: dotColor3 },
                ]}
              />
            ) : null}
          </View>
        ) : null}

        {showCountBadge ? (
          <View
            pointerEvents="none"
            style={[
              styles.eventCountBadge,
              isEmphasizedSelection && styles.eventCountBadgeSelected,
            ]}
          >
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              style={styles.eventCountBadgeText}
            >
              {eventCount > 9 ? '9+' : String(eventCount)}
            </Text>
          </View>
        ) : null}
      </FastPressable>
    </View>
  );
});
