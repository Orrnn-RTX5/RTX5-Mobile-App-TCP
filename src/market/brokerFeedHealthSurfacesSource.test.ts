// ============================================================================
// FILE: src/market/brokerFeedHealthSurfacesSource.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Automated source-code contract test that reads `BrokerFeedHealthBanner.tsx`,
//   `ChartScreen.native.tsx`, `SymbolDetailsScreen.tsx`, and `TradeScreen.tsx`
//   as plain text and verifies that:
//     1. `BrokerFeedHealthBanner` builds its model with the active broker name
//        or `identity.brokerId`, checks `feedHealthStateMatchesIdentity`, gates
//        retries via `requestFeedHealthRetry(identity)`, and wires the reason
//        and last-success fields.
//     2. Legacy feed-auth contract references are absent under Contract v3.
//     3. `ChartScreen`, `SymbolDetailsScreen`, and `TradeScreen` wire the
//        feed-health banner and `lastSuccessAt` diagnostic field properly.
// ============================================================================

// Strict assertion library from Node.js used to verify regex matches against source files.
import assert from 'node:assert/strict';

// Synchronous file reader used to load TypeScript/TSX source files from disk as UTF-8 strings.
import { readFileSync } from 'node:fs';

// Path resolver used to build absolute paths from the current working directory (`process.cwd()`).
import { resolve } from 'node:path';

// Node's built-in test runner registration function.
import test from 'node:test';

// Helper that reads a project-relative file path and returns its full UTF-8 source text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify that price surfaces wire broker-scoped feed health reason, last-success timestamp, and retry controls.
test('authenticated price surfaces show broker-scoped outage reason, last success, and retry', () => {
  // Read the source code of the shared banner component.
  const banner = readSource('src/market/BrokerFeedHealthBanner.tsx');

  // Read the source code of the native Chart screen.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');

  // Read the source code of the Symbol Details screen.
  const details = readSource('src/features/quotes/SymbolDetailsScreen/SymbolDetailsScreen.tsx');

  // Read the source code of the Trade screen.
  const trade = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');

  // Verify the banner passes `brokerName || identity.brokerId` into `buildFeedHealthBannerModel`.
  assert.match(
    banner,
    /buildFeedHealthBannerModel\(state, brokerName \|\| identity\.brokerId\)/,
  );

  // Contract v3: the quote feed has no auth contract to surface.
  assert.doesNotMatch(banner, /feedAuthContext/);

  // Verify the banner checks that `state` belongs to the current active broker session `identity`.
  assert.match(banner, /feedHealthStateMatchesIdentity\(state, identity\)/);

  // Verify the retry callback checks `requestFeedHealthRetry(identity)` before reconnecting.
  assert.match(banner, /requestFeedHealthRetry\(identity\)/);

  // Verify the banner localizes and renders the `'Last success'` label.
  assert.match(banner, /t\('Last success'\)/);

  // Verify the banner renders `model.reasonLabel`.
  assert.match(banner, /model\.reasonLabel/);

  // Verify ChartScreen mounts `<BrokerFeedHealthBanner>` with `latencyLabel="chart.feedHealth.retry"`.
  assert.match(chart, /<BrokerFeedHealthBanner[\s\S]*latencyLabel="chart\.feedHealth\.retry"/);

  // Verify SymbolDetailsScreen mounts `<BrokerFeedHealthBanner>` with `latencyLabel="symbolDetails.feedHealth.retry"`.
  assert.match(details, /<BrokerFeedHealthBanner[\s\S]*latencyLabel="symbolDetails\.feedHealth\.retry"/);

  // Verify TradeScreen references `feedHealthModel.lastSuccessAt` in its diagnostics/status logic.
  assert.match(trade, /feedHealthModel\.lastSuccessAt/);
});
