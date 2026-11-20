// =============================================================================
// FILE: src/ui/components/TradePositionRow/TradePositionRow.tsx
//
// What this file does in the UI (in simple words):
// Renders a single Open Position card inside the Trade screen list (`FlatList`).
//
// Main UI responsibilities:
// 1. Scoped Live Tick & Ledger Updates:
//    Each visible row subscribes directly to its own symbol's live WebSocket
//    quote stream (`useLiveSymbolQuote`), instrument metadata (`useInstrumentMeta`),
//    and live position entry (`usePositionsState`) so only the affected card
//    updates on a market tick instead of re-rendering the entire list.
// 2. Collapsed Position Card Header:
//    Displays `#ticketId`, uppercase symbol, color-coded `buy` (blue) / `sell`
//    (red) pill badge, lot volume, `openPrice -> livePrice` progression,
//    profit/loss in green (`T.trading.profit`) or red (`T.trading.loss`),
//    broker open timestamp, and optional inline `SL` / `TP` badges.
// 3. Tap-to-Expand 2x3 Details Grid & Long-Press Menu:
//    Tapping the card smoothly expands (`LayoutAnimation`) a 6-cell grid showing
//    `Limits` (tappable to Modify SL/TP), `OPEN` price, `Swap`, `Ticket` ID,
//    `Point size`, and `Leverage`. Long-pressing opens the position menu sheet.
// 4. Cross-Platform Swipe-to-Reveal Action Drawer:
//    Uses Reanimated `translateX` (`0` = open, `270` = closed) driven by
//    `Gesture.Pan()` on Android/Web and a capture-phase `PanResponder` on iOS
//    (`iosSwipePanResponder`) to slide in `OverlayActions` from the right edge.
// =============================================================================

// Low-latency pressable wrapper used for the card body and the tappable Limits text.
import { FastPressable as Pressable } from '../FastPressable';

/**
 * Optimized list item rendering an individual Open Position.
 *
 * Architectural Note:
 * This component intentionally hooks its own single-symbol quote listener.
 * That keeps updates scoped to the affected row instead of forcing the whole
 * trade list to re-render on every market tick.
 */
// React hooks for memoization, lifecycle cleanup, refs, and local UI state.
import { memo, useEffect, useMemo, useRef, useState } from 'react';

// Core React Native UI primitives, layout animations, platform detection, and iOS PanResponder.
import { Alert, StyleSheet, Text, View, LayoutAnimation, Platform, PanResponder } from 'react-native';

// Ionicons icon set used for the `->` price progression arrow (`arrow-forward-outline`).
import { Ionicons } from '@expo/vector-icons';

// Expo Router imperative navigation helper for opening Order Ticket or switching to the Chart tab.
import { router } from 'expo-router';

// Reanimated primitives for smooth 60fps spring-driven horizontal swipe drawer translation.
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

// Gesture Handler primitives used for horizontal swipe detection on Android and Web.
import { GestureDetector, Gesture } from 'react-native-gesture-handler';

// Domain model type representing an open trading position item.
import { PositionItem } from '../../../domain/tradingModels';

// Hook returning the active Light or Dark theme color palette (`T`).
import { useTheme } from '../../theme/useTheme';

// Symbol and number formatting utility (`fmt.symbol`).
import { fmt } from '../../../utils/format';

// Formatter that renders backend prices with exact instrument decimal precision.
import { formatBackendPrice } from '../../../utils/backendPrice';

// Formatter that converts broker timestamps into readable date/time strings.
import { formatBrokerTime } from '../../../utils/brokerTime';

// User preferences store hook used to update the active chart symbol when jumping to Chart.
import { useUserPreferences } from '../../../state/userPreferences';

// Hook returning `true` when the active UI theme is Dark Mode.
import { useIsDarkTheme } from '../../../state/themeMode';

// Per-symbol WebSocket live quote hook (zero-throttle `commitIntervalMs = 0` for visible rows).
import { useLiveSymbolQuote } from '../../../query/websocket';

// React Query hook fetching backend instrument specification metadata (digits, point size) for a symbol.
import { useInstrumentMeta } from '../../../query/instruments';

// Helper resolving the active account's trading login string.
import { resolveTradingLoginString } from '../../../state/tradingLogin';

// Global open-positions Zustand store used to read live server-pushed position updates and prime action snapshots.
import { usePositionsState } from '../../../state/positionsState';

// Background prefetcher that warms Order Ticket queries as soon as the user navigates to it.
import { prefetchOrderTicketData } from '../../../utils/navigationPrefetch';

// Helpers that resolve the position's live mark price, floating P/L, and formatted P/L readout string.
import {
  formatLivePositionPnl,
  resolveLivePositionPnl,
  resolveLivePositionPrice,
} from '../../../features/trade/livePositionMetrics';

// Optimistic immediate position-close flow triggered by the swipe drawer's red "X" button.
import { closePositionImmediately } from '../../../features/trade/closePositionFlow';

// Controller that reveals the pre-mounted Close Position or Modify Position overlay host.
import { showTradePositionAction } from '../../../features/trade/tradePositionActionHostController';

// Demo/guest authentication gate that prompts logged-out public-market users to sign in before trading.
import { requestOrrnnDemoTradeAuth } from '../../../features/trade/tradeAuthPrompt';

// Capability helpers checking whether modifying SL/TP on existing positions is currently locked by the backend.
import {
  getActiveSltpUnavailableMessage,
  isExistingPositionModifyBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from '../../../features/trade/tradeBackendCapabilities';

// Right-side slide-in circular action buttons component rendered inside the card's clipping overlay.
import { OverlayActions } from './OverlayActions';

// Co-located StyleSheet rules for the position row card, expanded grid, and swipe drawer.
import { tradePositionRowStyles as styles } from './styles';

// Utilities to resolve and format the symbol's backend point size for the expanded `Point size` cell.
import { formatPointSize, resolveTradePositionPointValue } from '../../../utils/pricePoint';


// Pure helper: returns the first positive finite number from `values`, or `undefined`.
function resolveFiniteTradeDetailNumber(...values: Array<number | null | undefined>): number | undefined {
  return values.find((value): value is number => (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0
  ));
}

// Pure helper: formats a numeric trade detail value for display in the expanded grid, or `'--'` when unavailable.
function formatTradeDetailNumber(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '--';
  }

  if (Number.isInteger(value)) {
    return String(value);
  }

  const abs = Math.abs(value);
  const decimals = abs > 0 && abs < 1
    ? Math.min(10, Math.max(2, Math.ceil(-Math.log10(abs)) + 2))
    : 4;

  return value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');
}

// Pure helper: formats a live traded lot size with at least 2 decimals while
// preserving up to 8 decimals for micro-lots (e.g. 0.001, 0.0005) so active
// trades never round down to "0.00".
function formatTradePositionLotSize(value: number | null | undefined): string {
  const safe = typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
  if (!(safe > 0)) {
    return '0.00';
  }

  const rounded = Math.round(safe * 1e8) / 1e8;
  const fixed2 = rounded.toFixed(2);
  if (Math.abs(rounded - parseFloat(fixed2)) < 1e-8) {
    return fixed2;
  }

  return rounded.toFixed(8).replace(/0+$/, '').replace(/\.$/, '');
}

// Formats account leverage as `"1:<leverage>"` (e.g., `"1:500"`) or `"--"` for the expanded `Leverage` cell.
function formatTradeLeverage(value: number | null | undefined): string {
  const leverage = resolveFiniteTradeDetailNumber(value);
  return leverage !== undefined ? `1:${formatTradeDetailNumber(leverage)}` : '--';
}

// Formats a positive finite SL or TP price using `formatBackendPrice`, or returns `null` when unset (`0` / `null`).
function formatTradeLimitValue(value: number | null | undefined): string | null {
  const resolved = resolveFiniteTradeDetailNumber(value);
  return resolved !== undefined ? formatBackendPrice(resolved) : null;
}

// Formats the display string for the expanded `Limits` cell (`"SL <sl> / TP <tp>"` when either is set, else `"SL / TP"`).
function formatTradeLimits(item: PositionItem): string {
  const slText = formatTradeLimitValue(item.sl);
  const tpText = formatTradeLimitValue(item.tp);
  if (slText || tpText) {
    return `SL ${slText ?? '--'} / TP ${tpText ?? '--'}`;
  }

  return 'SL / TP';
}

// Width in pixels (270px) of the right-hand swipe-to-reveal action drawer (`OverlayActions`).
const TRADE_ROW_ACTIONS_WIDTH = 270;

// Horizontal drag distance in pixels required before the swipe gesture activates (`±10px` on iOS, `±18px` on Android).
const TRADE_ROW_SWIPE_ACTIVE_OFFSET_X: [number, number] = Platform.OS === 'ios' ? [-10, 10] : [-18, 18];

// Vertical movement threshold in pixels that cancels the horizontal swipe so vertical list scrolling wins.
const TRADE_ROW_SWIPE_FAIL_OFFSET_Y: [number, number] = Platform.OS === 'ios' ? [-28, 28] : [-10, 10];

// Leftward fling velocity threshold (px/s) that snaps the action drawer open even on a short swipe.
const TRADE_ROW_SWIPE_OPEN_VELOCITY_X = Platform.OS === 'ios' ? -360 : -500;

// Minimum horizontal movement (8px) on iOS before `iosSwipePanResponder` claims the touch in capture phase.
const TRADE_ROW_IOS_SWIPE_CLAIM_DISTANCE = 8;

// Ratio by which horizontal travel must exceed vertical travel (`dx > dy * 1.15`) to claim an iOS swipe.
const TRADE_ROW_IOS_SWIPE_VERTICAL_RATIO = 1.15;

// Leftward gesture velocity threshold (`vx < -0.35`) on iOS `PanResponder` that springs the drawer open on release.
const TRADE_ROW_IOS_SWIPE_OPEN_VELOCITY_X = -0.35;

// Inner implementation of the Open Position card row before `React.memo` wrapping.
function TradePositionRowComponent({
  item,
  onPress,
  onLongPress,
  onBulkPress,
  onCloseSellPress,
  pnlCurrency = 'USD',
  selected = false,
  active = true,
  accountLeverage = null,
}: {
  // Position snapshot for this row (id, symbol, side, volume, openPrice, sl, tp, swap, openTime, etc.).
  item: PositionItem;

  // Row press callback (kept for prop-contract compatibility; tapping the card body toggles `expanded`).
  onPress: (item: PositionItem) => void;

  // Long-press callback that opens the MT5-style position action sheet in `TradeScreen`.
  onLongPress: (item: PositionItem) => void;

  // Optional callback for the Bulk Operations button inside the swipe drawer.
  onBulkPress?: () => void;

  // Optional callback for the Close Sell Positions button inside the swipe drawer.
  onCloseSellPress?: () => void;

  // Account currency code appended after the live P/L number (defaults to `'USD'`).
  pnlCurrency?: string;

  // Whether this row is currently highlighted/selected in the UI.
  selected?: boolean;

  // Whether the Trade screen and this row are currently visible/active for live WebSocket subscriptions.
  active?: boolean;

  // Account leverage ratio (e.g., `500` for `1:500`) displayed in the expanded details grid.
  accountLeverage?: number | null;
}) {
  // Read the current theme color palette (`T`).
  const T = useTheme();

  // Read whether Dark Mode is active (`true` = dark, `false` = light).
  const isDark = useIsDarkTheme();

  // Selector to update the global active chart symbol when the user taps the Chart button in the swipe drawer.
  const setChartSymbol = useUserPreferences((s) => s.setChartSymbol);

  // Selector to seed the positions store with `item` right before opening the Close/Modify overlay host.
  const primePositionSnapshot = usePositionsState((state) => state.primePositionSnapshot);

  // True when this position is a LONG (`buy`) position; false when SHORT (`sell`).
  const isBuy = item.side === 'buy';

  // Local UI state tracking whether the 2x3 bottom details grid (`Limits`, `OPEN`, `Swap`, etc.) is expanded.
  const [expanded, setExpanded] = useState(false);

  // Local UI state that disables swipe-drawer buttons briefly after a tap so the user cannot double-trigger actions.
  const [overlayActionLocked, setOverlayActionLocked] = useState(false);

  // Synchronous ref mirror of `overlayActionLocked` so same-frame double taps are blocked immediately before React re-renders.
  const overlayActionLockRef = useRef(false);

  // Timer ref holding the 320ms cooldown timeout that unlocks swipe-drawer buttons after an action runs.
  const overlayActionReleaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tracks finger start coordinates on the card body so vertical scroll drags do not accidentally trigger `toggleExpand`.
  const rowTouchStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  // Shared Reanimated horizontal offset for the swipe drawer (`270` = hidden off the right edge, `0` = fully open).
  const translateX = useSharedValue(TRADE_ROW_ACTIONS_WIDTH); // Start deeply closed (pushed right)

  // Shared value storing `translateX.value` at the start of a swipe gesture so drag deltas add smoothly.
  const startX = useSharedValue(0);

  // Springs the right-hand action drawer back to its closed position (`translateX = 270`).
  const closeOverlay = () => {
    translateX.value = withSpring(TRADE_ROW_ACTIONS_WIDTH, { damping: 20, stiffness: 200, overshootClamping: true });
  };

  // Springs the right-hand action drawer into its fully visible open position (`translateX = 0`).
  const openOverlay = () => {
    translateX.value = withSpring(0, { damping: 20, stiffness: 200, overshootClamping: true });
  };

  // Clear any pending drawer-unlock timeout if the row unmounts while locked.
  useEffect(() => () => {
    if (overlayActionReleaseTimeoutRef.current) {
      clearTimeout(overlayActionReleaseTimeoutRef.current);
      overlayActionReleaseTimeoutRef.current = null;
    }
  }, []);

  // Releases the swipe-drawer button lock either immediately (`delay = 0`) or after `delay` milliseconds.
  const releaseOverlayActionLock = (delay = 0) => {
    if (overlayActionReleaseTimeoutRef.current) {
      clearTimeout(overlayActionReleaseTimeoutRef.current);
      overlayActionReleaseTimeoutRef.current = null;
    }

    const finalize = () => {
      overlayActionLockRef.current = false;
      setOverlayActionLocked(false);
      overlayActionReleaseTimeoutRef.current = null;
    };

    if (delay > 0) {
      overlayActionReleaseTimeoutRef.current = setTimeout(finalize, delay);
      return;
    }

    finalize();
  };

  // Guards and executes a swipe-drawer button press: locks the drawer, springs it closed, runs `action()`, and unlocks after 320ms.
  const runOverlayAction = (action: () => void) => {
    if (overlayActionLockRef.current) {
      return;
    }

    overlayActionLockRef.current = true;
    setOverlayActionLocked(true);
    closeOverlay();
    action();
    releaseOverlayActionLock(320);
  };

  // Horizontal pan gesture for Android/Web (disabled on iOS where `iosSwipePanResponder` handles FlatList touch capture).
  const panGesture = useMemo(
    () =>
      Gesture.Pan()

        // Disable RNGH Pan on iOS so the iOS PanResponder fallback below owns horizontal swipe capture inside FlatList.
        .enabled(Platform.OS !== 'ios')

        // Activate only after horizontal movement exceeds `TRADE_ROW_SWIPE_ACTIVE_OFFSET_X`.
        .activeOffsetX(TRADE_ROW_SWIPE_ACTIVE_OFFSET_X)

        // Fail and yield to vertical FlatList scrolling if vertical movement exceeds `TRADE_ROW_SWIPE_FAIL_OFFSET_Y`.
        .failOffsetY(TRADE_ROW_SWIPE_FAIL_OFFSET_Y)

        // Capture the drawer's current `translateX` position when the finger starts dragging.
        .onStart(() => {
          startX.value = translateX.value;
        })

        // Clamp `translateX` between `0` (fully open) and `270` (fully closed) as the finger drags horizontally.
        .onUpdate((event) => {
          const nextX = startX.value + event.translationX;
          translateX.value = Math.max(0, Math.min(TRADE_ROW_ACTIONS_WIDTH, nextX));
        })

        // Snap the drawer open on release if flung left fast enough or dragged past the halfway mark (`135px`), else snap closed.
        .onEnd((event) => {
          if (event.velocityX < TRADE_ROW_SWIPE_OPEN_VELOCITY_X || translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2) {
            translateX.value = withSpring(0, { damping: 20, stiffness: 200, overshootClamping: true });
          } else {
            translateX.value = withSpring(TRADE_ROW_ACTIONS_WIDTH, { damping: 20, stiffness: 200, overshootClamping: true });
          }
        }),
    [startX, translateX],
  );

  // iOS-specific PanResponder fallback so horizontal row swipes reliably claim touches inside an iOS FlatList.
  const iosSwipePanResponder = useMemo(
    () =>
      PanResponder.create({
        // Do not claim touch-down immediately so normal taps and long-presses on the row still work.
        onStartShouldSetPanResponder: () => false,

        // Intercept move events in capture phase on iOS when the user drags horizontally across the row.
        onMoveShouldSetPanResponderCapture: (_event, gestureState) => {
          if (Platform.OS !== 'ios' || overlayActionLockRef.current) {
            return false;
          }

          const horizontalDistance = Math.abs(gestureState.dx);
          const verticalDistance = Math.abs(gestureState.dy);

          // Require at least 8px horizontal drag and a predominantly horizontal angle (`dx > dy * 1.15`).
          const isHorizontalSwipe =
            horizontalDistance >= TRADE_ROW_IOS_SWIPE_CLAIM_DISTANCE &&
            horizontalDistance > verticalDistance * TRADE_ROW_IOS_SWIPE_VERTICAL_RATIO;

          // Check whether the drawer is already partially or fully open.
          const overlayIsVisible = translateX.value < TRADE_ROW_ACTIONS_WIDTH - 1;

          // Claim the gesture when swiping left (`dx < 0` to open) or when the drawer is already visible (to swipe it closed).
          return isHorizontalSwipe && (gestureState.dx < 0 || overlayIsVisible);
        },

        // Record the drawer's starting X offset when the iOS swipe responder is granted.
        onPanResponderGrant: () => {
          startX.value = translateX.value;
        },

        // Follow the user's finger horizontally between `0` (open) and `270` (closed).
        onPanResponderMove: (_event, gestureState) => {
          const nextX = startX.value + gestureState.dx;
          translateX.value = Math.max(0, Math.min(TRADE_ROW_ACTIONS_WIDTH, nextX));
        },

        // Spring open or closed when the user lifts their finger on iOS.
        onPanResponderRelease: (_event, gestureState) => {
          if (gestureState.vx < TRADE_ROW_IOS_SWIPE_OPEN_VELOCITY_X || translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2) {
            openOverlay();
          } else {
            closeOverlay();
          }
        },

        // Close the drawer cleanly if the OS terminates the responder mid-gesture.
        onPanResponderTerminate: () => {
          closeOverlay();
        },

        // Refuse responder termination requests so the parent iOS ScrollView/FlatList cannot steal an active horizontal swipe.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => false,
      }),
    [startX, translateX],
  );

  // Attach the PanResponder handlers to the card `Animated.View` only on iOS.
  const iosSwipePanHandlers = Platform.OS === 'ios' ? iosSwipePanResponder.panHandlers : {};

  // Reanimated style that translates `OverlayActions` horizontally along the X axis (`0` to `270px`).
  const overlayStyle = useAnimatedStyle(() => {
    return {
      transform: [{ translateX: translateX.value }],
    };
  });

  // Visible trade rows commit directly on every symbol tick for MT5-like cadence.
  const liveQuote = useLiveSymbolQuote(item.symbol, active, 0);

  // Fetch backend instrument metadata (point size, digits) for this position's symbol while the row is active.
  const { data: instrumentMeta } = useInstrumentMeta(item.symbol, active);

  // Subscribe to this row's live backend position snapshot while active so
  // server-pushed P/L (`pnl`) and `currentPrice` updates render immediately
  // without frontend calculation or full FlatList re-renders.
  const livePosition = usePositionsState((state) =>
    active ? (state.positions.find((pos) => pos.id === item.id) ?? item) : item,
  );

  // Resolve the current live mark price for the position (`Bid` for buy, `Ask` for sell, or backend `currentPrice`).
  const livePrice = resolveLivePositionPrice(livePosition, liveQuote);

  // Resolve the authoritative backend point size from `instrumentMeta` or `liveQuote`.
  const pointValue = resolveTradePositionPointValue({ instrumentMeta, liveQuote });

  // Format the point size into a UI display string (e.g., `"0.00001"` or `"--"`).
  const pointText = formatPointSize(pointValue);

  // Format the account leverage ratio into a UI display string (e.g., `"1:500"` or `"--"`).
  const leverageText = formatTradeLeverage(accountLeverage);

  // Format the position's Stop Loss and Take Profit into `"SL ... / TP ..."` for the expanded `Limits` cell.
  const limitsText = formatTradeLimits(item);

  // Resolve the live floating Profit/Loss number to display in the top-right of the card.
  const displayPnl = resolveLivePositionPnl(livePosition, liveQuote);

  // Toggles the expanded 2x3 bottom details grid with a smooth ease-in-ease-out layout animation,
  // unless the touch moved as part of a vertical scroll or horizontal swipe gesture.
  const toggleExpand = () => {
    if (rowTouchStartRef.current?.moved) {
      rowTouchStartRef.current = null;
      return;
    }

    rowTouchStartRef.current = null;
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpanded((prev) => !prev);
  };

  // Secondary text color used for static values in the expanded details grid.
  const detailColor = T.textSub;

  // Muted caption color used for uppercase labels in the expanded details grid.
  const detailLabelColor = T.textMuted;

  // Theme-aware 1px divider color separating the expanded section and the swipe drawer's left border.
  const dividerColor = isDark ? T.borderSubtle : T.border;

  // Active trading account login string passed when closing a position or prefetching the Order Ticket.
  const tradingLogin = resolveTradingLoginString();

  // Opens either the Close Position or Modify Position retained overlay host (after checking demo auth).
  const openPositionAction = (destination: 'close' | 'modify') => {
    if (requestOrrnnDemoTradeAuth({
      kind: 'position-action',
      symbol: item.symbol,
      action: destination,
    })) {
      return;
    }

    primePositionSnapshot(item);
    showTradePositionAction(destination, item.id);
  };

  // Opens the Modify Position (SL/TP) flow, or shows an alert if backend position modification is locked.
  const navigateToModifyPosition = () => {
    if (isExistingPositionModifyBackendLocked()) {
      Alert.alert(SLTP_COMING_SOON_TITLE, getActiveSltpUnavailableMessage());
      return;
    }

    openPositionAction('modify');
  };

  // Navigates to the Order Ticket screen pre-filled with this position's symbol and prefetches ticket data.
  const navigateToOrderTicket = () => {
    if (requestOrrnnDemoTradeAuth({
      kind: 'order-ticket',
      symbol: item.symbol,
      origin: 'trade',
    })) {
      return;
    }

    router.navigate({ pathname: '/trade/order-ticket', params: { symbol: item.symbol, origin: 'trade' } });
    prefetchOrderTicketData(tradingLogin, item.symbol);
  };

  // Reference unused props for parameter destructuring without lint warnings.
  void onPress;

  return (
    // Wrap the card in RNGH `GestureDetector` for horizontal swipe-to-reveal on Android/Web (`touchAction="pan-y"` lets vertical scrolls pass through cleanly).
    <GestureDetector gesture={panGesture} touchAction="pan-y">
      {/* Outer rounded position card container with theme surface and border (no tap/card shadow). */}
      <Animated.View
        {...iosSwipePanHandlers}
        collapsable={false}
        style={[
          styles.row,
          {
            backgroundColor: isDark ? '#1E1E1E' : T.glass2,
            borderColor: T.border,
            borderLeftColor: T.border,
          },
          !isDark && styles.shadowLight,
          isDark && styles.shadowDark,
          selected && { backgroundColor: T.glass1, borderColor: T.border },
        ]}
      >
        {/* Main tappable card body: tap toggles the expanded 2x3 detail grid; long-press opens the position menu sheet.
            Touch movement tracking ensures vertical scroll drags on the card never trigger `toggleExpand`. */}
        <Pressable
          onTouchStart={(event) => {
            const touch = event.nativeEvent;
            rowTouchStartRef.current = {
              x: touch.pageX ?? 0,
              y: touch.pageY ?? 0,
              moved: false,
            };
          }}
          onTouchMove={(event) => {
            const start = rowTouchStartRef.current;
            if (!start || start.moved) return;
            const touch = event.nativeEvent;
            const dx = Math.abs((touch.pageX ?? 0) - start.x);
            const dy = Math.abs((touch.pageY ?? 0) - start.y);
            if (dx > 8 || dy > 8) {
              start.moved = true;
            }
          }}
          onTouchCancel={() => {
            if (rowTouchStartRef.current) {
              rowTouchStartRef.current.moved = true;
            }
          }}
          onPress={toggleExpand}
          onLongPress={() => {
            if (rowTouchStartRef.current?.moved) return;
            onLongPress(item);
          }}
          delayLongPress={400}
          style={styles.body}
        >
          {/*
            Left column is a vertical stack with one shared left edge (draw a
            vertical line through ticket id, symbol, and open price). Ticket is
            not absolute-positioned, so all three share the same start x.
          */}
          {/* Top summary row splitting Left Column (Ticket, Symbol/Side/Vol, Open->Live Price) and Right Column (P/L, Open Time). */}
          <View style={styles.headerRow}>
            {/* Left column stack aligned along a single left x-edge. */}
            <View style={styles.leftCol}>
              {/* Line 1: Position ticket ID (e.g., "#1048576"). */}
              <Text style={[styles.ticketId, { color: T.textMuted }]} numberOfLines={1}>
                #{item.id}
              </Text>

              {/* Line 2: Instrument symbol + colored `buy`/`sell` pill badge + formatted lot volume. */}
              <View style={styles.symbolLine}>
                {/* Uppercase formatted symbol name. */}
                <Text style={[styles.symbol, { color: T.text }]} numberOfLines={1}>
                  {fmt.symbol(item.symbol)}
                </Text>

                {/* Tinted pill badge: blue tint for `buy`, red tint for `sell`. */}
                <View style={[
                  styles.sideBadge,
                  isBuy
                    ? { backgroundColor: 'rgba(37,99,235,0.15)' }
                    : { backgroundColor: 'rgba(220,38,38,0.12)' },
                ]}>
                  {/* Side label ("buy" or "sell") colored with the theme's buy/sell hover token. */}
                  <Text style={[styles.sideText, { color: isBuy ? T.trading.buy.hover : T.trading.sell.hover }]}>
                    {item.side}
                  </Text>
                </View>

                {/* Traded lot volume (preserves micro-lots so active trades never round to 0.00). */}
                <Text style={[styles.volume, { color: T.textMuted }]}>
                  {formatTradePositionLotSize(livePosition.volume)}
                </Text>
              </View>

              {/* Line 3: Entry price -> Live market price progression. */}
              <View style={styles.priceLeft}>
                {/* Position open price formatted to instrument decimals. */}
                <Text style={[styles.price, { color: T.textSub }]} numberOfLines={1}>
                  {Number.isFinite(item.openPrice) ? formatBackendPrice(item.openPrice) : '---'}
                </Text>

                {/* Right-pointing arrow icon separating open price from live price. */}
                <Ionicons name="arrow-forward-outline" size={14} color={T.textSub} style={styles.arrow} />

                {/* Live mark price updating on every symbol tick. */}
                <Text style={[styles.price, { color: T.textSub }]} numberOfLines={1}>
                  {Number.isFinite(livePrice) ? formatBackendPrice(livePrice) : '---'}
                </Text>
              </View>
            </View>

            {/* Right column stack: Live floating Profit/Loss on top, broker open timestamp below. */}
            <View style={styles.rightCol}>
              {/* Live floating P/L with currency code, colored green when >= 0 and red when < 0. */}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[styles.pnl, { color: displayPnl >= 0 ? T.trading.profit : T.trading.loss }]}
              >
                {formatLivePositionPnl(displayPnl)} {pnlCurrency}
              </Text>

              {/* Formatted broker open date and time with wider spacing between date and clock time. */}
              <Text style={[styles.dateRight, { color: T.textSub }]}>
                {formatBrokerTime(item.openTime).replace(' ', '   ')}
              </Text>
            </View>
          </View>

          {/* Optional inline SL / TP badge bar rendered when Stop Loss or Take Profit is set on the position. */}
          {(!!item.sl || !!item.tp) && (
            <View style={styles.slTpRow}>
              {/* Stop Loss pill badge (accent color). */}
              {!!item.sl && (
                <View style={styles.slTpBadge}>
                  <Text style={[styles.slTpText, { color: T.accent }]}>SL {formatBackendPrice(item.sl)}</Text>
                </View>
              )}

              {/* Take Profit pill badge (green `#388E3C`). */}
              {!!item.tp && (
                <View style={styles.slTpBadge}>
                  <Text style={[styles.slTpText, { color: '#388E3C' }]}>TP {formatBackendPrice(item.tp)}</Text>
                </View>
              )}
            </View>
          )}
        </Pressable>

        {/* ── Expanded Details ── */}
        {expanded && (
          // Expanded 2x3 metadata grid shown below a top divider when the card is tapped.
          <View style={[styles.expandedSection, { borderTopColor: dividerColor }]}>
            {/* Grid Row 1: Limits (SL/TP), OPEN price, and Swap. */}
            <View style={styles.detailGrid}>
              {/* Cell 1: Tappable Stop Loss / Take Profit limits readout that opens Modify Position on release. */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>Limits</Text>

                {/* Fire on release: the row's swipe pan must be able to cancel
                    this press when a swipe starts on the Limits text. */}
                <Pressable onPress={navigateToModifyPosition} hitSlop={12} unstable_pressDelay={0}>
                  <Text
                    numberOfLines={2}
                    style={[styles.detailValue, styles.limitsValue, { color: T.accent }]}
                  >
                    {limitsText}
                  </Text>
                </Pressable>
              </View>

              {/* Cell 2: Formatted position entry (OPEN) price. */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>OPEN</Text>
                <Text style={[styles.detailValue, { color: detailColor }]}>
                  {formatBackendPrice(item.openPrice)}
                </Text>
              </View>

              {/* Cell 3: Rollover Swap fee (highlighted in loss red when non-zero). */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>Swap</Text>
                <Text style={[styles.detailValue, { color: item.swap !== 0 ? T.trading.loss : detailColor }]}>
                  {item.swap.toFixed(2)}
                </Text>
              </View>
            </View>

            {/* Grid Row 2: Ticket ID, Point size, and Account Leverage. */}
            <View style={styles.detailGrid}>
              {/* Cell 4: Position Ticket ID (`#id`). */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>Ticket</Text>
                <Text style={[styles.detailValue, { color: detailColor }]}>
                  #{item.id}
                </Text>
              </View>

              {/* Cell 5: Instrument backend Point size (e.g., `0.00001`). */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>Point size</Text>
                <Text style={[styles.detailValue, { color: detailColor }]}>
                  {pointText}
                </Text>
              </View>

              {/* Cell 6: Account Leverage ratio (e.g., `1:500`). */}
              <View style={styles.detailCell}>
                <Text style={[styles.detailLabel, { color: detailLabelColor }]}>Leverage</Text>
                <Text style={[styles.detailValue, { color: detailColor }]}>
                  {leverageText}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Render overlay on top within a clipping wrapper so shadows stay intact */}
        {active ? (
          // Rounded clipping mask (`overflow: 'hidden'`) so the offscreen drawer (`translateX = 270`) is invisible until swiped left.
          <View style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: 16 }]} pointerEvents="box-none">
            <OverlayActions
              T={T}
              isDark={isDark}
              dividerColor={dividerColor}
              overlayActionLocked={overlayActionLocked}
              overlayStyle={overlayStyle}
              onClose={() => runOverlayAction(() => closePositionImmediately(item, {
                quote: liveQuote,
                resolvedLogin: tradingLogin,
              }))}
              onModify={() => runOverlayAction(navigateToModifyPosition)}
              onOrderTicket={() => runOverlayAction(navigateToOrderTicket)}
              onOpenChart={() => runOverlayAction(() => {
                setChartSymbol(item.symbol);
                router.push('/(tabs)/chart');
              })}
              onBulk={onBulkPress ? () => runOverlayAction(onBulkPress) : undefined}
              onCloseSell={onCloseSellPress ? () => runOverlayAction(onCloseSellPress) : undefined}
            />
          </View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

// Memoized export that skips re-rendering the row unless its position object, active state, leverage, currency, or callbacks change.
export const TradePositionRow = memo(TradePositionRowComponent, (prev, next) => (
  prev.item === next.item &&
  prev.pnlCurrency === next.pnlCurrency &&
  prev.selected === next.selected &&
  prev.active === next.active &&
  prev.accountLeverage === next.accountLeverage &&
  prev.onPress === next.onPress &&
  prev.onLongPress === next.onLongPress &&
  prev.onBulkPress === next.onBulkPress &&
  prev.onCloseSellPress === next.onCloseSellPress
));
