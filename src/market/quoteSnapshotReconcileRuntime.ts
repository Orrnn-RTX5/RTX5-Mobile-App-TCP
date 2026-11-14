// ============================================================================
// FILE: src/market/quoteSnapshotReconcileRuntime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a lightweight in-memory pub/sub channel so the live quotes
//   WebSocket service can notify foreground quote-snapshot consumers whenever
//   a validated socket reconnects and restores its symbol subscriptions for an
//   `ActiveBrokerSessionIdentity`.
// ============================================================================

// Type representing the active `{ brokerId, accountLogin, sessionEpoch }` session identity.
import type { ActiveBrokerSessionIdentity } from '../state/activeBrokerSession';

// Listener callback signature invoked when a quote snapshot reconciliation is requested.
type QuoteSnapshotReconcileListener = (identity: ActiveBrokerSessionIdentity) => void;

// Set of currently subscribed listener callbacks.
const listeners = new Set<QuoteSnapshotReconcileListener>();

/** Emitted after a validated socket has reconnected and restored its demand. */
// Broadcasts `identity` to a snapshot copy of all registered listeners.
export const requestQuoteSnapshotReconcile = (
  identity: ActiveBrokerSessionIdentity,
): void => {
  for (const listener of [...listeners]) {
    listener(identity);
  }
};

// Registers `listener` to be notified on reconnect reconciliation and returns an unsubscribe cleanup function.
export const subscribeQuoteSnapshotReconcile = (
  listener: QuoteSnapshotReconcileListener,
): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// Test-only helper that removes all registered listeners.
export const __resetQuoteSnapshotReconcileForTests = (): void => {
  listeners.clear();
};
