// ============================================================================
// FILE: src/state/tcpBrokerSwitchEvents.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// Lightweight zero-dependency event bus notified whenever the local Binary TCP
// bridge (`127.0.0.1:18404`) finishes switching its upstream broker target via
// `POST /api/tcp-client/switch-broker`.
//
// WHY IT EXISTS:
// Guest broker selection (`selectGuestBroker`) and background directory
// reconciliation can switch the TCP bridge asynchronously after JS context
// state updates. Subscribing Economic Calendar and Market News to this event
// ensures any pre-switch empty/stale responses from the prior broker (such as
// `orrnn`'s empty calendar) are immediately cleared and reloaded from the newly
// connected broker (such as `buldak`).
// ============================================================================

type TcpBrokerSwitchListener = (brokerId: string) => void;

const listeners = new Set<TcpBrokerSwitchListener>();

/** Notifies subscribers that the local Binary TCP bridge switched to `brokerId`. */
export function emitTcpBrokerSwitched(brokerId: string): void {
  const normalized = String(brokerId ?? '').trim();
  for (const listener of Array.from(listeners)) {
    try {
      listener(normalized);
    } catch {
      // One subscriber error must never prevent other listeners from running.
    }
  }
}

/** Subscribes to completed Binary TCP bridge broker switches and returns an unsubscribe callback. */
export function subscribeTcpBrokerSwitch(listener: TcpBrokerSwitchListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
