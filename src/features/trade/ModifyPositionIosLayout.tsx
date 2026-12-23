// =============================================================================
// FILE: src/features/trade/ModifyPositionIosLayout.tsx
//
// Minimalist full-bleed plain-screen iOS layout for the Modify Position screen.
// Android keeps its own dedicated layout in ModifyPositionScreen.tsx.
//
// This file is pure presentation. Every price check, broker tick snap, and
// coordinator submission comes from ModifyPositionScreen.tsx:
// - Seamless plain navigation header: circular IosGlassSurface back button,
//   centered symbol + chevron + instrument description, and plain tabular #ticket.
// - Full-bleed hairline-separated plain sections (Light & Dark Mode):
//   1. Position Overview Strip (semantic BUY/SELL + lots on left, Entry price on right).
//   2. Order-type selector, plain locked Volume row, and borderless Stop Loss /
//      Take Profit inline steppers matching OrderTicketIosLayout.
//   3. Full-bleed Live Bid / Ask price band directly below the form.
//   4. Refined warning strip (when applicable) and elevated Modify CTA.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useMemo, useRef, useState, type RefObject } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

import { useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosGlassSurface } from '../../ui/components/IosGlassSurface';
import { IosOptionSelector, type IosOption } from '../../ui/components/IosOptionSelector';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/useTheme';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBrokerPrice } from '../../utils/brokerPrice';
import { resolveChartSymbolFullName } from '../chart/chartSymbolMetadata';
import { CHART_ORDER_TYPES, type ChartOrderType } from '../chart/chartTradeOrderUtils';
import { splitIosTicketPrice } from './OrderTicketIosLayout';
import { isPendingOrderTypeBackendLocked } from './tradeBackendCapabilities';

// Size of the round glass back button in the top bar (matches OrderTicketIosLayout).
const BACK_BUTTON_SIZE = 44;

type ModifyTicketColors = Readonly<{
  page: string;
  header: string;
  line: string;
  hairline: string;
  text: string;
  sub: string;
  faint: string;
  accent: string;
  buy: string;
  sell: string;
  up: string;
  down: string;
  sl: string;
  tp: string;
  warningBg: string;
  warningBorder: string;
  placeButton: string;
  placeButtonTextDisabled: string;
}>;

function resolveModifyTicketColors(T: ThemeColors, isDark: boolean): ModifyTicketColors {
  const plainBg = isDark ? '#121212' : '#FFFFFF';
  return {
    page: plainBg,
    header: plainBg,
    line: isDark ? 'rgba(255,255,255,0.09)' : T.border,
    hairline: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
    text: T.text,
    sub: T.textSub,
    faint: T.textDimmed,
    accent: T.trading.buy.primary,
    buy: T.trading.buy.primary,
    sell: T.trading.sell.primary,
    up: T.up,
    down: T.down,
    sl: isDark ? '#EF4444' : '#DC2626',
    tp: isDark ? '#22C55E' : '#16A34A',
    warningBg: isDark ? 'rgba(239,68,68,0.10)' : 'rgba(220,38,38,0.06)',
    warningBorder: isDark ? 'rgba(239,68,68,0.28)' : 'rgba(220,38,38,0.22)',
    placeButton: isDark ? '#232428' : '#E5E9F0',
    placeButtonTextDisabled: isDark ? 'rgba(255,255,255,0.42)' : 'rgba(15,23,42,0.42)',
  };
}

// Remembers which way a live price last moved: blue on rise, red on fall, neutral before first move.
function useTickColor(value: number, colors: ModifyTicketColors): string {
  const previous = useRef(value);
  const direction = useRef<'up' | 'down' | null>(null);

  if (value > 0 && previous.current > 0 && value !== previous.current) {
    direction.current = value > previous.current ? 'up' : 'down';
  }
  if (value > 0) previous.current = value;

  return direction.current === 'up' ? colors.up : direction.current === 'down' ? colors.down : colors.text;
}

// One big live MT5-style split-pip price (Bid on the left, Ask on the right).
const BigPrice = memo(function BigPrice({
  value,
  digits,
  colors,
  compactPrice = false,
}: {
  value: number;
  digits: number;
  colors: ModifyTicketColors;
  compactPrice?: boolean;
}) {
  const color = useTickColor(value, colors);
  const parts = splitIosTicketPrice(value > 0 ? formatBackendPrice(value, '--', digits) : '--');

  return (
    <View style={styles.bigPrice}>
      <Text
        maxFontSizeMultiplier={1.25}
        style={[styles.bigPriceLead, compactPrice && styles.bigPriceLeadCompact, { color }]}
      >
        {parts.lead}
      </Text>
      {parts.big ? (
        <Text
          maxFontSizeMultiplier={1.25}
          style={[styles.bigPriceBig, compactPrice && styles.bigPriceBigCompact, { color }]}
        >
          {parts.big}
        </Text>
      ) : null}
      {parts.raised ? (
        <Text
          maxFontSizeMultiplier={1.25}
          style={[styles.bigPriceRaised, compactPrice && styles.bigPriceRaisedCompact, { color }]}
        >
          {parts.raised}
        </Text>
      ) : null}
    </View>
  );
});

// Plain Stop Loss / Take Profit row with borderless inline stepper.
const ModifyPriceRow = memo(function ModifyPriceRow({
  kind,
  label,
  value,
  inputText,
  digits,
  positionId,
  disabled,
  valueColor,
  colors,
  placeholder,
  clearLabel,
  inputRef,
  onStepDown,
  onStepUp,
  onChangeText,
  onBlur,
  onClear,
}: {
  kind: 'sl' | 'tp';
  label: string;
  value: number | null;
  inputText: string | null;
  digits: number;
  positionId: string;
  disabled: boolean;
  valueColor: string;
  colors: ModifyTicketColors;
  placeholder: string;
  clearLabel: string;
  inputRef: RefObject<TextInput | null>;
  onStepDown: () => void;
  onStepUp: () => void;
  onChangeText: (text: string) => void;
  onBlur: () => void;
  onClear: () => void;
}) {
  const displayValue = inputText ?? (value !== null ? formatBrokerPrice(value, digits) : '');

  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <View style={styles.rowLabelGroup}>
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.25}
          style={[styles.rowLabel, { color: colors.text }]}
        >
          {label}
        </Text>
        {value !== null && !disabled ? (
          <FastPressable
            testID={`modify-position-${kind}-clear`}
            onPress={onClear}
            activateOnPressIn
            latencyLabel={`modifyPosition.${kind}.clear`}
            latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={clearLabel}
            style={styles.clearButton}
          >
            <Ionicons name="close-circle" size={17} color={colors.faint} />
          </FastPressable>
        ) : null}
      </View>

      <View style={styles.stepperCapsule}>
        <FastPressable
          testID={`modify-position-${kind}-step-down`}
          onPress={onStepDown}
          disabled={disabled}
          activateOnPressIn
          hitSlop={6}
          latencyLabel={`modifyPosition.${kind}.stepDown`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          accessibilityState={{ disabled }}
          style={styles.stepperButton}
        >
          <Ionicons name="remove" size={18} color={colors.text} />
        </FastPressable>

        <TextInput
          ref={inputRef}
          testID={`modify-position-${kind}-input`}
          value={displayValue}
          editable={!disabled}
          keyboardType="decimal-pad"
          returnKeyType="done"
          accessibilityLabel={`${label} for position ${positionId}`}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          maxFontSizeMultiplier={1.25}
          style={[
            styles.stepperInput,
            { color: value !== null || displayValue.length > 0 ? valueColor : colors.text },
          ]}
          onChangeText={(text) => {
            const normalized = text.replace(',', '.');
            if (!/^\d*\.?\d*$/.test(normalized)) return;
            onChangeText(normalized);
          }}
          onBlur={onBlur}
        />

        <FastPressable
          testID={`modify-position-${kind}-step-up`}
          onPress={onStepUp}
          disabled={disabled}
          activateOnPressIn
          hitSlop={6}
          latencyLabel={`modifyPosition.${kind}.stepUp`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
          accessibilityState={{ disabled }}
          style={styles.stepperButton}
        >
          <Ionicons name="add" size={18} color={colors.text} />
        </FastPressable>
      </View>
    </View>
  );
});

// Plain top navigation bar: round glass back button, symbol + chevron + full name, and borderless #ticket.
function ModifyTicketHeader({
  symbol,
  positionId,
  topInset,
  colors,
  T,
  isDark,
  onBack,
  onOpenPositionPicker,
  backLabel,
  pickSymbolLabel,
}: {
  symbol: string;
  positionId?: string;
  topInset: number;
  colors: ModifyTicketColors;
  T: ThemeColors;
  isDark: boolean;
  onBack: () => void;
  onOpenPositionPicker?: () => void;
  backLabel: string;
  pickSymbolLabel: string;
}) {
  const displaySymbol = symbol ? symbol.replace(/\//g, '') : '';
  const fullName = symbol ? resolveChartSymbolFullName(symbol) : '';

  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: topInset + 4,
          backgroundColor: colors.header,
          borderBottomColor: colors.hairline,
        },
      ]}
    >
      <FastPressable
        onPress={onBack}
        activateOnPressIn
        latencyLabel="modifyPosition.back"
        latencyBudgetMs={50}
        unstable_pressDelay={0}
        hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        style={styles.backButton}
      >
        <IosGlassSurface
          active
          isDark={isDark}
          radius={BACK_BUTTON_SIZE / 2}
          solidColor={T.glass1 ?? T.glass2}
          solidBorderColor={T.border}
        />
        <Ionicons name="chevron-back" size={24} color={colors.text} />
      </FastPressable>

      <FastPressable
        onPress={onOpenPositionPicker}
        disabled={!onOpenPositionPicker}
        activateOnPressIn
        activateOnTouchStart
        latencyLabel="modifyPosition.positionPicker.open"
        unstable_pressDelay={0}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={pickSymbolLabel}
        testID="modify-position-symbol-picker-button"
        style={styles.headerCenter}
      >
        <View style={styles.headerSymbolLine}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.25}
            style={[styles.headerSymbol, { color: colors.text }]}
          >
            {displaySymbol || pickSymbolLabel}
          </Text>
          {onOpenPositionPicker ? <Ionicons name="chevron-down" size={14} color={colors.sub} /> : null}
        </View>
        {fullName && fullName !== displaySymbol ? (
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.2}
            style={[styles.headerName, { color: colors.sub }]}
          >
            {fullName}
          </Text>
        ) : null}
      </FastPressable>

      <View style={styles.headerRight}>
        {positionId ? (
          <View style={styles.headerTicketPill}>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              style={[styles.headerTicketText, { color: colors.sub }]}
            >
              #{positionId}
            </Text>
          </View>
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>
    </View>
  );
}

// Loading fallback on iOS matching the plain navigation header chrome.
export function ModifyPositionIosLoadingView({
  T,
  isDark,
  t,
  topInset,
  onBack,
}: {
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  topInset: number;
  onBack: () => void;
}) {
  const colors = useMemo(() => resolveModifyTicketColors(T, isDark), [T, isDark]);

  return (
    <View style={[styles.root, { backgroundColor: colors.page }]}>
      <ModifyTicketHeader
        symbol={t('Modify Position')}
        topInset={topInset}
        colors={colors}
        T={T}
        isDark={isDark}
        onBack={onBack}
        backLabel={t('Go back')}
        pickSymbolLabel={t('Modify Position')}
      />
      <View style={styles.loaderWrap}>
        <ActivityIndicator color={colors.accent} />
        <Text style={[styles.loaderText, { color: colors.sub }]}>{t('Loading position...')}</Text>
      </View>
    </View>
  );
}

export type ModifyPositionIosLayoutProps = Readonly<{
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  topInset: number;
  bottomInset: number;
  leftInset: number;
  rightInset: number;
  active: boolean;

  // Position & viewed symbol metadata.
  positionId: string;
  positionSide: 'buy' | 'sell';
  positionVolume: number;
  positionOpenPrice: number;
  viewSymbol: string;
  symbolsMatch: boolean;
  decimals: number;

  // Header actions & order-type switcher (matches OrderTicketIosLayout dropdown).
  onBack: () => void;
  onOpenPositionPicker: () => void;
  onSelectOrderType: (type: ChartOrderType) => void;

  // Stop Loss and Take Profit values & handlers.
  stopLoss: number | null;
  takeProfit: number | null;
  slInputText: string | null;
  tpInputText: string | null;
  slInputRef: RefObject<TextInput | null>;
  tpInputRef: RefObject<TextInput | null>;
  fieldsDisabled: boolean;
  onStepSlDown: () => void;
  onStepSlUp: () => void;
  onStepTpDown: () => void;
  onStepTpUp: () => void;
  onSlChange: (text: string) => void;
  onTpChange: (text: string) => void;
  onSlBlur: () => void;
  onTpBlur: () => void;
  onClearSl: () => void;
  onClearTp: () => void;

  // Live quote inputs (graphReady & tickTimestamp kept optional/backwards-compatible for callers).
  bid: number;
  ask: number;
  tickTimestamp: number | null;
  graphReady?: boolean;

  // Validation, coordinator status, and submit action.
  warningMessage: string | null;
  hasValidationError: boolean;
  hasChanges: boolean;
  canModify: boolean;
  coordinatorSaving: boolean;
  coordinatorReconciling: boolean;
  onModify: () => void;
}>;

/**
 * Minimalist full-bleed plain-screen iOS Modify Position layout (zero card boxes).
 */
export function ModifyPositionIosLayout(props: ModifyPositionIosLayoutProps) {
  const {
    T,
    isDark,
    t,
    topInset,
    bottomInset,
    leftInset,
    rightInset,
    positionId,
    positionSide,
    positionVolume,
    positionOpenPrice,
    viewSymbol,
    symbolsMatch,
    decimals,
  } = props;

  // Retained in props interface for caller backwards-compatibility after graph removal.
  void props.active;
  void props.tickTimestamp;
  void props.graphReady;

  const rawDims = typeof useWindowDimensions === 'function' ? useWindowDimensions() : undefined;
  const measuredWindowWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? Math.max(0, rawDims.width - leftInset - rightInset)
      : 0;
  const effectiveFontScale =
    typeof rawDims?.fontScale === 'number' && Number.isFinite(rawDims.fontScale) && rawDims.fontScale > 0
      ? Math.max(1, rawDims.fontScale)
      : 1;
  const [scrollViewportWidth, setScrollViewportWidth] = useState(0);
  const availableWidth = scrollViewportWidth > 0 ? scrollViewportWidth : measuredWindowWidth;
  const compactPrice = availableWidth > 0 && availableWidth < Math.round(355 * effectiveFontScale);
  const colors = useMemo(() => resolveModifyTicketColors(T, isDark), [T, isDark]);

  type ModifySelectorValue = '__modify_position__' | ChartOrderType;
  const orderTypeOptions = useMemo<IosOption<ModifySelectorValue>[]>(
    () => [
      { value: '__modify_position__', label: t('Modify Position') },
      ...CHART_ORDER_TYPES.map((type) => ({
        value: type,
        label: type,
        color: type.startsWith('Buy') ? colors.buy : type.startsWith('Sell') ? colors.sell : undefined,
        locked: isPendingOrderTypeBackendLocked(type),
      })),
    ],
    [colors.buy, colors.sell, t],
  );

  const notSet = t('not set');
  const isBuy = positionSide === 'buy';
  const sideColor = isBuy ? colors.buy : colors.sell;
  const openPriceText = formatBrokerPrice(positionOpenPrice, decimals);

  const investorReadOnly = useInvestorReadOnlySession();
  const modifyReady = Boolean(
    investorReadOnly || (props.canModify && !props.hasValidationError && props.hasChanges),
  );
  const modifyButtonBg = modifyReady ? sideColor : colors.placeButton;
  const modifyButtonText = props.hasChanges ? `${t('Modify')} #${positionId}` : t('Modify');

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.page,
          paddingLeft: leftInset,
          paddingRight: rightInset,
        },
      ]}
    >
      <ModifyTicketHeader
        symbol={viewSymbol}
        positionId={positionId}
        topInset={topInset}
        colors={colors}
        T={T}
        isDark={isDark}
        onBack={props.onBack}
        onOpenPositionPicker={props.onOpenPositionPicker}
        backLabel={t('Go back')}
        pickSymbolLabel={t('Select Symbol')}
      />

      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(bottomInset, 20) },
        ]}
        onLayout={({ nativeEvent }) => {
          const nextWidth = Math.round(nativeEvent.layout.width);
          if (nextWidth > 0) {
            setScrollViewportWidth((current) => (current === nextWidth ? current : nextWidth));
          }
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        automaticallyAdjustKeyboardInsets
      >
        {/* Plain Full-Bleed Position Overview Strip */}
        {symbolsMatch ? (
          <View
            style={[
              styles.overviewCard,
              { borderBottomColor: colors.hairline },
            ]}
          >
            <View style={styles.overviewIdentity}>
              <Text
                maxFontSizeMultiplier={1.25}
                style={[styles.overviewSideVolume, { color: sideColor }]}
                numberOfLines={1}
              >
                {`${positionSide.toUpperCase()} ${positionVolume.toFixed(2)}`}
              </Text>
              <Text
                maxFontSizeMultiplier={1.25}
                style={[styles.overviewMetaLabel, { color: colors.sub }]}
                numberOfLines={1}
              >
                {t('lots')}
              </Text>
            </View>

            <View style={styles.overviewEntryGroup}>
              <Text maxFontSizeMultiplier={1.2} style={[styles.overviewMetaLabel, { color: colors.sub }]}>
                {t('Entry')}
              </Text>
              <Text maxFontSizeMultiplier={1.25} style={[styles.overviewEntryPrice, { color: colors.text }]}>
                {openPriceText}
              </Text>
            </View>
          </View>
        ) : (
          <View
            style={[
              styles.viewSymbolRow,
              { borderBottomColor: colors.hairline },
            ]}
          >
            <Ionicons name="eye-outline" size={16} color={colors.accent} />
            <Text style={[styles.viewSymbolText, { color: colors.sub }]}>
              {viewSymbol} — {t('live view. No open position on this symbol.')}
            </Text>
          </View>
        )}

        {/* Plain Full-Bleed Order & Protection Rows */}
        <View style={styles.formCard}>
          <IosOptionSelector
            options={orderTypeOptions}
            value="__modify_position__"
            onSelect={(nextValue) => {
              if (nextValue === '__modify_position__') return;
              props.onSelectOrderType(nextValue);
            }}
            textColor={colors.text}
            mutedColor={colors.sub}
            accentColor={colors.accent}
            latencyLabel="modifyPosition.orderType"
            rowStyle={styles.optionSelectorRow}
            testID="modify-position-ios-order-type"
          />

          {symbolsMatch ? (
            <>
              <View style={[styles.hairline, { backgroundColor: colors.hairline }]} />

              {/* Plain locked Volume row */}
              <View style={styles.row}>
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.25}
                  style={[styles.rowLabel, { color: colors.text }]}
                >
                  {t('Volume')}
                </Text>
                <View style={styles.volumeLockedPill}>
                  <Ionicons name="lock-closed" size={12} color={colors.faint} />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.25}
                    style={[styles.volumeLockedText, { color: colors.sub }]}
                  >
                    {positionVolume.toFixed(2)} {t('lots')}
                  </Text>
                </View>
              </View>

              <View style={[styles.hairline, { backgroundColor: colors.hairline }]} />

              <ModifyPriceRow
                kind="sl"
                label={t('Stop Loss')}
                value={props.stopLoss}
                inputText={props.slInputText}
                digits={decimals}
                positionId={positionId}
                disabled={props.fieldsDisabled}
                valueColor={colors.sl}
                colors={colors}
                placeholder={notSet}
                clearLabel={`${t('Stop Loss')} ${t('Clear')}`}
                inputRef={props.slInputRef}
                onStepDown={props.onStepSlDown}
                onStepUp={props.onStepSlUp}
                onChangeText={props.onSlChange}
                onBlur={props.onSlBlur}
                onClear={props.onClearSl}
              />

              <View style={[styles.hairline, { backgroundColor: colors.hairline }]} />

              <ModifyPriceRow
                kind="tp"
                label={t('Take Profit')}
                value={props.takeProfit}
                inputText={props.tpInputText}
                digits={decimals}
                positionId={positionId}
                disabled={props.fieldsDisabled}
                valueColor={colors.tp}
                colors={colors}
                placeholder={notSet}
                clearLabel={`${t('Take Profit')} ${t('Clear')}`}
                inputRef={props.tpInputRef}
                onStepDown={props.onStepTpDown}
                onStepUp={props.onStepTpUp}
                onChangeText={props.onTpChange}
                onBlur={props.onTpBlur}
                onClear={props.onClearTp}
              />
            </>
          ) : null}
        </View>

        <View style={[styles.fullHairline, { backgroundColor: colors.hairline }]} />

        {/* Plain Full-Bleed Live Bid / Ask Band directly below the form */}
        <View
          key={viewSymbol}
          style={styles.quoteDeckCard}
        >
          <View style={styles.quoteSideColumn}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.quoteEyebrow, { color: colors.sub }]}>
              {t('BID')}
            </Text>
            <BigPrice value={props.bid} digits={decimals} colors={colors} compactPrice={compactPrice} />
          </View>

          <View style={[styles.quoteSideColumn, styles.quoteSideRight]}>
            <Text maxFontSizeMultiplier={1.2} style={[styles.quoteEyebrow, { color: colors.sub }]}>
              {t('ASK')}
            </Text>
            <BigPrice value={props.ask} digits={decimals} colors={colors} compactPrice={compactPrice} />
          </View>
        </View>

        {/* Refined Warning Strip */}
        {symbolsMatch && props.warningMessage ? (
          <View
            style={[
              styles.warning,
              { backgroundColor: colors.warningBg, borderColor: colors.warningBorder },
            ]}
            accessibilityRole="alert"
          >
            <Ionicons name="warning-outline" size={18} color={colors.sell} />
            <Text style={[styles.warningText, { color: colors.text }]}>{props.warningMessage}</Text>
          </View>
        ) : null}

        {/* Primary CTA Button */}
        {symbolsMatch ? (
          <View style={styles.actionsWrap}>
            <FastPressable
              testID="modify-position-submit"
              onPress={props.onModify}
              activateOnTouchStart
              activateOnPressIn
              unstable_pressDelay={0}
              latencyLabel="modifyPosition.submit"
              latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
              disabled={!modifyReady}
              accessibilityRole="button"
              accessibilityLabel={t('Modify Position')}
              accessibilityState={{ disabled: !modifyReady }}
              style={[
                styles.actionButton,
                { backgroundColor: modifyButtonBg },
              ]}
            >
              {props.coordinatorSaving ? (
                <View style={styles.actionBusyRow}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.actionText}>{t('Saving…')}</Text>
                </View>
              ) : props.coordinatorReconciling ? (
                <View style={styles.actionBusyRow}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text style={styles.actionText}>{t('Reconciling')}</Text>
                </View>
              ) : (
                <Text
                  style={[
                    styles.actionText,
                    !modifyReady && { color: colors.placeButtonTextDisabled },
                  ]}
                >
                  {modifyButtonText}
                </Text>
              )}
            </FastPressable>

            <Text style={[styles.footerFootnote, { color: colors.faint }]}>
              {t('Prices are snapped only to the broker tick size. Final trading-rule validation is performed by the broker.')}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },

  loaderWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 24,
    paddingBottom: 28,
  },

  loaderText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Seamless navigation header.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    zIndex: 10,
  },

  backButton: {
    width: BACK_BUTTON_SIZE,
    height: BACK_BUTTON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },

  headerCenter: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    paddingHorizontal: 8,
  },

  headerSymbolLine: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
  },

  headerSymbol: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.bold,
    letterSpacing: -0.2,
  },

  headerName: {
    marginTop: 1,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
  },

  headerRight: {
    minWidth: BACK_BUTTON_SIZE,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },

  headerTicketPill: {
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
  },

  headerTicketText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
  },

  headerSpacer: {
    width: BACK_BUTTON_SIZE,
  },

  // Full-bleed plain scrolling canvas.
  scroll: {
    flex: 1,
  },

  scrollContent: {
    paddingHorizontal: 0,
    paddingTop: 0,
    rowGap: 0,
  },

  // Section 1 — Plain Position Overview Strip.
  overviewCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    marginHorizontal: 0,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 0,
    borderWidth: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'transparent',
  },

  overviewIdentity: {
    flexDirection: 'row',
    alignItems: 'baseline',
    columnGap: 5,
    flexShrink: 1,
    minWidth: 0,
  },

  overviewSideVolume: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
    flexShrink: 1,
  },

  overviewEntryGroup: {
    flexDirection: 'row',
    alignItems: 'baseline',
    columnGap: 6,
    flexShrink: 0,
  },

  overviewMetaLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },

  overviewEntryPrice: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  // Section 2 — Plain Full-Bleed Order & Protection Rows.
  formCard: {
    borderRadius: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingVertical: 0,
  },

  optionSelectorRow: {
    paddingHorizontal: 16,
    minHeight: 46,
  },

  hairline: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },

  fullHairline: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 0,
  },

  row: {
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
  },

  rowDisabled: {
    opacity: 0.42,
  },

  rowLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    flexShrink: 1,
    minWidth: 0,
  },

  rowLabel: {
    flexShrink: 1,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
  },

  clearButton: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },

  volumeLockedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    paddingHorizontal: 0,
    paddingVertical: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },

  volumeLockedText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: TABULAR_NUMS,
  },

  // Borderless inline stepper ("-", input, "+") aligned on a clean 180px right column.
  stepperCapsule: {
    width: 180,
    flexShrink: 0,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
  },

  stepperButton: {
    width: 36,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },

  stepperInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    paddingVertical: 4,
    paddingHorizontal: 4,
    textAlign: 'center',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  // Section 3 — Plain Full-Bleed Live Bid / Ask Band.
  quoteDeckCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 12,
    borderRadius: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingTop: 12,
    paddingBottom: 10,
    paddingHorizontal: 16,
  },

  quoteSideColumn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'flex-start',
    justifyContent: 'center',
    rowGap: 2,
  },

  quoteSideRight: {
    alignItems: 'flex-end',
  },

  quoteEyebrow: {
    fontSize: FONT_SIZE.nano,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.9,
    textTransform: 'uppercase',
  },

  bigPrice: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },

  bigPriceLead: {
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: TABULAR_NUMS,
  },

  bigPriceLeadCompact: {
    fontSize: FONT_SIZE.xl,
  },

  bigPriceBig: {
    fontSize: FONT_SIZE.display,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
  },

  bigPriceBigCompact: {
    fontSize: FONT_SIZE.hero,
  },

  bigPriceRaised: {
    alignSelf: 'flex-start',
    marginTop: 2,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
  },

  bigPriceRaisedCompact: {
    fontSize: FONT_SIZE.base,
  },

  viewSymbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: 'transparent',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  viewSymbolText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    lineHeight: 18,
  },

  // Refined tinted warning strip.
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 10,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },

  warningText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    lineHeight: 18,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Elevated primary CTA button & broker disclaimer footnote.
  actionsWrap: {
    paddingHorizontal: 16,
    rowGap: 8,
    marginTop: 4,
  },

  actionButton: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },

  actionBusyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },

  actionText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.1,
  },

  footerFootnote: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 16,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
});
