// =============================================================================
// FILE: src/ui/components/useConfirmedTradeReceiptAutoDismiss.ts
// PURPOSE: React hook that automatically dismisses broker-confirmed trade
//   execution receipts after 5 seconds (`CONFIRMED_TRADE_RECEIPT_VISIBLE_MS`).
// UI ROLE:
//   - Only starts an auto-close timer when `resolveConfirmedTradeReceipt(state)`
//     returns a valid confirmed fill receipt. Order rejections and unconfirmed
//     ("Confirmation Pending") warnings return `receiptKey = null` and stay on
//     screen until the trader explicitly dismisses them.
//   - Keys each timer by `ticket:side:executedAt` (`receiptKey`) and verifies
//     `activeReceiptKeyRef.current === receiptKey` before calling `onClose()`,
//     guaranteeing that an older fill's timer can never prematurely close a
//     newer trade receipt.
// =============================================================================

// Import `useEffect` (to manage the 5-second timeout lifecycle) and `useRef` (to track the active receipt identity).
import { useEffect, useRef } from 'react';

// Import the confirmed receipt validator and input type.
import {
  resolveConfirmedTradeReceipt,
  type TradeFeedbackPresentationInput,
} from './tradeFeedbackPresentation';

// Duration (5,000ms = 5 seconds) that a confirmed trade receipt stays visible before auto-dismissing.
export const CONFIRMED_TRADE_RECEIPT_VISIBLE_MS = 5_000;

// Extend `TradeFeedbackPresentationInput` with an optional `executedAt` timestamp to distinguish consecutive fills.
type TimedTradeFeedbackState = TradeFeedbackPresentationInput & {
  executedAt?: string;
};

// Build a unique composite key (`"ticket:side:executedAt"`) for a confirmed trade receipt, or `null` if not a confirmed fill.
const resolveConfirmedTradeReceiptKey = (
  state: TimedTradeFeedbackState,
): string | null => {
  // Validate whether `state` represents a complete, broker-confirmed fill.
  const receipt = resolveConfirmedTradeReceipt(state);

  // Do not auto-dismiss rejections, hidden states, or unconfirmed submissions.
  if (!receipt) return null;

  // Combine ticket ID, order side, and execution timestamp into a unique receipt key.
  return [
    String(state.ticket).trim(),
    receipt.side,
    String(state.executedAt ?? ''),
  ].join(':');
};

/**
 * Automatically closes only broker-confirmed execution receipts. Rejections
 * and confirmation-pending warnings stay visible until the trader dismisses
 * them, while pressing Done still closes a confirmed receipt immediately.
 */
export const useConfirmedTradeReceiptAutoDismiss = (
  state: TimedTradeFeedbackState,
  onClose: () => void,
): void => {
  // Compute the current confirmed receipt identity key (`null` if none).
  const receiptKey = resolveConfirmedTradeReceiptKey(state);

  // Keep the latest `receiptKey` in a ref so the timeout callback can verify it is still the active receipt.
  const activeReceiptKeyRef = useRef(receiptKey);
  activeReceiptKeyRef.current = receiptKey;

  // Start a 5-second auto-dismiss timer whenever a non-null `receiptKey` becomes active.
  useEffect(() => {
    if (!receiptKey) return undefined;

    const timer = setTimeout(() => {
      // A previous receipt's timer must never dismiss a newer fill.
      if (activeReceiptKeyRef.current === receiptKey) {
        onClose();
      }
    }, CONFIRMED_TRADE_RECEIPT_VISIBLE_MS);

    // Clear the timer immediately if the user taps "Done", a newer fill arrives, or the host unmounts.
    return () => clearTimeout(timer);
  }, [onClose, receiptKey]);
};
