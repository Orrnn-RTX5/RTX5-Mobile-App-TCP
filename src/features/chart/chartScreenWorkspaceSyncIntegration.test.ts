// =============================================================================
// FILE: src/features/chart/chartScreenWorkspaceSyncIntegration.test.ts
// PURPOSE: Integration & contract verification for STEP-11 Mobile Indicator Sync
//   across `ChartScreen.native.tsx`, `chartSyncedIndicators.ts`,
//   `workspaceSyncClient.ts`, `binaryTradeEvents.ts`, `chartWebViewBoundary.ts`,
//   and `ChartWebViewHtml.ts`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  buildHydratedIndicatorEditSnapshot,
  buildIndicatorConfigRouteParams,
  buildSyncedIndicatorRenderInputs,
  buildSyncedIndicatorsBridgePayload,
  ensureSingleVolumesIndicatorInstance,
  extractWorkspaceSyncEventPayload,
  isSubpaneIndicator,
  normalizeBuiltinIndicatorId,
  type IndicatorEditMetaLike,
  type SyncedIndicatorCandle,
  type SyncedIndicatorPalette,
} from './chartSyncedIndicators';
import { parseChartBridgeMessage } from './chartWebViewBoundary';
import {
  DEFAULT_LOCAL_WORKSPACE_ORIGIN,
  MAX_CHART_BRIDGE_MESSAGE_CHARS,
  MAX_MOBILE_INDICATOR_BARS,
  WORKSPACE_EVENT_KIND,
  WorkspaceSyncClient,
  resolveIndicatorPaneId,
  type WorkspaceIndicator,
  type WorkspaceScript,
} from '../../services/workspaceSyncClient';

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

const TEST_PALETTE: SyncedIndicatorPalette = {
  accent: 'var-accent',
  up: 'var-up',
  down: 'var-down',
  text: 'var-text',
  textSub: 'var-textSub',
  border: 'var-border',
  forex: 'var-forex',
  crypto: 'var-crypto',
  metal: 'var-metal',
  index: 'var-index',
  commodity: 'var-commodity',
};

function makeCandles(count: number, startTs = 1_700_000_000): SyncedIndicatorCandle[] {
  const out: SyncedIndicatorCandle[] = [];
  let price = 1.1000;
  for (let i = 0; i < count; i += 1) {
    const delta = ((i % 7) - 3) * 0.0004;
    const open = price;
    const close = Number((price + delta).toFixed(5));
    const high = Number((Math.max(open, close) + 0.0005).toFixed(5));
    const low = Number((Math.min(open, close) - 0.0005).toFixed(5));
    out.push({
      time: startTs + i * 3600,
      open,
      high,
      low,
      close,
      volume: 100 + (i % 25),
      tickVolume: 120 + (i % 30),
    });
    price = close;
  }
  return out;
}

function makeIndicator(overrides: Partial<WorkspaceIndicator>): WorkspaceIndicator {
  return {
    instance_id: 'inst-default',
    broker_id: 'demo-broker',
    account_login: 12345,
    symbol: 'EURUSD',
    timeframe: 'H1',
    scope_mode: 'symbol_tf',
    pane_id: 'main',
    inputs_json: {},
    style_json: {},
    visible: true,
    z_order: 0,
    entity_rev: 1,
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

test('normalizes Web/Desktop/Mobile builtin indicator IDs and sub-pane routing consistently', () => {
  assert.equal(normalizeBuiltinIndicatorId('ma')?.canonicalId, 'movingAverage');
  assert.equal(normalizeBuiltinIndicatorId('ema')?.forcedMethod, 'exponential');
  assert.equal(normalizeBuiltinIndicatorId('bb')?.canonicalId, 'bollingerBands');
  assert.equal(normalizeBuiltinIndicatorId('bollingerBands')?.canonicalId, 'bollingerBands');
  assert.equal(normalizeBuiltinIndicatorId('stoch')?.canonicalId, 'stochastic');
  assert.equal(normalizeBuiltinIndicatorId('wpr')?.canonicalId, 'williamsR');
  assert.equal(normalizeBuiltinIndicatorId('psar')?.canonicalId, 'parabolicSar');
  assert.equal(normalizeBuiltinIndicatorId('stddev')?.canonicalId, 'standardDeviation');
  assert.equal(normalizeBuiltinIndicatorId('mfi')?.canonicalId, 'moneyFlowIndex');
  assert.equal(normalizeBuiltinIndicatorId('obv')?.canonicalId, 'onBalanceVolume');
  assert.equal(normalizeBuiltinIndicatorId('ad')?.canonicalId, 'accumulationDistribution');
  assert.equal(normalizeBuiltinIndicatorId('ao')?.canonicalId, 'awesomeOscillator');
  assert.equal(normalizeBuiltinIndicatorId('ac')?.canonicalId, 'acceleratorOscillator');

  assert.equal(isSubpaneIndicator('movingAverage', 'main'), false);
  assert.equal(isSubpaneIndicator('bollingerBands', 'pane-0'), false);
  assert.equal(isSubpaneIndicator('rsi', ''), true);
  assert.equal(isSubpaneIndicator('moneyFlowIndex', ''), true);
  assert.equal(isSubpaneIndicator('adx', ''), true);
  assert.equal(isSubpaneIndicator('custom', 'sub-custom'), true);
  assert.equal(isSubpaneIndicator('custom', 'pane-1'), true);

  // Mobile camelCase IDs saved through resolveIndicatorPaneId must resolve to sub-panes.
  assert.equal(resolveIndicatorPaneId('moneyFlowIndex'), 'sub-moneyflowindex');
  assert.equal(resolveIndicatorPaneId('awesomeOscillator'), 'sub-awesomeoscillator');
  assert.equal(resolveIndicatorPaneId('deMarker'), 'sub-demarker');
  assert.equal(resolveIndicatorPaneId('adx'), 'sub-adx');
  assert.equal(resolveIndicatorPaneId('movingAverage'), 'main');
});

test('builds live SET_SYNCED_INDICATORS payloads, enforces 2500-bar cap & < 2_000_000 bridge limit, and badges heavy primitives', () => {
  const candles = makeCandles(3100);
  const scripts: WorkspaceScript[] = [
    {
      script_id: 'scr-vwap-boxes',
      broker_id: 'demo-broker',
      account_login: 12345,
      name: 'Desk Zones',
      mode: 'indicator',
      rx5_sha256: 'a'.repeat(64),
      rx5_size: 256,
      version: 1,
      entity_rev: 1,
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  const indicators: WorkspaceIndicator[] = [
    makeIndicator({
      instance_id: 'inst-ma',
      builtin_id: 'ma',
      pane_id: 'main',
      inputs_json: { period: 20, method: 'exponential' },
      style_json: { lines: [{ key: 'main', color: 'theme-accent', width: 2, style: 'solid' }] },
      z_order: 0,
    }),
    makeIndicator({
      instance_id: 'inst-bb',
      builtin_id: 'bollingerBands',
      pane_id: 'pane-0',
      inputs_json: { period: 20, deviations: 2 },
      z_order: 1,
    }),
    makeIndicator({
      instance_id: 'inst-rsi',
      builtin_id: 'rsi',
      pane_id: 'sub-rsi',
      inputs_json: { period: 14 },
      z_order: 2,
    }),
    makeIndicator({
      instance_id: 'inst-macd',
      builtin_id: 'macd',
      pane_id: 'sub-macd',
      inputs_json: { fast: 12, slow: 26, signal: 9 },
      z_order: 3,
    }),
    makeIndicator({
      instance_id: 'inst-custom-boxes',
      script_id: 'scr-vwap-boxes',
      builtin_id: null,
      pane_id: 'main',
      style_json: {
        boxes: [{ id: 'box-1' }],
        tables: [{ id: 'tbl-1' }],
      },
      z_order: 4,
    }),
  ];

  const payload = buildSyncedIndicatorsBridgePayload(
    indicators,
    scripts,
    candles,
    TEST_PALETTE,
    {
      dataContextSig: 'demo-broker::12345:EURUSD:H1',
      maxBars: MAX_MOBILE_INDICATOR_BARS,
      maxBridgeChars: MAX_CHART_BRIDGE_MESSAGE_CHARS,
    },
  );

  assert.equal(payload.type, 'SET_SYNCED_INDICATORS');
  assert.equal(payload.maxBars, 2500);
  assert.ok(payload.serializedLength > 0);
  assert.ok(payload.serializedLength < MAX_CHART_BRIDGE_MESSAGE_CHARS);
  assert.equal(payload.heavyPrimitivesBadged, true);
  assert.equal(payload.badges.length, 1);
  assert.match(payload.badges[0].summary, /Desk Zones/);

  const maItem = payload.items.find((i) => i.instanceId === 'inst-ma');
  assert.ok(maItem);
  if (!maItem) throw new Error('maItem missing');
  assert.equal(maItem.overlay, true);
  assert.equal(maItem.paneId, 'main');
  assert.equal(maItem.plots.length, 1);
  assert.equal(maItem.plots[0].data.length, 2500);
  assert.ok((maItem.truncatedBarsFrom ?? 0) > 2500);

  const rsiItem = payload.items.find((i) => i.instanceId === 'inst-rsi');
  assert.ok(rsiItem);
  if (!rsiItem) throw new Error('rsiItem missing');
  assert.equal(rsiItem.overlay, false);
  assert.equal(rsiItem.paneId, 'sub-rsi');
  assert.equal(rsiItem.hlines.length, 2);
  assert.equal(rsiItem.plots[0].data.length, 2500);

  // Live forming bar recalculation updates the final indicator value without altering historical times.
  const updatedCandles = candles.slice(0, 60).map((c, idx) =>
    idx === 59 ? { ...c, close: c.close + 0.025, high: Math.max(c.high, c.close + 0.025) } : c,
  );
  const base60 = buildSyncedIndicatorsBridgePayload([indicators[0], indicators[2]], scripts, candles.slice(0, 60), TEST_PALETTE, {
    dataContextSig: 'demo-broker::12345:EURUSD:H1',
  });
  const live60 = buildSyncedIndicatorsBridgePayload([indicators[0], indicators[2]], scripts, updatedCandles, TEST_PALETTE, {
    dataContextSig: 'demo-broker::12345:EURUSD:H1',
  });
  const baseMaData = base60.items[0].plots[0].data;
  const liveMaData = live60.items[0].plots[0].data;
  const baseMaLast = baseMaData[baseMaData.length - 1]?.value ?? 0;
  const liveMaLast = liveMaData[liveMaData.length - 1]?.value ?? 0;
  assert.notEqual(liveMaLast, baseMaLast);
  assert.ok(liveMaLast > baseMaLast);
});

test('enforces hard < 2_000_000 char WebView bridge clamp even with dozens of heavy indicators', () => {
  const candles = makeCandles(2500);
  const manyIndicators = Array.from({ length: 24 }, (_, idx) =>
    makeIndicator({
      instance_id: `inst-ichimoku-${idx}`,
      builtin_id: 'ichimoku',
      pane_id: 'main',
      z_order: idx,
    }),
  );

  const payload = buildSyncedIndicatorsBridgePayload(manyIndicators, [], candles, TEST_PALETTE, {
    dataContextSig: 'demo:EURUSD:H1',
    maxBars: MAX_MOBILE_INDICATOR_BARS,
    maxBridgeChars: MAX_CHART_BRIDGE_MESSAGE_CHARS,
  });

  assert.ok(payload.serializedLength < MAX_CHART_BRIDGE_MESSAGE_CHARS);
});

test('consumes live EventKind=8 delta upsert & delete via workspaceSyncClient and clears active indicators', () => {
  const client = new WorkspaceSyncClient({ baseUrl: DEFAULT_LOCAL_WORKSPACE_ORIGIN });
  client.setActiveTenant({ brokerId: 'demo', accountLogin: 777 });

  const upsertMsg = {
    channel: 'workspace_sync.777',
    account_login: 777,
    data: {
      kind: 'workspace_delta',
      broker_id: 'demo',
      account_login: 777,
      rev: 1,
      entity_type: 'indicator',
      entity_id: 'ind-rsi-live',
      op: 'upsert',
      payload: {
        instance_id: 'ind-rsi-live',
        broker_id: 'demo',
        account_login: 777,
        symbol: 'BTCUSD',
        timeframe: 'M15',
        scope_mode: 'symbol_tf',
        builtin_id: 'rsi',
        pane_id: 'sub-rsi',
        inputs_json: { period: 14 },
        style_json: {},
        visible: true,
        z_order: 1,
        entity_rev: 1,
        updated_at: '2026-01-01T00:00:00Z',
      },
    },
  };

  const extractedUpsert = extractWorkspaceSyncEventPayload(upsertMsg);
  assert.ok(extractedUpsert);
  if (!extractedUpsert) throw new Error('extractedUpsert missing');
  client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    brokerId: 'demo',
    accountLogin: 777,
    payload: extractedUpsert,
  });

  const activeAfterUpsert = client.getActiveIndicators({ symbol: 'BTCUSD', timeframe: 'M15' });
  assert.equal(activeAfterUpsert.length, 1);

  const candles = makeCandles(50);
  const renderInputs = buildSyncedIndicatorRenderInputs(activeAfterUpsert, [], candles, TEST_PALETTE);
  assert.equal(renderInputs.length, 1);
  assert.equal(renderInputs[0].paneId, 'sub-rsi');
  assert.ok((renderInputs[0].plots?.[0]?.data.length ?? 0) > 20);

  // Unrelated position event must be ignored by extractWorkspaceSyncEventPayload.
  assert.equal(
    extractWorkspaceSyncEventPayload({ channel: 'positions.777', data: { id: 'pos-1' } }),
    null,
  );

  // Delete tombstone clears active indicators cleanly.
  const deleteMsg = {
    channel: 'workspace_sync.777',
    data: {
      kind: 'workspace_delta',
      broker_id: 'demo',
      account_login: 777,
      rev: 2,
      entity_type: 'indicator',
      entity_id: 'ind-rsi-live',
      op: 'delete',
      entity_rev: 2,
      deleted_at: '2026-01-01T00:05:00Z',
    },
  };
  const extractedDelete = extractWorkspaceSyncEventPayload(deleteMsg);
  assert.ok(extractedDelete);
  if (!extractedDelete) throw new Error('extractedDelete missing');
  client.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    brokerId: 'demo',
    accountLogin: 777,
    payload: extractedDelete,
  });

  assert.equal(client.getActiveIndicators({ symbol: 'BTCUSD', timeframe: 'M15' }).length, 0);

  // WebView boundary still parses INDICATOR_* confirmations cleanly.
  assert.equal(
    parseChartBridgeMessage(
      JSON.stringify({
        type: 'INDICATOR_SERIES_RENDERED',
        dataContextSig: 'demo::777:BTCUSD:M15',
        indicatorCount: 1,
        paneCount: 2,
        truncatedBars: false,
      }),
    )?.type,
    'INDICATOR_SERIES_RENDERED',
  );
  assert.equal(
    parseChartBridgeMessage(
      JSON.stringify({
        type: 'INDICATOR_REMOVED',
        instanceId: 'ind-rsi-live',
      }),
    )?.type,
    'INDICATOR_REMOVED',
  );
});

test('ChartScreen.native.tsx wires workspaceSyncClient, EventKind=8 subscriber, and WebView synced indicator hooks cleanly', () => {
  const chartNativeSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  const helperSrc = readSource('src/features/chart/chartSyncedIndicators.ts');

  assert.match(chartNativeSrc, /bindWorkspaceTenantFromSession/);
  assert.match(chartNativeSrc, /workspaceSyncClient/);
  assert.match(chartNativeSrc, /BinaryTradeEventSubscriber/);
  assert.match(chartNativeSrc, /DEFAULT_LOCAL_WORKSPACE_ORIGIN/);
  assert.match(chartNativeSrc, /MAX_MOBILE_INDICATOR_BARS/);
  assert.match(chartNativeSrc, /MAX_CHART_BRIDGE_MESSAGE_CHARS/);
  assert.match(chartNativeSrc, /WORKSPACE_EVENT_KIND/);
  assert.match(chartNativeSrc, /buildSyncedIndicatorsBridgePayload/);
  assert.match(chartNativeSrc, /setSyncedIndicators/);
  assert.match(chartNativeSrc, /removeSyncedIndicator/);
  assert.match(chartNativeSrc, /clearSyncedIndicators/);
  assert.match(chartNativeSrc, /INDICATOR_ERROR/);

  // Zero invented colors or React Native imports inside pure evaluator helper.
  assert.doesNotMatch(helperSrc, /react-native/);
  assert.doesNotMatch(helperSrc, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(helperSrc, /\brgba?\s*\(/i);
  assert.doesNotMatch(helperSrc, /@font-face|fontFamily\s*:/);
});

test('ChartWebViewHtml synced indicator bridge avoids hardcoded hex colors and uses currentColor theme fallback', () => {
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const start = htmlSrc.indexOf('function clearSyncedIndicatorBadge()');
  const end = htmlSrc.indexOf('window.setSyncedIndicators = setSyncedIndicators;', start);
  assert.ok(start > 0 && end > start, 'synced indicator bridge section must exist');
  const syncedBridgeSection = htmlSrc.slice(start, end);

  assert.doesNotMatch(syncedBridgeSection, /#[0-9a-fA-F]{3,8}\b/);
  assert.match(syncedBridgeSection, /var defaultColor = lastChartTextColor \|\| barUpColor \|\| 'currentColor';/);
});

test('IndicatorsScreen and IndicatorConfigScreen handle aliases, custom scripts, hydrated inputs/styles, and Volumes dedup', async () => {
  // 1. Route params resolve desktop aliases and preserve custom scriptId without bogus `'ma'`.
  const bbParams = buildIndicatorConfigRouteParams(
    makeIndicator({ instance_id: 'inst-bb-desk', builtin_id: 'bb' }),
  );
  assert.deepEqual(bbParams, { id: 'bollingerBands', instanceId: 'inst-bb-desk' });

  const customParams = buildIndicatorConfigRouteParams(
    makeIndicator({
      instance_id: 'inst-custom-rx5',
      builtin_id: null,
      script_id: 'script-zone-1',
    }),
  );
  assert.deepEqual(customParams, { instanceId: 'inst-custom-rx5', scriptId: 'script-zone-1' });

  // 2. Hydration preserves inputs_json (including aliases & forcedMethod), style_json, levels, and scope_mode.
  const maMeta: IndicatorEditMetaLike = {
    id: 'movingAverage',
    parameters: [
      { key: 'period', default: 13 },
      { key: 'shift', default: 0 },
      { key: 'method', default: 'simple' },
      { key: 'applyTo', default: 'close' },
    ],
    styles: [{ key: 'ma', name: 'Moving Average', color: TEST_PALETTE.accent, width: 1, style: 'solid' }],
  };
  const hydratedMa = buildHydratedIndicatorEditSnapshot(
    maMeta,
    makeIndicator({
      instance_id: 'inst-ema-50',
      builtin_id: 'ema',
      scope_mode: 'symbol_all_tf',
      inputs_json: { period: 50, shift: 2, applyTo: 'typical' },
      style_json: {
        lines: [{ key: 'ma', color: TEST_PALETTE.crypto, width: 3, style: 'dashed' }],
        levels: [{ id: 'lv1', value: 1.25, color: TEST_PALETTE.down, width: 2, style: 'dotted', description: 'Pivot' }],
      },
    }),
    'movingAverage',
    TEST_PALETTE.textSub,
  );
  assert.equal(hydratedMa.values.period, 50);
  assert.equal(hydratedMa.values.shift, 2);
  assert.equal(hydratedMa.values.method, 'exponential');
  assert.equal(hydratedMa.values.applyTo, 'typical');
  assert.equal(hydratedMa.styleLines[0].color, TEST_PALETTE.crypto);
  assert.equal(hydratedMa.styleLines[0].width, 3);
  assert.equal(hydratedMa.styleLines[0].style, 'dashed');
  assert.equal(hydratedMa.levels.length, 1);
  assert.equal(hydratedMa.levels[0].value, 1.25);
  assert.equal(hydratedMa.visualization.allTimeframes, true);

  // 3. Volumes deduplication prevents duplicate `sub-volumes` instances when toggled twice.
  let putCalls = 0;
  const volClient = new WorkspaceSyncClient({
    fetchFn: async (url, init) => {
      if (url.includes('/workspace/indicators/') && init?.method === 'PUT') {
        putCalls += 1;
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            rev: putCalls,
            instance_id: url.split('/').pop(),
            broker_id: 'demo-broker',
            account_login: 12345,
            symbol: body.symbol,
            timeframe: body.timeframe,
            scope_mode: body.scope_mode ?? 'symbol_tf',
            builtin_id: body.builtin_id ?? 'volumes',
            pane_id: body.pane_id ?? 'sub-volumes',
            inputs_json: {},
            style_json: {},
            visible: body.visible ?? true,
            z_order: 0,
            entity_rev: putCalls,
            updated_at: '2026-01-01T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    },
  });
  volClient.setActiveTenant({ brokerId: 'Demo-Broker', accountLogin: 12345 });
  const firstVol = await ensureSingleVolumesIndicatorInstance(volClient, { symbol: 'EURUSD', timeframe: 'H1' });
  const secondVol = await ensureSingleVolumesIndicatorInstance(volClient, { symbol: 'EURUSD', timeframe: 'H1' });
  assert.equal(firstVol.action, 'upserted');
  assert.equal(secondVol.action, 'reused');
  assert.equal(putCalls, 1);
  assert.equal(volClient.getActiveIndicators({ symbol: 'EURUSD', timeframe: 'H1' }).length, 1);

  // 4. Verify UI source wiring matches config hydration, custom scripts, delete button visibility, and volumes dedup.
  const indicatorsSrc = readSource('src/features/chart/IndicatorsScreen.tsx');
  const configSrc = readSource('src/features/chart/IndicatorConfigScreen/IndicatorConfigScreen.tsx');
  assert.match(indicatorsSrc, /buildIndicatorConfigRouteParams/);
  assert.match(indicatorsSrc, /ensureSingleVolumesIndicatorInstance/);
  assert.match(configSrc, /buildHydratedIndicatorEditSnapshot/);
  assert.match(configSrc, /!meta && resolvedScriptId/);
  assert.ok(
    configSrc.indexOf('const deleteFooter =') < configSrc.indexOf('if (!meta && resolvedScriptId)'),
    'deleteFooter must be constructed before custom-script and unknown early returns',
  );
  assert.equal(
    (configSrc.match(/\{deleteFooter\}/g) ?? []).length,
    3,
    'deleteFooter must render across custom script, unknown id, and standard config views',
  );
});

test('evaluates registry-aligned osma, stochastic closeClose, alligator jawsPeriod/jawsShift, and case-insensitive brokerId', () => {
  const candles = makeCandles(80);

  // OsMA honors registry `signalSma` key (producing distinct curves for signalSma=3 vs signalSma=18).
  const osmaShort = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'osma-1', builtin_id: 'osma', inputs_json: { fastEma: 8, slowEma: 21, signalSma: 3 } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  const osmaLong = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'osma-2', builtin_id: 'osma', inputs_json: { fastEma: 8, slowEma: 21, signalSma: 18 } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  assert.notEqual(
    osmaShort[osmaShort.length - 1]?.value,
    osmaLong[osmaLong.length - 1]?.value,
  );

  // Stochastic accepts registry `priceField: 'closeClose'` identically to `'close_close'`.
  const stochCamel = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'stoch-1', builtin_id: 'stochastic', inputs_json: { kPeriod: 5, dPeriod: 3, slowing: 3, priceField: 'closeClose' } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  const stochSnake = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'stoch-2', builtin_id: 'stochastic', inputs_json: { kPeriod: 5, dPeriod: 3, slowing: 3, priceField: 'close_close' } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  assert.deepEqual(stochCamel, stochSnake);

  // Alligator and Gator Oscillator honor registry `jawsPeriod` & `jawsShift` (changing period changes Jaws plot).
  const gatorDefault = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'allig-1', builtin_id: 'alligator', inputs_json: { jawsPeriod: 13, jawsShift: 8, teethPeriod: 8, teethShift: 5, lipsPeriod: 5, lipsShift: 3 } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  const gatorCustom = buildSyncedIndicatorRenderInputs(
    [makeIndicator({ instance_id: 'allig-2', builtin_id: 'alligator', inputs_json: { jawsPeriod: 28, jawsShift: 4, teethPeriod: 8, teethShift: 5, lipsPeriod: 5, lipsShift: 3 } })],
    [],
    candles,
    TEST_PALETTE,
  )[0].plots?.[0]?.data ?? [];
  assert.notEqual(
    gatorDefault[gatorDefault.length - 1]?.value,
    gatorCustom[gatorCustom.length - 1]?.value,
  );

  // Case-insensitive brokerId matching in WorkspaceSyncClient.
  const caseClient = new WorkspaceSyncClient({ baseUrl: DEFAULT_LOCAL_WORKSPACE_ORIGIN });
  const snap = caseClient.setActiveTenant({ brokerId: 'MixedCase-Broker', accountLogin: 444 });
  assert.ok(snap);
  assert.equal(snap?.tenantKey, 'mixedcase-broker:444');
  caseClient.applyIncomingEvent({
    eventKind: WORKSPACE_EVENT_KIND,
    brokerId: 'mixedcase-broker',
    accountLogin: 444,
    payload: {
      kind: 'workspace_delta',
      broker_id: 'mixedcase-broker',
      account_login: 444,
      rev: 1,
      entity_type: 'indicator',
      entity_id: 'ind-case-1',
      op: 'upsert',
      payload: {
        instance_id: 'ind-case-1',
        broker_id: 'mixedcase-broker',
        account_login: 444,
        symbol: 'EURUSD',
        timeframe: 'H1',
        scope_mode: 'symbol_tf',
        builtin_id: 'rsi',
        pane_id: 'sub-rsi',
        inputs_json: { period: 14 },
        style_json: {},
        visible: true,
        z_order: 1,
        entity_rev: 1,
        updated_at: '2026-01-01T00:00:00Z',
      },
    },
  });
  assert.equal(caseClient.getActiveIndicators({ symbol: 'EURUSD', timeframe: 'H1' }).length, 1);
});
