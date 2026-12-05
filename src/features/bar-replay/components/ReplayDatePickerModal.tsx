import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { getReplayPalette } from '../replayTheme';
import { useReplayStore } from '../useReplayStore';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const MONDAY_FIRST_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function buildMondayFirstCalendarCells(year: number, monthIndex: number): Array<number | null> {
  const firstDowUtc = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leadingBlanks = (firstDowUtc + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

  const cells: Array<number | null> = [];
  for (let i = 0; i < leadingBlanks; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/**
 * UTC Date/Time picker modal with interactive Monday-first calendar grid,
 * YYYY-MM-DD + HH:MM inputs, and "Select the first available day" CTA.
 */
export const ReplayDatePickerModal: React.FC = () => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);

  const visible = useReplayStore((s) => s.datePickerOpen);
  const cursorSec = useReplayStore((s) => (s.datePickerOpen ? s.cursorSec : null));
  const setDatePickerOpen = useReplayStore((s) => s.setDatePickerOpen);
  const selectDateTime = useReplayStore((s) => s.selectDateTime);
  const selectFirstAvailableDay = useReplayStore((s) => s.selectFirstAvailableDay);

  const [viewYear, setViewYear] = useState(2026);
  const [viewMonth, setViewMonth] = useState(0);
  const [selectedDay, setSelectedDay] = useState(1);
  const [dateInput, setDateInput] = useState('');
  const [timeInput, setTimeInput] = useState('00:00');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    const baseMs = cursorSec ? cursorSec * 1_000 : Date.now() - 86_400_000;
    const d = new Date(baseMs);
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const day = d.getUTCDate();
    setViewYear(y);
    setViewMonth(m);
    setSelectedDay(day);
    setDateInput(`${y}-${pad2(m + 1)}-${pad2(day)}`);
    setTimeInput(`${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`);
    setError(null);
  }, [visible, cursorSec]);

  const cells = useMemo(
    () => buildMondayFirstCalendarCells(viewYear, viewMonth),
    [viewYear, viewMonth],
  );

  if (!visible) return null;

  const surfaceBg = palette.sheetBg;
  const inputBg = palette.inputBg;
  const controlBg = palette.controlBg;
  const borderCol = palette.border;
  const borderSubtle = palette.borderSubtle;
  const textPrimary = palette.textPrimary;
  const textMuted = palette.textMuted;
  const accent = palette.accent;

  const shiftMonth = (delta: number) => {
    triggerReplayHapticSelection();
    const next = new Date(Date.UTC(viewYear, viewMonth + delta, 1));
    setViewYear(next.getUTCFullYear());
    setViewMonth(next.getUTCMonth());
  };

  const handleSelectDay = (day: number) => {
    triggerReplayHapticSelection();
    setSelectedDay(day);
    setDateInput(`${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}`);
    setError(null);
  };

  const handleConfirm = () => {
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateInput.trim());
    const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeInput.trim());
    if (!dateMatch) {
      setError('Date must be in YYYY-MM-DD format (UTC)');
      return;
    }
    if (!timeMatch) {
      setError('Time must be in HH:MM format (UTC)');
      return;
    }
    const y = Number(dateMatch[1]);
    const mo = Number(dateMatch[2]) - 1;
    const da = Number(dateMatch[3]);
    const hh = Number(timeMatch[1]);
    const mm = Number(timeMatch[2]);
    if (mo < 0 || mo > 11 || da < 1 || da > 31 || hh > 23 || mm > 59) {
      setError('Please enter a valid UTC date and time');
      return;
    }
    const unixSec = Math.floor(Date.UTC(y, mo, da, hh, mm, 0) / 1_000);
    if (!Number.isFinite(unixSec) || unixSec <= 0) {
      setError('Invalid UTC timestamp');
      return;
    }
    triggerReplayHapticImpact('medium');
    void selectDateTime(unixSec);
  };

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => setDatePickerOpen(false)}
    >
      <View style={styles.modalRoot}>
        <Pressable style={[styles.backdrop, { backgroundColor: palette.backdrop }]} onPress={() => setDatePickerOpen(false)} />
        <View style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }]}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
          >
            <View style={[styles.header, { borderBottomColor: borderSubtle }]}>
              <Text style={[styles.title, { color: textPrimary }]}>Select Replay Date (UTC)</Text>
              <Pressable
                onPress={() => setDatePickerOpen(false)}
                hitSlop={8}
                style={[styles.closeBtn, { backgroundColor: controlBg }]}
              >
                <Ionicons name="close" size={16} color={palette.textSecondary} />
              </Pressable>
            </View>

            {/* YYYY-MM-DD + HH:MM inputs */}
            <View style={styles.inputRow}>
              <View style={styles.inputColWide}>
                <Text style={[styles.label, { color: textMuted }]}>Date (YYYY-MM-DD)</Text>
                <TextInput
                  value={dateInput}
                  onChangeText={(txt) => {
                    setDateInput(txt);
                    setError(null);
                    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(txt.trim());
                    if (m) {
                      const yr = Number(m[1]);
                      const mo = Number(m[2]) - 1;
                      const da = Number(m[3]);
                      if (mo >= 0 && mo <= 11 && da >= 1 && da <= 31) {
                        setViewYear(yr);
                        setViewMonth(mo);
                        setSelectedDay(da);
                      }
                    }
                  }}
                  placeholder="2026-12-01"
                  placeholderTextColor={textMuted}
                  style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                />
              </View>
              <View style={styles.inputColTime}>
                <Text style={[styles.label, { color: textMuted }]}>UTC Time</Text>
                <TextInput
                  value={timeInput}
                  onChangeText={(txt) => {
                    setTimeInput(txt);
                    setError(null);
                  }}
                  placeholder="00:00"
                  placeholderTextColor={textMuted}
                  style={[styles.input, { backgroundColor: inputBg, color: textPrimary, borderColor: borderCol }]}
                />
              </View>
            </View>

            {/* Month navigation */}
            <View style={styles.monthHeader}>
              <Pressable
                onPress={() => shiftMonth(-1)}
                style={[styles.navBtn, { backgroundColor: controlBg }]}
                hitSlop={6}
              >
                <Ionicons name="chevron-back" size={18} color={textPrimary} />
              </Pressable>
              <Text style={[styles.monthTitle, { color: textPrimary }]}>
                {MONTH_NAMES[viewMonth]} {viewYear}
              </Text>
              <Pressable
                onPress={() => shiftMonth(1)}
                style={[styles.navBtn, { backgroundColor: controlBg }]}
                hitSlop={6}
              >
                <Ionicons name="chevron-forward" size={18} color={textPrimary} />
              </Pressable>
            </View>

            {/* Monday-first weekday header */}
            <View style={styles.weekRow}>
              {MONDAY_FIRST_DAYS.map((wd) => (
                <Text key={wd} style={[styles.weekCell, { color: textMuted }]}>
                  {wd}
                </Text>
              ))}
            </View>

            {/* Day cells */}
            <View style={styles.daysGrid}>
              {cells.map((day, idx) => {
                if (day === null) {
                  return <View key={`blank-${idx}`} style={styles.dayCell} />;
                }
                const isSelected =
                  dateInput.trim() === `${viewYear}-${pad2(viewMonth + 1)}-${pad2(day)}` ||
                  day === selectedDay;
                return (
                  <Pressable
                    key={`day-${day}`}
                    onPress={() => handleSelectDay(day)}
                    style={[
                      styles.dayCell,
                      isSelected && { backgroundColor: accent, borderRadius: 18 },
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        { color: isSelected ? '#FFFFFF' : textPrimary },
                      ]}
                    >
                      {day}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Select the first available day CTA */}
            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('light');
                void selectFirstAvailableDay();
              }}
              style={[
                styles.firstAvailBtn,
                { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder },
              ]}
            >
              <Ionicons name="flag-outline" size={16} color={accent} />
              <Text style={[styles.firstAvailText, { color: accent }]}>
                Select the first available day
              </Text>
            </Pressable>

            {error ? <Text style={[styles.errorText, { color: palette.loss }]}>{error}</Text> : null}

            <View style={styles.footer}>
              <Pressable
                onPress={() => setDatePickerOpen(false)}
                style={[styles.actionBtn, { backgroundColor: controlBg, borderWidth: StyleSheet.hairlineWidth, borderColor: borderCol }]}
              >
                <Text style={[styles.actionText, { color: textPrimary }]}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={handleConfirm}
                style={[styles.actionBtn, { backgroundColor: accent }]}
              >
                <Text style={[styles.actionText, { color: '#FFFFFF' }]}>Go to Date</Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: IS_IOS ? 20 : 16,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    borderRadius: IS_IOS ? 16 : 12,
    borderWidth: 1,
    padding: IS_IOS ? 18 : 14,
    maxHeight: '86%',
    zIndex: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: IS_IOS ? 12 : 10,
    marginBottom: IS_IOS ? 12 : 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.15,
    ...TEXT_METRICS,
  },
  closeBtn: {
    width: IS_IOS ? 30 : 28,
    height: IS_IOS ? 30 : 28,
    borderRadius: IS_IOS ? 15 : 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputRow: {
    flexDirection: 'row',
    gap: IS_IOS ? 10 : 8,
    marginBottom: IS_IOS ? 12 : 10,
  },
  inputColWide: {
    flex: 1.5,
    gap: IS_IOS ? 4 : 3,
  },
  inputColTime: {
    flex: 1,
    gap: IS_IOS ? 4 : 3,
  },
  label: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  input: {
    height: IS_IOS ? 40 : 36,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 9 : 7,
    paddingHorizontal: IS_IOS ? 11 : 9,
    paddingVertical: 0,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  monthHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: IS_IOS ? 8 : 6,
  },
  navBtn: {
    width: IS_IOS ? 34 : 32,
    height: IS_IOS ? 34 : 32,
    borderRadius: IS_IOS ? 9 : 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthTitle: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  weekRow: {
    flexDirection: 'row',
    marginBottom: IS_IOS ? 5 : 3,
  },
  weekCell: {
    flex: 1,
    textAlign: 'center',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  daysGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginBottom: IS_IOS ? 10 : 8,
  },
  dayCell: {
    width: '14.285%',
    height: IS_IOS ? 36 : 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    ...TEXT_METRICS,
  },
  firstAvailBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: IS_IOS ? 40 : 36,
    borderRadius: IS_IOS ? 10 : 8,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: IS_IOS ? 10 : 8,
  },
  firstAvailText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  errorText: {
    color: '#EF4444',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    marginBottom: 6,
    ...TEXT_METRICS,
  },
  footer: {
    flexDirection: 'row',
    gap: IS_IOS ? 10 : 8,
  },
  actionBtn: {
    flex: 1,
    height: IS_IOS ? 42 : 38,
    borderRadius: IS_IOS ? 10 : 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
