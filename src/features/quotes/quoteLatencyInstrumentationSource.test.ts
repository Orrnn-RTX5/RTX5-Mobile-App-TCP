// =============================================================================
// FILE: quoteLatencyInstrumentationSource.test.ts
//
// What this test file protects:
// The speed measurements of the Quotes screen: how long a price takes from the server to the
// screen. The measurements must record only timing data (no symbol, broker or account number), and
// measuring must not slow the list down.
//
// How it checks: it reads the live price store and the Quotes screen source as text and checks for
// the expected code pieces, or their absence.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string): string =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Only live (websocket) price updates are measured, and the measurement holds only the session
// key, the update number and two times; never a symbol, broker or account.
test('websocket quote cache commits carry only timing and update sequence into metrics', () => {
  const source = readSource('src/features/quotes/useLiveQuotes.ts');
  assert.match(source, /if \(tick\.transport === 'websocket' && next\?\.updateSeq === nextUpdateSeq\)/);
  assert.match(source, /recordQuoteCacheCommit\(\{[\s\S]*sessionKey: getQuoteCacheNamespace\(\)[\s\S]*updateSeq: nextUpdateSeq[\s\S]*sourceTimestampMs: tick\.feedTickAt[\s\S]*receiptMonotonicTimestampMs: tick\.receiptMonotonicAt/);
  assert.doesNotMatch(source, /recordQuoteCacheCommit\(\{[\s\S]{0,400}(symbol|brokerId|accountLogin):/);
});

// Each quote row reports, on the next drawn frame after its price changes, that the new price is
// visible. It does not subscribe to the measurement data itself.
test('each mounted QuoteCard reports its own next visible animation frame', () => {
  const source = readSource('src/features/quotes/QuotesScreen.tsx');

  // Cut out the quote row component's code (up to the next block comment).
  const quoteCardStart = source.indexOf('const QuoteCard = React.memo');
  const quoteCardEnd = source.indexOf('/*', quoteCardStart + 1);
  const quoteCardSource = source.slice(quoteCardStart, quoteCardEnd > quoteCardStart ? quoteCardEnd : undefined);

  assert.match(quoteCardSource, /useEffect\(\(\) => \{[\s\S]*liveItem\?\.updateSeq/);
  assert.match(quoteCardSource, /globalThis\.requestAnimationFrame\(recordVisibleFrame\)/);
  assert.match(quoteCardSource, /recordQuoteRowVisible\(\{[\s\S]*sessionKey: latencySessionKey[\s\S]*updateSeq: currentUpdateSeq/);
  assert.doesNotMatch(quoteCardSource, /subscribeQuoteLatency|useSyncExternalStore/);
});

// Clearing the live prices at the end of a session also clears the collected measurements.
test('session quote teardown resets latency aggregates', () => {
  const source = readSource('src/features/quotes/useLiveQuotes.ts');
  const resetStart = source.indexOf('export const resetLiveQuoteSnapshotRuntimeState');
  assert.ok(resetStart >= 0);
  assert.match(source.slice(resetStart), /resetQuoteLatencyMetrics\(\)/);
});

// The list records when it redraws, but does not redraw for every measurement.
test('the parent quote list records commits without subscribing to per-tick metrics', () => {
  const source = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(source, /recordQuoteListCommit\(quoteLatencySessionKey\)/);
  assert.doesNotMatch(source, /subscribeQuoteLatency|useQuoteLatencyMetrics/);
});
