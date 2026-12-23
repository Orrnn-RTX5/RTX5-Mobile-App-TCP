// Pure Node tests for the protection metrics helpers and palette tokens
// used by the modify position sheet. No React Native rendering is needed.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  PROTECTION_PRESET_PIPS,
  computePresetProtectionPrice,
  computeProtectionImpact,
  computeProtectionPipStep,
  computeRiskRewardRatio,
  formatConciseViolationHint,
  type ProtectionImpactMetrics,
  type RiskRewardMetrics,
} from '../utils/protectionMetrics';
import {
  getModifyPositionPalette,
  type ModifyPositionPalette,
} from '../theme';

// Floating point prices are compared with a small tolerance.
function approx(actual: number, expected: number, tolerance = 1e-6): void {
  assert.ok(
    Number.isFinite(actual),
    `expected a finite number, got ${actual}`,
  );
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`,
  );
}

// Unwraps an impact result, failing the test clearly when it is null.
function mustImpact(result: ProtectionImpactMetrics | null): ProtectionImpactMetrics {
  if (result === null) {
    assert.fail('expected protection impact metrics, got null');
  }
  return result;
}

// Unwraps a risk reward result, failing the test clearly when it is null.
function mustRiskReward(result: RiskRewardMetrics | null): RiskRewardMetrics {
  if (result === null) {
    assert.fail('expected risk reward metrics, got null');
  }
  return result;
}

// ---------------------------------------------------------------------------
// Preset pip values and the pip step size
// ---------------------------------------------------------------------------

test('PROTECTION_PRESET_PIPS is exactly [10, 25, 50, 100]', () => {
  assert.deepEqual([...PROTECTION_PRESET_PIPS], [10, 25, 50, 100]);
});

test('computeProtectionPipStep gives 0.0001 for a 5 digit FX symbol', () => {
  approx(computeProtectionPipStep(5), 0.0001, 1e-12);
  approx(computeProtectionPipStep(5, null), 0.0001, 1e-12);
  approx(computeProtectionPipStep(5, undefined), 0.0001, 1e-12);
});

test('computeProtectionPipStep gives 0.01 for a 3 digit JPY symbol', () => {
  approx(computeProtectionPipStep(3), 0.01, 1e-12);
});

test('computeProtectionPipStep gives 0.001 for a 4 digit symbol', () => {
  approx(computeProtectionPipStep(4), 0.001, 1e-12);
});

test('computeProtectionPipStep gives 0.10 for 2 digit XAUUSD', () => {
  approx(computeProtectionPipStep(2), 0.10, 1e-12);
  approx(computeProtectionPipStep(2, 0.01), 0.10, 1e-12);
});

test('computeProtectionPipStep does not multiply by ten below 2 digits', () => {
  // One digit and zero digit instruments keep a one point pip.
  approx(computeProtectionPipStep(1), 0.1, 1e-12);
  approx(computeProtectionPipStep(0), 1, 1e-12);
});

test('computeProtectionPipStep uses a custom tick size as the base step', () => {
  // A 0.05 tick on a 2 digit symbol makes a 0.5 pip.
  approx(computeProtectionPipStep(2, 0.05), 0.5, 1e-12);
  // Below 2 digits the custom tick is used as-is, without the times ten.
  approx(computeProtectionPipStep(1, 0.05), 0.05, 1e-12);
  approx(computeProtectionPipStep(0, 0.05), 0.05, 1e-12);
});

test('computeProtectionPipStep falls back correctly when digits is null', () => {
  approx(computeProtectionPipStep(null), 0.01, 1e-12);
  // A known tick size still wins, but there is no times ten without digits.
  approx(computeProtectionPipStep(null, 0.05), 0.05, 1e-12);
});

test('computeProtectionPipStep ignores a missing or non positive tick size', () => {
  approx(computeProtectionPipStep(5, 0), 0.0001, 1e-12);
  approx(computeProtectionPipStep(5, -0.01), 0.0001, 1e-12);
  approx(computeProtectionPipStep(2, 0), 0.10, 1e-12);
});

// ---------------------------------------------------------------------------
// Preset protection prices
// ---------------------------------------------------------------------------

test('computePresetProtectionPrice covers all four side and role mixes on EURUSD', () => {
  const base = { pips: 10, refPrice: 1.0881, digits: 5 };
  // BUY stop loss sits below the reference price.
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'BUY', role: 'SL' }),
    '1.08710',
  );
  // BUY take profit sits above the reference price.
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'BUY', role: 'TP' }),
    '1.08910',
  );
  // SELL stop loss sits above the reference price.
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'SELL', role: 'SL' }),
    '1.08910',
  );
  // SELL take profit sits below the reference price.
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'SELL', role: 'TP' }),
    '1.08710',
  );
});

test('computePresetProtectionPrice covers all four mixes on 2 digit XAUUSD', () => {
  // 25 pips at 0.10 per pip is a 2.50 move from 3782.65.
  const base = { pips: 25, refPrice: 3782.65, digits: 2 };
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'BUY', role: 'SL' }),
    '3780.15',
  );
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'BUY', role: 'TP' }),
    '3785.15',
  );
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'SELL', role: 'SL' }),
    '3785.15',
  );
  assert.equal(
    computePresetProtectionPrice({ ...base, side: 'SELL', role: 'TP' }),
    '3780.15',
  );
});

test('computePresetProtectionPrice scales with every preset pip value', () => {
  const cases: Array<[number, string]> = [
    [10, '1.08710'],
    [25, '1.08560'],
    [50, '1.08310'],
    [100, '1.07810'],
  ];
  for (const [pips, expected] of cases) {
    assert.equal(
      computePresetProtectionPrice({
        side: 'BUY',
        role: 'SL',
        pips,
        refPrice: 1.0881,
        digits: 5,
      }),
      expected,
      `pips=${pips}`,
    );
  }
});

test('computePresetProtectionPrice enforces the stops level as a floor', () => {
  // 200 points is 0.00200, wider than the 10 pip preset of 0.0010.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 1.0881,
      digits: 5,
      stopsLevel: 200,
    }),
    '1.08610',
  );
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'TP',
      pips: 10,
      refPrice: 1.0881,
      digits: 5,
      stopsLevel: 250,
    }),
    '1.09060',
  );
  // 150 points on XAUUSD is 1.50, wider than the 10 pip preset of 1.00.
  assert.equal(
    computePresetProtectionPrice({
      side: 'SELL',
      role: 'SL',
      pips: 10,
      refPrice: 3782.65,
      digits: 2,
      stopsLevel: 150,
    }),
    '3784.15',
  );
});

test('computePresetProtectionPrice keeps the preset when stops level is smaller', () => {
  // 50 points (0.00050) is inside the 10 pip preset (0.0010), so the preset wins.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 1.0881,
      digits: 5,
      stopsLevel: 50,
    }),
    '1.08710',
  );
  // A zero or missing stops level never shrinks the preset distance.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 1.0881,
      digits: 5,
      stopsLevel: 0,
    }),
    '1.08710',
  );
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 1.0881,
      digits: 5,
      stopsLevel: null,
    }),
    '1.08710',
  );
});

test('computePresetProtectionPrice rounds outward on a coarse 0.05 tick', () => {
  // Raw BUY stop from 3782.67 is 3777.67, rounded down to the 0.05 grid.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 3782.67,
      digits: 2,
      tickSize: 0.05,
    }),
    '3777.65',
  );
  // Raw BUY target from 3782.67 is 3787.67, rounded up to the 0.05 grid.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'TP',
      pips: 10,
      refPrice: 3782.67,
      digits: 2,
      tickSize: 0.05,
    }),
    '3787.70',
  );
  assert.equal(
    computePresetProtectionPrice({
      side: 'SELL',
      role: 'SL',
      pips: 10,
      refPrice: 3782.67,
      digits: 2,
      tickSize: 0.05,
    }),
    '3787.70',
  );
  assert.equal(
    computePresetProtectionPrice({
      side: 'SELL',
      role: 'TP',
      pips: 10,
      refPrice: 3782.67,
      digits: 2,
      tickSize: 0.05,
    }),
    '3777.65',
  );
});

test('computePresetProtectionPrice rounds outward on a coarse 0.25 tick', () => {
  // Raw BUY stop is 3757.65, rounded down to 3757.50 on a 0.25 grid.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 10,
      refPrice: 3782.65,
      digits: 2,
      tickSize: 0.25,
    }),
    '3757.50',
  );
  // Raw BUY target is 3807.65, rounded up to 3807.75 on a 0.25 grid.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'TP',
      pips: 10,
      refPrice: 3782.65,
      digits: 2,
      tickSize: 0.25,
    }),
    '3807.75',
  );
});

test('computePresetProtectionPrice returns null for invalid inputs', () => {
  const base = { side: 'BUY' as const, role: 'SL' as const, pips: 10, refPrice: 1.0881, digits: 5 };
  assert.equal(computePresetProtectionPrice({ ...base, refPrice: 0 }), null);
  assert.equal(computePresetProtectionPrice({ ...base, refPrice: -1.0881 }), null);
  assert.equal(computePresetProtectionPrice({ ...base, refPrice: Number.NaN }), null);
  assert.equal(computePresetProtectionPrice({ ...base, pips: 0 }), null);
  assert.equal(computePresetProtectionPrice({ ...base, pips: -25 }), null);
  assert.equal(computePresetProtectionPrice({ ...base, pips: Number.NaN }), null);
  assert.equal(computePresetProtectionPrice({ ...base, digits: null }), null);
});

test('computePresetProtectionPrice returns null when the price would cross zero', () => {
  // 20000 pips from 1.08810 goes far below zero.
  assert.equal(
    computePresetProtectionPrice({
      side: 'BUY',
      role: 'SL',
      pips: 20000,
      refPrice: 1.0881,
      digits: 5,
    }),
    null,
  );
  // 200 pips from a price of 10.00 on a 2 digit symbol also crosses zero.
  assert.equal(
    computePresetProtectionPrice({
      side: 'SELL',
      role: 'TP',
      pips: 200,
      refPrice: 10,
      digits: 2,
    }),
    null,
  );
});

// ---------------------------------------------------------------------------
// Protection impact: exact broker tick value path
// ---------------------------------------------------------------------------

test('computeProtectionImpact uses tick size and tick value for a BUY stop loss', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  // 500 ticks away from the open price at $1 per tick is a $500 loss.
  approx(result.estAmount as number, -500);
  assert.equal(result.estSign, '-');
  approx(result.pointsFromMarket, 500, 1e-9);
  approx(result.pipsFromMarket, 50, 1e-9);
});

test('computeProtectionImpact tick path scales with volume', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 2,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(result.estAmount as number, -1000);
  assert.equal(result.estSign, '-');
});

test('computeProtectionImpact tick path gives profit on a BUY take profit', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.0981,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(result.estAmount as number, 1000);
  assert.equal(result.estSign, '+');
  approx(result.pointsFromMarket, 1000, 1e-9);
  approx(result.pipsFromMarket, 100, 1e-9);
});

test('computeProtectionImpact tick path mirrors the signs for SELL', () => {
  const stopLoss = mustImpact(computeProtectionImpact({
    side: 'SELL',
    role: 'SL',
    targetPrice: 1.0931,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  // A SELL stop above the open price loses money when it triggers.
  approx(stopLoss.estAmount as number, -500);
  assert.equal(stopLoss.estSign, '-');

  const takeProfit = mustImpact(computeProtectionImpact({
    side: 'SELL',
    role: 'TP',
    targetPrice: 1.0781,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  // A SELL target below the open price makes money when it triggers.
  approx(takeProfit.estAmount as number, 1000);
  assert.equal(takeProfit.estSign, '+');
});

test('computeProtectionImpact reports a trailed stop loss in profit as positive', () => {
  // The BUY stop was trailed above the open price, so triggering pays out.
  const buyTrailed = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0901,
    openPrice: 1.0881,
    refPrice: 1.0901,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(buyTrailed.estAmount as number, 200);
  assert.equal(buyTrailed.estSign, '+');

  const sellTrailed = mustImpact(computeProtectionImpact({
    side: 'SELL',
    role: 'SL',
    targetPrice: 1.0861,
    openPrice: 1.0881,
    refPrice: 1.0861,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(sellTrailed.estAmount as number, 200);
  assert.equal(sellTrailed.estSign, '+');
});

test('computeProtectionImpact tick path works on XAUUSD numbers', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 3802.65,
    openPrice: 3782.65,
    refPrice: 3782.65,
    volume: 1,
    digits: 2,
    tickSize: 0.01,
    tickValue: 1,
    contractSize: null,
    symbol: 'XAUUSD',
  }));
  // 20.00 move divided by a 0.01 tick at $1 per tick is $2000.
  approx(result.estAmount as number, 2000);
  assert.equal(result.estSign, '+');
  approx(result.pointsFromMarket, 2000, 1e-9);
  approx(result.pipsFromMarket, 200, 1e-9);
});

test('computeProtectionImpact prefers tick economics over contract size', () => {
  // Contract math would give -500, tick math with $2 per tick gives -1000.
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 2,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  approx(result.estAmount as number, -1000);
  assert.equal(result.estSign, '-');
});

// ---------------------------------------------------------------------------
// Protection impact: contract size fallback
// ---------------------------------------------------------------------------

test('computeProtectionImpact contract fallback works for USD quoted EURUSD', () => {
  const stopLoss = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  // 0.00500 move times 100000 units is a $500 loss.
  approx(stopLoss.estAmount as number, -500);
  assert.equal(stopLoss.estSign, '-');

  const halfLot = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.0981,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 0.5,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  // 0.01000 move times 100000 units times half a lot is a $500 profit.
  approx(halfLot.estAmount as number, 500);
  assert.equal(halfLot.estSign, '+');
});

test('computeProtectionImpact contract fallback works for XAUUSD', () => {
  const takeProfit = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 3802.65,
    openPrice: 3782.65,
    refPrice: 3782.65,
    volume: 1,
    digits: 2,
    tickSize: null,
    tickValue: null,
    contractSize: 100,
    symbol: 'XAUUSD',
  }));
  // 20.00 move times a contract size of 100 is a $2000 profit.
  approx(takeProfit.estAmount as number, 2000);
  assert.equal(takeProfit.estSign, '+');

  const sellStop = mustImpact(computeProtectionImpact({
    side: 'SELL',
    role: 'SL',
    targetPrice: 3792.65,
    openPrice: 3782.65,
    refPrice: 3782.65,
    volume: 0.5,
    digits: 2,
    tickSize: null,
    tickValue: null,
    contractSize: 100,
    symbol: 'XAUUSD',
  }));
  // 10.00 against the SELL side times 100 times half a lot is a $500 loss.
  approx(sellStop.estAmount as number, -500);
  assert.equal(sellStop.estSign, '-');
});

test('computeProtectionImpact contract fallback divides JPY quotes by the reference price', () => {
  const stopLoss = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 124,
    openPrice: 125,
    refPrice: 125,
    volume: 1,
    digits: 3,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'USDJPY',
  }));
  // 1.000 move times 100000 is 100000 yen, divided by 125 is $800 lost.
  approx(stopLoss.estAmount as number, -800);
  assert.equal(stopLoss.estSign, '-');
  approx(stopLoss.pointsFromMarket, 1000, 1e-9);
  approx(stopLoss.pipsFromMarket, 100, 1e-9);

  const takeProfit = mustImpact(computeProtectionImpact({
    side: 'SELL',
    role: 'TP',
    targetPrice: 124,
    openPrice: 125,
    refPrice: 125,
    volume: 1,
    digits: 3,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'USDJPY',
  }));
  approx(takeProfit.estAmount as number, 800);
  assert.equal(takeProfit.estSign, '+');
});

test('computeProtectionImpact JPY detection is case insensitive and uses ref price', () => {
  // Open price differs from ref price on purpose: the division must use ref.
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 124,
    openPrice: 125,
    refPrice: 100,
    volume: 1,
    digits: 3,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'usdjpy',
  }));
  // 1.000 against the open price is 100000 yen, divided by ref 100 is $1000.
  approx(result.estAmount as number, -1000);
  assert.equal(result.estSign, '-');
});

test('computeProtectionImpact returns no estimate when economics are unknown', () => {
  const unknown = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  // Distance is still known even though no dollar amount can be estimated.
  assert.equal(unknown.estAmount, null);
  assert.equal(unknown.estSign, '');
  approx(unknown.pointsFromMarket, 500, 1e-9);
  approx(unknown.pipsFromMarket, 50, 1e-9);
});

test('computeProtectionImpact needs both tick size and tick value for tick math', () => {
  const noTickValue = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: null,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  assert.equal(noTickValue.estAmount, null);
  assert.equal(noTickValue.estSign, '');

  const noTickSize = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.0981,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: null,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  assert.equal(noTickSize.estAmount, null);
  assert.equal(noTickSize.estSign, '');
});

test('computeProtectionImpact gives no estimate for zero volume', () => {
  const tickPath = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 0,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  assert.equal(tickPath.estAmount, null);
  assert.equal(tickPath.estSign, '');

  const contractPath = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 0,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  assert.equal(contractPath.estAmount, null);
  assert.equal(contractPath.estSign, '');

  const negativeVolume = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: -1,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'EURUSD',
  }));
  assert.equal(negativeVolume.estAmount, null);
  assert.equal(negativeVolume.estSign, '');
});

// ---------------------------------------------------------------------------
// Protection impact: points, pips, anchor and invalid inputs
// ---------------------------------------------------------------------------

test('computeProtectionImpact points and pips match the instrument digits', () => {
  // EURUSD: a 0.00500 move is 500 points and 50 pips.
  const eur = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.0931,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(eur.pointsFromMarket, 500, 1e-9);
  approx(eur.pipsFromMarket, 50, 1e-9);

  // XAUUSD: a 5.00 move is 500 points and 50 pips at 0.10 per pip.
  const xau = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 3787.65,
    openPrice: 3782.65,
    refPrice: 3782.65,
    volume: 1,
    digits: 2,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'XAUUSD',
  }));
  approx(xau.pointsFromMarket, 500, 1e-9);
  approx(xau.pipsFromMarket, 50, 1e-9);

  // USDJPY: a 1.000 move is 1000 points and 100 pips at 0.01 per pip.
  const jpy = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 126,
    openPrice: 125,
    refPrice: 125,
    volume: 1,
    digits: 3,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'USDJPY',
  }));
  approx(jpy.pointsFromMarket, 1000, 1e-9);
  approx(jpy.pipsFromMarket, 100, 1e-9);
});

test('computeProtectionImpact pips keep one decimal place', () => {
  // A 0.00015 move is 15 points and 1.5 pips on a 5 digit symbol.
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.08825,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(result.pointsFromMarket, 15, 1e-9);
  approx(result.pipsFromMarket, 1.5, 1e-9);
});

test('computeProtectionImpact handles null digits for points and pips', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: null,
    tickSize: null,
    tickValue: null,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  // Points need digits, pips fall back to a 0.01 step.
  assert.equal(result.pointsFromMarket, 0);
  approx(result.pipsFromMarket, 0.5, 1e-9);
});

test('computeProtectionImpact uses the reference price when open price is missing', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'SL',
    targetPrice: 1.0831,
    openPrice: 0,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(result.estAmount as number, -500);
  assert.equal(result.estSign, '-');
});

test('computeProtectionImpact gives a blank sign at zero distance', () => {
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 1.0881,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  }));
  approx(result.estAmount as number, 0);
  assert.equal(result.estSign, '');
  assert.equal(result.pointsFromMarket, 0);
  assert.equal(result.pipsFromMarket, 0);
});

test('computeProtectionImpact returns null for invalid target or reference prices', () => {
  const base = {
    side: 'BUY' as const,
    role: 'SL' as const,
    targetPrice: 1.0831,
    openPrice: 1.0881,
    refPrice: 1.0881,
    volume: 1,
    digits: 5,
    tickSize: 0.00001,
    tickValue: 1,
    contractSize: null,
    symbol: 'EURUSD',
  };
  assert.equal(computeProtectionImpact({ ...base, targetPrice: 0 }), null);
  assert.equal(computeProtectionImpact({ ...base, targetPrice: -1 }), null);
  assert.equal(computeProtectionImpact({ ...base, refPrice: 0 }), null);
  assert.equal(computeProtectionImpact({ ...base, refPrice: -1 }), null);
});

// ---------------------------------------------------------------------------
// Risk to reward ratio
// ---------------------------------------------------------------------------

test('computeRiskRewardRatio gives 1 : 2.0 for a valid BUY setup', () => {
  const result = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0831,
    tpPrice: 1.0981,
  }));
  approx(result.ratio, 2, 1e-9);
  assert.equal(result.label, '1 : 2.0');
  // Risk share is one third of the total distance, reward the other two thirds.
  approx(result.slShare, 1 / 3, 1e-9);
  approx(result.tpShare, 2 / 3, 1e-9);
  approx(result.slShare + result.tpShare, 1, 1e-12);
});

test('computeRiskRewardRatio gives 1 : 2.0 for a valid SELL setup', () => {
  const result = mustRiskReward(computeRiskRewardRatio({
    side: 'SELL',
    anchorPrice: 1.0881,
    slPrice: 1.0931,
    tpPrice: 1.0781,
  }));
  approx(result.ratio, 2, 1e-9);
  assert.equal(result.label, '1 : 2.0');
  approx(result.slShare, 1 / 3, 1e-9);
  approx(result.tpShare, 2 / 3, 1e-9);
});

test('computeRiskRewardRatio gives 1 : 0.5 when reward is half the risk', () => {
  const buy = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0781,
    tpPrice: 1.0931,
  }));
  approx(buy.ratio, 0.5, 1e-9);
  assert.equal(buy.label, '1 : 0.5');

  const sell = mustRiskReward(computeRiskRewardRatio({
    side: 'SELL',
    anchorPrice: 1.0881,
    slPrice: 1.0981,
    tpPrice: 1.0831,
  }));
  approx(sell.ratio, 0.5, 1e-9);
  assert.equal(sell.label, '1 : 0.5');
});

test('computeRiskRewardRatio rounds the label to an integer at ten or more', () => {
  const twelve = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0871,
    tpPrice: 1.1001,
  }));
  approx(twelve.ratio, 12, 1e-9);
  assert.equal(twelve.label, '1 : 12');

  // Exactly ten still uses the integer label form.
  const ten = mustRiskReward(computeRiskRewardRatio({
    side: 'SELL',
    anchorPrice: 1.0881,
    slPrice: 1.0891,
    tpPrice: 1.0781,
  }));
  approx(ten.ratio, 10, 1e-9);
  assert.equal(ten.label, '1 : 10');
});

test('computeRiskRewardRatio splits shares evenly at a one to one ratio', () => {
  const result = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0831,
    tpPrice: 1.0931,
  }));
  approx(result.ratio, 1, 1e-9);
  assert.equal(result.label, '1 : 1.0');
  approx(result.slShare, 0.5, 1e-9);
  approx(result.tpShare, 0.5, 1e-9);
});

test('computeRiskRewardRatio clamps the stop loss share to at most 0.85', () => {
  // Risk is ten times the reward here, so the raw share would be 0.909.
  const result = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0781,
    tpPrice: 1.0891,
  }));
  approx(result.ratio, 0.1, 1e-9);
  assert.equal(result.label, '1 : 0.1');
  assert.equal(result.slShare, 0.85);
  approx(result.tpShare, 0.15, 1e-12);
  approx(result.slShare + result.tpShare, 1, 1e-12);
});

test('computeRiskRewardRatio clamps the stop loss share to at least 0.15', () => {
  // Reward is twelve times the risk, so the raw share would be about 0.077.
  const result = mustRiskReward(computeRiskRewardRatio({
    side: 'BUY',
    anchorPrice: 1.0881,
    slPrice: 1.0871,
    tpPrice: 1.1001,
  }));
  assert.equal(result.slShare, 0.15);
  approx(result.tpShare, 0.85, 1e-12);
  approx(result.slShare + result.tpShare, 1, 1e-12);
});

test('computeRiskRewardRatio returns null when a level is on the wrong side', () => {
  // BUY stop loss above the anchor price has negative risk.
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 1.0931, tpPrice: 1.0981,
  }), null);
  // BUY take profit below the anchor price has negative reward.
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 1.0831, tpPrice: 1.0781,
  }), null);
  // SELL stop loss below the anchor price has negative risk.
  assert.equal(computeRiskRewardRatio({
    side: 'SELL', anchorPrice: 1.0881, slPrice: 1.0831, tpPrice: 1.0781,
  }), null);
  // SELL take profit above the anchor price has negative reward.
  assert.equal(computeRiskRewardRatio({
    side: 'SELL', anchorPrice: 1.0881, slPrice: 1.0931, tpPrice: 1.0981,
  }), null);
});

test('computeRiskRewardRatio returns null for zero distance or invalid prices', () => {
  // Stop loss exactly at the anchor gives zero risk.
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 1.0881, tpPrice: 1.0981,
  }), null);
  // Take profit exactly at the anchor gives zero reward.
  assert.equal(computeRiskRewardRatio({
    side: 'SELL', anchorPrice: 1.0881, slPrice: 1.0931, tpPrice: 1.0881,
  }), null);
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 0, slPrice: 1.0831, tpPrice: 1.0981,
  }), null);
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 0, tpPrice: 1.0981,
  }), null);
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 1.0831, tpPrice: 0,
  }), null);
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: -1.0881, slPrice: 1.0831, tpPrice: 1.0981,
  }), null);
  assert.equal(computeRiskRewardRatio({
    side: 'BUY', anchorPrice: 1.0881, slPrice: 1.0831, tpPrice: Number.NaN,
  }), null);
});

// ---------------------------------------------------------------------------
// Concise violation hints
// ---------------------------------------------------------------------------

test('formatConciseViolationHint strips the SL price prefix and capitalizes', () => {
  assert.equal(
    formatConciseViolationHint('SL 3,900.00 must be below Bid 3,782.65'),
    'Must be below Bid 3,782.65',
  );
  assert.equal(
    formatConciseViolationHint('SL 1.08810 must be above Ask 1.08810'),
    'Must be above Ask 1.08810',
  );
});

test('formatConciseViolationHint strips the TP price prefix and capitalizes', () => {
  assert.equal(
    formatConciseViolationHint('TP 1.08810 must be above Bid 1.08810'),
    'Must be above Bid 1.08810',
  );
  assert.equal(
    formatConciseViolationHint('TP 3,900.00 must be below Ask 3,782.65'),
    'Must be below Ask 3,782.65',
  );
});

test('formatConciseViolationHint leaves messages without a prefix intact', () => {
  assert.equal(
    formatConciseViolationHint('Stop Loss cannot be negative'),
    'Stop Loss cannot be negative',
  );
  assert.equal(
    formatConciseViolationHint('Take Profit cannot be negative'),
    'Take Profit cannot be negative',
  );
  assert.equal(
    formatConciseViolationHint('Price must be greater than zero'),
    'Price must be greater than zero',
  );
});

test('formatConciseViolationHint returns null for null and empty input', () => {
  assert.equal(formatConciseViolationHint(null), null);
  assert.equal(formatConciseViolationHint(''), null);
});

test('formatConciseViolationHint keeps an already capitalized remainder unchanged', () => {
  assert.equal(
    formatConciseViolationHint('SL 1.08810 Must be below Bid 1.08800'),
    'Must be below Bid 1.08800',
  );
});

test('formatConciseViolationHint returns the original when nothing follows the price', () => {
  // Only whitespace follows the price, so there is nothing shorter to show.
  assert.equal(
    formatConciseViolationHint('SL 3,900.00 '),
    'SL 3,900.00 ',
  );
});

// ---------------------------------------------------------------------------
// Institutional palette tokens
// ---------------------------------------------------------------------------

// Every institutional token added for the redesigned sheet.
const INSTITUTIONAL_TOKENS: ReadonlyArray<keyof ModifyPositionPalette> = [
  'heroBuyGradientStart',
  'heroBuyGradientEnd',
  'heroSellGradientStart',
  'heroSellGradientEnd',
  'heroBorder',
  'heroDivider',
  'sideBuyBg',
  'sideBuyBorder',
  'sideBuyText',
  'sideSellBg',
  'sideSellBorder',
  'sideSellText',
  'slSurfaceBg',
  'slSurfaceBorder',
  'slSoftBadgeBg',
  'slSoftBadgeText',
  'tpSurfaceBg',
  'tpSurfaceBorder',
  'tpSoftBadgeBg',
  'tpSoftBadgeText',
  'stepperBtnBg',
  'segmentTrackBg',
  'segmentActiveBg',
  'segmentActiveBorder',
  'presetChipBg',
  'presetChipBorder',
  'presetChipText',
  'metricPillBg',
  'metricPillBorder',
  'primaryCtaGradientStart',
  'primaryCtaGradientEnd',
  'primaryCtaBorder',
  'primaryCtaDisabledBg',
  'primaryCtaDisabledBorder',
  'primaryCtaDisabledText',
  'dockBg',
  'dockTopBorder',
  'statusLiveDot',
  'rrTrackBg',
  'rrBadgeBg',
  'rrBadgeBorder',
  'rrBadgeText',
  'inlineErrorText',
  'profitText',
  'lossText',
];

test('institutional palette tokens are non empty strings in dark mode', () => {
  const dark = getModifyPositionPalette(true);
  for (const token of INSTITUTIONAL_TOKENS) {
    const value = dark[token];
    assert.equal(typeof value, 'string', `${token} should be a string in dark mode`);
    assert.ok(value.length > 0, `${token} should not be empty in dark mode`);
  }
});

test('institutional palette tokens are non empty strings in light mode', () => {
  const light = getModifyPositionPalette(false);
  for (const token of INSTITUTIONAL_TOKENS) {
    const value = light[token];
    assert.equal(typeof value, 'string', `${token} should be a string in light mode`);
    assert.ok(value.length > 0, `${token} should not be empty in light mode`);
  }
});

test('every palette token is a non empty string in both modes', () => {
  for (const isDark of [true, false]) {
    const palette = getModifyPositionPalette(isDark);
    const modeLabel = isDark ? 'dark' : 'light';
    for (const [token, value] of Object.entries(palette)) {
      assert.equal(typeof value, 'string', `${token} should be a string in ${modeLabel} mode`);
      assert.ok(
        (value as string).length > 0,
        `${token} should not be empty in ${modeLabel} mode`,
      );
    }
  }
});

test('dark and light palettes differ on surface and text tokens', () => {
  const dark = getModifyPositionPalette(true);
  const light = getModifyPositionPalette(false);
  const differingTokens: ReadonlyArray<keyof ModifyPositionPalette> = [
    'sheetBg',
    'titleText',
    'metaText',
    'dockBg',
    'dockTopBorder',
    'heroBuyGradientStart',
    'heroBuyGradientEnd',
    'heroSellGradientStart',
    'heroSellGradientEnd',
    'sideBuyBg',
    'sideSellBg',
    'sideBuyText',
    'sideSellText',
    'slSurfaceBg',
    'slSurfaceBorder',
    'slSoftBadgeText',
    'tpSurfaceBg',
    'tpSurfaceBorder',
    'tpSoftBadgeText',
    'segmentTrackBg',
    'segmentActiveBg',
    'presetChipBg',
    'metricPillBg',
    'primaryCtaGradientStart',
    'primaryCtaGradientEnd',
    'primaryCtaDisabledBg',
    'primaryCtaDisabledText',
    'statusLiveDot',
    'rrBadgeBg',
    'rrBadgeText',
    'inlineErrorText',
  ];
  for (const token of differingTokens) {
    assert.notEqual(
      dark[token],
      light[token],
      `${token} should differ between dark and light mode`,
    );
  }
});

test('palette spot values match the app GDark and GLight design tokens', () => {
  const dark = getModifyPositionPalette(true);
  const light = getModifyPositionPalette(false);
  assert.equal(dark.dockBg, '#121212');
  assert.equal(light.dockBg, '#F2F4F8');
  assert.equal(dark.statusLiveDot, '#22C55E');
  assert.equal(light.statusLiveDot, '#16A34A');
  assert.equal(dark.inlineErrorText, '#FCA5A5');
  assert.equal(light.inlineErrorText, '#DC2626');
  assert.equal(dark.primaryCtaGradientStart, '#5B95FF');
  assert.equal(light.primaryCtaGradientStart, '#2563EB');
});

test('enterprise Modify Position layout removes graph, renders PositionContextStrip hero, and uses zero drop shadows or elevation', () => {
  const modalSource = readFileSync(path.join(featureDir, 'ModifyPositionModal.tsx'), 'utf8');
  const formSource = readFileSync(path.join(featureDir, 'ModifyPositionForm.tsx'), 'utf8');
  const quoteStripSource = readFileSync(path.join(featureDir, 'LiveQuoteStrip.tsx'), 'utf8');
  const heroSource = readFileSync(path.join(featureDir, 'PositionContextStrip.tsx'), 'utf8');

  // Graph is completely removed from ModifyPositionModal.tsx.
  assert.doesNotMatch(modalSource, /MiniTickChart/);
  assert.doesNotMatch(modalSource, /fitChartButton/);
  assert.doesNotMatch(modalSource, /showMiniChart/);

  // Executive PositionContextStrip hero card is actively rendered.
  assert.match(modalSource, /<PositionContextStrip/);
  assert.doesNotMatch(heroSource, /\bSL\s*\/\s*TP\b/);

  // Institutional flat-hairline surfaces: zero drop shadows and zero Android card elevation.
  for (const [name, src] of [
    ['ModifyPositionModal.tsx', modalSource],
    ['ModifyPositionForm.tsx', formSource],
    ['LiveQuoteStrip.tsx', quoteStripSource],
    ['PositionContextStrip.tsx', heroSource],
  ] as const) {
    assert.doesNotMatch(src, /shadowColor|shadowOpacity|shadowRadius|shadowOffset/, `${name} must not render drop shadows`);
    assert.doesNotMatch(src, /elevation:\s*[1-9]/, `${name} must not render Android card elevation`);
  }
});

test('Minimalist SL/TP section omits Note, points inputs, and RISK PROTECTION heading while preserving live financial impact telemetry', () => {
  const formSource = readFileSync(path.join(featureDir, 'ModifyPositionForm.tsx'), 'utf8');
  const heroSource = readFileSync(path.join(featureDir, 'PositionContextStrip.tsx'), 'utf8');
  const quoteStripSource = readFileSync(path.join(featureDir, 'LiveQuoteStrip.tsx'), 'utf8');

  // Note (Comment) row and points sub-inputs are omitted from the rendered UI (props voided for compatibility).
  assert.ok(formSource.includes('void commentInput;'), 'commentInput prop kept compatible via void');
  assert.ok(formSource.includes('void onCommentChange;'), 'onCommentChange prop kept compatible via void');
  assert.ok(formSource.includes('void slPointsDisplay;'), 'slPointsDisplay prop kept compatible via void');
  assert.ok(formSource.includes('void tpPointsDisplay;'), 'tpPointsDisplay prop kept compatible via void');
  assert.ok(formSource.includes('void pointsDisabled;'), 'pointsDisabled prop kept compatible via void');
  assert.ok(formSource.includes('void onSlPointsChange;'), 'onSlPointsChange prop kept compatible via void');
  assert.ok(formSource.includes('void onTpPointsChange;'), 'onTpPointsChange prop kept compatible via void');
  assert.ok(!formSource.includes('Optional order note'), 'Note input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Comment"'), 'Comment input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Stop Loss points"'), 'SL points input must not be rendered');
  assert.ok(!formSource.includes('accessibilityLabel="Take Profit points"'), 'TP points input must not be rendered');
  assert.ok(!heroSource.includes('pts'), 'PositionContextStrip must omit pts delta');
  assert.ok(!quoteStripSource.includes('pts'), 'LiveQuoteStrip must omit pts spread');

  // Financial impact telemetry (`slImpact` / `tpImpact`) stays actively wired and rendered (never voided).
  assert.doesNotMatch(formSource, /void\s+(slImpact|tpImpact)\b/);
  assert.ok(formSource.includes('formatProtectionImpactSummary(slImpact,'), 'SL impact telemetry must be formatted');
  assert.ok(formSource.includes('formatProtectionImpactSummary(tpImpact,'), 'TP impact telemetry must be formatted');
  assert.ok(formSource.includes('slImpactSummary'), 'SL impact readout must be rendered');
  assert.ok(formSource.includes('tpImpactSummary'), 'TP impact readout must be rendered');

  // Omits decorative section headings ("PROTECTION LIMITS" / "RISK PROTECTION") and guards adjustsFontSizeToFit to iOS.
  assert.doesNotMatch(formSource, /PROTECTION LIMITS/);
  assert.doesNotMatch(formSource, /RISK PROTECTION/);
  assert.doesNotMatch(formSource, /adjustsFontSizeToFit(?!=\{Platform\.OS === 'ios'\})/);
});

test('buy and sell surfaces differ inside each palette mode', () => {
  for (const isDark of [true, false]) {
    const palette = getModifyPositionPalette(isDark);
    const modeLabel = isDark ? 'dark' : 'light';
    assert.notEqual(
      palette.heroBuyGradientStart,
      palette.heroSellGradientStart,
      `hero gradients should differ in ${modeLabel} mode`,
    );
    assert.notEqual(
      palette.sideBuyBg,
      palette.sideSellBg,
      `side backgrounds should differ in ${modeLabel} mode`,
    );
    assert.notEqual(
      palette.slSurfaceBg,
      palette.tpSurfaceBg,
      `SL and TP surfaces should differ in ${modeLabel} mode`,
    );
    assert.notEqual(
      palette.slSoftBadgeBg,
      palette.tpSoftBadgeBg,
      `SL and TP badges should differ in ${modeLabel} mode`,
    );
  }
});

// ---------------------------------------------------------------------------
// Source hygiene: no raw Pressable import from react-native
// ---------------------------------------------------------------------------

const featureDir = path.resolve(__dirname, '..');
const SOURCE_FILES_WITHOUT_RAW_PRESSABLE = [
  'PositionContextStrip.tsx',
  'LiveQuoteStrip.tsx',
  'MiniTickChart.tsx',
  'ModifyPositionForm.tsx',
  'ModifyPositionModal.tsx',
] as const;

for (const fileName of SOURCE_FILES_WITHOUT_RAW_PRESSABLE) {
  test(`${fileName} does not import raw Pressable from react-native`, () => {
    const source = readFileSync(path.join(featureDir, fileName), 'utf8');
    // Collect the braces of every named import from react-native.
    const rnImports = [
      ...source.matchAll(
        /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]react-native['"]/g,
      ),
    ];
    // Sanity guard: the check is meaningless if no react-native import was found.
    assert.ok(
      rnImports.length >= 1,
      `${fileName} should have at least one named react-native import`,
    );
    for (const match of rnImports) {
      // A whole word match, so FastPressable from the UI kit never trips this.
      assert.ok(
        !/\bPressable\b/.test(match[1]),
        `${fileName} must not import raw Pressable from react-native`,
      );
    }
  });
}

test('computeProtectionImpact clamps implausible crypto contract sizes to 1 coin', () => {
  // A generic backend default of 100 must never inflate a BTC estimate:
  // 1000.00 move * 1 coin * 0.01 lots = $10, not $1000.
  const result = mustImpact(computeProtectionImpact({
    side: 'BUY',
    role: 'TP',
    targetPrice: 65000,
    openPrice: 64000,
    refPrice: 64000,
    volume: 0.01,
    digits: 2,
    tickSize: null,
    tickValue: null,
    contractSize: 100000,
    symbol: 'BTCUSD',
  }));
  approx(result.estAmount as number, 10);
  assert.equal(result.estSign, '+');
});
