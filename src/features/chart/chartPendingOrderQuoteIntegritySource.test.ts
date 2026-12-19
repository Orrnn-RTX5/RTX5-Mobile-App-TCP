// =============================================================================
// FILE: chartPendingOrderQuoteIntegritySource.test.ts
//
// Source checks for pending orders placed from the native Chart screen. A pending order waits
// until the price reaches a chosen level. These checks make sure the chart only uses a healthy
// live quote (bid = sell price, ask = buy price) and the current broker session. How it checks: it
// reads ChartScreen.native.tsx as text, cuts out two functions (the default price resolver and the
// "place pending order" handler) and searches them for required and forbidden code. Rules
// protected here:
// - default draft prices come only from a fresh, allowed quote and respect the broker's minimum
//   distance from the price; no fallback to old candle prices;
// - just before sending, the quote is checked again and a block message is shown if needed;
// - if the user switched broker or account while the order was being sent, the late answer is
//   ignored.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The native Chart screen source as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
  'utf8',
);

// The default prices for a new pending order come only from a healthy bid/ask.
test('native chart draft defaults require healthy Bid/Ask and broker minimum distance', () => {
  // Cut out the default price function up to its closing `useCallback(...)` delimiter.
  const start = source.indexOf('const resolveDefaultPendingPrice');
  assert.notEqual(start, -1, 'resolveDefaultPendingPrice must exist in ChartScreen.native.tsx');
  const endMatch = source.slice(start).match(/\r?\n  \);/);
  assert.ok(endMatch?.index !== undefined, 'resolveDefaultPendingPrice closing delimiter must exist');
  const resolver = source.slice(start, start + endMatch.index + endMatch[0].length);

  // It checks the quote is allowed (fresh and valid) and returns 0 (no default) if not. Only then
  // it reads the bid and ask, and passes the broker's stops level (minimum distance between the
  // price and an order level) to the default price helper.
  assert.match(
    resolver,
    /resolveSessionQuoteActionAvailability\(chartLiveQuote, Date\.now\(\)\)/,
  );

  assert.match(resolver, /if \(!currentQuoteAvailability\.allowed\) \{\s*return 0;/);
  assert.match(resolver, /const \{ bid, ask \} = currentQuoteAvailability/);
  assert.match(resolver, /defaultPendingPrice\(/);
  assert.match(resolver, /stopsLevel: chartInstrumentMeta\?\.stopsLevel/);

  // It does not use the visible chart middle here.
  assert.doesNotMatch(resolver, /resolveVisiblePendingEntryPrice\(/);

  // The health check comes before reading the bid and ask.
  assert.ok(
    resolver.indexOf('if (!currentQuoteAvailability.allowed)')
      < resolver.indexOf('const { bid, ask }'),
    'quote-based defaults still require a healthy session quote',
  );

  // No fallback to the last candle close or other stored prices.
  assert.doesNotMatch(resolver, /latestChartClose|chartBid|chartAsk|fallback/);
  assert.doesNotMatch(source, /chartTradePrice \|\| chartBid/);
});

// Right before sending, the handler checks the quote again, shows a message when trading is
// blocked, and sends the checked bid and ask with the order.
test('native chart pending-order submission rechecks the active session quote and health', () => {
  // Cut out the "place pending order" handler.
  const start = source.indexOf('const handleSubmitPendingTradeFromSheet');
  const end = source.indexOf('const handleToggleChartTradeSheetMode', start);
  const handler = source.slice(start, end);

  assert.match(
    handler,
    /resolveSessionQuoteActionAvailability\(chartLiveQuote, Date\.now\(\)\)/,
  );

  assert.match(handler, /if \(!currentQuoteAvailability\.allowed\)/);
  assert.match(handler, /quoteActionBlockMessage\(currentQuoteAvailability\)/);
  assert.match(handler, /bid: currentQuoteAvailability\.bid/);
  assert.match(handler, /ask: currentQuoteAvailability\.ask/);

  // The check happens before the order is sent to the server.
  assert.ok(
    handler.indexOf('if (!currentQuoteAvailability.allowed)')
      < handler.indexOf('ordersApi.placePendingOrder(payload)'),
  );

  // The pending order button is also disabled while the quote is not allowed.
  assert.match(source, /\|\| !chartPendingQuoteAvailability\.allowed/);
});

// The handler remembers the broker session (an "epoch") when sending starts. If the session or the
// trading account changed by the time the server answers, the answer is ignored, so it cannot show
// up on the wrong account.
test('native chart pending-order completions are bound to the captured broker epoch', () => {
  const start = source.indexOf('const handleSubmitPendingTradeFromSheet');
  const end = source.indexOf('const handleToggleChartTradeSheetMode', start);
  const handler = source.slice(start, end);

  // The session is captured, and its origin ("provenance") is used to check it is still current.
  assert.match(handler, /const pendingOrderSessionCapture = captureActiveBrokerSession\(\)/);
  assert.match(
    handler,
    /const pendingOrderSessionProvenance = getActiveBrokerSessionProvenance\([\s\S]*?pendingOrderSessionCapture\.session/,
  );

  assert.match(handler, /isActiveBrokerSessionProvenanceCurrent\(pendingOrderSessionProvenance\)/);

  // The trading login must still match the captured account.
  assert.match(
    handler,
    /String\(tradingLogin\) !== pendingOrderSessionCapture\.session\.accountLogin/,
  );

  // After the answer, and also after an error, nothing happens if the session changed. The result
  // is reported before the background refreshes start.
  assert.match(handler, /const data = await request;\s*(?:\/\/[^\n]*\n\s*)*if \(!isPendingOrderSessionCurrent\(\)\) return;/);
  assert.ok(handler.indexOf('reportPendingResult({', handler.indexOf('const pendingOrderEvidence')) < handler.indexOf('void Promise.allSettled('));
  assert.match(handler, /catch \(error: any\) \{\s*if \(!isPendingOrderSessionCurrent\(\)\) return;/);

  // At the end the submit lock is released, a receipt from an old session is closed, and the
  // "sending" state is cleared.
  assert.match(handler, /finally \{\s*chartPendingSubmitLockRef\.current = false;\s*if \(!isPendingOrderSessionCurrent\(\)\) chartTradeReceiptStackController\.dismiss\(receipt\.queueId\);\s*setChartPendingOrderSubmitting\(false\);/);
});
