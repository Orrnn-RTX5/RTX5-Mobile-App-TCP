import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import {
  DEPTH_UNAVAILABLE_501_MESSAGE,
  DepthUnavailableError,
  decodeBinaryDepthBatchPayload,
  fetchOrderBookDepth,
  normalizeOrderBookPayload,
  subscribeOrderBookDepth,
} from './depth';
import { activateBrokerSession, beginActiveBrokerSessionTransition, __resetActiveBrokerSessionForTests } from '../state/activeBrokerSession';
import { assertTradeSide } from '../domain/tradeSide';
import { isValidTradeVolume } from '../utils/tradeVolume';
import { resolveBrokerExecutionEvidence } from './orders/executionEvidence';
import { resolveConfirmedTradeReceipt } from '../ui/components/tradeFeedbackPresentation';
import { createChartTradeReceiptStackController } from '../features/chart/components/chartTradeReceiptStackController';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('normalizeOrderBookPayload normalizes flat entries/levels + top, sorts strictly, and rejects crossed books', () => {
  const flatBook = normalizeOrderBookPayload({
    symbol: 'EURUSD',
    entries: [
      { side: 'bid', price: '1.10480', size: '100' },
      { side: 'bid', price: '1.10500', size: '250' },
      { side: 'ask', price: '1.10540', size: '300' },
      { side: 'ask', price: '1.10510', size: '150' },
    ],
    top: {
      bid: '1.10505',
      bid_size: '50',
      ask: '1.10510',
      ask_size: '150', // same price as existing ask; must not double-count
    },
  }, 'EURUSD');

  assert.ok(flatBook);
  assert.deepEqual(flatBook.bids.map((b) => b.price), [1.10505, 1.10500, 1.10480]);
  assert.deepEqual(flatBook.asks.map((a) => a.price), [1.10510, 1.10540]);
  assert.equal(flatBook.asks[0].size, 150);
  assert.equal(flatBook.bids[2].total, 400);
  assert.equal(flatBook.spread, '0.00005');

  const levelsBook = normalizeOrderBookPayload({
    symbol: 'BTCUSD',
    levels: [
      { type: 'buy', price: '95000.00', volume: '1.5' },
      { type: 'sell', price: '95010.00', volume: '2.0' },
    ],
  }, 'BTCUSD');
  assert.ok(levelsBook);
  assert.equal(levelsBook.bids[0].price, 95000);
  assert.equal(levelsBook.asks[0].price, 95010);

  // Crossed book (bestAsk < bestBid) must fail closed cleanly.
  const crossed = normalizeOrderBookPayload({
    symbol: 'EURUSD',
    bids: [{ price: '1.10550', size: '100' }],
    asks: [{ price: '1.10500', size: '100' }],
  }, 'EURUSD');
  assert.equal(crossed, null);
});

test('normalizeOrderBookPayload computes sub-1e-5 spreads without hardcoded .toFixed(5) truncation', () => {
  const microBook = normalizeOrderBookPayload({
    symbol: 'PEPEUSD',
    bids: [{ price: '0.00000120', size: '1000' }],
    asks: [{ price: '0.00000125', size: '1000' }],
  }, 'PEPEUSD');

  assert.ok(microBook);
  assert.equal(microBook.spread, '0.00000005');
});

test('decodeBinaryDepthBatchPayload rejects crossed 0x24 binary depth records', () => {
  const buf = new Uint8Array(2 + 360);
  const view = new DataView(buf.buffer);
  view.setUint16(0, 1, true);
  for (let i = 0; i < 6; i += 1) buf[2 + i] = 'EURUSD'.charCodeAt(i);
  buf[2 + 32] = 1;
  buf[2 + 33] = 1;
  view.setFloat64(2 + 40, 1.1060, true); // bid > ask
  view.setFloat64(2 + 48, 100, true);
  view.setFloat64(2 + 200, 1.1050, true);
  view.setFloat64(2 + 208, 100, true);

  assert.deepEqual(decodeBinaryDepthBatchPayload(buf), []);
});

test('fetchOrderBookDepth distinguishes HTTP 404 from 501 DEPTH_UNSUPPORTED', async () => {
  __resetActiveBrokerSessionForTests();
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '10001',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: 'cfg-1',
    },
    { accessToken: 'token-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00.000Z' },
  );

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response(
      JSON.stringify({ error: 'NOT_FOUND', message: 'Symbol depth not found' }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

    await assert.rejects(
      () => fetchOrderBookDepth('UNKNOWN'),
      (err: unknown) => err instanceof DepthUnavailableError && err.status === 404 && err.message === 'Symbol depth not found',
    );

    globalThis.fetch = (async () => new Response(
      JSON.stringify({ error: 'DEPTH_UNSUPPORTED', message: 'Not supported' }),
      { status: 501, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;

    await assert.rejects(
      () => fetchOrderBookDepth('EURUSD'),
      (err: unknown) => err instanceof DepthUnavailableError && err.status === 501 && err.message === DEPTH_UNAVAILABLE_501_MESSAGE,
    );
  } finally {
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
  }
});

test('subscribeOrderBookDepth accepts case-insensitive depth.<SYMBOL> WS channels without dropping uppercase channel frames', async () => {
  __resetActiveBrokerSessionForTests();
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '10001',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: 'cfg-1',
    },
    { accessToken: 'token-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00.000Z' },
  );

  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  const sockets: Array<{ onopen?: () => void; onmessage?: (event: { data: string }) => void; send: (d: string) => void; close: () => void; readyState: number }> = [];

  class MockWebSocket {
    static OPEN = 1;
    readyState = 1;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    send() {}
    close() { this.readyState = 3; }
    constructor(_url: string) {
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
  }

  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: 'DEPTH_UNSUPPORTED' }),
    { status: 501, headers: { 'Content-Type': 'application/json' } },
  )) as typeof fetch;
  (globalThis as Record<string, unknown>).WebSocket = MockWebSocket;

  const received: Array<{ symbol: string; bid: number; ask: number }> = [];
  let unsubscribe = () => {};
  try {
    unsubscribe = subscribeOrderBookDepth('EUR/USD', {
      onSnapshot: (book) => {
        received.push({ symbol: book.symbol, bid: book.bids[0].price, ask: book.asks[0].price });
      },
      onUnavailable: () => {},
    });

    await new Promise((r) => setTimeout(r, 30));
    assert.equal(sockets.length, 1);

    // Frame with uppercased channel `DEPTH.EURUSD` (and no `type: 'depth'`) must match.
    sockets[0].onmessage?.({
      data: JSON.stringify({
        channel: 'DEPTH.EURUSD',
        data: {
          bids: [{ price: '1.1050', size: '100' }],
          asks: [{ price: '1.1052', size: '100' }],
        },
      }),
    });

    // Frame for a different symbol must be ignored.
    sockets[0].onmessage?.({
      data: JSON.stringify({
        type: 'depth',
        channel: 'depth.GBPUSD',
        data: {
          symbol: 'GBPUSD',
          bids: [{ price: '1.2500', size: '100' }],
          asks: [{ price: '1.2502', size: '100' }],
        },
      }),
    });

    assert.equal(received.length, 1);
    assert.deepEqual(received[0], { symbol: 'EURUSD', bid: 1.105, ask: 1.1052 });
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    (globalThis as Record<string, unknown>).WebSocket = originalWebSocket;
    __resetActiveBrokerSessionForTests();
  }
});

test('DepthOfMarketScreen normalizes symbol lookup and uses useInstrumentMeta digits instead of hardcoded JPY=3/else=5', () => {
  const source = readSource('src/features/chart/DepthOfMarketScreen.tsx');
  assert.match(source, /normalizeSymbol\(symbol\)/);
  assert.match(source, /useInstrumentMeta\(/);
  assert.match(source, /resolveQuoteDisplayDigits\(/);
  assert.doesNotMatch(source, /includes\('JPY'\)\s*\?\s*3\s*:\s*5/);
});

test('OrderTicketScreen enforces live volume draft validation, SL/TP validation before submit, Android pending validation gate, and 31-char comment cap', async () => {
  const source = readSource('src/features/trade/OrderTicketScreen.tsx');
  const file = ts.createSourceFile('OrderTicketScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(file) === 'handlePlaceOrder') handler = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(handler);

  // Verify live draft validation disables BUY/SELL and Android pending Place button respects androidPendingValidationError.
  assert.match(source, /isLiveVolumeDraftValid[\s\S]{0,400}isValidTradeVolume\((?:trimmedVolumeInput|trimmed),\s*volumeBounds\)/);
  assert.match(source, /!investorReadOnly && !isLiveVolumeDraftValid/);
  assert.match(source, /androidPendingValidationError !== null/);
  assert.match(source, /routeComment\.trim\(\)\.slice\(0,\s*31\)/);

  const runSubmit = async (overrides: Record<string, unknown>) => {
    const requests: any[] = [];
    const modals: any[] = [];
    const controller = createChartTradeReceiptStackController({ terminalDismissMs: 0 });
    const scope: any = {
      symbol: 'EURUSD',
      volume: 0.1,
      volumeInput: '0.10',
      volumeRef: { current: typeof overrides.volume === 'number' ? overrides.volume : 0.1 },
      volumeInputRef: { current: typeof overrides.volumeInput === 'string' ? overrides.volumeInput : '0.10' },
      setTradeVolume() {},
      isValidTradeVolume,
      volumeBounds: { minVolume: 0.01, maxVolume: 10, stepVolume: 0.01 },
      resolvedOrigin: 'chart',
      routeSide: 'buy',
      routeComment: '0123456789012345678901234567890_EXTRA_CHARS',
      routeInitialSymbol: 'EURUSD',
      routeProtectionDraftId: '',
      brokerId: 'broker-a',
      instrumentMeta: { digits: 5, point: 0.00001, stopsLevel: '20' },
      BID: 1.1000,
      ASK: 1.1002,
      priceDecimals: 5,
      isMarketExecution: true,
      fillPolicy: 'IOC',
      hasProtectionIntent: false,
      slEnabled: false,
      slPrice: 0,
      tpEnabled: false,
      tpPrice: 0,
      marketPendingCounts: { buy: 0, sell: 0 },
      accountDetails: { id: '123', credentials: { accessToken: 'token' } },
      assertTradeSide,
      markTradeIntent() {},
      requestOrrnnDemoTradeAuth: () => false,
      blockInvestorTradeAction: () => false,
      checkOrderPolicy: () => null,
      isNewMarketOrderProtectionBackendLocked: () => false,
      resolveCurrentQuoteAvailability: () => ({ allowed: true, bid: 1.1000, ask: 1.1002 }),
      recordBlockedPriceAction() {},
      quoteActionBlockMessage: () => 'Unavailable',
      resolveTradingLogin: () => 123,
      captureActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '123' } }),
      isMarketOrderFeedbackCurrent: () => true,
      createMarketOrderIntentId: () => 'intent-1',
      setMarketPendingCounts() {},
      ordersApi: {
        placeMarketOrder: (payload: any) => {
          requests.push(payload);
          return Promise.resolve({ status: 'filled', position_ticket: '99', price: 1.1002 });
        },
      },
      showModal: (m: any) => modals.push(m),
      orderTicketReceiptController: controller,
      nextReceiptIdRef: { current: 1 },
      resolveConfirmedTradeReceipt,
      TRADE_MODAL_INITIAL: { visible: false, type: 'error' },
      resolveBrokerExecutionEvidence,
      formatTradeVolume: (v: number) => v.toFixed(2),
      queryClient: {},
      scheduleMarketOrderSummaryRefresh() {},
      classifyTradingError: () => ({ kind: 'backend-rejection', status: 400, title: 'Rejected', message: 'Rejected' }),
      redactSensitiveString: (s: string) => s,
      normalizeSymbol: (s: string) => s,
      publishChartProtectionDraftSubmission() {},
      publishChartProtectionDraftExecution() {},
      releaseChartProtectionDraftSubmission() {},
      logOrderTicketDiagnostic() {},
      warnOrderTicketDiagnostic() {},
      t: (s: string) => s,
      ...overrides,
    };

    const fn = runInNewContext(
      ts.transpileModule(`(${handler!.getText(file)})`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText,
      scope,
    );
    await fn(overrides.side ?? 'buy');
    controller.dispose();
    return { requests, modals };
  };

  // 1. Invalid live volumeInput draft must block submit synchronously even if stale `volume` is 0.10.
  const badVol = await runSubmit({ volumeInput: '0.015' });
  assert.equal(badVol.requests.length, 0);
  assert.equal(badVol.modals[0].title, 'Invalid Volume');

  // 2. Valid live volumeInput draft ("0.25") must submit 0.25 (not stale `volume` 0.10) and cap comment at 31 chars.
  const goodVol = await runSubmit({ volumeInput: '0.25' });
  assert.equal(goodVol.requests.length, 1);
  assert.equal(goodVol.requests[0].volume, 0.25);
  assert.equal(goodVol.requests[0].comment.length, 31);

  // 3. Invalid BUY SL (above Bid or within stopsLevel=20 points = 0.00020) must reject before network submit.
  const wrongSideSl = await runSubmit({ slEnabled: true, slPrice: 1.1010, hasProtectionIntent: true });
  assert.equal(wrongSideSl.requests.length, 0);
  assert.equal(wrongSideSl.modals[0].title, 'Invalid Stop Loss');

  const tooCloseSl = await runSubmit({ slEnabled: true, slPrice: 1.0999, hasProtectionIntent: true });
  assert.equal(tooCloseSl.requests.length, 0);
  assert.equal(tooCloseSl.modals[0].title, 'Invalid Stop Loss');

  // 4. Invalid SELL TP (above Ask or non-finite) must reject before network submit.
  const badSellTp = await runSubmit({ side: 'sell', tpEnabled: true, tpPrice: 1.1050, hasProtectionIntent: true });
  assert.equal(badSellTp.requests.length, 0);
  assert.equal(badSellTp.modals[0].title, 'Invalid Take Profit');

  const nanSl = await runSubmit({ slEnabled: true, slPrice: Number.NaN, hasProtectionIntent: true });
  assert.equal(nanSl.requests.length, 0);
  assert.equal(nanSl.modals[0].title, 'Invalid Stop Loss');

  // 5. Valid SL/TP outside stopsLevel passes through to network submit.
  const validSltp = await runSubmit({
    side: 'buy',
    slEnabled: true,
    slPrice: 1.0970,
    tpEnabled: true,
    tpPrice: 1.1050,
    hasProtectionIntent: true,
  });
  assert.equal(validSltp.requests.length, 1);
  assert.equal(validSltp.requests[0].price_sl, 1.0970);
  assert.equal(validSltp.requests[0].price_tp, 1.1050);
});

test('subscribeOrderBookDepth stops reconnect permanently on auth-failure close codes (1008/4001/4401/4403)', async () => {
  for (const authCloseCode of [1008, 4001, 4401, 4403]) {
    __resetActiveBrokerSessionForTests();
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-a',
        accountLogin: '10001',
        apiBase: 'https://services.broker-a.com/api/v2',
        feedWsBase: 'wss://services.broker-a.com/ws/feed',
        tradeWsBase: 'wss://services.broker-a.com/ws/v2',
        feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
        servicesDomain: 'services.broker-a.com',
        configVersion: 'cfg-1',
      },
      { accessToken: 'token-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00.000Z' },
    );

    const originalFetch = globalThis.fetch;
    const originalWebSocket = globalThis.WebSocket;
    const originalSetTimeout = globalThis.setTimeout;
    const sockets: Array<{ onopen?: () => void; onclose?: (e?: { code?: number }) => void; close: () => void; readyState: number }> = [];
    let scheduledReconnectTimers = 0;

    class AuthFailWebSocket {
      static OPEN = 1;
      readyState = 1;
      onopen?: () => void;
      onmessage?: (event: { data: string }) => void;
      onclose?: (event?: { code?: number }) => void;
      send() {}
      close() { this.readyState = 3; }
      constructor(_url: string) {
        sockets.push(this);
        queueMicrotask(() => this.onopen?.());
      }
    }

    globalThis.fetch = (async () => new Response(
      JSON.stringify({ error: 'DEPTH_UNSUPPORTED' }),
      { status: 501, headers: { 'Content-Type': 'application/json' } },
    )) as typeof fetch;
    (globalThis as Record<string, unknown>).WebSocket = AuthFailWebSocket;
    (globalThis as Record<string, unknown>).setTimeout = ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      if (typeof delay === 'number' && delay >= 0 && delay <= 30_000) {
        scheduledReconnectTimers += 1;
      }
      return originalSetTimeout(fn, delay, ...args);
    }) as typeof setTimeout;

    let unsubscribe = () => {};
    try {
      unsubscribe = subscribeOrderBookDepth('EURUSD', {
        onSnapshot: () => {},
        onUnavailable: () => {},
      });

      await new Promise((r) => originalSetTimeout(r, 25));
      assert.equal(sockets.length, 1);

      scheduledReconnectTimers = 0;
      sockets[0].readyState = 3;
      sockets[0].onclose?.({ code: authCloseCode });

      await new Promise((r) => originalSetTimeout(r, 25));
      assert.equal(
        scheduledReconnectTimers,
        0,
        `Auth-failure close code ${authCloseCode} must stop reconnect scheduling permanently`,
      );
      assert.equal(sockets.length, 1);
    } finally {
      unsubscribe();
      globalThis.fetch = originalFetch;
      (globalThis as Record<string, unknown>).WebSocket = originalWebSocket;
      (globalThis as Record<string, unknown>).setTimeout = originalSetTimeout;
      __resetActiveBrokerSessionForTests();
    }
  }
});

test('subscribeOrderBookDepth heartbeat pings while open and recovers silently dead sockets', async () => {
  __resetActiveBrokerSessionForTests();
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '10001',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: 'cfg-1',
    },
    { accessToken: 'token-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00.000Z' },
  );

  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  const originalMathRandom = Math.random;
  const sentFrames: Array<Record<string, unknown>> = [];
  const sockets: Array<{ closed: boolean; readyState: number; onopen?: () => void; onmessage?: (e: { data: string }) => void }> = [];

  class WatchdogWebSocket {
    static OPEN = 1;
    readyState = 1;
    closed = false;
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: (event?: { code?: number }) => void;
    send(raw: string) {
      sentFrames.push(JSON.parse(raw) as Record<string, unknown>);
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
    constructor(_url: string) {
      sockets.push(this);
      queueMicrotask(() => this.onopen?.());
    }
  }

  Math.random = () => 0.02; // keeps reconnect backoff ~20ms for deterministic recovery assertion
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: 'DEPTH_UNSUPPORTED' }),
    { status: 501, headers: { 'Content-Type': 'application/json' } },
  )) as typeof fetch;
  (globalThis as Record<string, unknown>).WebSocket = WatchdogWebSocket;

  let unsubscribe = () => {};
  try {
    unsubscribe = subscribeOrderBookDepth('EURUSD', {
      heartbeatIntervalMs: 30,
      silenceTimeoutMs: 110,
      onSnapshot: () => {},
      onUnavailable: () => {},
    });

    // Wait up to 600ms for ping + silence timeout + reconnect (resilient to parallel CI timer jitter).
    const deadline = Date.now() + 600;
    while (
      Date.now() < deadline &&
      !(sentFrames.some((f) => f.type === 'ping') && sockets[0]?.closed && sockets.length >= 2)
    ) {
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.ok(
      sentFrames.some((f) => f.type === 'ping'),
      'Open depth socket must send periodic heartbeat ping frames',
    );
    assert.equal(sockets[0]?.closed, true, 'Silently dead depth socket must be closed by watchdog');
    assert.ok(sockets.length >= 2, `Silently dead depth socket must reconnect cleanly (got ${sockets.length} sockets)`);
  } finally {
    unsubscribe();
    Math.random = originalMathRandom;
    globalThis.fetch = originalFetch;
    (globalThis as Record<string, unknown>).WebSocket = originalWebSocket;
    __resetActiveBrokerSessionForTests();
  }
});
