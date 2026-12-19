// =============================================================================
// FILE: src/ui/components/LightweightCalendar.tsx
//
// WHAT THIS FILE DOES (in simple words):
// A tiny, zero-dependency themed month calendar component that replaces the
// heavy `react-native-calendars` (+ transitive `lodash` + `xdate`, ~4.5 MB JS)
// dependency while preserving the exact same props, visual polish, dark/light
// theming, minDate/maxDate clamping, selected-date marking, and UTC midnight
// `onDayPress` payload (`dateString`, `day`, `month`, `year`, `timestamp`).
// =============================================================================

import React, { memo, useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable } from './FastPressable';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../theme/typography';
import {
  CALENDAR_MONTH_NAMES,
  CALENDAR_WEEKDAY_LABELS,
  buildCalendarMonthGrid,
  formatIsoDate,
  isIsoDateDisabled,
  parseIsoDateParts,
  shiftCalendarMonth,
  type CalendarCell,
  type LightweightCalendarDay,
} from './lightweightCalendarUtils';

export {
  buildCalendarMonthGrid,
  formatIsoDate,
  isIsoDateDisabled,
  parseIsoDateParts,
  shiftCalendarMonth,
  type CalendarCell,
  type LightweightCalendarDay,
};

export interface LightweightCalendarMarking {
  selected?: boolean;
  selectedColor?: string;
  selectedTextColor?: string;
  marked?: boolean;
  dotColor?: string;
  disabled?: boolean;
}

export interface LightweightCalendarTheme {
  backgroundColor?: string;
  calendarBackground?: string;
  textSectionTitleColor?: string;
  selectedDayBackgroundColor?: string;
  selectedDayTextColor?: string;
  todayTextColor?: string;
  dayTextColor?: string;
  textDisabledColor?: string;
  monthTextColor?: string;
  arrowColor?: string;
}

export interface LightweightCalendarProps {
  current?: string;
  minDate?: string;
  maxDate?: string;
  markedDates?: Record<string, LightweightCalendarMarking>;
  onDayPress?: (day: LightweightCalendarDay) => void;
  theme?: LightweightCalendarTheme;
}

function getTodayIsoLocal(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export const LightweightCalendar = memo(function LightweightCalendar({
  current,
  minDate,
  maxDate,
  markedDates,
  onDayPress,
  theme,
}: LightweightCalendarProps) {
  const todayIso = useMemo(getTodayIsoLocal, []);
  const initialParts = useMemo(
    () => parseIsoDateParts(current) ?? parseIsoDateParts(todayIso)!,
    [current, todayIso],
  );

  const [displayMonth, setDisplayMonth] = useState<{ year: number; month: number }>(() => ({
    year: initialParts.year,
    month: initialParts.month,
  }));

  useEffect(() => {
    const parsed = parseIsoDateParts(current);
    if (!parsed) return;
    setDisplayMonth((prev) =>
      prev.year === parsed.year && prev.month === parsed.month
        ? prev
        : { year: parsed.year, month: parsed.month },
    );
  }, [current]);

  const weeks = useMemo(
    () => buildCalendarMonthGrid(displayMonth.year, displayMonth.month),
    [displayMonth.year, displayMonth.month],
  );

  const calendarBg = theme?.calendarBackground ?? theme?.backgroundColor ?? 'transparent';
  const monthTextColor = theme?.monthTextColor ?? theme?.dayTextColor ?? '#0F172A';
  const sectionTitleColor = theme?.textSectionTitleColor ?? theme?.textDisabledColor ?? '#64748B';
  const dayTextColor = theme?.dayTextColor ?? '#0F172A';
  const disabledTextColor = theme?.textDisabledColor ?? '#94A3B8';
  const arrowColor = theme?.arrowColor ?? '#2563EB';
  const todayTextColor = theme?.todayTextColor ?? arrowColor;
  const selectedBgDefault = theme?.selectedDayBackgroundColor ?? arrowColor;
  const selectedTextDefault = theme?.selectedDayTextColor ?? '#FFFFFF';

  const monthTitle = `${CALENDAR_MONTH_NAMES[displayMonth.month - 1]} ${displayMonth.year}`;

  return (
    <View style={[styles.container, { backgroundColor: calendarBg }]}>
      <View style={styles.header}>
        <FastPressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          hitSlop={10}
          onPress={() => setDisplayMonth((prev) => shiftCalendarMonth(prev.year, prev.month, -1))}
          style={styles.arrowButton}
        >
          <Ionicons name="chevron-back" size={18} color={arrowColor} />
        </FastPressable>

        <Text
          style={[styles.monthText, { color: monthTextColor }]}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
        >
          {monthTitle}
        </Text>

        <FastPressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          hitSlop={10}
          onPress={() => setDisplayMonth((prev) => shiftCalendarMonth(prev.year, prev.month, 1))}
          style={styles.arrowButton}
        >
          <Ionicons name="chevron-forward" size={18} color={arrowColor} />
        </FastPressable>
      </View>

      <View style={styles.weekRow}>
        {CALENDAR_WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.dayCell}>
            <Text
              style={[styles.weekdayText, { color: sectionTitleColor }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            >
              {label}
            </Text>
          </View>
        ))}
      </View>

      {weeks.map((week, rowIndex) => (
        <View key={`${displayMonth.year}-${displayMonth.month}-${rowIndex}`} style={styles.weekRow}>
          {week.map((cell) => {
            const marking = markedDates?.[cell.dateString];
            const isDisabled =
              !cell.inCurrentMonth ||
              Boolean(marking?.disabled) ||
              isIsoDateDisabled(cell.dateString, minDate, maxDate);
            const isSelected = Boolean(marking?.selected) && cell.inCurrentMonth;
            const isToday = cell.dateString === todayIso && cell.inCurrentMonth;

            const circleBg = isSelected
              ? (marking?.selectedColor ?? selectedBgDefault)
              : 'transparent';
            const textColor = isSelected
              ? (marking?.selectedTextColor ?? selectedTextDefault)
              : isDisabled
                ? disabledTextColor
                : isToday
                  ? todayTextColor
                  : dayTextColor;

            return (
              <View key={cell.dateString} style={styles.dayCell}>
                <FastPressable
                  accessibilityRole="button"
                  accessibilityLabel={cell.dateString}
                  accessibilityState={{ disabled: isDisabled, selected: isSelected }}
                  disabled={isDisabled}
                  onPress={() => {
                    if (isDisabled || !onDayPress) return;
                    onDayPress({
                      dateString: cell.dateString,
                      day: cell.day,
                      month: cell.month,
                      year: cell.year,
                      timestamp: cell.timestamp,
                    });
                  }}
                  style={[
                    styles.dayButton,
                    isSelected && { backgroundColor: circleBg },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
                    style={[
                      styles.dayText,
                      { color: textColor },
                      (isSelected || isToday) && styles.dayTextEmphasized,
                      !cell.inCurrentMonth && styles.outsideMonthText,
                    ]}
                  >
                    {cell.day}
                  </Text>
                  {marking?.marked && cell.inCurrentMonth ? (
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: marking.dotColor ?? (isSelected ? selectedTextDefault : arrowColor) },
                      ]}
                    />
                  ) : null}
                </FastPressable>
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
  arrowButton: {
    minWidth: 32,
    minHeight: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthText: {
    flexShrink: 1,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  weekRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dayCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
  },
  weekdayText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    paddingBottom: 4,
  },
  dayButton: {
    minWidth: 34,
    minHeight: 34,
    paddingHorizontal: 4,
    paddingVertical: 2,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },
  dayTextEmphasized: {
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  outsideMonthText: {
    opacity: 0.35,
  },
  dot: {
    position: 'absolute',
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
  },
});
