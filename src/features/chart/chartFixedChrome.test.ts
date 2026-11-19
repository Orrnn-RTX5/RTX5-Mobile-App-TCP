// =============================================================================
// FILE: chartFixedChrome.test.ts
//
// Tests that the outer frame ("chrome") of the Chart screen never scrolls or bounces. The chart
// sits inside a scroll view. If that outer scroll view moved while the user drags the chart, the
// whole screen would jump. The trade editor sheet, however, must still scroll. How it checks: it
// parses the screen source with the TypeScript compiler (no app is run), finds the scroll view by
// its ref, and evaluates the values of its props for every possible mix of screen states.
// =============================================================================

// Test tools, file reading, a sandbox to evaluate small expressions, and the TypeScript compiler.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// Parse the native Chart screen source into a syntax tree.
const native = ts.createSourceFile('ChartScreen.native.tsx',
  readFileSync('src/features/chart/ChartScreen.native.tsx', 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

// Helper: find the scroll view whose ref is the given name and return a function that reads one of
// its props. That function evaluates the prop's code with the given test values.
function scrollProps(ref: string, file = native) {
  let props: ts.JsxAttributes | undefined;

  // Walk the whole tree and remember the scroll view with the matching ref.
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.tagName.getText(file) === 'ScrollView'
      && node.attributes.properties.some((prop) => ts.isJsxAttribute(prop)
        && prop.name.getText(file) === 'ref' && prop.initializer?.getText(file) === `{${ref}}`)) {
      props = node.attributes;
    }

    ts.forEachChild(node, visit);
  };

  visit(file);

  // Fail clearly if the scroll view was not found.
  assert.ok(props, `missing ${ref} ScrollView`);

  // Read one prop: a missing prop gives the default value; a prop with no value means true; a text
  // value is returned as is; otherwise its code is run with the test values.
  return (name: string, scope: Record<string, unknown>, fallback: unknown) => {
    const prop = props!.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(file) === name);
    if (!prop || !ts.isJsxAttribute(prop)) return fallback;
    if (!prop.initializer) return true;
    if (ts.isStringLiteral(prop.initializer)) return prop.initializer.text;
    assert.ok(ts.isJsxExpression(prop.initializer) && prop.initializer.expression);

    return runInNewContext(`(${prop.initializer.expression.getText(file)})`, scope);
  };
}

// The outer chart scroll view must stay locked in all screen states.
test('chart chrome never scrolls or bounces before, during or after a chart gesture in any layout', () => {
  const prop = scrollProps('chartScrollRef');

  // Try all 32 mixes of five yes/no states (split panes, chart owns gestures, trade sheet open,
  // finger on the chart, lot editor focused). Each bit of the number turns one state on.
  for (let state = 0; state < 32; state++) {
    const scope = {
      chartWindows: { isSplit: Boolean(state & 1) },
      shouldCaptureChartGestures: Boolean(state & 2),
      showChartTradeSheet: Boolean(state & 4),
      chartViewportTouchActive: Boolean(state & 8),
      footerLotEditorFocused: Boolean(state & 16),
    };

    // Scrolling, bouncing and Android over-scroll glow are always off, and the scroll view may
    // never cancel a touch that the chart has started.
    assert.equal(prop('scrollEnabled', scope, true), false, `outer scroll enabled in state ${state}`);
    assert.equal(prop('bounces', scope, true), false, `outer bounce enabled in state ${state}`);
    assert.equal(prop('overScrollMode', scope, 'auto'), 'never');
    assert.equal(prop('canCancelContentTouches', scope, true), false);
  }
});

// The trade editor sheet has its own scroll view, and it must stay scrollable.
test('locking chart chrome leaves the trade editor scroll container independently scrollable', () => {
  const feature = ts.createSourceFile('ChartTradeFeature.tsx',
    readFileSync('src/features/chart/components/ChartTradeFeature.tsx', 'utf8'),
    ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const prop = scrollProps('sheet.chartTradeSheetScrollRef', feature);
  assert.equal(prop('scrollEnabled', {}, true), true);
});
