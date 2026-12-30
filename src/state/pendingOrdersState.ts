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

// Per-namespace TTL tombstone map of tickets that have been cancelled, filled, or expired.
const TERMINAL_PENDING_TICKET_TTL_MS = 60_000;
const terminalTickets = new Map<string, Map<number, number>>();

// Returns (and lazily creates) the bounded TTL tombstone map for `namespace` (keeping at most 16 namespaces).
const removedFor = (namespace: string): Map<number, number> => {
  let tickets = terminalTickets.get(namespace);
  if (!tickets) {
    tickets = new Map();
    terminalTickets.set(namespace, tickets);
    if (terminalTickets.size > 16) terminalTickets.delete(terminalTickets.keys().next().value!);
  }

  return tickets;
};

const isTicketTombstoned = (removed: Map<number, number>, ticket: number, now = Date.now()): boolean => {
  const expiresAt = removed.get(ticket);
  if (expiresAt === undefined) return false;
  if (expiresAt <= now) {
    removed.delete(ticket);
    return false;
  }
  return true;
};

const pruneExpiredTombstones = (removed: Map<number, number>, now = Date.now()): void => {
  for (const [ticket, expiresAt] of removed.entries()) {
    if (expiresAt <= now) {
      removed.delete(ticket);
    }
  }
};

// Deterministic newest-first comparator for pending orders with ticket-ID tie-breaker so rows never jump on polls/ticks.
const comparePendingOrdersNewestFirst = (a: PendingOrderReadModel, b: PendingOrderReadModel): number =>
  (b.timeSetup - a.timeSetup) || (a.ticket - b.ticket);

type ParsedStateVersion =
  | { kind: 'bigint'; value: bigint }
  | { kind: 'digits'; negative: boolean; digits: string }
  | { kind: 'number'; value: number };

const INTEGER_STATE_VERSION_PATTERN = /^([+-]?)(\d+)$/;

const stripLeadingZeroDigits = (digits: string): string => {
  let index = 0;
  while (index < digits.length - 1 && digits.charCodeAt(index) === 48) {
    index += 1;
  }
  return index > 0 ? digits.slice(index) : digits;
};

/**
 * Pure arbitrary-precision unsigned integer string comparator (length then lexicographical),
 * used as a 64-bit-safe fallback whenever `BigInt` is unavailable.
 */
export function compareUnsignedDigitStrings(left: string, right: string): -1 | 0 | 1 {
  const a = stripLeadingZeroDigits(left);
  const b = stripLeadingZeroDigits(right);
  if (a.length !== b.length) return a.length < b.length ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// Parses a `stateVersion` without 53-bit `Number()` precision loss for 64-bit integer strings.
const parseStateVersion = (value: unknown): ParsedStateVersion | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === 'bigint') {
    return { kind: 'bigint', value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    if (Number.isSafeInteger(value)) {
      if (typeof BigInt === 'function') {
        return { kind: 'bigint', value: BigInt(value) };
      }
      return { kind: 'digits', negative: value < 0, digits: String(Math.abs(value)) };
    }
    return { kind: 'number', value };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const intMatch = INTEGER_STATE_VERSION_PATTERN.exec(trimmed);
    if (intMatch) {
      if (typeof BigInt === 'function') {
        try {
          return { kind: 'bigint', value: BigInt(trimmed) };
        } catch {
          // Fall through to pure-digit comparison if runtime BigInt parsing fails.
        }
      }
      const digits = stripLeadingZeroDigits(intMatch[2]);
      const negative = intMatch[1] === '-' && digits !== '0';
      return { kind: 'digits', negative, digits };
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? { kind: 'number', value: parsed } : null;
  }
  return null;
};

/**
 * Compares two `stateVersion` values (64-bit integer strings, numbers, or bigints)
 * without 53-bit IEEE-754 precision loss. Returns `-1` if `left < right`, `0` if equal,
 * `1` if `left > right`, or `null` if either value is missing/non-numeric.
 */
export function comparePendingOrderStateVersions(
  left: unknown,
  right: unknown,
): -1 | 0 | 1 | null {
  const a = parseStateVersion(left);
  const b = parseStateVersion(right);
  if (!a || !b) return null;

  if (a.kind === 'bigint' && b.kind === 'bigint') {
    return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  }
  if (a.kind === 'digits' && b.kind === 'digits') {
    if (a.negative !== b.negative) return a.negative ? -1 : 1;
    const mag = compareUnsignedDigitStrings(a.digits, b.digits);
    return a.negative ? (mag === 0 ? 0 : mag === 1 ? -1 : 1) : mag;
  }

  const numA =
    a.kind === 'bigint'
      ? Number(a.value)
      : a.kind === 'digits'
        ? Number((a.negative ? '-' : '') + a.digits)
        : a.value;
  const numB =
    b.kind === 'bigint'
      ? Number(b.value)
      : b.kind === 'digits'
        ? Number((b.negative ? '-' : '') + b.digits)
        : b.value;
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return null;
  return numA < numB ? -1 : numA > numB ? 1 : 0;
}

// Commits a full pending-orders snapshot if `owner` is current. If a WebSocket event
// bumped `state.revision` while the REST poll was in flight, merge the REST rows with
// the newer in-memory WS orders (preferring higher `stateVersion` per ticket and honoring
// active TTL tombstones) instead of discarding the entire REST snapshot.
export function publishPendingOrdersSnapshot(
  owner: ActiveBrokerSessionOwnerStamp, orders: PendingOrderReadModel[], startedRevision?: number,
): void {
  if (!isActiveBrokerSessionOwnerStampCurrent(owner)) return;
  const state = usePendingOrdersState.getState();
  const now = Date.now();
  const removed = removedFor(owner.cacheNamespace);
  pruneExpiredTombstones(removed, now);

  const concurrentWsMutation =
    startedRevision !== undefined &&
    state.revision !== startedRevision &&
    state.cacheNamespace === owner.cacheNamespace;

  // Deduplicate by ticket before sorting so list consumers never receive duplicate React keys.
  // Prefer the higher finite `stateVersion`, breaking ties or missing versions in favor of the later row.
  const dedupedByTicket = new Map<number, PendingOrderReadModel>();
  const mergeCandidate = (order: PendingOrderReadModel, preferExistingOnTie = false) => {
    if (isTicketTombstoned(removed, order.ticket, now) || order.status.toLowerCase() !== 'pending') return;
    const existing = dedupedByTicket.get(order.ticket);
    if (!existing) {
      dedupedByTicket.set(order.ticket, order);
      return;
    }
    const hasExistingVersion = parseStateVersion(existing.stateVersion) !== null;
    const versionCmp = comparePendingOrderStateVersions(order.stateVersion, existing.stateVersion);
    if (versionCmp !== null) {
      if (preferExistingOnTie ? versionCmp > 0 : versionCmp >= 0) {
        dedupedByTicket.set(order.ticket, order);
      }
    } else if (!preferExistingOnTie && !hasExistingVersion) {
      dedupedByTicket.set(order.ticket, order);
    }
  };

  if (concurrentWsMutation) {
    // Preserve newer WS-upserted orders while still folding in REST rows that arrived concurrently.
    for (const currentOrder of state.orders) {
      mergeCandidate(currentOrder, false);
    }
    for (const order of orders) {
      mergeCandidate(order, true);
    }
  } else {
    for (const order of orders) {
      mergeCandidate(order, false);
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
  if (!isActiveBrokerSessionOwnerStampCurrent(owner) || isTicketTombstoned(removedFor(owner.cacheNamespace), order.ticket)) return;
  const state = usePendingOrdersState.getState();
  const orders = state.cacheNamespace === owner.cacheNamespace ? state.orders : [];
  const old = orders.find(row => row.ticket === order.ticket);

  // Reject out-of-order updates carrying an older 64-bit-safe `stateVersion`.
  const versionCmp = old ? comparePendingOrderStateVersions(order.stateVersion, old.stateVersion) : null;
  if (versionCmp !== null && versionCmp < 0) return;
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
  const now = Date.now();
  const removed = removedFor(owner.cacheNamespace);
  pruneExpiredTombstones(removed, now);
  const ticketSet = new Set<number>();
  const expiresAt = now + TERMINAL_PENDING_TICKET_TTL_MS;
  for (const ticket of tickets) {
    if (!Number.isSafeInteger(ticket) || ticket <= 0) continue;
    ticketSet.add(ticket);
    removed.delete(ticket);
    removed.set(ticket, expiresAt);
    if (removed.size > 2000) removed.delete(removed.keys().next().value!);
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
