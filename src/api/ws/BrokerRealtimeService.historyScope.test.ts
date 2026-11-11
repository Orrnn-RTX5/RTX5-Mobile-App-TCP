import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

import * as accountSocketHelpers from './accountSocket.helpers';
import * as pendingOrderEvents from './pendingOrderEvents';
import * as protectionTriggeredEvent from './protectionTriggeredEvent';
import * as realtimePositionPolicy from './realtimePositionPolicy';
import * as reconnectBackoff from './reconnectBackoff';
import * as socketClosePolicy from './socketClosePolicy';
import * as socketPayloadIdentity from './socketPayloadIdentity';
import * as tradeSocketProtocol from './tradeSocketProtocol';
import * as positionsStateHelpers from '../../state/positionsState.helpers';

/**
 * Drives real trade-socket frames through BrokerRealtimeService. The service
 * imports React Native, so it is transpiled and run with its storage, network
 * and UI dependencies stubbed; the protocol, identity and position-policy
 * helpers are the real modules.
 *
 * Pinned behaviour: the gateway writes a "Position history loaded" row to the
 * account journal for every closed-position history request, and one reload is
 * a multi-request window walk. An entry (open / increase) therefore must not
 * trigger that reload, or the journal fills with History rows that bury the
 * trade row and its latency.
 */
const compiled = ts.transpileModule(
  readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } },
).outputText;

const LOGIN = '200025';
const NAMESPACE = 'broker-a:200025:1:test-nonce';
const ALL_HISTORY_ROOTS = ['accountDeals', 'deals', 'positionHistory'];
const ENTRY_DEAL_ROOTS = ['accountDeals', 'deals'];

const flushMicrotasks = () => new Promise<void>((done) => setImmediate(done));

let eventSequence = 0;
const positionEvent = (type: string, row: Record<string, unknown> = {}): string => JSON.stringify({
  channel: `positions.${LOGIN}`,
  data: {
    event_id: `evt-${++eventSequence}`,
    type,
    data: {
      ticket: 5201234,
      account_login: Number(LOGIN),
      symbol: 'XAUUSD',
      side: 'buy',
      volume: 0.01,
      price_open: 4048.89,
      ...row,
    },
  },
});

async function mountConnectedRealtimeService() {
  const timeouts = new Map<number, () => void>();
  let timerId = 0;
  const historyKeys: Array<readonly unknown[]> = [];
  const lifecycleRoots: string[] = [];
  const errors: unknown[][] = [];
  const held: Array<() => void> = [];
  let holdInvalidations = false;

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
    send(message: string) {
      this.sent.push(message);
    }
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
  }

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
  const positionsState = {
    positions: [] as Array<{ id: string; volume: number; side: 'buy' | 'sell' }>,
    applyPositionsSnapshot() {},
    upsertPosition() {},
    finishOptimisticClose() {},
    refreshPositions: async () => {},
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
    'react-native': { AppState: { currentState: 'active' } },
    '../../state/liveAccountState': {
      useLiveAccountState: { getState: () => ({ applyMetricsSnapshot() {}, updateMetrics() {} }) },
    },
    '../../state/positionsState': { usePositionsState: { getState: () => positionsState } },
    '../../state/providers/AppProviders': {
      appQueryClient: {
        invalidateQueries: (filters: { queryKey: readonly unknown[] }, options?: { cancelRefetch?: boolean }) => {
          historyKeys.push([...filters.queryKey, options?.cancelRefetch]);
          if (!holdInvalidations) return Promise.resolve();
          return new Promise<void>((release) => held.push(release));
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
      invalidateSessionQueryRoots: async (_client: unknown, _namespace: string, roots: readonly string[]) => {
        lifecycleRoots.push(...roots);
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
    './protectionTriggeredEvent': protectionTriggeredEvent,
    './tradeSocketProtocol': tradeSocketProtocol,
  };

  const exports = {} as {
    brokerRealtimeService: { connect: () => void };
  };
  runInNewContext(compiled, {
    exports,
    WebSocket: FakeWebSocket,
    console: {
      log() {},
      warn() {},
      error: (...args: unknown[]) => { errors.push(args); },
    },
    setTimeout: (task: () => void) => { timeouts.set(++timerId, task); return timerId; },
    clearTimeout: (id: number) => { timeouts.delete(id); },
    // The 15 s heartbeat is never due inside a test.
    setInterval: () => ++timerId,
    clearInterval: () => {},
    require: (name: string) => {
      assert.ok(name in modules, `unexpected import: ${name}`);
      return modules[name];
    },
  });

  /** Runs every timer that is currently armed, whatever its delay. */
  const fireTimers = () => {
    for (const id of [...timeouts.keys()]) {
      const task = timeouts.get(id);
      if (!task) continue;
      timeouts.delete(id);
      task();
    }
  };
  const settle = async () => {
    await flushMicrotasks();
    fireTimers();
    await flushMicrotasks();
  };
  /** History roots invalidated since the last call, sorted. */
  const takeHistoryRoots = (): string[] => {
    const keys = historyKeys.splice(0);
    for (const key of keys) {
      assert.equal(key[1], NAMESPACE, 'invalidation is fenced to the session namespace');
      assert.equal(key[2], true, 'a history refresh cancels the stale in-flight read');
    }
    return keys.map((key) => String(key[0])).sort();
  };

  exports.brokerRealtimeService.connect();
  await flushMicrotasks();
  assert.equal(sockets.length, 1, 'the trade socket was opened');
  const socket = sockets[0];
  socket.readyState = FakeWebSocket.OPEN;
  assert.ok(socket.onopen && socket.onmessage);
  socket.onopen();
  await settle();
  const reconnectRoots = takeHistoryRoots();
  lifecycleRoots.splice(0);

  return {
    reconnectRoots,
    deliver: (frame: string) => { socket.onmessage?.({ data: frame }); },
    settle,
    takeHistoryRoots,
    takeLifecycleRoots: () => lifecycleRoots.splice(0).sort(),
    /** The open positions the app already holds when the next frame arrives. */
    setPositions: (positions: typeof positionsState.positions) => { positionsState.positions = positions; },
    holdRefreshes: () => { holdInvalidations = true; },
    releaseRefreshes: () => {
      holdInvalidations = false;
      held.splice(0).forEach((release) => release());
    },
    assertNoErrors: () => assert.deepEqual(errors, []),
  };
}

test('opening or increasing a position refreshes deals but never re-walks closed-position history', async () => {
  const realtime = await mountConnectedRealtimeService();
  // A (re)connect may have missed a close, so it still refreshes everything.
  assert.deepEqual(realtime.reconnectRoots, ALL_HISTORY_ROOTS);

  for (const type of ['position_opened', 'position_increased']) {
    realtime.deliver(positionEvent(type));
    await realtime.settle();
    assert.deepEqual(realtime.takeHistoryRoots(), ENTRY_DEAL_ROOTS, type);
    // Balance, margin and order caches still follow every fill.
    assert.deepEqual(
      realtime.takeLifecycleRoots(),
      ['accountOrders', 'accountSummary', 'ordersByLogin', 'pendingOrders'],
      type,
    );
  }
  realtime.assertNoErrors();
});

test('every event that can close volume still refreshes closed-position history', async () => {
  const realtime = await mountConnectedRealtimeService();

  for (const [type, row] of [
    ['position_closed', { price_close: 4050.1, profit: 1.21 }],
    ['position_closed', { close_reason: 'sl', price_close: 4040, profit: -8.89 }],
    ['position_partial_close', { volume: 0.005 }],
    ['position_decreased', { volume: 0.005 }],
    ['position_reversed', { side: 'sell' }],
  ] as const) {
    realtime.deliver(positionEvent(type, row));
    await realtime.settle();
    assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS, `${type} ${JSON.stringify(row)}`);
  }
  realtime.assertNoErrors();
});

test('a partial close arrives as position_updated: lost volume refreshes closed history, a reprice does not', async () => {
  const realtime = await mountConnectedRealtimeService();
  realtime.setPositions([{ id: '5201234', volume: 0.02, side: 'buy' }]);

  // Routine reprice push: the same event name with an unchanged volume.
  realtime.deliver(positionEvent('position_updated', { volume: 0.02, price_current: 4050.1, profit: 2.4 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), [], 'a reprice must never reload history');

  // Partial close or netting reduction: the gateway sends no close event,
  // only the smaller volume.
  realtime.deliver(positionEvent('position_updated', { volume: 0.01 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS);

  // Netting increase: nothing was closed.
  realtime.deliver(positionEvent('position_updated', { volume: 0.05 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), []);

  // Netting reversal: the side flips.
  realtime.deliver(positionEvent('position_updated', { volume: 0.03, side: 'sell' }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS);

  // The same evidence inside a batch of rows.
  realtime.deliver(JSON.stringify({
    channel: `positions.${LOGIN}`,
    data: { type: 'position_update', data: [{ ticket: 5201234, volume: 0.005, profit: 1 }] },
  }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS);

  // A batch of plain price updates stays silent.
  realtime.deliver(JSON.stringify({
    channel: `positions.${LOGIN}`,
    data: { type: 'position_update', data: [{ ticket: 5201234, volume: 0.02, profit: 3.1 }] },
  }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), []);
  realtime.assertNoErrors();
});

test('one closing event widens a coalesced batch, and the next entry is narrow again', async () => {
  const realtime = await mountConnectedRealtimeService();

  realtime.deliver(positionEvent('position_opened', { ticket: 5201235 }));
  realtime.deliver(positionEvent('position_closed', { ticket: 5201234 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS, 'open then close in one batch');

  realtime.deliver(positionEvent('position_closed', { ticket: 5201235 }));
  realtime.deliver(positionEvent('position_opened', { ticket: 5201236 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS, 'close then open in one batch');

  // The wide scope was consumed by its own flush.
  realtime.deliver(positionEvent('position_opened', { ticket: 5201237 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ENTRY_DEAL_ROOTS);
  realtime.assertNoErrors();
});

test('a close that lands while an entry refresh is in flight gets its own full refresh', async () => {
  const realtime = await mountConnectedRealtimeService();

  realtime.holdRefreshes();
  realtime.deliver(positionEvent('position_opened', { ticket: 5201240 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ENTRY_DEAL_ROOTS, 'the entry refresh started narrow');

  // Still in flight: the close is queued, not dropped and not merged away.
  realtime.deliver(positionEvent('position_closed', { ticket: 5201240 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), [], 'nothing overlaps the in-flight refresh');

  realtime.releaseRefreshes();
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS, 'the trailing refresh covers the close');

  // A rapid run of entries (several taps in a row) stays narrow throughout.
  for (let tap = 0; tap < 5; tap += 1) {
    realtime.deliver(positionEvent('position_opened', { ticket: 5201250 + tap }));
  }
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ENTRY_DEAL_ROOTS);
  realtime.assertNoErrors();
});
