// =============================================================================
// FILE: chartReadyContext.test.ts
//
// Tests the rules that decide if a "chart ready" or "data painted" message from the chart WebView
// can be trusted (chartReadyContext.ts). The chart is drawn inside a WebView (a small built-in
// browser). When the app sends candles, the WebView answers "ready" (first draw done) or "painted"
// (an update was drawn). If the user switches symbol quickly, an old answer can arrive late.
// Accepting it would make the app think the new chart is ready while the screen still shows the
// old one.
//
// Each answer carries: an init signature (with a selection number called the "epoch" that grows on
// every symbol or timeframe switch), the look of the chart (config signature, for example candles
// + grid + dark theme), and the data context (symbol + timeframe).
//
// How it checks: it runs the real functions with sample answers and compares the result.
// =============================================================================

// Test tools and the functions under test.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildChartInitSignature,
  readChartInitContextEpoch,
  shouldAcceptChartDataPaint,
  shouldAcceptChartReady,
} from './chartReadyContext';

// The chart the user is looking at now: XAUUSD (gold) on M1, dark candle look, selection number 4.
const CURRENT_XAUUSD_M1 = {
  configSig: 'candles-grid-dark',
  dataContextSig: 'XAUUSD-M1',
  dataContextEpoch: 4,
};

// The selection number is put at the start of the init signature and can be read back. An old
// style signature without it gives -1, which means "unknown".
test('round-trips the selection epoch through the echoed init signature', () => {
  const signature = buildChartInitSignature(4, 'XAUUSD-M1:candles-grid-dark:snapshot');
  assert.equal(signature, 'context-epoch=4|XAUUSD-M1:candles-grid-dark:snapshot');
  assert.equal(readChartInitContextEpoch(signature), 4);
  assert.equal(readChartInitContextEpoch('legacy-signature'), -1);
});

// An answer for an older candle snapshot is still accepted when the symbol, look and selection
// number all match. The app then sends the newest candles right after.
test('accepts an older candle snapshot acknowledgement for the active XAUUSD context', () => {
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: buildChartInitSignature(4, 'candles-grid-dark:older-xauusd-snapshot'),
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    true,
  );
});

// A late answer for GBPUSD (the symbol before the switch) is rejected.
test('rejects a delayed acknowledgement from the previously selected symbol', () => {
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: buildChartInitSignature(4, 'candles-grid-dark:gbpusd-snapshot'),
        configSig: 'candles-grid-dark',
        dataContextSig: 'GBPUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    false,
  );
});

// Rejected: an empty signature, an old style signature with no selection number, and an answer for
// a different chart look (for example a light theme shell after the user picked dark).
test('rejects missing init identity or a stale visual shell', () => {
  // Case 1: the answer has an empty init signature.
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: '',
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    false,
  );

  // Case 2: an old style signature with no selection number.
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: 'legacy-xauusd-snapshot',
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    false,
  );

  // Case 3: the answer is for a different chart look.
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: buildChartInitSignature(4, 'light-shell:xauusd-snapshot'),
        configSig: 'light-shell',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    false,
  );
});

// Even if the answer matches the current chart, it is rejected when the app has already sent a
// newer request for another symbol (BTCUSD). The answer must match both the chart on screen and
// the last request sent.
test('rejects an acknowledgement that no longer owns the latest dispatched context', () => {
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: buildChartInitSignature(4, 'candles-grid-dark:xauusd-snapshot'),
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,

      // The last request sent was for BTCUSD.
      {
        configSig: 'candles-grid-dark',
        dataContextSig: 'BTCUSD-M1',
        dataContextEpoch: 4,
      },
    ),
    false,
  );
});

// The user goes from XAUUSD to another symbol and back to XAUUSD. A late answer from the first
// XAUUSD visit (selection 1) must not count for the second visit (selection 4), even though the
// symbol is the same. Also rejected when the last request sent has a different selection number.
test('rejects a delayed A1 acknowledgement after a rapid A to B to A2 switch', () => {
  // Case 1: the late answer carries selection 1 while the screen is at selection 4.
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: 'context-epoch=1|XAUUSD-M1:older-snapshot',
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      CURRENT_XAUUSD_M1,
    ),
    false,
  );

  // Case 2: the answer matches the screen, but the last request sent has selection 3.
  assert.equal(
    shouldAcceptChartReady(
      {
        initSignature: buildChartInitSignature(4, 'XAUUSD-M1:current-snapshot'),
        configSig: 'candles-grid-dark',
        dataContextSig: 'XAUUSD-M1',
      },
      CURRENT_XAUUSD_M1,
      {
        ...CURRENT_XAUUSD_M1,
        dataContextEpoch: 3,
      },
    ),
    false,
  );
});

// For "painted" answers, only the token of the newest update is accepted. An older token (7
// instead of 8) or a token for another symbol is rejected.
test('accepts only the latest data-paint token for the selected XAUUSD context', () => {
  // The update the app is waiting for: token 8 for XAUUSD on M1.
  const pending = {
    paintToken: 'XAUUSD-M1:8',
    dataContextSig: 'XAUUSD-M1',
  };

  // The newest token is accepted.
  assert.equal(
    shouldAcceptChartDataPaint(pending, pending, 'XAUUSD-M1'),
    true,
  );

  // An older token for the same symbol is rejected.
  assert.equal(
    shouldAcceptChartDataPaint(
      {
        paintToken: 'XAUUSD-M1:7',
        dataContextSig: 'XAUUSD-M1',
      },
      pending,
      'XAUUSD-M1',
    ),
    false,
  );

  // A token for another symbol is rejected.
  assert.equal(
    shouldAcceptChartDataPaint(
      {
        paintToken: 'GBPUSD-M1:8',
        dataContextSig: 'GBPUSD-M1',
      },
      pending,
      'XAUUSD-M1',
    ),
    false,
  );
});
