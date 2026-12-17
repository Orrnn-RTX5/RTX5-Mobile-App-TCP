/**
 * ============================================================================
 * TEST FILE: quoteTimestamp.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the two time helpers in quoteTimestamp.ts:
 *     - the one that picks the best time field of a price message,
 *     - the one that turns any time (seconds, ms, written date) into ms.
 *   Each test gives fixed values and checks the exact answer.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - the second value given to the pick helper is the fallback time: the
 *     answer when no field holds a usable time
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The two helpers under test.
import { normalizeQuoteTickTimestampToMs, resolveQuoteTickTimestamp } from './quoteTimestamp.ts';

// RULE: a field that holds false is not a time, so the fallback is used.
test('resolveQuoteTickTimestamp ignores boolean t=false and falls back cleanly', () => {
  assert.equal(resolveQuoteTickTimestamp({ t: false }, 1234567890), 1234567890);
});

// RULE: with no usable field and no fallback, the answer is null (unknown).
test('resolveQuoteTickTimestamp returns null without a server timestamp or explicit fallback', () => {
  assert.equal(resolveQuoteTickTimestamp({ t: false }), null);
});

// RULE: a time written as text with only digits is read as a number.
test('resolveQuoteTickTimestamp accepts numeric-like string timestamps', () => {
  assert.equal(resolveQuoteTickTimestamp({ time: '1713705000' }, 1), 1713705000);
});

// RULE: unusable fields (false, zero) are skipped and the first usable one wins.
test('resolveQuoteTickTimestamp prefers the first valid timestamp field', () => {
  assert.equal(resolveQuoteTickTimestamp({ time: false, timestamp: 1713705000, t: 0 }, 1), 1713705000);
});

// RULE: when the main fields are missing, the last-tick time comes next and
// the server time after it. A written date is turned into milliseconds.
test('resolveQuoteTickTimestamp checks lastTickAt and serverTime when primary fields are absent', () => {
  // Both exist: the last-tick time wins.
  assert.equal(resolveQuoteTickTimestamp({ lastTickAt: 1713705001, serverTime: 1713705002 }), 1713705001);

  // Only a written server date: it is read as milliseconds.
  assert.equal(resolveQuoteTickTimestamp({ serverTime: '2024-04-21T10:30:03.000Z' }), 1713695403000);
});

// RULE: the general timestamp field is trusted before the time field and the
// short field, which is the order the price feed needs.
test('resolveQuoteTickTimestamp keeps timestamp ahead of time for the canonical feed path', () => {
  assert.equal(
    resolveQuoteTickTimestamp({ timestamp: 1713705004, time: 1713705999, t: 1713705998 }),
    1713705004,
  );
});

// RULE: a field that is clearly in milliseconds wins over the general field.
test('resolveQuoteTickTimestamp prefers explicit millisecond feed fields', () => {
  assert.equal(
    resolveQuoteTickTimestamp({
      timestamp: 1713705004,
      timestampMs: 1713705004567,
      timeMs: 1713705004000,
    }),

    // The timestamp-in-ms field is the most trusted one, so it is returned.
    1713705004567,
  );
});

// RULE: a time in seconds (10 digits) is turned into milliseconds, so the
// screens can compare it with the phone clock.
test('normalizeQuoteTickTimestampToMs converts feed seconds for UI freshness checks', () => {
  assert.equal(normalizeQuoteTickTimestampToMs(1777409940), 1777409940000);
});

// RULE: a time already in milliseconds stays the same, and a written date is
// turned into milliseconds.
test('normalizeQuoteTickTimestampToMs keeps millisecond and ISO timestamps in milliseconds', () => {
  assert.equal(normalizeQuoteTickTimestampToMs(1713705004000), 1713705004000);
  assert.equal(normalizeQuoteTickTimestampToMs('2024-04-21T10:30:03.000Z'), 1713695403000);
});

// RULE: real quote and immutable ingest timestamps always beat mutable server/publish
// wall-clock timestamps (`serverTimeMs` / `serverTime`) so snapshot envelopes never
// stamp older quote entries with NOW.
test('resolveQuoteTickTimestamp keeps quote and ingest timestamps ahead of serverTimeMs', () => {
  assert.equal(
    resolveQuoteTickTimestamp({
      time: 1790241460,
      serverTimeMs: 1790241599999,
    }),
    1790241460,
  );
  assert.equal(
    resolveQuoteTickTimestamp({
      ingestTimeMs: 1790241500123,
      ingestTime: 1790241500,
      serverTimeMs: 1790241500950,
    }),
    1790241500123,
  );
  assert.equal(
    resolveQuoteTickTimestamp({
      ingestTime: 1790241500,
      serverTimeMs: 1790241500950,
    }),
    1790241500,
  );
});
