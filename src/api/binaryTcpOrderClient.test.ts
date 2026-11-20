// ============================================================================
// FILE: src/api/binaryTcpOrderClient.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for the Binary TCP Order Fast-Lane wire codec
//   (`encodeBinaryOrderFastReq`, `decodeBinaryOrderFastResp`, and
//   `encodePendingOrderSubType` in `src/api/binaryTcpOrderClient.ts`).
//   Verifies that:
//   - `0x38` request frames pack the exact 128-byte little-endian header plus
//     2-byte length and raw JWT token (with `Bearer ` stripped).
//   - `0x39` response frames unpack the 136-byte little-endian header plus
//     optional `errorCode` and `message` trailers, and reject truncated or
//     wrong-version buffers.
//   - All 6 pending order types map to the expected binary `side` and `subType`.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import binary protocol constants, encoder, and decoder under test
import {
  BIN_ACTION_CANCEL_PENDING,
  BIN_ACTION_CLOSE_POSITION,
  BIN_ACTION_MODIFY_PENDING,
  BIN_ACTION_MODIFY_POSITION,
  BIN_ACTION_PLACE_MARKET,
  BIN_ACTION_PLACE_PENDING,
  BIN_FLAG_CLEAR_SL,
  BIN_FLAG_CLEAR_TP,
  BIN_FLAG_HAS_EXPIRATION,
  BIN_FLAG_HAS_PRICE,
  BIN_FLAG_HAS_SL,
  BIN_FLAG_HAS_STOP_LIMIT,
  BIN_FLAG_HAS_TP,
  BIN_FLAG_PARTIAL_CLOSE,
  BIN_SIDE_BUY,
  BIN_SIDE_NONE,
  BIN_SIDE_SELL,
  BIN_SUBTYPE_BUY_LIMIT,
  BIN_SUBTYPE_BUY_STOP,
  BIN_SUBTYPE_BUY_STOP_LIMIT,
  BIN_SUBTYPE_MARKET,
  BIN_SUBTYPE_SELL_LIMIT,
  BIN_SUBTYPE_SELL_STOP,
  BIN_SUBTYPE_SELL_STOP_LIMIT,
  BINARY_ORDER_REQ_HEADER_SIZE,
  BINARY_ORDER_RESP_HEADER_SIZE,
  buildBinaryOrderResponseBody,
  decodeBinaryOrderFastResp,
  encodeBinaryOrderFastReq,
  encodePendingOrderSubType,
  executeBinaryOrderAsHttpResponse,
  executeBinaryOrderFast,
  resetBinaryOrderFastLaneSocket,
} from './binaryTcpOrderClient';
import { confirmedPositionFill } from './orders/confirmedPositionFill';
import { hasMarketPositionReconciliationConverged } from './orders/marketPositionReconciliation';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../state/activeBrokerSession';

// Verify byte-for-byte encoding of a 0x38 BinaryOrderFastReq frame
test('0x38 encodeBinaryOrderFastReq packs exact 128-byte little-endian header and stripped JWT token', () => {
  const token = 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig';
  const expectedCleanToken = 'eyJhbGciOiJIUzI1NiJ9.payload.sig';
  const encoded = encodeBinaryOrderFastReq(
    {
      action: BIN_ACTION_PLACE_MARKET,
      side: BIN_SIDE_BUY,
      subType: BIN_SUBTYPE_MARKET,
      flags: BIN_FLAG_PARTIAL_CLOSE,
      login: 5001234,
      ticket: 90005678,
      volume: 1.25,
      price: 2345.67,
      stopLimitPrice: 2340.5,
      sl: 2330.0,
      tp: 2370.0,
      expiration: 1735689600,
      symbol: ' xauusd ',
      clientOrderId: 'cid-abc-12345',
    },
    token,
  );

  // Total length must be 128-byte header + 2-byte token length + UTF-8 token bytes
  assert.equal(
    encoded.byteLength,
    BINARY_ORDER_REQ_HEADER_SIZE + 2 + expectedCleanToken.length,
  );

  // Inspect header fields via DataView
  const dv = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
  assert.equal(dv.getUint8(0), 1); // version = 1
  assert.equal(dv.getUint8(1), BIN_ACTION_PLACE_MARKET);
  assert.equal(dv.getUint8(2), BIN_SIDE_BUY);
  assert.equal(dv.getUint8(3), BIN_SUBTYPE_MARKET);

  const expectedFlags =
    BIN_FLAG_PARTIAL_CLOSE |
    BIN_FLAG_HAS_SL |
    BIN_FLAG_HAS_TP |
    BIN_FLAG_HAS_PRICE |
    BIN_FLAG_HAS_STOP_LIMIT |
    BIN_FLAG_HAS_EXPIRATION;

  assert.equal(dv.getUint16(4, true), expectedFlags);
  assert.equal(dv.getUint16(6, true), 0);
  assert.equal(dv.getBigInt64(8, true), 5001234n);
  assert.equal(dv.getBigInt64(16, true), 90005678n);
  assert.equal(dv.getFloat64(24, true), 1.25);
  assert.equal(dv.getFloat64(32, true), 2345.67);
  assert.equal(dv.getFloat64(40, true), 2340.5);
  assert.equal(dv.getFloat64(48, true), 2330.0);
  assert.equal(dv.getFloat64(56, true), 2370.0);
  assert.equal(dv.getBigInt64(64, true), 1735689600n);

  // Verify fixed 16-byte ASCII symbol slot at [72..87]
  const symbolBytes = encoded.subarray(72, 88);
  const symbolStr = new TextDecoder().decode(symbolBytes).replace(/\0+$/, '');
  assert.equal(symbolStr, 'XAUUSD');

  // Verify fixed 40-byte ASCII clientOrderId slot at [88..127]
  const cidBytes = encoded.subarray(88, 128);
  const cidStr = new TextDecoder().decode(cidBytes).replace(/\0+$/, '');
  assert.equal(cidStr, 'cid-abc-12345');

  // Verify variable-length token trailer at [128..]
  const tokenLen = dv.getUint16(128, true);
  assert.equal(tokenLen, expectedCleanToken.length);
  const decodedToken = new TextDecoder().decode(encoded.subarray(130, 130 + tokenLen));
  assert.equal(decodedToken, expectedCleanToken);
});

// Verify byte-for-byte decoding of a 0x39 BinaryOrderFastResp frame
test('0x39 decodeBinaryOrderFastResp unpacks 136-byte header and optional errorCode/message trailer', () => {
  const errorCode = 'MARKET_CLOSED';
  const message = 'Market is currently closed for XAUUSD';
  const errBytes = new TextEncoder().encode(errorCode);
  const msgBytes = new TextEncoder().encode(message);

  const totalLen = BINARY_ORDER_RESP_HEADER_SIZE + 2 + errBytes.byteLength + 2 + msgBytes.byteLength;
  const buf = new Uint8Array(totalLen);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  dv.setUint8(0, 1); // version = 1
  dv.setUint8(1, BIN_ACTION_CLOSE_POSITION);
  dv.setUint16(2, 200, true);
  dv.setUint32(4, 845, true); // execMicros
  dv.setBigInt64(8, 10001n, true);
  dv.setBigInt64(16, 20002n, true);
  dv.setBigInt64(24, 30003n, true);
  dv.setFloat64(32, 2350.25, true);
  dv.setFloat64(40, 0.5, true);
  dv.setFloat64(48, 125.75, true);
  dv.setFloat64(56, -3.5, true);
  dv.setFloat64(64, 2340.0, true);
  dv.setFloat64(72, 2360.0, true);

  buf.set(new TextEncoder().encode('XAUUSD'), 80);
  buf.set(new TextEncoder().encode('cid-close-99'), 96);

  let offset = BINARY_ORDER_RESP_HEADER_SIZE;
  dv.setUint16(offset, errBytes.byteLength, true);
  offset += 2;
  buf.set(errBytes, offset);
  offset += errBytes.byteLength;
  dv.setUint16(offset, msgBytes.byteLength, true);
  offset += 2;
  buf.set(msgBytes, offset);

  const decoded = decodeBinaryOrderFastResp(buf);
  assert.ok(decoded);
  assert.deepEqual(decoded, {
    version: 1,
    action: BIN_ACTION_CLOSE_POSITION,
    status: 200,
    execMicros: 845,
    orderTicket: 10001,
    positionTicket: 20002,
    dealTicket: 30003,
    fillPrice: 2350.25,
    volume: 0.5,
    profit: 125.75,
    commission: -3.5,
    sl: 2340.0,
    tp: 2360.0,
    symbol: 'XAUUSD',
    clientOrderId: 'cid-close-99',
    errorCode: 'MARKET_CLOSED',
    message: 'Market is currently closed for XAUUSD',
  });

  // Rejects truncated frames or unsupported protocol versions
  assert.equal(decodeBinaryOrderFastResp(buf.subarray(0, BINARY_ORDER_RESP_HEADER_SIZE - 1)), null);
  const badVer = new Uint8Array(buf);
  badVer[0] = 2;
  assert.equal(decodeBinaryOrderFastResp(badVer), null);
});

// Verify `encodePendingOrderSubType` mapping for all 6 pending order types
test('encodePendingOrderSubType maps all 6 pending order types to exact TCP side and subType codes', () => {
  assert.deepEqual(encodePendingOrderSubType('buy_limit'), {
    side: BIN_SIDE_BUY,
    subType: BIN_SUBTYPE_BUY_LIMIT,
  });

  assert.deepEqual(encodePendingOrderSubType('SELL_LIMIT'), {
    side: BIN_SIDE_SELL,
    subType: BIN_SUBTYPE_SELL_LIMIT,
  });

  assert.deepEqual(encodePendingOrderSubType('buy_stop'), {
    side: BIN_SIDE_BUY,
    subType: BIN_SUBTYPE_BUY_STOP,
  });

  assert.deepEqual(encodePendingOrderSubType('sell_stop'), {
    side: BIN_SIDE_SELL,
    subType: BIN_SUBTYPE_SELL_STOP,
  });

  assert.deepEqual(encodePendingOrderSubType('buy_stop_limit'), {
    side: BIN_SIDE_BUY,
    subType: BIN_SUBTYPE_BUY_STOP_LIMIT,
  });

  assert.deepEqual(encodePendingOrderSubType('sell_stop_limit'), {
    side: BIN_SIDE_SELL,
    subType: BIN_SUBTYPE_SELL_STOP_LIMIT,
  });

  assert.deepEqual(encodePendingOrderSubType('unknown'), {
    side: BIN_SIDE_NONE,
    subType: BIN_SUBTYPE_MARKET,
  });

  assert.ok(BIN_ACTION_MODIFY_POSITION > 0);
  assert.ok(BIN_ACTION_PLACE_PENDING > 0);
  assert.ok(BIN_ACTION_MODIFY_PENDING > 0);
  assert.ok(BIN_ACTION_CANCEL_PENDING > 0);
  assert.ok(BIN_FLAG_CLEAR_SL > 0);
  assert.ok(BIN_FLAG_CLEAR_TP > 0);
});

test('executeBinaryOrderAsHttpResponse reuses persistent WebSocket and produces immediately confirmable market fills', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const createdSockets: Array<{
    url: string;
    readyState: number;
    sentFrames: Uint8Array[];
    onmessage?: (ev: MessageEvent) => void;
    onopen?: () => void;
    closeCount: number;
  }> = [];

  class FakeMultiplexWebSocket {
    url: string;
    binaryType = 'blob';
    readyState = 0;
    sentFrames: Uint8Array[] = [];
    closeCount = 0;
    onopen?: () => void;
    onmessage?: (ev: MessageEvent) => void;
    onerror?: () => void;
    onclose?: () => void;

    constructor(url: string) {
      this.url = url;
      createdSockets.push(this);
      queueMicrotask(() => {
        this.readyState = 1;
        this.onopen?.();
      });
    }

    send(data: Uint8Array) {
      const frame = new Uint8Array(data);
      this.sentFrames.push(frame);
      const reqId = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
      const resp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const dv = new DataView(resp.buffer);
      dv.setUint32(0, reqId, true);
      dv.setUint8(4 + 0, 1); // version = 1
      dv.setUint8(4 + 1, BIN_ACTION_PLACE_MARKET);
      dv.setUint16(4 + 2, 200, true);
      dv.setUint32(4 + 4, 210, true); // execMicros
      dv.setBigInt64(4 + 8, BigInt(1000 + reqId), true); // orderTicket
      dv.setBigInt64(4 + 16, BigInt(2000 + reqId), true); // positionTicket
      dv.setBigInt64(4 + 24, BigInt(3000 + reqId), true); // dealTicket
      dv.setFloat64(4 + 32, 91234.5 + reqId, true); // fillPrice
      dv.setFloat64(4 + 40, 0.01, true); // volume
      resp.set(new TextEncoder().encode('BTCUSD'), 4 + 80);
      resp.set(new TextEncoder().encode(`cid-${reqId}`), 4 + 96);
      queueMicrotask(() => {
        this.onmessage?.({ data: resp.buffer } as MessageEvent);
      });
    }

    close() {
      this.closeCount += 1;
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = FakeMultiplexWebSocket as unknown as typeof WebSocket;
  resetBinaryOrderFastLaneSocket();

  try {
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'tradex',
        accountLogin: '200019',
        apiBase: 'http://127.0.0.1:18404/api/v2',
        feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
        tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
        feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
        servicesDomain: '127.0.0.1:18404',
        configVersion: '1',
      },
      {
        accessToken: 'jwt-token-test',
        refreshToken: 'refresh-token-test',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );

    const [res1, res2] = await Promise.all([
      executeBinaryOrderAsHttpResponse({
        action: BIN_ACTION_PLACE_MARKET,
        side: BIN_SIDE_BUY,
        subType: BIN_SUBTYPE_MARKET,
        login: 200019,
        volume: '0.01',
        symbol: 'BTCUSD',
        clientOrderId: 'cid-1',
      }),
      executeBinaryOrderAsHttpResponse({
        action: BIN_ACTION_PLACE_MARKET,
        side: BIN_SIDE_SELL,
        subType: BIN_SUBTYPE_MARKET,
        login: 200019,
        volume: '0.01',
        symbol: 'BTCUSD',
        clientOrderId: 'cid-2',
      }),
    ]);

    assert.ok(res1);
    assert.ok(res2);
    assert.equal(createdSockets.length, 1, 'must reuse one persistent WebSocket across orders');
    assert.equal(createdSockets[0].closeCount, 0, 'persistent WebSocket stays open after order completion');
    assert.equal(createdSockets[0].sentFrames.length, 2);

    const body1 = await res1.json();
    const body2 = await res2.json();

    assert.equal(body1.status, 'filled');
    assert.equal(body1.action, 'opened');
    assert.equal(body1.side, 'buy');
    assert.equal(body2.side, 'sell');

    const confirmed1 = confirmedPositionFill(body1);
    const confirmed2 = confirmedPositionFill(body2);
    assert.ok(confirmed1, 'binary TCP market fill must immediately satisfy confirmedPositionFill for instant UI upsert');
    assert.ok(confirmed2, 'binary TCP market sell fill must immediately satisfy confirmedPositionFill');
    assert.equal(
      hasMarketPositionReconciliationConverged(
        body1,
        [{ ticket: Number(body1.position_ticket), symbol: 'BTCUSD', side: 'buy', volume: 0.01, price_open: body1.price } as any],
        0,
      ),
      true,
      'binary TCP market fill must converge on the first reconciliation read (attempt 0)',
    );

    // Verify concurrent WS responses with missing/zero `respReqId` still resolve accurately via `clientOrderId`.
    const activeSocket = createdSockets[0] as unknown as FakeMultiplexWebSocket;
    const origSend = activeSocket.send.bind(activeSocket);
    activeSocket.send = (data: Uint8Array) => {
      const frame = new Uint8Array(data);
      activeSocket.sentFrames.push(frame);

      // Extract symbol + clientOrderId from 0x38 header [88..127] after 4-byte reqId prefix.
      const cid = new TextDecoder().decode(frame.subarray(4 + 88, 4 + 128)).replace(/\0+$/, '');
      const resp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const dv = new DataView(resp.buffer);
      dv.setUint32(0, 0, true); // Simulate missing reqId correlation from bridge.
      dv.setUint8(4 + 0, 1);
      dv.setUint8(4 + 1, BIN_ACTION_PLACE_MARKET);
      dv.setUint16(4 + 2, 200, true);
      dv.setBigInt64(4 + 8, BigInt(cid === 'cid-fallback-1' ? 7001 : 7002), true);
      dv.setBigInt64(4 + 16, BigInt(cid === 'cid-fallback-1' ? 8001 : 8002), true);
      dv.setFloat64(4 + 32, cid === 'cid-fallback-1' ? 3863.1 : 3863.2, true);
      dv.setFloat64(4 + 40, 0.01, true);
      resp.set(new TextEncoder().encode('XAUUSD'), 4 + 80);
      resp.set(new TextEncoder().encode(cid), 4 + 96);
      queueMicrotask(() => {
        activeSocket.onmessage?.({ data: resp.buffer } as MessageEvent);
      });
    };

    const [fb1, fb2] = await Promise.all([
      executeBinaryOrderAsHttpResponse({
        action: BIN_ACTION_PLACE_MARKET,
        side: BIN_SIDE_BUY,
        subType: BIN_SUBTYPE_MARKET,
        login: 200019,
        volume: '0.01',
        symbol: 'XAUUSD',
        clientOrderId: 'cid-fallback-1',
      }),
      executeBinaryOrderAsHttpResponse({
        action: BIN_ACTION_PLACE_MARKET,
        side: BIN_SIDE_BUY,
        subType: BIN_SUBTYPE_MARKET,
        login: 200019,
        volume: '0.01',
        symbol: 'XAUUSD',
        clientOrderId: 'cid-fallback-2',
      }),
    ]);

    assert.ok(fb1 && fb2);
    const fb1Json = await fb1.json();
    const fb2Json = await fb2.json();
    assert.equal(fb1Json.position_ticket, 8001);
    assert.equal(fb2Json.position_ticket, 8002);
    void origSend;
  } finally {
    resetBinaryOrderFastLaneSocket();
    clearActiveBrokerSession();
    globalThis.WebSocket = OriginalWebSocket;
  }
});

test('executeBinaryOrderFast uses compact 132B Mode A after JWT cache sync, retries once on 401, and preserves exact Server-Timing precision', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const frameLengths: number[] = [];
  let forceNextUnauthorized = false;

  class ModeASocket {
    readyState = 1;
    binaryType = 'arraybuffer';
    onmessage?: (ev: MessageEvent) => void;
    onopen?: () => void;
    send(data: Uint8Array) {
      const frame = new Uint8Array(data);
      frameLengths.push(frame.byteLength);
      const reqId = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
      const status = forceNextUnauthorized ? 401 : 200;
      forceNextUnauthorized = false;
      const resp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const dv = new DataView(resp.buffer);
      dv.setUint32(0, reqId, true);
      dv.setUint8(4 + 0, 1);
      dv.setUint8(4 + 1, BIN_ACTION_PLACE_MARKET);
      dv.setUint16(4 + 2, status, true);
      dv.setUint32(4 + 4, 241, true);
      dv.setBigInt64(4 + 8, BigInt(9000 + reqId), true);
      dv.setBigInt64(4 + 16, BigInt(9500 + reqId), true);
      dv.setFloat64(4 + 32, 3863.43, true);
      dv.setFloat64(4 + 40, 0.01, true);
      resp.set(new TextEncoder().encode('XAUUSD'), 4 + 80);
      queueMicrotask(() => this.onmessage?.({ data: resp.buffer } as MessageEvent));
    }
    close() {
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = ModeASocket as unknown as typeof WebSocket;
  resetBinaryOrderFastLaneSocket();

  try {
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'tradex',
        accountLogin: '200019',
        apiBase: 'http://127.0.0.1:18404/api/v2',
        feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
        tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
        feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
        servicesDomain: '127.0.0.1:18404',
        configVersion: '1',
      },
      {
        accessToken: 'jwt-mode-a-token',
        refreshToken: 'refresh-mode-a',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );

    const input1 = {
      action: BIN_ACTION_PLACE_MARKET,
      side: BIN_SIDE_BUY,
      subType: BIN_SUBTYPE_MARKET,
      login: 200019,
      volume: '0.01',
      symbol: 'XAUUSD',
      clientOrderId: 'cid-mode-1',
    };

    const r1 = await executeBinaryOrderFast(input1);
    assert.ok(r1);
    assert.equal(r1.status, 200);
    assert.equal(frameLengths[0], 4 + BINARY_ORDER_REQ_HEADER_SIZE + 2 + 'jwt-mode-a-token'.length);

    const body = buildBinaryOrderResponseBody(r1, input1);
    assert.equal(body.position_ticket, r1.positionTicket);
    assert.equal(body.client_order_id, 'cid-mode-1');

    // Subsequent order uses compact 132B Mode A frame (no JWT trailer).
    const r2 = await executeBinaryOrderFast({ ...input1, clientOrderId: 'cid-mode-2' });
    assert.ok(r2);
    assert.equal(frameLengths[1], 4 + BINARY_ORDER_REQ_HEADER_SIZE);

    // Bridge returning 401 on Mode A triggers automatic 1-time Mode B resend and preserves Server-Timing 3-decimal precision.
    forceNextUnauthorized = true;
    const r3 = await executeBinaryOrderAsHttpResponse({ ...input1, clientOrderId: 'cid-mode-3' });
    assert.ok(r3);
    assert.equal(r3.status, 200);
    assert.equal(r3.headers.get('Server-Timing'), 'rtx5_bin;dur=0.241');
    assert.equal(frameLengths[2], 4 + BINARY_ORDER_REQ_HEADER_SIZE);
    assert.equal(frameLengths[3], frameLengths[0]);
  } finally {
    resetBinaryOrderFastLaneSocket();
    clearActiveBrokerSession();
    globalThis.WebSocket = OriginalWebSocket;
  }
});

test('executeBinaryOrderFast sends empty Origin on native 3-arg WebSocket and falls back to HTTP port 18414 when WS handshake stalls', async () => {
  const OriginalWebSocket = globalThis.WebSocket;
  const OriginalFetch = globalThis.fetch;
  const wsCalls: Array<{ url: string; protocols: unknown; options: unknown; closed: boolean }> = [];
  const fetchUrls: string[] = [];

  class NativeThreeArgConnectedSocket {
    readyState = 0;
    binaryType = 'blob';
    onopen?: () => void;
    onmessage?: (ev: MessageEvent) => void;
    onerror?: () => void;
    onclose?: () => void;
    private rec: { url: string; protocols: unknown; options: unknown; closed: boolean };

    constructor(url: string, protocols?: unknown, options?: unknown) {
      this.rec = { url, protocols, options, closed: false };
      wsCalls.push(this.rec);
      queueMicrotask(() => {
        this.readyState = 1;
        this.onopen?.();
      });
    }

    send(data: Uint8Array) {
      const frame = new Uint8Array(data);
      const reqId = new DataView(frame.buffer, frame.byteOffset, 4).getUint32(0, true);
      const resp = new Uint8Array(4 + BINARY_ORDER_RESP_HEADER_SIZE);
      const dv = new DataView(resp.buffer);
      dv.setUint32(0, reqId, true);
      dv.setUint8(4 + 0, 1);
      dv.setUint8(4 + 1, BIN_ACTION_CLOSE_POSITION);
      dv.setUint16(4 + 2, 200, true);
      dv.setUint32(4 + 4, 150, true);
      dv.setBigInt64(4 + 16, 44444n, true);
      dv.setFloat64(4 + 32, 2351.5, true);
      dv.setFloat64(4 + 40, 0.25, true);
      resp.set(new TextEncoder().encode('XAUUSD'), 4 + 80);
      queueMicrotask(() => this.onmessage?.({ data: resp.buffer } as MessageEvent));
    }

    close() {
      this.rec.closed = true;
      this.readyState = 3;
    }
  }

  class NativeThreeArgStalledSocket {
    readyState = 0;
    binaryType = 'blob';
    onopen?: () => void;
    onmessage?: (ev: MessageEvent) => void;
    onerror?: () => void;
    onclose?: () => void;
    private rec: { url: string; protocols: unknown; options: unknown; closed: boolean };

    constructor(url: string, protocols?: unknown, options?: unknown) {
      this.rec = { url, protocols, options, closed: false };
      wsCalls.push(this.rec);
      // Intentionally stay in CONNECTING (readyState = 0) to simulate wedged iOS SRWebSocket handshake.
    }

    send() {
      throw new Error('Cannot send on CONNECTING socket');
    }

    close() {
      this.rec.closed = true;
      this.readyState = 3;
    }
  }

  try {
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'tradex',
        accountLogin: '200019',
        apiBase: 'http://127.0.0.1:18404/api/v2',
        feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
        tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
        feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
        servicesDomain: '127.0.0.1:18404',
        configVersion: '1',
      },
      {
        accessToken: 'jwt-ios-origin-test',
        refreshToken: 'refresh-ios-origin-test',
        expiresAt: '2099-01-01T00:00:00.000Z',
      },
    );

    // 1. Verify native 3-arg RN WebSocket receives `(wsUrl, null, { headers: { origin: '' } })`.
    globalThis.WebSocket = NativeThreeArgConnectedSocket as unknown as typeof WebSocket;
    resetBinaryOrderFastLaneSocket();

    const wsCloseResp = await executeBinaryOrderFast({
      action: BIN_ACTION_CLOSE_POSITION,
      login: 200019,
      ticket: 44444,
      symbol: 'XAUUSD',
      clientOrderId: 'cid-ios-close-1',
    });

    assert.ok(wsCloseResp);
    assert.equal(wsCloseResp.status, 200);
    assert.equal(wsCalls.length, 1);
    assert.equal(wsCalls[0].protocols, null);
    assert.deepEqual(wsCalls[0].options, { headers: { origin: '' } });

    // 2. Verify a stalled WS handshake aborts at WS_CONNECT_TIMEOUT_MS (~2.5s) and falls back to HTTP 18414.
    globalThis.WebSocket = NativeThreeArgStalledSocket as unknown as typeof WebSocket;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchUrls.push(String(input));
      const resp = new Uint8Array(BINARY_ORDER_RESP_HEADER_SIZE);
      const dv = new DataView(resp.buffer);
      dv.setUint8(0, 1);
      dv.setUint8(1, BIN_ACTION_CLOSE_POSITION);
      dv.setUint16(2, 200, true);
      dv.setUint32(4, 320, true);
      dv.setBigInt64(16, 55555n, true);
      dv.setFloat64(32, 2352.75, true);
      dv.setFloat64(40, 1.0, true);
      resp.set(new TextEncoder().encode('XAUUSD'), 80);
      resp.set(new TextEncoder().encode('cid-ios-fallback'), 96);
      return new Response(resp.buffer, { status: 200 });
    }) as typeof fetch;
    resetBinaryOrderFastLaneSocket();

    const startedAt = Date.now();
    const fallbackResp = await executeBinaryOrderFast(
      {
        action: BIN_ACTION_CLOSE_POSITION,
        login: 200019,
        ticket: 55555,
        symbol: 'XAUUSD',
        clientOrderId: 'cid-ios-fallback',
      },
      { timeoutMs: 15_000 },
    );
    const elapsedMs = Date.now() - startedAt;

    assert.ok(fallbackResp, 'stalled WS handshake must fall back to HTTP binary fast-lane');
    assert.equal(fallbackResp.status, 200);
    assert.equal(fallbackResp.positionTicket, 55555);
    assert.equal(wsCalls[1].closed, true, 'stalled WS must be closed on connect timeout');
    assert.equal(fetchUrls[0], 'http://127.0.0.1:18414/__rtx5_binary_order');
    assert.ok(elapsedMs < 8_000, `expected fast connect timeout fallback (<8s), took ${elapsedMs}ms`);
  } finally {
    resetBinaryOrderFastLaneSocket();
    clearActiveBrokerSession();
    globalThis.WebSocket = OriginalWebSocket;
    globalThis.fetch = OriginalFetch;
  }
});
