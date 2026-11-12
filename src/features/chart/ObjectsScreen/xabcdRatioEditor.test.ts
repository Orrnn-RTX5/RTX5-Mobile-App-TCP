// =============================================================================
// FILE: xabcdRatioEditor.test.ts
//
// Tests for the XABCD ratio editor helpers (xabcdRatioEditor.ts). An XABCD drawing is a "harmonic
// pattern": five connected points named X, A, B, C and D. Each leg (AB, BC, CD) can show a ratio,
// and the user can set a target ratio for it. Famous patterns (presets) such as Gartley, Crab or
// Bat use fixed target ratios. The Objects screen lets the user set a target per leg, hide a leg,
// pick a preset or reset.
//
// How it checks: it runs the real helper functions on a sample five-point drawing and compares the
// results. Nothing is drawn on screen. It protects these rules: only XABCD drawings use the
// editor, the default is "measure only" (no targets), one edit changes only one leg, presets and
// reset work, and typed targets are read and shown the same way every time.
// =============================================================================

// Node's built-in test runner and strict assert helpers, plus the editor functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PersistedChartDrawing } from '../drawingPersistence';
import {
  applyXabcdRatioPatch,
  applyXabcdRatioPreset,
  drawingSupportsXabcdRatioEditor,
  formatXabcdTargetValue,
  getActiveXabcdPresetId,
  getXabcdRatioEditorRatios,
  parseXabcdTargetValue,
  resetXabcdRatios,
} from './xabcdRatioEditor';

// A sample XABCD drawing: five points (X, A, B, C, D) with prices going up and down.
const baseXabcd: PersistedChartDrawing = {
  id: 'xabcd_1',
  kind: 'xabcd',
  label: 'XABCD 1',
  hidden: false,
  points: [
    { time: 1, price: 90 },
    { time: 2, price: 96 },
    { time: 3, price: 92 },
    { time: 4, price: 95 },
    { time: 5, price: 99 },
  ],
};

// Only XABCD drawings may open this editor, not Elliott wave or fib drawings.
test('xabcd ratio editor is limited to xabcd drawings', () => {
  assert.equal(drawingSupportsXabcdRatioEditor('xabcd'), true);
  assert.equal(drawingSupportsXabcdRatioEditor('elliottWave'), false);
  assert.equal(drawingSupportsXabcdRatioEditor('fib'), false);
});

// A new drawing has three legs (AB, BC, CD), all visible and with no target. The chart then only
// shows the measured ratio. No preset is marked as active.
test('xabcd ratio editor resolves default measured-only legs', () => {
  const ratios = getXabcdRatioEditorRatios(baseXabcd);
  assert.equal(ratios.length, 3);
  assert.deepEqual(ratios.map((ratio) => ratio.id), ['ratio_ab', 'ratio_bc', 'ratio_cd']);
  assert.ok(ratios.every((ratio) => ratio.target === null && ratio.visible));
  assert.equal(getActiveXabcdPresetId(ratios), null);
});

// Setting a target on the AB leg (and hiding it) must not touch the other legs. The edit time is
// saved. Setting the target to empty again removes it.
test('applyXabcdRatioPatch updates the selected leg only', () => {
  const updated = applyXabcdRatioPatch(baseXabcd, 'ratio_ab', { target: 0.618, visible: false }, 12345);

  const ratios = getXabcdRatioEditorRatios(updated);
  assert.equal(ratios[0]?.target, 0.618);
  assert.equal(ratios[0]?.visible, false);
  assert.equal(ratios[1]?.target, null);
  assert.equal(ratios[1]?.visible, true);
  assert.equal(updated.updatedAt, 12345);

  const cleared = applyXabcdRatioPatch(updated, 'ratio_ab', { target: null }, 12346);
  assert.equal(getXabcdRatioEditorRatios(cleared)[0]?.target, null);
});

// The Gartley preset sets its known targets and is shown as active. A second preset (Crab)
// replaces it. Reset removes all saved targets so every leg is "measure only" again.
test('xabcd presets apply harmonic targets and reset restores measured-only', () => {
  const gartley = applyXabcdRatioPreset(baseXabcd, 'gartley', 10);
  assert.deepEqual(gartley.ratios?.map((ratio) => ratio.target), [0.618, 0.618, 1.272]);
  assert.equal(gartley.updatedAt, 10);
  assert.equal(getActiveXabcdPresetId(getXabcdRatioEditorRatios(gartley)), 'gartley');

  const crab = applyXabcdRatioPreset(gartley, 'crab', 11);
  assert.equal(getActiveXabcdPresetId(getXabcdRatioEditorRatios(crab)), 'crab');

  const reset = resetXabcdRatios(crab, 12);
  assert.equal(reset.ratios, undefined);
  assert.equal(reset.updatedAt, 12);
  assert.ok(getXabcdRatioEditorRatios(reset).every((ratio) => ratio.target === null));
});

// Typed targets: spaces are allowed, values are rounded to three decimals and capped at 10, and
// zero, negative or non-number text gives no target. Numbers are shown without extra zeros.
test('xabcd target parsing and formatting are stable', () => {
  assert.equal(parseXabcdTargetValue(' 1.618 '), 1.618);
  assert.equal(parseXabcdTargetValue('0.6182'), 0.618);
  assert.equal(parseXabcdTargetValue('99'), 10);
  assert.equal(parseXabcdTargetValue('0'), null);
  assert.equal(parseXabcdTargetValue('-1'), null);
  assert.equal(parseXabcdTargetValue('bad'), null);
  assert.equal(formatXabcdTargetValue(0.5), '0.5');
  assert.equal(formatXabcdTargetValue(1.272), '1.272');
  assert.equal(formatXabcdTargetValue(null), '');
});

// For a drawing that is not XABCD, the helpers return no legs and give back the same drawing
// unchanged.
test('xabcd ratio editor ignores non-xabcd drawings', () => {
  const trendline: PersistedChartDrawing = { ...baseXabcd, id: 'trend_1', kind: 'trendline' };
  assert.deepEqual(getXabcdRatioEditorRatios(trendline), []);
  assert.equal(applyXabcdRatioPreset(trendline, 'bat'), trendline);
  assert.equal(applyXabcdRatioPatch(trendline, 'ratio_ab', { target: 1 }), trendline);
  assert.equal(resetXabcdRatios(trendline), trendline);
});
