import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  BIN_ACTION_PLACE_MARKET,
  BIN_EXTRA_TAG_PRICE_DEVIATION,
  BIN_FLAG_HAS_EXTRAS,
  BIN_FLAG_HAS_PRICE,
  BIN_RESP_TAG_DEALER_ASK,
  BIN_RESP_TAG_DEALER_BID,
  BIN_RESP_TAG_QUOTED_REQ_ID,
  BIN_RESP_TAG_RETCODE,
  BIN_SIDE_BUY,
  BIN_SUBTYPE_MARKET,
  BINARY_ORDER_REQ_HEADER_SIZE,
  BINARY_ORDER_RESP_HEADER_SIZE,
  buildBinaryOrderExtrasTrailer,
  buildBinaryOrderResponseBody,
  decodeBinaryOrderFastResp,
  encodeBinaryOrderFastReq,
} from '../../api/binaryTcpOrderClient';
import { normalizeInstrumentMetaPayload } from '../../api/instrumentMeta';
import {
  RequestQuoteApiError,
  clampRequestQuoteTimeoutMs,
  confirmRequestQuote,
  requestQuote,
} from '../../api/orders/requestQuote';
import { createTradingApiError } from '../../api/tradingErrors';
import {
  clampDeviationPoints,
  extractRequoteDetails,
  isExecutionModeSupported,
  isLocalBinaryBridgeUrl,
  normalizeSymbolExecutionMode,
  parseDeviationPoints,
  resolveExecutionModeLabel,
  resolveInstrumentExecutionMode,
  resolveSupportedFillPoliciesForExecutionMode,
} from './executionMode';

test('execution mode normalization maps numeric codes, string aliases, empty defaults, and unknown values', () => {
  assert.equal(normalizeSymbolExecutionMode(0), 'request');
  assert.equal(normalizeSymbolExecutionMode('0'), 'request');
  assert.equal(normalizeSymbolExecutionMode('request'), 'request');
  assert.equal(normalizeSymbolExecutionMode('REQUEST_EXECUTION'), 'request');

  assert.equal(normalizeSymbolExecutionMode(1), 'instant');
  assert.equal(normalizeSymbolExecutionMode('1'), 'instant');
  assert.equal(normalizeSymbolExecutionMode('instant'), 'instant');
  assert.equal(normalizeSymbolExecutionMode('Instant_Execution'), 'instant');

  assert.equal(normalizeSymbolExecutionMode(2), 'market');
  assert.equal(normalizeSymbolExecutionMode('2'), 'market');
  assert.equal(normalizeSymbolExecutionMode('market'), 'market');
  assert.equal(normalizeSymbolExecutionMode('market_override'), 'market');

  assert.equal(normalizeSymbolExecutionMode(3), 'exchange');
  assert.equal(normalizeSymbolExecutionMode('3'), 'exchange');
  assert.equal(normalizeSymbolExecutionMode('exchange'), 'exchange');

  assert.equal(normalizeSymbolExecutionMode(undefined), 'market');
  assert.equal(normalizeSymbolExecutionMode(null), 'market');
  assert.equal(normalizeSymbolExecutionMode(''), 'market');
  assert.equal(normalizeSymbolExecutionMode('   '), 'market');

  assert.equal(normalizeSymbolExecutionMode(99), 'unsupported');
  assert.equal(normalizeSymbolExecutionMode('rfq_custom'), 'unsupported');
  assert.equal(normalizeSymbolExecutionMode(Number.NaN), 'unsupported');
});

test('normalizeInstrumentMetaPayload and resolveInstrumentExecutionMode support all backend aliases', () => {
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', execution_mode: 0 }).executionMode, 'request');
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', executionMode: 'instant' }).executionMode, 'instant');
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', trade_exemode: 'market_override' }).executionMode, 'market');
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', tradeExeMode: 3 }).executionMode, 'exchange');
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', trade_execution: '' }).executionMode, 'market');
  assert.equal(normalizeInstrumentMetaPayload({ symbol: 'EURUSD', tradeExecution: 'custom_mode' }).executionMode, 'unsupported');

  const omitted = normalizeInstrumentMetaPayload({ symbol: 'EURUSD' });
  assert.equal(omitted.executionMode, undefined);
  assert.equal(resolveInstrumentExecutionMode(omitted), 'market');
  assert.equal(resolveInstrumentExecutionMode({ trade_exemode: 1 }), 'instant');
  assert.equal(resolveInstrumentExecutionMode(null), 'market');

  assert.equal(resolveExecutionModeLabel('request'), 'Request Execution');
  assert.equal(resolveExecutionModeLabel('instant'), 'Instant Execution');
  assert.equal(resolveExecutionModeLabel('market'), 'Market Execution');
  assert.equal(resolveExecutionModeLabel('exchange'), 'Exchange Execution');
  assert.equal(resolveExecutionModeLabel('unsupported'), 'Unsupported Execution');

  assert.equal(isExecutionModeSupported('request'), true);
  assert.equal(isExecutionModeSupported('instant'), true);
  assert.equal(isExecutionModeSupported('market'), true);
  assert.equal(isExecutionModeSupported('exchange'), true);
  assert.equal(isExecutionModeSupported('unsupported'), false);
});

test('parseDeviationPoints and clampDeviationPoints enforce 0..10000 integer bounds', () => {
  assert.equal(parseDeviationPoints(undefined), 0);
  assert.equal(parseDeviationPoints(null), 0);
  assert.equal(parseDeviationPoints(''), 0);
  assert.equal(parseDeviationPoints('   '), 0);
  assert.equal(parseDeviationPoints('0'), 0);
  assert.equal(parseDeviationPoints('25'), 25);
  assert.equal(parseDeviationPoints(10000), 10000);
  assert.equal(parseDeviationPoints('10000'), 10000);

  assert.equal(parseDeviationPoints(-1), null);
  assert.equal(parseDeviationPoints(10001), null);
  assert.equal(parseDeviationPoints('10001'), null);
  assert.equal(parseDeviationPoints('12.5'), null);
  assert.equal(parseDeviationPoints(12.5), null);
  assert.equal(parseDeviationPoints('abc'), null);

  assert.equal(clampDeviationPoints(-50), 0);
  assert.equal(clampDeviationPoints(42.9), 42);
  assert.equal(clampDeviationPoints(20000), 10000);
  assert.equal(clampDeviationPoints(Number.NaN), 0);
});

test('Exchange execution forbids BOC on market orders while permitting valid exchange fill policies', () => {
  assert.deepEqual(
    resolveSupportedFillPoliciesForExecutionMode({ fill_flags: 15, execution_mode: 'exchange' }, 'Market Execution'),
    ['FOK', 'IOC', 'RETURN'],
  );
  assert.deepEqual(
    resolveSupportedFillPoliciesForExecutionMode({ fill_flags: 8, execution_mode: 'exchange' }, 'Market Execution'),
    ['FOK', 'IOC', 'RETURN'],
  );
  assert.deepEqual(
    resolveSupportedFillPoliciesForExecutionMode({ fill_flags: 15, execution_mode: 'exchange' }, 'Buy Limit'),
    ['FOK', 'IOC', 'RETURN', 'BOC'],
  );
});

test('extractRequoteDetails detects REQUOTE, PRICE_CHANGED, 10004, and 10020 with dealer quotes', () => {
  const requoteErr = createTradingApiError(409, {
    error: 'REQUOTE',
    retcode: 10004,
    dealer_bid: 1.09512,
    dealer_ask: 1.09534,
    quoted_req_id: 77,
    message: 'New quote offered',
  });
  assert.deepEqual(extractRequoteDetails(requoteErr), {
    code: 'REQUOTE',
    retcode: 10004,
    bid: 1.09512,
    ask: 1.09534,
    quotedReqId: 77,
    message: 'New quote offered',
  });

  const priceChangedErr = createTradingApiError(409, {
    code: '10020',
    new_price: 2345.67,
  });
  assert.deepEqual(extractRequoteDetails(priceChangedErr), {
    code: 'PRICE_CHANGED',
    price: 2345.67,
  });

  assert.equal(
    extractRequoteDetails(createTradingApiError(400, { error: 'INSUFFICIENT_MARGIN' })),
    null,
  );
  assert.equal(extractRequoteDetails(null), null);
});

test('0x38 TLV 0x13 priceDeviation + BIN_FLAG_HAS_PRICE and 0x39 dealerBid/dealerAsk round-trip cleanly', () => {
  const trailer = buildBinaryOrderExtrasTrailer({
    action: BIN_ACTION_PLACE_MARKET,
    price: 1.09525,
    priceDeviation: 35,
  });
  assert.equal(trailer.byteLength, 2 + 1 + 1 + 8);
  const tdv = new DataView(trailer.buffer, trailer.byteOffset, trailer.byteLength);
  assert.equal(tdv.getUint16(0, true), 10);
  assert.equal(trailer[2], BIN_EXTRA_TAG_PRICE_DEVIATION);
  assert.equal(trailer[3], 8);
  assert.equal(tdv.getBigUint64(4, true), 35n);

  const reqBytes = encodeBinaryOrderFastReq(
    {
      action: BIN_ACTION_PLACE_MARKET,
      side: BIN_SIDE_BUY,
      subType: BIN_SUBTYPE_MARKET,
      login: 9003,
      volume: '0.10',
      price: 1.09525,
      priceDeviation: 35,
      symbol: 'EURUSD',
      clientOrderId: 'ord-instant-1',
    },
    'jwt.token.value',
  );
  const reqDv = new DataView(reqBytes.buffer, reqBytes.byteOffset, reqBytes.byteLength);
  const flags = reqDv.getUint16(4, true);
  assert.notEqual(flags & BIN_FLAG_HAS_PRICE, 0);
  assert.notEqual(flags & BIN_FLAG_HAS_EXTRAS, 0);
  assert.equal(reqDv.getFloat64(32, true), 1.09525);
  const tokenLen = reqDv.getUint16(BINARY_ORDER_REQ_HEADER_SIZE, true);
  const extrasOffset = BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenLen;
  assert.equal(reqBytes[extrasOffset + 2], BIN_EXTRA_TAG_PRICE_DEVIATION);
  assert.equal(reqDv.getBigUint64(extrasOffset + 4, true), 35n);

  // Build 0x39 error frame with TLV 0x20 retcode, 0x21 quotedReqId, 0x22 dealerBid, 0x23 dealerAsk
  const errBytes = new TextEncoder().encode('REQUOTE');
  const msgBytes = new TextEncoder().encode('Requoted by dealer');
  const tlvSize = (2 + 4) + (2 + 8) + (2 + 8) + (2 + 8);
  const respBuf = new Uint8Array(
    BINARY_ORDER_RESP_HEADER_SIZE + 2 + errBytes.byteLength + 2 + msgBytes.byteLength + tlvSize,
  );
  const respDv = new DataView(respBuf.buffer);
  respDv.setUint8(0, 1);
  respDv.setUint8(1, BIN_ACTION_PLACE_MARKET);
  respDv.setUint16(2, 409, true);
  respBuf.set(new TextEncoder().encode('EURUSD'), 80);
  respBuf.set(new TextEncoder().encode('ord-instant-1'), 96);

  let off = BINARY_ORDER_RESP_HEADER_SIZE;
  respDv.setUint16(off, errBytes.byteLength, true);
  off += 2;
  respBuf.set(errBytes, off);
  off += errBytes.byteLength;
  respDv.setUint16(off, msgBytes.byteLength, true);
  off += 2;
  respBuf.set(msgBytes, off);
  off += msgBytes.byteLength;

  respBuf[off] = BIN_RESP_TAG_RETCODE;
  respBuf[off + 1] = 4;
  respDv.setUint32(off + 2, 10004, true);
  off += 6;

  respBuf[off] = BIN_RESP_TAG_QUOTED_REQ_ID;
  respBuf[off + 1] = 8;
  respDv.setBigUint64(off + 2, 88n, true);
  off += 10;

  respBuf[off] = BIN_RESP_TAG_DEALER_BID;
  respBuf[off + 1] = 8;
  respDv.setFloat64(off + 2, 1.0951, true);
  off += 10;

  respBuf[off] = BIN_RESP_TAG_DEALER_ASK;
  respBuf[off + 1] = 8;
  respDv.setFloat64(off + 2, 1.0953, true);

  const decoded = decodeBinaryOrderFastResp(respBuf);
  assert.ok(decoded);
  assert.equal(decoded.retcode, 10004);
  assert.equal(decoded.quotedReqId, 88);
  assert.equal(decoded.dealerBid, 1.0951);
  assert.equal(decoded.dealerAsk, 1.0953);

  const body = buildBinaryOrderResponseBody(decoded, {
    action: BIN_ACTION_PLACE_MARKET,
    clientOrderId: 'ord-instant-1',
  });
  assert.equal(body.error, 'REQUOTE');
  assert.equal(body.retcode, 10004);
  assert.equal(body.dealer_bid, 1.0951);
  assert.equal(body.dealer_ask, 1.0953);
});

test('orders/index.ts exports requestQuote / confirmRequestQuote onto ordersApi and bridge URL detector identifies local bridge', () => {
  const ordersIndexSource = readFileSync(resolve(process.cwd(), 'src/api/orders/index.ts'), 'utf8');
  assert.match(ordersIndexSource, /export\s*\{[\s\S]*confirmRequestQuote[\s\S]*requestQuote[\s\S]*\}\s*from\s*'\.\/requestQuote'/);
  assert.match(ordersIndexSource, /export const ordersApi = \{[\s\S]*requestQuote,[\s\S]*confirmRequestQuote,[\s\S]*\};/);
  assert.equal(typeof requestQuote, 'function');
  assert.equal(typeof confirmRequestQuote, 'function');
  assert.equal(typeof clampRequestQuoteTimeoutMs, 'function');
  assert.equal(typeof RequestQuoteApiError, 'function');
  assert.equal(isLocalBinaryBridgeUrl('http://127.0.0.1:18404/api/v2'), true);
  assert.equal(isLocalBinaryBridgeUrl('http://localhost:18404/api/v2'), true);
  assert.equal(isLocalBinaryBridgeUrl('https://broker.example.invalid/api/v2'), false);
});
