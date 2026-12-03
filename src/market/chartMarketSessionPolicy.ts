// ============================================================================
// FILE: src/market/chartMarketSessionPolicy.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Resolves a symbol's quote session state (`'open'`, `'closed'`, or `'unknown'`)
//   for the Chart candle engine from the backend's per-symbol `MarketStatusDTO`.
//
//   Key rules:
//     1. `quote_open` takes priority over generic `status` because an instrument
//        can still stream live quotes while trading is closed (e.g. `after_hours`).
//     2. If the backend returns a fallback `"instrument unavailable"` message
//        without a `session_close` timestamp, we treat `quotePhase` as `'unknown'`
//        (`insufficient_backend_evidence`) so the chart fails open and never
//        truncates or freezes live candles by mistake.
//     3. `shouldRefreshChartHistoryOnSessionTransition` returns `true` only when
//        a confirmed `'closed'` session transitions to `'open'`, triggering a
//        single candle-history reconciliation.
// ============================================================================

// Import backend market status DTO and phase union types.
import type { MarketStatusDTO, MarketStatusPhase } from '../api/marketStatus';

// Normalized chart quote session state: confirmed `'open'`, confirmed `'closed'`, or `'unknown'` (fail-open).
export type ChartQuoteSessionPhase = 'open' | 'closed' | 'unknown';

// Normalized policy decision returned by `resolveChartMarketSessionPolicy`.
export type ChartMarketSessionPolicy = Readonly<{
  // Whether live quotes for the chart are open, closed, or unknown.
  quotePhase: ChartQuoteSessionPhase;

  // Whether order execution (`trade_open`) is open (`true`), closed (`false`), or unknown (`null`).
  tradeOpen: boolean | null;

  // Session opening timestamp (positive finite number) or `null` if not provided.
  sessionOpen: number | null;

  // Session closing timestamp (positive finite number) or `null` if not provided.
  sessionClose: number | null;

  // Backend server timestamp (positive finite number) or `null` if not provided.
  serverTime: number | null;

  // Diagnostic code explaining which field determined `quotePhase`.
  reason:
    | 'quote_open'
    | 'quote_closed'
    | 'status_open'
    | 'status_closed'
    | 'insufficient_backend_evidence';
}>;

// Returns `value` when it is a finite positive number (`> 0`), or `null` otherwise.
const finiteTimestampOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/**
 * Resolve chart activity from the per-symbol backend contract.
 *
 * `quote_open` wins because quote sessions and trade sessions are not the same
 * thing (for example, an after-hours symbol may still publish prices). Asset
 * names and broker names are intentionally absent: BTC normally remains open
 * because its own status says so, while an explicit maintenance closure is
 * still respected. Missing/ambiguous evidence fails open and never truncates
 * candle history.
 */
// Pure resolver converting a partial `MarketStatusDTO` into a `ChartMarketSessionPolicy`.
export const resolveChartMarketSessionPolicy = (
  // Raw per-symbol market status payload from the backend (or `null`/`undefined`).
  status: Partial<MarketStatusDTO> | null | undefined,
): ChartMarketSessionPolicy => {
  // Default to `'unknown'` so missing or ambiguous status fails open.
  let quotePhase: ChartQuoteSessionPhase = 'unknown';

  // Default reason when no authoritative open/close evidence is present.
  let reason: ChartMarketSessionPolicy['reason'] = 'insufficient_backend_evidence';

  // Extract a valid positive `session_close` timestamp if present.
  const sessionClose = finiteTimestampOrNull(status?.session_close);

  // Detect the backend's synthetic `"instrument unavailable"` or `"schedule unavailable"`
  // fallback payloads (which carry no `session_close`) so missing schedules fail open.
  const isUnavailableScheduleFallback =
    typeof status?.message === 'string' &&
    /^\s*(?:instrument|schedule)\s+unavailable\s*$/i.test(status.message) &&
    sessionClose === null;

  // Priority 1: Explicit `quote_open === true` confirms quotes are open.
  if (status?.quote_open === true) {
    quotePhase = 'open';
    reason = 'quote_open';

  // Priority 2: Explicit `quote_open === false` (unless it is an unverified unavailable fallback) confirms quotes are closed.
  } else if (status?.quote_open === false && !isUnavailableScheduleFallback) {
    quotePhase = 'closed';
    reason = 'quote_closed';

  // Priority 3: Fallback to `status === 'open'` when `quote_open` is not a boolean.
  } else if (status?.status === 'open') {
    quotePhase = 'open';
    reason = 'status_open';

  // Priority 4: Fallback to `status === 'closed'` (when not an unverified unavailable fallback).
  } else if (status?.status === 'closed' && !isUnavailableScheduleFallback) {
    quotePhase = 'closed';
    reason = 'status_closed';
  }

  // Return the normalized session policy object.
  return {
    quotePhase,

    // Keep `trade_open` only if it is an explicit boolean; otherwise `null`.
    tradeOpen:
      typeof status?.trade_open === 'boolean' ? status.trade_open : null,

    // Normalize `session_open` to a positive finite number or `null`.
    sessionOpen: finiteTimestampOrNull(status?.session_open),

    // Normalized `session_close` timestamp or `null`.
    sessionClose,

    // Normalize `server_time` to a positive finite number or `null`.
    serverTime: finiteTimestampOrNull(status?.server_time),
    reason,
  };
};

/** A history baseline is reconciled once when a confirmed closed feed reopens. */
// Returns `true` only when transitioning from a confirmed `'closed'` phase to a confirmed `'open'` phase.
export const shouldRefreshChartHistoryOnSessionTransition = (
  previous: ChartQuoteSessionPhase,
  next: ChartQuoteSessionPhase,
): boolean => previous === 'closed' && next === 'open';

// Convenience predicate returning `true` when `policy.quotePhase` is confirmed `'closed'`.
export const isConfirmedChartQuoteSessionClosed = (
  policy: ChartMarketSessionPolicy,
): boolean => policy.quotePhase === 'closed';

// Convenience predicate returning `true` when `policy.quotePhase` is confirmed `'open'`.
export const isConfirmedChartQuoteSessionOpen = (
  policy: ChartMarketSessionPolicy,
): boolean => policy.quotePhase === 'open';

// Re-export `MarketStatusPhase` for callers that inspect raw market status phases alongside chart policy.
export type { MarketStatusPhase };
