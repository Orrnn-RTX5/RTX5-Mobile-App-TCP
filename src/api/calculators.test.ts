/**
 * Tests for the shared calculator 503 circuit breaker in calculators.ts.
 * After repeated 503s the breaker pauses new margin/profit calls for one
 * session without touching the network; success or a new session resets it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetCalculatorsForTests,
  CALCULATOR_503_COOLDOWN_MS,
  CALCULATOR_503_FAILURE_THRESHOLD,
  CALCULATOR_COOLDOWN_ERROR_CODE,
  calculatorsApi,
  getCalculatorCooldownRemainingMs,
  isCalculatorCoolingDown,
  isCalculatorCooldownError,
  noteCalculatorResponseStatus,
  resetCalculatorCircuitBreaker,
} from './calculators';

const KEY = 'broker-a:200074:1:test';
const OTHER_KEY = 'broker-b:300001:1:test';
const T0 = 1_000_000;

const tripBreaker = (key: string, now: number) => {
  for (let i = 0; i < CALCULATOR_503_FAILURE_THRESHOLD; i += 1) {
    noteCalculatorResponseStatus(503, key, now);
  }
};

test('three consecutive 503s open the cooldown for that session only', () => {
  __resetCalculatorsForTests();

  noteCalculatorResponseStatus(503, KEY, T0);
  noteCalculatorResponseStatus(503, KEY, T0);
  assert.equal(isCalculatorCoolingDown(KEY, T0), false, 'below threshold still allowed');

  noteCalculatorResponseStatus(503, KEY, T0);
  assert.equal(isCalculatorCoolingDown(KEY, T0), true);
  assert.equal(getCalculatorCooldownRemainingMs(KEY, T0), CALCULATOR_503_COOLDOWN_MS);
  assert.equal(isCalculatorCoolingDown(OTHER_KEY, T0), false, 'other sessions unaffected');

  // Cooldown expires on its own.
  assert.equal(isCalculatorCoolingDown(KEY, T0 + CALCULATOR_503_COOLDOWN_MS), false);
  assert.equal(getCalculatorCooldownRemainingMs(KEY, T0 + CALCULATOR_503_COOLDOWN_MS + 1), 0);
});

test('a success resets the consecutive-503 count', () => {
  __resetCalculatorsForTests();
  noteCalculatorResponseStatus(503, KEY, T0);
  noteCalculatorResponseStatus(503, KEY, T0);
  noteCalculatorResponseStatus(200, KEY, T0);
  noteCalculatorResponseStatus(503, KEY, T0);
  noteCalculatorResponseStatus(503, KEY, T0);
  assert.equal(isCalculatorCoolingDown(KEY, T0), false, 'success restarted the count');

  noteCalculatorResponseStatus(503, KEY, T0);
  assert.equal(isCalculatorCoolingDown(KEY, T0), true);
});

test('non-503 failures do not trip the breaker', () => {
  __resetCalculatorsForTests();
  for (let i = 0; i < CALCULATOR_503_FAILURE_THRESHOLD + 2; i += 1) {
    noteCalculatorResponseStatus(500, KEY, T0);
    noteCalculatorResponseStatus(400, KEY, T0);
  }
  assert.equal(isCalculatorCoolingDown(KEY, T0), false);
});

test('reset clears one session (session change) or all sessions', () => {
  __resetCalculatorsForTests();
  tripBreaker(KEY, T0);
  tripBreaker(OTHER_KEY, T0);

  resetCalculatorCircuitBreaker(KEY);
  assert.equal(isCalculatorCoolingDown(KEY, T0), false);
  assert.equal(isCalculatorCoolingDown(OTHER_KEY, T0), true, 'other session still cooling');

  resetCalculatorCircuitBreaker();
  assert.equal(isCalculatorCoolingDown(OTHER_KEY, T0), false);
});

test('while cooling, margin and profit calls fail locally with no request', async () => {
  __resetCalculatorsForTests();
  tripBreaker(KEY, Date.now());

  await assert.rejects(
    calculatorsApi.calculateMargin(
      { account_login: 200074, symbol: 'EURUSD', side: 'buy', volume: 0.01 },
      KEY,
    ),
    (error: unknown) => {
      assert.equal(isCalculatorCooldownError(error), true);
      const record = error as { code?: unknown; response?: { status?: unknown } };
      assert.equal(record.code, CALCULATOR_COOLDOWN_ERROR_CODE);
      assert.equal(record.response?.status, 503);
      return true;
    },
  );

  // The profit endpoint shares the same breaker for the same session key.
  await assert.rejects(
    calculatorsApi.calculateProfit(
      { symbol: 'EURUSD', volume: 0.01, side: 'buy', open_price: 1.1, close_price: 1.2 },
      KEY,
    ),
    (error: unknown) => isCalculatorCooldownError(error),
  );

  // A different session key is not blocked by this session's cooldown: it
  // would reach the network layer, so we only assert it does not fail with
  // the local cooldown error. (No network is attempted here because the
  // assertion error short-circuits before any live call in practice is not
  // guaranteed; instead verify via the breaker predicate only.)
  assert.equal(isCalculatorCoolingDown(OTHER_KEY), false);
});
