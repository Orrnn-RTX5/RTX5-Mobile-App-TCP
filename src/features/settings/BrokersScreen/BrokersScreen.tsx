// =============================================================================
// FILE: src/features/settings/BrokersScreen/BrokersScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the searchable Brokers directory where users choose a brokerage
// server to connect to. It powers both the standalone /settings/brokers route
// (BrokersScreen) and the embedded guest picker inside the sign-in modal
// (GuestBrokerPicker).
//
// HOW IT WORKS:
// 1. Fetches the public broker directory via useBrokerDirectory and normalizes
//    each entry into a selectable or locked (pending setup) card row.
// 2. Filters brokers instantly as the user types in the "Find broker" box, and
//    probes each broker's market-data status endpoint to show a live health dot.
// 3. Tracks touch start/move coordinates so scrolling the list does not
//    accidentally trigger a tap.
// 4. When a user taps a broker, verifies server reachability via
//    selectedBrokerHealthGate, switches the guest broker context, and opens
//    the auth/login choice flow (using a pre-built launch cover for instant feel).
//
// WORDS USED:
// - Identity-only directory: A directory response that includes broker names
//   but not yet their connection URLs; those rows appear locked.
// - Health gate / probe: Quick HTTP checks verifying whether a broker server
//   or its market-data feed is reachable right now.
// - Launch cover: A pre-rendered full-screen preview revealed on tap so screen
//   transitions feel immediate with no blank frame.
// =============================================================================

import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Settings Feature UI: BrokersScreen
 *
 * MT5-style searchable broker directory. Users tap the "+" on the Accounts
 * screen, search a broker by name, and proceed to the broker-detail screen
 * where they can open a demo / real account or sign into an existing one.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  FlatList,
  Image,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  type GestureResponderEvent,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen } from '../../../ui/components/Screen';
import {
  hideSidebarDestination,
  showSidebarDestination,
} from '../../../ui/components/sidebarDestinationHostController';
import { useTheme } from '../../../ui/theme/useTheme';
import type { ThemeColors } from '../../../ui/theme/glass';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTranslation } from '../../../i18n/useTranslation';
import {
  safeRouterBack,
  scheduleBackNavigationAfterVisualFrame,
} from '../../../utils/navigation';
import { useBrokerDirectory } from '../../../query/broker';
import { selectGuestBroker } from '../../../services/selectGuestBroker';
import { getPublicBrokerContext } from '../../../state/publicBrokerContext';
import { getAuthFlowState, openAuthFlow } from '../../trade/authFlowState';
import {
  armLoginAccountLaunchCover,
  hideLoginAccountLaunchCover,
  prepareLoginAccountLaunchCover,
  showLoginAccountLaunchCover,
} from '../../auth/loginAccountLaunchCoverController';
import { type ValidatedBrokerServer } from '../../../api/broker';
import {
  brokersLaunchController,
  consumeBrokersReturnToHostedAccounts,
  hideBrokersLaunch,
  scheduleBrokersLaunchCoverRemoval,
} from '../brokersLaunchController';
import {
  toBrokerDetailLaunchSelection,
  type BrokerDetailLaunchSelection,
} from '../brokerDetailLaunchController';
import {
  buildBrokerDirectoryRows,
  buildBrokerDomainLogoUrl,
  formatBrokerInitials,
  sortBrokerDirectoryRows,
  type BrokerDirectoryRow,
} from './brokerDirectoryRows';
import {
  BROKER_DIRECTORY_HEALTH_REFRESH_INTERVAL_MS,
  BROKER_DIRECTORY_HEALTH_RESULT_MAX_AGE_MS,
  probeBrokerDirectoryHealth,
  type BrokerDirectoryHealthResult,
} from './brokerDirectoryHealth';
import {
  probeSelectedBrokerHealth,
  SELECTED_BROKER_UNAVAILABLE_MESSAGE,
  selectedBrokerHealthGate,
} from './selectedBrokerHealthGate';
import { makeBrokerAccountStyles } from '../../auth/brokerAccountStyles';
import {
  isIosScrollPaused,
  subscribeIosScrollPause,
  useIosScrollPauseHandlers,
} from '../../../utils/iosScrollPauseState';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { useDeferredActiveFlag } from '../../../hooks/useDeferredActiveFlag';

// Wait until the native iOS/Android push transition finishes before launching per-row
// /ws/feed/status HTTP probes and background /health pre-warming so Frame 0 and slide
// frames never stall on badge re-renders or network contention.
const BROKER_HEALTH_PROBE_TRANSITION_DELAY_MS = 320;
const BROKER_SELECTED_HEALTH_PREWARM_LIMIT = 8;

const BROKER_CARD_GAP_STYLE = { height: 10 } as const;
const BrokerCardSeparator = memo(function BrokerCardSeparator() {
  return <View style={BROKER_CARD_GAP_STYLE} />;
});

const brokerKeyExtractor = (item: BrokerDirectoryRow) => {
  const brokerKey = item.brokerId.trim().toLowerCase();
  const serverKey = item.selectable ? item.serverUrl.trim().toLowerCase() : '';
  if (brokerKey && serverKey) return `${brokerKey}|${serverKey}`;
  return brokerKey || item.id;
};

// Viewability-gated health probing: bootstrap the first 10 rows before FlatList reports
// its first viewability set, then probe ONLY rows currently inside the viewport (~8 rows)
// instead of running 60 s health timers across all 30-50 mounted/windowed rows.
const BROKER_INITIAL_VISIBLE_ROW_COUNT = 10;
const BROKER_ROW_VIEWABILITY_CONFIG = {
  itemVisiblePercentThreshold: 1,
  minimumViewTime: 0,
} as const;

type BrokerRowVisibilityStore = {
  subscribeRow: (rowId: string, listener: () => void) => () => void;
  isRowVisible: (rowId: string, index: number) => boolean;
  updateVisibleIds: (nextIds: ReadonlySet<string>) => void;
  reset: () => void;
};

function createBrokerRowVisibilityStore(): BrokerRowVisibilityStore {
  let hasReportedViewability = false;
  let visibleIds = new Set<string>();
  const rowListeners = new Map<string, Set<() => void>>();

  const notifyRow = (rowId: string) => {
    const bucket = rowListeners.get(rowId);
    if (!bucket) return;
    bucket.forEach((listener) => listener());
  };

  return {
    subscribeRow(rowId, listener) {
      let bucket = rowListeners.get(rowId);
      if (!bucket) {
        bucket = new Set();
        rowListeners.set(rowId, bucket);
      }
      bucket.add(listener);
      return () => {
        const current = rowListeners.get(rowId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          rowListeners.delete(rowId);
        }
      };
    },
    isRowVisible(rowId, index) {
      if (!hasReportedViewability) {
        return index < BROKER_INITIAL_VISIBLE_ROW_COUNT;
      }
      return visibleIds.has(rowId);
    },
    updateVisibleIds(nextIds) {
      const wasReported = hasReportedViewability;
      hasReportedViewability = true;
      const changed = new Set<string>();
      if (!wasReported) {
        rowListeners.forEach((_listeners, id) => {
          changed.add(id);
        });
      } else {
        visibleIds.forEach((id) => {
          if (!nextIds.has(id)) changed.add(id);
        });
        nextIds.forEach((id) => {
          if (!visibleIds.has(id)) changed.add(id);
        });
      }
      visibleIds = new Set(nextIds);
      changed.forEach(notifyRow);
    },
    reset() {
      hasReportedViewability = false;
      const previous = visibleIds;
      visibleIds = new Set<string>();
      previous.forEach(notifyRow);
      rowListeners.forEach((_listeners, id) => notifyRow(id));
    },
  };
}
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../../../ui/theme/typography';

// Finger movement threshold (in pixels) above which a row press is treated as a scroll gesture.
const BROKER_ROW_PRESS_CANCEL_MOVE_PX = 14;

// Local types tracking broker rows and finger press/drag coordinates during row taps.
type BrokerRow = BrokerDirectoryRow;

type BrokerPressPoint = {
  pageX: number;
  pageY: number;
};

type BrokerPressGesture = {
  start: BrokerPressPoint | null;
  handled: boolean;
  cancelled: boolean;
  selection: BrokerDetailLaunchSelection | null;
};

// Reads the touch screen coordinates (pageX, pageY) from a press event,
// returning null if the native event did not provide finite numbers.
function getBrokerPressPoint(event: GestureResponderEvent): BrokerPressPoint | null {
  const { pageX, pageY } = event.nativeEvent;
  if (!Number.isFinite(pageX) || !Number.isFinite(pageY)) {
    return null;
  }

  return { pageX, pageY };
}

// Returns true if the finger moved farther than BROKER_ROW_PRESS_CANCEL_MOVE_PX,
// indicating the user is scrolling the list rather than tapping a broker row.
function hasBrokerPressMovedBeyondThreshold(start: BrokerPressPoint, end: BrokerPressPoint) {
  const deltaX = end.pageX - start.pageX;
  const deltaY = end.pageY - start.pageY;

  return (
    deltaX * deltaX + deltaY * deltaY >
    BROKER_ROW_PRESS_CANCEL_MOVE_PX * BROKER_ROW_PRESS_CANCEL_MOVE_PX
  );
}

/**
 * Screen for searching and selecting a broker from a predefined list or remote API directory.
 */
export function BrokersScreen() {
  const isScreenFocused = useIsFocused();
  return <BrokerDirectoryScreen isScreenFocused={isScreenFocused} />;
}

type GuestBrokerPickerProps = {
  onSelectBroker: (broker: ValidatedBrokerServer) => void;
  onBack: () => void;
  selectionError?: string;
};

/** The existing directory presentation can also run inside the root guest modal. */
export function GuestBrokerPicker(props: GuestBrokerPickerProps) {
  return <BrokerDirectoryScreen {...props} isScreenFocused />;
}

// Shared implementation backing both BrokersScreen (full route) and GuestBrokerPicker (embedded picker).
function BrokerDirectoryScreen({ isScreenFocused, onSelectBroker, onBack, selectionError }: Partial<GuestBrokerPickerProps> & { isScreenFocused: boolean }) {
  // Search box text, broken-logo tracking map, theme, safe-area insets, and navigation hooks.
  const [search, setSearch] = useState('');
  const [logoFailed, setLogoFailed] = useState<Record<string, boolean>>({});
  const T = useTheme();
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const routerInstance = useRouter();
  const appForeground = useAppForeground();

  // Mirror screen focus into a ref so async health/selection callbacks can bail out after leaving.
  const brokerPickerFocusedRef = useRef(isScreenFocused);
  brokerPickerFocusedRef.current = isScreenFocused;
  useEffect(() => {
    brokerPickerFocusedRef.current = isScreenFocused;
    return () => { brokerPickerFocusedRef.current = false; };
  }, [isScreenFocused]);

  // Arm the instant Login launch cover while the standalone Brokers screen is focused.
  useEffect(() => {
    // Only this route opens the Login dialog itself. Inside that dialog the
    // picker already lives in the dialog's own window, above any root layer.
    if (!isScreenFocused || onSelectBroker) return undefined;

    // Keep a pre-built copy of the Login page ready while brokers are listed.
    return armLoginAccountLaunchCover();
  }, [isScreenFocused, onSelectBroker]);

  // Defer live per-row feed-status HTTP probes until after the push animation settles.
  const brokerHealthProbesActive = useDeferredActiveFlag(
    isScreenFocused && appForeground,
    BROKER_HEALTH_PROBE_TRANSITION_DELAY_MS,
  );

  // Track touch coordinates for tap-vs-scroll disambiguation and remember which launch cover we already removed.
  const brokerPressGestureRef = useRef<BrokerPressGesture>({
    start: null,
    handled: false,
    cancelled: false,
    selection: null,
  });

  const coveredLaunchRevisionRef = useRef<number | null>(null);
  const styles = useMemo(
    () => makeStyles(T, isDark, insets.top, insets.left, insets.right),
    [T, isDark, insets.top, insets.left, insets.right],
  );

  // ── GET /broker/servers — live broker directory ──────────────────────────
  // The endpoint is public, so the query is always enabled. The screen is
  // reachable from the Accounts "+" icon both before and after login, and
  // either way the user needs the full broker list to pick from.
  const {
    data: brokerDirectory,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useBrokerDirectory(isScreenFocused);

  // Shared with the retained launch shell so its first frame and this live
  // list always resolve the same backend rows and logo URLs.
  const brokerRecords = useMemo(
    () => buildBrokerDirectoryRows(brokerDirectory?.entries),
    [brokerDirectory?.entries],
  );

  const isIdentityOnlyDirectory = brokerDirectory?.mode === 'identity_only';

  // Once the standalone Brokers route paints, dismiss the Brokers launch cover so the live list takes over.
  useLayoutEffect(() => {
    if (!isScreenFocused) {
      return;
    }

    if (onSelectBroker) return;
    const launchSnapshot = brokersLaunchController.getSnapshot();
    if (
      !launchSnapshot.visible
      || coveredLaunchRevisionRef.current === launchSnapshot.revision
    ) {
      return;
    }

    coveredLaunchRevisionRef.current = launchSnapshot.revision;

    // The mounted route owns loading, identity-only, empty, and error states.
    // Remove an empty retained shell immediately so the user sees the real
    // loader/error instead of a blank list for the request timeout window.
    hideSidebarDestination();
    scheduleBrokersLaunchCoverRemoval(launchSnapshot.revision);
  }, [isScreenFocused, onSelectBroker]);

  // Filter brokers by name, ID, server, or region as the user types in the search box.
  const trimmedQuery = search.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  const visibleBrokers = useMemo(() => {
    const candidates = !isSearching
      ? sortBrokerDirectoryRows(brokerRecords)
      : brokerRecords.filter((broker) => (
        broker.name.toLowerCase().includes(trimmedQuery) ||
        broker.brokerId.toLowerCase().includes(trimmedQuery) ||
        broker.server.toLowerCase().includes(trimmedQuery) ||
        (broker.region ?? '').toLowerCase().includes(trimmedQuery)
      ));

    // Deduplicate by `brokerKeyExtractor` so FlatList can never receive
    // colliding React keys and desync Android Fabric `addViewAt` (`RTX5-MOBILE-Y`).
    const seenKeys = new Set<string>();
    const unique: BrokerDirectoryRow[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const row = candidates[i];
      const key = brokerKeyExtractor(row);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      unique.push(row);
    }
    return unique;
  }, [brokerRecords, isSearching, trimmedQuery]);

  // Warm the broker-login StyleSheet on the very next frame after Brokers focuses
  // so even an immediate quick tap (< 320ms) hits the StyleSheet cache in 0ms.
  useEffect(() => {
    if (!isScreenFocused) return undefined;
    if (typeof requestAnimationFrame !== 'function') {
      makeBrokerAccountStyles(T, isDark, insets.top);
      return undefined;
    }
    const frameId = requestAnimationFrame(() => {
      makeBrokerAccountStyles(T, isDark, insets.top);
    });
    return () => cancelAnimationFrame(frameId);
  }, [T, insets.top, isDark, isScreenFocused]);

  // Silently warm `/health` cache and broker-login StyleSheet after the Brokers
  // screen finishes sliding in so tapping ">" hits both caches in 0ms instead of
  // waiting on a cold HTTPS round-trip or building StyleSheet on Frame 0.
  useEffect(() => {
    if (!brokerHealthProbesActive) return;
    makeBrokerAccountStyles(T, isDark, insets.top);
    if (visibleBrokers.length === 0) return;
    let cancelled = false;
    const topUrls: string[] = [];
    for (const broker of visibleBrokers) {
      if (!broker.selectable || !broker.serverUrl) continue;
      if (!topUrls.includes(broker.serverUrl)) {
        topUrls.push(broker.serverUrl);
      }
      if (topUrls.length >= BROKER_SELECTED_HEALTH_PREWARM_LIMIT) break;
    }
    for (const serverUrl of topUrls) {
      if (cancelled) break;
      void probeSelectedBrokerHealth(serverUrl).catch(() => false);
    }
    return () => {
      cancelled = true;
    };
  }, [T, brokerHealthProbesActive, insets.top, isDark, visibleBrokers]);

  /**
   * Navigates to the Broker Detail (login) screen for the chosen broker.
   */
  const openBrokerDetail = (selection: BrokerDetailLaunchSelection) => {
    const selectionServerUrl = (selection.brokerServerUrl || '').trim().toLowerCase();
    const record =
      (selectionServerUrl
        ? brokerDirectory?.selectableServers.find(
          row =>
            row.broker_id === selection.brokerId
            && (row.server_url || '').trim().toLowerCase() === selectionServerUrl,
        )
        : undefined)
      ?? brokerDirectory?.selectableServers.find(row => row.broker_id === selection.brokerId);
    if (!record) return;
    if (onSelectBroker) { onSelectBroker(record); return; }

    // Selecting the broker re-renders the screens underneath and then builds
    // the dialog, all in this one turn. Reveal the pre-built copy of this
    // broker's Login page first, so the tap is answered at once; the dialog
    // then appears on top of the identical frame.
    showLoginAccountLaunchCover(record);
    void selectGuestBroker(record).then(selected => {
      if (!selected || !brokerPickerFocusedRef.current || getPublicBrokerContext()?.brokerId !== record.broker_id) {
        hideLoginAccountLaunchCover();
        return;
      }

      openAuthFlow(undefined, undefined, '/settings/brokers');
      if (getAuthFlowState().screen !== 'choice') {
        // The broker Login dialog did not open: never strand the copy.
        hideLoginAccountLaunchCover();
      }

      hideBrokersLaunch(); hideSidebarDestination();
    }).catch(error => {
      hideLoginAccountLaunchCover();
      Alert.alert('Broker unavailable', error.message);
    });
  };

  // Records the initial finger position on press-in and pre-fills the hidden Login cover for instant reveal.
  const recordBrokerRowPressStart = (broker: BrokerRow, event: GestureResponderEvent) => {
    if (!broker.selectable) {
      brokerPressGestureRef.current = {
        start: null,
        handled: false,
        cancelled: true,
        selection: null,
      };

      return;
    }

    const selection = toBrokerDetailLaunchSelection(broker);
    brokerPressGestureRef.current = {
      start: getBrokerPressPoint(event),
      handled: false,
      cancelled: false,
      selection,
    };

    if (!onSelectBroker) {
      // Overlap finger-down with a deduplicated `/health` warm-up + StyleSheet cache warm
      // so tapping a broker opens immediately on finger-up without waiting on a cold probe.
      if (broker.serverUrl) {
        void probeSelectedBrokerHealth(broker.serverUrl).catch(() => false);
      }
      makeBrokerAccountStyles(T, isDark, insets.top);

      // Fill the hidden Login copy with this broker while the finger is still
      // down. Nothing is shown and nothing is requested here: the tap reveals
      // the copy only after the selected server's health gate has passed.
      const selectionServerUrl = (selection.brokerServerUrl || '').trim().toLowerCase();
      const record =
        (selectionServerUrl
          ? brokerDirectory?.selectableServers.find(
            row =>
              row.broker_id === selection.brokerId
              && (row.server_url || '').trim().toLowerCase() === selectionServerUrl,
          )
          : undefined)
        ?? brokerDirectory?.selectableServers.find(row => row.broker_id === selection.brokerId);
      if (record) prepareLoginAccountLaunchCover(record);
    }
  };

  // Cancels an in-progress row press once the list begins scrolling so dragging never opens a broker.
  const cancelBrokerRowPressForScroll = () => {
    const gesture = brokerPressGestureRef.current;
    if (!gesture.start && gesture.cancelled) {
      return;
    }

    brokerPressGestureRef.current = {
      start: null,
      handled: false,
      cancelled: true,
      selection: null,
    };
  };

  // Cancels the press if the user's finger slides past the drag threshold before lifting.
  const recordBrokerRowPressMove = (event: GestureResponderEvent) => {
    const gesture = brokerPressGestureRef.current;
    const current = getBrokerPressPoint(event);
    if (!gesture.start || !current) {
      return;
    }

    if (hasBrokerPressMovedBeyondThreshold(gesture.start, current)) {
      cancelBrokerRowPressForScroll();
    }
  };

  // Returns true if this press was already handled or turned into a scroll gesture; otherwise claims it once.
  const shouldIgnoreBrokerRowPress = (event: GestureResponderEvent) => {
    const gesture = brokerPressGestureRef.current;
    if (gesture.cancelled || gesture.handled) {
      return true;
    }

    const end = getBrokerPressPoint(event);
    if (gesture.start && end && hasBrokerPressMovedBeyondThreshold(gesture.start, end)) {
      brokerPressGestureRef.current = {
        start: null,
        handled: false,
        cancelled: true,
        selection: null,
      };

      return true;
    }

    brokerPressGestureRef.current = {
      start: null,
      handled: true,
      cancelled: false,
      selection: gesture.selection,
    };

    return false;
  };

  /**
   * Triggered when the user taps on a specific broker row in the search results.
   */
  const handleBrokerRowPress = (broker: BrokerRow, event: GestureResponderEvent) => {
    if (!broker.selectable) {
      cancelBrokerRowPressForScroll();
      return;
    }

    if (shouldIgnoreBrokerRowPress(event)) {
      return;
    }

    // Run a quick reachability check on the broker server before entering its login flow.
    const selection = toBrokerDetailLaunchSelection(broker);
    void selectedBrokerHealthGate.run({
      serverUrl: broker.serverUrl,
      onAvailable: () => {
        if (!brokerPickerFocusedRef.current) return;

        // Open the broker account form after validating the selected server.
        openBrokerDetail(selection);
      },
      onUnavailable: () => {
        if (!brokerPickerFocusedRef.current) return;
        Alert.alert(SELECTED_BROKER_UNAVAILABLE_MESSAGE);
      },
    });
  };

  /**
   * Returns to the Accounts management screen.
   */
  const handleBack = useCallback(() => {
    if (onBack) { onBack(); return; }

    if (brokersLaunchController.isVisible()) {
      hideBrokersLaunch();
    }

    // When Brokers was opened from Settings -> Accounts (native Stack), Accounts is already
    // underneath on the Stack. When opened from Sidebar -> Manage accounts (SidebarDestinationHost),
    // restore the retained Accounts layer cleanly before popping Brokers.
    const returnToHostedAccounts = consumeBrokersReturnToHostedAccounts();
    if (!returnToHostedAccounts && (Platform.OS === 'ios' || Platform.OS === 'android')) {
      safeRouterBack(routerInstance, '/(tabs)/quotes');
      return;
    }

    // Restore the already-mounted Accounts pixels immediately, while its
    // focus/query work waits until after the native Brokers pop.
    showSidebarDestination('accounts', 'route-sync');

    scheduleBackNavigationAfterVisualFrame(() => {
      safeRouterBack(routerInstance, '/(tabs)/quotes');
    });
  }, [routerInstance, onBack]);

  // Intercept Android hardware Back button on the standalone Brokers route so it uses the smooth return handoff.
  useEffect(() => {
    if (!isScreenFocused || onSelectBroker) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });

    return () => subscription.remove();
  }, [handleBack, isScreenFocused, onSelectBroker]);

  // Stable refs + callbacks so memoized BrokerRowItem cards and FlatList props remain referentially stable.
  const recordBrokerRowPressStartRef = useRef(recordBrokerRowPressStart);
  recordBrokerRowPressStartRef.current = recordBrokerRowPressStart;
  const recordBrokerRowPressMoveRef = useRef(recordBrokerRowPressMove);
  recordBrokerRowPressMoveRef.current = recordBrokerRowPressMove;
  const handleBrokerRowPressRef = useRef(handleBrokerRowPress);
  handleBrokerRowPressRef.current = handleBrokerRowPress;
  const cancelBrokerRowPressForScrollRef = useRef(cancelBrokerRowPressForScroll);
  cancelBrokerRowPressForScrollRef.current = cancelBrokerRowPressForScroll;

  const onBrokerRowPressStart = useCallback((broker: BrokerRow, event: GestureResponderEvent) => {
    recordBrokerRowPressStartRef.current(broker, event);
  }, []);

  const onBrokerRowPressMove = useCallback((event: GestureResponderEvent) => {
    recordBrokerRowPressMoveRef.current(event);
  }, []);

  const onBrokerRowPress = useCallback((broker: BrokerRow, event: GestureResponderEvent) => {
    handleBrokerRowPressRef.current(broker, event);
  }, []);

  const onBrokerScrollCancelPress = useCallback(() => {
    cancelBrokerRowPressForScrollRef.current();
  }, []);

  const handleBrokerLogoError = useCallback((logoKey: string) => {
    setLogoFailed((prev) => (prev[logoKey] ? prev : { ...prev, [logoKey]: true }));
  }, []);

  const iosScrollPauseHandlers = useIosScrollPauseHandlers({
    onScrollBeginDrag: onBrokerScrollCancelPress,
    onMomentumScrollBegin: onBrokerScrollCancelPress,
  });

  // External visibility store updated by FlatList's `onViewableItemsChanged` so only
  // visible rows subscribe to 60 s feed-health probes without re-rendering the screen.
  const brokerVisibilityStoreRef = useRef<BrokerRowVisibilityStore | null>(null);
  if (!brokerVisibilityStoreRef.current) {
    brokerVisibilityStoreRef.current = createBrokerRowVisibilityStore();
  }
  const brokerVisibilityStore = brokerVisibilityStoreRef.current;

  useEffect(() => {
    brokerVisibilityStore.reset();
  }, [brokerVisibilityStore, trimmedQuery]);

  const handleViewableBrokerRowsChanged = useCallback(
    ({ viewableItems }: { viewableItems: Array<{ item?: BrokerRow; key?: string; isViewable?: boolean }> }) => {
      const nextIds = new Set<string>();
      for (let i = 0; i < viewableItems.length; i += 1) {
        const token = viewableItems[i];
        if (token.isViewable === false) continue;
        const rowId = token.item ? brokerKeyExtractor(token.item) : token.key;
        if (rowId) {
          nextIds.add(rowId);
        }
      }
      brokerVisibilityStore.updateVisibleIds(nextIds);
    },
    [brokerVisibilityStore],
  );

  const pendingConfigurationLabel = t('Connection configuration pending');

  const renderBrokerItem = useCallback(({ item, index }: { item: BrokerRow; index: number }) => (
    <BrokerRowItem
      item={item}
      index={index}
      visibilityStore={brokerVisibilityStore}
      failed={Boolean(
        logoFailed[item.logoUrl || buildBrokerDomainLogoUrl(item.domain)]
      )}
      onLogoError={handleBrokerLogoError}
      healthEnabled={brokerHealthProbesActive}
      pendingLabel={pendingConfigurationLabel}
      iconColor={T.textSub}
      styles={styles}
      onPressStart={onBrokerRowPressStart}
      onTouchMove={onBrokerRowPressMove}
      onPressRow={onBrokerRowPress}
    />
  ), [
    T.textSub,
    brokerHealthProbesActive,
    brokerVisibilityStore,
    handleBrokerLogoError,
    logoFailed,
    onBrokerRowPress,
    onBrokerRowPressMove,
    onBrokerRowPressStart,
    pendingConfigurationLabel,
    styles,
  ]);

  return (
    <Screen>
      <View style={styles.page}>
        {/* ── Header ── */}
        <View style={styles.header}>
          <Pressable
            style={styles.iconBtn}
            hitSlop={15}
            onPress={handleBack}
            activateOnPressIn
            activateOnTouchStart
            latencyLabel="brokers.back"
            latencyBudgetMs={50}
            unstable_pressDelay={0}
          >
            <Ionicons name="arrow-back" size={26} color={T.text} />
          </Pressable>
          <Text style={styles.headerTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{t('Brokers')}</Text>
          <View style={styles.iconBtn} />
        </View>

        {/* ── Search ── */}
        <View style={styles.searchRow}>
          <Ionicons name="search-outline" size={20} color={T.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder={t('Find broker')}
            placeholderTextColor={T.textMuted}
            value={search}
            onChangeText={setSearch}
            autoCapitalize="none"
            autoCorrect={false}
            underlineColorAndroid="transparent"
            returnKeyType="search"
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          />
          {search.length > 0 && (
            <Pressable
              style={styles.searchClearBtn}
              onPress={() => setSearch('')}
              hitSlop={10}
              activateOnPressIn
              latencyLabel="brokers.search.clear"
              unstable_pressDelay={0}
            >
              <Ionicons name="close" size={16} color={T.textMuted} />
            </Pressable>
          )}
        </View>

        {/* ── Results ── */}
        {selectionError ? (
          <View style={styles.contractWarning} accessibilityRole="alert">
            <Text style={styles.contractWarningText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
              {selectionError}
            </Text>
          </View>
        ) : null}
        {isIdentityOnlyDirectory && (
          <View style={styles.contractWarning} accessibilityRole="alert">
            <Ionicons name="warning-outline" size={18} color="#F59E0B" />
            <Text style={styles.contractWarningText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
              {t('Broker identities are visible, but connection configuration is pending.')}
            </Text>
          </View>
        )}
        <FlatList
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'}
          initialNumToRender={7}
          maxToRenderPerBatch={6}
          windowSize={3}
          removeClippedSubviews={false}
          style={styles.brokerList}
          data={visibleBrokers}
          keyExtractor={brokerKeyExtractor}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.listContent}
          updateCellsBatchingPeriod={Platform.OS === 'ios' ? 50 : 16}
          viewabilityConfig={BROKER_ROW_VIEWABILITY_CONFIG}
          onViewableItemsChanged={handleViewableBrokerRowsChanged}
          {...iosScrollPauseHandlers}
          ItemSeparatorComponent={BrokerCardSeparator}
          renderItem={renderBrokerItem}
          ListEmptyComponent={
            <View style={styles.emptyState} pointerEvents="box-none">
              {isLoading || isFetching ? (
                <>
                  <ActivityIndicator size="large" color={T.accent} />
                  <Text style={styles.emptyTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>{t('Loading brokers…')}</Text>
                </>
              ) : isError ? (
                <>
                  <Ionicons name="cloud-offline-outline" size={48} color={T.textDimmed} />
                  <Text style={styles.emptyTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>{t('Failed to load brokers')}</Text>
                  <Text style={styles.emptyText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>{error?.message || t('Please try again.')}</Text>
                  <Pressable
                    style={styles.retryBtn}
                    onPress={() => refetch()}
                    activateOnPressIn
                    latencyLabel="brokers.retry"
                    unstable_pressDelay={0}
                  >
                    <Text style={styles.retryText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}>{t('Retry')}</Text>
                  </Pressable>
                </>
              ) : isSearching ? (
                <>
                  <Ionicons name="search-outline" size={48} color={T.textDimmed} />
                  <Text style={styles.emptyTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>{t('No broker matched your search')}</Text>
                </>
              ) : (
                <>
                  <Ionicons name="search-outline" size={48} color={T.textDimmed} />
                  <Text style={styles.emptyTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>{t('Use search to find a company')}</Text>
                  <Text style={styles.emptyText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
                    {t('The application may feature brokerage companies which may not be regulated in your country. Exercise caution and responsibility before opening an account with any brokerage company.')}
                  </Text>
                  <Text style={styles.emptyText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
                    {t('Contact details are provided for each company. Use them to further research their regulatory status and services. We may not possess complete and updated information about the regulation status of brokerage companies in particular countries and does not guarantee their reliability or reputation.')}
                  </Text>
                </>
              )}
            </View>
          }
        />
      </View>
    </Screen>
  );
}

const NOOP_LOGO_ERROR = () => undefined;

const BrokerRowItem = memo(function BrokerRowItem({
  item,
  index,
  visibilityStore,
  failed,
  onLogoError,
  healthEnabled,
  pendingLabel,
  iconColor,
  styles,
  onPressStart,
  onTouchMove,
  onPressRow,
}: {
  item: BrokerRow;
  index: number;
  visibilityStore: BrokerRowVisibilityStore;
  failed: boolean;
  onLogoError: (logoKey: string) => void;
  healthEnabled: boolean;
  pendingLabel: string;
  iconColor: string;
  styles: ReturnType<typeof makeStyles>;
  onPressStart: (broker: BrokerRow, event: GestureResponderEvent) => void;
  onTouchMove: (event: GestureResponderEvent) => void;
  onPressRow: (broker: BrokerRow, event: GestureResponderEvent) => void;
}) {
  const rowKey = brokerKeyExtractor(item);
  const subscribeRowVisibility = useCallback(
    (listener: () => void) => visibilityStore.subscribeRow(rowKey, listener),
    [rowKey, visibilityStore],
  );
  const getRowVisibilitySnapshot = useCallback(
    () => visibilityStore.isRowVisible(rowKey, index),
    [index, rowKey, visibilityStore],
  );
  const isRowVisible = useSyncExternalStore(
    subscribeRowVisibility,
    getRowVisibilitySnapshot,
    getRowVisibilitySnapshot,
  );
  const handlePressIn = useCallback(
    (event: GestureResponderEvent) => onPressStart(item, event),
    [item, onPressStart],
  );
  const handlePress = useCallback(
    (event: GestureResponderEvent) => onPressRow(item, event),
    [item, onPressRow],
  );

  return item.selectable ? (
    <Pressable
      style={({ pressed }) => [
        styles.brokerRow,
        pressed && styles.brokerRowPressed,
      ]}
      onPressIn={handlePressIn}
      onTouchMove={onTouchMove}
      onPress={handlePress}
      latencyLabel={`brokers.row.${item.brokerId}`}
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
    >
      <BrokerDirectoryCardContent
        broker={item}
        failed={failed}
        onError={onLogoError}
        healthEnabled={healthEnabled}
        isRowVisible={isRowVisible}
        pendingLabel={pendingLabel}
        iconColor={iconColor}
        styles={styles}
      />
    </Pressable>
  ) : (
    <View
      style={[styles.brokerRow, styles.brokerRowDisabled]}
      pointerEvents="none"
      accessible
      accessibilityLabel={`${item.name}. ${pendingLabel}`}
      accessibilityState={{ disabled: true }}
    >
      <BrokerDirectoryCardContent
        broker={item}
        failed={false}
        onError={NOOP_LOGO_ERROR}
        healthEnabled={false}
        isRowVisible={false}
        pendingLabel={pendingLabel}
        iconColor="#F59E0B"
        styles={styles}
      />
    </View>
  );
});

// Renders the inner row layout for one broker card: logo avatar, broker name,
// live market-data status badge (or pending-setup notice), and chevron/lock icon.
function BrokerDirectoryCardContent({
  broker,
  failed,
  onError,
  healthEnabled,
  isRowVisible,
  pendingLabel,
  iconColor,
  styles,
}: {
  broker: BrokerRow;
  failed: boolean;
  onError: (logoKey: string) => void;
  healthEnabled: boolean;
  isRowVisible: boolean;
  pendingLabel: string;
  iconColor: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <>
      <BrokerAvatar
        broker={broker}
        failed={failed}
        onError={onError}
        styles={styles}
      />
      <View style={styles.brokerInfo}>
        <Text style={styles.brokerName} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{broker.name}</Text>
        {broker.selectable ? (
          <BrokerDirectoryHealthBadge
            broker={broker}
            enabled={healthEnabled}
            isRowVisible={isRowVisible}
            styles={styles}
          />
        ) : (
          <View style={styles.pendingConfigurationRow} pointerEvents="none">
            <Text style={styles.pendingConfigurationText} numberOfLines={2} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
              {pendingLabel}
            </Text>
          </View>
        )}
      </View>
      <View style={styles.selectBtn} pointerEvents="none">
        <Ionicons
          name={broker.selectable ? 'chevron-forward' : 'lock-closed'}
          size={20}
          color={iconColor}
        />
      </View>
    </>
  );
}

/**
 * Displays the broker's logo in a standardized circular format for the search list.
 */
function BrokerAvatar({
  broker,
  failed,
  onError,
  styles,
}: {
  broker: BrokerRow;
  failed: boolean;
  onError: (logoKey: string) => void;
  styles: ReturnType<typeof makeStyles>;
}) {
  const logoUri = broker.selectable
    ? broker.logoUrl || buildBrokerDomainLogoUrl(broker.domain)
    : '';

  if (!logoUri || failed) {
    return (
      <View style={[styles.avatar, styles.avatarFallback]}>
        <Text style={styles.avatarInitials} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{formatBrokerInitials(broker.name)}</Text>
      </View>
    );
  }

  return (
    <View style={[styles.avatar, styles.avatarLogoTransparent]}>
      <Image
        key={logoUri}
        source={{ uri: logoUri }}
        style={styles.avatarImage}
        resizeMode="contain"
        resizeMethod={Platform.OS === 'android' && !logoUri.startsWith('data:') ? 'resize' : undefined}
        fadeDuration={0}
        onError={() => onError(logoUri)}
      />
    </View>
  );
}

// Cap concurrent broker directory health probes to 4 and deduplicate/cache results
// by normalized `feedStatusUrl` so rows sharing a gateway endpoint (or remounting
// while scrolling) share one probe instead of issuing redundant network traffic.
const MAX_CONCURRENT_BROKER_HEALTH_PROBES = 4;
let activeBrokerHealthProbeCount = 0;
const brokerHealthProbeQueue: Array<() => void> = [];
const sharedBrokerHealthResultCache = new Map<
  string,
  { result: BrokerDirectoryHealthResult; observedAt: number }
>();
type SharedInFlightBrokerHealthProbe = {
  controller: AbortController;
  promise: Promise<BrokerDirectoryHealthResult>;
  waiters: number;
};

const sharedInFlightBrokerHealthProbes = new Map<
  string,
  SharedInFlightBrokerHealthProbe
>();

const normalizeFeedStatusCacheKey = (feedStatusUrl: string) =>
  feedStatusUrl.trim().toLowerCase();

function awaitSharedBrokerHealthProbe(
  entry: SharedInFlightBrokerHealthProbe,
  signal: AbortSignal,
): Promise<BrokerDirectoryHealthResult> {
  if (signal.aborted) {
    return Promise.resolve({
      state: 'unavailable',
      label: 'Status unavailable',
    });
  }

  entry.waiters += 1;
  return new Promise<BrokerDirectoryHealthResult>((resolve) => {
    let settled = false;

    const onCallerAbort = () => {
      if (settled) return;
      settled = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      // Only abort the shared probe once every waiting row has aborted so
      // scrolling one row offscreen never poisons sibling rows sharing the URL.
      if (entry.waiters === 0 && !entry.controller.signal.aborted) {
        entry.controller.abort();
      }
      resolve({
        state: 'unavailable',
        label: 'Status unavailable',
      });
    };

    signal.addEventListener('abort', onCallerAbort, { once: true });
    entry.promise.then((result) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onCallerAbort);
      entry.waiters = Math.max(0, entry.waiters - 1);
      resolve(result);
    });
  });
}

async function runBoundedBrokerHealthProbe(
  feedStatusUrl: string,
  signal: AbortSignal,
): Promise<BrokerDirectoryHealthResult> {
  if (signal.aborted) {
    return probeBrokerDirectoryHealth(feedStatusUrl, signal);
  }

  const cacheKey = normalizeFeedStatusCacheKey(feedStatusUrl);
  const now = Date.now();
  const cached = sharedBrokerHealthResultCache.get(cacheKey);
  if (
    cached
    && cached.result.state !== 'unavailable'
    && now - cached.observedAt < BROKER_DIRECTORY_HEALTH_REFRESH_INTERVAL_MS
  ) {
    return cached.result;
  }

  const inFlight = sharedInFlightBrokerHealthProbes.get(cacheKey);
  if (inFlight) {
    return awaitSharedBrokerHealthProbe(inFlight, signal);
  }

  if (activeBrokerHealthProbeCount >= MAX_CONCURRENT_BROKER_HEALTH_PROBES) {
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        const idx = brokerHealthProbeQueue.indexOf(wake);
        if (idx >= 0) brokerHealthProbeQueue.splice(idx, 1);
        resolve();
      };
      const wake = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      brokerHealthProbeQueue.push(wake);
    });
  }
  if (signal.aborted) {
    return probeBrokerDirectoryHealth(feedStatusUrl, signal);
  }

  // Re-check shared cache/in-flight after waiting in the concurrency queue.
  const cachedAfterWait = sharedBrokerHealthResultCache.get(cacheKey);
  if (
    cachedAfterWait
    && cachedAfterWait.result.state !== 'unavailable'
    && Date.now() - cachedAfterWait.observedAt < BROKER_DIRECTORY_HEALTH_REFRESH_INTERVAL_MS
  ) {
    return cachedAfterWait.result;
  }
  const inFlightAfterWait = sharedInFlightBrokerHealthProbes.get(cacheKey);
  if (inFlightAfterWait) {
    return awaitSharedBrokerHealthProbe(inFlightAfterWait, signal);
  }

  activeBrokerHealthProbeCount += 1;
  // Use a dedicated controller for the shared fetch so aborting one row's
  // signal never cancels the probe while sibling rows are still awaiting it.
  const sharedController = new AbortController();
  const probePromise = probeBrokerDirectoryHealth(feedStatusUrl, sharedController.signal)
    .then((result) => {
      // Never negative-cache transient 'unavailable' status for 60 s so
      // retries and re-mounts recover immediately.
      if (!sharedController.signal.aborted && result.state !== 'unavailable') {
        sharedBrokerHealthResultCache.set(cacheKey, {
          result,
          observedAt: Date.now(),
        });
      } else if (result.state === 'unavailable') {
        sharedBrokerHealthResultCache.delete(cacheKey);
      }
      return result;
    })
    .finally(() => {
      sharedInFlightBrokerHealthProbes.delete(cacheKey);
      activeBrokerHealthProbeCount = Math.max(0, activeBrokerHealthProbeCount - 1);
      const next = brokerHealthProbeQueue.shift();
      next?.();
    });

  const sharedEntry: SharedInFlightBrokerHealthProbe = {
    controller: sharedController,
    promise: probePromise,
    waiters: 0,
  };
  sharedInFlightBrokerHealthProbes.set(cacheKey, sharedEntry);
  return awaitSharedBrokerHealthProbe(sharedEntry, signal);
}

// Periodically polls a broker's /ws/feed/status endpoint while the screen is
// focused and the row is visible in the viewport, rendering a colored dot + status label.
function BrokerDirectoryHealthBadge({
  broker,
  enabled,
  isRowVisible = true,
  styles,
}: {
  broker: BrokerRow;
  enabled: boolean;
  isRowVisible?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  const appForeground = useAppForeground();
  const probeActive = enabled && isRowVisible && appForeground;
  const T = useTheme({ active: probeActive });
  const [health, setHealth] = useState<BrokerDirectoryHealthResult | null>(null);

  // Continuously probe the broker's feed status ONLY while focused, foregrounded, and visible in viewport.
  useEffect(() => {
    if (!enabled || !appForeground || !broker.feedStatusUrl) {
      setHealth(null);
      return undefined;
    }
    if (!isRowVisible) {
      return undefined;
    }

    let stopped = false;
    let controller: AbortController | null = null;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingHealth: BrokerDirectoryHealthResult | null | undefined;
    let unsubscribeScrollPause: (() => void) | null = null;

    // Defer health badge state commits while iOS scrolling is active so background probe
    // completions do not interrupt deceleration frames; flushes cleanly on scroll settle.
    const commitHealth = (nextHealth: BrokerDirectoryHealthResult | null) => {
      if (stopped) return;
      if (isIosScrollPaused()) {
        pendingHealth = nextHealth;
        if (!unsubscribeScrollPause) {
          unsubscribeScrollPause = subscribeIosScrollPause((paused) => {
            if (paused || stopped) return;
            const unsub = unsubscribeScrollPause;
            unsubscribeScrollPause = null;
            unsub?.();
            if (pendingHealth !== undefined) {
              const flushed = pendingHealth;
              pendingHealth = undefined;
              setHealth(flushed);
            }
          });
        }
        return;
      }

      pendingHealth = undefined;
      setHealth(nextHealth);
    };

    // Runs a single abortable health check, sets an expiration window, and schedules the next refresh afterward.
    const runProbe = async () => {
      if (stopped) return;
      const activeController = new AbortController();
      controller = activeController;
      const result = await runBoundedBrokerHealthProbe(
        broker.feedStatusUrl,
        activeController.signal,
      );

      if (stopped || activeController.signal.aborted) return;
      if (controller === activeController) controller = null;

      commitHealth(result);
      if (expiryTimer !== null) clearTimeout(expiryTimer);
      expiryTimer = setTimeout(() => {
        expiryTimer = null;
        if (!stopped) {
          if (isIosScrollPaused()) {
            commitHealth(null);
          } else {
            setHealth(null);
          }
        }
      }, BROKER_DIRECTORY_HEALTH_RESULT_MAX_AGE_MS);

      // Schedule only after completion so slow probes cannot overlap or create
      // an unbounded request queue while the directory remains focused.
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void runProbe();
      }, BROKER_DIRECTORY_HEALTH_REFRESH_INTERVAL_MS);
    };

    const cachedEntry = sharedBrokerHealthResultCache.get(
      normalizeFeedStatusCacheKey(broker.feedStatusUrl),
    );
    if (!cachedEntry || Date.now() - cachedEntry.observedAt >= BROKER_DIRECTORY_HEALTH_RESULT_MAX_AGE_MS) {
      setHealth(null);
    }
    void runProbe();

    // Cancel pending probes and timers immediately when the row scrolls offscreen, blurs, or unmounts.
    return () => {
      stopped = true;
      if (refreshTimer !== null) clearTimeout(refreshTimer);
      if (expiryTimer !== null) clearTimeout(expiryTimer);
      unsubscribeScrollPause?.();
      unsubscribeScrollPause = null;
      pendingHealth = undefined;
      controller?.abort();
    };
  }, [appForeground, broker.feedStatusUrl, enabled, isRowVisible]);

  // Map probe state to a status message and green / red / amber indicator dot.
  const label = health?.label ?? (broker.feedStatusUrl ? 'Checking market data…' : 'Status not configured');
  const dotColor = health?.state === 'healthy'
    ? T.trading.profit
    : health?.state === 'provider_down'
      ? '#F87171'
      : '#F59E0B';

  return (
    <View
      style={styles.brokerHealthRow}
      pointerEvents="none"
      accessibilityLabel={`${broker.name}: ${label}`}
    >
      <View style={[styles.brokerHealthDot, { backgroundColor: dotColor }]} />
      <Text style={styles.brokerHealthLabel} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>{label}</Text>
    </View>
  );
}

const MT5_BLUE = '#0a84ff';

const BROKERS_STYLES_CACHE = new Map<string, ReturnType<typeof buildBrokersStyles>>();
const MAX_BROKERS_STYLES_CACHE = 4;

// Builds and caches theme-aware styles for the Brokers directory so re-opening
// from Accounts "+" hits an O(1) cache instead of rebuilding StyleSheet on Frame 0.
const makeStyles = (
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeLeft = 0,
  safeRight = 0,
) => {
  const key = `${isDark ? 'd' : 'l'}|${T.bg}|${safeTop}|${safeLeft}|${safeRight}`;
  const cached = BROKERS_STYLES_CACHE.get(key);
  if (cached) {
    return cached;
  }
  const built = buildBrokersStyles(T, isDark, safeTop, safeLeft, safeRight);
  if (BROKERS_STYLES_CACHE.size >= MAX_BROKERS_STYLES_CACHE) {
    const oldestKey = BROKERS_STYLES_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      BROKERS_STYLES_CACHE.delete(oldestKey);
    }
  }
  BROKERS_STYLES_CACHE.set(key, built);
  return built;
};

const buildBrokersStyles = (
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeLeft = 0,
  safeRight = 0,
) => {
  const pageBg = T.bg;
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const softSurface = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
  const dividerColor = isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)';
  const cardBorder = isDark ? T.border : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    // ── Outer screen, header bar, search bar, and directory warning banner ───
    page: {
      flex: 1,
      backgroundColor: pageBg,
    },

    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 16 + safeLeft,
      paddingRight: 16 + safeRight,
      paddingTop: safeTop + 8,
      paddingBottom: 8,
      gap: 8,
      backgroundColor: pageBg,
    },

    iconBtn: {
      width: 40,
      height: 40,
      alignItems: 'center',
      justifyContent: 'center',
    },

    headerTitle: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.heading,
      fontWeight: FONT_WEIGHT.medium,
    },

    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 48,
      marginLeft: 12 + safeLeft,
      marginRight: 12 + safeRight,
      marginTop: 4,
      marginBottom: 10,
      paddingHorizontal: 12,
      gap: 12,
      borderRadius: 14,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: cardBorder,
    },

    searchInput: {
      flex: 1,
      color: T.text,
      fontSize: FONT_SIZE.xl,
      paddingVertical: 6,
      backgroundColor: 'transparent',
    },

    searchClearBtn: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(148,163,184,0.12)' : 'rgba(148,163,184,0.16)',
    },

    contractWarning: {
      flexDirection: 'row',
      alignItems: 'center',
      marginLeft: 12 + safeLeft,
      marginRight: 12 + safeRight,
      marginBottom: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(245,158,11,0.38)' : 'rgba(217,119,6,0.30)',
      backgroundColor: isDark ? 'rgba(245,158,11,0.10)' : 'rgba(245,158,11,0.08)',
    },

    contractWarningText: {
      flex: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 17,
    },

    divider: {
      height: 1,
      backgroundColor: dividerColor,
      marginLeft: 20 + safeLeft,
      marginRight: 20 + safeRight,
    },

    // ── Broker list container and selectable/disabled broker row cards ───────
    brokerList: {
      flex: 1,
      backgroundColor: pageBg,
    },

    listContent: {
      paddingLeft: 12 + safeLeft,
      paddingRight: 12 + safeRight,
      paddingBottom: 14,
      backgroundColor: pageBg,
      flexGrow: 1,
    },

    cardGap: {
      height: 10,
    },

    brokerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 76,
      padding: 12,
      gap: 12,
      borderRadius: 16,
      backgroundColor: surface,
      borderWidth: 1,
      borderColor: T.border,
      // Keep broker cards flat (elevation 0) on both iOS and Android so Skia does not
      // re-tessellate 3D elevation shadow passes across 7+ cards during slide transitions.
      shadowOpacity: 0,
      shadowRadius: 0,
      elevation: 0,
    },

    brokerRowPressed: {
      backgroundColor: isDark ? '#1E1E1E' : '#F8FAFC',
    },

    brokerRowDisabled: {
      borderColor: isDark ? 'rgba(245,158,11,0.30)' : 'rgba(217,119,6,0.22)',
      shadowOpacity: 0,
      elevation: 0,
    },

    rowDivider: {
      height: 1,
      backgroundColor: dividerColor,
      marginLeft: 64,
    },

    // ── Broker avatar, name/status copy, and live market-data health dot ─────
    avatar: {
      width: 46,
      height: 46,
      borderRadius: 14,
      backgroundColor: softSurface,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },

    avatarFallback: {
      backgroundColor: '#2563EB',
    },

    avatarLogoTransparent: {
      backgroundColor: 'transparent',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
    },

    avatarInitials: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    avatarImage: {
      width: 36,
      height: 36,
    },

    brokerInfo: {
      flex: 1,
      minWidth: 0,
    },

    brokerName: {
      color: T.text,
      fontSize: FONT_SIZE.titleSm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },

    brokerIdRow: {
      alignSelf: 'flex-start',
      maxWidth: '100%',
      marginTop: 5,
      paddingHorizontal: 8,
      minHeight: 24,
      borderRadius: 12,
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)',
    },

    brokerIdLabel: {
      color: MT5_BLUE,
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.medium,
    },

    pendingConfigurationRow: {
      marginTop: 6,
      maxWidth: '100%',
    },

    pendingConfigurationText: {
      color: '#F59E0B',
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
      lineHeight: 15,
    },

    brokerHealthRow: {
      marginTop: 6,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: '100%',
    },

    brokerHealthDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
    },

    brokerHealthLabel: {
      flexShrink: 1,
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.medium,
    },

    selectBtn: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // ── Loading / error / empty-search state and retry button ────────────────
    emptyState: {
      alignItems: 'center',
      paddingHorizontal: 24,
      paddingTop: 56,
      gap: 16,
    },

    emptyTitle: {
      color: T.textSub,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.semibold,
      textAlign: 'center',
    },

    emptyText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.regular,
      lineHeight: 18,
      textAlign: 'center',
    },

    retryBtn: {
      marginTop: 8,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: MT5_BLUE,
      paddingHorizontal: 24,
      paddingVertical: 10,
      borderRadius: 22,
    },

    retryText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0,
    },

    footerBtn: {
      flexDirection: 'row',
      minHeight: 56,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderTopWidth: 1,
      borderTopColor: dividerColor,
      backgroundColor: surface,
    },

    footerText: {
      color: T.text,
      fontSize: FONT_SIZE.base,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
    },
  });
};

// Preserve the original named export for any legacy router.push references.
export default BrokersScreen;
