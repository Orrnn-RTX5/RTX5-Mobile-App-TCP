// =============================================================================
// FILE: src/services/tradingPolicy.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `checkOrderPolicy` in `tradingPolicy.ts`. Verifies that:
//     1. Traditional instruments with `trade_mode` enforce visibility,
//        enabled status, direction restrictions (`trade_mode: 2` blocks `'buy'`),
//        and volume min/max/step rules.
//     2. Contract v3 instruments with `enabled: true` and omitted `trade_mode`
//        allow both `'buy'` and `'sell'`, while explicit restrictive modes
//        (`0`, `3`, `null`, `''`, `'unknown'`) or non-boolean `enabled` values
//        are rejected.
//     3. Wire trading modes written as numbers, numeric strings, or case/separator
//        variants (`' full '`, `'LONGONLY'`, `'long_only'`, `'SHORTONLY'`,
//        `'short_only'`, `tradeMode: '4'`) are normalized and enforced.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/tradingPolicy.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and `checkOrderPolicy`.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkOrderPolicy } from './tradingPolicy';

// Baseline tradable instrument fixture (`trade_mode: 4`, volume `0.01..10` step `0.01`).
const instrument = { symbol: 'EURUSD.pro', trade_mode: 4, volume_min: .01, volume_max: 10, volume_step: .01 };

// TEST 1: Verifies volume bounds/step, instrument visibility/trade_mode, and account `trading_enabled` checks.
test('account symbols require visibility, trading mode and exact volume restrictions', () => {
  // Valid 0.02 buy order returns `null` (allowed).
  assert.equal(checkOrderPolicy(instrument, .02, 'buy', {}), null);

  // Zero, below-min, off-step, above-max, and `NaN` volumes return an error string.
  for (const volume of [0, .001, .015, 11, NaN]) assert.ok(checkOrderPolicy(instrument, volume, 'buy', {}));

  // Null instrument, `visible: false`, disabled/close-only/missing `trade_mode`, or missing `volume_min` return an error string.
  for (const restricted of [null, { ...instrument, visible: false }, { ...instrument, trade_mode: 0 }, { ...instrument, trade_mode: 3 }, { ...instrument, trade_mode: undefined }, { ...instrument, volume_min: undefined }]) assert.ok(checkOrderPolicy(restricted, .02, 'buy', {}));

  // Disabled account (`trading_enabled: false`) or short-only mode (`trade_mode: 2` on `'buy'`) returns an error string.
  assert.ok(checkOrderPolicy(instrument, .02, 'buy', { trading_enabled: false }));
  assert.ok(checkOrderPolicy({ ...instrument, trade_mode: 2 }, .02, 'buy', {}));
});

// TEST 2: Verifies contract v3 instruments where `enabled: true` authorizes trading when `trade_mode` is omitted.
test('enabled contract v3 instruments do not require the omitted trade_mode field', () => {
  const btc = { symbol: 'BTCUSD', enabled: true, min_volume: .01, max_volume: 100, volume_step: .01 };

  // Both `'buy'` and `'sell'` pass when `enabled: true` and `trade_mode` is omitted.
  for (const side of ['buy', 'sell']) assert.equal(checkOrderPolicy(btc, .05, side, { status: 'active' }), null);

  // Non-true `enabled` values without `trade_mode` are rejected.
  for (const enabled of [undefined, false, 'true', 1]) {
    assert.ok(checkOrderPolicy({ ...btc, enabled }, .05, 'buy', {}));
  }

  // An explicit restrictive `trade_mode` is never overridden by `enabled: true`.
  for (const trade_mode of [0, 3, null, '', 'unknown']) {
    assert.ok(checkOrderPolicy({ ...btc, trade_mode }, .05, 'buy', {}), `explicit mode ${trade_mode} must not be overridden by enabled`);
  }

  // Visibility, `trade_enabled: false`, missing volume bounds, off-step volume, and disabled accounts still reject.
  for (const restricted of [
    { ...btc, visible: false }, { ...btc, trade_enabled: false },
    { ...btc, min_volume: undefined }, { ...btc, volume_step: undefined },
  ]) assert.ok(checkOrderPolicy(restricted, .05, 'buy', {}));

  assert.ok(checkOrderPolicy(btc, .015, 'buy', {}));
  assert.ok(checkOrderPolicy(btc, .05, 'buy', { trading_enabled: false }));
});

// TEST 3: Verifies normalization of numeric/string `trade_mode` and `tradeMode` values and long-only / short-only side checks.
test('wire trading modes normalize numeric strings and case while retaining side restrictions', () => {
  // Full trading mode variants allow both `'buy'` and `'sell'`.
  for (const trade_mode of [4, '4', ' full ', 'FULL', 'Enabled', 'BOTH']) {
    for (const side of ['buy', 'sell']) assert.equal(checkOrderPolicy({ ...instrument, trade_mode }, .05, side, {}), null);
  }

  // Long-only variants allow `'buy'` and reject `'sell'`.
  for (const trade_mode of [1, '1', 'LONGONLY', 'long_only']) {
    assert.equal(checkOrderPolicy({ ...instrument, trade_mode }, .05, 'buy', {}), null);
    assert.ok(checkOrderPolicy({ ...instrument, trade_mode }, .05, 'sell', {}));
  }

  // Short-only variants allow `'sell'` and reject `'buy'`.
  for (const trade_mode of [2, '2', 'SHORTONLY', 'short_only']) {
    assert.equal(checkOrderPolicy({ ...instrument, trade_mode }, .05, 'sell', {}), null);
    assert.ok(checkOrderPolicy({ ...instrument, trade_mode }, .05, 'buy', {}));
  }

  // CamelCase `tradeMode: '4'` is also accepted.
  assert.equal(checkOrderPolicy({ ...instrument, trade_mode: undefined, tradeMode: '4' }, .05, 'buy', {}), null);

  // Disabled, close-only, boolean, `NaN`, or out-of-range modes are rejected.
  for (const trade_mode of ['0', '3', 'disabled', 'closeonly', true, NaN, 5]) {
    assert.ok(checkOrderPolicy({ ...instrument, trade_mode }, .05, 'buy', {}));
  }
});
