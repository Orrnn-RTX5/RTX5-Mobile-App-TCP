// =============================================================================
// FILE: src/features/trade/bulkClose.ts
//
// WHAT THIS FILE DOES (in simple words):
// Closes a batch of open trading positions one after another (sequentially)
// without retrying failed requests. Used by the Bulk Operations screen (Close
// All, Close Profitable, Close Losing).
//
// HOW IT WORKS:
// 1. Loops through each selected position and awaits its close request one by
//    one so the broker engine is not flooded with parallel mutations.
// 2. If a failure affects the whole account or server (such as read-only
//    investor access, expired session, rate limit, or server 5xx), it stops
//    immediately and marks the remaining positions as skipped.
// 3. If a failure only affects one specific ticket, later positions still run.
//
// WORDS USED:
// - Sequential batch: Running one request at a time in order instead of all at once.
// - Investor read-only: A view-only trading login that cannot place or close trades.
// - Skipped item: A position in the list that was never sent to the broker because
//   an earlier account-wide error already halted the batch.
// =============================================================================

/**
 * Sequential bulk close runner. Never retries a position mutation.
 *
 * Backend contract v3 (6.2): accounts on the new engine answer EVERY close
 * with `503 ENGINE_CLOSE_UNAVAILABLE` (BACKEND PENDING). The app must show
 * "Closing is temporarily unavailable, please contact support" and must not
 * retry in a loop. Account-wide and transport failures stop the remaining
 * requests; a rejection specific to one position does not stop other tickets.
 */
import {
  classifyTradingError,
  getTradingErrorCode,
  type TradingErrorFeedback,
} from '../../api/tradingErrors';
import { beginTradeSoundBatch } from '../../services/tradeSoundEngine';

/** Codes that make every further close in the batch pointless. */
export const BULK_CLOSE_STOP_CODES: ReadonlySet<string> = new Set([
  'ENGINE_CLOSE_UNAVAILABLE',
  'INVESTOR_READ_ONLY',
  'ORDER_CONFIRMATION_PENDING',
]);

// Outcome for a single item in the bulk close batch (succeeded with response value, failed, or skipped).
export type BulkCloseResult<R = unknown> =
  | Readonly<{ status: 'fulfilled'; value: R }>
  | Readonly<{ status: 'rejected'; reason: unknown; skipped: boolean }>;

// Aggregated summary returned once the sequential bulk close batch finishes or halts.
export type BulkCloseSummary<R = unknown> = Readonly<{
  results: readonly BulkCloseResult<R>[];
  failed: number;

  /** The error that stopped the batch, if any. */
  stopError: unknown | null;
}>;

// Returns true when an error applies to the whole account/server so remaining closes should abort.
const shouldStopBulkClose = (error: unknown): boolean => {
  if (BULK_CLOSE_STOP_CODES.has(getTradingErrorCode(error) ?? '')) return true;
  if (error instanceof Error && error.name === 'StaleBrokerSessionError') return true;
  const feedback = classifyTradingError(error, { action: 'close-position' });

  return feedback.kind === 'session-expired'
    || feedback.kind === 'rate-limit'
    || feedback.kind === 'backend-unavailable'
    || (feedback.status !== undefined && feedback.status >= 500);
};

// Translates the first real failure (or batch-stopping error) into user-facing error copy.
/** Keep the original status, code and message when presenting a batch failure. */
export const resolveBulkCloseFeedback = (summary: BulkCloseSummary<unknown>): TradingErrorFeedback | null => {
  const failure = summary.results.find((result) => result.status === 'rejected' && !result.skipped);
  if (!failure || failure.status !== 'rejected') return null;
  return classifyTradingError(summary.stopError ?? failure.reason, { action: 'close-position' });
};

// Executes the supplied close callback sequentially across `items`, halting early on fatal errors.
export const runBulkClose = async <T, R = unknown>(
  items: readonly T[],
  close: (item: T) => Promise<R>,
  options: Readonly<{ assertCurrent?: () => void }> = {},
): Promise<BulkCloseSummary<R>> => {
  if (items.length === 0) {
    return Object.freeze({ results: [], failed: 0, stopError: null });
  }

  // Play at most one close confirmation sound across the entire sequential batch,
  // regardless of how many positions are closed or how long round-trips take.
  const releaseSoundBatch = beginTradeSoundBatch('close');

  try {
    // Wrap a single close call so errors are captured as structured results instead of throwing out.
    const settle = async (item: T): Promise<BulkCloseResult<R>> => {
      try {
        options.assertCurrent?.();
        const value = await close(item);
        return { status: 'fulfilled', value };
      } catch (reason) {
        return { status: 'rejected', reason, skipped: false };
      }
    };

    // Process items one by one; on a fatal account/server error, mark all remaining items skipped.
    const results: BulkCloseResult<R>[] = [];
    let stopError: unknown | null = null;
    for (let index = 0; index < items.length; index += 1) {
      const result = await settle(items[index]);
      results.push(result);
      if (result.status === 'rejected' && shouldStopBulkClose(result.reason)) {
        stopError = result.reason;
        for (let skippedIndex = index + 1; skippedIndex < items.length; skippedIndex += 1) {
          results.push({ status: 'rejected', reason: stopError, skipped: true });
        }

        break;
      }
    }

    return Object.freeze({
      results,
      failed: results.filter((result) => result.status === 'rejected').length,
      stopError,
    });
  } finally {
    releaseSoundBatch();
  }
};
