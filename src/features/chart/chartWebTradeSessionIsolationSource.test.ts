// =============================================================================
// FILE: chartWebTradeSessionIsolationSource.test.ts
//
// Tests that the web version of the chart never shows a trade result from an older login. If the
// user switches broker or account while a trade is still being sent, the late answer belongs to
// the old session (an older "broker epoch") and must not show on the new one.
//
// How it checks: it reads the web chart screen and two trade receipt files as plain text and
// searches for the code that captures the session and that cancels an old result.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The web chart screen and the two shared receipt files, each read once as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.web.tsx'),
  'utf8',
);

const marketTradeReceiptsSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/useMarketTradeReceipts.ts'),
  'utf8',
);

const marketTradeReceiptCallbacksSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/marketTradeReceiptCallbacks.ts'),
  'utf8',
);

// Rule: when a trade button is pressed, the code saves which broker session it belongs to, stops
// if the trading account changed, and ties the receipt to that session. When the result comes back
// for a session that is no longer current, the receipt is marked cancelled.
test('web chart trade callbacks cannot render a prior broker epoch result', () => {
  // Cut out the trade buttons part of the web chart screen.
  const start = source.indexOf('const LiveTradeButtons');
  const end = source.indexOf('const ChartToolbar', start);
  const buttons = source.slice(start, end);

  // The press saves the current session, compares the account, and creates the receipt for that
  // session only.
  assert.match(buttons, /const actionProvenance = captureActiveBrokerSessionProvenance\(\)/);
  assert.match(buttons, /String\(tradingLogin\) !== actionProvenance\.identity\.accountLogin/);
  assert.match(
    buttons,
    /createTradeReceipt\(\{ symbol, side: action\.side, volume: Number\(lotSize\) \}, actionProvenance\.cacheNamespace\)/,
  );

  // The receipt hook checks if the session is still current, and the callback marks a result from
  // an old session as cancelled instead of showing it.
  assert.match(
    marketTradeReceiptsSource,
    /\(\) => isMarketOrderFeedbackCurrent\(namespace\)/,
  );

  assert.match(
    marketTradeReceiptCallbacksSource,
    /status: isCurrent\(\) \? status : 'cancelled'/,
  );
});
