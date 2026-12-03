// =============================================================================
// FILE: src/state/connectionLatency.test.ts
// PURPOSE: Unit tests for `src/state/connectionLatency.ts` covering compact
//   latency formatting (`ms : <time>` and `<time> ms`), `/api/tcp-client/status`
//   RTT parsing & `X-Broker-ID` headers (both local bridge and deployed HTTPS),
//   WebSocket `ping` -> `pong` RTT fallback, offline clearing, session-scoped
//   trade time resolution across market orders and closes, and Quotes/Chart-only
//   header placement.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  __resetConnectionLatencyForTests,
  extractBridgeGatewayLatencyMs,
  formatCompactLatencyNumber,
  formatGatewayPingBadge,
  formatLatencyWithUnit,
  getConnectionLatencySnapshot,
  probeGatewayLatencyOnce,
  recordTradeJournalLatencyMs,
  resolveBridgeOriginFromApiBase,
  resolveLatestTradeLatencyMs,
  setConnectionNetworkOnline,
  subscribeConnectionLatency,
} from './connectionLatency';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from './activeBrokerSession';
import {
  recordOrderLatencySample,
  resetOrderLatencyTelemetryForTests,
} from './orderLatencyTelemetry';
import { buildJournalSessionScopeKey } from './journalSessionScope';
import { useConnectionTelemetryStore } from './useConnectionTelemetryStore';
import { interactionLifecycle } from '../utils/interactionLifecycle';

const activateSession = (accountLogin: string, apiBase = 'http://127.0.0.1:18404/api/v2') =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin,
      apiBase,
      feedWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v2$/, '/ws/feed'),
      tradeWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v2$/, '/ws/v2'),
      feedStatusUrl: apiBase.replace(/\/api\/v2$/, '/ws/feed/status'),
      servicesDomain: new URL(apiBase).host,
      configVersion: 'v1',
    },
    {
      accessToken: `tok-${accountLogin}`,
      refreshToken: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

test('latency formatting matches deployed web parity for sub-ms, single-digit, and >=10ms values', () => {
  assert.equal(formatCompactLatencyNumber(undefined), '--');
  assert.equal(formatCompactLatencyNumber(Number.NaN), '--');
  assert.equal(formatCompactLatencyNumber(-1), '--');
  assert.equal(formatCompactLatencyNumber(0), '0');
  assert.equal(formatCompactLatencyNumber(0.12), '0.12');
  assert.equal(formatCompactLatencyNumber(0.8), '0.80');
  assert.equal(formatCompactLatencyNumber(4.24), '4.24');
  assert.equal(formatCompactLatencyNumber(5.0), '5.00');
  assert.equal(formatCompactLatencyNumber(14.4), '14');
  assert.equal(formatCompactLatencyNumber(125.7), '126');

  assert.equal(formatGatewayPingBadge(undefined), 'Ping : --');
  assert.equal(formatGatewayPingBadge(0.12), 'Ping : 0.12ms');
  assert.equal(formatGatewayPingBadge(14.2), 'Ping : 14ms');

  assert.equal(formatLatencyWithUnit(undefined), '--');
  assert.equal(formatLatencyWithUnit(0.12), '0.12 ms');
  assert.equal(formatLatencyWithUnit(18.4), '18 ms');
  assert.equal(formatLatencyWithUnit(2.34), '2.34 ms');
});

test('extractBridgeGatewayLatencyMs prefers avg_rtt_ms with rtt_ms fallback and respects disconnected state', () => {
  assert.equal(extractBridgeGatewayLatencyMs({ connected: true, rtt_ms: 12.6, avg_rtt_ms: 15.1 }), 15.1);
  assert.equal(extractBridgeGatewayLatencyMs({ connected: true, rtt_ms: 0.12, avg_rtt_ms: 0 }), 0.12);
  assert.equal(extractBridgeGatewayLatencyMs({ connected: true, rtt_ms: 0, avg_rtt_ms: 0 }), undefined);
  assert.equal(extractBridgeGatewayLatencyMs({ connected: false, rtt_ms: 12.6, avg_rtt_ms: 15.1 }), undefined);
  assert.equal(extractBridgeGatewayLatencyMs(null), undefined);

  assert.equal(resolveBridgeOriginFromApiBase('http://127.0.0.1:18404/api/v2'), 'http://127.0.0.1:18404');
  assert.equal(resolveBridgeOriginFromApiBase('http://10.0.2.2:18404/api/v2'), 'http://10.0.2.2:18404');
  assert.equal(resolveBridgeOriginFromApiBase('https://services.example.com/api/v2'), null);
});

test('resolveLatestTradeLatencyMs scopes by session and prefers newer trade operations', () => {
  const scope = 'broker-a|10001|127.0.0.1:18404';
  const now = 1_800_000_000_000;

  assert.equal(
    resolveLatestTradeLatencyMs({
      samples: [
        {
          sequence: 1,
          phase: 'placement_terminal',
          transport: 'rest',
          traceId: 't1',
          sessionScope: 'other-broker|99999|other',
          backendLatencyMs: 3.2,
          totalMs: 40,
          recordedAtEpochMs: now + 5000,
        },
        {
          sequence: 2,
          phase: 'placement_terminal',
          transport: 'rest',
          traceId: 't2',
          sessionScope: scope,
          backendLatencyMs: 1.85,
          totalMs: 28,
          recordedAtEpochMs: now + 1000,
        },
      ],
      sessionScope: scope,
      accountLogin: '10001',
      sessionActivatedAtMs: now,
    }),
    1.85,
  );

  assert.equal(
    resolveLatestTradeLatencyMs({
      samples: [
        {
          sequence: 2,
          phase: 'placement_terminal',
          transport: 'rest',
          traceId: 't2',
          sessionScope: scope,
          backendLatencyMs: 1.85,
          totalMs: 28,
          recordedAtEpochMs: now + 1000,
        },
      ],
      terminalEntries: [
        {
          createdAt: new Date(now + 3000).toISOString(),
          source: 'Trades',
          accountLogin: '10001',
          latencyMs: 6.4,
        },
      ],
      sessionScope: scope,
      accountLogin: '10001',
      sessionActivatedAtMs: now,
    }),
    6.4,
  );
});

test('probeGatewayLatencyOnce reads /api/tcp-client/status with X-Broker-ID and isolates trade latency across account switches', async (t) => {
  const originalFetch = globalThis.fetch;
  __resetActiveBrokerSessionForTests();
  __resetConnectionLatencyForTests();
  resetOrderLatencyTelemetryForTests();
  interactionLifecycle.setActive(true, true);

  t.after(() => {
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
    __resetConnectionLatencyForTests();
    resetOrderLatencyTelemetryForTests();
  });

  const capture = activateSession('10001');
  const scope = buildJournalSessionScopeKey(capture.session);

  let requestedUrl = '';
  let requestedBrokerHeader = '';
  globalThis.fetch = (async (url, init) => {
    requestedUrl = String(url);
    const hdrs = (init?.headers ?? {}) as Record<string, string>;
    requestedBrokerHeader = hdrs['X-Broker-ID'] ?? '';
    return new Response(JSON.stringify({ connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14, target_tcp: '127.0.0.1:4443' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const unsubscribe = subscribeConnectionLatency(() => { });
  t.after(unsubscribe);

  await probeGatewayLatencyOnce();
  assert.equal(requestedUrl, 'http://127.0.0.1:18404/api/tcp-client/status');
  assert.equal(requestedBrokerHeader, 'broker-a');
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, 0.14);
  assert.equal(getConnectionLatencySnapshot().gatewayConnected, true);

  // If the local bridge status endpoint fails, fall back cleanly to the remote web terminal status endpoint.
  const requestedUrls: string[] = [];
  globalThis.fetch = (async (url) => {
    const target = String(url);
    requestedUrls.push(target);
    if (target.startsWith('http://127.0.0.1:18404')) {
      return new Response('unavailable', { status: 503 });
    }
    return new Response(JSON.stringify({ connected: true, rtt_ms: 14.2, avg_rtt_ms: 15.6 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await probeGatewayLatencyOnce();
  assert.deepEqual(requestedUrls, [
    'http://127.0.0.1:18404/api/tcp-client/status',
    'https://webterminal.orrnn.com/api/tcp-client/status',
  ]);
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, 15.6);

  // Record a trade placement for account 10001 and verify tradeLatencyMs updates.
  recordOrderLatencySample({
    phase: 'placement_terminal',
    transport: 'rest',
    sessionScope: scope,
    backendLatencyMs: 2.4,
    totalMs: 21,
  });

  await new Promise((resolve) => setTimeout(resolve, 15));
  assert.equal(getConnectionLatencySnapshot().tradeLatencyMs, 2.4);

  // Record a newer trade journal latency (e.g. position close) for account 10001.
  recordTradeJournalLatencyMs({
    latencyMs: 5.7,
    accountLogin: '10001',
    createdAt: new Date(Date.now() + 2_000).toISOString(),
  });
  assert.equal(getConnectionLatencySnapshot().tradeLatencyMs, 5.7);

  // Switch to account 10002: account 10001's trade and gateway latency must clear immediately.
  activateSession('10002');
  assert.equal(getConnectionLatencySnapshot().tradeLatencyMs, undefined);
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, undefined);
});

test('remote deployed URL polls /api/tcp-client/status and falls back to real WS ping/pong RTT without faking', async (t) => {
  const originalFetch = globalThis.fetch;
  __resetActiveBrokerSessionForTests();
  __resetConnectionLatencyForTests();
  resetOrderLatencyTelemetryForTests();
  interactionLifecycle.setActive(true, true);

  t.after(() => {
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
    __resetConnectionLatencyForTests();
    resetOrderLatencyTelemetryForTests();
  });

  activateSession('10003', 'https://tcp-terminal.orrnn.com/api/v2');

  let requestedUrl = '';
  globalThis.fetch = (async (url) => {
    requestedUrl = String(url);
    return new Response(JSON.stringify({ error: 'unavailable' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  await probeGatewayLatencyOnce();
  assert.equal(requestedUrl, 'https://tcp-terminal.orrnn.com/api/tcp-client/status');
  // Never invent a fake RTT when /api/tcp-client/status is unavailable and no WS pong exists.
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, undefined);

  // Real WS ping -> pong populates fallback RTT cleanly.
  useConnectionTelemetryStore.getState().setConnectionState('connected');
  useConnectionTelemetryStore.getState().recordWsLatency(37.6, Date.now());
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, 37.6);
  assert.equal(getConnectionLatencySnapshot().gatewayConnected, true);

  // Offline immediately clears RTT so no stale number freezes on screen.
  setConnectionNetworkOnline(false);
  assert.equal(getConnectionLatencySnapshot().gatewayLatencyMs, undefined);
  assert.equal(getConnectionLatencySnapshot().gatewayConnected, false);
});

test('HeaderGatewayPingBadge beside AppMenuIcon is rendered on Chart only, while Quotes uses subheader Ping', () => {
  const quotesSource = readFileSync(resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'), 'utf8');
  const chartSource = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  const appHeaderSource = readFileSync(resolve(process.cwd(), 'src/ui/components/AppHeader.tsx'), 'utf8');

  assert.doesNotMatch(appHeaderSource, /HeaderGatewayPingBadge/);
  assert.doesNotMatch(quotesSource, /HeaderGatewayPingBadge|showGatewayPing/);
  assert.match(quotesSource, /<QuotesPingControl\b/);

  const chartMenuIdx = chartSource.indexOf('<AppMenuIcon');
  const chartBadgeIdx = chartSource.indexOf('<HeaderGatewayPingBadge');
  assert.ok(chartMenuIdx !== -1 && chartBadgeIdx > chartMenuIdx);
});
