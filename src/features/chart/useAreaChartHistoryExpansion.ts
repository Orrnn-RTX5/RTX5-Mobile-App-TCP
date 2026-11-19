// =============================================================================
// FILE: useAreaChartHistoryExpansion.ts
//
// React hook that loads a bit more price history when the chart is shown as an "Area" chart. An
// Area chart is a filled line of closing prices. It works as an overview, so it needs more candles
// than a normal candle chart (a candle is one bar for one time step, such as one hour). The chart
// first draws quickly with a small amount of history. This hook then asks for older candles at
// most twice for the same chart, until the target number of candles is reached. Main pieces: the
// input type, the attempt limit, and the hook itself, which returns the number of candles the Area
// chart wants to show. The target number per timeframe comes from areaChartHistoryPolicy.ts. The
// caller passes a "paginate" function that loads one more page of older candles. Used by
// ChartScreen and LiveChartPreview (both native and web versions).
// =============================================================================

// React hooks, symbol and timeframe clean-up helpers, and the Area chart candle target.
import { useEffect, useMemo, useRef } from 'react';
import { normalizeSymbol } from '../../domain/symbols';
import { normalizeTimeframeStrict } from '../../domain/candles/core/timeframeUtils';
import { resolveAreaChartVisibleBarTarget } from './areaChartHistoryPolicy';

// What the hook needs:
// - active: the chart is on screen and running
// - chartType: the chart type the user picked ('area', 'candles', ...)
// - symbol, timeframe and cacheScopeKey (which broker data area) of the chart
// - candleCount: how many candles are loaded now
// - hasHistoryCandles / historyLoading: history has arrived / a load is running
// - paginate: loads one more page of older candles
// - renderLimit: an optional cap on how many candles the chart may draw
type UseAreaChartHistoryExpansionInput = Readonly<{
  active: boolean;
  chartType: string;
  symbol: string;
  timeframe: string;
  cacheScopeKey: string;
  candleCount: number;
  hasHistoryCandles: boolean;
  historyLoading: boolean;
  paginate: () => void;
  renderLimit?: number | null;
}>;

// Ask for more history at most twice for the same chart.
const MAX_AREA_HISTORY_EXPANSION_ATTEMPTS = 2;

// Loads extra older candles for an Area chart until it has its target number, with at most two
// tries per symbol / timeframe / broker. Returns the target number of candles to show.
/**
 * Expands an untouched Area context once, after its lightweight first history
 * paint. paginate() always prepends exact backend candles and is already
 * bounded/deduplicated by the shared candle engine (and public-demo query).
 */
export function useAreaChartHistoryExpansion(
  input: UseAreaChartHistoryExpansionInput,
): number {
  // How many candles the Area chart should show for this timeframe (never above the draw cap).
  // useMemo remembers it and only recalculates when the timeframe or cap changes.
  const visibleBarTarget = useMemo(
    () => resolveAreaChartVisibleBarTarget(input.timeframe, input.renderLimit),
    [input.renderLimit, input.timeframe],
  );

  // useRef is a box that keeps a value between redraws without causing a redraw. It remembers for
  // which chart we asked, how many times, and how many candles there were then.
  const expansionAttemptRef = useRef({
    contextKey: '',
    attempts: 0,
    candleCount: -1,
  });

  // useEffect runs after the screen is drawn and again when the listed values change.
  useEffect(() => {
    // The chart is hidden or is not an Area chart: forget past tries and do nothing.
    if (!input.active || input.chartType !== 'area') {
      expansionAttemptRef.current = {
        contextKey: '',
        attempts: 0,
        candleCount: -1,
      };

      return;
    }

    // Wait while a load is running or before the first history arrived; stop when there are
    // already enough candles.
    if (
      input.historyLoading
      || !input.hasHistoryCandles
      || input.candleCount >= visibleBarTarget
    ) {
      return;
    }

    // Clean up the symbol and timeframe; stop if either is not usable.
    const symbol = normalizeSymbol(input.symbol);
    const timeframe = normalizeTimeframeStrict(input.timeframe);
    if (!symbol || !timeframe) {
      return;
    }

    // A key for this exact chart: broker data area, symbol, timeframe and target.
    const contextKey = [
      input.cacheScopeKey,
      symbol,
      timeframe,
      visibleBarTarget,
    ].join(':');

    // Continue the count for the same chart, or start fresh for a new one.
    const previousAttempt = expansionAttemptRef.current;
    const nextAttempt = previousAttempt.contextKey === contextKey
      ? previousAttempt
      : { contextKey, attempts: 0, candleCount: -1 };

    // Stop after two tries, or when the last try did not bring more candles (no more history).
    if (
      nextAttempt.attempts >= MAX_AREA_HISTORY_EXPANSION_ATTEMPTS
      || input.candleCount <= nextAttempt.candleCount
    ) {
      return;
    }

    // Remember this try, then ask for one more page of older candles.
    // The first call may only reveal deeper retained cache. Permit one second
    // call if that reveal increased the candle count but still missed the
    // target; it can then fetch the established 500-candle network page.
    expansionAttemptRef.current = {
      contextKey,
      attempts: nextAttempt.attempts + 1,
      candleCount: input.candleCount,
    };

    input.paginate();

  // Run again when any of these inputs change (for example new candles arrived).
  }, [
    input.active,
    input.cacheScopeKey,
    input.candleCount,
    input.chartType,
    input.hasHistoryCandles,
    input.historyLoading,
    input.paginate,
    input.symbol,
    input.timeframe,
    visibleBarTarget,
  ]);

  // Give the target number of candles to the chart.
  return visibleBarTarget;
}
