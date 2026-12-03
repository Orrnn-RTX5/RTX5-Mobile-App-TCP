// ============================================================================
// FILE: src/api/ws/crossDeviceCloseSync.test.ts
// ============================================================================
//
// Verifies cross-device WebTerminal -> Mobile fast close synchronization:
//   1. Binary TCP 0x3B account subscription encoding & 0x3A trade event frame
//      reassembly/decoding across chunk boundaries (`binaryTradeEvents.ts`).
//   2. Gateway close payload recognition (`volume_remaining: 0`, `closed_at`,
//      `position_id`, `positions_bulk_closed`, `bulk_closed`, `state_changed`).
//   3. Real `BrokerRealtimeService` execution proving remote closes and bulk
//      closes remove positions in 0ms without resurrection and trigger an
//      urgent 200ms REST reconcile instead of waiting 5 seconds.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import * as accountSocketHelpers from './accountSocket.helpers.ts';
import * as binaryTradeEvents from './binaryTradeEvents.ts';
import * as pendingOrderEvents from './pendingOrderEvents.ts';
import * as protectionTriggeredEvent from './protectionTriggeredEvent.ts';
import * as realtimePositionPolicy from './realtimePositionPolicy.ts';
import * as reconnectBackoff from './reconnectBackoff.ts';
import * as socketClosePolicy from './socketClosePolicy.ts';
import * as socketPayloadIdentity from './socketPayloadIdentity.ts';
import * as tradeSocketProtocol from './tradeSocketProtocol.ts';
import * as positionsStateHelpers from '../../state/positionsState.helpers.ts';

const LOGIN = '200025';
const NAMESPACE = 'broker-a:200025:1:test-nonce';

const compiledRealtimeService = ts.transpileModule(
  readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } },
).outputText;

const flushMicrotasks = () => new Promise<void>((done) => setImmediate(done));

function encodeBinaryStreamFrame(frameType: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(4 + payload.byteLength);
  const view = new DataView(frame.buffer);
  frame[0] = frameType;
  frame[1] = 0;
  view.setUint16(2, payload.byteLength, true);
  frame.set(payload, 4);
  return frame;
}

function encodeBinaryTradeEventPayload(input: {
  eventKind: number;
  accountLogin: number;
  timestampMs: number;
  channel: string;
  dataObj: unknown;
}): Uint8Array {
  const encoder = new TextEncoder();
  const chBytes = encoder.encode(input.channel);
  const dataBytes = encoder.encode(JSON.stringify(input.dataObj));
  const payload = new Uint8Array(22 + chBytes.byteLength + dataBytes.byteLength);
  const view = new DataView(payload.buffer);
  payload[0] = 1;
  payload[1] = input.eventKind;
  view.setBigInt64(2, BigInt(input.accountLogin), true);
  view.setBigInt64(10, BigInt(input.timestampMs), true);
  view.setUint16(18, chBytes.byteLength, true);
  payload.set(chBytes, 20);
  view.setUint16(20 + chBytes.byteLength, dataBytes.byteLength, true);
  payload.set(dataBytes, 22 + chBytes.byteLength);
  return payload;
}

test('binaryTradeEvents encodes 0x3B account sub and decodes chunked 0x3A close frames', () => {
  const sub = binaryTradeEvents.encodeBinaryAccountSub(200025, 'jwt-token-abc');
  const subView = new DataView(sub.buffer, sub.byteOffset, sub.byteLength);
  assert.equal(Number(subView.getBigInt64(0, true)), 200025);
  assert.equal(subView.getUint16(8, true), 'jwt-token-abc'.length);
  assert.equal(new TextDecoder().decode(sub.subarray(10)), 'jwt-token-abc');

  const unbind = binaryTradeEvents.encodeBinaryAccountSub(0, 'ignored');
  assert.equal(unbind.byteLength, 10);

  assert.equal(binaryTradeEvents.resolveLocalBridgeOrigin('http://127.0.0.1:18404/api/v2'), 'http://127.0.0.1:18404');
  assert.equal(binaryTradeEvents.resolveLocalBridgeOrigin('http://10.0.2.2:18404/api/v2'), 'http://10.0.2.2:18404');
  assert.equal(binaryTradeEvents.resolveLocalBridgeOrigin('https://broker.example/api/v2'), null);

  const tickPad = encodeBinaryStreamFrame(0x21, new Uint8Array(10));
  const tradePayload = encodeBinaryTradeEventPayload({
    eventKind: 1,
    accountLogin: 200025,
    timestampMs: 1792658099123,
    channel: 'positions.200025',
    dataObj: {
      type: 'positions_bulk_closed',
      data: { closed_tickets: [901, 902], filter_type: 'all' },
    },
  });
  const tradeFrame = encodeBinaryStreamFrame(binaryTradeEvents.FRAME_BINARY_TRADE_EVENT, tradePayload);
  const combined = new Uint8Array(tickPad.byteLength + tradeFrame.byteLength);
  combined.set(tickPad, 0);
  combined.set(tradeFrame, tickPad.byteLength);

  // Split arbitrarily mid-frame to prove streaming reassembly works across chunks.
  const accum = binaryTradeEvents.createBinaryStreamAccumulator();
  const part1 = binaryTradeEvents.parseBinaryStreamTradeEvents(combined.subarray(0, 27), accum);
  assert.equal(part1.length, 0);
  const part2 = binaryTradeEvents.parseBinaryStreamTradeEvents(combined.subarray(27), accum);
  assert.equal(part2.length, 1);
  assert.equal(part2[0].accountLogin, 200025);
  assert.equal(part2[0].channel, 'positions.200025');

  const normalized = binaryTradeEvents.toRealtimeSocketPayloadFromBinaryTradeEvent(part2[0]);
  assert.ok(normalized);
  assert.equal(normalized.channel, 'positions.200025');
  assert.equal(normalized.account_login, 200025);
});

test('gateway close shapes (volume_remaining: 0, closed_at, position_id, bulk_closed) are recognized', () => {
  // Real WebTerminal NATS close frames (`PAYLOAD_SEQ_70190` / `PAYLOAD_SEQ_70191`).
  assert.equal(
    positionsStateHelpers.isTerminalPositionUpdate({ ticket: 70190, volume_remaining: 0 }),
    true,
  );
  assert.equal(
    positionsStateHelpers.isTerminalPositionUpdate({ position_id: 70191, closed_at: 1792658099 }),
    true,
  );
  assert.equal(
    positionsStateHelpers.isTerminalPositionUpdate({ ticket: 70192, volume: 0 }),
    true,
  );
  assert.equal(
    positionsStateHelpers.isTerminalPositionUpdate({ ticket: 70193, volume: 0.05, status: 'open' }),
    false,
  );

  assert.equal(tradeSocketProtocol.classifyPositionEvent('positions_bulk_closed'), 'bulk_closed');
  assert.equal(tradeSocketProtocol.classifyPositionEvent('bulk_closed'), 'bulk_closed');
  assert.equal(tradeSocketProtocol.classifyPositionEvent('position_close'), 'closed');
  assert.equal(tradeSocketProtocol.isHistoryChangingPositionEvent('positions_bulk_closed'), true);
  assert.equal(tradeSocketProtocol.isAccountChangingPositionEvent('positions_bulk_closed'), true);

  assert.equal(
    tradeSocketProtocol.extractPositionCloseTicket({ position_id: 70191 }),
    '70191',
  );
  assert.equal(
    tradeSocketProtocol.extractPositionCloseTicket({ closed_ticket: '70199' }),
    '70199',
  );

  const bulk = tradeSocketProtocol.extractBulkClosedEvent(
    { data: { closed_tickets: [101, '102', 101], filter_type: 'profitable', symbol: 'xauusd' } },
    'positions.bulk.closed',
  );
  assert.deepEqual(bulk, {
    closedTickets: ['101', '102'],
    filterType: 'profitable',
    symbol: 'XAUUSD',
  });
});

async function mountRealtimeServiceHarness() {
  const timeouts: Array<{ id: number; delayMs: number; fn: () => void }> = [];
  let timerId = 0;

  type FakeSocket = InstanceType<typeof FakeWebSocket>;
  const sockets: FakeSocket[] = [];
  class FakeWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState: number = FakeWebSocket.CONNECTING;
    readonly sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event?: { code?: number }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly url: string) {
      sockets.push(this);
    }
    send(message: string) { this.sent.push(message); }
    close() { this.readyState = FakeWebSocket.CLOSED; }
  }

  const closedTickets: string[] = [];
  let refreshCount = 0;
  let capturedBinaryTarget: binaryTradeEvents.BinaryTradeEventStreamTarget | null = null;
  const invalidatedHistoryRoots: string[] = [];
  const invalidatedLifecycleRoots: string[] = [];
  let openPositions: Array<{ id: string; symbol: string; volume: number; side: 'buy' | 'sell'; pnl: number }> = [
    { id: '70190', symbol: 'XAUUSD', volume: 0.1, side: 'buy', pnl: 15 },
    { id: '70191', symbol: 'EURUSD', volume: 0.2, side: 'sell', pnl: -5 },
    { id: '70192', symbol: 'XAUUSD', volume: 0.1, side: 'buy', pnl: 25 },
  ];

  const closedSet = new Set<string>();
  const positionsState = {
    get positions() {
      return openPositions;
    },
    applyPositionsSnapshot(rows: Array<Record<string, unknown>>) {
      for (const row of rows) {
        const id = String(row.ticket ?? row.position_ticket ?? row.position_id ?? row.id ?? '');
        if (!id || closedSet.has(id)) continue;
        if (!openPositions.some((p) => p.id === id)) {
          openPositions.push({ id, symbol: String(row.symbol ?? 'XAUUSD'), volume: Number(row.volume ?? 0.01), side: 'buy', pnl: 0 });
        }
      }
    },
    upsertPosition(row: Record<string, unknown>) {
      const id = String(row.ticket ?? row.position_ticket ?? row.position_id ?? row.id ?? '');
      if (!id || closedSet.has(id)) return;
      if (!openPositions.some((p) => p.id === id)) {
        openPositions.push({ id, symbol: String(row.symbol ?? 'XAUUSD'), volume: Number(row.volume ?? 0.01), side: 'buy', pnl: 0 });
      }
    },
    finishOptimisticClose(ticket: string | number) {
      const id = String(ticket);
      closedTickets.push(id);
      closedSet.add(id);
      openPositions = openPositions.filter((p) => p.id !== id);
    },
    refreshPositions: async () => {
      refreshCount += 1;
    },
  };

  const session = {
    brokerId: 'broker-a',
    accountLogin: LOGIN,
    apiBase: 'https://broker-a.example/api/v2',
    tradeWsBase: 'wss://broker-a.example/ws/v2',
    cacheNamespace: NAMESPACE,
    sessionEpoch: 1,
  };
  const ownerStamp = {
    brokerId: session.brokerId,
    accountLogin: session.accountLogin,
    apiBase: session.apiBase,
    cacheNamespace: session.cacheNamespace,
    sessionEpoch: session.sessionEpoch,
    credentialGeneration: 1,
    credentialIdentity: 'credential-1',
  };

  const modules: Record<string, unknown> = {
    '../brokerApi': { brokerApi: { getWebSocketUrl: async () => `${session.tradeWsBase}?token=access-1` } },
    './pendingOrderEvents': pendingOrderEvents,
    '../orders/pendingOrders': { normalizePendingOrderDto: (row: unknown) => row },
    '../../state/pendingOrdersState': {
      removePendingOrder() {},
      upsertPendingOrder() {},
      usePendingOrdersState: { getState: () => ({ cacheNamespace: NAMESPACE, orders: [] }) },
    },
    '../../state/pendingOrderNotifications': { notifyPendingOrder() {} },
    'react-native': { AppState: { currentState: 'active' }, Platform: { OS: 'ios' } },
    './feedWebSocket': { createFeedWebSocket: (url: string) => new FakeWebSocket(url) },
    '../../state/liveAccountState': {
      useLiveAccountState: { getState: () => ({ applyMetricsSnapshot() {}, updateMetrics() {} }) },
    },
    '../../state/positionsState': { usePositionsState: { getState: () => positionsState } },
    '../../state/providers/AppProviders': {
      appQueryClient: {
        invalidateQueries: (filter: { queryKey: readonly unknown[] }) => {
          invalidatedHistoryRoots.push(String(filter.queryKey[0]));
          return Promise.resolve();
        },
      },
    },
    '../../state/activeBrokerSession': {
      captureActiveBrokerSession: () => ({
        session,
        credentials: { accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: '2099-01-01T00:00:00.000Z' },
      }),
      captureActiveBrokerSessionOwnerStamp: () => ownerStamp,
      getActiveBrokerSessionIdentity: (active: typeof session) => ({
        brokerId: active.brokerId,
        accountLogin: active.accountLogin,
        sessionEpoch: active.sessionEpoch,
      }),
      isActiveBrokerSessionCurrent: () => true,
      isActiveBrokerSessionOwnerStampCurrent: () => true,
      subscribeActiveBrokerSession: () => () => {},
    },
    './socketClosePolicy': socketClosePolicy,
    './socketPayloadIdentity': socketPayloadIdentity,
    './reconnectBackoff': reconnectBackoff,
    '../../utils/securityRedaction': { redactDiagnosticValue: (value: unknown) => value },
    '../../query/authenticatedQueryScope': {
      invalidateSessionQueryRoots: async (_client: unknown, _ns: string, roots: readonly string[]) => {
        invalidatedLifecycleRoots.push(...roots);
      },
    },
    './realtimePositionPolicy': realtimePositionPolicy,
    './accountSocket.helpers': accountSocketHelpers,
    '../../features/trade/modifyPositionCoordinator': {
      notifyModifyPositionSocketHint() {},
      notifyModifyPositionSocketSubscription() {},
    },
    '../../state/positionsMutationBarrier': { hasProtectedPositionsMutation: () => false },
    '../../state/positionsState.helpers': positionsStateHelpers,
    '../../state/terminalJournalState': {
      recordProtectionTriggeredJournalEvent() {},
      recordTerminalExecutionEvent: () => false,
    },
    '../orders/orderCommands': { notifyOrderCommandRealtimeEvent: () => false },
    './binaryTradeEvents': {
      ...binaryTradeEvents,
      BinaryTradeEventSubscriber: class extends binaryTradeEvents.BinaryTradeEventSubscriber {
        public override start(target: binaryTradeEvents.BinaryTradeEventStreamTarget): void {
          capturedBinaryTarget = target;
          super.start(target);
        }
      },
    },
    './protectionTriggeredEvent': protectionTriggeredEvent,
    './tradeSocketProtocol': tradeSocketProtocol,
    '../../state/useConnectionTelemetryStore': {
      useConnectionTelemetryStore: {
        getState: () => ({
          setConnectionState() {},
          setAccountStreamState() {},
          setTradeApiState() {},
          resetWsLatency() {},
          recordWsLatency() {},
        }),
      },
    },
    '../../utils/rttFormat': {
      extractPongEchoId: () => null,
      monotonicNow: () => Date.now(),
      WS_PONG_TIMEOUT_MS: 15_000,
    },
  };

  const exports = {} as { brokerRealtimeService: { connect: () => void } };
  runInNewContext(compiledRealtimeService, {
    exports,
    module: { exports },
    require: (id: string) => {
      assert.ok(Object.prototype.hasOwnProperty.call(modules, id), `unexpected import: ${id}`);
      return modules[id];
    },
    console: { log() {}, warn() {}, error() {} },
    Date,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    WebSocket: FakeWebSocket,
    setTimeout: (fn: () => void, delayMs = 0) => {
      const id = ++timerId;
      timeouts.push({ id, delayMs, fn });
      return id;
    },
    clearTimeout: (id: number) => {
      const idx = timeouts.findIndex((entry) => entry.id === id);
      if (idx >= 0) timeouts.splice(idx, 1);
    },
    setInterval: () => 1,
    clearInterval: () => {},
  });

  exports.brokerRealtimeService.connect();
  await flushMicrotasks();
  const socket = sockets[0];
  assert.ok(socket);
  socket.readyState = FakeWebSocket.OPEN;
  socket.onopen?.();
  // Drain initial open reconcile timer.
  for (const timer of [...timeouts]) {
    if (timer.delayMs <= 200) {
      const idx = timeouts.indexOf(timer);
      if (idx >= 0) timeouts.splice(idx, 1);
      timer.fn();
    }
  }
  await flushMicrotasks();
  refreshCount = 0;

  return {
    deliver(message: Record<string, unknown>) {
      socket.onmessage?.({ data: JSON.stringify(message) });
    },
    deliverBinary(payload: Record<string, unknown>) {
      assert.ok(capturedBinaryTarget, 'BinaryTradeEventSubscriber must be bound');
      capturedBinaryTarget.onPayload(payload);
    },
    setSocketConnecting() {
      socket.readyState = FakeWebSocket.CONNECTING;
    },
    closeSocket() {
      socket.readyState = FakeWebSocket.CLOSED;
      socket.onclose?.({ code: 1006 });
    },
    runTimersUpTo(maxDelayMs: number) {
      const due = timeouts.filter((entry) => entry.delayMs <= maxDelayMs);
      for (const timer of due) {
        const idx = timeouts.indexOf(timer);
        if (idx >= 0) timeouts.splice(idx, 1);
        timer.fn();
      }
    },
    getClosedTickets: () => [...closedTickets],
    getOpenIds: () => openPositions.map((p) => p.id),
    getRefreshCount: () => refreshCount,
    takeInvalidatedHistoryRoots: () => invalidatedHistoryRoots.splice(0).sort(),
    takeInvalidatedLifecycleRoots: () => invalidatedLifecycleRoots.splice(0).sort(),
  };
}

test('BrokerRealtimeService immediately removes WebTerminal bulk-closed and terminal batch rows in 0ms', async () => {
  const harness = await mountRealtimeServiceHarness();

  // 1. WebTerminal Close Profitable emits `positions_bulk_closed` -> removes both profitable tickets in 0ms.
  harness.deliver({
    channel: `positions.${LOGIN}`,
    data: {
      type: 'positions_bulk_closed',
      data: {
        account_login: Number(LOGIN),
        closed_tickets: [70190, 70192],
        filter_type: 'profitable',
      },
    },
  });

  assert.deepEqual(harness.getOpenIds(), ['70191']);
  assert.deepEqual(harness.getClosedTickets(), ['70190', '70192']);

  // Urgent reconcile fires at 200ms without waiting for the 5-second routine cooldown.
  harness.runTimersUpTo(250);
  await flushMicrotasks();
  assert.equal(harness.getRefreshCount(), 1);

  // 2. Remaining ticket 70191 arrives inside a `position_update` batch with `volume_remaining: 0` ->
  // removed in 0ms BEFORE `stripUnversionedPositionProtection` can resurrect it.
  harness.deliver({
    channel: `positions.${LOGIN}`,
    data: {
      type: 'position_update',
      data: [
        {
          ticket: 70191,
          account_login: Number(LOGIN),
          symbol: 'EURUSD',
          side: 'sell',
          volume_remaining: 0,
          closed_at: 1792658099,
        },
      ],
    },
  });

  assert.deepEqual(harness.getOpenIds(), []);
  assert.deepEqual(harness.getClosedTickets(), ['70190', '70192', '70191']);
});

test('BrokerRealtimeService handles nested closed_position with position_id and state_changed urgently', async () => {
  const harness = await mountRealtimeServiceHarness();

  harness.deliver({
    channel: `positions.${LOGIN}`,
    data: {
      type: 'position_closed',
      closed_position: {
        position_id: 70191,
        account_login: Number(LOGIN),
        symbol: 'EURUSD',
        closed_at: 1792658100,
      },
    },
  });

  assert.deepEqual(harness.getOpenIds(), ['70190', '70192']);
  assert.deepEqual(harness.getClosedTickets(), ['70191']);

  // `state.<login>` invalidation also triggers urgent 200ms reconcile.
  harness.deliver({
    channel: `state.${LOGIN}`,
    data: {
      type: 'state_changed',
      data: { entities: ['positions'] },
    },
  });

  harness.runTimersUpTo(250);
  await flushMicrotasks();
  assert.equal(harness.getRefreshCount(), 1);
});

test('BinaryTradeEventSubscriber stands down cleanly on HTTP 404 without infinite retries (Play Store native bridge compatibility)', async () => {
  const originalFetch = globalThis.fetch;
  const calls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const subscriber = new binaryTradeEvents.BinaryTradeEventSubscriber();
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-1',
      onPayload: () => {},
    });

    await flushMicrotasks();
    await new Promise((done) => setTimeout(done, 50));

    // Only one probe each for account-sub and binary-stream (`?only=trade`).
    assert.deepEqual(calls.sort(), [
      'http://127.0.0.1:18404/__rtx5_binary_account_sub',
      'http://127.0.0.1:18404/__rtx5_binary_stream?only=trade',
    ]);

    // Subsequent start / stop(unbind=true) must NOT spam unsupported 404 endpoints.
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200026',
      accessToken: 'jwt-token-2',
      onPayload: () => {},
    });
    subscriber.stop(true);
    await flushMicrotasks();

    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('0x3A binary trade events reconcile positions and invalidate history/lifecycle caches while /ws/v2 is connecting or closed', async () => {
  const harness = await mountRealtimeServiceHarness();
  harness.takeInvalidatedHistoryRoots();
  harness.takeInvalidatedLifecycleRoots();

  // Case 1: /ws/v2 is currently CONNECTING when 0x3A pushes a remote position_modified (SL/TP edit).
  harness.setSocketConnecting();
  harness.deliverBinary({
    channel: `positions.${LOGIN}`,
    account_login: Number(LOGIN),
    data: {
      type: 'position_modified',
      data: {
        ticket: 70190,
        account_login: Number(LOGIN),
        symbol: 'XAUUSD',
        price_sl: 2500.5,
        price_tp: 2700.0,
      },
    },
  });

  harness.runTimersUpTo(5000);
  await flushMicrotasks();
  assert.equal(harness.getRefreshCount(), 1, '0x3A remote SL/TP update while WS is CONNECTING must reconcile positions');
  assert.ok(
    harness.takeInvalidatedLifecycleRoots().includes('accountSummary'),
    '0x3A event while WS is CONNECTING must invalidate accountSummary',
  );
  harness.takeInvalidatedHistoryRoots();

  // Case 2: /ws/v2 has closed (reconnecting), then 0x3A delivers a remote close -> must still invalidate history/lifecycle and remove + reconcile position.
  harness.closeSocket();
  harness.deliverBinary({
    channel: `positions.${LOGIN}`,
    account_login: Number(LOGIN),
    data: {
      type: 'position_closed',
      data: {
        ticket: 70191,
        account_login: Number(LOGIN),
        symbol: 'EURUSD',
        closed_at: 1792658101,
      },
    },
  });

  assert.deepEqual(harness.getOpenIds(), ['70190', '70192']);
  harness.runTimersUpTo(250);
  await flushMicrotasks();
  assert.ok(harness.getRefreshCount() >= 2, '0x3A remote close while WS is CLOSED must still urgently reconcile positions');
  assert.deepEqual(harness.takeInvalidatedHistoryRoots(), ['accountDeals', 'deals', 'positionHistory']);
  assert.ok(harness.takeInvalidatedLifecycleRoots().includes('pendingOrders'));
});

test('BinaryTradeEventSubscriber retries transient missing-body / read drops when ReadableStream is supported', async () => {
  const originalFetch = globalThis.fetch;
  let streamCalls = 0;
  const receivedPayloads: Array<Record<string, unknown>> = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/__rtx5_binary_account_sub')) {
      return new Response(null, { status: 204 });
    }

    streamCalls += 1;
    if (streamCalls === 1) {
      // Simulate a transient empty 200 without ReadableStream body before bridge stream initializes.
      return { ok: true, status: 200, body: null } as unknown as Response;
    }

    const tradePayload = encodeBinaryTradeEventPayload({
      eventKind: 1,
      accountLogin: 200025,
      timestampMs: 1792658102000,
      channel: 'positions.200025',
      dataObj: { type: 'position_opened', data: { ticket: 99100, account_login: 200025 } },
    });
    const frame = encodeBinaryStreamFrame(binaryTradeEvents.FRAME_BINARY_TRADE_EVENT, tradePayload);
    let delivered = false;
    return {
      ok: true,
      status: 200,
      body: {
        getReader() {
          return {
            async read() {
              if (!delivered) {
                delivered = true;
                return { done: false, value: frame };
              }
              return { done: true, value: undefined };
            },
          };
        },
      },
    } as unknown as Response;
  }) as typeof fetch;

  const subscriber = new binaryTradeEvents.BinaryTradeEventSubscriber();
  try {
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-1',
      onPayload: (payload) => {
        receivedPayloads.push(payload);
      },
    });

    await new Promise((done) => setTimeout(done, 550));
    assert.ok(streamCalls >= 2, 'subscriber must retry after transient non-stream 200 response');
    assert.equal(receivedPayloads.length, 1);
    assert.equal(receivedPayloads[0].channel, 'positions.200025');
  } finally {
    subscriber.stop(false);
    globalThis.fetch = originalFetch;
  }
});

test('BinaryTradeEventSubscriber stands down and aborts when legacy bridge ignores ?only=trade and floods market frames', async () => {
  const originalFetch = globalThis.fetch;
  let streamCalls = 0;
  let signalAborted = false;
  let readerCancelled = false;
  let readerReleased = false;

  // Build 10 consecutive 0x21 tick-batch frames (exceeds MAX_UNFILTERED_MARKET_FRAMES = 8)
  const tickFrames: Uint8Array[] = [];
  for (let i = 0; i < 10; i += 1) {
    tickFrames.push(encodeBinaryStreamFrame(binaryTradeEvents.FRAME_BINARY_TICK_BATCH, new Uint8Array([1, 2, 3, 4])));
  }
  const combinedTicks = new Uint8Array(tickFrames.reduce((sum, f) => sum + f.byteLength, 0));
  let offset = 0;
  for (const frame of tickFrames) {
    combinedTicks.set(frame, offset);
    offset += frame.byteLength;
  }

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/__rtx5_binary_account_sub')) {
      return new Response(null, { status: 204 });
    }

    streamCalls += 1;
    init?.signal?.addEventListener('abort', () => {
      signalAborted = true;
    });

    let delivered = false;
    return {
      ok: true,
      status: 200,
      body: {
        getReader() {
          return {
            async read() {
              if (!delivered) {
                delivered = true;
                return { done: false, value: combinedTicks };
              }
              return { done: true, value: undefined };
            },
            async cancel() {
              readerCancelled = true;
            },
            releaseLock() {
              readerReleased = true;
            },
          };
        },
      },
    } as unknown as Response;
  }) as typeof fetch;

  const subscriber = new binaryTradeEvents.BinaryTradeEventSubscriber();
  try {
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-flood',
      onPayload: () => {},
    });

    await new Promise((done) => setTimeout(done, 150));
    assert.equal(streamCalls, 1, 'subscriber must open stream once before tripping unfiltered-bridge circuit breaker');
    assert.equal(signalAborted, true, 'circuit breaker must abort active fetch stream immediately');
    assert.equal(readerCancelled, true, 'circuit breaker must cancel active reader to release native URLSession stream');
    assert.equal(readerReleased, true, 'circuit breaker must release reader lock');

    // Calling start() again on the same legacy bridge origin must stay stood down.
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-flood-2',
      onPayload: () => {},
    });
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(streamCalls, 1, 'subscriber must remain permanently stood down for unfiltered legacy bridge origin');
  } finally {
    subscriber.stop(false);
    globalThis.fetch = originalFetch;
  }
});

test('BinaryTradeEventSubscriber stands down permanently after consecutive missing-body 200 responses', async () => {
  const originalFetch = globalThis.fetch;
  let streamCalls = 0;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.endsWith('/__rtx5_binary_account_sub')) {
      return new Response(null, { status: 204 });
    }

    streamCalls += 1;
    return { ok: true, status: 200, body: null } as unknown as Response;
  }) as typeof fetch;

  const subscriber = new binaryTradeEvents.BinaryTradeEventSubscriber();
  try {
    subscriber.start({
      apiBase: 'http://127.0.0.1:18404/api/v2',
      accountLogin: '200025',
      accessToken: 'jwt-token-nobody',
      onPayload: () => {},
    });

    // 1st attempt immediate -> 400ms -> 2nd attempt -> 800ms -> 3rd attempt (stands down)
    await new Promise((done) => setTimeout(done, 1450));
    assert.equal(streamCalls, 3, 'subscriber must stop retrying after MAX_CONSECUTIVE_MISSING_BODY_RETRIES (3)');

    // Confirm no further retries occur after standing down.
    await new Promise((done) => setTimeout(done, 600));
    assert.equal(streamCalls, 3, 'subscriber must not continue polling after standing down');
  } finally {
    subscriber.stop(false);
    globalThis.fetch = originalFetch;
  }
});
