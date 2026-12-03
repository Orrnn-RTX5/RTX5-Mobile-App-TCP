import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BIN_ACTION_PLACE_PENDING,
  BIN_EXTRA_TAG_FILL_POLICY,
  BIN_EXTRA_TAG_TIME_TYPE,
  BIN_FLAG_HAS_EXTRAS,
  BINARY_ORDER_REQ_HEADER_SIZE,
  buildBinaryOrderExtrasTrailer,
  encodeBinaryOrderFastReq,
  encodeWsBinaryOrderFrame,
  isBinaryExtrasUnsupportedBridgeResponse,
} from './binaryTcpOrderClient';

test('buildBinaryOrderExtrasTrailer encodes 0x18 fillPolicy and 0x19 timeType TLV trailer', () => {
  const empty = buildBinaryOrderExtrasTrailer({ action: BIN_ACTION_PLACE_PENDING });
  assert.equal(empty.byteLength, 0);

  const trailer = buildBinaryOrderExtrasTrailer({
    action: BIN_ACTION_PLACE_PENDING,
    fillPolicyCode: 2, // IOC
    timeType: 3, // SPECIFIED_DAY
  });
  assert.deepEqual(
    Array.from(trailer),
    [6, 0, BIN_EXTRA_TAG_FILL_POLICY, 1, 2, BIN_EXTRA_TAG_TIME_TYPE, 1, 3],
  );
});

test('encodeBinaryOrderFastReq and encodeWsBinaryOrderFrame preserve TLV extras on HTTP, WS Mode A, and WS Mode B', () => {
  const req = {
    action: BIN_ACTION_PLACE_PENDING,
    login: 9003,
    symbol: 'EURUSD',
    volume: 0.1,
    price: 1.085,
    clientOrderId: 'ord-12345678',
    fillPolicyCode: 4, // BOC
    timeType: 3, // SPECIFIED_DAY
  };
  const token = 'test.jwt.token';
  const tokenBytes = new TextEncoder().encode(token);

  // HTTP 0x38 frame
  const httpFrame = encodeBinaryOrderFastReq(req, token);
  const httpDv = new DataView(httpFrame.buffer, httpFrame.byteOffset, httpFrame.byteLength);
  assert.notEqual(httpDv.getUint16(4, true) & BIN_FLAG_HAS_EXTRAS, 0);
  const httpBaseLen = BINARY_ORDER_REQ_HEADER_SIZE + 2 + tokenBytes.byteLength;
  assert.deepEqual(
    Array.from(httpFrame.slice(httpBaseLen)),
    [6, 0, BIN_EXTRA_TAG_FILL_POLICY, 1, 4, BIN_EXTRA_TAG_TIME_TYPE, 1, 3],
  );

  // WS Mode B frame (inline token + extras)
  const wsModeB = encodeWsBinaryOrderFrame(7, req, tokenBytes);
  const modeBDv = new DataView(wsModeB.buffer, wsModeB.byteOffset, wsModeB.byteLength);
  assert.equal(modeBDv.getUint32(0, true), 7);
  assert.notEqual(modeBDv.getUint16(8, true) & BIN_FLAG_HAS_EXTRAS, 0);
  assert.equal(modeBDv.getUint16(4 + BINARY_ORDER_REQ_HEADER_SIZE, true), tokenBytes.byteLength);
  assert.deepEqual(
    Array.from(wsModeB.slice(4 + httpBaseLen)),
    [6, 0, BIN_EXTRA_TAG_FILL_POLICY, 1, 4, BIN_EXTRA_TAG_TIME_TYPE, 1, 3],
  );

  // WS Mode A frame WITH extras encodes tokenLen=0 + TLV trailer instead of truncating at 132B
  const wsModeAWithExtras = encodeWsBinaryOrderFrame(8, req, null);
  const modeADv = new DataView(
    wsModeAWithExtras.buffer,
    wsModeAWithExtras.byteOffset,
    wsModeAWithExtras.byteLength,
  );
  assert.equal(modeADv.getUint32(0, true), 8);
  assert.equal(modeADv.getUint16(4 + BINARY_ORDER_REQ_HEADER_SIZE, true), 0);
  assert.deepEqual(
    Array.from(wsModeAWithExtras.slice(4 + BINARY_ORDER_REQ_HEADER_SIZE + 2)),
    [6, 0, BIN_EXTRA_TAG_FILL_POLICY, 1, 4, BIN_EXTRA_TAG_TIME_TYPE, 1, 3],
  );

  // WS Mode A frame WITHOUT extras stays compact 132 bytes
  const wsModeANoExtras = encodeWsBinaryOrderFrame(
    9,
    { action: BIN_ACTION_PLACE_PENDING, login: 9003, symbol: 'EURUSD' },
    null,
  );
  assert.equal(wsModeANoExtras.byteLength, 4 + BINARY_ORDER_REQ_HEADER_SIZE);
});

test('isBinaryExtrasUnsupportedBridgeResponse detects older bridge 0x0400 rejections without misclassifying broker errors', () => {
  const baseResp = {
    version: 1,
    action: BIN_ACTION_PLACE_PENDING,
    orderTicket: 0,
    positionTicket: 0,
    dealTicket: 0,
    fillPrice: 0,
    volume: 0,
    profit: 0,
    execMicros: 0,
    commission: 0,
    sl: 0,
    tp: 0,
    symbol: 'EURUSD',
    clientOrderId: 'ord-1',
  };

  assert.equal(
    isBinaryExtrasUnsupportedBridgeResponse({
      ...baseResp,
      status: 400,
      errorCode: 'INVALID_BINARY_ORDER',
      message: 'invalid or truncated binary order extras trailer',
    }),
    true,
  );
  assert.equal(
    isBinaryExtrasUnsupportedBridgeResponse({
      ...baseResp,
      status: 400,
      errorCode: 'BAD_REQUEST',
      message: 'truncated extras in binary order',
    }),
    true,
  );
  assert.equal(
    isBinaryExtrasUnsupportedBridgeResponse({
      ...baseResp,
      status: 400,
      errorCode: 'INSUFFICIENT_MARGIN',
      message: 'Not enough money',
    }),
    false,
  );
  assert.equal(
    isBinaryExtrasUnsupportedBridgeResponse({
      ...baseResp,
      status: 200,
      errorCode: '',
      message: '',
    }),
    false,
  );
});
