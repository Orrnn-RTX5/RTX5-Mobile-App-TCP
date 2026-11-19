// =============================================================================
// FILE: chartPendingPriceEditing.test.ts
//
// Tests the small editor popup (the "stepper" modal) used in the chart trade panel to change a
// number: the price of a pending order (an order waiting for a price), the second price of a
// stop-limit order, the lot size (volume), and the SL/TP (stop loss / take profit) prices. The
// popup has a text box, + and - buttons, a scrolling price wheel, and OK / Cancel.
//
// How it checks: it does not start the app. It reads the popup component from the trade controls
// file and some callbacks from the native chart screen, turns them into plain JavaScript, and runs
// them with a tiny home-made React (it keeps state in slots, runs effects, and redraws until
// nothing changes). The tests then "type" text, press buttons and scroll the wheel by calling the
// props directly, and check what the popup commits (sends back) and when it closes.
//
// Main rules: typed prices are used at once; empty, zero or broken text cannot be sent; only OK
// sends a value; live prices never overwrite what the user typed; the final price snaps to the
// broker's price step; editing or dragging a pending price never sends a trade.
// =============================================================================

// Test tools, the sandbox runner, the TypeScript compiler, and the real number helpers the popup
// needs (price formatting, decimal input reading, volume cleaning, price rounding).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { parsePositiveDecimalInput } from '../../../utils/decimalInput';
import { sanitizeTradeVolumeDraft } from '../../../utils/tradeVolume';
import { roundOrderTicketPrice } from '../../trade/orderTicketPreviewUtils';

// One drawn element of the fake React tree, and the kinds of value the popup can edit.
type Element = { type: string; props: Record<string, any>; children: unknown[] };

type EditorKind = 'price' | 'stopLimitPrice' | 'volume' | 'sl' | 'tp';

// Read the trade controls file and the native chart screen as syntax trees.
const controls = ts.createSourceFile('controls.tsx',
  readFileSync('src/features/chart/components/ChartTradeControls.tsx', 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

const native = ts.createSourceFile('native.tsx',
  readFileSync('src/features/chart/ChartScreen.native.tsx', 'utf8'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

// Find the popup component in the controls file and turn it into plain JavaScript that exports a
// render function. The test fails at once if the component is missing.
const component = controls.statements.find(node =>
  ts.isFunctionDeclaration(node) && node.name?.text === 'ChartStepperModal');

assert.ok(component);

const compiledComponent = ts.transpileModule(`${component.getText(controls)}\nexports.render = ChartStepperModal;`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS },
}).outputText;

// Turns a piece of code into JavaScript and runs it in a sandbox with the given fake values.
// Returns the value of the code.
function evaluate<T>(code: string, scope: Record<string, unknown>): T {
  const exports: { value?: T } = {};
  runInNewContext(ts.transpileModule(`exports.value = (${code});`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, ...scope });

  return exports.value!;
}

// Finds a named callback in the native chart screen and returns the code of its function. Fails if
// the screen no longer has it.
function nativeCallback(name: string): string {
  let result = '';
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(native) === name
      && node.initializer && ts.isCallExpression(node.initializer)) {
      result = node.initializer.arguments[0].getText(native);
    }

    ts.forEachChild(node, visit);
  };

  visit(native);
  assert.ok(result, `${name} must be present in the native screen`);

  return result;
}

// Reads how the chart screen sets two popup props for an editor kind: whether the text box is
// editable, and whether it shows the SL/TP style price readout. Both must be found.
function nativeEditorProps(kind: EditorKind) {
  const props: Record<string, boolean> = {};
  const visit = (node: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))
      && node.tagName.getText(native) === 'ChartStepperModal') {
      for (const attribute of node.attributes.properties) {
        if (!ts.isJsxAttribute(attribute)) continue;
        const name = attribute.name.getText(native);
        if (name !== 'editable' && name !== 'priceReadout') continue;
        assert.ok(attribute.initializer && ts.isJsxExpression(attribute.initializer)
          && attribute.initializer.expression);
        props[name] = evaluate<boolean>(attribute.initializer.expression.getText(native), {
          chartStepperEditor: { kind },
        });
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(native);
  assert.equal(Object.keys(props).length, 2);

  return props;
}

// Returns an element and every element inside it, as one flat list.
function descendants(node: unknown): Element[] {
  if (Array.isArray(node)) return node.flatMap(descendants);
  if (!node || typeof node !== 'object' || !('type' in node)) return [];
  const element = node as Element;

  return [element, ...element.children.flatMap(descendants)];
}

// Joins all text inside an element, for example the label of a button.
function textContent(node: unknown): string {
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);

  return node && typeof node === 'object' && 'children' in node
    ? textContent((node as Element).children) : '';
}

// Starts the popup for one editor kind with sample values (default price 4011.74, step 0.01, 2
// decimals) and returns helpers to draw it, find the text box, buttons and wheel, change its
// props, and read what was committed and how often it closed.
function mount(kind: EditorKind, options: {
  initial?: number; step?: number; decimals?: number; min?: number; max?: number;
  onCommit?: (value: number) => void;
} = {}) {
  // State of the fake React: stored hook values, waiting effects, committed values, the hook
  // counter, a "something changed" flag, and counters for closes and keyboard hides.
  const slots: any[] = [];
  const effects: Array<() => void> = [];
  const commits: number[] = [];
  let cursor = 0;
  let changed = false;
  let closes = 0;
  let keyboardDismisses = 0;

  // True when a hook's input list did not change, the same check React uses.
  const sameDependencies = (before: unknown[] | undefined, next: unknown[]) =>
    !!before && before.length === next.length && next.every((value, index) => Object.is(value, before[index]));

  // A tiny React. Elements are plain objects. State and refs live in slots by call order.
  // Callbacks are kept while their inputs stay the same. Effects run after a draw when their
  // inputs change.
  const react = {
    createElement: (type: string, props: object, ...children: unknown[]) => ({ type, props: props ?? {}, children }),
    useState: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;

      // The state setter. It marks the popup for another draw when the value really changes.
      return [slots[index], (next: unknown) => {
        const value = typeof next === 'function' ? next(slots[index]) : next;
        if (!Object.is(value, slots[index])) changed = true;
        slots[index] = value;
      }];
    },
    useRef: (initial: unknown) => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useCallback: (callback: unknown, dependencies: unknown[]) => {
      const index = cursor++;
      if (!sameDependencies(slots[index]?.dependencies, dependencies)) slots[index] = { callback, dependencies };
      return slots[index].callback;
    },
    useEffect: (effect: () => void, dependencies: unknown[]) => {
      const index = cursor++;
      if (!sameDependencies(slots[index], dependencies)) effects.push(effect);
      slots[index] = dependencies;
    },
  };

  // Run the popup code with the fake React and simple names for the native parts. The keyboard
  // hide call is counted.
  const exports: { render?: (props: object) => Element } = {};
  runInNewContext(compiledComponent, {
    exports, React: react,
    View: 'View', Text: 'Text', TextInput: 'TextInput', Modal: 'Modal', Pressable: 'Pressable',
    PriceScrollWheel: 'PriceScrollWheel',
    StyleSheet: { absoluteFillObject: {} }, OVERLAY_MODAL_PROPS: {},
    Keyboard: { dismiss: () => { keyboardDismisses++; } },
    useTranslation: () => ({ t: (value: string) => value }),
    formatBackendPrice, parsePositiveDecimalInput, sanitizeTradeVolumeDraft,
  });

  // The props the chart screen would give the popup. Commits and closes are recorded.
  const props = {
    visible: true, title: kind === 'price' ? 'Price' : kind,
    initial: options.initial ?? 4011.74, step: options.step ?? 0.01,
    decimals: options.decimals ?? 2, min: options.min, max: options.max,
    ...nativeEditorProps(kind), styles: {},
    onCommit: (value: number) => { commits.push(value); options.onCommit?.(value); },
    onClose: () => { closes++; },
  };

  // Draws the popup and runs its effects, again and again until no state changes. If it does not
  // settle within 10 draws the test fails, because that would mean an endless redraw loop.
  const render = () => {
    let tree: Element;
    let renders = 0;
    do {
      assert.ok(++renders <= 10, 'component must settle after its effects');
      cursor = 0;
      changed = false;
      tree = exports.render!(props);
      effects.splice(0).forEach(effect => effect());
    } while (changed);

    return tree;
  };

  // Find the text box, or a button by its label. A missing button fails the test.
  const input = (tree = render()) => descendants(tree).find(node => node.type === 'TextInput');
  const button = (label: string, tree = render()) => {
    const found = descendants(tree).find(node => node.type === 'Pressable' && textContent(node) === label);
    assert.ok(found, `${label} button must be present`);
    return found;
  };

  // The helpers each test uses.
  return {
    render, input, button, commits,
    wheel: (tree = render()) => descendants(tree).find(node => node.type === 'PriceScrollWheel'),
    updateProps: (next: Partial<{ visible: boolean; initial: number }>) => { Object.assign(props, next); },
    counts: () => ({ closes, keyboardDismisses }),
  };
}

// Rule: price, stop-limit price and volume have a text box with a number keyboard that selects all
// text on focus. SL and TP have no text box; they keep their price readout.
test('native pending price and stop-limit editors expose numeric input while SL/TP keep their existing readout', () => {
  for (const kind of ['price', 'stopLimitPrice', 'volume'] as const) {
    const input = mount(kind).input();
    assert.ok(input, `${kind} must be manually editable`);
    assert.equal(input.props.keyboardType, 'decimal-pad');
    assert.equal(input.props.selectTextOnFocus, true);
  }

  for (const kind of ['sl', 'tp'] as const) assert.equal(mount(kind).input(), undefined);
});

// Rule: if the user types and taps OK right away, the typed price is sent, even before the popup
// redraws. A comma works as the decimal mark too. The popup then closes once.
test('pending entry and stop-limit prices commit the latest typed decimal even before React renders again', () => {
  for (const kind of ['price', 'stopLimitPrice'] as const) {
    for (const decimal of ['4009.25', '4009,25']) {
      const modal = mount(kind);

      // Use the same drawn tree for typing and pressing OK, as a very fast tap would.
      const tree = modal.render();
      modal.input(tree)!.props.onChangeText(decimal);
      modal.button('OK', tree).props.onPress();
      assert.deepEqual(modal.commits, [4009.25]);
      assert.equal(modal.counts().closes, 1);
    }
  }
});

// Rule: empty text, a lone dot, or zero cannot be sent. OK does nothing, stays disabled, the popup
// stays open, and leaving the text box does not send it either.
test('empty, partial and zero pending prices cannot commit or dismiss the editor', () => {
  for (const value of ['', '.', '0', '0.00']) {
    const modal = mount('price');
    const tree = modal.render();
    modal.input(tree)!.props.onChangeText(value);
    modal.button('OK', tree).props.onPress();
    assert.deepEqual(modal.commits, [], value);
    assert.equal(modal.counts().closes, 0, value);
    assert.equal(modal.button('OK').props.disabled, true, value);
    modal.input()!.props.onBlur();
    assert.deepEqual(modal.commits, [], 'blur must not submit an invalid pending price');
  }
});

// Rule: pasted text that is not a clean positive price (minus sign, two dots, letters, thousands
// comma, exponent, infinity) is refused, and the box keeps the old price.
test('malformed pasted prices are rejected without silently changing their numeric meaning', () => {
  for (const value of ['-4010', '4.010.25', '4010abc', '4,010.25', '1e3', 'Infinity']) {
    const modal = mount('price');
    modal.input()!.props.onChangeText(value);
    assert.equal(modal.input()!.props.value, '4011.74', value);
    assert.deepEqual(modal.commits, []);
  }
});

// Rule: a tiny price like 0.001 with 2 decimals would round to zero, so it cannot be sent.
test('positive prices below display precision cannot become a zero pending entry', () => {
  const modal = mount('price', { decimals: 2 });
  const tree = modal.render();
  modal.input(tree)!.props.onChangeText('0.001');
  modal.button('OK', tree).props.onPress();
  assert.deepEqual(modal.commits, []);
  assert.equal(modal.counts().closes, 0);
});

// Rule: + and - change the number the user just typed by one step. Cancel throws the draft away
// and closes the popup without sending.
test('price step buttons apply to the latest typed number and cancel discards that draft', () => {
  const modal = mount('price', { step: 0.25 });
  const tree = modal.render();
  modal.input(tree)!.props.onChangeText('4009.25');
  modal.button('+', tree).props.onPress();
  assert.equal(modal.input()!.props.value, '4009.50');
  modal.button('−').props.onPress();
  assert.equal(modal.input()!.props.value, '4009.25');
  modal.button('Cancel').props.onPress();
  assert.deepEqual(modal.commits, []);
  assert.equal(modal.counts().closes, 1);
});

// Rule: pressing the keyboard's done key tidies the number (adds decimals) and hides the keyboard,
// but does not send. Only OK sends.
test('keyboard completion formats the draft but only explicit OK commits it', () => {
  const modal = mount('price');
  modal.input()!.props.onChangeText('4009.2');
  modal.input()!.props.onSubmitEditing();
  assert.equal(modal.input()!.props.value, '4009.20');
  assert.deepEqual(modal.commits, []);
  assert.equal(modal.counts().keyboardDismisses, 1);
  modal.button('OK').props.onPress();
  assert.deepEqual(modal.commits, [4009.2]);
});

// Rule: scrolling the wheel changes the draft price, a new live price does not undo it, and
// nothing is sent until OK. Volume has no wheel. For SL and TP the last wheel value is sent on OK
// even if the popup has not redrawn yet.
test('the scrolling price wheel updates the draft, survives live quotes and requires OK before committing', () => {
  for (const kind of ['price', 'stopLimitPrice'] as const) {
    const modal = mount(kind, { step: 0.25 });
    const tree = modal.render();

    // The wheel uses the same step as the buttons. Type a price, then scroll, then a live price
    // arrives.
    const wheel = modal.wheel(tree)!;
    assert.equal(wheel.props.step, 0.25);
    modal.input(tree)!.props.onChangeText('4009.25');
    wheel.props.onScrollStart();
    wheel.props.onChange(4009.75);
    modal.updateProps({ initial: 4012.5 });
    assert.equal(modal.input()!.props.value, '4009.75');
    assert.deepEqual(modal.commits, [], 'scrolling must not submit any order');
    modal.button('OK', tree).props.onPress();
    assert.deepEqual(modal.commits, [4009.75]);
  }

  // SL and TP: scroll and press OK on the same drawn tree.
  assert.equal(mount('volume').wheel(), undefined);
  for (const kind of ['sl', 'tp'] as const) {
    const modal = mount(kind);
    const tree = modal.render();
    modal.wheel(tree)!.props.onScrollStart();
    modal.wheel(tree)!.props.onChange(4010.5);
    modal.button('OK', tree).props.onPress();
    assert.deepEqual(modal.commits, [4010.5], 'SL/TP readouts commit the last scroll even before React renders');
  }
});

// Rule: after Cancel, the scrolled price is gone. When the popup opens again it starts from the
// newest price, both in the text box and on the wheel.
test('Cancel discards a scrolled price and reopening uses the latest initial value', () => {
  const modal = mount('price');
  modal.wheel()!.props.onScrollStart();
  modal.wheel()!.props.onChange(4020.25);
  modal.button('Cancel').props.onPress();
  assert.deepEqual(modal.commits, []);
  modal.updateProps({ visible: false }); modal.render();
  modal.updateProps({ visible: true, initial: 4013.5 });
  assert.equal(modal.input()!.props.value, '4013.50');
  assert.equal(modal.wheel()!.props.value, 4013.5);
});

// Rule: while the popup is open, new live prices do not replace what the user typed (even an empty
// box). After closing and opening again, the box starts from the newest price.
test('live initial-price updates preserve an edited draft and a new opening receives the current price', () => {
  for (const draft of ['4009.25', '']) {
    const modal = mount('price');
    modal.input()!.props.onChangeText(draft);
    modal.updateProps({ initial: 4012.5 });
    assert.equal(modal.input()!.props.value, draft, 'live quotes must not overwrite manual input');
    assert.deepEqual(modal.commits, []);

    // Close the popup, then open it again with a newer price.
    modal.updateProps({ visible: false });
    modal.render();
    modal.updateProps({ visible: true, initial: 4013.5 });
    assert.equal(modal.input()!.props.value, '4013.50', 'reopening must start from the latest initial price');
  }
});

// Rule: the price sent from the popup is rounded to the broker's price step (tick, 0.25 here) and
// only changes the pending order draft in the panel. It never calls a trade API and never changes
// an open position. A price that rounds to zero is ignored.
test('native price confirmation snaps to the broker tick and changes only the pending draft', () => {
  for (const kind of ['price', 'stopLimitPrice'] as const) {
    const changes: Array<{ kind: string; value: number }> = [];

    // Load the screen's real rounding function and its real commit handler.
    const roundTradePrice = evaluate<(value: number) => number>(nativeCallback('roundTradePrice'), {
      roundOrderTicketPrice, chartProtectionTickSize: 0.25, displayDecimals: 2,
    });

    const onCommit = evaluate<(value: number) => void>(nativeCallback('handleCommitChartStepperValue'), {
      chartStepperEditor: { kind }, roundTradePrice,
      setChartTradePrice: (value: number) => changes.push({ kind: 'price', value }),
      setChartTradeStopLimitPrice: (value: number) => changes.push({ kind: 'stopLimitPrice', value }),

      // A trap: any use of the trade API or of the position update fails the test.
      ordersApi: new Proxy({}, { get: () => { throw new Error('editing a draft must never call a trade API'); } }),
      commitChartTradeSheetStopsForPosition: () => { throw new Error('pending price editing must not modify a position'); },
    });

    // Type 4009.38, press OK: the draft becomes 4009.5 (the nearest 0.25 step).
    const modal = mount(kind, { onCommit });
    modal.input()!.props.onChangeText('4009.38');
    modal.button('OK').props.onPress();
    assert.deepEqual(changes, [{ kind, value: 4009.5 }]);
    onCommit(0.1);
    assert.equal(changes.length, 1, 'a broker tick rounding to zero must not change the draft');
  }
});

// Rule: dragging the price cards on the chart only moves the entry and stop-limit drafts. SL and
// TP stay unchanged, nothing is sent, and a bad value (not a number or below zero) is ignored.
test('dragging the pending price cards changes only entry/stop-limit drafts and never submits a trade', () => {
  // Current draft prices, and a setter maker that accepts a value or an update function like
  // React.
  const changes: Record<string, number> = { entry: 100, stopLimit: 99 };
  const update = (key: string) => (value: number | ((current: number) => number)) => {
    changes[key] = typeof value === 'function' ? value(changes[key]) : value;
  };

  // Load the screen's real drag handler with the panel open for a stop-limit pending order.
  // Changing SL, TP or calling the trade API fails the test.
  const apply = evaluate<(key: string, value: number) => void>(nativeCallback('applyChartTradePreviewDragPrice'), {
    showChartTradeSheet: true, chartDirectProtectionActive: false,
    isPendingChartOrder: true, isStopLimitChartOrder: true,
    chartTradeSlEnabled: false, chartTradeTpEnabled: false,
    roundTradePrice: (value: number) => Number((Math.round(value / 0.25) * 0.25).toFixed(2)),
    setChartTradePrice: update('entry'), setChartTradeStopLimitPrice: update('stopLimit'),
    setChartTradeSlPrice: () => assert.fail('entry drag must not modify SL'),
    setChartTradeTpPrice: () => assert.fail('entry drag must not modify TP'),
    ordersApi: new Proxy({}, { get: () => { throw new Error('dragging cannot submit any trade'); } }),
  });

  apply('entry', 110.25);
  apply('stopLimit', 109.5);
  assert.deepEqual(changes, { entry: 110.25, stopLimit: 109.5 });
  apply('entry', NaN); apply('entry', -1);
  assert.equal(changes.entry, 110.25);
});

// Rule: a typed lot size is sent as typed, and a value above the maximum is cut to the maximum.
test('volume editing keeps its bounds and existing typed-input behavior', () => {
  const modal = mount('volume', { initial: 0.01, min: 0.01, max: 10, step: 0.01 });
  const tree = modal.render();
  modal.input(tree)!.props.onChangeText('0.42');
  modal.button('OK', tree).props.onPress();
  assert.deepEqual(modal.commits, [0.42]);
  const bounded = mount('volume', { initial: 0.01, min: 0.01, max: 10 });
  bounded.input()!.props.onChangeText('99');
  bounded.button('OK').props.onPress();
  assert.deepEqual(bounded.commits, [10]);
});
