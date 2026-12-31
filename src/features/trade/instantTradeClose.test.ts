// ============================================================================
// FILE: src/features/trade/instantTradeClose.test.ts
// ============================================================================
//
// Verifies 0ms instant trade-close invariants:
//   1. `runBulkClose` preserves `value` (`ClosePositionResponse`) on fulfilled items.
//   2. Swap & commission are never double-counted when computing gross profit
//      from net live P/L or reconciling broker close responses (`splitGrossTradeProfit`,
//      `extractConfirmedCloseMetrics`).
//   3. `usePositionsState.removePosition` does NOT clobber an already-recorded
//      fresh `recentlyClosedPositions` record, and closing synthesizes a matching
//      `entry_out` closing `Deal` in `recentlyClosedDeals` (cleared on rollback),
//      flushing immediately even during an active market-order burst.
//   4. `fetchAccountWithMetricsSnapshot(..., { bypassInFlight: true })` starts
//      a fresh post-close read instead of joining an older in-flight poll.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create } from 'zustand';

import { runBulkClose } from './bulkClose';
import {
  resolveClosedPositionDisplayProfit,
  resolveClosedPositionNetProfit,
  resolveDealDisplayProfit,
} from '../history/historyMoney';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../../state/activeBrokerSession';
import {
  fetchAccountSnapshotResponse,
  fetchAccountWithMetricsSnapshot,
} from '../../api/accountSnapshotRequests';
import { installBurstCoalescedSubscribe } from '../../state/storeBurstCoalescer';
import { noteMarketOrderBurstActivity } from '../../api/orders/marketOrderInFlight';
import * as positionsStateHelpers from '../../state/positionsState.helpers';
import * as positionsMapper from '../../state/positionsMapper';
import * as positionsMutationBarrier from '../../state/positionsMutationBarrier';
import * as tradingErrors from '../../api/tradingErrors';
import { extractLiveAccountMetrics } from '../../api/ws/accountSocket.helpers';
import { resolveAccountCurrencyDigits } from '../../utils/accountCurrency';
import * as livePositionMetrics from './livePositionMetrics';

function loadPositionsStateInNode() {
  const imports: Record<string, unknown> = {
    zustand: { create },
    '@react-native-async-storage/async-storage': {
      default: {
        getItem: async () => null,
        setItem: async () => undefined,
        removeItem: async () => undefined,
      },
    },
    './sessionCacheStorage': { OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX: 'openPositions' },
    '../api/account': { getAccountSummary: async () => ({}), hasRecentAccountSummarySync: () => true },
    '../api/positions': { positionsApi: { getPositions: async () => [] } },
    './providers/AppProviders': { appQueryClient: {} },
    './tradingLogin': { resolveTradingLoginString: () => '200082' },
    '../query/authenticatedQueryScope': { invalidateCurrentSessionQueryRoots: async () => undefined },
    '../api/tradingErrors': tradingErrors,
    './positionsMapper': positionsMapper,
    './positionsState.helpers': positionsStateHelpers,
    './activeBrokerSession': {
      captureActiveBrokerSession: () => null,
      getActiveBrokerSessionIdentity: () => null,
      isActiveBrokerSessionCurrent: () => true,
      subscribeActiveBrokerSession: () => () => undefined,
    },
    './positionsMutationBarrier': positionsMutationBarrier,
    './storeBurstCoalescer': { installBurstCoalescedSubscribe },
    '../utils/memoryPressure': { registerMemoryPressureListener: () => () => undefined },
  };

  const source = readFileSync(resolve(process.cwd(), 'src/state/positionsState.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const exportsObj: Record<string, any> = {};
  runInNewContext(transpiled, {
    exports: exportsObj,
    module: { exports: exportsObj },
    process,
    setTimeout,
    clearTimeout,
    console,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(imports, id)) {
        return imports[id];
      }
      throw new Error(`Unexpected import in positionsState VM: ${id}`);
    },
  });

  return exportsObj as {
    usePositionsState: any;
    flushPositionsSubscribersNow: () => void;
  };
}

function loadClosePositionFlowHelpersInNode() {
  const imports: Record<string, unknown> = {
    'react-native': { Alert: { alert: () => undefined }, unstable_batchedUpdates: (fn: () => void) => fn() },
    '../../api/positions': { positionsApi: { closePosition: async () => ({}) } },
    '../../api/brokerApi': { StaleBrokerSessionError: class StaleBrokerSessionError extends Error {} },
    '../../api/tradingErrors': tradingErrors,
    '../../state/providers/AppProviders': { appQueryClient: { getQueryData: () => undefined, setQueryData: () => undefined } },
    '../../state/liveAccountState': {
      clearOptimisticCloseShield: () => undefined,
      hasActiveOptimisticCloseShield: () => false,
      markOptimisticCloseConfirmed: () => undefined,
      useLiveAccountState: { getState: () => ({ balance: 10000, margin: 0, floating: 0, equity: 10000, margin_free: 10000, margin_level: 0, leverage: 100, metricFlags: { balance: true, margin_level: false }, applyOptimisticCloseBalanceDelta: () => undefined }) },
    },
    '../../state/positionsState': { usePositionsState: { getState: () => ({ positions: [] }) } },
    '../../state/tradingState': { useTradingState: { getState: () => ({ account: null, setAccount: () => undefined }) } },
    '../../state/positionsMapper': positionsMapper,
    '../../api/account': { getAccountSummaryWithMetrics: async () => ({}) },
    '../../api/ws/accountSocket.helpers': { extractLiveAccountMetrics },
    '../../query/account': { getAccountSummaryQueryKey: (ns: string, login: string) => ['accountSummary', ns, login] },
    '../../utils/accountCurrency': { resolveAccountCurrencyDigits },
    '../../market/quoteIntegrity': {
      quoteActionBlockMessage: () => '',
      recordBlockedPriceAction: () => undefined,
      resolveSessionQuoteActionAvailability: () => ({ allowed: true }),
    },
    '../../state/activeBrokerSession': {
      captureActiveBrokerSession: () => null,
      captureActiveBrokerSessionProvenance: () => null,
      getActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '200082' } }),
      isActiveBrokerSessionCurrent: () => true,
      isActiveBrokerSessionProvenanceCurrent: () => true,
    },
    '../../query/authenticatedQueryScope': { invalidateSessionQueryRoots: async () => undefined },
    '../../query/websocket': { getLatestLiveSymbolQuotes: () => ({}) },
    '../../hooks/useInvestorReadOnlySession': { blockInvestorTradeAction: () => false },
    '../bar-replay/liveOrderGuard': { assertLiveOrdersAllowed: () => undefined, isLiveTradingBlockedByReplay: () => false, REPLAY_TRADING_DISABLED_TOOLTIP: '' },
    './tradeAuthPrompt': { requestOrrnnDemoTradeAuth: () => false },
    '../../state/positionsMutationBarrier': positionsMutationBarrier,
    './bulkClose': {
      claimCloseTickets: (tickets: readonly string[]) => tickets,
      releaseCloseTickets: () => undefined,
      isPendingCloseError: () => false,
      resolveBulkCloseFeedback: () => null,
      runBulkClose,
    },
    './livePositionMetrics': livePositionMetrics,
    './tradeFlow': { bulkModeLabel: () => '', filterPositionsForBulk: () => [] },
  };

  const source = readFileSync(resolve(process.cwd(), 'src/features/trade/closePositionFlow.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const exportsObj: Record<string, any> = {};
  runInNewContext(transpiled, {
    exports: exportsObj,
    module: { exports: exportsObj },
    setTimeout,
    clearTimeout,
    console,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(imports, id)) {
        return imports[id];
      }
      throw new Error(`Unexpected import in closePositionFlow VM: ${id}`);
    },
  });

  return exportsObj as {
    splitGrossTradeProfit: (pos: { swap: number; commission?: number }, netPnl: number) => {
      grossProfit: number | undefined;
      swap: number;
      commission: number;
    };
    extractConfirmedCloseMetrics: (snapshot: any, response: any, fallbackClosePrice: number | undefined) => {
      closePrice: number | undefined;
      grossProfit: number | undefined;
      swap: number;
      commission: number;
      fee: number;
      settledNetPnl: number | undefined;
      closeTimeSeconds: number | undefined;
      dealTicket: number | string | undefined;
      orderTicket: number | string | undefined;
    };
  };
}

test('runBulkClose preserves broker ClosePositionResponse values on fulfilled items', async () => {
  const summary = await runBulkClose(
    [{ id: '101' }, { id: '102' }],
    async (item) => ({
      ticket: Number(item.id),
      price_close: item.id === '101' ? 1.1234 : 1.1255,
      profit: item.id === '101' ? 12.5 : -4.25,
      swap: -0.5,
      commission: -0.7,
      fee: -0.1,
      deal_ticket: `D-${item.id}`,
      time: 1_780_000_000,
    }),
  );

  assert.equal(summary.failed, 0);
  assert.equal(summary.results[0].status, 'fulfilled');
  assert.equal(summary.results[1].status, 'fulfilled');
  if (summary.results[0].status === 'fulfilled') {
    assert.equal(summary.results[0].value.price_close, 1.1234);
    assert.equal(summary.results[0].value.profit, 12.5);
    assert.equal(summary.results[0].value.commission, -0.7);
  }
  if (summary.results[1].status === 'fulfilled') {
    assert.equal(summary.results[1].value.price_close, 1.1255);
    assert.equal(summary.results[1].value.profit, -4.25);
  }
});

test('splitGrossTradeProfit and extractConfirmedCloseMetrics never double-count swap, commission, or fee', () => {
  const { splitGrossTradeProfit, extractConfirmedCloseMetrics } = loadClosePositionFlowHelpersInNode();

  const snapshot = {
    id: '555001',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.5,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 47.0,
    swap: -2.0,
    commission: -1.0,
    openTime: '2026-08-01T10:00:00.000Z',
  };

  // Live net P/L of +47.00 with swap -2.00 and commission -1.00 implies gross trade profit +50.00.
  const split = splitGrossTradeProfit(snapshot, 47.0);
  assert.equal(split.grossProfit, 50.0);
  assert.equal(split.swap, -2.0);
  assert.equal(split.commission, -1.0);

  // Broker response honors explicit response swap, commission, and fee.
  const confirmed = extractConfirmedCloseMetrics(
    snapshot,
    {
      price_close: 1.1011,
      profit: 51.0,
      swap: -2.1,
      commission: -1.2,
      fee: -0.3,
      deal_ticket: 888999,
      order_ticket: 777888,
      time: 1_780_000_123,
    },
    1.101,
  );
  assert.equal(confirmed.closePrice, 1.1011);
  assert.equal(confirmed.grossProfit, 51.0);
  assert.equal(confirmed.swap, -2.1);
  assert.equal(confirmed.commission, -1.2);
  assert.equal(confirmed.fee, -0.3);
  assert.equal(Number(confirmed.settledNetPnl?.toFixed(2)), 47.4);
  assert.equal(confirmed.dealTicket, 888999);
  assert.equal(confirmed.orderTicket, 777888);

  // When the broker close response omits exit commission (or returns 0 on entry-only commission
  // accounts), `settledNetPnl` must NOT fall back to `snapshot.commission` (entry commission was
  // already debited from settled balance when the trade opened).
  const entryOnlyConfirmed = extractConfirmedCloseMetrics(
    snapshot,
    {
      price_close: 1.101,
      profit: 50.0,
      commission: 0,
    },
    1.101,
  );
  assert.equal(Number(entryOnlyConfirmed.settledNetPnl?.toFixed(2)), 48.0);

  const omittedCommissionConfirmed = extractConfirmedCloseMetrics(
    snapshot,
    {
      price_close: 1.101,
      profit: 50.0,
    },
    1.101,
  );
  assert.equal(Number(omittedCommissionConfirmed.settledNetPnl?.toFixed(2)), 48.0);
});

test('positionsState preserves fresh closed-position details across removePosition, synthesizes 0ms closing deals, and flushes through active burst', () => {
  const { usePositionsState } = loadPositionsStateInNode();
  usePositionsState.getState().clearPositions();
  const openPos = {
    id: '777001',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.25,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 23.0, // stale net pnl
    swap: -1.25,
    commission: -0.75,
    openTime: '2026-08-01T10:00:00.000Z',
    sl: 0,
    tp: 0,
  };

  usePositionsState.getState().setPositions([openPos]);

  const seenCounts: number[] = [];
  const unsubscribe = usePositionsState.subscribe((state: any) => {
    seenCounts.push(state.positions.length);
  });

  try {
    // Activate a burst window to verify close flushes subscribers at 0ms without burst delay.
    noteMarketOrderBurstActivity(150);

    // Live net P/L = +28.00 => gross +30.00, swap -1.25, commission -0.75.
    const liveNetPnl = 28.0;
    const grossProfit = liveNetPnl - openPos.swap - openPos.commission;
    usePositionsState.getState().recordClosedPosition(openPos, {
      closePrice: 1.1012,
      profit: grossProfit,
      swap: openPos.swap,
      commission: openPos.commission,
      accountLogin: '200082',
    });

    // `beginOptimisticClose` calls `removePosition`, which must NOT clobber the fresh entry above.
    usePositionsState.getState().beginOptimisticClose(openPos.id);

    const afterClose = usePositionsState.getState();
    assert.equal(afterClose.positions.length, 0);
    assert.equal(seenCounts[seenCounts.length - 1], 0, 'subscriber must see 0 open positions immediately at 0ms');
    assert.equal(afterClose.recentlyClosedPositions.length, 1);
    assert.equal(afterClose.recentlyClosedDeals.length, 1);

    const closedPos = afterClose.recentlyClosedPositions[0];
    assert.equal(closedPos.price_close, 1.1012);
    assert.equal(closedPos.profit, 30.0);
    assert.equal(closedPos.swap, -1.25);
    assert.equal(closedPos.commission, -0.75);
    assert.equal(resolveClosedPositionNetProfit(closedPos), 28.0);

    const closedDeal = afterClose.recentlyClosedDeals[0];
    assert.equal(closedDeal.entry, 'entry_out');
    assert.equal(closedDeal.action, 'deal_sell');
    assert.equal(closedDeal.position_ticket, 777001);
    assert.equal(closedDeal.price, 1.1012);
    assert.equal(closedDeal.profit, 30.0);
    assert.equal(closedDeal.swap, -1.25);
    assert.equal(closedDeal.commission, -0.75);

    // Rolling back removes BOTH recentlyClosedPositions and recentlyClosedDeals and restores the open row.
    usePositionsState.getState().rollbackOptimisticClose(openPos);
    const afterRollback = usePositionsState.getState();
    assert.equal(afterRollback.positions.length, 1);
    assert.equal(afterRollback.recentlyClosedPositions.length, 0);
    assert.equal(afterRollback.recentlyClosedDeals.length, 0);

    // Batch optimistic close records both closed positions and `entry_out` deals atomically.
    usePositionsState.getState().beginOptimisticCloseBatch([
      {
        position: { ...openPos, id: '777002', side: 'sell' },
        details: {
          closePrice: 1.099,
          profit: 25.0,
          swap: -0.5,
          commission: -0.5,
          accountLogin: '200082',
        },
      },
    ]);
    const afterBatch = usePositionsState.getState();
    assert.equal(afterBatch.recentlyClosedDeals.length, 1);
    assert.equal(afterBatch.recentlyClosedDeals[0].action, 'deal_buy');
    assert.equal(afterBatch.recentlyClosedDeals[0].entry, 'entry_out');
    assert.equal(afterBatch.recentlyClosedDeals[0].position_ticket, 777002);
  } finally {
    unsubscribe();
    usePositionsState.getState().clearPositions();
  }
});

test('fetchAccountWithMetricsSnapshot with bypassInFlight starts a fresh read instead of joining an older pre-close poll', async () => {
  const originalFetch = globalThis.fetch;
  __resetActiveBrokerSessionForTests();
  try {
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-bypass',
        accountLogin: '55001',
        apiBase: 'https://services.broker-bypass.com/api/v2',
        feedWsBase: 'wss://services.broker-bypass.com/ws/feed',
        tradeWsBase: 'wss://services.broker-bypass.com/ws/v2',
        feedStatusUrl: 'https://services.broker-bypass.com/ws/feed/status',
        servicesDomain: 'services.broker-bypass.com',
        configVersion: 'cfg-1',
      },
      { accessToken: 'access-bypass', refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' },
    );

    let resolvePreClose!: (response: Response) => void;
    const preClosePromise = new Promise<Response>((resolve) => { resolvePreClose = resolve; });
    let accountCalls = 0;

    globalThis.fetch = (async (url) => {
      const urlStr = String(url);
      if (urlStr.endsWith('/account/55001')) {
        accountCalls += 1;
        if (accountCalls === 1) {
          return preClosePromise;
        }
        return new Response(JSON.stringify({ login: 55001, balance: 10500, equity: 10500 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ login: 55001, balance: 10500, equity: 10500, used_margin: 0 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    // Pre-close poll starts and stays in flight.
    const preCloseRead = fetchAccountSnapshotResponse('55001');

    // Post-close authoritative sync bypasses the in-flight pre-close poll and gets fresh 10500 immediately.
    const postCloseRead = await fetchAccountWithMetricsSnapshot('55001', { bypassInFlight: true });
    assert.equal((postCloseRead.data as { balance: number }).balance, 10500);
    assert.equal(accountCalls, 2);

    // Pre-close poll resolves later with stale 10000 without affecting postCloseRead.
    resolvePreClose(new Response(JSON.stringify({ login: 55001, balance: 10000 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    const staleResult = await preCloseRead;
    assert.equal((staleResult.data as { balance: number }).balance, 10000);
  } finally {
    globalThis.fetch = originalFetch;
    __resetActiveBrokerSessionForTests();
  }
});

test('closePositionImmediately uses freshest store position and excludes already-debited entry commission so ACK produces zero balance jump', async () => {
  const balanceDeltas: number[] = [];
  const confirmedShieldCalls: Array<{ ids: unknown[]; opts: unknown }> = [];
  let resolveClose!: (resp: Record<string, unknown>) => void;
  const closePromise = new Promise<Record<string, unknown>>((resolve) => { resolveClose = resolve; });

  const staleRowItem = {
    id: '888001',
    symbol: 'USDJPY',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 150.0,
    currentPrice: 150.0, // stale FlatList prop (uncalibrated)
    pnl: 0,
    swap: -2.0,
    commission: -7.0,
    openTime: '2026-08-01T10:00:00.000Z',
  };
  const liveStorePosition = {
    ...staleRowItem,
    currentPrice: 151.0, // broker-calibrated snapshot
    pnl: 57.67, // gross +66.67 + swap -2.00 + entry commission -7.00
    margin: 100,
  };
  let openPositions = [liveStorePosition];

  const imports: Record<string, unknown> = {
    'react-native': { Alert: { alert: () => undefined }, unstable_batchedUpdates: (fn: () => void) => fn() },
    '../../api/positions': { positionsApi: { closePosition: () => closePromise } },
    '../../api/brokerApi': { StaleBrokerSessionError: class StaleBrokerSessionError extends Error {} },
    '../../api/tradingErrors': tradingErrors,
    '../../state/providers/AppProviders': { appQueryClient: { getQueryData: () => undefined, setQueryData: () => undefined } },
    '../../state/liveAccountState': {
      clearOptimisticCloseShield: () => undefined,
      hasActiveOptimisticCloseShield: () => false,
      markOptimisticCloseConfirmed: (ids: unknown[], opts: unknown) => {
        confirmedShieldCalls.push({ ids, opts });
      },
      useLiveAccountState: {
        getState: () => ({
          balance: 10000,
          margin: 100,
          floating: 57.67,
          equity: 10064.67,
          margin_free: 9964.67,
          margin_level: 10064.67,
          leverage: 100,
          metricFlags: { balance: true, margin_level: true },
          applyOptimisticCloseBalanceDelta: (delta: number) => {
            balanceDeltas.push(Math.round(delta * 100) / 100);
          },
        }),
      },
    },
    '../../state/positionsState': {
      usePositionsState: {
        getState: () => ({
          positions: openPositions,
          positionSnapshots: {},
          recordClosedPosition: () => undefined,
          beginOptimisticClose: (id: string) => {
            openPositions = openPositions.filter((p) => String(p.id) !== String(id));
          },
          finishOptimisticClose: (id: string) => {
            openPositions = openPositions.filter((p) => String(p.id) !== String(id));
          },
          refreshPositions: async () => undefined,
        }),
      },
    },
    '../../state/tradingState': { useTradingState: { getState: () => ({ account: null, setAccount: () => undefined }) } },
    '../../state/positionsMapper': positionsMapper,
    '../../api/account': { getAccountSummaryWithMetrics: async () => ({ balance: 10064.67, equity: 10064.67, margin: 0, freeMargin: 10064.67, profit: 0, marginLevel: 0, credit: 0, totalSwap: 0, leverage: 100, currency: 'USD', staleMetrics: [] }) },
    '../../api/ws/accountSocket.helpers': { extractLiveAccountMetrics },
    '../../query/account': { getAccountSummaryQueryKey: (ns: string, login: string) => ['accountSummary', ns, login] },
    '../../utils/accountCurrency': { resolveAccountCurrencyDigits },
    '../../market/quoteIntegrity': {
      quoteActionBlockMessage: () => '',
      recordBlockedPriceAction: () => undefined,
      resolveSessionQuoteActionAvailability: () => ({ allowed: true }),
    },
    '../../state/activeBrokerSession': {
      captureActiveBrokerSession: () => ({ credentials: { accessToken: 'tok' }, session: { accountLogin: '200082' } }),
      captureActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '200082' } }),
      getActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '200082' } }),
      isActiveBrokerSessionCurrent: () => true,
      isActiveBrokerSessionProvenanceCurrent: () => true,
    },
    '../../query/authenticatedQueryScope': { invalidateSessionQueryRoots: async () => undefined },
    '../../query/websocket': {
      getLatestLiveSymbolQuotes: () => ({
        USDJPY: { bid: 151.0, ask: 151.02, lastReceivedAt: Date.now() },
      }),
    },
    '../../hooks/useInvestorReadOnlySession': { blockInvestorTradeAction: () => false },
    '../bar-replay/liveOrderGuard': { assertLiveOrdersAllowed: () => undefined, isLiveTradingBlockedByReplay: () => false, REPLAY_TRADING_DISABLED_TOOLTIP: '' },
    './tradeAuthPrompt': { requestOrrnnDemoTradeAuth: () => false },
    '../../state/positionsMutationBarrier': positionsMutationBarrier,
    './bulkClose': {
      claimCloseTickets: (tickets: readonly string[]) => tickets,
      releaseCloseTickets: () => undefined,
      isPendingCloseError: () => false,
      resolveBulkCloseFeedback: () => null,
      runBulkClose,
    },
    './livePositionMetrics': livePositionMetrics,
    './tradeFlow': { bulkModeLabel: () => '', filterPositionsForBulk: () => [] },
  };

  const source = readFileSync(resolve(process.cwd(), 'src/features/trade/closePositionFlow.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exportsObj: Record<string, any> = {};
  runInNewContext(transpiled, {
    exports: exportsObj,
    module: { exports: exportsObj },
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    console,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(imports, id)) return imports[id];
      throw new Error(`Unexpected import: ${id}`);
    },
  });

  // Trigger close with the STALE FlatList item; flow must resolve liveStorePosition and apply +64.67 (gross 66.67 + swap -2.00, NOT double-deducting -7.00 entry comm).
  exportsObj.closePositionImmediately(staleRowItem, {
    quote: { bid: 151.0, ask: 151.02, lastReceivedAt: Date.now() - 100 },
    resolvedLogin: '200082',
  });
  assert.deepEqual(balanceDeltas, [64.67]);

  // Broker ACK confirms gross profit 66.67 with exit commission 0 -> reconciliation delta is 0 (no second jump!).
  resolveClose({ profit: 66.67, commission: 0, price_close: 151.0 });
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(balanceDeltas, [64.67], 'exact 0ms estimate must not produce a second balance jump on ACK');
  assert.deepEqual(
    JSON.parse(JSON.stringify(confirmedShieldCalls)),
    [{ ids: ['888001'], opts: { expectedFlat: true } }],
  );
});

test('closePositionFlow never hardcodes leverage/USD/2-decimals and applies authoritative close-response metrics directly', () => {
  const appliedSnapshots: Array<{ data: unknown; opts: unknown }> = [];
  const clearedShields: unknown[][] = [];
  let currentLiveState: Record<string, unknown> = {
    balance: 1_000_000,
    margin: 0,
    floating: 0,
    equity: 1_000_000,
    margin_free: 1_000_000,
    margin_level: 0,
    leverage: undefined,
    currency: 'JPY',
    currency_digits: 0,
    metricFlags: { balance: true, margin_level: false },
    applyOptimisticCloseBalanceDelta: () => undefined,
    applyMetricsSnapshot: (data: unknown, opts: unknown) => {
      appliedSnapshots.push({ data, opts });
    },
  };
  let tradingAccount: Record<string, unknown> | null = null;
  let cachedSummary: Record<string, unknown> | undefined = undefined;

  const imports: Record<string, unknown> = {
    'react-native': { Alert: { alert: () => undefined }, unstable_batchedUpdates: (fn: () => void) => fn() },
    '../../api/positions': { positionsApi: { closePosition: async () => ({}) } },
    '../../api/brokerApi': { StaleBrokerSessionError: class StaleBrokerSessionError extends Error {} },
    '../../api/tradingErrors': tradingErrors,
    '../../state/providers/AppProviders': {
      appQueryClient: {
        getQueryData: () => cachedSummary,
        setQueryData: (_key: unknown, next: Record<string, unknown>) => {
          cachedSummary = next;
        },
      },
    },
    '../../state/liveAccountState': {
      clearOptimisticCloseShield: (ids: unknown[]) => clearedShields.push(ids),
      hasActiveOptimisticCloseShield: () => false,
      markOptimisticCloseConfirmed: () => undefined,
      useLiveAccountState: { getState: () => currentLiveState },
    },
    '../../state/positionsState': { usePositionsState: { getState: () => ({ positions: [] }) } },
    '../../state/tradingState': {
      useTradingState: {
        getState: () => ({
          account: tradingAccount,
          setAccount: (next: Record<string, unknown>) => {
            tradingAccount = next;
          },
        }),
      },
    },
    '../../state/positionsMapper': positionsMapper,
    '../../api/account': { getAccountSummaryWithMetrics: async () => ({}) },
    '../../api/ws/accountSocket.helpers': { extractLiveAccountMetrics },
    '../../query/account': { getAccountSummaryQueryKey: (ns: string, login: string) => ['accountSummary', ns, login] },
    '../../utils/accountCurrency': { resolveAccountCurrencyDigits },
    '../../market/quoteIntegrity': {
      quoteActionBlockMessage: () => '',
      recordBlockedPriceAction: () => undefined,
      resolveSessionQuoteActionAvailability: () => ({ allowed: true }),
    },
    '../../state/activeBrokerSession': {
      captureActiveBrokerSession: () => null,
      captureActiveBrokerSessionProvenance: () => null,
      getActiveBrokerSessionProvenance: () => ({ cacheNamespace: 'ns', identity: { accountLogin: '200082' } }),
      isActiveBrokerSessionCurrent: () => true,
      isActiveBrokerSessionProvenanceCurrent: () => true,
    },
    '../../query/authenticatedQueryScope': { invalidateSessionQueryRoots: async () => undefined },
    '../../query/websocket': { getLatestLiveSymbolQuotes: () => ({}) },
    '../../hooks/useInvestorReadOnlySession': { blockInvestorTradeAction: () => false },
    '../bar-replay/liveOrderGuard': { assertLiveOrdersAllowed: () => undefined, isLiveTradingBlockedByReplay: () => false, REPLAY_TRADING_DISABLED_TOOLTIP: '' },
    './tradeAuthPrompt': { requestOrrnnDemoTradeAuth: () => false },
    '../../state/positionsMutationBarrier': positionsMutationBarrier,
    './bulkClose': {
      claimCloseTickets: (tickets: readonly string[]) => tickets,
      releaseCloseTickets: () => undefined,
      isPendingCloseError: () => false,
      resolveBulkCloseFeedback: () => null,
      runBulkClose,
    },
    './livePositionMetrics': livePositionMetrics,
    './tradeFlow': { bulkModeLabel: () => '', filterPositionsForBulk: () => [] },
  };

  const source = readFileSync(resolve(process.cwd(), 'src/features/trade/closePositionFlow.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exportsObj: Record<string, any> = {};
  runInNewContext(transpiled, {
    exports: exportsObj,
    module: { exports: exportsObj },
    process,
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    console,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(imports, id)) return imports[id];
      throw new Error(`Unexpected import: ${id}`);
    },
  });

  // 1. Missing backend leverage must resolve to `undefined` (never a hardcoded `100`).
  assert.equal(exportsObj.resolveCurrentAccountLeverage('ns', '200082'), undefined);

  // 2. Reconciliation threshold adapts to currency digits: JPY (0) -> 0.5, KWD (3) -> 0.0005.
  assert.equal(exportsObj.resolveActiveCloseReconciliationThreshold('ns', '200082'), 0.5);
  currentLiveState = { ...currentLiveState, currency: 'KWD', currency_digits: undefined };
  assert.equal(exportsObj.resolveActiveCloseReconciliationThreshold('ns', '200082'), 0.0005);

  // 3. Responses without account metrics return false; responses carrying authoritative metrics apply directly.
  assert.equal(
    exportsObj.applyAuthoritativeCloseResponseMetrics({ profit: 50, price_close: 1.1 }, { ticketIds: ['77'] }),
    false,
  );
  assert.equal(appliedSnapshots.length, 0);

  cachedSummary = {
    balance: 10000,
    credit: 0,
    profit: 50,
    equity: 10050,
    margin: 200,
    freeMargin: 9850,
    marginLevel: 5025,
    totalSwap: 0,
    leverage: 200,
    currency: 'EUR',
    currencyDigits: 2,
    staleMetrics: [],
  };
  const applied = exportsObj.applyAuthoritativeCloseResponseMetrics(
    {
      balance: 10050.25,
      equity: 10050.25,
      used_margin: 0,
      free_margin: 10050.25,
      margin_level: 0,
      floating_pnl: 0,
      currency: 'EUR',
    },
    { cacheNamespace: 'ns', accountLogin: '200082', ticketIds: ['77'] },
  );
  assert.equal(applied, true);
  assert.equal(appliedSnapshots.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(appliedSnapshots[0].opts)), { forceAuthoritative: true });
  assert.equal((tradingAccount as Record<string, unknown> | null)?.balance, 10050.25);
  assert.equal((cachedSummary as Record<string, unknown> | undefined)?.balance, 10050.25);
  assert.deepEqual(JSON.parse(JSON.stringify(clearedShields)), [['77']]);
});

test('closing a profitable trade never turns into a loss in History across explicit close, entry-only commission, and synthesized disappearances', () => {
  const { extractConfirmedCloseMetrics } = loadClosePositionFlowHelpersInNode();
  const { usePositionsState } = loadPositionsStateInNode();
  usePositionsState.getState().clearPositions();

  // Case 1: Commission account — open trade displays +3.00 profit (`gross +3.50 + swap -0.50`),
  // while `position.pnl` stores net `-4.00` (`3.50 - 0.50 - 7.00` entry commission).
  const openCommissionPos = {
    id: '888001',
    symbol: 'XAUUSD',
    side: 'buy' as const,
    volume: 1.0,
    openPrice: 2650.0,
    currentPrice: 2650.035,
    pnl: -4.0,
    swap: -0.5,
    commission: -7.0,
    openTime: '2026-08-01T10:00:00.000Z',
    sl: 0,
    tp: 0,
  };

  assert.equal(
    Number(livePositionMetrics.resolveLivePositionEquityPnl(openCommissionPos).toFixed(2)),
    3.0,
    'open position displays +3.00 profit before close',
  );

  // Entry-only close response (`commission: 0`): keeps `settledNetPnl: +3.00` (no double deduction)
  // and retains `-7.00` entry commission on the History record (no 0.00 -> -7.00 flash).
  const confirmed = extractConfirmedCloseMetrics(
    openCommissionPos,
    { price_close: 2650.035, profit: 3.5, swap: -0.5, commission: 0 },
    2650.035,
  );
  assert.equal(Number(confirmed.settledNetPnl?.toFixed(2)), 3.0);
  assert.equal(confirmed.commission, -7.0);

  usePositionsState.getState().setPositions([openCommissionPos]);
  usePositionsState.getState().recordClosedPosition(openCommissionPos, {
    closePrice: confirmed.closePrice,
    profit: confirmed.grossProfit,
    swap: confirmed.swap,
    commission: confirmed.commission,
    fee: confirmed.fee,
    accountLogin: '200082',
  });
  usePositionsState.getState().finishOptimisticClose(openCommissionPos.id);

  const explicitClosedPos = usePositionsState.getState().recentlyClosedPositions[0];
  const explicitClosedDeal = usePositionsState.getState().recentlyClosedDeals[0];
  assert.equal(Number(resolveClosedPositionDisplayProfit(explicitClosedPos).toFixed(2)), 3.0);
  assert.equal(Number(resolveDealDisplayProfit(explicitClosedDeal)!.toFixed(2)), 3.0);
  assert.equal(Number(resolveClosedPositionNetProfit(explicitClosedPos).toFixed(2)), -4.0);

  // Case 2: Synthesized close fallback without explicit `details.profit` (e.g. TP hit / remote
  // close / CloseBy reconciled via `finishOptimisticClose` or `applyPositionsSnapshot`). Must
  // strip stored `swap` and `commission` from `position.pnl` instead of double-subtracting them.
  usePositionsState.getState().clearPositions();
  const tpHitPos = { ...openCommissionPos, id: '888002' };
  usePositionsState.getState().setPositions([tpHitPos]);
  usePositionsState.getState().finishOptimisticClose(tpHitPos.id);

  const synthClosedPos = usePositionsState.getState().recentlyClosedPositions[0];
  const synthClosedDeal = usePositionsState.getState().recentlyClosedDeals[0];
  assert.equal(Number(synthClosedPos.profit.toFixed(2)), 3.5);
  assert.equal(synthClosedPos.swap, -0.5);
  assert.equal(synthClosedPos.commission, -7.0);
  assert.equal(Number(resolveClosedPositionDisplayProfit(synthClosedPos).toFixed(2)), 3.0);
  assert.equal(Number(resolveDealDisplayProfit(synthClosedDeal)!.toFixed(2)), 3.0);
  assert.equal(Number(resolveClosedPositionNetProfit(synthClosedPos).toFixed(2)), -4.0);

  // Case 3: Zero-commission account with overnight swap (`gross +5.00, swap -3.00 -> pnl +2.00`).
  // Fallback synthesis on snapshot disappearance must recover `profit: +5.00, swap: -3.00` so
  // History shows +2.00 profit, NOT double-subtracted -1.00 loss!
  usePositionsState.getState().clearPositions();
  const swapProfitPos = {
    id: '888003',
    symbol: 'EURUSD',
    side: 'sell' as const,
    volume: 0.1,
    openPrice: 1.105,
    currentPrice: 1.1045,
    pnl: 2.0,
    swap: -3.0,
    commission: 0,
    openTime: '2026-08-01T10:00:00.000Z',
    sl: 0,
    tp: 0,
  };
  usePositionsState.getState().setPositions([swapProfitPos]);
  usePositionsState.getState().applyPositionsSnapshot([], '200082');

  const swapClosedPos = usePositionsState.getState().recentlyClosedPositions[0];
  assert.equal(Number(swapClosedPos.profit.toFixed(2)), 5.0);
  assert.equal(Number(resolveClosedPositionDisplayProfit(swapClosedPos).toFixed(2)), 2.0);
  assert.equal(Number(resolveClosedPositionNetProfit(swapClosedPos).toFixed(2)), 2.0);

  // Case 4: Positive gateway `+fee` on close response normalizes to `-fee` so it subtracts from settled balance.
  const positiveFeeConfirmed = extractConfirmedCloseMetrics(
    openCommissionPos,
    { price_close: 2650.035, profit: 3.5, swap: -0.5, commission: 0, fee: 1.5 },
    2650.035,
  );
  assert.equal(positiveFeeConfirmed.fee, -1.5);
  assert.equal(Number(positiveFeeConfirmed.settledNetPnl?.toFixed(2)), 1.5);
});
