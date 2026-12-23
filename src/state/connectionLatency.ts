// =============================================================================
// FILE: src/state/connectionLatency.ts
// PURPOSE: Single shared, lifecycle-aware runtime coordinator for:
//   1. Gateway RTT (`gatewayLatencyMs`) — backed by `useConnectionTelemetryStore`:
//      - Primary (Hop A): Server-to-Broker Binary TCP wire RTT from
//        `GET /api/tcp-client/status` (`avg_rtt_ms` if > 0 else `rtt_ms` if > 0,
//        3 s foreground-only polling, 4 s timeout, 15 s max age, `X-Broker-ID`).
//      - Fallback (Hop B): Device-to-Server WebSocket JSON `ping` -> `pong` RTT
//        from `/ws/v2` or public `/ws/feed` (60 s max age, monotonic clock).
//      - Never invents fake or stale RTT values.
//   2. Latest Trade Execution Time (`tradeLatencyMs`) — session-scoped latest
//      order/close/modify execution latency from `orderLatencyTelemetry` and
//      local trade journal updates (`recordTradeJournalLatencyMs`).
//
// PERFORMANCE & LIFECYCLE:
//   - Polls ONLY while at least one focused screen (Quotes / Chart) is
//     subscribed, the app is in the foreground (`interactionLifecycle.isForeground()`),
//     and the device is online (`useConnectionTelemetryStore.getState().isOnline`).
//   - Hidden tabs/screens pass `active = false`, receiving cached state without
//     subscribing or triggering background work/re-renders.
//   - Switching broker/account or logging out immediately clears broker-scoped
//     TCP status, WS latency, and trade latency.
// =============================================================================

import { useCallback, useSyncExternalStore } from 'react';
import {
  captureActiveBrokerSession,
  subscribeActiveBrokerSession,
} from './activeBrokerSession';
import { buildJournalSessionScopeKey } from './journalSessionScope';
import {
  getOrderLatencySamples,
  resolveOrderSampleLatencyMs,
  subscribeOrderLatencySamples,
  type OrderLatencySample,
} from './orderLatencyTelemetry';
import { getPublicBrokerContext, subscribePublicBrokerContext } from './publicBrokerContext';
import {
  __resetConnectionTelemetryStoreForTests,
  useConnectionTelemetryStore,
} from './useConnectionTelemetryStore';
import {
  getFeedHealthRenderSnapshot,
  subscribeFeedHealth,
} from '../market/feedHealthRuntime';
import { interactionLifecycle } from '../utils/interactionLifecycle';
import {
  applyIosLoopbackConnectionCloseHeader,
  applyIosStatusProbeConnectionCloseHeader,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
} from '../utils/apiLatency';
import { deferUntilAndroidKeyboardGlideSettled } from '../ui/components/androidKeyboardGlideState';
import {
  TCP_STATUS_FETCH_TIMEOUT_MS,
  TCP_STATUS_POLL_INTERVAL_MS,
  formatWireLatency,
  resolveDisplayedRttMs,
  type TcpWireStatus,
} from '../utils/rttFormat';
import {
  isOfflineNetwork,
  reportObservedNetworkRttMs,
  subscribeNetworkQuality,
} from '../utils/networkQuality';

// Poll `/api/tcp-client/status` every 10 seconds locally; gate remote HTTPS fallback to once per 60s.
export const GATEWAY_PING_POLL_INTERVAL_MS = TCP_STATUS_POLL_INTERVAL_MS;
export const EXTERNAL_STATUS_FALLBACK_COOLDOWN_MS = 60_000;
// Stagger the first post-resume `/api/tcp-client/status` probe after background/inactive wake so
// the iOS loopback Go bridge finishes rebinding and NSURLSession flushes dead sockets (`RTX5-MOBILE-D`).
export const GATEWAY_RESUME_PROBE_STAGGER_MS = 350;
// After a foreground resume, skip external HTTPS status legs for this long while
// the loopback bridge rebinds, so a stale external socket never wins the first
// post-resume probe (`RTX5-MOBILE-3` #7881172415).
export const EXTERNAL_STATUS_RESUME_SUPPRESS_MS = 2500;

// Default local Binary TCP bridge origin on Android/iOS standalone builds.
const DEFAULT_LOCAL_BRIDGE_ORIGIN = 'http://127.0.0.1:18404';

// Deployed RTX5 Web Terminal origin whose `/api/tcp-client/status` feeds the
// `Connected <time>` wire RTT indicator on https://webterminal.orrnn.com/.
export const DEFAULT_WEB_TERMINAL_STATUS_ORIGIN = 'https://webterminal.orrnn.com';

export type TradeJournalLatencyEntry = {
  source: string;
  accountLogin?: string;
  latencyMs?: number;
  createdAt: string;
};

export type ConnectionLatencySnapshot = Readonly<{
  gatewayLatencyMs: number | undefined;
  gatewayConnected: boolean;
  tradeLatencyMs: number | undefined;
  sessionScope: string;
}>;

export type GatewayProbeOptions = {
  baseUrl?: string;
  brokerId?: string;
  sessionId?: string;
};

type Listener = () => void;

// -----------------------------------------------------------------------------
// Pure formatting & parsing helpers (tested directly in Node)
// -----------------------------------------------------------------------------

/**
 * Formats a latency duration in milliseconds as a compact numeric string:
 * - unknown / negative / NaN -> "--"
 * - 0 -> "0"
 * - < 10 -> 1 decimal place matching deployed web parity (e.g. "0.1", "4.2")
 * - >= 10 -> nearest integer (e.g. "14", "126")
 */
export function formatCompactLatencyNumber(ms: number | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '--';
  }

  if (ms === 0) {
    return '0';
  }

  const wireFormatted = formatWireLatency(ms);
  return wireFormatted.endsWith('ms') ? wireFormatted.slice(0, -2) : wireFormatted;
}

/** Formats the header gateway ping readout on Chart (`Ping : <time>`). */
export function formatGatewayPingBadge(ms: number | undefined): string {
  const formatted = formatCompactLatencyNumber(ms);
  return formatted === '--' ? 'Ping : --' : `Ping : ${formatted}ms`;
}

/** Formats a latency duration with unit (`"0.1 ms"`, `"14 ms"`, or `"--"`). */
export function formatLatencyWithUnit(ms: number | undefined): string {
  const formatted = formatCompactLatencyNumber(ms);
  return formatted === '--' ? '--' : `${formatted} ms`;
}

const toPositiveFinite = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
  }

  return undefined;
};

/**
 * Extracts gateway RTT (ms) from a `/api/tcp-client/status` JSON payload using
 * exact deployed RTX5 Web Terminal priority:
 * `avg_rtt_ms > 0 ? avg_rtt_ms : rtt_ms > 0 ? rtt_ms : undefined`.
 * Returns `undefined` when disconnected or when no positive wire RTT exists.
 */
export function extractBridgeGatewayLatencyMs(payload: unknown): number | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return undefined;
  }

  const record = payload as Record<string, unknown>;
  if (record.connected === false) {
    return undefined;
  }

  const avgRttMs = toPositiveFinite(record.avg_rtt_ms ?? record.avgRttMs);
  if (avgRttMs !== undefined) {
    return avgRttMs;
  }

  const rttMs = toPositiveFinite(record.rtt_ms ?? record.rttMs);
  if (rttMs !== undefined) {
    return rttMs;
  }

  return undefined;
}

/**
 * Resolves the HTTP origin when `apiBase` targets the embedded local Binary TCP
 * bridge (`127.0.0.1`, `localhost`, or `10.0.2.2` on ports 18404 / 18414).
 */
export function resolveBridgeOriginFromApiBase(apiBase: string | undefined | null): string | null {
  if (typeof apiBase !== 'string' || !apiBase.trim()) {
    return null;
  }

  try {
    const parsed = new URL(apiBase.trim());
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '10.0.2.2';
    const isBridgePort = parsed.port === '18404' || parsed.port === '18414';
    if (isLoopback && isBridgePort && (parsed.protocol === 'http:' || parsed.protocol === 'https:')) {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    return null;
  }

  return null;
}

/** Extracts `protocol//host` origin from any valid HTTP(S) URL. */
export function resolveHttpOrigin(urlValue: string | undefined | null): string | null {
  if (typeof urlValue !== 'string' || !urlValue.trim()) {
    return null;
  }

  try {
    const parsed = new URL(urlValue.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    return null;
  }

  return null;
}

const rewriteBridgeHttpUrl = (url: string): string => {
  const rewriter = (
    globalThis as unknown as { __rtx5RewriteBridgeHttpUrl?: (value: string) => string }
  ).__rtx5RewriteBridgeHttpUrl;

  if (typeof rewriter === 'function') {
    try {
      return rewriter(url);
    } catch {
      return url;
    }
  }

  return url;
};

/**
 * Selects the newest trade execution latency (ms) for the active broker session
 * from both `orderLatencyTelemetry` (market placements) and session-scoped local
 * `Trades` journal rows (close / modify operations).
 */
export function resolveLatestTradeLatencyMs(params: {
  samples: readonly OrderLatencySample[];
  sessionScope: string;
  terminalEntries?: readonly TradeJournalLatencyEntry[];
  accountLogin?: string;
  sessionActivatedAtMs?: number;
}): number | undefined {
  const {
    samples,
    sessionScope,
    terminalEntries = [],
    accountLogin,
    sessionActivatedAtMs = 0,
  } = params;

  let bestSample: { sequence: number; recordedAtMs: number; latency: number } | undefined;

  if (sessionScope) {
    for (const sample of samples) {
      if (sample.sessionScope !== sessionScope) continue;
      const isPlacement = sample.phase === 'placement_terminal';
      const isWsTerminal = sample.transport === 'websocket'
        && (sample.phase === 'order_filled' || sample.phase === 'order_rejected');
      const isRestTerminal = sample.transport === 'rest'
        && (sample.phase === 'rest_completed' || sample.phase === 'rest_failed');
      if (!isPlacement && !isWsTerminal && !isRestTerminal) continue;

      let latency: number | undefined = resolveOrderSampleLatencyMs(sample);
      if (latency === undefined && !isPlacement) {
        latency = isWsTerminal ? sample.terminalRttMs : sample.restRttMs;
      }

      if (typeof latency !== 'number' || !Number.isFinite(latency) || latency < 0) continue;
      if (!bestSample || sample.sequence > bestSample.sequence) {
        bestSample = {
          sequence: sample.sequence,
          recordedAtMs: Number.isFinite(sample.recordedAtEpochMs) ? sample.recordedAtEpochMs : 0,
          latency,
        };
      }
    }
  }

  let bestJournal: { createdAtMs: number; latency: number } | undefined;
  const normalizedLogin = accountLogin?.trim();
  if (normalizedLogin) {
    for (const entry of terminalEntries) {
      if (entry.source !== 'Trades') continue;
      if (entry.accountLogin?.trim() !== normalizedLogin) continue;
      if (typeof entry.latencyMs !== 'number' || !Number.isFinite(entry.latencyMs) || entry.latencyMs < 0) {
        continue;
      }

      const createdAtMs = Date.parse(entry.createdAt);
      if (!Number.isFinite(createdAtMs) || createdAtMs < sessionActivatedAtMs) {
        continue;
      }

      if (!bestJournal || createdAtMs > bestJournal.createdAtMs) {
        bestJournal = { createdAtMs, latency: entry.latencyMs };
      }
    }
  }

  if (bestSample && bestJournal) {
    return bestJournal.createdAtMs > bestSample.recordedAtMs + 250
      ? bestJournal.latency
      : bestSample.latency;
  }

  return bestSample?.latency ?? bestJournal?.latency;
}

// -----------------------------------------------------------------------------
// Runtime singleton store & shared foreground-only poller
// -----------------------------------------------------------------------------

const listeners = new Set<Listener>();

let pollTimer: ReturnType<typeof setInterval> | null = null;
let resumeProbeStaggerTimer: ReturnType<typeof setTimeout> | null = null;
let pollingWasSuspended = false;
let probeAbortController: AbortController | null = null;
let inFlightProbePromise: Promise<void> | null = null;
let probeGeneration = 0;
let runtimeSubscriptionsBound = false;
let runtimeUnsubscribers: Array<() => void> = [];
let lastExternalStatusFallbackAt = 0;
// Wall-clock time of the most recent resume from a suspended (background/inactive) poll.
let lastForegroundResumeAtMs = 0;
let lastReportedWsLatencyMeasuredAt = 0;
let lastObservedNetworkQualityOnline: boolean | null = null;

let activeSessionScope = '';
let activeAccountLogin: string | undefined;
let sessionActivatedAtMs = Date.now();
let latestJournalTradeEntry: TradeJournalLatencyEntry | undefined;

let currentSnapshot: ConnectionLatencySnapshot = Object.freeze({
  gatewayLatencyMs: undefined,
  gatewayConnected: false,
  tradeLatencyMs: undefined,
  sessionScope: '',
});

const notifyListeners = (): void => {
  if (deferUntilAndroidKeyboardGlideSettled(notifyListeners)) {
    return;
  }
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // One subscriber error must never break other latency observers.
    }
  });
};

const commitSnapshot = (next: ConnectionLatencySnapshot): void => {
  if (
    currentSnapshot.gatewayLatencyMs === next.gatewayLatencyMs &&
    currentSnapshot.gatewayConnected === next.gatewayConnected &&
    currentSnapshot.tradeLatencyMs === next.tradeLatencyMs &&
    currentSnapshot.sessionScope === next.sessionScope
  ) {
    return;
  }

  currentSnapshot = Object.freeze(next);
  notifyListeners();
};

const syncGatewaySnapshotFromTelemetry = (): void => {
  const telemetry = useConnectionTelemetryStore.getState();
  if (
    telemetry.wsLatencyMeasuredAt !== null &&
    telemetry.wsLatencyMeasuredAt > lastReportedWsLatencyMeasuredAt &&
    Number.isFinite(telemetry.wsLastLatencyMs) &&
    telemetry.wsLastLatencyMs > 0
  ) {
    lastReportedWsLatencyMeasuredAt = telemetry.wsLatencyMeasuredAt;
    reportObservedNetworkRttMs(telemetry.wsLastLatencyMs);
  }

  const resolved = resolveDisplayedRttMs({
    connectionState: telemetry.connectionState,
    now: Date.now(),
    tcpStatus: telemetry.tcpStatus,
    tcpStatusFetchedAt: telemetry.tcpStatusFetchedAt,
    wsLastLatencyMs: telemetry.wsLastLatencyMs,
    wsLatencyMeasuredAt: telemetry.wsLatencyMeasuredAt,
  });

  commitSnapshot({
    ...currentSnapshot,
    gatewayLatencyMs: resolved.latencyMs ?? undefined,
    gatewayConnected: telemetry.connectionState === 'connected' && telemetry.isOnline,
    sessionScope: activeSessionScope,
  });
};

const syncFeedHealthIntoTelemetry = (): void => {
  const feed = getFeedHealthRenderSnapshot();
  const telemetry = useConnectionTelemetryStore.getState();
  if (!telemetry.isOnline) return;

  // Ignore unbound feed-health state when browsing guest public demo mode.
  if (!feed.identity) return;

  switch (feed.status) {
    case 'healthy':
      telemetry.setStale(false);
      telemetry.setConnectionState('connected');
      break;
    case 'stale_or_degraded':
      telemetry.setStale(true);
      break;
    case 'connecting':
      telemetry.setStale(false);
      if (telemetry.connectionState !== 'connected') {
        telemetry.setConnectionState('connecting');
      }
      break;
    case 'reconnecting':
      telemetry.setStale(false);
      telemetry.setConnectionState('reconnecting');
      break;
    case 'provider_down':
    case 'auth_failed':
      telemetry.setStale(false);
      telemetry.setConnectionState('error');
      break;
    case 'market_unavailable':
      // Scheduled weekend/holiday market close is not a transport failure.
      telemetry.setStale(false);
      break;
    default:
      break;
  }
};

const syncSessionIdentity = (): boolean => {
  const capture = captureActiveBrokerSession();
  const nextScope = capture ? buildJournalSessionScopeKey(capture.session) : '';
  const nextLogin = capture?.session.accountLogin;
  if (nextScope === activeSessionScope && nextLogin === activeAccountLogin) {
    return false;
  }

  activeSessionScope = nextScope;
  activeAccountLogin = nextLogin;
  sessionActivatedAtMs = Date.now();
  latestJournalTradeEntry = undefined;
  probeGeneration += 1;
  lastExternalStatusFallbackAt = 0;
  lastReportedWsLatencyMeasuredAt = 0;
  probeAbortController?.abort();
  probeAbortController = null;
  inFlightProbePromise = null;
  return true;
};

const refreshTradeLatency = (): void => {
  syncSessionIdentity();
  const nextTradeLatencyMs = resolveLatestTradeLatencyMs({
    samples: getOrderLatencySamples(),
    sessionScope: activeSessionScope,
    terminalEntries: latestJournalTradeEntry ? [latestJournalTradeEntry] : [],
    accountLogin: activeAccountLogin,
    sessionActivatedAtMs,
  });

  commitSnapshot({
    ...currentSnapshot,
    tradeLatencyMs: nextTradeLatencyMs,
    sessionScope: activeSessionScope,
  });
};

/**
 * Records a trade execution latency measured by the terminal journal
 * (e.g., position close / SL-TP modify / WS execution receipts) without
 * coupling this pure-TS store to React Native AsyncStorage.
 */
export function recordTradeJournalLatencyMs(params: {
  latencyMs: number | undefined;
  accountLogin?: string;
  createdAt?: string;
}): void {
  if (typeof params.latencyMs !== 'number' || !Number.isFinite(params.latencyMs) || params.latencyMs < 0) {
    return;
  }

  ensureRuntimeSubscriptions();
  syncSessionIdentity();
  const resolvedLogin = params.accountLogin?.trim() || activeAccountLogin?.trim();
  if (!resolvedLogin || !activeAccountLogin || resolvedLogin !== activeAccountLogin.trim()) {
    return;
  }

  latestJournalTradeEntry = {
    source: 'Trades',
    accountLogin: resolvedLogin,
    latencyMs: params.latencyMs,
    createdAt: params.createdAt ?? new Date().toISOString(),
  };

  refreshTradeLatency();
}

// -----------------------------------------------------------------------------
// Lifecycle suspension guard for latency probes
// -----------------------------------------------------------------------------
// A probe can still be in flight when the app leaves the foreground (swipe
// home, Face ID prompt, backgrounding, OTA reload). This guard is checked at
// every launch point of a status request so no probe socket is opened or sent
// after suspension begins, and the timed-fetch lifecycle listener below aborts
// any probe that is already running the moment suspension engages.
type LatencyProbeReactNativeShape = {
  Platform?: { OS?: unknown };
  AppState?: { currentState?: unknown };
};

let cachedLatencyProbeReactNative: LatencyProbeReactNativeShape | null | undefined;
let latencyProbeReactNativeResolved = false;

const getLatencyProbeReactNative = (): LatencyProbeReactNativeShape | null => {
  if (latencyProbeReactNativeResolved) {
    return cachedLatencyProbeReactNative ?? null;
  }
  latencyProbeReactNativeResolved = true;
  try {
    // Lazy require keeps this module importable in pure Node unit tests, where
    // the real react-native package cannot load; there the AppState probe
    // simply reports "not suspended" and the timed-fetch flags still gate.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as LatencyProbeReactNativeShape | null;
    cachedLatencyProbeReactNative = rn ?? null;
  } catch {
    cachedLatencyProbeReactNative = null;
  }
  return cachedLatencyProbeReactNative;
};

/**
 * True only when the native AppState is genuinely suspended: in the OS
 * background on any platform, or in the transient iOS inactive state. An
 * undefined or unknown currentState (Node tests, very early startup) is
 * treated as not suspended so normal foreground probing keeps working.
 */
export function isAppStateSuspendedForLatencyProbe(): boolean {
  try {
    const rn = getLatencyProbeReactNative();
    const AppState = rn?.AppState;
    const Platform = rn?.Platform;
    if (!AppState || !Platform) {
      return false;
    }
    // Strict iOS rule: probes require a genuinely 'active' app. The interaction
    // foreground flag stays true during iOS 'inactive' (Face ID / Control
    // Center / app switcher), so anything other than 'active' suspends probes
    // there. 'unknown' (very early startup) is tolerated as not suspended.
    if (
      Platform.OS === 'ios' &&
      typeof AppState.currentState === 'string' &&
      AppState.currentState !== 'unknown' &&
      AppState.currentState !== 'active'
    ) {
      return true;
    }
    return AppState?.currentState === 'background' || (Platform.OS === 'ios' && AppState?.currentState === 'inactive');
  } catch {
    return false;
  }
}

/**
 * Shared guard combining every lifecycle suspension signal that must stop a
 * latency probe before it launches: background timed-fetch suspension, OTA
 * reload quiesce, interaction-lifecycle foreground loss, and the raw native
 * AppState check above (which covers cold starts before AppProviders has had
 * a chance to set the timed-fetch flags).
 */
export function isLatencyProbeLifecycleSuspended(): boolean {
  return (
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    !interactionLifecycle.isForeground() ||
    isAppStateSuspendedForLatencyProbe()
  );
}

const fetchWithTimeout = async (
  url: string,
  headers: Record<string, string>,
  parentSignal: AbortSignal,
): Promise<Response> => {
  const controller = new AbortController();
  const abortFromParent = () => controller.abort();
  if (parentSignal.aborted) {
    controller.abort();
  } else {
    parentSignal.addEventListener('abort', abortFromParent, { once: true });
  }

  const timeoutId = setTimeout(() => controller.abort(), TCP_STATUS_FETCH_TIMEOUT_MS);
  (timeoutId as { unref?: () => void }).unref?.();

  try {
    // Final launch check right before the native request: suspension may have
    // engaged after probeGatewayLatencyOnce passed its entry gate.
    if (isLatencyProbeLifecycleSuspended()) {
      controller.abort();
      const suspendedError = new Error('Aborted: app lifecycle suspended.');
      suspendedError.name = 'AbortError';
      throw suspendedError;
    }
    const requestInit = applyIosStatusProbeConnectionCloseHeader(
      url,
      applyIosLoopbackConnectionCloseHeader(url, {
        method: 'GET',
        cache: 'no-store',
        headers,
        signal: controller.signal,
      }),
    );
    return await fetch(url, requestInit);
  } finally {
    clearTimeout(timeoutId);
    parentSignal.removeEventListener('abort', abortFromParent);
  }
};

const resolveConfiguredWebTerminalStatusOrigin = (): string => {
  const configured =
    process.env.EXPO_PUBLIC_WEB_TERMINAL_STATUS_ORIGIN ??
    process.env.EXPO_PUBLIC_WEB_TERMINAL_URL ??
    process.env.EXPO_PUBLIC_TERMS_URL;
  return resolveHttpOrigin(configured) ?? DEFAULT_WEB_TERMINAL_STATUS_ORIGIN;
};

const resolveActiveTcpStatusRequest = (options?: GatewayProbeOptions): {
  statusUrl: string | null;
  fallbackStatusUrl: string | null;
  headers: Record<string, string>;
} => {
  const session = captureActiveBrokerSession()?.session;
  const publicContext = getPublicBrokerContext();

  const explicitBase = options?.baseUrl?.trim() || '';
  const effectiveBase = explicitBase || session?.apiBase || publicContext?.apiBase || '';
  const effectiveBrokerId = options?.brokerId?.trim() || session?.brokerId || publicContext?.brokerId || '';

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Cache-Control': 'no-store',
  };
  if (effectiveBrokerId) {
    headers['X-Broker-ID'] = effectiveBrokerId;
  }
  if (options?.sessionId?.trim()) {
    headers['X-RTX5-Session'] = options.sessionId.trim();
  }

  // Honor explicit baseUrl overrides verbatim (e.g. unit tests or custom server screens).
  if (explicitBase) {
    const explicitBridge = resolveBridgeOriginFromApiBase(explicitBase);
    if (explicitBridge) {
      return {
        statusUrl: rewriteBridgeHttpUrl(`${explicitBridge}/api/tcp-client/status`),
        fallbackStatusUrl: null,
        headers,
      };
    }

    const explicitRemote = resolveHttpOrigin(explicitBase);
    if (explicitRemote) {
      return {
        statusUrl: `${explicitRemote}/api/tcp-client/status`,
        fallbackStatusUrl: null,
        headers,
      };
    }
  }

  // When the mobile app connects via its local loopback Binary TCP bridge
  // (`127.0.0.1:18404`), poll the local bridge's `/api/tcp-client/status` FIRST
  // (<1 ms loopback read of the phone's true Binary TCP RTT with zero external
  // internet bandwidth), falling back to the remote web terminal status endpoint
  // only if the local bridge status endpoint is unavailable.
  const bridgeOrigin = resolveBridgeOriginFromApiBase(effectiveBase);
  if (bridgeOrigin) {
    const webTerminalOrigin = resolveConfiguredWebTerminalStatusOrigin();
    return {
      statusUrl: rewriteBridgeHttpUrl(`${bridgeOrigin}/api/tcp-client/status`),
      fallbackStatusUrl: `${webTerminalOrigin}/api/tcp-client/status`,
      headers,
    };
  }

  const remoteOrigin = resolveHttpOrigin(effectiveBase);
  if (remoteOrigin) {
    return {
      statusUrl: `${remoteOrigin}/api/tcp-client/status`,
      fallbackStatusUrl: null,
      headers,
    };
  }

  const webTerminalOrigin = resolveConfiguredWebTerminalStatusOrigin();
  return {
    statusUrl: `${webTerminalOrigin}/api/tcp-client/status`,
    fallbackStatusUrl: rewriteBridgeHttpUrl(`${DEFAULT_LOCAL_BRIDGE_ORIGIN}/api/tcp-client/status`),
    headers,
  };
};

const normalizeTcpWireStatusPayload = (payload: unknown): TcpWireStatus | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const record = payload as Record<string, unknown>;
  const rttMs = toPositiveFinite(record.rtt_ms ?? record.rttMs);
  const avgRttMs = toPositiveFinite(record.avg_rtt_ms ?? record.avgRttMs);

  return {
    connected: typeof record.connected === 'boolean' ? record.connected : undefined,
    rtt_ms: rttMs,
    avg_rtt_ms: avgRttMs,
    target_tcp: typeof record.target_tcp === 'string' ? record.target_tcp : undefined,
    broker_id: typeof record.broker_id === 'string' ? record.broker_id : undefined,
    broker_name: typeof record.broker_name === 'string' ? record.broker_name : undefined,
    mode: typeof record.mode === 'string' ? record.mode : undefined,
  };
};

/**
 * Updates device network connectivity (`NetInfo`), immediately clearing stale
 * RTT when offline and stopping/resuming the shared poller cleanly.
 */
export function setConnectionNetworkOnline(online: boolean): void {
  ensureRuntimeSubscriptions();
  useConnectionTelemetryStore.getState().setOnline(online);
  syncPollingLifecycle();
  syncGatewaySnapshotFromTelemetry();
}

export function probeGatewayLatencyOnce(options?: GatewayProbeOptions): Promise<void> {
  if (
    isLatencyProbeLifecycleSuspended() ||
    !interactionLifecycle.isForeground() ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    isOfflineNetwork() ||
    !useConnectionTelemetryStore.getState().isOnline
  ) {
    return Promise.resolve();
  }

  ensureRuntimeSubscriptions();
  syncSessionIdentity();
  if (inFlightProbePromise) {
    return inFlightProbePromise;
  }

  const generation = probeGeneration;
  const resolvedTcpStatusRequest = resolveActiveTcpStatusRequest(options);
  const headers = resolvedTcpStatusRequest.headers;
  if (!resolvedTcpStatusRequest.statusUrl) {
    return Promise.resolve();
  }
  let statusUrl: string = resolvedTcpStatusRequest.statusUrl;
  let fallbackStatusUrl: string | null = resolvedTcpStatusRequest.fallbackStatusUrl;

  // Classify the legs once: a loopback primary (active bridge session) keeps its
  // external fallback available after the resume-suppress window, while a
  // no-session external primary (web-terminal origin with a loopback fallback)
  // shares the 60 s external cooldown + 2500 ms resume-suppress window so it
  // cannot spam external HTTPS every 10 s poll / resume while the loopback
  // bridge is still rebinding. When suppressed, the loopback fallback becomes
  // the primary leg outright (no external request is launched at all).
  const primaryIsLoopback = resolveBridgeOriginFromApiBase(statusUrl) !== null;
  const resolvedFallbackIsLoopback = fallbackStatusUrl
    ? resolveBridgeOriginFromApiBase(fallbackStatusUrl) !== null
    : false;
  const isNoSessionExternalPrimary =
    !primaryIsLoopback &&
    resolvedFallbackIsLoopback &&
    statusUrl.startsWith(resolveConfiguredWebTerminalStatusOrigin());
  const probeStartedMs = Date.now();
  const withinExternalResumeSuppress =
    lastForegroundResumeAtMs > 0 &&
    probeStartedMs - lastForegroundResumeAtMs < EXTERNAL_STATUS_RESUME_SUPPRESS_MS;
  const externalCooldownActive =
    lastExternalStatusFallbackAt > 0 &&
    probeStartedMs - lastExternalStatusFallbackAt < EXTERNAL_STATUS_FALLBACK_COOLDOWN_MS;
  if (isNoSessionExternalPrimary && (withinExternalResumeSuppress || externalCooldownActive)) {
    statusUrl = fallbackStatusUrl as string;
    fallbackStatusUrl = null;
  } else if (isNoSessionExternalPrimary && !isLatencyProbeLifecycleSuspended()) {
    lastExternalStatusFallbackAt = probeStartedMs;
  }
  const suppressExternalFallback =
    withinExternalResumeSuppress && (primaryIsLoopback || isNoSessionExternalPrimary);

  const controller = new AbortController();
  probeAbortController = controller;

  const tryFetchStatus = async (url: string): Promise<TcpWireStatus | null> => {
    // Re-check right before launching each leg (primary and fallback). The app
    // may have entered background/inactive while the previous leg was running,
    // and a fresh request must never be opened after suspension begins.
    if (isLatencyProbeLifecycleSuspended() || controller.signal.aborted) {
      return null;
    }
    try {
      const statusRes = await fetchWithTimeout(url, headers, controller.signal);
      if (generation !== probeGeneration || controller.signal.aborted || !statusRes.ok) {
        return null;
      }

      const rawPayload = await statusRes.json().catch(() => null);
      if (generation !== probeGeneration || controller.signal.aborted) {
        return null;
      }

      return normalizeTcpWireStatusPayload(rawPayload);
    } catch {
      return null;
    }
  };

  const expectedBrokerId = String(headers['X-Broker-ID'] ?? '').trim().toLowerCase();
  const hasPositiveWireRtt = (status: TcpWireStatus | null): boolean => {
    if (
      !status ||
      status.connected === false ||
      !((typeof status.avg_rtt_ms === 'number' && status.avg_rtt_ms > 0) ||
        (typeof status.rtt_ms === 'number' && status.rtt_ms > 0))
    ) {
      return false;
    }

    // If the remote status endpoint explicitly identifies a different broker than the
    // active session, reject it so we fall back to the local bridge's actual broker RTT.
    if (
      expectedBrokerId &&
      typeof status.broker_id === 'string' &&
      status.broker_id.trim().length > 0 &&
      status.broker_id.trim().toLowerCase() !== expectedBrokerId
    ) {
      return false;
    }

    return true;
  };

  const runProbe = async (): Promise<void> => {
    try {
      let parsed = await tryFetchStatus(statusUrl);
      if (generation !== probeGeneration || controller.signal.aborted) {
        return;
      }

      if (!hasPositiveWireRtt(parsed) && fallbackStatusUrl && fallbackStatusUrl !== statusUrl) {
        const isFallbackLocalBridge = resolveBridgeOriginFromApiBase(fallbackStatusUrl) !== null;
        const nowMs = Date.now();
        // Cold-start path with no broker session points the primary URL at the
        // external web terminal: when the app is not foreground-active, neither
        // that primary request nor this fallback leg may launch at all. The
        // AppState part of the guard covers launches before AppProviders runs.
        // Within the short post-resume suppress window an external fallback leg
        // is also held back (the loopback leg rebinds first).
        const canTryFallback =
          !isLatencyProbeLifecycleSuspended() &&
          (isFallbackLocalBridge ||
            (!isOfflineNetwork() &&
              !suppressExternalFallback &&
              (lastExternalStatusFallbackAt === 0 ||
                nowMs - lastExternalStatusFallbackAt >= EXTERNAL_STATUS_FALLBACK_COOLDOWN_MS)));
        if (canTryFallback) {
          if (!isFallbackLocalBridge) {
            lastExternalStatusFallbackAt = nowMs;
          }
          // Last-moment re-check immediately before the fallback request,
          // covering suspension that engaged during the primary probe above.
          if (isLatencyProbeLifecycleSuspended()) {
            return;
          }
          const fallbackParsed = await tryFetchStatus(fallbackStatusUrl);
          if (generation !== probeGeneration || controller.signal.aborted) {
            return;
          }
          if (fallbackParsed) {
            parsed = fallbackParsed;
          }
        }
      }

      if (parsed) {
        useConnectionTelemetryStore.getState().setTcpStatus(parsed, Date.now());
        const measuredWireRtt = extractBridgeGatewayLatencyMs(parsed);
        if (measuredWireRtt !== undefined) {
          reportObservedNetworkRttMs(measuredWireRtt);
        }
      }
    } catch {
      // Ignore abort/transient errors; freshness guard expires stale wireRttMs after 15 s
      // and falls back naturally to real WebSocket ping/pong RTT.
    } finally {
      if (probeAbortController === controller) {
        probeAbortController = null;
      }

      if (inFlightProbePromise === probePromise) {
        inFlightProbePromise = null;
      }

      syncGatewaySnapshotFromTelemetry();
    }
  };

  const probePromise = runProbe();
  inFlightProbePromise = probePromise;
  return probePromise;
}

const clearResumeProbeStaggerTimer = (): void => {
  if (resumeProbeStaggerTimer !== null) {
    clearTimeout(resumeProbeStaggerTimer);
    resumeProbeStaggerTimer = null;
  }
};

// Route ad-hoc resume/session-change probes through the same 350 ms foreground
// stagger instead of firing at T+0 alongside resume layout + socket dials.
const scheduleResumeStaggeredProbe = (): void => {
  clearResumeProbeStaggerTimer();
  resumeProbeStaggerTimer = setTimeout(() => {
    resumeProbeStaggerTimer = null;
    void probeGatewayLatencyOnce();
  }, GATEWAY_RESUME_PROBE_STAGGER_MS);
  (resumeProbeStaggerTimer as { unref?: () => void }).unref?.();
};

const stopPolling = (): void => {
  clearResumeProbeStaggerTimer();
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  probeGeneration += 1;
  probeAbortController?.abort();
  probeAbortController = null;
  inFlightProbePromise = null;
};

/**
 * Immediately stops scheduled `/api/tcp-client/status` polling and aborts any
 * in-flight probe (called on OS background suspension, iOS inactive, and pre-OTA reload quiesce).
 */
export function abortInFlightGatewayLatencyProbe(): void {
  pollingWasSuspended = true;
  stopPolling();
}

const syncPollingLifecycle = (): void => {
  const suspendedByLifecycle =
    isLatencyProbeLifecycleSuspended() ||
    !interactionLifecycle.isForeground() ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced();
  if (suspendedByLifecycle) {
    pollingWasSuspended = true;
  }

  if (
    listeners.size === 0 ||
    suspendedByLifecycle ||
    isOfflineNetwork() ||
    !useConnectionTelemetryStore.getState().isOnline
  ) {
    stopPolling();
    return;
  }

  if (!pollTimer) {
    if (pollingWasSuspended) {
      pollingWasSuspended = false;
      lastForegroundResumeAtMs = Date.now();
      clearResumeProbeStaggerTimer();
      resumeProbeStaggerTimer = setTimeout(() => {
        resumeProbeStaggerTimer = null;
        void probeGatewayLatencyOnce();
      }, GATEWAY_RESUME_PROBE_STAGGER_MS);
      (resumeProbeStaggerTimer as { unref?: () => void }).unref?.();
    } else {
      void probeGatewayLatencyOnce();
    }
    pollTimer = setInterval(() => {
      void probeGatewayLatencyOnce();
    }, GATEWAY_PING_POLL_INTERVAL_MS);
    (pollTimer as { unref?: () => void }).unref?.();
  }
};

// Keep `useConnectionTelemetryStore.isOnline` synchronized globally across ALL tabs
// (Trade, History, Settings, Login), not only when Quotes or Chart mounts `useTcpStatusPoller`.
let networkQualityUnsubscribe: (() => void) | null = null;
const ensureNetworkQualitySubscription = (): void => {
  if (networkQualityUnsubscribe) {
    return;
  }
  networkQualityUnsubscribe = subscribeNetworkQuality((snapshot) => {
    if (lastObservedNetworkQualityOnline === snapshot.isOnline) {
      return;
    }
    lastObservedNetworkQualityOnline = snapshot.isOnline;
    if (useConnectionTelemetryStore.getState().isOnline !== snapshot.isOnline) {
      useConnectionTelemetryStore.getState().setOnline(snapshot.isOnline);
      syncPollingLifecycle();
      syncGatewaySnapshotFromTelemetry();
    }
  });
};
ensureNetworkQualitySubscription();

const ensureRuntimeSubscriptions = (): void => {
  ensureNetworkQualitySubscription();
  if (runtimeSubscriptionsBound) {
    return;
  }

  runtimeSubscriptionsBound = true;
  if (isOfflineNetwork() && useConnectionTelemetryStore.getState().isOnline) {
    useConnectionTelemetryStore.getState().setOnline(false);
  }
  syncSessionIdentity();
  syncFeedHealthIntoTelemetry();
  refreshTradeLatency();
  syncGatewaySnapshotFromTelemetry();

  runtimeUnsubscribers = [
    useConnectionTelemetryStore.subscribe(() => {
      syncGatewaySnapshotFromTelemetry();
    }),
    subscribeFeedHealth(() => {
      syncFeedHealthIntoTelemetry();
    }),
    subscribeOrderLatencySamples(() => {
      refreshTradeLatency();
    }),
    subscribeActiveBrokerSession(() => {
      const changed = syncSessionIdentity();
      if (changed) {
        useConnectionTelemetryStore.getState().resetBrokerTelemetry();
      }
      refreshTradeLatency();
      syncGatewaySnapshotFromTelemetry();
      if (
        changed &&
        listeners.size > 0 &&
        interactionLifecycle.isForeground() &&
        !isLatencyProbeLifecycleSuspended() &&
        useConnectionTelemetryStore.getState().isOnline
      ) {
        scheduleResumeStaggeredProbe();
      }
    }),
    subscribePublicBrokerContext(() => {
      probeGeneration += 1;
      syncGatewaySnapshotFromTelemetry();
      if (
        listeners.size > 0 &&
        interactionLifecycle.isForeground() &&
        !isLatencyProbeLifecycleSuspended() &&
        useConnectionTelemetryStore.getState().isOnline
      ) {
        scheduleResumeStaggeredProbe();
      }
    }),
    interactionLifecycle.register(() => {
      if (isLatencyProbeLifecycleSuspended()) {
        probeAbortController?.abort();
      }
      syncPollingLifecycle();
    }),
    subscribeTimedFetchLifecycle(() => {
      // Abort any in-flight probe the moment suspension engages, instead of
      // waiting for the probe timeout or the next polling tick.
      if (isLatencyProbeLifecycleSuspended()) {
        probeAbortController?.abort();
      }
      syncPollingLifecycle();
    }),
  ];
};

export function getConnectionLatencySnapshot(): ConnectionLatencySnapshot {
  ensureRuntimeSubscriptions();
  syncGatewaySnapshotFromTelemetry();
  return currentSnapshot;
}

export function subscribeConnectionLatency(listener: Listener): () => void {
  ensureRuntimeSubscriptions();
  listeners.add(listener);
  syncPollingLifecycle();

  return () => {
    listeners.delete(listener);
    syncPollingLifecycle();
  };
}

/**
 * React hook returning `{ gatewayLatencyMs, gatewayConnected, tradeLatencyMs, sessionScope }`.
 * When `active` is `false` (hidden tabs / retained offscreen routes), the hook
 * does NOT subscribe or poll, preventing background re-renders while preserving
 * the latest painted values for smooth tab switches.
 */
export function useConnectionLatency(active = true): ConnectionLatencySnapshot {
  const subscribe = useCallback(
    (listener: Listener) => {
      if (!active) {
        return () => {};
      }

      return subscribeConnectionLatency(listener);
    },
    [active],
  );

  const getSnapshot = useCallback(
    () => getConnectionLatencySnapshot(),
    [],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** @internal Test seam to reset module runtime state between unit tests. */
export function __resetConnectionLatencyForTests(): void {
  pollingWasSuspended = false;
  stopPolling();
  listeners.clear();
  for (const unsubscribe of runtimeUnsubscribers) {
    try {
      unsubscribe();
    } catch {
      // Ignore cleanup errors during test teardown.
    }
  }
  runtimeUnsubscribers = [];
  runtimeSubscriptionsBound = false;
  if (networkQualityUnsubscribe) {
    try {
      networkQualityUnsubscribe();
    } catch {
      // Ignore cleanup errors during test teardown.
    }
    networkQualityUnsubscribe = null;
  }
  ensureNetworkQualitySubscription();
  probeGeneration += 1;
  lastExternalStatusFallbackAt = 0;
  lastForegroundResumeAtMs = 0;
  lastReportedWsLatencyMeasuredAt = 0;
  lastObservedNetworkQualityOnline = null;
  activeSessionScope = '';
  activeAccountLogin = undefined;
  sessionActivatedAtMs = Date.now();
  latestJournalTradeEntry = undefined;
  __resetConnectionTelemetryStoreForTests();
  currentSnapshot = Object.freeze({
    gatewayLatencyMs: undefined,
    gatewayConnected: false,
    tradeLatencyMs: undefined,
    sessionScope: '',
  });
}
