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

export interface HealthyDuplicateQuoteLivenessRecord {
  readonly receivedAt: number;
  readonly bid: number;
  readonly ask: number;
}

type HealthyDuplicateQuoteLivenessListener = (
  event: HealthyDuplicateQuoteLivenessEvent,
) => void;

const MAX_HEALTHY_LIVENESS_SYMBOLS = 512;
const listeners = new Set<HealthyDuplicateQuoteLivenessListener>();
const healthyLivenessBySymbol = new Map<string, HealthyDuplicateQuoteLivenessRecord>();

const normalizeLivenessSymbolKey = (symbol: string | undefined): string =>
  typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';

const recordHealthyLiveness = (key: string, record: HealthyDuplicateQuoteLivenessRecord): void => {
  if (!key) return;
  if (healthyLivenessBySymbol.has(key)) {
    healthyLivenessBySymbol.delete(key);
  } else if (healthyLivenessBySymbol.size >= MAX_HEALTHY_LIVENESS_SYMBOLS) {
    const oldestKey = healthyLivenessBySymbol.keys().next().value;
    if (oldestKey !== undefined) {
      healthyLivenessBySymbol.delete(oldestKey);
    }
  }
  healthyLivenessBySymbol.set(key, record);
};

export const getHealthyDuplicateQuoteLiveness = (
  symbol: string | undefined,
): HealthyDuplicateQuoteLivenessRecord | undefined => {
  const key = normalizeLivenessSymbolKey(symbol);
  return key ? healthyLivenessBySymbol.get(key) : undefined;
};

export const resetHealthyDuplicateQuoteLiveness = (): void => {
  healthyLivenessBySymbol.clear();
};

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
  if (
    event.stale !== true &&
    event.degraded !== true &&
    event.tradable !== false &&
    event.sourceMismatch !== true &&
    Number.isFinite(event.receivedAt) &&
    event.receivedAt > 0 &&
    Number.isFinite(event.bid) &&
    Number.isFinite(event.ask)
  ) {
    const record: HealthyDuplicateQuoteLivenessRecord = {
      receivedAt: event.receivedAt,
      bid: event.bid,
      ask: event.ask,
    };
    const canonicalKey = normalizeLivenessSymbolKey(event.symbol);
    if (canonicalKey) {
      recordHealthyLiveness(canonicalKey, record);
    }
    const rawKey = normalizeLivenessSymbolKey(event.rawSymbol);
    if (rawKey && rawKey !== canonicalKey) {
      recordHealthyLiveness(rawKey, record);
    }
  }

  if (listeners.size === 0) return;
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // One failing liveness listener must never disrupt quote processing.
    }
  });
};
