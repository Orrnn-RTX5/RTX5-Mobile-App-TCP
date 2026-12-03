// ============================================================================
// FILE: src/market/feedHealthProbeLifecycleSource.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Automated source-code contract test that inspects `QuotesWebSocketService.ts`
//   and verifies that `/ws/feed/status` (`probeActiveFeedHealth`) is:
//     1. Never polled on a periodic timer (`scheduleHealthProbe` / `healthProbeTimer`).
//     2. Never awaited in a way that blocks socket connection (`await probeActiveFeedHealth`).
//     3. Invoked fire-and-forget (`void probeActiveFeedHealth(owner)`) inside
//        `checkMarketThenReconnectAfterSilence` after 60 s of socket silence.
//     4. Cancelled (`cancelActiveFeedHealthProbe()`) when the app leaves the
//        foreground (`!this.isAppActive`) or has no active demand.
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect `QuotesWebSocketService.ts`.
import { readFileSync } from 'node:fs';

// Path resolver used to build the absolute path to `QuotesWebSocketService.ts`.
import { resolve } from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Read the full UTF-8 source text of `QuotesWebSocketService.ts`.
const source = readFileSync(
  resolve(process.cwd(), 'src/api/ws/quotesSocket/QuotesWebSocketService.ts'),
  'utf8',
);

// Verify on-demand silence probing and background cancellation rules in `QuotesWebSocketService.ts`.
test('feed status is probed on demand only (60 s silence), never polled, and suspended in background', () => {
  // Contract v3: no periodic health polling and no socket stop from the status endpoint.
  assert.doesNotMatch(source, /scheduleHealthProbe|healthProbeTimer/);

  // Verify the socket service never awaits `probeActiveFeedHealth` before opening or reconnecting.
  assert.doesNotMatch(source, /await probeActiveFeedHealth/);

  // Verify `checkMarketThenReconnectAfterSilence` triggers `void probeActiveFeedHealth(owner)`.
  assert.match(
    source,
    /private checkMarketThenReconnectAfterSilence\(\s*now: number[\s\S]*?\): void \{[\s\S]*void probeActiveFeedHealth\(owner\)/,
  );

  // Verify backgrounding (`!this.isAppActive`) cancels any active feed health probe.
  assert.match(source, /if \(!this\.isAppActive\) \{[\s\S]*cancelActiveFeedHealthProbe\(\)/);

  // Verify the service checks `!this.hasActiveDemand()` so idle sockets do not probe.
  assert.match(source, /!this\.hasActiveDemand\(\)/);
});
