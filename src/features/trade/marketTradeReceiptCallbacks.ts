// =============================================================================
// FILE: src/features/trade/marketTradeReceiptCallbacks.ts
//
// WHAT THIS FILE DOES (in simple words):
// Creates the `onSuccess`, `onError`, and `onSettled` callback handlers for a
// single live market-order request so its status toast/receipt card updates
// accurately (`pending` -> `confirmed`, `unconfirmed`, `failed`, or `cancelled`).
//
// HOW IT WORKS:
// - Immediately puts the order into the receipt stack as `pending`.
// - Uses a local `settled` guard so the receipt transitions at most once even if
//   multiple callbacks fire or network responses return out of order.
// - Checks `isCurrent()` so if the user switched accounts or left the session
//   before the server answered, the receipt is marked `cancelled` instead of
//   showing stale feedback for the wrong account.
// - Distinguishes definite broker rejections (HTTP rejection / rate-limit) from
//   ambiguous failures (timeouts / HTTP 202 pending) where the broker might
//   still have executed the trade (`unconfirmed`).
// =============================================================================

import { classifyTradingError } from '../../api/tradingErrors';
import { resolveBrokerExecutionEvidence } from '../../api/orders/executionEvidence';
import type {
  ChartTradeQueueEvent,
  ChartTradeQueueFeedback,
  ChartTradeReceiptStackController,
} from '../chart/components/chartTradeReceiptStackController';

// Creates lifecycle callbacks for one market order so its toast/receipt updates cleanly at most once.
/** Each request owns one immutable receipt, even when responses arrive out of order. */
export function createMarketTradeReceiptCallbacks(
  controller: ChartTradeReceiptStackController,
  event: ChartTradeQueueEvent,
  isCurrent: () => boolean,
) {
  // Show a pending receipt immediately; `settled` guarantees we only finalize this receipt once.
  let settled = false;
  controller.applyEvent({ ...event, status: 'pending' });

  // Applies the final status to this order's receipt if it is still visible in the stack.
  const finish = (
    status: ChartTradeQueueEvent['status'],
    feedback?: ChartTradeQueueFeedback,
  ) => {
    if (settled) return;
    settled = true;
    if (!controller.getSnapshot().some(row => row.queueId === event.queueId)) return;
    controller.applyEvent({ ...event, status: isCurrent() ? status : 'cancelled', feedback });
  };

  // Classifies transport/broker errors into definite failures vs ambiguous unconfirmed submissions.
  const onError = (error: unknown) => {
    const feedback = classifyTradingError(error, { action: 'place-order' });
    const definitivelyRejected = feedback.status !== 202
      && (feedback.kind === 'backend-rejection' || feedback.kind === 'rate-limit');
    finish(definitivelyRejected ? 'failed' : 'unconfirmed', {
      visible: true, type: 'error', title: feedback.title, message: feedback.message,
      side: event.side, symbol: event.symbol, volume: event.volume,
    });
  };

  // Return mutation lifecycle handlers consumed by the order-placement request.
  return {
    // Handles HTTP 2xx replies, checking both explicit body rejection statuses and broker fill evidence.
    onSuccess(data: any) {
      if (['rejected', 'failed', 'error'].includes(String(data?.status ?? '').trim().toLowerCase())) {
        onError({ status: 400, data: { message: data?.comment || `Server returned status: ${data?.status}` } });
        return;
      }

      const evidence = resolveBrokerExecutionEvidence(data);
      finish(evidence.confirmed ? 'confirmed' : 'unconfirmed', {
        visible: true, type: 'success', executionConfirmed: evidence.confirmed,
        title: evidence.confirmed ? 'Order Executed' : 'Order Submitted — Confirmation Pending',
        side: event.side, symbol: event.symbol, volume: event.volume,
        ...(evidence.ticket !== undefined ? { ticket: String(evidence.ticket) } : {}),
        ...(evidence.executionPrice !== undefined ? { price: evidence.executionPrice } : {}),
      });
    },
    onError,

    // Safety fallback: if the request ends without success or error, mark the receipt cancelled.
    onSettled() { finish('cancelled'); },
  };
}
