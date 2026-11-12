/**
 * ============================================================================
 * FILE: modifyPositionWire.test.ts  (automatic tests)
 * ============================================================================
 *
 * WHAT THIS FILE TESTS (in simple words)
 * --------------------------------------
 * The strict SL/TP rules in modifyPositionWire.ts. It runs them with many
 * good and bad inputs and checks the results:
 *   - the ticket / account number check,
 *   - cleaning the SL/TP request before it is sent,
 *   - checking the server's "OK, changed" answer (the acknowledgement),
 *   - reading the server's error answer,
 *   - reading SL/TP values from the fresh list of open trades.
 *
 * HOW TO RUN ONLY THIS FILE (from the project folder)
 * ---------------------------------------------------
 *   node ./scripts/run-tsx-cli.js --test --test-force-exit src/api/positions/modifyPositionWire.test.ts
 *
 * (closePositionContract.test.ts has a short guide to the assert.* checks.)
 */

// Node's built-in test tools:
import assert from 'node:assert/strict'; // Checks that fail the test when something is wrong.
import test from 'node:test'; // Declares one test.

// The code under test.
import {
  AmbiguousModifyPositionOutcomeError,
  normalizeModifyPositionRequest,
  normalizePositiveSafeIntegerPathSegment,
  normalizeReconciledProtectionValue,
  parseModifyPositionAck,
  parseModifyPositionError,
  type ModifyPositionRequest,
} from './modifyPositionWire.ts';

// The ticket and the symbol of the trade used in most tests.
// The symbol is written "EUR/USD" on purpose, while the server answers below
// say "EURUSD": this checks that symbols are compared in their standard form.
const EXPECTED_TICKET = 123456;
const EXPECTED_SYMBOL = 'EUR/USD';

/**
 * Builds a VALID server answer for "SL 1.0825 and TP 1.091 were set".
 * `overrides` replaces or adds fields, to make a broken answer for a test.
 */
const makeAcknowledgement = (
  overrides: Record<string, unknown> = {},
): Record<string, unknown> => ({
  ticket: EXPECTED_TICKET,
  symbol: 'EURUSD',
  status: 'modified',
  time: 1_784_800_000, // Unix time in seconds (the "_" signs only help reading).
  sl: 1.0825,
  price_sl: 1.0825,
  tp: 1.091,
  price_tp: 1.091,
  ...overrides,
});

/**
 * Checks `value` as the answer to the request "set SL 1.0825 and TP 1.091"
 * for ticket 123456 / "EUR/USD".
 */
const parseSetAcknowledgement = (value: unknown) => parseModifyPositionAck(value, {
  ticket: EXPECTED_TICKET,
  symbol: EXPECTED_SYMBOL,
  request: {
    price_sl: 1.0825,
    price_tp: 1.091,
  },
});

// The ticket / account check: good values are accepted, bad ones throw.
test('position identifiers normalize only positive JavaScript-safe decimal integers', () => {
  // Spaces around the text are ignored.
  assert.deepEqual(
    normalizePositiveSafeIntegerPathSegment(' 123456 ', 'Position ticket'),
    { numeric: 123456, path: '123456' },
  );
  // The biggest number that JavaScript holds exactly is still accepted.
  assert.deepEqual(
    normalizePositiveSafeIntegerPathSegment(Number.MAX_SAFE_INTEGER, 'Position ticket'),
    {
      numeric: Number.MAX_SAFE_INTEGER,
      path: String(Number.MAX_SAFE_INTEGER),
    },
  );

  // Each of these must throw a TypeError: empty, zero, negative, a fraction,
  // the short form "1e3", letters, and one more than the safe maximum.
  for (const invalid of [
    '',
    '0',
    '-1',
    '1.5',
    '1e3',
    'ticket-123',
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () => normalizePositiveSafeIntegerPathSegment(invalid, 'Position ticket'),
      TypeError,
      `expected ${String(invalid)} to be rejected`,
    );
  }
});

// Cleaning a request: 0 stays 0 (it means "remove"), and extra fields are dropped.
test('modify request normalization preserves literal zero and strips forbidden extra fields', () => {
  // A request with three extra fields that must NOT be sent.
  const normalized = normalizeModifyPositionRequest({
    price_sl: 0,
    price_tp: 1.091,
    login: 900001,
    symbol: 'EURUSD',
    revision: 42,
  } as ModifyPositionRequest & Record<string, unknown>);

  // Only price_sl and price_tp are left, with their values unchanged ...
  assert.deepEqual(normalized, {
    price_sl: 0,
    price_tp: 1.091,
  });
  assert.deepEqual(Object.keys(normalized).sort(), ['price_sl', 'price_tp']);
  // ... the result is locked against changes ...
  assert.equal(Object.isFrozen(normalized), true);
  // ... and its JSON text is exactly this.
  assert.equal(JSON.stringify(normalized), '{"price_sl":0,"price_tp":1.091}');

  // A request with only one field keeps only that field (null = remove).
  assert.deepEqual(normalizeModifyPositionRequest({ price_sl: null }), {
    price_sl: null,
  });
  assert.deepEqual(normalizeModifyPositionRequest({ price_tp: 1.095 }), {
    price_tp: 1.095,
  });
});

// Bad requests: each one must throw a TypeError.
test('modify request normalization rejects empty, non-number, non-finite, and negative values', () => {
  const invalidRequests: unknown[] = [
    {}, // No field at all.
    { price_sl: undefined }, // A field without a value.
    { price_sl: '', price_tp: 1.09 }, // An empty text.
    { price_sl: '1.08', price_tp: 1.09 }, // A number written as text.
    { price_sl: Number.NaN, price_tp: 1.09 }, // Not a number.
    { price_sl: Number.POSITIVE_INFINITY, price_tp: 1.09 }, // Endless.
    { price_sl: 1.08, price_tp: Number.NEGATIVE_INFINITY }, // Minus endless.
    { price_sl: -0.01, price_tp: 1.09 }, // A negative SL.
    { price_sl: 1.08, price_tp: -0.01 }, // A negative TP.
  ];

  for (const value of invalidRequests) {
    assert.throws(
      () => normalizeModifyPositionRequest(value as ModifyPositionRequest),
      TypeError,
    );
  }
});

// Good answers that must be accepted.
test('strict acknowledgement parser accepts exact set and null-clear echoes only', () => {
  // 1) Both values set, and the answer repeats both: the result is equal to
  //    the answer, and it is locked against changes.
  const setAck = parseSetAcknowledgement(makeAcknowledgement());
  assert.deepEqual(setAck, makeAcknowledgement());
  assert.equal(Object.isFrozen(setAck), true);

  // 2) SL removed (sent 0, the answer says null) and TP set. The ticket is
  //    given as text and the symbol in lower case: both still match.
  const mixedAck = parseModifyPositionAck(
    makeAcknowledgement({
      sl: null,
      price_sl: null,
    }),
    {
      ticket: String(EXPECTED_TICKET),
      symbol: 'eurusd',
      request: {
        price_sl: 0,
        price_tp: 1.091,
      },
    },
  );
  assert.equal(mixedAck.sl, null);
  assert.equal(mixedAck.price_sl, null);
  assert.equal(mixedAck.tp, 1.091);
  assert.equal(mixedAck.price_tp, 1.091);

  // 3) Both removed (sent 0 for both, the answer says null for both).
  const clearAck = parseModifyPositionAck(
    makeAcknowledgement({
      sl: null,
      price_sl: null,
      tp: null,
      price_tp: null,
    }),
    {
      ticket: EXPECTED_TICKET,
      symbol: EXPECTED_SYMBOL,
      request: {
        price_sl: 0,
        price_tp: 0,
      },
    },
  );
  assert.equal(clearAck.sl, null);
  assert.equal(clearAck.tp, null);

  // 4) Only the SL was sent, and the answer holds only price_sl: the result
  //    has the SL under both names, and no TP at all.
  const partialAck = parseModifyPositionAck(
    {
      ticket: EXPECTED_TICKET,
      symbol: 'EURUSD',
      status: 'modified',
      time: 1_784_800_001,
      price_sl: 1.083,
    },
    {
      ticket: EXPECTED_TICKET,
      symbol: EXPECTED_SYMBOL,
      request: { price_sl: 1.083 },
    },
  );
  assert.deepEqual(partialAck, {
    ticket: EXPECTED_TICKET,
    symbol: 'EURUSD',
    status: 'modified',
    time: 1_784_800_001,
    sl: 1.083,
    price_sl: 1.083,
  });

  // 5) Only the TP was removed (sent null), and the answer holds only tp: null.
  const partialClearAck = parseModifyPositionAck(
    {
      ticket: EXPECTED_TICKET,
      symbol: 'EURUSD',
      status: 'modified',
      time: 1_784_800_002,
      tp: null,
    },
    {
      ticket: EXPECTED_TICKET,
      symbol: EXPECTED_SYMBOL,
      request: { price_tp: null },
    },
  );
  assert.equal(partialClearAck.tp, null);
  assert.equal(partialClearAck.price_tp, null);
});

// Bad answers: each one must throw AmbiguousModifyPositionOutcomeError with
// status 200 ("the server said OK, but the answer is unclear").
test('strict acknowledgement parser rejects ambiguous HTTP 200 body shapes and echoes', () => {
  const base = makeAcknowledgement();
  // `missingTp` = `base` without tp and price_tp.
  // (The "_" names are not used; they only take those two fields out.)
  const {
    tp: _omittedTp,
    price_tp: _omittedPriceTp,
    ...missingTp
  } = base;
  // `missingRequiredTime` = `base` without time.
  const { time: _omittedTime, ...missingRequiredTime } = base;
  // An EMPTY object whose parent ("prototype") is `base`: it only inherits
  // the fields, it does not own them.
  const inheritedOnly = Object.create(base) as Record<string, unknown>;
  // A list of [name of the case, bad answer].
  const invalidCases: ReadonlyArray<readonly [string, unknown]> = [
    ['null', null],
    ['array', [base]],
    ['wrapper', { data: base }], // The answer wrapped inside another object.
    ['inherited required fields', inheritedOnly],
    ['missing required key', missingRequiredTime],
    ['missing touched echo', missingTp], // We sent a TP, but the answer does not mention it.
    ['wrong ticket', makeAcknowledgement({ ticket: EXPECTED_TICKET + 1 })],
    ['unsafe ticket', makeAcknowledgement({ ticket: Number.MAX_SAFE_INTEGER + 1 })],
    ['wrong symbol', makeAcknowledgement({ symbol: 'GBPUSD' })],
    ['wrong status', makeAcknowledgement({ status: 'success' })],
    ['NaN time', makeAcknowledgement({ time: Number.NaN })],
    ['infinite time', makeAcknowledgement({ time: Number.POSITIVE_INFINITY })],
    ['negative time', makeAcknowledgement({ time: -1 })],
    ['zero time', makeAcknowledgement({ time: 0 })],
    ['fractional time', makeAcknowledgement({ time: 1784800000.5 })],
    ['unsafe time', makeAcknowledgement({ time: Number.MAX_SAFE_INTEGER + 1 })],
    ['millisecond-like time', makeAcknowledgement({ time: Date.now() })], // Milliseconds instead of seconds.
    ['string current echo', makeAcknowledgement({ sl: '1.0825' })], // A number written as text.
    ['string canonical echo', makeAcknowledgement({ price_sl: '1.0825' })], // A number written as text.
    ['alias mismatch', makeAcknowledgement({ price_sl: 1.0826 })], // sl and price_sl disagree.
    ['submitted-value mismatch', makeAcknowledgement({ sl: 1.0826, price_sl: 1.0826 })], // Not what we sent.
    ['missing positive echo', makeAcknowledgement({ tp: null, price_tp: null })], // We SET a TP, the answer says removed.
  ];

  for (const [label, value] of invalidCases) {
    assert.throws(
      () => parseSetAcknowledgement(value),
      // The error must be the "unclear result" error, with status 200.
      (error: unknown) => (
        error instanceof AmbiguousModifyPositionOutcomeError &&
        error.status === 200
      ),
      label, // Shown in the failure message, to name the case that failed.
    );
  }
});

// When we REMOVE SL/TP, the answer must say null. A 0 in the answer is refused.
test('strict acknowledgement parser rejects numeric zero for a clear acknowledgement', () => {
  assert.throws(
    () => parseModifyPositionAck(
      makeAcknowledgement({
        sl: 0,
        price_sl: 0,
        tp: null,
        price_tp: null,
      }),
      {
        ticket: EXPECTED_TICKET,
        symbol: EXPECTED_SYMBOL,
        request: {
          price_sl: 0,
          price_tp: 0,
        },
      },
    ),
    AmbiguousModifyPositionOutcomeError,
  );
});

// Reading the server's error answers.
test('structured modify errors retain unknown future fields and reject malformed envelopes', () => {
  // The spaces are trimmed, and the extra fields (request_id, details) are kept.
  const parsed = parseModifyPositionError({
    error: ' STALE_QUOTE ',
    message: ' Quote is stale. ',
    request_id: 'request-123',
    details: { quote_age_ms: 1500 },
  });
  assert.deepEqual(parsed, {
    error: 'STALE_QUOTE',
    message: 'Quote is stale.',
    request_id: 'request-123',
    details: { quote_age_ms: 1500 },
  });
  // The result is locked against changes.
  assert.equal(Object.isFrozen(parsed), true);

  // An unknown (future) error code is accepted as it is, with its extra fields.
  const unknownCode = parseModifyPositionError({
    error: 'FUTURE_BACKEND_CODE',
    message: 'A future error.',
    retryable: false,
  });
  assert.equal(unknownCode?.error, 'FUTURE_BACKEND_CODE');
  assert.equal(unknownCode?.retryable, false);

  // Broken error answers give back null.
  for (const malformed of [
    null,
    [],
    'error',
    {},
    { error: '', message: 'message' }, // An empty code.
    { error: 'INVALID_INPUT', message: '' }, // An empty message.
    { error: 400, message: 'message' }, // The code is a number.
    { error: 'INVALID_INPUT', message: 400 }, // The message is a number.
  ]) {
    assert.equal(parseModifyPositionError(malformed), null);
  }
});

// Reading SL/TP from the fresh list of trades: a valid number stays as it is,
// "nothing" (null, undefined or 0) becomes 0, and broken values throw.
test('reconciliation normalization maps clear values to zero and rejects malformed SL/TP levels', () => {
  assert.equal(normalizeReconciledProtectionValue(1.0825), 1.0825);
  assert.equal(normalizeReconciledProtectionValue(null), 0);
  assert.equal(normalizeReconciledProtectionValue(undefined), 0);
  assert.equal(normalizeReconciledProtectionValue(0), 0);
  // A negative number, a number written as text, not-a-number, endless.
  for (const malformed of [
    -1,
    '1.0825',
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ]) {
    assert.throws(
      () => normalizeReconciledProtectionValue(malformed),
      AmbiguousModifyPositionOutcomeError,
    );
  }
});
