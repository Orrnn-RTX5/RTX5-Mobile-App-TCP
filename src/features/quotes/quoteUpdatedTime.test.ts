// =============================================================================
// FILE: quoteUpdatedTime.test.ts
//
// What this test file protects:
// The "Updated" time on the Quotes screen (quoteUpdatedTime). It must show the newest time stamped
// by the price server, in broker time (the app shows broker time as UTC+5:30), and never the
// phone's own clock.
//
// How it checks: it runs the real formatting function with sample price records, builds records
// with the real snapshot function, and reads the Quotes screen source as text for the clock
// component.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { formatQuoteUpdatedTime } from './quoteUpdatedTime';
import { applyLiveQuoteTickToSnapshot } from './liveQuoteSnapshot';

// A sample server time: 01:30:45 UTC, which is 07:00:45 in broker time.
const serverTime = Date.parse('2026-10-01T01:30:45Z');

// The newest server time of all symbols is shown; missing records are skipped.
test('Updated uses the latest server quote timestamp in the existing broker timezone', () => {
  assert.equal(formatQuoteUpdatedTime([
    { feedTickAt: serverTime - 2000 },
    { feedTickAt: serverTime },
    undefined,
  ]), '07:00:45');
});

// The same moment in milliseconds, seconds, microseconds or as date text shows the same time.
test('server timestamp units and ISO strings produce the same broker time', () => {
  for (const feedTickAt of [serverTime, serverTime / 1000, serverTime * 1000, '2026-10-01T01:30:45Z']) {
    assert.equal(formatQuoteUpdatedTime([{ feedTickAt }]), '07:00:45');
  }
});

// A later tick without a server time does not move the "Updated" time, even though the "received"
// time moves on.
test('the last server update stays fixed when client receipt time advances', () => {
  const first = applyLiveQuoteTickToSnapshot('EURUSD', undefined, {
    symbol: 'EURUSD', bid: 1.1, ask: 1.1001,
    feedTickAt: serverTime, timestamp: serverTime,
    receivedAt: serverTime + 500,
  }, 1);

  const next = applyLiveQuoteTickToSnapshot('EURUSD', first, {
    symbol: 'EURUSD', bid: 1.2, ask: 1.2001,
    timestamp: serverTime + 120_000, receivedAt: serverTime + 120_000,
  }, 2);

  assert.equal(formatQuoteUpdatedTime([next]), '07:00:45');
  assert.equal(next?.lastReceivedAt, serverTime + 120_000);
});

// Without any valid server time, "--" is shown instead of the phone's time.
test('missing server timestamps never display the client clock as broker time', () => {
  const localOnly = applyLiveQuoteTickToSnapshot('EURUSD', undefined, {
    symbol: 'EURUSD', bid: 1.1, ask: 1.1001,
    timestamp: serverTime, receivedAt: serverTime,
  }, 1);

  assert.equal(localOnly?.feedTickAt, undefined);
  assert.equal(formatQuoteUpdatedTime([localOnly]), '--');
  assert.equal(formatQuoteUpdatedTime([]), '--');
  assert.equal(formatQuoteUpdatedTime([{ feedTickAt: NaN }, { feedTickAt: 'invalid' }]), '--');
});

// The clock component does nothing while hidden, reads the current prices, stops its timer on
// cleanup and never uses the phone's clock. It is rebuilt when the login, broker or demo mode
// changes.
test('broker switching and hidden screens retain no independent device clock', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'), 'utf8');

  // Cut out the clock component's code (up to the Ping control component).
  const start = source.indexOf('function BrokerQuoteUpdatedTime(');
  const end = source.indexOf('function QuotesPingControl(', start);
  const clock = source.slice(start, end);
  assert.match(clock, /if \(!active \|\| !appForeground\) return/);
  assert.match(clock, /formatQuoteUpdatedTime\([\s\S]*map\(getCurrentLiveQuoteSnapshot\)/);
  assert.match(clock, /clearInterval\(id\)/);
  assert.match(clock, /\{t\('Server Time'\)\}: \{updatedTime\}/);
  assert.doesNotMatch(clock, /Date\.now\(|new Date\(|gmtClock| GMT/);
  assert.match(source, /<BrokerQuoteUpdatedTime\s+key=\{`\$\{quoteLiveProofGenerationKey\}:\$\{selectedBrokerId\}:\$\{isPublicDemoMarket\}`\}/);
});
