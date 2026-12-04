// =============================================================================
// FILE: src/features/trade/pendingBulkFlow.ts
//
// WHAT THIS FILE DOES (in simple words):
// Executes Pending Order bulk cancellations immediately (without routing to a
// separate confirmation screen), mirroring `closeBulkPositionsImmediately`:
//   1. Guards investor read-only mode and active broker session ownership.
//   2. Optimistically removes all matched pending orders in one atomic store
//      update so both the Trade tab and Chart WebView update instantaneously.
//   3. Sequentially cancels each matched ticket via `runBulkPendingCancellation`
//      with strict session-switch and fatal-error fencing.
//   4. Rolls back any failed or unattempted orders, invalidates pending-order
//      queries once, and surfaces an alert only if an error occurred.
// =============================================================================

import { Alert } from 'react-native';

import { StaleBrokerSessionError } from '../../api/brokerApi';
import { cancelPendingOrder, type PendingOrderReadModel } from '../../api/orders/pendingOrders';
import { classifyTradingError } from '../../api/tradingErrors';
import { blockInvestorTradeAction } from '../../hooks/useInvestorReadOnlySession';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../bar-replay/liveOrderGuard';
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';
import { appQueryClient } from '../../state/providers/AppProviders';
import {
  captureActiveBrokerSessionOwnerStamp,
  isActiveBrokerSessionOwnerStampCurrent,
  type ActiveBrokerSessionOwnerStamp,
} from '../../state/activeBrokerSession';
import {
  removePendingOrdersBatch,
  rollbackPendingOrderRemoval,
  usePendingOrdersState,
} from '../../state/pendingOrdersState';
import {
  runBulkPendingCancellation,
  selectPendingOrdersForBulk,
  type PendingBulkMode,
} from './pendingBulkCancel';

const PENDING_BULK_INVALIDATION_KEYS = ['pendingOrders', 'ordersByLogin', 'accountOrders'] as const;

let pendingBulkInvalidationTimer: ReturnType<typeof setTimeout> | null = null;

export interface CancelBulkPendingOrdersOptions {
  orders?: readonly PendingOrderReadModel[];
  owner?: ActiveBrokerSessionOwnerStamp | null;
  translate?: (key: string) => string;
}

/**
 * Immediately cancels all pending orders matching `mode` ('all' | 'buy' | 'sell')
 * without opening a confirmation screen. Optimistically removes matched orders
 * in one batch and rolls back any tickets that fail or were not attempted.
 */
export function cancelBulkPendingOrdersImmediately(
  mode: PendingBulkMode,
  options: CancelBulkPendingOrdersOptions = {},
): Promise<boolean> {
  const t = options.translate ?? ((key: string) => key);

  if (isLiveTradingBlockedByReplay()) {
    Alert.alert('Bar Replay Active', REPLAY_TRADING_DISABLED_TOOLTIP);
    return Promise.resolve(false);
  }

  if (blockInvestorTradeAction(t)) {
    return Promise.resolve(false);
  }

  const owner = options.owner ?? captureActiveBrokerSessionOwnerStamp();
  if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) {
    return Promise.resolve(false);
  }

  const storeState = usePendingOrdersState.getState();
  const sourceOrders = options.orders
    ?? (storeState.cacheNamespace === owner.cacheNamespace ? storeState.orders : []);
  const targets = selectPendingOrdersForBulk(sourceOrders, mode, owner.accountLogin);
  if (targets.length === 0) {
    return Promise.resolve(false);
  }

  const snapshots = targets.map((order) => ({ ...order }));
  const snapshotByTicket = new Map<number, PendingOrderReadModel>(
    snapshots.map((order) => [order.ticket, order]),
  );

  // Optimistically remove all matched pending orders in one atomic store update
  // so Trade rows and Chart pending-order lines vanish immediately.
  removePendingOrdersBatch(
    owner,
    snapshots.map((order) => order.ticket),
  );

  return runBulkPendingCancellation(snapshots, {
    namespace: owner.cacheNamespace,
    accountLogin: owner.accountLogin,
    assertCurrent: () => {
      if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
        throw new StaleBrokerSessionError();
      }
    },
    getPendingOrders: () => snapshots,
    cancel: (ticket) => cancelPendingOrder(ticket),
  })
    .then((summary) => {
      if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
        return false;
      }

      const restoreOrders: PendingOrderReadModel[] = [];
      let firstError: unknown = summary.stopError;
      for (const result of summary.results) {
        if (result.outcome === 'failed' || result.outcome === 'not-attempted') {
          const snapshot = snapshotByTicket.get(result.ticket);
          if (snapshot) restoreOrders.push(snapshot);
          if (firstError === null && result.reason !== undefined) {
            firstError = result.reason;
          }
        }
      }

      if (restoreOrders.length > 0) {
        rollbackPendingOrderRemoval(owner, restoreOrders);
      }

      if (pendingBulkInvalidationTimer) {
        clearTimeout(pendingBulkInvalidationTimer);
      }
      pendingBulkInvalidationTimer = setTimeout(() => {
        pendingBulkInvalidationTimer = null;
        if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
        void invalidateSessionQueryRoots(
          appQueryClient,
          owner.cacheNamespace,
          PENDING_BULK_INVALIDATION_KEYS,
        );
      }, 300);

      if (restoreOrders.length > 0 && firstError !== null) {
        const feedback = classifyTradingError(firstError, { action: 'cancel-pending-order' });
        Alert.alert(t(feedback.title), t(feedback.message));
      }

      return summary.cancelled > 0;
    })
    .catch((error) => {
      if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
        rollbackPendingOrderRemoval(owner, snapshots);
        const feedback = classifyTradingError(error, { action: 'cancel-pending-order' });
        Alert.alert(t(feedback.title), t(feedback.message));
      }

      return false;
    });
}
