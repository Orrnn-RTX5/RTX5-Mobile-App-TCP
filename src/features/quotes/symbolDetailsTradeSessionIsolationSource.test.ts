// =============================================================================
// FILE: symbolDetailsTradeSessionIsolationSource.test.ts
//
// What this test file protects:
// That an order sent from the symbol details screen stays tied to the login session it was sent
// from. If the user switches broker or account before the answer comes back, the old answer must
// not show as a result for the new account.
//
// How it checks: it reads the symbol details screen and two trade receipt helper files as text and
// checks for the expected code pieces.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read the three source files as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx'),
  'utf8',
);

const receiptsHookSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/useMarketTradeReceipts.ts'),
  'utf8',
);

const receiptCallbacksSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/marketTradeReceiptCallbacks.ts'),
  'utf8',
);

// The trade handler records the session when the tap happens, refuses if the account changed, and
// passes the session to the receipt. A receipt whose session is no longer current shows as
// "cancelled".
test('symbol-details order callbacks are bound to their originating broker epoch', () => {
  // Cut out the trade handler's code (up to the screen's return statement).
  const start = source.indexOf('const handleTrade');
  const end = source.indexOf('\n  return (', start);
  const handler = source.slice(start, end);

  assert.match(handler, /const actionProvenance = captureActiveBrokerSessionProvenance\(\)/);
  assert.match(handler, /String\(tradingLogin\) !== actionProvenance\.identity\.accountLogin/);
  assert.match(
    handler,
    /createTradeReceipt\(\{ symbol, side, volume: resolvedVolume \}, actionProvenance\.cacheNamespace\)/,
  );

  assert.match(
    receiptsHookSource,
    /\(\) => isMarketOrderFeedbackCurrent\(namespace\)/,
  );

  assert.match(
    receiptCallbacksSource,
    /status: isCurrent\(\) \? status : 'cancelled'/,
  );
});
