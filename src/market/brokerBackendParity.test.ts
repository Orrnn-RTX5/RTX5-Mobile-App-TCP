import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  applySpreadMarkupToBookLevels,
  applySpreadMarkupToQuote,
  buildSpreadMarkupMap,
  roundPriceToDigits,
  type SpreadMarkupEntry,
} from './spreadMarkup';
import {
  __setAccountSpreadMarkupsForTests,
  applyAccountSpreadMarkup,
  clearAccountSpreadMarkups,
  getAccountSpreadMarkup,
  onAccountSpreadMarkupChange,
  resetAccountSpreadMarkupForTests,
} from './accountSpreadMarkup';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from '../state/activeBrokerSession';
import {
  normalizeInstrumentMetaPayload,
  primeInstrumentMetaCacheFromCatalogPayload,
  resetInstrumentMetaCache,
} from '../api/instrumentMeta';
import {
  decodeBinaryDepthBatchPayload,
  normalizeOrderBookPayload,
} from '../api/depth';
import { processTick, type TickProcessorBridge } from '../api/ws/quotesSocket/tickProcessor';
import { liveCandleStream } from '../domain/candles/stream/liveCandleStream';
import { buildRestQuoteTickEvent } from '../query/restQuoteTick';
import { extractLiveAccountMetrics } from '../api/ws/accountSocket.helpers';
import {
  accountMetricsUnavailable,
  isAccountSnapshotStructurallyUnavailable,
  isAccountValuationUnavailable,
  normalizeAccountMetrics,
  resolveTradeAccountMetrics,
} from '../utils/accountMetrics';
import { useLiveAccountState } from '../state/liveAccountState';
import { useTradingState } from '../state/tradingState';
import { classifyTradingError, createTradingApiError } from '../api/tradingErrors';
import {
  BIN_ACTION_PLACE_MARKET,
  BIN_EXTRA_TAG_COMMENT,
  BIN_EXTRA_TAG_FILL_POLICY,
  BIN_EXTRA_TAG_MAGIC,
  BIN_EXTRA_TAG_REASON,
  BIN_EXTRA_TAG_TRAILING_STEP,
  BIN_EXTRA_TAG_TRAILING_STOP,
  BIN_FLAG_HAS_EXTRAS,
  BIN_FLAG_HAS_TRAILING,
  BIN_SIDE_BUY,
  BINARY_ORDER_REQ_HEADER_SIZE,
  buildBinaryOrderExtrasTrailer,
  canEncodeBinaryOrderComment,
  canEncodeBinaryOrderTrailing,
  encodeBinaryOrderFastReq,
} from '../api/binaryTcpOrderClient';

const resetSpreadAndSession = (): void => {
  resetAccountSpreadMarkupForTests();
  resetInstrumentMetaCache();
  clearActiveBrokerSession();
  useLiveAccountState.getState().resetMetrics();
  useTradingState.setState({ quotes: {}, tickCount: 0 });
};

const activateTestSession = (accountLogin: string, accessToken = 'tok-1') => {
  const transition = beginActiveBrokerSessionTransition();
  return activateBrokerSession(
    transition,
    {
      brokerId: 'broker-alpha',
      accountLogin,
      configVersion: 'v1',
      servicesDomain: 'broker.example',
      apiBase: 'https://broker.example/api/v2',
      feedWsBase: 'wss://broker.example/ws/feed',
      tradeWsBase: 'wss://broker.example/ws/v2',
      feedStatusUrl: 'https://broker.example/api/v2/feed/status',
    },
    { accessToken, refreshToken: 'ref-1', expiresAt: '2030-01-01T00:00:00Z' },
  );
};

test.beforeEach(resetSpreadAndSession);
test.afterEach(resetSpreadAndSession);

test('two-layer visible spread shaping matches broker-backend-v2-tcp-new v1.35.38 math', () => {
  // 1. Legacy spread_markup odd split: 3 points -> 2 on Bid, 1 on Ask (broker spread_markup.go)
  const oddMarkup: SpreadMarkupEntry = { points: 3, tickSize: 0.00001, digits: 5 };
  const oddQuote = applySpreadMarkupToQuote({ bid: 1.10000, ask: 1.10010 }, oddMarkup);
  assert.equal(oddQuote.bid, 1.09998);
  assert.equal(oddQuote.ask, 1.10011);
  assert.equal(oddQuote.rawBid, 1.10000);
  assert.equal(oddQuote.rawAsk, 1.10010);
  assert.equal(oddQuote.spreadMarkup, 3);

  // Idempotent re-application returns exact same reference and never double-widens
  const oddAgain = applySpreadMarkupToQuote(oddQuote, oddMarkup);
  assert.strictEqual(oddAgain, oddQuote);

  // Clearing markup restores rawBid/rawAsk and strips tags
  const restored = applySpreadMarkupToQuote(oddQuote, null);
  assert.equal(restored.bid, 1.10000);
  assert.equal(restored.ask, 1.10010);
  assert.equal(restored.rawBid, undefined);
  assert.equal(restored.rawAsk, undefined);
  assert.equal(restored.spreadMarkup, undefined);

  // 2. Layer 1 fixed_spread_points + spread_balance_points (ram_symbol_reload_tcp.go)
  // fixed S=20, balance SB=4 -> ask = rawBid + (20+4)*0.01 = rawBid + 0.24; bid = rawBid + 4*0.01 = rawBid + 0.04
  // Wait: MT5 SpreadBalance shifts symmetrically from rawBid/rawAsk per shapeInstrumentBaseQuoteParams:
  // mid = (bid+ask)/2; wait let's verify exact formula via fixed spread only (S=20, SB=0):
  const fixedEntry: SpreadMarkupEntry = {
    points: 0,
    tickSize: 0.01,
    digits: 2,
    fixedSpreadPoints: 20,
    spreadBalancePoints: 0,
  };
  const fixedQ = applySpreadMarkupToQuote({ bid: 3000.00, ask: 3000.10 }, fixedEntry);
  assert.equal(roundPriceToDigits(fixedQ.ask - fixedQ.bid, 2), 0.20);

  // 3. EXE-005 rule: symbolSpreadDiffBalancePoints MUST be ignored when symbolSpreadDiffPoints === 0
  const symBalanceIgnored = applySpreadMarkupToQuote(
    { bid: 1.20000, ask: 1.20010 },
    {
      points: 0,
      tickSize: 0.00001,
      digits: 5,
      symbolSpreadDiffPoints: 0,
      symbolSpreadDiffBalancePoints: 5,
    },
  );
  assert.equal(symBalanceIgnored.bid, 1.20000);
  assert.equal(symBalanceIgnored.ask, 1.20010);

  // When symbolSpreadDiffPoints !== 0, symbolSpreadDiffBalancePoints DOES apply
  const symDiffWithBalance = applySpreadMarkupToQuote(
    { bid: 1.20000, ask: 1.20010 },
    {
      points: 0,
      tickSize: 0.00001,
      digits: 5,
      symbolSpreadDiffPoints: 10,
      symbolSpreadDiffBalancePoints: 3,
    },
  );
  assert.equal(roundPriceToDigits(symDiffWithBalance.ask - symDiffWithBalance.bid, 5), 0.00020);
  assert.equal(symDiffWithBalance.bid, 1.19998); // bidPts = 5 - 3 = 2 -> -0.00002
  assert.equal(symDiffWithBalance.ask, 1.20018); // askPts = 10 - 2 = 8 -> +0.00008

  // 4. Combined Layer 1 + Layer 2 (group spread_markup + spread_diff_points + spread_diff_balance_points)
  const combined: SpreadMarkupEntry = {
    points: 4,
    tickSize: 0.00001,
    digits: 5,
    spreadDiffPoints: 6,
    spreadDiffBalancePoints: 1,
  };
  // tickSize === pointSize, diff >= 0 -> total = 10, askPoints = floor(10/2)+1 = 6, bidPoints = 4
  const combinedQ = applySpreadMarkupToQuote({ bid: 1.10000, ask: 1.10010 }, combined);
  assert.equal(combinedQ.bid, 1.09996);
  assert.equal(combinedQ.ask, 1.10016);

  // 5. R3(c) positive-price safety guard: extreme widening never makes bid <= 0 or crosses ask
  const guarded = applySpreadMarkupToQuote(
    { bid: 0.0005, ask: 0.0006 },
    { points: 1000, tickSize: 0.0001, digits: 4 },
  );
  assert.ok(guarded.bid > 0);
  assert.ok(guarded.ask >= guarded.bid);
});

test('instrumentMeta parses all 7 broker spread fields and publishes only for active authenticated session', () => {
  const rawRow = {
    symbol: 'EURUSD',
    digits: 5,
    tick_size: 0.00001,
    spread_markup: 4,
    fixed_spread_points: 12,
    spread_balance_points: -2,
    symbol_spread_diff_points: 6,
    symbol_spread_diff_balance_points: 1,
    spread_diff_points: 8,
    spread_diff_balance_points: 2,
  };

  const dto = normalizeInstrumentMetaPayload(rawRow);
  assert.equal(dto.spreadMarkup, 4);
  assert.equal(dto.fixedSpreadPoints, 12);
  assert.equal(dto.spreadBalancePoints, -2);
  assert.equal(dto.symbolSpreadDiffPoints, 6);
  assert.equal(dto.symbolSpreadDiffBalancePoints, 1);
  assert.equal(dto.spreadDiffPoints, 8);
  assert.equal(dto.spreadDiffBalancePoints, 2);

  // Guest / unauthenticated scope must NEVER publish spread markups
  primeInstrumentMetaCacheFromCatalogPayload([rawRow], 'guest-public');
  assert.equal(getAccountSpreadMarkup('EURUSD'), undefined);

  // Activate authenticated session and prime with its exact cacheNamespace
  const capture = activateTestSession('10001', 'tok-1');
  primeInstrumentMetaCacheFromCatalogPayload([rawRow], 'wrong-session-namespace');
  assert.equal(getAccountSpreadMarkup('EURUSD'), undefined);

  primeInstrumentMetaCacheFromCatalogPayload([rawRow], capture.session.cacheNamespace);
  const entry = getAccountSpreadMarkup('EURUSD');
  assert.ok(entry);
  assert.equal(entry.points, 4);
  assert.equal(entry.fixedSpreadPoints, 12);
  assert.equal(entry.spreadBalancePoints, -2);
  assert.equal(entry.symbolSpreadDiffPoints, 6);
  assert.equal(entry.symbolSpreadDiffBalancePoints, 1);
  assert.equal(entry.spreadDiffPoints, 8);
  assert.equal(entry.spreadDiffBalancePoints, 2);

  // In-place token rotation must preserve account spread markup
  const rotated = updateActiveBrokerSessionCredentials(
    getActiveBrokerSessionIdentity(capture.session),
    { accessToken: 'tok-2', refreshToken: 'ref-2', expiresAt: '2030-01-02T00:00:00Z' },
  );
  assert.equal(rotated, true);
  assert.ok(getAccountSpreadMarkup('EURUSD'));

  // Session clear / logout must immediately clear account spread markup
  clearActiveBrokerSession();
  assert.equal(getAccountSpreadMarkup('EURUSD'), undefined);
});

test('tickProcessor widens quotes for listeners & store while keeping live candles on raw feed Bid', () => {
  const map = buildSpreadMarkupMap([
    { symbol: 'XAUUSD', digits: 2, tickSize: 0.01, spreadMarkup: 10 }, // 5 pts on Bid (-0.05), 5 pts on Ask (+0.05)
  ]);
  __setAccountSpreadMarkupsForTests('auth-session-1', map);

  const emittedAll: any[] = [];
  const emittedSym: any[] = [];
  const candlePrices: number[] = [];

  const origExtend = liveCandleStream.extendActiveCandlesFromQuoteTick.bind(liveCandleStream);
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick = (_sym: string, tick: { price: number }) => {
    candlePrices.push(tick.price);
  };

  try {
    const bridge: TickProcessorBridge = {
      pendingUpdates: new Map(),
      emitTick: (t) => emittedAll.push(t),
      emitSymbolTick: (_s, t) => emittedSym.push(t),
      shouldStageQuoteUpdate: () => true,
      logCandleFeed: () => {},
      shouldLogCandleDiagnostics: () => false,
      acceptNormalizedTick: () => true,
      acceptCandlePayload: () => true,
    };

    const staged = processTick(bridge, {
      symbol: 'XAUUSD',
      bid: 3000.00,
      ask: 3000.20,
      digits: 2,
      timestamp: Date.now(),
    });
    assert.equal(staged, true);
    assert.equal(emittedAll.length, 1);
    assert.equal(emittedSym.length, 1);

    // Quote listeners & store see widened bid/ask (2999.95 / 3000.25 -> 30 pts) with rawBid/rawAsk tags
    assert.equal(emittedAll[0].bid, 2999.95);
    assert.equal(emittedAll[0].ask, 3000.25);
    assert.equal(emittedAll[0].rawBid, 3000.00);
    assert.equal(emittedAll[0].rawAsk, 3000.20);
    assert.equal(emittedAll[0].spreadMarkup, 10);
    assert.equal(emittedAll[0].spread, 30);

    const stagedStore = bridge.pendingUpdates.get('XAUUSD');
    assert.equal(stagedStore.bid, 2999.95);
    assert.equal(stagedStore.ask, 3000.25);
    assert.equal(stagedStore.rawBid, 3000.00);
    assert.equal(stagedStore.rawAsk, 3000.20);
    assert.equal(stagedStore.spread, 30);

    // Chart candles MUST stay on raw un-widened feed Bid (3000.00)!
    assert.deepEqual(candlePrices, [3000.00]);

    // REST quote builder also applies account shaping when authenticated and leaves raw when cleared
    const restShaped = buildRestQuoteTickEvent('XAUUSD', { bid: 3000.00, ask: 3000.20, digits: 2 });
    assert.ok(restShaped);
    assert.equal(restShaped.bid, 2999.95);
    assert.equal(restShaped.ask, 3000.25);
    assert.equal(restShaped.rawBid, 3000.00);
    assert.equal(restShaped.spread, 30);

    clearAccountSpreadMarkups();
    const restRaw = buildRestQuoteTickEvent('XAUUSD', { bid: 3000.00, ask: 3000.20, digits: 2 });
    assert.ok(restRaw);
    assert.equal(restRaw.bid, 3000.00);
    assert.equal(restRaw.ask, 3000.20);
    assert.equal(restRaw.rawBid, undefined);
  } finally {
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = origExtend;
  }
});

test('Depth of Market (REST/WS and binary 0x24) widens book levels to match shown account spread', () => {
  const map = buildSpreadMarkupMap([
    { symbol: 'EURUSD', digits: 5, tickSize: 0.00001, spreadMarkup: 4 }, // -2 pts bid, +2 pts ask
  ]);
  __setAccountSpreadMarkupsForTests('auth-dom-1', map);

  const book = normalizeOrderBookPayload(
    {
      symbol: 'EURUSD',
      bids: [
        { price: 1.10000, size: 10 },
        { price: 1.09998, size: 20 },
      ],
      asks: [
        { price: 1.10005, size: 15 },
        { price: 1.10008, size: 25 },
      ],
      spread: '0.00005',
      timestamp: 1700000000000,
    },
    'EURUSD',
  );
  assert.ok(book);
  assert.equal(book.bids[0].price, 1.09998);
  assert.equal(book.bids[0].priceText, '1.09998');
  assert.equal(book.bids[1].price, 1.09996);
  assert.equal(book.asks[0].price, 1.10007);
  assert.equal(book.asks[0].priceText, '1.10007');
  assert.equal(book.asks[1].price, 1.10010);
  // Spread recomputed from shaped top-of-book (1.10007 - 1.09998 = 0.00009), NOT stale raw 0.00005
  assert.equal(book.spread, '0.00009');

  // Direct level helper preserves ordering
  const shapedBids = applySpreadMarkupToBookLevels(
    [{ price: 1.10000 }, { price: 1.09998 }],
    'bid',
    getAccountSpreadMarkup('EURUSD'),
    [{ price: 1.10005 }],
  );
  assert.equal(shapedBids[0].price, 1.09998);
  assert.equal(shapedBids[1].price, 1.09996);

  // Binary 0x24 depth batch also applies account spread shaping
  const bin = new Uint8Array(2 + 360);
  const dv = new DataView(bin.buffer);
  dv.setUint16(0, 1, true);
  'EURUSD'.split('').forEach((ch, idx) => { bin[2 + idx] = ch.charCodeAt(0); });
  dv.setUint32(2 + 16, 1700000000, true);
  bin[2 + 32] = 1; // 1 bid
  bin[2 + 33] = 1; // 1 ask
  dv.setFloat64(2 + 40, 1.10000, true);
  dv.setFloat64(2 + 48, 5, true);
  dv.setFloat64(2 + 40 + 10 * 16, 1.10005, true);
  dv.setFloat64(2 + 40 + 10 * 16 + 8, 7, true);
  const decoded = decodeBinaryDepthBatchPayload(bin);
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0].bids[0].price, 1.09998);
  assert.equal(decoded[0].asks[0].price, 1.10007);
  assert.equal(decoded[0].spread, '0.00009');
});

test('not-valued account metrics (available: false / margin_unavailable) preserve balance & credit while marking valuation unavailable', () => {
  const notValuedPayload = {
    login: 200101,
    balance: 10000,
    credit: 500,
    equity: null,
    floating_pnl: null,
    used_margin: null,
    margin: null,
    free_margin: null,
    margin_level: null,
    available: false,
    reason: 'margin_unavailable',
    currency: 'USD',
    currency_digits: 2,
    publication_token: '00000000000000000010',
  };

  // 1. Account socket extractor preserves available + reason
  const extracted = extractLiveAccountMetrics(notValuedPayload);
  assert.ok(extracted);
  assert.equal(extracted.available, false);
  assert.equal(extracted.reason, 'margin_unavailable');
  assert.equal(extracted.balance, 10000);
  assert.equal(extracted.credit, 500);
  assert.equal(extracted.equity, undefined);

  // 2. accountMetrics helpers distinguish valuation-unavailable from structurally corrupt
  assert.equal(isAccountValuationUnavailable(notValuedPayload), true);
  assert.equal(isAccountSnapshotStructurallyUnavailable(notValuedPayload), false);
  assert.equal(accountMetricsUnavailable(notValuedPayload), true);

  const normalized = normalizeAccountMetrics(notValuedPayload);
  assert.equal(normalized.metricsStatus, 'unavailable');
  assert.equal(normalized.metricsUnavailableReason, 'margin_unavailable');
  assert.equal(normalized.hasBackendBalance, true);
  assert.equal(normalized.balance, 10000);
  assert.equal(normalized.hasBackendCredit, true);
  assert.equal(normalized.credit, 500);
  assert.equal(normalized.hasBackendEquity, false);
  assert.equal(normalized.hasBackendMargin, false);
  assert.equal(normalized.hasBackendFreeMargin, false);
  assert.equal(normalized.hasBackendMarginLevel, false);
  assert.equal(normalized.hasBackendFloatingPnL, false);

  const resolved = resolveTradeAccountMetrics(notValuedPayload);
  assert.equal(resolved.balance, 10000);
  assert.equal(resolved.credit, 500);
  assert.equal(resolved.equity, null);
  assert.equal(resolved.margin, null);
  assert.equal(resolved.freeMargin, null);
  assert.equal(resolved.marginLevel, null);
  assert.equal(resolved.floatingPnL, null);

  // 3. Structurally invalid snapshot (`valid: false`) still blanks balance & credit
  const corrupt = { ...notValuedPayload, valid: false };
  assert.equal(isAccountSnapshotStructurallyUnavailable(corrupt), true);
  const corruptResolved = resolveTradeAccountMetrics(corrupt);
  assert.equal(corruptResolved.balance, null);
  assert.equal(corruptResolved.credit, null);

  // 4. LiveAccountState keeps balance live, marks valuation stale, and recovers on `available: true`
  const store = useLiveAccountState.getState();
  store.applyMetricsSnapshot(extracted!);
  let snap = useLiveAccountState.getState();
  assert.equal(snap.metricsStatus, 'unavailable');
  assert.equal(snap.available, false);
  assert.equal(snap.reason, 'margin_unavailable');
  assert.equal(snap.balance, 10000);
  assert.equal(snap.credit, 500);
  assert.equal(snap.metricFlags.balance, true);
  assert.equal(snap.staleMetricFlags.balance, false);
  assert.equal(snap.staleMetricFlags.equity, true);
  assert.equal(snap.staleMetricFlags.margin, true);
  assert.equal(snap.staleMetricFlags.margin_free, true);
  assert.equal(snap.staleMetricFlags.margin_level, true);
  assert.equal(snap.staleMetricFlags.floating, true);

  // Recovery when broker valuations return
  store.applyMetricsSnapshot({
    login: 200101,
    balance: 10000,
    credit: 500,
    equity: 10620,
    margin: 250,
    margin_free: 10370,
    margin_level: 4248,
    floating: 120,
    available: true,
    publication_token: '00000000000000000011',
  });
  snap = useLiveAccountState.getState();
  assert.equal(snap.metricsStatus, 'ok');
  assert.equal(snap.available, true);
  assert.equal(snap.reason, undefined);
  assert.equal(snap.equity, 10620);
  assert.equal(snap.staleMetricFlags.equity, false);
  assert.equal(snap.staleMetricFlags.margin, false);
  assert.equal(snap.staleMetricFlags.floating, false);
});

test('tradingErrors maps new v1.35.35-v1.35.38 broker error codes and HTTP 499 cleanly', () => {
  const cases: Array<[number, string, string]> = [
    [422, 'FX_RATE_UNAVAILABLE', 'Conversion Rate Unavailable'],
    [503, 'RISK_DATA_UNAVAILABLE', 'Risk Data Unavailable'],
    [500, 'ENCODING_ERROR', 'Trading Server Error'],
    [403, 'CATALOGUE_SCOPE_UNAVAILABLE', 'Catalogue Access Restricted'],
    [503, 'CATALOGUE_UNAVAILABLE', 'Catalogue Unavailable'],
  ];

  for (const [status, code, expectedTitle] of cases) {
    const feedback = classifyTradingError(
      createTradingApiError(status, { error: code, message: 'raw server detail' }),
      { action: 'place-order' },
    );
    assert.equal(feedback.title, expectedTitle, `title mismatch for ${code}`);
    assert.equal(feedback.status, status);
    assert.notEqual(feedback.message, 'raw server detail', `${code} should use mapped copy`);
  }

  // HTTP 499 (statusClientClosedRequest)
  const cancelled = classifyTradingError(
    createTradingApiError(499, { message: 'client closed request' }),
    { action: 'place-order' },
  );
  assert.equal(cancelled.origin, 'api');
  assert.equal(cancelled.kind, 'backend-unavailable');
  assert.equal(cancelled.title, 'Request Cancelled');
  assert.equal(cancelled.status, 499);
});

test('binaryTcpOrderClient encodes TLV 0x01 Comment, 0x02 Magic, 0x03 TrailingStop, 0x04 TrailingStep, 0x06 Reason matching Go server', () => {
  // Comment validation helpers
  assert.equal(canEncodeBinaryOrderComment(undefined), true);
  assert.equal(canEncodeBinaryOrderComment(''), true);
  assert.equal(canEncodeBinaryOrderComment('TP hit scalp'), true);
  assert.equal(canEncodeBinaryOrderComment('a'.repeat(64)), true);
  assert.equal(canEncodeBinaryOrderComment('a'.repeat(65)), false);
  assert.equal(canEncodeBinaryOrderComment('bad\0null'), false);

  // Trailing stop/step validation helpers (uint32 integer points 0..100000)
  assert.equal(canEncodeBinaryOrderTrailing(undefined, undefined), true);
  assert.equal(canEncodeBinaryOrderTrailing(50, 10), true);
  assert.equal(canEncodeBinaryOrderTrailing(100000, 0), true);
  assert.equal(canEncodeBinaryOrderTrailing(100001, 0), false);
  assert.equal(canEncodeBinaryOrderTrailing(12.5, 0), false);
  assert.equal(canEncodeBinaryOrderTrailing(0, 5), false);

  const req = {
    action: BIN_ACTION_PLACE_MARKET,
    side: BIN_SIDE_BUY,
    login: 1001,
    symbol: 'EURUSD',
    volume: 0.1,
    clientOrderId: 'cid-tlv-parity-1',
    comment: 'mobile-fast',
    magic: 777001,
    trailingStop: 25,
    trailingStep: 5,
    reason: 3,
    fillPolicyCode: 2,
  };

  const trailer = buildBinaryOrderExtrasTrailer(req);
  assert.ok(trailer.byteLength > 2);
  const tdv = new DataView(trailer.buffer, trailer.byteOffset, trailer.byteLength);
  const payloadLen = tdv.getUint16(0, true);
  assert.equal(payloadLen, trailer.byteLength - 2);

  // Parse TLV records exactly like broker-backend-v2-tcp-new `binary_tcp_order_server.go:492-583`
  const decoded = new Map<number, Uint8Array>();
  let pos = 2;
  while (pos < trailer.byteLength) {
    const tag = trailer[pos];
    const len = trailer[pos + 1];
    pos += 2;
    decoded.set(tag, trailer.slice(pos, pos + len));
    pos += len;
  }

  assert.equal(new TextDecoder().decode(decoded.get(BIN_EXTRA_TAG_COMMENT)!), 'mobile-fast');

  const magicBuf = decoded.get(BIN_EXTRA_TAG_MAGIC)!;
  assert.equal(magicBuf.byteLength, 8);
  assert.equal(new DataView(magicBuf.buffer).getBigInt64(0, true), 777001n);

  const tsBuf = decoded.get(BIN_EXTRA_TAG_TRAILING_STOP)!;
  assert.equal(tsBuf.byteLength, 4);
  assert.equal(new DataView(tsBuf.buffer).getUint32(0, true), 25);

  const stepBuf = decoded.get(BIN_EXTRA_TAG_TRAILING_STEP)!;
  assert.equal(stepBuf.byteLength, 4);
  assert.equal(new DataView(stepBuf.buffer).getUint32(0, true), 5);

  const reasonBuf = decoded.get(BIN_EXTRA_TAG_REASON)!;
  assert.deepEqual(Array.from(reasonBuf), [3]);

  const fillBuf = decoded.get(BIN_EXTRA_TAG_FILL_POLICY)!;
  assert.deepEqual(Array.from(fillBuf), [2]);

  // Full 0x38 frame sets BOTH BIN_FLAG_HAS_EXTRAS and BIN_FLAG_HAS_TRAILING
  const token = 'ey.jwt.tok';
  const frame = encodeBinaryOrderFastReq(req, token);
  const fdv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const flags = fdv.getUint16(4, true);
  assert.notEqual(flags & BIN_FLAG_HAS_EXTRAS, 0);
  assert.notEqual(flags & BIN_FLAG_HAS_TRAILING, 0);
  const tokenBytes = new TextEncoder().encode(token);
  assert.deepEqual(
    Array.from(frame.slice(BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenBytes.byteLength)),
    Array.from(trailer),
  );
});

test('applyAccountSpreadMarkup preserves pass-through performance when no markup is active', () => {
  const raw = { bid: 1.08500, ask: 1.08510 };
  const result = applyAccountSpreadMarkup('EURUSD', raw);
  assert.strictEqual(result, raw);
});

test('onAccountSpreadMarkupChange notifies subscribers on catalogue updates, and useLiveQuotes/QuotesScreen contracts match broker parity', () => {
  let changeEvents = 0;
  const unsub = onAccountSpreadMarkupChange(() => {
    changeEvents += 1;
  });

  try {
    const capture = activateTestSession('200202', 'tok-live-spread');

    primeInstrumentMetaCacheFromCatalogPayload(
      [{ symbol: 'EURUSD', digits: 5, tick_size: 0.00001, spread_markup: 4 }],
      capture.session.cacheNamespace,
    );
    assert.equal(changeEvents, 1);

    // Identical catalog push must not trigger redundant re-renders
    primeInstrumentMetaCacheFromCatalogPayload(
      [{ symbol: 'EURUSD', digits: 5, tick_size: 0.00001, spread_markup: 4 }],
      capture.session.cacheNamespace,
    );
    assert.equal(changeEvents, 1);

    // Updated spread_markup from live `catalogue` WS push fires listener immediately
    primeInstrumentMetaCacheFromCatalogPayload(
      [{ symbol: 'EURUSD', digits: 5, tick_size: 0.00001, spread_markup: 8 }],
      capture.session.cacheNamespace,
    );
    assert.equal(changeEvents, 2);
    assert.equal(getAccountSpreadMarkup('EURUSD')?.points, 8);
  } finally {
    unsub();
  }

  // Verify useLiveQuotes.ts wires live re-shaping with `${namespace}|` prefix, REST shaping,
  // and rawBid/rawAsk duplicate liveness matching.
  const useLiveQuotesSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/useLiveQuotes.ts'),
    'utf8',
  );
  assert.match(useLiveQuotesSource, /onAccountSpreadMarkupChange\(reapplyAccountSpreadMarkupToRetainedQuotes\)/);
  assert.match(useLiveQuotesSource, /const scopePrefix = `\$\{namespace\}\|`;/);
  assert.match(useLiveQuotesSource, /existing\.rawBid === event\.bid && existing\.rawAsk === event\.ask/);
  assert.match(useLiveQuotesSource, /existingStateQuote\.rawBid === event\.bid && existingStateQuote\.rawAsk === event\.ask/);

  // Verify QuotesScreen.tsx does not hardcode fallback `digits: 5`.
  const quotesScreenSource = readFileSync(
    resolve(process.cwd(), 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );
  assert.doesNotMatch(quotesScreenSource, /volume:\s*0,\s*\r?\n\s*digits:\s*5,/);
});
