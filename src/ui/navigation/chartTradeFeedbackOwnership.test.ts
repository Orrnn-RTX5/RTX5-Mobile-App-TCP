// ============================================================================
// FILE: src/ui/navigation/chartTradeFeedbackOwnership.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests verifying ownership, focus lifecycle, and dismissal behavior of
//   the Chart trade execution feedback UI (`ChartTradeFeedbackPortal` and
//   `TradeFeedbackModal`):
//     1. `ChartTradeFeedbackPortal` publishes feedback into the elevated root
//        portal while `ChartScreen` is focused, immediately releases the global
//        host when `ChartScreen` blurs (preventing background async results
//        from popping up over other tabs), renders inline when disabled, and
//        cleans up on unmount.
//     2. `TradeFeedbackModal` renders error details (`'Trade Failed'`) and
//        invokes `onClose` from all three dismissal targets (backdrop, close
//        icon, and `'Dismiss'` button).
//     3. `ChartScreen.native.tsx` guards popup state with focus checks while
//        keeping background order reconciliation active.
// ============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to load component source files.
import { readFileSync } from 'node:fs';

// Path resolver used to locate source files from the workspace root.
import { resolve } from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Node VM module used to execute transpiled CommonJS component modules with mocked imports.
import vm from 'node:vm';

// TypeScript compiler API used to transpile TSX components in memory.
import ts from 'typescript';

// Portal controller factory used by `ChartTradeFeedbackPortal`.
import { createChartTradeSheetPortalController } from './chartTradeSheetPortalController';

// Presentation helper functions used by `TradeFeedbackModal`.
import * as feedbackPresentation from '../components/tradeFeedbackPresentation';

// Shared typography tokens imported by `TradeFeedbackModal`.
import * as typography from '../theme/typography';

// Transpiles the TSX file at `path` into CommonJS and runs it inside an isolated VM with mocked `dependencies`.
function loadComponent(path: string, dependencies: Record<string, unknown>) {
  // Object that collects the transpiled module's `exports`.
  const exports: Record<string, any> = {};

  // Read the UTF-8 source text of the target component file.
  const source = readFileSync(resolve(process.cwd(), path), 'utf8');

  // Transpile TypeScript + JSX and execute inside a new VM context with a custom `require` resolver.
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText, { exports, require: (name: string) => {
    // Throw if the component imports a module that wasn't explicitly provided in `dependencies`.
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  } });

  // Return the populated `exports` object.
  return exports;
}

// Lightweight mock `React.createElement` that returns a plain `{ type, props }` tree node for inspection.
const createElement = (type: unknown, props: any, ...children: unknown[]) => ({
  type, props: { ...props, children },
});

// Test 1: Verifies that `ChartTradeFeedbackPortal` releases the global feedback portal host on blur
// and ignores late background updates while unfocused.
test('feedback releases the global host on blur even while the chart trade sheet remains enabled', () => {
  // Create a fresh portal controller instance.
  const controller = createChartTradeSheetPortalController();

  // Simulated navigation focus flag and hook cursor indices.
  let focused = true; let refIndex = 0; let effectIndex = 0;

  // Persistent arrays simulating `useRef` and `useLayoutEffect` across renders.
  const refs: { current: unknown }[] = [];
  const effects: { deps: unknown[]; cleanup?: () => void }[] = [];
  let pending: (() => void)[] = [];

  // Minimal React runtime mock supporting refs, callbacks, and dependency-tracked `useLayoutEffect`.
  const react = {
    createElement, Fragment: 'Fragment', memo: (component: unknown) => component,
    createContext: () => ({}), useContext: () => controller,
    useRef: (value: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current: value }),
    useCallback: (callback: unknown) => callback,
    useLayoutEffect: (effect: () => (() => void) | undefined, deps: unknown[]) => {
      const index = effectIndex++; const previous = effects[index];

      // Skip re-running the effect if all dependency values are `Object.is`-equal to the previous render.
      if (previous && deps.every((value, i) => Object.is(value, previous.deps[i]))) return;

      // Run the previous effect cleanup before scheduling the new effect.
      previous?.cleanup?.();
      effects[index] = { deps };
      pending.push(() => { effects[index].cleanup = effect(); });
    },
  };

  // Load `ChartTradeFeedbackPortal` from `ChartTradeSheetPortal.tsx` with our mocked React and navigation hooks.
  const { ChartTradeFeedbackPortal } = loadComponent('src/ui/navigation/ChartTradeSheetPortal.tsx', {
    react, 'react-native': { StyleSheet: { create: (styles: unknown) => styles }, View: 'View' },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@react-navigation/native': { useIsFocused: () => focused },
    './chartTradeSheetPortalController': { createChartTradeSheetPortalController },
  });

  // Helper that renders `ChartTradeFeedbackPortal` and flushes queued `useLayoutEffect` callbacks.
  const render = (enabled: boolean, children: unknown) => {
    refIndex = 0; effectIndex = 0; pending = [];
    const output = ChartTradeFeedbackPortal({ enabled, children });
    pending.forEach(effect => effect());

    return output;
  };

  // When focused and `enabled = true`, inline output is `null` and content is published to `controller`.
  assert.equal(render(true, 'Chart error'), null);
  assert.equal(controller.getSnapshot().visible, true);
  assert.equal(controller.getSnapshot().renderCurrent?.(), 'Chart error');

  // Blur the screen (`focused = false`) and re-render.
  focused = false;
  assert.equal(render(true, 'Chart error'), null);

  // Verify the portal controller was released (`renderCurrent === null`, `visible === false`).
  assert.equal(controller.getSnapshot().renderCurrent, null);
  assert.equal(controller.getSnapshot().visible, false);

  // Simulate a late async error arriving while the screen is still unfocused.
  render(true, 'Late async error');
  assert.equal(controller.getSnapshot().renderCurrent, null, 'background results cannot recreate the host');

  // Refocus the screen (`focused = true`) with `enabled = false` (sheet not active): feedback renders inline.
  focused = true;
  assert.deepEqual(render(false, 'inline feedback').props.children, ['inline feedback']);
  assert.equal(controller.getSnapshot().renderCurrent, null);

  // Re-enable the portal while focused: feedback renders through `controller` again.
  render(true, 'new Chart error');
  assert.equal(controller.getSnapshot().renderCurrent?.(), 'new Chart error');

  // Run unmount cleanups and verify ownership is released.
  effects.forEach(effect => effect.cleanup?.());
  assert.equal(controller.getSnapshot().renderCurrent, null, 'unmount releases its owner');
});

// Test 2: Verifies that `TradeFeedbackModal` renders the error title/message and wires all 3 close targets to `onClose`.
test('Trade Failed backdrop, close icon and Dismiss invoke only the close callback', () => {
  // Minimal theme palette stub for `TradeFeedbackModal`.
  const palette = { trading: { buy: { primary: 'blue' }, sell: { primary: 'red' }, profit: 'green', loss: 'red' } };

  // Load `TradeFeedbackModal` and `TRADE_MODAL_INITIAL` with mocked React Native dependencies.
  const { TradeFeedbackModal, TRADE_MODAL_INITIAL } = loadComponent('src/ui/components/TradeFeedbackModal.tsx', {
    react: { createElement, memo: (component: unknown) => component },
    'react-native': { Platform: { OS: 'android' }, ScrollView: 'ScrollView', Text: 'Text', View: 'View', StyleSheet: { create: (styles: unknown) => styles } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    './FastPressable': { FastPressable: 'Pressable' },
    '../theme/glass': { GDark: palette, GLight: palette },
    '../theme/typography': typography,
    './tradeFeedbackPresentation': feedbackPresentation,
  });

  // Sample visible error state for a failed trade attempt.
  const state = { visible: true, type: 'error', title: 'Trade Failed', message: 'A fresh executable quote is required.' };

  // Counter tracking how many times `onClose` is invoked.
  let closes = 0;

  // Render the modal tree.
  const tree = TradeFeedbackModal({ state, onClose: () => closes++ });

  // Collect all `Pressable` nodes and `Text` strings from the rendered virtual tree.
  const pressables: any[] = []; const texts: string[] = [];
  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (node.type === 'Pressable') pressables.push(node);
    if (node.type === 'Text') texts.push(node.props.children.join(''));
    visit(node.props?.children);
  };

  visit(tree);

  // Verify the title, error message, and `'Dismiss'` button label are rendered.
  assert.ok(texts.includes('Trade Failed'));
  assert.ok(texts.includes(state.message), 'genuine quote failures remain visible');
  assert.ok(texts.includes('Dismiss'));

  // Verify there are exactly 3 pressables (backdrop, close icon button, and Dismiss button) and each calls `onClose`.
  assert.equal(pressables.length, 3);
  pressables.forEach((button, i) => {
    button.props.onPress();
    assert.equal(closes, i + 1);
  });

  // Verify `TRADE_MODAL_INITIAL` (`visible: false`) renders `null`.
  assert.equal(TradeFeedbackModal({ state: TRADE_MODAL_INITIAL, onClose: () => closes++ }), null);
});

// Test 3: Verifies that `ChartScreen.native.tsx` guards trade feedback popups with focus checks while still scheduling order reconciliation.
test('Chart suppresses only background popup presentation and clears it on blur', () => {
  // Read the `ChartScreen.native.tsx` source code.
  const source = readFileSync(resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'), 'utf8');

  // Verify feedback state is only set when trade execution is focused.
  assert.match(source, /if \(isTradeExecutionFocused\(\)\) setTradeFeedbackState\(feedback\)/);

  // Verify `handleTradeFeedbackClose` resets feedback state to `TRADE_MODAL_INITIAL`.
  assert.match(source, /handleTradeFeedbackClose = useCallback\(\(\) => setTradeFeedbackState\(TRADE_MODAL_INITIAL\), \[\]\)/);

  // Verify losing screen focus clears any visible trade feedback popup.
  assert.match(source, /if \(!isScreenFocused\) handleTradeFeedbackClose\(\)/);

  // Verify background order/position refresh scheduling remains active regardless of focus.
  assert.match(source, /chartTradeResultRefreshScheduler\.schedule\(/, 'order reconciliation remains active');
});
