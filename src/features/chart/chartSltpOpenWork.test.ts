// =============================================================================
// FILE: chartSltpOpenWork.test.ts
//
// Tests that keep the SL/TP panel on the Chart screen quick to open. SL/TP = stop loss / take
// profit. The panel is mounted ahead of time but invisible, so a tap on the SL/TP toolbar button
// only has to show it. Hidden "compatibility" copies of the full editor must not be mounted on the
// tap, and the toolbar must not wait for a frame when the current chart pane is already the
// target. How it checks: it parses the Chart screen, the chart windows hook and the trade panel
// component with the TypeScript compiler, copies out real expressions and callbacks, compiles them
// and runs them in a sandbox with fake values.
// =============================================================================

// Test tools, file reading, a sandbox runner and the TypeScript compiler.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// Helper: parse a file into a syntax tree. Then parse the Chart screen and the chart windows hook.
const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const chart = parse('src/features/chart/ChartScreen.native.tsx');
const windows = parse('src/features/chart/useChartWindowsFeature.ts');

// Helper: compile a piece of copied code to plain JavaScript and run it with the given values.
function evaluate(code: string, scope: Record<string, any>): any {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(`exports.value = (${code});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...scope });

  return exports.value;
}

// Helper: find a variable by name and return the code it is set to.
function variable(file: ts.SourceFile, name: string) {
  let result: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === name) result = node.initializer;
    ts.forEachChild(node, visit);
  };

  visit(file);

  return result;
}

// Helper: find one field of the "sheet" object passed to the trade overlay layer on the Chart
// screen, and return its code. Fails if the field is missing.
function overlayField(name: string) {
  let result = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(chart) === 'ChartTradeOverlayLayer') {
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute) || attribute.name.getText(chart) !== 'sheet'
          || !attribute.initializer || !ts.isJsxExpression(attribute.initializer)) continue;

        const object = attribute.initializer.expression;
        if (!object || !ts.isObjectLiteralExpression(object)) continue;
        const property = object.properties.find((item) => item.name?.getText(chart) === name);
        if (property && ts.isPropertyAssignment(property)) result = property.initializer.getText(chart);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(chart);
  assert.ok(result, name);

  return result;
}

// Opening the panel must not mount the two hidden full editor copies (one inside the overlay, one
// inside the Chart screen). Mounting them made the tap slow.
test('opening SL/TP does not mount either display-none full editor copy', () => {
  // Find the condition in front of the old hidden bottom-area editor (the one styled as not
  // displayed).
  let legacyCondition = '';
  const visit = (node: ts.Node) => {
    if (ts.isJsxExpression(node) && node.expression && ts.isBinaryExpression(node.expression)
      && node.expression.getText(chart).includes('styles.bottomArea')
      && node.expression.getText(chart).includes("display: 'none', paddingBottom: 0")) {
      legacyCondition = node.expression.left.getText(chart);
    }

    ts.forEachChild(node, visit);
  };

  visit(chart);
  assert.ok(legacyCondition);

  // Read the "mount hidden copy" switch and test both normal and full-screen layouts with the
  // panel open: both copies must stay unmounted.
  const flag = variable(chart, 'mountHiddenInlineTradeSheet');
  for (const isChartExpanded of [false, true]) {
    const scope = {
      isChartExpanded, showChartTradeSheet: true, chartWindows: { isSplit: false },
      mountHiddenInlineTradeSheet: flag ? evaluate(flag.getText(chart), {}) : undefined,
    };

    assert.equal(evaluate(overlayField('showHiddenInlineTradeSheet'), scope), false,
      'opening must not mount the invisible graph/slider/editor inside the overlay');
    assert.equal(evaluate(legacyCondition, scope), false,
      'opening must not mount the second invisible editor inside ChartScreen');
  }
});

// The visible panel header is mounted before the first tap, in both layouts, so the toolbar only
// reveals it.
test('the visible SL/TP header is pre-mounted in normal and fullscreen chart layouts', () => {
  for (const isChartExpanded of [false, true]) {
    assert.equal(evaluate(overlayField('mountChartTradeSheet'), {
      isChartExpanded, isScreenFocused: true, showChartTradeSheet: false,
    }), true, 'the toolbar must reveal an existing header rather than mount one on its tap');
  }
});

// The pre-mounted panel layer is fully transparent while closed and fully visible when open.
test('the pre-mounted panel remains invisible until it is opened', () => {
  const feature = parse('src/features/chart/components/ChartTradeFeature.tsx');
  let layerStyle = '';

  // Find the panel layer element in the trade panel component and copy its style code.
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.getText(feature).includes('styles.chartTradeSheetLayer')) {
      const attribute = node.attributes.properties.find((item) => ts.isJsxAttribute(item) && item.name.getText(feature) === 'style');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) {
        layerStyle = attribute.initializer.expression!.getText(feature);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(feature);
  assert.ok(layerStyle);

  // Evaluate the style for closed and open, and check the opacity (0 = invisible, 1 = visible).
  for (const visible of [false, true]) {
    const styles = evaluate(layerStyle, {
      styles: {}, sheet: { showChartTradeSheet: visible, chartTradeSheetFrozenLayerHeight: 0 },
    });

    assert.equal(styles.find((item: any) => item && typeof item.opacity === 'number')?.opacity, visible ? 1 : 0);
  }
});

// With split chart windows, a toolbar button acts on a target pane. When the target is already the
// active pane with the same symbol and timeframe, the action must run at once: no new pane
// selection and no waiting for a frame.
test('already-active toolbar ownership confirms immediately without selecting or waiting a frame', () => {
  // Copy the real toolbar target function from the chart windows hook.
  const initializer = variable(windows, 'runOnToolbarTarget');
  assert.ok(initializer && ts.isCallExpression(initializer));
  const code = initializer.arguments[0].getText(windows);

  // One pane that is both active and the toolbar target, plus records of frames, selections and
  // confirmations.
  const pane = { id: 'one', symbol: 'EURUSD', timeframe: 'M1' };
  const state = { activePaneId: 'one', toolbarTargetPaneId: 'one', panes: [pane] };
  const frames: Array<() => void> = [];
  let selections = 0;
  const confirmations: unknown[] = [];
  const context = { symbol: 'EURUSD', timeframe: 'M1' };

  // Fake values for everything the function uses.
  const scope = {
    stateRef: { current: state }, currentContextRef: { current: context },
    pendingTransitionRef: { current: null }, toolbarConfirmationRevisionRef: { current: 0 },
    cancelPendingTransition() {},
    getActiveChartWindowPane: () => pane,
    chartWindowContextsMatch: (a: typeof context, b: typeof context) => a.symbol === b.symbol && a.timeframe === b.timeframe,
    createToolbarTargetConfirmation: (_state: unknown, target: unknown, confirmed: unknown) => ({ target, confirmed }),
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
    requestPaneSelection: (_target: unknown, confirmed: (target: unknown, context: unknown) => void) => {
      selections++;
      confirmed(pane, context);
    },
  };

  // Run it: one confirmation in the same call, no selection, no frame.
  evaluate(code, scope)((confirmed: unknown) => confirmations.push(confirmed));
  assert.equal(confirmations.length, 1, 'the current chart must open its options in this call');
  assert.equal(selections, 0, 'an unchanged pane must not trigger a selection/render cycle');
  assert.equal(frames.length, 0, 'an unchanged pane must not defer opening to requestAnimationFrame');
});

// When the target is another pane, or the symbol changed, the action must wait: first the pane is
// selected and its own state restored, then after one frame the action runs on that pane.
test('a different pane or context still waits for its committed selection before showing options', () => {
  const initializer = variable(windows, 'runOnToolbarTarget');
  assert.ok(initializer && ts.isCallExpression(initializer));

  // Test both cases: another pane, and the same pane with another symbol.
  for (const change of ['pane', 'context']) {
    const target = { id: change === 'pane' ? 'two' : 'one', symbol: 'EURUSD', timeframe: 'M1' };
    const stateRef = { current: { activePaneId: 'one', toolbarTargetPaneId: target.id, panes: [target] } };
    const contextRef = { current: { symbol: change === 'context' ? 'GBPUSD' : 'EURUSD', timeframe: 'M1' } };
    const frames: Array<() => void> = [];
    const confirmations: any[] = [];
    let selection: ((pane: typeof target, context: typeof contextRef.current) => void) | undefined;

    // Fake values; the selection request stores its callback so the test can finish it later.
    const scope = {
      stateRef, currentContextRef: contextRef, pendingTransitionRef: { current: null },
      toolbarConfirmationRevisionRef: { current: 0 }, cancelPendingTransition() {},
      chartWindowContextsMatch: (a: typeof target, b: typeof contextRef.current) => a.symbol === b.symbol && a.timeframe === b.timeframe,
      createToolbarTargetConfirmation: (_state: unknown, pane: unknown, context: unknown) => ({ pane, context }),
      requestAnimationFrame: (frame: () => void) => frames.push(frame),
      requestPaneSelection: (_pane: unknown, confirmed: NonNullable<typeof selection>) => { selection = confirmed; },
    };

    // Run it: nothing is confirmed yet, and the real selection path was used.
    evaluate(initializer.arguments[0].getText(windows), scope)((value: unknown) => confirmations.push(value));
    assert.equal(confirmations.length, 0, change);
    assert.ok(selection, `${change}: the real context-selection path must remain in use`);

    // Finish the selection: the target is now active with its symbol. Still nothing is confirmed.
    stateRef.current = { ...stateRef.current, activePaneId: target.id };
    contextRef.current = { symbol: target.symbol, timeframe: target.timeframe };
    selection(target, contextRef.current);
    assert.equal(confirmations.length, 0, 'pane-local restoration still runs before the toolbar callback');

    // After the frame runs, one confirmation for the right pane and symbol.
    frames.splice(0).forEach((frame) => frame());
    assert.equal(confirmations.length, 1);
    assert.equal(confirmations[0].pane.id, target.id);
    assert.equal(confirmations[0].context.symbol, target.symbol);
  }
});
