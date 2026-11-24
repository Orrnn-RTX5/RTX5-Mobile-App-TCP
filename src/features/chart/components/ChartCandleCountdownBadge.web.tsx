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
// up / down colors and the timeframe (M1, H1, ...).
type Props = Readonly<{
  active?: boolean;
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
export const ChartCandleCountdownBadge = React.memo(function ChartCandleCountdownBadge({
  active = true,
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

  // Holds the refresh function made inside the effect below, so the second effect can call it.
  const refreshRef = useRef<(() => void) | null>(null);

  // The latest prop values. They are copied in on every redraw (just below), so the timer does not
  // need to restart when a prop changes.
  const livePropsRef = useRef<LiveProps>({
    active,
    candle,
    displayDecimals,
    downColor,
    timeframe,
    upColor,
    visible,
  });

  livePropsRef.current = {
    active,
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
      const container = chartContainerRef.current;
      const series = seriesRef.current;
      const chart = chartRef.current;
      const current = livePropsRef.current;
      const currentCandle = current.candle;

      // Hide the badge when anything is missing: the chart is not ready, the badge is turned off,
      // there is no candle yet, the price is not a real positive number, or the series cannot
      // place prices.
      if (
        !badge ||
        !priceNode ||
        !countdownNode ||
        !container ||
        !series ||
        !chart ||
        !current.active ||
        !current.visible ||
        !currentCandle ||
        !Number.isFinite(currentCandle.close) ||
        currentCandle.close <= 0 ||
        typeof series.priceToCoordinate !== 'function'
      ) {
        if (badge) badge.style.display = 'none';
        return;
      }

      // Screen height (in pixels) of the last price on the chart.
      const coordinate = series.priceToCoordinate(currentCandle.close);

      // The price is outside what the chart can place (for example scrolled far away): hide the
      // badge.
      if (typeof coordinate !== 'number' || !Number.isFinite(coordinate)) {
        badge.style.display = 'none';
        return;
      }

      // Seconds left until the current candle closes, then the same as display text (for example
      // 04:12). There is no text for timeframes that have no countdown.
      const remainingSeconds = getChartCandleCountdownSeconds({
        candleOpenTime: currentCandle.time,
        timeframe: current.timeframe,
      });

      const countdownLabel = formatChartCandleCountdown(remainingSeconds, current.timeframe);

      // With a countdown the badge has two rows (price + time), without it one taller row.
      const hasCountdown = countdownLabel !== null;
      const priceRowHeight = hasCountdown ? PRICE_ROW_HEIGHT : SINGLE_ROW_HEIGHT;
      const badgeHeight = hasCountdown
        ? PRICE_ROW_HEIGHT + COUNTDOWN_ROW_HEIGHT
        : SINGLE_ROW_HEIGHT;

      // Work out how far the chart's right edge is from the right edge of the badge's parent box,
      // so the badge sits exactly on the price scale.
      const chartRoot = container.firstElementChild as HTMLElement | null;
      const renderedChartWidth = chartRoot?.clientWidth || container.clientWidth;
      const offsetParent = badge.offsetParent as HTMLElement | null;
      const parentWidth = offsetParent?.clientWidth || container.clientWidth;
      const rightInset = Math.max(
        0,
        Math.round(parentWidth - (container.offsetLeft + renderedChartWidth)),
      );

      // Width of the right price scale, so the badge is as wide as the scale (at least the minimum
      // width).
      const scale = chart.priceScale('right') as unknown as { width?: () => number };
      const scaleWidth = typeof scale.width === 'function' ? scale.width() : BADGE_MIN_WIDTH;

      // Green when the candle is up (close at or above open), red when it is down.
      const color = currentCandle.close >= currentCandle.open ? current.upColor : current.downColor;

      // Keep the number of digits between 0 and 10.
      const safeDecimals = Math.max(0, Math.min(10, Math.floor(current.displayDecimals)));

      // Show the badge and set its place, size and color. The price row is centered on the price
      // line.
      badge.style.display = 'flex';
      badge.style.right = `${rightInset}px`;
      badge.style.top = `${Math.round(container.offsetTop + coordinate - priceRowHeight / 2)}px`;
      badge.style.width = `${Math.max(BADGE_MIN_WIDTH, Math.round(scaleWidth || 0))}px`;
      badge.style.height = `${badgeHeight}px`;
      badge.style.background = color;

      // Write the price text with the instrument's exact broker decimals.
      priceNode.style.height = `${priceRowHeight}px`;
      priceNode.style.lineHeight = `${priceRowHeight}px`;
      priceNode.textContent = currentCandle.close.toFixed(safeDecimals);

      // Write the time left, or hide that row. Long labels (with days) use a smaller font.
      countdownNode.style.display = hasCountdown ? 'block' : 'none';
      countdownNode.textContent = countdownLabel ?? '';
      countdownNode.style.fontSize = countdownLabel && countdownLabel.length > 11 ? '8px' : '10px';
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

  // When the candle, colors, digits, timeframe or on / off props change, refresh right away
  // instead of waiting for the next second.
  useEffect(() => {
    refreshRef.current?.();
  }, [active, candle?.close, candle?.open, candle?.time, displayDecimals, downColor, timeframe, upColor, visible]);

  // The badge HTML: a box placed absolutely over the chart, hidden until the first refresh. It
  // ignores touches so the chart below still gets them. Digits use equal widths so the price does
  // not jump.
  return (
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
        textAlign: 'right',
        whiteSpace: 'nowrap',
        zIndex: 14,
      }}
    >
      {/* First row: the price text. */}
      <span ref={priceRef} style={{ display: 'block', fontSize: 12 }} />

      {/* Second row: the countdown text. */}
      <span
        ref={countdownRef}
        data-rtx5-role="candle-countdown"
        style={{ display: 'block', height: COUNTDOWN_ROW_HEIGHT, lineHeight: `${COUNTDOWN_ROW_HEIGHT}px` }}
      />
    </div>
  );
});
