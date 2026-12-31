// =============================================================================
// FILE: QuotesScreen.tsx
//
// The Quotes tab: the live price list (watchlist) of the app. Each row is one symbol (a traded
// instrument such as EURUSD or XAUUSD) with its BID (sell) and ASK (buy) price. The Advanced view
// also shows the daily change, volume, spread (ask minus bid) and today's low and high.
//
// What the user can do: watch prices move live (green/red arrows), tap a row for the options sheet
// (New Order, Chart, Properties, Market Statistics, Simple/Advanced view; guests get Create Demo
// Account and Login instead of New Order), long-press for Chart, Properties and Hide, use + to
// open the "Add symbol" screen, and use the search button to search the list (the search field
// grows out of that button and covers the top bar; see QuotesHeaderSearch.tsx). The line under
// the title shows the broker time of the newest price, the live speed (ticks per second; a tick
// is one new price) and the feed status (LIVE, Connecting..., ...).
//
// Parts, in order: helpers and colors; the feed banner (hidden today); loading rows; QuoteCard
// (one live row); the edit row; an old unused picker; the "Add symbol" screen with its folder and
// symbol-kind rules, and QuotesAddSymbolHost (the always-mounted layer that shows it);
// QuotesScreenInner (all screen logic and layout); the exported QuotesScreen wrapper; styles; the
// "Updated" clock and the Speed/Status counter.
//
// Used by the quotes tab route; QuotesAddSymbolHost sits in the app's root layout. Live prices
// come from useLiveQuotes.ts (a shared price store fed by the WebSocket price connection); the
// options sheet is QuotesSymbolActionSheet.tsx; the watchlist lives in the saved user preferences
// and is copied to the server. MT5 = MetaTrader 5, the broker's trading platform.
// =============================================================================

/**
 * Quotes Watchlist Screen (aka 'Quotes' tab).
 *
 * Provides a real-time table/list view of financial instruments customized locally by the user.
 *
 * Key Features:
 * - Dynamic sub-rendering via fast-list to handle 100+ ticker updates reliably without lag.
 * - Deep integrations with `QuotesWebSocketService` for hardware-accelerated ticking.
 * - Supports List (Simple, Advanced) and Table (Grid) view modes, persisted to local storage.
 */

// Imports. First: icons, navigation, safe-area sizes, React hooks and the basic React Native
// building blocks (views, text, lists, animation, modal, keyboard and back-button handling).
import Ionicons from '@expo/vector-icons/Ionicons';
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs';
import { useIsFocused } from '@react-navigation/native';
import { useAuthMarketDemandAllowed } from '../trade/useAuthMarketVisibility';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import React, {
  useCallback, useContext, useDeferredValue, useEffect, useRef, useMemo, useState, useSyncExternalStore,
} from 'react';
import {
  AccessibilityInfo, Animated, AppState, BackHandler, Easing, FlatList, Keyboard, KeyboardAvoidingView, StyleSheet, Text, TextInput, View, Modal, Platform, useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

// App-wide state: saved user settings (watchlist, view mode, login), theme (dark/light) and UI
// state.
import { useUserPreferences } from '../../state/userPreferences';
import { useActiveOrDeferredThemeMode, useIsDarkTheme } from '../../state/themeMode';
import { useUIState } from '../../state/uiState';

// The live price connection and small stores that say which broker and market are shown.
import { quotesWsService } from '../../api/ws/quotesSocket';
import { isOrrnnDemoPublicMarketSelection, resetOrrnnDemoPublicMarketCatalogCache } from '../../api/orrnnDemoPublicMarket';
import { orrnnDemoPublicMarketSocket } from '../../api/ws/orrnnDemoPublicMarketSocket';
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { getPublicMarketStatus, subscribePublicMarketStatus } from '../../state/publicMarketStatus';
import { formatLatencyWithUnit, useConnectionLatency } from '../../state/connectionLatency';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import { BROKER_SERVERS_KEY, prefetchBrokerServers } from '../../query/broker';
import { appQueryClient } from '../../state/providers/AppProviders';

// Theme colors and server data: the list of symbols the broker offers and the user's saved
// watchlist on the server (read, add, remove, replace).
import { GDark, GLight, ThemeColors } from '../../ui/theme/glass';
import { useMarketSymbols } from '../../query/market';
import {
  useWatchlistQuery,
  useAddToWatchlistMutation,
  useRemoveWatchlistMutation,
  useReplaceWatchlistMutation,
} from '../../query/watchlist';

// Text formatting for symbols, prices and the daily change, plus shared screen pieces.
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { resolveQuoteDisplayDigits } from '../../utils/quoteSpread';
import { formatBackendDailyChange } from '../../utils/backendDailyChange';
import { AppHeader } from '../../ui/components/AppHeader';
import { Screen } from '../../ui/components/Screen';

// The search field that grows out of the search button in the top bar.
import { QuotesHeaderSearch } from './QuotesHeaderSearch';

// Small helpers from this folder: card size rules, the "Updated" time text and which rows are
// live.
import { resolveQuoteCardLayout, type QuoteCardLayout } from './quoteCardLayout';
import { formatQuoteUpdatedTime } from './quoteUpdatedTime';
import {
  createQuoteRowVisibilityStore,
  isQuoteRowLive,
  QUOTE_INITIAL_LIVE_ROW_COUNT,
  type QuoteRowVisibilityStore,
} from './quoteRowActivity';
import { isIosScrollPaused, useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';
import { isAndroidKeyboardGlidePaused } from '../../ui/components/androidKeyboardGlideState';

// The same fast-tap button is imported twice: every "Pressable" in this file is really the app's
// FastPressable, which reacts to touches with less delay than the standard one.
import { FastPressable, FastPressable as Pressable } from '../../ui/components/FastPressable';
import { useTranslation } from '../../i18n/useTranslation';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';

// Helpers that open other screens quickly: the chart, the new order ticket, the Properties and
// Market Statistics screens, the login / demo account forms and the tab switcher.
import { prefetchChartSelectionHistory, prefetchOrderTicketData } from '../../utils/navigationPrefetch';
import { safeRouterPush } from '../../utils/navigation';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import {
  hideOrderTicketLaunch,
  prepareOrderTicketLaunch,
  scheduleOrderTicketLaunchNavigation,
  showOrderTicketLaunch,
} from '../trade/orderTicketLaunchController';
import { requestOrrnnDemoTradeAuth } from '../trade/tradeAuthPrompt';
import { requestAccountEntry } from '../trade/authFlowState';
import {
  hideQuoteInfoLaunch,
  prepareQuoteInfoLaunch,
  scheduleQuoteInfoLaunchNavigation,
  showQuoteInfoLaunch,
  type QuoteInfoLaunchDestination,
} from './quoteInfoLaunchController';
import {
  SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
  loadSymbolPropertiesScreenRoute,
} from './quotesRoutePreloads';
import { preloadDeferredRouteModule } from '../../ui/components/DeferredRouteMount';
import { prefetchSymbolSpecification } from '../specification/useSymbolSpecification';
import {
  navigateMountedSidebarTab,
  preloadMountedSidebarTab,
} from '../../ui/components/sidebarDrawerController';
import {
  cancelChartSurfacePrewarmPreview,
  notifyChartSurfacePrefetchReady,
  requestChartSurfacePrewarm,
} from '../chart/chartSurfacePrewarmController';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import {
  showFastTabVisual,
} from '../../ui/navigation/fastTabVisualController';

// Tap timing check, symbol name helpers, and the "one frame later" hook.
import { runImmediateAction } from '../../utils/actionLatency';
import { isCryptoSymbol, normalizeQuoteSymbolKey, normalizeSymbol } from '../../domain/symbols';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useAppForeground } from '../../hooks/useAppForeground';
import { useTcpStatusPoller } from '../../hooks/useTcpStatusPoller';

// Speed measurements: how long it takes from a new price arriving to the row showing it.
import {
  quoteLatencyMonotonicNow,
  recordQuoteListCommit,
  recordQuoteRowVisible,
} from '../../market/quoteLatencyMetrics';
import { hasDisplayableLiveQuotePrice } from './liveQuoteSnapshot';

// The starter watchlist (EURUSD, GBPUSD, ...) and rules for matching saved symbols to the broker's
// real symbol names.
import {
  buildDefaultQuoteWatchlist,
  buildVerbatimWatchlistKeySet,
  DEFAULT_QUOTE_WATCHLIST,
  getWatchlistProtectionKeys,
  isMarketSymbolCatalogScopedToWatchlist,
  isSymbolInVerbatimWatchlist,
  reconcileWatchlistSymbols,
  resolveQuoteFeedSymbols,
  shouldResetBloatedWatchlist,
} from './quoteWatchlistDefaults';

// When to show grey loading rows, and the full symbol list for the "Add symbol" screen.
import { shouldShowInitialQuotesSkeleton } from './quoteInitialLoading';
import {
  QUOTES_CATALOG_BOOTSTRAP_GRACE_MS,
  shouldShowQuotesCatalogRetry,
} from './quoteCatalogEmptyState';
import { isAbortOrLifecycleSuspensionError } from '../../utils/apiLatency';
import { buildAddSymbolCatalog } from './addSymbolCatalog';
import { mergeUniqueFeedSymbols } from './quoteCryptoFallback';
import { useQuoteCryptoFallback } from './useQuoteCryptoFallback';

// The active broker session (which broker and account the app is connected to right now).
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { useActiveBrokerCredentialScopeKey } from '../../query/authenticatedQueryScope';

// Feed health: is the live price feed working, delayed or down for the current broker.
import {
  feedHealthAllowsPriceActions,
  feedHealthStateMatchesIdentity,
  initialFeedHealthState,
  type FeedHealthReasonCategory,
  type FeedHealthIdentity,
  type FeedHealthState,
  type FeedHealthStatus,
} from '../../market/feedHealthState';
import {
  buildFeedHealthBannerModel,
  resolveCompactFeedStatusLabel,
} from '../../market/feedHealthPresentation';
import {
  bindFeedHealthSession,
  getFeedHealthRenderSnapshot,
  requestFeedHealthRetry,
  subscribeFeedHealth,
  unbindFeedHealthSession,
} from '../../market/feedHealthRuntime';

// The in-memory store of the latest live price for each symbol, and how to pause its redraws.
import {
  getCurrentLiveQuoteSnapshot,
  pauseLiveQuoteSnapshotNotifications,
  useLiveQuoteSnapshot,
  useWatchlistLiveQuotes,
} from './useLiveQuotes';
import { useWatchlistCandleVolumeBackfill } from './useWatchlistCandleVolumeBackfill';

// Rules that decide if a row's price is live, delayed or stale (too old).
import {
  getQuoteRowFreshnessRefreshDelayMs,
  resolveQuoteRowFreshness,
} from './quoteRowFreshness';

// The Quotes-only bottom sheet with the symbol options, and the "Add symbol" full-screen layer.
import {
  hideQuotesSymbolActionSheet,
  presentQuotesSymbolActionSheet,
  type QuotesSymbolActionSheetConfig,
} from './QuotesSymbolActionSheet';
import {
  hideQuotesAddSymbolHost,
  quotesAddSymbolHostController,
  showQuotesAddSymbolHost,
} from './quotesAddSymbolHostController';

import { scheduleIdleWork } from '../../utils/startupScheduler';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { isLowBandwidthNetwork, isOfflineNetwork, subscribeNetworkQuality } from '../../utils/networkQuality';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TEXT_METRICS } from '../../ui/theme/typography';

/* ───── Helpers ───── */

// Minimum card height in the Advanced view and in the Simple view, and the gap under each card.
const QUOTE_ROW_HEIGHT = 88;
const QUOTE_ROW_SIMPLE_HEIGHT = 64;
const QUOTE_ROW_SPACING = 16;

// Unified mobile look (iOS & Android): quote rows have no card surface. They are drawn straight
// on the screen background, without the card color, the border, the rounded corners, or card gaps.
const QUOTES_IOS_PLAIN_ROWS = Platform.OS === 'ios' || Platform.OS === 'android';

// Five grey placeholder rows, each with two placeholder price columns (bid and ask).
const QUOTE_INITIAL_SKELETON_ROWS = [0, 1, 2, 3, 4] as const;
const QUOTE_SKELETON_PRICE_COLUMNS = [0, 1] as const;

// One shared empty list. Using the same object every time stops the list from redrawing for
// nothing.
const EMPTY_QUOTE_SYMBOLS: string[] = [];

const quoteSymbolKeyExtractor = (sym: string) => sym;

// A row counts as "on screen" as soon as 1% of it is visible.
const QUOTE_ROW_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 1 };

// Timings for the symbol options sheet. When a finger touches a row, price redraws pause (at most
// 15 s) so the tap and the sheet stay smooth. After an option that stays on Quotes the pause is
// 0.25 s; after an option that opens another screen it is 0.45 s so destination screens (Order,
// Chart, Quote Details) paint live ticks immediately after the transition settles instead of
// inheriting a multi-second frozen quote buffer. The live socket keeps running during a pause.
const QUOTE_SHEET_OPEN_FEED_PAUSE_MS = 15_000;
const QUOTE_SHEET_OPTION_FEED_PAUSE_MS = 250;
const QUOTE_SHEET_ROUTE_FEED_PAUSE_MS = 450;

// If the finger moves more than 10 pixels, the touch is a scroll, not a tap.
const QUOTE_SHEET_PRESS_CANCEL_MOVE_PX = 10;

// After the finger lifts, wait 160 ms for the tap to be confirmed before giving the press up.
const QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS = 160;

// About two screen frames: the longest wait for "the next frame has been drawn".
const QUOTE_SHEET_VISUAL_BOUNDARY_FALLBACK_MS = 34;

// Prepare only the lightweight retained destination shells after the Quotes
// sheet has finished its own entry. Keep this local so Chart changes cannot
// alter the Quotes launch contract.
const QUOTE_SHEET_DESTINATION_PREP_DELAY_MS = 300;

// Runs a job once, right after the next screen frame has been drawn. If the phone delays frames,
// the job runs after 34 ms anyway. Returns a cancel function.
const scheduleQuoteSheetVisualBoundary = (work: () => void) => {
  // cancelled = the caller gave up; completed = the job already ran (it must run only once).
  let cancelled = false;
  let completed = false;
  let frameHandle: number | null = null;
  let frameTask: ReturnType<typeof setTimeout> | null = null;
  let fallbackTask: ReturnType<typeof setTimeout> | null = null;

  // Stops every timer and frame request that is still waiting.
  const clearPending = () => {
    if (frameHandle !== null) {
      globalThis.cancelAnimationFrame?.(frameHandle);
      frameHandle = null;
    }

    if (frameTask !== null) {
      clearTimeout(frameTask);
      frameTask = null;
    }

    if (fallbackTask !== null) {
      clearTimeout(fallbackTask);
      fallbackTask = null;
    }
  };

  // Runs the job the first time it is called; later calls do nothing.
  const run = () => {
    if (completed) {
      return;
    }

    completed = true;
    clearPending();
    if (!cancelled) {
      work();
    }
  };

  // Safety timer, in case the next frame never comes.
  // Prefer a real paint boundary, but never let a throttled Android rAF hold a
  // confirmed Quotes tap for seconds. If frames are being throttled, no stale
  // pose can be displayed between the hidden preview and this bounded fallback.
  fallbackTask = setTimeout(run, QUOTE_SHEET_VISUAL_BOUNDARY_FALLBACK_MS);

  // Normal path: wait for the next frame, then one more tiny timer so the frame is really on
  // screen.
  if (typeof globalThis.requestAnimationFrame === 'function') {
    frameHandle = globalThis.requestAnimationFrame(() => {
      frameHandle = null;
      frameTask = setTimeout(run, 0);
    });
  }

  // The cancel function: the job will not run.
  return () => {
    cancelled = true;
    clearPending();
  };
};

// Listens for broker session changes. It drops the event details, because the screen only needs to
// know that "something changed" and then reads the new session itself.
const subscribeActiveBrokerCapture = (listener: () => void): (() => void) =>
  subscribeActiveBrokerSession(() => listener());

// Builds an empty "we know nothing yet" feed health for one broker account. Used when the stored
// feed health belongs to a different broker or account.
const unavailableFeedStateForIdentity = (
  identity: FeedHealthIdentity | null,
): FeedHealthState => Object.freeze({
  ...initialFeedHealthState,
  identity,
});

// A finger position on the screen, in pixels.
type QuoteSheetPressPoint = {
  x: number;
  y: number;
};

// What the screen remembers about the current press on a row:
// - sequence: a number that grows with each new press, so late timers can see they are out of date
// - symbol: the row that was pressed
// - start: where the finger went down (cleared once the press is decided)
// - accepted: the tap was confirmed and the sheet opens
// - cancelled: the finger moved or the list scrolled, so no sheet opens
type QuoteSheetPressGesture = {
  sequence: number;
  symbol: string | null;
  start: QuoteSheetPressPoint | null;
  accepted: boolean;
  cancelled: boolean;
};

// Reads the finger position from a touch event.
const getQuoteSheetPressPoint = (event: GestureResponderEvent): QuoteSheetPressPoint => ({
  x: event.nativeEvent.pageX,
  y: event.nativeEvent.pageY,
});

// True when the finger moved further than the 10 pixel limit. It compares squared distances, so no
// square root is needed.
const hasQuoteSheetPressMovedBeyondThreshold = (
  start: QuoteSheetPressPoint,
  end: QuoteSheetPressPoint,
) => {
  const dx = end.x - start.x;
  const dy = end.y - start.y;

  return (dx * dx + dy * dy) >
    QUOTE_SHEET_PRESS_CANCEL_MOVE_PX * QUOTE_SHEET_PRESS_CANCEL_MOVE_PX;
};

// Dark theme colors used only on the Quotes screen (#121212 base canvas, #1E1E1E elevated controls).
const QUOTES_DARK_BACKGROUND = '#121212';
const QUOTES_DARK_SURFACE = '#1E1E1E';
const QUOTES_DARK_SURFACE_RAISED = '#242427';
const QUOTES_DARK_BORDER = 'rgba(255,255,255,0.10)';
const QUOTES_DARK_BORDER_SUBTLE = 'rgba(255,255,255,0.08)';
const QUOTES_DARK_INTERACTIVE_BORDER = 'rgba(255,255,255,0.20)';
const QUOTES_DARK_PRIMARY_TEXT = '#FFFFFF';
const QUOTES_DARK_MUTED_TEXT = 'rgba(235,235,245,0.62)';
const QUOTES_DARK_SUBTLE_TEXT = 'rgba(235,235,245,0.54)';
const QUOTES_DARK_PLACEHOLDER_TEXT = 'rgba(235,235,245,0.52)';

// The soft "shine" gradient laid over each card:
// none in dark mode, very faint white in light mode.
const QUOTES_DARK_CARD_HIGHLIGHT: [string, string] = [
  'rgba(255,255,255,0)',
  'rgba(255,255,255,0)',
];

const QUOTES_LIGHT_CARD_HIGHLIGHT: [string, string] = [
  'rgba(255,255,255,0.04)',
  'rgba(255,255,255,0)',
];

// The display name of a symbol (a traded instrument such as EURUSD or XAUUSD).
const pairLabel = (symbol: string) => fmt.symbol(symbol);

// Fast zero-locale integer thousands formatting (avoids Hermes ICU `toLocaleString` on every quote tick).
const formatFastThousands = (n: number): string => {
  const s = String(n);
  if (s.length <= 3) return s;
  let out = '';
  let rem = s.length % 3;
  if (rem > 0) out = s.slice(0, rem);
  for (let i = rem; i < s.length; i += 3) {
    out += (out ? ',' : '') + s.slice(i, i + 3);
  }
  return out;
};

// Turns the traded volume into short text for a row.
const volumeLabel = (volume?: number) => {
  // No volume from the server, or a broken value: show "--".
  if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0) return '--';

  const rounded = Math.round(volume);
  // Millions are shortened, for example 2.4M. Smaller numbers get rounded integers with thousands separators.
  if (rounded >= 1_000_000) return `${(rounded / 1_000_000).toFixed(1)}M`;
  return formatFastThousands(rounded);
};

/** Selects the symbol that Chart should show and returns its saved timeframe. */
const prepareChartSymbol = (symbol: string) => {
  // Read the saved settings directly, without making this screen redraw.
  const preferences = useUserPreferences.getState();

  // Only change the chart symbol when it is different, so the Chart does not redraw for nothing.
  if (preferences.chartSymbol !== symbol) {
    preferences.setChartSymbol(symbol);
  }

  return preferences.chartTimeframe;
};

// One pair of background colors: the whole screen and the cards.
type QuotesRotationTheme = {
  fullscreenBackground: string;
  cardBackground: string;
};

// A color that is either fixed text (like '#FFFFFF') or an animated value that changes over time.
type AnimatedColorValue = Animated.AnimatedInterpolation<string | number> | string;

// Extra info for a sheet option. routeChange is true when the option opens another screen.
type QuoteSheetOptionOptions = {
  routeChange?: boolean;
};

// The background colors the screen can slowly rotate through. Each list has one entry today, so
// the colors never actually change.
// Quotes screen uses the institutional #121212 dark canvas (with #1E1E1E elevated controls)
// and crisp #FFFFFF light canvas while keeping rows plain and borderless.
const QUOTES_THEME_ROTATION_DARK: QuotesRotationTheme[] = [
  { fullscreenBackground: QUOTES_DARK_BACKGROUND, cardBackground: QUOTES_DARK_SURFACE },
];

const QUOTES_THEME_ROTATION_LIGHT: QuotesRotationTheme[] = [
  { fullscreenBackground: '#FFFFFF', cardBackground: '#FFFFFF' },
];

// If there were several entries: switch every 5 seconds, with a 0.9 second fade.
const QUOTES_THEME_ROTATION_INTERVAL_MS = 5_000;
const QUOTES_THEME_ROTATION_TRANSITION_MS = 900;

// The colors for each part of the Quotes screen: outer panel, search box, cards, texts, buttons.
type QuotesPalette = {
  shellBg: string;
  shellBorder: string;
  shellHighlight: [string, string];
  searchBg: string;
  searchBorder: string;
  searchPlaceholder: string;
  cardBorder: string;
  metaBg: string;
  metaBorder: string;
  secondaryText: string;
  eyebrow: string;
  emptyBg: string;
  actionBg: string;
  actionBorder: string;
};

// Picks the Quotes colors for the current theme.
function getQuotesPalette(T: ThemeColors, isDark: boolean): QuotesPalette {
  // Dark mode: the fixed Quotes dark colors from above.
  if (isDark) {
    return {
      shellBg: QUOTES_DARK_SURFACE,
      shellBorder: QUOTES_DARK_BORDER,
      shellHighlight: QUOTES_DARK_CARD_HIGHLIGHT,
      searchBg: QUOTES_DARK_SURFACE,
      searchBorder: QUOTES_DARK_INTERACTIVE_BORDER,
      searchPlaceholder: QUOTES_DARK_PLACEHOLDER_TEXT,
      cardBorder: QUOTES_DARK_BORDER,
      metaBg: QUOTES_DARK_SURFACE,
      metaBorder: QUOTES_DARK_BORDER_SUBTLE,
      secondaryText: QUOTES_DARK_MUTED_TEXT,
      eyebrow: QUOTES_DARK_SUBTLE_TEXT,
      emptyBg: QUOTES_DARK_SURFACE,
      actionBg: QUOTES_DARK_SURFACE,
      actionBorder: QUOTES_DARK_INTERACTIVE_BORDER,
    };
  }

  // Light mode: mostly colors from the shared app theme.
  return {
    shellBg: T.glass2,
    shellBorder: T.border,
    shellHighlight: ['rgba(255,255,255,0.90)', 'rgba(255,255,255,0)'],
    searchBg: T.glass1,
    searchBorder: T.border,
    searchPlaceholder: T.textMuted,
    cardBorder: T.border,
    metaBg: '#FFFFFF',
    metaBorder: T.border,
    secondaryText: T.textSub,
    eyebrow: T.textMuted,
    emptyBg: T.glass1,
    actionBg: T.glass1,
    actionBorder: T.border,
  };
}

// Inputs for the feed warning banner: the feed state, the broker name, theme colors and a retry
// action.
type FeedHealthBannerProps = Readonly<{
  state: FeedHealthState;
  brokerName: string;
  T: ThemeColors;
  onRetry: () => void;
}>;

// A warning box for when the broker's live price feed is delayed or down, with a Retry button.
// React.memo = skip redrawing when the props did not change. The shared banner model decides
// whether it shows. Today that model always hides it; each row shows its own stale state instead.
const FeedHealthBanner = React.memo(function FeedHealthBanner({
  state,
  brokerName,
  T,
  onRetry,
}: FeedHealthBannerProps) {
  // t() translates a text into the user's language.
  const { t } = useTranslation();

  // Builds the banner texts from the feed state. useMemo = remembers a calculated value and only
  // recalculates when the listed inputs change.
  const model = useMemo(
    () => buildFeedHealthBannerModel(state, brokerName),
    [brokerName, state],
  );

  // Nothing to show: draw nothing.
  if (!model.visible) return null;

  // Red when market data is unavailable, amber when prices are only delayed.
  const critical = model.tone === 'critical';
  const accent = critical ? '#EF4444' : '#F59E0B';
  const background = critical ? 'rgba(239,68,68,0.10)' : 'rgba(245,158,11,0.10)';

  // The time of the last good live update, or a short note when there was none yet.
  const lastSuccess = model.lastSuccessAt
    ? new Date(model.lastSuccessAt).toLocaleString()
    : t('No successful live update yet');

  return (
    // The banner box. Screen readers announce it as an alert.
    <View
      accessibilityRole="alert"
      style={[s.feedHealthBanner, { backgroundColor: background, borderColor: accent }]}
    >
      {/* Icon: a "cloud offline" sign when critical, a clock when delayed. */}
      <View style={s.feedHealthIconWrap}>
        <Ionicons
          name={critical ? 'cloud-offline-outline' : 'time-outline'}
          size={20}
          color={accent}
        />
      </View>

      {/* Text column: title with broker name, the reason, and the last good update time. */}
      <View style={s.feedHealthCopy}>
        <Text style={[s.feedHealthTitle, { color: T.text }]}>
          {t(model.title)} · {model.brokerLabel}
        </Text>
        <Text style={[s.feedHealthReason, { color: T.textSub }]}>
          {t(model.reasonLabel)}
        </Text>
        <Text style={[s.feedHealthLastSuccess, { color: T.textMuted }]}>
          {t('Last success')}: {lastSuccess}
        </Text>
      </View>

      {/* Retry button, only when a retry is safe right now. */}
      {model.canRetry ? (
        <FastPressable
          accessibilityRole="button"
          accessibilityLabel={t('Retry market data')}
          activateOnPressIn
          latencyLabel="quotes.feedHealth.retry"
          onPress={onRetry}
          style={[s.feedHealthRetry, { borderColor: accent }]}
        >
          <Text style={[s.feedHealthRetryText, { color: accent }]}>{t('Retry')}</Text>
        </FastPressable>
      ) : null}
    </View>
  );
});

/* ───── Animated Theme Rotation ───── */

// Makes a color that fades from one color to another while the progress value goes from 0 to 1.
function interpolateThemeColor(
  progress: Animated.Value,
  fromColor: string,
  toColor: string,
): AnimatedColorValue {
  return progress.interpolate({
    inputRange: [0, 1],
    outputRange: [fromColor, toColor],
  });
}

// Hook that gives the background colors for the whole screen and for the cards. (A hook is a
// function whose name starts with "use"; it can keep React state.) It was built to fade slowly
// between several color pairs. With only one pair per theme, it simply returns fixed colors and
// starts no timer.
function useQuotesThemeRotation(isDark: boolean, enabled: boolean) {
  // Pick the color list for the current theme.
  const QUOTES_THEME_ROTATION = isDark
    ? QUOTES_THEME_ROTATION_DARK
    : QUOTES_THEME_ROTATION_LIGHT;

  // useState = a value the screen remembers; changing it redraws the screen. activeIndex is the
  // color pair shown now; previousIndex is the pair the fade starts from.
  const [activeIndex, setActiveIndex] = useState(0);
  const [previousIndex, setPreviousIndex] = useState(0);

  // useRef = a box that keeps a value between redraws without causing a redraw. This one holds the
  // fade progress (0 = old colors, 1 = new colors).
  const transition = useRef(new Animated.Value(1)).current;

  // A copy of the active index that the timer can read at any time.
  const activeIndexRef = useRef(0);
  const rotationLength = QUOTES_THEME_ROTATION.length;

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. This one runs the color timer.
  useEffect(() => {
    // The screen is hidden, or there is only one color pair: stop any fade and keep the final
    // colors.
    if (!enabled || rotationLength <= 1) {
      // The current palettes contain one stable color. Avoid running a forever
      // interval and JS-driven color animation when there is nothing to rotate.
      transition.stopAnimation();
      transition.setValue(1);

      return () => {
        transition.stopAnimation();
      };
    }

    // Every 5 seconds, move to the next color pair (wrapping back to the first).
    const interval = setInterval(() => {
      const currentIndex = activeIndexRef.current;
      const nextIndex = (currentIndex + 1) % QUOTES_THEME_ROTATION.length;

      // Remember the old and the new pair.
      setPreviousIndex(currentIndex);
      setActiveIndex(nextIndex);
      activeIndexRef.current = nextIndex;

      // Restart the fade from the old colors.
      transition.stopAnimation();
      transition.setValue(0);

      // Fade to the new colors in 0.9 s. Colors cannot use the native animation driver, so it runs
      // in JS.
      Animated.timing(transition, {
        toValue: 1,
        duration: QUOTES_THEME_ROTATION_TRANSITION_MS,
        easing: Easing.inOut(Easing.cubic),
        useNativeDriver: false,
      }).start();
    }, QUOTES_THEME_ROTATION_INTERVAL_MS);

    // Clean up: stop the timer and the fade when the screen hides or the inputs change.
    return () => {
      clearInterval(interval);
      transition.stopAnimation();
    };
  }, [enabled, rotationLength, transition]);

  // The two color pairs the fade moves between.
  const previousTheme = QUOTES_THEME_ROTATION[previousIndex];
  const activeTheme = QUOTES_THEME_ROTATION[activeIndex];

  // With one pair, use the plain color. Otherwise use an animated color for the fade.
  const animatedFullscreenBackground = rotationLength <= 1
    ? activeTheme.fullscreenBackground
    : interpolateThemeColor(
      transition,
      previousTheme.fullscreenBackground,
      activeTheme.fullscreenBackground,
    );

  const animatedCardBackground = rotationLength <= 1
    ? activeTheme.cardBackground
    : interpolateThemeColor(
      transition,
      previousTheme.cardBackground,
      activeTheme.cardBackground,
    );

  // Give back the current pair and the two background colors.
  return {
    activeTheme,
    animatedFullscreenBackground,
    animatedCardBackground,
  };
}

/* ───── QuoteCard ───── */

// Grey, softly pulsing placeholder rows. They show while the very first symbol list is loading and
// no real row can be drawn yet. They have the same shape as real cards, so the screen does not
// jump when the real rows arrive.
const QuoteInitialSkeletonRows = React.memo(function QuoteInitialSkeletonRows({
  isDark,
  palette,
  cardBackground,
  viewMode,
  layout,
  active = true,
}: {
  isDark: boolean;
  palette: QuotesPalette;
  cardBackground: AnimatedColorValue | string;
  viewMode: 'list' | 'table' | 'edit';
  layout: QuoteCardLayout;
  active?: boolean;
}) {
  const { t } = useTranslation();
  const appForeground = useAppForeground();
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );

  // The pulse animation value (it changes the opacity of the placeholder bars).
  const pulse = useRef(new Animated.Value(0.55)).current;

  // Starts as "reduce motion on", so nothing moves until the phone setting is known.
  const [reduceMotionEnabled, setReduceMotionEnabled] = useState(true);

  // The 'table' view mode is the Simple view (fewer details per row).
  const isSimpleMode = viewMode === 'table';

  // Grey colors for the placeholder bars: a stronger one and a softer one.
  const fillColor = isDark
    ? 'rgba(255,255,255,0.14)'
    : 'rgba(15,23,42,0.12)';

  const mutedFillColor = isDark
    ? 'rgba(255,255,255,0.09)'
    : 'rgba(15,23,42,0.07)';

  // Follow the phone's "reduce motion" accessibility setting.
  useEffect(() => {
    // Becomes false when the rows disappear, so a late answer is ignored.
    let mounted = true;

    // Update when the user changes the setting.
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotionEnabled,
    );

    // Ask once for the current setting.
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (mounted) {
        setReduceMotionEnabled(enabled);
      }
    });

    // Clean up: stop listening.
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  // Start or stop the pulse animation.
  useEffect(() => {
    pulse.stopAnimation();

    // The user wants less motion, screen is unfocused, app is backgrounded, or a low-memory
    // Android device is conserving CPU/heap (`RTX5-MOBILE-39`): keep static opacity without
    // pumping 60fps Choreographer / FabricUIManager frame callbacks on cold start.
    if (!active || reduceMotionEnabled || !appForeground || (Platform.OS === 'android' && conserveMemory)) {
      pulse.setValue(0.72);
      return;
    }

    // Forever: fade in over 0.7 s, then fade out over 0.7 s. The native driver runs it on the UI
    // thread, and "isInteraction: false" stops it from delaying other work that waits for
    // animations to end.
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(pulse, {
          toValue: 0.55,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: true,
          isInteraction: false,
        }),
      ]),
    );

    // Start the pulse only while AppState === 'active' so CADisplayLink stops
    // immediately on iOS `inactive` / `background` transitions.
    const syncVisibility = (state: string) => {
      animation.stop();
      pulse.stopAnimation();
      pulse.setValue(0.72);
      if (state === 'active') {
        animation.reset();
        animation.start();
      }
    };
    syncVisibility(AppState.currentState);
    const appStateSub = AppState.addEventListener('change', syncVisibility);

    return () => {
      appStateSub.remove();
      animation.stop();
      pulse.stopAnimation();
    };
  }, [active, appForeground, conserveMemory, pulse, reduceMotionEnabled]);

  return (
    // The wrapper. Screen readers hear one item, "Quotes: Loading...", marked as busy.
    <View
      accessible
      accessibilityLabel={`${t('Quotes')}: ${t('Loading...')}`}
      accessibilityRole="progressbar"
      accessibilityState={{ busy: true }}
      accessibilityLiveRegion="polite"
      style={quoteSkeletonStyles.rows}
    >
      {/* One placeholder card per entry. Screen readers skip these cards. */}
      {QUOTE_INITIAL_SKELETON_ROWS.map((row) => (
        <View
          key={row}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"

          // Same card styles and side padding as a real row.
          style={[
            sc.card,
            isSimpleMode && sc.cardSimple,
            { paddingLeft: layout.horizontalPadding, paddingRight: layout.horizontalPadding },
            { borderColor: palette.cardBorder },
            !QUOTES_IOS_PLAIN_ROWS && !isDark && sc.cardShadowLight,
            !QUOTES_IOS_PLAIN_ROWS && isDark && sc.cardShadowDark,
            QUOTES_IOS_PLAIN_ROWS && sc.cardPlain,
          ]}
        >
          {/* The card background color. */}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              sc.cardFill,
              { backgroundColor: cardBackground },
            ]}
          />

          {/* The pulsing content. On narrow screens it is stacked like a real row. */}
          <Animated.View
            pointerEvents="none"
            style={[quoteSkeletonStyles.content, layout.stacked && sc.cardInnerStacked, { opacity: pulse, gap: layout.columnGap }]}
          >
            {/* Left side: a bar for the symbol name, plus a smaller bar for volume/spread (Advanced
                view only). */}
            <View style={[quoteSkeletonStyles.symbolColumn, layout.stacked && sc.symbolColStacked]}>
              <View
                style={[
                  quoteSkeletonStyles.symbol,
                  { backgroundColor: fillColor },
                ]}
              />
              {!isSimpleMode ? (
                <View
                  style={[
                    quoteSkeletonStyles.meta,
                    { backgroundColor: mutedFillColor },
                  ]}
                />
              ) : null}
            </View>

            {/* Right side: the price columns. */}
            <View
              style={[
                quoteSkeletonStyles.prices,
                isSimpleMode && quoteSkeletonStyles.pricesSimple,
                layout.stacked && sc.pricesRowStacked,
                { gap: layout.priceGap },
              ]}
            >
              {/* One column for BID and one for ASK: a label bar, a price bar and (Advanced view) a
                  low/high bar. */}
              {QUOTE_SKELETON_PRICE_COLUMNS.map((column) => (
                <View
                  key={column}
                  style={[
                    quoteSkeletonStyles.priceColumn,
                    isSimpleMode && quoteSkeletonStyles.priceColumnSimple,
                    { width: layout.priceColumnWidth },
                  ]}
                >
                  {/* The short label bar (where "BID" / "ASK" will be). */}
                  <View
                    style={[
                      quoteSkeletonStyles.priceLabel,
                      { backgroundColor: mutedFillColor },
                    ]}
                  />

                  {/* The price bar (narrower in the Simple view). */}
                  <View
                    style={[
                      quoteSkeletonStyles.priceValue,
                      isSimpleMode && quoteSkeletonStyles.priceValueSimple,
                      { backgroundColor: fillColor },
                    ]}
                  />

                  {/* The low/high bar, Advanced view only. */}
                  {!isSimpleMode ? (
                    <View
                      style={[
                        quoteSkeletonStyles.priceMeta,
                        { backgroundColor: mutedFillColor },
                      ]}
                    />
                  ) : null}
                </View>
              ))}
            </View>
          </Animated.View>
        </View>
      ))}
    </View>
  );
});

const QUOTE_CARD_HIGHLIGHT_START = { x: 0, y: 0 } as const;
const QUOTE_CARD_HIGHLIGHT_END = { x: 1, y: 1 } as const;
// Persistent fixed-width caret slot styles toggled via opacity (zero mount/unmount thrash per tick).
const QUOTE_CARD_CARET_VISIBLE_STYLE = {
  marginLeft: 3,
  width: 9,
  textAlign: 'center' as const,
  opacity: 1,
} as const;
const QUOTE_CARD_CARET_HIDDEN_STYLE = {
  marginLeft: 3,
  width: 9,
  textAlign: 'center' as const,
  opacity: 0,
} as const;
const QUOTES_BLUR_SOCKET_UNSUBSCRIBE_DELAY_MS = 4_000;
const QUOTE_CARD_NO_DATA_ROW_STYLE = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  flexWrap: 'wrap' as const,
  gap: 8,
};
const QUOTE_CARD_NO_DATA_DOT_BASE = {
  width: 8,
  height: 8,
  borderRadius: 4,
  marginRight: 8,
  opacity: 0.5,
} as const;
const QUOTE_CARD_NO_DATA_SYMBOL_BASE = {
  fontSize: FONT_SIZE.xl,
  fontWeight: FONT_WEIGHT.semibold,
} as const;
const QUOTE_CARD_NO_DATA_STATUS_BASE = {
  fontSize: FONT_SIZE.md,
  marginLeft: 'auto' as const,
  fontStyle: 'italic' as const,
} as const;
const QUOTE_CARD_HIGHLIGHT_OVERLAY_STYLE = [StyleSheet.absoluteFillObject, { borderRadius: 16 }];

/**
 * One row of the watchlist. It shows the symbol name, the daily change in percent, volume and
 * spread (Advanced view only), and the BID price (the price you can sell at) and ASK price (the
 * price you can buy at) with small up/down arrows. Spread = the difference between the ask and the
 * bid. Each row reads its own live price from the shared price store, so a new tick redraws only
 * this row, not the whole list. A tap opens the symbol options sheet; a long press opens a shorter
 * menu.
 */
const QuoteCard = React.memo(function QuoteCard({
  symbol,
  feedSymbol,
  T,
  isDark,
  cardBackground,
  viewMode,
  liveUpdatesActive = true,
  feedActionsAllowed,
  feedHealthReason,
  feedHealthStatus,
  onPress,
  onPressIn,
  onPressOut,
  onTouchMove,
  onLongPress,
  suppressPressFeedback = false,
  layout,
  fontScale = 1,

  // Props:
  // - symbol: the name shown; feedSymbol: the broker's exact name used for the live price
  // - liveUpdatesActive: false for rows far off screen; they keep their last price but stop
  //   redrawing
  // - feedActionsAllowed / feedHealthReason / feedHealthStatus: the health of the price feed
  // - onPress, onPressIn, onPressOut, onTouchMove, onLongPress: touch handlers from the screen
  // - suppressPressFeedback: when true the card only dims when pressed, it does not shrink
  // - layout: column widths and gaps for the current screen width
}: {
  symbol: string;
  feedSymbol?: string;
  T: ThemeColors;
  isDark: boolean;
  cardBackground: AnimatedColorValue | string;
  viewMode: 'list' | 'table' | 'edit';
  liveUpdatesActive?: boolean;
  feedActionsAllowed: boolean;
  feedHealthReason: FeedHealthReasonCategory;
  feedHealthStatus: FeedHealthStatus;
  onPress?: (symbol: string, event: GestureResponderEvent) => void;
  onPressIn?: (symbol: string, event: GestureResponderEvent) => void;
  onPressOut?: (symbol: string) => void;
  onTouchMove?: (event: GestureResponderEvent) => void;
  onLongPress: (symbol: string) => void;
  suppressPressFeedback?: boolean;
  layout: QuoteCardLayout;
  fontScale?: number;
}) {
  const { t } = useTranslation();

  // Memoize static translated labels once per locale instead of calling `t()` 4x per tick.
  const quoteLabels = useMemo(
    () => ({
      vol: t('Vol'),
      spread: t('Spread'),
      bid: t('BID'),
      ask: t('ASK'),
    }),
    [t],
  );

  // On iOS, disable CoreText binary-search `adjustsFontSizeToFit` on high-frequency
  // numeric price/vol/spread fields when not stacked and at normal text scale.
  const shouldAdjustFontSize = Platform.OS !== 'ios' || layout.stacked || fontScale > 1.15;
  const isStaticCardBackground = typeof cardBackground === 'string';
  const rowPressDelay = Platform.OS === 'ios' ? 95 : 0;

  // The symbol name in a clean, standard form.
  const normalizedSymbol = useMemo(() => normalizeSymbol(symbol), [symbol]);

  // Memoize layout/theme-dependent base style arrays so 30Hz price ticks avoid
  // reallocating fresh style objects on every row render.
  const cardBorder = isDark ? QUOTES_DARK_BORDER : T.border;
  const primaryText = isDark ? QUOTES_DARK_PRIMARY_TEXT : T.text;
  const mutedText = isDark ? QUOTES_DARK_MUTED_TEXT : T.textMuted;
  const secondaryText = isDark ? QUOTES_DARK_SUBTLE_TEXT : T.textSub;
  const isSimpleMode = viewMode === 'table';

  const cardBaseStyle = useMemo(
    () => [
      sc.card,
      isSimpleMode && sc.cardSimple,
      {
        paddingLeft: layout.horizontalPadding,
        paddingRight: layout.horizontalPadding,
        borderColor: cardBorder,
        ...(isStaticCardBackground ? { backgroundColor: cardBackground as string } : null),
      },
      !QUOTES_IOS_PLAIN_ROWS && Platform.OS !== 'ios' && !isDark && sc.cardShadowLight,
      !QUOTES_IOS_PLAIN_ROWS && Platform.OS !== 'ios' && isDark && sc.cardShadowDark,
      QUOTES_IOS_PLAIN_ROWS && sc.cardPlain,
    ],
    [cardBackground, cardBorder, isDark, isSimpleMode, isStaticCardBackground, layout.horizontalPadding],
  );
  const cardInnerStyle = useMemo(
    () => [
      sc.cardInner,
      isSimpleMode && sc.cardInnerSimple,
      layout.stacked && sc.cardInnerStacked,
      { gap: layout.columnGap },
    ],
    [isSimpleMode, layout.columnGap, layout.stacked],
  );
  const symbolColStyle = useMemo(
    () => (layout.stacked ? [sc.symbolCol, sc.symbolColStacked] : sc.symbolCol),
    [layout.stacked],
  );
  const cardRow1Style = useMemo(
    () => (isSimpleMode ? [sc.cardRow1, sc.cardRowSimple] : sc.cardRow1),
    [isSimpleMode],
  );
  const pricesRowStyle = useMemo(
    () => [
      sc.pricesRow,
      isSimpleMode && sc.pricesRowSimple,
      layout.stacked && sc.pricesRowStacked,
      { gap: layout.priceGap },
    ],
    [isSimpleMode, layout.priceGap, layout.stacked],
  );
  const priceBlockStyle = useMemo(
    () => [sc.priceBlock, { width: layout.priceColumnWidth }],
    [layout.priceColumnWidth],
  );
  const symbolTextStyle = useMemo(() => [sc.symbolText, { color: primaryText }], [primaryText]);
  const statValueStyle = useMemo(() => [sc.statValue, { color: primaryText }], [primaryText]);
  const priceLabelStyle = useMemo(() => [sc.priceLabel, { color: mutedText }], [mutedText]);
  const lowHighTextStyle = useMemo(() => [sc.lowHighText, { color: mutedText }], [mutedText]);

  // Small wrappers that pass this row's symbol to the screen's touch handlers. useCallback = keeps
  // the same function between redraws so children do not redraw for nothing.
  // Stable symbol-aware handlers let memoized cards skip unrelated list and
  // viewability updates instead of receiving new closures for every row.
  const handlePress = useCallback((event: GestureResponderEvent) => onPress?.(symbol, event), [onPress, symbol]);
  const handlePressIn = useCallback((event: GestureResponderEvent) => onPressIn?.(symbol, event), [onPressIn, symbol]);
  const handlePressOut = useCallback(() => onPressOut?.(symbol), [onPressOut, symbol]);
  const handleLongPress = useCallback(() => onLongPress(symbol), [onLongPress, symbol]);

  // The name to look up in the price store: the broker's name when known.
  const liveSymbol = feedSymbol ?? symbol;

  // Follows the latest price of this symbol while the row is live. Cap per-card
  // React/Fabric commits to ~30Hz (33ms) on both iOS and Android so active
  // multi-symbol tick bursts stay smooth without saturating layout/touch dispatch.
  const observedLiveItem = useLiveQuoteSnapshot(
    liveSymbol,
    liveUpdatesActive,
    33,
  );

  // The price to show: the followed one, or, for a paused row, the last price still in memory.
  // Display continuity only: hidden rows remain unsubscribed, but their last
  // session-scoped values stay painted for the native tab handoff. A real cold
  // start still has no cached snapshot and follows the Connecting path below.
  const liveItem =
    observedLiveItem ??
    (!liveUpdatesActive ? getCurrentLiveQuoteSnapshot(liveSymbol) : undefined);

  // True when there is no usable bid and ask price yet.
  const noData = !hasDisplayableLiveQuotePrice(liveItem);

  // Id of the current broker session, used only by the speed measurements.
  const latencySessionKey = captureActiveBrokerSession()?.session.cacheNamespace ?? '';

  // The time used to judge if the price is old. Changing it makes the row check again.
  const [freshnessEvaluationNow, setFreshnessEvaluationNow] = useState(() => Date.now());

  // Is this row's price live, delayed or stale? It depends on the price's age and the feed health.
  // The larger of the two times is used, so the check never goes back in time.
  const rowFreshness = resolveQuoteRowFreshness(
    liveItem,
    { actionsAllowed: feedActionsAllowed, reasonCategory: feedHealthReason },
    Math.max(freshnessEvaluationNow, Date.now()),
  );

  // Keep a ref to the latest snapshot so the freshness timer checks live age on expiry
  // instead of tearing down and creating a new setTimeout on every WebSocket tick.
  const liveItemRef = useRef(liveItem);
  liveItemRef.current = liveItem;
  const hasLiveItem = Boolean(liveItem);

  // Set a low-churn timer for the moment this price becomes too old, so the row redraws as stale
  // even if no new tick comes.
  useEffect(() => {
    // Paused rows and rows without a price need no timer.
    if (!liveUpdatesActive || !hasLiveItem) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleCheck = () => {
      if (cancelled) return;
      const currentItem = liveItemRef.current;
      if (!currentItem) return;
      const now = Date.now();
      const refreshDelayMs = getQuoteRowFreshnessRefreshDelayMs(currentItem, now);
      if (refreshDelayMs === null) return;
      timer = setTimeout(() => {
        timer = null;
        if (cancelled) return;
        const latestItem = liveItemRef.current;
        if (!latestItem) return;
        const remainingMs = getQuoteRowFreshnessRefreshDelayMs(latestItem, Date.now());
        if (remainingMs !== null && remainingMs > 250) {
          scheduleCheck();
          return;
        }
        setFreshnessEvaluationNow(Date.now());
      }, refreshDelayMs);
    };

    scheduleCheck();

    return () => {
      cancelled = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
    };
  }, [hasLiveItem, liveUpdatesActive, rowFreshness.status]);

  // Speed measurement (dev-only): after a new price is drawn, record when the next frame appears.
  // Skipping per-card rAF scheduling in release builds eliminates 100+ redundant rAF callbacks/sec on iOS.
  useEffect(() => {
    const currentUpdateSeq = liveItem?.updateSeq;

    // Paused rows, release builds, inactive latency sessions, and prices without an update number are not measured.
    if (!__DEV__ || !liveUpdatesActive || !latencySessionKey || typeof currentUpdateSeq !== 'number') {
      return;
    }

    // Saves the moment the new price became visible.
    const recordVisibleFrame = () => {
      recordQuoteRowVisible({
        sessionKey: latencySessionKey,
        updateSeq: currentUpdateSeq,
        visibleMonotonicTimestampMs: quoteLatencyMonotonicNow(),
      });
    };

    // Wait for the next screen frame when possible; the cleanup cancels the wait.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      const frameId = globalThis.requestAnimationFrame(recordVisibleFrame);
      return () => globalThis.cancelAnimationFrame?.(frameId);
    }

    // Fallback where frame callbacks do not exist.
    const timer = setTimeout(recordVisibleFrame, 0);

    return () => clearTimeout(timer);
  }, [latencySessionKey, liveItem?.updateSeq, liveUpdatesActive]);

  // No price yet (for example right after the app starts): draw a simple row with the symbol name
  // and a status text such as "Connecting..." instead of prices.
  if (noData && (!liveItem || typeof liveItem.bid !== 'number' || typeof liveItem.ask !== 'number')) {
    const cardHighlight = isDark ? QUOTES_DARK_CARD_HIGHLIGHT : QUOTES_LIGHT_CARD_HIGHLIGHT;

    return (
      // The whole row is a button.
      <Pressable

        // While pressed, the card shrinks a little, or only dims when the screen asks for no
        // shrink.
        style={({ pressed }) => [
          sc.card,
          isSimpleMode && sc.cardSimple,
          {
            minHeight: isSimpleMode ? QUOTE_ROW_SIMPLE_HEIGHT : QUOTE_ROW_HEIGHT,
            paddingVertical: 0,
            paddingLeft: layout.horizontalPadding,
            paddingRight: layout.horizontalPadding,
            justifyContent: 'center',
            borderColor: cardBorder,
            ...(isStaticCardBackground ? { backgroundColor: cardBackground } : {}),
          },
          QUOTES_IOS_PLAIN_ROWS && sc.cardPlain,
          pressed && !suppressPressFeedback && sc.cardPressed,
          pressed && suppressPressFeedback && sc.cardPressedNoShrink,
        ]}

        // Small press delay on iOS prevents frame-1 scroll-start pressed/unpressed double commits.
        unstable_pressDelay={rowPressDelay}

        // Touch handlers: finger down, finger up, finger moving, confirmed tap, and long press
        // after 0.26 s.
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        onTouchMove={onTouchMove}
        onPress={handlePress}
        onLongPress={handleLongPress}
        delayLongPress={260}
      >
        {/* Dynamic card background overlay only needed when color interpolation is active. */}
        {!isStaticCardBackground ? (
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              sc.cardFill,
              { backgroundColor: cardBackground },
            ]}
          />
        ) : null}

        {/* The faint shine over the card (skipped in dark mode where highlight is transparent, and
            in the plain mobile look, which has no card surface). */}
        {!isDark && !QUOTES_IOS_PLAIN_ROWS ? (
          <LinearGradient
            pointerEvents="none"
            colors={cardHighlight}
            start={QUOTE_CARD_HIGHLIGHT_START}
            end={QUOTE_CARD_HIGHLIGHT_END}
            style={QUOTE_CARD_HIGHLIGHT_OVERLAY_STYLE}
          />
        ) : null}

        {/* One line: a grey dot, the symbol name and a status text on the right. */}
        <View style={QUOTE_CARD_NO_DATA_ROW_STYLE}>
          {/* The small grey dot. */}
          <View style={[QUOTE_CARD_NO_DATA_DOT_BASE, { backgroundColor: mutedText }]} />

          {/* The symbol name. The text shrinks a little if it does not fit. */}
          <Text
            style={[QUOTE_CARD_NO_DATA_SYMBOL_BASE, { color: primaryText }]}
            numberOfLines={1}
            adjustsFontSizeToFit={shouldAdjustFontSize}
            minimumFontScale={0.82}
          >
            {pairLabel(normalizedSymbol || symbol)}
          </Text>

          {/* The feed status (Connecting..., Reconnecting..., Delayed or Unavailable), in italics.
              "false" tells the helper that there is no fresh tick. */}
          <Text style={[QUOTE_CARD_NO_DATA_STATUS_BASE, { color: mutedText }]}>
            {t(resolveCompactFeedStatusLabel(feedHealthStatus, false))}
          </Text>
        </View>
      </Pressable>
    );
  }

  // The price data for the row. The zero values are only a safety net: rows without a price
  // already returned above.
  const item: any =
    liveItem || {
      symbol,
      bid: 0,
      ask: 0,
      changePct: 0,
      spread: 0,
      volume: 0,
      digits: undefined,
    };

  // Daily change in percent: is it known, and is it up (values rounding to 0.00% count as up)?
  const hasDailyChange = Number.isFinite(item.changePct);
  const isUp = item.changePct > -0.005;

  // Theme green and red.
  const POSITIVE = T.trading.profit;
  const NEGATIVE = T.trading.loss;

  // Main row color: green when up today, red when down, grey when unknown.
  const color = hasDailyChange ? (isUp ? POSITIVE : NEGATIVE) : T.textMuted;

  // There is a price, but it is delayed or stale (not live).
  const hasDelayedPrice = !noData && rowFreshness.status !== 'live';

  // The texts: symbol name, exact backend/LP decimal digits, and the daily change (for example +0.25%).
  const displaySymbol = pairLabel(item.symbol);
  const quotePriceDigits = resolveQuoteDisplayDigits(
    item.symbol || symbol,
    item.bid,
    item.digits,
    item.point,
  );
  const pct = formatBackendDailyChange(item.changePct);

  // Did the bid go up, down or stay the same since the last tick? With no earlier bid: "neutral".
  const bidDirection = item.prevBid
    ? item.bid > item.prevBid
      ? 'up'
      : item.bid < item.prevBid
        ? 'down'
        : 'neutral'
    : 'neutral';

  // The same for the ask.
  const askDirection = item.prevAsk
    ? item.ask > item.prevAsk
      ? 'up'
      : item.ask < item.prevAsk
        ? 'down'
        : 'neutral'
    : 'neutral';

  // Bid text color: grey with no price, green after a rise, red after a fall, else the daily
  // color.
  const bidColor = noData
    ? mutedText
    : bidDirection === 'up'
      ? POSITIVE
      : bidDirection === 'down'
        ? NEGATIVE
        : color;

  // The same for the ask.
  const askColor = noData
    ? mutedText
    : askDirection === 'up'
      ? POSITIVE
      : askDirection === 'down'
        ? NEGATIVE
        : color;

  // Show the small arrow only for live prices, and only when the price moved (or for the very
  // first price).
  const showBidCaret = !noData && !hasDelayedPrice && (bidDirection !== 'neutral' || !item.prevBid);
  const showAskCaret = !noData && !hasDelayedPrice && (askDirection !== 'neutral' || !item.prevAsk);

  // Arrow direction: the last tick's direction, or the daily direction when the price did not
  // move.
  const bidCaret = bidDirection !== 'neutral' ? bidDirection : isUp ? 'up' : 'down';
  const askCaret = askDirection !== 'neutral' ? askDirection : isUp ? 'up' : 'down';

  // Pre-format bid/ask/low/high strings once per tick (halves `formatBackendPrice` calls per row).
  const bidText = noData ? '--' : formatBackendPrice(item.bid, '--', quotePriceDigits);
  const askText = noData ? '--' : formatBackendPrice(item.ask, '--', quotePriceDigits);
  const lowText = !isSimpleMode && !noData && item.low > 0
    ? formatBackendPrice(item.low, '--', quotePriceDigits)
    : null;
  const highText = !isSimpleMode && !noData && item.high > 0
    ? formatBackendPrice(item.high, '--', quotePriceDigits)
    : null;
  const volDisplayText = !isSimpleMode ? volumeLabel(item.volume ?? item.cachedVolume) : '';
  const spreadDisplayText = !isSimpleMode ? (item.spread || 0).toFixed(1) : '';
  const availableSymbolColWidth =
    (QUOTES_IOS_PLAIN_ROWS ? layout.contentWidth + layout.horizontalPadding * 2 + 2 : layout.contentWidth) -
    (layout.stacked ? 0 : layout.priceColumnWidth * 2 + layout.priceGap + layout.columnGap);
  const estimatedMetaRowWidth =
    (quoteLabels.vol.length + volDisplayText.length + quoteLabels.spread.length + spreadDisplayText.length + 6) *
    6.6 *
    Math.max(1, fontScale);
  const shouldFitMetaRow = shouldAdjustFontSize || estimatedMetaRowWidth > availableSymbolColWidth - 4;

  return (
    // The whole card is a button.
    <Pressable

      // Card styles: Simple or Advanced size, opaque background directly on card when static,
      // and skip clipped iOS shadow overhead (card has overflow: 'hidden').
      style={({ pressed }) => [
        cardBaseStyle,
        pressed && !suppressPressFeedback && sc.cardPressed,
        pressed && suppressPressFeedback && sc.cardPressedNoShrink,
      ]}

      // Small press delay on iOS prevents frame-1 scroll-start pressed/unpressed double commits.
      unstable_pressDelay={rowPressDelay}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onTouchMove={onTouchMove}
      onPress={handlePress}
      onLongPress={handleLongPress}
      delayLongPress={260}
    >
      {/* Dynamic card background overlay only when color interpolation is active. */}
      {!isStaticCardBackground ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            sc.cardFill,
            { backgroundColor: cardBackground },
          ]}
        />
      ) : null}

      {/* Card content: symbol column on the left, prices on the right. On narrow screens (or with
          large text) the prices go under the symbol instead. */}
      <View style={cardInnerStyle}>
        {/* Left column. */}
        <View style={symbolColStyle}>
          {/* First line: the symbol name and, in the Advanced view, the daily change. */}
          <View style={cardRow1Style}>
            <Text
              style={symbolTextStyle}
              numberOfLines={1}
              adjustsFontSizeToFit={shouldAdjustFontSize || displaySymbol.length > 10}
              minimumFontScale={0.82}
              maxFontSizeMultiplier={1.3}
            >
              {displaySymbol}
            </Text>

            {/* Daily change in percent, green or red ("--" without a price). */}
            {!isSimpleMode ? (
              <View style={sc.changePill}>
                <Text
                  style={[
                    sc.changePillText,
                    { color: noData ? mutedText : color },
                  ]}
                  maxFontSizeMultiplier={1.3}
                >
                  {noData ? '--' : pct}
                </Text>
              </View>
            ) : null}
          </View>

          {/* Second line, Advanced view only: volume and spread kept on a single line. */}
          {!isSimpleMode && (
            <View style={sc.cardRow2}>
              <Text
                style={[sc.volSpreadText, { color: secondaryText }]}
                numberOfLines={1}
                ellipsizeMode="tail"
                adjustsFontSizeToFit={shouldFitMetaRow}
                minimumFontScale={0.62}
                maxFontSizeMultiplier={1.3}
              >
                {quoteLabels.vol}:{' '}
                <Text style={statValueStyle}>{volDisplayText}</Text>
                {'  '}
                {quoteLabels.spread}:{' '}
                <Text style={statValueStyle}>{spreadDisplayText}</Text>
              </Text>
            </View>
          )}
        </View>

        {/* Right side: the BID and ASK columns. */}
        <View style={pricesRowStyle}>
          {/* BID column: label with arrow, the price, and today's low (Advanced view). */}
          <View style={priceBlockStyle}>
            <View style={sc.labelWithTick}>
              <Text style={priceLabelStyle} maxFontSizeMultiplier={1.3}>{quoteLabels.bid}</Text>
              <Ionicons
                name={bidCaret === 'up' ? 'caret-up' : 'caret-down'}
                size={9}
                color={bidCaret === 'up' ? POSITIVE : NEGATIVE}
                style={showBidCaret ? QUOTE_CARD_CARET_VISIBLE_STYLE : QUOTE_CARD_CARET_HIDDEN_STYLE}
              />
            </View>

            {/* The bid price, shrunk to fit if needed (88pt column fits normal 7-9 char forex/gold
                quotes natively; engage CoreText shrinking on iOS only for > 9 chars or zoomed/stacked rows). */}
            <Text
              style={[sc.priceValue, { color: bidColor }]}
              numberOfLines={1}
              adjustsFontSizeToFit={
                shouldAdjustFontSize ||
                (!noData && bidText.length > 9)
              }
              minimumFontScale={0.78}
              maxFontSizeMultiplier={1.3}
            >
              {bidText}
            </Text>

            {/* Today's lowest price, shown under the bid. */}
            {lowText !== null && (
              <Text
                style={lowHighTextStyle}
                numberOfLines={1}
                adjustsFontSizeToFit={
                  shouldAdjustFontSize ||
                  lowText.length > 9
                }
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.3}
              >
                L: {lowText}
              </Text>
            )}
          </View>

          {/* ASK column: label with arrow, the price, and today's high (Advanced view). */}
          <View style={priceBlockStyle}>
            <View style={sc.labelWithTick}>
              <Text style={priceLabelStyle} maxFontSizeMultiplier={1.3}>{quoteLabels.ask}</Text>
              <Ionicons
                name={askCaret === 'up' ? 'caret-up' : 'caret-down'}
                size={9}
                color={askCaret === 'up' ? POSITIVE : NEGATIVE}
                style={showAskCaret ? QUOTE_CARD_CARET_VISIBLE_STYLE : QUOTE_CARD_CARET_HIDDEN_STYLE}
              />
            </View>

            {/* The ask price, shrunk to fit if needed. */}
            <Text
              style={[sc.priceValue, { color: askColor }]}
              numberOfLines={1}
              adjustsFontSizeToFit={
                shouldAdjustFontSize ||
                (!noData && askText.length > 9)
              }
              minimumFontScale={0.78}
              maxFontSizeMultiplier={1.3}
            >
              {askText}
            </Text>

            {/* Today's highest price, shown under the ask. */}
            {highText !== null && (
              <Text
                style={lowHighTextStyle}
                numberOfLines={1}
                adjustsFontSizeToFit={
                  shouldAdjustFontSize ||
                  highText.length > 9
                }
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.3}
              >
                H: {highText}
              </Text>
            )}
          </View>
        </View>
      </View>
    </Pressable>
  );
});

// One row in edit mode. (Edit mode has no button at the moment: the search button took the place
// of its pencil button in the top bar.) It has a red minus button that removes the symbol, and
// up/down arrow buttons that move it one place. There is no dragging; the arrows do the moving.
/**
 * Renders an individual draggable row in the watchlist edit mode, allowing users to reorder or remove symbols.
 */
function EditQuoteRow({
  symbol,
  index,
  total,
  T,
  isDark,
  cardBackground,
  onRemove,
  onMoveUp,
  onMoveDown,

  // Props: the symbol, its place in the full watchlist, the list length, theme values, and the three
  // actions (remove, move up, move down).
}: {
  symbol: string;
  index: number;
  total: number;
  T: ThemeColors;
  isDark: boolean;
  cardBackground: AnimatedColorValue;
  onRemove: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
}) {
  // Colors for the current theme.
  const cardBorder = isDark ? QUOTES_DARK_BORDER : T.border;
  const primaryText = isDark ? QUOTES_DARK_PRIMARY_TEXT : T.text;
  const mutedText = isDark ? QUOTES_DARK_MUTED_TEXT : T.textSub;

  return (
    // The card: a row with the left and right groups pushed to the two ends.
    <View
      style={[
        sc.card,
        {
          borderColor: cardBorder,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingVertical: 16,
        },
        QUOTES_IOS_PLAIN_ROWS && sc.cardPlain,
      ]}
    >
      {/* The card background color. */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          sc.cardFill,
          { backgroundColor: cardBackground },
        ]}
      />

      {/* Left group: the remove button and the symbol name. */}
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, marginRight: 8 }}>
        {/* Red minus button: removes the symbol from the watchlist. */}
        <Pressable onPress={onRemove} style={{ padding: 4 }}>
          <Ionicons name="remove-circle" size={24} color={T.down} />
        </Pressable>

        {/* The symbol name. */}
        <Text style={[sc.symbolText, { flex: 1, color: primaryText }]}>{fmt.symbol(symbol)}</Text>
      </View>

      {/* Right group: the move buttons. */}
      <View style={{ flexShrink: 0, flexDirection: 'row', alignItems: 'center', gap: 16 }}>
        {/* Move up. Turned off and faded on the first row. */}
        <Pressable
          onPress={onMoveUp}
          disabled={index === 0}
          style={{ opacity: index === 0 ? 0.3 : 1, padding: 4 }}
        >
          <Ionicons name="chevron-up-circle-outline" size={30} color={mutedText} />
        </Pressable>

        {/* Move down. Turned off and faded on the last row. */}
        <Pressable
          onPress={onMoveDown}
          disabled={index === total - 1}
          style={{ opacity: index === total - 1 ? 0.3 : 1, padding: 4 }}
        >
          <Ionicons name="chevron-down-circle-outline" size={30} color={mutedText} />
        </Pressable>
      </View>
    </View>
  );
}

/* ───── QuotesScreen ───── */

// Types for the "Add symbol" screen. Its folders copy the symbol folders of MT5 (MetaTrader 5, the
// trading platform the broker runs).
// - leaf categories: the folders that directly hold symbols
// - folder keys: all folders, including the top level ("root") and the "Quotes" folder
// - symbol kind: what sort of instrument a symbol is (forex pair, metal, crypto coin, ...)
/* Add symbol tree: MT5-style folders derived from broker symbols. */
type AddSymbolLeafCategory = 'commodities' | 'cryptocurrenciesMtt' | 'forexMarket' | 'indices' | 'metalsMtt' | 'other';

type AddSymbolFolderKey = 'root' | 'forex' | 'metals' | 'quotes' | AddSymbolLeafCategory;

type SymbolKind = 'forex' | 'metal' | 'crypto' | 'commodity' | 'index' | 'other';

// One folder row in the list: its key, title, the symbols inside and how many are already added.
type AddSymbolFolderRow = {
  key: AddSymbolFolderKey;
  label: string;
  symbols: string[];
  addedCount: number;
};

// A list entry is either a symbol name or a folder row.
type AddSymbolListItem = string | AddSymbolFolderRow;

// The icon of a folder, and an optional icon size.
type AddSymbolFolderLogoMeta = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  iconSize?: number;
};

// The icon for each folder (a globe for forex, a diamond for metals, a flame for commodities,
// ...).
const ADD_SYMBOL_FOLDER_LOGO_META: Record<AddSymbolFolderKey, AddSymbolFolderLogoMeta> = {
  root: {
    icon: 'home',
  },
  quotes: {
    icon: 'stats-chart',
  },
  forex: {
    icon: 'earth',
  },
  metals: {
    icon: 'diamond',
  },
  commodities: {
    icon: 'flame',
  },
  cryptocurrenciesMtt: {
    icon: 'logo-bitcoin',
    iconSize: 24,
  },
  forexMarket: {
    icon: 'earth',
  },
  indices: {
    icon: 'bar-chart',
  },
  metalsMtt: {
    icon: 'diamond',
  },
  other: {
    icon: 'apps',
  },
};

// The rounded square with the folder icon, at the left of each folder row.
/**
 * UI component that renders the icon or logo associated with a specific instrument folder/category.
 */
function AddSymbolFolderLogo({ folderKey, isDark }: { folderKey: AddSymbolFolderKey; isDark: boolean }) {
  const meta = ADD_SYMBOL_FOLDER_LOGO_META[folderKey];

  return (
    // The box, with theme colors and a light shadow.
    <View
      style={[
        addSymbolStyles.folderLogoBox,
        {
          backgroundColor: isDark ? 'rgba(148,163,184,0.12)' : '#F8FAFC',
          borderColor: isDark ? 'rgba(148,163,184,0.24)' : '#E2E8F0',
          shadowColor: isDark ? '#000000' : '#CBD5E1',
        },
      ]}
    >
      {/* The icon itself (size 23 unless the folder sets another size). */}
      <Ionicons name={meta.icon} size={meta.iconSize ?? 23} color={isDark ? '#E5E7EB' : '#111827'} />
    </View>
  );
}

// Currency codes. A forex pair is two of these joined, for example EUR + USD = EURUSD.
const FX_CODES = new Set([
  'AUD', 'BRL', 'CAD', 'CHF', 'CNH', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD',
  'HUF', 'ILS', 'INR', 'JPY', 'MXN', 'NOK', 'NZD', 'PLN', 'RUB', 'SEK',
  'SGD', 'TRY', 'USD', 'ZAR',
]);

// Full currency names, used in descriptions such as "Euro vs US Dollar".
const CURRENCY_NAMES: Record<string, string> = {
  AUD: 'Australian Dollar',
  BRL: 'Brazilian Real',
  CAD: 'Canadian Dollar',
  CHF: 'Swiss Franc',
  CNH: 'Chinese Yuan',
  CZK: 'Czech Koruna',
  DKK: 'Danish Krone',
  EUR: 'Euro',
  GBP: 'British Pound',
  HKD: 'Hong Kong Dollar',
  HUF: 'Hungarian Forint',
  ILS: 'Israeli Shekel',
  INR: 'Indian Rupee',
  JPY: 'Japanese Yen',
  MXN: 'Mexican Peso',
  NOK: 'Norwegian Krone',
  NZD: 'New Zealand Dollar',
  PLN: 'Polish Zloty',
  RUB: 'Russian Ruble',
  SEK: 'Swedish Krona',
  SGD: 'Singapore Dollar',
  TRY: 'Turkish Lira',
  USD: 'US Dollar',
  ZAR: 'South African Rand',
};

// Known crypto coin codes, and their full names below.
const CRYPTO_CODES = new Set([
  'ADA', 'ALGO', 'ATOM', 'AVAX', 'BCH', 'BNB', 'BTC', 'DOGE', 'DOT',
  'ETH', 'FIL', 'LINK', 'LTC', 'MATIC', 'NEAR', 'SOL', 'UNI', 'XLM',
  'XRP',
]);

const CRYPTO_NAMES: Record<string, string> = {
  ADA: 'Cardano',
  ALGO: 'Algorand',
  ATOM: 'Cosmos',
  AVAX: 'Avalanche',
  BCH: 'Bitcoin Cash',
  BNB: 'BNB',
  BTC: 'Bitcoin',
  DOGE: 'Dogecoin',
  DOT: 'Polkadot',
  ETH: 'Ethereum',
  FIL: 'Filecoin',
  LINK: 'Chainlink',
  LTC: 'Litecoin',
  MATIC: 'Polygon',
  NEAR: 'Near Protocol',
  SOL: 'Solana',
  UNI: 'Uniswap',
  XLM: 'Stellar',
  XRP: 'Ripple',
};

// Metal codes (XAU = gold, XAG = silver, ...). Some brokers use words instead, like GOLD.
const METAL_NAMES: Record<string, string> = {
  XAG: 'Silver',
  XAU: 'Gold',
  XPD: 'Palladium',
  XPT: 'Platinum',
};

const METAL_ALIASES: Record<string, string> = {
  GOLD: 'Gold',
  SILVER: 'Silver',
  PALLADIUM: 'Palladium',
  PLATINUM: 'Platinum',
};

// Currencies a crypto coin can be priced in. They split BTCUSDT into BTC + USDT. The first one
// that matches the end of the name is used.
const QUOTE_ASSET_CODES = ['USDT', 'USD', 'EUR', 'GBP', 'JPY', 'BTC', 'ETH'];

// The folders inside "Quotes", in the order they are shown.
const QUOTES_CATEGORY_DEFS: Array<{ key: AddSymbolLeafCategory; label: string }> = [
  { key: 'commodities', label: 'Commodities' },
  { key: 'cryptocurrenciesMtt', label: 'Cryptocurrencies MTT' },
  { key: 'forexMarket', label: 'Forex Market' },
  { key: 'indices', label: 'Indices' },
  { key: 'metalsMtt', label: 'Metals MTT' },

  // Catch-all so a broker symbol the classifier does not recognise is still
  // reachable from the folder tree. Hidden while empty (see folderRows).
  { key: 'other', label: 'Other' },
];

// The title of every folder. The top level has no title.
const ADD_SYMBOL_FOLDER_LABELS: Record<AddSymbolFolderKey, string> = {
  root: '',
  forex: 'Forex',
  metals: 'Metals',
  quotes: 'Quotes',
  commodities: 'Commodities',
  cryptocurrenciesMtt: 'Cryptocurrencies MTT',
  forexMarket: 'Forex Market',
  indices: 'Indices',
  metalsMtt: 'Metals MTT',
  other: 'Other',
};

// Cleans a broker symbol name: capital letters, no slashes or spaces, and no ending that starts
// with a dot, underscore or dash (for example "EURUSD.pro" becomes "EURUSD").
const stripTransportSuffix = (symbol: string) =>
  symbol.trim().toUpperCase().replace(/[\/\s]+/g, '').replace(/[._-].*$/, '');

// Removes a final "M" that some broker accounts add to names (for example "EURUSDM" becomes
// "EURUSD").
const stripLegacySuffix = (symbol: string) =>
  symbol.endsWith('M') && symbol.length > 3 ? symbol.slice(0, -1) : symbol;

// Splits a crypto symbol into the coin and the price currency (BTCUSDT = BTC + USDT). Returns null
// when the name does not end with a known price currency.
const splitQuotedAsset = (symbol: string): { asset: string; quote: string } | null => {
  for (const quote of QUOTE_ASSET_CODES) {
    if (symbol.length > quote.length && symbol.endsWith(quote)) {
      return { asset: symbol.slice(0, -quote.length), quote };
    }
  }

  return null;
};

// Returns the metal name (Gold, Silver, ...) or null when the symbol is not a metal.
const resolveMetalName = (symbol: string): string | null => {
  // First try the 3-letter metal code at the start (XAU...).
  const metalCode = symbol.slice(0, 3);
  if (METAL_NAMES[metalCode]) {
    return METAL_NAMES[metalCode];
  }

  // Then try a word at the start (GOLD...).
  const aliasKey = Object.keys(METAL_ALIASES).find((alias) => symbol.startsWith(alias));

  return aliasKey ? METAL_ALIASES[aliasKey] : null;
};

// Guesses what kind of instrument a cleaned symbol is. The checks run in this order.
function classifyCleanSymbol(symbol: string): SymbolKind {
  // Forex: exactly 6 letters, and both halves are known currency codes.
  const fxBase = symbol.slice(0, 3);
  const fxQuote = symbol.slice(3, 6);
  if (symbol.length === 6 && FX_CODES.has(fxBase) && FX_CODES.has(fxQuote)) {
    return 'forex';
  }

  // Metal: starts with a metal code or metal word.
  if (resolveMetalName(symbol)) {
    return 'metal';
  }

  // Shared domain classifier first (~33 coins, same set the chart header
  // uses), then the local quoted-asset check as a fallback for quote
  // currencies the shared list does not cover (GBP/JPY).
  if (isCryptoSymbol(symbol)) {
    return 'crypto';
  }

  // Crypto, second try: a known coin followed by a price currency.
  const quotedAsset = splitQuotedAsset(symbol);
  if (quotedAsset && CRYPTO_CODES.has(quotedAsset.asset)) {
    return 'crypto';
  }

  // Commodity: the name contains a known commodity word (oil, gas, coffee, ...).
  if (/(?:OIL|BRENT|WTI|GAS|COPPER|COFFEE|COCOA|WHEAT|CORN|SUGAR|COTTON)/.test(symbol)) {
    return 'commodity';
  }

  // Stock index: the name has a digit (like US30 or GER40) or a known index word.
  if (/\d/.test(symbol) || /(?:INDEX|IDX|DAX|DOW|NASDAQ|NIKKEI|SPX|NAS|GER|FRA|HK|JPN|AUS)/.test(symbol)) {
    return 'index';
  }

  // Nothing matched.
  return 'other';
}

// The clean name used for all the checks above. The final "M" is removed only when the name is not
// recognized with it, so real names that end in M are not damaged.
const resolveSymbolAnalysisBase = (symbol: string) => {
  const direct = stripTransportSuffix(symbol);
  const withoutLegacySuffix = stripLegacySuffix(direct);
  return classifyCleanSymbol(direct) === 'other' ? withoutLegacySuffix : direct;
};

// Remembers the kind of each symbol, because the screen asks again and again while drawing.
const classifiedMarketSymbolCache = new Map<string, SymbolKind>();

// Returns the kind of a broker symbol, from memory when possible.
const classifyMarketSymbol = (symbol: string): SymbolKind => {
  const cached = classifiedMarketSymbolCache.get(symbol);
  if (cached !== undefined) return cached;
  const resolved = classifyCleanSymbol(resolveSymbolAnalysisBase(symbol));

  // Keep memory small: forget everything after 500 entries.
  if (classifiedMarketSymbolCache.size > 500) {
    classifiedMarketSymbolCache.clear();
  }

  classifiedMarketSymbolCache.set(symbol, resolved);

  return resolved;
};

// Remembers the description line of each symbol.
const describedMarketSymbolCache = new Map<string, string>();

// Keep background symbol metadata caches bounded on OS memory pressure / backgrounding.
const MAX_BACKGROUND_SYMBOL_METADATA_CACHE_ENTRIES = 250;

registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'manual') {
    classifiedMarketSymbolCache.clear();
    describedMarketSymbolCache.clear();
    return;
  }
  if (reason === 'background') {
    if (classifiedMarketSymbolCache.size > MAX_BACKGROUND_SYMBOL_METADATA_CACHE_ENTRIES) {
      let excess = classifiedMarketSymbolCache.size - MAX_BACKGROUND_SYMBOL_METADATA_CACHE_ENTRIES;
      for (const key of classifiedMarketSymbolCache.keys()) {
        if (excess <= 0) break;
        classifiedMarketSymbolCache.delete(key);
        excess -= 1;
      }
    }
    if (describedMarketSymbolCache.size > MAX_BACKGROUND_SYMBOL_METADATA_CACHE_ENTRIES) {
      let excess = describedMarketSymbolCache.size - MAX_BACKGROUND_SYMBOL_METADATA_CACHE_ENTRIES;
      for (const key of describedMarketSymbolCache.keys()) {
        if (excess <= 0) break;
        describedMarketSymbolCache.delete(key);
        excess -= 1;
      }
    }
  }
});

// Builds a short description line for a symbol, for example "Euro vs US Dollar", "Gold Spot",
// "Bitcoin / US Dollar" or "Cash index CFD". (A CFD is a contract that follows a price without
// owning the real thing.)
const describeMarketSymbol = (symbol: string): string => {
  const cached = describedMarketSymbolCache.get(symbol);
  if (cached !== undefined) return cached;

  // Clean the name and find its kind.
  const base = resolveSymbolAnalysisBase(symbol);
  const kind = classifyCleanSymbol(base);
  let resolved: string;

  // Forex: "<first currency> vs <second currency>".
  if (kind === 'forex') {
    const baseCode = base.slice(0, 3);
    const quoteCode = base.slice(3, 6);
    resolved = `${CURRENCY_NAMES[baseCode] ?? baseCode} vs ${CURRENCY_NAMES[quoteCode] ?? quoteCode}`;

    // Metal: "Gold vs US Dollar" when a currency follows the metal part, otherwise "Gold Spot".
  } else if (kind === 'metal') {
    const metalName = resolveMetalName(base) ?? 'Metal';
    const metalPrefix = base.startsWith('X') ? base.slice(0, 3) : Object.keys(METAL_ALIASES).find((alias) => base.startsWith(alias)) ?? '';
    const quoteCode = metalPrefix ? base.slice(metalPrefix.length) : '';
    resolved = quoteCode ? `${metalName} vs ${CURRENCY_NAMES[quoteCode] ?? quoteCode}` : `${metalName} Spot`;

    // Crypto: "Bitcoin / US Dollar", or "<name> Instrument" when it cannot be split.
  } else if (kind === 'crypto') {
    const quotedAsset = splitQuotedAsset(base);
    resolved = quotedAsset
      ? `${CRYPTO_NAMES[quotedAsset.asset] ?? quotedAsset.asset} / ${CURRENCY_NAMES[quotedAsset.quote] ?? quotedAsset.quote}`
      : `${fmt.symbol(symbol)} Instrument`;

    // Commodity: UK oil, US oil, natural gas, or a general commodity line.
  } else if (kind === 'commodity') {
    if (/(?:BRENT|UKOIL)/.test(base)) resolved = 'CFD based on spot on UK Oil';
    else if (/(?:WTI|USOIL)/.test(base)) resolved = 'CFD based on spot on US Oil';
    else if (/(?:NGAS|NATGAS|GAS)/.test(base)) resolved = 'CFD based on spot on Natural Gas';
    else resolved = 'Commodity CFD';

    // Stock index.
  } else if (kind === 'index') {
    resolved = 'Cash index CFD';

    // Unknown kind: "<name> Instrument".
  } else {
    resolved = `${fmt.symbol(symbol)} Instrument`;
  }

  // Keep memory small, then remember the result.
  if (describedMarketSymbolCache.size > 500) {
    describedMarketSymbolCache.clear();
  }

  describedMarketSymbolCache.set(symbol, resolved);

  return resolved;
};

// Where the Back button goes from each folder. null means there is no parent: Back closes the "Add
// symbol" screen.
const getAddSymbolParentFolder = (folder: AddSymbolFolderKey): AddSymbolFolderKey | null => {
  if (folder === 'root') return null;

  // Forex and Metals go back to Quotes; Quotes itself is the top for Back.
  if (folder === 'forex' || folder === 'metals') return 'quotes';
  if (folder === 'quotes') return null;

  // Every category folder goes back to Quotes.
  return 'quotes';
};

// The colors of the "Add symbol" screen: background, search box, rows, chips and buttons.
type AddSymbolPalette = {
  screenBg: string;
  headerBorder: string;
  searchBg: string;
  searchBorder: string;
  searchFocusBorder: string;
  searchIconActive: string;
  searchClearBg: string;
  rowBg: string;
  rowBorder: string;
  rowPressed: string;
  iconBg: string;
  chipBg: string;
  chipBorder: string;
  chipText: string;
  mutedText: string;
  actionBg: string;
  actionText: string;
  actionAddedBg: string;
};

// Picks the "Add symbol" colors for the current theme.
function getAddSymbolPalette(T: ThemeColors, isDark: boolean): AddSymbolPalette {
  if (isDark) {
    return {
      // Dark theme mirrors the Settings screen palette, scoped to Quotes only.
      screenBg: QUOTES_DARK_BACKGROUND,
      headerBorder: QUOTES_DARK_BORDER_SUBTLE,
      searchBg: QUOTES_DARK_SURFACE,
      searchBorder: QUOTES_DARK_INTERACTIVE_BORDER,
      searchFocusBorder: 'rgba(96,165,250,0.68)',
      searchIconActive: '#8AB4F8',
      searchClearBg: 'rgba(255,255,255,0.10)',
      rowBg: QUOTES_DARK_SURFACE,
      rowBorder: QUOTES_DARK_BORDER,
      rowPressed: QUOTES_DARK_SURFACE_RAISED,
      iconBg: QUOTES_DARK_SURFACE_RAISED,
      chipBg: 'rgba(30,41,59,0.86)',
      chipBorder: 'rgba(148,163,184,0.24)',
      chipText: '#8AB4F8',
      mutedText: QUOTES_DARK_MUTED_TEXT,
      actionBg: 'rgba(30,41,59,0.86)',
      actionText: '#8AB4F8',
      actionAddedBg: T.upGlow,
    };
  }

  // Light theme colors.
  return {
    screenBg: '#F2F4F8',
    headerBorder: '#E3E8F0',
    searchBg: '#FFFFFF',
    searchBorder: '#D8E0EC',
    searchFocusBorder: '#2563EB',
    searchIconActive: '#2563EB',
    searchClearBg: '#EEF2F7',
    rowBg: '#FFFFFF',
    rowBorder: '#E3E8F0',
    rowPressed: '#F1F5F9',
    iconBg: '#F3F6FB',
    chipBg: '#EAF1FB',
    chipBorder: '#C8D6E8',
    chipText: '#1D4ED8',
    mutedText: T.textMuted,
    actionBg: '#EAF1FB',
    actionText: '#1D4ED8',
    actionAddedBg: T.upGlow,
  };
}

// The small colored tag next to each symbol (FX, METAL, CRYPTO, CFD, INDEX, SYMBOL):
// its text, its text color and its background in dark and light mode.
const SYMBOL_KIND_META: Record<SymbolKind, { label: string; accent: string; tintDark: string; tintLight: string }> = {
  forex: { label: 'FX', accent: '#2563EB', tintDark: 'rgba(37,99,235,0.16)', tintLight: '#EEF4FF' },
  metal: { label: 'METAL', accent: '#D97706', tintDark: 'rgba(217,119,6,0.18)', tintLight: '#FFF7ED' },
  crypto: { label: 'CRYPTO', accent: '#7C3AED', tintDark: 'rgba(124,58,237,0.18)', tintLight: '#F5F3FF' },
  commodity: { label: 'CFD', accent: '#059669', tintDark: 'rgba(5,150,105,0.18)', tintLight: '#ECFDF5' },
  index: { label: 'INDEX', accent: '#0F766E', tintDark: 'rgba(15,118,110,0.18)', tintLight: '#F0FDFA' },
  other: { label: 'SYMBOL', accent: '#64748B', tintDark: 'rgba(148,163,184,0.14)', tintLight: '#F8FAFC' },
};

const addSymbolListKeyExtractor = (item: AddSymbolListItem) =>
  (typeof item === 'string' ? item : item.key);

const AddSymbolFolderRowItem = React.memo(function AddSymbolFolderRowItem({
  item,
  isDark,
  T,
  addPalette,
  onSelectFolder,
}: {
  item: AddSymbolFolderRow;
  isDark: boolean;
  T: ThemeColors;
  addPalette: AddSymbolPalette;
  onSelectFolder: (folderKey: AddSymbolFolderKey) => void;
}) {
  const { t } = useTranslation();
  const added = item.addedCount;
  const disabled = item.symbols.length === 0;
  const handlePress = useCallback(() => {
    if (disabled) return;
    onSelectFolder(item.key);
  }, [disabled, item.key, onSelectFolder]);

  return (
    <Pressable
      onPress={handlePress}
      activateOnPressIn={Platform.OS !== 'ios'}
      latencyLabel={`quotes.addSymbol.folder.${item.key}`}
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
      disabled={disabled}
      style={({ pressed }) => [
        addSymbolStyles.folderRow,
        {
          backgroundColor: addPalette.rowBg,
          borderColor: addPalette.rowBorder,
          opacity: disabled ? 0.52 : 1,
        },
        pressed && !disabled && { backgroundColor: addPalette.rowPressed },
      ]}
    >
      <View style={addSymbolStyles.folderLeft}>
        <AddSymbolFolderLogo folderKey={item.key} isDark={isDark} />
        <View style={addSymbolStyles.folderTextCol}>
          <Text style={[addSymbolStyles.folderTitle, { color: T.text }]}>{t(item.label)}</Text>
          <Text style={[addSymbolStyles.folderMeta, { color: addPalette.mutedText }]}>
            {item.symbols.length} {t('symbols')}
          </Text>
        </View>
      </View>

      <View style={addSymbolStyles.folderRight}>
        <View
          style={[
            addSymbolStyles.folderCountPill,
            { backgroundColor: addPalette.chipBg, borderColor: addPalette.chipBorder },
          ]}
        >
          <Text style={[addSymbolStyles.folderCount, { color: addPalette.chipText }]}>
            {added}/{item.symbols.length}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={addPalette.mutedText} />
      </View>
    </Pressable>
  );
});

const AddSymbolRow = React.memo(function AddSymbolRow({
  item,
  alreadyAdded,
  isDark,
  T,
  addPalette,
  onAdd,
}: {
  item: string;
  alreadyAdded: boolean;
  isDark: boolean;
  T: ThemeColors;
  addPalette: AddSymbolPalette;
  onAdd: (symbol: string) => void;
}) {
  const kind = classifyMarketSymbol(item);
  const kindMeta = SYMBOL_KIND_META[kind];
  const handlePress = useCallback(() => {
    if (!alreadyAdded) onAdd(item);
  }, [alreadyAdded, item, onAdd]);

  return (
    <Pressable
      onPress={handlePress}
      activateOnPressIn={Platform.OS !== 'ios'}
      latencyLabel={`quotes.addSymbol.asset.${item}`}
      unstable_pressDelay={Platform.OS === 'ios' ? 95 : 0}
      disabled={alreadyAdded}
      style={({ pressed }) => [
        addSymbolStyles.symbolRow,
        {
          backgroundColor: addPalette.rowBg,
          borderColor: addPalette.rowBorder,
          opacity: alreadyAdded ? 0.72 : 1,
        },
        pressed && !alreadyAdded && { backgroundColor: addPalette.rowPressed },
      ]}
    >
      <View style={addSymbolStyles.symbolTextCol}>
        <View style={addSymbolStyles.symbolNameRow}>
          <Text style={[addSymbolStyles.symbolName, { color: T.text }]}>{fmt.symbol(item)}</Text>
          <View
            style={[
              addSymbolStyles.symbolKindPill,
              {
                backgroundColor: isDark ? kindMeta.tintDark : kindMeta.tintLight,
                borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)',
              },
            ]}
          >
            <Text style={[addSymbolStyles.symbolKindText, { color: kindMeta.accent }]}>
              {kindMeta.label}
            </Text>
          </View>
        </View>
        <Text style={[addSymbolStyles.symbolDescription, { color: T.textMuted }]} numberOfLines={1}>
          {describeMarketSymbol(item)}
        </Text>
      </View>

      <View
        style={[
          addSymbolStyles.symbolActionButton,
          {
            backgroundColor: alreadyAdded ? addPalette.actionAddedBg : addPalette.actionBg,
            borderColor: alreadyAdded ? T.trading.profit : addPalette.chipBorder,
          },
        ]}
      >
        <Ionicons
          name={alreadyAdded ? 'checkmark' : 'add'}
          size={20}
          color={alreadyAdded ? T.trading.profit : addPalette.actionText}
        />
      </View>
    </Pressable>
  );
});

// The full-screen "Add symbol" screen, opened with the + button in the Quotes top bar. The user
// browses folders like in MT5 (Quotes > Forex Market, Metals MTT, Indices, ...) or searches by
// name or description, and taps the + on a symbol to add it to the watchlist. The top shows a Back
// button, the title, the current folder and an "added / total" counter, then a search box and a
// row of path chips. It can be shown in two ways:
// - hosted: inside the always-mounted full-screen layer (QuotesAddSymbolHost below). This is how
//   the app uses it. "prewarmed" means it is already drawn while hidden, so it opens at once.
// - not hosted: in its own native Modal window, with a short slide-up animation.
/**
 * Modern modal for searching and adding new symbols to the user's active watchlist.
 */
const AddSymbolModal = React.memo(function AddSymbolModal({
  visible,
  onClose,
  onAdd,
  lastAddFeedback,
  T,
  isDark,
  existingSymbols,
  hosted = false,
  prewarmed = false,

  // Props: open or closed, close and add actions, theme, the symbols already in the watchlist, and
  // the hosted / prewarmed flags. The card background prop is accepted but not used.
}: {
  visible: boolean;
  onClose: () => void;
  onAdd: (symbol: string) => void;
  lastAddFeedback?: AddSymbolFeedback | null;
  T: ThemeColors;
  isDark: boolean;
  existingSymbols: string[];
  cardBackground?: AnimatedColorValue;
  hosted?: boolean;
  prewarmed?: boolean;
}) {
  const { t } = useTranslation();

  // Space taken by the phone's notch and home bar, so content is not hidden under them.
  const insets = useSafeAreaInsets();

  // The search text, focus state, input ref, and the open folder (it starts in "Quotes").
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const searchInputRef = useRef<TextInput>(null);
  const [folder, setFolder] = useState<AddSymbolFolderKey>('quotes');

  // The broker's symbol list, loaded only while the screen is open.
  const { data: apiSymbols, isLoading } = useMarketSymbols(visible);
  const addPalette = useMemo(() => getAddSymbolPalette(T, isDark), [T, isDark]);

  // Animation values for the slide-up and fade-in of the whole screen (Modal mode only; the hosted
  // copy starts in its final place).
  const sheetTranslateY = useRef(new Animated.Value(hosted ? 0 : 28)).current;
  const sheetOpacity = useRef(new Animated.Value(hosted ? 1 : 0)).current;

  // Animation values for the small sideways slide when the folder changes.
  const folderTranslateX = useRef(new Animated.Value(0)).current;
  const folderOpacity = useRef(new Animated.Value(1)).current;

  // The previous folder, used to pick the slide direction.
  const prevFolderRef = useRef<AddSymbolFolderKey>('quotes');

  // Reset and opening animation.
  useEffect(() => {
    // Hosted: when the screen is closed, go back to the Quotes folder and clear the search, so it
    // opens fresh next time. There is no open animation; the host layer shows it at once.
    if (hosted) {
      if (!visible) {
        if (folder !== 'quotes') setFolder('quotes');
        if (query !== '') setQuery('');
        setSearchFocused(false);
        prevFolderRef.current = 'quotes';
      }

      sheetTranslateY.setValue(0);
      sheetOpacity.setValue(1);

      return;
    }

    // Modal mode, closed: put the screen back at its starting place, invisible.
    if (!visible) {
      sheetTranslateY.setValue(28);
      sheetOpacity.setValue(0);
      prevFolderRef.current = 'quotes';

      return;
    }

    // Modal mode, opening: start at the Quotes folder with an empty search, then slide up 28 px
    // and fade in at the same time.
    setFolder('quotes');
    setQuery('');
    sheetTranslateY.setValue(28);
    sheetOpacity.setValue(0.01);
    const anim = Animated.parallel([
      Animated.timing(sheetTranslateY, {
        toValue: 0,
        duration: 195,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(sheetOpacity, {
        toValue: 1,
        duration: 150,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]);

    // Start the animation; the cleanup stops it.
    anim.start();

    return () => anim.stop();
  }, [folder, hosted, query, sheetOpacity, sheetTranslateY, visible]);

  // A small sideways slide when the user opens or leaves a folder.
  useEffect(() => {
    // Hosted: no slide, just remember the folder.
    if (hosted) {
      prevFolderRef.current = folder;
      folderTranslateX.setValue(0);
      folderOpacity.setValue(1);

      return;
    }

    // Closed, or the folder did not change: nothing to do.
    if (!visible || prevFolderRef.current === folder) return;

    // Going back up: the content comes in from the left. Going deeper: from the right.
    const isGoingBack = folder === 'quotes' || folder === 'root';
    prevFolderRef.current = folder;

    // Start a little to the side and partly faded, then move in and fade to full.
    folderTranslateX.setValue(isGoingBack ? -16 : 16);
    folderOpacity.setValue(0.68);
    const anim = Animated.parallel([
      Animated.timing(folderTranslateX, {
        toValue: 0,
        duration: 165,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(folderOpacity, {
        toValue: 1,
        duration: 140,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]);

    anim.start();

    return () => anim.stop();
  }, [folder, folderOpacity, folderTranslateX, hosted, visible]);

  // Every symbol that can be added: the broker's list. If the broker sent nothing, or only the
  // watchlist itself, the user's symbols and a built-in starter list are added too.
  const allSymbols = useMemo(
    () => buildAddSymbolCatalog(apiSymbols, existingSymbols),
    [apiSymbols, existingSymbols],
  );

  // Verbatim keys of the watchlist symbols for a quick "already added?" check.
  // The key keeps hyphens and dots, so distinct broker variants such as
  // NATGAS-F vs NATGAS and SILVER-PERP vs SILVER never collide, matching the
  // store's verbatim identity in addQuoteSymbol.
  const existingSymbolKeys = useMemo(
    () => buildVerbatimWatchlistKeySet(existingSymbols ?? []),
    [existingSymbols],
  );

  // True when this exact broker symbol is already in the watchlist.
  const isSymbolAdded = useCallback(
    (symbol: string) => isSymbolInVerbatimWatchlist(symbol, existingSymbolKeys),
    [existingSymbolKeys],
  );

  // Sorts every symbol into exactly one category folder.
  const groupedSymbols = useMemo(() => {
    const groups: Record<AddSymbolLeafCategory, string[]> = {
      commodities: [],
      cryptocurrenciesMtt: [],
      forexMarket: [],
      indices: [],
      metalsMtt: [],
      other: [],
    };

    // The picker mirrors MT5 folders from broker symbols, with a typed local
    // catalog only when the broker catalog is unavailable in dev/offline mode.
    // Every symbol lands in exactly one bucket — unrecognised ones go to
    // 'other' so no broker symbol can silently disappear from the tree.
    allSymbols.forEach((symbol) => {
      const kind = classifyMarketSymbol(symbol);
      if (kind === 'forex') groups.forexMarket.push(symbol);
      else if (kind === 'metal') groups.metalsMtt.push(symbol);
      else if (kind === 'crypto') groups.cryptocurrenciesMtt.push(symbol);
      else if (kind === 'commodity') groups.commodities.push(symbol);
      else if (kind === 'index') groups.indices.push(symbol);
      else groups.other.push(symbol);
    });

    return groups;
  }, [allSymbols]);

  // All symbols under "Quotes" (every category together, without repeats).
  const quoteBranchSymbols = useMemo(
    () => Array.from(new Set(QUOTES_CATEGORY_DEFS.flatMap((entry) => groupedSymbols[entry.key]))),
    [groupedSymbols],
  );

  // The symbols inside the folder that is open now (deduplicated so FlatList's
  // `addSymbolListKeyExtractor` never emits colliding keys on Android Fabric).
  const currentScopeSymbols = useMemo(() => {
    const raw =
      folder === 'root'
        ? allSymbols
        : folder === 'forex'
          ? groupedSymbols.forexMarket
          : folder === 'metals'
            ? groupedSymbols.metalsMtt
            : folder === 'quotes'
              ? quoteBranchSymbols
              : groupedSymbols[folder];
    const seen = new Set<string>();
    const unique: string[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const sym = raw[i];
      if (!sym || seen.has(sym)) continue;
      seen.add(sym);
      unique.push(sym);
    }
    return unique;
  }, [allSymbols, folder, groupedSymbols, quoteBranchSymbols]);

  // Precompute lowercase search haystacks once per folder/catalog change so typing
  // never re-runs `fmt.symbol` + `describeMarketSymbol` across all broker symbols per keystroke.
  const currentScopeSearchIndex = useMemo(
    () =>
      currentScopeSymbols.map((symbol) => ({
        symbol,
        haystack: `${fmt.symbol(symbol).toLowerCase()}\u0000${describeMarketSymbol(symbol).toLowerCase()}`,
      })),
    [currentScopeSymbols],
  );

  // The folder's symbols that match the search text, by name or by description.
  const visibleSymbols = useMemo(() => {
    // No search text: show the whole folder.
    const q = query.trim().toLowerCase();
    if (!q) return currentScopeSymbols;

    const matched: string[] = [];
    for (let i = 0; i < currentScopeSearchIndex.length; i += 1) {
      const entry = currentScopeSearchIndex[i];
      if (entry.haystack.includes(q)) {
        matched.push(entry.symbol);
      }
    }
    return matched;
  }, [currentScopeSearchIndex, currentScopeSymbols, query]);

  // Counts how many of the given symbols are already in the watchlist.
  const countAdded = useCallback(
    (symbols: string[]) => symbols.reduce((count, symbol) => count + (isSymbolAdded(symbol) ? 1 : 0), 0),
    [isSymbolAdded],
  );

  // The folder rows to show in the open folder.
  const folderRows = useMemo<AddSymbolFolderRow[]>(() => {
    // While searching, show matching symbols only, no folders.
    if (query.trim()) return [];

    // Top level: three folders, Forex, Metals and Quotes.
    if (folder === 'root') {
      return [
        { key: 'forex', label: 'Forex', symbols: groupedSymbols.forexMarket, addedCount: countAdded(groupedSymbols.forexMarket) },
        { key: 'metals', label: 'Metals', symbols: groupedSymbols.metalsMtt, addedCount: countAdded(groupedSymbols.metalsMtt) },
        { key: 'quotes', label: 'Quotes', symbols: quoteBranchSymbols, addedCount: countAdded(quoteBranchSymbols) },
      ];
    }

    // Inside Quotes: one row per category folder.
    if (folder === 'quotes') {
      // 'Other' is a safety net for unclassified broker symbols; keep the
      // stock 5-folder layout while it is empty.
      return QUOTES_CATEGORY_DEFS.filter(
        (entry) => entry.key !== 'other' || groupedSymbols.other.length > 0,
      ).map((entry) => {
        const symbols = groupedSymbols[entry.key];

        return {
          key: entry.key,
          label: entry.label,
          symbols,
          addedCount: countAdded(symbols),
        };
      });
    }

    // Category folders hold symbols, not more folders.
    return [];
  }, [countAdded, folder, groupedSymbols, query, quoteBranchSymbols]);

  // Show symbol rows when searching or inside a category folder; otherwise show folder rows.
  const shouldShowSymbols = query.trim().length > 0 || (folder !== 'root' && folder !== 'quotes');
  const listData = useMemo<AddSymbolListItem[]>(
    () => (shouldShowSymbols ? visibleSymbols : folderRows),
    [folderRows, shouldShowSymbols, visibleSymbols],
  );

  // Header details: the Back target, the folder title and the added count.
  const parentFolder = getAddSymbolParentFolder(folder);
  const activeFolderLabel = folder === 'root' ? t('All symbols') : t(ADD_SYMBOL_FOLDER_LABELS[folder]);
  const activeScopeAdded = useMemo(
    () => countAdded(currentScopeSymbols),
    [countAdded, currentScopeSymbols],
  );

  // Pause background live quote commits on iOS while scrolling the Add Symbol catalog.
  const {
    onScrollBeginDrag: handleAddSymbolScrollBeginDrag,
    onScrollEndDrag: handleAddSymbolScrollEndDrag,
    onMomentumScrollBegin: handleAddSymbolMomentumScrollBegin,
    onMomentumScrollEnd: handleAddSymbolMomentumScrollEnd,
  } = useIosScrollPauseHandlers();

  const handleSelectAddSymbolFolder = useCallback((nextFolder: AddSymbolFolderKey) => {
    setFolder(nextFolder);
    setQuery('');
  }, []);

  const renderAddSymbolItem = useCallback(
    ({ item }: { item: AddSymbolListItem }) => {
      if (typeof item !== 'string') {
        return (
          <AddSymbolFolderRowItem
            item={item}
            isDark={isDark}
            T={T}
            addPalette={addPalette}
            onSelectFolder={handleSelectAddSymbolFolder}
          />
        );
      }

      return (
        <AddSymbolRow
          item={item}
          alreadyAdded={isSymbolAdded(item)}
          isDark={isDark}
          T={T}
          addPalette={addPalette}
          onAdd={onAdd}
        />
      );
    },
    [T, addPalette, handleSelectAddSymbolFolder, isDark, isSymbolAdded, onAdd],
  );

  const addSymbolListEmptyComponent = useMemo(
    () => (
      <View
        style={[
          addSymbolStyles.emptyCard,
          { backgroundColor: addPalette.rowBg, borderColor: addPalette.rowBorder },
        ]}
      >
        <Ionicons name="search-outline" size={28} color={addPalette.mutedText} />
        <Text style={[addSymbolStyles.emptyText, { color: T.textMuted }]}>
          {isLoading && allSymbols.length === 0 ? t('Fetching markets...') : t('No matching assets available.')}
        </Text>
      </View>
    ),
    [T.textMuted, addPalette.mutedText, addPalette.rowBg, addPalette.rowBorder, allSymbols.length, isLoading, t],
  );

  // Back button: hide the keyboard, then go up one folder (clearing the search), or close the
  // screen when already at the top.
  const handleHeaderBack = useCallback(() => {
    Keyboard.dismiss();
    if (parentFolder) {
      setFolder(parentFolder);
      setQuery('');
      return;
    }

    onClose();
  }, [onClose, parentFolder]);

  // While the hosted screen is open, the Android back button works like the Back button above.
  // Returning true tells Android the press was handled.
  useEffect(() => {
    if (!hosted || !visible) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleHeaderBack();
      return true;
    });

    return () => subscription.remove();
  }, [handleHeaderBack, hosted, visible]);

  // Closed and not kept ready in advance: draw nothing.
  if (!visible && (!hosted || !prewarmed)) return null;

  // The screen content.
  const content = (
    // Full-screen container with safe-area padding. In Modal mode it slides and fades in.
    <Animated.View
      needsOffscreenAlphaCompositing={false}
      style={[
        addSymbolStyles.root,
        {
          paddingTop: Math.max(insets.top, 0),
          paddingBottom: Math.max(insets.bottom, 12),
          paddingLeft: insets.left,
          paddingRight: insets.right,
          backgroundColor: addPalette.screenBg,
          opacity: hosted ? 1 : sheetOpacity,
          transform: hosted ? undefined : [{ translateY: sheetTranslateY }],
        },
      ]}
    >
      {/* Header row. */}
      <View style={[addSymbolStyles.header, { borderBottomColor: addPalette.headerBorder }]}>
        {/* Back arrow button. It reacts as soon as the finger touches it. */}
        <FastPressable
          onPress={handleHeaderBack}
          activateOnPressIn
          latencyLabel="quotes.addSymbol.back"
          activateOnTouchStart
          unstable_pressDelay={0}
          hitSlop={12}
          style={({ pressed }) => [
            addSymbolStyles.backButton,
            { backgroundColor: addPalette.iconBg, borderColor: addPalette.rowBorder },
            pressed && { backgroundColor: addPalette.rowPressed },
          ]}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>

        {/* Title "Add symbol" with the open folder's name under it. */}
        <View style={addSymbolStyles.titleBlock}>
          <Text style={[addSymbolStyles.title, { color: T.text }]}>{t('Add symbol')}</Text>
          <Text style={[addSymbolStyles.subtitle, { color: addPalette.mutedText }]} numberOfLines={1}>
            {activeFolderLabel}
          </Text>
        </View>

        {/* Counter pill: how many symbols of this folder are already added, out of all of them. */}
        <View
          style={[
            addSymbolStyles.headerCountPill,
            { backgroundColor: addPalette.chipBg, borderColor: addPalette.chipBorder },
          ]}
        >
          <Text style={[addSymbolStyles.headerCountText, { color: addPalette.chipText }]}>
            {activeScopeAdded}/{currentScopeSymbols.length}
          </Text>
        </View>
      </View>

      {/* Refined institutional search bar: brand-blue focus ring, result count pill, and tactile clear button. */}
      <Pressable
        onPress={() => searchInputRef.current?.focus()}
        latencyLabel="quotes.addSymbol.search.focus"
        unstable_pressDelay={0}
        style={[
          addSymbolStyles.searchRow,
          {
            backgroundColor: addPalette.searchBg,
            borderColor: searchFocused ? addPalette.searchFocusBorder : addPalette.searchBorder,
          },
          !isDark && addSymbolStyles.searchRowLightShadow,
          searchFocused && addSymbolStyles.searchRowFocused,
        ]}
      >
        <Ionicons
          name="search"
          size={18}
          color={searchFocused || query.length > 0 ? addPalette.searchIconActive : addPalette.mutedText}
        />

        {/* Search field. On Android, avoid mounting a dormant ReactEditText inside a hidden
            prewarmed host layer (`opacity: 0`) so HWUI never tries to allocate an offscreen layer
            for ReactEditText when GPU context is absent (`RTX5-MOBILE-2M`). */}
        {Platform.OS === 'android' && !visible ? (
          <Text
            numberOfLines={1}
            style={[
              addSymbolStyles.searchInput,
              {
                color: isDark ? QUOTES_DARK_PLACEHOLDER_TEXT : '#B8B8B8',
                textAlignVertical: 'center',
              },
            ]}
          >
            {isLoading && allSymbols.length === 0 ? t('Loading assets...') : t('Find symbols')}
          </Text>
        ) : (
          <TextInput
            ref={searchInputRef}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            placeholder={isLoading && allSymbols.length === 0 ? t('Loading assets...') : t('Find symbols')}
            placeholderTextColor={isDark ? QUOTES_DARK_PLACEHOLDER_TEXT : '#B8B8B8'}
            selectionColor={isDark ? '#60A5FA' : '#2563EB'}
            style={[addSymbolStyles.searchInput, { color: T.text }, { outlineStyle: 'none' } as any]}
            autoCapitalize="characters"
            autoCorrect={false}
            returnKeyType="search"
            keyboardAppearance={isDark ? 'dark' : 'light'}
            underlineColorAndroid="transparent"
            maxFontSizeMultiplier={1.4}
          />
        )}

        {/* Compact live match counter while actively filtering symbols. */}
        {query.trim().length > 0 ? (
          <View
            style={[
              addSymbolStyles.searchResultBadge,
              { backgroundColor: addPalette.chipBg, borderColor: addPalette.chipBorder },
            ]}
          >
            <Text style={[addSymbolStyles.searchResultBadgeText, { color: addPalette.chipText }]}>
              {visibleSymbols.length}
            </Text>
          </View>
        ) : null}

        {/* Tactile circular Clear (x) button (shown only while text is entered). */}
        {query.length > 0 ? (
          <Pressable
            onPress={() => {
              setQuery('');
              searchInputRef.current?.focus();
            }}
            hitSlop={8}
            activateOnPressIn
            latencyLabel="quotes.addSymbol.search.clear"
            unstable_pressDelay={0}
            accessibilityRole="button"
            accessibilityLabel={t('Clear')}
            style={[addSymbolStyles.searchClearButton, { backgroundColor: addPalette.searchClearBg }]}
          >
            <Ionicons name="close" size={14} color={isDark ? '#CBD5E1' : '#475569'} />
          </Pressable>
        ) : null}
      </Pressable>

      {/* Brief confirmation after a tap, so a successful add (or a failed server sync) is never silent. */}
      {lastAddFeedback ? (
        <View
          accessibilityLiveRegion="polite"
          style={[
            addSymbolStyles.addFeedbackBanner,
            {
              backgroundColor: addPalette.rowBg,
              borderColor: lastAddFeedback.status === 'added' ? T.trading.profit : '#DC2626',
            },
          ]}
        >
          <Ionicons
            name={lastAddFeedback.status === 'added' ? 'checkmark-circle' : 'alert-circle'}
            size={16}
            color={lastAddFeedback.status === 'added' ? T.trading.profit : '#DC2626'}
          />
          <Text style={[addSymbolStyles.addFeedbackText, { color: T.text }]}>
            {lastAddFeedback.status === 'added'
              ? `${fmt.symbol(lastAddFeedback.symbol)} ${t('added to watchlist')}`
              : `${fmt.symbol(lastAddFeedback.symbol)} ${t('added locally - server sync failed')}`}
          </Text>
        </View>
      ) : null}

      {/* Holds the list and gives it the sideways slide when the folder changes. */}
      <Animated.View
        needsOffscreenAlphaCompositing={false}
        style={{
          flex: 1,
          opacity: hosted ? 1 : folderOpacity,
          transform: hosted ? undefined : [{ translateX: folderTranslateX }],
        }}
      >
        {/* The list of folder rows or symbol rows. */}
        <FlatList
          data={listData}
          keyExtractor={addSymbolListKeyExtractor}

          // Rows can be tapped while the keyboard is open. On iOS a scroll can cancel a touch on a
          // row.
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          showsVerticalScrollIndicator={false}
          onScrollBeginDrag={handleAddSymbolScrollBeginDrag}
          onScrollEndDrag={handleAddSymbolScrollEndDrag}
          onMomentumScrollBegin={handleAddSymbolMomentumScrollBegin}
          onMomentumScrollEnd={handleAddSymbolMomentumScrollEnd}

          // Draw 14 rows at a time while open, but only 3 while hidden and prewarmed, to save work.
          // Android Fabric: never detach off-screen subviews here. The clipping
          // state in ReactViewGroup.updateClippingToRect desyncs when children
          // mount/mutate dynamically and crashes SurfaceMountingManager.addViewAt;
          // windowSize already bounds how many rows stay mounted.
          initialNumToRender={visible ? 14 : 3}
          maxToRenderPerBatch={visible ? 14 : 3}
          windowSize={visible ? 5 : 2}
          removeClippedSubviews={false}
          contentContainerStyle={[
            addSymbolStyles.listContent,
            { paddingBottom: Math.max(insets.bottom + 28, 40) },
          ]}
          renderItem={renderAddSymbolItem}
          ListEmptyComponent={addSymbolListEmptyComponent}
        />
      </Animated.View>
    </Animated.View>
  );

  // Hosted: the host layer already covers the screen, so return the content as it is.
  if (hosted) {
    return content;
  }

  // On the web: a layer on top of the page.
  if (Platform.OS === 'web') {
    return <View style={[StyleSheet.absoluteFill, { zIndex: 1000 }]}>{content}</View>;
  }

  // Never keep a dormant native Modal mounted while closed.
  if (!visible) {
    return null;
  }

  // On phones without a host: a native Modal window with no system animation. The Android back
  // button acts like the Back button. Wrap content in KeyboardAvoidingView on both iOS and
  // Android since native Modal dialog windows live outside AndroidKeyboardInsetHost.
  return (
    <Modal
      visible={visible}
      animationType="none"
      {...OVERLAY_MODAL_PROPS}
      onRequestClose={handleHeaderBack}
    >
      <KeyboardAvoidingView
        style={addSymbolStyles.root}
        behavior="padding"
        enabled
      >
        {content}
      </KeyboardAvoidingView>
    </Modal>
  );
});

// Styles for the "Add symbol" host layer. StyleSheet.create builds style objects once, outside
// drawing, for speed. hostRoot covers the whole app above other content; layer is the part that
// shows or hides; layerHidden makes it invisible and puts it at the back; layerVisible brings it
// to the front.
const quotesAddSymbolHostStyles = StyleSheet.create({
  hostRoot: {
    ...StyleSheet.absoluteFillObject,
    elevation: 44,
    zIndex: 44,
  },

  layer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },

  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  layerVisible: {
    elevation: 45,
    opacity: 1,
    zIndex: 45,
  },
});

// Symbols the user explicitly added during this app session, kept verbatim.
// Reconciliation and crypto-only fallback read this list so a fresh add can
// never be wiped by a catalog repair or silently hidden off-screen. Cleared
// when the broker/account session changes (see QuotesScreenInner).
const sessionAddedWatchlistSymbols: string[] = [];
const sessionAddedWatchlistKeys = new Set<string>();
let lastAddedWatchlistSymbol: string | null = null;
let lastAddedWatchlistSeq = 0;

const recordSessionAddedWatchlistSymbol = (symbol: string): void => {
  const key = normalizeQuoteSymbolKey(symbol);
  if (key && !sessionAddedWatchlistKeys.has(key)) {
    sessionAddedWatchlistKeys.add(key);
    sessionAddedWatchlistSymbols.push(symbol);
  }
  lastAddedWatchlistSymbol = symbol;
  lastAddedWatchlistSeq += 1;
};

const clearSessionAddedWatchlistSymbols = (): void => {
  sessionAddedWatchlistSymbols.length = 0;
  sessionAddedWatchlistKeys.clear();
  lastAddedWatchlistSymbol = null;
  lastAddedWatchlistSeq += 1;
};

const getSessionAddedWatchlistSymbols = (): string[] => [...sessionAddedWatchlistSymbols];

// Brief confirmation shown by the Add Symbol screen after a tap, including
// the case where the server sync failed.
type AddSymbolFeedback = Readonly<{
  symbol: string;
  status: 'added' | 'error';
}>;

// Active-or-prewarmed body for QuotesAddSymbolHost so watchlist/mutation/theme hooks
// never stay subscribed while closed on memory-conserving devices.
const QuotesAddSymbolHostActiveBody = React.memo(function QuotesAddSymbolHostActiveBody({
  visible,
  prewarmed,
}: {
  visible: boolean;
  prewarmed: boolean;
}) {
  const hostThemeMode = useActiveOrDeferredThemeMode(visible, 440);
  const isDark = hostThemeMode === 'dark';
  const T = isDark ? GDark : GLight;

  const quoteSymbols = useUserPreferences((st) => st.quoteSymbols);
  const addQuoteSymbol = useUserPreferences((st) => st.addQuoteSymbol);
  const isLoggedIn = useUserPreferences((st) => st.isLoggedIn);
  const { mutateAsync: serverAddAsync } = useAddToWatchlistMutation();

  const [addFeedback, setAddFeedback] = useState<AddSymbolFeedback | null>(null);
  const addFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (addFeedbackTimerRef.current !== null) {
      clearTimeout(addFeedbackTimerRef.current);
    }
  }, []);

  const handleClose = useCallback(() => {
    Keyboard.dismiss();
    hideQuotesAddSymbolHost();
  }, []);

  const handleAddSymbol = useCallback((symbol: string) => {
    // Remember the explicit add first so reconciliation and crypto-only
    // fallback can never wipe or hide it while the server refetch is flying.
    recordSessionAddedWatchlistSymbol(symbol);
    addQuoteSymbol(symbol);
    setAddFeedback({ symbol, status: 'added' });
    if (addFeedbackTimerRef.current !== null) {
      clearTimeout(addFeedbackTimerRef.current);
    }
    addFeedbackTimerRef.current = setTimeout(() => {
      addFeedbackTimerRef.current = null;
      setAddFeedback(null);
    }, 4000);

    if (isLoggedIn) {
      serverAddAsync(symbol).catch(() => {
        setAddFeedback({ symbol, status: 'error' });
      });
    }
  }, [addQuoteSymbol, isLoggedIn, serverAddAsync]);

  return (
    <AddSymbolModal
      hosted
      prewarmed={prewarmed}
      visible={visible}
      onClose={handleClose}
      onAdd={handleAddSymbol}
      lastAddFeedback={addFeedback}
      T={T}
      isDark={isDark}
      existingSymbols={quoteSymbols}
    />
  );
});

/**
 * An always-mounted full-screen layer that holds the "Add symbol" screen. It is placed once in the
 * app's root layout. Showing it only flips the layer to visible, so the screen opens in the same
 * moment as the tap, without creating a new native window and without redrawing the busy Quotes
 * list.
 */
export const QuotesAddSymbolHost = React.memo(function QuotesAddSymbolHost() {
  // A handle to the layer view, so its visibility can be changed directly.
  const layerRef = useRef<View | null>(null);

  // Reads "is the layer open?" from the add-symbol controller and redraws when it changes.
  // useSyncExternalStore = connects a component to a store that lives outside React.
  const snapshot = useSyncExternalStore(
    quotesAddSymbolHostController.subscribe,
    quotesAddSymbolHostController.getSnapshot,
    quotesAddSymbolHostController.getSnapshot,
  );

  // Becomes true once the hidden screen has been drawn in advance on confirmed high-RAM devices.
  const [prewarmed, setPrewarmed] = useState(false);
  const active = snapshot.visible;
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const confirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );

  // Draw the hidden screen once during idle on devices with confirmed RAM headroom; skip prewarming
  // when conserving device memory or before RAM is confirmed so low-RAM hardware mounts strictly on demand.
  useEffect(() => {
    if (prewarmed || shouldConserveDeviceMemory()) return undefined;
    if (conserveMemory || !confirmedHighRam || !hasConfirmedHighRamDevice()) return undefined;

    return scheduleIdleWork(() => {
      if (shouldConserveDeviceMemory() || !hasConfirmedHighRamDevice()) return;
      setPrewarmed(true);
    }, { delayMs: 320 });
  }, [confirmedHighRam, conserveMemory, prewarmed]);

  // If memory conservation activates later (e.g. OS memoryWarning or async <= 4 GB probe) while hidden,
  // immediately unmount the hidden prewarmed AddSymbolModal tree.
  useEffect(() => {
    if (conserveMemory && prewarmed && !active) {
      setPrewarmed(false);
    }
  }, [active, conserveMemory, prewarmed]);

  // Release the hidden prewarmed AddSymbolModal React tree under OS memory pressure or backgrounding.
  useEffect(() => registerMemoryPressureListener((reason) => {
    if (
      (reason === 'memoryWarning' || reason === 'background') &&
      !quotesAddSymbolHostController.getSnapshot().visible
    ) {
      setPrewarmed(false);
    }
  }), []);

  const appliedAddSymbolVisibleRef = useRef<boolean | null>(null);

  // Shows or hides the layer by changing the native view directly, without waiting for React. It
  // also hides the layer from screen readers and from touches while hidden.
  // Omit iOS-only `accessibilityElementsHidden` on Android (`RTX5-MOBILE-2P`) and skip untouched
  // hidden writes (`RTX5-MOBILE-3X`).
  const writeVisibilityNow = useCallback((visible: boolean) => {
    if (!visible && appliedAddSymbolVisibleRef.current === null) {
      return;
    }
    if (appliedAddSymbolVisibleRef.current === visible && Platform.OS === 'android') {
      return;
    }
    appliedAddSymbolVisibleRef.current = visible;
    try {
      layerRef.current?.setNativeProps({
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
        importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
        pointerEvents: visible ? 'auto' : 'none',
        style: visible ? quotesAddSymbolHostStyles.layerVisible : quotesAddSymbolHostStyles.layerHidden,
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, []);

  // Give that function to the controller, so the controller can show or hide the layer at the
  // moment of the tap.
  useEffect(
    () => quotesAddSymbolHostController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave this retained host blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      writeVisibilityNow(quotesAddSymbolHostController.getSnapshot().visible);
    }
  }), [writeVisibilityNow]);

  return (
    // The full-screen host. "box-none" lets touches pass through to the app below, except on the
    // layer.
    <View
      pointerEvents="box-none"
      style={quotesAddSymbolHostStyles.hostRoot}
      testID="quotes-add-symbol-host"
    >
      {/* The layer that is shown or hidden. React sets the same values here as the direct native
          change. */}
      <View
        ref={layerRef}
        collapsable={false}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[
          quotesAddSymbolHostStyles.layer,
          active ? quotesAddSymbolHostStyles.layerVisible : quotesAddSymbolHostStyles.layerHidden,
        ]}
        testID="quotes-add-symbol-host-layer"
      >
        {/* Mount the AddSymbolModal body when open or when prewarmed on devices with memory headroom. */}
        {active || prewarmed ? (
          <QuotesAddSymbolHostActiveBody visible={active} prewarmed={prewarmed} />
        ) : null}
      </View>
    </View>
  );
});

// Row-level visibility subscriber so FlatList's `onViewableItemsChanged` only
// re-renders the individual row entering/leaving the viewport instead of
// triggering a full-screen `QuotesScreenInner` re-render mid-scroll.
const QuoteListRow = React.memo(function QuoteListRow({
  visibilityStore,
  sym,
  index,
  feedSymbol,
  T,
  isDark,
  cardBackground,
  viewMode,
  quoteStickyFeedActive,
  feedActionsAllowed,
  feedHealthReason,
  quoteFeedHealthStatus,
  handleSymbolPressIn,
  handleSymbolPressOut,
  handleSymbolPressMove,
  handleSymbolTap,
  handleSymbolLongPress,
  quoteCardLayout,
  fontScale,
}: {
  visibilityStore: QuoteRowVisibilityStore;
  sym: string;
  index: number;
  feedSymbol: string;
  T: ThemeColors;
  isDark: boolean;
  cardBackground: AnimatedColorValue | string;
  viewMode: 'list' | 'table' | 'edit';
  quoteStickyFeedActive: boolean;
  feedActionsAllowed: boolean;
  feedHealthReason: FeedHealthReasonCategory;
  quoteFeedHealthStatus: FeedHealthStatus;
  handleSymbolPressIn: (symbol: string, event: GestureResponderEvent) => void;
  handleSymbolPressOut: (symbol: string) => void;
  handleSymbolPressMove: (event: GestureResponderEvent) => void;
  handleSymbolTap: (symbol: string, event: GestureResponderEvent) => void;
  handleSymbolLongPress: (symbol: string) => void;
  quoteCardLayout: QuoteCardLayout;
  fontScale: number;
}) {
  const [visibleQuoteSymbols, setVisibleQuoteSymbols] = useState<ReadonlySet<string>>(
    () => visibilityStore.getVisibleSymbols(),
  );

  useEffect(() => {
    const current = visibilityStore.getVisibleSymbols();
    setVisibleQuoteSymbols((prev) => (prev === current ? prev : current));
    return visibilityStore.subscribeSymbol(sym, () => {
      setVisibleQuoteSymbols(visibilityStore.getVisibleSymbols());
    });
  }, [sym, visibilityStore]);

  return (
    <QuoteCard
      symbol={sym}
      feedSymbol={feedSymbol}
      T={T}
      isDark={isDark}
      cardBackground={cardBackground}
      viewMode={viewMode}
      liveUpdatesActive={isQuoteRowLive(quoteStickyFeedActive, sym, index, visibleQuoteSymbols)}
      feedActionsAllowed={feedActionsAllowed}
      feedHealthReason={feedHealthReason}
      feedHealthStatus={quoteFeedHealthStatus}
      onPressIn={handleSymbolPressIn}
      onPressOut={handleSymbolPressOut}
      onTouchMove={handleSymbolPressMove}
      onPress={handleSymbolTap}
      suppressPressFeedback
      layout={quoteCardLayout}
      fontScale={fontScale}
      onLongPress={handleSymbolLongPress}
    />
  );
});

/**
 * The real Quotes screen. (The small exported QuotesScreen wrapper further below only decides
 * whether it is active.) isScreenFocused is true only while the Quotes tab is visible and the
 * login screens are not covering it. When it is false, live prices, server requests and timers are
 * turned off. The screen stays mounted while hidden (the app keeps tabs alive), so coming back is
 * instant.
 */
const QuotesScreenInner = React.memo(function QuotesScreenInner({ isScreenFocused }: { isScreenFocused: boolean }) {
  // External visibility store updated by FlatList's `onViewableItemsChanged` so
  // scrolling never triggers a full-screen `QuotesScreenInner` re-render.
  const quoteVisibilityStore = useMemo(() => createQuoteRowVisibilityStore(), []);

  // Called by the list when the rows on screen change. Kept in a ref because FlatList does
  // not allow this function to change later.
  const handleViewableQuoteRowsChanged = useRef(({ viewableItems }: { viewableItems: Array<{ item?: string }> }) => {
    const symbols = viewableItems.flatMap(({ item }) => typeof item === 'string' ? [item] : []);
    quoteVisibilityStore.setVisibleSymbols(symbols);
  }).current;

  // Screen width, the phone's text size setting, safe-area edges, and dynamic tab-bar clearance.
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const safeInsets = useSafeAreaInsets();
  const bottomTabBarHeight = useContext(BottomTabBarHeightContext);
  const listBottomPadding = useMemo(() => {
    const measuredTabBarHeight =
      typeof bottomTabBarHeight === 'number' && Number.isFinite(bottomTabBarHeight) && bottomTabBarHeight > 0
        ? bottomTabBarHeight
        : 0;
    if (Platform.OS === 'ios') {
      return Math.ceil(measuredTabBarHeight > 0 ? measuredTabBarHeight + 20 : safeInsets.bottom + 82);
    }
    return Math.max(24, Math.round(measuredTabBarHeight > 0 ? measuredTabBarHeight * 0.35 : safeInsets.bottom + 24));
  }, [bottomTabBarHeight, safeInsets.bottom]);
  const listContentContainerStyle = useMemo(
    () => [s.listPad, { paddingBottom: listBottomPadding }],
    [listBottomPadding],
  );

  // Column widths for the cards, from the usable width and the text size.
  const quoteCardLayout = useMemo(
    () => resolveQuoteCardLayout(windowWidth - safeInsets.left - safeInsets.right, fontScale),
    [windowWidth, safeInsets.left, safeInsets.right, fontScale],
  );

  // True when the screen is too narrow and prices go under the symbol name.
  const stackedQuoteLayout = quoteCardLayout.stacked;

  // The router opens other screens.
  const router = useRouter();
  const { t } = useTranslation();

  // The theme. While the screen is hidden, a theme change reaches it 380 ms later, to spread the
  // work.
  const screenThemeMode = useActiveOrDeferredThemeMode(isScreenFocused, 380);
  const isDark = screenThemeMode === 'dark';
  const T = isDark ? GDark : GLight;

  // Theme values handed to each row.
  const rowIsDark = isDark;
  const rowT = T;

  // Is the user logged in to a broker account, and which broker is selected?
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const selectedBrokerId = useUserPreferences((s) => s.brokerId);

  // Redraw when the public broker info changes. The value is not used here; the check below reads
  // it.
  useSyncExternalStore(
    subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  // True when nobody is logged in and the selected broker offers a public demo market. Prices then
  // come from the public demo feed and are for display only.
  const isPublicDemoMarket = isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  // The logged-in account details and the screen colors.
  const accountDetails = useUserPreferences((s) => s.accountDetails);
  const palette = useMemo(() => getQuotesPalette(T, isDark), [T, isDark]);

  // The current broker session. The screen redraws when it changes.
  const activeBrokerCapture = useSyncExternalStore(
    subscribeActiveBrokerCapture,
    captureActiveBrokerSession,
    captureActiveBrokerSession,
  );

  // The app-wide feed health (is the live price feed working?).
  const feedHealthSnapshot = useSyncExternalStore(
    subscribeFeedHealth,
    getFeedHealthRenderSnapshot,
    getFeedHealthRenderSnapshot,
  );

  // Which broker, account and server the feed health must belong to.
  const activeFeedIdentity = useMemo(
    () => activeBrokerCapture
      ? getActiveBrokerSessionIdentity(activeBrokerCapture.session)
      : null,
    [activeBrokerCapture],
  );

  // Use the feed health only when it belongs to this account. Otherwise use an empty "unknown"
  // state, so the status of another broker is never shown here. Dedupe by discrete UI fields
  // in a ref so timestamp-only health store updates keep referential stability.
  const rawScopedFeedHealth = useMemo(() => (
    activeFeedIdentity && feedHealthStateMatchesIdentity(feedHealthSnapshot, activeFeedIdentity)
      ? feedHealthSnapshot
      : unavailableFeedStateForIdentity(activeFeedIdentity)
  ), [activeFeedIdentity, feedHealthSnapshot]);
  const scopedFeedHealthRef = useRef(rawScopedFeedHealth);
  const scopedFeedHealth = useMemo(() => {
    const prev = scopedFeedHealthRef.current;
    if (
      prev.status === rawScopedFeedHealth.status &&
      prev.reasonCategory === rawScopedFeedHealth.reasonCategory &&
      prev.transportConfigured === rawScopedFeedHealth.transportConfigured &&
      prev.credentialApproved === rawScopedFeedHealth.credentialApproved &&
      prev.marketSchedule === rawScopedFeedHealth.marketSchedule &&
      prev.serverVerdict === rawScopedFeedHealth.serverVerdict &&
      prev.transportInterrupted === rawScopedFeedHealth.transportInterrupted &&
      prev.localTickAcceptable === rawScopedFeedHealth.localTickAcceptable &&
      prev.identity?.brokerId === rawScopedFeedHealth.identity?.brokerId &&
      prev.identity?.accountLogin === rawScopedFeedHealth.identity?.accountLogin &&
      prev.identity?.sessionEpoch === rawScopedFeedHealth.identity?.sessionEpoch
    ) {
      return prev;
    }
    scopedFeedHealthRef.current = rawScopedFeedHealth;
    return rawScopedFeedHealth;
  }, [rawScopedFeedHealth]);

  // May the prices be used for trade actions? The public demo is display only, so it always says
  // yes. For a broker account, only when fresh ticks are arriving.
  const scopedFeedActionsAllowed = useMemo(
    () => isPublicDemoMarket || feedHealthAllowsPriceActions(scopedFeedHealth),
    [isPublicDemoMarket, scopedFeedHealth],
  );

  // Status of the public demo feed (loading, live, reconnecting, offline, ...).
  const publicMarketStatus = useSyncExternalStore(subscribePublicMarketStatus, getPublicMarketStatus, getPublicMarketStatus);

  // One feed status for the rows and the Status text. For the public demo, its status words are
  // turned into feed health words (live = healthy, offline = provider down, ...). Otherwise the
  // account's feed health is used.
  const quoteFeedHealthStatus: FeedHealthStatus = isPublicDemoMarket
    ? publicMarketStatus === 'live' ? 'healthy' : publicMarketStatus === 'reconnecting' ? 'reconnecting' : publicMarketStatus === 'offline' ? 'provider_down' : publicMarketStatus === 'configuration-error' ? 'disabled_unconfigured' : 'connecting'
    : scopedFeedHealth.status;

  // Broker name for the feed banner: the account's server name when this account is the one being
  // checked, otherwise the broker id.
  const activeFeedBrokerName =
    activeFeedIdentity && accountDetails?.id === activeFeedIdentity.accountLogin
      ? accountDetails.server || activeFeedIdentity.brokerId
      : activeBrokerCapture?.session.brokerId || selectedBrokerId;

  // Id of the broker session, used by the speed measurements.
  const quoteLatencySessionKey = activeBrokerCapture?.session.cacheNamespace ?? '';

  // Changes when the broker login or its credentials change. The LIVE check and the clock restart
  // then.
  const quoteLiveProofGenerationKey = useActiveBrokerCredentialScopeKey();

  // Dev-only commit counter: avoids post-commit effect overhead on every render in release builds.
  // Aggregate-only proof that row updates remain isolated: this effect counts
  // committed parent-list renders without subscribing the list to tick metrics.
  useEffect(() => {
    if (!__DEV__) return;
    recordQuoteListCommit(quoteLatencySessionKey);
  });

  // Connect the feed health tracking to the current broker session.
  useEffect(() => {
    // Logged out, or no session yet: stop tracking.
    if (!isLoggedIn || !activeBrokerCapture || !activeFeedIdentity) {
      unbindFeedHealthSession();
      return;
    }

    // Start tracking for this account.
    const { session } = activeBrokerCapture;

    // Contract v3: /ws/feed needs no token, so the feed is usable whenever
    // the session carries a validated feed WebSocket URL. The status URL is
    // optional (diagnostics only).
    bindFeedHealthSession({
      identity: activeFeedIdentity,
      transportConfigured: Boolean(session.feedWsBase),
      credentialApproved: true,

      // Undefined preserves a policy already confirmed for this exact session;
      // the status probe owns installing it and this screen invents no defaults.
    });
  }, [activeBrokerCapture, activeFeedIdentity, isLoggedIn]);

  // Retry button of the feed banner.
  const retryActiveFeed = useCallback(() => {
    // Do nothing if the session changed meanwhile or a retry is not allowed right now.
    if (
      !activeFeedIdentity ||
      !isActiveBrokerSessionCurrent(activeFeedIdentity) ||
      !requestFeedHealthRetry(activeFeedIdentity)
    ) {
      return;
    }

    // One bounded attempt against the already-validated active endpoint.
    // The transport owns backoff; retry never selects another broker/fallback.
    quotesWsService.connect();
  }, [activeFeedIdentity]);

  // Background colors of the screen and the cards (the rotation only runs while visible and foregrounded).
  const appForeground = useAppForeground();
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const lowMemoryListThrottling = conserveMemory;
  const {
    animatedFullscreenBackground,
    animatedCardBackground: themedCardBackground,
  } = useQuotesThemeRotation(isDark, isScreenFocused && appForeground);

  // Unified mobile look (iOS & Android): the rows have no card surface, so their background is
  // see-through and the screen background shows directly.
  const animatedCardBackground: AnimatedColorValue = QUOTES_IOS_PLAIN_ROWS
    ? 'transparent'
    : themedCardBackground;

  // The saved watchlist and the actions that change it.
  const quoteSymbols = useUserPreferences((st) => st.quoteSymbols);
  const removeQuoteSymbol = useUserPreferences((st) => st.removeQuoteSymbol);
  const setQuoteSymbols = useUserPreferences((st) => st.setQuoteSymbols);

  // Closes the app-wide shared options sheet.
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // The function that ends the current pause of price redraws (null when there is no pause).
  const quoteSheetFeedPauseReleaseRef = useRef<(() => void) | null>(null);

  // The current press on a row (see the gesture type at the top of the file).
  const quoteSheetPressGestureRef = useRef<QuoteSheetPressGesture>({
    sequence: 0,
    symbol: null,
    start: null,
    accepted: false,
    cancelled: false,
  });

  // Counter that gives every new press its own number, and the timer used after the finger lifts.
  const quoteSheetPressSequenceRef = useRef(0);
  const quoteSheetPressOutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Server requests run only while the screen is visible. The server watchlist is only asked for
  // when the user is logged in.
  const quoteRouteActive = isScreenFocused;
  const quoteCatalogActive = quoteRouteActive;
  const quoteWatchlistActive = quoteCatalogActive && isLoggedIn;

  // The broker's full symbol list. isLoading is true only for the very first load.
  const {
    data: apiSymbols = [],
    isLoading: catalogIsLoading,
    isFetching: catalogIsFetching,
    isError: catalogIsError,
    error: catalogError,
    refetch: refetchSymbols,
  } = useMarketSymbols(quoteCatalogActive);
  const catalogErrorIsLifecycleAbort = isAbortOrLifecycleSuspensionError(catalogError);

  // The broker symbol list used to match saved names to the broker's exact names.
  const feedAwareSymbols = apiSymbols;

  // ── Server-side watchlist sync ──────────────────────────────────────────
  // Fetch the server watchlist and sync mutations. Local Zustand state stays
  // as the primary UI source of truth (instant updates); the server is kept
  // in sync fire-and-forget so the watchlist persists across devices/sessions.
  const {
    data: serverWatchlist,
    isLoading: watchlistIsLoading,
    refetch: refetchWatchlist,
  } = useWatchlistQuery(quoteWatchlistActive);

  // Track offline state via boolean-only selectors so 3s RTT ticks never re-render QuotesScreenInner.
  const telemetryOnline = useConnectionTelemetryStore((st) => st.isOnline);
  const networkOffline = useSyncExternalStore(
    subscribeNetworkQuality,
    isOfflineNetwork,
    isOfflineNetwork,
  );
  const isNetworkOffline = !telemetryOnline || networkOffline;

  // A market source is active when the public demo market is selected or a broker session exists.
  const hasActiveMarketSource = isPublicDemoMarket || Boolean(activeBrokerCapture);

  // While no market source is active yet (guest broker discovery or session restore), give the
  // catalog a grace window before the empty state may claim quotes timed out.
  const [bootstrapGraceElapsed, setBootstrapGraceElapsed] = useState(false);
  const [retryAttemptNonce, setRetryAttemptNonce] = useState(0);
  const autoColdStartCatalogRetryRef = useRef(0);

  useEffect(() => {
    if (feedAwareSymbols.length > 0) {
      autoColdStartCatalogRetryRef.current = 0;
    }
  }, [feedAwareSymbols.length]);

  useEffect(() => {
    if (!quoteCatalogActive || hasActiveMarketSource || feedAwareSymbols.length > 0) {
      setBootstrapGraceElapsed(false);
      return;
    }
    setBootstrapGraceElapsed(false);
    const timer = setTimeout(() => setBootstrapGraceElapsed(true), QUOTES_CATALOG_BOOTSTRAP_GRACE_MS);
    return () => clearTimeout(timer);
  }, [quoteCatalogActive, hasActiveMarketSource, feedAwareSymbols.length, retryAttemptNonce]);

  const handleRetryQuotesCatalog = useCallback(() => {
    setRetryAttemptNonce((n) => n + 1);
    setBootstrapGraceElapsed(false);
    if (!isLoggedIn) {
      resetOrrnnDemoPublicMarketCatalogCache();
      const publicContext = getPublicBrokerContext();
      if (publicContext && useUserPreferences.getState().brokerId !== publicContext.brokerId) {
        useUserPreferences.getState().setBrokerConnection(publicContext.brokerId, '', '');
      }
      orrnnDemoPublicMarketSocket.rescan();
      void appQueryClient.invalidateQueries({ queryKey: [BROKER_SERVERS_KEY] });
    }
    void prefetchBrokerServers();
    void refetchSymbols();
    if (quoteWatchlistActive) {
      void refetchWatchlist();
    }
    retryActiveFeed();
  }, [isLoggedIn, quoteWatchlistActive, refetchSymbols, refetchWatchlist, retryActiveFeed]);

  // If cold-start 4G/5G bridge startup settled just after the initial catalog attempt
  // (e.g. iOS loopback tunnel connect or transient directory race), perform ONE quiet
  // automatic recovery pass while online and focused so quotes load without requiring
  // a manual Retry tap.
  useEffect(() => {
    if (
      !quoteCatalogActive ||
      !appForeground ||
      isNetworkOffline ||
      feedAwareSymbols.length > 0 ||
      catalogIsLoading ||
      catalogIsFetching ||
      catalogErrorIsLifecycleAbort ||
      autoColdStartCatalogRetryRef.current >= 1
    ) {
      return;
    }
    const needsAutoRecovery =
      catalogIsError ||
      (!hasActiveMarketSource && bootstrapGraceElapsed);
    if (!needsAutoRecovery) {
      return;
    }
    const timer = setTimeout(() => {
      if (autoColdStartCatalogRetryRef.current >= 1) return;
      autoColdStartCatalogRetryRef.current += 1;
      handleRetryQuotesCatalog();
    }, 350);
    return () => clearTimeout(timer);
  }, [
    appForeground,
    bootstrapGraceElapsed,
    catalogErrorIsLifecycleAbort,
    catalogIsError,
    catalogIsFetching,
    catalogIsLoading,
    feedAwareSymbols.length,
    handleRetryQuotesCatalog,
    hasActiveMarketSource,
    isNetworkOffline,
    quoteCatalogActive,
  ]);

  // Show grey loading rows only during the very first load, when there is no row to show yet.
  const showInitialQuotesSkeleton = shouldShowInitialQuotesSkeleton({
    quoteCatalogActive,
    quoteWatchlistActive,
    hasRenderableQuotes: quoteSymbols.length > 0,
    catalogIsLoading,
    watchlistIsLoading,
  });

  // Server requests that remove one symbol or replace the whole list (new order).
  const { mutate: serverRemove } = useRemoveWatchlistMutation();
  const { mutate: serverReplace } = useReplaceWatchlistMutation();

  // Only one "replace the whole list" request runs at a time. A newer list waits here.
  const watchlistReplaceInFlightRef = useRef(false);
  const pendingWatchlistReplaceRef = useRef<string[] | null>(null);

  // The login state, readable at any time from callbacks.
  const quoteWatchlistLoggedInRef = useRef(isLoggedIn);
  quoteWatchlistLoggedInRef.current = isLoggedIn;

  // Send a remove to the server, only when logged in.
  const syncServerRemove = useCallback((symbol: string) => {
    if (isLoggedIn) {
      serverRemove(symbol);
    }
  }, [isLoggedIn, serverRemove]);

  // Sends the new order of the whole list to the server. If a request is still running, only the
  // newest list is kept and sent after it.
  const syncServerReplace = useCallback((symbols: string[]) => {
    // Logged out: drop any waiting list.
    if (!quoteWatchlistLoggedInRef.current) {
      pendingWatchlistReplaceRef.current = null;
      return;
    }

    // Sends one list.
    const startReplace = (nextSymbols: string[]) => {
      // The user logged out meanwhile: stop and forget the waiting list.
      if (!quoteWatchlistLoggedInRef.current) {
        watchlistReplaceInFlightRef.current = false;
        pendingWatchlistReplaceRef.current = null;
        return;
      }

      // Mark a request as running and send it.
      watchlistReplaceInFlightRef.current = true;
      serverReplace(nextSymbols, {
        // When the request ends (success or error): send the waiting list if there is one,
        // otherwise mark the sender as free.
        onSettled: () => {
          const pendingSymbols = pendingWatchlistReplaceRef.current;
          pendingWatchlistReplaceRef.current = null;
          if (pendingSymbols) {
            startReplace(pendingSymbols);
            return;
          }

          watchlistReplaceInFlightRef.current = false;
        },
      });
    };

    // A request is running: keep this list as the next one (it replaces an older waiting list).
    if (watchlistReplaceInFlightRef.current) {
      pendingWatchlistReplaceRef.current = symbols;
      return;
    }

    // Nothing running: send now.
    startReplace(symbols);
  }, [serverReplace]);

  // Saved flag "the watchlist was set up once". It survives app restarts and logouts.
  const hasSetInitialSymbols = useUserPreferences((st) => st.hasSetInitialSymbols);
  const setHasSetInitialSymbols = useUserPreferences((st) => st.setHasSetInitialSymbols);

  // When the screen is removed, clear the live socket's watchlist subscriptions.
  useEffect(() => {
    // Do not clear sticky subscriptions on mount — bootstrap may already have
    // warmed the watchlist feed for faster first paint. Only clear on leave.
    return () => {
      quotesWsService.setSubscriptions([]);
    };
  }, []);

  // Read quoteSymbols via a ref so the seeding effect can access the current
  // value without listing it as a dependency — listing it caused an infinite
  // loop: setQuoteSymbols → quoteSymbols changes → effect re-runs → repeat.
  const quoteSymbolsRef = useRef(quoteSymbols);
  quoteSymbolsRef.current = quoteSymbols;

  // Track whether the server watchlist seed has already been applied this
  // session so the Priority-1 branch only fires once even as the query
  // result reference changes between renders.
  const serverSeedDoneRef = useRef(false);

  // Chooses and repairs the watchlist symbols. In short:
  // 1. Wait until there is something to match against (the broker list, the server answers).
  // 2. Already set up before: never replace the user's list; only repair it (empty or oversized
  //    list = starter list; remove symbols the broker no longer has; fix the name spelling).
  // 3. First setup: use the server watchlist (filled up to at least 5 symbols), or else the
  //    starter list.
  useEffect(() => {
    // The current list, read from the ref.
    const currentSymbols = quoteSymbolsRef.current;

    // Public demo with no symbols and no broker list yet: wait.
    // Public quote transport does not depend on the catalog. Seed the known
    // read-only demo watchlist immediately so symbol discovery and the WSS
    // handshake run in parallel on every logged-out cold launch. The catalog
    // still reconciles casing/availability when it arrives below.
    if (isPublicDemoMarket && currentSymbols.length === 0 && feedAwareSymbols.length === 0) return;

    // Turns saved names into the broker's exact names, and keeps only symbols the broker offers.
    const availableSymbolsSet = new Set(feedAwareSymbols);
    const resolveAvailableSymbols = (symbols: readonly string[]) => (
      resolveQuoteFeedSymbols(symbols, feedAwareSymbols)
        .filter((symbol) => availableSymbolsSet.has(symbol))
    );

    // First setup: wait while the screen is hidden or the server answers are still loading.
    // Defer first-time fallback seeding until the active catalog/watchlist
    // requests settle. This gives a genuinely empty cold start a stable
    // skeleton while preserving already-renderable persisted quote rows.
    if (!hasSetInitialSymbols) {
      if (!quoteCatalogActive) {
        return;
      }

      if (catalogIsLoading || (quoteWatchlistActive && watchlistIsLoading)) {
        return;
      }
    }

    // No broker list yet: nothing to check the names against.
    if (feedAwareSymbols.length === 0) {
      return;
    }

    // ── Already initialised: never let the server override local state ───
    // hasSetInitialSymbols is persisted in Zustand so it survives restarts,
    // logouts, and tab navigations. Once the user's list is established the
    // server watchlist is only used as a fire-and-forget sync target — it
    // must never silently replace the user's curated list. Without this guard
    // every component remount (tab switch, background→foreground) re-ran the
    // server seed because serverSeedDoneRef reset to false, overwriting local
    // symbols with whatever the server returned at that moment.
    if (hasSetInitialSymbols) {
      // Symbols that must survive this repair: everything the server has
      // confirmed plus everything the user explicitly added this session.
      // A successful POST triggers a server refetch that re-runs this
      // effect, so without this guard the repair below could wipe the very
      // symbol the user just added.
      const protectionKeys = getWatchlistProtectionKeys(
        (serverWatchlist ?? []).map((item) => item.symbol),
        getSessionAddedWatchlistSymbols(),
      );

      // If the user removed every symbol (or state is empty after a bug),
      // re-seed with curated defaults so the screen is never permanently blank.
      if (currentSymbols.length === 0) {
        setQuoteSymbols(buildDefaultQuoteWatchlist(feedAwareSymbols));
        return;
      }

      // Fix bloated legacy state (old versions seeded the entire catalog).
      // Never reset when protected symbols exist: a large list may simply be
      // a user-curated list whose symbols the server has now confirmed.
      if (shouldResetBloatedWatchlist({
        currentSymbols,
        catalogSymbols: feedAwareSymbols,
        protectedKeys: protectionKeys,
      })) {
        setQuoteSymbols(buildDefaultQuoteWatchlist(feedAwareSymbols));
        return;
      }

      // The broker sent only the watchlist symbols, not its full list. We cannot tell what was
      // removed, so keep the list as it is.
      if (isMarketSymbolCatalogScopedToWatchlist(feedAwareSymbols, currentSymbols)) {
        return;
      }

      // Strip any symbols the broker has since delisted and migrate legacy
      // lowercase/local display symbols to the broker's live feed casing.
      // Protected symbols are kept verbatim even when a partial catalog or
      // a hyphenation difference (NATGAS-F vs NATGAS) would prune them.
      const valid = reconcileWatchlistSymbols({
        currentSymbols,
        catalogSymbols: feedAwareSymbols,
        protectedKeys: protectionKeys,
      });

      // Save only when a symbol was removed or a name was changed.
      if (
        valid.length < currentSymbols.length ||
        valid.some((sym, index) => sym !== currentSymbols[index])
      ) {
        setQuoteSymbols(valid);
      }

      return; // ← critical: no server override after first init
    }

    // ── First launch only: seed from server watchlist if available ───────
    // serverSeedDoneRef prevents the block from running twice within the same
    // mount cycle if both apiSymbols and serverWatchlist resolve simultaneously.
    if (!serverSeedDoneRef.current && serverWatchlist && serverWatchlist.length > 0) {
      // Put the server list in its saved order, keep the symbols the broker offers, remove
      // repeats. Server-confirmed symbols are protected, so a partial catalog
      // or a hyphenation difference cannot silently drop them at seed time.
      const sorted = [...serverWatchlist].sort((a, b) => a.sort_order - b.sort_order);
      const serverSymbols = sorted.map((item) => item.symbol);
      const uniqueFromServer = reconcileWatchlistSymbols({
        currentSymbols: serverSymbols,
        catalogSymbols: feedAwareSymbols,
        protectedKeys: getWatchlistProtectionKeys(
          serverSymbols,
          getSessionAddedWatchlistSymbols(),
        ),
      });
      if (uniqueFromServer.length > 0) {
        // If server has too few symbols (e.g. leftover from a previous bug),
        // supplement with curated defaults so the user always starts with a
        // useful set of at least 5 instruments.
        let finalList = uniqueFromServer;
        if (finalList.length < 5) {
          const extras = resolveAvailableSymbols([...DEFAULT_QUOTE_WATCHLIST]).filter(
            (sym) => !finalList.includes(sym),
          );

          finalList = [...finalList, ...extras].slice(0, 5);
        }

        // Save the list and remember that the setup is done.
        setQuoteSymbols(finalList);
        setHasSetInitialSymbols(true);
        serverSeedDoneRef.current = true;

        return;
      }
    }

    // ── First launch fallback: curated defaults ───────────────────────────
    setQuoteSymbols(buildDefaultQuoteWatchlist(feedAwareSymbols));
    setHasSetInitialSymbols(true);

    // The values that make this effect run again.
  }, [
    feedAwareSymbols,
    serverWatchlist,
    setQuoteSymbols,
    hasSetInitialSymbols,
    setHasSetInitialSymbols,
    quoteCatalogActive,
    quoteWatchlistActive,
    catalogIsLoading,
    watchlistIsLoading,
    isPublicDemoMarket,
  ]);

  // The search text. useDeferredValue gives a copy that may update a moment later, so the list
  // filtering never slows down typing.
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);

  // Reset reported viewability on search filter changes so the new top screenful
  // activates live prices immediately before FlatList fires its next viewability event.
  const prevDeferredSearchRef = useRef(deferredSearch);
  useEffect(() => {
    if (prevDeferredSearchRef.current !== deferredSearch) {
      prevDeferredSearchRef.current = deferredSearch;
      quoteVisibilityStore.resetViewability();
    }
  }, [deferredSearch, quoteVisibilityStore]);

  // True while the search field covers the top bar. The search button opens it. The X button (or
  // the Android back button) closes it and clears the text, so the full watchlist shows again.
  const [quoteSearchOpen, setQuoteSearchOpen] = useState(false);
  const openQuoteSearch = useCallback(() => {
    setQuoteSearchOpen(true);
  }, []);
  const closeQuoteSearch = useCallback(() => {
    setQuoteSearchOpen(false);
    setSearch('');
  }, []);

  // The add screen is no longer part of this screen, so this is always false. Opening or closing
  // it now shows or hides the separate host layer.
  const showAddModal = false;
  const setShowAddModal = useCallback((next: boolean) => {
    if (next) {
      showQuotesAddSymbolHost();
    } else {
      hideQuotesAddSymbolHost();
    }
  }, []);

  // Edit mode (remove and reorder symbols) on or off. Nothing turns it on at the moment: its
  // pencil button in the top bar was replaced by the search button. The edit rows further down
  // are kept, so a new entry point only has to set this to true.
  const [isEditing] = useState(false);

  // When live prices run (while the screen is visible):
  // - the live price stream: for logged-in users and for the public demo
  // - the broker socket's subscription list: logged-in users only
  // - extra price fetches over normal web requests to fill gaps: logged-in users only
  const quoteStickyFeedActive = quoteCatalogActive && (isLoggedIn || isPublicDemoMarket);
  const authenticatedQuoteStickyFeedActive = quoteCatalogActive && isLoggedIn;
  const quoteRestFallbackActive = quoteCatalogActive && isLoggedIn;

  // Session-local set of crypto fallback symbols the user explicitly hid during
  // a main-market outage/weekend so catalog fallback does not immediately
  // re-insert them. Resets on broker/account switch or when explicitly re-added.
  const quoteFallbackSessionScopeKey = isPublicDemoMarket
    ? `public:${selectedBrokerId}`
    : quoteLatencySessionKey;
  const quoteFallbackCredentialScopeKey = `${quoteLiveProofGenerationKey}:${selectedBrokerId}:${isPublicDemoMarket}`;

  const [dismissedFallbackSymbols, setDismissedFallbackSymbols] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );
  const dismissFallbackSymbol = useCallback((symbol: string) => {
    const key = normalizeQuoteSymbolKey(symbol);
    if (!key) return;
    setDismissedFallbackSymbols((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  useEffect(() => {
    setDismissedFallbackSymbols((prev) => (prev.size === 0 ? prev : new Set<string>()));
    // Session protections belong to the previous broker/account session.
    clearSessionAddedWatchlistSymbols();
  }, [quoteFallbackSessionScopeKey]);

  useEffect(() => {
    if (dismissedFallbackSymbols.size === 0) return;
    const watchlistKeys = new Set(
      quoteSymbols.map((symbol) => normalizeQuoteSymbolKey(symbol)).filter(Boolean),
    );
    let needsPrune = false;
    dismissedFallbackSymbols.forEach((key) => {
      if (watchlistKeys.has(key)) {
        needsPrune = true;
      }
    });
    if (!needsPrune) return;
    setDismissedFallbackSymbols((prev) => {
      const next = new Set<string>();
      prev.forEach((key) => {
        if (!watchlistKeys.has(key)) {
          next.add(key);
        }
      });
      return next;
    });
  }, [dismissedFallbackSymbols, quoteSymbols]);

  // The broker's exact names for the saved watchlist symbols, used by the live feed.
  // The route wrapper already keeps this screen mounted only for the Quotes
  // route family. Do not gate the actual market-data subscription on this
  // nested focus value: React Navigation can briefly report false during tab
  // transitions and pushed quote sub-screens, which leaves the visible Quotes
  // list mounted but unsubscribed.
  const watchlistFeedSymbols = useMemo(
    () => resolveQuoteFeedSymbols(quoteSymbols, feedAwareSymbols),
    [quoteSymbols, feedAwareSymbols],
  );

  // Keep the user's main symbols by default; when main (non-crypto) symbol
  // data is not arriving from the backend (e.g. Saturday/Sunday when LP /
  // SuperAdmin turns off Forex & Metals like XAUUSD), non-destructively show
  // only the 24x7 crypto symbols while keeping main symbols subscribed so they
  // return automatically the moment backend data resumes.
  // Symbols explicitly added this session stay visible even when crypto-only
  // fallback activates, so a fresh NATGAS-F / XAUEUR / SILVER-PERP add is
  // never silently hidden behind the weekend crypto list. Recomputed on
  // every watchlist change because that is when the session list grows.
  const protectedWatchlistSymbols = useMemo(
    () => getSessionAddedWatchlistSymbols(),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quoteSymbols],
  );

  const cryptoFallbackState = useQuoteCryptoFallback({
    watchlistSymbols: quoteSymbols,
    watchlistFeedSymbols,
    catalogSymbols: feedAwareSymbols,
    active: quoteStickyFeedActive,
    sessionScopeKey: quoteFallbackSessionScopeKey,
    credentialScopeKey: quoteFallbackCredentialScopeKey,
    instrumentMetaNamespace: quoteLatencySessionKey,
    dismissedSymbols: dismissedFallbackSymbols,
    protectedSymbols: protectedWatchlistSymbols,
  });

  // Combined live feed subscriptions: always includes the saved watchlist
  // (so main-market recovery is detected automatically) plus any supplemental
  // 24x7 crypto fallback symbols during a main-market outage/weekend.
  const quoteFeedSymbols = useMemo(
    () => mergeUniqueFeedSymbols(watchlistFeedSymbols, cryptoFallbackState.subscriptionExtraFeedSymbols),
    [watchlistFeedSymbols, cryptoFallbackState.subscriptionExtraFeedSymbols],
  );

  // A look-up from the name shown in a row to the broker's exact name.
  const quoteFeedSymbolByDisplay = useMemo(() => {
    const entries: Array<readonly [string, string]> = quoteSymbols.map((symbol, index) => [
      symbol,
      watchlistFeedSymbols[index] ?? symbol,
    ] as const);

    if (cryptoFallbackState.extraDisplaySymbols.length > 0) {
      const resolvedExtras = resolveQuoteFeedSymbols(
        cryptoFallbackState.extraDisplaySymbols,
        feedAwareSymbols,
      );
      cryptoFallbackState.extraDisplaySymbols.forEach((symbol, index) => {
        entries.push([symbol, resolvedExtras[index] ?? symbol] as const);
      });
    }

    return new Map(entries);
  }, [
    cryptoFallbackState.extraDisplaySymbols,
    feedAwareSymbols,
    quoteSymbols,
    watchlistFeedSymbols,
  ]);

  // One text built from the names, used to notice when the list really changed.
  const quoteFeedSymbolsKey = quoteFeedSymbols.join('|');

  // Debounce underlying broker socket unsubscribe by 4 s on active tab blurs while
  // immediately pausing UI/row subscriptions on blur (cancelled on refocus, immediate
  // teardown on background AppState !== 'active', logout, empty watchlist, or unmount).
  const blurUnsubscribeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearBlurTimer = useCallback(() => {
    if (blurUnsubscribeTimerRef.current !== null) {
      clearTimeout(blurUnsubscribeTimerRef.current);
      blurUnsubscribeTimerRef.current = null;
    }
  }, []);
  const tearDownSocket = useCallback((immediate: boolean) => {
    clearBlurTimer();
    if (immediate) {
      quotesWsService.setSubscriptions([]);
      return;
    }
    blurUnsubscribeTimerRef.current = setTimeout(() => {
      blurUnsubscribeTimerRef.current = null;
      quotesWsService.setSubscriptions([]);
    }, QUOTES_BLUR_SOCKET_UNSUBSCRIBE_DELAY_MS);
  }, [clearBlurTimer]);
  const immediateSocketTeardown = !isLoggedIn || !appForeground || quoteFeedSymbols.length === 0;

  useEffect(() => clearBlurTimer, [clearBlurTimer]);

  // Tell the broker socket which symbols to stream. Avoid clearing sticky subscriptions
  // on every dependency change (which caused needless unsubscribe/resubscribe churn on
  // unchanged watchlist symbols); debounce active tab blurs by 4 s and tear down immediately
  // on background/logout/empty state or actual unmount.
  useEffect(() => {
    // Logged out, hidden, or no symbols: pause UI immediately and debounce or tear down socket.
    if (!authenticatedQuoteStickyFeedActive || quoteFeedSymbols.length === 0) {
      tearDownSocket(immediateSocketTeardown);
      return;
    }

    clearBlurTimer();
    quotesWsService.setSubscriptions(quoteFeedSymbols);
  }, [authenticatedQuoteStickyFeedActive, clearBlurTimer, immediateSocketTeardown, quoteFeedSymbols, quoteFeedSymbolsKey, tearDownSocket]);

  useEffect(() => () => {
    quotesWsService.setSubscriptions([]);
  }, []);

  // Listen to live ticks for the watchlist and save them in the shared price store. Each row reads
  // its own price from that store.
  useWatchlistLiveQuotes(quoteFeedSymbols, quoteStickyFeedActive, {
    restFallbackActive: quoteRestFallbackActive,
  });

  // Backfill session volume from today's D1 candle when live ticks / REST /quotes omit volume.
  useWatchlistCandleVolumeBackfill(quoteFeedSymbols, quoteStickyFeedActive, isPublicDemoMarket);

  // Bounded idle warm-up for the top 5 visible watchlist symbols on the current
  // chart timeframe. Runs strictly off the initial Quotes render (1.5s settle,
  // sequential 300ms spacing, skipped offline / low-bandwidth / memory-conserved)
  // using real backend `/candles` history only, so even a fast human tap
  // (Row -> ActionSheet -> Chart in ~350ms) finds real committed bars already in
  // RAM without waiting on a fresh network round trip.
  const idleWatchlistPrefetchSymbolsKey = useMemo(
    () => quoteFeedSymbols.slice(0, 5).join('|'),
    [quoteFeedSymbols],
  );
  useEffect(() => {
    if (
      !isScreenFocused
      || !appForeground
      || !quoteStickyFeedActive
      || !idleWatchlistPrefetchSymbolsKey
      || isOfflineNetwork()
      || isLowBandwidthNetwork()
      || shouldConserveDeviceMemory()
    ) {
      return undefined;
    }

    const targets = idleWatchlistPrefetchSymbolsKey.split('|').filter(Boolean);
    if (targets.length === 0) {
      return undefined;
    }

    let cancelled = false;
    let stepTimer: ReturnType<typeof setTimeout> | null = null;

    const warmNext = (index: number) => {
      if (
        cancelled
        || index >= targets.length
        || isOfflineNetwork()
        || isLowBandwidthNetwork()
        || shouldConserveDeviceMemory()
      ) {
        return;
      }

      const targetSymbol = targets[index];
      const { chartTimeframe } = useUserPreferences.getState();
      if (
        !isPublicDemoMarket
        && candleMemoryCache.getCommittedHistory(targetSymbol, chartTimeframe).length > 0
      ) {
        warmNext(index + 1);
        return;
      }

      void prefetchChartSelectionHistory(targetSymbol, chartTimeframe)
        .then((count) => {
          if (cancelled) {
            return;
          }
          if (count > 0) {
            notifyChartSurfacePrefetchReady(targetSymbol, chartTimeframe);
          }
          stepTimer = setTimeout(() => {
            stepTimer = null;
            warmNext(index + 1);
          }, 300);
        })
        .catch(() => {
          if (cancelled) {
            return;
          }
          stepTimer = setTimeout(() => {
            stepTimer = null;
            warmNext(index + 1);
          }, 300);
        });
    };

    stepTimer = setTimeout(() => {
      stepTimer = null;
      warmNext(0);
    }, 1500);

    return () => {
      cancelled = true;
      if (stepTimer !== null) {
        clearTimeout(stepTimer);
        stepTimer = null;
      }
    };
  }, [
    appForeground,
    idleWatchlistPrefetchSymbolsKey,
    isPublicDemoMarket,
    isScreenFocused,
    quoteFallbackSessionScopeKey,
    quoteStickyFeedActive,
  ]);

  // Starts a pause of price redraws (15 s by default) and delays socket reconnects for the same
  // time. A new pause ends the previous one.
  // Pause quote re-renders and reconnect work while the sheet opens. The live
  // socket stays subscribed, so no market data is lost.
  const pauseQuoteSheetFeed = useCallback((durationMs = QUOTE_SHEET_OPEN_FEED_PAUSE_MS) => {
    quotesWsService.deferReconnectForInteraction?.(durationMs);
    const release = pauseLiveQuoteSnapshotNotifications(durationMs);
    quoteSheetFeedPauseReleaseRef.current?.();
    quoteSheetFeedPauseReleaseRef.current = release;
  }, []);

  // Ends the pause now: rows redraw again and the socket may reconnect again.
  const releaseQuoteSheetFeedPause = useCallback(() => {
    quoteSheetFeedPauseReleaseRef.current?.();
    quoteSheetFeedPauseReleaseRef.current = null;
    quotesWsService.resumeReconnectAfterInteraction?.();
  }, []);

  /**
   * Opens the 'Add Symbol' modal to browse and add new instruments.
   */
  const openAddSymbolModal = useCallback(() => {
    // Pause price redraws, close any open options sheet, then show the add screen.
    pauseQuoteSheetFeed();
    hideQuotesSymbolActionSheet();
    hideActionSheet();
    setShowAddModal(true);
  }, [hideActionSheet, pauseQuoteSheetFeed, setShowAddModal]);

  // When the add screen closes, end the redraw pause.
  useEffect(
    () => quotesAddSymbolHostController.onClosed(releaseQuoteSheetFeedPause),
    [releaseQuoteSheetFeedPause],
  );

  // Moves one symbol to a new place in the watchlist (used by the edit-mode arrows).
  const moveQuote = useCallback((fromIndex: number, toIndex: number) => {
    const newQueue = [...quoteSymbols];
    const element = newQueue.splice(fromIndex, 1)[0];
    newQueue.splice(toIndex, 0, element);

    // Update local state immediately for instant UI response, then sync to server
    setQuoteSymbols(newQueue);
    syncServerReplace(newQueue);
  }, [quoteSymbols, setQuoteSymbols, syncServerReplace]);

  // Server timestamp display stays isolated in BrokerQuoteUpdatedTime to prevent
  // the 1-second interval from re-rendering the entire QuotesScreen
  // (parent re-render forces all FlatList items to re-evaluate).

  // The rows to show: default main watchlist symbols when main market data is
  // coming from the backend, or only active 24x7 crypto symbols when main
  // symbol data is off from the LP / backend (filtered by search text).
  const activeQuoteDisplaySymbols = isEditing
    ? quoteSymbols
    : cryptoFallbackState.displaySymbols;

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();

    // During normal market hours, keep every subscribed symbol visible — never
    // hide an individual quiet row just because its tick is older than
    // LIVE_SYMBOL_STALE_MS. When main (non-crypto) symbol data is absent from
    // the backend altogether (e.g. weekends when LP/SuperAdmin turns off
    // Forex/Metals), `cryptoFallbackState.displaySymbols` cleanly narrows the
    // Quotes list to 24x7 crypto symbols while preserving the saved watchlist.
    // Deduplicate symbols so FlatList's `quoteSymbolKeyExtractor` can never emit
    // duplicate React keys if persisted or server watchlist entries overlap.
    const seen = new Set<string>();
    const result: string[] = [];
    for (let i = 0; i < activeQuoteDisplaySymbols.length; i += 1) {
      const sym = activeQuoteDisplaySymbols[i];
      if (!sym || seen.has(sym)) continue;
      if (q && !sym.toLowerCase().includes(q)) continue;
      seen.add(sym);
      result.push(sym);
    }
    return result;
  }, [activeQuoteDisplaySymbols, deferredSearch]);

  // Scroll the watchlist to a symbol the user just added in the picker, so
  // the confirmation banner is matched by a visible row when they go back.
  // The add appends at the end, which is off-screen on long lists.
  const quoteWatchlistListRef = useRef<FlatList<string>>(null);
  const scrolledToAddedSeqRef = useRef(0);
  const handleQuoteScrollToIndexFailed = useCallback((info: {
    index: number;
    averageItemLength: number;
  }) => {
    quoteWatchlistListRef.current?.scrollToOffset({
      offset: info.averageItemLength * info.index,
      animated: true,
    });
  }, []);

  useEffect(() => {
    const target = lastAddedWatchlistSymbol;
    if (!target || scrolledToAddedSeqRef.current === lastAddedWatchlistSeq) {
      return undefined;
    }
    const targetKey = normalizeQuoteSymbolKey(target);
    const index = filtered.findIndex(
      (symbol) => normalizeQuoteSymbolKey(symbol) === targetKey,
    );
    if (index < 0) {
      return undefined;
    }
    scrolledToAddedSeqRef.current = lastAddedWatchlistSeq;
    const frame = requestAnimationFrame(() => {
      try {
        quoteWatchlistListRef.current?.scrollToIndex({
          index,
          viewPosition: 0.5,
          animated: true,
        });
      } catch {
        // The list will settle on its own; the banner already confirmed the add.
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [filtered]);

  // The saved view mode: 'list' = Advanced view, 'table' = Simple view.
  const quoteViewMode = useUserPreferences((st) => st.quoteViewMode);
  const setQuoteViewMode = useUserPreferences((st) => st.setQuoteViewMode);

  // State of the delayed "prepare the option screens" work:
  // - a number that grows on every cancel, so old delayed work can see it is out of date
  // - the waiting frame request and the waiting timer
  const quoteSheetDestinationPrepRevisionRef = useRef(0);
  const quoteSheetDestinationPrepFrameRef = useRef<number | null>(null);
  const quoteSheetDestinationPrepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // True right after a sheet option was tapped. The sheet closes next, and that close must not end
  // the option's own short pause.
  const quoteSheetOptionCloseExpectedRef = useRef(false);

  // Cancels any waiting preparation: mark old work as out of date, cancel the frame and the timer.
  const cancelPendingQuoteSheetDestinationPreparation = useCallback(() => {
    quoteSheetDestinationPrepRevisionRef.current += 1;
    if (quoteSheetDestinationPrepFrameRef.current !== null) {
      globalThis.cancelAnimationFrame?.(quoteSheetDestinationPrepFrameRef.current);
      quoteSheetDestinationPrepFrameRef.current = null;
    }

    const timer = quoteSheetDestinationPrepTimerRef.current;
    quoteSheetDestinationPrepTimerRef.current = null;
    if (timer !== null) {
      clearTimeout(timer);
    }
  }, []);

  // Called when the symbol options sheet closes.
  const handleQuotesSymbolSheetClosed = useCallback(() => {
    cancelPendingQuoteSheetDestinationPreparation();

    // The close came from an option tap: keep that option's pause, just clear the mark.
    if (quoteSheetOptionCloseExpectedRef.current) {
      quoteSheetOptionCloseExpectedRef.current = false;
      return;
    }

    // Closed by the backdrop or the Back button: cancel any hidden Chart preview
    // started for this ActionSheet and let the prices move again now.
    cancelChartSurfacePrewarmPreview();
    releaseQuoteSheetFeedPause();
  }, [cancelPendingQuoteSheetDestinationPreparation, releaseQuoteSheetFeedPause]);

  // Screen shown: end any pause. Screen hidden: close the sheet, cancel preparation, and release
  // any Quotes sheet feed pause so the newly-focused screen (e.g. Chart Buy/Sell) never inherits
  // a 2.5s-15s live-quote notification or reconnect freeze.
  useEffect(() => {
    if (isScreenFocused) {
      releaseQuoteSheetFeedPause();
    } else {
      hideQuotesSymbolActionSheet();
      cancelPendingQuoteSheetDestinationPreparation();
      releaseQuoteSheetFeedPause();
    }
  }, [
    cancelPendingQuoteSheetDestinationPreparation,
    isScreenFocused,
    releaseQuoteSheetFeedPause,
  ]);

  // When the screen is removed: close the sheet, cancel the preparation and end any pause.
  useEffect(() => {
    return () => {
      hideQuotesSymbolActionSheet();
      cancelPendingQuoteSheetDestinationPreparation();
      releaseQuoteSheetFeedPause();
    };
  }, [
    cancelPendingQuoteSheetDestinationPreparation,
    releaseQuoteSheetFeedPause,
  ]);

  // Runs the action of a sheet option. A short pause of price redraws keeps the rows from
  // competing with the tap (0.9 s, or 2.5 s when the option opens another screen).
  const runQuoteSheetOption = useCallback((action: () => void, options?: QuoteSheetOptionOptions) => {
    const routeChange = options?.routeChange === true;

    // Stop any preparation that is still waiting.
    cancelPendingQuoteSheetDestinationPreparation();

    // Briefly reduce quote-row work so it cannot compete with the option tap.
    pauseQuoteSheetFeed(routeChange ? QUOTE_SHEET_ROUTE_FEED_PAUSE_MS : QUOTE_SHEET_OPTION_FEED_PAUSE_MS);

    // Mark that the coming sheet close is caused by this option.
    quoteSheetOptionCloseExpectedRef.current = true;

    // Run the option. Even if it fails, the mark is cleared right after.
    try {
      action();
    } finally {
      // ActionSheet publishes its close immediately after this callback. Keep
      // the bounded option/route pause for that close, then clear the marker.
      setTimeout(() => {
        quoteSheetOptionCloseExpectedRef.current = false;
      }, 0);
    }
  }, [cancelPendingQuoteSheetDestinationPreparation, pauseQuoteSheetFeed]);

  // Opens the Properties screen or the Market Statistics screen for a symbol.
  /**
   * Properties / Market Statistics — same speed model as New Order:
   * 1) Flip the already-mounted light shell on the UI thread (press turn)
   * 2) After that shell has painted, push the real route behind it
   * Never mount the heavy interactive screens in the press turn.
   */
  const openQuoteInfoForSymbol = useCallback((
    destination: QuoteInfoLaunchDestination,
    sym: string,
  ) => {
    cancelChartSurfacePrewarmPreview();
    // Runs as a sheet option that opens another screen.
    runQuoteSheetOption(() => {
      if (Platform.OS === 'ios' || Platform.OS === 'android') {
        // On iOS and Android, push directly onto the built-in native Stack (UIKit on iOS;
        // Android ScreenStackFragment on Android) so open and Back animate natively without
        // a competing JS launch overlay.
        if (destination === 'properties') {
          safeRouterPush(router, { pathname: '/quotes/properties', params: { symbol: sym } });
        } else {
          safeRouterPush(router, { pathname: '/quotes/market-statistics', params: { symbol: sym } });
        }
        return;
      }

      // The settled-sheet preparation normally makes this a no-op.
      // Reassert the symbol so an unusually fast option tap cannot reveal a
      // retained shell prepared for another row.
      prepareQuoteInfoLaunch(sym);

      // Show the light placeholder screen at once. The returned number identifies this launch.
      const launchRevision = showQuoteInfoLaunch(destination, sym);

      // After the placeholder has painted, open the real screen behind it.
      scheduleQuoteInfoLaunchNavigation(launchRevision, () => {
        try {
          if (destination === 'properties') {
            safeRouterPush(router, { pathname: '/quotes/properties', params: { symbol: sym } });
          } else {
            safeRouterPush(router, { pathname: '/quotes/market-statistics', params: { symbol: sym } });
          }

          // Opening failed: remove the placeholder again.
        } catch {
          hideQuoteInfoLaunch(launchRevision);
        }
      });
    }, { routeChange: true });
  }, [quoteFeedSymbolByDisplay, router, runQuoteSheetOption]);

  // Short helpers for Properties and Market Statistics.
  const openPropertiesForSymbol = useCallback((sym: string) => {
    // Ensure both the Properties screen module and contract specification start warming
    // on the exact press turn in parallel with the instant launch shell.
    void preloadDeferredRouteModule(
      SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
      loadSymbolPropertiesScreenRoute,
    );
    prefetchSymbolSpecification(sym);
    openQuoteInfoForSymbol('properties', sym);
  }, [openQuoteInfoForSymbol]);

  const openMarketStatisticsForSymbol = useCallback((sym: string) => {
    openQuoteInfoForSymbol('market-statistics', sym);
  }, [openQuoteInfoForSymbol]);

  // Chart option: switch to the Chart tab, showing this symbol.
  const openChartTabForSymbol = useCallback((sym: string) => {
    runQuoteSheetOption(() => {
      // Set the chart symbol (the broker's exact name) and start loading its candle history.
      // Commit the requested symbol before revealing the retained Chart tab.
      // Revealing first briefly exposed the previous symbol's OHLC (for
      // example XAUUSD while BTCUSD was opening), which is incorrect even for
      // a single frame. The history warm-up is exact backend candle data; it
      // never builds OHLC from Bid/Ask or another symbol.
      const targetSymbol = quoteFeedSymbolByDisplay.get(sym) ?? sym; const chartTimeframe = prepareChartSymbol(targetSymbol);
      preloadMountedSidebarTab('/chart');
      requestChartSurfacePrewarm({ symbol: targetSymbol, timeframe: chartTimeframe, immediate: true });
      const chartPrefetchPromise = prefetchChartSelectionHistory(targetSymbol, chartTimeframe);
      void chartPrefetchPromise.then((count) => {
        if (count > 0) {
          notifyChartSurfacePrefetchReady(targetSymbol, chartTimeframe);
        }
      });


      // Shows the Chart tab.
      const revealRequestedChart = () => {
        // First flip the already-mounted Chart tab into view at once.
        const visualRevision = showFastTabVisual('chart');

        // The flip worked: let the navigator follow, through the mounted tab handler when there is
        // one, otherwise with a normal route change.
        if (visualRevision !== null) {
          if (!navigateMountedSidebarTab('/chart')) {
            safeRouterPush(router, '/(tabs)/chart');
          }

          // The fast flip is not possible: just open the Chart route.
        } else {
          safeRouterPush(router, '/(tabs)/chart');
        }
      };

      // Show Chart after the next drawn frame (at most 34 ms from now).
      // Give the chartSymbol store update one bounded paint boundary to reach
      // the already-mounted Chart tree. The 34 ms fallback matters on Android,
      // where a throttled requestAnimationFrame must never hold a confirmed
      // Chart tap for seconds. During this short handoff Quotes remains visible
      // instead of exposing OHLC owned by the previous symbol.
      scheduleQuoteSheetVisualBoundary(revealRequestedChart);
    }, { routeChange: true });
  }, [quoteFeedSymbolByDisplay, router, runQuoteSheetOption]);

  // For users who are not logged in: open the "create demo account" form or the login form.
  const openGuestAccountEntryForSymbol = useCallback((form: 'demo' | 'login') => {
    cancelChartSurfacePrewarmPreview();
    runQuoteSheetOption(() => {
      requestAccountEntry(form);
    });
  }, [runQuoteSheetOption]);

  // New Order option: open the order ticket for this symbol.
  const openOrderTicketForSymbol = useCallback((sym: string) => {
    cancelChartSurfacePrewarmPreview();
    // No trading session: this shows the login prompt instead, and we stop here.
    if (requestOrrnnDemoTradeAuth({
      kind: 'order-ticket',
      symbol: sym,
      origin: 'quotes',
    })) {
      return;
    }

    // Runs as a sheet option that opens another screen.
    runQuoteSheetOption(() => {
      if (Platform.OS === 'ios' || Platform.OS === 'android') {
        // On iOS and Android, push directly onto the built-in native Stack so Order Ticket
        // opens and pops natively (with progressive Frame-0 shell inside OrderTicketScreen)
        // without the competing JS OrderTicketLaunchHost cover.
        safeRouterPush(router, { pathname: '/trade/order-ticket', params: { symbol: sym, origin: 'quotes' } });
        prefetchOrderTicketData(resolveTradingLoginString(), sym);
        return;
      }

      // Show a ready, ticket-shaped screen immediately.
      // Reassert the symbol so an unusually fast option tap cannot reveal a
      // retained shell prepared for another row.
      prepareOrderTicketLaunch(sym, 'quotes');

      // The returned number identifies this launch.
      const launchRevision = showOrderTicketLaunch(sym, 'quotes');

      // Open the fully interactive ticket after the ready screen has painted.
      scheduleOrderTicketLaunchNavigation(launchRevision, () => {
        try {
          // The real order ticket screen, told that it was opened from Quotes.
          safeRouterPush(router, { pathname: '/trade/order-ticket', params: { symbol: sym, origin: 'quotes' } });

          // Opening failed: remove the placeholder again.
        } catch {
          hideOrderTicketLaunch(launchRevision);
        }
      });
    }, { routeChange: true });
  }, [quoteFeedSymbolByDisplay, router, runQuoteSheetOption]);

  // On-demand tap action sheet config lookup (builds and caches configs strictly when a row is
  // tapped instead of eagerly allocating ~400 configs + ~2,200 closures for the entire watchlist).
  const quoteTapActionSheetConfigs = useMemo(() => {
    const configs = new Map<string, QuotesSymbolActionSheetConfig>();
    const allowedSymbols = new Set<string>();
    quoteSymbols.forEach((sym) => {
      allowedSymbols.add(sym);
    });
    cryptoFallbackState.extraDisplaySymbols.forEach((sym) => {
      allowedSymbols.add(sym);
    });

    const buildQuoteTapActionSheetConfig = (sym: string): QuotesSymbolActionSheetConfig => {
      const displayName = fmt.symbol(sym);
      return {
        // Title: the symbol name and its description.
        title: `${displayName}: ${describeMarketSymbol(sym)}`,

        // A text made of everything the sheet shows. The sheet builds its row keys from it, so the
        // rows are redrawn when any shown text changes (for example after a language change).
        visualKey: [
          'quotes',
          'tap',
          sym,
          quoteViewMode,
          describeMarketSymbol(sym),
          isLoggedIn ? t('Order') : `${t('Create Demo Account')}|${t('Login')}`,
          t('Chart'),
          t('Market Statistics'),
          t('Properties'),
          t('Simple view mode'),
          t('Advanced view mode'),
        ].join('|'),

        // Called when the sheet closes.
        onClose: handleQuotesSymbolSheetClosed,

        // The option rows. Each one reacts as soon as the finger touches it.
        actions: [
          // Logged in: Order. Guests: Create Demo Account and Login instead.
          ...(isLoggedIn
            ? [
              // Opens the order ticket for this symbol.
              {
                label: t('Order'),
                icon: 'add-circle-outline' as const,
                activateOnPressIn: true,
                onPress: () => openOrderTicketForSymbol(sym),
              },
            ]
            : [
              {
                label: t('Create Demo Account'),
                icon: 'person-add-outline' as const,
                activateOnPressIn: true,
                onPress: () => openGuestAccountEntryForSymbol('demo'),
              },
              {
                label: t('Login'),
                icon: 'log-in-outline' as const,
                activateOnPressIn: true,
                onPress: () => openGuestAccountEntryForSymbol('login'),
              },
            ]),

          // Switches to the ready Chart tab and shows this symbol.
          {
            label: t('Chart'),
            icon: 'stats-chart-outline' as const,
            activateOnPressIn: true,
            onPress: () => openChartTabForSymbol(sym),
          },

          // Opens live spread, price-change, high/low, day range, and market sentiment statistics.
          {
            label: t('Market Statistics'),
            icon: 'pulse-outline' as const,
            activateOnPressIn: true,
            onPress: () => openMarketStatisticsForSymbol(sym),
          },

          // Opens broker contract specification (contract size, swaps, margin rates & trading hours).
          {
            label: t('Properties'),
            icon: 'document-text-outline' as const,
            activateOnPressIn: true,
            onPress: () => openPropertiesForSymbol(sym),
          },

          // Both view modes are listed; the currently-active one is shown
          // disabled (via `selected`) and you tap the other to switch.
          // The quotes rows treat viewMode === 'table' as the simple view.
          // Toggles the watchlist layout to Simple mode (less data density, table view).
          {
            label: t('Simple view mode'),
            icon: 'list-outline' as const,
            activateOnPressIn: true,
            selected: quoteViewMode === 'table',
            onPress: () => {
              cancelChartSurfacePrewarmPreview();
              // Save the new view mode, through the option runner (short pause).
              runQuoteSheetOption(() => {
                setQuoteViewMode('table');
              });
            },
          },

          // Toggles the watchlist layout to Advanced mode (high data density, list view showing spread, high/low, etc.).
          {
            label: t('Advanced view mode'),
            icon: 'grid-outline' as const,
            activateOnPressIn: true,
            selected: quoteViewMode === 'list',
            onPress: () => {
              cancelChartSurfacePrewarmPreview();
              runQuoteSheetOption(() => {
                setQuoteViewMode('list');
              });
            },
          },
        ],
      };
    };

    return {
      get(sym: string): QuotesSymbolActionSheetConfig | undefined {
        if (!allowedSymbols.has(sym)) {
          return undefined;
        }
        let config = configs.get(sym);
        if (!config) {
          if (configs.size >= 16) {
            configs.clear();
          }
          config = buildQuoteTapActionSheetConfig(sym);
          configs.set(sym, config);
        }
        return config;
      },
    };

    // Rebuilt only when the watchlist, fallback rows, view mode, login or language changes.
  }, [cryptoFallbackState.extraDisplaySymbols, handleQuotesSymbolSheetClosed, isLoggedIn, openChartTabForSymbol, openGuestAccountEntryForSymbol, openMarketStatisticsForSymbol, openOrderTicketForSymbol, openPropertiesForSymbol, quoteSymbols, quoteViewMode, runQuoteSheetOption, setQuoteViewMode, t]);

  // On-demand shorter menu for a long press on a row: Chart, Properties and Hide.
  const quoteLongPressActionSheetConfigs = useMemo(() => {
    const configs = new Map<string, QuotesSymbolActionSheetConfig>();
    const watchlistSymbolSet = new Set<string>();
    const allowedSymbols = new Set<string>();
    quoteSymbols.forEach((sym) => {
      watchlistSymbolSet.add(sym);
      allowedSymbols.add(sym);
    });
    cryptoFallbackState.extraDisplaySymbols.forEach((sym) => {
      allowedSymbols.add(sym);
    });

    const buildQuoteLongPressActionSheetConfig = (sym: string): QuotesSymbolActionSheetConfig => ({
      // Title: only the symbol name.
      title: fmt.symbol(sym),

      // Text made of everything the menu shows (used for the row keys).
      visualKey: [
        'quotes',
        'long',
        sym,
        t('Chart'),
        t('Properties'),
        t('Hide'),
      ].join('|'),
      onClose: handleQuotesSymbolSheetClosed,
      actions: [
        // Switches to the Chart tab and loads this specific symbol's chart data.
        {
          label: t('Chart'),
          icon: 'stats-chart-outline' as const,
          activateOnPressIn: true,
          onPress: () => openChartTabForSymbol(sym),
        },

        // Properties: dedicated contract specification screen.
        { label: t('Properties'), activateOnPressIn: true, onPress: () => openPropertiesForSymbol(sym), icon: 'document-text-outline' as const },

        // Hide (shown in red): removes the symbol from the watchlist (or dismisses a temporary fallback row).
        {
          label: t('Hide'),
          icon: 'eye-off-outline' as const,
          danger: true,
          activateOnPressIn: true,
          onPress: () => {
            cancelChartSurfacePrewarmPreview();
            runQuoteSheetOption(() => {
              dismissFallbackSymbol(sym);
              if (watchlistSymbolSet.has(sym)) {
                removeQuoteSymbol(sym);
                syncServerRemove(sym);
              }
            });
          },
        },
      ],
    });

    return {
      get(sym: string): QuotesSymbolActionSheetConfig | undefined {
        if (!allowedSymbols.has(sym)) {
          return undefined;
        }
        let config = configs.get(sym);
        if (!config) {
          if (configs.size >= 16) {
            configs.clear();
          }
          config = buildQuoteLongPressActionSheetConfig(sym);
          configs.set(sym, config);
        }
        return config;
      },
    };
  }, [cryptoFallbackState.extraDisplaySymbols, dismissFallbackSymbol, handleQuotesSymbolSheetClosed, openChartTabForSymbol, openPropertiesForSymbol, quoteSymbols, removeQuoteSymbol, runQuoteSheetOption, syncServerRemove, t]);

  // After the sheet has opened and settled (one frame plus 300 ms), quietly prepare the screens
  // its options can open for this symbol: the order ticket and the Properties / Market Statistics
  // placeholders. For a normal tap it also starts loading the chart history. Doing this later
  // keeps the sheet's opening smooth.
  const prepareSymbolDestinationShellsAfterSheetSettle = useCallback((
    sym: string,
    prefetchChartHistory: boolean,
  ) => {
    // Cancel older preparation work and remember the current number.
    cancelPendingQuoteSheetDestinationPreparation();
    const revision = quoteSheetDestinationPrepRevisionRef.current;

    // The preparation itself.
    const prepareDestinationShells = () => {
      // A newer press or a close cancelled this work: stop.
      if (quoteSheetDestinationPrepRevisionRef.current !== revision) {
        return;
      }

      quoteSheetDestinationPrepTimerRef.current = null;

      // Normal tap only: load the chart candle history for this symbol in the background.
      // Keep query/cache work out of the sheet-open callback. On a cold bundle
      // it can synchronously notify the retained Chart tree and steal the first
      // Quotes animation frame. A normal row tap still warms its exact symbol,
      // but only after the dedicated sheet has visibly settled.
      if (prefetchChartHistory) {
        const { chartTimeframe } = useUserPreferences.getState(); const targetSymbol = quoteFeedSymbolByDisplay.get(sym) ?? sym;
        const allowSpeculativePrewarm = !shouldConserveDeviceMemory() && hasConfirmedHighRamDevice();
        if (allowSpeculativePrewarm) {
          preloadMountedSidebarTab('/chart');
          requestChartSurfacePrewarm({ symbol: targetSymbol, timeframe: chartTimeframe });
        }
        const chartPrefetchPromise = prefetchChartSelectionHistory(targetSymbol, chartTimeframe);
        void chartPrefetchPromise.then((count) => {
          if (count > 0) {
            notifyChartSurfacePrefetchReady(targetSymbol, chartTimeframe);
          }
        });
      }

      // Get the order ticket, quote info placeholders, and Properties module/spec ready for this symbol.
      prepareOrderTicketLaunch(sym, 'quotes');
      prepareQuoteInfoLaunch(sym);
      if (!shouldConserveDeviceMemory() && hasConfirmedHighRamDevice()) {
        void preloadDeferredRouteModule(
          SYMBOL_PROPERTIES_ROUTE_MODULE_CACHE_KEY,
          loadSymbolPropertiesScreenRoute,
        );
      }
      prefetchSymbolSpecification(sym);
    };

    // Runs after the next frame: start the 300 ms wait, unless the work was cancelled.
    const startSettleDelay = () => {
      if (quoteSheetDestinationPrepRevisionRef.current !== revision) {
        return;
      }

      quoteSheetDestinationPrepFrameRef.current = null;
      quoteSheetDestinationPrepTimerRef.current = setTimeout(
        prepareDestinationShells,
        QUOTE_SHEET_DESTINATION_PREP_DELAY_MS,
      );
    };

    // Wait for the next frame when possible.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      quoteSheetDestinationPrepFrameRef.current =
        globalThis.requestAnimationFrame(startSettleDelay);

      return;
    }

    // Without frame callbacks: one timer of 300 ms plus about one frame (16 ms).
    quoteSheetDestinationPrepTimerRef.current = setTimeout(
      prepareDestinationShells,
      QUOTE_SHEET_DESTINATION_PREP_DELAY_MS + 16,
    );
  }, [cancelPendingQuoteSheetDestinationPreparation, quoteFeedSymbolByDisplay]);

  // Opens a symbol sheet in the same moment as the confirmed tap. gestureSequence is the number of
  // the press that asked for it (missing when no press is tracked).
  const openQuotesSymbolSheet = useCallback((
    config: QuotesSymbolActionSheetConfig,
    actionName: string,
    sym: string,
    gestureSequence?: number,
  ) => {
    // Is the press that asked for this sheet still the newest one, on this row, confirmed and not
    // cancelled?
    const currentGestureIsAccepted = () => {
      // No press number: nothing to check.
      if (gestureSequence === undefined) {
        return true;
      }

      const currentGesture = quoteSheetPressGestureRef.current;

      return currentGesture.sequence === gestureSequence
        && currentGesture.symbol === sym
        && currentGesture.accepted
        && !currentGesture.cancelled;
    };

    // A newer press or a cancel came first: do not open, and let the prices move again.
    if (!currentGestureIsAccepted()) {
      releaseQuoteSheetFeedPause();
      return;
    }

    // Open the sheet now (the timing helper reports slow taps), then start the delayed preparation
    // of the option screens. Chart history is only loaded for a normal tap.
    runImmediateAction(actionName, () => {
      pauseQuoteSheetFeed();
      presentQuotesSymbolActionSheet(config);
      prepareSymbolDestinationShellsAfterSheetSettle(
        sym,
        actionName === 'quotes.symbolSheet.tap.open',
      );
    });
  }, [
    pauseQuoteSheetFeed,
    prepareSymbolDestinationShellsAfterSheetSettle,
    releaseQuoteSheetFeedPause,
  ]);

  // Stops the "finger lifted" timer, if one is waiting.
  const clearQuoteSheetPressOutTimer = useCallback(() => {
    if (quoteSheetPressOutTimerRef.current) {
      clearTimeout(quoteSheetPressOutTimerRef.current);
      quoteSheetPressOutTimerRef.current = null;
    }
  }, []);

  // Gives up the current press (the finger moved, the list scrolled, or the finger lifted with no
  // tap). Returns true when it did.
  const cancelSymbolSheetPreview = useCallback((sequence?: number) => {
    const gesture = quoteSheetPressGestureRef.current;

    // The press is already decided, or a newer press has started: leave it alone.
    if (
      gesture.accepted ||
      gesture.cancelled ||
      (sequence !== undefined && gesture.sequence !== sequence)
    ) {
      return false;
    }

    // Mark the press as cancelled and let the prices move again.
    gesture.cancelled = true;
    gesture.start = null;
    releaseQuoteSheetFeedPause();

    return true;
  }, [releaseQuoteSheetFeedPause]);

  // Finger down on a row. Record the new press without freezing live watchlist prices so
  // browsing or starting a scroll never stalls live ticks; pausing waits for a confirmed tap.
  const handleSymbolPressIn = useCallback((sym: string, event: GestureResponderEvent) => {
    // Stop timers and preparation left over from an older press.
    clearQuoteSheetPressOutTimer();
    cancelPendingQuoteSheetDestinationPreparation();

    // Give the press a new number and save its row and starting point.
    const sequence = ++quoteSheetPressSequenceRef.current;
    quoteSheetPressGestureRef.current = {
      sequence,
      symbol: sym,
      start: getQuoteSheetPressPoint(event),
      accepted: false,
      cancelled: false,
    };
  }, [
    cancelPendingQuoteSheetDestinationPreparation,
    clearQuoteSheetPressOutTimer,
  ]);

  // Finger moving on a row: after more than 10 px it is a scroll, so give the press up.
  const handleSymbolPressMove = useCallback((event: GestureResponderEvent) => {
    const gesture = quoteSheetPressGestureRef.current;

    // No tracked press, already decided, or still close to the start: nothing to do.
    if (
      !gesture.start ||
      gesture.accepted ||
      gesture.cancelled ||
      !hasQuoteSheetPressMovedBeyondThreshold(gesture.start, getQuoteSheetPressPoint(event))
    ) {
      return;
    }

    cancelSymbolSheetPreview(gesture.sequence);
  }, [cancelSymbolSheetPreview]);

  // Finger lifted. Wait 160 ms for the tap to be confirmed; without a tap by then, give the press
  // up.
  const handleSymbolPressOut = useCallback((sym: string) => {
    const gesture = quoteSheetPressGestureRef.current;

    // Another row, or the press is already decided: ignore.
    if (gesture.symbol !== sym || gesture.accepted || gesture.cancelled) {
      return;
    }

    clearQuoteSheetPressOutTimer();
    const sequence = gesture.sequence;
    quoteSheetPressOutTimerRef.current = setTimeout(() => {
      quoteSheetPressOutTimerRef.current = null;
      cancelSymbolSheetPreview(sequence);
    }, QUOTE_SHEET_PRESS_OUT_CANCEL_DELAY_MS);
  }, [cancelSymbolSheetPreview, clearQuoteSheetPressOutTimer]);

  // Confirmed tap on a row.
  /**
   * Opens the symbol options immediately, then prepares their screens while
   * the user is deciding which option to tap.
   */
  const handleSymbolTap = useCallback((sym: string, event?: GestureResponderEvent) => {
    // The add screen is open: ignore taps on rows.
    if (showAddModal || quotesAddSymbolHostController.isVisible()) return;

    // The prepared sheet for this symbol.
    const config = quoteTapActionSheetConfigs.get(sym);
    if (config) {
      const gesture = quoteSheetPressGestureRef.current;

      // This row has a tracked press: check it first.
      if (gesture.symbol === sym) {
        // The press was cancelled, or the finger ended too far from where it started: no sheet.
        if (
          gesture.cancelled ||
          (
            gesture.start &&
            event &&
            hasQuoteSheetPressMovedBeyondThreshold(gesture.start, getQuoteSheetPressPoint(event))
          )
        ) {
          cancelSymbolSheetPreview(gesture.sequence);
          return;
        }

        // Accept the press: from now on it cannot be cancelled.
        gesture.accepted = true;
        gesture.start = null;
        clearQuoteSheetPressOutTimer();
      }

      // Open the sheet, with this press's number when it is tracked.
      openQuotesSymbolSheet(
        config,
        'quotes.symbolSheet.tap.open',
        sym,
        gesture.symbol === sym ? gesture.sequence : undefined,
      );
    }
  }, [cancelSymbolSheetPreview, clearQuoteSheetPressOutTimer, openQuotesSymbolSheet, quoteTapActionSheetConfigs, showAddModal]);

  // Long press on a row: the same steps, with the shorter menu.
  /**
   * Callback triggered when a user long-presses on a symbol row, typically opening a context menu with options like 'Chart', 'Details', or 'Remove'.
   */
  const handleSymbolLongPress = useCallback((sym: string) => {
    if (showAddModal || quotesAddSymbolHostController.isVisible()) return;
    const config = quoteLongPressActionSheetConfigs.get(sym);
    if (config) {
      const gesture = quoteSheetPressGestureRef.current;
      if (gesture.symbol === sym) {
        // The press was cancelled (the finger moved): no menu.
        if (gesture.cancelled) {
          return;
        }

        // Accept the press and open the menu.
        gesture.accepted = true;
        gesture.start = null;
        clearQuoteSheetPressOutTimer();
      }

      openQuotesSymbolSheet(
        config,
        'quotes.symbolSheet.longPress.open',
        sym,
        gesture.symbol === sym ? gesture.sequence : undefined,
      );
    }
  }, [clearQuoteSheetPressOutTimer, openQuotesSymbolSheet, quoteLongPressActionSheetConfigs, showAddModal]);

  // When the screen is removed, stop the "finger lifted" timer.
  useEffect(() => () => {
    clearQuoteSheetPressOutTimer();
  }, [clearQuoteSheetPressOutTimer]);

  // Save the new search text.
  /**
   * Handles user input in the symbol search bar, updating the filtered list of available instruments.
   */
  const handleSearchChange = useCallback((text: string) => {
    setSearch(text);
  }, []);

  // Hoist FlatList scroll handlers so QuotesScreenInner passes referentially stable callbacks
  // without allocating inline closures or spreading a fresh handler object on every render.
  const handleQuotesScrollCancelPreview = useCallback(() => {
    cancelSymbolSheetPreview();
  }, [cancelSymbolSheetPreview]);
  const quotesIosScrollPauseOptions = useMemo(
    () => ({
      onScrollBeginDrag: handleQuotesScrollCancelPreview,
      onMomentumScrollBegin: handleQuotesScrollCancelPreview,
    }),
    [handleQuotesScrollCancelPreview],
  );
  const {
    onScrollBeginDrag: handleQuotesScrollBeginDrag,
    onScrollEndDrag: handleQuotesScrollEndDrag,
    onMomentumScrollBegin: handleQuotesMomentumScrollBegin,
    onMomentumScrollEnd: handleQuotesMomentumScrollEnd,
  } = useIosScrollPauseHandlers(quotesIosScrollPauseOptions);

  // Memoize empty / loading state so FlatList doesn't re-reconcile its empty slot on every render.
  const showCatalogEmptyRetry = shouldShowQuotesCatalogRetry({
    search,
    isEditing,
    feedAwareSymbolCount: feedAwareSymbols.length,
    catalogIsLoading,
    catalogIsFetching,
    catalogIsError,
    catalogErrorIsLifecycleAbort,
    hasActiveMarketSource,
    isNetworkOffline,
    bootstrapGraceElapsed,
  });
  const quotesListEmptyComponent = useMemo(
    () =>
      showInitialQuotesSkeleton ? (
        <QuoteInitialSkeletonRows
          isDark={isDark}
          palette={palette}
          cardBackground={animatedCardBackground}
          viewMode={quoteViewMode}
          layout={quoteCardLayout}
          active={isScreenFocused}
        />
      ) : (
        <View
          style={[
            s.emptyWrap,
            { backgroundColor: palette.emptyBg, borderColor: palette.cardBorder },
          ]}
        >
          <Text style={[s.emptyTitle, { color: T.text }]}>
            {search.trim()
              ? t('No matching instruments')
              : isEditing
                ? t('Watchlist is empty')
                : showCatalogEmptyRetry
                  ? (isNetworkOffline ? t('No internet connection') : t('Unable to load market quotes'))
                  : t('Awaiting live instruments')}
          </Text>

          <Text style={[s.emptyText, { color: palette.secondaryText }]}>
            {search.trim()
              ? t('Try a broader search term or add another instrument to the desk.')
              : isEditing
                ? t('Add instruments to start building the quotes watchlist.')
                : showCatalogEmptyRetry
                  ? (isNetworkOffline
                    ? t('Check your internet connection and tap Retry to load market quotes.')
                    : t('Connection is slow or timed out. Tap Retry to reload market quotes.'))
                  : t('Instruments will appear here as soon as fresh quotes start streaming.')}
          </Text>

          {showCatalogEmptyRetry ? (
            <FastPressable
              onPress={handleRetryQuotesCatalog}
              unstable_pressDelay={0}
              latencyLabel="quotes.catalog.retry"
              accessibilityRole="button"
              accessibilityLabel={t('Retry')}
              style={[
                s.emptyRetryBtn,
                {
                  borderColor: isDark ? 'rgba(96,165,250,0.45)' : T.trading.buy.primary,
                  backgroundColor: isDark ? 'rgba(59,130,246,0.14)' : 'rgba(37,99,235,0.08)',
                },
              ]}
            >
              <Text
                style={[
                  s.emptyRetryText,
                  { color: isDark ? '#60A5FA' : T.trading.buy.primary },
                ]}
              >
                {t('Retry')}
              </Text>
            </FastPressable>
          ) : null}
        </View>
      ),
    [
      T.text,
      T.trading.buy.primary,
      animatedCardBackground,
      handleRetryQuotesCatalog,
      isDark,
      isEditing,
      isNetworkOffline,
      isScreenFocused,
      palette,
      quoteCardLayout,
      quoteViewMode,
      search,
      showCatalogEmptyRetry,
      showInitialQuotesSkeleton,
      t,
    ],
  );

  // O(1) index map for watchlist edit mode (avoids O(N^2) indexOf scans with 1,000+ symbols).
  const quoteSymbolIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    for (let i = 0; i < quoteSymbols.length; i += 1) {
      map.set(quoteSymbols[i], i);
    }
    return map;
  }, [quoteSymbols]);

  // Draws one list row: an edit row in edit mode, otherwise a live quote card.
  const renderQuoteItem = useCallback(({ item: sym, index }: { item: string; index: number }) => {
    // Edit mode.
    if (isEditing) {
      // The place in the full watchlist (the shown list may be filtered by the search).
      const globalIndex = quoteSymbolIndexMap.get(sym) ?? -1;

      return (
        <EditQuoteRow
          symbol={sym}
          index={globalIndex}
          total={quoteSymbols.length}
          T={rowT}
          isDark={rowIsDark}
          cardBackground={animatedCardBackground}

          // Remove here and on the server; move up or down by one place.
          onRemove={() => { removeQuoteSymbol(sym); syncServerRemove(sym); }}
          onMoveUp={() => moveQuote(globalIndex, globalIndex - 1)}
          onMoveDown={() => moveQuote(globalIndex, globalIndex + 1)}
        />
      );
    }

    // Normal mode: a live quote card wrapped in row-local visibility subscription.
    return (
      <QuoteListRow
        visibilityStore={quoteVisibilityStore}
        sym={sym}
        index={index}
        feedSymbol={quoteFeedSymbolByDisplay.get(sym) ?? sym}
        T={rowT}
        isDark={rowIsDark}
        cardBackground={animatedCardBackground}
        viewMode={quoteViewMode}
        quoteStickyFeedActive={quoteStickyFeedActive}
        feedActionsAllowed={scopedFeedActionsAllowed}
        feedHealthReason={scopedFeedHealth.reasonCategory}
        quoteFeedHealthStatus={quoteFeedHealthStatus}
        handleSymbolPressIn={handleSymbolPressIn}
        handleSymbolPressOut={handleSymbolPressOut}
        handleSymbolPressMove={handleSymbolPressMove}
        handleSymbolTap={handleSymbolTap}
        handleSymbolLongPress={handleSymbolLongPress}
        quoteCardLayout={quoteCardLayout}
        fontScale={fontScale}
      />
    );

    // Every value the row drawing uses. Visibility changes stay per-row in QuoteListRow.
  }, [
    rowT,
    animatedCardBackground,
    fontScale,
    handleSymbolLongPress,
    handleSymbolPressIn,
    handleSymbolPressMove,
    handleSymbolPressOut,
    handleSymbolTap,
    rowIsDark,
    isEditing,
    moveQuote,
    quoteSymbolIndexMap,
    quoteSymbols.length,
    quoteFeedSymbolByDisplay,
    quoteViewMode,
    quoteStickyFeedActive,
    quoteVisibilityStore,
    scopedFeedActionsAllowed,
    scopedFeedHealth.reasonCategory,
    quoteFeedHealthStatus,
    removeQuoteSymbol,
    syncServerRemove,
    quoteCardLayout,
  ]);

  // What the user sees, from top to bottom: the top bar (with the search field that opens over
  // it), the "Updated / Speed / Status" line, the feed banner and the list of quote cards.
  return (
    // The whole screen.
    <View style={s.root}>
      {/* The full-screen background color, drawn behind everything. */}
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFillObject,
          { backgroundColor: animatedFullscreenBackground },
        ]}
      />

      {/* Safe-area wrapper. No bottom padding (the tab bar is below), and see-through so the
          background above shows. The old inner screen view is folded into this wrapper:
          same flex fill and zero top padding, one less nested container. */}
      <Screen noBottomInset style={{ backgroundColor: 'transparent', flex: 1, paddingTop: 0 }}>
          {/* Top bar with the title "Quotes" and two buttons on the right. It sits inside the
              search bar component: tapping the search button makes the search field grow out of
              that button and cover this bar (glass on iOS, a normal solid bar on Android). */}
          <QuotesHeaderSearch
            open={quoteSearchOpen}
            active={isScreenFocused}
            value={search}
            onChangeText={handleSearchChange}
            onRequestClose={closeQuoteSearch}
            placeholder={t('Search symbols ...')}
            closeLabel={t('Close')}
            clearLabel={t('Clear')}
            isDark={isDark}
            textColor={T.text}
            mutedColor={T.textMuted}
            placeholderColor={palette.searchPlaceholder}
            surfaceColor={palette.searchBg}
            borderColor={palette.searchBorder}
          >
            <AppHeader
              title={t('Quotes')}
              noBorder
              rightActions={
                <View style={s.headerActions}>
                  {/* The + button: opens the "Add symbol" screen. It reacts at the first touch. */}
                  <FastPressable
                    onPress={openAddSymbolModal}
                    activateOnPressIn
                    latencyLabel="quotes.addAsset.open"
                    activateOnTouchStart
                    unstable_pressDelay={0}
                    hitSlop={12}
                    style={[
                      s.headerActionButton,
                      { backgroundColor: palette.actionBg, borderColor: palette.actionBorder },
                    ]}
                  >
                    <Ionicons name="add-outline" size={20} color={T.text} />
                  </FastPressable>

                  {/* The search button: opens the search field. On Android it reacts at the first
                      touch; on iOS it waits for a completed tap, like the menu button. */}
                  <FastPressable
                    onPress={openQuoteSearch}
                    activateOnPressIn={Platform.OS !== 'ios'}
                    latencyLabel="quotes.search.open"
                    activateOnTouchStart={Platform.OS !== 'ios'}
                    unstable_pressDelay={0}
                    hitSlop={12}
                    accessibilityRole="button"
                    accessibilityLabel={t('Search symbols ...')}
                    style={[
                      s.headerActionButton,
                      { backgroundColor: palette.actionBg, borderColor: palette.actionBorder },
                    ]}
                  >
                    <Ionicons name="search" size={18} color={T.text} />
                  </FastPressable>
                </View>
              }
            />
          </QuotesHeaderSearch>

          {/* The line under the top bar: "Server Time: HH:MM:SS" on the left, clickable "Ping"
              (gateway time / trade time toggle) on the right. */}
          <View style={s.subheaderRow}>
            {/* Broker time of the newest price. The key makes it start fresh when the broker, the
                login or the demo mode changes. */}

            {/* Tick the 1s clock only while Quotes is the visible tab — an
                always-on interval re-rendered this retained screen forever. */}
            <BrokerQuoteUpdatedTime
              key={`${quoteLiveProofGenerationKey}:${selectedBrokerId}:${isPublicDemoMarket}`}
              style={[s.subLeft, { color: palette.secondaryText }]}
              active={isScreenFocused}
              symbols={quoteFeedSymbols}
            />

            {/* Right side: clickable Ping (gateway time by default; tap to view trade time). */}
            <View style={s.subheaderStatus}>
              <QuotesPingControl
                T={T}
                palette={palette}
                active={isScreenFocused}
                generationKey={quoteLiveProofGenerationKey}
              />
            </View>
          </View>

          {/* The feed warning banner, for logged-in users only. */}
          {isLoggedIn ? (
            <FeedHealthBanner
              state={scopedFeedHealth}
              brokerName={activeFeedBrokerName}
              T={T}
              onRetry={retryActiveFeed}
            />
          ) : null}

          {/* The watchlist. FlatList only draws the rows that are near the screen. The search field
              lives in the top bar (QuotesHeaderSearch above), so the list starts right here. */}
          <FlatList
            ref={quoteWatchlistListRef}
            onScrollToIndexFailed={handleQuoteScrollToIndexFailed}

            // No rows while the grey loading rows show; otherwise the symbols that match the
            // search.
            data={showInitialQuotesSkeleton ? EMPTY_QUOTE_SYMBOLS : filtered}

            // Each row is identified by its symbol.
            keyExtractor={quoteSymbolKeyExtractor}

            // A text made of every outside value the rows depend on (theme, edit mode, view mode,
            // layout, feed health reason/actions, loading). When it changes, the list draws its rows again.
            extraData={`${rowIsDark ? 'dark' : 'light'}:${isEditing ? 'edit' : 'view'}:${quoteViewMode}:${stackedQuoteLayout ? 'stacked' : 'inline'}:${scopedFeedHealth.reasonCategory}:${scopedFeedActionsAllowed ? 'live' : 'blocked'}:${showInitialQuotesSkeleton ? 'initial-loading' : 'ready'}`}
            renderItem={renderQuoteItem}

            // Text and metadata can grow: let FlatList measure real row heights.
            style={s.list}
            contentContainerStyle={listContentContainerStyle}
            showsVerticalScrollIndicator={false}

            // No scrolling while the loading rows show.
            scrollEnabled={!showInitialQuotesSkeleton}

            // Rows can be tapped while the keyboard is open. On iOS a scroll may cancel a touch on
            // a row.
            // Quotes are websocket-driven, so pull-to-refresh is intentionally
            // removed. These FlatList limits keep row mounting work bounded so
            // Android's touch responder is not starved during heavy tick flow.
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}

            // When the list starts to scroll (by finger or by momentum), give up any row press so
            // no sheet opens by mistake, and pause live quote commits on iOS until scroll settles.
            // Hoisted from legacy inline `onScrollBeginDrag={() => cancelSymbolSheetPreview()}` and
            // `onMomentumScrollBegin={() => cancelSymbolSheetPreview()}` props into memoized
            // `useIosScrollPauseHandlers` callbacks with zero per-render object spreads.
            onScrollBeginDrag={handleQuotesScrollBeginDrag}
            onScrollEndDrag={handleQuotesScrollEndDrag}
            onMomentumScrollBegin={handleQuotesMomentumScrollBegin}
            onMomentumScrollEnd={handleQuotesMomentumScrollEnd}

            // Android Fabric: never detach off-screen subviews here. The clipping
            // state in ReactViewGroup.updateClippingToRect desyncs when children
            // mount/mutate dynamically and crashes SurfaceMountingManager.addViewAt;
            // windowSize already bounds how many rows stay mounted.
            removeClippedSubviews={false}

            // First draw: keep initial render count constant across focus toggles to avoid remount churn.
            initialNumToRender={QUOTE_INITIAL_LIVE_ROW_COUNT}

            // Tell the screen which rows are on screen (those rows get live redraws).
            viewabilityConfig={QUOTE_ROW_VIEWABILITY_CONFIG}
            onViewableItemsChanged={handleViewableQuoteRowsChanged}

            // Draw bounded batches per cycle (throttled further on low-RAM iOS and Android to avoid
            // starving UI touch dispatch or ballooning cell memory).
            maxToRenderPerBatch={lowMemoryListThrottling ? 4 : (Platform.OS === 'ios' ? 6 : 8)}
            updateCellsBatchingPeriod={lowMemoryListThrottling ? 50 : 16}
            windowSize={lowMemoryListThrottling ? (isScreenFocused ? 3 : 1) : 5}

            // Shown when the list has no rows: the grey loading rows during the first load,
            // otherwise a message card.
            ListEmptyComponent={quotesListEmptyComponent}
          />
      </Screen>
    </View>
  );
});

// The Quotes tab (the app's quotes route shows this component). It works out one "active" value
// and passes it to the real screen. Active means: the tab is focused and the login screens are not
// covering it. Focus changes reach the real screen one frame later, so the tab switch itself is
// painted first.
// Thin wrapper: derive the quotes-route boolean from the path here so the heavy
// memoized QuotesScreen above does not reconcile on every bottom-tab switch — it
// only re-renders when its own focus or the quotes-route active state changes.
/**
 * Main screen component that displays the user's active watchlist (quotes), allowing them to monitor live prices, tap symbols to trade, and manage their lists.
 */
export function QuotesScreen() {
  const isScreenFocused = useIsFocused();
  const marketDemandAllowed = useAuthMarketDemandAllowed();
  const deferredScreenFocused = useNextFrameValue(isScreenFocused && marketDemandAllowed);

  return <QuotesScreenInner isScreenFocused={marketDemandAllowed && deferredScreenFocused} />;
}

/* ───── Styles ───── */

// Styles of the "Add symbol" screen.
const addSymbolStyles = StyleSheet.create({
  // The whole screen.
  root: {
    flex: 1,
    width: '100%',
  },

  // Top bar row, with a thin line under it.
  header: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
    gap: 12,
    borderBottomWidth: 1,
  },

  // The square Back button with rounded corners.
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Title and folder name, taking the free space in the middle.
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },

  title: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  subtitle: {
    marginTop: 3,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },

  // The "added / total" pill. Its digits all have the same width, so the number does not jump.
  headerCountPill: {
    minWidth: 62,
    minHeight: 32,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  headerCountText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
  },

  // Refined institutional search bar (46dp minHeight, crisp border, active blue focus state).
  searchRow: {
    minHeight: 46,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 10,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    paddingVertical: 4,
    gap: 9,
  },

  searchRowLightShadow: {
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },

  searchRowFocused: {
    borderWidth: 1.25,
  },

  // The text field, result counter badge, and tactile circular clear button.
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    paddingVertical: 4,
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: -0.1,
  },

  searchResultBadge: {
    minWidth: 24,
    minHeight: 22,
    borderRadius: 11,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },

  searchResultBadgeText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
  },

  searchClearButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  addFeedbackBanner: {
    minHeight: 36,
    marginHorizontal: 16,
    marginBottom: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },

  addFeedbackText: {
    flex: 1,
    minWidth: 0,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.semibold,
  },

  // Space around the list.
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
  },

  // A folder row: icon box, name and count on the left, count pill and arrow on the right.
  folderRow: {
    minHeight: 76,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 10,
  },

  folderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  },

  // The rounded icon box, with a light shadow.
  folderLogoBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },

  // Folder name and its "N symbols" line.
  folderTextCol: {
    flex: 1,
    minWidth: 0,
  },

  folderTitle: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  folderMeta: {
    marginTop: 4,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },

  // The right part of a folder row and its "added / total" pill.
  folderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginLeft: 10,
  },

  // The "added / total" pill of a folder and its number.
  folderCountPill: {
    minWidth: 62,
    minHeight: 30,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  folderCount: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },

  // A symbol row: name, kind tag and description on the left, the round + button on the right.
  symbolRow: {
    minHeight: 82,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 10,
    overflow: 'hidden',
  },

  // Left text column of a symbol row, and the line with the name and the kind tag.
  symbolTextCol: {
    flex: 1,
    paddingRight: 12,
    minWidth: 0,
  },

  symbolNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },

  // The symbol name.
  symbolName: {
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0,
    flexShrink: 1,
  },

  // The small kind tag (FX, METAL, ...).
  symbolKindPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },

  symbolKindText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  // The description line and the round + / check button.
  symbolDescription: {
    marginTop: 6,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  symbolActionButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The card shown when no symbol matches.
  emptyCard: {
    minHeight: 140,
    marginTop: 24,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },

  emptyText: {
    marginTop: 12,
    textAlign: 'center',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.regular,
  },
});

// Styles of the main Quotes screen.
const s = StyleSheet.create({
  // Full-size containers. "safe" is not used at the moment.
  root: { flex: 1 },
  safe: { flex: 1 },
  screen: { flex: 1, paddingTop: 16 },

  // The row with the + and search buttons, and one button.
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingRight: 4,
  },

  headerActionButton: {
    width: 32,
    height: 32,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The "Server Time / Ping" line.
  subheaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: -4,
    marginBottom: 10,
    paddingHorizontal: 16,
    flexWrap: 'nowrap',
    columnGap: 6,
  },

  // "Server Time" text: up to 54% of the width so HH:MM:SS stays crisp beside Ping.
  subLeft: { minWidth: 0, flexShrink: 1, maxWidth: '54%', fontSize: FONT_SIZE.md, lineHeight: 18, fontWeight: FONT_WEIGHT.regular },

  // Right side, pushed to the right edge, and its clickable Ping / Trade Time readout.
  subheaderStatus: { flex: 1, minWidth: 0, alignItems: 'flex-end' },

  pingToggleButton: {
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 6,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },

  subRight: {
    minWidth: 0,
    fontSize: FONT_SIZE.sm,
    lineHeight: 18,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },

  // Label text ("Ping:" / "Trade Time:") and latency value text ("14 ms").
  subGrey: { fontWeight: FONT_WEIGHT.regular, letterSpacing: 0 },
  subLive: { fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: 0, fontVariant: ['tabular-nums'] },
  pingOfflineRow: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 18 },
  pingOfflineDot: { width: 6, height: 6, borderRadius: 3 },

  // The feed warning banner: box, icon circle, texts and the Retry button.
  feedHealthBanner: {
    minHeight: 82,
    marginHorizontal: 16,
    marginBottom: 10,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },

  // The round space for the banner icon.
  feedHealthIconWrap: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // The banner texts: title, reason and last success time.
  feedHealthCopy: {
    flex: 1,
    minWidth: 0,
  },

  feedHealthTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  feedHealthReason: {
    marginTop: 3,
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
  },

  feedHealthLastSuccess: {
    marginTop: 3,
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.regular,
  },

  // The Retry button and its text.
  feedHealthRetry: {
    minWidth: 54,
    minHeight: 34,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  feedHealthRetryText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // The search box of the old, unused symbol picker. (The Quotes search field has its own styles
  // in QuotesHeaderSearch.tsx.)
  searchBar: {
    borderWidth: 1,
    borderRadius: 20,
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginHorizontal: 16,
    marginBottom: 12,
    gap: 10,
  },

  // The text field inside that search box.
  searchInput: { flex: 1, minWidth: 0, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.regular },

  // The list and its base content container (bottom clearance is applied dynamically from BottomTabBarHeightContext).
  list: { flex: 1, paddingHorizontal: 16 },
  listPad: { paddingBottom: 0 },

  // The message card shown when the list is empty, with its title and text.
  emptyWrap: {
    marginTop: 24,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 20,
    paddingVertical: 24,
    alignItems: 'center',
  },

  emptyTitle: {
    fontSize: FONT_SIZE.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    marginBottom: 8,
    textAlign: 'center',
  },

  emptyText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 19,
    textAlign: 'center',
  },

  emptyRetryBtn: {
    marginTop: 16,
    minWidth: 108,
    minHeight: 38,
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },

  emptyRetryText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});

/* ───── Card Styles ───── */

// Styles of the grey loading rows: the content row, the symbol bars and the price bars. The
// "Simple" versions are smaller.
const quoteSkeletonStyles = StyleSheet.create({
  rows: {
    width: '100%',
  },

  content: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },

  // Left column: the symbol bar and the smaller meta bar under it.
  symbolColumn: {
    flex: 1,
    minWidth: 0,
  },

  symbol: {
    width: 82,
    maxWidth: '100%',
    height: 16,
    borderRadius: 8,
  },

  meta: {
    width: 126,
    maxWidth: '100%',
    height: 10,
    borderRadius: 5,
    marginTop: 14,
  },

  // The price columns and their bars.
  prices: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },

  pricesSimple: {
    gap: 10,
  },

  priceColumn: {
    width: 68,
    alignItems: 'flex-end',
  },

  priceColumnSimple: {
    width: 62,
  },

  // The label bar, the price bar (smaller in the Simple view) and the low/high bar.
  priceLabel: {
    width: 28,
    height: 8,
    borderRadius: 4,
  },

  priceValue: {
    width: 64,
    maxWidth: '100%',
    height: 16,
    borderRadius: 8,
    marginTop: 6,
  },

  priceValueSimple: {
    width: 56,
  },

  priceMeta: {
    width: 48,
    height: 8,
    borderRadius: 4,
    marginTop: 6,
  },
});

// Styles of the quote cards.
const sc = StyleSheet.create({
  // The card: rounded corners, a border, a minimum height and a gap under it. Overflow is hidden
  // so the background layers keep the rounded shape.
  card: {
    minHeight: QUOTE_ROW_HEIGHT,
    marginBottom: QUOTE_ROW_SPACING,
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 12,
    paddingLeft: 24,
    paddingRight: 20,
    overflow: 'hidden',
  },

  // A smaller card for the Simple view.
  cardSimple: {
    minHeight: QUOTE_ROW_SIMPLE_HEIGHT,
    paddingVertical: 10,
    paddingLeft: 20,
    paddingRight: 18,
  },

  // Plain mobile row look (iOS & Android, added on top of `card`): no border, no rounding,
  // no gap under the row, no elevation/shadow, and no side padding of its own, so each row sits
  // straight on the screen background and lines up with the list's edge.
  cardPlain: {
    marginBottom: 0,
    borderRadius: 0,
    borderWidth: 0,
    paddingLeft: 0,
    paddingRight: 0,
    shadowOpacity: 0,
    elevation: 0,
  },

  // A layer that fills the whole card (used for the background color).
  cardFill: StyleSheet.absoluteFillObject,

  // A soft shadow under the card, light and dark versions. Elevation 0 means no Android shadow.
  cardShadowLight: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.03,
    shadowRadius: 16,
    elevation: 0,
  },

  cardShadowDark: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 0,
  },

  // Pressed look: slightly faded and smaller, or (no shrink) faded with a grey tint.
  cardPressed: { opacity: 0.9, transform: [{ scale: 0.985 }] },
  cardPressedNoShrink: { opacity: 0.8, backgroundColor: 'rgba(128,128,128,0.1)' },

  // Card content: side by side, a smaller Simple version, and the stacked version for narrow
  // screens.
  cardInner: {
    flexDirection: 'row',
    alignItems: 'center',
  },

  cardInnerSimple: {
    minHeight: 40,
  },

  cardInnerStacked: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },

  // The symbol column, full width when stacked.
  symbolCol: { flex: 1, minWidth: 0 },
  symbolColStacked: { flex: 0, flexBasis: 'auto', width: '100%' },

  // First line (symbol and daily change); no space under it in the Simple view.
  cardRow1: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    flexWrap: 'wrap',
  },

  cardRowSimple: {
    marginBottom: 0,
  },

  // The symbol name.
  symbolText: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: 0,
    flexShrink: 1,
    minWidth: 0,
  },

  // The daily change text.
  changePill: {
    paddingVertical: 2,
    marginLeft: -2,
  },

  changePillText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Second line (volume and spread) kept strictly on a single horizontal line.
  cardRow2: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'nowrap',
    minWidth: 0,
  },

  volSpreadText: {
    flex: 1,
    minWidth: 0,
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.medium,
    fontVariant: ['tabular-nums'],
    ...TEXT_METRICS,
  },

  statValue: { fontWeight: FONT_WEIGHT.medium },

  // The BID / ASK columns: side by side, closer in the Simple view, spread out when stacked.
  pricesRow: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
  },

  pricesRowSimple: {
    gap: 10,
  },

  pricesRowStacked: { width: '100%', justifyContent: 'space-between' },

  // One price column, aligned to the right.
  priceBlock: {
    alignItems: 'flex-end',
    minWidth: 0,
    flexShrink: 0,
  },

  // The "BID" / "ASK" label with its small arrow.
  labelWithTick: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },

  priceLabel: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
  },

  // The price. All digits have the same width, so the number does not jump when it changes.
  priceValue: {
    maxWidth: '100%',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },

  // A row for low and high prices (not used by the cards at the moment), and the low/high text.
  lowHighRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 16,
    marginTop: 2,
  },

  lowHighText: {
    maxWidth: '100%',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    fontVariant: ['tabular-nums'],
  },
});

// The "Server Time: 12:34:56" text: the broker's time of the newest price among the watchlist symbols.
// It has its own one-second timer, so only this small text redraws, not the whole list. It never
// uses the phone's own clock.
/** Reads broker-owned timestamps without subscribing the whole list to price ticks. */
function BrokerQuoteUpdatedTime({ style, active, symbols }: { style: any; active: boolean; symbols: string[] }) {
  const { t } = useTranslation();
  const appForeground = useAppForeground();

  // The time text; "--" until a price with a broker time arrives.
  const [updatedTime, setUpdatedTime] = useState('--');

  // One text built from the names, so the timer only restarts when the names really change.
  const symbolsKey = symbols.join('|');
  const symbolList = useMemo(
    () => (symbolsKey ? symbolsKey.split('|').filter(Boolean) : []),
    [symbolsKey],
  );

  // While the screen is visible and app is foregrounded: read the time now and periodically.
  useEffect(() => {
    // Hidden screen or backgrounded app: no timer at all.
    if (!active || !appForeground) return;

    const isAndroid = Platform.OS === 'android';
    // Reuse a single pre-allocated snapshot buffer on both iOS and Android so the
    // 1s/2s Server Time read never allocates a fresh array every tick.
    const snapshotBuffer = symbolList.length > 0
      ? new Array<ReturnType<typeof getCurrentLiveQuoteSnapshot>>(symbolList.length)
      : null;

    // Reads the newest broker tick time of the watchlist symbols from the price store.
    const readServerTime = () => {
      if ((Platform.OS === 'ios' && isIosScrollPaused()) || isAndroidKeyboardGlidePaused()) return;
      if (snapshotBuffer) {
        for (let i = 0; i < symbolList.length; i += 1) {
          snapshotBuffer[i] = getCurrentLiveQuoteSnapshot(symbolList[i]);
        }
        setUpdatedTime(formatQuoteUpdatedTime(snapshotBuffer));
        return;
      }
      setUpdatedTime(formatQuoteUpdatedTime(
        symbolList.map(getCurrentLiveQuoteSnapshot),
      ));
    };

    readServerTime();
    // On memory-conserving devices double the server-time cadence (2s -> 4s on
    // Android, 1s -> 2s on iOS) to cut snapshot churn under low-memory pressure.
    const serverTimeIntervalMs = (isAndroid ? 2000 : 1000) * (shouldConserveDeviceMemory() ? 2 : 1);
    const id = setInterval(readServerTime, serverTimeIntervalMs);

    return () => {
      clearInterval(id);
      if (snapshotBuffer) {
        snapshotBuffer.length = 0;
      }
    };
  }, [active, appForeground, symbolList]);

  // One line of text that shrinks a little if it does not fit (skip CoreText binary-search on iOS).
  return <Text style={style} numberOfLines={1} adjustsFontSizeToFit={Platform.OS !== 'ios'} minimumFontScale={0.75}>{t('Server Time')}: {updatedTime}</Text>;
}

// Clickable Ping readout on the right side of the Quotes subheader:
// - Default: shows `Ping: <gatewayTime>` (Binary TCP wire RTT / gateway ping).
// - On tap/click: toggles to show `Trade Time: <tradeTime>` (latest order execution latency).
// - Tap again to return to gateway ping.
const QuotesPingControl = React.memo(function QuotesPingControl({
  T,
  palette,
  active,
  generationKey,
}: {
  T: ThemeColors;
  palette: QuotesPalette;
  active: boolean;
  generationKey: string;
}) {
  const { t } = useTranslation();
  const isDark = useIsDarkTheme();
  const appForeground = useAppForeground();
  const [showTradeTime, setShowTradeTime] = useState(false);
  useTcpStatusPoller({ enabled: active && appForeground });
  const { gatewayLatencyMs, tradeLatencyMs } = useConnectionLatency(active);
  const telemetryOnline = useConnectionTelemetryStore((st) => (active ? st.isOnline : true));
  const connectionState = useConnectionTelemetryStore((st) => (active ? st.connectionState : 'connected'));
  const subscribeNetwork = useCallback(
    (listener: () => void) => (active ? subscribeNetworkQuality(listener) : () => { }),
    [active],
  );
  const getNetworkOffline = useCallback(
    () => (active ? isOfflineNetwork() : false),
    [active],
  );
  const networkOffline = useSyncExternalStore(
    subscribeNetwork,
    getNetworkOffline,
    getNetworkOffline,
  );
  const isOffline = !telemetryOnline || connectionState === 'offline' || networkOffline;

  // Reset back to gateway ping view whenever the broker/account session changes.
  useEffect(() => {
    setShowTradeTime(false);
  }, [generationKey]);

  const handleToggleMode = useCallback(() => {
    setShowTradeTime((current) => !current);
  }, []);

  const activeLatencyMs = showTradeTime ? tradeLatencyMs : gatewayLatencyMs;
  const formattedLatency = formatLatencyWithUnit(activeLatencyMs);
  const hasLatency = typeof activeLatencyMs === 'number' && Number.isFinite(activeLatencyMs);
  const valueColor = !hasLatency
    ? palette.secondaryText
    : activeLatencyMs < 200
      ? T.trading.profit
      : '#F59E0B';

  const labelText = showTradeTime ? t('Trade Time') : t('Ping');
  const offlineDotColor = isDark ? '#F59E0B' : '#D97706';
  const offlineTextColor = isDark ? '#FBBF24' : '#B45309';

  return (
    <FastPressable
      onPress={handleToggleMode}
      hitSlop={8}
      unstable_pressDelay={0}
      latencyLabel="quotes.ping.toggle"
      accessibilityRole="button"
      accessibilityLabel={isOffline ? t('Offline') : `${labelText}: ${formattedLatency}`}
      style={s.pingToggleButton}
    >
      {isOffline ? (
        <View style={s.pingOfflineRow}>
          <View style={[s.pingOfflineDot, { backgroundColor: offlineDotColor }]} />
          <Text
            style={[s.subRight, s.subLive, { color: offlineTextColor }]}
            numberOfLines={1}
            adjustsFontSizeToFit={Platform.OS !== 'ios'}
            minimumFontScale={0.75}
          >
            {t('Offline')}
          </Text>
        </View>
      ) : (
        <Text style={s.subRight} numberOfLines={1} adjustsFontSizeToFit={Platform.OS !== 'ios'} minimumFontScale={0.75}>
          <Text style={[s.subGrey, { color: palette.secondaryText }]}>{labelText}:</Text>
          {' '}
          <Text style={[s.subLive, { color: valueColor }]}>{formattedLatency}</Text>
        </Text>
      )}
    </FastPressable>
  );
});
