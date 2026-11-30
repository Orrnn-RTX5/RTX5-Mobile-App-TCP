// =============================================================================
// FILE: src/features/trade/OrderTicketIosLayout.tsx
//
// The iPhone look of the New Order screen. Android does not use this file.
//
// This file only draws. Every number and every action comes from OrderTicketScreen.tsx, which
// keeps all the trading logic (checks, sending the order, receipts) for both platforms.
//
// What the user sees on iOS, from top to bottom:
// - Top bar: a round back button, the symbol with a small arrow (tap to pick another symbol) and
//   the symbol's full name under it.
// - The order type row ("Market Execution"). Tapping it opens the list of order types (Buy Limit,
//   Sell Limit, Buy Stop, ...) with a tick on the chosen one.
// - The volume row: -0.5, -0.1, the lot size (it can also be typed), +0.1, +0.5.
// - For a pending order: the Price row (and the Stop Limit Price row for stop-limit orders).
// - Stop Loss and Take Profit rows, each with - and + and a value that can be typed. "not set"
//   means there is none.
// - Fill Policy (market order) or Expiration (pending order; tap to choose).
// - The big live sell and buy prices. Blue after the price went up, red after it went down.
// - Market order: "Sell by Market" and "Buy by Market". Pending order: one "Place" button.
// - The live price graph.
//
// Parts: small helpers, the rows, the screen layout, and the still preview shown for a moment
// while the real screen loads.
// =============================================================================

import { Ionicons } from '@expo/vector-icons';
import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../config/pendingOrderAvailability';
import type { PendingTimeInForce } from '../../domain/pendingOrders';
import { TRADE_SIDE, type TradeSide } from '../../domain/tradeSide';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosGlassSurface } from '../../ui/components/IosGlassSurface';
import { IosOptionSelector, type IosOption } from '../../ui/components/IosOptionSelector';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import type { ThemeColors } from '../../ui/theme/useTheme';
import { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS } from '../../utils/actionLatency';
import { formatBackendPrice } from '../../utils/backendPrice';
import type { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { resolveChartSymbolFullName } from '../chart/chartSymbolMetadata';
import {
  CHART_ORDER_TYPES,
  isPendingChartOrderType,
  isStopLimitChartOrderType,
  type ChartOrderType,
} from '../chart/chartTradeOrderUtils';
import { LiveOrderTickExecutionGraph } from './OrderTickExecutionGraph';
import type { OrderTicketReceiptAnchor } from './orderTicketReceiptAnchor';
import { PendingExpirationPicker } from './PendingOrderFields';
import { getActiveSltpUnavailableMessage, isPendingOrderTypeBackendLocked } from './tradeBackendCapabilities';

// Size of the round back button in the top bar.
const BACK_BUTTON_SIZE = 44;

// The lot-size steps of the volume row, left and right of the value.
const VOLUME_STEPS_DOWN = [-0.5, -0.1] as const;
const VOLUME_STEPS_UP = [0.1, 0.5] as const;

// The colors this screen uses, picked once from the theme.
type TicketColors = Readonly<{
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
  placeButton: string;
}>;

function resolveTicketColors(T: ThemeColors, isDark: boolean): TicketColors {
  return {
    // The app background, and the darker band the form rows sit on.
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
    placeButton: isDark ? '#3A3A3C' : '#9CA3AF',
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

// The three parts of a big price: "0.95" + "04" (big) + "9" (small, raised).
type BigPriceParts = Readonly<{ lead: string; big: string; raised: string }>;

/**
 * Cuts a price text the way MT5 shows it. With 3 or 5 decimals the last digit is the small raised
 * one and the two digits before it are big. With 2 or 4 decimals the last two digits are big.
 * A text without decimals (or a placeholder such as "--") is left whole.
 */
export function splitIosTicketPrice(text: string): BigPriceParts {
  const dot = text.lastIndexOf('.');
  if (dot < 0 || !/\d/.test(text)) return { lead: text, big: '', raised: '' };

  const decimals = text.length - dot - 1;
  const hasRaisedDigit = decimals === 3 || decimals === 5;
  const raised = hasRaisedDigit ? text.slice(-1) : '';
  const body = hasRaisedDigit ? text.slice(0, -1) : text;
  const bigCount = Math.min(2, decimals - (hasRaisedDigit ? 1 : 0));
  if (bigCount <= 0) return { lead: body, big: '', raised };

  return { lead: body.slice(0, -bigCount), big: body.slice(-bigCount), raised };
}

// Remembers which way a price last moved and gives the matching color: blue after a rise, red
// after a fall, the normal text color before the first move.
function useTickColor(value: number, colors: TicketColors): string {
  const previous = useRef(value);
  const direction = useRef<'up' | 'down' | null>(null);

  if (value > 0 && previous.current > 0 && value !== previous.current) {
    direction.current = value > previous.current ? 'up' : 'down';
  }
  if (value > 0) previous.current = value;

  return direction.current === 'up' ? colors.up : direction.current === 'down' ? colors.down : colors.text;
}

// The text of the Expiration row: GTC, Today, or the chosen date and time.
function expirationLabel(mode: PendingTimeInForce, expirySeconds: number | null): string {
  if (mode === 'GTC') return 'GTC';
  if (mode === 'DAY') return 'Today';
  if (!expirySeconds || expirySeconds <= 0) return 'Specified';
  return new Date(expirySeconds * 1000).toLocaleString();
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

// One big live price (sell on the left, buy on the right).
const BigPrice = memo(function BigPrice({ value, digits, colors }: { value: number; digits: number; colors: TicketColors }) {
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

// A price row: name on the left, then "-", the value and "+". The value can also be typed.
const PriceRow = memo(function PriceRow({
  label,
  value,
  digits,
  disabled,
  colors,
  placeholder,
  onStep,
  onChange,
  onRound,
}: {
  label: string;
  value: number;
  digits: number;
  disabled: boolean;
  colors: TicketColors;
  placeholder: string;

  // "-" and "+" taps.
  onStep: (direction: -1 | 1) => void;

  // A typed price (0 when the field was emptied).
  onChange: (value: number) => void;

  // Snaps a typed price to the symbol's price step when the user leaves the field.
  onRound: (value: number) => number;
}) {
  const format = (price: number) => (price > 0 ? formatBackendPrice(price, '', digits) : '');

  // The text in the field. While the user types it is left alone; otherwise it follows the value
  // (for example after a "+" tap).
  const [draft, setDraft] = useState(() => format(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(format(value));
    // `format` only depends on `digits`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, value]);

  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <Text numberOfLines={1} style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>

      <View style={styles.stepper}>
        <FastPressable
          onPress={() => onStep(-1)}
          disabled={disabled}
          hitSlop={8}
          latencyLabel={`orderTicket.ios.${label}.decrement`}
          accessibilityRole="button"
          accessibilityLabel={`Decrease ${label}`}
          accessibilityState={{ disabled }}
          style={styles.stepperButton}
        >
          <Ionicons name="remove" size={24} color={colors.accent} />
        </FastPressable>

        <TextInput
          value={draft}
          editable={!disabled}
          keyboardType="decimal-pad"
          returnKeyType="done"
          accessibilityLabel={label}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          style={[styles.stepperInput, { color: colors.text }]}
          onFocus={() => {
            focused.current = true;
          }}
          onChangeText={(text) => {
            const normalized = text.replace(',', '.');
            if (!/^\d*\.?\d*$/.test(normalized)) return;
            setDraft(normalized);
            onChange(Number(normalized));
          }}
          onBlur={() => {
            focused.current = false;
            const rounded = value > 0 ? onRound(value) : 0;
            if (rounded > 0 && rounded !== value) onChange(rounded);
            setDraft(format(rounded > 0 ? rounded : value));
          }}
        />

        <FastPressable
          onPress={() => onStep(1)}
          disabled={disabled}
          hitSlop={8}
          latencyLabel={`orderTicket.ios.${label}.increment`}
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

// The top bar: round back button, symbol with arrow, full name.
function TicketHeader({
  symbol,
  topInset,
  colors,
  T,
  isDark,
  glassActive,
  onBack,
  onOpenSymbolPicker,
  backLatencyLabel,
  backLabel,
  pickSymbolLabel,
}: {
  symbol: string;
  topInset: number;
  colors: TicketColors;
  T: ThemeColors;
  isDark: boolean;
  glassActive: boolean;
  onBack: () => void;
  onOpenSymbolPicker?: () => void;
  backLatencyLabel: string;
  backLabel: string;
  pickSymbolLabel: string;
}) {
  const displaySymbol = symbol.replace(/\//g, '');
  const fullName = resolveChartSymbolFullName(symbol);

  return (
    <View style={[styles.header, { paddingTop: topInset + 6, borderBottomColor: colors.line }]}>
      <FastPressable
        onPress={onBack}
        activateOnPressIn
        latencyLabel={backLatencyLabel}
        latencyBudgetMs={50}
        unstable_pressDelay={0}
        hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        style={styles.backButton}
      >
        <IosGlassSurface
          active={glassActive}
          isDark={isDark}
          radius={BACK_BUTTON_SIZE / 2}
          solidColor={T.glass1}
          solidBorderColor={T.border}
        />
        <Ionicons name="chevron-back" size={26} color={colors.text} />
      </FastPressable>

      <FastPressable
        onPress={onOpenSymbolPicker}
        disabled={!onOpenSymbolPicker}
        activateOnPressIn
        latencyLabel="orderTicket.symbol.open"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={pickSymbolLabel}
        testID="order-ticket-symbol-picker-button"
        style={styles.headerCenter}
      >
        <View style={styles.headerSymbolLine}>
          <Text numberOfLines={1} style={[styles.headerSymbol, { color: colors.text }]}>{displaySymbol}</Text>
          <Ionicons name="chevron-down" size={15} color={colors.text} />
        </View>
        {fullName && fullName !== displaySymbol ? (
          <Text numberOfLines={1} style={[styles.headerName, { color: colors.sub }]}>{fullName}</Text>
        ) : null}
      </FastPressable>

      {/* Same width as the back button, so the symbol stays in the middle. */}
      <View style={styles.headerSpacer} />
    </View>
  );
}

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

export type OrderTicketIosLayoutProps = Readonly<{
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  topInset: number;

  // Top bar.
  symbol: string;
  onBack: () => void;
  onOpenSymbolPicker: () => void;

  // Order type.
  orderType: ChartOrderType;
  onSelectOrderType: (type: ChartOrderType) => void;

  // Volume (lot size).
  volumeInput: string;
  volumePlaceholder: string;
  onVolumeInputChange: (text: string) => void;
  onVolumeInputCommit: () => void;
  onVolumeDelta: (delta: number) => void;

  // Stop Loss and Take Profit. A price of 0 means "not set".
  protectionLocked: boolean;
  slPrice: number;
  tpPrice: number;
  onStepProtection: (target: 'sl' | 'tp', direction: -1 | 1) => void;
  onSlChange: (value: number) => void;
  onTpChange: (value: number) => void;

  // Pending order fields.
  pendingPrice: number;
  pendingStopLimitPrice: number;
  onPendingPriceChange: (value: number) => void;
  onPendingStopLimitPriceChange: (value: number) => void;
  priceStep: number;
  roundPrice: (value: number) => number;
  timeInForce: PendingTimeInForce;
  expirySeconds: number | null;
  onExpiration: (mode: PendingTimeInForce, expirySeconds: number | null) => void;
  pendingFieldsDisabled: boolean;
  pendingPlacementLocked: boolean;
  pendingSubmitDisabled: boolean;
  pendingBusy: boolean;
  onPlacePending: () => void;

  // Live prices and the market buttons.
  fillPolicyLabel: string;
  bid: number;
  ask: number;
  priceDecimals: number;
  tickTimestamp: number | null;
  tradeUnavailable: boolean;
  isSideDisabled: (side: TradeSide) => boolean;
  isSideBusy: (side: TradeSide) => boolean;
  onPlaceMarket: (side: TradeSide) => void;
  quoteUnavailableMessage: string;

  // The live price graph under the buttons.
  graphReady: boolean;
  graphHeight: number;

  // Tells the receipt popups where the buttons are, and pauses live redraws while scrolling.
  receiptAnchor: OrderTicketReceiptAnchor;
  scrollPauseHandlers: ReturnType<typeof useIosScrollPauseHandlers>;
}>;

/**
 * The iOS New Order screen. See the top of this file for what it shows.
 */
export function OrderTicketIosLayout(props: OrderTicketIosLayoutProps) {
  const {
    T, isDark, t, symbol, orderType, receiptAnchor, scrollPauseHandlers,
    protectionLocked, priceDecimals, priceStep, roundPrice,
  } = props;

  const colors = useMemo(() => resolveTicketColors(T, isDark), [T, isDark]);
  const isPending = isPendingChartOrderType(orderType);
  const isStopLimit = isStopLimitChartOrderType(orderType);

  // The order types for the list: buy orders in blue, sell orders in red. A type the broker
  // connection does not support yet is shown locked.
  const orderTypeOptions = useMemo<IosOption<ChartOrderType>[]>(
    () => CHART_ORDER_TYPES.map((type) => ({
      value: type,
      label: type,
      color: type.startsWith('Buy') ? colors.buy : type.startsWith('Sell') ? colors.sell : undefined,
      locked: isPendingOrderTypeBackendLocked(type),
    })),
    [colors.buy, colors.sell],
  );

  // True while the calendar of the Expiration row is open.
  const [expirationOpen, setExpirationOpen] = useState(false);
  useEffect(() => {
    if (!isPending) setExpirationOpen(false);
  }, [isPending]);

  // Measure ScrollView height and graph card position so the Live Tick panel fills the remaining
  // viewport cleanly down to the bottom safe area without leaving empty dead space below it.
  const [scrollViewportHeight, setScrollViewportHeight] = useState(0);
  const [graphCardTopY, setGraphCardTopY] = useState(0);
  const [graphHeaderHeight, setGraphHeaderHeight] = useState(33);
  const resolvedGraphHeight = useMemo(() => {
    if (scrollViewportHeight > 0 && graphCardTopY > 0) {
      const availableSvgHeight = Math.floor(
        scrollViewportHeight - graphCardTopY - graphHeaderHeight - 12,
      );
      if (availableSvgHeight > props.graphHeight) {
        return availableSvgHeight;
      }
    }
    return props.graphHeight;
  }, [scrollViewportHeight, graphCardTopY, graphHeaderHeight, props.graphHeight]);

  // "-" and "+" on the pending price rows move the price by one price step.
  const stepPrice = (current: number, direction: -1 | 1, apply: (value: number) => void) => {
    const base = current > 0 ? current : props.pendingPrice;
    if (!(base > 0) || !(priceStep > 0)) return;
    apply(roundPrice(Math.max(priceStep, base + direction * priceStep)));
  };

  const notSet = t('not set');
  const sellDisabled = props.isSideDisabled(TRADE_SIDE.sell);
  const buyDisabled = props.isSideDisabled(TRADE_SIDE.buy);

  return (
    <>
      <TicketHeader
        symbol={symbol}
        topInset={props.topInset}
        colors={colors}
        T={T}
        isDark={isDark}
        glassActive
        onBack={props.onBack}
        onOpenSymbolPicker={props.onOpenSymbolPicker}
        backLatencyLabel="orderTicket.back"
        backLabel={t('Back')}
        pickSymbolLabel={t('Select Symbol')}
      />

      {/* Everything under the top bar scrolls, so the screen stays usable on small phones and
          while the keyboard is open. */}
      <ScrollView
        canCancelContentTouches
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        onLayout={({ nativeEvent }) => {
          receiptAnchor.update({
            viewportTop: nativeEvent.layout.y, viewportHeight: nativeEvent.layout.height,
          });
          const nextHeight = Math.round(nativeEvent.layout.height);
          if (nextHeight > 0) {
            setScrollViewportHeight((current) => (current === nextHeight ? current : nextHeight));
          }
        }}
        onScroll={({ nativeEvent }) => receiptAnchor.update({ scrollOffset: nativeEvent.contentOffset.y })}
        onScrollBeginDrag={(event) => {
          scrollPauseHandlers.onScrollBeginDrag?.(event);
          receiptAnchor.update({ scrollOffset: event.nativeEvent.contentOffset.y });
        }}
        onScrollEndDrag={(event) => {
          scrollPauseHandlers.onScrollEndDrag?.(event);
          receiptAnchor.update({ scrollOffset: event.nativeEvent.contentOffset.y });
        }}
        onMomentumScrollBegin={scrollPauseHandlers.onMomentumScrollBegin}
        onMomentumScrollEnd={(event) => {
          scrollPauseHandlers.onMomentumScrollEnd?.(event);
          receiptAnchor.update({ scrollOffset: event.nativeEvent.contentOffset.y });
        }}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        automaticallyAdjustKeyboardInsets
      >
        {/* The form band. */}
        <View style={[styles.form, { backgroundColor: colors.form }]}>
          {/* Order type: one row that opens into the list of types. */}
          <IosOptionSelector
            options={orderTypeOptions}
            value={orderType}
            onSelect={props.onSelectOrderType}
            textColor={colors.text}
            mutedColor={colors.sub}
            accentColor={colors.accent}
            latencyLabel="orderTicket.orderType"
            testID="order-ticket-ios-order-type"
          />
          <View style={[styles.hairline, { backgroundColor: colors.line }]} />

          {/* Volume: quick steps on both sides of the lot size, which can also be typed. */}
          <View style={styles.volumeRow}>
            {VOLUME_STEPS_DOWN.map((step) => (
              <FastPressable
                key={step}
                onPress={() => props.onVolumeDelta(step)}
                hitSlop={6}
                latencyLabel={`orderTicket.volume.step.${step}`}
                accessibilityRole="button"
                accessibilityLabel={`${t('Volume')} ${step}`}
                style={styles.volumeStep}
              >
                <Text style={[styles.volumeStepText, { color: colors.accent }]}>{step}</Text>
              </FastPressable>
            ))}

            <TextInput
              style={[styles.volumeInput, { color: colors.text }]}
              accessibilityLabel={t('Volume')}
              value={props.volumeInput}
              onChangeText={props.onVolumeInputChange}
              onBlur={props.onVolumeInputCommit}
              onSubmitEditing={props.onVolumeInputCommit}
              keyboardType="decimal-pad"
              returnKeyType="done"
              placeholder={props.volumePlaceholder}
              placeholderTextColor={colors.faint}
            />

            {VOLUME_STEPS_UP.map((step) => (
              <FastPressable
                key={step}
                onPress={() => props.onVolumeDelta(step)}
                hitSlop={6}
                latencyLabel={`orderTicket.volume.step.+${step}`}
                accessibilityRole="button"
                accessibilityLabel={`${t('Volume')} +${step}`}
                style={styles.volumeStep}
              >
                <Text style={[styles.volumeStepText, { color: colors.accent }]}>+{step}</Text>
              </FastPressable>
            ))}
          </View>

          {/* Pending order: the price the order waits for. */}
          {isPending ? (
            <PriceRow
              label={t('Price')}
              value={props.pendingPrice}
              digits={priceDecimals}
              disabled={props.pendingFieldsDisabled}
              colors={colors}
              placeholder={notSet}
              onStep={(direction) => stepPrice(props.pendingPrice, direction, props.onPendingPriceChange)}
              onChange={props.onPendingPriceChange}
              onRound={roundPrice}
            />
          ) : null}

          {isStopLimit ? (
            <PriceRow
              label={t('Stop Limit Price')}
              value={props.pendingStopLimitPrice}
              digits={priceDecimals}
              disabled={props.pendingFieldsDisabled}
              colors={colors}
              placeholder={notSet}
              onStep={(direction) => stepPrice(props.pendingStopLimitPrice, direction, props.onPendingStopLimitPriceChange)}
              onChange={props.onPendingStopLimitPriceChange}
              onRound={roundPrice}
            />
          ) : null}

          {/* Stop Loss and Take Profit. */}
          <PriceRow
            label={t('Stop Loss')}
            value={props.slPrice}
            digits={priceDecimals}
            disabled={protectionLocked}
            colors={colors}
            placeholder={notSet}
            onStep={(direction) => props.onStepProtection('sl', direction)}
            onChange={props.onSlChange}
            onRound={roundPrice}
          />
          <PriceRow
            label={t('Take Profit')}
            value={props.tpPrice}
            digits={priceDecimals}
            disabled={protectionLocked}
            colors={colors}
            placeholder={notSet}
            onStep={(direction) => props.onStepProtection('tp', direction)}
            onChange={props.onTpChange}
            onRound={roundPrice}
          />
          {protectionLocked ? (
            <Text style={[styles.note, { color: colors.sub }]} accessibilityRole="alert">
              {t(getActiveSltpUnavailableMessage())}
            </Text>
          ) : null}

          {/* Market order: how it is filled. Pending order: how long it stays. */}
          {isPending ? (
            <>
              <FastPressable
                onPress={() => setExpirationOpen((open) => !open)}
                disabled={props.pendingFieldsDisabled}
                latencyLabel="orderTicket.expiration.toggle"
                accessibilityRole="button"
                accessibilityLabel={t('Expiration')}
                accessibilityState={{ expanded: expirationOpen }}
                style={styles.row}
              >
                <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Expiration')}</Text>
                <Text numberOfLines={1} style={[styles.rowValue, { color: colors.sub }]}>
                  {expirationLabel(props.timeInForce, props.expirySeconds)}
                </Text>
              </FastPressable>
              {expirationOpen ? (
                <View style={styles.expirationPanel}>
                  <PendingExpirationPicker
                    value={props.timeInForce}
                    expiry={props.expirySeconds}
                    onChange={props.onExpiration}
                    disabled={props.pendingFieldsDisabled}
                  />
                </View>
              ) : null}
            </>
          ) : (
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Fill Policy')}</Text>
              <Text numberOfLines={1} style={[styles.rowValue, { color: colors.sub }]}>{props.fillPolicyLabel}</Text>
            </View>
          )}
        </View>

        {/* The live sell (left) and buy (right) prices. A new symbol starts with fresh colors. */}
        <View key={symbol} style={styles.prices}>
          <BigPrice value={props.bid} digits={priceDecimals} colors={colors} />
          <BigPrice value={props.ask} digits={priceDecimals} colors={colors} />
        </View>

        {/* Shown when there is no fresh price: the buttons below are then turned off. */}
        {props.quoteUnavailableMessage ? (
          <View style={[styles.warning, { borderColor: colors.sell }]} accessibilityRole="alert">
            <Ionicons name="warning-outline" size={18} color={colors.sell} />
            <Text style={[styles.warningText, { color: colors.sub }]}>{props.quoteUnavailableMessage}</Text>
          </View>
        ) : null}

        {/* The buttons. Their position is reported so receipt popups appear just above them. */}
        <View
          style={styles.actions}
          onLayout={({ nativeEvent }) => receiptAnchor.update({ actionsTop: nativeEvent.layout.y })}
        >
          {isPending ? (
            <FastPressable
              onPress={props.pendingPlacementLocked ? undefined : props.onPlacePending}
              latencyLabel="orderTicket.pending.submit"
              unstable_pressDelay={0}
              disabled={props.pendingSubmitDisabled}
              accessibilityRole="button"
              accessibilityLabel={`Place ${orderType}`}
              accessibilityState={{ disabled: props.pendingSubmitDisabled, busy: props.pendingBusy }}
              testID="order-ticket-pending-submit"
              style={[
                styles.actionButton,
                { backgroundColor: colors.placeButton },
                props.pendingSubmitDisabled && styles.actionButtonDisabled,
              ]}
            >
              {props.pendingBusy ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.actionText}>{t('Place')}</Text>
              )}
            </FastPressable>
          ) : (
            <>
              <FastPressable
                onPress={() => props.onPlaceMarket(TRADE_SIDE.sell)}
                unstable_pressDelay={0}
                latencyLabel="orderTicket.exec.sell"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                disabled={sellDisabled}
                accessibilityRole="button"
                accessibilityLabel="SELL"
                accessibilityState={{ disabled: sellDisabled, busy: props.isSideBusy(TRADE_SIDE.sell) }}
                testID="order-ticket-sell-market-button"
                style={[
                  styles.actionButton,
                  { backgroundColor: colors.sell },
                  props.tradeUnavailable && styles.actionButtonDisabled,
                ]}
              >
                <Text style={styles.actionText}>{t('Sell by Market')}</Text>
              </FastPressable>

              <FastPressable
                onPress={() => props.onPlaceMarket(TRADE_SIDE.buy)}
                unstable_pressDelay={0}
                latencyLabel="orderTicket.exec.buy"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                disabled={buyDisabled}
                accessibilityRole="button"
                accessibilityLabel="BUY"
                accessibilityState={{ disabled: buyDisabled, busy: props.isSideBusy(TRADE_SIDE.buy) }}
                testID="order-ticket-buy-market-button"
                style={[
                  styles.actionButton,
                  { backgroundColor: colors.buy },
                  props.tradeUnavailable && styles.actionButtonDisabled,
                ]}
              >
                <Text style={styles.actionText}>{t('Buy by Market')}</Text>
              </FastPressable>
            </>
          )}
        </View>

        {/* Pending preview notice when pending order placement is locked. */}
        {isPending && props.pendingPlacementLocked ? (
          <Text style={[styles.attention, { color: colors.sub }]}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
        ) : null}

        {/* Enterprise live tick execution panel (Bid/Ask trace, spread corridor & telemetry header). */}
        {props.graphReady ? (() => {
          const graphSurface = isDark ? '#12151C' : '#FFFFFF';
          const graphHeaderBg = isDark ? 'rgba(255, 255, 255, 0.025)' : 'rgba(15, 23, 42, 0.02)';
          const graphBorder = isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(15, 23, 42, 0.09)';
          const graphTopBorder = isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(15, 23, 42, 0.08)';
          const graphDivider = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(15, 23, 42, 0.065)';
          const spreadPillBg = isDark ? 'rgba(255, 255, 255, 0.055)' : 'rgba(15, 23, 42, 0.045)';
          const spreadPillBorder = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(15, 23, 42, 0.07)';
          const hasLiveQuote =
            Number.isFinite(props.bid) &&
            Number.isFinite(props.ask) &&
            props.bid > 0 &&
            props.ask >= props.bid;
          const liveBadgeBg = hasLiveQuote
            ? (isDark ? 'rgba(16, 185, 129, 0.13)' : 'rgba(16, 185, 129, 0.10)')
            : (isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.10)');
          const spreadPoints = hasLiveQuote
            ? Math.max(0, Math.round((props.ask - props.bid) * Math.pow(10, Math.max(0, priceDecimals))))
            : null;

          return (
            <View
              onLayout={({ nativeEvent }) => {
                const nextY = Math.round(nativeEvent.layout.y);
                if (nextY > 0) {
                  setGraphCardTopY((current) => (current === nextY ? current : nextY));
                }
              }}
              style={[
                styles.graphCard,
                {
                  backgroundColor: graphSurface,
                  borderColor: graphBorder,
                  borderTopColor: graphTopBorder,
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
                style={[styles.graphHeader, { backgroundColor: graphHeaderBg, borderBottomColor: graphDivider }]}
              >
                <View style={styles.graphHeaderLeft}>
                  <View style={[styles.graphLivePill, { backgroundColor: liveBadgeBg }]}>
                    <View style={[styles.graphLiveDot, { backgroundColor: hasLiveQuote ? '#10B981' : colors.sub }]} />
                    <Text style={[styles.graphLivePillText, { color: hasLiveQuote ? '#10B981' : colors.sub }]}>
                      {t('Live')}
                    </Text>
                  </View>
                  <Text numberOfLines={1} style={[styles.graphSymbolMeta, { color: colors.text }]}>
                    {symbol}
                  </Text>
                </View>

                <View style={styles.graphHeaderRight}>
                  <View style={styles.graphLegendItem}>
                    <View style={[styles.graphLegendSwatch, { backgroundColor: colors.sell }]} />
                    <Text style={[styles.graphLegendText, { color: colors.sub }]}>{t('Ask')}</Text>
                  </View>
                  <View style={styles.graphLegendItem}>
                    <View style={[styles.graphLegendSwatch, { backgroundColor: colors.buy }]} />
                    <Text style={[styles.graphLegendText, { color: colors.sub }]}>{t('Bid')}</Text>
                  </View>
                  <View style={[styles.graphSpreadPill, { backgroundColor: spreadPillBg, borderColor: spreadPillBorder }]}>
                    <Text style={[styles.graphSpreadLabel, { color: colors.sub }]}>{t('Spread')}</Text>
                    <Text style={[styles.graphSpreadValue, { color: colors.text }]}>
                      {spreadPoints !== null ? `${spreadPoints} ${t('pts')}` : '--'}
                    </Text>
                  </View>
                </View>
              </View>

              <LiveOrderTickExecutionGraph
                symbol={symbol}
                bid={props.bid}
                ask={props.ask}
                timestamp={props.tickTimestamp}
                priceDecimals={priceDecimals}
                bidColor={colors.buy}
                askColor={colors.sell}
                stopLoss={props.slPrice > 0 ? props.slPrice : null}
                takeProfit={props.tpPrice > 0 ? props.tpPrice : null}
                entryPrice={isPending && props.pendingPrice > 0 ? props.pendingPrice : null}
                height={resolvedGraphHeight}
                isDark={isDark}
                backgroundColor={graphSurface}
                borderRadius={0}
              />
            </View>
          );
        })() : null}
      </ScrollView>
    </>
  );
}

// ---------------------------------------------------------------------------
// The still preview shown while the real screen loads
// ---------------------------------------------------------------------------

/**
 * A look-alike of the screen above that cannot be used, except for the back button. It is shown
 * for a moment after a tap, until the real New Order screen is ready, so the tap feels instant.
 */
export function OrderTicketIosLaunchPreview({
  T,
  isDark,
  t,
  topInset,
  symbol,
  volumeLabel,
  bid,
  ask,
  active,
  onBack,
  backLatencyLabel,
}: {
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  topInset: number;
  symbol: string;
  volumeLabel: string;
  bid: number;
  ask: number;
  active: boolean;
  onBack: () => void;
  backLatencyLabel: string;
}) {
  const colors = resolveTicketColors(T, isDark);
  const notSet = t('not set');
  const priceText = (value: number) => splitIosTicketPrice(value > 0 ? formatBackendPrice(value) : '--');

  return (
    <>
      <TicketHeader
        symbol={symbol}
        topInset={topInset}
        colors={colors}
        T={T}
        isDark={isDark}
        glassActive={active}
        onBack={onBack}
        backLatencyLabel={backLatencyLabel}
        backLabel={t('Back')}
        pickSymbolLabel={t('Select Symbol')}
      />

      <View style={[styles.form, { backgroundColor: colors.form }]} pointerEvents="none">
        <View style={styles.previewRow}>
          <Text style={[styles.previewOrderType, { color: colors.text }]}>Market Execution</Text>
          <Ionicons name="chevron-down" size={18} color={colors.text} />
        </View>
        <View style={[styles.hairline, { backgroundColor: colors.line }]} />

        <View style={styles.volumeRow}>
          {VOLUME_STEPS_DOWN.map((step) => (
            <View key={step} style={styles.volumeStep}>
              <Text style={[styles.volumeStepText, { color: colors.accent }]}>{step}</Text>
            </View>
          ))}
          <Text style={[styles.volumeInput, { color: colors.text }]}>{volumeLabel}</Text>
          {VOLUME_STEPS_UP.map((step) => (
            <View key={step} style={styles.volumeStep}>
              <Text style={[styles.volumeStepText, { color: colors.accent }]}>+{step}</Text>
            </View>
          ))}
        </View>

        {[t('Stop Loss'), t('Take Profit')].map((label) => (
          <View key={label} style={styles.row}>
            <Text style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
            <View style={styles.stepper}>
              <View style={styles.stepperButton}>
                <Ionicons name="remove" size={24} color={colors.accent} />
              </View>
              <Text style={[styles.stepperInput, { color: colors.faint }]}>{notSet}</Text>
              <View style={[styles.stepperButton, styles.stepperButtonEnd]}>
                <Ionicons name="add" size={24} color={colors.accent} />
              </View>
            </View>
          </View>
        ))}

        <View style={styles.row}>
          <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Fill Policy')}</Text>
          <Text style={[styles.rowValue, { color: colors.sub }]}>{t('Immediate or Cancel')}</Text>
        </View>
      </View>

      <View style={styles.prices} pointerEvents="none">
        {[bid, ask].map((value, index) => {
          const parts = priceText(value);
          return (
            <View key={index} style={styles.bigPrice}>
              <Text style={[styles.bigPriceLead, { color: colors.text }]}>{parts.lead}</Text>
              {parts.big ? <Text style={[styles.bigPriceBig, { color: colors.text }]}>{parts.big}</Text> : null}
              {parts.raised ? <Text style={[styles.bigPriceRaised, { color: colors.text }]}>{parts.raised}</Text> : null}
            </View>
          );
        })}
      </View>

      <View style={styles.actions} pointerEvents="none">
        <View style={[styles.actionButton, { backgroundColor: colors.sell }]}>
          <Text style={styles.actionText}>{t('Sell by Market')}</Text>
        </View>
        <View style={[styles.actionButton, { backgroundColor: colors.buy }]}>
          <Text style={styles.actionText}>{t('Buy by Market')}</Text>
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  // Top bar.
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

  // The scrolling body.
  scroll: {
    flex: 1,
  },

  scrollContent: {
    flexGrow: 1,
    paddingBottom: 10,
  },

  // The form band and its rows.
  form: {
    paddingBottom: 6,
  },

  hairline: {
    height: StyleSheet.hairlineWidth,
  },

  row: {
    minHeight: 42,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },

  rowDisabled: {
    opacity: 0.4,
  },

  rowLabel: {
    flexShrink: 1,
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
  },

  rowValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
  },

  // "-", value, "+" on the right half of a price row.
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

  // The volume row.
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

  volumeInput: {
    flex: 1.2,
    minWidth: 0,
    paddingVertical: 0,
    textAlign: 'center',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },

  note: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    fontSize: FONT_SIZE.sm,
    lineHeight: 17,
  },

  expirationPanel: {
    paddingHorizontal: 12,
    paddingBottom: 8,
  },

  // The big live prices.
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
    fontSize: 22,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceBig: {
    fontSize: 34,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

  // The small last digit sits at the top of the big digits.
  bigPriceRaised: {
    alignSelf: 'flex-start',
    marginTop: 2,
    fontSize: 18,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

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

  // The buttons: edge to edge, side by side, no gap. Sell is always on the left.
  actions: {
    flexDirection: 'row',
    direction: 'ltr',
  },

  actionButton: {
    flex: 1,
    minHeight: 46,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },

  // Same dim as the Android screen uses when trading is blocked.
  actionButtonDisabled: {
    opacity: 0.5,
  },

  actionText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
  },

  attention: {
    paddingHorizontal: 20,
    paddingTop: 12,
    textAlign: 'center',
    fontSize: FONT_SIZE.base,
    lineHeight: 19,
  },

  graphCard: {
    marginHorizontal: 14,
    marginTop: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },

  graphHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    columnGap: 8,
  },

  graphHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 7,
    minWidth: 0,
    flexShrink: 1,
  },

  graphLivePill: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 5,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
  },

  graphLiveDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
  },

  graphLivePillText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },

  graphSymbolMeta: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.25,
  },

  graphHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 9,
    flexShrink: 0,
  },

  graphLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
  },

  graphLegendSwatch: {
    width: 8,
    height: 2.5,
    borderRadius: 1.5,
  },

  graphLegendText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.25,
    textTransform: 'uppercase',
  },

  graphSpreadPill: {
    flexDirection: 'row',
    alignItems: 'center',
    columnGap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },

  graphSpreadLabel: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  graphSpreadValue: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  // The still preview's order type row.
  previewRow: {
    minHeight: 44,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  previewOrderType: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.regular,
  },
});
