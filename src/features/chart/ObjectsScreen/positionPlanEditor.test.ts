// =============================================================================
// FILE: positionPlanEditor.test.ts
//
// Tests for the position plan editor helpers (positionPlanEditor.ts). A "long position" or "short
// position" drawing is a planning tool on the chart: it marks an entry price and a target price
// for a trade idea (long = buy, short = sell). On the Objects screen the user can also set a stop
// loss (SL, the price where the trade would be closed with a loss), an account size and a risk
// percent. The editor then works out the risk/reward ratio and how big the trade should be.
//
// How it checks: it runs the real helper functions on sample long and short drawings and compares
// the numbers. Nothing is drawn on screen. It protects these rules: only position drawings use the
// editor, the default stop mirrors the target distance, the money math is right, edits move the
// right points, cleared fields are not saved, a stop on the wrong side gives no ratio, and typed
// numbers are read and shown the same way every time.
// =============================================================================

// Node's built-in test runner and strict assert helpers, plus the editor functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PersistedChartDrawing } from '../drawingPersistence';
import {
  applyPositionPlanPatch,
  drawingSupportsPositionPlanEditor,
  formatPositionPlanNumber,
  formatPositionPlanRiskReward,
  getPositionPlanEditorValues,
  parsePositionPlanNumber,
  parsePositionPlanRiskPercent,
  resetPositionPlan,
} from './positionPlanEditor';

// A sample long (buy) plan: entry at 90 (first point) and target at 94 (second point). In the
// drawing data, a long position uses the kind name "prediction".
const baseLong: PersistedChartDrawing = {
  id: 'long_1',
  kind: 'prediction',
  label: 'Position 1',
  hidden: false,
  points: [
    { time: 1, price: 90 },
    { time: 3, price: 94 },
  ],
};

// A sample short (sell) plan: entry at 94 and target at 90 (the price is expected to fall).
const baseShort: PersistedChartDrawing = {
  ...baseLong,
  id: 'short_1',
  kind: 'shortPosition',
  label: 'Short 1',
  points: [
    { time: 1, price: 94 },
    { time: 3, price: 90 },
  ],
};

// Only long and short position drawings may open this editor, not other shapes.
test('position plan editor is limited to long and short position drawings', () => {
  assert.equal(drawingSupportsPositionPlanEditor('prediction'), true);
  assert.equal(drawingSupportsPositionPlanEditor('shortPosition'), true);
  assert.equal(drawingSupportsPositionPlanEditor('rectangle'), false);
});

// With no stop set by the user, the stop sits as far from the entry as the target, but on the
// other side. So the risk equals the reward and the ratio is 1. Long: entry 90, target 94, so the
// stop is 86. Short: entry 94, target 90, so the stop is 98.
test('position plan defaults the stop to a 1:1 mirror of the target distance', () => {
  const longValues = getPositionPlanEditorValues(baseLong);
  assert.equal(longValues?.direction, 'long');
  assert.equal(longValues?.entryPrice, 90);
  assert.equal(longValues?.targetPrice, 94);
  assert.equal(longValues?.stopPrice, 86);
  assert.equal(longValues?.stopIsCustom, false);
  assert.equal(longValues?.riskReward, 1);

  const shortValues = getPositionPlanEditorValues(baseShort);
  assert.equal(shortValues?.direction, 'short');
  assert.equal(shortValues?.stopPrice, 98);
  assert.equal(shortValues?.rewardPerUnit, 4);
  assert.equal(shortValues?.riskReward, 1);
});

// With a custom stop at 88 the risk is 2 per unit and the reward is 4, so the ratio is 1 : 2. With
// an account of 10000 and 2% risk, the user risks 200 and can win 400. The trade size is 200
// divided by 2, so 100 units.
test('custom stop and account sizing drive the risk-reward math', () => {
  const withPlan = applyPositionPlanPatch(baseLong, {
    stopPrice: 88,
    accountSize: 10000,
    riskPercent: 2,
  }, 12345);

  assert.equal(withPlan.updatedAt, 12345);

  // Read the worked-out numbers back from the edited drawing.
  const values = getPositionPlanEditorValues(withPlan);
  assert.equal(values?.stopPrice, 88);
  assert.equal(values?.stopIsCustom, true);
  assert.equal(values?.riskPerUnit, 2);
  assert.equal(values?.rewardPerUnit, 4);
  assert.equal(values?.riskReward, 2);
  assert.equal(values?.riskAmount, 200);
  assert.equal(values?.rewardAmount, 400);
  assert.equal(values?.quantity, 100);
});

// Changing entry or target moves the price of the drawing's points but keeps their times. No extra
// plan data is saved for these two fields because they live in the points.
test('entry and target patches update the drawing points in place', () => {
  const updated = applyPositionPlanPatch(baseLong, { entryPrice: 91, targetPrice: 97 }, 55);
  assert.equal(updated.points[0]?.price, 91);
  assert.equal(updated.points[0]?.time, 1);
  assert.equal(updated.points[1]?.price, 97);
  assert.equal(updated.points[1]?.time, 3);
  assert.equal(updated.position, undefined);
  assert.equal(updated.updatedAt, 55);
});

// When the user empties every extra plan field, or presses reset, the saved plan data is removed
// completely, so the drawing goes back to its simple form.
test('clearing every plan field drops the persisted position object', () => {
  const withPlan = applyPositionPlanPatch(baseLong, { stopPrice: 88, accountSize: 5000 });
  assert.notEqual(withPlan.position, undefined);

  // Empty both fields that were set (empty is sent as null).
  const cleared = applyPositionPlanPatch(withPlan, { stopPrice: null, accountSize: null });
  assert.equal(cleared.position, undefined);

  const reset = resetPositionPlan(withPlan, 77);
  assert.equal(reset.position, undefined);
  assert.equal(reset.updatedAt, 77);
});

// A stop above the entry on a long trade makes no sense. The editor then shows no ratio and no
// trade size (a dash is shown) instead of a wrong number that could mislead the user.
test('invalid stop placement yields no risk-reward instead of a bogus ratio', () => {
  const badStop = applyPositionPlanPatch(baseLong, { stopPrice: 95 });
  const values = getPositionPlanEditorValues(badStop);
  assert.equal(values?.riskReward, null);
  assert.equal(values?.quantity, null);
  assert.equal(formatPositionPlanRiskReward(values?.riskReward ?? null), '—');
});

// Typed numbers: spaces are allowed, zero, negative and non-number text give no value, and the
// risk percent is capped at 100. Numbers are shown without extra zeros, and the ratio is shown as
// "1 : X" with at most two decimals.
test('position plan parsing and formatting are stable', () => {
  assert.equal(parsePositionPlanNumber(' 1.2345 '), 1.2345);
  assert.equal(parsePositionPlanNumber('0'), null);
  assert.equal(parsePositionPlanNumber('-5'), null);
  assert.equal(parsePositionPlanNumber('bad'), null);
  assert.equal(parsePositionPlanRiskPercent('250'), 100);
  assert.equal(formatPositionPlanNumber(86), '86');
  assert.equal(formatPositionPlanNumber(1.61803, 2), '1.62');
  assert.equal(formatPositionPlanNumber(null), '');
  assert.equal(formatPositionPlanRiskReward(2), '1 : 2');
  assert.equal(formatPositionPlanRiskReward(1.987), '1 : 1.99');
});

// For a drawing that is not a position plan, the helpers return no values and give back the same
// drawing unchanged.
test('position plan editor ignores non-position drawings', () => {
  const fib: PersistedChartDrawing = { ...baseLong, id: 'fib_1', kind: 'fib' };
  assert.equal(getPositionPlanEditorValues(fib), null);
  assert.equal(applyPositionPlanPatch(fib, { stopPrice: 88 }), fib);
  assert.equal(resetPositionPlan(fib), fib);
});
