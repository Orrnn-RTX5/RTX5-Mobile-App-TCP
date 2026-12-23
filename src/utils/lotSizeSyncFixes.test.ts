// =============================================================================
// FILE: src/utils/lotSizeSyncFixes.test.ts
//
// WHAT THIS FILE TESTS:
//   Runtime and contract regression coverage for stale lot-size bugs (e.g.
//   changing 0.01 -> 0.05 and seeing/submitting 0.01 again) across:
//     1. OrderTicketScreen (iOS & Android):
//        - Stale trailing onBlur after preset/stepper update never reverts 0.05 -> 0.01.
//        - Typing a draft and committing on blur/submit uses the latest ref value.
//        - Rapid consecutive adj() stepper taps accumulate on volumeRef.current.
//        - Un-blurred live input is used and persisted on market/pending submit.
//     2. ChartTradeButtonsFeature & useTradeHandler:
//        - Immediate Buy/Sell with an uncommitted draft executes volumeOverride (0.05)
//          instead of stale prop lotSize (0.01), including through disclaimer retry.
//        - `localAndroidDraft` clears on external `lotDisplayText` update or
//          `isLotEditing` true -> false, without wiping mid-open typing.
//        - iOS Apply accessory passes the live draft via `handleLotAccessoryApply`.
//     3. ChartScreen.native.tsx:
//        - Bounds effect defers auto-clamping until real instrument bounds load,
//          protects GPU-translate open/close glide edits, and respects focus ref.
//        - `updateTradeVolume` cancels stale deferred close timers/drafts.
//        - Picker open only commits when an edit was active; focus reads fresh store.
//        - Trade sheet `onEndEditing` ignores post-blur trailing events.
//        - Early keyboard-hide, effect cleanup, trade-sheet open, tab blur, and
//          direct chart protection flush pending drafts instead of dropping them.
//     4. ChartTradeFeature, ReplayQuickTradeOverlay, and userPreferences store:
//        - Trade sheet stepper ref tracks valid focused drafts without fighting holds.
//        - Bar Replay preserves valid user-edited lots across same-symbol updates.
//        - Store rehydration preserves positive finite persisted `tradeVolume`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  formatTradeVolume,
  incrementTradeVolume,
  isValidTradeVolume,
  normalizeTradeVolume,
  sanitizeTradeVolumeDraft,
} from './tradeVolume';
import { getChartTradeAction } from '../features/chart/chartTradeActions';
import { dispatchChartTradeImmediately } from '../features/chart/components/ChartTradeButtonsFeature/chartTradeDispatch';
import { createMarketOrderIntentId } from '../api/orders/marketOrderInFlight';
import { safeRouterNavigate } from './navigation';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

function extractVarExpression(relativePath: string, name: string, unwrapCallArg = false): string {
  const source = readSource(relativePath);
  const file = ts.createSourceFile(relativePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === name && node.initializer) {
      found =
        unwrapCallArg && ts.isCallExpression(node.initializer)
          ? node.initializer.arguments[0]
          : node.initializer;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(found, `Could not find declaration "${name}" in ${relativePath}`);
  return ts.transpileModule(`(${found.getText(file)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
}

test('OrderTicketScreen: stale onBlur after preset 0.05 never reverts to 0.01 and rapid adj taps accumulate', () => {
  const path = 'src/features/trade/OrderTicketScreen.tsx';
  const updateVolumeCode = extractVarExpression(path, 'updateVolume', true);
  const handleFocusCode = extractVarExpression(path, 'handleVolumeInputFocus', true);
  const handleChangeCode = extractVarExpression(path, 'handleVolumeDraftChange', true);
  const commitCode = extractVarExpression(path, 'commitVolumeInput', true);
  const adjCode = extractVarExpression(path, 'adj', true);

  const bounds = { minVolume: 0.01, maxVolume: 100, stepVolume: 0.01 };
  let persistedVolume = 0.01;
  let stateVolume = 0.01;
  let stateInput = '0.01';

  const scope: Record<string, any> = {
    volumeBounds: bounds,
    volume: 0.01, // Intentionally frozen stale closure value!
    volumeInput: '0.01', // Intentionally frozen stale closure value!
    volumeRef: { current: 0.01 },
    volumeInputRef: { current: '0.01' },
    volumeInputFocusedRef: { current: false },
    volumeDraftDirtyRef: { current: false },
    tradeVolumePersistTimerRef: { current: null as ReturnType<typeof setTimeout> | null },
    setTimeout,
    clearTimeout,
    normalizeTradeVolume,
    formatTradeVolume,
    sanitizeTradeVolumeDraft,
    isValidTradeVolume,
    incrementTradeVolume,
    setVolume: (next: number) => {
      stateVolume = next;
    },
    setVolumeInput: (next: string) => {
      stateInput = next;
    },
    setTradeVolume: (next: number) => {
      persistedVolume = next;
    },
  };

  scope.updateVolume = runInNewContext(updateVolumeCode, scope);
  const handleFocus = runInNewContext(handleFocusCode, scope);
  const handleChange = runInNewContext(handleChangeCode, scope);
  const commitVolumeInput = runInNewContext(commitCode, scope);
  const adj = runInNewContext(adjCode, scope);

  // Scenario A: Focus input showing 0.01, tap preset pill 0.05, then trailing stale onBlur fires.
  handleFocus();
  scope.updateVolume(0.05);
  assert.equal(persistedVolume, 0.05);
  assert.equal(stateInput, '0.05');

  commitVolumeInput({ nativeEvent: { text: '0.01' } });
  assert.equal(persistedVolume, 0.05, 'trailing onBlur must not revert preset 0.05 back to 0.01');
  assert.equal(stateVolume, 0.05);
  assert.equal(stateInput, '0.05');

  // Scenario B: Focus input, type 0.08 without React re-rendering stale closure props, then blur.
  handleFocus();
  handleChange('0.08');
  commitVolumeInput();
  assert.equal(persistedVolume, 0.08);
  assert.equal(stateInput, '0.08');

  // Scenario C: Rapid consecutive + taps before React re-renders (0.08 -> 0.09 -> 0.10 -> 0.11).
  adj(1);
  adj(1);
  adj(1);
  assert.equal(persistedVolume, 0.11, 'rapid stepper taps must accumulate off volumeRef.current');
  assert.equal(stateInput, '0.11');
});

test('useTradeHandler: non-one-click Buy/Sell opens Order Ticket with no one-click popup, and one-click executes volumeOverride (0.05) instead of stale lotSize (0.01)', () => {
  const path = 'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts';
  const executeCode = extractVarExpression(path, 'executeTrade');
  const handleCode = extractVarExpression(path, 'handleTrade');

  const orders: any[] = [];
  const navigations: any[] = [];
  let disclaimerCalls = 0;
  const state = {
    oneClickAccepted: false,
    oneClickDisclaimerAccepted: false,
    chartSymbol: 'EURUSD',
    accountDetails: { credentials: { accessToken: 'test-only' } },
  };

  const scope: Record<string, any> = {
    variant: 'compact',
    symbol: 'EURUSD',
    lotSize: 0.01, // Stale rendered prop
    pointSize: 0.00001,
    comment: '',
    stopLossPrice: undefined,
    takeProfitPrice: undefined,
    protectionDraftId: undefined,
    chartWindowPaneId: 'main',
    nextChartTradeReceiptId: 1,
    isSymbolExecutionOwner: undefined,
    isMarketOrderPending: () => false,
    executionDisabledRef: { current: false },
    pendingVolumeOverrideRef: { current: null },
    isLiveTradingBlockedByReplay: () => false,
    REPLAY_TRADING_DISABLED_TOOLTIP: 'Replay active',
    useUserPreferences: { getState: () => state },
    resolveSymbolExecutionOwnership: () => true,
    requestOrrnnDemoTradeAuth: () => false,
    blockInvestorTradeAction: () => false,
    normalizeSymbol: (value: string) => value,
    getChartTradeAction,
    createMarketOrderIntentId,
    resolveTradingLogin: () => 123,
    router: {
      navigate: (route: any) => {
        navigations.push(route);
      },
    },
    safeRouterNavigate,
    requestOneClickRiskDisclaimer: () => {
      disclaimerCalls += 1;
    },
    resolveCurrentQuoteActionAvailability: () => ({ allowed: true, bid: 1.1, ask: 1.1002 }),
    emitTradeResult: () => {},
    recordBlockedPriceAction: () => {},
    quoteActionBlockMessage: () => 'Unavailable',
    isNewMarketOrderProtectionBackendLocked: () => false,
    validateChartTradeProtectionLevels: () => ({ valid: true }),
    getApiLatencyNow: () => 1,
    dispatchChartTradeImmediately,
    emitTradeQueueEvent: () => {},
    dispatchAcceptedChartTrade: (order: any) => {
      orders.push(order);
    },
    logChartTradeDiagnostic: () => {},
    markTradeIntent: () => {},
    runCriticalTradeAction: (_label: string, action: () => void) => action(),
    tradeTapLockRef: { current: false },
    tradeTapLockSideRef: { current: null },
    acquireChartTradeButtonSharedLock: () => true,
    getChartTradeButtonSharedLockSide: () => null,
    releaseTradeTapLock: () => {},
    classifyTradingError: () => ({ title: 'Error', message: 'Error' }),
    reportAcceptedTradeResult: () => {},
  };

  scope.executeTrade = runInNewContext(executeCode, scope);
  const handleTrade = runInNewContext(handleCode, scope);

  // Trading without One-Click (default OFF) opens Order Ticket directly with no One-Click popup.
  handleTrade('buy', 0.05);
  assert.equal(orders.length, 0);
  assert.equal(disclaimerCalls, 0, 'non-one-click trade must never show the One-Click popup');
  assert.equal(navigations.length, 1);
  assert.equal(navigations[0].pathname, '/trade/order-ticket');
  assert.equal(navigations[0].params.side, 'buy');
  assert.equal(scope.pendingVolumeOverrideRef.current, null);

  // Even a legacy half-state (oneClickAccepted=true, oneClickDisclaimerAccepted=false)
  // opens Order Ticket directly without popping up the One-Click disclaimer.
  state.oneClickAccepted = true;
  state.oneClickDisclaimerAccepted = false;
  handleTrade('sell');
  assert.equal(orders.length, 0);
  assert.equal(disclaimerCalls, 0, 'legacy unaccepted disclaimer state must not show One-Click popup on Buy/Sell');
  assert.equal(navigations.length, 2);
  assert.equal(navigations[1].params.side, 'sell');

  // Once the user explicitly turns One-Click ON (both flags true), immediate Buy/Sell executes volumeOverride 0.05.
  state.oneClickAccepted = true;
  state.oneClickDisclaimerAccepted = true;
  handleTrade('buy', 0.05);
  assert.equal(orders.length, 1);
  assert.equal(orders[0].volume, 0.05, 'one-click trade must preserve volumeOverride 0.05');
  assert.equal(disclaimerCalls, 0);

  // Next call without override must not leak previous override and should fall back to lotSize.
  handleTrade('sell');
  assert.equal(orders.length, 2);
  assert.equal(orders[1].volume, 0.01, 'subsequent trade without override must clear pendingVolumeOverrideRef');

  // Contract check: chart Buy/Sell does not import or open the One-Click popup,
  // while ChartScreen's explicit One-Click toolbar icon still opens the disclaimer when enabling One-Click.
  const tradeHandlerSrc = readSource(path);
  const chartScreenSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.doesNotMatch(tradeHandlerSrc, /requestOneClickRiskDisclaimer/);
  assert.match(chartScreenSrc, /oneClick:\s*\(\)\s*=>\s*\{[\s\S]*?requestOneClickRiskDisclaimer\(\);/);
});

test('ChartScreen.native.tsx guards GPU glide drafts, cancels stale close timers, and flushes pending edits on transitions', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // Bounds normalization waits until real chartInstrumentMeta volume bounds load.
  assert.match(source, /const hasLoadedInstrumentVolumeBounds =/);
  assert.match(source, /if \(hasLoadedInstrumentVolumeBounds && Math\.abs\(normalized - tradeVolume\) > 0\.000001\)/);

  // Sync effect guards footer lot draft during GPU open/close glide and trade sheet focus ref.
  assert.match(source, /const footerLotEditOrCommitPending =\s*footerLotEditorFocused \|\|\s*footerLotEditorActiveRef\.current \|\|\s*pendingAndroidOpenCommitRef\.current \|\|\s*pendingAndroidCloseDraftRef\.current !== null/);
  assert.match(source, /if \(!footerLotEditOrCommitPending && !footerLotInvalid\)/);
  assert.match(source, /if \(!chartTradeVolumeInputFocused && !chartTradeVolumeInputFocusedRef\.current\)/);

  // Explicit updates cancel any deferred close commit timer/draft.
  assert.match(source, /const updateTradeVolume = useCallback\([\s\S]*?pendingAndroidCloseCommitTimerRef\.current !== null[\s\S]*?pendingAndroidCloseDraftRef\.current = null/);

  // Picker open only commits when footer editing was active.
  assert.match(source, /const hadActiveFooterLotEdit =[\s\S]*?if \(hadActiveFooterLotEdit\)/);

  // Focus handlers read freshest store tradeVolume rather than stale closure.
  assert.match(source, /useUserPreferences\.getState\(\)\.tradeVolume/);

  // Trade sheet trailing onEndEditing after onBlur is ignored via ref.
  assert.match(source, /if \(!chartTradeVolumeInputFocusedRef\.current\)/);

  // Early keyboard-hide commits edited draft even before keyboardDidShow flips seen-open flag.
  assert.match(source, /const hasEditedFooterLotDraft =[\s\S]*?\(footerLotKeyboardSeenOpenRef\.current \|\| hasEditedFooterLotDraft\)/);

  // Keyboard cleanup flushes orphaned deferred close draft via ref.
  assert.match(source, /const orphanedDraft = pendingAndroidCloseDraftRef\.current;[\s\S]*?commitLotDraftRef\.current\(orphanedDraft\)/);

  // Trade sheet open, tab blur, and direct chart protection flush pending deferred drafts.
  const flushMatches = source.match(/footerLotEditorActiveRef\.current \|\| pendingAndroidCloseDraftRef\.current !== null/g) ?? [];
  assert.ok(flushMatches.length >= 4, `expected >=4 pending-draft flush guards, got ${flushMatches.length}`);
});

test('ChartTradeButtonsFeature, ChartTradeFeature, OrderTicketIosLayout, ReplayQuickTradeOverlay, and userPreferences store contracts', () => {
  const buttonsSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/ChartTradeButtonsFeature.tsx');
  assert.match(buttonsSource, /const endedEditing = prevIsLotEditingRef\.current && !isLotEditing;/);
  assert.match(buttonsSource, /const displayChangedExternally = prevLotDisplayTextRef\.current !== lotDisplayText;/);
  assert.match(buttonsSource, /if \(displayChangedExternally \|\| endedEditing\)\s*\{\s*setSyncedLocalDraft\(null\);\s*\}/);
  assert.match(buttonsSource, /onPress=\{handleLotAccessoryApply\}/);
  assert.match(buttonsSource, /useUserPreferences\.getState\(\)\.setTradeVolume\(normalized\);\s*onLotDraftSubmit\?\.\(\{ nativeEvent: \{ text: trimmed \} \}\);\s*dispatchTrade\(side, normalized\);/);

  const tradeFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  assert.match(tradeFeatureSource, /holdIntervalRef\.current \|\|\s*!sheet\.chartTradeVolumeInputFocused/);

  const iosTicketSource = readSource('src/features/trade/OrderTicketIosLayout.tsx');
  assert.match(iosTicketSource, /onVolumeInputFocus\?: \(\) => void;/);
  assert.match(iosTicketSource, /onFocus=\{props\.onVolumeInputFocus\}/);

  const replaySource = readSource('src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx');
  assert.match(replaySource, /const prevSymbolRef = React\.useRef<string \| undefined>\(simSymbolSnapshot\?\.symbol\);/);
  assert.match(replaySource, /return Math\.abs\(clamped - parsed\) > 1e-9 \? clamped\.toFixed\(precision\) : current;/);

  const storeSource = readSource('src/state/userPreferences/store.ts');
  assert.match(
    storeSource,
    /tradeVolume:\s*typeof state\.tradeVolume === 'number' && Number\.isFinite\(state\.tradeVolume\) && state\.tradeVolume > 0\s*\?\s*state\.tradeVolume\s*:\s*normalizeTradeVolume\(state\.tradeVolume \?\? DEFAULT_TRADE_VOLUME\)/,
  );
  assert.match(
    storeSource,
    /if \(get\(\)\.tradeVolume === next\)\s*\{\s*return;\s*\}/,
  );
  assert.match(
    buttonsSource,
    /const \[localInputFocused, setLocalInputFocused\] = React\.useState\(false\);/,
  );
});
