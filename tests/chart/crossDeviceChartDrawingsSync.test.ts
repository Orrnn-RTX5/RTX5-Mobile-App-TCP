// =============================================================================
// TEST FILE: tests/chart/crossDeviceChartDrawingsSync.test.ts
//
// End-to-end verification of cross-device server-side chart drawings synced
// with `rtx5-gateway`:
//   1. Local cache scoped strictly by `(broker_id, account_login, UPPER(symbol))`
//      with zero cross-account / cross-broker / guest leakage.
//   2. Shared WebTerminal <-> Mobile drawing JSON normalization (kind aliases,
//      1-point hline/vline padding, ms->sec timestamps, style aliases, `meta`
//      round-trip preservation, and WebView plugin `meta` pass-through).
//   3. REST persistence (`GET`, `PUT`, `DELETE`) and `409 REVISION_CONFLICT`
//      reconciliation without echo loops.
//   4. `/ws/v2` `drawings.<account_login>` subscription, socket identity guard,
//      own `origin_client_id` suppression, live `drawing_updated` /
//      `drawings_cleared`, and `refetch_required: true` -> `GET`.
//   5. Account-switch / stale-session abort safety and source-level wiring.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildDeleteChartDrawingsEndpoint,
  buildGetChartDrawingsEndpoint,
  buildPutChartDrawingsBody,
  buildPutChartDrawingsEndpoint,
  createChartDrawingsApi,
  setChartDrawingsClientIdForTest,
} from '../../src/api/chartDrawings';
import { payloadMatchesSocketIdentity } from '../../src/api/ws/socketPayloadIdentity';
import {
  buildTradeSocketSubscriptionMessages,
  extractChartDrawingRealtimeEvent,
  parseTradeSocketFrame,
} from '../../src/api/ws/tradeSocketProtocol';
import {
  buildScopedChartDrawingStorageKey,
  readAllScopedChartDrawingsForAccount,
  readScopedSymbolDrawings,
  resolveChartDrawingCacheScope,
  writeScopedSymbolDrawings,
  type ChartDrawingsStorageAdapter,
} from '../../src/features/chart/chartDrawingsCache';
import {
  createChartDrawingsSyncController,
  type ChartDrawingsStoreBridge,
} from '../../src/features/chart/chartDrawingsSync';
import {
  isRevisionConflictPayload,
  normalizeChartDrawingKind,
  normalizeIncomingChartDrawing,
  normalizeIncomingChartDrawings,
  normalizeServerDrawingSymbol,
  parseServerChartDrawingsEnvelope,
  serializeChartDrawingForServer,
} from '../../src/features/chart/chartDrawingWireFormat';
import {
  getChartDrawingBucketKey,
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
} from '../../src/features/chart/drawingPersistence';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
} from '../../src/state/activeBrokerSession';

// -----------------------------------------------------------------------------
// Test Helpers
// -----------------------------------------------------------------------------

function createMemoryStorage(): ChartDrawingsStorageAdapter & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    async setItem(key: string, value: string) {
      data.set(key, value);
    },
    async removeItem(key: string) {
      data.delete(key);
    },
    async getAllKeys() {
      return [...data.keys()];
    },
    async multiGet(keys: readonly string[]) {
      return keys.map((key) => [key, data.has(key) ? data.get(key)! : null] as [string, string | null]);
    },
  };
}

function activateSession(brokerId: string, accountLogin: string) {
  return activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId,
      accountLogin,
      apiBase: `https://services.${brokerId}.com/api/v2`,
      feedWsBase: `wss://services.${brokerId}.com/ws/feed`,
      tradeWsBase: `wss://services.${brokerId}.com/ws/v2`,
      feedStatusUrl: `https://services.${brokerId}.com/ws/feed/status`,
      servicesDomain: `services.${brokerId}.com`,
      configVersion: 'cfg-1',
    },
    {
      accessToken: `tok-${brokerId}-${accountLogin}`,
      refreshToken: `ref-${brokerId}-${accountLogin}`,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  );
}

function jsonResponse(status: number, body?: unknown): Response {
  if (status === 204) {
    return new Response(null, { status: 204 });
  }
  return new Response(JSON.stringify(body ?? {}), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sampleTrendline(id: string, price1: number, price2: number, symbol = 'XAUUSD'): PersistedChartDrawing {
  return {
    id,
    kind: 'trendline',
    type: 'trendline',
    symbol,
    timeframe: 'H1',
    label: `Trend ${id}`,
    hidden: false,
    locked: false,
    points: [
      { time: 1710000000, price: price1 },
      { time: 1710003600, price: price2 },
    ],
    style: { color: '#2962FF', width: 2, lineStyle: 'solid' },
  };
}

function createFakeStoreBridge(initialSymbol = 'XAUUSD') {
  let chartSymbol = initialSymbol;
  let chartHideAll = false;
  const recordsBySymbol: Record<string, PersistedChartDrawing[]> = {};
  const remoteApplications: Array<{ symbol: string; count: number; drawingsHidden?: boolean }> = [];
  let sessionClearCount = 0;

  const bridge: ChartDrawingsStoreBridge = {
    getChartSymbol: () => chartSymbol,
    getChartHideAll: () => chartHideAll,
    getDrawingsForSymbol: (symbol) => recordsBySymbol[getChartDrawingBucketKey(symbol)] ?? [],
    applyRemoteDrawings: ({ symbol, drawings, drawingsHidden }) => {
      const bucket = getChartDrawingBucketKey(symbol);
      recordsBySymbol[bucket] = sanitizePersistedChartDrawings(drawings);
      if (getChartDrawingBucketKey(chartSymbol) === bucket && typeof drawingsHidden === 'boolean') {
        chartHideAll = drawingsHidden;
      }
      remoteApplications.push({ symbol, count: recordsBySymbol[bucket].length, drawingsHidden });
    },
    clearInMemoryDrawingsForSessionSwitch: () => {
      sessionClearCount += 1;
      for (const key of Object.keys(recordsBySymbol)) {
        delete recordsBySymbol[key];
      }
      chartHideAll = false;
    },
  };

  return {
    bridge,
    recordsBySymbol,
    remoteApplications,
    getSessionClearCount: () => sessionClearCount,
    getChartHideAll: () => chartHideAll,
    setChartSymbol: (next: string) => {
      chartSymbol = next;
    },
    setChartHideAll: (next: boolean) => {
      chartHideAll = next;
    },
  };
}

// -----------------------------------------------------------------------------
// 1. Account / Broker / Symbol Scoped Local Cache Isolation
// -----------------------------------------------------------------------------

test('local drawing cache is strictly scoped by (broker_id, account_login, UPPER(symbol)) with zero cross-account leakage', async () => {
  const storage = createMemoryStorage();

  // Seed legacy device-global key to prove scoped reader NEVER leaks it.
  await storage.setItem(
    'rtx5-chart-drawing-records-v1',
    JSON.stringify({ XAUUSD: [sampleTrendline('legacy_leak', 2000, 2050)] }),
  );

  const scopeA = resolveChartDrawingCacheScope({
    brokerId: 'Broker-Alpha',
    accountLogin: '100001',
    isLoggedIn: true,
  });
  const scopeB = resolveChartDrawingCacheScope({
    brokerId: 'broker-alpha',
    accountLogin: '100002',
    isLoggedIn: true,
  });
  const scopeOtherBroker = resolveChartDrawingCacheScope({
    brokerId: 'broker-beta',
    accountLogin: '100001',
    isLoggedIn: true,
  });
  const scopeGuest = resolveChartDrawingCacheScope({ isLoggedIn: false });

  // Case-insensitive broker_id and UPPER(symbol) normalize to identical scoped keys.
  assert.equal(
    buildScopedChartDrawingStorageKey(scopeA, 'xauusd'),
    buildScopedChartDrawingStorageKey(
      resolveChartDrawingCacheScope({ brokerId: 'broker-alpha', accountLogin: '100001', isLoggedIn: true }),
      'XAUUSD',
    ),
  );
  // Broker-suffixed symbols remain strictly distinct.
  assert.notEqual(
    buildScopedChartDrawingStorageKey(scopeA, 'EURUSD'),
    buildScopedChartDrawingStorageKey(scopeA, 'EURUSD.pro'),
  );

  await writeScopedSymbolDrawings(
    scopeA,
    {
      symbol: 'xauusd',
      revision: 4,
      drawings: [sampleTrendline('acct_a_line', 3100, 3150)],
      drawingsHidden: true,
    },
    storage,
  );
  await writeScopedSymbolDrawings(
    scopeB,
    {
      symbol: 'XAUUSD',
      revision: 9,
      drawings: [sampleTrendline('acct_b_line', 3200, 3250)],
      drawingsHidden: false,
    },
    storage,
  );
  await writeScopedSymbolDrawings(
    scopeOtherBroker,
    {
      symbol: 'XAUUSD',
      revision: 2,
      drawings: [sampleTrendline('broker_b_line', 3300, 3350)],
      drawingsHidden: false,
    },
    storage,
  );

  const hydratedA = await readAllScopedChartDrawingsForAccount(scopeA, storage);
  const hydratedB = await readAllScopedChartDrawingsForAccount(scopeB, storage);
  const hydratedOtherBroker = await readAllScopedChartDrawingsForAccount(scopeOtherBroker, storage);
  const hydratedGuest = await readAllScopedChartDrawingsForAccount(scopeGuest, storage);

  assert.deepEqual(hydratedA.recordsBySymbol.XAUUSD?.map((d) => d.id), ['acct_a_line']);
  assert.equal(hydratedA.entriesBySymbol.XAUUSD?.revision, 4);
  assert.equal(hydratedA.entriesBySymbol.XAUUSD?.drawingsHidden, true);

  assert.deepEqual(hydratedB.recordsBySymbol.XAUUSD?.map((d) => d.id), ['acct_b_line']);
  assert.equal(hydratedB.entriesBySymbol.XAUUSD?.revision, 9);
  assert.equal(hydratedB.entriesBySymbol.XAUUSD?.drawingsHidden, false);

  assert.deepEqual(hydratedOtherBroker.recordsBySymbol.XAUUSD?.map((d) => d.id), ['broker_b_line']);
  assert.deepEqual(hydratedGuest.recordsBySymbol, {});
});

// -----------------------------------------------------------------------------
// 2. Shared Cross-Device Drawing JSON Normalization (WebTerminal <-> Mobile)
// -----------------------------------------------------------------------------

test('shared drawing JSON normalizes WebTerminal payloads and preserves tool-specific fields in meta', () => {
  assert.equal(normalizeServerDrawingSymbol('  xauusd  '), 'XAUUSD');
  assert.equal(normalizeServerDrawingSymbol('eurusd.pro'), 'EURUSD.PRO');

  assert.equal(normalizeChartDrawingKind('trend_line'), 'trendline');
  assert.equal(normalizeChartDrawingKind('horizontal_line'), 'horizontalLine');
  assert.equal(normalizeChartDrawingKind('vertical_line'), 'verticalLine');
  assert.equal(normalizeChartDrawingKind('fib_retracement'), 'fib');
  assert.equal(normalizeChartDrawingKind('rect'), 'rectangle');
  assert.equal(normalizeChartDrawingKind('circle'), 'ellipse');
  assert.equal(normalizeChartDrawingKind('long_position'), 'prediction');
  assert.equal(normalizeChartDrawingKind('short_position'), 'shortPosition');
  assert.equal(normalizeChartDrawingKind('price_range'), 'measure');

  // WebTerminal 1-point horizontal_line with flat color/lineWidth + foreign metadata + ms timestamp.
  const webHLine = normalizeIncomingChartDrawing(
    {
      id: 'wt_hl_1',
      type: 'horizontal_line',
      price: 2945.25,
      time: 1710000000000, // ms -> sec
      color: '#FF9800',
      lineWidth: 2,
      lineStyle: 2, // dashed
      webTerminalGroup: 'key-levels',
      meta: { zOrder: 12, author: 'webterminal' },
    },
    0,
    'xauusd',
  );

  assert.ok(webHLine);
  assert.equal(webHLine.kind, 'horizontalLine');
  assert.equal(webHLine.symbol, 'XAUUSD');
  assert.equal(webHLine.points.length, 2);
  assert.equal(webHLine.points[0].price, 2945.25);
  assert.equal(webHLine.points[0].time, 1710000000);
  assert.equal(webHLine.style?.color, '#FF9800');
  assert.equal(webHLine.style?.lineColor, '#FF9800');
  assert.equal(webHLine.style?.width, 2);
  assert.equal(webHLine.style?.lineStyle, 'dashed');
  assert.deepEqual(webHLine.meta, {
    zOrder: 12,
    author: 'webterminal',
    webTerminalGroup: 'key-levels',
    sourceKind: 'horizontal_line',
  });

  // WebTerminal 1-point vertical_line without price.
  const webVLine = normalizeIncomingChartDrawing(
    {
      id: 'wt_vl_1',
      kind: 'vertical_line',
      points: [{ time: 1710007200 }],
      visible: false,
    },
    1,
    'XAUUSD',
  );
  assert.ok(webVLine);
  assert.equal(webVLine.kind, 'verticalLine');
  assert.equal(webVLine.hidden, true);
  assert.equal(webVLine.points.length, 2);
  assert.equal(webVLine.points[0].time, 1710007200);
  assert.equal(webVLine.points[0].price, 0);

  // WebTerminal Fib retracement without timeframe preserves cross-timeframe marker in memory
  // and strips internal `__*` markers when serialized back to the server.
  const webFib = normalizeIncomingChartDrawing(
    {
      id: 'wt_fib_1',
      kind: 'fib_retracement',
      points: [
        { time: 1710000000, price: 2900 },
        { time: 1710003600, price: 2960 },
      ],
      selected: true,
      meta: { preset: 'ict' },
    },
    2,
    'XAUUSD',
  );
  assert.ok(webFib);
  assert.equal(webFib.kind, 'fib');
  assert.equal(webFib.meta?.__serverAllTimeframes, true);
  assert.equal(webFib.meta?.preset, 'ict');

  const wireFib = serializeChartDrawingForServer(webFib, 'xauusd');
  assert.equal(wireFib.symbol, 'XAUUSD');
  assert.equal(wireFib.visible, true);
  assert.equal(wireFib.hidden, false);
  assert.equal('selected' in wireFib, false);
  assert.deepEqual(wireFib.meta, { preset: 'ict', sourceKind: 'fib_retracement' });

  // Sanitizer preserves `meta` intact during Mobile WebView round-trips.
  const roundTripped = sanitizePersistedChartDrawings([webHLine]);
  assert.equal(roundTripped.length, 1);
  assert.deepEqual(roundTripped[0].meta, webHLine.meta);

  // Envelope parser handles both flat and conflict shapes.
  const conflictEnvelope = parseServerChartDrawingsEnvelope(
    {
      error: 'REVISION_CONFLICT',
      latest: {
        symbol: 'xauusd',
        revision: 11,
        drawings_hidden: true,
        drawings: [{ id: 'srv_1', kind: 'horizontal_line', price: 3000 }],
      },
    },
    'XAUUSD',
  );
  assert.equal(isRevisionConflictPayload(409, { error: 'REVISION_CONFLICT' }), true);
  assert.equal(conflictEnvelope.symbol, 'XAUUSD');
  assert.equal(conflictEnvelope.revision, 11);
  assert.equal(conflictEnvelope.drawingsHidden, true);
  assert.equal(conflictEnvelope.drawings.length, 1);
  assert.equal(conflictEnvelope.drawings[0].id, 'srv_1');
});

// -----------------------------------------------------------------------------
// 3. REST Endpoints & Payloads (GET / PUT / DELETE / 409 REVISION_CONFLICT)
// -----------------------------------------------------------------------------

test('REST chart drawings client uses exact gateway endpoints, PUT body, DELETE params, and handles 204/404/409', async () => {
  __resetActiveBrokerSessionForTests();
  activateSession('broker-alpha', '200074');
  setChartDrawingsClientIdForTest('mobile-test-client-1');

  assert.equal(buildGetChartDrawingsEndpoint('xauusd'), '/chart-state/drawings?symbol=XAUUSD');
  assert.equal(buildPutChartDrawingsEndpoint('xauusd'), '/chart-state/drawings?symbol=XAUUSD');
  assert.equal(
    buildDeleteChartDrawingsEndpoint('xauusd', 7, 'mobile-test-client-1'),
    '/chart-state/drawings?symbol=XAUUSD&expected_revision=7&client_id=mobile-test-client-1',
  );

  const putBody = buildPutChartDrawingsBody({
    symbol: 'xauusd',
    drawings: [sampleTrendline('t1', 2900, 2950)],
    drawingsHidden: true,
    expectedRevision: 3,
    clientId: 'mobile-test-client-1',
  });
  assert.deepEqual(Object.keys(putBody).sort(), [
    'client_id',
    'drawings',
    'drawings_hidden',
    'expected_revision',
  ]);
  assert.equal(putBody.drawings_hidden, true);
  assert.equal(putBody.expected_revision, 3);
  assert.equal(putBody.client_id, 'mobile-test-client-1');

  const calls: Array<{ endpoint: string; method?: string; body?: string }> = [];
  const api = createChartDrawingsApi(async (endpoint, init) => {
    calls.push({ endpoint, method: init?.method, body: typeof init?.body === 'string' ? init.body : undefined });
    if (init?.method === 'GET') {
      return jsonResponse(404, { error: 'not_found' });
    }
    if (init?.method === 'PUT') {
      return jsonResponse(409, {
        error: 'REVISION_CONFLICT',
        revision: 5,
        drawings_hidden: true,
        drawings: [sampleTrendline('from_web', 3010, 3020)],
      });
    }
    return jsonResponse(204);
  });

  const fetched = await api.fetchDrawings('xauusd');
  assert.equal(fetched.status, 'ok');
  assert.equal(fetched.state.revision, 0);
  assert.deepEqual(fetched.state.drawings, []);

  const conflictSave = await api.saveDrawings({
    symbol: 'xauusd',
    drawings: [sampleTrendline('stale_mobile', 2900, 2910)],
    drawingsHidden: false,
    expectedRevision: 0,
  });
  assert.equal(conflictSave.status, 'conflict');
  assert.equal(conflictSave.state.revision, 5);
  assert.equal(conflictSave.state.drawingsHidden, true);
  assert.deepEqual(conflictSave.state.drawings.map((d) => d.id), ['from_web']);

  const cleared = await api.clearDrawings({ symbol: 'xauusd', expectedRevision: 5 });
  assert.equal(cleared.status, 'cleared');
  assert.equal(cleared.state.revision, 6);
  assert.deepEqual(cleared.state.drawings, []);

  assert.equal(calls[0].endpoint, '/chart-state/drawings?symbol=XAUUSD');
  assert.equal(calls[1].endpoint, '/chart-state/drawings?symbol=XAUUSD');
  assert.equal(
    calls[2].endpoint,
    '/chart-state/drawings?symbol=XAUUSD&expected_revision=5&client_id=mobile-test-client-1',
  );

  __resetActiveBrokerSessionForTests();
  setChartDrawingsClientIdForTest(null);
});

// -----------------------------------------------------------------------------
// 4. Sync Controller: Load, PUT, DELETE, 409 Reconciliation & WS Live Updates
// -----------------------------------------------------------------------------

test('sync controller loads via GET, reconciles 409 REVISION_CONFLICT without echo PUT, and handles WS events', async () => {
  __resetActiveBrokerSessionForTests();
  const capture = activateSession('broker-alpha', '200074');
  const identity = getActiveBrokerSessionIdentity(capture.session);
  const storage = createMemoryStorage();
  const fakeStore = createFakeStoreBridge('XAUUSD');

  let getCount = 0;
  let putCount = 0;
  let deleteCount = 0;
  let nextPutReturnsConflict = false;
  let serverState = {
    symbol: 'XAUUSD',
    revision: 2,
    drawings: [sampleTrendline('initial_srv', 3000, 3050)],
    drawingsHidden: false,
  };

  const controller = createChartDrawingsSyncController({
    storage,
    saveDebounceMs: 0,
    getClientId: () => 'mobile-client-xyz',
    getActiveSession: captureActiveBrokerSession,
    isSessionCurrent: isActiveBrokerSessionCurrent,
    api: {
      async fetchDrawings(symbol) {
        getCount += 1;
        return {
          status: 'ok',
          state: { ...serverState, symbol: normalizeServerDrawingSymbol(symbol) },
          identity,
          cacheNamespace: capture.session.cacheNamespace,
        };
      },
      async saveDrawings(input) {
        putCount += 1;
        if (nextPutReturnsConflict) {
          nextPutReturnsConflict = false;
          return {
            status: 'conflict',
            state: {
              symbol: 'XAUUSD',
              revision: 6,
              drawings: [sampleTrendline('server_winner', 3400, 3450)],
              drawingsHidden: true,
            },
            identity,
            cacheNamespace: capture.session.cacheNamespace,
          };
        }
        serverState = {
          symbol: 'XAUUSD',
          revision: input.expectedRevision + 1,
          drawings: normalizeIncomingChartDrawings(input.drawings, 'XAUUSD'),
          drawingsHidden: input.drawingsHidden,
        };
        return {
          status: 'saved',
          state: serverState,
          identity,
          cacheNamespace: capture.session.cacheNamespace,
        };
      },
      async clearDrawings(input) {
        deleteCount += 1;
        serverState = {
          symbol: 'XAUUSD',
          revision: input.expectedRevision + 1,
          drawings: [],
          drawingsHidden: false,
        };
        return {
          status: 'cleared',
          state: serverState,
          identity,
          cacheNamespace: capture.session.cacheNamespace,
        };
      },
    },
  });
  controller.registerStoreBridge(fakeStore.bridge);

  // 1. Initial GET populates store, revision, and scoped local cache.
  await controller.ensureSymbolDrawingsLoaded('XAUUSD');
  assert.equal(getCount, 1);
  assert.equal(putCount, 0);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 2);
  assert.deepEqual(fakeStore.recordsBySymbol.XAUUSD?.map((d) => d.id), ['initial_srv']);

  const cachedAfterGet = await readScopedSymbolDrawings(
    resolveChartDrawingCacheScope({ brokerId: 'broker-alpha', accountLogin: '200074', isLoggedIn: true }),
    'XAUUSD',
    storage,
  );
  assert.equal(cachedAfterGet?.revision, 2);
  assert.deepEqual(cachedAfterGet?.drawings.map((d) => d.id), ['initial_srv']);

  // 2. Local edit -> PUT increments revision 2 -> 3.
  controller.syncLocalDrawingsSave('XAUUSD', [
    sampleTrendline('initial_srv', 3000, 3050),
    sampleTrendline('mobile_added', 3060, 3090),
  ]);
  await controller.flushPendingMutations();
  assert.equal(putCount, 1);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 3);

  // 3. 409 REVISION_CONFLICT replaces local store + scoped cache with latest server state, zero echo PUT.
  nextPutReturnsConflict = true;
  controller.syncLocalDrawingsSave('XAUUSD', [sampleTrendline('stale_edit', 2800, 2810)]);
  await controller.flushPendingMutations();
  assert.equal(putCount, 2);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 6);
  assert.equal(fakeStore.getChartHideAll(), true);
  assert.deepEqual(fakeStore.recordsBySymbol.XAUUSD?.map((d) => d.id), ['server_winner']);

  // 4. Own WS echo (`origin_client_id === mobile-client-xyz`) is ignored.
  const ownEchoResult = await controller.handleRealtimeEvent(
    {
      kind: 'updated',
      symbol: 'XAUUSD',
      revision: 7,
      originClientId: 'mobile-client-xyz',
      refetchRequired: false,
      hasDrawings: true,
      drawings: [],
      hasDrawingsHidden: true,
      drawingsHidden: false,
    },
    identity,
  );
  assert.equal(ownEchoResult.applied, false);
  assert.equal(ownEchoResult.reason, 'own_client_id');
  assert.equal(controller.getSymbolRevision('XAUUSD'), 6);

  // 5. Foreign WS `drawing_updated` applies live without echoing a PUT.
  const remoteUpdateResult = await controller.handleRealtimeEvent(
    {
      kind: 'updated',
      symbol: 'XAUUSD',
      revision: 7,
      originClientId: 'webterminal-99',
      refetchRequired: false,
      hasDrawings: true,
      drawings: [sampleTrendline('web_live_line', 3500, 3520)],
      hasDrawingsHidden: true,
      drawingsHidden: false,
    },
    identity,
  );
  assert.equal(remoteUpdateResult.applied, true);
  assert.equal(remoteUpdateResult.reason, 'updated');
  assert.equal(controller.getSymbolRevision('XAUUSD'), 7);
  assert.equal(fakeStore.getChartHideAll(), false);
  assert.deepEqual(fakeStore.recordsBySymbol.XAUUSD?.map((d) => d.id), ['web_live_line']);
  assert.equal(putCount, 2); // No echo PUT!

  // 6. Foreign WS `drawings_cleared` clears drawings live.
  const remoteClearResult = await controller.handleRealtimeEvent(
    {
      kind: 'cleared',
      symbol: 'XAUUSD',
      revision: 8,
      originClientId: 'webterminal-99',
      refetchRequired: false,
      hasDrawings: false,
      drawings: [],
      hasDrawingsHidden: false,
    },
    identity,
  );
  assert.equal(remoteClearResult.applied, true);
  assert.equal(remoteClearResult.reason, 'cleared');
  assert.equal(controller.getSymbolRevision('XAUUSD'), 8);
  assert.deepEqual(fakeStore.recordsBySymbol.XAUUSD, []);

  // 7. Foreign WS `refetch_required: true` triggers GET and applies latest server state.
  serverState = {
    symbol: 'XAUUSD',
    revision: 9,
    drawings: [sampleTrendline('refetched_large_set', 3600, 3650)],
    drawingsHidden: false,
  };
  const refetchResult = await controller.handleRealtimeEvent(
    {
      kind: 'updated',
      symbol: 'XAUUSD',
      revision: 9,
      originClientId: 'webterminal-99',
      refetchRequired: true,
      hasDrawings: false,
      drawings: [],
      hasDrawingsHidden: false,
    },
    identity,
  );
  assert.equal(refetchResult.applied, true);
  assert.equal(refetchResult.reason, 'refetched');
  assert.equal(getCount, 2);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 9);
  assert.deepEqual(fakeStore.bridge.getDrawingsForSymbol('XAUUSD').map((d) => d.id), ['refetched_large_set']);

  // 8. Local Clear All issues DELETE with expected_revision=9.
  controller.syncLocalDrawingsClear('XAUUSD');
  await controller.flushPendingMutations();
  assert.equal(deleteCount, 1);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 10);

  // 9. Session reset clears in-memory state cleanly.
  controller.resetSession();
  assert.equal(fakeStore.getSessionClearCount(), 1);
  assert.equal(controller.getSymbolRevision('XAUUSD'), 0);

  __resetActiveBrokerSessionForTests();
});

// -----------------------------------------------------------------------------
// 5. /ws/v2 Channel Subscription, Identity Isolation & Frame Parsing
// -----------------------------------------------------------------------------

test('/ws/v2 subscribes to drawings.<account_login>, guards identity, and parses drawing_updated / drawings_cleared / refetch_required', () => {
  const subs = buildTradeSocketSubscriptionMessages(200074);
  assert.ok(subs.some((msg) => msg.action === 'subscribe' && msg.channel === 'drawings.200074'));

  const identity = { brokerId: 'broker-alpha', accountLogin: '200074', sessionEpoch: 1 };
  assert.equal(
    payloadMatchesSocketIdentity({ channel: 'drawings.200074', data: { type: 'drawing_updated', data: {} } }, identity),
    true,
  );
  assert.equal(
    payloadMatchesSocketIdentity({ channel: 'drawings.999999', data: { type: 'drawing_updated', data: {} } }, identity),
    false,
  );

  // Nested contract v3 drawing_updated frame.
  const nestedFrame = parseTradeSocketFrame({
    channel: 'drawings.200074',
    data: {
      event_id: 'evt-d1',
      type: 'drawing_updated',
      data: {
        symbol: 'eurusd',
        revision: 4,
        origin_client_id: 'web-client-1',
        drawings_hidden: true,
        drawings: [{ id: 'w1', type: 'horizontal_line', price: 1.095 }],
      },
    },
  });
  assert.equal(nestedFrame.kind, 'event');
  if (nestedFrame.kind !== 'event') return;

  const extracted = extractChartDrawingRealtimeEvent(nestedFrame);
  assert.ok(extracted);
  assert.equal(extracted.kind, 'updated');
  assert.equal(extracted.symbol, 'EURUSD');
  assert.equal(extracted.revision, 4);
  assert.equal(extracted.originClientId, 'web-client-1');
  assert.equal(extracted.refetchRequired, false);
  assert.equal(extracted.drawingsHidden, true);
  assert.equal(extracted.drawings.length, 1);
  assert.equal(extracted.drawings[0].kind, 'horizontalLine');

  // Nested drawings_cleared frame with refetch_required flag.
  const clearedFrame = parseTradeSocketFrame({
    channel: 'drawings.200074',
    data: {
      type: 'drawings_cleared',
      data: {
        symbol: 'XAUUSD',
        revision: 5,
        origin_client_id: 'web-client-2',
        refetch_required: true,
      },
    },
  });
  assert.equal(clearedFrame.kind, 'event');
  if (clearedFrame.kind !== 'event') return;

  const extractedClear = extractChartDrawingRealtimeEvent(clearedFrame);
  assert.ok(extractedClear);
  assert.equal(extractedClear.kind, 'cleared');
  assert.equal(extractedClear.symbol, 'XAUUSD');
  assert.equal(extractedClear.revision, 5);
  assert.equal(extractedClear.originClientId, 'web-client-2');
  assert.equal(extractedClear.refetchRequired, true);
});

// -----------------------------------------------------------------------------
// 6. Account Switch Stale Response Isolation
// -----------------------------------------------------------------------------

test('late GET response from Account A after switching to Account B never pollutes Account B state or cache', async () => {
  __resetActiveBrokerSessionForTests();
  const captureA = activateSession('broker-alpha', '100001');
  const identityA = getActiveBrokerSessionIdentity(captureA.session);
  const storage = createMemoryStorage();
  const fakeStore = createFakeStoreBridge('XAUUSD');

  let resolveAccountAGet!: () => void;
  const accountAGetGate = new Promise<void>((res) => {
    resolveAccountAGet = res;
  });

  const controller = createChartDrawingsSyncController({
    storage,
    saveDebounceMs: 0,
    getActiveSession: captureActiveBrokerSession,
    isSessionCurrent: isActiveBrokerSessionCurrent,
    api: {
      async fetchDrawings() {
        await accountAGetGate;
        return {
          status: 'ok',
          state: {
            symbol: 'XAUUSD',
            revision: 7,
            drawings: [sampleTrendline('account_a_secret', 2900, 2950)],
            drawingsHidden: true,
          },
          identity: identityA,
          cacheNamespace: captureA.session.cacheNamespace,
        };
      },
      async saveDrawings() {
        throw new Error('not called');
      },
      async clearDrawings() {
        throw new Error('not called');
      },
    },
  });
  controller.registerStoreBridge(fakeStore.bridge);

  const inFlightLoad = controller.ensureSymbolDrawingsLoaded('XAUUSD');

  // Switch to Account B while Account A's GET is still in flight.
  controller.resetSession();
  activateSession('broker-alpha', '100002');
  resolveAccountAGet();
  await inFlightLoad;

  // Account B's store and scoped cache must remain completely clean.
  assert.deepEqual(fakeStore.recordsBySymbol.XAUUSD ?? [], []);
  assert.equal(fakeStore.getChartHideAll(), false);
  const cachedForB = await readScopedSymbolDrawings(
    resolveChartDrawingCacheScope({ brokerId: 'broker-alpha', accountLogin: '100002', isLoggedIn: true }),
    'XAUUSD',
    storage,
  );
  assert.equal(cachedForB, null);

  __resetActiveBrokerSessionForTests();
});

// -----------------------------------------------------------------------------
// 7. Source-Contract Wiring & Pure-ASCII WebView Safety
// -----------------------------------------------------------------------------

test('store, BrokerRealtimeService, brokerSessionCoordinator, ChartScreen, and WebView plugin wire cross-device drawing sync cleanly', () => {
  const storeSource = readFileSync(resolve(process.cwd(), 'src/state/userPreferences/store.ts'), 'utf8');
  const realtimeSource = readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8');
  const coordinatorSource = readFileSync(resolve(process.cwd(), 'src/services/brokerSessionCoordinator.ts'), 'utf8');
  const chartSource = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');
  const pluginSource = readFileSync(resolve(process.cwd(), 'src/features/chart/plugins/enhancedDrawingToolsString.ts'), 'utf8');

  // Store must NEVER write to the legacy device-global key.
  assert.doesNotMatch(storeSource, /AsyncStorage\.setItem\(CHART_DRAWING_RECORDS_STORAGE_KEY/);
  assert.match(storeSource, /readAllScopedChartDrawingsForAccount\(scope\)/);
  assert.match(storeSource, /clearChartDrawingRecordsForSymbol:/);
  assert.match(storeSource, /applyRemoteChartDrawingsForSymbol:/);
  assert.match(storeSource, /chartDrawingsSync\.syncLocalDrawingsHidden\(activeSymbol, nextHidden\)/);

  // Realtime WS service subscribes and dispatches `drawings.` events + reconnect refresh.
  assert.match(realtimeSource, /channel\.startsWith\('drawings\.'\)/);
  assert.match(realtimeSource, /extractChartDrawingRealtimeEvent\(frame\)/);
  assert.match(realtimeSource, /chartDrawingsSync\.handleRealtimeEvent\(drawingEvent, identity\)/);
  assert.match(realtimeSource, /chartDrawingsSync\.refreshActiveSymbolOnReconnect\(\)/);

  // Session coordinator resets drawing sync state on teardown and logout.
  assert.match(coordinatorSource, /chartDrawingsSync\.resetSession\(\)/);

  // ChartScreen loads server drawings and routes full clear to DELETE.
  assert.match(chartSource, /chartDrawingsSync\.ensureSymbolDrawingsLoaded\(/);
  assert.match(chartSource, /clearChartDrawingRecordsForSymbol\(chartSymbol\)/);

  // WebView drawing plugin preserves `meta` and remains 100% pure ASCII.
  assert.match(pluginSource, /meta: record\.meta && typeof record\.meta === 'object'/);
  for (let i = 0; i < pluginSource.length; i += 1) {
    assert.ok(
      pluginSource.charCodeAt(i) < 128,
      `enhancedDrawingToolsString.ts must remain pure ASCII (found charCode ${pluginSource.charCodeAt(i)} at index ${i})`,
    );
  }
});
