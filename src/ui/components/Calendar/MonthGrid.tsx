// =============================================================================
// FILE: src/ui/components/Calendar/MonthGrid.tsx
//
// Memoized month grid rendering week rows of `DayCell`s. Passes only primitive
// props and stable callbacks to every `DayCell` so single-day selection never
// re-renders unaffected cells.
// =============================================================================

import React, { memo } from 'react';
import { View } from 'react-native';
import {
  formatAccessibleDateLabel,
  isDateInRange,
  isRangeEnd,
  isRangeStart,
} from '../../../utils/calendarDate';
import { DayCell } from './DayCell';
import type { MonthGridProps } from './types';

export const MonthGrid = memo(function MonthGrid({
  matrix,
  todayIso,
  locale,
  mode,
  selectedDate,
  selectedRange,
  selectedDateSet,
  dayMarkerByDate,
  isDayDisabled,
  onDayPress,
  showEventCountBadge = true,
  styles,
  pageWidth,
  testID,
}: MonthGridProps) {
  const hasCompleteRange =
    mode === 'range' && selectedRange.startDate !== null && selectedRange.endDate !== null;

  return (
    <View
      style={[
        styles.monthPage,
        pageWidth !== undefined ? { width: pageWidth } : null,
      ]}
      testID={testID ?? `calendar-month-${matrix.monthKey}`}
    >
      <View style={styles.monthGrid}>
        {matrix.weeks.map((week, rowIndex) => (
          <View
            key={`${matrix.monthKey}-row-${rowIndex}`}
            style={styles.weekRow}
          >
            {week.map((cell) => {
              const isToday = cell.date === todayIso;
              const disabled = isDayDisabled(cell.date);
              const marker = dayMarkerByDate.get(cell.date);
              const eventCount = marker?.count ?? 0;

              let isSelected = false;
              let inRange = false;
              let rangeStart = false;
              let rangeEnd = false;

              if (mode === 'single') {
                isSelected = selectedDate === cell.date;
              } else if (mode === 'range') {
                rangeStart = isRangeStart(cell.date, selectedRange);
                rangeEnd = isRangeEnd(cell.date, selectedRange);
                inRange = hasCompleteRange && isDateInRange(cell.date, selectedRange);
                isSelected = rangeStart || rangeEnd;
              } else if (mode === 'multiple') {
                isSelected = selectedDateSet.has(cell.date);
              } else if (mode === 'readonly') {
                isSelected = selectedDate === cell.date;
              }

              const accessibilityLabel = formatAccessibleDateLabel(cell.date, locale, {
                isToday,
                isSelected,
                isInRange: inRange,
                isRangeStart: rangeStart,
                isRangeEnd: rangeEnd,
                isDisabled: disabled,
                eventCount,
              });

              return (
                <DayCell
                  key={cell.date}
                  date={cell.date}
                  day={cell.day}
                  isToday={isToday}
                  isSelected={isSelected}
                  isInRange={inRange}
                  isRangeStart={rangeStart}
                  isRangeEnd={rangeEnd}
                  isDisabled={disabled}
                  isOutsideMonth={cell.isOutsideMonth}
                  isWeekend={cell.isWeekend}
                  eventCount={eventCount}
                  dotColor1={marker?.dotColor1 ?? null}
                  dotColor2={marker?.dotColor2 ?? null}
                  dotColor3={marker?.dotColor3 ?? null}
                  showEventCountBadge={showEventCountBadge}
                  accessibilityLabel={accessibilityLabel}
                  onPress={onDayPress}
                  styles={styles}
                />
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
});
