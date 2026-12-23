// =============================================================================
// FILE: chartTradeReceiptStackController.ts
//
// The data side of the trade receipt cards (the small "EURUSD Buy 0.10 done" cards that appear
// after the user taps Buy or Sell). It has no screen code. It holds the list of cards and changes
// it when trade events arrive: a new trade adds a card, a status change updates its card in place,
// and a cancelled trade removes it. Finished cards are removed by themselves after one second.
// Main pieces, in order: the event types, a filter for one chart window, the pure "apply one
// event" function, a remove function, and createChartTradeReceiptStackController, which builds the
// small store object that screens use. The trade buttons send the events;
// ChartTradeReceiptStack.tsx draws the cards. Screens (chart, order ticket, market receipts hook)
// create one controller each.
// =============================================================================

// The "buy" or "sell" type.
import type { TradeSide } from '../../../domain/tradeSide';

/**
 * Stage of one sent trade: pending (on its way), confirmed (market trade done), placed (pending
 * order accepted), failed, unconfirmed (the result is not clear, the user should check), or
 * cancelled (it was never sent).
 */
export type ChartTradeQueueStatus =
  | 'pending'
  | 'confirmed'
  | 'placed'
  | 'failed'
  | 'unconfirmed'
  | 'cancelled';

// The full result of a trade, as shown in the trade result message (title, text, side, symbol,
// ticket number, price, volume, time...).
/**
 * Structural counterpart of the chart trade feedback payload. Keeping this
 * type local lets the queue UI stay independent from ChartScreen and the
 * feedback modal implementation.
 */
export type ChartTradeQueueFeedback = {
  visible: boolean;
  type: 'success' | 'error';
  title?: string;
  message?: string;
  detail?: string | null;
  code?: string | null;
  side?: TradeSide;
  symbol?: string;
  ticket?: string;
  price?: number;
  volume?: number;
  executedAt?: string;
  executionConfirmed?: boolean;
  protectionDraftId?: string;

  /** Immutable chart-window owner captured when the trade was submitted. */
  chartWindowPaneId?: string;
};

/**
 * One trade event. "queueId" is a number given to each tap, so all later updates find the same
 * card.
 */
export type ChartTradeQueueEvent = {
  queueId: number;
  status: ChartTradeQueueStatus;
  side: TradeSide;
  symbol: string;
  volume: number;

  /** Immutable chart-window owner captured when the trade was submitted. */
  chartWindowPaneId?: string;
  feedback?: ChartTradeQueueFeedback;

  /** Concise human failure reason (for example "Market closed · next opening at …"). */
  failureReason?: string;

  /** How many identical failures this row coalesces (1 for a single failure). */
  failureCount?: number;
};

/**
 * The current list of cards, oldest first. It is never changed in place; each change makes a new
 * list.
 */
export type ChartTradeReceiptSnapshot = readonly ChartTradeQueueEvent[];

/**
 * In split chart view, keep only the cards of trades sent from one chart window.
 */
export function selectChartTradeReceiptSnapshotForPane(
  snapshot: ChartTradeReceiptSnapshot,
  chartWindowPaneId: string,
): ChartTradeReceiptSnapshot {
  return snapshot.filter(
    (event) => event.chartWindowPaneId === chartWindowPaneId,
  );
}

// A finished card stays on screen for one second; failed order receipts stay slightly longer so
// the trader clearly sees the red "order failed" marker before it auto-dismisses.
const TERMINAL_DISMISS_MS = 1_000;
const FAILED_DISMISS_MS = 2_000;

// True for the final stages (the trade will not change any more).
const isTerminalStatus = (status: ChartTradeQueueStatus): boolean =>
  status === 'confirmed' || status === 'placed' || status === 'failed' || status === 'unconfirmed';

// Short human reason for a failed event, derived from its explicit reason or
// its feedback title/message when the sender did not set one.
export function resolveChartTradeReceiptFailureReason(
  event: Pick<ChartTradeQueueEvent, 'failureReason' | 'feedback'>,
): string | undefined {
  const explicit = event.failureReason?.trim();
  if (explicit) return explicit;
  const feedback = event.feedback;
  if (!feedback) return undefined;
  if (feedback.title === 'Market Closed') return 'Market closed';
  const message = feedback.message?.trim();
  if (message && /market(?:\s+is)?\s+closed/i.test(message)) return 'Market closed';
  const title = feedback.title?.trim();
  return title && title !== 'Order Rejected' && title !== 'Request Rejected'
    ? title
    : undefined;
}

// Stable identity used to coalesce repeated identical failures.
const failedReceiptReasonKey = (event: ChartTradeQueueEvent): string =>
  (resolveChartTradeReceiptFailureReason(event) || 'order failed').trim().toLowerCase();

// Finds the newest failed row (other than `excludeQueueId`) that is the same
// failure as `event`: same symbol, side, volume and failure reason.
export function findDuplicateFailedReceipt(
  snapshot: ChartTradeReceiptSnapshot,
  event: ChartTradeQueueEvent,
  excludeQueueId?: number,
): ChartTradeQueueEvent | undefined {
  if (event.status !== 'failed') return undefined;
  const reasonKey = failedReceiptReasonKey(event);
  for (let index = snapshot.length - 1; index >= 0; index -= 1) {
    const entry = snapshot[index];
    if (entry.queueId === excludeQueueId) continue;
    if (entry.status !== 'failed') continue;
    if (entry.symbol !== event.symbol || entry.side !== event.side || entry.volume !== event.volume) {
      continue;
    }
    if (failedReceiptReasonKey(entry) !== reasonKey) continue;
    return entry;
  }
  return undefined;
}

// Returns a copy of the snapshot with the duplicate failed row bumped in
// place (count +1, freshest feedback/reason kept, same queueId and position).
const coalesceDuplicateFailedReceipt = (
  snapshot: ChartTradeReceiptSnapshot,
  duplicate: ChartTradeQueueEvent,
  event: ChartTradeQueueEvent,
): ChartTradeReceiptSnapshot => {
  const index = snapshot.findIndex((entry) => entry.queueId === duplicate.queueId);
  if (index < 0) return snapshot;
  const next = snapshot.slice();
  next[index] = {
    ...duplicate,
    failureReason: event.failureReason ?? duplicate.failureReason,
    failureCount: (duplicate.failureCount ?? 1) + 1,
    feedback: event.feedback ?? duplicate.feedback,
  };
  return next;
};

// Returns the new card list after one event. It returns the same list object when nothing really
// changed, so the screen does not redraw for nothing.
/**
 * Applies a queue event without mutating the previous snapshot. New trades are
 * appended in click order, while status changes keep each receipt in its row.
 * There is deliberately no maximum length: FlatList virtualizes large bursts.
 */
export function reduceChartTradeReceiptStack(
  snapshot: ChartTradeReceiptSnapshot,
  event: ChartTradeQueueEvent,
): ChartTradeReceiptSnapshot {
  // Find the card for this trade, if it already exists.
  const existingIndex = snapshot.findIndex((entry) => entry.queueId === event.queueId);

  // The trade was cancelled before it was sent: remove its card (if there is one).
  if (event.status === 'cancelled') {
    if (existingIndex < 0) return snapshot;
    return snapshot.filter((entry) => entry.queueId !== event.queueId);
  }

  // A new trade: add its card at the end, in the order the user tapped.
  // Exception: an immediately-failed new trade that repeats an identical
  // failure already on screen coalesces into that row instead of stacking.
  if (existingIndex < 0) {
    const duplicate = findDuplicateFailedReceipt(snapshot, event);
    if (duplicate) {
      return coalesceDuplicateFailedReceipt(snapshot, duplicate, event);
    }
    return [...snapshot, event];
  }

  // Wrap-up of a pending row into the same failure already shown: drop the
  // pending row and bump the existing failed row, so repeated doomed taps
  // keep a single red row with a growing count.
  if (event.status === 'failed') {
    const duplicate = findDuplicateFailedReceipt(snapshot, event, event.queueId);
    if (duplicate) {
      const withoutCurrent = snapshot.filter((entry) => entry.queueId !== event.queueId);
      return coalesceDuplicateFailedReceipt(withoutCurrent, duplicate, event);
    }
  }

  // An update for an existing card: merge the new values into it.
  const current = snapshot[existingIndex];
  const updated: ChartTradeQueueEvent = {
    ...current,
    ...event,

    // The card stays with the chart window where the user tapped, even if a later answer says
    // otherwise.
    // Queue ownership belongs to the initiating tap. A later broker response
    // must not migrate its receipt after pane promotion or a symbol change.
    chartWindowPaneId:
      current.chartWindowPaneId ?? event.chartWindowPaneId,

    // Keep the old result details when the event brings none.
    feedback: event.feedback ?? current.feedback,
  };

  // Nothing visible changed: keep the same list.
  if (
    current.status === updated.status
    && current.side === updated.side
    && current.symbol === updated.symbol
    && current.volume === updated.volume
    && current.chartWindowPaneId === updated.chartWindowPaneId
    && current.feedback === updated.feedback
    && current.failureReason === updated.failureReason
    && current.failureCount === updated.failureCount
  ) {
    return snapshot;
  }

  // Copy the list and put the updated card in the same row.
  const next = snapshot.slice();
  next[existingIndex] = updated;

  return next;
}

/**
 * Returns the list without one card. Returns the same list when the card is not there.
 */
export function removeChartTradeReceipt(
  snapshot: ChartTradeReceiptSnapshot,
  queueId: number,
): ChartTradeReceiptSnapshot {
  const index = snapshot.findIndex((entry) => entry.queueId === queueId);
  if (index < 0) return snapshot;
  return snapshot.filter((entry) => entry.queueId !== queueId);
}

/**
 * The store object screens use: subscribe to changes, read the list, apply an event, remove one
 * card, remove all cards, and shut down.
 */
export type ChartTradeReceiptStackController = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ChartTradeReceiptSnapshot;
  applyEvent: (event: ChartTradeQueueEvent) => void;
  dismiss: (queueId: number) => void;
  clear: () => void;
  dispose: () => void;
};

/**
 * Optional timings: how long a finished card stays, and (if set) how long a pending card may stay.
 */
export type ChartTradeReceiptStackControllerOptions = {
  terminalDismissMs?: number;
  failedDismissMs?: number;
  pendingDismissMs?: number;
};

/**
 * Builds a new receipt store. It keeps the list, the listeners, and one removal timer per card.
 */
export function createChartTradeReceiptStackController(
  options: ChartTradeReceiptStackControllerOptions = {},
): ChartTradeReceiptStackController {
  // Use the given times when they are valid numbers. Without a pending time, pending cards stay
  // until their trade finishes.
  const hasExplicitTerminalDismissMs = Number.isFinite(options.terminalDismissMs);
  const terminalDismissMs = hasExplicitTerminalDismissMs
    ? Math.max(0, Number(options.terminalDismissMs))
    : TERMINAL_DISMISS_MS;

  const failedDismissMs = Number.isFinite(options.failedDismissMs)
    ? Math.max(0, Number(options.failedDismissMs))
    : hasExplicitTerminalDismissMs
      ? terminalDismissMs
      : FAILED_DISMISS_MS;

  const pendingDismissMs = Number.isFinite(options.pendingDismissMs)
    ? Math.max(0, Number(options.pendingDismissMs))
    : null;

  // Functions to call after each change, the removal timers by card id, the current list, and a
  // flag set after shut down.
  const listeners = new Set<() => void>();
  const dismissTimers = new Map<number, ReturnType<typeof setTimeout>>();
  let snapshot: ChartTradeReceiptSnapshot = [];
  let disposed = false;

  // Tell every listener that the list changed.
  const emit = () => {
    listeners.forEach((listener) => listener());
  };

  // Stop the removal timer of one card, if it has one.
  const clearDismissTimer = (queueId: number) => {
    const timer = dismissTimers.get(queueId);
    if (!timer) return;
    clearTimeout(timer);
    dismissTimers.delete(queueId);
  };

  // Remove one card now (after a tap or when its timer ends).
  const dismiss = (queueId: number) => {
    clearDismissTimer(queueId);
    if (disposed) return;
    const next = removeChartTradeReceipt(snapshot, queueId);
    if (next === snapshot) return;
    snapshot = next;
    emit();
  };

  // Start (or restart) the timer that removes one card later.
  const scheduleDismiss = (queueId: number, delayMs = terminalDismissMs) => {
    clearDismissTimer(queueId);
    const timer = setTimeout(() => {
      dismissTimers.delete(queueId);
      dismiss(queueId);
    }, delayMs);

    dismissTimers.set(queueId, timer);
  };

  return {
    // Add a listener. Returns a function that removes it again. Does nothing after shut down.
    subscribe(listener) {
      if (disposed) return () => undefined;
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Return the current list.
    getSnapshot() {
      return snapshot;
    },

    // Handle one trade event.
    applyEvent(event) {
      if (disposed) return;

      // A pending card must not vanish by itself, so stop any old timer for it.
      if (event.status === 'pending' && pendingDismissMs === null) {
        clearDismissTimer(event.queueId);
      }

      // Update the list and tell listeners only when it really changed.
      // A repeated identical failure coalesces into the earlier failed row,
      // so its timer (not the new tap's) is the one refreshed below.
      const duplicateFailed = event.status === 'failed'
        ? findDuplicateFailedReceipt(snapshot, event, event.queueId)
        : undefined;
      const effectiveQueueId = duplicateFailed?.queueId ?? event.queueId;
      const next = reduceChartTradeReceiptStack(snapshot, event);
      if (next !== snapshot) {
        snapshot = next;
        emit();
      }

      // Then set the timer: none for cancelled cards (already removed), the pending time if one is
      // set, or the normal short time for finished trades.
      if (event.status === 'cancelled') {
        clearDismissTimer(event.queueId);
      } else if (event.status === 'pending' && pendingDismissMs !== null) {
        scheduleDismiss(event.queueId, pendingDismissMs);
      } else if (isTerminalStatus(event.status)) {
        if (effectiveQueueId !== event.queueId) {
          clearDismissTimer(event.queueId);
        }
        scheduleDismiss(
          effectiveQueueId,
          event.status === 'failed' ? failedDismissMs : terminalDismissMs,
        );
      }
    },
    dismiss,

    // Remove all cards and stop all timers (for example when the account changes).
    clear() {
      dismissTimers.forEach((timer) => clearTimeout(timer));
      dismissTimers.clear();
      if (disposed || snapshot.length === 0) return;
      snapshot = [];
      emit();
    },

    // Shut the store down for good: stop timers, forget listeners and cards.
    dispose() {
      if (disposed) return;
      disposed = true;
      dismissTimers.forEach((timer) => clearTimeout(timer));
      dismissTimers.clear();
      listeners.clear();
      snapshot = [];
    },
  };
}
