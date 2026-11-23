// ============================================================================
// FILE: src/utils/backendPrice.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Formats backend/LP market prices preserving exact backend decimal precision:
//   - When explicit instrument `digits` (0..10) are supplied (e.g. EURUSD 5,
//     USDJPY 3, XAUUSD 2, BTCUSD 2), renders exact `toFixed(digits)` including
//     trailing zeros.
//   - When `digits` are omitted, preserves the exact decimal digits sent by the
//     backend/LP while stripping IEEE-754 floating-point noise (e.g.
//     `1.1184800000000001` -> `'1.11848'`, `158.23899999999998` -> `'158.239'`,
//     `'1.10540'` -> `'1.10540'`).
//   Also exports `VALUE_BASED_PRICE_WEBVIEW_JS` so the Chart WebView formats
//   crosshair, OHLC, and price-line labels identically to native React Native views.
// ============================================================================

const PLAIN_DECIMAL_REGEX = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/;

function expandExponentialDecimal(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (!match) return text;
  const [, sign, whole, fraction = '', exponent] = match;
  const digits = whole + fraction;
  const decimalIndex = whole.length + Number(exponent);
  if (decimalIndex <= 0) {
    return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  }
  if (decimalIndex >= digits.length) {
    return sign + digits + '0'.repeat(decimalIndex - digits.length);
  }
  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
}

function formatFixedPrice(numeric: number, decimals: number): string {
  const text = numeric.toFixed(decimals);
  const match = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (!match) return text;

  const [, sign, whole, fraction = '', exponent] = match;
  const digits = whole + fraction;
  const decimalIndex = whole.length + Number(exponent);
  if (decimalIndex <= 0) return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  if (decimalIndex >= digits.length) {
    const intPart = sign + digits + '0'.repeat(decimalIndex - digits.length);
    return decimals > 0 ? `${intPart}.${'0'.repeat(decimals)}` : intPart;
  }

  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
}

/**
 * Format price readouts preserving backend/LP precision.
 * - Pass `digits` (0..10) to display exact fixed instrument decimals (including trailing zeros).
 * - Omit `digits` to preserve the exact clean backend/LP value without IEEE-754 noise.
 * Open-trade P/L formatting stays strictly 2-decimal in `livePositionMetrics.ts` / `format.ts`.
 */
export function formatBackendPrice(
  value: unknown,
  placeholder = '--',
  digits?: number,
): string {
  let numeric: number;
  let trimmedText: string | null = null;

  if (typeof value === 'string') {
    const text = value.trim();
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return placeholder;
    trimmedText = text;
    numeric = Number(text);
  } else if (typeof value === 'number') {
    numeric = value;
  } else {
    return placeholder;
  }

  if (!Number.isFinite(numeric)) return placeholder;
  const safeNumeric = Object.is(numeric, -0) ? 0 : numeric;

  // Explicit broker/instrument digits: render exact fixed decimals (including trailing zeros).
  if (typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 10) {
    return formatFixedPrice(safeNumeric, digits);
  }

  // Raw decimal string from backend/LP: preserve its exact fractional digits & trailing zeros.
  if (trimmedText !== null) {
    const plain = PLAIN_DECIMAL_REGEX.exec(trimmedText);
    if (plain) {
      const sign = plain[1] === '-' && safeNumeric !== 0 ? '-' : '';
      const rawInt = plain[2] ?? '0';
      const cleanedInt = rawInt.replace(/^0+(?=\d)/, '') || '0';
      const frac = plain[3] ?? plain[4] ?? '';
      return frac.length > 0 ? `${sign}${cleanedInt}.${frac}` : `${sign}${cleanedInt}`;
    }
  }

  if (safeNumeric === 0) {
    return '0';
  }

  // Strip IEEE-754 representation artifacts (e.g. 1.1184800000000001 -> 1.11848)
  // while keeping exact significant backend digits intact.
  const abs = Math.abs(safeNumeric);
  if (abs >= 1e21) {
    return expandExponentialDecimal(safeNumeric.toString());
  }

  const cleaned = Number(safeNumeric.toPrecision(12));
  const raw = String(cleaned);
  return raw.includes('e') || raw.includes('E')
    ? expandExponentialDecimal(raw)
    : raw;
}

/** Plain JavaScript for Android/iOS WebView price labels; no Hermes function serialization. */
export const VALUE_BASED_PRICE_WEBVIEW_JS = String.raw`
  function formatValueBasedPrice(value, placeholder, digits) {
    var fallback = typeof placeholder === 'string' ? placeholder : '--';
    var trimmedText = null;
    if (typeof value === 'string') {
      trimmedText = value.trim();
      if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(trimmedText)) return fallback;
    } else if (typeof value !== 'number') {
      return fallback;
    }
    var numeric = Number(value);
    if (!isFinite(numeric)) return fallback;
    if (numeric === 0) numeric = 0;

    function expandExp(str) {
      var m = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(str);
      if (!m) return str;
      var s = m[1], w = m[2], f = m[3] || '', e = Number(m[4]);
      var d = w + f, di = w.length + e;
      if (di <= 0) return s + '0.' + '0'.repeat(-di) + d;
      if (di >= d.length) return s + d + '0'.repeat(di - d.length);
      return s + d.slice(0, di) + '.' + d.slice(di);
    }

    if (typeof digits === 'number' && Math.floor(digits) === digits && digits >= 0 && digits <= 10) {
      var fixed = numeric.toFixed(digits);
      var fm = /^(-?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(fixed);
      if (!fm) return fixed;
      var fs = fm[1], fw = fm[2], ff = fm[3] || '', fd = fw + ff, fdi = fw.length + Number(fm[4]);
      if (fdi <= 0) return fs + '0.' + '0'.repeat(-fdi) + fd;
      if (fdi >= fd.length) {
        var ip = fs + fd + '0'.repeat(fdi - fd.length);
        return digits > 0 ? ip + '.' + '0'.repeat(digits) : ip;
      }
      return fs + fd.slice(0, fdi) + '.' + fd.slice(fdi);
    }

    if (trimmedText !== null) {
      var pm = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(trimmedText);
      if (pm) {
        var ps = pm[1] === '-' && numeric !== 0 ? '-' : '';
        var pi = (pm[2] || '0').replace(/^0+(?=\d)/, '') || '0';
        var pf = pm[3] !== undefined ? pm[3] : (pm[4] || '');
        return pf.length > 0 ? (ps + pi + '.' + pf) : (ps + pi);
      }
    }

    if (numeric === 0) return '0';
    if (Math.abs(numeric) >= 1e21) return expandExp(String(numeric));
    var cleaned = Number(numeric.toPrecision(12));
    var raw = String(cleaned);
    return (raw.indexOf('e') !== -1 || raw.indexOf('E') !== -1) ? expandExp(raw) : raw;
  }
`;
