/**
 * ============================================================================
 * FILE: src/utils/pricePrecision.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides utility functions to normalize and infer the number of
 * decimal places (`0` to `8`, `MAX_PRICE_DECIMALS`) for instrument prices and
 * tick steps:
 *   - `normalizePriceDigits(value)`: Clamps an explicit `digits` field to `0..8`.
 *   - `resolveDecimalsFromPriceValue(value)`: Counts the decimal places in a
 *     price string or non-integer number (including scientific notation like `1e-5`).
 *   - `resolveDecimalsFromPriceStep(value)`: Counts the decimal places in a
 *     positive tick/point step size (e.g., `0.00001` -> `5`).
 *
 * UI NOTE:
 * Indirectly controls how many decimal digits are shown for prices on the
 * Quotes, Chart, Order Ticket, and Trade screens when formatting prices.
 * ============================================================================
 */

// Maximum number of decimal places supported for price display across the app.
export const MAX_PRICE_DECIMALS = 8;

// Converts a number or non-empty numeric string into a finite number, or returns `undefined`.
const toFiniteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  return undefined;
};

// Floors `value` to an integer and clamps it between `0` and `MAX_PRICE_DECIMALS` (8).
const clampPriceDecimals = (value: number): number =>
  Math.min(Math.max(Math.floor(value), 0), MAX_PRICE_DECIMALS);

// Parses an explicit `digits` value and clamps it to `0..8`, returning `undefined` if invalid.
export const normalizePriceDigits = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);
  return parsed === undefined ? undefined : clampPriceDecimals(parsed);
};

// Counts how many decimal places are present in a numeric string (handling scientific notation `e`).
const countDecimalPlacesFromText = (value: string): number | undefined => {
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }

  // Split optional scientific notation exponent (`1.23e-5` -> `['1.23', '-5']`).
  const exponentParts = normalized.split('e');
  if (exponentParts.length > 2) {
    return undefined;
  }

  // Parse the exponent integer (or 0 when not in scientific notation).
  const exponent = exponentParts.length === 2 ? Number(exponentParts[1]) : 0;
  if (!Number.isFinite(exponent)) {
    return undefined;
  }

  // Strip any leading `+` or `-` sign from the mantissa and validate its digits/dot syntax.
  const mantissa = exponentParts[0].replace(/^[+-]/, '');
  if (!/^(?:\d+\.?\d*|\.\d+)$/.test(mantissa)) {
    return undefined;
  }

  // Count how many characters appear after the decimal point in the mantissa.
  const decimalIndex = mantissa.indexOf('.');
  const decimalPlaces =
    decimalIndex >= 0
      ? mantissa.slice(decimalIndex + 1).length
      : 0;

  // Combine mantissa decimals with the scientific exponent and clamp to `0..8`.
  return clampPriceDecimals(decimalPlaces - exponent);
};

// Infers decimal precision from a raw price string or non-integer price number.
export const resolveDecimalsFromPriceValue = (value: unknown): number | undefined => {
  // If given a string, count its explicit decimal places (preserving trailing zeros).
  if (typeof value === 'string') {
    return countDecimalPlacesFromText(value);
  }

  // If given a number, ignore integers (since trailing zeros like `1.00` are lost in JS numbers).
  const parsed = toFiniteNumber(value);
  if (parsed === undefined || Number.isInteger(parsed)) {
    return undefined;
  }

  return countDecimalPlacesFromText(String(parsed));
};

// Infers decimal precision from a positive price step/tick size (e.g. `0.0001` -> `4`, `1` -> `0`).
export const resolveDecimalsFromPriceStep = (value: unknown): number | undefined => {
  const parsed = toFiniteNumber(value);

  // Step size must be a positive finite number.
  if (parsed === undefined || parsed <= 0) {
    return undefined;
  }

  // Prefer the original string representation if provided, falling back to `String(parsed)`.
  const sourceText = typeof value === 'string' ? value : String(parsed);

  return countDecimalPlacesFromText(sourceText) ?? countDecimalPlacesFromText(String(parsed));
};
