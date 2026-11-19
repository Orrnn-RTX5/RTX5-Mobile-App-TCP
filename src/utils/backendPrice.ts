// ============================================================================
// FILE: src/utils/backendPrice.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Formats backend market prices for visual readouts based on the magnitude
//   of the number's integer part:
//   - 1 integer digit (`|price| < 10`, e.g. EURUSD `1.1185`): 4 decimal places.
//   - 2 or more integer digits (`|price| >= 10`, e.g. XAUUSD `4122.24` or
//     BTCUSD `82535.65`): 2 decimal places.
//   Also exports `VALUE_BASED_PRICE_WEBVIEW_JS` so the Chart WebView formats
//   crosshair, OHLC, and price-line labels identically to native React Native views.
//
//   HOW IT CONNECTS TO THE UI:
//   - Directly formats Bid/Ask/OHLC price strings across Quotes rows, Chart
//     one-click Buy/Sell buttons, Order Ticket price panels, Open Position rows,
//     and Chart WebView overlays.
// ============================================================================

/**
 * Format price readouts by the received value's integer part: one digit
 * (including zero) uses four decimals; two or more digits use two decimals.
 * The sign does not count as a digit. These rules do not use symbol/scale precision;
 * Tick sizing and order validation keep their existing rules.
 */
export function formatBackendPrice(value: unknown, placeholder = '--'): string {
  let numeric: number;

  // Parse decimal or scientific-notation strings (rejecting hex like '0x10' or empty strings).
  if (typeof value === 'string') {
    const text = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return placeholder;
    numeric = Number(text);
  } else if (typeof value === 'number') {
    numeric = value;
  } else {
    // Non-string, non-number values return the UI placeholder ('--').
    return placeholder;
  }

  // Reject NaN and +/-Infinity so invalid prices never display as '0.0000'.
  if (!Number.isFinite(numeric)) return placeholder;

  // Use 4 decimal places when the integer part has 1 digit (`|numeric| < 10`), otherwise 2 decimal places.
  const decimals = Math.abs(numeric) < 10 ? 4 : 2;
  const text = numeric.toFixed(decimals);

  // Check whether `toFixed` returned scientific notation (which JS does for numbers >= 1e21).
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (!match) return text;

  // JavaScript switches to exponent notation at 1e21 even with toFixed.
  // Keep those large values readable as decimal prices too.
  const [, sign, whole, fraction = '', exponent] = match;
  const digits = whole + fraction;
  const decimalIndex = whole.length + Number(exponent);
  if (decimalIndex <= 0) return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  if (decimalIndex >= digits.length) {
    return sign + digits + '0'.repeat(decimalIndex - digits.length) + '.00';
  }

  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
}

/** Plain JavaScript for Android/iOS WebView price labels; no Hermes function serialization. */
export const VALUE_BASED_PRICE_WEBVIEW_JS = String.raw`
  function formatValueBasedPrice(value, placeholder) {
    var fallback = typeof placeholder === 'string' ? placeholder : '--';
    if (typeof value !== 'number' && typeof value !== 'string') return fallback;
    if (typeof value === 'string' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return fallback;
    var numeric = Number(value);
    if (!isFinite(numeric)) return fallback;
    var text = numeric.toFixed(Math.abs(numeric) < 10 ? 4 : 2);
    var match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
    if (!match) return text;
    var sign = match[1], whole = match[2], fraction = match[3] || '';
    var digits = whole + fraction, decimalIndex = whole.length + Number(match[4]);
    if (decimalIndex <= 0) return sign + '0.' + '0'.repeat(-decimalIndex) + digits;
    if (decimalIndex >= digits.length) return sign + digits + '0'.repeat(decimalIndex - digits.length) + '.00';
    return sign + digits.slice(0, decimalIndex) + '.' + digits.slice(decimalIndex);
  }
`;
