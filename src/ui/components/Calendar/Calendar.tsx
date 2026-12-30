// =============================================================================
// FILE: src/ui/components/Calendar/Calendar.tsx
//
// Production-grade, composable React Native Calendar component supporting:
//   - Single date, Date range, Multi-date, and Read-only selection modes
//   - Virtualized horizontal month paging (`FlatList` with fixed `getItemLayout`
//     and bounded `windowSize={3}`)
//   - Smooth 60/120fps Reanimated 4 + Gesture Handler 3 Month Grid <-> Week Strip
//     collapse with zero vertical layout jump
//   - Light & Dark theme support (`useTheme` + `useIsDarkTheme`)
//   - VoiceOver / TalkBack accessibility, 44x44pt touch targets, Dynamic Type,
//     and OTA-safe subtle haptics
//   - Optional integrated `AgendaList` with loading/empty/error/offline states
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated as RNAnimated,
  Easing as RNEasing,
  FlatList,
  PanResponder,
  Platform,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';
import { FastPressable } from '../FastPressable';
import { useTheme } from '../../theme/useTheme';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useCalendar, type CalendarEvent } from '../../../hooks/useCalendar';
import {
  buildMonthMatrix,
  formatAccessibleDateLabel,
  getMonthKey,
  type IsoDateString,
  type YearMonth,
} from '../../../utils/calendarDate';
import {
  triggerCalendarNavigationHaptic,
  triggerCalendarSelectionHaptic,
} from './calendarHaptics';
import {
  CALENDAR_DAY_ROW_HEIGHT,
  CALENDAR_FIXED_MONTH_ROWS,
  makeCalendarStyles,
} from './styles';
import { CalendarHeader } from './CalendarHeader';
import { WeekdayRow } from './WeekdayRow';
import { MonthGrid } from './MonthGrid';
import { AgendaList } from './AgendaList';
import type { CalendarProps } from './types';

const COLLAPSE_DURATION_MS = 220;
const COLLAPSE_SWIPE_THRESHOLD_PX = 28;

type CalendarAnimatedViewportProps = {
  isWeekCollapsed: boolean;
  expandedGridHeight: number;
  collapsedTranslateY: number;
  viewportStyle: StyleProp<ViewStyle>;
  children: React.ReactNode;
};

const CalendarReanimatedViewport = memo(function CalendarReanimatedViewport({
  isWeekCollapsed,
  expandedGridHeight,
  collapsedTranslateY,
  viewportStyle,
  children,
}: CalendarAnimatedViewportProps) {
  const collapseProgress = useSharedValue(isWeekCollapsed ? 1 : 0);
  const expandedHeightSV = useSharedValue(expandedGridHeight);
  const collapsedOffsetSV = useSharedValue(collapsedTranslateY);

  useEffect(() => {
    expandedHeightSV.value = expandedGridHeight;
  }, [expandedGridHeight, expandedHeightSV]);

  useEffect(() => {
    collapsedOffsetSV.value = collapsedTranslateY;
  }, [collapsedOffsetSV, collapsedTranslateY]);

  useEffect(() => {
    collapseProgress.value = withTiming(isWeekCollapsed ? 1 : 0, {
      duration: COLLAPSE_DURATION_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [isWeekCollapsed, collapseProgress]);

  useEffect(() => () => {
    cancelAnimation(collapseProgress);
    cancelAnimation(expandedHeightSV);
    cancelAnimation(collapsedOffsetSV);
  }, [collapseProgress, collapsedOffsetSV, expandedHeightSV]);

  const animatedViewportStyle = useAnimatedStyle(() => {
    const progress = collapseProgress.value;
    const height =
      expandedHeightSV.value + (CALENDAR_DAY_ROW_HEIGHT - expandedHeightSV.value) * progress;
    return { height };
  });

  const animatedGridTrackStyle = useAnimatedStyle(() => {
    const progress = collapseProgress.value;
    return {
      transform: [{ translateY: collapsedOffsetSV.value * progress }],
    };
  });

  return (
    <Animated.View style={[viewportStyle, animatedViewportStyle]}>
      <Animated.View style={animatedGridTrackStyle}>{children}</Animated.View>
    </Animated.View>
  );
});

const CalendarLegacyAndroidViewport = memo(function CalendarLegacyAndroidViewport({
  isWeekCollapsed,
  expandedGridHeight,
  collapsedTranslateY,
  viewportStyle,
  children,
}: CalendarAnimatedViewportProps) {
  const heightAnim = useRef(
    new RNAnimated.Value(isWeekCollapsed ? CALENDAR_DAY_ROW_HEIGHT : expandedGridHeight),
  ).current;
  const translateYAnim = useRef(
    new RNAnimated.Value(isWeekCollapsed ? collapsedTranslateY : 0),
  ).current;

  useEffect(() => {
    const targetHeight = isWeekCollapsed ? CALENDAR_DAY_ROW_HEIGHT : expandedGridHeight;
    const targetTranslateY = isWeekCollapsed ? collapsedTranslateY : 0;
    const anim = RNAnimated.parallel([
      RNAnimated.timing(heightAnim, {
        toValue: targetHeight,
        duration: COLLAPSE_DURATION_MS,
        easing: RNEasing.out(RNEasing.cubic),
        useNativeDriver: false,
      }),
      RNAnimated.timing(translateYAnim, {
        toValue: targetTranslateY,
        duration: COLLAPSE_DURATION_MS,
        easing: RNEasing.out(RNEasing.cubic),
        useNativeDriver: true,
      }),
    ]);
    anim.start();
    return () => {
      anim.stop();
    };
  }, [collapsedTranslateY, expandedGridHeight, heightAnim, isWeekCollapsed, translateYAnim]);

  return (
    <RNAnimated.View style={[viewportStyle, { height: heightAnim }]}>
      <RNAnimated.View style={{ transform: [{ translateY: translateYAnim }] }}>
        {children}
      </RNAnimated.View>
    </RNAnimated.View>
  );
});

function CalendarCollapsibleViewport(props: CalendarAnimatedViewportProps) {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <CalendarLegacyAndroidViewport {...props} />;
  }
  return <CalendarReanimatedViewport {...props} />;
}

function CalendarInner<TEvent extends CalendarEvent = CalendarEvent>(
  props: CalendarProps<TEvent>,
) {
  const {
    enableHorizontalPaging = true,
    collapsible = true,
    showTodayButton = true,
    showAgenda = false,
    showEventCountBadge = true,
    enableHaptics = true,
    onEventPress,
    renderEventItem,
    todayLabel = 'Today',
    agendaTitle,
    emptyAgendaTitle,
    emptyAgendaSubtitle,
    offlineBannerText,
    style,
    testID = 'calendar-root',
    ...hookOptions
  } = props;

  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeCalendarStyles(T, isDark), [T, isDark]);
  const { width: windowWidth } = useWindowDimensions();

  const calendar = useCalendar<TEvent>({
    defaultEventColor: T.accent,
    ...hookOptions,
  });

  // Measure the actual card width dynamically (never module-scope Dimensions.get).
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);
  const handleCardLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.floor(event.nativeEvent.layout.width);
    if (nextWidth > 0) {
      setMeasuredWidth((prev) => (prev === nextWidth ? prev : nextWidth));
    }
  }, []);

  const pageWidth = measuredWidth > 0 ? measuredWidth : Math.max(280, Math.floor(windowWidth - 32));

  // ── Month Grid <-> Collapsible Week Strip transition dimensions ─────────
  const expandedRowCount = calendar.fixedSixRows
    ? CALENDAR_FIXED_MONTH_ROWS
    : calendar.activeMonthMatrix.rowCount;
  const expandedGridHeight = expandedRowCount * CALENDAR_DAY_ROW_HEIGHT;
  const collapsedTranslateY = -calendar.activeWeekRowIndex * CALENDAR_DAY_ROW_HEIGHT;

  // ── Horizontal virtualized FlatList month pager sync ─────────────────────
  const pagerRef = useRef<FlatList<YearMonth>>(null);
  const lastProgrammaticIndexRef = useRef<number>(calendar.activeMonthPageIndex);

  useEffect(() => {
    if (!enableHorizontalPaging || calendar.isWeekCollapsed) {
      lastProgrammaticIndexRef.current = calendar.activeMonthPageIndex;
      return;
    }
    if (lastProgrammaticIndexRef.current !== calendar.activeMonthPageIndex) {
      lastProgrammaticIndexRef.current = calendar.activeMonthPageIndex;
      pagerRef.current?.scrollToIndex({
        index: calendar.activeMonthPageIndex,
        animated: true,
      });
    }
  }, [calendar.activeMonthPageIndex, calendar.isWeekCollapsed, enableHorizontalPaging]);

  const getMonthItemLayout = useCallback(
    (_data: ArrayLike<YearMonth> | null | undefined, index: number) => ({
      length: pageWidth,
      offset: pageWidth * index,
      index,
    }),
    [pageWidth],
  );

  const monthKeyExtractor = useCallback(
    (item: YearMonth) => getMonthKey(item.year, item.month),
    [],
  );

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (pageWidth <= 0) return;
      const rawIndex = Math.round(event.nativeEvent.contentOffset.x / pageWidth);
      const boundedIndex = Math.max(0, Math.min(calendar.monthPages.length - 1, rawIndex));
      const targetMonth = calendar.monthPages[boundedIndex];
      if (!targetMonth) return;
      lastProgrammaticIndexRef.current = boundedIndex;
      if (
        targetMonth.year !== calendar.activeMonth.year ||
        targetMonth.month !== calendar.activeMonth.month
      ) {
        triggerCalendarNavigationHaptic(enableHaptics);
        calendar.goToMonth(targetMonth);
      }
    },
    [calendar, enableHaptics, pageWidth],
  );

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number }) => {
      pagerRef.current?.scrollToOffset({
        offset: info.index * pageWidth,
        animated: false,
      });
    },
    [pageWidth],
  );

  // ── Interaction callbacks with subtle OTA-safe haptics ───────────────────
  const handleDayPress = useCallback(
    (date: IsoDateString) => {
      triggerCalendarSelectionHaptic(enableHaptics);
      calendar.selectDate(date);
    },
    [calendar.selectDate, enableHaptics],
  );

  const handlePrevious = useCallback(() => {
    triggerCalendarNavigationHaptic(enableHaptics);
    if (calendar.isWeekCollapsed) {
      calendar.goToPreviousWeek();
    } else {
      calendar.goToPreviousMonth();
    }
  }, [
    calendar.goToPreviousMonth,
    calendar.goToPreviousWeek,
    calendar.isWeekCollapsed,
    enableHaptics,
  ]);

  const handleNext = useCallback(() => {
    triggerCalendarNavigationHaptic(enableHaptics);
    if (calendar.isWeekCollapsed) {
      calendar.goToNextWeek();
    } else {
      calendar.goToNextMonth();
    }
  }, [
    calendar.goToNextMonth,
    calendar.goToNextWeek,
    calendar.isWeekCollapsed,
    enableHaptics,
  ]);

  const handleTodayPress = useCallback(() => {
    triggerCalendarNavigationHaptic(enableHaptics);
    calendar.goToToday();
  }, [calendar.goToToday, enableHaptics]);

  const handleToggleViewMode = useCallback(() => {
    triggerCalendarNavigationHaptic(enableHaptics);
    calendar.toggleViewMode();
  }, [calendar.toggleViewMode, enableHaptics]);

  const useLegacyAndroidCalendarGesture =
    Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe();
  const calendarCollapseStateRef = useRef({
    collapsible,
    isWeekCollapsed: calendar.isWeekCollapsed,
    handleToggleViewMode,
  });
  calendarCollapseStateRef.current = {
    collapsible,
    isWeekCollapsed: calendar.isWeekCollapsed,
    handleToggleViewMode,
  };

  // Pure RN Core PanResponder on legacy Android (< 103) so `<GestureDetector>` never
  // invokes RNGH `useAnimatedGesture` -> `Reanimated.useSharedValue` / `useEvent`
  // (`RTX5-MOBILE-4E`).
  const legacyCollapsePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          calendarCollapseStateRef.current.collapsible && Math.abs(gestureState.dy) >= 10,
        onPanResponderRelease: (_evt, gestureState) => {
          const cur = calendarCollapseStateRef.current;
          if (!cur.collapsible) return;
          if (gestureState.dy <= -COLLAPSE_SWIPE_THRESHOLD_PX && !cur.isWeekCollapsed) {
            cur.handleToggleViewMode();
          } else if (gestureState.dy >= COLLAPSE_SWIPE_THRESHOLD_PX && cur.isWeekCollapsed) {
            cur.handleToggleViewMode();
          }
        },
      }),
    [],
  );

  // Vertical swipe handle gesture for collapsing/expanding Month <-> Week strip.
  const collapseHandleGesture = useMemo(() => {
    if (useLegacyAndroidCalendarGesture) {
      return null;
    }
    const pan = Gesture.Pan();
    if (typeof pan.runOnJS === 'function') {
      pan.runOnJS(true);
    }
    if (typeof pan.activeOffsetY === 'function') {
      pan.activeOffsetY([-10, 10]);
    }
    if (typeof pan.onEnd === 'function') {
      pan.onEnd((evt: { translationY: number }) => {
        if (!collapsible) return;
        if (evt.translationY <= -COLLAPSE_SWIPE_THRESHOLD_PX && !calendar.isWeekCollapsed) {
          handleToggleViewMode();
        } else if (evt.translationY >= COLLAPSE_SWIPE_THRESHOLD_PX && calendar.isWeekCollapsed) {
          handleToggleViewMode();
        }
      });
    }
    return pan;
  }, [calendar.isWeekCollapsed, collapsible, handleToggleViewMode, useLegacyAndroidCalendarGesture]);

  const renderMonthPage = useCallback(
    ({ item }: ListRenderItemInfo<YearMonth>) => {
      const isActive =
        item.year === calendar.activeMonth.year && item.month === calendar.activeMonth.month;
      const matrix = isActive
        ? calendar.activeMonthMatrix
        : buildMonthMatrix(item.year, item.month, {
            weekStartsOn: calendar.weekStartsOn,
            fixedSixRows: calendar.fixedSixRows,
          });

      return (
        <MonthGrid
          matrix={matrix}
          todayIso={calendar.todayIso}
          locale={calendar.locale}
          mode={calendar.mode}
          selectedDate={calendar.mode === 'readonly' ? calendar.focusedDate : calendar.selectedDate}
          selectedRange={calendar.selectedRange}
          selectedDateSet={calendar.selectedDateSet}
          dayMarkerByDate={calendar.dayMarkerByDate}
          isDayDisabled={calendar.isDayDisabled}
          onDayPress={handleDayPress}
          showEventCountBadge={showEventCountBadge}
          styles={styles}
          pageWidth={pageWidth}
        />
      );
    },
    [
      calendar.activeMonth.month,
      calendar.activeMonth.year,
      calendar.activeMonthMatrix,
      calendar.dayMarkerByDate,
      calendar.fixedSixRows,
      calendar.focusedDate,
      calendar.isDayDisabled,
      calendar.locale,
      calendar.mode,
      calendar.selectedDate,
      calendar.selectedDateSet,
      calendar.selectedRange,
      calendar.todayIso,
      calendar.weekStartsOn,
      handleDayPress,
      pageWidth,
      showEventCountBadge,
      styles,
    ],
  );

  // Build readable agenda header title reflecting the active selection mode.
  const resolvedAgendaTitle = useMemo(() => {
    if (agendaTitle) return agendaTitle;
    if (calendar.mode === 'range' && calendar.selectedRange.startDate) {
      const startLabel = formatAccessibleDateLabel(calendar.selectedRange.startDate, calendar.locale);
      if (
        calendar.selectedRange.endDate &&
        calendar.selectedRange.endDate !== calendar.selectedRange.startDate
      ) {
        const endLabel = formatAccessibleDateLabel(calendar.selectedRange.endDate, calendar.locale);
        return `${startLabel} – ${endLabel}`;
      }
      return startLabel;
    }
    if (calendar.mode === 'multiple' && calendar.selectedDates.length > 1) {
      return `${calendar.selectedDates.length} selected dates`;
    }
    const target =
      calendar.mode === 'single'
        ? (calendar.selectedDate ?? calendar.focusedDate)
        : calendar.focusedDate;
    return formatAccessibleDateLabel(target, calendar.locale, {
      isToday: target === calendar.todayIso,
    });
  }, [
    agendaTitle,
    calendar.focusedDate,
    calendar.locale,
    calendar.mode,
    calendar.selectedDate,
    calendar.selectedDates.length,
    calendar.selectedRange.endDate,
    calendar.selectedRange.startDate,
    calendar.todayIso,
  ]);

  const usePagedList = enableHorizontalPaging && !calendar.isWeekCollapsed;

  return (
    <View style={[styles.container, style]} testID={testID}>
      <View onLayout={handleCardLayout} style={styles.calendarCard}>
        <CalendarHeader
          monthLabel={calendar.activeMonthLabel}
          canGoPrevious={
            calendar.isWeekCollapsed ? calendar.canGoPreviousWeek : calendar.canGoPreviousMonth
          }
          canGoNext={
            calendar.isWeekCollapsed ? calendar.canGoNextWeek : calendar.canGoNextMonth
          }
          onPrevious={handlePrevious}
          onNext={handleNext}
          onTodayPress={handleTodayPress}
          showTodayButton={showTodayButton}
          todayLabel={todayLabel}
          viewMode={calendar.viewMode}
          collapsible={collapsible}
          onToggleViewMode={handleToggleViewMode}
          styles={styles}
          iconColor={T.textSub}
          testID={`${testID}-header`}
        />

        <WeekdayRow
          labels={calendar.weekdayLabels}
          styles={styles}
          testID={`${testID}-weekdays`}
        />

        <CalendarCollapsibleViewport
          isWeekCollapsed={calendar.isWeekCollapsed}
          expandedGridHeight={expandedGridHeight}
          collapsedTranslateY={collapsedTranslateY}
          viewportStyle={styles.pagerViewport}
        >
          {usePagedList ? (
            <FlatList
              ref={pagerRef}
              horizontal
              pagingEnabled
              keyboardShouldPersistTaps="always"
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              bounces={false}
              data={calendar.monthPages}
              keyExtractor={monthKeyExtractor}
              renderItem={renderMonthPage}
              getItemLayout={getMonthItemLayout}
              initialScrollIndex={calendar.activeMonthPageIndex}
              initialNumToRender={1}
              maxToRenderPerBatch={2}
              windowSize={3}
              removeClippedSubviews={false}
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustContentInsets={false}
              onMomentumScrollEnd={handleMomentumScrollEnd}
              onScrollToIndexFailed={handleScrollToIndexFailed}
              testID={`${testID}-month-pager`}
            />
          ) : (
            <MonthGrid
              matrix={calendar.activeMonthMatrix}
              todayIso={calendar.todayIso}
              locale={calendar.locale}
              mode={calendar.mode}
              selectedDate={
                calendar.mode === 'readonly' ? calendar.focusedDate : calendar.selectedDate
              }
              selectedRange={calendar.selectedRange}
              selectedDateSet={calendar.selectedDateSet}
              dayMarkerByDate={calendar.dayMarkerByDate}
              isDayDisabled={calendar.isDayDisabled}
              onDayPress={handleDayPress}
              showEventCountBadge={showEventCountBadge}
              styles={styles}
            />
          )}
        </CalendarCollapsibleViewport>

        {collapsible ? (
          useLegacyAndroidCalendarGesture || !collapseHandleGesture ? (
            <View {...legacyCollapsePanResponder.panHandlers}>
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel={
                  calendar.isWeekCollapsed ? 'Expand calendar to month view' : 'Collapse calendar to week view'
                }
                accessibilityState={{ expanded: !calendar.isWeekCollapsed }}
                onPress={handleToggleViewMode}
                style={styles.collapseHandleArea}
                testID={`${testID}-collapse-handle`}
              >
                <View style={styles.collapseHandleBar} />
              </FastPressable>
            </View>
          ) : (
            <GestureDetector gesture={collapseHandleGesture}>
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel={
                  calendar.isWeekCollapsed ? 'Expand calendar to month view' : 'Collapse calendar to week view'
                }
                accessibilityState={{ expanded: !calendar.isWeekCollapsed }}
                onPress={handleToggleViewMode}
                style={styles.collapseHandleArea}
                testID={`${testID}-collapse-handle`}
              >
                <View style={styles.collapseHandleBar} />
              </FastPressable>
            </GestureDetector>
          )
        ) : null}
      </View>

      {showAgenda ? (
        <AgendaList
          title={resolvedAgendaTitle}
          events={calendar.selectedDayEvents}
          status={calendar.status}
          isLoading={calendar.isLoading}
          isRefreshing={calendar.isRefreshing}
          isOffline={calendar.isOffline}
          error={calendar.error}
          timezone={calendar.timezone}
          locale={calendar.locale}
          onEventPress={onEventPress}
          onRetry={calendar.retry}
          onRefresh={calendar.refresh}
          renderEventItem={renderEventItem}
          emptyTitle={emptyAgendaTitle}
          emptySubtitle={emptyAgendaSubtitle}
          offlineBannerText={offlineBannerText}
          styles={styles}
          iconColor={T.textSub}
          accentColor={T.accent}
          testID={`${testID}-agenda`}
        />
      ) : null}
    </View>
  );
}

export const Calendar = memo(CalendarInner) as typeof CalendarInner;
