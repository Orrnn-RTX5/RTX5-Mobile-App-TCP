// =============================================================================
// FILE: ChartScreen.native.tsx
//
// What this file is:
// The main Chart screen on phones (Android and iOS). It shows the price chart for one symbol
// (EURUSD, XAUUSD, ...), the toolbar above it, the Sell / lot / Buy buttons, the trade sheet for
// placing orders, drawing tools, split-screen "chart windows", and the lines for open positions,
// pending orders, SL/TP (stop loss / take profit) and price alerts.
//
// How the chart is drawn:
// The chart itself is not drawn by React Native. It is an HTML page (built in the rendering
// folder) running inside a WebView, a small built-in browser, using the Lightweight Charts
// library. This file sends data and commands to that page by calling global functions in it, and
// the page sends JSON messages back (chart ready, candles painted, line dragged, user tapped, and
// so on). This two-way message channel is called "the bridge" in the comments.
//
// How the file is organised (top to bottom):
// 1. Imports, then module constants: the WebView page, how often the screen redraws for live
//    prices, colours, timing limits for start-up, the watchdog and recovery, and small helpers
//    (live tick payloads, empty lists, filters that keep only drawings that belong to this chart).
// 2. The live O/H/L/C row: a tiny row that listens to live candles by itself, so each price tick
//    redraws only that row and not the whole screen.
// 3. The inner screen component: one very large component that holds the whole screen. In order:
//    a. Activity flags (is the screen visible, is the chart running), login, position polling,
//       user preferences, chart colours, and split-screen chart windows.
//    b. Server data: symbols, instrument details, market status, live quotes, positions, closed
//       trades, deals, pending orders, alerts and the account summary.
//    c. Footer lot editing, the trade receipt stack, and the SL/TP draft life cycle.
//    d. Trade sheet state: keyboard handling, sheet geometry, drag gesture, order inputs (type,
//       price, expiration, comment, lots), margin estimates, placing pending orders.
//    e. Drawing tools, the round tap menu, chart area resize and recovery.
//    f. Candles: history plus live updates, closed-market rules, cleaned candles, price decimals,
//       bid/ask for trading and display, the selected open position and its SL/TP.
//    g. Drag messages for SL/TP and order preview lines, and the preview lines sent to the chart.
//    h. Switching symbol / timeframe / data source ("context"): a cache of recently painted charts
//       lets the WebView show cached candles at once instead of rebuilding.
//    i. Menus and launchers: chart type, drawing tools sheet, settings, Objects, Calculator,
//       and Analytics screens.
//    j. Chart options pushed to the WebView: separators, theme, crosshair, scrolling.
//    k. Loading / error / "No market data" states, then the bridge itself: building the chart, the
//       live price painter (batched once per frame), full data sync with paint tokens the WebView
//       must confirm, and a watchdog that resends or rebuilds when painting stalls.
//    l. Overlays: trade history arrows, position / order / alert / SL-TP lines and live P/L
//       labels.
//    m. The JSX: header toolbar, Sell / lot / Buy row, chart windows layout, the WebView with its
//       message handler, the symbol header, menus, receipts and pop-ups.
// 4. The exported screen at the very bottom: decides when the chart is active and whether market
//    data may be loaded, then draws the inner screen component.
//
// Tip: the file is long, so use the editor's search. The comments above each block say what it
// does and why; many tests read this file as text, so keep comment wording plain.
// New to this codebase? See JUNIOR_DEVELOPER_GUIDE.md for plain-English definitions of chart,
// trading, and architecture terms (OHLC, SL/TP, bid/ask, WebView bridge, epoch, retained host).
// =============================================================================

// Imports. This screen uses a very long list of helpers. They are grouped roughly like this:
// position controls on the chart, the WebView bridge, theme colors, React and React Native,
// gestures and animations, chart menus and drawing tools, trade buttons and trade sheets, live
// price and candle feeds, server queries (orders, positions, deals, alerts), trade rules, chart
// overlays (lines and markers drawn on the chart), split-window support, and constants. The fast
// press button is imported under the name "Pressable" so it replaces the normal one.
import { useChartPositionControls } from './useChartPositionControls';
import { registerChartWebViewMemoryProbe, publishChartWebViewMemoryStats, isChartWebViewProbeRegistered } from './chartWebViewMemoryProbe';
import { positionControlKey } from './chartPositionControls';
import { validatePositionLevelChange } from '../trade/positionLevelValidation';
import { openModifyPositionModal } from '../modify-position/modifyPositionModalController';
import { pendingOrderToModifyTarget } from '../modify-position/utils/modifyPositionRuntimeDeps';
import { allowLocalChartNavigation, parseChartBridgeMessage } from './chartWebViewBoundary';
import {
  shouldShowChartVolume,
} from '../../domain/candles/rendering/chartVolume';
import { GDark, GLight } from '../../ui/theme/glass';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Core Charting Interface for iOS/Android
 * 
 * This component provides high-performance charting for mobile devices using a WebView bridge.
 * It strictly decouples heavy data crunching from the React Native JS thread.
 * 
 * Key Architecture:
 * - WebView Bridge: Injects tradingview lightweight-charts HTML/JS into an isolated web view context.
 * - Zero-Latency Streams: Pipes WebSocket ticks directly into the WebView using injectJavaScript() and requestAnimationFrame, 
 *   bypassing the React Native bridge's slow JSON serialization.
 * - Micro-Components: Extracts fast-updating UI (like the live price pill) into memoized blocks isolated from the main layout.
 */
import Ionicons from '@expo/vector-icons/Ionicons';
import { AppMenuIcon } from '../../ui/components/AppMenuIcon';
import { HeaderGatewayPingBadge } from '../../ui/components/HeaderGatewayPingBadge';
import { useIsFocused } from '@react-navigation/native';
import { useAuthMarketDemandAllowed } from '../trade/useAuthMarketVisibility';
import { router, useFocusEffect } from 'expo-router';

// React hooks and React Native building blocks. The lines just above bring icons and navigation
// (the router and "is this screen focused").
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Alert, AppState, type AppStateStatus, Dimensions, Keyboard, Platform, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';

// Calendar for picking a date, gestures, and Reanimated (animations that run on the UI thread).
import { LightweightCalendar as Calendar } from '../../ui/components/LightweightCalendar';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

// Safe area sizes (notch, home bar) and small hooks that delay, latch or defer on/off flags.
// "Latched" means: once true, it stays true, so the chart WebView is not rebuilt on every visit.
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDeferredActiveFlag } from '../../hooks/useDeferredActiveFlag';
import { useLatchedFlag } from '../../hooks/useLatchedFlag';
import { useNextFrameValue } from '../../hooks/useNextFrameValue';
import { useAppForeground } from '../../hooks/useAppForeground';
import { beginIosScrollPause, endIosScrollPause, isIosScrollPaused, subscribeIosScrollPause } from '../../utils/iosScrollPauseState';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { shouldConserveDeviceMemory, subscribeDeviceMemoryConservation } from '../../utils/devicePerformanceTier';
import { isLowBandwidthNetwork, isOfflineNetwork } from '../../utils/networkQuality';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import { useChartSurfaceStartupBoot } from './useChartSurfaceStartupBoot';

// Chart menus: the round menu that opens when you tap the chart, and the timeframe picker (M1, M5,
// H1 ...).
import {
  ChartTapRadialMenu,
  type ChartTapMenuAnchor,
  type ChartTapMenuBounds,
  type ChartTapRadialMenuHandle,
} from './components/ChartTapRadialMenu';
import { ChartTimeframePickerOverlay } from './components/ChartTimeframePickerSheet';
import {
  hideChartTimeframePicker,
  showChartTimeframePicker,
} from './chartTimeframePickerController';

// Drawing tools (trend lines, Fibonacci, text and so on): the sidebar, the action sheets and the
// text editing overlay.
import {
  ChartDrawingToolsSidebar,
} from './components/ChartDrawingToolsFeature';
import {
  ChartDrawingSelectionBar,
  type ChartDrawingSelectionPanel,
} from './components/ChartDrawingSelectionBar';
import {
  createDrawingQuickActionsSheetActions,
  createDrawingToolsActionSheetActions,
  createSelectedDrawingActionSheetActions,
} from './drawingTools';
import { dismissBeforeDrawingToolsSelection } from './drawingTools/actionSheetSelection';
import {
  TextLevelEditOverlay,
  type TextLevelEditRequest,
} from './drawingTools/TextLevelEditOverlay';
import type { FixedHorizontalGridPlotArea } from './components/ChartFixedHorizontalGridOverlay';

// Trading on the chart: the inline footer, the trade overlay, the live Buy/Sell buttons, the
// "investor" read-only mode (a login that may look but not trade) and the receipt cards that
// appear after a trade.
import {
  ChartTradeInlineFooter,
  ChartTradeOverlayLayer,
} from './components/ChartTradeFeature';
import {
  ChartTradeOverlayLiveBridge,
  type ChartTradeOverlayLiveQuote,
} from './components/ChartTradeOverlayLiveBridge';
import { ChartTradeButtons } from './components/ChartTradeButtonsFeature';
import {
  INVESTOR_READ_ONLY_MESSAGE,
  isActiveSessionInvestorReadOnly,
} from '../../state/investorReadOnlySession';
import { blockInvestorTradeAction } from '../../hooks/useInvestorReadOnlySession';
import {
  ChartTradeReceiptStack,
  createChartTradeReceiptStackController,
  type ChartTradeQueueEvent,
} from './components/ChartTradeReceiptStack';

// Screen frame, the broker feed warning banner, action sheet preview helpers, the side drawer and
// translations.
import { Screen } from '../../ui/components/Screen';
import {
  isAndroidAnimatedKeyboardInsetActive,
  pauseAndroidKeyboardGlideLiveWork,
  resumeAndroidKeyboardGlideLiveWork,
  subscribeAndroidChartFooterLotKeyboardSettled,
  useAndroidChartFooterLotKeyboardSync,
} from '../../ui/components/AndroidKeyboardInsetHost';
import { deferUntilAndroidKeyboardGlideSettled, isAndroidKeyboardGlidePaused } from '../../ui/components/androidKeyboardGlideState';
import { BrokerFeedHealthBanner } from '../../market/BrokerFeedHealthBanner';
import {
  cancelRetainedActionSheetPreview,
  commitRetainedActionSheetPreview,
  requestRetainedActionSheetPreview,
} from '../../ui/components/ActionSheet/retainedActionSheetVisualController';
import { openSidebarDrawerImmediately, scheduleAfterSidebarOpenVisual } from '../../ui/components/sidebarDrawerController';
import { useTranslation } from '../../i18n/useTranslation';

// User preferences (chart type, colors, display settings) and the light/dark theme.
import {
  type ChartDisplaySettings,
  type ChartTradeVolumeDisplayMode,
  type ChartVisualType,
  type ThemeMode,
  flushUserPreferencesPersistence,
  resolveChartColorsForTheme,
  useUserPreferences,
} from '../../state/userPreferences';
import {
  registerImmediateThemeVisualApplier,
  useActiveOrDeferredThemeMode,
} from '../../state/themeMode';

// Shared UI state, number and price formatting, and theme helpers.
import { useUIState } from '../../state/uiState';
import { fmt } from '../../utils/format';
import { formatBackendPrice } from '../../utils/backendPrice';
import { redactSensitiveString } from '../../utils/securityRedaction';
import { useTheme } from '../../ui/theme/useTheme';
import { resolveBottomTabBarHeight } from '../../ui/layout/bottomTabBar';

// Candle (bar) data and live feeds. A candle is one bar of the chart: open, high, low and close
// prices for one time period. Prices arrive over websockets (live connections that push each
// change). The "ORRNN demo public market" is a price feed for guests who browse a broker without
// logging in.
import { LiveCandlesOptionsProvider, useLiveCandles } from '../../domain/candles/hooks/useLiveCandles';
import { INITIAL_HISTORY_LIMIT, liveCandlesEngine } from '../../api/ws/liveCandlesEngine';
import { quotesWsService, type QuoteTickEvent } from '../../api/ws/quotesSocket';
import { orrnnDemoPublicMarketSocket } from '../../api/ws/orrnnDemoPublicMarketSocket';
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import {
  isOrrnnDemoPublicMarketSelection,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
} from '../../api/orrnnDemoPublicMarket';

// Decides when the chart reloads its candles after the app was in the background.
import { createChartResumeHistoryRefresh } from './chartResumeHistoryRefresh';

// Account state and server queries for orders and pending orders. A pending order is an order that
// waits until the price reaches a level you chose.
import { useLiveAccountState } from '../../state/liveAccountState';
import { recordAppActionJournalEvent } from '../../state/terminalJournalState';
import { useOrdersByLoginQuery } from '../../query/orders';
import { usePendingOrdersQuery } from '../../query/pendingOrders';
import { pendingOrdersToChartOrders } from '../trade/pendingOrderPresentation';
import { defaultPendingPrice, pendingEntryPrice, pendingMinimumDistance, pendingExpiry, pendingPriceRulesReady, validatePendingOrder, type PendingTimeInForce } from '../../domain/pendingOrders';
import { normalizePendingOrderType } from '../../api/orders/pendingOrderPayload';
import { PendingExpirationPicker } from '../trade/PendingOrderFields';

// The popup that shows the result of a trade, and the orders API that sends trades to the server.
import { TradeFeedbackModal, TradeFeedbackState, TRADE_MODAL_INITIAL } from '../../ui/components/TradeFeedbackModal';
import { ChartTradeFeedbackPortal } from '../../ui/navigation/ChartTradeSheetPortal';
import { resolveConfirmedTradeReceipt } from '../../ui/components/tradeFeedbackPresentation';
import { useConfirmedTradeReceiptAutoDismiss } from '../../ui/components/useConfirmedTradeReceiptAutoDismiss';
import { ordersApi } from '../../api/orders';
import { isMarketOrderBurstActive, subscribeMarketOrderBurst } from '../../api/orders/marketOrderInFlight';
import { resolveBrokerExecutionEvidence } from '../../api/orders/executionEvidence';
import { classifyTradingError, createFrontendTradingError } from '../../api/tradingErrors';


// Open positions (open trades), the active broker session (which account is logged in) and the
// helpers that change the stop loss (SL) and take profit (TP) of a position. SL closes a trade to
// limit a loss; TP closes it to keep a profit.
import { usePositionsState } from '../../state/positionsState';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
} from '../../state/activeBrokerSession';
import { resolveTradingLogin, resolveTradingLoginString } from '../../state/tradingLogin';
import { prepareOrderTicketLaunch } from '../trade/orderTicketLaunchController';
import {
  captureModifyPositionSessionKey,
  getModifyPositionTicketState,
  isModifyPositionSessionKeyCurrent,
  submitModifyPosition,
  useModifyPositionTicketState,
} from '../trade/modifyPositionCoordinator';

// Checks for which trade features the server supports today. Locked features show a "coming soon"
// message instead of sending a request.
import {
  getActiveSltpUnavailableMessage,
  isChartTradePanelBackendLocked,
  isExistingPositionModifyBackendLocked,
  isNewMarketOrderProtectionBackendLocked,
  isPendingOrderTypeBackendLocked,
  isPendingOrderPlacementBackendLocked,
  isPendingOrderProtectionBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from '../trade/tradeBackendCapabilities';
import { PENDING_ORDER_PREVIEW_MESSAGE } from '../../config/pendingOrderAvailability';

// Login prompt for guests, and preloading of the full order ticket screen so it opens fast.
import { hasTradingSession, requestOrrnnDemoTradeAuth } from '../trade/tradeAuthPrompt';
import {
  ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
  loadOrderTicketScreenRoute,
} from '../trade/orderTicketScreenPreload';
import { preloadDeferredRouteModule } from '../../ui/components/DeferredRouteMount';

// Server data shown on the chart: closed positions, deals (one executed buy or sell), price
// alerts, the symbol list, account summary, instrument details and market open/closed status.
import { usePositionHistoryQuery } from '../../query/positions';
import { useRefetchStalePositionHistory } from '../../query/positionHistoryRefresh';
import { useChartDealsQuery } from '../../query/deals';
import { useAlertsQuery } from '../../query/alerts';
import { useMarketSymbols } from '../../query/market';
import { buildAvailableChartSymbols, resolveBrokerChartSymbol } from './chartBrokerSymbols';
import { useAccountSummary } from '../../query/account';
import { useInstrumentMeta } from '../../query/instruments';
import { useMarketStatus } from '../../query/marketStatus';
import { useRemoveWatchlistMutation } from '../../query/watchlist';

// The "credential scope": a key that names the current broker account, so data from one account is
// never shown for another.
import {
  getActiveBrokerCredentialScopeKey,
  useActiveBrokerCredentialScopeKey,
  useActiveBrokerQuerySession,
} from '../../query/authenticatedQueryScope';
import { createCoalescedSessionRefreshScheduler } from '../../query/coalescedSessionRefresh';
import { hasPendingMarketOrders, marketOrderRequests } from '../../api/orders/marketOrderInFlight';
import { hasProtectedPositionsMutation } from '../../state/positionsMutationBarrier';

// The WebView is a small built-in browser. The chart itself is drawn inside it with the
// Lightweight Charts library. The app and the page talk by sending messages to each other (the
// "bridge"). Next come the live quote (price) hooks. A quote has a bid (sell price) and an ask
// (buy price); the gap between them is the spread.
import { WebView, type WebViewProps } from 'react-native-webview';
import { getLatestLiveSymbolQuote, hasLiveQuoteFeedData, useLiveSymbolQuote } from '../../query/websocket';
import {
  getCurrentLiveQuoteSnapshot,
  ingestLiveQuoteVolumeUpdate,
  subscribeLiveQuoteSnapshots,
  useLiveQuoteSnapshot,
  useWatchlistLiveQuotes,
} from '../quotes/useLiveQuotes';
import { normalizeSymbol } from '../../domain/symbols';

// Quote safety checks: block a trade when the price is too old or missing.
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  resolveSessionQuoteActionAvailability,
} from '../../market/quoteIntegrity';

// Candle helpers: timeframe names, an in-memory candle cache, the shared query client, safe
// timeframe switching, and rules for keeping the chart WebView alive.
import { normalizeTimeframe } from '../../domain/candles/core/candles';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import { appQueryClient } from '../../state/providers/AppProviders';
import { getOrrnnDemoPublicCandleQueryKey } from '../../domain/candles/query/orrnnDemoPublicCandles';
import { createChartTimeframeTransition } from './chartTimeframeTransition';
import { shouldRetainNativeChartSurface, type PaintedChartSurfaceScope } from './nativeChartSurfaceRetention';
import {
  getChartSurfacePrefetchReadyEvent,
  getChartSurfacePrewarmRequest,
  subscribeChartSurfacePrefetchReady,
  subscribeChartSurfacePrewarm,
  subscribeChartSurfacePreviewCancel,
} from './chartSurfacePrewarmController';

// Candle cleaning before drawing, Renko bricks (a chart type made of equal-size boxes), and
// helpers that find gaps between candles.
import {
  hasOnlyRepeatedFlatCandles,
  sanitizeCandlesForChart,
} from '../../domain/candles/normalization/chartAdapter';
import {
  buildRenkoBricks,
  resolveRenkoMinimumPriceIncrement,
} from '../../domain/candles/renko';
import { resolveStableRenkoBrickSize } from './renkoBrickSizeCache';
import {
  getBucketGapCount,
  getExpectedNextCandleTime,
} from '../../domain/candles/core/timeframeUtils';

// Chart overlays: price lines (SL, TP, entry), markers for past trades and labels for open
// positions. Also helpers that keep recently opened trades visible until the server confirms them.
import {
  applyChartOpenPositionLabelPatches,
  buildChartTradeHistoryOverlay,
  buildChartOpenPositionLabelPatches,
  buildChartOverlayMarkers,
  buildChartPositionStopDragKey,
  buildChartOverlayPayload,
  calculatePositionTargetPnlDetails,
  CHART_LINE_STYLE,
  formatTpSlOverlayLabel,
  formatTpSlOverlayValueLabel,
  normalizeChartOverlaySymbol,
  parseChartPositionStopDragKey,
  type TpSlProjectionOptions,
  type ChartOverlayMarker,
  type ChartOverlayPriceLine,
  type ChartOverlayTradeHistorySegment,
  type ChartOpenPositionLabelPatch,
  type ChartPositionStopDragTarget,
} from './chartOverlays';
import {
  getRegisteredConversionQuotes,
  resolveRequiredConversionSymbols,
  type ConversionQuoteLike,
  type ConversionQuotesMap,
} from '../../utils/currencyConversion';
import {
  createChartTradeOpeningRetentionState,
  pruneChartTradeOpenings,
  retainChartTradeOpenings,
} from './chartTradeOpeningRetention';

// Closed positions rebuilt from deals, and signatures (short text keys) used to skip redrawing
// when nothing important changed.
import {
  deriveClosedPositionsFromDeals,
  mergeClosedPositionSources,
} from '../history/derivedClosedPositions';
import {
  buildChartMarkerCandleTimeSignature,
  buildChartPositionStructuralSignature,
} from './chartRenderIsolation';

// Price decimals, area chart color direction, and price sanity checks against the candle.
import { resolveChartDisplayDecimals } from './chartPricePrecision';
import { resolveAreaChartDirectionForRange } from './areaChartDirection';
import { useAreaChartHistoryExpansion } from './useAreaChartHistoryExpansion';
import { isPriceCoherentWithCandle } from '../../domain/candles/series/priceCoherence';

// Saved drawings and the rules for sending candles to the chart page (full reload or just update
// the last candle).
import {
  getChartDrawingBucketKey,
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
} from './drawingPersistence';
import {
  buildChartSeriesSnapshot,
  EMPTY_CHART_SERIES_SNAPSHOT,
  getChartSeriesUpdateMode,
  shouldResetViewportForClosedMarketClamp,
  shouldResetViewportForHistorylessBootstrap,
} from './liveChartSync';

// Period separators (vertical lines between days or weeks), store helpers and diagnostics.
import { getMarketCloseSeparator, getPeriodSeparators } from './periodSeparators';
import { useShallow } from 'zustand/shallow';
import { recordUiFeedGap } from '../../dev/uiInteractionDiagnostics';
import { runImmediateAction } from '../../utils/actionLatency';

// Controllers for screens that open from the chart: settings, quick actions, Objects, the symbol
// picker. Plus schedulers that run work after the first frame or when the phone is idle.
import {
  hideChartConfigDestination,
} from './chartConfigDestinationController';
import { showChartSettingsHost } from './chartSettingsHostController';
import {
  hideChartActionLaunch,
  prepareChartActionLaunch,
  scheduleChartActionLaunchNavigation,
  showChartActionLaunch,
} from './chartActionLaunchController';
import { prepareChartObjectsLaunch } from './chartObjectsLaunchScope';
import { createChartContextCommitScheduler } from './chartContextCommitScheduler';
import { scheduleAfterFirstFrame, scheduleIdleWork } from '../../utils/startupScheduler';
import {
  hideChartSymbolPickerSheet,
  isChartSymbolPickerSheetActive,
  preloadChartSymbolPickerSheet,
  showChartSymbolPickerSheet,
  type ChartSymbolPickerSheetConfig,
} from './chartSymbolPickerSheetController';
import { getDevRefreshKey, hashDevRefreshSource } from '../../dev/devRefreshKey';

// Trade volume (lot size) helpers. A lot is the trade size; for example 0.01 lot.
import {
  formatTradeVolume,
  incrementTradeVolume,
  isValidTradeVolume,
  normalizeTradeVolume,
  resolveTradeVolumeBounds,
  sanitizeTradeVolumeDraft,
} from '../../utils/tradeVolume';

// Visible time range presets, order types (market, limit, stop ...) and trade sheet layout rules.
import {
  resolveChartVisibleRange,
  type ChartTimeRange,
} from './timeRangePresets';
import {
  CHART_ORDER_TYPES,
  getChartOrderSide,
  isPendingChartOrderType,
  isPendingChartTradeValid,
  isStopLimitChartOrderType,
  resolveStablePendingChartTradeEnabled,
  resolveDefaultStopLimitPrice,
  validateChartTradeProtectionLevels,
  type ChartOrderType,
} from './chartTradeOrderUtils';
import {
  type FooterLotPickerMode,
  resolveChartSltpToolbarTapMode,
  resolveChartTradeSheetCollapsedHeight,
  resolveChartTradeSheetHeaderLift,
  resolveChartTradeSheetMaxHeight,
  resolveChartTradeSheetPortalHostHeight,
  resolveIosChartTradeSheetCollapsedBottomInset,
  resolveChartTradeSheetTopInset,
  resolveChartTradeSheetHostHeight,
  resolveFooterLotCommitDraft as resolveFooterLotCommitDraftValue,
  resolveKeyboardDockOffset,
  resolveKeyboardResizesHost,
  resolveFooterTradeRowState,
  shouldSuppressChartTapMenu,
  shouldHideChartTabBarForTradeInput,
  shouldShowChartTradePreviewOnChart,
  shouldShowChartTradeSheetHeader,
} from './chartTradeInteractionUtils';

// Data prefetching, price rounding, market data telemetry and market session rules (open, closed,
// pre-open).
import {
  prefetchChartSelectionHistory,
  prefetchInstrument,
  prefetchOrderTicketData,
} from '../../utils/navigationPrefetch';
import { roundOrderTicketPrice } from '../trade/orderTicketPreviewUtils';
import { recordMarketDataEvent } from '../../market/marketDataTelemetry';
import {
  resolveChartMarketSessionPolicy,
  shouldRefreshChartHistoryOnSessionTransition,
  type ChartQuoteSessionPhase,
} from '../../market/chartMarketSessionPolicy';

// Checks that decide whether a "ready" or "painted" message from the chart WebView page belongs
// to the chart we are showing now. (`ChartWebViewHtml` itself is loaded lazily only once
// `chartSurfaceReady` flips true so the 1.5 MB HTML bundle never slows down cold app startup.)
import {
  buildChartInitSignature,
  readChartInitContextEpoch,
  shouldAcceptChartDataPaint,
  shouldAcceptChartReady,
} from './rendering/chartReadyContext';

// Styles and smaller chart components: headers, trade controls, toolbar icons, overlays.
import { makeStyles } from "./ChartScreen.styles";
import { PendingOrderPreviewChart } from "./components/PendingOrderPreviewChart";
import { resolveVisiblePendingEntryPrice } from './ChartScreen.constants';
import { LiveQuotePairHeader } from "./components/ChartLiveHeaders";
import { ChartStepperModal, ChartFooterLotPicker, ChartTradeVolumeSlider } from "./components/ChartTradeControls";
import { PriceDragControl } from '../trade/PriceDragControl';
import { resolveChartTradeButtonQuote } from "./components/ChartTradeButtonsFeature/quoteFallback";
import { CHART_HEADER_GLYPH_SIZE, CHART_HEADER_ICON_SIZE, TvCrosshair, TvLayers, TvOneClick, TvReplay, TvTradeClock } from "./components/ChartToolbarIcons";
import {
  ChartBarReplayHost,
  ReplayDockLayoutSpacer,
  resolveReplayBottomInsetOffset,
  resolveReplayInlineTradeRowHeight,
} from '../bar-replay/components/ChartBarReplayHost';
import { ReplayQuickTradeOverlay } from '../bar-replay/components/ReplayQuickTradeOverlay';
import {
  getReplayPalette,
  isBarReplayEnabled,
  isReplayTradingEnabled,
  normalizeReplayTimeframe,
  selectIsReplayDataFrozen,
  useChartScreenReplayBridge,
  useReplayStore,
  type ReplayCandle,
  type ReplayDrawingRecordLike,
} from '../bar-replay';
import { ChartWindowManagerOverlay } from './components/ChartWindowManagerOverlay';
import {
  OneClickRiskDisclaimerOverlay,
  consumeOneClickRiskDisclaimerConfirm,
  dismissOneClickRiskDisclaimer,
  getOneClickRiskDisclaimerVisible,
  requestOneClickRiskDisclaimer,
  subscribeOneClickRiskDisclaimer,
} from './components/OneClickRiskDisclaimerOverlay';

// Split-window support: the chart can show several chart panes (windows) at once. These helpers
// manage panes, toolbar targets, drawings per pane and undo/redo history.
import {
  ChartWindowsLayout,
  type ChartWindowPaneFrame,
} from './components/ChartWindowsLayout';
import { useChartWindowsFeature } from './useChartWindowsFeature';
import { useChartWindowVisualPreferences } from './useChartWindowVisualPreferences';
import {
  useChartWindowToolbarRouter,
  type ChartWindowToolbarTargetConfirmation,
} from './useChartWindowToolbarRouter';
import {
  resolveChartWindowCommandOwnerPaneId,
  shouldReleaseChartWindowOwnedAction,
} from './chartWindowActionOwnership';
import {
  collapseChartDrawingsToSingleWindow,
  expandChartDrawingsForSplitWindows,
  isChartDrawingForWindowContext,
  isChartDrawingForWindowPane,
  replaceChartWindowPaneDrawings,
} from './chartWindowDrawingScope';
import {
  getChartWindowDrawingHistoryAvailability,
  getChartWindowDrawingHistoryKey,
  reconcileChartWindowDrawingHistory,
  recordChartWindowDrawingChange,
  redoChartWindowDrawingHistory,
  undoChartWindowDrawingHistory,
  type ChartWindowDrawingHistory,
} from './chartWindowDrawingHistory';
import {
  isChartWindowRadialMenuRequestConfirmed,
  mapChartWindowGestureToMenuAnchor,
  type ChartWindowRadialMenuRequest,
} from './chartWindowRadialMenu';

// Shared chart constants and small helpers (spacing, colors, timing, trade volume limits).
import { ChartTapMenuViewport, CHART_AREA_TIME_SCALE_MIN_BAR_SPACING, CHART_AXIS_DIVIDER_DARK_COLOR as MT5_DARK_AXIS_BORDER_COLOR, CHART_AXIS_DIVIDER_LIGHT_COLOR as MT5_LIGHT_AXIS_BORDER_COLOR, CHART_DEFAULT_TIME_SCALE_BAR_SPACING, CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET, CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING, CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING, CHART_DRAWING_MAGNET_THRESHOLD_PX, CHART_GRID_LINE_STYLE, CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH, CHART_TAP_MENU_LOT_INPUT_SUPPRESSION_MS, CHART_TIME_SCALE_FIX_LEFT_EDGE, CHART_TIME_SCALE_FIX_RIGHT_EDGE, CHART_TRADE_COMPACT_SHEET_TOP_GAP, CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT, CHART_TRADE_SHEET_TOP_GAP, CHART_VIEWPORT_TOUCH_FAILSAFE_MS, formatLooseTradeVolumeLabel, resolveMaxTradeVolumeForMargin, getChartTradeContractSize, resolveVisibleTradeStopPreviewPrice, timeframes, ChartTradePreviewDragKey, TextInputCommitEvent, type ChartVisiblePriceRange } from "./ChartScreen.constants";

// Symbol metadata (flags, logos, full names), "show on chart" keys, exact quotes for the chart,
// the live tick accumulator (builds the current candle from incoming prices), context-scoped
// candles, and the life cycle of SL/TP drafts dragged on the chart.
import {
  resolveChartSymbolCategory,
  resolveChartSymbolFullName,
  resolveChartSymbolKey,
} from './chartSymbolMetadata';
import { type ChartShowOnChartKey } from './chartShowOnChart';
import {
  captureExactChartQuote,
  readExactChartQuoteForScope,
  selectNewestExactChartQuote,
  type ExactChartQuoteInput,
  type ExactChartQuoteSnapshot,
} from './exactChartQuote';
import {
  accumulateChartBidTick,
  projectChartLiveTickCandles,
  type ChartLiveTickAccumulator,
} from './chartLiveTickAccumulator';
import { resolveContextScopedChartCandles } from './chartContextScopedCandles';
import {
  buildChartProtectionPositionSignature,
  createChartProtectionDraftId,
  hasChartProtectionDraftReconciled,
  releaseChartProtectionDraftSubmission,
  subscribeChartProtectionDraftExecution,
  subscribeChartProtectionDraftSubmission,
  type ChartProtectionDraftExecutionEvent,
} from './chartProtectionDraftLifecycle';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Quotes own Bid/Ask display and execution eligibility; candles independently
// own O/H/L/C. Never substitute a candle close for a missing quote side.


// Makes a fake "buyers vs sellers" percentage for a symbol. It is not market data: it mixes a hash
// of the symbol name with the current day, hour and minute so the number changes slowly. Nothing
// in this file calls it at present.
const getSentimentForSymbol = (symbol: string) => {
  const now = new Date();
  let hash = 0;

  // Turn the symbol text into a number (a simple string hash).
  for (let i = 0; i < symbol.length; i++) {
    hash = symbol.charCodeAt(i) + ((hash << 5) - hash);
  }

  // Rotate every hour using day + hour so sentiment feels live
  const seed = Math.abs(hash + now.getDate() * 24 + now.getHours());

  // Add minute-based micro-drift (±3%) so it shifts slightly within the hour
  const drift = (now.getMinutes() % 7) - 3;

  // Buy share stays between 10% and 90%; sell share is the rest.
  const buyPct = Math.max(10, Math.min(90, 15 + (seed % 71) + drift));

  return { buyPct, sellPct: 100 - buyPct };
};

// Lazy-loaded chart WebView payload: avoids assembling and hashing the 1.5 MB
// inline HTML/JS chart bundle until `chartSurfaceReady` actually activates.
const EMPTY_CHART_SOURCE = {
  html: '',
  baseUrl: Platform.OS === 'android' ? 'https://localhost/' : 'about:blank',
} as const;
const IS_DEV_CHART_WEBVIEW = typeof __DEV__ !== 'undefined' && __DEV__;
let cachedChartWebViewPayload: {
  source: { html: string; baseUrl: string };
  devSourceKey: string;
  rawHtmlHash?: string;
  devModuleRef?: unknown;
  deferredDrawingTools?: boolean;
  conserveMemory?: boolean;
} | null = null;
let cachedLazyChartDrawingToolsJs: string | null = null;

function resolveChartWebViewHtmlModule(): typeof import('./rendering/ChartWebViewHtml') & {
  buildChartWebViewHtml?: (options?: {
    deferDrawingTools?: boolean;
    conserveMemory?: boolean;
  }) => string;
} {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./rendering/ChartWebViewHtml') as typeof import('./rendering/ChartWebViewHtml') & {
    buildChartWebViewHtml?: (options?: {
      deferDrawingTools?: boolean;
      conserveMemory?: boolean;
    }) => string;
  };
}

function resolveChartWebViewRawHtml(
  mod: ReturnType<typeof resolveChartWebViewHtmlModule> = resolveChartWebViewHtmlModule(),
  options?: { deferDrawingTools?: boolean; conserveMemory?: boolean },
): string {
  return typeof mod.buildChartWebViewHtml === 'function'
    ? mod.buildChartWebViewHtml(options)
    : mod.CH_HTML;
}

function getLazyChartDrawingToolsJs(): string {
  if (cachedLazyChartDrawingToolsJs !== null) {
    return cachedLazyChartDrawingToolsJs;
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { ENHANCED_DRAWING_TOOLS_JS } = require('./plugins/enhancedDrawingToolsString') as typeof import('./plugins/enhancedDrawingToolsString');
  if (ENHANCED_DRAWING_TOOLS_JS.slice(0, 512).includes('\n  ')) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { compactInlineJs } = require('./rendering/compactWebViewHtml') as typeof import('./rendering/compactWebViewHtml');
    cachedLazyChartDrawingToolsJs = compactInlineJs(ENHANCED_DRAWING_TOOLS_JS);
  } else {
    cachedLazyChartDrawingToolsJs = ENHANCED_DRAWING_TOOLS_JS;
  }
  return cachedLazyChartDrawingToolsJs;
}

function getChartWebViewPayload() {
  const htmlMod = resolveChartWebViewHtmlModule();
  const conserveMemory = shouldConserveDeviceMemory();
  const deferDrawingTools = conserveMemory;
  const htmlOptions = { deferDrawingTools, conserveMemory };
  if (
    cachedChartWebViewPayload &&
    (cachedChartWebViewPayload.conserveMemory !== conserveMemory ||
      cachedChartWebViewPayload.deferredDrawingTools !== deferDrawingTools)
  ) {
    cachedChartWebViewPayload = null;
  }
  let devRawHtml: string | null = null;
  let devRawHtmlHash: string | undefined;
  if (IS_DEV_CHART_WEBVIEW && cachedChartWebViewPayload) {
    if (cachedChartWebViewPayload.devModuleRef !== htmlMod) {
      devRawHtml = resolveChartWebViewRawHtml(htmlMod, htmlOptions);
      devRawHtmlHash = hashDevRefreshSource(devRawHtml);
      if (devRawHtmlHash !== cachedChartWebViewPayload.rawHtmlHash) {
        cachedChartWebViewPayload = null;
      } else {
        cachedChartWebViewPayload.devModuleRef = htmlMod;
      }
    }
  }
  if (!cachedChartWebViewPayload) {
    const CH_HTML = devRawHtml ?? resolveChartWebViewRawHtml(htmlMod, htmlOptions);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { compactWebViewHtml } = require('./rendering/compactWebViewHtml') as typeof import('./rendering/compactWebViewHtml');
    const html = compactWebViewHtml(CH_HTML);
    cachedChartWebViewPayload = {
      source: {
        html,
        baseUrl: Platform.OS === 'android' ? 'https://localhost/' : 'about:blank',
      },
      devSourceKey: getDevRefreshKey(
        'chart-native-webview',
        IS_DEV_CHART_WEBVIEW ? hashDevRefreshSource(html) : '',
      ),
      deferredDrawingTools: deferDrawingTools,
      conserveMemory,
      ...(IS_DEV_CHART_WEBVIEW
        ? {
            rawHtmlHash: devRawHtmlHash ?? hashDevRefreshSource(CH_HTML),
            devModuleRef: htmlMod,
          }
        : {}),
    };
  }
  return cachedChartWebViewPayload;
}

/** Pre-warms the Chart WebView HTML payload off the user tap frame during idle time. */
export function preloadChartWebViewPayload(): void {
  getChartWebViewPayload();
}

// Release the cached ~1.2 MB compacted Chart HTML string under OS memoryWarning, manual trim,
// or backgrounding so Hermes can reclaim the buffer immediately; it is transparently re-materialized
// on the next Chart mount.
registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' || reason === 'manual' || reason === 'background') {
    cachedChartWebViewPayload = null;
    cachedLazyChartDrawingToolsJs = null;
  }
});

// Strictly iOS WKWebView props. Passing a string `dataDetectorTypes` prop on Android
// Fabric crashes `RNCWebViewManagerDelegate.setProperty` with a fatal
// `ClassCastException: java.lang.String cannot be cast to com.facebook.react.bridge.ReadableArray`
// because `WebView.android.js` forwards unknown props straight to `RNCWebView` without
// normalizing strings into arrays like `WebView.ios.tsx` does.
const IOS_ONLY_CHART_WEBVIEW_PROPS: Partial<WebViewProps> | undefined =
  Platform.OS === 'ios'
    ? {
      allowsLinkPreview: false,
      textInteractionEnabled: false,
      dataDetectorTypes: ['none'],
      incognito: true,
      cacheEnabled: false,
    }
    : undefined;

// One shared scheduler that refreshes account data after a trade. Several trades close together
// cause only one refresh, deferred while additional orders in the same burst are still running.
const chartTradeResultRefreshScheduler = createCoalescedSessionRefreshScheduler(75, {
  shouldDefer: () => hasPendingMarketOrders() || hasProtectedPositionsMutation(),
  subscribeWakeup: marketOrderRequests.subscribe,
});

// Turn on to print extra bridge logs in development.
const CHART_BRIDGE_DEBUG = false;

// This big screen redraws for new prices or candles at most every 400 ms. The chart line itself is
// painted much faster by a separate path.
// The tiny Buy/Sell button and canonical WebView live-paint bridge own their
// own frame-cadence subscriptions. These intervals isolate only the giant
// Chart host's metadata/overlay React renders; they never delay candle/line
// painting.
const CHART_SCREEN_QUOTE_COMMIT_INTERVAL_MS = 400;
const CHART_SCREEN_CANDLE_COMMIT_INTERVAL_MS = 400;

// Backup timer for live painting when an animation frame does not come.
const CHART_LIVE_PAINT_FALLBACK_MS = 64;

// Extra touch area around the symbol name in the header. Not used in this file at present.
const CHART_SYMBOL_HEADER_HIT_SLOP = { top: 10, bottom: 18, left: 16, right: 48 };

// Colors for the O/H/L/C text row: neutral for open and close, green for high, red for low.
const CHART_OHLC_NEUTRAL_DARK_COLOR = '#FFFFFF';
const CHART_OHLC_NEUTRAL_LIGHT_COLOR = '#0F172A';
const CHART_OHLC_HIGH_COLOR = GDark.trading.profit;
const CHART_OHLC_LOW_COLOR = '#F23645';

// How long to wait after a tap on a split-window pane before treating it as a single tap.
// The chart document recognizes double taps for 350 ms. Leave enough bridge
// margin for CHART_DOUBLE_TAP to cancel promotion on a busy JS thread; toolbar
// ownership is claimed immediately, so actions do not wait for this timeout.
const CHART_WINDOW_FULL_PANE_SINGLE_TAP_DELAY_MS = 430;

// The on/off switches shown in the chart display settings list: label, icon and the preference key
// each one changes.
const CHART_SCALE_DISPLAY_ITEMS: Array<{
  key: keyof ChartDisplaySettings;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
    { key: 'showTicker', label: 'Show ticker', icon: 'pricetag-outline' },
    { key: 'showOHLC', label: 'Show OHLC', icon: 'stats-chart-outline' },
    { key: 'showQuickTradingButtons', label: 'Show quick trading buttons', icon: 'flash-outline' },
    { key: 'showLivePriceLine', label: 'Show live price line', icon: 'pulse-outline' },
    { key: 'showAskPriceLine', label: 'Show Ask line', icon: 'trending-up-outline' },
    { key: 'showLastPriceLine', label: 'Show last price line', icon: 'ellipse-outline' },
    { key: 'showGrid', label: 'Show grid', icon: 'grid-outline' },
    { key: 'periodSeparators', label: 'Period separators', icon: 'reorder-three-outline' },
    { key: 'showTickVolumes', label: 'Show tick volumes', icon: 'bar-chart-outline' },
    { key: 'showRealVolumes', label: 'Show real volumes', icon: 'podium-outline' },
    { key: 'showObjectDescriptions', label: 'Show object descriptions', icon: 'text-outline' },
    { key: 'showTradeLevels', label: 'Show trade levels', icon: 'shield-checkmark-outline' },
    { key: 'showTradeHistory', label: 'Show trade history', icon: 'git-compare-outline' },
  ];

// Display switches that are linked to a "show on chart" option. "Show trade levels" also turns the
// SL/TP lines on or off.
const CHART_DISPLAY_TO_SHOW_ON_CHART_KEY: Partial<Record<keyof ChartDisplaySettings, ChartShowOnChartKey>> = {
  showTradeLevels: 'slTpLevels',
};

// The time fields a live quote may carry. Different feeds name the time differently.
type ChartLiveQuoteTickFields = {
  time?: unknown;
  timestamp?: unknown;
  t?: unknown;
};

// One live candle for the O/H/L/C/V row, and the type of a function that wants to hear about it.
type ChartLiveOhlcCandle = Readonly<{
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
}>;

type ChartLiveOhlcListener = (candle: ChartLiveOhlcCandle | null) => void;

/**
 * The small "O: H: L: C:" text row under the symbol name. It listens to live candle and
 * crosshair scrub updates by itself, so new prices or crosshair movement redraw only this row
 * and not the whole chart screen. React.memo = skip redrawing when the props did not change.
 */
const ChartLiveOhlcRow = React.memo(function ChartLiveOhlcRow({
  contextKey,
  fallbackCandle,
  subscribe,
  subscribeCrosshair,
  displayDecimals,
  neutralColor,
  isDark,
  maxRowWidth,
  rowStyle,
  pairStyle,
  labelStyle,
  valueStyle,
}: {
  contextKey: string;
  fallbackCandle: ChartLiveOhlcCandle | null;
  subscribe: (listener: ChartLiveOhlcListener) => () => void;
  subscribeCrosshair?: (listener: ChartLiveOhlcListener) => () => void;
  displayDecimals: number;
  neutralColor: string;
  isDark: boolean;
  maxRowWidth?: number;
  rowStyle: any;
  pairStyle: any;
  labelStyle: any;
  valueStyle: any;
}) {
  const [liveCandle, setLiveCandle] = useState<ChartLiveOhlcCandle | null>(null);
  const [crosshairCandle, setCrosshairCandle] = useState<ChartLiveOhlcCandle | null>(null);

  useEffect(() => {
    setLiveCandle(null);
    return subscribe(setLiveCandle);
  }, [contextKey, subscribe]);

  useEffect(() => {
    setCrosshairCandle(null);
    if (!subscribeCrosshair) return undefined;
    return subscribeCrosshair(setCrosshairCandle);
  }, [contextKey, subscribeCrosshair]);

  // Show the touched candle while scrubbing with the crosshair; revert to the
  // latest live candle (or history fallback) when released.
  const candle = crosshairCandle
    ? crosshairCandle
    : liveCandle && (!fallbackCandle || liveCandle.time >= fallbackCandle.time)
      ? liveCandle
      : fallbackCandle;

  const formatValue = (value: number | null | undefined) =>
    formatBackendPrice(value, '--', displayDecimals);

  const items = [
    { label: 'O', value: formatValue(candle?.open), color: neutralColor },
    { label: 'H', value: formatValue(candle?.high), color: isDark ? CHART_OHLC_HIGH_COLOR : GLight.trading.profit },
    { label: 'L', value: formatValue(candle?.low), color: CHART_OHLC_LOW_COLOR },
    { label: 'C', value: formatValue(candle?.close), color: neutralColor },
  ];

  // Keep all four OHLC pairs (O, H, L, C) on one single line across every device width and
  // price precision without using adjustsFontSizeToFit inside an auto-width Fabric overlay.
  const totalChars = items.reduce((sum, item) => sum + item.label.length + 1 + item.value.length, 0);
  const effectiveMaxWidth = typeof maxRowWidth === 'number' && maxRowWidth > 0 ? maxRowWidth : 340;
  const baseFontSize = FONT_SIZE.micro;
  const baseColumnGap = 4;
  const estimatedWidth = totalChars * (baseFontSize * 0.65) + baseColumnGap * (items.length - 1) + items.length;
  const fittedScale = estimatedWidth > effectiveMaxWidth ? Math.max(0.75, effectiveMaxWidth / estimatedWidth) : 1;
  const fittedFontSize = fittedScale < 1 ? Math.max(7.5, Math.floor(baseFontSize * fittedScale * 2) / 2) : baseFontSize;
  const fittedColumnGap = fittedScale < 1 ? 3 : baseColumnGap;

  // A soft shadow so the text stays readable over the chart lines.
  const textShadowColor = isDark ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.8)';
  const textShadow = {
    textShadowColor,
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
    ...(fittedFontSize !== baseFontSize
      ? { fontSize: fittedFontSize, lineHeight: Math.ceil(fittedFontSize * 1.3) }
      : null),
  };

  // One label and value pair per price (O, H, L, C only — no V readout under OHLC).
  return (
    <View
      style={[rowStyle, fittedColumnGap !== baseColumnGap && { columnGap: fittedColumnGap }]}
      accessible
      accessibilityLabel={`Open ${formatValue(candle?.open)}, High ${formatValue(candle?.high)}, Low ${formatValue(candle?.low)}, Close ${formatValue(candle?.close)}`}
    >
      {items.map((item) => (
        <View key={item.label} style={pairStyle}>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[labelStyle, textShadow]}>{item.label}:</Text>
          <Text numberOfLines={1} maxFontSizeMultiplier={1.05} style={[valueStyle, textShadow, { color: item.color }]}>{item.value}</Text>
        </View>
      ))}
    </View>
  );
});

// The price range the user set by dragging the price scale, plus the range size it was based on.
type ChartManualPriceScaleSnapshot = ChartVisiblePriceRange & {
  referenceSpan: number;
};

// Turns a candle into the shape the chart page expects for one live update.
const buildChartTickPayload = (
  candle: {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume?: number;
    tickVolume?: number;
    realVolume?: number;
    closed?: boolean;
  },
  chartType: ChartVisualType,
) => {
  const volumeFields = {
    volume: candle.volume ?? 0,
    ...(typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume)
      ? { tickVolume: candle.tickVolume }
      : {}),
    ...(typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume)
      ? { realVolume: candle.realVolume }
      : {}),
    ...(typeof candle.closed === 'boolean' ? { closed: candle.closed } : {}),
  };

  // Line and Area carry `{ time, value }` for the main price series while also
  // preserving OHLC and volume fields so Line volume spikes and crosshair stay exact.
  if (chartType === 'line' || chartType === 'area') {
    return {
      time: candle.time,
      value: candle.close,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      ...volumeFields,
    };
  }

  // Candle-type charts (candles, hollow, bars, Renko ...) get all four prices and volume fields.
  return {
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    ...volumeFields,
  };
};

// Frozen empty lists that are reused. Always passing the same empty list (not a new one each time)
// lets memo checks see "nothing changed".
// Stable empty reference for the display series so the "no history yet" branch
// of `sanitizedCandles` doesn't churn referential identity each render.
const EMPTY_DISPLAY_CANDLES = Object.freeze(
  [],
) as unknown as ReturnType<typeof sanitizeCandlesForChart>;

const EMPTY_CHART_QUERY_ROWS = Object.freeze([]) as unknown as [];
const EMPTY_CHART_OVERLAY_MARKERS = Object.freeze([]) as unknown as ChartOverlayMarker[];

const EMPTY_CHART_TRADE_HISTORY_SEGMENTS = Object.freeze(
  [],
) as unknown as ChartOverlayTradeHistorySegment[];

const EMPTY_PERSISTED_CHART_DRAWINGS = Object.freeze(
  [],
) as unknown as PersistedChartDrawing[];

const EMPTY_FROZEN_PROTECTION_VALIDATION = Object.freeze({
  valid: true as const,
  message: '' as const,
});

const EMPTY_FROZEN_PROTECTION_LINES_BY_PANE = Object.freeze(
  {},
) as Readonly<Record<string, ChartOverlayPriceLine[]>>;

const CHART_ERROR_RECOVERY_MAX_RETRIES = 3;

// Short text key for a candle series: count, first and last time, and signatures of the last
// candles. Two equal keys mean the chart does not need new data.
const getChartSnapshotSignature = (snapshot: ReturnType<typeof buildChartSeriesSnapshot>): string =>
  [
    snapshot.length,
    snapshot.firstTime ?? 'null',
    snapshot.lastTime ?? 'null',
    snapshot.lastSignature,
    snapshot.previousLastSignature,
    snapshot.tailWithoutLastSignature,
  ].join('|');

// Remembers the first data shown before candle history arrived, so the view can be reset once the
// real history comes in.
type HistorylessBootstrapViewport = {
  contextKey: string;
  snapshot: ReturnType<typeof buildChartSeriesSnapshot>;
};

const EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT: HistorylessBootstrapViewport = {
  contextKey: '',
  snapshot: EMPTY_CHART_SERIES_SNAPSHOT,
};

// The candle prices needed to check that a saved drawing fits the current price range.
type ChartDrawingPriceCandle = {
  open: number;
  high: number;
  low: number;
  close: number;
};

// Limits for old saved drawings. A drawing whose points are far outside the price range (more than
// 4 times the range, or 20% of the price) is treated as belonging to another symbol. Fibonacci and
// measure drawings without a symbol or timeframe are always hidden.
const LEGACY_DRAWING_PRICE_RANGE_MULTIPLE = 4;
const LEGACY_DRAWING_RELATIVE_PRICE_TOLERANCE = 0.2;
const LEGACY_UNSCOPED_DRAWING_KINDS = new Set<PersistedChartDrawing['kind']>(['fib', 'measure']);

// Tool names: "none" (normal chart) and "crosshair" (the price/time inspector). Every other tool
// name means the user is drawing something.
const CHART_NO_DRAWING_TOOL = 'none';
const CHART_CROSSHAIR_TOOL = 'crosshair';

const isChartDrawingInputTool = (tool: string | null | undefined): tool is string =>
  typeof tool === 'string' && tool !== CHART_NO_DRAWING_TOOL && tool !== CHART_CROSSHAIR_TOOL;

// True when a saved drawing belongs to the chart on screen: same symbol, same timeframe and, in
// split-window mode, the same pane.
const isChartDrawingRecordForCurrentChart = (
  drawing: PersistedChartDrawing,
  chartSymbol: string,
  chartTimeframe: string,
  chartWindowPaneId?: string,
): boolean => {
  // Old Fibonacci or measure drawing saved without symbol or timeframe: hide it.
  if (LEGACY_UNSCOPED_DRAWING_KINDS.has(drawing.kind) && (!drawing.symbol || !drawing.timeframe)) {
    return false;
  }

  // Drawing made on another symbol.
  if (drawing.symbol && getChartDrawingBucketKey(drawing.symbol) !== getChartDrawingBucketKey(chartSymbol)) {
    return false;
  }

  // Drawing made on another timeframe.
  if (drawing.timeframe && normalizeTimeframe(drawing.timeframe) !== normalizeTimeframe(chartTimeframe)) {
    return false;
  }

  // Drawing made in another split-window pane.
  if (chartWindowPaneId && !isChartDrawingForWindowPane(drawing, chartWindowPaneId)) {
    return false;
  }

  return true;
};

type CandlePriceBounds = Readonly<{
  minAllowed: number;
  maxAllowed: number;
}>;

// WeakMap cache of candle min/max bounds so drawing filtering computes bounds ONCE per candle
// snapshot instead of rescanning every candle for every drawing (O(N) instead of O(D * N)).
const chartDrawingCandlePriceBoundsCache = new WeakMap<
  readonly ChartDrawingPriceCandle[],
  CandlePriceBounds | null
>();

const resolveCandlePriceBounds = (
  candles: readonly ChartDrawingPriceCandle[],
): CandlePriceBounds | null => {
  if (candles.length === 0) {
    return null;
  }

  const cached = chartDrawingCandlePriceBoundsCache.get(candles);
  if (cached !== undefined) {
    return cached;
  }

  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < candles.length; i += 1) {
    const candle = candles[i];
    if (candle.open < minPrice) minPrice = candle.open;
    if (candle.high < minPrice) minPrice = candle.high;
    if (candle.low < minPrice) minPrice = candle.low;
    if (candle.close < minPrice) minPrice = candle.close;
    if (candle.open > maxPrice) maxPrice = candle.open;
    if (candle.high > maxPrice) maxPrice = candle.high;
    if (candle.low > maxPrice) maxPrice = candle.low;
    if (candle.close > maxPrice) maxPrice = candle.close;
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice)) {
    chartDrawingCandlePriceBoundsCache.set(candles, null);
    return null;
  }

  // The allowed distance outside the range: the bigger of 4 times the range or 20% of the price.
  const span = Math.max(0, maxPrice - minPrice);
  const reference = Math.max(Math.abs(maxPrice), Math.abs(minPrice), 1);
  const tolerance = Math.max(
    span * LEGACY_DRAWING_PRICE_RANGE_MULTIPLE,
    reference * LEGACY_DRAWING_RELATIVE_PRICE_TOLERANCE,
  );

  const bounds: CandlePriceBounds = {
    minAllowed: minPrice - tolerance,
    maxAllowed: maxPrice + tolerance,
  };
  chartDrawingCandlePriceBoundsCache.set(candles, bounds);
  return bounds;
};

const isDrawingPriceCompatibleWithBounds = (
  drawing: PersistedChartDrawing,
  bounds: CandlePriceBounds | null,
): boolean => {
  // Zero-point records cannot render on the chart.
  if (drawing.points.length === 0) {
    return false;
  }
  // Scoped drawings carry their own symbol and timeframe, so skip legacy price-range checks.
  if (drawing.symbol && drawing.timeframe) {
    return true;
  }
  // No candles yet or invalid bounds: nothing to compare against, so keep the drawing.
  if (!bounds) {
    return true;
  }

  // Every point must have a real price inside the widened range.
  for (let i = 0; i < drawing.points.length; i += 1) {
    const price = drawing.points[i].price;
    if (!Number.isFinite(price) || price < bounds.minAllowed || price > bounds.maxAllowed) {
      return false;
    }
  }
  return true;
};

// True when every point of a drawing is near the current price range. It guards against old
// drawings that were saved without a symbol and would land far off screen.
const isDrawingPriceCompatibleWithCandles = (
  drawing: PersistedChartDrawing,
  candles: readonly ChartDrawingPriceCandle[],
): boolean => isDrawingPriceCompatibleWithBounds(drawing, resolveCandlePriceBounds(candles));

// Keeps only the saved drawings that belong to this chart and fit its prices.
const filterChartDrawingRecordsForCurrentChart = (
  drawings: readonly PersistedChartDrawing[],
  chartSymbol: string,
  chartTimeframe: string,
  candles: readonly ChartDrawingPriceCandle[] = [],
  chartWindowPaneId?: string,
): PersistedChartDrawing[] => {
  if (drawings.length === 0) {
    return EMPTY_PERSISTED_CHART_DRAWINGS;
  }
  // Only compute candle bounds lazily if a legacy unscoped drawing is actually present.
  let boundsResolved = false;
  let cachedBounds: CandlePriceBounds | null = null;
  return drawings.filter((drawing) => {
    if (
      !isChartDrawingRecordForCurrentChart(
        drawing,
        chartSymbol,
        chartTimeframe,
        chartWindowPaneId,
      )
    ) {
      return false;
    }
    if (drawing.points.length === 0) {
      return false;
    }
    if (drawing.symbol && drawing.timeframe) {
      return true;
    }
    if (!boundsResolved) {
      boundsResolved = true;
      cachedBounds = resolveCandlePriceBounds(candles);
    }
    return isDrawingPriceCompatibleWithBounds(drawing, cachedBounds);
  });
};

// WeakMap-cached incremental drawing signature: avoids re-stringifying unchanged drawings on
// every filter/commit while remaining 100% lossless across all drawing properties.
const chartDrawingRecordHashCache = new WeakMap<PersistedChartDrawing, string>();
const chartDrawingArraySignatureCache = new WeakMap<readonly PersistedChartDrawing[], string>();

const hashDrawingStringPair = (input: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
};

const getChartDrawingRecordFingerprint = (drawing: PersistedChartDrawing): string => {
  const cached = chartDrawingRecordHashCache.get(drawing);
  if (cached !== undefined) {
    return cached;
  }
  const fp = `${drawing.id}|${drawing.kind}|${hashDrawingStringPair(JSON.stringify(drawing))}`;
  chartDrawingRecordHashCache.set(drawing, fp);
  return fp;
};

const buildChartDrawingRecordsSignature = (drawings: readonly PersistedChartDrawing[]): string => {
  if (drawings.length === 0) {
    return '0';
  }
  const cached = chartDrawingArraySignatureCache.get(drawings);
  if (cached !== undefined) {
    return cached;
  }
  let combined = `${drawings.length}`;
  for (let i = 0; i < drawings.length; i += 1) {
    combined += `;${getChartDrawingRecordFingerprint(drawings[i])}`;
  }
  const signature = `${drawings.length}:${hashDrawingStringPair(combined)}`;
  chartDrawingArraySignatureCache.set(drawings, signature);
  return signature;
};

// Timing for the chart's start-up work, the safety watchdog, and retries when the chart page does
// not answer.
const CHART_RUNTIME_ACTIVE_DELAY_MS = 0;

// Background recovery work can wait a beat; first paint must not.
const CHART_FOCUS_WORK_DELAY_MS = 120;

// Surface mounts on the first real Chart focus with no multi-hundred-ms gate.
const CHART_SURFACE_MOUNT_DELAY_MS = 0;

// Let Quotes finish its first visible paint, then warm only the anonymous REST
// baseline. The live public candle subscription remains focus-gated.
const PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS = 500;
const PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS = 1500;

// How often the watchdog checks that the chart page painted, the minimum gap between two "init"
// messages, and how many times to re-ask for a paint confirmation.
const CHART_WATCHDOG_INTERVAL_MS = 3000;
const CHART_INIT_RETRY_MIN_MS = 5000;
const CHART_DATA_PAINT_ACK_RETRY_MAX = 2;

// At most two WebView rebuilds per symbol and timeframe visit when the page stops painting.
// A genuinely wedged renderer needs a new native WebView, not another command
// sent to the same unresponsive document. Keep recreation bounded per exact
// symbol/timeframe visit so a persistently broken page cannot churn processes.
const CHART_WEBVIEW_PAINT_STALL_RECOVERY_MAX = 2;

// How many painted charts (symbol + timeframe) are remembered for instant revisits.
/**
 * No-loader symbol revisit flow, for example EURUSD -> BTCUSD -> EURUSD:
 * 1. Native and the current WebView remember the last 16 charts that painted successfully.
 * 2. The symbol picker asks the WebView to restore a remembered chart before changing state.
 * 3. The WebView clears the old symbol's decorations, paints the cached candles, and replies.
 * 4. Native commits the symbol only after that exact reply. A miss uses the normal loading path.
 *
 * This is an in-memory session cache. A WebView remount, account change, or incompatible chart
 * appearance starts safely from an empty cache instead of showing stale market data.
 */
const CHART_PAINTED_CONTEXT_LRU_MAX = 16;

// Runs a timeframe-transition step at once (see timeframeTransition in the screen).
const runChartTimeframeTransitionStepNow = (work: () => void) => {
  work();
  return () => { };
};

// Background timeframe preload (see the preload effect in the screen): wait after the chart has
// painted, and pause after each history download so trade requests find the bridge free.
const CHART_TIMEFRAME_PRELOAD_START_DELAY_MS = 2_500;
const CHART_TIMEFRAME_PRELOAD_DOWNLOAD_GAP_MS = 400;

// How long to wait for the WebView to confirm a cached chart before falling back to normal
// loading.
// Older Android devices can spend several frames cloning and applying a warm
// series before the WebView -> native acknowledgement crosses the bridge.
// Keep the bounded miss fallback, but do not turn a valid warm hit into the
// normal loading path merely because that round trip exceeded one frame.
const CHART_CONTEXT_ACTIVATION_TIMEOUT_MS = 1_500;

// Grid line color in light mode, close to the MetaTrader 5 (MT5) look.
const MT5_LIGHT_GRID_COLOR = 'rgba(100,116,139,0.28)';

// Native ChartScreen paints forming-bar ticks directly into the WebView via
// imperative `paintCanonicalLiveTick` and updates the OHLC row imperatively via
// `ChartLiveOhlcRow`. Opting into structural-only candle commits eliminates
// steady-state tick re-renders of the 720-hook ChartScreenInner tree.
const CHART_SCREEN_LIVE_CANDLES_OPTIONS = Object.freeze({
  skipTailPriceOnlyRenders: true,
});

// Stable no-op subscriber so logged-in users never subscribe ChartScreenInner
// to guest-only public broker context updates.
const NOOP_PUBLIC_BROKER_SUBSCRIBE = () => () => { };

// WeakMap cache keyed by `positions` / `knownOpenPositions` array identity so
// Zustand selector evaluations skip re-hashing unchanged position arrays on
// unrelated store publishes.
type ChartPositionList = Parameters<typeof buildChartPositionStructuralSignature>[0];
const chartScreenPositionSignatureWeakCache = new WeakMap<ChartPositionList, string>();
const getMemoizedPositionStructuralSignature = (positionsList: ChartPositionList): string => {
  const cached = chartScreenPositionSignatureWeakCache.get(positionsList);
  if (cached !== undefined) {
    return cached;
  }
  const signature = buildChartPositionStructuralSignature(positionsList);
  chartScreenPositionSignatureWeakCache.set(positionsList, signature);
  return signature;
};

// Exact mirror of `buildCandleSignature` in `liveChartSync.ts` for the O(1)
// incremental forming-bar tail fast-path inside `paintCanonicalLiveTick`.
const buildSingleCandleSignature = (candle: {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  tickVolume?: number;
  realVolume?: number;
}): string =>
  `${candle.time}:${candle.open}:${candle.high}:${candle.low}:${candle.close}:${candle.volume ?? 0}:${candle.tickVolume ?? ''}:${candle.realVolume ?? ''}`;

// Hoisted Reanimated worklet for UI-thread symbol-header drag bounds clamping.
const clampSymbolHeaderAxisWorklet = (value: number, min: number, max: number): number => {
  'worklet';
  return Math.min(max, Math.max(min, value));
};

// Tiny zero-view headless leaf that owns the route-gated `useLiveSymbolQuote`
// subscription so steady-state quote ticks update `chartLiveQuoteRef` and feed
// exact-quote painting without re-rendering the 22k-line `ChartScreenInner`
// when the trade sheet is closed.
const ChartLiveQuoteHeadlessBridge = React.memo(function ChartLiveQuoteHeadlessBridge({
  chartSymbol,
  chartRuntimeActive,
  onQuoteUpdate,
}: {
  chartSymbol: string;
  chartRuntimeActive: boolean;
  onQuoteUpdate: (quote: ReturnType<typeof useLiveSymbolQuote>) => void;
}) {
  const liveQuote = useLiveSymbolQuote(chartSymbol, chartRuntimeActive, CHART_SCREEN_QUOTE_COMMIT_INTERVAL_MS);
  const onQuoteUpdateRef = useRef(onQuoteUpdate);
  onQuoteUpdateRef.current = onQuoteUpdate;
  useLayoutEffect(() => {
    onQuoteUpdateRef.current(liveQuote);
  }, [liveQuote]);
  return null;
});

/**
 * The whole chart screen. This one component holds almost all chart logic: it is many thousands of
 * lines long. The small ChartScreen wrapper at the end of the file only tells it whether the Chart
 * tab is the active screen.
 *
 * What the user sees and can do: the price chart for one symbol and timeframe (drawn in a WebView
 * with Lightweight Charts), a header with the symbol, prices and O/H/L/C values, Buy and Sell
 * buttons with a lot (volume) field, a trade sheet for market and pending orders with SL and TP,
 * lines for open positions and pending orders that can be dragged to change SL/TP, drawing tools,
 * a menu that opens when you tap the chart, display settings and split windows (several charts).
 *
 * How the first part of the component is organized (top to bottom):
 * 1. Activity flags: is the Chart tab visible, is the chart WebView allowed to start.
 * 2. Account login, polling of open positions, styles and user preferences.
 * 3. Open positions, chart colors and split-window (Chart Windows) setup.
 * 4. Saved drawings for this chart, symbol list, instrument details and market open/closed status.
 * 5. Lot (trade volume) inputs in the footer and in the trade sheet.
 * 6. Live prices (quotes), trade history (closed positions, deals), pending orders, alerts,
 *    account summary and balance.
 * 7. Trade result receipts and the state of the trade sheet (order type, price, SL, TP ...).
 * 8. Keyboard handling and size math for the trade sheet and the chart area.
 * 9. Drawing tool state, the tap menu, viewport (chart area) size and touch tracking.
 * 10. Candle data, closed-market rules, cleaned candles, drawing history (undo / redo).
 * 11. Price decimals, bid/ask for display and overlays, point and tick sizes.
 * 12. Selection of an open position on the chart and SL/TP edits for it.
 * 13. Drawing tool handlers, chart tap menu actions, display toggles.
 * 14. The movable symbol header, the trade sheet animation, and SL/TP commit logic.
 * Later parts of the component handle the WebView bridge, live painting and the JSX layout.
 *
 * Props: whether the Chart route is active, a function that says if trading is focused here, and
 * whether market data may be loaded at all (false while the login screens are in progress).
 */
const ChartScreenInner = React.memo(function ChartScreenInner({
  isChartRouteActive,
  isTradeExecutionFocused,
  marketDemandAllowed,
}: {
  isChartRouteActive: boolean;
  isTradeExecutionFocused: () => boolean;
  marketDemandAllowed: boolean;
}) {
  // Light or dark theme. When the chart is hidden, a theme change is applied a little later (480
  // ms) so the hidden chart does not slow down the visible screen.
  const chartThemeMode = useActiveOrDeferredThemeMode(isChartRouteActive, 480);
  const isDark = chartThemeMode === 'dark';

  // The theme color set, and the translate function for texts in the user's language.
  const T = isDark ? GDark : GLight;
  const { t } = useTranslation();

  // isChartRouteActive is provided by the thin ChartScreen wrapper below, so this
  // giant component (memoized) only re-renders when the chart's active state
  // actually flips — NOT on every unrelated tab switch. (usePathname re-renders
  // on any path change, which was re-rendering this 5000-line tree ~1s on every
  // bottom-tab switch and was the dominant tab-switch cost.)
  const isScreenFocused = isChartRouteActive;

  // useRef = a box that keeps a value between redraws without causing a redraw. This one lets
  // callbacks and timers read "is the chart focused" right now. It is kept up to date further down
  // in this component.
  const isScreenFocusedRef = useRef(isScreenFocused);
  const isAppForeground = useAppForeground();
  const isAppForegroundRef = useRef(isAppForeground);
  isAppForegroundRef.current = isAppForeground;

  // True when the chart is visible and live work (queries, quotes, polling) may run. It turns on
  // one animation frame after the Chart tab becomes active and off at once when it leaves.
  const chartRuntimeActive = useDeferredActiveFlag(isChartRouteActive, CHART_RUNTIME_ACTIVE_DELAY_MS);
  const chartRuntimeActiveRef = useRef(chartRuntimeActive);
  chartRuntimeActiveRef.current = chartRuntimeActive;
  // Defer heavy trade-history arrow/segment recomputation by 240ms on tab switch so closing
  // many positions on the Trade tab and switching to Chart reveals the chart instantaneously
  // without stalling the JS thread on Frame 0.
  const chartHistoryOverlayReady = useDeferredActiveFlag(isChartRouteActive, 240);

  // Mount the expensive WebView on the first real Chart focus, or earlier via
  // the idle-scheduled startup boot so a fresh app open pre-pays the WebView
  // document boot + chart-library parse before the first Chart tap.
  // The startup boot deliberately waits for preference hydration and an idle
  // JS slot (see useChartSurfaceStartupBoot) — an unconditional
  // boot-prewarm behind Quotes previously caused an Expo Go JS/native
  // allocation loop on lower-memory Android devices, starving the real tab
  // navigation callback. Once booted, the initialized surface stays mounted so
  // any tab return reveals the existing chart instead of rebuilding the
  // document. Heavy hidden queries, including anonymous candle history, stay
  // paused; only the selected symbol's
  // atomic candle+Bid WebView bridge and isolated Buy/Sell footer listener
  // remain warm so the first revealed frame is complete and current.
  const chartSurfaceActivated = useDeferredActiveFlag(isChartRouteActive, CHART_SURFACE_MOUNT_DELAY_MS);

  // Start the WebView early in the background (when the app is idle) so the first tap on Chart is
  // fast. The early start is skipped when the chart is already active, and cancelled while login
  // screens show.
  // Cancel pending startup boot under authentication; an already-mounted surface stays retained.
  const chartSurfaceStartupBooted = useChartSurfaceStartupBoot(chartSurfaceActivated || !marketDemandAllowed);

  // Once the chart surface was started, keep it: it stays true for the life of the screen.
  // On memory-conserving devices, `chartWebViewEvicted` can still unmount the underlying WebView
  // after an unfocused idle cooldown or on memoryWarning while preserving symbol/timeframe in Hermes.
  const chartSurfaceReady = useLatchedFlag(chartSurfaceActivated || chartSurfaceStartupBooted);
  const conserveDeviceMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const [chartWebViewEvicted, setChartWebViewEvicted] = useState(false);
  const isChartRouteActiveRef = useRef(isChartRouteActive);
  isChartRouteActiveRef.current = isChartRouteActive;
  const chartWebViewEvictedRef = useRef(chartWebViewEvicted);
  chartWebViewEvictedRef.current = chartWebViewEvicted;
  const evictChartWebViewForMemoryRef = useRef<() => void>(() => { });
  const chartPayloadDeferredDrawingToolsRef = useRef(false);
  const chartDrawingToolsInjectedRef = useRef(false);
  const isWebViewCurrentlyEvicted =
    chartWebViewEvicted && !isChartRouteActive && !isScreenFocused;

  // The account number (login). Prefer the live value; fall back to the saved account id. useMemo
  // = remembers a calculated value and only recalculates when the listed inputs change.
  // Derive login reactively from Zustand so the positions fetch re-triggers
  // when auth completes (login goes from undefined → valid number).
  const liveLogin = useLiveAccountState((s) => s.login);
  const persistedLoginId = useUserPreferences((s) => s.accountDetails?.id);
  const accountLogin = useMemo(() => {
    // Live login is known: use it.
    if (Number.isFinite(liveLogin) && liveLogin > 0) return liveLogin;

    // Otherwise use the saved account id if it is a real positive number. No login means guest.
    const parsed = Number(persistedLoginId);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;

    return undefined;
  }, [liveLogin, persistedLoginId]);

  // The function that loads open positions from the server.
  // Hydrate positions on page refresh
  const refreshPositions = usePositionsState((s) => s.refreshPositions);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. While the chart is visible and the user is logged in, load
  // positions now and then every 2 seconds, so new trades show on the chart even if a live push is
  // missed.
  // Fetch positions on mount AND poll every 10s so new trades always appear
  // on the chart even if the account WebSocket misses an event.
  useEffect(() => {
    if (!chartRuntimeActive || !isAppForeground || !accountLogin) return;
    let lastChartPositionsRestSyncAt = Date.now();
    refreshPositions(String(accountLogin));
    const interval = setInterval(() => {
      if (!isAppForegroundRef.current || isAndroidKeyboardGlidePaused()) return;
      const wsHealthy = useConnectionTelemetryStore.getState().connectionState === 'connected';
      const now = Date.now();
      if (wsHealthy && now - lastChartPositionsRestSyncAt < 30_000) return;
      lastChartPositionsRestSyncAt = now;
      refreshPositions(String(accountLogin));
    }, 10000);

    return () => clearInterval(interval);
  }, [accountLogin, chartRuntimeActive, isAppForeground, refreshPositions]);

  // Build the style sheet for the current theme.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);

  // Read many chart settings and their setters from the saved user preferences: symbol, timeframe,
  // chart type, colors, display switches, layout options, drawings per symbol, trade volume, lock
  // and hide flags for drawings, login state and the selected broker.
  const {
    chartSymbol,
    chartTimeframe,
    chartVisualType,
    chartColors,
    chartColorScheme,
    chartDisplay,
    chartViewportShowVolumePane,
    chartViewportShowDrawingToolbar,
    chartOneClickPanelAtBottom,
    chartVerticalScrollingLocked,
    chartAutoScaleEnabled,
    activeSymbolChartDrawingRecords,
    tradeVolume,
    chartTradeVolumeDisplayMode,
    setChartTimeframe,
    setChartVisualType,
    setChartViewportShowVolumePane,
    setChartViewportShowDrawingToolbar,
    setChartOneClickPanelAtBottom,
    setChartVerticalScrollingLocked,
    setChartAutoScaleEnabled,
    setChartDisplaySetting,
    setTradeVolume,
    setChartTradeVolumeDisplayMode,
    chartLockAll,
    chartHideAll,
    tradeSoundsEnabled,
    isLoggedIn,
    selectedBrokerId,
    setChartLockAll,
    setChartHideAll,
    setTradeSoundsEnabled,
    setChartDrawingRecordsForSymbol,
    removeQuoteSymbol,
  } = useUserPreferences(
    // useShallow makes the screen redraw only when one of these picked values really changes, not
    // on every change anywhere in the preferences store.
    useShallow((state) => ({
      chartSymbol: state.chartSymbol,
      chartTimeframe: state.chartTimeframe,
      chartVisualType: state.chartVisualType,
      chartColors: state.chartColors,
      chartColorScheme: state.chartColorScheme,
      chartDisplay: state.chartDisplay,
      chartViewportShowVolumePane: state.chartViewportShowVolumePane,
      chartViewportShowDrawingToolbar: state.chartViewportShowDrawingToolbar,
      chartOneClickPanelAtBottom: state.chartOneClickPanelAtBottom,
      chartVerticalScrollingLocked: state.chartVerticalScrollingLocked,
      chartAutoScaleEnabled: state.chartAutoScaleEnabled,
      activeSymbolChartDrawingRecords:
        state.chartDrawingRecordsBySymbol[getChartDrawingBucketKey(state.chartSymbol)]
        ?? EMPTY_PERSISTED_CHART_DRAWINGS,
      tradeVolume: state.tradeVolume,
      chartTradeVolumeDisplayMode: state.chartTradeVolumeDisplayMode,
      setChartTimeframe: state.setChartTimeframe,
      setChartVisualType: state.setChartVisualType,
      setChartViewportShowVolumePane: state.setChartViewportShowVolumePane,
      setChartViewportShowDrawingToolbar: state.setChartViewportShowDrawingToolbar,
      setChartOneClickPanelAtBottom: state.setChartOneClickPanelAtBottom,
      setChartVerticalScrollingLocked: state.setChartVerticalScrollingLocked,
      setChartAutoScaleEnabled: state.setChartAutoScaleEnabled,
      setChartDisplaySetting: state.setChartDisplaySetting,
      setTradeVolume: state.setTradeVolume,
      setChartTradeVolumeDisplayMode: state.setChartTradeVolumeDisplayMode,
      chartLockAll: state.chartLockAll,
      chartHideAll: state.chartHideAll,
      tradeSoundsEnabled: state.tradeSoundsEnabled,
      isLoggedIn: state.isLoggedIn,
      selectedBrokerId: state.brokerId,
      setChartLockAll: state.setChartLockAll,
      setChartHideAll: state.setChartHideAll,
      setTradeSoundsEnabled: state.setTradeSoundsEnabled,
      setChartDrawingRecordsForSymbol: state.setChartDrawingRecordsForSymbol,
      removeQuoteSymbol: state.removeQuoteSymbol,
    })),
  );

  // Server call that removes a symbol from the watchlist.
  const { mutate: removeServerWatchlistSymbol } = useRemoveWatchlistMutation();

  // Redraw when the public broker context changes (guest users only; logged-in
  // traders pass a stable no-op subscriber so public context ticks never wake
  // the 22k-line Chart host).
  useSyncExternalStore(
    isLoggedIn ? NOOP_PUBLIC_BROKER_SUBSCRIBE : subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  // True for a guest who browses the public demo market without logging in.
  const isPublicDemoMarket = isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  // The current broker session and its cache namespace. Market data is stored under this name, so
  // data from another account or from the public market is never mixed in.
  const activeChartSession = useActiveBrokerQuerySession();
  const activeChartCredentialScopeKey = useActiveBrokerCredentialScopeKey();
  const activeChartSessionCacheNamespace = activeChartSession?.cacheNamespace ?? '';
  const chartMarketDataCacheNamespace = isPublicDemoMarket
    ? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE
    : activeChartSessionCacheNamespace;

  // A key for "this account's data for this symbol". Remembered prices are only reused for the
  // same key.
  const chartTradeDisplayQuoteScopeKey =
    `${chartMarketDataCacheNamespace}:${chartSymbol.trim().toUpperCase()}`;

  // The last good bid/ask for the Buy/Sell buttons, kept while no fresh price has arrived.
  const retainedChartTradeDisplayQuoteRef = useRef<ExactChartQuoteSnapshot | null>(null);

  // Prepare the hidden "More" action screens for this symbol ahead of time, so a tap there only
  // has to make them visible.
  useEffect(() => {
    if (!chartRuntimeActive) {
      return;
    }
    // Keep the retained Chart More shells on the exact symbol before any tap;
    // the option press can then be a UI-thread visibility flip only.
    prepareChartActionLaunch(chartSymbol);
  }, [chartRuntimeActive, chartSymbol]);

  // A few theme colors used often in this screen.
  const BLUE = T.trading.buy.primary;
  const TEXT_MUTED = T.textMuted;
  const HEADER_CONTROL_COLOR = T.text;
  const RADIAL_MENU_RING_COLOR = isDark ? T.bgSecondary : T.bg;

  // Open positions as last seen, and a short signature of their "shape" (ticket, symbol, side,
  // prices). These let the hidden chart reuse old values instead of reworking them on every price
  // change.
  const retainedChartPositionsRef = useRef(usePositionsState.getState().positions);
  const retainedChartPositionSignatureRef = useRef<string | null>(null);

  // First run only: compute the signature once.
  if (retainedChartPositionSignatureRef.current === null) {
    retainedChartPositionSignatureRef.current = getMemoizedPositionStructuralSignature(retainedChartPositionsRef.current);
  }

  // Wake up and drain burst-frozen position/balance selectors once a market-order burst
  // settles (260ms cooldown expires) so Chart never stays stuck on pre-burst snapshots.
  const [marketOrderBurstDrainEpoch, setMarketOrderBurstDrainEpoch] = useState(0);
  useEffect(() => {
    if (!chartRuntimeActive) return undefined;
    let wasBursting = isMarketOrderBurstActive();
    const unsubscribe = subscribeMarketOrderBurst(() => {
      const nowBursting = isMarketOrderBurstActive();
      if (wasBursting && !nowBursting) {
        setMarketOrderBurstDrainEpoch((epoch) => epoch + 1);
      }
      wasBursting = nowBursting;
    });
    if (wasBursting && !isMarketOrderBurstActive()) {
      setMarketOrderBurstDrainEpoch((epoch) => epoch + 1);
    }
    return unsubscribe;
  }, [chartRuntimeActive]);

  // Redraw the chart only when the shape of the positions changes, not when only their profit
  // moves. While the chart is hidden, return the remembered signature so nothing is recomputed.
  // Position pushes replace currentPrice/P&L at feed cadence. Open-line
  // geometry only changes when the structural fields below change; live labels
  // are calculated from the separately coalesced quote. Selecting a primitive
  // signature prevents P/L-only arrays from re-rendering the full Chart host.
  const selectChartPositionStructuralSignature = useCallback(
    (state: ReturnType<typeof usePositionsState.getState>) => (
      chartRuntimeActive && !isMarketOrderBurstActive()
        ? getMemoizedPositionStructuralSignature(state.positions)
        : retainedChartPositionSignatureRef.current!
    ),
    [chartRuntimeActive, marketOrderBurstDrainEpoch],
  );
  const chartPositionStructuralSignature = usePositionsState(selectChartPositionStructuralSignature);

  // Remember the latest signature while the chart is visible outside active order bursts.
  if (chartRuntimeActive && !isMarketOrderBurstActive()) {
    // Zustand evaluates every selector on every ledger publication. A hidden freeze or
    // in-flight burst retains the prior signature until settlement, avoiding 80+ line redraws.
    retainedChartPositionSignatureRef.current = chartPositionStructuralSignature;
  }

  // The list of open positions used by the chart. It is rebuilt only when the signature changes.
  const positions = useMemo(() => {
    // Chart hidden: keep the last list.
    if (!chartRuntimeActive) {
      return retainedChartPositionsRef.current;
    }

    // Chart visible: read the current list and remember it.
    const latestPositions = usePositionsState.getState().positions;
    retainedChartPositionsRef.current = latestPositions;

    return latestPositions;
  }, [chartPositionStructuralSignature, chartRuntimeActive, marketOrderBurstDrainEpoch]);

  // All positions known to be open (also those not yet in the main list). Isolated by structural
  // signature while active and frozen while hidden so P/L ticks never wake the Chart host.
  const retainedKnownOpenPositionsRef = useRef(usePositionsState.getState().knownOpenPositions);
  const retainedKnownOpenPositionSignatureRef = useRef<string | null>(null);
  if (retainedKnownOpenPositionSignatureRef.current === null) {
    retainedKnownOpenPositionSignatureRef.current = getMemoizedPositionStructuralSignature(
      retainedKnownOpenPositionsRef.current,
    );
  }

  const selectChartKnownOpenPositionStructuralSignature = useCallback(
    (state: ReturnType<typeof usePositionsState.getState>) => (
      chartRuntimeActive && !isMarketOrderBurstActive()
        ? getMemoizedPositionStructuralSignature(state.knownOpenPositions)
        : retainedKnownOpenPositionSignatureRef.current!
    ),
    [chartRuntimeActive, marketOrderBurstDrainEpoch],
  );
  const chartKnownOpenPositionStructuralSignature = usePositionsState(
    selectChartKnownOpenPositionStructuralSignature,
  );

  if (chartRuntimeActive && !isMarketOrderBurstActive()) {
    retainedKnownOpenPositionSignatureRef.current = chartKnownOpenPositionStructuralSignature;
  }

  const knownOpenPositions = useMemo(() => {
    if (!chartRuntimeActive) {
      return retainedKnownOpenPositionsRef.current;
    }

    const latestKnownOpenPositions = usePositionsState.getState().knownOpenPositions;
    retainedKnownOpenPositionsRef.current = latestKnownOpenPositions;

    return latestKnownOpenPositions;
  }, [chartKnownOpenPositionStructuralSignature, chartRuntimeActive, marketOrderBurstDrainEpoch]);

  // Positions closed a moment ago, before the server history includes them. Frozen while hidden or bursting.
  const retainedRecentlyClosedPositionsRef = useRef(usePositionsState.getState().recentlyClosedPositions);
  const selectChartRecentlyClosedPositions = useCallback(
    (state: ReturnType<typeof usePositionsState.getState>) => {
      if (chartRuntimeActive && !isMarketOrderBurstActive()) {
        retainedRecentlyClosedPositionsRef.current = state.recentlyClosedPositions;
        return state.recentlyClosedPositions;
      }

      return retainedRecentlyClosedPositionsRef.current;
    },
    [chartRuntimeActive, marketOrderBurstDrainEpoch],
  );
  const recentlyClosedPositions = usePositionsState(selectChartRecentlyClosedPositions);

  // Closing deals synthesized immediately on trade close (0ms before /deals REST refetch settles).
  const retainedRecentlyClosedDealsRef = useRef(usePositionsState.getState().recentlyClosedDeals);
  const selectChartRecentlyClosedDeals = useCallback(
    (state: ReturnType<typeof usePositionsState.getState>) => {
      if (chartRuntimeActive && !isMarketOrderBurstActive()) {
        retainedRecentlyClosedDealsRef.current = state.recentlyClosedDeals;
        return state.recentlyClosedDeals;
      }

      return retainedRecentlyClosedDealsRef.current;
    },
    [chartRuntimeActive, marketOrderBurstDrainEpoch],
  );
  const recentlyClosedDeals = usePositionsState(selectChartRecentlyClosedDeals);

  // Memory of trade openings. It keeps the "opened here" arrow of a trade on the chart while the
  // position disappears from the open list but is not yet in the history list.
  const chartTradeOpeningRetentionRef = useRef(
    createChartTradeOpeningRetentionState(),
  );

  const retainedChartTradeOpenings = useMemo(
    () => {
      // Record openings from the known-open list first, then from the main position list.
      if (knownOpenPositions.length > 0) {
        retainChartTradeOpenings(
          chartTradeOpeningRetentionRef.current,
          chartMarketDataCacheNamespace,
          knownOpenPositions,
        );
      }

      return retainChartTradeOpenings(chartTradeOpeningRetentionRef.current, chartMarketDataCacheNamespace, positions);
    },
    [chartMarketDataCacheNamespace, knownOpenPositions, positions],
  );

  // More preferences: "loaded from storage yet", which trade objects to show on the chart, and the
  // one-click trading switch with its risk disclaimer. One-click trading sends an order on a
  // single tap without a confirm step.
  const preferencesHydrated = useUserPreferences((s) => s.hasHydrated);
  const chartShowOnChart = useUserPreferences((s) => s.chartShowOnChart);
  const setChartShowOnChartItem = useUserPreferences((s) => s.setChartShowOnChartItem);
  const oneClickAccepted = useUserPreferences(
    (s) => s.oneClickAccepted && s.oneClickDisclaimerAccepted,
  );

  const setOneClickAccepted = useUserPreferences((s) => s.setOneClickAccepted);
  const setOneClickDisclaimerAccepted = useUserPreferences((s) => s.setOneClickDisclaimerAccepted);

  // useState = a value the screen remembers; changing it redraws the screen. Shows the one-click
  // risk disclaimer popup.
  const [showOneClickDisclaimer, setShowOneClickDisclaimer] = useState(false);
  useEffect(() => {
    setShowOneClickDisclaimer(getOneClickRiskDisclaimerVisible());
    return subscribeOneClickRiskDisclaimer(setShowOneClickDisclaimer);
  }, []);

  // Short local names for the scroll lock and auto-scale preferences.
  const isVerticalScrollingLocked = chartVerticalScrollingLocked;
  const isChartAutoScaleEnabled = chartAutoScaleEnabled;

  // The final chart colors for the current theme and color scheme.
  const resolvedChartColors = useMemo(
    () => resolveChartColorsForTheme(chartColors, chartColorScheme, isDark),
    [chartColors, chartColorScheme, isDark],
  );

  // Grid and axis border colors for the theme.
  const chartGridColor = useMemo(
    () => (isDark ? resolvedChartColors.grid : MT5_LIGHT_GRID_COLOR),
    [isDark, resolvedChartColors.grid],
  );

  const chartAxisBorderColor = useMemo(
    () => (isDark ? MT5_DARK_AXIS_BORDER_COLOR : MT5_LIGHT_AXIS_BORDER_COLOR),
    [isDark],
  );

  // Text keys of the colors. When a key changes, the chart page gets the new colors. The second
  // key holds only the colors of the price series (candles, bars, line).
  const chartColorsSignature = useMemo(() => JSON.stringify(resolvedChartColors), [resolvedChartColors]);
  const chartSeriesColorsSignature = useMemo(
    () =>
      JSON.stringify({
        candlesUptrend: resolvedChartColors.candlesUptrend,
        candlesDowntrend: resolvedChartColors.candlesDowntrend,
        hollowBody: chartVisualType === 'hollow' ? resolvedChartColors.hollowBody : '',
        barsUptrend: resolvedChartColors.barsUptrend,
        barsDowntrend: resolvedChartColors.barsDowntrend,
        lineBody: resolvedChartColors.lineBody,
      }),
    [
      chartVisualType,
      resolvedChartColors.barsDowntrend,
      resolvedChartColors.barsUptrend,
      resolvedChartColors.candlesDowntrend,
      resolvedChartColors.candlesUptrend,
      resolvedChartColors.hollowBody,
      resolvedChartColors.lineBody,
    ],
  );

  // Split-window callbacks. The real code that switches a pane's symbol or timeframe is written
  // later in this component, so these stable wrappers call whatever function the refs hold at that
  // time.
  const chartWindowCommitContextImplementationRef = useRef<(
    symbol: string,
    timeframe: string,
  ) => void>(() => { });

  const chartWindowCancelContextImplementationRef = useRef<() => void>(() => { });
  const commitChartWindowContext = useCallback((symbol: string, timeframe: string) => {
    chartWindowCommitContextImplementationRef.current(symbol, timeframe);
  }, []);

  const cancelChartWindowContext = useCallback(() => {
    chartWindowCancelContextImplementationRef.current();
  }, []);

  // The Chart Windows feature: one chart or several panes, which pane is active, and the layout.
  const chartWindows = useChartWindowsFeature({
    symbol: chartSymbol,
    timeframe: chartTimeframe,
    active: isScreenFocused,
    onCommitContext: commitChartWindowContext,
    onCancelPendingContext: cancelChartWindowContext,
  });

  // In split mode, the pane whose drawings the Objects screen should list.
  // The pane Objects lists drawings for while Chart Windows is split.
  const chartObjectsLaunchPaneId = chartWindows.isSplit
    ? chartWindows.toolbarTargetPaneId ?? chartWindows.activePane.id
    : null;

  // While the chart is visible, prepare the Objects screen for this pane in advance.
  useEffect(() => {
    if (isScreenFocused) {
      // Lets the display-only Objects page be built for this chart before any
      // tap, so opening Objects is a native visibility flip of a finished page.
      prepareChartObjectsLaunch(chartObjectsLaunchPaneId);
    }
  }, [chartObjectsLaunchPaneId, isScreenFocused]);

  // Buttons that place the split panes side by side or one above the other. useCallback = keeps
  // the same function between redraws so children do not redraw for nothing.
  const setChartWindowsLayout = chartWindows.setLayout;
  const handleSetChartWindowsHorizontal = useCallback(() => {
    setChartWindowsLayout('horizontal');
  }, [setChartWindowsLayout]);

  const handleSetChartWindowsVertical = useCallback(() => {
    setChartWindowsLayout('vertical');
  }, [setChartWindowsLayout]);

  // Per-pane look settings, and a ref that always holds the newest window state.
  const chartWindowVisualPreferences = useChartWindowVisualPreferences(chartWindows.state);
  const chartWindowsStateRef = useRef(chartWindows.state);
  chartWindowsStateRef.current = chartWindows.state;

  // A view command for split panes ("scroll to last bar", "reset vertical scale", "reset view").
  // The revision number makes the same command fire again when repeated.
  type ChartWindowViewportCommand = Readonly<{
    revision: number;
    type: 'scrollToLastBar' | 'resetVerticalScale' | 'resetViewport';
  }>;
  const chartWindowViewportCommandRevisionRef = useRef(0);
  const [chartWindowViewportCommands, setChartWindowViewportCommands] = useState<
    Readonly<Record<string, ChartWindowViewportCommand>>
  >({});

  // Sends a view command to the target pane, or to all panes when no single pane is targeted.
  // Returns true when the active pane is one of the targets (the caller then acts on the main
  // chart).
  const routeChartWindowViewportCommand = useCallback((
    type: ChartWindowViewportCommand['type'],
  ): boolean => {
    const current = chartWindowsStateRef.current;
    const targetPaneIds = current.toolbarTargetPaneId === null
      ? current.panes.map((pane) => pane.id)
      : [current.toolbarTargetPaneId];

    // Give the command a new number so panes see it as new.
    const revision = chartWindowViewportCommandRevisionRef.current + 1;
    chartWindowViewportCommandRevisionRef.current = revision;

    // Store the command for each target pane.
    setChartWindowViewportCommands((previous) => {
      const next = { ...previous };
      targetPaneIds.forEach((paneId) => {
        next[paneId] = Object.freeze({ revision, type });
      });

      return Object.freeze(next);
    });

    return targetPaneIds.includes(current.activePaneId);
  }, []);

  // Saved drawings are stored per symbol "bucket". Subscribe only to the active symbol's bucket
  // (plus auxiliary pane buckets when split) instead of the entire map so unrelated symbol edits
  // never re-render ChartScreen.
  const chartDrawingBucketKey = useMemo(() => getChartDrawingBucketKey(chartSymbol), [chartSymbol]);
  const splitChartDrawingPaneBucketKeys = useMemo(
    () => (chartWindows.isSplit
      ? Array.from(new Set(chartWindows.state.panes.map((pane) => getChartDrawingBucketKey(pane.symbol))))
      : []),
    [chartWindows.isSplit, chartWindows.state.panes],
  );
  const splitChartDrawingBuckets = useUserPreferences(
    useShallow((state) => {
      if (splitChartDrawingPaneBucketKeys.length === 0) {
        return EMPTY_PERSISTED_CHART_DRAWINGS as unknown as readonly PersistedChartDrawing[][];
      }
      return splitChartDrawingPaneBucketKeys.map(
        (key) => state.chartDrawingRecordsBySymbol[key] ?? EMPTY_PERSISTED_CHART_DRAWINGS,
      );
    }),
  );
  const chartDrawingRecordsBySymbol = useMemo(() => {
    const scoped: Record<string, PersistedChartDrawing[]> = {
      [chartDrawingBucketKey]: activeSymbolChartDrawingRecords,
    };
    for (let i = 0; i < splitChartDrawingPaneBucketKeys.length; i += 1) {
      scoped[splitChartDrawingPaneBucketKeys[i]] =
        splitChartDrawingBuckets[i] ?? EMPTY_PERSISTED_CHART_DRAWINGS;
    }
    return scoped;
  }, [
    activeSymbolChartDrawingRecords,
    chartDrawingBucketKey,
    splitChartDrawingBuckets,
    splitChartDrawingPaneBucketKeys,
  ]);
  const persistedChartDrawingRecords = useMemo(
    () => chartDrawingRecordsBySymbol[chartDrawingBucketKey] ?? [],
    [chartDrawingBucketKey, chartDrawingRecordsBySymbol],
  );

  // Keep only the drawings for this timeframe (and this pane in split mode).
  const scopedChartDrawingRecords = useMemo(
    () => filterChartDrawingRecordsForCurrentChart(
      persistedChartDrawingRecords,
      chartSymbol,
      chartTimeframe,
      [],
      chartWindows.isSplit ? chartWindows.activePane.id : undefined,
    ),
    [
      chartSymbol,
      chartTimeframe,
      chartWindows.activePane.id,
      chartWindows.isSplit,
      persistedChartDrawingRecords,
    ],
  );

  // When split mode turns on or off, copy drawings to every pane or fold them back to one chart,
  // for every symbol. Only store a bucket when it really changed.
  useEffect(() => {
    const allBuckets = useUserPreferences.getState().chartDrawingRecordsBySymbol;
    Object.entries(allBuckets).forEach(([bucketSymbol, records]) => {
      // Split: give each matching pane its own copy and drop drawings of closed panes. Single:
      // keep only the active pane's drawings, as plain (not pane-bound) drawings.
      const next = chartWindows.isSplit
        ? expandChartDrawingsForSplitWindows(
          records,
          chartWindows.state.panes,
          bucketSymbol,
        )
        : collapseChartDrawingsToSingleWindow(
          records,
          chartWindows.activePane.id,
        );

      // The helpers return the same list when nothing had to change.
      if (next !== records) {
        setChartDrawingRecordsForSymbol(bucketSymbol, next);
      }
    });
  }, [
    chartDrawingRecordsBySymbol,
    chartWindows.activePane.id,
    chartWindows.isSplit,
    chartWindows.state.panes,
    setChartDrawingRecordsForSymbol,
  ]);

  // Drawings for each split pane, filtered by that pane's own symbol and timeframe.
  const chartWindowDrawingRecordsByPane = useMemo(
    () => Object.freeze(Object.fromEntries(
      chartWindows.state.panes.map((pane) => {
        const bucket = chartDrawingRecordsBySymbol[getChartDrawingBucketKey(pane.symbol)] ?? [];

        return [
          pane.id,
          filterChartDrawingRecordsForCurrentChart(
            bucket,
            pane.symbol,
            pane.timeframe,
            [],
            chartWindows.isSplit ? pane.id : undefined,
          ),
        ];
      }),
    )),
    [chartDrawingRecordsBySymbol, chartWindows.isSplit, chartWindows.state.panes],
  );

  // The symbol list from the server (loaded only while the chart is visible), and the list the
  // symbol picker shows.
  const { data: apiSymbolsData } = useMarketSymbols(chartRuntimeActive);
  const availableSymbols = useMemo(
    () => buildAvailableChartSymbols(chartSymbol, apiSymbolsData),
    [apiSymbolsData, chartSymbol],
  );

  // Instrument details for this symbol: digits, lot limits, contract size and so on.
  const { data: chartInstrumentMeta } = useInstrumentMeta(chartSymbol, chartRuntimeActive);

  // The retained chart surface preloads this lightweight session boundary so
  // the first visible closed-market frame is already clamped to its last bar.
  const {
    data: chartMarketStatus,
    refetch: refetchChartMarketStatus,
  } = useMarketStatus(
    chartSymbol,
    chartSurfaceReady,
    chartRuntimeActive,
  );

  // When the chart becomes visible for a logged-in user, ask for the market status right away.
  useEffect(() => {
    // Skip for guests, without a session, or while the chart is hidden or not started.
    if (
      !isLoggedIn ||
      !activeChartSessionCacheNamespace ||
      !chartRuntimeActive ||
      !chartSurfaceReady
    ) return;

    // Re-enabling a 30-second TanStack polling interval does not fetch now.
    // Refetch on reveal so a retained weekend-closed chart cannot remain
    // clamped for another interval after the market has already reopened.
    void refetchChartMarketStatus();
  }, [
    activeChartSessionCacheNamespace,
    chartRuntimeActive,
    chartSurfaceReady,
    isLoggedIn,
    refetchChartMarketStatus,
  ]);

  // Smallest, biggest and step lot size for this symbol.
  const tradeVolumeBounds = useMemo(
    () => ({
      minVolume: chartInstrumentMeta?.minVolume,
      maxVolume: chartInstrumentMeta?.maxVolume,
      stepVolume: chartInstrumentMeta?.stepVolume,
    }),
    [chartInstrumentMeta?.maxVolume, chartInstrumentMeta?.minVolume, chartInstrumentMeta?.stepVolume],
  );

  // State for the lot field in the footer: the text typed, whether it is being edited or opening,
  // the input element, and the lot picker (a list of sizes) with its mode.
  const [lotInput, setLotInput] = useState(() => formatTradeVolume(tradeVolume, tradeVolumeBounds));
  const footerLotDraftRef = useRef(lotInput);
  const [footerLotEditorFocused, setFooterLotEditorFocused] = useState(false);
  const [footerLotEditorOpening, setFooterLotEditorOpening] = useState(false);
  const footerLotEditorInputRef = useRef<TextInput>(null);
  const [footerLotPickerMode, setFooterLotPickerMode] = useState<FooterLotPickerMode | null>(null);
  const showFooterLotPicker = footerLotPickerMode !== null;

  // MT5-style invalid-lot state: when the user manually types a lot that isn't a
  // valid step/range, we keep it visible + flagged and block trading instead of
  // silently snapping it. `footerLotInvalidDisplay` holds the exact typed text.
  const [footerLotInvalid, setFooterLotInvalid] = useState(false);
  const [footerLotInvalidDisplay, setFooterLotInvalidDisplay] = useState('');

  // Synchronous "lot editor active" flag. The chart-viewport freeze is driven by
  // React state (footerLotEditorFocused/Opening), so a keyboard-resize layout can
  // fire BEFORE that state propagates to the onLayout closure — the chart shrinks
  // + reflows once (the visible "jump"). This ref flips true the instant the lot
  // editor opens so onLayout can freeze the very first shrink.
  const footerLotEditorActiveRef = useRef(false);
  const footerLotKeyboardSeenOpenRef = useRef(false);
  const pendingAndroidHideCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAndroidOpenCommitRef = useRef(false);
  const pendingAndroidOpenCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAndroidCloseDraftRef = useRef<string | null>(null);
  const pendingAndroidCloseCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const androidFooterLotKeyboardSync = useAndroidChartFooterLotKeyboardSync();
  const androidFooterLotFallbackZero = useSharedValue(0);
  const androidFooterLotLiftShared =
    androidFooterLotKeyboardSync?.lift ?? androidFooterLotFallbackZero;
  const androidFooterLotKeyboardHeightShared =
    androidFooterLotKeyboardSync?.keyboardHeight ?? androidFooterLotFallbackZero;
  const androidFooterLotTranslateModeShared =
    androidFooterLotKeyboardSync?.chartFooterLotTranslateMode ?? androidFooterLotFallbackZero;
  const canUseAndroidFooterLotTranslateRef = useRef(false);

  // State for the volume field inside the trade sheet: focus and the text typed.
  const [chartTradeVolumeInputFocused, setChartTradeVolumeInputFocused] = useState(false);
  const chartTradeVolumeInputFocusedRef = useRef(false);
  const [chartTradeVolumeDraft, setChartTradeVolumeDraft] = useState(() => formatTradeVolume(tradeVolume, tradeVolumeBounds));
  const chartTradeVolumeDraftRef = useRef(chartTradeVolumeDraft);

  // Set the footer lot text in both the ref (read at once by handlers) and the state (shown on
  // screen).
  const setFooterLotDraft = useCallback((nextDraft: string) => {
    footerLotDraftRef.current = nextDraft;
    setLotInput(nextDraft);
  }, []);

  // Same for the volume text inside the trade sheet.
  const setChartTradeVolumeDraftValue = useCallback((nextDraft: string) => {
    chartTradeVolumeDraftRef.current = nextDraft;
    setChartTradeVolumeDraft(nextDraft);
  }, []);

  // Safely strip MT4/MT5 suffixes like 'm', '.c', '_std' to resolve flags properly
  const baseSymbol = useMemo(() => resolveChartSymbolKey(chartSymbol), [chartSymbol]);

  // Turn the market status into simple rules: open, closed, and so on.
  const chartMarketSessionPolicy = useMemo(
    () => resolveChartMarketSessionPolicy(chartMarketStatus),
    [chartMarketStatus],
  );

  // This is deliberately status-driven, not symbol- or broker-driven. A normal
  // 24x7 crypto response stays open; an explicit maintenance closure is still
  // honored. Unknown status never destructively truncates the chart.
  const isChartMarketClosed = chartMarketSessionPolicy.quotePhase === 'closed';

  // The live price for this symbol. Steady-state ticks are owned by the tiny
  // zero-view `ChartLiveQuoteHeadlessBridge` leaf (which runs `useLiveSymbolQuote`
  // at CHART_SCREEN_QUOTE_COMMIT_INTERVAL_MS = 400ms) plus an imperative
  // `subscribeLiveQuoteSnapshots` ref sync. Parent state commits ONLY when
  // ChartScreenInner actually renders quote-driven UI (trade sheet open, stepper
  // open, Ask line enabled, direct protection draft, live/stale availability flip,
  // or precision/metadata settlement), dropping steady-state parent renders to ~0 Hz.
  const normalizedChartSymbolForQuote = normalizeSymbol(chartSymbol);
  const [chartLiveQuoteState, setChartLiveQuoteState] = useState<
    ReturnType<typeof useLiveSymbolQuote>
  >(() => (chartRuntimeActive ? getLatestLiveSymbolQuote(chartSymbol) : undefined));
  const chartLiveQuote =
    chartRuntimeActive &&
    chartLiveQuoteState &&
    normalizeSymbol(chartLiveQuoteState.symbol ?? '') === normalizedChartSymbolForQuote
      ? chartLiveQuoteState
      : undefined;
  const chartLiveQuoteRef = useRef<ReturnType<typeof useLiveSymbolQuote>>(chartLiveQuote);
  const lastCommittedChartLiveQuoteRef = useRef<ReturnType<typeof useLiveSymbolQuote>>(chartLiveQuote);
  lastCommittedChartLiveQuoteRef.current = chartLiveQuote;
  if (
    chartLiveQuote &&
    (!chartLiveQuoteRef.current ||
      normalizeSymbol(chartLiveQuoteRef.current.symbol ?? '') !== normalizedChartSymbolForQuote)
  ) {
    chartLiveQuoteRef.current = chartLiveQuote;
  }

  // Imperatively keep `chartLiveQuoteRef.current` fresh at zero React-render cost
  // so callbacks, drag handlers, position controls, and CHART_READY always see the
  // newest quote even when the trade sheet is closed and parent commits are gated.
  useEffect(() => {
    if (!chartRuntimeActive || !normalizedChartSymbolForQuote) {
      return undefined;
    }
    const syncRefFromSnapshot = () => {
      const snap = getCurrentLiveQuoteSnapshot(chartSymbol);
      if (!snap || snap.stale === true || !hasLiveQuoteFeedData(snap)) {
        return;
      }
      const current = chartLiveQuoteRef.current;
      const snapTs = snap.lastReceivedAt ?? snap.lastTickAt ?? 0;
      const currentTs = current?.lastReceivedAt ?? current?.lastTickAt ?? 0;
      if (
        !current ||
        normalizeSymbol(current.symbol ?? '') !== normalizedChartSymbolForQuote ||
        snapTs >= currentTs
      ) {
        chartLiveQuoteRef.current = snap;
      }
    };
    syncRefFromSnapshot();
    return subscribeLiveQuoteSnapshots([chartSymbol], syncRefFromSnapshot);
  }, [chartRuntimeActive, chartSymbol, normalizedChartSymbolForQuote]);

  const chartLiveQuoteParentGateRef = useRef({
    chartRuntimeActive: false,
    chartSymbol: '',
    chartTradeDisplayQuoteScopeKey: '',
    showChartTradeSheet: false,
    chartStepperEditorOpen: false,
    showAskPriceLine: false,
    chartDirectProtectionActive: false,
    chartVisualType: 'candles' as string,
    hasAreaDailyChangePct: false,
    displayDecimalsSettled: false,
    replayDataFrozen: false,
  });

  const handleHeadlessChartLiveQuoteUpdate = useCallback(
    (nextQuote: ReturnType<typeof useLiveSymbolQuote>) => {
      const gate = chartLiveQuoteParentGateRef.current;
      chartLiveQuoteRef.current = nextQuote;

      // Feed exact-quote retention and direct canonical live paint without waiting
      // for a parent ChartScreenInner React re-render.
      if (nextQuote && !gate.replayDataFrozen) {
        const nextExact = captureExactChartQuote(
          gate.chartTradeDisplayQuoteScopeKey,
          nextQuote as ExactChartQuoteInput | undefined,
        );
        if (nextExact) {
          const currentRetained = retainedChartTradeDisplayQuoteRef.current;
          const selected = selectNewestExactChartQuote(currentRetained, nextExact);
          if (selected !== currentRetained) {
            retainedChartTradeDisplayQuoteRef.current = selected;
            paintCanonicalLiveTickRef.current(true);
          }
        }
      }

      const prev = lastCommittedChartLiveQuoteRef.current;
      if (!gate.chartRuntimeActive) {
        if (prev !== undefined) {
          setChartLiveQuoteState(undefined);
        }
        return;
      }

      const prevLive = hasLiveQuoteFeedData(prev);
      const nextLive = hasLiveQuoteFeedData(nextQuote);
      const prevDigitsSource = (prev as { digitsSource?: string } | undefined)?.digitsSource;
      const nextDigitsSource = (nextQuote as { digitsSource?: string } | undefined)?.digitsSource;
      const metadataChanged =
        prev?.digits !== nextQuote?.digits ||
        prevDigitsSource !== nextDigitsSource ||
        prev?.point !== nextQuote?.point ||
        prev?.tickSize !== nextQuote?.tickSize ||
        prev?.tickValue !== nextQuote?.tickValue ||
        prev?.profitCurrency !== nextQuote?.profitCurrency ||
        prev?.baseCurrency !== nextQuote?.baseCurrency ||
        prev?.contractSize !== nextQuote?.contractSize;

      const needsParentCommit =
        gate.showChartTradeSheet ||
        gate.chartStepperEditorOpen ||
        gate.showAskPriceLine ||
        gate.chartDirectProtectionActive ||
        prevLive !== nextLive ||
        (prev?.symbol ?? '') !== (nextQuote?.symbol ?? '') ||
        !gate.displayDecimalsSettled ||
        metadataChanged ||
        (gate.chartVisualType === 'area' &&
          !gate.hasAreaDailyChangePct &&
          prev?.changePct !== nextQuote?.changePct);

      if (needsParentCommit && prev !== nextQuote) {
        setChartLiveQuoteState(nextQuote);
      }
    },
    [],
  );

  // Only for the Area chart type: also follow the Quotes screen data for this symbol, which holds
  // the daily change used to color the area green or red.
  // Area's Auto / 1 Day tone must use the same daily percentage snapshot as
  // Quotes. Keep the existing low-latency chart quote above for execution and
  // live-price painting; this shared subscription adds only the Quotes-owned
  // daily reference fields that a price-only tick is allowed to omit.
  const areaQuoteDirectionActive = chartRuntimeActive && chartVisualType === 'area';
  const chartAreaDirectionSymbols = useMemo(() => [chartSymbol], [chartSymbol]);
  useWatchlistLiveQuotes(
    chartAreaDirectionSymbols,
    areaQuoteDirectionActive,
    { restFallbackActive: areaQuoteDirectionActive },
  );

  const chartDailyDirectionQuote = useLiveQuoteSnapshot(
    chartSymbol,
    areaQuoteDirectionActive,
    CHART_SCREEN_QUOTE_COMMIT_INTERVAL_MS,
  );

  // The newest bid/ask as an exact snapshot tagged with this account and symbol.
  const observedExactChartQuote = useMemo(
    () => captureExactChartQuote(
      chartTradeDisplayQuoteScopeKey,
      chartLiveQuote as ExactChartQuoteInput | undefined,
    ),
    [chartLiveQuote, chartTradeDisplayQuoteScopeKey],
  );

  // Extra quote fields: time fields, where the digits came from, and "is there live feed data".
  const chartLiveQuoteTickFields = chartLiveQuote as ChartLiveQuoteTickFields | undefined;
  const chartLiveQuoteDigitsSource = (chartLiveQuote as { digitsSource?: string } | undefined)?.digitsSource;
  const hasLiveChartQuote = hasLiveQuoteFeedData(chartLiveQuote);

  // The time of the newest price. Use the first real time found in the possible fields.
  const chartTradeTickTimestamp = useMemo(() => {
    const candidates = [
      chartLiveQuote?.lastReceivedAt,
      chartLiveQuoteTickFields?.time,
      chartLiveQuoteTickFields?.timestamp,
      chartLiveQuoteTickFields?.t,
      chartLiveQuote?.lastTickAt,
    ];

    for (const candidate of candidates) {
      if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
        return candidate;
      }
    }

    return null;
  }, [
    chartLiveQuote?.lastReceivedAt,
    chartLiveQuote?.lastTickAt,
    chartLiveQuoteTickFields?.t,
    chartLiveQuoteTickFields?.time,
    chartLiveQuoteTickFields?.timestamp,
  ]);

  // Closed positions (trade history) for this account, loaded only while the chart is visible.
  const { data: closedPositionsData } = usePositionHistoryQuery(accountLogin, {
    enabled: chartRuntimeActive,
    subscribed: chartRuntimeActive,
  });

  // Reloads only when stale (a close, a failed load, or real age). A forced
  // refetch after every chart order and focus would repeat the history walk
  // and bury the order's own journal row under "Position history loaded".
  const refetchClosedPositions = useRefetchStalePositionHistory();
  const rawClosedPositions = closedPositionsData ?? EMPTY_CHART_QUERY_ROWS;

  // Deals are single executed buys and sells.
  // Deal rows are the atomic executions. They let the chart place each arrow
  // at the broker-confirmed entry/exit time and price, including partial closes.
  const { data: chartDealsData, refetch: refetchChartDeals } = useChartDealsQuery(accountLogin, {
    enabled: chartRuntimeActive,
    subscribed: chartRuntimeActive,
  });

  const rawChartDeals = chartDealsData ?? EMPTY_CHART_QUERY_ROWS;
  const chartDeals = useMemo(() => {
    if (recentlyClosedDeals.length === 0) return rawChartDeals;
    if (rawChartDeals.length === 0) return recentlyClosedDeals;
    return [...rawChartDeals, ...recentlyClosedDeals];
  }, [rawChartDeals, recentlyClosedDeals]);

  // Closed positions rebuilt from deals, then merged with the server history and with positions
  // closed a moment ago. Together they draw the past trade arrows on the chart.
  const derivedChartClosedPositions = useMemo(
    () => deriveClosedPositionsFromDeals(chartDeals),
    [chartDeals],
  );

  const closedPositions = useMemo(
    () => mergeClosedPositionSources(
      mergeClosedPositionSources(rawClosedPositions, derivedChartClosedPositions),
      recentlyClosedPositions,
    ),
    [derivedChartClosedPositions, rawClosedPositions, recentlyClosedPositions],
  );

  // Pending orders, turned into the shape the chart uses for their lines.
  const { data: activePendingOrders, refetch: refetchOrders } = usePendingOrdersQuery(chartRuntimeActive);
  const orders = useMemo(() => pendingOrdersToChartOrders(activePendingOrders), [activePendingOrders]);

  // Price alerts, and the account summary.
  const { data: alertsData, refetch: refetchAlerts } = useAlertsQuery({
    enabled: chartRuntimeActive,
  });

  const alerts = alertsData ?? EMPTY_CHART_QUERY_ROWS;
  const { data: accountSummary, refetch: refetchAccountSummary } = useAccountSummary(
    accountLogin ? String(accountLogin) : undefined,
    { enabled: chartRuntimeActive },
  );

  // The account balance shown in the trade sheet. While hidden, keep the last value so balance
  // changes on other screens do not redraw the chart.
  // Equity/margin change with every position tick but are not consumed by the
  // current overlay builder. Balance is the only live account value rendered in
  // the trade sheet and normally changes only after an execution.
  const retainedChartBalanceRef = useRef(useLiveAccountState.getState().balance);
  const selectChartLiveAccountBalance = useCallback(
    (state: ReturnType<typeof useLiveAccountState.getState>) => (
      chartRuntimeActive && !isMarketOrderBurstActive()
        ? state.balance
        : retainedChartBalanceRef.current
    ),
    [chartRuntimeActive, marketOrderBurstDrainEpoch],
  );
  const liveAccountBalance = useLiveAccountState(selectChartLiveAccountBalance);

  if (chartRuntimeActive && !isMarketOrderBurstActive()) {
    retainedChartBalanceRef.current = liveAccountBalance;
  }

  // Keep the lot size valid for this symbol and keep both lot text fields in sync with it.
  const hasLoadedInstrumentVolumeBounds =
    (typeof tradeVolumeBounds.minVolume === 'number' && Number.isFinite(tradeVolumeBounds.minVolume) && tradeVolumeBounds.minVolume > 0) ||
    (typeof tradeVolumeBounds.maxVolume === 'number' && Number.isFinite(tradeVolumeBounds.maxVolume) && tradeVolumeBounds.maxVolume > 0) ||
    (typeof tradeVolumeBounds.stepVolume === 'number' && Number.isFinite(tradeVolumeBounds.stepVolume) && tradeVolumeBounds.stepVolume > 0);

  useEffect(() => {
    const normalized = normalizeTradeVolume(tradeVolume, tradeVolumeBounds);

    // Only rewrite the saved lot against bounds once real symbol specs have loaded so
    // saved sub-0.01 (e.g. 0.001 crypto) or >100 lots aren't snapped to fallback defaults
    // before `chartInstrumentMeta` arrives.
    if (hasLoadedInstrumentVolumeBounds && Math.abs(normalized - tradeVolume) > 0.000001) {
      setTradeVolume(normalized);
      return;
    }

    // Update the footer text, but never while the user is typing (including the GPU-translate
    // open/close glide window before `footerLotEditorFocused` flips) or while a wrong value is shown.
    const footerLotEditOrCommitPending =
      footerLotEditorFocused ||
      footerLotEditorActiveRef.current ||
      pendingAndroidOpenCommitRef.current ||
      pendingAndroidCloseDraftRef.current !== null;
    if (!footerLotEditOrCommitPending && !footerLotInvalid) {
      setFooterLotDraft(formatTradeVolume(normalized, tradeVolumeBounds));
    }

    // Update the trade sheet text unless the user is typing there.
    if (!chartTradeVolumeInputFocused && !chartTradeVolumeInputFocusedRef.current) {
      setChartTradeVolumeDraftValue(formatTradeVolume(normalized, tradeVolumeBounds));
    }
  }, [
    chartTradeVolumeInputFocused,
    footerLotEditorFocused,
    footerLotInvalid,
    hasLoadedInstrumentVolumeBounds,
    setChartTradeVolumeDraftValue,
    setFooterLotDraft,
    setTradeVolume,
    tradeVolume,
    tradeVolumeBounds,
  ]);

  // Sets a new lot size: fix it to the symbol's limits, save it, show it in both lot fields, and
  // clear any "invalid lot" warning or stale deferred keyboard-close draft that could overwrite it.
  const updateTradeVolume = useCallback(
    (nextVolume: number | string) => {
      if (pendingAndroidCloseCommitTimerRef.current !== null) {
        clearTimeout(pendingAndroidCloseCommitTimerRef.current);
        pendingAndroidCloseCommitTimerRef.current = null;
      }
      pendingAndroidCloseDraftRef.current = null;
      const normalized = normalizeTradeVolume(nextVolume, tradeVolumeBounds);
      setTradeVolume(normalized);
      setFooterLotDraft(formatTradeVolume(normalized, tradeVolumeBounds));
      setChartTradeVolumeDraftValue(formatTradeVolume(normalized, tradeVolumeBounds));
      setFooterLotInvalid(false);
    },
    [setChartTradeVolumeDraftValue, setFooterLotDraft, setTradeVolume, tradeVolumeBounds],
  );

  // Picks the lot text to save: the passed text, else the newest typed text, else the shown text.
  const resolveFooterLotCommitDraft = useCallback((draftOverride?: string) => resolveFooterLotCommitDraftValue({
    draftOverride,
    draftRef: footerLotDraftRef.current,
    currentDraft: lotInput,
  }), [lotInput]);

  // Saves the lot the user typed in the footer field.
  const commitLotDraft = useCallback((draftOverride?: string) => {
    const nextDraft = resolveFooterLotCommitDraft(draftOverride);

    // The field is empty: show the saved lot again and clear the warning.
    if (!nextDraft.trim()) {
      // Use the freshest committed lot from the store, not the closure's
      // captured `tradeVolume` — otherwise rapid commits can revert the
      // input to a value that's already been replaced by another commit.
      const latestVolume = useUserPreferences.getState().tradeVolume;
      setFooterLotDraft(formatTradeVolume(latestVolume, tradeVolumeBounds));
      setFooterLotInvalid(false);

      return;
    }

    // The typed lot is not allowed (wrong step or out of range): keep the text, mark it red, and
    // block trading until the user fixes it. This copies MT5 behavior.
    if (!isValidTradeVolume(nextDraft, tradeVolumeBounds)) {
      // MT5 parity: don't silently snap a non-step / out-of-range lot. Keep the
      // typed value visible and flagged; trading stays blocked until it's valid.
      setFooterLotDraft(nextDraft);
      setFooterLotInvalidDisplay(nextDraft);
      setFooterLotInvalid(true);

      return;
    }

    // The typed lot is valid: save it.
    updateTradeVolume(nextDraft);
  }, [resolveFooterLotCommitDraft, setFooterLotDraft, tradeVolumeBounds, updateTradeVolume]);

  const commitLotDraftRef = useRef(commitLotDraft);
  commitLotDraftRef.current = commitLotDraft;

  const clearPendingAndroidFooterLotGlideTimers = useCallback(() => {
    if (pendingAndroidHideCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidHideCommitTimerRef.current);
      pendingAndroidHideCommitTimerRef.current = null;
    }
    if (pendingAndroidOpenCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidOpenCommitTimerRef.current);
      pendingAndroidOpenCommitTimerRef.current = null;
    }
    if (pendingAndroidCloseCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidCloseCommitTimerRef.current);
      pendingAndroidCloseCommitTimerRef.current = null;
    }
  }, []);

  // Opens (or closes, when tapped again) the lot picker list. Saves the typed text first and hides
  // the keyboard.
  const handleOpenFooterLotPicker = useCallback((mode: FooterLotPickerMode = 'absolute') => {
    clearPendingAndroidFooterLotGlideTimers();
    pendingAndroidOpenCommitRef.current = false;
    const pendingDraft = pendingAndroidCloseDraftRef.current;
    pendingAndroidCloseDraftRef.current = null;
    const hadActiveFooterLotEdit =
      pendingDraft !== null || footerLotEditorActiveRef.current || footerLotEditorFocused;
    resumeAndroidKeyboardGlideLiveWork();
    if (hadActiveFooterLotEdit) {
      commitLotDraft(pendingDraft ?? undefined);
    }
    footerLotEditorActiveRef.current = false;
    footerLotKeyboardSeenOpenRef.current = false;
    if (androidFooterLotKeyboardSync) {
      androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
      if (Platform.OS === 'ios' && androidFooterLotKeyboardSync.keyboardHeight.value <= 0) {
        androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
      }
    }
    footerLotEditorInputRef.current?.blur();
    setFooterLotEditorFocused(false);
    setFooterLotEditorOpening(false);
    Keyboard.dismiss();
    setFooterLotPickerMode((current) => (current === mode ? null : mode));
  }, [androidFooterLotKeyboardSync, clearPendingAndroidFooterLotGlideTimers, commitLotDraft, footerLotEditorFocused]);

  // Closes the lot picker.
  const handleCloseFooterLotPicker = useCallback(() => {
    setFooterLotPickerMode(null);
  }, []);

  // The user picked a lot from the list: save it. The plain list closes after a pick.
  const handleSelectFooterLot = useCallback(
    (nextVolume: number) => {
      updateTradeVolume(nextVolume);
      setFooterLotPickerMode((current) => (current === 'absolute' ? null : current));
    },
    [updateTradeVolume],
  );

  // The user types in the lot field: keep only characters that can form a number.
  const handleFooterLotDraftChange = useCallback((text: string) => {
    const sanitized = sanitizeTradeVolumeDraft(text);
    // On Android GPU-translate mode, ChartTradeLotSlotContent holds the live
    // typed draft locally (<0.5 ms per keystroke) while footerLotDraftRef keeps
    // the authoritative value for commit — preventing 42 ms ChartScreen commits
    // on every keystroke from spilling into an immediate Done/Enter/Chart close.
    if (
      (Platform.OS === 'android' || Platform.OS === 'ios') &&
      (pendingAndroidOpenCommitRef.current ||
        (canUseAndroidFooterLotTranslateRef.current && isAndroidAnimatedKeyboardInsetActive()))
    ) {
      footerLotDraftRef.current = sanitized;
      return;
    }
    setFooterLotDraft(sanitized);
  }, [setFooterLotDraft]);

  // Until this time, a "lost focus" event on the lot field is ignored (see the iOS note above).
  // Suppress the synthetic blur that fires when iOS swaps the lot TextInput
  // from the inline footer into the floating dock (unmount → remount). Without
  // this, blur immediately ends the session so the user can't type and the
  // Sell/Lot/Buy dock never stays above the keyboard.
  const suppressFooterLotBlurUntilRef = useRef(0);

  // Commits the deferred Android open state once Gboard settles at KeyboardState.OPEN.
  const flushPendingAndroidOpenCommit = useCallback(() => {
    if (pendingAndroidOpenCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidOpenCommitTimerRef.current);
      pendingAndroidOpenCommitTimerRef.current = null;
    }
    if (!pendingAndroidOpenCommitRef.current) {
      return;
    }
    pendingAndroidOpenCommitRef.current = false;
    if (!footerLotEditorActiveRef.current) {
      return;
    }
    setFooterLotPickerMode(null);
    setFooterLotDraft(footerLotDraftRef.current);
    setFooterLotEditorOpening(false);
    setFooterLotEditorFocused(true);
  }, [setFooterLotDraft]);

  const flushPendingAndroidOpenCommitRef = useRef(flushPendingAndroidOpenCommit);
  flushPendingAndroidOpenCommitRef.current = flushPendingAndroidOpenCommit;

  // The lot field got focus: the editing session starts.
  const handleFocusFooterLotEditor = useCallback(() => {
    // Ignore duplicate focus callbacks once the editing session is already active
    // (including the native onFocus emitted ~2ms after synchronous .focus() on Android).
    if (footerLotEditorActiveRef.current) {
      return;
    }

    const pendingCloseDraft = pendingAndroidCloseDraftRef.current;
    clearPendingAndroidFooterLotGlideTimers();
    pendingAndroidCloseDraftRef.current = null;

    // Engage the chart freeze synchronously (before the keyboard resize lands).
    footerLotEditorActiveRef.current = true;
    footerLotKeyboardSeenOpenRef.current = false;

    const latestCommittedVolume = useUserPreferences.getState().tradeVolume;
    const initialDraft =
      pendingCloseDraft !== null
        ? pendingCloseDraft
        : footerLotInvalid
          ? footerLotInvalidDisplay
          : formatTradeVolume(latestCommittedVolume, tradeVolumeBounds);

    // Android bottom single-chart GPU-translate path:
    // Pause live quote commits, flip UI-thread translate mode + focus synchronously
    // on frame 0, and defer ChartScreen's heavy React commit until Gboard finishes
    // rising (~210 ms). ChartTradeLotSlotContent already shows the focused editor
    // locally in <0.5 ms, so Reanimated never skips a single frame mid-glide.
    if (
      (Platform.OS === 'android' || Platform.OS === 'ios') &&
      androidFooterLotKeyboardSync &&
      canUseAndroidFooterLotTranslateRef.current &&
      isAndroidAnimatedKeyboardInsetActive()
    ) {
      pauseAndroidKeyboardGlideLiveWork(700);
      footerLotDraftRef.current = initialDraft;
      pendingAndroidOpenCommitRef.current = true;
      androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 1;
      androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 1;
      footerLotEditorInputRef.current?.focus();
      pendingAndroidOpenCommitTimerRef.current = setTimeout(() => {
        pendingAndroidOpenCommitTimerRef.current = null;
        flushPendingAndroidOpenCommitRef.current();
      }, 650);
      return;
    }

    // On iOS, ignore "lost focus" for 0.9 s while the field moves into the floating dock.
    if (Platform.OS === 'ios') {
      suppressFooterLotBlurUntilRef.current = Date.now() + 900;
    }

    // Close the picker and put the saved lot (or the wrong text still on show) into the field.
    setFooterLotPickerMode(null);
    setFooterLotDraft(initialDraft);

    // On Android, mark the editor as "opening" until the keyboard has settled.
    setFooterLotEditorOpening(Platform.OS === 'android');
    setFooterLotEditorFocused(true);

    // Both Android and iOS keep the persistent TextInput mounted (including top-panel,
    // split-chart, and trade-sheet layouts), so explicitly call `.focus()` on both platforms.
    if (Platform.OS === 'android' || Platform.OS === 'ios') {
      footerLotEditorInputRef.current?.focus();
    }
  }, [
    androidFooterLotKeyboardSync,
    clearPendingAndroidFooterLotGlideTimers,
    footerLotInvalid,
    footerLotInvalidDisplay,
    setFooterLotDraft,
    tradeVolume,
    tradeVolumeBounds,
  ]);

  // Ends the lot editing session: save the text and reset all editing flags.
  const finishFooterLotEditor = useCallback((draftOverride?: string) => {
    clearPendingAndroidFooterLotGlideTimers();
    pendingAndroidOpenCommitRef.current = false;
    const pendingDraft = pendingAndroidCloseDraftRef.current;
    pendingAndroidCloseDraftRef.current = null;

    // Always prefer explicit override, then pending deferred draft, then latest ref.
    commitLotDraft(draftOverride ?? pendingDraft ?? footerLotDraftRef.current);
    footerLotEditorActiveRef.current = false;
    footerLotKeyboardSeenOpenRef.current = false;
    suppressFooterLotBlurUntilRef.current = 0;
    if (androidFooterLotKeyboardSync) {
      androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
      if (Platform.OS === 'ios' && androidFooterLotKeyboardSync.keyboardHeight.value <= 0) {
        androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
      }
    }
    footerLotEditorInputRef.current?.blur();
    setFooterLotEditorOpening(false);
    setFooterLotEditorFocused(false);
  }, [androidFooterLotKeyboardSync, clearPendingAndroidFooterLotGlideTimers, commitLotDraft]);

  const finishFooterLotEditorRef = useRef(finishFooterLotEditor);
  finishFooterLotEditorRef.current = finishFooterLotEditor;

  // Starts a zero-React-commit Android close glide on Done / Enter / Chart tap:
  // pauses live quote ticks and blurs the native TextInput immediately so Gboard
  // slides down at full 60/120 fps with zero Fabric ShadowTree commits mid-glide,
  // then commits volume + unfocused state the instant KeyboardState.CLOSED lands.
  const dismissAndroidFooterLotSmoothly = useCallback((draftOverride?: string) => {
    const canDeferCommit =
      (Platform.OS === 'android' || Platform.OS === 'ios') &&
      androidFooterLotKeyboardSync != null &&
      isAndroidAnimatedKeyboardInsetActive() &&
      androidFooterLotTranslateModeShared.value === 1;

    if (!canDeferCommit) {
      finishFooterLotEditor(draftOverride);
      Keyboard.dismiss();
      return;
    }

    clearPendingAndroidFooterLotGlideTimers();
    pendingAndroidOpenCommitRef.current = false;
    pauseAndroidKeyboardGlideLiveWork(700);

    pendingAndroidCloseDraftRef.current = draftOverride ?? footerLotDraftRef.current;
    footerLotEditorActiveRef.current = false;
    footerLotKeyboardSeenOpenRef.current = false;
    suppressFooterLotBlurUntilRef.current = 0;
    androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
    footerLotEditorInputRef.current?.blur();

    pendingAndroidCloseCommitTimerRef.current = setTimeout(() => {
      pendingAndroidCloseCommitTimerRef.current = null;
      const draft = pendingAndroidCloseDraftRef.current;
      pendingAndroidCloseDraftRef.current = null;
      if (Platform.OS === 'ios') {
        androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
      }
      resumeAndroidKeyboardGlideLiveWork();
      setKeyboardVisibleHeight(0);
      setKeyboardDockOffset(0);
      finishFooterLotEditorRef.current(draft ?? undefined);
    }, 650);
  }, [
    androidFooterLotKeyboardSync,
    androidFooterLotTranslateModeShared,
    clearPendingAndroidFooterLotGlideTimers,
    finishFooterLotEditor,
  ]);

  const footerLotBlurFocusFrameRef = useRef<number | null>(null);
  const footerLotBlurCommitFrameRef = useRef<number | null>(null);

  // The lot field lost focus.
  const handleBlurFooterLotEditor = useCallback(() => {
    // The field is moving to the dock (iOS): give focus back to the new field instead of ending.
    if (
      footerLotEditorActiveRef.current
      && Date.now() < suppressFooterLotBlurUntilRef.current
    ) {
      if (footerLotBlurFocusFrameRef.current !== null) {
        cancelAnimationFrame(footerLotBlurFocusFrameRef.current);
      }
      // Re-focus the surviving floating TextInput after the inline unmount blur.
      footerLotBlurFocusFrameRef.current = requestAnimationFrame(() => {
        footerLotBlurFocusFrameRef.current = null;
        footerLotEditorInputRef.current?.focus();
      });

      return;
    }

    // Wait one frame. If a new field took focus, or the ignore time is still running, keep
    // editing; otherwise end the session and save.
    // Defer one frame so a handoff remount can reclaim focus before we commit.
    if (footerLotBlurCommitFrameRef.current !== null) {
      cancelAnimationFrame(footerLotBlurCommitFrameRef.current);
    }
    footerLotBlurCommitFrameRef.current = requestAnimationFrame(() => {
      footerLotBlurCommitFrameRef.current = null;
      const input = footerLotEditorInputRef.current as (TextInput & { isFocused?: () => boolean }) | null;
      if (footerLotEditorActiveRef.current && input && typeof input.isFocused === 'function' && input.isFocused()) {
        return;
      }

      if (footerLotEditorActiveRef.current && Date.now() < suppressFooterLotBlurUntilRef.current) {
        input?.focus();
        return;
      }

      if (footerLotEditorActiveRef.current) {
        dismissAndroidFooterLotSmoothly();
      }
    });
  }, [dismissAndroidFooterLotSmoothly]);

  // Editing ended by the system: save the final text.
  const handleEndFooterLotEditor = useCallback((event: TextInputCommitEvent) => {
    if (!footerLotEditorActiveRef.current) {
      return;
    }

    dismissAndroidFooterLotSmoothly(event.nativeEvent.text);
  }, [dismissAndroidFooterLotSmoothly]);

  // The user pressed Done on the keyboard: save and hide the keyboard.
  const handleSubmitFooterLotEditor = useCallback((event?: TextInputCommitEvent) => {
    dismissAndroidFooterLotSmoothly(event?.nativeEvent.text);
  }, [dismissAndroidFooterLotSmoothly]);

  // The small up/down arrows: one lot step up or down.
  const handleStepFooterLotEditor = useCallback((direction: -1 | 1) => {
    if (pendingAndroidCloseDraftRef.current !== null) {
      const draft = pendingAndroidCloseDraftRef.current;
      pendingAndroidCloseDraftRef.current = null;
      clearPendingAndroidFooterLotGlideTimers();
      commitLotDraft(draft);
    }
    // Read the latest committed lot from the store rather than the closure's
    // captured `tradeVolume`. Without this, two rapid chevron presses both
    // compute the next value off the same stale lot — the second press
    // becomes a silent no-op and the user perceives "decrease doesn't work".
    const latestVolume = useUserPreferences.getState().tradeVolume;
    const nextVolume = incrementTradeVolume(latestVolume, direction, tradeVolumeBounds);
    updateTradeVolume(nextVolume);
  }, [clearPendingAndroidFooterLotGlideTimers, commitLotDraft, tradeVolumeBounds, updateTradeVolume]);

  const handleDecreaseFooterLot = useCallback(
    () => handleStepFooterLotEditor(-1),
    [handleStepFooterLotEditor],
  );

  const handleIncreaseFooterLot = useCallback(
    () => handleStepFooterLotEditor(1),
    [handleStepFooterLotEditor],
  );

  // The lot text shown when not editing. While editing, show the typed text instead.
  const committedLotDisplay = useMemo(
    () => formatTradeVolume(tradeVolume, tradeVolumeBounds),
    [tradeVolume, tradeVolumeBounds],
  );

  const passiveLotDisplay = footerLotEditorFocused
    ? lotInput || committedLotDisplay
    : committedLotDisplay;

  // The controller for the stack of small trade receipt cards. It is created once and lives
  // outside React, so many fast receipt updates do not redraw this heavy screen.
  const chartTradeReceiptStackControllerRef = useRef<ReturnType<
    typeof createChartTradeReceiptStackController
  > | null>(null);

  if (chartTradeReceiptStackControllerRef.current === null) {
    chartTradeReceiptStackControllerRef.current = createChartTradeReceiptStackController();
  }

  const chartTradeReceiptStackController = chartTradeReceiptStackControllerRef.current;

  // When the chart screen is removed, stop pending refreshes and clear the receipts.
  useEffect(() => () => {
    // The external controller keeps 50-100+ receipt updates out of this heavy
    // chart component's render cycle. Clear its timers when the chart unmounts.
    chartTradeResultRefreshScheduler.cancel(chartTradeReceiptStackController);
    chartTradeReceiptStackController.clear();
  }, [chartTradeReceiptStackController]);

  // The trade result popup state (success, error, details).
  const [tradeFeedback, setTradeFeedbackState] = useState<TradeFeedbackState>(TRADE_MODAL_INITIAL);

  // Show a trade result only while trading on this screen is in focus. Trades still finish in the
  // background when the user has moved to another tab; only the popup is skipped.
  const setTradeFeedback = useCallback((feedback: TradeFeedbackState) => {
    // Requests still reconcile after a tab change; only their Chart-owned
    // popup is suppressed. Use immediate focus, before the heavy chart renders.
    if (isTradeExecutionFocused()) setTradeFeedbackState(feedback);
  }, [isTradeExecutionFocused]);

  // Close the popup, and close it automatically when the user leaves the chart.
  const handleTradeFeedbackClose = useCallback(() => setTradeFeedbackState(TRADE_MODAL_INITIAL), []);
  useEffect(() => {
    if (!isScreenFocused) handleTradeFeedbackClose();
  }, [handleTradeFeedbackClose, isScreenFocused]);

  // Handles the result of a trade sent from the chart.
  const handleChartTradeResult = useCallback((
    feedback: TradeFeedbackState,
    suppressConfirmedReceipt = false,
  ) => {
    // Errors only open the popup when not already represented by an inline receipt row.
    if (feedback.type !== 'success') {
      if (!suppressConfirmedReceipt) {
        setTradeFeedback(feedback);
      }
      return;
    }

    // Success shows the popup unless a receipt card already shows this trade.
    if (!suppressConfirmedReceipt) {
      setTradeFeedback(feedback);
    }

    // Refresh history, deals and pending orders after a successful trade. Several trades close
    // together share one refresh per account.
    if (chartRuntimeActive) {
      // Market-order reconciliation is already owner-bound from before POST.
      // Coalesce only the dependent history/summary refreshes. Trade POSTs and
      // their independent receipt results remain fully concurrent.
      chartTradeResultRefreshScheduler.schedule(
        chartTradeReceiptStackController,
        activeChartSessionCacheNamespace ?? String(accountLogin ?? ''),
        () => Promise.allSettled([
          refetchClosedPositions(),
          refetchChartDeals(),
          refetchOrders(),
        ]),
      );
    }
  }, [
    accountLogin,
    activeChartSessionCacheNamespace,
    chartTradeReceiptStackController,
    chartRuntimeActive,
    refetchClosedPositions,
    refetchChartDeals,
    refetchOrders,
    setTradeFeedback,
  ]);

  // The compact receipt for a fill confirmed by the broker, which closes by itself after a moment.
  // Only a broker-confirmed fill belongs in the compact chart receipt. Errors
  // and incomplete success responses continue through the detailed root modal.
  const chartTradeReceipt = resolveConfirmedTradeReceipt(tradeFeedback);
  useConfirmedTradeReceiptAutoDismiss(tradeFeedback, handleTradeFeedbackClose);

  // State of the trade sheet (the panel for placing an order from the chart): open or not, order
  // type, entry price, stop-limit price, and SL / TP on/off and prices.
  const [showSignalDetails, setShowSignalDetails] = useState(false);
  const [showChartTradeSheet, setShowChartTradeSheet] = useState(false);
  const [chartTradeOrderType, setChartTradeOrderType] = useState<ChartOrderType>('Market Execution');
  const [chartTradePrice, setChartTradePrice] = useState(0);
  const [chartTradeStopLimitPrice, setChartTradeStopLimitPrice] = useState(0);
  const [chartTradeSlEnabled, setChartTradeSlEnabled] = useState(false);
  const [chartTradeSlPrice, setChartTradeSlPrice] = useState(0);
  const [chartTradeTpEnabled, setChartTradeTpEnabled] = useState(false);
  const [chartTradeTpPrice, setChartTradeTpPrice] = useState(0);

  // "Direct protection": the SL/TP toolbar button lets the user place SL and TP lines on the chart
  // for a new market order. These refs track that draft: which pane owns it, its id, the ticket it
  // waits for, and the position "signatures" before sending (to see when the position changed).
  const [chartDirectProtectionActive, setChartDirectProtectionActive] = useState(false);
  const chartDirectProtectionOwnerPaneIdRef = useRef<string | null>(null);
  const chartProtectionDraftIdRef = useRef<string | null>(null);
  const chartProtectionAwaitingTicketRef = useRef<string | null>(null);
  const chartProtectionBaselineSignaturesRef = useRef<Record<string, string>>({});

  // More trade sheet state: order comment, expiration (for pending orders), the price stepper
  // popup and the "sending pending order" flag with a lock against double taps.
  const [chartTradeComment, setChartTradeComment] = useState('');
  const [chartTradeCommentFocused, setChartTradeCommentFocused] = useState(false);
  const [chartTradeExpiration, setChartTradeExpiration] = useState<'GTC' | 'Today' | 'Date and Time' | 'Date'>('GTC');
  const [chartPendingTimeInForce, setChartPendingTimeInForce] = useState<PendingTimeInForce>('GTC');
  const [chartPendingExpiry, setChartPendingExpiry] = useState<number | null>(null);
  const [chartExpirationMenuOpen, setChartExpirationMenuOpen] = useState(false);
  const [chartStepperEditor, setChartStepperEditor] = useState<{ kind: 'price' | 'stopLimitPrice' | 'tp' | 'sl' | 'volume' } | null>(null);
  const [chartPendingOrderSubmitting, setChartPendingOrderSubmitting] = useState(false);
  const chartPendingSubmitLockRef = useRef(false);

  // Receipt ids for pending orders count down from -1.
  // Market receipts use positive IDs; pending placement owns a separate range.
  const nextPendingReceiptIdRef = useRef(-1);

  // A counter whose only job is to force a redraw, so the price-age check is done again.
  const [, refreshChartPendingQuoteGuard] = useState(0);

  // How SL/TP are entered (price, pips or money), SL/TP locks, and the sheet position (hidden,
  // collapsed or expanded).
  const [chartTradeStopUnit, setChartTradeStopUnit] = useState<'Price' | 'Pips' | 'Currency'>('Price');
  const [chartTradeSlLocked, setChartTradeSlLocked] = useState(false);
  const [chartTradeTpLocked, setChartTradeTpLocked] = useState(false);
  const [chartTradeSheetMode, setChartTradeSheetMode] = useState<'hidden' | 'collapsed' | 'expanded'>('hidden');

  // Sizes measured on screen: keyboard height, how far to move the dock above the keyboard, and
  // the size and position of the area that holds the trade sheet, the footer and the toolbar.
  const [keyboardVisibleHeight, setKeyboardVisibleHeight] = useState(0);
  const [keyboardDockOffset, setKeyboardDockOffset] = useState(0);
  const [chartTradeSheetHostHeight, setChartTradeSheetHostHeight] = useState(0);
  const [chartTradeSheetHostLeftOffset, setChartTradeSheetHostLeftOffset] = useState(0);
  const [chartTradeSheetHostTopOffset, setChartTradeSheetHostTopOffset] = useState(0);
  const [chartTradeKeyboardFreeHostHeight, setChartTradeKeyboardFreeHostHeight] = useState(0);
  const [chartTradeInlineFooterHeight, setChartTradeInlineFooterHeight] = useState(0);
  const [chartTradeTopToolbarBottomOffset, setChartTradeTopToolbarBottomOffset] = useState(0);
  const [chartTradeCompactHeaderHeight, setChartTradeCompactHeaderHeight] = useState(0);

  // Ends the SL/TP draft and turns SL and TP off.
  const clearChartDirectProtectionDraft = useCallback((expectedDraftId?: string) => {
    // A newer draft has already replaced the one asked for: do nothing.
    if (
      expectedDraftId &&
      chartProtectionDraftIdRef.current !== expectedDraftId
    ) {
      return;
    }

    // Free the draft so it can be sent again, then reset every draft value.
    const currentDraftId = chartProtectionDraftIdRef.current;
    if (currentDraftId) {
      releaseChartProtectionDraftSubmission(currentDraftId);
    }

    chartProtectionDraftIdRef.current = null;
    chartProtectionAwaitingTicketRef.current = null;
    chartProtectionBaselineSignaturesRef.current = {};
    chartDirectProtectionOwnerPaneIdRef.current = null;
    setChartDirectProtectionActive(false);
    setChartTradeSlEnabled(false);
    setChartTradeSlPrice(0);
    setChartTradeTpEnabled(false);
    setChartTradeTpPrice(0);
  }, []);

  // When the draft is sent, store a signature of each open position. A later change in a signature
  // shows that the server applied the new SL/TP.
  const captureChartProtectionDraftBaseline = useCallback((draftId: string) => {
    if (chartProtectionDraftIdRef.current !== draftId) {
      return;
    }

    chartProtectionBaselineSignaturesRef.current = Object.fromEntries(
      usePositionsState.getState().positions.map((position) => [
        String(position.id),
        buildChartProtectionPositionSignature(position),
      ]),
    );
  }, []);

  // Called when the server answers for an SL/TP draft.
  const applyChartProtectionDraftExecution = useCallback((
    event: ChartProtectionDraftExecutionEvent,
  ) => {
    // The answer is for an older draft: ignore it.
    if (
      !event.draftId ||
      chartProtectionDraftIdRef.current !== event.draftId
    ) {
      return;
    }

    // The broker confirmed: the draft lines are no longer needed.
    if (event.executionConfirmed) {
      clearChartDirectProtectionDraft(event.draftId);
      return;
    }

    // No ticket number: keep waiting.
    if (!event.ticket) {
      return;
    }

    // Remember the ticket. If the position already looks different from before, the draft is done.
    chartProtectionAwaitingTicketRef.current = event.ticket;
    const currentPosition = usePositionsState.getState().positions.find(
      (position) => String(position.id) === event.ticket,
    );

    const baselineSignature =
      chartProtectionBaselineSignaturesRef.current[event.ticket];
    if (hasChartProtectionDraftReconciled({
      baselineSignature,
      currentPosition,
      terminalTicketObserved: false,
    })) {
      clearChartDirectProtectionDraft(event.draftId);
    }
  }, [clearChartDirectProtectionDraft]);

  // Handles a trade result, then updates the SL/TP draft if this trade carried one.
  const handleChartTradeExecutionResult = useCallback((
    feedback: TradeFeedbackState,
    suppressConfirmedReceipt = false,
  ) => {
    handleChartTradeResult(feedback, suppressConfirmedReceipt);

    // Nothing more to do for errors, or when no draft is active or linked.
    if (
      feedback.type !== 'success' ||
      !chartDirectProtectionActive ||
      !feedback.protectionDraftId
    ) {
      return;
    }

    // Keep an accepted-but-unconfirmed draft on the chart. It is replaced only
    // by broker-confirmed execution evidence or by exact-ticket reconciliation.
    applyChartProtectionDraftExecution({
      draftId: feedback.protectionDraftId,
      executionConfirmed: feedback.executionConfirmed === true,
      ...(feedback.ticket ? { ticket: feedback.ticket } : {}),
    });
  }, [
    applyChartProtectionDraftExecution,
    chartDirectProtectionActive,
    handleChartTradeResult,
  ]);

  // Handles one update from the trade queue: update the receipt stack, then the result. A
  // confirmed fill already has its receipt card, so no popup is shown for it.
  const handleChartTradeQueueEvent = useCallback((event: ChartTradeQueueEvent) => {
    chartTradeReceiptStackController.applyEvent(event);
    if (!event.feedback) {
      return;
    }

    // Confirmed fills ("done" in blue) and failed orders ("order failed" in red) are
    // already represented by their exact stack row without opening a blocking modal.
    handleChartTradeExecutionResult(
      event.feedback,
      event.status === 'confirmed' || event.status === 'failed',
    );
  }, [chartTradeReceiptStackController, handleChartTradeExecutionResult]);

  // Listen for draft answers and draft submissions from other parts of the app.
  useEffect(() => (
    subscribeChartProtectionDraftExecution(applyChartProtectionDraftExecution)
  ), [applyChartProtectionDraftExecution]);

  useEffect(() => (
    subscribeChartProtectionDraftSubmission(captureChartProtectionDraftBaseline)
  ), [captureChartProtectionDraftBaseline]);

  // Shared UI state: full-screen chart, inline input, tab bar lift for the keyboard, and the
  // action sheets (menus that slide up from the bottom).
  const isChartExpanded = useUIState((s) => s.isChartFullscreen);
  const setIsChartExpanded = useUIState((s) => s.setChartFullscreen);
  const setChartInlineInputActive = useUIState((s) => s.setChartInlineInputActive);
  const setChartTabBarKeyboardLift = useUIState((s) => s.setChartTabBarKeyboardLift);
  const showChartActionSheet = useUIState((s) => s.showChartActionSheet);
  const hideChartActionSheet = useUIState((s) => s.hideChartActionSheet);
  const preloadScopedActionSheet = useUIState((s) => s.preloadScopedActionSheet);
  const hideActionSheet = useUIState((s) => s.hideActionSheet);

  // Safe area sizes and the screen size.
  const safeInsets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight, fontScale } = useWindowDimensions();
  const [compactHeaderActionsViewportWidth, setCompactHeaderActionsViewportWidth] = useState(0);

  // Is the live price fresh enough to place a pending order? If not, use 0 for bid and ask, which
  // keeps the pending order button blocked.
  const chartPendingQuoteAvailability = resolveSessionQuoteActionAvailability(chartLiveQuote, Date.now());
  const chartPendingQuoteReason = chartPendingQuoteAvailability.allowed
    ? undefined
    : chartPendingQuoteAvailability.reason;
  const chartPendingQuoteRef = useRef(chartLiveQuote);
  chartPendingQuoteRef.current = chartLiveQuote;
  const chartPendingQuoteAllowedRef = useRef(chartPendingQuoteAvailability.allowed);
  chartPendingQuoteAllowedRef.current = chartPendingQuoteAvailability.allowed;
  const chartPendingQuoteReasonRef = useRef(chartPendingQuoteReason);
  chartPendingQuoteReasonRef.current = chartPendingQuoteReason;

  // While the trade sheet is open for a pending order, check the price age every second. Only
  // trigger a React re-render when the computed quote freshness gate actually flips.
  useEffect(() => {
    if (!chartRuntimeActive || !isAppForeground || !showChartTradeSheet || !isPendingChartOrderType(chartTradeOrderType)) {
      return;
    }

    // Quote/feed health can become stale without another render. Re-evaluate
    // the visible pending-order gate while the sheet is open; submission still
    // performs its own synchronous press-time check below.
    const timer = setInterval(() => {
      if (!isAppForegroundRef.current) return;
      const nextAvailability = resolveSessionQuoteActionAvailability(
        chartPendingQuoteRef.current,
        Date.now(),
      );
      const nextReason = nextAvailability.allowed ? undefined : nextAvailability.reason;
      if (
        nextAvailability.allowed !== chartPendingQuoteAllowedRef.current ||
        nextReason !== chartPendingQuoteReasonRef.current
      ) {
        refreshChartPendingQuoteGuard((revision) => revision + 1);
      }
    }, 1_000);
    return () => clearInterval(timer);
  }, [chartRuntimeActive, chartTradeOrderType, isAppForeground, showChartTradeSheet]);

  const chartPendingLiveBid = chartPendingQuoteAvailability.allowed
    ? chartPendingQuoteAvailability.bid
    : 0;

  const chartPendingLiveAsk = chartPendingQuoteAvailability.allowed
    ? chartPendingQuoteAvailability.ask
    : 0;

  // Opens the side menu at once, and closes any open action sheet after the menu is visible.
  const handleOpenSidebar = useCallback(() => {
    openSidebarDrawerImmediately();
    scheduleAfterSidebarOpenVisual(hideActionSheet);
  }, [hideActionSheet]);

  // Space the keyboard covers above the safe area, plus a small gap. 0 when the keyboard is
  // hidden. On Android (RN 0.88+), `keyboardDidShow` `endCoordinates.height` already excludes
  // the bottom navigation bar inset, so only iOS needs `safeInsets.bottom` subtracted here.
  const keyboardInset = useMemo(
    () => (
      keyboardVisibleHeight > 0
        ? Math.max(
            0,
            Platform.OS === 'android'
              ? keyboardVisibleHeight + 12
              : keyboardVisibleHeight - safeInsets.bottom + 12,
          )
        : 0
    ),
    [keyboardVisibleHeight, safeInsets.bottom],
  );

  // Android only: true when the system already made the screen shorter for the keyboard while the
  // user edits the lot. Then the app must not lift the footer a second time.
  const androidFooterHostResizedForKeyboard = useMemo(() => {
    if (Platform.OS === 'android' && isAndroidAnimatedKeyboardInsetActive()) {
      return true;
    }

    return resolveKeyboardResizesHost({
      platform: Platform.OS,
      footerLotEditorFocused,
      showChartTradeSheet,
      keyboardVisibleHeight,
      keyboardFreeHostHeight: chartTradeKeyboardFreeHostHeight,
      currentHostHeight: chartTradeSheetHostHeight,
    });
  }, [
    chartTradeKeyboardFreeHostHeight,
    chartTradeSheetHostHeight,
    footerLotEditorFocused,
    keyboardVisibleHeight,
    showChartTradeSheet,
  ]);

  // How far to lift the tab bar and the Buy/Lot/Sell row above the keyboard on Android while the
  // lot field is edited.
  const chartTabBarKeyboardLift = useMemo(() => {
    // No lift on iOS, when the lot field is not being edited or is still opening, when the trade
    // sheet is open, when the system already resized the screen, or when the keyboard is hidden.
    if (
      Platform.OS !== 'android' ||
      !footerLotEditorFocused ||
      footerLotEditorOpening ||
      showChartTradeSheet ||
      androidFooterHostResizedForKeyboard ||
      keyboardVisibleHeight <= 0
    ) {
      return 0;
    }

    return keyboardVisibleHeight;
  }, [
    androidFooterHostResizedForKeyboard,
    footerLotEditorFocused,
    footerLotEditorOpening,
    keyboardVisibleHeight,
    showChartTradeSheet,
  ]);

  // Height of the bottom tab bar on the Chart tab for this screen size and font size.
  const chartBottomTabBarHeight = useMemo(
    () => resolveBottomTabBarHeight({
      safeAreaBottom: safeInsets.bottom,
      isChartTab: true,
      viewportHeight: screenHeight,
      fontScale,
      isLandscape: screenWidth > screenHeight,
      platform: Platform.OS,
    }),
    [safeInsets.bottom, screenHeight, screenWidth, fontScale],
  );
  const chartBottomTabBarHeightShared = useSharedValue(chartBottomTabBarHeight);
  const iosFooterRestingBottomGapShared = useSharedValue(chartBottomTabBarHeight);
  useEffect(() => {
    chartBottomTabBarHeightShared.value = chartBottomTabBarHeight;
    if (Platform.OS === 'ios' && androidFooterLotTranslateModeShared.value === 0) {
      iosFooterRestingBottomGapShared.value = chartBottomTabBarHeight;
    }
  }, [
    androidFooterLotTranslateModeShared,
    chartBottomTabBarHeight,
    chartBottomTabBarHeightShared,
    iosFooterRestingBottomGapShared,
  ]);

  // Total lift for the footer: the keyboard lift plus the tab bar height (0 when there is no
  // lift).
  const footerKeyboardAvoidanceOffset = useMemo(() => {
    if (chartTabBarKeyboardLift <= 0) {
      return 0;
    }

    return chartTabBarKeyboardLift + chartBottomTabBarHeight;
  }, [chartBottomTabBarHeight, chartTabBarKeyboardLift]);

  // How far the floating dock must move up so it sits right above the keyboard. Uses the keyboard
  // top edge and the bottom of the footer row (or of the trade area) measured on screen.
  const resolveKeyboardDockOffsetForFrame = useCallback((coords?: { height?: number; screenY?: number | null }) => {
    const liveWindowHeight = Dimensions.get('window').height;

    return resolveKeyboardDockOffset({
      platform: Platform.OS,
      keyboardHeight: Math.max(0, coords?.height ?? 0),
      keyboardScreenY: typeof coords?.screenY === 'number' ? coords.screenY : null,
      containerBottom: footerTradeRowAnchorBottomRef.current ?? chartTradeHostBottomRef.current,
      screenHeight: liveWindowHeight,
      safeAreaBottom: safeInsets.bottom,
    });
  }, [safeInsets.bottom]);

  // Measures where the trade area is on screen (left, top, height) and stores it. Calls the
  // callback when done, also when there is nothing to measure.
  const measureChartTradeHostFrame = useCallback((onMeasured?: () => void) => {
    if (!chartTradeHostRef.current) {
      onMeasured?.();
      return;
    }

    chartTradeHostRef.current.measureInWindow((_x, y, _width, height) => {
      // Store the left edge, only if it changed (avoids a redraw).
      if (Number.isFinite(_x)) {
        const nextLeftOffset = Math.max(0, Math.round(_x));
        setChartTradeSheetHostLeftOffset((current) => (
          current === nextLeftOffset ? current : nextLeftOffset
        ));
      }

      // Store the top edge and height. While the user types in the trade sheet (comment, lot, or
      // the keyboard is up), keep the old height so the sheet does not jump when the keyboard
      // shrinks the area.
      if (Number.isFinite(y) && Number.isFinite(height) && height > 0) {
        const nextTopOffset = Math.max(0, Math.round(y));
        const nextHostHeight = Math.max(0, Math.round(height));
        const freezeHostHeight =
          showChartTradeSheet &&
          (chartTradeCommentFocused || footerLotEditorFocused || keyboardVisibleHeight > 0);

        setChartTradeSheetHostTopOffset((current) => (
          current === nextTopOffset ? current : nextTopOffset
        ));

        setChartTradeSheetHostHeight((current) => (
          resolveChartTradeSheetHostHeight({
            currentHostHeight: current,
            nextHostHeight,
            freezeHostHeight,
          })
        ));

        // Remember the bottom edge for the keyboard dock math.
        chartTradeHostBottomRef.current = y + height;
      }

      onMeasured?.();
    });
  }, [
    chartTradeCommentFocused,
    footerLotEditorFocused,
    keyboardVisibleHeight,
    showChartTradeSheet,
  ]);

  // Measures the bottom edge of the Buy/Lot/Sell row.
  const measureFooterTradeRowAnchorFrame = useCallback((onMeasured?: () => void) => {
    if (!footerTradeRowAnchorRef.current) {
      onMeasured?.();
      return;
    }

    footerTradeRowAnchorRef.current.measureInWindow((_x, y, _width, height) => {
      if (Number.isFinite(y) && Number.isFinite(height) && height > 0) {
        const bottomY = y + height;
        footerTradeRowAnchorBottomRef.current = bottomY;
        if (
          Platform.OS === 'ios' &&
          bottomY > 0 &&
          androidFooterLotTranslateModeShared.value === 0 &&
          androidFooterLotKeyboardHeightShared.value <= 0 &&
          !footerLotEditorActiveRef.current &&
          !showChartTradeSheet
        ) {
          const liveWindowHeight = Dimensions.get('window').height;
          const measuredGap = Math.max(0, Math.round(liveWindowHeight - bottomY));
          if (measuredGap <= liveWindowHeight * 0.5) {
            iosFooterRestingBottomGapShared.value = measuredGap;
          }
        }
      }

      onMeasured?.();
    });
  }, [
    androidFooterLotKeyboardHeightShared,
    androidFooterLotTranslateModeShared,
    iosFooterRestingBottomGapShared,
    showChartTradeSheet,
  ]);

  // Re-measure the resting bottom gap on iOS after tab reveal, rotation, Display Zoom,
  // or split/panel changes so every iPhone (SE, mini, 15/16 Pro, Pro Max) and iPad aligns flush.
  useEffect(() => {
    if (
      Platform.OS !== 'ios' ||
      !isScreenFocused ||
      footerLotEditorFocused ||
      showChartTradeSheet
    ) {
      return undefined;
    }

    const frame = requestAnimationFrame(() => {
      measureFooterTradeRowAnchorFrame();
    });

    return () => cancelAnimationFrame(frame);
  }, [
    chartBottomTabBarHeight,
    chartOneClickPanelAtBottom,
    chartWindows.isSplit,
    footerLotEditorFocused,
    isChartExpanded,
    isScreenFocused,
    measureFooterTradeRowAnchorFrame,
    safeInsets.bottom,
    screenHeight,
    screenWidth,
    showChartTradeSheet,
  ]);

  // Measures both, one after the other, then calls the callback.
  const measureKeyboardDockAnchors = useCallback((onMeasured?: () => void) => {
    measureChartTradeHostFrame(() => {
      measureFooterTradeRowAnchorFrame(onMeasured);
    });
  }, [measureChartTradeHostFrame, measureFooterTradeRowAnchorFrame]);

  // Recalculates the dock lift. Small changes under 2 pixels are ignored to avoid extra redraws.
  const recomputeKeyboardDockOffset = useCallback((frameOverride?: { height: number; screenY: number | null }) => {
    const nextDockOffset = resolveKeyboardDockOffsetForFrame(frameOverride ?? keyboardFrameRef.current);
    setKeyboardDockOffset((prev) => (Math.abs(prev - nextDockOffset) < 2 ? prev : nextDockOffset));
    return nextDockOffset;
  }, [resolveKeyboardDockOffsetForFrame]);

  // Reads the current keyboard size and top edge from React Native, when the platform offers it.
  const readKeyboardMetricsFrame = useCallback(() => {
    const keyboardController = Keyboard as typeof Keyboard & {
      metrics?: () => { height?: number; screenY?: number } | undefined;
    };

    const metrics = keyboardController.metrics?.();

    return {
      height: Math.max(0, metrics?.height ?? 0),
      screenY: typeof metrics?.screenY === 'number' ? metrics.screenY : null,
    };
  }, []);

  // Reads the keyboard size now (without waiting for a keyboard event), stores it and updates the
  // dock lift. Returns the numbers so the caller can use them at once.
  const syncKeyboardHeightFromMetrics = useCallback(() => {
    const metrics = readKeyboardMetricsFrame();
    keyboardFrameRef.current = {
      height: metrics.height,
      screenY: metrics.screenY,
    };

    const nextDockOffset = recomputeKeyboardDockOffset(keyboardFrameRef.current);

    // Only update the stored keyboard height when the keyboard is really up.
    if (metrics.height > 0 || nextDockOffset > 0) {
      setKeyboardVisibleHeight((prev) => (Math.abs(prev - metrics.height) < 2 ? prev : metrics.height));
    }

    return {
      ...metrics,
      dockOffset: nextDockOffset,
    };
  }, [readKeyboardMetricsFrame, recomputeKeyboardDockOffset]);

  // Smallest height of the full-screen chart: the measured trade area, or the screen minus safe
  // areas.
  const fullscreenChartMinHeight = Math.max(
    1,
    chartTradeSheetHostHeight || screenHeight - safeInsets.top - safeInsets.bottom,
  );

  // In normal (not full-screen) mode, the trade sheet is drawn in a "portal": a layer above the
  // app's bottom tab bar, so the compact sheet can cover the tab bar.
  const chartTradeSheetPortalEnabled = !isChartExpanded;

  // Collapsed sheet height. With the portal it equals the tab bar area; without it, 186 pixels.
  // Expanded/fullscreen geometry still needs enough room for the complete
  // pinned chrome. The normal compact state replaces exactly the app-menu
  // area beneath the Sell/Lot/Buy divider.
  const chartTradeSheetFullChromeMinimumHeight = 186;
  const chartTradeSheetIosCollapsedBottomInset =
    Platform.OS === 'ios'
      ? resolveIosChartTradeSheetCollapsedBottomInset(safeInsets.bottom)
      : 0;
  const chartTradeSheetCollapsedHeight = resolveChartTradeSheetCollapsedHeight({
    bottomTabBarHeight: chartBottomTabBarHeight,
    safeAreaBottom: safeInsets.bottom,
    portalEnabled: chartTradeSheetPortalEnabled,
    nonPortalHeight: chartTradeSheetFullChromeMinimumHeight,
    platform: Platform.OS,
  });

  // Top padding for the full-screen toolbar and for the normal chart header (below the notch).
  const fullscreenToolbarTouchBuffer = 18;
  const fullscreenToolbarTopPadding = safeInsets.top + fullscreenToolbarTouchBuffer;
  const chartHeaderTopPadding = (Platform.OS === 'web' ? 0 : Math.max(safeInsets.top, 0)) + 6;

  // Android only: the chart height to use while the lot field is edited and the footer is lifted.
  // The chart is given a fixed height so it does not shrink and redraw under the keyboard.
  const focusedLotChartViewportHeight = useMemo(() => {
    // 0 means "no fixed height": not Android, not editing the lot, trade sheet open, or no lift.
    if (
      Platform.OS !== 'android' ||
      !footerLotEditorFocused ||
      showChartTradeSheet ||
      chartTabBarKeyboardLift <= 0
    ) {
      return 0;
    }

    // Header height: measured, or a guess if not measured yet.
    const headerHeight =
      chartTradeCompactHeaderHeight > 0
        ? chartTradeCompactHeaderHeight
        : chartHeaderTopPadding + 84;

    // Full height of the area below the header.
    const hostViewportHeight =
      chartTradeSheetHostHeight > 0
        ? chartTradeSheetHostHeight
        : Math.max(0, screenHeight - headerHeight);

    // Space taken at the bottom by the keyboard lift, the tab bar and the footer row.
    const keyboardReserve =
      chartTabBarKeyboardLift > 0
        ? chartTabBarKeyboardLift + Math.max(safeInsets.bottom, 0)
        : 0;

    const inlineFooterHeight =
      chartTradeInlineFooterHeight > 0
        ? chartTradeInlineFooterHeight
        : CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT;

    const bottomNavigationReserve =
      chartTabBarKeyboardLift > 0 ? chartBottomTabBarHeight : 0;
    const reservedBottomStack =
      keyboardReserve +
      bottomNavigationReserve +
      inlineFooterHeight;

    // What is left is the chart height (at least 1 pixel).
    return Math.max(1, Math.round(hostViewportHeight - reservedBottomStack));
  }, [
    chartBottomTabBarHeight,
    chartHeaderTopPadding,
    chartTabBarKeyboardLift,
    chartTradeCompactHeaderHeight,
    chartTradeInlineFooterHeight,
    chartTradeSheetHostHeight,
    footerLotEditorFocused,
    safeInsets.bottom,
    screenHeight,
    showChartTradeSheet,
  ]);

  // Where the top of the trade sheet may go: below the full-screen toolbar, or below the compact
  // header in normal mode, plus a small gap.
  const fullscreenChartTradeSheetTopInset = fullscreenToolbarTopPadding + 36;
  const chartTradeSheetToolbarBottomInset =
    isChartExpanded && chartTradeTopToolbarBottomOffset > 0
      ? Math.max(chartTradeTopToolbarBottomOffset, fullscreenChartTradeSheetTopInset)
      : isChartExpanded
        ? fullscreenChartTradeSheetTopInset
        : 0;

  const chartTradeSheetTopGap = isChartExpanded
    ? CHART_TRADE_SHEET_TOP_GAP
    : CHART_TRADE_COMPACT_SHEET_TOP_GAP;

  const chartTradeSheetTopInset = resolveChartTradeSheetTopInset({
    isFullscreen: isChartExpanded,
    toolbarBottomInset: chartTradeSheetToolbarBottomInset,
    topGap: chartTradeSheetTopGap,
    compactHeaderHeight: chartTradeCompactHeaderHeight,
    hostTopOffset: chartTradeSheetHostTopOffset,
  });

  // Height of the area that holds the sheet. Before it is measured, use a guess from the screen
  // size.
  const chartTradeSheetFallbackHostHeight = Math.max(
    chartTradeSheetFullChromeMinimumHeight + 180,
    screenHeight - Math.max(safeInsets.top, 0),
  );

  const resolvedChartTradeSheetHostHeight =
    chartTradeSheetHostHeight > 0 ? chartTradeSheetHostHeight : chartTradeSheetFallbackHostHeight;

  // With the portal, the sheet area also covers the tab bar, so it is that much taller.
  const chartTradeSheetPresentationHostHeight = resolveChartTradeSheetPortalHostHeight({
    hostHeight: resolvedChartTradeSheetHostHeight,
    bottomTabBarHeight: chartBottomTabBarHeight,
    safeAreaBottom: safeInsets.bottom,
    portalEnabled: chartTradeSheetPortalEnabled,
    platform: Platform.OS,
  });

  // Extra lift for the sheet header. The helper returns 0 today; the top inset already reserves
  // room.
  const chartTradeSheetHeaderLift = resolveChartTradeSheetHeaderLift({
    topInset: chartTradeSheetTopInset,
    compactHeaderHeight: chartTradeCompactHeaderHeight,
    isFullscreen: isChartExpanded,
  });

  // Fixed to false: there is only one Buy/Lot/Sell row, and the open sheet starts below or covers
  // it.
  // Keep one canonical Sell/Lot/Buy row in the Chart layout. The compact
  // portaled sheet begins at its lower divider; expanded mode can cover it
  // without mounting the duplicate footer branch below.
  const showInlineFooterWhileChartTradeSheetOpen = false;

  // Leaving full screen: forget the measured full-screen toolbar edge.
  useEffect(() => {
    if (!isChartExpanded) {
      setChartTradeTopToolbarBottomOffset(0);
    }
  }, [isChartExpanded]);

  // Space kept free under the sheet for the footer. Always 0 because of the flag above.
  const chartTradeSheetBottomInset = !isChartExpanded && showInlineFooterWhileChartTradeSheetOpen
    ? (chartTradeInlineFooterHeight > 0 ? chartTradeInlineFooterHeight : CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT)
    : 0;

  // Tallest the sheet can be: the area height minus the top and bottom insets (never below 186).
  const chartTradeSheetMaxHeight = resolveChartTradeSheetMaxHeight({
    collapsedHeight: chartTradeSheetFullChromeMinimumHeight,
    hostHeight: chartTradeSheetPresentationHostHeight,
    topInset: chartTradeSheetTopInset,
    headerLift: chartTradeSheetHeaderLift,
    bottomInset: chartTradeSheetBottomInset,
  });

  // How far the sheet is pushed down in each state: 0 when expanded, enough to show only the
  // collapsed part when collapsed, and fully off screen (plus 18) when hidden.
  const chartTradeSheetExpandedTranslateY = 0;
  const chartTradeSheetCollapsedTranslateY = Math.max(0, chartTradeSheetMaxHeight - chartTradeSheetCollapsedHeight);
  const chartTradeSheetHiddenTranslateY = chartTradeSheetMaxHeight + 18;

  // Top position of the drawing tools sheet in full screen and normal mode.
  const fullscreenDrawingToolsSheetTopInset = fullscreenToolbarTopPadding + 72;
  const drawingToolsSheetTopInset = isChartExpanded
    ? fullscreenDrawingToolsSheetTopInset + 24
    : safeInsets.top + 80;

  // Handles to on-screen elements: the chart scroll view, the trade area, the footer row, the
  // trade sheet scroll views, the order type tab rows and the comment field.
  const chartScrollRef = useRef<ScrollView>(null);
  const chartTradeHostRef = useRef<View>(null);
  const footerTradeRowAnchorRef = useRef<View>(null);
  const chartTradeSheetScrollRef = useRef<ScrollView>(null);
  const chartTradeTypeTabsOverlayScrollRef = useRef<ScrollView>(null);
  const chartTradeTypeTabsInlineScrollRef = useRef<ScrollView>(null);
  const chartTradeCommentInputRef = useRef<TextInput>(null);

  // True while the user presses the comment's submit button, so the "lost focus" event that
  // follows is ignored.
  const chartTradeCommentSubmitIntentRef = useRef(false);
  const chartTradeCommentSubmitResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chartTradeCommentFocusedRef = useRef(false);
  chartTradeCommentFocusedRef.current = chartTradeCommentFocused;
  const chartTradeCommentValueRef = useRef(chartTradeComment);
  chartTradeCommentValueRef.current = chartTradeComment;

  // Last scroll position of the sheet, the last keyboard size and top edge, and the measured
  // bottom edges of the trade area and the footer row (used for the keyboard dock math).
  const chartTradeSheetScrollOffsetRef = useRef(0);
  const keyboardFrameRef = useRef<{ height: number; screenY: number | null }>({ height: 0, screenY: null });
  const chartTradeHostBottomRef = useRef<number | null>(null);
  const footerTradeRowAnchorBottomRef = useRef<number | null>(null);

  // The chosen chart tool: "none", "crosshair", or a drawing tool name.
  // Area is an inspection-first chart: arm the existing mobile crosshair on
  // restore as well as on picker selection, so its price probe is immediately
  // available without making the user discover a separate drawing-tool step.
  const [activeTool, setActiveTool] = useState<string>(() => (
    chartVisualType === 'area' ? CHART_CROSSHAIR_TOOL : CHART_NO_DRAWING_TOOL
  ));

  // The pane where the Area chart turned on the crosshair by itself (null if the user chose it).
  // Only the crosshair armed automatically by Area belongs to this lifecycle.
  // A crosshair the trader explicitly selects stays manual and therefore must
  // survive a later switch back to candles/line.
  const areaAutoInspectorOwnerPaneIdRef = useRef<string | null>(
    chartVisualType === 'area' ? chartWindows.activePane.id : null,
  );

  // True while a drawing tool waits for the user to touch the chart, and the pane that owns the
  // tool.
  const [chartDrawingInputActive, setChartDrawingInputActive] = useState(false);
  const chartDrawingToolOwnerPaneIdRef = useRef<string | null>(null);

  // The round tap menu: where it opens (null = closed), when it opened, its size limits and the
  // on-screen frame of the chart. In split mode, also the frame of the other pane.
  const [chartTapMenuAnchor, setChartTapMenuAnchor] = useState<ChartTapMenuAnchor | null>(null);

  // Link to the round menu, so a close can hide it at once (see closeChartTapMenu).
  const chartTapRadialMenuRef = useRef<null | ChartTapRadialMenuHandle>(null);

  // The menu's position read by callbacks, and the position whose close waits for a cached
  // timeframe switch (see handleTimeframeSelect and flushDeferredChartTapMenuClose).
  const chartTapMenuAnchorRef = useRef<ChartTapMenuAnchor | null>(chartTapMenuAnchor);
  chartTapMenuAnchorRef.current = chartTapMenuAnchor;
  const deferredChartTapMenuCloseRef = useRef<ChartTapMenuAnchor | null>(null);
  const chartTapMenuOpenedAtRef = useRef<number | null>(null);
  const chartTapMenuVisibleDrawingCountRef = useRef(0);
  const [chartTapMenuBounds, setChartTapMenuBounds] = useState<ChartTapMenuBounds>({ width: 0, height: 0 });
  const [chartTapMenuViewport, setChartTapMenuViewport] = useState<ChartTapMenuViewport>({ x: 0, y: 0, width: 0, height: 0 });
  const [auxiliaryChartPaneViewport, setAuxiliaryChartPaneViewport] = useState<ChartWindowPaneFrame | null>(null);

  // A tap menu request on a split pane that waits until that pane has become the active one.
  // Split-pane selection commits asynchronously. Keep the original gesture
  // pending until its pane, symbol, timeframe, account scope, and bounds agree.
  const [pendingChartWindowRadialMenu, setPendingChartWindowRadialMenu] = useState<Readonly<{
    request: ChartWindowRadialMenuRequest;
    token: number;
  }> | null>(null);

  // Counter for those requests, plus "is split mode on" and "which pane the toolbar acts on".
  const chartWindowRadialMenuTokenRef = useRef(0);
  const chartWindowSplitModeRef = useRef(false);
  const chartWindowToolbarTargetPaneIdRef = useRef<string | null>(null);

  // The plot area reported by the chart page. Kept in a ref so CHART_GEOMETRY
  // layout messages never trigger full 22k-line ChartScreenInner re-renders.
  const chartPlotAreaRef = useRef<FixedHorizontalGridPlotArea | null>(null);
  const setChartPlotArea = useCallback(
    (
      next:
        | FixedHorizontalGridPlotArea
        | null
        | ((current: FixedHorizontalGridPlotArea | null) => FixedHorizontalGridPlotArea | null),
    ) => {
      chartPlotAreaRef.current =
        typeof next === 'function' ? next(chartPlotAreaRef.current) : next;
    },
    [],
  );

  // The price range now visible on the chart, and the range the user set by hand (if any).
  const chartVisiblePriceRangeRef = useRef<ChartVisiblePriceRange | null>(null);
  const chartManualPriceScaleRef = useRef<ChartManualPriceScaleSnapshot | null>(null);

  // Drawing options: "sticky" keeps the drawing tool on after one drawing; "magnet" snaps drawing
  // points to candle prices.
  const [stickyDrawingMode, setStickyDrawingMode] = useState(false);
  const [drawingMagnetMode, setDrawingMagnetMode] = useState(false);

  // In split mode each pane keeps its own sticky and magnet options.
  type ChartWindowDrawingControls = Readonly<{
    sticky: boolean;
    magnet: boolean;
  }>;
  const [chartWindowDrawingControls, setChartWindowDrawingControls] = useState<
    Readonly<Record<string, ChartWindowDrawingControls>>
  >({});

  const chartWindowDrawingControlsRef = useRef(chartWindowDrawingControls);
  const lastDrawingControlsActivePaneIdRef = useRef(chartWindows.activePane.id);
  chartWindowDrawingControlsRef.current = chartWindowDrawingControls;

  // useLayoutEffect = like useEffect but runs before the screen is shown. Keeps the per-pane
  // options in line with the panes that exist now.
  useLayoutEffect(() => {
    const paneIds = new Set(chartWindows.state.panes.map((pane) => pane.id));
    const next: Record<string, ChartWindowDrawingControls> = {};

    // Every pane keeps its options; a new pane starts with the current options.
    chartWindows.state.panes.forEach((pane) => {
      next[pane.id] = chartWindowDrawingControlsRef.current[pane.id]
        ?? Object.freeze({ sticky: stickyDrawingMode, magnet: drawingMagnetMode });
    });

    // Store the new map only when a pane was added or removed.
    const needsReconcile =
      Object.keys(chartWindowDrawingControlsRef.current).some((paneId) => !paneIds.has(paneId))
      || chartWindows.state.panes.some(
        (pane) => !chartWindowDrawingControlsRef.current[pane.id],
      );

    if (needsReconcile) {
      const frozen = Object.freeze(next);
      chartWindowDrawingControlsRef.current = frozen;
      setChartWindowDrawingControls(frozen);
    }

    // The user moved to another pane: show that pane's sticky and magnet options.
    if (lastDrawingControlsActivePaneIdRef.current !== chartWindows.activePane.id) {
      lastDrawingControlsActivePaneIdRef.current = chartWindows.activePane.id;
      const controls = next[chartWindows.activePane.id]
        ?? Object.freeze({ sticky: false, magnet: false });
      setStickyDrawingMode(controls.sticky);
      setDrawingMagnetMode(controls.magnet);
    }
  }, [
    chartWindows.activePane.id,
    chartWindows.state.panes,
    drawingMagnetMode,
    stickyDrawingMode,
  ]);

  // Changes sticky or magnet for the toolbar's target pane, or for all panes when none is
  // targeted.
  const updateChartWindowDrawingControls = useCallback((
    patch: Partial<ChartWindowDrawingControls>,
  ) => {
    const currentWindowState = chartWindowsStateRef.current;
    const targetPaneIds = currentWindowState.toolbarTargetPaneId === null
      ? currentWindowState.panes.map((pane) => pane.id)
      : [currentWindowState.toolbarTargetPaneId];

    setChartWindowDrawingControls((current) => {
      const next = { ...current };
      targetPaneIds.forEach((paneId) => {
        next[paneId] = Object.freeze({
          sticky: current[paneId]?.sticky ?? stickyDrawingMode,
          magnet: current[paneId]?.magnet ?? drawingMagnetMode,
          ...patch,
        });
      });

      const frozen = Object.freeze(next);
      chartWindowDrawingControlsRef.current = frozen;

      return frozen;
    });
  }, [drawingMagnetMode, stickyDrawingMode]);

  // The open "edit text" popup for a text drawing (null = closed).
  const [textLevelEditRequest, setTextLevelEditRequest] = useState<TextLevelEditRequest | null>(null);

  // True while a finger is on the chart. Kept in a ref only: nothing on screen depends on it, and
  // the React state that used to mirror it redrew this whole screen at every touch start and end
  // (about 100 ms each on a phone), which also held back the tap menu. The ref changes
  // synchronously so duplicate native and WebView touch messages can be coalesced.
  const chartViewportTouchActiveRef = useRef(false);
  const chartTouchScrollPauseHeldRef = useRef(false);
  const chartTradeLineDragActiveRef = useRef(false);

  // A drawing tool or command chosen on another screen, waiting to be applied here.
  const pendingChartDrawingTool = useUIState((s) => s.pendingChartDrawingTool);
  const clearPendingChartDrawingTool = useUIState((s) => s.clearPendingChartDrawingTool);
  const pendingChartCommand = useUIState((s) => s.pendingChartCommand);
  const clearPendingChartCommand = useUIState((s) => s.clearPendingChartCommand);

  // The chart takes all touches (the page does not scroll) in full screen, with the crosshair, or
  // while drawing.
  const shouldCaptureChartGestures =
    isChartExpanded || activeTool === CHART_CROSSHAIR_TOOL || chartDrawingInputActive || Boolean(pendingChartDrawingTool);

  // The chart WebView. Code here sends commands to the page with its inject function.
  const webViewRef = useRef<WebView>(null);
  const webViewReadyRef = useRef(false);

  // Runs a piece of JavaScript inside the chart page. Guards readiness/foreground/background
  // state (preventing Android background-IPC ANR #7907569039) and wraps in try/catch so
  // hidden/disposed WebViews are never flooded or crashed.
  const injectChartScript = useCallback((
    script: string,
    options?: { bypassForegroundGuard?: boolean; requireReady?: boolean },
  ): boolean => {
    if (!webViewRef.current) {
      return false;
    }
    if (
      !options?.bypassForegroundGuard &&
      (!isAppForegroundRef.current || AppState.currentState === 'background')
    ) {
      return false;
    }
    if (options?.requireReady !== false && !webViewReadyRef.current) {
      return false;
    }
    try {
      webViewRef.current.injectJavaScript(`${script} true;`);
      return true;
    } catch (_e) {
      /* WebView may have been disposed */
      return false;
    }
  }, []);
  const chartSymbolHeaderHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionStopDragMoveFrameRef = useRef<number | null>(null);
  const pendingPositionStopDragMoveRef = useRef<{
    dragPreviewKey: string;
    oppositePreviewKey: string;
    targetPositionId: string;
    targetKind: 'sl' | 'tp';
    roundedNextPrice: number;
  } | null>(null);

  // Close the timeframe picker when the user leaves the chart.
  // The retained overlay is independent of ChartScreen state. Clear it when
  // Chart blurs so a half-open picker never covers Quotes/Trade after a tab swap.
  useEffect(() => {
    if (!isScreenFocused) {
      hideChartTimeframePicker();
    }
  }, [isScreenFocused]);

  // A request to the chart page to send its current drawings before the Objects screen opens. The
  // id makes sure an old answer is not used.
  const nextObjectsDrawingSyncRequestIdRef = useRef(0);
  const pendingObjectsDrawingSyncRef = useRef<{
    onReady: () => void;
    requestId: number;
  } | null>(null);

  // The chart area element, and copies of its sizes kept in refs for quick reads.
  const chartViewportRef = useRef<View>(null);
  const chartTapMenuBoundsRef = useRef<ChartTapMenuBounds>({ width: 0, height: 0 });
  const chartTapMenuViewportRef = useRef<ChartTapMenuViewport>({ x: 0, y: 0, width: 0, height: 0 });

  // Until this time, taps on the chart do not open the tap menu.
  const chartTapMenuSuppressUntilRef = useRef(0);

  // Chart size bookkeeping: last size sent to the page, a size waiting to be sent, and handles of
  // scheduled frames and timers for resizing, recovery and touch release.
  const lastChartViewportSizeRef = useRef({ width: 0, height: 0 });
  const pendingChartViewportSizeRef = useRef<{ width: number; height: number } | null>(null);
  const chartViewportResizeFrameRef = useRef<number | null>(null);
  const chartViewportResizeCommitFrameRef = useRef<number | null>(null);
  const chartViewportRecoveryFrameRef = useRef<number | null>(null);
  const chartViewportRecoveryTokenRef = useRef(0);
  const chartViewportTouchReleaseFrameRef = useRef<number | null>(null);
  const chartViewportTouchPauseUnsubRef = useRef<(() => void) | null>(null);
  const chartViewportTouchFailsafeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chartViewportSyncFrameRef = useRef<number | null>(null);
  const chartViewportSyncCallbacksRef = useRef<Array<(viewport: ChartTapMenuViewport) => void>>([]);
  const activeColdStartRecoveryCancelRef = useRef<(() => void) | null>(null);
  const chartSurfaceNeedsForcedResizeRef = useRef(true);
  const objectsDrawingSyncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // useSharedValue = a Reanimated value that animations read on the UI thread. How far the trade
  // sheet is pushed down, and where a drag started.
  const chartTradeSheetTranslateY = useSharedValue(chartTradeSheetHiddenTranslateY);
  const chartTradeSheetDragStartY = useSharedValue(chartTradeSheetCollapsedTranslateY);

  // The last visible sheet position, to return there.
  const chartTradeSheetLastVisibleOffsetRef = useRef(chartTradeSheetCollapsedTranslateY);

  // Sends the waiting chart size to the page.
  const flushChartViewportResize = useCallback((force: boolean = false) => {
    const pending = pendingChartViewportSizeRef.current;

    // No new size waiting.
    if (!pending) {
      return;
    }

    const current = lastChartViewportSizeRef.current;
    const sizeUnchanged = current.width === pending.width && current.height === pending.height;

    // The page already has this size (dedupe forced resizes too unless surface needs recovery).
    if (sizeUnchanged && (!force || (!chartSurfaceNeedsForcedResizeRef.current && webViewReadyRef.current))) {
      return;
    }

    if (!isAppForegroundRef.current || AppState.currentState === 'background') {
      return;
    }

    lastChartViewportSizeRef.current = pending;
    chartSurfaceNeedsForcedResizeRef.current = false;

    // Ask the page to resize the chart, if the page has that function yet.
    injectChartScript(`
      if (typeof resizeChartViewport === 'function') {
        resizeChartViewport(${pending.width}, ${pending.height});
      }
    `, { requireReady: false });
  }, [injectChartScript]);

  // Asks the page to fully rebuild its drawing surface at this size. Used when a resize was not
  // enough (for example after the chart was hidden).
  const recoverChartViewportSurface = useCallback((width: number, height: number) => {
    const nextWidth = Math.round(width);
    const nextHeight = Math.round(height);
    if (!webViewRef.current) {
      return;
    }

    // Ignore sizes that are not real.
    if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) || nextWidth <= 0 || nextHeight <= 0) {
      return;
    }

    injectChartScript(`
      try {
        if (typeof recoverChartSurface === 'function') {
          recoverChartSurface(${nextWidth}, ${nextHeight});
        }
      } catch (_) {}
    `, { requireReady: false });
  }, [injectChartScript]);

  // Plans a resize of the chart page. Sizes from many layout events are collected and only the
  // last one is sent.
  const scheduleChartViewportResize = useCallback((width: number, height: number, force: boolean = false) => {
    const nextWidth = Math.round(width);
    const nextHeight = Math.round(height);
    if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) || nextWidth <= 0 || nextHeight <= 0) {
      return;
    }

    // Remember the newest size.
    pendingChartViewportSizeRef.current = { width: nextWidth, height: nextHeight };

    // Forced: drop any planned resize and send on the next frame, even if the size did not change.
    if (force) {
      if (chartViewportResizeFrameRef.current !== null) {
        cancelAnimationFrame(chartViewportResizeFrameRef.current);
        chartViewportResizeFrameRef.current = null;
      }

      if (chartViewportResizeCommitFrameRef.current !== null) {
        cancelAnimationFrame(chartViewportResizeCommitFrameRef.current);
        chartViewportResizeCommitFrameRef.current = null;
      }

      chartViewportResizeFrameRef.current = requestAnimationFrame(() => {
        chartViewportResizeFrameRef.current = null;
        flushChartViewportResize(true);
      });

      return;
    }

    // Normal: cancel planned frames and wait two frames, so the layout can settle first.
    if (chartViewportResizeFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeFrameRef.current);
    }

    if (chartViewportResizeCommitFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeCommitFrameRef.current);
    }

    chartViewportResizeFrameRef.current = requestAnimationFrame(() => {
      chartViewportResizeFrameRef.current = null;
      chartViewportResizeCommitFrameRef.current = requestAnimationFrame(() => {
        chartViewportResizeCommitFrameRef.current = null;
        flushChartViewportResize(force);
      });
    });
  }, [flushChartViewportResize]);

  // A finger touched the chart.
  const handleChartViewportTouchStart = useCallback(() => {
    // Cancel a planned "touch ended" from the previous touch.
    if (chartViewportTouchReleaseFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportTouchReleaseFrameRef.current);
      chartViewportTouchReleaseFrameRef.current = null;
    }
    if (chartViewportTouchPauseUnsubRef.current) {
      chartViewportTouchPauseUnsubRef.current();
      chartViewportTouchPauseUnsubRef.current = null;
    }

    // Safety timer: if no "touch end" ever arrives, mark the touch as ended after a while.
    if (chartViewportTouchFailsafeTimerRef.current) {
      clearTimeout(chartViewportTouchFailsafeTimerRef.current);
    }

    chartViewportTouchFailsafeTimerRef.current = setTimeout(() => {
      chartViewportTouchFailsafeTimerRef.current = null;
      chartViewportTouchActiveRef.current = false;
      chartTradeLineDragActiveRef.current = false;
      if (chartTouchScrollPauseHeldRef.current) {
        chartTouchScrollPauseHeldRef.current = false;
        endIosScrollPause(16);
      }
    }, CHART_VIEWPORT_TOUCH_FAILSAFE_MS);

    // The user was busy with the lot field or picker: this tap only closes it, so block the tap
    // menu for a short time.
    if (footerLotEditorFocused || footerLotEditorActiveRef.current || footerLotEditorOpening || footerLotPickerMode !== null) {
      chartTapMenuSuppressUntilRef.current = Date.now() + CHART_TAP_MENU_LOT_INPUT_SUPPRESSION_MS;
      setChartTapMenuAnchor(null);
    }

    // Without the trade sheet open, a touch on the chart closes the lot picker and ends lot
    // editing.
    if (!showChartTradeSheet) {
      if (footerLotPickerMode !== null) {
        setFooterLotPickerMode(null);
      }

      if (footerLotEditorFocused || footerLotEditorActiveRef.current) {
        dismissAndroidFooterLotSmoothly();
      }
    }

    // Mark the touch as active and engage iOS scroll-pause so background
    // React Query, Zustand stores, and ping timers yield the JS thread during pan/pinch.
    chartViewportTouchActiveRef.current = true;
    if (Platform.OS === 'ios' && !chartTouchScrollPauseHeldRef.current) {
      chartTouchScrollPauseHeldRef.current = true;
      beginIosScrollPause();
    }
  }, [dismissAndroidFooterLotSmoothly, footerLotEditorFocused, footerLotEditorOpening, footerLotPickerMode, showChartTradeSheet]);

  // The finger left the chart.
  const handleChartViewportTouchEnd = useCallback(() => {
    // The same release can be reported twice (native and the page); handle only the first one.
    // Native onTouchEnd and the WebView bridge can report the same release.
    // Leave the first release frame armed when the duplicate arrives.
    if (!chartViewportTouchActiveRef.current) {
      return;
    }

    if (chartViewportTouchReleaseFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportTouchReleaseFrameRef.current);
    }

    if (chartViewportTouchFailsafeTimerRef.current) {
      clearTimeout(chartViewportTouchFailsafeTimerRef.current);
      chartViewportTouchFailsafeTimerRef.current = null;
    }

    // Clear the touch state and flush any live tick deferred during iOS scroll
    // as soon as the scroll pause actually settles (instead of firing 8-16ms into
    // the 16ms pause window and getting deferred another 66ms).
    if (chartViewportTouchPauseUnsubRef.current) {
      chartViewportTouchPauseUnsubRef.current();
      chartViewportTouchPauseUnsubRef.current = null;
    }
    chartViewportTouchActiveRef.current = false;
    chartTradeLineDragActiveRef.current = false;
    if (chartTouchScrollPauseHeldRef.current) {
      chartTouchScrollPauseHeldRef.current = false;
      endIosScrollPause(16);
    }
    if (Platform.OS === 'ios') {
      if (isIosScrollPaused()) {
        const unsubscribe = subscribeIosScrollPause((paused) => {
          if (paused) return;
          unsubscribe();
          if (chartViewportTouchPauseUnsubRef.current !== unsubscribe) {
            return;
          }
          chartViewportTouchPauseUnsubRef.current = null;
          if (!chartViewportTouchActiveRef.current) {
            paintCanonicalLiveTickRef.current?.(true);
          }
        });
        chartViewportTouchPauseUnsubRef.current = unsubscribe;
      } else {
        chartViewportTouchReleaseFrameRef.current = requestAnimationFrame(() => {
          chartViewportTouchReleaseFrameRef.current = null;
          if (!chartViewportTouchActiveRef.current) {
            paintCanonicalLiveTickRef.current?.(true);
          }
        });
      }
    }
  }, []);

  // Clears the touch state at once when the tap menu opens, and cancels the planned release frame
  // and safety timer.
  // Settle touch state immediately on radial open. Otherwise a queued release
  // frame or failsafe render can interrupt the retained menu's entrance.
  const settleChartViewportTouchForRadialOpen = useCallback(() => {
    if (chartViewportTouchReleaseFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportTouchReleaseFrameRef.current);
      chartViewportTouchReleaseFrameRef.current = null;
    }
    if (chartViewportTouchPauseUnsubRef.current) {
      chartViewportTouchPauseUnsubRef.current();
      chartViewportTouchPauseUnsubRef.current = null;
    }

    if (chartViewportTouchFailsafeTimerRef.current) {
      clearTimeout(chartViewportTouchFailsafeTimerRef.current);
      chartViewportTouchFailsafeTimerRef.current = null;
    }

    chartViewportTouchActiveRef.current = false;
    if (chartTouchScrollPauseHeldRef.current) {
      chartTouchScrollPauseHeldRef.current = false;
      endIosScrollPause(0);
    }
  }, []);

  // Guarantee iOS chart-touch scroll pause is always released if the Chart blurs or unmounts mid-gesture.
  useEffect(() => {
    if (!chartRuntimeActive) {
      if (chartViewportTouchPauseUnsubRef.current) {
        chartViewportTouchPauseUnsubRef.current();
        chartViewportTouchPauseUnsubRef.current = null;
      }
      if (chartTouchScrollPauseHeldRef.current) {
        chartTouchScrollPauseHeldRef.current = false;
        endIosScrollPause(0);
      }
    }
    return () => {
      if (chartViewportTouchPauseUnsubRef.current) {
        chartViewportTouchPauseUnsubRef.current();
        chartViewportTouchPauseUnsubRef.current = null;
      }
      if (chartTouchScrollPauseHeldRef.current) {
        chartTouchScrollPauseHeldRef.current = false;
        endIosScrollPause(0);
      }
    };
  }, [chartRuntimeActive]);

  // Copy the tap menu limits and chart frame into refs so callbacks can read the newest values.
  useEffect(() => {
    chartTapMenuBoundsRef.current = chartTapMenuBounds;
  }, [chartTapMenuBounds]);

  useEffect(() => {
    chartTapMenuViewportRef.current = chartTapMenuViewport;
  }, [chartTapMenuViewport]);

  // Measures the chart area on screen on the next frame and stores it. If the measure fails, the
  // last known frame is kept. Calls the callback with the result. Coalesces concurrent calls in
  // the same frame and tracks the rAF for unmount cleanup.
  const syncChartViewportFrame = useCallback((onMeasured?: (viewport: ChartTapMenuViewport) => void) => {
    if (onMeasured) {
      chartViewportSyncCallbacksRef.current.push(onMeasured);
    }
    if (chartViewportSyncFrameRef.current !== null) {
      return;
    }
    chartViewportSyncFrameRef.current = requestAnimationFrame(() => {
      chartViewportSyncFrameRef.current = null;
      const callbacks = chartViewportSyncCallbacksRef.current;
      chartViewportSyncCallbacksRef.current = [];

      // The chart area is not on screen: answer with the last known frame.
      if (!chartViewportRef.current) {
        const fallback = chartTapMenuViewportRef.current;
        for (let i = 0; i < callbacks.length; i += 1) {
          callbacks[i](fallback);
        }
        return;
      }

      chartViewportRef.current?.measureInWindow((x, y, width, height) => {
        const hasValidFrame =
          [x, y, width, height].every((value) => Number.isFinite(value)) &&
          width > 0 &&
          height > 0;

        const nextViewport = hasValidFrame
          ? { x, y, width, height }
          : chartTapMenuViewportRef.current;

        chartTapMenuViewportRef.current = nextViewport;

        // Only redraw when the frame really changed.
        setChartTapMenuViewport((current) =>
          current.x === nextViewport.x &&
            current.y === nextViewport.y &&
            current.width === nextViewport.width &&
            current.height === nextViewport.height
            ? current
            : nextViewport,
        );

        for (let i = 0; i < callbacks.length; i += 1) {
          callbacks[i](nextViewport);
        }
      });
    });
  }, []);

  // Stops a running recovery. Raising the token makes any waiting step stop itself.
  const cancelChartViewportRecovery = useCallback(() => {
    chartViewportRecoveryTokenRef.current += 1;
    if (chartViewportRecoveryFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportRecoveryFrameRef.current);
      chartViewportRecoveryFrameRef.current = null;
    }
  }, []);

  // Fixes a chart that was drawn at a wrong size. It measures the chart area and forces a resize
  // on several frames in a row. After the last pass it also asks the page to rebuild its surface.
  const requestChartViewportRecovery = useCallback((passes: number = 4) => {
    const initialBounds = chartTapMenuBoundsRef.current;

    cancelChartViewportRecovery();
    const token = chartViewportRecoveryTokenRef.current;
    const normalizedPasses = Math.max(0, Math.round(passes));
    let passesRemaining = normalizedPasses;
    const minRecoveryDurationMs = normalizedPasses > 1
      ? Math.max(120, normalizedPasses * 20)
      : 0;
    const recoveryDeadlineAt = Date.now() + minRecoveryDurationMs;

    // One pass. Stop if a newer recovery has started.
    const runRecoveryPass = () => {
      if (chartViewportRecoveryTokenRef.current !== token) {
        return;
      }

      const fallbackBounds = chartTapMenuBoundsRef.current;
      syncChartViewportFrame((viewport) => {
        if (chartViewportRecoveryTokenRef.current !== token) {
          return;
        }

        // Use the measured size; if it is 0, fall back to the last known layout size.
        const fallbackWidth = fallbackBounds.width > 0 ? fallbackBounds.width : initialBounds.width;
        const fallbackHeight = fallbackBounds.height > 0 ? fallbackBounds.height : initialBounds.height;
        const resizeWidth = viewport.width > 0 ? viewport.width : fallbackWidth;
        const resizeHeight = viewport.height > 0 ? viewport.height : fallbackHeight;
        if (resizeWidth <= 0 || resizeHeight <= 0) {
          return;
        }

        // Force the resize. On the last pass (once both pass floor and wall-clock budget finish),
        // rebuild the surface; otherwise plan one more pass.
        scheduleChartViewportResize(resizeWidth, resizeHeight, true);
        if (passesRemaining <= 0 && Date.now() >= recoveryDeadlineAt) {
          recoverChartViewportSurface(resizeWidth, resizeHeight);
          chartViewportRecoveryFrameRef.current = null;
          return;
        }

        if (passesRemaining > 0) {
          passesRemaining -= 1;
        }
        chartViewportRecoveryFrameRef.current = requestAnimationFrame(runRecoveryPass);
      });
    };

    chartViewportRecoveryFrameRef.current = requestAnimationFrame(runRecoveryPass);
  }, [cancelChartViewportRecovery, recoverChartViewportSurface, scheduleChartViewportResize, syncChartViewportFrame]);

  // At start-up the layout can change several times. Single-flight: cancel any already-running
  // cold-start recovery pass before scheduling a new one so passes never stack.
  const scheduleChartViewportColdStartRecovery = useCallback(() => {
    activeColdStartRecoveryCancelRef.current?.();
    chartSurfaceNeedsForcedResizeRef.current = true;
    requestChartViewportRecovery(6);
    const recoveryTimers = [180, 650, 1400, 2600].map((delayMs) =>
      setTimeout(() => {
        requestChartViewportRecovery(delayMs >= 1400 ? 4 : 5);
      }, delayMs),
    );

    const cancel = () => {
      recoveryTimers.forEach((timer) => clearTimeout(timer));
      if (activeColdStartRecoveryCancelRef.current === cancel) {
        activeColdStartRecoveryCancelRef.current = null;
      }
    };
    activeColdStartRecoveryCancelRef.current = cancel;
    return cancel;
  }, [requestChartViewportRecovery]);

  // When the screen is removed, cancel every planned frame and timer.
  useEffect(() => () => {
    activeColdStartRecoveryCancelRef.current?.();
    activeColdStartRecoveryCancelRef.current = null;
    cancelChartViewportRecovery();
    if (chartViewportSyncFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportSyncFrameRef.current);
      chartViewportSyncFrameRef.current = null;
    }
    chartViewportSyncCallbacksRef.current = [];
    if (footerLotBlurFocusFrameRef.current !== null) {
      cancelAnimationFrame(footerLotBlurFocusFrameRef.current);
      footerLotBlurFocusFrameRef.current = null;
    }
    if (footerLotBlurCommitFrameRef.current !== null) {
      cancelAnimationFrame(footerLotBlurCommitFrameRef.current);
      footerLotBlurCommitFrameRef.current = null;
    }
    if (chartViewportResizeFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeFrameRef.current);
      chartViewportResizeFrameRef.current = null;
    }

    if (chartViewportResizeCommitFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeCommitFrameRef.current);
      chartViewportResizeCommitFrameRef.current = null;
    }

    if (chartViewportTouchReleaseFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportTouchReleaseFrameRef.current);
      chartViewportTouchReleaseFrameRef.current = null;
    }
    if (chartViewportTouchPauseUnsubRef.current) {
      chartViewportTouchPauseUnsubRef.current();
      chartViewportTouchPauseUnsubRef.current = null;
    }

    if (chartViewportTouchFailsafeTimerRef.current) {
      clearTimeout(chartViewportTouchFailsafeTimerRef.current);
      chartViewportTouchFailsafeTimerRef.current = null;
    }
    if (pendingAndroidOpenCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidOpenCommitTimerRef.current);
      pendingAndroidOpenCommitTimerRef.current = null;
    }
    if (pendingAndroidCloseCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidCloseCommitTimerRef.current);
      pendingAndroidCloseCommitTimerRef.current = null;
    }
    if (pendingAndroidHideCommitTimerRef.current !== null) {
      clearTimeout(pendingAndroidHideCommitTimerRef.current);
      pendingAndroidHideCommitTimerRef.current = null;
    }
    if (chartTradeCommentSubmitResetTimerRef.current !== null) {
      clearTimeout(chartTradeCommentSubmitResetTimerRef.current);
      chartTradeCommentSubmitResetTimerRef.current = null;
    }
    if (chartSymbolHeaderHoldTimerRef.current !== null) {
      clearTimeout(chartSymbolHeaderHoldTimerRef.current);
      chartSymbolHeaderHoldTimerRef.current = null;
    }
    if (objectsDrawingSyncTimeoutRef.current !== null) {
      clearTimeout(objectsDrawingSyncTimeoutRef.current);
      objectsDrawingSyncTimeoutRef.current = null;
    }
    if (positionStopDragMoveFrameRef.current !== null) {
      cancelAnimationFrame(positionStopDragMoveFrameRef.current);
      positionStopDragMoveFrameRef.current = null;
    }
    pendingPositionStopDragMoveRef.current = null;
  }, [cancelChartViewportRecovery]);

  // Entering or leaving full screen: drop planned resizes and forget the measured trade area
  // height, so everything is measured again for the new layout.
  useEffect(() => {
    chartSurfaceNeedsForcedResizeRef.current = true;
    if (chartViewportResizeFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeFrameRef.current);
      chartViewportResizeFrameRef.current = null;
    }

    if (chartViewportResizeCommitFrameRef.current !== null) {
      cancelAnimationFrame(chartViewportResizeCommitFrameRef.current);
      chartViewportResizeCommitFrameRef.current = null;
    }

    cancelChartViewportRecovery();
    pendingChartViewportSizeRef.current = null;
    setChartTradeSheetHostHeight(0);
  }, [cancelChartViewportRecovery, isChartExpanded]);

  // When the chart area layout size changes, measure it on screen and resize the page.
  useEffect(() => {
    const { width, height } = chartTapMenuBounds;
    if (width <= 0 || height <= 0) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      syncChartViewportFrame((viewport) => {
        const resizeWidth = viewport.width > 0 ? viewport.width : width;
        const resizeHeight = viewport.height > 0 ? viewport.height : height;
        scheduleChartViewportResize(resizeWidth, resizeHeight);
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [chartTapMenuBounds.height, chartTapMenuBounds.width, scheduleChartViewportResize, syncChartViewportFrame]);

  // Also run a recovery for full-screen changes and for chart area size changes.
  useEffect(() => {
    requestChartViewportRecovery(4);
    return cancelChartViewportRecovery;
  }, [
    isChartExpanded,
    chartTapMenuBounds.height,
    chartTapMenuBounds.width,
    cancelChartViewportRecovery,
    requestChartViewportRecovery,
  ]);

  // Each time the chart becomes visible again (and the surface exists), run the start-up recovery.
  // The kept WebView may have missed layout changes while hidden.
  useEffect(() => {
    if (!isScreenFocused || !chartRuntimeActive || !chartSurfaceReady) {
      return;
    }

    // The chart WebView is retained only after its first real focused mount.
    // Re-entering the route measures the native viewport directly so the
    // retained surface recovers from any inactive-route layout changes.
    const cancelColdStartRecovery = scheduleChartViewportColdStartRecovery();

    return () => {
      cancelColdStartRecovery();
      cancelChartViewportRecovery();
    };
  }, [
    chartRuntimeActive,
    chartSurfaceReady,
    cancelChartViewportRecovery,
    isScreenFocused,
    scheduleChartViewportColdStartRecovery,
  ]);

  // Register the chart WebView memory probe when the chart surface is ready.
  // This enables on-demand memory diagnostics without background polling.
  useEffect(() => {
    if (!chartSurfaceReady) {
      return undefined;
    }

    const unregisterProbe = registerChartWebViewMemoryProbe(() => {
      injectChartScript(`
        if (typeof window.postRtx5ChartWebViewMemoryStats === "function") {
          window.postRtx5ChartWebViewMemoryStats();
        }
      `, { requireReady: false });
    });

    return unregisterProbe;
  }, [chartSurfaceReady, injectChartScript]);

  // Candle data for this symbol and timeframe: history from the server plus live updates. It also
  // gives functions to load older candles (paginate) and to reload, and loading/error flags.
  // Updates reach this screen at most every 400 ms.
  // Freeze live candle subscriptions and live rollovers while Bar Replay owns the chart.
  const replayDataFrozenForMainPanel = useReplayStore((s) =>
    selectIsReplayDataFrozen(s, chartWindows.activePane.id),
  );
  const chartDataActive = chartRuntimeActive && !replayDataFrozenForMainPanel;
  const {
    candles,
    hasHistoryCandles: chartHasHistoryCandles,
    paginate,
    refresh: refreshChartHistory,
    loading: chartDataLoading,
    error: chartDataError,
  } = useLiveCandles(
    chartSymbol,
    chartTimeframe,
    chartDataActive,
    CHART_SCREEN_CANDLE_COMMIT_INTERVAL_MS,
  );

  // Area charts show more bars. After the first history paint, this loads older candles (at most
  // twice) and returns how many bars the Area chart should show.
  const areaVisibleBarTarget = useAreaChartHistoryExpansion({
    active: chartDataActive,
    chartType: chartVisualType,
    symbol: chartSymbol,
    timeframe: chartTimeframe,
    cacheScopeKey: chartMarketDataCacheNamespace,
    candleCount: candles.length,
    hasHistoryCandles: chartHasHistoryCandles,
    historyLoading: chartDataLoading,
    paginate,
  });

  // Market open/closed tracking. The key names "this account, symbol and timeframe". The ref keeps
  // the last seen market phase and the time the session closed.
  const chartMarketLifecycleContextKey =
    `${chartMarketDataCacheNamespace}:${chartSymbol}:${chartTimeframe}`;
  const chartMarketLifecycleRef = useRef<{
    contextKey: string;
    quotePhase: ChartQuoteSessionPhase;
    sessionClose: number | null;
  }>({ contextKey: '', quotePhase: 'unknown', sessionClose: null });

  // Set while the history is reloaded after the market opened again. It remembers whether loading
  // has started yet.
  const [chartReopenHistoryRepair, setChartReopenHistoryRepair] = useState<{
    contextKey: string;
    sawLoading: boolean;
  } | null>(null);

  // Did the market just go from closed to open for the same chart? This is checked during the
  // redraw itself, so the closed-market rules still apply in the very first frame after reopening.
  const previousChartMarketLifecycle = chartMarketLifecycleRef.current;
  const detectedChartMarketReopen =
    previousChartMarketLifecycle.contextKey === chartMarketLifecycleContextKey &&
    shouldRefreshChartHistoryOnSessionTransition(
      previousChartMarketLifecycle.quotePhase,
      chartMarketSessionPolicy.quotePhase,
    );

  // "Reopening" lasts until the fresh history has loaded.
  const isChartMarketReopening =
    detectedChartMarketReopen ||
    chartReopenHistoryRepair?.contextKey === chartMarketLifecycleContextKey;

  // While closed or reopening, candles are cut at the session close time and flat filler candles
  // at the end are removed. When reopening, the old close time is used.
  const shouldApplyClosedCandlePolicy = isChartMarketClosed || isChartMarketReopening;
  const closedCandlePolicySessionClose = isChartMarketClosed
    ? chartMarketSessionPolicy.sessionClose
    : isChartMarketReopening &&
      previousChartMarketLifecycle.contextKey === chartMarketLifecycleContextKey
      ? previousChartMarketLifecycle.sessionClose
      : null;

  // After each redraw, store the new market phase and start a history reload when the market has
  // just reopened.
  useEffect(() => {
    const previous = chartMarketLifecycleRef.current;
    const sameContext = previous.contextKey === chartMarketLifecycleContextKey;
    const isReopen =
      sameContext &&
      shouldRefreshChartHistoryOnSessionTransition(
        previous.quotePhase,
        chartMarketSessionPolicy.quotePhase,
      );

    // Remember the phase. The close time is kept while closed, kept during a reopen, else cleared.
    chartMarketLifecycleRef.current = {
      contextKey: chartMarketLifecycleContextKey,
      quotePhase: chartMarketSessionPolicy.quotePhase,
      sessionClose:
        chartMarketSessionPolicy.quotePhase === 'closed'
          ? chartMarketSessionPolicy.sessionClose
          : isReopen
            ? previous.sessionClose
            : null,
    };

    // The user switched symbol, timeframe or account: drop a repair that belongs to another chart.
    if (!sameContext) {
      setChartReopenHistoryRepair((current) =>
        current?.contextKey === chartMarketLifecycleContextKey ? current : null,
      );

      return;
    }

    // Nothing to do unless the market just reopened.
    if (!isReopen) return;

    // Mark the repair and reload the history. The old (closed) view stays on screen meanwhile.
    // Keep the already-sanitized closed view on screen while one fresh REST
    // history baseline replaces any hidden weekend placeholder rows. Live Bid
    // and Buy/Sell prices continue through the separate exact-quote path.
    setChartReopenHistoryRepair({
      contextKey: chartMarketLifecycleContextKey,
      sawLoading: false,
    });

    refreshChartHistory();
  }, [
    chartMarketLifecycleContextKey,
    chartMarketSessionPolicy.quotePhase,
    chartMarketSessionPolicy.sessionClose,
    refreshChartHistory,
  ]);

  // Follows the reload after a reopen until it has finished.
  useEffect(() => {
    // No repair for this chart.
    if (chartReopenHistoryRepair?.contextKey !== chartMarketLifecycleContextKey) return;

    // Loading has started: note it.
    if (chartDataLoading && !chartReopenHistoryRepair.sawLoading) {
      setChartReopenHistoryRepair({
        contextKey: chartMarketLifecycleContextKey,
        sawLoading: true,
      });

      return;
    }

    // Loading started and has now finished without error: the repair is done. Stop cutting candles
    // at the old close time.
    if (
      chartReopenHistoryRepair.sawLoading &&
      !chartDataLoading &&
      !chartDataError
    ) {
      setChartReopenHistoryRepair(null);
      if (chartMarketLifecycleRef.current.contextKey === chartMarketLifecycleContextKey) {
        chartMarketLifecycleRef.current.sessionClose = null;
      }
    }
  }, [
    chartDataError,
    chartDataLoading,
    chartMarketLifecycleContextKey,
    chartReopenHistoryRepair,
  ]);

  // Closed market with only flat candles (open = high = low = close, repeated): this means the
  // loaded history is just filler. Load older history once per chart and session close.
  const closedMarketFlatBackfillRef = useRef({ contextKey: '', requested: false });
  const closedMarketFlatBackfillContextKey = `${chartMarketDataCacheNamespace}:${chartSymbol}:${chartTimeframe}:${typeof chartMarketSessionPolicy.sessionClose === 'number' && Number.isFinite(chartMarketSessionPolicy.sessionClose)
    ? chartMarketSessionPolicy.sessionClose
    : 'missing-session-close'
    }`;

  // Decide whether to load older candles for a closed market showing only flat candles.
  useEffect(() => {
    // Market is open: reset the "already tried" mark.
    if (!isChartMarketClosed) {
      if (closedMarketFlatBackfillRef.current.contextKey) {
        closedMarketFlatBackfillRef.current = { contextKey: '', requested: false };
      }

      return;
    }

    // New chart or new session close: allow one new try.
    if (closedMarketFlatBackfillRef.current.contextKey !== closedMarketFlatBackfillContextKey) {
      closedMarketFlatBackfillRef.current = {
        contextKey: closedMarketFlatBackfillContextKey,
        requested: false,
      };
    }

    const backfillState = closedMarketFlatBackfillRef.current;

    // Skip when hidden, still loading, already tried, the first page is not full, or the candles
    // are not all flat.
    if (
      !chartDataActive ||
      chartDataLoading ||
      backfillState.requested ||
      candles.length < INITIAL_HISTORY_LIMIT ||
      !hasOnlyRepeatedFlatCandles(candles)
    ) {
      return;
    }

    // Updates reach this screen late (they are batched), so ask the candle engine directly whether
    // it is still loading.
    // React notifications are throttled, so re-check the engine synchronously
    // before consuming this context's one automatic backfill attempt.
    const streamState = liveCandlesEngine.getState(chartSymbol, chartTimeframe);
    if (!streamState || streamState.loading) {
      return;
    }

    // Use up the one try and load the older page.
    backfillState.requested = true;
    paginate();
  }, [
    candles,
    chartDataActive,
    chartDataLoading,
    chartSymbol,
    chartTimeframe,
    closedMarketFlatBackfillContextKey,
    isChartMarketClosed,
    paginate,
  ]);

  // The candles cleaned for drawing: sorted, without duplicates or bad rows, and with the
  // closed-market rules applied when needed. Empty list when there are no candles.
  const sanitizedBackendCandles = useMemo(
    () => (
      candles.length > 0
        ? sanitizeCandlesForChart(candles, {
          timeframe: chartTimeframe,
          pruneSyntheticFlatLiveTail: shouldApplyClosedCandlePolicy,
          closedMarketSessionClose: shouldApplyClosedCandlePolicy
            ? closedCandlePolicySessionClose
            : undefined,
        })
        : EMPTY_DISPLAY_CANDLES
    ),
    [
      candles,
      chartTimeframe,
      closedCandlePolicySessionClose,
      shouldApplyClosedCandlePolicy,
    ],
  );

  // Reads the newest candles straight from the candle engine (not the slower React copy), cleaned
  // the same way. Used when the chart page must be filled right now.
  const readRenderableCanonicalCandles = useCallback(() => {
    // Guest public market: the candle engine is not used, so use the React copy.
    if (isPublicDemoMarket) {
      return sanitizedBackendCandles;
    }

    const canonicalCandles = liveCandlesEngine.getCandles(chartSymbol, chartTimeframe);

    // The engine has nothing yet: use the React copy.
    if (canonicalCandles.length === 0) {
      return sanitizedBackendCandles;
    }

    // Market open: engine candles as they are.
    if (!shouldApplyClosedCandlePolicy) {
      return canonicalCandles;
    }

    return sanitizeCandlesForChart(canonicalCandles, {
      timeframe: chartTimeframe,
      pruneSyntheticFlatLiveTail: true,
      closedMarketSessionClose: closedCandlePolicySessionClose,
    });
  }, [
    chartSymbol,
    chartTimeframe,
    closedCandlePolicySessionClose,
    isPublicDemoMarket,
    sanitizedBackendCandles,
    shouldApplyClosedCandlePolicy,
  ]);

  // Reads real, session-scoped backend history already warmed in RAM (for example
  // by Quotes ActionSheet prefetch or idle watchlist warm-up before Chart gains
  // React focus). Strictly requires committed backend history via
  // `candleMemoryCache.getCommittedHistory()` (which rejects live-tick-only
  // bootstrap entries even after provenance fields are stripped into public
  // candle objects) and never fabricates candles or bypasses missing/stale data.
  const readPrefetchedMemoryChartCandles = useCallback(() => {
    if (!chartMarketDataCacheNamespace) {
      return EMPTY_DISPLAY_CANDLES;
    }

    const rawCached = isPublicDemoMarket
      ? appQueryClient.getQueryData<ReturnType<typeof sanitizeCandlesForChart>>(
        getOrrnnDemoPublicCandleQueryKey(chartSymbol, chartTimeframe),
      ) ?? EMPTY_DISPLAY_CANDLES
      : isLoggedIn && Boolean(activeChartSessionCacheNamespace)
        ? candleMemoryCache.getCommittedHistory(chartSymbol, chartTimeframe)
        : EMPTY_DISPLAY_CANDLES;

    if (rawCached.length === 0) {
      return EMPTY_DISPLAY_CANDLES;
    }

    const sanitized = sanitizeCandlesForChart(rawCached, {
      timeframe: chartTimeframe,
      pruneSyntheticFlatLiveTail: shouldApplyClosedCandlePolicy,
      closedMarketSessionClose: shouldApplyClosedCandlePolicy
        ? closedCandlePolicySessionClose
        : undefined,
    });

    return sanitized.length > 0 ? sanitized : EMPTY_DISPLAY_CANDLES;
  }, [
    activeChartSessionCacheNamespace,
    chartMarketDataCacheNamespace,
    chartSymbol,
    chartTimeframe,
    closedCandlePolicySessionClose,
    isLoggedIn,
    isPublicDemoMarket,
    shouldApplyClosedCandlePolicy,
  ]);

  // The drawings to show on this chart, also checked against the current price range. The
  // signature below is a text copy used to see when the drawings changed.
  const chartDrawingRecords = useMemo(
    () =>
      filterChartDrawingRecordsForCurrentChart(
        scopedChartDrawingRecords,
        chartSymbol,
        chartTimeframe,
        sanitizedBackendCandles,
        chartWindows.isSplit ? chartWindows.activePane.id : undefined,
      ),
    [
      chartSymbol,
      chartTimeframe,
      chartWindows.activePane.id,
      chartWindows.isSplit,
      sanitizedBackendCandles,
      scopedChartDrawingRecords,
    ],
  );

  const chartDrawingSignature = useMemo(
    () => buildChartDrawingRecordsSignature(chartDrawingRecords),
    [chartDrawingRecords],
  );

  // Mirror the latest candle's backend volume onto the shared Quotes snapshot so
  // the Quotes screen ("Vol: <value>") immediately displays real volume too.
  const latestChartCandleForQuoteVolume =
    sanitizedBackendCandles.length > 0
      ? sanitizedBackendCandles[sanitizedBackendCandles.length - 1]
      : null;
  useEffect(() => {
    if (!chartRuntimeActive || !chartSymbol || !latestChartCandleForQuoteVolume) {
      return;
    }

    const { volume, tickVolume, realVolume } = latestChartCandleForQuoteVolume;
    if (
      (typeof volume !== 'number' || !Number.isFinite(volume) || volume <= 0) &&
      (typeof tickVolume !== 'number' || !Number.isFinite(tickVolume) || tickVolume <= 0) &&
      (typeof realVolume !== 'number' || !Number.isFinite(realVolume) || realVolume <= 0)
    ) {
      return;
    }

    const isDailyTimeframe = chartTimeframe === 'D1';
    ingestLiveQuoteVolumeUpdate(
      chartSymbol,
      { volume, tickVolume, realVolume },
      { preferHigher: isDailyTimeframe, allowReplacePositive: isDailyTimeframe },
    );
  }, [
    chartRuntimeActive,
    chartSymbol,
    chartTimeframe,
    latestChartCandleForQuoteVolume?.time,
    latestChartCandleForQuoteVolume?.volume,
    latestChartCandleForQuoteVolume?.tickVolume,
    latestChartCandleForQuoteVolume?.realVolume,
  ]);

  // The selected drawing and whether undo / redo are possible (both reported by the chart page).
  // In split mode, undo / redo history is kept here per pane.
  // Selection + history state reported live by the WebView drawing engine.
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [drawingHistoryState, setDrawingHistoryState] = useState({ canRedo: false, canUndo: false });
  const chartWindowDrawingHistoriesRef = useRef<
    Record<string, ChartWindowDrawingHistory>
  >({});

  // Bound per-pane drawing undo/redo histories to at most 4 entries (preferring active
  // panes) and purge inactive pane keys under memory pressure so split-screen symbol/TF
  // switching never accumulates unbounded drawing history snapshots.
  const pruneChartWindowDrawingHistories = useCallback((keepOnlyActivePanes = false) => {
    const histories = chartWindowDrawingHistoriesRef.current;
    const keys = Object.keys(histories);
    if (keys.length === 0) return;

    const activeKeys = new Set<string>(
      chartWindowsStateRef.current.panes.map((pane) =>
        getChartWindowDrawingHistoryKey(pane.id, pane.symbol, pane.timeframe),
      ),
    );

    if (keepOnlyActivePanes) {
      for (const key of keys) {
        if (!activeKeys.has(key)) {
          delete histories[key];
        }
      }
      return;
    }

    const MAX_WINDOW_DRAWING_HISTORY_KEYS = 4;
    if (keys.length <= MAX_WINDOW_DRAWING_HISTORY_KEYS) return;

    for (const key of keys) {
      if (Object.keys(histories).length <= MAX_WINDOW_DRAWING_HISTORY_KEYS) break;
      if (!activeKeys.has(key)) {
        delete histories[key];
      }
    }
    const remainingKeys = Object.keys(histories);
    while (remainingKeys.length > MAX_WINDOW_DRAWING_HISTORY_KEYS) {
      const oldestKey = remainingKeys.shift();
      if (oldestKey) {
        delete histories[oldestKey];
      }
    }
  }, []);

  // Split mode only: work out whether undo or redo is possible for the panes the toolbar acts on.
  useLayoutEffect(() => {
    if (!chartWindows.isSplit) return;
    const targetPanes = chartWindows.toolbarTargetPaneId === null
      ? chartWindows.state.panes
      : chartWindows.state.panes.filter(
        (pane) => pane.id === chartWindows.toolbarTargetPaneId,
      );

    // For each target pane: find its drawings, bring its history up to date with them, and combine
    // the "can undo" and "can redo" answers.
    const availability = targetPanes.reduce(
      (combined, pane) => {
        const bucket = chartDrawingRecordsBySymbol[getChartDrawingBucketKey(pane.symbol)] ?? [];

        // The active pane uses the drawings already filtered above; other panes filter their
        // bucket.
        const paneDrawings = pane.id === chartWindows.activePane.id
          ? chartDrawingRecords
          : bucket.filter(
            (drawing) => (
              isChartDrawingForWindowContext(drawing, pane.symbol, pane.timeframe)
              && isChartDrawingForWindowPane(drawing, pane.id)
            ),
          );

        // Each pane + symbol + timeframe has its own history. Bring it in line with the drawings
        // that exist now and store it.
        const historyKey = getChartWindowDrawingHistoryKey(
          pane.id,
          pane.symbol,
          pane.timeframe,
        );

        const history = reconcileChartWindowDrawingHistory(
          chartWindowDrawingHistoriesRef.current[historyKey],
          paneDrawings,
        );

        chartWindowDrawingHistoriesRef.current[historyKey] = history;
        pruneChartWindowDrawingHistories(false);

        // Undo (or redo) is possible when it is possible in at least one target pane.
        const paneAvailability = getChartWindowDrawingHistoryAvailability(history);

        return {
          canUndo: combined.canUndo || paneAvailability.canUndo,
          canRedo: combined.canRedo || paneAvailability.canRedo,
        };
      },
      { canUndo: false, canRedo: false },
    );

    // Only redraw when the answers changed.
    setDrawingHistoryState((current) => (
      current.canUndo === availability.canUndo && current.canRedo === availability.canRedo
        ? current
        : availability
    ));
  }, [
    chartDrawingRecordsBySymbol,
    chartDrawingRecords,
    chartWindows.activePane,
    chartWindows.isSplit,
    chartWindows.state.panes,
    chartWindows.toolbarTargetPaneId,
  ]);

  // Split mode: undo, redo or clear drawings in the target panes, then save the result. Returns
  // false in single-chart mode, so the caller uses the chart page's own history instead.
  const applyChartWindowDrawingHistoryAction = useCallback((
    action: 'clear' | 'redo' | 'undo',
  ): boolean => {
    const currentWindowState = chartWindowsStateRef.current;
    if (currentWindowState.panes.length <= 1) return false;
    const targetPaneIds = new Set(
      currentWindowState.toolbarTargetPaneId === null
        ? currentWindowState.panes.map((pane) => pane.id)
        : [currentWindowState.toolbarTargetPaneId],
    );

    // Read the saved drawings now. Changes are collected per symbol bucket before saving.
    const persistedBuckets = useUserPreferences.getState().chartDrawingRecordsBySymbol;
    const pendingBuckets = new Map<
      string,
      { symbol: string; drawings: PersistedChartDrawing[] }
    >();

    const targetAvailability = { canUndo: false, canRedo: false };
    let changed = false;

    // For each target pane: find its drawings and its history.
    currentWindowState.panes.forEach((pane) => {
      if (!targetPaneIds.has(pane.id)) return;
      const bucketKey = getChartDrawingBucketKey(pane.symbol);
      const bucket = pendingBuckets.get(bucketKey) ?? {
        symbol: pane.symbol,
        drawings: [...(persistedBuckets[bucketKey] ?? [])],
      };

      const paneDrawings = bucket.drawings.filter(
        (drawing) => (
          isChartDrawingForWindowContext(drawing, pane.symbol, pane.timeframe)
          && isChartDrawingForWindowPane(drawing, pane.id)
        ),
      );

      // Bring this pane's history in line with its saved drawings before changing it.
      const historyKey = getChartWindowDrawingHistoryKey(
        pane.id,
        pane.symbol,
        pane.timeframe,
      );

      const alignedHistory = reconcileChartWindowDrawingHistory(
        chartWindowDrawingHistoriesRef.current[historyKey],
        paneDrawings,
      );

      // Undo, redo, or "clear" (recorded as a change to an empty list, so it can be undone).
      const transition = action === 'undo'
        ? undoChartWindowDrawingHistory(alignedHistory)
        : action === 'redo'
          ? redoChartWindowDrawingHistory(alignedHistory)
          : (() => {
            const history = recordChartWindowDrawingChange(alignedHistory, []);

            return {
              changed: history !== alignedHistory,
              drawings: history.present,
              history,
            };
          })();

      // Store the new history and update the undo / redo answers.
      chartWindowDrawingHistoriesRef.current[historyKey] = transition.history;
      pruneChartWindowDrawingHistories(false);
      const paneAvailability = getChartWindowDrawingHistoryAvailability(transition.history);
      targetAvailability.canUndo ||= paneAvailability.canUndo;
      targetAvailability.canRedo ||= paneAvailability.canRedo;

      // Nothing changed for this pane.
      if (!transition.changed) {
        pendingBuckets.set(bucketKey, bucket);
        return;
      }

      // Put the pane's new drawings into its symbol bucket.
      changed = true;
      bucket.drawings = replaceChartWindowPaneDrawings(
        bucket.drawings,
        transition.drawings,
        pane,
      );

      pendingBuckets.set(bucketKey, bucket);
    });

    // Nothing changed anywhere: only refresh the undo / redo buttons.
    if (!changed) {
      setDrawingHistoryState(targetAvailability);
      return true;
    }

    // Save every changed bucket and clear the selection.
    pendingBuckets.forEach(({ symbol, drawings }) => {
      setChartDrawingRecordsForSymbol(symbol, drawings);
    });

    setSelectedDrawingId(null);
    setDrawingHistoryState(targetAvailability);

    return true;
  }, [setChartDrawingRecordsForSymbol]);

  // Facts used by the drawing menus: any drawings, the selected one, any hidden, any locked.
  const hasChartDrawings = chartDrawingRecords.length > 0;
  const hasVisibleChartDrawings = useMemo(
    () => !chartHideAll && chartDrawingRecords.some((record) => record.hidden !== true),
    [chartDrawingRecords, chartHideAll],
  );
  const selectedDrawingRecord = useMemo(
    () => (selectedDrawingId
      ? chartDrawingRecords.find((record) => record.id === selectedDrawingId) ?? null
      : null),
    [chartDrawingRecords, selectedDrawingId],
  );

  const [drawingSelectionPanelRequest, setDrawingSelectionPanelRequest] = useState<{
    panel: ChartDrawingSelectionPanel;
    version: number;
  }>({ panel: 'none', version: 0 });

  const hasHiddenChartDrawings = useMemo(
    () => chartDrawingRecords.some((record) => record.hidden),
    [chartDrawingRecords],
  );

  const hasLockedChartDrawings = useMemo(
    () => chartDrawingRecords.some((record) => record.locked === true),
    [chartDrawingRecords],
  );

  // The four prices of the last candle, used to guess how many decimals prices have.
  const latestChartPrecisionPrices = useMemo(() => {
    const latest = sanitizedBackendCandles[sanitizedBackendCandles.length - 1];
    return latest ? [latest.open, latest.high, latest.low, latest.close] : [];
  }, [sanitizedBackendCandles]);

  // True when the live bid/ask "fit" the last candle (they are near its prices). A price that does
  // not fit may come from a wrong symbol or scale, so its digit info is not trusted.
  const hasCoherentLiveChartQuote = useMemo(() => {
    // No live price yet.
    if (!hasLiveChartQuote) {
      return false;
    }

    const latestBackendCandle = sanitizedBackendCandles[sanitizedBackendCandles.length - 1];

    // No candle to compare with: trust the price.
    if (!latestBackendCandle) {
      return true;
    }

    // Keep only real, positive bid and ask values; all of them must fit the candle.
    const quotePrices = [chartLiveQuote?.bid, chartLiveQuote?.ask].filter(
      (price): price is number => typeof price === 'number' && Number.isFinite(price) && price > 0,
    );

    if (quotePrices.length === 0) {
      return false;
    }

    return quotePrices.every((price) => isPriceCoherentWithCandle(latestBackendCandle, price));
  }, [chartLiveQuote?.ask, chartLiveQuote?.bid, hasLiveChartQuote, sanitizedBackendCandles]);

  // How many decimals to show for prices. Uses instrument details first, then the live price info
  // (only if it fits the candle), then the candle prices themselves.
  const rawDisplayDecimals = useMemo(() => {
    return resolveChartDisplayDecimals({
      instrumentDigits: chartInstrumentMeta?.digits,
      instrumentPoint: chartInstrumentMeta?.point,
      instrumentTickSize: chartInstrumentMeta?.tickSize,
      liveQuoteDigits: chartLiveQuote?.digits,
      liveQuoteDigitsFromBackend: hasCoherentLiveChartQuote && chartLiveQuoteDigitsSource === 'backend',
      liveQuotePoint: chartLiveQuote?.point,
      liveQuoteTickSize: chartLiveQuote?.tickSize,
      liveQuoteBid: chartLiveQuote?.bid,
      liveQuoteAsk: chartLiveQuote?.ask,
      liveQuoteLast: chartLiveQuote?.close,
      candlePrices: latestChartPrecisionPrices,
    });
  }, [
    chartInstrumentMeta?.digits,
    chartInstrumentMeta?.point,
    chartInstrumentMeta?.tickSize,
    chartLiveQuote?.ask,
    chartLiveQuote?.bid,
    chartLiveQuote?.close,
    chartLiveQuote?.digits,
    chartLiveQuote?.point,
    chartLiveQuote?.tickSize,
    chartLiveQuoteDigitsSource,
    hasCoherentLiveChartQuote,
    latestChartPrecisionPrices,
  ]);

  // The latched decimals: key (account + symbol + timeframe), value, and "settled" (real candles
  // were seen).
  // Stabilize price precision per symbol/timeframe. When the broker doesn't
  // expose stable instrument digits, resolveChartDisplayDecimals() infers them
  // from live tick prices, which jitter bar-to-bar (e.g. BTCUSD alternating
  // 2<->3 decimals as round ticks arrive). Because displayDecimals is part of
  // the chart re-init signature (currentSig), that jitter forced a full chart
  // rebuild — the "Loading chart data..." flash — several times a minute. Latch
  // the resolved value once real candles exist and hold it steady until the
  // symbol or timeframe changes, so transient per-tick precision can't churn
  // the rebuild signature.
  const displayDecimalsLatchRef = useRef<{
    key: string;
    value: number;
    settled: boolean;
    authoritativeDigits: number | null;
  }>({
    key: '',
    value: rawDisplayDecimals,
    settled: false,
    authoritativeDigits: null,
  });

  // Authoritative broker precision (from instrument spec or coherent backend live quote)
  // must immediately override any earlier heuristic candle-inferred latch when switching symbols
  // or when instrument metadata finishes loading asynchronously.
  const authoritativeBrokerDigits =
    typeof chartInstrumentMeta?.digits === 'number' && Number.isFinite(chartInstrumentMeta.digits)
      ? chartInstrumentMeta.digits
      : hasCoherentLiveChartQuote &&
          chartLiveQuoteDigitsSource === 'backend' &&
          typeof chartLiveQuote?.digits === 'number' &&
          Number.isFinite(chartLiveQuote.digits)
        ? chartLiveQuote.digits
        : null;

  // Precision belongs to the authenticated broker/account as well as the
  // symbol. The same symbol can legitimately use different digits elsewhere.
  const displayDecimalsKey =
    `${chartMarketDataCacheNamespace}::${chartSymbol}::${chartTimeframe}`;

  // New chart, not settled yet, or authoritative broker digits arrived/changed: take the newest
  // value. Once real candles exist without authoritative digits, hold steady to prevent per-tick jitter.
  if (
    displayDecimalsLatchRef.current.key !== displayDecimalsKey ||
    !displayDecimalsLatchRef.current.settled ||
    (authoritativeBrokerDigits !== null &&
      displayDecimalsLatchRef.current.authoritativeDigits !== authoritativeBrokerDigits)
  ) {
    displayDecimalsLatchRef.current = {
      key: displayDecimalsKey,
      value: rawDisplayDecimals,
      settled: sanitizedBackendCandles.length > 0 || authoritativeBrokerDigits !== null,
      authoritativeDigits: authoritativeBrokerDigits,
    };
  }

  const displayDecimals = displayDecimalsLatchRef.current.value;

  // Keep the parent quote-commit gate synced synchronously on every render so the
  // headless quote bridge knows immediately whether a quote tick needs a parent commit.
  const chartStepperEditorOpen = chartStepperEditor !== null;
  chartLiveQuoteParentGateRef.current = {
    chartRuntimeActive,
    chartSymbol,
    chartTradeDisplayQuoteScopeKey,
    showChartTradeSheet,
    chartStepperEditorOpen,
    showAskPriceLine: chartDisplay.showAskPriceLine,
    chartDirectProtectionActive,
    chartVisualType,
    hasAreaDailyChangePct:
      typeof chartDailyDirectionQuote?.changePct === 'number' &&
      Number.isFinite(chartDailyDirectionQuote.changePct),
    displayDecimalsSettled: displayDecimalsLatchRef.current.settled,
    replayDataFrozen: replayDataFrozenForMainPanel,
  };

  // Whenever quote-consuming parent UI opens (trade sheet, stepper, Ask line,
  // direct SL/TP draft) or the active symbol changes, immediately sync the latest
  // imperative `chartLiveQuoteRef` into parent state on the same layout pass.
  const needsLiveQuoteInParent =
    showChartTradeSheet ||
    chartStepperEditorOpen ||
    chartDisplay.showAskPriceLine ||
    chartDirectProtectionActive;
  useLayoutEffect(() => {
    if (!chartRuntimeActive) {
      setChartLiveQuoteState((prev) => (prev === undefined ? prev : undefined));
      return;
    }

    const latestRefQuote = chartLiveQuoteRef.current;
    const latestMatchesSymbol =
      latestRefQuote &&
      normalizeSymbol(latestRefQuote.symbol ?? '') === normalizedChartSymbolForQuote
        ? latestRefQuote
        : getLatestLiveSymbolQuote(chartSymbol);

    if (latestMatchesSymbol && chartLiveQuoteRef.current !== latestMatchesSymbol) {
      chartLiveQuoteRef.current = latestMatchesSymbol;
    }

    if (needsLiveQuoteInParent) {
      setChartLiveQuoteState((prev) =>
        prev === latestMatchesSymbol ? prev : latestMatchesSymbol,
      );
      return;
    }

    setChartLiveQuoteState((prev) => {
      if (
        prev &&
        normalizeSymbol(prev.symbol ?? '') === normalizedChartSymbolForQuote
      ) {
        return prev;
      }
      return latestMatchesSymbol;
    });
  }, [
    chartRuntimeActive,
    chartSymbol,
    needsLiveQuoteInParent,
    normalizedChartSymbolForQuote,
  ]);

  // The cleaned candles, using the shared empty list when there are none.
  const sanitizedCandles = useMemo(
    () => {
      if (sanitizedBackendCandles.length === 0) {
        return EMPTY_DISPLAY_CANDLES;
      }

      return sanitizedBackendCandles;
    },
    [sanitizedBackendCandles],
  );

  // Bid and ask from the live feed only (0 when missing). Used for trading checks, never candle
  // prices.
  const { bid: chartBid, ask: chartAsk } = useMemo(
    () =>
      resolveChartTradeButtonQuote({
        liveBid: hasLiveChartQuote ? chartLiveQuote?.bid : undefined,
        liveAsk: hasLiveChartQuote ? chartLiveQuote?.ask : undefined,
      }),
    [chartLiveQuote?.ask, chartLiveQuote?.bid, hasLiveChartQuote],
  );

  // The last good bid/ask remembered for this account and symbol (null if it is for another one).
  // When switching symbols from Quotes while Chart is still hidden, reuse the
  // current symbol's fresh, non-stale live backend quote snapshot so the footer
  // never flashes "---" on Frame 0 while keeping "---" whenever backend quotes
  // are absent or stale.
  const readFreshScopedChartQuote = useCallback(() => {
    const retained = readExactChartQuoteForScope(
      chartTradeDisplayQuoteScopeKey,
      retainedChartTradeDisplayQuoteRef.current,
    );
    if (retained) {
      return retained;
    }

    if (!chartMarketDataCacheNamespace) {
      return null;
    }

    const liveSnapshot = getCurrentLiveQuoteSnapshot(chartSymbol);
    if (
      !liveSnapshot ||
      liveSnapshot.stale === true ||
      !hasLiveQuoteFeedData(liveSnapshot)
    ) {
      return null;
    }

    return captureExactChartQuote(
      chartTradeDisplayQuoteScopeKey,
      liveSnapshot as ExactChartQuoteInput,
    );
  }, [chartMarketDataCacheNamespace, chartSymbol, chartTradeDisplayQuoteScopeKey]);

  const retainedChartTradeDisplayQuote = readFreshScopedChartQuote();

  // Display-only fallback: the inactive footer keeps its last exact Bid/Ask
  // instead of painting "---". Order execution still uses the live quote and
  // freshness gate inside ChartTradeButtons, never these retained values.
  const chartTradeFooterFallbackBid = retainedChartTradeDisplayQuote?.bid ?? 0;
  const chartTradeFooterFallbackAsk = retainedChartTradeDisplayQuote?.ask ?? 0;

  // Bid for the profit labels on the chart: the live bid, else the trading bid, else none.
  // Trade P/L labels should follow the fresh quote feed even when candle
  // history is still catching up. Display precision stays guarded by
  // hasCoherentLiveChartQuote above so bad quote metadata cannot churn chart
  // rebuilds.
  const overlayLiveBid = useMemo(
    () => {
      const liveBid =
        hasLiveChartQuote &&
          typeof chartLiveQuote?.bid === 'number' &&
          Number.isFinite(chartLiveQuote.bid) &&
          chartLiveQuote.bid > 0
          ? chartLiveQuote.bid
          : null;

      if (liveBid !== null) {
        return liveBid;
      }

      return Number.isFinite(chartBid) && chartBid > 0 ? chartBid : null;
    },
    [chartBid, chartLiveQuote?.bid, hasLiveChartQuote],
  );

  // Same for the ask.
  const overlayLiveAsk = useMemo(
    () => {
      const liveAsk =
        hasLiveChartQuote &&
          typeof chartLiveQuote?.ask === 'number' &&
          Number.isFinite(chartLiveQuote.ask) &&
          chartLiveQuote.ask > 0
          ? chartLiveQuote.ask
          : null;

      if (liveAsk !== null) {
        return liveAsk;
      }

      return Number.isFinite(chartAsk) && chartAsk > 0 ? chartAsk : null;
    },
    [chartAsk, chartLiveQuote?.ask, hasLiveChartQuote],
  );

  // The tick size (smallest price step) used to round SL/TP prices. Only a tick size the server
  // sent on purpose is used; otherwise SL/TP are not snapped to a step.
  const chartProtectionTickSize = useMemo(() => {
    // `normalizeInstrumentMetaPayload` currently falls back from tickSize to
    // point. The modify contract only authorizes an explicitly returned
    // tick_size, so prefer the retained raw wire field or an explicit quote
    // tick size and otherwise leave protection snapping unconstrained.
    const rawInstrumentTickSize = (
      chartInstrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
    )?.tick_size;

    // Take the first one that is a real positive number.
    const candidates = [rawInstrumentTickSize, chartLiveQuote?.tickSize];
    for (const candidate of candidates) {
      if (
        (typeof candidate === 'number' || typeof candidate === 'string') &&
        String(candidate).trim()
      ) {
        const value = Number(candidate);
        if (Number.isFinite(value) && value > 0) return value;
      }
    }

    return undefined;
  }, [chartInstrumentMeta, chartLiveQuote?.tickSize]);

  // One "point" (the smallest shown price step) from the decimals: 2 decimals means 0.01.
  const chartPointSize = useMemo(() => {
    if (displayDecimals <= 0) return 1;
    return Math.pow(10, -displayDecimals);
  }, [displayDecimals]);

  // The point size used by the crosshair ruler to count points between two prices. It comes from
  // the broker. null clears the old symbol's value on the kept chart page.
  const chartCrosshairPointSize = useMemo(() => {
    // The ruler counts broker points, which can differ from the trade tick size.
    const candidates = [
      chartInstrumentMeta?.point,
      hasCoherentLiveChartQuote ? chartLiveQuote?.point : undefined,
    ];

    for (const point of candidates) {
      if (typeof point === 'number' && Number.isFinite(point) && point > 0) {
        return point;
      }
    }

    // Clear the previous symbol's metadata on the retained chart surface.
    return null;
  }, [chartInstrumentMeta?.point, chartLiveQuote?.point, hasCoherentLiveChartQuote]);

  // Default distances from the current price for new lines: the pending order price, the SL/TP
  // distance, and the stop-limit gap. Bitcoin and gold/silver use fixed values; other symbols use
  // a number of points.
  const chartPendingOffset = useMemo(() => {
    if (baseSymbol.includes('BTC')) return 250;
    if (baseSymbol.includes('XAU') || baseSymbol.includes('XAG')) return 1.5;
    return chartPointSize * 75;
  }, [baseSymbol, chartPointSize]);

  const chartStopOffset = useMemo(() => {
    if (baseSymbol.includes('BTC')) return 350;
    if (baseSymbol.includes('XAU') || baseSymbol.includes('XAG')) return 2;
    return chartPointSize * 90;
  }, [baseSymbol, chartPointSize]);

  const chartStopLimitOffset = useMemo(() => {
    if (baseSymbol.includes('BTC')) return 125;
    if (baseSymbol.includes('XAU') || baseSymbol.includes('XAG')) return 0.75;
    return Math.max(chartPointSize * 35, chartPendingOffset / 2);
  }, [baseSymbol, chartPendingOffset, chartPointSize]);

  // Rounds a trade price to the tick size (if known) and to the shown decimals.
  const roundTradePrice = useCallback(
    (value: number) => {
      return roundOrderTicketPrice(
        value,
        chartProtectionTickSize,
        Math.max(displayDecimals, 0),
      );
    },
    [chartProtectionTickSize, displayDecimals],
  );

  // A starting price for a new SL or TP line: a set distance from the entry price, moved if needed
  // so the line can be seen inside the visible price range.
  const resolveChartVisibleStopPreviewPrice = useCallback((
    kind: 'sl' | 'tp',
    entryPrice: number,
    side: 'buy' | 'sell',
  ) => resolveVisibleTradeStopPreviewPrice(
    kind,
    entryPrice,
    side,
    chartStopOffset,
    chartPointSize,
    chartVisiblePriceRangeRef.current,
    roundTradePrice,
  ), [chartPointSize, chartStopOffset, roundTradePrice]);

  // Open positions on this chart's symbol. It reads the newest list plus the chart's list, without
  // counting a position twice.
  const chartMatchingPositionCandidates = useMemo(() => {
    const normalizedChartSymbol = normalizeChartOverlaySymbol(chartSymbol);
    const latestPositions = usePositionsState.getState().positions;
    const seenPositionIds = new Set<string>();

    return [...latestPositions, ...positions].filter((position) => {
      const positionId = String(position.id);
      if (seenPositionIds.has(positionId)) {
        return false;
      }

      seenPositionIds.add(positionId);

      return normalizeChartOverlaySymbol(position.symbol) === normalizedChartSymbol;
    });
  }, [chartSymbol, positions]);

  // The open position the user tapped on the chart (by ticket number), a symbol whose selection is
  // no longer valid, and SL/TP prices being dragged right now (key = position and level).
  const [selectedChartPositionTicket, setSelectedChartPositionTicket] = useState<string | null>(null);
  const [invalidatedChartPositionSymbol, setInvalidatedChartPositionSymbol] = useState<string | null>(null);
  const [chartPositionStopDragPreviews, setChartPositionStopDragPreviews] = useState<
    Record<string, number>
  >({});

  // The symbol in the form used by overlays, and whether the server allows changing SL/TP of an
  // existing position.
  const normalizedChartPositionSymbol = normalizeChartOverlaySymbol(chartSymbol);
  const existingPositionModifyBackendLocked = isExistingPositionModifyBackendLocked();

  // When positions or history change, check whether a sent SL/TP draft has now taken effect.
  useEffect(() => {
    const awaitingTicket = chartProtectionAwaitingTicketRef.current;
    const draftId = chartProtectionDraftIdRef.current;

    // No draft is waiting for a ticket.
    if (!awaitingTicket || !draftId) {
      return;
    }

    // The draft is done when the position was closed, or when the position now looks different
    // from before the draft was sent. Then the draft lines are removed.
    const terminalTicketObserved = closedPositions.some(
      (position) => String(position.ticket) === awaitingTicket,
    );

    const currentPosition = positions.find(
      (position) => String(position.id) === awaitingTicket,
    );

    const baselineSignature =
      chartProtectionBaselineSignaturesRef.current[awaitingTicket];
    if (hasChartProtectionDraftReconciled({
      baselineSignature,
      currentPosition,
      terminalTicketObserved,
    })) {
      clearChartDirectProtectionDraft(draftId);
    }
  }, [clearChartDirectProtectionDraft, closedPositions, positions]);

  // The selected open position itself (null if it no longer exists).
  const selectedChartPosition = selectedChartPositionTicket
    ? chartMatchingPositionCandidates.find(
      (position) => String(position.id) === selectedChartPositionTicket,
    ) ?? null
    : null;

  // The selected position has disappeared (closed, or hit its SL or TP).
  useEffect(() => {
    if (!selectedChartPositionTicket) return;
    if (selectedChartPosition) return;

    // Do not jump to another position on the same symbol. Mark this symbol as "selection lost"
    // while other positions still exist, then clear the selection and every SL/TP value.
    // Never let a closed/SL-hit/TP-hit ticket fall back to generic preview
    // lines or silently retarget another same-symbol position. If no
    // same-symbol position remains, release the invalidation so the next
    // toolbar tap can start a fresh Market Execution draft.
    setInvalidatedChartPositionSymbol(
      chartMatchingPositionCandidates.length > 0
        ? normalizedChartPositionSymbol
        : null,
    );

    setSelectedChartPositionTicket(null);
    setChartTradeSlEnabled(false);
    setChartTradeSlPrice(0);
    setChartTradeTpEnabled(false);
    setChartTradeTpPrice(0);
    setChartStepperEditor(null);
    setChartTradeSlLocked(false);
    setChartTradeTpLocked(false);
  }, [
    chartMatchingPositionCandidates.length,
    normalizedChartPositionSymbol,
    selectedChartPosition,
    selectedChartPositionTicket,
  ]);

  // On a new symbol, a new account session or a logout: reset all position selection, SL/TP
  // values, the SL/TP draft and drag previews.
  useEffect(() => {
    setSelectedChartPositionTicket(null);
    setInvalidatedChartPositionSymbol(null);
    setChartTradeSlEnabled(false);
    setChartTradeSlPrice(0);
    setChartTradeTpEnabled(false);
    setChartTradeTpPrice(0);
    setChartStepperEditor(null);
    setChartTradeSlLocked(false);
    setChartTradeTpLocked(false);
    setChartDirectProtectionActive(false);

    // Free a draft that was still waiting.
    if (chartProtectionDraftIdRef.current) {
      releaseChartProtectionDraftSubmission(chartProtectionDraftIdRef.current);
    }

    chartProtectionDraftIdRef.current = null;
    chartProtectionAwaitingTicketRef.current = null;
    chartProtectionBaselineSignaturesRef.current = {};
    chartDirectProtectionOwnerPaneIdRef.current = null;
    setChartPositionStopDragPreviews({});

    // After a logout, also close the trade sheet.
    if (!isLoggedIn) {
      setShowChartTradeSheet(false);
      setChartTradeSheetMode('hidden');
    }
  }, [activeChartSessionCacheNamespace, isLoggedIn, normalizedChartPositionSymbol]);

  // Remove drag previews for positions that are no longer open.
  useEffect(() => {
    setChartPositionStopDragPreviews((current) => {
      const keys = Object.keys(current);

      // No previews: keep the same object (no redraw).
      if (keys.length === 0) {
        return current;
      }

      const activePositionIds = new Set(
        positions.map((position) => String(position.id)),
      );

      const next = Object.fromEntries(
        Object.entries(current).filter(([dragKey]) => {
          const target = parseChartPositionStopDragKey(dragKey);
          return !!target && activePositionIds.has(target.positionId);
        }),
      );

      // Only replace the object when something was removed.
      return Object.keys(next).length === keys.length ? current : next;
    });
  }, [positions]);

  // When exactly one position is open on this symbol, select it by its ticket number.
  useEffect(() => {
    // Skip while an SL/TP draft is active, when something is already selected, after the selection
    // was lost on this symbol, or when there are zero or several positions.
    if (
      chartDirectProtectionActive ||
      selectedChartPositionTicket ||
      invalidatedChartPositionSymbol === normalizedChartPositionSymbol ||
      chartMatchingPositionCandidates.length !== 1
    ) {
      return;
    }

    // Materialize the sole candidate as an exact ticket selection. If that
    // ticket later disappears, a same-symbol replacement cannot silently take
    // over merely because the candidate count stayed at one.
    setSelectedChartPositionTicket(String(chartMatchingPositionCandidates[0].id));
  }, [
    chartMatchingPositionCandidates,
    chartDirectProtectionActive,
    invalidatedChartPositionSymbol,
    normalizedChartPositionSymbol,
    selectedChartPositionTicket,
  ]);

  // The position whose SL/TP the trade sheet edits: only the selected one, never a guess.
  const resolveSingleChartPositionStopTarget = useCallback(() => {
    if (selectedChartPosition) {
      return selectedChartPosition;
    }

    return null;
  }, [selectedChartPosition]);

  const chartTradePositionStopTarget = useMemo(
    () => resolveSingleChartPositionStopTarget(),
    [resolveSingleChartPositionStopTarget],
  );

  // State of a running "change SL/TP" request for the selected ticket (busy, error, wait time).
  const chartModifyTicketState = useModifyPositionTicketState(
    selectedChartPositionTicket,
  );

  // The server may say "try again after a while". This timer redraws the screen when that wait is
  // over, so the controls unlock by themselves.
  const [chartModifyRateLimitClock, setChartModifyRateLimitClock] = useState(() => Date.now());
  useEffect(() => {
    const retryAfterUntil = chartModifyTicketState.retryAfterUntil ?? 0;
    const remainingMs = retryAfterUntil - Date.now();
    if (remainingMs <= 0) return undefined;
    const timer = setTimeout(
      () => setChartModifyRateLimitClock(Date.now()),
      remainingMs + 25,
    );

    return () => clearTimeout(timer);
  }, [chartModifyTicketState.retryAfterUntil]);

  // True while the server's wait time is still running.
  const chartModifyRateLimited =
    (chartModifyTicketState.retryAfterUntil ?? 0) > chartModifyRateLimitClock;

  // The newest request state in a ref for callbacks, and the last diagnostics key sent.
  const chartModifyTicketStateRef = useRef(chartModifyTicketState);
  const lastModifyChartRepaintTelemetryRef = useRef('');
  useLayoutEffect(() => {
    chartModifyTicketStateRef.current = chartModifyTicketState;
  }, [chartModifyTicketState]);

  // The user tapped an open position on the chart: select it and load its SL and TP.
  const handleSelectChartPositionTicket = useCallback((ticket: string | number) => {
    const normalizedTicket = String(ticket);
    const target = chartMatchingPositionCandidates.find(
      (position) => String(position.id) === normalizedTicket,
    );

    // That position is gone: mark the selection as lost.
    if (!target) {
      setInvalidatedChartPositionSymbol(normalizedChartPositionSymbol);
      return;
    }

    setSelectedChartPositionTicket(normalizedTicket);
    setInvalidatedChartPositionSymbol(null);

    // Use the position's SL and TP (rounded when a tick size is known). 0 means "not set".
    const currentSl = Number(target.sl);
    const currentTp = Number(target.tp);
    const nextSl = currentSl > 0
      ? (chartProtectionTickSize ? roundTradePrice(currentSl) : currentSl)
      : 0;

    const nextTp = currentTp > 0
      ? (chartProtectionTickSize ? roundTradePrice(currentTp) : currentTp)
      : 0;

    setChartTradeSlEnabled(nextSl > 0);
    setChartTradeSlPrice(nextSl);
    setChartTradeTpEnabled(nextTp > 0);
    setChartTradeTpPrice(nextTp);
  }, [
    chartMatchingPositionCandidates,
    chartProtectionTickSize,
    normalizedChartPositionSymbol,
    roundTradePrice,
  ]);

  // True when SL/TP actions on this chart are about existing positions (any are open, one is
  // selected, or the selection was just lost).
  const hasChartExistingPositionProtectionContext =
    chartMatchingPositionCandidates.length > 0 ||
    !!selectedChartPositionTicket ||
    invalidatedChartPositionSymbol === normalizedChartPositionSymbol;

  // The trade sheet's SL/TP edit an existing position (not a new order) when no draft is active
  // and the order type is a market order.
  const chartStopsTargetExistingPosition =
    !chartDirectProtectionActive &&
    !isPendingChartOrderType(chartTradeOrderType) &&
    hasChartExistingPositionProtectionContext;

  // Is setting SL/TP blocked by the server for this kind of action? Pending orders, existing
  // positions and new market orders each have their own switch.
  const isChartTradeProtectionBackendLocked = useCallback(
    (orderType: ChartOrderType = chartTradeOrderType) => {
      if (isPendingChartOrderType(orderType)) {
        return isPendingOrderProtectionBackendLocked();
      }

      return hasChartExistingPositionProtectionContext
        ? existingPositionModifyBackendLocked
        : isNewMarketOrderProtectionBackendLocked();
    },
    [
      chartTradeOrderType,
      existingPositionModifyBackendLocked,
      hasChartExistingPositionProtectionContext,
    ],
  );

  // Shows the "SL/TP coming soon" message.
  const showChartProtectionCapabilityFeedback = useCallback(() => {
    setTradeFeedback({
      visible: true,
      type: 'error',
      title: SLTP_COMING_SOON_TITLE,
      message: getActiveSltpUnavailableMessage(),
    });
  }, []);

  // A starting price for a new pending order of the given type.
  const resolveDefaultPendingPrice = useCallback(
    (orderType: ChartOrderType) => {
      const chartLiveQuote = chartLiveQuoteRef.current;
      const currentQuoteAvailability = resolveSessionQuoteActionAvailability(chartLiveQuote, Date.now());

      // No fresh price: 0 (no price).
      if (!currentQuoteAvailability.allowed) {
        return 0;
      }

      const { bid, ask } = currentQuoteAvailability;

      // Known pending type: use the shared rule (it respects digits, tick size and the minimum
      // stop distance).
      const type = normalizePendingOrderType(orderType);
      if (type) return defaultPendingPrice(type, bid, ask, {
        digits: displayDecimals, tickSize: chartProtectionTickSize ?? undefined, stopsLevel: chartInstrumentMeta?.stopsLevel,
      });

      // Backup rule: limits are placed on the "better" side of the price, stops on the other side,
      // by the default distance.
      switch (orderType) {
        case 'Buy Limit':
          return roundTradePrice(ask - chartPendingOffset);
        case 'Sell Limit':
          return roundTradePrice(bid + chartPendingOffset);
        case 'Buy Stop':
        case 'Buy Stop Limit':
          return roundTradePrice(ask + chartPendingOffset);
        case 'Sell Stop':
        case 'Sell Stop Limit':
          return roundTradePrice(bid - chartPendingOffset);
        default:
          return roundTradePrice(ask);
      }
    },
    [chartPendingOffset, roundTradePrice, displayDecimals, chartProtectionTickSize, chartInstrumentMeta?.stopsLevel],
  );

  // Lazy-inject ENHANCED_DRAWING_TOOLS_JS on demand when the initial HTML omitted it under
  // memory conservation, before opening Drawing Tools, selecting any tool, or restoring drawings.
  const ensureChartDrawingToolsLoaded = useCallback(() => {
    if (
      !chartPayloadDeferredDrawingToolsRef.current ||
      chartDrawingToolsInjectedRef.current ||
      !webViewRef.current ||
      !webViewReadyRef.current ||
      !isAppForegroundRef.current
    ) {
      return;
    }
    try {
      const drawingToolsJs = getLazyChartDrawingToolsJs();
      if (
        injectChartScript(
          `if (typeof window.DrawingToolsManager !== 'function') {\n${drawingToolsJs}\n}\nif (typeof window.ensureDrawingToolsManagerInitialized === 'function') { window.ensureDrawingToolsManagerInitialized(); }`,
        )
      ) {
        chartDrawingToolsInjectedRef.current = true;
        cachedLazyChartDrawingToolsJs = null;
      }
    } catch (_dtLazyInjectErr) { }
  }, [injectChartScript]);

  // The user saved new text in the "edit text" popup: close it and give the text to the drawing on
  // the chart page.
  const handleCommitTextLevelEdit = useCallback((recordId: string, text: string) => {
    setTextLevelEditRequest(null);
    injectChartScript(
      `if (typeof applyDrawingTextEdit === 'function') { applyDrawingTextEdit(${JSON.stringify(recordId)}, ${JSON.stringify(text)}); }`,
    );
  }, []);

  // The user cancelled the popup: close it and tell the page to keep the old text.
  const handleCancelTextLevelEdit = useCallback((recordId: string) => {
    setTextLevelEditRequest(null);
    injectChartScript(
      `if (typeof cancelDrawingTextEdit === 'function') { cancelDrawingTextEdit(${JSON.stringify(recordId)}); }`,
    );
  }, []);

  // Closes the round tap menu. The ring is hidden on the native side first, so it disappears in
  // this same touch. Before, it stayed on screen until this whole screen had redrawn for the
  // close (about 100 to 150 ms on a phone). The redraw itself still happens now, in the same
  // turn: sheets that open in several frame steps (symbol picker) need it out of the way first.
  const closeChartTapMenu = useCallback(() => {
    chartTapMenuOpenedAtRef.current = null;
    chartTapRadialMenuRef.current?.hideNow();
    setChartTapMenuAnchor(null);
  }, []);

  // Finishes a tap menu close that a cached timeframe switch held back (see
  // handleTimeframeSelect): the ring is already hidden, this only clears its state. A menu the
  // user opened again in the meantime stays open.
  const flushDeferredChartTapMenuClose = useCallback(() => {
    const deferredAnchor = deferredChartTapMenuCloseRef.current;
    if (deferredAnchor === null) return;
    deferredChartTapMenuCloseRef.current = null;
    setChartTapMenuAnchor((currentAnchor) => (currentAnchor === deferredAnchor ? null : currentAnchor));
  }, []);

  // Close the tap menu when a tool is chosen, and when the symbol, timeframe, chart type or
  // full-screen mode changes.
  useEffect(() => {
    if (activeTool !== CHART_NO_DRAWING_TOOL) {
      closeChartTapMenu();
    }
  }, [activeTool, closeChartTapMenu]);

  useEffect(() => {
    closeChartTapMenu();
  }, [chartSymbol, chartVisualType, isChartExpanded, closeChartTapMenu]);

  // On iOS, keep the Liquid Glass radial menu visible across timeframe switches
  // until the user taps outside it; Android keeps closing immediately on change.
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      closeChartTapMenu();
    }
  }, [chartTimeframe, closeChartTapMenu]);

  // Chooses a chart tool ("none", "crosshair" or a drawing tool) and tells the chart page.
  const handleSetTool = useCallback((
    tool: string,
    options?: Readonly<{ areaAutoInspector?: boolean }>,
  ) => {
    closeChartTapMenu();

    // A drawing tool starts drawing at once, unless all drawings are locked.
    const nextDrawingInputActive = !chartLockAll && isChartDrawingInputTool(tool);

    // Remember whether the Area chart turned the crosshair on by itself, and in which pane.
    const areaAutoInspector = options?.areaAutoInspector === true && tool === CHART_CROSSHAIR_TOOL;
    areaAutoInspectorOwnerPaneIdRef.current = areaAutoInspector
      ? chartWindows.activePane.id
      : null;

    // Remember which pane the tool belongs to (none when the tool is turned off).
    chartDrawingToolOwnerPaneIdRef.current = tool === CHART_NO_DRAWING_TOOL
      ? null
      : areaAutoInspector
        ? chartWindows.activePane.id
        : chartWindowToolbarTargetPaneIdRef.current;

    // Store the tool and send it to the chart page.
    setActiveTool(tool);
    setChartDrawingInputActive(nextDrawingInputActive);
    if (tool !== CHART_NO_DRAWING_TOOL) {
      ensureChartDrawingToolsLoaded();
    }
    injectChartScript(`setDrawingTool(${JSON.stringify(tool)}, { startDrawing: ${nextDrawingInputActive} });`);
  }, [chartLockAll, chartWindows.activePane.id, closeChartTapMenu, ensureChartDrawingToolsLoaded, injectChartScript, setChartDrawingInputActive]);

  // The Area chart turns the crosshair on by itself (it is meant for reading prices). These refs
  // remember the last state, and a pane that still waits to get the crosshair.
  const areaInspectorLifecycleRef = useRef({
    hydrated: preferencesHydrated,
    paneId: chartWindows.activePane.id,
    visualType: chartVisualType,
  });

  const pendingAreaAutoInspectorPaneIdRef = useRef<string | null>(null);

  // Turns the automatic Area crosshair on or off when the chart type, the active pane, or the
  // loading of preferences changes.
  useLayoutEffect(() => {
    const previous = areaInspectorLifecycleRef.current;
    const activePaneId = chartWindows.activePane.id;
    const paneChanged = previous.paneId !== activePaneId;
    const hydrationCompleted = !previous.hydrated && preferencesHydrated;
    const pendingForActivePane = pendingAreaAutoInspectorPaneIdRef.current === activePaneId;

    // A waiting request for another pane is dropped.
    if (
      pendingAreaAutoInspectorPaneIdRef.current !== null
      && !pendingForActivePane
    ) {
      pendingAreaAutoInspectorPaneIdRef.current = null;
    }

    // Right after a pane switch, take the chart type from that pane's own settings.
    // During pane promotion, the pane-local snapshot is authoritative for the
    // render in which useChartWindowVisualPreferences is still committing it
    // back to the persisted global store.
    const activePaneVisualType = paneChanged
      ? chartWindowVisualPreferences[activePaneId]?.chartVisualType ?? chartVisualType
      : chartVisualType;

    const visualTypeChanged = previous.visualType !== activePaneVisualType;

    // Store the new state for the next check.
    areaInspectorLifecycleRef.current = {
      hydrated: preferencesHydrated,
      paneId: activePaneId,
      visualType: activePaneVisualType,
    };

    // Do nothing until preferences are loaded, or when nothing relevant changed.
    if (
      !preferencesHydrated
      || (!paneChanged && !hydrationCompleted && !visualTypeChanged && !pendingForActivePane)
    ) {
      return;
    }

    // The chart is Area: make sure the crosshair is on.
    if (activePaneVisualType === 'area') {
      // The user already chose the crosshair by hand: leave it alone.
      const manualCrosshairAlreadyActive =
        activeTool === CHART_CROSSHAIR_TOOL
        && areaAutoInspectorOwnerPaneIdRef.current === null;

      if (manualCrosshairAlreadyActive) {
        // After a pane switch the old pane's tool will be released soon; mark this pane so the
        // Area crosshair is turned on once that happened.
        if (
          paneChanged
          && shouldReleaseChartWindowOwnedAction(
            chartDrawingToolOwnerPaneIdRef.current,
            activePaneId,
          )
        ) {
          // The later pane-ownership layout effect releases this old pane's
          // manual tool. Re-arm Area only after that release has committed.
          pendingAreaAutoInspectorPaneIdRef.current = activePaneId;
        } else {
          pendingAreaAutoInspectorPaneIdRef.current = null;
        }

        return;
      }

      // The automatic crosshair is already on for this pane.
      if (
        activeTool === CHART_CROSSHAIR_TOOL
        && areaAutoInspectorOwnerPaneIdRef.current === activePaneId
      ) {
        pendingAreaAutoInspectorPaneIdRef.current = null;
        return;
      }

      // Turn on the automatic crosshair.
      pendingAreaAutoInspectorPaneIdRef.current = null;
      handleSetTool(CHART_CROSSHAIR_TOOL, { areaAutoInspector: true });

      return;
    }

    // The chart is not Area. If the automatic crosshair belongs to this pane (or the pane just
    // left), turn it off. A crosshair the user chose by hand stays.
    pendingAreaAutoInspectorPaneIdRef.current = null;
    const autoInspectorOwnerPaneId = areaAutoInspectorOwnerPaneIdRef.current;
    const autoInspectorOwnerIsAffected =
      autoInspectorOwnerPaneId === activePaneId
      || (paneChanged && autoInspectorOwnerPaneId === previous.paneId);

    if (!autoInspectorOwnerIsAffected) {
      return;
    }

    if (activeTool === CHART_CROSSHAIR_TOOL) {
      handleSetTool(CHART_NO_DRAWING_TOOL);
    } else {
      areaAutoInspectorOwnerPaneIdRef.current = null;
    }
  }, [
    activeTool,
    chartVisualType,
    chartWindowVisualPreferences,
    chartWindows.activePane.id,
    handleSetTool,
    preferencesHydrated,
  ]);

  // Deletes all drawings on this chart.
  const handleClearDrawings = useCallback(() => {
    // Stop any drawing tool.
    closeChartTapMenu();
    areaAutoInspectorOwnerPaneIdRef.current = null;
    pendingAreaAutoInspectorPaneIdRef.current = null;
    chartDrawingToolOwnerPaneIdRef.current = null;
    setActiveTool(CHART_NO_DRAWING_TOOL);
    setChartDrawingInputActive(false);

    // Normally an empty drawing list from the chart page is ignored, to protect saved drawings.
    // Here an empty list is expected, so allow it once and reset the sync bookkeeping.
    chartTapMenuVisibleDrawingCountRef.current = 0;
    allowNextEmptyDrawingSyncRef.current = true;
    hasAcceptedNonEmptyWebViewDrawingsRef.current = false;
    lastWebViewDrawingSignatureRef.current = '';
    lastInjectedDrawingSyncRef.current = { signature: '', epoch: -1 };

    // Split mode: clear through the per-pane history (so it can be undone).
    if (applyChartWindowDrawingHistoryAction('clear')) {
      return;
    }

    // Single chart: clear only drawings scoped to the active (symbol, timeframe)
    // so drawings created on other timeframes for this symbol are preserved.
    const remainingDrawings = persistedChartDrawingRecords.filter(
      (record) => !isChartDrawingForWindowContext(record, chartSymbol, chartTimeframe),
    );
    setChartDrawingRecordsForSymbol(chartSymbol, remainingDrawings);
    injectChartScript('clearDrawings();');
  }, [
    applyChartWindowDrawingHistoryAction,
    chartSymbol,
    chartTimeframe,
    closeChartTapMenu,
    injectChartScript,
    persistedChartDrawingRecords,
    setChartDrawingInputActive,
    setChartDrawingRecordsForSymbol,
  ]);

  // Undo the last drawing change: per-pane history in split mode, otherwise the chart page's
  // history.
  const handleUndoDrawing = useCallback(() => {
    closeChartTapMenu();
    allowNextEmptyDrawingSyncRef.current = true;
    if (applyChartWindowDrawingHistoryAction('undo')) {
      lastWebViewDrawingSignatureRef.current = '';
      lastInjectedDrawingSyncRef.current = { signature: '', epoch: -1 };
      return;
    }

    injectChartScript('undoDrawingAction();');
  }, [applyChartWindowDrawingHistoryAction, closeChartTapMenu, injectChartScript]);

  // Redo the last undone drawing change, in the same way.
  const handleRedoDrawing = useCallback(() => {
    closeChartTapMenu();
    allowNextEmptyDrawingSyncRef.current = true;
    if (applyChartWindowDrawingHistoryAction('redo')) {
      lastWebViewDrawingSignatureRef.current = '';
      lastInjectedDrawingSyncRef.current = { signature: '', epoch: -1 };
      return;
    }

    injectChartScript('redoDrawingAction();');
  }, [applyChartWindowDrawingHistoryAction, closeChartTapMenu, injectChartScript]);

  // Turns "stay in drawing mode" on or off (for the target panes and the chart page).
  const handleToggleStickyMode = useCallback(() => {
    closeChartTapMenu();
    const next = !stickyDrawingMode;
    updateChartWindowDrawingControls({ sticky: next });
    setStickyDrawingMode(next);
    injectChartScript(`setStayInDrawingMode(${next});`);
  }, [
    closeChartTapMenu,
    injectChartScript,
    stickyDrawingMode,
    updateChartWindowDrawingControls,
  ]);

  // Turns magnet mode on or off (drawing points snap to candle prices).
  const handleToggleMagnetMode = useCallback(() => {
    closeChartTapMenu();
    const next = !drawingMagnetMode;
    updateChartWindowDrawingControls({ magnet: next });
    setDrawingMagnetMode(next);
    injectChartScript(`setDrawingMagnetMode(${next});`);
  }, [
    closeChartTapMenu,
    drawingMagnetMode,
    injectChartScript,
    updateChartWindowDrawingControls,
  ]);

  // Locks or unlocks all drawings.
  const handleToggleLock = useCallback(() => {
    closeChartTapMenu();
    const next = !chartLockAll;
    setChartLockAll(next);

    // Locking also stops any drawing tool.
    if (next) {
      areaAutoInspectorOwnerPaneIdRef.current = null;
      pendingAreaAutoInspectorPaneIdRef.current = null;
      chartDrawingToolOwnerPaneIdRef.current = null;
      setActiveTool(CHART_NO_DRAWING_TOOL);
      setChartDrawingInputActive(false);
      injectChartScript('setDrawingsLocked(true);');

      return;
    }

    // Unlocking also unlocks drawings that were locked one by one.
    // Unlock All also releases individually locked drawings.
    injectChartScript('unlockAllDrawings();');
  }, [chartLockAll, closeChartTapMenu, injectChartScript, setChartDrawingInputActive]);

  // Hides or shows all drawings.
  const handleToggleHide = useCallback(() => {
    closeChartTapMenu();
    const next = !chartHideAll;
    if (next) {
      chartTapMenuVisibleDrawingCountRef.current = 0;
    }
    setChartHideAll(next);
    injectChartScript(`setDrawingsHidden(${next});`);
  }, [chartHideAll, closeChartTapMenu, injectChartScript]);

  // Resets the zoom. In split mode the command goes to the target panes; the main chart page is
  // told directly only when the active pane is one of them.
  const handleZoomTool = useCallback(() => {
    closeChartTapMenu();
    if (routeChartWindowViewportCommand('resetViewport')) {
      injectChartScript('zoomChart();');
    }
  }, [closeChartTapMenu, injectChartScript, routeChartWindowViewportCommand]);

  // Asks "Delete all drawings?" before deleting.
  const handleRequestDeleteAllDrawings = useCallback(() => {
    closeChartTapMenu();
    Alert.alert(
      t('Delete All Drawings'),
      t('This will permanently remove every drawing from the chart.'),
      [
        { style: 'cancel', text: t('Cancel') },
        { onPress: handleClearDrawings, style: 'destructive', text: t('Delete All') },
      ],
    );
  }, [closeChartTapMenu, handleClearDrawings, t]);

  // "Select" mode is the crosshair tool.
  const handleSelectDrawingMode = useCallback(() => {
    // Crosshair mode is the chart's selection/edit mode: tapping a drawing
    // selects it, dragging edits it, empty taps deselect.
    handleSetTool('crosshair');
  }, [handleSetTool]);

  // Deletes the selected drawing (this may leave an empty list, so allow it once).
  const handleDeleteSelectedDrawing = useCallback(() => {
    closeChartTapMenu();
    allowNextEmptyDrawingSyncRef.current = true;
    injectChartScript('removeSelectedDrawing();');
  }, [closeChartTapMenu, injectChartScript]);

  // Locks or unlocks the selected drawing.
  const handleToggleSelectedDrawingLock = useCallback(() => {
    closeChartTapMenu();
    const next = !(selectedDrawingRecord?.locked === true);
    injectChartScript(`setSelectedDrawingLocked(${next});`);
  }, [closeChartTapMenu, injectChartScript, selectedDrawingRecord]);

  // Hides the selected drawing.
  const handleHideSelectedDrawing = useCallback(() => {
    closeChartTapMenu();
    injectChartScript('setSelectedDrawingHidden(true);');
  }, [closeChartTapMenu, injectChartScript]);

  // Shows all drawings again.
  const handleShowAllDrawings = useCallback(() => {
    closeChartTapMenu();
    setChartHideAll(false);
    injectChartScript('setDrawingsHidden(false);');
  }, [closeChartTapMenu, injectChartScript]);

  // Unlocks all drawings.
  const handleUnlockAllDrawings = useCallback(() => {
    closeChartTapMenu();
    setChartLockAll(false);
    injectChartScript('unlockAllDrawings();');
  }, [closeChartTapMenu, injectChartScript]);

  // Removes the selection.
  const handleDeselectDrawing = useCallback(() => {
    closeChartTapMenu();
    setSelectedDrawingId(null);
    injectChartScript('clearDrawingSelection();');
  }, [closeChartTapMenu, injectChartScript]);

  // Updates an existing drawing in place inside the WebView (preserving selection & undo history)
  // while keeping persisted storage in sync.
  const handleUpdateSelectedDrawing = useCallback(
    (drawingId: string, updated: PersistedChartDrawing) => {
      if (!drawingId) return;
      if (webViewRef.current) {
        injectChartScript(
          `if (typeof updateDrawingById === 'function') { updateDrawingById(${JSON.stringify(drawingId)}, ${JSON.stringify(updated)}); }`,
        );
        return;
      }

      const nextList = drawingRecordsRef.current.map((item) =>
        item.id === drawingId ? updated : item,
      );
      setChartDrawingRecordsForSymbol(chartSymbol, nextList);
    },
    [chartSymbol, injectChartScript, setChartDrawingRecordsForSymbol],
  );

  // Duplicates the currently selected drawing cleanly on the chart.
  const handleDuplicateSelectedDrawing = useCallback(() => {
    closeChartTapMenu();
    injectChartScript(
      'if (typeof duplicateSelectedDrawing === "function") { duplicateSelectedDrawing(); }',
    );
  }, [closeChartTapMenu, injectChartScript]);

  // Opens the text editor modal for a selected Text, Text Level, or Sticker drawing.
  const handleEditSelectedDrawingText = useCallback(
    (drawing: PersistedChartDrawing) => {
      closeChartTapMenu();
      setTextLevelEditRequest({
        recordId: drawing.id,
        text:
          drawing.text
          || (drawing.kind === 'smiley'
            ? '😊'
            : drawing.kind === 'text'
              ? 'Text'
              : 'Level'),
      });
    },
    [closeChartTapMenu],
  );

  // Opens the appropriate quick-edit drawer on the floating selection bar.
  const handleRequestDrawingPropertiesPanel = useCallback(
    (drawing?: PersistedChartDrawing | null) => {
      closeChartTapMenu();
      const target = drawing ?? selectedDrawingRecord;
      const panel: ChartDrawingSelectionPanel =
        target && (target.kind === 'prediction' || target.kind === 'shortPosition')
          ? 'position'
          : 'style';
      setDrawingSelectionPanelRequest((previous) => ({
        panel,
        version: previous.version + 1,
      }));
    },
    [closeChartTapMenu, selectedDrawingRecord],
  );

  // Opens a small menu for one drawing (title = the drawing's name): edit properties/text,
  // duplicate, lock/unlock, hide, deselect, or delete.
  // Compact per-drawing menu the engine requests when the user double-taps a
  // drawing on the chart. Dismissing it keeps the drawing unchanged.
  const openSelectedDrawingActionSheet = useCallback(
    (request: { label: string; locked: boolean }) => {
      const canEditText =
        selectedDrawingRecord !== null
        && (
          selectedDrawingRecord.kind === 'text'
          || selectedDrawingRecord.kind === 'textLevel'
          || selectedDrawingRecord.kind === 'smiley'
        );

      // Build the menu items. Each one first closes the menu, then runs its action.
      const actions = dismissBeforeDrawingToolsSelection(
        createSelectedDrawingActionSheetActions({
          dangerIconColor: T.trading.sell.primary,
          iconColor: TEXT_MUTED,
          locked: request.locked,
          onEditProperties: () => handleRequestDrawingPropertiesPanel(selectedDrawingRecord),
          onEditText: canEditText && selectedDrawingRecord
            ? () => handleEditSelectedDrawingText(selectedDrawingRecord)
            : undefined,
          onDuplicate: handleDuplicateSelectedDrawing,
          onDelete: handleDeleteSelectedDrawing,
          onDeselect: handleDeselectDrawing,
          onHide: handleHideSelectedDrawing,
          onToggleLock: () => {
            closeChartTapMenu();
            injectChartScript(`setSelectedDrawingLocked(${!request.locked});`);
          },
        }),
        hideChartActionSheet,
      );

      // Show it in the plain MT5 style, sliding in at once.
      showChartActionSheet({
        actions,
        compactText: true,
        presentation: 'mt5Plain',
        showActionIcons: true,
        instantOpen: true,
        entryMotion: 'mt5Slide',
        runActionAfterClose: false,
        title: request.label,
      });
    },
    [
      TEXT_MUTED,
      T.trading.sell.primary,
      closeChartTapMenu,
      handleDeleteSelectedDrawing,
      handleDeselectDrawing,
      handleDuplicateSelectedDrawing,
      handleEditSelectedDrawingText,
      handleHideSelectedDrawing,
      handleRequestDrawingPropertiesPanel,
      hideChartActionSheet,
      injectChartScript,
      selectedDrawingRecord,
      showChartActionSheet,
    ],
  );

  // Opens the "Drawing Tools" shortcut menu: undo, redo, lock, hide, magnet, sticky, delete and so
  // on. Only when the chart has drawings.
  // Shortcut sheet the engine requests when the user double-taps empty chart
  // space while drawings exist: just the drawing-management commands, with the
  // same handlers and conditional state as the full Drawing Tools sheet.
  const openDrawingQuickActionsSheet = useCallback(() => {
    if (!hasChartDrawings) {
      return;
    }
    if (!hasVisibleChartDrawings) {
      return;
    }

    // Build the menu items from the current drawing state.
    const actions = dismissBeforeDrawingToolsSelection(
      createDrawingQuickActionsSheetActions({
        canRedoDrawing: drawingHistoryState.canRedo,
        canUndoDrawing: drawingHistoryState.canUndo,
        chartHideAll,
        chartLockAll,
        dangerIconColor: T.trading.sell.primary,
        drawingMagnetMode,
        hasDrawings: hasChartDrawings,
        hasHiddenDrawings: hasHiddenChartDrawings,
        hasLockedDrawings: hasLockedChartDrawings,
        hasSelectedDrawing: selectedDrawingId !== null,
        iconColor: TEXT_MUTED,
        onClearDrawings: handleRequestDeleteAllDrawings,
        onDeleteSelectedDrawing: handleDeleteSelectedDrawing,
        onHideSelectedDrawing: handleHideSelectedDrawing,
        onRedoDrawing: handleRedoDrawing,
        onSelectDrawingMode: handleSelectDrawingMode,
        onSelectTool: handleSetTool,
        onShowAllDrawings: handleShowAllDrawings,
        onToggleHide: handleToggleHide,
        onToggleLock: handleToggleLock,
        onToggleMagnetMode: handleToggleMagnetMode,
        onToggleSelectedDrawingLock: handleToggleSelectedDrawingLock,
        onToggleStickyMode: handleToggleStickyMode,
        onUndoDrawing: handleUndoDrawing,
        onUnlockAllDrawings: handleUnlockAllDrawings,
        onZoomTool: handleZoomTool,
        selectedDrawingLocked: selectedDrawingRecord?.locked === true,
        stickyDrawingMode,
      }),
      hideChartActionSheet,
    );

    // Show the menu.
    showChartActionSheet({
      actions,
      compactText: true,
      presentation: 'mt5Plain',
      showActionIcons: true,
      instantOpen: true,
      entryMotion: 'mt5Slide',
      runActionAfterClose: false,
      title: t('Drawing Tools'),
    });
  }, [
    TEXT_MUTED,
    T.trading.sell.primary,
    chartHideAll,
    chartLockAll,
    drawingHistoryState,
    drawingMagnetMode,
    handleDeleteSelectedDrawing,
    handleHideSelectedDrawing,
    handleRedoDrawing,
    handleRequestDeleteAllDrawings,
    handleSelectDrawingMode,
    handleSetTool,
    handleShowAllDrawings,
    handleToggleHide,
    handleToggleLock,
    handleToggleMagnetMode,
    handleToggleSelectedDrawingLock,
    handleToggleStickyMode,
    handleUndoDrawing,
    handleUnlockAllDrawings,
    handleZoomTool,
    hasChartDrawings,
    hasHiddenChartDrawings,
    hasLockedChartDrawings,
    hasVisibleChartDrawings,
    hideChartActionSheet,
    selectedDrawingId,
    selectedDrawingRecord,
    showChartActionSheet,
    stickyDrawingMode,
    t,
  ]);

  // Closes the tap menu. A close right after it opened (within 450 ms) is really the second tap of
  // a double tap, so open the drawing shortcut menu, as a double tap would (single chart only).
  // The radial opens on the FIRST tap of a chart double-tap, and its backdrop
  // then swallows the second tap before the WebView can see it. A dismissal
  // that arrives right after opening therefore IS the double-tap — surface the
  // drawing quick-actions shortcut just like the engine's own path does.
  const handleChartTapMenuDismiss = useCallback(() => {
    const openedAt = chartTapMenuOpenedAtRef.current;
    const openedVisibleDrawingCount = chartTapMenuVisibleDrawingCountRef.current;
    chartTapMenuVisibleDrawingCountRef.current = 0;
    closeChartTapMenu();
    if (
      !chartWindowSplitModeRef.current
      && hasChartDrawings
      && hasVisibleChartDrawings
      && openedVisibleDrawingCount > 0
      && !selectedDrawingId
      && openedAt !== null
      && Date.now() - openedAt <= 450
    ) {
      openDrawingQuickActionsSheet();
    }
  }, [closeChartTapMenu, hasChartDrawings, hasVisibleChartDrawings, openDrawingQuickActionsSheet, selectedDrawingId]);

  // Locks or unlocks moving the chart up and down.
  const handleToggleVerticalScrollingLock = () => {
    closeChartTapMenu();
    const next = !isVerticalScrollingLocked;
    setChartVerticalScrollingLocked(next);
    injectChartScript(`setVerticalScrollingLocked(${next});`);
    if (!next && isChartAutoScaleEnabled) {
      setChartAutoScaleEnabled(false);
      injectChartScript('setChartAutoScaleEnabled(false);');
    }
  };

  // Asks the chart page to scroll to the newest candle.
  const executeScrollToLastBar = useCallback(() => {
    injectChartScript(`
      try {
        if (typeof window.__rtx5ScrollToLastBar === 'function') {
          window.__rtx5ScrollToLastBar();
        } else if (chart && chart.timeScale && typeof chart.timeScale().scrollToRealTime === 'function') {
          chart.timeScale().scrollToRealTime();
        }
      } catch (_) {}
    `);
  }, [injectChartScript]);

  // Tap menu action "scroll to last bar": close the menus, then scroll (in split mode, through the
  // target panes).
  const handleScrollToLastBar = () => {
    runImmediateAction('chart.radial.scrollToLastBar', () => {
      hideActionSheet();
      closeChartTapMenu();
      if (routeChartWindowViewportCommand('scrollToLastBar')) {
        executeScrollToLastBar();
      }
    });
  };

  // Forgets the price range the user set by hand and asks the page to reset the price scale.
  const executeResetVerticalScale = useCallback(() => {
    chartManualPriceScaleRef.current = null;
    injectChartScript(`
      try {
        if (typeof window.__rtx5ResetPriceScale === 'function') {
          window.__rtx5ResetPriceScale();
        }
      } catch (_) {}
    `);
  }, [injectChartScript]);

  // Tap menu action "reset vertical scale".
  const handleResetVerticalScale = () => {
    runImmediateAction('chart.radial.resetVerticalScale', () => {
      hideActionSheet();
      closeChartTapMenu();
      if (routeChartWindowViewportCommand('resetVerticalScale')) {
        executeResetVerticalScale();
      }
    });
  };

  // Turns auto-scale on or off. Turning it on also forgets the price range set by hand.
  const handleToggleChartAutoScale = () => {
    runImmediateAction('chart.radial.toggleAutoScale', () => {
      hideActionSheet();
      closeChartTapMenu();
      const next = !isChartAutoScaleEnabled;
      if (next) {
        chartManualPriceScaleRef.current = null;
      }

      setChartAutoScaleEnabled(next);
      injectChartScript(`setChartAutoScaleEnabled(${next});`);
    });
  };

  // Moves the one-click trading panel to the bottom or back.
  const handleToggleOneClickPanelAtBottom = () => {
    runImmediateAction('chart.radial.toggleOneClickPanelAtBottom', () => {
      hideActionSheet();
      closeChartTapMenu();
      setChartOneClickPanelAtBottom(!chartOneClickPanelAtBottom);
    });
  };

  // Is a display switch on? Switches linked to "show on chart" read that setting instead.
  const getChartDisplayActionEnabled = useCallback(
    (key: keyof ChartDisplaySettings) => {
      const linkedShowOnChartKey = CHART_DISPLAY_TO_SHOW_ON_CHART_KEY[key];
      if (linkedShowOnChartKey) {
        return chartShowOnChart[linkedShowOnChartKey];
      }

      return Boolean(chartDisplay[key]);
    },
    [chartDisplay, chartShowOnChart],
  );

  // Flips a display switch from the menu. A linked "show on chart" setting is flipped too.
  const handleToggleChartDisplayAction = useCallback(
    (key: keyof ChartDisplaySettings) => {
      runImmediateAction(`chart.radial.toggleDisplay.${key}`, () => {
        hideActionSheet();
        closeChartTapMenu();
        const next = !getChartDisplayActionEnabled(key);
        setChartDisplaySetting(key, next);
        const linkedShowOnChartKey = CHART_DISPLAY_TO_SHOW_ON_CHART_KEY[key];
        if (linkedShowOnChartKey) {
          setChartShowOnChartItem(linkedShowOnChartKey, next);
        }
      });
    },
    [
      closeChartTapMenu,
      getChartDisplayActionEnabled,
      hideActionSheet,
      setChartDisplaySetting,
      setChartShowOnChartItem,
    ],
  );

  // Is the "movable header" option on?
  // ── Movable symbol/OHLC header (3-dot menu opt-in) ──────────────────
  // Trade markers near the top of the chart can sit under the symbol
  // dropdown + OHLC readout. With the option enabled, holding the header
  // for a moment arms a drag so the trader can park it anywhere inside
  // the chart viewport. A plain tap still opens the symbol picker.
  const isSymbolHeaderMovable = chartDisplay.movableSymbolHeader === true;

  // Header drag state: UI-thread Reanimated shared values drive GPU transform +
  // opacity/scale with zero JS-thread per-move setState calls. Final resting offset
  // is committed once via `runOnJS` on gesture end.
  const symbolHeaderDragX = useSharedValue(0);
  const symbolHeaderDragY = useSharedValue(0);
  const symbolHeaderDragOriginX = useSharedValue(0);
  const symbolHeaderDragOriginY = useSharedValue(0);
  const symbolHeaderDragArmedShared = useSharedValue(0);
  const symbolHeaderMinXShared = useSharedValue(-100000);
  const symbolHeaderMaxXShared = useSharedValue(100000);
  const symbolHeaderMinYShared = useSharedValue(-100000);
  const symbolHeaderMaxYShared = useSharedValue(100000);
  const chartSymbolHeaderOffsetRef = useRef({ x: 0, y: 0 });
  const chartSymbolHeaderDragArmedRef = useRef(false);
  const chartSymbolHeaderSizeRef = useRef({ width: 0, height: 0 });
  const [chartSymbolHeaderHeight, setChartSymbolHeaderHeight] = useState(0);
  const chartSymbolHeaderTapSuppressUntilRef = useRef(0);

  // Hold the header for 0.55 s to start a drag. The header's normal spot is 8 px from the left and
  // 16 px from the top.
  const CHART_SYMBOL_HEADER_HOLD_MS = 550;
  const CHART_SYMBOL_HEADER_BASE_LEFT = 8;
  const CHART_SYMBOL_HEADER_BASE_TOP = 16;

  // Keeps the UI-thread clamp bounds synced with viewport & header measurements.
  const syncChartSymbolHeaderDragBounds = useCallback(() => {
    const bounds = chartTapMenuBoundsRef.current;
    const size = chartSymbolHeaderSizeRef.current;

    if (bounds.width > 0 && size.width > 0) {
      const minX = -CHART_SYMBOL_HEADER_BASE_LEFT;
      const maxX = Math.max(minX, bounds.width - size.width - CHART_SYMBOL_HEADER_BASE_LEFT);
      symbolHeaderMinXShared.value = minX;
      symbolHeaderMaxXShared.value = maxX;
      const clampedX = Math.min(maxX, Math.max(minX, chartSymbolHeaderOffsetRef.current.x));
      if (clampedX !== chartSymbolHeaderOffsetRef.current.x) {
        chartSymbolHeaderOffsetRef.current = { ...chartSymbolHeaderOffsetRef.current, x: clampedX };
        symbolHeaderDragX.value = clampedX;
      }
    } else {
      symbolHeaderMinXShared.value = -100000;
      symbolHeaderMaxXShared.value = 100000;
    }

    if (bounds.height > 0 && size.height > 0) {
      const minY = -CHART_SYMBOL_HEADER_BASE_TOP;
      const maxY = Math.max(minY, bounds.height - size.height - CHART_SYMBOL_HEADER_BASE_TOP);
      symbolHeaderMinYShared.value = minY;
      symbolHeaderMaxYShared.value = maxY;
      const clampedY = Math.min(maxY, Math.max(minY, chartSymbolHeaderOffsetRef.current.y));
      if (clampedY !== chartSymbolHeaderOffsetRef.current.y) {
        chartSymbolHeaderOffsetRef.current = { ...chartSymbolHeaderOffsetRef.current, y: clampedY };
        symbolHeaderDragY.value = clampedY;
      }
    } else {
      symbolHeaderMinYShared.value = -100000;
      symbolHeaderMaxYShared.value = 100000;
    }
  }, [
    symbolHeaderDragX,
    symbolHeaderDragY,
    symbolHeaderMaxXShared,
    symbolHeaderMaxYShared,
    symbolHeaderMinXShared,
    symbolHeaderMinYShared,
  ]);

  // Commits the final resting drag offset once on gesture end (never per move)
  // and suppresses the trailing tap event so releasing a drag never opens the picker.
  const commitChartSymbolHeaderDragOffset = useCallback((finalX: number, finalY: number) => {
    chartSymbolHeaderOffsetRef.current = { x: finalX, y: finalY };
    chartSymbolHeaderTapSuppressUntilRef.current = Date.now() + 400;
    chartSymbolHeaderDragArmedRef.current = false;
  }, []);

  const markChartSymbolHeaderDragArmed = useCallback(() => {
    chartSymbolHeaderDragArmedRef.current = true;
  }, []);

  const markChartSymbolHeaderDragEnded = useCallback(() => {
    if (chartSymbolHeaderDragArmedRef.current) {
      chartSymbolHeaderTapSuppressUntilRef.current = Date.now() + 400;
    }
    chartSymbolHeaderDragArmedRef.current = false;
  }, []);

  // The option was turned off: end any drag and put the header back in its corner.
  useEffect(() => {
    if (!isSymbolHeaderMovable) {
      // Disabling the option parks the header back at its default corner.
      chartSymbolHeaderDragArmedRef.current = false;
      chartSymbolHeaderOffsetRef.current = { x: 0, y: 0 };
      symbolHeaderDragArmedShared.value = 0;
      symbolHeaderDragX.value = 0;
      symbolHeaderDragY.value = 0;
    } else {
      syncChartSymbolHeaderDragBounds();
    }
  }, [
    isSymbolHeaderMovable,
    symbolHeaderDragArmedShared,
    symbolHeaderDragX,
    symbolHeaderDragY,
    syncChartSymbolHeaderDragBounds,
  ]);

  // UI-thread Reanimated gesture: long-press arms the drag (purely visual cue,
  // honoring the chart no-device-vibration contract), finger movement updates
  // GPU translateX/translateY at 60/120fps, and final offset commits once via runOnJS.
  const chartSymbolHeaderDragGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(isSymbolHeaderMovable)
        .activateAfterLongPress(CHART_SYMBOL_HEADER_HOLD_MS)
        .onStart(() => {
          'worklet';
          symbolHeaderDragArmedShared.value = 1;
          symbolHeaderDragOriginX.value = symbolHeaderDragX.value;
          symbolHeaderDragOriginY.value = symbolHeaderDragY.value;
          runOnJS(markChartSymbolHeaderDragArmed)();
        })
        .onUpdate((event) => {
          'worklet';
          symbolHeaderDragX.value = clampSymbolHeaderAxisWorklet(
            symbolHeaderDragOriginX.value + event.translationX,
            symbolHeaderMinXShared.value,
            symbolHeaderMaxXShared.value,
          );
          symbolHeaderDragY.value = clampSymbolHeaderAxisWorklet(
            symbolHeaderDragOriginY.value + event.translationY,
            symbolHeaderMinYShared.value,
            symbolHeaderMaxYShared.value,
          );
        })
        .onEnd(() => {
          'worklet';
          runOnJS(commitChartSymbolHeaderDragOffset)(
            symbolHeaderDragX.value,
            symbolHeaderDragY.value,
          );
        })
        .onFinalize(() => {
          'worklet';
          if (symbolHeaderDragArmedShared.value !== 0) {
            symbolHeaderDragArmedShared.value = 0;
            runOnJS(markChartSymbolHeaderDragEnded)();
          }
        }),
    [
      commitChartSymbolHeaderDragOffset,
      isSymbolHeaderMovable,
      markChartSymbolHeaderDragArmed,
      markChartSymbolHeaderDragEnded,
      symbolHeaderDragArmedShared,
      symbolHeaderDragOriginX,
      symbolHeaderDragOriginY,
      symbolHeaderDragX,
      symbolHeaderDragY,
      symbolHeaderMaxXShared,
      symbolHeaderMaxYShared,
      symbolHeaderMinXShared,
      symbolHeaderMinYShared,
    ],
  );

  const chartSymbolHeaderAnimatedStyle = useAnimatedStyle(() => {
    'worklet';
    const armed = symbolHeaderDragArmedShared.value === 1;
    return {
      opacity: armed ? 0.75 : 1,
      transform: [
        { translateX: symbolHeaderDragX.value },
        { translateY: symbolHeaderDragY.value },
        { scale: armed ? 1.04 : 1 },
      ],
    };
  });

  // Finger lifted from the header button (kept as a lightweight no-op cleanup
  // hook now that RNGH owns the long-press/drag lifecycle on the UI thread).
  const handleChartSymbolHeaderPressOut = useCallback(() => {
    if (chartSymbolHeaderDragArmedRef.current) {
      markChartSymbolHeaderDragEnded();
    }
  }, [markChartSymbolHeaderDragEnded]);

  // The sheet's push-down distance for each state (expanded, collapsed, hidden).
  const resolveChartTradeSheetTranslateY = useCallback(
    (mode: 'hidden' | 'collapsed' | 'expanded') => {
      if (mode === 'expanded') {
        return chartTradeSheetExpandedTranslateY;
      }

      if (mode === 'collapsed') {
        return chartTradeSheetCollapsedTranslateY;
      }

      return chartTradeSheetHiddenTranslateY;
    },
    [
      chartTradeSheetCollapsedTranslateY,
      chartTradeSheetExpandedTranslateY,
      chartTradeSheetHiddenTranslateY,
    ],
  );

  // Keep latest trade-sheet visibility & input-focus flags in a ref so focusing/blurring
  // inputs or opening/closing the trade sheet does not recreate `finalizeChartTradeSheetHide`,
  // `snapTradeSheet`, or `chartTradeSheetDragGesture` Reanimated worklets (`RetainingSerializableStore` churn).
  const chartTradeSheetFocusStateRef = useRef({
    showChartTradeSheet,
    chartTradeCommentFocused,
    chartTradeVolumeInputFocused,
  });
  chartTradeSheetFocusStateRef.current.showChartTradeSheet = showChartTradeSheet;
  chartTradeSheetFocusStateRef.current.chartTradeCommentFocused = chartTradeCommentFocused;
  chartTradeSheetFocusStateRef.current.chartTradeVolumeInputFocused = chartTradeVolumeInputFocused;

  // Puts the trade sheet fully away: off screen, mode "hidden", not shown. The next open starts
  // from the collapsed position. Also clears any focused trade-sheet input state and dismisses a
  // lingering iOS/Android keyboard when the footer lot editor is not active.
  const finalizeChartTradeSheetHide = useCallback(() => {
    chartTradeSheetLastVisibleOffsetRef.current = chartTradeSheetCollapsedTranslateY;
    chartTradeSheetDragStartY.value = chartTradeSheetCollapsedTranslateY;
    chartTradeSheetTranslateY.value = chartTradeSheetHiddenTranslateY;
    chartTradeCommentSubmitIntentRef.current = false;
    setChartTradeCommentFocused(false);
    setChartTradeVolumeInputFocused(false);
    const focusState = chartTradeSheetFocusStateRef.current;
    if (
      !footerLotEditorActiveRef.current &&
      (focusState.showChartTradeSheet ||
        focusState.chartTradeCommentFocused ||
        focusState.chartTradeVolumeInputFocused)
    ) {
      Keyboard.dismiss();
    }
    setChartTradeSheetMode('hidden');
    setShowChartTradeSheet(false);
  }, [
    chartTradeSheetCollapsedTranslateY,
    chartTradeSheetDragStartY,
    chartTradeSheetHiddenTranslateY,
    chartTradeSheetLastVisibleOffsetRef,
    chartTradeSheetTranslateY,
  ]);

  // After a drag, store where the sheet stopped. Near the collapsed position counts as
  // "collapsed", anything higher as "expanded".
  const commitChartTradeSheetOffset = useCallback((offset: number) => {
    chartTradeSheetLastVisibleOffsetRef.current = offset;
    setChartTradeSheetMode(offset >= chartTradeSheetCollapsedTranslateY - 12 ? 'collapsed' : 'expanded');
  }, [chartTradeSheetCollapsedTranslateY]);

  // Moves the trade sheet to a state: hidden, collapsed or expanded.
  const snapTradeSheet = useCallback((mode: 'hidden' | 'collapsed' | 'expanded', instant = false) => {
    const target = resolveChartTradeSheetTranslateY(mode);
    chartTradeSheetDragStartY.value = target;
    const isSheetCurrentlyShown = chartTradeSheetFocusStateRef.current.showChartTradeSheet;

    // Instant (toolbar taps): jump straight to the final place with no animation.
    // Toolbar taps reveal the pre-mounted panel at its final position in the
    // same turn. Dragging and the expand control retain their existing motion.
    if (instant) {
      chartTradeSheetTranslateY.value = target;
      if (mode === 'hidden') {
        finalizeChartTradeSheetHide();
      } else {
        chartTradeSheetLastVisibleOffsetRef.current = target;
        setChartTradeSheetMode(mode);
        setShowChartTradeSheet(true);
      }

      return;
    }

    // Hide with a short slide (0.18 s). If the sheet is not shown anyway, just finish at once.
    if (mode === 'hidden') {
      if (!isSheetCurrentlyShown) {
        finalizeChartTradeSheetHide();
        return;
      }

      // When the slide ends, finish hiding. runOnJS calls back from the animation thread into the
      // normal JavaScript thread.
      chartTradeSheetTranslateY.value = withTiming(target, { duration: 180 }, (finished) => {
        if (finished) {
          runOnJS(finalizeChartTradeSheetHide)();
        }
      });

      return;
    }

    // Opening: the sheet is already built while the chart is focused, so just make it visible
    // below the screen, then let it spring up.
    // Sheet is pre-mounted while Chart is focused — opening only flips
    // visibility + spring. Avoid an extra rAF so SL/TP lands in the press turn.
    if (!isSheetCurrentlyShown) {
      chartTradeSheetTranslateY.value = chartTradeSheetHiddenTranslateY;
      setShowChartTradeSheet(true);
    }

    // Spring animation to the target without overshoot.
    chartTradeSheetLastVisibleOffsetRef.current = target;
    setChartTradeSheetMode(mode);
    chartTradeSheetTranslateY.value = withSpring(target, {
      damping: 26,
      stiffness: 280,
      mass: 0.72,
      overshootClamping: true,
    });
  }, [
    chartTradeSheetDragStartY,
    chartTradeSheetHiddenTranslateY,
    chartTradeSheetLastVisibleOffsetRef,
    chartTradeSheetTranslateY,
    finalizeChartTradeSheetHide,
    resolveChartTradeSheetTranslateY,
  ]);

  // Entry price for an order type: the default pending price, or the ask for a buy and the bid for
  // a sell. Prefer the imperative `chartLiveQuoteRef` so opening drafts never see a stale quote.
  const resolveChartTradeEntryPrice = useCallback((orderType: ChartOrderType) => {
    if (isPendingChartOrderType(orderType)) {
      return resolveDefaultPendingPrice(orderType);
    }

    const side = getChartOrderSide(orderType);
    const liveQuote = chartLiveQuoteRef.current;
    const liveSidePrice =
      hasLiveQuoteFeedData(liveQuote)
        ? Number(side === 'buy' ? liveQuote?.ask : liveQuote?.bid)
        : NaN;
    const fallbackSidePrice = side === 'buy' ? chartAsk : chartBid;
    const resolvedPrice =
      Number.isFinite(liveSidePrice) && liveSidePrice > 0 ? liveSidePrice : fallbackSidePrice;
    return roundTradePrice(resolvedPrice);
  }, [chartAsk, chartBid, resolveDefaultPendingPrice, roundTradePrice]);

  // Fills the trade sheet with fresh prices for an order type: entry price, stop-limit price, SL,
  // TP, expiration and comment.
  const resetChartTradePanelLevels = useCallback((
    orderType: ChartOrderType = chartTradeOrderType,
    options: Readonly<{
      enableProtectionDrafts?: boolean;
      positionTargetOverride?: typeof chartTradePositionStopTarget;
    }> = {},
  ) => {
    // The position being edited: the one passed in, none for pending orders, else the selected
    // one.
    const positionTarget = options.positionTargetOverride !== undefined
      ? options.positionTargetOverride
      : isPendingChartOrderType(orderType)
        ? null
        : resolveSingleChartPositionStopTarget();

    // Use the position's side and live closing price (Bid for BUY, Ask for SELL), falling back to open price.
    const side = positionTarget?.side ?? getChartOrderSide(orderType);
    const liveQuote = chartLiveQuoteRef.current;
    const positionLiveClosePrice = positionTarget
      ? Number(positionTarget.side === 'buy' ? liveQuote?.bid : liveQuote?.ask)
      : NaN;
    const entryPrice = positionTarget
      ? roundTradePrice(
        Number.isFinite(positionLiveClosePrice) && positionLiveClosePrice > 0
          ? positionLiveClosePrice
          : Number(positionTarget.openPrice),
      )
      : resolveChartTradeEntryPrice(orderType);

    // Does the position already have an SL or TP?
    const positionSl = Number(positionTarget?.sl);
    const positionTp = Number(positionTarget?.tp);
    const hasPositionSl = Number.isFinite(positionSl) && positionSl > 0;
    const hasPositionTp = Number.isFinite(positionTp) && positionTp > 0;

    // SL/TP drafts can only be turned on for market orders, and only when asked.
    const pending = isPendingChartOrderType(orderType);
    const enableProtectionDrafts = !pending && options.enableProtectionDrafts === true;
    setChartTradePrice(entryPrice);
    setChartTradeStopLimitPrice(
      resolveDefaultStopLimitPrice(orderType, entryPrice, chartStopLimitOffset, roundTradePrice),
    );

    // SL and TP are on when asked for or when the position has them. Their prices are the
    // position's values, or a visible starting distance from the entry. Pending orders start with
    // none.
    setChartTradeSlEnabled(enableProtectionDrafts || hasPositionSl);
    setChartTradeTpEnabled(enableProtectionDrafts || hasPositionTp);
    setChartTradeSlPrice(pending ? 0 : hasPositionSl ? roundTradePrice(positionSl) : resolveChartVisibleStopPreviewPrice('sl', entryPrice, side));
    setChartTradeTpPrice(pending ? 0 : hasPositionTp ? roundTradePrice(positionTp) : resolveChartVisibleStopPreviewPrice('tp', entryPrice, side));

    // Pending orders start as "good till cancelled" with no end date. The comment is cleared.
    if (pending) { setChartPendingTimeInForce('GTC'); setChartPendingExpiry(null); }
    setChartTradeComment('');
    setChartTradeCommentFocused(false);
  }, [
    chartStopLimitOffset,
    chartStopOffset,
    chartTradeOrderType,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
  ]);

  // The SL/TP toolbar button. The first tap opens the compact trade panel; a second tap closes it.
  const activateDirectChartProtection = useCallback(() => {
    const orderType: ChartOrderType = 'Market Execution';
    const nextSheetMode = resolveChartSltpToolbarTapMode(showChartTradeSheet);

    // Second tap: close the panel, the tap menu and the lot editor, and hide the keyboard.
    if (nextSheetMode === 'hidden') {
      snapTradeSheet(nextSheetMode, true);
      closeChartTapMenu();
      setFooterLotPickerMode(null);
      if (footerLotEditorFocused || footerLotEditorActiveRef.current || pendingAndroidCloseDraftRef.current !== null) {
        finishFooterLotEditor();
      } else {
        setFooterLotEditorOpening(false);
      }

      Keyboard.dismiss();

      return;
    }

    // The panel was last used for a pending order: start a new Buy Limit draft.
    // Reopening a pending panel starts a fresh Buy Limit draft at the visible
    // chart center. A hidden Market Execution protection draft keeps its own
    // lifecycle and any SL/TP levels that the user already enabled.
    if (isPendingChartOrderType(chartTradeOrderType)) {
      setChartTradeOrderType('Buy Limit');
      resetChartTradePanelLevels('Buy Limit', {
        enableProtectionDrafts: false,
        positionTargetOverride: null,
      });

      // No SL/TP draft yet: start a new one for a market order. It never attaches to an existing
      // position, and no line appears until the user taps the SL or TP chip.
    } else if (!chartDirectProtectionActive) {
      // New market protection must never guess an existing same-symbol ticket
      // or create a guide before the user explicitly taps the SL or TP chip.
      const draftId = createChartProtectionDraftId(
        chartTradeDisplayQuoteScopeKey,
      );

      chartProtectionDraftIdRef.current = draftId;
      chartProtectionAwaitingTicketRef.current = null;
      captureChartProtectionDraftBaseline(draftId);
      setChartTradeOrderType(orderType);
      setSelectedChartPositionTicket(null);
      setInvalidatedChartPositionSymbol(null);
      resetChartTradePanelLevels(orderType, {
        enableProtectionDrafts: false,
        positionTargetOverride: null,
      });

      // Make sure SL/TP lines are shown on the chart.
      setChartShowOnChartItem('slTpLevels', true);
      setChartDirectProtectionActive(true);
    }

    // Show the panel at once.
    // Match MT5: first tap shows the compact panel over the app tab bar. A
    // second toolbar tap follows the early branch above and closes it.
    snapTradeSheet(nextSheetMode, true);

    // Cleanup that can wait one frame: close the tap menu, the lot picker and editor, and the
    // keyboard.
    const finalizeActivationWork = () => {
      closeChartTapMenu();
      setFooterLotPickerMode(null);
      if (footerLotEditorFocused || footerLotEditorActiveRef.current || pendingAndroidCloseDraftRef.current !== null) {
        finishFooterLotEditor();
      } else {
        setFooterLotEditorOpening(false);
      }

      Keyboard.dismiss();
    };

    // Run it on the next frame, so the panel appears first. Without frames, run it right after.
    if (typeof globalThis.requestAnimationFrame === 'function') {
      globalThis.requestAnimationFrame(finalizeActivationWork);
    } else {
      setTimeout(finalizeActivationWork, 0);
    }
  }, [
    chartDirectProtectionActive,
    chartTradeOrderType,
    chartTradeDisplayQuoteScopeKey,
    captureChartProtectionDraftBaseline,
    closeChartTapMenu,
    finishFooterLotEditor,
    footerLotEditorFocused,
    resetChartTradePanelLevels,
    setChartShowOnChartItem,
    showChartTradeSheet,
    snapTradeSheet,
  ]);

  // Toolbar handler for the SL/TP button.
  const handleActivateDirectChartProtection = useCallback((
    confirmation: ChartWindowToolbarTargetConfirmation,
  ) => {
    // Not logged in (for example just logged out): do nothing.
    // A retained toolbar callback must also respect logout before the UI paints.
    if (!hasTradingSession()) return;

    // Remember which split pane owns this action.
    chartDirectProtectionOwnerPaneIdRef.current =
      resolveChartWindowCommandOwnerPaneId(confirmation);
    runImmediateAction('chart.sltp.direct', () => {
      // The server does not support the trade panel yet: do nothing.
      // The panel provides pending entry independently of market SL/TP. It
      // reopens pending drafts or starts market protection without targeting
      // an existing same-symbol position; each trade action keeps its guard.
      if (isChartTradePanelBackendLocked()) {
        return;
      }

      activateDirectChartProtection();
    });
  }, [activateDirectChartProtection]);


  // The user picked an order type tab in the trade sheet (Market Execution, Buy Limit, Sell Stop
  // ...). runImmediateAction runs the work at once and records how fast it was.
  const handleChartTradeOrderTypeSelect = useCallback((orderType: ChartOrderType) => {
    runImmediateAction(`chart.tradeSheet.orderType.${orderType}`, () => {
      // The server does not support this order type yet: ignore the tap.
      // Draft selection is independent from backend placement availability.
      if (isPendingOrderTypeBackendLocked(orderType)) {
        return;
      }

      // Tapping the already chosen Market tab during an SL/TP draft does nothing, so an open
      // position cannot take over the new-order draft.
      // Market Execution is already the active context for the toolbar SL/TP
      // flow. Treat a tap on that selected tab as a no-op so an existing
      // same-symbol position cannot take over the new-order draft.
      if (chartDirectProtectionActive && orderType === 'Market Execution') {
        return;
      }

      // End any SL/TP draft and switch the type.
      clearChartDirectProtectionDraft();
      setChartTradeOrderType(orderType);

      // Fill in fresh prices: entry, stop-limit, and starting SL and TP.
      const side = getChartOrderSide(orderType);
      const nextEntry = resolveChartTradeEntryPrice(orderType);
      setChartTradePrice(nextEntry);
      setChartTradeStopLimitPrice(
        resolveDefaultStopLimitPrice(orderType, nextEntry, chartStopLimitOffset, roundTradePrice),
      );

      setChartTradeSlPrice(resolveChartVisibleStopPreviewPrice('sl', nextEntry, side));
      setChartTradeTpPrice(resolveChartVisibleStopPreviewPrice('tp', nextEntry, side));

      // Pending orders start with SL and TP off and "good till cancelled".
      if (isPendingChartOrderType(orderType)) {
        setChartTradeSlEnabled(false); setChartTradeSlPrice(0);
        setChartTradeTpEnabled(false); setChartTradeTpPrice(0);
        setChartPendingTimeInForce('GTC'); setChartPendingExpiry(null);
      }

      // Keep the sheet where it is; only scroll its content back to the top.
      // Don't force-expand on tab switch — keep the sheet at its current
      // snap position so the tabs stay in place and only the content changes.
      // Reset the scroll position so the new tab's content starts at the top.
      chartTradeSheetScrollRef.current?.scrollTo?.({ y: 0, animated: false });
    });
  }, [
    chartDirectProtectionActive,
    clearChartDirectProtectionDraft,
    chartStopLimitOffset,
    chartStopOffset,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    roundTradePrice,
    chartTradeSheetScrollRef,
  ]);

  // Sends new SL and TP prices for an existing open position to the server (after many checks).
  // Returns true when the request was sent (or nothing had to change), false when it was blocked.
  // onSettled runs when the request has finished.
  const commitChartPositionStopLevels = useCallback(
    (
      positionId: string | number,
      requestedSlRaw: number,
      requestedTpRaw: number,
      onSettled?: () => void,
    ) => {
      // A guest without a trading login: the login prompt is shown instead.
      if (requestOrrnnDemoTradeAuth({
        kind: 'position-action',
        symbol: chartSymbol,
        action: 'modify',
      })) {
        return false;
      }

      // The server does not support changing SL/TP yet: show "coming soon".
      if (isExistingPositionModifyBackendLocked()) {
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: SLTP_COMING_SOON_TITLE,
          message: getActiveSltpUnavailableMessage(),
        });

        return false;
      }

      // No fresh live price: block the change, log it, and tell the user.
      const chartLiveQuote = chartLiveQuoteRef.current;
      const quoteAvailability = resolveSessionQuoteActionAvailability(chartLiveQuote, Date.now());
      if (!quoteAvailability.allowed) {
        recordBlockedPriceAction('chart_native_price_action', quoteAvailability);
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: 'Market Data Unavailable',
          message: quoteActionBlockMessage(quoteAvailability),
        });

        return false;
      }

      // Take a snapshot of the current login session. If the user switches account later, the
      // answer to this request is ignored.
      const sessionCapture = captureActiveBrokerSession();
      if (!sessionCapture) {
        return false;
      }

      const modifySessionKey = captureModifyPositionSessionKey();
      if (!modifySessionKey) {
        return false;
      }

      const isModifySessionCurrent = () =>
        isModifyPositionSessionKeyCurrent(modifySessionKey);

      // Bad or zero values mean "no SL" or "no TP".
      const requestedSlCandidate =
        Number.isFinite(requestedSlRaw) && requestedSlRaw > 0 ? requestedSlRaw : 0;
      const requestedTpCandidate =
        Number.isFinite(requestedTpRaw) && requestedTpRaw > 0 ? requestedTpRaw : 0;

      // Find the position in the newest list.
      const positionKey = String(positionId);
      const latestPositions = usePositionsState.getState().positions;
      const position = latestPositions.find((item) => String(item.id) === positionKey);

      // The position is gone (closed): show an error.
      if (!position) {
        const feedback = createFrontendTradingError(
          'Position Not Found',
          'The selected position is no longer open. Refresh positions and try again.',
        );

        setTradeFeedback({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return false;
      }

      // The server asked to wait before trying again for this ticket.
      const ticketMutationState = getModifyPositionTicketState(position.id);
      if ((ticketMutationState.retryAfterUntil ?? 0) > Date.now()) {
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: 'Rate Limited',
          message: 'Wait for the broker retry period before submitting again.',
        });

        return false;
      }

      // The position's current SL and TP (0 = none).
      const previousSl = Number(position.sl) > 0 ? Number(position.sl) : 0;
      const previousTp = Number(position.tp) > 0 ? Number(position.tp) : 0;

      // A new SL/TP price needs the broker's tick size to round it. Without it, refuse.
      if (
        !chartProtectionTickSize &&
        (
          (requestedSlCandidate > 0 && requestedSlCandidate !== previousSl) ||
          (requestedTpCandidate > 0 && requestedTpCandidate !== previousTp)
        )
      ) {
        const feedback = createFrontendTradingError(
          'Instrument Data Unavailable',
          'A positive broker tick size is required before setting a new SL/TP price.',
        );

        setTradeFeedback({
          visible: true,
          type: 'error',
          title: feedback.title,
          message: feedback.message,
        });

        return false;
      }

      // Check the levels against the price the position would close at: bid for a buy, ask for a
      // sell. Backend rules_modify.go validates open-position SL/TP strictly against this live
      // price (allowing both BUY SL above entry when Bid > entry and SELL SL below entry when Ask < entry).
      const validationReferencePrice = position.side === 'buy'
        ? quoteAvailability.bid
        : quoteAvailability.ask;

      // Snap proposed SL/TP to tick size, rounding outward away from live Bid/Ask when a valid
      // drag near market price would otherwise round onto validationReferencePrice.
      const snapPositionStopOutward = (candidate: number, previous: number, role: 'sl' | 'tp'): number => {
        if (!(candidate > 0)) return 0;
        if (!chartProtectionTickSize) return previous;
        const snapped = roundTradePrice(candidate);
        const mustStayBelow = (position.side === 'buy') === (role === 'sl');
        if (mustStayBelow && candidate < validationReferencePrice && snapped >= validationReferencePrice) {
          return roundTradePrice(validationReferencePrice - chartProtectionTickSize);
        }
        if (!mustStayBelow && candidate > validationReferencePrice && snapped <= validationReferencePrice) {
          return roundTradePrice(validationReferencePrice + chartProtectionTickSize);
        }
        return snapped;
      };

      const requestedSl = snapPositionStopOutward(requestedSlCandidate, previousSl, 'sl');
      const requestedTp = snapPositionStopOutward(requestedTpCandidate, previousTp, 'tp');

      // Broker rules: the minimum distance from the price (stops level) and the "frozen" zone near
      // the price where changes are not allowed (freeze level). Take the first error.
      const brokerLevelError = (['sl', 'tp'] as const).map(role => validatePositionLevelChange({
        side: position.side, role, proposed: role === 'sl' ? requestedSl : requestedTp,
        previous: role === 'sl' ? previousSl : previousTp, marketPrice: validationReferencePrice,
        tickSize: chartProtectionTickSize ?? 0, point: chartInstrumentMeta?.point,
        stopsLevel: chartInstrumentMeta?.stopsLevel, freezeLevel: chartInstrumentMeta?.freezeLevel,
      })).find(Boolean);

      if (brokerLevelError) {
        setTradeFeedback({ visible: true, type: 'error', title: 'Invalid SL/TP', message: brokerLevelError });
        return false;
      }

      // Side rules: for a buy the SL must be below and the TP above the price; the opposite for a
      // sell.
      const validation = validateChartTradeProtectionLevels({
        side: position.side,
        entryPrice: validationReferencePrice,
        slEnabled: requestedSl > 0,
        slPrice: requestedSl,
        tpEnabled: requestedTp > 0,
        tpPrice: requestedTp,
        pointSize: chartProtectionTickSize ?? 0,
      });

      if (!validation.valid) {
        const feedback = createFrontendTradingError('Invalid SL/TP', validation.message);
        setTradeFeedback({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side: position.side });
        return false;
      }

      // Investor (read-only) logins may not change SL/TP: show the centered User Password popup.
      if (blockInvestorTradeAction()) {
        return false;
      }

      // The position must belong to the account that is logged in now.
      if (
        !accountLogin ||
        String(accountLogin) !== sessionCapture.session.accountLogin ||
        !isModifySessionCurrent()
      ) {
        const feedback = createFrontendTradingError(
          'Sign In Required',
          'The selected position does not belong to the active broker session.',
        );

        setTradeFeedback({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return false;
      }

      // Nothing changed: report success without asking the server.
      if (requestedSl === previousSl && requestedTp === previousTp) {
        onSettled?.();
        return true;
      }

      // Send the change. A failure while sending shows the error.
      let submission: ReturnType<typeof submitModifyPosition>;
      try {
        submission = submitModifyPosition({
          ticket: position.id,
          symbol: position.symbol,
          accountLogin: sessionCapture.session.accountLogin,
          request: {
            price_sl: requestedSl,
            price_tp: requestedTp,
          },
        });
      } catch (error) {
        const feedback = classifyTradingError(error, { action: 'modify-position' });
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: feedback.title,
          message: feedback.message,
        });

        return false;
      }

      // Handle the server's final answer (ignored if the user switched account meanwhile).
      void submission
        .then((result) => {
          if (!isModifySessionCurrent()) {
            return;
          }

          // Saved: refresh the account summary.
          if (result.status === 'saved') {
            void refetchAccountSummary();
            return;
          }

          // A newer change replaced this one, or the session changed: say nothing.
          if (result.status === 'superseded' || result.status === 'session_changed') {
            return;
          }

          // The server refused: show its reason.
          if (result.status === 'rejected' && result.error) {
            const feedback = classifyTradingError(result.error, { action: 'modify-position' });
            setTradeFeedback({
              visible: true,
              type: 'error',
              title: feedback.title,
              message: feedback.message,
            });

            return;
          }

          // Other outcomes: position gone, changed on another device, wait required, or unknown
          // result.
          const message = result.status === 'position_unavailable'
            ? 'The selected position is no longer available in the latest broker position list.'
            : result.status === 'changed_elsewhere'
              ? 'The latest broker position has different SL/TP values. Those newer observed values were kept.'
              : result.status === 'rate_limited'
                ? 'Wait for the broker retry period before submitting again.'
                : 'The final SL/TP outcome is unknown. The app reconciled the position and did not retry automatically.';

          setTradeFeedback({
            visible: true,
            type: 'error',
            title: result.status === 'changed_elsewhere' ? 'Position Changed' : 'SL/TP Not Confirmed',
            message,
          });
        })

        // Always tell the caller the request has finished.
        .finally(() => {
          if (isModifySessionCurrent()) {
            onSettled?.();
          }
        });

      return true;
    },
    [
      accountLogin,
      chartProtectionTickSize,
      chartInstrumentMeta,
      chartSymbol,
      refetchAccountSummary,
      roundTradePrice,
    ],
  );

  // Sends the trade sheet's SL/TP for an existing position. Not used for pending orders.
  // If validation rejects the change (e.g. wrong side), immediately restores the sheet
  // fields and WebView lines back to the position's real broker SL/TP.
  const commitChartTradeSheetStopsForPosition = useCallback(
    (position: typeof chartTradePositionStopTarget, nextSl: number, nextTp: number): boolean => {
      if (!position || isPendingChartOrderType(chartTradeOrderType)) {
        return true;
      }

      const accepted = commitChartPositionStopLevels(position.id, nextSl, nextTp);
      if (!accepted) {
        const latestPosition = usePositionsState.getState().positions.find(
          (row) => String(row.id) === String(position.id),
        ) ?? position;
        const brokerSl = Number(latestPosition.sl) > 0 ? roundTradePrice(Number(latestPosition.sl)) : 0;
        const brokerTp = Number(latestPosition.tp) > 0 ? roundTradePrice(Number(latestPosition.tp)) : 0;
        setChartTradeSlPrice(brokerSl);
        setChartTradeSlEnabled(brokerSl > 0);
        setChartTradeTpPrice(brokerTp);
        setChartTradeTpEnabled(brokerTp > 0);
        injectChartScript(`
          if (typeof window.revertOverlayPositionStopDragLine === 'function') {
            window.revertOverlayPositionStopDragLine(${JSON.stringify(buildChartPositionStopDragKey(position.id, 'sl'))}, ${brokerSl});
            window.revertOverlayPositionStopDragLine(${JSON.stringify(buildChartPositionStopDragKey(position.id, 'tp'))}, ${brokerTp});
          }
        `);
      }

      return accepted;
    },
    [chartTradeOrderType, commitChartPositionStopLevels, injectChartScript, roundTradePrice],
  );

  // The "add SL/TP" button in the trade sheet: turn on both SL and TP lines.
  const handleEnableChartTradeStops = useCallback(() => {
    if (!hasTradingSession()) return;
    runImmediateAction('chart.tradeSheet.enableStops', () => {
      // Is the SL/TP feature for this case blocked by the server? Then show "coming soon".
      const isDirectMarketProtection =
        chartDirectProtectionActive &&
        !isPendingChartOrderType(chartTradeOrderType);

      const protectionBackendLocked = isDirectMarketProtection
        ? isNewMarketOrderProtectionBackendLocked()
        : isChartTradeProtectionBackendLocked(chartTradeOrderType);

      if (protectionBackendLocked) {
        showChartProtectionCapabilityFeedback();
        return;
      }

      // During an SL/TP draft for a new market order, SL and TP are turned on one by one with
      // their own chips. Here just expand the sheet.
      // The toolbar Market Execution flow is intentionally controlled by the
      // individual SL and TP chips. Never let the combined legacy action turn
      // both guides on for this mode.
      if (isDirectMarketProtection) {
        snapTradeSheet('expanded');
        return;
      }

      // The position to edit (none for pending orders).
      const positionTarget =
        isPendingChartOrderType(chartTradeOrderType)
          ? null
          : resolveSingleChartPositionStopTarget();

      // Positions exist on this symbol but none is selected: ask the user to pick one first.
      if (
        !isPendingChartOrderType(chartTradeOrderType) &&
        chartMatchingPositionCandidates.length > 0 &&
        !positionTarget
      ) {
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: 'Select Position',
          message: 'Select the exact position ticket before changing SL/TP.',
        });

        return;
      }

      // Editing a position needs the broker tick size.
      if (positionTarget && !chartProtectionTickSize) {
        setTradeFeedback({
          visible: true,
          type: 'error',
          title: 'Instrument Data Unavailable',
          message: 'Wait for a positive broker tick size before setting SL/TP.',
        });

        return;
      }

      if (blockInvestorTradeAction()) {
        return;
      }

      // The price SL and TP are measured from: the pending entry, the position's live closing
      // price (Bid for BUY, Ask for SELL — matching backend rules_modify.go), or the current market price.
      const liveQuote = chartLiveQuoteRef.current;
      const positionLiveClosePrice = positionTarget
        ? Number(positionTarget.side === 'buy' ? liveQuote?.bid : liveQuote?.ask)
        : NaN;
      const baseEntry = isPendingChartOrderType(chartTradeOrderType)
        ? pendingEntryPrice(normalizePendingOrderType(chartTradeOrderType) ?? '', chartTradePrice, chartTradeStopLimitPrice)
        : positionTarget
          ? roundTradePrice(
            Number.isFinite(positionLiveClosePrice) && positionLiveClosePrice > 0
              ? positionLiveClosePrice
              : Number(positionTarget.openPrice),
          )
          : resolveChartTradeEntryPrice(chartTradeOrderType);

      const side = positionTarget?.side ?? getChartOrderSide(chartTradeOrderType);

      // Keep SL and TP prices that are already set; otherwise start at a visible default distance.
      const nextSl = chartTradeSlEnabled && chartTradeSlPrice > 0
        ? chartTradeSlPrice
        : resolveChartVisibleStopPreviewPrice('sl', baseEntry, side);

      const nextTp = chartTradeTpEnabled && chartTradeTpPrice > 0
        ? chartTradeTpPrice
        : resolveChartVisibleStopPreviewPrice('tp', baseEntry, side);

      // Turn both on, make sure the lines are shown, send them for a position, and expand the
      // sheet.
      setChartTradeSlEnabled(true);
      setChartTradeSlPrice(nextSl);
      setChartTradeTpEnabled(true);
      setChartTradeTpPrice(nextTp);
      setChartShowOnChartItem('slTpLevels', true);
      commitChartTradeSheetStopsForPosition(positionTarget, nextSl, nextTp);
      snapTradeSheet('expanded');
    });
  }, [
    chartStopOffset,
    chartDirectProtectionActive,
    chartMatchingPositionCandidates.length,
    chartProtectionTickSize,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeStopLimitPrice,
    chartTradeSlPrice,
    chartTradeSlEnabled,
    chartTradeTpPrice,
    chartTradeTpEnabled,
    commitChartTradeSheetStopsForPosition,
    isChartTradeProtectionBackendLocked,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
    setChartShowOnChartItem,
    showChartProtectionCapabilityFeedback,
    snapTradeSheet,
  ]);

  // Turns the SL (stop loss) or TP (take profit) switch in the trade sheet on or off. When a level
  // is turned on it gets a sensible start price near the visible chart range. The change is also
  // sent on for an existing position, if the sheet is editing one.
  const handleToggleChartTradeStopLevel = useCallback((kind: 'sl' | 'tp') => {
    // Nothing to do when the user is not signed in to a trading account.
    if (!hasTradingSession()) return;
    if (blockInvestorTradeAction()) return;

    // "Direct" mode: the user started SL/TP from the chart toolbar for a new market order, so the
    // levels belong to the new order and not to an open position.
    const isDirectMarketProtection =
      chartDirectProtectionActive &&
      !isPendingChartOrderType(chartTradeOrderType);

    // Ask whether the server allows SL/TP for this kind of order right now.
    const protectionBackendLocked = isDirectMarketProtection
      ? isNewMarketOrderProtectionBackendLocked()
      : isChartTradeProtectionBackendLocked(chartTradeOrderType);

    // SL/TP is not available yet for this case: show the "coming soon" message and stop.
    if (protectionBackendLocked) {
      showChartProtectionCapabilityFeedback();
      return;
    }

    // The open position (trade) whose SL/TP we edit. Pending orders and direct mode have none.
    const positionTarget =
      isPendingChartOrderType(chartTradeOrderType) || isDirectMarketProtection
        ? null
        : resolveSingleChartPositionStopTarget();

    // There are open positions on this symbol but the user has not picked one:
    // ask them to pick the exact ticket first, so we never change the wrong trade.
    if (
      !isDirectMarketProtection &&
      !isPendingChartOrderType(chartTradeOrderType) &&
      chartMatchingPositionCandidates.length > 0 &&
      !positionTarget
    ) {
      setTradeFeedback({
        visible: true,
        type: 'error',
        title: 'Select Position',
        message: 'Select the exact position ticket before changing SL/TP.',
      });

      return;
    }

    // True when this tap turns the level on (it was off before).
    const isEnabling = kind === 'sl' ? !chartTradeSlEnabled : !chartTradeTpEnabled;

    // The broker has not sent the price step (tick size) for this symbol yet. Without it we cannot
    // round the price correctly, so we wait.
    if (positionTarget && isEnabling && !chartProtectionTickSize) {
      setTradeFeedback({
        visible: true,
        type: 'error',
        title: 'Instrument Data Unavailable',
        message: 'Wait for a positive broker tick size before setting SL/TP.',
      });

      return;
    }

    // The price the SL/TP is measured from: the pending order price, the position's live closing
    // price (Bid for BUY, Ask for SELL — matching backend rules_modify.go), or the current market
    // price for a new market order.
    const liveQuote = chartLiveQuoteRef.current;
    const positionLiveClosePrice = positionTarget
      ? Number(positionTarget.side === 'buy' ? liveQuote?.bid : liveQuote?.ask)
      : NaN;
    const baseEntry = isPendingChartOrderType(chartTradeOrderType)
      ? pendingEntryPrice(normalizePendingOrderType(chartTradeOrderType) ?? '', chartTradePrice, chartTradeStopLimitPrice)
      : positionTarget
        ? roundTradePrice(
          Number.isFinite(positionLiveClosePrice) && positionLiveClosePrice > 0
            ? positionLiveClosePrice
            : Number(positionTarget.openPrice),
        )
        : resolveChartTradeEntryPrice(chartTradeOrderType);

    // Buy or sell decides on which side of the entry price SL and TP go.
    const side = positionTarget?.side ?? getChartOrderSide(chartTradeOrderType);

    // A starting price for the level that is still inside the visible part of the chart.
    const nextPrice = resolveChartVisibleStopPreviewPrice(kind, baseEntry, side);

    // Current SL and TP values; 0 means "not set".
    const currentSl = chartTradeSlEnabled && chartTradeSlPrice > 0 ? chartTradeSlPrice : 0;
    const currentTp = chartTradeTpEnabled && chartTradeTpPrice > 0 ? chartTradeTpPrice : 0;

    // Stop loss switch.
    if (kind === 'sl') {
      // SL was on: turn it off and send "no SL" while keeping the TP.
      if (chartTradeSlEnabled) {
        setChartTradeSlEnabled(false);
        commitChartTradeSheetStopsForPosition(positionTarget, 0, currentTp);
        return;
      }

      // SL was off: turn it on at the start price, make sure SL/TP lines are shown on the chart,
      // and send the new SL together with the current TP.
      setChartTradeSlEnabled(true);
      setChartTradeSlPrice(nextPrice);
      setChartShowOnChartItem('slTpLevels', true);
      commitChartTradeSheetStopsForPosition(positionTarget, nextPrice, currentTp);

      return;
    }

    // Take profit switch. TP was on: turn it off and keep the SL.
    if (chartTradeTpEnabled) {
      setChartTradeTpEnabled(false);
      commitChartTradeSheetStopsForPosition(positionTarget, currentSl, 0);
      return;
    }

    // TP was off: turn it on at the start price, show the lines and send it with the current SL.
    setChartTradeTpEnabled(true);
    setChartTradeTpPrice(nextPrice);
    setChartShowOnChartItem('slTpLevels', true);
    commitChartTradeSheetStopsForPosition(positionTarget, currentSl, nextPrice);

    // Inputs this handler reads. React makes a new copy of the handler when one of them changes.
  }, [
    chartStopOffset,
    chartDirectProtectionActive,
    chartMatchingPositionCandidates.length,
    chartProtectionTickSize,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeStopLimitPrice,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    commitChartTradeSheetStopsForPosition,
    isChartTradeProtectionBackendLocked,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
    setChartShowOnChartItem,
    showChartProtectionCapabilityFeedback,
  ]);

  // Places a pending order (an order that waits until the price reaches a level, such as Buy Limit
  // or Sell Stop) from the trade sheet. It checks everything first, then sends the order to the
  // server and shows a small receipt popup with the result.
  const handleSubmitPendingTradeFromSheet = useCallback(() => {
    // The server does not support this pending order type yet: do nothing.
    // Recheck placement availability before capturing the active trading session.
    if (isPendingOrderPlacementBackendLocked(chartTradeOrderType)) {
      return;
    }

    // On the public demo market (user not signed in) this opens the sign-in prompt instead of
    // trading. It returns true when it did that, and then we stop here.
    if (requestOrrnnDemoTradeAuth({
      kind: 'pending-order',
      symbol: chartSymbol,
      side: getChartOrderSide(chartTradeOrderType),
      origin: 'chart',
    })) {
      return;
    }

    if (blockInvestorTradeAction()) {
      return;
    }

    // An order is already being sent: ignore double taps.
    if (chartPendingOrderSubmitting || chartPendingSubmitLockRef.current) {
      return;
    }

    // The real work. It runs async (it waits for the server) so the tap itself returns at once.
    const submitPendingOrder = async () => {
      // The sheet is set to a market order, not a pending one: show an error.
      if (!isPendingChartOrderType(chartTradeOrderType)) {
        const feedback = createFrontendTradingError(
          'Order Type Error',
          'Select a pending order type before placing a pending order.',
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // Check that we have a fresh live price (bid/ask = sell/buy price) for this symbol.
      const chartLiveQuote = chartLiveQuoteRef.current;
      const currentQuoteAvailability = resolveSessionQuoteActionAvailability(chartLiveQuote, Date.now());

      // The price is missing or too old (market closed, connection lost): record it and show
      // "Market Data Unavailable".
      if (!currentQuoteAvailability.allowed) {
        recordBlockedPriceAction('chart_native_market_order', currentQuoteAvailability);
        const feedback = createFrontendTradingError(
          'Market Data Unavailable',
          quoteActionBlockMessage(currentQuoteAvailability),
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });

        return;
      }

      // Buy or sell, and the pending type in the server's naming (for example "buy_limit").
      const side = getChartOrderSide(chartTradeOrderType);
      const pendingType = normalizePendingOrderType(chartTradeOrderType);

      // We still miss the symbol's price precision (digits) or minimum stop distance, so the price
      // rules cannot be checked yet.
      if (!pendingPriceRulesReady({ digits: chartInstrumentMeta?.digits, stopsLevel: chartInstrumentMeta?.stopsLevel })) {
        handleChartTradeResult({ visible: true, type: 'error', title: 'Symbol Details Unavailable', message: 'Wait for the symbol price precision and stop distance to load.', side });
        return;
      }

      // Check the pending price, the stop-limit price and SL/TP against the broker rules (right
      // side of the market, far enough away, correct step). Returns an error text or nothing.
      const pendingError = pendingType ? validatePendingOrder({
        type: pendingType, price: roundTradePrice(chartTradePrice), priceLimit: roundTradePrice(chartTradeStopLimitPrice),
        sl: chartTradeSlEnabled ? roundTradePrice(chartTradeSlPrice) : null,
        tp: chartTradeTpEnabled ? roundTradePrice(chartTradeTpPrice) : null,
        bid: currentQuoteAvailability.bid, ask: currentQuoteAvailability.ask,
        digits: displayDecimals, tickSize: chartProtectionTickSize ?? undefined, stopsLevel: chartInstrumentMeta?.stopsLevel,
      }) : 'Select a pending order type.';

      // A rule was broken: show the exact reason and stop.
      if (pendingError) {
        handleChartTradeResult({ visible: true, type: 'error', title: 'Invalid Pending Order', message: pendingError, side });
        return;
      }

      // Work out when the order expires (GTC = good till cancelled, today, or a chosen date). A
      // bad date throws an error, which we show to the user.
      let pendingExpiryValue: number | null;
      try { pendingExpiryValue = pendingExpiry(chartPendingTimeInForce, chartPendingExpiry); }
      catch (error) {
        handleChartTradeResult({ visible: true, type: 'error', title: 'Invalid Expiration', message: (error as Error).message, side });
        return;
      }

      // A second, simpler check that the entry and stop-limit prices make sense against the
      // current bid/ask.
      if (!isPendingChartTradeValid({
        orderType: chartTradeOrderType,
        entryPrice: chartTradePrice,
        stopLimitPrice: chartTradeStopLimitPrice,
        bid: currentQuoteAvailability.bid,
        ask: currentQuoteAvailability.ask,
        pointSize: chartPointSize,
      })) {
        const feedback = createFrontendTradingError(
          'Invalid Pending Order',
          'Check the pending price and stop-limit price before placing the order.',
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // When the server supports SL/TP on pending orders, check the SL/TP levels too.
      const pendingProtectionBackendLocked = isPendingOrderProtectionBackendLocked();
      if (!pendingProtectionBackendLocked) {
        const protectionValidation = validateChartTradeProtectionLevels({
          side,
          entryPrice: pendingEntryPrice(pendingType ?? '', chartTradePrice, chartTradeStopLimitPrice),
          slEnabled: chartTradeSlEnabled,
          slPrice: chartTradeSlPrice,
          tpEnabled: chartTradeTpEnabled,
          tpPrice: chartTradeTpPrice,
          pointSize: chartProtectionTickSize ?? 0,
        });

        // SL or TP is on the wrong side of the entry price or too close: show why.
        if (!protectionValidation.valid) {
          const feedback = createFrontendTradingError('Invalid SL/TP', protectionValidation.message);
          handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message, side });
          return;
        }
      }

      // The user must be signed in (have an access token) to place orders.
      const accountState = useUserPreferences.getState();
      if (!accountState.accountDetails?.credentials?.accessToken) {
        const feedback = createFrontendTradingError(
          'Sign In Required',
          'Please sign in to your trading account before placing orders.',
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // Take a snapshot of the current broker session (which broker and account we trade on). If
      // the user switches account while the request runs, we can tell the answer is old.
      const pendingOrderSessionCapture = captureActiveBrokerSession();
      if (!pendingOrderSessionCapture) {
        const feedback = createFrontendTradingError(
          'Sign In Required',
          'The active broker session is unavailable. Please sign in again before placing orders.',
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // Small helper that answers "is that captured session still the active one?".
      const pendingOrderSessionProvenance = getActiveBrokerSessionProvenance(
        pendingOrderSessionCapture.session,
      );

      const isPendingOrderSessionCurrent = () =>
        isActiveBrokerSessionProvenanceCurrent(pendingOrderSessionProvenance);

      // The trading account number. It must exist, match the captured session and the session must
      // still be current; otherwise ask the user to choose an account.
      const tradingLogin = resolveTradingLogin();
      if (
        !tradingLogin ||
        String(tradingLogin) !== pendingOrderSessionCapture.session.accountLogin ||
        !isPendingOrderSessionCurrent()
      ) {
        const feedback = createFrontendTradingError(
          'No Trading Account',
          'No active trading account is selected for the current broker session. Open the account menu and choose one, then try again.',
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // The lot size (volume) must be a positive number.
      const volume = Number(tradeVolume);
      if (!Number.isFinite(volume) || volume <= 0) {
        const feedback = createFrontendTradingError(
          'Invalid Lot Size',
          `Volume must be greater than 0. Current: ${tradeVolume}`,
        );

        handleChartTradeResult({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        return;
      }

      // Build the request body for the server. Optional parts (stop-limit price, SL, TP, comment)
      // are only added when they are set. The order type is sent in lower case with underscores,
      // for example "buy_stop_limit".
      const trimmedComment = chartTradeComment.trim();
      const payload = {
        account_login: tradingLogin,
        symbol: chartSymbol,
        side,
        volume,
        price: chartTradePrice,
        digits: displayDecimals,
        tickSize: chartProtectionTickSize ?? undefined,
        time_in_force: chartPendingTimeInForce,
        expiry: pendingExpiryValue,

        // Stop-limit price only for Stop Limit orders.
        ...(isStopLimitChartOrderType(chartTradeOrderType) && chartTradeStopLimitPrice > 0
          ? { stopLimitPrice: chartTradeStopLimitPrice }
          : {}),

        // SL and TP only when they are on and the server supports them for pending orders.
        ...(!pendingProtectionBackendLocked && chartTradeSlEnabled && chartTradeSlPrice > 0
          ? { price_sl: chartTradeSlPrice }
          : {}),
        ...(!pendingProtectionBackendLocked && chartTradeTpEnabled && chartTradeTpPrice > 0
          ? { price_tp: chartTradeTpPrice }
          : {}),
        ...(trimmedComment ? { comment: trimmedComment } : {}),

        // Order type in server form, for example "Buy Limit" becomes "buy_limit".
        type: chartTradeOrderType.toLowerCase().replace(/\s+/g, '_'),
      };

      // Lock against a second submit while this one is running.
      if (chartPendingSubmitLockRef.current) return;
      chartPendingSubmitLockRef.current = true;

      // The small receipt row shown on the chart while the order is sent. Pending orders use
      // negative ids so they never clash with market order receipts.
      const receipt: ChartTradeQueueEvent = {
        queueId: nextPendingReceiptIdRef.current--,
        status: 'pending',
        side,
        symbol: chartSymbol,
        volume,
        chartWindowPaneId: chartWindows.activePane.id,
      };

      // Updates the receipt row with the final result and shows the result message.
      const reportPendingResult = (feedback: TradeFeedbackState, status: 'placed' | 'failed' | 'unconfirmed') => {
        // Cleanup/unmount must not resurrect a receipt from an old chart.
        if (!chartTradeReceiptStackController.getSnapshot().some(row => row.queueId === receipt.queueId)) return;
        chartTradeReceiptStackController.applyEvent({ ...receipt, status, feedback });
        handleChartTradeResult(feedback, status === 'placed' || status === 'failed');
      };

      // Send the order now, during the tap, then show the receipt and the busy state.
      try {
        // Start transport in this tap, then show the same compact popup as One Click.
        const request = ordersApi.placePendingOrder(payload);
        chartTradeReceiptStackController.applyEvent(receipt);
        setChartPendingOrderSubmitting(true);
        const data = await request;

        // The user switched account or signed out meanwhile: ignore this old answer.
        if (!isPendingOrderSessionCurrent()) return;

        // The server answered but says the order was rejected: turn that into a clear error.
        if (['rejected', 'failed', 'error'].includes((data.status ?? '').toLowerCase())) {
          const feedback = classifyTradingError(
            { status: 400, data: { message: data.comment || `Server returned status: ${data.status}` } },
            { action: 'place-order' },
          );

          reportPendingResult({
            visible: true,
            type: 'error',
            title: feedback.title,
            message: feedback.message,
            side,
          }, 'failed');

          return;
        }

        // Read the order ticket number and price from the answer, if the broker sent them. With a
        // ticket we say "placed"; without one we say "submitted, not yet confirmed".
        const pendingOrderEvidence = resolveBrokerExecutionEvidence(data);
        const hasBrokerOrderTicket = pendingOrderEvidence.ticket !== undefined;
        reportPendingResult({
          visible: true,
          type: 'success',
          executionConfirmed: false,
          title: hasBrokerOrderTicket
            ? 'Pending Order Placed'
            : 'Pending Order Submitted — Confirmation Pending',
          message: hasBrokerOrderTicket
            ? 'The broker returned an order ticket. This pending order has not executed yet.'
            : 'The broker accepted the request without returning an order ticket. Verify it in Orders before acting on it.',
          side,
          symbol: chartSymbol,

          // Show the ticket number and price in the receipt only when the broker sent them.
          ...(pendingOrderEvidence.ticket !== undefined
            ? { ticket: String(pendingOrderEvidence.ticket) }
            : {}),
          ...(pendingOrderEvidence.executionPrice !== undefined
            ? { price: pendingOrderEvidence.executionPrice }
            : {}),
          volume,
        }, hasBrokerOrderTicket ? 'placed' : 'unconfirmed');

        // Hide the trade sheet immediately after a successful submit so the pending
        // draft preview line (and its drag bubble) cannot stay on the chart alongside
        // the newly placed pending order line.
        snapTradeSheet('hidden', true);

        // Reload orders, account summary and positions in the background. We do not wait for them,
        // so the receipt is not delayed.
        // Account/chart reconciliation cannot delay the broker's placement receipt.
        void Promise.allSettled([
          refetchOrders(),
          refetchAccountSummary(),
          refreshPositions(String(tradingLogin)),
        ]);

        // The request failed (network or server error). Turn it into a readable message. Secret
        // values are removed from the raw server text before it is shown.
      } catch (error: any) {
        if (!isPendingOrderSessionCurrent()) return;
        const feedback = classifyTradingError(error, { action: 'place-order' });
        const rawMsg = redactSensitiveString(
          String(error?.response?.data?.message || error?.response?.data?.error || error?.data?.message || ''),
        );

        // A clear rejection or rate limit counts as "failed". Anything else (for example a
        // timeout) is "unconfirmed", because the order may still have reached the broker.
        reportPendingResult({
          visible: true,
          type: 'error',
          title: feedback.title,
          message: feedback.message || rawMsg,
          side,
        }, feedback.status !== 202 && (feedback.kind === 'backend-rejection' || feedback.kind === 'rate-limit')
          ? 'failed' : 'unconfirmed');

        // Always release the lock and the busy state. If the session changed, drop the receipt.
      } finally {
        chartPendingSubmitLockRef.current = false;
        if (!isPendingOrderSessionCurrent()) chartTradeReceiptStackController.dismiss(receipt.queueId);
        setChartPendingOrderSubmitting(false);
      }
    };

    // Start the submit right away; the wrapper only measures how fast the tap was handled.
    runImmediateAction('chart.tradeSheet.pending.submit', () => {
      void submitPendingOrder();
    });

    // Values the submit handler reads; it is rebuilt when one of them changes.
  }, [
    chartTradeReceiptStackController,
    chartWindows.activePane.id,
    chartPendingOrderSubmitting,
    chartPointSize,
    chartProtectionTickSize,
    chartSymbol,
    chartTradeComment,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeStopLimitPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    chartPendingTimeInForce,
    chartPendingExpiry,
    chartInstrumentMeta?.stopsLevel,
    displayDecimals,
    roundTradePrice,
    handleChartTradeResult,
    refetchAccountSummary,
    refetchOrders,
    refreshPositions,
    snapTradeSheet,
    tradeVolume,
  ]);

  // Switches the trade sheet between its small (collapsed) and full (expanded) size.
  const handleToggleChartTradeSheetMode = useCallback(() => {
    snapTradeSheet(chartTradeSheetMode === 'expanded' ? 'collapsed' : 'expanded');
  }, [chartTradeSheetMode, snapTradeSheet]);

  // The choices in the "Expiration" menu of a pending order: GTC (good till cancelled), Today,
  // Date and Time, or Date. useMemo keeps the list until the colour or language changes.
  const chartTradeExpirationActions = useMemo(
    () => [
      {
        // Each row: an icon, a translated label, and the choice it saves when tapped.
        icon: <Ionicons name="infinite-outline" size={20} color={TEXT_MUTED} />,
        label: t('GTC'),
        onPress: () => setChartTradeExpiration('GTC'),
      },
      {
        icon: <Ionicons name="today-outline" size={20} color={TEXT_MUTED} />,
        label: t('Today'),
        onPress: () => setChartTradeExpiration('Today'),
      },
      {
        icon: <Ionicons name="time-outline" size={20} color={TEXT_MUTED} />,
        label: t('Date and Time'),
        onPress: () => setChartTradeExpiration('Date and Time'),
      },
      {
        icon: <Ionicons name="calendar-outline" size={20} color={TEXT_MUTED} />,
        label: t('Date'),
        onPress: () => setChartTradeExpiration('Date'),
      },
    ],
    [TEXT_MUTED, t],
  );

  // Opens the expiration menu. First it closes the lot picker, leaves the comment box and hides
  // the keyboard so nothing covers the menu.
  const handleOpenChartExpirationMenu = useCallback(() => {
    runImmediateAction('chart.tradeSheet.expiration.open', () => {
      setFooterLotPickerMode(null);
      setChartTradeCommentFocused(false);
      Keyboard.dismiss();

      // Show the menu in the plain MT5 style, with icons, opened instantly.
      showChartActionSheet({
        presentation: 'mt5Plain',
        showActionIcons: true,
        detent: 'auto',
        instantOpen: true,
        runActionAfterClose: false,
        actions: chartTradeExpirationActions,
      });
    });
  }, [chartTradeExpirationActions, showChartActionSheet]);

  // Scrolls the expanded trade sheet so the Comment editor (and action buttons below it) sit
  // clearly above the mobile keyboard across all Android and iOS screen sizes.
  const scrollChartTradeCommentIntoView = useCallback((animated = true) => {
    chartTradeSheetScrollRef.current?.scrollToEnd({ animated });
  }, []);

  // The user tapped the comment box: open the sheet fully so the box is visible, then focus it.
  const handleFocusChartTradeComment = useCallback(() => {
    runImmediateAction('chart.tradeSheet.comment.focus', () => {
      if (chartTradeCommentSubmitResetTimerRef.current !== null) {
        clearTimeout(chartTradeCommentSubmitResetTimerRef.current);
        chartTradeCommentSubmitResetTimerRef.current = null;
      }
      chartTradeCommentSubmitIntentRef.current = false;
      androidFooterLotTranslateModeShared.value = 0;
      if (chartTradeSheetMode !== 'expanded') {
        snapTradeSheet('expanded');
      }

      chartTradeCommentFocusedRef.current = true;
      setChartTradeCommentFocused(true);
      requestAnimationFrame(() => {
        scrollChartTradeCommentIntoView(true);
      });
    });
  }, [androidFooterLotTranslateModeShared, chartTradeSheetMode, scrollChartTradeCommentIntoView, snapTradeSheet]);

  // The comment box lost focus.
  const handleBlurChartTradeComment = useCallback(() => {
    // The user pressed "done" or the right-side checkmark; the submit handler takes care of it.
    if (chartTradeCommentSubmitIntentRef.current) {
      return;
    }

    // Android can drop focus by itself when the sheet moves. While the sheet is open and the
    // comment editor is still active, put the focus back on the next frame so the keyboard does
    // not close by surprise.
    if (Platform.OS === 'android' && showChartTradeSheet && chartTradeCommentFocusedRef.current) {
      requestAnimationFrame(() => {
        if (chartTradeCommentFocusedRef.current && !chartTradeCommentSubmitIntentRef.current) {
          chartTradeCommentInputRef.current?.focus();
        }
      });

      return;
    }

    // Normal case: the comment box is no longer active.
    chartTradeCommentFocusedRef.current = false;
    setChartTradeCommentFocused(false);
  }, [showChartTradeSheet]);

  // The user pressed the right-side checkmark or keyboard "done" in the order comment box:
  // apply the trimmed comment, leave edit mode, and dismiss the keyboard cleanly.
  const handleSubmitChartTradeComment = useCallback(() => {
    // Keep submit intent raised across Keyboard.dismiss() so Android's resulting onBlur never
    // refocuses the input and pops the keyboard back open.
    chartTradeCommentSubmitIntentRef.current = true;
    if (chartTradeCommentSubmitResetTimerRef.current !== null) {
      clearTimeout(chartTradeCommentSubmitResetTimerRef.current);
    }
    chartTradeCommentSubmitResetTimerRef.current = setTimeout(() => {
      chartTradeCommentSubmitResetTimerRef.current = null;
      chartTradeCommentSubmitIntentRef.current = false;
    }, 250);

    const latestComment = chartTradeCommentValueRef.current;
    const nextComment = latestComment.trim();
    chartTradeCommentValueRef.current = nextComment;
    if (nextComment !== chartTradeComment) {
      setChartTradeComment(nextComment);
    }

    chartTradeCommentFocusedRef.current = false;
    setChartTradeCommentFocused(false);
    Keyboard.dismiss();
  }, [chartTradeComment]);

  // Called just before the checkmark or keyboard "done" is handled, so the blur handler knows
  // the focus loss was on purpose and does not grab the focus back.
  const handlePrepareChartTradeCommentSubmit = useCallback(() => {
    chartTradeCommentSubmitIntentRef.current = true;
  }, []);

  // Saves what the user types in the comment box. The server allows at most 50 characters.
  const handleChangeChartTradeComment = useCallback((text: string) => {
    const next = text.slice(0, 50);
    chartTradeCommentValueRef.current = next;
    setChartTradeComment(next);
  }, []);

  // Remembers how far the trade sheet content is scrolled (used by the sheet drag gesture).
  const handleChartTradeSheetScroll = useCallback((offsetY: number) => {
    chartTradeSheetScrollOffsetRef.current = offsetY;
  }, []);

  // Opens the +/- stepper editor for the lot size (volume). If the user was typing a lot, that
  // text is saved first so the stepper starts from it.
  const handleOpenChartTradeVolumeStepper = useCallback(() => {
    setChartTradeVolumeInputFocused(false);
    const nextDraft = resolveFooterLotCommitDraftValue({
      draftRef: chartTradeVolumeDraftRef.current,
      currentDraft: chartTradeVolumeDraft,
    });

    if (nextDraft.trim()) {
      updateTradeVolume(nextDraft);
    }

    runImmediateAction('chart.tradeSheet.stepper.volume', () => setChartStepperEditor({ kind: 'volume' }));
  }, [chartTradeVolumeDraft, updateTradeVolume]);

  // The user tapped the lot text box: fill it with the freshest saved lot, nicely formatted.
  const handleFocusChartTradeVolumeInput = useCallback(() => {
    chartTradeVolumeInputFocusedRef.current = true;
    const latestVolume = useUserPreferences.getState().tradeVolume;
    setChartTradeVolumeDraftValue(formatTradeVolume(latestVolume, tradeVolumeBounds));
    setChartTradeVolumeInputFocused(true);
  }, [setChartTradeVolumeDraftValue, tradeVolumeBounds]);

  // While typing, keep only characters that can form a lot number.
  const handleChartTradeVolumeDraftChange = useCallback((text: string) => {
    setChartTradeVolumeDraftValue(sanitizeTradeVolumeDraft(text));
  }, [setChartTradeVolumeDraftValue]);

  // Saves the typed lot as the real trade volume. The text from the input event wins over the
  // remembered draft when given.
  const commitChartTradeVolumeDraft = useCallback((draftOverride?: string) => {
    const nextDraft = resolveFooterLotCommitDraftValue({
      draftOverride,
      draftRef: chartTradeVolumeDraftRef.current,
      currentDraft: chartTradeVolumeDraft,
    });

    // The box was left empty: put the last saved lot back in the box instead.
    if (!nextDraft.trim()) {
      const latestVolume = useUserPreferences.getState().tradeVolume;
      setChartTradeVolumeDraftValue(formatTradeVolume(latestVolume, tradeVolumeBounds));
      return;
    }

    // Store the lot; it is rounded to the broker's allowed step and range.
    updateTradeVolume(nextDraft);
  }, [chartTradeVolumeDraft, setChartTradeVolumeDraftValue, tradeVolumeBounds, updateTradeVolume]);

  // The lot box lost focus: save it and leave edit mode.
  const handleBlurChartTradeVolumeDraft = useCallback(() => {
    if (chartTradeVolumeInputFocusedRef.current) {
      chartTradeVolumeInputFocusedRef.current = false;
      commitChartTradeVolumeDraft();
    }
    setChartTradeVolumeInputFocused(false);
  }, [commitChartTradeVolumeDraft]);

  // Editing ended (for example the keyboard closed): save the final text only while still editing
  // so a trailing iOS onEndEditing after onBlur/margin-mode switch never reverts the committed lot.
  const handleEndChartTradeVolumeDraft = useCallback((event: TextInputCommitEvent) => {
    if (!chartTradeVolumeInputFocusedRef.current) {
      return;
    }
    chartTradeVolumeInputFocusedRef.current = false;
    commitChartTradeVolumeDraft(event.nativeEvent.text);
    setChartTradeVolumeInputFocused(false);
  }, [commitChartTradeVolumeDraft]);

  // Keyboard "done" in the lot box: save and leave edit mode.
  const handleSubmitChartTradeVolumeDraft = useCallback((event?: TextInputCommitEvent) => {
    chartTradeVolumeInputFocusedRef.current = false;
    commitChartTradeVolumeDraft(event?.nativeEvent.text);
    setChartTradeVolumeInputFocused(false);
  }, [commitChartTradeVolumeDraft]);

  // Open the +/- editor for the pending order price.
  const handleOpenChartTradePriceStepper = useCallback(() => {
    runImmediateAction('chart.tradeSheet.stepper.price', () => setChartStepperEditor({ kind: 'price' }));
  }, []);

  // Open the +/- editor for the stop-limit price (the limit price used by Stop Limit orders).
  const handleOpenChartTradeStopLimitPriceStepper = useCallback(() => {
    runImmediateAction('chart.tradeSheet.stepper.stopLimitPrice', () => setChartStepperEditor({ kind: 'stopLimitPrice' }));
  }, []);

  // Choose how SL/TP are shown: as a price, as a distance in pips, or as money.
  const handleSelectChartTradeStopUnit = useCallback((unit: 'Price' | 'Pips' | 'Currency') => {
    runImmediateAction(`chart.tradeSheet.stopUnit.${unit}`, () => setChartTradeStopUnit(unit));
  }, []);

  // Opens the +/- editor for SL or TP. When that level is not set yet, it first gets a start price
  // near the entry, so the editor does not open at zero.
  const handleOpenChartTradeStopStepper = useCallback((kind: 'sl' | 'tp') => {
    if (!hasTradingSession()) return;
    const enabled = kind === 'sl' ? chartTradeSlEnabled : chartTradeTpEnabled;
    const currentPrice = kind === 'sl' ? chartTradeSlPrice : chartTradeTpPrice;

    // The level is off or has no valid price yet: work out a start price.
    if (!enabled || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      const isDirectMarketProtection =
        chartDirectProtectionActive &&
        !isPendingChartOrderType(chartTradeOrderType);

      // The open position being edited, if any (none for pending orders and direct mode).
      const positionTarget =
        isPendingChartOrderType(chartTradeOrderType) || isDirectMarketProtection
          ? null
          : resolveSingleChartPositionStopTarget();

      // Measure from the pending price, the position's live closing price (Bid for BUY, Ask for SELL), or the market price.
      const liveQuote = chartLiveQuoteRef.current;
      const positionLiveClosePrice = positionTarget
        ? Number(positionTarget.side === 'buy' ? liveQuote?.bid : liveQuote?.ask)
        : NaN;
      const baseEntry = isPendingChartOrderType(chartTradeOrderType)
        ? pendingEntryPrice(normalizePendingOrderType(chartTradeOrderType) ?? '', chartTradePrice, chartTradeStopLimitPrice)
        : positionTarget
          ? roundTradePrice(
            Number.isFinite(positionLiveClosePrice) && positionLiveClosePrice > 0
              ? positionLiveClosePrice
              : Number(positionTarget.openPrice),
          )
          : resolveChartTradeEntryPrice(chartTradeOrderType);

      const side = positionTarget?.side ?? getChartOrderSide(chartTradeOrderType);
      const nextPrice = resolveChartVisibleStopPreviewPrice(kind, baseEntry, side);

      // Put the start price into the SL or TP field.
      if (kind === 'sl') {
        setChartTradeSlPrice(nextPrice);
      } else {
        setChartTradeTpPrice(nextPrice);
      }
    }

    // Now open the editor.
    runImmediateAction(`chart.tradeSheet.stepper.${kind}`, () => setChartStepperEditor({ kind }));
  }, [
    chartDirectProtectionActive,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeStopLimitPrice,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
  ]);

  // Small wrappers so the SL and TP buttons each get a ready-made handler.
  const handleOpenChartTradeSlStepper = useCallback(() => {
    handleOpenChartTradeStopStepper('sl');
  }, [handleOpenChartTradeStopStepper]);

  const handleOpenChartTradeTpStepper = useCallback(() => {
    handleOpenChartTradeStopStepper('tp');
  }, [handleOpenChartTradeStopStepper]);

  // The small - and + buttons next to SL or TP. Each tap moves the level one price step down (-1)
  // or up (+1).
  const handleStepChartTradeStopLevel = useCallback((kind: 'sl' | 'tp', direction: -1 | 1) => {
    if (!hasTradingSession()) return;
    const isDirectMarketProtection =
      chartDirectProtectionActive &&
      !isPendingChartOrderType(chartTradeOrderType);

    // The open position being edited, if any.
    const positionTarget =
      isPendingChartOrderType(chartTradeOrderType) || isDirectMarketProtection
        ? null
        : resolveSingleChartPositionStopTarget();

    const enabled = kind === 'sl' ? chartTradeSlEnabled : chartTradeTpEnabled;
    const currentPrice = kind === 'sl' ? chartTradeSlPrice : chartTradeTpPrice;

    // Size of one step: the broker tick size, or 10 points, or 0.1 as a last fallback.
    const step =
      typeof chartProtectionTickSize === 'number' && Number.isFinite(chartProtectionTickSize) && chartProtectionTickSize > 0
        ? chartProtectionTickSize
        : (typeof chartPointSize === 'number' && Number.isFinite(chartPointSize) && chartPointSize > 0 ? chartPointSize * 10 : 0.1);
    let nextPrice: number;

    // The level was not set: the first tap places it at a start price near the live closing price.
    if (!enabled || !Number.isFinite(currentPrice) || currentPrice <= 0) {
      const liveQuote = chartLiveQuoteRef.current;
      const positionLiveClosePrice = positionTarget
        ? Number(positionTarget.side === 'buy' ? liveQuote?.bid : liveQuote?.ask)
        : NaN;
      const baseEntry = isPendingChartOrderType(chartTradeOrderType)
        ? pendingEntryPrice(normalizePendingOrderType(chartTradeOrderType) ?? '', chartTradePrice, chartTradeStopLimitPrice)
        : positionTarget
          ? roundTradePrice(
            Number.isFinite(positionLiveClosePrice) && positionLiveClosePrice > 0
              ? positionLiveClosePrice
              : Number(positionTarget.openPrice),
          )
          : resolveChartTradeEntryPrice(chartTradeOrderType);

      const side = positionTarget?.side ?? getChartOrderSide(chartTradeOrderType);
      nextPrice = resolveChartVisibleStopPreviewPrice(kind, baseEntry, side);

      // The level was set: move it one step, but never below one step (prices stay positive).
    } else {
      nextPrice = roundTradePrice(Math.max(step, currentPrice + direction * step));
    }

    // No usable price could be found: do nothing.
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) return;

    // Make sure SL/TP lines are visible on the chart so the user sees the change.
    setChartShowOnChartItem('slTpLevels', true);

    // Turn the SL on with the new price. For an open position, also send the change (with the
    // current TP) to the server.
    if (kind === 'sl') {
      setChartTradeSlEnabled(true);
      setChartTradeSlPrice(nextPrice);
      if (positionTarget) {
        const currentTp = chartTradeTpEnabled && chartTradeTpPrice > 0 ? chartTradeTpPrice : 0;
        commitChartTradeSheetStopsForPosition(positionTarget, nextPrice, currentTp);
      }

      // Same for TP (sent together with the current SL).
    } else {
      setChartTradeTpEnabled(true);
      setChartTradeTpPrice(nextPrice);
      if (positionTarget) {
        const currentSl = chartTradeSlEnabled && chartTradeSlPrice > 0 ? chartTradeSlPrice : 0;
        commitChartTradeSheetStopsForPosition(positionTarget, currentSl, nextPrice);
      }
    }

    // Inputs of the step handler; it is rebuilt when one of them changes.
  }, [
    chartDirectProtectionActive,
    chartPointSize,
    chartProtectionTickSize,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeStopLimitPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    commitChartTradeSheetStopsForPosition,
    resolveChartTradeEntryPrice,
    resolveChartVisibleStopPreviewPrice,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
    setChartShowOnChartItem,
  ]);

  // Called when the user confirms a value in the +/- stepper editor. What it changes depends on
  // which field the editor was opened for.
  const handleCommitChartStepperValue = useCallback((next: number) => {
    const kind = chartStepperEditor?.kind;

    // Pending order price: round it to the price step and keep it if it is positive.
    if (kind === 'price') {
      const nextPrice = roundTradePrice(next);
      if (Number.isFinite(nextPrice) && nextPrice > 0) setChartTradePrice(nextPrice);
      return;
    }

    // Stop-limit price: same rule.
    if (kind === 'stopLimitPrice') {
      const nextPrice = roundTradePrice(next);
      if (Number.isFinite(nextPrice) && nextPrice > 0) setChartTradeStopLimitPrice(nextPrice);
      return;
    }

    // Lot size: stored through the normal volume rules (step and limits).
    if (kind === 'volume') {
      updateTradeVolume(next);
      return;
    }

    // No editor is open: nothing to save.
    if (kind !== 'sl' && kind !== 'tp') {
      return;
    }

    // SL or TP: round the price and ignore zero or invalid numbers.
    const nextPrice = roundTradePrice(next);
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      return;
    }

    // Find which trade the level belongs to: a new order (direct or pending) or an open position.
    const isDirectMarketProtection =
      chartDirectProtectionActive &&
      !isPendingChartOrderType(chartTradeOrderType);

    const positionTarget =
      isPendingChartOrderType(chartTradeOrderType) || isDirectMarketProtection
        ? null
        : resolveSingleChartPositionStopTarget();

    // Several positions exist on this symbol but none is picked: ask the user to pick one.
    if (
      !isDirectMarketProtection &&
      !isPendingChartOrderType(chartTradeOrderType) &&
      chartMatchingPositionCandidates.length > 0 &&
      !positionTarget
    ) {
      setTradeFeedback({
        visible: true,
        type: 'error',
        title: 'Select Position',
        message: 'Select the exact position ticket before changing SL/TP.',
      });

      return;
    }

    // Current SL/TP (0 = not set). The level not being edited is sent unchanged.
    const currentSl = chartTradeSlEnabled && chartTradeSlPrice > 0 ? chartTradeSlPrice : 0;
    const currentTp = chartTradeTpEnabled && chartTradeTpPrice > 0 ? chartTradeTpPrice : 0;
    setChartShowOnChartItem('slTpLevels', true);

    // Save the new SL (or TP below) and send it on for the position when there is one.
    if (kind === 'sl') {
      setChartTradeSlEnabled(true);
      setChartTradeSlPrice(nextPrice);
      commitChartTradeSheetStopsForPosition(positionTarget, nextPrice, currentTp);

      return;
    }

    setChartTradeTpEnabled(true);
    setChartTradeTpPrice(nextPrice);
    commitChartTradeSheetStopsForPosition(positionTarget, currentSl, nextPrice);

    // Inputs of the stepper save handler; it is rebuilt when one of them changes.
  }, [
    chartDirectProtectionActive,
    chartMatchingPositionCandidates.length,
    chartStepperEditor?.kind,
    chartTradeOrderType,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    commitChartTradeSheetStopsForPosition,
    resolveSingleChartPositionStopTarget,
    roundTradePrice,
    setChartShowOnChartItem,
    updateTradeVolume,
  ]);

  // Lock buttons next to SL and TP. A locked level does not move when the entry moves.
  const handleToggleChartTradeSlLock = useCallback(() => {
    runImmediateAction('chart.tradeSheet.sl.lockToggle', () => setChartTradeSlLocked((value) => !value));
  }, []);

  const handleToggleChartTradeTpLock = useCallback(() => {
    runImmediateAction('chart.tradeSheet.tp.lockToggle', () => setChartTradeTpLocked((value) => !value));
  }, []);

  // Listens to the phone keyboard opening and closing. The chart needs the keyboard height to move
  // the lot box and the trade row above the keyboard. useEffect runs after drawing; the function
  // it returns removes the listeners.
  useEffect(() => {
    // iOS tells us before the keyboard moves ("will"); Android only tells us after ("did").
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    // iOS-only helper that animates layout changes together with the keyboard.
    const scheduleKeyboardLayoutAnimation =
      (Keyboard as typeof Keyboard & { scheduleLayoutAnimation?: (event: unknown) => void }).scheduleLayoutAnimation;

    // The keyboard is opening.
    const showSub = Keyboard.addListener(showEvent, (event) => {
      const isNativeChartFooterGpuGlide =
        (Platform.OS === 'android' || Platform.OS === 'ios') &&
        isAndroidAnimatedKeyboardInsetActive() &&
        androidFooterLotTranslateModeShared.value === 1;

      // Let the keyboard layout animation run on iOS for non-GPU-translate flows
      // (trade sheet / split / top dock); skip when Reanimated owns GPU translateY
      // so UIKit LayoutAnimation never fights the 60/120Hz keyboard frame sync.
      if (Platform.OS === 'ios' && !isNativeChartFooterGpuGlide) {
        scheduleKeyboardLayoutAnimation?.(event);
      }

      // Is the keyboard used by a pop-up sheet (for example the symbol search)?
      // When a global action sheet (e.g. the symbol picker's search field) owns
      // the keyboard, stop here. The chart's own keyboardVisibleHeight reflow +
      // dock-offset remeasure run on the same frame the sheet resizes to clear
      // the keyboard and shove the layout under the sheet — the focus-time jump.
      const ui = useUIState.getState();
      const actionSheetOwnsKeyboard =
        isChartSymbolPickerSheetActive() ||
        ui.actionSheet !== null ||
        (ui.actionSheetScope != null && ui.scopedActionSheets[ui.actionSheetScope] !== null);

      // Then the sheet handles it and the chart must not move its own layout.
      if (actionSheetOwnsKeyboard) {
        return;
      }

      // Remember the keyboard height and its top edge on the screen.
      const nextHeight = Math.max(0, event.endCoordinates.height);
      keyboardFrameRef.current = {
        height: nextHeight,
        screenY: typeof event.endCoordinates.screenY === 'number' ? event.endCoordinates.screenY : null,
      };

      if (pendingAndroidHideCommitTimerRef.current !== null) {
        clearTimeout(pendingAndroidHideCommitTimerRef.current);
        pendingAndroidHideCommitTimerRef.current = null;
      }

      // Save the height, then measure where the trade row sits and work out how far it must move
      // up to sit just above the keyboard.
      if (footerLotEditorActiveRef.current && nextHeight > 0) {
        footerLotKeyboardSeenOpenRef.current = true;
      }

      // In native Android/iOS Chart footer GPU-translate mode, Reanimated drives lift
      // directly on the UI thread; avoid triggering a ChartScreen setState/layout cycle here.
      if (isNativeChartFooterGpuGlide) {
        return;
      }

      setKeyboardVisibleHeight(nextHeight);
      measureKeyboardDockAnchors(() => {
        setFooterLotEditorOpening(false);
        recomputeKeyboardDockOffset(keyboardFrameRef.current);
      });
    });

    // The keyboard is closing: reset the height and the offset so the layout goes back.
    const hideSub = Keyboard.addListener(hideEvent, (event) => {
      const isAndroidChartFooterGpuGlide =
        (Platform.OS === 'android' || Platform.OS === 'ios') &&
        isAndroidAnimatedKeyboardInsetActive() &&
        androidFooterLotTranslateModeShared.value === 1;

      if (event && Platform.OS === 'ios' && !isAndroidChartFooterGpuGlide) {
        scheduleKeyboardLayoutAnimation?.(event);
      }

      const hasEditedFooterLotDraft =
        footerLotEditorActiveRef.current &&
        footerLotDraftRef.current.trim().length > 0 &&
        Number(footerLotDraftRef.current) !== useUserPreferences.getState().tradeVolume;
      const shouldFinishAndroidFooterLotOnKeyboardHide =
        (Platform.OS === 'android' || Platform.OS === 'ios') &&
        footerLotEditorActiveRef.current &&
        (footerLotKeyboardSeenOpenRef.current || hasEditedFooterLotDraft);

      keyboardFrameRef.current = { height: 0, screenY: null };

      if (isAndroidChartFooterGpuGlide) {
        // Post-glide commits are triggered deterministically by
        // subscribeAndroidChartFooterLotKeyboardSettled('closed'); keep a
        // safety timer only in case the OS skips a settle callback.
        if (pendingAndroidHideCommitTimerRef.current !== null) {
          clearTimeout(pendingAndroidHideCommitTimerRef.current);
        }
        pendingAndroidHideCommitTimerRef.current = setTimeout(() => {
          pendingAndroidHideCommitTimerRef.current = null;
          if (Platform.OS === 'ios') {
            androidFooterLotTranslateModeShared.value = 0;
          }
          setKeyboardVisibleHeight(0);
          setKeyboardDockOffset(0);
          setFooterLotEditorOpening(false);
          if (shouldFinishAndroidFooterLotOnKeyboardHide && footerLotEditorActiveRef.current) {
            finishFooterLotEditorRef.current();
          }
        }, 650);
        return;
      }

      setKeyboardVisibleHeight(0);
      setKeyboardDockOffset(0);
      setFooterLotEditorOpening(false);

      if (shouldFinishAndroidFooterLotOnKeyboardHide) {
        finishFooterLotEditorRef.current();
      }
    });

    const unsubscribeAndroidSettled =
      (Platform.OS === 'android' || Platform.OS === 'ios')
        ? subscribeAndroidChartFooterLotKeyboardSettled((settledState) => {
          if (settledState === 'open') {
            if (footerLotEditorActiveRef.current) {
              footerLotKeyboardSeenOpenRef.current = true;
            }
            flushPendingAndroidOpenCommitRef.current();
            return;
          }

          // settledState === 'closed': Gboard finished landing; commit cleanly.
          if (pendingAndroidHideCommitTimerRef.current !== null) {
            clearTimeout(pendingAndroidHideCommitTimerRef.current);
            pendingAndroidHideCommitTimerRef.current = null;
          }
          if (pendingAndroidCloseCommitTimerRef.current !== null) {
            clearTimeout(pendingAndroidCloseCommitTimerRef.current);
            pendingAndroidCloseCommitTimerRef.current = null;
          }
          const pendingDraft = pendingAndroidCloseDraftRef.current;
          pendingAndroidCloseDraftRef.current = null;
          setKeyboardVisibleHeight(0);
          setKeyboardDockOffset(0);
          setFooterLotEditorOpening(false);
          if (pendingDraft !== null || footerLotEditorActiveRef.current) {
            finishFooterLotEditorRef.current(pendingDraft ?? undefined);
          }
        })
        : null;

    // On iOS, also track dynamic keyboard frame height changes (QuickType predictive bar, emoji
    // keyboard, iPad split/undocked keyboard) while the comment editor is active so the Comment
    // field stays lifted right above the keyboard on every iOS device.
    const changeFrameSub = Platform.OS === 'ios'
      ? Keyboard.addListener('keyboardWillChangeFrame', (event) => {
        if (!chartTradeCommentFocusedRef.current) return;
        const nextHeight = Math.max(0, event.endCoordinates.height);
        if (nextHeight <= 0) return;
        scheduleKeyboardLayoutAnimation?.(event);
        keyboardFrameRef.current = {
          height: nextHeight,
          screenY: typeof event.endCoordinates.screenY === 'number' ? event.endCoordinates.screenY : null,
        };
        setKeyboardVisibleHeight((prev) => (Math.abs(prev - nextHeight) < 2 ? prev : nextHeight));
      })
      : null;

    // Remove listeners when the screen goes away.
    return () => {
      if (pendingAndroidHideCommitTimerRef.current !== null) {
        clearTimeout(pendingAndroidHideCommitTimerRef.current);
        pendingAndroidHideCommitTimerRef.current = null;
      }
      if (pendingAndroidOpenCommitTimerRef.current !== null) {
        clearTimeout(pendingAndroidOpenCommitTimerRef.current);
        pendingAndroidOpenCommitTimerRef.current = null;
      }
      if (pendingAndroidCloseCommitTimerRef.current !== null) {
        clearTimeout(pendingAndroidCloseCommitTimerRef.current);
        pendingAndroidCloseCommitTimerRef.current = null;
      }
      if (pendingAndroidCloseDraftRef.current !== null) {
        const orphanedDraft = pendingAndroidCloseDraftRef.current;
        pendingAndroidCloseDraftRef.current = null;
        commitLotDraftRef.current(orphanedDraft);
      }
      if (chartTradeCommentSubmitResetTimerRef.current !== null) {
        clearTimeout(chartTradeCommentSubmitResetTimerRef.current);
        chartTradeCommentSubmitResetTimerRef.current = null;
      }
      unsubscribeAndroidSettled?.();
      changeFrameSub?.remove();
      showSub.remove();
      hideSub.remove();
    };
  }, [androidFooterLotTranslateModeShared, measureKeyboardDockAnchors, recomputeKeyboardDockOffset]);

  // When the comment box should have focus and the trade sheet is open, focus it and scroll
  // the trade sheet so the Comment editor (with checkmark) and action buttons sit cleanly above
  // the mobile keyboard across all Android and iOS devices and keyboard heights.
  useEffect(() => {
    // Comment box not active or sheet closed: nothing to do.
    if (!chartTradeCommentFocused || !showChartTradeSheet) {
      return;
    }

    let innerFrame: number | null = null;
    const frame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        if (!chartTradeCommentInputRef.current?.isFocused?.()) {
          chartTradeCommentInputRef.current?.focus();
        }
        scrollChartTradeCommentIntoView(true);
      });
    });

    // Follow-up scroll catches slower OEM IME animations (Samsung Keyboard / Gboard / iOS spring).
    const settleTimer = setTimeout(() => {
      scrollChartTradeCommentIntoView(true);
    }, Platform.OS === 'ios' ? 90 : 150);

    return () => {
      cancelAnimationFrame(frame);
      if (innerFrame !== null) {
        cancelAnimationFrame(innerFrame);
      }
      clearTimeout(settleTimer);
    };
  }, [chartTradeCommentFocused, showChartTradeSheet, keyboardVisibleHeight, scrollChartTradeCommentIntoView]);

  // Persist attempt budgets in refs across effect re-runs so layout / keyboardDockOffset
  // changes never reset retry budgets into prolonged measurement loops.
  const footerLotFocusAttemptsRef = useRef(0);
  const keyboardVisibleMeasureDeadlineRef = useRef<number | null>(null);
  const keyboardDockSettleDeadlineRef = useRef<number | null>(null);

  // Puts the keyboard focus into the footer lot box (the lot field between Sell and Buy at the
  // bottom of the chart) when the user starts editing it. Android sometimes ignores the first
  // focus call, so it tries again up to 8 times, 80 ms apart.
  useEffect(() => {
    // Only when the footer lot editor is active and the trade sheet is closed.
    if (!footerLotEditorFocused || showChartTradeSheet) {
      footerLotFocusAttemptsRef.current = 0;
      return;
    }

    // State for the retry loop. "cancelled" stops it when the effect is cleaned up.
    let cancelled = false;
    let frame: number | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const maxAttempts = 8;

    // One focus attempt.
    const focusLotInput = () => {
      if (cancelled || !footerLotEditorActiveRef.current || footerLotFocusAttemptsRef.current >= maxAttempts) {
        return;
      }

      const input = footerLotEditorInputRef.current;
      const isAndroidGpuGlideMode =
        (Platform.OS === 'android' || Platform.OS === 'ios') &&
        isAndroidAnimatedKeyboardInsetActive() &&
        androidFooterLotTranslateModeShared.value === 1;

      // Already focused: just read the keyboard size (skipped in Android GPU-translate mode) and stop.
      if (input?.isFocused?.()) {
        if (!isAndroidGpuGlideMode) {
          syncKeyboardHeightFromMetrics();
        }
        return;
      }

      // Try to focus and read the keyboard size.
      footerLotFocusAttemptsRef.current += 1;
      input?.focus();
      if (!isAndroidGpuGlideMode) {
        syncKeyboardHeightFromMetrics();
      }

      // Still not focused: try again a bit later.
      if (footerLotFocusAttemptsRef.current < maxAttempts && !input?.isFocused?.() && footerLotEditorActiveRef.current) {
        timeoutId = setTimeout(focusLotInput, 80);
      }
    };

    // On Android, synchronous focus() already ran on frame 0 against the
    // persistently mounted TextInput; wait briefly before fallback retries so
    // we never fire a duplicate showSoftInput() while the IME runner is starting.
    if (
      Platform.OS === 'android' ||
      (Platform.OS === 'ios' &&
        canUseAndroidFooterLotTranslateRef.current &&
        isAndroidAnimatedKeyboardInsetActive())
    ) {
      timeoutId = setTimeout(focusLotInput, 140);
    } else {
      // First attempt after two frames, when the editor is on the screen.
      frame = requestAnimationFrame(() => {
        requestAnimationFrame(focusLotInput);
      });
    }

    // Stop all pending retries.
    return () => {
      cancelled = true;
      if (frame !== null) {
        cancelAnimationFrame(frame);
      }

      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    };
  }, [footerLotEditorFocused, showChartTradeSheet, syncKeyboardHeightFromMetrics]);

  // Android: the "opening" state of the footer lot editor ends once the screen has resized for the
  // keyboard.
  useEffect(() => {
    if (
      Platform.OS !== 'android' ||
      !footerLotEditorOpening ||
      showChartTradeSheet
    ) {
      return;
    }

    if (androidFooterHostResizedForKeyboard) {
      setFooterLotEditorOpening(false);
    }
  }, [androidFooterHostResizedForKeyboard, footerLotEditorOpening, showChartTradeSheet]);

  // Android: after the lot box gets focus, keep measuring every frame until the keyboard is really
  // visible (up to 24 frames). The keyboard events can come late on some phones.
  useEffect(() => {
    // Only on Android, while the footer lot editor is active, the sheet is closed and the trade
    // row has not been moved above the keyboard yet.
    if (
      Platform.OS !== 'android' ||
      isAndroidAnimatedKeyboardInsetActive() ||
      !footerLotEditorFocused ||
      showChartTradeSheet ||
      keyboardDockOffset > 0
    ) {
      if (!footerLotEditorFocused || showChartTradeSheet || keyboardDockOffset > 0) {
        keyboardVisibleMeasureDeadlineRef.current = null;
      }
      return;
    }

    if (keyboardVisibleMeasureDeadlineRef.current === null) {
      keyboardVisibleMeasureDeadlineRef.current = Date.now() + 450;
    }
    if (Date.now() >= keyboardVisibleMeasureDeadlineRef.current) {
      return;
    }

    // Retry loop state.
    let cancelled = false;
    let rafId: number | null = null;

    // Measure the layout and keyboard; stop when the keyboard shows or the 450ms wall-clock budget elapses.
    const syncUntilKeyboardVisible = () => {
      const deadline = keyboardVisibleMeasureDeadlineRef.current;
      if (cancelled || deadline === null || Date.now() >= deadline) {
        return;
      }

      measureKeyboardDockAnchors(() => {
        if (cancelled) {
          return;
        }
        const metrics = syncKeyboardHeightFromMetrics();
        const activeDeadline = keyboardVisibleMeasureDeadlineRef.current;
        if (metrics.dockOffset > 0 || metrics.height > 0 || activeDeadline === null || Date.now() >= activeDeadline) {
          return;
        }

        rafId = requestAnimationFrame(syncUntilKeyboardVisible);
      });
    };

    // Start on the next frame; stop the loop on cleanup.
    rafId = requestAnimationFrame(syncUntilKeyboardVisible);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [footerLotEditorFocused, keyboardDockOffset, measureKeyboardDockAnchors, showChartTradeSheet, syncKeyboardHeightFromMetrics]);

  // Android: once the keyboard is up, keep re-measuring for up to 350ms wall-clock until the trade
  // row position stops changing (so 120/144/165Hz displays never expire before OEM IME animations).
  useEffect(() => {
    // Only on Android with the footer lot editor active, the sheet closed and a keyboard that is
    // already visible and has moved the row.
    if (
      Platform.OS !== 'android' ||
      isAndroidAnimatedKeyboardInsetActive() ||
      !footerLotEditorFocused ||
      showChartTradeSheet ||
      keyboardVisibleHeight <= 0 ||
      keyboardDockOffset <= 0
    ) {
      if (!footerLotEditorFocused || showChartTradeSheet || keyboardVisibleHeight <= 0) {
        keyboardDockSettleDeadlineRef.current = null;
      }
      return;
    }

    if (keyboardDockSettleDeadlineRef.current === null) {
      keyboardDockSettleDeadlineRef.current = Date.now() + 350;
    }
    if (Date.now() >= keyboardDockSettleDeadlineRef.current) {
      return;
    }

    // Retry loop state.
    let cancelled = false;
    let rafId: number | null = null;

    // Measure again until the offset is settled or the 350ms wall-clock budget elapses.
    const syncUntilDockSettles = () => {
      const deadline = keyboardDockSettleDeadlineRef.current;
      if (cancelled || deadline === null || Date.now() >= deadline) {
        return;
      }

      measureKeyboardDockAnchors(() => {
        if (cancelled) {
          return;
        }
        const metrics = syncKeyboardHeightFromMetrics();
        const activeDeadline = keyboardDockSettleDeadlineRef.current;
        if (metrics.dockOffset <= 0 || activeDeadline === null || Date.now() >= activeDeadline) {
          return;
        }

        rafId = requestAnimationFrame(syncUntilDockSettles);
      });
    };

    // Start on the next frame; stop the loop on cleanup.
    rafId = requestAnimationFrame(syncUntilDockSettles);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [
    footerLotEditorFocused,
    keyboardDockOffset,
    keyboardVisibleHeight,
    measureKeyboardDockAnchors,
    showChartTradeSheet,
    syncKeyboardHeightFromMetrics,
  ]);

  // While editing the footer lot, keep the chart page scrolled to the top so the lot row does not
  // jump when the keyboard height changes.
  // Do not auto-abort lot editing just because keyboard metrics are briefly 0.
  // That race closed the editor (and hid Sell/Lot/Buy) right as the keyboard
  // was opening. Commit only via blur/submit/chart-tap/finishFooterLotEditor.
  useEffect(() => {
    if (!footerLotEditorFocused || showChartTradeSheet) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      chartScrollRef.current?.scrollTo({ y: 0, animated: false });
    });

    return () => cancelAnimationFrame(frame);
  }, [footerLotEditorFocused, keyboardVisibleHeight, showChartTradeSheet]);

  // Opening the trade sheet closes the footer lot editor and picker; closing the sheet clears the
  // comment focus state.
  useEffect(() => {
    // Sheet opened: commit any in-flight footer lot draft before closing the footer lot tools
    // so switching from the footer lot editor to the trade sheet never drops a typed lot size.
    if (showChartTradeSheet) {
      if (footerLotEditorActiveRef.current || pendingAndroidCloseDraftRef.current !== null) {
        finishFooterLotEditorRef.current();
      }
      footerLotEditorActiveRef.current = false;
      footerLotKeyboardSeenOpenRef.current = false;
      if (androidFooterLotKeyboardSync) {
        androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
        androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
      }
      footerLotEditorInputRef.current?.blur();
      setFooterLotPickerMode(null);
      setFooterLotEditorFocused(false);
      setFooterLotEditorOpening(false);

      return;
    }

    // Sheet closed: the comment box is no longer active.
    setChartTradeCommentFocused(false);
    chartTradeCommentSubmitIntentRef.current = false;
  }, [androidFooterLotKeyboardSync, showChartTradeSheet]);

  // Leaving the Chart tab commits any pending footer lot edit before releasing GPU
  // translate mode (otherwise resetting translateMode=0 skips the keyboard 'closed' callback
  // and drops the newly typed lot size back to the previous value).
  useEffect(() => {
    if (!isScreenFocused) {
      if (footerLotEditorActiveRef.current || pendingAndroidCloseDraftRef.current !== null) {
        finishFooterLotEditorRef.current();
      }
      if (androidFooterLotKeyboardSync) {
        androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
        androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
      }
    }
  }, [androidFooterLotKeyboardSync, isScreenFocused]);

  // Every time the trade sheet opens, scroll its content back to the top.
  useEffect(() => {
    if (!showChartTradeSheet) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      chartTradeSheetScrollOffsetRef.current = 0;
      chartTradeSheetScrollRef.current?.scrollTo({ y: 0, animated: false });
    });

    return () => cancelAnimationFrame(frame);
  }, [showChartTradeSheet]);

  // Places the trade sheet at the right height when it is shown or hidden. The sheet slides up and
  // down by changing its vertical offset (translateY):
  // a bigger offset means lower on the screen.
  useEffect(() => {
    // Sheet hidden: move it fully off the bottom and reset the remembered position to "collapsed"
    // for the next time it opens.
    if (!showChartTradeSheet || chartTradeSheetMode === 'hidden') {
      chartTradeSheetLastVisibleOffsetRef.current = chartTradeSheetCollapsedTranslateY;
      chartTradeSheetTranslateY.value = chartTradeSheetHiddenTranslateY;
      chartTradeSheetDragStartY.value = chartTradeSheetCollapsedTranslateY;

      return;
    }

    // Sheet shown: return to where the user left it, kept between fully expanded and collapsed.
    const nextTranslateY = Math.min(
      chartTradeSheetCollapsedTranslateY,
      Math.max(chartTradeSheetExpandedTranslateY, chartTradeSheetLastVisibleOffsetRef.current),
    );

    // Move the sheet there and use it as the start point of the next drag.
    chartTradeSheetTranslateY.value = nextTranslateY;
    chartTradeSheetDragStartY.value = nextTranslateY;
  }, [
    chartTradeSheetCollapsedTranslateY,
    chartTradeSheetDragStartY,
    chartTradeSheetExpandedTranslateY,
    chartTradeSheetHiddenTranslateY,
    chartTradeSheetLastVisibleOffsetRef,
    chartTradeSheetMode,
    chartTradeSheetTranslateY,
    showChartTradeSheet,
  ]);

  // Animated style that moves the trade sheet up and down. It runs on the UI thread (Reanimated),
  // so dragging stays smooth even when JavaScript is busy.
  const chartTradeSheetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: chartTradeSheetTranslateY.value }],
  }));

  // Drag gesture on the trade sheet header: the user can pull the sheet up, push it down, or swipe
  // it away. The callbacks inside run on the UI thread.
  const chartTradeSheetDragGesture = useMemo(
    () =>
      Gesture.Pan()

        // Slightly larger activation so body ScrollView vertical scrolls are
        // not stolen by the sheet-drag pan on the header region.
        .activeOffsetY([-10, 10])

        // A mostly sideways move is not a sheet drag.
        .failOffsetX([-20, 20])

        // Finger down: remember where the sheet was.
        .onBegin(() => {
          chartTradeSheetDragStartY.value = chartTradeSheetTranslateY.value;
        })

        // Finger moves: follow the finger, but never above fully expanded or below fully hidden.
        .onUpdate((event) => {
          chartTradeSheetTranslateY.value = Math.min(
            chartTradeSheetHiddenTranslateY,
            Math.max(
              chartTradeSheetExpandedTranslateY,
              chartTradeSheetDragStartY.value + event.translationY,
            ),
          );
        })

        // Finger lifted: decide where the sheet stops.
        .onEnd((event) => {
          const current = chartTradeSheetTranslateY.value;

          // Dragged clearly below the collapsed size, or flicked down fast: close the sheet.
          // runOnJS calls the normal JavaScript function from the UI thread.
          const hideOffsetThreshold = chartTradeSheetCollapsedTranslateY + 24;

          if (
            current > hideOffsetThreshold ||
            (event.velocityY > 900 && current > chartTradeSheetCollapsedTranslateY - 6)
          ) {
            runOnJS(snapTradeSheet)('hidden');
            return;
          }

          // Otherwise stay at the dragged height, kept between expanded and collapsed.
          // Preserve the exact visible height chosen by the drag. Only the
          // narrow below-collapsed dismissal band settles back to collapsed.
          const restingOffset = Math.min(
            chartTradeSheetCollapsedTranslateY,
            Math.max(chartTradeSheetExpandedTranslateY, current),
          );

          // Settle there with a short spring animation that does not overshoot.
          chartTradeSheetTranslateY.value = withSpring(restingOffset, {
            damping: 30,
            stiffness: 320,
            mass: 0.7,
            overshootClamping: true,
          });

          // Remember the new place and tell the screen if the sheet now counts as collapsed or
          // expanded.
          chartTradeSheetDragStartY.value = restingOffset;
          runOnJS(commitChartTradeSheetOffset)(restingOffset);
        })

        // Gesture over (also when cancelled): the next drag starts from the current place.
        .onFinalize(() => {
          chartTradeSheetDragStartY.value = chartTradeSheetTranslateY.value;
        }),
    [
      chartTradeSheetCollapsedTranslateY,
      commitChartTradeSheetOffset,
      chartTradeSheetDragStartY,
      chartTradeSheetExpandedTranslateY,
      chartTradeSheetHiddenTranslateY,
      chartTradeSheetTranslateY,
      snapTradeSheet,
    ],
  );

  // Facts about the order the trade sheet is building right now. A pending order (Buy Limit, Sell
  // Stop, ...) also shows a preview line on the chart.
  const isPendingChartOrder = isPendingChartOrderType(chartTradeOrderType);
  const chartPendingPreviewActive = showChartTradeSheet && isPendingChartOrder;

  // Keep one stable sheet shell across Market Execution and every pending tab.
  // Only the order-specific content should change when the user switches tabs.
  const useMtPendingTradeSheetLayout = false;

  // Stop Limit orders have a second price (the limit price).
  const isStopLimitChartOrder = isStopLimitChartOrderType(chartTradeOrderType);

  // Keep auxiliary order metadata visible on every chart trade tab so
  // Market Execution and all pending-order variants share one consistent form.
  const showChartTradeExpiration = true;
  const showChartTradeComment = true;

  // Buy or sell side of the order type.
  const chartTradeSheetSide = getChartOrderSide(chartTradeOrderType);

  // Price the order would open at: the pending price, or the live ask for a buy and the live bid
  // for a sell (buy at ask, sell at bid).
  const chartTradeEntryPrice = isPendingChartOrder
    ? pendingEntryPrice(normalizePendingOrderType(chartTradeOrderType) ?? '', chartTradePrice, chartTradeStopLimitPrice)
    : chartTradeSheetSide === 'buy'
      ? chartAsk
      : chartBid;

  // Can the server take SL/TP on a new market order yet?
  const newMarketOrderProtectionBackendLocked =
    isNewMarketOrderProtectionBackendLocked();

  // SL/TP editing is blocked when signed out, or when the server does not support it for this kind
  // of order.
  const chartProtectionBackendLocked = !isLoggedIn || (chartDirectProtectionActive
    ? newMarketOrderProtectionBackendLocked
    : isChartTradeProtectionBackendLocked(chartTradeOrderType));

  // In direct mode (SL/TP chosen on the chart for the next market order), these are the SL and TP
  // to attach to that order. Otherwise they are left out.
  const directMarketStopLossPrice =
    chartDirectProtectionActive &&
      !newMarketOrderProtectionBackendLocked &&
      chartTradeSlEnabled
      ? chartTradeSlPrice
      : undefined;

  const directMarketTakeProfitPrice =
    chartDirectProtectionActive &&
      !newMarketOrderProtectionBackendLocked &&
      chartTradeTpEnabled
      ? chartTradeTpPrice
      : undefined;

  // Id of the current direct SL/TP draft, so an old order result can be matched to it.
  const directMarketProtectionDraftId = chartDirectProtectionActive
    ? chartProtectionDraftIdRef.current ?? undefined
    : undefined;

  // Checks if the SL and TP in the sheet are on the correct side of the entry and far enough away.
  // When the sheet is closed or SL/TP is blocked, return the module-level frozen valid constant.
  const chartTradeProtectionValidation = useMemo(() => (
    !showChartTradeSheet || chartProtectionBackendLocked
      ? EMPTY_FROZEN_PROTECTION_VALIDATION
      : validateChartTradeProtectionLevels({
        side: chartTradeSheetSide,
        entryPrice: chartTradeEntryPrice,
        slEnabled: chartTradeSlEnabled,
        slPrice: chartTradeSlPrice,
        tpEnabled: chartTradeTpEnabled,
        tpPrice: chartTradeTpPrice,
        pointSize: chartProtectionTickSize ?? 0,
      })
  ), [
    chartProtectionBackendLocked,
    chartProtectionTickSize,
    chartTradeEntryPrice,
    chartTradeSheetSide,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    showChartTradeSheet,
  ]);

  // Whether the "Place" button for a pending order is on. It is kept "stable" so it does not blink
  // on and off with every small price tick near the limit.
  const [stablePendingTradePlaceButtonEnabled, setStablePendingTradePlaceButtonEnabled] = useState(true);
  const stablePendingTradePlaceButtonEnabledRef = useRef(true);
  const pendingTradeValidationConfigKeyRef = useRef<string | null>(null);

  // Recalculates the stable on/off state of the pending "Place" button when prices change.
  useEffect(() => {
    // Market order or hidden trade sheet: reset only if currently false.
    if (!isPendingChartOrder) {
      pendingTradeValidationConfigKeyRef.current = null;
      if (!stablePendingTradePlaceButtonEnabledRef.current) {
        stablePendingTradePlaceButtonEnabledRef.current = true;
        setStablePendingTradePlaceButtonEnabled(true);
      }
      return;
    }
    if (!showChartTradeSheet) {
      return;
    }

    // When the user changed the order (type or prices), start fresh from the plain check. When
    // only the market moved, the previous state is kept unless the change is clear.
    const nextConfigKey = `${chartTradeOrderType}:${chartTradePrice}:${chartTradeStopLimitPrice}`;
    const shouldResetFromRawValidity = pendingTradeValidationConfigKeyRef.current !== nextConfigKey;
    const minDistance = pendingMinimumDistance({
      digits: displayDecimals,
      stopsLevel: chartInstrumentMeta?.stopsLevel,
    });

    // Plain check: is the pending price on the allowed side of bid/ask and far enough away?
    const rawValidity = isPendingChartTradeValid({
      orderType: chartTradeOrderType,
      entryPrice: chartTradePrice,
      stopLimitPrice: chartTradeStopLimitPrice,
      bid: chartPendingLiveBid,
      ask: chartPendingLiveAsk,
      pointSize: chartPointSize,
      minDistance,
    });

    // Apply the stable rule (with a small tolerance) on top of the previous state, and only call
    // setState when the boolean actually flips.
    const nextEnabled = resolveStablePendingChartTradeEnabled({
      orderType: chartTradeOrderType,
      entryPrice: chartTradePrice,
      stopLimitPrice: chartTradeStopLimitPrice,
      bid: chartPendingLiveBid,
      ask: chartPendingLiveAsk,
      pointSize: chartPointSize,
      minDistance,
      previouslyEnabled: shouldResetFromRawValidity
        ? rawValidity
        : stablePendingTradePlaceButtonEnabledRef.current,
    });

    // Remember which order setup this result belongs to.
    pendingTradeValidationConfigKeyRef.current = nextConfigKey;

    if (stablePendingTradePlaceButtonEnabledRef.current !== nextEnabled) {
      stablePendingTradePlaceButtonEnabledRef.current = nextEnabled;
      setStablePendingTradePlaceButtonEnabled(nextEnabled);
    }
  }, [
    chartPendingLiveAsk,
    chartPendingLiveBid,
    chartPointSize,
    chartTradeOrderType,
    chartTradePrice,
    chartTradeStopLimitPrice,
    isPendingChartOrder,
    displayDecimals,
    chartInstrumentMeta?.stopsLevel,
    showChartTradeSheet,
  ]);

  // The pending "Place" button is greyed out when: the server does not support the type, an order
  // is being sent, there is no fresh price, the price is not valid, or SL/TP are wrong.
  const disablePendingTradePlaceButton = isPendingChartOrder
    ? isPendingOrderPlacementBackendLocked(chartTradeOrderType)
    || chartPendingOrderSubmitting
    || !chartPendingQuoteAvailability.allowed
    || !stablePendingTradePlaceButtonEnabled
    || !chartTradeProtectionValidation.valid
    : false;

  // Main button colour: blue for buy, the sell colour (red) for sell.
  const chartTradeCtaColor = chartTradeSheetSide === 'buy' ? BLUE : T.trading.sell.primary;

  // Rough margin (money the broker holds while the trade is open) for 1 lot:
  // contract size times price divided by the account leverage (100 if unknown).
  const chartTradeMarginPerLot = useMemo(() => {
    const leverage = accountSummary?.leverage || 100;
    const contractSize = getChartTradeContractSize(chartSymbol);
    const referencePrice = chartTradeEntryPrice > 0 ? chartTradeEntryPrice : chartAsk;

    // No price yet: we cannot estimate.
    if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
      return 0;
    }

    return (contractSize * referencePrice) / leverage;
  }, [accountSummary?.leverage, chartAsk, chartSymbol, chartTradeEntryPrice]);

  // Rough margin for the chosen lot size.
  const chartTradeMarginEstimate = useMemo(() => {
    if (!Number.isFinite(chartTradeMarginPerLot) || chartTradeMarginPerLot <= 0) {
      return 0;
    }

    return tradeVolume * chartTradeMarginPerLot;
  }, [chartTradeMarginPerLot, tradeVolume]);

  // The user drags a preview line of the new order on the chart (entry, stop-limit, SL or TP).
  // This saves the dragged price in the trade sheet.
  const applyChartTradePreviewDragPrice = useCallback(
    (dragKey: ChartTradePreviewDragKey, rawPrice: number) => {
      // Ignore it when neither the trade sheet nor direct SL/TP mode is open, or the price is bad.
      if (
        (!showChartTradeSheet && !chartDirectProtectionActive) ||
        !Number.isFinite(rawPrice) ||
        rawPrice <= 0
      ) {
        return;
      }

      // Round to the symbol's price step.
      const nextPrice = roundTradePrice(rawPrice);
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        return;
      }

      // Which line was dragged. Each case only applies when that line makes sense right now, and
      // only saves when the value really changed (to avoid needless redraws).
      switch (dragKey) {
        // Entry line: only pending orders have a movable entry price.
        case 'entry':
          if (!isPendingChartOrder) {
            return;
          }
          setChartTradePrice((current) => (current === nextPrice ? current : nextPrice));
          return;

        // Stop-limit line: only for Stop Limit orders.
        case 'stopLimit':
          if (!isStopLimitChartOrder) {
            return;
          }
          setChartTradeStopLimitPrice((current) => (current === nextPrice ? current : nextPrice));
          return;

        // SL line: only when SL is turned on.
        case 'sl':
          if (!chartTradeSlEnabled) {
            return;
          }
          setChartTradeSlPrice((current) => (current === nextPrice ? current : nextPrice));
          return;

        // TP line: only when TP is turned on.
        case 'tp':
          if (!chartTradeTpEnabled) {
            return;
          }
          setChartTradeTpPrice((current) => (current === nextPrice ? current : nextPrice));
          return;
      }
    },
    [
      chartTradeSlEnabled,
      chartTradeTpEnabled,
      chartDirectProtectionActive,
      isPendingChartOrder,
      isStopLimitChartOrder,
      roundTradePrice,
      showChartTradeSheet,
    ],
  );

  // Latest copies of the drag previews and of the selected position, kept in refs so the callbacks
  // below always read current values without being rebuilt.
  const chartPositionStopPreviewValuesRef = useRef(chartPositionStopDragPreviews);
  chartPositionStopPreviewValuesRef.current = chartPositionStopDragPreviews;
  const chartPositionStopSelectionRef = useRef({ id: String(chartTradePositionStopTarget?.id ?? ''), symbol: chartSymbol });
  chartPositionStopSelectionRef.current = { id: String(chartTradePositionStopTarget?.id ?? ''), symbol: chartSymbol };

  // Removes the temporary "being dragged" price of an open position's SL or TP line. If an
  // expected price is given, it only removes it when it still matches, so a newer drag of the same
  // line is not wiped out by an older request finishing.
  const clearChartPositionStopDragPreview = useCallback((
    dragKey: string,
    expectedPrice?: number,
  ) => {
    // A newer drag replaced this one: keep it.
    const currentPrice = chartPositionStopPreviewValuesRef.current[dragKey];
    if (expectedPrice !== undefined && currentPrice !== expectedPrice) return;

    // Drop the preview from the ref copy.
    const remainingPreviews = { ...chartPositionStopPreviewValuesRef.current };
    delete remainingPreviews[dragKey];
    chartPositionStopPreviewValuesRef.current = remainingPreviews;

    // If this position is the one shown in the trade sheet, put its real broker SL/TP back into
    // the sheet fields (the drag did not stick or has finished).
    const target = parseChartPositionStopDragKey(dragKey);
    if (target && chartPositionStopSelectionRef.current.id === target.positionId) {
      const position = usePositionsState.getState().positions.find(row => String(row.id) === target.positionId);
      if (position && normalizeChartOverlaySymbol(position.symbol) === normalizeChartOverlaySymbol(chartPositionStopSelectionRef.current.symbol)) {
        const brokerLevel = Number(target.kind === 'sl' ? position.sl : position.tp) || 0;
        if (target.kind === 'sl') { setChartTradeSlPrice(brokerLevel); setChartTradeSlEnabled(brokerLevel > 0); }
        else { setChartTradeTpPrice(brokerLevel); setChartTradeTpEnabled(brokerLevel > 0); }
      }
    }

    // Remove the preview from screen state too, with the same "newer drag wins" rule.
    setChartPositionStopDragPreviews((current) => {
      if (!Object.prototype.hasOwnProperty.call(current, dragKey)) {
        return current;
      }

      if (
        expectedPrice !== undefined &&
        current[dragKey] !== expectedPrice
      ) {
        // A newer drag for the same ticket/kind has already replaced this
        // request. Its visual draft must survive the older job settling.
        return current;
      }

      const next = { ...current };
      delete next[dragKey];

      return next;
    });
  }, []);

  // Immediately restores or removes a rejected/cancelled position SL/TP line inside the WebView
  // so a wrong-side or broker-rejected drag never stays visually stuck behind the error popup.
  const revertChartPositionStopOverlayInWebView = useCallback((dragKey: string) => {
    const target = parseChartPositionStopDragKey(dragKey);
    if (!target || !webViewRef.current) return;
    const latestPosition = usePositionsState.getState().positions.find(
      (row) => String(row.id) === target.positionId,
    );
    const brokerLevel = latestPosition
      ? (Number(target.kind === 'sl' ? latestPosition.sl : latestPosition.tp) || 0)
      : 0;
    injectChartScript(`
      if (typeof window.revertOverlayPositionStopDragLine === 'function') {
        window.revertOverlayPositionStopDragLine(${JSON.stringify(dragKey)}, ${brokerLevel});
      }
    `);
  }, [injectChartScript]);

  // The user let go of an open position's SL or TP line after dragging it. Sends the new level to
  // the server; the other level stays as it is.
  const commitChartPositionStopDrag = useCallback(
    (target: ChartPositionStopDragTarget, rawPrice: number) => {
      const dragKey = buildChartPositionStopDragKey(target.positionId, target.kind);
      const nextPrice = roundTradePrice(rawPrice);

      // Bad price: just drop the preview and revert the chart line immediately.
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        clearChartPositionStopDragPreview(dragKey);
        revertChartPositionStopOverlayInWebView(dragKey);
        return;
      }

      // Find the position again from the latest data; it may have been closed meanwhile.
      const latestPositions = usePositionsState.getState().positions;
      const position = latestPositions.find((item) => String(item.id) === target.positionId);

      // The position is gone: tell the user and drop the preview.
      if (!position) {
        const feedback = createFrontendTradingError(
          'Position Not Found',
          'The selected position is no longer open. Refresh positions and try again.',
        );

        setTradeFeedback({ visible: true, type: 'error', title: feedback.title, message: feedback.message });
        clearChartPositionStopDragPreview(dragKey);
        revertChartPositionStopOverlayInWebView(dragKey);

        return;
      }

      // Keep the level that was not dragged, change the dragged one.
      const previousSl = Number(position.sl) > 0 ? Number(position.sl) : 0;
      const previousTp = Number(position.tp) > 0 ? Number(position.tp) : 0;
      const requestedSl = target.kind === 'sl' ? nextPrice : previousSl;
      const requestedTp = target.kind === 'tp' ? nextPrice : previousTp;

      // Send the change. When the request finishes, the preview is removed and the real level from
      // the broker shows. If the request was rejected locally, revert the chart line immediately.
      const accepted = commitChartPositionStopLevels(
        position.id,
        requestedSl,
        requestedTp,
        () => {
          clearChartPositionStopDragPreview(dragKey, nextPrice);
          revertChartPositionStopOverlayInWebView(dragKey);
        },
      );

      if (!accepted) {
        clearChartPositionStopDragPreview(dragKey, nextPrice);
        revertChartPositionStopOverlayInWebView(dragKey);
      }
    },
    [
      clearChartPositionStopDragPreview,
      commitChartPositionStopLevels,
      revertChartPositionStopOverlayInWebView,
      roundTradePrice,
    ],
  );

  const flushPendingPositionStopDragMove = useCallback(() => {
    const pending = pendingPositionStopDragMoveRef.current;
    pendingPositionStopDragMoveRef.current = null;
    if (!pending) {
      return;
    }
    const { dragPreviewKey, oppositePreviewKey, targetPositionId, targetKind, roundedNextPrice } = pending;

    setChartPositionStopDragPreviews((current) => {
      const hasOpposite = Object.prototype.hasOwnProperty.call(current, oppositePreviewKey);
      if (!hasOpposite && current[dragPreviewKey] === roundedNextPrice) {
        return current;
      }
      const next = { ...current, [dragPreviewKey]: roundedNextPrice };
      if (hasOpposite) {
        delete next[oppositePreviewKey];
      }
      return next;
    });

    if (chartPositionStopSelectionRef.current.id === targetPositionId) {
      if (targetKind === 'sl') {
        setChartTradeSlEnabled((current) => (current === true ? current : true));
        setChartTradeSlPrice((current) => (current === roundedNextPrice ? current : roundedNextPrice));
      } else {
        setChartTradeTpEnabled((current) => (current === true ? current : true));
        setChartTradeTpPrice((current) => (current === roundedNextPrice ? current : roundedNextPrice));
      }
    }
  }, []);

  // Handles drag messages from the chart WebView for an open position's SL or TP line. Returns
  // true when the message was about such a line (handled here), false otherwise.
  const handleChartPositionStopDragMessage = useCallback(
    (msg: any) => {
      // Not a position SL/TP drag: let other handlers take it.
      const target = parseChartPositionStopDragKey(msg?.dragKey);
      if (!target) {
        return false;
      }

      // Changing positions is not allowed now: swallow the message and change nothing.
      // A stale WebView payload may still contain a position drag key from
      // before a broker/capability transition. Consume it without changing
      // local state or reaching the mutation path while modification is locked.
      if (existingPositionModifyBackendLocked) {
        return true;
      }

      const phase = msg?.phase;
      const dragPreviewKey = buildChartPositionStopDragKey(
        target.positionId,
        target.kind,
      );
      const oppositeKind: 'sl' | 'tp' = target.kind === 'sl' ? 'tp' : 'sl';
      const oppositePreviewKey = buildChartPositionStopDragKey(
        target.positionId,
        oppositeKind,
      );

      // Drag started: close direct SL/TP mode and the tap menu, release iOS scroll-pause so live
      // Bid/Ask ticks keep streaming during SL/TP drag (matching Android), and select this position.
      if (phase === 'start') {
        chartTradeLineDragActiveRef.current = true;
        if (Platform.OS === 'ios' && chartTouchScrollPauseHeldRef.current) {
          chartTouchScrollPauseHeldRef.current = false;
          endIosScrollPause(0);
        }
        if (Object.prototype.hasOwnProperty.call(chartPositionStopPreviewValuesRef.current, oppositePreviewKey)) {
          clearChartPositionStopDragPreview(oppositePreviewKey);
        }
        clearChartDirectProtectionDraft();
        closeChartTapMenu();
        if (selectedChartPositionTicket !== target.positionId) {
          handleSelectChartPositionTicket(target.positionId);
        }
      }

      // Drag cancelled: cancel any queued move commit, drop the preview and snap the WebView line back.
      if (phase === 'cancel') {
        if (positionStopDragMoveFrameRef.current !== null) {
          cancelAnimationFrame(positionStopDragMoveFrameRef.current);
          positionStopDragMoveFrameRef.current = null;
        }
        pendingPositionStopDragMoveRef.current = null;
        clearChartPositionStopDragPreview(dragPreviewKey);
        revertChartPositionStopOverlayInWebView(dragPreviewKey);
        if (Object.keys(chartPositionStopPreviewValuesRef.current).length === 0) {
          chartTradeLineDragActiveRef.current = false;
        }
        return true;
      }

      // Unknown phase: ignore.
      if (phase !== 'start' && phase !== 'move' && phase !== 'end') {
        return true;
      }

      // Ignore a stale in-flight 'move' whose dragKey was already cancelled/flipped to the
      // opposite SL/TP side (prevents async bridge latency on iOS from showing both SL & TP).
      if (
        phase === 'move' &&
        !Object.prototype.hasOwnProperty.call(chartPositionStopPreviewValuesRef.current, dragPreviewKey)
      ) {
        return true;
      }

      // Ignore messages without a valid price.
      const nextPrice = typeof msg?.price === 'number' ? msg.price : NaN;
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        return true;
      }

      // Store the rounded price as the preview, so the line and label show it while dragging.
      const roundedNextPrice = roundTradePrice(nextPrice);

      // Update the ref synchronously once (avoiding unconditional spread+delete when unchanged).
      const prevPreviewMap = chartPositionStopPreviewValuesRef.current;
      const hadOpposite = Object.prototype.hasOwnProperty.call(prevPreviewMap, oppositePreviewKey);
      if (hadOpposite || prevPreviewMap[dragPreviewKey] !== roundedNextPrice) {
        const nextPreviewMap = { ...prevPreviewMap, [dragPreviewKey]: roundedNextPrice };
        if (hadOpposite) {
          delete nextPreviewMap[oppositePreviewKey];
        }
        chartPositionStopPreviewValuesRef.current = nextPreviewMap;
      }

      pendingPositionStopDragMoveRef.current = {
        dragPreviewKey,
        oppositePreviewKey,
        targetPositionId: target.positionId,
        targetKind: target.kind,
        roundedNextPrice,
      };

      if (phase === 'move') {
        // Coalesce rapid 'move' commits onto a single rAF so React reconciles at most once/frame.
        if (positionStopDragMoveFrameRef.current === null) {
          positionStopDragMoveFrameRef.current = requestAnimationFrame(() => {
            positionStopDragMoveFrameRef.current = null;
            flushPendingPositionStopDragMove();
          });
        }
      } else {
        // 'start' and 'end' flush synchronously so drag onset and release commit immediately.
        if (positionStopDragMoveFrameRef.current !== null) {
          cancelAnimationFrame(positionStopDragMoveFrameRef.current);
          positionStopDragMoveFrameRef.current = null;
        }
        flushPendingPositionStopDragMove();
      }

      // Finger lifted: send the new level to the server.
      if (phase === 'end') {
        chartTradeLineDragActiveRef.current = false;
        commitChartPositionStopDrag(target, nextPrice);
      }

      return true;
    },
    [
      clearChartDirectProtectionDraft,
      clearChartPositionStopDragPreview,
      closeChartTapMenu,
      commitChartPositionStopDrag,
      existingPositionModifyBackendLocked,
      flushPendingPositionStopDragMove,
      handleSelectChartPositionTicket,
      revertChartPositionStopOverlayInWebView,
      roundTradePrice,
      selectedChartPositionTicket,
    ],
  );

  // Handles drag messages from the chart WebView for the preview lines of a new order (entry,
  // stop-limit, SL, TP).
  const handleChartTradePreviewDragMessage = useCallback(
    (msg: any) => {
      const dragKey = msg?.dragKey;

      // Not one of our lines: ignore.
      if (dragKey !== 'entry' && dragKey !== 'stopLimit' && dragKey !== 'sl' && dragKey !== 'tp') {
        return;
      }

      // SL/TP cannot be used right now: ignore SL/TP drags.
      if ((dragKey === 'sl' || dragKey === 'tp') && chartProtectionBackendLocked) {
        return;
      }

      // A drag starts: close the tap menu so it does not cover the line.
      if (msg?.phase === 'start') {
        closeChartTapMenu();
      }

      // Ignore bad prices and unknown phases, then save the dragged price.
      const nextPrice = typeof msg?.price === 'number' ? msg.price : NaN;
      if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
        return;
      }

      const phase = msg?.phase;
      if (phase !== 'start' && phase !== 'move' && phase !== 'end' && phase !== 'cancel') {
        return;
      }

      applyChartTradePreviewDragPrice(dragKey, nextPrice);
    },
    [applyChartTradePreviewDragPrice, chartProtectionBackendLocked, closeChartTapMenu],
  );

  // Free margin and balance of the account. The server may send names in camelCase or snake_case,
  // so both are read. The live balance wins when we have it.
  const accountFreeMargin = Number((accountSummary as any)?.freeMargin ?? (accountSummary as any)?.free_margin ?? 0);
  const accountBalance = Number(liveAccountBalance > 0 ? liveAccountBalance : ((accountSummary as any)?.balance ?? 0));

  // Largest lot size the free margin allows, and the same number as display text.
  const chartTradeMaxVolume = useMemo(
    () => resolveMaxTradeVolumeForMargin(accountFreeMargin, chartTradeMarginPerLot, tradeVolumeBounds),
    [accountFreeMargin, chartTradeMarginPerLot, tradeVolumeBounds],
  );

  const chartTradeMaxVolumeDisplay = useMemo(
    () => (chartTradeMaxVolume > 0 ? formatLooseTradeVolumeLabel(chartTradeMaxVolume, tradeVolumeBounds) : '0'),
    [chartTradeMaxVolume, tradeVolumeBounds],
  );

  // Fixed switches: the floating comment editor is turned off, so it has no offset.
  // The comment editor is always inline inside the trade sheet ScrollView.
  // No floating/detached comment editor – the ScrollView auto-scrolls to
  // keep the focused TextInput visible, and keyboard compensation keeps
  // the trade sheet at its full height on Android.
  const showFloatingChartTradeCommentEditor = false;
  const floatingChartTradeCommentOffset = 0;

  // Trade sheet open and a text box or keyboard is active: freeze the sheet host height.
  // Freeze host/viewport height while the lot keyboard or trade sheet inputs
  // are active so the horizontal candle chart does not blink/shrink on either
  // platform (Android adjustResize + iOS keyboard layout animation).
  const shouldFreezeChartTradeSheetHostHeight =
    showChartTradeSheet &&
    (chartTradeCommentFocused || footerLotEditorFocused || keyboardVisibleHeight > 0);

  // Footer lot editor in use (or keyboard up) with the sheet closed: freeze the chart size.
  const shouldFreezeFooterLotChartViewport =
    !showChartTradeSheet &&
    (footerLotEditorFocused || footerLotEditorOpening || keyboardVisibleHeight > 0);

  // Either case means: do not resize the chart while the keyboard comes and goes.
  const shouldFreezeChartViewportResize =
    shouldFreezeChartTradeSheetHostHeight || shouldFreezeFooterLotChartViewport;

  // Fixed height for the sheet layer while frozen; 0 means "fill the parent as normal".
  // When the keyboard is visible and the freeze is active, give the overlay
  // layer an explicit fixed height equal to the frozen host height. This
  // makes the layer independent of parent bounds (which shrink due to
  // adjustResize). When the keyboard is not visible, use 0 to signal
  // "use absoluteFill as normal".
  const chartTradeSheetFrozenLayerHeight =
    shouldFreezeChartTradeSheetHostHeight && chartTradeSheetPresentationHostHeight > 0
      ? chartTradeSheetPresentationHostHeight
      : 0;

  // No extra space is kept for a footer dock under the sheet.
  const chartTradeSheetFooterDockReserve = 0;

  // Space at the bottom of the sheet content: safe area (phone edge or home bar), plus room for
  // the keyboard when it is open.
  const chartTradeSheetContentBottomPadding = (
    safeInsets.bottom +
    chartTradeSheetFooterDockReserve +
    (keyboardInset > 0 ? keyboardInset + 16 : 14)
  );

  // Where the floating footer trade row (Sell / lot / Buy) goes while the lot keyboard is open:
  // whether to mount it, whether it is visible, and how far above the keyboard it sits.
  const {
    shouldMountFloatingFooterTradeRow,
    isFloatingFooterTradeRowVisible,
    footerTradeRowKeyboardOffset,
  } = resolveFooterTradeRowState({
    platform: Platform.OS,
    footerLotEditorFocused,
    footerLotEditorOpening,
    showChartTradeSheet,
    keyboardVisibleHeight,
    keyboardDockOffset,
    keyboardResizesHost: androidFooterHostResizedForKeyboard,
  });

  // Hide the bottom tab bar while the user types a comment in the trade sheet.
  const shouldHideChartTabBarForInlineInput = shouldHideChartTabBarForTradeInput({
    showChartTradeSheet,
    chartTradeCommentFocused,
  });

  // Animated empty space that keeps room for the floating trade row, so the chart under it does
  // not jump. A shared value lives on the UI thread and can be animated there.
  const floatingFooterTradeReserveHeight = useSharedValue(0);
  const floatingFooterTradeReserveAnimatedStyle = useAnimatedStyle(() => ({
    minHeight: floatingFooterTradeReserveHeight.value,
  }));

  // On Android and iOS bottom single-chart mode, keep the inline footer row
  // persistently mounted and translate it purely on the GPU (zero floating-dock
  // unmount/remount or synthetic blur handoff).
  const useNativeGpuInlineFooterLot =
    (Platform.OS === 'android' || Platform.OS === 'ios') &&
    (androidFooterLotKeyboardSync != null || isAndroidAnimatedKeyboardInsetActive()) &&
    !showChartTradeSheet &&
    !chartWindows.isSplit &&
    chartOneClickPanelAtBottom &&
    !isChartExpanded;
  const effectiveMountFloatingFooterTradeRow = useNativeGpuInlineFooterLot
    ? false
    : shouldMountFloatingFooterTradeRow;
  const effectiveFloatingFooterTradeRowVisible = useNativeGpuInlineFooterLot
    ? false
    : isFloatingFooterTradeRowVisible;

  // On iOS, when the portaled compact SL/TP & Pending Order sheet replaces the concealed
  // floating Liquid Glass menubar with Home Indicator clearance, lift the inline Sell/Lot/Buy
  // row by the exact height delta via GPU translateY (zero WebView reflow, zero overlap).
  const iosTradeSheetFooterLift =
    Platform.OS === 'ios' &&
      showChartTradeSheet &&
      chartTradeSheetPortalEnabled &&
      !isChartExpanded
      ? Math.max(0, chartTradeSheetCollapsedHeight - chartBottomTabBarHeight)
      : 0;
  const iosTradeSheetFooterLiftShared = useSharedValue(iosTradeSheetFooterLift);
  useEffect(() => {
    iosTradeSheetFooterLiftShared.value = iosTradeSheetFooterLift;
  }, [iosTradeSheetFooterLift, iosTradeSheetFooterLiftShared]);

  // Bottom inline trade row style: pure transform-only GPU translateY on both
  // Android and iOS while the footer lot editor is active so SELL/LOT/BUY glides
  // locked 1-to-1 with the keyboard (and iOS Apply bar) across all 60/120Hz devices.
  const bottomFooterTradeAnimatedStyle = useAnimatedStyle(() => {
    if (Platform.OS === 'android') {
      const translateY =
        androidFooterLotTranslateModeShared.value === 1
          ? -androidFooterLotLiftShared.value
          : 0;

      return {
        transform: [{ translateY }],
      };
    }

    if (Platform.OS === 'ios') {
      const keyboardLift =
        androidFooterLotTranslateModeShared.value === 1
          ? Math.max(
            0,
            androidFooterLotKeyboardHeightShared.value - iosFooterRestingBottomGapShared.value,
          )
          : 0;
      const translateY = -Math.max(keyboardLift, iosTradeSheetFooterLiftShared.value);

      return {
        transform: [{ translateY }],
      };
    }

    return {
      minHeight: floatingFooterTradeReserveHeight.value,
    };
  });

  // While the footer lot editor is in use, keep the chart area at its last measured height.
  const frozenFooterLotChartViewportStyle =
    shouldFreezeFooterLotChartViewport && chartTapMenuBounds.height > 0
      ? { minHeight: chartTapMenuBounds.height }
      : null;

  // Account currency, used for money values (USD when unknown).
  const accountCurrency = accountSummary?.currency || 'USD';

  // A key that changes when anything that affects the open position labels changes: the symbol
  // scope, account currency, the positions, "show buy/sell trades", and the trade line colors.
  const chartOpenPositionLabelPatchContextKey = useMemo(
    () => JSON.stringify([
      chartTradeDisplayQuoteScopeKey,
      accountCurrency,
      chartPositionStructuralSignature,
      chartShowOnChart.buyTrade,
      chartShowOnChart.sellTrade,
      resolvedChartColors.tradeOpen,
      resolvedChartColors.tradeTpSl,
      resolvedChartColors.tradeStopOut,
      T.trading.sell.primary,
    ]),
    [
      T.trading.sell.primary,
      accountCurrency,
      chartPositionStructuralSignature,
      chartShowOnChart.buyTrade,
      chartShowOnChart.sellTrade,
      chartTradeDisplayQuoteScopeKey,
      resolvedChartColors.tradeOpen,
      resolvedChartColors.tradeStopOut,
      resolvedChartColors.tradeTpSl,
    ],
  );

  // Subscribe to the 0–3 cross-currency quote pair(s) needed to convert this chart symbol's
  // projected SL/TP P&L from `profitCurrency` into `accountCurrency` (e.g. NZDUSD when viewing
  // EURNZD on a USD account, or direct cross + USD legs for non-USD cross accounts). Zero extra
  // subscriptions for *USD pairs and self-pairs like USDJPY.
  const chartConversionSymbols = useMemo(
    () => {
      const liveQuoteSymbols = Object.keys(getRegisteredConversionQuotes());
      const hasCatalog = Array.isArray(apiSymbolsData);
      const candidateSymbols = liveQuoteSymbols.length > 0 || hasCatalog
        ? Array.from(new Set([...liveQuoteSymbols, ...(hasCatalog ? availableSymbols : [])]))
        : [];
      return resolveRequiredConversionSymbols(
        chartSymbol,
        accountCurrency,
        chartInstrumentMeta?.profitCurrency ?? chartLiveQuote?.profitCurrency,
        candidateSymbols,
      );
    },
    [accountCurrency, apiSymbolsData, availableSymbols, chartInstrumentMeta?.profitCurrency, chartLiveQuote?.profitCurrency, chartSymbol],
  );
  const chartConversionActive =
    chartRuntimeActive &&
    chartConversionSymbols.length > 0 &&
    (showChartTradeSheet || chartDirectProtectionActive || positions.length > 0);
  useWatchlistLiveQuotes(
    chartConversionSymbols,
    chartConversionActive,
    { restFallbackActive: chartConversionActive },
  );
  const chartConversionPrimaryQuote = useLiveQuoteSnapshot(
    chartConversionSymbols[0] ?? '',
    chartConversionActive,
    1_500,
  );
  const chartConversionSecondaryQuote = useLiveQuoteSnapshot(
    chartConversionSymbols[1] ?? '',
    chartConversionActive && chartConversionSymbols.length > 1,
    1_500,
  );
  const chartConversionTertiaryQuote = useLiveQuoteSnapshot(
    chartConversionSymbols[2] ?? '',
    chartConversionActive && chartConversionSymbols.length > 2,
    1_500,
  );
  const chartConversionQuotes = useMemo<ConversionQuotesMap>(() => {
    const map: Record<string, ConversionQuoteLike | undefined> = {};
    if (chartConversionSymbols[0] && chartConversionPrimaryQuote) {
      map[chartConversionSymbols[0]] = chartConversionPrimaryQuote;
    }
    if (chartConversionSymbols[1] && chartConversionSecondaryQuote) {
      map[chartConversionSymbols[1]] = chartConversionSecondaryQuote;
    }
    if (chartConversionSymbols[2] && chartConversionTertiaryQuote) {
      map[chartConversionSymbols[2]] = chartConversionTertiaryQuote;
    }
    return map;
  }, [chartConversionPrimaryQuote, chartConversionSecondaryQuote, chartConversionTertiaryQuote, chartConversionSymbols]);

  const chartProjectionBid = chartLiveQuote?.bid;
  const chartProjectionAsk = chartLiveQuote?.ask;
  const chartProjectionClose = chartLiveQuote?.close;
  const chartProjectionSymbol = chartLiveQuote?.symbol;
  const chartProjectionTickSize = chartLiveQuote?.tickSize;
  const chartProjectionTickValue = chartLiveQuote?.tickValue;
  const chartProjectionProfitCurrency = chartInstrumentMeta?.profitCurrency ?? chartLiveQuote?.profitCurrency;
  const chartProjectionBaseCurrency = chartInstrumentMeta?.baseCurrency ?? chartLiveQuote?.baseCurrency;
  const chartProjectionContractSize = chartInstrumentMeta?.contractSize ?? chartLiveQuote?.contractSize;
  const chartProjectionPoint = chartInstrumentMeta?.point ?? chartLiveQuote?.point;
  const hasChartProjectionSource = Boolean(chartLiveQuote || chartInstrumentMeta);

  const chartProjectionQuote = useMemo(() => {
    if (!hasChartProjectionSource) return undefined;
    return {
      symbol: chartProjectionSymbol,
      bid: chartProjectionBid,
      ask: chartProjectionAsk,
      close: chartProjectionClose,
      tickSize: chartProjectionTickSize,
      tickValue: chartProjectionTickValue,
      profitCurrency: chartProjectionProfitCurrency,
      baseCurrency: chartProjectionBaseCurrency,
      contractSize: chartProjectionContractSize,
      digits: displayDecimals,
      point: chartProjectionPoint,
    };
  }, [
    chartProjectionAsk,
    chartProjectionBaseCurrency,
    chartProjectionBid,
    chartProjectionClose,
    chartProjectionContractSize,
    chartProjectionPoint,
    chartProjectionProfitCurrency,
    chartProjectionSymbol,
    chartProjectionTickSize,
    chartProjectionTickValue,
    displayDecimals,
    hasChartProjectionSource,
  ]);

  // The volume field can show the lot size or the margin needed in money. This picks the text and
  // the small mode label for it.
  const isChartTradeMarginMode = chartTradeVolumeDisplayMode === 'margin';
  const chartTradeVolumePrimaryDisplay = isChartTradeMarginMode
    ? `${fmt.price(chartTradeMarginEstimate)} ${accountCurrency}`
    : passiveLotDisplay;

  const chartTradeVolumeModeLabel = isChartTradeMarginMode ? 'Margin' : 'Lots';

  // Tap on the mode label: switch between "Lots" and "Margin". The choice is saved.
  const handleToggleChartTradeVolumeDisplayMode = useCallback(() => {
    runImmediateAction('chart.tradeSheet.volumeDisplay.toggle', () => {
      const nextMode: ChartTradeVolumeDisplayMode =
        chartTradeVolumeDisplayMode === 'margin'
          ? 'lots'
          : 'margin';

      setChartTradeVolumeDisplayMode(nextMode);
    });
  }, [chartTradeVolumeDisplayMode, setChartTradeVolumeDisplayMode]);

  // Units offered for SL/TP. Market orders get Price and Pips; pending orders also get Currency.
  const chartTradeStopUnitOptions = useMemo(() => {
    if (!isPendingChartOrder) {
      return [
        { key: 'Price' as const, label: 'Price' },
        { key: 'Pips' as const, label: 'Pips' },
      ];
    }

    return [
      { key: 'Price' as const, label: 'Price' },
      { key: 'Pips' as const, label: 'Pips' },
      { key: 'Currency' as const, label: 'Currency' },
    ];
  }, [isPendingChartOrder]);

  // If the user switches to a market order while "Currency" was chosen, fall back to Price.
  useEffect(() => {
    if (!isPendingChartOrder && chartTradeStopUnit === 'Currency') {
      setChartTradeStopUnit('Price');
    }
  }, [chartTradeStopUnit, isPendingChartOrder]);

  // If the comment field is hidden, also clear its focus state.
  useEffect(() => {
    if (!showChartTradeComment) {
      setChartTradeCommentFocused(false);
      chartTradeCommentSubmitIntentRef.current = false;
    }
  }, [showChartTradeComment]);

  // Tell the app layout that a text input on the chart is active, so it can hide the tab bar. On
  // cleanup (or screen exit) this is turned off again.
  // When expiration visibility toggles off (e.g. order type changed), no need
  // to call hideActionSheet() — the global sheet manages its own lifecycle.
  useEffect(() => {
    setChartInlineInputActive(shouldHideChartTabBarForInlineInput);

    return () => {
      setChartInlineInputActive(false);
    };
  }, [setChartInlineInputActive, shouldHideChartTabBarForInlineInput]);

  // Tell the app layout how far to lift the tab bar for the keyboard (0 on cleanup).
  useEffect(() => {
    setChartTabBarKeyboardLift(chartTabBarKeyboardLift);

    return () => {
      setChartTabBarKeyboardLift(0);
    };
  }, [chartTabBarKeyboardLift, setChartTabBarKeyboardLift]);

  // Grow or shrink the reserved space for the floating trade row with a short animation.
  useEffect(() => {
    floatingFooterTradeReserveHeight.value = withTiming(
      isFloatingFooterTradeRowVisible ? CHART_TRADE_INLINE_FOOTER_FALLBACK_HEIGHT : 0,
      {
        duration: 220,
      },
    );
  }, [floatingFooterTradeReserveHeight, isFloatingFooterTradeRowVisible]);

  // Show the new order's preview lines (entry, SL, TP) on the chart when the trade sheet or direct
  // SL/TP mode is open.
  const showChartTradePreviewLinesOnChart = shouldShowChartTradePreviewOnChart({
    showChartTradeSheet,
    chartTradeSheetMode,
    directProtectionActive: chartDirectProtectionActive,
  });

  // Whether the sheet's header row is shown for the current sheet size.
  const showChartTradeSheetHeader = shouldShowChartTradeSheetHeader({
    chartTradeSheetMode,
  });

  // SL/TP text labels follow the same rule as the preview lines.
  const showChartTradeStopLabelsOnChart = showChartTradePreviewLinesOnChart;

  // Text on the pending entry line, for example "BUY LIMIT 0.10" (type and lot size).
  const chartTradePreviewEntryLabel = useMemo(() => {
    if (!showChartTradePreviewLinesOnChart || !isPendingChartOrder) {
      return '';
    }

    return `${chartTradeOrderType.toUpperCase()} ${formatTradeVolume(tradeVolume, tradeVolumeBounds)}`.trim();
  }, [chartTradeOrderType, isPendingChartOrder, showChartTradePreviewLinesOnChart, tradeVolume, tradeVolumeBounds]);

  // Builds the preview lines for the order being prepared in the trade sheet. These lines are sent
  // to the chart WebView and drawn on top of the candles. The user can drag them.
  const chartTradePreviewLines = useMemo<ChartOverlayPriceLine[]>(() => {
    // No preview wanted: no lines.
    if (!showChartTradePreviewLinesOnChart) {
      return [];
    }

    // No valid entry price yet (for example no live price): draw nothing.
    const entryPrice = chartTradeEntryPrice;
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      return [];
    }

    const previewLines: ChartOverlayPriceLine[] = [];

    // Entry line colour: sell colour for sell orders, blue for buy orders.
    const pendingEntryColor = chartTradeSheetSide === 'sell'
      ? T.trading.sell.primary
      : BLUE;

    // When an open position is selected (and we are not in direct mode), the SL/TP preview belongs
    // to that position.
    const previewPositionTarget = chartDirectProtectionActive
      ? null
      : chartTradePositionStopTarget;

    const previewSide = previewPositionTarget?.side ?? chartTradeSheetSide;

    // If that position already has an SL or TP, its own lines are drawn elsewhere, so we do not
    // draw a second preview line for it.
    const positionHasSl =
      !isPendingChartOrder &&
      Number(previewPositionTarget?.sl) > 0;

    const positionHasTp =
      !isPendingChartOrder &&
      Number(previewPositionTarget?.tp) > 0;

    // Drag key for each line: none when SL/TP is blocked (line cannot be dragged), a
    // position-specific key for an open position, or a plain "sl"/"tp" for a new order.
    const chartTradeSlDragKey = chartProtectionBackendLocked
      ? undefined
      : previewPositionTarget
        ? buildChartPositionStopDragKey(previewPositionTarget.id, 'sl')
        : 'sl';

    const chartTradeTpDragKey = chartProtectionBackendLocked
      ? undefined
      : previewPositionTarget
        ? buildChartPositionStopDragKey(previewPositionTarget.id, 'tp')
        : 'tp';

    // Pending order: dotted entry line at the trigger price, draggable.
    if (isPendingChartOrderType(chartTradeOrderType)) {
      const pendingTriggerPrice =
        Number.isFinite(chartTradePrice) && chartTradePrice > 0
          ? chartTradePrice
          : entryPrice;

      previewLines.push({
        id: 'chart-trade-entry-preview',
        price: pendingTriggerPrice,
        color: pendingEntryColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dotted,
        axisLabelVisible: false,
        title: chartTradePreviewEntryLabel,
        labelPlacement: 'line',
        dragKey: 'entry',
      });
    }

    // Stop Limit order: a second dotted line for the limit price, draggable.
    if (isStopLimitChartOrder && Number.isFinite(chartTradeStopLimitPrice) && chartTradeStopLimitPrice > 0) {
      previewLines.push({
        id: 'chart-trade-stop-limit-preview',
        price: chartTradeStopLimitPrice,
        color: T.text,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dotted,
        axisLabelVisible: false,
        title: showChartTradeStopLabelsOnChart
          ? 'STOP LIMIT PRICE'
          : '',
        labelPlacement: 'line',
        dragKey: 'stopLimit',
      });
    }

    const previewProjectionOptions: TpSlProjectionOptions = {
      accountCurrency,
      position: previewPositionTarget,
      quote: chartProjectionQuote,
      digits: displayDecimals,
      point: chartProjectionQuote?.point,
      conversionQuotes: chartConversionQuotes,
    };

    // TP is on: solid line in the TP colour, with a label such as "TP" and the expected profit at
    // that price.
    if (!positionHasTp && chartTradeTpEnabled && Number.isFinite(chartTradeTpPrice) && chartTradeTpPrice > 0) {
      // Expected result at TP for this lot size (converted to accountCurrency).
      const tpDetails = calculatePositionTargetPnlDetails({
        symbol: chartSymbol,
        side: previewSide,
        volume: tradeVolume,
        entryPrice,
        targetPrice: chartTradeTpPrice,
        ...previewProjectionOptions,
      });
      const tpValueLabel = formatTpSlOverlayValueLabel(
        chartSymbol,
        previewSide,
        entryPrice,
        chartTradeTpPrice,
        tradeVolume,
        previewProjectionOptions,
      );

      // TP colour from the user's chart colours, or the normal profit colour.
      const tpColor = resolvedChartColors.tradeTpSl || T.trading.profit;

      // The TP line: fixed id, price, colour, thin solid line, no label on the price axis.
      previewLines.push({
        id: 'chart-trade-tp-preview',
        price: chartTradeTpPrice,
        color: tpColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Solid,
        axisLabelVisible: false,

        // Full label text, plus the "TP" tag and the value shown in two parts on the line.
        title: showChartTradeStopLabelsOnChart
          ? formatTpSlOverlayLabel(
            'tp',
            chartSymbol,
            previewSide,
            entryPrice,
            chartTradeTpPrice,
            tradeVolume,
            previewProjectionOptions,
          )
          : '',
        labelSideText: showChartTradeStopLabelsOnChart ? 'TP' : undefined,
        labelValueText: showChartTradeStopLabelsOnChart
          ? tpValueLabel
          : undefined,
        labelSideColor: tpColor,
        labelValueColor: tpColor,

        // The label sits on the line itself.
        labelPlacement: 'line',

        // The ticker/OHLC overlay occupies the top ~78 CSS px of the native
        // WebView. Keep only this draft label readable there; persisted trade
        // labels continue to follow their exact price coordinate off-screen.
        labelMinTop: chartDisplay.showTicker || chartDisplay.showOHLC ? 78 : undefined,

        ...(tpDetails ? {
          dragPnlFactor: tpDetails.factor,
          dragEntryPrice: entryPrice,
          dragPositionSide: previewSide,
          dragPointSize: tpDetails.pointSize,
          dragCurrency: tpDetails.currency,
          dragReferencePrice: tpDetails.referencePrice,
          dragSelfConverted: tpDetails.selfConverted,
        } : {}),

        // Lets the user drag the TP line (no key = not draggable).
        dragKey: chartTradeTpDragKey,
      });
    }

    // SL is on: solid line in the stop colour (red by default), with "SL" and the expected loss.
    if (!positionHasSl && chartTradeSlEnabled && Number.isFinite(chartTradeSlPrice) && chartTradeSlPrice > 0) {
      // Expected result at SL for this lot size (converted to accountCurrency).
      const slDetails = calculatePositionTargetPnlDetails({
        symbol: chartSymbol,
        side: previewSide,
        volume: tradeVolume,
        entryPrice,
        targetPrice: chartTradeSlPrice,
        ...previewProjectionOptions,
      });
      const slValueLabel = formatTpSlOverlayValueLabel(
        chartSymbol,
        previewSide,
        entryPrice,
        chartTradeSlPrice,
        tradeVolume,
        previewProjectionOptions,
      );

      // SL colour from the user's chart colours, or red.
      const slColor = resolvedChartColors.tradeStopOut || '#F23645';

      // The SL line, built like the TP line above.
      previewLines.push({
        id: 'chart-trade-sl-preview',
        price: chartTradeSlPrice,
        color: slColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Solid,
        axisLabelVisible: false,
        title: showChartTradeStopLabelsOnChart
          ? formatTpSlOverlayLabel(
            'sl',
            chartSymbol,
            previewSide,
            entryPrice,
            chartTradeSlPrice,
            tradeVolume,
            previewProjectionOptions,
          )
          : '',

        // "SL" tag and value, only when labels are shown.
        labelSideText: showChartTradeStopLabelsOnChart ? 'SL' : undefined,
        labelValueText: showChartTradeStopLabelsOnChart
          ? slValueLabel
          : undefined,
        labelSideColor: slColor,
        labelValueColor: slColor,
        labelPlacement: 'line',

        // Keep the label below the ticker/OHLC text at the top of the chart.
        labelMinTop: chartDisplay.showTicker || chartDisplay.showOHLC ? 78 : undefined,

        ...(slDetails ? {
          dragPnlFactor: slDetails.factor,
          dragEntryPrice: entryPrice,
          dragPositionSide: previewSide,
          dragPointSize: slDetails.pointSize,
          dragCurrency: slDetails.currency,
          dragReferencePrice: slDetails.referencePrice,
          dragSelfConverted: slDetails.selfConverted,
        } : {}),

        // Lets the user drag the SL line (no key = not draggable).
        dragKey: chartTradeSlDragKey,
      });
    }

    // All lines for the chart.
    return previewLines;

    // Inputs of the preview lines; they are rebuilt when one of these changes.
  }, [
    BLUE,
    T.text,
    T.trading.sell.primary,
    accountCurrency,
    chartConversionQuotes,
    chartProjectionQuote,
    displayDecimals,
    chartProtectionBackendLocked,
    chartDirectProtectionActive,
    chartTradePreviewEntryLabel,
    chartSymbol,
    chartTradeEntryPrice,
    chartTradeOrderType,
    chartTradePositionStopTarget,
    chartTradeSheetSide,
    chartTradeSlEnabled,
    chartTradeSlPrice,
    chartTradeStopLimitPrice,
    chartTradeTpEnabled,
    chartTradeTpPrice,
    isPendingChartOrderType,
    isStopLimitChartOrder,
    isDark,
    resolvedChartColors.tradeStopOut,
    resolvedChartColors.tradeTpSl,
    showChartTradeStopLabelsOnChart,
    showChartTradePreviewLinesOnChart,
    tradeVolume,
    tradeVolumeBounds,
  ]);

  // With split chart windows (several charts on the screen), decide which pane shows the
  // direct-mode SL/TP lines: only the pane that started it, and only if it shows this symbol.
  const chartWindowProtectionPriceLinesByPane = useMemo(() => {
    const protectionLines = chartTradePreviewLines.filter(
      (line) => line.id === 'chart-trade-sl-preview' || line.id === 'chart-trade-tp-preview',
    );

    // Not in direct mode or no SL/TP lines: no pane gets lines.
    if (!chartDirectProtectionActive || protectionLines.length === 0) {
      return EMPTY_FROZEN_PROTECTION_LINES_BY_PANE;
    }

    const ownerPaneId = chartDirectProtectionOwnerPaneIdRef.current;

    return Object.freeze(Object.fromEntries(
      chartWindows.state.panes.map((pane) => [
        pane.id,
        (
          (ownerPaneId === null || ownerPaneId === pane.id)
          && getChartDrawingBucketKey(pane.symbol) === getChartDrawingBucketKey(chartSymbol)
        )
          ? protectionLines
          : [],
      ]),
    ));
  }, [
    chartDirectProtectionActive,
    chartSymbol,
    chartTradePreviewLines,
    chartWindows.state.panes,
  ]);

  // Chart style chosen by the user (candles, bars, line, area...).
  const chartType = chartVisualType;

  // The "data context": which data source, symbol and timeframe the chart shows. When this text
  // changes, the chart must show other candles.
  const chartDataContextSig = useMemo(
    () => `${chartMarketDataCacheNamespace}:${chartSymbol}:${normalizeTimeframe(chartTimeframe)}`,
    [chartMarketDataCacheNamespace, chartSymbol, chartTimeframe],
  );

  // Latest data source name, readable from callbacks without rebuilding them.
  const chartMarketDataCacheNamespaceRef = useRef(chartMarketDataCacheNamespace);
  chartMarketDataCacheNamespaceRef.current = chartMarketDataCacheNamespace;

  // A price range the user set by hand belongs to one symbol only. When the context changes,
  // forget it so the new symbol's candles are not off-screen.
  const chartManualPriceScaleContextSigRef = useRef(chartDataContextSig);
  if (chartManualPriceScaleContextSigRef.current !== chartDataContextSig) {
    // A numeric price window belongs to one exact market-data context. Keeping
    // a 185.xx range while switching to a 1.96xx symbol makes valid candles
    // render completely off-screen and looks like a missing chart.
    chartManualPriceScaleContextSigRef.current = chartDataContextSig;
    chartManualPriceScaleRef.current = null;
  }

  // A counter that goes up each time the data context changes. Late answers for an old context can
  // be recognised by their old number and ignored.
  const chartDataContextEpochRef = useRef({ contextKey: chartDataContextSig, epoch: 0 });
  if (chartDataContextEpochRef.current.contextKey !== chartDataContextSig) {
    chartDataContextEpochRef.current = {
      contextKey: chartDataContextSig,
      epoch: chartDataContextEpochRef.current.epoch + 1,
    };
  }

  const chartDataContextEpoch = chartDataContextEpochRef.current.epoch;

  // Date range picker of the chart: whether it is open, the chosen range ("auto" = normal view)
  // and the custom date the user picked.
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [activeDateRange, setActiveDateRange] = useState<ChartTimeRange>('auto');
  const [customDateValue, setCustomDateValue] = useState<Date | null>(null);

  // For the area chart style: is the price up or down over the chosen range? This picks the green
  // or red fill colour.
  const areaChartDirection = useMemo(
    () => resolveAreaChartDirectionForRange({
      range: activeDateRange,
      points: sanitizedCandles,
      customDateValue,
      dailyChangePct: chartDailyDirectionQuote?.changePct ?? chartLiveQuote?.changePct,
    }),
    [
      activeDateRange,
      chartDailyDirectionQuote?.changePct,
      chartLiveQuote?.changePct,
      customDateValue,
      sanitizedCandles,
    ],
  );

  // Short key for the chosen range, so the WebView knows when the range really changed.
  const areaDirectionRangeKey = activeDateRange === 'custom'
    ? `custom:${customDateValue?.getTime() ?? 'unset'}`
    : activeDateRange;

  // State of the chart WebView (the small built-in browser that draws the chart). "Ready" means
  // the page has loaded and can take messages. The "generation" number goes up each time the
  // WebView is created again (for example after a crash), so messages for an old WebView can be
  // told apart.
  const [webViewReady, setWebViewReady] = useState(false);
  webViewReadyRef.current = webViewReady;
  const [chartWebViewGeneration, setChartWebViewGeneration] = useState(0);
  const chartWebViewGenerationRef = useRef(chartWebViewGeneration);
  chartWebViewGenerationRef.current = chartWebViewGeneration;

  // True while a crashed WebView is being rebuilt.
  const pendingChartWebViewRecoveryRef = useRef(false);
  const lastRecoveredChartWebViewGenerationRef = useRef<number | null>(null);

  // Short text that describes the chart's look (style, colours...). Used to tell if a cached chart
  // picture still matches.
  const chartVisualShellSigRef = useRef('');

  // Contexts (symbol + timeframe + source) the WebView has already drawn, with the look and number
  // format they were drawn with. Switching back to one of these can be instant. LRU = the oldest
  // unused entries are dropped first.
  const paintedChartContextLruRef = useRef(new Map<string, {
    generation: number;
    visualShellSig: string;
    displayDecimals: number;
  }>());

  // The context the WebView has already switched to ahead of the React state (a "warm" switch), so
  // the normal replace step can skip a second full redraw.
  const preactivatedChartContextRef = useRef({
    dataContextSig: '',
    paintToken: '',
    generation: -1,
    visualShellSig: '',
  });

  // Counter for switch requests; a newer request makes older ones void.
  const chartContextActivationRequestRevisionRef = useRef(0);

  // A switch to another symbol or timeframe that was sent to the WebView and is waiting for its
  // "done" answer. It holds what was asked for, a safety timer, and the function to call when the
  // switch is finished (true) or failed (false).
  const pendingChartContextActivationRef = useRef<{
    requestId: number;
    symbol: string;
    timeframe: string;
    sourceDataContextSig: string;
    dataContextSig: string;
    paintToken: string;
    generation: number;
    visualShellSig: string;
    cacheNamespace: string;
    brokerSessionScoped: boolean;
    displayDecimals: number;
    timeout: ReturnType<typeof setTimeout>;
    commit: (activated: boolean) => void;
  } | null>(null);

  // Speculative hidden WebView pre-paint triggered while a Quotes symbol
  // ActionSheet is open (before the user taps "Chart"). Uses negative requestIds
  // so replies can never collide with foreground picker warm switches.
  const hiddenQuotesPreviewSeqRef = useRef(1);
  const hiddenQuotesPreviewRef = useRef<{
    requestId: number;
    symbol: string;
    timeframe: string;
    sourceDataContextSig: string;
    dataContextSig: string;
    paintToken: string;
    generation: number;
    visualShellSig: string;
    cacheNamespace: string;
    displayDecimals: number;
    candles: ReturnType<typeof sanitizeCandlesForChart>;
    seriesSnapshot: ReturnType<typeof buildChartSeriesSnapshot>;
    settled: boolean;
    timeout: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const tryPrepaintHiddenQuotesPreviewRef = useRef<() => void>(() => { });
  const restoreHiddenQuotesPreviewRef = useRef<() => void>(() => { });

  // Context whose normal full candle replacement was put on hold while a warm switch runs.
  const deferredChartContextFullReplacementRef = useRef('');

  // Bumping this number re-runs the normal candle replacement effect.
  const [chartContextReplacementReplayRevision, setChartContextReplacementReplayRevision] =
    useState(0);

  // The real "warm switch" function, filled in further below. A ref is used so code above it can
  // already call it.
  const requestWarmChartContextActivationImplementationRef = useRef<(
    nextSymbol: string,
    nextTimeframe: string,
    commit: (activated: boolean) => void,
  ) => boolean>(() => false);

  // Helper that keeps the current chart on screen until the chart for the new timeframe is ready
  // to paint (with a 10 second safety limit). Created once. Its first step (the WebView's cached
  // swap) runs in the tap itself: the radial ring is hidden natively, so nothing on screen needs a
  // frame first, and the WebView can switch while this screen redraws for the tap.
  const timeframeTransition = useMemo(
    () => createChartTimeframeTransition<ReturnType<typeof sanitizeCandlesForChart>>(
      runChartTimeframeTransitionStepNow,
    ),
    [],
  );

  // The real "change timeframe smoothly" function, filled in further below.
  const requestChartTimeframeTransitionRef = useRef<(
    nextSymbol: string,
    nextTimeframe: string,
  ) => boolean>(() => false);

  // Cancels a symbol/timeframe switch that is still waiting for the WebView.
  const cancelPendingChartContextActivation = useCallback(() => {
    // A tap menu close held back for the cancelled switch happens now.
    flushDeferredChartTapMenuClose();

    // Stop the timeframe helper and void older requests.
    timeframeTransition.cancel();
    chartContextActivationRequestRevisionRef.current += 1;

    // Take the waiting switch, if any, and stop its safety timer.
    const pending = pendingChartContextActivationRef.current;
    pendingChartContextActivationRef.current = null;
    if (pending) {
      clearTimeout(pending.timeout);

      // If the normal candle replacement was on hold for this switch, release it and run it again,
      // so the chart is never left without data.
      if (
        deferredChartContextFullReplacementRef.current === pending.sourceDataContextSig
      ) {
        deferredChartContextFullReplacementRef.current = '';

        // Re-run the normal replacement effect after React settles the canceling
        // action. If this cancellation also selects another symbol, the replay is
        // naturally scoped to that newly committed context instead of B.
        if (isScreenFocusedRef.current) {
          setChartContextReplacementReplayRevision((revision) => revision + 1);
        }
      }
    }

    // Forget any context the WebView switched to early; the normal flow takes over again.
    preactivatedChartContextRef.current = {
      dataContextSig: '',
      paintToken: '',
      generation: -1,
      visualShellSig: '',
    };
  }, [flushDeferredChartTapMenuClose, timeframeTransition]);

  // Asks "should the normal full candle redraw for this context wait?". It waits when a switch
  // away from exactly this context is already on its way to the WebView, so an old redraw cannot
  // overtake the switch. The redraw is noted and run again later if needed.
  const shouldDeferOutgoingChartContextFullReplacement = useCallback((
    dataContextSig: string,
  ) => {
    const hiddenPreview = hiddenQuotesPreviewRef.current;
    if (
      hiddenPreview
      && !isScreenFocusedRef.current
      && hiddenPreview.sourceDataContextSig === dataContextSig
    ) {
      return true;
    }

    const pending = pendingChartContextActivationRef.current;

    // No switch is waiting, or it starts from another context: redraw normally.
    if (!pending || pending.sourceDataContextSig !== dataContextSig) {
      return false;
    }

    // Once the activation token is allocated, no newer source-context paint
    // revision may overtake it in the WebView. The target commit or a canceled
    // activation will run the normal replacement effect for the surviving context.
    deferredChartContextFullReplacementRef.current = dataContextSig;

    return true;
  }, []);

  // Tracks retries when the WebView got candles but did not paint them (a "stall"), per context.
  const chartWebViewPaintStallRecoveryRef = useRef({
    dataContextSig: '',
    dataContextEpoch: -1,
    attemptCount: 0,
  });

  // Chart drawing state:
  // - canvas ready: the chart library inside the WebView has created its chart;
  // - recovery exhausted: we tried to rebuild a broken chart too many times and gave up;
  // - painted once: real candles were drawn at least one time;
  // - last painted context and epoch: which symbol/timeframe the visible candles belong to.
  const [chartCanvasReady, setChartCanvasReady] = useState(false);
  const [chartSurfaceRecoveryExhausted, setChartSurfaceRecoveryExhausted] = useState(false);
  const [hasPaintedChartOnce, setHasPaintedChartOnce] = useState(false);
  const [lastPaintedChartDataContextSig, setLastPaintedChartDataContextSig] = useState('');
  const [lastPaintedChartDataContextEpoch, setLastPaintedChartDataContextEpoch] = useState(-1);

  // Bar Replay bridge: isolates WebView streaming, simulated overlays, ephemeral drawings,
  // mid-replay timeframe switching, and clean live-chart restoration on exit.
  const injectReplayBridgeJs = useCallback((script: string) => {
    injectChartScript(script);
  }, [injectChartScript]);

  const syncTimeframeFromReplay = useCallback(
    (nextTf: string) => {
      chartWindows.updateToolbarTargetContext({ timeframe: nextTf });
    },
    [chartWindows.updateToolbarTargetContext],
  );

  const publishReplayOhlcRef = useRef<((candle: ChartLiveOhlcCandle | null) => void) | null>(null);
  const lastPublishedReplayOhlcRef = useRef<ChartLiveOhlcCandle | null>(null);
  const handleReplayOhlcUpdate = useCallback((candle: ReplayCandle | null) => {
    const prev = lastPublishedReplayOhlcRef.current;
    if (!candle) {
      if (prev === null) {
        return;
      }
      lastPublishedReplayOhlcRef.current = null;
      publishReplayOhlcRef.current?.(null);
      return;
    }
    if (
      prev !== null
      && prev.time === candle.time
      && prev.open === candle.open
      && prev.high === candle.high
      && prev.low === candle.low
      && prev.close === candle.close
      && prev.volume === candle.volume
    ) {
      return;
    }
    const next: ChartLiveOhlcCandle = {
      time: candle.time,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
    };
    lastPublishedReplayOhlcRef.current = next;
    publishReplayOhlcRef.current?.(next);
  }, []);

  // Bar Replay is available only when the feature flag is enabled AND the user is logged in.
  const isBarReplayAllowed = isBarReplayEnabled() && isLoggedIn;

  const replayBridge = useChartScreenReplayBridge({
    panelId: chartWindows.activePane.id,
    isAuthenticated: isLoggedIn,
    chartSymbol,
    chartTimeframe,
    chartVisualType,
    chartColors: resolvedChartColors,
    liveCandles: candles as unknown as readonly ReplayCandle[],
    liveDrawings: persistedChartDrawingRecords as unknown as readonly ReplayDrawingRecordLike[],
    dataContextSig: chartDataContextSig,
    webViewReady,
    chartCanvasReady,
    injectJavaScript: injectReplayBridgeJs,
    onSyncTimeframeAfterReplay: syncTimeframeFromReplay,
    onRefreshLiveHistory: refreshChartHistory,
    onUpdateReplayOhlc: handleReplayOhlcUpdate,
  });

  // Which context the WebView last confirmed it painted.
  const lastConfirmedChartSurfaceRef = useRef<PaintedChartSurfaceScope | null>(null);

  // Used before the Objects page opens (the list of drawings on the chart). It asks the WebView to
  // save its current drawings first, so the list is up to date. Returns false when the chart is
  // not ready (then the caller uses saved data as is).
  const requestChartDrawingSyncForObjects = useCallback((onReady: () => void) => {
    if (!webViewRef.current || !webViewReady || !chartCanvasReady) {
      return false;
    }

    // Give each request a number and remember who to call back when it is done.
    const requestId = nextObjectsDrawingSyncRequestIdRef.current + 1;
    nextObjectsDrawingSyncRequestIdRef.current = requestId;
    pendingObjectsDrawingSyncRef.current = { onReady, requestId };

    // Run a small script inside the WebView: publish the drawings, then always post the
    // "DRAWINGS_SYNCED_FOR_OBJECTS" message back with the same number.
    const didInjectObjectsSync = injectChartScript(`
      try {
        if (typeof publishSerializedDrawings === 'function') {
          publishSerializedDrawings();
        }
      } finally {
        if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'DRAWINGS_SYNCED_FOR_OBJECTS',
            requestId: ${requestId}
          }));
        }
      }
    `);
    if (!didInjectObjectsSync) {
      pendingObjectsDrawingSyncRef.current = null;
      return false;
    }

    // Safety net: if the WebView does not answer within 700 ms, continue anyway, so the Objects
    // page never waits forever.
    if (objectsDrawingSyncTimeoutRef.current !== null) {
      clearTimeout(objectsDrawingSyncTimeoutRef.current);
    }
    objectsDrawingSyncTimeoutRef.current = setTimeout(() => {
      objectsDrawingSyncTimeoutRef.current = null;
      const pendingRequest = pendingObjectsDrawingSyncRef.current;
      if (!pendingRequest || pendingRequest.requestId !== requestId) {
        return;
      }

      pendingObjectsDrawingSyncRef.current = null;
      pendingRequest.onReady();
    }, 700);

    return true;
  }, [chartCanvasReady, webViewReady]);

  // True when there are cleaned candles (price bars) to show.
  const hasCandles = sanitizedCandles.length > 0;

  // Latest candles, kept in a ref for the time range function below.
  const timeRangeCandlesRef = useRef(sanitizedCandles);
  useEffect(() => {
    timeRangeCandlesRef.current = sanitizedCandles;
  }, [sanitizedCandles]);

  // Newest candle, for the O/H/L/C row (open, high, low, close prices) above the chart.
  // Keep the O/H/L/C row tied to the newest live candle under the symbol picker.
  // Crosshair messages can point at an older inspected candle, so they should not
  // hold this header row back while bid/ask ticks are moving.
  const chartMetaLiveLastCandle = sanitizedCandles.length > 0 ? sanitizedCandles[sanitizedCandles.length - 1] : null;

  // No candles in screen state yet: read them straight from the shared candle store instead.
  // The retained WebView can already be painting the canonical engine while
  // the focus-gated React snapshot above is still empty on the first Chart
  // reveal. Read the same engine snapshot as a render-time fallback so the
  // first visible O/H/L/C row matches the candle already shown by the chart.
  const chartMetaCanonicalCandles =
    !chartMetaLiveLastCandle && chartMarketDataCacheNamespace
      ? readRenderableCanonicalCandles()
      : EMPTY_DISPLAY_CANDLES;

  const chartMetaPrefetchedCandles =
    !chartMetaLiveLastCandle && chartMetaCanonicalCandles.length === 0 && chartMarketDataCacheNamespace
      ? readPrefetchedMemoryChartCandles()
      : EMPTY_DISPLAY_CANDLES;

  const chartMetaFallbackCandles = chartMetaCanonicalCandles.length > 0
    ? chartMetaCanonicalCandles
    : chartMetaPrefetchedCandles;

  // Pick the newest candle from the store, and use the live one when we have it.
  const chartMetaCanonicalLastCandle = chartMetaFallbackCandles.length > 0
    ? chartMetaFallbackCandles[chartMetaFallbackCandles.length - 1]
    : null;

  const chartMetaLastCandle = chartMetaLiveLastCandle ?? chartMetaCanonicalLastCandle;

  // Grey text colour of the O/H/L/C row for the dark or light theme.
  const chartMetaNeutralColor = isDark ? CHART_OHLC_NEUTRAL_DARK_COLOR : CHART_OHLC_NEUTRAL_LIGHT_COLOR;

  // Which optional parts are on: the O/H/L/C row, the volume pane under the chart, and the drawing
  // toolbar (only in full screen mode).
  // Always reserve the row when enabled so it never pops in after the first
  // candle. Renko hides it because a price brick does not represent one
  // source timeframe's open/high/low/close values.
  const showChartMetaRow = chartDisplay.showOHLC && chartType !== 'renko';
  const showTickVolumes = Boolean(chartDisplay.showTickVolumes);
  const showRealVolumes = Boolean(chartDisplay.showRealVolumes);
  const hasChartVolumeEnabled = showTickVolumes || showRealVolumes || chartViewportShowVolumePane;
  const showChartVolumePane = shouldShowChartVolume(
    { showTickVolumes, showRealVolumes },
    chartType,
  );
  const showChartDrawingToolbar = isChartExpanded && chartViewportShowDrawingToolbar;

  // Candles used to place markers on the chart (trade arrows, patterns): server candles first,
  // then the chart candles, then the store copy.
  const overlayCandles = sanitizedBackendCandles.length > 0
    ? sanitizedBackendCandles
    : sanitizedCandles.length > 0
      ? sanitizedCandles
      : chartMetaCanonicalCandles;

  // Short text built from the candle times only (not their prices).
  const overlayMarkerCandleTimeSignature = useMemo(
    () => buildChartMarkerCandleTimeSignature(overlayCandles),
    [overlayCandles],
  );

  // Keep the same candle list for markers until a candle time changes. Price ticks inside the
  // current candle then do not rebuild all trade markers.
  const retainedOverlayMarkerCandlesRef = useRef({
    signature: '',
    candles: EMPTY_DISPLAY_CANDLES,
  });

  if (retainedOverlayMarkerCandlesRef.current.signature !== overlayMarkerCandleTimeSignature) {
    retainedOverlayMarkerCandlesRef.current = {
      signature: overlayMarkerCandleTimeSignature,
      candles: overlayCandles,
    };
  }

  // The pattern tool needs fresh prices; other markers use the kept list.
  // Pattern recognition consumes OHLC bodies and may update with the forming
  // candle. Closed-trade markers consume only candle times, so retain their
  // input through close/high/low ticks within the same bucket.
  const overlayMarkerCandles = activeTool === 'patterns'
    ? overlayCandles
    : retainedOverlayMarkerCandlesRef.current.candles;

  // Moves the chart to show a chosen time range: "auto" (recent candles), "all" (all loaded
  // candles) or a preset/custom range. It runs small scripts in the WebView. Optionally it also
  // resets the price scale (vertical axis).
  const applyNativeTimeRange = useCallback((
    range: ChartTimeRange,
    nextCustomDateValue?: Date | null,
    resetPriceScale = false,
  ) => {
    // Forget the price range the user set by hand.
    if (resetPriceScale) {
      chartManualPriceScaleRef.current = null;
    }

    const visibleCandles = timeRangeCandlesRef.current;

    // Chart not ready or no candles yet: nothing to move.
    if (!webViewReady || !chartCanvasReady || visibleCandles.length === 0) {
      return;
    }

    // "Auto": show the recent candles (the chart's own helper, or fit all and jump to now).
    if (range === 'auto') {
      injectChartScript(`
        try {
          if (typeof window.__rtx5ApplyRecentViewport === 'function') {
            window.__rtx5ApplyRecentViewport();
          } else if (chart && chart.timeScale) {
            chart.timeScale().fitContent();
            if (typeof chart.timeScale().scrollToRealTime === 'function') {
              chart.timeScale().scrollToRealTime();
            }
          }
          if (${resetPriceScale} && typeof window.__rtx5ResetPriceScale === 'function') {
            window.__rtx5ResetPriceScale();
          }
        } catch (_) {}
      `);

      return;
    }

    // "All": reset zoom and fit every loaded candle on the screen.
    if (range === 'all') {
      injectChartScript(`
        try {
          if (typeof window.__rtx5ResetTimeScale === 'function') {
            window.__rtx5ResetTimeScale();
          }
          if (chart && chart.timeScale) {
            chart.timeScale().fitContent();
            if (typeof chart.timeScale().scrollToRealTime === 'function') {
              chart.timeScale().scrollToRealTime();
            }
          }
          if (${resetPriceScale} && typeof window.__rtx5ResetPriceScale === 'function') {
            window.__rtx5ResetPriceScale();
          }
        } catch (_) {}
      `);

      return;
    }

    // Other ranges: work out the start and end time; give up if the range has no candles.
    const visibleRange = resolveChartVisibleRange(range, visibleCandles, nextCustomDateValue ?? customDateValue);
    if (!visibleRange) {
      return;
    }

    // Show exactly that time window in the chart.
    injectChartScript(`
        try {
          if (typeof window.__rtx5ResetTimeScale === 'function') {
            window.__rtx5ResetTimeScale();
          }
          if (chart && chart.timeScale && typeof chart.timeScale().setVisibleRange === 'function') {
            chart.timeScale().setVisibleRange({
              from: ${visibleRange.from},
              to: ${visibleRange.to},
            });
          }
          if (${resetPriceScale} && typeof window.__rtx5ResetPriceScale === 'function') {
            window.__rtx5ResetPriceScale();
          }
        } catch (_) {}
      `);
  }, [chartCanvasReady, customDateValue, webViewReady]);


  // The user picked a date in the date picker: remember it, close the picker and move the chart to
  // that date.
  const handleCustomDateRange = useCallback((selectedDate: Date) => {
    setCustomDateValue(selectedDate);
    setActiveDateRange('custom');
    setShowDatePicker(false);
    applyNativeTimeRange('custom', selectedDate);
  }, [applyNativeTimeRange]);

  // "Reset chart" action: close menus, then reset zoom and price scale. With split chart windows
  // the command goes to the target pane(s); this chart only resets itself when it is one of them.
  const handleResetChartViewport = useCallback(() => {
    runImmediateAction('chart.viewport.reset', () => {
      hideActionSheet();
      closeChartTapMenu();
      if (routeChartWindowViewportCommand('resetViewport')) {
        applyNativeTimeRange(activeDateRange, customDateValue, true);
      }
    });
  }, [
    activeDateRange,
    applyNativeTimeRange,
    closeChartTapMenu,
    customDateValue,
    hideActionSheet,
    routeChartWindowViewportCommand,
  ]);

  // Clears small chart editors (tap menu, lot picker, lot editor, comment) before a pop-up menu
  // opens.
  const resetChartActionSheetContext = useCallback(() => {
    closeChartTapMenu();
    footerLotEditorActiveRef.current = false;
    footerLotKeyboardSeenOpenRef.current = false;
    if (androidFooterLotKeyboardSync) {
      androidFooterLotKeyboardSync.chartFooterLotEditorActive.value = 0;
      androidFooterLotKeyboardSync.chartFooterLotTranslateMode.value = 0;
    }
    footerLotEditorInputRef.current?.blur();
    setFooterLotPickerMode(null);
    setFooterLotEditorFocused(false);
    setChartTradeCommentFocused(false);

    // Keyboard.dismiss() is a native bridge call that can take 10-50ms on
    // Android. Defer it so it never blocks showActionSheet on the same frame.
    setTimeout(() => Keyboard.dismiss(), 0);
  }, [androidFooterLotKeyboardSync, closeChartTapMenu]);

  // Same clean-up, but after the next frame is drawn, so the menu opens first.
  const scheduleChartActionSheetContextReset = useCallback(() => {
    scheduleAfterFirstFrame(resetChartActionSheetContext);
  }, [resetChartActionSheetContext]);

  // Start loading old candles (history) for a symbol and timeframe ahead of time.
  const prefetchChartTimeframeHistory = useCallback((nextSymbol: string, nextTimeframe: string) => {
    return liveCandlesEngine.prefetchHistory(nextSymbol, nextTimeframe);
  }, []);

  // Load the history again for the chart that is already shown (user picked the same one).
  const refreshSelectedChartHistory = useCallback((nextSymbol: string, nextTimeframe: string) => {
    void liveCandlesEngine.prefetchHistory(nextSymbol, nextTimeframe);
    liveCandlesEngine.refreshHistoryForContext(nextSymbol, nextTimeframe);
  }, []);

  // Remembers which chart history was already preloaded at start-up, to do it only once.
  const startupChartPrefetchKeyRef = useRef('');

  // Start-up warm-up: load the saved chart's candle history early, so the first visit to the Chart
  // tab shows candles faster.
  useEffect(() => {
    // Wait until market data may be loaded and the saved settings have been read.
    if (!marketDemandAllowed || !preferencesHydrated || !chartSymbol || !chartTimeframe) {
      return undefined;
    }

    const normalizedTimeframe = normalizeTimeframe(chartTimeframe);

    // Public demo market (not signed in): load the history once, when the phone is idle.
    if (isPublicDemoMarket) {
      const startupPrefetchKey =
        `${ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE}:${chartSymbol}:${normalizedTimeframe}`;

      // Already done for this symbol and timeframe.
      if (startupChartPrefetchKeyRef.current === startupPrefetchKey) {
        return undefined;
      }

      // Run later when the app is idle. The returned function cancels it on clean-up.
      // This is a one-shot, shared REST warm-up only. It does not attach the
      // public candle socket or wake the retained Chart React tree behind
      // Quotes; the focused hook consumes the cached baseline synchronously.
      return scheduleIdleWork(
        () => {
          // Do not mark a callback that was cancelled before dispatch as
          // completed. The next effect pass must be able to reschedule it.
          startupChartPrefetchKeyRef.current = startupPrefetchKey;
          void prefetchChartSelectionHistory(chartSymbol, normalizedTimeframe);
        },
        {
          delayMs: PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_DELAY_MS,
          timeoutMs: PUBLIC_CHART_HISTORY_STARTUP_PREFETCH_TIMEOUT_MS,
        },
      );
    }

    // Signed-in case: we need a broker session and a chart selection.
    if (
      !isLoggedIn ||
      !activeChartSessionCacheNamespace ||
      !chartSymbol ||
      !chartTimeframe
    ) {
      return undefined;
    }

    // Only once per session, symbol and timeframe.
    const startupPrefetchKey =
      `${activeChartSessionCacheNamespace}:${chartSymbol}:${normalizedTimeframe}`;
    if (startupChartPrefetchKeyRef.current === startupPrefetchKey) {
      return undefined;
    }

    startupChartPrefetchKeyRef.current = startupPrefetchKey;

    // Load now. A failure only logs in debug builds; the chart loads again normally later.
    // Prefetch chart history as soon as the Chart tree mounts (not after an
    // extra paint frame) so the first Chart visit has candles ready sooner.
    void prefetchChartTimeframeHistory(chartSymbol, normalizedTimeframe).catch((error) => {
      if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
        console.log('[CHART-BRIDGE] startup_history_prefetch_failed', {
          symbol: chartSymbol,
          timeframe: normalizedTimeframe,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    });

    return undefined;
  }, [
    activeChartSessionCacheNamespace,
    chartSymbol,
    chartTimeframe,
    isPublicDemoMarket,
    isLoggedIn,
    marketDemandAllowed,
    preferencesHydrated,
    prefetchChartTimeframeHistory,
  ]);

  // Helper that starts the data request for a new symbol at once, but changes the saved symbol
  // (which redraws this big screen) one frame later, after the tap has been drawn.
  const chartContextCommitScheduler = useMemo(
    () => createChartContextCommitScheduler(),
    [],
  );

  // Timer for a UI clean-up after a symbol change, and a function to cancel it.
  const pendingSymbolUiResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelPendingSymbolUiReset = useCallback(() => {
    const timeout = pendingSymbolUiResetTimeoutRef.current;
    pendingSymbolUiResetTimeoutRef.current = null;
    if (timeout !== null) {
      clearTimeout(timeout);
    }
  }, []);

  // Runs when the Chart tab gains or loses focus in the navigator. On focus, mark the screen as
  // focused at once (the prop arrives one frame later). On blur, cancel every symbol or timeframe
  // switch that is still waiting.
  useFocusEffect(
    useCallback(() => {
      // This focus signal is immediate; the prop intentionally reaches the
      // retained Chart tree one frame later to protect tab-switch performance.
      isScreenFocusedRef.current = marketDemandAllowed;

      return () => {
        isScreenFocusedRef.current = false;
        cancelPendingChartContextActivation();
        chartContextCommitScheduler.cancelPending();
        cancelPendingSymbolUiReset();
      };
    }, [
      cancelPendingChartContextActivation,
      cancelPendingSymbolUiReset,
      chartContextCommitScheduler,
      marketDemandAllowed,
    ]),
  );

  // Same clean-up when the focus prop turns off, when the broker session changes, and when the
  // screen goes away.
  useEffect(() => {
    if (!isScreenFocused) {
      cancelPendingChartContextActivation();
      chartContextCommitScheduler.cancelPending();
      cancelPendingSymbolUiReset();
    }

    return () => {
      cancelPendingChartContextActivation();
      chartContextCommitScheduler.cancelPending();
      cancelPendingSymbolUiReset();
    };
  }, [
    activeChartSessionCacheNamespace,
    cancelPendingChartContextActivation,
    cancelPendingSymbolUiReset,
    chartContextCommitScheduler,
    isScreenFocused,
  ]);

  // Switches the chart to another symbol and/or timeframe. Loading starts as early as possible;
  // the saved choice is changed after that, so the user sees the change quickly.
  const warmChartContextAndCommit = useCallback(
    (nextSymbol: string, nextTimeframe: string) => {
      // Same symbol, new timeframe: try the smooth timeframe switch first (keeps the current chart
      // until the new one is ready). Stop if it took over.
      if (
        nextSymbol === chartSymbol
        && nextTimeframe !== chartTimeframe
        && requestChartTimeframeTransitionRef.current(nextSymbol, nextTimeframe)
      ) {
        return;
      }

      // Public demo market: start the candle request, then save the new symbol and timeframe.
      if (isPublicDemoMarket) {
        chartContextCommitScheduler.cancelPending();
        const preferences = useUserPreferences.getState();
        const selectionChanged =
          preferences.chartSymbol !== nextSymbol ||
          preferences.chartTimeframe !== nextTimeframe;

        if (selectionChanged) {
          // Dispatch the public candle request before the retained Chart tree
          // re-renders for the new symbol; its query joins this in-flight fetch
          // instead of starting only after that render.
          void prefetchChartSelectionHistory(nextSymbol, nextTimeframe);
        }

        // Only write values that really change.
        if (preferences.chartSymbol !== nextSymbol) {
          preferences.setChartSymbol(nextSymbol);
        }

        if (preferences.chartTimeframe !== nextTimeframe) {
          preferences.setChartTimeframe(nextTimeframe);
        }

        // The user picked the chart that is already shown: just reload its history.
        if (!selectionChanged) {
          refreshChartHistory();
        }

        return;
      }

      // Signed in, same symbol: change only the timeframe (after starting the history load), or
      // reload the history when nothing changed.
      if (nextSymbol === chartSymbol) {
        chartContextCommitScheduler.cancelPending();
        if (nextTimeframe !== chartTimeframe) {
          void prefetchChartTimeframeHistory(nextSymbol, nextTimeframe);
          setChartTimeframe(nextTimeframe);
        } else {
          refreshSelectedChartHistory(nextSymbol, nextTimeframe);
        }

        return;
      }

      // New symbol, signed in: note the current broker session, so we can tell if it changes
      // before the switch is saved.
      const expectedCacheNamespace =
        captureActiveBrokerSession()?.session.cacheNamespace
        ?? activeChartSessionCacheNamespace;

      // Step 1 (now): start loading candles and symbol details. Step 2 (next frame): save the new
      // symbol and timeframe.
      chartContextCommitScheduler.request({
        prepare: () => {
          // Give the authenticated request a real dispatch turn before the
          // retained Chart tree performs its expensive symbol reconciliation.
          void prefetchChartSelectionHistory(nextSymbol, nextTimeframe);
          void prefetchInstrument(nextSymbol);
        },

        // Skip saving if the chart lost focus or the user switched account meanwhile.
        commit: () => {
          const currentSession = captureActiveBrokerSession();
          const currentCacheNamespace = currentSession?.session.cacheNamespace ?? '';
          if (
            !isScreenFocusedRef.current
            || currentCacheNamespace !== expectedCacheNamespace
          ) {
            return;
          }

          // Save the new symbol and timeframe (only the parts that changed). This redraws the
          // chart.
          const preferences = useUserPreferences.getState();
          if (preferences.chartSymbol !== nextSymbol) {
            preferences.setChartSymbol(nextSymbol);
          }

          if (preferences.chartTimeframe !== nextTimeframe) {
            preferences.setChartTimeframe(nextTimeframe);
          }
        },
      });
    },

    // Inputs of the switch function; it is rebuilt when one of them changes.
    [
      activeChartSessionCacheNamespace,
      chartContextCommitScheduler,
      chartSymbol,
      chartTimeframe,
      isPublicDemoMarket,
      refreshChartHistory,
      prefetchChartTimeframeHistory,
      refreshSelectedChartHistory,
      setChartTimeframe,
    ],
  );

  // When the broker's symbol list arrives, swap the saved symbol for the broker's exact name
  // (brokers can add suffixes such as ".m"). If the broker does not have it, a fallback such as
  // XAUUSD (gold) or EURUSD is used.
  useEffect(() => {
    if (!chartRuntimeActive) return;
    const nextSymbol = resolveBrokerChartSymbol(chartSymbol, apiSymbolsData);
    if (nextSymbol) warmChartContextAndCommit(nextSymbol, chartTimeframe);
  }, [apiSymbolsData, chartRuntimeActive, chartSymbol, chartTimeframe, warmChartContextAndCommit]);

  // Called when the WebView says it has already drawn the new symbol/timeframe from its cache. Now
  // we save the new choice right away, so the header and the chart change in the same moment.
  const commitPreactivatedChartContext = useCallback((
    nextSymbol: string,
    nextTimeframe: string,
  ) => {
    // Drop any slower switch that was still waiting.
    chartContextCommitScheduler.cancelPending();

    // The user left the chart meanwhile: do not change anything.
    if (!isScreenFocusedRef.current) {
      return;
    }

    // Signed in: the broker session must still be the one the chart was drawn for.
    if (!isPublicDemoMarket) {
      const currentCacheNamespace =
        captureActiveBrokerSession()?.session.cacheNamespace ?? '';
      if (
        !currentCacheNamespace
        || currentCacheNamespace !== chartMarketDataCacheNamespaceRef.current
      ) {
        return;
      }
    }

    // Save the symbol and timeframe (only the parts that changed).
    // The WebView has already synchronously setData() for this exact cache key.
    // Commit the paired header/query context in this same ACK turn; routing it
    // through the normal after-frame scheduler would expose the new chart under
    // the previous symbol label for one frame.
    const preferences = useUserPreferences.getState();
    if (preferences.chartSymbol !== nextSymbol) {
      preferences.setChartSymbol(nextSymbol);
    }

    if (preferences.chartTimeframe !== nextTimeframe) {
      preferences.setChartTimeframe(nextTimeframe);
    }
  }, [chartContextCommitScheduler, isPublicDemoMarket]);

  // Fill in the functions the chart windows feature calls (it was created before them):
  // how to switch the chart to a pane's symbol/timeframe and how to cancel that switch.
  chartWindowCommitContextImplementationRef.current = warmChartContextAndCommit;
  chartWindowCancelContextImplementationRef.current = () => {
    cancelPendingChartContextActivation();
    chartContextCommitScheduler.cancelPending();
  };

  // Latest split-screen state and toolbar target pane, for callbacks that read refs.
  chartWindowSplitModeRef.current = chartWindows.isSplit;
  chartWindowToolbarTargetPaneIdRef.current = chartWindows.toolbarTargetPaneId;

  // Function that opens the symbol picker for a confirmed pane; filled in later.
  const confirmedPaneSymbolPickerRef = useRef<() => void>(() => { });

  // When the active chart pane changes, end actions that belonged to the old pane. useLayoutEffect
  // runs before the screen is painted, so the user never sees the old state.
  useLayoutEffect(() => {
    const activePaneId = chartWindows.activePane.id;
    const protectionOwnerPaneId = chartDirectProtectionOwnerPaneIdRef.current;

    // Direct SL/TP mode was started in another pane: close it and hide the trade sheet.
    if (shouldReleaseChartWindowOwnedAction(protectionOwnerPaneId, activePaneId)) {
      clearChartDirectProtectionDraft();
      snapTradeSheet('hidden');
    }

    const drawingOwnerPaneId = chartDrawingToolOwnerPaneIdRef.current;

    // A drawing tool was picked in another pane: switch the tool off here and in the WebView.
    if (shouldReleaseChartWindowOwnedAction(drawingOwnerPaneId, activePaneId)) {
      chartDrawingToolOwnerPaneIdRef.current = null;
      setActiveTool(CHART_NO_DRAWING_TOOL);
      setChartDrawingInputActive(false);
      clearPendingChartDrawingTool();
      injectChartScript(
        `setDrawingTool(${JSON.stringify(CHART_NO_DRAWING_TOOL)}, { startDrawing: false });`,
      );
    }
  }, [
    chartWindows.activePane.id,
    clearChartDirectProtectionDraft,
    clearPendingChartDrawingTool,
    injectChartScript,
    setChartDrawingInputActive,
    snapTradeSheet,
  ]);

  // Tell the chart page inside the WebView whether the screen is split into several charts.
  useLayoutEffect(() => {
    if (!webViewReady || !webViewRef.current) return;
    injectChartScript(
      `if (typeof setChartWindowSplitMode === 'function') { setChartWindowSplitMode(${chartWindows.isSplit}); }`,
    );
  }, [chartWindows.isSplit, injectChartScript, webViewReady]);

  // Opens the chart windows manager (choose one, two or more charts on the screen). Other menus
  // and the trade sheet are closed first.
  const handleOpenChartWindows = useCallback(() => {
    closeChartTapMenu();
    hideChartTimeframePicker();
    hideActionSheet();
    snapTradeSheet('hidden');
    chartWindows.openManager();
  }, [chartWindows.openManager, closeChartTapMenu, hideActionSheet, snapTradeSheet]);

  // The user tapped a pane in split mode: make it the active one.
  const handleSelectChartWindowPane = useCallback((paneId: string) => {
    // Cancel a radial menu (the round tap menu) that was waiting to open, and close the tap menu.
    chartWindowRadialMenuTokenRef.current += 1;
    setPendingChartWindowRadialMenu(null);
    closeChartTapMenu();
    const currentState = chartWindowsStateRef.current;

    // That pane is already active and is the toolbar target: nothing to do.
    if (
      currentState.activePaneId === paneId
      && currentState.toolbarTargetPaneId === paneId
    ) {
      return;
    }

    // Select the pane. Once confirmed, switch the main chart data to that pane's symbol and
    // timeframe when they differ.
    // This callback is intentionally selection-only. A toolbar press can land
    // during the single-vs-double-tap delay; closing sheets here would dismiss
    // the timeframe, SL/TP, Drawing Tools, or More UI that press just opened.
    chartWindows.selectPaneFromTap(paneId, (confirmedPane) => {
      if (confirmedPane.symbol !== chartSymbol || confirmedPane.timeframe !== chartTimeframe) {
        warmChartContextAndCommit(confirmedPane.symbol, confirmedPane.timeframe);
      }
    });
  }, [chartSymbol, chartTimeframe, chartWindows.selectPaneFromTap, closeChartTapMenu, warmChartContextAndCommit]);

  // Cancels a radial menu request that is waiting to open. With a token, only that exact request
  // is cancelled (a newer one survives).
  const cancelPendingChartWindowRadialMenu = useCallback((expectedToken?: number) => {
    if (
      expectedToken === undefined
      || chartWindowRadialMenuTokenRef.current === expectedToken
    ) {
      chartWindowRadialMenuTokenRef.current += 1;
    }

    setPendingChartWindowRadialMenu((current) => (
      expectedToken === undefined || current?.token === expectedToken ? null : current
    ));
  }, []);

  // A long press or tap in a split pane asks for the radial menu. The pane is selected first; the
  // menu opens only after the selection is confirmed.
  const handleOpenChartWindowPaneRadialMenu = useCallback((
    request: ChartWindowRadialMenuRequest,
  ) => {
    // Close competing overlays first, then select the tapped auxiliary pane.
    // The token makes any older request harmless if taps arrive back-to-back.
    closeChartTapMenu();
    hideChartTimeframePicker();
    hideActionSheet();
    snapTradeSheet('hidden');

    // The gesture was made under another signed-in account: ignore it.
    if (request.gesture.ownerCredentialScopeKey !== getActiveBrokerCredentialScopeKey()) {
      cancelPendingChartWindowRadialMenu();
      return;
    }

    // New request number; older requests become harmless.
    const token = chartWindowRadialMenuTokenRef.current + 1;
    chartWindowRadialMenuTokenRef.current = token;
    setPendingChartWindowRadialMenu(null);

    // After the pane is selected, check that the request is still the newest, the account is the
    // same and the pane matches; then mark the menu as waiting to open.
    chartWindows.selectPaneFromTap(request.paneId, (confirmedPane, confirmedContext) => {
      if (
        chartWindowRadialMenuTokenRef.current !== token
        || request.gesture.ownerCredentialScopeKey !== getActiveBrokerCredentialScopeKey()
        || !isChartWindowRadialMenuRequestConfirmed(
          request,
          confirmedPane,
          confirmedContext,
          getActiveBrokerCredentialScopeKey(),
        )
      ) {
        // Something no longer matches: drop this request.
        cancelPendingChartWindowRadialMenu(token);
        return;
      }

      // All good: the effect below opens the menu after this selection is drawn.
      setPendingChartWindowRadialMenu(Object.freeze({ request, token }));
    });
  }, [
    chartWindows.selectPaneFromTap,
    cancelPendingChartWindowRadialMenu,
    closeChartTapMenu,
    hideActionSheet,
    snapTradeSheet,
  ]);

  // Opens a waiting radial menu once the pane selection has been drawn.
  useEffect(() => {
    const pending = pendingChartWindowRadialMenu;
    if (!pending) return;

    // Cancel it when it is outdated, the chart is not focused, the screen is no longer split, the
    // account changed, or the active pane no longer matches the request.
    if (
      pending.token !== chartWindowRadialMenuTokenRef.current
      || !isScreenFocused
      || !chartWindows.isSplit
      || pending.request.gesture.ownerCredentialScopeKey !== getActiveBrokerCredentialScopeKey()
      || !isChartWindowRadialMenuRequestConfirmed(
        pending.request,
        chartWindows.activePane,
        { symbol: chartSymbol, timeframe: chartTimeframe },
        getActiveBrokerCredentialScopeKey(),
      )
    ) {
      cancelPendingChartWindowRadialMenu(pending.token);
      return;
    }

    // Cancel it too when the tap menu must not open now (a drawing tool or the lot editor is in
    // use, or the menu was closed a moment ago).
    if (shouldSuppressChartTapMenu({
      activeTool,
      footerLotEditorFocused,
      footerLotEditorOpening,
      footerLotPickerOpen: footerLotPickerMode !== null,
      suppressUntil: chartTapMenuSuppressUntilRef.current,
    })) {
      cancelPendingChartWindowRadialMenu(pending.token);
      return;
    }

    // On the next frame, measure the whole chart area.
    // Measure the current full chart viewport after selection has committed,
    // then translate the pane-local tap into the menu's full-screen bounds.
    const frame = requestAnimationFrame(() => {
      syncChartViewportFrame((viewport) => {
        // Check again that nothing changed while we waited.
        if (
          pending.token !== chartWindowRadialMenuTokenRef.current
          || !isScreenFocusedRef.current
          || pending.request.gesture.ownerCredentialScopeKey !== getActiveBrokerCredentialScopeKey()
        ) {
          cancelPendingChartWindowRadialMenu(pending.token);
          return;
        }

        // The active pane must still exist, the screen must still be split, and the pane must
        // still match the request.
        const currentState = chartWindowsStateRef.current;
        const currentPane = currentState.panes.find(
          (pane) => pane.id === currentState.activePaneId,
        );

        const currentPreferences = useUserPreferences.getState();
        if (
          !currentPane
          || currentState.panes.length <= 1
          || !isChartWindowRadialMenuRequestConfirmed(
            pending.request,
            currentPane,
            {
              symbol: currentPreferences.chartSymbol,
              timeframe: currentPreferences.chartTimeframe,
            },
            getActiveBrokerCredentialScopeKey(),
          )
        ) {
          cancelPendingChartWindowRadialMenu(pending.token);
          return;
        }

        // Turn the tap point inside the pane into a point on the full chart area.
        const nextBounds = {
          width: viewport.width,
          height: viewport.height,
        };

        const nextAnchor = mapChartWindowGestureToMenuAnchor(
          pending.request.gesture,
          nextBounds,
        );

        // The point is outside the chart: no menu.
        if (!nextAnchor) {
          cancelPendingChartWindowRadialMenu(pending.token);
          return;
        }

        // Save the chart area size, note when the menu opened, and open it at the tap point.
        chartTapMenuBoundsRef.current = nextBounds;
        setChartTapMenuBounds((current) => (
          current.width === nextBounds.width && current.height === nextBounds.height
            ? current
            : nextBounds
        ));

        chartTapMenuVisibleDrawingCountRef.current = 0;
        chartTapMenuOpenedAtRef.current = Date.now();
        setChartTapMenuAnchor(nextAnchor);

        // The request is done.
        setPendingChartWindowRadialMenu((current) => (
          current?.token === pending.token ? null : current
        ));
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [
    activeTool,
    cancelPendingChartWindowRadialMenu,
    chartSymbol,
    chartTimeframe,
    chartWindows.activePane,
    chartWindows.isSplit,
    footerLotEditorFocused,
    footerLotEditorOpening,
    footerLotPickerMode,
    isScreenFocused,
    pendingChartWindowRadialMenu,
    syncChartViewportFrame,
  ]);

  // Leaving the chart or leaving split mode cancels any waiting radial menu.
  useEffect(() => {
    if (isScreenFocused && chartWindows.isSplit) return;
    cancelPendingChartWindowRadialMenu();
  }, [cancelPendingChartWindowRadialMenu, chartWindows.isSplit, isScreenFocused]);

  // A change of signed-in account also cancels it and closes the tap menu.
  useEffect(() => {
    cancelPendingChartWindowRadialMenu();
    closeChartTapMenu();
  }, [activeChartCredentialScopeKey, cancelPendingChartWindowRadialMenu, closeChartTapMenu]);

  // The user picked a timeframe (M1, M5, H1, D1...). It applies to the toolbar target pane, or to
  // all panes when there is no target.
  const handleTimeframeSelect = useCallback((nextTimeframe: string) => {
    // Mid-replay timeframe switch: re-aggregate at exact cursor (0 network on same base TF; rollback on cross-base miss).
    if (replayBridge.handleReplayTimeframeSwitch(nextTimeframe)) {
      hideChartTimeframePicker();
      if (Platform.OS !== 'ios') {
        closeChartTapMenu();
      } else {
        chartTapMenuOpenedAtRef.current = null;
        chartTapMenuVisibleDrawingCountRef.current = 0;
      }
      hideActionSheet();
      return;
    }
    runImmediateAction(`chart.timeframe.${nextTimeframe}`, () => {
      // Stop any switch still running and close the timeframe picker.
      cancelPendingChartContextActivation();
      hideChartTimeframePicker();
      const targetPanes = chartWindows.toolbarTargetPaneId === null
        ? chartWindows.state.panes
        : chartWindows.state.panes.filter(
          (pane) => pane.id === chartWindows.toolbarTargetPaneId,
        );

      // Same timeframe as now: close the menus on non-iOS; keep iOS Liquid Glass radial open until outside tap.
      if (targetPanes.every((pane) => pane.timeframe === nextTimeframe)) {
        if (Platform.OS !== 'ios') {
          closeChartTapMenu();
        } else {
          chartTapMenuOpenedAtRef.current = null;
          chartTapMenuVisibleDrawingCountRef.current = 0;
        }
        hideActionSheet();
        return;
      }

      // Close menus, go back to the normal "auto" time range, and change the timeframe. The ring
      // disappears on the native side at once on Android. On iOS, the Liquid Glass radial menu
      // stays open on the chart so the user can keep gliding radially until tapping outside it.
      const tapMenuAnchorAtSelect = chartTapMenuAnchorRef.current;
      if (Platform.OS !== 'ios') {
        chartTapRadialMenuRef.current?.hideNow();
      }
      hideActionSheet();
      setActiveDateRange('auto');
      setCustomDateValue(null);
      chartWindows.updateToolbarTargetContext({ timeframe: nextTimeframe });
      const cachedSwitch = pendingChartContextActivationRef.current;
      if (Platform.OS === 'ios') {
        // Stay visible on iOS until the user taps outside the radial menu; clear the
        // opening timestamp so dismissing after a timeframe tap is never treated as a double-tap.
        chartTapMenuOpenedAtRef.current = null;
        chartTapMenuVisibleDrawingCountRef.current = 0;
      } else if (
        tapMenuAnchorAtSelect !== null
        && cachedSwitch !== null
        && cachedSwitch.timeframe === normalizeTimeframe(nextTimeframe)
      ) {
        deferredChartTapMenuCloseRef.current = tapMenuAnchorAtSelect;
      } else {
        closeChartTapMenu();
      }
    });
  }, [
    cancelPendingChartContextActivation,
    chartWindows.state.panes,
    chartWindows.toolbarTargetPaneId,
    chartWindows.updateToolbarTargetContext,
    closeChartTapMenu,
    hideActionSheet,
  ]);

  // The user picked a symbol in the symbol picker. It tries the fastest way first: show the chart
  // the WebView already drew for that symbol before. If that is not possible it falls back to the
  // normal loading path.
  const handleSymbolSelect = useCallback((nextSymbol: string) => {
    runImmediateAction(`chart.symbol.${nextSymbol}`, () => {
      // Cancel any older switch and any UI clean-up still waiting.
      cancelPendingChartContextActivation();
      cancelPendingSymbolUiReset();
      chartContextCommitScheduler.cancelPending();

      // Same symbol as now: just close the menus.
      if (nextSymbol === chartSymbol) {
        chartContextCommitScheduler.cancelPending();
        hideActionSheet();
        closeChartTapMenu();

        return;
      }

      // Signed in: start the candle request and the symbol details request now.
      // Start the authenticated selected-symbol request before any retained
      // sheet or Chart state update can monopolize this JS turn. Broker auth
      // resolves through promises, so one task boundary lets fetch dispatch
      // first while preserving an effectively immediate sheet close.
      if (!isPublicDemoMarket) {
        void prefetchChartSelectionHistory(nextSymbol, chartTimeframe);
        void prefetchInstrument(nextSymbol);
      }

      // Ask the WebView to show its cached chart for this symbol. When it answers, save the choice
      // at once (cache hit) or use the normal path (cache miss or timeout).
      // Before changing the selected symbol, try to show its previously painted
      // chart. A cache hit stays visible; a miss or timeout uses the normal
      // history-loading path below.
      const activationPending = requestWarmChartContextActivationImplementationRef.current(
        nextSymbol,
        chartTimeframe,
        (activated) => {
          if (activated) {
            commitPreactivatedChartContext(nextSymbol, chartTimeframe);
            return;
          }

          warmChartContextAndCommit(nextSymbol, chartTimeframe);
        },
      );

      // The WebView could not even try: use the normal path now.
      if (!activationPending) {
        warmChartContextAndCommit(nextSymbol, chartTimeframe);
      }

      // Close the menus and reset the time range on the next turn, unless the user left the chart
      // or switched account in the meantime.
      const expectedCacheNamespace =
        captureActiveBrokerSession()?.session.cacheNamespace
        ?? activeChartSessionCacheNamespace;

      const timeout = setTimeout(() => {
        // A newer symbol pick replaced this clean-up.
        if (pendingSymbolUiResetTimeoutRef.current !== timeout) {
          return;
        }

        pendingSymbolUiResetTimeoutRef.current = null;

        // The chart lost focus or the account changed: leave the screen as it is.
        const currentCacheNamespace =
          captureActiveBrokerSession()?.session.cacheNamespace
          ?? '';

        if (
          !isScreenFocusedRef.current
          || currentCacheNamespace !== expectedCacheNamespace
        ) {
          return;
        }

        // Close the menus and go back to the normal "auto" time range for the new symbol.
        hideActionSheet();
        closeChartTapMenu();
        setActiveDateRange('auto');
        setCustomDateValue(null);
      }, 0);

      // Remember the timer so a newer pick or leaving the chart can cancel it.
      pendingSymbolUiResetTimeoutRef.current = timeout;
    });

    // Inputs of the symbol handler; it is rebuilt when one of them changes.
  }, [
    activeChartSessionCacheNamespace,
    cancelPendingChartContextActivation,
    cancelPendingSymbolUiReset,
    chartContextCommitScheduler,
    chartSymbol,
    chartTimeframe,
    closeChartTapMenu,
    commitPreactivatedChartContext,
    hideActionSheet,
    isPublicDemoMarket,
    warmChartContextAndCommit,
  ]);

  // Keep the latest symbol-selection handler in a ref so `symbolPickerActions`
  // only rebuilds its O(N) row array when `availableSymbols` identity changes.
  const handleSymbolSelectRef = useRef(handleSymbolSelect);
  handleSymbolSelectRef.current = handleSymbolSelect;

  // One row per available symbol in the picker, with the full name as subtitle (for example
  // "EURUSD" / "Euro vs US Dollar").
  const symbolPickerActions = useMemo(
    () => availableSymbols.map((sym) => ({
      label: sym,
      subtitle: resolveChartSymbolFullName(sym),
      onPress: () => handleSymbolSelectRef.current(sym),
    })),
    [availableSymbols],
  );

  // Key that changes when the picker content changes, so the preloaded picker is rebuilt.
  const symbolPickerVisualKey = useMemo(
    () => `chart.symbolPicker:${t('Select Symbol')}:${availableSymbols.join('|')}`,
    [availableSymbols, t],
  );

  // Settings for the symbol picker sheet: searchable, MT5 look, large size, at most 9 rows drawn
  // at first, fast slide-in, and it stays full height when the keyboard opens.
  const symbolPickerActionSheetConfig = useMemo<ChartSymbolPickerSheetConfig>(
    () => ({
      title: t('Select Symbol'),
      searchable: true,
      compactText: true,
      presentation: 'mt5Plain',
      deferOffscreenActions: true,
      maximumVisibleActionRows: 9,
      detent: 'large',
      instantOpen: true,

      // The subtitle-aware viewport is stable before reveal, so this can share
      // the same UI-thread motion as Drawing Tools and the More menu.
      entryMotion: 'mt5Slide',

      // The picker has its own preloaded host, so it can use a shorter eased
      // slide without changing the motion of any shared ActionSheet surface.
      mt5SlideMotionProfile: 'fast',
      immediateHostHideOnClose: true,
      runActionAfterClose: false,
      visualKey: symbolPickerVisualKey,

      // Keep the sheet fixed when the search keyboard opens (no rise/jump);
      // the keyboard just overlays the lower part of the list.
      keepFullHeightOnKeyboard: true,
      actions: symbolPickerActions,
    }),
    [symbolPickerActions, symbolPickerVisualKey, t],
  );

  // While the chart is focused, prepare things ahead so later taps open instantly. When it loses
  // focus, hide the symbol picker.
  useEffect(() => {
    if (!isScreenFocused) {
      hideChartSymbolPickerSheet();
      return;
    }

    // Build the symbol picker in a hidden host.
    // Mount the exact searchable rows in the dedicated hidden host so radial,
    // trade-sheet, and symbol-header taps can start the native slide instantly.
    preloadChartSymbolPickerSheet(symbolPickerActionSheetConfig);

    // Prepare the New Order screen and its data for this symbol.
    // Warm the New Order shell so one-click-off Buy/Sell paints instantly with
    // origin=chart (back returns to Chart, not Quotes/Trade).
    prepareOrderTicketLaunch(chartSymbol, 'chart');
    prefetchOrderTicketData(resolveTradingLoginString(), chartSymbol);

    // Load the code of heavy screens early on iOS; skip speculative idle module evaluation on
    // Android so Hermes heap stays minimal until the user actually opens those destinations.
    if (Platform.OS !== 'android') {
      // Preload the full ticket module so the post-paint router.push is a thin mount.
      void preloadDeferredRouteModule(
        ORDER_TICKET_ROUTE_MODULE_CACHE_KEY,
        loadOrderTicketScreenRoute,
      );

      // Premount heavy chart destinations so toolbar taps open without lag.
      void preloadDeferredRouteModule('chart.indicators', () =>
        import('./IndicatorsScreen').then((m) => m.IndicatorsScreen as React.ComponentType),
      );
    }
  }, [
    chartSymbol,
    isScreenFocused,
    symbolPickerActionSheetConfig,
  ]);

  // Opens the symbol picker for the active chart, then clears small chart editors after the next
  // frame.
  const openSymbolPickerForActivePane = useCallback(() => {
    runImmediateAction('chart.symbolPicker.open', () => {
      // Every completed interaction leaves a fresh hidden native host behind,
      // so repeat opens cannot replay the previous final compositor pose.
      showChartSymbolPickerSheet(symbolPickerActionSheetConfig);
      scheduleChartActionSheetContextReset();
    });
  }, [
    scheduleChartActionSheetContextReset,
    symbolPickerActionSheetConfig,
  ]);

  // Fill in the "open picker" function used after a pane is confirmed.
  confirmedPaneSymbolPickerRef.current = openSymbolPickerForActivePane;

  // Tap on the symbol name at the top of the chart: open the symbol picker.
  const handleOpenSymbolPicker = useCallback(() => {
    // The user just dragged the symbol header to move it; that ends with a tap event too, which
    // must not open the picker.
    // A hold-drag of the movable symbol header ends with the same tap event;
    // it must reposition the header, not open the picker.
    if (
      chartSymbolHeaderDragArmedRef.current ||
      Date.now() <= chartSymbolHeaderTapSuppressUntilRef.current
    ) {
      return;
    }

    openSymbolPickerForActivePane();
  }, [
    openSymbolPickerForActivePane,
  ]);

  // Tap on the symbol name of one pane in split mode: close other menus, select that pane, switch
  // the chart data to it if needed, then open the symbol picker for it.
  const handleOpenChartWindowPaneSymbolPicker = useCallback((paneId: string) => {
    closeChartTapMenu();
    hideChartTimeframePicker();
    hideActionSheet();
    snapTradeSheet('hidden');
    chartWindows.selectPaneFromTap(paneId, (confirmedPane) => {
      // Opening the picker automatically brings the unconfirmed tapped pane to the
      // front. If they never select a new symbol, the pane stays active.
      if (
        confirmedPane.id !== paneId
        || confirmedPane.symbol !== chartSymbol
        || confirmedPane.timeframe !== chartTimeframe
      ) {
        warmChartContextAndCommit(confirmedPane.symbol, confirmedPane.timeframe);
      }

      confirmedPaneSymbolPickerRef.current();
    });
  }, [
    chartSymbol,
    chartTimeframe,
    chartWindows.selectPaneFromTap,
    closeChartTapMenu,
    hideActionSheet,
    snapTradeSheet,
    warmChartContextAndCommit,
  ]);

  // Opens the timeframe picker (M1, M5, H1...). The picker is already built and hidden, so it only
  // has to be shown.
  const handleOpenTimeframePicker = useCallback(() => {
    runImmediateAction('chart.timeframePicker.open', () => {
      // Paint the retained overlay immediately — do not re-render ChartScreen
      // or start multi-timeframe history work on the open critical path.
      showChartTimeframePicker();
      hideActionSheet();
      closeChartTapMenu();
      scheduleChartActionSheetContextReset();

      // When the phone is idle, start loading the history of the other timeframes, so whichever
      // the user picks can show quickly.
      scheduleIdleWork(() => {
        timeframes.forEach((tf) => {
          if (tf !== chartTimeframe) {
            void prefetchChartTimeframeHistory(chartSymbol, tf);
          }
        });
      }, { delayMs: 0, timeoutMs: 1200 });
    });
  }, [
    chartSymbol,
    chartTimeframe,
    closeChartTapMenu,
    hideActionSheet,
    prefetchChartTimeframeHistory,
    scheduleChartActionSheetContextReset,
  ]);

  // The user picked a chart style (candles, hollow candles, renko, line, area).
  const handleSelectChartType = useCallback((nextType: ChartVisualType) => {
    runImmediateAction(`chart.chartType.select.${nextType}`, () => {
      closeChartTapMenu();

      // Area chart: turn on the crosshair (price/time reader) automatically, and note that this
      // picker turned it on, unless the user had already chosen it.
      if (nextType === 'area') {
        // Preserve an explicitly selected crosshair. Only mark the tool as
        // auto-owned when this picker actually had to arm Area inspection.
        if (activeTool !== CHART_CROSSHAIR_TOOL) {
          handleSetTool(CHART_CROSSHAIR_TOOL, { areaAutoInspector: true });
        }

        // Leaving the area chart: turn off the crosshair only if this picker turned it on for this
        // pane. A crosshair the user chose stays on.
      } else if (
        chartType === 'area'
        && activeTool === CHART_CROSSHAIR_TOOL
        && areaAutoInspectorOwnerPaneIdRef.current === chartWindows.activePane.id
      ) {
        // The picker may release only the Area inspector it armed for this
        // pane. A manually selected crosshair remains active on other types.
        handleSetTool(CHART_NO_DRAWING_TOOL);
      }

      // Save the new style and close the menu.
      setChartVisualType(nextType);
      hideActionSheet();
    });
  }, [
    activeTool,
    chartType,
    chartWindows.activePane.id,
    closeChartTapMenu,
    handleSetTool,
    hideActionSheet,
    setChartVisualType,
  ]);

  // Rows of the "Chart Type" menu. The current style shows "Current" and a blue icon.
  const chartTypePickerActions = useMemo(
    // Area and Renko are first-class persisted chart types and use the same
    // picker/action flow as the original candle, hollow, and line choices.
    () => [
      { key: 'candles' as const, label: 'Candlestick', icon: 'stats-chart' as const },
      { key: 'hollow' as const, label: 'Hollow Candles', icon: 'stats-chart-outline' as const },
      { key: 'renko' as const, label: 'Renko', icon: 'grid-outline' as const },
      { key: 'line' as const, label: 'Line', icon: 'trending-up-outline' as const },
      { key: 'area' as const, label: 'Area', icon: 'analytics-outline' as const },
    ].map((option) => {
      const active = chartType === option.key;

      return {
        label: option.label,
        subtitle: active ? t('Current') : undefined,
        icon: <Ionicons name={option.icon} size={20} color={active ? BLUE : TEXT_MUTED} />,
        onPress: () => handleSelectChartType(option.key),
      };
    }),
    [BLUE, TEXT_MUTED, chartType, handleSelectChartType, t],
  );

  // Opens the "Chart Type" menu, then clears small chart editors after the next frame.
  const handleOpenChartTypePicker = useCallback(() => {
    runImmediateAction('chart.chartType.open', () => {
      showChartActionSheet({
        title: t('Chart Type'),
        detent: 'auto',
        instantOpen: true,
        presentation: 'mt5Plain',
        showActionIcons: true,
        actions: chartTypePickerActions,
      });

      scheduleChartActionSheetContextReset();
    });
  }, [chartTypePickerActions, scheduleChartActionSheetContextReset, showChartActionSheet, t]);

  // Opens the Objects page (the list of drawings on this chart). A ready-made copy of the page is
  // shown at once; the real navigation follows a frame later. The pane id tells the page which
  // chart window's drawings to list.
  const handleOpenObjectsScreen = useCallback(() => {
    runImmediateAction('chart.objects.open', () => {
      const launchRevision = showChartActionLaunch('objects', chartSymbol);
      const chartWindowPaneId = chartWindows.toolbarTargetPaneId
        ?? chartWindows.activePane.id;

      // Go to the real Objects route. If navigation fails, hide the ready-made copy again.
      const navigateToObjects = () => {
        scheduleChartActionLaunchNavigation(launchRevision, () => {
          try {
            router.push({
              pathname: '/chart/objects',
              params: {
                launchRevision: String(launchRevision),
                symbol: chartSymbol,
                chartWindowPaneId,
                chartWindowSplit: String(chartWindows.isSplit),
              },
            });
          } catch {
            hideChartActionLaunch(launchRevision);
          }
        });
      };

      closeChartTapMenu();

      // First let the WebView save its latest drawings; navigation runs when that is done.
      if (requestChartDrawingSyncForObjects(navigateToObjects)) {
        return;
      }

      // The chart is not ready to sync: go now with the saved drawings.
      navigateToObjects();
    });
  }, [
    chartSymbol,
    chartWindows.activePane.id,
    chartWindows.isSplit,
    chartWindows.toolbarTargetPaneId,
    closeChartTapMenu,
    requestChartDrawingSyncForObjects,
  ]);

  // Opens the details pop-up of the trading signal shown on the chart.
  const handleOpenSignalDetails = useCallback(() => {
    runImmediateAction('chart.signalDetails.open', () => {
      closeChartTapMenu();
      setShowSignalDetails(true);
    });
  }, [closeChartTapMenu]);

  // Rows of the "Drawing Tools" menu: every tool (lines, shapes, text...) plus actions such as
  // undo, redo, hide all, lock all, magnet mode and delete. Each row closes the menu before its
  // action runs.
  const drawingToolsActions = useMemo(
    () => dismissBeforeDrawingToolsSelection(
      // Build the rows from the current drawing state (undo/redo possible, drawings present,
      // hidden, locked, selected) and the handlers for each action.
      createDrawingToolsActionSheetActions({
        canRedoDrawing: drawingHistoryState.canRedo,
        canUndoDrawing: drawingHistoryState.canUndo,
        chartHideAll,
        chartLockAll,
        dangerIconColor: T.trading.sell.primary,
        drawingMagnetMode,
        hasDrawings: hasChartDrawings,
        hasHiddenDrawings: hasHiddenChartDrawings,
        hasLockedDrawings: hasLockedChartDrawings,
        hasSelectedDrawing: selectedDrawingId !== null,
        iconColor: TEXT_MUTED,
        onClearDrawings: handleRequestDeleteAllDrawings,
        onDeleteSelectedDrawing: handleDeleteSelectedDrawing,
        onHideSelectedDrawing: handleHideSelectedDrawing,
        onRedoDrawing: handleRedoDrawing,
        onSelectDrawingMode: handleSelectDrawingMode,
        onSelectTool: handleSetTool,
        onShowAllDrawings: handleShowAllDrawings,
        onToggleHide: handleToggleHide,
        onToggleLock: handleToggleLock,
        onToggleMagnetMode: handleToggleMagnetMode,
        onToggleSelectedDrawingLock: handleToggleSelectedDrawingLock,
        onToggleStickyMode: handleToggleStickyMode,
        onUndoDrawing: handleUndoDrawing,
        onUnlockAllDrawings: handleUnlockAllDrawings,
        onZoomTool: handleZoomTool,
        selectedDrawingLocked: selectedDrawingRecord?.locked === true,
        stickyDrawingMode,
      }),

      // The function that closes the menu before a row's action runs.
      hideChartActionSheet,
    ),

    // Inputs of the menu rows; they are rebuilt when one of these changes.
    [
      TEXT_MUTED,
      T.trading.sell.primary,
      chartHideAll,
      chartLockAll,
      drawingHistoryState,
      drawingMagnetMode,
      handleDeleteSelectedDrawing,
      handleHideSelectedDrawing,
      handleRedoDrawing,
      handleRequestDeleteAllDrawings,
      handleSelectDrawingMode,
      handleSetTool,
      handleShowAllDrawings,
      handleToggleHide,
      handleToggleLock,
      handleToggleMagnetMode,
      handleToggleSelectedDrawingLock,
      handleToggleStickyMode,
      handleUndoDrawing,
      handleUnlockAllDrawings,
      handleZoomTool,
      hasChartDrawings,
      hasHiddenChartDrawings,
      hasLockedChartDrawings,
      hideChartActionSheet,
      selectedDrawingId,
      selectedDrawingRecord,
      stickyDrawingMode,
    ],
  );

  // Key that changes when anything visible in the Drawing Tools menu changes (switch states,
  // undo/redo, language), so the preloaded menu is rebuilt only then.
  const drawingToolsVisualKey = useMemo(
    () => [
      'chart.drawingTools',
      drawingToolsActions.length,
      chartHideAll ? 'hide' : 'show',
      chartLockAll ? 'lock' : 'unlock',
      drawingMagnetMode ? 'magnet' : 'free',
      stickyDrawingMode ? 'sticky' : 'once',
      drawingHistoryState.canUndo ? 'undo' : 'noUndo',
      drawingHistoryState.canRedo ? 'redo' : 'noRedo',
      t('Undo Drawing'),
    ].join('|'),
    [
      chartHideAll,
      chartLockAll,
      drawingHistoryState,
      drawingMagnetMode,
      drawingToolsActions.length,
      stickyDrawingMode,
      t,
    ],
  );

  // Settings for the Drawing Tools sheet: searchable, MT5 look, large size, 12 rows drawn at first
  // (the rest when scrolling), slide-in like the More menu, and it keeps its height when the
  // search keyboard opens.
  const drawingToolsActionSheetConfig = useMemo<Parameters<typeof showChartActionSheet>[0]>(
    () => ({
      title: t('Drawing Tools'),
      searchable: true,
      searchPlaceholder: t('Search drawing tools...'),
      compactText: true,
      presentation: 'mt5Plain',
      showActionIcons: true,
      deferOffscreenActions: true,

      // Drawing rows are shorter than Symbol Picker rows (they have no
      // subtitle). Twelve rows gives both searchable sheets the same physical
      // large-sheet viewport while the remaining tools stay virtualized.
      maximumVisibleActionRows: 12,
      minimumTopInset: drawingToolsSheetTopInset,

      // Keep one More-menu-sized viewport stable while FlatList supplies the
      // remaining tools only as the user scrolls.
      detent: 'large',
      instantOpen: true,

      // Slide up with the same MT5 entry motion as the 3-dot More menu.
      entryMotion: 'mt5Slide',

      // Same direct host hide as symbol picker — avoids replaying a close slide
      // that looked like a second shrink when reopening tools.
      immediateHostHideOnClose: true,
      runActionAfterClose: false,
      visualKey: drawingToolsVisualKey,

      // Match Symbol Picker: focusing search must not resize or lift the sheet.
      keepFullHeightOnKeyboard: true,
      actions: drawingToolsActions,
    }),
    [drawingToolsActions, drawingToolsSheetTopInset, drawingToolsVisualKey, t],
  );

  // While the chart is focused, build the Drawing Tools menu in a hidden slot, so it can open
  // instantly.
  useEffect(() => {
    if (!isScreenFocused) return;
    preloadScopedActionSheet('chart', drawingToolsActionSheetConfig);
  }, [drawingToolsActionSheetConfig, isScreenFocused, preloadScopedActionSheet]);

  // Other chart menus share that hidden slot. When one of them closes, put the Drawing Tools menu
  // back in it. The returned function stops listening.
  useEffect(() => {
    if (!isScreenFocused) return undefined;

    // Drawing Tools still uses Chart's shared hidden ActionSheet slot. Other
    // shared Chart menus may replace it while visible, so restore Drawing Tools
    // as soon as they close. The dedicated Symbol Picker host is independent.
    return useUIState.subscribe((state, previousState) => {
      if (state.scopedActionSheets.chart === previousState.scopedActionSheets.chart) {
        return;
      }
      if (
        previousState.scopedActionSheets.chart !== null &&
        state.scopedActionSheets.chart === null
      ) {
        preloadScopedActionSheet('chart', drawingToolsActionSheetConfig);
      }
    });
  }, [drawingToolsActionSheetConfig, isScreenFocused, preloadScopedActionSheet]);

  // Opens the Drawing Tools menu. Remembers which chart pane asked, so a tool picked later is used
  // in that pane.
  const handleOpenDrawingTools = useCallback((
    confirmation: ChartWindowToolbarTargetConfirmation,
  ) => {
    ensureChartDrawingToolsLoaded();
    chartDrawingToolOwnerPaneIdRef.current =
      resolveChartWindowCommandOwnerPaneId(confirmation);
    runImmediateAction('chart.drawingTools.open', () => {
      // The normal way to open the menu through React state.
      const adoptDrawingToolsSheet = () => {
        closeChartTapMenu();
        showChartActionSheet(drawingToolsActionSheetConfig);
        scheduleChartActionSheetContextReset();
      };

      // Fast way: show the hidden, already built menu right now. If that works, do the slower
      // React update after the next frame.
      // The exact Drawing Tools config is already mounted by the preload
      // effect. Reveal those native pixels in the touch-start turn. Defer the
      // heavier Zustand/React adoption until those queued native props have
      // painted; doing both in one JS turn blocks the reveal on slower phones.
      const retainedRevision = requestRetainedActionSheetPreview(drawingToolsVisualKey);
      const retainedRevealAccepted = commitRetainedActionSheetPreview(
        retainedRevision,
        drawingToolsVisualKey,
      );

      if (retainedRevealAccepted) {
        scheduleAfterFirstFrame(adoptDrawingToolsSheet);
        return;
      }

      // The hidden menu was not ready (very fast tap): open it the normal way.
      cancelRetainedActionSheetPreview(retainedRevision);

      // A faster-than-preload tap still opens correctly through React.
      adoptDrawingToolsSheet();
    });
  }, [
    closeChartTapMenu,
    drawingToolsActionSheetConfig,
    drawingToolsVisualKey,
    ensureChartDrawingToolsLoaded,
    scheduleChartActionSheetContextReset,
    showChartActionSheet,
  ]);

  // Opens the chart settings panel. It is already mounted and is only made visible, so it opens in
  // the same tap.
  const handleOpenSettingsScreen = useCallback(() => {
    runImmediateAction('chart.settings.open', () => {
      closeChartTapMenu();

      // Sidebar-style retained host: first paint in this press turn, no stack push.
      hideChartConfigDestination();
      showChartSettingsHost();
    });
  }, [closeChartTapMenu]);

  // Switches the chart between normal and full screen.
  const handleToggleChartExpanded = useCallback(() => {
    runImmediateAction('chart.expand.toggle', () => {
      const nextExpanded = !isChartExpanded;
      closeChartTapMenu();
      setIsChartExpanded(nextExpanded);
    });
  }, [closeChartTapMenu, isChartExpanded, setIsChartExpanded]);

  /**
   * Action handler for removing the current symbol from the user's favorites list.
   * This is triggered from the chart's more (3-dot) menu.
   */
  const handleChartMoreRemoveFromFavorites = useCallback(() => {
    // Close the menu and remove the symbol from the local favourites list.
    hideActionSheet();
    removeQuoteSymbol(chartSymbol);

    // Signed in: also remove it from the watchlist saved on the server.
    if (isLoggedIn) {
      removeServerWatchlistSymbol(chartSymbol);
    }
  }, [
    chartSymbol,
    hideActionSheet,
    isLoggedIn,
    removeQuoteSymbol,
    removeServerWatchlistSymbol,
  ]);

  /**
   * Action handler for opening the Trading Calculator screen for the current symbol.
   */
  const handleOpenChartTradingCalculator = useCallback(() => {
    // Show the ready-made calculator page at once, then navigate to the real route a frame later.
    // On a navigation error, hide the ready-made page again.
    runImmediateAction('chart.calculator.open', () => {
      const launchRevision = showChartActionLaunch('calculator', chartSymbol);
      scheduleChartActionLaunchNavigation(launchRevision, () => {
        try {
          router.push({
            pathname: '/chart/calculator',
            params: { launchRevision: String(launchRevision), symbol: chartSymbol },
          });
        } catch {
          hideChartActionLaunch(launchRevision);
        }
      });
    });
  }, [chartSymbol]);

  /**
   * Action handler for opening the Analytics screen for the current symbol.
   */
  const handleOpenChartAnalytics = useCallback(() => {
    // Same quick-launch pattern for the Analytics page.
    runImmediateAction('chart.analytics.open', () => {
      const launchRevision = showChartActionLaunch('analytics', chartSymbol);
      scheduleChartActionLaunchNavigation(launchRevision, () => {
        try {
          router.push({
            pathname: '/chart/analytics',
            params: { launchRevision: String(launchRevision), symbol: chartSymbol },
          });
        } catch {
          hideChartActionLaunch(launchRevision);
        }
      });
    });
  }, [chartSymbol]);

  /**
   * Action handler for opening the Level 2 Depth of Market (DOM) screen for the current symbol.
   */
  const handleOpenChartDom = useCallback(() => {
    runImmediateAction('chart.dom.open', () => {
      router.push({
        pathname: '/chart/dom',
        params: { symbol: chartSymbol },
      });
    });
  }, [chartSymbol]);

  // Icon for the "Chart Type" row of the More menu; it matches the current chart style.
  // Keep the More-menu icon aligned with the currently selected visual type.
  const chartTypeIconName =
    chartType === 'renko'
      ? 'grid-outline'
      : chartType === 'area'
        ? 'analytics-outline'
        : chartType === 'candles' || chartType === 'hollow'
          ? 'stats-chart'
          : chartType === 'bars'
            ? 'bar-chart-outline'
            : 'trending-up-outline';

  /**
   * Defines the list of actions available in the Chart's More (3-dot) menu.
   * This includes options to toggle UI elements like the Volume Bar, change Chart Type,
   * and navigate to related screens (Analytics, etc.).
   */
  const chartMoreActions = useMemo(
    () => [
      // Bar Replay entry point inside More actions sheet (hidden when not logged in).
      ...(isBarReplayAllowed
        ? [{
          label: t(replayBridge.isReplayActive ? 'Exit Bar Replay' : 'Bar Replay'),
          icon: <Ionicons name="play-back-outline" size={20} color={replayBridge.isReplayActive ? BLUE : TEXT_MUTED} />,
          onPress: () => {
            hideChartActionSheet();
            replayBridge.openReplayFromToolbar();
          },
        }]
        : []),

      // Enters or leaves full screen mode.
      {
        label: t(isChartExpanded ? 'Exit fullscreen' : 'Fullscreen'),
        icon: <Ionicons name={isChartExpanded ? 'contract-outline' : 'expand-outline'} size={20} color={TEXT_MUTED} />,
        onPress: () => {
          hideChartActionSheet();
          handleToggleChartExpanded();
        },
      },

      // Quick Volumes toggle: sets showTickVolumes = !(showTickVolumes || showRealVolumes)
      // and showRealVolumes = false atomically via store action.
      {
        label: t(hasChartVolumeEnabled ? 'Hide Volume Bar' : 'Show Volume Bar'),
        icon: <Ionicons name={hasChartVolumeEnabled ? 'eye-off-outline' : 'bar-chart-outline'} size={20} color={TEXT_MUTED} />,
        onPress: () => setChartViewportShowVolumePane(!hasChartVolumeEnabled),
      },

      // Chart without grid: hides or restores the dotted grid lines. Uses the
      // same persisted `showGrid` preference as Chart Preferences and the
      // Chart settings sheet, so all three entry points stay in sync.
      {
        label: t(chartDisplay.showGrid ? 'Hide Grid' : 'Show Grid'),
        icon: <Ionicons name={chartDisplay.showGrid ? 'eye-off-outline' : 'grid-outline'} size={20} color={TEXT_MUTED} />,
        onPress: () => handleToggleChartDisplayAction('showGrid'),
      },

      // Opt-in hold-and-drag repositioning of the symbol/OHLC header so it
      // never covers a trade marker rendered near the top of the chart.
      {
        label: t('Movable symbol header'),
        icon: <Ionicons name="move-outline" size={20} color={TEXT_MUTED} />,
        muted: chartDisplay.movableSymbolHeader === true,
        onPress: () => handleToggleChartDisplayAction('movableSymbolHeader'),
      },

      // Trade execution sound toggle: mutes or restores Buy, Sell, and Close trade confirmation sounds.
      {
        label: t(tradeSoundsEnabled ? 'Mute Trade Sound' : 'Enable Trade Sound'),
        icon: (
          <Ionicons
            name={tradeSoundsEnabled ? 'volume-mute-outline' : 'volume-high-outline'}
            size={20}
            color={TEXT_MUTED}
          />
        ),
        onPress: () => setTradeSoundsEnabled(!tradeSoundsEnabled),
      },

      // Conditional action: Toggles the drawing tools sidebar when the chart is in fullscreen mode
      ...(isChartExpanded
        ? [{
          label: t(chartViewportShowDrawingToolbar ? 'Hide Drawing Tools' : 'Show Drawing Tools'),
          icon: <Ionicons name={chartViewportShowDrawingToolbar ? 'eye-off-outline' : 'pencil-outline'} size={20} color={TEXT_MUTED} />,
          onPress: () => {
            if (!chartViewportShowDrawingToolbar) {
              ensureChartDrawingToolsLoaded();
            }
            setChartViewportShowDrawingToolbar(!chartViewportShowDrawingToolbar);
          },
        }]
        : []),

      // Opens every supported visual type, including Area and price-driven Renko.
      {
        label: t('Chart Type'),
        icon: <Ionicons name={chartTypeIconName} size={20} color={TEXT_MUTED} />,
        onPress: () => {
          // Open the Chart Type menu on the next frame, after the More menu has closed.
          requestAnimationFrame(handleOpenChartTypePicker);
        },
      },

      // Resets the chart's zoom, scale, and scroll state back to the default view
      {
        label: t('Reset Chart'),
        icon: <Ionicons name="refresh-outline" size={20} color={TEXT_MUTED} />,
        onPress: handleResetChartViewport,
      },

      // Navigates to the Analytics screen
      {
        label: t('Analytics'),
        icon: <Ionicons name="analytics-outline" size={20} color={TEXT_MUTED} />,
        activateOnPressIn: true,
        deferCloseCommitForVisualHandoff: true,
        onPress: handleOpenChartAnalytics,
      },
    ],

    // Inputs of the More menu rows; they are rebuilt when one of these changes.
    [
      TEXT_MUTED,
      chartDisplay.movableSymbolHeader,
      chartDisplay.showGrid,
      chartTypeIconName,
      chartViewportShowDrawingToolbar,
      handleOpenChartAnalytics,
      handleOpenChartTypePicker,
      handleResetChartViewport,
      handleToggleChartDisplayAction,
      handleToggleChartExpanded,
      hideChartActionSheet,
      isChartExpanded,
      setChartViewportShowDrawingToolbar,
      setChartViewportShowVolumePane,
      setTradeSoundsEnabled,
      tradeSoundsEnabled,
      hasChartVolumeEnabled,
      isBarReplayAllowed,
      replayBridge.isReplayActive,
      replayBridge.openReplayFromToolbar,
      BLUE,
      t,
    ],
  );

  // Rows of the "Chart settings" menu opened from the radial (round) tap menu:
  // scroll to the newest candle, reset the vertical scale, auto-scale, lock vertical movement, put
  // the One Click panel at the bottom, plus display switches. A "muted" row shows that the switch
  // is currently on.
  const chartScaleActions = useMemo(
    () => [
      // Instant cut at the tapped candle timestamp ("Replay from here", hidden when not logged in).
      ...(isBarReplayAllowed
        ? [{
          label: t('Replay from here'),
          icon: <Ionicons name="cut-outline" size={20} color={BLUE} />,
          onPress: () => {
            hideChartActionSheet();
            replayBridge.openReplayFromHere(chartTapMenuAnchorRef.current?.time ?? null);
          },
        }]
        : []),

      // Jump to the newest candle.
      {
        label: t('Scroll to last bar'),
        icon: <Ionicons name="arrow-forward-outline" size={20} color={TEXT_MUTED} />,
        onPress: handleScrollToLastBar,
      },

      // Reset the vertical (price) zoom.
      {
        label: t('Reset vertical scale'),
        icon: <Ionicons name="refresh-outline" size={20} color={TEXT_MUTED} />,
        onPress: handleResetVerticalScale,
      },

      // Auto-scale on/off: the price axis follows the visible candles.
      {
        label: t('Auto-scale'),
        icon: (
          <Ionicons
            name={isChartAutoScaleEnabled ? 'contract-outline' : 'resize-outline'}
            size={20}
            color={TEXT_MUTED}
          />
        ),
        muted: isChartAutoScaleEnabled,
        onPress: handleToggleChartAutoScale,
      },

      // Lock or unlock moving the chart up and down with the finger.
      {
        label: t('Vertical movement'),
        icon: (
          <Ionicons
            name={isVerticalScrollingLocked ? 'lock-closed-outline' : 'lock-open-outline'}
            size={20}
            color={TEXT_MUTED}
          />
        ),
        muted: !isVerticalScrollingLocked,
        onPress: handleToggleVerticalScrollingLock,
      },

      // Move the One Click Sell/Buy panel to the bottom of the chart, or back to the top.
      {
        label: t('One Click panel at the bottom'),
        icon: <Ionicons name="trail-sign-outline" size={20} color={TEXT_MUTED} />,
        muted: chartOneClickPanelAtBottom,
        onPress: handleToggleOneClickPanelAtBottom,
      },

      // One row per display switch in the shared list (for example price lines or labels).
      ...CHART_SCALE_DISPLAY_ITEMS.map((item) => {
        const enabled = getChartDisplayActionEnabled(item.key);

        return {
          label: t(item.label),
          icon: <Ionicons name={item.icon} size={20} color={TEXT_MUTED} />,
          muted: enabled,
          onPress: () => handleToggleChartDisplayAction(item.key),
        };
      }),
    ],

    // Inputs of the menu rows; they are rebuilt when one of these changes.
    [
      TEXT_MUTED,
      chartOneClickPanelAtBottom,
      getChartDisplayActionEnabled,
      handleResetVerticalScale,
      handleScrollToLastBar,
      handleToggleChartAutoScale,
      handleToggleChartDisplayAction,
      handleToggleOneClickPanelAtBottom,
      handleToggleVerticalScrollingLock,
      isChartAutoScaleEnabled,
      isVerticalScrollingLocked,
      hideChartActionSheet,
      isBarReplayAllowed,
      replayBridge.openReplayFromHere,
      BLUE,
      t,
    ],
  );

  // Opens the "Chart settings" menu with the rows above.
  const handleOpenChartScaleMenu = useCallback(() => {
    runImmediateAction('chart.radial.scaleMenu.open', () => {
      closeChartTapMenu();
      showChartActionSheet({
        title: t('Chart settings'),
        titleAlign: 'center',
        presentation: 'mt5Plain',
        showActionIcons: true,
        detent: 'auto',
        instantOpen: true,
        actions: chartScaleActions,
      });

      scheduleChartActionSheetContextReset();
    });
  }, [
    chartScaleActions,
    closeChartTapMenu,
    scheduleChartActionSheetContextReset,
    showChartActionSheet,
    t,
  ]);

  // The radial menu gets one handler that never changes; it calls the latest real handler through
  // this ref. So the radial menu does not redraw on every chart update.
  // Scale actions rebuild the real handler as chart state changes. Keep the
  // prop passed to React.memo stable while this ref calls the latest handler.
  const latestHandleOpenChartScaleMenuRef = useRef(handleOpenChartScaleMenu);
  latestHandleOpenChartScaleMenuRef.current = handleOpenChartScaleMenu;
  const handleRadialOpenChartScaleMenu = useCallback(() => {
    latestHandleOpenChartScaleMenuRef.current();
  }, []);

  // Opens the More (3-dot) menu with the rows of the chart More list.
  const handleOpenMoreMenu = useCallback(() => {
    runImmediateAction('chart.moreMenu.open', () => {
      showChartActionSheet({
        presentation: 'mt5Plain',
        showActionIcons: true,
        detent: 'adaptive',
        instantOpen: true,
        entryMotion: 'mt5Slide',
        runActionAfterClose: false,
        actions: chartMoreActions,
      });

      scheduleChartActionSheetContextReset();
    });
  }, [chartMoreActions, scheduleChartActionSheetContextReset, showChartActionSheet]);

  // Crosshair button: turns the crosshair (a cross that shows price and time under the finger) on
  // or off. When turned on, it belongs to the pane that asked for it.
  const handleToggleChartCrosshair = useCallback((
    confirmation: ChartWindowToolbarTargetConfirmation,
  ) => {
    clearPendingChartDrawingTool();
    const nextTool = activeTool === CHART_CROSSHAIR_TOOL
      ? CHART_NO_DRAWING_TOOL
      : CHART_CROSSHAIR_TOOL;

    handleSetTool(nextTool);
    chartDrawingToolOwnerPaneIdRef.current = nextTool === CHART_NO_DRAWING_TOOL
      ? null
      : resolveChartWindowCommandOwnerPaneId(confirmation);
  }, [activeTool, clearPendingChartDrawingTool, handleSetTool]);

  // Connects each top toolbar button to its handler. In split mode the router first makes sure the
  // action runs for the right pane (the toolbar target).
  const routeChartWindowToolbarAction = useChartWindowToolbarRouter(
    chartWindows.runOnToolbarTarget,
    {
      crosshair: handleToggleChartCrosshair,
      timeframe: handleOpenTimeframePicker,
      replay: () => {
        if (!isBarReplayAllowed) return;
        replayBridge.openReplayFromToolbar();
      },
      sltp: handleActivateDirectChartProtection,

      // One Click trading button (trade with one tap, no confirmation screen).
      oneClick: () => {
        runImmediateAction('chart.oneClick.toggle', () => {
          const currentState = useUserPreferences.getState();

          // Show the One-Click risk disclaimer only once per account (until accepted).
          if (!currentState.oneClickDisclaimerAccepted) {
            requestOneClickRiskDisclaimer();
            setShowOneClickDisclaimer(true);
            return;
          }

          // Once accepted for this account, toggle One-Click directly without re-showing the popup.
          setOneClickAccepted(!currentState.oneClickAccepted);
        });
      },
      drawings: handleOpenDrawingTools,
      settings: handleOpenSettingsScreen,
      more: handleOpenMoreMenu,
    },
  );

  // Radial menu "Objects": close the radial menu, then open the Objects page.
  // Stable callbacks prevent live chart renders from invalidating the
  // pre-mounted radial menu's props in the middle of its entrance. Every
  // handler also closes that full-screen retained layer before opening a sheet
  // or route, so the invisible layer cannot intercept the next UI's first tap.
  const handleRadialOpenObjects = useCallback(() => {
    closeChartTapMenu();
    handleOpenObjectsScreen();
  }, [closeChartTapMenu, handleOpenObjectsScreen]);

  // Radial menu "Drawing tools": close it, then open the tools for the right pane.
  const handleRadialOpenDrawingTools = useCallback(() => {
    closeChartTapMenu();
    routeChartWindowToolbarAction('drawings');
  }, [closeChartTapMenu, routeChartWindowToolbarAction]);

  // Radial menu "Indicators": close it and go to the Indicators page.
  const handleRadialOpenIndicators = useCallback(() => {
    closeChartTapMenu();
    runImmediateAction('chart.indicators.open', () => {
      // Show the pre-built display-only Indicators page in this touch; the real route opens
      // underneath it one frame later and removes it once laid out. The route push used to be the
      // first visible change, about 350 ms after the tap.
      // The Indicators page shows no symbol, so the launch keeps the one it already has.
      const launchRevision = showChartActionLaunch('indicators', '');
      scheduleChartActionLaunchNavigation(launchRevision, () => {
        try {
          router.push('/chart/indicators');
        } catch {
          // Route may already be mid-transition; radial is closed.
          hideChartActionLaunch(launchRevision);
        }
      });
    });
  }, [closeChartTapMenu, router]);

  // Radial menu "Symbol": close it and open the symbol picker.
  const handleRadialOpenSymbolPicker = useCallback(() => {
    closeChartTapMenu();
    handleOpenSymbolPicker();
  }, [closeChartTapMenu, handleOpenSymbolPicker]);

  // When the market for this symbol is closed, build a dotted vertical line that marks where
  // trading stopped.
  const marketCloseSeparatorPayload = useMemo(() => {
    // Market open: no such line.
    if (!isChartMarketClosed) {
      return [];
    }

    // Find the candle at the session close time sent by the server.
    const sessionClose = chartMarketSessionPolicy.sessionClose;
    const separator = getMarketCloseSeparator(
      sanitizedCandles,
      chartTimeframe,
      sessionClose,
    );

    // Found: use it.
    if (separator) {
      return [separator];
    }

    // The server gave no close time: mark the last candle as the stop point.
    // Some broker adapters confirm a close without returning session_close.
    // Once the frozen REST suffix is removed, mark the remaining final candle
    // as the visible stop point instead of inventing a wall-clock boundary.
    if (
      sanitizedCandles.length > 0 &&
      (typeof sessionClose !== 'number' || !Number.isFinite(sessionClose))
    ) {
      const index = sanitizedCandles.length - 1;
      return [{ time: sanitizedCandles[index].time, index, type: 'market_close' as const }];
    }

    return [];
  }, [chartMarketSessionPolicy.sessionClose, chartTimeframe, isChartMarketClosed, sanitizedCandles]);

  // Look of the period separator lines (thin grey dotted vertical lines between days, weeks...).
  // They are on when the user wants them or when the market-close line exists.
  // Calendar/session separators belong to a time axis. They would be
  // misleading on Renko's price-driven brick sequence, so omit them there.
  const periodSeparatorOptions = useMemo(() => ({
    enabled:
      chartType !== 'renko'
      && (chartDisplay.periodSeparators || marketCloseSeparatorPayload.length > 0),
    color: isDark ? 'rgba(148, 163, 184, 0.42)' : 'rgba(100, 116, 139, 0.45)',
    width: 1,
    dashPattern: '1 5',
  }), [chartDisplay.periodSeparators, chartType, isDark, marketCloseSeparatorPayload.length]);

  // The list of separator lines to draw (time and position of each).
  const periodSeparatorPayload = useMemo(
    () => {
      // Renko bricks are not tied to time, so no separators.
      if (chartType === 'renko') {
        return [];
      }

      // Normal day/week/month separators for this timeframe.
      const baseSeparators = getPeriodSeparators(sanitizedCandles, chartTimeframe, {
        periodSeparators: chartDisplay.periodSeparators,
      });

      // No market-close line: the normal list is enough.
      if (marketCloseSeparatorPayload.length === 0) {
        return baseSeparators;
      }

      // Add the market-close line without duplicates, then sort by candle position.
      const seen = new Set(baseSeparators.map((separator) => `${separator.time}:${separator.type}`));
      const merged = [...baseSeparators];
      for (const separator of marketCloseSeparatorPayload) {
        const key = `${separator.time}:${separator.type}`;
        if (!seen.has(key)) {
          merged.push(separator);
          seen.add(key);
        }
      }

      return merged.sort((left, right) => left.index - right.index || left.time - right.time);
    },
    [chartDisplay.periodSeparators, chartTimeframe, chartType, marketCloseSeparatorPayload, sanitizedCandles],
  );

  // Text form of options plus lines, so the WebView is only updated when they change.
  const periodSeparatorPayloadSignature = useMemo(
    () => JSON.stringify({ options: periodSeparatorOptions, separators: periodSeparatorPayload }),
    [periodSeparatorOptions, periodSeparatorPayload],
  );

  // Main options for the chart library (Lightweight Charts) inside the WebView:
  // colours, grid, axis behaviour, touch handling, price scale, our custom crosshair, the area
  // chart view and the separators. Rebuilt only when an input changes.
  const chartOptions = useMemo(() => ({
    // Background, text colour and font size; the library's logo is hidden.
    layout: {
      background: { color: resolvedChartColors.background },
      textColor: resolvedChartColors.foreground,
      attributionLogo: false,
      fontSize: FONT_SIZE.xs,
    },

    // The library's own grid is invisible; our own grid layer (custom colours below) draws it.
    grid: {
      vertLines: {
        color: 'transparent',
        style: CHART_GRID_LINE_STYLE,
      },
      horzLines: {
        color: 'transparent',
        style: CHART_GRID_LINE_STYLE,
      },
    },

    // The library's crosshair is hidden too; our custom crosshair is used instead.
    crosshair: {
      mode: 2,
      vertLine: { visible: false, labelVisible: false, color: 'transparent', width: 0 },
      horzLine: { visible: false, labelVisible: false, color: 'transparent', width: 0 },
    },

    // Time axis (bottom): show times but not seconds, default zoom and spacing, keep the view on
    // the newest candle when a new one starts.
    timeScale: {
      borderVisible: false,
      borderColor: 'transparent',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: CHART_DEFAULT_TIME_SCALE_RIGHT_OFFSET,
      barSpacing: CHART_DEFAULT_TIME_SCALE_BAR_SPACING,
      minBarSpacing: chartType === 'area'
        ? CHART_AREA_TIME_SCALE_MIN_BAR_SPACING
        : CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
      maxBarSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
      shiftVisibleRangeOnNewBar: true,
      fixLeftEdge: CHART_TIME_SCALE_FIX_LEFT_EDGE,
      fixRightEdge: CHART_TIME_SCALE_FIX_RIGHT_EDGE,
    },

    // Scrolling: sideways drag moves the chart; up/down drag is left to our own code.
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },

    // Zooming: pinch and mouse wheel; dragging the time axis zooms time.
    handleScale: {
      mouseWheel: true,
      pinch: true,

      // The WebView owns right-price-axis scaling so touch and mouse use the
      // same MT5-style anchored curve without competing library transforms.
      axisPressedMouseMove: { time: true, price: false },
    },

    // Exit Lightweight Charts' hidden built-in tracking mode on touch end (0 = OnTouchEnd)
    // so a >240ms vertical pan can never trap subsequent horizontal swipes.
    trackingMode: {
      exitMode: 0,
    },

    // Price axis (right side).
    rightPriceScale: {
      visible: true,
      borderVisible: false,
      borderColor: 'transparent',

      // Honor Chart Preferences → Auto-scale on first paint (iOS + Android).
      autoScale: isChartAutoScaleEnabled,
      entireTextOnly: false,
      minimumWidth: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,

      // Space at the bottom of the price area. When chart volume is shown (candlestick, hollow,
      // bar, or line — hidden on Area/Renko), keep top=5% and bottom=28% so price candles sit
      // comfortably above the bottom 13% volume strip.
      scaleMargins: {
        top: showChartVolumePane ? 0.05 : 0,
        bottom: showChartVolumePane ? 0.28 : 0,
      },
    },

    // Built-in chart volume configuration (Tick Volumes & Real Volumes).
    volumeConfig: {
      showTickVolumes,
      showRealVolumes,
    },

    // Colours for candles, bars and line, grid (transparent when the grid is hidden) and the axis
    // divider line.
    customColors: {
      candlesUptrend: resolvedChartColors.candlesUptrend,
      candlesDowntrend: resolvedChartColors.candlesDowntrend,
      hollowBody: resolvedChartColors.hollowBody,
      barsUptrend: resolvedChartColors.barsUptrend,
      barsDowntrend: resolvedChartColors.barsDowntrend,
      lineBody: resolvedChartColors.lineBody,
      grid: chartDisplay.showGrid ? chartGridColor : 'transparent',
      axisDivider: chartAxisBorderColor,
    },

    // Settings of our own crosshair: symbol, timeframe, point size for distance measuring, colours
    // of the line, label and tooltip, up/down colours, and "magnet" snapping to the nearest
    // open/high/low/close price when magnet mode is on.
    customCrosshair: {
      symbol: chartSymbol,
      timeframe: chartTimeframe,
      pointSize: chartCrosshairPointSize,
      areaSeriesInspector: chartType === 'area',
      showTickVolumes,
      showRealVolumes,
      lineColor: isDark ? 'rgba(148, 163, 184, 0.64)' : 'rgba(71, 85, 105, 0.58)',
      labelBackground: isDark ? 'rgba(15, 23, 42, 0.96)' : 'rgba(15, 23, 42, 0.94)',
      labelText: '#FFFFFF',
      tooltipBackground: isDark ? 'rgba(15, 23, 42, 0.94)' : 'rgba(255, 255, 255, 0.97)',
      tooltipBorder: isDark ? 'rgba(148, 163, 184, 0.30)' : 'rgba(15, 23, 42, 0.14)',
      tooltipText: isDark ? '#E5E7EB' : '#0F172A',
      tooltipMuted: isDark ? '#94A3B8' : '#64748B',
      upColor: resolvedChartColors.candlesUptrend,
      downColor: resolvedChartColors.candlesDowntrend,
      snap: {
        enabled: drawingMagnetMode,
        type: drawingMagnetMode ? 'ohlc-nearest' : 'none',
        thresholdPx: CHART_DRAWING_MAGNET_THRESHOLD_PX,
      },
    },

    // How many bars the area chart should show.
    areaViewport: {
      visibleBars: areaVisibleBarTarget,
    },
    periodSeparators: periodSeparatorOptions,
  }), [
    chartAxisBorderColor,
    areaVisibleBarTarget,
    chartDisplay.showGrid,
    chartGridColor,
    chartCrosshairPointSize,
    chartSymbol,
    chartTimeframe,
    chartType,
    drawingMagnetMode,
    isChartAutoScaleEnabled,
    isDark,
    periodSeparatorOptions,
    resolvedChartColors,
    showChartVolumePane,
    showRealVolumes,
    showTickVolumes,
  ]);

  // The crosshair part alone; it is pushed to the WebView separately (see below).
  const chartCustomCrosshairConfig = chartOptions.customCrosshair;

  // Repaints the chart in the dark or light theme at once, in the same tap that changed the theme,
  // without rebuilding the whole chart (scroll and zoom stay as they are).
  const applyImmediateChartVisualTheme = useCallback((mode: ThemeMode) => {
    // Colours for the new theme: background, text, grid, axis line and separator lines.
    const nextIsDark = mode === 'dark';
    const nextColors = resolveChartColorsForTheme(chartColors, chartColorScheme, nextIsDark);
    const nextBackgroundColor = nextColors.background;
    const payload = {
      layout: {
        background: { color: nextBackgroundColor },
        textColor: nextColors.foreground,
      },
      customColors: {
        candlesUptrend: nextColors.candlesUptrend,
        candlesDowntrend: nextColors.candlesDowntrend,
        hollowBody: nextColors.hollowBody,
        barsUptrend: nextColors.barsUptrend,
        barsDowntrend: nextColors.barsDowntrend,
        lineBody: nextColors.lineBody,
        grid: chartDisplay.showGrid
          ? (nextIsDark ? nextColors.grid : MT5_LIGHT_GRID_COLOR)
          : 'transparent',
        axisDivider: nextIsDark ? MT5_DARK_AXIS_BORDER_COLOR : MT5_LIGHT_AXIS_BORDER_COLOR,
      },
      periodSeparators: {
        enabled: chartDisplay.periodSeparators || marketCloseSeparatorPayload.length > 0,
        color: nextIsDark ? 'rgba(148, 163, 184, 0.42)' : 'rgba(100, 116, 139, 0.45)',
        width: 1,
        dashPattern: '1 5',
      },
    };

    // First change the background of the WebView box itself, so there is no flash of the old
    // colour around the chart.
    // The WebView itself is a native surface, so repaint its host and DOM in
    // the press turn instead of waiting for React plus the full chart rebuild.
    const immediateWebViewHost = webViewRef.current as unknown as {
      setNativeProps?: (props: { style: { backgroundColor: string } }) => void;
    } | null;

    immediateWebViewHost?.setNativeProps?.({ style: { backgroundColor: nextBackgroundColor } });

    // The chart page is not loaded yet; it will get the right colours when it starts.
    if (!webViewReady) {
      return;
    }

    // Ask the chart page to apply the new colours in place.
    injectChartScript(`
      if (typeof window.applyChartVisualTheme === 'function') {
        window.applyChartVisualTheme(${JSON.stringify(payload)});
      }
    `, { bypassForegroundGuard: true });
  }, [
    chartColorScheme,
    chartColors,
    chartDisplay.periodSeparators,
    chartDisplay.showGrid,
    injectChartScript,
    marketCloseSeparatorPayload.length,
    webViewReady,
  ]);

  // Latest theme, readable inside effects without re-running them.
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  // Register the repaint function with the theme store, so a theme switch can call it directly.
  // Also apply the current theme once now (covers start-up and a WebView that became ready after
  // the theme was chosen). The returned function unregisters it.
  useLayoutEffect(() => {
    const unregister = registerImmediateThemeVisualApplier(applyImmediateChartVisualTheme);

    // This also covers hydration and a WebView becoming ready after the theme
    // was selected; direct user toggles take the registry path above first.
    applyImmediateChartVisualTheme(isDarkRef.current ? 'dark' : 'light');
    return unregister;
  }, [applyImmediateChartVisualTheme]);

  // Bumping this number forces the overlays (trade lines, markers) to be sent again.
  const [overlaySyncRevision, setOverlaySyncRevision] = useState(0);

  // Counts how many times the chart page reported "ready".
  // Monotonic counter — incremented every time the WebView confirms
  // CHART_READY.  Used as a dependency in the overlay effect so it
  // always re-fires after a chart (re-)initialization, even when the
  // overlay payload itself hasn't changed.
  const [chartReadyEpoch, setChartReadyEpoch] = useState(0);
  const chartReadyEpochRef = useRef(chartReadyEpoch);
  chartReadyEpochRef.current = chartReadyEpoch;
  const chartErrorRecoveryRetryRef = useRef({ contextKey: '', count: 0 });
  const lastInjectedOverlayLabelKeyRef = useRef('');
  const overlayGeometrySignatureRef = useRef('');
  const overlayLabelSignatureRef = useRef('');
  const chartOpenPositionLabelPatchContextKeyRef = useRef(chartOpenPositionLabelPatchContextKey);
  chartOpenPositionLabelPatchContextKeyRef.current = chartOpenPositionLabelPatchContextKey;

  // Sends the crosshair settings to the drawing manager inside the WebView whenever they change or
  // the chart (re)starts.
  useEffect(() => {
    // Chart not ready yet: nothing to send.
    if (!webViewReady || !chartCanvasReady || !webViewRef.current) {
      return;
    }

    // Symbol/timeframe switches intentionally retain the WebView and do not
    // participate in currentSig. Push the complete inspector contract through
    // its own bridge so Area date formatting and pane/type ownership can never
    // retain the previous context while the chart data has already switched.
    injectChartScript(`
      if (
        window._drawingManager
        && typeof window._drawingManager.setCrosshairConfig === 'function'
      ) {
        window._drawingManager.setCrosshairConfig(${JSON.stringify(chartCustomCrosshairConfig)});
      }
    `);
  }, [
    chartCanvasReady,
    chartCustomCrosshairConfig,
    chartReadyEpoch,
    injectChartScript,
    webViewReady,
  ]);

  // Latest overlay data (price lines, markers, closed trade segments) to push on "ready".
  // Keep the latest overlay payload in a ref so the onMessage handler
  // can push it immediately on CHART_READY without waiting for the
  // React effect cycle — this eliminates the "flash of missing lines"
  // race condition.
  const overlayPayloadRef = useRef<any>({
    priceLines: [],
    markers: [],
    tradeHistorySegments: [],
  });

  // Latest small label updates for open positions (live P/L text), with the context they belong
  // to.
  const latestChartOpenPositionLabelPatchesRef = useRef<{
    contextKey: string;
    patches: ChartOpenPositionLabelPatch[];
  }>({ contextKey: '', patches: [] });

  // Drawing sync bookkeeping between the app and the WebView:
  // - the latest saved drawings and their text signature;
  // - the signature the WebView last reported, and the last one we sent (with its epoch);
  // - whether an empty drawing list from the WebView may be accepted (for "delete all");
  // - whether the WebView has ever sent a non-empty list for this symbol.
  const drawingSignatureRef = useRef(chartDrawingSignature);
  const drawingRecordsRef = useRef(chartDrawingRecords);
  const lastWebViewDrawingSignatureRef = useRef('');
  const lastInjectedDrawingSyncRef = useRef({ signature: '', epoch: -1 });
  const allowNextEmptyDrawingSyncRef = useRef(false);
  const hasAcceptedNonEmptyWebViewDrawingsRef = useRef(chartDrawingRecords.length > 0);

  // Keep the refs up to date on every draw.
  drawingSignatureRef.current = chartDrawingSignature;
  drawingRecordsRef.current = chartDrawingRecords;

  // When the symbol's drawing bucket or the number of drawings changes, reset the "empty list"
  // rules for the new state.
  useEffect(() => {
    allowNextEmptyDrawingSyncRef.current = false;
    hasAcceptedNonEmptyWebViewDrawingsRef.current = chartDrawingRecords.length > 0;
  }, [chartDrawingBucketKey, chartDrawingRecords.length]);

  // Signature of the chart "shell": chart style plus series colours. When it changes the chart
  // page must be rebuilt; other changes are applied in place.
  // Timeframe changes, volume pane toggles, grid visibility, and light/dark theme switches reuse this shell; series/color-scheme changes rebuild it.
  // Grid visibility is deliberately not part of this signature: the WebView
  // shows/hides its grid layer in place through applyChartVisualTheme (see
  // applyImmediateChartVisualTheme above), so Hide Grid / Show Grid never
  // rebuilds the chart or resets the trader's scroll and zoom.
  const currentSig = useMemo(
    () => `${chartType}-${chartSeriesColorsSignature}`,
    [chartType, chartSeriesColorsSignature],
  );

  // A new symbol or a new shell gets a fresh chance to recover from a broken chart.
  useEffect(() => {
    setChartSurfaceRecoveryExhausted(false);
  }, [chartDataContextSig, currentSig]);

  // Keep the latest shell signature in a ref.
  chartVisualShellSigRef.current = currentSig;

  // Loading screen timers: after 0.5 s the spinner may show, after 10 s we give up waiting and may
  // show "No market data".
  // Loading overlay: quote/live-only data stays concealed until committed
  // history is confirmed painted. The 10 s fallback may expose the native
  // no-data state, but it must never uncover an unconfirmed history WebView.
  const [loadingDelayPassed, setLoadingDelayPassed] = useState(false);
  const [loadingFallback, setLoadingFallback] = useState(false);

  // True when real history candles are loaded and can be drawn.
  const candlesAvailable = chartHasHistoryCandles && sanitizedCandles.length > 0;

  // The WebView has already painted exactly this symbol, timeframe and context.
  // Returning to a healthy retained chart stays instant. If Android has
  // discarded/reloaded the WebView process, this becomes false and starts a
  // fresh bounded recovery window for the same symbol/timeframe.
  const hasPaintedCurrentChartContext =
    hasPaintedChartOnce
    && lastPaintedChartDataContextSig === chartDataContextSig
    && lastPaintedChartDataContextEpoch === chartDataContextEpoch;

  // Or the WebView switched to this context early from its cache, in the same WebView and with the
  // same look.
  const preactivatedChartContext = preactivatedChartContextRef.current;
  const hasPreactivatedCurrentChartContext =
    preactivatedChartContext.dataContextSig === chartDataContextSig
    && preactivatedChartContext.generation === chartWebViewGeneration
    && preactivatedChartContext.visualShellSig === chartVisualShellSigRef.current;

  // Either way, the chart on screen is good to show as it is (no loading cover needed).
  const hasUsableRetainedChart =
    (hasPaintedCurrentChartContext || hasPreactivatedCurrentChartContext)
    && webViewReady
    && chartCanvasReady;

  // Android only: during a timeframe change, keep showing the chart that was last confirmed until
  // the new one has painted.
  const retainPreviousChartSurface = shouldRetainNativeChartSurface(
    Platform.OS,
    webViewReady && chartCanvasReady,
    hasUsableRetainedChart,
    lastConfirmedChartSurfaceRef.current,
    {
      symbol: chartSymbol, timeframe: chartTimeframe, cacheNamespace: chartMarketDataCacheNamespace,
      generation: chartWebViewGeneration, visualShellSig: currentSig
    },
  );

  // The timeframe that is really visible right now (the old one while it is kept).
  const visibleChartTimeframe = retainPreviousChartSurface
    ? lastConfirmedChartSurfaceRef.current!.timeframe
    : chartTimeframe;

  // Starts the two loading timers again for each new symbol, timeframe or chart style.
  useEffect(() => {
    setLoadingDelayPassed(false);
    setLoadingFallback(false);

    // Hidden chart, or the chart is already fine: no timers needed.
    // Hidden hot tabs should not age into "No market data" before the user
    // opens Chart. Healthy retained charts also need no fallback timer. If the
    // WebView is later lost, hasUsableRetainedChart flips false and arms a new
    // recovery window instead of inheriting an expired fallback.
    if (!chartRuntimeActive || hasUsableRetainedChart) {
      return undefined;
    }

    // Short delay before the spinner, so quick loads do not flash it.
    const delayTmr = setTimeout(() => setLoadingDelayPassed(true), 500);

    // Long safety limit of 10 seconds.
    // Bumped 3 s → 10 s. The previous 3 s fallback was firing on slow first
    // REST loads (cold network, demo broker handshake) and showing the
    // "No market data available" screen even though the candle stream was
    // still in flight. The timer is now long enough to cover a worst-case
    // first fetch but still short enough to recover from a hard failure
    // (otherwise the spinner would hang forever).
    const fallbackTmr = setTimeout(() => setLoadingFallback(true), 10000);

    return () => {
      clearTimeout(delayTmr);
      clearTimeout(fallbackTmr);
    };
  }, [
    chartRuntimeActive,
    chartSymbol,
    chartTimeframe,
    chartType,
    hasUsableRetainedChart,
  ]);

  // Asks for the overlays to be sent to the chart again.
  const requestOverlaySync = useCallback(() => {
    setOverlaySyncRevision((revision) => revision + 1);
  }, []);

  const lastFocusSourcesRefreshAtRef = useRef(0);

  // Reloads everything shown on top of the chart: positions, pending orders, closed trades, deals,
  // price alerts and the account summary. Only while the chart is active.
  const refreshShowOnChartSources = useCallback(() => {
    if (!chartRuntimeActive) {
      return;
    }

    // Only trigger a forced overlay re-push if overlays have not yet been injected
    // for this chart; otherwise our geometry effect + imperative close bridge already keep it exact.
    if (lastChartOverlayInjectAtRef.current === 0) {
      requestOverlaySync();
    }

    // Yield background REST refetches while a bulk close or protected mutation is in flight,
    // or if we just refreshed within the last 4 seconds (prevents 7-9s API storms on tab switch).
    const nowMs = Date.now();
    if (hasProtectedPositionsMutation() || nowMs - lastFocusSourcesRefreshAtRef.current < 4000) {
      return;
    }
    lastFocusSourcesRefreshAtRef.current = nowMs;

    // Positions need the account number; the other lists are reloaded in the background.
    if (accountLogin) {
      refreshPositions(String(accountLogin));
    }

    void refetchOrders();
    void refetchClosedPositions();
    void refetchChartDeals();
    void refetchAlerts();
    void refetchAccountSummary();
  }, [
    accountLogin,
    refreshPositions,
    refetchOrders,
    refetchClosedPositions,
    refetchChartDeals,
    refetchAlerts,
    refetchAccountSummary,
    requestOverlaySync,
    chartRuntimeActive,
  ]);

  // When the Chart tab gets focus, reload the overlay data and re-check the chart size a few
  // times, once the phone is idle. Leaving the tab cancels this.
  useFocusEffect(
    useCallback(() => {
      if (!chartRuntimeActive) {
        return cancelChartViewportRecovery;
      }

      const cancelFocusWork = scheduleIdleWork(
        () => {
          refreshShowOnChartSources();
          requestChartViewportRecovery(3);
        },
        { delayMs: CHART_FOCUS_WORK_DELAY_MS, timeoutMs: 1500 },
      );

      return () => {
        cancelFocusWork();
        cancelChartViewportRecovery();
      };
    }, [cancelChartViewportRecovery, chartRuntimeActive, refreshShowOnChartSources, requestChartViewportRecovery]),
  );

  // When the app comes back from a real background suspension and the chart is focused, recover cleanly.
  const trimChartWebViewMemoryRef = useRef<(aggressive?: boolean) => void>(() => { });
  const lastTrimAtMsRef = useRef(0);
  const lastTrimAggressiveRef = useRef(false);
  const deferredForegroundOverlayRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const clearDeferredForegroundOverlayRefresh = () => {
      if (deferredForegroundOverlayRefreshTimerRef.current !== null) {
        clearTimeout(deferredForegroundOverlayRefreshTimerRef.current);
        deferredForegroundOverlayRefreshTimerRef.current = null;
      }
    };

    let deferredAndroidCacheClearTimer: ReturnType<typeof setTimeout> | null = null;
    const clearDeferredAndroidCacheClear = () => {
      if (deferredAndroidCacheClearTimer !== null) {
        clearTimeout(deferredAndroidCacheClearTimer);
        deferredAndroidCacheClearTimer = null;
      }
    };

    const trimWebViewMemoryInternal = (
      aggressive = false,
      options?: { skipWebViewInject?: boolean },
    ) => {
      if (aggressive) {
        const keepSig = chartDataContextSigRef.current;
        const lru = paintedChartContextLruRef.current;
        const kept = keepSig ? lru.get(keepSig) : undefined;
        lru.clear();
        if (keepSig && kept) {
          lru.set(keepSig, kept);
        }
      }
      pruneChartWindowDrawingHistories(true);
      if (options?.skipWebViewInject || AppState.currentState === 'background') {
        return;
      }
      const nowMs = Date.now();
      if (
        nowMs - lastTrimAtMsRef.current < 400
        && (!aggressive || lastTrimAggressiveRef.current)
      ) {
        return;
      }
      lastTrimAtMsRef.current = nowMs;
      lastTrimAggressiveRef.current = aggressive;
      const restoreActiveAfterTrim =
        aggressive && isScreenFocusedRef.current && isAppForegroundRef.current;
      try {
        webViewRef.current?.injectJavaScript(`
          ${aggressive ? `
            if (typeof window.setChartRuntimeActive === 'function') {
              window.setChartRuntimeActive(false);
            }
          ` : ''}
          if (typeof window.trimChartMemoryForBackground === 'function') {
            window.trimChartMemoryForBackground(${aggressive ? 'true' : 'false'}, ${shouldConserveDeviceMemory() ? 'true' : 'false'});
          }
          ${restoreActiveAfterTrim ? `
            if (typeof window.setChartRuntimeActive === 'function') {
              window.setChartRuntimeActive(true);
            }
          ` : ''}
          true;
        `);
      } catch (_trimError) { }
      if (aggressive && Platform.OS === 'android') {
        clearDeferredAndroidCacheClear();
        deferredAndroidCacheClearTimer = setTimeout(() => {
          deferredAndroidCacheClearTimer = null;
          if (!isAppForegroundRef.current || AppState.currentState !== 'active') {
            return;
          }
          try {
            (webViewRef.current as { clearCache?: (includeDiskFiles: boolean) => void } | null)?.clearCache?.(true);
          } catch (_clearCacheError) { }
        }, 0);
      }
    };
    const trimIosWebViewMemory = () => {
      if (
        shouldConserveDeviceMemory() &&
        !isScreenFocusedRef.current &&
        !isChartRouteActiveRef.current
      ) {
        evictChartWebViewForMemoryRef.current();
        return;
      }
      trimWebViewMemoryInternal(true, {
        skipWebViewInject: AppState.currentState !== 'active',
      });
    };
    trimChartWebViewMemoryRef.current = (aggressive = false) => trimWebViewMemoryInternal(aggressive);

    let cancelIdleAndroidCanvasRestore: (() => void) | null = null;
    const clearIdleAndroidCanvasRestore = () => {
      if (cancelIdleAndroidCanvasRestore) {
        cancelIdleAndroidCanvasRestore();
        cancelIdleAndroidCanvasRestore = null;
      }
    };

    let wasBackgrounded = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      if (Platform.OS === 'ios' && state === 'inactive') {
        return;
      }
      if (state !== 'active') {
        wasBackgrounded = true;
        clearDeferredForegroundOverlayRefresh();
        clearIdleAndroidCanvasRestore();
        clearDeferredAndroidCacheClear();
        if (state === 'background') {
          // On true background (both iOS and Android), skip synchronous WebView
          // bridge IPC and disk-cache clearing during pause/suspension: the
          // in-document visibilitychange/pagehide listener trims natively with
          // zero UI-thread stall.
          trimWebViewMemoryInternal(true, { skipWebViewInject: true });
        }
        return;
      }
      if (!wasBackgrounded) {
        return;
      }
      wasBackgrounded = false;
      if (isScreenFocused) {
        const lastBootstrapAt = (
          globalThis as { __rtx5LastForegroundBootstrapAt?: number }
        ).__rtx5LastForegroundBootstrapAt ?? 0;
        if (lastBootstrapAt > 0 && Date.now() - lastBootstrapAt < 2500) {
          clearDeferredForegroundOverlayRefresh();
          deferredForegroundOverlayRefreshTimerRef.current = setTimeout(() => {
            deferredForegroundOverlayRefreshTimerRef.current = null;
            if (isScreenFocusedRef.current && isAppForegroundRef.current) {
              refreshShowOnChartSources();
            }
          }, 450);
        } else {
          refreshShowOnChartSources();
        }
        requestChartViewportRecovery(Platform.OS === 'ios' ? 1 : 3);
        paintCanonicalLiveTickRef.current?.(true);
      } else if (Platform.OS === 'android' && !shouldConserveDeviceMemory()) {
        // After backgrounding collapsed the hidden Android chart canvases to save RAM,
        // quietly restore them once the resumed foreground tab finishes painting so the
        // next Chart tab tap reveals full candles on Frame 0 with zero blank delay.
        clearIdleAndroidCanvasRestore();
        cancelIdleAndroidCanvasRestore = scheduleIdleWork(
          () => {
            cancelIdleAndroidCanvasRestore = null;
            if (!isAppForegroundRef.current || !webViewReadyRef.current || shouldConserveDeviceMemory()) {
              return;
            }
            injectChartScript(`
              if (typeof window.restoreHiddenAndroidChartCanvases === 'function') {
                window.restoreHiddenAndroidChartCanvases();
              }
            `);
          },
          { delayMs: 400, timeoutMs: 1200 },
        );
      }
    });

    const memoryWarningSub = AppState.addEventListener('memoryWarning', trimIosWebViewMemory);

    const unsubscribeMemoryPressure = registerMemoryPressureListener((reason) => {
      if (reason === 'manual' || reason === 'memoryWarning' || reason === 'background' || (reason as string) === 'tradeClose') {
        pruneChartTradeOpenings(chartTradeOpeningRetentionRef.current, usePositionsState.getState().positions, reason === 'memoryWarning' || reason === 'manual' ? 20 : 40);
        if (!isScreenFocusedRef.current) {
          const latestPosState = usePositionsState.getState();
          retainedChartPositionsRef.current = latestPosState.positions;
          retainedKnownOpenPositionsRef.current = latestPosState.knownOpenPositions;
          retainedRecentlyClosedPositionsRef.current = EMPTY_CHART_QUERY_ROWS;
          retainedRecentlyClosedDealsRef.current = EMPTY_CHART_QUERY_ROWS;
          retainedTradeHistoryOverlayRef.current = {
            symbol: '',
            timeframe: '',
            result: {
              markers: EMPTY_CHART_OVERLAY_MARKERS,
              tradeHistorySegments: EMPTY_CHART_TRADE_HISTORY_SEGMENTS,
            },
          };
        }
        if (
          reason === 'memoryWarning' &&
          shouldConserveDeviceMemory() &&
          !isScreenFocusedRef.current &&
          !isChartRouteActiveRef.current
        ) {
          evictChartWebViewForMemoryRef.current();
          return;
        }
        trimWebViewMemoryInternal(
          (reason as string) === 'tradeClose'
            ? false
            : reason !== 'background'
              ? true
              : !isScreenFocusedRef.current,
          {
            skipWebViewInject:
              reason === 'background' ||
              AppState.currentState !== 'active',
          },
        );
      }
    });

    return () => {
      clearDeferredForegroundOverlayRefresh();
      clearIdleAndroidCanvasRestore();
      clearDeferredAndroidCacheClear();
      subscription.remove();
      memoryWarningSub?.remove();
      unsubscribeMemoryPressure();
    };
  }, [isScreenFocused, pruneChartWindowDrawingHistories, refreshShowOnChartSources, requestChartViewportRecovery]);

  // Trim non-active WebView snapshots, magnifier backing store, and redo stacks whenever the user
  // leaves the Chart tab so inactive chart memory is reclaimed immediately on both iOS and Android,
  // while keeping the active symbol/timeframe intact for instant tab return. On iOS, also collapse
  // hidden chart canvases after a short 3s blur debounce so fast tab flips stay instant while
  // longer stays on other tabs release GPU/IOSurface backing memory.
  const wasChartFocusedForTrimRef = useRef(isScreenFocused);
  const iosBlurCanvasCollapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (iosBlurCanvasCollapseTimerRef.current !== null) {
      clearTimeout(iosBlurCanvasCollapseTimerRef.current);
      iosBlurCanvasCollapseTimerRef.current = null;
    }
    if (wasChartFocusedForTrimRef.current && !isScreenFocused) {
      if (deferredForegroundOverlayRefreshTimerRef.current !== null) {
        clearTimeout(deferredForegroundOverlayRefreshTimerRef.current);
        deferredForegroundOverlayRefreshTimerRef.current = null;
      }
      trimChartWebViewMemoryRef.current(false);
    }
    if (Platform.OS === 'ios' && !isScreenFocused && chartSurfaceReady && !isWebViewCurrentlyEvicted) {
      iosBlurCanvasCollapseTimerRef.current = setTimeout(() => {
        iosBlurCanvasCollapseTimerRef.current = null;
        if (isScreenFocusedRef.current || !isAppForegroundRef.current || !webViewReadyRef.current) {
          return;
        }
        injectChartScript(`
          if (typeof window.setChartRuntimeActive === 'function') {
            window.setChartRuntimeActive(false);
          }
          if (typeof window.collapseHiddenAndroidChartCanvases === 'function') {
            window.collapseHiddenAndroidChartCanvases();
          }
        `);
      }, 3_000);
    }
    wasChartFocusedForTrimRef.current = isScreenFocused;
    return () => {
      if (iosBlurCanvasCollapseTimerRef.current !== null) {
        clearTimeout(iosBlurCanvasCollapseTimerRef.current);
        iosBlurCanvasCollapseTimerRef.current = null;
      }
    };
  }, [chartSurfaceReady, isScreenFocused, isWebViewCurrentlyEvicted]);

  // While the app is in the background its live prices are paused, so the candles of that time
  // are missing when the user comes back and the chart shows a hole. After a real absence, reload
  // the latest candles once, as soon as the first live price arrives again (that price proves the
  // connection is back). The guest market is skipped: it loads its candles in its own way.
  useEffect(() => {
    if (isPublicDemoMarket) return undefined;
    const resumeHistoryRefresh = createChartResumeHistoryRefresh({
      waitForFirstLiveTick: (onTick) => {
        // Avoid subscribing and running hidden candle history refreshes when
        // resuming onto Quotes/Trade/History while the Chart tab is unfocused.
        if (!isScreenFocusedRef.current) {
          return () => {};
        }
        return quotesWsService.subscribeToSymbol(chartSymbol, onTick);
      },
      refreshHistory: () => {
        if (!isScreenFocusedRef.current) return Promise.resolve();
        return liveCandlesEngine.refreshHistoryForContext(chartSymbol, chartTimeframe);
      },
    });

    // Tell it the state right now, then every later change.
    resumeHistoryRefresh.handleAppState(AppState.currentState);
    const subscription = AppState.addEventListener('change', resumeHistoryRefresh.handleAppState);

    return () => {
      subscription.remove();
      resumeHistoryRefresh.dispose();
    };
  }, [chartSymbol, chartTimeframe, isPublicDemoMarket]);

  // Error state: loading failed and there are no candles, or the chart page stopped answering
  // after all recovery tries.
  const hasChartDataError = Boolean(
    (chartDataError && !candlesAvailable) || chartSurfaceRecoveryExhausted,
  );

  // Error text to show.
  const chartDisplayError = chartSurfaceRecoveryExhausted
    ? t('Chart renderer did not respond. Switch symbols to retry.')
    : chartDataError;

  // No candles and no error: show loading right away.
  const shouldShowImmediateHistoryLoading = !candlesAvailable && !hasChartDataError;

  // "Loading" means: no error, the chart or candles are not ready yet, the spinner may show, and
  // the 10 s limit has not passed.
  const isLoading =
    !hasChartDataError &&
    (!chartCanvasReady || !candlesAvailable || chartDataLoading) &&
    (shouldShowImmediateHistoryLoading || loadingDelayPassed) &&
    !loadingFallback;

  // The loading cover over the chart. Never on Android (it keeps the old chart instead), never
  // when a good chart is already shown, and never on error.
  // Android has no loading cover: retain confirmed timeframe candles until the
  // replacement paints. iOS keeps its initial-load indicator. Neither platform
  // exposes an unconfirmed quote-only bootstrap as completed chart history.
  const shouldShowChartLoadingOverlay =
    Platform.OS !== 'android' &&
    !hasUsableRetainedChart &&
    (!loadingFallback || candlesAvailable) &&
    !hasChartDataError &&
    (!chartSurfaceReady || isLoading || candlesAvailable);

  // "No market data": no candles, not loading, no error, and the 10 s limit has passed.
  const isError = hasChartDataError;
  const isNoMarketData = !candlesAvailable && !isLoading && !isError && loadingFallback;

  // Keep a visible right-side price scale column even when a symbol/timeframe has no candle data.
  const noMarketDataPriceScaleLabels = useMemo(() => {
    if (!isNoMarketData) {
      return [] as string[];
    }
    const refPrice =
      (typeof overlayLiveBid === 'number' && Number.isFinite(overlayLiveBid) && overlayLiveBid > 0
        ? overlayLiveBid
        : null) ??
      (typeof overlayLiveAsk === 'number' && Number.isFinite(overlayLiveAsk) && overlayLiveAsk > 0
        ? overlayLiveAsk
        : null) ??
      (chartTradeFooterFallbackBid > 0 ? chartTradeFooterFallbackBid : null) ??
      (chartTradeFooterFallbackAsk > 0 ? chartTradeFooterFallbackAsk : null);
    const count = 13;
    if (refPrice === null) {
      return Array.from({ length: count }, () => '--');
    }
    const pad = Math.max(
      Math.abs(refPrice) * 0.002,
      Math.pow(10, -Math.max(2, Math.min(8, displayDecimals))) * 10,
      0.01,
    );
    const top = refPrice + pad;
    const bottom = Math.max(0, refPrice - pad);
    const step = (top - bottom) / Math.max(1, count - 1);
    const labelDecimals = step > 0 && step < 0.01
      ? Math.max(2, Math.min(8, Math.ceil(-Math.log10(step) - 1e-9)))
      : 2;
    return Array.from({ length: count }, (_, index) => (top - step * index).toFixed(labelDecimals));
  }, [
    chartTradeFooterFallbackAsk,
    chartTradeFooterFallbackBid,
    displayDecimals,
    isNoMarketData,
    overlayLiveAsk,
    overlayLiveBid,
  ]);

  // Which symbol/timeframe was already reported to the Journal.
  // Field diagnostics: a chart that still has no drawable history after the
  // 10 s fallback records what it saw in the Journal (Settings > Journal,
  // Network), once per symbol/timeframe visit, so a screenshot identifies the
  // failing stage without device logs.
  const chartNoHistoryJournalKeyRef = useRef('');

  // After 10 s without candles, write one line to the in-app Journal with what the chart saw
  // (mode, loading, error, counts, WebView state), so support can find the cause.
  useEffect(() => {
    // Only when the chart is active, the 10 s limit passed and there is still nothing to show.
    if (!chartRuntimeActive || !loadingFallback || candlesAvailable || hasUsableRetainedChart) {
      return;
    }

    const journalKey = `${chartSymbol}:${chartTimeframe}`;

    // Report each symbol/timeframe only once per visit.
    if (chartNoHistoryJournalKeyRef.current === journalKey) {
      return;
    }

    chartNoHistoryJournalKeyRef.current = journalKey;

    // Write the Journal line; a failure here must never break the chart.
    try {
      recordAppActionJournalEvent({
        source: 'Network',
        level: 'error',
        message:
          `Chart ${chartSymbol} ${chartTimeframe} has no history after 10 s: `
          + `mode=${isPublicDemoMarket ? 'public' : 'broker'}, `
          + `loading=${chartDataLoading ? 'yes' : 'no'}, `
          + `error=${chartDisplayError || 'none'}, `
          + `candles=${candles.length}, history=${chartHasHistoryCandles ? 'yes' : 'no'}, `
          + `drawable=${sanitizedCandles.length}, `
          + `webView=${webViewReady ? 'ready' : 'not ready'}, canvas=${chartCanvasReady ? 'ready' : 'not ready'}`,
      });
    } catch {
      // Diagnostics must never affect the chart.
    }
  }, [
    candles.length,
    candlesAvailable,
    chartCanvasReady,
    chartDataLoading,
    chartDisplayError,
    chartHasHistoryCandles,
    chartRuntimeActive,
    chartSymbol,
    chartTimeframe,
    hasUsableRetainedChart,
    isPublicDemoMarket,
    loadingFallback,
    sanitizedCandles.length,
    webViewReady,
  ]);

  // Once candles arrive, allow a new report for a later failed visit.
  useEffect(() => {
    if (candlesAvailable) {
      // A later visit to the same symbol/timeframe may report again.
      chartNoHistoryJournalKeyRef.current = '';
    }
  }, [candlesAvailable]);

  const lastBridgedDrawingControlSigRef = useRef('');

  // Sends all drawing and scroll settings to the chart page whenever one of them changes:
  // lock all, hide all, stay in drawing mode, magnet, vertical scroll lock, auto-scale, object
  // descriptions and the current drawing tool.
  useEffect(() => {
    // Chart not ready: the settings are sent later.
    if (!webViewReady || !chartCanvasReady) return;

    // The tool belongs to another chart pane: do not use it here.
    const drawingOwnerMismatch = shouldReleaseChartWindowOwnedAction(
      chartDrawingToolOwnerPaneIdRef.current,
      chartWindows.activePane.id,
    );

    // With everything locked or another pane owning the tool, send "no tool".
    const bridgedTool = chartLockAll || drawingOwnerMismatch
      ? CHART_NO_DRAWING_TOOL
      : activeTool;

    // Start drawing right away only when the user is in drawing input mode with a real tool.
    const shouldStartDrawing =
      !chartLockAll
      && !drawingOwnerMismatch
      && chartDrawingInputActive
      && isChartDrawingInputTool(bridgedTool);

    const nextControlSig = [
      chartReadyEpoch,
      chartWindows.activePane.id,
      chartSymbol,
      chartTimeframe,
      chartType,
      chartLockAll,
      chartHideAll,
      stickyDrawingMode,
      drawingMagnetMode,
      isVerticalScrollingLocked,
      isChartAutoScaleEnabled,
      chartDisplay.showObjectDescriptions === true,
      bridgedTool,
      shouldStartDrawing,
    ].join('|');

    if (lastBridgedDrawingControlSigRef.current === nextControlSig) {
      return;
    }
    lastBridgedDrawingControlSigRef.current = nextControlSig;

    // Call the matching functions in the chart page.
    injectChartScript(`
      window.__rtx5ChartWindowPaneId = ${JSON.stringify(chartWindows.activePane.id)};
      setDrawingsLocked(${chartLockAll});
      setDrawingsHidden(${chartHideAll});
      setStayInDrawingMode(${stickyDrawingMode});
      setDrawingMagnetMode(${drawingMagnetMode});
      setVerticalScrollingLocked(${isVerticalScrollingLocked});
      setChartAutoScaleEnabled(${isChartAutoScaleEnabled});
      setShowObjectDescriptions(${chartDisplay.showObjectDescriptions === true});
      setDrawingTool(${JSON.stringify(bridgedTool)}, { startDrawing: ${shouldStartDrawing} });
    `);
  }, [
    activeTool,
    chartDrawingInputActive,
    chartWindows.activePane.id,
    webViewReady,
    chartCanvasReady,
    chartReadyEpoch,
    chartLockAll,
    chartHideAll,
    stickyDrawingMode,
    drawingMagnetMode,
    isVerticalScrollingLocked,
    isChartAutoScaleEnabled,
    chartDisplay.showObjectDescriptions,
    chartSymbol,
    chartTimeframe,
    chartType,
  ]);

  // Keeps a chosen time range (not "auto") on screen after new candles, a new timeframe or a chart
  // restart.
  useEffect(() => {
    if (!hasCandles || !webViewReady || !chartCanvasReady) {
      return;
    }

    if (activeDateRange === 'auto') {
      return;
    }

    applyNativeTimeRange(activeDateRange, customDateValue);
  }, [activeDateRange, applyNativeTimeRange, chartCanvasReady, chartReadyEpoch, chartTimeframe, customDateValue, hasCandles, webViewReady]);

  // Area chart: tell the chart page if the price went up or down over the chosen range, so it uses
  // the right fill colour.
  useEffect(() => {
    if (!webViewReady || chartType !== 'area') {
      return;
    }

    injectChartScript(`
      if (typeof window.__rtx5SetAreaDirectionOverride === 'function') {
        window.__rtx5SetAreaDirectionOverride(
          ${JSON.stringify(chartDataContextSig)},
          ${JSON.stringify(areaDirectionRangeKey)},
          ${JSON.stringify(areaChartDirection)}
        );
      }
    `);
  }, [
    areaChartDirection,
    areaDirectionRangeKey,
    chartDataContextSig,
    chartType,
    injectChartScript,
    webViewReady,
  ]);

  // A drawing tool picked elsewhere (for example in the Drawing Tools menu) waits in the app
  // state. Once the chart is ready, switch to it here and in the WebView, then clear it.
  useEffect(() => {
    if (!pendingChartDrawingTool || !chartCanvasReady || !webViewReady) {
      return;
    }

    // Real drawing tools start drawing input; others (like the crosshair) do not.
    const nextDrawingInputActive = isChartDrawingInputTool(pendingChartDrawingTool);

    // The automatic area crosshair no longer owns the tool; the toolbar target pane does.
    areaAutoInspectorOwnerPaneIdRef.current = null;
    pendingAreaAutoInspectorPaneIdRef.current = null;
    chartDrawingToolOwnerPaneIdRef.current = chartWindows.toolbarTargetPaneId;
    setActiveTool(pendingChartDrawingTool);
    setChartDrawingInputActive(nextDrawingInputActive);

    // Tell the chart page to use the tool, then clear the waiting request.
    injectChartScript(`setDrawingTool(${JSON.stringify(pendingChartDrawingTool)}, { startDrawing: ${nextDrawingInputActive} });`);
    clearPendingChartDrawingTool();
  }, [
    pendingChartDrawingTool,
    chartCanvasReady,
    chartWindows.toolbarTargetPaneId,
    webViewReady,
    clearPendingChartDrawingTool,
  ]);

  // Runs a chart command that was requested from somewhere else in the app (for example "scroll to
  // last bar" or "reset vertical scale"), once the chart is ready.
  useEffect(() => {
    // No command waiting, or the chart is not ready yet.
    if (!pendingChartCommand || !chartCanvasReady || !webViewReady) {
      return;
    }

    // Each command is routed to the target chart pane(s); this chart runs it only when it is one
    // of them.
    if (pendingChartCommand === 'scrollToLastBar') {
      if (routeChartWindowViewportCommand('scrollToLastBar')) {
        executeScrollToLastBar();
      }
    } else if (pendingChartCommand === 'resetVerticalScale') {
      if (routeChartWindowViewportCommand('resetVerticalScale')) {
        executeResetVerticalScale();
      }
    }

    // The command is done (or not for this chart): remove it.
    clearPendingChartCommand();
  }, [
    pendingChartCommand,
    chartCanvasReady,
    webViewReady,
    executeScrollToLastBar,
    executeResetVerticalScale,
    routeChartWindowViewportCommand,
    clearPendingChartCommand,
  ]);

  // Bridge bookkeeping (all refs, so changing them never redraws the screen):
  // - the latest candles and the context they belong to;
  // - whether the chart page has been initialised;
  // - the watchdog timer that re-sends data when the page does not answer;
  // - signatures of the last data sent and last attempt, to avoid sending the same twice.
  // ─────────────────────────────────────────────────────────────────
  //   Self-healing chart bridge
  //
  //   Professional-grade: the chart ALWAYS renders. Period.
  //
  //   • sendInit() is the single function that pushes chart data to
  //     the WebView. It is idempotent, with throttled in-flight retries.
  //   • A watchdog timer re-sends initChart if CHART_READY hasn't
  //     arrived. It checks every 3s and avoids flooding slow WebViews.
  //   • On data arrival: requests initChart with the latest retained candles.
  //   • On WebView reload: READY resets state, next data push re-inits.
  // ─────────────────────────────────────────────────────────────────
  const candlesRef = useRef(sanitizedCandles);
  const candlesRefContextSigRef = useRef(chartDataContextSig);
  const chartInitializedRef = useRef(false);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastInitSigRef = useRef('');
  const lastInitAttemptSigRef = useRef('');

  // What was last sent to start the chart, for which context, and when.
  const lastInitDispatchRef = useRef({
    signature: '',
    configSig: '',
    dataContextSig: '',
    dataContextEpoch: -1,
    at: 0,
  });

  // Latest data context, readable from timers and callbacks.
  const chartDataContextSigRef = useRef(chartDataContextSig);
  chartDataContextSigRef.current = chartDataContextSig;

  // Timer for selecting a pane after a single tap in split mode.
  const pendingFullPaneSelectionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Stops that timer.
  const cancelPendingFullPaneSelection = useCallback(() => {
    const timeout = pendingFullPaneSelectionTimeoutRef.current;
    if (timeout !== null) {
      clearTimeout(timeout);
      pendingFullPaneSelectionTimeoutRef.current = null;
    }
  }, []);

  // A single tap on a split pane selects it, but only after a short wait (430 ms), because the tap
  // may turn out to be the first half of a double tap.
  const scheduleFullPaneSelection = useCallback((expectedDataContextSig: string) => {
    cancelPendingFullPaneSelection();
    const expectedPaneId = chartWindowsStateRef.current.activePaneId;

    // Make this pane the toolbar target right away.
    chartWindows.claimToolbarTarget(expectedPaneId);
    pendingFullPaneSelectionTimeoutRef.current = setTimeout(() => {
      pendingFullPaneSelectionTimeoutRef.current = null;
      const currentState = chartWindowsStateRef.current;

      // After the wait, select the pane only if nothing changed (still focused, still split, same
      // active pane, same symbol/timeframe).
      if (
        !isScreenFocusedRef.current
        || currentState.panes.length <= 1
        || currentState.activePaneId !== expectedPaneId
        || chartDataContextSigRef.current !== expectedDataContextSig
      ) {
        return;
      }

      handleSelectChartWindowPane(expectedPaneId);
    }, CHART_WINDOW_FULL_PANE_SINGLE_TAP_DELAY_MS);
  }, [
    cancelPendingFullPaneSelection,
    chartWindows.claimToolbarTarget,
    handleSelectChartWindowPane,
  ]);

  // Leaving split mode or leaving the screen cancels a waiting pane selection.
  useEffect(() => {
    if (!chartWindows.isSplit) {
      cancelPendingFullPaneSelection();
    }

    return cancelPendingFullPaneSelection;
  }, [cancelPendingFullPaneSelection, chartWindows.isSplit]);

  // Paint tracking: every candle data push gets a token. The chart page answers with the token
  // after it has drawn, so we know the data is really on screen.
  const chartDataPaintRevisionRef = useRef(0);

  // The push that is still waiting for its "painted" answer: token, context, whether it proves the
  // chart is usable, a script to resend it, start time and retry counts.
  const pendingChartDataPaintRef = useRef({
    token: '',
    dataContextSig: '',
    confirmsUsableChart: false,
    retryScript: '',
    startedAt: 0,
    ackRetryCount: 0,
    lastAckRetryAt: 0,
  });

  // Snapshots captured at inject time for the in-flight paint token so CHART_DATA_PAINTED can
  // reuse them in O(1) instead of rebuilding snapshots and Renko transforms on acknowledgement.
  const pendingChartDataPaintSnapshotsRef = useRef<{
    token: string;
    seriesSnapshot: ReturnType<typeof buildChartSeriesSnapshot>;
    renkoSnapshot: ReturnType<typeof buildChartSeriesSnapshot>;
  } | null>(null);

  // Short summary of the candle series last sent, used to send only what changed.
  const renderedSeriesSnapshotRef = useRef(EMPTY_CHART_SERIES_SNAPSHOT);
  // Tracks the canonical array identity & prefix metadata for the O(1)
  // incremental live-tick fast-path inside `paintCanonicalLiveTick`.
  const renderedSeriesTailBaseRef = useRef<{
    canonicalCandles: readonly unknown[] | null;
    length: number;
    firstTime: number | null;
    lastTime: number | null;
    previousLastCandle: unknown;
  }>({
    canonicalCandles: null,
    length: 0,
    firstTime: null,
    lastTime: null,
    previousLastCandle: null,
  });

  // One source candle can rebuild or add several Renko bricks without changing
  // candle count. Track the transformed output separately so it reloads fully.
  const renderedRenkoSeriesSnapshotRef = useRef(EMPTY_CHART_SERIES_SNAPSHOT);
  const renderedRenkoSeriesKeyRef = useRef('');

  // Context of the series the chart page is drawing.
  const renderedDataContextSigRef = useRef('');

  // Live price line state: the last price sent and a counter so old updates are ignored.
  const lastInjectedLiveQuoteSignatureRef = useRef('');
  const livePaintRevisionRef = useRef(0);

  // Function that paints the newest live tick; filled in later.
  const paintCanonicalLiveTickRef = useRef<(allowUnchangedSnapshot?: boolean) => void>(() => { });

  // Builds the forming candle from live Bid prices between server candle updates.
  const chartLiveTickAccumulatorRef = useRef<ChartLiveTickAccumulator | null>(null);

  // View settings used while the chart shows only live prices and no history yet.
  const historylessBootstrapViewportRef = useRef<HistorylessBootstrapViewport>(
    EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT,
  );

  // Latest live O/H/L/C candle and the small components that listen to it (the O/H/L/C row), so
  // they update without redrawing this big screen.
  const chartLiveOhlcSnapshotRef = useRef<{
    contextKey: string;
    candle: ChartLiveOhlcCandle | null;
  }>({ contextKey: '', candle: null });

  const chartLiveOhlcListenersRef = useRef(new Map<string, Set<ChartLiveOhlcListener>>());

  const chartCrosshairOhlcSnapshotRef = useRef<{
    contextKey: string;
    candle: ChartLiveOhlcCandle | null;
  }>({ contextKey: '', candle: null });

  const chartCrosshairOhlcListenersRef = useRef(new Map<string, Set<ChartLiveOhlcListener>>());

  // Renko bricks from another symbol, timeframe or chart style must not be compared with the new
  // ones, so forget them when the key changes.
  const renderedRenkoSeriesKey = `${chartDataContextSig}:${chartType}`;

  // Never compare synthetic bricks across a symbol/account/timeframe or after
  // leaving Renko; those outputs may have unrelated lengths and fractional times.
  if (renderedRenkoSeriesKeyRef.current !== renderedRenkoSeriesKey) {
    renderedRenkoSeriesKeyRef.current = renderedRenkoSeriesKey;
    renderedRenkoSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
  }

  // The context changed during this draw: drop the old candles, the live candle builder and the
  // live O/H/L/C value at once, so nothing from the old symbol leaks into the new one.
  // A retained ChartScreen survives active-window symbol changes. Reset the
  // fallback series synchronously during render so READY/init callbacks in the
  // same commit can never seed the new Bid accumulator from the old symbol.
  if (candlesRefContextSigRef.current !== chartDataContextSig) {
    candlesRefContextSigRef.current = chartDataContextSig;
    candlesRef.current = EMPTY_DISPLAY_CANDLES;
    chartLiveTickAccumulatorRef.current = null;
    historylessBootstrapViewportRef.current = EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT;
    chartLiveOhlcSnapshotRef.current = { contextKey: chartDataContextSig, candle: null };
    chartCrosshairOhlcSnapshotRef.current = { contextKey: chartDataContextSig, candle: null };
  }

  // Remember these candles as the latest ones for the current context.
  const retainCurrentChartCandles = useCallback((nextCandles: typeof sanitizedCandles) => {
    candlesRefContextSigRef.current = chartDataContextSig;
    candlesRef.current = nextCandles;
  }, [chartDataContextSig]);

  // Store the live candle and tell every listener of this context about it.
  const publishChartLiveOhlc = useCallback((candle: ChartLiveOhlcCandle | null) => {
    chartLiveOhlcSnapshotRef.current = { contextKey: chartDataContextSig, candle };
    chartLiveOhlcListenersRef.current.get(chartDataContextSig)?.forEach((listener) => {
      listener(candle);
    });
  }, [chartDataContextSig]);
  publishReplayOhlcRef.current = publishChartLiveOhlc;

  // Lets a component listen to the live candle of the current context. It gets the current value
  // at once. The returned function stops listening.
  const subscribeChartLiveOhlc = useCallback((listener: ChartLiveOhlcListener) => {
    let listeners = chartLiveOhlcListenersRef.current.get(chartDataContextSig);
    if (!listeners) {
      listeners = new Set<ChartLiveOhlcListener>();
      chartLiveOhlcListenersRef.current.set(chartDataContextSig, listeners);
    }

    listeners.add(listener);
    const snapshot = chartLiveOhlcSnapshotRef.current;
    listener(snapshot.contextKey === chartDataContextSig ? snapshot.candle : null);

    return () => {
      listeners?.delete(listener);
      if (listeners?.size === 0) {
        chartLiveOhlcListenersRef.current.delete(chartDataContextSig);
      }
    };
  }, [chartDataContextSig]);

  // Publishes the touched crosshair candle to ChartLiveOhlcRow (or null when released)
  // without re-rendering the entire ChartScreen.
  const publishChartCrosshairOhlc = useCallback((candle: ChartLiveOhlcCandle | null) => {
    chartCrosshairOhlcSnapshotRef.current = { contextKey: chartDataContextSig, candle };
    chartCrosshairOhlcListenersRef.current.get(chartDataContextSig)?.forEach((listener) => {
      listener(candle);
    });
  }, [chartDataContextSig]);

  const subscribeChartCrosshairOhlc = useCallback((listener: ChartLiveOhlcListener) => {
    let listeners = chartCrosshairOhlcListenersRef.current.get(chartDataContextSig);
    if (!listeners) {
      listeners = new Set<ChartLiveOhlcListener>();
      chartCrosshairOhlcListenersRef.current.set(chartDataContextSig, listeners);
    }

    listeners.add(listener);
    const snapshot = chartCrosshairOhlcSnapshotRef.current;
    listener(snapshot.contextKey === chartDataContextSig ? snapshot.candle : null);

    return () => {
      listeners?.delete(listener);
      if (listeners?.size === 0) {
        chartCrosshairOhlcListenersRef.current.delete(chartDataContextSig);
      }
    };
  }, [chartDataContextSig]);

  // Feeds a new live Bid price into the forming candle (updates high, low and close, or starts a
  // new candle when a new time bucket begins), then tells the listeners.
  const accumulateCurrentChartBid = useCallback((
    exactQuote: ExactChartQuoteSnapshot,
    canonicalCandles: readonly { time: number; open: number; high: number; low: number; close: number; volume: number }[],
  ) => {
    const next = accumulateChartBidTick(chartLiveTickAccumulatorRef.current, {
      contextKey: chartDataContextSig,
      timeframe: chartTimeframe,
      canonicalTail: canonicalCandles[canonicalCandles.length - 1] ?? null,
      quote: exactQuote,
    });

    chartLiveTickAccumulatorRef.current = next;
    publishChartLiveOhlc(next?.candle ?? null);

    return next;
  }, [chartDataContextSig, chartTimeframe, publishChartLiveOhlc]);

  // Do we have real history candles (not only candles built from live prices)?
  const resolveHasCanonicalHistoryCandles = useCallback(() => {
    if (chartHasHistoryCandles) {
      return true;
    }

    // Public demo: true when the server sent candles.
    if (isPublicDemoMarket) {
      return sanitizedBackendCandles.length > 0;
    }

    // Signed in: ask the shared candle engine whether any candle came from history or is closed.
    const engineCandles = liveCandlesEngine.getCandles(chartSymbol, chartTimeframe);

    return engineCandles.some(
      (candle) =>
        candle.source === 'history' ||
        candle.source === 'rest' ||
        candle.closed === true,
    );
  }, [
    chartHasHistoryCandles,
    chartSymbol,
    chartTimeframe,
    isPublicDemoMarket,
    sanitizedBackendCandles.length,
  ]);

  // Reads the candles to draw now: the stored candles plus the forming live candle.
  const readCurrentProjectedChartCandles = useCallback(() => {
    const canonicalCandles = readRenderableCanonicalCandles();

    // Candles from the store, or the remembered ones if they belong to this exact context.
    const baseCandles = resolveContextScopedChartCandles(
      chartDataContextSig,
      canonicalCandles,
      {
        contextKey: candlesRefContextSigRef.current,
        candles: candlesRef.current,
      },
    );

    const prefetchedMemoryCandles = baseCandles.length === 0
      ? readPrefetchedMemoryChartCandles()
      : EMPTY_DISPLAY_CANDLES;
    const effectiveBaseCandles = baseCandles.length > 0
      ? baseCandles
      : prefetchedMemoryCandles;

    const hasCanonicalHistoryCandles =
      resolveHasCanonicalHistoryCandles() || prefetchedMemoryCandles.length > 0;

    // The latest live price for exactly this symbol and data source.
    const exactQuote = readFreshScopedChartQuote();

    // Market closed: no forming live candle.
    if (isChartMarketClosed) {
      chartLiveTickAccumulatorRef.current = null;
      publishChartLiveOhlc(null);

      // Market open: add the live Bid to the forming candle.
    } else if (exactQuote) {
      accumulateCurrentChartBid(exactQuote, effectiveBaseCandles);
    }

    // Merge the forming candle into the list (replace the last one or add a new one).
    const projection = projectChartLiveTickCandles(
      effectiveBaseCandles,
      chartLiveTickAccumulatorRef.current,
      chartDataContextSig,
    );

    return { exactQuote, projection, hasHistoryCandles: hasCanonicalHistoryCandles };
  }, [
    accumulateCurrentChartBid,
    chartDataContextSig,
    isChartMarketClosed,
    publishChartLiveOhlc,
    readFreshScopedChartQuote,
    readPrefetchedMemoryChartCandles,
    readRenderableCanonicalCandles,
    resolveHasCanonicalHistoryCandles,
  ]);

  // When the candles became available and how many, to measure how long painting takes.
  const chartCandleFrontendPaintRef = useRef<{
    availableAt: number;
    length: number;
    signature: string;
  } | null>(null);

  // When the chart became visible (null while hidden).
  // The retained Chart tab receives candles while hidden behind another tab or
  // with the app backgrounded, and the WebView only paints once it is shown.
  // Paint latency is therefore measured from when the chart became visible,
  // not from when data arrived, or hidden time reads as a slow paint.
  const chartVisibleSinceRef = useRef<number | null>(
    isScreenFocused && AppState.currentState === 'active' ? Date.now() : null,
  );

  // Keep that time up to date when the tab focus or app state (foreground/background) changes.
  useEffect(() => {
    const syncChartVisibility = (appState: AppStateStatus) => {
      if (Platform.OS === 'ios' && appState === 'inactive') {
        return;
      }
      const visible = isScreenFocused && appState === 'active';
      if (!visible) {
        chartVisibleSinceRef.current = null;
      } else if (chartVisibleSinceRef.current === null) {
        chartVisibleSinceRef.current = Date.now();
      }
    };

    syncChartVisibility(AppState.currentState);
    const subscription = AppState.addEventListener('change', syncChartVisibility);

    return () => subscription.remove();
  }, [isScreenFocused]);

  // Creates a new paint token for a candle data push and remembers it as waiting.
  const issueChartDataPaintToken = useCallback((
    dataContextSig: string,
    confirmsUsableChart: boolean,
  ): string => {
    chartDataPaintRevisionRef.current += 1;
    const token = `${dataContextSig}:${chartDataPaintRevisionRef.current}`;
    const pendingPaint = pendingChartDataPaintRef.current;

    // A repeat push for the same usable chart keeps the first start time and retry counts, so the
    // timeout is measured from the first try.
    const startedAt =
      confirmsUsableChart
        && pendingPaint.confirmsUsableChart
        && pendingPaint.dataContextSig === dataContextSig
        && pendingPaint.startedAt > 0
        ? pendingPaint.startedAt
        : Date.now();

    const continuesPendingUsablePaint =
      confirmsUsableChart
      && pendingPaint.confirmsUsableChart
      && pendingPaint.dataContextSig === dataContextSig;

    pendingChartDataPaintRef.current = {
      token,
      dataContextSig,
      confirmsUsableChart,
      retryScript: '',
      startedAt,
      ackRetryCount: continuesPendingUsablePaint ? pendingPaint.ackRetryCount : 0,
      lastAckRetryAt: continuesPendingUsablePaint ? pendingPaint.lastAckRetryAt : 0,
    };

    return token;
  }, []);

  // Saves the script of a push so it can be sent again if the "painted" answer does not come.
  const retainChartDataPaintRetryScript = useCallback((
    paintToken: string,
    retryScript: string,
  ) => {
    if (!paintToken || !retryScript) {
      return;
    }

    const pendingPaint = pendingChartDataPaintRef.current;

    // A newer push replaced it: do not store.
    if (pendingPaint.token !== paintToken) {
      return;
    }

    pendingChartDataPaintRef.current = {
      ...pendingPaint,
      retryScript,
    };
  }, []);

  // After the chart page confirms it has drawn the candles, record how long it took from the
  // moment the data was there (or the chart became visible, if later).
  const recordConfirmedChartFrontendPaint = useCallback(() => {
    const frontendPaint = chartCandleFrontendPaintRef.current;
    if (!frontendPaint) {
      return;
    }

    const visibleSince = chartVisibleSinceRef.current;

    // Drawn while hidden: there is nothing to measure.
    if (visibleSince === null) {
      // Painted while hidden: nobody waited on it, so there is no latency.
      chartCandleFrontendPaintRef.current = null;
      return;
    }

    // Record the time in the app's performance log; warn in debug builds above 3 seconds.
    const frontendMs = Date.now() - Math.max(frontendPaint.availableAt, visibleSince);
    recordUiFeedGap(
      'chart.candles.frontend.paint',
      frontendMs,
      `${chartSymbol} ${chartTimeframe} ${frontendPaint.length} candle(s)`,
    );

    if (typeof __DEV__ !== 'undefined' && __DEV__ && frontendMs > 3000) {
      console.warn(
        `[CHART] Frontend candle paint exceeded 3s after data was available: ${frontendMs}ms for ${chartSymbol} ${chartTimeframe}`,
      );
    }

    chartCandleFrontendPaintRef.current = null;
  }, [chartSymbol, chartTimeframe]);

  // Removes the live price line (the current Bid line) from the chart, for one context or in
  // general. The WebView may already be gone, so errors are ignored.
  const clearRenderedMarketPriceLines = useCallback((dataContextSig?: string) => {
    lastInjectedLiveQuoteSignatureRef.current = '';
    const requestedContextSig = dataContextSig?.trim() ?? '';
    const revision = livePaintRevisionRef.current + 1;
    if (
      injectChartScript(`
        try {
          if (
            ${JSON.stringify(requestedContextSig)} &&
            typeof setLivePriceLineForContext === 'function'
          ) {
            setLivePriceLineForContext(
              null,
              ${JSON.stringify(requestedContextSig)},
              ${revision}
            );
          } else if (typeof setLivePriceLine === 'function') {
            setLivePriceLine(null);
          }
        } catch (_) {}
      `, { requireReady: false })
    ) {
      livePaintRevisionRef.current = revision;
    }
  }, [injectChartScript]);

  // Forgets everything we know about what the chart page has drawn. Used when the WebView is lost
  // or rebuilt, so the next push sends everything again.
  const resetChartBridgeState = useCallback(() => {
    // No confirmed painted chart and no finished start any more.
    lastConfirmedChartSurfaceRef.current = null;
    if (hiddenQuotesPreviewRef.current?.timeout) {
      clearTimeout(hiddenQuotesPreviewRef.current.timeout);
    }
    hiddenQuotesPreviewRef.current = null;
    chartInitializedRef.current = false;
    lastInitSigRef.current = '';
    lastInitAttemptSigRef.current = '';
    lastInitDispatchRef.current = {
      signature: '',
      configSig: '',
      dataContextSig: '',
      dataContextEpoch: -1,
      at: 0,
    };

    // No candle push is waiting for a "painted" answer.
    pendingChartDataPaintRef.current = {
      token: '',
      dataContextSig: '',
      confirmsUsableChart: false,
      retryScript: '',
      startedAt: 0,
      ackRetryCount: 0,
      lastAckRetryAt: 0,
    };

    // Nothing counts as drawn: series, Renko bricks, context and live price line all start empty.
    renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    renderedSeriesTailBaseRef.current.canonicalCandles = null;
    renderedRenkoSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    renderedDataContextSigRef.current = '';
    lastInjectedLiveQuoteSignatureRef.current = '';
    lastInjectedOverlayResyncSigRef.current = '';
    livePaintRevisionRef.current = 0;

    // Also end any finger-on-chart state and mark the chart canvas as not ready.
    if (chartViewportTouchFailsafeTimerRef.current) {
      clearTimeout(chartViewportTouchFailsafeTimerRef.current);
      chartViewportTouchFailsafeTimerRef.current = null;
    }

    chartViewportTouchActiveRef.current = false;
    setChartCanvasReady(false);
    setChartPlotArea(null);
    chartVisiblePriceRangeRef.current = null;
  }, []);

  // Called when the phone killed the WebView's browser process (often because of low memory). The
  // WebView is then created again with a new generation number.
  const handleChartWebViewProcessLoss = useCallback((
    platformName: 'Android' | 'iOS',
    failedGeneration: number,
  ) => {
    // The same loss can be reported twice: rebuild each WebView only once.
    // Native teardown/recycling can report the same dead content process more
    // than once. Recreate each failed WebView generation at most once.
    if (lastRecoveredChartWebViewGenerationRef.current === failedGeneration) {
      return;
    }

    lastRecoveredChartWebViewGenerationRef.current = failedGeneration;
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log(`[CHART WEBVIEW] ${platformName} render process terminated.`);
    }

    // Forget the old page and mark the WebView as not ready. Release any retained HTML payload so
    // a backgrounded/deferred recovery never pins ~1.5 MB while waiting to remount.
    resetChartBridgeState();
    mountedChartWebViewPayloadRef.current = null;
    cachedChartWebViewPayload = null;
    cachedLazyChartDrawingToolsJs = null;
    chartDrawingToolsInjectedRef.current = false;
    chartSurfaceNeedsForcedResizeRef.current = true;
    setWebViewReady(false);

    // Chart tab not visible: wait and rebuild when the user comes back, so we do not load the big
    // chart page in the background under the same memory pressure.
    // A terminated native renderer cannot be reused. Recreate the WebView by
    // key, but never parse the large chart document behind another active tab
    // under the same memory pressure that killed it.
    if (!isScreenFocused || !isAppForegroundRef.current) {
      pendingChartWebViewRecoveryRef.current = true;
      return;
    }

    // Chart visible and foregrounded: rebuild the WebView now.
    pendingChartWebViewRecoveryRef.current = false;
    setChartWebViewGeneration((generation) => generation + 1);
  }, [isScreenFocused, resetChartBridgeState]);

  // Called when the chart page got candles but did not confirm drawing them in time. Rebuilds the
  // WebView, a limited number of times. Returns true when a rebuild started.
  const recoverChartWebViewAfterPaintStall = useCallback((
    failedDataContextSig: string,
    failedDataContextEpoch: number,
    failedGeneration: number,
  ) => {
    // The timeout belongs to an old symbol, old context or an already rebuilt WebView: ignore.
    // Ignore a timeout owned by a context/generation that React has already
    // replaced. Native process-loss callbacks share the generation guard so a
    // simultaneous timeout cannot schedule a second remount.
    if (
      failedDataContextSig !== chartDataContextSigRef.current
      || failedDataContextEpoch !== chartDataContextEpochRef.current.epoch
      || lastRecoveredChartWebViewGenerationRef.current === failedGeneration
    ) {
      return false;
    }

    // How many rebuilds were already tried for this context.
    const previousRecovery = chartWebViewPaintStallRecoveryRef.current;
    const attemptCount =
      previousRecovery.dataContextSig === failedDataContextSig
        && previousRecovery.dataContextEpoch === failedDataContextEpoch
        ? previousRecovery.attemptCount
        : 0;

    // Too many tries: stop waiting and show a clear renderer error instead of an endless spinner.
    if (attemptCount >= CHART_WEBVIEW_PAINT_STALL_RECOVERY_MAX) {
      // The exact replacement and two fresh renderer generations have all
      // failed. End this visit in an explicit renderer error instead of
      // leaving candlesAvailable behind an opaque loading overlay forever.
      pendingChartDataPaintRef.current = {
        token: '',
        dataContextSig: '',
        confirmsUsableChart: false,
        retryScript: '',
        startedAt: 0,
        ackRetryCount: 0,
        lastAckRetryAt: 0,
      };

      setChartSurfaceRecoveryExhausted(true);
      return false;
    }

    // Count this try, forget the old page and mark the WebView as not ready.
    chartWebViewPaintStallRecoveryRef.current = {
      dataContextSig: failedDataContextSig,
      dataContextEpoch: failedDataContextEpoch,
      attemptCount: attemptCount + 1,
    };

    lastRecoveredChartWebViewGenerationRef.current = failedGeneration;
    resetChartBridgeState();
    mountedChartWebViewPayloadRef.current = null;
    cachedChartWebViewPayload = null;
    cachedLazyChartDrawingToolsJs = null;
    chartDrawingToolsInjectedRef.current = false;
    setWebViewReady(false);

    // Same rule as above: rebuild only while the chart is visible.
    // Match native process-loss recovery: never allocate and parse a replacement
    // chart surface behind another active tab.
    if (!isScreenFocusedRef.current || !isAppForegroundRef.current) {
      pendingChartWebViewRecoveryRef.current = true;
      return true;
    }

    pendingChartWebViewRecoveryRef.current = false;
    setChartWebViewGeneration((generation) => generation + 1);

    return true;
  }, [resetChartBridgeState]);

  // When the chart becomes visible and foregrounded again and a rebuild is waiting, do it now.
  useEffect(() => {
    if (!isScreenFocused || !isAppForeground || !pendingChartWebViewRecoveryRef.current) {
      return;
    }

    pendingChartWebViewRecoveryRef.current = false;
    setChartWebViewGeneration((generation) => generation + 1);
  }, [isAppForeground, isScreenFocused]);

  // Evict the hidden Chart WebView completely on memory-conserving devices (after 45s away from
  // Chart or immediately on memoryWarning) so the OS reclaims the entire WebContent/GPU process,
  // while preserving symbol/timeframe/viewport in Hermes so refocusing Chart remounts cleanly.
  evictChartWebViewForMemoryRef.current = () => {
    if (!chartSurfaceReady || chartWebViewEvictedRef.current) {
      return;
    }
    if (isScreenFocusedRef.current || isChartRouteActiveRef.current) {
      return;
    }
    paintedChartContextLruRef.current.clear();
    cancelPendingChartContextActivation();
    pendingChartWebViewRecoveryRef.current = false;
    resetChartBridgeState();
    webViewReadyRef.current = false;
    setWebViewReady(false);
    mountedChartWebViewPayloadRef.current = null;
    cachedChartWebViewPayload = null;
    cachedLazyChartDrawingToolsJs = null;
    chartDrawingToolsInjectedRef.current = false;
    chartWebViewEvictedRef.current = true;
    setChartWebViewEvicted(true);
  };

  useEffect(() => {
    if ((isChartRouteActive || isScreenFocused) && chartWebViewEvicted) {
      chartWebViewEvictedRef.current = false;
      setChartWebViewEvicted(false);
      return undefined;
    }
    if (
      !conserveDeviceMemory ||
      !chartSurfaceReady ||
      chartWebViewEvicted ||
      isChartRouteActive ||
      isScreenFocused
    ) {
      return undefined;
    }
    const timer = setTimeout(() => {
      if (
        shouldConserveDeviceMemory() &&
        !isScreenFocusedRef.current &&
        !isChartRouteActiveRef.current
      ) {
        evictChartWebViewForMemoryRef.current();
      }
    }, 45_000);
    return () => clearTimeout(timer);
  }, [chartSurfaceReady, chartWebViewEvicted, conserveDeviceMemory, isChartRouteActive, isScreenFocused]);

  // Propagate runtime memory-conservation transitions (e.g. async RAM probe or memoryWarning)
  // into an already-mounted WebView so it caps DPR <= 1.5 and drops context snapshot caches.
  useEffect(() => {
    if (!conserveDeviceMemory || !webViewReady || !isAppForeground || isWebViewCurrentlyEvicted) {
      return;
    }
    injectChartScript(`
      if (typeof window.setChartConserveMemory === 'function') {
        window.setChartConserveMemory(true);
      }
    `);
  }, [conserveDeviceMemory, injectChartScript, isAppForeground, isWebViewCurrentlyEvicted, webViewReady]);

  // Immediately restore any collapsed 1x1 hidden chart canvas as soon as Chart
  // gains focus on iOS or Android (without waiting for deferred runtime activation).
  useEffect(() => {
    if (
      !isScreenFocused
      || !isAppForeground
      || !webViewReady
    ) {
      return;
    }

    injectChartScript(`
      if (typeof window.restoreHiddenAndroidChartCanvases === 'function') {
        window.restoreHiddenAndroidChartCanvases();
      }
    `);
  }, [injectChartScript, isAppForeground, isScreenFocused, webViewReady]);

  // Bumped when a Quotes ActionSheet prefetch finishes writing real backend candles
  // for this exact (symbol, timeframe) while the hidden Chart still has no painted
  // surface, letting Effect 1/2 paint those real bars before the Chart tab reveals.
  const [chartPrefetchPaintRevision, setChartPrefetchPaintRevision] = useState(0);
  const chartSymbolRef = useRef(chartSymbol);
  chartSymbolRef.current = chartSymbol;
  const chartTimeframeRef = useRef(chartTimeframe);
  chartTimeframeRef.current = chartTimeframe;
  const chartCanvasReadyRef = useRef(chartCanvasReady);
  chartCanvasReadyRef.current = chartCanvasReady;
  const chartTypeRef = useRef(chartType);
  chartTypeRef.current = chartType;
  const isLoggedInRef = useRef(isLoggedIn);
  isLoggedInRef.current = isLoggedIn;
  const isPublicDemoMarketRef = useRef(isPublicDemoMarket);
  isPublicDemoMarketRef.current = isPublicDemoMarket;
  const activeChartSessionCacheNamespaceRef = useRef(activeChartSessionCacheNamespace);
  activeChartSessionCacheNamespaceRef.current = activeChartSessionCacheNamespace;
  const showLivePriceLineRef = useRef(chartDisplay.showLivePriceLine);
  showLivePriceLineRef.current = chartDisplay.showLivePriceLine;
  const hasUsableRetainedChartRef = useRef(hasUsableRetainedChart);
  hasUsableRetainedChartRef.current = hasUsableRetainedChart;

  // Respond to explicit Quotes ActionSheet settle / "Chart" tap prewarm signals:
  //   1. If the OS killed the hidden WebView process while the user stayed on Quotes
  //      for minutes, start rebuilding it behind the ActionSheet before Chart opens.
  //   2. If memory pressure or backgrounding collapsed the hidden Android canvas to
  //      1x1, expand it back to viewport size before the Chart tab reveals.
  //   3. If the hidden WebView is already initialized and committed real backend
  //      candles are ready in RAM for the ActionSheet symbol, pre-paint them in the
  //      hidden WebView before the user taps "Chart" so the transition has 0ms blank.
  useEffect(() => {
    const handlePrewarmSignal = () => {
      if (!isAppForegroundRef.current) {
        return;
      }

      if (chartWebViewEvictedRef.current) {
        if (getChartSurfacePrewarmRequest()?.immediate === true || !shouldConserveDeviceMemory()) {
          chartWebViewEvictedRef.current = false;
          setChartWebViewEvicted(false);
        }
        return;
      }

      if (pendingChartWebViewRecoveryRef.current) {
        pendingChartWebViewRecoveryRef.current = false;
        setChartWebViewGeneration((generation) => generation + 1);
        return;
      }

      if (webViewReadyRef.current && webViewRef.current) {
        injectChartScript(`
          if (typeof window.restoreHiddenAndroidChartCanvases === 'function') {
            window.restoreHiddenAndroidChartCanvases();
          }
        `);
      }

      tryPrepaintHiddenQuotesPreviewRef.current();
    };

    const handlePrefetchReadySignal = () => {
      if (!isAppForegroundRef.current || !webViewReadyRef.current) {
        return;
      }

      const event = getChartSurfacePrefetchReadyEvent();
      if (!event) {
        return;
      }

      const matchesCurrent =
        normalizeSymbol(chartSymbolRef.current) === event.symbol
        && normalizeTimeframe(chartTimeframeRef.current) === event.timeframe;

      if (matchesCurrent) {
        if (
          hasUsableRetainedChartRef.current
          && renderedDataContextSigRef.current === chartDataContextSigRef.current
        ) {
          return;
        }

        setChartPrefetchPaintRevision((revision) => revision + 1);
        return;
      }

      tryPrepaintHiddenQuotesPreviewRef.current();
    };

    const handlePreviewCancelSignal = () => {
      restoreHiddenQuotesPreviewRef.current();
    };

    const unsubPrewarm = subscribeChartSurfacePrewarm(handlePrewarmSignal);
    const unsubPrefetchReady = subscribeChartSurfacePrefetchReady(handlePrefetchReadySignal);
    const unsubPreviewCancel = subscribeChartSurfacePreviewCancel(handlePreviewCancelSignal);

    return () => {
      unsubPrewarm();
      unsubPrefetchReady();
      unsubPreviewCancel();
    };
  }, []);

  // Each time new candles arrive, remember them (with the live candle) for this context. In debug
  // builds the counts are also logged.
  useEffect(() => {
    if (!chartRuntimeActiveRef.current && !hiddenQuotesPreviewRef.current) {
      return;
    }
    const { projection } = readCurrentProjectedChartCandles();
    retainCurrentChartCandles(projection.candles);
    if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
      const last = sanitizedCandles[sanitizedCandles.length - 1];
      console.log('[CHART-CANDLES]', {
        symbol: chartSymbol,
        timeframe: chartTimeframe,
        count: sanitizedCandles.length,
        lastTime: last?.time ?? null,
      });

      console.log('[CHART-BRIDGE] useLiveCandles_update', {
        symbol: chartSymbol,
        timeframe: chartTimeframe,
        count: sanitizedCandles.length,
      });
    }
  }, [chartSymbol, chartTimeframe, readCurrentProjectedChartCandles, retainCurrentChartCandles, sanitizedCandles]);

  // Renko charts use bricks of a fixed price size instead of time candles. This reads the broker's
  // tick size, sent as tick_size by some servers.
  // Time-based modes keep canonical backend timestamps. Renko maps the same
  // validated history onto a synthetic price-brick axis before crossing the
  // WebView bridge.
  const renkoExplicitInstrumentTickSize = (
    chartInstrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
  )?.tick_size;

  // Smallest price step for Renko bricks: the first valid value from the broker data or the live
  // price, else one unit of the last shown decimal.
  // Use the broker's real price grid when available; displayed decimal precision
  // is only the final fallback for rounding the automatic ATR brick size.
  const renkoMinimumPriceIncrement = useMemo(
    () => resolveRenkoMinimumPriceIncrement(
      [
        renkoExplicitInstrumentTickSize,
        chartLiveQuote?.tickSize,
        chartInstrumentMeta?.tickSize,
        chartInstrumentMeta?.point,
        chartLiveQuote?.point,
      ],
      1 / Math.pow(10, displayDecimals),
    ),
    [
      chartInstrumentMeta?.point,
      chartInstrumentMeta?.tickSize,
      chartLiveQuote?.point,
      chartLiveQuote?.tickSize,
      displayDecimals,
      renkoExplicitInstrumentTickSize,
    ],
  );

  // Brick size for this chart, worked out from the candles (based on ATR, the average price
  // range). It is cached so the bricks do not change size with every update.
  const resolveCachedRenkoBrickSize = useCallback((sourceCandles: typeof sanitizedCandles) => {
    return resolveStableRenkoBrickSize({
      scopeKey: chartMarketDataCacheNamespace,
      symbol: chartSymbol,
      timeframe: chartTimeframe,
      displayDecimals,
      minimumPriceIncrement: renkoMinimumPriceIncrement,
      candles: sourceCandles,
    });
  }, [
    chartMarketDataCacheNamespace,
    chartSymbol,
    chartTimeframe,
    displayDecimals,
    renkoMinimumPriceIncrement,
  ]);

  // Turns candles into the data format the chart library needs for the current style.
  const buildMappedData = useCallback((sourceCandles: typeof sanitizedCandles) => {
    const cleaned = sourceCandles;

    // No candles: nothing to draw.
    if (cleaned.length === 0) {
      return [];
    }

    // Renko: first turn the whole candle history into bricks.
    // Renko must transform the complete chronological path before mapping.
    // Line/Area instead keep source times and reduce each candle to its close.
    const renderedCandles = chartType === 'renko'
      ? buildRenkoBricks(cleaned, {
        brickSize: resolveCachedRenkoBrickSize(cleaned),
      })
      : cleaned;

    // Build one data point per candle (or brick).
    const result: any[] = [];

    for (let i = 0; i < renderedCandles.length; i++) {
      const c = renderedCandles[i];

      const volumeFields = {
        volume: c.volume ?? 0,
        ...('tickVolume' in c && typeof c.tickVolume === 'number' && Number.isFinite(c.tickVolume)
          ? { tickVolume: c.tickVolume }
          : {}),
        ...('realVolume' in c && typeof c.realVolume === 'number' && Number.isFinite(c.realVolume)
          ? { realVolume: c.realVolume }
          : {}),
        ...('closed' in c && typeof c.closed === 'boolean' ? { closed: c.closed } : {}),
      };

      // Line and area charts carry `{ time, value }` for the main price series while
      // retaining OHLC and volume fields so Line volume spikes and crosshair stay exact.
      if (chartType === 'line' || chartType === 'area') {
        result.push({
          time: c.time,
          value: c.close,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          ...volumeFields,
        });

        // Candles, hollow candles, bars and Renko need open, high, low, close and volume fields.
      } else {
        result.push({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          ...volumeFields,
        });
      }

      // Intentional: no whitespace injection and no synthetic gap-fill bars.
      // Lightweight-charts index-spaces real bars adjacently, so minutes the
      // backend has no candle for (illiquid symbols, no-trade gaps) simply
      // collapse — matching MT5/TradingView. Fabricating flat bars here would
      // render zero-height dashes that read as broken whitespace.
    }

    // The data is ready to send to the WebView.
    return result;
  }, [chartType, resolveCachedRenkoBrickSize]);

  // Remembers that the chart for one "data context" (account + symbol + timeframe) is now drawn in
  // the WebView. It is saved in a short "recently painted" list (an LRU list: the oldest entry is
  // dropped when it is full), so a quick switch back to this symbol and timeframe can reuse the
  // candles the WebView already holds instead of loading them again.
  const markChartContextPainted = useCallback((
    dataContextSig: string,
    paintedDisplayDecimals: number = displayDecimals,
  ) => {
    // No context key given: nothing to remember.
    if (!dataContextSig) {
      return;
    }

    // Note which symbol, timeframe, account, WebView instance and chart look are really on screen
    // now. While a new chart is loading, this confirmed chart can stay visible.
    lastConfirmedChartSurfaceRef.current = {
      symbol: chartSymbol,
      timeframe: chartTimeframe,
      cacheNamespace: chartMarketDataCacheNamespace,
      generation: chartWebViewGeneration,
      visualShellSig: currentSig,
    };

    // Move this context to the "newest" end of the list (remove, then add again), together with
    // the WebView instance number, the chart look and the price decimals it was drawn with.
    const lru = paintedChartContextLruRef.current;
    lru.delete(dataContextSig);
    lru.set(dataContextSig, {
      generation: chartWebViewGeneration,
      visualShellSig: currentSig,
      displayDecimals: paintedDisplayDecimals,
    });

    // Keep the list short: drop the oldest entries while there are too many.
    while (lru.size > CHART_PAINTED_CONTEXT_LRU_MAX) {
      const oldestKey = lru.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }

      lru.delete(oldestKey);
    }
    if (Platform.OS === 'ios') {
      while (lru.size > 4) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    } else if (Platform.OS === 'android') {
      while (lru.size > 2) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    } else {
      while (lru.size > 4) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    }
  }, [chartWebViewGeneration, currentSig, displayDecimals, chartSymbol, chartTimeframe, chartMarketDataCacheNamespace]);

  // Checks that a waiting "warm switch" (see below) still makes sense: the chart screen is still
  // visible, and the symbol/timeframe, WebView instance, chart look and account did not change
  // since the switch started.
  const isChartContextActivationScopeCurrent = useCallback((
    pending: NonNullable<typeof pendingChartContextActivationRef.current>,
  ) => {
    // Something changed while we waited: the switch is out of date.
    if (
      !isScreenFocusedRef.current
      || pending.sourceDataContextSig !== chartDataContextSigRef.current
      || pending.generation !== chartWebViewGenerationRef.current
      || pending.visualShellSig !== chartVisualShellSigRef.current
      || pending.cacheNamespace !== chartMarketDataCacheNamespaceRef.current
    ) {
      return false;
    }

    // The public demo feed (user not logged in) has no broker session to compare, so it is still
    // valid.
    if (!pending.brokerSessionScoped) {
      return true;
    }

    // Logged-in account: the active broker session must still be the same account.
    return (
      captureActiveBrokerSession()?.session.cacheNamespace ?? ''
    ) === pending.cacheNamespace;
  }, []);

  // "Warm switch": asks the WebView to show another symbol or timeframe from candles it already
  // keeps in memory (or from candles passed in as prepared data), without rebuilding the whole
  // chart. Returns false when this is not possible (nothing cached, WebView not ready); the caller
  // then loads the chart the normal way. The commit function is called later with true when the
  // WebView confirms the switch, or with false when it failed or took too long.
  // Reuse a cached chart only when it belongs to the current WebView, chart
  // appearance, and broker session. This prevents stale charts after a remount,
  // chart-type/theme change, or account switch.
  const requestWarmChartContextActivation = useCallback((
    nextSymbol: string,
    nextTimeframe: string,
    commit: (activated: boolean) => void,
    preparedData?: ReturnType<typeof buildMappedData>,
  ): boolean => {
    // Build the key of the target: account + symbol + timeframe.
    const normalizedNextTimeframe = normalizeTimeframe(nextTimeframe);
    const targetDataContextSig =
      `${chartMarketDataCacheNamespace}:${nextSymbol}:${normalizedNextTimeframe}`;

    // With fresh prepared candles, the target counts as cached for the current WebView and look.
    // Otherwise look it up in the recently painted list.
    const cachedContext = preparedData?.length
      ? { generation: chartWebViewGeneration, visualShellSig: currentSig, displayDecimals }
      : paintedChartContextLruRef.current.get(targetDataContextSig);

  // Give up when the target was never painted, was painted in an older WebView or with another
  // chart type or colors, or the chart in the WebView is not fully ready yet.
  if (
    !cachedContext
    || cachedContext.generation !== chartWebViewGeneration
    || cachedContext.visualShellSig !== currentSig
    || !webViewReady
    || !chartCanvasReady
    || !chartInitializedRef.current
    || !webViewRef.current
  ) {
    return false;
  }

  // Stop the timer of an older warm switch; this new request replaces it.
  // Callers cancel older intent before requesting activation. Do not cancel
  // the timeframe transition that is preparing this exact replacement.
  const previousActivation = pendingChartContextActivationRef.current;
  if (previousActivation) clearTimeout(previousActivation.timeout);

  // A unique "paint token" and request number for this switch. The WebView sends them back, so a
  // late answer to an older tap can be recognized and ignored.
  chartDataPaintRevisionRef.current += 1;
  const paintToken = `${targetDataContextSig}:${chartDataPaintRevisionRef.current}`;
  const requestId = chartContextActivationRequestRevisionRef.current + 1;
  chartContextActivationRequestRevisionRef.current = requestId;

  // Remember what was on screen when the switch started, and the account it belongs to.
  const sourceDataContextSig = chartDataContextSigRef.current;
  const cacheNamespace = chartMarketDataCacheNamespace;

  // For a logged-in account the broker session must also stay the same until the WebView
  // answers.
  const brokerSessionScoped = !isPublicDemoMarket;

  // Runs when the WebView did not answer in time (or the message could not be sent): forget this
  // switch, remove the target from the cached list, and let the caller load the chart the normal
  // way.
  const commitFallback = () => {
    const pending = pendingChartContextActivationRef.current;

    // A newer switch replaced this one, or it was already settled: do nothing.
    if (!pending || pending.requestId !== requestId) {
      return;
    }

    pendingChartContextActivationRef.current = null;
    clearTimeout(pending.timeout);
    flushDeferredChartTapMenuClose();

    // If the full reload of the old chart was held back for this switch, release it again.
    if (
      deferredChartContextFullReplacementRef.current === pending.sourceDataContextSig
    ) {
      deferredChartContextFullReplacementRef.current = '';
    }

    paintedChartContextLruRef.current.delete(targetDataContextSig);

    // Only fall back while the user is still on the same chart setup.
    if (isChartContextActivationScopeCurrent(pending)) {
      commit(false);
    }
  };

  // Safety timer: no answer in time means the fallback runs.
  const timeout = setTimeout(commitFallback, CHART_CONTEXT_ACTIVATION_TIMEOUT_MS);

  // Store everything about this waiting switch, so the WebView's answer can be checked and
  // settled later.
  pendingChartContextActivationRef.current = {
    requestId,
    symbol: nextSymbol,
    timeframe: normalizedNextTimeframe,
    sourceDataContextSig,
    dataContextSig: targetDataContextSig,
    paintToken,
    generation: chartWebViewGeneration,
    visualShellSig: currentSig,
    cacheNamespace,
    brokerSessionScoped,
    displayDecimals: cachedContext.displayDecimals,
    timeout,
    commit,
  };

  try {
    // For another symbol, the old confirmed chart can no longer stand in for the new one.
    if (lastConfirmedChartSurfaceRef.current?.symbol !== nextSymbol) {
      lastConfirmedChartSurfaceRef.current = null;
    }

    // Run a small script inside the WebView. It shows the cached candles and answers with a
    // "context activated" message. If the WebView page has no such function (an older page), it
    // answers at once with "not found" (hit = false).
    const didInjectWarmSwitch = injectChartScript(`
        if (typeof window.activateCachedChartContext === 'function') {
          window.activateCachedChartContext(
            ${JSON.stringify(targetDataContextSig)},
            ${JSON.stringify(paintToken)},
            ${cachedContext.displayDecimals},
            ${requestId},
            ${preparedData ? JSON.stringify(preparedData) : 'null'}
          );
        } else if (
          window.ReactNativeWebView
          && typeof window.ReactNativeWebView.postMessage === 'function'
        ) {
          window.ReactNativeWebView.postMessage(JSON.stringify({
            type: 'CHART_CONTEXT_ACTIVATED',
            requestId: ${requestId},
            dataContextSig: ${JSON.stringify(targetDataContextSig)},
            paintToken: ${JSON.stringify(paintToken)},
            hit: false
          }));
        }
      `, { requireReady: false });
    if (!didInjectWarmSwitch) {
      commitFallback();
    }

    // Sending failed (for example the WebView was just closed): fall back right away.
  } catch (_activationInjectError) {
    commitFallback();
  }

  // The request was sent; the answer comes later through the WebView message handler.
  return true;
}, [
  chartCanvasReady,
  chartMarketDataCacheNamespace,
  chartWebViewGeneration,
  currentSig,
  displayDecimals,
  flushDeferredChartTapMenuClose,
  isChartContextActivationScopeCurrent,
  isPublicDemoMarket,
  webViewReady,
]);

// Publish the newest version through a ref (a box that keeps a value between redraws), so code
// written earlier in this screen can call it.
requestWarmChartContextActivationImplementationRef.current =
  requestWarmChartContextActivation;

// Reads a timeframe's candles that are already in memory, cleaned the same way as the normal
// path (including the closed-market rules), keeping only the newest ones the chart starts with.
// Used by the timeframe switch and by the background timeframe preload below.
const readChartTimeframeSwitchHistory = (nextSymbol: string, nextTimeframe: string) => {
  // The live candles engine only counts when it holds real history, not just live ticks.
  const engineCandles = liveCandlesEngine.getCandles(nextSymbol, nextTimeframe);
  const engineHasHistory = engineCandles.some(
    c => c.source === 'history' || c.source === 'rest' || c.closed === true,
  );

  // Public demo feed: read the demo query cache. Logged in: the engine's history, or else the
  // in-memory candle cache.
  const source = isPublicDemoMarket
    ? appQueryClient.getQueryData<ReturnType<typeof sanitizeCandlesForChart>>(
      getOrrnnDemoPublicCandleQueryKey(nextSymbol, nextTimeframe),
    ) ?? []
    : engineHasHistory ? engineCandles : candleMemoryCache.getCommittedHistory(nextSymbol, nextTimeframe);

  return sanitizeCandlesForChart(source, {
    timeframe: nextTimeframe,
    pruneSyntheticFlatLiveTail: shouldApplyClosedCandlePolicy,
    closedMarketSessionClose: shouldApplyClosedCandlePolicy ? closedCandlePolicySessionClose : undefined,
  }).slice(-INITIAL_HISTORY_LIMIT);
};

// Newest versions for the preload effect, which must not restart on every redraw.
const readChartTimeframeSwitchHistoryRef = useRef(readChartTimeframeSwitchHistory);
readChartTimeframeSwitchHistoryRef.current = readChartTimeframeSwitchHistory;
const buildMappedDataRef = useRef(buildMappedData);
buildMappedDataRef.current = buildMappedData;

// Smooth timeframe change on the same symbol (for example M1 to H1): the current chart stays on
// screen until the new timeframe's candles are ready, then the WebView swaps them in one step.
// Returns false when this is not possible, and the caller switches the normal way.
requestChartTimeframeTransitionRef.current = (nextSymbol, nextTimeframe) => {
  // Not possible when no chart is drawn yet, the symbol is different, the chart type is Renko
  // (its bricks do not depend on time), or the chart is not set up.
  if (
    !hasUsableRetainedChart || nextSymbol !== chartSymbol
    || chartType === 'renko' || !chartInitializedRef.current
  ) return false;

  // Remember the current setup, to detect later whether the user changed something meanwhile.
  const sourceContext = chartDataContextSig;
  const cacheNamespace = chartMarketDataCacheNamespace;
  const generation = chartWebViewGeneration;
  const shell = currentSig;

  // True while the screen is visible and nothing changed: same symbol/timeframe, account,
  // WebView instance, chart look and (when logged in) the same broker session.
  const isCurrent = () => (
    isScreenFocusedRef.current
    && sourceContext === chartDataContextSigRef.current
    && cacheNamespace === chartMarketDataCacheNamespaceRef.current
    && generation === chartWebViewGenerationRef.current
    && shell === chartVisualShellSigRef.current
    && (isPublicDemoMarket || captureActiveBrokerSession()?.session.cacheNamespace === cacheNamespace)
  );

  // Reads the target timeframe's candles that are already in memory.
  const readTargetHistory = () => readChartTimeframeSwitchHistory(nextSymbol, nextTimeframe);

  // Start the transition helper. Order of steps: first try the WebView's own cache; if that
  // misses, prepare the history (from memory, or download it) and send it with the switch;
  // finally commit the new timeframe as the selected one.
  timeframeTransition.request({
    isCurrent,

    // Step 1: the WebView may already have painted this timeframe before.
    activateCached: settle => requestWarmChartContextActivation(nextSymbol, nextTimeframe, settle),

    // Step 2: get the target candles. Download them only when memory has none, and drop the
    // result when the user moved on in the meantime.
    prepare: async () => {
      const cached = readTargetHistory();
      if (cached.length > 0) return cached;
      await prefetchChartSelectionHistory(nextSymbol, nextTimeframe);

      return isCurrent() ? readTargetHistory() : [];
    },

    // Step 3: send the prepared candles to the WebView inside the same switch message.
    activatePrepared: (history, settle) => history.length > 0
      && requestWarmChartContextActivation(nextSymbol, nextTimeframe, settle, buildMappedData(history)),

    // Last step: make the new symbol/timeframe the selected one (header, data requests).
    commit: activated => {
      // Cancel the activation before a timeout fallback commits normal state.
      // Late bridge replies must never override this or a newer picker tap.
      if (!activated) cancelPendingChartContextActivation();
      commitPreactivatedChartContext(nextSymbol, nextTimeframe);
    },
  });

  // The transition started; it finishes later.
  return true;
};

// Background preload of the other timeframes of this symbol, so a timeframe tap (radial menu or
// picker) is an instant swap inside the WebView instead of waiting for candles to download and
// be sent over. Once the current chart has painted and the phone is idle, each other timeframe's
// candles are made ready in memory (one download at a time, only when memory has none) and
// stored in the WebView's snapshot cache without being shown. The switch then finds them in its
// first step (activateCached), exactly like a timeframe that was already shown before. Any
// change of symbol, timeframe, account, WebView or chart look stops it. Orders use the same
// local bridge as these downloads, so the preload starts a few seconds after the chart settles
// and leaves a pause after each download.
const chartTimeframePreloadReady =
  isScreenFocused
  && webViewReady
  && chartCanvasReady
  && chartType !== 'renko'
  && lastPaintedChartDataContextSig === chartDataContextSig;

useEffect(() => {
  if (
    !chartTimeframePreloadReady ||
    !isAppForeground ||
    shouldConserveDeviceMemory() ||
    isLowBandwidthNetwork() ||
    isOfflineNetwork()
  ) {
    return undefined;
  }

  const symbol = chartSymbol;
  const cacheNamespace = chartMarketDataCacheNamespace;
  const generation = chartWebViewGeneration;
  const visualShellSig = currentSig;
  const decimals = displayDecimals;
  const currentTimeframe = normalizeTimeframe(chartTimeframe);
  const queue = timeframes
    .map((timeframe) => normalizeTimeframe(timeframe))
    .filter((timeframe, index, list) => (
      Boolean(timeframe) && timeframe !== currentTimeframe && list.indexOf(timeframe) === index
    ));
  // Cap eager background timeframe preloading so WebView memory stays low:
  // iOS caches up to 2 adjacent timeframes; Android caches at most 1 (0 when conserving memory).
  if (Platform.OS === 'ios' && queue.length > 2) {
    queue.length = 2;
  } else if (Platform.OS === 'android') {
    const androidPreloadCap = shouldConserveDeviceMemory() ? 0 : 1;
    if (queue.length > androidPreloadCap) {
      queue.length = androidPreloadCap;
    }
  } else if (queue.length > 2) {
    queue.length = 2;
  }
  if (queue.length === 0) {
    return undefined;
  }

  let cancelled = false;
  let cancelScheduled: (() => void) | null = null;
  const stillCurrent = () => (
    !cancelled
    && isScreenFocusedRef.current
    && chartMarketDataCacheNamespaceRef.current === cacheNamespace
    && chartWebViewGenerationRef.current === generation
    && chartVisualShellSigRef.current === visualShellSig
    && chartInitializedRef.current
    && isAppForegroundRef.current
    && Boolean(webViewRef.current)
  );

  const storeInWebView = (
    dataContextSig: string,
    history: ReturnType<typeof sanitizeCandlesForChart>,
  ) => {
    if (
      !injectChartScript(`
        if (typeof window.cacheChartContextSnapshot === 'function') {
          window.cacheChartContextSnapshot(
            ${JSON.stringify(dataContextSig)},
            ${decimals},
            ${JSON.stringify(buildMappedDataRef.current(history))}
          );
        }
      `)
    ) {
      return;
    }

    // Same bookkeeping as a painted context. If the WebView could not store it, the switch
    // gets a cache miss and simply loads the timeframe the normal way.
    const lru = paintedChartContextLruRef.current;
    lru.delete(dataContextSig);
    lru.set(dataContextSig, { generation, visualShellSig, displayDecimals: decimals });
    while (lru.size > CHART_PAINTED_CONTEXT_LRU_MAX) {
      const oldestKey = lru.keys().next().value as string | undefined;
      if (!oldestKey) break;
      lru.delete(oldestKey);
    }
    if (Platform.OS === 'ios') {
      while (lru.size > 4) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    } else if (Platform.OS === 'android') {
      while (lru.size > 2) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    } else {
      while (lru.size > 4) {
        const oldestKey = lru.keys().next().value as string | undefined;
        if (!oldestKey) break;
        lru.delete(oldestKey);
      }
    }
  };

  const scheduleNext = (delayMs: number) => {
    if (cancelled) return;
    cancelScheduled = scheduleIdleWork(preloadNext, { delayMs, timeoutMs: delayMs + 1500 });
  };

  function preloadNext() {
    cancelScheduled = null;
    if (!stillCurrent()) return;
    const timeframe = queue.shift();
    if (!timeframe) return;
    const dataContextSig = `${cacheNamespace}:${symbol}:${timeframe}`;

    // Already in the WebView for this WebView and chart look: nothing to do.
    const known = paintedChartContextLruRef.current.get(dataContextSig);
    if (known && known.generation === generation && known.visualShellSig === visualShellSig) {
      scheduleNext(0);
      return;
    }

    const inMemory = readChartTimeframeSwitchHistoryRef.current(symbol, timeframe);
    if (inMemory.length > 0) {
      storeInWebView(dataContextSig, inMemory);
      scheduleNext(120);
      return;
    }

    // Download it first (one at a time), then store it if nothing changed meanwhile.
    void prefetchChartSelectionHistory(symbol, timeframe)
      .catch(() => undefined)
      .then(() => {
        if (!stillCurrent()) return;
        const loaded = readChartTimeframeSwitchHistoryRef.current(symbol, timeframe);
        if (loaded.length > 0) {
          storeInWebView(dataContextSig, loaded);
        }

        scheduleNext(CHART_TIMEFRAME_PRELOAD_DOWNLOAD_GAP_MS);
      });
  }

  // Start after the chart settles, so its own first frames and requests come first.
  scheduleNext(CHART_TIMEFRAME_PRELOAD_START_DELAY_MS);

  return () => {
    cancelled = true;
    cancelScheduled?.();
    cancelScheduled = null;
  };
}, [
  chartMarketDataCacheNamespace,
  chartSymbol,
  chartTimeframe,
  chartTimeframePreloadReady,
  chartWebViewGeneration,
  currentSig,
  displayDecimals,
  isAppForeground,
]);

// Handles the WebView's "context activated" answer to a warm switch.
const settleChartContextActivation = useCallback((message: Record<string, unknown>) => {
  const pending = pendingChartContextActivationRef.current;

  // Read the answer's fields safely; a wrong type becomes "no match".
  const requestId = typeof message.requestId === 'number' ? message.requestId : -1;
  const dataContextSig =
    typeof message.dataContextSig === 'string' ? message.dataContextSig : '';
  const paintToken = typeof message.paintToken === 'string' ? message.paintToken : '';

  // The answer does not belong to the switch we are waiting for.
  if (
    !pending
    || requestId !== pending.requestId
    || dataContextSig !== pending.dataContextSig
    || paintToken !== pending.paintToken
  ) {
    // A late reply from a timed-out or superseded picker tap is never allowed
    // to commit selection state or grant visible-surface ownership.
    return;
  }

  // It matches: the switch is no longer waiting. Stop its timer and release any held-back
  // reload. A tap menu close held back for this switch joins this same update.
  pendingChartContextActivationRef.current = null;
  clearTimeout(pending.timeout);
  flushDeferredChartTapMenuClose();
  if (
    deferredChartContextFullReplacementRef.current === pending.sourceDataContextSig
  ) {
    deferredChartContextFullReplacementRef.current = '';
  }

  // The user changed something while we waited: ignore the answer.
  if (!isChartContextActivationScopeCurrent(pending)) {
    return;
  }

  // The WebView did not have the cached candles: forget the entry and let the caller load
  // normally.
  if (message.hit !== true) {
    paintedChartContextLruRef.current.delete(pending.dataContextSig);
    pending.commit(false);
    return;
  }

  // Success: mark the target as the newest painted context.
  const lru = paintedChartContextLruRef.current;
  lru.delete(pending.dataContextSig);
  lru.set(pending.dataContextSig, {
    generation: pending.generation,
    visualShellSig: pending.visualShellSig,
    displayDecimals: pending.displayDecimals,
  });

  // Remember that the WebView already shows this context, so the normal reload code does not
  // paint it a second time.
  preactivatedChartContextRef.current = {
    dataContextSig: pending.dataContextSig,
    paintToken: pending.paintToken,
    generation: pending.generation,
    visualShellSig: pending.visualShellSig,
  };

  // This symbol/timeframe is now the confirmed chart on screen.
  lastConfirmedChartSurfaceRef.current = {
    symbol: pending.symbol,
    timeframe: pending.timeframe,
    cacheNamespace: pending.cacheNamespace,
    generation: pending.generation,
    visualShellSig: pending.visualShellSig,
  };

  // Count the chart as painted for the new context (this removes the loading cover), then commit
  // the new selection.
  renderedDataContextSigRef.current = pending.dataContextSig;
  setHasPaintedChartOnce(true);
  setLastPaintedChartDataContextSig(pending.dataContextSig);
  pending.commit(true);

  // Draw the newest live price on the new chart right away.
  paintCanonicalLiveTickRef.current(true);
}, [flushDeferredChartTapMenuClose, isChartContextActivationScopeCurrent]);

// Speculatively pre-paints the Quotes ActionSheet target symbol inside the hidden
// Chart WebView as soon as committed real backend history is in RAM and the canvas
// is initialized. Never fabricates candles, never uses stale quotes, and restores
// the active chart context cleanly if the ActionSheet is dismissed without opening Chart.
const tryPrepaintHiddenQuotesPreview = useCallback(() => {
  if (
    isScreenFocusedRef.current
    || !isAppForegroundRef.current
    || !webViewReadyRef.current
    || !chartInitializedRef.current
    || !chartCanvasReadyRef.current
    || !webViewRef.current
    || chartTypeRef.current === 'renko'
    || pendingChartContextActivationRef.current
  ) {
    return;
  }

  const cacheNamespace = chartMarketDataCacheNamespaceRef.current;
  if (!cacheNamespace) {
    return;
  }

  const req = getChartSurfacePrewarmRequest();
  if (!req || !req.symbol || !req.timeframe) {
    return;
  }

  const targetSymbol = req.rawSymbol || req.symbol;
  const targetTimeframe = normalizeTimeframe(req.timeframe);
  const targetDataContextSig = `${cacheNamespace}:${targetSymbol}:${targetTimeframe}`;

  if (targetDataContextSig === chartDataContextSigRef.current) {
    if (
      !hasUsableRetainedChartRef.current
      || renderedDataContextSigRef.current !== chartDataContextSigRef.current
    ) {
      const sameCtxRaw = isPublicDemoMarketRef.current
        ? appQueryClient.getQueryData<ReturnType<typeof sanitizeCandlesForChart>>(
          getOrrnnDemoPublicCandleQueryKey(targetSymbol, targetTimeframe),
        ) ?? EMPTY_DISPLAY_CANDLES
        : isLoggedInRef.current && Boolean(activeChartSessionCacheNamespaceRef.current)
          ? candleMemoryCache.getCommittedHistory(targetSymbol, targetTimeframe)
          : EMPTY_DISPLAY_CANDLES;
      if (sameCtxRaw.length > 0) {
        setChartPrefetchPaintRevision((revision) => revision + 1);
      }
    }
    return;
  }

  const generation = chartWebViewGenerationRef.current;
  const visualShellSig = chartVisualShellSigRef.current;
  const existing = hiddenQuotesPreviewRef.current;
  if (
    existing
    && existing.dataContextSig === targetDataContextSig
    && existing.generation === generation
    && existing.visualShellSig === visualShellSig
    && existing.cacheNamespace === cacheNamespace
  ) {
    return;
  }

  const rawCached = isPublicDemoMarketRef.current
    ? appQueryClient.getQueryData<ReturnType<typeof sanitizeCandlesForChart>>(
      getOrrnnDemoPublicCandleQueryKey(targetSymbol, targetTimeframe),
    ) ?? EMPTY_DISPLAY_CANDLES
    : isLoggedInRef.current && Boolean(activeChartSessionCacheNamespaceRef.current)
      ? candleMemoryCache.getCommittedHistory(targetSymbol, targetTimeframe)
      : EMPTY_DISPLAY_CANDLES;

  if (rawCached.length === 0) {
    return;
  }

  const targetCandles = sanitizeCandlesForChart(rawCached, {
    timeframe: targetTimeframe,
  }).slice(-INITIAL_HISTORY_LIMIT);

  if (targetCandles.length === 0) {
    return;
  }

  const mapped = buildMappedDataRef.current(targetCandles);
  if (mapped.length === 0) {
    return;
  }

  const lastCandle = targetCandles[targetCandles.length - 1] ?? null;
  const liveSnapshot = getCurrentLiveQuoteSnapshot(targetSymbol);
  const hasFreshLiveSnapshot =
    Boolean(liveSnapshot)
    && liveSnapshot?.stale !== true
    && hasLiveQuoteFeedData(liveSnapshot);

  const targetDisplayDecimals = resolveChartDisplayDecimals({
    liveQuoteDigits: liveSnapshot?.digits,
    liveQuoteDigitsFromBackend:
      hasFreshLiveSnapshot
      && liveSnapshot?.digitsSource === 'backend'
      && lastCandle !== null
      && typeof liveSnapshot?.bid === 'number'
      && isPriceCoherentWithCandle(lastCandle, liveSnapshot.bid),
    liveQuotePoint: liveSnapshot?.point,
    liveQuoteTickSize: liveSnapshot?.tickSize,
    liveQuoteBid: hasFreshLiveSnapshot ? liveSnapshot?.bid : undefined,
    liveQuoteAsk: hasFreshLiveSnapshot ? liveSnapshot?.ask : undefined,
    liveQuoteLast: hasFreshLiveSnapshot ? liveSnapshot?.close : undefined,
    candlePrices: lastCandle
      ? [lastCandle.open, lastCandle.high, lastCandle.low, lastCandle.close]
      : [],
  });

  const previewLivePrice = showLivePriceLineRef.current && lastCandle
    ? (hasFreshLiveSnapshot
        && typeof liveSnapshot?.bid === 'number'
        && Number.isFinite(liveSnapshot.bid)
        && liveSnapshot.bid > 0
        && isPriceCoherentWithCandle(lastCandle, liveSnapshot.bid)
      ? liveSnapshot.bid
      : Number.isFinite(lastCandle.close)
        ? lastCandle.close
        : null)
    : null;

  if (existing?.timeout) {
    clearTimeout(existing.timeout);
  }

  const requestId = -(hiddenQuotesPreviewSeqRef.current++);
  const paintToken = `quotes-preview:${requestId}:${targetDataContextSig}`;
  const previewLiveRevision = livePaintRevisionRef.current + 1;

  const timeout = setTimeout(() => {
    if (hiddenQuotesPreviewRef.current?.requestId === requestId && !hiddenQuotesPreviewRef.current.settled) {
      hiddenQuotesPreviewRef.current = null;
    }
  }, 2500);

  hiddenQuotesPreviewRef.current = {
    requestId,
    symbol: targetSymbol,
    timeframe: targetTimeframe,
    sourceDataContextSig: chartDataContextSigRef.current,
    dataContextSig: targetDataContextSig,
    paintToken,
    generation,
    visualShellSig,
    cacheNamespace,
    displayDecimals: targetDisplayDecimals,
    candles: targetCandles,
    seriesSnapshot: buildChartSeriesSnapshot(targetCandles),
    settled: false,
    timeout,
  };

  try {
    const didInjectPreview = injectChartScript(`
      if (typeof window.restoreHiddenAndroidChartCanvases === 'function') {
        window.restoreHiddenAndroidChartCanvases();
      }
      if (typeof window.activateCachedChartContext === 'function') {
        window.activateCachedChartContext(
          ${JSON.stringify(targetDataContextSig)},
          ${JSON.stringify(paintToken)},
          ${targetDisplayDecimals},
          ${requestId},
          ${JSON.stringify(mapped)}
        );
        if (typeof setLivePriceLineForContext === 'function') {
          setLivePriceLineForContext(
            ${previewLivePrice ?? 'null'},
            ${JSON.stringify(targetDataContextSig)},
            ${previewLiveRevision}
          );
        }
      }
    `);
    if (!didInjectPreview) {
      clearTimeout(timeout);
      if (hiddenQuotesPreviewRef.current?.requestId === requestId) {
        hiddenQuotesPreviewRef.current = null;
      }
      return;
    }
    livePaintRevisionRef.current = previewLiveRevision;
  } catch (_hiddenPreviewInjectErr) {
    clearTimeout(timeout);
    if (hiddenQuotesPreviewRef.current?.requestId === requestId) {
      hiddenQuotesPreviewRef.current = null;
    }
  }
}, []);

const restoreHiddenQuotesPreview = useCallback(() => {
  const preview = hiddenQuotesPreviewRef.current;
  if (!preview) {
    return;
  }
  if (preview.timeout) {
    clearTimeout(preview.timeout);
  }
  hiddenQuotesPreviewRef.current = null;

  if (preactivatedChartContextRef.current.dataContextSig === preview.dataContextSig) {
    preactivatedChartContextRef.current = {
      dataContextSig: '',
      paintToken: '',
      generation: -1,
      visualShellSig: '',
    };
  }

  // If Chart already switched to the previewed symbol, nothing to roll back.
  if (chartDataContextSigRef.current === preview.dataContextSig) {
    return;
  }

  const webViewHadPreview =
    renderedDataContextSigRef.current === preview.dataContextSig
    || preview.settled;

  if (webViewHadPreview) {
    renderedDataContextSigRef.current = '';
    renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    setLastPaintedChartDataContextSig((prev) => (prev === preview.dataContextSig ? '' : prev));
    if (webViewReadyRef.current && chartInitializedRef.current && chartCanvasReadyRef.current) {
      setChartContextReplacementReplayRevision((revision) => revision + 1);
    }
  }
}, []);

tryPrepaintHiddenQuotesPreviewRef.current = tryPrepaintHiddenQuotesPreview;
restoreHiddenQuotesPreviewRef.current = restoreHiddenQuotesPreview;

const settleHiddenQuotesPreviewActivation = useCallback((message: Record<string, unknown>): boolean => {
  const requestId = typeof message.requestId === 'number' ? message.requestId : 0;
  if (requestId >= 0) {
    return false;
  }

  const pending = hiddenQuotesPreviewRef.current;
  const dataContextSig = typeof message.dataContextSig === 'string' ? message.dataContextSig : '';
  const paintToken = typeof message.paintToken === 'string' ? message.paintToken : '';

  if (
    !pending
    || requestId !== pending.requestId
    || dataContextSig !== pending.dataContextSig
    || paintToken !== pending.paintToken
  ) {
    return true;
  }

  if (pending.timeout) {
    clearTimeout(pending.timeout);
    pending.timeout = null;
  }

  const scopeMatches =
    pending.generation === chartWebViewGenerationRef.current
    && pending.visualShellSig === chartVisualShellSigRef.current
    && pending.cacheNamespace === chartMarketDataCacheNamespaceRef.current;

  if (!scopeMatches || message.hit !== true) {
    hiddenQuotesPreviewRef.current = null;
    return true;
  }

  const lru = paintedChartContextLruRef.current;
  lru.delete(pending.dataContextSig);
  lru.set(pending.dataContextSig, {
    generation: pending.generation,
    visualShellSig: pending.visualShellSig,
    displayDecimals: pending.displayDecimals,
  });
  while (lru.size > CHART_PAINTED_CONTEXT_LRU_MAX) {
    const oldestKey = lru.keys().next().value as string | undefined;
    if (!oldestKey) break;
    lru.delete(oldestKey);
  }

  preactivatedChartContextRef.current = {
    dataContextSig: pending.dataContextSig,
    paintToken: pending.paintToken,
    generation: pending.generation,
    visualShellSig: pending.visualShellSig,
  };
  renderedDataContextSigRef.current = pending.dataContextSig;
  renderedSeriesSnapshotRef.current = pending.seriesSnapshot;
  candlesRefContextSigRef.current = pending.dataContextSig;
  candlesRef.current = pending.candles;
  pending.settled = true;

  // Fast-tap handoff: if the user already tapped "Chart" while the hidden
  // WebView activation was in flight, promote it to confirmed painted right away.
  if (chartDataContextSigRef.current === pending.dataContextSig) {
    hiddenQuotesPreviewRef.current = null;
    lastConfirmedChartSurfaceRef.current = {
      symbol: pending.symbol,
      timeframe: pending.timeframe,
      cacheNamespace: pending.cacheNamespace,
      generation: pending.generation,
      visualShellSig: pending.visualShellSig,
    };
    setHasPaintedChartOnce(true);
    setLastPaintedChartDataContextSig(pending.dataContextSig);
    setLastPaintedChartDataContextEpoch(chartDataContextEpochRef.current.epoch);
    paintCanonicalLiveTickRef.current(true);
  }

  return true;
}, []);

// Adopt a pre-painted Quotes ActionSheet preview when Chart commits that symbol,
// or roll it back immediately if Chart gains focus for a different symbol.
useEffect(() => {
  const preview = hiddenQuotesPreviewRef.current;
  if (!preview) {
    return;
  }

  if (preview.dataContextSig === chartDataContextSig) {
    if (preview.settled) {
      if (preview.timeout) {
        clearTimeout(preview.timeout);
      }
      hiddenQuotesPreviewRef.current = null;
      lastConfirmedChartSurfaceRef.current = {
        symbol: preview.symbol,
        timeframe: preview.timeframe,
        cacheNamespace: preview.cacheNamespace,
        generation: preview.generation,
        visualShellSig: preview.visualShellSig,
      };
      setHasPaintedChartOnce(true);
      setLastPaintedChartDataContextSig(chartDataContextSig);
      setLastPaintedChartDataContextEpoch(chartDataContextEpochRef.current.epoch);
      paintCanonicalLiveTickRef.current(true);
    }
    return;
  }

  if (isScreenFocused) {
    restoreHiddenQuotesPreview();
  }
}, [chartDataContextSig, isScreenFocused, restoreHiddenQuotesPreview]);

// A new WebView instance or a new chart type/colors makes every cached chart useless: clear the
// list and cancel any waiting switch.
useEffect(() => {
  paintedChartContextLruRef.current.clear();
  cancelPendingChartContextActivation();
  if (hiddenQuotesPreviewRef.current?.timeout) {
    clearTimeout(hiddenQuotesPreviewRef.current.timeout);
  }
  hiddenQuotesPreviewRef.current = null;
}, [
  cancelPendingChartContextActivation,
  chartWebViewGeneration,
  currentSig,
]);

// Timing diagnostics: when a new set of candles arrives, note the time. When the WebView later
// confirms the paint, the delay from "data ready" to "drawn" is measured from this time.
useEffect(() => {
  const lastCandle = sanitizedCandles[sanitizedCandles.length - 1];

  // No candles: nothing to time.
  if (!lastCandle) {
    chartCandleFrontendPaintRef.current = null;
    return;
  }

  // A short text that identifies this exact candle set (context, chart look, count and the last
  // candle's prices).
  const signature = `${chartDataContextSig}:${currentSig}:${sanitizedCandles.length}:${lastCandle.time}:${lastCandle.open}:${lastCandle.high}:${lastCandle.low}:${lastCandle.close}`;

  // Same candles as before: keep the first arrival time.
  if (chartCandleFrontendPaintRef.current?.signature === signature) {
    return;
  }

  // New candles: start the clock now.
  chartCandleFrontendPaintRef.current = {
    availableAt: Date.now(),
    length: sanitizedCandles.length,
    signature,
  };
}, [chartDataContextSig, currentSig, sanitizedCandles]);

// Runs when the chart type or series colors change. The chart in the WebView must then be built
// again, so every "already built / already painted" record is reset and the next data push runs
// a full init.
useEffect(() => {
  // Only when the look really differs from the one the chart was last built with.
  // Config changed — previous CHART_READY is stale.
  if (lastInitSigRef.current !== currentSig) {
    // Whose price lines to remove: the context on screen, or else the one last sent for init.
    const renderedContextToClear =
      renderedDataContextSigRef.current || lastInitDispatchRef.current.dataContextSig;

    // Mark the chart as not built, and forget the last init request and any paint waiting for a
    // reply.
    chartInitializedRef.current = false;
    lastInitAttemptSigRef.current = '';
    lastInitDispatchRef.current = {
      signature: '',
      configSig: '',
      dataContextSig: '',
      dataContextEpoch: -1,
      at: 0,
    };

    pendingChartDataPaintRef.current = {
      token: '',
      dataContextSig: '',
      confirmsUsableChart: false,
      retryScript: '',
      startedAt: 0,
      ackRetryCount: 0,
      lastAckRetryAt: 0,
    };

    // Forget which candles the WebView holds, so the next update sends the full series.
    renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    renderedSeriesTailBaseRef.current.canonicalCandles = null;
    renderedRenkoSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    renderedDataContextSigRef.current = '';
    lastInjectedLiveQuoteSignatureRef.current = '';
    historylessBootstrapViewportRef.current = EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT;

    // Remove old live price lines, hide the chart until it is ready again, and forget the plot
    // size and the visible price range.
    clearRenderedMarketPriceLines(renderedContextToClear);
    setChartCanvasReady(false);
    setChartPlotArea(null);
    chartVisiblePriceRangeRef.current = null;
  }
}, [clearRenderedMarketPriceLines, currentSig]);

// Runs when the account, symbol or timeframe changes: reset the paint state for the new context.
useEffect(() => {
  // A warm switch may already have painted exactly this context; then it stays "painted" and
  // keeps its price lines.
  const preactivatedMatch =
    preactivatedChartContextRef.current.dataContextSig === chartDataContextSig;
  const renderedContextToClear =
    renderedDataContextSigRef.current || lastInitDispatchRef.current.dataContextSig;

  // Otherwise remove the old context's price lines; the new chart must be painted first.
  if (!preactivatedMatch) {
    clearRenderedMarketPriceLines(renderedContextToClear);
  }

  renderedDataContextSigRef.current = preactivatedMatch ? chartDataContextSig : '';

  // No paint is waiting for a reply any more.
  pendingChartDataPaintRef.current = {
    token: '',
    dataContextSig: '',
    confirmsUsableChart: false,
    retryScript: '',
    startedAt: 0,
    ackRetryCount: 0,
    lastAckRetryAt: 0,
  };

  // Start the forming live candle again from nothing, and clear the live open/high/low/close
  // values shown in the chart header.
  chartLiveTickAccumulatorRef.current = null;
  publishChartLiveOhlc(null);

  // Forget which drawings were last sent, so the new symbol's drawings are sent again. Also
  // forget the visible price range.
  lastInjectedDrawingSyncRef.current = { signature: '', epoch: -1 };
  lastWebViewDrawingSignatureRef.current = '';
  lastInjectedOverlayLabelKeyRef.current = '';
  chartVisiblePriceRangeRef.current = null;
  chartErrorRecoveryRetryRef.current = { contextKey: chartDataContextSig, count: 0 };
}, [chartDataContextSig, clearRenderedMarketPriceLines, publishChartLiveOhlc]);

const lastCountdownRuntimeActiveRef = useRef(false);

// Keeps the countdown to the next candle (shown under the live price) in step with the selected
// timeframe, and turns it on or off.
// The retained WebView intentionally survives symbol/timeframe switches.
// Push the selected timeframe through a strict bridge setter so a normal
// candle countdown cannot keep an old interval. Renko is price-driven, not
// time-driven, so it deliberately has no expiry time below the live price.
useEffect(() => {
  // WebView page not loaded yet, app is backgrounded, or chart has stayed hidden: nothing to send.
  if (!webViewRef.current || !webViewReady || !isAppForegroundRef.current) {
    return;
  }
  if (!chartRuntimeActive && !lastCountdownRuntimeActiveRef.current) {
    return;
  }
  lastCountdownRuntimeActiveRef.current = chartRuntimeActive;

  // Tell the WebView the timeframe; whether the countdown is shown (live price line on, not
  // Renko); and whether it ticks (chart in use, market open, a live price is known).
  injectChartScript(`
      if (typeof setCandleCountdownTimeframe === 'function') {
        setCandleCountdownTimeframe(
          ${JSON.stringify(chartTimeframe)},
          ${JSON.stringify(chartDataContextSig)}
        );
      }
      if (typeof setCandleCountdownActive === 'function') {
        setCandleCountdownActive(${chartDisplay.showLivePriceLine && chartType !== 'renko'});
      }
      if (typeof setCandleCountdownLiveDataActive === 'function') {
        setCandleCountdownLiveDataActive(${chartRuntimeActive && chartDisplay.showLivePriceLine && !isChartMarketClosed && hasLiveChartQuote && chartType !== 'renko'});
      }
    `);
}, [
  chartDataContextSig,
  chartDisplay.showLivePriceLine,
  chartRuntimeActive,
  chartTimeframe,
  chartType,
  chartWebViewGeneration,
  hasLiveChartQuote,
  injectChartScript,
  isAppForeground,
  isChartMarketClosed,
  webViewReady,
]);

// Tells the WebView to pause or resume its timers. "Active" only while the chart screen is in
// use and the app is in the foreground. AppState is React Native's report of foreground
// ("active") or background.
// Retain the chart document and live data, but stop its housekeeping clocks
// when another screen is visible or the app is in the background.
useEffect(() => {
  const webView = webViewRef.current;
  if (!webView || !webViewReady) return;
  let disposed = false;

  // Send the active/paused flag to the WebView; do nothing after cleanup.
  const syncRuntime = (state: AppStateStatus, isInitialSync = false) => {
    if (disposed) return;
    if (!isInitialSync && Platform.OS === 'ios' && state === 'inactive') return;
    // On true background (both iOS and Android), skip WebView bridge IPC during
    // pause/suspension: ChartWebViewHtml's native visibilitychange/pagehide
    // handlers already pause timers and trim memory with zero UI-thread stall.
    if (state === 'background') return;
    const foregroundState =
      state == null ||
      state === 'active' ||
      (Platform.OS === 'ios' && state === 'inactive');
    const active = chartRuntimeActive && foregroundState;
    injectChartScript(`
        if (typeof setChartRuntimeActive === 'function') setChartRuntimeActive(${active});
      `);
  };

  // Send it now, and again every time the app goes to the background or comes back.
  syncRuntime(AppState.currentState, true);
  const subscription = AppState.addEventListener('change', (nextState) => syncRuntime(nextState, false));

  // Cleanup (chart hidden or WebView replaced): stop listening and pause the WebView's timers.
  return () => {
    disposed = true;
    subscription.remove();
    injectChartScript(`
        if (typeof setChartRuntimeActive === 'function') setChartRuntimeActive(false);
      `);
  };
}, [chartRuntimeActive, chartWebViewGeneration, injectChartScript, webViewReady]);

// Builds the whole chart in the WebView with one initChart call: options, chart type, all
// candles, price decimals and the volume pane flag. With force = true it is sent even if the
// same init was just sent.
// Core init function — safe to call repeatedly.
// The WebView's initChart tears down any existing chart and rebuilds.
const sendInit = useCallback((force: boolean = false) => {
  // WebView page not loaded yet: wait for its "ready" message.
  if (!webViewRef.current || (!webViewReady && !webViewReadyRef.current)) return;
  if (!isAppForegroundRef.current) return;

  // The chart is already built with this look: live candle updates do the rest.
  // Once the current chart config is already live, incremental candle sync
  // handles backend candle updates. Avoid re-mapping the full merged series on
  // every tick just to discover init is already current.
  if (currentSig === lastInitSigRef.current && chartInitializedRef.current) return;

  // Read the current candles (the forming candle is updated from the newest live price) and keep
  // a copy.
  const { projection, hasHistoryCandles } = readCurrentProjectedChartCandles();
  const data = projection.candles;
  retainCurrentChartCandles(data);

  // A key for this init: context number, context, chart look and a short summary of the candles.
  // The same key means exactly the same init.
  const initSnapshot = buildChartSeriesSnapshot(data);
  const initAttemptSig = buildChartInitSignature(
    chartDataContextEpoch,
    `${chartDataContextSig}:${currentSig}:${getChartSnapshotSignature(initSnapshot)}`,
  );

  // True when an init for the same setup was sent a moment ago and is not confirmed yet. An
  // earlier init made from live prices only (no history yet) does not block the first init with
  // real history.
  const now = Date.now();
  const recentInitInFlight =
    !chartInitializedRef.current &&
    !(hasHistoryCandles && historylessBootstrapViewportRef.current.contextKey === chartDataContextSig) && lastInitDispatchRef.current.configSig === currentSig &&
    lastInitDispatchRef.current.dataContextSig === chartDataContextSig &&
    lastInitDispatchRef.current.dataContextEpoch === chartDataContextEpoch &&
    now - lastInitDispatchRef.current.at < CHART_INIT_RETRY_MIN_MS;

  // Do not send another init so soon, unless forced.
  if (!force && recentInitInFlight) return;

  // Exactly this init was already sent: skip it.
  if (!force && initAttemptSig === lastInitAttemptSigRef.current) return;

  // Turn the candles into the shape the chart library wants for the chosen chart type.
  const mapped = data.length > 0 ? buildMappedData(data) : [];

  // A price range the user set by dragging the price axis; it is put back after the rebuild.
  const retainedManualPriceScale = chartManualPriceScaleRef.current;

  // The script for the WebView: set the broker's price step, build the chart, put back the
  // user's price range, and draw the period separators (dotted lines between periods such as
  // days).
  const js = `
      var retainedManualPriceScale = ${JSON.stringify(retainedManualPriceScale)};
      if(typeof setBrokerPriceStep === 'function') setBrokerPriceStep(${JSON.stringify(chartProtectionTickSize ?? 0)});
      initChart(${JSON.stringify(chartOptions)}, ${JSON.stringify(chartType)}, ${JSON.stringify(mapped)}, ${displayDecimals}, ${showChartVolumePane}, ${JSON.stringify(initAttemptSig)}, ${JSON.stringify(currentSig)}, ${JSON.stringify(chartDataContextSig)});
      if (retainedManualPriceScale && typeof window.__rtx5RestoreManualPriceScale === 'function') {
        window.__rtx5RestoreManualPriceScale(retainedManualPriceScale);
      }
      if (typeof setPeriodSeparators === 'function') {
        setPeriodSeparators(${JSON.stringify(periodSeparatorPayload)}, ${JSON.stringify(periodSeparatorOptions)});
      }
      true;
    `;

  try {
    // Send the script to the WebView.
    if (!injectChartScript(js, { requireReady: false })) return;

    // The chart was built from live prices only (no history yet). Remember it, so the later init
    // with real history is not blocked and the view can be adjusted when history arrives.
    if (!hasHistoryCandles && initSnapshot.length > 0) {
      historylessBootstrapViewportRef.current = {
        contextKey: chartDataContextSig,
        snapshot: initSnapshot,
      };
    }

    // Remember what was sent and when, for the repeat checks above.
    lastInitAttemptSigRef.current = initAttemptSig;
    lastInitDispatchRef.current = {
      signature: initAttemptSig,
      configSig: currentSig,
      dataContextSig: chartDataContextSig,
      dataContextEpoch: chartDataContextEpoch,
      at: now,
    };
  } catch (_e) { /* WebView may have been disposed */ }
}, [webViewReady, isAppForeground, currentSig, chartDataContextSig, chartDataContextEpoch, chartOptions, chartType, displayDecimals, buildMappedData, readCurrentProjectedChartCandles, retainCurrentChartCandles, showChartVolumePane, periodSeparatorOptions, periodSeparatorPayload]);

const sendInitRef = useRef(sendInit);
sendInitRef.current = sendInit;

// Send the init whenever the candles or the chart setup change; sendInit skips repeats by
// itself.
// Effect 1 — request initChart whenever data or config changes.
useEffect(() => {
  if (!isAppForegroundRef.current) return;
  sendInit();
}, [readRenderableCanonicalCandles, sanitizedCandles, sendInit]);

// Re-attempt initChart when a Quotes ActionSheet prefetch finishes landing real backend
// candles while the hidden WebView is still empty.
useEffect(() => {
  if (chartPrefetchPaintRevision === 0 || !isAppForegroundRef.current) return;
  sendInit();
}, [chartPrefetchPaintRevision, sendInit]);

// Send the number of price decimals (for example 5 for EURUSD, 2 for XAUUSD) when it changes or
// when the chart was rebuilt.
useEffect(() => {
  // Chart not active/built yet or app is backgrounded: the init already carries the decimals.
  if (!chartRuntimeActive || !webViewRef.current || !chartInitializedRef.current || !chartCanvasReady || !isAppForegroundRef.current) {
    return;
  }

  injectChartScript(`
      if (typeof setDisplayDecimals === 'function') {
        setDisplayDecimals(${displayDecimals});
      }
    `);
}, [chartCanvasReady, chartReadyEpoch, chartRuntimeActive, displayDecimals, injectChartScript, isAppForeground]);

// Instantly update the built-in volume layer (tick / real volumes) without
// re-fetching candle history or rebuilding the chart.
useEffect(() => {
  // Chart not active/built yet or app is backgrounded: initChart already carries the initial volumeConfig.
  if (!chartRuntimeActive || !webViewRef.current || !webViewReady || !chartInitializedRef.current || !chartCanvasReady || !isAppForegroundRef.current) {
    return;
  }

  const nextVolumeConfig = {
    showTickVolumes,
    showRealVolumes,
  };

  injectChartScript(`
      if (typeof setChartVolumeConfig === 'function') {
        setChartVolumeConfig(${JSON.stringify(nextVolumeConfig)});
      } else if (typeof setVolumePaneVisible === 'function') {
        setVolumePaneVisible(${showChartVolumePane});
      }
    `);
}, [chartCanvasReady, chartReadyEpoch, chartRuntimeActive, isAppForeground, showChartVolumePane, showRealVolumes, showTickVolumes, webViewReady]);

// Live price painter (see the important note below). It listens to live prices ("quotes") and
// live candle changes for the selected symbol, and sends the forming candle and the live Bid
// line to the WebView together in one message. Bid = the sell price; the chart is drawn from Bid
// prices.
/**
 * IMPORTANT LIVE-CANDLE / LIVE-PRICE-LINE CONTRACT — DO NOT CHANGE, REMOVE,
 * SPLIT, OR DELAY THIS BLOCK WITHOUT RE-VERIFYING BOTH ITEMS TOGETHER.
 *
 * Every accepted live Bid received from the backend is first applied to the
 * forming candle's close. That same accepted close is then sent as the ONE
 * right-side live Bid line in the same revision. Therefore, when the backend
 * Bid moves up or down, the forming candle and its live price line must move
 * up or down together—neither one is allowed to update independently.
 *
 * This is the shared broker-neutral path for authenticated brokers, the
 * logged-out public feed, and future brokers that use the standard quote
 * transport. Separating the candle update from the line update can restore
 * the old frozen or mismatched live-price-line problem.
 */
useEffect(() => {
  // Do nothing while market data is not allowed (for example during login), the chart surface is
  // not mounted yet, or a logged-in user has no active broker session yet. The public demo feed
  // (logged out) needs no session.
  if (
    !marketDemandAllowed ||
    !chartRuntimeActive ||
    !chartSurfaceReady ||
    !isAppForeground ||
    replayBridge.isReplayDataFrozen ||
    (!isPublicDemoMarket && (!isLoggedIn || !activeChartSessionCacheNamespace))
  ) {
    return;
  }

  // Paint planning state. Many prices can arrive every second, so paints are grouped: only the
  // newest state is painted, at most about once per screen frame.
  let livePaintFrame: number | null = null;
  let livePaintTimer: ReturnType<typeof setTimeout> | null = null;
  let livePaintPending = false;
  let pendingAllowUnchangedSnapshot = false;
  let disposed = false;

  // Cancels a planned paint (both the next-frame request and the backup timer).
  const cancelLivePaintSchedule = () => {
    if (livePaintFrame !== null) {
      try {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(livePaintFrame);
        }
      } catch (_e) {
        /* already fired */
      }

      livePaintFrame = null;
    }

    if (livePaintTimer !== null) {
      clearTimeout(livePaintTimer);
      livePaintTimer = null;
    }
  };

  // Start from the newest live price already known for this symbol, when it is newer than the
  // kept one.
  const cachedExactQuote = captureExactChartQuote(
    chartTradeDisplayQuoteScopeKey,
    getCurrentLiveQuoteSnapshot(chartSymbol) as ExactChartQuoteInput | undefined,
  );

  if (cachedExactQuote) {
    retainedChartTradeDisplayQuoteRef.current = selectNewestExactChartQuote(
      retainedChartTradeDisplayQuoteRef.current,
      cachedExactQuote,
    );
  }

  // Paints the forming candle and the live Bid line in one step. With allowUnchangedSnapshot =
  // true it also paints when the candles did not change (for example after returning to the
  // screen). Returns true only when it actually injected updateLiveTick into the WebView.
  const paintCanonicalLiveTick = (allowUnchangedSnapshot = false) => {
    // Never pile up injectJavaScript IPC calls into a suspended background WebView.
    if (!isAppForegroundRef.current || AppState.currentState === 'background') {
      return false;
    }

    // Read the current candles from the main candle store and the newest checked live price.
    const canonicalCandles = readRenderableCanonicalCandles();
    const hasCanonicalHistoryCandles = resolveHasCanonicalHistoryCandles();
    const exactQuote = readExactChartQuoteForScope(
      chartTradeDisplayQuoteScopeKey,
      retainedChartTradeDisplayQuoteRef.current,
    );

    // Market closed: there is no forming live candle. Otherwise apply the live Bid to the
    // forming candle.
    if (isChartMarketClosed) {
      chartLiveTickAccumulatorRef.current = null;
      publishChartLiveOhlc(null);
    } else if (exactQuote) {
      accumulateCurrentChartBid(exactQuote, canonicalCandles);
    }

    // The candles with the last one replaced by the live-updated forming candle.
    const projection = projectChartLiveTickCandles(
      canonicalCandles,
      chartLiveTickAccumulatorRef.current,
      chartDataContextSig,
    );

    const renderableCandles = projection.candles;

    // Nothing to draw yet.
    if (renderableCandles.length === 0) {
      return false;
    }

    // Keep a copy of what is about to be shown.
    retainCurrentChartCandles(renderableCandles);

    // Do not paint before the chart is built and visible, or while the WebView still shows
    // another symbol or timeframe (the full-data code below must paint that first).
    if (
      !webViewRef.current ||
      !chartInitializedRef.current ||
      !chartCanvasReady ||
      renderedDataContextSigRef.current !== chartDataContextSig
    ) {
      return false;
    }

    // Compare with what the WebView already holds, to choose between a small update and a full
    // reload. For steady non-Renko forming-bar ticks where the canonical array & prefix are
    // unchanged, compute the single tail signature in O(1) instead of rebuilding a full tail slice.
    const previousSnapshot = renderedSeriesSnapshotRef.current;
    const tailBase = renderedSeriesTailBaseRef.current;
    const renderableLength = renderableCandles.length;
    const renderableFirst = renderableCandles[0];
    const renderableLast = renderableCandles[renderableLength - 1];
    const renderablePrevLast = renderableLength >= 2 ? renderableCandles[renderableLength - 2] : undefined;

    const canUseIncrementalTailFastPath =
      chartType !== 'renko' &&
      previousSnapshot.length > 0 &&
      renderableLength === previousSnapshot.length &&
      renderableFirst?.time === previousSnapshot.firstTime &&
      renderableLast?.time === previousSnapshot.lastTime &&
      tailBase.canonicalCandles === canonicalCandles &&
      tailBase.length === renderableLength &&
      tailBase.firstTime === previousSnapshot.firstTime &&
      tailBase.lastTime === previousSnapshot.lastTime &&
      tailBase.previousLastCandle === renderablePrevLast;

    let nextSnapshot: ReturnType<typeof buildChartSeriesSnapshot>;
    let fastUpdateMode: ReturnType<typeof getChartSeriesUpdateMode> | null = null;
    if (canUseIncrementalTailFastPath && renderableLast) {
      const nextLastSignature = buildSingleCandleSignature(renderableLast);
      nextSnapshot = {
        length: previousSnapshot.length,
        firstTime: previousSnapshot.firstTime,
        lastTime: previousSnapshot.lastTime,
        lastSignature: nextLastSignature,
        previousLastSignature: previousSnapshot.previousLastSignature,
        tailWithoutLastSignature: previousSnapshot.tailWithoutLastSignature,
      };
      fastUpdateMode =
        nextLastSignature === previousSnapshot.lastSignature ? 'noop' : 'incremental';
    } else {
      nextSnapshot = buildChartSeriesSnapshot(renderableCandles);
    }

    // Renko only: build the bricks and compare them with the bricks on screen.
    // A single live source candle may create, replace, or remove multiple
    // synthetic bricks. Diff that transformed sequence independently and use
    // a full reload whenever it is not a safe one-brick incremental update.
    const mappedRenkoData = chartType === 'renko'
      ? buildMappedData(renderableCandles)
      : null;

    const nextRenkoSnapshot = mappedRenkoData
      ? buildChartSeriesSnapshot(mappedRenkoData)
      : EMPTY_CHART_SERIES_SNAPSHOT;

    const renkoUpdateMode = mappedRenkoData
      ? getChartSeriesUpdateMode(renderedRenkoSeriesSnapshotRef.current, nextRenkoSnapshot)
      : 'noop';

    // Market closed and the newest candle moved back in time (a temporary live candle was
    // removed): the visible range must be reset.
    const resetForClosedMarketClamp = shouldResetViewportForClosedMarketClamp(
      previousSnapshot,
      nextSnapshot,
      isChartMarketClosed,
    );

    // The chart was first drawn from live prices only, and real history has now arrived: reset
    // the view so the history fits.
    const pendingHistorylessBootstrap = historylessBootstrapViewportRef.current;
    const resetForHistorylessBootstrap = shouldResetViewportForHistorylessBootstrap(
      pendingHistorylessBootstrap.contextKey,
      chartDataContextSig,
      pendingHistorylessBootstrap.snapshot,
      nextSnapshot,
      hasCanonicalHistoryCandles,
    );

    // A full paint with real history is already on its way and waits for the WebView's reply.
    const usableHistoryPaintAlreadyPending =
      resetForHistorylessBootstrap
      && pendingChartDataPaintRef.current.confirmsUsableChart
      && pendingChartDataPaintRef.current.dataContextSig === chartDataContextSig
      && pendingChartDataPaintRef.current.token.length > 0;

    // Do not send a second one now.
    if (usableHistoryPaintAlreadyPending) {
      // The accepted acknowledgement replays the newest retained live tick.
      // Do not replace the reset-owning token while its paint is in flight.
      return false;
    }

    // The chart was empty and now gets its first candles: reset the view too.
    const resetForInitialEmptyCanvas =
      previousSnapshot.length === 0 && nextSnapshot.length > 0;

    // Any one of these reasons resets the visible range.
    const resetVisibleRange =
      resetForClosedMarketClamp ||
      resetForHistorylessBootstrap ||
      resetForInitialEmptyCanvas;

    // "incremental" = only the last candle changed or one new candle was added; "full_reload" =
    // older candles changed too; "noop" = nothing changed.
    const updateMode =
      fastUpdateMode ?? getChartSeriesUpdateMode(renderedSeriesSnapshotRef.current, nextSnapshot);

    // Nothing to paint (or an unknown mode), and no forced paint was asked for: stop.
    if (
      updateMode !== 'incremental' &&
      updateMode !== 'full_reload' &&
      !(allowUnchangedSnapshot && updateMode === 'noop')
    ) {
      return false;
    }

    // The candle to update in the WebView: the last brick for Renko, otherwise the last candle.
    const canonicalLastCandle = renderableCandles[renderableCandles.length - 1];
    const lastCandle = mappedRenkoData
      ? mappedRenkoData[mappedRenkoData.length - 1]
      : canonicalLastCandle;

    // Safety check: there must be a last candle.
    if (!canonicalLastCandle || !lastCandle) {
      return false;
    }

    // Price of the live line. With a live quote: the forming candle's close (or the raw Bid when
    // the candle was not built from it). Without a quote: the last close, when the line is
    // turned on.
    // The accumulator made this forming close from the exact backend Bid.
    // The line must use that accepted close so a frame can never show two
    // different live generations like the pre-fix recordings did.
    const exactBidLine = exactQuote
      ? (projection.usedAccumulator ? canonicalLastCandle.close : exactQuote.bid)
      : (chartDisplay.showLivePriceLine && Number.isFinite(canonicalLastCandle?.close)
        ? canonicalLastCandle.close
        : null);

    // Show the line only when its setting is on and a price exists.
    const shouldShowExactBidLine =
      chartDisplay.showLivePriceLine && exactBidLine !== null;

    // A growing number for this paint, so the WebView can tell newer paints from older ones.
    const revision = livePaintRevisionRef.current + 1;

    // The live update: the last candle, the context it belongs to, and the live line price and
    // visibility.
    const liveUpdate = {
      candle: buildChartTickPayload(lastCandle, chartType),
      dataContextSig: chartDataContextSig,
      livePrice: exactBidLine,
      liveAsk: exactQuote && Number.isFinite(exactQuote.ask) && exactQuote.ask > 0 ? exactQuote.ask : null,
      showLivePriceLine: shouldShowExactBidLine,
      revision,
    };

    let issuedPaintToken = '';

    try {
      let fullReloadScript = '';

      // A full reload is needed (older candles changed, Renko bricks changed, or real history
      // replaced live-only data): all candles go first in the same script.
      if (
        updateMode === 'full_reload'
        || renkoUpdateMode === 'full_reload'
        || resetForHistorylessBootstrap
      ) {
        // A warm switch away from this chart is waiting for its answer: hold the reload back so
        // it cannot overtake the switch inside the WebView.
        if (shouldDeferOutgoingChartContextFullReplacement(chartDataContextSig)) {
          return false;
        }

        // A paint token: the WebView confirms the paint with it, and the app resends when no
        // reply comes.
        issuedPaintToken = issueChartDataPaintToken(
          chartDataContextSig,
          hasCanonicalHistoryCandles,
        );

        // Script part that replaces all candles; the zoom is kept unless the view must be reset.
        fullReloadScript = `
            if (typeof updateChartData === 'function') {
              updateChartData(${JSON.stringify(mappedRenkoData ?? buildMappedData(renderableCandles))}, {
                preserveVisibleLogicalSpan: ${!resetVisibleRange},
                resetVisibleRange: ${resetVisibleRange},
                dataContextSig: ${JSON.stringify(chartDataContextSig)},
                paintToken: ${JSON.stringify(issuedPaintToken)}
              });
            }
          `;
      }

      // The full paint script: optional reload first, then the live candle and line update.
      const chartPaintTransaction = `
          ${fullReloadScript}
          if (typeof updateLiveTick === 'function') {
            updateLiveTick(${JSON.stringify(liveUpdate)});
          }
          true;
        `;

      // Keep the script and snapshots, so it can be sent again or reused on ack.
      if (issuedPaintToken) {
        retainChartDataPaintRetryScript(issuedPaintToken, chartPaintTransaction);
        pendingChartDataPaintSnapshotsRef.current = {
          token: issuedPaintToken,
          seriesSnapshot: nextSnapshot,
          renkoSnapshot: mappedRenkoData ? nextRenkoSnapshot : EMPTY_CHART_SERIES_SNAPSHOT,
        };
      }

      // Send it.
      webViewRef.current.injectJavaScript(chartPaintTransaction);

      // Painted from live prices only: remember it, so the view is reset when real history
      // arrives.
      if (!hasCanonicalHistoryCandles) {
        historylessBootstrapViewportRef.current = {
          contextKey: chartDataContextSig,
          snapshot: nextSnapshot,
        };
      }

      // Remember what the WebView now shows.
      livePaintRevisionRef.current = revision;
      renderedSeriesSnapshotRef.current = nextSnapshot;
      renderedSeriesTailBaseRef.current = {
        canonicalCandles,
        length: renderableLength,
        firstTime: renderableFirst?.time ?? null,
        lastTime: renderableLast?.time ?? null,
        previousLastCandle: renderablePrevLast,
      };
      if (mappedRenkoData) {
        renderedRenkoSeriesSnapshotRef.current = nextRenkoSnapshot;
      }

      // Remember the line state that was sent: "off" (setting off), "na" (no price) or the price
      // text.
      lastInjectedLiveQuoteSignatureRef.current = !chartDisplay.showLivePriceLine
        ? 'off'
        : exactBidLine === null
          ? 'na'
          : formatBackendPrice(exactBidLine);

      return true;

      // Sending failed: drop the paint token that waits for a reply, unless it is the one that
      // confirms the first usable chart.
    } catch (_e) {
      if (
        pendingChartDataPaintRef.current.token === issuedPaintToken
        && !pendingChartDataPaintRef.current.confirmsUsableChart
      ) {
        pendingChartDataPaintRef.current = {
          token: '',
          dataContextSig: '',
          confirmsUsableChart: false,
          retryScript: '',
          startedAt: 0,
          ackRetryCount: 0,
          lastAckRetryAt: 0,
        };
      }
      return false;
    }
  };

  let lastIosCanonicalLivePaintAt = 0;
  let lastLiveTickHeartbeatPaintAt = 0;

  // Runs the planned paint now (called by the next frame or by the backup timer, whichever is
  // first).
  const flushCanonicalLivePaint = () => {
    cancelLivePaintSchedule();
    if (disposed || !livePaintPending) return;
    if (!isAppForegroundRef.current) {
      return;
    }
    // On iOS, briefly defer live candle paint during active scroll/pan, but cap deferral at
    // 200ms so prolonged chart holds or swallowed WKWebView touch releases can never freeze
    // live candle generation or falsely stall the live countdown.
    const sinceLastIosPaint = Date.now() - lastIosCanonicalLivePaintAt;
    if (
      Platform.OS === 'ios' &&
      isIosScrollPaused() &&
      !chartTradeLineDragActiveRef.current &&
      lastIosCanonicalLivePaintAt > 0 &&
      sinceLastIosPaint < 200
    ) {
      livePaintTimer = setTimeout(flushCanonicalLivePaint, 66);
      return;
    }
    const allowUnchangedSnapshot = pendingAllowUnchangedSnapshot;
    livePaintPending = false;
    pendingAllowUnchangedSnapshot = false;
    const didInject = paintCanonicalLiveTick(allowUnchangedSnapshot);
    if (didInject) {
      const paintedAt = Date.now();
      lastIosCanonicalLivePaintAt = paintedAt;
      lastLiveTickHeartbeatPaintAt = paintedAt;
    }
  };

  // Plans a paint. Many calls before it runs collapse into one paint.
  const scheduleCanonicalLivePaint = (allowUnchangedSnapshot = false) => {
    if (disposed) return;
    livePaintPending = true;
    pendingAllowUnchangedSnapshot =
      pendingAllowUnchangedSnapshot || allowUnchangedSnapshot;

    // A paint is already planned; it will use the newest data anyway.
    if (livePaintFrame !== null || livePaintTimer !== null) return;

    // On iOS, coalesce live tick WebView IPC during touch/scroll (~66ms) and match Android's
    // resting 30Hz (33ms) WKWebView evaluateJavaScript cadence.
    if (Platform.OS === 'ios') {
      if (!chartTradeLineDragActiveRef.current && (chartViewportTouchActiveRef.current || isIosScrollPaused())) {
        livePaintTimer = setTimeout(flushCanonicalLivePaint, 66);
        return;
      }
      const elapsed = Date.now() - lastIosCanonicalLivePaintAt;
      if (elapsed < 33) {
        livePaintTimer = setTimeout(flushCanonicalLivePaint, 33 - elapsed);
        return;
      }
    } else {
      // Cap Android WebView evaluateJavaScript live-tick cadence to ~30Hz (33ms)
      // so burst ticks on low-end 4GB devices never saturate Chromium IPC.
      const elapsed = Date.now() - lastIosCanonicalLivePaintAt;
      if (elapsed < 33) {
        livePaintTimer = setTimeout(flushCanonicalLivePaint, 33 - elapsed);
        return;
      }
    }

    // Backup timer, plus the normal next-frame request (requestAnimationFrame = run just before
    // the next screen frame).
    // Keep only the latest transaction under high-TPS feeds. rAF is the fast
    // path; the simultaneous timeout guarantees hidden/background Android
    // frames cannot strand the host bridge forever.
    livePaintTimer = setTimeout(
      flushCanonicalLivePaint,
      CHART_LIVE_PAINT_FALLBACK_MS,
    );

    try {
      if (typeof requestAnimationFrame === 'function') {
        livePaintFrame = requestAnimationFrame(flushCanonicalLivePaint);
      }
    } catch (_e) {
      livePaintFrame = null;
    }
  };

  // Let other code (warm switch, price observer) ask for a paint.
  paintCanonicalLiveTickRef.current = scheduleCanonicalLivePaint;

  // Paint once right now.
  // Route resume and visibility-setting changes repaint one complete
  // candle+Bid transaction immediately. This avoids exposing a current
  // horizontal line against an older retained candle while waiting for the
  // next broker tick.
  livePaintPending = true;
  pendingAllowUnchangedSnapshot = true;
  flushCanonicalLivePaint();

  // Logged in: repaint whenever the live candles engine changes this symbol's candles. The
  // public demo feed has no engine subscription here.
  const releaseCandleConsumer = isPublicDemoMarket
    ? () => { }
    : liveCandlesEngine.subscribe(
      chartSymbol,
      chartTimeframe,
      scheduleCanonicalLivePaint,
    );

  // Handles every live price (tick) that arrives.
  const retainLatestChartTradeDisplayQuote = (tick: QuoteTickEvent) => {
    // A price for another symbol: ignore it.
    if (normalizeSymbol(tick.symbol) !== normalizeSymbol(chartSymbol)) {
      return;
    }

    // Logged in: ignore prices that arrive after the user switched to another account.
    if (!isPublicDemoMarket) {
      const capture = captureActiveBrokerSession();
      if (!capture || capture.session.cacheNamespace !== activeChartSessionCacheNamespace) {
        return;
      }
    }

    // Turn the tick into a checked quote; skip unusable ticks.
    const exactQuote = captureExactChartQuote(chartTradeDisplayQuoteScopeKey, tick);
    if (!exactQuote) return;

    // Apply the Bid to the forming candle (not while the market is closed).
    const canonicalCandles = readRenderableCanonicalCandles();
    const previousAccumulator = chartLiveTickAccumulatorRef.current;
    const nextAccumulator = isChartMarketClosed
      ? previousAccumulator
      : accumulateCurrentChartBid(exactQuote, canonicalCandles);

    // Nothing changed (same candle state and the same Bid): skip redundant paints,
    // EXCEPT periodically (every 3s) let fresh backend ticks refresh the WebView's live
    // tick clock so flat/ask-only ticks never make the live candle countdown look stale.
    const nowTickMs = Date.now();
    const needsHeartbeatRefresh = nowTickMs - lastLiveTickHeartbeatPaintAt >= 3_000;
    if (
      !needsHeartbeatRefresh &&
      nextAccumulator === previousAccumulator &&
      previousAccumulator &&
      retainedChartTradeDisplayQuoteRef.current?.bid === exactQuote.bid
    ) {
      return;
    }

    // Keep the new price and plan a paint.
    retainedChartTradeDisplayQuoteRef.current = exactQuote;
    scheduleCanonicalLivePaint(true);
  };

  // Subscribe to live prices for this symbol: the public demo socket when logged out, the normal
  // quotes socket when logged in. This also tells the server that the app needs this symbol's
  // prices.
  const releaseQuoteDemand = isPublicDemoMarket
    ? orrnnDemoPublicMarketSocket.subscribeToSymbol(
      chartSymbol,
      retainLatestChartTradeDisplayQuote,
    )
    : quotesWsService.subscribeToSymbol(
      chartSymbol,
      retainLatestChartTradeDisplayQuote,
    );

  const releaseIosScrollPauseFlush =
    Platform.OS === 'ios'
      ? subscribeIosScrollPause((paused) => {
          if (paused || disposed || !livePaintPending || chartViewportTouchActiveRef.current) {
            return;
          }
          if (chartViewportTouchPauseUnsubRef.current) {
            chartViewportTouchPauseUnsubRef.current();
            chartViewportTouchPauseUnsubRef.current = null;
          }
          pendingAllowUnchangedSnapshot = true;
          flushCanonicalLivePaint();
        })
      : () => { };

  // Cleanup (symbol changed, chart hidden ...): stop planned paints, stop the price and candle
  // subscriptions, and turn the paint request into a no-op if it is still this one.
  return () => {
    disposed = true;
    cancelLivePaintSchedule();
    releaseQuoteDemand();
    releaseCandleConsumer();
    releaseIosScrollPauseFlush();
    if (paintCanonicalLiveTickRef.current === scheduleCanonicalLivePaint) {
      paintCanonicalLiveTickRef.current = () => { };
    }
  };
}, [
  activeChartSessionCacheNamespace,
  accumulateCurrentChartBid,
  buildMappedData,
  chartCanvasReady,
  chartDataContextSig,
  chartHasHistoryCandles,
  chartDisplay.showLivePriceLine,
  chartReadyEpoch,
  chartRuntimeActive,
  chartSurfaceReady,
  chartSymbol,
  chartTradeDisplayQuoteScopeKey,
  chartTimeframe,
  chartType,
  displayDecimals,
  isAppForeground,
  isLoggedIn,
  isPublicDemoMarket,
  isChartMarketClosed,
  marketDemandAllowed,
  issueChartDataPaintToken,
  retainChartDataPaintRetryScript, retainCurrentChartCandles,
  publishChartLiveOhlc,
  readRenderableCanonicalCandles,
  resolveHasCanonicalHistoryCandles,
  replayBridge.isReplayDataFrozen,

  shouldDeferOutgoingChartContextFullReplacement,
]);

// Another price source (an observer that also gets snapshots from the server) may know a newer
// price. When it is strictly newer than the kept one, use it and repaint.
useEffect(() => {
  if (!observedExactChartQuote || replayBridge.isReplayDataFrozen) return;
  const current = retainedChartTradeDisplayQuoteRef.current;
  const selected = selectNewestExactChartQuote(current, observedExactChartQuote);
  if (selected === current) return;
  retainedChartTradeDisplayQuoteRef.current = selected;

  // A REST snapshot can arrive after trading stops without a candle event.
  // Only a strictly newer observer snapshot may schedule a paint; delayed
  // 400 ms store replays can never overwrite the direct socket writer.
  paintCanonicalLiveTickRef.current(true);
}, [observedExactChartQuote]);

// Effect 2 — keep full history/replacement data aligned with the WebView.

// Full data sync: handles big changes such as new history, older candles loaded while scrolling,
// or a new symbol/timeframe, by sending the whole candle list. Small live changes are left to
// the live price painter above.
useEffect(() => {
  // Chart not active/built yet, app is backgrounded, frozen in Bar Replay, or holding an
  // active hidden Quotes ActionSheet preview for another symbol: skip full data sync.
  if (
    !chartRuntimeActive
    || !webViewRef.current
    || !chartInitializedRef.current
    || !chartCanvasReady
    || !isAppForegroundRef.current
    || replayBridge.isReplayDataFrozen
    || (
      !isScreenFocusedRef.current
      && hiddenQuotesPreviewRef.current !== null
      && hiddenQuotesPreviewRef.current.sourceDataContextSig === chartDataContextSig
    )
  ) {
    return;
  }

  // Read the newest candles for this context.
  // The React notification is intentionally isolated at 400 ms, so always
  // read the engine's current series when a full replacement is required.
  // This prevents history/pagination paint from overwriting a newer live tick
  // with the older React snapshot that merely triggered this effect.
  const canonicalCandles = readRenderableCanonicalCandles();
  const scopedCanonicalCandles = resolveContextScopedChartCandles(
    chartDataContextSig,
    canonicalCandles,
    {
      contextKey: candlesRefContextSigRef.current,
      candles: candlesRef.current,
    },
  );
  const prefetchedMemoryCandles = scopedCanonicalCandles.length === 0
    ? readPrefetchedMemoryChartCandles()
    : EMPTY_DISPLAY_CANDLES;
  const baseRenderableCandles = scopedCanonicalCandles.length > 0
    ? scopedCanonicalCandles
    : prefetchedMemoryCandles;

  // Apply the newest live Bid to the forming candle, as the live painter does (none while the
  // market is closed).
  const hasCanonicalHistoryCandles =
    resolveHasCanonicalHistoryCandles() || prefetchedMemoryCandles.length > 0;
  const replacementExactQuote =
    readExactChartQuoteForScope(
      chartTradeDisplayQuoteScopeKey,
      retainedChartTradeDisplayQuoteRef.current,
    ) ?? readFreshScopedChartQuote();

  if (isChartMarketClosed) {
    chartLiveTickAccumulatorRef.current = null;
    publishChartLiveOhlc(null);
  } else if (replacementExactQuote) {
    accumulateCurrentChartBid(replacementExactQuote, baseRenderableCandles);
  }

  const replacementProjection = projectChartLiveTickCandles(
    baseRenderableCandles,
    chartLiveTickAccumulatorRef.current,
    chartDataContextSig,
  );

  const renderableCandles = replacementProjection.candles;

  // True when the WebView still shows another account, symbol or timeframe.
  const contextChanged = renderedDataContextSigRef.current !== chartDataContextSig;

  // Android keeps showing the old chart while the new one has no history yet.
  if (retainPreviousChartSurface && !hasCanonicalHistoryCandles) {
    // An empty/quote-only target must not erase the confirmed Android canvas.
    // Its header keeps the painted timeframe until exact history replaces it.
    return;
  }

  // No candles yet for the new context.
  if (renderableCandles.length === 0) {
    // The WebView still shows the old symbol: empty it.
    if (contextChanged) {
      // Paint token for the empty paint; it does not count as a usable chart.
      const emptyPaintToken = issueChartDataPaintToken(chartDataContextSig, false);
      try {
        // Clear the old symbol while new history loads, so stale candles
        // cannot flash under the loader.
        if (
          !injectChartScript(`
            updateChartData([], {
              resetVisibleRange: true,
              dataContextSig: ${JSON.stringify(chartDataContextSig)},
              paintToken: ${JSON.stringify(emptyPaintToken)}
            });
          `)
        ) {
          return;
        }

        // No confirmed chart is on screen any more; the WebView now belongs to the new context.
        lastConfirmedChartSurfaceRef.current = null;
        renderedDataContextSigRef.current = chartDataContextSig;

        // Sending failed: forget the empty paint that waits for a reply.
      } catch (_e) {
        if (pendingChartDataPaintRef.current.token === emptyPaintToken) {
          pendingChartDataPaintRef.current = {
            token: '',
            dataContextSig: '',
            confirmsUsableChart: false,
            retryScript: '',
            startedAt: 0,
            ackRetryCount: 0,
            lastAckRetryAt: 0,
          };
        }

        /* WebView may have been disposed */
      }
    }

    // The WebView holds no candles now.
    renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
    renderedSeriesTailBaseRef.current.canonicalCandles = null;
    renderedRenkoSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;

    return;
  }

  // Keep a copy of the candles and compare them with what the WebView shows.
  retainCurrentChartCandles(renderableCandles); const previousSnapshot = renderedSeriesSnapshotRef.current;
  const nextSnapshot = buildChartSeriesSnapshot(renderableCandles);

  // Renko: compare the bricks too.
  // History refreshes use the same transformed-output diff as the live path;
  // comparing only source candles would miss Renko path rewrites.
  const mappedRenkoData = chartType === 'renko'
    ? buildMappedData(renderableCandles)
    : null;

  const nextRenkoSnapshot = mappedRenkoData
    ? buildChartSeriesSnapshot(mappedRenkoData)
    : EMPTY_CHART_SERIES_SNAPSHOT;

  const renkoUpdateMode = mappedRenkoData
    ? getChartSeriesUpdateMode(renderedRenkoSeriesSnapshotRef.current, nextRenkoSnapshot)
    : 'noop';

  // Same view-reset reasons as in the live painter: closed-market trim, first real history after
  // a live-only start, first candles on an empty chart.
  const resetForClosedMarketClamp = shouldResetViewportForClosedMarketClamp(
    previousSnapshot,
    nextSnapshot,
    isChartMarketClosed,
  );

  const pendingHistorylessBootstrap = historylessBootstrapViewportRef.current;
  const resetForHistorylessBootstrap = shouldResetViewportForHistorylessBootstrap(
    pendingHistorylessBootstrap.contextKey,
    chartDataContextSig,
    pendingHistorylessBootstrap.snapshot,
    nextSnapshot,
    hasCanonicalHistoryCandles,
  );

  const resetForInitialEmptyCanvas =
    previousSnapshot.length === 0 && nextSnapshot.length > 0;

  // A full paint with real history already waits for its reply: do not send another one.
  const usableHistoryPaintAlreadyPending =
    resetForHistorylessBootstrap
    && pendingChartDataPaintRef.current.confirmsUsableChart
    && pendingChartDataPaintRef.current.dataContextSig === chartDataContextSig
    && pendingChartDataPaintRef.current.token.length > 0;

  if (usableHistoryPaintAlreadyPending) {
    return;
  }

  // A new context always needs a full reload; otherwise compare the snapshots.
  const updateMode = contextChanged
    ? 'full_reload'
    : getChartSeriesUpdateMode(renderedSeriesSnapshotRef.current, nextSnapshot);

  // Developer log only (debug builds with bridge logging turned on).
  if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
    console.log('[CHART-BRIDGE] candle_sync_mode', {
      symbol: chartSymbol,
      timeframe: chartTimeframe,
      contextChanged,
      updateMode,
      count: renderableCandles.length,
    });
  }

  // Only a small change: the live painter handles it.
  if (
    (updateMode === 'noop' || updateMode === 'incremental')
    && renkoUpdateMode !== 'full_reload'
    && !resetForHistorylessBootstrap
  ) {
    // Incremental live candles are painted by the direct canonical listener
    // above. Keeping this effect full-reload-only prevents a delayed 400 ms
    // React snapshot from rewinding a newer Bid candle/line transaction.
    return;
  }

  let didInject = false;
  let issuedPaintToken = '';

  // The live line price to restore together with the new candles: the forming close (or the
  // Bid), or the last close without a quote; none when the line is turned off.
  const replacementLastCandle = renderableCandles[renderableCandles.length - 1] ?? null;
  const replacementLivePrice =
    chartDisplay.showLivePriceLine && replacementLastCandle
      ? (replacementExactQuote
        ? (replacementProjection.usedAccumulator
          ? replacementLastCandle.close
          : replacementExactQuote.bid)
        : (Number.isFinite(replacementLastCandle.close) ? replacementLastCandle.close : null))
      : null;

  const replacementLiveRevision = livePaintRevisionRef.current + 1;

  try {
    // A full reload is needed.
    if (
      updateMode === 'full_reload'
      || renkoUpdateMode === 'full_reload'
      || resetForHistorylessBootstrap
    ) {
      // The candles in the chart library's shape.
      const mapped = mappedRenkoData ?? buildMappedData(renderableCandles);
      if (mapped.length > 0) {
        // A warm switch is waiting for its answer: hold the reload back.
        if (shouldDeferOutgoingChartContextFullReplacement(chartDataContextSig)) {
          return;
        }

        // Token the WebView sends back when painted. It counts as a "usable chart" only with
        // real history.
        issuedPaintToken = issueChartDataPaintToken(
          chartDataContextSig,
          hasCanonicalHistoryCandles,
        );

        // Developer log only.
        if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
          console.log('[CHART-BRIDGE] inject_updateChartData', {
            symbol: chartSymbol,
            timeframe: chartTimeframe,
            count: mapped.length,
          });
        }

        // Script: replace all candles (reset the view for a new context or the reasons above,
        // otherwise keep the zoom), and put the live line back in the same step.
        const chartPaintTransaction = `
            updateChartData(${JSON.stringify(mapped)}, {
              resetVisibleRange: ${contextChanged || resetForClosedMarketClamp || resetForHistorylessBootstrap || resetForInitialEmptyCanvas},
              dataContextSig: ${JSON.stringify(chartDataContextSig)},
              paintToken: ${JSON.stringify(issuedPaintToken)}
            });
            // A closed symbol may never emit another tick. Restore its retained
            // exact backend Bid in the same transaction that replaces candles.
            if (typeof setLivePriceLineForContext === 'function') {
              setLivePriceLineForContext(
                ${replacementLivePrice ?? 'null'},
                ${JSON.stringify(chartDataContextSig)},
                ${replacementLiveRevision}
              );
            }
            true;
          `;

        // Keep the script for a resend. The old confirmed chart stops counting, unless Android
        // keeps it shown.
        retainChartDataPaintRetryScript(issuedPaintToken, chartPaintTransaction);
        pendingChartDataPaintSnapshotsRef.current = {
          token: issuedPaintToken,
          seriesSnapshot: nextSnapshot,
          renkoSnapshot: mappedRenkoData ? nextRenkoSnapshot : EMPTY_CHART_SERIES_SNAPSHOT,
        };
        if (!retainPreviousChartSurface) lastConfirmedChartSurfaceRef.current = null;

        // Send it.
        didInject = injectChartScript(chartPaintTransaction);
      }
    }

    // Sending failed: drop the waiting token, unless it confirms the first usable chart.
  } catch (_e) {
    if (
      pendingChartDataPaintRef.current.token === issuedPaintToken
      && !pendingChartDataPaintRef.current.confirmsUsableChart
    ) {
      pendingChartDataPaintRef.current = {
        token: '',
        dataContextSig: '',
        confirmsUsableChart: false,
        retryScript: '',
        startedAt: 0,
        ackRetryCount: 0,
        lastAckRetryAt: 0,
      };
    }
  }

  // Sent: remember what the WebView now shows (candles, bricks, context, live line state).
  if (didInject) {
    // Live-only data: remember it, so real history later resets the view.
    if (!hasCanonicalHistoryCandles) {
      historylessBootstrapViewportRef.current = {
        contextKey: chartDataContextSig,
        snapshot: nextSnapshot,
      };
    }

    livePaintRevisionRef.current = replacementLiveRevision;
    renderedSeriesSnapshotRef.current = nextSnapshot;
    renderedRenkoSeriesSnapshotRef.current = mappedRenkoData
      ? nextRenkoSnapshot
      : EMPTY_CHART_SERIES_SNAPSHOT;

    renderedDataContextSigRef.current = chartDataContextSig;
    lastInjectedLiveQuoteSignatureRef.current = !chartDisplay.showLivePriceLine
      ? 'off'
      : replacementLivePrice === null
        ? 'na'
        : formatBackendPrice(replacementLivePrice);
  }
}, [
  sanitizedCandles,
  accumulateCurrentChartBid,
  chartCanvasReady,
  chartContextReplacementReplayRevision,
  chartPrefetchPaintRevision,
  chartReadyEpoch,
  chartRuntimeActive,
  chartType,
  buildMappedData,
  chartDataContextSig,
  chartHasHistoryCandles,
  chartDisplay.showLivePriceLine,
  chartSymbol,
  chartTradeDisplayQuoteScopeKey,
  chartTimeframe,
  displayDecimals,
  isAppForeground,
  isChartMarketClosed,
  issueChartDataPaintToken,
  publishChartLiveOhlc,
  readFreshScopedChartQuote,
  readPrefetchedMemoryChartCandles,
  readRenderableCanonicalCandles,
  resolveHasCanonicalHistoryCandles,
  retainChartDataPaintRetryScript, retainCurrentChartCandles,
  retainPreviousChartSurface,
  replayBridge.isReplayDataFrozen,
  shouldDeferOutgoingChartContextFullReplacement,
]);

const lastInjectedPeriodSeparatorKeyRef = useRef('');

// Send the period separators again only when their serialized signature or chart build changes.
useEffect(() => {
  // WebView page not loaded yet or app is backgrounded.
  if (!webViewRef.current || !webViewReady || !isAppForegroundRef.current) {
    return;
  }

  const nextSeparatorKey = `${chartReadyEpoch}:${periodSeparatorPayloadSignature}`;
  if (lastInjectedPeriodSeparatorKeyRef.current === nextSeparatorKey) {
    return;
  }
  lastInjectedPeriodSeparatorKeyRef.current = nextSeparatorKey;

  injectChartScript(`
      if (typeof setPeriodSeparators === 'function') {
        setPeriodSeparators(${JSON.stringify(periodSeparatorPayload)}, ${JSON.stringify(periodSeparatorOptions)});
      }
    `);
}, [webViewReady, isAppForeground, chartReadyEpoch, injectChartScript, periodSeparatorOptions, periodSeparatorPayload, periodSeparatorPayloadSignature]);

// Show or hide the "last price" line (a thin line at the forming candle's close, blue or red by
// candle direction), following the chart display setting.
useEffect(() => {
  // Chart not active/built yet or app is backgrounded.
  if (!chartRuntimeActive || !webViewRef.current || !chartInitializedRef.current || !chartCanvasReady || !isAppForegroundRef.current) {
    return;
  }

  injectChartScript(`
      try {
        if (typeof setLastPriceLineVisible === 'function') {
          setLastPriceLineVisible(${chartDisplay.showLastPriceLine});
        }
      } catch (_) {}
    `);
}, [chartCanvasReady, chartDisplay.showLastPriceLine, chartReadyEpoch, chartRuntimeActive, injectChartScript, isAppForeground]);

// Watchdog (a repeating safety check while the chart is in use). It resends a chart paint that
// the WebView never confirmed, rebuilds the chart page when paints keep failing, and resends the
// init when the chart never reported it was built.
// Recover both a missing CHART_READY and a lost data-paint acknowledgement.
// A timeout may retry or rebuild the chart, but never reveal it by itself.
useEffect(() => {
  // Chart not in use or app is backgrounded: stop the watchdog so OS WebView suspension
  // is never misclassified as a paint stall and never triggers a background WebView remount.
  if (!chartRuntimeActive || !isAppForeground) {
    if (watchdogRef.current) {
      clearInterval(watchdogRef.current);
      watchdogRef.current = null;
    }
    return;
  }

  // Rebase any in-flight paint timer when returning to foreground so suspended OS time
  // does not falsely count toward a paint-stall timeout, while keeping the token intact
  // so CHART_DATA_PAINTED (or a retry) cleanly reveals the chart on iOS.
  if (pendingChartDataPaintRef.current.token) {
    pendingChartDataPaintRef.current = {
      ...pendingChartDataPaintRef.current,
      startedAt: Date.now(),
      lastAckRetryAt: 0,
    };
  }

  const clearWatchdogTimer = () => {
    if (watchdogRef.current) {
      clearInterval(watchdogRef.current);
      watchdogRef.current = null;
    }
  };

  const startWatchdogTimer = () => {
    clearWatchdogTimer();
    if (AppState.currentState === 'background') {
      return;
    }
    watchdogRef.current = setInterval(() => {
      // WebView page not loaded yet or app just entered background: skip tick.
      if (!webViewReady || !isAppForegroundRef.current) {
        return;
      }
      if (AppState.currentState === 'background') {
        return;
      }

      // True when a paint that makes the chart usable (real history for the current context) has
      // waited too long for its reply, and the last resend was also long enough ago.
      const now = Date.now();
      const pendingPaint = pendingChartDataPaintRef.current;
      const hasTimedOutCurrentUsablePaint =
        chartInitializedRef.current
        && pendingPaint.confirmsUsableChart
        && pendingPaint.token.length > 0
        && pendingPaint.dataContextSig === chartDataContextSigRef.current
        && pendingPaint.startedAt > 0
        && now - pendingPaint.startedAt >= CHART_WATCHDOG_INTERVAL_MS
        && (
          pendingPaint.lastAckRetryAt === 0
          || now - pendingPaint.lastAckRetryAt >= CHART_WATCHDOG_INTERVAL_MS
        );

      // The paint was lost or is stuck.
      if (hasTimedOutCurrentUsablePaint) {
        // Resends are left: send the same paint script again.
        if (
          pendingPaint.ackRetryCount < CHART_DATA_PAINT_ACK_RETRY_MAX
          && pendingPaint.retryScript.length > 0
        ) {
          try {
            // Re-run the exact idempotent replacement, not merely its ACK. If
            // Android silently dropped the original command there is nothing in
            // the WebView to acknowledge until setData runs successfully.
            webViewRef.current?.injectJavaScript(pendingPaint.retryScript);

            // Count this resend (only if no newer paint replaced it meanwhile).
            if (pendingChartDataPaintRef.current.token === pendingPaint.token) {
              pendingChartDataPaintRef.current = {
                ...pendingPaint,
                ackRetryCount: pendingPaint.ackRetryCount + 1,
                lastAckRetryAt: now,
              };
            }

            // Sending failed: still count the try, so the retry limit is reached.
          } catch (_e) {
            if (pendingChartDataPaintRef.current.token === pendingPaint.token) {
              pendingChartDataPaintRef.current = {
                ...pendingPaint,
                ackRetryCount: pendingPaint.ackRetryCount + 1,
                lastAckRetryAt: now,
              };
            }
          }

          return;
        }

        // All resends used up: rebuild the WebView page for this context (developer log first).
        if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
          console.log('[CHART WATCHDOG] paint acknowledgement missing, recreating chart surface');
        }

        // Recreate the chart WebView for this context.
        recoverChartWebViewAfterPaintStall(
          pendingPaint.dataContextSig,
          chartDataContextEpochRef.current.epoch,
          chartWebViewGeneration,
        );

        return;
      }

      // The chart never confirmed that it was built: send the init again (forced).
      if (!chartInitializedRef.current) {
        if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
          console.log('[CHART WATCHDOG] chart not confirmed, re-sending initChart');
        }

        sendInit(true);
      }
    }, CHART_WATCHDOG_INTERVAL_MS);
  };

  startWatchdogTimer();

  // Synchronously clear watchdog interval from TimingModule on background and recreate on foreground.
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'background') {
      clearWatchdogTimer();
    } else if (nextState === 'active') {
      startWatchdogTimer();
    }
  });

  // Cleanup: stop the watchdog.
  return () => {
    appStateSub?.remove();
    clearWatchdogTimer();
  };
}, [
  chartRuntimeActive,
  isAppForeground,
  chartWebViewGeneration,
  recoverChartWebViewAfterPaintStall,
  webViewReady,
  sendInit,
]);

// Trade history drawn on the chart: arrows where the user's trades opened and closed, and lines
// joining each entry to its exit. Built from open positions, deals (executed buys and sells) and
// closed positions. useMemo remembers the result until its inputs change.
const retainedTradeHistoryOverlayRef = useRef<{
  symbol: string;
  timeframe: string;
  result: ReturnType<typeof buildChartTradeHistoryOverlay>;
}>({
  symbol: '',
  timeframe: '',
  result: {
    markers: EMPTY_CHART_OVERLAY_MARKERS,
    tradeHistorySegments: EMPTY_CHART_TRADE_HISTORY_SEGMENTS,
  },
});

const tradeHistoryOverlay = useMemo(() => {
  // Nothing to show before the saved settings are loaded, for Renko charts, or when the "show
  // trade history" setting is off.
  // Execution times belong to canonical timeframe candles. Renko bricks use
  // synthetic times, so showing history there would point at the wrong brick.
  if (
    !preferencesHydrated
    || chartType === 'renko'
    || chartDisplay.showTradeHistory !== true
  ) {
    return {
      markers: EMPTY_CHART_OVERLAY_MARKERS,
      tradeHistorySegments: EMPTY_CHART_TRADE_HISTORY_SEGMENTS,
    };
  }

  // Avoid blocking the initial focus frame when returning to Chart with large cold history,
  // unless live openings or freshly closed trades need immediate entry/exit arrows on Frame 0.
  const hasImmediateTradeActivity =
    retainedChartTradeOpenings.length > 0
    || recentlyClosedPositions.length > 0
    || recentlyClosedDeals.length > 0;
  if (
    !chartHistoryOverlayReady
    && !hasImmediateTradeActivity
    && retainedTradeHistoryOverlayRef.current.symbol === chartSymbol
    && retainedTradeHistoryOverlayRef.current.timeframe === chartTimeframe
  ) {
    return retainedTradeHistoryOverlayRef.current.result;
  }

  // Filter closed positions to the active chart symbol BEFORE bounding so trades on other
  // symbols can never truncate away closed trades for the currently viewed symbol.
  const normalizedSymbolForHistory = normalizeChartOverlaySymbol(chartSymbol);
  const symbolClosedPositions = closedPositions.filter((row) =>
    normalizeChartOverlaySymbol(String((row as { symbol?: unknown })?.symbol ?? '')) === normalizedSymbolForHistory,
  );
  const boundedClosedPositions = symbolClosedPositions.length > 150
    ? symbolClosedPositions
      .slice()
      .sort((a, b) => {
        const aTime = Number((a as { time_close?: unknown; time_update?: unknown })?.time_close ?? (a as { time_update?: unknown })?.time_update ?? 0) || 0;
        const bTime = Number((b as { time_close?: unknown; time_update?: unknown })?.time_close ?? (b as { time_update?: unknown })?.time_update ?? 0) || 0;
        return bTime - aTime;
      })
      .slice(0, 150)
    : symbolClosedPositions;

  // Build the arrows and lines for this symbol and timeframe; buys use the trade color, sells
  // the red sell color.
  const nextResult = buildChartTradeHistoryOverlay({
    chartSymbol,
    chartTimeframe,
    candles: overlayMarkerCandles,
    openPositions: retainedChartTradeOpenings,
    deals: chartDeals,
    closedPositions: boundedClosedPositions,
    buyColor: resolvedChartColors.tradeOpen || '#2962FF',
    sellColor: T.trading.sell.primary || '#F23645',
  });

  retainedTradeHistoryOverlayRef.current = {
    symbol: chartSymbol,
    timeframe: chartTimeframe,
    result: nextResult,
  };

  return nextResult;
}, [
  T.trading.sell.primary,
  chartDeals,
  chartDisplay.showTradeHistory,
  chartHistoryOverlayReady,
  chartSymbol,
  chartTimeframe,
  chartType,
  closedPositions,
  overlayMarkerCandles,
  preferencesHydrated,
  recentlyClosedDeals.length,
  recentlyClosedPositions.length,
  retainedChartTradeOpenings,
  resolvedChartColors.tradeOpen,
]);

// All markers on the candles: pattern-tool markers plus the trade history arrows.
const overlayMarkers = useMemo(() => {
  // No markers before settings load, or on Renko charts.
  if (!preferencesHydrated || chartType === 'renko') {
    return EMPTY_CHART_OVERLAY_MARKERS;
  }

  // Markers from the "patterns" tool (candle patterns found on the chart).
  // Pattern-tool markers remain separate from account history. Passing an
  // empty closed list prevents the legacy close-dot path from duplicating
  // the exact entry/exit arrows built above.
  const patternMarkers = buildChartOverlayMarkers({
    chartSymbol,
    candles: overlayMarkerCandles,
    closedPositions: EMPTY_CHART_QUERY_ROWS,
    showOnChart: chartShowOnChart,
    activeTool,
  });

  // Only one kind of marker: use it as it is.
  if (patternMarkers.length === 0) {
    return tradeHistoryOverlay.markers;
  }

  if (tradeHistoryOverlay.markers.length === 0) {
    return patternMarkers;
  }

  // Both kinds: join them and sort by time (then by id, for a stable order).
  return [...patternMarkers, ...tradeHistoryOverlay.markers]
    .sort((left, right) => left.time - right.time || left.id.localeCompare(right.id));
}, [
  activeTool,
  chartShowOnChart,
  chartSymbol,
  chartType,
  overlayMarkerCandles,
  preferencesHydrated,
  tradeHistoryOverlay.markers,
]);

// Tell the WebView the broker's smallest price step (tick size), used when the user drags price
// lines, whenever it or the chart changes.
useEffect(() => {
  if (!chartRuntimeActive || !webViewReady || !chartCanvasReady || !webViewRef.current || !isAppForegroundRef.current) return;
  injectChartScript(
    `if(typeof setBrokerPriceStep==='function')setBrokerPriceStep(${JSON.stringify(chartProtectionTickSize ?? 0)});`,
  );
}, [chartCanvasReady, chartProtectionTickSize, chartRuntimeActive, chartWebViewGeneration, chartDataContextSig, injectChartScript, isAppForeground, webViewReady]);

// A counter that goes up every time the context, chart look or WebView instance changes.
// Position buttons drawn by an older chart can then be recognized and ignored.
const positionControlGenerationRef = useRef({ context: '', visualShell: '', webViewGeneration: -1, generation: 0 });
if (positionControlGenerationRef.current.context !== chartDataContextSig
  || positionControlGenerationRef.current.visualShell !== currentSig
  || positionControlGenerationRef.current.webViewGeneration !== chartWebViewGeneration) {
  positionControlGenerationRef.current = {
    context: chartDataContextSig, visualShell: currentSig, webViewGeneration: chartWebViewGeneration,
    generation: positionControlGenerationRef.current.generation + 1
  };
}

const positionControlGeneration = positionControlGenerationRef.current.generation;

// The "scope" of the position controls: account session, context, chart counter and symbol.
// Every action sent by the WebView must carry the same scope to be accepted.
const chartPositionControlScope = useMemo(() => ({
  sessionScope: activeChartSessionCacheNamespace,
  dataContextSig: chartDataContextSig,
  chartGeneration: positionControlGeneration,
  symbol: chartSymbol,
}), [activeChartSessionCacheNamespace, chartDataContextSig, positionControlGeneration, chartSymbol]);

const injectChartPositionControlsScript = useCallback((script: string) => {
  injectChartScript(script);
}, [injectChartScript]);

const showChartPositionControlsFeedback = useCallback((title: string, message: string) => {
  setTradeFeedback({ visible: true, type: 'error', title, message });
}, []);

// Handles the controls drawn on open-position lines in the chart (for example close or change
// SL/TP). The WebView only sends the user's intent; this hook checks it and runs the real trade
// action in the app, then sends the result back to the line.
const chartPositionControls = useChartPositionControls({
  scope: chartPositionControlScope, active: isScreenFocused && chartCanvasReady && webViewReady,
  get quote() { return chartLiveQuoteRef.current; }, currency: accountSummary?.currency,
  priceDigits: displayDecimals, volumeBounds: tradeVolumeBounds,
  positions,
  inject: injectChartPositionControlsScript,
  feedback: showChartPositionControlsFeedback,
});

// Refs holding the latest quote values so structural overlayPriceLines can seed initial P/L when
// geometry changes without recomputing & re-stringifying 4x on every Bid/Ask tick. Live open-trade
// P/L labels are patched in place by applyLiveChartTradeOverlayQuote.
const overlayLiveBidRef = useRef(overlayLiveBid);
overlayLiveBidRef.current = overlayLiveBid;
const overlayLiveAskRef = useRef(overlayLiveAsk);
overlayLiveAskRef.current = overlayLiveAsk;
const chartProjectionQuoteRef = useRef(chartProjectionQuote);
chartProjectionQuoteRef.current = chartProjectionQuote;
const activeOverlayAskLinePrice =
  chartDisplay.showAskPriceLine && hasLiveChartQuote && overlayLiveAsk !== null && overlayLiveAsk > 0
    ? overlayLiveAsk
    : null;
const overlayProjectionMetaKey = chartProjectionQuote
  ? `${chartProjectionQuote.profitCurrency ?? ''}:${chartProjectionQuote.baseCurrency ?? ''}:${chartProjectionQuote.contractSize ?? ''}:${chartProjectionQuote.point ?? ''}:${chartProjectionQuote.tickSize ?? ''}:${chartProjectionQuote.tickValue ?? ''}`
  : '';

// The highest point a position line's label may reach, so it stays below the symbol header at
// the top of the chart (when that header is shown).
// Keep price-anchored position controls clear of the native ticker/OHLC overlay.
// Use its measured height so larger text and compact panes retain clearance.
const chartPositionControlMinTop = chartDisplay.showTicker || showChartMetaRow
  ? Math.ceil(CHART_SYMBOL_HEADER_BASE_TOP + (chartSymbolHeaderHeight || 64 * fontScale) + 8)
  : 0;

// All horizontal price lines drawn over the chart: open positions, SL/TP (stop loss / take
// profit), pending orders (orders waiting for a price), alerts, the Ask line and the new-order
// preview lines.
const overlayPriceLines = useMemo(
  () => {
    // Saved settings not loaded yet: show only the new-order preview lines.
    if (!preferencesHydrated) {
      return chartTradePreviewLines;
    }

    const seededOverlayBid = overlayLiveBidRef.current;
    const seededOverlayAsk = overlayLiveAskRef.current;
    const seededProjectionQuote = chartProjectionQuoteRef.current;

    // Build the lines for positions, orders and alerts, with live prices, account currency,
    // decimals and the rules for dragging and disabling actions.
    // Candle/history markers are built by the static memo above. This payload
    // call is intentionally price-lines-only, so quote/P&L commits cannot scan
    // closed history or sort the full candle series.
    const basePayload = buildChartOverlayPayload({
      chartSymbol,
      candles: EMPTY_DISPLAY_CANDLES,
      positions,
      orders,
      alerts,
      colors: resolvedChartColors,
      sellColor: T.trading.sell.primary,
      liveBid: hasLiveChartQuote ? seededOverlayBid : null,
      liveAsk: hasLiveChartQuote ? seededOverlayAsk : null,
      liveQuote: hasLiveChartQuote
        ? seededProjectionQuote
        : (seededProjectionQuote
            ? { ...seededProjectionQuote, bid: undefined, ask: undefined }
            : undefined),
      conversionQuotes: chartConversionQuotes,
      showOnChart: chartShowOnChart,
      activeTool: CHART_NO_DRAWING_TOOL,
      allowPositionStopDragging: !existingPositionModifyBackendLocked,
      accountCurrency: accountSummary?.currency,
      priceDigits: displayDecimals,
      volumeStep: tradeVolumeBounds.stepVolume,
      positionControlScope: chartPositionControlScope,
      positionModifyDisabledReason: existingPositionModifyBackendLocked ? getActiveSltpUnavailableMessage() : undefined,
      positionTradingDisabledReason: isActiveSessionInvestorReadOnly() ? INVESTOR_READ_ONLY_MESSAGE : undefined,
      fontScale,

    });

    // Open-position lines with controls get the minimum label height, to keep them below the
    // header.
    const headerSafePriceLines = basePayload.priceLines.map((line) => (
      line.id.startsWith('open-')
        ? { ...line, labelMinTop: chartPositionControlMinTop }
        : line
    ));

    // "Show Ask line" is on and a live Ask (buy price) is known: add a dashed red Ask line.
    if (activeOverlayAskLinePrice !== null) {
      headerSafePriceLines.push({
        id: 'live-ask', price: activeOverlayAskLinePrice, color: T.trading.sell.primary,
        lineWidth: 1, lineStyle: 2, axisLabelVisible: false, labelPlacement: 'line',
        title: `ASK @ ${activeOverlayAskLinePrice.toFixed(displayDecimals)}`
      });
    }

    // While the user drags an SL or TP line, show it at the dragged price with an updated label.
    const previewDragKeys = Object.keys(chartPositionStopDragPreviews);
    const matchedPreviewDragKeys = new Set<string>();
    const basePriceLines = previewDragKeys.length === 0
      ? headerSafePriceLines
      : headerSafePriceLines.map((line) => {
        // Lines that cannot be dragged stay as they are.
        if (!line.dragKey) {
          return line;
        }

        // The dragged price and which position and which level (SL or TP) the line belongs to.
        const previewPrice = chartPositionStopDragPreviews[line.dragKey];
        const target = parseChartPositionStopDragKey(line.dragKey);

        // No usable dragged price for this line: keep it unchanged.
        if (
          !target ||
          !Number.isFinite(previewPrice) ||
          previewPrice <= 0
        ) {
          return line;
        }

        // Find the position to get its open price.
        const position = positions.find(
          (item) => String(item.id) === target.positionId,
        );

        const entryPrice = Number(position?.openPrice);

        // Position gone or without an open price: keep the line unchanged.
        if (!position || !Number.isFinite(entryPrice) || entryPrice <= 0) {
          return line;
        }

        matchedPreviewDragKeys.add(line.dragKey);

        // Label text for the dragged level (converted into accountCurrency + exact broker points),
        // or just the price when that cannot be worked out.
        const dragProjectionOptions: TpSlProjectionOptions = {
          accountCurrency,
          position,
          quote: seededProjectionQuote,
          digits: displayDecimals,
          point: seededProjectionQuote?.point,
          conversionQuotes: chartConversionQuotes,
        };
        const dragDetails = calculatePositionTargetPnlDetails({
          symbol: position.symbol,
          side: position.side,
          volume: Number(position.volume),
          entryPrice,
          targetPrice: previewPrice,
          ...dragProjectionOptions,
        });
        const pointsValueLabel = formatTpSlOverlayValueLabel(
          position.symbol,
          position.side,
          entryPrice,
          previewPrice,
          Number(position.volume),
          dragProjectionOptions,
        );

        const valueLabel = pointsValueLabel || previewPrice.toFixed(displayDecimals);

        // The same line, moved to the dragged price, with new label texts.
        return {
          ...line,
          price: previewPrice,
          title: pointsValueLabel
            ? formatTpSlOverlayLabel(
              target.kind,
              position.symbol,
              position.side,
              entryPrice,
              previewPrice,
              Number(position.volume),
              dragProjectionOptions,
            )
            : target.kind.toUpperCase() + ' ' + valueLabel,
          labelSideText: target.kind.toUpperCase(),
          labelValueText: valueLabel,
          labelValueColor: line.color,
          ...(dragDetails ? {
            dragPnlFactor: dragDetails.factor,
            dragEntryPrice: entryPrice,
            dragPositionSide: position.side,
            dragPointSize: dragDetails.pointSize,
            dragCurrency: dragDetails.currency,
            dragReferencePrice: dragDetails.referencePrice,
            dragSelfConverted: dragDetails.selfConverted,
          } : {}),
        };
      });

    // Synthesize a temporary SL/TP drag preview line when the user press-holds and drags from an
    // open trade that did not yet have a broker SL or TP line on the chart.
    const synthesizedStopPreviewLines: ChartOverlayPriceLine[] = previewDragKeys.flatMap((dragKey) => {
      if (matchedPreviewDragKeys.has(dragKey)) {
        return [];
      }

      const previewPrice = chartPositionStopDragPreviews[dragKey];
      const target = parseChartPositionStopDragKey(dragKey);
      if (!target || !Number.isFinite(previewPrice) || previewPrice <= 0) {
        return [];
      }

      const position = positions.find(
        (item) => String(item.id) === target.positionId,
      );
      const entryPrice = Number(position?.openPrice);
      if (!position || !Number.isFinite(entryPrice) || entryPrice <= 0) {
        return [];
      }

      const synthProjectionOptions: TpSlProjectionOptions = {
        accountCurrency,
        position,
        quote: seededProjectionQuote,
        digits: displayDecimals,
        point: seededProjectionQuote?.point,
        conversionQuotes: chartConversionQuotes,
      };
      const synthDetails = calculatePositionTargetPnlDetails({
        symbol: position.symbol,
        side: position.side,
        volume: Number(position.volume),
        entryPrice,
        targetPrice: previewPrice,
        ...synthProjectionOptions,
      });
      const pointsValueLabel = formatTpSlOverlayValueLabel(
        position.symbol,
        position.side,
        entryPrice,
        previewPrice,
        Number(position.volume),
        synthProjectionOptions,
      );
      const valueLabel = pointsValueLabel || previewPrice.toFixed(displayDecimals);
      const stopColor = target.kind === 'tp'
        ? (resolvedChartColors.tradeTpSl || '#4597FF')
        : (resolvedChartColors.tradeStopOut || '#F23645');
      const title = pointsValueLabel
        ? formatTpSlOverlayLabel(
          target.kind,
          position.symbol,
          position.side,
          entryPrice,
          previewPrice,
          Number(position.volume),
          synthProjectionOptions,
        )
        : target.kind.toUpperCase() + ' ' + valueLabel;

      return [{
        id: `${target.kind}-${position.id}`,
        price: previewPrice,
        color: stopColor,
        lineWidth: 1,
        lineStyle: CHART_LINE_STYLE.Dashed,
        axisLabelVisible: true,
        title,
        labelSideText: target.kind.toUpperCase(),
        labelValueText: valueLabel,
        labelSideColor: stopColor,
        labelValueColor: stopColor,
        labelPlacement: 'line',
        dragKey,
        ...(synthDetails ? {
          dragPnlFactor: synthDetails.factor,
          dragEntryPrice: entryPrice,
          dragPositionSide: position.side,
          dragPointSize: synthDetails.pointSize,
          dragCurrency: synthDetails.currency,
          dragReferencePrice: synthDetails.referencePrice,
          dragSelfConverted: synthDetails.selfConverted,
        } : {}),
        positionControl: {
          ...chartPositionControlScope,
          positionId: position.id,
          symbol: position.symbol,
          positionKey: positionControlKey(
            chartPositionControlScope.sessionScope,
            position.id,
            position.symbol,
          ),
          fontScale,
          modifyDisabledReason: existingPositionModifyBackendLocked
            ? getActiveSltpUnavailableMessage()
            : undefined,
          tradingDisabledReason: isActiveSessionInvestorReadOnly()
            ? INVESTOR_READ_ONLY_MESSAGE
            : undefined,
        },
      }];
    });

    const combinedBasePriceLines = synthesizedStopPreviewLines.length > 0
      ? [...basePriceLines, ...synthesizedStopPreviewLines]
      : basePriceLines;

    // No new-order preview lines: done.
    if (chartTradePreviewLines.length === 0) {
      return combinedBasePriceLines;
    }

    // Preview lines that belong to an existing position (its SL/TP being edited) get that
    // position's control scope, so their buttons work.
    const scopedPreviewLines = chartTradePreviewLines.map(line => {
      const target = parseChartPositionStopDragKey(line.dragKey);
      if (!target) return line;
      const position = positions.find(row => String(row.id) === target.positionId);
      if (!position) return line;

      return {
        ...line, positionControl: {
          ...chartPositionControlScope, positionId: position.id, symbol: position.symbol,
          positionKey: positionControlKey(chartPositionControlScope.sessionScope, position.id, position.symbol), fontScale,
          modifyDisabledReason: existingPositionModifyBackendLocked ? getActiveSltpUnavailableMessage() : undefined,
        }
      };
    });

    // Never render a duplicate trade-sheet preview line for an SL/TP dragKey already
    // represented by a position's live line or synthesized hold-drag preview.
    const baseDragKeys = new Set(
      combinedBasePriceLines
        .map((line) => line.dragKey)
        .filter((key): key is string => typeof key === 'string' && key.length > 0),
    );
    const dedupedScopedPreviewLines = scopedPreviewLines.filter(
      (line) => !(line.dragKey && baseDragKeys.has(line.dragKey)),
    );

    // Join all lines and sort them by price.
    return [...combinedBasePriceLines, ...dedupedScopedPreviewLines]
      .sort((left, right) => left.price - right.price);
  },
  [
    alerts,
    chartShowOnChart,
    chartSymbol,
    chartPositionStopDragPreviews,
    chartDisplay.showAskPriceLine,
    chartPositionControlScope,
    chartPositionControlMinTop,
    accountCurrency,
    accountSummary?.currency,
    activeOverlayAskLinePrice,
    chartConversionQuotes,
    displayDecimals,
    tradeVolumeBounds.stepVolume,
    fontScale,
    chartTradePreviewLines,
    existingPositionModifyBackendLocked,
    hasLiveChartQuote,
    orders,
    overlayProjectionMetaKey,
    positions,
    preferencesHydrated,
    resolvedChartColors,
    T.trading.sell.primary,
  ],
);

// Everything that is drawn over the candles, in one object for the WebView.
const overlayPayload = useMemo(() => ({
  priceLines: overlayPriceLines,
  markers: overlayMarkers,
  tradeHistorySegments: tradeHistoryOverlay.tradeHistorySegments,
}), [overlayMarkers, overlayPriceLines, tradeHistoryOverlay.tradeHistorySegments]);

// A short text of the line labels only. Open-position lines leave out their value text, because
// their live profit/loss changes all the time and is patched separately.
const overlayLabelSignature = useMemo(
  () => JSON.stringify(overlayPriceLines.map((line) => (
    line.id.startsWith('open-')
      ? {
        id: line.id,
        labelSideText: line.labelSideText,
        labelSideColor: line.labelSideColor,
        dragPnlFactor: line.dragPnlFactor,
        dragCurrency: line.dragCurrency,
        dragSelfConverted: line.dragSelfConverted,
      }
      : {
        id: line.id,
        title: line.title,
        labelSideText: line.labelSideText,
        labelValueText: line.labelValueText,
        labelSideColor: line.labelSideColor,
        labelValueColor: line.labelValueColor,
        dragPnlFactor: line.dragPnlFactor,
        dragCurrency: line.dragCurrency,
        dragSelfConverted: line.dragSelfConverted,
      }
  ))),
  [overlayPriceLines],
);

// Text that changes only when a line's place or look changes, not its live label values.
// Geometry-only signature (no live P/L text). Injecting the full overlay on
// every bid/ask tick forced DOM label wipe/rebuild and made the horizontal
// trade lines blink after place-order.
const overlayPriceLineGeometrySignature = useMemo(
  () => JSON.stringify(overlayPriceLines.map((line) => ({
    id: line.id,
    price: line.price,
    color: line.id.startsWith('open-') ? '' : line.color,
    lineWidth: line.lineWidth,
    lineStyle: line.lineStyle,
    labelPlacement: line.labelPlacement,
    labelMinTop: line.labelMinTop,
    dragKey: line.dragKey,
    positionControl: line.positionControl,
    pendingOrderControl: line.pendingOrderControl,
  }))),
  [overlayPriceLines],
);

// Same idea for the markers.
const overlayMarkerGeometrySignature = useMemo(
  () => JSON.stringify(overlayMarkers.map((marker) => ({
    id: marker.id,
    time: marker.time,
    position: marker.position,
    price: marker.price,
    color: marker.color,
    shape: marker.shape,
    text: marker.text,
    size: marker.size,
  }))),
  [overlayMarkers],
);

// Same idea for the trade history lines.
const overlayTradeHistoryGeometrySignature = useMemo(
  () => JSON.stringify(tradeHistoryOverlay.tradeHistorySegments.map((segment) => ({
    id: segment.id,
    fromTime: segment.fromTime,
    fromPrice: segment.fromPrice,
    toTime: segment.toTime,
    toPrice: segment.toPrice,
    color: segment.color,
    lineWidth: segment.lineWidth,
  }))),
  [tradeHistoryOverlay.tradeHistorySegments],
);

// All three together: when this text changes, the overlay must be sent again in full.
const overlayGeometrySignature = useMemo(
  () => `${overlayPriceLineGeometrySignature}|${overlayMarkerGeometrySignature}|${overlayTradeHistoryGeometrySignature}`,
  [
    overlayMarkerGeometrySignature,
    overlayPriceLineGeometrySignature,
    overlayTradeHistoryGeometrySignature,
  ],
);
overlayGeometrySignatureRef.current = overlayGeometrySignature;
overlayLabelSignatureRef.current = overlayLabelSignature;

// Updates only the live profit/loss text on the open-position labels for a new price, without
// redrawing the lines. Sending the full overlay on every price made the lines blink.
// ── DEBUG: Log overlay payload every time it changes ──
// Keep the ref in sync so the onMessage CHART_READY handler can
// immediately push the latest overlay without waiting for the effect.
const applyLiveChartTradeOverlayQuote = useCallback((quote: ChartTradeOverlayLiveQuote) => {
  if (replayBridge.isReplayActiveRef.current) return;
  // Work out the new label texts from the newest positions and the new Bid/Ask.
  const latestPositions = usePositionsState.getState().positions;
  const patches = buildChartOpenPositionLabelPatches({
    chartSymbol,
    positions: latestPositions,
    colors: resolvedChartColors,
    sellColor: T.trading.sell.primary,
    liveBid: quote.bid,
    liveAsk: quote.ask,
    liveQuote: quote,
    accountCurrency: accountSummary?.currency,
    conversionQuotes: chartConversionQuotes,
    showOnChart: chartShowOnChart,
  });

  // Keep the newest label texts, so a rebuilt overlay can reuse them.
  latestChartOpenPositionLabelPatchesRef.current = {
    contextKey: chartOpenPositionLabelPatchContextKey,
    patches,
  };

  // No open positions on this symbol: nothing to update.
  if (patches.length === 0) {
    return;
  }

  // Apply the texts to the kept overlay; stop when nothing changed.
  const currentPayload = overlayPayloadRef.current;
  const nextPayload = applyChartOpenPositionLabelPatches(currentPayload, patches);
  if (nextPayload === currentPayload) {
    return;
  }

  overlayPayloadRef.current = nextPayload;

  // Chart not ready: the kept overlay is sent later in full.
  if (!webViewRef.current || !webViewReady || !chartCanvasReady) {
    return;
  }

  // Send only the new label texts to the WebView.
  injectChartScript(`
      if (typeof updateOverlayTradeLabelValues === 'function') {
        updateOverlayTradeLabelValues(
          ${JSON.stringify(patches)},
          ${JSON.stringify(chartDataContextSig)}
        );
      }
    `);
}, [
  T.trading.sell.primary,
  chartCanvasReady,
  chartDataContextSig,
  injectChartScript,
  chartOpenPositionLabelPatchContextKey,
  accountSummary?.currency,
  chartConversionQuotes,
  chartShowOnChart,
  chartSymbol,
  resolvedChartColors,
  webViewReady,
]);

// Keeps the overlay box in step with the newest overlay. useLayoutEffect runs right after the
// screen is updated but before it is shown.
useLayoutEffect(() => {
  const latestPatches = latestChartOpenPositionLabelPatchesRef.current;

  // Symbol, positions or colors changed: the old label texts no longer fit, so start clean.
  if (latestPatches.contextKey !== chartOpenPositionLabelPatchContextKey) {
    latestChartOpenPositionLabelPatchesRef.current = {
      contextKey: chartOpenPositionLabelPatchContextKey,
      patches: [],
    };

    overlayPayloadRef.current = overlayPayload;
    return;
  }

  // Same setup: keep the newest live label texts on top of the rebuilt overlay.
  overlayPayloadRef.current = applyChartOpenPositionLabelPatches(
    overlayPayload,
    latestPatches.patches,
  );
}, [chartOpenPositionLabelPatchContextKey, overlayPayload]);

// Drawings sync: sends the saved drawings (trend lines, shapes, text ...) for this symbol and
// the selected drawing tool to the WebView, so the chart shows what the app has stored.
useEffect(() => {
  // Wait until the screen is visible, saved settings are loaded and the chart is ready.
  if (!isScreenFocused || !preferencesHydrated || !webViewReady || !chartCanvasReady || !webViewRef.current) {
    return;
  }

  // These exact drawings were already sent to the current chart build: nothing to do.
  const alreadySyncedForCurrentChart =
    lastInjectedDrawingSyncRef.current.signature === chartDrawingSignature &&
    lastInjectedDrawingSyncRef.current.epoch === chartReadyEpoch;

  if (alreadySyncedForCurrentChart) {
    return;
  }

  // The drawings just came FROM the WebView (the user drew or moved something there). The
  // WebView already shows them, so sending them back would only cause extra work; just mark them
  // as synced.
  const signatureCameFromWebView =
    lastWebViewDrawingSignatureRef.current === chartDrawingSignature &&
    lastInjectedDrawingSyncRef.current.epoch === chartReadyEpoch;

  if (signatureCameFromWebView) {
    lastInjectedDrawingSyncRef.current = { signature: chartDrawingSignature, epoch: chartReadyEpoch };
    return;
  }

  // With split chart windows, a drawing tool belongs to the pane where it was chosen. If another
  // pane is active now, or "lock all" is on, the WebView gets no drawing tool.
  const drawingOwnerMismatch = shouldReleaseChartWindowOwnedAction(
    chartDrawingToolOwnerPaneIdRef.current,
    chartWindows.activePane.id,
  );

  const bridgedTool = chartLockAll || drawingOwnerMismatch
    ? CHART_NO_DRAWING_TOOL
    : activeTool;

  // Start drawing right away only when the user is actively in drawing mode with a real drawing
  // tool.
  const shouldStartDrawing =
    !chartLockAll
    && !drawingOwnerMismatch
    && chartDrawingInputActive
    && isChartDrawingInputTool(bridgedTool);

  if (chartDrawingRecords.length > 0 || bridgedTool !== CHART_NO_DRAWING_TOOL) {
    ensureChartDrawingToolsLoaded();
  }

  // Tell the WebView the active pane, whether to show drawing descriptions, the full drawings
  // list and the drawing tool to use.
  const didInjectDrawings = injectChartScript(`
      window.__rtx5ChartWindowPaneId = ${JSON.stringify(chartWindows.activePane.id)};
      if (typeof setShowObjectDescriptions === 'function') {
        setShowObjectDescriptions(${chartDisplay.showObjectDescriptions === true});
      }
      if (typeof setSerializedDrawings === 'function') {
        setSerializedDrawings(${JSON.stringify(chartDrawingRecords)});
      }
      if (typeof setDrawingTool === 'function') {
        setDrawingTool(${JSON.stringify(bridgedTool)}, { startDrawing: ${shouldStartDrawing} });
      }
    `);

  // Remember what was sent and for which chart build.
  if (didInjectDrawings) {
    lastInjectedDrawingSyncRef.current = { signature: chartDrawingSignature, epoch: chartReadyEpoch };
  }
}, [
  activeTool,
  chartCanvasReady,
  chartDisplay.showObjectDescriptions,
  chartDrawingInputActive,
  chartDrawingRecords,
  chartDrawingSignature,
  chartReadyEpoch,
  chartLockAll,
  chartWindows.activePane.id,
  ensureChartDrawingToolsLoaded,
  injectChartScript,
  isAppForeground,
  isScreenFocused,
  preferencesHydrated,
  webViewReady,
]);

// Sends the whole overlay (price lines, markers, trade history lines) to the WebView. This runs
// only when the shape of the overlay changes, not on every live price.
// ── Chart Overlays Bridge ───────────────────────────────────────
// Geometry inject (new/close trade, SL/TP price change) — rare.
// Depends on geometry signature only so live P/L text does not re-push.
const lastChartOverlayInjectAtRef = useRef(0);
const lastInjectedOverlayResyncSigRef = useRef('');
const lastTrackedChartPositionIdsRef = useRef<Set<string>>(new Set());
const lastInjectedOpenPositionLineCountRef = useRef(0);
const lastInjectedTradeHistoryCountRef = useRef(0);

// Immediately purge closed open/SL/TP lines from the Chart WebView even while the
// Chart tab is hidden (e.g. user ran Close All / Close Profitable / Close Losing from Trade),
// so navigating back to Chart never shows stale closed positions or blocks waiting for a rebuild.
useEffect(() => {
  const seedIds = new Set<string>();
  for (const pos of usePositionsState.getState().positions) {
    if (pos && pos.id != null) {
      seedIds.add(String(pos.id));
    }
  }
  lastTrackedChartPositionIdsRef.current = seedIds;

  const unsubscribe = usePositionsState.subscribe((state) => {
    // Do not let live account position removals erase simulated Bar Replay overlays.
    if (replayBridge.isReplayActiveRef.current) {
      return;
    }
    const currentIds = new Set<string>();
    for (const pos of state.positions) {
      if (pos && pos.id != null) {
        currentIds.add(String(pos.id));
      }
    }

    const prevIds = lastTrackedChartPositionIdsRef.current;
    const removedIds: string[] = [];
    for (const id of prevIds) {
      if (!currentIds.has(id)) {
        removedIds.push(id);
      }
    }
    lastTrackedChartPositionIdsRef.current = currentIds;

    if (removedIds.length === 0) {
      return;
    }

    if (!isScreenFocusedRef.current) {
      retainedChartPositionsRef.current = state.positions;
      retainedKnownOpenPositionsRef.current = state.knownOpenPositions;
    }

    const removedSet = new Set(removedIds);
    const isRemovedLine = (line: ChartOverlayPriceLine): boolean => {
      const id = line?.id;
      if (!id) return false;
      if (id.startsWith('open-')) return removedSet.has(id.slice(5));
      if (id.startsWith('sl-')) return removedSet.has(id.slice(3));
      if (id.startsWith('tp-')) return removedSet.has(id.slice(3));
      return false;
    };

    const currentPayload = overlayPayloadRef.current;
    if (currentPayload && Array.isArray(currentPayload.priceLines)) {
      const filteredLines = currentPayload.priceLines.filter(
        (line: ChartOverlayPriceLine) => !isRemovedLine(line),
      );
      if (filteredLines.length !== currentPayload.priceLines.length) {
        overlayPayloadRef.current = {
          ...currentPayload,
          priceLines: filteredLines,
        };
      }
    }

    if (webViewReady && chartCanvasReady && webViewRef.current && isAppForegroundRef.current) {
      injectChartScript(`
        if (typeof removeClosedPositionOverlays === 'function') {
          removeClosedPositionOverlays(
            ${JSON.stringify(removedIds)},
            ${JSON.stringify(chartDataContextSigRef.current)}
          );
        }
      `);
    }
  });

  return unsubscribe;
}, [chartCanvasReady, injectChartScript, webViewReady]);

useEffect(() => {
  // Chart not in use, backgrounded, frozen in Bar Replay, or not ready yet.
  if (!chartRuntimeActive || !isAppForeground || !webViewReady || !chartCanvasReady || !webViewRef.current || replayBridge.isReplayDataFrozen) {
    return;
  }

  const countOpenPositionLines = (payload: typeof overlayPayload) =>
    (payload.priceLines ?? []).reduce(
      (count, line) => (line.id.startsWith('open-') ? count + 1 : count),
      0,
    );

  const countTradeHistoryItems = (payload: typeof overlayPayload) =>
    (payload.markers?.length ?? 0) + (payload.tradeHistorySegments?.length ?? 0);

  const injectOverlay = (payload: typeof overlayPayload) => {
    if (!webViewRef.current || !isAppForegroundRef.current || AppState.currentState === 'background') return;
    const js = `
        if (typeof setChartOverlays === 'function') {
          setChartOverlays(
            ${JSON.stringify(payload)},
            ${JSON.stringify(chartDataContextSig)}
          );
        }
      `;

    if (injectChartScript(js)) {
      lastChartOverlayInjectAtRef.current = Date.now();
      lastInjectedOverlayResyncSigRef.current = `${chartDataContextSig}:${chartReadyEpoch}:${overlayGeometrySignature}`;
      lastInjectedOverlayLabelKeyRef.current = `${chartDataContextSig}:${chartReadyEpoch}:${overlayLabelSignatureRef.current}:${chartOpenPositionLabelPatchContextKeyRef.current}`;
      lastInjectedOpenPositionLineCountRef.current = countOpenPositionLines(payload);
      lastInjectedTradeHistoryCountRef.current = countTradeHistoryItems(payload);
    }
  };

  let activeResyncInterval: ReturnType<typeof setInterval> | null = null;
  let activeResyncFallbackPayload: typeof overlayPayload | null = null;
  let resyncEffectDisposed = false;

  const stopResyncInterval = () => {
    if (activeResyncInterval !== null) {
      clearInterval(activeResyncInterval);
      activeResyncInterval = null;
    }
  };

  const startResyncInterval = (fallbackPayload: typeof overlayPayload) => {
    stopResyncInterval();
    const hasOverlayContent =
      (fallbackPayload.priceLines?.length ?? 0) > 0
      || (fallbackPayload.markers?.length ?? 0) > 0
      || (fallbackPayload.tradeHistorySegments?.length ?? 0) > 0;

    if (!hasOverlayContent) {
      activeResyncFallbackPayload = null;
      return null;
    }

    activeResyncFallbackPayload = fallbackPayload;
    if (resyncEffectDisposed || AppState.currentState === 'background') {
      return null;
    }

    // Self-repair: only re-serialize & inject overlays when the signature has changed since
    // the last confirmed injection (WebView already runs its own 4s self-heal watchdog).
    // Self-heal only on geometry path (not on every P/L tick).
    return setInterval(() => {
      if (
        !webViewRef.current
        || !isAppForegroundRef.current
        || (Platform.OS === 'ios' && chartViewportTouchActiveRef.current)
      ) {
        return;
      }

      const resyncSig = `${chartDataContextSig}:${chartReadyEpoch}:${overlayGeometrySignature}`;
      if (lastInjectedOverlayResyncSigRef.current === resyncSig) {
        return;
      }
      lastInjectedOverlayResyncSigRef.current = resyncSig;

      const payload = overlayPayloadRef.current ?? fallbackPayload;
      injectChartScript(`
          if (typeof setChartOverlays === 'function') {
            setChartOverlays(
              ${JSON.stringify(payload)},
              ${JSON.stringify(chartDataContextSig)}
            );
          }
        `);
    }, 30000);
  };

  const overlayResyncAppStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'background') {
      stopResyncInterval();
    } else if (nextState === 'active' && !resyncEffectDisposed && activeResyncFallbackPayload) {
      activeResyncInterval = startResyncInterval(
        overlayPayloadRef.current ?? activeResyncFallbackPayload,
      );
    }
  });

  // Diagnostics after the user changed a position's SL/TP: log once that the chart was redrawn
  // with the saved (or server-corrected) levels.
  const modifyState = chartModifyTicketStateRef.current;
  const selectedTicket = selectedChartPositionTicket;
  const eligibleRepaintPhase =
    modifyState.phase === 'saved' ||
    modifyState.phase === 'changed_elsewhere' ||
    modifyState.phase === 'position_unavailable';

  // Only for a selected position whose change was finished and confirmed by a server update.
  if (
    selectedTicket &&
    eligibleRepaintPhase &&
    modifyState.latestEligibleSequence >= modifyState.reconciliationFloorSequence &&
    modifyState.latestEligibleSequence > 0
  ) {
    // Log each finished change only once.
    const telemetryKey = [
      selectedTicket,
      modifyState.latestEligibleSequence,
      modifyState.phase,
      overlayGeometrySignature,
    ].join(':');

    if (lastModifyChartRepaintTelemetryRef.current !== telemetryKey) {
      lastModifyChartRepaintTelemetryRef.current = telemetryKey;
      const capture = captureActiveBrokerSession();
      recordMarketDataEvent('modify_position', {
        phase: 'chart_repaint_dispatched',
        brokerId: capture?.session.brokerId,
        ticket: selectedTicket,
        attemptId: modifyState.activeAttemptId,
        reconciliationSequence: modifyState.latestEligibleSequence,
        outcome: modifyState.phase,
        symbol: chartSymbol,
      });
    }
  }

  // Use the kept overlay (it already holds the newest live label texts).
  const latestPayload = overlayPayloadRef.current ?? overlayPayload;
  const currentOverlayResyncSig = `${chartDataContextSig}:${chartReadyEpoch}:${overlayGeometrySignature}`;
  if (lastInjectedOverlayResyncSigRef.current === currentOverlayResyncSig) {
    const resyncInterval = startResyncInterval(latestPayload);
    activeResyncInterval = resyncInterval;
    return () => {
      resyncEffectDisposed = true;
      overlayResyncAppStateSub?.remove();
      stopResyncInterval();
    };
  }
  const nowMs = Date.now();
  const nextOpenLineCount = countOpenPositionLines(latestPayload);
  const nextTradeHistoryCount = countTradeHistoryItems(latestPayload);
  const openLinesChanged = nextOpenLineCount !== lastInjectedOpenPositionLineCountRef.current;
  const tradeHistoryChanged = nextTradeHistoryCount !== lastInjectedTradeHistoryCountRef.current;
  const shouldCoalesceOverlay =
    !openLinesChanged &&
    !tradeHistoryChanged &&
    (isMarketOrderBurstActive() || nowMs - lastChartOverlayInjectAtRef.current < 120);

  if (shouldCoalesceOverlay) {
    const delayMs = isMarketOrderBurstActive()
      ? 120
      : Math.max(16, 120 - (nowMs - lastChartOverlayInjectAtRef.current));

    const timerHandle = setTimeout(() => {
      if (resyncEffectDisposed || AppState.currentState === 'background') return;
      const currentPayload = overlayPayloadRef.current ?? overlayPayload;
      injectOverlay(currentPayload);
      activeResyncInterval = startResyncInterval(currentPayload);
    }, delayMs);

    return () => {
      resyncEffectDisposed = true;
      clearTimeout(timerHandle);
      overlayResyncAppStateSub?.remove();
      stopResyncInterval();
    };
  }

  injectOverlay(latestPayload);
  const resyncInterval = startResyncInterval(latestPayload);
  activeResyncInterval = resyncInterval;

  // Cleanup: stop the repeat.
  return () => {
    resyncEffectDisposed = true;
    overlayResyncAppStateSub?.remove();
    stopResyncInterval();
  };

  // overlayPayload intentionally omitted: geometry signature is the gate.
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [
  chartRuntimeActive,
  isAppForeground,
  overlayGeometrySignature,
  webViewReady,
  chartCanvasReady,
  chartDataContextSig,
  chartReadyEpoch,
  chartModifyTicketState.latestEligibleSequence,
  chartModifyTicketState.phase,
  chartSymbol,
  injectChartScript,
  marketOrderBurstDrainEpoch,
  overlaySyncRevision,
  replayBridge.isReplayDataFrozen,
  selectedChartPositionTicket,
]);

// Sends only the label texts of the overlay again when they change (for example a new SL value).
// Live profit/loss texts are updated faster through the live label path instead.
// Structural/fallback label sync. Live open-position P/L bypasses this
// parent effect through ChartTradeOverlayLiveBridge at zero-delay cadence.
useEffect(() => {
  // Chart not in use, backgrounded, frozen in Bar Replay, or not ready yet.
  if (!chartRuntimeActive || !isAppForeground || !webViewReady || !chartCanvasReady || !webViewRef.current || replayBridge.isReplayDataFrozen) {
    return;
  }

  // No lines and no markers: nothing to label.
  const latestPayload = overlayPayloadRef.current;
  if (!latestPayload?.priceLines?.length && !latestPayload?.markers?.length) {
    return;
  }

  // Skip if CHART_READY or setChartOverlays already pushed this exact label state for this epoch.
  const nextLabelSyncKey = `${chartDataContextSig}:${chartReadyEpoch}:${overlayLabelSignature}:${chartOpenPositionLabelPatchContextKey}`;
  if (lastInjectedOverlayLabelKeyRef.current === nextLabelSyncKey) {
    return;
  }
  lastInjectedOverlayLabelKeyRef.current = nextLabelSyncKey;

  try {
    const geometryAlreadySynced =
      lastInjectedOverlayResyncSigRef.current === `${chartDataContextSig}:${chartReadyEpoch}:${overlayGeometrySignatureRef.current}`;
    const priceLines: ChartOverlayPriceLine[] = Array.isArray(latestPayload.priceLines)
      ? latestPayload.priceLines
      : [];

    if (geometryAlreadySynced && priceLines.length > 0) {
      const labelPatches = priceLines.map((line) => ({
        id: line.id,
        title: line.title,
        labelSideText: line.labelSideText,
        labelValueText: line.labelValueText,
        labelSideColor: line.labelSideColor,
        labelValueColor: line.labelValueColor,
        color: line.color,
      }));
      injectChartScript(`
        if (typeof updateOverlayTradeLabelValues === 'function') {
          updateOverlayTradeLabelValues(
            ${JSON.stringify(labelPatches)},
            ${JSON.stringify(chartDataContextSig)}
          );
        }
      `);
      return;
    }

    injectChartScript(`
        if (typeof updateOverlayTradeLabels === 'function') {
          updateOverlayTradeLabels(
            ${JSON.stringify(latestPayload)},
            ${JSON.stringify(chartDataContextSig)}
          );
        }
      `);
  } catch (_e) {
    /* WebView may have been disposed */
  }
}, [
  chartCanvasReady,
  chartDataContextSig,
  chartOpenPositionLabelPatchContextKey,
  chartReadyEpoch,
  chartRuntimeActive,
  overlayLabelSignature,
  replayBridge.isReplayDataFrozen,
  webViewReady,
]);

// Values used by the drawing code below: the symbol without slashes, its full name (for example
// "Euro vs US Dollar") and its category.
const displaySymbol = chartSymbol.replace(/\//g, '');
const symbolName = resolveChartSymbolFullName(chartSymbol);
const symbolCategory = resolveChartSymbolCategory(chartSymbol);

// Show the Sell / lot / Buy footer when quick trading buttons are on, or while the SL/TP panel
// is open.
const showChartMarketExecutionFooter =
  chartDisplay.showQuickTradingButtons || chartDirectProtectionActive;

// True when the chart is split into windows stacked on top of each other (each window is short).
const compactVerticalChartWindow =
  chartWindows.isSplit && chartWindows.state.layout === 'vertical';

// A drawing tool is chosen: the pencil button in the header turns blue.
const isDrawingToolActive = isChartDrawingInputTool(activeTool) || isChartDrawingInputTool(pendingChartDrawingTool);
const compactHeaderDrawingIconColor = isDrawingToolActive ? BLUE : HEADER_CONTROL_COLOR;

// The SL/TP button is locked when the user is not logged in or the server does not allow it now.
const chartSlTpBackendLocked = !isLoggedIn || isChartTradePanelBackendLocked();

// Small confirmation bar shown after a trade is placed from the chart: symbol, side (Buy/Sell),
// lots and a "done" button. The colored left edge is blue for Buy and red for Sell.
// Shared by two mount points: inline in the chart layer (normal flow) and
// through ChartTradeFeedbackPortal while the SL/TP trade sheet is open, so
// the confirmation is visible ABOVE the sheet where the trade was placed.
const renderChartTradeReceiptBar = (receipt: NonNullable<typeof chartTradeReceipt>) => (
  <View
    pointerEvents="box-none"
    style={styles.chartTradeReceiptHost}
  >
    {/* Screen readers announce the confirmation once it appears (polite alert). */}
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
      accessibilityLabel={
        `${receipt.symbol}, ${receipt.sideAccessibilityLabel}, `
        + `${receipt.volumeLabel} lots, ${receipt.doneLabel}`
      }
      style={[
        styles.chartTradeReceiptBar,
        {
          borderLeftColor: receipt.side === 'buy'
            ? BLUE
            : T.trading.sell.primary,
        },
      ]}
    >
      {/* Symbol name. */}
      <Text style={styles.chartTradeReceiptSymbol} numberOfLines={1}>
        {receipt.symbol}
      </Text>

      {/* Side text (Buy or Sell) in the side color. */}
      <Text
        style={[
          styles.chartTradeReceiptSide,
          {
            color: receipt.side === 'buy'
              ? BLUE
              : T.trading.sell.primary,
          },
        ]}
        numberOfLines={1}
      >
        {receipt.sideAccessibilityLabel}
      </Text>

      {/* Volume in lots (a lot is the trade size unit). */}
      <Text style={styles.chartTradeReceiptVolume} numberOfLines={1}>
        {receipt.volumeLabel}
      </Text>

      {/* "done" button: closes the confirmation. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss trade confirmation"
        hitSlop={10}
        onPress={handleTradeFeedbackClose}
        style={styles.chartTradeReceiptDoneButton}
      >
        <Text style={styles.chartTradeReceiptDone} numberOfLines={1}>
          done
        </Text>
      </Pressable>
    </View>
  </View>
);

// Keep the exact Android-style horizontally scrollable 44pt toolbar buttons, while calibrating
// the uniform columnGap to the measured viewport width so an exact whole number of icons is
// visible at rest (zero icons half-cut at the right edge on any iPhone or Android screen) and
// scrolling horizontally smoothly reveals the remaining options.
const COMPACT_HEADER_TOOLBAR_SLOT_COUNT = isBarReplayAllowed ? 8 : 7;
const COMPACT_HEADER_TOOLBAR_SLOT_WIDTH = 44;
const COMPACT_HEADER_TOOLBAR_PAD_LEFT = 6;
const COMPACT_HEADER_TOOLBAR_PAD_RIGHT = 14;
const COMPACT_HEADER_TOOLBAR_DEFAULT_GAP = 10;
const COMPACT_HEADER_TOOLBAR_MIN_GAP = 8;
const compactHeaderEffectiveViewportWidth =
  compactHeaderActionsViewportWidth > 0
    ? compactHeaderActionsViewportWidth
    : Math.max(0, screenWidth - safeInsets.left - safeInsets.right - 148);
const compactHeaderAllIconsNaturalWidth =
  COMPACT_HEADER_TOOLBAR_PAD_LEFT +
  COMPACT_HEADER_TOOLBAR_SLOT_COUNT * COMPACT_HEADER_TOOLBAR_SLOT_WIDTH +
  (COMPACT_HEADER_TOOLBAR_SLOT_COUNT - 1) * COMPACT_HEADER_TOOLBAR_DEFAULT_GAP +
  COMPACT_HEADER_TOOLBAR_PAD_RIGHT;
const compactHeaderColumnGap = (() => {
  if (
    compactHeaderEffectiveViewportWidth <= 0 ||
    compactHeaderEffectiveViewportWidth >= compactHeaderAllIconsNaturalWidth
  ) {
    return COMPACT_HEADER_TOOLBAR_DEFAULT_GAP;
  }
  const minStride = COMPACT_HEADER_TOOLBAR_SLOT_WIDTH + COMPACT_HEADER_TOOLBAR_MIN_GAP;
  const visibleWholeSlots = Math.max(
    1,
    Math.min(
      COMPACT_HEADER_TOOLBAR_SLOT_COUNT - 1,
      Math.floor((compactHeaderEffectiveViewportWidth + 2 - COMPACT_HEADER_TOOLBAR_PAD_LEFT) / minStride),
    ),
  );
  const wholeSlotStride = Math.ceil(
    (compactHeaderEffectiveViewportWidth + 2 - COMPACT_HEADER_TOOLBAR_PAD_LEFT) / visibleWholeSlots,
  );
  return Math.max(COMPACT_HEADER_TOOLBAR_MIN_GAP, wholeSlotStride - COMPACT_HEADER_TOOLBAR_SLOT_WIDTH);
})();
// Toolbar buttons in the chart header: crosshair, timeframe, SL/TP, One-Click trading, drawing
// tools and "more". Each tap goes through the chart-windows router, so with split windows it
// acts on the selected pane.
const renderCompactHeaderToolbar = () => (
  <>
    {/* Crosshair button: shows a cursor on the chart to read the price and time under the finger. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        testID="chart-crosshair-toggle"
        accessibilityRole="button"
        accessibilityLabel={t('Crosshair')}
        accessibilityHint={activeTool === CHART_CROSSHAIR_TOOL
          ? 'Drag to move the cursor; tap to measure price and time'
          : 'Show the chart cursor to inspect price and time'}
        accessibilityState={{ selected: activeTool === CHART_CROSSHAIR_TOOL }}
        style={styles.chartCrosshairButton}
        onPress={() => routeChartWindowToolbarAction('crosshair')}
        latencyLabel="chart.crosshair.toggle"
      >
        <TvCrosshair
          size={CHART_HEADER_ICON_SIZE}
          strokeWidth={2}
          color={HEADER_CONTROL_COLOR}
          active={activeTool === CHART_CROSSHAIR_TOOL}
        />
      </Pressable>
    </View>

    {/* Timeframe button: shows the timeframe on screen (M1, H1 ...) and opens the timeframe
          picker. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Select Timeframe')}
        style={styles.toolbarTimeframeButton}
        onPress={() => routeChartWindowToolbarAction('timeframe')}
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Text style={styles.compactHeaderTimeframeText} numberOfLines={1} allowFontScaling={false}>
          {visibleChartTimeframe}
        </Text>
      </Pressable>
    </View>

    {/* Bar Replay button: opens/exits historical Bar Replay & simulated paper trading (logged-in only). */}
    {isBarReplayAllowed ? (
      <View style={styles.compactHeaderToolbarSlot}>
        <Pressable
          testID="chart-bar-replay-toggle"
          accessibilityRole="button"
          accessibilityLabel={t('Bar Replay')}
          accessibilityState={{ selected: replayBridge.isReplayActive }}
          style={styles.toolbarIconButton}
          onPress={() => routeChartWindowToolbarAction('replay')}
          latencyLabel="chart.replay.toggle"
          hitSlop={8}
          unstable_pressDelay={0}
        >
          <TvReplay
            size={CHART_HEADER_ICON_SIZE}
            color={replayBridge.isReplayActive ? BLUE : HEADER_CONTROL_COLOR}
            active={replayBridge.isReplayActive}
            playing={replayBridge.isReplayPlaying}
          />
        </Pressable>
      </View>
    ) : null}

    {/* SL/TP button: opens the panel to place a market trade with stop loss / take profit. It
          shows a small lock and is disabled when SL/TP is not allowed. It reacts as soon as the
          finger touches it, to feel instant. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={chartSlTpBackendLocked ? 'SL/TP locked' : 'SL/TP'}
        accessibilityState={{
          disabled: chartSlTpBackendLocked,
          selected: showChartTradeSheet,
        }}
        disabled={chartSlTpBackendLocked}
        style={[
          styles.toolbarTradeButton,
          chartSlTpBackendLocked && styles.toolbarTradeButtonLocked,
        ]}
        onPress={() => routeChartWindowToolbarAction('sltp')}
        latencyLabel="chart.sltp.open"
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <TvTradeClock
          size={CHART_HEADER_ICON_SIZE}
          color={showChartTradeSheet ? BLUE : HEADER_CONTROL_COLOR}
          active={showChartTradeSheet}
        />

        {/* Lock icon when locked. */}
        {chartSlTpBackendLocked ? (
          <Ionicons name="lock-closed" size={10} color={HEADER_CONTROL_COLOR} />
        ) : null}
      </Pressable>
    </View>

    {/* One-Click button: turns one-tap trading on or off (blue when on). The first time, a
          disclaimer is shown instead. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('One-Click')}
        accessibilityState={{ selected: oneClickAccepted }}
        style={styles.toolbarIconButton}
        onPress={() => routeChartWindowToolbarAction('oneClick')}
        latencyLabel="chart.oneClick.toggle"
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <TvOneClick
          size={CHART_HEADER_ICON_SIZE}
          color={oneClickAccepted ? BLUE : HEADER_CONTROL_COLOR}
          active={oneClickAccepted}
        />
      </Pressable>
    </View>

    {/* Pencil button: opens the drawing tools. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Drawing tools"
        style={styles.toolbarIconButton}
        onPress={() => routeChartWindowToolbarAction('drawings')}
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Ionicons name="pencil-outline" size={CHART_HEADER_GLYPH_SIZE} color={compactHeaderDrawingIconColor} allowFontScaling={false} />
      </Pressable>
    </View>

    {/* Chart Preferences button: opens Chart Preferences directly from the top chart toolbar. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('Chart Preferences')}
        style={styles.toolbarIconButton}
        onPress={() => routeChartWindowToolbarAction('settings')}
        latencyLabel="chart.settings.open"
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Ionicons name="options-outline" size={CHART_HEADER_GLYPH_SIZE} color={HEADER_CONTROL_COLOR} allowFontScaling={false} />
      </Pressable>
    </View>
    {/* Three-dots button: opens the "more chart actions" menu. */}
    <View style={styles.compactHeaderToolbarSlot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="More chart actions"
        style={styles.toolbarIconButton}
        onPress={() => routeChartWindowToolbarAction('more')}
        hitSlop={8}
        unstable_pressDelay={0}
      >
        <Ionicons name="ellipsis-vertical" size={CHART_HEADER_GLYPH_SIZE} color={HEADER_CONTROL_COLOR} allowFontScaling={false} />
      </Pressable>
    </View>
  </>
);

// Top part of the trade sheet: the symbol (tap to pick another symbol) and the live Bid/Ask
// prices with the daily change.
const renderChartTradeSheetTopHeader = () => (
  <View
    style={[
      styles.chartTradeSheetHeader,
      useMtPendingTradeSheetLayout && styles.chartTradeSheetHeaderPending,
    ]}
  >
    {/* Symbol button: symbol, a small arrow and the full name below it. */}
    <View style={styles.chartTradeSheetSymbolBlock}>
      <Pressable
        style={styles.chartTradeSheetSymbolButton}
        hitSlop={0}
        pressRetentionOffset={0}
        onPress={handleOpenSymbolPicker}
        activateOnPressIn
        activateOnTouchStart
        unstable_pressDelay={0}
      >
        <View style={styles.chartTradeSheetSymbolRow}>
          <Text style={styles.chartTradeSheetSymbolText} numberOfLines={1} ellipsizeMode="tail">
            {displaySymbol}
          </Text>
          <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} style={{ flexShrink: 0 }} />
        </View>
        <Text style={styles.chartTradeSheetSymbolMeta} numberOfLines={1} ellipsizeMode="tail">
          {symbolName}
        </Text>
      </Pressable>
    </View>

    {/* Live Sell (Bid) and Buy (Ask) prices and the daily change in percent. */}
    <LiveQuotePairHeader
      bid={chartBid}
      ask={chartAsk}
      changePct={chartLiveQuote?.changePct}
      styles={styles}
      displayDecimals={displayDecimals}
    />
  </View>
);

// Drag area at the top of the trade sheet: a handle (tap to expand or shrink the sheet) and
// quick chips to turn SL and TP on or off, plus an expand button.
const renderChartTradeSheetDragHeader = () => (
  <View

    // Keep this view as a real native view (Android may otherwise remove it), so it can be
    // measured and dragged.
    collapsable={false}
    style={[
      styles.chartTradeSheetDragRegion,
      useMtPendingTradeSheetLayout && styles.chartTradeSheetDragRegionPending,
    ]}
  >
    {/* The handle bar. */}
    <Pressable
      style={styles.chartTradeSheetHandleWrap}
      onPress={handleToggleChartTradeSheetMode}
      unstable_pressDelay={0}
    >
      <View style={styles.chartTradeSheetHandle} />
    </Pressable>

    {/* The quick action chips. */}
    <View style={[styles.chartTradeQuickBar, styles.chartTradeQuickBarActionsOnly]}>
      <View style={styles.chartTradeQuickActions}>
        {/* "SL" chip: turn the stop loss on or off (highlighted when on). Disabled when SL/TP is
              locked. */}
        <Pressable
          style={[
            styles.chartTradeQuickChip,
            styles.chartTradeQuickChipSl,
            chartTradeSlEnabled && styles.chartTradeQuickChipSlActive,
          ]}
          onPress={() => handleToggleChartTradeStopLevel('sl')}
          disabled={chartProtectionBackendLocked}
          accessibilityState={{ disabled: chartProtectionBackendLocked }}
          unstable_pressDelay={0}
        >
          <Text
            style={[
              styles.chartTradeQuickChipText,
              chartTradeSlEnabled && styles.chartTradeQuickChipTextActive,
            ]}
          >
            SL
          </Text>
        </Pressable>

        {/* "TP" chip: turn the take profit on or off. */}
        <Pressable
          style={[
            styles.chartTradeQuickChip,
            styles.chartTradeQuickChipTp,
            chartTradeTpEnabled && styles.chartTradeQuickChipTpActive,
          ]}
          onPress={() => handleToggleChartTradeStopLevel('tp')}
          disabled={chartProtectionBackendLocked}
          accessibilityState={{ disabled: chartProtectionBackendLocked }}
          unstable_pressDelay={0}
        >
          <Text
            style={[
              styles.chartTradeQuickChipText,
              chartTradeTpEnabled && styles.chartTradeQuickChipTextActive,
            ]}
          >
            TP
          </Text>
        </Pressable>

        {/* Expand button: an arrow, or a down arrow when the sheet is already expanded. */}
        <Pressable
          style={styles.chartTradeQuickExpandButton}
          onPress={handleToggleChartTradeSheetMode}
          unstable_pressDelay={0}
        >
          <Ionicons
            name={chartTradeSheetMode === 'expanded' ? 'chevron-down' : 'arrow-forward'}
            size={20}
            color={BLUE}
          />
        </Pressable>
      </View>
    </View>
  </View>
);

// Turned off: old hidden copies of the trade sheet are not mounted, because building them on
// every SL/TP tap slowed down the real panel.
// These compatibility copies are display-none. Mounting their complete
// editors/graphs on each SL/TP tap delays the real, already-mounted panel.
const mountHiddenInlineTradeSheet = false;

// Memoized prop bags for ChartTradeOverlayLayer (React.memo) so unrelated ChartScreen renders
// bail out in O(1) without allocating fresh components/colors/header/sheet/footer/handlers objects.
const chartTradeOverlayComponents = useMemo(() => ({
  LiveQuotePairHeader,
  LiveTradeButtons: ChartTradeButtons,
  PendingOrderPreviewChart,
  ChartTradeVolumeSlider,
  ChartFooterLotPicker,
}), []);

const chartTradeOverlayColors = useMemo(() => ({
  blue: BLUE,
  textMuted: TEXT_MUTED,
  sellPrimary: T.trading.sell.primary,
}), [BLUE, TEXT_MUTED, T.trading.sell.primary]);

const chartTradeOverlaySymbolHeader = useMemo(() => ({
  displaySymbol,
  symbolName,
  chartBid,
  chartAsk,
  changePct: chartLiveQuote?.changePct,
  displayDecimals,
}), [displaySymbol, symbolName, chartBid, chartAsk, chartLiveQuote?.changePct, displayDecimals]);

const chartTradeMarginEstimateFormatted = fmt.price(chartTradeMarginEstimate);
const accountFreeMarginFormatted = fmt.price(accountFreeMargin);
const accountBalanceFormatted = fmt.price(accountBalance);
const chartTradePortalBottom = Platform.OS === 'ios' ? 0 : Math.max(0, safeInsets.bottom);
const chartPositionSelectionInvalid = invalidatedChartPositionSymbol === normalizedChartPositionSymbol;
const showInlineFooterWhileSheetOpenFlag =
  showInlineFooterWhileChartTradeSheetOpen && !isChartExpanded && showChartTradeSheet;

const chartTradeOverlaySheetBase = useMemo(() => ({
  __memoToken: {},
  showChartTradeSheet,
  chartTradeSheetPortalEnabled,
  chartTradeSheetPortalKeepMounted: isScreenFocused && chartTradeSheetPortalEnabled,
  chartTradeSheetPortalVisible:
    isScreenFocused && chartTradeSheetPortalEnabled && showChartTradeSheet,
  chartTradeSheetPortalTop: chartTradeSheetHostTopOffset,
  chartTradeSheetPortalBottom: chartTradePortalBottom,
  showInlineFooterWhileSheetOpen: showInlineFooterWhileSheetOpenFlag,
  showInlineFooterDockWhileSheetOpen: false,
  chartTradeSheetFrozenLayerHeight,
  chartTradeSheetCollapsedHeight,
  chartTradeSheetMaxHeight,
  chartTradeSheetAnimatedStyle,
  chartTradeSheetContentBottomPadding,
  chartTradeSheetBottomInset,
  chartTradeSheetIosCollapsedBottomInset,
  showChartTradeSheetHeader,
  chartTradeCommentFocused,
  chartTradeSheetDragGesture,
  useMtPendingTradeSheetLayout,
  chartTradeSheetMode,
  chartTradeSheetScrollRef,
  chartTradeTypeTabsOverlayScrollRef,
  chartTradeTypeTabsInlineScrollRef,
  chartTradeOrderType,
  passiveLotDisplay,
  tradeVolume,
  tradeVolumeBounds,
  chartTradeVolumeDisplayMode,
  chartTradeVolumeInputFocused,
  chartTradeVolumeDraft,
  chartTradeVolumePrimaryDisplay,
  chartTradeVolumeModeLabel,
  chartTradeMarginEstimate: chartTradeMarginEstimateFormatted,
  chartTradeMaxVolumeDisplay,
  accountFreeMargin: accountFreeMarginFormatted,
  accountBalance: accountBalanceFormatted,
  accountCurrency,
  chartTradePrice,
  chartTradeStopLimitPrice,
  chartPendingOrderSubmitting,
  isStopLimitChartOrder,
  chartTradeSlEnabled,
  chartTradeSlPrice,
  chartTradeTpEnabled,
  chartTradeTpPrice,
  chartPositionCandidates: chartMatchingPositionCandidates,
  chartSelectedPositionTicket: selectedChartPositionTicket,
  chartPositionSelectionInvalid,
  chartModifyTicketState,
  chartModifyRateLimited,
  chartStopsTargetExistingPosition,
  chartDirectProtectionActive,
  chartProtectionBackendLocked,
  newMarketOrderProtectionBackendLocked,
  directMarketStopLossPrice,
  directMarketTakeProfitPrice,
  directMarketProtectionDraftId,
  chartTradeStopUnitOptions,
  chartTradeStopUnit,
  chartTradeSlLocked,
  chartTradeTpLocked,
  showChartTradeExpiration,
  chartTradeExpiration,
  chartPendingTimeInForce,
  chartPendingExpiry,
  showChartTradeComment,
  showFloatingChartTradeCommentEditor,
  chartTradeComment,
  chartTradeCommentInputRef,
  chartTradeEntryPrice,
  chartPointSize,
  chartProtectionTickSize,
  disablePendingTradePlaceButton,
  chartPendingPreviewActive,
  chartTradeCtaColor,
  candles: sanitizedCandles,
  chartSymbol,
  chartWindowPaneId: chartWindows.activePane.id,
  chartBid,
  chartAsk,
  chartTradeTickTimestamp,
  onTradeResult: handleChartTradeExecutionResult,
  onTradeQueueEvent: handleChartTradeQueueEvent,
}), [
  showChartTradeSheet,
  chartTradeSheetPortalEnabled,
  isScreenFocused,
  chartTradeSheetHostTopOffset,
  chartTradePortalBottom,
  showInlineFooterWhileSheetOpenFlag,
  chartTradeSheetFrozenLayerHeight,
  chartTradeSheetCollapsedHeight,
  chartTradeSheetMaxHeight,
  chartTradeSheetAnimatedStyle,
  chartTradeSheetContentBottomPadding,
  chartTradeSheetBottomInset,
  chartTradeSheetIosCollapsedBottomInset,
  showChartTradeSheetHeader,
  chartTradeCommentFocused,
  chartTradeSheetDragGesture,
  useMtPendingTradeSheetLayout,
  chartTradeSheetMode,
  chartTradeOrderType,
  passiveLotDisplay,
  tradeVolume,
  tradeVolumeBounds,
  chartTradeVolumeDisplayMode,
  chartTradeVolumeInputFocused,
  chartTradeVolumeDraft,
  chartTradeVolumePrimaryDisplay,
  chartTradeVolumeModeLabel,
  chartTradeMarginEstimateFormatted,
  chartTradeMaxVolumeDisplay,
  accountFreeMarginFormatted,
  accountBalanceFormatted,
  accountCurrency,
  chartTradePrice,
  chartTradeStopLimitPrice,
  chartPendingOrderSubmitting,
  isStopLimitChartOrder,
  chartTradeSlEnabled,
  chartTradeSlPrice,
  chartTradeTpEnabled,
  chartTradeTpPrice,
  chartMatchingPositionCandidates,
  selectedChartPositionTicket,
  chartPositionSelectionInvalid,
  chartModifyTicketState,
  chartModifyRateLimited,
  chartStopsTargetExistingPosition,
  chartDirectProtectionActive,
  chartProtectionBackendLocked,
  newMarketOrderProtectionBackendLocked,
  directMarketStopLossPrice,
  directMarketTakeProfitPrice,
  directMarketProtectionDraftId,
  chartTradeStopUnitOptions,
  chartTradeStopUnit,
  chartTradeSlLocked,
  chartTradeTpLocked,
  showChartTradeExpiration,
  chartTradeExpiration,
  chartPendingTimeInForce,
  chartPendingExpiry,
  showChartTradeComment,
  showFloatingChartTradeCommentEditor,
  chartTradeComment,
  chartTradeEntryPrice,
  chartPointSize,
  chartProtectionTickSize,
  disablePendingTradePlaceButton,
  chartPendingPreviewActive,
  chartTradeCtaColor,
  sanitizedCandles,
  chartSymbol,
  chartWindows.activePane.id,
  chartBid,
  chartAsk,
  chartTradeTickTimestamp,
  handleChartTradeExecutionResult,
  handleChartTradeQueueEvent,
]);

const chartTradeOverlayFooter = useMemo(() => ({
  showFloatingFooterTradeRow: effectiveMountFloatingFooterTradeRow,
  floatingFooterTradeRowVisible: effectiveFloatingFooterTradeRowVisible,
  footerTradeRowKeyboardOffset,
  keyboardVisibleHeight,
  keyboardResizesHost: androidFooterHostResizedForKeyboard,
  footerKeyboardAvoidanceOffset,
  showFooterLotPicker,
  footerLotPickerMode,
  footerLotEditorFocused,
  lotInput,
  footerLotEditorInputRef,
  floatingChartTradeCommentOffset,
}), [
  effectiveMountFloatingFooterTradeRow,
  effectiveFloatingFooterTradeRowVisible,
  footerTradeRowKeyboardOffset,
  keyboardVisibleHeight,
  androidFooterHostResizedForKeyboard,
  footerKeyboardAvoidanceOffset,
  showFooterLotPicker,
  footerLotPickerMode,
  footerLotEditorFocused,
  lotInput,
  floatingChartTradeCommentOffset,
]);

const handleDragChartTradePrice = useCallback((price: number) => {
  if (!chartPendingSubmitLockRef.current) {
    applyChartTradePreviewDragPrice('entry', price);
  }
}, [applyChartTradePreviewDragPrice]);

const handleDragChartTradeStopLimitPrice = useCallback((price: number) => {
  if (!chartPendingSubmitLockRef.current) {
    applyChartTradePreviewDragPrice('stopLimit', price);
  }
}, [applyChartTradePreviewDragPrice]);

const handleChangePendingExpiration = useCallback((mode: PendingTimeInForce, expiry: number | null) => {
  setChartPendingTimeInForce(mode);
  setChartPendingExpiry(expiry);
}, []);

const chartTradeOverlayHandlers = useMemo(() => ({
  onOpenSymbolPicker: handleOpenSymbolPicker,
  onToggleSheetMode: handleToggleChartTradeSheetMode,
  onToggleStopLevel: handleToggleChartTradeStopLevel,
  onTradeSheetScroll: handleChartTradeSheetScroll,
  onSelectOrderType: handleChartTradeOrderTypeSelect,
  onOpenVolumeStepper: handleOpenChartTradeVolumeStepper,
  onFocusTradeVolumeInput: handleFocusChartTradeVolumeInput,
  onChangeTradeVolumeDraft: handleChartTradeVolumeDraftChange,
  onBlurTradeVolumeDraft: handleBlurChartTradeVolumeDraft,
  onEndTradeVolumeDraft: handleEndChartTradeVolumeDraft,
  onSubmitTradeVolumeDraft: handleSubmitChartTradeVolumeDraft,
  onToggleTradeVolumeDisplayMode: handleToggleChartTradeVolumeDisplayMode,
  onChangeTradeVolume: updateTradeVolume,
  onOpenPriceStepper: handleOpenChartTradePriceStepper,
  onOpenStopLimitPriceStepper: handleOpenChartTradeStopLimitPriceStepper,
  onDragPrice: handleDragChartTradePrice,
  onDragStopLimitPrice: handleDragChartTradeStopLimitPrice,
  onEnableStops: handleEnableChartTradeStops,
  onSelectPositionTicket: handleSelectChartPositionTicket,
  onSelectStopUnit: handleSelectChartTradeStopUnit,
  onOpenSlStepper: handleOpenChartTradeSlStepper,
  onToggleSlLock: handleToggleChartTradeSlLock,
  onOpenTpStepper: handleOpenChartTradeTpStepper,
  onToggleTpLock: handleToggleChartTradeTpLock,
  onStepStopLevel: handleStepChartTradeStopLevel,
  onOpenExpirationMenu: handleOpenChartExpirationMenu,
  onChangePendingExpiration: handleChangePendingExpiration,
  onChangeComment: handleChangeChartTradeComment,
  onBlurComment: handleBlurChartTradeComment,
  onSubmitComment: handleSubmitChartTradeComment,
  onPrepareCommentSubmit: handlePrepareChartTradeCommentSubmit,
  onFocusComment: handleFocusChartTradeComment,
  onCommentContentSizeChange: scrollChartTradeCommentIntoView,
  onSubmitPendingTrade: handleSubmitPendingTradeFromSheet,
  onEditLot: handleFocusFooterLotEditor,
  onOpenLotEditor: handleOpenFooterLotPicker,
  onLotDraftChange: handleFooterLotDraftChange,
  onLotDraftBlur: handleBlurFooterLotEditor,
  onLotDraftEndEditing: handleEndFooterLotEditor,
  onLotDraftSubmit: handleSubmitFooterLotEditor,
  onDecreaseLot: handleDecreaseFooterLot,
  onIncreaseLot: handleIncreaseFooterLot,
  onCloseFooterLotPicker: handleCloseFooterLotPicker,
  onSelectFooterLot: handleSelectFooterLot,
}), [
  handleOpenSymbolPicker,
  handleToggleChartTradeSheetMode,
  handleToggleChartTradeStopLevel,
  handleChartTradeSheetScroll,
  handleChartTradeOrderTypeSelect,
  handleOpenChartTradeVolumeStepper,
  handleFocusChartTradeVolumeInput,
  handleChartTradeVolumeDraftChange,
  handleBlurChartTradeVolumeDraft,
  handleEndChartTradeVolumeDraft,
  handleSubmitChartTradeVolumeDraft,
  handleToggleChartTradeVolumeDisplayMode,
  updateTradeVolume,
  handleOpenChartTradePriceStepper,
  handleOpenChartTradeStopLimitPriceStepper,
  handleDragChartTradePrice,
  handleDragChartTradeStopLimitPrice,
  handleEnableChartTradeStops,
  handleSelectChartPositionTicket,
  handleSelectChartTradeStopUnit,
  handleOpenChartTradeSlStepper,
  handleToggleChartTradeSlLock,
  handleOpenChartTradeTpStepper,
  handleToggleChartTradeTpLock,
  handleStepChartTradeStopLevel,
  handleOpenChartExpirationMenu,
  handleChangePendingExpiration,
  handleChangeChartTradeComment,
  handleBlurChartTradeComment,
  handleSubmitChartTradeComment,
  handlePrepareChartTradeCommentSubmit,
  handleFocusChartTradeComment,
  scrollChartTradeCommentIntoView,
  handleSubmitPendingTradeFromSheet,
  handleFocusFooterLotEditor,
  handleOpenFooterLotPicker,
  handleFooterLotDraftChange,
  handleBlurFooterLotEditor,
  handleEndFooterLotEditor,
  handleSubmitFooterLotEditor,
  handleDecreaseFooterLot,
  handleIncreaseFooterLot,
  handleCloseFooterLotPicker,
  handleSelectFooterLot,
]);

// The trade layer over the chart, built once here and placed in the screen below. It holds the
// trade sheet (market order with SL/TP, pending orders, changing an existing position's SL/TP),
// the floating Sell / lot / Buy row and the lot picker. All values and handlers it needs are
// passed in as grouped memoized props.
const chartTradeOverlayLayer = (
  <ChartTradeOverlayLayer
    components={chartTradeOverlayComponents}
    styles={styles}
    isDark={isDark}
    colors={chartTradeOverlayColors}
    symbolHeader={chartTradeOverlaySymbolHeader}
    sheet={{
      ...chartTradeOverlaySheetBase,
      // Keep the Market Execution SL/TP panel warm so the toolbar can reveal
      // it immediately without mounting work on the tap frame.
      mountChartTradeSheet: isScreenFocused,
      showHiddenInlineTradeSheet: mountHiddenInlineTradeSheet,
    }}
    footer={chartTradeOverlayFooter}
    handlers={chartTradeOverlayHandlers}
  />
);

// Where to place the trade confirmation bar: over the chart area (its measured position,
// relative to the trade sheet's layer). Only when the chart area has been measured.
const chartTradeReceiptViewportReady =
  chartTapMenuViewport.width > 0 && chartTapMenuViewport.height > 0;
const chartTradeReceiptViewportStyle = chartTradeReceiptViewportReady
  ? {
    left: Math.max(0, Math.round(chartTapMenuViewport.x - chartTradeSheetHostLeftOffset)),
    top: Math.max(0, Math.round(chartTapMenuViewport.y - chartTradeSheetHostTopOffset)),
    width: Math.round(chartTapMenuViewport.width),
    height: Math.round(chartTapMenuViewport.height),
  }
  : null;

// With split chart windows, a trade can be placed from another (not active) pane. Then the
// confirmation is placed over that pane, if it still exists and the chart is not in full-screen
// mode for one pane.
const auxiliaryTradeReceiptViewportReady =
  chartWindows.isSplit
  && auxiliaryChartPaneViewport !== null
  && auxiliaryChartPaneViewport.paneId !== chartWindows.activePane.id
  && chartWindows.state.panes.some(
    (pane) => pane.id === auxiliaryChartPaneViewport.paneId,
  )
  && !(isChartExpanded && chartWindows.toolbarTargetPaneId !== null);

// Position and size of that pane, relative to the trade sheet's layer.
const auxiliaryTradeReceiptViewportStyle = auxiliaryTradeReceiptViewportReady
  && auxiliaryChartPaneViewport
  ? {
    left: Math.max(
      0,
      Math.round(auxiliaryChartPaneViewport.x - chartTradeSheetHostLeftOffset),
    ),
    top: Math.max(
      0,
      Math.round(auxiliaryChartPaneViewport.y - chartTradeSheetHostTopOffset),
    ),
    width: Math.round(auxiliaryChartPaneViewport.width),
    height: Math.round(auxiliaryChartPaneViewport.height),
  }
  : null;

canUseAndroidFooterLotTranslateRef.current =
  (Platform.OS === 'android' || Platform.OS === 'ios') &&
  !showChartTradeSheet &&
  !chartWindows.isSplit &&
  chartOneClickPanelAtBottom &&
  !isChartExpanded;

// Only evaluate and cache the 1.5 MB inline WebView HTML once the chart surface actually activates.
// Check `mountedChartWebViewPayloadRef.current` FIRST so clearing `cachedChartWebViewPayload` on
// memoryWarning never re-runs `compactWebViewHtml(CH_HTML)` synchronously on an already-mounted
// WebView and never swaps the `WebView` `source` object identity.
const mountedChartWebViewPayloadRef = useRef<ReturnType<typeof getChartWebViewPayload> | null>(null);
if (isWebViewCurrentlyEvicted && mountedChartWebViewPayloadRef.current !== null) {
  mountedChartWebViewPayloadRef.current = null;
}
useEffect(() => () => {
  mountedChartWebViewPayloadRef.current = null;
}, []);
const devChartWebViewPayloadChanged = (() => {
  if (!IS_DEV_CHART_WEBVIEW || !chartSurfaceReady || mountedChartWebViewPayloadRef.current === null) {
    return false;
  }
  const htmlMod = resolveChartWebViewHtmlModule();
  if (mountedChartWebViewPayloadRef.current.devModuleRef === htmlMod) {
    return false;
  }
  const nextRawHash = hashDevRefreshSource(resolveChartWebViewRawHtml(htmlMod));
  if (nextRawHash !== mountedChartWebViewPayloadRef.current.rawHtmlHash) {
    return true;
  }
  mountedChartWebViewPayloadRef.current.devModuleRef = htmlMod;
  return false;
})();
if (chartSurfaceReady && !isWebViewCurrentlyEvicted && (!mountedChartWebViewPayloadRef.current || devChartWebViewPayloadChanged)) {
  const chartWebViewPayload = chartSurfaceReady ? getChartWebViewPayload() : null;
  if (chartWebViewPayload) {
    mountedChartWebViewPayloadRef.current = chartWebViewPayload;
  }
}
const stableChartWebViewPayload = mountedChartWebViewPayloadRef.current;
chartPayloadDeferredDrawingToolsRef.current = stableChartWebViewPayload?.deferredDrawingTools === true;
const CHART_SOURCE = stableChartWebViewPayload?.source ?? EMPTY_CHART_SOURCE;
const CHART_DEV_SOURCE_KEY = stableChartWebViewPayload?.devSourceKey ?? '';

// Stable ref-dispatched WebView message handler so `<WebView onMessage={...} />`
// never receives a fresh 1,200-line closure identity on every render.
const chartWebViewOnMessageRef = useRef<(event: { nativeEvent: { data: string } }) => void>(() => { });
const handleChartWebViewMessage = useCallback((event: { nativeEvent: { data: string } }) => {
  chartWebViewOnMessageRef.current(event);
}, []);
chartWebViewOnMessageRef.current = (event) => {
  try {
    // Read and check the message; unknown or broken messages are ignored.
    const msg = parseChartBridgeMessage(event.nativeEvent.data);
    if (!msg) return;

    // Route Bar Replay bar-pick, ephemeral drawing, pagination, and simulated trade actions first.
    if (replayBridge.handleReplayWebViewMessage(msg)) {
      return;
    }

    // Answer to a warm symbol/timeframe switch (or hidden Quotes ActionSheet preview).
    if (msg.type === 'CHART_CONTEXT_ACTIVATED') {
      if (!settleHiddenQuotesPreviewActivation(msg)) {
        settleChartContextActivation(msg);
      }

      // The chart page finished loading.
    } else if (msg.type === 'READY') {
      // Start from a clean state: forget what was drawn and what drawings
      // were synced, close any open text edit, then mark the WebView ready.
      // WebView loaded — reset state and mark ready.
      // The watchdog + Effect 1 will push initChart as soon as data exists.
      resetChartBridgeState();
      chartSurfaceNeedsForcedResizeRef.current = true;
      lastWebViewDrawingSignatureRef.current = '';
      lastInjectedDrawingSyncRef.current = { signature: '', epoch: -1 };
      allowNextEmptyDrawingSyncRef.current = false;
      hasAcceptedNonEmptyWebViewDrawingsRef.current = drawingRecordsRef.current.length > 0;
      setTextLevelEditRequest(null);
      webViewReadyRef.current = true;
      setWebViewReady(true);
      // Dispatch initChart immediately on READY without waiting for an
      // extra full ChartScreen React re-render round-trip.
      sendInitRef.current();

      // Chart visible: make sure the chart gets its correct size again.
      if (isScreenFocused) {
        requestChartViewportRecovery(2);
      }

      // The chart page says it built the chart (answer to the init call).
    } else if (msg.type === 'CHART_READY') {
      // Read which init this answer belongs to.
      const readyInitSignature = typeof msg.initSignature === 'string' ? msg.initSignature : '';
      const readyConfigSig = typeof msg.configSig === 'string' ? msg.configSig : '';
      const readyDataContextSig =
        typeof msg.dataContextSig === 'string' ? msg.dataContextSig : '';
      const readyDataContextEpoch = readChartInitContextEpoch(readyInitSignature);

      // Accept the answer only if it matches the current chart look and
      // context and the last init sent; otherwise it is a late answer to an
      // older init.
      const latestInitDispatch = lastInitDispatchRef.current;
      if (!shouldAcceptChartReady(
        {
          initSignature: readyInitSignature,
          configSig: readyConfigSig,
          dataContextSig: readyDataContextSig,
        },
        {
          configSig: currentSig,
          dataContextSig: chartDataContextSigRef.current,
          dataContextEpoch: chartDataContextEpochRef.current.epoch,
        },
        {
          configSig: latestInitDispatch.configSig,
          dataContextSig: latestInitDispatch.dataContextSig,
          dataContextEpoch: latestInitDispatch.dataContextEpoch,
        },
      )) {
        // Developer log for an ignored old answer.
        if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
          console.log('[CHART-BRIDGE] ignore_stale_chart_ready', {
            readyInitSignature,
            readyConfigSig,
            readyDataContextSig,
            readyDataContextEpoch,
            latestInitSignature: latestInitDispatch.signature,
            latestConfigSig: latestInitDispatch.configSig,
            latestDataContextSig: latestInitDispatch.dataContextSig,
            latestDataContextEpoch: latestInitDispatch.dataContextEpoch,
            currentSig,
            chartDataContextSig,
            currentDataContextEpoch: chartDataContextEpochRef.current.epoch,
          });
        }

        return;
      }

      // The chart is built with the current look; the canvas may now be
      // used.
      // WebView shell is ready.  Keep the startup loader
      // until a non-empty candle series is actually
      // painted, otherwise slow REST history briefly shows
      // a false "No market data" screen.
      const nextChartReadyEpoch = chartReadyEpochRef.current + 1;
      chartInitializedRef.current = true;
      lastInitSigRef.current = currentSig;
      chartSurfaceNeedsForcedResizeRef.current = true;
      chartErrorRecoveryRetryRef.current = { contextKey: chartDataContextSig, count: 0 };
      setChartCanvasReady(true);

      // The new chart has no live line yet.
      lastInjectedLiveQuoteSignatureRef.current = '';

      // Combine drawings + optional candle/bid reload + overlays/live-line
      // into ONE single `injectJavaScript` transaction so CHART_READY pays
      // 1 native bridge IPC hop instead of 3.
      const chartReadyTransactionParts: string[] = [];
      let stagedDrawingReplaySignature: string | null = null;

      // Stage saved drawings for the freshly built chart.
      // Recorded under nextChartReadyEpoch so the epoch-bump effect does not
      // immediately re-inject a duplicate full setSerializedDrawings payload.
      try {
        const drawingsToReplay = chartDrawingRecords;
        if (webViewRef.current) {
          if (drawingsToReplay.length > 0) {
            ensureChartDrawingToolsLoaded();
          }
          const drawingReplaySignature = chartDrawingSignature;
          chartReadyTransactionParts.push(`
            window.__rtx5ChartWindowPaneId = ${JSON.stringify(chartWindows.activePane.id)};
            if (typeof setShowObjectDescriptions === 'function') {
              setShowObjectDescriptions(${chartDisplay.showObjectDescriptions === true});
            }
            if (typeof setSerializedDrawings === 'function') {
              setSerializedDrawings(${JSON.stringify(drawingsToReplay)});
            }
          `);
          stagedDrawingReplaySignature = drawingReplaySignature;
        }
      } catch (_) { }

      // Values for the first paint after the chart was built.
      // Fast path: if initChart already seeded this exact
      // sanitized series, skip the duplicate full reload.
      // Otherwise stage retained candles for the READY race.
      let readyPaintToken = '';
      let chartReadyConfirmedCurrentSnapshotPaint = false;
      let readyVisibleLivePrice: number | null = null;
      let stagedReadyCandleSnapshot: ReturnType<typeof buildChartSeriesSnapshot> | null = null;
      let stagedReadyHasHistoryCandles = false;
      let stagedReadyMappedRenkoSnapshot: ReturnType<typeof buildChartSeriesSnapshot> | null = null;
      const readyLiveRevision = livePaintRevisionRef.current + 1;
      try {
        // Read the current candles with the live forming candle.
        const {
          exactQuote: readyExactQuote,
          projection: readyProjection,
          hasHistoryCandles: readyHasHistoryCandles,
        } = readCurrentProjectedChartCandles();

        const readyCandles = readyProjection.candles;
        const readyLastCandle = readyCandles[readyCandles.length - 1] ?? null;

        // Live line price: the forming close, only when the line is on and a
        // live quote exists.
        readyVisibleLivePrice =
          chartDisplay.showLivePriceLine && readyExactQuote && readyLastCandle
            ? readyLastCandle.close
            : null;

        // Keep a copy and compare with the live-only start (see the live
        // painter).
        retainCurrentChartCandles(readyCandles);
        const readySnapshot = buildChartSeriesSnapshot(readyCandles);
        const pendingHistorylessBootstrap = historylessBootstrapViewportRef.current;
        const resetForHistorylessBootstrap = shouldResetViewportForHistorylessBootstrap(
          pendingHistorylessBootstrap.contextKey,
          chartDataContextSig,
          pendingHistorylessBootstrap.snapshot,
          readySnapshot,
          readyHasHistoryCandles,
        );

        // A full history paint already waits for its reply.
        const usableHistoryPaintAlreadyPending =
          resetForHistorylessBootstrap
          && pendingChartDataPaintRef.current.confirmsUsableChart
          && pendingChartDataPaintRef.current.dataContextSig === chartDataContextSig
          && pendingChartDataPaintRef.current.token.length > 0;

        // There are candles to show.
        if (readyCandles.length > 0 && webViewRef.current) {
          // READY can race the normal data effect. Prepare the
          // Renko output here too so its first confirmed paint
          // and future transformed diff share one baseline.
          const readyMappedRenkoData = chartType === 'renko'
            ? buildMappedData(readyCandles)
            : null;
          const readyMappedRenkoSnapshot = readyMappedRenkoData
            ? buildChartSeriesSnapshot(readyMappedRenkoData)
            : EMPTY_CHART_SERIES_SNAPSHOT;

          // The init key for exactly these candles.
          const readySnapshotInitSignature = buildChartInitSignature(
            chartDataContextEpochRef.current.epoch,
            `${chartDataContextSig}:${currentSig}:${getChartSnapshotSignature(readySnapshot)}`,
          );

          // Fast path: the init already drew exactly these candles, so no
          // second paint is needed.
          if (readyInitSignature === readySnapshotInitSignature) {
            // Built from live prices only: remember it for the later history
            // paint; otherwise clear that note.
            if (!readyHasHistoryCandles) {
              historylessBootstrapViewportRef.current = {
                contextKey: chartDataContextSig,
                snapshot: readySnapshot,
              };
            } else {
              historylessBootstrapViewportRef.current = EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT;
            }

            // The WebView now shows these candles for this context.
            renderedSeriesSnapshotRef.current = readySnapshot;
            renderedSeriesTailBaseRef.current.canonicalCandles = null;
            renderedDataContextSigRef.current = chartDataContextSig;

            // With real history the chart is usable: record it as painted,
            // clear any warm-switch note for it, reset the rebuild counter
            // and remove the loading cover.
            if (readyHasHistoryCandles) {
              markChartContextPainted(chartDataContextSig);
              if (
                preactivatedChartContextRef.current.dataContextSig
                === chartDataContextSig
              ) {
                preactivatedChartContextRef.current = {
                  dataContextSig: '',
                  paintToken: '',
                  generation: -1,
                  visualShellSig: '',
                };
              }

              // The paint worked, so the counter of WebView rebuilds for
              // this context starts again from zero.
              chartWebViewPaintStallRecoveryRef.current = {
                dataContextSig: chartDataContextSig,
                dataContextEpoch: chartDataContextEpochRef.current.epoch,
                attemptCount: 0,
              };

              // Mark the context as painted: this removes the loading cover.
              setChartSurfaceRecoveryExhausted(false);
              setHasPaintedChartOnce(true);
              setLastPaintedChartDataContextSig(chartDataContextSig);
              setLastPaintedChartDataContextEpoch(
                chartDataContextEpochRef.current.epoch,
              );

              chartReadyConfirmedCurrentSnapshotPaint = true;
            }

            // The init drew other candles (newer data arrived meanwhile): stage
            // the current candles as a full paint inside the single transaction,
            // unless a history paint is already on its way.
          } else if (!usableHistoryPaintAlreadyPending) {
            const mapped = readyMappedRenkoData ?? buildMappedData(readyCandles);

            // Reset the view when the chart was empty before, or when real
            // history replaces a live-only start.
            const resetForReadyEmptyCanvas =
              renderedSeriesSnapshotRef.current.length === 0
              && readySnapshot.length > 0;

            const readyResetVisibleRange =
              resetForHistorylessBootstrap || resetForReadyEmptyCanvas;

            // Paint token for this paint; it confirms a usable chart only
            // with real history.
            readyPaintToken = issueChartDataPaintToken(
              chartDataContextSig,
              readyHasHistoryCandles,
            );

            // Script: replace the candles and set the live line in one step.
            const readyChartPaintBody = `
               updateChartData(${JSON.stringify(mapped)}, {
                 preserveVisibleLogicalSpan: ${!readyResetVisibleRange},
                 resetVisibleRange: ${readyResetVisibleRange},
                 dataContextSig: ${JSON.stringify(chartDataContextSig)},
                 paintToken: ${JSON.stringify(readyPaintToken)}
               });
               if (typeof setLivePriceLineForContext === 'function') {
                 setLivePriceLineForContext(
                   ${readyVisibleLivePrice ?? 'null'},
                   ${JSON.stringify(chartDataContextSig)},
                   ${readyLiveRevision}
                 );
                }
            `;
            const readyChartPaintTransaction = `${readyChartPaintBody}\ntrue;`;

            // Keep the standalone candle+bid script for watchdog resend/ack,
            // and include its body in the single CHART_READY transaction.
            retainChartDataPaintRetryScript(
              readyPaintToken,
              readyChartPaintTransaction,
            );
            pendingChartDataPaintSnapshotsRef.current = {
              token: readyPaintToken,
              seriesSnapshot: readySnapshot,
              renkoSnapshot: readyMappedRenkoSnapshot,
            };

            chartReadyTransactionParts.push(readyChartPaintBody);
            stagedReadyCandleSnapshot = readySnapshot;
            stagedReadyHasHistoryCandles = readyHasHistoryCandles;
            stagedReadyMappedRenkoSnapshot = readyMappedRenkoSnapshot;

            // Live-only data: remember it so real history later resets the
            // view.
            if (!readyHasHistoryCandles) {
              historylessBootstrapViewportRef.current = {
                contextKey: chartDataContextSig,
                snapshot: readySnapshot,
              };
            }
          }

          // Renko: remember the bricks shown, as the base for later
          // comparisons.
          renderedRenkoSeriesSnapshotRef.current = readyMappedRenkoSnapshot;
        }

        // Something failed while preparing candles: drop the waiting paint
        // token unless it confirms the first usable chart.
      } catch (_) {
        if (
          pendingChartDataPaintRef.current.token === readyPaintToken
          && !pendingChartDataPaintRef.current.confirmsUsableChart
        ) {
          pendingChartDataPaintRef.current = {
            token: '',
            dataContextSig: '',
            confirmsUsableChart: false,
            retryScript: '',
            startedAt: 0,
            ackRetryCount: 0,
            lastAckRetryAt: 0,
          };
        }
        stagedReadyCandleSnapshot = null;
      }

      // Timing diagnostics for the fast path.
      if (chartReadyConfirmedCurrentSnapshotPaint) {
        recordConfirmedChartFrontendPaint();
      }

      // Count this chart build, then ask for the chart size to be checked
      // again a few times.
      // Bump epoch so the overlay effect always re-fires
      // after every (re-)initialization, even when the
      // payload itself hasn't changed.
      setChartReadyEpoch((c) => c + 1);
      requestChartViewportRecovery(4);

      // Stage overlays and live price line, then dispatch the entire
      // CHART_READY transaction (drawings + candles + overlays + live line)
      // in ONE single `injectJavaScript` call.
      try {
        const latestOverlay = overlayPayloadRef.current ?? {
          priceLines: [],
          markers: [],
          tradeHistorySegments: [],
        };

        // The live line state that is being sent: the price text, "na" (no
        // price) or "off".
        const nextMarketLineSignature =
          readyVisibleLivePrice !== null ? formatBackendPrice(readyVisibleLivePrice) : chartDisplay.showLivePriceLine ? 'na' : 'off';
        if (webViewRef.current) {
          chartReadyTransactionParts.push(`
        if (typeof setChartOverlays === 'function') {
          setChartOverlays(
            ${JSON.stringify(latestOverlay)},
            ${JSON.stringify(chartDataContextSig)}
          );
        }
        if (typeof setLivePriceLineForContext === 'function') {
          setLivePriceLineForContext(
            ${readyVisibleLivePrice ?? 'null'},
            ${JSON.stringify(chartDataContextSig)},
            ${readyLiveRevision}
          );
        }
      `);

          if (
            injectChartScript(
              chartReadyTransactionParts.join('\n'),
              { requireReady: false },
            )
          ) {
          if (stagedDrawingReplaySignature !== null) {
            lastInjectedDrawingSyncRef.current = {
              signature: stagedDrawingReplaySignature,
              epoch: nextChartReadyEpoch,
            };
          }

          if (stagedReadyCandleSnapshot !== null) {
            renderedSeriesSnapshotRef.current = stagedReadyCandleSnapshot;
            renderedSeriesTailBaseRef.current.canonicalCandles = null;
            renderedDataContextSigRef.current = chartDataContextSig;
            if (stagedReadyMappedRenkoSnapshot !== null) {
              renderedRenkoSeriesSnapshotRef.current = stagedReadyMappedRenkoSnapshot;
            }
            if (!stagedReadyHasHistoryCandles) {
              historylessBootstrapViewportRef.current = {
                contextKey: chartDataContextSig,
                snapshot: stagedReadyCandleSnapshot,
              };
            }
          }
          }

          // Remember what was sent and mark overlay/label sync for
          // nextChartReadyEpoch so the epoch-bump effects skip duplicate pushes.
          livePaintRevisionRef.current = readyLiveRevision;
          lastInjectedLiveQuoteSignatureRef.current = nextMarketLineSignature;
          lastChartOverlayInjectAtRef.current = Date.now();
          lastInjectedOverlayResyncSigRef.current =
            `${chartDataContextSig}:${nextChartReadyEpoch}:${overlayGeometrySignatureRef.current}`;
          lastInjectedOverlayLabelKeyRef.current =
            `${chartDataContextSig}:${nextChartReadyEpoch}:${overlayLabelSignatureRef.current}:${chartOpenPositionLabelPatchContextKeyRef.current}`;
          lastInjectedOpenPositionLineCountRef.current =
            (latestOverlay.priceLines ?? []).reduce(
              (count: number, line: ChartOverlayPriceLine) =>
                (line.id.startsWith('open-') ? count + 1 : count),
              0,
            );
          lastInjectedTradeHistoryCountRef.current =
            (latestOverlay.markers?.length ?? 0)
            + (latestOverlay.tradeHistorySegments?.length ?? 0);
        }
      } catch (_) {
        if (
          readyPaintToken &&
          pendingChartDataPaintRef.current.token === readyPaintToken &&
          !pendingChartDataPaintRef.current.confirmsUsableChart
        ) {
          pendingChartDataPaintRef.current = {
            token: '',
            dataContextSig: '',
            confirmsUsableChart: false,
            retryScript: '',
            startedAt: 0,
            ackRetryCount: 0,
            lastAckRetryAt: 0,
          };
        }
      }

      // Cold-start ActionSheet prewarm: as soon as the hidden WebView finishes
      // initChart, pre-paint any active Quotes ActionSheet symbol whose real
      // committed history is already in RAM.
      chartCanvasReadyRef.current = true;
      tryPrepaintHiddenQuotesPreviewRef.current();

      // The chart page confirms it drew a batch of candles (it returns the
      // paint token it got).
    } else if (msg.type === 'CHART_DATA_PAINTED') {
      // Read the context and paint token from the message.
      const paintedDataContextSig =
        typeof msg.dataContextSig === 'string' ? msg.dataContextSig : '';
      const paintToken = typeof msg.paintToken === 'string' ? msg.paintToken : '';
      const pendingPaint = pendingChartDataPaintRef.current;

      // Ignore confirmations for an older paint or another context.
      if (!shouldAcceptChartDataPaint(
        {
          paintToken,
          dataContextSig: paintedDataContextSig,
        },
        {
          paintToken: pendingPaint.token,
          dataContextSig: pendingPaint.dataContextSig,
        },
        chartDataContextSigRef.current,
      )) {
        // Developer log for an ignored confirmation.
        if (typeof __DEV__ !== 'undefined' && __DEV__ && CHART_BRIDGE_DEBUG) {
          console.log('[CHART-BRIDGE] ignore_stale_data_paint', {
            paintToken,
            paintedDataContextSig,
            pendingPaintToken: pendingPaint.token,
            pendingDataContextSig: pendingPaint.dataContextSig,
            currentDataContextSig: chartDataContextSigRef.current,
          });
        }

        return;
      }

      // This paint did not have real history (an empty chart or live prices
      // only): accept the confirmation but keep the loading cover.
      if (!pendingPaint.confirmsUsableChart) {
        // Empty-series clears and quote-only bootstrap paints
        // are valid bridge acknowledgements, but neither may
        // dismiss the loader and reveal a one-candle viewport.
        pendingChartDataPaintRef.current = {
          token: '',
          dataContextSig: '',
          confirmsUsableChart: false,
          retryScript: '',
          startedAt: 0,
          ackRetryCount: 0,
          lastAckRetryAt: 0,
        };

        return;
      }

      // The candles the app sent for this context.
      const paintedCandles = candlesRef.current;

      // The app's copy is not up to date yet: keep waiting; the watchdog
      // asks again later.
      if (
        candlesRefContextSigRef.current !== paintedDataContextSig
        || paintedCandles.length === 0
      ) {
        // A React commit can transiently lag the WebView's
        // synchronous acknowledgement. Retain this exact token
        // so the watchdog can ask for it again after the current
        // context's candle ref has caught up.
        return;
      }

      // The paint is confirmed: nothing waits any more, and the rebuild
      // counter starts again from zero.
      pendingChartDataPaintRef.current = {
        token: '',
        dataContextSig: '',
        confirmsUsableChart: false,
        retryScript: '',
        startedAt: 0,
        ackRetryCount: 0,
        lastAckRetryAt: 0,
      };

      chartWebViewPaintStallRecoveryRef.current = {
        dataContextSig: paintedDataContextSig,
        dataContextEpoch: chartDataContextEpochRef.current.epoch,
        attemptCount: 0,
      };

      // Real history is now shown, so the "live-only start" note is not
      // needed any more.
      if (
        historylessBootstrapViewportRef.current.contextKey
        === paintedDataContextSig
      ) {
        historylessBootstrapViewportRef.current =
          EMPTY_HISTORYLESS_BOOTSTRAP_VIEWPORT;
      }

      // Remember what the WebView now shows (reusing inject-time snapshots when
      // the paint token matches to avoid redundant O(N) snapshot + Renko work).
      const savedPaintSnapshots =
        pendingChartDataPaintSnapshotsRef.current?.token === paintToken
          ? pendingChartDataPaintSnapshotsRef.current
          : null;
      pendingChartDataPaintSnapshotsRef.current = null;

      renderedSeriesSnapshotRef.current = savedPaintSnapshots
        ? savedPaintSnapshots.seriesSnapshot
        : buildChartSeriesSnapshot(paintedCandles);

      // The acknowledgement reports source-context paint; save
      // the equivalent transformed snapshot for later Renko diffs.
      renderedRenkoSeriesSnapshotRef.current = savedPaintSnapshots
        ? savedPaintSnapshots.renkoSnapshot
        : chartType === 'renko'
          ? buildChartSeriesSnapshot(buildMappedData(paintedCandles))
          : EMPTY_CHART_SERIES_SNAPSHOT;

      // Record the context as painted (for warm switches) and clear any
      // warm-switch note for it.
      renderedDataContextSigRef.current = paintedDataContextSig;
      markChartContextPainted(paintedDataContextSig);
      if (
        preactivatedChartContextRef.current.dataContextSig
        === paintedDataContextSig
      ) {
        preactivatedChartContextRef.current = {
          dataContextSig: '',
          paintToken: '',
          generation: -1,
          visualShellSig: '',
        };
      }

      // Mark the chart as painted: this removes the loading cover and shows
      // the chart.
      setChartSurfaceRecoveryExhausted(false);
      setHasPaintedChartOnce(true);
      setLastPaintedChartDataContextSig(paintedDataContextSig);
      setLastPaintedChartDataContextEpoch(
        chartDataContextEpochRef.current.epoch,
      );

      // Timing diagnostics: how long the paint took.
      recordConfirmedChartFrontendPaint();

      // The quote can win the cold-load race before candles.
      // Replay it after the WebView confirms this exact
      // context, even if a closed market sends no next tick.
      paintCanonicalLiveTickRef.current(true);

      // The user wants to edit the text of a drawing (for example a level
      // label): open the text editor for it.
    } else if (msg.type === 'DRAWING_TEXT_EDIT_REQUEST') {
      const recordId = typeof msg.recordId === 'string' ? msg.recordId : '';

      // No drawing given: ignore.
      if (!recordId) {
        return;
      }

      setTextLevelEditRequest({
        recordId,
        text: typeof msg.text === 'string' ? msg.text : 'Level',
      });

      // Open the quick actions sheet for drawings (and close the tap menu).
    } else if (msg.type === 'DRAWING_QUICK_ACTIONS_REQUEST') {
      if (
        !chartInitializedRef.current ||
        !chartCanvasReady ||
        lastInitSigRef.current !== currentSig ||
        (
          chartWindows.isSplit
          && msg.chartWindowPaneId !== chartWindows.activePane.id
        )
      ) {
        return;
      }
      const reportedVisibleCount =
        typeof msg.visibleDrawingCount === 'number' && Number.isFinite(msg.visibleDrawingCount)
          ? msg.visibleDrawingCount
          : typeof msg.drawingCount === 'number' && Number.isFinite(msg.drawingCount)
            ? msg.drawingCount
            : 0;
      if (reportedVisibleCount <= 0 || !hasVisibleChartDrawings) {
        return;
      }
      closeChartTapMenu();
      openDrawingQuickActionsSheet();

      // Open the action sheet for the selected drawing, with its name and
      // whether it is locked.
    } else if (msg.type === 'DRAWING_SELECTION_CHANGED') {
      if (
        !chartInitializedRef.current ||
        !chartCanvasReady ||
        lastInitSigRef.current !== currentSig ||
        (
          chartWindows.isSplit
          && msg.chartWindowPaneId !== chartWindows.activePane.id
        )
      ) {
        return;
      }

      const rawDrawing =
        msg.drawing && typeof msg.drawing === 'object'
          ? (msg.drawing as { id?: unknown })
          : null;
      const nextSelectedId =
        typeof msg.selectedDrawingId === 'string' && msg.selectedDrawingId
          ? msg.selectedDrawingId
          : typeof rawDrawing?.id === 'string' && rawDrawing.id
            ? rawDrawing.id
            : null;

      if (nextSelectedId) {
        closeChartTapMenu();
      }

      setSelectedDrawingId((previous) =>
        previous === nextSelectedId ? previous : nextSelectedId,
      );

      // Open the action sheet for the selected drawing, with its name and
      // whether it is locked.
    } else if (msg.type === 'DRAWING_ACTION_MENU_REQUEST') {
      closeChartTapMenu();
      openSelectedDrawingActionSheet({
        label:
          typeof msg.label === 'string' && msg.label
            ? msg.label
            : t('Drawing'),
        locked: msg.locked === true,
      });

      // The user added, moved, changed or deleted drawings in the chart page.
      // Save the new list in the app.
    } else if (msg.type === 'DRAWINGS_CHANGED') {
      // Ignore it while the chart is not fully built with the current look,
      // or when it comes from a pane that is not the active one.
      if (
        !chartInitializedRef.current ||
        !chartCanvasReady ||
        lastInitSigRef.current !== currentSig ||
        (
          chartWindows.isSplit
          && msg.chartWindowPaneId !== chartWindows.activePane.id
        )
      ) {
        return;
      }

      // Which drawing is selected now (none if empty).
      const nextSelectedDrawingId =
        typeof msg.selectedDrawingId === 'string' && msg.selectedDrawingId
          ? msg.selectedDrawingId
          : null;

      setSelectedDrawingId((previous) =>
        (previous === nextSelectedDrawingId ? previous : nextSelectedDrawingId));

      // Clean the list and keep only drawings that belong to this symbol,
      // timeframe and pane.
      const sanitizedNextDrawings = filterChartDrawingRecordsForCurrentChart(
        sanitizePersistedChartDrawings(msg.drawings),
        chartSymbol,
        chartTimeframe,
        sanitizedBackendCandles,
        chartWindows.isSplit ? chartWindows.activePane.id : undefined,
      );

      // With split windows, tag every drawing with the active pane.
      const nextDrawings = chartWindows.isSplit
        ? sanitizedNextDrawings.map((drawing) => ({
          ...drawing,
          chartWindowPaneId: chartWindows.activePane.id,
        }))
        : sanitizedNextDrawings;

      const nextSignature = buildChartDrawingRecordsSignature(nextDrawings);

      // Compare with the drawings the app already has.
      const nativeDrawingRecords = drawingRecordsRef.current;
      const nativeDrawingSignature = drawingSignatureRef.current;
      const hasNativeOrAcceptedDrawings =
        nativeDrawingRecords.length > 0 ||
        hasAcceptedNonEmptyWebViewDrawingsRef.current;

      // An empty list while the app has drawings, without the user clearing
      // them: probably a fresh page that has not loaded them yet.
      const unexpectedEmptyWebViewPayload =
        nextDrawings.length === 0 &&
        hasNativeOrAcceptedDrawings &&
        !allowNextEmptyDrawingSyncRef.current &&
        msg.allowEmptySync !== true;

      // Ignore it so saved drawings are not wiped by mistake.
      if (unexpectedEmptyWebViewPayload) {
        return;
      }

      // Split windows: the app keeps the undo/redo history per pane itself.
      if (chartWindows.isSplit) {
        const historyKey = getChartWindowDrawingHistoryKey(
          chartWindows.activePane.id,
          chartWindows.activePane.symbol,
          chartWindows.activePane.timeframe,
        );

        const alignedHistory = reconcileChartWindowDrawingHistory(
          chartWindowDrawingHistoriesRef.current[historyKey],
          nativeDrawingRecords,
        );

        // Add a history step only when the drawings really changed.
        const history = nextSignature === nativeDrawingSignature
          ? alignedHistory
          : recordChartWindowDrawingChange(alignedHistory, nextDrawings);

        chartWindowDrawingHistoriesRef.current[historyKey] = history;
        pruneChartWindowDrawingHistories(false);
        setDrawingHistoryState(
          getChartWindowDrawingHistoryAvailability(history),
        );

        // Single chart: the chart page keeps the undo/redo history and reports
        // whether undo or redo is possible.
      } else {
        const nextCanUndo = msg.canUndo === true;
        const nextCanRedo = msg.canRedo === true;
        setDrawingHistoryState((previous) =>
        (previous.canUndo === nextCanUndo && previous.canRedo === nextCanRedo
          ? previous
          : { canRedo: nextCanRedo, canUndo: nextCanUndo }));
      }

      // Remember that this list came from the page, so it is not sent back
      // to it.
      lastWebViewDrawingSignatureRef.current = nextSignature;

      // Note whether the page has accepted drawings, for the empty-list
      // guard above.
      if (nextDrawings.length > 0) {
        allowNextEmptyDrawingSyncRef.current = false;
        hasAcceptedNonEmptyWebViewDrawingsRef.current = true;
      } else {
        allowNextEmptyDrawingSyncRef.current = false;
        hasAcceptedNonEmptyWebViewDrawingsRef.current = false;
        chartTapMenuVisibleDrawingCountRef.current = 0;
      }
      if (
        typeof msg.visibleDrawingCount === 'number'
        && Number.isFinite(msg.visibleDrawingCount)
        && msg.visibleDrawingCount <= 0
      ) {
        chartTapMenuVisibleDrawingCountRef.current = 0;
      }

      // Save the changed drawings in the stored settings (for split windows,
      // only this pane's part of the symbol's list is replaced).
      if (nextSignature !== nativeDrawingSignature) {
        if (chartWindows.isSplit) {
          const currentBucket = useUserPreferences.getState()
            .chartDrawingRecordsBySymbol[getChartDrawingBucketKey(chartSymbol)] ?? [];
          setChartDrawingRecordsForSymbol(
            chartSymbol,
            replaceChartWindowPaneDrawings(
              currentBucket,
              nextDrawings,
              chartWindows.activePane,
            ),
          );
        } else {
          setChartDrawingRecordsForSymbol(chartSymbol, nextDrawings);
        }
      }

      // The page sent its newest drawings for the Objects list: run the
      // waiting callback that opens it.
    } else if (msg.type === 'DRAWINGS_SYNCED_FOR_OBJECTS') {
      const pendingRequest = pendingObjectsDrawingSyncRef.current;
      if (
        pendingRequest
        && Number(msg.requestId) === pendingRequest.requestId
      ) {
        pendingObjectsDrawingSyncRef.current = null;
        pendingRequest.onReady();
      }

      // The page reports a finger down or up on the chart.
    } else if (msg.type === 'CHART_TOUCH_STATE') {
      if (msg.active) {
        handleChartViewportTouchStart();
      } else {
        handleChartViewportTouchEnd();
      }

      // The page changed the active tool (for example a drawing finished):
      // update the app's tool state.
    } else if (msg.type === 'TOOL_ACTIVE_CHANGED') {
      // From a pane that is not the active one: ignore.
      if (
        chartWindows.isSplit
        && msg.chartWindowPaneId !== chartWindows.activePane.id
      ) {
        return;
      }

      const nextActiveTool = typeof msg.tool === 'string'
        ? msg.tool
        : CHART_NO_DRAWING_TOOL;

      // No tool: the tool no longer belongs to any pane.
      if (nextActiveTool === CHART_NO_DRAWING_TOOL) {
        chartDrawingToolOwnerPaneIdRef.current = null;
      }

      setActiveTool(nextActiveTool);
      setChartDrawingInputActive(msg.drawingActive === true);

      // The user tapped the control on a pending order line: open that pending
      // order's screen.
    } else if (msg.type === 'CHART_PENDING_ORDER_ACTION') {
      // Only for a message from the current account, context and chart
      // build.
      if (msg.sessionScope !== activeChartSessionCacheNamespace || msg.dataContextSig !== chartDataContextSig
        || msg.chartGeneration !== positionControlGeneration) return;

      // Find the order by its ticket (order number) on this symbol.
      const pending = activePendingOrders.find(order => order.ticket === Number(msg.ticket)
        && normalizeSymbol(order.symbol) === normalizeSymbol(chartSymbol));
      if (pending) {
        openModifyPositionModal({
          kind: 'pending-order',
          initialMode: 'modify',
          target: pendingOrderToModifyTarget(pending),
          sessionScope: activeChartSessionCacheNamespace,
        });
      }

      // The user used a control on an open-position line: the position
      // controls hook checks it and runs it.
    } else if (msg.type === 'CHART_POSITION_ACTION') {
      chartPositionControls.handle(msg);

      // The user drags a trade line (an SL/TP of a position or a preview line
      // of a new order).
    } else if (msg.type === 'CHART_TRADE_LINE_DRAG') {
      // From an older chart context: ignore.
      if (msg.dataContextSig !== chartDataContextSigRef.current) return;

      // Dragging a position's SL/TP is not allowed now: if the message
      // really belongs to this line and chart, remove its drag preview, then
      // stop.
      if (typeof msg.dragKey === 'string' && msg.dragKey.startsWith('position-stop:')
        && !chartPositionControls.validateDrag(msg)) {
        const target = parseChartPositionStopDragKey(msg.dragKey);
        if (target && msg.positionId === target.positionId && msg.levelRole === target.kind
          && msg.dataContextSig === chartPositionControlScope.dataContextSig
          && msg.chartGeneration === chartPositionControlScope.chartGeneration
          && msg.sessionScope === chartPositionControlScope.sessionScope) {
          clearChartPositionStopDragPreview(msg.dragKey);
          revertChartPositionStopOverlayInWebView(msg.dragKey);
        }

        return;
      }

      // Position SL/TP drag first; otherwise it is a new-order preview line
      // drag.
      if (!handleChartPositionStopDragMessage(msg)) {
        handleChartTradePreviewDragMessage(msg);
      }

      // The user scrolled to the oldest candle: load older history.
    } else if (msg.type === 'ON_PAGINATE_HISTORY') {
      paginate();

      // A single tap on the chart: open or close the round tap menu at that
      // spot.
    } else if (msg.type === 'CHART_TAP') {
      // From an older chart context: ignore.
      if (msg.dataContextSig !== chartDataContextSigRef.current) {
        return;
      }

      // Split windows: a single tap selects the pane after a short wait (it
      // may be the start of a double tap).
      // Undivided charts keep their established single-tap
      // radial. In divided mode the full pane waits for the
      // explicit CHART_DOUBLE_TAP emitted by its WebView.
      if (chartWindows.isSplit) {
        scheduleFullPaneSelection(msg.dataContextSig);
        return;
      }

      // Do not open the menu while a drawing tool or the lot editor is in
      // use, or just after the menu was closed.
      if (shouldSuppressChartTapMenu({
        activeTool,
        footerLotEditorFocused,
        footerLotEditorOpening,
        footerLotPickerOpen: footerLotPickerMode !== null,
        suppressUntil: chartTapMenuSuppressUntilRef.current,
      })) {
        setChartTapMenuAnchor(null);
        return;
      }

      // Tap position inside the chart; ignore broken values.
      const x = typeof msg.x === 'number' ? msg.x : NaN;
      const y = typeof msg.y === 'number' ? msg.y : NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return;
      }

      // Where the menu opens, and the chart price at that point (empty when
      // the page sent none).
      // CHART_TAP coordinates are already viewport-local.
      // Use them immediately without a measure/rAF delay, so
      // taps anywhere open at their own clamped position.
      const nextAnchor = {
        x,
        y,
        price: typeof msg.price === 'number' && Number.isFinite(msg.price) ? msg.price : null,
        time: typeof msg.time === 'number' && Number.isFinite(msg.time) ? Math.floor(msg.time) : null,
      };

      // Remember when the menu opened and whether the WebView actually had at
      // least one drawing rendered inside the visible chart viewport on tap 1.
      chartTapMenuVisibleDrawingCountRef.current =
        typeof msg.visibleDrawingCount === 'number' && Number.isFinite(msg.visibleDrawingCount)
          ? Math.max(0, Math.floor(msg.visibleDrawingCount))
          : 0;
      chartTapMenuOpenedAtRef.current = Date.now();

      // A valid tap opens the hidden radial here; the next
      // valid chart tap toggles the already-open radial off.
      if (chartTapMenuAnchor === null) {
        // WebView sends touch-release immediately after
        // CHART_TAP. Apply both changes together so another
        // render cannot interrupt the radial entrance.
        settleChartViewportTouchForRadialOpen();

        // Show the ring and start its opening on the native side now;
        // this screen's redraw for the open follows.
        chartTapRadialMenuRef.current?.showNow(nextAnchor);
      }

      setChartTapMenuAnchor((currentAnchor) => (
        currentAnchor ? null : nextAnchor
      ));

      // A double tap on the chart: only used with split windows.
    } else if (msg.type === 'CHART_DOUBLE_TAP') {
      // From an older chart context, or not split: ignore.
      if (msg.dataContextSig !== chartDataContextSigRef.current) {
        return;
      }

      if (!chartWindows.isSplit) {
        return;
      }

      // Cancel the waiting single-tap selection and make this pane the
      // toolbar target.
      cancelPendingFullPaneSelection();

      // Double tap owns the pane for every radial action as
      // well. Previously the full engine could retain null
      // (broadcast) ownership while the auxiliary path was
      // correctly pane-scoped.
      chartWindows.claimToolbarTarget(
        chartWindowsStateRef.current.activePaneId,
      );

      // Do not open the menu while a drawing tool or the lot editor is in
      // use, or just after the menu was closed.
      if (shouldSuppressChartTapMenu({
        activeTool,
        footerLotEditorFocused,
        footerLotEditorOpening,
        footerLotPickerOpen: footerLotPickerMode !== null,
        suppressUntil: chartTapMenuSuppressUntilRef.current,
      })) {
        setChartTapMenuAnchor(null);
        return;
      }

      // Tap position inside the chart; ignore broken values.
      const x = typeof msg.x === 'number' ? msg.x : NaN;
      const y = typeof msg.y === 'number' ? msg.y : NaN;
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        return;
      }

      // Where the menu opens and the chart price at that point.
      const nextAnchor = {
        x,
        y,
        price: typeof msg.price === 'number' && Number.isFinite(msg.price)
          ? msg.price
          : null,
      };

      // Update the stored chart position on screen first, then open the
      // menu.
      chartTapMenuVisibleDrawingCountRef.current = 0;
      chartTapMenuOpenedAtRef.current = Date.now();
      syncChartViewportFrame(() => {
        setChartTapMenuAnchor(nextAnchor);
      });

      // The chart page reports its layout: the visible price range, a price
      // range the user fixed by dragging the price axis, and the plot area
      // (the part where candles are drawn).
    } else if (msg.type === 'CHART_GEOMETRY') {
      // Price values only count for the current context.
      if (msg.dataContextSig === chartDataContextSigRef.current) {
        const rangeFrom = msg.priceRange?.from;
        const rangeTo = msg.priceRange?.to;

        // Keep the visible price range (lowest and highest price on screen),
        // or nothing when the values are broken.
        chartVisiblePriceRangeRef.current =
          typeof rangeFrom === 'number'
            && Number.isFinite(rangeFrom)
            && typeof rangeTo === 'number'
            && Number.isFinite(rangeTo)
            && rangeFrom !== rangeTo
            ? {
              from: Math.min(rangeFrom, rangeTo),
              to: Math.max(rangeFrom, rangeTo),
            }
            : null;

        // The price range the user set by hand, kept so it can be put back
        // after the chart is rebuilt.
        const manualRangeFrom = msg.manualPriceScale?.from;
        const manualRangeTo = msg.manualPriceScale?.to;
        const manualReferenceSpan = msg.manualPriceScale?.referenceSpan;

        // A valid manual range: keep it, with its reference span (its size
        // when it was set).
        if (
          typeof manualRangeFrom === 'number'
          && Number.isFinite(manualRangeFrom)
          && typeof manualRangeTo === 'number'
          && Number.isFinite(manualRangeTo)
          && manualRangeFrom !== manualRangeTo
        ) {
          const from = Math.min(manualRangeFrom, manualRangeTo);
          const to = Math.max(manualRangeFrom, manualRangeTo);
          chartManualPriceScaleRef.current = {
            from,
            to,
            referenceSpan:
              typeof manualReferenceSpan === 'number'
                && Number.isFinite(manualReferenceSpan)
                && manualReferenceSpan > 0
                ? manualReferenceSpan
                : to - from,
          };

          // No manual range (auto scale is on).
        } else {
          chartManualPriceScaleRef.current = null;
        }
      }

      // The plot area in pixels, only when all four numbers are valid.
      const nextPlotArea =
        msg.plotArea
          && typeof msg.plotArea.left === 'number'
          && Number.isFinite(msg.plotArea.left)
          && typeof msg.plotArea.top === 'number'
          && Number.isFinite(msg.plotArea.top)
          && typeof msg.plotArea.width === 'number'
          && Number.isFinite(msg.plotArea.width)
          && msg.plotArea.width > 0
          && typeof msg.plotArea.height === 'number'
          && Number.isFinite(msg.plotArea.height)
          && msg.plotArea.height > 0
          ? {
            left: msg.plotArea.left,
            top: msg.plotArea.top,
            width: msg.plotArea.width,
            height: msg.plotArea.height,
          }
          : null;

      // Store it, but keep the old object when nothing changed, so the
      // screen does not redraw for nothing.
      setChartPlotArea((current) => {
        if (
          current
          && nextPlotArea
          && current.left === nextPlotArea.left
          && current.top === nextPlotArea.top
          && current.width === nextPlotArea.width
          && current.height === nextPlotArea.height
        ) {
          return current;
        }

        return nextPlotArea;
      });

    } else if (msg.type === 'CHART_CROSSHAIR_CANDLE') {
      const rawCandle =
        msg.active === true && msg.candle && typeof msg.candle === 'object'
          ? (msg.candle as Record<string, unknown>)
          : null;
      if (
        rawCandle &&
        typeof rawCandle.time === 'number' &&
        Number.isFinite(rawCandle.time) &&
        typeof rawCandle.open === 'number' &&
        Number.isFinite(rawCandle.open) &&
        typeof rawCandle.high === 'number' &&
        Number.isFinite(rawCandle.high) &&
        typeof rawCandle.low === 'number' &&
        Number.isFinite(rawCandle.low) &&
        typeof rawCandle.close === 'number' &&
        Number.isFinite(rawCandle.close)
      ) {
        publishChartCrosshairOhlc({
          time: rawCandle.time,
          open: rawCandle.open,
          high: rawCandle.high,
          low: rawCandle.low,
          close: rawCandle.close,
          volume:
            typeof rawCandle.volume === 'number' && Number.isFinite(rawCandle.volume)
              ? rawCandle.volume
              : undefined,
          tickVolume:
            typeof rawCandle.tickVolume === 'number' && Number.isFinite(rawCandle.tickVolume)
              ? rawCandle.tickVolume
              : undefined,
          realVolume:
            typeof rawCandle.realVolume === 'number' && Number.isFinite(rawCandle.realVolume)
              ? rawCandle.realVolume
              : undefined,
        });
      } else {
        publishChartCrosshairOhlc(null);
      }

      // Memory diagnostics from the chart WebView (on-demand probe).
    } else if (msg.type === 'WEBVIEW_MEMORY_STATS') {
      publishChartWebViewMemoryStats(msg);

      // The chart page reported an error.
    } else if (msg.type === 'ERROR') {
      // Recoverable: the watchdog auto-retries, so this is a
      // dev-only diagnostic (console.log, no LogBox toast).
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        console.log('[CHART WEBVIEW ERROR]', msg.message);
      }

      // Errors while building or filling the chart: mark it as not built,
      // forget what was drawn, check the size again and send the init again
      // at once (bounded per context to prevent infinite retry storms).
      const bridgeErrorMessage = typeof msg.message === 'string' ? msg.message : '';
      if (/initChart|updateChartData|flushPendingTick|series not initialized|recoverChartSurface/.test(bridgeErrorMessage)) {
        const retryState = chartErrorRecoveryRetryRef.current;
        const nextRetryCount = retryState.contextKey === chartDataContextSigRef.current
          ? retryState.count + 1
          : 1;
        chartErrorRecoveryRetryRef.current = {
          contextKey: chartDataContextSigRef.current,
          count: nextRetryCount,
        };
        if (nextRetryCount <= CHART_ERROR_RECOVERY_MAX_RETRIES) {
          chartInitializedRef.current = false;
          lastInitSigRef.current = '';
          pendingChartDataPaintRef.current = {
            token: '',
            dataContextSig: '',
            confirmsUsableChart: false,
            retryScript: '',
            startedAt: 0,
            ackRetryCount: 0,
            lastAckRetryAt: 0,
          };

          renderedSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
          renderedSeriesTailBaseRef.current.canonicalCandles = null;
          renderedRenkoSeriesSnapshotRef.current = EMPTY_CHART_SERIES_SNAPSHOT;
          setChartCanvasReady(false);
          chartSurfaceNeedsForcedResizeRef.current = true;
          requestChartViewportRecovery(2);
          sendInit(true);
        }
      }
    }

    // A broken message must never crash the screen.
  } catch (_e) { }
};

// What the chart screen draws, from top to bottom: the header (menu button and toolbar), a
// broker feed warning, then the chart area. The chart area holds the inline Sell / lot / Buy
// row, the chart windows with the drawing tools sidebar and the chart WebView (plus loading and
// error covers), the symbol header and live O/H/L/C row, the tap menu, and the trade sheets,
// pickers and confirmations on top.
return (
  <Screen style={styles.screen} noBottomInset>
    {/* Headless quote bridge: owns the 400ms symbol quote subscription so steady-state
          quote ticks update `chartLiveQuoteRef` and live paint without re-rendering this
          22k-line screen while the trade sheet is closed. */}
    <ChartLiveQuoteHeadlessBridge
      key={`live-quote:${chartTradeDisplayQuoteScopeKey}`}
      chartSymbol={chartSymbol}
      chartRuntimeActive={chartRuntimeActive}
      onQuoteUpdate={handleHeadlessChartLiveQuoteUpdate}
    />

    {/* Invisible helper: on every live price it updates the profit/loss text on the open-position
          lines, without redrawing this big screen. The key resets it when the account or symbol
          changes. */}
    <ChartTradeOverlayLiveBridge
      key={chartTradeDisplayQuoteScopeKey}
      active={chartRuntimeActive && chartCanvasReady && webViewReady}
      symbol={chartSymbol}
      onQuote={applyLiveChartTradeOverlayQuote}
    />

    {/* Header bar at the top of the screen. */}
    <View style={styles.headerWrapper}>
      <View
        style={[styles.compactHeader, { paddingTop: chartHeaderTopPadding }]}

        // Measure the header height; the trade sheet uses it to place itself below the header.
        onLayout={(event) => {
          const nextHeight = Math.max(0, Math.round(event.nativeEvent.layout.height));
          if (nextHeight > 0) {
            setChartTradeCompactHeaderHeight((current) => (current === nextHeight ? current : nextHeight));
          }
        }}
      >
        {/* Menu button (three lines): opens the side menu (sidebar). On Android it opens as soon
              as the finger touches it, to feel instant. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Open menu')}
          style={styles.chartHeaderMenuButton}
          onPress={handleOpenSidebar}
          activateOnTouchStart={Platform.OS !== 'ios'}
          latencyLabel="chartHeader.menu"
          hitSlop={{ top: 8, bottom: 8, left: 16, right: 6 }}
          unstable_pressDelay={0}
        >
          <AppMenuIcon color={HEADER_CONTROL_COLOR} />
        </Pressable>
        <HeaderGatewayPingBadge
          active={isChartRouteActive}
          style={{ marginLeft: 8, marginRight: 8 }}
        />

        {/* The toolbar buttons scroll sideways just like Android, with whole-icon spacing so no icon is cut off at the right edge. */}
        <ScrollView
          horizontal
          style={styles.compactHeaderActionsViewport}
          contentContainerStyle={[
            styles.compactHeaderActionsContent,
            { columnGap: compactHeaderColumnGap },
          ]}
          showsHorizontalScrollIndicator={false}
          bounces={false}
          canCancelContentTouches={Platform.OS === 'ios'}
          onLayout={(event) => {
            const nextWidth = Math.max(0, Math.floor(event.nativeEvent.layout.width));
            if (nextWidth > 0) {
              setCompactHeaderActionsViewportWidth((current) => (current === nextWidth ? current : nextWidth));
            }
          }}

          // Taps work even while the keyboard is open.
          keyboardShouldPersistTaps="always"
        >
          {renderCompactHeaderToolbar()}
        </ScrollView>
      </View>
    </View>

    {/* Small warning banner when the broker's price feed has a problem, with a retry button.
          Hidden when the feed is healthy. */}
    <BrokerFeedHealthBanner
      compact
      latencyLabel="chart.feedHealth.retry"
      style={{ marginHorizontal: 10, marginBottom: 6 }}
    />

    {/* Main area under the header. It holds the chart, the trade footer and the trade sheet. */}
    <View
      ref={chartTradeHostRef}
      style={styles.flex1}

      // Measure this area. The trade sheet and the keyboard handling need its height.
      onLayout={(event) => {
        // When AndroidKeyboardInsetHost animates root paddingBottom at 60 fps
        // during footer lot editing, skip intermediate React state updates on
        // this heavy screen so the glide stays 100% on the UI thread with zero
        // JS-thread re-render jank.
        if (
          Platform.OS === 'android' &&
          isAndroidAnimatedKeyboardInsetActive() &&
          !showChartTradeSheet &&
          (
            footerLotEditorActiveRef.current ||
            footerLotEditorFocused ||
            footerLotEditorOpening ||
            keyboardVisibleHeight > 0
          )
        ) {
          return;
        }

        const nextHeight = Math.max(0, Math.round(event.nativeEvent.layout.height));

        // On Android the area shrinks when the keyboard opens. Remember its height only while no
        // keyboard or text field is open, so the "normal" height is known.
        const shouldRecordKeyboardFreeHostHeight =
          Platform.OS !== 'android' ||
          (
            keyboardVisibleHeight <= 0 &&
            !footerLotEditorFocused &&
            !footerLotEditorOpening &&
            !chartTradeCommentFocused
          );

        if (nextHeight > 0 && shouldRecordKeyboardFreeHostHeight) {
          setChartTradeKeyboardFreeHostHeight((current) => (
            current === nextHeight ? current : nextHeight
          ));
        }

        // Height available for the trade sheet; it may be kept fixed while the sheet is moving
        // so it does not jump.
        setChartTradeSheetHostHeight((current) => {
          return resolveChartTradeSheetHostHeight({
            currentHostHeight: current,
            nextHostHeight: nextHeight,
            freezeHostHeight: shouldFreezeChartTradeSheetHostHeight,
          });
        });

        // On the next frame, measure where the footer is and move it above the keyboard if
        // needed.
        requestAnimationFrame(() => {
          measureKeyboardDockAnchors(() => {
            recomputeKeyboardDockOffset();
          });
        });
      }}
    >
      {/* Container for the chart and footer. Scrolling is turned off: only the chart inside the
            WebView handles pan and zoom. It still reports position changes so the chart's place on
            screen stays known. */}
      <ScrollView

        // Keep the symbol header and trade footer at fixed screen positions.
        // Only the WebView chart handles pan/zoom; enabling this parent between
        // touches lets it scroll the entire layout before the bridge responds.
        canCancelContentTouches={false}
        {...(Platform.OS === 'ios' ? ({ delaysContentTouches: false } as object) : undefined)}
        ref={chartScrollRef}
        style={styles.card}
        contentContainerStyle={[
          styles.chartScrollContent,
          (!isChartExpanded || replayBridge.isReplayActive) && styles.chartScrollContentCompactLocked,
          isChartExpanded && !replayBridge.isReplayActive && { minHeight: fullscreenChartMinHeight },
        ]}

        // Settings that stop this container from scrolling, bouncing or stealing touches from
        // the chart.
        nestedScrollEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="always"
        scrollEventThrottle={16}

        // Keep the stored chart position on screen up to date.
        onScroll={() => syncChartViewportFrame()}
      >
        {/* Sell / lot / Buy row ABOVE the chart. Shown only with a single chart window, not in
              full screen, when quick trading is on and the user did not move the panel to the
              bottom. During Bar Replay, preserves the exact same Top slot routed to the
              in-memory paper-trading engine. */}
        {isBarReplayAllowed && replayBridge.isReplayActive && isReplayTradingEnabled() && !chartWindows.isSplit && !isChartExpanded && showChartMarketExecutionFooter && !chartOneClickPanelAtBottom && (
          <ReplayQuickTradeOverlay
            panelId={chartWindows.activePane.id}
            placement="top"
            displayDecimals={displayDecimals}
            fallbackBid={chartTradeFooterFallbackBid}
            fallbackAsk={chartTradeFooterFallbackAsk}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}
          />
        )}
        {!replayBridge.isReplayActive && !chartWindows.isSplit && !isChartExpanded && showChartMarketExecutionFooter && !chartOneClickPanelAtBottom && (
          // Live Sell and Buy buttons with the lot size between them. It sends market orders
          // (with the SL/TP from the SL/TP panel when it is open) and lets the user type or step
          // the lot size.
          <ChartTradeInlineFooter
            LiveTradeButtons={ChartTradeButtons}

            // Buttons are disabled while a pending order is being previewed on the chart.
            executionDisabled={chartPendingPreviewActive}
            styles={styles}
            animatedStyle={floatingFooterTradeReserveAnimatedStyle}
            containerRef={footerTradeRowAnchorRef}
            isDark={isDark}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}

            // On Android, hide this row while the floating copy of it (shown above the keyboard)
            // is visible.
            hideInlineTradeRow={Platform.OS === 'android' && isFloatingFooterTradeRowVisible}
            showFloatingFooterTradeRow={shouldMountFloatingFooterTradeRow}
            chartSymbol={chartSymbol}
            chartWindowPaneId={chartWindows.activePane.id}
            displayDecimals={displayDecimals}

            // The lot size and its broker limits (smallest, largest, step).
            tradeVolume={tradeVolume}
            tradeVolumeBounds={tradeVolumeBounds}
            comment={chartTradeComment}

            // SL/TP prices from the SL/TP panel, sent together with a market order when that
            // panel is open.
            stopLossPrice={directMarketStopLossPrice}
            takeProfitPrice={directMarketTakeProfitPrice}
            protectionDraftId={directMarketProtectionDraftId}

            // The symbol's smallest price step, used to check the SL/TP prices.
            pointSize={chartProtectionTickSize ?? 0}
            onTradeResult={handleChartTradeExecutionResult}
            onTradeQueueEvent={handleChartTradeQueueEvent}

            // Lot editor: start typing a lot, open the lot picker, the typed text and its
            // handlers, and the minus/plus buttons.
            onEditLot={handleFocusFooterLotEditor}
            onOpenLotEditor={handleOpenFooterLotPicker}
            isLotEditing={footerLotEditorFocused}
            lotDraft={lotInput}
            lotInputRef={footerLotEditorInputRef}
            onLotDraftChange={handleFooterLotDraftChange}
            onLotDraftBlur={handleBlurFooterLotEditor}
            onLotDraftEndEditing={handleEndFooterLotEditor}
            onLotDraftSubmit={handleSubmitFooterLotEditor}
            onDecreaseLot={handleDecreaseFooterLot}
            onIncreaseLot={handleIncreaseFooterLot}

            // Shows the lot as invalid (for example outside the broker's limits).
            lotInvalid={footerLotInvalid}
            invalidLotDisplay={footerLotInvalidDisplay}

            // Listen to live prices only while the chart is in use; the fallback prices are
            // shown until then.
            active={chartRuntimeActive}
            fallbackBid={chartTradeFooterFallbackBid}
            fallbackAsk={chartTradeFooterFallbackAsk}

            // Measure the row height and its position on screen.
            onLayout={(event) => {
              const nextHeight = Math.max(0, Math.round(event.nativeEvent.layout.height));
              if (nextHeight > 0) {
                setChartTradeInlineFooterHeight((current) => (current === nextHeight ? current : nextHeight));
              }

              measureFooterTradeRowAnchorFrame();
            }}
          />
        )}

        {/* Chart windows: one chart, or two charts side by side / stacked (split view). The main
              chart below is its child; the extra pane is drawn by this layout. Each pane can have
              its own symbol, look, drawings, price lines and a small trade row. */}
        <ChartWindowsLayout
          state={chartWindows.state}
          visualPreferencesByPane={chartWindowVisualPreferences}
          drawingsByPane={chartWindowDrawingRecordsByPane}
          viewportCommandsByPane={chartWindowViewportCommands}
          overlayPriceLinesByPane={chartWindowProtectionPriceLinesByPane}
          positions={positions}
          isScreenFocused={isScreenFocused}
          isDark={isDark}
          lotSize={tradeVolume}

          // Show the small Sell / Buy row in each pane when quick trading is on and not in full
          // screen (hidden during Bar Replay so simulated orders route through the Replay Buy/Sell bar).
          showTradeRow={!replayBridge.isReplayActive && !isChartExpanded && showChartMarketExecutionFooter}
          executionDisabled={chartPendingPreviewActive}
          lotInvalid={footerLotInvalid}
          invalidLotDisplay={footerLotInvalidDisplay}
          isTradeExecutionFocused={isTradeExecutionFocused}
          radialMenuOpen={chartTapMenuAnchor !== null}

          // In full screen with a chosen pane, show only that pane.
          showOnlyActivePane={
            isChartExpanded && chartWindows.toolbarTargetPaneId !== null
          }

          // Pane events: make a pane the toolbar target, select it, open its tap menu or symbol
          // picker, and report its position on screen.
          onClaimPane={chartWindows.claimToolbarTarget}
          onSelectPane={handleSelectChartWindowPane}
          onOpenPaneRadialMenu={handleOpenChartWindowPaneRadialMenu}
          onOpenPaneSymbolPicker={handleOpenChartWindowPaneSymbolPicker}
          onAuxiliaryPaneFrameChange={setAuxiliaryChartPaneViewport}

          // Trades placed from a pane use the same result handling and lot editor as the main
          // chart.
          onTradeResult={handleChartTradeExecutionResult}
          onTradeQueueEvent={handleChartTradeQueueEvent}
          onOpenLotEditor={handleOpenFooterLotPicker}
          onDecreaseLot={handleDecreaseFooterLot}
          onIncreaseLot={handleIncreaseFooterLot}
        >
          {/* Box of the main chart. In full screen it gets a minimum height; while the lot editor
                is open its height is fixed so the chart does not jump. */}
          <View
            style={[
              styles.chartContainer,
              isChartExpanded && !replayBridge.isReplayActive && { minHeight: fullscreenChartMinHeight },
              focusedLotChartViewportHeight > 0 && {
                flex: 0,
                height: focusedLotChartViewportHeight,
              },
            ]}
          >
            {/* Row: drawing tools sidebar on the left, the chart on the right. */}
            <View
              style={[
                styles.chartContainerRow,
                frozenFooterLotChartViewportStyle && styles.chartContainerRowFrozen,
              ]}
            >
              {/* Vertical drawing toolbar (when turned on): choose a tool, undo/redo, magnet,
                    sticky mode, lock all, hide all, zoom and clear drawings. */}
              <ChartDrawingToolsSidebar
                activeTool={activeTool}
                chartHideAll={chartHideAll}
                chartLockAll={chartLockAll}

                // Sidebar colors: blue for the active tool, chart background and border colors.
                colors={{
                  blue: BLUE,
                  textMuted: TEXT_MUTED,
                  background: resolvedChartColors.background,
                  border: chartAxisBorderColor,
                  separator: chartAxisBorderColor,
                }}

                // Current settings (magnet, full screen, theme) and the actions behind each
                // sidebar button.
                drawingMagnetMode={drawingMagnetMode}
                isChartExpanded={isChartExpanded}
                isDark={isDark}
                onClearDrawings={handleClearDrawings}
                onOpenDrawingTools={() => routeChartWindowToolbarAction('drawings')}
                onRedoDrawing={handleRedoDrawing}
                onSelectTool={handleSetTool}
                onToggleHide={handleToggleHide}
                onToggleLock={handleToggleLock}
                onToggleMagnetMode={handleToggleMagnetMode}
                onToggleStickyMode={handleToggleStickyMode}
                onUndoDrawing={handleUndoDrawing}
                onZoomTool={handleZoomTool}

                // The sidebar is shown only when the drawing toolbar setting is on.
                showDrawingToolbar={showChartDrawingToolbar}
                stickyDrawingMode={stickyDrawingMode}
              />

              {/* The chart viewport: the area that holds the WebView and the covers drawn over
                    it. */}
              <View
                ref={chartViewportRef}
                style={[
                  styles.chartViewport,
                  frozenFooterLotChartViewportStyle,

                  // With split windows and the tap menu open, lift this pane above its neighbour
                  // so the round menu is not cut off.
                  // Only a split chart needs this lift so the radial can cross
                  // its sibling pane. Avoid restacking the undivided WebView.
                  chartWindows.isSplit
                  && chartTapMenuAnchor !== null
                  && { overflow: 'visible', zIndex: 80, elevation: 80 },
                ]}

                // Track whether a finger is on the chart right now (a safety timer resets it if
                // the end event is lost).
                onTouchStart={handleChartViewportTouchStart}
                onTouchEnd={handleChartViewportTouchEnd}
                onTouchCancel={handleChartViewportTouchEnd}

                // When the chart area changes size, tell the WebView its new size.
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout;

                  // Not laid out yet.
                  if (width <= 0 || height <= 0) {
                    return;
                  }

                  // While another screen is shown, only the very first size is taken (so a
                  // hidden chart starts with a usable size).
                  const needsInitialBackgroundBounds =
                    lastChartViewportSizeRef.current.width <= 0 ||
                    lastChartViewportSizeRef.current.height <= 0;

                  if (!isScreenFocused && !needsInitialBackgroundBounds) {
                    return;
                  }

                  // While the keyboard or lot editor makes the area smaller for a moment, keep
                  // the old size so the chart does not squeeze and jump back.
                  const freezeViewportResize =
                    (shouldFreezeChartViewportResize || footerLotEditorActiveRef.current) &&
                    lastChartViewportSizeRef.current.height > 0 &&
                    height < lastChartViewportSizeRef.current.height;

                  if (freezeViewportResize) {
                    return;
                  }

                  // Store the size for the tap menu (equality-guarded) and resize the chart in the WebView.
                  if (
                    chartTapMenuBoundsRef.current.width !== width
                    || chartTapMenuBoundsRef.current.height !== height
                  ) {
                    chartTapMenuBoundsRef.current = { width, height };
                    syncChartSymbolHeaderDragBounds();
                    setChartTapMenuBounds({ width, height });
                  }
                  scheduleChartViewportResize(width, height, true);

                  // Also update the stored chart position on screen.
                  if (isScreenFocused) {
                    syncChartViewportFrame();
                  }
                }}
              >
                {/* Loading cover: a spinner and "Loading chart data..." until real candles are
                      painted (the rule that decides it never shows it on Android). Touches pass
                      through it. */}
                {shouldShowChartLoadingOverlay && (
                  <View pointerEvents="none" style={styles.chartOverlay}>
                    <ActivityIndicator size="large" color={BLUE} />
                    <Text style={styles.overlayText}>{t('Loading chart data...')}</Text>
                  </View>
                )}

                {/* Error cover: "Unable to load chart" with the reason, a Retry button (hidden
                      after rebuilds of the chart failed too often) and a "Select Symbol" button. */}
                {chartSurfaceReady && isError && !isLoading && (
                  <View pointerEvents="box-none" style={styles.chartOverlay}>
                    <Ionicons name="cloud-offline-outline" size={36} color={TEXT_MUTED} />
                    <Text style={styles.overlayText}>{t('Unable to load chart')}</Text>
                    <Text style={styles.overlaySubText}>{chartDisplayError ?? t('Waiting for market data connection...')}</Text>
                    <View style={styles.overlayActions}>
                      {!chartSurfaceRecoveryExhausted && (
                        <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={refreshChartHistory}>
                          <Text style={styles.overlayActionText}>{t('Retry')}</Text>
                        </Pressable>
                      )}
                      <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={handleOpenSymbolPicker}>
                        <Text style={styles.overlayActionText}>{t('Select Symbol')}</Text>
                      </Pressable>
                    </View>
                  </View>
                )}

                {/* "No market data available" cover: the server sent no candles for this symbol.
                      Buttons to retry or pick another symbol. */}
                {chartSurfaceReady && isNoMarketData && !isError && (
                  <View pointerEvents="box-none" style={styles.chartOverlay}>
                    <Ionicons name="analytics-outline" size={36} color={TEXT_MUTED} />
                    <Text style={styles.overlayText}>{t('No market data available')}</Text>
                    <Text style={styles.overlaySubText}>{t('Waiting for backend candle data...')}</Text>
                    <View style={styles.overlayActions}>
                      <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={refreshChartHistory}>
                        <Text style={styles.overlayActionText}>{t('Retry')}</Text>
                      </Pressable>
                      <Pressable accessibilityRole="button" style={styles.overlayAction} onPress={handleOpenSymbolPicker}>
                        <Text style={styles.overlayActionText}>{t('Select Symbol')}</Text>
                      </Pressable>
                    </View>
                    <View
                      pointerEvents="none"
                      style={{
                        position: 'absolute',
                        top: 0,
                        right: 0,
                        bottom: 0,
                        width: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
                        backgroundColor: resolvedChartColors.background,
                        borderLeftWidth: 1,
                        borderLeftColor: chartAxisBorderColor,
                        justifyContent: 'space-between',
                        paddingVertical: 10,
                        paddingHorizontal: 4,
                      }}
                    >
                      {noMarketDataPriceScaleLabels.map((label, idx) => (
                        <Text
                          key={idx}
                          numberOfLines={1}
                          style={{
                            color: resolvedChartColors.foreground,
                            fontSize: FONT_SIZE.sm,
                            fontWeight: FONT_WEIGHT.regular,
                            textAlign: 'right',
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {label}
                        </Text>
                      ))}
                    </View>
                  </View>
                )}

                {/* The chart itself: a WebView (a small built-in browser) that runs the
                      Lightweight Charts library. It is mounted only once the chart surface is ready
                      (first visit or early start-up boot), then kept. */}
                {!isWebViewCurrentlyEvicted ? (
                  <>
                    {chartSurfaceReady ? (
                      <WebView

                    // Changing the key creates a brand new WebView. The generation number goes
                    // up when the old one crashed or had to be rebuilt.
                    key={`${CHART_DEV_SOURCE_KEY}:${chartWebViewGeneration}`}
                    ref={webViewRef}

                    // The chart page (HTML and script) loaded into the WebView.
                    source={CHART_SOURCE}

                    // The chart stays invisible (opacity 0) until a usable chart is painted, or
                    // while Android keeps the previous chart on screen.
                    style={{
                      flex: 1,
                      backgroundColor: resolvedChartColors.background,

                      // Keep confirmed Android candles visible during a
                      // timeframe handoff. Unconfirmed first-load data stays
                      // hidden until exact history has painted.
                      opacity: hasUsableRetainedChart || retainPreviousChartSurface ? 1 : 0,
                    }}

                    // While an old chart is only kept on screen as a placeholder, it does not
                    // take touches.
                    pointerEvents={retainPreviousChartSurface ? 'none' : 'auto'}

                    // Always keep View.LAYER_TYPE_NONE on Android: on hardware-accelerated
                    // Activities Chromium WebView already renders at full 60/120fps via HWUI's
                    // direct DrawGL functor without allocating an extra offscreen GPU FBO
                    // texture. Forcing or toggling `androidLayerType="hardware"` allocates an
                    // extra FBO and can race MainActivity/RenderThread `glDeleteTextures`
                    // teardown on mobile GPU drivers (SIGSEGV).
                    androidLayerType="none"

                    // The page itself must not scroll; the chart handles its own gestures.
                    scrollEnabled={false}

                    // Keep Android's parent ScrollView from cancelling an
                    // axis drag after the WebView has claimed the gesture.
                    nestedScrollEnabled

                    // iOS: the WKWebView's own scroll view must not rubber-band
                    // vertical drags either — the chart page owns its gestures.
                    bounces={false}
                    showsVerticalScrollIndicator={false}
                    showsHorizontalScrollIndicator={false}

                    // Loading rules: only the local chart page may be opened; JavaScript is on.
                    // Disable disk caching/DOM storage/cookies on Android too so Chromium does not
                    // accumulate 15-45 MB of Code Cache / GPUCache on device ROM for local inline HTML.
                    originWhitelist={['*']}
                    onShouldStartLoadWithRequest={allowLocalChartNavigation}
                    javaScriptEnabled={true}
                    cacheEnabled={Platform.OS === 'android' ? false : !__DEV__}
                    {...IOS_ONLY_CHART_WEBVIEW_PROPS}
                    cacheMode={Platform.OS === 'android' ? 'LOAD_NO_CACHE' : undefined}
                    domStorageEnabled={false}
                    thirdPartyCookiesEnabled={false}
                    sharedCookiesEnabled={false}
                    saveFormDataDisabled={true}

                    // Do not let Android recolor the page in dark mode or scale the DOM price
                    // badge relative to the canvas price axis when Android font size is raised.
                    forceDarkOn={false}
                    textZoom={Platform.OS === 'android' ? 100 : undefined}

                    // The page starts loading (first load or reload): forget all cached charts
                    // and pending switches, reset the bridge state and mark the WebView as not
                    // ready.
                    onLoadStart={() => {
                      paintedChartContextLruRef.current.clear();
                      cancelPendingChartContextActivation();
                      pendingChartWebViewRecoveryRef.current = false;

                      // A real document load must always create a fresh
                      // false -> true readiness transition. Without this, a
                      // remounted WebView can inherit ready=true and wait for
                      // the three-second watchdog before initChart is retried.
                      resetChartBridgeState();
                      chartDrawingToolsInjectedRef.current = chartPayloadDeferredDrawingToolsRef.current !== true;
                      webViewReadyRef.current = false;
                      setWebViewReady(false);
                    }}

                    // Once the inline HTML document has loaded into the WebView, release the
                    // module-level ~1.2 MB cached HTML payload (and lazy drawing tools buffer if
                    // not deferred or already injected) so Hermes can reclaim them immediately.
                    // `mountedChartWebViewPayloadRef.current` stays stable while mounted so
                    // `RNCWebView` does not reload blank, and is cleared on eviction/recovery/unmount.
                    onLoadEnd={() => {
                      cachedChartWebViewPayload = null;
                      if (!chartPayloadDeferredDrawingToolsRef.current || chartDrawingToolsInjectedRef.current) {
                        cachedLazyChartDrawingToolsJs = null;
                      }
                    }}

                    // iOS killed the WebView's browser process (often low memory): recover by
                    // building a new WebView.
                    onContentProcessDidTerminate={() => {
                      handleChartWebViewProcessLoss('iOS', chartWebViewGeneration);
                    }}

                    // Android lost the WebView's browser process: same recovery.
                    onRenderProcessGone={() => {
                      handleChartWebViewProcessLoss('Android', chartWebViewGeneration);
                    }}

                    // Messages from the chart page to the app (the "bridge"). Each message has a
                    // type; the main ones say: warm switch done, page loaded, chart built,
                    // candles drawn, drawing changes, chart taps and gestures, and
                    // position/order line actions.
                    onMessage={handleChartWebViewMessage}
                  />
                    ) : null}
                  </>
                ) : null}

                {/* Symbol header over the top-left of the chart: symbol name, dropdown chevron,
                      optional category badge, full name, "Market Closed" note and the live
                      O/H/L/C row. Always keep the active symbol ticker + chevron visible so
                      traders never lose sight of the active symbol, while `showTicker` toggles
                      the extended category badge and full instrument description. */}
                <GestureDetector gesture={chartSymbolHeaderDragGesture}>
                <Animated.View
                  collapsable={false}
                  style={[
                    styles.chartOverlaySymbolSection,

                    // UI-thread Reanimated GPU transform + visual arm cue (zero per-move setState).
                    isSymbolHeaderMovable && chartSymbolHeaderAnimatedStyle,
                  ]}

                  // Remember the header size; position line labels stay below it and drag bounds update.
                  onLayout={(event) => {
                    const { width, height } = event.nativeEvent.layout;
                    chartSymbolHeaderSizeRef.current = { width, height };
                    syncChartSymbolHeaderDragBounds();
                    setChartSymbolHeaderHeight((current) => current === height ? current : height);
                  }}
                >
                  <View collapsable={false} style={[styles.symbolSection, { minHeight: 0 }]}>
                    {/* Tap target that opens the symbol picker. When the header can be moved,
                          the picker opens on release instead of on touch, so a drag does not open
                          it. */}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('Select Symbol')}
                      style={styles.symbolSectionTapTarget}
                      onPress={handleOpenSymbolPicker}
                      onPressOut={handleChartSymbolHeaderPressOut}
                      activateOnPressIn={!isSymbolHeaderMovable}
                      activateOnTouchStart={!isSymbolHeaderMovable}
                      hitSlop={8}
                      unstable_pressDelay={0}
                    >
                      <View collapsable={false} style={styles.symbolSectionContent}>
                        {/* Active symbol name + dropdown chevron are always visible on the chart
                              header. Render directly inside one flat flex-start row without nested
                              flexShrink: 1 / maxWidth:'100%' or Android ShadowStyleSpan+alpha
                              layers so RN 0.88 Android Fabric always paints the ticker beside the
                              chevron. */}
                        <View collapsable={false} style={styles.symbolNameRow}>
                          <Text
                            style={[
                              styles.symbolText,
                              Platform.OS === 'android'
                                ? null
                                : {
                                    opacity: 0.9,
                                    textShadowColor: isDark ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.8)',
                                    textShadowOffset: { width: 0, height: 1 },
                                    textShadowRadius: 2,
                                  },
                            ]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            maxFontSizeMultiplier={1.2}
                          >
                            {displaySymbol}
                          </Text>
                          <Ionicons name="chevron-down" size={10} color={T.text} style={{ flexShrink: 0 }} />
                          {chartDisplay.showTicker && !compactVerticalChartWindow && symbolCategory ? (
                            <View style={[styles.fxBadge, { marginLeft: 4 }]}>
                              <Text style={styles.fxBadgeText} numberOfLines={1}>{symbolCategory}</Text>
                            </View>
                          ) : null}
                        </View>

                        {/* Full symbol name, plus "Market Closed" when the market is closed
                              (controlled by "Show ticker" and hidden in short stacked windows). */}
                        {chartDisplay.showTicker && !compactVerticalChartWindow ? <View style={styles.symbolMetaRow}>
                          <Text
                            style={[
                              styles.symbolSubText,
                              Platform.OS === 'android'
                                ? null
                                : {
                                    textShadowColor: isDark ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.8)',
                                    textShadowOffset: { width: 0, height: 1 },
                                    textShadowRadius: 2,
                                  },
                            ]}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            maxFontSizeMultiplier={1.2}
                          >
                            {symbolName}{isChartMarketClosed ? ` · ${t('Market Closed')}` : ''}
                          </Text>
                        </View> : null}

                        {/* Live O/H/L/C row of the current candle. It listens to the live
                              candle by itself, so price changes do not redraw this whole screen.
                              The key gives a fresh row for each context. */}
                        {showChartMetaRow && !compactVerticalChartWindow && (
                          <ChartLiveOhlcRow
                            key={chartDataContextSig}
                            contextKey={chartDataContextSig}
                            fallbackCandle={chartMetaLastCandle}
                            subscribe={subscribeChartLiveOhlc}
                            displayDecimals={displayDecimals}
                            neutralColor={chartMetaNeutralColor}
                            isDark={isDark}
                            rowStyle={styles.symbolOhlcRow}
                            pairStyle={styles.symbolOhlcPair}
                            labelStyle={styles.symbolOhlcLabel}
                            valueStyle={styles.symbolOhlcValue}
                            maxRowWidth={Math.max(160, (chartTapMenuBounds.width || screenWidth) - 72)}
                            subscribeCrosshair={subscribeChartCrosshairOhlc}
                          />
                        )}
                      </View>
                    </Pressable>
                  </View>
                </Animated.View>
                </GestureDetector>

                {/* Round tap menu that opens where the user tapped the chart. It offers
                      timeframes, chart windows, objects (drawings list), drawing tools, indicators,
                      symbol picker and scale controls. It gets the tap position (no position =
                      closed), the chart area size and the current timeframe to highlight. */}

                {/* Keep the radial mounted between taps so Android can reuse
                    its native layer; `visible` hides input and accessibility. */}
                <ChartTapRadialMenu
                  anchor={chartTapMenuAnchor}
                  visible={chartTapMenuAnchor !== null}
                  ref={chartTapRadialMenuRef}
                  bounds={chartTapMenuBounds}
                  activeTimeframe={chartTimeframe}
                  accentColor={RADIAL_MENU_RING_COLOR}
                  mutedColor={T.text}
                  isDark={isDark}

                  // What each menu item opens.
                  onDismiss={handleChartTapMenuDismiss}
                  onSelectTimeframe={handleTimeframeSelect}
                  onOpenChartWindows={handleOpenChartWindows}
                  onOpenDrawingTools={handleRadialOpenDrawingTools}
                  onOpenIndicators={handleRadialOpenIndicators}
                  onOpenSymbolPicker={handleRadialOpenSymbolPicker}
                  onOpenScaleControls={handleRadialOpenChartScaleMenu}
                />

                {/* Trade confirmation bar over the chart after a trade, while no trade sheet is
                      open (the sheet shows its own copy above it). */}
                {chartTradeReceipt && !showChartTradeSheet
                  ? renderChartTradeReceiptBar(chartTradeReceipt)
                  : null}

              </View>
            </View>
          </View>

          {/* Old inline copy of the trade sheet, always hidden (display none). The switch above
                is off, so this block is never mounted; the real sheet is in the trade overlay
                layer. Kept for compatibility. */}
          {mountHiddenInlineTradeSheet && !chartWindows.isSplit && !isChartExpanded && showChartTradeSheet && (
            <View
              style={[
                styles.bottomArea,
                { display: 'none', paddingBottom: 0 },
              ]}
            >
              {/* Animated sheet frame (Animated.View = a view whose style can move smoothly). */}
              <Animated.View
                style={[
                  { display: 'none' },
                  styles.chartTradeSheetFrame,
                  { height: chartTradeSheetMaxHeight },
                  chartTradeSheetAnimatedStyle,
                ]}
              >
                <View
                  style={[
                    styles.chartTradeSheet,
                    styles.chartTradeSheetInline,
                    styles.chartTradeSheetInlineFloating,
                    useMtPendingTradeSheetLayout && styles.chartTradeSheetPending,
                  ]}
                >
                  {/* Drag handle with SL/TP chips, then the symbol and live price header. */}
                  {renderChartTradeSheetDragHeader()}
                  {renderChartTradeSheetTopHeader()}

                  {/* Order type tabs (Market Execution, Buy Limit, Sell Stop ...) in a sideways
                        scrolling row. */}
                  <ScrollView
                    ref={chartTradeTypeTabsInlineScrollRef}
                    horizontal
                    nestedScrollEnabled
                    directionalLockEnabled
                    keyboardShouldPersistTaps="always"
                    showsHorizontalScrollIndicator={false}
                    style={[
                      styles.chartTradeTypeTabsScroll,
                      useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsScrollPending,
                    ]}
                    contentContainerStyle={[
                      styles.chartTradeTypeTabs,
                      useMtPendingTradeSheetLayout && styles.chartTradeTypeTabsPending,
                    ]}
                  >
                    {/* One tab per order type; the selected one is highlighted. */}
                    {CHART_ORDER_TYPES.map((option) => {
                      const active = option === chartTradeOrderType;

                      return (
                        // One tab; tapping it selects that order type.
                        <Pressable
                          key={option}
                          hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
                          style={[
                            styles.chartTradeTypeTab,
                            useMtPendingTradeSheetLayout && styles.chartTradeTypeTabPending,
                            active && styles.chartTradeTypeTabActive,
                            useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabPendingActive,
                          ]}
                          onPress={() => handleChartTradeOrderTypeSelect(option)}
                          unstable_pressDelay={0}
                        >
                          <Text
                            style={[
                              styles.chartTradeTypeTabText,
                              useMtPendingTradeSheetLayout && styles.chartTradeTypeTabTextPending,
                              active && styles.chartTradeTypeTabTextActive,
                              useMtPendingTradeSheetLayout && active && styles.chartTradeTypeTabTextPendingActive,
                            ]}
                            numberOfLines={1}
                          >
                            {option}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  {/* Scrolling body of the sheet. The keyboard closes when the user drags it,
                        except while the comment is being typed. */}
                  <ScrollView
                    canCancelContentTouches={Platform.OS === 'ios'}
                    ref={undefined}
                    style={styles.chartTradeSheetContentScroll}
                    contentContainerStyle={[
                      styles.chartTradeSheetContent,
                      { paddingBottom: chartTradeSheetContentBottomPadding },
                    ]}
                    nestedScrollEnabled
                    bounces={false}
                    keyboardShouldPersistTaps="always"
                    keyboardDismissMode={chartTradeCommentFocused ? 'none' : Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
                    scrollEventThrottle={16}

                    // Remember how far the body is scrolled.
                    onScroll={(event) => {
                      chartTradeSheetScrollOffsetRef.current = event.nativeEvent.contentOffset.y;
                    }}
                  >
                    <View style={[styles.chartTradeSheetBody, useMtPendingTradeSheetLayout && styles.chartTradeSheetBodyPending]}>
                      {/* Volume card: a text field for the volume with a stepper button, and on
                            the right a switch between showing lots or margin. */}
                      <View
                        style={[styles.chartTradeVolumeCard, useMtPendingTradeSheetLayout && styles.chartTradeVolumeCardPending]}
                      >
                        <View style={[styles.chartTradeVolumeSide, useMtPendingTradeSheetLayout && styles.chartTradeVolumeSidePending]}>
                          <Text style={[styles.chartTradeCardLabel, useMtPendingTradeSheetLayout && styles.chartTradeCardLabelPending]}>{t('Volume')}</Text>
                          <View style={styles.chartTradeVolumeValueGroup}>
                            {/* Volume field: shows the typed text while editing, otherwise the
                                  formatted volume. */}
                            <TextInput
                              style={[
                                styles.chartTradeVolumeInput,
                                useMtPendingTradeSheetLayout && styles.chartTradeVolumeInputPending,
                              ]}
                              value={chartTradeVolumeInputFocused ? chartTradeVolumeDraft : chartTradeVolumePrimaryDisplay}
                              onFocus={handleFocusChartTradeVolumeInput}
                              onChangeText={handleChartTradeVolumeDraftChange}
                              onBlur={handleBlurChartTradeVolumeDraft}
                              onEndEditing={handleEndChartTradeVolumeDraft}
                              keyboardType="decimal-pad"
                              returnKeyType="done"
                              selectTextOnFocus
                              showSoftInputOnFocus
                              onSubmitEditing={handleSubmitChartTradeVolumeDraft}
                              placeholder={passiveLotDisplay}
                              placeholderTextColor="#94A3B8"
                            />

                            {/* Up/down button that opens the volume stepper. */}
                            <Pressable
                              style={[
                                styles.chartTradeStepperLaunchButton,
                                useMtPendingTradeSheetLayout && styles.chartTradeStepperLaunchButtonPending,
                              ]}
                              onPress={(event) => {
                                event.stopPropagation?.();
                                runImmediateAction('chart.tradeSheet.stepper.volume', () => setChartStepperEditor({ kind: 'volume' }));
                              }}
                              hitSlop={8}
                              unstable_pressDelay={0}
                              activateOnPressIn
                            >
                              <View style={styles.chartTradeStepperLaunchIconStack}>
                                <Ionicons name="chevron-up" size={12} color={TEXT_MUTED} />
                                <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} />
                              </View>
                            </Pressable>
                          </View>
                        </View>
                        <View style={styles.chartTradeVolumeDivider} />

                        {/* Tap to switch the volume display between lots and margin. */}
                        <Pressable
                          style={[styles.chartTradeVolumeUnitSide, useMtPendingTradeSheetLayout && styles.chartTradeVolumeUnitSidePending]}
                          onPress={(event) => {
                            event.stopPropagation?.();
                            handleToggleChartTradeVolumeDisplayMode();
                          }}
                          hitSlop={8}
                          unstable_pressDelay={0}
                        >
                          {/* Current mode name ("Lots" or "Margin") with small up/down arrows. */}
                          <Text
                            style={[styles.chartTradeCardValue, useMtPendingTradeSheetLayout && styles.chartTradeCardValuePending]}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                          >
                            {t(chartTradeVolumeModeLabel)}
                          </Text>
                          <View
                            style={[
                              styles.chartTradeStepperLaunchButton,
                              useMtPendingTradeSheetLayout && styles.chartTradeStepperLaunchButtonPending,
                            ]}
                          >
                            <View style={styles.chartTradeStepperLaunchIconStack}>
                              <Ionicons name="chevron-up" size={12} color={TEXT_MUTED} />
                              <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} />
                            </View>
                          </View>
                        </Pressable>
                      </View>

                      {/* Slider to change the volume within the broker's limits. */}
                      <ChartTradeVolumeSlider
                        styles={styles}
                        value={tradeVolume}
                        bounds={tradeVolumeBounds}
                        onChange={updateTradeVolume}
                      />

                      {/* Info row: lots and max lots (in margin mode) or the estimated margin (in
                            lots mode), then balance and free margin. */}
                      <View style={[styles.chartTradeMetaRow, useMtPendingTradeSheetLayout && styles.chartTradeMetaRowPending]}>
                        {isChartTradeMarginMode ? (
                          <Text
                            style={[styles.chartTradeMetaText, styles.chartTradeMetaSummary, useMtPendingTradeSheetLayout && styles.chartTradeMetaTextPending]}
                            numberOfLines={1}
                          >
                            {t('Lots')}: <Text style={styles.chartTradeMetaSummaryValue}>{passiveLotDisplay}</Text>{'  '}
                            {t('Max')}: <Text style={styles.chartTradeMetaSummaryValue}>{chartTradeMaxVolumeDisplay}</Text>
                          </Text>
                        ) : (
                          <Text style={[styles.chartTradeMetaLink, useMtPendingTradeSheetLayout && styles.chartTradeMetaLinkPending]}>
                            {t('Margin')} <Text style={styles.chartTradeMetaText}>≈ {fmt.price(chartTradeMarginEstimate)} {accountCurrency}</Text>
                          </Text>
                        )}
                        <Text style={[styles.chartTradeMetaText, useMtPendingTradeSheetLayout && styles.chartTradeMetaTextPending]}>
                          {t('Balance')}: {fmt.price(accountBalance)} {accountCurrency}
                        </Text>
                        <Text style={[styles.chartTradeMetaText, useMtPendingTradeSheetLayout && styles.chartTradeMetaTextPending]}>
                          {t('Free')}: {fmt.price(accountFreeMargin)} {accountCurrency}
                        </Text>
                      </View>

                      {/* Pending orders only: the order price card. Tap it to open the price
                            stepper, or drag on the value to change the price (not while the order
                            is being sent). */}
                      {isPendingChartOrderType(chartTradeOrderType) && (
                        <Pressable
                          style={[
                            styles.chartTradePriceCard,
                            styles.chartTradePriceCardPending,
                            useMtPendingTradeSheetLayout && styles.chartTradePriceCardPendingMt,
                          ]}
                          onPress={() => runImmediateAction('chart.tradeSheet.stepper.price', () => setChartStepperEditor({ kind: 'price' }))}
                          unstable_pressDelay={0}
                        >
                          {/* "Price" label, then the draggable price value (dashes when no price
                                is set) and its stepper button. */}
                          <Text style={[styles.chartTradeCardLabel, useMtPendingTradeSheetLayout && styles.chartTradeCardLabelPending]}>{t('Price')}</Text>
                          <PriceDragControl style={styles.chartTradeVolumeValueGroup} label={t('Price')}
                            value={chartTradePrice} step={chartProtectionTickSize ?? chartPointSize * 10} decimals={displayDecimals} enabled={!chartPendingOrderSubmitting}
                            onChange={(price) => { if (!chartPendingSubmitLockRef.current) applyChartTradePreviewDragPrice('entry', price); }}>
                            <Text
                              style={[
                                styles.chartTradePriceInput,
                                styles.chartTradePriceInputPending,
                                useMtPendingTradeSheetLayout && styles.chartTradePriceInputPendingMt,
                              ]}
                            >
                              {chartTradePrice > 0 ? formatBackendPrice(chartTradePrice) : '--'}
                            </Text>

                            {/* Up/down button that opens the price stepper. */}
                            <Pressable
                              style={[
                                styles.chartTradeStepperLaunchButton,
                                useMtPendingTradeSheetLayout && styles.chartTradeStepperLaunchButtonPending,
                              ]}
                              onPress={(event) => {
                                event.stopPropagation?.();
                                runImmediateAction('chart.tradeSheet.stepper.price', () => setChartStepperEditor({ kind: 'price' }));
                              }}
                              hitSlop={8}
                              unstable_pressDelay={0}
                            >
                              <View style={styles.chartTradeStepperLaunchIconStack}>
                                <Ionicons name="chevron-up" size={12} color={TEXT_MUTED} />
                                <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} />
                              </View>
                            </Pressable>
                          </PriceDragControl>
                        </Pressable>
                      )}

                      {/* Stop-limit orders only: a second price card for the limit price used
                            after the stop price is reached. */}
                      {isStopLimitChartOrder && (
                        <Pressable
                          style={[
                            styles.chartTradePriceCard,
                            styles.chartTradePriceCardPending,
                            useMtPendingTradeSheetLayout && styles.chartTradePriceCardPendingMt,
                          ]}
                          onPress={() =>
                            runImmediateAction('chart.tradeSheet.stepper.stopLimitPrice', () =>
                              setChartStepperEditor({ kind: 'stopLimitPrice' }))
                          }
                          unstable_pressDelay={0}
                        >
                          {/* "Stop Limit Price" label, then the draggable limit price (dashes
                                when not set). */}
                          <Text style={[styles.chartTradeCardLabel, useMtPendingTradeSheetLayout && styles.chartTradeCardLabelPending]}>
                            {t('Stop Limit Price')}
                          </Text>
                          <PriceDragControl style={styles.chartTradeVolumeValueGroup} label={t('Stop Limit Price')}
                            value={chartTradeStopLimitPrice} step={chartProtectionTickSize ?? chartPointSize * 10} decimals={displayDecimals} enabled={!chartPendingOrderSubmitting}
                            onChange={(price) => { if (!chartPendingSubmitLockRef.current) applyChartTradePreviewDragPrice('stopLimit', price); }}>
                            <Text
                              style={[
                                styles.chartTradePriceInput,
                                styles.chartTradePriceInputPending,
                                useMtPendingTradeSheetLayout && styles.chartTradePriceInputPendingMt,
                              ]}
                            >
                              {chartTradeStopLimitPrice > 0 ? formatBackendPrice(chartTradeStopLimitPrice) : '--'}
                            </Text>

                            {/* Up/down button that opens the stop-limit price stepper. */}
                            <Pressable
                              style={[
                                styles.chartTradeStepperLaunchButton,
                                useMtPendingTradeSheetLayout && styles.chartTradeStepperLaunchButtonPending,
                              ]}
                              onPress={(event) => {
                                event.stopPropagation?.();
                                runImmediateAction('chart.tradeSheet.stepper.stopLimitPrice', () =>
                                  setChartStepperEditor({ kind: 'stopLimitPrice' }));
                              }}
                              hitSlop={8}
                              unstable_pressDelay={0}
                            >
                              <View style={styles.chartTradeStepperLaunchIconStack}>
                                <Ionicons name="chevron-up" size={12} color={TEXT_MUTED} />
                                <Ionicons name="chevron-down" size={12} color={TEXT_MUTED} />
                              </View>
                            </Pressable>
                          </PriceDragControl>
                        </Pressable>
                      )}

                      {/* "Add / Edit Stop Levels" button: turns on SL/TP for this order. */}
                      <Pressable
                        style={[styles.chartTradeStopButton, useMtPendingTradeSheetLayout && styles.chartTradeStopButtonPending]}
                        onPress={handleEnableChartTradeStops}
                        unstable_pressDelay={0}
                        accessibilityRole="button"
                        accessibilityLabel={chartTradeSlEnabled || chartTradeTpEnabled ? t('Edit Stop Levels') : t('Add Stop Levels')}
                      >
                        <View style={styles.chartTradeStopButtonContent}>
                          <View style={styles.chartTradeStopButtonIcon}>
                            <Ionicons name="shield-checkmark-outline" size={17} color={BLUE} />
                          </View>
                          <Text style={[styles.chartTradeStopButtonText, useMtPendingTradeSheetLayout && styles.chartTradeStopButtonTextPending]}>
                            {chartTradeSlEnabled || chartTradeTpEnabled ? t('Edit Stop Levels') : t('Add Stop Levels')}
                          </Text>
                          <Ionicons name="chevron-forward" size={16} color={BLUE} />
                        </View>
                      </Pressable>

                      {/* SL/TP block, shown when at least one of them is on. */}
                      {(chartTradeSlEnabled || chartTradeTpEnabled) && (
                        <View style={styles.chartTradeStopsBlock}>
                          {/* Unit tabs for the SL/TP values (price, pips, money). */}
                          <View style={styles.chartTradeStopUnitRow}>
                            {chartTradeStopUnitOptions.map((unit) => {
                              const active = chartTradeStopUnit === unit.key;

                              return (
                                // One unit tab; tapping it switches the unit.
                                <Pressable
                                  key={unit.key}
                                  style={[styles.chartTradeStopUnitTab, active && styles.chartTradeStopUnitTabActive]}
                                  onPress={() => runImmediateAction(`chart.tradeSheet.stopUnit.${unit.key}`, () => setChartTradeStopUnit(unit.key))}
                                  unstable_pressDelay={0}
                                >
                                  <Text style={[styles.chartTradeStopUnitTabText, active && styles.chartTradeStopUnitTabTextActive]}>{t(unit.label)}</Text>
                                </Pressable>
                              );
                            })}
                          </View>

                          {/* Two cards side by side: Stop Loss and Take Profit. Tap a card to
                                open its stepper. */}
                          <View style={styles.chartTradeStopPairRow}>
                            {/* Stop Loss card: red down icon, label and price (dashes when off). */}
                            <Pressable
                              style={[
                                styles.chartTradeStopPairCard,
                                styles.chartTradeStopPairCardSl,
                                !chartTradeSlEnabled && styles.chartTradeStopPairCardInactive,
                              ]}
                              onPress={handleOpenChartTradeSlStepper}
                              unstable_pressDelay={0}
                              accessibilityRole="button"
                              accessibilityLabel={t('Stop Loss')}
                            >
                              <View style={styles.chartTradeStopPairHeader}>
                                <View style={[styles.chartTradeStopPairBadge, styles.chartTradeStopPairBadgeSl]}>
                                  <Ionicons name="trending-down-outline" size={16} color="#EF4444" />
                                </View>

                                {/* In pips mode a lock button for the SL value is shown (blue
                                      closed lock when locked). */}
                                {chartTradeStopUnit === 'Pips' && (
                                  <Pressable
                                    hitSlop={8}
                                    onPress={(e) => {
                                      e.stopPropagation?.();
                                      runImmediateAction('chart.tradeSheet.sl.lockToggle', () => setChartTradeSlLocked((v) => !v));
                                    }}
                                    style={[styles.chartTradeStopPairLock, chartTradeSlLocked && styles.chartTradeStopPairLockActive]}
                                    accessibilityRole="button"
                                    accessibilityLabel={t('Stop Loss')}
                                  >
                                    <Ionicons
                                      name={chartTradeSlLocked ? 'lock-closed' : 'lock-open-outline'}
                                      size={15}
                                      color={chartTradeSlLocked ? BLUE : TEXT_MUTED}
                                    />
                                  </Pressable>
                                )}
                              </View>

                              {/* "Stop Loss" label and its price (greyed dashes when SL is off). */}
                              <Text style={styles.chartTradeStopPairLabel} numberOfLines={1}>{t('Stop Loss')}</Text>
                              <Text
                                style={[
                                  styles.chartTradeStopPairValue,
                                  !chartTradeSlEnabled && styles.chartTradeStopPairValueMuted,
                                ]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                              >
                                {chartTradeSlEnabled ? formatBackendPrice(chartTradeSlPrice) : '--'}
                              </Text>
                            </Pressable>

                            {/* Take Profit card: green up icon, label and price. */}
                            <Pressable
                              style={[
                                styles.chartTradeStopPairCard,
                                styles.chartTradeStopPairCardTp,
                                !chartTradeTpEnabled && styles.chartTradeStopPairCardInactive,
                              ]}
                              onPress={handleOpenChartTradeTpStepper}
                              unstable_pressDelay={0}
                              accessibilityRole="button"
                              accessibilityLabel={t('Take Profit')}
                            >
                              <View style={styles.chartTradeStopPairHeader}>
                                <View style={[styles.chartTradeStopPairBadge, styles.chartTradeStopPairBadgeTp]}>
                                  <Ionicons name="trending-up-outline" size={16} color={T.trading.profit} />
                                </View>

                                {/* Lock button for the TP value (pips mode only). */}
                                {chartTradeStopUnit === 'Pips' && (
                                  <Pressable
                                    hitSlop={8}
                                    onPress={(e) => {
                                      e.stopPropagation?.();
                                      runImmediateAction('chart.tradeSheet.tp.lockToggle', () => setChartTradeTpLocked((v) => !v));
                                    }}
                                    style={[styles.chartTradeStopPairLock, chartTradeTpLocked && styles.chartTradeStopPairLockActive]}
                                    accessibilityRole="button"
                                    accessibilityLabel={t('Take Profit')}
                                  >
                                    <Ionicons
                                      name={chartTradeTpLocked ? 'lock-closed' : 'lock-open-outline'}
                                      size={15}
                                      color={chartTradeTpLocked ? BLUE : TEXT_MUTED}
                                    />
                                  </Pressable>
                                )}
                              </View>

                              {/* "Take Profit" label and its price (greyed dashes when TP is
                                    off). */}
                              <Text style={styles.chartTradeStopPairLabel} numberOfLines={1}>{t('Take Profit')}</Text>
                              <Text
                                style={[
                                  styles.chartTradeStopPairValue,
                                  !chartTradeTpEnabled && styles.chartTradeStopPairValueMuted,
                                ]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                              >
                                {chartTradeTpEnabled ? formatBackendPrice(chartTradeTpPrice) : '--'}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      )}

                      {/* Expiry: a full picker for pending orders, otherwise a row that opens the
                            expiration menu. */}
                      {showChartTradeExpiration && isPendingChartOrder ? (
                        <PendingExpirationPicker value={chartPendingTimeInForce} expiry={chartPendingExpiry}
                          onChange={(mode, expiry) => { setChartPendingTimeInForce(mode); setChartPendingExpiry(expiry); }} />
                      ) : showChartTradeExpiration ? (
                        <Pressable
                          style={[styles.chartTradeInfoRow, useMtPendingTradeSheetLayout && styles.chartTradeInfoRowPending]}
                          onPress={handleOpenChartExpirationMenu}
                          activateOnPressIn
                          unstable_pressDelay={0}
                        >
                          <Text style={[styles.chartTradeInfoLabel, useMtPendingTradeSheetLayout && styles.chartTradeInfoLabelPending]}>{t('Expiration')}:</Text>
                          <Text style={[styles.chartTradeInfoValue, useMtPendingTradeSheetLayout && styles.chartTradeInfoValuePending]}>{t(chartTradeExpiration)}</Text>
                          <Ionicons name="swap-vertical" size={12} color={BLUE} />
                        </Pressable>
                      ) : null}

                      {/* Order comment: while typing, an inline text field with a check button;
                            otherwise a row that shows the comment (or "Add comment") and starts
                            editing on tap. */}
                      {showChartTradeComment ? (
                        <View style={[styles.chartTradeCommentBlock, useMtPendingTradeSheetLayout && styles.chartTradeCommentBlockPending]}>
                          {chartTradeCommentFocused && !showFloatingChartTradeCommentEditor ? (
                            <View style={styles.chartTradeCommentEditorInlineRow}>
                              <View style={styles.chartTradeCommentEditorInlineInputWrap}>
                                {/* Comment field: opens the keyboard at once; the comment is cut
                                      to the allowed length. */}
                                <TextInput
                                  ref={chartTradeCommentInputRef}
                                  autoFocus
                                  showSoftInputOnFocus
                                  style={styles.chartTradeCommentEditorInlineInput}
                                  value={chartTradeComment}
                                  onChangeText={(text) => setChartTradeComment(text.slice(0, 50))}
                                  onBlur={handleBlurChartTradeComment}
                                  placeholder={t('Comment')}
                                  placeholderTextColor='#94A3B8'
                                  maxLength={31}
                                  multiline={false}
                                  returnKeyType='done'
                                  underlineColorAndroid='transparent'
                                  onSubmitEditing={handleSubmitChartTradeComment}
                                />
                              </View>

                              {/* Check button: saves the comment; disabled while the comment is
                                    empty. */}
                              <Pressable

                                // Note the submit intent as soon as the finger touches the check
                                // button. The text field then loses focus, and the blur handler
                                // sees this note and does not close the editor before the press
                                // is handled.
                                onPressIn={() => {
                                  chartTradeCommentSubmitIntentRef.current = true;
                                }}
                                style={[
                                  styles.chartTradeCommentEditorInlineSubmit,
                                  !chartTradeComment.trim() && styles.chartTradeCommentEditorInlineSubmitDisabled,
                                ]}
                                hitSlop={10}
                                unstable_pressDelay={0}
                                accessibilityRole='button'
                                accessibilityLabel={t('Apply comment')}
                                onPress={handleSubmitChartTradeComment}
                              >
                                <Ionicons
                                  name='checkmark'
                                  size={16}
                                  color={chartTradeComment.trim() ? BLUE : '#94A3B8'}
                                />
                              </Pressable>
                            </View>

                            // Not editing: a row with the "Comment:" label and the comment (or a
                            // grey "Add comment"). Tap to edit.
                          ) : (
                            <Pressable
                              style={[
                                styles.chartTradeInfoRow,
                                useMtPendingTradeSheetLayout && styles.chartTradeInfoRowPending,
                                chartTradeCommentFocused && styles.chartTradeCommentInfoRowActive,
                              ]}
                              onPress={handleFocusChartTradeComment}
                            >
                              <Text
                                style={[
                                  styles.chartTradeInfoLabel,
                                  useMtPendingTradeSheetLayout && styles.chartTradeInfoLabelPending,
                                  styles.chartTradeCommentInlineLabel,
                                ]}
                              >
                                {t('Comment')}:
                              </Text>
                              <Text
                                style={[
                                  styles.chartTradeCommentInlineValue,
                                  !chartTradeComment.trim() && styles.chartTradeCommentInlinePlaceholder,
                                  useMtPendingTradeSheetLayout && styles.chartTradeInfoValuePending,
                                  chartTradeCommentFocused && styles.chartTradeCommentInlineValueActive,
                                ]}
                                numberOfLines={1}
                              >
                                {chartTradeComment.trim() || t('Add comment')}
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      ) : null}

                      {/* Market order: live Sell and Buy buttons. SL/TP are sent only for a new
                            order (not when they target an existing position) and only when allowed. */}
                      {chartTradeOrderType === 'Market Execution' ? (
                        <ChartTradeButtons
                          symbol={chartSymbol}
                          chartWindowPaneId={chartWindows.activePane.id}
                          displayDecimals={displayDecimals}
                          lotSize={tradeVolume}
                          volumeBounds={tradeVolumeBounds}
                          comment={chartTradeComment}

                          // SL and TP are sent only for a new order: not when the SL/TP target
                          // an existing position, and not when the server blocks them.
                          stopLossPrice={
                            !chartStopsTargetExistingPosition &&
                              !newMarketOrderProtectionBackendLocked &&
                              chartTradeSlEnabled
                              ? chartTradeSlPrice
                              : undefined
                          }
                          takeProfitPrice={
                            !chartStopsTargetExistingPosition &&
                              !newMarketOrderProtectionBackendLocked &&
                              chartTradeTpEnabled
                              ? chartTradeTpPrice
                              : undefined
                          }
                          protectionDraftId={directMarketProtectionDraftId}
                          pointSize={chartProtectionTickSize ?? 0}

                          // Button look like the MT5 market order screen; live prices only while
                          // the chart is in use.
                          variant='mt5-market'
                          active={chartRuntimeActive}
                          fallbackBid={chartTradeFooterFallbackBid}
                          fallbackAsk={chartTradeFooterFallbackAsk}
                          onTradeResult={handleChartTradeExecutionResult}
                          onTradeQueueEvent={handleChartTradeQueueEvent}
                          isDark={isDark}
                          buyColor={BLUE}
                          sellColor={T.trading.sell.primary}
                        />

                        // Pending order: a note when placing pending orders is not available, and
                        // the "Place ..." button.
                      ) : (
                        <>
                          {/* Note shown when the server does not allow placing this pending order
                                type yet. */}
                          {isPendingOrderPlacementBackendLocked(chartTradeOrderType) ? (
                            <Text style={styles.chartTradeMetaText}>
                              {t(PENDING_ORDER_PREVIEW_MESSAGE)}
                            </Text>
                          ) : null}

                          {/* Place button: in the order color, grey and disabled when the order
                                cannot be placed. */}
                          <Pressable
                            style={[
                              styles.chartTradePlaceButton,
                              disablePendingTradePlaceButton
                                ? styles.chartTradePlaceButtonDisabled
                                : { backgroundColor: chartTradeCtaColor },
                            ]}
                            onPress={disablePendingTradePlaceButton ? undefined : handleSubmitPendingTradeFromSheet}
                            latencyLabel="chart.tradeSheet.pending.place"
                            unstable_pressDelay={0}
                            disabled={disablePendingTradePlaceButton}
                            accessibilityRole="button"
                            accessibilityState={{ disabled: disablePendingTradePlaceButton }}
                          >
                            {/* Button text, for example "Place Buy Limit". */}
                            <Text
                              style={[
                                styles.chartTradePlaceButtonText,
                                disablePendingTradePlaceButton && styles.chartTradePlaceButtonTextDisabled,
                              ]}
                              numberOfLines={1}
                            >
                              {`${t('Place')} ${t(chartTradeOrderType)}`}
                            </Text>
                          </Pressable>
                        </>
                      )}
                    </View>
                  </ScrollView>
                </View>
              </Animated.View>
            </View>
          )}

          {/* Sell / lot / Buy row BELOW the chart. Used with split windows, or when the user
                moved the one-click panel to the bottom. Not in full screen or during Bar Replay. */}
          {!replayBridge.isReplayActive && !isChartExpanded && showChartMarketExecutionFooter && (chartWindows.isSplit || chartOneClickPanelAtBottom) && (
            <ChartTradeInlineFooter
              LiveTradeButtons={ChartTradeButtons}
              executionDisabled={chartPendingPreviewActive}
              styles={styles}

              // With split windows there is no floating copy above the keyboard, so these
              // keyboard helpers are switched off.
              animatedStyle={chartWindows.isSplit ? undefined : bottomFooterTradeAnimatedStyle}
              containerRef={footerTradeRowAnchorRef}
              isDark={isDark}
              buyColor={BLUE}
              sellColor={T.trading.sell.primary}

              // On Android/iOS GPU-translate mode, keep the inline row persistently mounted so
              // there is never a floating-dock unmount/remount or synthetic blur bounce.
              hideInlineTradeRow={!chartWindows.isSplit && Platform.OS === 'android' && effectiveFloatingFooterTradeRowVisible}
              showFloatingFooterTradeRow={!chartWindows.isSplit && effectiveMountFloatingFooterTradeRow}
              chartSymbol={chartSymbol}
              chartWindowPaneId={chartWindows.activePane.id}
              displayDecimals={displayDecimals}
              tradeVolume={tradeVolume}
              tradeVolumeBounds={tradeVolumeBounds}
              comment={chartTradeComment}

              // SL/TP from the SL/TP panel, sent with a market order while that panel is open.
              stopLossPrice={directMarketStopLossPrice}
              takeProfitPrice={directMarketTakeProfitPrice}
              protectionDraftId={directMarketProtectionDraftId}
              pointSize={chartProtectionTickSize ?? 0}
              onTradeResult={handleChartTradeExecutionResult}
              onTradeQueueEvent={handleChartTradeQueueEvent}

              // Lot editor handlers, the same as for the row above the chart.
              onEditLot={handleFocusFooterLotEditor}
              onOpenLotEditor={handleOpenFooterLotPicker}
              isLotEditing={footerLotEditorFocused}
              lotDraft={lotInput}
              lotInputRef={footerLotEditorInputRef}
              onLotDraftChange={handleFooterLotDraftChange}
              onLotDraftBlur={handleBlurFooterLotEditor}
              onLotDraftEndEditing={handleEndFooterLotEditor}
              onLotDraftSubmit={handleSubmitFooterLotEditor}
              onDecreaseLot={handleDecreaseFooterLot}
              onIncreaseLot={handleIncreaseFooterLot}

              // Invalid lot display, live price listening and fallback prices.
              lotInvalid={footerLotInvalid}
              invalidLotDisplay={footerLotInvalidDisplay}
              active={chartRuntimeActive}
              fallbackBid={chartTradeFooterFallbackBid}
              fallbackAsk={chartTradeFooterFallbackAsk}

              // Smaller row for short, stacked windows.
              compactPane={chartWindows.isSplit && chartWindows.state.layout === 'vertical'}

              // Measure the row height and its place on screen.
              onLayout={(event) => {
                const nextHeight = Math.max(0, Math.round(event.nativeEvent.layout.height));
                if (nextHeight > 0) {
                  setChartTradeInlineFooterHeight((current) => (current === nextHeight ? current : nextHeight));
                }

                measureFooterTradeRowAnchorFrame();
              }}
            />
          )}

          {/* Bottom Sell / lot / Buy row kept visible while the trade sheet is open (panel at the
                bottom, quick trading on, and this layout asks for it). Guarded against duplicating
                the primary bottom/split footer above. */}
          {!replayBridge.isReplayActive && !isChartExpanded && chartDisplay.showQuickTradingButtons && chartOneClickPanelAtBottom && showChartTradeSheet && showInlineFooterWhileChartTradeSheetOpen && !(showChartMarketExecutionFooter && (chartWindows.isSplit || chartOneClickPanelAtBottom)) ? (
            <ChartTradeInlineFooter
              LiveTradeButtons={ChartTradeButtons}
              executionDisabled={chartPendingPreviewActive}
              styles={styles}
              animatedStyle={undefined}
              containerRef={footerTradeRowAnchorRef}
              isDark={isDark}
              buyColor={BLUE}
              sellColor={T.trading.sell.primary}

              // This copy never has a floating keyboard copy.
              showFloatingFooterTradeRow={false}
              chartSymbol={chartSymbol}
              chartWindowPaneId={chartWindows.activePane.id}
              displayDecimals={displayDecimals}
              tradeVolume={tradeVolume}
              tradeVolumeBounds={tradeVolumeBounds}
              comment={chartTradeComment}

              // SL/TP from the SL/TP panel, as in the rows above.
              stopLossPrice={directMarketStopLossPrice}
              takeProfitPrice={directMarketTakeProfitPrice}
              protectionDraftId={directMarketProtectionDraftId}
              pointSize={chartProtectionTickSize ?? 0}
              onTradeResult={handleChartTradeExecutionResult}
              onTradeQueueEvent={handleChartTradeQueueEvent}

              // Lot editor handlers, the same as above.
              onEditLot={handleFocusFooterLotEditor}
              onOpenLotEditor={handleOpenFooterLotPicker}
              isLotEditing={footerLotEditorFocused}
              lotDraft={lotInput}
              lotInputRef={footerLotEditorInputRef}
              onLotDraftChange={handleFooterLotDraftChange}
              onLotDraftBlur={handleBlurFooterLotEditor}
              onLotDraftEndEditing={handleEndFooterLotEditor}
              onLotDraftSubmit={handleSubmitFooterLotEditor}
              onDecreaseLot={handleDecreaseFooterLot}
              onIncreaseLot={handleIncreaseFooterLot}
              lotInvalid={footerLotInvalid}
              invalidLotDisplay={footerLotInvalidDisplay}

              // Live prices only while the chart is in use.
              active={chartRuntimeActive}
              fallbackBid={chartTradeFooterFallbackBid}
              fallbackAsk={chartTradeFooterFallbackAsk}
              onLayout={(event) => {
                const nextHeight = Math.max(0, Math.round(event.nativeEvent.layout.height));
                if (nextHeight > 0) {
                  setChartTradeInlineFooterHeight((current) => (current === nextHeight ? current : nextHeight));
                }

                measureFooterTradeRowAnchorFrame();
              }}
            />
          ) : null}
        </ChartWindowsLayout>

        {/* Reserve the exact solid Bar Replay dock footprint directly above the bottom Buy/Sell bar
            (and bottom safe-area cap while the menubar is hidden during Replay) so the chart's
            x-axis timestamps stay visible right above the docked Replay toolbar. */}
        {isBarReplayAllowed ? (
          <ReplayDockLayoutSpacer
            panelId={chartWindows.activePane.id}
            bottomInsetOffset={0}
          />
        ) : null}

        {/* Bottom Sell / lot / Buy row during Bar Replay: stays pinned directly above the bottom
            safe-area cap while the menubar is auto-hidden, with Replay Toolbar + Paper Trading sheet
            stacked flush above it. */}
        {isBarReplayAllowed && replayBridge.isReplayActive && isReplayTradingEnabled() && !isChartExpanded && showChartMarketExecutionFooter && (chartWindows.isSplit || chartOneClickPanelAtBottom) ? (
          <ReplayQuickTradeOverlay
            panelId={chartWindows.activePane.id}
            placement="bottom"
            displayDecimals={displayDecimals}
            fallbackBid={chartTradeFooterFallbackBid}
            fallbackAsk={chartTradeFooterFallbackAsk}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}
          />
        ) : null}

        {/* Opaque bottom safe-area cap keeping Replay controls and Buy/Sell clear of the iOS Home
            Indicator / Android system navigation bar while the bottom menubar is hidden during Replay. */}
        {isBarReplayAllowed && replayBridge.isReplayActive && resolveReplayBottomInsetOffset({
          isChartExpanded,
          isMenubarHidden: replayBridge.isReplayActive,
          safeAreaBottom: safeInsets.bottom,
          platform: Platform.OS,
        }) > 0 ? (
          <View
            pointerEvents="none"
            testID="replay-bottom-safe-area-cap"
            style={{
              height: resolveReplayBottomInsetOffset({
                isChartExpanded,
                isMenubarHidden: replayBridge.isReplayActive,
                safeAreaBottom: safeInsets.bottom,
                platform: Platform.OS,
              }),
              backgroundColor: getReplayPalette(isDark).dockBg,
            }}
          />
        ) : null}
      </ScrollView>

      {/* Small stacked cards over the main chart, one per recent trade (a spinner while the order
            is still being sent). Shown when no trade sheet is open. */}
      {!showChartTradeSheet && chartTradeReceiptViewportStyle ? (
        <View
          pointerEvents="box-none"
          style={[styles.chartTradeReceiptViewportOverlay, chartTradeReceiptViewportStyle]}
        >
          <ChartTradeReceiptStack
            controller={chartTradeReceiptStackController}
            chartWindowPaneId={chartWindows.activePane.id}
            paneWidth={chartTapMenuViewport.width}
            isDark={isDark}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}
            pendingLabel="sent"
          />
        </View>
      ) : null}

      {/* The same cards over the other pane when the trade came from that pane in split view. */}
      {!showChartTradeSheet
        && auxiliaryTradeReceiptViewportStyle
        && auxiliaryChartPaneViewport ? (
        <View
          pointerEvents="box-none"
          testID={`chart-trade-receipt-overlay-${auxiliaryChartPaneViewport.paneId}`}
          style={[
            styles.chartTradeReceiptViewportOverlay,
            auxiliaryTradeReceiptViewportStyle,
          ]}
        >
          <ChartTradeReceiptStack
            controller={chartTradeReceiptStackController}
            chartWindowPaneId={auxiliaryChartPaneViewport.paneId}
            paneWidth={auxiliaryChartPaneViewport.width}
            isDark={isDark}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}
            pendingLabel="sent"
          />
        </View>
      ) : null}

      {/* Floating in-chart properties & levels bar shown whenever a drawing object is selected
            on Android or iOS (hidden while the trade sheet or radial tap menu is open). */}
      {!showChartTradeSheet && chartTapMenuAnchor === null && selectedDrawingRecord !== null ? (
        <ChartDrawingSelectionBar
          drawing={selectedDrawingRecord}
          isDark={isDark}
          accentColor={BLUE}
          buyColor={T.trading.buy.primary}
          sellColor={T.trading.sell.primary}
          displayDecimals={displayDecimals}
          tickSize={chartProtectionTickSize ?? chartPointSize}
          bottomOffset={
            (isChartExpanded ? Math.max(12, safeInsets.bottom + 8) : 12)
            + (
              !isChartExpanded
              && showChartMarketExecutionFooter
              && (chartWindows.isSplit || chartOneClickPanelAtBottom)
                ? (chartTradeInlineFooterHeight > 0 ? chartTradeInlineFooterHeight : 56) + 8
                : 0
            )
          }
          horizontalInset={Math.max(10, safeInsets.left + 8, safeInsets.right + 8)}
          requestedPanel={drawingSelectionPanelRequest.panel}
          requestedPanelVersion={drawingSelectionPanelRequest.version}
          onUpdateDrawing={handleUpdateSelectedDrawing}
          onEditText={handleEditSelectedDrawingText}
          onDuplicate={handleDuplicateSelectedDrawing}
          onToggleLock={handleToggleSelectedDrawingLock}
          onHide={handleHideSelectedDrawing}
          onDelete={handleDeleteSelectedDrawing}
          onDeselect={handleDeselectDrawing}
        />
      ) : null}

      {/* The trade layer built above: the trade sheet and the floating trade row. */}
      {chartTradeOverlayLayer}
    </View>





    {/* Number stepper pop-up for price, stop-limit price, take profit, stop loss or volume. The
          title, start value, step, decimals and limits depend on which value is edited. */}
    <ChartStepperModal
      visible={chartStepperEditor !== null}

      // Title: the name of the value being edited.
      title={
        chartStepperEditor?.kind === 'price'
          ? t('Price')
          : chartStepperEditor?.kind === 'stopLimitPrice'
            ? t('Stop Limit Price')
            : chartStepperEditor?.kind === 'tp'
              ? t('Take Profit')
              : chartStepperEditor?.kind === 'sl'
                ? t('Stop Loss')
                : chartStepperEditor?.kind === 'volume'
                  ? t('Volume')
                  : ''
      }

      // Start value: the current value (for the price, the live Bid when no price is set yet).
      initial={
        chartStepperEditor?.kind === 'price'
          ? chartTradePrice || chartPendingLiveBid
          : chartStepperEditor?.kind === 'stopLimitPrice'
            ? chartTradeStopLimitPrice
            : chartStepperEditor?.kind === 'tp'
              ? chartTradeTpPrice
              : chartStepperEditor?.kind === 'sl'
                ? chartTradeSlPrice
                : chartStepperEditor?.kind === 'volume'
                  ? tradeVolume
                  : 0
      }

      // Step: the broker's volume step for volume, the price step (tick size) for prices.
      step={
        chartStepperEditor?.kind === 'volume'
          ? (resolveTradeVolumeBounds(tradeVolumeBounds).stepVolume ?? 0.01)
          : (chartProtectionTickSize ?? chartPointSize * 10)
      }

      // Decimals: the volume's decimals for volume, the symbol's price decimals for prices.
      decimals={
        chartStepperEditor?.kind === 'volume'
          ? resolveTradeVolumeBounds(tradeVolumeBounds).decimals
          : Math.max(displayDecimals, 0)
      }

      // Minimum and maximum apply only to the volume.
      min={
        chartStepperEditor?.kind === 'volume'
          ? resolveTradeVolumeBounds(tradeVolumeBounds).minVolume
          : undefined
      }
      max={
        chartStepperEditor?.kind === 'volume'
          ? resolveTradeVolumeBounds(tradeVolumeBounds).maxVolume
          : undefined
      }

      // Volume and order prices can also be typed; SL/TP only with the arrows. Prices show a
      // price readout.
      editable={chartStepperEditor?.kind === 'volume' || chartStepperEditor?.kind === 'price' || chartStepperEditor?.kind === 'stopLimitPrice'}
      priceReadout={chartStepperEditor?.kind !== 'volume'}
      styles={styles}

      // Close without saving, or save the chosen value.
      onClose={() => setChartStepperEditor(null)}
      onCommit={handleCommitChartStepperValue}
    />









    {/* Calendar pop-up to choose a custom start date for the chart's time range. Tapping outside
          closes it. */}
    {showDatePicker && (
      <Pressable
        style={[
          styles.calendarOverlay,
          {
            paddingTop: safeInsets.top + 12,
            paddingBottom: safeInsets.bottom + 12,
            paddingLeft: safeInsets.left + 12,
            paddingRight: safeInsets.right + 12,
          },
        ]}
        onPress={() => setShowDatePicker(false)}
      >
        <View style={styles.calendarContainer}>
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
          >
            {/* Picking a day sets the custom range; future days cannot be picked. Colors follow the
                  app theme. */}
            <Calendar
              onDayPress={(day: any) => {
                handleCustomDateRange(new Date(day.timestamp));
              }}
              maxDate={new Date().toISOString().split('T')[0]}
              theme={{
                backgroundColor: isDark ? T.glass2 : T.glass2,
                calendarBackground: isDark ? T.glass2 : T.glass2,
                textSectionTitleColor: T.textSub,
                selectedDayBackgroundColor: BLUE,
                selectedDayTextColor: '#ffffff',
                todayTextColor: BLUE,
                dayTextColor: T.text,
                textDisabledColor: T.textMuted,
                monthTextColor: T.text,
                arrowColor: BLUE,
              }}
            />
          </ScrollView>
        </View>
      </Pressable>
    )}

    {/* Timeframe picker mounted at root Screen level so landscape iPhones and split-chart panes never clip it. */}
    <ChartTimeframePickerOverlay
      activeTimeframe={chartTimeframe}
      supportedTimeframes={timeframes}
      accentColor={BLUE}
      isDark={isDark}
      textColor={T.text}
      mutedColor={TEXT_MUTED}
      onSelect={handleTimeframeSelect}
    />

    {/* Pop-up to edit the text of a drawing (opened by the chart page's text edit request). */}
    <TextLevelEditOverlay
      accentColor={BLUE}
      isDark={isDark}
      request={textLevelEditRequest}
      onCancel={handleCancelTextLevelEdit}
      onCommit={handleCommitTextLevelEdit}
    />

    {/* Chart windows manager: open a new window, choose windows to remove, switch between
          side-by-side and stacked layout, and reorder windows. */}
    <ChartWindowManagerOverlay
      visible={chartWindows.managerVisible}
      panes={chartWindows.state.panes}
      selectedRemovalIds={chartWindows.selectedRemovalIds}
      canOpen={chartWindows.canOpenNewWindow}
      maxReached={!chartWindows.canOpenNewWindow}
      onClose={chartWindows.closeManager}
      onNewWindow={chartWindows.openNewWindow}
      onToggleRemoval={chartWindows.toggleRemoval}
      onRemove={chartWindows.removePanes}
      onSetHorizontal={handleSetChartWindowsHorizontal}
      onSetVertical={handleSetChartWindowsVertical}
      onMovePane={chartWindows.movePane}
    />

    {/* Risk warning shown the first time the user turns on One-Click trading (trades open with a
          single tap, without a confirmation). */}
    <OneClickRiskDisclaimerOverlay
      visible={showOneClickDisclaimer}
      isDark={isDark}

      // Reject: dismiss the pending one-click action and turn One-Click off.
      onCancel={() => {
        dismissOneClickRiskDisclaimer();
        setOneClickDisclaimerAccepted(false);
        setShowOneClickDisclaimer(false);
        setOneClickAccepted(false);
      }}

      // Accept: the warning counts as seen, One-Click is turned on, and any pending trade runs.
      onAccept={() => {
        const pendingConfirm = consumeOneClickRiskDisclaimerConfirm();
        setOneClickDisclaimerAccepted(true);
        setOneClickAccepted(true);
        void flushUserPreferencesPersistence();
        setShowOneClickDisclaimer(false);
        pendingConfirm?.();
      }}
    />

    {/* Trade feedback: the receipt cards, the receipt bar and the result dialog. */}
    {/* While the SL/TP trade sheet is open (it portals over this screen),
          route the result dialog and the compact receipt through the elevated
          feedback portal so they appear ON the sheet where Buy/Sell was
          pressed. With the sheet closed they render inline exactly as before. */}
    <ChartTradeFeedbackPortal enabled={showChartTradeSheet}>
      <>
        {/* Receipt cards shown on top of the open sheet, kept away from its top and bottom edges
              (sheet open only). */}
        {showChartTradeSheet ? (
          <ChartTradeReceiptStack
            controller={chartTradeReceiptStackController}
            chartWindowPaneId={chartWindows.activePane.id}
            paneWidth={chartTapMenuViewport.width}
            isDark={isDark}
            buyColor={BLUE}
            sellColor={T.trading.sell.primary}
            pendingLabel="sent"
            topOffset={Math.max(chartTradeCompactHeaderHeight, safeInsets.top + 64) + 8}
            bottomOffset={Math.max(safeInsets.bottom, 16) + 88}
          />
        ) : null}

        {/* Receipt bar above the open sheet. */}
        {chartTradeReceipt && showChartTradeSheet
          ? renderChartTradeReceiptBar(chartTradeReceipt)
          : null}

        {/* Success/error dialog for a trade. It stays closed while a receipt bar is shown
              instead. */}
        <TradeFeedbackModal
          state={chartTradeReceipt ? TRADE_MODAL_INITIAL : tradeFeedback}
          onClose={handleTradeFeedbackClose}
          isDark={isDark}
        />
      </>
    </ChartTradeFeedbackPortal>

    {/* Bar Replay Host: renders touch-scissors selector, status badge, notices, quick sim trade,
        docked replay toolbar, expandable paper trading sheet, and replay modals above bottom tab bar. */}
    {isBarReplayAllowed ? (
      <ChartBarReplayHost
        panelId={chartWindows.activePane.id}
        chartSymbol={chartSymbol}
        chartTimeframe={normalizeReplayTimeframe(chartTimeframe) ?? 'M1'}
        chartWidth={chartTapMenuBounds.width || screenWidth}
        chartHeight={chartTapMenuBounds.height || 480}
        topInsetOffset={
          (isChartExpanded ? safeInsets.top : Math.max(chartTradeCompactHeaderHeight, safeInsets.top + 52)) +
          (replayBridge.isReplayActive && isReplayTradingEnabled() && !chartWindows.isSplit && !isChartExpanded && showChartMarketExecutionFooter && !chartOneClickPanelAtBottom
            ? resolveReplayInlineTradeRowHeight(Platform.OS)
            : 0)
        }
        bottomInsetOffset={resolveReplayBottomInsetOffset({
          isChartExpanded,
          isMenubarHidden: replayBridge.isReplayActive,
          safeAreaBottom: safeInsets.bottom,
          platform: Platform.OS,
        })}
        bottomQuickTradeHeight={
          replayBridge.isReplayActive && isReplayTradingEnabled() && !isChartExpanded && showChartMarketExecutionFooter && (chartWindows.isSplit || chartOneClickPanelAtBottom)
            ? resolveReplayInlineTradeRowHeight(Platform.OS)
            : 0
        }
        showSyncAllCharts={chartWindows.isSplit}
        isScreenFocused={isScreenFocused}
        onQueryTimeAtX={replayBridge.queryTimeAtX}
        onCommitCutTime={replayBridge.commitCutTime}
      />
    ) : null}
  </Screen>
);
});

// The Chart screen used by the app's navigation (the Chart tab). This thin wrapper works out when
// the chart is "active" and passes that to the big chart component, so the big component only
// redraws when the chart becomes active or inactive, not on every tab switch. Steps inside:
// 1. Is the Chart tab the visible screen?
// 2. Is market data allowed? It is not while a login or authentication screen covers the app.
// 3. Keep an up-to-date "chart in use right now" value in a ref, and a function that reads it.
//    Trade code calls that function to decide whether to show its result pop-up on this screen
//    (after a tab switch it is not shown).
// 4. The same value one frame later (next-frame value): the tab switch is drawn first, and the
//    heavy chart update follows on the next frame.
// 5. Draw the big chart component with the active flag, the trade focus check and the market data
//    permission.
// Thin wrapper: derive the chart-active boolean from the path here so the heavy
// memoized component above does not reconcile on every bottom-tab switch. Only a
// change in isChartRouteActive (entering/leaving the chart) re-renders it.
/**
 * The main entry point and container for the Chart view. Orchestrates the webview-based chart, one-click trading panel, order placement buttons, lot sizing, price scale interactions, and all drawing tools.
 */
export function ChartScreen() {
  const isScreenFocused = useIsFocused();
  const marketDemandAllowed = useAuthMarketDemandAllowed();
  const immediateFocusRef = useRef(isScreenFocused && marketDemandAllowed);
  immediateFocusRef.current = isScreenFocused && marketDemandAllowed;
  const isTradeExecutionFocused = useCallback(
    () => immediateFocusRef.current,
    [],
  );

  const deferredScreenFocused = useNextFrameValue(isScreenFocused && marketDemandAllowed);

  return (
    <LiveCandlesOptionsProvider value={CHART_SCREEN_LIVE_CANDLES_OPTIONS}>
      <ChartScreenInner
        isChartRouteActive={marketDemandAllowed && deferredScreenFocused}
        isTradeExecutionFocused={isTradeExecutionFocused}
        marketDemandAllowed={marketDemandAllowed}
      />
    </LiveCandlesOptionsProvider>
  );
}

