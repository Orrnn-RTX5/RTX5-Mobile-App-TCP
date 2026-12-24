// =============================================================================
// FILE: LiveChartPreview.web.tsx
//
// The web (browser) version of the small live chart preview. It draws a compact chart of one
// symbol (for example EURUSD) and timeframe with the Lightweight Charts library directly in the
// page: candles, bars, a line, an area or Renko bricks, optional volume bars, and an optional Bid
// or Ask price line. (Bid = sell price, Ask = buy price.) It updates live as new prices and
// candles arrive. The phone version does the same inside a WebView; the preview index file picks
// the right one. Main parts, in order:
// 1. Inputs: live candles, live quote, symbol details.
// 2. Derived values: the candles to show, area color, number of price decimals, Renko brick size.
// 3. Chart options (colors, grid, crosshair, axes).
// 4. Effects (code that runs after drawing, see below):
//    - create the chart and its series when the type or look changes, and remove them on cleanup;
//    - recolor the area series when its direction changes;
//    - put candles and volume into the chart and set the visible range;
//    - draw the Bid / Ask price line;
//    - resync the series when new candles arrive.
// 5. The page element the chart is drawn into.
// =============================================================================

// React hooks, the chart library, live candle and quote hooks, symbol details, user chart
// settings, the shared preview helpers, the custom candle renderer, price decimals, the broker
// session, Renko helpers, area chart helpers and chart constants.
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { View } from 'react-native';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  AreaSeries,
  BarSeries,
  LineSeries,
  HistogramSeries,
  LineStyle,
  LineType,
  ColorType,
  CrosshairMode,
} from 'lightweight-charts';
import { useLiveCandles } from '../../../domain/candles/hooks/useLiveCandles';
import { ChartColorsConfig, ChartDisplaySettings } from '../../../state/userPreferences';
import { useInstrumentMeta } from '../../../query/instruments';
import { hasLiveQuoteFeedData, useMarketData } from '../../../query/websocket';
import {
  buildVolumeDatum,
  getLastPreviewCandleSignature,
  LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET,
  mapPreviewCandles,
  PreviewChartType,
  sanitizePreviewCandles,
  withAlpha,
} from './chartPreviewShared';
import {
  buildRTX5CustomCandlestickSeriesOptions,
  createRTX5CustomCandlestickPaneView,
} from '../../../domain/candles/rendering/customCandlestickSeries';
import {
  buildRTX5CustomVolumeSeriesOptions,
  createRTX5CustomVolumePaneView,
} from '../../../domain/candles/rendering/customVolumeSeries';
import {
  CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME,
  CHART_VOLUME_SCALE_MARGINS,
  resolveVolumeBarColors,
  shouldShowChartVolume,
} from '../../../domain/candles/rendering/chartVolume';
import { resolveChartDisplayDecimals } from '../chartPricePrecision';
import { useActiveBrokerQuerySession } from '../../../query/authenticatedQueryScope';
import { ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE } from '../../../config/orrnnDemoPublicMarket';
import {
  resolveRenkoMinimumPriceIncrement,
} from '../../../domain/candles/renko';
import { resolveStableRenkoBrickSize } from '../renkoBrickSizeCache';
import {
  resolveAreaChartColor,
  resolveAreaChartDirection,
} from '../areaChartDirection';
import {
  CHART_AREA_LINE_WIDTH,
  CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
  CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
} from '../ChartScreen.constants';
import { useAreaChartHistoryExpansion } from '../useAreaChartHistoryExpansion';

// Chart size in whole pixels, at least 1x1 (the chart library fails with a 0 size).
const getSafePreviewDimensions = (width: number, height: number) => ({
  width: Math.max(1, Math.floor(width)),
  height: Math.max(1, Math.floor(height)),
});

/**
 * The web live chart preview. symbol / timeframe: what to show. colors / display: the user's chart
 * colors and display options. priceSource: show the Bid or the Ask line. chartType: candles by
 * default. active: when false, live data is paused. viewportCommand and onVisibleCandleCountChange
 * are accepted so the props match the phone version; the web version does not use them.
 */
export default function LiveChartPreviewWeb({
  symbol,
  timeframe,
  colors,
  display,
  priceSource,
  isDark,
  chartType = 'candles',
  active = true,
}: {
  symbol: string;
  timeframe: string;
  colors: ChartColorsConfig;
  display: ChartDisplaySettings;
  priceSource: 'bid' | 'ask';
  isDark: boolean;
  chartType?: PreviewChartType;
  active?: boolean;
  viewportCommand?: Readonly<{
    revision: number;
    type: 'scrollToLastBar' | 'resetVerticalScale' | 'resetViewport';
  }>;
  onVisibleCandleCountChange?: (count: number) => void;
}) {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here: the page
  // element, the chart, the main series, the volume series, the price lines, the last volume bar,
  // the latest candles, and values remembered from the last drawing (candle count, first area
  // time, area context, newest candle signature).
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<any> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<any> | null>(null);
  const priceLinesRef = useRef<any[]>([]);
  const lastVolumePointRef = useRef<{ time: number; value: number } | null>(null);
  const previewCandlesRef = useRef<ReturnType<typeof sanitizePreviewCandles>>([]);
  const lastCandleLengthRef = useRef(0);
  const lastAreaViewportFirstTimeRef = useRef<number | null>(null);
  const lastAreaViewportContextRef = useRef('');
  const lastRenderedCandleSignatureRef = useRef('');

  // The logged-in broker session; its cache name keeps cached data apart per account.
  const activeBrokerQuerySession = useActiveBrokerQuerySession();

  // Live candles for this symbol and timeframe, whether history arrived, loading state, and a
  // function to load older candles.
  const {
    candles,
    hasHistoryCandles,
    loading: historyLoading,
    paginate,
  } = useLiveCandles(symbol, timeframe, active);

  // For the area chart: how many bars to show. The hook loads more history once when needed.
  const areaVisibleBarTarget = useAreaChartHistoryExpansion({
    active,
    chartType,
    symbol,
    timeframe,
    cacheScopeKey: activeBrokerQuerySession?.cacheNamespace ?? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
    candleCount: candles.length,
    hasHistoryCandles,
    historyLoading,
    paginate,
  });

  // The live quote (bid / ask) and the symbol details (digits, point, tick size).
  const liveQuotes = useMarketData([symbol], active);
  const liveQuote = liveQuotes[symbol];
  const { data: instrumentMeta } = useInstrumentMeta(symbol, active);

  // Whether the quote's number of digits came from the server, and whether a real live quote
  // exists.
  const liveQuoteDigitsSource = (liveQuote as { digitsSource?: string } | undefined)?.digitsSource;
  const hasLivePreviewQuote = hasLiveQuoteFeedData(liveQuote);

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the cleaned candles to show. Renko keeps all candles (bricks are built from the whole
  // path), area keeps its target count, other types keep the last 50 candles.
  const previewCandles = useMemo(() => {
    const sanitized = sanitizePreviewCandles(candles);

    // Renko needs the full source path. Area keeps its bounded genuine-close
    // overview; compact OHLC/Line previews retain the established 50-bar tail.
    return chartType === 'renko'
      ? sanitized
      : chartType === 'area'
        ? sanitized.slice(-areaVisibleBarTarget)
        : sanitized.slice(-50);
  }, [areaVisibleBarTarget, candles, chartType]);

  // Area chart color: rising or falling over the shown period. Also kept in a ref so the chart
  // setup code can read the latest color without being rebuilt.
  const areaChartDirection = useMemo(
    () => resolveAreaChartDirection(previewCandles),
    [previewCandles],
  );

  const areaChartColor = useMemo(
    () => resolveAreaChartColor(areaChartDirection, colors),
    [areaChartDirection, colors],
  );

  const areaChartColorRef = useRef(areaChartColor);
  areaChartColorRef.current = areaChartColor;

  // The newest candle's prices, used to guess decimals when nothing else tells them.
  const latestPreviewPrecisionPrices = useMemo(() => {
    const latest = previewCandles[previewCandles.length - 1];
    return latest ? [latest.open, latest.high, latest.low, latest.close] : [];
  }, [previewCandles]);

  // How many decimals prices show, from the symbol details, the live quote or the candles.
  const displayDecimals = useMemo(() => {
    return resolveChartDisplayDecimals({
      instrumentDigits: instrumentMeta?.digits,
      instrumentPoint: instrumentMeta?.point,
      instrumentTickSize: instrumentMeta?.tickSize,
      liveQuoteDigits: liveQuote?.digits,
      liveQuoteDigitsFromBackend: hasLivePreviewQuote && liveQuoteDigitsSource === 'backend',
      liveQuotePoint: liveQuote?.point,
      liveQuoteTickSize: liveQuote?.tickSize,
      liveQuoteBid: liveQuote?.bid,
      liveQuoteAsk: liveQuote?.ask,
      liveQuoteLast: liveQuote?.close,
      candlePrices: latestPreviewPrecisionPrices,
    });
  }, [
    hasLivePreviewQuote,
    instrumentMeta?.digits,
    instrumentMeta?.point,
    instrumentMeta?.tickSize,
    liveQuote?.ask,
    liveQuote?.bid,
    liveQuote?.close,
    liveQuote?.digits,
    liveQuote?.point,
    liveQuote?.tickSize,
    liveQuoteDigitsSource,
    latestPreviewPrecisionPrices,
  ]);

  // Smallest price step for Renko bricks, from the symbol details or the quote, so the preview's
  // bricks match the main chart.
  // Use the same broker/session price grid and shared ATR cache as native so a
  // preview never disagrees with the main Renko chart's box boundaries.
  const renkoExplicitInstrumentTickSize = (
    instrumentMeta as (Record<string, unknown> & { tick_size?: unknown }) | undefined
  )?.tick_size;

  // The first known step wins; the last fallback is one unit of the last shown decimal.
  const renkoMinimumPriceIncrement = useMemo(
    () => resolveRenkoMinimumPriceIncrement(
      [
        renkoExplicitInstrumentTickSize,
        liveQuote?.tickSize,
        instrumentMeta?.tickSize,
        instrumentMeta?.point,
        liveQuote?.point,
      ],
      1 / Math.pow(10, displayDecimals),
    ),
    [
      displayDecimals,
      instrumentMeta?.point,
      instrumentMeta?.tickSize,
      liveQuote?.point,
      liveQuote?.tickSize,
      renkoExplicitInstrumentTickSize,
    ],
  );

  // useCallback = keeps the same function between redraws so effects do not rerun for nothing.
  // Returns the Renko brick size for these candles (none for other chart types). The size is
  // shared through a cache with the main chart, per broker session, symbol and timeframe.
  const resolvePreviewRenkoBrickSize = useCallback((sourceCandles: typeof previewCandles) => {
    // Not a Renko chart: no brick size.
    if (chartType !== 'renko') {
      return undefined;
    }

    return resolveStableRenkoBrickSize({
      scopeKey: activeBrokerQuerySession?.cacheNamespace ?? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
      symbol,
      timeframe,
      displayDecimals,
      minimumPriceIncrement: renkoMinimumPriceIncrement,
      candles: sourceCandles,
    });
  }, [
    activeBrokerQuerySession?.cacheNamespace,
    chartType,
    displayDecimals,
    renkoMinimumPriceIncrement,
    symbol,
    timeframe,
  ]);

  // The brick size for the current candles.
  const renkoBrickSize = useMemo(
    () => resolvePreviewRenkoBrickSize(previewCandles),
    [previewCandles, resolvePreviewRenkoBrickSize],
  );

  // Chart look: background and text colors, dotted grid (hidden when the grid is off), dashed
  // crosshair, time axis and price axis.
  const chartOptions = useMemo(() => ({
    layout: {
      background: { type: ColorType.Solid, color: colors.background },
      textColor: colors.foreground,
      attributionLogo: false,
      fontSize: 11,
    },

    // Grid lines, sparse dotted; hidden (transparent) when the user turned the grid off.
    grid: {
      vertLines: { color: display.showGrid ? colors.grid : 'transparent', style: LineStyle.SparseDotted },
      horzLines: { color: display.showGrid ? colors.grid : 'transparent', style: LineStyle.SparseDotted },
    },

    // Crosshair: hidden by default on preview charts so unsolicited lines and axis badges stay off.
    crosshair: {
      mode: CrosshairMode.Hidden,
      vertLine: {
        visible: false,
        labelVisible: false,
        color: 'transparent',
        width: 0,
        labelBackgroundColor: 'transparent',
      },
      horzLine: {
        visible: false,
        labelVisible: false,
        color: 'transparent',
        width: 0,
        labelBackgroundColor: 'transparent',
      },
    },

    // Time axis: show times without seconds, keep a gap after the newest candle, follow new bars,
    // and use 13-pixel bar spacing.
    timeScale: {
      borderColor: display.showGrid ? colors.grid : 'transparent',
      timeVisible: true,
      secondsVisible: false,
      rightOffset: LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET,
      shiftVisibleRangeOnNewBar: true,
      barSpacing: 13,
      minBarSpacing: chartType === 'area'
        ? CHART_AREA_TIME_SCALE_MIN_BAR_SPACING
        : CHART_DEFAULT_TIME_SCALE_MIN_BAR_SPACING,
      maxBarSpacing: CHART_DEFAULT_TIME_SCALE_MAX_BAR_SPACING,
    },

    // Price axis: scale automatically. Leave room at the bottom for volume bars when they are
    // shown (bottom 28% / top 5%).
    rightPriceScale: {
      borderColor: display.showGrid ? colors.grid : 'transparent',
      autoScale: true,
      scaleMargins: shouldShowChartVolume(display, chartType)
        ? { ...CHART_MAIN_PRICE_SCALE_MARGINS_WITH_VOLUME }
        : { top: 0.08, bottom: 0.08 },
    },
  }), [chartType, colors, display]);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here: keep the latest candles in a ref for the resync effect
  // below.
  useEffect(() => {
    previewCandlesRef.current = previewCandles;
  }, [previewCandles]);

  // Create the chart and its series. Runs again (fully rebuilding the chart) when the chart type,
  // options, colors, display settings or decimals change.
  useEffect(() => {
    // The page element is not there yet: nothing to draw into.
    if (!chartContainerRef.current) return;

    // Create the chart at the element's current size.
    const rect = chartContainerRef.current.getBoundingClientRect();
    const chart = createChart(chartContainerRef.current, {
      ...chartOptions,
      ...getSafePreviewDimensions(rect.width, rect.height),
    } as any);

    chartRef.current = chart;

    // Whether to draw the last-price line, and the price format (decimals and smallest step).
    const showLastPriceLine = !!display.showLastPriceLine;
    const priceFormatInfo = {
      type: 'price' as const,
      precision: displayDecimals,
      minMove: 1 / Math.pow(10, displayDecimals),
    };

    // Add custom volume series BEFORE the main price series so volume always
    // renders behind candles/bars/line inside the bottom 13% (hidden on Area/Renko).
    if (shouldShowChartVolume(display, chartType)) {
      const volumeVisual = resolveVolumeBarColors(colors, chartType);
      volumeSeriesRef.current = chart.addCustomSeries(
        createRTX5CustomVolumePaneView(),
        buildRTX5CustomVolumeSeriesOptions({
          volumeStyle: volumeVisual.style === 'spikes' ? 'spikes' : 'columns',
          opacity: volumeVisual.opacity,
          defaultColor: volumeVisual.upColor,
          visible: true,
        }) as any,
      );

      volumeSeriesRef.current.priceScale().applyOptions({
        scaleMargins: { ...CHART_VOLUME_SCALE_MARGINS },
        visible: false,
        ticksVisible: false,
        borderVisible: false,
      } as any);
    } else {
      volumeSeriesRef.current = null;
    }

    // Candles, hollow candles and Renko use the app's custom candle renderer. Hollow candles use
    // the hollow body color; Renko hides wicks.
    // Renko shares the custom OHLC body renderer but intentionally hides wicks;
    // each box represents price movement, not a candle high/low range.
    if (chartType === 'candles' || chartType === 'hollow' || chartType === 'renko') {
      seriesRef.current = chart.addCustomSeries(
        createRTX5CustomCandlestickPaneView(),
        buildRTX5CustomCandlestickSeriesOptions({
          bodyUpColor: chartType === 'hollow' ? colors.hollowBody : colors.candlesUptrend,
          bodyDownColor: chartType === 'hollow' ? colors.hollowBody : colors.candlesDowntrend,
          borderUpColor: colors.candlesUptrend,
          borderDownColor: colors.candlesDowntrend,
          wickUpColor: colors.candlesUptrend,
          wickDownColor: colors.candlesDowntrend,
          wickVisible: chartType !== 'renko',
          lastValueVisible: true,
          priceLineVisible: showLastPriceLine,
          priceFormat: priceFormatInfo,
        }) as any,
      );

    // Bars: classic bar series with the user's bar colors.
    } else if (chartType === 'bars') {
      seriesRef.current = chart.addSeries(BarSeries, {
        upColor: colors.barsUptrend,
        downColor: colors.barsDowntrend,
        lastValueVisible: true,
        priceLineVisible: showLastPriceLine,
        priceFormat: priceFormatInfo,
      });

    // Area: a line with a soft fill below, in the rising / falling color.
    } else if (chartType === 'area') {
      // Area is the Line close path plus a light theme-colored gradient fill.
      const areaLineColor = areaChartColorRef.current;
      seriesRef.current = chart.addSeries(AreaSeries, {
        lineColor: areaLineColor,
        topColor: withAlpha(areaLineColor, 0.32),
        bottomColor: withAlpha(areaLineColor, 0.04),
        lineWidth: CHART_AREA_LINE_WIDTH,
        lineType: LineType.Simple,
        crosshairMarkerVisible: false,
        lastValueVisible: true,
        priceLineVisible: showLastPriceLine,
        priceFormat: priceFormatInfo,
      });

    // Anything else: a simple 2-pixel line in the user's line color.
    } else {
      seriesRef.current = chart.addSeries(LineSeries, {
        color: colors.lineBody,
        lineWidth: 2,
        crosshairMarkerVisible: false,
        lastValueVisible: true,
        priceLineVisible: showLastPriceLine,
        priceFormat: priceFormatInfo,
      });
    }

    // Resize the chart when the browser window changes size.
    const handleResize = () => {
      if (!chartRef.current || !chartContainerRef.current) return;
      const nextRect = chartContainerRef.current.getBoundingClientRect();
      chartRef.current.applyOptions(getSafePreviewDimensions(nextRect.width, nextRect.height));
    };

    window.addEventListener('resize', handleResize);

    // Cleanup: stop listening to resizes, forget the series and price lines, and remove the chart.
    return () => {
      window.removeEventListener('resize', handleResize);
      priceLinesRef.current = [];
      lastVolumePointRef.current = null;
      volumeSeriesRef.current = null;
      seriesRef.current = null;
      chart.remove();
      chartRef.current = null;
    };
  }, [chartType, chartOptions, colors, display, displayDecimals]);

  // Area chart only: change the line and fill colors when the direction (rising / falling)
  // changes.
  useEffect(() => {
    if (chartType !== 'area' || !seriesRef.current) {
      return;
    }

    // The series may already be removed by a chart change at the same moment; ignore that error.
    try {
      seriesRef.current.applyOptions({
        lineColor: areaChartColor,
        topColor: withAlpha(areaChartColor, 0.32),
        bottomColor: withAlpha(areaChartColor, 0.04),
      });
    } catch (_error) {
      // A concurrent chart-type or route change may already own disposal.
    }
  }, [areaChartColor, chartType]);

  // Put the candles into the chart and choose the visible range. Runs when the candles, type,
  // colors, Renko size or symbol change.
  useEffect(() => {
    // No series yet: nothing to fill.
    if (!seriesRef.current) return;

    // Remember what was shown before (candle count, first time, visible range), then build the
    // data.
    const previousLength = lastCandleLengthRef.current;
    const previousFirstTime = lastAreaViewportFirstTimeRef.current;
    const previousVisibleRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;
    const lastSignature = getLastPreviewCandleSignature(previewCandles);
    const mappedData = mapPreviewCandles(previewCandles, chartType, colors, renkoBrickSize);

    // Renko: build bricks from all candles first, then show only the last 50 bricks.
    // Transform the full Renko path first and only then bound the visible brick
    // tail; slicing source candles first would rebuild a different chart.
    seriesRef.current.setData((chartType === 'renko' ? mappedData.slice(-50) : mappedData) as any);

    // Fill the volume bars using active tick/real volume settings.
    if (volumeSeriesRef.current) {
      const volumeData = previewCandles.map((candle, index) =>
        buildVolumeDatum(candle, colors, index === previewCandles.length - 1, undefined, {
          volumeSettings: display,
          chartType,
        }),
      );

      volumeSeriesRef.current.setData(volumeData as any);
      const lastPoint = volumeData[volumeData.length - 1];
      lastVolumePointRef.current =
        lastPoint && typeof lastPoint.value === 'number'
          ? { time: lastPoint.time, value: lastPoint.value }
          : null;
    } else {
      lastVolumePointRef.current = null;
    }

    // Choose what part of the data is visible.
    if (chartRef.current && previewCandles.length > 0) {
      // Area chart: show the target number of bars ending at the newest bar, but only when it is a
      // new symbol/timeframe, the first fill, or older history was added while the user had not
      // moved the view. Otherwise keep the user's view.
      if (chartType === 'area') {
        const viewportContext = `${symbol}:${timeframe}:area`;
        const nextFirstTime = previewCandles[0]?.time ?? null;
        const previousDefaultBars = Math.min(previousLength, areaVisibleBarTarget);
        const nextDefaultBars = Math.min(previewCandles.length, areaVisibleBarTarget);
        const previousRightEdge = Math.max(0.5, previousLength - 0.5)
          + LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET;
        const previousSpan = previousVisibleRange
          ? previousVisibleRange.to - previousVisibleRange.from
          : 0;

        // True when older candles were added at the start while the view still showed the default
        // range at the right edge (so the user did not scroll or zoom).
        const untouchedPrepend = Boolean(
          previousVisibleRange
          && previousLength > 0
          && nextFirstTime !== null
          && previousFirstTime !== null
          && nextFirstTime < previousFirstTime
          && previousVisibleRange.to >= previousRightEdge - 1.25
          && nextDefaultBars > previousDefaultBars
          && Math.abs(previousSpan - previousDefaultBars)
            <= Math.max(2, previousDefaultBars * 0.03),
        );

        if (
          lastAreaViewportContextRef.current !== viewportContext
          || previousLength === 0
          || untouchedPrepend
        ) {
          // Show the last bars up to the newest one plus the right gap.
          const rightEdge = Math.max(0.5, previewCandles.length - 0.5)
            + LIVE_CHART_PREVIEW_TIME_SCALE_RIGHT_OFFSET;
          chartRef.current.timeScale().applyOptions({
            minBarSpacing: CHART_AREA_TIME_SCALE_MIN_BAR_SPACING,
          });

          chartRef.current.timeScale().setVisibleLogicalRange({
            from: Math.max(-0.5, rightEdge - nextDefaultBars),
            to: rightEdge,
          });
        }

        lastAreaViewportContextRef.current = viewportContext;
        lastAreaViewportFirstTimeRef.current = nextFirstTime;

      // Other chart types: fit all shown candles into the view.
      } else {
        chartRef.current.timeScale().fitContent();
        lastAreaViewportContextRef.current = '';
        lastAreaViewportFirstTimeRef.current = null;
      }
    }

    // Remember the count and newest candle for next time.
    lastCandleLengthRef.current = previewCandles.length;
    lastRenderedCandleSignatureRef.current = lastSignature;
  }, [
    areaVisibleBarTarget,
    chartType,
    colors,
    previewCandles,
    renkoBrickSize,
    symbol,
    timeframe,
  ]);

  // Draw the Bid or Ask price line, when the user turned it on. Redrawn on every new bid / ask.
  useEffect(() => {
    if (!seriesRef.current) return;

    // Remove the old line first.
    priceLinesRef.current.forEach((priceLine) => {
      try { seriesRef.current?.removePriceLine(priceLine); } catch (_error) {}
    });

    priceLinesRef.current = [];

    // Draw the live price line when enabled (following bid/ask price source) and an independent
    // MT5-style solid red Ask line whenever "Show Ask line" is enabled.
    const shouldShowSelectedPriceLine = display.showLivePriceLine || display.showBidPriceLine;
    const selectedPrice = priceSource === 'bid' ? liveQuote?.bid : liveQuote?.ask;

    if (shouldShowSelectedPriceLine && typeof selectedPrice === 'number' && selectedPrice > 0) {
      try {
        const selectedLine = seriesRef.current.createPriceLine({
          price: selectedPrice,
          color: priceSource === 'bid' ? '#2962FF' : '#EF5350',
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: false,
          title: '',
        });

        priceLinesRef.current.push(selectedLine);
      } catch (_error) {}
    }

    const liveAskPrice =
      typeof liveQuote?.ask === 'number' && Number.isFinite(liveQuote.ask) && liveQuote.ask > 0
        ? liveQuote.ask
        : null;
    if (
      display.showAskPriceLine &&
      liveAskPrice !== null &&
      !(shouldShowSelectedPriceLine && priceSource === 'ask')
    ) {
      try {
        const askLineColor = colors.candlesDowntrend || '#EF5350';
        const askLine = seriesRef.current.createPriceLine({
          price: liveAskPrice,
          color: askLineColor,
          lineWidth: 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          axisLabelColor: askLineColor,
          axisLabelTextColor: '#FFFFFF',
          title: '',
        });

        priceLinesRef.current.push(askLine);
      } catch (_error) {}
    }
  }, [colors.candlesDowntrend, display.showLivePriceLine, display.showBidPriceLine, display.showAskPriceLine, liveQuote?.bid, liveQuote?.ask, priceSource]);

  // When new candles arrive (or the type, colors or symbol change), refill the series from the
  // latest candles.
  useEffect(() => {
    // Rebuilds the series data (and volume bars) from the given candles.
    const syncSeriesFromCandles = (sourceCandles: ReturnType<typeof sanitizePreviewCandles>) => {
      if (!seriesRef.current) return;

      const mappedData = mapPreviewCandles(
        sourceCandles,
        chartType,
        colors,
        resolvePreviewRenkoBrickSize(sourceCandles),
      );

      // A live source update can rebuild multiple Renko boxes, so replace the
      // bounded transformed tail instead of updating one raw candle in place.
      seriesRef.current.setData((chartType === 'renko' ? mappedData.slice(-50) : mappedData) as any);

      // Refill the volume bars too and remember the last one.
      if (volumeSeriesRef.current) {
        const volumeData = sourceCandles.map((candle, index) =>
          buildVolumeDatum(candle, colors, index === sourceCandles.length - 1, undefined, {
            volumeSettings: display,
            chartType,
          }),
        );

        volumeSeriesRef.current.setData(volumeData as any);
        const lastPoint = volumeData[volumeData.length - 1];
        lastVolumePointRef.current =
          lastPoint && typeof lastPoint.value === 'number'
            ? { time: lastPoint.time, value: lastPoint.value }
            : null;
      }

      lastCandleLengthRef.current = sourceCandles.length;
      lastRenderedCandleSignatureRef.current = getLastPreviewCandleSignature(sourceCandles);
    };

    syncSeriesFromCandles(previewCandlesRef.current);
  }, [candles, symbol, timeframe, chartType, colors, resolvePreviewRenkoBrickSize]);

  // The preview: a view with the chart background, holding the page element the chart draws into.
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <div ref={chartContainerRef} style={{ width: '100%', height: '100%' }} />
    </View>
  );
}
