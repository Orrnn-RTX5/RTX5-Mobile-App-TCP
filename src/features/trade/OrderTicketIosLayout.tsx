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
// - Market order: "Sell" and "Buy". Pending order: one button showing the chosen order type (e.g. "Buy Limit").
//
// Parts: small helpers, the rows, the screen layout, and the still preview shown for a moment
// while the real screen loads.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';

import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../config/pendingOrderAvailability';
import type { SymbolExecutionMode } from '../../api/instrumentMeta';
import type { QuoteRequestRecord } from '../../api/orders/requestQuote';
import type { PendingOrderType } from '../../api/orders/types';
import { validatePendingOrder, type PendingTimeInForce } from '../../domain/pendingOrders';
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
import { getCurrentLiveQuoteSnapshot, useLiveQuoteSnapshot } from '../quotes/useLiveQuotes';
import type { RequestQuoteFlowPhase } from './useRequestQuoteFlow';
import {
  CHART_ORDER_TYPES,
  isPendingChartOrderType,
  isStopLimitChartOrderType,
  supportsChartTradeFillPolicy,
  type ChartOrderType,
} from '../chart/chartTradeOrderUtils';
import {
  FILL_POLICY_LABELS,
  type OrderFillPolicy,
} from './fillPolicy';
import type { OrderTicketReceiptAnchor } from './orderTicketReceiptAnchor';
import {
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
} from './pendingExpirationDate';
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
  priceValue: string;
  sl: string;
  tp: string;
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
    priceValue: isDark ? '#FFFFFF' : T.text,
    sl: isDark ? '#EF4444' : '#DC2626',
    tp: isDark ? '#22C55E' : '#16A34A',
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

// The text of the Expiration row: GTC, Today, Specified (date + time), or Specified day (date only).
function expirationLabel(mode: PendingTimeInForce, expirySeconds: number | null): string {
  if (mode === 'GTC') return 'GTC';
  if (mode === 'DAY') return 'Today';
  if (mode === 'SPECIFIED_DAY') {
    if (!expirySeconds || expirySeconds <= 0) return 'Specified day';
    const dayDate = new Date(expirySeconds * 1000);
    if (!Number.isFinite(dayDate.getTime())) return 'Specified day';
    return `${dayDate.toISOString().slice(0, 10)} (UTC)`;
  }
  if (!expirySeconds || expirySeconds <= 0) return 'Specified';
  const date = new Date(expirySeconds * 1000);
  if (Number.isNaN(date.getTime())) return 'Specified';
  if (isEndOfLocalDayTimestamp(expirySeconds)) {
    return `${formatPendingExpiryDate(date)} (Day)`;
  }
  return `${formatPendingExpiryDate(date)} ${formatPendingExpiryTime(date)}`;
}

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

// One big live price (sell on the left, buy on the right).
const BigPrice = memo(function BigPrice({
  value,
  digits,
  colors,
  compactPrice = false,
}: {
  value: number;
  digits: number;
  colors: TicketColors;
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

// Self-subscribing 30 Hz live Bid/Ask display leaf so live price ticks never
// re-render the surrounding Order Ticket form inputs or parent screen state.
const LiveTicketPrices = memo(function LiveTicketPrices({
  symbol,
  active,
  fallbackBid,
  fallbackAsk,
  digits,
  colors,
  compactPrice = false,
}: {
  symbol: string;
  active: boolean;
  fallbackBid: number;
  fallbackAsk: number;
  digits: number;
  colors: TicketColors;
  compactPrice?: boolean;
}) {
  const liveQuote = useLiveQuoteSnapshot(symbol, active, 33);
  const bid = typeof liveQuote?.bid === 'number' && liveQuote.bid > 0 ? liveQuote.bid : fallbackBid;
  const ask = typeof liveQuote?.ask === 'number' && liveQuote.ask > 0 ? liveQuote.ask : fallbackAsk;

  return (
    <View style={styles.prices}>
      <BigPrice value={bid} digits={digits} colors={colors} compactPrice={compactPrice} />
      <BigPrice value={ask} digits={digits} colors={colors} compactPrice={compactPrice} />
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
  valueColor,
  placeholder,
  onStep,
  onChange,
  onRound,
  onClear,
}: {
  label: string;
  value: number;
  digits: number;
  disabled: boolean;
  colors: TicketColors;
  valueColor?: string;
  placeholder: string;

  // "-" and "+" taps.
  onStep: (direction: -1 | 1) => void;

  // A typed price (0 when the field was emptied).
  onChange: (value: number) => void;

  // Snaps a typed price to the symbol's price step when the user leaves the field.
  onRound: (value: number) => number;

  // Optional one-tap clear button shown when a non-zero value is set.
  onClear?: () => void;
}) {
  const format = (price: number) => (price > 0 ? formatBackendPrice(price, '', digits) : '');

  // The text in the field. While typing it preserves partial decimals (e.g. "3630."),
  // and whenever "-" or "+" is tapped it immediately syncs to the updated numeric value.
  const [draft, setDraft] = useState(() => format(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(format(value));
    // `format` only depends on `digits`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [digits, value]);

  const handleStep = (direction: -1 | 1) => {
    // Allow stepper taps to immediately update the visible text even while the input holds focus.
    focused.current = false;
    onStep(direction);
  };

  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <View style={styles.rowLabelGroup}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
        {onClear && value > 0 && !disabled ? (
          <FastPressable
            onPress={() => {
              focused.current = false;
              setDraft('');
              onClear();
            }}
            hitSlop={10}
            latencyLabel={`orderTicket.ios.${label}.clear`}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            style={styles.clearButton}
          >
            <Ionicons name="close-circle" size={16} color={colors.faint} />
          </FastPressable>
        ) : null}
      </View>

      <View style={styles.stepper}>
        <FastPressable
          onPress={() => handleStep(-1)}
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
          maxFontSizeMultiplier={1.25}
          style={[styles.stepperInput, { color: valueColor ?? colors.text }]}
          onFocus={() => {
            focused.current = true;
          }}
          onChangeText={(text) => {
            const normalized = text.replace(',', '.');
            if (!/^\d*\.?\d*$/.test(normalized)) return;
            setDraft(normalized);
            const parsed = normalized.trim() === '' ? 0 : Number(normalized);
            if (Number.isFinite(parsed)) {
              onChange(parsed);
            }
          }}
          onBlur={() => {
            focused.current = false;
            const parsed = draft.trim() === '' ? 0 : Number(draft);
            const resolved = Number.isFinite(parsed) && parsed > 0 ? onRound(parsed) : 0;
            if (resolved !== value) onChange(resolved);
            setDraft(format(resolved));
          }}
        />

        <FastPressable
          onPress={() => handleStep(1)}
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

// Computes a conservative minimum viewport height for the iOS formSheet ScrollView body so a
// Fabric RNSModalScreen / RNSScreenContentWrapper unbounded layout pass can never collapse the
// ScrollView (flexBasis: 0 + clipsToBounds) to 0pt and render a blank sheet below the header.
export function resolveIosOrderTicketFormSheetMinScrollHeight({
  isFormSheet,
  windowHeight,
  windowWidth,
  topInset,
  bottomInset,
  headerHeight,
}: {
  isFormSheet: boolean;
  windowHeight: number;
  windowWidth: number;
  topInset: number;
  bottomInset: number;
  headerHeight: number;
}): number {
  if (!isFormSheet || !Number.isFinite(windowHeight) || windowHeight <= 0) {
    return 0;
  }
  const safeTop = Number.isFinite(topInset) && topInset > 0 ? topInset : 0;
  const safeBottom = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0;
  const safeHeader = Number.isFinite(headerHeight) && headerHeight > 0 ? headerHeight : 72;
  const isLargeCenteredSheet =
    Number.isFinite(windowWidth) && windowWidth >= 700 && windowHeight >= 700;
  const usableHeight = Math.max(windowHeight - safeTop - 16, windowHeight * 0.65);
  const estimatedSheetHeight = isLargeCenteredSheet
    ? Math.min(Math.floor(usableHeight * 0.68), 580)
    : Math.floor(usableHeight * 0.68);
  const availableBodyHeight = estimatedSheetHeight - safeHeader - safeBottom;
  return Math.max(0, Math.min(availableBodyHeight, 520));
}

// The top bar: round back button, symbol with arrow, full name.
const TicketHeader = memo(function TicketHeader({
  symbol,
  topInset,
  isFormSheet = false,
  colors,
  T,
  isDark,
  glassActive,
  onBack,
  onOpenSymbolPicker,
  onHeightChange,
  backLatencyLabel,
  backLabel,
  pickSymbolLabel,
}: {
  symbol: string;
  topInset: number;
  isFormSheet?: boolean;
  colors: TicketColors;
  T: ThemeColors;
  isDark: boolean;
  glassActive: boolean;
  onBack: () => void;
  onOpenSymbolPicker?: () => void;
  onHeightChange?: (height: number) => void;
  backLatencyLabel: string;
  backLabel: string;
  pickSymbolLabel: string;
}) {
  const displaySymbol = symbol.replace(/\//g, '');
  const fullName = resolveChartSymbolFullName(symbol);
  const headerPaddingTop = isFormSheet && Platform.OS === 'ios' ? 14 : topInset + 6;

  return (
    <View
      collapsable={false}
      onLayout={
        onHeightChange
          ? ({ nativeEvent }) => {
              const nextHeight = Math.round(nativeEvent.layout.height);
              if (nextHeight > 0) {
                onHeightChange(nextHeight);
              }
            }
          : undefined
      }
      style={[styles.header, { paddingTop: headerPaddingTop, borderBottomColor: colors.line }]}
    >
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
});

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

export type OrderTicketIosLayoutProps = Readonly<{
  T: ThemeColors;
  isDark: boolean;
  t: (text: string) => string;
  topInset: number;
  bottomInset?: number;
  isFormSheet?: boolean;

  // Top bar.
  symbol: string;
  active?: boolean;
  submitContextToken?: object;
  onBack: () => void;
  onOpenSymbolPicker: () => void;

  // Order type.
  orderType: ChartOrderType;
  onSelectOrderType: (type: ChartOrderType) => void;
  modifyPositionLabel?: string;
  onSelectModifyPosition?: () => void;

  // Volume (lot size).
  volumeInput: string;
  volumePlaceholder: string;
  onVolumeInputFocus?: () => void;
  onVolumeInputChange: (text: string) => void;
  onVolumeInputCommit: (event?: { nativeEvent?: unknown }) => void;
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
  stopsLevel?: string | number;
  roundPrice: (value: number) => number;
  timeInForce: PendingTimeInForce;
  expirySeconds: number | null;
  onExpiration: (mode: PendingTimeInForce, expirySeconds: number | null) => void;
  pendingFieldsDisabled: boolean;
  pendingPlacementLocked: boolean;
  pendingSubmitDisabled: boolean;
  pendingValidationError?: string | null;
  pendingBusy: boolean;
  onPlacePending: () => void;

  // Live prices, Fill Policy, and the market buttons.
  fillPolicy: OrderFillPolicy;
  supportedFillPolicies: readonly OrderFillPolicy[];
  onSelectFillPolicy: (policy: OrderFillPolicy) => void;
  fillPolicyLabel?: string;
  bid: number;
  ask: number;
  priceDecimals: number;
  tradeUnavailable: boolean;
  isSideDisabled: (side: TradeSide) => boolean;
  isSideBusy: (side: TradeSide) => boolean;
  onPlaceMarket: (side: TradeSide) => void;
  quoteUnavailableMessage: string;

  // Tells the receipt popups where the buttons are, and pauses live redraws while scrolling.
  receiptAnchor: OrderTicketReceiptAnchor;
  scrollPauseHandlers: ReturnType<typeof useIosScrollPauseHandlers>;

  // Symbol execution mode parity (Market, Instant, Request, Exchange, Unsupported).
  executionMode?: SymbolExecutionMode;
  executionModeLabel?: string;
  executionModeUnsupported?: boolean;
  deviationInput?: string;
  deviationError?: string | null;
  onDeviationInputChange?: (text: string) => void;
  onDeviationDelta?: (delta: number) => void;
  instantRestBridgeWarning?: string;
  requestQuoteState?: {
    phase: RequestQuoteFlowPhase;
    quote: QuoteRequestRecord | null;
    remainingMs: number;
    isExpired: boolean;
    busy: boolean;
  };
  onRequestQuote?: (side: TradeSide) => void;
  onConfirmRequestQuote?: () => void;
  onResetRequestQuote?: () => void;
}>;

function areOrderTicketIosLayoutPropsEqual(
  prev: OrderTicketIosLayoutProps,
  next: OrderTicketIosLayoutProps,
): boolean {
  const isPending = isPendingChartOrderType(next.orderType);
  if (
    prev.isSideDisabled(TRADE_SIDE.sell) !== next.isSideDisabled(TRADE_SIDE.sell)
    || prev.isSideDisabled(TRADE_SIDE.buy) !== next.isSideDisabled(TRADE_SIDE.buy)
    || prev.isSideBusy(TRADE_SIDE.sell) !== next.isSideBusy(TRADE_SIDE.sell)
    || prev.isSideBusy(TRADE_SIDE.buy) !== next.isSideBusy(TRADE_SIDE.buy)
  ) {
    return false;
  }
  const keys = Object.keys(next) as Array<keyof OrderTicketIosLayoutProps>;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    // On Market Execution, LiveTicketPrices self-subscribes to bid/ask at 33ms,
    // so parent bid/ask changes do not need to reconcile the iOS form tree.
    if (!isPending && (key === 'bid' || key === 'ask')) {
      continue;
    }
    // Inline action wrappers and side predicates stay fresh whenever any data prop
    // or submitContextToken changes; skip identity-only diffs on quote ticks.
    if (
      key === 'onPlaceMarket'
      || key === 'onPlacePending'
      || key === 'isSideDisabled'
      || key === 'isSideBusy'
    ) {
      continue;
    }
    if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

/**
 * The iOS New Order screen. See the top of this file for what it shows.
 */
export const OrderTicketIosLayout = memo(function OrderTicketIosLayout(props: OrderTicketIosLayoutProps) {
  const {
    T, isDark, t, symbol, orderType, receiptAnchor, scrollPauseHandlers,
    protectionLocked, priceDecimals, priceStep, roundPrice,
  } = props;
  const isActive = props.active ?? true;
  const isFormSheet = props.isFormSheet ?? Platform.OS === 'ios';
  const rawDims = typeof useWindowDimensions === 'function' ? useWindowDimensions() : undefined;
  const measuredWindowWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? rawDims.width
      : 0;
  const measuredWindowHeight =
    typeof rawDims?.height === 'number' && Number.isFinite(rawDims.height) && rawDims.height > 0
      ? rawDims.height
      : 0;
  const effectiveFontScale =
    typeof rawDims?.fontScale === 'number' && Number.isFinite(rawDims.fontScale) && rawDims.fontScale > 0
      ? Math.max(1, rawDims.fontScale)
      : 1;
  const [layoutWidth, setLayoutWidth] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(72);
  const handleHeaderHeightChange = useCallback((nextHeight: number) => {
    setHeaderHeight((current) => (current === nextHeight ? current : nextHeight));
  }, []);
  const availableWidth = layoutWidth > 0 ? layoutWidth : measuredWindowWidth;
  const formSheetMinScrollHeight = useMemo(
    () =>
      resolveIosOrderTicketFormSheetMinScrollHeight({
        isFormSheet: isFormSheet && Platform.OS === 'ios',
        windowHeight: measuredWindowHeight,
        windowWidth: availableWidth,
        topInset: props.topInset,
        bottomInset: props.bottomInset ?? 0,
        headerHeight,
      }),
    [availableWidth, headerHeight, isFormSheet, measuredWindowHeight, props.bottomInset, props.topInset],
  );
  const compactPrice = availableWidth > 0 && availableWidth < Math.round(335 * effectiveFontScale);
  const compactVolume = availableWidth > 0 && availableWidth < Math.round(295 * effectiveFontScale);

  const colors = useMemo(() => resolveTicketColors(T, isDark), [T, isDark]);
  const graphSurface = isDark ? T.bg : T.chart.background;
  void graphSurface;
  const isPending = isPendingChartOrderType(orderType);
  const isStopLimit = isStopLimitChartOrderType(orderType);

  // The order types for the list: buy orders in blue, sell orders in red. When opened from
  // Modify Position, "Modify Position" sits at the top so the user can switch straight back.
  type OrderTypeSelectorValue = ChartOrderType | '__modify_position__';
  const orderTypeOptions = useMemo<IosOption<OrderTypeSelectorValue>[]>(
    () => [
      ...(props.modifyPositionLabel && props.onSelectModifyPosition
        ? [{ value: '__modify_position__' as const, label: props.modifyPositionLabel }]
        : []),
      ...CHART_ORDER_TYPES.map((type) => ({
        value: type,
        label: type,
        color: type.startsWith('Buy') ? colors.buy : type.startsWith('Sell') ? colors.sell : undefined,
        locked: isPendingOrderTypeBackendLocked(type),
      })),
    ],
    [colors.buy, colors.sell, props.modifyPositionLabel, props.onSelectModifyPosition],
  );

  // True while the calendar of the Expiration row is open.
  const [expirationOpen, setExpirationOpen] = useState(false);
  useEffect(() => {
    if (!isPending) setExpirationOpen(false);
  }, [isPending]);

  const showFillPolicy = supportsChartTradeFillPolicy(orderType);

  const fillPolicyOptions = useMemo<IosOption<OrderFillPolicy>[]>(
    () => (['FOK', 'IOC', 'RETURN', 'BOC'] as const).map((policy) => ({
      value: policy,
      label: `${policy} · ${t(FILL_POLICY_LABELS[policy])}`,
      locked: !props.supportedFillPolicies.includes(policy),
    })),
    [props.supportedFillPolicies, t],
  );

  const isBuyPending = orderType.startsWith('Buy');

  // "-" and "+" on pending price rows move by one tick (or fall back to the live quote if cleared).
  const stepPrice = useCallback((current: number, direction: -1 | 1, apply: (value: number) => void) => {
    const effectiveStep = priceStep > 0 ? priceStep : Math.pow(10, -Math.max(0, priceDecimals));
    const freshSnap = getCurrentLiveQuoteSnapshot(symbol);
    const liveBid = typeof freshSnap?.bid === 'number' && freshSnap.bid > 0 ? freshSnap.bid : props.bid;
    const liveAsk = typeof freshSnap?.ask === 'number' && freshSnap.ask > 0 ? freshSnap.ask : props.ask;
    const marketFallback = isBuyPending
      ? (liveAsk > 0 ? liveAsk : liveBid)
      : (liveBid > 0 ? liveBid : liveAsk);
    const base = current > 0 ? current : (props.pendingPrice > 0 ? props.pendingPrice : marketFallback);
    if (!(base > 0) || !(effectiveStep > 0)) return;
    apply(roundPrice(Math.max(effectiveStep, base + direction * effectiveStep)));
  }, [isBuyPending, priceDecimals, priceStep, props.ask, props.bid, props.pendingPrice, roundPrice, symbol]);

  // Real-time pending-order criteria check across all 6 pending order types (Buy/Sell Limit, Stop, Stop Limit).
  // Reuses the precomputed validation error passed from OrderTicketScreen to avoid duplicate validation per tick.
  const pendingValidationError = useMemo(() => {
    if (!isPending) return null;
    if (props.pendingValidationError !== undefined) {
      return props.pendingValidationError;
    }
    const normalizedPendingType = orderType.toLowerCase().replace(/\s+/g, '_') as PendingOrderType;
    return validatePendingOrder({
      type: normalizedPendingType,
      price: props.pendingPrice,
      priceLimit: props.pendingStopLimitPrice,
      sl: props.slPrice > 0 ? props.slPrice : null,
      tp: props.tpPrice > 0 ? props.tpPrice : null,
      bid: props.bid,
      ask: props.ask,
      digits: priceDecimals,
      tickSize: priceStep,
      stopsLevel: props.stopsLevel,
    });
  }, [
    isPending,
    props.pendingValidationError,
    orderType,
    props.pendingPrice,
    props.pendingStopLimitPrice,
    props.slPrice,
    props.tpPrice,
    props.bid,
    props.ask,
    priceDecimals,
    priceStep,
    props.stopsLevel,
  ]);

  const pendingCriteriaMatched =
    isPending &&
    !props.pendingSubmitDisabled &&
    pendingValidationError === null;
  const placeButtonDisabled = props.pendingSubmitDisabled || !pendingCriteriaMatched;
  const placeButtonColor = pendingCriteriaMatched
    ? (isBuyPending ? colors.buy : colors.sell)
    : colors.placeButton;
  const warningBannerMessage = (props.executionModeUnsupported ? t('This instrument execution mode is unsupported on this client.') : '')
    || props.quoteUnavailableMessage
    || (isPending && pendingValidationError ? t(pendingValidationError) : '')
    || (!isPending && props.deviationError ? props.deviationError : '');

  const isRequestExecution = !isPending && props.executionMode === 'request';
  const isInstantExecution = !isPending && props.executionMode === 'instant';
  const requestQuoteState = props.requestQuoteState;
  const activeQuotedRecord =
    requestQuoteState &&
    (requestQuoteState.phase === 'quoted' || requestQuoteState.phase === 'confirming')
      ? requestQuoteState.quote
      : null;

  const notSet = t('not set');
  const sellDisabled = props.isSideDisabled(TRADE_SIDE.sell);
  const buyDisabled = props.isSideDisabled(TRADE_SIDE.buy);
  const sellBusy = props.isSideBusy(TRADE_SIDE.sell);
  const buyBusy = props.isSideBusy(TRADE_SIDE.buy);

  const handleStepPendingPrice = useCallback(
    (direction: -1 | 1) => stepPrice(props.pendingPrice, direction, props.onPendingPriceChange),
    [props.onPendingPriceChange, props.pendingPrice, stepPrice],
  );
  const handleStepStopLimitPrice = useCallback(
    (direction: -1 | 1) => stepPrice(props.pendingStopLimitPrice, direction, props.onPendingStopLimitPriceChange),
    [props.onPendingStopLimitPriceChange, props.pendingStopLimitPrice, stepPrice],
  );
  const handleStepSl = useCallback(
    (direction: -1 | 1) => props.onStepProtection('sl', direction),
    [props.onStepProtection],
  );
  const handleStepTp = useCallback(
    (direction: -1 | 1) => props.onStepProtection('tp', direction),
    [props.onStepProtection],
  );
  const handleClearSl = useCallback(() => props.onSlChange(0), [props.onSlChange]);
  const handleClearTp = useCallback(() => props.onTpChange(0), [props.onTpChange]);

  return (
    <>
      <TicketHeader
        symbol={symbol}
        topInset={props.topInset}
        isFormSheet={isFormSheet}
        colors={colors}
        T={T}
        isDark={isDark}
        glassActive
        onBack={props.onBack}
        onOpenSymbolPicker={props.onOpenSymbolPicker}
        onHeightChange={handleHeaderHeightChange}
        backLatencyLabel="orderTicket.back"
        backLabel={t('Back')}
        pickSymbolLabel={t('Select Symbol')}
      />

      {/* Everything under the top bar scrolls, so the screen stays usable on small phones and
          while the keyboard is open. */}
      <ScrollView
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={[
          styles.scroll,
          formSheetMinScrollHeight > 0 && { minHeight: formSheetMinScrollHeight },
        ]}
        contentContainerStyle={styles.scrollContent}
        onLayout={({ nativeEvent }) => {
          const nextWidth = Math.round(nativeEvent.layout.width);
          if (nextWidth > 0) {
            setLayoutWidth((current) => (current === nextWidth ? current : nextWidth));
          }
          receiptAnchor.update({
            viewportTop: nativeEvent.layout.y, viewportHeight: nativeEvent.layout.height,
          });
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
            onSelect={(nextValue) => {
              if (nextValue === '__modify_position__') {
                props.onSelectModifyPosition?.();
                return;
              }
              props.onSelectOrderType(nextValue);
            }}
            textColor={colors.text}
            mutedColor={colors.sub}
            accentColor={colors.accent}
            latencyLabel="orderTicket.orderType"
            testID="order-ticket-ios-order-type"
          />
          <View style={[styles.hairline, { backgroundColor: colors.line }]} />

          {!isPending && props.executionModeLabel ? (
            <>
              <View style={styles.row} testID="order-ticket-ios-execution-mode">
                <Text style={[styles.rowLabel, { color: colors.text }]}>{t('Execution')}</Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowValue,
                    { color: props.executionModeUnsupported ? colors.sell : colors.sub },
                  ]}
                >
                  {t(props.executionModeLabel)}
                </Text>
              </View>
              <View style={[styles.hairline, { backgroundColor: colors.line }]} />
            </>
          ) : null}

          {/* Volume: quick steps on both sides of the lot size, which can also be typed. */}
          <View style={[styles.volumeRow, compactVolume && styles.volumeRowCompact]}>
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
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  maxFontSizeMultiplier={1.25}
                  style={[styles.volumeStepText, compactVolume && styles.volumeStepTextCompact, { color: colors.accent }]}
                >
                  {step}
                </Text>
              </FastPressable>
            ))}

            <TextInput
              style={[styles.volumeInput, compactVolume && styles.volumeInputCompact, { color: colors.text }]}
              maxFontSizeMultiplier={1.25}
              accessibilityLabel={t('Volume')}
              value={props.volumeInput}
              onFocus={props.onVolumeInputFocus}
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
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  maxFontSizeMultiplier={1.25}
                  style={[styles.volumeStepText, compactVolume && styles.volumeStepTextCompact, { color: colors.accent }]}
                >
                  +{step}
                </Text>
              </FastPressable>
            ))}
          </View>

          {/* Pending order: the price the order waits for (shown in white). */}
          {isPending ? (
            <PriceRow
              label={t('Price')}
              value={props.pendingPrice}
              digits={priceDecimals}
              disabled={props.pendingFieldsDisabled}
              colors={colors}
              valueColor={colors.priceValue}
              placeholder={notSet}
              onStep={handleStepPendingPrice}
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
              valueColor={colors.priceValue}
              placeholder={notSet}
              onStep={handleStepStopLimitPrice}
              onChange={props.onPendingStopLimitPriceChange}
              onRound={roundPrice}
            />
          ) : null}

          {/* Stop Loss (shown in red) and Take Profit (shown in green). */}
          <PriceRow
            label={t('Stop Loss')}
            value={props.slPrice}
            digits={priceDecimals}
            disabled={protectionLocked}
            colors={colors}
            valueColor={colors.sl}
            placeholder={notSet}
            onStep={handleStepSl}
            onChange={props.onSlChange}
            onRound={roundPrice}
            onClear={handleClearSl}
          />
          <PriceRow
            label={t('Take Profit')}
            value={props.tpPrice}
            digits={priceDecimals}
            disabled={protectionLocked}
            colors={colors}
            valueColor={colors.tp}
            placeholder={notSet}
            onStep={handleStepTp}
            onChange={props.onTpChange}
            onRound={roundPrice}
            onClear={handleClearTp}
          />
          {protectionLocked ? (
            <Text style={[styles.note, { color: colors.sub }]} accessibilityRole="alert">
              {t(getActiveSltpUnavailableMessage())}
            </Text>
          ) : null}

          {/* Pending order: how long it stays. */}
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
                <View style={styles.expirationValueRow}>
                  <Text numberOfLines={1} style={[styles.rowValue, { color: colors.sub }]}>
                    {expirationLabel(props.timeInForce, props.expirySeconds)}
                  </Text>
                  <Ionicons
                    name={expirationOpen ? 'chevron-up' : 'chevron-down'}
                    size={15}
                    color={colors.sub}
                  />
                </View>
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
          ) : null}

          {/* Instant Execution: Deviation (points) control + optional REST-only notice. */}
          {isInstantExecution && props.onDeviationInputChange && props.onDeviationDelta ? (
            <View testID="order-ticket-ios-deviation">
              <View style={styles.row}>
                <Text numberOfLines={1} style={[styles.rowLabel, { color: colors.text }]}>
                  {t('Deviation (pts)')}
                </Text>
                <View style={styles.stepper}>
                  <FastPressable
                    onPress={() => props.onDeviationDelta?.(-5)}
                    hitSlop={8}
                    latencyLabel="orderTicket.ios.deviation.decrement"
                    accessibilityRole="button"
                    accessibilityLabel={t('Decrease Deviation')}
                    style={styles.stepperButton}
                  >
                    <Ionicons name="remove" size={24} color={colors.accent} />
                  </FastPressable>

                  <TextInput
                    value={props.deviationInput ?? '0'}
                    keyboardType="number-pad"
                    returnKeyType="done"
                    accessibilityLabel={t('Deviation (pts)')}
                    placeholder="0"
                    placeholderTextColor={colors.faint}
                    maxFontSizeMultiplier={1.25}
                    style={[styles.stepperInput, { color: colors.text }]}
                    onChangeText={props.onDeviationInputChange}
                    testID="order-ticket-ios-deviation-input"
                  />

                  <FastPressable
                    onPress={() => props.onDeviationDelta?.(5)}
                    hitSlop={8}
                    latencyLabel="orderTicket.ios.deviation.increment"
                    accessibilityRole="button"
                    accessibilityLabel={t('Increase Deviation')}
                    style={[styles.stepperButton, styles.stepperButtonEnd]}
                  >
                    <Ionicons name="add" size={24} color={colors.accent} />
                  </FastPressable>
                </View>
              </View>
              {props.instantRestBridgeWarning ? (
                <Text style={[styles.note, { color: colors.sub }]}>
                  {props.instantRestBridgeWarning}
                </Text>
              ) : null}
              <View style={[styles.hairline, { backgroundColor: colors.line }]} />
            </View>
          ) : null}

          {/* Fill Policy: single-tap inline selector across supported FOK / IOC / RETURN / BOC options. */}
          {showFillPolicy ? (
            <View testID="order-ticket-ios-fill-policy">
              <View style={styles.fillPolicyHeaderRow}>
                <Text style={[styles.fillPolicyCaption, { color: colors.sub }]}>{t('Fill Policy')}</Text>
              </View>
              <IosOptionSelector
                options={fillPolicyOptions}
                value={props.fillPolicy}
                onSelect={props.onSelectFillPolicy}
                textColor={colors.text}
                mutedColor={colors.sub}
                accentColor={colors.accent}
                latencyLabel="orderTicket.fillPolicy"
                rowStyle={styles.row}
                textStyle={styles.rowValue}
                testID="order-ticket-ios-fill-policy-options"
              />
            </View>
          ) : null}
        </View>

        {/* The live sell (left) and buy (right) prices. Self-subscribing leaf runs at 30 Hz without re-rendering the form. */}
        <LiveTicketPrices
          key={symbol}
          symbol={symbol}
          active={isActive}
          fallbackBid={props.bid}
          fallbackAsk={props.ask}
          digits={priceDecimals}
          colors={colors}
          compactPrice={compactPrice}
        />

        {/* Shown when the quote is stale or a pending order price/SL/TP violates criteria. */}
        {warningBannerMessage ? (
          <View style={[styles.warning, { borderColor: colors.sell }]} accessibilityRole="alert">
            <Ionicons name="warning-outline" size={18} color={colors.sell} />
            <Text style={[styles.warningText, { color: colors.sub }]}>{warningBannerMessage}</Text>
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
              disabled={placeButtonDisabled}
              accessibilityRole="button"
              accessibilityLabel={t(orderType)}
              accessibilityState={{ disabled: placeButtonDisabled, busy: props.pendingBusy }}
              testID="order-ticket-pending-submit"
              style={[
                styles.actionButton,
                { backgroundColor: placeButtonColor },
                placeButtonDisabled && styles.actionButtonDisabled,
              ]}
            >
              {props.pendingBusy ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.actionText}>{t(orderType)}</Text>
              )}
            </FastPressable>
          ) : isRequestExecution && props.onRequestQuote && props.onConfirmRequestQuote ? (
            activeQuotedRecord ? (
              <View style={styles.requestQuoteWrap} testID="order-ticket-ios-request-quote">
                <View style={[styles.requestQuoteBanner, { borderColor: colors.line, backgroundColor: colors.form }]}>
                  <Text style={[styles.requestQuoteMeta, { color: colors.text }]}>
                    {activeQuotedRecord.side === 'buy' ? 'BUY' : 'SELL'} · {t('Bid')} {formatBackendPrice(activeQuotedRecord.bid ?? 0, '--', priceDecimals)} / {t('Ask')} {formatBackendPrice(activeQuotedRecord.ask ?? 0, '--', priceDecimals)}
                  </Text>
                  <Text style={[styles.requestQuoteTimer, { color: requestQuoteState?.isExpired ? colors.sell : colors.sub }]}>
                    {requestQuoteState?.isExpired
                      ? t('Quote expired')
                      : `${((requestQuoteState?.remainingMs ?? 0) / 1000).toFixed(1)}s`}
                  </Text>
                </View>
                <View style={styles.actions}>
                  <FastPressable
                    onPress={() => props.onResetRequestQuote?.()}
                    disabled={Boolean(requestQuoteState?.busy)}
                    latencyLabel="orderTicket.requestQuote.reset"
                    accessibilityRole="button"
                    accessibilityLabel={t('New Quote')}
                    testID="order-ticket-request-reset-button"
                    style={[styles.actionButton, { backgroundColor: colors.placeButton }]}
                  >
                    <Text style={styles.actionText}>{t('New Quote')}</Text>
                  </FastPressable>
                  <FastPressable
                    onPress={props.onConfirmRequestQuote}
                    disabled={Boolean(requestQuoteState?.isExpired || requestQuoteState?.busy)}
                    latencyLabel="orderTicket.requestQuote.confirm"
                    accessibilityRole="button"
                    accessibilityLabel={activeQuotedRecord.side === 'buy' ? t('Confirm Buy') : t('Confirm Sell')}
                    testID="order-ticket-request-confirm-button"
                    style={[
                      styles.actionButton,
                      { backgroundColor: activeQuotedRecord.side === 'buy' ? colors.buy : colors.sell },
                      (requestQuoteState?.isExpired || requestQuoteState?.busy) && styles.actionButtonDisabled,
                    ]}
                  >
                    {requestQuoteState?.phase === 'confirming' ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.actionText}>
                        {activeQuotedRecord.side === 'buy' ? t('Confirm Buy') : t('Confirm Sell')}
                      </Text>
                    )}
                  </FastPressable>
                </View>
              </View>
            ) : (
              <>
                <FastPressable
                  onPress={() => props.onRequestQuote?.(TRADE_SIDE.sell)}
                  unstable_pressDelay={0}
                  latencyLabel="orderTicket.requestQuote.sell"
                  disabled={sellDisabled || Boolean(requestQuoteState?.busy)}
                  accessibilityRole="button"
                  accessibilityLabel={t('Request Sell Quote')}
                  testID="order-ticket-request-sell-button"
                  style={[
                    styles.actionButton,
                    { backgroundColor: colors.sell },
                    (props.tradeUnavailable || requestQuoteState?.busy) && styles.actionButtonDisabled,
                  ]}
                >
                  {requestQuoteState?.phase === 'requesting' ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.actionText}>{t('Request Sell Quote')}</Text>
                  )}
                </FastPressable>

                <FastPressable
                  onPress={() => props.onRequestQuote?.(TRADE_SIDE.buy)}
                  unstable_pressDelay={0}
                  latencyLabel="orderTicket.requestQuote.buy"
                  disabled={buyDisabled || Boolean(requestQuoteState?.busy)}
                  accessibilityRole="button"
                  accessibilityLabel={t('Request Buy Quote')}
                  testID="order-ticket-request-buy-button"
                  style={[
                    styles.actionButton,
                    { backgroundColor: colors.buy },
                    (props.tradeUnavailable || requestQuoteState?.busy) && styles.actionButtonDisabled,
                  ]}
                >
                  {requestQuoteState?.phase === 'requesting' ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Text style={styles.actionText}>{t('Request Buy Quote')}</Text>
                  )}
                </FastPressable>
              </>
            )
          ) : (
            <>
              <FastPressable
                onPress={() => props.onPlaceMarket(TRADE_SIDE.sell)}
                activateOnPressIn
                unstable_pressDelay={0}
                latencyLabel="orderTicket.exec.sell"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                disabled={sellDisabled}
                accessibilityRole="button"
                accessibilityLabel="SELL"
                accessibilityState={{ disabled: sellDisabled, busy: sellBusy }}
                testID="order-ticket-sell-market-button"
                style={[
                  styles.actionButton,
                  { backgroundColor: colors.sell },
                  sellBusy && styles.actionButtonBusy,
                  props.tradeUnavailable && styles.actionButtonDisabled,
                ]}
              >
                <Text style={styles.actionText}>{t('Sell')}</Text>
                {sellBusy ? (
                  <ActivityIndicator
                    size="small"
                    color="#FFFFFF"
                    pointerEvents="none"
                    style={styles.actionBusySpinner}
                    testID="order-ticket-sell-busy-indicator"
                  />
                ) : null}
              </FastPressable>

              <FastPressable
                onPress={() => props.onPlaceMarket(TRADE_SIDE.buy)}
                activateOnPressIn
                unstable_pressDelay={0}
                latencyLabel="orderTicket.exec.buy"
                latencyBudgetMs={CRITICAL_TRADE_ACTION_MAX_LATENCY_MS}
                disabled={buyDisabled}
                accessibilityRole="button"
                accessibilityLabel="BUY"
                accessibilityState={{ disabled: buyDisabled, busy: buyBusy }}
                testID="order-ticket-buy-market-button"
                style={[
                  styles.actionButton,
                  { backgroundColor: colors.buy },
                  buyBusy && styles.actionButtonBusy,
                  props.tradeUnavailable && styles.actionButtonDisabled,
                ]}
              >
                <Text style={styles.actionText}>{t('Buy')}</Text>
                {buyBusy ? (
                  <ActivityIndicator
                    size="small"
                    color="#FFFFFF"
                    pointerEvents="none"
                    style={styles.actionBusySpinner}
                    testID="order-ticket-buy-busy-indicator"
                  />
                ) : null}
              </FastPressable>
            </>
          )}
        </View>

        {/* Pending preview notice when pending order placement is locked. */}
        {isPending && props.pendingPlacementLocked ? (
          <Text style={[styles.attention, { color: colors.sub }]}>{t(PENDING_ORDER_PREVIEW_MESSAGE)}</Text>
        ) : null}
      </ScrollView>
    </>
  );
}, areOrderTicketIosLayoutPropsEqual);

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
  const rawDims = typeof useWindowDimensions === 'function' ? useWindowDimensions() : undefined;
  const availableWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? rawDims.width
      : 0;
  const effectiveFontScale =
    typeof rawDims?.fontScale === 'number' && Number.isFinite(rawDims.fontScale) && rawDims.fontScale > 0
      ? Math.max(1, rawDims.fontScale)
      : 1;
  const compactPrice = availableWidth > 0 && availableWidth < Math.round(335 * effectiveFontScale);
  const compactVolume = availableWidth > 0 && availableWidth < Math.round(295 * effectiveFontScale);
  const colors = resolveTicketColors(T, isDark);
  const notSet = t('not set');
  const priceText = (value: number) => splitIosTicketPrice(value > 0 ? formatBackendPrice(value) : '--');

  return (
    <>
      <TicketHeader
        symbol={symbol}
        topInset={topInset}
        isFormSheet={Platform.OS === 'ios'}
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

        <View style={[styles.volumeRow, compactVolume && styles.volumeRowCompact]}>
          {VOLUME_STEPS_DOWN.map((step) => (
            <View key={step} style={styles.volumeStep}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
                style={[styles.volumeStepText, compactVolume && styles.volumeStepTextCompact, { color: colors.accent }]}
              >
                {step}
              </Text>
            </View>
          ))}
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            maxFontSizeMultiplier={1.25}
            style={[styles.volumeInput, compactVolume && styles.volumeInputCompact, { color: colors.text }]}
          >
            {volumeLabel}
          </Text>
          {VOLUME_STEPS_UP.map((step) => (
            <View key={step} style={styles.volumeStep}>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
                style={[styles.volumeStepText, compactVolume && styles.volumeStepTextCompact, { color: colors.accent }]}
              >
                +{step}
              </Text>
            </View>
          ))}
        </View>

        {[t('Stop Loss'), t('Take Profit')].map((label) => (
          <View key={label} style={styles.row}>
            <Text maxFontSizeMultiplier={1.25} style={[styles.rowLabel, { color: colors.text }]}>{label}</Text>
            <View style={styles.stepper}>
              <View style={styles.stepperButton}>
                <Ionicons name="remove" size={24} color={colors.accent} />
              </View>
              <Text maxFontSizeMultiplier={1.25} style={[styles.stepperInput, { color: colors.faint }]}>{notSet}</Text>
              <View style={[styles.stepperButton, styles.stepperButtonEnd]}>
                <Ionicons name="add" size={24} color={colors.accent} />
              </View>
            </View>
          </View>
        ))}

        <View style={styles.row}>
          <Text maxFontSizeMultiplier={1.25} style={[styles.rowLabel, { color: colors.text }]}>{t('Fill Policy')}</Text>
          <Text maxFontSizeMultiplier={1.25} style={[styles.rowValue, { color: colors.sub }]}>{t('Immediate or Cancel')}</Text>
        </View>
      </View>

      <View style={styles.prices} pointerEvents="none">
        {[bid, ask].map((value, index) => {
          const parts = priceText(value);
          return (
            <View key={index} style={styles.bigPrice}>
              <Text maxFontSizeMultiplier={1.25} style={[styles.bigPriceLead, compactPrice && styles.bigPriceLeadCompact, { color: colors.text }]}>{parts.lead}</Text>
              {parts.big ? <Text maxFontSizeMultiplier={1.25} style={[styles.bigPriceBig, compactPrice && styles.bigPriceBigCompact, { color: colors.text }]}>{parts.big}</Text> : null}
              {parts.raised ? <Text maxFontSizeMultiplier={1.25} style={[styles.bigPriceRaised, compactPrice && styles.bigPriceRaisedCompact, { color: colors.text }]}>{parts.raised}</Text> : null}
            </View>
          );
        })}
      </View>

      <View style={styles.actions} pointerEvents="none">
        <View style={[styles.actionButton, { backgroundColor: colors.sell }]}>
          <Text style={styles.actionText}>{t('Sell')}</Text>
        </View>
        <View style={[styles.actionButton, { backgroundColor: colors.buy }]}>
          <Text style={styles.actionText}>{t('Buy')}</Text>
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
    width: '100%',
  },

  scrollContent: {
    flexGrow: 1,
    paddingBottom: 16,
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
  },

  expirationValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    columnGap: 6,
    flexShrink: 1,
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
    minHeight: 40,
    paddingVertical: 4,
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

  volumeRowCompact: {
    paddingHorizontal: 6,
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

  volumeStepTextCompact: {
    fontSize: FONT_SIZE.base,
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

  volumeInputCompact: {
    fontSize: FONT_SIZE.base,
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
    minWidth: 0,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'center',
  },

  bigPriceLead: {
    fontSize: FONT_SIZE.hero,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceLeadCompact: {
    fontSize: FONT_SIZE.title,
  },

  bigPriceBig: {
    fontSize: FONT_SIZE.displayLg,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceBigCompact: {
    fontSize: FONT_SIZE.heading,
  },

  // The small last digit sits at the top of the big digits.
  bigPriceRaised: {
    alignSelf: 'flex-start',
    marginTop: 2,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: ['tabular-nums'],
  },

  bigPriceRaisedCompact: {
    fontSize: FONT_SIZE.base,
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

  // Zero-layout-shift per-side visual cue while an order is in flight (keeps
  // repeat taps enabled and Sell/Buy labels centered without dimming).
  actionButtonBusy: {
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.72)',
  },

  actionBusySpinner: {
    position: 'absolute',
    right: 12,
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

  fillPolicyHeaderRow: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },

  fillPolicyCaption: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },

  requestQuoteWrap: {
    flex: 1,
    gap: 8,
  },

  requestQuoteBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },

  requestQuoteMeta: {
    flex: 1,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
  },

  requestQuoteTimer: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },
});
