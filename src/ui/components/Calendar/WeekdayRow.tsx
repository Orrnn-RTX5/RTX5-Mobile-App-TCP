// =============================================================================
// FILE: src/ui/components/Calendar/WeekdayRow.tsx
//
// Memoized 7-column localized weekday header row supporting configurable week
// start day (Sunday or Monday) and Dynamic Type scaling.
// =============================================================================

import React, { memo } from 'react';
import { Text, View } from 'react-native';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../theme/typography';
import type { WeekdayRowProps } from './types';

export const WeekdayRow = memo(function WeekdayRow({
  labels,
  styles,
  testID = 'calendar-weekday-row',
}: WeekdayRowProps) {
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={styles.weekdayRow}
      testID={testID}
    >
      {labels.map((item) => {
        const isWeekend = item.dayOfWeek === 0 || item.dayOfWeek === 6;
        return (
          <View key={`weekday-${item.dayOfWeek}`} style={styles.weekdayCell}>
            <Text
              accessibilityLabel={item.long}
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              numberOfLines={1}
              style={[
                styles.weekdayText,
                isWeekend && styles.weekdayWeekendText,
              ]}
            >
              {item.short}
            </Text>
          </View>
        );
      })}
    </View>
  );
});
