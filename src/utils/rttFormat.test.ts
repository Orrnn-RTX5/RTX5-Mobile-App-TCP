// =============================================================================
// FILE: src/utils/rttFormat.test.ts
// PURPOSE: Unit & contract tests for the Live Connection Status & RTT Indicator:
//   - Deployed URL parity formatting (`0.1ms`, `24ms`, `RTT 0.12 ms`, `RTT unavailable`)
//   - Priority resolution (`wireRttMs` avg_rtt_ms > rtt_ms -> fallback `wsLatencyMs`)
//   - Freshness guards (15 s TCP status expiry, 60 s WS ping expiry, offline clearing)
//   - Pong echo matching fallback order
//   - Health colors (`< 200 ms` green, `>= 200 ms` / unavailable yellow)
//   - Broker/account isolation in `useConnectionTelemetryStore`
//   - Placement contract: indicator is mounted ONLY on Quotes and Chart screens
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  computeNextRttExpiryDelayMs,
  extractPongEchoId,
  formatDetailedRtt,
  formatWireLatency,
  isHealthyRtt,
  resolveConnectionStatusVisual,
  resolveDisplayedRttMs,
  TCP_STATUS_MAX_AGE_MS,
  WS_LATENCY_MAX_AGE_MS,
} from './rttFormat';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../state/activeBrokerSession';
import {
  __resetConnectionTelemetryStoreForTests,
  useConnectionTelemetryStore,
} from '../state/useConnectionTelemetryStore';

const activateBroker = (brokerId: string, accountLogin: string) =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId,
      accountLogin,
      apiBase: `https://${brokerId}.example.com/api/v2`,
      feedWsBase: `wss://${brokerId}.example.com/ws/feed`,
      tradeWsBase: `wss://${brokerId}.example.com/ws/v2`,
      feedStatusUrl: `https://${brokerId}.example.com/ws/feed/status`,
      servicesDomain: `${brokerId}.example.com`,
      configVersion: 'v1',
    },
    {
      accessToken: `tok-${brokerId}-${accountLogin}`,
      refreshToken: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

test('deployed URL RTT formatting matches web terminal parity for sub-ms, single-digit, and >=10ms values', () => {
  assert.equal(formatWireLatency(0.12), '0.12ms');
  assert.equal(formatWireLatency(0.44), '0.44ms');
  assert.equal(formatWireLatency(1.24), '1.24ms');
  assert.equal(formatWireLatency(8.71), '8.71ms');
  assert.equal(formatWireLatency(24.4), '24ms');
  assert.equal(formatWireLatency(178.4), '178ms');
  assert.equal(formatWireLatency(250.0), '250ms');

  assert.equal(formatDetailedRtt(0.12), 'RTT 0.12 ms');
  assert.equal(formatDetailedRtt(178.4), 'RTT 178.40 ms');
  assert.equal(formatDetailedRtt(250.0), 'RTT 250.00 ms');
  assert.equal(formatDetailedRtt(null), 'RTT unavailable');

  assert.equal(isHealthyRtt(0.12), true);
  assert.equal(isHealthyRtt(199.9), true);
  assert.equal(isHealthyRtt(200), false);
  assert.equal(isHealthyRtt(250), false);
  assert.equal(isHealthyRtt(null), false);
});

test('resolveDisplayedRttMs enforces TCP wire priority, WS fallback, and strict 15s / 60s expiry', () => {
  const now = 1_800_000_000_000;

  // Co-located server: avg_rtt_ms wins over rtt_ms and wsLatencyMs.
  const colocated = resolveDisplayedRttMs({
    connectionState: 'connected',
    now,
    tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
    tcpStatusFetchedAt: now - 1_000,
    wsLastLatencyMs: 38.2,
    wsLatencyMeasuredAt: now - 5_000,
  });
  assert.deepEqual(colocated, {
    latencyMs: 0.14,
    wireRttMs: 0.14,
    wsLatencyMs: 38.2,
    source: 'tcp_wire',
  });

  // When TCP status ages past 15s, falls back automatically to fresh WS ping RTT.
  const tcpStaleFallback = resolveDisplayedRttMs({
    connectionState: 'connected',
    now,
    tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
    tcpStatusFetchedAt: now - TCP_STATUS_MAX_AGE_MS - 1,
    wsLastLatencyMs: 42.5,
    wsLatencyMeasuredAt: now - 10_000,
  });
  assert.deepEqual(tcpStaleFallback, {
    latencyMs: 42.5,
    wireRttMs: null,
    wsLatencyMs: 42.5,
    source: 'ws_ping',
  });

  // When WS sample ages past 60s and TCP is unavailable, RTT becomes null ("Connected" / "RTT unavailable").
  const expired = resolveDisplayedRttMs({
    connectionState: 'connected',
    now,
    tcpStatus: { connected: false, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
    tcpStatusFetchedAt: now - 1_000,
    wsLastLatencyMs: 42.5,
    wsLatencyMeasuredAt: now - WS_LATENCY_MAX_AGE_MS - 1,
  });
  assert.deepEqual(expired, {
    latencyMs: null,
    wireRttMs: null,
    wsLatencyMs: null,
    source: 'none',
  });

  // Disconnected / offline never exposes a displayed latency.
  const offline = resolveDisplayedRttMs({
    connectionState: 'offline',
    now,
    tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
    tcpStatusFetchedAt: now - 500,
    wsLastLatencyMs: 30,
    wsLatencyMeasuredAt: now - 500,
  });
  assert.equal(offline.latencyMs, null);
  assert.equal(offline.source, 'none');

  // Exact expiry delay scheduler avoids 1Hz polling while waking right at 15s TCP / 60s WS boundaries.
  assert.equal(
    computeNextRttExpiryDelayMs({
      connectionState: 'connected',
      now,
      tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
      tcpStatusFetchedAt: now - 1_000,
      wsLastLatencyMs: 38.2,
      wsLatencyMeasuredAt: now - 5_000,
    }),
    TCP_STATUS_MAX_AGE_MS - 1_000 + 50,
  );
  assert.equal(
    computeNextRttExpiryDelayMs({
      connectionState: 'connected',
      now,
      tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
      tcpStatusFetchedAt: now - TCP_STATUS_MAX_AGE_MS - 1,
      wsLastLatencyMs: 42.5,
      wsLatencyMeasuredAt: now - 10_000,
    }),
    WS_LATENCY_MAX_AGE_MS - 10_000 + 50,
  );
  assert.equal(
    computeNextRttExpiryDelayMs({
      connectionState: 'offline',
      now,
      tcpStatus: { connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14 },
      tcpStatusFetchedAt: now - 500,
      wsLastLatencyMs: 30,
      wsLatencyMeasuredAt: now - 500,
    }),
    null,
  );
});

test('extractPongEchoId resolves echoed ping IDs in exact web terminal fallback order', () => {
  assert.equal(extractPongEchoId({ action: 'pong', request_id: 1732094400001 }), 1732094400001);
  assert.equal(extractPongEchoId({ action: 'pong', data: { request_id: 1732094400002 } }), 1732094400002);
  assert.equal(extractPongEchoId({ type: 'pong', ping_timestamp: 1732094400003 }), 1732094400003);
  assert.equal(extractPongEchoId({ type: 'pong', request_timestamp: 1732094400004 }), 1732094400004);
  assert.equal(extractPongEchoId({ type: 'pong', timestamp: 1732094400005 }), 1732094400005);
  assert.equal(extractPongEchoId({ type: 'pong', data: { timestamp: 1732094400006 } }), 1732094400006);
  assert.equal(extractPongEchoId({ action: 'pong', request_id: null }), null);
});

test('resolveConnectionStatusVisual maps states, stale flag, and dark/light RTT health colors accurately', () => {
  const connectedFastDark = resolveConnectionStatusVisual({
    connectionState: 'connected',
    isStale: false,
    latencyMs: 0.12,
    isDark: true,
  });
  assert.equal(connectedFastDark.dotColor, '#22C55E');
  assert.equal(connectedFastDark.pillLabel, 'Connected 0.12ms');
  assert.equal(connectedFastDark.rttColor, '#4ADE80');

  const connectedSlowLight = resolveConnectionStatusVisual({
    connectionState: 'connected',
    isStale: false,
    latencyMs: 250,
    isDark: false,
  });
  assert.equal(connectedSlowLight.pillLabel, 'Connected 250ms');
  assert.equal(connectedSlowLight.rttColor, '#CA8A04');

  const connectedNoRtt = resolveConnectionStatusVisual({
    connectionState: 'connected',
    isStale: false,
    latencyMs: null,
    isDark: true,
  });
  assert.equal(connectedNoRtt.pillLabel, 'Connected');
  assert.equal(connectedNoRtt.rttColor, '#FACC15');

  const stale = resolveConnectionStatusVisual({
    connectionState: 'connected',
    isStale: true,
    latencyMs: 12,
    isDark: true,
  });
  assert.equal(stale.dotColor, '#F97316');
  assert.equal(stale.pillLabel, 'Stale Data');
  assert.equal(stale.statusDetailLabel, 'Stale Data (Stale)');

  const offline = resolveConnectionStatusVisual({
    connectionState: 'offline',
    isStale: false,
    latencyMs: null,
    isDark: true,
  });
  assert.equal(offline.dotColor, '#6B7280');
  assert.equal(offline.pillLabel, 'Offline');
});

test('useConnectionTelemetryStore clears RTT immediately on offline and isolates across broker switches', (t) => {
  __resetActiveBrokerSessionForTests();
  __resetConnectionTelemetryStoreForTests();
  t.after(() => {
    __resetActiveBrokerSessionForTests();
    __resetConnectionTelemetryStoreForTests();
  });

  activateBroker('broker-a', '10001');
  const store = useConnectionTelemetryStore.getState();
  store.setTcpStatus({ connected: true, rtt_ms: 0.12, avg_rtt_ms: 0.14, target_tcp: '127.0.0.1:4443' }, 1000);
  store.recordWsLatency(28.5, 1000);
  store.recordWsLatency(31.5, 2000);

  assert.equal(useConnectionTelemetryStore.getState().wsLastLatencyMs, 31.5);
  assert.equal(useConnectionTelemetryStore.getState().wsAverageLatencyMs, 30);

  // Going offline immediately clears frozen RTT values and switches to offline.
  useConnectionTelemetryStore.getState().setOnline(false);
  assert.equal(useConnectionTelemetryStore.getState().connectionState, 'offline');
  assert.equal(useConnectionTelemetryStore.getState().tcpStatus, null);
  assert.equal(useConnectionTelemetryStore.getState().wsLastLatencyMs, 0);

  // Coming back online and recording fresh telemetry on broker-a, then switching to broker-b.
  useConnectionTelemetryStore.getState().setOnline(true);
  useConnectionTelemetryStore.getState().setTcpStatus({ connected: true, rtt_ms: 0.15, avg_rtt_ms: 0.15 }, 3000);
  useConnectionTelemetryStore.getState().recordWsLatency(22, 3000);
  assert.equal(useConnectionTelemetryStore.getState().tcpStatus?.rtt_ms, 0.15);

  activateBroker('broker-b', '20002');
  assert.equal(useConnectionTelemetryStore.getState().tcpStatus, null);
  assert.equal(useConnectionTelemetryStore.getState().wsLastLatencyMs, 0);

  clearActiveBrokerSession();
  assert.equal(useConnectionTelemetryStore.getState().tcpStatus, null);
});

test('RTT : <time> beside 3-bar icon is rendered ONLY on Chart, Quotes keeps subheader Ping only, and no other screen shows RTT', () => {
  const quotesSource = readFileSync(resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'), 'utf8');
  const chartSource = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  const appHeaderSource = readFileSync(resolve(process.cwd(), 'src/ui/components/AppHeader.tsx'), 'utf8');
  const badgeSource = readFileSync(resolve(process.cwd(), 'src/ui/components/HeaderGatewayPingBadge.tsx'), 'utf8');

  // Header badge displays `Ping : <time>` beside 3-bar icon on Chart only.
  assert.match(badgeSource, /t\('Ping'\)\} : /);
  assert.match(chartSource, /<HeaderGatewayPingBadge\b/);
  assert.doesNotMatch(chartSource, /<ChartConnectionBadge\b/);

  // Quotes keeps its subheader Ping control, NOT the 3-bar icon badge or Connected strip.
  assert.match(quotesSource, /<QuotesPingControl\b/);
  assert.doesNotMatch(quotesSource, /HeaderGatewayPingBadge|ChartConnectionBadge|showGatewayPing/);

  // AppHeader does not render HeaderGatewayPingBadge on any tab header.
  assert.doesNotMatch(appHeaderSource, /HeaderGatewayPingBadge/);

  // Non-Quotes / Non-Chart screens must NOT render ChartConnectionBadge or HeaderGatewayPingBadge.
  const excludedScreens = [
    'src/features/trade/TradeScreen/TradeScreen.tsx',
    'src/features/history/HistoryScreen.tsx',
    'src/features/settings/SettingsScreen/SettingsScreen.tsx',
    'src/features/settings/JournalScreen/JournalScreen.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
    'src/features/settings/AboutScreen.tsx',
    'src/features/settings/HelpScreen.tsx',
    'src/features/settings/UserGuideScreen.tsx',
  ];

  for (const relativePath of excludedScreens) {
    const source = readFileSync(resolve(process.cwd(), relativePath), 'utf8');
    assert.doesNotMatch(
      source,
      /ChartConnectionBadge|HeaderGatewayPingBadge|showGatewayPing/,
      `${relativePath} must NOT display connection/RTT badges`,
    );
  }
});
