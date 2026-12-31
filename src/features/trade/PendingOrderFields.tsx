// =============================================================================
// FILE: src/features/trade/PendingOrderFields.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Reusable input widgets for editing a pending order's prices and expiration:
// - `PendingPriceField`: A labeled row with minus/plus tick steppers, decimal
//   text input, and optional clear ("x") button for Trigger Price, Stop Limit
//   Price, Stop Loss, or Take Profit.
// - `PendingExpirationPicker`: A 4-way segmented selector for `GTC`, `Today`
//   (DAY), `Specified` (GTD date + `HH:mm`), or `Specified day` (GTD date-only
//   pinned to end of day) with an expandable calendar picker.
// - `PendingOrderFields`: Combines live Bid/Ask display, Trigger/Stop-Limit
//   price fields, optional SL/TP fields, expiration picker, and comment input
//   into one ready-to-render form section.
//
// WORDS USED:
// - Trigger Price: The market price that activates a pending order.
// - Stop Limit Price: Used only on Buy/Sell Stop Limit orders — once the market
//   hits the Trigger Price, the broker places a Limit order at this price.
// - SL / TP: Stop Loss (auto-close to cap losses) and Take Profit (auto-close
//   to lock in gains).
// - Time in Force: How long a pending order stays active before auto-cancelling:
//   `GTC` (Good Till Cancelled), `DAY` (expires end of today), or `GTD` (Good
//   Till Date — expires at a user-picked calendar date & time).
// =============================================================================

import React, { memo, useEffect, useRef, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { LightweightCalendar as Calendar } from '../../ui/components/LightweightCalendar';
import { FastPressable } from '../../ui/components/FastPressable';
import { useTheme } from '../../ui/theme/useTheme';
import { useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import { endOfUtcDaySeconds, isStopLimitPendingType, pendingMinimumDistance, pendingPoint, roundPendingPrice, type PendingPriceRules, type PendingTimeInForce } from '../../domain/pendingOrders';
import {
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryWithLocalDate,
  pendingExpiryWithLocalTime,
} from './pendingExpirationDate';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

type NativeDateTimePickerModule = {
  default?: ComponentType<Record<string, any>>;
  DateTimePickerAndroid?: {
    open: (options: Record<string, any>) => void;
    dismiss?: (mode: 'date' | 'time') => Promise<boolean>;
  };
};

let cachedNativeDateTimePickerModule: NativeDateTimePickerModule | null | undefined;

// Lazily loads `@react-native-community/datetimepicker` so pure-Node unit tests keep working without native modules.
function getNativeDateTimePickerModule(): NativeDateTimePickerModule | null {
  if (cachedNativeDateTimePickerModule !== undefined) {
    return cachedNativeDateTimePickerModule;
  }
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') {
    cachedNativeDateTimePickerModule = null;
    return null;
  }
  if (typeof require !== 'function') {
    cachedNativeDateTimePickerModule = null;
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-community/datetimepicker') as NativeDateTimePickerModule;
    cachedNativeDateTimePickerModule = mod && (mod.default || mod.DateTimePickerAndroid) ? mod : null;
  } catch {
    cachedNativeDateTimePickerModule = null;
  }
  return cachedNativeDateTimePickerModule;
}

// Chooses accent dot and text colors based on whether the row represents SL, TP, or entry price.
function resolvePendingFieldAppearance(label: string, isBuyOrder: boolean, T: Record<string, any>) {
  const buyColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';
  const sellColor = T.trading?.sell?.primary ?? T.down ?? '#EF4444';
  const valueColor = T.text ?? '#F8FAFC';
  const normalized = label.toLowerCase();

  if (normalized.includes('stop loss')) {
    return {
      dotColor: '#EF4444',
      valueColor: '#EF4444',
    };
  }

  if (normalized.includes('take profit')) {
    return {
      dotColor: '#22C55E',
      valueColor: '#22C55E',
    };
  }

  return {
    dotColor: isBuyOrder ? buyColor : sellColor,
    valueColor,
  };
}

// Formats a live Bid/Ask reference quote using the instrument's decimal precision, or an em-dash if unset.
function formatDisplayPrice(value: number | undefined, rules: PendingPriceRules): string {
  if (!value || !Number.isFinite(value) || value <= 0) return '—';
  const rawDigits = rules?.digits;
  const digits =
    typeof rawDigits === 'number' && Number.isFinite(rawDigits) && rawDigits >= 0
      ? Math.max(0, Math.min(8, Math.trunc(rawDigits)))
      : 2;
  return value.toFixed(digits);
}

// VM-safe window metrics helper so pure-Node unit tests without useWindowDimensions still run cleanly.
function useSafePendingWindowMetrics(): { width: number; fontScale: number } {
  if (typeof useWindowDimensions === 'function') {
    const dims = useWindowDimensions();
    const width =
      typeof dims?.width === 'number' && Number.isFinite(dims.width) && dims.width > 0
        ? dims.width
        : 0;
    const fontScale =
      typeof dims?.fontScale === 'number' && Number.isFinite(dims.fontScale) && dims.fontScale > 0
        ? Math.max(1, dims.fontScale)
        : 1;
    return { width, fontScale };
  }
  return { width: 0, fontScale: 1 };
}

// Price input row with -/+ tick steppers, decimal keyboard entry, and optional clear button.
export const PendingPriceField = memo(function PendingPriceField({
  label,
  value,
  onChange,
  rules,
  seed = 0,
  disabled = false,
  isBuyOrder = false,
  allowClear = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  rules: PendingPriceRules;
  seed?: number;
  disabled?: boolean;
  isBuyOrder?: boolean;
  allowClear?: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const { width: windowWidth, fontScale } = useSafePendingWindowMetrics();
  const [fieldWidth, setFieldWidth] = useState(0);
  const availableWidth = fieldWidth > 0 ? fieldWidth : windowWidth;
  const stackPriceField = availableWidth > 0
    ? availableWidth < Math.round(270 * fontScale)
    : fontScale >= 1.35;
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';

  // Keep a local string draft so the user can type partial decimals (e.g., "1.0630" or "1.") smoothly
  // without parent numeric re-renders stripping trailing zeros or decimal points mid-keystroke.
  const [draft, setDraft] = useState(value > 0 ? String(value) : '');
  const focusedRef = useRef(false);

  // Re-sync the displayed string whenever the parent updates `value` externally (e.g., stepper/reset)
  // while the user is not actively typing in this input.
  useEffect(() => {
    if (focusedRef.current) return;
    setDraft(value > 0 ? String(value) : '');
  }, [value]);

  // Step the price up or down by one broker tick. When currently unset (`value <= 0`) and a valid
  // `seed` exists (e.g., SL/TP seeded safely beyond `stopsLevel`), the first tap initializes cleanly
  // to `seed` instead of stepping inward into the broker's minimum stop distance.
  const step = rules.tickSize && rules.tickSize > 0 ? rules.tickSize : pendingPoint(rules);
  const adjust = (direction: number) => {
    if (value <= 0 && seed > 0) {
      const seeded = roundPendingPrice(Math.max(step, seed), rules);
      setDraft(seeded > 0 ? String(seeded) : '');
      onChange(seeded);
      return;
    }
    const base = value > 0 ? value : step * 100;
    const stepped = roundPendingPrice(Math.max(step, base + direction * step), rules);
    setDraft(stepped > 0 ? String(stepped) : '');
    onChange(stepped);
  };

  const appearance = resolvePendingFieldAppearance(label, isBuyOrder, T);
  const isSet = value > 0;
  const showClearButton = allowClear && isSet;

  // Render field label on the left and the compact "- | input | x | +" stepper capsule on the right.
  return <View
    onLayout={(event) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      if (nextWidth > 0) {
        setFieldWidth((current) => (current === nextWidth ? current : nextWidth));
      }
    }}
    style={[styles.priceFieldCard, stackPriceField && styles.priceFieldCardStacked, { borderColor, backgroundColor: panelBg }]}
  >
    <View style={[styles.priceLabelWrap, stackPriceField && styles.priceLabelWrapStacked]}>
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.25}
        style={[styles.priceLabelText, { color: textColor }]}
      >
        {label}
      </Text>
    </View>

    {/* Unified Inset Stepper Capsule */}
    <View style={[styles.stepperCapsule, stackPriceField && styles.stepperCapsuleStacked, { borderColor, backgroundColor: softBg }]}>
      <FastPressable
        disabled={disabled}
        onPress={() => adjust(-1)}
        accessibilityLabel={`Decrease ${label}`}
        style={[styles.stepperBtnLeft, { borderRightColor: borderColor, opacity: disabled ? 0.45 : 1 }]}
      >
        <Text maxFontSizeMultiplier={1.25} style={[styles.stepperSymbolText, { color: textSub }]}>−</Text>
      </FastPressable>

      <TextInput
        value={draft}
        editable={!disabled}
        keyboardType="decimal-pad"
        accessibilityLabel={label}
        placeholder="Not set"
        placeholderTextColor={textMuted}
        maxFontSizeMultiplier={1.25}
        style={[styles.stepperInput, { color: isSet ? appearance.valueColor : textMuted }]}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onChangeText={text => {
          const normalized = text.replace(',', '.');
          if (!/^\d*\.?\d*$/.test(normalized)) return;
          setDraft(normalized);
          const parsed = normalized.trim() === '' || normalized === '.' ? 0 : Number(normalized);
          if (Number.isFinite(parsed)) {
            onChange(parsed);
          }
        }}
        onBlur={() => {
          focusedRef.current = false;
          const parsed = draft.trim() === '' || draft === '.' ? 0 : Number(draft);
          const resolved = Number.isFinite(parsed) && parsed > 0 ? roundPendingPrice(parsed, rules) : 0;
          setDraft(resolved > 0 ? String(resolved) : '');
          if (resolved !== value) onChange(resolved);
        }}
      />

      {showClearButton ? (
        <FastPressable
          disabled={disabled}
          onPress={() => { setDraft(''); onChange(0); }}
          accessibilityLabel={`Clear ${label}`}
          style={[styles.stepperClearBtn, { opacity: disabled ? 0.3 : 0.8 }]}
        >
          <Text maxFontSizeMultiplier={1.25} style={[styles.stepperClearText, { color: textMuted }]}>×</Text>
        </FastPressable>
      ) : null}

      <FastPressable
        disabled={disabled}
        onPress={() => adjust(1)}
        accessibilityLabel={`Increase ${label}`}
        style={[styles.stepperBtnRight, { borderLeftColor: borderColor, opacity: disabled ? 0.45 : 1 }]}
      >
        <Text maxFontSizeMultiplier={1.25} style={[styles.stepperSymbolText, { color: textSub }]}>+</Text>
      </FastPressable>
    </View>
  </View>;
});

export type PendingExpirationOptionKey = 'GTC' | 'DAY' | 'SPECIFIED' | 'SPECIFIED_DAY';

export type PendingExpirationSelection = {
  timeInForce: PendingTimeInForce;
  expiry: number | null;
  specifiedMode?: 'datetime' | 'day';
};

// Resolves the target time-in-force and Unix-seconds expiry when selecting a segmented expiration option.
export function resolvePendingExpirationOptionSelection(
  key: PendingExpirationOptionKey,
  currentExpiry: number | null,
  nowMs = Date.now(),
): PendingExpirationSelection {
  if (key === 'GTC') {
    return { timeInForce: 'GTC', expiry: null };
  }
  if (key === 'DAY') {
    return { timeInForce: 'DAY', expiry: null };
  }

  const nowDate = new Date(nowMs);
  const nowSec = Math.floor(nowMs / 1000);

  if (key === 'SPECIFIED') {
    let nextTs = defaultSpecifiedDateTimeExpirySeconds(nowDate);
    if (currentExpiry && currentExpiry > nowSec) {
      const current = new Date(currentExpiry * 1000);
      current.setSeconds(0, 0);
      const candidate = Math.floor(current.getTime() / 1000);
      if (candidate > nowSec) {
        nextTs = candidate;
      }
    }
    return { timeInForce: 'GTD', expiry: nextTs, specifiedMode: 'datetime' };
  }

  // SPECIFIED_DAY: date-only expiration anchored to 23:59:59 UTC of the chosen UTC calendar day.
  const safeNowSec = Math.max(1, nowSec);
  const todayUtcEnd = endOfUtcDaySeconds(safeNowSec);
  const defaultUtcEnd = todayUtcEnd > nowSec + 60 ? todayUtcEnd : endOfUtcDaySeconds(safeNowSec + 86400);
  const candidate = currentExpiry && currentExpiry > nowSec ? endOfUtcDaySeconds(currentExpiry) : 0;
  const nextTs = candidate > nowSec ? candidate : defaultUtcEnd;
  return { timeInForce: 'SPECIFIED_DAY', expiry: nextTs, specifiedMode: 'day' };
}

function isEndOfUtcDayTimestamp(expirySeconds: number | null | undefined): boolean {
  if (typeof expirySeconds !== 'number' || !Number.isFinite(expirySeconds) || expirySeconds <= 0) {
    return false;
  }
  const date = new Date(expirySeconds * 1000);
  return date.getUTCHours() === 23 && date.getUTCMinutes() === 59 && date.getUTCSeconds() === 59;
}

function utcEndOfDaySecondsFromDateString(dateString: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const utcSec = Math.floor(Date.UTC(y, m - 1, d, 23, 59, 59) / 1000);
  return Number.isFinite(utcSec) && utcSec > 0 ? utcSec : null;
}

function utcEndOfDaySecondsFromDate(date: Date): number | null {
  if (Number.isNaN(date.getTime())) return null;
  const utcSec = Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59) / 1000,
  );
  return Number.isFinite(utcSec) && utcSec > 0 ? utcSec : null;
}

const EXPIRATION_OPTIONS: ReadonlyArray<{ key: PendingExpirationOptionKey; label: string; flex: number }> = [
  { key: 'GTC', label: 'GTC', flex: 0.68 },
  { key: 'DAY', label: 'Today', flex: 0.88 },
  { key: 'SPECIFIED', label: 'Specified', flex: 1.16 },
  { key: 'SPECIFIED_DAY', label: 'Specified day', flex: 1.56 },
];

// Segmented GTC / Today / Specified / Specified day expiration selector with calendar and optional HH:mm time input.
export const PendingExpirationPicker = memo(function PendingExpirationPicker({ value, expiry, onChange, disabled = false, plain = false }: {
  value: PendingTimeInForce; expiry: number | null; onChange: (value: PendingTimeInForce, expiry: number | null) => void; disabled?: boolean; plain?: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const { width: windowWidth, fontScale } = useSafePendingWindowMetrics();
  const [cardWidth, setCardWidth] = useState(0);
  const availableWidth = cardWidth > 0 ? cardWidth : windowWidth;
  const compactExpirationLabels = availableWidth > 0 && availableWidth < Math.round(270 * fontScale);
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.68)';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';
  const accentColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';

  // Distinguish date+time ("Specified", seconds === 0) from date-only ("Specified day", UTC 23:59:59).
  const [specifiedMode, setSpecifiedMode] = useState<'datetime' | 'day'>(() =>
    value === 'SPECIFIED_DAY' || isEndOfUtcDayTimestamp(expiry) || isEndOfLocalDayTimestamp(expiry)
      ? 'day'
      : 'datetime',
  );

  useEffect(() => {
    if (value === 'SPECIFIED_DAY') {
      setSpecifiedMode('day');
    } else if (value === 'GTD' && expiry && expiry > 0) {
      setSpecifiedMode(isEndOfUtcDayTimestamp(expiry) || isEndOfLocalDayTimestamp(expiry) ? 'day' : 'datetime');
    }
  }, [value, expiry]);

  const isDayOnlyMode = value === 'SPECIFIED_DAY' || specifiedMode === 'day';
  const fallbackExpiry = isDayOnlyMode
    ? resolvePendingExpirationOptionSelection('SPECIFIED_DAY', null).expiry ?? defaultSpecifiedDayExpirySeconds()
    : defaultSpecifiedDateTimeExpirySeconds();
  const activeExpiry = expiry && expiry > 0 ? expiry : fallbackExpiry;
  const selectedDate = new Date(activeExpiry * 1000);
  const selectedDay = isDayOnlyMode
    ? selectedDate.toISOString().slice(0, 10)
    : formatPendingExpiryDate(selectedDate);
  const [timeDraft, setTimeDraft] = useState(formatPendingExpiryTime(selectedDate));

  // Keep the clock input synced whenever `activeExpiry` changes via calendar or parent reset.
  useEffect(() => { setTimeDraft(formatPendingExpiryTime(new Date(activeExpiry * 1000))); }, [activeExpiry]);

  const activeKey: PendingExpirationOptionKey =
    value === 'GTC'
      ? 'GTC'
      : value === 'DAY'
        ? 'DAY'
        : isDayOnlyMode
          ? 'SPECIFIED_DAY'
          : 'SPECIFIED';

  const showsCalendar = value === 'GTD' || value === 'SPECIFIED_DAY';
  const isDateTimeMode = value !== 'SPECIFIED_DAY' && specifiedMode === 'datetime';
  const isDarkTheme = T.bg !== '#F2F4F8' && T.bg !== '#F2F2F7' && T.glass2 !== '#FFFFFF';
  const nativePickerModule = showsCalendar ? getNativeDateTimePickerModule() : null;
  const NativeIosDateTimePicker = Platform.OS === 'ios' ? (nativePickerModule?.default ?? null) : null;
  const androidDateTimePicker = Platform.OS === 'android' ? (nativePickerModule?.DateTimePickerAndroid ?? null) : null;

  const resolveMinimumPickerDate = () => {
    const now = new Date();
    if (isDayOnlyMode) {
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
    }
    return now;
  };

  const commitNativePickedDate = (pickedDate: Date | undefined) => {
    if (disabled || !pickedDate || Number.isNaN(pickedDate.getTime())) return;
    if (isDayOnlyMode) {
      const utcSec = utcEndOfDaySecondsFromDate(pickedDate);
      if (utcSec !== null) {
        onChange('SPECIFIED_DAY', utcSec);
      }
      return;
    }
    const next = new Date(pickedDate.getTime());
    next.setSeconds(0, 0);
    const sec = Math.floor(next.getTime() / 1000);
    if (Number.isFinite(sec) && sec > 0) {
      onChange('GTD', sec);
    }
  };

  const openAndroidTimeDialog = (baseDate: Date) => {
    if (disabled || !androidDateTimePicker) return;
    androidDateTimePicker.open({
      value: baseDate,
      mode: 'time',
      is24Hour: true,
      onValueChange: (_event: unknown, pickedTime?: Date) => {
        if (disabled || !pickedTime || Number.isNaN(pickedTime.getTime())) return;
        const merged = new Date(baseDate.getTime());
        merged.setHours(pickedTime.getHours(), pickedTime.getMinutes(), 0, 0);
        commitNativePickedDate(merged);
      },
    });
  };

  const openAndroidDateDialog = () => {
    if (disabled || !androidDateTimePicker) return;
    const minDate = resolveMinimumPickerDate();
    const initialDate = selectedDate.getTime() < minDate.getTime() ? minDate : selectedDate;
    androidDateTimePicker.open({
      value: initialDate,
      mode: 'date',
      minimumDate: minDate,
      timeZoneName: isDayOnlyMode ? 'UTC' : undefined,
      onValueChange: (_event: unknown, pickedDate?: Date) => {
        if (disabled || !pickedDate || Number.isNaN(pickedDate.getTime())) return;
        if (isDayOnlyMode) {
          commitNativePickedDate(pickedDate);
          return;
        }
        const merged = new Date(
          pickedDate.getFullYear(),
          pickedDate.getMonth(),
          pickedDate.getDate(),
          selectedDate.getHours(),
          selectedDate.getMinutes(),
          0,
          0,
        );
        commitNativePickedDate(merged);
        openAndroidTimeDialog(merged);
      },
    });
  };

  const handleSelectOption = (key: PendingExpirationOptionKey) => {
    if (disabled) return;
    const selection = resolvePendingExpirationOptionSelection(key, expiry);
    if (selection.specifiedMode) {
      setSpecifiedMode(selection.specifiedMode);
    }
    onChange(selection.timeInForce, selection.expiry);
  };

  const calendarMarkedDates = React.useMemo(
    () => ({ [selectedDay]: { selected: true, selectedColor: accentColor } }),
    [accentColor, selectedDay],
  );
  const calendarTheme = React.useMemo(
    () => ({
      calendarBackground: softBg,
      dayTextColor: textColor,
      monthTextColor: textColor,
      textDisabledColor: textMuted,
      arrowColor: accentColor,
    }),
    [accentColor, softBg, textColor, textMuted],
  );
  const calendarMinDate = React.useMemo(
    () => (
      isDayOnlyMode
        ? new Date().toISOString().slice(0, 10)
        : formatPendingExpiryDate(new Date())
    ),
    [isDayOnlyMode],
  );
  const handleCalendarDayPress = React.useCallback((day: { dateString: string }) => {
    if (disabled) return;
    if (isDayOnlyMode) {
      const utcSec = utcEndOfDaySecondsFromDateString(day.dateString);
      if (utcSec === null) return;
      onChange('SPECIFIED_DAY', utcSec);
      return;
    }
    const next = pendingExpiryWithLocalDate(new Date(activeExpiry * 1000), day.dateString);
    if (next) onChange('GTD', Math.floor(next.getTime() / 1000));
  }, [activeExpiry, disabled, isDayOnlyMode, onChange]);

  // Render the 4-way expiration bar (GTC, Today, Specified, Specified day), plus calendar (and HH:mm clock for Specified).
  return <View
    onLayout={(event) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      if (nextWidth > 0) {
        setCardWidth((current) => (current === nextWidth ? current : nextWidth));
      }
    }}
    style={
      plain
        ? [styles.expirationCardPlain, { borderBottomColor: borderColor }]
        : [styles.expirationCard, { borderColor, backgroundColor: panelBg }]
    }
  >
    <View style={styles.expirationHeaderRow}>
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        maxFontSizeMultiplier={1.25}
        style={[styles.expirationTitle, { flex: 1, minWidth: 0, color: textColor }]}
      >
        Expiration
      </Text>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.78}
        maxFontSizeMultiplier={1.25}
        style={[styles.expirationValueText, { color: textMuted }]}
      >
        {activeKey === 'GTC'
          ? 'GTC'
          : activeKey === 'DAY'
            ? 'Today'
            : activeKey === 'SPECIFIED_DAY'
              ? selectedDay
              : `${selectedDay} ${formatPendingExpiryTime(selectedDate)}`}
      </Text>
    </View>

    <View
      style={
        plain
          ? styles.expirationSegmentBarPlain
          : [styles.expirationSegmentBar, { borderColor, backgroundColor: softBg }]
      }
    >
      {EXPIRATION_OPTIONS.map(option => {
        const active = activeKey === option.key;

        return <FastPressable
          key={option.key}
          testID={`pending-expiration-${option.key.toLowerCase()}`}
          disabled={disabled}
          onPress={() => handleSelectOption(option.key)}
          accessibilityRole="button"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: active, disabled }}
          style={[
            styles.expirationSegmentBtn,
            plain && styles.expirationSegmentBtnPlain,
            {
              flex: option.flex,
              borderWidth: !plain && active ? 1 : 0,
              borderColor: !plain && active ? 'rgba(59, 130, 246, 0.55)' : 'transparent',
              backgroundColor: active ? 'rgba(59, 130, 246, 0.16)' : 'transparent',
              opacity: disabled ? 0.5 : 1,
            },
          ]}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            adjustsFontSizeToFit={Platform.OS === 'ios'}
            minimumFontScale={0.82}
            maxFontSizeMultiplier={1.25}
            style={[
              styles.expirationSegmentLabel,
              compactExpirationLabels && styles.expirationSegmentLabelCompact,
              {
                color: active ? accentColor : textSub,
                fontWeight: active ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
              },
            ]}
          >
            {option.label}
          </Text>
        </FastPressable>;
      })}
    </View>

    {showsCalendar ? <View style={styles.calendarWrap}>
      {NativeIosDateTimePicker ? (
        <View style={[styles.iosPickerWrap, { borderColor, backgroundColor: plain ? 'transparent' : softBg }]}>
          <NativeIosDateTimePicker
            testID="pending-expiration-native-ios-picker"
            value={selectedDate.getTime() < resolveMinimumPickerDate().getTime() ? resolveMinimumPickerDate() : selectedDate}
            mode={isDateTimeMode ? 'datetime' : 'date'}
            display="inline"
            minimumDate={resolveMinimumPickerDate()}
            timeZoneName={isDayOnlyMode ? 'UTC' : undefined}
            accentColor={accentColor}
            themeVariant={isDarkTheme ? 'dark' : 'light'}
            disabled={disabled}
            onValueChange={(_event: unknown, pickedDate?: Date) => {
              commitNativePickedDate(pickedDate);
            }}
          />
        </View>
      ) : androidDateTimePicker ? (
        <View style={styles.androidPickerRow}>
          <FastPressable
            testID="pending-expiration-android-date"
            disabled={disabled}
            onPress={openAndroidDateDialog}
            accessibilityRole="button"
            accessibilityLabel="Expiration date"
            style={[
              styles.androidDateBtn,
              { borderColor, backgroundColor: softBg, opacity: disabled ? 0.5 : 1 },
            ]}
          >
            <Text maxFontSizeMultiplier={1.25} style={[styles.androidPickerLabel, { color: textMuted }]}>
              {isDayOnlyMode ? 'Date (UTC)' : 'Date'}
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
              maxFontSizeMultiplier={1.25}
              style={[styles.androidPickerValue, { color: textColor }]}
            >
              {selectedDay}
            </Text>
          </FastPressable>

          {isDateTimeMode ? (
            <FastPressable
              testID="pending-expiration-android-time"
              disabled={disabled}
              onPress={() => openAndroidTimeDialog(selectedDate)}
              accessibilityRole="button"
              accessibilityLabel="Expiration time"
              style={[
                styles.androidTimeBtn,
                { borderColor, backgroundColor: softBg, opacity: disabled ? 0.5 : 1 },
              ]}
            >
              <Text maxFontSizeMultiplier={1.25} style={[styles.androidPickerLabel, { color: textMuted }]}>
                Time
              </Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
                style={[styles.androidPickerValue, { color: textColor }]}
              >
                {formatPendingExpiryTime(selectedDate)}
              </Text>
            </FastPressable>
          ) : null}
        </View>
      ) : (
        <>
          <Calendar
            current={selectedDay}
            minDate={calendarMinDate}
            onDayPress={handleCalendarDayPress}
            markedDates={calendarMarkedDates}
            theme={calendarTheme}
          />
          {value !== 'SPECIFIED_DAY' && specifiedMode === 'datetime' ? (
            <TextInput
              value={timeDraft}
              editable={!disabled}
              accessibilityLabel="Expiration time"
              placeholder="HH:mm"
              placeholderTextColor={textMuted}
              style={[styles.timeInput, { color: textColor, borderColor, backgroundColor: softBg }]}
              onChangeText={text => {
                setTimeDraft(text);
                const next = pendingExpiryWithLocalTime(selectedDate, text);
                if (!disabled && next) onChange('GTD', Math.floor(next.getTime() / 1000));
              }}
              onBlur={() => setTimeDraft(formatPendingExpiryTime(selectedDate))}
            />
          ) : null}
        </>
      )}
    </View> : null}
  </View>;
});

// Self-subscribing Bid/Ask card leaf: when `symbol` is supplied (PendingOrderScreen),
// updates directly at 66ms without re-rendering the surrounding PendingOrderFields form.
const PendingBidAskCard = memo(function PendingBidAskCard({
  symbol,
  active,
  bid,
  ask,
  rules,
  borderColor,
  panelBg,
  textColor,
  textMuted,
}: {
  symbol?: string;
  active?: boolean;
  bid?: number;
  ask?: number;
  rules: PendingPriceRules;
  borderColor: string;
  panelBg: string;
  textColor: string;
  textMuted: string;
}) {
  const liveQuote = useLiveQuoteSnapshot(symbol ?? '', Boolean(symbol) && (active ?? true), 66);
  const effectiveBid =
    symbol && typeof liveQuote?.bid === 'number' && liveQuote.bid > 0 ? liveQuote.bid : bid;
  const effectiveAsk =
    symbol && typeof liveQuote?.ask === 'number' && liveQuote.ask > 0 ? liveQuote.ask : ask;

  return (
    <View style={[styles.bidAskCard, { borderColor, backgroundColor: panelBg }]}>
      <View style={styles.bidSide}>
        <Text maxFontSizeMultiplier={1.25} style={[styles.bidAskLabel, { color: textMuted }]}>Bid</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} maxFontSizeMultiplier={1.25} style={[styles.bidAskValue, { color: textColor }]}>
          {formatDisplayPrice(effectiveBid, rules)}
        </Text>
      </View>

      <View style={[styles.bidAskDivider, { backgroundColor: borderColor }]} />

      <View style={styles.askSide}>
        <Text maxFontSizeMultiplier={1.25} style={[styles.bidAskLabel, { color: textMuted }]}>Ask</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.78} maxFontSizeMultiplier={1.25} style={[styles.bidAskValue, { color: textColor }]}>
          {formatDisplayPrice(effectiveAsk, rules)}
        </Text>
      </View>
    </View>
  );
});

// Isolated comment leaf so comment keystrokes never re-render the 4 price fields or expiration calendar.
const PendingCommentField = memo(function PendingCommentField({
  disabled,
  readOnlyNotice,
  initialComment,
  borderColor,
  panelBg,
  textColor,
  textMuted,
  accentColor,
}: {
  disabled?: boolean;
  readOnlyNotice?: boolean;
  initialComment?: string | null;
  borderColor: string;
  panelBg: string;
  textColor: string;
  textMuted: string;
  accentColor: string;
}) {
  const [commentText, setCommentText] = useState(initialComment ?? '');

  useEffect(() => {
    if (readOnlyNotice) {
      setCommentText(initialComment ?? '');
    }
  }, [initialComment, readOnlyNotice]);

  return (
    <View style={[styles.commentCard, { borderColor, backgroundColor: panelBg, opacity: disabled ? 0.65 : 1 }]}>
      <Text style={[styles.commentLabel, { color: textMuted }]}>Comment</Text>
      <TextInput
        value={commentText}
        editable={!disabled}
        onChangeText={setCommentText}
        placeholder={readOnlyNotice ? 'Comment cannot be modified' : 'Add comment'}
        placeholderTextColor={disabled ? textMuted : accentColor}
        maxLength={31}
        style={[styles.commentInput, { color: disabled ? textMuted : textColor }]}
      />
    </View>
  );
});

type PendingOrderFieldsProps = {
  symbol?: string;
  active?: boolean;
  type: string; price: number; priceLimit: number; sl: number; tp: number;
  onPrice: (value: number) => void; onPriceLimit: (value: number) => void;
  onSl: (value: number) => void; onTp: (value: number) => void;
  timeInForce: PendingTimeInForce; expiry: number | null;
  onExpiration: (mode: PendingTimeInForce, expiry: number | null) => void;
  rules: PendingPriceRules; bid?: number; ask?: number; disabled?: boolean;
  comment?: string | null;
  commentDisabled?: boolean;
};

function arePendingOrderFieldsPropsEqual(
  prev: PendingOrderFieldsProps,
  next: PendingOrderFieldsProps,
): boolean {
  const selfSubscribes = Boolean(next.symbol);
  const keys = Object.keys(next) as Array<keyof PendingOrderFieldsProps>;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    if (selfSubscribes && (key === 'bid' || key === 'ask')) {
      continue;
    }
    if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

// Combined pending-order form section showing Bid/Ask, Trigger/Stop-Limit prices, SL/TP, Expiration, and Comment.
export const PendingOrderFields = memo(function PendingOrderFields(props: PendingOrderFieldsProps) {
  const T = useTheme() as Record<string, any>;
  const textColor = T.text ?? '#F8FAFC';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const accentColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';

  // Derive the effective entry price and safe minimum offset (strictly beyond stopsLevel)
  // used to seed SL/TP on first +/- tap.
  const entry = isStopLimitPendingType(props.type) ? props.priceLimit : props.price;
  const step = props.rules.tickSize && props.rules.tickSize > 0 ? props.rules.tickSize : pendingPoint(props.rules);
  const offset = Math.max(pendingMinimumDistance(props.rules) + step, step * 10);
  const buy = props.type.startsWith('buy');

  return <View style={styles.fieldsRoot}>
    {/* Live Bid / Ask Card */}
    <PendingBidAskCard
      symbol={props.symbol}
      active={props.active}
      bid={props.bid}
      ask={props.ask}
      rules={props.rules}
      borderColor={borderColor}
      panelBg={panelBg}
      textColor={textColor}
      textMuted={textMuted}
    />

    {/* Price / Stop Limit Price Cards */}
    <PendingPriceField
      label="Trigger Price"
      value={props.price}
      onChange={props.onPrice}
      rules={props.rules}
      disabled={props.disabled}
      isBuyOrder={buy}
      allowClear={false}
    />
    {isStopLimitPendingType(props.type) ? (
      <PendingPriceField
        label="Stop Limit Price"
        value={props.priceLimit}
        onChange={props.onPriceLimit}
        rules={props.rules}
        disabled={props.disabled}
        isBuyOrder={buy}
        allowClear={false}
      />
    ) : null}

    {/* Stop Loss & Take Profit Cards */}
    <PendingPriceField
      label="Stop Loss"
      value={props.sl}
      onChange={props.onSl}
      rules={props.rules}
      seed={entry + (buy ? -offset : offset)}
      disabled={props.disabled}
      isBuyOrder={buy}
      allowClear={true}
    />
    <PendingPriceField
      label="Take Profit"
      value={props.tp}
      onChange={props.onTp}
      rules={props.rules}
      seed={entry + (buy ? offset : -offset)}
      disabled={props.disabled}
      isBuyOrder={buy}
      allowClear={true}
    />

    {/* Compact Segmented Expiration Card */}
    <PendingExpirationPicker
      value={props.timeInForce}
      expiry={props.expiry}
      onChange={props.onExpiration}
      disabled={props.disabled}
    />

    {/* Comment Card */}
    <PendingCommentField
      disabled={props.disabled || props.commentDisabled}
      readOnlyNotice={Boolean(props.commentDisabled)}
      initialComment={props.comment}
      borderColor={borderColor}
      panelBg={panelBg}
      textColor={textColor}
      textMuted={textMuted}
      accentColor={accentColor}
    />
  </View>;
}, arePendingOrderFieldsPropsEqual);

const createPendingOrderFieldsStyles = <T extends StyleSheet.NamedStyles<T>>(sheet: T): T =>
  typeof StyleSheet !== 'undefined' && typeof StyleSheet?.create === 'function'
    ? StyleSheet.create(sheet)
    : sheet;

const styles = createPendingOrderFieldsStyles({
  fieldsRoot: {
    gap: 8,
  },
  priceFieldCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
  },
  priceFieldCardStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 6,
  },
  priceLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
  },
  priceLabelWrapStacked: {
    flex: 0,
    width: '100%',
  },
  priceLabelText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.1,
  },
  stepperCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 174,
    maxWidth: '100%',
    flexShrink: 1,
    minHeight: 34,
    borderRadius: 7,
    borderWidth: 1,
    overflow: 'hidden',
  },
  stepperCapsuleStacked: {
    width: '100%',
  },
  stepperBtnLeft: {
    width: 32,
    minHeight: 34,
    alignSelf: 'stretch',
    borderRightWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperBtnRight: {
    width: 32,
    minHeight: 34,
    alignSelf: 'stretch',
    borderLeftWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperSymbolText: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    lineHeight: 18,
  },
  stepperInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 34,
    paddingHorizontal: 4,
    paddingVertical: 4,
    textAlign: 'center',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },
  stepperClearBtn: {
    width: 22,
    minHeight: 34,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperClearText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  expirationCard: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  expirationCardPlain: {
    backgroundColor: 'transparent',
    borderRadius: 0,
    borderWidth: 0,
    borderBottomWidth: 1,
    paddingHorizontal: 0,
    paddingVertical: 10,
    gap: 8,
  },
  expirationHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 22,
    gap: 10,
  },
  expirationTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },
  expirationValueText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
  },
  expirationSegmentBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 32,
    borderRadius: 7,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  expirationSegmentBarPlain: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 34,
    borderWidth: 0,
    backgroundColor: 'transparent',
    padding: 0,
    gap: 4,
  },
  expirationSegmentBtn: {
    minHeight: 26,
    paddingHorizontal: 3,
    paddingVertical: 3,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  expirationSegmentBtnPlain: {
    minHeight: 32,
    paddingHorizontal: 6,
    paddingVertical: 5,
    borderRadius: 8,
  },
  expirationSegmentLabel: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 14,
  },
  expirationSegmentLabelCompact: {
    fontSize: FONT_SIZE.micro,
  },
  calendarWrap: {
    gap: 8,
    paddingTop: 4,
  },
  iosPickerWrap: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 4,
    alignItems: 'center',
  },
  androidPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  androidDateBtn: {
    flex: 1.35,
    minHeight: 38,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  androidTimeBtn: {
    flex: 0.9,
    minHeight: 38,
    borderRadius: 7,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  androidPickerLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },
  androidPickerValue: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },
  timeInput: {
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontVariant: ['tabular-nums'],
  },
  bidAskCard: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 40,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  bidSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 12,
  },
  askSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 12,
  },
  bidAskDivider: {
    width: 1,
    height: 16,
  },
  bidAskLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.2,
  },
  bidAskValue: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },
  commentCard: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  commentLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
  },
  commentInput: {
    flex: 1,
    textAlign: 'right',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    paddingVertical: 0,
  },
});
