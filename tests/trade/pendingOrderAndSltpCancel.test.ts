import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { PendingOrderReadModel } from '../../src/api/orders/pendingOrders';
import {
  executeCancelPendingOrderSubmit,
  executeCancelProtectionLevelSubmit,
  formatPendingOrderTypeLabel,
  type ModifyPendingOrderWritePayload,
  type ModifyPositionSubmissionDeps,
} from '../../src/features/modify-position/utils/modifyPositionSubmission';
import type { ModifyPositionTarget } from '../../src/features/modify-position/types';
import {
  PENDING_BULK_OPTIONS,
  PENDING_ORDER_TYPE_BULK_OPTIONS,
  parsePendingBulkMode,
  selectPendingOrdersForBulk,
} from '../../src/features/trade/pendingBulkCancel';
import { parseChartBridgeMessage } from '../../src/features/chart/chartWebViewBoundary';
import { extractFunctionBody } from '../../src/features/chart/testing/chartStabilityTestUtils';
import { buildPendingOrderLines } from '../../src/features/chart/chartOverlays/lineBuilders';
import * as chartPositionControls from '../../src/features/chart/chartPositionControls';
import { buildChartMarketOrderPayload } from '../../src/features/chart/chartTradeActions';
import { formatLivePositionPnl } from '../../src/features/trade/livePositionMetrics';
import { parseChartPositionStopDragKey } from '../../src/features/chart/chartOverlays/positionStopDragKeys';
import { getRegisteredConversionQuotes } from '../../src/utils/currencyConversion';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const ALL_SIX_PENDING_TYPES = [
  { type: 'buy_limit', label: 'Buy Limit', side: 'BUY' as const },
  { type: 'sell_limit', label: 'Sell Limit', side: 'SELL' as const },
  { type: 'buy_stop', label: 'Buy Stop', side: 'BUY' as const },
  { type: 'sell_stop', label: 'Sell Stop', side: 'SELL' as const },
  { type: 'buy_stop_limit', label: 'Buy Stop Limit', side: 'BUY' as const },
  { type: 'sell_stop_limit', label: 'Sell Stop Limit', side: 'SELL' as const },
] as const;

function makeBaseDeps(overrides: Partial<ModifyPositionSubmissionDeps> = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const deps: ModifyPositionSubmissionDeps = {
    isSessionCurrent: () => true,
    getFreshValidationQuote: () => ({ bid: 1.1, ask: 1.1002, feedActivityMs: Date.now() }),
    modifyPosition: async (ticketId, body, expectedSymbol) => {
      calls.push({ name: 'modifyPosition', args: [ticketId, body, expectedSymbol] });
    },
    modifyPendingOrder: async (ticketId, body) => {
      calls.push({ name: 'modifyPendingOrder', args: [ticketId, body] });
    },
    cancelPendingOrder: async (ticketId) => {
      calls.push({ name: 'cancelPendingOrder', args: [ticketId] });
    },
    closePosition: async () => undefined,
    placeMarketOrder: async () => undefined,
    onPatchPositionLocal: (ticketId, patch) => {
      calls.push({ name: 'onPatchPositionLocal', args: [ticketId, patch] });
    },
    onCommitPartialCloseLocal: () => undefined,
    onTombstoneFullCloseLocal: () => undefined,
    onRemovePositionLocal: (ticketId) => {
      calls.push({ name: 'onRemovePositionLocal', args: [ticketId] });
    },
    onRemovePendingOrderLocal: (ticketId) => {
      calls.push({ name: 'onRemovePendingOrderLocal', args: [ticketId] });
    },
    onRefreshPositions: () => {
      calls.push({ name: 'onRefreshPositions', args: [] });
    },
    onRefreshPendingOrders: () => {
      calls.push({ name: 'onRefreshPendingOrders', args: [] });
    },
    onRefreshHistory: () => {
      calls.push({ name: 'onRefreshHistory', args: [] });
    },
    onFeedbackSuccess: (side) => {
      calls.push({ name: 'onFeedbackSuccess', args: [side] });
    },
    ...overrides,
  };
  return { deps, calls };
}

function makeTarget(overrides: Partial<ModifyPositionTarget> = {}): ModifyPositionTarget {
  return {
    id: 4201,
    symbol: 'EURUSD',
    side: 'BUY',
    volume: 0.1,
    openPrice: 1.1,
    sl: 1.09,
    tp: 1.12,
    orderType: 'buy_limit',
    ...overrides,
  };
}

test('formatPendingOrderTypeLabel formats all 6 pending order types consistently', () => {
  for (const item of ALL_SIX_PENDING_TYPES) {
    assert.equal(formatPendingOrderTypeLabel(item.type), item.label);
    assert.equal(formatPendingOrderTypeLabel(item.type.toUpperCase()), item.label);
    assert.equal(formatPendingOrderTypeLabel(item.label), item.label);
  }
  assert.equal(formatPendingOrderTypeLabel(undefined), 'Pending Order');
  assert.equal(formatPendingOrderTypeLabel(''), 'Pending Order');
});

test('executeCancelPendingOrderSubmit cancels every one of the 6 pending order types and cleans local state', async () => {
  for (const [index, item] of ALL_SIX_PENDING_TYPES.entries()) {
    const ticketId = 5100 + index;
    const { deps, calls } = makeBaseDeps();
    const outcome = await executeCancelPendingOrderSubmit(
      {
        position: makeTarget({
          id: ticketId,
          side: item.side,
          orderType: item.type,
        }),
      },
      deps,
    );

    assert.equal(outcome.ok, true, `${item.label} cancellation should succeed`);
    assert.equal(outcome.message, `${item.label} #${ticketId} cancelled`);
    assert.equal(outcome.closedTicket, true);
    assert.deepEqual(
      calls.map((c) => c.name),
      ['cancelPendingOrder', 'onRemovePendingOrderLocal', 'onRefreshPendingOrders', 'onRefreshHistory', 'onFeedbackSuccess'],
    );
    assert.deepEqual(calls[0].args, [ticketId]);
    assert.deepEqual(calls[1].args, [ticketId]);
    assert.deepEqual(calls[4].args, [item.side]);
  }
});

test('executeCancelPendingOrderSubmit handles stale 404/already-filled orders and session switches safely', async () => {
  // Stale order (404 / ORDER_ALREADY_FILLED) removes locally & refreshes pending orders.
  const staleHarness = makeBaseDeps({
    cancelPendingOrder: async () => {
      throw Object.assign(new Error('Order already filled'), { status: 404, code: 'ORDER_ALREADY_FILLED' });
    },
  });
  const staleOutcome = await executeCancelPendingOrderSubmit(
    { position: makeTarget({ id: 777, orderType: 'sell_stop_limit' }) },
    staleHarness.deps,
  );
  assert.equal(staleOutcome.ok, false);
  assert.match(staleOutcome.error ?? '', /Sell Stop Limit #777 is no longer pending/);
  assert.ok(staleHarness.calls.some((c) => c.name === 'onRemovePendingOrderLocal' && c.args[0] === 777));
  assert.ok(staleHarness.calls.some((c) => c.name === 'onRefreshPendingOrders'));

  // Session switched before submit: must refuse without calling broker API.
  const switchedHarness = makeBaseDeps({ isSessionCurrent: () => false });
  const switchedOutcome = await executeCancelPendingOrderSubmit(
    { position: makeTarget({ id: 778, orderType: 'buy_stop' }) },
    switchedHarness.deps,
  );
  assert.equal(switchedOutcome.ok, false);
  assert.match(switchedOutcome.error ?? '', /session changed/i);
  assert.equal(switchedHarness.calls.length, 0);

  // Session switched mid-flight: returns ignoredStaleSession and skips local mutations.
  let activeSession = true;
  const midFlightHarness = makeBaseDeps({
    isSessionCurrent: () => activeSession,
    cancelPendingOrder: async () => {
      activeSession = false;
    },
  });
  const midFlightOutcome = await executeCancelPendingOrderSubmit(
    { position: makeTarget({ id: 780, orderType: 'buy_limit' }) },
    midFlightHarness.deps,
  );
  assert.equal(midFlightOutcome.ok, false);
  assert.equal(midFlightOutcome.ignoredStaleSession, true);
  assert.equal(midFlightHarness.calls.some((c) => c.name === 'onRemovePendingOrderLocal'), false);

  // Real broker rejection returns formatted error without removing locally.
  const rejectedHarness = makeBaseDeps({
    cancelPendingOrder: async () => {
      throw new Error('Market is closed');
    },
  });
  const rejectedOutcome = await executeCancelPendingOrderSubmit(
    { position: makeTarget({ id: 779, orderType: 'sell_limit' }) },
    rejectedHarness.deps,
  );
  assert.equal(rejectedOutcome.ok, false);
  assert.match(rejectedOutcome.error ?? '', /Market is closed/);
  assert.equal(rejectedHarness.calls.some((c) => c.name === 'onRemovePendingOrderLocal'), false);
});

test('executeCancelProtectionLevelSubmit cancels SL, TP, and BOTH on open positions with 0ms local patch', async () => {
  // Cancel SL only — preserves TP!
  const slHarness = makeBaseDeps();
  const slOutcome = await executeCancelProtectionLevelSubmit(
    {
      kind: 'position',
      position: makeTarget({ id: 901, sl: 1.09, tp: 1.12, orderType: undefined }),
      role: 'SL',
      initialLevels: { sl: 1.09, tp: 1.12, comment: 'keep' },
    },
    slHarness.deps,
  );
  assert.equal(slOutcome.ok, true);
  assert.equal(slOutcome.message, 'Stop Loss cancelled');
  assert.deepEqual(slOutcome.savedLevels, { sl: 0, tp: 1.12, comment: 'keep' });
  assert.deepEqual(slHarness.calls[0], {
    name: 'modifyPosition',
    args: [901, { price_sl: 0 }, 'EURUSD'],
  });
  assert.deepEqual(slHarness.calls[1], {
    name: 'onPatchPositionLocal',
    args: [901, { sl: 0 }],
  });

  // Cancel TP only — preserves SL!
  const tpHarness = makeBaseDeps();
  const tpOutcome = await executeCancelProtectionLevelSubmit(
    {
      kind: 'position',
      position: makeTarget({ id: 902, sl: 1.09, tp: 1.12, orderType: undefined }),
      role: 'TP',
      initialLevels: { sl: 1.09, tp: 1.12, comment: '' },
    },
    tpHarness.deps,
  );
  assert.equal(tpOutcome.ok, true);
  assert.equal(tpOutcome.message, 'Take Profit cancelled');
  assert.deepEqual(tpOutcome.savedLevels, { sl: 1.09, tp: 0, comment: '' });
  assert.deepEqual(tpHarness.calls[0], {
    name: 'modifyPosition',
    args: [902, { price_tp: 0 }, 'EURUSD'],
  });
  assert.deepEqual(tpHarness.calls[1], {
    name: 'onPatchPositionLocal',
    args: [902, { tp: 0 }],
  });

  // Cancel BOTH!
  const bothHarness = makeBaseDeps();
  const bothOutcome = await executeCancelProtectionLevelSubmit(
    {
      kind: 'position',
      position: makeTarget({ id: 903, sl: 1.09, tp: 1.12, orderType: undefined }),
      role: 'BOTH',
      initialLevels: { sl: 1.09, tp: 1.12, comment: '' },
    },
    bothHarness.deps,
  );
  assert.equal(bothOutcome.ok, true);
  assert.deepEqual(bothOutcome.savedLevels, { sl: 0, tp: 0, comment: '' });
  assert.deepEqual(bothHarness.calls[0], {
    name: 'modifyPosition',
    args: [903, { price_sl: 0, price_tp: 0 }, 'EURUSD'],
  });
});

test('executeCancelProtectionLevelSubmit cancels SL and TP on all 6 pending order types without resending trigger price', async () => {
  for (const [index, item] of ALL_SIX_PENDING_TYPES.entries()) {
    const ticketId = 6100 + index;
    const sentPayloads: ModifyPendingOrderWritePayload[] = [];
    const { deps } = makeBaseDeps({
      modifyPendingOrder: async (_ticket, body) => {
        sentPayloads.push(body);
      },
    });

    const slOutcome = await executeCancelProtectionLevelSubmit(
      {
        kind: 'pending-order',
        position: makeTarget({ id: ticketId, side: item.side, orderType: item.type, sl: 1.08, tp: 1.14 }),
        role: 'SL',
        initialLevels: { sl: 1.08, tp: 1.14, comment: '' },
      },
      deps,
    );
    assert.equal(slOutcome.ok, true);
    assert.deepEqual(slOutcome.savedLevels, { sl: 0, tp: 1.14, comment: '' });
    assert.deepEqual(sentPayloads[0], { price_sl: 0 });
    assert.equal('price' in sentPayloads[0], false, 'single-field SL cancel must not resend trigger price');

    const tpOutcome = await executeCancelProtectionLevelSubmit(
      {
        kind: 'pending-order',
        position: makeTarget({ id: ticketId, side: item.side, orderType: item.type, sl: 1.08, tp: 1.14 }),
        role: 'TP',
        initialLevels: { sl: 1.08, tp: 1.14, comment: '' },
      },
      deps,
    );
    assert.equal(tpOutcome.ok, true);
    assert.deepEqual(tpOutcome.savedLevels, { sl: 1.08, tp: 0, comment: '' });
    assert.deepEqual(sentPayloads[1], { price_tp: 0 });
    assert.equal('price' in sentPayloads[1], false, 'single-field TP cancel must not resend trigger price');
  }
});

test('pendingBulkCancel supports all 6 exact pending order types alongside all/buy/sell', () => {
  assert.deepEqual(
    PENDING_BULK_OPTIONS.map((o) => o.mode),
    ['all', 'buy', 'sell'],
  );
  assert.deepEqual(
    PENDING_ORDER_TYPE_BULK_OPTIONS.map((o) => o.mode),
    ['buy_limit', 'sell_limit', 'buy_stop', 'sell_stop', 'buy_stop_limit', 'sell_stop_limit'],
  );

  const orders: PendingOrderReadModel[] = ALL_SIX_PENDING_TYPES.map((item, idx) => ({
    ticket: 100 + idx,
    accountLogin: 555,
    type: item.type,
    symbol: 'XAUUSD',
    status: 'pending',
    timeSetup: 1,
    volume: '0.10',
    price: '2500.00',
    priceLimit: item.type.includes('stop_limit') ? '2501.00' : null,
    sl: '2490.00',
    tp: '2520.00',
    expiry: null,
    timeDone: null,
    comment: null,
    stateVersion: '1',
    triggerPhase: null,
    timeInForce: 'GTC',
  }));
  const withNoise: PendingOrderReadModel[] = [
    ...orders,
    { ...orders[0], ticket: 998, accountLogin: 999 },
    { ...orders[1], ticket: 999, status: 'filled' },
  ];

  for (const [idx, item] of ALL_SIX_PENDING_TYPES.entries()) {
    assert.equal(parsePendingBulkMode(item.type), item.type);
    const matched = selectPendingOrdersForBulk(withNoise, item.type, 555);
    assert.deepEqual(
      matched.map((row) => row.ticket),
      [100 + idx],
      `bulk selector for ${item.type} must isolate exact type and active account`,
    );
  }
});

test('buildPendingOrderLines attaches clickable pendingOrderControl with levelRole to SL and TP lines for all 6 types', () => {
  const scope = {
    sessionScope: 'broker/server/555',
    symbol: 'EURUSD',
    dataContextSig: 'scoped:EURUSD:M15',
    chartGeneration: 3,
  };
  const colors = {
    background: '#111827',
    tradeOpen: '#2962FF',
    tradeTpSl: '#10B981',
    tradeStopOut: '#EF4444',
  } as any;

  for (const [idx, item] of ALL_SIX_PENDING_TYPES.entries()) {
    const ticket = 800 + idx;
    const isStopLimit = item.type.includes('stop_limit');
    const lines = buildPendingOrderLines(
      [
        {
          ticket,
          symbol: 'EURUSD',
          type: item.type,
          side: item.side === 'BUY' ? 'buy' : 'sell',
          status: 'PENDING',
          volume: 0.25,
          price_open: 1.1,
          price_sl: 1.09,
          price_tp: 1.12,
          ...(isStopLimit ? { stopLimitPrice: 1.105 } : {}),
        } as any,
      ],
      colors,
      '#DC2626',
      scope,
    );

    const entryLine = lines.find((line) => line.id === `order-entry-${ticket}`);
    const slLine = lines.find((line) => line.id === `order-sl-${ticket}`);
    const tpLine = lines.find((line) => line.id === `order-tp-${ticket}`);

    assert.ok(entryLine?.pendingOrderControl, `${item.type} entry line must have pendingOrderControl`);
    assert.equal(entryLine?.pendingOrderControl?.ticket, ticket);
    assert.equal(entryLine?.pendingOrderControl?.levelRole, undefined);

    assert.ok(slLine?.pendingOrderControl, `${item.type} SL line must have pendingOrderControl`);
    assert.equal(slLine?.pendingOrderControl?.ticket, ticket);
    assert.equal(slLine?.pendingOrderControl?.levelRole, 'sl');

    assert.ok(tpLine?.pendingOrderControl, `${item.type} TP line must have pendingOrderControl`);
    assert.equal(tpLine?.pendingOrderControl?.ticket, ticket);
    assert.equal(tpLine?.pendingOrderControl?.levelRole, 'tp');

    if (isStopLimit) {
      const stopLimitLine = lines.find((line) => line.id === `order-stop-limit-${ticket}`);
      assert.ok(stopLimitLine?.pendingOrderControl, `${item.type} stop-limit line must have pendingOrderControl`);
      assert.equal(stopLimitLine?.pendingOrderControl?.ticket, ticket);
    }
  }
});

test('useChartPositionControls exposes Cancel Stop Loss and Cancel Take Profit actions in Chart details sheet', async () => {
  const position = {
    id: '91',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 10,
    swap: 0,
    sl: 1.09,
    tp: 1.12,
    openTime: '2026-10-14T00:00:00Z',
  };
  const scope = {
    sessionScope: 'broker/server/123',
    symbol: 'EURUSD',
    dataContextSig: 'scoped:EURUSD:M1',
    chartGeneration: 1,
  };
  const sheets: any[] = [];
  const cancelledStops: Array<{ id: string; role: 'sl' | 'tp' }> = [];
  const refs: any[] = [];
  let refIndex = 0;

  const imports: Record<string, unknown> = {
    react: {
      useCallback: (fn: unknown) => fn,
      useEffect: () => {},
      useMemo: (factory: () => unknown) => factory(),
      useRef: (value: unknown) => refs[refIndex++] ?? (refs[refIndex - 1] = { current: value }),
    },
    'react-native': { Alert: { alert: () => {} }, Share: { share: async () => {} } },
    '../../api/orders': { ordersApi: { placeMarketOrder: async () => ({}) } },
    '../../api/tradingErrors': { classifyTradingError: (e: any) => ({ title: 'Error', message: String(e?.message ?? e) }) },
    '../../state/activeBrokerSession': { captureActiveBrokerSession: () => ({ session: { cacheNamespace: scope.sessionScope, accountLogin: '123' } }) },
    '../../state/positionsState': { usePositionsState: { getState: () => ({ positions: [position] }) } },
    '../../state/userPreferences': { useUserPreferences: { getState: () => ({ oneClickAccepted: true }) } },
    '../../state/uiState': { useUIState: { getState: () => ({ showChartActionSheet: (sheet: unknown) => sheets.push(sheet), hideChartActionSheet: () => {} }) } },
    '../../state/investorReadOnlySession': { isActiveSessionInvestorReadOnly: () => false, INVESTOR_READ_ONLY_MESSAGE: 'Read only' },
    '../trade/closePositionFlow': { closePositionConfirmed: async () => {} },
    '../trade/tradePositionActionHostController': { showTradePositionAction: () => 1, hideTradePositionActionHost: () => {} },
    '../trade/tradeBackendCapabilities': { getActiveSltpUnavailableMessage: () => 'Locked', isExistingPositionModifyBackendLocked: () => false },
    '../../market/quoteIntegrity': {
      resolveSessionQuoteActionAvailability: () => ({ allowed: true, bid: 1.101, ask: 1.102 }),
      resolveClosePositionQuoteAvailability: () => ({ allowed: true, bid: 1.101, ask: 1.102 }),
      quoteActionBlockMessage: () => 'Stale',
    },
    './chartTradeActions': { buildChartMarketOrderPayload },
    './chartPositionControls': chartPositionControls,
    '../trade/livePositionMetrics': { formatLivePositionPnl },
    '../trade/modifyPositionCoordinator': { getModifyPositionTicketState: () => ({ mutationInFlight: false, phase: 'idle' }), subscribeModifyPositionTicket: () => () => {} },
    './chartOverlays/symbolUtils': { normalizeChartOverlaySymbol: (symbol: string) => symbol },
    './chartOverlays/positionStopDragKeys': { parseChartPositionStopDragKey },
    '../../utils/currencyConversion': { getRegisteredConversionQuotes },
    '../bar-replay/liveOrderGuard': { assertLiveOrdersAllowed: () => {} },
  };

  const code = ts.transpileModule(readSource('src/features/chart/useChartPositionControls.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(code, {
    exports,
    require: (path: string) => {
      if (!imports[path]) throw new Error(`Unmocked import ${path}`);
      return imports[path];
    },
    console,
  });

  const { handle } = exports.useChartPositionControls({
    scope,
    active: true,
    quote: { bid: 1.101, ask: 1.102, lastReceivedAt: Date.now() },
    currency: 'USD',
    priceDigits: 5,
    volumeBounds: { minVolume: 0.01, maxVolume: 100, stepVolume: 0.01 },
    positions: [position],
    inject: () => {},
    feedback: () => {},
    onCancelStopLevel: async (pos: { id: string }, role: 'sl' | 'tp') => {
      cancelledStops.push({ id: pos.id, role });
    },
  });

  handle({
    ...scope,
    type: 'CHART_POSITION_ACTION',
    positionId: position.id,
    positionKey: chartPositionControls.positionControlKey(scope.sessionScope, position.id, position.symbol),
    requestId: 1,
    action: 'details',
  });

  assert.equal(sheets.length, 1);
  const cancelSlAction = sheets[0].actions.find((a: any) => a.label === 'Cancel Stop Loss');
  const cancelTpAction = sheets[0].actions.find((a: any) => a.label === 'Cancel Take Profit');
  assert.ok(cancelSlAction, 'Cancel Stop Loss action must appear when position has SL');
  assert.ok(cancelTpAction, 'Cancel Take Profit action must appear when position has TP');

  cancelSlAction.onPress();
  await new Promise((r) => setImmediate(r));
  cancelTpAction.onPress();
  await new Promise((r) => setImmediate(r));

  assert.deepEqual(cancelledStops, [
    { id: '91', role: 'sl' },
    { id: '91', role: 'tp' },
  ]);
});

test('Modify modal, Trade screen, and Chart screen wire pending order and SL/TP cancel actions cleanly across Android & iOS', () => {
  const modalSource = readSource('src/features/modify-position/ModifyPositionModal.tsx');
  const formSource = readSource('src/features/modify-position/ModifyPositionForm.tsx');
  const tradeSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  const pendingSectionSource = readSource('src/features/trade/PendingOrdersSection.tsx');
  const chartFeatureSource = readSource('src/features/chart/components/ChartTradeFeature.tsx');
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // ModifyPositionModal & Form
  assert.match(modalSource, /executeCancelPendingOrderSubmit/);
  assert.match(modalSource, /executeCancelProtectionLevelSubmit/);
  assert.match(modalSource, /onCancelPendingOrder=\{kind === 'pending-order' \? handleCancelPendingOrder : undefined\}/);
  assert.match(modalSource, /onCancelSl=\{handleCancelSl\}/);
  assert.match(modalSource, /onCancelTp=\{handleCancelTp\}/);
  assert.match(formSource, /accessibilityLabel="Cancel Stop Loss"/);
  assert.match(formSource, /accessibilityLabel="Cancel Take Profit"/);
  assert.match(formSource, /showCancelPendingAction/);

  // Trade screen & PendingOrdersSection
  assert.match(tradeSource, /const showPendingOrderSheet = useCallback/);
  assert.match(tradeSource, /const cancelSinglePendingOrderImmediately = useCallback/);
  assert.match(tradeSource, /const cancelPendingOrderStopLevel = useCallback/);
  assert.match(tradeSource, /const cancelOpenPositionStopLevel = useCallback/);
  assert.match(tradeSource, /PENDING_ORDER_TYPE_BULK_OPTIONS/);
  assert.match(tradeSource, /label: t\('Cancel Stop Loss'\)/);
  assert.match(tradeSource, /label: t\('Cancel Take Profit'\)/);
  assert.match(pendingSectionSource, /onLongPress\?: \(order: PendingOrderReadModel\) => void/);
  assert.match(pendingSectionSource, /onMorePress\?: \(order: PendingOrderReadModel\) => void/);
  assert.match(pendingSectionSource, /testID=\{`pending-order-cancel-\$\{order\.ticket\}`\}/);
  assert.match(pendingSectionSource, /styles\.cardActionsOverlay/);

  // useTradeHandler keeps both the 250ms same-signature bounce guard and Instant Execution referencePrice forwarding
  const tradeHandlerSource = readSource('src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts');
  assert.match(tradeHandlerSource, /ONE_CLICK_BOUNCE_WINDOW_MS = 250/);
  assert.match(tradeHandlerSource, /instantReferencePrice/);
  assert.match(tradeHandlerSource, /pendingTradeReleaseLocksRef/);

  // Chart screen & ChartTradeFeature
  assert.match(chartFeatureSource, /handlers\.onCancelTradeSheet/);
  assert.match(chartFeatureSource, /chartTradeQuickCancelButton/);
  assert.match(chartFeatureSource, /chartTradeCancelPendingButton/);
  assert.doesNotMatch(chartFeatureSource, /ChartTradeActiveOrdersCancelSection/);
  assert.match(chartScreenSource, /const handleCancelChartTradeSheet = useCallback/);
  assert.match(chartScreenSource, /const handleCancelChartPendingOrder = useCallback/);
  assert.match(chartScreenSource, /const handleCancelChartPendingOrderStopLevel = useCallback/);
  assert.match(chartScreenSource, /const handleCancelChartOpenPositionStopLevelDirect = useCallback/);
  assert.match(chartScreenSource, /onCancelTradeSheet: handleCancelChartTradeSheet/);
  assert.match(chartScreenSource, /onCancelStopLevel: handleCancelChartPositionStopLevel/);
  assert.match(chartScreenSource, /msg\.type === 'CHART_PENDING_ORDER_CANCEL'/);
  assert.match(chartScreenSource, /msg\.type === 'CHART_PENDING_ORDER_CANCEL_STOP'/);
  assert.match(chartScreenSource, /msg\.type === 'CHART_POSITION_CANCEL_STOP'/);
  assert.match(chartScreenSource, /msg\.levelRole === 'sl' \|\| msg\.levelRole === 'tp' \? msg\.levelRole : null/);
});

test('parseChartBridgeMessage accepts on-chart placed pending order and SL/TP cancel messages', () => {
  const pendingCancel = parseChartBridgeMessage(JSON.stringify({
    type: 'CHART_PENDING_ORDER_CANCEL',
    ticket: 901,
    symbol: 'EURUSD',
    sessionScope: 'acc:1',
    dataContextSig: 'EURUSD:M5',
    chartGeneration: 2,
  }));
  assert.ok(pendingCancel);
  assert.equal(pendingCancel.type, 'CHART_PENDING_ORDER_CANCEL');
  assert.equal(pendingCancel.ticket, 901);

  const pendingStopCancel = parseChartBridgeMessage(JSON.stringify({
    type: 'CHART_PENDING_ORDER_CANCEL_STOP',
    ticket: 901,
    symbol: 'EURUSD',
    levelRole: 'sl',
    sessionScope: 'acc:1',
    dataContextSig: 'EURUSD:M5',
    chartGeneration: 2,
  }));
  assert.ok(pendingStopCancel);
  assert.equal(pendingStopCancel.type, 'CHART_PENDING_ORDER_CANCEL_STOP');
  assert.equal(pendingStopCancel.levelRole, 'sl');

  const positionStopCancel = parseChartBridgeMessage(JSON.stringify({
    type: 'CHART_POSITION_CANCEL_STOP',
    positionId: '81',
    positionKey: 'acc:1|81|EURUSD',
    symbol: 'EURUSD',
    levelRole: 'tp',
    sessionScope: 'acc:1',
    dataContextSig: 'EURUSD:M5',
    chartGeneration: 2,
  }));
  assert.ok(positionStopCancel);
  assert.equal(positionStopCancel.type, 'CHART_POSITION_CANCEL_STOP');
  assert.equal(positionStopCancel.levelRole, 'tp');
});

test('ChartWebViewHtml renders clickable X cancel badges directly on placed pending orders (all 6 types) and SL/TP lines', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // Verify ChartWebViewHtml stays 100% pure ASCII.
  for (let i = 0; i < htmlSource.length; i += 1) {
    assert.ok(
      htmlSource.charCodeAt(i) < 128,
      `ChartWebViewHtml.ts must stay pure ASCII (found charCode ${htmlSource.charCodeAt(i)} at offset ${i})`,
    );
  }

  class FakeElement {
    style: Record<string, string> = {};
    childNodes: any[] = [];
    parentNode: FakeElement | null = null;
    className = '';
    clientWidth = 375;
    nodeType = 1;
    nodeName = 'DIV';
    attrs = new Map<string, string>();
    listeners = new Map<string, Array<(event: any) => void>>();
    private text = '';
    get firstChild() { return this.childNodes[0] ?? null; }
    get textContent() { return this.text; }
    set textContent(v: string) { this.text = v; this.childNodes = [{ nodeType: 3, textContent: v }]; }
    setAttribute(k: string, v: string) { this.attrs.set(k, v); }
    removeAttribute(k: string) { this.attrs.delete(k); }
    addEventListener(type: string, fn: (event: any) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
    }
    dispatch(type: string, event: any) {
      for (const fn of this.listeners.get(type) ?? []) fn(event);
    }
    onclick?: (event: any) => void;
    appendChild(child: FakeElement) { child.parentNode = this; this.childNodes.push(child); return child; }
    removeChild(child: FakeElement) { this.childNodes.splice(this.childNodes.indexOf(child), 1); child.parentNode = null; }
  }

  const layer = new FakeElement();
  const posted: any[] = [];
  const context: Record<string, any> = {
    document: { createElement: () => new FakeElement() },
    window: { ReactNativeWebView: { postMessage: (raw: string) => posted.push(JSON.parse(raw)) } },
    series: { priceToCoordinate: (p: number) => 240 - p },
    _overlayLabelLayer: layer,
    _overlayDomNodesByKey: {},
    _overlayPriceLinesByDragKey: {},
    _overlayPayload: { priceLines: [] },
    _appliedOverlayPayload: { priceLines: [] },
    activeTradeLineDrag: null,
    lastDisplayDecimals: 5,
    lastChartBackgroundColor: '#10141C',
    OVERLAY_LABEL_LINE_HEIGHT: 12,
    OVERLAY_LABEL_LINE_GAP: 0,
    OVERLAY_LABEL_HEIGHT: 18,
    OVERLAY_LABEL_GAP: 4,
    OVERLAY_POSITION_BOX_HEIGHT: 18,
    OVERLAY_ANCHORED_LABEL_LEFT: 8,
    OVERLAY_ANCHORED_LABEL_LANE_WIDTH: 164,
    OVERLAY_ANCHORED_LABEL_RIGHT_PADDING: 16,
    OVERLAY_OPEN_POSITION_LABEL_MAX_LEFT: 56,
    OVERLAY_OPEN_POSITION_LABEL_LEFT_RATIO: 0.12,
    resolvePrimaryPaneMetrics: () => ({ leftAxisWidth: 0, paneWidth: 315, paneHeight: 500 }),
    resolveMarketPriceScaleAxisMetrics: () => ({ axisLeft: 315, axisWidth: 60 }),
    resolvePositionBoxGap: () => 4,
    ensureOverlayLabelLayer: () => layer,
    renderFallbackRightPriceScaleLabels() {},
    renderTradeHistorySegmentDom() {},
    refreshMarketPriceScaleDom() {},
    renderMoveDirectionOverlayBadge() {},
    hasTradeHistoryArrowMarkers: () => false,
    isOpenPositionOverlayLine: (l: { id?: string }) => !!l.id?.startsWith('open-'),
    resolveOpenPositionOverlapClusters: () => [],
    applyOpenPositionBoxOverlapVisibility: () => {},
    applyOpenPositionLabelBadgeChrome: () => {},
    isChartCanvasDarkTheme: () => true,
    formatChartBrokerPrice: (p: number) => p.toFixed(5),
    postError: (_label: string, err: Error) => { throw err; },
  };
  for (const name of [
    'isTradeStopDragKey', 'withDraggedOverlayLinePrice', 'configureTradeStopDragHandle',
    'isPendingOrderDraftLine', 'shouldRenderRightAxisTradePriceBox',
    'upsertOverlayDomNode', 'pruneOverlayDomNodes',
    'resolveTradeOverlayPaneBounds', 'isTradeOverlayYInsidePane',
    'resolveAnchoredOverlayLabelLane', 'applyAnchoredOverlayLabelLane',
    'isStopLossOrTakeProfitOverlayLine',
    'applyPendingOrderDraftLabelLayout', 'renderPendingOrderDraftAdornment',
    'resolveAnchoredOverlayLabelTops', 'resolveAnchoredOverlayRowY',
    'resolveOverlayDomLineBorderStyle', 'renderAnchoredTradeLine',
    'refreshOverlayDomLabels',
  ]) {
    const body = extractFunctionBody(htmlSource, name);
    const start = htmlSource.indexOf(`function ${name}(`);
    const open = htmlSource.indexOf('{', start);
    runInNewContext(htmlSource.slice(start, open + 1) + body + '}', context);
  }

  const scope = { sessionScope: 'acc:1', dataContextSig: 'EURUSD:M5', chartGeneration: 4, symbol: 'EURUSD' };
  const pendingControl = { ...scope, ticket: 910 };
  const positionControl = { ...scope, positionId: '81', positionKey: 'acc:1|81|EURUSD' };
  const lockedPositionControl = { ...scope, positionId: '82', positionKey: 'acc:1|82|EURUSD', modifyDisabledReason: 'Read only' };

  context.refreshOverlayDomLabels({
    priceLines: [
      { id: 'order-entry-910', price: 100, title: '#910 BUY LIMIT 0.10', labelSideText: 'BUY LIMIT', labelValueText: '0.10', color: '#2962FF', lineWidth: 1, lineStyle: 1, labelPlacement: 'line', pendingOrderControl: pendingControl },
      { id: 'order-sl-910', price: 90, title: 'SL, -10.00 USD', labelSideText: 'SL', labelValueText: '-10.00 USD', color: '#EF4444', lineWidth: 1, lineStyle: 0, labelPlacement: 'line', pendingOrderControl: { ...pendingControl, levelRole: 'sl' } },
      { id: 'order-tp-910', price: 110, title: 'TP, +20.00 USD', labelSideText: 'TP', labelValueText: '+20.00 USD', color: '#10B981', lineWidth: 1, lineStyle: 0, labelPlacement: 'line', pendingOrderControl: { ...pendingControl, levelRole: 'tp' } },
      { id: 'sl-81', price: 85, title: 'SL, -15.00 USD', labelSideText: 'SL', labelValueText: '-15.00 USD', color: '#EF4444', lineWidth: 1, lineStyle: 2, labelPlacement: 'line', positionControl },
      { id: 'tp-81', price: 115, title: 'TP, +25.00 USD', labelSideText: 'TP', labelValueText: '+25.00 USD', color: '#10B981', lineWidth: 1, lineStyle: 2, labelPlacement: 'line', positionControl },
      { id: 'sl-82', price: 80, title: 'SL locked', labelSideText: 'SL', labelValueText: '-5.00 USD', color: '#EF4444', lineWidth: 1, lineStyle: 2, labelPlacement: 'line', positionControl: lockedPositionControl },
      { id: 'open-81', price: 102, title: 'BUY 0.10, +2.00 USD', labelSideText: 'BUY 0.10', labelValueText: '+2.00 USD', color: '#2962FF', lineWidth: 1, lineStyle: 2, labelPlacement: 'line', positionControl },
      { id: 'chart-trade-entry-preview', price: 95, title: 'BUY LIMIT 0.10', color: '#2962FF', lineWidth: 1, lineStyle: 1, labelPlacement: 'line', dragKey: 'entry' },
    ],
  });

  const nodes = context._overlayDomNodesByKey as Record<string, FakeElement>;
  assert.ok(nodes['cancel:order-entry-910'], 'placed pending order must render on-chart X cancel button');
  assert.ok(nodes['cancel:order-sl-910'], 'placed pending order SL must render on-chart X cancel button');
  assert.ok(nodes['cancel:order-tp-910'], 'placed pending order TP must render on-chart X cancel button');
  assert.ok(nodes['cancel:sl-81'], 'placed open position SL must render on-chart X cancel button');
  assert.ok(nodes['cancel:tp-81'], 'placed open position TP must render on-chart X cancel button');
  assert.equal(nodes['cancel:order-entry-910'].style.left, '4px', 'X cancel badge must sit on the left side');
  assert.equal(nodes['label:anchored:order-entry-910'].style.left, '28px', 'pending label must clear the left X badge');
  assert.equal(nodes['cancel:sl-81'].style.left, '4px', 'SL X cancel badge must sit on the left side');
  assert.equal(nodes['label:anchored:sl-81'].style.left, '28px', 'SL label must clear the left X badge');
  assert.equal(nodes['cancel:tp-81'].style.left, '4px', 'TP X cancel badge must sit on the left side');
  assert.equal(nodes['label:anchored:tp-81'].style.left, '28px', 'TP label must clear the left X badge');
  assert.equal(nodes['cancel:sl-82'], undefined, 'read-only/locked position SL must NOT render on-chart cancel button');
  assert.equal(nodes['cancel:open-81'], undefined, 'open position entry line must NOT render SL/TP cancel button');
  assert.equal(nodes['cancel:chart-trade-entry-preview'], undefined, 'draft preview line must NOT render placed cancel button');

  const mkEvt = (x: number, y: number) => ({ clientX: x, clientY: y, preventDefault() {}, stopPropagation() {} });
  // Tap placed pending order X -> emits CHART_PENDING_ORDER_CANCEL once (dedupes synthetic click)
  nodes['cancel:order-entry-910'].dispatch('pointerdown', mkEvt(295, 140));
  nodes['cancel:order-entry-910'].dispatch('pointerup', mkEvt(297, 141));
  nodes['cancel:order-entry-910'].onclick?.(mkEvt(297, 141));
  // Tap placed pending order SL X -> emits CHART_PENDING_ORDER_CANCEL_STOP (sl)
  nodes['cancel:order-sl-910'].dispatch('pointerdown', mkEvt(295, 150));
  nodes['cancel:order-sl-910'].dispatch('pointerup', mkEvt(295, 150));
  // Tap placed open position SL X -> emits CHART_POSITION_CANCEL_STOP (sl)
  nodes['cancel:sl-81'].dispatch('pointerdown', mkEvt(295, 155));
  nodes['cancel:sl-81'].dispatch('pointerup', mkEvt(295, 155));
  // Tap placed open position TP X -> emits CHART_POSITION_CANCEL_STOP (tp)
  nodes['cancel:tp-81'].dispatch('pointerdown', mkEvt(295, 125));
  nodes['cancel:tp-81'].dispatch('pointerup', mkEvt(295, 125));
  // Dragging > 10px on pending TP X must NOT cancel
  nodes['cancel:order-tp-910'].dispatch('pointerdown', mkEvt(295, 130));
  nodes['cancel:order-tp-910'].dispatch('pointerup', mkEvt(260, 130));

  assert.deepEqual(
    posted.map((m) => ({ type: m.type, ticket: m.ticket, positionId: m.positionId, levelRole: m.levelRole })),
    [
      { type: 'CHART_PENDING_ORDER_CANCEL', ticket: 910, positionId: undefined, levelRole: undefined },
      { type: 'CHART_PENDING_ORDER_CANCEL_STOP', ticket: 910, positionId: undefined, levelRole: 'sl' },
      { type: 'CHART_POSITION_CANCEL_STOP', ticket: undefined, positionId: '81', levelRole: 'sl' },
      { type: 'CHART_POSITION_CANCEL_STOP', ticket: undefined, positionId: '81', levelRole: 'tp' },
    ],
  );

  // Removing SL/TP and pending order lines on the next overlay refresh must prune every
  // cancel X badge from both _overlayDomNodesByKey and the DOM layer (zero orphaned X icons).
  context.refreshOverlayDomLabels({
    priceLines: [
      { id: 'open-81', price: 102, title: 'BUY 0.10, +2.00 USD', labelSideText: 'BUY 0.10', labelValueText: '+2.00 USD', color: '#2962FF', lineWidth: 1, lineStyle: 2, labelPlacement: 'line', positionControl },
    ],
  });

  for (const staleKey of [
    'cancel:order-entry-910',
    'cancel:order-sl-910',
    'cancel:order-tp-910',
    'cancel:sl-81',
    'cancel:tp-81',
  ]) {
    assert.equal(nodes[staleKey], undefined, `${staleKey} must be pruned after line is cancelled`);
  }
  assert.equal(
    layer.childNodes.some((node: FakeElement) => node.className === 'rtx5-overlay-line-cancel'),
    false,
    'no orphaned rtx5-overlay-line-cancel DOM nodes may remain on the chart after SL/TP or pending order cancel',
  );
});

test('tapping X cancel suppresses radial menu CHART_TAP and never triggers trade-line drag or magnifier', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // 1. Capture-phase onPointerDown resolves X cancel button BEFORE resolveTradeLineDragHitFromEvent / beginTradeLineDragFromHit.
  const downIdx = htmlSource.indexOf('var onPointerDown = function(event)');
  const cancelCheckIdx = htmlSource.indexOf('resolveLineCancelButtonFromEvent(event)', downIdx);
  const dragCheckIdx = htmlSource.indexOf('resolveTradeLineDragHitFromEvent(event)', downIdx);
  assert.ok(downIdx > 0 && cancelCheckIdx > downIdx && dragCheckIdx > cancelCheckIdx,
    'onPointerDown must intercept X cancel taps before trade-line drag / magnifier hit tests');

  // 2. X cancel sets all three chart tap / radial menu suppressors (850ms) so delayed synthetic click cannot open radial menu after DOM prune,
  //    and ChartScreen.native.tsx also suppresses chartTapMenuSuppressUntilRef + hides any radial menu on cancel messages.
  assert.match(htmlSource, /var suppressChartTapForLineCancel = function\(\)[\s\S]*suppressNextChartClickUntil[\s\S]*suppressChartTapUntil[\s\S]*__rtx5SuppressChartTapUntil/);
  assert.match(htmlSource, /btn\._rtx5DispatchLineCancel = dispatchLineCancel/);
  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartScreenSource, /msg\.type === 'CHART_PENDING_ORDER_CANCEL'[\s\S]*chartTapMenuSuppressUntilRef\.current[\s\S]*chartTapRadialMenuRef\.current\?\.hideNow\(\)/);
  assert.match(chartScreenSource, /msg\.type === 'CHART_PENDING_ORDER_CANCEL_STOP'[\s\S]*chartTapMenuSuppressUntilRef\.current[\s\S]*chartTapRadialMenuRef\.current\?\.hideNow\(\)/);
  assert.match(chartScreenSource, /msg\.type === 'CHART_POSITION_CANCEL_STOP'[\s\S]*chartTapMenuSuppressUntilRef\.current[\s\S]*chartTapRadialMenuRef\.current\?\.hideNow\(\)/);

  // 3. Magnifying glass waits for deliberate hold (160ms) or vertical drag (>= 4px) instead of flashing on instant taps.
  assert.match(htmlSource, /magnifierArmed:\s*false,\s*magnifierHoldTimer:\s*null/);
  assert.match(htmlSource, /if \(activeTradeLineDrag && activeTradeLineDrag\.magnifierArmed === false\)\s*\{\s*hideTradeLineMagnifier\(\);\s*return;\s*\}/);

  // 4. Verify renderTradeLineMagnifier stays hidden when magnifierArmed === false and displays once magnifierArmed === true.
  let hiddenCalls = 0;
  let shownStyle = 'none';
  const renderBody = extractFunctionBody(htmlSource, 'renderTradeLineMagnifier');
  const start = htmlSource.indexOf('function renderTradeLineMagnifier(');
  const open = htmlSource.indexOf('{', start);
  const magCtx: Record<string, any> = {
    activeTradeLineDrag: { dragKey: 'position-stop:sl:81', lastPrice: 100, pointerY: 140, magnifierArmed: false },
    resolveActiveTradeLineMagnifierLine: () => ({ id: 'sl-81', dragKey: 'position-stop:sl:81', color: '#EF4444' }),
    series: { priceToCoordinate: () => 140 },
    _tradeLineMagnifier: null,
    _tradeLineMagnifierCanvas: {},
    _tradeLineMagnifierSourceCanvases: [{}],
    _tradeLineMagnifierChartRect: { left: 0, top: 0, width: 320, height: 400 },
    ensureOverlayLabelLayer: () => ({}),
    resolveTradeLineMagnifierGeometry: () => ({ size: 120, left: 40, top: 40, showLoupe: true }),
    ensureTradeLineMagnifier: () => ({ style: { set display(v: string) { shownStyle = v; } } }),
    drawTradeLineMagnifierChartContent: () => true,
    hideTradeLineMagnifier: () => { hiddenCalls += 1; shownStyle = 'none'; },
    lastChartBackgroundColor: '#111827',
    renderTradeLineDragPill: () => {},
  };
  runInNewContext(htmlSource.slice(start, open + 1) + renderBody + '}', magCtx);

  magCtx.renderTradeLineMagnifier();
  assert.equal(shownStyle, 'none', 'magnifier must stay hidden before hold/drag arms it');
  assert.equal(hiddenCalls, 1);

  magCtx.activeTradeLineDrag.magnifierArmed = true;
  magCtx.renderTradeLineMagnifier();
  assert.equal(shownStyle, 'block', 'magnifier must display once hold or drag arms it');

  // 5. Verify resolveLineCancelButtonFromEvent matches both direct X hits and slightly off-center thumb taps,
  //    while yielding to pending-order label text tapped cleanly to the right of the X badge.
  const resolveStart = htmlSource.indexOf('var resolveLineCancelButtonFromEvent = function(event)');
  const resolveEnd = htmlSource.indexOf('var clearActiveLineCancelTap = function', resolveStart);
  assert.ok(resolveStart > 0 && resolveEnd > resolveStart);
  const slCancelBtn = {
    parentNode: {},
    style: { visibility: 'visible' },
    _rtx5CancelPayload: { type: 'CHART_POSITION_CANCEL_STOP', positionId: '81', levelRole: 'sl' },
    getBoundingClientRect: () => ({ left: 4, right: 24, top: 130, bottom: 150, width: 20, height: 20 }),
  };
  const pendingCancelBtn = {
    parentNode: {},
    style: { visibility: 'visible' },
    _rtx5CancelPayload: { type: 'CHART_PENDING_ORDER_CANCEL', ticket: 910 },
    getBoundingClientRect: () => ({ left: 4, right: 24, top: 200, bottom: 220, width: 20, height: 20 }),
  };
  const hitCtx: Record<string, any> = {
    _overlayDomNodesByKey: {
      'cancel:sl-81': slCancelBtn,
      'cancel:order-entry-910': pendingCancelBtn,
    },
    getClientPoint: (ev: any) => ({ x: ev.clientX, y: ev.clientY }),
    Math,
    Infinity,
  };
  runInNewContext(htmlSource.slice(resolveStart, resolveEnd), hitCtx);

  assert.equal(
    hitCtx.resolveLineCancelButtonFromEvent({ clientX: 30, clientY: 145, target: { closest: () => null } }),
    slCancelBtn,
    'thumb tap slightly beside SL X badge must resolve to the SL cancel button instead of triggering SL drag/magnifier',
  );
  assert.equal(
    hitCtx.resolveLineCancelButtonFromEvent({ clientX: 28, clientY: 210, target: { closest: () => null } }),
    pendingCancelBtn,
    'thumb tap slightly beside Pending Order X badge must resolve to the pending cancel button',
  );
  assert.equal(
    hitCtx.resolveLineCancelButtonFromEvent({
      clientX: 46,
      clientY: 210,
      target: { closest: (sel: string) => (sel === '[data-pending-order]' ? {} : null) },
    }),
    null,
    'deliberate tap on pending-order text label to the right of X must yield so Modify modal still works',
  );
});
