// =============================================================================
// FILE: ChartTradingHoursModal.tsx
//
// "Trading hours" bottom sheet for one symbol. It opens when the user taps the trading hours card
// on the Specification screen (ChartSpecificationScreen.tsx, reached from the chart's More menu).
// It lists the 7 days of the week with the hours when the market for this symbol is open. A switch
// at the top shows the hours in GMT (the server time) or in the phone's local time. Main pieces,
// in order:
// - Time helpers: gmtTimeToLocal, convertSessionToLocal, buildSchedule.
// - FALLBACK_SESSIONS: normal currency market hours, used when no data was given.
// - ChartTradingHoursModal: the sheet itself (dark background, handle, title, switch, list).
// - makeStyles: the look, in dark and light theme.
// =============================================================================

// FastPressable is the app's quick-reacting touchable, used here under the usual name Pressable.
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Chart Feature UI: ChartTradingHoursModal
 *
 * Displays the specific open and close market sessions for the active symbol,
 * with a toggle between GMT (server) time and the user's local time zone.
 *
 * Sessions data comes from the instrument specification API via the parent.
 * Local times are computed dynamically from the GMT sessions.
 */

// Imports: React, basic views, safe area sizes (space for the phone's notch and home bar), and the
// theme colors.
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, ScrollView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTheme, ThemeColors } from '../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Inputs from the parent screen:
// - visible: show or hide the sheet.
// - onClose: called when the user taps outside the sheet.
// - sessions: the open hours per day, in GMT.
// - isLoading: true while the symbol details are still loading.
type Props = {
  visible: boolean;
  onClose: () => void;

  /** Sessions from instrument spec API: [day, hours] tuples in GMT */
  sessions?: Array<[string, string]>;
  isLoading?: boolean;
};

// Days in display order, Sunday first.
const ALL_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * Convert a single "HH:MM" string from GMT to the user's local timezone.
 * Returns the adjusted time string and a day offset (-1, 0, +1).
 */
function gmtTimeToLocal(timeStr: string): { time: string; dayOffset: number } {
  // Split "HH:MM" into hours and minutes. If it is not a time, show it unchanged.
  const [h, m] = timeStr.split(':').map(Number);
  if (isNaN(h) || isNaN(m)) return { time: timeStr, dayOffset: 0 };

  // How far the phone's time zone is from GMT, in minutes (for example +330 for India).
  // Get the user's UTC offset in minutes
  const now = new Date();
  const offsetMinutes = -now.getTimezoneOffset(); // positive = ahead of UTC

  // Move the time by that offset.
  let totalMinutes = h * 60 + m + offsetMinutes;
  let dayOffset = 0;

  // Went past midnight: it is the next day in local time.
  if (totalMinutes >= 24 * 60) {
    totalMinutes -= 24 * 60;
    dayOffset = 1;
  } else if (totalMinutes < 0) {
    // Went before midnight: it is the previous day in local time.
    totalMinutes += 24 * 60;
    dayOffset = -1;
  }

  // Turn minutes back into "HH:MM" with two digits each.
  const localH = Math.floor(totalMinutes / 60);
  const localM = totalMinutes % 60;

  return {
    time: `${String(localH).padStart(2, '0')}:${String(localM).padStart(2, '0')}`,
    dayOffset,
  };
}

/**
 * Convert a GMT hours string like "03:31 - 24:00" or "00:00 - 02:28, 03:30 - 24:00"
 * to local time. Returns the converted string and any day shifts.
 */
function convertSessionToLocal(hoursStr: string): string {
  // A dash or empty text means the market is closed that day.
  if (hoursStr === '-' || hoursStr === '—' || !hoursStr.trim()) return '-';

  // A day can have several open periods separated by commas; convert each one.
  // Handle multiple comma-separated sessions
  const segments = hoursStr.split(',').map((s) => s.trim());
  const converted = segments.map((seg) => {
    // Split "start - end" (normal dash or long dash). Anything else is shown as it is.
    const parts = seg.split(/\s*[-–]\s*/);
    if (parts.length !== 2) return seg;

    // Open the whole day: keep it as a full day in any time zone.
    if (parts[0] === '00:00' && parts[1] === '24:00') {
      return '00:00 - 24:00';
    }

    const start = gmtTimeToLocal(parts[0]);
    const end = gmtTimeToLocal(parts[1]);

    // The period ends at midnight GMT and that becomes exactly midnight locally:
    // show "24:00" instead of "00:00" so it reads as the end of the day.
    if (parts[1] === '24:00' && end.time === '00:00' && start.dayOffset === 0) {
      return `${start.time} - 24:00`;
    }

    // When the end time falls on the next day, add "(+1d)".
    const dayShift = end.dayOffset - start.dayOffset;
    const suffix = dayShift > 0 ? ' (+1d)' : '';

    return `${start.time} - ${end.time}${suffix}`;
  });

  return converted.join(', ');
}

/**
 * Build the schedule for display from raw API sessions.
 * Ensures all 7 days are present, filling missing days with '-'.
 */
function buildSchedule(
  sessions: Array<[string, string]>,
  mode: 'GMT' | 'Local time',
): Array<{ day: string; hours: string }> {
  // Put the server data in a map by day name.
  const map = new Map<string, string>();
  for (const [day, hours] of sessions) {
    map.set(day, hours);
  }

  // One row per day. Missing days show a dash. In local mode, convert the hours.
  return ALL_DAYS.map((day) => {
    const gmtHours = map.get(day) ?? '-';

    return {
      day,
      hours: mode === 'GMT' ? gmtHours : convertSessionToLocal(gmtHours),
    };
  });
}

// Usual currency (forex) market hours in GMT: Sunday evening to Friday evening, closed Saturday.
// Used when the parent gave no hours.
const FALLBACK_SESSIONS: Array<[string, string]> = [
  ['Sunday',    '23:05 - 24:00'],
  ['Monday',    '00:00 - 24:00'],
  ['Tuesday',   '00:00 - 24:00'],
  ['Wednesday', '00:00 - 24:00'],
  ['Thursday',  '00:00 - 24:00'],
  ['Friday',    '00:00 - 22:59'],
  ['Saturday',  '-'],
];

/**
 * The trading hours sheet. Draws nothing while it is not visible.
 */
export function ChartTradingHoursModal({ visible, onClose, sessions, isLoading }: Props) {
  // Theme colors and dark / light mode. useMemo = remembers a calculated value and only
  // recalculates when the listed inputs change; here it builds the styles once per theme.
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // useState = a value the screen remembers; changing it redraws the screen. Here: which time mode
  // the switch shows. GMT is the default.
  const [segment, setSegment] = useState<'GMT' | 'Local time'>('GMT');
  const insets = useSafeAreaInsets();

  // The 7 rows to show, rebuilt only when the hours or the mode change.
  const schedule = useMemo(
    () => buildSchedule(sessions ?? FALLBACK_SESSIONS, segment),
    [sessions, segment],
  );

  // Sheet is closed: draw nothing.
  if (!visible) return null;

  return (
    // Dark see-through layer over the whole screen, with the sheet at the bottom.
    <View style={styles.modalOverlay} pointerEvents="box-none">
      {/* Tap outside to dismiss */}
      <Pressable style={StyleSheet.absoluteFillObject} onPress={onClose} />

      {/* The white / dark sheet with rounded top corners. */}
      <View
        style={[
          styles.modalContainer,
          Platform.OS === 'ios' && {
            paddingLeft: insets.left,
            paddingRight: insets.right,
          },
        ]}
      >
        {/* Drag Handle */}
        <View style={styles.dragHandleContainer}>
          <View style={styles.dragHandle} />
        </View>

        <View style={styles.content}>
          {/* Title. */}
          <Text style={styles.modalTitle}>Trading hours</Text>

          {/* Segmented Control */}
          <View style={styles.segmentContainer}>
            {/* GMT button. */}
            <Pressable
              style={[styles.segmentBtn, segment === 'GMT' && styles.segmentBtnActive]}
              onPress={() => setSegment('GMT')}
            >
              <Text style={[styles.segmentText, segment === 'GMT' && styles.segmentTextActive]}>GMT</Text>
            </Pressable>

            {/* Local time button. */}
            <Pressable
              style={[styles.segmentBtn, segment === 'Local time' && styles.segmentBtnActive]}
              onPress={() => setSegment('Local time')}
            >
              <Text style={[styles.segmentText, segment === 'Local time' && styles.segmentTextActive]}>Local time</Text>
            </Pressable>
          </View>

          {/* While the symbol details load, show a small spinner. */}
          {/* Schedule List */}
          {isLoading ? (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="small" color={T.accent} />
            </View>
          ) : (
            // Otherwise a scrollable list: one row per day with the day name and its hours.
            <ScrollView
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'} showsVerticalScrollIndicator={false} contentContainerStyle={styles.scheduleList}>
              {schedule.map((item) => (
                <View key={item.day} style={styles.scheduleRow}>
                  <Text style={styles.dayText}>{item.day}</Text>
                  <Text style={styles.hoursText}>{item.hours}</Text>
                </View>
              ))}

              {/* Empty space at the bottom so the last row is not hidden behind the phone's home
                  bar. */}
              <View style={{ height: Math.max(insets.bottom, 24) }} />
            </ScrollView>
          )}
        </View>
      </View>
    </View>
  );
}

// Styles for the sheet. Colors depend on the theme and on dark mode.
function makeStyles(T: ThemeColors, isDark: boolean) {
  return StyleSheet.create({
    // Full-screen dark layer above everything else; the sheet sits at its bottom.
    modalOverlay: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 9999,
      elevation: 9999,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'flex-end',
    },

    // The sheet: rounded top corners, at most 90% of the screen height.
    modalContainer: {
      width: '100%',
      maxWidth: 520,
      alignSelf: 'center',
      backgroundColor: isDark ? T.bg : '#FFFFFF',
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      maxHeight: '90%',
    },

    // The small grey bar at the top of the sheet.
    dragHandleContainer: {
      alignItems: 'center',
      paddingVertical: 12,
    },

    dragHandle: {
      width: 40,
      height: 4,
      borderRadius: 2,
      backgroundColor: isDark ? 'rgba(255,255,255,0.2)' : '#CBD5E1',
    },

    // Inner padding, and the big title.
    content: {
      paddingHorizontal: 20,
      paddingBottom: 20,
    },

    modalTitle: {
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.semibold,
      color: T.text,
      marginBottom: 24,
    },

    // The frame of the GMT / Local time switch.
    segmentContainer: {
      flexDirection: 'row',
      backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
      borderRadius: 8,
      padding: 2,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
      marginBottom: 24,
    },

    // Each half of the switch takes half the width.
    segmentBtn: {
      flex: 1,
      paddingVertical: 10,
      alignItems: 'center',
      borderRadius: 6,
    },

    // The chosen half gets a light background and a soft shadow.
    segmentBtnActive: {
      backgroundColor: isDark ? T.glass2 : '#F8FAFC',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.05,
      shadowRadius: 1,
      elevation: 1,
    },

    // Switch text: grey normally, darker and bolder when chosen.
    segmentText: {
      fontSize: FONT_SIZE.lg,
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.medium,
    },

    segmentTextActive: {
      color: T.text,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    // Space around the loading spinner, and padding at the end of the list.
    loadingContainer: {
      paddingVertical: 40,
      alignItems: 'center',
    },

    scheduleList: {
      paddingBottom: 20,
    },

    // One day row: day name on the left, hours on the right.
    scheduleRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 16,
    },

    // Day name text.
    dayText: {
      fontSize: FONT_SIZE.lg,
      color: T.text,
      fontWeight: FONT_WEIGHT.regular,
    },

    // Hours text: grey, right-aligned, and it may wrap when a day has several periods.
    hoursText: {
      fontSize: FONT_SIZE.base,
      color: T.textMuted,
      fontWeight: FONT_WEIGHT.regular,
      textAlign: 'right',
      flexShrink: 1,
      marginLeft: 16,
    },
  });
}
