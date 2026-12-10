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

import { memo, useEffect, useState, type ComponentType } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { LightweightCalendar as Calendar } from '../../ui/components/LightweightCalendar';
import { FastPressable } from '../../ui/components/FastPressable';
import { useTheme } from '../../ui/theme/useTheme';
import { endOfUtcDaySeconds, isStopLimitPendingType, pendingMinimumDistance, pendingPoint, roundPendingPrice, type PendingPriceRules, type PendingTimeInForce } from '../../domain/pendingOrders';
import {
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryEndOfLocalDate,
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
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';

  // Keep a local string draft so the user can type partial decimals (e.g., "1.08.") smoothly.
  const [draft, setDraft] = useState(value > 0 ? String(value) : '');

  // Re-sync the displayed string whenever the parent updates `value` externally (e.g., stepper/reset).
  useEffect(() => { setDraft(value > 0 ? String(value) : ''); }, [value]);

  // Step the price up or down by one broker tick, seeding from a sensible default if currently unset.
  const step = rules.tickSize && rules.tickSize > 0 ? rules.tickSize : pendingPoint(rules);
  const adjust = (direction: number) => {
    const base = value > 0 ? value : (seed > 0 ? seed : step * 100);
    onChange(roundPendingPrice(Math.max(step, base + direction * step), rules));
  };

  const appearance = resolvePendingFieldAppearance(label, isBuyOrder, T);
  const isSet = value > 0;
  const showClearButton = allowClear && isSet;

  // Render field label on the left and the compact "- | input | x | +" stepper capsule on the right.
  return <View style={{
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: borderColor,
    backgroundColor: panelBg,
    gap: 10,
  }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0 }}>
      <Text
        numberOfLines={1}
        style={{
          color: textColor,
          fontSize: FONT_SIZE.md,
          fontWeight: FONT_WEIGHT.medium,
          letterSpacing: 0.1,
        }}
      >
        {label}
      </Text>
    </View>

    {/* Unified Inset Stepper Capsule */}
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      width: 174,
      height: 34,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: borderColor,
      backgroundColor: softBg,
      overflow: 'hidden',
    }}>
      <FastPressable
        disabled={disabled}
        onPress={() => adjust(-1)}
        accessibilityLabel={`Decrease ${label}`}
        style={{
          width: 32,
          height: 34,
          borderRightWidth: 1,
          borderRightColor: borderColor,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, lineHeight: 18 }}>−</Text>
      </FastPressable>

      <TextInput
        value={draft}
        editable={!disabled}
        keyboardType="decimal-pad"
        accessibilityLabel={label}
        placeholder="Not set"
        placeholderTextColor={textMuted}
        style={{
          flex: 1,
          height: 34,
          paddingHorizontal: 4,
          paddingVertical: 0,
          color: isSet ? appearance.valueColor : textMuted,
          textAlign: 'center',
          fontSize: FONT_SIZE.base,
          fontWeight: FONT_WEIGHT.uiSemibold,
          fontVariant: ['tabular-nums'],
        }}
        onChangeText={text => {
          const normalized = text.replace(',', '.');
          if (!/^\d*\.?\d*$/.test(normalized)) return;
          setDraft(normalized);
          onChange(Number(normalized));
        }}
        onBlur={() => { if (value > 0) onChange(roundPendingPrice(value, rules)); }}
      />

      {showClearButton ? (
        <FastPressable
          disabled={disabled}
          onPress={() => { setDraft(''); onChange(0); }}
          accessibilityLabel={`Clear ${label}`}
          style={{
            width: 22,
            height: 34,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.3 : 0.8,
          }}
        >
          <Text style={{ color: textMuted, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold }}>×</Text>
        </FastPressable>
      ) : null}

      <FastPressable
        disabled={disabled}
        onPress={() => adjust(1)}
        accessibilityLabel={`Increase ${label}`}
        style={{
          width: 32,
          height: 34,
          borderLeftWidth: 1,
          borderLeftColor: borderColor,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Text style={{ color: textSub, fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold, lineHeight: 18 }}>+</Text>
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

// Segmented GTC / Today / Specified / Specified day expiration selector with calendar and optional HH:mm time input.
export const PendingExpirationPicker = memo(function PendingExpirationPicker({ value, expiry, onChange, disabled = false }: {
  value: PendingTimeInForce; expiry: number | null; onChange: (value: PendingTimeInForce, expiry: number | null) => void; disabled?: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.68)';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';
  const accentColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';

  // Distinguish date+time ("Specified", seconds === 0) from date-only ("Specified day", local 23:59:59).
  const [specifiedMode, setSpecifiedMode] = useState<'datetime' | 'day'>(() =>
    value === 'SPECIFIED_DAY' || isEndOfLocalDayTimestamp(expiry) ? 'day' : 'datetime',
  );

  useEffect(() => {
    if (value === 'SPECIFIED_DAY') {
      setSpecifiedMode('day');
    } else if (value === 'GTD' && expiry && expiry > 0) {
      setSpecifiedMode(isEndOfLocalDayTimestamp(expiry) ? 'day' : 'datetime');
    }
  }, [value, expiry]);

  const fallbackExpiry =
    value === 'SPECIFIED_DAY'
      ? resolvePendingExpirationOptionSelection('SPECIFIED_DAY', null).expiry ?? defaultSpecifiedDayExpirySeconds()
      : specifiedMode === 'day'
        ? defaultSpecifiedDayExpirySeconds()
        : defaultSpecifiedDateTimeExpirySeconds();
  const activeExpiry = expiry && expiry > 0 ? expiry : fallbackExpiry;
  const selectedDate = new Date(activeExpiry * 1000);
  const selectedDay =
    value === 'SPECIFIED_DAY'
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
        : value === 'SPECIFIED_DAY' || specifiedMode === 'day'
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
    if (value === 'SPECIFIED_DAY') {
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
    }
    if (specifiedMode === 'day') {
      return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    }
    return now;
  };

  const commitNativePickedDate = (pickedDate: Date | undefined) => {
    if (disabled || !pickedDate || Number.isNaN(pickedDate.getTime())) return;
    if (value === 'SPECIFIED_DAY') {
      const utcSec = Math.floor(
        Date.UTC(pickedDate.getUTCFullYear(), pickedDate.getUTCMonth(), pickedDate.getUTCDate(), 23, 59, 59) / 1000,
      );
      if (Number.isFinite(utcSec) && utcSec > 0) {
        onChange('SPECIFIED_DAY', utcSec);
      }
      return;
    }
    if (specifiedMode === 'day') {
      const endOfDay = new Date(
        pickedDate.getFullYear(),
        pickedDate.getMonth(),
        pickedDate.getDate(),
        23,
        59,
        59,
        0,
      );
      const sec = Math.floor(endOfDay.getTime() / 1000);
      if (Number.isFinite(sec) && sec > 0) {
        onChange('GTD', sec);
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
      timeZoneName: value === 'SPECIFIED_DAY' ? 'UTC' : undefined,
      onValueChange: (_event: unknown, pickedDate?: Date) => {
        if (disabled || !pickedDate || Number.isNaN(pickedDate.getTime())) return;
        if (value === 'SPECIFIED_DAY' || specifiedMode === 'day') {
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

  const options: ReadonlyArray<{ key: PendingExpirationOptionKey; label: string; flex: number }> = [
    { key: 'GTC', label: 'GTC', flex: 0.68 },
    { key: 'DAY', label: 'Today', flex: 0.88 },
    { key: 'SPECIFIED', label: 'Specified', flex: 1.16 },
    { key: 'SPECIFIED_DAY', label: 'Specified day', flex: 1.56 },
  ];

  const handleSelectOption = (key: PendingExpirationOptionKey) => {
    if (disabled) return;
    const selection = resolvePendingExpirationOptionSelection(key, expiry);
    if (selection.specifiedMode) {
      setSpecifiedMode(selection.specifiedMode);
    }
    onChange(selection.timeInForce, selection.expiry);
  };

  // Render the 4-way expiration bar (GTC, Today, Specified, Specified day), plus calendar (and HH:mm clock for Specified).
  return <View style={{
    borderRadius: 10,
    borderWidth: 1,
    borderColor: borderColor,
    backgroundColor: panelBg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 22, gap: 10 }}>
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={{ flex: 1, minWidth: 0, color: textColor, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.medium }}
      >
        Expiration
      </Text>
      <Text
        numberOfLines={1}
        style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, fontVariant: ['tabular-nums'] }}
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

    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      height: 32,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: borderColor,
      backgroundColor: softBg,
      padding: 2,
      gap: 2,
    }}>
      {options.map(option => {
        const active = activeKey === option.key;

        return <FastPressable
          key={option.key}
          testID={`pending-expiration-${option.key.toLowerCase()}`}
          disabled={disabled}
          onPress={() => handleSelectOption(option.key)}
          accessibilityRole="button"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: active, disabled }}
          style={{
            flex: option.flex,
            height: 26,
            paddingHorizontal: 3,
            borderRadius: 5,
            borderWidth: active ? 1 : 0,
            borderColor: active ? 'rgba(59, 130, 246, 0.55)' : 'transparent',
            backgroundColor: active ? 'rgba(59, 130, 246, 0.18)' : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.5 : 1,
          }}
        >
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            adjustsFontSizeToFit={Platform.OS === 'ios'}
            minimumFontScale={0.82}
            style={{
              color: active ? accentColor : textSub,
              fontWeight: active ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
              fontSize: FONT_SIZE.xs,
              lineHeight: 14,
            }}
          >
            {option.label}
          </Text>
        </FastPressable>;
      })}
    </View>

    {showsCalendar ? <View style={{ gap: 8, paddingTop: 4 }}>
      {NativeIosDateTimePicker ? (
        <View style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: borderColor,
          backgroundColor: softBg,
          paddingHorizontal: 6,
          paddingVertical: 4,
          alignItems: 'center',
        }}>
          <NativeIosDateTimePicker
            testID="pending-expiration-native-ios-picker"
            value={selectedDate.getTime() < resolveMinimumPickerDate().getTime() ? resolveMinimumPickerDate() : selectedDate}
            mode={isDateTimeMode ? 'datetime' : 'date'}
            display="inline"
            minimumDate={resolveMinimumPickerDate()}
            timeZoneName={value === 'SPECIFIED_DAY' ? 'UTC' : undefined}
            accentColor={accentColor}
            themeVariant={isDarkTheme ? 'dark' : 'light'}
            disabled={disabled}
            onValueChange={(_event: unknown, pickedDate?: Date) => {
              commitNativePickedDate(pickedDate);
            }}
          />
        </View>
      ) : androidDateTimePicker ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <FastPressable
            testID="pending-expiration-android-date"
            disabled={disabled}
            onPress={openAndroidDateDialog}
            accessibilityRole="button"
            accessibilityLabel="Expiration date"
            style={{
              flex: 1.35,
              minHeight: 38,
              borderRadius: 7,
              borderWidth: 1,
              borderColor: borderColor,
              backgroundColor: softBg,
              paddingHorizontal: 10,
              paddingVertical: 7,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium }}>
              {value === 'SPECIFIED_DAY' ? 'Date (UTC)' : 'Date'}
            </Text>
            <Text style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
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
              style={{
                flex: 0.9,
                minHeight: 38,
                borderRadius: 7,
                borderWidth: 1,
                borderColor: borderColor,
                backgroundColor: softBg,
                paddingHorizontal: 10,
                paddingVertical: 7,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                opacity: disabled ? 0.5 : 1,
              }}
            >
              <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium }}>
                Time
              </Text>
              <Text style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
                {formatPendingExpiryTime(selectedDate)}
              </Text>
            </FastPressable>
          ) : null}
        </View>
      ) : (
        <>
          <Calendar
            current={selectedDay}
            minDate={
              value === 'SPECIFIED_DAY'
                ? new Date().toISOString().slice(0, 10)
                : formatPendingExpiryDate(new Date())
            }
            onDayPress={day => {
              if (disabled) return;
              if (value === 'SPECIFIED_DAY') {
                const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.dateString);
                if (!match) return;
                const [, y, m, d] = match.map(Number);
                const utcSec = Math.floor(Date.UTC(y, m - 1, d, 23, 59, 59) / 1000);
                if (!Number.isFinite(utcSec) || utcSec <= 0) return;
                onChange(value, utcSec);
                return;
              }
              const next = specifiedMode === 'day'
                ? pendingExpiryEndOfLocalDate(day.dateString)
                : pendingExpiryWithLocalDate(selectedDate, day.dateString);
              if (next) onChange('GTD', Math.floor(next.getTime() / 1000));
            }}
            markedDates={{ [selectedDay]: { selected: true, selectedColor: accentColor } }}
            theme={{
              calendarBackground: softBg,
              dayTextColor: textColor,
              monthTextColor: textColor,
              textDisabledColor: textMuted,
              arrowColor: accentColor,
            }}
          />
          {value !== 'SPECIFIED_DAY' && specifiedMode === 'datetime' ? (
            <TextInput
              value={timeDraft}
              editable={!disabled}
              accessibilityLabel="Expiration time"
              placeholder="HH:mm"
              placeholderTextColor={textMuted}
              style={{
                color: textColor,
                borderColor: borderColor,
                borderWidth: 1,
                borderRadius: 7,
                paddingHorizontal: 10,
                paddingVertical: 6,
                backgroundColor: softBg,
                fontVariant: ['tabular-nums'],
              }}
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

// Combined pending-order form section showing Bid/Ask, Trigger/Stop-Limit prices, SL/TP, Expiration, and Comment.
export function PendingOrderFields(props: {
  type: string; price: number; priceLimit: number; sl: number; tp: number;
  onPrice: (value: number) => void; onPriceLimit: (value: number) => void;
  onSl: (value: number) => void; onTp: (value: number) => void;
  timeInForce: PendingTimeInForce; expiry: number | null;
  onExpiration: (mode: PendingTimeInForce, expiry: number | null) => void;
  rules: PendingPriceRules; bid?: number; ask?: number; disabled?: boolean;
}) {
  const T = useTheme() as Record<string, any>;
  const textColor = T.text ?? '#F8FAFC';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const panelBg = T.glass2 ?? '#1E1E1E';
  const softBg = T.glass1 ?? '#141414';

  // Derive the effective entry price and safe minimum offset used to seed SL/TP on first +/- tap.
  const entry = isStopLimitPendingType(props.type) ? props.priceLimit : props.price;
  const offset = Math.max(pendingMinimumDistance(props.rules), (props.rules.tickSize || pendingPoint(props.rules)) * 10);
  const buy = props.type.startsWith('buy');
  const [commentText, setCommentText] = useState('');
  const accentColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';

  return <View style={{ gap: 8 }}>
    {/* Live Bid / Ask Card */}
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: borderColor,
      backgroundColor: panelBg,
      paddingHorizontal: 12,
      paddingVertical: 6,
    }}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingRight: 12 }}>
        <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }}>Bid</Text>
        <Text numberOfLines={1} style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
          {formatDisplayPrice(props.bid, props.rules)}
        </Text>
      </View>

      <View style={{ width: 1, height: 16, backgroundColor: borderColor }} />

      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 12 }}>
        <Text style={{ color: textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.2 }}>Ask</Text>
        <Text numberOfLines={1} style={{ color: textColor, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.uiSemibold, fontVariant: ['tabular-nums'] }}>
          {formatDisplayPrice(props.ask, props.rules)}
        </Text>
      </View>
    </View>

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
    <View style={{
      minHeight: 42,
      paddingHorizontal: 12,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: borderColor,
      backgroundColor: panelBg,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    }}>
      <Text style={{ color: textMuted, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium }}>Comment</Text>
      <TextInput
        value={commentText}
        editable={!props.disabled}
        onChangeText={setCommentText}
        placeholder="Add comment"
        placeholderTextColor={accentColor}
        maxLength={31}
        style={{
          flex: 1,
          color: textColor,
          textAlign: 'right',
          fontSize: FONT_SIZE.sm,
          fontWeight: FONT_WEIGHT.medium,
          paddingVertical: 0,
        }}
      />
    </View>
  </View>;
}
