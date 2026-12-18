// ============================================================================
// FILE: src/api/backendContractAudit.test.ts
// ============================================================================
//
// Regression test suite verifying frontend alignment with the live backend
// contracts in `broker-backend-v2-tcp-new` and `rtx5-superadmin-backend-tcp-new`.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BIN_ACTION_CLOSE_POSITION,
  BIN_ACTION_MODIFY_PENDING,
  BIN_ACTION_MODIFY_POSITION,
  BIN_ACTION_PLACE_MARKET,
  BIN_FLAG_HAS_EXPIRATION,
  BIN_SIDE_BUY,
  BIN_SUBTYPE_MARKET,
  BINARY_ORDER_RESP_HEADER_SIZE,
  buildBinaryOrderResponseBody,
  encodeBinaryOrderFastReq,
  executeBinaryOrderFast,
  resetBinaryOrderFastLaneSocket,
} from './binaryTcpOrderClient';
import { executeClosePositionRequest } from './positions/closeSubmission';
import {
  buildClosePositionRequestDescriptor,
  buildPartialClosePositionRequestPayload,
} from './positions/closePayload';
import {
  buildTradeAccountSummary,
  resolveRenderableTradeAccountSummary,
  resolveTradeEquityFloatingPnl,
  resolveTradeFloatingPnl,
} from '../features/trade/accountSummary';
import { accountMetricsUnavailable } from '../utils/accountMetrics';
import { fetchAccountWithMetricsSnapshot } from './accountSnapshotRequests';
import { resolveCandleWsTimeframe } from '../domain/candles/ws/candlesSocketProtocol';
import { validateDeal } from './deals';
import { deriveClosedPositionsFromDeals } from '../features/history/derivedClosedPositions';
import { resolveChartMarketSessionPolicy } from '../market/chartMarketSessionPolicy';
import { isMarketOpenForSymbols } from './ws/quotesSocket/quoteSocketFailurePolicy';
import { pendingOrderEventKind } from './ws/pendingOrderEvents';
import { classifyPositionEvent } from './ws/tradeSocketProtocol';
import { toRealtimeSocketPayloadFromBinaryTradeEvent } from './ws/binaryTradeEvents';
import { confirmBrokerSignInAvailability } from './brokerSignInAvailability';
import {
  clearEconomicCalendarCache,
  fetchEconomicCalendarData,
} from './economicCalendar';
import { mapPriceAlert } from './alerts';
import { normalizeBalanceLedgerOperation } from './transactions';
import { BUG_REPORT_TEXT_BOUNDS } from './bugReports';
import { buildJournalQuery } from './journal';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../state/activeBrokerSession';

const activateTestSession = (apiBase = 'https://services.broker-a.com/api/v2') =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '200019',
      apiBase,
      feedWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v2$/, '/ws/feed'),
      tradeWsBase: apiBase.replace(/^http/, 'ws').replace(/\/api\/v2$/, '/ws/v2'),
      feedStatusUrl: apiBase.replace(/\/api\/v2$/, '/ws/feed/status'),
      servicesDomain: new URL(apiBase).host,
      configVersion: '1',
    },
    {
      accessToken: 'jwt-contract-test-token',
      refreshToken: 'refresh-contract-test',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

test('0x38 encodeBinaryOrderFastReq sets BIN_FLAG_HAS_EXPIRATION when clearing pending expiry to 0', () => {
  const frame = encodeBinaryOrderFastReq(
    {
      action: BIN_ACTION_MODIFY_PENDING,
      login: 200019,
      ticket: 555,
      expiration: 0,
      hasExpiration: true,
      symbol: 'EURUSD',
      clientOrderId: 'cid-clear-exp',
    },
    'jwt-token',
  );

  const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const flags = dv.getUint16(4, true);
  assert.notEqual(flags & BIN_FLAG_HAS_EXPIRATION, 0, 'clearing expiry must set BIN_FLAG_HAS_EXPIRATION');
  assert.equal(dv.getBigInt64(64, true), 0n, 'clearing expiry must encode expiration = 0');
});

test('0x39 buildBinaryOrderResponseBody preserves close commission and uses authoritative server SL/TP on modify', () => {
  const closeBody = buildBinaryOrderResponseBody(
    {
      version: 1,
      action: BIN_ACTION_CLOSE_POSITION,
      status: 200,
      execMicros: 420,
      orderTicket: 100,
      positionTicket: 200,
      dealTicket: 300,
      fillPrice: 1.105,
      volume: 0.5,
      profit: 25.0,
      commission: -3.5,
      sl: 0,
      tp: 0,
      symbol: 'EURUSD',
      clientOrderId: 'cid-close',
      errorCode: '',
      message: '',
    },
    { action: BIN_ACTION_CLOSE_POSITION, ticket: 200, symbol: 'EURUSD' },
  );
  assert.equal(closeBody.commission, -3.5);
  assert.equal(closeBody.profit, 25.0);

  // Server returned actual SL=1.0900 / TP=0 (cleared), even if caller requested different echo.
  const modifyBody = buildBinaryOrderResponseBody(
    {
      version: 1,
      action: BIN_ACTION_MODIFY_POSITION,
      status: 200,
      execMicros: 310,
      orderTicket: 0,
      positionTicket: 200,
      dealTicket: 0,
      fillPrice: 0,
      volume: 0,
      profit: 0,
      commission: 0,
      sl: 1.09,
      tp: 0,
      symbol: 'EURUSD',
      clientOrderId: '',
      errorCode: '',
      message: '',
    },
    { action: BIN_ACTION_MODIFY_POSITION, ticket: 200, symbol: 'EURUSD' },
    { expectedModifyEcho: { price_sl: 1.095, price_tp: 1.12 } },
  );
  assert.equal(modifyBody.price_sl, 1.09);
  assert.equal(modifyBody.price_tp, null);
});

test('0x39 WebSocket response with mismatched reqId and clientOrderId never resolves an unrelated in-flight order', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const OriginalFetch = globalThis.fetch;
  let activeWs: { onmessage?: (ev: MessageEvent) => void } | null = null;

  class MismatchTestSocket {
    readyState = 1;
    binaryType = 'arraybuffer';
    onmessage?: (ev: MessageEvent) => void;
    onopen?: () => void;
    onerror?: () => void;
    onclose?: () => void;
    constructor() {
      activeWs = this;
    }
    send(data: Uint8Array) {
      const frame = new Uint8Array(data);
      const reqId = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
      // First emit a late response for a DIFFERENT reqId and DIFFERENT clientOrderId (stale order #1).
      const staleResp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const staleDv = new DataView(staleResp.buffer);
      staleDv.setUint32(0, reqId + 999, true);
      staleDv.setUint8(4, 1);
      staleDv.setUint8(5, BIN_ACTION_PLACE_MARKET);
      staleDv.setUint16(6, 200, true);
      staleDv.setBigInt64(4 + 16, 11111n, true);
      staleResp.set(new TextEncoder().encode('EURUSD'), 4 + 80);
      staleResp.set(new TextEncoder().encode('cid-stale-order-1'), 4 + 96);

      // Then emit the real response matching Order #2's exact reqId.
      const realResp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const realDv = new DataView(realResp.buffer);
      realDv.setUint32(0, reqId, true);
      realDv.setUint8(4, 1);
      realDv.setUint8(5, BIN_ACTION_PLACE_MARKET);
      realDv.setUint16(6, 200, true);
      realDv.setBigInt64(4 + 16, 22222n, true);
      realResp.set(new TextEncoder().encode('EURUSD'), 4 + 80);
      realResp.set(new TextEncoder().encode('cid-live-order-2'), 4 + 96);

      queueMicrotask(() => {
        activeWs?.onmessage?.({ data: staleResp.buffer } as MessageEvent);
        setTimeout(() => {
          activeWs?.onmessage?.({ data: realResp.buffer } as MessageEvent);
        }, 15);
      });
    }
    close() {
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = MismatchTestSocket as unknown as typeof WebSocket;
  resetBinaryOrderFastLaneSocket();
  activateTestSession('http://127.0.0.1:18404/api/v2');

  try {
    const resp = await executeBinaryOrderFast({
      action: BIN_ACTION_PLACE_MARKET,
      side: BIN_SIDE_BUY,
      subType: BIN_SUBTYPE_MARKET,
      login: 200019,
      volume: '0.10',
      symbol: 'EURUSD',
      clientOrderId: 'cid-live-order-2',
    });
    assert.ok(resp);
    assert.equal(resp.positionTicket, 22222, 'must resolve with Order #2 ticket, never stale Order #1');
  } finally {
    resetBinaryOrderFastLaneSocket();
    clearActiveBrokerSession();
    globalThis.WebSocket = OriginalWebSocket;
    globalThis.fetch = OriginalFetch;
  }
});

test('partial close 202 timeout reconciles cleanly when open position volume decreases', async () => {
  const descriptor = buildClosePositionRequestDescriptor(
    9001,
    buildPartialClosePositionRequestPayload(0.25),
  );
  const result = await executeClosePositionRequest(descriptor, {
    send: async () => ({
      status: 202,
      body: { status: 'order_accepted', client_order_id: descriptor.clientOrderId },
    }),
    pollCommand: async () => ({ kind: 'pending', command: null }),
    readOpenTickets: async () => ['9001'],
    readOpenPositions: async () => [{ ticket: '9001', volume: 0.75, stateVersion: 3 }],
    baselinePosition: { volume: 1.0, stateVersion: 2 },
  });

  assert.equal(result.status, 'partial_closed');
  assert.equal(result.confirmed_by, 'reconciliation');
  assert.equal(result.already_closed, false);
});

test('live account equity excludes already-debited entry commission (matches backend CalcEquity)', () => {
  const positions = [
    {
      id: '101',
      symbol: 'EURUSD',
      side: 'buy' as const,
      volume: 1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 93, // profit 100 + swap -2 + commission -5
      swap: -2,
      commission: -5,
      openTime: '2026-04-21T10:00:00.000Z',
    },
  ];
  const baseSummary = buildTradeAccountSummary(
    { login: 200019, balance: 9995, credit: 50, equity: 10143, margin: 100, margin_free: 10043, floating: 98 },
    null,
  );
  assert.equal(baseSummary.credit, 50, 'must read liveAccount.credit');

  const displayFloating = resolveTradeFloatingPnl(baseSummary.floating, positions, '200019', 200019, {
    EURUSD: { bid: 1.101, ask: 1.1011 },
  });
  const equityFloating = resolveTradeEquityFloatingPnl(baseSummary.floating, positions, '200019', 200019, {
    EURUSD: { bid: 1.101, ask: 1.1011 },
  });
  // Canonical floating P/L across Top Header, Position Row, Bottom Tab Badge, and Equity
  // uses `profit + swap` (100 + (-2) = 98), excluding entry commission (-5) already debited
  // from settled Balance (9995), so `Balance + Credit + Floating === Equity` identically.
  assert.equal(displayFloating, 98);
  assert.equal(equityFloating, 98);

  const rendered = resolveRenderableTradeAccountSummary(baseSummary, displayFloating, 100, equityFloating);
  // Balance (9995 already net of -5 entry commission) + Credit (50) + (100 - 2) = 10143
  assert.equal(rendered.floating, 98);
  assert.equal(rendered.equity, 10143);
  assert.equal(rendered.balance + rendered.credit + rendered.floating, rendered.equity);
  assert.equal(rendered.freeMargin, 10043);
});

test('accountMetricsUnavailable tolerates 15s mobile clock lag while rejecting 60s future skew', () => {
  const now = Date.now();
  assert.equal(accountMetricsUnavailable({ balance: 1000, calculated_at: now + 15_000 }, { nowMs: now }), false);
  assert.equal(accountMetricsUnavailable({ balance: 1000, calculated_at: now + 60_000 }, { nowMs: now }), true);
});

test('fetchAccountWithMetricsSnapshot skips redundant /metrics GET when /account/{login} already returns full metrics', async () => {
  const originalFetch = globalThis.fetch;
  __resetActiveBrokerSessionForTests();
  activateTestSession();
  const urls: string[] = [];
  globalThis.fetch = (async (url) => {
    urls.push(String(url));
    return Response.json({
      login: 200019,
      balance: 10000,
      equity: 10050,
      used_margin: 100,
      free_margin: 9950,
      floating_pnl: 50,
    });
  }) as typeof fetch;

  try {
    const res = await fetchAccountWithMetricsSnapshot('200019', { bypassInFlight: true });
    assert.equal(res.ok, true);
    assert.equal(urls.length, 1);
    assert.ok(urls[0].endsWith('/account/200019'));
  } finally {
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
  }
});

test('monthly WS candle timeframe emits MN (never gateway-rejected 1M)', () => {
  assert.equal(resolveCandleWsTimeframe('MN'), 'MN');
  assert.equal(resolveCandleWsTimeframe('MN1'), 'MN');
  assert.equal(resolveCandleWsTimeframe('1M'), 'MN');
});

test('validateDeal preserves canceled, position_id, entry_inout fields and deriveClosedPositionsFromDeals handles them', () => {
  const openDeal = validateDeal({
    ticket: 1,
    order_ticket: 10,
    position_id: 500,
    account_login: 200019,
    symbol: 'EURUSD',
    action: 'deal_buy',
    entry: 'entry_in',
    volume: 1.0,
    price: 1.1,
    profit: 0,
    commission: -4,
    time: 1_700_000_000,
  });
  const reversalDeal = validateDeal({
    ticket: 2,
    order_ticket: 11,
    position_id: 500,
    account_login: 200019,
    symbol: 'EURUSD',
    action: 'deal_sell',
    entry: 'entry_inout',
    volume: 1.5,
    volume_closed: 1.0,
    price: 1.105,
    price_position: 1.1,
    profit: 500,
    commission: -2,
    entry_code: 2,
    time: 1_700_000_600,
  });
  const canceledDeal = validateDeal({
    ticket: 3,
    order_ticket: 12,
    position_id: 600,
    account_login: 200019,
    symbol: 'EURUSD',
    action: 'deal_sell',
    entry: 'entry_out',
    volume: 0.5,
    price: 1.11,
    profit: 250,
    canceled: true,
    canceled_at: 1_700_000_900,
    time: 1_700_000_800,
  });

  assert.equal(canceledDeal.canceled, true);
  assert.equal(canceledDeal.canceled_at, 1_700_000_900);
  assert.equal(reversalDeal.position_ticket, 500);
  assert.equal(reversalDeal.volume_closed, 1.0);
  assert.equal(reversalDeal.price_position, 1.1);
  assert.equal(reversalDeal.entry_code, 2);

  const closed = deriveClosedPositionsFromDeals([openDeal, reversalDeal, canceledDeal]);
  assert.equal(closed.length, 1, 'canceled deal excluded; entry_inout included');
  assert.equal(closed[0].volume, 1.0);
  assert.equal(closed[0].price_open, 1.1);
  assert.equal(closed[0].commission, -6, 'combines entry_in and reversal commission');
});

test('schedule unavailable market status fails open for charts and WS reconnects', () => {
  const status = {
    symbol: 'EURUSD',
    status: 'closed' as const,
    quote_open: false,
    trade_open: false,
    message: 'schedule unavailable',
  };
  const chartPolicy = resolveChartMarketSessionPolicy(status);
  assert.equal(chartPolicy.quotePhase, 'unknown');
  assert.equal(isMarketOpenForSymbols([status], ['EURUSD']), true);
});

test('pendingOrderEventKind matches gateway pending_* events and tradeSocketProtocol classifies position_updated', () => {
  assert.equal(pendingOrderEventKind('pending_created'), 'placed');
  assert.equal(pendingOrderEventKind('pending_placed'), 'placed');
  assert.equal(pendingOrderEventKind('pending_modified'), 'modified');
  assert.equal(pendingOrderEventKind('pending_cancelled'), 'cancelled');
  assert.equal(pendingOrderEventKind('pending_filled'), 'filled');
  assert.equal(pendingOrderEventKind('pending_expired'), 'expired');
  assert.equal(pendingOrderEventKind('pending_cancel_already_executed'), 'filled');
  assert.equal(classifyPositionEvent('position_updated'), 'upsert');

  const dealingPayload = toRealtimeSocketPayloadFromBinaryTradeEvent({
    eventKind: 7,
    accountLogin: 200019,
    timestampMs: Date.now(),
    channel: '',
    payload: { type: 'requote' },
    rawText: '{"type":"requote"}',
  });
  assert.equal(dealingPayload?.channel, 'dealing.200019');
});

test('confirmBrokerSignInAvailability accepts unauthenticated /broker/config omitting broker_id', async () => {
  const degraded = Response.json({ status: 'degraded' }, { status: 503 });
  const ok = await confirmBrokerSignInAvailability(
    'https://orrnn.example.com',
    degraded,
    async () => Response.json({ status: 'active', broker_name: 'Orrnn', server_name: 'RTX5-Live' }),
  );
  assert.equal(ok, true);
});

test('economicCalendar supports forceRefresh bypass and stable deterministic event IDs', async () => {
  const originalFetch = globalThis.fetch;
  clearEconomicCalendarCache();
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-a',
      accountLogin: '200019',
      apiBase: 'https://services.broker-a.com/api/v2',
      feedWsBase: 'wss://services.broker-a.com/ws/feed',
      tradeWsBase: 'wss://services.broker-a.com/ws/v2',
      feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
      servicesDomain: 'services.broker-a.com',
      configVersion: '1',
    },
    {
      accessToken: 'jwt-contract-test-token',
      refreshToken: 'refresh-contract-test',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    const items = calls === 1
      ? [{ id: 11, title: 'CPI YoY', country: 'United States', currency: 'USD', impact: 'high', forecast: '2.5%', previous: '2.4%', actual: '', event_time: Date.parse('2026-12-02T13:30:00Z'), all_day: false }]
      : [
          { id: 12, title: 'Jobless Claims', country: 'United States', currency: 'USD', impact: 'medium', forecast: '210K', previous: '215K', actual: '', event_time: Date.parse('2026-12-02T13:30:00Z'), all_day: false },
          { id: 11, title: 'CPI YoY', country: 'United States', currency: 'USD', impact: 'high', forecast: '2.5%', previous: '2.4%', actual: '2.6%', event_time: Date.parse('2026-12-02T13:30:00Z'), all_day: false },
        ];
    return Response.json({ count: items.length, from: Date.parse('2026-11-30T00:00:00Z'), to: Date.parse('2026-12-06T23:59:59.999Z'), items });
  }) as typeof fetch;

  try {
    const first = await fetchEconomicCalendarData();
    const cached = await fetchEconomicCalendarData();
    assert.equal(calls, 1, 'normal call returns cached data within TTL');
    assert.equal(cached[0].id, first[0].id);

    const refreshed = await fetchEconomicCalendarData({ forceRefresh: true });
    assert.equal(calls, 2, 'forceRefresh bypasses TTL cache');
    const cpiAfter = refreshed.find((e) => e.title === 'CPI YoY');
    assert.ok(cpiAfter);
    assert.equal(cpiAfter.id, first[0].id, 'event ID stays stable even when list order changes');
    assert.equal(cpiAfter.actual, '2.6%');
  } finally {
    clearEconomicCalendarCache();
    globalThis.fetch = originalFetch;
    clearActiveBrokerSession();
    __resetActiveBrokerSessionForTests();
    clearEconomicCalendarCache();
  }
});

test('alerts, transactions, journal query, and bug report bounds align with backend contracts', () => {
  assert.equal(mapPriceAlert({ id: 0, symbol: 'EURUSD', condition: 'above', price: 1.1 }), null);
  assert.equal(mapPriceAlert({ id: -5, symbol: 'EURUSD', condition: 'above', price: 1.1 }), null);
  const triggered = mapPriceAlert({
    id: 9,
    symbol: 'EURUSD',
    condition: 'cross',
    price: 1.12,
    triggered: true,
    triggered_at: 1_700_000_500,
    created_at: 1_700_000_000,
  });
  assert.equal(triggered?.triggered_at, 1_700_000_500);

  const correction = normalizeBalanceLedgerOperation({
    id: 'corr-1',
    type: 'correction',
    amount: -12.5,
    time: 1_700_000_100,
  });
  assert.equal(correction?.type, 'correction');
  assert.equal(correction?.amount, -12.5);

  assert.equal(BUG_REPORT_TEXT_BOUNDS.connection_state, 32);
  assert.equal(
    buildJournalQuery({ mode: 2, type: 0, from: 1_700_000_000, limit: 250 }),
    'mode=2&type=0&filter=%20&from=1700000000&limit=250',
  );
});
