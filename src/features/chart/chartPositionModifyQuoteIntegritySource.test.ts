// =============================================================================
// FILE: chartPositionModifyQuoteIntegritySource.test.ts
//
// Source check for changing the SL/TP (stop loss / take profit) of an open position from the
// native Chart screen. The change must use a healthy live quote (bid = sell price, ask = buy
// price) and must belong to the broker session and account that started it. How it checks: it
// reads ChartScreen.native.tsx as text, cuts out the shared SL/TP commit callback, and searches it
// for required and forbidden code.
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

// The SL/TP commit checks the quote, the session and the account before sending.
test('native chart position SL/TP modification is live-quote and owner-provenance guarded', () => {
  // Cut out the commit callback; both ends must be found.
  const start = source.indexOf('const commitChartPositionStopLevels = useCallback');
  const end = source.indexOf('const commitChartTradeSheetStopsForPosition', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const body = source.slice(start, end);

  // It checks the quote is usable now and shows a block message if not.
  assert.match(body, /resolveSessionQuoteActionAvailability\(chartLiveQuote, Date\.now\(\)\)/);
  assert.match(body, /quoteActionBlockMessage\(quoteAvailability\)/);

  // It remembers the session when it starts and checks it is still the same later.
  assert.match(body, /captureModifyPositionSessionKey\(\)/);
  assert.match(body, /isModifyPositionSessionKeyCurrent\(modifySessionKey\)/);

  // A buy is checked against the bid and a sell against the ask (the price each would close at).
  assert.match(body, /position\.side === 'buy'[\s\S]*quoteAvailability\.bid[\s\S]*quoteAvailability\.ask/);

  // If the account changed or the session is no longer current, it stops.
  assert.match(
    body,
    /String\(accountLogin\) !== sessionCapture\.session\.accountLogin[\s\S]*!isModifySessionCurrent\(\)/,
  );

  // The request goes through the shared modify function with the exact ticket and account.
  assert.match(
    body,
    /submitModifyPosition\(\{[\s\S]*ticket: position\.id,[\s\S]*accountLogin: sessionCapture\.session\.accountLogin/,
  );

  // No direct API call, no local "pretend it changed" patch, no request cancelling, and no direct
  // use of the stored access token.
  assert.doesNotMatch(body, /positionsApi\.modifyPosition|applyLocalStopPatch|AbortController/);
  assert.doesNotMatch(body, /accountDetails\?\.credentials\?\.accessToken/);
});
