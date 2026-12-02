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
// 3. Tap-to-Expand 2x2 Details Grid & Long-Press Menu:
//    Tapping the card smoothly expands (`LayoutAnimation`) a 4-cell grid showing
//    `Limits` (tappable to Modify SL/TP), `OPEN` price, `Swap`, and `Ticket` ID.
//    Long-pressing opens the position menu sheet.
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
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Core React Native UI primitives, platform detection, and iOS PanResponder.
import { Alert, StyleSheet, Text, View, Platform, PanResponder } from 'react-native';

// Ionicons icon set used for the `->` price progression arrow (`arrow-forward-outline`).
import Ionicons from '@expo/vector-icons/Ionicons';

// Expo Router imperative navigation helper for opening Order Ticket or switching to the Chart tab.
import { router } from 'expo-router';

// Reanimated primitives for smooth 60fps spring-driven horizontal swipe drawer translation.
import Animated, { cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

// Gesture Handler primitives used for horizontal swipe detection on Android and Web.
import { GestureDetector, Gesture } from 'react-native-gesture-handler';

// Domain model type representing an open trading position item.
import { PositionItem } from '../../../domain/tradingModels';

// Hook returning the active Light or Dark theme color palette (`T`).
import { useTheme } from '../../theme/useTheme';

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

// Per-symbol WebSocket live quote hook (zero-throttle `commitIntervalMs = 0` for visible rows).
import { useLiveSymbolQuote } from '../../../query/websocket';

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


// Pure helper: returns the first positive finite number from `values`, or `undefined`.
function resolveFiniteTradeDetailNumber(...values: Array<number | null | undefined>): number | undefined {
  return values.find((value): value is number => (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0
  ));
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

// Cooldown window (ms) after a swipe gesture during which trailing taps/long-presses must not toggle `expanded`.
const TRADE_ROW_SWIPE_PRESS_SUPPRESS_MS = 350;

// Multi-open-row registry so any number of trade rows can remain swiped open simultaneously,
// while tab blur, section switching, or backgrounding can still close every open drawer cleanly.
const openSwipeRowIds = new Set<string>();
const swipeRowCloseHandlers = new Map<string, () => void>();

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

// Minimum horizontal movement (8px) on iOS before `iosSwipePanResponder` claims the touch in capture phase.
const TRADE_ROW_IOS_SWIPE_CLAIM_DISTANCE = 8;

// Ratio by which horizontal travel must exceed vertical travel (`dx > dy * 1.15`) to claim an iOS swipe.
const TRADE_ROW_IOS_SWIPE_VERTICAL_RATIO = 1.15;

// Leftward gesture velocity threshold (`vx < -0.35`) on iOS `PanResponder` that springs the drawer open on release.
const TRADE_ROW_IOS_SWIPE_OPEN_VELOCITY_X = -0.35;

// Rightward gesture velocity threshold (`vx > 0.35`) on iOS `PanResponder` that springs the drawer closed on release.
const TRADE_ROW_IOS_SWIPE_CLOSE_VELOCITY_X = 0.35;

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

// Inner implementation of the Open Position card row before `React.memo` wrapping.
function TradePositionRowComponent({
  item,
  onPress,
  onLongPress,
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

  // Local UI state tracking whether the 2x2 bottom details grid (`Limits`, `OPEN`, `Swap`, `Ticket`) is expanded.
  const [expanded, setExpanded] = useState(false);

  // Pure JS mirror of whether the swipe drawer is currently open/partially visible so
  // `onMoveShouldSetPanResponderCapture` never synchronously reads `translateX.value`
  // on every vertical scroll pixel on iOS.
  const overlayOpenRef = useRef(false);

  // Tracks whether an open/close spring animation is currently running on iOS.
  const overlayAnimatingRef = useRef(false);

  // Stable string key for this row used by single-open-row swipe coordination and FlatList scroll-lock handoff.
  const rowId = String(item.id);

  // Tracks whether this row currently holds the parent FlatList vertical scroll lock during a horizontal swipe.
  const swipeActiveRef = useRef(false);

  // Timestamp of the last horizontal swipe interaction so trailing taps/long-presses never toggle `expanded` and shift rows.
  const lastSwipeInteractionAtRef = useRef(0);

  // Captures `gestureState.dx` at the exact instant iOS `PanResponder` claims the swipe so
  // the 8px claim threshold never causes a snap/shrink jump on the first move frame.
  const claimDxRef = useRef(0);

  // Local UI state that disables swipe-drawer buttons briefly after a tap so the user cannot double-trigger actions.
  const [overlayActionLocked, setOverlayActionLocked] = useState(false);

  // Synchronous ref mirror of `overlayActionLocked` so same-frame double taps are blocked immediately before React re-renders.
  const overlayActionLockRef = useRef(false);

  // Timer ref holding the 320ms cooldown timeout that unlocks swipe-drawer buttons after an action runs.
  const overlayActionReleaseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tracks finger start coordinates on the card body so vertical scroll drags do not accidentally trigger `toggleExpand`.
  const rowTouchStartRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  // Plain JS mirrors of the iOS horizontal swipe offset so 60-120Hz `onPanResponderMove`
  // never synchronously reads Reanimated SharedValues across `WorkletRuntime::runtimeMutex_`.
  const iosStartXRef = useRef(TRADE_ROW_ACTIONS_WIDTH);
  const iosCurrentXRef = useRef(TRADE_ROW_ACTIONS_WIDTH);

  // Shared Reanimated horizontal offset for the swipe drawer (`270` = hidden off the right edge, `0` = fully open).
  const translateX = useSharedValue(TRADE_ROW_ACTIONS_WIDTH); // Start deeply closed (pushed right)

  // Shared value storing `translateX.value` at the start of a swipe gesture so drag deltas add smoothly.
  const startX = useSharedValue(0);

  // Shared value storing `event.translationX` at Android pan activation so the ±18px offset never jumps on frame 1.
  const startDragX = useSharedValue(0);

  // Shared UI-thread guard tracking whether the current Android pan gesture engaged the swipe drawer & locked FlatList scroll.
  const panLockedList = useSharedValue(false);

  // Shared value mirroring whether the drawer is open on the UI thread so right-swiping a closed row is a smooth no-op.
  const overlayOpenShared = useSharedValue(false);

  // Notifies the parent FlatList when this row starts/ends a horizontal swipe so vertical scrolling never shifts rows mid-swipe.
  const notifySwipeActive = useCallback((nextActive: boolean) => {
    if (swipeActiveRef.current === nextActive) {
      return;
    }
    swipeActiveRef.current = nextActive;
    onSwipeActiveChange?.(nextActive, rowId);
  }, [onSwipeActiveChange, rowId]);

  // Records a swipe gesture timestamp and marks any active card touch as moved so `toggleExpand` cannot fire and resize the row.
  const markSwipeInteraction = useCallback(() => {
    lastSwipeInteractionAtRef.current = Date.now();
    if (rowTouchStartRef.current) {
      rowTouchStartRef.current.moved = true;
    }
  }, []);

  // Finalizes closed-drawer refs on JS only after the closing spring actually settles.
  const markOverlayClosed = useCallback(() => {
    overlayOpenRef.current = false;
    overlayAnimatingRef.current = false;
    iosCurrentXRef.current = TRADE_ROW_ACTIONS_WIDTH;
    openSwipeRowIds.delete(rowId);
  }, [rowId]);

  // Clears the in-flight animation flag once an opening spring finishes.
  const markOverlayOpenSettled = useCallback(() => {
    overlayAnimatingRef.current = false;
    iosCurrentXRef.current = 0;
  }, []);

  // Springs the right-hand action drawer back to its closed position (`translateX = 270`).
  const closeOverlay = useCallback(() => {
    overlayAnimatingRef.current = true;
    iosCurrentXRef.current = TRADE_ROW_ACTIONS_WIDTH;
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

  // Springs the right-hand action drawer into its fully visible open position (`translateX = 0`).
  const openOverlay = useCallback(() => {
    openSwipeRowIds.add(rowId);
    overlayOpenRef.current = true;
    overlayAnimatingRef.current = true;
    iosCurrentXRef.current = 0;
    overlayOpenShared.value = true;
    translateX.value = withSpring(
      0,
      { damping: 20, stiffness: 200, overshootClamping: true },
      (finished) => {
        if (finished) {
          runOnJS(markOverlayOpenSettled)();
        }
      },
    );
  }, [markOverlayOpenSettled, overlayOpenShared, rowId, translateX]);

  // Shared swipe-start bookkeeping on JS: suppress tap-to-expand and lock FlatList scroll
  // while leaving any other open swipe drawers open so multiple rows stay open simultaneously.
  const handleSwipeGestureStart = useCallback(() => {
    markSwipeInteraction();
    notifySwipeActive(true);
  }, [markSwipeInteraction, notifySwipeActive]);

  // Shared swipe-end bookkeeping on JS: suppress trailing tap-to-expand, unlock FlatList scroll, and sync open-row state.
  const handleSwipeGestureEnd = useCallback((opened: boolean) => {
    markSwipeInteraction();
    notifySwipeActive(false);
    overlayOpenRef.current = opened;
    overlayAnimatingRef.current = false;
    if (opened) {
      openSwipeRowIds.add(rowId);
    } else {
      openSwipeRowIds.delete(rowId);
    }
  }, [markSwipeInteraction, notifySwipeActive, rowId]);

  // Register this row's close handler for tab-blur/background cleanup and guarantee scroll-lock release on unmount.
  useEffect(() => {
    swipeRowCloseHandlers.set(rowId, closeOverlay);
    return () => {
      if (swipeRowCloseHandlers.get(rowId) === closeOverlay) {
        swipeRowCloseHandlers.delete(rowId);
      }
      openSwipeRowIds.delete(rowId);
      notifySwipeActive(false);
    };
  }, [closeOverlay, notifySwipeActive, rowId]);

  // Release any scroll lock when the row leaves the active viewport/tab, collapsing only rows
  // that are no longer registered as intentionally open (tab blur/background clears `openSwipeRowIds`).
  useEffect(() => {
    if (!active) {
      if (!openSwipeRowIds.has(rowId)) {
        cancelAnimation(translateX);
        overlayOpenRef.current = false;
        overlayAnimatingRef.current = false;
        iosStartXRef.current = TRADE_ROW_ACTIONS_WIDTH;
        iosCurrentXRef.current = TRADE_ROW_ACTIONS_WIDTH;
        overlayOpenShared.value = false;
        panLockedList.value = false;
        translateX.value = TRADE_ROW_ACTIONS_WIDTH;
      }
      notifySwipeActive(false);
    }
  }, [active, notifySwipeActive, overlayOpenShared, panLockedList, rowId, translateX]);

  const iosSwipeInactivityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearIosSwipeInactivityTimer = useCallback(() => {
    if (iosSwipeInactivityTimerRef.current !== null) {
      clearTimeout(iosSwipeInactivityTimerRef.current);
      iosSwipeInactivityTimerRef.current = null;
    }
  }, []);

  const armIosSwipeInactivityWatchdog = useCallback(() => {
    clearIosSwipeInactivityTimer();
    iosSwipeInactivityTimerRef.current = setTimeout(() => {
      iosSwipeInactivityTimerRef.current = null;
      if (!swipeActiveRef.current) {
        return;
      }
      notifySwipeActive(false);
      if (iosCurrentXRef.current < TRADE_ROW_ACTIONS_WIDTH / 2) {
        openOverlay();
      } else {
        closeOverlay();
      }
    }, 1800);
  }, [clearIosSwipeInactivityTimer, closeOverlay, notifySwipeActive, openOverlay]);

  // Release any parent FlatList scroll lock if the OS interrupts an in-flight swipe
  // (e.g., iOS Face ID, Control Center, notification sheet, or backgrounding).
  useEffect(() => {
    return registerInteractionLifecycleHandler((phase) => {
      clearIosSwipeInactivityTimer();
      if (phase !== 'suspend' || !swipeActiveRef.current) return;
      notifySwipeActive(false);
      if (iosCurrentXRef.current < TRADE_ROW_ACTIONS_WIDTH / 2) {
        openOverlay();
      } else {
        closeOverlay();
      }
    });
  }, [clearIosSwipeInactivityTimer, closeOverlay, notifySwipeActive, openOverlay]);

  // Clear any pending drawer-unlock timeout if the row unmounts while locked.
  useEffect(() => () => {
    clearIosSwipeInactivityTimer();
    if (overlayActionReleaseTimeoutRef.current) {
      clearTimeout(overlayActionReleaseTimeoutRef.current);
      overlayActionReleaseTimeoutRef.current = null;
    }
  }, [clearIosSwipeInactivityTimer]);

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

        // Capture the drawer's current `translateX` and activation drag offset while locking parent FlatList vertical scroll.
        .onStart((event) => {
          'worklet';
          if (!overlayOpenShared.value && translateX.value >= TRADE_ROW_ACTIONS_WIDTH - 1 && event.translationX >= 0) {
            startX.value = TRADE_ROW_ACTIONS_WIDTH;
            startDragX.value = event.translationX;
            panLockedList.value = false;
            return;
          }
          cancelAnimation(translateX);
          startX.value = translateX.value;
          startDragX.value = event.translationX;
          panLockedList.value = true;
          runOnJS(handleSwipeGestureStart)();
        })

        // Clamp `translateX` between `0` (fully open) and `270` (fully closed) as the finger drags horizontally.
        // Ignore rightward drags when the drawer is already closed so closed rows never jitter.
        .onUpdate((event) => {
          'worklet';
          if (!panLockedList.value) {
            if (!overlayOpenShared.value && startX.value >= TRADE_ROW_ACTIONS_WIDTH - 1 && event.translationX >= 0) {
              return;
            }
            cancelAnimation(translateX);
            startX.value = translateX.value;
            startDragX.value = event.translationX;
            panLockedList.value = true;
            runOnJS(handleSwipeGestureStart)();
          }
          const deltaX = event.translationX - startDragX.value;
          const nextX = startX.value + deltaX;
          const clampedX = Math.max(0, Math.min(TRADE_ROW_ACTIONS_WIDTH, nextX));
          translateX.value = clampedX;
          overlayOpenShared.value = clampedX < TRADE_ROW_ACTIONS_WIDTH - 1;
        })

        // Snap the drawer closed on a rightward fling, open on a leftward fling or past the halfway mark, else closed.
        .onEnd((event) => {
          'worklet';
          if (!panLockedList.value) {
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
          );
          panLockedList.value = false;
          runOnJS(handleSwipeGestureEnd)(shouldOpen);
        })

        // Always settle interrupted/cancelled Android gestures cleanly so the drawer never freezes half-shrunk and FlatList never stays locked.
        .onFinalize((_event, success) => {
          'worklet';
          if (!panLockedList.value) {
            return;
          }
          panLockedList.value = false;
          if (!success) {
            const shouldOpen = translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2;
            overlayOpenShared.value = shouldOpen;
            translateX.value = withSpring(
              shouldOpen ? 0 : TRADE_ROW_ACTIONS_WIDTH,
              { damping: 20, stiffness: 200, overshootClamping: true },
            );
            runOnJS(handleSwipeGestureEnd)(shouldOpen);
          } else {
            runOnJS(notifySwipeActive)(false);
          }
        }),
    [handleSwipeGestureEnd, handleSwipeGestureStart, notifySwipeActive, overlayOpenShared, panLockedList, startDragX, startX, translateX],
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

          // Check whether the drawer is already partially or fully open via JS ref (zero synchronous Reanimated read during vertical scrolling).
          const overlayIsVisible = overlayOpenRef.current;

          // Claim the gesture when swiping left (`dx < 0` to open) or when the drawer is already visible (to swipe it closed).
          return isHorizontalSwipe && (gestureState.dx < 0 || overlayIsVisible);
        },

        // Record the drawer's starting X offset, suppress tap-to-expand, and lock parent FlatList scroll on iOS swipe claim.
        onPanResponderGrant: (_event, gestureState) => {
          handleSwipeGestureStart();
          armIosSwipeInactivityWatchdog();
          cancelAnimation(translateX);
          overlayAnimatingRef.current = false;
          claimDxRef.current = gestureState.dx;
          const initialX = overlayOpenRef.current ? iosCurrentXRef.current : TRADE_ROW_ACTIONS_WIDTH;
          iosStartXRef.current = initialX;
          iosCurrentXRef.current = initialX;
          startX.value = initialX;
        },

        // Follow the user's finger horizontally between `0` (open) and `270` (closed) relative to claimDx with zero 8px jump.
        onPanResponderMove: (_event, gestureState) => {
          markSwipeInteraction();
          armIosSwipeInactivityWatchdog();
          const deltaX = gestureState.dx - claimDxRef.current;
          const nextX = Math.max(0, Math.min(TRADE_ROW_ACTIONS_WIDTH, iosStartXRef.current + deltaX));
          iosCurrentXRef.current = nextX;
          translateX.value = nextX;
          const isOpen = nextX < TRADE_ROW_ACTIONS_WIDTH - 1;
          overlayOpenRef.current = isOpen;
          overlayOpenShared.value = isOpen;
        },

        // Spring open or closed symmetrically when the user lifts their finger on iOS and unlock FlatList scroll.
        onPanResponderRelease: (_event, gestureState) => {
          clearIosSwipeInactivityTimer();
          markSwipeInteraction();
          notifySwipeActive(false);
          const shouldClose =
            gestureState.vx > TRADE_ROW_IOS_SWIPE_CLOSE_VELOCITY_X ||
            (gestureState.vx >= TRADE_ROW_IOS_SWIPE_OPEN_VELOCITY_X && iosCurrentXRef.current >= TRADE_ROW_ACTIONS_WIDTH / 2);
          if (shouldClose) {
            closeOverlay();
          } else {
            openOverlay();
          }
        },

        // Settle cleanly by position (never blindly collapsing an opened drawer) if iOS terminates the responder mid-gesture.
        onPanResponderTerminate: () => {
          clearIosSwipeInactivityTimer();
          markSwipeInteraction();
          notifySwipeActive(false);
          if (translateX.value < TRADE_ROW_ACTIONS_WIDTH / 2) {
            openOverlay();
          } else {
            closeOverlay();
          }
        },

        onPanResponderReject: () => {
          clearIosSwipeInactivityTimer();
          notifySwipeActive(false);
        },

        // Refuse responder termination AND block the native iOS UIScrollView only while a horizontal swipe is active
        // so vertical scrolling is never blocked when idle and active row swipes cannot be stolen.
        onPanResponderTerminationRequest: () => false,
        onShouldBlockNativeResponder: () => swipeActiveRef.current,
      }),
    [armIosSwipeInactivityWatchdog, clearIosSwipeInactivityTimer, closeOverlay, handleSwipeGestureStart, markSwipeInteraction, notifySwipeActive, openOverlay, overlayOpenShared, startX, translateX],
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

  // Format the position's Stop Loss and Take Profit into `"SL ... / TP ..."` for the expanded `Limits` cell.
  const limitsText = formatTradeLimits(item);

  // Resolve the live floating Profit/Loss number to display in the top-right of the card.
  const displayPnl = resolveLivePositionPnl(livePosition, liveQuote);

  // Toggles the expanded 2x2 bottom details grid immediately (no global LayoutAnimation that could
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
      router.push('/(tabs)/chart');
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
        onPress={toggleExpand}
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
        {/* Top summary row splitting Left Column (Ticket, Symbol/Side/Vol, Open->Live Price) and Right Column (P/L, Open Time). */}
        <View style={[styles.headerRow, plain && styles.headerRowPlain]}>
          {/* Left column stack aligned along a single left x-edge. */}
          <View style={[styles.leftCol, plain && styles.leftColPlain]}>
            {/* Line 1: Position ticket ID (e.g., "#1048576"). Not shown in the iPhone plain look;
                the ticket is still in the details that open when the row is tapped. */}
            {plain ? null : (
              <Text style={[styles.ticketId, { color: T.textMuted }]} numberOfLines={1}>
                #{item.id}
              </Text>
            )}

            {/* Line 2: Instrument symbol + colored `buy`/`sell` pill badge + formatted lot volume. */}
            <View style={[styles.symbolLine, plain && styles.symbolLinePlain]}>
              {/* Uppercase formatted symbol name. */}
              <Text style={[styles.symbol, plain && styles.symbolPlain, { color: T.text }]} numberOfLines={1}>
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
                <Text style={[styles.sideText, plain && styles.sideTextPlain, { color: isBuy ? T.trading.buy.hover : T.trading.sell.hover }]}>
                  {item.side}
                </Text>
              </View>

              {/* Traded lot volume (preserves micro-lots so active trades never round to 0.00). */}
              <Text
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
              <Text style={[styles.price, plain && styles.pricePlain, { color: T.textSub }]} numberOfLines={1}>
                {Number.isFinite(item.openPrice) ? formatBackendPrice(item.openPrice, '---', priceDigits) : '---'}
              </Text>

              {/* Right-pointing arrow icon separating open price from live price. */}
              <Ionicons name="arrow-forward-outline" size={plain ? 12 : 14} color={T.textSub} style={styles.arrow} />

              {/* Live mark price updating on every symbol tick. */}
              <Text style={[styles.price, plain && styles.pricePlain, { color: T.textSub }]} numberOfLines={1}>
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
              style={[styles.pnl, plain && styles.pnlPlain, { color: displayPnl >= 0 ? T.trading.profit : T.trading.loss }]}
            >
              {plain
                ? formatLivePositionPnl(displayPnl).replace(/^\+/, '')
                : `${formatLivePositionPnl(displayPnl)} ${pnlCurrency}`}
            </Text>

            {/* Formatted broker open date and time with wider spacing between date and clock time. */}
            {plain ? null : (
              <Text style={[styles.dateRight, { color: T.textSub }]}>
                {formatBrokerTime(item.openTime).replace(' ', '   ')}
              </Text>
            )}
          </View>
        </View>

        {/* Optional inline SL / TP badge bar rendered when Stop Loss or Take Profit is set on the position. */}
        {(!!item.sl || !!item.tp) && (
          <View style={styles.slTpRow}>
            {/* Stop Loss pill badge (accent color). */}
            {!!item.sl && (
              <View style={styles.slTpBadge}>
                <Text style={[styles.slTpText, plain && styles.slTpTextPlain, { color: T.accent }]}>SL {formatBackendPrice(item.sl)}</Text>
              </View>
            )}

            {/* Take Profit pill badge (green `#388E3C`). */}
            {!!item.tp && (
              <View style={styles.slTpBadge}>
                <Text style={[styles.slTpText, plain && styles.slTpTextPlain, { color: '#388E3C' }]}>TP {formatBackendPrice(item.tp)}</Text>
              </View>
            )}
          </View>
        )}
      </Pressable>

      {/* ── Expanded Details ── */}
      {expanded && (
        // Expanded 2x2 metadata grid shown below a top divider when the card is tapped.
        <View style={[styles.expandedSection, { borderTopColor: dividerColor }]}>
          {/* Grid Row 1: Limits (SL/TP) and OPEN price. */}
          <View style={styles.detailGrid}>
            {/* Cell 1: Tappable Stop Loss / Take Profit limits readout that opens Modify Position on release. */}
            <View style={styles.detailCell}>
              <Text style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Limits</Text>

              {/* Fire on release: the row's swipe pan must be able to cancel
                  this press when a swipe starts on the Limits text. */}
              <Pressable onPress={navigateToModifyPosition} hitSlop={12} unstable_pressDelay={0}>
                <Text
                  numberOfLines={2}
                  style={[styles.detailValue, plain && styles.detailValuePlain, styles.limitsValue, { color: T.accent }]}
                >
                  {limitsText}
                </Text>
              </Pressable>
            </View>

            {/* Cell 2: Formatted position entry (OPEN) price. */}
            <View style={styles.detailCell}>
              <Text style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>OPEN</Text>
              <Text style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}>
                {formatBackendPrice(item.openPrice)}
              </Text>
            </View>
          </View>

          {/* Grid Row 2: Swap and Ticket ID. */}
          <View style={[styles.detailGrid, styles.detailGridLast]}>
            {/* Cell 3: Rollover Swap fee (highlighted in loss red when non-zero). */}
            <View style={styles.detailCell}>
              <Text style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Swap</Text>
              <Text style={[styles.detailValue, plain && styles.detailValuePlain, { color: item.swap !== 0 ? T.trading.loss : detailColor }]}>
                {item.swap.toFixed(2)}
              </Text>
            </View>

            {/* Cell 4: Position Ticket ID (`#id`). */}
            <View style={styles.detailCell}>
              <Text style={[styles.detailLabel, plain && styles.detailLabelPlain, { color: detailLabelColor }]}>Ticket</Text>
              <Text style={[styles.detailValue, plain && styles.detailValuePlain, { color: detailColor }]}>
                #{item.id}
              </Text>
            </View>
          </View>
        </View>
      )}

      {/* Render overlay on top within a clipping wrapper so shadows stay intact */}
      {active ? (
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

  // On iOS, `iosSwipePanResponder` owns horizontal swipes so skip mounting an extra RNGH GestureDetector wrapper per row.
  if (Platform.OS === 'ios') {
    return cardContent;
  }

  return (
    // Wrap the card in RNGH `GestureDetector` for horizontal swipe-to-reveal on Android/Web (`touchAction="pan-y"` lets vertical scrolls pass through cleanly).
    <GestureDetector gesture={panGesture} touchAction="pan-y">
      {cardContent}
    </GestureDetector>
  );
}

// Memoized export that skips re-rendering the row unless its position object, active state, currency, or callbacks change.
export const TradePositionRow = memo(TradePositionRowComponent, (prev, next) => (
  prev.item === next.item &&
  prev.pnlCurrency === next.pnlCurrency &&
  prev.selected === next.selected &&
  prev.active === next.active &&
  prev.plain === next.plain &&
  prev.onPress === next.onPress &&
  prev.onLongPress === next.onLongPress &&
  prev.onBulkPress === next.onBulkPress &&
  prev.onCloseSellPress === next.onCloseSellPress &&
  prev.onSwipeActiveChange === next.onSwipeActiveChange &&
  prev.closeSellDisabled === next.closeSellDisabled
));
