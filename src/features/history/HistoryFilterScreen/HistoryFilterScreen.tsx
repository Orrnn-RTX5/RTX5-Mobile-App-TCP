// =============================================================================
// FILE: HistoryFilterScreen.tsx
//
// What this file does:
// The History Filter screen. The user opens it from the History tab to choose which dates of
// trading history to show.
//
// What the user sees and can do:
// - A top bar with a back arrow and the title "History Filter", and a short intro line.
// - A list of periods ("All time", "Today", "Last week", ... "Custom"). Tapping a period saves it
//   and goes straight back to History.
// - Tapping "Custom" opens a calendar card: month arrows, weekday names and a grid of days. The
//   user taps a start day and an end day (future days cannot be picked). The chosen dates show
//   under the calendar, and an "Apply Custom Range" button at the bottom saves them.
//
// Where the choice goes: it is saved in the user preferences store (the period name, or the custom
// start/end times plus a readable label). The History screens read it from there.
//
// The screen can run in two ways: as a normal route, or "hosted" (drawn on top of the History tab
// by the filter host and kept ready in the background for a fast open). It uses the date helpers
// in dateUtils and the styles in styles.
// =============================================================================

// The app's own fast button, used under the usual name "Pressable". It reacts to taps sooner than
// the built-in one.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

// React, screen building blocks, icons, navigation, safe-area sizes (space taken by the notch and
// system bars), translations, saved user settings, colors and the local helpers.
/**
 * History Feature UI: HistoryFilterScreen
 *
 * Provides an interactive calendar and preset toggle interface for explicitly
 * defining the time window of historical trades to pull from the backend.
 */
import React, { useState, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen, SCREEN_H_PAD } from '../../../ui/components/Screen';
import { useTranslation } from '../../../i18n/useTranslation';
import { useUserPreferences } from '../../../state/userPreferences';
import { useTheme } from '../../../ui/theme/useTheme';
import { safeRouterBack } from '../../../utils/navigation';
import {
  PRESETS,
  fromDateKey,
  formatLocalizedDate,
  formatMonthYear,
  getDaysInMonth,
  getFirstDayOfMonth,
  getWeekdayLabels,
  toDateKey,
} from './dateUtils';
import { makeHistoryFilterStyles } from './styles';
import { resolveEffectiveHistoryDateRange } from '../historyDateRange';

/**
 * Options for the screen. All are only used when the screen is hosted on top of History:
 * "hostedActive" says whether it is the visible layer right now, and "onHostedBack" closes it.
 */
export type HistoryFilterScreenProps = Readonly<{
  /** When true, shown from HistoryFilterHost over the History tab. */
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

type CalendarDayDescriptor = {
  day: number;
  key: string;
  label: string;
};

type DayCellProps = {
  year: number;
  month: number;
  day: number;
  label: string;
  isFuture: boolean;
  isToday: boolean;
  selected: boolean;
  inRange: boolean;
  isRangeStart: boolean;
  isRangeEnd: boolean;
  s: ReturnType<typeof makeHistoryFilterStyles>;
  onDayPress: (year: number, month: number, day: number) => void;
};

const DayCell = React.memo(function DayCell({
  year,
  month,
  day,
  label,
  isFuture,
  isToday,
  selected,
  inRange,
  isRangeStart,
  isRangeEnd,
  s,
  onDayPress,
}: DayCellProps) {
  const handlePress = useCallback(() => {
    onDayPress(year, month, day);
  }, [day, month, onDayPress, year]);

  return (
    <Pressable
      style={[
        s.calCell,
        inRange && s.calCellInRange,
        isRangeStart && s.calCellRangeStart,
        isRangeEnd && s.calCellRangeEnd,
      ]}
      onPress={handlePress}
      disabled={isFuture}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{
        disabled: isFuture,
        selected,
      }}
    >
      <View
        style={[
          s.calDayCircle,
          selected && s.calDaySelected,
          isToday && !selected && s.calDayToday,
        ]}
      >
        <Text
          style={[
            s.calDayText,
            selected && s.calDayTextSelected,
            isToday && !selected && s.calDayTextToday,
            inRange && s.calDayTextInRange,
            isFuture && s.calDayTextDisabled,
          ]}
        >
          {day}
        </Text>
      </View>
    </Pressable>
  );
});

/**
 * The History Filter screen component (see the file header for what it shows).
 */
export function HistoryFilterScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: HistoryFilterScreenProps = {}) {
  // "t" translates a text into the user's language; "language" is used to format dates.
  const { t, language } = useTranslation();

  // Read the saved filter (period name and custom start/end) and the functions that change it.
  // Each line subscribes to one value, so the screen only redraws when that value changes.
  const historyRange = useUserPreferences((s) => s.historyRange);
  const historyFromMs = useUserPreferences((s) => s.historyFromMs);
  const historyToMs = useUserPreferences((s) => s.historyToMs);
  const setHistoryRange = useUserPreferences((s) => s.setHistoryRange);
  const setHistoryDateRange = useUserPreferences((s) => s.setHistoryDateRange);

  // A hidden, pre-built copy of this screen does not need to follow theme changes at once.
  const themeActive = !hosted || hostedActive;
  const T = useTheme({ active: themeActive });

  // Space used by the notch and system bars, so content is not hidden under them.
  const insets = useSafeAreaInsets();

  // Screen width and the user's text size setting.
  const { width: viewportWidth, fontScale } = useWindowDimensions();
  const contentWidth = viewportWidth - insets.left - insets.right;

  // On narrow screens or with large text, show the start and end date boxes under each other
  // instead of side by side.
  const stackDateFields = contentWidth < 360 || fontScale > 1.2;

  // Build the styles for the current colors. useMemo remembers a calculated value and only
  // recalculates it when the listed inputs change (here: when the theme changes).
  const s = useMemo(() => makeHistoryFilterStyles(T), [T]);

  // The real start/end times of the saved filter (presets are worked out from today's date).
  const initialRange = useMemo(
    () => resolveEffectiveHistoryDateRange(historyRange, historyFromMs, historyToMs),
    [historyRange, historyFromMs, historyToMs],
  );

  // Which month the calendar opens on: the saved start date, or today when there is none.
  const initialCalendarDate = useMemo(
    () => (initialRange.fromMs == null ? new Date() : new Date(initialRange.fromMs)),
    [initialRange.fromMs],
  );

  // The saved start and end as "YYYY-MM-DD" keys, so the calendar can mark them as chosen.
  const initialStartDate = useMemo(
    () =>
      initialRange.fromMs == null
        ? null
        : toDateKey(
            initialCalendarDate.getFullYear(),
            initialCalendarDate.getMonth(),
            initialCalendarDate.getDate(),
          ),
    [initialRange.fromMs, initialCalendarDate],
  );

  const initialEndDate = useMemo(() => {
    if (initialRange.toMs == null) return null;
    const date = new Date(initialRange.toMs);
    return toDateKey(date.getFullYear(), date.getMonth(), date.getDate());
  }, [initialRange.toMs]);

  // Open with the calendar showing when the saved filter is a custom range. A saved custom range
  // is stored under its date label, which is not one of the preset names.
  const initialCustomMode =
    historyRange === 'Custom' || !PRESETS.includes(historyRange);

  // useRef is a box that keeps a value between redraws without causing a redraw. These hold the
  // scroll view, the calendar's position in it, and whether to scroll to the calendar once it has
  // been drawn.
  const scrollRef = useRef<ScrollView>(null);
  const calendarOffset = useRef(0);
  const revealCalendarOnLayout = useRef(initialCustomMode);

  // useState is a value the screen remembers; changing it redraws the screen. These hold the month
  // shown in the calendar, whether the calendar is open, and the chosen start and end days.
  const [calYear, setCalYear] = useState(initialCalendarDate.getFullYear());
  const [calMonth, setCalMonth] = useState(initialCalendarDate.getMonth());
  const [isCustom, setIsCustom] = useState(initialCustomMode);
  const [startDate, setStartDate] = useState<string | null>(initialStartDate);
  const [endDate, setEndDate] = useState<string | null>(initialEndDate);

  // Weekday names and the month title in the user's language.
  const weekdayLabels = useMemo(() => getWeekdayLabels(language), [language]);
  const monthLabel = useMemo(
    () => formatMonthYear(calYear, calMonth, language),
    [calYear, calMonth, language],
  );

  // Today's date, taken once when the screen opens, and its "YYYY-MM-DD" key.
  const todayDate = useMemo(() => new Date(), []);
  const today = useMemo(() => {
    return toDateKey(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate(),
    );
  }, [todayDate]);

  // The "next month" arrow only works until the current month (there is no future history).
  const canNavigateNextMonth =
    calYear < todayDate.getFullYear() ||
    (calYear === todayDate.getFullYear() && calMonth < todayDate.getMonth());

  // "Custom" shows as selected while the calendar is open or when a custom range is saved.
  const customPresetSelected =
    isCustom || historyRange === 'Custom' || !PRESETS.includes(historyRange);

  // Leaves the screen.
  const handleBack = useCallback(() => {
    // Shown on top of History by the host: let the host hide it.
    if (hosted && onHostedBack) {
      onHostedBack();
      return;
    }

    // Opened as a normal route: go back, or to the History tab if there is no screen to go back
    // to.
    safeRouterBack(router, '/(tabs)/history');
  }, [hosted, onHostedBack]);

  // Runs when the user taps a period in the list.
  const handlePresetPress = useCallback((preset: string) => {
    // The user tapped "Custom": open the calendar instead of saving anything.
    if (preset === 'Custom') {
      // True when the saved filter is a normal period (not a custom range).
      const startingFromPreset =
        PRESETS.includes(historyRange) && historyRange !== 'Custom';

      // If the calendar is not open yet, scroll to it as soon as it has been drawn.
      revealCalendarOnLayout.current = !isCustom;

      // The calendar is already open: just scroll down to it.
      if (isCustom) {
        scrollRef.current?.scrollTo({ y: calendarOffset.current, animated: true });
      }

      setIsCustom(true);

      // Coming from a normal period: start with an empty selection on the current month. (When a
      // custom range is already saved, its days stay selected.)
      if (startingFromPreset && !isCustom) {
        setStartDate(null);
        setEndDate(null);
        setCalYear(todayDate.getFullYear());
        setCalMonth(todayDate.getMonth());
      }

      return;
    }

    // Any other period: save it (this also clears the custom dates), close the calendar and go
    // back.
    setHistoryRange(preset);
    setIsCustom(false);
    handleBack();
  }, [handleBack, historyRange, isCustom, setHistoryRange, todayDate]);

  // Runs when the user taps a day in the calendar. useCallback keeps the same function between
  // redraws so the rows that use it do not redraw for nothing.
  const handleDayPress = useCallback(
    (year: number, month: number, day: number) => {
      const key = toDateKey(year, month, day);

      // Nothing chosen yet, or a full range is already chosen: this tap starts a new range.
      if (!startDate || endDate) {
        setStartDate(key);
        setEndDate(null);

      // The second tap is before the first one: swap them so the range still runs forward.
      // ("YYYY-MM-DD" keys sort correctly as text.)
      } else if (key < startDate) {
        setEndDate(startDate);
        setStartDate(key);

      // The second tap is on or after the start day: it becomes the end day.
      } else {
        setEndDate(key);
      }
    },
    [startDate, endDate],
  );

  // True for days between the chosen start and end (only once both are chosen).
  const isInRange = useCallback(
    (key: string) => {
      if (!startDate || !endDate) return false;
      return key >= startDate && key <= endDate;
    },
    [startDate, endDate],
  );

  // True for the chosen start day and the chosen end day.
  const isStart = useCallback((key: string) => key === startDate, [startDate]);
  const isEnd = useCallback((key: string) => key === endDate, [endDate]);

  // Runs when the user taps "Apply Custom Range": saves the chosen days and goes back.
  const applyCustomRange = useCallback(() => {
    // Only possible once a start day is chosen. With no end day, the range is that single day.
    if (startDate) {
      const sDate = fromDateKey(startDate);
      const eDate = fromDateKey(endDate ?? startDate);

      // A key could not be read back into a date: do nothing.
      if (!sDate || !eDate) return;
      const effectiveEndDate = endDate ?? startDate;

      // The text shown on History for this range: one date, or "start – end".
      const label =
        startDate === effectiveEndDate
          ? formatLocalizedDate(sDate, language)
          : `${formatLocalizedDate(sDate, language)} – ${formatLocalizedDate(eDate, language)}`;

      // Save from the very start of the first day to the very last millisecond of the end day.
      setHistoryDateRange(
        sDate.setHours(0, 0, 0, 0),
        eDate.setHours(23, 59, 59, 999),
        label,
      );

      setIsCustom(false);
      handleBack();
    }
  }, [endDate, handleBack, language, setHistoryDateRange, startDate]);

  // Show the previous month; going back from January moves to December of the year before.
  const prevMonth = useCallback(() => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear((y) => y - 1);
    } else {
      setCalMonth((m) => m - 1);
    }
  }, [calMonth]);

  // Show the next month, but never a month after the current one.
  const nextMonth = useCallback(() => {
    if (!canNavigateNextMonth) return;

    // Going forward from December moves to January of the next year.
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear((y) => y + 1);
    } else {
      setCalMonth((m) => m + 1);
    }
  }, [calMonth, canNavigateNextMonth]);

  // Builds the calendar as rows of 7 cells (Monday to Sunday) for the shown month, precomputing
  // each day's key and localized accessibility label once per (year, month, language).
  const calendarGrid = useMemo(() => {
    const daysInMonth = getDaysInMonth(calYear, calMonth);
    const firstDay = getFirstDayOfMonth(calYear, calMonth);
    const rows: (CalendarDayDescriptor | null)[][] = [];
    let currentRow: (CalendarDayDescriptor | null)[] = [];

    // Blank cells before the 1st, so it lands under the right weekday.
    for (let i = 0; i < firstDay; i++) currentRow.push(null);

    // Add each day; start a new row after every 7 cells.
    for (let d = 1; d <= daysInMonth; d++) {
      currentRow.push({
        day: d,
        key: toDateKey(calYear, calMonth, d),
        label: formatLocalizedDate(new Date(calYear, calMonth, d), language),
      });
      if (currentRow.length === 7) {
        rows.push(currentRow);
        currentRow = [];
      }
    }

    // Fill the last, part-full row with blank cells.
    if (currentRow.length > 0) {
      while (currentRow.length < 7) currentRow.push(null);
      rows.push(currentRow);
    }

    return rows;
  }, [calYear, calMonth, language]);

  // Readable text for the chosen start and end days, shown under the calendar.
  const selectedStartLabel = useMemo(() => {
    if (!startDate) return null;
    const start = fromDateKey(startDate);
    return start ? formatLocalizedDate(start, language) : null;
  }, [language, startDate]);

  const selectedEndLabel = useMemo(() => {
    if (!endDate) return null;
    const end = fromDateKey(endDate);
    return end ? formatLocalizedDate(end, language) : null;
  }, [endDate, language]);

  // The Apply button is enabled once a start day is chosen.
  const customSelectionReady = Boolean(startDate);

  return (
    // The screen frame. Side and bottom spacing are added by hand below, using the safe-area
    // sizes.
    <Screen style={s.screen} noBottomInset noSideInset>
      <View style={s.page}>
        {/* Top bar area, pushed below the status bar and notch. */}
        <View
          style={[
            s.header,
            {
              paddingTop: Platform.OS === 'ios' ? 14 : Math.max(insets.top, 0) + 6,
              paddingLeft: insets.left + 12,
              paddingRight: insets.right + 12,
            },
          ]}
        >
          <View style={s.headerRow}>
            {/* Back arrow. It reacts on the first touch for a fast feel, and has a larger tap area.
                "latencyLabel" names this tap in the app's speed measurements. */}
            <Pressable
              onPress={handleBack}
              activateOnPressIn
              activateOnTouchStart
              unstable_pressDelay={0}
              latencyLabel="history.filter.back"
              hitSlop={16}
              style={s.headerBackButton}
              accessibilityRole="button"
              accessibilityLabel={t('Back')}
            >
              <Ionicons name="arrow-back" size={22} color={T.text} />
            </Pressable>

            {/* Screen title in the middle. It shrinks the text a little if it does not fit. */}
            <View style={s.headerTitleWrap} pointerEvents="none">
              <Text
                style={s.headerTitle}
                numberOfLines={2}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                {t('History Filter')}
              </Text>
            </View>

            {/* Empty space on the right, the same width as the back button, so the title stays
                centered. */}
            <View style={s.headerSideSlot} />
          </View>

          {/* Short line explaining the screen. */}
          <Text style={s.intro}>{t('Choose which dates to show in your history.')}</Text>
        </View>

        {/* Scrollable content: the period list and, when open, the calendar.
            "keyboardShouldPersistTaps" lets taps work at once; less bottom space is needed when the
            Apply button bar is shown under the list. */}
        <ScrollView
          ref={scrollRef}
          style={s.scrollView}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentContainerStyle={[
            s.scrollContent,
            {
              paddingLeft: insets.left + SCREEN_H_PAD,
              paddingRight: insets.right + SCREEN_H_PAD,
              paddingBottom: isCustom ? 24 : Math.max(insets.bottom, 16) + 16,
            },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={s.contentColumn}>
            {/* Section title "Time period". */}
            <View style={s.sectionHeader}>
              <Text style={s.sectionTitle}>{t('Time period')}</Text>
            </View>

            {/* The list of periods, drawn as radio choices (only one can be selected). */}
            <View style={s.presetList}>
              {PRESETS.map((preset, index) => {
                // "Custom" uses its own rule (see above); a normal period is selected when it is
                // the saved one and the calendar is closed.
                const selected =
                  preset === 'Custom'
                    ? customPresetSelected
                    : historyRange === preset && !isCustom;

                return (
                  // One period row. The ripple is turned off on Android; the selected look comes
                  // from styles.
                  <Pressable
                    key={preset}
                    onPress={() => handlePresetPress(preset)}
                    style={s.optionPressTarget}
                    android_ripple={{ color: 'transparent', borderless: false }}
                    accessibilityRole="radio"
                    accessibilityLabel={t(preset)}
                    accessibilityHint={preset === 'Custom' ? t('Choose exact dates') : undefined}
                    accessibilityState={{ checked: selected }}
                  >
                    {/* Row content. It ignores touches so the whole row acts as one button. */}
                    <View
                      pointerEvents="none"
                      collapsable={false}
                      style={[s.option, index > 0 && s.optionDivider, selected && s.optionSelected]}
                    >
                      {/* Period name, plus a small hint under "Custom". */}
                      <View style={s.optionCopy}>
                        <Text style={[s.optionText, selected && s.optionTextSelected]}>
                          {t(preset)}
                        </Text>
                        {preset === 'Custom' ? (
                          <Text style={s.optionDetail}>{t('Choose exact dates')}</Text>
                        ) : null}
                      </View>

                      {/* Filled check circle when selected, empty circle when not. */}
                      <View style={s.optionStatus}>
                        <Ionicons
                          name={
                            selected ? 'checkmark-circle' : 'ellipse-outline'
                          }
                          size={22}
                          color={selected ? T.accent : T.textMuted}
                        />
                      </View>
                    </View>
                  </Pressable>
                );
              })}
            </View>

            {/* Calendar card, only while "Custom" is open. */}
            {isCustom ? (
              <View
                style={s.calendarCard}

                // After the card is drawn, remember where it is and, if asked, scroll down to show
                // it.
                onLayout={(event) => {
                  calendarOffset.current = event.nativeEvent.layout.y;
                  if (revealCalendarOnLayout.current) {
                    revealCalendarOnLayout.current = false;
                    scrollRef.current?.scrollTo({
                      y: calendarOffset.current,
                      animated: true,
                    });
                  }
                }}
              >
                {/* Card title "Custom range". */}
                <View style={s.calendarHeading}>
                  <Text style={s.sectionTitle}>{t('Custom range')}</Text>
                </View>

                <View style={s.calendarSurface}>
                  {/* Month bar: previous arrow, month title, next arrow. */}
                  <View style={s.monthNav}>
                    {/* Previous month arrow. */}
                    <Pressable
                      onPress={prevMonth}
                      hitSlop={8}
                      style={s.monthNavButton}
                      accessibilityRole="button"
                      accessibilityLabel={t('Previous month')}
                    >
                      <Ionicons name="chevron-back" size={20} color={T.text} />
                    </Pressable>

                    {/* Month and year title, for example "May 2024". */}
                    <Text
                      style={s.monthLabel}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                    >
                      {monthLabel}
                    </Text>

                    {/* Next month arrow; greyed out and disabled on the current month. */}
                    <Pressable
                      onPress={nextMonth}
                      hitSlop={8}
                      disabled={!canNavigateNextMonth}
                      style={[
                        s.monthNavButton,
                        !canNavigateNextMonth && s.monthNavButtonDisabled,
                      ]}
                      accessibilityRole="button"
                      accessibilityLabel={t('Next month')}
                      accessibilityState={{ disabled: !canNavigateNextMonth }}
                    >
                      <Ionicons
                        name="chevron-forward"
                        size={20}
                        color={T.text}
                      />
                    </Pressable>
                  </View>

                  {/* Weekday names above the day grid. */}
                  <View style={s.dayHeaderRow}>
                    {weekdayLabels.map((d) => (
                      <Text key={d} style={s.dayHeaderText}>
                        {d}
                      </Text>
                    ))}
                  </View>

                  {/* The day grid: one row per week. */}
                  {calendarGrid.map((row, rowIdx) => (
                    <View key={rowIdx} style={s.calRow}>
                      {row.map((cell, colIdx) => {
                        // Blank cell outside the month.
                        if (cell === null) {
                          return <View key={colIdx} style={s.calCell} />;
                        }

                        // Work out how this day should look: future (disabled), today, chosen
                        // start/end, inside the range, and whether it is the first or last day of
                        // a multi-day range (rounded ends).
                        const { day, key, label } = cell;
                        const isFuture = key > today;
                        const isToday = key === today;
                        const selected = isStart(key) || isEnd(key);
                        const inRange = isInRange(key) && !selected;
                        const isRangeStart = Boolean(
                          isStart(key) && endDate && startDate !== endDate,
                        );
                        const isRangeEnd = Boolean(
                          isEnd(key) && startDate && startDate !== endDate,
                        );

                        return (
                          <DayCell
                            key={colIdx}
                            year={calYear}
                            month={calMonth}
                            day={day}
                            label={label}
                            isFuture={isFuture}
                            isToday={isToday}
                            selected={selected}
                            inRange={inRange}
                            isRangeStart={isRangeStart}
                            isRangeEnd={isRangeEnd}
                            s={s}
                            onDayPress={handleDayPress}
                          />
                        );
                      })}
                    </View>
                  ))}
                </View>

                {/* "Start date" and "End date" boxes showing the chosen days. A dash means nothing
                    chosen yet; with only a start day, the end shows the same day. */}
                <View style={s.selectionInfo}>
                  <View style={[s.selectionFields, stackDateFields && s.selectionFieldsStacked]}>
                    {/* Start date box. */}
                    <View style={[s.selectionField, stackDateFields && s.selectionFieldStacked]}>
                      <Text style={s.selectionFieldLabel}>
                        {t('Start date')}
                      </Text>
                      <Text
                        style={s.selectionFieldValue}
                      >
                        {selectedStartLabel ?? '\u2014'}
                      </Text>
                    </View>

                    {/* End date box. */}
                    <View style={[s.selectionField, stackDateFields && s.selectionFieldStacked]}>
                      <Text style={s.selectionFieldLabel}>{t('End date')}</Text>
                      <Text
                        style={s.selectionFieldValue}
                      >
                        {selectedEndLabel ?? selectedStartLabel ?? '\u2014'}
                      </Text>
                    </View>
                  </View>
                </View>

              </View>
            ) : null}
          </View>
        </ScrollView>

        {/* Bottom bar with the "Apply Custom Range" button, only while the calendar is open. */}
        {isCustom ? (
          <View style={[
            s.footer,
            {
              paddingLeft: insets.left + SCREEN_H_PAD,
              paddingRight: insets.right + SCREEN_H_PAD,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}>
            {/* The Apply button. It stays faded and disabled until a start day is chosen. */}
            <Pressable
              style={[s.applyBtn, !customSelectionReady && s.applyBtnDisabled]}
              onPress={applyCustomRange}
              disabled={!customSelectionReady}
              accessibilityRole="button"
              accessibilityState={{ disabled: !customSelectionReady }}
            >
              <Text style={s.applyBtnText}>{t('Apply Custom Range')}</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}
