// =============================================================================
// FILE: src/ui/components/Calendar/EventFormModal.tsx
//
// Strictly typed, accessible Create/Edit Event modal supporting:
//   - All-day (floating YYYY-MM-DD) & timed (UTC ISO + IANA timezone) events
//   - RFC 5545 recurrence frequency selection & recurring edit scopes
//     (`single` | `following` | `all`)
//   - Reminder offset chips & calendar collection picker
//   - Zod v4 client-side validation with inline field error messages
//   - 100% repo contract compliance: conditional mount (`if (!visible) return null`),
//     `{...OVERLAY_MODAL_PROPS}`, cross-platform `<KeyboardAvoidingView>`,
//     `FastPressable`, `FONT_SIZE.*`/`FONT_WEIGHT.*`, `keyboardShouldPersistTaps="always"`.
// =============================================================================

import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OVERLAY_MODAL_PROPS } from '../../overlayModalProps';
import { FastPressable } from '../FastPressable';
import { useTheme, type ThemeColors } from '../../theme/useTheme';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TABULAR_NUMS,
  TEXT_METRICS,
} from '../../theme/typography';
import {
  createEventInputSchema,
  type CalendarCollection,
  type CalendarEventEntity,
  type CreateEventInput,
  type EventReminder,
  type RecurrenceEditScope,
  type UpdateEventInput,
} from '../../../types/calendar';
import {
  isoDateToUtcDayRange,
  isValidIsoDate,
  timestampToIsoDate,
  type IsoDateString,
} from '../../../utils/calendarDate';
import {
  buildRRule,
  parseRRule,
  zonedWallClockToUtcMs,
  type RecurrenceFrequency,
} from '../../../utils/calendarRecurrence';
import { CALENDAR_MIN_TOUCH_TARGET } from './styles';

export interface EventFormSubmitPayload {
  readonly mode: 'create' | 'edit';
  readonly eventId?: string;
  readonly expectedVersion?: number;
  readonly scope: RecurrenceEditScope;
  readonly createInput?: CreateEventInput;
  readonly updateInput?: UpdateEventInput;
}

export interface EventFormModalProps {
  readonly visible: boolean;
  readonly mode: 'create' | 'edit';
  readonly initialDate: IsoDateString;
  readonly initialEvent?: CalendarEventEntity | null;
  readonly calendars: readonly CalendarCollection[];
  readonly defaultTimezone: string;
  readonly isSubmitting?: boolean;
  readonly serverError?: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (payload: EventFormSubmitPayload) => void | Promise<void>;
  readonly onDelete?: (eventId: string, scope: RecurrenceEditScope) => void | Promise<void>;
  readonly testID?: string;
}

type RecurrenceOption = 'NONE' | RecurrenceFrequency;

const RECURRENCE_OPTIONS: ReadonlyArray<{ readonly value: RecurrenceOption; readonly label: string }> = [
  { value: 'NONE', label: 'None' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'YEARLY', label: 'Yearly' },
];

const SCOPE_OPTIONS: ReadonlyArray<{ readonly value: RecurrenceEditScope; readonly label: string }> = [
  { value: 'single', label: 'This event' },
  { value: 'following', label: 'This & following' },
  { value: 'all', label: 'All events' },
];

const REMINDER_OPTIONS: ReadonlyArray<{ readonly minutes: number | null; readonly label: string }> = [
  { minutes: null, label: 'None' },
  { minutes: 5, label: '5m' },
  { minutes: 15, label: '15m' },
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
];

function parseClockInput(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function formatUtcClockHHmm(isoTimestamp: string, timeZone: string): string {
  const ms = Date.parse(isoTimestamp);
  if (!Number.isFinite(ms)) return '09:00';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const h = parts.find((p) => p.type === 'hour')?.value ?? '09';
    const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
    return `${h}:${m}`;
  } catch {
    const d = new Date(ms);
    return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }
}

function makeEventFormStyles(T: ThemeColors, isDark: boolean) {
  const sheetBg = isDark ? T.bgSecondary : '#FFFFFF';
  const inputBg = isDark ? T.glass1 : '#F8FAFC';

  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.56)',
      justifyContent: 'flex-end',
    },
    kav: {
      flex: 1,
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: sheetBg,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      borderTopWidth: 1,
      borderColor: T.border,
      maxHeight: '90%',
      overflow: 'hidden',
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 54,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: T.borderSubtle,
    },
    headerTitle: {
      flex: 1,
      minWidth: 0,
      textAlign: 'center',
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      lineHeight: LINE_HEIGHT.titleSm,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    headerActionBtn: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      borderRadius: 10,
    },
    cancelText: {
      color: T.textSub,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    saveText: {
      color: T.accent,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 14,
      paddingBottom: 24,
      gap: 14,
    },
    fieldGroup: {
      gap: 6,
    },
    label: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      textTransform: 'uppercase',
      ...TEXT_METRICS,
    },
    input: {
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: inputBg,
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.regular,
      ...TEXT_METRICS,
    },
    multilineInput: {
      minHeight: 80,
      textAlignVertical: 'top',
    },
    rowTwoCol: {
      flexDirection: 'row',
      gap: 10,
    },
    col: {
      flex: 1,
      minWidth: 0,
      gap: 6,
    },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: inputBg,
    },
    toggleLabel: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    togglePill: {
      minWidth: 48,
      minHeight: 28,
      borderRadius: 14,
      paddingHorizontal: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: T.glass3,
    },
    togglePillActive: {
      backgroundColor: T.accent,
    },
    togglePillText: {
      color: T.textSub,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      ...TEXT_METRICS,
    },
    togglePillTextActive: {
      color: '#FFFFFF',
    },
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    chip: {
      minWidth: CALENDAR_MIN_TOUCH_TARGET,
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: T.border,
      backgroundColor: inputBg,
    },
    chipActive: {
      borderColor: T.accent,
      backgroundColor: T.accentGlow,
    },
    chipDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    chipText: {
      color: T.textSub,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    chipTextActive: {
      color: T.accent,
      fontWeight: FONT_WEIGHT.semibold,
    },
    errorBanner: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 10,
      backgroundColor: 'rgba(239, 68, 68, 0.14)',
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.35)',
    },
    errorText: {
      color: T.down,
      fontSize: FONT_SIZE.sm,
      lineHeight: LINE_HEIGHT.sm,
      fontWeight: FONT_WEIGHT.medium,
      ...TEXT_METRICS,
    },
    tzHint: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      lineHeight: LINE_HEIGHT.xs,
      fontWeight: FONT_WEIGHT.regular,
      fontVariant: TABULAR_NUMS,
      ...TEXT_METRICS,
    },
    deleteButton: {
      minHeight: CALENDAR_MIN_TOUCH_TARGET,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      marginTop: 6,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: 'rgba(239, 68, 68, 0.40)',
      backgroundColor: 'rgba(239, 68, 68, 0.10)',
    },
    deleteButtonText: {
      color: T.down,
      fontSize: FONT_SIZE.base,
      lineHeight: LINE_HEIGHT.base,
      fontWeight: FONT_WEIGHT.semibold,
      ...TEXT_METRICS,
    },
  });
}

export const EventFormModal = memo(function EventFormModal({
  visible,
  mode,
  initialDate,
  initialEvent,
  calendars,
  defaultTimezone,
  isSubmitting = false,
  serverError = null,
  onClose,
  onSubmit,
  onDelete,
  testID = 'calendar-event-form-modal',
}: EventFormModalProps) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => makeEventFormStyles(T, isDark), [T, isDark]);

  const resolvedDefaultCalendarId = useMemo(() => {
    if (initialEvent?.calendarId) return initialEvent.calendarId;
    const def = calendars.find((c) => c.isDefault);
    return def?.id ?? calendars[0]?.id ?? 'default';
  }, [calendars, initialEvent?.calendarId]);

  const [calendarId, setCalendarId] = useState(resolvedDefaultCalendarId);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [location, setLocation] = useState('');
  const [isAllDay, setIsAllDay] = useState(false);
  const [startDate, setStartDate] = useState<IsoDateString>(initialDate);
  const [endDate, setEndDate] = useState<IsoDateString>(initialDate);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [timezone, setTimezone] = useState(defaultTimezone || 'UTC');
  const [recurrence, setRecurrence] = useState<RecurrenceOption>('NONE');
  const [editScope, setEditScope] = useState<RecurrenceEditScope>('single');
  const [reminderMinutes, setReminderMinutes] = useState<number | null>(15);
  const [validationError, setValidationError] = useState<string | null>(null);

  const initialEventId = initialEvent?.id ?? null;
  const initialEventRef = React.useRef(initialEvent);
  initialEventRef.current = initialEvent;
  const resolvedDefaultCalendarIdRef = React.useRef(resolvedDefaultCalendarId);
  resolvedDefaultCalendarIdRef.current = resolvedDefaultCalendarId;

  // Seed form state only on modal open or when switching target event/mode,
  // so unrelated parent re-renders (e.g. live quotes / polling) never wipe user edits.
  useEffect(() => {
    if (!visible) return;
    setValidationError(null);
    const currentEvent = initialEventRef.current;
    if (mode === 'edit' && currentEvent) {
      const tz = currentEvent.timezone || defaultTimezone || 'UTC';
      const parsedStartMs = Date.parse(currentEvent.startAt);
      const parsedEndMs = Date.parse(currentEvent.endAt);
      const sDate =
        currentEvent.isAllDay && currentEvent.startDate
          ? currentEvent.startDate
          : Number.isFinite(parsedStartMs)
            ? timestampToIsoDate(parsedStartMs, { timeZone: tz })
            : initialDate;
      const eDate =
        currentEvent.isAllDay && currentEvent.endDate
          ? currentEvent.endDate
          : Number.isFinite(parsedEndMs)
            ? timestampToIsoDate(parsedEndMs, { timeZone: tz })
            : sDate;

      setCalendarId(currentEvent.calendarId);
      setTitle(currentEvent.title);
      setDescription(currentEvent.description ?? '');
      setLocation(currentEvent.location ?? '');
      setIsAllDay(currentEvent.isAllDay);
      setStartDate(sDate);
      setEndDate(eDate);
      setStartTime(formatUtcClockHHmm(currentEvent.startAt, tz));
      setEndTime(formatUtcClockHHmm(currentEvent.endAt, tz));
      setTimezone(tz);
      const parsedRule = parseRRule(currentEvent.rrule);
      setRecurrence(parsedRule?.freq ?? 'NONE');
      setEditScope('single');
      setReminderMinutes(currentEvent.reminders[0]?.offsetMinutes ?? null);
    } else {
      setCalendarId(resolvedDefaultCalendarIdRef.current);
      setTitle('');
      setDescription('');
      setLocation('');
      setIsAllDay(false);
      setStartDate(initialDate);
      setEndDate(initialDate);
      setStartTime('09:00');
      setEndTime('10:00');
      setTimezone(defaultTimezone || 'UTC');
      setRecurrence('NONE');
      setEditScope('single');
      setReminderMinutes(15);
    }
  }, [defaultTimezone, initialDate, initialEventId, mode, visible]);

  const isRecurringEdit =
    mode === 'edit' && Boolean(initialEvent?.rrule || initialEvent?.seriesId);

  const handleSave = useCallback(() => {
    setValidationError(null);

    const trimmedStartDate = startDate.trim();
    const trimmedEndDate = endDate.trim();
    if (!isValidIsoDate(trimmedStartDate)) {
      setValidationError('Start date must be a valid YYYY-MM-DD date.');
      return;
    }
    if (!isValidIsoDate(trimmedEndDate)) {
      setValidationError('End date must be a valid YYYY-MM-DD date.');
      return;
    }

    let startAtIso: string;
    let endAtIso: string;

    if (isAllDay) {
      startAtIso = new Date(isoDateToUtcDayRange(trimmedStartDate, 'utc').fromMs).toISOString();
      endAtIso = new Date(isoDateToUtcDayRange(trimmedEndDate, 'utc').toMs).toISOString();
    } else {
      const startClock = parseClockInput(startTime);
      const endClock = parseClockInput(endTime);
      if (!startClock || !endClock) {
        setValidationError('Times must use 24-hour HH:mm format (e.g., 09:30).');
        return;
      }
      startAtIso = new Date(
        zonedWallClockToUtcMs(trimmedStartDate, startClock.hour, startClock.minute, 0, timezone),
      ).toISOString();
      endAtIso = new Date(
        zonedWallClockToUtcMs(trimmedEndDate, endClock.hour, endClock.minute, 0, timezone),
      ).toISOString();
    }

    const rrule = recurrence === 'NONE' ? undefined : buildRRule({ freq: recurrence });
    const reminders: EventReminder[] =
      reminderMinutes !== null ? [{ offsetMinutes: reminderMinutes, channel: 'push' }] : [];

    const candidate: CreateEventInput = {
      calendarId,
      title: title.trim(),
      description: description.trim() || undefined,
      location: location.trim() || undefined,
      isAllDay,
      startAt: startAtIso,
      endAt: endAtIso,
      startDate: isAllDay ? trimmedStartDate : undefined,
      endDate: isAllDay ? trimmedEndDate : undefined,
      timezone,
      rrule,
      reminders,
    };

    const parsed = createEventInputSchema.safeParse(candidate);
    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message ?? 'Please check the form fields.');
      return;
    }

    if (mode === 'edit' && initialEvent) {
      const updateInput: UpdateEventInput = {
        calendarId: parsed.data.calendarId,
        title: parsed.data.title,
        description: parsed.data.description,
        location: parsed.data.location,
        isAllDay: parsed.data.isAllDay,
        startAt: parsed.data.startAt,
        endAt: parsed.data.endAt,
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate,
        timezone: parsed.data.timezone,
        rrule: parsed.data.rrule,
        reminders: parsed.data.reminders,
      };
      void onSubmit({
        mode: 'edit',
        eventId: initialEvent.id,
        expectedVersion: initialEvent.version,
        scope: isRecurringEdit ? editScope : 'single',
        updateInput,
      });
    } else {
      void onSubmit({
        mode: 'create',
        scope: 'single',
        createInput: parsed.data,
      });
    }
  }, [
    calendarId,
    description,
    editScope,
    endDate,
    endTime,
    initialEvent,
    isAllDay,
    isRecurringEdit,
    location,
    mode,
    onSubmit,
    recurrence,
    reminderMinutes,
    startDate,
    startTime,
    timezone,
    title,
  ]);

  const handleDeletePress = useCallback(() => {
    if (!initialEvent || !onDelete) return;
    void onDelete(initialEvent.id, isRecurringEdit ? editScope : 'single');
  }, [editScope, initialEvent, isRecurringEdit, onDelete]);

  // Never mount a dormant native `<Modal visible={false}>`.
  if (!visible) {
    return null;
  }

  const activeError = validationError ?? serverError;

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={visible}
      transparent
      animationType={Platform.OS === 'ios' ? 'slide' : 'fade'}
      onRequestClose={onClose}
    >
      <View style={styles.backdrop} testID={testID}>
        <KeyboardAvoidingView behavior="padding" enabled={true} style={styles.kav}>
          <View
            style={[
              styles.sheet,
              {
                paddingBottom: Math.max(insets.bottom, 12),
                paddingLeft: insets.left,
                paddingRight: insets.right,
              },
            ]}
          >
            <View style={styles.header}>
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel="Cancel"
                onPress={onClose}
                style={styles.headerActionBtn}
                testID={`${testID}-cancel`}
              >
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                  style={styles.cancelText}
                >
                  Cancel
                </Text>
              </FastPressable>

              <Text
                accessibilityRole="header"
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
                numberOfLines={1}
                style={styles.headerTitle}
              >
                {mode === 'edit' ? 'Edit Event' : 'New Event'}
              </Text>

              <FastPressable
                accessibilityRole="button"
                accessibilityLabel="Save event"
                accessibilityState={{ disabled: isSubmitting }}
                disabled={isSubmitting}
                onPress={handleSave}
                style={styles.headerActionBtn}
                testID={`${testID}-save`}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={T.accent} />
                ) : (
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                    style={styles.saveText}
                  >
                    Save
                  </Text>
                )}
              </FastPressable>
            </View>

            <ScrollView
              contentContainerStyle={styles.scrollContent}
              keyboardShouldPersistTaps="always"
              canCancelContentTouches={Platform.OS === 'ios'}
            >
              {activeError ? (
                <View
                  accessibilityRole="alert"
                  style={styles.errorBanner}
                  testID={`${testID}-error`}
                >
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                    style={styles.errorText}
                  >
                    {activeError}
                  </Text>
                </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.label}
                >
                  Title
                </Text>
                <TextInput
                  accessibilityLabel="Event title"
                  placeholder="Add title"
                  placeholderTextColor={T.textDimmed}
                  value={title}
                  onChangeText={setTitle}
                  style={styles.input}
                  testID={`${testID}-title-input`}
                />
              </View>

              {calendars.length > 0 ? (
                <View style={styles.fieldGroup}>
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={styles.label}
                  >
                    Calendar
                  </Text>
                  <View style={styles.chipWrap}>
                    {calendars.map((cal) => {
                      const active = cal.id === calendarId;
                      return (
                        <FastPressable
                          key={`cal-opt-${cal.id}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Calendar ${cal.name}`}
                          accessibilityState={{ selected: active }}
                          onPress={() => setCalendarId(cal.id)}
                          style={[styles.chip, active && styles.chipActive]}
                          testID={`${testID}-calendar-${cal.id}`}
                        >
                          <View style={[styles.chipDot, { backgroundColor: cal.color }]} />
                          <Text
                            allowFontScaling
                            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                            style={[styles.chipText, active && styles.chipTextActive]}
                          >
                            {cal.name}
                          </Text>
                        </FastPressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <FastPressable
                accessibilityRole="switch"
                accessibilityLabel="All-day event"
                accessibilityState={{ checked: isAllDay }}
                onPress={() => setIsAllDay((prev) => !prev)}
                style={styles.toggleRow}
                testID={`${testID}-allday-toggle`}
              >
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
                  style={styles.toggleLabel}
                >
                  All-day
                </Text>
                <View style={[styles.togglePill, isAllDay && styles.togglePillActive]}>
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={[styles.togglePillText, isAllDay && styles.togglePillTextActive]}
                  >
                    {isAllDay ? 'ON' : 'OFF'}
                  </Text>
                </View>
              </FastPressable>

              <View style={styles.rowTwoCol}>
                <View style={styles.col}>
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={styles.label}
                  >
                    Start Date
                  </Text>
                  <TextInput
                    accessibilityLabel="Start date YYYY-MM-DD"
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={T.textDimmed}
                    value={startDate}
                    onChangeText={setStartDate}
                    style={styles.input}
                    testID={`${testID}-start-date-input`}
                  />
                </View>
                <View style={styles.col}>
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={styles.label}
                  >
                    End Date
                  </Text>
                  <TextInput
                    accessibilityLabel="End date YYYY-MM-DD"
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={T.textDimmed}
                    value={endDate}
                    onChangeText={setEndDate}
                    style={styles.input}
                    testID={`${testID}-end-date-input`}
                  />
                </View>
              </View>

              {!isAllDay ? (
                <View style={styles.rowTwoCol}>
                  <View style={styles.col}>
                    <Text
                      allowFontScaling
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                      style={styles.label}
                    >
                      Start Time (24h)
                    </Text>
                    <TextInput
                      accessibilityLabel="Start time HH:mm"
                      placeholder="09:00"
                      placeholderTextColor={T.textDimmed}
                      value={startTime}
                      onChangeText={setStartTime}
                      style={styles.input}
                      testID={`${testID}-start-time-input`}
                    />
                  </View>
                  <View style={styles.col}>
                    <Text
                      allowFontScaling
                      maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                      style={styles.label}
                    >
                      End Time (24h)
                    </Text>
                    <TextInput
                      accessibilityLabel="End time HH:mm"
                      placeholder="10:00"
                      placeholderTextColor={T.textDimmed}
                      value={endTime}
                      onChangeText={setEndTime}
                      style={styles.input}
                      testID={`${testID}-end-time-input`}
                    />
                  </View>
                </View>
              ) : null}

              <Text
                allowFontScaling
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                style={styles.tzHint}
              >
                Timezone: {timezone}
              </Text>

              <View style={styles.fieldGroup}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.label}
                >
                  Repeat
                </Text>
                <View style={styles.chipWrap}>
                  {RECURRENCE_OPTIONS.map((opt) => {
                    const active = recurrence === opt.value;
                    return (
                      <FastPressable
                        key={`rrule-${opt.value}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Repeat ${opt.label}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => setRecurrence(opt.value)}
                        style={[styles.chip, active && styles.chipActive]}
                        testID={`${testID}-repeat-${opt.value}`}
                      >
                        <Text
                          allowFontScaling
                          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                          style={[styles.chipText, active && styles.chipTextActive]}
                        >
                          {opt.label}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
              </View>

              {isRecurringEdit ? (
                <View style={styles.fieldGroup}>
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                    style={styles.label}
                  >
                    Apply changes to
                  </Text>
                  <View style={styles.chipWrap}>
                    {SCOPE_OPTIONS.map((opt) => {
                      const active = editScope === opt.value;
                      return (
                        <FastPressable
                          key={`scope-${opt.value}`}
                          accessibilityRole="button"
                          accessibilityLabel={`Apply to ${opt.label}`}
                          accessibilityState={{ selected: active }}
                          onPress={() => setEditScope(opt.value)}
                          style={[styles.chip, active && styles.chipActive]}
                          testID={`${testID}-scope-${opt.value}`}
                        >
                          <Text
                            allowFontScaling
                            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                            style={[styles.chipText, active && styles.chipTextActive]}
                          >
                            {opt.label}
                          </Text>
                        </FastPressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <View style={styles.fieldGroup}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.label}
                >
                  Reminder
                </Text>
                <View style={styles.chipWrap}>
                  {REMINDER_OPTIONS.map((opt) => {
                    const active = reminderMinutes === opt.minutes;
                    return (
                      <FastPressable
                        key={`rem-${opt.minutes ?? 'none'}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Reminder ${opt.label}`}
                        accessibilityState={{ selected: active }}
                        onPress={() => setReminderMinutes(opt.minutes)}
                        style={[styles.chip, active && styles.chipActive]}
                        testID={`${testID}-reminder-${opt.minutes ?? 'none'}`}
                      >
                        <Text
                          allowFontScaling
                          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                          style={[styles.chipText, active && styles.chipTextActive]}
                        >
                          {opt.label}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.label}
                >
                  Location
                </Text>
                <TextInput
                  accessibilityLabel="Event location"
                  placeholder="Optional location or link"
                  placeholderTextColor={T.textDimmed}
                  value={location}
                  onChangeText={setLocation}
                  style={styles.input}
                  testID={`${testID}-location-input`}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text
                  allowFontScaling
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
                  style={styles.label}
                >
                  Description
                </Text>
                <TextInput
                  accessibilityLabel="Event description"
                  placeholder="Optional notes"
                  placeholderTextColor={T.textDimmed}
                  multiline
                  value={description}
                  onChangeText={setDescription}
                  style={[styles.input, styles.multilineInput]}
                  testID={`${testID}-description-input`}
                />
              </View>

              {mode === 'edit' && initialEvent && onDelete ? (
                <FastPressable
                  accessibilityRole="button"
                  accessibilityLabel="Delete event"
                  disabled={isSubmitting}
                  onPress={handleDeletePress}
                  style={styles.deleteButton}
                  testID={`${testID}-delete`}
                >
                  <Ionicons name="trash-outline" size={18} color={T.down} />
                  <Text
                    allowFontScaling
                    maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                    style={styles.deleteButtonText}
                  >
                    Delete Event
                  </Text>
                </FastPressable>
              ) : null}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
});
