// =============================================================================
// FILE: chartPricePrecision.ts
//
// What this file does:
// Decides how many decimals the chart shows for prices (for example 5 for EURUSD, 2 for XAUUSD).
// The number can come from several places: the symbol details (digits, point size, tick size), the
// live quote, or the prices themselves. This file tries them in a fixed order and returns the
// first usable answer, or 2 when nothing is known.
//
// Some servers send far too many digits in the symbol details (8 or more) while the real prices
// have only a few decimals. In that case the decimals seen in real prices win.
//
// Main pieces, in order:
// 1. Small wrappers around the shared price precision helpers.
// 2. inferChartPriceDecimalsFromValues: the most decimals seen in a list of prices.
// 3. reconcileMetadataDecimalsWithObservedPrices: the "too many digits" fix described above.
// 4. resolveChartDisplayDecimals: the full decision.
// =============================================================================

// Shared helpers: clean a digits value, count decimals of a price, and count decimals of a step.
import {
  normalizePriceDigits,
  resolveDecimalsFromPriceValue,
  resolveDecimalsFromPriceStep,
} from '../../utils/pricePrecision';

// Decimals used when nothing is known.
const DEFAULT_CHART_DISPLAY_DECIMALS = 2;

// Symbol details with 8 or more decimals, more than 2 above what the prices show, are treated as
// too precise.
const OVER_PRECISE_METADATA_DECIMALS = 8;
const OVER_PRECISE_DECIMAL_GAP = 2;

/**
 * Everything that can tell the decimals: the symbol details (digits, point, tick size), the live
 * quote (digits, whether those digits came from the server, point, tick size, bid, ask and last
 * price) and candle prices. Point and tick size are the smallest price steps.
 */
export type ChartDisplayDecimalInput = {
  instrumentDigits?: unknown;
  instrumentPoint?: unknown;
  instrumentTickSize?: unknown;
  liveQuoteDigits?: unknown;
  liveQuoteDigitsFromBackend?: boolean;
  liveQuotePoint?: unknown;
  liveQuoteTickSize?: unknown;
  liveQuoteBid?: unknown;
  liveQuoteAsk?: unknown;
  liveQuoteLast?: unknown;
  candlePrices?: unknown[];
};

/**
 * Reads a digits value; undefined when it is not usable.
 */
export const normalizeChartDisplayDecimals = (digits: unknown): number | undefined => {
  return normalizePriceDigits(digits);
};

/**
 * Number of decimals of a price step (0.001 gives 3); undefined when not usable.
 */
export const normalizeChartPriceStepDecimals = (step: unknown): number | undefined => {
  return resolveDecimalsFromPriceStep(step);
};

/**
 * The largest number of decimals seen in the given prices; undefined when none can be read.
 */
export const inferChartPriceDecimalsFromValues = (values: unknown[]): number | undefined => {
  const inferred = values
    .map((value) => resolveDecimalsFromPriceValue(value))
    .filter((value): value is number => value !== undefined);

  return inferred.length > 0 ? Math.max(...inferred) : undefined;
};

// Returns the decimals from the symbol details, unless they look far too precise compared with
// real prices.
const reconcileMetadataDecimalsWithObservedPrices = (
  metadataDecimals: number | undefined,
  observedPriceDecimals: number | undefined,
): number | undefined => {
  // No value from the details: nothing to check.
  if (metadataDecimals === undefined) {
    return undefined;
  }

  // Prices show at least 2 decimals, the details say 8 or more, and the gap is more than 2:
  // trust the prices.
  if (
    observedPriceDecimals !== undefined &&
    observedPriceDecimals >= DEFAULT_CHART_DISPLAY_DECIMALS &&
    metadataDecimals >= OVER_PRECISE_METADATA_DECIMALS &&
    metadataDecimals - observedPriceDecimals > OVER_PRECISE_DECIMAL_GAP
  ) {
    return observedPriceDecimals;
  }

  return metadataDecimals;
};

/**
 * Picks the number of price decimals for the chart. Order of trust: symbol digits, symbol point,
 * symbol tick size, quote digits (only when they came from the server), quote point, quote tick
 * size, decimals seen in prices, quote digits of any origin, and finally 2.
 */
export const resolveChartDisplayDecimals = ({
  instrumentDigits,
  instrumentPoint,
  instrumentTickSize,
  liveQuoteDigits,
  liveQuoteDigitsFromBackend = false,
  liveQuotePoint,
  liveQuoteTickSize,
  liveQuoteBid,
  liveQuoteAsk,
  liveQuoteLast,
  candlePrices = [],
}: ChartDisplayDecimalInput): number => {
  // Decimals seen in the live bid, ask, last price and the candle prices.
  const inferredPriceDecimals = inferChartPriceDecimalsFromValues([
    liveQuoteBid,
    liveQuoteAsk,
    liveQuoteLast,
    ...candlePrices,
  ]);

  // First choice: the digits from the symbol details.
  const instrumentDecimals = reconcileMetadataDecimalsWithObservedPrices(
    normalizeChartDisplayDecimals(instrumentDigits),
    inferredPriceDecimals,
  );

  if (instrumentDecimals !== undefined) {
    return instrumentDecimals;
  }

  // Next: the point size from the symbol details.
  const instrumentPointDecimals = reconcileMetadataDecimalsWithObservedPrices(
    normalizeChartPriceStepDecimals(instrumentPoint),
    inferredPriceDecimals,
  );

  if (instrumentPointDecimals !== undefined) {
    return instrumentPointDecimals;
  }

  // Next: the tick size from the symbol details.
  const instrumentTickSizeDecimals = reconcileMetadataDecimalsWithObservedPrices(
    normalizeChartPriceStepDecimals(instrumentTickSize),
    inferredPriceDecimals,
  );

  if (instrumentTickSizeDecimals !== undefined) {
    return instrumentTickSizeDecimals;
  }

  // Next: the digits in the live quote, but only when the server sent them (not an app guess).
  if (liveQuoteDigitsFromBackend) {
    const liveQuoteDecimals = reconcileMetadataDecimalsWithObservedPrices(
      normalizeChartDisplayDecimals(liveQuoteDigits),
      inferredPriceDecimals,
    );

    if (liveQuoteDecimals !== undefined) {
      return liveQuoteDecimals;
    }
  }

  // Next: the point size in the live quote.
  const liveQuotePointDecimals = reconcileMetadataDecimalsWithObservedPrices(
    normalizeChartPriceStepDecimals(liveQuotePoint),
    inferredPriceDecimals,
  );

  if (liveQuotePointDecimals !== undefined) {
    return liveQuotePointDecimals;
  }

  // Next: the tick size in the live quote.
  const liveQuoteTickSizeDecimals = reconcileMetadataDecimalsWithObservedPrices(
    normalizeChartPriceStepDecimals(liveQuoteTickSize),
    inferredPriceDecimals,
  );

  if (liveQuoteTickSizeDecimals !== undefined) {
    return liveQuoteTickSizeDecimals;
  }

  // No details at all: use the decimals seen in real prices.
  if (inferredPriceDecimals !== undefined) {
    return inferredPriceDecimals;
  }

  // No prices either: use the quote digits even if the app guessed them.
  const liveQuoteFallbackDecimals = normalizeChartDisplayDecimals(liveQuoteDigits);
  if (liveQuoteFallbackDecimals !== undefined) {
    return liveQuoteFallbackDecimals;
  }

  // Nothing known: 2 decimals.
  return DEFAULT_CHART_DISPLAY_DECIMALS;
};
