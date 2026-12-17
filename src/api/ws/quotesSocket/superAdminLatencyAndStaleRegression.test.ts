// ============================================================================
// FILE: src/api/ws/quotesSocket/superAdminLatencyAndStaleRegression.test.ts
// ============================================================================
//
// Regression suite covering:
//   S1. Healthy duplicate ticks refresh per-symbol liveness (no false 15s STALE
//       on quiet live symbols), while genuine backend silence or explicit
//       `stale: true` / `tradable: false` still truthfully renders STALE.
//   S2. Single closed/stale symbol or cold subscribe-handshake `snapshot`
//       cannot poison session-wide `feedHealthState` while live symbols stream.
//   S3. Mixed ms/second timestamps in the same UTC second are accepted, and
//       multi-LP failover clock/sequence steps self-heal quickly in BOTH
//       Authenticated and Guest modes while single stray replays still drop.
//   L1. `waitForLoopbackBridgeReady` waits for `{ connected: true }` within its
//       bounded budget instead of dialing `/ws/feed` while the Go mux tunnel is
//       still redialing.
//   L2/L3/L4. Coalesced multi-symbol WS subscription diffs, zero-hop wake
//       reconnect, tighter ActionSheet feed pauses, and cold-start `/ws/feed`
//       pre-subscription before first visual frame.
//   L6. Guest catalog succeeds when `/instruments` succeeds even if `/quotes`
//       transiently fails.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';

import {
  getOrrnnDemoPublicMarketCatalog,
  getOrrnnDemoPublicQuotePayloads,
  resetOrrnnDemoPublicMarketCatalogCache,
} from '../../orrnnDemoPublicMarket';
import { normalizeQuoteTickPayload } from '../quoteTickNormalizer';
import { PublicMarketSocketService } from '../publicMarketSocketCore';
import { evaluateQuoteStreamTick } from '../../../market/quoteStreamIntegrity';
import {
  notifyHealthyDuplicateQuoteLiveness,
  subscribeHealthyDuplicateQuoteLiveness,
  type HealthyDuplicateQuoteLivenessEvent,
} from '../../../market/quoteLivenessRuntime';
import { resolveQuoteRowFreshness } from '../../../features/quotes/quoteRowFreshness';
import { resolveQuoteActionAvailability } from '../../../market/quoteIntegrity';
import { isQuoteStatusExecutable, MARKET_QUOTE_STALE_AFTER_MS } from '../../../market/quotePolicy';
import { setPublicBrokerContext } from '../../../state/publicBrokerContext';
import { useTradingState } from '../../../state/tradingState';
import { publicBrokerFixture } from '../../../testFixtures/publicBroker';
import { waitForLoopbackBridgeReady } from '../../../utils/loopbackBridgeReady';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

class FakeSocket {
  readyState = 0;
  sent: any[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(readonly url: string) {}
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  message(payload: unknown) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}

const waitForSocket = async (sockets: FakeSocket[], count = 1) => {
  for (let i = 0; i < 40 && sockets.length < count; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const createGuestHarness = (t: TestContext, catalogQuotes: unknown[] = []) => {
  const originalFetch = globalThis.fetch;
  const sockets: FakeSocket[] = [];
  useTradingState.getState().resetSessionMarketData();
  setPublicBrokerContext(publicBrokerFixture('Nexa'));

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/instruments')) {
      return new Response(
        JSON.stringify([{ symbol: 'EURUSD.pro', digits: 5, tick_size: 0.00001 }]),
        { status: 200 },
      );
    }
    if (url.endsWith('/quotes')) {
      return new Response(JSON.stringify(catalogQuotes), { status: 200 });
    }
    return new Response(JSON.stringify({ candles: [] }), { status: 200 });
  }) as typeof fetch;

  const service = new PublicMarketSocketService({
    initialActive: true,
    isGuest: () => true,
    subscribeVisibility: () => () => {},
    subscribeGuest: () => () => {},
    openSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });

  t.after(() => {
    service.dispose();
    globalThis.fetch = originalFetch;
    setPublicBrokerContext(null);
    useTradingState.getState().resetSessionMarketData();
    resetOrrnnDemoPublicMarketCatalogCache();
  });

  return { sockets, service };
};

test('S1: healthy duplicate liveness runtime emits events and preserves truthful STALE on silence or backend flags', () => {
  const received: HealthyDuplicateQuoteLivenessEvent[] = [];
  const unsubscribe = subscribeHealthyDuplicateQuoteLiveness((event) => {
    received.push(event);
  });

  try {
    notifyHealthyDuplicateQuoteLiveness({
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD.pro',
      bid: 1.1,
      ask: 1.1002,
      receivedAt: 1_800_000_010_000,
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].symbol, 'EURUSD');
    assert.equal(received[0].rawSymbol, 'EURUSD.pro');
  } finally {
    unsubscribe();
  }

  // After unsubscribing, no more notifications fire.
  notifyHealthyDuplicateQuoteLiveness({
    symbol: 'EURUSD',
    bid: 1.1,
    ask: 1.1002,
    receivedAt: 1_800_000_020_000,
  });
  assert.equal(received.length, 1);

  const NOW = 1_800_000_030_000;
  // Quiet live symbol whose `lastReceivedAt` was refreshed by a healthy duplicate stays live.
  assert.deepEqual(
    resolveQuoteRowFreshness(
      {
        bid: 1.1,
        ask: 1.1002,
        transport: 'websocket',
        tradable: true,
        stale: false,
        degraded: false,
        lastReceivedAt: NOW - 1_500,
        feedTickAt: NOW - 25_000,
      },
      { actionsAllowed: true },
      NOW,
    ),
    { status: 'live', label: null, executable: true },
  );

  // Truthfulness: if backend genuinely stops sending >15s ago -> MUST stay STALE.
  assert.deepEqual(
    resolveQuoteRowFreshness(
      {
        bid: 1.1,
        ask: 1.1002,
        transport: 'websocket',
        tradable: true,
        stale: false,
        degraded: false,
        lastReceivedAt: NOW - MARKET_QUOTE_STALE_AFTER_MS - 1_000,
      },
      { actionsAllowed: true },
      NOW,
    ),
    { status: 'stale', label: 'STALE', executable: false },
  );

  // Truthfulness: explicit backend `stale: true` or `tradable: false` MUST stay STALE/blocked.
  assert.deepEqual(
    resolveQuoteRowFreshness(
      {
        bid: 1.1,
        ask: 1.1002,
        transport: 'websocket',
        tradable: true,
        stale: true,
        lastReceivedAt: NOW - 200,
      },
      { actionsAllowed: true },
      NOW,
    ),
    { status: 'stale', label: 'STALE', executable: false },
  );

  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const liveQuotes = readSource('src/features/quotes/useLiveQuotes.ts');
  assert.match(
    quotesWs,
    /if \(result\.reason === 'duplicate'\) \{[\s\S]*if \(isQuoteStatusExecutable\(update\) && previousCursor\?\.executable !== false\) \{\s*notifyHealthyDuplicateQuoteLiveness\(/,
  );
  assert.match(
    liveQuotes,
    /const DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS = QUOTE_REST_SNAPSHOT_STALE_MS;/,
  );
  assert.match(
    liveQuotes,
    /export const refreshLiveQuoteSnapshotLiveness =[\s\S]*existing\.transport !== 'websocket' \|\|\s*existing\.stale === true \|\|\s*existing\.degraded === true \|\|\s*existing\.sourceMismatch === true \|\|\s*!isQuoteStatusExecutable\(existing\)/,
  );
});

test('S2: cold handshake snapshot non-executable rows do not poison session-wide feed health and suppression window scales with feed policy', () => {
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // Verify the cold subscribe-handshake non-executable snapshot branch does not call reportFeedLocalTick.
  const snapStart = quotesWs.indexOf('if (fromFeedSnapshot && isNonExecutableUpdate) {');
  const snapEnd = quotesWs.indexOf('// Check the tick: does it name our session', snapStart);
  assert.ok(snapStart > 0 && snapEnd > snapStart);
  const snapBody = quotesWs.slice(snapStart, snapEnd);
  assert.doesNotMatch(snapBody, /reportFeedLocalTick\(/);
  assert.match(snapBody, /return true;/);

  // Verify live stale-tick suppression matches the 8s/16s feed health policy.
  assert.match(quotesWs, /const QUOTE_WS_STALE_TICK_HEALTH_SUPPRESS_MS = FEED_LOCAL_TICK_STALE_AFTER_MS;/);
  assert.match(
    quotesWs,
    /const getStaleTickHealthSuppressMs = \(\): number =>\s*isLowBandwidthNetwork\(\)\s*\?\s*FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS\s*:\s*QUOTE_WS_STALE_TICK_HEALTH_SUPPRESS_MS;/,
  );
});

test('S3 (Authenticated): mixed ms/second same-second timestamps are accepted while earlier seconds stay backward_time', () => {
  const identity = { brokerId: 'Orrnn', accountLogin: '10001', sessionEpoch: 1 };

  // Snapshot arrives with millisecond precision `1790241466611`.
  const snapshotResult = evaluateQuoteStreamTick(
    {},
    {
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.13736,
      ask: 1.13751,
      timestamp: 1_790_241_466_611,
      timestampSource: 'feed',
      rawKeys: [],
      sequence: 100,
      tradable: true,
    },
    identity,
  );
  assert.equal(snapshotResult.accepted, true);
  if (!snapshotResult.accepted) return;

  // Next incremental tick arrives in the EXACT same UTC second with Unix-second timestamp `1790241466`
  // and updated price -> must be accepted, NOT falsely dropped as `backward_time`.
  const sameSecondTick = evaluateQuoteStreamTick(
    {},
    {
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.13740,
      ask: 1.13755,
      timestamp: 1_790_241_466,
      timestampSource: 'feed',
      rawKeys: [],
      sequence: 101,
      tradable: true,
    },
    identity,
    snapshotResult.cursor,
  );
  assert.equal(sameSecondTick.accepted, true);

  // An actually earlier second (`1790241465`) MUST still be rejected as `backward_time`.
  const earlierSecondTick = evaluateQuoteStreamTick(
    {},
    {
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.13730,
      ask: 1.13745,
      timestamp: 1_790_241_465,
      timestampSource: 'feed',
      rawKeys: [],
      sequence: 102,
      tradable: true,
    },
    identity,
    snapshotResult.cursor,
  );
  assert.deepEqual(earlierSecondTick, { accepted: false, reason: 'backward_time' });
});

test('S3 (Guest Mode): same-second truncation, advancing LP failover self-heal, and case-insensitive broker/symbol matching', async (t) => {
  const { sockets, service } = createGuestHarness(t);
  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', (tick) => ticks.push(tick));
  await waitForSocket(sockets);
  sockets[0].open();

  // 1. Millisecond-precision snapshot lands first.
  sockets[0].message({
    type: 'snapshot',
    broker_id: 'nexa', // lowercase broker_id vs 'Nexa'
    symbols: [
      {
        symbol: 'eurusd.pro', // lowercase symbol vs 'EURUSD.pro'
        bid: 1.13736,
        ask: 1.13751,
        quote_time_ms: 1_790_241_466_611,
        stale: false,
        tradable: true,
      },
    ],
  });
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].bid, 1.13736);

  // 2. Same-second Unix-second tick (`1790241466`) is accepted rather than dropped.
  sockets[0].message({
    broker_id: 'NEXA',
    symbol: 'EURUSD.pro',
    bid: 1.13742,
    ask: 1.13757,
    time: 1_790_241_466,
    stale: false,
    tradable: true,
  });
  assert.equal(ticks.length, 2);
  assert.equal(ticks[1].bid, 1.13742);

  // 3. LP failover steps clock back by 5 seconds:
  //    - 1st backward tick is still dropped (protects against single stray replay).
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13750,
    ask: 1.13765,
    time_ms: 1_790_241_461_000,
    stale: false,
    tradable: true,
  });
  assert.equal(ticks.length, 2, 'single stray backward tick must still be dropped');

  //    - 2nd consecutive strictly advancing healthy executable tick heals the cursor immediately.
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13755,
    ask: 1.13770,
    time_ms: 1_790_241_462_000,
    stale: false,
    tradable: true,
  });
  assert.equal(ticks.length, 3, '2nd advancing healthy tick after LP clock step must self-heal');
  assert.equal(ticks[2].bid, 1.13755);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.bid, 1.13755);
});

test('L1: waitForLoopbackBridgeReady polls past connected:false until tunnel is ready and fails open on timeout', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  // Case 1: Remote URL returns immediately without probing.
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(JSON.stringify({ connected: true }), { status: 200 });
  }) as typeof fetch;
  await waitForLoopbackBridgeReady('wss://service.orrnn.com/ws/feed');
  assert.equal(calls, 0);

  // Case 2: Loopback listener responds with connected:false twice, then connected:true on 3rd probe.
  let probeCount = 0;
  globalThis.fetch = (async () => {
    probeCount += 1;
    return new Response(
      JSON.stringify({ connected: probeCount >= 3 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  await waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed', {
    maxWaitMs: 300,
    pollIntervalMs: 5,
    probeTimeoutMs: 50,
  });
  assert.equal(probeCount, 3, 'must wait until bridge reports connected: true');

  // Case 3: Always connected:false -> fails open cleanly once maxWaitMs expires.
  let timeoutProbes = 0;
  globalThis.fetch = (async () => {
    timeoutProbes += 1;
    return new Response(JSON.stringify({ connected: false }), { status: 200 });
  }) as typeof fetch;
  const startedAt = Date.now();
  await waitForLoopbackBridgeReady('http://127.0.0.1:18404/api/v2', {
    maxWaitMs: 40,
    pollIntervalMs: 5,
    probeTimeoutMs: 25,
  });
  assert.ok(timeoutProbes >= 1);
  assert.ok(Date.now() - startedAt < 250, 'must fail open promptly after budget expires');

  // Case 4: Non-JSON 200 response returns on first probe.
  let plainProbes = 0;
  globalThis.fetch = (async () => {
    plainProbes += 1;
    return new Response('OK', { status: 200 });
  }) as typeof fetch;
  await waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed', {
    maxWaitMs: 100,
    pollIntervalMs: 5,
  });
  assert.equal(plainProbes, 1);
});

test('L2/L3/L4: coalesced subscriptions, zero-hop wake reconnect, tighter ActionSheet pauses, and cold-start feed warm', () => {
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  const rootLayout = readSource('app/_layout.tsx');

  // L2: Synchronous multi-symbol subscribe/unsubscribe loops coalesce via microtask while onopen stays immediate.
  assert.match(quotesWs, /private scheduleCoalescedSubscriptionSync\(\): void/);
  assert.match(quotesWs, /queueMicrotask\(flush\)/);
  assert.match(quotesWs, /if \(this\.isConnected\) \{\s*this\.scheduleCoalescedSubscriptionSync\(\);\s*return;\s*\}/);

  // L3: triggerInvisibleReconnect calls this.connect() directly without an extra setTimeout(0) hop.
  const triggerStart = quotesWs.indexOf('private triggerInvisibleReconnect()');
  const triggerEnd = quotesWs.indexOf('public static getInstance()', triggerStart);
  assert.ok(triggerStart > 0 && triggerEnd > triggerStart);
  const triggerBody = quotesWs.slice(triggerStart, triggerEnd);
  assert.match(triggerBody, /this\.teardownSocket\(\);\s*\/\/[^\n]*\n\s*this\.connect\(\);/);

  // L3: Quotes ActionSheet pauses tightened to avoid 2.5s frozen quotes on destination screens.
  assert.match(quotesScreen, /const QUOTE_SHEET_OPEN_FEED_PAUSE_MS = 15_000;/);
  assert.match(quotesScreen, /const QUOTE_SHEET_OPTION_FEED_PAUSE_MS = 250;/);
  assert.match(quotesScreen, /const QUOTE_SHEET_ROUTE_FEED_PAUSE_MS = 450;/);

  // L4: Cold-start authenticated restore warms `/ws/feed` subscriptions before scheduleAfterVisualFrame.
  const effectStart = rootLayout.indexOf('if (isLoggedIn) {');
  const bootScheduleIdx = rootLayout.indexOf('const cancelBootstrap = scheduleAfterVisualFrame', effectStart);
  const preWarmIdx = rootLayout.indexOf('quotesWsService.setSubscriptions(warmSymbols);', effectStart);
  assert.ok(effectStart > 0 && bootScheduleIdx > effectStart);
  assert.ok(
    preWarmIdx > effectStart && preWarmIdx < bootScheduleIdx,
    'quotesWsService.setSubscriptions(warmSymbols) must fire before scheduleAfterVisualFrame',
  );
});

test('L6: guest catalog succeeds when /instruments responds even if /quotes transiently fails', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    setPublicBrokerContext(null);
    resetOrrnnDemoPublicMarketCatalogCache();
  });

  setPublicBrokerContext(publicBrokerFixture('Nexa'));
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/instruments')) {
      return new Response(JSON.stringify([{ symbol: 'XAUUSD', digits: 2 }]), { status: 200 });
    }
    if (url.endsWith('/quotes')) {
      return new Response('Service Unavailable', { status: 503 });
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  const catalog = await getOrrnnDemoPublicMarketCatalog();
  assert.deepEqual(catalog.symbols, ['XAUUSD']);
  assert.deepEqual(catalog.quotes, []);
});

test('B1: provider_timestamp wins over hub_publish_timestamp on backend BroadcastCachedTick replays', () => {
  // Real QuoteTick shape emitted by `feed_hub.go` (`BroadcastCachedTick` + `refreshQuoteContract`):
  // `provider_timestamp` stays at the original LP event time while `hub_publish_timestamp` is
  // refreshed to current wall-clock on replay.
  const replayed = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    broker_id: 'Orrnn',
    bid: 3706.36,
    ask: 3706.49,
    time: 1_790_241_460,
    time_ms: 1_790_241_460_250,
    timestamp_ms: 1_790_241_460_250,
    provider_timestamp: 1_790_241_460_250,
    hub_ingest_timestamp: 1_790_241_460_260,
    hub_publish_timestamp: 1_790_241_468_900,
    source_revision: 7,
    source_mismatch: false,
    stale: false,
    tradable: true,
    age_ms: 8_650,
    age_sec: 8,
    source: 'cserver',
    authority: 'rtx5_hub',
  });

  assert.equal(replayed.ok, true);
  if (!replayed.ok) return;
  assert.equal(
    replayed.update.timestamp,
    1_790_241_460_250,
    'provider_timestamp must win over wall-clock hub_publish_timestamp',
  );
  assert.equal(replayed.update.sourceRevision, 7);
  assert.equal(replayed.update.sourceMismatch, false);
});

test('B2: backend source_revision supersedes immediately on failover and strictly fences older revisions', async (t) => {
  const identity = { brokerId: 'Orrnn', accountLogin: '10001', sessionEpoch: 1 };

  // 1. Authenticated stream integrity (`evaluateQuoteStreamTick`) matches `tick_bridge.go`:
  const rev10 = evaluateQuoteStreamTick(
    {},
    {
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.13736,
      ask: 1.13751,
      timestamp: 1_790_241_500_000,
      timestampSource: 'feed',
      rawKeys: [],
      sequence: 500,
      sourceRevision: 10,
      tradable: true,
    },
    identity,
  );
  assert.equal(rev10.accepted, true);
  if (!rev10.accepted) return;
  assert.equal(rev10.cursor.sourceRevision, 10);

  // Older revision (9 < 10) MUST be strictly fenced even if its timestamp & sequence are higher.
  assert.deepEqual(
    evaluateQuoteStreamTick(
      {},
      {
        symbol: 'EURUSD',
        rawSymbol: 'EURUSD',
        bid: 1.13799,
        ask: 1.13814,
        timestamp: 1_790_241_599_000,
        timestampSource: 'feed',
        rawKeys: [],
        sequence: 999,
        sourceRevision: 9,
        tradable: true,
      },
      identity,
      rev10.cursor,
    ),
    { accepted: false, reason: 'stale_source_revision' },
  );

  // Newer revision (11 > 10) MUST supersede immediately on tick #1 even with a lower clock & sequence.
  const rev11 = evaluateQuoteStreamTick(
    {},
    {
      symbol: 'EURUSD',
      rawSymbol: 'EURUSD',
      bid: 1.13742,
      ask: 1.13757,
      timestamp: 1_790_241_490_000,
      timestampSource: 'feed',
      rawKeys: [],
      sequence: 1,
      sourceRevision: 11,
      tradable: true,
    },
    identity,
    rev10.cursor,
  );
  assert.equal(rev11.accepted, true);
  if (!rev11.accepted) return;
  assert.equal(rev11.cursor.sourceRevision, 11);
  assert.equal(rev11.cursor.timestampMs, 1_790_241_490_000);

  // 2. Guest Mode (`PublicMarketSocketService` + `getOrrnnDemoPublicQuotePayloads`):
  const unwrapped = getOrrnnDemoPublicQuotePayloads({
    type: 'snapshot',
    source_revision: 10,
    broker_id: 'Nexa',
    authority: 'rtx5_hub',
    symbols: [{ symbol: 'EURUSD.pro', bid: 1.13736, ask: 1.13751 }],
  }) as Record<string, unknown>[];
  assert.equal(unwrapped.length, 1);
  assert.equal(unwrapped[0].source_revision, 10);
  assert.equal(unwrapped[0].authority, 'rtx5_hub');

  const { sockets, service } = createGuestHarness(t);
  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', (tick) => ticks.push(tick));
  await waitForSocket(sockets);
  sockets[0].open();

  // Snapshot establishes source_revision 10 at timestamp 1790241500000.
  sockets[0].message({
    type: 'snapshot',
    source_revision: 10,
    broker_id: 'Nexa',
    symbols: [
      {
        symbol: 'EURUSD.pro',
        bid: 1.13736,
        ask: 1.13751,
        quote_time_ms: 1_790_241_500_000,
        stale: false,
        tradable: true,
      },
    ],
  });
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].sourceRevision, 10);

  // Stale old source_revision 9 is strictly dropped even with a higher timestamp.
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13888,
    ask: 1.13899,
    provider_timestamp: 1_790_241_550_000,
    source_revision: 9,
    stale: false,
    tradable: true,
  });
  assert.equal(ticks.length, 1, 'lower source_revision frame must be fenced in Guest Mode');

  // Higher source_revision 11 supersedes immediately on tick #1 even with a lower clock.
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13745,
    ask: 1.13760,
    provider_timestamp: 1_790_241_490_000,
    source_revision: 11,
    stale: false,
    tradable: true,
  });
  assert.equal(ticks.length, 2, 'higher source_revision must supersede immediately on tick #1');
  assert.equal(ticks[1].bid, 1.13745);
  assert.equal(ticks[1].sourceRevision, 11);
});

test('B3: source_mismatch, fresh:false, stale_reason, REST snapshot preservation, and zero ad-hoc hardcodes', () => {
  // 1. `source_mismatch: true` forces `tradable: false` and fails execution/liveness checks.
  const mismatched = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.13736,
    ask: 1.13751,
    quote_time_ms: 1_790_241_500_000,
    source_mismatch: true,
    state_reason: 'last quote came from a feed that is not the selected authority; not tradable',
  });
  assert.equal(mismatched.ok, true);
  if (!mismatched.ok) return;
  assert.equal(mismatched.update.sourceMismatch, true);
  assert.equal(mismatched.update.tradable, false);
  assert.equal(
    mismatched.update.staleReason,
    'last quote came from a feed that is not the selected authority; not tradable',
  );
  assert.equal(isQuoteStatusExecutable(mismatched.update), false);
  assert.deepEqual(
    resolveQuoteActionAvailability(
      {
        bid: 1.13736,
        ask: 1.13751,
        transport: 'websocket',
        sourceMismatch: true,
        lastReceivedAt: 1_790_241_500_100,
      },
      1_790_241_500_200,
    ),
    { allowed: false, reason: 'not_tradable' },
  );

  // 2. Backend `fresh: false` without explicit `stale` sets `stale: true`.
  const notFresh = normalizeQuoteTickPayload({
    symbol: 'BTCUSD',
    bid: 83380.1,
    ask: 83440.1,
    quote_time_ms: 1_790_241_500_000,
    fresh: false,
    stale_reason: 'upstream_disconnected',
  });
  assert.equal(notFresh.ok, true);
  if (!notFresh.ok) return;
  assert.equal(notFresh.update.stale, true);
  assert.equal(notFresh.update.staleReason, 'upstream_disconnected');

  // 3. No ad-hoc magic literals introduced in `useLiveQuotes.ts` or `publicMarketSocketCore.ts`,
  //    and `ingestRestQuoteSnapshot` preserves real backend fields.
  const liveQuotes = readSource('src/features/quotes/useLiveQuotes.ts');
  const publicCore = readSource('src/api/ws/publicMarketSocketCore.ts');
  assert.doesNotMatch(liveQuotes, /const DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS\s*=\s*2_000/);
  assert.doesNotMatch(publicCore, /now - firstRejectedAt >= 1_500/);
  assert.match(publicCore, /const PUBLIC_ORDER_HEAL_MIN_REJECTS = readPositiveEnvInt\(/);
  assert.match(publicCore, /const PUBLIC_ORDER_HEAL_WINDOW_MS = readPositiveEnvInt\(/);

  const restStart = liveQuotes.indexOf('const ingestRestQuoteSnapshot =');
  const restEnd = liveQuotes.indexOf('const toPositiveOptionalRestNumber =', restStart);
  assert.ok(restStart > 0 && restEnd > restStart);
  const restBody = liveQuotes.slice(restStart, restEnd);
  assert.match(restBody, /update\.sourceRevision !== undefined/);
  assert.match(restBody, /update\.sourceMismatch !== undefined/);
  assert.match(restBody, /update\.stale !== undefined/);
  assert.match(restBody, /update\.staleReason !== undefined/);
  assert.match(restBody, /update\.marketState !== undefined/);
});

test('SA1: verbatim SuperAdmin bridge Quote payloads skip zeroed lp_timestamp/provider_timestamp and preserve sequence_id/source_sequence', async (t) => {
  // 1. Verbatim `central-market-data-bridge/bridge/feed.go` Quote with LP clock present.
  const withLpClock = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    bid: 3706.36,
    ask: 3706.49,
    bid_size: 100,
    ask_size: 150,
    lp_timestamp: 1_790_241_500_110,
    provider_timestamp: 1_790_241_500_110,
    receive_timestamp: 1_790_241_500_123,
    source_timestamp: 1_790_241_500,
    publish_timestamp: 1_790_241_500_125,
    bridge_publish_timestamp: 1_790_241_500_126,
    lp_lag_ms: 13,
    sequence: 42,
    sequence_id: 'lp-42',
    source_sequence: 'fix-42',
    provider: 'onezero',
    source: 'fix-onezero',
    authority: 'rtx5_hub',
  });
  assert.equal(withLpClock.ok, true);
  if (!withLpClock.ok) return;
  assert.equal(withLpClock.update.timestamp, 1_790_241_500_110);
  assert.equal(withLpClock.update.timestampSource, 'feed');
  assert.equal(withLpClock.update.sequence, 42);
  assert.equal(withLpClock.update.authority, 'rtx5_hub');

  // 2. Verbatim SuperAdmin Quote when LP omits FIX tags 272/273:
  //    `lp_timestamp: 0` and `provider_timestamp: 0` are serialized without `omitempty`
  //    and MUST NOT short-circuit `receive_timestamp`.
  const withoutLpClock = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    bid: 3706.36,
    ask: 3706.49,
    lp_timestamp: 0,
    provider_timestamp: 0,
    receive_timestamp: 1_790_241_500_123,
    source_timestamp: 1_790_241_500,
    publish_timestamp: 1_790_241_500_900,
    bridge_publish_timestamp: 1_790_241_500_950,
    sequence_id: '00090071992547409930042',
    source_sequence: 'fix-42',
    provider: 'onezero',
    source: 'fix-onezero',
    authority: 'rtx5_hub',
  });
  assert.equal(withoutLpClock.ok, true);
  if (!withoutLpClock.ok) return;
  assert.equal(
    withoutLpClock.update.timestamp,
    1_790_241_500_123,
    'zeroed lp_timestamp/provider_timestamp must fall through to immutable receive_timestamp, not publish_timestamp',
  );
  assert.equal(withoutLpClock.update.sequence, '00090071992547409930042');

  // 3. Guest Mode preserves opaque SuperAdmin `sequence_id` string verbatim.
  const { sockets, service } = createGuestHarness(t);
  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', (tick) => ticks.push(tick));
  await waitForSocket(sockets);
  sockets[0].open();
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13736,
    ask: 1.13751,
    lp_timestamp: 0,
    provider_timestamp: 0,
    receive_timestamp: 1_790_241_500_123,
    sequence_id: '00090071992547409930099',
  });
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].sequence, '00090071992547409930099');
  assert.equal(ticks[0].timestamp, 1_790_241_500_123);
});

test('SA2: SuperAdmin PublicFeedHub payloads, Broker SymbolSnapshotFrame server_time_ms, and Broker time_ms vs hub_publish_timestamp', () => {
  // 1. Verbatim SuperAdmin `PublicFeedHub` payload (`handlers/public_feed_hub.go:56-63`):
  //    minimal `{ symbol, bid, ask, time (ms) }` with no `stale`/`tradable`/`broker_id`.
  const publicFeedTick = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    bid: 3706.36,
    ask: 3706.49,
    time: 1_790_241_500_123,
  });
  assert.equal(publicFeedTick.ok, true);
  if (!publicFeedTick.ok) return;
  assert.equal(publicFeedTick.update.timestamp, 1_790_241_500_123);
  assert.equal(publicFeedTick.update.timestampSource, 'feed');
  assert.equal(isQuoteStatusExecutable(publicFeedTick.update), true);

  // 2. Broker `SymbolSnapshotFrame` envelope copies `server_time_ms` (NOW) onto entries
  //    that carry `time` (Unix seconds). `time` MUST win so snapshot entries never get
  //    stamped with NOW and block subsequent live ticks as `backward_time`.
  const snapshotEntry = normalizeQuoteTickPayload({
    type: 'snapshot',
    server_time_ms: 1_790_241_599_999,
    symbol: 'EURUSD',
    bid: 1.13736,
    ask: 1.13751,
    time: 1_790_241_460,
    stale: true,
    tradable: false,
  });
  assert.equal(snapshotEntry.ok, true);
  if (!snapshotEntry.ok) return;
  assert.equal(
    snapshotEntry.update.timestamp,
    1_790_241_460,
    'entry quote time must beat outer snapshot server_time_ms',
  );

  // 3. Broker `QuoteTick` replay (`feed_hub.go:BroadcastCachedTick`) with `provider_timestamp: 0`,
  //    original `time_ms`, and re-stamped `hub_publish_timestamp`: `time_ms` MUST win.
  const brokerReplay = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.13736,
    ask: 1.13751,
    provider_timestamp: 0,
    time: 1_790_241_460,
    time_ms: 1_790_241_460_250,
    hub_ingest_timestamp: 1_790_241_460_260,
    hub_publish_timestamp: 1_790_241_468_900,
    stale: false,
    tradable: true,
  });
  assert.equal(brokerReplay.ok, true);
  if (!brokerReplay.ok) return;
  assert.equal(
    brokerReplay.update.timestamp,
    1_790_241_460_250,
    'time_ms must win over zeroed provider_timestamp and mutable hub_publish_timestamp',
  );
});

test('SA3: error frames stop ping spam without masking silence watchdog, and live ticks clear stale/mismatch store flags', async (t) => {
  // 1. Guest Mode (`PublicMarketSocketService`): receiving `unsupported_request` for `ping`
  //    stops further ping frames AND does not advance `lastFeedMessage`, so 30s silence
  //    recovery triggers cleanly.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 } as any);
  t.after(() => {
    t.mock.timers.reset();
  });

  const settleImmediate = () => new Promise<void>((resolve) => setImmediate(resolve));

  const { sockets, service } = createGuestHarness(t);
  service.subscribeToSymbol('EURUSD.pro', () => {});
  for (let i = 0; i < 10 && sockets.length < 1; i += 1) {
    await settleImmediate();
  }
  assert.equal(sockets.length, 1);
  sockets[0].open();

  // Seed one healthy tick at t=0.
  sockets[0].message({
    broker_id: 'Nexa',
    symbol: 'EURUSD.pro',
    bid: 1.13736,
    ask: 1.13751,
    time_ms: 1_800_000_000_000,
    stale: false,
    tradable: true,
  });

  // At t=3s, first watch tick sends initial ping.
  t.mock.timers.tick(3_000);
  const pingsAt3s = sockets[0].sent.filter((m) => m.type === 'ping');
  assert.equal(pingsAt3s.length, 1);

  // Broker `/ws/feed` rejects JSON ping with `unsupported_request`.
  sockets[0].message({
    type: 'error',
    code: 'unsupported_request',
    request: 'ping',
  });

  // Symbol remains tradable (benign unsupported_request must not invalidate quotes).
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.tradable, true);

  // Advance to t=29s: no second ping is sent because `feedPingUnsupported` is true.
  t.mock.timers.tick(26_000);
  assert.equal(
    sockets[0].sent.filter((m) => m.type === 'ping').length,
    1,
    'must stop spamming JSON ping after unsupported_request',
  );
  assert.equal(sockets.length, 1, 'socket stays open before 30s silence threshold');

  // Advance past 30s since the last real tick at t=0 (now t=33s):
  // the error frame at t=3s MUST NOT have reset `lastFeedMessage`, so silence recovery fires.
  t.mock.timers.tick(4_000);
  for (let i = 0; i < 10 && sockets.length < 2; i += 1) {
    await settleImmediate();
  }
  assert.equal(
    sockets.length,
    2,
    'error frame must not suppress 30s silence watchdog recovery',
  );

  // 2. Authenticated `QuotesWebSocketService` guards `lastMessageAt` against pure error frames.
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  assert.match(quotesWs, /const isPureErrorFrame =/);
  assert.match(quotesWs, /if \(!isPureErrorFrame\) \{[\s\S]*this\.lastMessageAt = now;/);

  // 3. `useTradingState.setQuote` clears `sourceMismatch` / `staleReason` / `marketState`
  //    when a live healthy tick arrives even with identical bid/ask.
  useTradingState.getState().resetSessionMarketData();
  useTradingState.getState().setQuote('XAUUSD', {
    bid: 3706.36,
    ask: 3706.49,
    transport: 'websocket',
    stale: true,
    tradable: false,
    sourceMismatch: true,
    staleReason: 'source_mismatch',
    marketState: 'delayed',
    ageMs: 9_000,
    ageSec: 9,
    lastReceivedAt: 1_800_000_000_000,
  });
  assert.equal(useTradingState.getState().quotes.XAUUSD?.sourceMismatch, true);
  assert.equal(useTradingState.getState().quotes.XAUUSD?.staleReason, 'source_mismatch');

  useTradingState.getState().setQuote('XAUUSD', {
    bid: 3706.36,
    ask: 3706.49,
    transport: 'websocket',
    stale: false,
    tradable: true,
    lastReceivedAt: 1_800_000_000_500,
  });
  const recovered = useTradingState.getState().quotes.XAUUSD;
  assert.equal(recovered?.stale, false);
  assert.equal(recovered?.tradable, true);
  assert.equal(recovered?.sourceMismatch, undefined);
  assert.equal(recovered?.staleReason, undefined);
  assert.equal(recovered?.marketState, undefined);
  assert.equal(recovered?.ageMs, undefined);
  assert.equal(recovered?.ageSec, undefined);
});
