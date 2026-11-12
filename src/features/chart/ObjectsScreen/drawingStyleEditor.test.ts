// =============================================================================
// FILE: drawingStyleEditor.test.ts
//
// Tests the style editor of the Objects screen. From the list of drawings the user can open one
// drawing and change its colour, line width, line style (solid, dashed, dotted), opacity and, for
// some lines, how far the line extends (none, left, right, both).
//
// How it checks: it runs the real helpers on sample drawings. It checks the values the editor
// shows for a drawing, and the drawing record after a style change. Different drawing kinds keep
// their style in different fields (line, border, Fib levels, level line), so one change must reach
// all the fields that kind uses.
// =============================================================================

// Test tools, the three style editor helpers, and the saved drawing type.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDrawingStylePatch,
  drawingSupportsStyleEditor,
  getDrawingStyleEditorValues,
} from './drawingStyleEditor';
import type { PersistedChartDrawing } from '../drawingPersistence';

// A sample blue, solid, 2 wide trend line that does not extend.
const baseTrendLine: PersistedChartDrawing = {
  id: 'trend_1',
  kind: 'trendline',
  label: 'Trend Line 1',
  hidden: false,
  points: [
    { time: 1, price: 100 },
    { time: 2, price: 110 },
  ],
  style: {
    color: '#2962FF',
    width: 2,
    lineStyle: 'solid',
    opacity: 1,
  },
  extendMode: 'none',
};

// Rule: the editor shows the saved colour, width, line style, opacity and extension of a drawing,
// and says that a trend line can be extended.
test('drawing style editor values resolve persisted style and extend mode', () => {
  const values = getDrawingStyleEditorValues({
    ...baseTrendLine,
    style: {
      color: '#EF4444',
      width: 4,
      lineStyle: 'dashed',
      opacity: 0.6,
    },
    extendMode: 'right',
  });

  assert.deepEqual(values, {
    color: '#EF4444',
    width: 4,
    lineStyle: 'dashed',
    opacity: 0.6,
    extendMode: 'right',
    supportsExtendMode: true,
  });
});

// Rule: a style change updates every colour, width and style field the drawing may use (line and
// border names), the opacity, the extension, and saves the change time.
test('applyDrawingStylePatch updates color width line style opacity and extend mode', () => {
  const updated = applyDrawingStylePatch(
    baseTrendLine,
    {
      color: '#14B8A6',
      width: 5,
      lineStyle: 'dotted',
      opacity: 0.5,
      extendMode: 'both',
    },
    12345,
  );

  assert.equal(updated.style?.color, '#14B8A6');
  assert.equal(updated.style?.lineColor, '#14B8A6');
  assert.equal(updated.style?.borderColor, '#14B8A6');
  assert.equal(updated.style?.width, 5);
  assert.equal(updated.style?.lineWidth, 5);
  assert.equal(updated.style?.borderWidth, 5);
  assert.equal(updated.style?.lineStyle, 'dotted');
  assert.equal(updated.style?.borderStyle, 'dotted');
  assert.equal(updated.style?.opacity, 0.5);
  assert.equal(updated.extendMode, 'both');
  assert.equal(updated.updatedAt, 12345);
});

// Rule: drawings with no saved style show the default style of their kind: a horizontal ray is
// light blue and cannot change its extension; an extended line is purple and extends both ways.
test('line shortcut tools expose the expected style editor defaults', () => {
  assert.deepEqual(
    getDrawingStyleEditorValues({
      id: 'horizontal_ray_1',
      kind: 'horizontalRay',
      label: 'Horizontal Ray 1',
      hidden: false,
      points: [
        { time: 1, price: 100 },
        { time: 2, price: 100 },
      ],
    }),
    {
      color: '#0EA5E9',
      width: 2,
      lineStyle: 'solid',
      opacity: 1,
      extendMode: 'none',
      supportsExtendMode: false,
    },
  );

  // The extended line case.
  assert.deepEqual(
    getDrawingStyleEditorValues({
      id: 'extended_line_1',
      kind: 'extendedLine',
      label: 'Extended Line 1',
      hidden: false,
      points: [
        { time: 1, price: 100 },
        { time: 2, price: 110 },
      ],
    }),
    {
      color: '#7C3AED',
      width: 2,
      lineStyle: 'solid',
      opacity: 1,
      extendMode: 'both',
      supportsExtendMode: true,
    },
  );
});

// Rule: for a text level (a labelled price level), the change goes to its level line settings:
// colour, width, style, opacity and extension.
test('applyDrawingStylePatch updates text level line controls', () => {
  const textLevel: PersistedChartDrawing = {
    id: 'level_1',
    kind: 'textLevel',
    label: 'Entry',
    hidden: false,
    points: [{ time: 1, price: 100 }],
    levelLine: {
      enabled: true,
      extendMode: 'right',
      lineColor: '#2962FF',
      lineWidth: 1,
      lineStyle: 'solid',
      opacity: 0.9,
    },
  };

  // Change it to an orange, dashed, 3 wide line that extends left.
  const updated = applyDrawingStylePatch(
    textLevel,
    {
      color: '#F59E0B',
      width: 3,
      lineStyle: 'dashed',
      opacity: 0.7,
      extendMode: 'left',
    },
    12345,
  );

  assert.equal(updated.levelLine?.lineColor, '#F59E0B');
  assert.equal(updated.levelLine?.lineWidth, 3);
  assert.equal(updated.levelLine?.lineStyle, 'dashed');
  assert.equal(updated.levelLine?.opacity, 0.7);
  assert.equal(updated.levelLine?.extendMode, 'left');
  assert.equal(updated.extendMode, 'left');
});

// Rule: for a Fibonacci retracement, the change goes to the main anchor line and to every Fib
// level line, and the opacity is used for the fills.
test('applyDrawingStylePatch cascades fib style changes to levels', () => {
  const fib: PersistedChartDrawing = {
    id: 'fib_1',
    kind: 'fib',
    label: 'Fibonacci Retracement 1',
    hidden: false,
    points: [
      { time: 1, price: 100 },
      { time: 2, price: 110 },
    ],
    levels: [
      { id: 'fib_0', value: 0, visible: true, label: '0' },
      { id: 'fib_1', value: 1, visible: true, label: '1' },
    ],
  };

  // Change it to a purple, dashed, 4 wide style with 0.4 opacity that extends right.
  const updated = applyDrawingStylePatch(
    fib,
    {
      color: '#8B5CF6',
      width: 4,
      lineStyle: 'dashed',
      opacity: 0.4,
      extendMode: 'right',
    },
    12345,
  );

  assert.equal(updated.style?.anchorLineColor, '#8B5CF6');
  assert.equal(updated.style?.anchorLineWidth, 4);
  assert.equal(updated.style?.anchorLineStyle, 'dashed');
  assert.equal(updated.style?.fillOpacity, 0.4);
  assert.equal(updated.extendMode, 'right');
  assert.equal(updated.levels?.[0]?.lineColor, '#8B5CF6');
  assert.equal(updated.levels?.[0]?.lineWidth, 4);
  assert.equal(updated.levels?.[0]?.lineStyle, 'dashed');
  assert.equal(updated.levels?.[0]?.fillOpacity, 0.4);
});

// Rule: for box tools (like the measure / scale box) the colour sets the border, and a lighter
// fill colour is made from it. Width and style go to the border, and opacity goes to the fill.
test('applyDrawingStylePatch updates box-style tools with fill and border controls', () => {
  const measure: PersistedChartDrawing = {
    id: 'measure_1',
    kind: 'measure',
    label: 'Scale 1',
    hidden: false,
    points: [
      { time: 1, price: 100 },
      { time: 2, price: 110 },
    ],
  };

  // Change it to a grey, dashed, 3 wide style with 0.35 opacity.
  const updated = applyDrawingStylePatch(
    measure,
    {
      color: '#64748B',
      width: 3,
      lineStyle: 'dashed',
      opacity: 0.35,
    },
    12345,
  );

  assert.equal(updated.style?.color, '#64748B');
  assert.equal(updated.style?.borderColor, '#64748B');
  assert.equal(updated.style?.fillColor, 'rgba(100, 116, 139, 0.32)');
  assert.equal(updated.style?.borderWidth, 3);
  assert.equal(updated.style?.borderStyle, 'dashed');
  assert.equal(updated.style?.opacity, 0.35);
  assert.equal(updated.style?.fillOpacity, 0.35);
});

// Rule: the style editor is offered for every kind in this list, because these kinds read their
// saved style back when the chart is drawn again.
test('style editor is exposed only for drawing kinds that restore saved style', () => {
  assert.equal(drawingSupportsStyleEditor('trendline'), true);
  assert.equal(drawingSupportsStyleEditor('arrow'), true);
  assert.equal(drawingSupportsStyleEditor('horizontalLine'), true);
  assert.equal(drawingSupportsStyleEditor('horizontalRay'), true);
  assert.equal(drawingSupportsStyleEditor('extendedLine'), true);
  assert.equal(drawingSupportsStyleEditor('ellipse'), true);
  assert.equal(drawingSupportsStyleEditor('freehand'), true);
  assert.equal(drawingSupportsStyleEditor('parallelChannel'), true);
  assert.equal(drawingSupportsStyleEditor('textLevel'), true);
  assert.equal(drawingSupportsStyleEditor('patterns'), true);
  assert.equal(drawingSupportsStyleEditor('prediction'), true);
  assert.equal(drawingSupportsStyleEditor('shortPosition'), true);
  assert.equal(drawingSupportsStyleEditor('pitchfork'), true);
  assert.equal(drawingSupportsStyleEditor('measure'), true);
  assert.equal(drawingSupportsStyleEditor('text'), true);
  assert.equal(drawingSupportsStyleEditor('smiley'), true);
});
