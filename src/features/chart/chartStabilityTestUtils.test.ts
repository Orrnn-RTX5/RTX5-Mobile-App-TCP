// =============================================================================
// FILE: chartStabilityTestUtils.test.ts
//
// Tests for the shared chart test helpers in testing/chartStabilityTestUtils.ts. Other chart tests
// rely on these helpers (candle builders, candle series checks, a fake history server, a fake live
// price stream, and a tool that cuts one function out of source text), so the helpers themselves
// must work correctly. How it checks: it runs each helper with small inputs and checks the result,
// and runs the function cutter on the real chart WebView script.
// =============================================================================

// Test tools, file helpers and the helpers under test.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  MockRestHistoryProvider,
  MockWebSocketQuoteStream,
  assertNoDuplicateCandleTimes,
  assertValidCandleSeries,
  extractFunctionBody,
  makeCandle,
  makeBackendLiveCandle,
  makeTrustedHistoryCandle,
} from './testing/chartStabilityTestUtils';

// Helper: read the chart WebView script as text. It looks in two places, so the test also works
// when started from the parent folder.
const readChartWebViewHtmlSource = (): string => {
  const candidates = [
    resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
    resolve(process.cwd(), 'rtx5-app/src/features/chart/rendering/ChartWebViewHtml.ts'),
  ];

  const filePath = candidates.find((candidate) => existsSync(candidate));
  assert.ok(filePath, 'ChartWebViewHtml.ts was not found from the test working directory');

  return readFileSync(filePath, 'utf8');
};

// The series check fails when two candles have the same time.
test('stability helpers: validate candle series rejects duplicate candle times', () => {
  assert.throws(
    () => assertNoDuplicateCandleTimes([makeCandle(60), makeCandle(60)], 'test series'),
    /duplicate candle time 60/,
  );
});

// The series check fails when a candle's prices are impossible (here the open is above the high).
test('stability helpers: validate candle series rejects invalid OHLC', () => {
  assert.throws(
    () => assertValidCandleSeries([makeCandle(60, { open: 1.2, high: 1.1, low: 1, close: 1.15 })]),
    /invalid OHLC/,
  );
});

// A history candle is marked as coming from the REST history API and closed; a live candle is
// marked as coming from the live stream and still open. Both keep the server's timeframe.
test('stability helpers: trusted history and backend live builders keep provenance explicit', () => {
  const history = makeTrustedHistoryCandle(60, { close: 1.2, serverTimeframe: 'M5' });
  const live = makeBackendLiveCandle(120, { close: 1.3, serverTimeframe: 'M1' });

  assert.equal(history.source, 'rest');
  assert.equal(history.closed, true);
  assert.equal(history.serverTimeframe, 'M5');
  assert.equal(live.source, 'live_candle');
  assert.equal(live.closed, false);
  assert.equal(live.serverTimeframe, 'M1');
});

// The fake history server answers in the order the test queued: first an "offline" failure, then
// two candles. It also records every request it got.
test('mock REST history provider serves queued history and failures in order', async () => {
  const provider = new MockRestHistoryProvider()
    .queueFailure('offline')
    .queueHistory([makeCandle(60), makeCandle(120)]);

  await assert.rejects(
    () => provider.fetchHistory({ symbol: 'EURUSD', timeframe: 'M1' }),
    /offline/,
  );

  const history = await provider.fetchHistory({ symbol: 'EURUSD', timeframe: 'M1', limit: 2 });

  assert.deepEqual(history.map((candle) => candle.time), [60, 120]);
  assert.equal(provider.requests.length, 2);
  assert.deepEqual(provider.requests[1], { symbol: 'EURUSD', timeframe: 'M1', limit: 2 });
});

// The fake live price stream sends each price only to listeners of that exact symbol, sends
// nothing while disconnected, and nothing after a listener unsubscribes.
test('mock WebSocket quote stream isolates symbols and pauses while disconnected', () => {
  const stream = new MockWebSocketQuoteStream();
  const eurusdTicks: number[] = [];
  const gbpusdTicks: number[] = [];

  const unsubscribeEurUsd = stream.subscribe('EURUSDm', (tick) => eurusdTicks.push(tick.timestamp));
  stream.subscribe('GBPUSD', (tick) => gbpusdTicks.push(tick.timestamp));

  // A price for "EURUSD" reaches nobody (the listener is on "EURUSDm"). The return value is the
  // number of listeners reached.
  assert.equal(stream.emit({ symbol: 'EURUSD', bid: 1.1, ask: 1.1001, timestamp: 99 }), 0);
  assert.deepEqual(eurusdTicks, []);

  assert.equal(stream.emit({ symbol: 'EURUSDm', bid: 1.1, ask: 1.1001, timestamp: 100 }), 1);
  assert.deepEqual(eurusdTicks, [100]);
  assert.deepEqual(gbpusdTicks, []);

  // While disconnected nothing is delivered; after reconnecting and unsubscribing, still nothing.
  stream.disconnect();
  assert.equal(stream.emit({ symbol: 'EURUSDm', bid: 1.2, ask: 1.2001, timestamp: 101 }), 0);
  stream.reconnect();
  unsubscribeEurUsd();

  assert.equal(stream.emit({ symbol: 'EURUSDm', bid: 1.3, ask: 1.3001, timestamp: 102 }), 0);
  assert.deepEqual(eurusdTicks, [100]);
});

// The function cutter finds the data loading function in the real WebView script, and its body
// contains the expected calls.
test('WebView source helper extracts bridge functions from the real WebView source', () => {
  const source = readChartWebViewHtmlSource();
  const updateChartDataBody = extractFunctionBody(source, 'updateChartData');

  assert.match(updateChartDataBody, /series\.setData\(mapped\)/);
  assert.match(updateChartDataBody, /applyOverlayPayload\(_overlayPayload\)/);
});
