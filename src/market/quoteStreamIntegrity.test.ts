// ============================================================================
// FILE: src/market/quoteStreamIntegrity.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `evaluateQuoteStreamTick` in `quoteStreamIntegrity.ts`.
//   Verifies that:
//     1. Ticks carrying an explicit wrong `broker_id`, `account_login`, or
//        `session_epoch` (at top-level or nested inside `session`/`data`) are
//        rejected (`accepted: false`).
//     2. Ticks that duplicate the previous cursor (`reason: 'duplicate'`), move
//        backward in time (`reason: 'backward_time'`), or have a lower sequence
//        number (`reason: 'lower_sequence'`) are rejected.
//     3. Ticks that omit optional session identity fields on an already
//        broker-bound socket are accepted (`accepted: true`).
// ============================================================================

// Strict assertion helpers from Node.js.
import assert from 'node:assert/strict';

// Node's built-in test runner.
import test from 'node:test';

// Import the stream tick integrity evaluator under test.
import { evaluateQuoteStreamTick } from './quoteStreamIntegrity';

// Sample active broker session identity.
const identity = { brokerId: 'broker-a', accountLogin: '10001', sessionEpoch: 3 };

// Sample normalized quote update for EURUSD at timestamp `1_700_000_000` (sec) and sequence `10`.
const update = {
  symbol: 'EURUSD', rawSymbol: 'EURUSD', bid: 1.1, ask: 1.2,
  timestamp: 1_700_000_000, timestampSource: 'feed' as const, rawKeys: [],
  sequence: 10,
};

// Test 1: Any explicit mismatched brokerId, accountLogin, or sessionEpoch in the raw frame is rejected.
test('explicit wrong broker/account/epoch identities are rejected', () => {
  assert.equal(evaluateQuoteStreamTick({ broker_id: 'broker-b' }, update, identity).accepted, false);
  assert.equal(evaluateQuoteStreamTick({ session: { account_login: '20002' } }, update, identity).accepted, false);
  assert.equal(evaluateQuoteStreamTick({ data: { session_epoch: 2 } }, update, identity).accepted, false);
});

// Test 2: Duplicate ticks, older timestamps, and lower sequence numbers are rejected against `previous` cursor.
test('duplicate, backward-time, and lower-sequence ticks are rejected', () => {
  // Accept the first tick and capture its returned `cursor`.
  const first = evaluateQuoteStreamTick({}, update, identity);
  assert.equal(first.accepted, true);
  if (!first.accepted) return;

  // Identical timestamp, sequence, bid, and ask -> rejected as `'duplicate'`.
  assert.deepEqual(evaluateQuoteStreamTick({}, update, identity, first.cursor), {
    accepted: false,
    reason: 'duplicate',
  });

  // Earlier timestamp (`1_699_999_999` < `1_700_000_000`) -> rejected as `'backward_time'`.
  assert.deepEqual(evaluateQuoteStreamTick({}, {
    ...update,
    timestamp: 1_699_999_999,
    sequence: 11,
  }, identity, first.cursor), {
    accepted: false,
    reason: 'backward_time',
  });

  // Lower sequence (`9` < `10`) -> rejected as `'lower_sequence'`.
  assert.deepEqual(evaluateQuoteStreamTick({}, {
    ...update,
    timestamp: 1_700_000_001,
    sequence: 9,
  }, identity, first.cursor), {
    accepted: false,
    reason: 'lower_sequence',
  });
});

// Test 3: Ticks without embedded identity fields are accepted on a socket already bound to `identity`.
test('identity-absent ticks are accepted on an already broker-bound socket', () => {
  const result = evaluateQuoteStreamTick({}, update, identity);
  assert.equal(result.accepted, true);
});

// Test 4: Recovering from a non-executable (`tradable: false` / `source_mismatch` / `stale`) cursor
// back to an executable live tick at the exact same `(timestampMs, sequence, bid, ask)` is accepted
// rather than dropped as `'duplicate'`, while duplicates between executable ticks remain rejected.
test('status recovery from non-executable to executable at the same timestamp/sequence is accepted', () => {
  const blocked = evaluateQuoteStreamTick(
    {},
    { ...update, tradable: false, marketState: 'source_mismatch' },
    identity,
  );
  assert.equal(blocked.accepted, true);
  if (!blocked.accepted) return;
  assert.equal(blocked.cursor.executable, false);

  const recovered = evaluateQuoteStreamTick(
    {},
    { ...update, tradable: true, stale: false, degraded: false },
    identity,
    blocked.cursor,
  );
  assert.equal(recovered.accepted, true);
  if (!recovered.accepted) return;
  assert.equal(recovered.cursor.executable, true);

  // Subsequent identical executable tick is still rejected as duplicate.
  assert.deepEqual(
    evaluateQuoteStreamTick({}, { ...update, tradable: true, stale: false, degraded: false }, identity, recovered.cursor),
    { accepted: false, reason: 'duplicate' },
  );
});
