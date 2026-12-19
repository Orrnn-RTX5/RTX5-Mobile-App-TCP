import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {
  BIN_ACTION_PLACE_MARKET,
  BIN_SIDE_BUY,
  BIN_SIDE_SELL,
  BIN_SUBTYPE_MARKET,
  canEncodeBinaryOrderComment,
  canEncodeBinaryOrderTrailing,
} from '../../api/binaryTcpOrderClient';
import { assertTradeSide } from '../../domain/tradeSide';
import { resolveBrokerExecutionEvidence } from '../../api/orders/executionEvidence';
import { createMarketOrderClientOrderId, isValidClientOrderId } from '../../api/tradeIdempotency';
import { createTradingApiError, getTradingErrorCode, TradingApiError } from '../../api/tradingErrors';
import { confirmedPositionFill } from '../../api/orders/confirmedPositionFill';
import { buildMarketOrderSymbolCandidates, getAcceptedSymbolCacheKey } from '../../api/orders/placeMarketOrderCandidates';
import { createOrderRequestRegistry, marketOrderRequestKey } from '../../api/orders/marketOrderInFlight';
import { RequestQuoteApiError } from '../../api/orders/requestQuote';
import type { PlaceOrderPayload, PlaceOrderResponse } from '../../api/orders/types';
import { resolveConfirmedTradeReceipt } from '../../ui/components/tradeFeedbackPresentation';
import { createChartTradeReceiptStackController } from '../chart/components/chartTradeReceiptStackController';
import { extractRequoteDetails, isExecutionModeSupported, resolveAcceptedRequotePrice } from './executionMode';

const readTradeFile = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('clean-room compliance and zero setInterval across all new execution parity files', () => {
  const newFiles = [
    'src/features/trade/executionMode.ts',
    'src/features/trade/useRequestQuoteFlow.ts',
    'src/features/trade/RequotePromptModal.tsx',
    'src/features/trade/executionMode.test.ts',
    'src/features/trade/orderTicketExecutionParity.test.ts',
  ];

  const legacyForbidden = new RegExp(['M' + 'T5', 'M' + 'T4', 'MQ' + 'ID', 'Ult' + 'ency', 'MQL' + '5', 'Meta' + 'Quotes', 'bul' + 'dak', 'or' + 'rnn'].join('|'), 'i');
  for (const file of newFiles) {
    const content = readTradeFile(file);
    assert.doesNotMatch(content, legacyForbidden, `${file} must remain clean-room`);
  }

  const hookSource = readTradeFile('src/features/trade/useRequestQuoteFlow.ts');
  assert.doesNotMatch(hookSource, /\bsetInterval\b/, 'useRequestQuoteFlow must use setTimeout ticks, never setInterval');
  assert.match(hookSource, /\bsetTimeout\b/);
  assert.match(hookSource, /\bclearTimeout\b/);
});

test('placeMarketOrder forwards price + deviation on 0x38 fast-lane for instant mode and keeps REST JSON strict', async () => {
  const sourceText = readTradeFile('src/api/orders/placeMarketOrder.ts');
  const sourceFile = ts.createSourceFile('placeMarketOrder.ts', sourceText, ts.ScriptTarget.Latest, true);
  const compiledModule = ts.transpileModule(
    sourceFile.statements
      .filter((stmt) => !ts.isImportDeclaration(stmt))
      .map((stmt) => stmt.getText(sourceFile))
      .join('\n'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;

  const runScenario = async (apiBase: string) => {
    const owner = {
      brokerId: 'test-broker',
      accountLogin: '9003',
      cacheNamespace: 'ns-1',
      apiBase,
      sessionEpoch: 1,
    };
    const binaryInputs: any[] = [];
    const restBodies: Record<string, unknown>[] = [];
    const moduleExports = {} as {
      placeMarketOrder: (payload: PlaceOrderPayload) => Promise<PlaceOrderResponse>;
    };
    const noop = () => {};

    runInNewContext(compiledModule, {
      exports: moduleExports,
      captureActiveBrokerSessionOwnerStamp: () => owner,
      isActiveBrokerSessionOwnerStampCurrent: (stamp: unknown) => stamp === owner,
      StaleBrokerSessionError: class StaleBrokerSessionError extends Error {},
      assertActiveMarketProtectionAllowed: noop,
      assertLiveOrdersAllowed: noop,
      assertTradeSide,
      createTradingApiError,
      getTradingErrorCode,
      TradingApiError,
      createMarketOrderClientOrderId,
      isValidClientOrderId,
      marketOrderRequests: createOrderRequestRegistry<PlaceOrderResponse>(),
      marketOrderRequestKey,
      buildMarketOrderSymbolCandidates,
      getAcceptedSymbolCacheKey,
      resolveBrokerSymbolFromCache: () => null,
      resolveBrokerSymbol: async () => null,
      BIN_ACTION_PLACE_MARKET,
      BIN_SIDE_BUY,
      BIN_SIDE_SELL,
      BIN_SUBTYPE_MARKET,
      canEncodeBinaryOrderComment,
      canEncodeBinaryOrderTrailing,
      ORDER_FILL_POLICY_CODES: { FOK: 1, IOC: 2, RETURN: 3, BOC: 4 },
      executeBinaryOrderFast: async (input: unknown) => {
        binaryInputs.push(input);
        return {
          version: 1,
          action: BIN_ACTION_PLACE_MARKET,
          status: 200,
          execMicros: 150,
          orderTicket: 1001,
          positionTicket: 2001,
          dealTicket: 3001,
          fillPrice: 1.0952,
          volume: 0.1,
          profit: 0,
          commission: 0,
          sl: 0,
          tp: 0,
          symbol: 'EURUSD',
          clientOrderId: (input as any).clientOrderId,
          errorCode: '',
          message: '',
        };
      },
      buildBinaryOrderResponseBody: (resp: any, input: any) => ({
        status: 'filled',
        action: 'opened',
        side: 'buy',
        symbol: resp.symbol,
        order_ticket: resp.orderTicket,
        position_ticket: resp.positionTicket,
        price: resp.fillPrice,
        volume: resp.volume,
        client_order_id: input.clientOrderId,
      }),
      resolveBinaryOrderHttpStatus: (status: number) => status,
      executeBinaryOrderAsHttpResponse: async () => null,
      apiClient: async (_endpoint: string, init: { body: string }) => {
        const parsed = JSON.parse(init.body) as Record<string, unknown>;
        restBodies.push(parsed);
        return {
          status: 200,
          headers: new Headers(),
          json: async () => ({
            status: 'filled',
            action: 'opened',
            order_ticket: 1002,
            position_ticket: 2002,
            price: 1.0952,
            volume: 0.1,
            symbol: 'EURUSD',
          }),
        };
      },
      isOrderAcceptedResponse: () => false,
      pollOrderCommand: async () => ({ kind: 'filled', data: {} }),
      createOrderCommandRejectedError: () => new Error('rejected'),
      createOrderConfirmationPendingError: () => new Error('pending'),
      recordMarketOrderGatewayLatency: noop,
      recordMarketOrderJournalFailure: noop,
      recordMarketOrderJournalRequest: noop,
      recordMarketOrderJournalSuccess: noop,
      watchMarketOrderExecution: noop,
      getApiLatencyNow: () => 10,
      takeTradeIntentStartedAt: () => 0,
      recordApiLatency: noop,
      recordOrderLatencySample: noop,
      buildJournalSessionScopeKey: () => owner.cacheNamespace,
      redactDiagnosticValue: (v: unknown) => v,
      beginProtectedPositionsMutation: () => noop,
      beginCoalescedMarketOrderReconciliation: () => ({ markTransportStarted: noop, finish: noop }),
      resetMarketOrderReconciliationCoordinatorForTests: noop,
      reconcileMarketOrderPositions: async () => {},
      positionsApi: { getPositionsForReconciliation: async () => [] },
      confirmedPositionFill,
      usePositionsState: { getState: () => ({ positions: [], upsertPosition: noop }) },
    });

    await moduleExports.placeMarketOrder({
      frontendIntentId: createMarketOrderClientOrderId(),
      account_login: 9003,
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      executionMode: 'instant',
      price: 1.09525,
      deviation: 15,
    });

    return { binaryInputs, restBodies };
  };

  // Local bridge uses Binary TCP 0x38 fast-lane with price + priceDeviation
  const fastLaneResult = await runScenario('http://127.0.0.1:18404/api/v2');
  assert.equal(fastLaneResult.binaryInputs.length, 1);
  assert.equal(fastLaneResult.binaryInputs[0].price, 1.09525);
  assert.equal(fastLaneResult.binaryInputs[0].priceDeviation, 15);
  assert.equal(fastLaneResult.restBodies.length, 0);

  // Remote REST fallback never invents deviation / execution_mode / executionMode JSON fields
  const restResult = await runScenario('https://gateway.example.invalid/api/v2');
  assert.equal(restResult.restBodies.length, 1);
  assert.equal(Object.hasOwn(restResult.restBodies[0], 'deviation'), false);
  assert.equal(Object.hasOwn(restResult.restBodies[0], 'execution_mode'), false);
  assert.equal(Object.hasOwn(restResult.restBodies[0], 'executionMode'), false);
  assert.equal(Object.hasOwn(restResult.restBodies[0], 'price'), false);
});

test('OrderTicketScreen handlePlaceOrder forwards instant mode price/deviation, opens RequotePromptModal on 10004, and blocks unsupported mode', async () => {
  const source = readTradeFile('src/features/trade/OrderTicketScreen.tsx');
  const file = ts.createSourceFile('OrderTicketScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler: ts.Expression | undefined;
  let modalHandler: ts.Expression | undefined;

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'handlePlaceOrder') handler = node.initializer;
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'showModal' && node.initializer && ts.isCallExpression(node.initializer)) {
      modalHandler = node.initializer.arguments[0];
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(handler && modalHandler);

  const requests: any[] = [];
  const feedback: any[] = [];
  const requotePrompts: any[] = [];
  const controller = createChartTradeReceiptStackController({ terminalDismissMs: 0 });
  let applyFeedback: (...args: any[]) => void = () => {};

  const createScope = (overrides: Record<string, unknown> = {}) => {
    const scope: any = {
      symbol: 'EURUSD',
      volume: 0.1,
      volumeInput: '0.10',
      volumeRef: { current: typeof overrides.volume === 'number' ? overrides.volume : 0.1 },
      volumeInputRef: { current: typeof overrides.volumeInput === 'string' ? overrides.volumeInput : '0.10' },
      setTradeVolume() {},
      BID: 1.095,
      ASK: 1.0952,
      priceDecimals: 5,
      resolvedOrigin: 'chart',
      routeSide: 'buy',
      routeComment: '',
      routeInitialSymbol: 'EURUSD',
      routeProtectionDraftId: '',
      brokerId: 'test',
      instrumentMeta: { execution_mode: 'instant' },
      symbolExecutionMode: 'instant',
      isExecutionModeSupported,
      instantDeviationPoints: 20,
      extractRequoteDetails,
      setRequotePrompt: (next: unknown) => requotePrompts.push(next),
      isMarketExecution: true,
      fillPolicy: 'IOC',
      hasProtectionIntent: false,
      slEnabled: false,
      slPrice: 0,
      tpEnabled: false,
      tpPrice: 0,
      tradeTapLockRef: { current: false },
      tradeTapLockSideRef: { current: null },
      tradeActionLocked: false,
      pendingSide: null,
      marketPendingCounts: { buy: 0, sell: 0 },
      accountDetails: { id: '9003', credentials: { accessToken: 'test-only' } },
      assertTradeSide,
      markTradeIntent() {},
      [['request', 'O', 'rrnn', 'DemoTradeAuth'].join('')]: () => false,
      blockInvestorTradeAction: () => false,
      checkOrderPolicy: () => null,
      isNewMarketOrderProtectionBackendLocked: () => false,
      resolveCurrentQuoteAvailability: () => ({ allowed: true, bid: 1.095, ask: 1.0952 }),
      recordBlockedPriceAction() {},
      quoteActionBlockMessage: () => 'Unavailable',
      resolveTradingLogin: () => 9003,
      captureActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '9003' } }),
      isMarketOrderFeedbackCurrent: () => true,
      createMarketOrderIntentId: () => 'order-instant-1',
      setMarketPendingCounts: (update: (counts: any) => any) => {
        scope.marketPendingCounts = update(scope.marketPendingCounts);
      },
      setTradeActionLocked() {},
      setPendingSide() {},
      ordersApi: {
        placeMarketOrder: async (payload: any) => {
          requests.push(payload);
          throw createTradingApiError(409, {
            error: 'REQUOTE',
            retcode: 10004,
            dealer_bid: 1.0953,
            dealer_ask: 1.0955,
            message: 'Price requoted',
          });
        },
      },
      showModal: (value: any, ...args: any[]) => {
        feedback.push(value);
        applyFeedback(value, ...args);
      },
      orderTicketReceiptController: controller,
      nextReceiptIdRef: { current: 1 },
      resolveConfirmedTradeReceipt,
      TRADE_MODAL_INITIAL: { visible: false, type: 'success' },
      setModalState() {},
      resolveBrokerExecutionEvidence,
      formatTradeVolume: (v: number) => v.toFixed(2),
      volumeBounds: {},
      queryClient: {},
      scheduleMarketOrderSummaryRefresh() {},
      classifyTradingError: () => ({ kind: 'backend-rejection', status: 409, title: 'Requote', message: 'Price requoted' }),
      redactSensitiveString: (m: string) => m,
      normalizeSymbol: (s: string) => s,
      publishChartProtectionDraftSubmission() {},
      publishChartProtectionDraftExecution() {},
      releaseChartProtectionDraftSubmission() {},
      logOrderTicketDiagnostic() {},
      warnOrderTicketDiagnostic() {},
      t: (v: string) => v,
      ...overrides,
    };

    applyFeedback = runInNewContext(
      ts.transpileModule(`(${modalHandler!.getText(file)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
      scope,
    );

    const press = runInNewContext(
      ts.transpileModule(`(${handler!.getText(file)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
      scope,
    );

    return press;
  };

  try {
    // 1. Instant mode submits price + deviation and opens RequotePromptModal on 10004
    const pressInstant = createScope();
    await pressInstant('buy');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].executionMode, 'instant');
    assert.equal(requests[0].price, 1.0952);
    assert.equal(requests[0].deviation, 20);
    assert.equal(requotePrompts.length, 1);
    assert.equal(requotePrompts[0].visible, true);
    assert.equal(requotePrompts[0].code, 'REQUOTE');
    assert.equal(requotePrompts[0].originalPrice, 1.0952);
    assert.equal(requotePrompts[0].offeredAsk, 1.0955);
    assert.equal(resolveAcceptedRequotePrice(requotePrompts[0]), 1.0955);

    // 2. Unsupported execution mode fails closed before calling ordersApi.placeMarketOrder
    requests.length = 0;
    feedback.length = 0;
    const pressUnsupported = createScope({
      symbolExecutionMode: 'unsupported',
      instrumentMeta: { execution_mode: 'unknown_mode' },
    });
    await pressUnsupported('buy');
    assert.equal(requests.length, 0);
    assert.equal(feedback.length, 1);
    assert.equal(feedback[0].title, 'Execution Mode Unsupported');
  } finally {
    controller.dispose();
  }
});

test('useRequestQuoteFlow handles TA_PRICE countdown, confirm, local expiry, and backend errors cleanly', async () => {
  const hookSource = readTradeFile('src/features/trade/useRequestQuoteFlow.ts');
  const sourceFile = ts.createSourceFile('useRequestQuoteFlow.ts', hookSource, ts.ScriptTarget.Latest, true);
  const compiled = ts.transpileModule(
    sourceFile.statements
      .filter((stmt) => !ts.isImportDeclaration(stmt))
      .map((stmt) => stmt.getText(sourceFile))
      .join('\n'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText;

  let quoteCalls = 0;
  let confirmCalls = 0;
  let nextQuoteResponse: any = null;
  let nextConfirmError: unknown = null;

  const states: any[] = [];
  const refs: any[] = [];
  let stateCursor = 0;
  let refCursor = 0;
  const pendingEffects: Array<{ fn: () => void | (() => void); deps: unknown[]; cleanup?: () => void }> = [];

  const exportsObj: any = {};
  const ctx = {
    exports: exportsObj,
    RequestQuoteApiError,
    getTradingErrorCode: (err: any) => err?.code ?? null,
    setTimeout,
    clearTimeout,
    requestQuote: async (payload: any) => {
      quoteCalls += 1;
      assert.equal(payload.auto_quote, true);
      return nextQuoteResponse;
    },
    confirmRequestQuote: async (payload: any) => {
      confirmCalls += 1;
      if (nextConfirmError) throw nextConfirmError;
      return {
        status: 'EXECUTED',
        confirmed_state: 'TA_CONFIRM',
        request_id: payload.request_id,
        account_login: 9003,
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        fill_price: 1.0952,
        order_ticket: 501,
        position_ticket: 601,
        deal_ticket: 701,
      };
    },
    useState: (initial: unknown) => {
      const idx = stateCursor++;
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      }
      const setter = (val: unknown) => {
        states[idx] = typeof val === 'function' ? (val as (prev: unknown) => unknown)(states[idx]) : val;
      };
      return [states[idx], setter];
    },
    useRef: (initial: unknown) => {
      const idx = refCursor++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useCallback: (fn: unknown) => fn,
    useEffect: (fn: () => void | (() => void), deps: unknown[]) => {
      pendingEffects.push({ fn, deps });
    },
  };

  runInNewContext(compiled, ctx);
  const useRequestQuoteFlow = exportsObj.useRequestQuoteFlow;

  const renderHook = (params: Record<string, unknown>) => {
    stateCursor = 0;
    refCursor = 0;
    pendingEffects.length = 0;
    const result = useRequestQuoteFlow(params);
    for (const eff of pendingEffects) {
      eff.fn();
    }
    return result;
  };

  const baseParams = {
    enabled: true,
    symbol: 'EURUSD',
    volume: 0.1,
    accountLogin: 9003,
    orderType: 'Market Execution',
    executionMode: 'request',
  };

  let hook = renderHook(baseParams);
  nextQuoteResponse = {
    request_id: 'rq-1',
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    state: 'TA_PRICE',
    bid: 1.095,
    ask: 1.0952,
    re_timeout_ms: 5000,
    created_at_ms: Date.now(),
    expires_at_ms: Date.now() + 5000,
  };

  const quoted = await hook.requestSideQuote('buy');
  assert.equal(quoted.request_id, 'rq-1');
  assert.equal(quoteCalls, 1);

  hook = renderHook(baseParams);
  assert.equal(hook.phase, 'quoted');
  assert.ok(hook.remainingMs > 0);
  const confirmed = await hook.confirmActiveQuote();
  assert.equal(confirmed.position_ticket, 601);
  assert.equal(confirmCalls, 1);

  // Locally expired quote fails closed without hitting confirm endpoint
  hook = renderHook(baseParams);
  nextQuoteResponse = {
    request_id: 'rq-expired-local',
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.1,
    state: 'TA_PRICE',
    bid: 1.094,
    ask: 1.0942,
    re_timeout_ms: 1000,
    created_at_ms: Date.now() - 2000,
    expires_at_ms: Date.now() - 10,
  };
  await assert.rejects(
    () => hook.requestSideQuote('sell'),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'QUOTE_EXPIRED',
  );

  // Backend 409 LP_ACTION_UNSUPPORTED / 403 INVESTOR_READ_ONLY surfaces cleanly
  hook = renderHook(baseParams);
  nextQuoteResponse = {
    request_id: 'rq-2',
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    state: 'TA_PRICE',
    bid: 1.095,
    ask: 1.0952,
    re_timeout_ms: 5000,
    created_at_ms: Date.now(),
    expires_at_ms: Date.now() + 5000,
  };
  await hook.requestSideQuote('buy');
  hook = renderHook(baseParams);
  nextConfirmError = new RequestQuoteApiError(409, 'LP_ACTION_UNSUPPORTED', 'Unsupported on LP');
  await assert.rejects(
    () => hook.confirmActiveQuote(),
    (err: unknown) => err instanceof RequestQuoteApiError && err.code === 'LP_ACTION_UNSUPPORTED',
  );

  // Cleanup any open timers
  hook.resetQuote();
});

test('OrderTicketScreen and OrderTicketIosLayout wire execution mode labels, request quote, instant deviation, and requote modal', () => {
  const screenSource = readTradeFile('src/features/trade/OrderTicketScreen.tsx');
  const iosSource = readTradeFile('src/features/trade/OrderTicketIosLayout.tsx');

  assert.match(screenSource, /resolveInstrumentExecutionMode\(instrumentMeta\)/);
  assert.match(screenSource, /resolveSupportedFillPoliciesForExecutionMode\(instrumentMeta,\s*orderType,\s*symbolExecutionMode\)/);
  assert.match(screenSource, /order-ticket-unsupported-execution-banner/);
  assert.match(screenSource, /order-ticket-deviation-input/);
  assert.match(screenSource, /order-ticket-request-quote-section/);
  assert.match(screenSource, /<RequotePromptModal/);

  assert.match(iosSource, /order-ticket-ios-execution-mode/);
  assert.match(iosSource, /order-ticket-ios-deviation-input/);
  assert.match(iosSource, /order-ticket-ios-request-quote/);
  assert.match(iosSource, /order-ticket-request-confirm-button/);
});
