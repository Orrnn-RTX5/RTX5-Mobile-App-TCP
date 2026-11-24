import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

import {
  DEFAULT_WORKSPACE_API_BASE_URL,
  MAX_CHART_BRIDGE_MESSAGE_CHARS,
  MAX_MOBILE_INDICATOR_BARS,
  WORKSPACE_EVENT_KIND,
  WorkspaceSyncClient,
  WorkspaceSyncConflictError,
  WorkspaceSyncError,
  bindWorkspaceTenantFromSession,
  buildIndicatorSyncInputFromEditState,
  prepareMobileWebViewIndicatorPayload,
  type WorkspaceSnapshotResponse,
} from '../../services/workspaceSyncClient';
import { parseChartBridgeMessage } from './chartWebViewBoundary';
import { CH_HTML } from './rendering/ChartWebViewHtml';

function jsonResponse(status: number, payload: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

test('workspaceSyncClient defaults to 127.0.0.1:18404 and strictly isolates (brokerId, accountLogin) tenants', async () => {
  const requests: Array<{ url: string; method: string; auth?: string }> = [];
  const client = new WorkspaceSyncClient({
    originClientId: 'mobile-test-client',
    fetchFn: async (url, init) => {
      requests.push({
        url,
        method: init?.method ?? 'GET',
        auth: init?.headers?.Authorization,
      });
      if (url.includes('/workspace/snapshot')) {
        const isTenantA = url.includes('EURUSD');
        const snap: WorkspaceSnapshotResponse = {
          broker_id: isTenantA ? 'broker-alpha' : 'broker-beta',
          account_login: isTenantA ? 10001 : 20002,
          rev: 4,
          scripts: [],
          indicators: [
            {
              instance_id: isTenantA
                ? '11111111-1111-4111-8111-111111111111'
                : '22222222-2222-4222-8222-222222222222',
              broker_id: isTenantA ? 'broker-alpha' : 'broker-beta',
              account_login: isTenantA ? 10001 : 20002,
              symbol: isTenantA ? 'EURUSD' : 'GBPUSD',
              timeframe: 'H1',
              scope_mode: 'symbol_tf',
              builtin_id: 'rsi',
              pane_id: 'sub-rsi',
              inputs_json: { period: 14 },
              style_json: {},
              visible: true,
              z_order: 1,
              entity_rev: 1,
              updated_at: '2026-11-24T10:00:00Z',
            },
          ],
          algos: [],
          drawings: [],
        };
        return jsonResponse(200, snap);
      }
      return jsonResponse(404, { code: 'NOT_FOUND' });
    },
  });

  client.setActiveTenant({
    brokerId: 'broker-alpha',
    accountLogin: 10001,
    accessToken: 'jwt-alpha',
  });
  await client.fetchSnapshot({ symbol: 'EURUSD', timeframe: 'H1' });

  assert.equal(
    requests[0]?.url,
    `${DEFAULT_WORKSPACE_API_BASE_URL}/workspace/snapshot?symbol=EURUSD&timeframe=H1`,
  );
  assert.equal(requests[0]?.url.startsWith('http://127.0.0.1:18404/api/v2/'), true);
  assert.equal(requests[0]?.auth, 'Bearer jwt-alpha');
  assert.equal(client.getActiveIndicators({ symbol: 'EURUSD', timeframe: 'H1' }).length, 1);

  // Switch to account 10002 on same broker -> must be empty and never see 10001 data.
  client.setActiveTenant({ brokerId: 'broker-alpha', accountLogin: 10002, accessToken: 'jwt-alpha-2' });
  assert.equal(client.getActiveIndicators({ symbol: 'EURUSD', timeframe: 'H1' }).length, 0);

  // Cross-tenant EventKind=8 frame targeting broker-alpha:10001 must be dropped when active tenant is 10002.
  const crossDrop = await client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    payload: {
      broker_id: 'broker-alpha',
      account_login: 10001,
      rev: 5,
      entity_type: 'indicator',
      entity_id: '33333333-3333-4333-8333-333333333333',
      op: 'upsert',
      entity_rev: 1,
      payload: {
        instance_id: '33333333-3333-4333-8333-333333333333',
        broker_id: 'broker-alpha',
        account_login: 10001,
        symbol: 'EURUSD',
        timeframe: 'H1',
        scope_mode: 'symbol_tf',
        builtin_id: 'ma',
        pane_id: 'main',
        inputs_json: { period: 20 },
        style_json: {},
        visible: true,
        z_order: 2,
        entity_rev: 1,
        updated_at: '2026-11-24T10:01:00Z',
      },
    },
  });
  assert.equal(crossDrop.applied, false);
  assert.equal(client.getActiveIndicators().length, 0);

  // Server tenant spoofing check in snapshot must fail loudly.
  client.setActiveTenant({ brokerId: 'broker-beta', accountLogin: 99999 });
  await assert.rejects(
    () => client.fetchSnapshot({ symbol: 'GBPUSD', timeframe: 'H1' }),
    (err: unknown) => err instanceof WorkspaceSyncError && err.code === 'ACCOUNT_MISMATCH',
  );
});

test('upsertIndicator builds edit-state PUT payload, enforces CAS 409, and DELETE tombstone blocks offline resurrection', async () => {
  const calls: Array<{ method: string; url: string; body: Record<string, unknown> | null }> = [];
  let conflictNext = false;

  const client = new WorkspaceSyncClient({
    originClientId: 'mobile-device-1',
    fetchFn: async (url, init) => {
      const parsedBody = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
      calls.push({ method: init?.method ?? 'GET', url, body: parsedBody });

      if (init?.method === 'PUT') {
        if (conflictNext) {
          return jsonResponse(409, {
            error: 'REVISION_CONFLICT',
            message: 'stale entity_rev',
            current_rev: 3,
          });
        }
        const instanceId = url.split('/').pop()!;
        return jsonResponse(200, {
          rev: 10,
          instance_id: instanceId,
          broker_id: 'demo-broker',
          account_login: 55001,
          symbol: parsedBody?.symbol,
          timeframe: parsedBody?.timeframe,
          scope_mode: parsedBody?.scope_mode,
          builtin_id: parsedBody?.builtin_id ?? null,
          script_id: parsedBody?.script_id ?? null,
          pane_id: parsedBody?.pane_id,
          inputs_json: parsedBody?.inputs_json,
          style_json: parsedBody?.style_json,
          visible: true,
          z_order: 0,
          entity_rev: 2,
          updated_at: '2026-11-24T11:00:00Z',
        });
      }

      if (init?.method === 'DELETE') {
        const instanceId = url.split('/').pop()!;
        return jsonResponse(200, {
          rev: 11,
          entity_type: 'indicator',
          entity_id: instanceId,
          instance_id: instanceId,
          entity_rev: 2,
          status: 'deleted',
          deleted_at: '2026-11-24T11:02:00Z',
        });
      }

      if (url.includes('/workspace/snapshot')) {
        // Simulate stale cache/snapshot trying to return old entity_rev: 2 after delete.
        return jsonResponse(200, {
          broker_id: 'demo-broker',
          account_login: 55001,
          rev: 12,
          scripts: [],
          indicators: [
            {
              instance_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              broker_id: 'demo-broker',
              account_login: 55001,
              symbol: 'XAUUSD',
              timeframe: '*',
              scope_mode: 'symbol_all_tf',
              builtin_id: 'rsi',
              pane_id: 'sub-rsi',
              inputs_json: { period: 14 },
              style_json: {},
              visible: true,
              z_order: 0,
              entity_rev: 2,
              updated_at: '2026-11-24T11:00:00Z',
            },
          ],
          algos: [],
          drawings: [],
        });
      }

      return jsonResponse(404, { code: 'NOT_FOUND' });
    },
  });

  client.setActiveTenant({ brokerId: 'demo-broker', accountLogin: 55001, accessToken: 'tok' });

  const editInput = buildIndicatorSyncInputFromEditState({
    metaId: 'rsi',
    symbol: 'XAUUSD',
    timeframe: 'M15',
    instanceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    values: { period: 21, applyTo: 'Close' },
    styleLines: [{ key: 'main', color: '#2962FF', width: 2 }],
    levels: [{ value: 30 }, { value: 70 }],
    visualization: { allTimeframes: true },
  });

  const saved = await client.upsertIndicator(editInput);
  assert.equal(saved.scope_mode, 'symbol_all_tf');
  assert.equal(saved.timeframe, '*');
  assert.equal(saved.pane_id, 'sub-rsi');
  assert.equal(calls[0]?.method, 'PUT');
  assert.equal(calls[0]?.body?.origin_client_id, 'mobile-device-1');
  assert.equal((calls[0]?.body?.inputs_json as Record<string, unknown>)?.period, 21);

  conflictNext = true;
  await assert.rejects(
    () =>
      client.upsertIndicator({
        ...editInput,
        baseEntityRev: 1,
      }),
    (err: unknown) => err instanceof WorkspaceSyncConflictError && err.currentRev === 3,
  );
  conflictNext = false;

  const delResp = await client.deleteIndicator('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(delResp.status, 'deleted');
  assert.equal(client.getActiveIndicators({ symbol: 'XAUUSD' }).length, 0);

  // Stale reconnect snapshot / delta with entity_rev <= tombstone MUST NOT resurrect deleted indicator.
  await client.fetchSnapshot({ symbol: 'XAUUSD' });
  assert.equal(client.getActiveIndicators({ symbol: 'XAUUSD' }).length, 0);

  const staleDelta = await client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    payload: {
      broker_id: 'demo-broker',
      account_login: 55001,
      rev: 13,
      entity_type: 'indicator',
      entity_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      op: 'upsert',
      entity_rev: 2,
      payload: saved,
    },
  });
  assert.equal(staleDelta.applied, false);
  assert.equal(client.getActiveIndicators({ symbol: 'XAUUSD' }).length, 0);
});

test('EventKind=8 handles binary frames, self-echo dedup, workspace_invalidation catchUp, 410 resync, and rx5 cache', async () => {
  let changesCalls = 0;
  let rx5Downloads = 0;
  let force410Once = true;
  const sha = 'a'.repeat(64);
  const rx5Binary = new Uint8Array([0x52, 0x58, 0x35, 0x21, 1, 2, 3, 4]);

  const storageMap = new Map<string, string>();
  const client = new WorkspaceSyncClient({
    originClientId: 'mobile-self',
    storage: {
      getItem: (k) => storageMap.get(k) ?? null,
      setItem: (k, v) => {
        storageMap.set(k, v);
      },
    },
    fetchFn: async (url) => {
      if (url.includes('/workspace/changes')) {
        changesCalls += 1;
        if (force410Once) {
          force410Once = false;
          return jsonResponse(410, { error: 'FULL_RESYNC_REQUIRED', current_rev: 25 });
        }
        return jsonResponse(200, {
          broker_id: 'demo',
          account_login: 777,
          since_rev: 25,
          current_rev: 26,
          rev: 26,
          next_since_rev: 26,
          has_more: false,
          changes: [
            {
              broker_id: 'demo',
              account_login: 777,
              rev: 26,
              entity_type: 'indicator',
              entity_id: '44444444-4444-4444-8444-444444444444',
              op: 'upsert',
              entity_rev: 1,
              payload: {
                instance_id: '44444444-4444-4444-8444-444444444444',
                broker_id: 'demo',
                account_login: 777,
                symbol: 'EURUSD',
                timeframe: 'M5',
                scope_mode: 'symbol_tf',
                script_id: '55555555-5555-4555-8555-555555555555',
                pane_id: 'sub-custom',
                inputs_json: { len: 10 },
                style_json: {},
                visible: true,
                z_order: 0,
                entity_rev: 1,
                updated_at: '2026-11-24T12:00:00Z',
              },
            },
          ],
        });
      }
      if (url.includes('/workspace/snapshot')) {
        return jsonResponse(200, {
          broker_id: 'demo',
          account_login: 777,
          rev: 25,
          scripts: [
            {
              script_id: '55555555-5555-4555-8555-555555555555',
              broker_id: 'demo',
              account_login: 777,
              name: 'SuperTrend Custom',
              mode: 'indicator',
              rx5_sha256: sha,
              rx5_size: rx5Binary.length,
              version: 1,
              entity_rev: 1,
              updated_at: '2026-11-24T11:55:00Z',
            },
          ],
          indicators: [],
          algos: [],
          drawings: [],
        });
      }
      if (url.includes('/rx5')) {
        rx5Downloads += 1;
        return new Response(rx5Binary, {
          status: 200,
          headers: { 'X-Rx5-Sha256': sha },
        });
      }
      return jsonResponse(404, {});
    },
  });

  client.setActiveTenant({ brokerId: 'demo', accountLogin: 777 });

  // Raw binary 0x3A EventKind=8 frame self-echo -> advances rev=10, ignores duplicate self-mutation.
  const selfEcho = await client.applyIncomingEvent(
    new TextEncoder().encode(
      JSON.stringify({
        broker_id: 'demo',
        account_login: 777,
        rev: 10,
        entity_type: 'indicator',
        entity_id: '99999999-9999-4999-8999-999999999999',
        op: 'upsert',
        origin_client_id: 'mobile-self',
        payload: {},
      }),
    ),
  );
  assert.equal(selfEcho.applied, false);
  assert.equal(client.getStateSnapshot()?.lastRev, 10);

  // Stale rev=9 frame dropped.
  const staleRes = await client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    payload: {
      broker_id: 'demo',
      account_login: 777,
      rev: 9,
      entity_type: 'indicator',
      entity_id: '99999999-9999-4999-8999-999999999999',
      op: 'upsert',
      payload: {},
    },
  });
  assert.equal(staleRes.droppedReason, 'stale_rev');

  // >32 KB workspace_invalidation stub triggers catchUp -> gets 410 -> falls back to snapshot (rev=25).
  const invalidationRes = await client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    payload: {
      kind: 'workspace_invalidation',
      rev: 25,
      entity_type: 'script',
      entity_id: '55555555-5555-4555-8555-555555555555',
      broker_id: 'demo',
      account_login: 777,
    },
  });
  assert.equal(invalidationRes.catchUpTriggered, true);
  assert.equal(client.getStateSnapshot()?.lastRev, 25);

  // Next catchUp applies delta rev=26 from /changes.
  const deltaCatchUp = await client.catchUpChanges();
  assert.equal(deltaCatchUp.lastRev, 26);
  assert.equal(deltaCatchUp.appliedCount, 1);
  assert.equal(changesCalls, 2);
  assert.equal(client.getActiveIndicators({ symbol: 'EURUSD', timeframe: 'M5' }).length, 1);

  // .rx5 download verifies SHA-256 and caches across repeat fetches.
  const firstFetch = await client.fetchScriptRx5('55555555-5555-4555-8555-555555555555', {
    expectedSha256: sha,
  });
  assert.equal(firstFetch.fromCache, false);
  assert.deepEqual(Array.from(firstFetch.bytes), Array.from(rx5Binary));

  const secondFetch = await client.fetchScriptRx5('55555555-5555-4555-8555-555555555555', {
    expectedSha256: sha,
  });
  assert.equal(secondFetch.fromCache, true);
  assert.equal(rx5Downloads, 1);
});

test('prepareMobileWebViewIndicatorPayload enforces 2,500-bar cap, < 2_000_000 bridge limit, and desktop primitive badge fallback', () => {
  const points5000 = Array.from({ length: 5000 }, (_, i) => ({
    time: 1_700_000_000 + i * 60,
    value: 100 + Math.sin(i / 10),
  }));

  const payload = prepareMobileWebViewIndicatorPayload(
    [
      {
        instanceId: 'ind-5k',
        title: 'Custom Box & Line Script',
        scriptId: '55555555-5555-4555-8555-555555555555',
        paneId: 'main',
        overlay: true,
        plots: [{ plotId: 'ema', style: 'line', color: '#2962FF', data: points5000 }],
        boxes: Array.from({ length: 500 }, (_, i) => ({ id: i })),
        markers: [
          { time: 1_700_000_000, position: 'aboveBar', shape: 'arrowDown', color: '#ef5350', text: 'OLD_OUT_OF_WINDOW' },
          { time: 1_700_000_000 + 4990 * 60, position: 'belowBar', shape: 'arrowUp', color: '#26a69a', text: 'RECENT' },
        ],
      },
    ],
    { dataContextSig: 'acct:EURUSD:H1' },
  );

  assert.equal(payload.maxBars, MAX_MOBILE_INDICATOR_BARS);
  assert.equal(payload.payloadTruncated, true);
  assert.equal(payload.items[0]?.plots[0]?.data.length, 2500);
  assert.equal(payload.items[0]?.plots[0]?.data[0]?.time, 1_700_000_000 + 2500 * 60);
  assert.equal(payload.items[0]?.truncatedBarsFrom, 5000);
  assert.equal(payload.items[0]?.markers.length, 1);
  assert.equal(payload.items[0]?.markers[0]?.text, 'RECENT');
  assert.equal(payload.heavyPrimitivesBadged, true);
  assert.equal(payload.badges[0]?.omittedCount, 500);
  assert.equal(payload.serializedLength < MAX_CHART_BRIDGE_MESSAGE_CHARS, true);

  // Validated cleanly by WebView boundary allowlist.
  const validated = parseChartBridgeMessage(JSON.stringify(payload));
  assert.ok(validated);
  assert.equal(validated.type, 'SET_SYNCED_INDICATORS');

  // Heavy multi-series payload (~3+ MB raw if uncompacted) auto-compacts under 2,000,000 chars.
  const wideItems = Array.from({ length: 30 }, (_, idx) => ({
    instanceId: `wide-${idx}`,
    title: `Dense Plot ${idx}`,
    paneId: 'main',
    overlay: true,
    plots: [
      {
        plotId: `p-${idx}`,
        style: 'line',
        color: '#2962FF',
        data: Array.from({ length: 2500 }, (_, bar) => ({
          time: 1_700_000_000 + bar * 60,
          value: 1.12345678901234 + idx + bar * 0.0001,
          color: '#2962FF',
        })),
      },
    ],
  }));
  const densePayload = prepareMobileWebViewIndicatorPayload(wideItems);
  assert.equal(densePayload.serializedLength < MAX_CHART_BRIDGE_MESSAGE_CHARS, true);
  assert.equal(densePayload.payloadTruncated, true);
  assert.ok(parseChartBridgeMessage(JSON.stringify(densePayload)));

  // Boundary guard explicitly rejects > 2,000,000 chars OR > 2,500 bar arrays.
  const over2Mb = JSON.stringify({ type: 'INDICATOR_SERIES_RENDERED', label: 'x'.repeat(2_000_100) });
  assert.equal(parseChartBridgeMessage(over2Mb), null);

  const over2500Bars = JSON.stringify({
    type: 'SET_SYNCED_INDICATORS',
    items: [
      {
        instanceId: 'bad-bars',
        plots: [{ plotId: 'a', data: Array.from({ length: 2501 }, (_, i) => ({ time: i, value: i })) }],
      },
    ],
  });
  assert.equal(parseChartBridgeMessage(over2500Bars), null);

  assert.ok(
    parseChartBridgeMessage(
      JSON.stringify({
        type: 'INDICATOR_HEAVY_PRIMITIVES_BADGED',
        instanceId: 'ind-5k',
        count: 500,
        badgeText: 'Custom Box Script: 500 boxes badged',
      }),
    ),
  );
});

test('ChartWebViewHtml indicator bridge plots overlay + sub-pane addPane, caps at 2500 bars, badges heavy scripts, and guards >2MB postMessage', () => {
  const scriptMatches = Array.from(CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g));
  assert.ok(scriptMatches.length >= 1, 'CH_HTML must contain chart script tag');
  const chartScript = scriptMatches[scriptMatches.length - 1][1];

  const postedMessages: string[] = [];
  const addedPanes: Array<{ index: number; series: unknown[]; stretchFactor?: number }> = [];
  const addedSeries: Array<{ paneIndex: number; dataLength: number; priceLines: unknown[]; markers: unknown[] }> = [];
  const removedPanes: number[] = [];
  const removedSeries: unknown[] = [];
  const createdDomElements: Array<{ id: string; textContent: string; style: Record<string, string> }> = [];
  const chartChildren: unknown[] = [];

  const mockMainSeries = {
    setData: () => {},
    update: () => {},
    applyOptions: () => {},
    createPriceLine: (o: unknown) => o,
    removePriceLine: () => {},
    priceToCoordinate: () => 100,
  };
  const makeFakeSeries = (paneIndex: number) => {
    const rec = {
      paneIndex,
      dataLength: 0,
      priceLines: [] as unknown[],
      markers: [] as unknown[],
      setData: (d: unknown[]) => {
        rec.dataLength = d.length;
      },
      createPriceLine: (o: unknown) => {
        rec.priceLines.push(o);
        return o;
      },
      removePriceLine: (o: unknown) => {
        rec.priceLines = rec.priceLines.filter((x) => x !== o);
      },
      applyOptions: () => {},
    };
    addedSeries.push(rec);
    return rec;
  };
  const mockChart = {
    addSeries: (_def: unknown, _opts: unknown, paneIdx = 0) => makeFakeSeries(paneIdx),
    removeSeries: (s: unknown) => {
      removedSeries.push(s);
    },
    addPane: () => {
      const idx = addedPanes.length + 1;
      const paneRec = {
        index: idx,
        series: [] as unknown[],
        stretchFactor: undefined as number | undefined,
        paneIndex: () => idx,
        setStretchFactor: (f: number) => {
          paneRec.stretchFactor = f;
        },
        addSeries: (_def: unknown, _opts: unknown) => {
          const s = makeFakeSeries(idx);
          paneRec.series.push(s);
          return s;
        },
      };
      addedPanes.push(paneRec);
      return paneRec;
    },
    panes: () => [{ paneIndex: () => 0 }, ...addedPanes.filter((p) => !removedPanes.includes(p.index))],
    removePane: (idx: number) => {
      removedPanes.push(idx);
    },
  };

  const chartEl = {
    id: 'chart',
    children: chartChildren,
    style: {} as Record<string, string>,
    appendChild: (node: unknown) => {
      chartChildren.push(node);
    },
  };

  const sandbox: Record<string, unknown> = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    Error,
    isFinite,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    document: {
      hidden: false,
      documentElement: { style: {} },
      body: { style: {} },
      addEventListener: () => {},
      getElementById: (id: string) => (id === 'chart' ? chartEl : null),
      createElement: () => {
        const el = {
          id: '',
          textContent: '',
          style: {} as Record<string, string>,
          parentNode: chartEl,
          removeChild: () => {},
        };
        createdDomElements.push(el);
        return el;
      },
    },
    LightweightCharts: {
      LineSeries: 'LineSeries',
      HistogramSeries: 'HistogramSeries',
      AreaSeries: 'AreaSeries',
      LineType: { WithSteps: 1, Simple: 0 },
      createSeriesMarkers: (target: { markers: unknown[] }, markers: unknown[]) => {
        target.markers = markers;
        return {
          setMarkers: (next: unknown[]) => {
            target.markers = next;
          },
          detach: () => {
            target.markers = [];
          },
        };
      },
    },
  };
  sandbox.window = sandbox;
  sandbox.ReactNativeWebView = {
    postMessage: (raw: string) => {
      postedMessages.push(raw);
    },
  };

  // Evaluate only our synced-indicator section cleanly against active chart/series mocks.
  const indicatorBlockStart = chartScript.indexOf('function postSafeBridgeMessage');
  const indicatorBlockEnd = chartScript.indexOf('window.initChart = initChart');
  assert.ok(indicatorBlockStart > 0 && indicatorBlockEnd > indicatorBlockStart);

  const testHarness = `
    var chart = mockChart;
    var series = mockMainSeries;
    var lastInitDataContextSig = 'acct1:EURUSD:H1';
    var lastChartTextColor = '#FFFFFF';
    var lastChartBackgroundColor = '#111111';
    var lastChartAxisBackgroundColor = '#111111';
    var barUpColor = '#2962FF';
    var MAX_SYNCED_INDICATOR_BARS = 2500;
    var MAX_BRIDGE_POST_MESSAGE_CHARS = 2000000;
    var MAX_SYNCED_INDICATOR_PRIMITIVES = 50;
    var _syncedIndicatorsPayload = null;
    var _syncedIndicatorInstances = Object.create(null);
    var _syncedIndicatorPanes = Object.create(null);
    var _syncedIndicatorBadgeNode = null;
    var _syncedIndicatorBadgeSummary = '';
    function postError(where, err) {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'ERROR', message: where + ': ' + String(err) }));
    }
    ${chartScript.slice(indicatorBlockStart, indicatorBlockEnd)}
    window.setSyncedIndicators = setSyncedIndicators;
    window.removeSyncedIndicator = removeSyncedIndicator;
    window.clearSyncedIndicators = clearSyncedIndicators;
    window.postSafeBridgeMessage = postSafeBridgeMessage;
  `;

  sandbox.mockChart = mockChart;
  sandbox.mockMainSeries = mockMainSeries;
  vm.runInNewContext(testHarness, sandbox);

  const bars4000 = Array.from({ length: 4000 }, (_, i) => ({
    time: 1_700_000_000 + i * 60,
    value: i * 0.5,
  }));

  const ok = (sandbox.setSyncedIndicators as (p: unknown) => boolean)({
    dataContextSig: 'acct1:EURUSD:H1',
    items: [
      {
        instanceId: 'overlay-ema',
        title: 'EMA 50',
        paneId: 'main',
        overlay: true,
        plots: [{ plotId: 'ema', style: 'line', color: '#2962FF', data: bars4000 }],
      },
      {
        instanceId: 'sub-rsi',
        title: 'RSI (14)',
        paneId: 'sub-rsi',
        overlay: false,
        stretchFactor: 0.25,
        plots: [{ plotId: 'rsi', style: 'line', color: '#F59E0B', data: bars4000 }],
        hlines: [{ price: 70, title: 'OB' }, { price: 30, title: 'OS' }],
        markers: [{ time: 1_700_000_000 + 3999 * 60, position: 'aboveBar', shape: 'circle', color: '#2962FF' }],
        boxes: Array.from({ length: 500 }, (_, i) => ({ id: i })),
      },
    ],
  });
  assert.equal(ok, true);
  assert.equal(addedPanes.length, 1, 'Non-overlay indicator creates sub-pane via chart.addPane');
  assert.equal(addedPanes[0].stretchFactor, 0.25);
  assert.equal(addedSeries.length, 2);
  assert.equal(addedSeries[0].dataLength, 2500, 'WebView truncates overlay series strictly to 2500 bars');
  assert.equal(addedSeries[1].dataLength, 2500, 'WebView truncates sub-pane series strictly to 2500 bars');
  assert.equal(addedSeries[1].priceLines.length, 2);
  assert.equal(addedSeries[1].markers.length, 1);

  const badgeEl = createdDomElements.find((e) => e.id === 'rtx5-indicator-primitive-badge');
  assert.ok(badgeEl && badgeEl.textContent.includes('500'), 'Heavy 500-box script renders graceful desktop primitive badge');

  const parsedEvents = postedMessages.map((m) => parseChartBridgeMessage(m)).filter(Boolean);
  assert.ok(parsedEvents.some((e) => e!.type === 'INDICATOR_HEAVY_PRIMITIVES_BADGED'));
  const renderedEvt = parsedEvents.find((e) => e!.type === 'INDICATOR_SERIES_RENDERED');
  assert.ok(renderedEvt);
  assert.equal(renderedEvt!.truncatedBars, true);
  assert.equal(renderedEvt!.heavyPrimitivesBadged, true);

  // Removing sub-pane indicator detaches series and removes now-empty pane.
  assert.equal((sandbox.removeSyncedIndicator as (id: string) => boolean)('sub-rsi'), true);
  assert.ok(removedSeries.length >= 1);
  assert.deepEqual(removedPanes, [1]);

  // Outbound > 2_000_000 chars guard.
  const hugeSent = (sandbox.postSafeBridgeMessage as (p: unknown) => boolean)({
    type: 'INDICATOR_SERIES_RENDERED',
    label: 'z'.repeat(2_000_100),
  });
  assert.equal(hugeSent, false);
});

test('IndicatorsScreen and IndicatorConfigScreen wire Add/Done/Delete flows cleanly to workspaceSyncClient', () => {
  const root = path.resolve(__dirname, '../../..');
  const indicatorsScreenSrc = fs.readFileSync(
    path.join(root, 'src/features/chart/IndicatorsScreen.tsx'),
    'utf8',
  );
  const configScreenSrc = fs.readFileSync(
    path.join(root, 'src/features/chart/IndicatorConfigScreen/IndicatorConfigScreen.tsx'),
    'utf8',
  );

  // String accountLogin from activeBrokerSession.ts coerces cleanly to positive numeric tenant.
  const tenantClient = new WorkspaceSyncClient();
  const boundStr = bindWorkspaceTenantFromSession(
    {
      session: {
        brokerId: 'broker-str',
        accountLogin: '88001',
        apiBase: 'http://127.0.0.1:18404/api/v2',
      },
      credentials: { accessToken: 'tok-str' },
    },
    tenantClient,
  );
  assert.ok(boundStr);
  assert.equal(boundStr.brokerId, 'broker-str');
  assert.equal(boundStr.accountLogin, 88001);

  assert.match(indicatorsScreenSrc, /workspaceSyncClient\s*\.getActiveIndicators/);
  assert.match(indicatorsScreenSrc, /workspaceSyncClient\s*\.deleteIndicator/);
  assert.match(indicatorsScreenSrc, /bindWorkspaceTenantFromSession/);
  assert.match(indicatorsScreenSrc, /trash-outline/);
  assert.match(configScreenSrc, /workspaceSyncClient\s*\.upsertIndicator/);
  assert.match(configScreenSrc, /workspaceSyncClient\s*\.deleteIndicator/);
  assert.match(configScreenSrc, /buildIndicatorSyncInputFromEditState/);
});
