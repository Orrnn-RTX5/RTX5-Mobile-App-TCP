// =============================================================================
// FILE: src/features/trade/PendingOrderScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Detail and edit screen for a single existing pending order (opened by tapping
// a pending order ticket on the Trade screen). Lets the trader inspect live
// Bid/Ask prices, see estimated margin & free margin telemetry, view a live
// Bid/Ask tick graph (`LiveOrderTickExecutionGraph`), adjust the order's
// Trigger Price, Stop Limit Price, Stop Loss, Take Profit, and Expiration, and
// either Save Changes or Delete (cancel) the pending order.
//
// HOW IT WORKS:
// 1. Loads the target ticket from `usePendingOrdersQuery`, verifying that the
//    active broker session scope (`accountScope`) still matches. Seeds form
//    state once from the broker order so live quote ticks never overwrite edits
//    or invent SL/TP levels when the order had none.
// 2. Renders interactive controls: order-type tabs (`Buy/Sell Limit`, `Stop`,
//    `Stop Limit`), volume stepper/hold-to-repeat + drag slider with Lots vs
//    Margin toggle, 3-column account telemetry (Margin / Balance / Free Margin),
//    `PendingOrderFields` (Trigger, Stop Limit, SL, TP, Expiration, Comment),
//    and the live tick execution graph.
// 3. On Save (`submit(false)`): rounds prices to broker tick precision, checks
//    fresh live quotes when the trigger price changed, validates all pending
//    order rules (`validatePendingOrder`), calls `modifyPendingOrder`, and
//    invalidates TanStack Query caches before returning to Trade.
// 4. On Delete (`submit(true)`): prompts with a destructive confirmation Alert
//    first, then calls `cancelPendingOrder` and navigates back only if the user
//    is still on the same screen visit (`focusVisit`) and account (`owner`).
//
// WORDS USED:
// - Pending order types:
//   - Buy/Sell Limit: Enter at a better (more favorable) price than current.
//   - Buy/Sell Stop: Enter once price breaks past a trigger level in trend.
//   - Buy/Sell Stop Limit: Once Trigger Price is hit, places a Limit order at
//     the Stop Limit Price.
// - Lot / Margin / Free Margin: Trade size (`lots`), collateral required to
//   open it (`margin`), and remaining available account funds (`freeMargin`).
// - SL / TP: Stop Loss and Take Profit automatic exit prices.
// - Time in Force (`GTC` / `DAY` / `GTD`): Expiration rule for the pending order.
// - Investor read-only session: View-only login; disables Save and Delete.
// =============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import Svg, { Path } from 'react-native-svg';
import { usePendingOrdersQuery } from '../../query/pendingOrders';
import { useAccountSummary } from '../../query/account';
import { useActiveBrokerQuerySession, invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import { captureActiveBrokerSessionOwnerStamp, isActiveBrokerSessionOwnerStampCurrent } from '../../state/activeBrokerSession';
import { useInstrumentMeta } from '../../query/instruments';
import { useExecutableQuote } from '../quotes/useExecutableQuote';
import { useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { cancelPendingOrder, modifyPendingOrder } from '../../api/orders/pendingOrders';
import { isStopLimitPendingType, pendingExpiry, pendingPriceRulesReady, roundPendingPrice, validatePendingOrder, type PendingTimeInForce } from '../../domain/pendingOrders';
import { PendingOrderFields } from './PendingOrderFields';
import { LiveOrderTickExecutionGraph } from './OrderTickExecutionGraph';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { blockInvestorTradeAction, useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { useAppForeground } from '../../hooks/useAppForeground';
import { classifyTradingError } from '../../api/tradingErrors';
import { safeRouterBack } from '../../utils/navigation';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Defer mounting the below-fold live SVG execution graph by 350 ms after first frame so
// opening PendingOrderScreen paints controls immediately without synchronous SVG path layout.
const PENDING_ORDER_EXECUTION_GRAPH_MOUNT_DELAY_MS = 350;

// All six supported pending order types shown in the horizontal pill bar at the top of the screen.
const PENDING_ORDER_TABS: ReadonlyArray<{ key: string; label: string; isBuy: boolean }> = [
  { key: 'buy_limit', label: 'Buy Limit', isBuy: true },
  { key: 'sell_limit', label: 'Sell Limit', isBuy: false },
  { key: 'buy_stop', label: 'Buy Stop', isBuy: true },
  { key: 'sell_stop', label: 'Sell Stop', isBuy: false },
  { key: 'buy_stop_limit', label: 'Buy Stop Limit', isBuy: true },
  { key: 'sell_stop_limit', label: 'Sell Stop Limit', isBuy: false },
];

// Moves Stop Limit tabs near the front when editing a Stop Limit order so the active tab is immediately visible without scrolling.
function getOrderedPendingTabs(activeType?: string) {
  if (!activeType) return PENDING_ORDER_TABS;
  const idx = PENDING_ORDER_TABS.findIndex(tab => tab.key === activeType);
  if (idx <= 3) return PENDING_ORDER_TABS;
  const active = PENDING_ORDER_TABS[idx];

  return [
    PENDING_ORDER_TABS[0],
    active,
    ...PENDING_ORDER_TABS.slice(1).filter(tab => tab.key !== activeType),
  ];
}

// Converts a broker ticker symbol (such as XAUUSD or EURUSD) into a human-friendly instrument subtitle.
function resolveSymbolSubtitle(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (clean.startsWith('XAUUSD')) return 'Gold / US Dollar';
  if (clean.startsWith('XAGUSD')) return 'Silver / US Dollar';
  if (clean.startsWith('EURUSD')) return 'Euro / US Dollar';
  if (clean.startsWith('GBPUSD')) return 'British Pound / US Dollar';
  if (clean.startsWith('USDJPY')) return 'US Dollar / Japanese Yen';
  if (clean.startsWith('BTCUSD')) return 'Bitcoin / US Dollar';
  if (clean.startsWith('ETHUSD')) return 'Ethereum / US Dollar';
  if (clean.length === 6) return `${clean.slice(0, 3)} / ${clean.slice(3, 6)}`;

  return clean;
}

// Returns units per 1.00 lot (from broker metadata when loaded, or standard defaults like 100 oz Gold / 100,000 FX units) for margin math.
function resolveContractSize(symbol: string, metaContractSize?: number): number {
  if (typeof metaContractSize === 'number' && Number.isFinite(metaContractSize) && metaContractSize > 0) {
    return metaContractSize;
  }

  const clean = symbol.trim().toUpperCase();
  if (clean.startsWith('XAU')) return 100;
  if (clean.startsWith('XAG')) return 5000;
  if (clean.startsWith('BTC') || clean.startsWith('ETH')) return 1;

  return 100000;
}

// Main screen for viewing, editing (Trigger Price, Stop Limit, SL/TP, Expiration), or deleting an existing pending order.
export function PendingOrderScreen() {
  const params = useLocalSearchParams<{ ticket: string; accountScope?: string }>();
  const T = useTheme() as Record<string, any>;
  const isDark = useIsDarkTheme();
  const bgColor = T.bg ?? '#121212';
  const panelColor = T.glass2 ?? '#1E1E1E';
  const softColor = T.glass1 ?? '#141414';
  const borderColor = T.border ?? 'rgba(255,255,255,0.09)';
  const textColor = T.text ?? '#F8FAFC';
  const textSub = T.textSub ?? 'rgba(235,235,245,0.72)';
  const textMuted = T.textMuted ?? 'rgba(235,235,245,0.48)';
  const buyColor = T.trading?.buy?.primary ?? T.accent ?? '#3B82F6';
  const sellColor = T.trading?.sell?.primary ?? T.down ?? '#EF4444';
  const accentColor = T.accent ?? '#3B82F6';

  // Track screen focus visits so an in-flight Save/Delete that finishes after leaving this screen never pops the next route.
  const insets = useSafeAreaInsets();
  const rawDims = typeof useWindowDimensions === 'function' ? useWindowDimensions() : undefined;
  const measuredWindowWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? rawDims.width
      : 0;
  const fontScale =
    typeof rawDims?.fontScale === 'number' && Number.isFinite(rawDims.fontScale) && rawDims.fontScale > 0
      ? Math.max(1, rawDims.fontScale)
      : 1;
  const [volumeCardWidth, setVolumeCardWidth] = useState(0);
  const horizontalInsetPadding = Math.max(14, insets.left + 8) + Math.max(14, insets.right + 8);
  const availableWidth =
    volumeCardWidth > 0
      ? volumeCardWidth
      : measuredWindowWidth > 0
        ? Math.max(0, measuredWindowWidth - horizontalInsetPadding)
        : 0;
  const isNarrow = availableWidth > 0 && availableWidth < Math.round(310 * fontScale);
  const compactVolume = availableWidth > 0 && availableWidth < Math.round(270 * fontScale);
  const focused = useIsFocused();
  const appForeground = useAppForeground();
  const navigation = useNavigation();
  const focusVisit = useRef(0);
  const backNavigationStarted = useRef(false);
  useFocusEffect(useCallback(() => {
    backNavigationStarted.current = false;
    focusVisit.current += 1;

    // Leaving and returning must not revive an earlier request's navigation.
    return () => { focusVisit.current += 1; };
  }, []));

  useEffect(() => navigation.addListener('beforeRemove', () => {
    // Native Back can remove this route before focus changes. Invalidate any
    // pending Save/Delete completion at the start of that removal as well.
    backNavigationStarted.current = true;
    focusVisit.current += 1;
  }), [navigation]);

  // Navigates back to Trade once, invalidating any pending network completion callbacks for this visit.
  const handleBack = useCallback(() => {
    if (!navigation.isFocused() || backNavigationStarted.current) return;
    backNavigationStarted.current = true;

    // Invalidate callbacks now: the native stack can report focus until the
    // pop finishes, and a completed request must not pop the destination too.
    focusVisit.current += 1;

    // The screen navigator binds Back to this route. Expo's global router.back
    // queues an unscoped action that may run after the active route changes.
    safeRouterBack({
      canGoBack: () => navigation.canGoBack(),
      back: () => navigation.goBack(),
      replace: href => router.replace(href),
    }, '/(tabs)/trade');
  }, [navigation]);

  // Verify the active broker account matches the account this screen was opened for, then load the order, specs, and live Bid/Ask quotes.
  const session = useActiveBrokerQuerySession();
  const initialScope = useRef(params.accountScope ?? session?.cacheNamespace);
  const scopeCurrent = Boolean(session && initialScope.current === session.cacheNamespace);
  const { data: orders, isError, refetch } = usePendingOrdersQuery(focused && scopeCurrent);
  const { data: accountSummary } = useAccountSummary(
    session?.accountLogin ? String(session.accountLogin) : undefined,
    { enabled: focused && scopeCurrent },
  );

  const order = scopeCurrent ? orders.find(row => String(row.ticket) === params.ticket) : undefined;
  const { data: meta } = useInstrumentMeta(order?.symbol ?? '', focused && scopeCurrent);
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();
  // Use a single throttled live quote subscription (`useExecutableQuote` already reads the live symbol stream)
  // at 100ms (10Hz, matching LiveOrderTickExecutionGraph's capped commit cadence) while the Bid/Ask card leaf
  // self-subscribes inside PendingOrderFields at 66ms and submit always re-checks getCurrentAvailability().
  const { quote, getCurrentAvailability } = useExecutableQuote(
    order?.symbol ?? '',
    focused && scopeCurrent,
    100,
  );
  const displayBid = quote?.bid;
  const displayAsk = quote?.ask;
  const displayTickTimestamp =
    quote?.feedTickAt ??
    quote?.lastTickAt ??
    quote?.lastReceivedAt ??
    null;

  // Editable form state (trigger price, stop limit price, SL/TP, lot volume, expiration) and drag/hold refs.
  const queryClient = useQueryClient();
  const investorReadOnly = useInvestorReadOnlySession();
  const [price, setPrice] = useState(0);
  const [priceLimit, setPriceLimit] = useState(0);
  const [sl, setSl] = useState(0);
  const [tp, setTp] = useState(0);
  const [selectedType, setSelectedType] = useState<string>('');
  const [tradeVolume, setTradeVolume] = useState<number>(0.01);
  const [volumeDisplayMode, setVolumeDisplayMode] = useState<'lots' | 'margin'>('lots');
  const [sliderDragging, setSliderDragging] = useState(false);
  const [sliderDragRatio, setSliderDragRatio] = useState<number | null>(null);
  const [sliderTrackWidth, setSliderTrackWidth] = useState(0);
  const sliderWidthRef = useRef(0);
  const sliderRafRef = useRef<number | null>(null);
  const pendingRatioRef = useRef<number | null>(null);
  const lastSteppedVolRef = useRef<number>(0.01);

  const resetSliderDrag = useCallback(() => {
    if (sliderRafRef.current !== null) {
      cancelAnimationFrame(sliderRafRef.current);
      sliderRafRef.current = null;
    }

    pendingRatioRef.current = null;
    setSliderDragging(false);
    setSliderDragRatio(null);
  }, []);

  // Ensure an OS interruption (iOS inactive/background) or screen blur mid-slider-drag
  // never leaves `scrollEnabled={!sliderDragging}` permanently locked to false.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      resetSliderDrag();
    }
  }), [resetSliderDrag]);

  useEffect(() => {
    if (!focused) {
      resetSliderDrag();
    }
    return resetSliderDrag;
  }, [focused, resetSliderDrag]);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [timeInForce, setTimeInForce] = useState<PendingTimeInForce>('GTC');
  const [expiry, setExpiry] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const submitLock = useRef(false);
  const [error, setError] = useState('');
  const seeded = useRef(false);

  // Gate below-fold LiveOrderTickExecutionGraph behind a post-first-frame + 350 ms settle flag
  // (matching ModifyPositionScreen's deferred graph pattern) so Frame 1 paints immediately.
  const [executionGraphReady, setExecutionGraphReady] = useState(false);
  useEffect(() => {
    if (!focused || !scopeCurrent) {
      setExecutionGraphReady(false);
      return;
    }
    if (typeof setTimeout !== 'function') {
      setExecutionGraphReady(true);
      return;
    }
    let cancelled = false;
    let frameId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const armTimer = () => {
      if (cancelled) return;
      timerId = setTimeout(() => {
        timerId = null;
        if (!cancelled) {
          setExecutionGraphReady(true);
        }
      }, PENDING_ORDER_EXECUTION_GRAPH_MOUNT_DELAY_MS);
    };
    if (typeof requestAnimationFrame === 'function') {
      frameId = requestAnimationFrame(() => {
        frameId = null;
        armTimer();
      });
    } else {
      armTimer();
    }
    return () => {
      cancelled = true;
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId);
      }
      if (timerId !== null && typeof clearTimeout === 'function') {
        clearTimeout(timerId);
      }
    };
  }, [focused, scopeCurrent]);

  // Seed form fields exactly once from the broker's order record so subsequent background refreshes never erase user edits.
  useEffect(() => {
    if (!order || seeded.current) return;
    seeded.current = true;
    setSelectedType(order.type);
    setTradeVolume(Number(order.volume) > 0 ? Number(order.volume) : 0.01);
    setPrice(Number(order.price)); setPriceLimit(Number(order.priceLimit ?? 0));
    setTimeInForce(order.timeInForce ?? 'GTC'); setExpiry(order.expiry ?? null);

    // Editing an existing order must preserve its saved protection levels.
    // An absent level stays blank; market quotes never seed protection.
    setSl(Number(order.sl ?? 0)); setTp(Number(order.tp ?? 0));
  }, [order]);

  // Validates price rules and account ownership, then sends either a Cancel (delete) or Modify request to the broker.
  // Memoize `rules` and `handleExpiration` so memoized `PendingPriceField` and `PendingExpirationPicker`
  // (and its 42-day Calendar) do not re-render on every incoming Bid/Ask tick.
  const rules = useMemo(
    () => ({ digits: meta?.digits, tickSize: meta?.tickSize, stopsLevel: meta?.stopsLevel }),
    [meta?.digits, meta?.stopsLevel, meta?.tickSize],
  );
  const handleExpiration = useCallback((mode: PendingTimeInForce, timestamp: number | null) => {
    setTimeInForce(mode);
    setExpiry(timestamp);
  }, []);

  const initialPrice = order ? Number(order.price) : 0;
  const initialPriceLimit = order && isStopLimitPendingType(order.type) ? Number(order.priceLimit ?? 0) : 0;
  const initialSl = order ? Number(order.sl ?? 0) : 0;
  const initialTp = order ? Number(order.tp ?? 0) : 0;
  const initialTimeInForce: PendingTimeInForce = order?.timeInForce ?? 'GTC';
  const initialExpiry = order?.expiry ?? null;
  const expirationDirty = Boolean(
    order && (timeInForce !== initialTimeInForce || expiry !== initialExpiry),
  );
  const isDirty = Boolean(
    order && (
      price !== initialPrice
      || (isStopLimitPendingType(order.type) && priceLimit !== initialPriceLimit)
      || sl !== initialSl
      || tp !== initialTp
      || expirationDirty
    ),
  );

  // Split input-cadence structural/rounding/expiration validation from live-quote trigger checks
  // so editing SL, TP, or Expiration skips quote-driven re-validation on every Bid/Ask tick.
  const structuralValidation = useMemo(() => {
    if (!order || !isDirty) {
      return {
        skip: true as const,
        earlyError: null as string | null,
        changesTrigger: false,
        roundedPrice: 0,
        roundedLimit: 0,
        roundedSl: null as number | null,
        roundedTp: null as number | null,
        expirationError: null as string | null,
      };
    }
    if (!pendingPriceRulesReady(rules)) {
      return {
        skip: true as const,
        earlyError: 'Wait for the symbol price precision and stop distance to load.',
        changesTrigger: false,
        roundedPrice: 0,
        roundedLimit: 0,
        roundedSl: null as number | null,
        roundedTp: null as number | null,
        expirationError: null as string | null,
      };
    }
    const roundedPrice = roundPendingPrice(price, rules);
    const roundedLimit = priceLimit > 0 ? roundPendingPrice(priceLimit, rules) : 0;
    const roundedSl = sl > 0 ? roundPendingPrice(sl, rules) : null;
    const roundedTp = tp > 0 ? roundPendingPrice(tp, rules) : null;
    const changesTrigger = roundedPrice !== Number(order.price);
    let expirationError: string | null = null;
    if (expirationDirty) {
      try {
        pendingExpiry(timeInForce, expiry);
      } catch (err) {
        expirationError = (err as Error).message;
      }
    }
    // When trigger price is unchanged, validatePendingOrder does not depend on live Bid/Ask.
    if (!changesTrigger) {
      const staticPriceError = validatePendingOrder({
        ...rules,
        type: order.type,
        price: roundedPrice,
        priceLimit: roundedLimit,
        sl: roundedSl,
        tp: roundedTp,
        bid: undefined,
        ask: undefined,
        validateTrigger: false,
      });
      return {
        skip: true as const,
        earlyError: staticPriceError ?? expirationError,
        changesTrigger: false,
        roundedPrice,
        roundedLimit,
        roundedSl,
        roundedTp,
        expirationError,
      };
    }
    return {
      skip: false as const,
      earlyError: null as string | null,
      changesTrigger: true,
      roundedPrice,
      roundedLimit,
      roundedSl,
      roundedTp,
      expirationError,
    };
  }, [order, isDirty, rules, price, priceLimit, sl, tp, expirationDirty, timeInForce, expiry]);

  const liveTriggerBid = structuralValidation.changesTrigger ? displayBid : undefined;
  const liveTriggerAsk = structuralValidation.changesTrigger ? displayAsk : undefined;

  const formValidationError = useMemo((): string | null => {
    if (structuralValidation.skip || !order) {
      return structuralValidation.earlyError;
    }
    const quoteState = getCurrentAvailability();
    if (!quoteState.allowed) {
      return 'Wait for a fresh live Bid/Ask quote before changing the trigger price.';
    }
    const priceError = validatePendingOrder({
      ...rules,
      type: order.type,
      price: structuralValidation.roundedPrice,
      priceLimit: structuralValidation.roundedLimit,
      sl: structuralValidation.roundedSl,
      tp: structuralValidation.roundedTp,
      bid: quoteState.bid,
      ask: quoteState.ask,
      validateTrigger: true,
    });
    if (priceError) return priceError;
    return structuralValidation.expirationError;
  }, [structuralValidation, order, rules, getCurrentAvailability, liveTriggerBid, liveTriggerAsk]);

  const submit = async (cancel: boolean) => {
    // Guard 1: Ensure screen is still active, no duplicate submission is running, account matches, and login is not read-only.
    if (!navigation.isFocused() || backNavigationStarted.current || !order || busy || submitLock.current || !scopeCurrent || blockInvestorTradeAction()) return;
    const visit = focusVisit.current;
    const ownsScreen = () => navigation.isFocused() && focusVisit.current === visit;
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner || owner.cacheNamespace !== initialScope.current || Number(owner.accountLogin) !== order.accountLogin) return;

    // Guard 2: Round all prices to symbol tick precision and verify trigger/SL/TP distance rules when saving edits.
    const roundedPrice = roundPendingPrice(price, rules);
    const roundedLimit = priceLimit > 0 ? roundPendingPrice(priceLimit, rules) : 0;
    const roundedSl = sl > 0 ? roundPendingPrice(sl, rules) : null;
    const roundedTp = tp > 0 ? roundPendingPrice(tp, rules) : null;
    let resolvedExpiry: number | null | undefined;
    if (!cancel) {
      if (!pendingPriceRulesReady(rules)) { setError('Wait for the symbol price precision and stop distance to load.'); return; }
      const quoteState = getCurrentAvailability();
      const changesTrigger = roundedPrice !== Number(order.price);
      if (changesTrigger && !quoteState.allowed) { setError('Wait for a fresh live Bid/Ask quote before changing the trigger price.'); return; }
      const validation = validatePendingOrder({
        ...rules, type: order.type, price: roundedPrice, priceLimit: roundedLimit,
        sl: roundedSl, tp: roundedTp, bid: quoteState.allowed ? quoteState.bid : undefined,
        ask: quoteState.allowed ? quoteState.ask : undefined, validateTrigger: changesTrigger
      });

      if (validation) { setError(validation); return; }
      if (expirationDirty) {
        try {
          resolvedExpiry = pendingExpiry(timeInForce, expiry);
        } catch (err) {
          setError((err as Error).message);
          return;
        }
      }
    }

    // Step 3: Send the broker request, invalidate cached pending-order queries on success, and pop back to Trade.
    submitLock.current = true;
    setError(''); setBusy(true);
    try {
      if (cancel) await cancelPendingOrder(order.ticket);
      else {
        const rawVersion = typeof order.stateVersion === 'string' ? order.stateVersion.trim() : '';
        const expectedVersion = /^[1-9]\d*$/.test(rawVersion) ? rawVersion : undefined;
        await modifyPendingOrder(order.ticket, {
          price: roundedPrice,
          ...(isStopLimitPendingType(order.type) ? { price_limit: roundedLimit } : {}),
          sl: roundedSl,
          tp: roundedTp,
          ...(expirationDirty ? { time_in_force: timeInForce, expiry: resolvedExpiry } : {}),
          ...(expectedVersion !== undefined ? { expected_version: expectedVersion } : {}),
        });
      }

      if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
      void invalidateSessionQueryRoots(queryClient, owner.cacheNamespace, ['pendingOrders', 'ordersByLogin', 'accountOrders']);
      if (ownsScreen()) handleBack();
    } catch (failure) {
      if (ownsScreen() && isActiveBrokerSessionOwnerStampCurrent(owner)) {
        setError(classifyTradingError(failure, { action: cancel ? 'cancel-pending-order' : 'place-order' }).message);
      }
    } finally { submitLock.current = false; setBusy(false); }
  };

  // Compute live account telemetry: estimated Margin = (contractSize * price / leverage) * lots, Max affordable lots, and slider position.
  const activeOrderType = selectedType || order?.type || 'buy_limit';
  const slEnabled = sl > 0;
  const tpEnabled = tp > 0;
  const orderedTabs = useMemo(() => getOrderedPendingTabs(order?.type), [order?.type]);
  const symbolFullName = useMemo(
    () => (order ? resolveSymbolSubtitle(order.symbol) : ''),
    [order?.symbol],
  );
  const telemetryRefPrice = price > 0 ? price : Number(displayAsk || displayBid || order?.price || 0);
  const metaContractSize = (meta as { contractSize?: number } | undefined)?.contractSize;
  const {
    accountCurrency,
    accountBalance,
    accountFreeMargin,
    effectiveVolume,
    marginEstimate,
    maxLotsEstimate,
    isMarginMode,
    primaryVolumeDisplay,
    volumeSliderRatio,
  } = useMemo(() => {
    const currency = (accountSummary as { currency?: string } | undefined)?.currency || 'USD';
    const balance = Number((accountSummary as { balance?: number } | undefined)?.balance ?? 0);
    const freeMargin = Number(
      (accountSummary as { freeMargin?: number; free_margin?: number } | undefined)?.freeMargin
      ?? (accountSummary as { free_margin?: number } | undefined)?.free_margin
      ?? 0,
    );
    const lev = Number((accountSummary as { leverage?: number } | undefined)?.leverage || 100);
    const cSize = order ? resolveContractSize(order.symbol, metaContractSize) : 100;
    const effVol = tradeVolume > 0 ? tradeVolume : Number(order?.volume ?? 0.01);
    const mPerLot = telemetryRefPrice > 0 && lev > 0 ? (cSize * telemetryRefPrice) / lev : 0;
    const mEst = order && mPerLot > 0 ? effVol * mPerLot : 0;
    const maxLots = mPerLot > 0 && freeMargin > 0
      ? Math.max(0.01, Math.floor((freeMargin / mPerLot) * 100) / 100)
      : 100;
    const marginMode = volumeDisplayMode === 'margin';
    const primaryDisplay = marginMode ? mEst.toFixed(2) : effVol.toFixed(2);
    const sliderMin = 0.01;
    const sliderMax = 1.0;
    const computedRatio = Math.min(
      1,
      Math.max(0, (effVol - sliderMin) / Math.max(0.01, sliderMax - sliderMin)),
    );
    return {
      accountCurrency: currency,
      accountBalance: balance,
      accountFreeMargin: freeMargin,
      effectiveVolume: effVol,
      marginEstimate: mEst,
      maxLotsEstimate: maxLots,
      isMarginMode: marginMode,
      primaryVolumeDisplay: primaryDisplay,
      volumeSliderRatio: sliderDragRatio !== null ? sliderDragRatio : computedRatio,
    };
  }, [
    accountSummary,
    order,
    metaContractSize,
    telemetryRefPrice,
    tradeVolume,
    volumeDisplayMode,
    sliderDragRatio,
  ]);
  const sliderMinVolume = 0.01;
  const sliderMaxVolume = 1.0;

  // Stops any active long-press auto-repeat timer on the volume - / + buttons.
  const stopVolumeHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    if (holdIntervalRef.current) {
      clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
  }, []);

  // Clean up hold timers and animation frame callbacks if the user leaves this screen mid-drag.
  useEffect(() => () => {
    stopVolumeHold();
    if (sliderRafRef.current !== null) {
      cancelAnimationFrame(sliderRafRef.current);
      sliderRafRef.current = null;
    }
  }, [stopVolumeHold]);

  // Stop any active 45ms volume hold interval on OS suspend/background or screen blur
  // so a swallowed press-out never leaves a JS interval spinning in the background.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      stopVolumeHold();
    }
  }), [stopVolumeHold]);

  useEffect(() => {
    if (!focused) {
      stopVolumeHold();
    }
  }, [focused, stopVolumeHold]);

  // Adjusts the displayed lot volume up or down by one step, clamped safely between 0.01 and 100 lots.
  const stepVolumeBy = useCallback((direction: -1 | 1, stepAmount = 0.01) => {
    setTradeVolume(prev => {
      const base = prev > 0 ? prev : 0.01;
      const next = Math.max(0.01, Math.min(100, Math.round((base + direction * stepAmount) * 100) / 100));
      lastSteppedVolRef.current = next;

      return next;
    });
  }, []);

  // Steps volume once immediately on press, then accelerates the step size smoothly while the button stays held down.
  const startVolumeHold = useCallback((direction: -1 | 1) => {
    stopVolumeHold();
    stepVolumeBy(direction, 0.01);
    let ticks = 0;
    holdTimerRef.current = setTimeout(() => {
      holdIntervalRef.current = setInterval(() => {
        ticks += 1;
        const stepSize = ticks > 18 ? 0.05 : ticks > 8 ? 0.02 : 0.01;
        stepVolumeBy(direction, stepSize);
      }, 45);
    }, 220);
  }, [stepVolumeBy, stopVolumeHold]);

  // Converts horizontal finger touch position along the slider track into a rounded lot volume (throttled to screen refresh frames).
  const updateVolumeFromSliderX = useCallback((locationX: number, immediate = false) => {
    const width = sliderWidthRef.current;
    if (width <= 0) return;
    const usable = Math.max(1, width - 24);
    const ratio = Math.min(1, Math.max(0, (locationX - 12) / usable));
    pendingRatioRef.current = ratio;
    const raw = sliderMinVolume + ratio * (sliderMaxVolume - sliderMinVolume);
    const stepped = Math.max(0.01, Math.round(raw * 100) / 100);

    if (immediate) {
      if (sliderRafRef.current !== null) {
        cancelAnimationFrame(sliderRafRef.current);
        sliderRafRef.current = null;
      }

      setSliderDragRatio(ratio);
      lastSteppedVolRef.current = stepped;
      setTradeVolume(stepped);

      return;
    }

    if (Math.abs(stepped - lastSteppedVolRef.current) >= 0.005) {
      lastSteppedVolRef.current = stepped;
      setTradeVolume(stepped);
    }

    if (sliderRafRef.current === null) {
      sliderRafRef.current = requestAnimationFrame(() => {
        sliderRafRef.current = null;
        if (pendingRatioRef.current !== null) {
          setSliderDragRatio(pendingRatioRef.current);
        }
      });
    }
  }, []);

  return <Screen noBottomInset>
    <Stack.Screen options={{ headerShown: false }} />

    {/* Top Navigation Header */}
    <View style={[
      styles.header,
      {
        paddingTop: Math.max(0, insets.top) + 4,
        paddingLeft: Math.max(14, insets.left + 8),
        paddingRight: Math.max(14, insets.right + 8),
        borderBottomColor: borderColor,
        backgroundColor: bgColor,
      },
    ]}>
      <FastPressable onPress={handleBack}
        accessibilityRole="button" accessibilityLabel="Back" latencyLabel="pendingOrder.back" hitSlop={16}
        unstable_pressDelay={0} style={[styles.backBtn, { backgroundColor: panelColor, borderColor: borderColor }]}>
        <Svg width={18} height={18} viewBox="0 0 24 24" pointerEvents="none">
          <Path d="M19 12H5M12 5l-7 7 7 7" fill="none" stroke={textColor}
            strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </FastPressable>
      <Text accessibilityRole="header" numberOfLines={1} style={[styles.headerTitle, { color: textColor }]}>
        {`Pending Order #${params.ticket}`}
      </Text>
    </View>

    <ScrollView
      style={[styles.scroll, { backgroundColor: bgColor }]}
      scrollEnabled={!sliderDragging}
      keyboardShouldPersistTaps="always"
      canCancelContentTouches={Platform.OS === 'ios'}
      onScrollBeginDrag={iosScrollPauseHandlers.onScrollBeginDrag}
      onScrollEndDrag={iosScrollPauseHandlers.onScrollEndDrag}
      onMomentumScrollBegin={iosScrollPauseHandlers.onMomentumScrollBegin}
      onMomentumScrollEnd={iosScrollPauseHandlers.onMomentumScrollEnd}
      automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        paddingLeft: Math.max(14, insets.left + 8),
        paddingRight: Math.max(14, insets.right + 8),
        paddingTop: 8,
        paddingBottom: Math.max(16, insets.bottom + 10),
        gap: 8,
      }}
    >
      {/* Show guard cards if the user switched accounts or the pending order already filled/cancelled; otherwise render the full editor. */}
      {!scopeCurrent ? (
        <View style={[styles.stateCard, { backgroundColor: panelColor, borderColor: borderColor }]}>
          <Text style={[styles.stateTitle, { color: textColor }]}>
            The active account changed. Open this order from the current account.
          </Text>
        </View>
      ) : !order ? (
        <View style={[styles.stateCard, { backgroundColor: panelColor, borderColor: borderColor, gap: 12 }]}>
          <Text style={[styles.stateTitle, { color: textColor }]}>
            {isError ? 'Could not load pending orders.' : (error || 'Order is no longer pending.')}
          </Text>
          <FastPressable
            onPress={() => { void refetch(); }}
            style={[styles.refreshBtn, { borderColor: accentColor }]}
          >
            <Text style={{ color: accentColor, fontWeight: FONT_WEIGHT.uiSemibold, fontSize: FONT_SIZE.md }}>Refresh</Text>
          </FastPressable>
        </View>
      ) : <>
        {/* Symbol & SL/TP Quick Chips Header */}
        <View style={styles.symbolHeaderRow}>
          <View style={styles.symbolTitleBlock}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[styles.symbolTitleText, { color: buyColor }]} numberOfLines={1}>
                {order.symbol}
              </Text>
              <Svg width={12} height={12} viewBox="0 0 24 24" pointerEvents="none">
                <Path d="M6 9l6 6 6-6" fill="none" stroke={textMuted} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </View>
            <Text style={[styles.symbolMetaText, { color: textMuted }]} numberOfLines={1}>
              {symbolFullName}
            </Text>
          </View>
          <View style={styles.quickChipRow}>
            <View style={[
              styles.quickChip,
              {
                borderColor: slEnabled ? '#EF4444' : borderColor,
                backgroundColor: slEnabled ? '#EF4444' : panelColor,
              },
            ]}>
              <Text maxFontSizeMultiplier={1.25} style={[styles.quickChipText, { color: slEnabled ? '#FFFFFF' : textSub }]}>SL</Text>
            </View>
            <View style={[
              styles.quickChip,
              {
                borderColor: tpEnabled ? buyColor : borderColor,
                backgroundColor: tpEnabled ? buyColor : panelColor,
              },
            ]}>
              <Text maxFontSizeMultiplier={1.25} style={[styles.quickChipText, { color: tpEnabled ? '#FFFFFF' : textSub }]}>TP</Text>
            </View>
          </View>
        </View>

        {/* Pending Order Type Tabs (Buy Limit, Sell Limit, Buy Stop, Sell Stop, Buy Stop Limit, Sell Stop Limit) */}
        <ScrollView
          horizontal
          nestedScrollEnabled
          directionalLockEnabled
          {...({ delaysContentTouches: false } as Record<string, unknown>)}
          canCancelContentTouches={Platform.OS === 'ios'}
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
        >
          {orderedTabs.map(tab => {
            const active = tab.key === activeOrderType;
            const activeBorder = tab.isBuy ? 'rgba(59, 130, 246, 0.55)' : 'rgba(239, 68, 68, 0.55)';
            const activeBg = tab.isBuy ? 'rgba(59, 130, 246, 0.14)' : 'rgba(239, 68, 68, 0.14)';
            const activeText = tab.isBuy
              ? (isDark ? '#60A5FA' : buyColor)
              : (isDark ? '#F87171' : sellColor);

            return (
              <FastPressable
                key={tab.key}
                disabled={true}
                accessibilityState={{ selected: active, disabled: true }}
                style={[
                  styles.orderTypeTab,
                  {
                    borderColor: active ? activeBorder : borderColor,
                    backgroundColor: active ? activeBg : panelColor,
                    opacity: active ? 1 : 0.45,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: active ? activeText : textSub,
                    fontSize: FONT_SIZE.sm,
                    fontWeight: active ? FONT_WEIGHT.uiSemibold : FONT_WEIGHT.medium,
                  }}
                >
                  {tab.label}
                </Text>
              </FastPressable>
            );
          })}
        </ScrollView>

        {/* Spaced Volume, Slider & Account Telemetry Cards (type & volume are immutable on PUT /orders/pending/{ticket}). */}
        <View style={{ gap: 8 }}>
          <View
            onLayout={(event) => {
              const nextWidth = Math.round(event.nativeEvent.layout.width);
              if (nextWidth > 0) {
                setVolumeCardWidth((current) => (current === nextWidth ? current : nextWidth));
              }
            }}
            style={[styles.volumeContainer, { backgroundColor: panelColor, borderColor: borderColor, minHeight: 46 }]}
          >
            <View style={[styles.volumeTopRow, compactVolume && styles.volumeTopRowCompact, { minHeight: 46 }]}>
              <View style={[styles.volumeLeftSide, isNarrow && styles.volumeLeftSideNarrow]}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.volumeLabel, { color: textMuted }]}>Volume</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                  <View style={[styles.volumeStepperCapsule, compactVolume && styles.volumeStepperCapsuleCompact, { backgroundColor: softColor, borderColor: borderColor, opacity: 0.7 }]}>
                    <FastPressable
                      disabled={true}
                      accessibilityState={{ disabled: true }}
                      accessibilityLabel="Decrease Volume"
                      style={[styles.volumeStepBtn, compactVolume && styles.volumeStepBtnCompact, { borderRightWidth: 1, borderRightColor: borderColor, opacity: 0.45 }]}
                    >
                      <Text maxFontSizeMultiplier={1.25} style={{ color: textSub, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 17 }}>−</Text>
                    </FastPressable>
                    <View style={[styles.volumeValueCenter, compactVolume && styles.volumeValueCenterCompact]}>
                      <Text
                        style={[styles.volumeValueText, { color: textColor }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        maxFontSizeMultiplier={1.25}
                      >
                        {primaryVolumeDisplay}
                      </Text>
                    </View>
                    <FastPressable
                      disabled={true}
                      accessibilityState={{ disabled: true }}
                      accessibilityLabel="Increase Volume"
                      style={[styles.volumeStepBtn, compactVolume && styles.volumeStepBtnCompact, { borderLeftWidth: 1, borderLeftColor: borderColor, opacity: 0.45 }]}
                    >
                      <Text maxFontSizeMultiplier={1.25} style={{ color: textSub, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 17 }}>+</Text>
                    </FastPressable>
                  </View>
                </View>
              </View>
              <View style={[styles.volumeDivider, { backgroundColor: borderColor }]} />
              <FastPressable
                disabled={busy || investorReadOnly}
                onPress={() => setVolumeDisplayMode(prev => (prev === 'lots' ? 'margin' : 'lots'))}
                style={[styles.volumeRightSide, isNarrow && styles.volumeRightSideNarrow]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.78}
                  maxFontSizeMultiplier={1.25}
                  style={[styles.volumeUnitText, { color: textColor }]}
                >
                  {isMarginMode ? 'Margin' : 'Lots'}
                </Text>
                <View style={[styles.chevronBox, { backgroundColor: softColor, borderColor: borderColor }]}>
                  <Svg width={10} height={14} viewBox="0 0 10 14" pointerEvents="none">
                    <Path d="M2 5l3-3 3 3M2 9l3 3 3-3" fill="none" stroke={textMuted} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                </View>
              </FastPressable>
            </View>
          </View>

          {/* Read-only volume progress bar on existing pending orders (broker forbids changing volume after placement). */}
          <View
            style={{
              height: 36,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: borderColor,
              backgroundColor: panelColor,
              justifyContent: 'center',
              paddingHorizontal: 14,
              opacity: 0.5,
            }}
            onLayout={event => {
              const nextWidth = event.nativeEvent.layout.width;
              sliderWidthRef.current = nextWidth;
              setSliderTrackWidth(nextWidth);
            }}
            onStartShouldSetResponder={() => false}
            onMoveShouldSetResponder={() => false}
            onResponderTerminate={resetSliderDrag}
            onResponderReject={resetSliderDrag}
          >
            {/* Visual filled progress bar and draggable circular thumb for the volume slider. */}
            <View pointerEvents="none" style={styles.sliderTrack}>
              <View style={[styles.sliderFill, { width: `${Number((volumeSliderRatio * 100).toFixed(2))}%`, backgroundColor: buyColor }]} />
            </View>
            <View
              pointerEvents="none"
              style={[
                styles.sliderThumb,
                sliderTrackWidth > 36
                  ? {
                      marginLeft: 0,
                      left: 12 + volumeSliderRatio * Math.max(0, sliderTrackWidth - 24 - 12),
                    }
                  : {
                      left: `${Number((volumeSliderRatio * 93.5).toFixed(2))}%`,
                    },
                {
                  backgroundColor: buyColor,
                  transform: [{ scale: sliderDragging ? 1.18 : 1 }],
                },
              ]}
            />
          </View>

          {/* 3-Column Account Telemetry Card */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              borderRadius: 10,
              borderWidth: 1,
              borderColor: borderColor,
              backgroundColor: panelColor,
              minHeight: 44,
              overflow: 'hidden',
            }}
          >
            <View style={styles.telemetryCell}>
              <Text style={[styles.metricLabel, { color: textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.25}>
                {isMarginMode ? 'Lots' : 'Margin'}
              </Text>
              <Text style={[styles.metricValue, { color: textColor }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.25}>
                {isMarginMode ? effectiveVolume.toFixed(2) : `${marginEstimate.toFixed(2)} ${accountCurrency}`}
              </Text>
            </View>
            <View style={[styles.telemetryDivider, { backgroundColor: borderColor }]} />
            <View style={styles.telemetryCell}>
              <Text style={[styles.metricLabel, { color: textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.25}>
                {isMarginMode ? 'Max' : 'Balance'}
              </Text>
              <Text style={[styles.metricValue, { color: textColor }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.25}>
                {isMarginMode
                  ? `${maxLotsEstimate.toFixed(2)} Lots`
                  : (accountBalance > 0 ? `${accountBalance.toFixed(2)} ${accountCurrency}` : `— ${accountCurrency}`)}
              </Text>
            </View>
            <View style={[styles.telemetryDivider, { backgroundColor: borderColor }]} />
            <View style={styles.telemetryCell}>
              <Text style={[styles.metricLabel, { color: textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.25}>Free Margin</Text>
              <Text style={[styles.metricValue, { color: textColor }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.25}>
                {accountFreeMargin > 0 ? `${accountFreeMargin.toFixed(2)} ${accountCurrency}` : `— ${accountCurrency}`}
              </Text>
            </View>
          </View>
        </View>

        {/* Grouped Order Parameters Card (Bid/Ask, Trigger Price, SL, TP, Expiration, Comment) */}
        <PendingOrderFields
          symbol={order.symbol}
          active={focused && scopeCurrent}
          type={activeOrderType}
          price={price}
          priceLimit={priceLimit}
          sl={sl}
          tp={tp}
          onPrice={setPrice}
          onPriceLimit={setPriceLimit}
          onSl={setSl}
          onTp={setTp}
          rules={rules}
          bid={displayBid}
          ask={displayAsk}
          timeInForce={timeInForce}
          expiry={expiry}
          onExpiration={handleExpiration}
          comment={order.comment}
          commentDisabled
          disabled={busy || investorReadOnly}
        />

        {/* Inline validation/broker error banner, busy spinner, and Delete Order / Save Changes action buttons. */}
        {(error || formValidationError) ? (
          <View style={styles.errorBanner}>
            <Text accessibilityRole="alert" style={[styles.errorText, { color: sellColor }]}>{error || formValidationError}</Text>
          </View>
        ) : null}

        {busy ? <ActivityIndicator color={accentColor} /> : null}

        {investorReadOnly ? (
          <View style={[styles.stateCard, { backgroundColor: panelColor, borderColor: borderColor }]}>
            <Text style={{ color: textMuted, fontSize: FONT_SIZE.md, lineHeight: 18 }}>
              You are logged in with a read-only (investor) password. Pending orders cannot be modified or cancelled.
            </Text>
          </View>
        ) : (
          <View style={styles.actionRow}>
            <FastPressable
              disabled={busy}
              onPress={() => {
                const visit = focusVisit.current;
                Alert.alert('Cancel pending order', `Delete pending order #${order.ticket}?`, [
                  { text: 'Keep Order', style: 'cancel' },
                  {
                    text: 'Delete Order',
                    style: 'destructive',
                    onPress: () => {
                      if (focusVisit.current === visit) void submit(true);
                    },
                  },
                ]);
              }}
              style={[
                styles.cancelOrderBtn,
                {
                  backgroundColor: panelColor,
                  opacity: busy ? 0.5 : 1,
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel="Delete pending order"
            >
              <Text style={[styles.cancelOrderBtnText, { color: isDark ? '#F87171' : sellColor }]} numberOfLines={1}>
                Delete Order
              </Text>
            </FastPressable>

            {/* Primary button to submit modified trigger price, SL/TP, and expiration to the broker. */}
            {(() => {
              const saveDisabled = busy || !isDirty || Boolean(formValidationError);
              return (
                <FastPressable
                  disabled={saveDisabled}
                  onPress={() => { void submit(false); }}
                  accessibilityRole="button"
                  accessibilityLabel="Save pending order"
                  accessibilityState={{ disabled: saveDisabled }}
                  style={[
                    styles.placeLikeBtn,
                    {
                      backgroundColor: '#3B82F6',
                      opacity: saveDisabled ? 0.5 : 1,
                    },
                  ]}
                >
                  <Text style={styles.placeLikeBtnText} numberOfLines={1}>Save Changes</Text>
                </FastPressable>
              );
            })()}
          </View>
        )}

        {/* Live Bid/Ask Tick Execution Graph Card */}
        <View style={[styles.graphCard, { backgroundColor: panelColor, borderColor: borderColor }]}>
          <View style={[styles.graphHeader, { borderBottomColor: borderColor, backgroundColor: softColor }]}>
            <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium, letterSpacing: 0.6 }}>
              LIVE TICK EXECUTION
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#2563EB' }} />
                <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }}>Bid</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#EF4444' }} />
                <Text style={{ color: textMuted, fontSize: FONT_SIZE.micro, fontWeight: FONT_WEIGHT.medium }}>Ask</Text>
              </View>
            </View>
          </View>
          {executionGraphReady ? (
            <LiveOrderTickExecutionGraph
              symbol={order.symbol}
              bid={displayBid}
              ask={displayAsk}
              timestamp={displayTickTimestamp}
              enabled={focused && scopeCurrent && appForeground}
              priceDecimals={typeof meta?.digits === 'number' ? meta.digits : 2}
              bidColor="#2563EB"
              askColor="#EF4444"
              height={176}
              isDark={isDark}
              backgroundColor={panelColor}
            />
          ) : (
            <View style={{ height: 176, backgroundColor: panelColor }} />
          )}
        </View>
      </>}
    </ScrollView>
  </Screen>;
}

// Layout and typography rules for the Pending Order editor screen.
const styles = StyleSheet.create({
  // Top navigation header and back button.
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },

  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  headerTitle: {
    flex: 1,
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: -0.2,
  },

  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },

  scroll: {
    flex: 1,
  },

  // Fallback state cards shown when the account changed, order disappeared, or account is read-only.
  stateCard: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 16,
  },

  stateTitle: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 20,
  },

  refreshBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },

  // Symbol title bar, active SL/TP status chips, and order-type selector tabs.
  symbolHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 38,
  },

  symbolTitleBlock: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },

  symbolTitleText: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0.2,
  },

  symbolMetaText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 1,
  },

  quickChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  quickChip: {
    minWidth: 38,
    minHeight: 28,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  quickChipText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.3,
  },

  orderTypeTab: {
    minWidth: 88,
    minHeight: 31,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Volume stepper capsule, Lots/Margin toggle, and drag slider bar.
  volumeContainer: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },

  volumeTopRow: {
    minHeight: 42,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },

  volumeTopRowCompact: {
    flexWrap: 'wrap',
  },

  volumeLeftSide: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },

  volumeLeftSideNarrow: {
    paddingHorizontal: 8,
    gap: 6,
  },

  volumeLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
  },

  volumeStepperCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minHeight: 30,
    borderRadius: 6,
    borderWidth: 1,
    overflow: 'hidden',
  },

  volumeStepperCapsuleCompact: {
    flexShrink: 1,
  },

  volumeStepBtn: {
    width: 28,
    minHeight: 30,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },

  volumeStepBtnCompact: {
    width: 24,
  },

  // Centered volume readout box and unit-switch chevron button.
  volumeValueCenter: {
    minWidth: 58,
    minHeight: 30,
    paddingHorizontal: 6,
    paddingVertical: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },

  volumeValueCenterCompact: {
    minWidth: 44,
    paddingHorizontal: 4,
  },

  volumeValueBox: {
    minWidth: 62,
    minHeight: 28,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  volumeValueText: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },

  chevronBox: {
    width: 24,
    height: 26,
    borderRadius: 6,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Unit toggle button ("Lots" / "Margin") and horizontal volume drag track.
  volumeDivider: {
    width: 1,
    alignSelf: 'stretch',
  },

  volumeRightSide: {
    minWidth: 74,
    flexShrink: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },

  volumeRightSideNarrow: {
    minWidth: 74,
    paddingHorizontal: 8,
    gap: 4,
  },

  volumeUnitText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
  },

  sliderSection: {
    height: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },

  sliderTrack: {
    height: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 163, 184, 0.22)',
    overflow: 'hidden',
  },

  sliderFill: {
    height: '100%',
    borderRadius: 999,
  },

  sliderThumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    marginLeft: 10,
  },

  // Account telemetry strip (Margin, Balance, Free Margin), error banner, action buttons, and tick graph card.
  telemetryStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    minHeight: 38,
  },

  telemetryCell: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    justifyContent: 'center',
    gap: 1,
  },

  telemetryDivider: {
    width: 1,
    height: 22,
  },

  metricLabel: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
  },

  metricValue: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },

  errorBanner: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
    backgroundColor: 'rgba(239,68,68,0.10)',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },

  errorText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 16,
  },

  // Bottom Delete / Save Changes buttons and live Bid/Ask tick graph card.
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  placeLikeBtn: {
    flex: 1.35,
    minHeight: 40,
    borderRadius: 8,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },

  placeLikeBtnText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.15,
  },

  cancelOrderBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.32)',
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  cancelOrderBtnText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  graphCard: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
  },

  graphHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
