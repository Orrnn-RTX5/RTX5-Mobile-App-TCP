// ============================================================================
// FILE: src/utils/backendDailyChange.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Formats a backend-provided daily percentage change (`daily_change_pct`) into
//   a signed percentage string (e.g., `+1.19%`, `-1.25%`, `+0.00%`) or returns
//   a `--` placeholder when unavailable.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used by Quotes watchlist rows, Market Statistics headers, and Chart header
//     badges to display the 24h/daily percentage change pill.
// ============================================================================

/** Normalize tiny sub-0.005% negative values that would round to "-0.00%" into +0.00%. */
export function normalizeBackendDailyChange(value: number): number {
  return Math.abs(value) < 0.005 ? 0 : value;
}

/** Presentation only: the percentage itself must be supplied by the backend. */
export function formatBackendDailyChange(value: unknown, placeholder = '--'): string {
  // Return the UI placeholder ('--') when the backend did not supply a finite number.
  if (typeof value !== 'number' || !Number.isFinite(value)) return placeholder;

  const normalized = normalizeBackendDailyChange(value);

  // Format with a leading '+' for non-negative numbers and 2 decimal places followed by '%'.
  return `${normalized >= 0 ? '+' : ''}${normalized.toFixed(2)}%`;
}
