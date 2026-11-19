// =============================================================================
// FILE: elliottWaveEditor.test.ts
//
// Tests for the Elliott wave editor helpers (elliottWaveEditor.ts). An Elliott wave drawing is a
// chart drawing made of connected points (pivots), where each wave between two pivots gets a short
// label such as "1", "2" or "A". The editor lets the user rename each wave, hide it, apply a
// ready-made label set (a preset) or reset back to the default numbering.
//
// How it checks: it runs the real helper functions on a sample six-point drawing and compares the
// results. Nothing is drawn on screen. It protects these rules: only Elliott wave drawings can use
// the editor, the default labels are "1" to "5", one edit changes only the chosen wave, presets
// and reset work, and labels are cleaned (trimmed and kept short).
// =============================================================================

// Node's built-in test runner and strict assert helpers, plus the editor functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { PersistedChartDrawing } from '../drawingPersistence';
import {
  applyElliottWavePatch,
  applyElliottWavePreset,
  describeElliottWavePivot,
  drawingSupportsElliottWaveEditor,
  getActiveElliottWavePresetId,
  getElliottWaveEditorWaves,
  resetElliottWaves,
} from './elliottWaveEditor';

// A sample Elliott wave drawing with six points: one start point plus five wave ends. Each point
// is a time and a price. The prices go up and down like a normal 5-wave move.
const baseElliott: PersistedChartDrawing = {
  id: 'elliott_1',
  kind: 'elliottWave',
  label: 'Elliott 1',
  hidden: false,
  points: [
    { time: 1, price: 100 },
    { time: 2, price: 110 },
    { time: 3, price: 105 },
    { time: 4, price: 120 },
    { time: 5, price: 112 },
    { time: 6, price: 130 },
  ],
};

// Only Elliott wave drawings may open this editor. Fibonacci and trend lines must not, otherwise
// the Objects screen would show wave controls for the wrong drawing.
test('elliott wave editor is limited to elliott wave drawings', () => {
  assert.equal(drawingSupportsElliottWaveEditor('elliottWave'), true);
  assert.equal(drawingSupportsElliottWaveEditor('fib'), false);
  assert.equal(drawingSupportsElliottWaveEditor('trendline'), false);
});

// A drawing with no saved labels gets the default numbering: the start point has no label and the
// five waves are "1" to "5", all visible. This matches the "impulse" preset, so that preset shows
// as selected.
test('elliott wave editor resolves default impulse labels', () => {
  const waves = getElliottWaveEditorWaves(baseElliott);
  assert.equal(waves.length, 6);
  assert.deepEqual(waves.map((wave) => wave.label), ['', '1', '2', '3', '4', '5']);
  assert.ok(waves.every((wave) => wave.visible));
  assert.equal(getActiveElliottWavePresetId(waves), 'impulse');
});

// Changing one wave (new label, hidden) must not touch the other waves. The edit time is saved,
// and no preset is marked as active any more because the labels no longer match any preset.
test('applyElliottWavePatch updates the selected wave only', () => {
  const waves = getElliottWaveEditorWaves(baseElliott);

  // Edit the third pivot: give it the label "(2)" and hide it. The last number is the edit time.
  const updated = applyElliottWavePatch(baseElliott, waves[2]!.id, { label: '(2)', visible: false }, 12345);

  const editedWaves = getElliottWaveEditorWaves(updated);
  assert.equal(editedWaves[2]?.label, '(2)');
  assert.equal(editedWaves[2]?.visible, false);
  assert.equal(editedWaves[1]?.label, '1');
  assert.equal(editedWaves[1]?.visible, true);
  assert.equal(updated.updatedAt, 12345);
  assert.equal(getActiveElliottWavePresetId(editedWaves), null);
});

// Applying the "triangle" preset gives the labels A to E and marks that preset as active. Reset
// removes the saved labels completely, so the default numbering "1" to "5" comes back.
test('elliott wave presets apply and reset restores the default numbering', () => {
  const triangle = applyElliottWavePreset(baseElliott, 'triangle', 10);
  assert.deepEqual(triangle.waves?.map((wave) => wave.label), ['', 'A', 'B', 'C', 'D', 'E']);
  assert.equal(triangle.updatedAt, 10);
  assert.equal(getActiveElliottWavePresetId(getElliottWaveEditorWaves(triangle)), 'triangle');

  const reset = resetElliottWaves(triangle, 11);
  assert.equal(reset.waves, undefined);
  assert.equal(reset.updatedAt, 11);
  assert.deepEqual(getElliottWaveEditorWaves(reset).map((wave) => wave.label), ['', '1', '2', '3', '4', '5']);
});

// Labels typed by the user lose spaces at both ends and are cut to at most 12 characters, so a
// long label cannot cover the chart.
test('elliott wave labels are trimmed and length limited', () => {
  const waves = getElliottWaveEditorWaves(baseElliott);
  const updated = applyElliottWavePatch(baseElliott, waves[1]!.id, { label: '  a very very long label  ' });
  const label = getElliottWaveEditorWaves(updated)[1]?.label ?? '';
  assert.equal(label, 'a very very');
  assert.ok(label.length <= 12);
});

// Safety rules: for a drawing that is not an Elliott wave, the helpers return no waves and give
// back the same drawing unchanged. Also checks the short text shown for each pivot row.
test('elliott wave editor ignores non-elliott drawings and describes pivots', () => {
  // The same points, but marked as a Fibonacci drawing, to prove the editor refuses it.
  const fib: PersistedChartDrawing = { ...baseElliott, id: 'fib_1', kind: 'fib' };
  assert.deepEqual(getElliottWaveEditorWaves(fib), []);
  assert.equal(applyElliottWavePreset(fib, 'triangle'), fib);
  assert.equal(resetElliottWaves(fib), fib);
  assert.equal(describeElliottWavePivot(0), 'Origin pivot');
  assert.equal(describeElliottWavePivot(3), 'Wave 3 pivot');
});
