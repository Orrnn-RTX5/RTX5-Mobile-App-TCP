// ============================================================================
// FILE: src/features/trade/tradeFeedHealthBannerSource.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Source-contract test ensuring the Trade screen renders a clear warning
//   banner whenever live broker price feeds are delayed or unavailable,
//   labels the affected broker, and wires a retry button to reconnect quotes.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const source = readFileSync(
  resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeScreen.tsx'),
  'utf8',
);

// Checks that TradeScreen displays a broker-scoped feed-health alert banner with reconnect retry wiring
test('trade overview visibly labels broker-scoped delayed/unavailable prices', () => {
  assert.match(source, /buildFeedHealthBannerModel/);
  assert.match(source, /feedHealthStateMatchesIdentity/);
  assert.match(source, /accessibilityRole="alert"/);
  assert.match(source, /feedHealthModel\.brokerLabel/);
  assert.match(source, /requestFeedHealthRetry\(activeFeedIdentity\)/);
  assert.match(source, /quotesWsService\.connect\(\)/);
});
