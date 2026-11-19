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
// Checks that fail the test when something is wrong.
import assert from 'node:assert/strict';

// Declares one test.
import test from 'node:test';

// The code under test.
import {
  // Error thrown when an SL/TP modification response is unclear and needs reconciliation.
  AmbiguousModifyPositionOutcomeError,

  // Validates and strips an SL/TP request object.
  normalizeModifyPositionRequest,

  // Validates a positive safe integer path segment (ticket or login).
  normalizePositiveSafeIntegerPathSegment,

  // Normalizes a reconciled SL/TP value from the open-positions list.
  normalizeReconciledProtectionValue,

  // Strictly validates an HTTP 200 SL/TP modification acknowledgement.
  parseModifyPositionAck,

  // Safely parses a structured SL/TP modification error body.
  parseModifyPositionError,

  // Request payload type (`{ price_sl?, price_tp? }`).
  type ModifyPositionRequest,

// Import from ./modifyPositionWire.ts.
} from './modifyPositionWire.ts';

// The ticket and the symbol of the trade used in most tests.
// The symbol is written "EUR/USD" on purpose, while the server answers below
// say "EURUSD": this checks that symbols are compared in their standard form.
// Sample valid broker ticket number.
const EXPECTED_TICKET = 123456;

// Sample symbol with a slash (`'EUR/USD'`), which normalizes to `'EURUSD'`.
const EXPECTED_SYMBOL = 'EUR/USD';

/**
 * Builds a VALID server answer for "SL 1.0825 and TP 1.091 were set".
 * `overrides` replaces or adds fields, to make a broken answer for a test.
 */
// Helper that builds a valid baseline HTTP 200 acknowledgement object with optional `overrides`.
const makeAcknowledgement = (
  // Optional fields to override on the baseline acknowledgement.
  overrides: Record<string, unknown> = {},

// Returns a raw acknowledgement object for testing `parseModifyPositionAck`.
): Record<string, unknown> => ({
  // Echoed position ticket.
  ticket: EXPECTED_TICKET,

  // Echoed canonical symbol.
  symbol: 'EURUSD',

  // Required status literal `'modified'`.
  status: 'modified',

  // Unix time in seconds (the "_" signs only help reading).
  time: 1_784_800_000,

  // Echoed short-name SL.
  sl: 1.0825,

  // Echoed canonical-name SL.
  price_sl: 1.0825,

  // Echoed short-name TP.
  tp: 1.091,

  // Echoed canonical-name TP.
  price_tp: 1.091,

  // Spread any test-specific field overrides last.
  ...overrides,

// End of `makeAcknowledgement`.
});

/**
 * Checks `value` as the answer to the request "set SL 1.0825 and TP 1.091"
 * for ticket 123456 / "EUR/USD".
 */
// Shorthand helper that parses `value` against the standard `{ price_sl: 1.0825, price_tp: 1.091 }` request.
const parseSetAcknowledgement = (value: unknown) => parseModifyPositionAck(value, {
  // Expected position ticket.
  ticket: EXPECTED_TICKET,

  // Expected position symbol (`'EUR/USD'`).
  symbol: EXPECTED_SYMBOL,

  // Expected request payload setting both SL and TP.
  request: {
    // Submitted Stop Loss price.
    price_sl: 1.0825,

    // Submitted Take Profit price.
    price_tp: 1.091,

  // End of `request`.
  },

// End of `parseSetAcknowledgement`.
});

// The ticket / account check: good values are accepted, bad ones throw.
test('position identifiers normalize only positive JavaScript-safe decimal integers', () => {
  // Spaces around the text are ignored.
  assert.deepEqual(
    // Normalize `' 123456 '` with outer spaces.
    normalizePositiveSafeIntegerPathSegment(' 123456 ', 'Position ticket'),

    // Expect `{ numeric: 123456, path: '123456' }`.
    { numeric: 123456, path: '123456' },

  // End of `assert.deepEqual`.
  );

  // The biggest number that JavaScript holds exactly is still accepted.
  assert.deepEqual(
    // Normalize `Number.MAX_SAFE_INTEGER`.
    normalizePositiveSafeIntegerPathSegment(Number.MAX_SAFE_INTEGER, 'Position ticket'),
    {
      // Numeric form equals `Number.MAX_SAFE_INTEGER`.
      numeric: Number.MAX_SAFE_INTEGER,

      // Path form equals its decimal string.
      path: String(Number.MAX_SAFE_INTEGER),
    },

  // End of `assert.deepEqual`.
  );

  // Each of these must throw a TypeError: empty, zero, negative, a fraction,
  // the short form "1e3", letters, and one more than the safe maximum.
  for (const invalid of [
    // Empty string.
    '',

    // Zero as string.
    '0',

    // Negative integer string.
    '-1',

    // Decimal fraction string.
    '1.5',

    // Scientific notation string.
    '1e3',

    // Non-numeric text.
    'ticket-123',

    // Unsafe integer above `Number.MAX_SAFE_INTEGER`.
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    // Verify `normalizePositiveSafeIntegerPathSegment` throws a `TypeError`.
    assert.throws(
      // Call with the invalid input.
      () => normalizePositiveSafeIntegerPathSegment(invalid, 'Position ticket'),

      // Must be a `TypeError`.
      TypeError,

      // Failure message if it did not throw.
      `expected ${String(invalid)} to be rejected`,

    // End of `assert.throws`.
    );

  // End of invalid inputs loop.
  }

// End of test.
});

// Cleaning a request: 0 stays 0 (it means "remove"), and extra fields are dropped.
test('modify request normalization preserves literal zero and strips forbidden extra fields', () => {
  // A request with three extra fields that must NOT be sent.
  const normalized = normalizeModifyPositionRequest({
    // Clear SL using literal `0`.
    price_sl: 0,

    // Set TP to `1.091`.
    price_tp: 1.091,

    // Extra forbidden field `login`.
    login: 900001,

    // Extra forbidden field `symbol`.
    symbol: 'EURUSD',

    // Extra forbidden field `revision`.
    revision: 42,

  // Cast so TypeScript lets us pass extra fields in the test.
  } as ModifyPositionRequest & Record<string, unknown>);

  // Only price_sl and price_tp are left, with their values unchanged ...
  assert.deepEqual(normalized, {
    // `0` was preserved.
    price_sl: 0,

    // `1.091` was preserved.
    price_tp: 1.091,
  });

  // Verify no extra keys survived on the normalized object.
  assert.deepEqual(Object.keys(normalized).sort(), ['price_sl', 'price_tp']);

  // ... the result is locked against changes ...
  assert.equal(Object.isFrozen(normalized), true);

  // ... and its JSON text is exactly this.
  assert.equal(JSON.stringify(normalized), '{"price_sl":0,"price_tp":1.091}');

  // A request with only `price_sl: null` keeps only that field (`null` = remove).
  assert.deepEqual(normalizeModifyPositionRequest({ price_sl: null }), {
    // Only `price_sl: null` is present.
    price_sl: null,
  });

  // A request with only `price_tp: 1.095` keeps only that field.
  assert.deepEqual(normalizeModifyPositionRequest({ price_tp: 1.095 }), {
    // Only `price_tp: 1.095` is present.
    price_tp: 1.095,
  });

// End of test.
});

// Bad requests: each one must throw a TypeError.
test('modify request normalization rejects empty, non-number, non-finite, and negative values', () => {
  // List of invalid request payloads.
  const invalidRequests: unknown[] = [
    // No field at all.
    {},

    // A field with `undefined` instead of a number or `null`.
    { price_sl: undefined },

    // An empty text.
    { price_sl: '', price_tp: 1.09 },

    // A number written as text.
    { price_sl: '1.08', price_tp: 1.09 },

    // Not a number (`NaN`).
    { price_sl: Number.NaN, price_tp: 1.09 },

    // Positive infinity.
    { price_sl: Number.POSITIVE_INFINITY, price_tp: 1.09 },

    // Negative infinity.
    { price_sl: 1.08, price_tp: Number.NEGATIVE_INFINITY },

    // A negative SL.
    { price_sl: -0.01, price_tp: 1.09 },

    // A negative TP.
    { price_sl: 1.08, price_tp: -0.01 },
  ];

  // Every invalid request must throw a `TypeError`.
  for (const value of invalidRequests) {
    // Check that `normalizeModifyPositionRequest` throws `TypeError`.
    assert.throws(
      // Call with the invalid request.
      () => normalizeModifyPositionRequest(value as ModifyPositionRequest),

      // Expected error class.
      TypeError,

    // End of `assert.throws`.
    );

  // End of loop.
  }

// End of test.
});

// Good answers that must be accepted.
test('strict acknowledgement parser accepts exact set and null-clear echoes only', () => {
  // 1) Both values set, and the answer repeats both: the result is equal to
  //    the answer, and it is locked against changes.
  const setAck = parseSetAcknowledgement(makeAcknowledgement());

  // Matches the baseline acknowledgement object.
  assert.deepEqual(setAck, makeAcknowledgement());

  // Result is frozen with `Object.freeze`.
  assert.equal(Object.isFrozen(setAck), true);

  // 2) SL removed (sent 0, the answer says null) and TP set. The ticket is
  //    given as text and the symbol in lower case: both still match.
  const mixedAck = parseModifyPositionAck(
    // Server echoes `null` for cleared SL and `1.091` for TP.
    makeAcknowledgement({
      // Short-name SL is `null`.
      sl: null,

      // Canonical-name SL is `null`.
      price_sl: null,
    }),
    {
      // Ticket passed as string `'123456'`.
      ticket: String(EXPECTED_TICKET),

      // Symbol passed in lowercase `'eurusd'`.
      symbol: 'eurusd',

      // Request cleared SL with `0` and set TP to `1.091`.
      request: {
        // Clear SL.
        price_sl: 0,

        // Set TP.
        price_tp: 1.091,
      },
    },

  // End of `parseModifyPositionAck`.
  );

  // Verify `sl` is `null`.
  assert.equal(mixedAck.sl, null);

  // Verify `price_sl` is `null`.
  assert.equal(mixedAck.price_sl, null);

  // Verify `tp` is `1.091`.
  assert.equal(mixedAck.tp, 1.091);

  // Verify `price_tp` is `1.091`.
  assert.equal(mixedAck.price_tp, 1.091);

  // 3) Both removed (sent 0 for both, the answer says null for both).
  const clearAck = parseModifyPositionAck(
    // Server echoes `null` for all four SL/TP keys.
    makeAcknowledgement({
      // Short-name SL cleared.
      sl: null,

      // Canonical-name SL cleared.
      price_sl: null,

      // Short-name TP cleared.
      tp: null,

      // Canonical-name TP cleared.
      price_tp: null,
    }),
    {
      // Expected ticket.
      ticket: EXPECTED_TICKET,

      // Expected symbol.
      symbol: EXPECTED_SYMBOL,

      // Request cleared both SL and TP using `0`.
      request: {
        // Clear SL.
        price_sl: 0,

        // Clear TP.
        price_tp: 0,
      },
    },

  // End of `parseModifyPositionAck`.
  );

  // Verify `sl` is `null`.
  assert.equal(clearAck.sl, null);

  // Verify `tp` is `null`.
  assert.equal(clearAck.tp, null);

  // 4) Only the SL was sent, and the answer holds only price_sl: the result
  //    has the SL under both names, and no TP at all.
  const partialAck = parseModifyPositionAck(
    {
      // Echoed ticket.
      ticket: EXPECTED_TICKET,

      // Echoed symbol.
      symbol: 'EURUSD',

      // Required status literal.
      status: 'modified',

      // Echoed Unix timestamp in seconds.
      time: 1_784_800_001,

      // Server echoed only canonical `price_sl`.
      price_sl: 1.083,
    },
    {
      // Expected ticket.
      ticket: EXPECTED_TICKET,

      // Expected symbol.
      symbol: EXPECTED_SYMBOL,

      // Request touched only `price_sl`.
      request: { price_sl: 1.083 },
    },

  // End of `parseModifyPositionAck`.
  );

  // Verify the normalized acknowledgement populates both `sl` and `price_sl` and omits TP.
  assert.deepEqual(partialAck, {
    // Ticket.
    ticket: EXPECTED_TICKET,

    // Symbol.
    symbol: 'EURUSD',

    // Status.
    status: 'modified',

    // Timestamp.
    time: 1_784_800_001,

    // Populated short-name SL.
    sl: 1.083,

    // Populated canonical-name SL.
    price_sl: 1.083,
  });

  // 5) Only the TP was removed (sent null), and the answer holds only tp: null.
  const partialClearAck = parseModifyPositionAck(
    {
      // Echoed ticket.
      ticket: EXPECTED_TICKET,

      // Echoed symbol.
      symbol: 'EURUSD',

      // Required status literal.
      status: 'modified',

      // Echoed Unix timestamp in seconds.
      time: 1_784_800_002,

      // Server echoed only short-name `tp: null`.
      tp: null,
    },
    {
      // Expected ticket.
      ticket: EXPECTED_TICKET,

      // Expected symbol.
      symbol: EXPECTED_SYMBOL,

      // Request cleared only `price_tp`.
      request: { price_tp: null },
    },

  // End of `parseModifyPositionAck`.
  );

  // Verify `tp` is `null`.
  assert.equal(partialClearAck.tp, null);

  // Verify `price_tp` is also populated as `null`.
  assert.equal(partialClearAck.price_tp, null);

// End of test.
});

// Bad answers: each one must throw AmbiguousModifyPositionOutcomeError with
// status 200 ("the server said OK, but the answer is unclear").
test('strict acknowledgement parser rejects ambiguous HTTP 200 body shapes and echoes', () => {
  // Build a valid baseline acknowledgement.
  const base = makeAcknowledgement();

  // `missingTp` = `base` without tp and price_tp.
  // (The "_" names are not used; they only take those two fields out.)
  const {
    // Omit `tp`.
    tp: _omittedTp,

    // Omit `price_tp`.
    price_tp: _omittedPriceTp,

    // Copy remaining properties into `missingTp`.
    ...missingTp
  } = base;

  // `missingRequiredTime` = `base` without time.
  const { time: _omittedTime, ...missingRequiredTime } = base;

  // An EMPTY object whose parent ("prototype") is `base`: it only inherits
  // the fields, it does not own them.
  const inheritedOnly = Object.create(base) as Record<string, unknown>;

  // A list of `[name of the case, bad answer]`.
  const invalidCases: ReadonlyArray<readonly [string, unknown]> = [
    // Null body.
    ['null', null],

    // Array body instead of plain object.
    ['array', [base]],

    // The answer wrapped inside another `{ data }` object.
    ['wrapper', { data: base }],

    // Required fields only on prototype, not own properties.
    ['inherited required fields', inheritedOnly],

    // Missing required `time` property.
    ['missing required key', missingRequiredTime],

    // We sent a TP, but the answer does not mention `tp` or `price_tp`.
    ['missing touched echo', missingTp],

    // Ticket in response does not match submitted ticket.
    ['wrong ticket', makeAcknowledgement({ ticket: EXPECTED_TICKET + 1 })],

    // Ticket in response exceeds `Number.MAX_SAFE_INTEGER`.
    ['unsafe ticket', makeAcknowledgement({ ticket: Number.MAX_SAFE_INTEGER + 1 })],

    // Symbol in response does not match submitted symbol.
    ['wrong symbol', makeAcknowledgement({ symbol: 'GBPUSD' })],

    // Status is `'success'` instead of `'modified'`.
    ['wrong status', makeAcknowledgement({ status: 'success' })],

    // `time` is `NaN`.
    ['NaN time', makeAcknowledgement({ time: Number.NaN })],

    // `time` is `Infinity`.
    ['infinite time', makeAcknowledgement({ time: Number.POSITIVE_INFINITY })],

    // `time` is negative.
    ['negative time', makeAcknowledgement({ time: -1 })],

    // `time` is `0`.
    ['zero time', makeAcknowledgement({ time: 0 })],

    // `time` is a fractional number instead of an integer.
    ['fractional time', makeAcknowledgement({ time: 1784800000.5 })],

    // `time` exceeds `Number.MAX_SAFE_INTEGER`.
    ['unsafe time', makeAcknowledgement({ time: Number.MAX_SAFE_INTEGER + 1 })],

    // Milliseconds (`Date.now()`) instead of Unix seconds.
    ['millisecond-like time', makeAcknowledgement({ time: Date.now() })],

    // Short-name `sl` written as a string instead of a number.
    ['string current echo', makeAcknowledgement({ sl: '1.0825' })],

    // Canonical-name `price_sl` written as a string instead of a number.
    ['string canonical echo', makeAcknowledgement({ price_sl: '1.0825' })],

    // `sl` (`1.0825`) and `price_sl` (`1.0826`) disagree with each other.
    ['alias mismatch', makeAcknowledgement({ price_sl: 1.0826 })],

    // Echoed SL (`1.0826`) does not match submitted SL (`1.0825`).
    ['submitted-value mismatch', makeAcknowledgement({ sl: 1.0826, price_sl: 1.0826 })],

    // We SET a TP (`1.091`), but the answer says `null` (removed).
    ['missing positive echo', makeAcknowledgement({ tp: null, price_tp: null })],
  ];

  // Every invalid case must throw `AmbiguousModifyPositionOutcomeError` with `status === 200`.
  for (const [label, value] of invalidCases) {
    // Verify `parseSetAcknowledgement(value)` throws the expected error.
    assert.throws(
      // Run parser on the invalid payload.
      () => parseSetAcknowledgement(value),

      // The error must be the "unclear result" error, with status 200.
      (error: unknown) => (
        error instanceof AmbiguousModifyPositionOutcomeError &&
        error.status === 200
      ),

      // Shown in the failure message, to name the case that failed.
      label,

    // End of `assert.throws`.
    );

  // End of invalid cases loop.
  }

// End of test.
});

// When we REMOVE SL/TP, the answer must say null. A 0 in the answer is refused.
test('strict acknowledgement parser rejects numeric zero for a clear acknowledgement', () => {
  // Verify that echoing numeric `0` instead of `null` on a clear request throws `AmbiguousModifyPositionOutcomeError`.
  assert.throws(
    // Call `parseModifyPositionAck` with `sl: 0, price_sl: 0` for a clear request (`price_sl: 0`).
    () => parseModifyPositionAck(
      // Server erroneously echoed `0` instead of `null` for `sl`/`price_sl`.
      makeAcknowledgement({
        // Numeric 0 instead of `null`.
        sl: 0,

        // Numeric 0 instead of `null`.
        price_sl: 0,

        // Valid `null` for `tp`.
        tp: null,

        // Valid `null` for `price_tp`.
        price_tp: null,
      }),
      {
        // Expected ticket.
        ticket: EXPECTED_TICKET,

        // Expected symbol.
        symbol: EXPECTED_SYMBOL,

        // Both SL and TP were requested to be cleared (`0`).
        request: {
          // Clear SL.
          price_sl: 0,

          // Clear TP.
          price_tp: 0,
        },
      },
    ),

    // Must throw `AmbiguousModifyPositionOutcomeError`.
    AmbiguousModifyPositionOutcomeError,

  // End of `assert.throws`.
  );

// End of test.
});

// Reading the server's error answers.
test('structured modify errors retain unknown future fields and reject malformed envelopes', () => {
  // The spaces are trimmed, and the extra fields (request_id, details) are kept.
  const parsed = parseModifyPositionError({
    // Error code with outer whitespace.
    error: ' STALE_QUOTE ',

    // Error message with outer whitespace.
    message: ' Quote is stale. ',

    // Extra field `request_id`.
    request_id: 'request-123',

    // Extra nested object `details`.
    details: { quote_age_ms: 1500 },
  });

  // Verify `error` and `message` are trimmed and extra fields are preserved.
  assert.deepEqual(parsed, {
    // Trimmed error code.
    error: 'STALE_QUOTE',

    // Trimmed message.
    message: 'Quote is stale.',

    // Preserved `request_id`.
    request_id: 'request-123',

    // Preserved `details`.
    details: { quote_age_ms: 1500 },
  });

  // The result is locked against changes.
  assert.equal(Object.isFrozen(parsed), true);

  // An unknown (future) error code is accepted as it is, with its extra fields.
  const unknownCode = parseModifyPositionError({
    // Future error code not in `KnownModifyPositionErrorCode`.
    error: 'FUTURE_BACKEND_CODE',

    // Human-readable message.
    message: 'A future error.',

    // Extra boolean flag.
    retryable: false,
  });

  // Verify the future error code is preserved.
  assert.equal(unknownCode?.error, 'FUTURE_BACKEND_CODE');

  // Verify the extra `retryable` property is preserved.
  assert.equal(unknownCode?.retryable, false);

  // Broken error answers give back null.
  for (const malformed of [
    // Null payload.
    null,

    // Array payload.
    [],

    // Plain string payload.
    'error',

    // Empty object missing `error` and `message`.
    {},

    // Empty `error` code string.
    { error: '', message: 'message' },

    // Empty `message` string.
    { error: 'INVALID_INPUT', message: '' },

    // Numeric `error` instead of string.
    { error: 400, message: 'message' },

    // Numeric `message` instead of string.
    { error: 'INVALID_INPUT', message: 400 },
  ]) {
    // Verify `parseModifyPositionError` returns `null` for each malformed input.
    assert.equal(parseModifyPositionError(malformed), null);

  // End of malformed inputs loop.
  }

// End of test.
});

// Reading SL/TP from the fresh list of trades: a valid number stays as it is,
// "nothing" (null, undefined or 0) becomes 0, and broken values throw.
test('reconciliation normalization maps clear values to zero and rejects malformed SL/TP levels', () => {
  // Positive number stays unchanged.
  assert.equal(normalizeReconciledProtectionValue(1.0825), 1.0825);

  // `null` maps to `0` (cleared).
  assert.equal(normalizeReconciledProtectionValue(null), 0);

  // `undefined` maps to `0` (cleared).
  assert.equal(normalizeReconciledProtectionValue(undefined), 0);

  // `0` stays `0` (cleared).
  assert.equal(normalizeReconciledProtectionValue(0), 0);

  // A negative number, a number written as text, not-a-number, endless.
  for (const malformed of [
    // Negative price.
    -1,

    // String price.
    '1.0825',

    // NaN.
    Number.NaN,

    // Infinity.
    Number.POSITIVE_INFINITY,
  ]) {
    // Each malformed reconciled value must throw `AmbiguousModifyPositionOutcomeError`.
    assert.throws(
      // Call `normalizeReconciledProtectionValue` with the malformed value.
      () => normalizeReconciledProtectionValue(malformed),

      // Expected error class.
      AmbiguousModifyPositionOutcomeError,

    // End of `assert.throws`.
    );

  // End of loop.
  }

// End of test.
});
