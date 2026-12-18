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
import { installAndroidKeyboardGlideCoalescedSubscribe } from './storeBurstCoalescer';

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
export const usePendingOrdersState = create<PendingOrdersState>((_set, _get, api) => (
  installAndroidKeyboardGlideCoalescedSubscribe(api),
  {
    cacheNamespace: '', orders: EMPTY_PENDING_ORDERS, revision: 0,
  }
));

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

// Deterministic newest-first comparator for pending orders with ticket-ID tie-breaker so rows never jump on polls/ticks.
const comparePendingOrdersNewestFirst = (a: PendingOrderReadModel, b: PendingOrderReadModel): number =>
  (b.timeSetup - a.timeSetup) || (a.ticket - b.ticket);

// Parses a finite numeric `stateVersion` when present; returns null for missing, blank, or non-finite values.
const parseFiniteStateVersion = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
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

  // Deduplicate by ticket before sorting so list consumers never receive duplicate React keys.
  // Prefer the higher finite `stateVersion`, breaking ties or missing versions in favor of the later row.
  const dedupedByTicket = new Map<number, PendingOrderReadModel>();
  for (const order of orders) {
    if (removed.has(order.ticket) || order.status.toLowerCase() !== 'pending') continue;
    const existing = dedupedByTicket.get(order.ticket);
    if (!existing) {
      dedupedByTicket.set(order.ticket, order);
      continue;
    }
    const existingVersion = parseFiniteStateVersion(existing.stateVersion);
    const nextVersion = parseFiniteStateVersion(order.stateVersion);
    if (existingVersion !== null && nextVersion !== null) {
      if (nextVersion >= existingVersion) {
        dedupedByTicket.set(order.ticket, order);
      }
    } else if (existingVersion === null) {
      dedupedByTicket.set(order.ticket, order);
    }
  }

  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,

    // Keep only unique `'pending'` orders that have not been tombstoned in `removed`, deterministically sorted.
    orders: Array.from(dedupedByTicket.values()).sort(comparePendingOrdersNewestFirst),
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
    orders: [...orders.filter(row => row.ticket !== order.ticket), order].sort(comparePendingOrdersNewestFirst),
    revision: state.revision + 1,
  });
}

// Tombstones `ticket` for `owner.cacheNamespace` and removes it from `state.orders`.
export function removePendingOrder(owner: ActiveBrokerSessionOwnerStamp, ticket: number): void {
  removePendingOrdersBatch(owner, [ticket]);
}

// Atomically tombstones and removes a batch of pending order tickets in a single store update.
export function removePendingOrdersBatch(owner: ActiveBrokerSessionOwnerStamp, tickets: readonly number[]): void {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner) || tickets.length === 0) return;
  const removed = removedFor(owner.cacheNamespace);
  const ticketSet = new Set<number>();
  for (const ticket of tickets) {
    if (!Number.isSafeInteger(ticket) || ticket <= 0) continue;
    ticketSet.add(ticket);
    removed.add(ticket);
    if (removed.size > 2000) removed.delete(removed.values().next().value!);
  }

  if (ticketSet.size === 0) return;
  const state = usePendingOrdersState.getState();
  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,
    orders: state.cacheNamespace === owner.cacheNamespace
      ? state.orders.filter(row => !ticketSet.has(row.ticket))
      : [],
    revision: state.revision + 1,
  });
}

// Restores failed or unattempted pending orders after an optimistic bulk removal.
export function rollbackPendingOrderRemoval(
  owner: ActiveBrokerSessionOwnerStamp,
  ordersToRestore: readonly PendingOrderReadModel[],
): void {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner) || ordersToRestore.length === 0) return;
  const removed = removedFor(owner.cacheNamespace);
  const restoreByTicket = new Map<number, PendingOrderReadModel>();
  for (const order of ordersToRestore) {
    if (!Number.isSafeInteger(order.ticket) || order.ticket <= 0) continue;
    removed.delete(order.ticket);
    restoreByTicket.set(order.ticket, order);
  }

  if (restoreByTicket.size === 0) return;
  const state = usePendingOrdersState.getState();
  const current = state.cacheNamespace === owner.cacheNamespace ? state.orders : [];
  const merged = [
    ...current.filter(row => !restoreByTicket.has(row.ticket)),
    ...restoreByTicket.values(),
  ].sort(comparePendingOrdersNewestFirst);
  usePendingOrdersState.setState({
    cacheNamespace: owner.cacheNamespace,
    orders: merged,
    revision: state.revision + 1,
  });
}

/** Clears session-scoped pending order ledger and tombstones on logout or account switch. */
export function resetPendingOrdersSessionState(): void {
  terminalTickets.clear();
  usePendingOrdersState.setState((state) => ({
    cacheNamespace: '',
    orders: EMPTY_PENDING_ORDERS,
    revision: state.revision + 1,
  }));
}
