// =============================================================================
// FILE: tests/memory/trade-lifecycle-ram.test.ts
//
// WHAT THIS FILE DOES (in simple words):
// Regression tests for the RAM used by one full trade lifecycle: opening many
// positions, closing them all in one bulk action, and the memory cleanup that
// runs right after the close. A long session with hundreds of trades used to
// keep growing copies of the same positions, deals and chart arrows. Each test
// below proves one of the bounds that stop that growth:
//
//   1. The positions store caps its session memory (known-open and recently
//      closed lists) and trims harder on a post-close memory signal.
//   2. Position "signatures" (short change-detection hashes) stay short and
//      ignore price/PnL-only ticks, so hundreds of positions do not rebuild
//      big strings on every tick.
//   3. The memory-pressure bus coalesces duplicate post-close trims.
//   4. History loaders, deal merges and chart history overlays all stop at
//      fixed maximum counts instead of growing with the account.
//   5. The binary stream buffer shrinks back after a burst drains, keeping
//      only the unfinished trailing frame.
//   6. The chart WebView patches live trade labels in place (no copying) and
//      removes closed-trade lines/connectors from its maps.
//   7. The UI wiring contracts: lazy row overlays, small list windows, and
//      post-close cleanup dispatches in the providers and history screen.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { create } from 'zustand';

import { ACCOUNT_DEALS_MAX_PAGES, type Deal } from '../../src/api/deals';
import {
  POSITION_HISTORY_MAX_RECORDS,
  getPositionHistory,
} from '../../src/api/positions/closedHistory';
import type { ClosedPosition } from '../../src/api/positions/types';
import {
  createBinaryStreamAccumulator,
  parseBinaryStreamTradeEvents,
} from '../../src/api/ws/binaryTradeEvents';
import {
  MAX_CHART_MERGED_DEALS,
  mergeChartDealHistory,
} from '../../src/query/chartDealRefresh';
import {
  dispatchMemoryPressureTrim,
  registerMemoryPressureListener,
  __resetMemoryPressureForTests,
} from '../../src/utils/memoryPressure';
import {
  __resetDevicePerformanceTierForTests,
  getMemoryBudgetScale,
  shouldConserveDeviceMemory,
} from '../../src/utils/devicePerformanceTier';
import {
  buildOpenPositionsCacheSignature,
} from '../../src/state/positionsState.helpers';
import { buildChartPositionStructuralSignature } from '../../src/features/chart/chartRenderIsolation';
import {
  createChartTradeOpeningRetentionState,
  pruneChartTradeOpenings,
  retainChartTradeOpenings,
} from '../../src/features/chart/chartTradeOpeningRetention';
import {
  MAX_CHART_TRADE_HISTORY_MARKERS,
  MAX_CHART_TRADE_HISTORY_SEGMENTS,
  buildChartTradeHistoryOverlay,
} from '../../src/features/chart/chartOverlays/tradeHistory';
import { CH_HTML } from '../../src/features/chart/rendering/ChartWebViewHtml';
import { installBurstCoalescedSubscribe } from '../../src/state/storeBurstCoalescer';
import * as positionsStateHelpers from '../../src/state/positionsState.helpers';
import * as positionsMapper from '../../src/state/positionsMapper';
import * as positionsMutationBarrier from '../../src/state/positionsMutationBarrier';
import * as tradingErrors from '../../src/api/tradingErrors';

// Reads one source file as text (used only by the source-contract test 7).
const readSource = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Builds one sample open position. The ticket is numeric text so the store can
// synthesize closed records/deals from it, exactly like a broker ticket.
const samplePosition = (index: number, overrides: Record<string, unknown> = {}): any => ({
  id: String(900_000 + index),
  symbol: 'EURUSD',
  side: 'buy',
  volume: 0.1,
  openPrice: 1.1,
  currentPrice: 1.101,
  pnl: 1 + index,
  swap: -0.1,
  commission: -0.1,
  openTime: '2026-08-01T10:00:00.000Z',
  sl: 1.09,
  tp: 1.11,
  pnlReported: 1 + index,
  ...overrides,
});

// Loads `positionsState.ts` in a Node VM, mirroring
// `src/features/trade/instantTradeClose.test.ts`, except that the memory
// pressure listener registered by the module is captured so test 1 can fire
// the real post-close `'tradeClose'` trim handler directly.
function loadPositionsStateInNode() {
  let capturedListener: ((reason: string) => void) | null = null;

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
    '../utils/memoryPressure': {
      registerMemoryPressureListener: (listener: (reason: string) => void) => {
        capturedListener = listener;
        return () => undefined;
      },
    },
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

  return {
    usePositionsState: exportsObj.usePositionsState as any,
    getCapturedListener: () => capturedListener,
  };
}

// ---------------------------------------------------------------------------
// 1. positionsState: open 200 -> bulk close -> batch record -> tradeClose trim
// ---------------------------------------------------------------------------
test('1. positionsState caps session memory across open, bulk close, batch record and tradeClose trim', () => {
  const { usePositionsState, getCapturedListener } = loadPositionsStateInNode();
  const trimListener = getCapturedListener();
  assert.equal(typeof trimListener, 'function', 'positionsState must register a memory-pressure listener');

  try {
    usePositionsState.getState().clearPositions();

    const positions = Array.from({ length: 200 }, (_, i) => samplePosition(i));
    usePositionsState.getState().setPositions(positions);

    let state = usePositionsState.getState();
    assert.equal(state.positions.length, 200);
    assert.ok(
      state.knownOpenPositions.length <= 150,
      `knownOpenPositions must cap at 150, got ${state.knownOpenPositions.length}`,
    );

    const closeEntries = (profitBase: number) =>
      positions.map((position: any, i: number) => ({
        position,
        details: {
          closePrice: 1.102,
          profit: profitBase + i,
          swap: -0.1,
          commission: -0.1,
          accountLogin: '200082',
        },
      }));

    usePositionsState.getState().beginOptimisticCloseBatch(closeEntries(10));

    state = usePositionsState.getState();
    assert.equal(state.positions.length, 0, 'bulk close must clear every open position');
    assert.equal(state.knownOpenPositions.length, 0, 'bulk close must forget known-open copies');
    assert.ok(
      state.recentlyClosedPositions.length <= 150,
      `recentlyClosedPositions must cap at 150, got ${state.recentlyClosedPositions.length}`,
    );
    assert.ok(
      state.recentlyClosedDeals.length <= 150,
      `recentlyClosedDeals must cap at 150, got ${state.recentlyClosedDeals.length}`,
    );

    // One batch record call rewrites the synthesized closed records/deals in a
    // single store update (updated profit values land, counts do not double).
    const closedCountBefore = state.recentlyClosedPositions.length;
    usePositionsState.getState().recordClosedPositionsBatch(closeEntries(999));

    state = usePositionsState.getState();
    assert.equal(state.knownOpenPositions.length, 0);
    assert.equal(state.recentlyClosedPositions.length, closedCountBefore, 'batch record must not duplicate closed records');
    assert.equal(state.recentlyClosedPositions[0].profit, 999, 'batch record must update the first closed record in one call');
    assert.equal(state.recentlyClosedDeals[0].profit, 999, 'batch record must update the synthesized closing deal in one call');

    // The post-close memory signal tightens the retained closed lists to 60.
    trimListener!('tradeClose');

    state = usePositionsState.getState();
    assert.ok(
      state.recentlyClosedPositions.length <= 60,
      `tradeClose trim must cap recentlyClosedPositions at 60, got ${state.recentlyClosedPositions.length}`,
    );
    assert.ok(
      state.recentlyClosedDeals.length <= 60,
      `tradeClose trim must cap recentlyClosedDeals at 60, got ${state.recentlyClosedDeals.length}`,
    );
    assert.equal(state.knownOpenPositions.length, 0);
  } finally {
    usePositionsState.getState().clearPositions();
  }
});

// ---------------------------------------------------------------------------
// 2. Compact WeakMap-memoized position signatures
// ---------------------------------------------------------------------------
test('2. open-position and chart structural signatures stay compact, tick-insensitive and structure-sensitive', () => {
  const base = Array.from({ length: 250 }, (_, i) => samplePosition(i));

  // Price/PnL-only tick: new array and new row objects, same structure.
  const afterTick = base.map((p: any) => ({
    ...p,
    currentPrice: p.currentPrice + 0.001,
    pnl: p.pnl + 5,
  }));

  const cacheSignature = buildOpenPositionsCacheSignature(base);
  const chartSignature = buildChartPositionStructuralSignature(base);

  assert.ok(cacheSignature.length < 64, `cache signature must stay < 64 chars, got ${cacheSignature.length}`);
  assert.ok(chartSignature.length < 64, `chart signature must stay < 64 chars, got ${chartSignature.length}`);

  assert.equal(
    buildOpenPositionsCacheSignature(afterTick),
    cacheSignature,
    'cache signature must ignore currentPrice/PnL-only ticks',
  );
  assert.equal(
    buildChartPositionStructuralSignature(afterTick),
    chartSignature,
    'chart signature must ignore currentPrice/PnL-only ticks',
  );

  const edited = (patch: (p: any) => any) =>
    base.map((p: any, i: number) => (i === 0 ? patch(p) : p));

  const structuralVariants: Array<[string, any[]]> = [
    ['volume', edited((p) => ({ ...p, volume: p.volume + 0.05 }))],
    ['SL', edited((p) => ({ ...p, sl: 1.085 }))],
    ['TP', edited((p) => ({ ...p, tp: 1.115 }))],
    ['count', [...base, samplePosition(250)]],
  ];

  for (const [label, variant] of structuralVariants) {
    assert.notEqual(
      buildOpenPositionsCacheSignature(variant),
      cacheSignature,
      `cache signature must change on a ${label} edit`,
    );
    assert.notEqual(
      buildChartPositionStructuralSignature(variant),
      chartSignature,
      `chart signature must change on a ${label} edit`,
    );
    assert.ok(buildOpenPositionsCacheSignature(variant).length < 64, `cache signature must stay < 64 chars after a ${label} edit`);
    assert.ok(buildChartPositionStructuralSignature(variant).length < 64, `chart signature must stay < 64 chars after a ${label} edit`);
  }
});

// ---------------------------------------------------------------------------
// 3. memoryPressure 'tradeClose' coalescing
// ---------------------------------------------------------------------------
test('3. memoryPressure coalesces duplicate tradeClose trims but runs memoryWarning/manual immediately', () => {
  __resetMemoryPressureForTests();
  const seen: string[] = [];
  const unsubscribe = registerMemoryPressureListener((reason) => {
    seen.push(reason);
  });

  try {
    dispatchMemoryPressureTrim('tradeClose');
    dispatchMemoryPressureTrim('tradeClose'); // duplicate inside the cooldown: coalesced away
    assert.deepEqual(seen, ['tradeClose'], 'two immediate tradeClose calls must invoke listeners once');

    dispatchMemoryPressureTrim('memoryWarning');
    dispatchMemoryPressureTrim('manual');
    assert.deepEqual(
      seen,
      ['tradeClose', 'memoryWarning', 'manual'],
      'memoryWarning and manual must execute immediately and never coalesce',
    );
  } finally {
    unsubscribe();
    __resetMemoryPressureForTests();
  }
});

// ---------------------------------------------------------------------------
// 4. History / deal merge / opening retention / chart overlay bounds
// ---------------------------------------------------------------------------
test('4a. deals and position-history loaders stop at their record caps', async () => {
  __resetDevicePerformanceTierForTests();
  __resetMemoryPressureForTests();

  try {
    assert.equal(ACCOUNT_DEALS_MAX_PAGES, 10);
    assert.equal(MAX_CHART_MERGED_DEALS, 4_000);
    assert.equal(POSITION_HISTORY_MAX_RECORDS, 5_000);

    const dealRow = (i: number): Deal => ({
      ticket: 10_000 + i,
      order_ticket: 10_000 + i,
      position_ticket: 20_000 + i,
      account_login: 200_082,
      symbol: 'EURUSD',
      action: 'deal_buy',
      entry: 'entry_in',
      volume: 0.1,
      price: 1.1,
      profit: 0,
      swap: 0,
      commission: 0,
      fee: 0,
      magic: 0,
      comment: '',
      time: 1_800_000_000 + i,
    });

    // 5,000 distinct deals merged through the chart refresh helper must keep
    // only the newest 4,000.
    const previous = {
      deals: Array.from({ length: 2_500 }, (_, i) => dealRow(i)),
      complete: true,
      reason: null,
      fullFetchedAt: 1_800_000_000_000,
    } as any;
    const incoming = {
      deals: Array.from({ length: 2_500 }, (_, i) => dealRow(2_500 + i)),
      complete: true,
      reason: null,
      fullFetchedAt: 1_800_000_000_000,
    } as any;

    const merged = mergeChartDealHistory(previous, incoming);
    assert.equal(merged.deals.length, 4_000, 'mergeChartDealHistory must cap 5,000 deals to the newest 4,000');
    assert.equal(merged.complete, false);
    assert.equal(merged.reason, 'page-limit');
    const mergedTimes = merged.deals.map((d: Deal) => d.time);
    assert.equal(Math.max(...mergedTimes), 1_800_000_000 + 4_999, 'newest deal must be retained');
    assert.equal(Math.min(...mergedTimes), 1_800_000_000 + 1_000, 'only the oldest 1,000 deals may be dropped');

    // Position history fed with huge windows (499 fresh rows per 60-second
    // window, far older history available behind them) must stop cleanly at
    // the 5,000-record cap instead of walking forever.
    const now = 1_800_000_000;
    const makeWindowFetcher = (onCall: () => void) => {
      let windowCounter = 0;
      return async (_login: number, from: number, to: number) => {
        onCall();
        windowCounter += 1;
        const baseTicket = 500_000 + windowCounter * 1_000;
        return Array.from({ length: 499 }, (_, i) => ({
          ticket: baseTicket + i,
          account_login: 200_082,
          symbol: 'EURUSD',
          side: 'buy',
          volume: 0.01,
          price_open: 1.1,
          price_close: 1.2,
          profit: 1,
          swap: 0,
          time_create: from,
          time_update: to,
          time_close: to,
        })) as ClosedPosition[];
      };
    };

    let fetchCalls = 0;
    const history = await getPositionHistory(200_082, {
      from: now - 1_000_000,
      to: now,
      nowSeconds: now,
      windowSeconds: 60,
      fetchWindow: makeWindowFetcher(() => {
        fetchCalls += 1;
      }),
    });

    assert.ok(history.length <= POSITION_HISTORY_MAX_RECORDS, `history must stop at <= 5,000 records, got ${history.length}`);
    assert.equal(history.length, 5_000);
    assert.ok(fetchCalls <= 15, `history walk must stop fetching at the cap, made ${fetchCalls} window calls`);

    // Under live memoryWarning / memory-conservation mode, getPositionHistory
    // scales down its record cap to avoid loading 5,000 rows into constrained RAM.
    dispatchMemoryPressureTrim('memoryWarning');
    assert.equal(shouldConserveDeviceMemory(), true);
    const expectedConservingCap = Math.max(
      1_000,
      Math.round(POSITION_HISTORY_MAX_RECORDS * getMemoryBudgetScale()),
    );
    assert.ok(
      expectedConservingCap < POSITION_HISTORY_MAX_RECORDS,
      `conserving cap (${expectedConservingCap}) must be lower than default cap (${POSITION_HISTORY_MAX_RECORDS})`,
    );

    let conservingFetchCalls = 0;
    const conservingHistory = await getPositionHistory(200_082, {
      from: now - 1_000_000,
      to: now,
      nowSeconds: now,
      windowSeconds: 60,
      fetchWindow: makeWindowFetcher(() => {
        conservingFetchCalls += 1;
      }),
    });

    assert.equal(
      conservingHistory.length,
      expectedConservingCap,
      `under memoryWarning, history must stop at scaled cap ${expectedConservingCap}, got ${conservingHistory.length}`,
    );
    assert.ok(
      conservingFetchCalls < fetchCalls,
      `under memoryWarning, history walk must make fewer fetches (${conservingFetchCalls} vs ${fetchCalls})`,
    );
  } finally {
    __resetDevicePerformanceTierForTests();
    __resetMemoryPressureForTests();
  }
});

test('4b. chart trade-opening retention and trade-history overlay stay bounded', () => {
  const opening = (id: number) => ({
    id: String(id),
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.1 + id / 100_000,
    openTime: '2026-08-01T10:00:00.000Z',
  });

  // Default retention cap is 250 entries (not the old 2,000).
  const retentionState = createChartTradeOpeningRetentionState();
  const retained = retainChartTradeOpenings(
    retentionState,
    'broker-a:200082:1',
    Array.from({ length: 600 }, (_, i) => opening(i + 1)),
  );
  assert.equal(retained.length, 250, 'default opening retention must cap at 250');
  assert.ok(retained.length < 2_000);
  assert.equal(retained[0].id, '351', 'the oldest openings must be evicted first');
  assert.equal(retained[retained.length - 1].id, '600', 'the newest opening must be retained');

  // Pruning keeps every active opening and only the newest closed ones.
  const pruneState = createChartTradeOpeningRetentionState();
  retainChartTradeOpenings(
    pruneState,
    'broker-a:200082:1',
    [opening(900), ...Array.from({ length: 100 }, (_, i) => opening(i + 1))],
    500,
  );
  assert.equal(pruneState.openings.size, 101);

  pruneChartTradeOpenings(pruneState, [opening(900)], 40);
  assert.equal(pruneState.openings.size, 41, 'prune must keep the active opening plus maxClosedEntries (40) closed ones');
  assert.ok(pruneState.openings.has('ticket:900'), 'active opening must survive pruning');
  assert.ok(pruneState.openings.has('ticket:100'), 'newest closed opening must survive pruning');
  assert.ok(!pruneState.openings.has('ticket:1'), 'oldest closed opening must be pruned');
  assert.ok(!pruneState.openings.has('ticket:60'), 'closed openings past the newest 40 must be pruned');

  // Chart trade-history overlay caps markers/segments even with 1,500
  // distinct deals (750 opened+closed pairs) inside the loaded candles.
  assert.equal(MAX_CHART_TRADE_HISTORY_MARKERS, 600);
  assert.equal(MAX_CHART_TRADE_HISTORY_SEGMENTS, 300);

  const BASE = 1_800_000_000;
  const candles = Array.from({ length: 1_500 }, (_, i) => ({
    time: BASE + i * 60,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
  }));

  const deals: Deal[] = [];
  for (let i = 0; i < 750; i += 1) {
    deals.push(
      {
        ticket: 700_000 + i * 2,
        order_ticket: 700_000 + i * 2,
        position_ticket: 800_000 + i,
        account_login: 200_082,
        symbol: 'EURUSD',
        action: 'deal_buy',
        entry: 'entry_in',
        volume: 0.1,
        price: 1.1 + i * 0.001,
        profit: 0,
        swap: 0,
        commission: 0,
        fee: 0,
        magic: 0,
        comment: '',
        time: BASE + i * 60 + 5,
      },
      {
        ticket: 700_001 + i * 2,
        order_ticket: 700_001 + i * 2,
        position_ticket: 800_000 + i,
        account_login: 200_082,
        symbol: 'EURUSD',
        action: 'deal_sell',
        entry: 'entry_out',
        volume: 0.1,
        price: 1.2 + i * 0.001,
        profit: 1,
        swap: 0,
        commission: 0,
        fee: 0,
        magic: 0,
        comment: '',
        time: BASE + i * 60 + 65,
      },
    );
  }
  assert.equal(deals.length, 1_500);

  const overlay = buildChartTradeHistoryOverlay({
    chartSymbol: 'EURUSD',
    chartTimeframe: 'M1',
    candles,
    deals,
    closedPositions: [],
    buyColor: '#2563EB',
    sellColor: '#EF4444',
  } as any);

  assert.ok(
    overlay.markers.length <= MAX_CHART_TRADE_HISTORY_MARKERS,
    `markers must cap at ${MAX_CHART_TRADE_HISTORY_MARKERS}, got ${overlay.markers.length}`,
  );
  assert.ok(
    overlay.tradeHistorySegments.length <= MAX_CHART_TRADE_HISTORY_SEGMENTS,
    `segments must cap at ${MAX_CHART_TRADE_HISTORY_SEGMENTS}, got ${overlay.tradeHistorySegments.length}`,
  );
  assert.equal(overlay.markers.length, 600, 'the marker cap must actually engage');
  assert.equal(overlay.tradeHistorySegments.length, 300, 'the segment cap must actually engage');
});

// ---------------------------------------------------------------------------
// 5. Binary stream accumulator shrinks on partial-frame drain
// ---------------------------------------------------------------------------
test('5. binary stream accumulator shrinks to 64 KiB and keeps the trailing partial frame verbatim', () => {
  const accum = createBinaryStreamAccumulator();
  assert.equal(accum.buf.byteLength, 64 * 1024);

  // 200 complete 0x00 frames (4-byte header + 1,000-byte payload = 200,800
  // bytes, ~200 KiB) force the buffer to grow past its initial capacity.
  const frameLen = 4 + 1_000;
  const frameCount = 200;
  const burst = new Uint8Array(frameLen * frameCount);
  const burstView = new DataView(burst.buffer);
  for (let i = 0; i < frameCount; i += 1) {
    burst[i * frameLen] = 0x00;
    burstView.setUint16(i * frameLen + 2, 1_000, true);
  }

  // A 10-byte trailing partial frame: header promises a 100-byte payload,
  // but only 6 payload bytes have arrived so far.
  const partial = new Uint8Array([0x3a, 0x00, 100, 0, 1, 2, 3, 4, 5, 6]);
  const chunk = new Uint8Array(burst.byteLength + partial.byteLength);
  chunk.set(burst, 0);
  chunk.set(partial, burst.byteLength);

  const events = parseBinaryStreamTradeEvents(chunk, accum);
  assert.equal(events.length, 0, 'no-op 0x00 frames and the partial frame must not decode as trade events');
  assert.equal(accum.len, 10, 'only the 10-byte partial frame may remain buffered');
  assert.equal(accum.buf.byteLength, 64 * 1024, 'accumulator must shrink back to 64 KiB after the burst drains');
  assert.deepEqual(
    Array.from(accum.buf.subarray(0, accum.len)),
    Array.from(partial),
    'the retained partial-frame prefix bytes must match verbatim',
  );
});

// ---------------------------------------------------------------------------
// 6. ChartWebViewHtml in-place tick patch & post-close cleanup
// ---------------------------------------------------------------------------
test('6. ChartWebViewHtml patches trade labels in place and purges closed-trade state', () => {
  // Extract the real patch helper from the compiled chart HTML and run it.
  const fnStart = CH_HTML.indexOf('function patchOverlayTradeLabelPayload(payload, patchById)');
  assert.ok(fnStart > 0, 'CH_HTML must contain patchOverlayTradeLabelPayload');
  const fnEnd = CH_HTML.indexOf('function updateOverlayTradeLabelValues', fnStart);
  assert.ok(fnEnd > fnStart, 'patchOverlayTradeLabelPayload must end before updateOverlayTradeLabelValues');
  const fnText = CH_HTML.slice(fnStart, fnEnd);

  const patchFn = runInNewContext(
    `${fnText}\n;patchOverlayTradeLabelPayload;`,
    {},
  ) as (payload: any, patchById: Record<string, any>) => any;

  const line = {
    id: 'open-42',
    title: 'BUY 42 +1.00',
    color: '#111111',
    labelSideColor: '#222222',
    labelValueText: '+1.00',
    labelValueColor: '#00AA00',
  };
  const untouchedLine = {
    id: 'open-43',
    title: 'BUY 43 +2.00',
    color: '#111111',
    labelSideColor: '#222222',
    labelValueText: '+2.00',
    labelValueColor: '#00AA00',
  };
  const payload = { priceLines: [line, untouchedLine], markers: [], tradeHistorySegments: [] };

  const result = patchFn(payload, {
    'open-42': {
      title: 'BUY 42 +12.50',
      color: '#2563EB',
      labelSideColor: '#2563EB',
      labelValueText: '+12.50',
      labelValueColor: '#16A34A',
    },
  });

  assert.equal(result, payload, 'in-place patch must return the identical payload object (zero cloning)');
  assert.equal(payload.priceLines[0], line, 'in-place patch must mutate the identical line object (zero cloning)');
  assert.equal(line.title, 'BUY 42 +12.50');
  assert.equal(line.color, '#2563EB');
  assert.equal(line.labelSideColor, '#2563EB');
  assert.equal(line.labelValueText, '+12.50');
  assert.equal(line.labelValueColor, '#16A34A');
  assert.equal(untouchedLine.title, 'BUY 43 +2.00', 'lines without a patch must stay untouched');

  // Post-close removal: connector DOM keys are dropped and closed tickets are
  // purged from every position-control map.
  const removeStart = CH_HTML.indexOf('function removeClosedPositionOverlays(closedPositionIds)');
  assert.ok(removeStart > 0, 'CH_HTML must contain removeClosedPositionOverlays');
  const removeEnd = CH_HTML.indexOf('function updateOverlayTradeLabels(payload)', removeStart);
  const removeSlice = CH_HTML.slice(removeStart, removeEnd > removeStart ? removeEnd : removeStart + 8_000);
  assert.ok(removeSlice.includes("':connector'"), 'removeClosedPositionOverlays must remove :connector DOM nodes');
  assert.ok(removeSlice.includes('purgeClosedFromMap'), 'removeClosedPositionOverlays must purge closed tickets from control maps');
  assert.match(removeSlice, /purgeClosedFromMap\(positionControlScopedStates\)/);

  // Background trim: stale position-control states are pruned and oversized
  // overlay history markers/segments are sliced down.
  const trimStart = CH_HTML.indexOf('function trimChartMemoryForBackground(aggressive)');
  assert.ok(trimStart > 0, 'CH_HTML must contain trimChartMemoryForBackground');
  const trimEnd = CH_HTML.indexOf('window.postRtx5ChartWebViewMemoryStats', trimStart);
  const trimSlice = CH_HTML.slice(trimStart, trimEnd > trimStart ? trimEnd : trimStart + 12_000);
  assert.ok(trimSlice.includes('positionControlScopedStates'), 'trimChartMemoryForBackground must prune positionControlScopedStates');
  assert.match(trimSlice, /delete positionControlScopedStates\[posStateKey\]/);
  assert.match(trimSlice, /_overlayPayload\.markers = _overlayPayload\.markers\.slice\(-200\)/);
  assert.match(trimSlice, /_overlayPayload\.tradeHistorySegments = _overlayPayload\.tradeHistorySegments\.slice\(-100\)/);

  // The whole chart HTML stays pure ASCII (1-byte strings in Hermes).
  assert.equal(/[^\x00-\x7F]/.test(CH_HTML), false, 'CH_HTML must be 100% pure ASCII');
});

// ---------------------------------------------------------------------------
// 7. UI & post-close reclamation wiring contracts (source assertions)
// ---------------------------------------------------------------------------
test('7. UI lazy overlays, list windows and post-close reclamation wiring contracts hold', () => {
  // TradePositionRow: the swipe overlay mounts lazily, only for an active row.
  const rowSource = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  assert.match(rowSource, /const \[overlayMounted, setOverlayMounted\] = useState\(false\);/);
  assert.match(rowSource, /\{active && overlayMounted \? \(/);

  // TradeScreen: cross-platform low-memory FlatList window sizing (conserveMemory -> 3 / 1,
  // Android default 3, standard iOS 5) and row-visibility store cleared when flat.
  const tradeScreenSource = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(tradeScreenSource, /const lowMemoryListThrottling = conserveMemory;/);
  assert.match(
    tradeScreenSource,
    /windowSize=\{lowMemoryListThrottling \? \(isScreenFocused \? 3 : 1\) : 5\}/,
  );
  assert.match(
    tradeScreenSource,
    /windowSize=\{\s*lowMemoryListThrottling\s*\?\s*\(isScreenFocused \? 3 : 1\)\s*:\s*\(Platform\.OS === 'android' \? 3 : 5\)\s*\}/,
  );
  assert.match(
    tradeScreenSource,
    /if \(renderablePositions\.length === 0\) \{\s*positionVisibilityStore\.setVisibleIds\(new Set\(\)\);/,
  );

  // ChartScreen: history/deal queries only subscribe while the chart runtime
  // is active, and the memory listener prunes openings on tradeClose.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartSource, /usePositionHistoryQuery\(accountLogin, \{[\s\S]*?subscribed: chartRuntimeActive/);
  assert.match(chartSource, /useChartDealsQuery\(accountLogin, \{[\s\S]*?subscribed: chartRuntimeActive/);
  assert.match(chartSource, /pruneChartTradeOpenings\(chartTradeOpeningRetentionRef\.current/);
  assert.match(chartSource, /registerMemoryPressureListener\(\(reason\) => \{[\s\S]*?'tradeClose'/);

  // AppProviders: the post-close watcher dispatches the tradeClose trim.
  const providersSource = readSource('src/state/providers/AppProviders.tsx');
  assert.match(
    providersSource,
    /const runPostCloseTrim = \(\) => \{[\s\S]*?dispatchMemoryPressureTrim\('tradeClose'\)/,
  );
  assert.match(providersSource, /postCloseTrimTimer = setTimeout\(runPostCloseTrim, 1800\)/);

  // HistoryScreen: while unfocused, a tradeClose trim clears the mapped-row
  // cache and the retained recently-closed snapshot.
  const historySource = readSource('src/features/history/HistoryScreen.tsx');
  assert.match(
    historySource,
    /registerMemoryPressureListener\(\(reason\) => \{[\s\S]*?!isScreenFocusedRef\.current[\s\S]*?'tradeClose'[\s\S]*?mappedCacheRef\.current = \{/,
  );
  assert.match(
    historySource,
    /retainedRecentlyClosedRef\.current = \{ recentlyClosedPositions: EMPTY_CLOSED_POSITIONS, recentlyClosedDeals: EMPTY_DEALS \};/,
  );
});
