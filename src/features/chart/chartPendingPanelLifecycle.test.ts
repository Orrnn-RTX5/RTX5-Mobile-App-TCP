// =============================================================================
// FILE: chartPendingPanelLifecycle.test.ts
//
// Tests for the SL/TP toolbar button on the native Chart screen and the trade panel it opens and
// closes. SL/TP = stop loss / take profit. The panel lets the user set SL/TP guide lines for a
// market order (Market Execution = buy or sell now) or set up a pending order (an order that waits
// for a price, such as Buy Limit). How it checks: it parses ChartScreen.native.tsx with the
// TypeScript compiler, copies out the real code of the toolbar callbacks and the "is the toolbar
// locked" expression, compiles them, and runs them in a sandbox. The sandbox gives them fake
// versions of everything they call and records what happens (panel shown or hidden, drafts reset,
// new drafts created). Rules protected here:
// - closing a pending order panel clears its guides; reopening starts fresh with Buy Limit;
// - the toolbar looks locked exactly when pressing it does nothing (for each broker capability);
// - logged-out users cannot open the panel, and old callbacks stop working after logout;
// - a Market Execution SL/TP draft survives hiding and reopening the panel;
// - the panel opens and hides at once (no animation delay).
// =============================================================================

// Test tools, file reading, a sandbox runner, the TypeScript compiler, the order type helpers, the
// chart trade helpers and the broker capability helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import {
  CHART_ORDER_TYPES,
  isPendingChartOrderType,
  type ChartOrderType,
} from './chartTradeOrderUtils';
import {
  resolveChartSltpToolbarTapMode,
  shouldShowChartTradePreviewOnChart,
} from './chartTradeInteractionUtils';
import {
  isChartTradePanelBackendLocked,
  MARKET_AND_POSITION_SLTP_CAPABILITIES,
  NO_BROKER_SLTP_CAPABILITIES,
  type TradeBackendCapabilities,
} from '../trade/tradeBackendCapabilities';

// Parse the Chart screen source into a syntax tree.
const source = readFileSync('src/features/chart/ChartScreen.native.tsx', 'utf8');
const tree = ts.createSourceFile('chart.tsx', source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX);

// The code texts to find: the activate callback, the toolbar press handler, and the expression
// that says if the toolbar is locked.
let activationCallback = '';
let activationHandlerCallback = '';
let toolbarLockExpression = '';

// Walk the tree and copy each of the three pieces of code by the name of its variable. For the two
// callbacks, take the first argument of the call (the function given to the hook).
const visit = (node: ts.Node) => {
  if (
    ts.isVariableDeclaration(node)
    && ts.isIdentifier(node.name)
    && node.initializer
  ) {
    if (node.name.text === 'chartSlTpBackendLocked') {
      toolbarLockExpression = node.initializer.getText(tree);
    } else if (ts.isCallExpression(node.initializer)) {
      if (node.name.text === 'activateDirectChartProtection') {
        activationCallback = node.initializer.arguments[0].getText(tree);
      } else if (node.name.text === 'handleActivateDirectChartProtection') {
        activationHandlerCallback = node.initializer.arguments[0].getText(tree);
      }
    }
  }

  ts.forEachChild(node, visit);
};

visit(tree);

// Stop early with a clear message if one of them is missing.
assert.ok(activationCallback, 'the native toolbar activation callback must exist');
assert.ok(activationHandlerCallback, 'the native toolbar press handler must exist');
assert.ok(toolbarLockExpression, 'the native toolbar capability state must exist');

// Turn the three pieces into one small plain JavaScript module that exports them.
const compiledActivation = ts.transpileModule(`
  exports.activate = ${activationCallback};
  exports.handleActivate = ${activationHandlerCallback};
  exports.toolbarLocked = ${toolbarLockExpression};
`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

// Helper: build a test panel. It runs the copied code in a sandbox with fake versions of the
// screen's state and functions, for a given order type, panel visibility, direct protection state,
// broker capabilities and login state.
const createPanel = (
  orderType: ChartOrderType,
  visible: boolean,
  directProtectionActive = false,
  capabilities: TradeBackendCapabilities = {
    pendingOrderPreview: true,
    pendingOrders: false,
    sltp: MARKET_AND_POSITION_SLTP_CAPABILITIES,
  },
  isLoggedIn = true,
) => {
  // Records: each panel reset, each new protection draft baseline, and each show/hide of the
  // panel.
  const resets: Array<{ orderType: ChartOrderType; enableProtectionDrafts: boolean; positionTargetOverride: unknown }> = [];
  const baselines: string[] = [];
  const presentations: Array<{ mode: string; instant: boolean }> = [];
  const exports: {
    activate?: () => void;
    handleActivate?: (confirmation: { paneId: string }) => void;
    toolbarLocked?: boolean;
  } = {};

  // The fake screen. Values like the order type and panel mode can change while the test runs.
  const sandbox = {
    exports,
    isLoggedIn,
    hasTradingSession: () => sandbox.isLoggedIn,
    chartTradeOrderType: orderType,
    chartDirectProtectionActive: directProtectionActive,
    chartTradeDisplayQuoteScopeKey: 'broker:account:EURUSD',
    showChartTradeSheet: visible,
    chartTradeSheetMode: visible ? 'collapsed' : 'hidden',
    chartProtectionDraftIdRef: { current: directProtectionActive ? 'existing-market-draft' : null as string | null },
    chartProtectionAwaitingTicketRef: { current: null },
    chartDirectProtectionOwnerPaneIdRef: { current: null },
    footerLotEditorFocused: false,
    footerLotEditorActiveRef: { current: false },
    pendingAndroidCloseDraftRef: { current: null as string | null },
    isPendingChartOrderType,
    isChartTradePanelBackendLocked: () => isChartTradePanelBackendLocked(capabilities),
    resolveChartSltpToolbarTapMode,
    resolveChartWindowCommandOwnerPaneId: (confirmation: { paneId: string }) => confirmation.paneId,
    runImmediateAction: (_name: string, callback: () => void) => callback(),
    activateDirectChartProtection: () => exports.activate!(),

    // Showing or hiding the panel is recorded and updates the fake panel state.
    snapTradeSheet: (mode: string, instant = false) => {
      presentations.push({ mode, instant });
      sandbox.chartTradeSheetMode = mode;
      sandbox.showChartTradeSheet = mode !== 'hidden';
    },

    // Setters update the fake state; reset and new-draft calls are recorded.
    setChartTradeOrderType: (next: ChartOrderType) => { sandbox.chartTradeOrderType = next; },
    setChartDirectProtectionActive: (active: boolean) => { sandbox.chartDirectProtectionActive = active; },
    resetChartTradePanelLevels: (next: ChartOrderType, options: typeof resets[number]) => {
      resets.push({ ...options, orderType: next });
    },
    createChartProtectionDraftId: () => 'new-market-draft',
    captureChartProtectionDraftBaseline: (draftId: string) => { baselines.push(draftId); },

    // Other calls do nothing here. Animation frames run at once.
    setSelectedChartPositionTicket: () => {},
    setInvalidatedChartPositionSymbol: () => {},
    setChartShowOnChartItem: () => {},
    closeChartTapMenu: () => {},
    setFooterLotPickerMode: () => {},
    finishFooterLotEditor: () => {},
    setFooterLotEditorOpening: () => {},
    Keyboard: { dismiss: () => {} },
    requestAnimationFrame: (callback: () => void) => { callback(); },
  };

  // Run the module in the sandbox and return easy handles for the tests.
  runInNewContext(compiledActivation, sandbox);

  return {
    state: sandbox,
    resets,
    baselines,
    presentations,
    activate: () => exports.activate!(),
    pressToolbar: () => exports.handleActivate!({ paneId: 'chart-pane' }),
    toolbarLocked: exports.toolbarLocked,

    // Whether guide lines would be drawn on the chart right now.
    hasGuides: () => shouldShowChartTradePreviewOnChart({
      showChartTradeSheet: sandbox.showChartTradeSheet,
      chartTradeSheetMode: sandbox.chartTradeSheetMode as 'hidden' | 'collapsed' | 'expanded',
      directProtectionActive: sandbox.chartDirectProtectionActive,
    }),
  };
};

// For each pending order type, with the panel open: pressing once hides the panel and its guide
// lines without creating a new draft. Pressing again opens a fresh Buy Limit panel with no SL/TP
// drafts and no Market Execution protection draft.
test('hiding any pending type clears its guides and reopening starts a fresh Buy Limit', () => {
  for (const orderType of CHART_ORDER_TYPES.filter(isPendingChartOrderType)) {
    const panel = createPanel(orderType, true);
    panel.activate();
    assert.equal(panel.state.showChartTradeSheet, false, orderType);
    assert.equal(panel.hasGuides(), false, orderType);
    assert.equal(panel.resets.length, 0, 'closing must not reseed a hidden draft');

    // Second press: one reset to Buy Limit, panel folded but visible, guides shown.
    panel.activate();
    assert.equal(panel.state.chartTradeOrderType, 'Buy Limit', orderType);
    assert.equal(panel.state.chartTradeSheetMode, 'collapsed');
    assert.equal(panel.hasGuides(), true);
    assert.equal(panel.resets.length, 1);
    assert.equal(panel.resets[0].orderType, 'Buy Limit');
    assert.equal(panel.resets[0].enableProtectionDrafts, false);
    assert.equal(panel.resets[0].positionTargetOverride, null);
    assert.equal(panel.state.chartDirectProtectionActive, false);
    assert.equal(panel.state.chartProtectionDraftIdRef.current, null);
    assert.equal(panel.baselines.length, 0, 'pending reopening must not create a market protection draft');
  }
});

// For three broker capability sets (only pending preview, nothing, only market SL/TP), the toolbar
// looks locked exactly when pressing it does not open the panel.
test('toolbar appearance and press access agree for pending-only, unavailable, and market-only capabilities', () => {
  const scenarios = [
    { pendingOrderPreview: true, pendingOrders: false, sltp: NO_BROKER_SLTP_CAPABILITIES, locked: false },
    { pendingOrderPreview: false, pendingOrders: false, sltp: NO_BROKER_SLTP_CAPABILITIES, locked: true },
    { pendingOrderPreview: false, pendingOrders: false, sltp: MARKET_AND_POSITION_SLTP_CAPABILITIES, locked: false },
  ];

  for (const { locked, ...capabilities } of scenarios) {
    const panel = createPanel('Market Execution', false, false, capabilities);
    assert.equal(panel.toolbarLocked, locked);
    panel.pressToolbar();
    assert.equal(panel.state.showChartTradeSheet, !locked);
  }
});

// Logged out, for every order type: the toolbar is locked and pressing it changes nothing.
test('logged-out users see a locked SL/TP toolbar and cannot open the panel', () => {
  for (const orderType of CHART_ORDER_TYPES) {
    const panel = createPanel(orderType, false, false, undefined, false);
    assert.equal(panel.toolbarLocked, true);
    panel.pressToolbar();
    assert.equal(panel.state.showChartTradeSheet, false);
    assert.equal(panel.state.chartDirectProtectionOwnerPaneIdRef.current, null);
    assert.equal(panel.resets.length, 0);
    assert.equal(panel.presentations.length, 0);
    assert.equal(panel.baselines.length, 0);
  }
});

// The same callback (kept from before) must check the login state at press time: after logout it
// does nothing, after login it opens the panel again.
test('a retained SL/TP callback stops immediately after logout and works again after login', () => {
  const panel = createPanel('Market Execution', false);
  assert.equal(panel.toolbarLocked, false);
  panel.state.isLoggedIn = false;
  panel.pressToolbar();
  assert.equal(panel.presentations.length, 0);
  panel.state.isLoggedIn = true;
  panel.pressToolbar();
  assert.equal(panel.state.showChartTradeSheet, true);
  assert.equal(panel.presentations.length, 1);
});

// Three SL/TP editing actions are copied out of the source and run with only a "no trading
// session" check available.
test('retained SL/TP editing actions do nothing without a current trading session', () => {
  for (const name of ['handleEnableChartTradeStops', 'handleToggleChartTradeStopLevel', 'handleOpenChartTradeStopStepper']) {
    let callback = '';

    // Find the action by name and copy the function given to its hook.
    const find = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && node.name.getText(tree) === name
        && node.initializer && ts.isCallExpression(node.initializer)) {
        callback = node.initializer.arguments[0].getText(tree);
      }

      ts.forEachChild(node, find);
    };

    find(tree); assert.ok(callback, name);

    // Compile it and run it with nothing but the session check. If it tried to do anything else,
    // it would crash, so "does not throw" proves it stopped right away.
    const action = runInNewContext(ts.transpileModule(`(${callback})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2022 },
    }).outputText, { hasTradingSession: () => false });

    // No other dependencies are available: reaching an editor, popup, draft
    // setter or transport after logout fails this check.
    assert.doesNotThrow(() => action('sl'));
    assert.doesNotThrow(() => action('tp'));
  }
});

// With a Market Execution draft active, hiding the panel keeps its guides on the chart, and
// reopening shows the same draft (no reset, no new draft).
test('hiding and reopening active Market Execution preserves its direct protection draft', () => {
  const panel = createPanel('Market Execution', true, true);
  panel.activate();
  assert.equal(panel.state.showChartTradeSheet, false);
  assert.equal(panel.hasGuides(), true);
  panel.activate();
  assert.equal(panel.state.chartTradeOrderType, 'Market Execution');
  assert.equal(panel.state.chartTradeSheetMode, 'collapsed');
  assert.equal(panel.state.chartProtectionDraftIdRef.current, 'existing-market-draft');
  assert.equal(panel.resets.length, 0);
  assert.equal(panel.baselines.length, 0);
});

// The first open with Market Execution creates a new protection draft (with a baseline), but with
// no SL/TP lines turned on yet.
test('the initial toolbar open still creates Market Execution protection with no enabled guides', () => {
  const panel = createPanel('Market Execution', false);
  panel.activate();
  assert.equal(panel.state.chartTradeOrderType, 'Market Execution');
  assert.equal(panel.state.chartDirectProtectionActive, true);
  assert.equal(panel.state.chartProtectionDraftIdRef.current, 'new-market-draft');
  assert.deepEqual(panel.baselines, ['new-market-draft']);
  assert.equal(panel.resets.length, 1);
  assert.equal(panel.resets[0].orderType, 'Market Execution');
  assert.equal(panel.resets[0].enableProtectionDrafts, false);
  assert.equal(panel.resets[0].positionTargetOverride, null);
});

// For every order type, the first press shows the panel folded at once and the second press hides
// it at once.
test('toolbar presentation opens and hides immediately for market and every pending option', () => {
  for (const type of CHART_ORDER_TYPES) {
    const panel = createPanel(type, false);
    panel.pressToolbar();
    assert.deepEqual(panel.presentations, [{ mode: 'collapsed', instant: true }]);
    panel.pressToolbar();
    assert.deepEqual(panel.presentations, [
      { mode: 'collapsed', instant: true },
      { mode: 'hidden', instant: true },
    ]);
  }
});
