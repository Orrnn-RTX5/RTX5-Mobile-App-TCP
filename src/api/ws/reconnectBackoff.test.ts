/**
 * ============================================================================
 * TEST FILE: reconnectBackoff.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the retry maths in the file with the same name (without ".test").
 *   Each test calls a helper with fixed numbers and checks that the answer is
 *   exactly what we expect. A fixed "random" function is passed in, so the
 *   result is the same on every run.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The three helpers under test.
import {
  hasStableConnectionSucceeded,
  resolveFullJitterBackoffMs,
  resolveNextReconnectAttempt,
} from './reconnectBackoff';

// RULE: the waiting time always stays inside the window for that retry.
// The window doubles each retry: 1000 ms, 2000 ms, 4000 ms, ... up to the cap.
test('full-jitter reconnect delay stays inside the exponential attempt window', () => {
  // Retry 0, random = 0 -> the lowest possible wait, which is 0 ms.
  assert.equal(resolveFullJitterBackoffMs({ attempt: 0, baseMs: 1_000, capMs: 15_000, random: () => 0 }), 0);

  // Retry 2 has a 4000 ms window. Random = 0.5 picks the middle: 2000 ms.
  assert.equal(resolveFullJitterBackoffMs({ attempt: 2, baseMs: 1_000, capMs: 15_000, random: () => 0.5 }), 2_000);

  // Retry 4 would be 16000 ms but the cap is 15000 ms. Random near 1 gives 14999 ms.
  assert.equal(resolveFullJitterBackoffMs({ attempt: 4, baseMs: 1_000, capMs: 15_000, random: () => 0.999999 }), 14_999);
});

// RULE: strange input must not break the maths.
test('full-jitter reconnect delay caps large and invalid attempts safely', () => {
  // A huge retry number is limited by the 5000 ms cap. Half of 5000 is 2500.
  assert.equal(resolveFullJitterBackoffMs({ attempt: 99, baseMs: 750, capMs: 5_000, random: () => 0.5 }), 2_500);

  // A negative retry number and a negative random value both become 0.
  assert.equal(resolveFullJitterBackoffMs({ attempt: -4, baseMs: 750, capMs: 5_000, random: () => -1 }), 0);
});

// RULE: a connection is "stable" only when BOTH things are true:
// enough time has passed AND at least one valid message arrived.
test('stable reconnect success requires elapsed time and an accepted payload', () => {
  // Shared settings: the socket opened at 1000 ms and needs 10000 ms to be stable.
  const base = { connectedAt: 1_000, stableAfterMs: 10_000 };

  // Enough time passed but zero messages arrived -> not stable.
  assert.equal(hasStableConnectionSucceeded({ ...base, now: 11_000, acceptedPayloadCount: 0 }), false);

  // Messages arrived but it is 1 ms too early -> not stable.
  assert.equal(hasStableConnectionSucceeded({ ...base, now: 10_999, acceptedPayloadCount: 2 }), false);

  // Enough time and one message -> stable.
  assert.equal(hasStableConnectionSucceeded({ ...base, now: 11_000, acceptedPayloadCount: 1 }), true);

  // An open time of 0 means the socket never opened -> not stable.
  assert.equal(hasStableConnectionSucceeded({ ...base, connectedAt: 0, now: 11_000, acceptedPayloadCount: 1 }), false);
});

// RULE: each call moves the retry counter up by one, gives a waiting time,
// and reports "exhausted" once the limit is reached.
test('every reconnect path advances one capped attempt before applying jitter', () => {
  // No retries made yet -> this is retry 1. Window is 750 ms, half of it is 375 ms.
  assert.deepEqual(resolveNextReconnectAttempt({
    currentAttempt: 0,
    maxAttempts: 3,
    baseMs: 750,
    capMs: 5_000,
    random: () => 0.5,
  }), {
    exhausted: false,
    attempt: 1,
    delayMs: 375,
  });

  // Two retries made -> this is retry 3. Window is 3000 ms, half of it is 1500 ms.
  assert.deepEqual(resolveNextReconnectAttempt({
    currentAttempt: 2,
    maxAttempts: 3,
    baseMs: 750,
    capMs: 5_000,
    random: () => 0.5,
  }), {
    exhausted: false,
    attempt: 3,
    delayMs: 1_500,
  });

  // Three retries made and the limit is three -> no more retries.
  assert.deepEqual(resolveNextReconnectAttempt({
    currentAttempt: 3,
    maxAttempts: 3,
    baseMs: 750,
    capMs: 5_000,
  }), { exhausted: true });
});
