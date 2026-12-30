// =============================================================================
// FILE: ChartCandleCountdownBadge.web.tsx
//
// The live price badge on the right price scale of the chart, for the web (browser) build only.
// The ".web" in the file name means only the browser version of the app loads this file. On the
// web the chart is drawn directly in the page with the Lightweight Charts library (no WebView).
// The badge shows the last price of the newest candle, colored green (price went up) or red
// (down), and under it a countdown: how much time is left until this candle closes. It is used by
// the web Chart screen. How it works: instead of redrawing with React every second, the badge
// changes its own HTML element directly (position, color, text). This keeps the big Chart screen
// from redrawing every second. It refreshes once per second, when the user moves or zooms the
// chart, and when the chart area is resized.
// =============================================================================

// Imports: React, the chart library type, and helpers that compute and format the time left.
import React, { useEffect, useRef } from 'react';
import type { IChartApi } from 'lightweight-charts';

import {
  formatChartCandleCountdown,
  getChartCandleCountdownSeconds,
} from '../chartCandleCountdown';

// Links (refs) the parent gives us: the chart object, the price series (to turn a price into a
// screen height) and the HTML box that holds the chart.
type ChartRef = Readonly<{ current: IChartApi | null }>;

type SeriesRef = Readonly<{
  current: null | {
    priceToCoordinate?: (price: number) => number | null;
  };
}>;

type ContainerRef = Readonly<{ current: HTMLDivElement | null }>;

// The newest candle: when it opened and its open and close prices.
type CountdownCandle = Readonly<{
  time: number;
  open: number;
  close: number;
}>;

// Props of the badge: on / off switches, the newest candle, the refs above, number of digits, the
// up / down colors and the timeframe (M1, H1, ...), plus optional Ask price line badge on the
// right price scale (MT5 parity).
type Props = Readonly<{
  active?: boolean;
  askColor?: string;
  askPrice?: number | null;
  backgroundColor?: string;
  candle: CountdownCandle | null;
  chartContainerRef: ContainerRef;
  chartRef: ChartRef;
  displayDecimals: number;
  downColor: string;
  seriesRef: SeriesRef;
  timeframe: string;
  upColor: string;
  visible?: boolean;
}>;

// The props that change often. They are kept in a ref so the timer always reads the newest values.
type LiveProps = Omit<Props, 'chartContainerRef' | 'chartRef' | 'seriesRef'>;

// Badge sizes in pixels: price row, countdown row, height when there is no countdown, minimum
// width.
const PRICE_ROW_HEIGHT = 18;
const COUNTDOWN_ROW_HEIGHT = 14;
const SINGLE_ROW_HEIGHT = 22;
const BADGE_MIN_WIDTH = 56;

// Live price + countdown badge drawn on top of the right price scale. React.memo = skip redrawing
// when the props did not change.
/**
 * Imperative DOM badge for the browser chart. The aligned timer mutates only
 * two text nodes, so the large ChartScreen React tree does not re-render every
 * second while the active candle is forming.
 */
// Perceived luminance helper (0..1) so bright right-axis price badges
// (White, Yellow, or bright custom colors) switch to crisp dark text instead of
// disappearing as white-on-white.
function computeWebBadgeLuminance(color: string | undefined): number | null {
  if (typeof color !== 'string') return null;
  const s = color.trim().toLowerCase();
  if (s === 'white') return 1;
  if (s === 'black') return 0;
  const hex = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/);
  if (hex) {
    const v = hex[1];
    const r = v.length === 3 ? parseInt(v[0] + v[0], 16) : parseInt(v.slice(0, 2), 16);
    const g = v.length === 3 ? parseInt(v[1] + v[1], 16) : parseInt(v.slice(2, 4), 16);
    const b = v.length === 3 ? parseInt(v[2] + v[2], 16) : parseInt(v.slice(4, 6), 16);
    const a = v.length === 8 ? parseInt(v.slice(6, 8), 16) / 255 : 1;
    return a <= 0 ? null : (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }
  const rgb = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/);
  if (rgb) {
    const alpha = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    return alpha <= 0 ? null : (0.299 * Number(rgb[1]) + 0.587 * Number(rgb[2]) + 0.114 * Number(rgb[3])) / 255;
  }
  return null;
}

function resolveWebBadgeTextColor(bgColor: string | undefined): string {
  const lum = computeWebBadgeLuminance(bgColor);
  if (lum === null) return '#FFFFFF';
  return lum > 0.62 ? '#0F172A' : '#FFFFFF';
}

function resolveWebBadgeBoxShadow(
  role: 'live' | 'ask',
  badgeColor: string | undefined,
  chartBgColor: string | undefined,
): string {
  const parts: string[] = [];
  if (role === 'live') {
    parts.push(`0 -1px 0 ${chartBgColor || '#0D1117'}`);
  }
  const cLum = computeWebBadgeLuminance(badgeColor);
  const bLum = computeWebBadgeLuminance(chartBgColor);
  if (cLum !== null && bLum !== null && Math.abs(cLum - bLum) < 0.14) {
    parts.push(
      bLum < 0.5
        ? 'inset 0 0 0 1px rgba(148,163,184,0.48)'
        : 'inset 0 0 0 1px rgba(15,23,42,0.28)',
    );
  }
  return parts.length > 0 ? parts.join(', ') : 'none';
}

export const ChartCandleCountdownBadge = React.memo(function ChartCandleCountdownBadge({
  active = true,
  askColor = '#EF5350',
  askPrice = null,
  backgroundColor = '#0D1117',
  candle,
  chartContainerRef,
  chartRef,
  displayDecimals,
  downColor,
  seriesRef,
  timeframe,
  upColor,
  visible = true,
}: Props) {
  // Links to the badge box and its two text lines, so the code can change them directly. useRef =
  // a box that keeps a value between redraws without causing a redraw.
  const badgeRef = useRef<HTMLDivElement | null>(null);
  const priceRef = useRef<HTMLSpanElement | null>(null);
  const countdownRef = useRef<HTMLSpanElement | null>(null);
  const askBadgeRef = useRef<HTMLDivElement | null>(null);
  const askPriceRef = useRef<HTMLSpanElement | null>(null);
  const bidSeparatedLineRef = useRef<HTMLDivElement | null>(null);
  const askSeparatedLineRef = useRef<HTMLDivElement | null>(null);

  // Holds the refresh function made inside the effect below, so the second effect can call it.
  const refreshRef = useRef<(() => void) | null>(null);

  // The latest prop values. They are copied in on every redraw (just below), so the timer does not
  // need to restart when a prop changes.
  const livePropsRef = useRef<LiveProps>({
    active,
    askColor,
    askPrice,
    backgroundColor,
    candle,
    displayDecimals,
    downColor,
    timeframe,
    upColor,
    visible,
  });

  livePropsRef.current = {
    active,
    askColor,
    askPrice,
    backgroundColor,
    candle,
    displayDecimals,
    downColor,
    timeframe,
    upColor,
    visible,
  };

  // Main setup, runs once per chart. It creates the refresh logic, the one-second timer and the
  // listeners for chart moves and resizes. The returned function removes all of them. useEffect =
  // runs after the screen is drawn and again when the listed values change; the function it
  // returns cleans up.
  useEffect(() => {
    // State of this setup: stopped or not, the waiting frame, the waiting timer, the chart we
    // listen to, and the resize watcher.
    let disposed = false;
    let frameHandle = 0;
    let timerHandle: ReturnType<typeof setTimeout> | null = null;
    let subscribedChart: IChartApi | null = null;
    let resizeObserver: ResizeObserver | null = null;

    // Asks for one refresh on the next screen frame. Many events in the same frame cause only one
    // refresh.
    const scheduleRefreshFrame = () => {
      // Do nothing when the badge is gone or a refresh is already waiting.
      if (disposed || frameHandle) return;
      frameHandle = requestAnimationFrame(() => {
        frameHandle = 0;
        refreshRef.current?.();
      });
    };

    // Makes sure we listen to "the user scrolled or zoomed the chart" on the current chart object.
    // The parent can replace the chart object, so we check each time.
    const ensureVisibleRangeSubscription = () => {
      const nextChart = chartRef.current;

      // Already listening to this chart: nothing to do.
      if (nextChart === subscribedChart) return;

      // Stop listening to the old chart first.
      if (subscribedChart) {
        try {
          subscribedChart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleRefreshFrame);
        } catch (_error) {
          // The prior chart may already have been disposed.
        }
      }

      subscribedChart = nextChart;

      // Start listening to the new chart. If that fails, remember that we listen to nothing.
      if (subscribedChart) {
        try {
          subscribedChart.timeScale().subscribeVisibleLogicalRangeChange(scheduleRefreshFrame);
        } catch (_error) {
          subscribedChart = null;
        }
      }
    };

    // Moves the badge to the current price height and writes the price and the time left.
    const refresh = () => {
      if (disposed) return;
      ensureVisibleRangeSubscription();

      // Read all the parts we need right now: HTML nodes, chart objects and the latest props.
      const badge = badgeRef.current;
      const priceNode = priceRef.current;
      const countdownNode = countdownRef.current;
      const askBadge = askBadgeRef.current;
      const askPriceNode = askPriceRef.current;
      const bidSepLine = bidSeparatedLineRef.current;
      const askSepLine = askSeparatedLineRef.current;
      const container = chartContainerRef.current;
      const series = seriesRef.current;
      const chart = chartRef.current;
      const current = livePropsRef.current;
      const currentCandle = current.candle;

      if (!container || !series || !chart || !current.active || typeof series.priceToCoordinate !== 'function') {
        if (badge) badge.style.display = 'none';
        if (askBadge) askBadge.style.display = 'none';
        if (bidSepLine) bidSepLine.style.display = 'none';
        if (askSepLine) askSepLine.style.display = 'none';
        return;
      }

      // Work out how far the chart's right edge is from the right edge of the badge's parent box,
      // so the badge sits exactly on the price scale.
      const chartRoot = container.firstElementChild as HTMLElement | null;
      const renderedChartWidth = chartRoot?.clientWidth || container.clientWidth;
      const offsetParent = (badge?.offsetParent || askBadge?.offsetParent) as HTMLElement | null;
      const parentWidth = offsetParent?.clientWidth || container.clientWidth;
      const rightInset = Math.max(
        0,
        Math.round(parentWidth - (container.offsetLeft + renderedChartWidth)),
      );

      // Width of the right price scale, so the badge is as wide as the scale (at least the minimum
      // width).
      const scale = chart.priceScale('right') as unknown as { width?: () => number };
      const scaleWidth = typeof scale.width === 'function' ? scale.width() : BADGE_MIN_WIDTH;
      const badgeWidthNum = Math.max(BADGE_MIN_WIDTH, Math.round(scaleWidth || 0));
      const badgeWidthPx = `${badgeWidthNum}px`;
      const safeDecimals = Math.max(0, Math.min(10, Math.floor(current.displayDecimals)));
      const containerHeight = container.clientHeight || chartRoot?.clientHeight || 0;

      // Render the Bid badge first so the Ask badge can stack cleanly above Bid without ever
      // hiding behind it when the right price scale is compressed.
      let bidVisible = false;
      let bidCoordinate: number | null = null;
      let bidTop = 0;
      let bidBadgeHeight = SINGLE_ROW_HEIGHT;
      let bidColor = current.upColor;

      if (
        badge &&
        priceNode &&
        countdownNode &&
        current.visible &&
        currentCandle &&
        Number.isFinite(currentCandle.close) &&
        currentCandle.close > 0
      ) {
        const coordinate = series.priceToCoordinate(currentCandle.close);
        if (
          typeof coordinate === 'number' &&
          Number.isFinite(coordinate) &&
          (containerHeight <= 0 || (coordinate >= 0 && coordinate <= containerHeight))
        ) {
          const remainingSeconds = getChartCandleCountdownSeconds({
            candleOpenTime: currentCandle.time,
            timeframe: current.timeframe,
          });
          const countdownLabel = formatChartCandleCountdown(remainingSeconds, current.timeframe);
          const hasCountdown = countdownLabel !== null;
          const priceRowHeight = hasCountdown ? PRICE_ROW_HEIGHT : SINGLE_ROW_HEIGHT;
          bidBadgeHeight = hasCountdown
            ? PRICE_ROW_HEIGHT + COUNTDOWN_ROW_HEIGHT
            : SINGLE_ROW_HEIGHT;
          bidColor = currentCandle.close >= currentCandle.open ? current.upColor : current.downColor;
          bidCoordinate = coordinate;
          bidTop = Math.round(container.offsetTop + coordinate - priceRowHeight / 2);
          bidVisible = true;

          badge.style.display = 'flex';
          badge.style.right = `${rightInset}px`;
          badge.style.top = `${bidTop}px`;
          badge.style.width = badgeWidthPx;
          badge.style.height = `${bidBadgeHeight}px`;
          badge.style.background = bidColor;
          badge.style.color = resolveWebBadgeTextColor(bidColor);
          badge.style.boxShadow = resolveWebBadgeBoxShadow('live', bidColor, current.backgroundColor || '#0D1117');

          priceNode.style.height = `${priceRowHeight}px`;
          priceNode.style.lineHeight = `${priceRowHeight}px`;
          priceNode.textContent = currentCandle.close.toFixed(safeDecimals);

          countdownNode.style.display = hasCountdown ? 'block' : 'none';
          countdownNode.textContent = countdownLabel ?? '';
          countdownNode.style.fontSize = countdownLabel && countdownLabel.length > 11 ? '8px' : '10px';
        } else {
          badge.style.display = 'none';
        }
      } else if (badge) {
        badge.style.display = 'none';
      }

      // Render the MT5-style solid Ask price badge on the right price scale. When the scale is
      // compressed so Ask would overlap Bid, stack Ask directly above Bid (1px gap) so Ask never
      // goes behind Bid.
      const nextAskPrice = current.askPrice;
      const resolvedAskColor = current.askColor || '#EF5350';
      let askVisible = false;
      let askCoordinate: number | null = null;
      if (askBadge && askPriceNode && typeof nextAskPrice === 'number' && Number.isFinite(nextAskPrice) && nextAskPrice > 0) {
        const nextAskCoord = series.priceToCoordinate(nextAskPrice);
        if (
          typeof nextAskCoord === 'number' &&
          Number.isFinite(nextAskCoord) &&
          (containerHeight <= 0 || (nextAskCoord >= -2 && nextAskCoord <= containerHeight + 2))
        ) {
          askVisible = true;
          askCoordinate = nextAskCoord;
          const askDesiredTop = Math.round(container.offsetTop + nextAskCoord - PRICE_ROW_HEIGHT / 2);
          const rawAskTop =
            bidVisible && bidCoordinate !== null
              ? (nextAskCoord <= bidCoordinate
                ? Math.min(askDesiredTop, bidTop - PRICE_ROW_HEIGHT - 1)
                : Math.max(askDesiredTop, bidTop + bidBadgeHeight + 1))
              : askDesiredTop;
          const minAskTop = Math.round(container.offsetTop);
          const maxAskTop = containerHeight > 0
            ? Math.max(minAskTop, Math.round(container.offsetTop + containerHeight - PRICE_ROW_HEIGHT))
            : Infinity;
          const askTop = Math.max(minAskTop, Math.min(maxAskTop, rawAskTop));
          askBadge.style.display = 'flex';
          askBadge.style.right = `${rightInset}px`;
          askBadge.style.top = `${askTop}px`;
          askBadge.style.width = badgeWidthPx;
          askBadge.style.height = `${PRICE_ROW_HEIGHT}px`;
          askBadge.style.background = resolvedAskColor;
          askBadge.style.color = resolveWebBadgeTextColor(resolvedAskColor);
          askBadge.style.boxShadow = resolveWebBadgeBoxShadow('ask', resolvedAskColor, current.backgroundColor || '#0D1117');
          askPriceNode.style.height = `${PRICE_ROW_HEIGHT}px`;
          askPriceNode.style.lineHeight = `${PRICE_ROW_HEIGHT}px`;
          askPriceNode.textContent = nextAskPrice.toFixed(safeDecimals);
        } else {
          askBadge.style.display = 'none';
        }
      } else if (askBadge) {
        askBadge.style.display = 'none';
      }

      // When tight spread or price-scale compression brings Bid and Ask horizontal lines within
      // 3px of each other, paint crisp 1px separated lines with a 1px background gap across the plot.
      if (
        bidSepLine &&
        askSepLine &&
        bidVisible &&
        askVisible &&
        bidCoordinate !== null &&
        askCoordinate !== null &&
        Math.abs(bidCoordinate - askCoordinate) < 3
      ) {
        const plotWidth = Math.max(0, renderedChartWidth - badgeWidthNum);
        const baseBidY = Math.round(container.offsetTop + bidCoordinate);
        const sepAskY = askCoordinate <= bidCoordinate ? baseBidY - 2 : baseBidY + 2;
        const gapBg = current.backgroundColor || '#0D1117';
        if (plotWidth > 0) {
          bidSepLine.style.display = 'block';
          bidSepLine.style.left = `${container.offsetLeft}px`;
          bidSepLine.style.width = `${plotWidth}px`;
          bidSepLine.style.top = `${baseBidY}px`;
          bidSepLine.style.background = bidColor;
          askSepLine.style.display = 'block';
          askSepLine.style.left = `${container.offsetLeft}px`;
          askSepLine.style.width = `${plotWidth}px`;
          askSepLine.style.top = `${sepAskY}px`;
          askSepLine.style.background = resolvedAskColor;
          askSepLine.style.boxShadow = `${askCoordinate <= bidCoordinate ? '0 1px 0' : '0 -1px 0'} ${gapBg}`;
        } else {
          bidSepLine.style.display = 'none';
          askSepLine.style.display = 'none';
        }
      } else {
        if (bidSepLine) bidSepLine.style.display = 'none';
        if (askSepLine) askSepLine.style.display = 'none';
      }
    };

    // Timer that fires just after each full second of the clock, so the countdown ticks in step
    // with the real time. Each run refreshes and plans the next one.
    const scheduleNextSecond = () => {
      if (disposed) return;

      // Wait until the next full second plus a small margin, never less than 50 ms.
      const delay = Math.max(50, 1_000 - (Date.now() % 1_000) + 16);
      timerHandle = setTimeout(() => {
        timerHandle = null;
        scheduleRefreshFrame();
        scheduleNextSecond();
      }, delay);
    };

    // Make the refresh function available to the second effect.
    refreshRef.current = refresh;

    // Refresh when the user drags, swipes or scrolls the mouse wheel over the chart, and when the
    // chart box changes size. Passive listeners never block scrolling.
    const container = chartContainerRef.current;
    if (container) {
      container.addEventListener('pointermove', scheduleRefreshFrame, { passive: true });
      container.addEventListener('touchmove', scheduleRefreshFrame, { passive: true });
      container.addEventListener('wheel', scheduleRefreshFrame, { passive: true });
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(scheduleRefreshFrame);
        resizeObserver.observe(container);
      }
    }

    // Draw the badge once right away, then start the one-second timer.
    refresh();
    scheduleNextSecond();

    // Clean up when the badge goes away or the chart changes: stop the timer and the waiting
    // frame, remove every listener and stop listening to the chart.
    return () => {
      disposed = true;
      refreshRef.current = null;
      if (timerHandle !== null) clearTimeout(timerHandle);
      if (frameHandle) cancelAnimationFrame(frameHandle);
      resizeObserver?.disconnect();
      if (container) {
        container.removeEventListener('pointermove', scheduleRefreshFrame);
        container.removeEventListener('touchmove', scheduleRefreshFrame);
        container.removeEventListener('wheel', scheduleRefreshFrame);
      }

      if (subscribedChart) {
        try {
          subscribedChart.timeScale().unsubscribeVisibleLogicalRangeChange(scheduleRefreshFrame);
        } catch (_error) {
          // The chart may already have been disposed by its parent effect.
        }
      }
    };
  }, [chartContainerRef, chartRef, seriesRef]);

  // When the candle, Ask price, colors, digits, timeframe or on / off props change, refresh right
  // away instead of waiting for the next second.
  useEffect(() => {
    refreshRef.current?.();
  }, [
    active,
    askColor,
    askPrice,
    backgroundColor,
    candle?.close,
    candle?.open,
    candle?.time,
    displayDecimals,
    downColor,
    timeframe,
    upColor,
    visible,
  ]);

  // The badge HTML: live Bid (top layer) + optional Ask (directly behind Bid) placed absolutely
  // over the right price scale, hidden until the first refresh. Both ignore touches so the chart
  // below still gets them. Digits use equal widths so prices do not jump.
  return (
    <>
      <div
        ref={bidSeparatedLineRef}
        data-rtx5-role="market-bid-separated-line"
        style={{
          display: 'none',
          height: 1,
          pointerEvents: 'none',
          position: 'absolute',
          zIndex: 6,
        }}
      />
      <div
        ref={askSeparatedLineRef}
        data-rtx5-role="market-ask-separated-line"
        style={{
          display: 'none',
          height: 1,
          pointerEvents: 'none',
          position: 'absolute',
          zIndex: 6,
        }}
      />
      <div
        ref={askBadgeRef}
        data-rtx5-role="market-price-scale-ask"
        style={{
          alignItems: 'stretch',
          borderRadius: 2,
          boxSizing: 'border-box',
          color: '#FFFFFF',
          display: 'none',
          flexDirection: 'column',
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
          fontFeatureSettings: '"tnum" 1, "lnum" 1',
          fontSize: 12,
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 500,
          letterSpacing: 0,
          overflow: 'hidden',
          padding: '0 4px',
          pointerEvents: 'none',
          position: 'absolute',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          zIndex: 17,
        }}
      >
        <span ref={askPriceRef} style={{ display: 'block', fontSize: 12, textAlign: 'center' }} />
      </div>
      <div
        ref={badgeRef}
        data-rtx5-role="market-price-scale-live"
        style={{
          alignItems: 'stretch',
          borderRadius: 2,
          boxSizing: 'border-box',
          color: '#FFFFFF',
          display: 'none',
          flexDirection: 'column',
          fontFamily: "-apple-system, BlinkMacSystemFont, 'Trebuchet MS', Roboto, Ubuntu, sans-serif",
          fontFeatureSettings: '"tnum" 1, "lnum" 1',
          fontSize: 12,
          fontVariantNumeric: 'tabular-nums',
          fontWeight: 500,
          letterSpacing: 0,
          overflow: 'hidden',
          padding: '0 4px',
          pointerEvents: 'none',
          position: 'absolute',
          textAlign: 'center',
          whiteSpace: 'nowrap',
          zIndex: 18,
        }}
      >
        {/* First row: the price text. */}
        <span ref={priceRef} style={{ display: 'block', fontSize: 12, textAlign: 'center' }} />

        {/* Second row: the countdown text. */}
        <span
          ref={countdownRef}
          data-rtx5-role="candle-countdown"
          style={{
            display: 'block',
            height: COUNTDOWN_ROW_HEIGHT,
            lineHeight: `${COUNTDOWN_ROW_HEIGHT}px`,
            textAlign: 'center',
          }}
        />
      </div>
    </>
  );
});
