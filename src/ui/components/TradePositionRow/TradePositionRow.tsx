// =============================================================================
// FILE: src/ui/components/TradePositionRow/TradePositionRow.tsx
//
// What this file does in the UI (in simple words):
// Renders a single Open Position card inside the Trade screen list (`FlatList`).
//
// Main UI responsibilities:
// 1. Scoped Live Tick & Ledger Updates:
//    Each visible row subscribes directly to its own symbol's live WebSocket
//    quote stream (`useLiveSymbolQuote`) and live position entry
//    (`usePositionsState`) so only the affected card updates on a market tick
//    instead of re-rendering the entire list.
// 2. Collapsed Position Card Header:
//    Displays `#ticketId`, uppercase symbol, color-coded `buy` (blue) / `sell`
//    (red) pill badge, lot volume, `openPrice -> livePrice` progression,
//    profit/loss in green (`T.trading.profit`) or red (`T.trading.loss`),
//    broker open timestamp, and optional inline `SL` / `TP` badges.
// 3. Tap-to-Expand Details Grid & Long-Press Menu:
//    Tapping the card smoothly expands a 2x2 tabular ledger grid showing `OPEN` price,
//    `Ticket` ID, `Swap`, and `Commission`. Double-tapping, swiping, long-pressing, or
//    tapping the Trade top-bar Modify icon opens Modify Position.
// 4. Cross-Platform Swipe-to-Reveal Action Drawer:
//    Uses Reanimated `translateX` (`0` = open, `270` = closed) driven by a
//    unified UI-thread RNGH `Gesture.Pan()` worklet on both iOS and Android
//    (`activeOffsetX([-14, 14]).failOffsetY([-12, 12])`) to slide in
//    `OverlayActions` from the right edge while preserving native vertical list scrolling.
// =============================================================================

// Low-latency pressable wrapper used for the card body and the tappable Limits text.
import { FastPressable, FastPressable as Pressable } from '../FastPressable';

/**
 * Optimized list item rendering an individual Open Position.
 *
 * Architectural Note:
 * This component intentionally hooks its own single-symbol quote listener.
 * That keeps updates scoped to the affected row instead of forcing the whole
 * trade list to re-render on every market tick.
 */
// React hooks for memoization, lifecycle cleanup, refs, and local UI state.
import { memo, type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Core React Native UI primitives and platform detection.
import { Alert, Animated as RNAnimated, AppState, Dimensions, type LayoutChangeEvent, PanResponder, StyleSheet, Text, View, Platform } from 'react-native';

// Ionicons icon set used for the `->` price progression arrow (`arrow-forward-outline`).
import Ionicons from '@expo/vector-icons/Ionicons';

// Expo Router imperative navigation helper for opening Order Ticket or switching to the Chart tab.
import { router } from 'expo-router';

// Reanimated primitives for smooth 60fps spring-driven horizontal swipe drawer translation.
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

// Gesture Handler primitives used for unified UI-thread horizontal swipe detection across iOS, Android, and Web.
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';

// Domain model types representing an open trading position item and live quote snapshot.
import { PositionItem, QuoteItem } from '../../../domain/tradingModels';

// Hook returning the active Light or Dark theme color palette (`T`) and type.
import { useTheme } from '../../theme/useTheme';
import type { ThemeColors } from '../../theme/glass';

// Symbol and number formatting utility (`fmt.symbol`).
import { fmt } from '../../../utils/format';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';

// Formatter that renders backend prices with exact instrument decimal precision.
import { formatBackendPrice } from '../../../utils/backendPrice';
import { resolveQuoteDisplayDigits } from '../../../utils/quoteSpread';

// Formatter that converts broker timestamps into readable date/time strings.
import { formatBrokerTime } from '../../../utils/brokerTime';

// User preferences store hook used to update the active chart symbol when jumping to Chart.
import { useUserPreferences } from '../../../state/userPreferences';

// Hook returning `true` when the active UI theme is Dark Mode.
import { useIsDarkTheme } from '../../../state/themeMode';

// Per-symbol WebSocket live quote hook and latest-snapshot reader.
import { getLatestLiveSymbolQuote, useLiveSymbolQuote } from '../../../query/websocket';

// Helper resolving the active account's trading login string.
import { resolveTradingLoginString } from '../../../state/tradingLogin';

// Global open-positions Zustand store used to read live server-pushed position updates and prime action snapshots.
import { usePositionsState } from '../../../state/positionsState';

// Background prefetcher that warms Order Ticket queries as soon as the user navigates to it.
import { prefetchOrderTicketData } from '../../../utils/navigationPrefetch';
import { safeRouterNavigate, safeRouterPush } from '../../../utils/navigation';

// Helpers that resolve the position's live mark price, floating P/L, and formatted P/L readout string.
import {
  formatLivePositionPnl,
  resolveLivePositionEquityPnl,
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

// Width in pixels (270px) of the right-hand swipe-to-reveal action drawer (`OverlayActions`).
const TRADE_ROW_ACTIONS_WIDTH = 270;

// Horizontal drag distance in pixels required before the unified UI-thread swipe gesture activates.
const TRADE_ROW_SWIPE_ACTIVE_OFFSET_X: [number, number] = [-14, 14];

// Vertical movement threshold in pixels that fails the horizontal swipe so native FlatList vertical scrolling wins.
const TRADE_ROW_SWIPE_FAIL_OFFSET_Y: [number, number] = [-12, 12];

// Cooldown window (ms) after a swipe gesture during which trailing taps/long-presses must not toggle `expanded`.
const TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS = 350;

// Multi-open-row registry so any number of trade rows can remain swiped open simultaneously,
// while tab blur, section switching, or backgrounding can still close every open drawer cleanly.
const openSwipeRowIds = new Set<string>();
const swipeRowCloseHandlers = new Map<string, () => void>();

// Single module-level interaction lifecycle handler shared across all mounted TradePositionRow
// instances so 20 open rows register 1 listener instead of 20.
const swipeRowSuspendHandlers = new Map<string, () => void>();
let sharedSwipeLifecycleUnsubscribe: (() => void) | null = null;

function registerTradeRowSwipeSuspendHandler(rowId: string, onSuspend: () => void): () => void {
  swipeRowSuspendHandlers.set(rowId, onSuspend);
  if (!sharedSwipeLifecycleUnsubscribe) {
    sharedSwipeLifecycleUnsubscribe = registerInteractionLifecycleHandler((phase) => {
      if (phase !== 'suspend') return;
      swipeRowSuspendHandlers.forEach((handler) => handler());
    });
  }
  return () => {
    if (swipeRowSuspendHandlers.get(rowId) === onSuspend) {
      swipeRowSuspendHandlers.delete(rowId);
    }
    if (swipeRowSuspendHandlers.size === 0 && sharedSwipeLifecycleUnsubscribe) {
      sharedSwipeLifecycleUnsubscribe();
      sharedSwipeLifecycleUnsubscribe = null;
    }
  };
}

// Single shared AppState listener for every mounted row's background animation
// cancel, iterating the active row callbacks instead of creating one native
// listener per row (N listeners for N rows). Auto-attaches on the 0 -> 1 edge
// and detaches on the 1 -> 0 edge; each row callback itself decides whether
// that row actually has an active swipe offset/animation worth cancelling.
const rowBackgroundCancelHandlers = new Set<() => void>();
let sharedRowAppStateSub: { remove: () => void } | null = null;

function cancelRowAnimations() {
  rowBackgroundCancelHandlers.forEach((handler) => handler());
}

function attachSharedRowAppStateListener(): void {
  if (sharedRowAppStateSub) {
    return;
  }
  sharedRowAppStateSub = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      cancelRowAnimations();
    }
  });
}

function detachSharedRowAppStateListenerIfIdle(): void {
  if (rowBackgroundCancelHandlers.size === 0 && sharedRowAppStateSub) {
    sharedRowAppStateSub.remove();
    sharedRowAppStateSub = null;
  }
}

export function closeActiveTradeSwipeRow(exceptRowId?: string): void {
  for (const openRowId of Array.from(openSwipeRowIds)) {
    if (exceptRowId && openRowId === exceptRowId) continue;
    openSwipeRowIds.delete(openRowId);
    swipeRowCloseHandlers.get(openRowId)?.();
  }
}

// Leftward fling velocity threshold (px/s) that snaps the action drawer open even on a short swipe.
const TRADE_ROW_SWIPE_OPEN_VELOCITY_X = Platform.OS === 'ios' ? -360 : -500;

// Rightward fling velocity threshold (px/s) that snaps the action drawer closed cleanly on swipe-back.
const TRADE_ROW_SWIPE_CLOSE_VELOCITY_X = Platform.OS === 'ios' ? 360 : 500;

// O(1) position lookup cache keyed by immutable positions array reference so N visible
// rows avoid O(N^2) linear scans on every store notification when many trades are open.
const positionsByIdCache = new WeakMap<PositionItem[], Map<string, PositionItem>>();
function findPositionByIdFast(positions: PositionItem[], id: string): PositionItem | undefined {
  if (positions.length <= 8) {
    return positions.find((pos) => pos.id === id);
  }
  let map = positionsByIdCache.get(positions);
  if (!map) {
    map = new Map<string, PositionItem>();
    for (let i = 0; i < positions.length; i += 1) {
      map.set(positions[i].id, positions[i]);
    }
    positionsByIdCache.set(positions, map);
  }
  return map.get(id);
}

// Self-subscribing live price/PnL leaf so high-frequency quote and position ticks update only
// this compact header subtree without re-rendering the 40-hook swipe/gesture/overlay parent row.
const TradePositionRowLiveHeader = memo(function TradePositionRowLiveHeader({
  item,
  active,
  plain,
  pnlCurrency,
  T,
  isBuy,
  liveQuoteRef,
  overlayActionCtxRef,
}: {
  item: PositionItem;
  active: boolean;
  plain: boolean;
  pnlCurrency: string;
  T: ThemeColors;
  isBuy: boolean;
  liveQuoteRef: MutableRefObject<Partial<QuoteItem> | undefined>;
  overlayActionCtxRef: MutableRefObject<{ liveQuote: Partial<QuoteItem> | undefined }>;
}) {
  // Visible trade rows subscribe directly; TradeScreen's LiveSymbolQuoteCommitIntervalProvider throttles cadence.
  const liveQuote = useLiveSymbolQuote(item.symbol, active, 0);
  liveQuoteRef.current = liveQuote;
  overlayActionCtxRef.current.liveQuote = liveQuote ?? getLatestLiveSymbolQuote(item.symbol);

  // Subscribe to this row's live backend position snapshot while active so
  // server-pushed P/L (`pnl`) and `currentPrice` updates render immediately
  // without frontend calculation or full FlatList re-renders.
  const livePosition = usePositionsState((state) =>
    active ? (findPositionByIdFast(state.positions, item.id) ?? item) : item,
  );

  // Resolve the current live mark price for the position (`Bid` for buy, `Ask` for sell, or backend `currentPrice`).
  const livePrice = resolveLivePositionPrice(livePosition, liveQuote);

  // Resolve exact backend/LP price digits for this symbol so FX/JPY/metal/crypto prices never truncate to 2 decimals.
  const priceDigits = resolveQuoteDisplayDigits(
    item.symbol,
    Number.isFinite(livePrice) && livePrice > 0 ? livePrice : item.openPrice,
    liveQuote?.digits,
    liveQuote?.point,
  );

  // Resolve the canonical live floating Profit/Loss (`profit + swap`, matching Top Header,
  // Equity, Bottom Tab Badge, and backend `CalcEquity`) to display in the top-right of the card.
  const displayPnl = resolveLivePositionEquityPnl(livePosition, liveQuote, Date.now(), pnlCurrency);

  return (
    <View style={[styles.headerRow, plain && styles.headerRowPlain]}>
      {/* Left column stack aligned along a single left x-edge. */}
      <View style={[styles.leftCol, plain && styles.leftColPlain]}>
        {/* Line 1: Position ticket ID (e.g., "#1048576"). Not shown in the iPhone plain look;
            the ticket is still in the details that open when the row is tapped. */}
        {plain ? null : (
          <Text style={[styles.ticketId, { color: T.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            #{item.id}
          </Text>
        )}

        {/* Line 2: Instrument symbol + colored `buy`/`sell` pill badge + formatted lot volume. */}
        <View style={[styles.symbolLine, plain && styles.symbolLinePlain]}>
          {/* Uppercase formatted symbol name. */}
          <Text style={[styles.symbol, plain && styles.symbolPlain, { color: T.text }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {fmt.symbol(item.symbol)}
          </Text>

          {/* Tinted pill badge: blue tint for `buy`, red tint for `sell`. The iPhone plain look
              drops the tint and shows "buy 0.1" / "sell 0.1" as colored text. */}
          <View style={[
            styles.sideBadge,
            isBuy
              ? { backgroundColor: 'rgba(37,99,235,0.15)' }
              : { backgroundColor: 'rgba(220,38,38,0.12)' },
            plain && styles.sideBadgePlain,
          ]}>
            {/* Side label ("buy" or "sell") colored with the theme's buy/sell hover token. */}
            <Text style={[styles.sideText, plain && styles.sideTextPlain, { color: isBuy ? T.trading.buy.hover : T.trading.sell.hover }]} maxFontSizeMultiplier={1.35}>
              {item.side}
            </Text>
          </View>

          {/* Traded lot volume (preserves micro-lots so active trades never round to 0.00). */}
          <Text
            maxFontSizeMultiplier={1.35}
            style={[
              styles.volume,
              plain && styles.volumePlain,
              { color: plain ? (isBuy ? T.trading.buy.hover : T.trading.sell.hover) : T.textMuted },
            ]}
          >
            {formatTradePositionLotSize(livePosition.volume)}
          </Text>
        </View>

        {/* Line 3: Entry price -> Live market price progression. */}
        <View style={styles.priceLeft}>
          {/* Position open price formatted to exact backend/LP instrument decimals. */}
          <Text style={[styles.price, plain && styles.pricePlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {Number.isFinite(item.openPrice) ? formatBackendPrice(item.openPrice, '---', priceDigits) : '---'}
          </Text>

          {/* Right-pointing arrow icon separating open price from live price. */}
          <Ionicons name="arrow-forward-outline" size={plain ? 12 : 14} color={T.textSub} style={styles.arrow} />

          {/* Live mark price updating on every symbol tick. */}
          <Text style={[styles.price, plain && styles.pricePlain, { color: T.textSub }]} numberOfLines={1} maxFontSizeMultiplier={1.35}>
            {Number.isFinite(livePrice) ? formatBackendPrice(livePrice, '---', priceDigits) : '---'}
          </Text>
        </View>
      </View>

      {/* Right column stack: Live floating Profit/Loss on top, broker open timestamp below. */}
      <View style={styles.rightCol}>
        {/* Live floating P/L with currency code, colored green when >= 0 and red when < 0. The
            iPhone plain look shows the bare number without "+" and without the currency
            (the currency is in the top bar's total). */}
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.35}
          style={[styles.pnl, plain && styles.pnlPlain, { color: displayPnl >= 0 ? T.trading.profit : T.trading.loss }]}
        >
          {plain
            ? formatLivePositionPnl(displayPnl).replace(/^\+/, '')
            : `${formatLivePositionPnl(displayPnl)} ${pnlCurrency}`}
        </Text>

        {/* Formatted broker open date and time with wider spacing between date and clock time. */}
        {plain ? null : (
          <Text style={[styles.dateRight, { color: T.textSub }]} maxFontSizeMultiplier={1.35}>
            {formatBrokerTime(item.openTime).replace(' ', '   ')}
          </Text>
        )}
      </View>
    </View>
  );
});

// Inner implementation of the Open Position card row before `React.memo` wrapping.
function TradePositionRowComponent({
  item,
  onPress,
  onLongPress,
  onExpandChange,
  onBulkPress,
  onCloseSellPress,
  onSwipeActiveChange,
  closeSellDisabled = false,
  pnlCurrency = 'USD',
  selected = false,
  active = true,
  plain = false,
}: {
  // Position snapshot for this row (id, symbol, side, volume, openPrice, sl, tp, swap, openTime, etc.).
  item: PositionItem;

  // Row press callback (kept for prop-contract compatibility; tapping the card body toggles `expanded`).
  onPress: (item: PositionItem) => void;

  // Long-press callback that opens the MT5-style position action sheet in `TradeScreen`.
  onLongPress: (item: PositionItem) => void;

  // Optional callback notifying `TradeScreen` when this row expands or collapses so the top-bar Modify icon targets it.
  onExpandChange?: (item: PositionItem, expanded: boolean) => void;

  // Optional callback for the Bulk Operations button inside the swipe drawer.
  onBulkPress?: () => void;

  // Optional callback for the Close Sell Positions button inside the swipe drawer.
  onCloseSellPress?: () => void;

  // Optional callback notifying the parent FlatList when a horizontal swipe starts/ends so the list locks vertical movement.
  onSwipeActiveChange?: (swiping: boolean, rowId?: string) => void;

  // When true, disables the Close Sell Positions swipe action (for example when all open positions are Buy).
  closeSellDisabled?: boolean;

  // Account currency code appended after the live P/L number (defaults to `'USD'`).
  pnlCurrency?: string;

  // Whether this row is currently highlighted/selected in the UI.
  selected?: boolean;

  // Whether the Trade screen and this row are currently visible/active for live WebSocket subscriptions.
  active?: boolean;

  // iPhone plain look (the iOS Trade screen): the row is drawn straight on the app background,
  // without the card, the ticket line and the date line. Android never sets this.
  plain?: boolean;
}) {
  // Read the current theme color palette (`T`) and measure actual swipe-drawer width via `onLayout`
  // (falling back smoothly to clamped initial window width without subscribing every row to
  // `useWindowDimensions` resize listeners).
  const T = useTheme();
  const rawDims = typeof Dimensions?.get === 'function' ? Dimensions.get('window') : undefined;
  const fallbackActionsWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? Math.min(TRADE_ROW_ACTIONS_WIDTH, Math.max(160, Math.round(rawDims.width - (plain ? 0 : 32))))
      : TRADE_ROW_ACTIONS_WIDTH;
  const measuredActionsWidthRef = useRef(0);
  const actionsWidthShared = useSharedValue(fallbackActionsWidth);
  useEffect(() => {
    if (measuredActionsWidthRef.current <= 0) {
      actionsWidthShared.value = fallbackActionsWidth;
    }
  }, [actionsWidthShared, fallbackActionsWidth]);

  const handleRowLayout = useCallback((event: LayoutChangeEvent) => {
    const measuredRowWidth = Math.round(event.nativeEvent.layout.width);
    if (measuredRowWidth > 0) {
      const nextActionsWidth = Math.min(TRADE_ROW_ACTIONS_WIDTH, Math.max(160, measuredRowWidth));
      measuredActionsWidthRef.current = nextActionsWidth;
      actionsWidthShared.value = nextActionsWidth;
    }
  }, [actionsWidthShared]);

  // Read whether Dark Mode is active (`true` = dark, `false` = light).
  const isDark = useIsDarkTheme();

  // Selector to update the global active chart symbol when the user taps the Chart button in the swipe drawer.
  const setChartSymbol = useUserPreferences((s) => s.setChartSymbol);

  // Selector to seed the positions store with `item` right before opening the Close/Modify overlay host.
  const primePositionSnapshot = usePositionsState((state) => state.primePositionSnapshot);

  // True when this position is a LONG (`buy`) position; false when SHORT (`sell`).
  const isBuy = item.side === 'buy';

  // Local UI state tracking whether the bottom details grid (`OPEN`, `Ticket`, `Swap`, `Commission`) is expanded.
  const [expanded, setExpanded] = useState(false);
  // Lazy-mounted swipe drawer state: mounts on gesture start and unmounts after close settles (RAM-safe).
  const [overlayMounted, setOverlayMounted] = useState(false);

  // Pure JS mirror of whether the swipe drawer is currently open/partially visible.
  const overlayOpenRef = useRef(false);

  // Tracks whether an open/close spring animation is currently running.
  const overlayAnimatingRef = useRef(false);

  // Stable string key for this row used by multi-open-row swipe coordination.
  const rowId = String(item.id);

  // Tracks whether a UI-thread horizontal swipe is currently active on this row (suppresses tap-to-expand/long-press).
  const swipeActiveRef = useRef(false);

  // Timestamp of the last horizontal swipe interaction so trailing taps/long-presses never toggle `expanded` and shift rows.
  const lastSwipeInteractionAtRef = useRef(0);

  // Local UI state that disables swipe-drawer buttons briefly after a tap so the user cannot double-trigger actions.
  const [overlayActionLocked, setOverlayActionLocked] = useState(false);

  // Synchronous ref mirror of `overlayActionLocked` so same-frame double taps are blocked immediately before React re-renders.
  const overlayActionLockRef = useRef(false);

  // UI-thread mirror of `overlayActionLockRef` so RNGH pan ignores drags while an action tap is settling.
  const overlayActionLockedShared = useSharedValue(false);

  // Timer ref holding the 320ms cooldown timeout that unlocks swipe-drawer buttons after an action runs.
  const overlayActionReleaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tracks finger start coordinates on the card body so vertical scroll drags do not accidentally trigger `toggleExpand`.
  const rowTouchStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  // Timestamp of the last card-body tap so a second tap within 320ms opens Modify Position (double-tap).
  const lastCardTapAtRef = useRef(0);

  // Shared Reanimated horizontal offset for the swipe drawer (`270` = hidden off the right edge, `0` = fully open).
  const translateX = useSharedValue(TRADE_ROW_ACTIONS_WIDTH); // Start deeply closed (pushed right)

  // Shared value storing `translateX.value` at the start of a swipe gesture so drag deltas add smoothly.
  const startX = useSharedValue(0);

  // Shared value storing `event.translationX` at pan activation so the ±14px offset never jumps on frame 1.
  const startDragX = useSharedValue(0);

  // Shared UI-thread guard tracking whether the current pan gesture engaged the swipe drawer.
  const panActiveShared = useSharedValue(false);

  // Shared value mirroring whether the drawer is open on the UI thread so right-swiping a closed row is a smooth no-op.
  const overlayOpenShared = useSharedValue(false);

  // Keep prop retained for parent contract compatibility; RNGH handles horizontal/vertical arbitration natively on UI thread without locking FlatList scrollEnabled.
  void onSwipeActiveChange;

  // Records a swipe gesture timestamp and marks any active card touch as moved so `toggleExpand` cannot fire and resize the row.
  const markSwipeInteraction = useCallback(() => {
    lastSwipeInteractionAtRef.current = Date.now();
    if (rowTouchStartRef.current) {
      rowTouchStartRef.current.moved = true;
    }
  }, []);

  // Finalizes closed-drawer refs on JS only after the closing spring actually settles.
  const markOverlayClosed = useCallback(() => {
    setOverlayMounted(false);
    overlayOpenRef.current = false;
    overlayAnimatingRef.current = false;
    openSwipeRowIds.delete(rowId);
  }, [rowId]);

  // Clears the in-flight animation flag once an opening spring finishes.
  const markOverlayOpenSettled = useCallback(() => {
    overlayAnimatingRef.current = false;
  }, []);

  // Springs the right-hand action drawer back to its closed position (`translateX = 270`).
  const closeOverlay = useCallback(() => {
    overlayAnimatingRef.current = true;
    overlayOpenShared.value = false;
    openSwipeRowIds.delete(rowId);
    translateX.value = withSpring(
      TRADE_ROW_ACTIONS_WIDTH,
      { damping: 20, stiffness: 200, overshootClamping: true },
      (finished) => {
        if (finished) {
          runOnJS(markOverlayClosed)();
        }
      },
    );
  }, [markOverlayClosed, overlayOpenShared, rowId, translateX]);

  // Shared swipe-start bookkeeping on JS: suppress tap-to-expand without triggering FlatList scrollEnabled re-renders.
  const handleSwipeGestureStart = useCallback(() => {
    setOverlayMounted(true);
    swipeActiveRef.current = true;
    markSwipeInteraction();
  }, [markSwipeInteraction]);

  // Shared swipe-end bookkeeping on JS: suppress trailing tap-to-expand and sync open-row state.
  const handleSwipeGestureEnd = useCallback((opened: boolean) => {
    swipeActiveRef.current = false;
    markSwipeInteraction();
    overlayOpenRef.current = opened;
    overlayAnimatingRef.current = false;
    if (opened) {
      setOverlayMounted(true);
      openSwipeRowIds.add(rowId);
    } else {
      openSwipeRowIds.delete(rowId);
    }
  }, [markSwipeInteraction, rowId]);

  // Register this row's close handler for tab-blur/background cleanup.
  useEffect(() => {
    swipeRowCloseHandlers.set(rowId, closeOverlay);
    return () => {
      if (swipeRowCloseHandlers.get(rowId) === closeOverlay) {
        swipeRowCloseHandlers.delete(rowId);
      }
      openSwipeRowIds.delete(rowId);
      swipeActiveRef.current = false;
      cancelAnimation(translateX);
    };
  }, [closeOverlay, rowId]);

  // Collapse only rows that are no longer registered as intentionally open when leaving the active viewport/tab.
  useEffect(() => {
    if (!active) {
      if (!openSwipeRowIds.has(rowId)) {
        setOverlayMounted(false);
        cancelAnimation(translateX);
        overlayOpenRef.current = false;
        overlayAnimatingRef.current = false;
        overlayOpenShared.value = false;
        panActiveShared.value = false;
        translateX.value = TRADE_ROW_ACTIONS_WIDTH;
      }
      swipeActiveRef.current = false;
    }
  }, [active, overlayOpenShared, panActiveShared, rowId, translateX]);

  // Settle cleanly if the OS interrupts an in-flight swipe
  // (e.g., iOS Face ID, Control Center, notification sheet, or backgrounding),
  // sharing a single module-level lifecycle handler across all mounted rows.
  useEffect(() => registerTradeRowSwipeSuspendHandler(rowId, () => {
    if (!swipeActiveRef.current) return;
    swipeActiveRef.current = false;
    panActiveShared.value = false;
    closeOverlay();
  }), [closeOverlay, panActiveShared, rowId]);

  // Cancel every row shared value on unmount and on backgrounding so no
  // worklet retains stale Fabric ShadowNodes across Activity teardown.
  useEffect(() => {
    const cancelRowAnimations = () => {
      cancelAnimation(translateX);
      cancelAnimation(startX);
      cancelAnimation(startDragX);
      cancelAnimation(actionsWidthShared);
      cancelAnimation(overlayActionLockedShared);
      cancelAnimation(panActiveShared);
      cancelAnimation(overlayOpenShared);
    };
    // Background fan-out entry point: rows with no active swipe offset or
    // running animation skip the cancel entirely (no Fabric/no-op commits).
    const cancelRowAnimationsOnBackground = () => {
      const hasActiveSwipeOrAnimation = Boolean(
        swipeActiveRef.current ||
        panActiveShared.value ||
        overlayAnimatingRef.current ||
        overlayOpenRef.current ||
        overlayOpenShared.value ||
        translateX.value !== TRADE_ROW_ACTIONS_WIDTH,
      );
      if (!hasActiveSwipeOrAnimation) {
        return;
      }
      cancelRowAnimations();
    };
    rowBackgroundCancelHandlers.add(cancelRowAnimationsOnBackground);
    attachSharedRowAppStateListener();
    const appStateSub = {
      remove: () => {
        rowBackgroundCancelHandlers.delete(cancelRowAnimationsOnBackground);
        detachSharedRowAppStateListenerIfIdle();
      },
    };
    return () => {
      appStateSub.remove();
      cancelRowAnimations();
    };
  }, [actionsWidthShared, overlayActionLockedShared, overlayOpenShared, panActiveShared, startDragX, startX, translateX]);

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
      overlayActionLockedShared.value = false;
      setOverlayActionLocked(false);
      overlayActionReleaseTimeoutRef.current = null;
    };

    if (delay > 0) {
      overlayActionReleaseTimeoutRef.current = setTimeout(finalize, delay);
      return;
    }

    finalize();
  };

  // Guards and executes a swipe-drawer button press: locks the drawer, runs `action()`, and skips
  // the close spring / dim flash when `skipCloseAnimation` is set or `action()` already removed this row at 0ms.
  const runOverlayAction = (
    action: () => void,
    options?: { skipCloseAnimation?: boolean },
  ) => {
    if (overlayActionLockRef.current) {
      return;
    }

    overlayActionLockRef.current = true;
    overlayActionLockedShared.value = true;
    if (options?.skipCloseAnimation) {
      action();
      releaseOverlayActionLock(320);
      return;
    }

    action();
    const stillOpen = usePositionsState.getState().positions.some((pos) => pos.id === item.id);
    if (!stillOpen) {
      releaseOverlayActionLock(320);
      return;
    }

    setOverlayActionLocked(true);
    closeOverlay();
    releaseOverlayActionLock(320);
  };

  // Unified UI-thread horizontal pan gesture across iOS, Android, and Web.
  // Vertical list scrolling is preserved natively by RNGH (`failOffsetY([-12, 12])`) without locking FlatList scrollEnabled.
  // Disabled while the Trade tab is hidden (`active === false`) so off-screen retained rows
  // never participate in `RNGestureHandlerRootView.dispatchTouchEvent` (`RTX5-MOBILE-3Y`).
  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(active)
        // Activate only after horizontal movement exceeds `TRADE_ROW_SWIPE_ACTIVE_OFFSET_X` (±14px).
        .activeOffsetX(TRADE_ROW_SWIPE_ACTIVE_OFFSET_X)

        // Fail and yield natively to vertical FlatList scrolling if vertical movement exceeds `TRADE_ROW_SWIPE_FAIL_OFFSET_Y` (±12px).
        .failOffsetY(TRADE_ROW_SWIPE_FAIL_OFFSET_Y)

        // Capture the drawer's current `translateX` and activation drag offset cleanly on the UI thread.
        .onStart((event) => {
          'worklet';
          if (overlayActionLockedShared.value) {
            panActiveShared.value = false;
            return;
          }
          if (!overlayOpenShared.value && translateX.value >= TRADE_ROW_ACTIONS_WIDTH - 1 && event.translationX >= 0) {
            startX.value = TRADE_ROW_ACTIONS_WIDTH;
            startDragX.value = event.translationX;
            panActiveShared.value = false;
            return;
          }
          cancelAnimation(translateX);
          startX.value = translateX.value;
          startDragX.value = event.translationX;
          panActiveShared.value = true;
          runOnJS(handleSwipeGestureStart)();
        })

        // Clamp `translateX` between `0` (fully open) and `270` (fully closed) at 120Hz on the UI thread.
        // Ignore rightward drags when the drawer is already closed so closed rows never jitter.
        .onUpdate((event) => {
          'worklet';
          if (overlayActionLockedShared.value) {
            return;
          }
          if (!panActiveShared.value) {
            if (!overlayOpenShared.value && startX.value >= TRADE_ROW_ACTIONS_WIDTH - 1 && event.translationX >= 0) {
              return;
            }
            cancelAnimation(translateX);
            startX.value = translateX.value;
            startDragX.value = event.translationX;
            panActiveShared.value = true;
            runOnJS(handleSwipeGestureStart)();
          }
          const activeActionsWidth =
            actionsWidthShared.value > 0 ? actionsWidthShared.value : TRADE_ROW_ACTIONS_WIDTH;
          const deltaX = (event.translationX - startDragX.value) * (TRADE_ROW_ACTIONS_WIDTH / activeActionsWidth);
          const nextX = startX.value + deltaX;
          const clampedX = Math.max(0, Math.min(TRADE_ROW_ACTIONS_WIDTH, nextX));
          translateX.value = clampedX;
          overlayOpenShared.value = clampedX < TRADE_ROW_ACTIONS_WIDTH - 1;
        })

        // Snap the drawer closed on a rightward fling, open on a leftward fling or past the halfway mark, else closed.
        .onEnd((event) => {
          'worklet';
          if (!panActiveShared.value) {
            return;
          }
          let shouldOpen = false;
          if (event.velocityX > TRADE_ROW_SWIPE_CLOSE_VELOCITY_X) {
            shouldOpen = false;
          } else if (event.velocityX < TRADE_ROW_SWIPE_OPEN_VELOCITY_X || translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2) {
            shouldOpen = true;
          }
          overlayOpenShared.value = shouldOpen;
          translateX.value = withSpring(
            shouldOpen ? 0 : TRADE_ROW_ACTIONS_WIDTH,
            { damping: 20, stiffness: 200, overshootClamping: true },
            (finished) => {
              if (finished) {
                runOnJS(shouldOpen ? markOverlayOpenSettled : markOverlayClosed)();
              }
            },
          );
          panActiveShared.value = false;
          runOnJS(handleSwipeGestureEnd)(shouldOpen);
        })

        // Always settle interrupted/cancelled gestures cleanly on the UI thread so the drawer never freezes half-open.
        .onFinalize((_event, success) => {
          'worklet';
          if (!panActiveShared.value) {
            return;
          }
          panActiveShared.value = false;
          if (!success) {
            const shouldOpen = translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2;
            overlayOpenShared.value = shouldOpen;
            translateX.value = withSpring(
              shouldOpen ? 0 : TRADE_ROW_ACTIONS_WIDTH,
              { damping: 20, stiffness: 200, overshootClamping: true },
              (finished) => {
                if (finished) {
                  runOnJS(shouldOpen ? markOverlayOpenSettled : markOverlayClosed)();
                }
              },
            );
            runOnJS(handleSwipeGestureEnd)(shouldOpen);
          } else {
            runOnJS(handleSwipeGestureEnd)(overlayOpenShared.value);
          }
        }),
    [actionsWidthShared, active, handleSwipeGestureEnd, handleSwipeGestureStart, markOverlayClosed, markOverlayOpenSettled, overlayActionLockedShared, overlayOpenShared, panActiveShared, startDragX, startX, translateX],
  );

  // Reanimated style that translates `OverlayActions` horizontally along the X axis, clamped on narrow (< 320dp) screens.
  const overlayStyle = useAnimatedStyle(() => {
    const width = actionsWidthShared.value;
    return {
      width,
      transform: [{ translateX: translateX.value * (width / TRADE_ROW_ACTIONS_WIDTH) }],
    };
  });

  // Live quote snapshot kept current by `TradePositionRowLiveHeader` via ref without triggering
  // parent row re-renders on market ticks.
  const liveQuoteRef = useRef<Partial<QuoteItem> | undefined>(undefined);
  const liveQuote = liveQuoteRef.current ?? getLatestLiveSymbolQuote(item.symbol);

  // Toggles the expanded bottom details grid immediately (no global LayoutAnimation that could
  // bleed into adjacent row removals or summary header updates). Never expands/shrinks this row during
  // or immediately after a swipe, and tapping an open swipe row simply closes its drawer without moving rows.
  const toggleExpand = () => {
    const moved = Boolean(rowTouchStartRef.current?.moved);
    rowTouchStartRef.current = null;
    if (
      moved ||
      swipeActiveRef.current ||
      Date.now() - lastSwipeInteractionAtRef.current < TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS
    ) {
      return;
    }

    if (overlayOpenRef.current || overlayAnimatingRef.current) {
      closeOverlay();
      return;
    }

    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    onExpandChange?.(item, nextExpanded);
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

  // Card-body tap: a single tap toggles the expanded details grid, while a second tap
  // within 320ms opens Modify Position straight away (matching double-click on the web
  // terminal). A tap that moved, started during a swipe, or lands inside the swipe
  // suppress window never counts as the second tap and simply runs the normal toggle.
  const handleCardPress = () => {
    if (overlayOpenRef.current || overlayAnimatingRef.current) {
      rowTouchStartRef.current = null;
      lastCardTapAtRef.current = 0;
      closeOverlay();
      return;
    }

    const moved = Boolean(rowTouchStartRef.current?.moved);
    const now = Date.now();
    if (
      !moved &&
      !swipeActiveRef.current &&
      now - lastSwipeInteractionAtRef.current >= TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS &&
      lastCardTapAtRef.current > 0 &&
      now - lastCardTapAtRef.current <= 320
    ) {
      lastCardTapAtRef.current = 0;
      navigateToModifyPosition();
      return;
    }

    lastCardTapAtRef.current = now;
    toggleExpand();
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

    safeRouterNavigate(router, { pathname: '/trade/order-ticket', params: { symbol: item.symbol, origin: 'trade' } });
    prefetchOrderTicketData(tradingLogin, item.symbol);
  };

  // Keep latest live closure values in a ref so the 6 callbacks passed to `React.memo(OverlayActions)`
  // retain stable identities across 10-30Hz live quote ticks, skipping 19-view overlay re-renders per tick.
  const overlayActionCtxRef = useRef({
    runOverlayAction,
    item,
    liveQuote,
    tradingLogin,
    navigateToModifyPosition,
    navigateToOrderTicket,
    setChartSymbol,
    onBulkPress,
    onCloseSellPress,
  });
  overlayActionCtxRef.current = {
    runOverlayAction,
    item,
    liveQuote,
    tradingLogin,
    navigateToModifyPosition,
    navigateToOrderTicket,
    setChartSymbol,
    onBulkPress,
    onCloseSellPress,
  };

  const handleOverlayClose = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(() => closePositionImmediately(ctx.item, {
      quote: ctx.liveQuote,
      resolvedLogin: ctx.tradingLogin,
    }));
  }, []);

  const handleOverlayModify = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(ctx.navigateToModifyPosition);
  }, []);

  const handleOverlayOrderTicket = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(ctx.navigateToOrderTicket);
  }, []);

  const handleOverlayOpenChart = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(() => {
      ctx.setChartSymbol(ctx.item.symbol);
      safeRouterPush(router, '/(tabs)/chart');
    });
  }, [router]);

  const handleOverlayBulk = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    if (ctx.onBulkPress) {
      ctx.runOverlayAction(ctx.onBulkPress);
    }
  }, []);

  const handleOverlayCloseSell = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    if (ctx.onCloseSellPress) {
      ctx.runOverlayAction(ctx.onCloseSellPress);
    }
  }, []);

  // Reference unused props for parameter destructuring without lint warnings.
  void onPress;

  const cardContent = (
    /* Outer rounded position card container with theme surface and border (no tap/card shadow). */
    <Animated.View
      collapsable={false}
      onLayout={handleRowLayout}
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

        // iPhone plain look: no card shell, the row sits straight on the app background.
        plain && styles.rowPlain,
      ]}
    >
      {/* Main tappable card body: tap toggles the expanded 2x2 detail grid; long-press opens the position menu sheet.
          Touch movement tracking ensures vertical scroll drags on the card never trigger `toggleExpand`. */}
      <Pressable
        unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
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
          if (dx > 6 || dy > 6) {
            start.moved = true;
          }
        }}
        onTouchCancel={() => {
          if (rowTouchStartRef.current) {
            rowTouchStartRef.current.moved = true;
          }
        }}
        onPress={handleCardPress}
        onLongPress={() => {
          if (
            rowTouchStartRef.current?.moved ||
            swipeActiveRef.current ||
            overlayOpenRef.current ||
            Date.now() - lastSwipeInteractionAtRef.current < TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS
          ) {
            return;
          }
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
        {/* Top summary row isolated inside a self-subscribing live leaf so market ticks
            only re-render price/PnL without running the parent's swipe/gesture hooks. */}
        <TradePositionRowLiveHeader
          item={item}
          active={active}
          plain={plain}
          pnlCurrency={pnlCurrency}
          T={T}
          isBuy={isBuy}
          liveQuoteRef={liveQuoteRef}
          overlayActionCtxRef={overlayActionCtxRef}
        />

        {/* Optional inline SL / TP badge bar rendered when Stop Loss or Take Profit is set on the position.
            Tapping a badge opens Modify Position directly, without expanding the card first. */}
        {(!!item.sl || !!item.tp) && (
          <View style={styles.slTpRow}>
            {/* Stop Loss pill badge (accent color). */}
            {!!item.sl && (
              <FastPressable onPress={navigateToModifyPosition} hitSlop={6} style={styles.slTpBadge}>
                <Text maxFontSizeMultiplier={1.35} style={[styles.slTpText, plain && styles.slTpTextPlain, { color: T.accent }]}>SL {formatBackendPrice(item.sl)}</Text>
              </FastPressable>
            )}

            {/* Take Profit pill badge (green `#388E3C`). */}
            {!!item.tp && (
              <FastPressable onPress={navigateToModifyPosition} hitSlop={6} style={styles.slTpBadge}>
                <Text maxFontSizeMultiplier={1.35} style={[styles.slTpText, plain && styles.slTpTextPlain, { color: '#388E3C' }]}>TP {formatBackendPrice(item.tp)}</Text>
              </FastPressable>
            )}
          </View>
        )}
      </Pressable>

      {/* ── Expanded Details ── */}
      {expanded && (
        // Institutional 2x2 key-value ledger grid (flush to the left & right row gutters).
        // Position editing lives in the Trade top bar (icon before "+"), swipe drawer, and long-press sheet.
        <View style={[styles.expandedSection, plain && styles.expandedSectionPlain, { borderTopColor: dividerColor }]}>
          {/* Symmetric 2x2 tabular metadata grid: Row 1 = OPEN | Ticket, Row 2 = Swap | Commission */}
          <View style={styles.detailGrid}>
            {/* Left column: OPEN price */}
            <View style={styles.detailPairCell}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>OPEN</Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.25}
                style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}
              >
                {formatBackendPrice(item.openPrice)}
              </Text>
            </View>

            <View style={[styles.detailColDivider, { backgroundColor: dividerColor }]} />

            {/* Right column: Position Ticket ID (`#id`) */}
            <View style={styles.detailPairCell}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Ticket</Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.25}
                style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}
              >
                #{item.id}
              </Text>
            </View>
          </View>

          <View style={[styles.detailGrid, styles.detailGridLast]}>
            {/* Left column: Rollover Swap fee (highlighted in loss red when non-zero) */}
            <View style={styles.detailPairCell}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Swap</Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.25}
                style={[
                  styles.detailValue,
                  plain && styles.detailValuePlain,
                  { color: (Number.isFinite(item.swap) ? item.swap : 0) !== 0 ? T.trading.loss : detailColor },
                ]}
              >
                {Number.isFinite(item.swap) ? item.swap.toFixed(2) : '0.00'}
              </Text>
            </View>

            <View style={[styles.detailColDivider, { backgroundColor: dividerColor }]} />

            {/* Right column: Entry Commission (already settled into Balance at open) */}
            <View style={styles.detailPairCell}>
              <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Commission</Text>
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                maxFontSizeMultiplier={1.25}
                style={[
                  styles.detailValue,
                  plain && styles.detailValuePlain,
                  { color: (item.commission ?? 0) !== 0 ? T.trading.loss : detailColor },
                ]}
              >
                {(Number.isFinite(item.commission) ? (item.commission ?? 0) : 0).toFixed(2)}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* Render overlay on top within a clipping wrapper so shadows stay intact (lazy-mounted on swipe start, unmounted after close settles) */}
      {active && overlayMounted ? (
        // Rounded clipping mask (`overflow: 'hidden'`) with `removeClippedSubviews={false}` so Android never detaches/clips the drawer mid-translation.
        <View
          collapsable={false}
          removeClippedSubviews={false}
          style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: plain ? 0 : 16 }]}
          pointerEvents="box-none"
        >
          <OverlayActions
            T={T}
            isDark={isDark}
            dividerColor={dividerColor}
            overlayActionLocked={overlayActionLocked}
            overlayStyle={overlayStyle}
            onClose={handleOverlayClose}
            onModify={handleOverlayModify}
            onOrderTicket={handleOverlayOrderTicket}
            onOpenChart={handleOverlayOpenChart}
            onBulk={onBulkPress ? handleOverlayBulk : undefined}
            onCloseSell={onCloseSellPress ? handleOverlayCloseSell : undefined}
            closeSellDisabled={closeSellDisabled}
          />
        </View>
      ) : null}
    </Animated.View>
  );

  return (
    // Wrap the card in unified UI-thread RNGH `GestureDetector` across iOS, Android, and Web (`touchAction="pan-y"` lets vertical scrolls pass through cleanly).
    <GestureDetector gesture={panGesture} touchAction="pan-y">
      {cardContent}
    </GestureDetector>
  );
}

type TradePositionRowProps = Parameters<typeof TradePositionRowComponent>[0];

/**
 * Worklet-free TradePositionRow for legacy Android binaries (< 103 running
 * `react-native-worklets@0.13.0`, `RTX5-MOBILE-3W` / `RTX5-MOBILE-4E`). Uses pure RN
 * Core `PanResponder` + `Animated.Value` (`useNativeDriver: true`) — zero RNGH
 * `<GestureDetector>` (which internally invokes `Reanimated.useSharedValue` +
 * `Reanimated.useEvent` even for `.runOnJS(true)` gestures) — so every open position
 * card allocates zero Reanimated `SharedValue`s, zero `SerializableArray` closures,
 * and zero `AndroidUIScheduler.triggerUI` / `RetainingSerializableStore` entries while
 * keeping smooth horizontal swipe & vertical scroll.
 */
function TradePositionRowLegacyAndroid({
  item,
  onPress,
  onLongPress,
  onExpandChange,
  onBulkPress,
  onCloseSellPress,
  onSwipeActiveChange,
  closeSellDisabled = false,
  pnlCurrency = 'USD',
  selected = false,
  active = true,
  plain = false,
}: TradePositionRowProps) {
  const T = useTheme();
  const rawDims = typeof Dimensions?.get === 'function' ? Dimensions.get('window') : undefined;
  const fallbackActionsWidth =
    typeof rawDims?.width === 'number' && Number.isFinite(rawDims.width) && rawDims.width > 0
      ? Math.min(TRADE_ROW_ACTIONS_WIDTH, Math.max(160, Math.round(rawDims.width - (plain ? 0 : 32))))
      : TRADE_ROW_ACTIONS_WIDTH;
  const [actionsWidth, setActionsWidth] = useState(fallbackActionsWidth);
  const actionsWidthRef = useRef(fallbackActionsWidth);

  const handleRowLayout = useCallback((event: LayoutChangeEvent) => {
    const measuredRowWidth = Math.round(event.nativeEvent.layout.width);
    if (measuredRowWidth > 0) {
      const nextActionsWidth = Math.min(TRADE_ROW_ACTIONS_WIDTH, Math.max(160, measuredRowWidth));
      actionsWidthRef.current = nextActionsWidth;
      setActionsWidth((prev) => (prev === nextActionsWidth ? prev : nextActionsWidth));
    }
  }, []);

  const isDark = useIsDarkTheme();
  const setChartSymbol = useUserPreferences((s) => s.setChartSymbol);
  const primePositionSnapshot = usePositionsState((state) => state.primePositionSnapshot);
  const isBuy = item.side === 'buy';

  const [expanded, setExpanded] = useState(false);
  const [overlayMounted, setOverlayMounted] = useState(false);
  const overlayOpenRef = useRef(false);
  const overlayAnimatingRef = useRef(false);
  const rowId = String(item.id);
  const swipeActiveRef = useRef(false);
  const lastSwipeInteractionAtRef = useRef(0);
  const [overlayActionLocked, setOverlayActionLocked] = useState(false);
  const overlayActionLockRef = useRef(false);
  const overlayActionReleaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowTouchStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const lastCardTapAtRef = useRef(0);

  const translateXAnim = useRef(new RNAnimated.Value(fallbackActionsWidth)).current;
  const translateXValueRef = useRef(fallbackActionsWidth);
  const startXRef = useRef(fallbackActionsWidth);
  const startDragXRef = useRef(0);
  const panActiveRef = useRef(false);

  void onSwipeActiveChange;
  void onPress;

  const markSwipeInteraction = useCallback(() => {
    lastSwipeInteractionAtRef.current = Date.now();
    if (rowTouchStartRef.current) {
      rowTouchStartRef.current.moved = true;
    }
  }, []);

  const markOverlayClosed = useCallback(() => {
    setOverlayMounted(false);
    overlayOpenRef.current = false;
    overlayAnimatingRef.current = false;
    openSwipeRowIds.delete(rowId);
  }, [rowId]);

  const closeOverlay = useCallback(() => {
    overlayAnimatingRef.current = true;
    overlayOpenRef.current = false;
    openSwipeRowIds.delete(rowId);
    const closedOffset = actionsWidthRef.current;
    translateXValueRef.current = closedOffset;
    translateXAnim.stopAnimation();
    RNAnimated.spring(translateXAnim, {
      toValue: closedOffset,
      damping: 20,
      stiffness: 200,
      overshootClamping: true,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        markOverlayClosed();
      }
    });
  }, [markOverlayClosed, rowId, translateXAnim]);

  useEffect(() => {
    swipeRowCloseHandlers.set(rowId, closeOverlay);
    return () => {
      if (swipeRowCloseHandlers.get(rowId) === closeOverlay) {
        swipeRowCloseHandlers.delete(rowId);
      }
      openSwipeRowIds.delete(rowId);
      swipeActiveRef.current = false;
      translateXAnim.stopAnimation();
    };
  }, [closeOverlay, rowId, translateXAnim]);

  useEffect(() => {
    if (!active) {
      if (!openSwipeRowIds.has(rowId)) {
        setOverlayMounted(false);
        translateXAnim.stopAnimation();
        const closedOffset = actionsWidthRef.current;
        translateXValueRef.current = closedOffset;
        translateXAnim.setValue(closedOffset);
        overlayOpenRef.current = false;
        overlayAnimatingRef.current = false;
        panActiveRef.current = false;
      }
      swipeActiveRef.current = false;
    }
  }, [active, rowId, translateXAnim]);

  useEffect(() => registerTradeRowSwipeSuspendHandler(rowId, () => {
    if (!swipeActiveRef.current) return;
    swipeActiveRef.current = false;
    panActiveRef.current = false;
    closeOverlay();
  }), [closeOverlay, rowId]);

  useEffect(() => {
    const cancelLegacyRowAnimationsOnBackground = () => {
      if (
        swipeActiveRef.current ||
        panActiveRef.current ||
        overlayAnimatingRef.current ||
        overlayOpenRef.current
      ) {
        translateXAnim.stopAnimation();
      }
    };
    rowBackgroundCancelHandlers.add(cancelLegacyRowAnimationsOnBackground);
    attachSharedRowAppStateListener();
    return () => {
      rowBackgroundCancelHandlers.delete(cancelLegacyRowAnimationsOnBackground);
      detachSharedRowAppStateListenerIfIdle();
      translateXAnim.stopAnimation();
    };
  }, [translateXAnim]);

  useEffect(() => () => {
    if (overlayActionReleaseTimeoutRef.current) {
      clearTimeout(overlayActionReleaseTimeoutRef.current);
      overlayActionReleaseTimeoutRef.current = null;
    }
  }, []);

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

  const runOverlayAction = (
    action: () => void,
    options?: { skipCloseAnimation?: boolean },
  ) => {
    if (overlayActionLockRef.current) return;
    overlayActionLockRef.current = true;
    if (options?.skipCloseAnimation) {
      action();
      releaseOverlayActionLock(320);
      return;
    }
    action();
    const stillOpen = usePositionsState.getState().positions.some((pos) => pos.id === item.id);
    if (!stillOpen) {
      releaseOverlayActionLock(320);
      return;
    }
    setOverlayActionLocked(true);
    closeOverlay();
    releaseOverlayActionLock(320);
  };

  const settleSwipe = useCallback((shouldOpen: boolean) => {
    swipeActiveRef.current = false;
    panActiveRef.current = false;
    markSwipeInteraction();
    overlayOpenRef.current = shouldOpen;
    overlayAnimatingRef.current = true;
    const targetX = shouldOpen ? 0 : actionsWidthRef.current;
    translateXValueRef.current = targetX;
    if (shouldOpen) {
      setOverlayMounted(true);
      openSwipeRowIds.add(rowId);
    } else {
      openSwipeRowIds.delete(rowId);
    }
    translateXAnim.stopAnimation();
    RNAnimated.spring(translateXAnim, {
      toValue: targetX,
      damping: 20,
      stiffness: 200,
      overshootClamping: true,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        if (shouldOpen) {
          overlayAnimatingRef.current = false;
        } else {
          markOverlayClosed();
        }
      }
    });
  }, [markOverlayClosed, markSwipeInteraction, rowId, translateXAnim]);

  const activeRef = useRef(active);
  activeRef.current = active;
  const settleSwipeRef = useRef(settleSwipe);
  settleSwipeRef.current = settleSwipe;
  const markSwipeInteractionRef = useRef(markSwipeInteraction);
  markSwipeInteractionRef.current = markSwipeInteraction;

  const legacyPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gestureState) => {
          if (!activeRef.current || overlayActionLockRef.current) return false;
          const absDx = Math.abs(gestureState.dx);
          const absDy = Math.abs(gestureState.dy);
          if (absDy > 14 && absDy >= absDx) return false;
          if (absDx < 12) return false;
          const closedOffset = actionsWidthRef.current;
          if (!overlayOpenRef.current && translateXValueRef.current >= closedOffset - 1 && gestureState.dx >= 0) {
            return false;
          }
          return true;
        },
        onPanResponderGrant: (_evt, gestureState) => {
          translateXAnim.stopAnimation();
          startXRef.current = translateXValueRef.current;
          startDragXRef.current = gestureState.dx;
          panActiveRef.current = true;
          swipeActiveRef.current = true;
          setOverlayMounted(true);
          markSwipeInteractionRef.current();
        },
        onPanResponderMove: (_evt, gestureState) => {
          if (!panActiveRef.current || overlayActionLockRef.current) return;
          const closedOffset = actionsWidthRef.current;
          const nextX = startXRef.current + (gestureState.dx - startDragXRef.current);
          const clampedX = Math.max(0, Math.min(closedOffset, nextX));
          translateXValueRef.current = clampedX;
          translateXAnim.setValue(clampedX);
          overlayOpenRef.current = clampedX < closedOffset - 1;
        },
        onPanResponderRelease: (_evt, gestureState) => {
          if (!panActiveRef.current) return;
          const closedOffset = actionsWidthRef.current;
          const velocityPxPerSec = gestureState.vx * 1000;
          let shouldOpen = false;
          if (velocityPxPerSec > TRADE_ROW_SWIPE_CLOSE_VELOCITY_X) {
            shouldOpen = false;
          } else if (
            velocityPxPerSec < TRADE_ROW_SWIPE_OPEN_VELOCITY_X ||
            translateXValueRef.current < closedOffset / 2
          ) {
            shouldOpen = true;
          }
          settleSwipeRef.current(shouldOpen);
        },
        onPanResponderTerminate: () => {
          if (!panActiveRef.current) return;
          settleSwipeRef.current(translateXValueRef.current < actionsWidthRef.current / 2);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    [translateXAnim],
  );

  const legacyOverlayStyle = useMemo(
    () => ({
      width: actionsWidth,
      transform: [{ translateX: translateXAnim }],
    }),
    [actionsWidth, translateXAnim],
  );

  const liveQuoteRef = useRef<Partial<QuoteItem> | undefined>(undefined);
  const liveQuote = liveQuoteRef.current ?? getLatestLiveSymbolQuote(item.symbol);

  const toggleExpand = () => {
    const moved = Boolean(rowTouchStartRef.current?.moved);
    rowTouchStartRef.current = null;
    if (
      moved ||
      swipeActiveRef.current ||
      Date.now() - lastSwipeInteractionAtRef.current < TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS
    ) {
      return;
    }
    if (overlayOpenRef.current || overlayAnimatingRef.current) {
      closeOverlay();
      return;
    }
    const nextExpanded = !expanded;
    setExpanded(nextExpanded);
    onExpandChange?.(item, nextExpanded);
  };

  const detailColor = T.textSub;
  const detailLabelColor = T.textMuted;
  const dividerColor = isDark ? T.borderSubtle : T.border;
  const tradingLogin = resolveTradingLoginString();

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

  const navigateToModifyPosition = () => {
    if (isExistingPositionModifyBackendLocked()) {
      Alert.alert(SLTP_COMING_SOON_TITLE, getActiveSltpUnavailableMessage());
      return;
    }
    openPositionAction('modify');
  };

  const handleCardPress = () => {
    if (overlayOpenRef.current || overlayAnimatingRef.current) {
      rowTouchStartRef.current = null;
      lastCardTapAtRef.current = 0;
      closeOverlay();
      return;
    }
    const moved = Boolean(rowTouchStartRef.current?.moved);
    const now = Date.now();
    if (
      !moved &&
      !swipeActiveRef.current &&
      now - lastSwipeInteractionAtRef.current >= TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS &&
      lastCardTapAtRef.current > 0 &&
      now - lastCardTapAtRef.current <= 320
    ) {
      lastCardTapAtRef.current = 0;
      navigateToModifyPosition();
      return;
    }
    lastCardTapAtRef.current = now;
    toggleExpand();
  };

  const navigateToOrderTicket = () => {
    if (requestOrrnnDemoTradeAuth({
      kind: 'order-ticket',
      symbol: item.symbol,
      origin: 'trade',
    })) {
      return;
    }
    safeRouterNavigate(router, { pathname: '/trade/order-ticket', params: { symbol: item.symbol, origin: 'trade' } });
    prefetchOrderTicketData(tradingLogin, item.symbol);
  };

  const overlayActionCtxRef = useRef({
    runOverlayAction,
    item,
    liveQuote,
    tradingLogin,
    navigateToModifyPosition,
    navigateToOrderTicket,
    setChartSymbol,
    onBulkPress,
    onCloseSellPress,
  });
  overlayActionCtxRef.current = {
    runOverlayAction,
    item,
    liveQuote,
    tradingLogin,
    navigateToModifyPosition,
    navigateToOrderTicket,
    setChartSymbol,
    onBulkPress,
    onCloseSellPress,
  };

  const handleOverlayClose = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(() => closePositionImmediately(ctx.item, {
      quote: ctx.liveQuote,
      resolvedLogin: ctx.tradingLogin,
    }));
  }, []);

  const handleOverlayModify = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(ctx.navigateToModifyPosition);
  }, []);

  const handleOverlayOrderTicket = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(ctx.navigateToOrderTicket);
  }, []);

  const handleOverlayOpenChart = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    ctx.runOverlayAction(() => {
      ctx.setChartSymbol(ctx.item.symbol);
      safeRouterPush(router, '/(tabs)/chart');
    });
  }, [router]);

  const handleOverlayBulk = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    if (ctx.onBulkPress) {
      ctx.runOverlayAction(ctx.onBulkPress);
    }
  }, []);

  const handleOverlayCloseSell = useCallback(() => {
    const ctx = overlayActionCtxRef.current;
    if (ctx.onCloseSellPress) {
      ctx.runOverlayAction(ctx.onCloseSellPress);
    }
  }, []);

  return (
      <View
        collapsable={false}
        onLayout={handleRowLayout}
        {...legacyPanResponder.panHandlers}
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
          plain && styles.rowPlain,
        ]}
      >
        <Pressable
          unstable_pressDelay={0}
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
            if (dx > 6 || dy > 6) {
              start.moved = true;
            }
          }}
          onTouchCancel={() => {
            if (rowTouchStartRef.current) {
              rowTouchStartRef.current.moved = true;
            }
          }}
          onPress={handleCardPress}
          onLongPress={() => {
            if (
              rowTouchStartRef.current?.moved ||
              swipeActiveRef.current ||
              overlayOpenRef.current ||
              Date.now() - lastSwipeInteractionAtRef.current < TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS
            ) {
              return;
            }
            onLongPress(item);
          }}
          delayLongPress={400}
          style={styles.body}
        >
          <TradePositionRowLiveHeader
            item={item}
            active={active}
            plain={plain}
            pnlCurrency={pnlCurrency}
            T={T}
            isBuy={isBuy}
            liveQuoteRef={liveQuoteRef}
            overlayActionCtxRef={overlayActionCtxRef}
          />
          {(!!item.sl || !!item.tp) && (
            <View style={styles.slTpRow}>
              {!!item.sl && (
                <FastPressable onPress={navigateToModifyPosition} hitSlop={6} style={styles.slTpBadge}>
                  <Text maxFontSizeMultiplier={1.35} style={[styles.slTpText, plain && styles.slTpTextPlain, { color: T.accent }]}>SL {formatBackendPrice(item.sl)}</Text>
                </FastPressable>
              )}
              {!!item.tp && (
                <FastPressable onPress={navigateToModifyPosition} hitSlop={6} style={styles.slTpBadge}>
                  <Text maxFontSizeMultiplier={1.35} style={[styles.slTpText, plain && styles.slTpTextPlain, { color: '#388E3C' }]}>TP {formatBackendPrice(item.tp)}</Text>
                </FastPressable>
              )}
            </View>
          )}
        </Pressable>

        {expanded && (
          <View style={[styles.expandedSection, plain && styles.expandedSectionPlain, { borderTopColor: dividerColor }]}>
            <View style={styles.detailGrid}>
              <View style={styles.detailPairCell}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>OPEN</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.25} style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}>
                  {formatBackendPrice(item.openPrice)}
                </Text>
              </View>
              <View style={[styles.detailColDivider, { backgroundColor: dividerColor }]} />
              <View style={styles.detailPairCell}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Ticket</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.25} style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}>
                  #{item.id}
                </Text>
              </View>
            </View>
            <View style={[styles.detailGrid, styles.detailGridLast]}>
              <View style={styles.detailPairCell}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Swap</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.25} style={[styles.detailValue, plain && styles.detailValuePlain, { color: (Number.isFinite(item.swap) ? item.swap : 0) !== 0 ? T.trading.loss : detailColor }]}>
                  {Number.isFinite(item.swap) ? item.swap.toFixed(2) : '0.00'}
                </Text>
              </View>
              <View style={[styles.detailColDivider, { backgroundColor: dividerColor }]} />
              <View style={styles.detailPairCell}>
                <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Commission</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.82} maxFontSizeMultiplier={1.25} style={[styles.detailValue, plain && styles.detailValuePlain, { color: (item.commission ?? 0) !== 0 ? T.trading.loss : detailColor }]}>
                  {(Number.isFinite(item.commission) ? (item.commission ?? 0) : 0).toFixed(2)}
                </Text>
              </View>
            </View>
          </View>
        )}

        {active && overlayMounted ? (
          <View
            collapsable={false}
            removeClippedSubviews={false}
            style={[StyleSheet.absoluteFill, { overflow: 'hidden', borderRadius: plain ? 0 : 16 }]}
            pointerEvents="box-none"
          >
            <OverlayActions
              T={T}
              isDark={isDark}
              dividerColor={dividerColor}
              overlayActionLocked={overlayActionLocked}
              overlayStyle={legacyOverlayStyle}
              onClose={handleOverlayClose}
              onModify={handleOverlayModify}
              onOrderTicket={handleOverlayOrderTicket}
              onOpenChart={handleOverlayOpenChart}
              onBulk={onBulkPress ? handleOverlayBulk : undefined}
              onCloseSell={onCloseSellPress ? handleOverlayCloseSell : undefined}
              closeSellDisabled={closeSellDisabled}
              useRnAnimated
            />
          </View>
        ) : null}
      </View>
  );
}

function TradePositionRowPlatformDispatch(props: TradePositionRowProps) {
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <TradePositionRowLegacyAndroid {...props} />;
  }
  return <TradePositionRowComponent {...props} />;
}

// Memoized export that skips re-rendering the row unless its position object, active state, currency, or callbacks change.
export const TradePositionRow = memo(TradePositionRowPlatformDispatch, (prev, next) => (
  prev.item === next.item &&
  prev.pnlCurrency === next.pnlCurrency &&
  prev.selected === next.selected &&
  prev.active === next.active &&
  prev.plain === next.plain &&
  prev.onPress === next.onPress &&
  prev.onLongPress === next.onLongPress &&
  prev.onExpandChange === next.onExpandChange &&
  prev.onBulkPress === next.onBulkPress &&
  prev.onCloseSellPress === next.onCloseSellPress &&
  prev.onSwipeActiveChange === next.onSwipeActiveChange &&
  prev.closeSellDisabled === next.closeSellDisabled
));
