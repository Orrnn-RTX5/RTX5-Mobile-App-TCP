// =============================================================================
// FILE: src/features/trade/v13563RealtimeParityRegression.test.ts
// PURPOSE: Behavioral & contract regression tests for WebTerminal + backend
//          v1.35.63 alignment across Android and iOS:
//            1. Authenticated /ws/feed JWT + Authorization header (guest demo stays public),
//               un-widened Chart rawBid candles/Bid line, lowercase suffix preservation,
//               and Trade quote store spread re-shaping + duplicate liveness.
//            2. Last-arrival-wins Trade PnL handshake, near-entry calibration guard,
//               USD-base convexity, XAGUSD=5000 fallback, cross-pair verbatim backend
//               profit without conversion quote, live marginLevel, zero-balance display,
//               and `unrealized_pnl` / `position_id` aliases.
//            3. BrokerRealtimeService & store sync: `update_kind:"pnl"` display-only,
//               versioned SL/TP + side preservation, authoritative `positions_snapshot`
//               ghost removal, in-band credential rotation re-auth, `liveAccountState`
//               token/shield recovery, `pendingOrdersState` merge + TTL, and bootstrap seed.
//            4. Native Go `mux_session.go` 1024 mobile cap + trade/control frame protection
//               and RN `0x3A` `BinaryTradeEventSubscriber` pre-fetch stand-down.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { PositionItem } from '../../domain/tradingModels';
import { createFeedWebSocket } from '../../api/ws/feedWebSocket';
import {
  applyQuoteSubscriptionDeltaInPlace,
  buildActiveQuoteSymbols,
  expandQuoteTransportSymbols,
} from '../../api/ws/quoteSubscriptionState';
import { normalizeQuoteTickPayload } from '../../api/ws/quoteTickNormalizer';
import { extractLiveAccountMetrics } from '../../api/ws/accountSocket.helpers';
import {
  BinaryTradeEventSubscriber,
  hasReadableStreamCapability,
} from '../../api/ws/binaryTradeEvents';
import { filterRealtimePositionRows } from '../../api/ws/realtimePositionPolicy';
import { classifyPositionEvent } from '../../api/ws/tradeSocketProtocol';
import { accumulateChartBidTick } from '../chart/chartLiveTickAccumulator';
import { captureExactChartQuote } from '../chart/exactChartQuote';
import { mapPositionToItem } from '../../state/positionsMapper';
import { buildMergedPositions } from '../../state/positionsState.helpers';
import {
  isAccountSnapshotStructurallyUnavailable,
  normalizeAccountMetrics,
} from '../../utils/accountMetrics';
import {
  registerConversionQuotesReader,
  registerInstrumentMetaReader,
  registerSecondaryConversionQuotesReader,
} from '../../utils/currencyConversion';
import { resolveRenderableTradeAccountSummary } from './accountSummary';
import {
  resolveLivePositionPnl,
  resolveLivePositionPrice,
} from './livePositionMetrics';

const readSource = (relativePath: string): string =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

// ---------------------------------------------------------------------------
// Section 1: Quotes, Chart & Trade Price Alignment (/ws/feed)
// ---------------------------------------------------------------------------

test('Section 1: createFeedWebSocket sends Authorization Bearer on authenticated /ws/feed (native) and leaves guest demo unauthenticated', () => {
  const captured: Array<{ url: string; protocols?: string | string[]; options?: Record<string, unknown> }> = [];
  class FakeWS {
    constructor(url: string, protocols?: string | string[] | null, options?: Record<string, unknown>) {
      captured.push({ url, protocols: protocols ?? undefined, options });
    }
  }
  const FakeWSCtor = FakeWS as unknown as Parameters<typeof createFeedWebSocket>[2];

  // Authenticated native Android & iOS URL with ?token=<jwt>
  createFeedWebSocket('ws://127.0.0.1:18404/ws/feed?token=jwt.abc.123', 'android', FakeWSCtor);
  createFeedWebSocket('ws://127.0.0.1:18404/ws/feed?token=jwt.ios.456', 'ios', FakeWSCtor);
  // Guest demo URL with broker_id only (no token)
  createFeedWebSocket('ws://127.0.0.1:18404/ws/feed?broker_id=orrnn-demo', 'ios', FakeWSCtor);

  assert.equal(captured.length, 3);
  assert.deepEqual(captured[0].options, {
    headers: { origin: '', Authorization: 'Bearer jwt.abc.123' },
  });
  assert.deepEqual(captured[1].options, {
    headers: { origin: '', Authorization: 'Bearer jwt.ios.456' },
  });
  assert.deepEqual(captured[2].options, {
    headers: { origin: '' },
  });
});

test('Section 1: Chart forming candles & exact chart quote use un-widened rawBid while retaining widened bid/ask', () => {
  const exact = captureExactChartQuote('broker-a:200025:XAUUSD', {
    bid: 2649.8, // widened Bid
    ask: 2650.4, // widened Ask
    rawBid: 2650.0, // un-widened LP Bid matching REST /candles
    rawAsk: 2650.2,
    lastReceivedAt: 1_700_000_000_000,
  });
  assert.ok(exact);
  assert.equal(exact.bid, 2649.8);
  assert.equal(exact.ask, 2650.4);
  assert.equal(exact.rawBid, 2650.0);
  assert.equal(exact.rawAsk, 2650.2);

  const accumulated = accumulateChartBidTick(null, {
    contextKey: 'broker-a:200025:XAUUSD:M1',
    timeframe: 'M1',
    quote: exact,
  });
  assert.ok(accumulated);
  // Forming candle close/low stays at 2650.0 (un-widened rawBid), NOT dragged down to 2649.8!
  assert.equal(accumulated.candle.close, 2650.0);
  assert.equal(accumulated.candle.low, 2650.0);
  assert.equal(accumulated.bid, 2650.0);

  const chartScreenSource = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartScreenSource, /typeof exactQuote\.rawBid === 'number'/);
  assert.match(chartScreenSource, /const nextChartBid = exactQuote\.rawBid \?\? exactQuote\.bid;/);
});

test('Section 1: Lowercase broker suffixes (EURUSD.pro, XAUUSDm) stay exact without case-fold collisions', () => {
  const expanded = expandQuoteTransportSymbols(['EURUSD.pro', 'EURUSD.PRO', 'XAUUSDm', 'XAUUSDM']);
  assert.deepEqual(expanded, ['EURUSD.pro', 'XAUUSDm']);

  const counts = new Map<string, number>([['EURUSD.PRO', 1]]);
  const changed = applyQuoteSubscriptionDeltaInPlace(counts, ['EURUSD.pro', 'XAUUSDm'], 1);
  assert.equal(changed, true);
  assert.equal(counts.get('EURUSD.pro'), 2);
  assert.equal(counts.get('EURUSD.PRO'), undefined);
  assert.equal(counts.get('XAUUSDm'), 1);

  const active = buildActiveQuoteSymbols(['EURUSD.PRO'], new Map([['EURUSD.pro', 1], ['XAUUSDm', 1]]));
  assert.deepEqual(active, ['EURUSD.pro', 'XAUUSDm']);

  const flatResult = normalizeQuoteTickPayload({
    symbol: 'EURUSD.pro',
    bid: 1.101,
    ask: 1.1012,
    ts_ms: 1_700_000_000_000,
  });
  assert.equal(flatResult.ok, true);
  if (!flatResult.ok) return;
  assert.equal(flatResult.update.symbol, 'EURUSD.PRO');
  assert.equal(flatResult.update.rawSymbol, 'EURUSD.pro');

  const nestedResult = normalizeQuoteTickPayload({
    type: 'tick',
    symbol: 'XAUUSDm',
    bid: 2650.1,
    ask: 2650.4,
  });
  assert.equal(nestedResult.ok, true);
  if (!nestedResult.ok) return;
  assert.equal(nestedResult.update.symbol, 'XAUUSDM');
  assert.equal(nestedResult.update.rawSymbol, 'XAUUSDm');
});

// ---------------------------------------------------------------------------
// Section 2: Authoritative Trade PnL, Equity, Margin Level & Field Aliases
// ---------------------------------------------------------------------------

test('Section 2: Last-arrival-wins handshake shows fresher backend position snapshot until a newer live tick arrives', () => {
  registerInstrumentMetaReader(null);
  registerConversionQuotesReader(null);
  registerSecondaryConversionQuotesReader(null);

  const now = 1_800_000_000_000;
  const position: PositionItem = {
    id: '8001',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    contractSize: 100_000,
    openPrice: 1.1,
    currentPrice: 1.1025,
    pnl: 25.0,
    pnlReported: true,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
    snapshotReceivedAt: now - 50,
  };

  // Older quote tick (arrived 500ms before server snapshot) -> backend snapshot wins verbatim!
  const olderQuote = {
    symbol: 'EURUSD',
    bid: 1.101,
    ask: 1.1012,
    lastReceivedAt: now - 550,
  };
  assert.equal(resolveLivePositionPrice(position, olderQuote, now), 1.1025);
  assert.equal(resolveLivePositionPnl(position, olderQuote, now, 'USD'), 25.0);

  // Newer live quote tick (arrived AFTER server snapshot) -> live overlay wins (+30.0 USD)!
  const newerQuote = {
    symbol: 'EURUSD',
    bid: 1.103,
    ask: 1.1032,
    lastReceivedAt: now - 10,
  };
  assert.equal(resolveLivePositionPrice(position, newerQuote, now), 1.103);
  assert.equal(Number(resolveLivePositionPnl(position, newerQuote, now, 'USD').toFixed(2)), 30.0);
});

test('Section 2: Near-entry guard, USD-base convexity (USDJPY), XAGUSD=5000 fallback, and cross-pair backend verbatim profit', () => {
  registerInstrumentMetaReader(null);
  registerConversionQuotesReader(null);
  registerSecondaryConversionQuotesReader(null);

  const now = 1_800_000_000_000;

  // 1. XAGUSD fallback contract size = 5000 (NOT 100!)
  const silverPos: PositionItem = {
    id: '8101',
    symbol: 'XAGUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 30.0,
    currentPrice: 30.0,
    pnl: 0,
    pnlReported: false,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
    snapshotReceivedAt: now - 1000,
  };
  const silverPnl = resolveLivePositionPnl(
    silverPos,
    { symbol: 'XAGUSD', bid: 30.1, ask: 30.12, lastReceivedAt: now - 10 },
    now,
    'USD',
  );
  // (30.10 - 30.00) * 0.1 * 5000 = +50.00 USD
  assert.equal(Number(silverPnl.toFixed(2)), 50.0);

  // 2. USDJPY convexity: buy 1 lot at 150.00, snapshot at 151.00, moves to 155.00
  //    Exact formula: (155 - 150) * 100_000 / 155 = +3225.81 USD
  const usdjpyPos: PositionItem = {
    id: '8102',
    symbol: 'USDJPY',
    side: 'buy',
    volume: 1.0,
    contractSize: 100_000,
    openPrice: 150.0,
    currentPrice: 151.0,
    pnl: Number(((151.0 - 150.0) * 100_000 / 151.0).toFixed(2)), // 662.25
    pnlReported: true,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
    snapshotReceivedAt: now - 1000,
  };
  const usdjpyPnl = resolveLivePositionPnl(
    usdjpyPos,
    { symbol: 'USDJPY', bid: 155.0, ask: 155.02, lastReceivedAt: now - 10 },
    now,
    'USD',
  );
  assert.ok(
    Math.abs(usdjpyPnl - 3225.81) < 1.0,
    `USDJPY convexity PnL expected ~3225.81, got ${usdjpyPnl}`,
  );

  // 3. Cross-pair EURGBP without live GBPUSD conversion quote AND near-entry tiny profit:
  //    must keep backend-pushed profit verbatim instead of poisoning calibration or guessing 1:1.
  const crossNearEntry: PositionItem = {
    id: '8103',
    symbol: 'EURGBP',
    side: 'buy',
    volume: 0.1,
    contractSize: 100_000,
    openPrice: 0.85,
    currentPrice: 0.85001, // only 1 point from entry (< 10 points threshold) & tiny 0.12 profit (< $1)
    pnl: 0.12,
    pnlReported: true,
    swap: 0,
    commission: 0,
    openTime: '2026-12-28T10:00:00.000Z',
    snapshotReceivedAt: now - 1000,
  };
  const crossPnl = resolveLivePositionPnl(
    crossNearEntry,
    { symbol: 'EURGBP', bid: 0.852, ask: 0.8522, lastReceivedAt: now - 10 },
    now,
    'USD',
  );
  assert.equal(crossPnl, 0.12, 'cross pair without conversion quote & near-entry must keep backend profit verbatim');
});

test('Section 2: `unrealized_pnl` and `position_id` aliases + numeric side 0/1 work across mappers and policies', () => {
  const mappedBuy = mapPositionToItem({
    position_id: 99001,
    symbol: 'EURUSD',
    type: 0,
    volume: 0.1,
    price_open: 1.1,
    price_current: 1.102,
    unrealized_pnl: 20.5,
  });
  assert.equal(mappedBuy.id, '99001');
  assert.equal(mappedBuy.side, 'buy');
  assert.equal(mappedBuy.pnl, 20.5);
  assert.equal(mappedBuy.pnlReported, true);
  assert.equal(typeof mappedBuy.snapshotReceivedAt, 'number');

  const mappedSell = mapPositionToItem({
    position_id: '99002',
    symbol: 'EURUSD',
    type: '1',
    volume: 0.1,
    price_open: 1.1,
    price_current: 1.099,
    unrealized_pnl: 10.25,
  });
  assert.equal(mappedSell.id, '99002');
  assert.equal(mappedSell.side, 'sell');
  assert.equal(mappedSell.pnl, 10.25);

  const policy = filterRealtimePositionRows(
    [
      {
        position_id: 99001,
        symbol: 'EURUSD',
        type: 'buy',
        volume: 0.1,
        price_open: 1.1,
        price_current: 1.103,
        unrealized_pnl: 30,
      },
    ],
    [],
  );
  assert.equal(policy.acceptedRows.length, 1);
  assert.equal(policy.rejectedRows, 0);

  const accountMetrics = extractLiveAccountMetrics({
    balance: 1000,
    equity: 1020.5,
    unrealized_pnl: 20.5,
  });
  assert.equal(accountMetrics?.floating, 20.5);

  const normalizedMetrics = normalizeAccountMetrics({
    balance: 1000,
    equity: 1020.5,
    unrealized_pnl: 20.5,
    publication_token: 'v13563-token-short',
  });
  assert.equal(normalizedMetrics.floatingPnL, 20.5);
  assert.equal(normalizedMetrics.unrealizedPL, 20.5);
  assert.equal(
    isAccountSnapshotStructurallyUnavailable({
      balance: 1000,
      equity: 1020.5,
      publication_token: 'v13563-token-short',
    }),
    false,
  );

  const liveSummary = resolveRenderableTradeAccountSummary(
    {
      balance: 1000,
      credit: 0,
      floating: 0,
      equity: 1000,
      margin: 200,
      freeMargin: 800,
      marginLevel: 500,
      currency: 'USD',
    },
    100,
  );
  assert.equal(liveSummary.equity, 1100);
  assert.equal(liveSummary.marginLevel, 550);
});

// ---------------------------------------------------------------------------
// Section 3: BrokerRealtimeService & State Store Sync
// ---------------------------------------------------------------------------

test('Section 3: positions_snapshot classifies as snapshot, removes closed ghosts, and newer remote stateVersion overrides 10s clientModifiedAt lock', () => {
  assert.equal(classifyPositionEvent('positions.snapshot'), 'snapshot');
  assert.equal(classifyPositionEvent('positions_snapshot'), 'snapshot');
  assert.equal(classifyPositionEvent('position.snapshot'), 'snapshot');

  const now = Date.now();
  const existing: PositionItem[] = [
    {
      id: '501',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 10,
      swap: 0,
      openTime: '2026-12-28T10:00:00.000Z',
      sl: 1.095,
      tp: 1.11,
      stateVersion: '5',
      clientModifiedAt: now - 1_000, // inside 10s local lock
    },
    {
      id: '502',
      symbol: 'XAUUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 2650,
      currentPrice: 2655,
      pnl: 50,
      swap: 0,
      openTime: '2026-12-28T10:00:00.000Z',
      clientCreatedAt: now - 2_000, // inside 60s optimistic creation window
    },
  ];

  // Authoritative snapshot containing only 501 with strictly newer stateVersion=6 and new SL/TP:
  //   - 501 must accept remote SL/TP immediately despite 10s clientModifiedAt lock
  //   - 502 (absent from authoritative snapshot) must be removed even with clientCreatedAt set!
  const merged = buildMergedPositions(
    existing,
    [
      {
        position_id: 501,
        symbol: 'EURUSD',
        type: 'buy',
        volume: 0.1,
        price_open: 1.1,
        price_current: 1.102,
        profit: 20,
        price_sl: 1.098,
        price_tp: 1.115,
        state_version: 6,
      },
    ],
    {
      preserveMissingExisting: false,
      clearClientCreatedAtOnAbsence: true,
    },
  );

  assert.equal(merged.length, 1);
  assert.equal(merged[0].id, '501');
  assert.equal(merged[0].sl, 1.098);
  assert.equal(merged[0].tp, 1.115);
});

test('Section 3: Source contracts verify BrokerRealtimeService, SummaryHeader, pendingOrdersState, liveAccountState, query/positions, and bootstrapApp fixes', () => {
  const rtSource = readSource('src/api/ws/BrokerRealtimeService.ts');
  assert.match(rtSource, /`account\.\$\{login\}`/);
  assert.match(rtSource, /`deals\.\$\{login\}`/);
  assert.match(rtSource, /action:\s*'auth',\s*token:\s*rotatedToken/);
  assert.match(rtSource, /const isPnlDisplayOnlyRow =/);
  assert.match(
    rtSource,
    /preserveMissingExisting:\s*false,\s*clearClientCreatedAtOnAbsence:\s*true/,
  );
  assert.match(rtSource, /reconcileTimer = setTimeout\(/);

  const positionsQuerySource = readSource('src/query/positions.ts');
  assert.doesNotMatch(positionsQuerySource, /refetchType:\s*'none'/);

  const pendingOrdersSource = readSource('src/state/pendingOrdersState.ts');
  assert.match(pendingOrdersSource, /TERMINAL_PENDING_TICKET_TTL_MS = 60_000/);
  assert.match(pendingOrdersSource, /concurrentWsMutation/);
  assert.match(pendingOrdersSource, /dedupedByTicket/);

  const summaryHeaderSource = readSource('src/features/trade/TradeScreen/SummaryHeader.tsx');
  assert.match(summaryHeaderSource, /hasAuthoritativeZeroBalance/);

  const bootstrapSource = readSource('src/services/bootstrapApp.ts');
  assert.match(bootstrapSource, /publication_token:\s*publicationToken/);
  assert.match(bootstrapSource, /total_swap:\s*totalSwap/);

  const liveAccountSource = readSource('src/state/liveAccountState.ts');
  assert.match(liveAccountSource, /consecutiveLowerPublicationTokenCount/);
  assert.match(liveAccountSource, /lastServerMetricsTimestampMs = 0;/);
});

// ---------------------------------------------------------------------------
// Section 4: Native Bridge mux_session.go & RN 0x3A Stand-Down
// ---------------------------------------------------------------------------

test('Section 4: Native Go mux_session.go raises mobile cap to 1024, protects /ws/v2 & /ws/feed control frames, and stays byte-identical across pkg and vendor', () => {
  const muxPkg = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  const muxVendor = readSource('native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/mux_session.go');

  assert.equal(muxPkg, muxVendor, 'pkg and vendor mux_session.go must remain byte-identical');
  assert.match(muxPkg, /wsMsgCap = 1024/);
  assert.match(muxPkg, /func classifyWSStreamPath\(/);
  assert.match(muxPkg, /func isReplaceableFeedQuoteFrame\(/);
  assert.match(muxPkg, /func \(ws \*wsTunnelStream\) enqueueFrame\(/);
  assert.match(muxPkg, /func \(ws \*wsTunnelStream\) dequeueFrame\(/);
  assert.doesNotMatch(muxPkg, /case <-ws\.msgCh:/);
});

test('Section 4: BinaryTradeEventSubscriber stands down BEFORE calling fetch on React Native XHR-backed fetch runtime', async () => {
  const originalNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalFetch = globalThis.fetch;
  let fetchCallCount = 0;

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { product: 'ReactNative' },
  });
  globalThis.fetch = (async () => {
    fetchCallCount += 1;
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  try {
    assert.equal(hasReadableStreamCapability(), false);
    const subscriber = new BinaryTradeEventSubscriber();
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-rn',
      onPayload: () => {},
    });
    await new Promise((done) => setTimeout(done, 25));
    assert.equal(fetchCallCount, 0, 'RN runtime must stand down BEFORE issuing fetch(/__rtx5_binary_stream?only=trade)');
    subscriber.stop(false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNavigatorDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavigatorDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  }
});
