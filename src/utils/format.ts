// ============================================================================
// FILE: src/utils/format.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides shared number and symbol string formatters (`formatPrice` and the
//   `fmt` namespace for prices, signed P/L, percentages, comma-grouped integers,
//   comma-grouped 2-decimal amounts, and slash-stripped symbol tickers).
//
//   HOW IT CONNECTS TO THE UI:
//   - Used across Chart axes/previews, Trade/History P/L badges, and account
//     readouts to format numeric values and symbol names for display.
// ============================================================================

// Clamps an optional decimal count into an integer in `[0, 8]`, defaulting to `2`.
const resolveDecimals = (decimals?: number) =>
  typeof decimals === 'number' && Number.isFinite(decimals)
    ? Math.max(0, Math.min(8, Math.floor(decimals)))
    : 2;

// Formats a price number to `decimals` places (default 2), falling back to 0 for non-finite inputs.
export const formatPrice = (value: number, decimals?: number) => {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toFixed(resolveDecimals(decimals));
};

// Shared formatting toolkit used by UI components for prices, P/L, percentages, integers, decimals, and symbols.
export const fmt = {
  // Formats a price to `decimals` places (clamped to 0..8, default 2).
  price: formatPrice,

  // Formats profit/loss with an explicit leading '+' for non-negative numbers and 2 decimal places.
  pnl: (value: number) => {
    const safe = Number.isFinite(value) ? value : 0;
    return `${safe >= 0 ? '+' : ''}${safe.toFixed(2)}`;
  },

  // Formats precise profit/loss with an explicit leading '+' and 2 decimal places.
  pnlPrecise: (value: number) => {
    const safe = Number.isFinite(value) ? value : 0;
    return `${safe >= 0 ? '+' : ''}${safe.toFixed(2)}`;
  },

  // Formats a percentage with a leading '+' for non-negative values, 2 decimals, and a trailing '%'.
  pct: (value: number) => {
    const safe = Number.isFinite(value) ? value : 0;
    return `${safe >= 0 ? '+' : ''}${safe.toFixed(2)}%`;
  },

  // Formats a whole number with comma thousand separators (e.g., "12,345").
  int: (value: number) => {
    const safe = Number.isFinite(value) ? value : 0;
    const fixed = safe.toFixed(0);
    return fixed.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  },

  // Formats a decimal number with comma thousand separators and 2 decimal places (e.g., "1,233.73").
  decimal: (value: number) => {
    const safe = Number.isFinite(value) ? value : 0;
    const fixed = safe.toFixed(2);
    const parts = fixed.split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');

    return parts.join('.');
  },

  // Strips forward slashes from symbol tickers (e.g., "EUR/USD" -> "EURUSD") for UI labels.
  symbol: (symbol?: string) => (symbol || '').replace(/\//g, ''),
};
