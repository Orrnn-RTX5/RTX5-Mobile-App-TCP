// =============================================================================
// FILE: chart-timeframe-switch-presentation.test.ts
//
// Rules for a cached timeframe switch inside the chart page (ChartWebViewHtml.ts):
// - Same account and symbol, other timeframe (for example M1 to M5): positions, orders, SL/TP and
//   the live price stay on screen, because they are prices and true on every timeframe. Only the
//   parts tied to bar times (trade markers, trade-history arrows) and the drawings go until the
//   app sends the new timeframe's set.
// - Another account or symbol: every decoration of the outgoing chart is removed first, as before.
// - When overlay lines are drawn again after new data, the old lines are taken off the series
//   first. Lightweight Charts keeps price lines through setData, so only forgetting them left
//   untracked copies (a ghost line stayed after its position closed or its SL/TP moved).
// - The background timeframe preload stores a context in the snapshot cache without showing it.
// =============================================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { extractFunctionBody } from '../support/chartSourceTestUtils';

const sourcePath = [
  resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
  resolve(process.cwd(), 'rtx5-app/src/features/chart/rendering/ChartWebViewHtml.ts'),
].find((candidate) => existsSync(candidate));

assert.ok(sourcePath, 'ChartWebViewHtml.ts was not found from the test working directory');
const source = readFileSync(sourcePath, 'utf8');

type AppliedPaint = { data: unknown; options: Record<string, unknown> };

// Runs the real activateCachedChartContext body with stand-ins that record what it does.
const buildActivation = (chartOnScreen: string) => {
  const events: string[] = [];
  const applied: AppliedPaint[] = [];
  const replies: boolean[] = [];
  const snapshot = {
    data: [{ time: 300, open: 1, high: 2, low: 0.5, close: 1.5 }],
    displayDecimals: 2,
  };

  const activate = new Function('events', 'applied', 'replies', 'snapshot', 'chartOnScreen', `
    var series = {}, _pendingInit = false, seriesType = 'candles', lastDisplayDecimals = 2;
    var lastInitDataContextSig = chartOnScreen;
    function rememberCachedChartContextSnapshot() { return true; }
    function readCachedChartContextSnapshot() { return snapshot; }
    function chartContextSymbolScope(dataContextSig) {${extractFunctionBody(source, 'chartContextSymbolScope')}}
    function clearChartTimeframePresentationForActivation() { events.push('keep-symbol'); }
    function clearChartContextPresentationForActivation() { events.push('clear-all'); }
    function setDisplayDecimals() { events.push('precision'); }
    function updateChartData(data, options) {
      events.push('paint');
      applied.push({ data: data, options: options });
      return true;
    }
    function postChartContextActivated(id, context, token, hit) { events.push('ack'); replies.push(hit); }
    return function(dataContextSig, paintToken, displayDecimals, requestId, preparedData) {${
      extractFunctionBody(source, 'activateCachedChartContext')
    }};
  `)(events, applied, replies, snapshot, chartOnScreen) as (
    dataContextSig: string,
    paintToken: string,
    displayDecimals: number,
    requestId: number,
    preparedData: unknown,
  ) => boolean;

  return { activate, events, applied, replies };
};

test('a cached timeframe change on the same account and symbol keeps the price lines', () => {
  const harness = buildActivation('acct-1:XAUUSD:M1');
  assert.equal(harness.activate('acct-1:XAUUSD:M5', 'acct-1:XAUUSD:M5:3', 2, 3, null), true);
  assert.deepEqual(harness.events, ['keep-symbol', 'precision', 'paint', 'ack']);
  assert.deepEqual(harness.replies, [true]);

  // The kept lines are drawn again right after setData, on the new price scale.
  assert.equal(harness.applied[0].options.suppressContextOverlayRebuild, false);
  assert.equal(harness.applied[0].options.resetVisibleRange, true);
  assert.equal(harness.applied[0].options.dataContextSig, 'acct-1:XAUUSD:M5');
});

test('another symbol, another account or an unknown chart still clears everything first', () => {
  for (const [onScreen, target] of [
    ['acct-1:XAUUSD:M1', 'acct-1:EURUSD:M1'],
    ['acct-1:XAUUSD:M1', 'acct-1:EURUSD:M5'],
    ['acct-1:XAUUSD:M1', 'acct-2:XAUUSD:M5'],
    ['', 'acct-1:XAUUSD:M5'],
  ]) {
    const harness = buildActivation(onScreen);
    assert.equal(harness.activate(target, `${target}:4`, 2, 4, null), true, `${onScreen} -> ${target}`);
    assert.deepEqual(harness.events, ['clear-all', 'precision', 'paint', 'ack'], `${onScreen} -> ${target}`);
    assert.equal(
      harness.applied[0].options.suppressContextOverlayRebuild,
      true,
      `${onScreen} -> ${target}: the outgoing overlays must not be drawn on the new chart`,
    );
  }
});

test('the account and symbol scope is everything before the timeframe', () => {
  const scope = new Function(
    'dataContextSig',
    extractFunctionBody(source, 'chartContextSymbolScope'),
  ) as (dataContextSig: unknown) => string;

  assert.equal(scope('acct-1:XAUUSD:M5'), 'acct-1:XAUUSD');

  // Account keys can contain ':' themselves; the timeframe is always the last part.
  assert.equal(scope('broker:yo4x:200025:XAUUSD:H1'), 'broker:yo4x:200025:XAUUSD');
  assert.equal(scope('M5'), '');
  assert.equal(scope(''), '');
  assert.equal(scope(undefined), '');
});

test('a timeframe-only clear keeps price lines, live price, and cross-TF drawings while dropping bar-time marks', () => {
  const body = extractFunctionBody(source, 'clearChartTimeframePresentationForActivation');

  // Positions, orders, the live Bid line, and persisted cross-TF drawings are preserved here.
  assert.doesNotMatch(body, /lastLivePrice|lastBidPrice|lastAskPrice|clearMarketPriceLineRefs\(|clearOverlayPriceLines\(|marketPriceLinesVisible|setSerializedDrawings\(\[\]\)/);
  const run = new Function('state', `
    var volumeSeries = null;
    var frozenCandleCountdownRemainingSeconds = 42;
    var pendingHorizontalOverlayApply = true;
    var pendingVerticalOverlayApply = true;
    var verticalGestureDomWorkPending = true;
    var _overlayPayload = state.payload;
    var window = {
      _drawingManager: {
        setSerializedDrawings: function (drawings) { state.drawings = drawings; },
        _stopAllTools: function () { state.toolsStopped = true; }
      }
    };
    function clearOverlayMarkers() { state.markersCleared = true; }
    (function () {${body}})();
    state.payload = _overlayPayload;
    state.countdown = frozenCandleCountdownRemainingSeconds;
    state.pending = [pendingHorizontalOverlayApply, pendingVerticalOverlayApply, verticalGestureDomWorkPending];
    return state;
  `) as (state: Record<string, unknown>) => Record<string, any>;

  const priceLines = [{ id: 'open-1', price: 3951 }, { id: 'level-1', price: 3956 }];
  const result = run({
    payload: { priceLines, markers: [{ time: 60 }], tradeHistorySegments: [{ id: 'deal-1' }] },
    drawings: ['existing cross-tf drawing'],
  });

  assert.deepEqual(result.payload, { priceLines, markers: [], tradeHistorySegments: [] });
  assert.equal(result.markersCleared, true);
  assert.deepEqual(result.drawings, ['existing cross-tf drawing']);
  assert.equal(result.toolsStopped, true);
  assert.equal(result.countdown, null);
  assert.deepEqual(result.pending, [false, false, false]);

  // No overlay payload yet: nothing to keep.
  assert.deepEqual(run({ payload: null }).payload, { priceLines: [], markers: [], tradeHistorySegments: [] });
});

test('overlay lines are taken off the series before new data draws them again', () => {
  assert.match(
    extractFunctionBody(source, 'updateChartData'),
    /series\.setData\(mapped\);[\s\S]*series\.removePriceLine\(_positionLinesArr\[staleLineIndex\]\)[\s\S]*_positionLinesArr = \[\];[\s\S]*if \(!suppressContextOverlayRebuild && _overlayPayload\) \{\s*applyOverlayPayload\(_overlayPayload\);/,
    'a full data replacement must not leave the previous trade lines on the series',
  );

  assert.match(
    extractFunctionBody(source, 'recoverChartSurface'),
    /series\.removePriceLine\(_positionLinesArr\[recoveredLineIndex\]\)[\s\S]*_positionLinesArr = \[\];[\s\S]*applyOverlayPayload\(_overlayPayload\);/,
    'a surface recovery on the same series must not leave the previous trade lines on it',
  );

  assert.doesNotMatch(source, /setData natively obliterates/, 'setData keeps price lines in Lightweight Charts 5');
});

test('the background preload stores a context without showing it, never the one on screen', () => {
  const body = extractFunctionBody(source, 'cacheChartContextSnapshot');
  assert.doesNotMatch(body, /updateChartData\(|series\.setData\(|postChartContextActivated\(/);
  const build = (pendingInit: boolean) => {
    const stored: unknown[][] = [];
    const store = new Function('stored', 'pendingInit', `
      var series = {}, _pendingInit = pendingInit, seriesType = 'candles';
      var lastInitDataContextSig = 'acct-1:XAUUSD:M1';
      function rememberCachedChartContextSnapshot(sig, type, data, decimals) {
        stored.push([sig, type, data.length, decimals]);
        return true;
      }
      return function (dataContextSig, displayDecimals, preparedData) {${body}};
    `)(stored, pendingInit) as (sig: unknown, decimals: number, data: unknown) => boolean;

    return { store, stored };
  };

  const bars = [{ time: 300, open: 1, high: 2, low: 0.5, close: 1.5 }];
  const ready = build(false);
  assert.equal(ready.store('acct-1:XAUUSD:M5', 2, bars), true);
  assert.equal(ready.store('acct-1:XAUUSD:M1', 2, bars), false, 'the context on screen follows the live chart');
  assert.equal(ready.store('acct-1:XAUUSD:H1', 2, []), false);
  assert.equal(ready.store('', 2, bars), false);
  assert.deepEqual(ready.stored, [['acct-1:XAUUSD:M5', 'candles', 1, 2]]);
  assert.equal(build(true).store('acct-1:XAUUSD:M5', 2, bars), false, 'not while the chart is still starting');
  assert.match(source, /window\.cacheChartContextSnapshot = cacheChartContextSnapshot;/);
});
