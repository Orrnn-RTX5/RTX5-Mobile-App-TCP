// =============================================================================
// FILE: src/features/trade/pendingBulkCancel.ts
//
// WHAT THIS FILE DOES (in simple words):
// Powers the "Delete Pending Orders" bulk-operations workflow: defines the
// selectable modes (Delete All, Delete All Buy, Delete All Sell), filters which
// pending orders belong to the chosen mode and active account, and safely
// cancels those reviewed tickets one by one in sequence.
//
// HOW IT WORKS:
// - `selectPendingOrdersForBulk` strictly validates ticket numbers, deduplicates
//   tickets, ensures the order belongs to `accountLogin`, is still `pending`,
//   and matches one of the 6 pending order types (`buy_limit`, `sell_limit`,
//   `buy_stop`, `sell_stop`, `buy_stop_limit`, `sell_stop_limit`).
// - `runBulkPendingCancellation` guards against running two bulk cancellations
//   at the same time for the same account namespace, re-checks before each
//   ticket that the broker session is still current and the order still exists
//   (marking vanished orders as `skipped`), and stops the rest of the batch as
//   `not-attempted` if a fatal/session/rate-limit/server error occurs.
//
// WORDS USED:
// - Pending order: An instruction to open a trade automatically in the future
//   when the market reaches a specific price (Limit, Stop, or Stop Limit).
// - Namespace: A unique key identifying the current broker/account scope used
//   to prevent two concurrent bulk-delete loops from colliding.
// =============================================================================

import type { PendingOrderReadModel } from '../../api/orders/pendingOrders';
import { classifyTradingError, getTradingErrorCode } from '../../api/tradingErrors';

// Menu options shown in the Trade bulk-actions sheet for deleting pending orders.
export const PENDING_BULK_OPTIONS = [
  { mode: 'all', label: 'Delete All Pending Orders', icon: 'trash-outline' },
  { mode: 'buy', label: 'Delete All Buy Pending Orders', icon: 'arrow-up-circle-outline' },
  { mode: 'sell', label: 'Delete All Sell Pending Orders', icon: 'arrow-down-circle-outline' },
] as const;

// Per-order-type bulk cancel options covering all 6 pending order types (surfaced
// contextually in the Trade bulk menu whenever orders of that type are active).
export const PENDING_ORDER_TYPE_BULK_OPTIONS = [
  { mode: 'buy_limit', label: 'Cancel Buy Limit Orders', icon: 'close-circle-outline' },
  { mode: 'sell_limit', label: 'Cancel Sell Limit Orders', icon: 'close-circle-outline' },
  { mode: 'buy_stop', label: 'Cancel Buy Stop Orders', icon: 'close-circle-outline' },
  { mode: 'sell_stop', label: 'Cancel Sell Stop Orders', icon: 'close-circle-outline' },
  { mode: 'buy_stop_limit', label: 'Cancel Buy Stop Limit Orders', icon: 'close-circle-outline' },
  { mode: 'sell_stop_limit', label: 'Cancel Sell Stop Limit Orders', icon: 'close-circle-outline' },
] as const;

// Union of supported pending-order bulk deletion modes (aggregate + all 6 pending order types).
export type PendingBulkMode =
  | typeof PENDING_BULK_OPTIONS[number]['mode']
  | typeof PENDING_ORDER_TYPE_BULK_OPTIONS[number]['mode'];

// Allowed backend pending order type slugs (excludes market execution orders).
const PENDING_TYPES = new Set(['buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit']);

// Safely validates an untrusted route param into a `PendingBulkMode`, or returns null.
export const parsePendingBulkMode = (value: unknown): PendingBulkMode | null =>
  value === 'all' || value === 'buy' || value === 'sell' || (typeof value === 'string' && PENDING_TYPES.has(value))
    ? (value as PendingBulkMode)
    : null;

// Filters and deduplicates pending orders that match the active account and selected bulk mode.
export function selectPendingOrdersForBulk(
  orders: readonly PendingOrderReadModel[], mode: PendingBulkMode, accountLogin: string | number,
): PendingOrderReadModel[] {
  const seen = new Set<number>();

  return orders.filter(order => {
    if (!Number.isSafeInteger(order.ticket) || order.ticket <= 0 || seen.has(order.ticket)
      || String(order.accountLogin) !== String(accountLogin) || order.status.toLowerCase() !== 'pending'
      || !PENDING_TYPES.has(order.type)) return false;

    if (mode === 'buy' || mode === 'sell') {
      if (!order.type.startsWith(mode + '_')) return false;
    } else if (mode !== 'all') {
      if (order.type !== mode) return false;
    }

    seen.add(order.ticket);
    return true;
  });
}

// Per-ticket outcome recorded during a sequential pending-order bulk cancellation run.
export type PendingBulkResult = Readonly<{
  ticket: number;
  outcome: 'cancelled' | 'failed' | 'skipped' | 'not-attempted';
  reason?: unknown;
}>;

// Final tally returned after all reviewed tickets have been processed or halted.
export type PendingBulkSummary = Readonly<{
  results: readonly PendingBulkResult[];
  cancelled: number;
  failed: number;
  skipped: number;
  notAttempted: number;
  stopError: unknown | null;
}>;

// Tracks active account namespaces currently running a bulk delete so two runs cannot overlap.
const runningNamespaces = new Set<string>();

// Returns true when an error affects the entire session/account/server so the rest of the batch must halt.
const stopsBatch = (error: unknown): boolean => {
  if (error instanceof Error && ['StaleBrokerSessionError', 'PendingBulkCancelledError'].includes(error.name)) return true;
  if (['INVESTOR_READ_ONLY', 'ORDER_CONFIRMATION_PENDING', 'COMMAND_COMMIT_UNCERTAIN'].includes(getTradingErrorCode(error) ?? '')) return true;
  const feedback = classifyTradingError(error, { action: 'cancel-pending-order' });

  return ['session-expired', 'rate-limit', 'backend-unavailable'].includes(feedback.kind)
    || (feedback.status !== undefined && (feedback.status >= 500 || feedback.status === 401 || feedback.status === 403 || feedback.status === 429));
};

// Sequentially cancels the reviewed pending tickets while guarding session ownership and existence.
/** Only reviewed tickets are considered; mutations are sequential and never replayed. */
export async function runBulkPendingCancellation(
  reviewedOrders: readonly PendingOrderReadModel[],
  options: Readonly<{
    namespace: string;
    accountLogin: string | number;
    assertCurrent: () => void;
    getPendingOrders: () => readonly PendingOrderReadModel[];
    cancel: (ticket: number) => Promise<unknown>;
    onProgress?: (completed: number, total: number) => void;
  }>,
): Promise<PendingBulkSummary> {
  // Reject overlapping runs for the same account namespace so tickets are never cancelled twice.
  if (!options.namespace || runningNamespaces.has(options.namespace)) {
    throw new Error('Another pending-order bulk operation is still running. Wait for it to finish.');
  }

  const orders = selectPendingOrdersForBulk(reviewedOrders, 'all', options.accountLogin);
  runningNamespaces.add(options.namespace);
  const results: PendingBulkResult[] = [];
  let stopError: unknown | null = null;
  try {
    // Process each ticket sequentially; stop cleanly if the user leaves, switches accounts, or hits a fatal error.
    for (const order of orders) {
      if (stopError !== null) {
        results.push({ ticket: order.ticket, outcome: 'not-attempted' });
        continue;
      }

      try {
        options.assertCurrent();
      } catch (reason) {
        stopError = reason;
        results.push({ ticket: order.ticket, outcome: 'not-attempted', reason });
        continue;
      }

      // Skip any order that already executed or vanished from the live pending list before its turn.
      const current = selectPendingOrdersForBulk(options.getPendingOrders(), 'all', options.accountLogin)
        .find(row => row.ticket === order.ticket);
      if (!current) {
        results.push({ ticket: order.ticket, outcome: 'skipped' });
      } else {
        try {
          await options.cancel(order.ticket);
          results.push({ ticket: order.ticket, outcome: 'cancelled' });
        } catch (reason) {
          results.push({ ticket: order.ticket, outcome: 'failed', reason });
          if (stopsBatch(reason)) stopError = reason;
        }
      }

      options.onProgress?.(results.length, orders.length);
    }

    // Aggregate per-outcome counts for the final summary card.
    return {
      results,
      cancelled: results.filter(row => row.outcome === 'cancelled').length,
      failed: results.filter(row => row.outcome === 'failed').length,
      skipped: results.filter(row => row.outcome === 'skipped').length,
      notAttempted: results.filter(row => row.outcome === 'not-attempted').length,
      stopError,
    };
  } finally {
    runningNamespaces.delete(options.namespace);
  }
}
