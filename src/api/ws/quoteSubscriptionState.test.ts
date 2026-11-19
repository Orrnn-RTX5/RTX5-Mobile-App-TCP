/**
 * ============================================================================
 * TEST FILE: quoteSubscriptionState.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the helpers in quoteSubscriptionState.ts that keep the list of
 *   wanted price symbols correct: count how many screens want each symbol,
 *   build the final list to send to the server, and spell each symbol
 *   exactly as the broker does. The last test reads the live price socket
 *   service as plain text and checks that it sends only the changes and
 *   keeps track of the server's confirmations.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole lists
 *   - "assert.match(text, /pattern/)" means: the text must contain the pattern
 *   - a counter change of 1 means "one more screen wants it", -1 "one less"
 */

// Node's built-in tools: "test" registers one test, "assert" checks values,
// "readFileSync" reads a file and "resolve" builds a full file path.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The helpers under test.
import {
  applyQuoteSubscriptionDelta,
  buildActiveQuoteSymbols,
  expandQuoteTransportSymbols,
  normalizeQuoteTransportSymbol,
  resolveQuoteTransportSymbols,
} from './quoteSubscriptionState';

// RULE: a symbol stays wanted until the LAST screen that wanted it leaves.
test('quote subscription counts keep a symbol active until the last consumer unsubscribes', () => {
  // Two screens ask for EURUSD, so its counter is 2.
  let counts = applyQuoteSubscriptionDelta(new Map(), ['EURUSD'], 1);
  counts = applyQuoteSubscriptionDelta(counts, ['EURUSD'], 1);

  // It is in the final list.
  assert.deepEqual(buildActiveQuoteSymbols([], counts), ['EURUSD']);

  // One screen leaves (counter 1): it is still in the list.
  counts = applyQuoteSubscriptionDelta(counts, ['EURUSD'], -1);
  assert.deepEqual(buildActiveQuoteSymbols([], counts), ['EURUSD']);

  // The last screen leaves (counter 0): the list is empty.
  counts = applyQuoteSubscriptionDelta(counts, ['EURUSD'], -1);
  assert.deepEqual(buildActiveQuoteSymbols([], counts), []);
});

// RULE: the "always keep" (sticky) symbols are added to the counted ones;
// they do not replace them.
test('sticky quote subscriptions merge with additive consumers instead of overriding them', () => {
  // EURUSD is counted; XAUUSD is sticky. The list is sorted to compare easily.
  const counts = applyQuoteSubscriptionDelta(new Map(), ['EURUSD'], 1);
  const active = buildActiveQuoteSymbols(['XAUUSD'], counts).sort();

  // Both are in the final list.
  assert.deepEqual(active, ['EURUSD', 'XAUUSD']);
});

// RULE: broker spellings (with a suffix) are counted on their own. A symbol
// with a suffix and the plain symbol are different products.
test('quote subscriptions preserve broker feed symbols before counting and sending', () => {
  // GBPUSD.c and XAUUSDm are wanted, then plain GBPUSD, then GBPUSD.c leaves.
  let counts = applyQuoteSubscriptionDelta(new Map(), ['GBPUSD.c', 'XAUUSDm'], 1);
  counts = applyQuoteSubscriptionDelta(counts, ['GBPUSD'], 1);
  counts = applyQuoteSubscriptionDelta(counts, ['GBPUSD.c'], -1);

  // Build the list with BTCUSDm as a sticky symbol.
  const active = buildActiveQuoteSymbols(['BTCUSDm'], counts).sort();

  // GBPUSD.c is gone; the plain GBPUSD and the suffixed symbols stay as spelled.
  assert.deepEqual(active, ['BTCUSDm', 'GBPUSD', 'XAUUSDm']);
});

// RULE: a broker symbol is sent exactly as it is. The app never guesses and
// adds a "base" symbol (like GBPUSD for GBPUSD.c).
test('quote transport expansion never subscribes guessed base symbols for broker variants', () => {
  // Each symbol gives only itself.
  assert.deepEqual(resolveQuoteTransportSymbols('GBPUSD.c'), ['GBPUSD.c']);
  assert.deepEqual(resolveQuoteTransportSymbols('XAUUSDm'), ['XAUUSDm']);
  assert.deepEqual(resolveQuoteTransportSymbols('AUDCAD'), ['AUDCAD']);
  assert.deepEqual(resolveQuoteTransportSymbols('EURUSD.X1782'), ['EURUSD.X1782']);

  // A list gives the same list, nothing added.
  assert.deepEqual(
    expandQuoteTransportSymbols(['GBPUSD.c', 'GBPUSD', 'XAUUSDm']),
    ['GBPUSD.c', 'GBPUSD', 'XAUUSDm'],
  );
});

// RULE: symbols written in small letters are sent in capital letters, as the
// server expects.
test('quote transport symbols are normalized to the uppercase backend contract', () => {
  assert.equal(normalizeQuoteTransportSymbol('xauusd'), 'XAUUSD');
  assert.equal(normalizeQuoteTransportSymbol('btcusd'), 'BTCUSD');
  assert.deepEqual(resolveQuoteTransportSymbols('gbpusd'), ['GBPUSD']);
  assert.deepEqual(
    expandQuoteTransportSymbols(['xauusd', 'btcusd', 'gbpusd']),
    ['XAUUSD', 'BTCUSD', 'GBPUSD'],
  );
});

// RULE: empty names and symbols with a counter of zero are left out.
test('empty or zero-count symbols are ignored when building active quote subscriptions', () => {
  // Sticky list has an empty name; EURUSD has counter 0; GBPUSD.c has 2.
  const active = buildActiveQuoteSymbols(['', 'BTCUSDm'], new Map([['EURUSD', 0], ['GBPUSD.c', 2]])).sort();

  // Only the real, wanted symbols remain.
  assert.deepEqual(active, ['BTCUSDm', 'GBPUSD.c']);
});

// RULE: the live price socket service sends only the changes (what to add,
// what to remove) and remembers which symbols the server confirmed. This is
// checked by reading the service source code as text.
test('quote websocket service sends subscription diffs and tracks acknowledgements', () => {
  // The full source code of the service, as one text.
  const source = readFileSync(resolve(process.cwd(), 'src/api/ws/quotesSocket/QuotesWebSocketService.ts'), 'utf8');

  // The service keeps four symbol sets: sent, waiting to add, waiting to
  // remove, and confirmed by the server.
  assert.match(source, /private sentSymbols: Set<string> = new Set\(\)/);
  assert.match(source, /private pendingSubscribeSymbols: Set<string> = new Set\(\)/);
  assert.match(source, /private pendingUnsubscribeSymbols: Set<string> = new Set\(\)/);
  assert.match(source, /private confirmedSymbols: Set<string> = new Set\(\)/);

  // It has a method that sends only the difference to the wanted set.
  assert.match(source, /private sendSubscriptionDiff\(nextDesiredSymbols: Set<string>\): void/);

  // On the feed protocol it sends unsubscribe and subscribe messages.
  assert.match(source, /this\.usesFeedProtocol\(\)[\s\S]*\{ type: 'unsubscribe', symbols: unsubscribeSymbols \}/);
  assert.match(source, /this\.usesFeedProtocol\(\)[\s\S]*\{ type: 'subscribe', symbols: subscribeSymbols \}/);

  // It reads the server's confirmation messages.
  assert.match(source, /const ack = extractSubscriptionAck\(payload\)/);
  assert.match(source, /this\.handleSubscriptionAckPayload\(payload\)/);

  // A price that arrives also counts as a confirmation for its symbol names.
  assert.match(source, /this\.markSymbolsConfirmed\(\[symbol, tick\.symbol, tick\.rawSymbol \?\? ''\]\)/);
});
