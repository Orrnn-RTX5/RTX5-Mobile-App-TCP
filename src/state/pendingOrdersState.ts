// ============================================================================
// FILE: src/state/pendingOrdersState.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Session-isolated Zustand store (`usePendingOrdersState`) managing the
//   active pending orders ledger (`orders`, `cacheNamespace`, `revision`):
//     1. `publishPendingOrdersSnapshot(owner, orders, startedRevision)`:
//        Commits a full REST snapshot of pending orders only if `owner` is
//        still current and `state.revision` has not advanced since the request
//        started (preventing a slow REST poll from overwriting a newer
//        WebSocket event or cancellation), while filtering out any ticket
//        already recorded as terminal in `terminalTickets`.
//     2. `upsertPendingOrder(owner, order)`: Inserts or updates a single
//        pending order (guarding against stale `stateVersion` numbers and
//        terminal tombstones) and sorts newest-first by `timeSetup`.
//     3. `removePendingOrder(owner, ticket)`: Records `ticket` in the
//        namespace's `terminalTickets` tombstone set and removes it from
//        `state.orders`.
//
// WHAT THIS DOES IN THE UI:
//   - Powers the "Orders" list on the Trade screen (`TradeScreen`) and pending
//     order price levels on the Chart screen, ensuring cancelled or triggered
//     pending orders disappear immediately and never flash back from late polls.
// ============================================================================

// Zustand store factory.
import { create } from 'zustand';

// Normalized read model for a single pending order.
import type { PendingOrderReadModel } from '../api/orders/pendingOrders';

// Strong session owner-stamp validator and type.
import { isActiveBrokerSessionOwnerStampCurrent, type ActiveBrokerSessionOwnerStamp } from './activeBrokerSession';

// Shared empty array constant so selectors return a stable reference when no pending orders exist.
export const EMPTY_PENDING_ORDERS: PendingOrderReadModel[] = [];

// Shape of the `usePendingOrdersState` Zustand store.
type PendingOrdersState = {
  // Active session `cacheNamespace` that owns the current `orders` array.
  cacheNamespace: string;

  // UI: List of active pending orders sorted newest-first by `timeSetup`.
  orders: PendingOrderReadModel[];

  // Monotonic counter incremented on every snapshot, upsert, or removal.
  revision: number;
};

// Global Zustand store for active pending orders.
export const usePendingOrdersState = create<PendingOrdersState>(() => ({
  cacheNamespace: '', orders: EMPTY_PENDING_ORDERS, revision: 0,
}));

// Per-namespace tombstone map of tickets that have been cancelled, filled, or expired.
const terminalTickets = new Map<string, Set<number>>();

// Returns (and lazily creates) the bounded tombstone set for `namespace` (keeping at most 16 namespaces).
const removedFor = (namespace: string): Set<number> => {
  let tickets = terminalTickets.get(namespace);
  if (!tickets) {
    tickets = new Set();
    terminalTickets.set(namespace, tickets);
    if (terminalTickets.size > 16) terminalTickets.delete(terminalTickets.keys().next().value!);
  }

  return tickets;
};

// Commits a full pending-orders snapshot if `owner` is current and `startedRevision` has not been superseded.
export function publishPendingOrdersSnapshot(
  owner: ActiveBrokerSessionOwnerStamp, orders: PendingOrderReadModel[], startedRevision?: number,
): void {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
  const state = usePendingOrdersState.getState();

  // A delayed REST response cannot overwrite a newer order event or mutation.
  if (startedRevision !== undefined && state.revision !== startedRevision) return;
  const removed = removedFor(owner.cacheNamespace);
  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,

    // Keep only `'pending'` orders that have not been tombstoned in `removed`.
    orders: orders.filter(order => !removed.has(order.ticket) && order.status.toLowerCase() === 'pending'),
    revision: state.revision + 1,
  });
}

// Inserts or updates a single pending order in the active session's ledger, sorted newest-first.
export function upsertPendingOrder(owner: ActiveBrokerSessionOwnerStamp, order: PendingOrderReadModel): void {
  // Ignore stale sessions or tickets already tombstoned as terminal.
  if (!isActiveBrokerSessionOwnerStampCurrent(owner) || removedFor(owner.cacheNamespace).has(order.ticket)) return;
  const state = usePendingOrdersState.getState();
  const orders = state.cacheNamespace === owner.cacheNamespace ? state.orders : [];
  const old = orders.find(row => row.ticket === order.ticket);

  // Reject out-of-order updates carrying an older `stateVersion`.
  if (old?.stateVersion && order.stateVersion && Number(order.stateVersion) < Number(old.stateVersion)) return;
  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,
    orders: [...orders.filter(row => row.ticket !== order.ticket), order].sort((a, b) => b.timeSetup - a.timeSetup),
    revision: state.revision + 1,
  });
}

// Tombstones `ticket` for `owner.cacheNamespace` and removes it from `state.orders`.
export function removePendingOrder(owner: ActiveBrokerSessionOwnerStamp, ticket: number): void {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
  const removed = removedFor(owner.cacheNamespace);
  removed.add(ticket);

  // Cap per-namespace tombstones at 2,000 tickets.
  if (removed.size > 2000) removed.delete(removed.values().next().value!);
  const state = usePendingOrdersState.getState();
  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,
    orders: state.cacheNamespace === owner.cacheNamespace ? state.orders.filter(row => row.ticket !== ticket) : [],
    revision: state.revision + 1,
  });
}
