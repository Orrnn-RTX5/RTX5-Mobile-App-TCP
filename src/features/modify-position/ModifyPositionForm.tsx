// Minimalist plain-screen form body for Modify Position and Modify Pending Order.
// Pure controlled form: every value and callback comes from the parent.
// The native expiry date picker is loaded lazily so unit tests can run
// in plain Node without native modules present.

import { memo, useMemo, useState, type ComponentType } from 'react';
import { ActivityIndicator, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { FastPressable } from '../../ui/components/FastPressable';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';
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
  hasSavedSl?: boolean;
  hasSavedTp?: boolean;
  onCancelSl?: () => void;
  onCancelTp?: () => void;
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
  cancelPendingButtonLabel?: string;
  cancelPendingDisabled?: boolean;
  onCancelPendingOrder?: () => void;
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
  cancelPendingButtonLabel?: string;
  cancelPendingDisabled?: boolean;
  onCancelPendingOrder?: () => void;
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

type FocusedField = 'volume' | 'sl' | 'tp' | 'pendingPrice' | 'pendingLimit' | null;

const EXPIRY_OPTIONS: ReadonlyArray<{ key: PendingExpiryMode; label: string }> = [
  { key: 'GTC', label: 'GTC' },
  { key: 'DAY', label: 'Today' },
  { key: 'GTD', label: 'Specified' },
];

const ONE_HOUR_MS = 3600000;
const ONE_DAY_MS = 86400000;

// Minimalist execution dock: optional inline alert strip + single authoritative CTA button.
export const ModifyPositionActionDock = memo(function ModifyPositionActionDock(props: ModifyPositionActionDockProps) {
  const {
    kind,
    mode,
    palette,
    modifyButtonLabel,
    closeButtonLabel,
    cancelPendingButtonLabel,
    cancelPendingDisabled = false,
    onCancelPendingOrder,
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
  void sellMarketDisabled;
  void buyMarketDisabled;
  void onSellByMarket;
  void onBuyByMarket;
  void isDark;
  void isDirty;
  const showCancelPendingAction =
    kind === 'pending-order' && mode === 'modify' && typeof onCancelPendingOrder === 'function';
  const cancelPendingLabel = cancelPendingButtonLabel ?? 'Cancel Pending Order';
  const isCancelPendingDisabled = Boolean(cancelPendingDisabled || isSubmitting);

  const primaryContent = (
    <View style={[styles.dockPrimaryInner, { minHeight: compact ? 44 : 48 }]}>
      {isSubmitting ? (
        <ActivityIndicator
          size="small"
          color={modifyDisabled ? palette.primaryCtaDisabledText : '#FFFFFF'}
        />
      ) : null}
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
    <View style={[styles.dockRoot, { gap: compact ? 6 : 8 }]}>
      {errorBanner ? (
        <View
          accessibilityRole="alert"
          style={[
            styles.dockBanner,
            {
              minHeight: compact ? 36 : 40,
              paddingVertical: compact ? 7 : 9,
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
              minHeight: compact ? 36 : 40,
              paddingVertical: compact ? 7 : 9,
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
                borderWidth: 0,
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

          {showCancelPendingAction ? (
            <FastPressable
              disabled={isCancelPendingDisabled}
              onPress={onCancelPendingOrder}
              accessibilityRole="button"
              accessibilityLabel={cancelPendingLabel}
              accessibilityState={{ disabled: isCancelPendingDisabled }}
              style={[
                styles.dockCloseButton,
                {
                  minHeight: compact ? 44 : 48,
                  borderColor: palette.closeBtnBorder,
                  backgroundColor: palette.closeBtnBg,
                  opacity: isCancelPendingDisabled ? 0.55 : 1,
                },
              ]}
            >
              {isSubmitting ? (
                <ActivityIndicator size="small" color={palette.closeBtnText} />
              ) : (
                <Ionicons name="close-circle-outline" size={18} color={palette.closeBtnText} />
              )}
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
                adjustsFontSizeToFit={Platform.OS === 'ios'}
                minimumFontScale={0.82}
                style={[styles.dockPrimaryText, { color: palette.closeBtnText }]}
              >
                {isSubmitting ? 'Processing...' : cancelPendingLabel}
              </Text>
            </FastPressable>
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
              minHeight: compact ? 44 : 48,
              borderColor: palette.closeBtnBorder,
              backgroundColor: palette.closeBtnBg,
              opacity: closeDisabled ? 0.55 : 1,
            },
          ]}
        >
          {isSubmitting ? (
            <ActivityIndicator size="small" color={palette.closeBtnText} />
          ) : null}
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
    hasSavedSl = false,
    hasSavedTp = false,
    onCancelSl,
    onCancelTp,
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
    cancelPendingButtonLabel,
    cancelPendingDisabled = false,
    onCancelPendingOrder,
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
  const steppersDisabled = volumeReadOnly || isSubmitting;
  const protectionEditable = !protectionDisabled && !isSubmitting;
  void symbolDisplayText;
  void contractVolumeChip;
  void canUseProtectionPresets;
  void onApplySlPreset;
  void onApplyTpPreset;
  void isDirty;
  void slPointsDisplay;
  void tpPointsDisplay;
  void pointsDisabled;
  void onSlPointsChange;
  void onTpPointsChange;
  void commentInput;
  void onCommentChange;

  const showIosInlineExpiryPicker =
    isPendingOrder && expiryMode === 'GTD' && Platform.OS === 'ios' && iosPickerOpen && NativeIosDateTimePicker != null;
  const expiryPickerValue = showIosInlineExpiryPicker ? new Date(resolveExpiryBaseMs()) : null;
  const expiryMinimumDate = showIosInlineExpiryPicker ? new Date(Date.now()) : null;

  const dividerColor = palette.divider;
  const slAccent = palette.slAccent;
  const tpAccent = palette.tpAccent;
  const eyebrowColor = palette.unitText;

  const tabularInputStyle = useMemo(
    () => ({
      color: palette.inputText,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.semibold,
      fontVariant: TABULAR_NUMS,
      includeFontPadding: false,
    }),
    [palette.inputText],
  );

  const volumeUnderlineColor = volumeInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'volume'
      ? palette.inputFocusBorder
      : 'transparent';
  const slUnderlineColor = slInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'sl'
      ? slAccent
      : 'transparent';
  const tpUnderlineColor = tpInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'tp'
      ? tpAccent
      : 'transparent';
  const pendingPriceUnderlineColor = pendingPriceInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'pendingPrice'
      ? palette.inputFocusBorder
      : 'transparent';
  const pendingLimitUnderlineColor = pendingLimitPriceInvalid
    ? palette.inputInvalidBorder
    : focusedField === 'pendingLimit'
      ? palette.inputFocusBorder
      : 'transparent';

  const deltaBg = volumeDelta.direction === 'increase' ? palette.deltaIncBg : palette.deltaDecBg;
  const deltaText = volumeDelta.direction === 'increase' ? palette.deltaIncText : palette.deltaDecText;

  const slImpactSummary =
    !slInvalid && slImpact !== null
      ? formatProtectionImpactSummary(slImpact, 'SL')
      : null;
  const tpImpactSummary =
    !tpInvalid && tpImpact !== null
      ? formatProtectionImpactSummary(tpImpact, 'TP')
      : null;

  return (
    <View testID={`modify-position-form-${position.id}`} style={styles.root}>
      {/* Borderless full-bleed underline mode switcher */}
      {isPendingOrder ? (
        <View
          style={[
            styles.pendingHeaderStrip,
            { borderBottomColor: dividerColor },
          ]}
        >
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.35}
            style={[styles.tabText, { color: palette.titleText, fontWeight: FONT_WEIGHT.semibold }]}
          >
            Modify Pending Order
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.tabStrip,
            { borderBottomColor: dividerColor },
          ]}
        >
          <FastPressable
            disabled={isSubmitting}
            onPress={() => onSwitchMode('modify')}
            accessibilityRole="button"
            accessibilityLabel="Modify Position"
            accessibilityState={{ selected: mode === 'modify', disabled: isSubmitting }}
            style={[
              styles.tabItem,
              { opacity: isSubmitting ? 0.45 : 1 },
            ]}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
              style={[
                styles.tabText,
                {
                  color: mode === 'modify' ? palette.titleText : palette.metaText,
                  fontWeight: mode === 'modify' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                },
              ]}
            >
              Modify Position
            </Text>
            <View
              style={[
                styles.tabIndicator,
                {
                  backgroundColor: mode === 'modify' ? palette.inputFocusBorder : 'transparent',
                },
              ]}
            />
          </FastPressable>

          <FastPressable
            disabled={isSubmitting}
            onPress={() => onSwitchMode('close')}
            accessibilityRole="button"
            accessibilityLabel="Close Position"
            accessibilityState={{ selected: mode === 'close', disabled: isSubmitting }}
            style={[
              styles.tabItem,
              { opacity: isSubmitting ? 0.45 : 1 },
            ]}
          >
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.35}
              style={[
                styles.tabText,
                {
                  color: mode === 'close' ? palette.titleText : palette.metaText,
                  fontWeight: mode === 'close' ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                },
              ]}
            >
              Close Position
            </Text>
            <View
              style={[
                styles.tabIndicator,
                {
                  backgroundColor: mode === 'close' ? palette.closeBtnBorder : 'transparent',
                },
              ]}
            />
          </FastPressable>
        </View>
      )}

      {/* Pending Order Rows (ONLY when kind === 'pending-order') */}
      {isPendingOrder ? (
        <View>
          <View style={[styles.plainRow, { minHeight: compact ? 44 : 48, paddingVertical: compact ? 2 : 4 }]}>
            <View style={styles.rowLabelStack}>
              <Text maxFontSizeMultiplier={1.35} style={[styles.rowLabel, { color: palette.titleText }]}>
                Order Price
              </Text>
              {digits != null ? (
                <Text
                  maxFontSizeMultiplier={1.35}
                  style={[styles.rowSubHint, { color: eyebrowColor }]}
                >
                  {`${digits} digits`}
                </Text>
              ) : null}
            </View>
            <View style={[styles.pendingPlainInputWrap, { borderBottomColor: pendingPriceUnderlineColor }]}>
              <TextInput
                value={pendingPriceInput}
                editable={!isSubmitting}
                keyboardType="decimal-pad"
                accessibilityLabel={digits != null ? `Price, ${digits} digits` : 'Price'}
                placeholderTextColor={palette.inputPlaceholder}
                style={[tabularInputStyle, styles.pendingPlainInput]}
                onChangeText={onPendingPriceChange}
                onFocus={() => setFocusedField('pendingPrice')}
                onBlur={() => setFocusedField(null)}
              />
            </View>
          </View>

          <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />

          {isStopLimitOrder ? (
            <>
              <View style={[styles.plainRow, { minHeight: compact ? 44 : 48, paddingVertical: compact ? 2 : 4 }]}>
                <Text maxFontSizeMultiplier={1.35} style={[styles.rowLabel, { color: palette.titleText }]}>
                  Limit Price
                </Text>
                <View style={[styles.pendingPlainInputWrap, { borderBottomColor: pendingLimitUnderlineColor }]}>
                  <TextInput
                    value={pendingLimitPriceInput}
                    editable={!isSubmitting}
                    keyboardType="decimal-pad"
                    accessibilityLabel="Limit Price"
                    placeholderTextColor={palette.inputPlaceholder}
                    style={[tabularInputStyle, styles.pendingPlainInput]}
                    onChangeText={onPendingLimitPriceChange}
                    onFocus={() => setFocusedField('pendingLimit')}
                    onBlur={() => setFocusedField(null)}
                  />
                </View>
              </View>
              <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />
            </>
          ) : null}

          <View style={[styles.expiryPlainSection, { paddingVertical: compact ? 6 : 8 }]}>
            <View style={styles.expiryHeaderRow}>
              <Text maxFontSizeMultiplier={1.35} style={[styles.rowLabel, { color: palette.titleText }]}>
                Expiry
              </Text>
              <View style={styles.expiryInlineTabs}>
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
                        styles.expiryInlineTab,
                        {
                          borderBottomColor: selected ? palette.inputFocusBorder : 'transparent',
                          opacity: isSubmitting ? 0.45 : 1,
                        },
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.35}
                        style={{
                          color: selected ? palette.titleText : eyebrowColor,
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
            </View>

            {expiryMode === 'GTD' ? (
              <View style={styles.expiryGtdBlock}>
                <View style={styles.expiryQuickRow}>
                  <FastPressable
                    disabled={isSubmitting}
                    onPress={handleExpiryButtonPress}
                    accessibilityRole="button"
                    accessibilityLabel="Expiry date and time"
                    accessibilityState={{ disabled: isSubmitting }}
                    style={[
                      styles.expiryDateLink,
                      {
                        borderBottomColor: dividerColor,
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
                      styles.expiryQuickTextBtn,
                      { opacity: isSubmitting ? 0.45 : 1 },
                    ]}
                  >
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.monoXsSemibold, { color: palette.inputFocusBorder }]}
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
                      styles.expiryQuickTextBtn,
                      { opacity: isSubmitting ? 0.45 : 1 },
                    ]}
                  >
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.monoXsSemibold, { color: palette.inputFocusBorder }]}
                    >
                      +24h
                    </Text>
                  </FastPressable>
                </View>

                {showIosInlineExpiryPicker && NativeIosDateTimePicker && expiryPickerValue && expiryMinimumDate ? (
                  <View style={styles.iosPickerWrap}>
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

          <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />
        </View>
      ) : null}

      {/* Volume plain full-bleed row */}
      <View style={[styles.plainRow, { minHeight: compact ? 44 : 48, paddingVertical: compact ? 2 : 4 }]}>
        <View style={styles.volumeLabelGroup}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.35}
            style={[styles.rowLabel, { color: palette.titleText }]}
          >
            Volume
          </Text>
          {showDeltaBadge ? (
            <View style={[styles.deltaTag, { backgroundColor: deltaBg }]}>
              <Text
                maxFontSizeMultiplier={1.3}
                style={[styles.deltaTagText, { color: deltaText }]}
              >
                {volumeDelta.badgeText}
              </Text>
            </View>
          ) : null}
        </View>

        <View
          style={[
            styles.inlineStepper,
            { borderBottomColor: volumeUnderlineColor },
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
              styles.inlineStepperBtn,
              { opacity: steppersDisabled ? 0.3 : 1 },
            ]}
          >
            <Ionicons
              name="remove"
              size={18}
              color={steppersDisabled ? palette.inputDisabledText : palette.titleText}
            />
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
              tabularInputStyle,
              styles.inlineStepperInput,
              {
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
              styles.inlineStepperBtn,
              { opacity: steppersDisabled ? 0.3 : 1 },
            ]}
          >
            <Ionicons
              name="add"
              size={18}
              color={steppersDisabled ? palette.inputDisabledText : palette.titleText}
            />
          </FastPressable>
        </View>
      </View>

      <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />

      {/* Minimalist Stop Loss & Take Profit section with conditional live financial telemetry */}
      {showProtectionRows ? (
        <View>
          {riskReward !== null ? (
            <View style={[styles.rrSection, { paddingTop: compact ? 6 : 8 }]}>
              <View style={styles.rrHeaderRow}>
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[styles.rrPlainText, { color: palette.rrBadgeText }]}
                >
                  {`R:R ${riskReward.label}`}
                </Text>
              </View>
              <View style={[styles.rrBarRow, { backgroundColor: palette.rrTrackBg }]}>
                <View style={[styles.rrBarSegment, { flex: riskReward.slShare, backgroundColor: palette.slAccent }]} />
                <View style={[styles.rrBarSegment, { flex: riskReward.tpShare, backgroundColor: palette.tpAccent }]} />
              </View>
            </View>
          ) : null}

          {/* Side-by-side Stop Loss & Take Profit plain rows */}
          <View style={[styles.protectionRowBlock, { minHeight: compact ? 44 : 48, paddingVertical: compact ? 2 : 4 }]}>
            <View style={styles.protectionPrimaryLine}>
              <View style={styles.protectionLabelGroup}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.35}
                  style={[styles.rowLabel, { color: palette.titleText }]}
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
                    style={{ opacity: protectionEditable ? 0.65 : 0.3 }}
                  >
                    <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                  </FastPressable>
                ) : null}
              </View>

              <View
                style={[
                  styles.inlineStepper,
                  { borderBottomColor: slUnderlineColor },
                ]}
              >
                {onStepSl ? (
                  <FastPressable
                    disabled={!protectionEditable}
                    onPress={() => onStepSl(-1)}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel="Decrease Stop Loss"
                    accessibilityState={{ disabled: !protectionEditable }}
                    style={[
                      styles.inlineStepperBtn,
                      { opacity: protectionEditable ? 1 : 0.3 },
                    ]}
                  >
                    <Ionicons
                      name="remove"
                      size={18}
                      color={protectionEditable ? palette.titleText : palette.inputDisabledText}
                    />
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
                    tabularInputStyle,
                    styles.inlineStepperInput,
                    {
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
                    style={[
                      styles.inlineStepperBtn,
                      { opacity: protectionEditable ? 1 : 0.3 },
                    ]}
                  >
                    <Ionicons
                      name="add"
                      size={18}
                      color={protectionEditable ? palette.titleText : palette.inputDisabledText}
                    />
                  </FastPressable>
                ) : null}
              </View>
            </View>

            {/* Slim conditional inline telemetry / validation hint + direct Cancel SL pill */}
            {(slInvalid && slViolationHint) || slImpactSummary || (hasSavedSl && typeof onCancelSl === 'function') ? (
              <View style={styles.protectionSubRow}>
                <View style={styles.protectionSubLeft}>
                  {slInvalid && slViolationHint ? (
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.hintText, { color: palette.inlineErrorText }]}
                    >
                      {slViolationHint}
                    </Text>
                  ) : slImpactSummary ? (
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactPlainText,
                        {
                          color: slImpactSummary.isPositive
                            ? palette.profitText
                            : palette.lossText,
                        },
                      ]}
                    >
                      {`${slImpactSummary.label} ${slImpactSummary.value}`}
                    </Text>
                  ) : null}
                </View>
                {hasSavedSl && typeof onCancelSl === 'function' ? (
                  <FastPressable
                    disabled={!protectionEditable}
                    onPress={onCancelSl}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel Stop Loss"
                    accessibilityState={{ disabled: !protectionEditable }}
                    style={[
                      styles.cancelProtectionPill,
                      {
                        borderColor: palette.closeBtnBorder,
                        backgroundColor: palette.closeBtnBg,
                        opacity: protectionEditable ? 1 : 0.45,
                      },
                    ]}
                  >
                    <Ionicons name="close-circle-outline" size={13} color={palette.closeBtnText} />
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.2}
                      style={[styles.cancelProtectionPillText, { color: palette.closeBtnText }]}
                    >
                      Cancel SL
                    </Text>
                  </FastPressable>
                ) : null}
              </View>
            ) : null}
          </View>

          <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />

          {/* Take Profit plain row */}
          <View style={[styles.protectionRowBlock, { minHeight: compact ? 44 : 48, paddingVertical: compact ? 2 : 4 }]}>
            <View style={styles.protectionPrimaryLine}>
              <View style={styles.protectionLabelGroup}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.35}
                  style={[styles.rowLabel, { color: palette.titleText }]}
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
                    style={{ opacity: protectionEditable ? 0.65 : 0.3 }}
                  >
                    <Ionicons name="close-circle" size={16} color={eyebrowColor} />
                  </FastPressable>
                ) : null}
              </View>

              <View
                style={[
                  styles.inlineStepper,
                  { borderBottomColor: tpUnderlineColor },
                ]}
              >
                {onStepTp ? (
                  <FastPressable
                    disabled={!protectionEditable}
                    onPress={() => onStepTp(-1)}
                    hitSlop={4}
                    accessibilityRole="button"
                    accessibilityLabel="Decrease Take Profit"
                    accessibilityState={{ disabled: !protectionEditable }}
                    style={[
                      styles.inlineStepperBtn,
                      { opacity: protectionEditable ? 1 : 0.3 },
                    ]}
                  >
                    <Ionicons
                      name="remove"
                      size={18}
                      color={protectionEditable ? palette.titleText : palette.inputDisabledText}
                    />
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
                    tabularInputStyle,
                    styles.inlineStepperInput,
                    {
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
                    style={[
                      styles.inlineStepperBtn,
                      { opacity: protectionEditable ? 1 : 0.3 },
                    ]}
                  >
                    <Ionicons
                      name="add"
                      size={18}
                      color={protectionEditable ? palette.titleText : palette.inputDisabledText}
                    />
                  </FastPressable>
                ) : null}
              </View>
            </View>

            {/* Slim conditional inline telemetry / validation hint + direct Cancel TP pill */}
            {(tpInvalid && tpViolationHint) || tpImpactSummary || (hasSavedTp && typeof onCancelTp === 'function') ? (
              <View style={styles.protectionSubRow}>
                <View style={styles.protectionSubLeft}>
                  {tpInvalid && tpViolationHint ? (
                    <Text
                      maxFontSizeMultiplier={1.35}
                      style={[styles.hintText, { color: palette.inlineErrorText }]}
                    >
                      {tpViolationHint}
                    </Text>
                  ) : tpImpactSummary ? (
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.3}
                      style={[
                        styles.impactPlainText,
                        {
                          color: tpImpactSummary.isPositive
                            ? palette.profitText
                            : palette.lossText,
                        },
                      ]}
                    >
                      {`${tpImpactSummary.label} ${tpImpactSummary.value}`}
                    </Text>
                  ) : null}
                </View>
                {hasSavedTp && typeof onCancelTp === 'function' ? (
                  <FastPressable
                    disabled={!protectionEditable}
                    onPress={onCancelTp}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel Take Profit"
                    accessibilityState={{ disabled: !protectionEditable }}
                    style={[
                      styles.cancelProtectionPill,
                      {
                        borderColor: palette.closeBtnBorder,
                        backgroundColor: palette.closeBtnBg,
                        opacity: protectionEditable ? 1 : 0.45,
                      },
                    ]}
                  >
                    <Ionicons name="close-circle-outline" size={13} color={palette.closeBtnText} />
                    <Text
                      numberOfLines={1}
                      maxFontSizeMultiplier={1.2}
                      style={[styles.cancelProtectionPillText, { color: palette.closeBtnText }]}
                    >
                      Cancel TP
                    </Text>
                  </FastPressable>
                ) : null}
              </View>
            ) : null}
          </View>

          <View style={[styles.insetHairline, { backgroundColor: dividerColor }]} />
        </View>
      ) : null}

      {/* Live two-sided Bid / Ask execution quote band below the form */}
      {quoteStripNode ? <View>{quoteStripNode}</View> : null}

      {/* Elevated execution action dock directly below live Bid/Ask */}
      {!hideActionDock ? (
        <View style={styles.inlineDockWrap}>
          <ModifyPositionActionDock
            kind={kind}
            mode={mode}
            palette={palette}
            modifyButtonLabel={modifyButtonLabel}
            closeButtonLabel={closeButtonLabel}
            cancelPendingButtonLabel={cancelPendingButtonLabel}
            cancelPendingDisabled={cancelPendingDisabled}
            onCancelPendingOrder={onCancelPendingOrder}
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
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    paddingHorizontal: 0,
    paddingTop: 0,
    gap: 0,
  },
  tabStrip: {
    flexDirection: 'row',
    backgroundColor: 'transparent',
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabItem: {
    flex: 1,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingTop: 7,
  },
  tabText: {
    fontSize: FONT_SIZE.base,
    includeFontPadding: false,
    paddingBottom: 7,
    flexShrink: 1,
  },
  tabIndicator: {
    height: 2,
    width: '100%',
    borderRadius: 1,
  },
  pendingHeaderStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    backgroundColor: 'transparent',
    paddingHorizontal: 16,
    paddingTop: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  plainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    gap: 10,
    backgroundColor: 'transparent',
  },
  insetHairline: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },
  rowLabelStack: {
    flexShrink: 1,
    minWidth: 0,
    gap: 1,
  },
  rowLabel: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    includeFontPadding: false,
    flexShrink: 1,
  },
  rowSubHint: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  volumeLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  deltaTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  deltaTagText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  inlineStepper: {
    width: 180,
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1.5,
    backgroundColor: 'transparent',
  },
  inlineStepperBtn: {
    width: 36,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  inlineStepperInput: {
    flex: 1,
    minWidth: 0,
    height: 40,
    paddingHorizontal: 4,
    textAlign: 'center',
  },
  rrSection: {
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  rrHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  rrPlainText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  rrBarRow: {
    flexDirection: 'row',
    height: 2,
    gap: 2,
    marginTop: 4,
    borderRadius: 1,
    overflow: 'hidden',
  },
  rrBarSegment: {
    height: 2,
  },
  protectionRowBlock: {
    paddingHorizontal: 16,
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  protectionPrimaryLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    gap: 10,
  },
  protectionLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  protectionSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingBottom: 4,
  },
  protectionSubLeft: {
    flex: 1,
    minWidth: 0,
  },
  cancelProtectionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  cancelProtectionPillText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    includeFontPadding: false,
  },
  impactPlainText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  hintText: {
    flexShrink: 1,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    includeFontPadding: false,
  },
  pendingPlainInputWrap: {
    minWidth: 140,
    borderBottomWidth: 1.5,
  },
  pendingPlainInput: {
    minHeight: 40,
    textAlign: 'right',
    paddingHorizontal: 2,
  },
  expiryPlainSection: {
    paddingHorizontal: 16,
    gap: 6,
  },
  expiryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  expiryInlineTabs: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  expiryInlineTab: {
    minHeight: 32,
    justifyContent: 'center',
    borderBottomWidth: 2,
    paddingHorizontal: 2,
  },
  expiryGtdBlock: {
    gap: 6,
  },
  expiryQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  expiryDateLink: {
    flex: 1,
    minHeight: 34,
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  expiryQuickTextBtn: {
    minHeight: 34,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  iosPickerWrap: {
    paddingVertical: 4,
    alignItems: 'center',
  },
  monoSmMedium: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  monoXsSemibold: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    includeFontPadding: false,
  },
  inlineDockWrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 8,
  },
  dockRoot: {
    gap: 8,
  },
  dockBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    justifyContent: 'flex-start',
    paddingHorizontal: 12,
    borderRadius: 10,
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
    letterSpacing: -0.1,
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
