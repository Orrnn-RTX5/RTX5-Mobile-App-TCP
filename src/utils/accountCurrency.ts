// ============================================================================
// FILE: src/utils/accountCurrency.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   This file provides helper functions for parsing backend numeric amounts,
//   detecting an account's currency code (such as "USD" or "EUR") and decimal
//   scale (such as 2 digits for USD or 0 for JPY), and formatting account
//   money values cleanly for display.
//
//   HOW IT CONNECTS TO THE UI:
//   - Account summary headers, Trade screen balance/equity/margin readouts,
//     Order Ticket margin previews, and History totals use `formatAccountAmount`,
//     `resolveAccountCurrency`, and `resolveAccountCurrencyDigits` to render
//     spaced thousands (e.g., "10 000.00") and optional +/- signs on screen.
//   - `METRIC_UNAVAILABLE` provides a blank fallback string when a metric
//     should not be displayed yet in the UI.
//   - `readBackendNumber` is a pure data-parsing helper that converts raw
//     backend payload values into finite JS numbers before UI formatting.
// ============================================================================

// Empty string sentinel returned when an account metric is unavailable for UI display.
export const METRIC_UNAVAILABLE = '';

// Safely extracts a finite JavaScript number from a raw backend value (number, comma-formatted string, or `{ amount }` object).
export const readBackendNumber = (value: unknown): number | undefined => {
  // Reject null, undefined, empty strings, and booleans immediately so they never coerce to 0 or 1.
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
    return undefined;
  }

  // If already a number, return it only when finite (reject NaN and +/-Infinity).
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  // If given a string, strip surrounding whitespace and thousands commas before parsing.
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const parsed = Number(trimmed.replace(/,/g, ''));

    return Number.isFinite(parsed) ? parsed : undefined;
  }

  // If given a money envelope object like `{ amount: "123.45", currency: "USD" }`, unwrap `.amount` recursively.
  if (typeof value === 'object' && !Array.isArray(value) && 'amount' in value) {
    return readBackendNumber((value as { amount?: unknown }).amount);
  }

  // Any other value type cannot be converted to a finite number.
  return undefined;
};

// Internal helper that validates whether a candidate value is an integer decimal precision between 0 and 18.
const parseCurrencyDigitsCandidate = (value: unknown): number | null => {
  // Parse the candidate using the shared backend number reader.
  const num = readBackendNumber(value);

  // Currency fraction digits must be a whole number in the [0, 18] range.
  if (num === undefined || !Number.isInteger(num) || num < 0 || num > 18) {
    return null;
  }

  return num;
};

// Resolves a normalized uppercase currency code (e.g., "USD") from either a currency string or an account object.
export const resolveAccountCurrency = (accountOrCurrency: unknown): string => {
  // When passed a direct string, trim whitespace and uppercase it for UI badges/labels.
  if (typeof accountOrCurrency === 'string') {
    return accountOrCurrency.trim().toUpperCase();
  }

  // When passed an account object, check both `currency` and `accountCurrency` fields.
  if (accountOrCurrency && typeof accountOrCurrency === 'object') {
    const record = accountOrCurrency as Record<string, unknown>;
    const raw =
      typeof record.currency === 'string'
        ? record.currency
        : typeof record.accountCurrency === 'string'
          ? record.accountCurrency
          : '';

    return raw.trim().toUpperCase();
  }

  // Return an empty string when no currency code can be resolved.
  return '';
};

// Determines how many decimal places (digits) should be used when formatting money for an account in the UI.
export const resolveAccountCurrencyDigits = (
  accountOrCurrency: unknown,
  explicitDigits?: unknown,
): number | null => {
  // Priority 1: Use `explicitDigits` if caller passed a valid integer precision directly.
  if (explicitDigits !== undefined) {
    const direct = parseCurrencyDigitsCandidate(explicitDigits);
    if (direct !== null) {
      return direct;
    }
  }

  // Priority 2: If the first argument itself is a numeric digit count, validate and return it.
  if (typeof accountOrCurrency === 'number') {
    return parseCurrencyDigitsCandidate(accountOrCurrency);
  }

  // Priority 3: Check `currency_digits` or `currencyDigits` on the account object.
  if (accountOrCurrency && typeof accountOrCurrency === 'object') {
    const record = accountOrCurrency as Record<string, unknown>;
    const candidate = parseCurrencyDigitsCandidate(
      record.currency_digits ?? record.currencyDigits,
    );

    if (candidate !== null) {
      return candidate;
    }
  }

  // Priority 4: Fall back to ISO-4217 standard fraction digits via `Intl.NumberFormat` (e.g., USD -> 2, JPY -> 0, KWD -> 3).
  const normalizedCurrency = resolveAccountCurrency(accountOrCurrency);
  if (/^[A-Z]{3}$/.test(normalizedCurrency)) {
    try {
      const resolved = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: normalizedCurrency,
      }).resolvedOptions().maximumFractionDigits;

      if (typeof resolved === 'number' && Number.isInteger(resolved) && resolved >= 0 && resolved <= 18) {
        return resolved;
      }
    } catch {
      // Unknown 3-letter currency codes throw RangeError in Intl.NumberFormat; return null safely.
      return null;
    }
  }

  // No valid digit precision could be determined.
  return null;
};

// Formats a numeric account amount for UI display with space-grouped thousands, exact decimal places, and optional '+' sign.
export const formatAccountAmount = (
  amount: number | null | undefined,
  digits: number | null,
  showSign = false,
): string => {
  // Return an empty string for UI readouts if the amount or precision is missing/invalid.
  if (typeof amount !== 'number' || !Number.isFinite(amount) || digits === null) {
    return '';
  }

  // Treat tiny floating-point noise smaller than 10^-(digits + 2) as exact zero so "-0.00" never renders on screen.
  const threshold = Math.pow(10, -(digits + 2));
  const normalized = Math.abs(amount) < threshold ? 0 : amount;

  // Determine leading sign character ('+' when requested for positive P/L, '-' for negative, '' for zero).
  const sign = showSign && normalized > 0 ? '+' : normalized < 0 ? '-' : '';

  // Format the absolute value to the exact number of decimal places.
  const fixed = Math.abs(normalized).toFixed(digits);

  // Split into whole and fractional parts so we only insert thousand separators into the whole part.
  const [whole, fraction] = fixed.split('.');

  // Group every 3 digits of the whole number with spaces (MT5 convention: "10 000.00").
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

  // Reassemble the sign, space-grouped integer part, and optional fractional digits for the UI.
  return fraction !== undefined ? `${sign}${groupedWhole}.${fraction}` : `${sign}${groupedWhole}`;
};
