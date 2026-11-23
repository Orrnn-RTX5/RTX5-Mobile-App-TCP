// =============================================================================
// FILE: src/state/useConnectionTelemetryStore.ts
// PURPOSE: Dedicated Zustand telemetry store for live connection status and
//   dual-hop RTT measurements (`wireRttMs` from `/api/tcp-client/status` and
//   `wsLatencyMs` from WebSocket JSON `ping` -> `pong`).
//
// ISOLATION & PERFORMANCE:
//   - Only `<ChartConnectionBadge />`, `<HeaderGatewayPingBadge />`, and
//     `<QuotesPingControl />` observe this store so 3 s RTT ticks never trigger
//     re-renders in the Chart candlestick WebView, order book, or Quotes rows.
//   - Pure TypeScript (no React Native imports) so it runs natively in Node
//     tests.
//   - Automatically resets broker-scoped TCP status and WS latency whenever
//     the active broker session or guest public broker context changes.
// =============================================================================

import { create } from 'zustand';
import { installAndroidKeyboardGlideCoalescedSubscribe } from './storeBurstCoalescer';
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from './activeBrokerSession';
import {
  getPublicBrokerContext,
  subscribePublicBrokerContext,
} from './publicBrokerContext';
import type { ConnectionState, TcpWireStatus } from '../utils/rttFormat';

export type TradeApiHealthState = 'ready' | 'syncing' | 'error';
export type AccountStreamHealthState = 'live' | 'polling';

const MAX_WS_LATENCY_SAMPLES = 100;

export interface ConnectionTelemetryState {
  connectionState: ConnectionState;
  isStale: boolean;
  isOnline: boolean;

  // Source 1: Deployed server / local bridge TCP wire RTT (`/api/tcp-client/status`)
  tcpStatus: TcpWireStatus | null;
  tcpStatusFetchedAt: number | null;

  // Source 2: Mobile WebSocket `ping` -> `pong` RTT (`/ws/v2` or public `/ws/feed`)
  wsLastLatencyMs: number;
  wsAverageLatencyMs: number;
  wsLatencyMeasuredAt: number | null;
  wsLatencySamples: number[];

  // Supplemental diagnostic details shown in the Connection Details sheet
  tradeApiState: TradeApiHealthState;
  accountStreamState: AccountStreamHealthState;

  // Actions
  setConnectionState: (state: ConnectionState) => void;
  setStale: (stale: boolean) => void;
  setOnline: (online: boolean) => void;
  setTcpStatus: (status: TcpWireStatus, fetchedAt?: number) => void;
  clearTcpStatus: () => void;
  recordWsLatency: (latencyMs: number, measuredAt?: number) => void;
  resetWsLatency: () => void;
  setTradeApiState: (state: TradeApiHealthState) => void;
  setAccountStreamState: (state: AccountStreamHealthState) => void;
  resetBrokerTelemetry: () => void;
}

export const useConnectionTelemetryStore = create<ConnectionTelemetryState>((set, _get, api) => (
  installAndroidKeyboardGlideCoalescedSubscribe(api),
  {
    connectionState: 'disconnected',
    isStale: false,
    isOnline: true,

    tcpStatus: null,
    tcpStatusFetchedAt: null,

    wsLastLatencyMs: 0,
    wsAverageLatencyMs: 0,
    wsLatencyMeasuredAt: null,
    wsLatencySamples: [],

    tradeApiState: 'ready',
    accountStreamState: 'polling',

    setConnectionState: (connectionState) =>
      set((prev) => {
        const effectiveState: ConnectionState = prev.isOnline ? connectionState : 'offline';
        if (prev.connectionState === effectiveState) return prev;
        return { connectionState: effectiveState };
      }),

    setStale: (isStale) =>
      set((prev) => (prev.isStale === isStale ? prev : { isStale })),

    setOnline: (isOnline) =>
      set((prev) => {
        if (prev.isOnline === isOnline) {
          if (!isOnline && prev.connectionState !== 'offline') {
            return { connectionState: 'offline', tcpStatus: null, tcpStatusFetchedAt: null };
          }
          return prev;
        }

        if (!isOnline) {
          // Immediately hide any frozen RTT when device goes offline.
          return {
            isOnline: false,
            connectionState: 'offline',
            isStale: false,
            tcpStatus: null,
            tcpStatusFetchedAt: null,
            wsLastLatencyMs: 0,
            wsAverageLatencyMs: 0,
            wsLatencyMeasuredAt: null,
            wsLatencySamples: [],
          };
        }

        return {
          isOnline: true,
          connectionState: prev.connectionState === 'offline' ? 'reconnecting' : prev.connectionState,
        };
      }),

    setTcpStatus: (tcpStatus, fetchedAt = Date.now()) =>
      set((prev) => {
        if (!prev.isOnline) return prev;
        const connected = tcpStatus.connected !== false;
        const nextConnectionState: ConnectionState =
          connected && (prev.connectionState === 'disconnected' || prev.connectionState === 'connecting')
            ? 'connected'
            : prev.connectionState;

        return {
          tcpStatus,
          tcpStatusFetchedAt: fetchedAt,
          connectionState: nextConnectionState,
        };
      }),

    clearTcpStatus: () =>
      set((prev) => (
        prev.tcpStatus === null && prev.tcpStatusFetchedAt === null
          ? prev
          : { tcpStatus: null, tcpStatusFetchedAt: null }
      )),

    recordWsLatency: (latencyMs, measuredAt = Date.now()) =>
      set((prev) => {
        if (!prev.isOnline || !Number.isFinite(latencyMs) || latencyMs < 0) return prev;
        const clampedMs = Math.max(0.1, Number(latencyMs.toFixed(2)));
        const samples = [...prev.wsLatencySamples, clampedMs].slice(-MAX_WS_LATENCY_SAMPLES);
        const avg = samples.reduce((sum, value) => sum + value, 0) / samples.length;
        return {
          wsLastLatencyMs: clampedMs,
          wsAverageLatencyMs: Number(avg.toFixed(2)),
          wsLatencyMeasuredAt: measuredAt,
          wsLatencySamples: samples,
          connectionState: prev.connectionState === 'offline' ? 'offline' : 'connected',
        };
      }),

    resetWsLatency: () =>
      set((prev) => (
        prev.wsLastLatencyMs === 0 && prev.wsLatencyMeasuredAt === null && prev.wsLatencySamples.length === 0
          ? prev
          : {
            wsLastLatencyMs: 0,
            wsAverageLatencyMs: 0,
            wsLatencyMeasuredAt: null,
            wsLatencySamples: [],
          }
      )),

    setTradeApiState: (tradeApiState) =>
      set((prev) => (prev.tradeApiState === tradeApiState ? prev : { tradeApiState })),

    setAccountStreamState: (accountStreamState) =>
      set((prev) => (prev.accountStreamState === accountStreamState ? prev : { accountStreamState })),

    resetBrokerTelemetry: () =>
      set((prev) => ({
        connectionState: prev.isOnline ? 'connecting' : 'offline',
        isStale: false,
        tcpStatus: null,
        tcpStatusFetchedAt: null,
        wsLastLatencyMs: 0,
        wsAverageLatencyMs: 0,
        wsLatencyMeasuredAt: null,
        wsLatencySamples: [],
        accountStreamState: 'polling',
      })),
  }
));

// Keep broker/account isolation automatic: switching broker, switching account,
// or logging out immediately clears stored TCP wire status & WS latency.
let lastIsolationKey = '';
let isolationUnsubscribers: Array<() => void> = [];

const computeIsolationKey = (): string => {
  const session = captureActiveBrokerSession()?.session;
  if (session) {
    return `auth:${session.brokerId}|${session.accountLogin}|${session.sessionEpoch}`;
  }

  const pub = getPublicBrokerContext();
  if (pub) {
    return `public:${pub.brokerId}|${pub.generation}`;
  }

  return 'none';
};

const handleBrokerContextChanged = (): void => {
  const nextKey = computeIsolationKey();
  if (nextKey === lastIsolationKey) return;
  lastIsolationKey = nextKey;
  useConnectionTelemetryStore.getState().resetBrokerTelemetry();
};

const bindBrokerIsolationListeners = (): void => {
  for (const unsubscribe of isolationUnsubscribers) {
    try {
      unsubscribe();
    } catch {
      // Ignore cleanup errors.
    }
  }
  lastIsolationKey = computeIsolationKey();
  isolationUnsubscribers = [
    subscribeActiveBrokerSession(handleBrokerContextChanged),
    subscribePublicBrokerContext(handleBrokerContextChanged),
  ];
};

bindBrokerIsolationListeners();

/** @internal Test seam to reset telemetry store cleanly between unit tests. */
export function __resetConnectionTelemetryStoreForTests(): void {
  bindBrokerIsolationListeners();
  useConnectionTelemetryStore.setState({
    connectionState: 'disconnected',
    isStale: false,
    isOnline: true,
    tcpStatus: null,
    tcpStatusFetchedAt: null,
    wsLastLatencyMs: 0,
    wsAverageLatencyMs: 0,
    wsLatencyMeasuredAt: null,
    wsLatencySamples: [],
    tradeApiState: 'ready',
    accountStreamState: 'polling',
  });
}
