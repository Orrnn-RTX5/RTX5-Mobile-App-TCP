/**
 * ============================================================================
 * FILE: src/utils/pricePoint.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file resolves and formats the minimum price "point" size (e.g. `0.00001`
 * for a 5-digit forex symbol or `0.01` for a 2-digit symbol) displayed in
 * Position Details, Symbol Specification, and Trade screens.
 *
 * It strictly trusts authoritative broker metadata (`instrumentMeta.point`),
 * explicit live quote point (`liveQuote.point`), or backend-verified digits
 * (`liveQuote.digitsSource === 'backend'`), and formats tiny decimal points
 * cleanly as fixed decimal text (never scientific notation like `1e-5`) or
 * `'--'` when unavailable.
 * ============================================================================
 */

// Computes `10 ** -digits` for an integer `digits` between 0 and 12 (inclusive), or returns `undefined`.
export function derivePointFromDigits(digits: number | undefined): number | undefined {
  return typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 12
    ? Number((10 ** -digits).toFixed(digits))
    : undefined;
}

// Returns `point` only if it is a finite number strictly greater than 0; otherwise `undefined`.
const positivePoint = (point: number | undefined) =>
  typeof point === 'number' && Number.isFinite(point) && point > 0 ? point : undefined;

/** Metadata normalizes the broker's explicit point or authoritative decimal digits. */
export function resolveTradePositionPointValue({ instrumentMeta, liveQuote }: {
  instrumentMeta?: { point?: number };
  liveQuote?: { point?: number; digits?: number; digitsSource?: string };
}): number | undefined {
  // Prefer `instrumentMeta.point`, then `liveQuote.point`, then `10^-digits` if `digitsSource === 'backend'`.
  return positivePoint(instrumentMeta?.point)
    ?? positivePoint(liveQuote?.point)
    ?? (liveQuote?.digitsSource === 'backend' ? derivePointFromDigits(liveQuote.digits) : undefined);
}

// Formats a positive point size into plain decimal text for the UI (or `'--'` if missing/non-positive).
export function formatPointSize(point: number | undefined): string {
  // Return `'--'` placeholder when point is missing, zero, negative, or NaN.
  if (positivePoint(point) === undefined) return '--';
  const value = point as number;

  // Format whole-number points (e.g. `1`) directly as an integer string.
  if (Number.isInteger(value)) return String(value);

  // Choose enough decimal places (up to 20) to represent very small point sizes without scientific notation.
  const decimals = Math.min(20, Math.max(2, Math.ceil(-Math.log10(value)) + 2));

  // Strip trailing zeros and any trailing decimal point.
  const text = value.toFixed(decimals).replace(/0+$/, '').replace(/\.$/, '');

  return text === '0' ? String(value) : text;
}
