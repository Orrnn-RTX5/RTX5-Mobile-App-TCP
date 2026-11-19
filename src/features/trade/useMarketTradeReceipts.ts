// =============================================================================
// FILE: src/features/trade/useMarketTradeReceipts.ts
//
// WHAT THIS FILE DOES (in simple words):
// React hook that owns the live toast/receipt stack controller for market-order
// submissions on a trading screen. Gives callers a `createTradeReceipt` helper
// that assigns a unique `queueId`, binds session-staleness checks, and clears
// all visible receipts automatically if the user switches accounts or unmounts.
//
// WORDS USED:
// - Cache namespace: A unique string representing the active broker + account
//   session; when it changes, receipts from the previous account are wiped.
// =============================================================================

import { useCallback, useEffect, useState } from 'react';
import { captureActiveBrokerSessionProvenance, subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { isMarketOrderFeedbackCurrent } from '../../api/orders/marketOrderFeedback';
import { createChartTradeReceiptStackController } from '../chart/components/chartTradeReceiptStackController';
import type { TradeSide } from '../../domain/tradeSide';
import { createMarketTradeReceiptCallbacks } from './marketTradeReceiptCallbacks';

// Monotonic counter giving every submitted market order a unique receipt queue ID.
let nextMarketReceiptId = 1;

// Owns a per-screen market-order receipt stack controller and clears it on account switch or unmount.
export function useMarketTradeReceipts() {
  // Create one stable receipt stack controller instance for the lifetime of this screen.
  const [controller] = useState(createChartTradeReceiptStackController);

  // Clear all receipts immediately whenever the active broker/account namespace changes or screen unmounts.
  useEffect(() => {
    let namespace = captureActiveBrokerSessionProvenance()?.cacheNamespace;
    const unsubscribe = subscribeActiveBrokerSession(() => {
      const nextNamespace = captureActiveBrokerSessionProvenance()?.cacheNamespace;
      if (nextNamespace !== namespace) {
        namespace = nextNamespace;
        controller.clear();
      }
    });

    return () => { unsubscribe(); controller.clear(); };
  }, [controller]);

  // Creates lifecycle callbacks for a single new market order tied to the active session namespace.
  const createTradeReceipt = useCallback((
    trade: { side: TradeSide; symbol: string; volume: number },
    namespace: string,
  ) => createMarketTradeReceiptCallbacks(
    controller,
    { ...trade, queueId: nextMarketReceiptId++, status: 'pending' },
    () => isMarketOrderFeedbackCurrent(namespace),
  ), [controller]);

  return { controller, createTradeReceipt };
}
