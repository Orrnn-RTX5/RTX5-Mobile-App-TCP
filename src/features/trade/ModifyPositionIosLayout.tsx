// =============================================================================
// FILE: src/features/trade/ModifyPositionIosLayout.tsx
//
// The iPhone look of the Modify Position (SL/TP) screen. Android keeps its own
// layout in ModifyPositionScreen.tsx.
//
// This file only draws. Every price check, broker tick snap, and coordinator
// submission comes from ModifyPositionScreen.tsx, matching the same visual
// grammar as OrderTicketIosLayout.tsx (the New Order screen):
// - Top bar: circular glass back button, centered symbol + chevron (tappable
//   to pick another position/symbol), and full instrument name underneath.
// - Pure edge-to-edge form band: position summary header row, Stop Loss and
//   Take Profit inline - / value / + rows (editable decimal input + quick clear),
//   and Ticket row.
// - Big MT5-style side-by-side live Bid and Ask prices.
// - Inline validation / stale-quote warning banner when applicable.
// - Full-width edge-to-edge Modify button.
// - Full-bleed native live tick execution graph with Spread / Ask / Bid bar
//   and live Entry / SL / TP level lines.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useMemo, useRef, useState, type RefObject } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { FastPressable } from '../../ui/components/FastPressable';
import { IosGlassSurface } from '../../ui/components/IosGlassSurface';
import { IosOptionSelector, type IosOption } from '../../ui/components/IosOptionSelector';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/useTheme';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { formatBackendPrice } from '../../utils/backendPrice';
import { formatBrokerPrice } from '../../utils/brokerPrice';
import { resolveChartSymbolFullName } from '../chart/chartSymbolMetadata';
import { CHART_ORDER_TYPES, type ChartOrderType } from '../chart/chartTradeOrderUtils';
import { LiveOrderTickExecutionGraph } from './OrderTickExecutionGraph';
import { splitIosTicketPrice } from './OrderTicketIosLayout';
import { isPendingOrderTypeBackendLocked } from './tradeBackendCapabilities';

// Size of the round back button in the top bar (matches OrderTicketIosLayout).
const BACK_BUTTON_SIZE = 44;

// Same lot-size step layout as OrderTicketIosLayout so the form band is identical.
const VOLUME_STEPS_DOWN = [-0.5, -0.1] as const;
const VOLUME_STEPS_UP = [0.1, 0.5] as const;

// Minimum height of the live tick graph when scrolling on compact devices.
const DEFAULT_MODIFY_GRAPH_HEIGHT = 240;

type ModifyTicketColors = Readonly<{
  page: string;
  form: string;
  line: string;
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
  placeButton: string;
}>;

function resolveModifyTicketColors(T: ThemeColors, isDark: boolean): ModifyTicketColors {
  return {
    page: T.bg,
    form: isDark ? '#000000' : T.glass2,
    line: T.border,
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
    placeButton: isDark ? '#3A3A3C' : '#9CA3AF',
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

// One big live MT5-style price (Bid on the left, Ask on the right).
const BigPrice = memo(function BigPrice({
  value,
  digits,
  colors,
}: {
  value: number;
  digits: number;
  colors: ModifyTicketColors;
}) {
  const color = useTickColor(value, colors);
  const parts = splitIosTicketPrice(value > 0 ? formatBackendPrice(value, '--', digits) : '--');

  return (
    <View style={styles.bigPrice}>
      <Text style={[styles.bigPriceLead, { color }]}>{parts.lead}</Text>
      {parts.big ? <Text style={[styles.bigPriceBig, { color }]}>{parts.big}</Text> : null}
      {parts.raised ? <Text style={[styles.bigPriceRaised, { color }]}>{parts.raised}</Text> : null}
    </View>
  );
});

// Inline Stop Loss / Take Profit row matching OrderTicketIosLayout's PriceRow.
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
        <Text numberOfLines={1} style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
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
            <Ionicons name="close-circle" size={16} color={colors.faint} />
          </FastPressable>
        ) : null}
      </View>

      <View style={styles.stepper}>
        <FastPressable
          testID={`modify-position-${kind}-step-down`}
          onPress={onStepDown}
          disabled={disabled}
          activateOnPressIn
          hitSlop={8}
          latencyLabel={`modifyPosition.${kind}.stepDown`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          accessibilityState={{ disabled }}
          style={styles.stepperButton}
        >
          <Ionicons name="remove" size={24} color={colors.accent} />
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
          style={[
            styles.stepperInput,
            { color: valueColor },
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
          hitSlop={8}
          latencyLabel={`modifyPosition.${kind}.stepUp`}
          latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
          accessibilityRole="button"
          accessibilityLabel={`Increase ${label}`}
          accessibilityState={{ disabled }}
          style={[styles.stepperButton, styles.stepperButtonEnd]}
        >
          <Ionicons name="add" size={24} color={colors.accent} />
        </FastPressable>
      </View>
    </View>
  );
});

// Top header bar matching OrderTicketIosLayout: round glass back button, symbol + chevron, full name.
function ModifyTicketHeader({
  symbol,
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
    <View style={[styles.header, { paddingTop: topInset + 6, borderBottomColor: colors.line }]}>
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
          solidColor={T.glass1}
          solidBorderColor={T.border}
        />
        <Ionicons name="chevron-back" size={26} color={colors.text} />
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
          <Text numberOfLines={1} style={[styles.headerSymbol, { color: colors.text }]}>
            {displaySymbol || pickSymbolLabel}
          </Text>
          {onOpenPositionPicker ? <Ionicons name="chevron-down" size={15} color={colors.text} /> : null}
        </View>
        {fullName && fullName !== displaySymbol ? (
          <Text numberOfLines={1} style={[styles.headerName, { color: colors.sub }]}>{fullName}</Text>
        ) : null}
      </FastPressable>

      <View style={styles.headerSpacer} />
    </View>
  );
}

// Loading fallback on iOS matching the New Order header chrome.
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
        symbol={t('Modify position')}
        topInset={topInset}
        colors={colors}
        T={T}
        isDark={isDark}
        onBack={onBack}
        backLabel={t('Go back')}
        pickSymbolLabel={t('Modify position')}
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

  // Live quote & graph inputs.
  bid: number;
  ask: number;
  tickTimestamp: number | null;
  graphReady: boolean;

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
 * The iOS Modify Position screen, matching OrderTicketIosLayout (New Order).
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
    active,
    positionId,
    positionSide,
    positionVolume,
    positionOpenPrice,
    viewSymbol,
    symbolsMatch,
    decimals,
  } = props;

  const colors = useMemo(() => resolveModifyTicketColors(T, isDark), [T, isDark]);
  type ModifySelectorValue = '__modify_position__' | ChartOrderType;
  const orderTypeOptions = useMemo<IosOption<ModifySelectorValue>[]>(
    () => [
      { value: '__modify_position__', label: t('Modify position') },
      ...CHART_ORDER_TYPES.map((type) => ({
        value: type,
        label: type,
        color: type.startsWith('Buy') ? colors.buy : type.startsWith('Sell') ? colors.sell : undefined,
        locked: isPendingOrderTypeBackendLocked(type),
      })),
    ],
    [colors.buy, colors.sell, t],
  );
  const [scrollViewportHeight, setScrollViewportHeight] = useState(0);
  const [graphSectionTopY, setGraphSectionTopY] = useState(0);
  const [graphHeaderHeight, setGraphHeaderHeight] = useState(30);

  const resolvedGraphHeight = useMemo(() => {
    if (scrollViewportHeight > 0 && graphSectionTopY > 0) {
      const availableSvgHeight = Math.floor(
        scrollViewportHeight - graphSectionTopY - graphHeaderHeight - 2,
      );
      if (availableSvgHeight > DEFAULT_MODIFY_GRAPH_HEIGHT) {
        return availableSvgHeight;
      }
    }
    return DEFAULT_MODIFY_GRAPH_HEIGHT;
  }, [scrollViewportHeight, graphSectionTopY, graphHeaderHeight]);

  const notSet = t('not set');
  const sideColor = positionSide === 'buy' ? colors.buy : colors.sell;
  const openPriceText = formatBrokerPrice(positionOpenPrice, decimals);
  const graphSurface = isDark ? T.bg : T.chart.background;
  const graphDivider = T.borderSubtle;
  const bidTraceColor = isDark ? T.up : T.trading.buy.primary;
  const askTraceColor = isDark ? T.down : T.trading.sell.primary;
  const hasLiveQuote =
    Number.isFinite(props.bid) &&
    Number.isFinite(props.ask) &&
    props.bid > 0 &&
    props.ask >= props.bid;
  const spreadPoints = hasLiveQuote
    ? Math.max(0, Math.round((props.ask - props.bid) * Math.pow(10, Math.max(0, decimals))))
    : null;

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: colors.page,
          paddingBottom: bottomInset,
          paddingLeft: leftInset,
          paddingRight: rightInset,
        },
      ]}
    >
      <ModifyTicketHeader
        symbol={viewSymbol}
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
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        onLayout={({ nativeEvent }) => {
          const nextHeight = Math.round(nativeEvent.layout.height);
          if (nextHeight > 0) {
            setScrollViewportHeight((current) => (current === nextHeight ? current : nextHeight));
          }
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        automaticallyAdjustKeyboardInsets
      >
        {/* Edge-to-edge form band matching OrderTicketIosLayout 1:1 */}
        <View style={[styles.form, { backgroundColor: colors.form }]}>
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
            testID="modify-position-ios-order-type"
          />
          <View style={[styles.hairline, { backgroundColor: colors.line }]} />

          {symbolsMatch ? (
            <>
              {/* Volume row mirrors New Order screen (fixed to this open position's lot size). */}
              <View style={styles.volumeRow}>
                {VOLUME_STEPS_DOWN.map((step) => (
                  <View key={step} style={styles.volumeStep}>
                    <Text style={[styles.volumeStepText, styles.volumeStepLocked, { color: colors.accent }]}>
                      {step}
                    </Text>
                  </View>
                ))}
                <Text style={[styles.volumeValue, { color: colors.text }]}>
                  {positionVolume.toFixed(2)}
                </Text>
                {VOLUME_STEPS_UP.map((step) => (
                  <View key={step} style={styles.volumeStep}>
                    <Text style={[styles.volumeStepText, styles.volumeStepLocked, { color: colors.accent }]}>
                      +{step}
                    </Text>
                  </View>
                ))}
              </View>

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

              <View style={styles.row}>
                <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Position')}</Text>
                <View style={styles.positionSummaryInline}>
                  <Text style={[styles.positionSideText, { color: sideColor }]}>
                    {positionSide.toUpperCase()}
                  </Text>
                  <Text numberOfLines={1} style={[styles.positionMetaText, { color: colors.sub }]}>
                    {t('at')} {openPriceText} · #{positionId}
                  </Text>
                </View>
              </View>
            </>
          ) : (
            <View style={styles.viewSymbolRow}>
              <Ionicons name="eye-outline" size={16} color={colors.accent} />
              <Text style={[styles.viewSymbolText, { color: colors.sub }]}>
                {viewSymbol} — {t('live view. No open position on this symbol.')}
              </Text>
            </View>
          )}
        </View>

        {/* Big live Bid (left) and Ask (right) prices matching OrderTicketIosLayout */}
        <View key={viewSymbol} style={styles.prices}>
          <BigPrice value={props.bid} digits={decimals} colors={colors} />
          <BigPrice value={props.ask} digits={decimals} colors={colors} />
        </View>

        {/* Inline validation / stale-quote / coordinator warning banner */}
        {symbolsMatch && props.warningMessage ? (
          <View style={[styles.warning, { borderColor: colors.sell }]} accessibilityRole="alert">
            <Ionicons name="warning-outline" size={18} color={colors.sell} />
            <Text style={[styles.warningText, { color: colors.sub }]}>{props.warningMessage}</Text>
          </View>
        ) : null}

        {/* Full-width edge-to-edge Modify button matching OrderTicketIosLayout */}
        {symbolsMatch ? (() => {
          const modifyReady = props.canModify && !props.hasValidationError && props.hasChanges;
          const modifyButtonBg = modifyReady
            ? (positionSide === 'buy' ? colors.buy : colors.sell)
            : colors.placeButton;
          return (
            <View style={styles.actions}>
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
                accessibilityLabel={t('Modify position')}
                accessibilityState={{ disabled: !modifyReady }}
                style={[
                  styles.actionButton,
                  { backgroundColor: modifyButtonBg },
                  !modifyReady && styles.actionButtonDisabled,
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
                  <Text style={styles.actionText}>{t('Modify')}</Text>
                )}
              </FastPressable>
            </View>
          );
        })() : null}

        {/* Full-bleed native live tick execution section matched to the New Order screen */}
        {props.graphReady ? (
          <View
            onLayout={({ nativeEvent }) => {
              const nextY = Math.round(nativeEvent.layout.y);
              if (nextY > 0) {
                setGraphSectionTopY((current) => (current === nextY ? current : nextY));
              }
            }}
            style={[
              styles.graphSection,
              {
                backgroundColor: graphSurface,
                borderTopColor: graphDivider,
              },
            ]}
          >
            <View
              onLayout={({ nativeEvent }) => {
                const nextHeaderHeight = Math.round(nativeEvent.layout.height);
                if (nextHeaderHeight > 0) {
                  setGraphHeaderHeight((current) => (current === nextHeaderHeight ? current : nextHeaderHeight));
                }
              }}
              style={[styles.graphTelemetryBar, { borderBottomColor: graphDivider }]}
            >
              <View style={styles.graphTelemetryLeft}>
                <View style={styles.graphSpreadInline}>
                  <Text style={[styles.graphSpreadLabel, { color: colors.faint }]}>{t('Spread')}</Text>
                  <Text style={[styles.graphSpreadValue, { color: colors.text }]}>
                    {spreadPoints !== null ? `${spreadPoints} ${t('pts')}` : '--'}
                  </Text>
                </View>
              </View>

              <View style={styles.graphTelemetryRight}>
                <View style={styles.graphLegendItem}>
                  <View style={[styles.graphLegendSwatch, { backgroundColor: askTraceColor }]} />
                  <Text style={[styles.graphLegendText, { color: colors.sub }]}>{t('Ask')}</Text>
                </View>
                <View style={styles.graphLegendItem}>
                  <View style={[styles.graphLegendSwatch, { backgroundColor: bidTraceColor }]} />
                  <Text style={[styles.graphLegendText, { color: colors.sub }]}>{t('Bid')}</Text>
                </View>
              </View>
            </View>

            <LiveOrderTickExecutionGraph
              symbol={viewSymbol}
              bid={props.bid}
              ask={props.ask}
              timestamp={props.tickTimestamp}
              enabled={active}
              priceDecimals={decimals}
              bidColor={bidTraceColor}
              askColor={askTraceColor}
              stopLoss={symbolsMatch && props.stopLoss !== null && props.stopLoss > 0 ? props.stopLoss : null}
              takeProfit={symbolsMatch && props.takeProfit !== null && props.takeProfit > 0 ? props.takeProfit : null}
              entryPrice={symbolsMatch && positionOpenPrice > 0 ? positionOpenPrice : null}
              height={resolvedGraphHeight}
              isDark={isDark}
              backgroundColor={graphSurface}
              borderRadius={0}
            />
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

  // Top bar (identical to OrderTicketIosLayout).
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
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
    letterSpacing: 0.2,
  },

  headerName: {
    marginTop: 1,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
  },

  headerSpacer: {
    width: BACK_BUTTON_SIZE,
  },

  // Scrolling body.
  scroll: {
    flex: 1,
  },

  scrollContent: {
    flexGrow: 1,
    paddingBottom: 0,
  },

  // Edge-to-edge form band matching OrderTicketIosLayout.
  form: {
    paddingBottom: 6,
  },

  volumeRow: {
    minHeight: 48,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  volumeStep: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },

  volumeStepText: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  volumeStepLocked: {
    opacity: 0.32,
  },

  volumeValue: {
    flex: 1.2,
    minWidth: 0,
    textAlign: 'center',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },

  positionSummaryInline: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 5,
    flexShrink: 1,
  },

  positionSideText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.3,
  },

  positionMetaText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },

  hairline: {
    height: StyleSheet.hairlineWidth,
  },

  row: {
    minHeight: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },

  rowDisabled: {
    opacity: 0.4,
  },

  rowLabelGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 6,
    flexShrink: 1,
  },

  rowLabel: {
    flexShrink: 1,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
  },

  clearButton: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },

  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },

  // "-", value, "+" on the right half of SL / TP rows (identical to OrderTicketIosLayout).
  stepper: {
    width: '54%',
    flexDirection: 'row',
    alignItems: 'center',
  },

  stepperButton: {
    width: 40,
    height: 40,
    alignItems: 'flex-start',
    justifyContent: 'center',
  },

  stepperButtonEnd: {
    alignItems: 'flex-end',
  },

  stepperInput: {
    flex: 1,
    minWidth: 0,
    height: 40,
    paddingVertical: 0,
    paddingHorizontal: 2,
    textAlign: 'center',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },

  viewSymbolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },

  viewSymbolText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    lineHeight: 18,
  },

  // Big live MT5 prices (identical to OrderTicketIosLayout).
  prices: {
    flexDirection: 'row',
    paddingTop: 16,
    paddingBottom: 12,
  },

  bigPrice: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
  },

  bigPriceLead: {
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceBig: {
    fontSize: FONT_SIZE.displayLg,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceRaised: {
    alignSelf: 'flex-start',
    marginTop: 2,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

  // Inline warning banner matching OrderTicketIosLayout.
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 10,
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },

  warningText: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    lineHeight: 17,
  },

  // Full-width edge-to-edge Modify button matching OrderTicketIosLayout.
  actions: {
    flexDirection: 'row',
    direction: 'ltr',
  },

  actionButton: {
    flex: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },

  actionButtonDisabled: {
    opacity: 0.5,
  },

  actionBusyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 8,
  },

  actionText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
  },

  // Full-bleed tick execution section (identical to OrderTicketIosLayout).
  graphSection: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  graphTelemetryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    columnGap: 10,
  },

  graphTelemetryLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    flexShrink: 1,
  },

  graphSpreadInline: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
  },

  graphTelemetryRight: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 12,
    flexShrink: 0,
  },

  graphLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 5,
  },

  graphLegendSwatch: {
    width: 10,
    height: 2,
    borderRadius: 1,
  },

  graphLegendText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.35,
    textTransform: 'uppercase',
  },

  graphSpreadLabel: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  graphSpreadValue: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },
});
