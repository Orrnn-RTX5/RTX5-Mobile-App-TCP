/**
 * ============================================================================
 * TEST FILE: quoteSocketFailurePolicy.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the rules the live price socket follows when something goes
 *   wrong (see the file with the same name, without ".test"):
 *     - every close of the socket is a normal network problem that is
 *       retried, whatever the close code or the error text says;
 *     - silence first greys the prices (after 8 s), and only a long silence
 *       (60 s) asks for a market check before a reconnect;
 *     - the market check says "open" when any symbol is open or when the
 *       status is unknown, and "closed" only when every matching symbol is
 *       clearly closed.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The two time limits and the three rules under test.
import {
  QUOTE_WS_SILENT_RECONNECT_MS,
  QUOTE_WS_SILENT_STALE_MS,
  classifyQuoteSocketClose,
  decideQuoteSocketSilenceAction,
  isMarketOpenForSymbols,
} from './quoteSocketFailurePolicy';

// RULE: close codes that once meant "login problem" are now plain network
// closes on the feed, both after the socket opened and before.
test('former auth close codes are ordinary retryable transport closes on /ws/feed', () => {
  // Contract v3: no auth, no 401, no special close codes on the quote feed.
  // Try normal codes and the old login codes.
  for (const code of [1000, 1006, 1008, 1011, 4001, 4401, 4403]) {
    // The socket had opened: still a network close.
    assert.equal(classifyQuoteSocketClose({ code, reason: '', didOpen: true }), 'transport');

    // The socket never opened: still a network close.
    assert.equal(classifyQuoteSocketClose({ code, reason: '', didOpen: false }), 'transport');
  }
});

// RULE: when the server refuses the connection before it opens (not allowed,
// forbidden, or busy while it restarts), the socket still just retries later.
test('pre-open HTTP rejections (401, 403, 503 restart) retry with backoff instead of latching', () => {
  // Three error texts that a phone can report for a refused connection.
  for (const reason of [
    "Expected HTTP 101 response but was '401 Unauthorized'",
    'WebSocket upgrade failed with HTTP 403 Forbidden',
    "Expected HTTP 101 response but was '503 Service Unavailable'",
  ]) {
    // Each one is a network close, so the socket keeps trying.
    assert.equal(classifyQuoteSocketClose({ code: 1006, reason, didOpen: false }), 'transport');
  }
});

// RULE: up to 8 s of silence does nothing, more than 8 s greys the prices,
// and 60 s or more asks for a market check (then maybe a reconnect).
test('silence marks prices stale after 8 s and asks for a market check only after 60 s', () => {
  // The two limits have the agreed values.
  assert.equal(QUOTE_WS_SILENT_STALE_MS, 8_000);
  assert.equal(QUOTE_WS_SILENT_RECONNECT_MS, 60_000);

  // No silence, and exactly 8 s: nothing to do.
  assert.equal(decideQuoteSocketSilenceAction(0), 'none');
  assert.equal(decideQuoteSocketSilenceAction(8_000), 'none');

  // Just over 8 s, and just under 60 s: grey the prices only.
  assert.equal(decideQuoteSocketSilenceAction(8_001), 'mark_stale');
  assert.equal(decideQuoteSocketSilenceAction(59_999), 'mark_stale');

  // Exactly 60 s: check the market.
  assert.equal(decideQuoteSocketSilenceAction(60_000), 'check_market_then_reconnect');

  // A broken number: nothing to do.
  assert.equal(decideQuoteSocketSilenceAction(Number.NaN), 'none');
});

// RULE: a silence reconnect is allowed when any watched symbol is open or
// when nothing is known; it is blocked only when the market is clearly closed.
test('silence reconnect needs the market open; unknown status counts as open', () => {
  // Two status rows: EURUSD is open, EURJPY is closed.
  const rows = [
    { symbol: 'EURUSD', status: 'open' as const, quote_open: true, trade_open: true },
    { symbol: 'EURJPY', status: 'closed' as const, quote_open: false, trade_open: false },
  ];

  // Only the open symbol: open.
  assert.equal(isMarketOpenForSymbols(rows, ['EURUSD']), true);

  // Only the closed symbol: closed.
  assert.equal(isMarketOpenForSymbols(rows, ['EURJPY']), false);

  // One closed and one open: open (one open symbol is enough).
  assert.equal(isMarketOpenForSymbols(rows, ['EURJPY', 'EURUSD']), true);

  // Unknown: request failed, empty list, or no row for the subscribed symbol.
  assert.equal(isMarketOpenForSymbols(null, ['EURUSD']), true);
  assert.equal(isMarketOpenForSymbols([], ['EURUSD']), true);
  assert.equal(isMarketOpenForSymbols(rows, ['BTCUSD']), true);

  // A row that says neither open nor closed also counts as open.
  assert.equal(
    isMarketOpenForSymbols([{ symbol: 'XAUUSD', status: 'unknown' }], ['XAUUSD']),
    true,
  );
});
