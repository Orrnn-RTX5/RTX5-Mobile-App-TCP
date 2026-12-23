// =============================================================================
// FILE: src/ui/components/Calendar/CalendarHeader.tsx
//
// Memoized calendar header with localized Month/Year title, 44x44pt prev/next
// controls, optional "Today" quick-jump pill, and optional Month/Week collapse
// toggle. Strictly uses `FastPressable` and shared typography/theme tokens.
// =============================================================================

import React, { memo } from 'react';
import { Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable } from '../FastPressable';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../theme/typography';
import type { CalendarHeaderProps } from './types';

export const CalendarHeader = memo(function CalendarHeader({
  monthLabel,
  canGoPrevious,
  canGoNext,
  onPrevious,
  onNext,
  onTodayPress,
  showTodayButton = true,
  todayLabel = 'Today',
  viewMode = 'month',
  collapsible = false,
  onToggleViewMode,
  previousAccessibilityLabel,
  nextAccessibilityLabel,
  styles,
  iconColor,
  testID = 'calendar-header',
}: CalendarHeaderProps) {
  const isCollapsed = viewMode === 'week';
  const prevLabel = previousAccessibilityLabel ?? (isCollapsed ? 'Previous week' : 'Previous month');
  const nextLabel = nextAccessibilityLabel ?? (isCollapsed ? 'Next week' : 'Next month');

  return (
    <View style={styles.headerRow} testID={testID}>
      <View style={styles.headerTitleGroup}>
        {collapsible && onToggleViewMode ? (
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel={`${monthLabel}. ${isCollapsed ? 'Expand to month view' : 'Collapse to week view'}`}
            accessibilityState={{ expanded: !isCollapsed }}
            onPress={onToggleViewMode}
            style={({ pressed }) => [
              styles.headerTitleButton,
              pressed && styles.navButtonPressed,
            ]}
            testID={`${testID}-title-toggle`}
          >
            <Text
              accessibilityRole="header"
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
              numberOfLines={1}
              style={styles.headerTitle}
              testID={`${testID}-month-label`}
            >
              {monthLabel}
            </Text>
            <Ionicons
              name={isCollapsed ? 'chevron-down' : 'chevron-up'}
              size={16}
              color={iconColor}
              style={{ marginLeft: 4 }}
            />
          </FastPressable>
        ) : (
          <View style={styles.headerTitleButton}>
            <Text
              accessibilityRole="header"
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
              numberOfLines={1}
              style={styles.headerTitle}
              testID={`${testID}-month-label`}
            >
              {monthLabel}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.headerActions}>
        {showTodayButton && onTodayPress ? (
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel={`Jump to ${todayLabel}`}
            onPress={onTodayPress}
            style={({ pressed }) => [
              styles.todayPill,
              pressed && styles.navButtonPressed,
            ]}
            testID={`${testID}-today-button`}
          >
            <Text
              allowFontScaling
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
              numberOfLines={1}
              style={styles.todayPillText}
            >
              {todayLabel}
            </Text>
          </FastPressable>
        ) : null}

        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={prevLabel}
          accessibilityState={{ disabled: !canGoPrevious }}
          disabled={!canGoPrevious}
          onPress={onPrevious}
          style={({ pressed }) => [
            styles.navButton,
            !canGoPrevious && styles.navButtonDisabled,
            pressed && canGoPrevious && styles.navButtonPressed,
          ]}
          testID={`${testID}-prev-button`}
        >
          <Ionicons name="chevron-back" size={18} color={iconColor} />
        </FastPressable>

        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={nextLabel}
          accessibilityState={{ disabled: !canGoNext }}
          disabled={!canGoNext}
          onPress={onNext}
          style={({ pressed }) => [
            styles.navButton,
            !canGoNext && styles.navButtonDisabled,
            pressed && canGoNext && styles.navButtonPressed,
          ]}
          testID={`${testID}-next-button`}
        >
          <Ionicons name="chevron-forward" size={18} color={iconColor} />
        </FastPressable>
      </View>
    </View>
  );
});
