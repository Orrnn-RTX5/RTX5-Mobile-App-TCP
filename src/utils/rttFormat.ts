// =============================================================================
// FILE: src/utils/rttFormat.ts
// PURPOSE: Pure formatting, priority resolution, pong-echo matching, and visual
//   status helpers for the Live Connection Status & RTT (Round-Trip Time)
//   indicator on the Quotes and Chart screens.
//
// PARITY: Mirrors the deployed RTX5 Web Terminal (`broker-terminal-ui-tcp-new`
//   + `web-terminal-server`):
//   - Primary RTT: Server-to-Broker Binary TCP wire RTT (`/api/tcp-client/status`)
//     (`avg_rtt_ms > 0 ? avg_rtt_ms : rtt_ms > 0 ? rtt_ms : null`, 15 s max age).
//   - Fallback RTT: Device-to-Server WebSocket JSON `ping` -> `pong` RTT (`/ws/v2`,
//     25 s interval, 15 s timeout, 60 s max age, monotonic clock).
//   - Never invents fake or stale latency values.
// =============================================================================

export type ConnectionState =
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'reconnecting'
  | 'error'
  | 'offline';

export interface TcpWireStatus {
  connected?: boolean;
  rtt_ms?: number;
  avg_rtt_ms?: number;
  target_tcp?: string;
  broker_id?: string;
  broker_name?: string;
  mode?: string;
}

export const TCP_STATUS_POLL_INTERVAL_MS = 10_000;
export const TCP_STATUS_FETCH_TIMEOUT_MS = 8_000;
export const TCP_STATUS_MAX_AGE_MS = 15_000;

export const WS_PING_INTERVAL_MS = 25_000;
export const WS_PONG_TIMEOUT_MS = 15_000;
export const WS_LATENCY_MAX_AGE_MS = 60_000;

export const RTT_HEALTHY_THRESHOLD_MS = 200;

/**
 * Formats compact RTT for the status/ping readout:
 * - `< 10 ms` -> 2 decimal places without truncating hundredths (`0.12ms`, `1.24ms`, `8.71ms`)
 * - `>= 10 ms` -> rounded integer (`24ms`, `178ms`)
 */
export const formatWireLatency = (ms: number): string => {
  if (!Number.isFinite(ms) || ms < 0) return '--';
  if (ms < 10) return `${ms.toFixed(2)}ms`;
  return `${Math.round(ms)}ms`;
};

/** Formats exact 2-decimal RTT readout for the Connection Details sheet. */
export const formatDetailedRtt = (ms: number | null): string =>
  ms !== null && Number.isFinite(ms) && ms >= 0
    ? `RTT ${ms.toFixed(2)} ms`
    : 'RTT unavailable';

/** Returns `true` when latency is measured and strictly below 200 ms. */
export const isHealthyRtt = (ms: number | null): boolean =>
  ms !== null && Number.isFinite(ms) && ms > 0 && ms < RTT_HEALTHY_THRESHOLD_MS;

/** Monotonic high-resolution clock (immune to NTP / carrier wall-clock jumps). */
export const monotonicNow = (): number =>
  typeof globalThis.performance?.now === 'function'
    ? globalThis.performance.now()
    : Date.now();

const toPositiveFinite = (value: unknown): number | null => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
};

/**
 * Extracts the echoed ping identifier from an inbound WebSocket `pong` frame
 * using the exact RTX5 web terminal fallback order.
 */
export function extractPongEchoId(msg: unknown): number | null {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return null;
  }

  const record = msg as Record<string, unknown>;
  const data =
    record.data && typeof record.data === 'object' && !Array.isArray(record.data)
      ? (record.data as Record<string, unknown>)
      : null;

  const rawEcho =
    record.request_id ??
    data?.request_id ??
    record.ping_timestamp ??
    record.request_timestamp ??
    record.timestamp ??
    data?.timestamp;

  if (rawEcho === null || rawEcho === undefined || rawEcho === '') {
    return null;
  }

  const parsed = Number(rawEcho);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Resolves the single authoritative displayed RTT (ms) and per-hop breakdown
 * following exact deployed RTX5 Web Terminal priority and freshness rules:
 * 1. `wireRttMs`: `/api/tcp-client/status` (`avg_rtt_ms > 0 ? avg_rtt_ms : rtt_ms > 0 ? rtt_ms : null`),
 *    valid only when `connected !== false` and fetched within `15_000 ms`.
 * 2. `wsLatencyMs`: WebSocket `ping` -> `pong` RTT, valid only when
 *    `connectionState === 'connected'`, `wsLastLatencyMs > 0`, and measured within `60_000 ms`.
 * 3. `latencyMs`: `connectionState === 'connected' ? (wireRttMs ?? wsLatencyMs) : null`.
 */
export function resolveDisplayedRttMs(params: {
  connectionState: ConnectionState;
  now: number;
  tcpStatus: TcpWireStatus | null;
  tcpStatusFetchedAt: number | null;
  wsLastLatencyMs: number;
  wsLatencyMeasuredAt: number | null;
}): {
  latencyMs: number | null;
  wireRttMs: number | null;
  wsLatencyMs: number | null;
  source: 'tcp_wire' | 'ws_ping' | 'none';
} {
  const {
    connectionState,
    now,
    tcpStatus,
    tcpStatusFetchedAt,
    wsLastLatencyMs,
    wsLatencyMeasuredAt,
  } = params;

  const tcpFresh =
    tcpStatus !== null &&
    tcpStatus.connected !== false &&
    tcpStatusFetchedAt !== null &&
    now - tcpStatusFetchedAt <= TCP_STATUS_MAX_AGE_MS;

  const wireRttMs = tcpFresh
    ? (toPositiveFinite(tcpStatus.avg_rtt_ms) ?? toPositiveFinite(tcpStatus.rtt_ms))
    : null;

  const wsLatencyMs =
    connectionState === 'connected' &&
    Number.isFinite(wsLastLatencyMs) &&
    wsLastLatencyMs > 0 &&
    wsLatencyMeasuredAt !== null &&
    now - wsLatencyMeasuredAt <= WS_LATENCY_MAX_AGE_MS
      ? wsLastLatencyMs
      : null;

  if (connectionState !== 'connected') {
    return { latencyMs: null, wireRttMs, wsLatencyMs: null, source: 'none' };
  }

  if (wireRttMs !== null) {
    return { latencyMs: wireRttMs, wireRttMs, wsLatencyMs, source: 'tcp_wire' };
  }

  if (wsLatencyMs !== null) {
    return { latencyMs: wsLatencyMs, wireRttMs: null, wsLatencyMs, source: 'ws_ping' };
  }

  return { latencyMs: null, wireRttMs: null, wsLatencyMs: null, source: 'none' };
}

/**
 * Computes the exact milliseconds until the currently displayed RTT sample
 * expires (TCP at 15 s, or WS fallback at 60 s), or `null` when no active
 * sample can expire. Allows RTT badges to schedule a single targeted
 * `setTimeout` instead of polling and re-rendering every 1 second.
 */
export function computeNextRttExpiryDelayMs(params: {
  connectionState: ConnectionState;
  now: number;
  tcpStatus: TcpWireStatus | null;
  tcpStatusFetchedAt: number | null;
  wsLastLatencyMs: number;
  wsLatencyMeasuredAt: number | null;
}): number | null {
  const {
    connectionState,
    now,
    tcpStatus,
    tcpStatusFetchedAt,
    wsLastLatencyMs,
    wsLatencyMeasuredAt,
  } = params;

  if (connectionState !== 'connected') {
    return null;
  }

  const hasTcpRtt =
    tcpStatus !== null &&
    tcpStatus.connected !== false &&
    tcpStatusFetchedAt !== null &&
    (toPositiveFinite(tcpStatus.avg_rtt_ms) !== null || toPositiveFinite(tcpStatus.rtt_ms) !== null);

  if (hasTcpRtt && tcpStatusFetchedAt !== null) {
    const remainingTcpMs = tcpStatusFetchedAt + TCP_STATUS_MAX_AGE_MS - now;
    if (remainingTcpMs > 0) {
      return remainingTcpMs + 50;
    }
  }

  const hasWsRtt =
    Number.isFinite(wsLastLatencyMs) &&
    wsLastLatencyMs > 0 &&
    wsLatencyMeasuredAt !== null;

  if (hasWsRtt && wsLatencyMeasuredAt !== null) {
    const remainingWsMs = wsLatencyMeasuredAt + WS_LATENCY_MAX_AGE_MS - now;
    if (remainingWsMs > 0) {
      return remainingWsMs + 50;
    }
  }

  return null;
}

export type ConnectionStatusVisual = Readonly<{
  dotColor: string;
  pillLabel: string;
  statusDetailLabel: string;
  iconName: 'wifi-outline' | 'warning-outline' | 'refresh-outline' | 'cloud-offline-outline' | 'alert-circle-outline';
  rttColor: string;
}>;

/**
 * Resolves exact status dot color, pill text, icon, and health-coded RTT color
 * for both Dark and Light mobile themes.
 */
export function resolveConnectionStatusVisual(params: {
  connectionState: ConnectionState;
  isStale: boolean;
  latencyMs: number | null;
  isDark: boolean;
}): ConnectionStatusVisual {
  const { connectionState, isStale, latencyMs, isDark } = params;

  const healthy = isHealthyRtt(latencyMs);
  const rttColor = healthy
    ? (isDark ? '#4ADE80' : '#16A34A')
    : (isDark ? '#FACC15' : '#CA8A04');

  if (connectionState === 'offline') {
    return {
      dotColor: '#6B7280',
      pillLabel: 'Offline',
      statusDetailLabel: 'Offline',
      iconName: 'cloud-offline-outline',
      rttColor,
    };
  }

  if (isStale) {
    return {
      dotColor: '#F97316',
      pillLabel: 'Stale Data',
      statusDetailLabel: 'Stale Data (Stale)',
      iconName: 'warning-outline',
      rttColor,
    };
  }

  switch (connectionState) {
    case 'connected': {
      const label = latencyMs !== null
        ? `Connected ${formatWireLatency(latencyMs)}`
        : 'Connected';
      return {
        dotColor: '#22C55E',
        pillLabel: label,
        statusDetailLabel: label,
        iconName: 'wifi-outline',
        rttColor,
      };
    }
    case 'connecting':
      return {
        dotColor: '#EAB308',
        pillLabel: 'Connecting...',
        statusDetailLabel: 'Connecting...',
        iconName: 'refresh-outline',
        rttColor,
      };
    case 'reconnecting':
      return {
        dotColor: '#EAB308',
        pillLabel: 'Reconnecting…',
        statusDetailLabel: 'Reconnecting to server…',
        iconName: 'refresh-outline',
        rttColor,
      };
    case 'error':
      return {
        dotColor: '#DC2626',
        pillLabel: 'Error',
        statusDetailLabel: 'Error',
        iconName: 'alert-circle-outline',
        rttColor,
      };
    case 'disconnected':
    default:
      return {
        dotColor: '#EF4444',
        pillLabel: 'Disconnected',
        statusDetailLabel: 'Disconnected',
        iconName: 'cloud-offline-outline',
        rttColor,
      };
  }
}
