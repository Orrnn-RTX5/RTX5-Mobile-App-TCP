// ============================================================================
// FILE: src/utils/networkQuality.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Pure-JS runtime tracker for network connectivity, cellular generation
//   (2G/3G/4G/5G), metered/expensive link status, observed RTT, and recent
//   request timeouts. Classifies whether the device is currently offline or on
//   a low-bandwidth connection so timeouts, query retries, and polling loops
//   adapt gracefully without eager native imports (100% pure-Node test safe).
// ============================================================================

export type CellularGeneration = '2g' | '3g' | '4g' | '5g' | null;

export interface NetworkQualitySnapshot {
  isOnline: boolean;
  isConnected: boolean;
  isInternetReachable: boolean | null;
  connectionType: string;
  cellularGeneration: CellularGeneration;
  isConnectionExpensive: boolean;
  observedRttMs: number | null;
  recentTimeoutCount: number;
  lowBandwidth: boolean;
}

export interface NetInfoStateLike {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
  type?: string | null;
  details?: {
    cellularGeneration?: string | null;
    isConnectionExpensive?: boolean | null;
  } | null;
}

const TIMEOUT_WINDOW_MS = 60_000;
const LOW_BANDWIDTH_RTT_THRESHOLD_MS = 800;
const EXPENSIVE_LOW_BANDWIDTH_RTT_THRESHOLD_MS = 500;
const LOW_BANDWIDTH_TIMEOUT_COUNT_THRESHOLD = 2;
const RTT_NOTIFY_DELTA_MS = 100;

let isConnectedState = true;
let isInternetReachableState: boolean | null = null;
let connectionTypeState = 'unknown';
let cellularGenerationState: CellularGeneration = null;
let isConnectionExpensiveState = false;
let observedRttMsState: number | null = null;
let recentTimeoutTimestamps: number[] = [];

const listeners = new Set<(snapshot: NetworkQualitySnapshot) => void>();

function normalizeCellularGeneration(raw: unknown): CellularGeneration {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  if (
    normalized === '2g' ||
    normalized === '3g' ||
    normalized === '4g' ||
    normalized === '5g'
  ) {
    return normalized;
  }
  return null;
}

function pruneExpiredTimeouts(nowMs = Date.now()): void {
  if (recentTimeoutTimestamps.length === 0) return;
  const cutoff = nowMs - TIMEOUT_WINDOW_MS;
  let firstValid = 0;
  while (
    firstValid < recentTimeoutTimestamps.length &&
    recentTimeoutTimestamps[firstValid] <= cutoff
  ) {
    firstValid += 1;
  }
  if (firstValid > 0) {
    recentTimeoutTimestamps = recentTimeoutTimestamps.slice(firstValid);
  }
}

function computeSnapshot(nowMs = Date.now()): NetworkQualitySnapshot {
  pruneExpiredTimeouts(nowMs);
  const recentTimeoutCount = recentTimeoutTimestamps.length;
  const isOnline = isConnectedState !== false && isInternetReachableState !== false;
  const lowBandwidth =
    cellularGenerationState === '2g' ||
    cellularGenerationState === '3g' ||
    (observedRttMsState !== null && observedRttMsState >= LOW_BANDWIDTH_RTT_THRESHOLD_MS) ||
    (isConnectionExpensiveState &&
      observedRttMsState !== null &&
      observedRttMsState >= EXPENSIVE_LOW_BANDWIDTH_RTT_THRESHOLD_MS) ||
    recentTimeoutCount >= LOW_BANDWIDTH_TIMEOUT_COUNT_THRESHOLD;

  return Object.freeze({
    isOnline,
    isConnected: isConnectedState,
    isInternetReachable: isInternetReachableState,
    connectionType: connectionTypeState,
    cellularGeneration: cellularGenerationState,
    isConnectionExpensive: isConnectionExpensiveState,
    observedRttMs: observedRttMsState,
    recentTimeoutCount,
    lowBandwidth,
  });
}

let cachedSnapshot: NetworkQualitySnapshot = computeSnapshot();
let lastEmittedSnapshot: NetworkQualitySnapshot = cachedSnapshot;

function refreshCachedSnapshot(nowMs?: number): NetworkQualitySnapshot {
  const next = computeSnapshot(nowMs);
  if (!snapshotsEqual(cachedSnapshot, next)) {
    cachedSnapshot = next;
  }
  return cachedSnapshot;
}

function getFreshCachedSnapshot(): NetworkQualitySnapshot {
  if (recentTimeoutTimestamps.length === 0) {
    return cachedSnapshot;
  }
  const nowMs = Date.now();
  if (recentTimeoutTimestamps[0] > nowMs - TIMEOUT_WINDOW_MS) {
    return cachedSnapshot;
  }
  return refreshCachedSnapshot(nowMs);
}

function snapshotsEqual(a: NetworkQualitySnapshot, b: NetworkQualitySnapshot): boolean {
  return (
    a.isOnline === b.isOnline &&
    a.isConnected === b.isConnected &&
    a.isInternetReachable === b.isInternetReachable &&
    a.connectionType === b.connectionType &&
    a.cellularGeneration === b.cellularGeneration &&
    a.isConnectionExpensive === b.isConnectionExpensive &&
    a.observedRttMs === b.observedRttMs &&
    a.recentTimeoutCount === b.recentTimeoutCount &&
    a.lowBandwidth === b.lowBandwidth
  );
}

function commitAndNotify(nowMs = Date.now()): NetworkQualitySnapshot {
  const next = refreshCachedSnapshot(nowMs);
  if (!snapshotsEqual(lastEmittedSnapshot, next)) {
    lastEmittedSnapshot = next;
    listeners.forEach((listener) => {
      try {
        listener(next);
      } catch {
        // Isolate subscriber errors so remaining listeners still receive updates.
      }
    });
  }
  return next;
}

export function getNetworkQualitySnapshot(): NetworkQualitySnapshot {
  return getFreshCachedSnapshot();
}

export function isOfflineNetwork(): boolean {
  return !cachedSnapshot.isOnline;
}

/**
 * True ONLY when the OS reports genuine link-down / airplane mode (`isConnected === false`).
 * Unlike `isOfflineNetwork()`, does not treat flaky `isInternetReachable === false` probes
 * as a hard offline block for WebSocket reconnects.
 */
export function isLinkDownNetwork(): boolean {
  return isConnectedState === false;
}

export function isLowBandwidthNetwork(): boolean {
  return getFreshCachedSnapshot().lowBandwidth;
}

export function is2gCellularNetwork(): boolean {
  return cellularGenerationState === '2g';
}

export function getAdaptiveTimeoutMs(
  baseMs: number,
  slowMultiplier = 2,
  maxMs = 45_000,
): number {
  if (!Number.isFinite(baseMs) || baseMs <= 0 || !isLowBandwidthNetwork()) {
    return baseMs;
  }
  const effectiveMultiplier = is2gCellularNetwork()
    ? Math.max(slowMultiplier, 2.5)
    : slowMultiplier;
  return Math.min(maxMs, Math.round(baseMs * effectiveMultiplier));
}

export function updateNetworkQualityFromNetInfo(
  state: NetInfoStateLike | null | undefined,
): NetworkQualitySnapshot {
  if (!state || typeof state !== 'object') {
    return getNetworkQualitySnapshot();
  }

  if (typeof state.isConnected === 'boolean') {
    isConnectedState = state.isConnected;
  }

  if (typeof state.isInternetReachable === 'boolean') {
    isInternetReachableState = state.isInternetReachable;
  } else if (state.isInternetReachable === null) {
    isInternetReachableState = null;
  }

  if (typeof state.type === 'string' && state.type.trim().length > 0) {
    connectionTypeState = state.type.trim().toLowerCase();
  }

  const details = state.details;
  if (details && typeof details === 'object') {
    if ('cellularGeneration' in details) {
      cellularGenerationState = normalizeCellularGeneration(details.cellularGeneration);
    } else if (connectionTypeState !== 'cellular') {
      cellularGenerationState = null;
    }

    if (typeof details.isConnectionExpensive === 'boolean') {
      isConnectionExpensiveState = details.isConnectionExpensive;
    } else if ('isConnectionExpensive' in details) {
      isConnectionExpensiveState = false;
    }
  } else {
    if (connectionTypeState !== 'cellular') {
      cellularGenerationState = null;
    }
    if (details === null) {
      isConnectionExpensiveState = false;
    }
  }

  return commitAndNotify();
}

export function reportObservedNetworkRttMs(
  rttMs: number | null | undefined,
): NetworkQualitySnapshot {
  if (rttMs === null) {
    observedRttMsState = null;
    return commitAndNotify();
  }
  if (typeof rttMs !== 'number' || !Number.isFinite(rttMs) || rttMs < 0) {
    return getNetworkQualitySnapshot();
  }
  observedRttMsState = Math.round(rttMs);
  const next = refreshCachedSnapshot();
  const prev = lastEmittedSnapshot;
  const shouldNotify =
    next.lowBandwidth !== prev.lowBandwidth ||
    next.isOnline !== prev.isOnline ||
    prev.observedRttMs === null ||
    next.observedRttMs === null ||
    Math.abs(next.observedRttMs - prev.observedRttMs) >= RTT_NOTIFY_DELTA_MS;
  if (shouldNotify) {
    return commitAndNotify();
  }
  return next;
}

export function reportNetworkTimeout(): NetworkQualitySnapshot {
  const now = Date.now();
  pruneExpiredTimeouts(now);
  recentTimeoutTimestamps.push(now);
  return commitAndNotify(now);
}

export function reportNetworkSuccess(): NetworkQualitySnapshot {
  const now = Date.now();
  pruneExpiredTimeouts(now);
  if (recentTimeoutTimestamps.length > 0) {
    recentTimeoutTimestamps.shift();
  }
  if (isConnectedState === false || isInternetReachableState === false) {
    isConnectedState = true;
    isInternetReachableState = true;
  }
  return commitAndNotify(now);
}

export function subscribeNetworkQuality(
  listener: (snapshot: NetworkQualitySnapshot) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function __resetNetworkQualityForTests(): void {
  isConnectedState = true;
  isInternetReachableState = null;
  connectionTypeState = 'unknown';
  cellularGenerationState = null;
  isConnectionExpensiveState = false;
  observedRttMsState = null;
  recentTimeoutTimestamps = [];
  cachedSnapshot = computeSnapshot();
  lastEmittedSnapshot = cachedSnapshot;
}
