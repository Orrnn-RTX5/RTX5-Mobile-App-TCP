// ============================================================================
// FILE: src/market/chartHistoryWarmupPolicy.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Decides how many historical candles to prefetch when the user selects a
//   symbol to view on the Chart:
//     - If the backend explicitly confirms the symbol's quote session is closed
//       (`status?.quote_open === false`), returns `CLOSED_MARKET_HISTORY_WARM_LIMIT`
//       (500 bars) so a closed-market chart has plenty of scrollable history.
//     - In all other cases (`quote_open === true`, missing, `null`, or `undefined`),
//       returns `INITIAL_HISTORY_LIMIT` (120 bars) so the chart opens as fast
//       as possible.
// ============================================================================

// Type definition for the per-symbol market status payload returned by the backend API.
import type { MarketStatusDTO } from '../api/marketStatus';

// History bar count constants: 500 bars when closed (`CLOSED_MARKET_HISTORY_WARM_LIMIT`) vs 120 bars (`INITIAL_HISTORY_LIMIT`).
import {
  CLOSED_MARKET_HISTORY_WARM_LIMIT,
  INITIAL_HISTORY_LIMIT,
} from '../domain/candles/stream/liveCandleStream/types';

/**
 * Choose the first history window for an explicitly selected chart context.
 *
 * Only the backend's per-symbol quote flag can request the deeper closed-
 * market window. Symbol names, asset classes, broker names, weekends, and a
 * generic `status: "closed"` are deliberately ignored here. This keeps every
 * broker on one rule and leaves continuously streaming or unknown markets on
 * the normal lightweight path.
 */
// Pure helper returning `CLOSED_MARKET_HISTORY_WARM_LIMIT` only when `status?.quote_open === false`, else `INITIAL_HISTORY_LIMIT`.
export const resolveChartSelectionHistoryWarmLimit = (
  // Market status object (only `quote_open` is inspected), or `null`/`undefined` when status is not yet loaded.
  status: Pick<MarketStatusDTO, 'quote_open'> | null | undefined,
): number =>
  status?.quote_open === false
    ? CLOSED_MARKET_HISTORY_WARM_LIMIT
    : INITIAL_HISTORY_LIMIT;
