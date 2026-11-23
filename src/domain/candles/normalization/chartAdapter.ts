// ============================================================================
// FILE: src/domain/candles/normalization/chartAdapter.ts
// WHAT THIS FILE DOES:
//   Sanitizes and adapts domain `Candle` arrays into the exact data structures
//   consumed by the chart rendering layer (`sanitizeCandlesForChart`,
//   `hasOnlyRepeatedFlatCandles`, `convertCandlesForChart`,
//   `convertCandlesToLinePoints`).
//
// WHAT THIS DOES IN THE UI:
//   - Clamps post-session candles at `closedMarketSessionClose` and prunes
//     synthetic flat after-hours/weekend tail bars (`pruneSyntheticFlatLiveTail`)
//     so the Chart screen (`ChartScreen.native.tsx` / `ChartScreen.web.tsx`)
//     displays the true final market session candles instead of a flat line of
//     frozen weekend/closed-market ticks.
//   - Detects when an initial 120-bar viewport window consists entirely of
//     frozen flat bars (`hasOnlyRepeatedFlatCandles`) so the chart automatically
//     backfills older history to show real price movement on screen.
//   - Converts sanitized candles into `ChartCandle[]` (Candlestick / Hollow /
//     Heikin-Ashi modes) and `ChartLinePoint[]` (Line / Area / Baseline modes).
// ============================================================================

// Import the canonical `Candle` type.
import type { Candle } from '../core/candleTypes';

// Import the single-candle geometric validator.
import { validateCandle } from '../core/candleValidator';

// Import the deduplicating chronological sort helper.
import { sortAndDedupeCandles } from '../series/candleSeriesMerger';

// Internal candle intersection type exposing optional live/history provenance metadata.
type CandleWithLiveMetadata = Candle & {
  source?: 'history' | 'live_candle';
  closed?: boolean;
};

// UI: Clean OHLCV candle structure passed to the Chart WebView for Candlestick rendering.
export type ChartCandle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  tickVolume?: number;
  realVolume?: number;
  closed?: boolean;
};

// UI: Single `{ time, value }` point passed to the Chart WebView for Line and Area chart rendering.
export type ChartLinePoint = {
  time: number;
  value: number;
};

// Options controlling how `sanitizeCandlesForChart` filters closed-market and synthetic tail bars.
export type SanitizeCandlesForChartOptions = {
  // Optional timeframe code (e.g., `'M1'`, `'D1'`).
  timeframe?: string;

  // UI: When true, removes trailing synthetic flat live bars and frozen closed-market REST suffixes.
  pruneSyntheticFlatLiveTail?: boolean;

  // UI: Exclusive Unix-seconds timestamp of the last market session close used to clamp post-close bars.
  closedMarketSessionClose?: number | null;
};

// Compares two floating-point prices within a scaled machine-epsilon tolerance (`16 * Number.EPSILON * scale`).
const arePricesEqual = (left: number, right: number): boolean => {
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= Number.EPSILON * scale * 16;
};

// Returns `true` if a candle has zero price range (`open ≈ high ≈ low ≈ close`).
const isFlatCandle = (candle: Candle): boolean =>
  arePricesEqual(candle.open, candle.high) &&
  arePricesEqual(candle.high, candle.low) &&
  arePricesEqual(candle.low, candle.close);

// Returns `true` if `candle` is an unclosed `'live_candle'` with `volume <= 1` that is completely flat at `previous.close`.
const isSyntheticFlatLiveTailCandle = (
  candle: CandleWithLiveMetadata,
  previous: Candle | undefined,
): boolean => {
  // Require a predecessor candle and an unclosed `'live_candle'` source.
  if (!previous || candle.source !== 'live_candle' || candle.closed === true) {
    return false;
  }

  // Treat flat live bars with at most 1 tick of volume at the exact prior close price as synthetic heartbeat tails.
  const volume = Number.isFinite(candle.volume) ? candle.volume : 0;

  return (
    volume <= 1 &&
    isFlatCandle(candle) &&
    arePricesEqual(previous.close, candle.close)
  );
};

// Walks backward from the end of `candles` to find the start index of a contiguous trailing run of identical flat bars.
const getRepeatedFlatTailStartIndex = <TCandle extends Candle>(candles: readonly TCandle[]): number => {
  const terminalCandle = candles[candles.length - 1];

  // If the series is empty or the final bar is not flat, the trailing flat run has length 0 (starts at `candles.length`).
  if (!terminalCandle || !isFlatCandle(terminalCandle)) {
    return candles.length;
  }

  // Scan backward while each preceding candle is flat at the exact same price as `terminalCandle`.
  let repeatedFlatTailStart = candles.length - 1;
  for (let index = candles.length - 2; index >= 0; index -= 1) {
    const candidate = candles[index];
    if (
      !isFlatCandle(candidate) ||
      !arePricesEqual(candidate.open, terminalCandle.open) ||
      !arePricesEqual(candidate.high, terminalCandle.high) ||
      !arePricesEqual(candidate.low, terminalCandle.low) ||
      !arePricesEqual(candidate.close, terminalCandle.close)
    ) {
      break;
    }

    repeatedFlatTailStart = index;
  }

  return repeatedFlatTailStart;
};

// UI: Returns `true` when the entire series (of at least 3 valid bars) consists of identical flat candles, signaling the chart to fetch older closed-market history.
export const hasOnlyRepeatedFlatCandles = (candles: readonly Candle[]): boolean => {
  const normalized = sortAndDedupeCandles(candles).filter(validateCandle);
  return normalized.length >= 3 && getRepeatedFlatTailStartIndex(normalized) === 0;
};

// Removes trailing frozen-price REST suffixes (`>= 3` flat bars after a real predecessor) and trailing synthetic flat live candles.
const pruneSyntheticFlatLiveTail = <TCandle extends Candle>(
  candles: TCandle[],
  allowRepeatedHistoryFallback: boolean,
): TCandle[] => {
  // Some closed-market REST feeds keep publishing frozen-price history rows
  // with non-zero synthetic volume. Once at least three identical flat bars
  // form the terminal suffix, the suffix is not price-forming market history.
  // Keep shorter flat endings because they can be legitimate illiquid bars.
  const repeatedFlatTailStart = allowRepeatedHistoryFallback
    ? getRepeatedFlatTailStartIndex(candles)
    : candles.length;

  const repeatedFlatTailLength = candles.length - repeatedFlatTailStart;

  // Only slice off the repeated flat suffix if there is at least one genuine predecessor bar (`repeatedFlatTailStart > 0`) and at least 3 flat bars.
  const withoutRepeatedFlatTail =
    allowRepeatedHistoryFallback && repeatedFlatTailStart > 0 && repeatedFlatTailLength >= 3
      ? candles.slice(0, repeatedFlatTailStart)
      : candles;

  // Walk backward from the end of `withoutRepeatedFlatTail` to strip any remaining synthetic flat `'live_candle'` bars.
  let firstSyntheticTailIndex = withoutRepeatedFlatTail.length;

  for (let index = withoutRepeatedFlatTail.length - 1; index > 0; index -= 1) {
    const candle = withoutRepeatedFlatTail[index] as CandleWithLiveMetadata;
    const previous = withoutRepeatedFlatTail[index - 1];
    if (!isSyntheticFlatLiveTailCandle(candle, previous)) {
      break;
    }

    firstSyntheticTailIndex = index;
  }

  return firstSyntheticTailIndex === withoutRepeatedFlatTail.length
    ? withoutRepeatedFlatTail
    : withoutRepeatedFlatTail.slice(0, firstSyntheticTailIndex);
};

// Clamps `candles` to bars strictly before the exclusive `sessionClose` timestamp, failing open if `sessionClose` is invalid or older than the entire series.
const clampCandlesToClosedMarketSession = <TCandle extends Candle>(
  candles: TCandle[],
  _timeframe: string | undefined,
  sessionClose: number | null | undefined,
): { candles: TCandle[]; usedAuthoritativeBoundary: boolean } => {
  // If no valid positive `sessionClose` timestamp was supplied, return `candles` untouched.
  if (typeof sessionClose !== 'number' || !Number.isFinite(sessionClose) || sessionClose <= 0) {
    return { candles, usedAuthoritativeBoundary: false };
  }

  // Session close is an exclusive backend timestamp. Comparing candle starts
  // directly avoids assuming UTC-midnight D1/W1/MN alignment for every broker.
  const firstPostCloseIndex = candles.findIndex((candle) => candle.time >= sessionClose);

  // A close timestamp older than the whole visible series is stale for this
  // payload. Fail open instead of blanking the chart on a bad status response.
  if (firstPostCloseIndex === 0) {
    return { candles, usedAuthoritativeBoundary: false };
  }

  return {
    candles: firstPostCloseIndex < 0 ? candles : candles.slice(0, firstPostCloseIndex),
    usedAuthoritativeBoundary: candles.length > 0,
  };
};

// UI: Sorts, deduplicates, validates, clamps to closed-market session boundaries, and prunes synthetic flat tails before rendering on the Chart screen.
export const sanitizeCandlesForChart = (
  candles: readonly Candle[],
  options: SanitizeCandlesForChartOptions = {},
): Candle[] => {
  // Sort chronologically, deduplicate by timestamp, and keep only geometrically valid candles.
  const normalized = sortAndDedupeCandles(candles).filter(validateCandle);

  // Clamp any bars at or after `options.closedMarketSessionClose`.
  const sessionClamp = clampCandlesToClosedMarketSession(
    normalized,
    options.timeframe,
    options.closedMarketSessionClose,
  );

  // Optionally prune synthetic flat live tails (and repeated flat history suffixes when no authoritative session boundary was applied).
  return options.pruneSyntheticFlatLiveTail
    ? pruneSyntheticFlatLiveTail(
        sessionClamp.candles,

        // Repeated flat history is only a conservative missing-boundary repair.
        // A real session boundary is stronger evidence and must preserve valid
        // in-session flat bars (common on illiquid stocks/commodities).
        !sessionClamp.usedAuthoritativeBoundary,
      )
    : sessionClamp.candles;
};

// UI: Converts a `Candle[]` series into sanitized `ChartCandle[]` objects for Candlestick chart rendering.
export const convertCandlesForChart = (candles: readonly Candle[]): ChartCandle[] =>
  sanitizeCandlesForChart(candles).map((candle) => ({
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume ?? 0,
    ...(typeof candle.tickVolume === 'number' && Number.isFinite(candle.tickVolume)
      ? { tickVolume: candle.tickVolume }
      : {}),
    ...(typeof candle.realVolume === 'number' && Number.isFinite(candle.realVolume)
      ? { realVolume: candle.realVolume }
      : {}),
    ...(typeof candle.closed === 'boolean' ? { closed: candle.closed } : {}),
  }));

// UI: Projects a sanitized `Candle[]` series into `{ time, value: close }` points for Line and Area chart rendering.
export const convertCandlesToLinePoints = (candles: readonly Candle[]): ChartLinePoint[] =>
  sanitizeCandlesForChart(candles).map((candle) => ({
    time: candle.time,
    value: candle.close,
  }));
