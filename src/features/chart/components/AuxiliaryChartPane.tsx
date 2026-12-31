// =============================================================================
// FILE: AuxiliaryChartPane.tsx
//
// The second chart window ("auxiliary pane") shown when the Chart screen is split into two
// windows. The main window is the full chart. This file draws the other, lighter window: a live
// chart for its own symbol (EURUSD, XAUUSD...) and timeframe, a small header with the symbol name
// and OHLC values, and a trade row under the chart (SELL price, lot size with up/down arrows, BUY
// price). The chart itself is drawn by LiveChartPreview, a WebView (a small built-in browser) that
// runs the Lightweight Charts library. The app sends it candles, prices and lines through a
// message "bridge". Main pieces, in order:
// - Small helpers and the public types (props, trade action context, trade row context).
// - AuxiliaryChartPane: a thin wrapper that resets the pane when the broker account changes.
// - AuxiliaryChartPaneSessionScoped: the real pane (colors, sizes, live quote, lines, header,
//   trade row).
// - The styles.
// It is used by ChartWindowsLayout, which places it next to or under the main chart and usually
// passes its own trade row through the render-trade-row prop. Trading words used here: bid / ask =
// the sell / buy price, lot = trade size, position = an open trade.
// =============================================================================

// Imports: React and React Native building blocks, app stores and queries (preferences, quotes,
// instrument details, market status), and chart helpers shared with the main chart.
import Ionicons from '@expo/vector-icons/Ionicons';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useShallow } from 'zustand/shallow';

import type { PositionItem } from '../../../domain/tradingModels';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { useInstrumentMeta } from '../../../query/instruments';
import { useAppForeground } from '../../../hooks/useAppForeground';
import { useMarketStatus } from '../../../query/marketStatus';
import { useActiveBrokerQuerySession } from '../../../query/authenticatedQueryScope';
import { resolveChartMarketSessionPolicy } from '../../../market/chartMarketSessionPolicy';
import {
  resolveChartColorsForTheme,
  useUserPreferences,
} from '../../../state/userPreferences';
import { useLiveAccountState } from '../../../state/liveAccountState';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { GDark, GLight } from '../../../ui/theme/glass';
import {
  formatTradeVolume,
  resolveTradeVolumeBounds,
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';
import { useExecutableQuote } from '../../quotes/useExecutableQuote';
import { resolveChartDisplayDecimals } from '../chartPricePrecision';
import type { ChartWindowLayout } from '../chartWindowState';
import type { ChartWindowVisualPreferences } from '../chartWindowVisualPreferences';
import type { PersistedChartDrawing } from '../drawingPersistence';
import type { ChartWindowPaneGesture } from '../chartWindowRadialMenu';
import { buildAuxiliaryChartTradeOverlayPriceLines } from '../auxiliaryChartTradeOverlays';
import { chartConfigDestinationController } from '../chartConfigDestinationController';
import { chartSettingsHostController } from '../chartSettingsHostController';
import type { PreviewOverlayPriceLine } from '../preview/LiveChartPreview.native';
import type { PreviewSourceCandle } from '../preview/chartPreviewShared';
import {
  resolveAuxiliaryChartPaneDensity,
  type AuxiliaryChartPaneBounds,
} from './auxiliaryChartPaneLayout';
import { ChartSymbolHeaderOverlay } from './ChartSymbolHeaderOverlay';
import { COMPACT_TRADE_FOOTER_ROW_HEIGHT } from './ChartTradeButtonsFeature/styles';
import {
  CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
  CHART_SYMBOL_HEADER_TAP_EXCLUSION_PADDING,
} from '../ChartScreen.constants';
import { isPointInsideChartSymbolHeaderArea } from '../chartTradeInteractionUtils';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Redraw the auxiliary pane's live quote at most ~6.6Hz so split-screen charts
// stay responsive without thrashing the JS thread on low-end 4GB devices.
const QUOTE_RENDER_INTERVAL_MS = 150;

// Lazily load `LiveChartPreview.native` only when the auxiliary pane actually mounts its
// live preview so single-chart mode never evaluates the secondary preview module upfront.
type LiveChartPreviewNativeModule = typeof import('../preview/LiveChartPreview.native');
type LiveChartPreviewNativeComponent = LiveChartPreviewNativeModule['default'];
let cachedLiveChartPreviewNative: LiveChartPreviewNativeComponent | null = null;
function getLiveChartPreviewNative(): LiveChartPreviewNativeComponent {
  if (!cachedLiveChartPreviewNative) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedLiveChartPreviewNative = (
      require('../preview/LiveChartPreview.native') as LiveChartPreviewNativeModule
    ).default;
  }
  return cachedLiveChartPreviewNative;
}

function LiveChartPreviewNative(props: React.ComponentProps<LiveChartPreviewNativeComponent>) {
  const PreviewComponent = getLiveChartPreviewNative();
  return <PreviewComponent {...props} />;
}

/**
 * Everything a Sell / Buy / lot button press needs to know about this pane:
 * which pane, which symbol and timeframe, the current lot size and the last sell / buy price (null
 * when no price has arrived yet).
 */
export type AuxiliaryChartTradeActionContext = Readonly<{
  paneId?: string;
  symbol: string;
  timeframe: string;
  lotSize: number;
  bid: number | null;
  ask: number | null;
}>;

/**
 * Structural context for a production trade row. Live quote and lot values are
 * intentionally excluded: ChartTradeButtons owns its executable quote stream,
 * while lot state is supplied directly by the layout host. Volume bounds are
 * pane-symbol metadata and must not be inherited from the active chart.
 */
export type AuxiliaryChartTradeRowRenderContext = Readonly<{
  paneId?: string;
  symbol: string;
  timeframe: string;
  displayDecimals: number;
  volumeBounds: TradeVolumeBounds;
  compactPane: boolean;
}>;

/**
 * Position and size of the chart drawing area on the phone screen (in window points). The parent
 * uses it to place menus and overlays over the right spot.
 */
export type AuxiliaryChartSurfaceFrame = Readonly<{
  x: number;
  y: number;
  width: number;
  height: number;
}>;

/**
 * Settings the parent passes to the pane. Main ones: which symbol and timeframe to draw, whether
 * the screen is focused (only then the pane is live), the theme, the size, the lot size, saved
 * drawings, extra price lines, the open trades of the account, and the callbacks for taps and
 * trade buttons.
 */
export type AuxiliaryChartPaneProps = Readonly<{
  paneId?: string;
  symbol: string;
  timeframe: string;

  /** The only runtime gate: both visible panes stay live; hidden routes stop. */
  isScreenFocused: boolean;
  isDark: boolean;

  // How the two windows are placed (side by side or one above the other).
  layout?: ChartWindowLayout;

  // Optional fixed width / height from the parent. When missing, the pane measures itself.
  bounds?: Partial<AuxiliaryChartPaneBounds>;
  lotSize: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  tradeDisabled?: boolean;
  showTradeRow?: boolean;

  // Pane-only chart look (colors, display options). When missing, the global user settings are
  // used.
  visualPreferences?: ChartWindowVisualPreferences;
  drawings?: readonly PersistedChartDrawing[];

  // A one-time command for the chart view, such as "jump to the newest bar". The revision number
  // grows each time so the same command can be sent again.
  viewportCommand?: Readonly<{
    revision: number;
    type: 'scrollToLastBar' | 'resetVerticalScale' | 'resetViewport';
  }>;
  overlayPriceLines?: readonly PreviewOverlayPriceLine[];

  /** Structurally memoized active-account positions supplied by ChartScreen. */
  positions: readonly PositionItem[];

  /** Window-space bounds of the chart surface, excluding the pane trade row. */
  onChartSurfaceFrameChange?: (frame: AuxiliaryChartSurfaceFrame) => void;

  /** Pointer-down ownership for the whole window, including header and trade row. */
  onPaneTouchStart?: () => void;

  /** Immediate plot-tap intent, emitted before single-vs-double confirmation. */
  onTapIntent?: (gesture: ChartWindowPaneGesture) => void;
  onPress?: (gesture: ChartWindowPaneGesture) => void;

  /** Alias for onPress used by chart-surface integrations. */
  onTap?: (gesture: ChartWindowPaneGesture) => void;
  onDoublePress?: (gesture: ChartWindowPaneGesture) => void;

  /** Alias for onDoublePress used by WebView tap messages. */
  onDoubleTap?: (gesture: ChartWindowPaneGesture) => void;

  // Called when the user taps the symbol name in the header (opens the symbol picker).
  onSymbolPress?: () => void;

  // Callbacks for the built-in trade row buttons: Sell, Buy, lot down, lot up.
  onSell?: (context: AuxiliaryChartTradeActionContext) => void;
  onBuy?: (context: AuxiliaryChartTradeActionContext) => void;
  onDecreaseLot?: (context: AuxiliaryChartTradeActionContext) => void;
  onIncreaseLot?: (context: AuxiliaryChartTradeActionContext) => void;

  // When given, the parent draws its own trade row and the built-in one below is not used.
  renderTradeRow?: (context: AuxiliaryChartTradeRowRenderContext) => React.ReactNode;
}>;

// Turns a raw price into a usable number. Missing, zero, negative or broken values become null,
// which the screen shows as "---".
const toPositivePrice = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

// Builds a fixed width / height style from the parent's bounds. Only real positive sizes are used,
// rounded down to whole points.
const resolveBoundStyle = (
  bounds: Partial<AuxiliaryChartPaneBounds> | undefined,
): ViewStyle | null => {
  const width = typeof bounds?.width === 'number' && bounds.width > 0
    ? Math.floor(bounds.width)
    : undefined;

  const height = typeof bounds?.height === 'number' && bounds.height > 0
    ? Math.floor(bounds.height)
    : undefined;

  // No usable size given: return nothing so the pane stretches to fill its space.
  return width || height ? { width, height } : null;
};

// The second chart window, as used by the split chart layout. It is only a wrapper: it reads the
// current broker login session and gives the real pane a "key" made from it. When the user
// switches account the key changes, React throws the old pane away and builds a fresh one, so a
// price from the old account can never show in the new one. memo = skip redrawing when the props
// did not change.
/**
 * A session-keyed wrapper prevents a retained quote from one broker account
 * appearing in the same symbol pane after an account switch.
 */
export const AuxiliaryChartPane = memo(function AuxiliaryChartPane(
  props: AuxiliaryChartPaneProps,
) {
  // The broker account session that is active right now (or nothing when logged out).
  const session = useActiveBrokerQuerySession();

  // Key only by broker-session ownership. Symbol/timeframe changes must flow
  // through the existing preview bridge so the initialized WebView survives.
  const scopeKey = session?.cacheNamespace ?? 'no-session';

  return (
    // Draw the real pane with the same props. The key alone decides when it is rebuilt.
    <AuxiliaryChartPaneSessionScoped
      key={scopeKey}
      {...props}
    />
  );
});

// Stable module-level empty arrays so default props never allocate new identities per render
// and defeat LiveChartPreviewNative's React.memo.
const EMPTY_AUXILIARY_DRAWINGS: readonly PersistedChartDrawing[] = Object.freeze([]);
const EMPTY_AUXILIARY_OVERLAY_PRICE_LINES: readonly PreviewOverlayPriceLine[] = Object.freeze([]);
const EMPTY_CANDLE_PRICES: number[] = [];

// The real chart window for one account session. It reads the user's chart settings, the live
// price, instrument details and market status for its own symbol, and draws the chart, the header
// and the trade row.
const AuxiliaryChartPaneSessionScoped = memo(function AuxiliaryChartPaneSessionScoped({
  paneId,
  symbol,
  timeframe,
  isScreenFocused: isRouteFocused,
  isDark,

  // Default values for props the parent may leave out.
  layout = 'horizontal',
  bounds,
  lotSize,
  style,
  testID = 'auxiliary-chart-pane',
  tradeDisabled,
  showTradeRow = true,
  visualPreferences,
  drawings = EMPTY_AUXILIARY_DRAWINGS,
  viewportCommand,
  overlayPriceLines = EMPTY_AUXILIARY_OVERLAY_PRICE_LINES,
  positions,
  onChartSurfaceFrameChange,
  onPaneTouchStart,
  onTapIntent,
  onPress,
  onTap,
  onDoublePress,
  onDoubleTap,
  onSymbolPress,
  onSell,
  onBuy,
  onDecreaseLot,
  onIncreaseLot,
  renderTradeRow,
}: AuxiliaryChartPaneProps) {
  // Pause split-pane quote/status subscriptions and countdowns while backgrounded or covered by
  // Chart Preferences / Schema & Colors overlays. On iOS this pane's secondary WebView also
  // unmounts while the Schema & Colors preview WebView is open so the app never holds 3 live
  // WebViews in RAM at once; on Android the preview stays mounted and paused instead (see the
  // mount gate below).
  const appForeground = useAppForeground();
  const chartSettingsOverlayVisible = useSyncExternalStore(
    chartSettingsHostController.subscribe,
    () => chartSettingsHostController.getSnapshot().visible,
    () => false,
  );
  const schemaColorsOverlayVisible = useSyncExternalStore(
    chartConfigDestinationController.subscribe,
    () => {
      const snap = chartConfigDestinationController.getSnapshot();
      return snap.visible && snap.destination === 'schema-colors';
    },
    () => false,
  );
  const paneRuntimeActive =
    isRouteFocused && appForeground && !chartSettingsOverlayVisible && !schemaColorsOverlayVisible;
  const isScreenFocused = paneRuntimeActive;

  // Pick the dark or light color set of the app.
  const theme = isDark ? GDark : GLight;

  // Read the user's global chart settings from the preferences store. useShallow = only redraw
  // when one of these picked values really changes, not every time any other preference changes.
  const globalVisualPreferences = useUserPreferences(
    useShallow((state) => ({
      chartColors: state.chartColors,
      chartColorScheme: state.chartColorScheme,
      chartDisplay: state.chartDisplay,
      chartVisualType: state.chartVisualType,
      chartAutoScaleEnabled: state.chartAutoScaleEnabled,
      chartHideAll: state.chartHideAll,
      chartVerticalScrollingLocked: state.chartVerticalScrollingLocked,
      chartViewportShowVolumePane: state.chartViewportShowVolumePane,
      chartShowOnChart: state.chartShowOnChart,
      priceSource: state.priceSource,
    })),
  );

  // Use the pane's own look when the parent gave one, otherwise the global settings.
  const {
    chartColors,
    chartColorScheme,
    chartDisplay,
    chartVisualType,
    chartAutoScaleEnabled,
    chartHideAll,
    chartVerticalScrollingLocked,
    chartViewportShowVolumePane,
    chartShowOnChart,
    priceSource,
  } = visualPreferences ?? globalVisualPreferences;

  // Final chart colors for the current light or dark mode. useMemo = remembers a calculated value
  // and only recalculates when the listed inputs change.
  const resolvedChartColors = useMemo(
    () => resolveChartColorsForTheme(chartColors, chartColorScheme, isDark),
    [chartColorScheme, chartColors, isDark],
  );

  // The pane's own measured size, used when the parent gives no size. useState = a value the
  // screen remembers; changing it redraws the screen.
  const [measuredBounds, setMeasuredBounds] = useState<AuxiliaryChartPaneBounds>({
    width: 0,
    height: 0,
  });

  // Link to the chart area view, so we can ask where it is on the screen. useRef = a box that
  // keeps a value between redraws without causing a redraw.
  const chartSurfaceRef = useRef<View>(null);

  // One text key for "this symbol on this timeframe". An invisible separator character keeps the
  // two parts apart.
  const headerContextKey = `${symbol}\u0000${timeframe}`;

  // The newest candle the chart reported, used for the OHLC numbers in the header. It is stored
  // together with the symbol / timeframe key it belongs to.
  const [latestHeaderCandleState, setLatestHeaderCandleState] = useState<Readonly<{
    contextKey: string;
    candle: PreviewSourceCandle | null;
  }>>({ contextKey: '', candle: null });

  // Only show the stored candle if it belongs to the current symbol and timeframe. Right after the
  // user switches symbol, the old candle is hidden instead of showing wrong numbers.
  const latestHeaderCandle = latestHeaderCandleState.contextKey === headerContextKey
    ? latestHeaderCandleState.candle
    : null;

  // Use the parent's size when it gave one, otherwise our own measured size.
  const effectiveBounds = bounds?.width || bounds?.height ? bounds : measuredBounds;

  // Choose compact or full sizes (header height, trade row height, how many candles to keep) from
  // the pane size and layout.
  const density = useMemo(
    () => resolveAuxiliaryChartPaneDensity(effectiveBounds, layout),
    [effectiveBounds, layout],
  );

  const boundStyle = useMemo(() => resolveBoundStyle(bounds), [bounds]);

  // Each tap callback has two accepted names; use whichever one the parent passed.
  const singleTapAction = onTap ?? onPress;
  const rawDoubleTapAction = onDoubleTap ?? onDoublePress;
  const symbolHeaderSizeRef = useRef({ width: 0, height: 0 });
  const doubleTapAction = useMemo(
    () =>
      rawDoubleTapAction
        ? (gesture: ChartWindowPaneGesture) => {
            const headerSize = symbolHeaderSizeRef.current;
            if (
              isPointInsideChartSymbolHeaderArea({
                x: gesture.x,
                y: gesture.y,
                baseLeft: 0,
                baseTop: 0,
                width: headerSize.width,
                height: headerSize.height,
                padding: CHART_SYMBOL_HEADER_TAP_EXCLUSION_PADDING,
              })
            ) {
              return;
            }
            rawDoubleTapAction(gesture);
          }
        : undefined,
    [rawDoubleTapAction],
  );

  // Called by the chart when its newest candle changes. Saves it for the header. useCallback =
  // keeps the same function between redraws so children do not redraw for nothing.
  const handleLatestHeaderCandleChange = useCallback((payload: Readonly<{
    symbol: string;
    timeframe: string;
    candle: PreviewSourceCandle | null;
  }>) => {
    const payloadContextKey = `${payload.symbol}\u0000${payload.timeframe}`;

    // The candle is for a symbol or timeframe the pane no longer shows (a late message): ignore
    // it.
    if (payloadContextKey !== headerContextKey) return;

    // Keep the old state object when nothing displayed changed, so the header does not redraw
    // on identical OHLC payloads or new candle wrapper references.
    setLatestHeaderCandleState((current) => {
      if (current.contextKey !== payloadContextKey) {
        return { contextKey: payloadContextKey, candle: payload.candle };
      }
      const prev = current.candle;
      const next = payload.candle;
      if (prev === next) return current;
      if (
        prev &&
        next &&
        prev.time === next.time &&
        prev.open === next.open &&
        prev.high === next.high &&
        prev.low === next.low &&
        prev.close === next.close
      ) {
        return current;
      }
      return { contextKey: payloadContextKey, candle: next };
    });
  }, [headerContextKey]);

  // Called when the pane gets its size on screen. Saves the size as whole points.
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    // The parent already gave a full size, so measuring is not needed.
    if (bounds?.width && bounds?.height) return;
    const width = Math.max(0, Math.floor(event.nativeEvent.layout.width));
    const height = Math.max(0, Math.floor(event.nativeEvent.layout.height));

    // Only store a new size when it really changed, to avoid extra redraws.
    setMeasuredBounds((current) => (
      current.width === width && current.height === height
        ? current
        : { width, height }
    ));
  }, [bounds?.height, bounds?.width]);

  // Finds where the chart area sits on the whole phone screen and tells the parent.
  const handleChartSurfaceLayout = useCallback(() => {
    chartSurfaceRef.current?.measureInWindow((x, y, width, height) => {
      // Skip broken or empty results (for example while the view is still being laid out).
      if (
        ![x, y, width, height].every(Number.isFinite)
        || width <= 0
        || height <= 0
      ) {
        return;
      }

      onChartSurfaceFrameChange?.({ x, y, width, height });
    });
  }, [onChartSurfaceFrameChange]);

  // Measure the chart area again on the next frame whenever focus, layout, pane or trade row
  // visibility changes, because these can move the chart area. useEffect = runs after the screen
  // is drawn and again when the listed values change; the function it returns cleans up (here:
  // cancels the pending measure).
  useEffect(() => {
    const frame = requestAnimationFrame(handleChartSurfaceLayout);
    return () => cancelAnimationFrame(frame);
  }, [
    handleChartSurfaceLayout,
    isScreenFocused,
    layout,
    paneId,
    showTradeRow,
  ]);

  // Live price for this pane's symbol, plus whether trading is allowed right now (market open,
  // price fresh). It only listens while the screen is focused.
  const { quote, availability } = useExecutableQuote(
    symbol,
    isScreenFocused,
    QUOTE_RENDER_INTERVAL_MS,
  );

  // Details of the symbol from the server: digits, smallest price step, min / max / step lot size.
  const { data: instrumentMeta } = useInstrumentMeta(symbol, isScreenFocused);

  // Whether the market for this symbol is open or closed right now.
  const { data: marketStatus } = useMarketStatus(
    symbol,
    isScreenFocused,
    isScreenFocused,
  );

  // Turn the market status into simple chart rules (for example "prices are closed").
  const marketSessionPolicy = useMemo(
    () => resolveChartMarketSessionPolicy(marketStatus),
    [marketStatus],
  );

  // Show the "time left in this candle" countdown only when the screen is focused, the chart type
  // is time based (not Renko), the live price line is on and the market is open.
  // Renko closes on price movement rather than a clock boundary, so divided
  // panes keep the live price but do not show a misleading candle countdown.
  const candleCountdownActive =
    isScreenFocused
    && chartVisualType !== 'renko'
    && chartDisplay.showLivePriceLine
    && marketSessionPolicy.quotePhase !== 'closed';

  // Current sell (bid) and buy (ask) prices, or null when none has arrived yet.
  const bid = toPositivePrice(quote?.bid);
  const ask = toPositivePrice(quote?.ask);

  // How many digits after the decimal point to show for this symbol. It uses the instrument
  // details first and the live price details as backup.
  const displayDecimals = useMemo(() => resolveChartDisplayDecimals({
    instrumentDigits: instrumentMeta?.digits,
    instrumentPoint: instrumentMeta?.point,
    instrumentTickSize: instrumentMeta?.tickSize,
    liveQuoteDigits: quote?.digits,
    liveQuoteDigitsFromBackend: quote?.digitsSource === 'backend',
    liveQuotePoint: quote?.point,
    liveQuoteTickSize: quote?.tickSize,
    liveQuoteBid: bid ?? undefined,
    liveQuoteAsk: ask ?? undefined,
    liveQuoteLast: quote?.close,
    candlePrices: EMPTY_CANDLE_PRICES,
  }), [
    ask,
    bid,
    instrumentMeta?.digits,
    instrumentMeta?.point,
    instrumentMeta?.tickSize,
    quote?.close,
    quote?.digits,
    quote?.digitsSource,
    quote?.point,
    quote?.tickSize,
  ]);

  // Keep the digits between 0 and 10 so a strange server value cannot break the display.
  const safeDisplayDecimals = Math.max(0, Math.min(10, displayDecimals));

  // Allowed lot sizes for this pane's own symbol (min, max, step). They must come from this
  // symbol, not from the symbol in the main chart.
  const paneVolumeBounds = useMemo<TradeVolumeBounds>(() => ({
    minVolume: instrumentMeta?.minVolume,
    maxVolume: instrumentMeta?.maxVolume,
    stepVolume: instrumentMeta?.stepVolume,
  }), [
    instrumentMeta?.maxVolume,
    instrumentMeta?.minVolume,
    instrumentMeta?.stepVolume,
  ]);

  // Price and lot texts for the built-in trade row. "---" means no price yet.
  const formattedBid = bid === null ? '---' : formatBackendPrice(bid);
  const formattedAsk = ask === null ? '---' : formatBackendPrice(ask);
  const formattedLot = formatTradeVolume(lotSize, paneVolumeBounds);

  // Fill in safe defaults for any missing lot limit.
  const normalizedVolumeBounds = resolveTradeVolumeBounds(paneVolumeBounds);

  // The arrows are active only while the lot is above the minimum / below the maximum. The tiny
  // extra number avoids rounding errors with decimal lot sizes.
  const canDecreaseLot = lotSize > normalizedVolumeBounds.minVolume + 1e-9;
  const canIncreaseLot = lotSize < normalizedVolumeBounds.maxVolume - 1e-9;

  // Sell and Buy are disabled when the parent says so, or else when live trading is not allowed
  // now.
  const actionsDisabled = tradeDisabled ?? !availability.allowed;

  const accountCurrency = useLiveAccountState((state) => state.currency) || 'USD';

  // Horizontal lines to draw on the chart: the account's open trades on this symbol (entry, stop
  // loss, take profit) plus any extra lines the parent sent for this pane.
  const combinedOverlayPriceLines = useMemo(
    () => buildAuxiliaryChartTradeOverlayPriceLines({
      symbol,
      positions,
      colors: resolvedChartColors,
      sellColor: theme.trading.sell.primary,
      liveBid: bid,
      liveAsk: ask,
      liveQuote: quote
        ? {
          ...quote,
          profitCurrency: instrumentMeta?.profitCurrency ?? quote.profitCurrency,
          baseCurrency: instrumentMeta?.baseCurrency ?? quote.baseCurrency,
          contractSize: instrumentMeta?.contractSize ?? quote.contractSize,
          digits: safeDisplayDecimals,
          point: instrumentMeta?.point ?? quote.point,
        }
        : undefined,
      accountCurrency,
      priceDigits: safeDisplayDecimals,
      showOnChart: chartShowOnChart,
      extraPriceLines: overlayPriceLines,
    }),
    [
      accountCurrency,
      ask,
      bid,
      chartShowOnChart,
      instrumentMeta?.baseCurrency,
      instrumentMeta?.contractSize,
      instrumentMeta?.point,
      instrumentMeta?.profitCurrency,
      overlayPriceLines,
      positions,
      quote,
      resolvedChartColors,
      safeDisplayDecimals,
      symbol,
      theme.trading.sell.primary,
    ],
  );

  // The information passed to the Sell / Buy / lot callbacks. Frozen so nobody can change it
  // later.
  const actionContext = useMemo<AuxiliaryChartTradeActionContext>(() => Object.freeze({
    paneId,
    symbol,
    timeframe,
    lotSize,
    bid,
    ask,
  }), [ask, bid, lotSize, paneId, symbol, timeframe]);

  // The information passed to the parent's own trade row (symbol, digits, lot limits, compact or
  // not).
  const tradeRowRenderContext = useMemo<AuxiliaryChartTradeRowRenderContext>(() => Object.freeze({
    paneId,
    symbol,
    timeframe,
    displayDecimals: safeDisplayDecimals,
    volumeBounds: paneVolumeBounds,
    compactPane: density.compact,
  }), [density.compact, paneId, paneVolumeBounds, safeDisplayDecimals, symbol, timeframe]);

  return (
    // What the pane draws: the outer box, the chart area (chart + header on top) and the trade
    // row. Outer box of the pane, filled with the chart background color. It measures itself and
    // tells the parent when a finger first touches anywhere in the pane.
    <View
      style={[
        styles.root,
        {
          backgroundColor: resolvedChartColors.background,
          borderColor: 'transparent',
        },
        boundStyle,
        style,
      ]}
      onLayout={handleLayout}
      onTouchStart={onPaneTouchStart}
      testID={testID}
      accessibilityLabel={`${symbol} ${timeframe} chart window`}
    >
      {/* The chart area. It is measured on the whole screen so the parent knows where the plot is. */}
      <View
        ref={chartSurfaceRef}
        style={styles.chartSurface}
        onLayout={handleChartSurfaceLayout}
        testID={`${testID}-surface`}
      >
        {/* While the screen is focused and foregrounded, keep the live chart WebView mounted;
            unmount on blur, background, or Schema & Colors overlay so Android never holds a 2nd Chromium WebView in background.
            On Android the preview stays mounted across blur/background/overlay flips and is
            paused via `active` instead, because synchronous WebView destroy can race GPU
            texture teardown; it only unmounts when the split pane itself closes. */}
        {/* Keep the pane-local type unchanged. The shared preview owns the
            Area gradient and the Renko history transformation. */}
        {Platform.OS === 'android' || (isRouteFocused && appForeground && !schemaColorsOverlayVisible) ? (
          // The live chart for this pane. Most props pass on the user's chart settings (colors,
          // chart type, volume pane, auto scale, drawings, lines).
          <LiveChartPreviewNative
            symbol={symbol}
            timeframe={timeframe}
            colors={resolvedChartColors}
            display={chartDisplay}
            priceSource={priceSource}
            isDark={isDark}
            chartType={chartVisualType}

            // Pause live subscriptions and WebView injections while the app is backgrounded.
            active={paneRuntimeActive}
            commitIntervalMs={density.candleCommitIntervalMs}
            maxCandles={density.maxCandles}

            // Give the chart the price we already listen to, and tell it not to open its own price
            // subscription, so the symbol is not subscribed twice.
            liveQuoteOverride={quote ?? undefined}
            manageQuoteSubscription={false}
            candleCountdownActive={candleCountdownActive}

            // Ask the preview to look and behave like the main full chart.
            fullChartParity
            autoScaleEnabled={chartAutoScaleEnabled}
            verticalScrollingLocked={chartVerticalScrollingLocked}
            showVolumePane={chartViewportShowVolumePane}
            drawings={drawings}
            drawingsHidden={chartHideAll}
            showObjectDescriptions={chartDisplay.showObjectDescriptions === true}
            viewportCommand={viewportCommand}
            overlayPriceLines={combinedOverlayPriceLines}

            // Tap callbacks: first touch, confirmed single tap, double tap.
            onTapIntent={onTapIntent}
            onTap={singleTapAction}
            onDoubleTap={doubleTapAction}

            // The chart reports its newest candle here so the header can show its OHLC values.
            onLatestCandleChange={handleLatestHeaderCandleChange}
          />

          // Screen not focused (iOS only; Android keeps the paused preview mounted): show only
          // an empty box in the chart color. The WebView is removed so it uses no memory or
          // battery in the background.
        ) : (
          <View
            style={[styles.hiddenSurface, { backgroundColor: resolvedChartColors.background }]}
            testID={`${testID}-hidden-surface`}
          />
        )}

        {/* Show the header only when the symbol name or the OHLC values are turned on. OHLC = open,
            high, low, close prices of a candle. */}

        {/* The symbol can still identify a Renko pane, but OHLC belongs to one
            timed source candle and is therefore hidden for price bricks. */}
        {(chartDisplay.showTicker || (chartDisplay.showOHLC && chartVisualType !== 'renko')) ? (
          // Header strip floating over the top of the chart. It does not block touches on the
          // chart, only its own buttons can be tapped.
          <View
            pointerEvents="box-none"
            style={[
              styles.header,
              {
                minHeight: density.headerHeight,
                backgroundColor: 'transparent',
              },
            ]}
            testID={`${testID}-header`}
          >
            <View pointerEvents="box-none" style={styles.headerContent}>
              <View
                pointerEvents="box-none"
                style={{ alignSelf: 'flex-start' }}
                onLayout={(event) => {
                  const { width, height } = event.nativeEvent.layout;
                  symbolHeaderSizeRef.current = { width, height };
                }}
              >
                {/* Symbol name (tap to change it) and OHLC values of the newest candle. */}
                <ChartSymbolHeaderOverlay
                  symbol={symbol}
                  candle={latestHeaderCandle}
                  displayDecimals={safeDisplayDecimals}
                  isDark={isDark}
                  showTicker={chartDisplay.showTicker}
                  showOHLC={chartDisplay.showOHLC && chartVisualType !== 'renko'}
                  compact={density.compact}
                  onSymbolPress={onSymbolPress}
                  testID={`${testID}-symbol-header`}
                />
              </View>
            </View>
          </View>
        ) : null}
      </View>

      {/* Trade row under the chart. When the parent gives its own row, wrap it in a box of the
          right height. */}
      {showTradeRow ? (renderTradeRow ? (
        <View
          style={[
            styles.renderedTradeRow,
            { minHeight: Math.max(COMPACT_TRADE_FOOTER_ROW_HEIGHT, density.tradeRowHeight) },
          ]}
          testID={`${testID}-trade-row`}
        >
          {/* Let the parent draw its own trade row with this pane's symbol details. */}
          {renderTradeRow(tradeRowRenderContext)}
        </View>

        // Otherwise draw the built-in trade row: SELL button, lot box, BUY button.
      ) : <View
        style={[
          styles.tradeRow,
          {
            height: density.tradeRowHeight,
            borderColor: isDark ? '#334155' : '#9E9E9E',
          },
        ]}
        testID={`${testID}-trade-row`}
      >
        {/* Red SELL button with the current bid price. Disabled when trading is not allowed, there
            is no Sell callback, or no price has arrived yet. */}
        <Pressable
          style={[
            styles.tradeButton,
            { backgroundColor: theme.trading.sell.primary },
            (actionsDisabled || !onSell || bid === null) && styles.disabledControl,
          ]}
          onPress={() => onSell?.(actionContext)}
          disabled={actionsDisabled || !onSell || bid === null}

          // React as soon as the finger touches, not when it lifts, so trading feels fast.
          activateOnPressIn
          accessibilityRole="button"
          accessibilityLabel={`Sell ${symbol}`}
          testID={`${testID}-sell`}
        >
          <Text style={styles.tradeLabel}>SELL</Text>

          {/* Bid price text. It shrinks to fit when the pane is narrow. */}
          <Text
            style={[styles.priceText, density.compact && styles.compactPriceText]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
          >
            {formattedBid}
          </Text>
        </Pressable>

        {/* Lot box between the two buttons: a down arrow, the lot size, an up arrow. */}
        <View
          style={[
            styles.lotSlot,
            {
              width: density.lotSlotWidth,
              backgroundColor: isDark ? '#1F2937' : '#FFFFFF',
              borderColor: isDark ? '#334155' : '#CBD5E1',
            },
          ]}
        >
          {/* Down arrow: make the lot smaller. Disabled at the minimum lot. */}
          <Pressable
            style={styles.lotAdjustButton}
            onPress={() => onDecreaseLot?.(actionContext)}
            disabled={!onDecreaseLot || !canDecreaseLot}
            activateOnPressIn
            accessibilityRole="button"
            accessibilityLabel={`Decrease ${symbol} lot`}
            testID={`${testID}-lot-decrease`}
          >
            <Ionicons
              name="chevron-down"
              size={density.compact ? 11 : 12}

              // A faint arrow color shows that the button cannot be used.
              color={!onDecreaseLot || !canDecreaseLot ? theme.textFaint : theme.textMuted}
            />
          </Pressable>

          {/* The current lot size text. */}
          <Text
            style={[
              styles.lotText,
              density.compact && styles.compactLotText,
              { color: theme.text },
            ]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.7}
            testID={`${testID}-lot-value`}
          >
            {formattedLot}
          </Text>

          {/* Up arrow: make the lot bigger. Disabled at the maximum lot. */}
          <Pressable
            style={styles.lotAdjustButton}
            onPress={() => onIncreaseLot?.(actionContext)}
            disabled={!onIncreaseLot || !canIncreaseLot}
            activateOnPressIn
            accessibilityRole="button"
            accessibilityLabel={`Increase ${symbol} lot`}
            testID={`${testID}-lot-increase`}
          >
            <Ionicons
              name="chevron-up"
              size={density.compact ? 11 : 12}
              color={!onIncreaseLot || !canIncreaseLot ? theme.textFaint : theme.textMuted}
            />
          </Pressable>
        </View>

        {/* Green BUY button with the current ask price. Same disabled rules as SELL. */}
        <Pressable
          style={[
            styles.tradeButton,
            { backgroundColor: theme.trading.buy.primary },
            (actionsDisabled || !onBuy || ask === null) && styles.disabledControl,
          ]}
          onPress={() => onBuy?.(actionContext)}
          disabled={actionsDisabled || !onBuy || ask === null}
          activateOnPressIn
          accessibilityRole="button"
          accessibilityLabel={`Buy ${symbol}`}
          testID={`${testID}-buy`}
        >
          <Text style={styles.tradeLabel}>BUY</Text>

          {/* Ask price text, shrinks to fit like the bid. */}
          <Text
            style={[styles.priceText, density.compact && styles.compactPriceText]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.55}
          >
            {formattedAsk}
          </Text>
        </Pressable>
      </View>) : null}
    </View>
  );
});

// Styles of the pane.
const styles = StyleSheet.create({
  // Outer box: fills its space, cuts off anything that spills out, has a thin border.
  root: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: 'hidden',
    borderWidth: 1.5,
  },

  // Header strip pinned to the top of the chart. It stops before the price scale on the right and
  // sits above the chart (high zIndex / elevation).
  header: {
    position: 'absolute',
    top: 1,
    left: 0,
    right: CHART_RIGHT_PRICE_SCALE_MINIMUM_WIDTH,
    flexDirection: 'row',
    alignItems: 'center',
    minWidth: 0,
    zIndex: 30,
    elevation: 24,
  },

  // Inner part of the header that takes all the free width.
  headerContent: {
    flex: 1,
    minWidth: 0,
  },

  // Chart area that takes all the height left above the trade row.
  chartSurface: {
    flex: 1,
    minWidth: 0,
    minHeight: 1,
    position: 'relative',
  },

  // Empty box shown instead of the chart while the screen is not focused.
  hiddenSurface: {
    flex: 1,
  },

  // Box around a trade row drawn by the parent. It does not shrink and lets the content overflow.
  renderedTradeRow: {
    minWidth: 0,
    minHeight: COMPACT_TRADE_FOOTER_ROW_HEIGHT,
    flexShrink: 0,
    overflow: 'visible',
  },

  // The built-in trade row: one horizontal line with borders on top and bottom.
  tradeRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minWidth: 0,
    borderTopWidth: 1,
    borderBottomWidth: 1,
  },

  // SELL and BUY buttons share the free width equally.
  tradeButton: {
    flex: 1,
    minWidth: 0,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },

  // Small "SELL" / "BUY" word in the top left corner of the button.
  tradeLabel: {
    position: 'absolute',
    top: 2,
    left: 5,
    color: '#FFFFFF',
    fontSize: FONT_SIZE.nano,
    lineHeight: 10,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.2,
  },

  // Big white price text in the middle of the button. Tabular numbers keep the digits the same
  // width so the price does not jump when it changes.
  priceText: {
    width: '100%',
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.semibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    includeFontPadding: false,
  },

  // Smaller price text for narrow panes.
  compactPriceText: {
    fontSize: FONT_SIZE.sm,
    lineHeight: 17,
  },

  // Half see-through look for disabled buttons.
  disabledControl: {
    opacity: 0.5,
  },

  // The lot box between the buttons.
  lotSlot: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
    borderLeftWidth: 1,
    borderRightWidth: 1,
  },

  // The up / down arrow buttons inside the lot box.
  lotAdjustButton: {
    width: 27,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Lot size text in the middle of the lot box.
  lotText: {
    flex: 1,
    minWidth: 0,
    alignSelf: 'center',
    fontSize: FONT_SIZE.base,
    lineHeight: 18,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    includeFontPadding: false,
  },

  // Smaller lot text for narrow panes.
  compactLotText: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 15,
  },
});
