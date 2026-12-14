// Form body for the Modify Position and Modify Pending Order sheet.
// Pure controlled form: every value and callback comes from the parent.
// The native expiry date picker is loaded lazily so unit tests can run
// in plain Node without native modules present.

import { memo, useState, type ComponentType } from 'react';
import { ActivityIndicator, Platform, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { FastPressable } from '../../ui/components/FastPressable';
import { FONT_FAMILY, FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import type {
  ModifyPositionDialogMode,
  ModifyPositionModalKind,
  ModifyPositionTarget,
  PendingExpiryMode,
} from './types';

export interface ModifyPositionFormProps {
  kind: ModifyPositionModalKind;
  mode: ModifyPositionDialogMode;
  position: ModifyPositionTarget;
  symbolDisplayText: string;
  digits: number | null;
  active: boolean;
  palette: ModifyPositionPalette;
  isDark: boolean;

  // Volume state
  volumeInput: string;
  volumePrecision: number;
  volumeReadOnly: boolean;
  volumeInvalid: boolean;
  contractVolumeChip: string;
  volumeDelta: { direction: 'increase' | 'decrease' | 'none'; absDelta: number; badgeText: string | null };
  onVolumeChange: (text: string) => void;
  onVolumeBlur: () => void;
  onVolumeStep: (direction: 1 | -1) => void;

  // Mode switching
  onSwitchMode: (nextMode: ModifyPositionDialogMode) => void;

  // Protection (SL / TP) + Points
  slInput: string;
  tpInput: string;
  slPointsDisplay: string;
  tpPointsDisplay: string;
  slInvalid: boolean;
  tpInvalid: boolean;
  protectionDisabled: boolean;
  pointsDisabled: boolean;
  onSlChange: (text: string) => void;
  onTpChange: (text: string) => void;
  onClearSl: () => void;
  onClearTp: () => void;
  onStepSl?: (direction: 1 | -1) => void;
  onStepTp?: (direction: 1 | -1) => void;
  onSlPointsChange: (text: string) => void;
  onTpPointsChange: (text: string) => void;
  onSlFocusChange?: (focused: boolean) => void;
  onTpFocusChange?: (focused: boolean) => void;
  initialFocusProtection?: 'sl' | 'tp' | null;
  slIsLivePreview?: boolean;
  tpIsLivePreview?: boolean;

  // Pending Order specific fields (kind === 'pending-order')
  pendingPriceInput: string;
  pendingPriceInvalid: boolean;
  onPendingPriceChange: (text: string) => void;
  isStopLimitOrder: boolean;
  pendingLimitPriceInput: string;
  pendingLimitPriceInvalid: boolean;
  onPendingLimitPriceChange: (text: string) => void;
  expiryMode: PendingExpiryMode;
  expiryDateMs: number | null;
  onExpiryModeChange: (mode: PendingExpiryMode) => void;
  onExpiryDateMsChange: (ms: number) => void;

  // Comment (maxLength 31)
  commentInput: string;
  onCommentChange: (text: string) => void;

  // Actions & Feedback
  modifyButtonLabel: string;
  closeButtonLabel: string;
  modifyDisabled: boolean;
  closeDisabled: boolean;
  sellMarketDisabled: boolean;
  buyMarketDisabled: boolean;
  isSubmitting: boolean;
  onSubmitModify: () => void;
  onSubmitClose: () => void;
  onSellByMarket: () => void;
  onBuyByMarket: () => void;

  // Inline alert banner (bottom)
  errorBanner: string | null;
  successBanner: string | null;

  // Live quote strip slot or props
  quoteStripNode: React.ReactNode;

  // When true, the parent modal renders the sticky action dock outside the
  // scroll view, so the form body skips its own copy of the buttons.
  hideActionDock?: boolean;
  // When true, vertical spacing inside the form tightens for short phones.
  compact?: boolean;
}

export interface ModifyPositionActionDockProps {
  kind: ModifyPositionModalKind;
  mode: ModifyPositionDialogMode;
  palette: ModifyPositionPalette;
  modifyButtonLabel: string;
  closeButtonLabel: string;
  modifyDisabled: boolean;
  closeDisabled: boolean;
  sellMarketDisabled: boolean;
  buyMarketDisabled: boolean;
  isSubmitting: boolean;
  onSubmitModify: () => void;
  onSubmitClose: () => void;
  onSellByMarket: () => void;
  onBuyByMarket: () => void;
  errorBanner: string | null;
  successBanner: string | null;
  compact?: boolean;
}

type NativeDateTimePickerModule = {
  default?: ComponentType<Record<string, any>>;
  DateTimePickerAndroid?: {
    open: (options: Record<string, any>) => void;
    dismiss?: (mode: 'date' | 'time') => Promise<boolean>;
  };
};

let cachedNativeDateTimePickerModule: NativeDateTimePickerModule | null | undefined;

// Lazily loads the native date picker so tests without native code still pass.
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

// Left-pads a number to two digits for the expiry label.
function pad2(value: number): string {
  return value < 10 ? `0${value}` : `${value}`;
}

// Formats the expiry moment as year-month-day plus hour and minute.
function formatExpiryLabel(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms)) {
    return 'Select date & time';
  }
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) {
    return 'Select date & time';
  }
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

type FocusedField = 'volume' | 'sl' | 'tp' | 'slPoints' | 'tpPoints' | null;

const EXPIRY_OPTIONS: ReadonlyArray<{ key: PendingExpiryMode; label: string }> = [
  { key: 'GTC', label: 'GTC' },
  { key: 'DAY', label: 'Today' },
  { key: 'GTD', label: 'Specified' },
];

const ONE_HOUR_MS = 3600000;
const ONE_DAY_MS = 86400000;

// Sticky execution dock: feedback banner first, then the primary action and
// the Sell / Buy market buttons. The parent modal pins this below the scroll
// view on phones so the buttons and alerts are always visible.
export const ModifyPositionActionDock = memo(function ModifyPositionActionDock(props: ModifyPositionActionDockProps) {
  const {
    kind,
    mode,
    palette,
    modifyButtonLabel,
    closeButtonLabel,
    modifyDisabled,
    closeDisabled,
    sellMarketDisabled,
    buyMarketDisabled,
    isSubmitting,
    onSubmitModify,
    onSubmitClose,
    onSellByMarket,
    onBuyByMarket,
    errorBanner,
    successBanner,
    compact = false,
  } = props;

  return (
    <View style={{ gap: compact ? 8 : 10 }}>
      {errorBanner ? (
        <View
          accessibilityRole="alert"
          style={{
            minHeight: compact ? 36 : 42,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 14,
            paddingVertical: compact ? 7 : 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.alertErrorBorder,
            backgroundColor: palette.alertErrorBg,
          }}
        >
          <Text
            style={{
              color: palette.alertErrorText,
              fontSize: FONT_SIZE.sm,
              fontWeight: FONT_WEIGHT.medium,
              textAlign: 'center',
            }}
          >
            {errorBanner}
          </Text>
        </View>
      ) : successBanner ? (
        <View
          accessibilityRole="alert"
          style={{
            minHeight: compact ? 36 : 42,
            justifyContent: 'center',
            alignItems: 'center',
            paddingHorizontal: 14,
            paddingVertical: compact ? 7 : 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: palette.alertSuccessBorder,
            backgroundColor: palette.alertSuccessBg,
          }}
        >
          <Text
            style={{
              color: palette.alertSuccessText,
              fontSize: FONT_SIZE.sm,
              fontWeight: FONT_WEIGHT.medium,
              textAlign: 'center',
            }}
          >
            {successBanner}
          </Text>
        </View>
      ) : null}
      {mode === 'modify' ? (
        <>
          <FastPressable
            disabled={modifyDisabled}
            onPress={onSubmitModify}
            accessibilityRole="button"
            accessibilityLabel={modifyButtonLabel}
            accessibilityState={{ disabled: modifyDisabled }}
            style={{
              minHeight: compact ? 44 : 46,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              paddingHorizontal: 16,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: palette.modifyBtnBorder,
              backgroundColor: palette.modifyBtnBg,
              opacity: modifyDisabled ? 0.42 : 1,
            }}
          >
            {isSubmitting ? <ActivityIndicator size="small" color={palette.modifyBtnText} /> : null}
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
              style={{
                color: palette.modifyBtnText,
                fontSize: FONT_SIZE.base,
                fontWeight: FONT_WEIGHT.semibold,
                includeFontPadding: false,
              }}
            >
              {isSubmitting ? 'Processing...' : modifyButtonLabel}
            </Text>
          </FastPressable>
          {kind === 'position' ? (
            <View style={{ flexDirection: 'row', gap: compact ? 8 : 10 }}>
              <FastPressable
                disabled={sellMarketDisabled}
                onPress={onSellByMarket}
                accessibilityRole="button"
                accessibilityLabel="Sell"
                accessibilityState={{ disabled: sellMarketDisabled }}
                style={{
                  flex: 1,
                  minHeight: compact ? 42 : 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                  borderRadius: 14,
                  backgroundColor: palette.sellBtnBg,
                  opacity: sellMarketDisabled ? 0.45 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.sellBtnText,
                    fontSize: FONT_SIZE.md,
                    fontWeight: FONT_WEIGHT.semibold,
                    includeFontPadding: false,
                  }}
                >
                  Sell
                </Text>
              </FastPressable>
              <FastPressable
                disabled={buyMarketDisabled}
                onPress={onBuyByMarket}
                accessibilityRole="button"
                accessibilityLabel="Buy"
                accessibilityState={{ disabled: buyMarketDisabled }}
                style={{
                  flex: 1,
                  minHeight: compact ? 42 : 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 12,
                  borderRadius: 14,
                  backgroundColor: palette.buyBtnBg,
                  opacity: buyMarketDisabled ? 0.45 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.buyBtnText,
                    fontSize: FONT_SIZE.md,
                    fontWeight: FONT_WEIGHT.semibold,
                    includeFontPadding: false,
                  }}
                >
                  Buy
                </Text>
              </FastPressable>
            </View>
          ) : null}
        </>
      ) : (
        <FastPressable
          disabled={closeDisabled}
          onPress={onSubmitClose}
          accessibilityRole="button"
          accessibilityLabel={closeButtonLabel}
          accessibilityState={{ disabled: closeDisabled }}
          style={{
            minHeight: compact ? 44 : 46,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            paddingHorizontal: 16,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: palette.closeBtnBorder,
            backgroundColor: palette.closeBtnBg,
            opacity: closeDisabled ? 0.45 : 1,
          }}
        >
          {isSubmitting ? <ActivityIndicator size="small" color={palette.closeBtnText} /> : null}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
            style={{
              color: palette.closeBtnText,
              fontSize: FONT_SIZE.base,
              fontWeight: FONT_WEIGHT.semibold,
              includeFontPadding: false,
            }}
          >
            {isSubmitting ? 'Processing...' : closeButtonLabel}
          </Text>
        </FastPressable>
      )}
    </View>
  );
});

export const ModifyPositionForm = memo(function ModifyPositionForm(props: ModifyPositionFormProps) {
  const {
    kind,
    mode,
    position,
    symbolDisplayText,
    digits,
    active,
    palette,
    isDark,
    volumeInput,
    volumePrecision,
    volumeReadOnly,
    volumeInvalid,
    contractVolumeChip,
    volumeDelta,
    onVolumeChange,
    onVolumeBlur,
    onVolumeStep,
    onSwitchMode,
    slInput,
    tpInput,
    slPointsDisplay,
    tpPointsDisplay,
    slInvalid,
    tpInvalid,
    protectionDisabled,
    pointsDisabled,
    onSlChange,
    onTpChange,
    onClearSl,
    onClearTp,
    onStepSl,
    onStepTp,
    onSlPointsChange,
    onTpPointsChange,
    onSlFocusChange,
    onTpFocusChange,
    initialFocusProtection,
    slIsLivePreview = false,
    tpIsLivePreview = false,
    pendingPriceInput,
    pendingPriceInvalid,
    onPendingPriceChange,
    isStopLimitOrder,
    pendingLimitPriceInput,
    pendingLimitPriceInvalid,
    onPendingLimitPriceChange,
    expiryMode,
    expiryDateMs,
    onExpiryModeChange,
    onExpiryDateMsChange,
    commentInput,
    onCommentChange,
    modifyButtonLabel,
    closeButtonLabel,
    modifyDisabled,
    closeDisabled,
    sellMarketDisabled,
    buyMarketDisabled,
    isSubmitting,
    onSubmitModify,
    onSubmitClose,
    onSellByMarket,
    onBuyByMarket,
    errorBanner,
    successBanner,
    quoteStripNode,
    hideActionDock = false,
    compact = false,
  } = props;

  const [focusedField, setFocusedField] = useState<FocusedField>(null);
  const [iosPickerOpen, setIosPickerOpen] = useState(false);

  // The native picker module is resolved once per render when the GTD field shows.
  const nativePickerModule = expiryMode === 'GTD' ? getNativeDateTimePickerModule() : null;
  const NativeIosDateTimePicker = Platform.OS === 'ios' ? (nativePickerModule?.default ?? null) : null;
  const androidDateTimePicker = Platform.OS === 'android' ? (nativePickerModule?.DateTimePickerAndroid ?? null) : null;
  const nativePickerAware = Platform.OS === 'ios' ? NativeIosDateTimePicker != null : androidDateTimePicker != null;

  // A safe future expiry used by the picker and the quick buttons when none is stored yet.
  const resolveExpiryBaseMs = (): number => {
    const now = Date.now();
    if (expiryDateMs != null && Number.isFinite(expiryDateMs) && expiryDateMs > now) {
      return expiryDateMs;
    }
    return now + ONE_DAY_MS;
  };

  // Commits a picked moment with seconds cleared to zero.
  const commitExpiryDate = (picked: Date | undefined) => {
    if (!picked || Number.isNaN(picked.getTime())) {
      return;
    }
    const next = new Date(picked.getTime());
    next.setSeconds(0, 0);
    const ms = next.getTime();
    if (Number.isFinite(ms) && ms > 0) {
      onExpiryDateMsChange(ms);
    }
  };

  // Opens the Android date dialog, then chains into the time dialog.
  const openAndroidExpiryDialog = () => {
    if (isSubmitting || !androidDateTimePicker) {
      return;
    }
    const baseDate = new Date(resolveExpiryBaseMs());
    const minDate = new Date(Date.now());
    androidDateTimePicker.open({
      value: baseDate,
      mode: 'date',
      minimumDate: minDate,
      onValueChange: (_event: unknown, pickedDate?: Date) => {
        if (isSubmitting || !pickedDate || Number.isNaN(pickedDate.getTime())) {
          return;
        }
        const merged = new Date(
          pickedDate.getFullYear(),
          pickedDate.getMonth(),
          pickedDate.getDate(),
          baseDate.getHours(),
          baseDate.getMinutes(),
          0,
          0,
        );
        androidDateTimePicker.open({
          value: merged,
          mode: 'time',
          is24Hour: true,
          onValueChange: (_timeEvent: unknown, pickedTime?: Date) => {
            if (isSubmitting || !pickedTime || Number.isNaN(pickedTime.getTime())) {
              return;
            }
            const withTime = new Date(merged.getTime());
            withTime.setHours(pickedTime.getHours(), pickedTime.getMinutes(), 0, 0);
            commitExpiryDate(withTime);
          },
        });
      },
    });
  };

  // Handles a tap on the formatted expiry button for each platform.
  const handleExpiryButtonPress = () => {
    if (isSubmitting) {
      return;
    }
    if (Platform.OS === 'android' && androidDateTimePicker) {
      openAndroidExpiryDialog();
      return;
    }
    if (Platform.OS === 'ios' && NativeIosDateTimePicker) {
      setIosPickerOpen(open => !open);
    }
  };

  // Handles a tap on an expiry segment; picking Specified seeds a default moment.
  const handleExpiryModePress = (nextMode: PendingExpiryMode) => {
    if (isSubmitting) {
      return;
    }
    onExpiryModeChange(nextMode);
    if (nextMode === 'GTD' && (expiryDateMs == null || !Number.isFinite(expiryDateMs) || expiryDateMs <= Date.now())) {
      onExpiryDateMsChange(Date.now() + ONE_DAY_MS);
    }
  };

  // Moves the stored expiry forward by the quick-step amount.
  const handleQuickExpiryStep = (deltaMs: number) => {
    if (isSubmitting) {
      return;
    }
    onExpiryDateMsChange(resolveExpiryBaseMs() + deltaMs);
  };

  if (!active) {
    return null;
  }

  const isPendingOrder = kind === 'pending-order';
  const showProtectionRows = !(kind === 'position' && mode === 'close');
  const showDeltaBadge = kind === 'position' && mode === 'modify' && !volumeInvalid && volumeDelta.badgeText != null;
  const showPartialClosePill = kind === 'position' && mode === 'modify';
  const steppersDisabled = volumeReadOnly || isSubmitting;
  const protectionEditable = !protectionDisabled && !isSubmitting;
  void symbolDisplayText;
  void slPointsDisplay;
  void tpPointsDisplay;
  void pointsDisabled;
  void onSlPointsChange;
  void onTpPointsChange;
  const expiryPickerValue = new Date(resolveExpiryBaseMs());
  const expiryMinimumDate = new Date(Date.now());

  const cardBg = palette.cardBg;
  const cardBorder = palette.cardBorder;
  const dividerColor = palette.divider;
  const recessedBg = palette.recessedBg;
  const recessedBorder = palette.recessedBorder;
  const slAccent = palette.slAccent;
  const tpAccent = palette.tpAccent;
  const eyebrowColor = palette.unitText;

  const volumeBorderColor = volumeInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'volume'
      ? palette.inputFocusBorder
      : recessedBorder;
  const slInputBorderColor = slInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'sl'
      ? palette.inputFocusBorder
      : recessedBorder;
  const tpInputBorderColor = tpInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'tp'
      ? palette.inputFocusBorder
      : recessedBorder;
  const pendingPriceBorderColor = pendingPriceInvalid ? palette.inputInvalidBorder : recessedBorder;
  const pendingLimitBorderColor = pendingLimitPriceInvalid ? palette.inputInvalidBorder : recessedBorder;

  const deltaBg = volumeDelta.direction === 'increase' ? palette.deltaIncBg : palette.deltaDecBg;
  const deltaBorder = volumeDelta.direction === 'increase' ? palette.deltaIncBorder : palette.deltaDecBorder;
  const deltaText = volumeDelta.direction === 'increase' ? palette.deltaIncText : palette.deltaDecText;

  const activeSegmentBg = isDark ? '#2C2C2E' : '#FFFFFF';
  const activeSegmentBorder = isDark ? 'rgba(255, 255, 255, 0.10)' : palette.cardBorder;

  const eyebrowStyle = {
    color: eyebrowColor,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.6,
    textTransform: 'uppercase' as const,
    includeFontPadding: false,
  };

  const monoInputStyle = {
    color: palette.inputText,
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  };

  return (
    <View testID={`modify-position-form-${position.id}`} style={{ gap: compact ? 8 : 11 }}>
      {/* Clean full-width segmented mode switcher matching the app's Trade / Settings theme. */}
      {isPendingOrder ? (
        <View
          style={{
            minHeight: 40,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 14,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: cardBorder,
            backgroundColor: cardBg,
          }}
        >
          <Text
            numberOfLines={1}
            style={{ color: palette.labelText, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.semibold }}
          >
            Modify Pending Order
          </Text>
        </View>
      ) : (
        <View
          style={{
            minHeight: compact ? 38 : 42,
            flexDirection: 'row',
            borderRadius: 12,
            borderWidth: 1,
            borderColor: cardBorder,
            backgroundColor: cardBg,
            padding: 3,
            gap: 3,
          }}
        >
          <FastPressable
            disabled={isSubmitting}
            onPress={() => onSwitchMode('modify')}
            accessibilityRole="button"
            accessibilityLabel="Modify Position"
            accessibilityState={{ selected: mode === 'modify', disabled: isSubmitting }}
            style={{
              flex: 1,
              minHeight: 34,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 9,
              borderWidth: 1,
              borderColor: mode === 'modify' ? activeSegmentBorder : 'transparent',
              backgroundColor: mode === 'modify' ? activeSegmentBg : 'transparent',
              opacity: isSubmitting ? 0.45 : 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: mode === 'modify' ? palette.inputText : eyebrowColor,
                fontSize: FONT_SIZE.sm,
                fontWeight: mode === 'modify' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                includeFontPadding: false,
              }}
            >
              Modify Position
            </Text>
          </FastPressable>
          <FastPressable
            disabled={isSubmitting}
            onPress={() => onSwitchMode('close')}
            accessibilityRole="button"
            accessibilityLabel="Close Position"
            accessibilityState={{ selected: mode === 'close', disabled: isSubmitting }}
            style={{
              flex: 1,
              minHeight: 34,
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 9,
              borderWidth: 1,
              borderColor: mode === 'close' ? activeSegmentBorder : 'transparent',
              backgroundColor: mode === 'close' ? activeSegmentBg : 'transparent',
              opacity: isSubmitting ? 0.45 : 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: mode === 'close' ? palette.inputText : eyebrowColor,
                fontSize: FONT_SIZE.sm,
                fontWeight: mode === 'close' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                includeFontPadding: false,
              }}
            >
              Close Position
            </Text>
          </FastPressable>
        </View>
      )}

      {/* Unified native grouped card (#1E1E1E dark / #FFFFFF light) with hairline dividers — zero nested box clutter. */}
      <View
        style={{
          borderRadius: 16,
          borderWidth: 1,
          borderColor: cardBorder,
          backgroundColor: cardBg,
          overflow: 'hidden',
        }}
      >
        {/* 1. Volume Section */}
        <View style={{ paddingHorizontal: 14, paddingTop: compact ? 8 : 11, paddingBottom: compact ? 9 : 11, gap: compact ? 6 : 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexShrink: 1 }}>
              <Text style={eyebrowStyle}>VOLUME</Text>
              <View
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: 6,
                  backgroundColor: palette.chipBg,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.chipText,
                    fontFamily: FONT_FAMILY.mono,
                    fontSize: FONT_SIZE.micro,
                    fontWeight: FONT_WEIGHT.medium,
                    fontVariant: TABULAR_NUMS,
                    includeFontPadding: false,
                  }}
                >
                  {contractVolumeChip}
                </Text>
              </View>
              {showDeltaBadge ? (
                <View
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: deltaBorder,
                    backgroundColor: deltaBg,
                  }}
                >
                  <Text
                    style={{
                      color: deltaText,
                      fontFamily: FONT_FAMILY.mono,
                      fontSize: FONT_SIZE.micro,
                      fontWeight: FONT_WEIGHT.semibold,
                      fontVariant: TABULAR_NUMS,
                      includeFontPadding: false,
                    }}
                  >
                    {volumeDelta.badgeText}
                  </Text>
                </View>
              ) : null}
            </View>

            {showPartialClosePill ? (
              <FastPressable
                disabled={isSubmitting}
                onPress={() => onSwitchMode('close')}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Switch to Partial Close"
                accessibilityState={{ disabled: isSubmitting }}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 2,
                  paddingVertical: 2,
                  opacity: isSubmitting ? 0.45 : 1,
                }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.partialCloseText,
                    fontSize: FONT_SIZE.xs,
                    fontWeight: FONT_WEIGHT.semibold,
                    includeFontPadding: false,
                  }}
                >
                  Partial Close
                </Text>
                <Ionicons name="chevron-forward" size={13} color={palette.partialCloseText} />
              </FastPressable>
            ) : null}
          </View>

          <View
            style={{
              minHeight: compact ? 38 : 42,
              flexDirection: 'row',
              alignItems: 'stretch',
              borderRadius: 11,
              borderWidth: 1,
              borderColor: volumeBorderColor,
              backgroundColor: volumeReadOnly ? palette.inputDisabledBg : recessedBg,
              overflow: 'hidden',
            }}
          >
            <FastPressable
              disabled={steppersDisabled}
              onPress={() => onVolumeStep(-1)}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Decrease volume"
              accessibilityState={{ disabled: steppersDisabled }}
              style={{
                width: 48,
                minHeight: 40,
                alignItems: 'center',
                justifyContent: 'center',
                borderRightWidth: 1,
                borderRightColor: dividerColor,
                opacity: steppersDisabled ? 0.35 : 1,
              }}
            >
              <Ionicons name="remove" size={18} color={palette.inputText} />
            </FastPressable>
            <TextInput
              value={volumeInput}
              editable={!volumeReadOnly && !isSubmitting}
              keyboardType="decimal-pad"
              returnKeyType="done"
              selectTextOnFocus
              autoCorrect={false}
              spellCheck={false}
              accessibilityLabel={`Volume, ${volumePrecision} decimal places`}
              placeholderTextColor={palette.inputPlaceholder}
              style={[
                monoInputStyle,
                {
                  flex: 1,
                  minHeight: compact ? 38 : 42,
                  fontSize: FONT_SIZE.title,
                  paddingHorizontal: 8,
                  textAlign: 'center',
                  color: volumeReadOnly ? palette.inputDisabledText : palette.inputText,
                },
              ]}
              onChangeText={onVolumeChange}
              onSubmitEditing={onVolumeBlur}
              onFocus={() => setFocusedField('volume')}
              onBlur={() => {
                setFocusedField(null);
                onVolumeBlur();
              }}
            />
            <FastPressable
              disabled={steppersDisabled}
              onPress={() => onVolumeStep(1)}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Increase volume"
              accessibilityState={{ disabled: steppersDisabled }}
              style={{
                width: 48,
                minHeight: 40,
                alignItems: 'center',
                justifyContent: 'center',
                borderLeftWidth: 1,
                borderLeftColor: dividerColor,
                opacity: steppersDisabled ? 0.35 : 1,
              }}
            >
              <Ionicons name="add" size={18} color={palette.inputText} />
            </FastPressable>
          </View>
        </View>

        {/* 2. Pending order fields inside the same unified card */}
        {isPendingOrder ? (
          <>
            <View style={{ height: 1, backgroundColor: dividerColor }} />
            <View style={{ paddingHorizontal: 14, paddingVertical: 12, gap: 10 }}>
              <View style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={eyebrowStyle}>ORDER PRICE</Text>
                  {digits != null ? (
                    <Text style={{ color: eyebrowColor, fontSize: FONT_SIZE.micro, fontFamily: FONT_FAMILY.mono }}>
                      {`${digits} digits`}
                    </Text>
                  ) : null}
                </View>
                <View
                  style={{
                    minHeight: 40,
                    justifyContent: 'center',
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: pendingPriceBorderColor,
                    backgroundColor: recessedBg,
                    paddingHorizontal: 12,
                  }}
                >
                  <TextInput
                    value={pendingPriceInput}
                    editable={!isSubmitting}
                    keyboardType="decimal-pad"
                    accessibilityLabel={digits != null ? `Price, ${digits} digits` : 'Price'}
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[monoInputStyle, { minHeight: 40, textAlign: 'left' }]}
                    onChangeText={onPendingPriceChange}
                  />
                </View>
              </View>

              {isStopLimitOrder ? (
                <View style={{ gap: 6 }}>
                  <Text style={eyebrowStyle}>LIMIT PRICE</Text>
                  <View
                    style={{
                      minHeight: 40,
                      justifyContent: 'center',
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: pendingLimitBorderColor,
                      backgroundColor: recessedBg,
                      paddingHorizontal: 12,
                    }}
                  >
                    <TextInput
                      value={pendingLimitPriceInput}
                      editable={!isSubmitting}
                      keyboardType="decimal-pad"
                      accessibilityLabel="Limit Price"
                      placeholderTextColor={palette.inputPlaceholder}
                      style={[monoInputStyle, { minHeight: 40, textAlign: 'left' }]}
                      onChangeText={onPendingLimitPriceChange}
                    />
                  </View>
                </View>
              ) : null}

              <View style={{ gap: 8 }}>
                <Text style={eyebrowStyle}>EXPIRY</Text>
                <View
                  style={{
                    minHeight: 38,
                    flexDirection: 'row',
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: recessedBorder,
                    backgroundColor: recessedBg,
                    padding: 3,
                    gap: 3,
                  }}
                >
                  {EXPIRY_OPTIONS.map(option => {
                    const selected = expiryMode === option.key;
                    return (
                      <FastPressable
                        key={option.key}
                        disabled={isSubmitting}
                        onPress={() => handleExpiryModePress(option.key)}
                        accessibilityRole="button"
                        accessibilityLabel={option.label}
                        accessibilityState={{ selected, disabled: isSubmitting }}
                        style={{
                          flex: 1,
                          minHeight: 32,
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: 7,
                          borderWidth: 1,
                          borderColor: selected ? activeSegmentBorder : 'transparent',
                          backgroundColor: selected ? activeSegmentBg : 'transparent',
                          opacity: isSubmitting ? 0.45 : 1,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{
                            color: selected ? palette.inputText : eyebrowColor,
                            fontSize: FONT_SIZE.sm,
                            fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                          }}
                        >
                          {option.label}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>

                {expiryMode === 'GTD' ? (
                  <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <FastPressable
                        disabled={isSubmitting}
                        onPress={handleExpiryButtonPress}
                        accessibilityRole="button"
                        accessibilityLabel="Expiry date and time"
                        accessibilityState={{ disabled: isSubmitting }}
                        style={{
                          flex: 1,
                          minHeight: 38,
                          justifyContent: 'center',
                          paddingHorizontal: 12,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: recessedBorder,
                          backgroundColor: recessedBg,
                          opacity: isSubmitting ? 0.45 : 1,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{
                            color: palette.inputText,
                            fontFamily: FONT_FAMILY.mono,
                            fontSize: FONT_SIZE.sm,
                            fontWeight: FONT_WEIGHT.medium,
                            fontVariant: TABULAR_NUMS,
                          }}
                        >
                          {formatExpiryLabel(expiryDateMs)}
                        </Text>
                      </FastPressable>
                      <FastPressable
                        disabled={isSubmitting}
                        onPress={() => handleQuickExpiryStep(ONE_HOUR_MS)}
                        accessibilityRole="button"
                        accessibilityLabel="Expiry plus one hour"
                        accessibilityState={{ disabled: isSubmitting }}
                        style={{
                          minHeight: 38,
                          justifyContent: 'center',
                          paddingHorizontal: 11,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: recessedBorder,
                          backgroundColor: recessedBg,
                          opacity: isSubmitting ? 0.45 : 1,
                        }}
                      >
                        <Text
                          style={{
                            color: palette.chipText,
                            fontFamily: FONT_FAMILY.mono,
                            fontSize: FONT_SIZE.xs,
                            fontWeight: FONT_WEIGHT.semibold,
                            fontVariant: TABULAR_NUMS,
                          }}
                        >
                          +1h
                        </Text>
                      </FastPressable>
                      <FastPressable
                        disabled={isSubmitting}
                        onPress={() => handleQuickExpiryStep(ONE_DAY_MS)}
                        accessibilityRole="button"
                        accessibilityLabel="Expiry plus twenty four hours"
                        accessibilityState={{ disabled: isSubmitting }}
                        style={{
                          minHeight: 38,
                          justifyContent: 'center',
                          paddingHorizontal: 11,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: recessedBorder,
                          backgroundColor: recessedBg,
                          opacity: isSubmitting ? 0.45 : 1,
                        }}
                      >
                        <Text
                          style={{
                            color: palette.chipText,
                            fontFamily: FONT_FAMILY.mono,
                            fontSize: FONT_SIZE.xs,
                            fontWeight: FONT_WEIGHT.semibold,
                            fontVariant: TABULAR_NUMS,
                          }}
                        >
                          +24h
                        </Text>
                      </FastPressable>
                    </View>

                    {Platform.OS === 'ios' && iosPickerOpen && NativeIosDateTimePicker ? (
                      <View
                        style={{
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: recessedBorder,
                          backgroundColor: recessedBg,
                          paddingHorizontal: 6,
                          paddingVertical: 4,
                          alignItems: 'center',
                        }}
                      >
                        <NativeIosDateTimePicker
                          testID="modify-position-expiry-ios-picker"
                          value={expiryPickerValue}
                          mode="datetime"
                          display="inline"
                          minimumDate={expiryMinimumDate}
                          accentColor={palette.inputFocusBorder}
                          themeVariant={isDark ? 'dark' : 'light'}
                          disabled={isSubmitting}
                          onValueChange={(_event: unknown, pickedDate?: Date) => {
                            commitExpiryDate(pickedDate);
                          }}
                        />
                      </View>
                    ) : null}

                    {!nativePickerAware && Platform.OS !== 'ios' ? (
                      <Text
                        style={{ color: palette.unitText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular }}
                      >
                        Use the quick buttons to set the expiry.
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          </>
        ) : null}

        {/* 3. Side-by-side Stop Loss & Take Profit columns separated by a crisp vertical hairline */}
        {showProtectionRows ? (
          <>
            <View style={{ height: 1, backgroundColor: dividerColor }} />
            <View style={{ flexDirection: 'row', alignItems: 'stretch' }}>
              {/* Stop Loss column */}
              <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: compact ? 8 : 10, gap: compact ? 5 : 7 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: palette.labelText,
                      fontSize: FONT_SIZE.xs,
                      fontWeight: FONT_WEIGHT.semibold,
                      includeFontPadding: false,
                      flexShrink: 1,
                    }}
                  >
                    Stop Loss
                  </Text>
                  {slInput.length > 0 && !slIsLivePreview ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={onClearSl}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Clear Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{ opacity: protectionEditable ? 0.7 : 0.3 }}
                    >
                      <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                    </FastPressable>
                  ) : null}
                </View>

                <View
                  style={{
                    minHeight: compact ? 36 : 40,
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: slInputBorderColor,
                    backgroundColor: protectionEditable ? recessedBg : palette.inputDisabledBg,
                    overflow: 'hidden',
                  }}
                >
                  {onStepSl ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => onStepSl(-1)}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Decrease Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{
                        width: 30,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRightWidth: 1,
                        borderRightColor: dividerColor,
                        opacity: protectionEditable ? 1 : 0.35,
                      }}
                    >
                      <Ionicons name="remove" size={14} color={slAccent} />
                    </FastPressable>
                  ) : null}
                  <TextInput
                    value={slInput}
                    editable={protectionEditable}
                    keyboardType="decimal-pad"
                    returnKeyType="done"
                    selectTextOnFocus
                    autoCorrect={false}
                    spellCheck={false}
                    autoFocus={initialFocusProtection === 'sl'}
                    accessibilityLabel="Stop Loss"
                    placeholder="Not set"
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[
                      monoInputStyle,
                      {
                        flex: 1,
                        minHeight: compact ? 36 : 40,
                        textAlign: 'center',
                        paddingHorizontal: 4,
                        color: !protectionEditable ? palette.inputDisabledText : slIsLivePreview && focusedField !== 'sl' ? palette.metaText : palette.inputText,
                      },
                    ]}
                    onChangeText={onSlChange}
                    onFocus={() => {
                      setFocusedField('sl');
                      onSlFocusChange?.(true);
                    }}
                    onBlur={() => {
                      setFocusedField(null);
                      onSlFocusChange?.(false);
                    }}
                  />
                  {onStepSl ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => onStepSl(1)}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Increase Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{
                        width: 30,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderLeftWidth: 1,
                        borderLeftColor: dividerColor,
                        opacity: protectionEditable ? 1 : 0.35,
                      }}
                    >
                      <Ionicons name="add" size={14} color={slAccent} />
                    </FastPressable>
                  ) : null}
                </View>
              </View>

              <View style={{ width: 1, backgroundColor: dividerColor }} />

              {/* Take Profit column */}
              <View style={{ flex: 1, paddingHorizontal: 12, paddingVertical: compact ? 8 : 10, gap: compact ? 5 : 7 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: palette.labelText,
                      fontSize: FONT_SIZE.xs,
                      fontWeight: FONT_WEIGHT.semibold,
                      includeFontPadding: false,
                      flexShrink: 1,
                    }}
                  >
                    Take Profit
                  </Text>
                  {tpInput.length > 0 && !tpIsLivePreview ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={onClearTp}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Clear Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{ opacity: protectionEditable ? 0.7 : 0.3 }}
                    >
                      <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                    </FastPressable>
                  ) : null}
                </View>

                <View
                  style={{
                    minHeight: compact ? 36 : 40,
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: tpInputBorderColor,
                    backgroundColor: protectionEditable ? recessedBg : palette.inputDisabledBg,
                    overflow: 'hidden',
                  }}
                >
                  {onStepTp ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => onStepTp(-1)}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Decrease Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{
                        width: 30,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRightWidth: 1,
                        borderRightColor: dividerColor,
                        opacity: protectionEditable ? 1 : 0.35,
                      }}
                    >
                      <Ionicons name="remove" size={14} color={tpAccent} />
                    </FastPressable>
                  ) : null}
                  <TextInput
                    value={tpInput}
                    editable={protectionEditable}
                    keyboardType="decimal-pad"
                    returnKeyType="done"
                    selectTextOnFocus
                    autoCorrect={false}
                    spellCheck={false}
                    autoFocus={initialFocusProtection === 'tp'}
                    accessibilityLabel="Take Profit"
                    placeholder="Not set"
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[
                      monoInputStyle,
                      {
                        flex: 1,
                        minHeight: compact ? 36 : 40,
                        textAlign: 'center',
                        paddingHorizontal: 4,
                        color: !protectionEditable ? palette.inputDisabledText : tpIsLivePreview && focusedField !== 'tp' ? palette.metaText : palette.inputText,
                      },
                    ]}
                    onChangeText={onTpChange}
                    onFocus={() => {
                      setFocusedField('tp');
                      onTpFocusChange?.(true);
                    }}
                    onBlur={() => {
                      setFocusedField(null);
                      onTpFocusChange?.(false);
                    }}
                  />
                  {onStepTp ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => onStepTp(1)}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Increase Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{
                        width: 30,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderLeftWidth: 1,
                        borderLeftColor: dividerColor,
                        opacity: protectionEditable ? 1 : 0.35,
                      }}
                    >
                      <Ionicons name="add" size={14} color={tpAccent} />
                    </FastPressable>
                  ) : null}
                </View>
              </View>
            </View>
          </>
        ) : null}

        {/* 4. Subtle integrated Comment row (capped at 31 chars) */}
        <View style={{ height: 1, backgroundColor: dividerColor }} />
        <View
          style={{
            minHeight: compact ? 38 : 42,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 9,
            paddingHorizontal: 14,
          }}
        >
          <Ionicons name="create-outline" size={16} color={eyebrowColor} />
          <TextInput
            value={commentInput}
            editable={!isSubmitting}
            maxLength={31}
            accessibilityLabel="Comment"
            placeholder="Optional comment"
            placeholderTextColor={palette.inputPlaceholder}
            style={{
              flex: 1,
              minHeight: compact ? 38 : 42,
              color: palette.inputText,
              fontSize: FONT_SIZE.sm,
              fontWeight: FONT_WEIGHT.regular,
              includeFontPadding: false,
            }}
            onChangeText={onCommentChange}
          />
        </View>
      </View>

      {/* Live quote strip supplied by the parent sheet. */}
      {quoteStripNode ? <View>{quoteStripNode}</View> : null}

      {/* Native execution action dock matching OrderTicketScreen & ClosePositionScreen. */}
      {!hideActionDock ? (
        <ModifyPositionActionDock
          kind={kind}
          mode={mode}
          palette={palette}
          modifyButtonLabel={modifyButtonLabel}
          closeButtonLabel={closeButtonLabel}
          modifyDisabled={modifyDisabled}
          closeDisabled={closeDisabled}
          sellMarketDisabled={sellMarketDisabled}
          buyMarketDisabled={buyMarketDisabled}
          isSubmitting={isSubmitting}
          onSubmitModify={onSubmitModify}
          onSubmitClose={onSubmitClose}
          onSellByMarket={onSellByMarket}
          onBuyByMarket={onBuyByMarket}
          errorBanner={errorBanner}
          successBanner={successBanner}
          compact={compact}
        />
      ) : null}
    </View>
  );
});
