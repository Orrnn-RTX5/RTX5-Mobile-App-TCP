// ============================================================================
// FILE: src/market/quoteLivenessRuntime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Provides a lightweight, zero-dependency event bridge from the WebSocket
//   quote stream gate (`QuotesWebSocketService.acceptNormalizedTick`) to the
//   in-memory quote snapshot store (`useLiveQuotes.ts`).
//
// WHY WE NEED IT:
//   When the broker streams healthy, executable ticks whose `(timestamp,
//   sequence, bid, ask)` match the previous accepted tick (flat price stretch,
//   periodic rebroadcast, or same-second Unix-second resolution), the stream
//   integrity gate drops the duplicate from full tick processing so UI rows
//   and candles do not re-render redundantly. Without notifying the per-symbol
//   snapshot cache that the backend is still actively delivering that symbol's
//   quote, the symbol's `lastReceivedAt` would freeze and falsely trip the 15s
//   per-symbol `STALE` indicator even while the backend is live and healthy.
// ============================================================================

export interface HealthyDuplicateQuoteLivenessEvent {
  symbol: string;
  rawSymbol?: string;
  bid: number;
  ask: number;
  receivedAt: number;
  stale?: boolean;
  degraded?: boolean;
  tradable?: boolean;
  sourceMismatch?: boolean;
  marketState?: string;
}

type HealthyDuplicateQuoteLivenessListener = (
  event: HealthyDuplicateQuoteLivenessEvent,
) => void;

const listeners = new Set<HealthyDuplicateQuoteLivenessListener>();

export const subscribeHealthyDuplicateQuoteLiveness = (
  listener: HealthyDuplicateQuoteLivenessListener,
): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const notifyHealthyDuplicateQuoteLiveness = (
  event: HealthyDuplicateQuoteLivenessEvent,
): void => {
  if (listeners.size === 0) return;
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // One failing liveness listener must never disrupt quote processing.
    }
  });
};
