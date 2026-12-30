// =============================================================================
// FILE: chartTradeOptionPosition.test.ts
//
// Tests that the order-type tabs and the SL/TP panel stay still and react at once. The trade panel
// on the chart and the Order Ticket screen both show a row of order-type tabs that the user can
// scroll sideways (Market Execution, Buy Limit, Sell Limit, ...). When the user scrolls that row
// by hand and then taps a tab, the row must not jump. SL/TP means stop loss / take profit; its
// panel must appear in its final place without an animation.
//
// How it checks: it reads the real screen source files with the TypeScript parser, pulls out small
// pieces of code (callbacks, effects, JSX props), runs them in a sandbox with fake inputs, and
// records any scroll or animation calls.
//
// Source files read: the native chart screen and the Order Ticket screen.
// =============================================================================

// Test tools, the file reader, a sandbox to run code text, the TypeScript parser, and the list of
// order types.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { CHART_ORDER_TYPES } from './chartTradeOrderUtils';

// Reads a source file and turns it into a syntax tree so the tests can search it.
const parse = (path: string) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const native = parse('src/features/chart/ChartScreen.native.tsx');
const ticket = parse('src/features/trade/OrderTicketScreen.tsx');

// Finds a variable by name whose value is a call such as a remembered callback, and returns the
// code text of the function passed as its first argument. Returns nothing when not found.
function callback(file: ts.SourceFile, name: string) {
  let result: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === name
      && node.initializer && ts.isCallExpression(node.initializer)) result = node.initializer.arguments[0];

    ts.forEachChild(node, visit);
  };

  visit(file);

  return result?.getText(file);
}

// Turns a piece of TypeScript or JSX code into plain JavaScript and runs it in a sandbox. The
// scope gives the fake values the code expects. Returns the value of the code.
function evaluate(code: string, scope: Record<string, any>): any {
  const exports: Record<string, any> = {};
  runInNewContext(ts.transpileModule(`exports.value = (${code});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText, { exports, ...scope });

  return exports.value;
}

// Finds every effect (code React runs after the screen is drawn) that calls the given scroll
// helper, and returns the code of each effect function.
function centeringEffects(file: ts.SourceFile, scrollName: string) {
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText(file) === 'useEffect'
      && node.arguments[0]?.getText(file).includes(scrollName)) found.push(node.arguments[0].getText(file));

    ts.forEachChild(node, visit);
  };

  visit(file);

  return found;
}

// Rule: in the chart trade panel, choosing a different order type must not scroll either tab row
// (the one in the overlay and the inline one), even after queued animation frames run. A row that
// jumps after the user scrolled it is confusing.
test('changing chart selection preserves both manually scrolled option rails after queued frames', () => {
  // Every scroll request is recorded in "moves"; frames waiting for the next screen frame are kept
  // in "frames" so the test can run them by hand.
  const moves: unknown[] = [];
  const frames: Array<() => void> = [];

  // Fake values the chart code needs: both tab rows with a scroll function that records calls, the
  // size and place of each tab, and the visible width of each row.
  const scope: Record<string, any> = {
    showChartTradeSheet: true,
    chartTradeTypeTabsOverlayScrollRef: { current: { scrollTo: (value: unknown) => moves.push(value) } },
    chartTradeTypeTabsInlineScrollRef: { current: { scrollTo: (value: unknown) => moves.push(value) } },
    chartTradeTypeTabsOverlayLayoutsRef: { current: Object.fromEntries(CHART_ORDER_TYPES.map((type, i) => [type, { x: i * 110, width: 100 }])) },
    chartTradeTypeTabsInlineLayoutsRef: { current: Object.fromEntries(CHART_ORDER_TYPES.map((type, i) => [type, { x: i * 110, width: 100 }])) },
    chartTradeTypeTabsOverlayViewportWidthRef: { current: 300 },
    chartTradeTypeTabsInlineViewportWidthRef: { current: 300 },
    requestAnimationFrame: (frame: () => void) => frames.push(frame),
  };

  // Load the chart's tab scroll helper if the screen still has one.
  const scroll = callback(native, 'scrollChartTradeTypeTabsToOrderType');
  if (scroll) scope.scrollChartTradeTypeTabsToOrderType = evaluate(scroll, scope);

  // Select each order type in turn, run every effect that may scroll, then run the queued frames.
  // No scroll call may have happened.
  for (const type of CHART_ORDER_TYPES) {
    scope.chartTradeOrderType = type;
    for (const effect of centeringEffects(native, 'scrollChartTradeTypeTabsToOrderType')) evaluate(effect, scope)();
    frames.splice(0).forEach((frame) => frame());
    assert.deepEqual(moves, [], `${type}: selecting a tab must not scroll its neighbors`);
  }
});

// Rule: on the Order Ticket screen, tapping an order-type tab only changes the selected type. The
// tab row must not move, and the tab's extra touch area must not reach left or right, so a tap
// cannot land on the neighbour tab.
test('ticket option taps update only selection without scrolling the rail', () => {
  let press = '';
  let hitSlop = '';

  // Walk the ticket screen code and find the order-type tab button. Keep the code of its press
  // handler and of its extra touch area setting.
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.getText(ticket).includes('orderTicket.orderType.')) {
      const attribute = node.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText(ticket) === 'onPress');
      if (attribute && ts.isJsxAttribute(attribute) && attribute.initializer && ts.isJsxExpression(attribute.initializer)) {
        press = attribute.initializer.expression!.getText(ticket);
      }

      const hit = node.attributes.properties.find((prop) => ts.isJsxAttribute(prop) && prop.name.getText(ticket) === 'hitSlop');
      if (hit && ts.isJsxAttribute(hit) && hit.initializer && ts.isJsxExpression(hit.initializer)) {
        hitSlop = hit.initializer.expression!.getText(ticket);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(ticket);

  // Both pieces must exist, and the extra touch area must be zero on the left and right.
  assert.ok(press);
  assert.ok(hitSlop);
  assert.equal(evaluate(hitSlop, {}).left, 0);
  assert.equal(evaluate(hitSlop, {}).right, 0);

  // Fake ticket state: no type is locked, the chosen type is saved in "selected", and the tab row
  // records scroll requests.
  const moves: unknown[] = [];
  let selected = 'Market Execution';
  const scope: Record<string, any> = {
    isPendingOrderTypeBackendLocked: () => false,
    setOrderType: (type: string) => { selected = type; },
    orderTypeTabsRef: { current: { scrollTo: (value: unknown) => moves.push(value) } },
    orderTypeTabsViewportWidthRef: { current: 300 },
    orderTypeTabLayoutsRef: { current: Object.fromEntries(CHART_ORDER_TYPES.map((type, i) => [type, { x: i * 110, width: 100 }])) },
  };

  const scroll = callback(ticket, 'scrollOrderTypeTabsToSelection');
  if (scroll) scope.scrollOrderTypeTabsToSelection = evaluate(scroll, scope);

  // Tap each tab, then run the effects that react to the new type. The chosen type must change and
  // the row must not scroll.
  for (const type of CHART_ORDER_TYPES) {
    scope.option = type;
    evaluate(press, scope)();
    scope.orderType = selected;
    for (const effect of centeringEffects(ticket, 'scrollOrderTypeTabsToSelection')) evaluate(effect, scope)();
    assert.equal(selected, type);
    assert.deepEqual(moves, [], `${type}: tapping must leave neighboring options in place`);
  }
});

// Rule: when the SL/TP panel is opened or hidden from a toolbar tap ("instant"), it jumps straight
// to its final place with no spring or timing animation. A normal expand still animates. This
// makes the panel feel instant on the device.
test('instant SL/TP presentation reaches its final offset without scheduling entrance or exit animation', () => {
  // Fake panel state. The hidden place is 600, collapsed is 400 and expanded is 0. Spring and
  // timing animations are recorded instead of run.
  const animations: string[] = [];
  let hidden = 0;
  const scope: Record<string, any> = {
    showChartTradeSheet: false,
    chartTradeSheetFocusStateRef: {
      current: {
        showChartTradeSheet: false,
        chartTradeCommentFocused: false,
        chartTradeVolumeInputFocused: false,
      },
    },
    chartTradeSheetHiddenTranslateY: 600,
    chartTradeSheetDragStartY: { value: 600 }, chartTradeSheetTranslateY: { value: 600 },
    chartTradeSheetLastVisibleOffsetRef: { current: 400 },
    resolveChartTradeSheetTranslateY: (mode: string) => mode === 'hidden' ? 600 : mode === 'collapsed' ? 400 : 0,
    setShowChartTradeSheet: (shown: boolean) => {
      scope.showChartTradeSheet = shown;
      scope.chartTradeSheetFocusStateRef.current.showChartTradeSheet = shown;
    },
    setChartTradeSheetMode: () => {},
    finalizeChartTradeSheetHide: () => {
      hidden++;
      scope.showChartTradeSheet = false;
      scope.chartTradeSheetFocusStateRef.current.showChartTradeSheet = false;
    },
    withSpring: () => { animations.push('spring'); return -1; },
    withTiming: () => { animations.push('timing'); return -1; },
  };

  // Load the real function that moves the trade panel.
  const snap = callback(native, 'snapTradeSheet')!;

  // Instant open: the panel is at the collapsed place at once, with no animation.
  evaluate(snap, scope)('collapsed', true);
  assert.equal(scope.chartTradeSheetTranslateY.value, 400);
  assert.deepEqual(animations, []);

  // Instant hide: the hide is finished at once, still with no animation.
  scope.showChartTradeSheet = true;
  scope.chartTradeSheetFocusStateRef.current.showChartTradeSheet = true;
  evaluate(snap, scope)('hidden', true);
  assert.equal(hidden, 1);
  assert.deepEqual(animations, []);

  // A normal (not instant) expand still uses the spring animation.
  evaluate(snap, scope)('expanded');
  assert.deepEqual(animations, ['spring'], 'existing drag/expand animation remains available');
});

// Rule: the unified Pending Order / SL-TP (trade-clock) button in the horizontal scrollable chart toolbar
// waits for press release (no activateOnPressIn / activateOnTouchStart) so horizontal scrolling
// never activates the trade sheet, while still using zero artificial press delay on normal taps.
test('the unified Pending Order toolbar button waits for release to protect horizontal scrolling without press delay', () => {
  let opening = '';

  // Find the toolbar button whose press opens Pending Order / SL-TP, and turn its opening tag into
  // a self-closing tag so it can run on its own.
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) && node.getText(native).includes("routeChartWindowToolbarAction('pending')")) {
      opening = node.getText(native).replace(/>$/, '/>');
    }

    ts.forEachChild(node, visit);
  };

  visit(native);
  assert.ok(opening);
  const routes: string[] = [];

  // Run the tag with a fake React that just returns the props, so the test can read them.
  const props = evaluate(opening, {
    React: { createElement: (_type: unknown, attributes: unknown) => attributes }, Pressable: 'Pressable',
    t: (label: string) => label,
    styles: {}, compactHeaderUsesTwoPages: true, chartPendingToolbarBackendLocked: false, showChartTradeSheet: false,
    routeChartWindowToolbarAction: (action: string) => routes.push(action),
  });

  // Inside the horizontal ScrollView, Pending Order / SL-TP must not fire on press-in/touch-start while scrolling.
  assert.equal(props.activateOnPressIn, undefined);
  assert.equal(props.activateOnTouchStart, undefined);
  assert.equal(props.unstable_pressDelay, 0);
  props.onPress();
  assert.deepEqual(routes, ['pending']);
});
