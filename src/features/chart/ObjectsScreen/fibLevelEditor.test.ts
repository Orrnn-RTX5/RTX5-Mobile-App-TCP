// =============================================================================
// FILE: fibLevelEditor.test.ts
//
// Tests for the Fibonacci level editor helpers (fibLevelEditor.ts). A Fibonacci ("fib") drawing is
// a chart tool that draws horizontal lines at fixed ratios (levels) between two prices, for
// example 0.618 (61.8%). Traders use these lines to guess where the price may turn. A "fib
// extension" also draws levels above 1 (for example 1.618). The editor on the Objects screen lets
// the user change, add, remove and reset these levels.
//
// How it checks: it runs the real helper functions on a sample two-point fib drawing and compares
// the results. Nothing is drawn on screen. It protects these rules: only fib drawings use the
// editor, each fib type gets the right default levels, an edit changes only the chosen level,
// add/remove/reset work, and numbers are shown and read back the same way every time.
// =============================================================================

// Node's built-in test runner and strict assert helpers, plus the editor functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PersistedChartDrawing } from '../drawingPersistence';
import {
  addFibLevel,
  applyFibLevelPatch,
  drawingSupportsFibLevelEditor,
  formatFibLevelPercent,
  formatFibLevelValue,
  getFibLevelEditorLevels,
  parseFibLevelValue,
  removeFibLevel,
  resetFibLevels,
} from './fibLevelEditor';

// A sample fib drawing between two points: price 100 at time 1 and price 110 at time 2.
const baseFib: PersistedChartDrawing = {
  id: 'fib_1',
  kind: 'fib',
  label: 'Fib 1',
  hidden: false,
  points: [
    { time: 1, price: 100 },
    { time: 2, price: 110 },
  ],
};

// Both fib drawing types may open the level editor. A trend line must not.
test('fib level editor is limited to fibonacci drawings', () => {
  assert.equal(drawingSupportsFibLevelEditor('fib'), true);
  assert.equal(drawingSupportsFibLevelEditor('fibExtension'), true);
  assert.equal(drawingSupportsFibLevelEditor('trendline'), false);
});

// A plain fib (retracement) gets the usual levels such as 0.618 and nothing above 1. A fib
// extension gets levels above 1, such as 1.618. This matters because the two tools are used for
// different things: pull-backs vs. targets.
test('fib level editor resolves default retracement and extension levels', () => {
  const retracementLevels = getFibLevelEditorLevels(baseFib);
  assert.ok(retracementLevels.some((level) => level.value === 0.618));
  assert.equal(retracementLevels.some((level) => level.value > 1), false);

  // The same drawing, turned into a fib extension.
  const extensionLevels = getFibLevelEditorLevels({
    ...baseFib,
    id: 'fib_ext_1',
    kind: 'fibExtension',
  });

  assert.ok(extensionLevels.some((level) => level.value === 1.618));
  assert.ok(extensionLevels.some((level) => level.value > 1));
});

// One edit can change every control of a level: value, label, visible, color, line width, line
// style and the price / percent text. The test checks that every control is saved on the edited
// level, that the other level is left alone, and that the edit time is stored.
test('applyFibLevelPatch updates selected level controls only', () => {
  const [firstLevel, secondLevel] = getFibLevelEditorLevels(baseFib);

  // Start from a drawing with just the first two default levels, then edit only the first one.
  const updated = applyFibLevelPatch(
    { ...baseFib, levels: [firstLevel!, secondLevel!] },
    firstLevel!.id,
    {
      color: '#14B8A6',
      label: 'Entry',
      lineStyle: 'dashed',
      lineWidth: 3,
      showPercent: false,
      showPrice: false,
      value: 0.65,
      visible: false,
    },
    12345,
  );

  // Look up the edited level and the untouched level by their ids.
  const edited = updated.levels?.find((level) => level.id === firstLevel!.id);
  const untouched = updated.levels?.find((level) => level.id === secondLevel!.id);
  assert.equal(edited?.value, 0.65);
  assert.equal(edited?.label, 'Entry');
  assert.equal(edited?.visible, false);

  // One color choice sets both the line color and the general color of the level.
  assert.equal(edited?.lineColor, '#14B8A6');
  assert.equal(edited?.color, '#14B8A6');
  assert.equal(edited?.lineWidth, 3);
  assert.equal(edited?.lineStyle, 'dashed');
  assert.equal(edited?.showPrice, false);
  assert.equal(edited?.showPercent, false);
  assert.equal(updated.updatedAt, 12345);
  assert.equal(untouched?.id, secondLevel!.id);
});

// Adding a level picks the first suggested value that the drawing does not already have (0.65).
// Removing that level takes it away again. Reset throws away custom levels and brings back the
// defaults (0.618 is there again, 0.65 is gone). Each change stores its edit time.
test('fib level editor can add remove and reset levels', () => {
  const withAdded = addFibLevel(baseFib, 10);
  assert.ok(withAdded.levels?.some((level) => level.value === 0.65));
  assert.equal(withAdded.updatedAt, 10);

  // Remove the level that was just added.
  const added = withAdded.levels?.find((level) => level.value === 0.65);
  const removed = removeFibLevel(withAdded, added!.id, 11);
  assert.equal(removed.levels?.some((level) => level.value === 0.65), false);
  assert.equal(removed.updatedAt, 11);

  // Reset starts again from the drawing that still has the added level.
  const reset = resetFibLevels(withAdded, 12);
  assert.equal(reset.levels?.some((level) => level.value === 0.65), false);
  assert.ok(reset.levels?.some((level) => level.value === 0.618));
  assert.equal(reset.updatedAt, 12);
});

// Number text shown to the user: extra zeros are dropped, ratios show as percents, and typed text
// is read back as a number (spaces allowed). Text that is not a number gives no value.
test('fib level value formatting and parsing are stable', () => {
  assert.equal(formatFibLevelValue(0.650000), '0.65');
  assert.equal(formatFibLevelPercent(0.618), '61.8%');
  assert.equal(parseFibLevelValue(' 1.618 '), 1.618);
  assert.equal(parseFibLevelValue('bad'), null);
});
