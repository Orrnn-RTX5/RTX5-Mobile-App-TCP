// ============================================================================
// FILE: src/query/chartDealRefresh.ts
// PURPOSE: Incremental refresh helpers for the Chart screen's deal history
//          query (`useChartDealsQuery`). Avoids re-fetching the entire multi-page
//          deal history when a recent complete snapshot is already cached by
//          computing a 60-second overlap `from` timestamp and deduplicating
//          incoming deal tickets into the existing snapshot (capped at 4,000).
// ============================================================================

// Import the deal history result container type from the deals API module.
import type { DealHistoryResult } from '../api/deals';

// Maximum merged chart deals retained in memory (newest 4,000 deals).
export const MAX_CHART_MERGED_DEALS = 4_000;

// Computes the incremental `from` timestamp (in Unix seconds) when a complete deal history
// was fetched within the last 5 minutes (300,000 ms), or returns `undefined` to trigger a full fetch.
export function getChartDealsRefreshFrom(previous: DealHistoryResult | undefined, now = Date.now()): number | undefined {
  // Require a complete previous fetch with at least one deal that is younger than 5 minutes.
  if (!previous?.complete || !previous.deals.length || now - previous.fullFetchedAt >= 300_000) return undefined;

  // Find the newest deal timestamp in seconds (normalizing millisecond timestamps > 1e11 to seconds).
  const latest = previous.deals.reduce((time, deal) => Math.max(time, deal.time > 1e11 ? deal.time / 1000 : deal.time), 0);

  // Step back 60 seconds from the latest deal to safely overlap any clock skew or out-of-order fills.
  return Math.max(0, Math.floor(latest) - 60);
}

// Merges newly fetched incremental deals into the previous deal history snapshot by `deal.ticket`.
export function mergeChartDealHistory(previous: DealHistoryResult, incoming: DealHistoryResult): DealHistoryResult {
  // Seed a ticket-keyed Map with the previously cached deals.
  const merged = new Map(previous.deals.map(deal => [deal.ticket, deal]));

  // Overwrite or append each incoming deal by its unique ticket number.
  incoming.deals.forEach(deal => merged.set(deal.ticket, deal));

  // Materialize the deduplicated deals array.
  const deals = [...merged.values()];

  // Cap the merged array at MAX_CHART_MERGED_DEALS (4,000) newest deals to bound memory if an account has massive history.
  if (deals.length > MAX_CHART_MERGED_DEALS) return { ...previous, deals: deals.sort((a,b) => b.time-a.time).slice(0,MAX_CHART_MERGED_DEALS), complete: false, reason: 'page-limit' };

  // Return the merged result, preserving `fullFetchedAt` from `previous` and combining completeness flags.
  return { ...previous, deals, complete: previous.complete && incoming.complete, reason: incoming.reason ?? previous.reason };
}
