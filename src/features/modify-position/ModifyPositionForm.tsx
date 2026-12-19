// Institutional form body for the Modify Position and Modify Pending Order sheet.
// Pure controlled form: every value and callback comes from the parent.
// The native expiry date picker is loaded lazily so unit tests can run
// in plain Node without native modules present.

import { memo, useMemo, useState, type ComponentType } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { FastPressable } from '../../ui/components/FastPressable';
import { FONT_FAMILY, FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';
import type { ModifyPositionPalette } from './theme';
import type {
  ModifyPositionDialogMode,
  ModifyPositionModalKind,
  ModifyPositionTarget,
  PendingExpiryMode,
} from './types';
import type {
  ProtectionImpactMetrics,
  RiskRewardMetrics,
} from './utils/protectionMetrics';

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

  // Protection (Stop Loss / Take Profit) + Points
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
  slImpact?: ProtectionImpactMetrics | null;
  tpImpact?: ProtectionImpactMetrics | null;
  riskReward?: RiskRewardMetrics | null;
  slViolationHint?: string | null;
  tpViolationHint?: string | null;
  canUseProtectionPresets?: boolean;
  onApplySlPreset?: (pips: number) => void;
  onApplyTpPreset?: (pips: number) => void;
  isDirty?: boolean;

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
  isDark?: boolean;
  isDirty?: boolean;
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

// Formats live estimated financial impact or pip distance for a Stop Loss / Take Profit level.
function formatProtectionImpactSummary(
  impact: ProtectionImpactMetrics,
  role: 'SL' | 'TP',
): { label: string; value: string; isPositive: boolean } {
  if (impact.estAmount !== null && Number.isFinite(impact.estAmount)) {
    const absAmount = Math.abs(impact.estAmount).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    const isPositive = impact.estSign === '+' || (role === 'TP' && impact.estSign !== '-');
    const label =
      role === 'SL'
        ? impact.estSign === '+'
          ? 'Est. Lock'
          : 'Est. Risk'
        : impact.estSign === '-'
          ? 'Est. Loss'
          : 'Est. Target';
    return {
      label,
      value: `${impact.estSign}$${absAmount}`,
      isPositive,
    };
  }
  return {
    label: 'Distance',
    value: `${impact.pipsFromMarket} pips`,
    isPositive: role === 'TP',
  };
}

type FocusedField = 'volume' | 'sl' | 'tp' | 'slPoints' | 'tpPoints' | 'comment' | null;

const EXPIRY_OPTIONS: ReadonlyArray<{ key: PendingExpiryMode; label: string }> = [
  { key: 'GTC', label: 'GTC' },
  { key: 'DAY', label: 'Today' },
  { key: 'GTD', label: 'Specified' },
];

const ONE_HOUR_MS = 3600000;
const ONE_DAY_MS = 86400000;

// Executive sticky execution dock: alert banner first, then high-contrast primary
// action and dual Sell / Buy Market execution buttons.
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
    isDark = false,
    isDirty = false,
  } = props;
  void isDark;
  void isDirty;

  const primaryContent = (
    <View style={[styles.dockPrimaryInner, { minHeight: compact ? 46 : 48 }]}>
      {isSubmitting ? (
        <ActivityIndicator
          size="small"
          color={modifyDisabled ? palette.primaryCtaDisabledText : '#FFFFFF'}
        />
      ) : (
        <Ionicons
          name="checkmark-circle-outline"
          size={18}
          color={modifyDisabled ? palette.primaryCtaDisabledText : '#FFFFFF'}
        />
      )}
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1.25}
        adjustsFontSizeToFit={Platform.OS === 'ios'}
        minimumFontScale={0.82}
        style={[
          styles.dockPrimaryText,
          { color: modifyDisabled ? palette.primaryCtaDisabledText : '#FFFFFF' },
        ]}
      >
        {isSubmitting ? 'Processing...' : modifyButtonLabel}
      </Text>
    </View>
  );

  return (
    <View style={[styles.dockRoot, { gap: compact ? 8 : 10 }]}>
      {errorBanner ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.dockBanner,
            {
              minHeight: compact ? 38 : 42,
              paddingVertical: compact ? 8 : 10,
              borderColor: palette.alertErrorBorder,
              backgroundColor: palette.alertErrorBg,
            },
          ]}
        >
          <Ionicons name="alert-circle" size={16} color={palette.alertErrorText} />
          <Text
            maxFontSizeMultiplier={1.35}
            style={[styles.dockBannerText, { color: palette.alertErrorText }]}
          >
            {errorBanner}
          </Text>
        </View>
      ) : successBanner ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.dockBanner,
            {
              minHeight: compact ? 38 : 42,
              paddingVertical: compact ? 8 : 10,
              borderColor: palette.alertSuccessBorder,
              backgroundColor: palette.alertSuccessBg,
            },
          ]}
        >
          <Ionicons name="checkmark-circle" size={16} color={palette.alertSuccessText} />
          <Text
            maxFontSizeMultiplier={1.35}
            style={[styles.dockBannerText, { color: palette.alertSuccessText }]}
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
            style={[
              styles.dockPrimaryOuter,
              {
                borderColor: modifyDisabled ? palette.primaryCtaDisabledBorder : palette.primaryCtaBorder,
                backgroundColor: modifyDisabled ? palette.primaryCtaDisabledBg : palette.primaryCtaGradientEnd,
              },
            ]}
          >
            {modifyDisabled ? (
              primaryContent
            ) : (
              <LinearGradient
                colors={[palette.primaryCtaGradientStart, palette.primaryCtaGradientEnd]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
              >
                {primaryContent}
              </LinearGradient>
            )}
          </FastPressable>

          {kind === 'position' ? (
            <View style={styles.dockMarketRow}>
              <FastPressable
                disabled={sellMarketDisabled}
                onPress={onSellByMarket}
                accessibilityRole="button"
                accessibilityLabel="Sell"
                accessibilityState={{ disabled: sellMarketDisabled }}
                style={[
                  styles.dockMarketButton,
                  {
                    minHeight: compact ? 42 : 44,
                    backgroundColor: palette.sellBtnBg,
                    borderColor: palette.sellBtnBorder,
                    opacity: sellMarketDisabled ? 0.45 : 1,
                  },
                ]}
              >
                <Ionicons name="arrow-down-circle-outline" size={16} color={palette.sellBtnText} />
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.dockMarketText, { color: palette.sellBtnText }]}
                >
                  Sell Market
                </Text>
              </FastPressable>

              <FastPressable
                disabled={buyMarketDisabled}
                onPress={onBuyByMarket}
                accessibilityRole="button"
                accessibilityLabel="Buy"
                accessibilityState={{ disabled: buyMarketDisabled }}
                style={[
                  styles.dockMarketButton,
                  {
                    minHeight: compact ? 42 : 44,
                    backgroundColor: palette.buyBtnBg,
                    borderColor: palette.buyBtnBorder,
                    opacity: buyMarketDisabled ? 0.45 : 1,
                  },
                ]}
              >
                <Ionicons name="arrow-up-circle-outline" size={16} color={palette.buyBtnText} />
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.dockMarketText, { color: palette.buyBtnText }]}
                >
                  Buy Market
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
          style={[
            styles.dockCloseButton,
            {
              minHeight: compact ? 46 : 48,
              borderColor: palette.closeBtnBorder,
              backgroundColor: palette.closeBtnBg,
              opacity: closeDisabled ? 0.55 : 1,
            },
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color={palette.closeBtnText} />
          ) : (
            <Ionicons name="exit-outline" size={18} color={palette.closeBtnText} />
          )}
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            adjustsFontSizeToFit={Platform.OS === 'ios'}
            minimumFontScale={0.82}
            style={[styles.dockPrimaryText, { color: palette.closeBtnText }]}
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
    slImpact = null,
    tpImpact = null,
    riskReward = null,
    slViolationHint = null,
    tpViolationHint = null,
    canUseProtectionPresets = false,
    onApplySlPreset,
    onApplyTpPreset,
    isDirty = false,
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
  const [slPointsDraft, setSlPointsDraft] = useState<string | null>(null);
  const [tpPointsDraft, setTpPointsDraft] = useState<string | null>(null);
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
  const pointsEditable = !pointsDisabled && !isSubmitting;
  void symbolDisplayText;
  void canUseProtectionPresets;
  void onApplySlPreset;
  void onApplyTpPreset;
  void isDirty;

  const showIosInlineExpiryPicker =
    isPendingOrder && expiryMode === 'GTD' && Platform.OS === 'ios' && iosPickerOpen && NativeIosDateTimePicker != null;
  const expiryPickerValue = showIosInlineExpiryPicker ? new Date(resolveExpiryBaseMs()) : null;
  const expiryMinimumDate = showIosInlineExpiryPicker ? new Date(Date.now()) : null;

  const cardBg = palette.cardBg;
  const cardBorder = palette.cardBorder;
  const dividerColor = palette.divider;
  const inputBg = palette.inputBg;
  const recessedBg = palette.recessedBg;
  const recessedBorder = palette.recessedBorder;
  const slAccent = palette.slAccent;
  const tpAccent = palette.tpAccent;
  const eyebrowColor = palette.unitText;

  const eyebrowStyle = useMemo(
    () => ({
      color: eyebrowColor,
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.semibold,
      letterSpacing: 0.7,
      textTransform: 'uppercase' as const,
      includeFontPadding: false,
    }),
    [eyebrowColor],
  );

  const monoInputStyle = useMemo(
    () => ({
      color: palette.inputText,
      fontFamily: FONT_FAMILY.mono,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      includeFontPadding: false,
    }),
    [palette.inputText],
  );

  const volumeBorderColor = volumeInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'volume'
      ? palette.inputFocusBorder
      : recessedBorder;
  const slInputBorderColor = slInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'sl'
      ? palette.slAccent
      : recessedBorder;
  const tpInputBorderColor = tpInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'tp'
      ? palette.tpAccent
      : recessedBorder;
  const slPointsBorderColor = slInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'slPoints'
      ? palette.slAccent
      : recessedBorder;
  const tpPointsBorderColor = tpInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'tpPoints'
      ? palette.tpAccent
      : recessedBorder;
  const pendingPriceBorderColor = pendingPriceInvalid ? palette.inputInvalidBorder : recessedBorder;
  const pendingLimitBorderColor = pendingLimitPriceInvalid ? palette.inputInvalidBorder : recessedBorder;

  const deltaBg = volumeDelta.direction === 'increase' ? palette.deltaIncBg : palette.deltaDecBg;
  const deltaBorder = volumeDelta.direction === 'increase' ? palette.deltaIncBorder : palette.deltaDecBorder;
  const deltaText = volumeDelta.direction === 'increase' ? palette.deltaIncText : palette.deltaDecText;

  const activeSegmentBg = palette.segmentActiveBg;
  const activeSegmentBorder = palette.segmentActiveBorder;

  const slPointsValue = focusedField === 'slPoints' ? (slPointsDraft ?? slPointsDisplay) : slPointsDisplay;
  const tpPointsValue = focusedField === 'tpPoints' ? (tpPointsDraft ?? tpPointsDisplay) : tpPointsDisplay;

  const slImpactSummary =
    !slInvalid && slImpact !== null
      ? formatProtectionImpactSummary(slImpact, 'SL')
      : null;
  const tpImpactSummary =
    !tpInvalid && tpImpact !== null
      ? formatProtectionImpactSummary(tpImpact, 'TP')
      : null;

  return (
    <View testID={`modify-position-form-${position.id}`} style={[styles.root, { gap: compact ? 10 : 12 }]}>
      {/* Elevated segmented mode switcher */}
      {isPendingOrder ? (
        <View
          style={[
            styles.segmentTrack,
            {
              borderColor: cardBorder,
              backgroundColor: palette.segmentTrackBg,
            },
          ]}
        >
          <View style={styles.segmentPendingInner}>
            <Ionicons name="create-outline" size={15} color={palette.inputFocusBorder} />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
              style={[styles.segmentLabelActive, { color: palette.inputText }]}
            >
              Modify Pending Order
            </Text>
            <View style={[styles.ticketTag, { backgroundColor: palette.chipBg, borderColor: palette.chipBorder }]}>
              <Text maxFontSizeMultiplier={1.35} style={[styles.ticketTagText, { color: palette.chipText }]}>
                {`#${position.id}`}
              </Text>
            </View>
          </View>
        </View>
      ) : (
        <View
          style={[
            styles.segmentTrack,
            {
              borderColor: cardBorder,
              backgroundColor: palette.segmentTrackBg,
            },
          ]}
        >
          <FastPressable
            disabled={isSubmitting}
            onPress={() => onSwitchMode('modify')}
            accessibilityRole="button"
            accessibilityLabel="Modify Position"
            accessibilityState={{ selected: mode === 'modify', disabled: isSubmitting }}
            style={[
              styles.segmentButton,
              {
                borderColor: mode === 'modify' ? activeSegmentBorder : 'transparent',
                backgroundColor: mode === 'modify' ? activeSegmentBg : 'transparent',
                opacity: isSubmitting ? 0.45 : 1,
              },
            ]}
          >
            <Ionicons
              name="options-outline"
              size={15}
              color={mode === 'modify' ? palette.inputFocusBorder : eyebrowColor}
            />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
              style={{
                color: mode === 'modify' ? palette.inputText : eyebrowColor,
                fontSize: FONT_SIZE.sm,
                fontWeight: mode === 'modify' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                includeFontPadding: false,
                flexShrink: 1,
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
            style={[
              styles.segmentButton,
              {
                borderColor: mode === 'close' ? activeSegmentBorder : 'transparent',
                backgroundColor: mode === 'close' ? activeSegmentBg : 'transparent',
                opacity: isSubmitting ? 0.45 : 1,
              },
            ]}
          >
            <Ionicons
              name="exit-outline"
              size={15}
              color={mode === 'close' ? palette.closeBtnBorder : eyebrowColor}
            />
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
              style={{
                color: mode === 'close' ? palette.inputText : eyebrowColor,
                fontSize: FONT_SIZE.sm,
                fontWeight: mode === 'close' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                includeFontPadding: false,
                flexShrink: 1,
              }}
            >
              Close Position
            </Text>
          </FastPressable>
        </View>
      )}

      {/* Live two-sided Bid / Spread / Ask execution quote deck */}
      {quoteStripNode ? <View>{quoteStripNode}</View> : null}

      {/* Institutional Risk Protection Card: Stop Loss & Take Profit Price + Points + Live Financial Telemetry */}
      {showProtectionRows ? (
        <View
          style={[
            styles.card,
            {
              backgroundColor: cardBg,
              borderColor: cardBorder,
            },
          ]}
        >
          <View
            style={[
              styles.protectionHeader,
              {
                borderBottomColor: dividerColor,
                paddingVertical: compact ? 9 : 11,
              },
            ]}
          >
            <View style={styles.protectionHeaderRow}>
              <View style={styles.protectionHeaderLeft}>
                <Ionicons name="shield-checkmark-outline" size={15} color={palette.inputFocusBorder} />
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.35}
                  style={[styles.protectionEyebrow, { color: palette.labelText }]}
                >
                  RISK PROTECTION
                </Text>
              </View>
              {riskReward !== null ? (
                <View
                  style={[
                    styles.rrBadge,
                    { backgroundColor: palette.rrBadgeBg, borderColor: palette.rrBadgeBorder },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.3}
                    style={[styles.rrBadgeText, { color: palette.rrBadgeText }]}
                  >
                    {`R:R ${riskReward.label}`}
                  </Text>
                </View>
              ) : null}
            </View>
            {riskReward !== null ? (
              <View style={[styles.rrBarRow, { backgroundColor: palette.rrTrackBg }]}>
                <View style={[styles.rrBarSegment, { flex: riskReward.slShare, backgroundColor: palette.slAccent }]} />
                <View style={[styles.rrBarSegment, { flex: riskReward.tpShare, backgroundColor: palette.tpAccent }]} />
              </View>
            ) : null}
          </View>

          {/* Side-by-side Stop Loss & Take Profit columns */}
          <View style={[styles.protectionGrid, { padding: compact ? 10 : 12 }]}>
            {/* Stop Loss tile */}
            <View
              style={[
                styles.protectionTile,
                {
                  backgroundColor: palette.slSurfaceBg,
                  borderColor: slInvalid ? palette.inputInvalidBorder : palette.slSurfaceBorder,
                },
              ]}
            >
              <View style={[styles.tileTopStripe, { backgroundColor: slAccent }]} />
              <View style={[styles.tileBody, { gap: compact ? 7 : 8 }]}>
                <View style={styles.columnHeaderRow}>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.35}
                    style={[styles.columnTitle, { color: palette.titleText }]}
                  >
                    Stop Loss
                  </Text>
                  {slInput.length > 0 && !slIsLivePreview ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => {
                        setSlPointsDraft(null);
                        if (focusedField === 'slPoints') setFocusedField(null);
                        onClearSl();
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Clear Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{ opacity: protectionEditable ? 0.75 : 0.3 }}
                    >
                      <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                    </FastPressable>
                  ) : null}
                </View>

                <View
                  style={[
                    styles.stepperRow,
                    {
                      minHeight: compact ? 38 : 42,
                      borderRadius: 9,
                      borderWidth: 1,
                      borderColor: slInputBorderColor,
                      backgroundColor: !protectionEditable
                        ? palette.inputDisabledBg
                        : inputBg,
                    },
                  ]}
                >
                  {onStepSl ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => {
                        setSlPointsDraft(null);
                        if (focusedField === 'slPoints') setFocusedField(null);
                        onStepSl(-1);
                      }}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Decrease Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={[
                        styles.protectionStepper,
                        {
                          width: compact ? 28 : 30,
                          opacity: protectionEditable ? 1 : 0.35,
                        },
                      ]}
                    >
                      <Ionicons name="remove" size={15} color={slAccent} />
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
                      styles.protectionInput,
                      {
                        minHeight: compact ? 38 : 42,
                        fontSize: compact ? FONT_SIZE.sm : FONT_SIZE.md,
                        color: !protectionEditable ? palette.inputDisabledText : slIsLivePreview && focusedField !== 'sl' ? palette.metaText : palette.inputText,
                      },
                    ]}
                    onChangeText={(text) => {
                      setSlPointsDraft(null);
                      onSlChange(text);
                    }}
                    onFocus={() => {
                      setSlPointsDraft(null);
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
                      onPress={() => {
                        setSlPointsDraft(null);
                        if (focusedField === 'slPoints') setFocusedField(null);
                        onStepSl(1);
                      }}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Increase Stop Loss"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={[
                        styles.protectionStepper,
                        {
                          width: compact ? 28 : 30,
                          opacity: protectionEditable ? 1 : 0.35,
                        },
                      ]}
                    >
                      <Ionicons name="add" size={15} color={slAccent} />
                    </FastPressable>
                  ) : null}
                </View>

                {/* Stop Loss Points Input + points unit label (bidirectional Price <-> Points sync) */}
                <View
                  style={[
                    styles.pointsRow,
                    {
                      minHeight: compact ? 34 : 36,
                      borderColor: slPointsBorderColor,
                      backgroundColor: pointsEditable ? inputBg : palette.inputDisabledBg,
                      opacity: pointsEditable ? 1 : 0.6,
                    },
                  ]}
                >
                  <TextInput
                    value={slPointsValue}
                    editable={pointsEditable}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    selectTextOnFocus
                    autoCorrect={false}
                    spellCheck={false}
                    accessibilityLabel="Stop Loss points"
                    placeholder="0"
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[
                      monoInputStyle,
                      styles.pointsInput,
                      {
                        minHeight: compact ? 34 : 36,
                        fontSize: FONT_SIZE.sm,
                        color: pointsEditable ? palette.inputText : palette.inputDisabledText,
                      },
                    ]}
                    onChangeText={(text) => {
                      const clean = text.replace(/\D/g, '');
                      setSlPointsDraft(clean);
                      onSlPointsChange(clean);
                    }}
                    onFocus={() => {
                      setFocusedField('slPoints');
                      setSlPointsDraft(slPointsDisplay);
                    }}
                    onBlur={() => {
                      setFocusedField(null);
                      setSlPointsDraft(null);
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                    style={[
                      styles.pointsUnit,
                      { color: pointsEditable ? palette.unitText : palette.inputDisabledText },
                    ]}
                  >
                    points
                  </Text>
                </View>

                {/* Live Stop Loss Financial Impact Readout or Validation Hint */}
                {slInvalid && slViolationHint ? (
                  <View style={styles.hintRow}>
                    <Ionicons name="alert-circle-outline" size={12} color={palette.inlineErrorText} />
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.hintText, { color: palette.inlineErrorText }]}
                    >
                      {slViolationHint}
                    </Text>
                  </View>
                ) : slImpactSummary ? (
                  <View
                    style={[
                      styles.impactReadoutPill,
                      {
                        backgroundColor: slImpactSummary.isPositive
                          ? palette.tpSoftBadgeBg
                          : palette.slSoftBadgeBg,
                        borderColor: slImpactSummary.isPositive
                          ? palette.tpSurfaceBorder
                          : palette.slSurfaceBorder,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactReadoutLabel,
                        {
                          color: slImpactSummary.isPositive
                            ? palette.tpSoftBadgeText
                            : palette.slSoftBadgeText,
                        },
                      ]}
                    >
                      {slImpactSummary.label}
                    </Text>
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactReadoutValue,
                        {
                          color: slImpactSummary.isPositive
                            ? palette.profitText
                            : palette.lossText,
                        },
                      ]}
                    >
                      {slImpactSummary.value}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Take Profit tile */}
            <View
              style={[
                styles.protectionTile,
                {
                  backgroundColor: palette.tpSurfaceBg,
                  borderColor: tpInvalid ? palette.inputInvalidBorder : palette.tpSurfaceBorder,
                },
              ]}
            >
              <View style={[styles.tileTopStripe, { backgroundColor: tpAccent }]} />
              <View style={[styles.tileBody, { gap: compact ? 7 : 8 }]}>
                <View style={styles.columnHeaderRow}>
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.35}
                    style={[styles.columnTitle, { color: palette.titleText }]}
                  >
                    Take Profit
                  </Text>
                  {tpInput.length > 0 && !tpIsLivePreview ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => {
                        setTpPointsDraft(null);
                        if (focusedField === 'tpPoints') setFocusedField(null);
                        onClearTp();
                      }}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel="Clear Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={{ opacity: protectionEditable ? 0.75 : 0.3 }}
                    >
                      <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                    </FastPressable>
                  ) : null}
                </View>

                <View
                  style={[
                    styles.stepperRow,
                    {
                      minHeight: compact ? 38 : 42,
                      borderRadius: 9,
                      borderWidth: 1,
                      borderColor: tpInputBorderColor,
                      backgroundColor: !protectionEditable
                        ? palette.inputDisabledBg
                        : inputBg,
                    },
                  ]}
                >
                  {onStepTp ? (
                    <FastPressable
                      disabled={!protectionEditable}
                      onPress={() => {
                        setTpPointsDraft(null);
                        if (focusedField === 'tpPoints') setFocusedField(null);
                        onStepTp(-1);
                      }}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Decrease Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={[
                        styles.protectionStepper,
                        {
                          width: compact ? 28 : 30,
                          opacity: protectionEditable ? 1 : 0.35,
                        },
                      ]}
                    >
                      <Ionicons name="remove" size={15} color={tpAccent} />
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
                      styles.protectionInput,
                      {
                        minHeight: compact ? 38 : 42,
                        fontSize: compact ? FONT_SIZE.sm : FONT_SIZE.md,
                        color: !protectionEditable ? palette.inputDisabledText : tpIsLivePreview && focusedField !== 'tp' ? palette.metaText : palette.inputText,
                      },
                    ]}
                    onChangeText={(text) => {
                      setTpPointsDraft(null);
                      onTpChange(text);
                    }}
                    onFocus={() => {
                      setTpPointsDraft(null);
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
                      onPress={() => {
                        setTpPointsDraft(null);
                        if (focusedField === 'tpPoints') setFocusedField(null);
                        onStepTp(1);
                      }}
                      hitSlop={4}
                      accessibilityRole="button"
                      accessibilityLabel="Increase Take Profit"
                      accessibilityState={{ disabled: !protectionEditable }}
                      style={[
                        styles.protectionStepper,
                        {
                          width: compact ? 28 : 30,
                          opacity: protectionEditable ? 1 : 0.35,
                        },
                      ]}
                    >
                      <Ionicons name="add" size={15} color={tpAccent} />
                    </FastPressable>
                  ) : null}
                </View>

                {/* Take Profit Points Input + points unit label (bidirectional Price <-> Points sync) */}
                <View
                  style={[
                    styles.pointsRow,
                    {
                      minHeight: compact ? 34 : 36,
                      borderColor: tpPointsBorderColor,
                      backgroundColor: pointsEditable ? inputBg : palette.inputDisabledBg,
                      opacity: pointsEditable ? 1 : 0.6,
                    },
                  ]}
                >
                  <TextInput
                    value={tpPointsValue}
                    editable={pointsEditable}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    selectTextOnFocus
                    autoCorrect={false}
                    spellCheck={false}
                    accessibilityLabel="Take Profit points"
                    placeholder="0"
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[
                      monoInputStyle,
                      styles.pointsInput,
                      {
                        minHeight: compact ? 34 : 36,
                        fontSize: FONT_SIZE.sm,
                        color: pointsEditable ? palette.inputText : palette.inputDisabledText,
                      },
                    ]}
                    onChangeText={(text) => {
                      const clean = text.replace(/\D/g, '');
                      setTpPointsDraft(clean);
                      onTpPointsChange(clean);
                    }}
                    onFocus={() => {
                      setFocusedField('tpPoints');
                      setTpPointsDraft(tpPointsDisplay);
                    }}
                    onBlur={() => {
                      setFocusedField(null);
                      setTpPointsDraft(null);
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                    style={[
                      styles.pointsUnit,
                      { color: pointsEditable ? palette.unitText : palette.inputDisabledText },
                    ]}
                  >
                    points
                  </Text>
                </View>

                {/* Live Take Profit Financial Impact Readout or Validation Hint */}
                {tpInvalid && tpViolationHint ? (
                  <View style={styles.hintRow}>
                    <Ionicons name="alert-circle-outline" size={12} color={palette.inlineErrorText} />
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.hintText, { color: palette.inlineErrorText }]}
                    >
                      {tpViolationHint}
                    </Text>
                  </View>
                ) : tpImpactSummary ? (
                  <View
                    style={[
                      styles.impactReadoutPill,
                      {
                        backgroundColor: tpImpactSummary.isPositive
                          ? palette.tpSoftBadgeBg
                          : palette.slSoftBadgeBg,
                        borderColor: tpImpactSummary.isPositive
                          ? palette.tpSurfaceBorder
                          : palette.slSurfaceBorder,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactReadoutLabel,
                        {
                          color: tpImpactSummary.isPositive
                            ? palette.tpSoftBadgeText
                            : palette.slSoftBadgeText,
                        },
                      ]}
                    >
                      {tpImpactSummary.label}
                    </Text>
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactReadoutValue,
                        {
                          color: tpImpactSummary.isPositive
                            ? palette.profitText
                            : palette.lossText,
                        },
                      ]}
                    >
                      {tpImpactSummary.value}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* Institutional Order Parameters Card (pending fields, volume, and comment) */}
      <View
        style={[
          styles.card,
          {
            backgroundColor: cardBg,
            borderColor: cardBorder,
          },
        ]}
      >
        {isPendingOrder ? (
          <>
            <View style={[styles.paramsSection, { paddingVertical: 12 }]}>
              <View style={styles.fieldGroup}>
                <View style={styles.fieldHeaderRow}>
                  <Text maxFontSizeMultiplier={1.35} style={eyebrowStyle}>ORDER PRICE</Text>
                  {digits != null ? (
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={{ color: eyebrowColor, fontSize: FONT_SIZE.micro, fontFamily: FONT_FAMILY.mono }}
                    >
                      {`${digits} digits`}
                    </Text>
                  ) : null}
                </View>
                <View
                  style={[
                    styles.pendingInputBox,
                    { borderColor: pendingPriceBorderColor, backgroundColor: inputBg },
                  ]}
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
                <View style={styles.fieldGroup}>
                  <Text maxFontSizeMultiplier={1.35} style={eyebrowStyle}>LIMIT PRICE</Text>
                  <View
                    style={[
                      styles.pendingInputBox,
                      { borderColor: pendingLimitBorderColor, backgroundColor: inputBg },
                    ]}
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

              <View style={styles.fieldGroup}>
                <Text maxFontSizeMultiplier={1.35} style={eyebrowStyle}>EXPIRY</Text>
                <View
                  style={[
                    styles.expiryTrack,
                    { borderColor: recessedBorder, backgroundColor: palette.segmentTrackBg },
                  ]}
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
                        style={[
                          styles.expirySegment,
                          {
                            borderColor: selected ? activeSegmentBorder : 'transparent',
                            backgroundColor: selected ? activeSegmentBg : 'transparent',
                            opacity: isSubmitting ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.35}
                          style={{
                            color: selected ? palette.inputText : eyebrowColor,
                            fontSize: FONT_SIZE.sm,
                            fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                            includeFontPadding: false,
                          }}
                        >
                          {option.label}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>

                {expiryMode === 'GTD' ? (
                  <View style={styles.fieldGroup}>
                    <View style={styles.expiryQuickRow}>
                      <FastPressable
                        disabled={isSubmitting}
                        onPress={handleExpiryButtonPress}
                        accessibilityRole="button"
                        accessibilityLabel="Expiry date and time"
                        accessibilityState={{ disabled: isSubmitting }}
                        style={[
                          styles.expiryPickerButton,
                          {
                            borderColor: recessedBorder,
                            backgroundColor: recessedBg,
                            opacity: isSubmitting ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.35}
                          style={[styles.monoSmMedium, { color: palette.inputText }]}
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
                        style={[
                          styles.expiryQuickChip,
                          {
                            borderColor: palette.presetChipBorder,
                            backgroundColor: palette.presetChipBg,
                            opacity: isSubmitting ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          maxFontSizeMultiplier={1.35}
                          style={[styles.monoXsSemibold, { color: palette.chipText }]}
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
                        style={[
                          styles.expiryQuickChip,
                          {
                            borderColor: palette.presetChipBorder,
                            backgroundColor: palette.presetChipBg,
                            opacity: isSubmitting ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          maxFontSizeMultiplier={1.35}
                          style={[styles.monoXsSemibold, { color: palette.chipText }]}
                        >
                          +24h
                        </Text>
                      </FastPressable>
                    </View>

                    {showIosInlineExpiryPicker && NativeIosDateTimePicker && expiryPickerValue && expiryMinimumDate ? (
                      <View
                        style={[
                          styles.iosPickerBox,
                          { borderColor: recessedBorder, backgroundColor: recessedBg },
                        ]}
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
                        maxFontSizeMultiplier={1.35}
                        style={{ color: palette.unitText, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.regular }}
                      >
                        Use the quick buttons to set the expiry.
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
            <View style={[styles.hairline, { backgroundColor: dividerColor }]} />
          </>
        ) : null}

        {/* Volume Section */}
        <View
          style={[
            styles.paramsSection,
            {
              paddingVertical: compact ? 10 : 12,
              gap: compact ? 8 : 9,
            },
          ]}
        >
          <View style={styles.volumeHeaderRow}>
            <View style={styles.volumeHeaderLeft}>
              <Text maxFontSizeMultiplier={1.35} style={eyebrowStyle}>VOLUME</Text>
              <View
                style={[
                  styles.contractChip,
                  {
                    backgroundColor: palette.chipBg,
                    borderColor: palette.chipBorder,
                    borderWidth: 1,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.contractChipText, { color: palette.titleText }]}
                >
                  {contractVolumeChip}
                </Text>
              </View>
              {showDeltaBadge ? (
                <View
                  style={[
                    styles.contractChip,
                    styles.deltaBadge,
                    {
                      borderColor: deltaBorder,
                      backgroundColor: deltaBg,
                    },
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.3}
                    style={[styles.deltaBadgeText, { color: deltaText }]}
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
                style={[
                  styles.partialClosePill,
                  {
                    backgroundColor: palette.partialCloseBg,
                    borderColor: palette.partialCloseBorder,
                    opacity: isSubmitting ? 0.45 : 1,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.3}
                  style={[styles.partialCloseText, { color: palette.partialCloseText }]}
                >
                  Partial Close
                </Text>
                <Ionicons name="chevron-forward" size={12} color={palette.partialCloseText} />
              </FastPressable>
            ) : null}
          </View>

          <View
            style={[
              styles.stepperRow,
              styles.volumeStepperRow,
              {
                minHeight: compact ? 42 : 46,
                borderRadius: 10,
                borderColor: volumeBorderColor,
                backgroundColor: volumeReadOnly ? palette.inputDisabledBg : inputBg,
              },
            ]}
          >
            <FastPressable
              disabled={steppersDisabled}
              onPress={() => onVolumeStep(-1)}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Decrease volume"
              accessibilityState={{ disabled: steppersDisabled }}
              style={[
                styles.volumeStepper,
                {
                  borderRightWidth: StyleSheet.hairlineWidth,
                  borderRightColor: dividerColor,
                  opacity: steppersDisabled ? 0.35 : 1,
                },
              ]}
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
                styles.volumeInput,
                {
                  minHeight: compact ? 42 : 46,
                  fontSize: FONT_SIZE.titleSm,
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
              style={[
                styles.volumeStepper,
                {
                  borderLeftWidth: StyleSheet.hairlineWidth,
                  borderLeftColor: dividerColor,
                  opacity: steppersDisabled ? 0.35 : 1,
                },
              ]}
            >
              <Ionicons name="add" size={18} color={palette.inputText} />
            </FastPressable>
          </View>
        </View>

        <View style={[styles.hairline, { backgroundColor: dividerColor }]} />

        {/* Subtle integrated Comment row (capped at 31 chars) */}
        <View
          style={[
            styles.commentRow,
            {
              minHeight: compact ? 42 : 46,
              borderColor: focusedField === 'comment' ? palette.inputFocusBorder : 'transparent',
            },
          ]}
        >
          <Ionicons
            name="create-outline"
            size={16}
            color={focusedField === 'comment' ? palette.inputFocusBorder : eyebrowColor}
          />
          <TextInput
            value={commentInput}
            editable={!isSubmitting}
            maxLength={31}
            accessibilityLabel="Comment"
            placeholder="Optional order note"
            placeholderTextColor={palette.inputPlaceholder}
            style={[
              styles.commentInput,
              { minHeight: compact ? 42 : 46, color: palette.inputText },
            ]}
            onChangeText={onCommentChange}
            onFocus={() => setFocusedField('comment')}
            onBlur={() => setFocusedField(null)}
          />
          <Text
            maxFontSizeMultiplier={1.3}
            style={[styles.commentCounter, { color: palette.unitText }]}
          >
            {`${commentInput.length}/31`}
          </Text>
        </View>
      </View>

      {/* Native execution action dock (inline on tablet; sticky footer on phone) */}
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
          isDark={isDark}
          isDirty={isDirty}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 12,
  },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  segmentTrack: {
    minHeight: 42,
    flexDirection: 'row',
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    gap: 4,
  },
  segmentPendingInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: 34,
  },
  segmentButton: {
    flex: 1,
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 8,
  },
  segmentLabelActive: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
  },
  ticketTag: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  ticketTagText: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  protectionHeader: {
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  protectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  protectionHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  protectionEyebrow: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    includeFontPadding: false,
  },
  rrBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  rrBadgeText: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  rrBarRow: {
    flexDirection: 'row',
    height: 4,
    gap: 2,
    marginTop: 8,
    borderRadius: 2,
    overflow: 'hidden',
  },
  rrBarSegment: {
    height: 4,
  },
  protectionGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'stretch',
    gap: 10,
  },
  protectionTile: {
    flex: 1,
    minWidth: 138,
    borderRadius: 11,
    borderWidth: 1,
    overflow: 'hidden',
  },
  tileTopStripe: {
    height: 3,
    width: '100%',
  },
  tileBody: {
    padding: 10,
    gap: 8,
  },
  columnHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    minHeight: 20,
  },
  columnTitle: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
    flexShrink: 1,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
  },
  protectionStepper: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  protectionInput: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    paddingHorizontal: 2,
  },
  pointsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
  },
  pointsInput: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 10,
    paddingRight: 6,
    textAlign: 'left',
  },
  pointsUnit: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    paddingRight: 10,
    includeFontPadding: false,
  },
  impactReadoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    borderWidth: 1,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  impactReadoutLabel: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.3,
    includeFontPadding: false,
    flexShrink: 1,
  },
  impactReadoutValue: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
    flexShrink: 0,
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 4,
  },
  hintText: {
    flexShrink: 1,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    includeFontPadding: false,
  },
  paramsSection: {
    paddingHorizontal: 14,
    gap: 9,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pendingInputBox: {
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
  },
  expiryTrack: {
    minHeight: 38,
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  expirySegment: {
    flex: 1,
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 7,
    borderWidth: 1,
  },
  expiryQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  expiryPickerButton: {
    flex: 1,
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 9,
    borderWidth: 1,
  },
  expiryQuickChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 9,
    borderWidth: 1,
  },
  iosPickerBox: {
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 6,
    paddingVertical: 4,
    alignItems: 'center',
  },
  monoSmMedium: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  monoXsSemibold: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  volumeHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  volumeHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flexShrink: 1,
  },
  contractChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  contractChipText: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  deltaBadge: {
    borderWidth: 1,
  },
  deltaBadgeText: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  partialClosePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 26,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  partialCloseText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
  },
  volumeStepperRow: {
    borderWidth: 1,
  },
  volumeStepper: {
    width: 46,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  volumeInput: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 8,
    textAlign: 'center',
  },
  hairline: {
    height: StyleSheet.hairlineWidth,
  },
  commentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 14,
  },
  commentInput: {
    flex: 1,
    minWidth: 0,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    includeFontPadding: false,
  },
  commentCounter: {
    fontFamily: FONT_FAMILY.mono,
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  dockRoot: {
    gap: 10,
  },
  dockBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'flex-start',
    paddingHorizontal: 12,
    borderRadius: 11,
    borderWidth: 1,
  },
  dockBannerText: {
    flexShrink: 1,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    includeFontPadding: false,
  },
  dockPrimaryOuter: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  dockPrimaryInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  dockPrimaryText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
  },
  dockMarketRow: {
    flexDirection: 'row',
    gap: 10,
  },
  dockMarketButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  dockMarketText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
  },
  dockCloseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
});
