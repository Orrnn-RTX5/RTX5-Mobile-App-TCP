/**
 * ============================================================================
 * TEST FILE: BrokerRealtimeService.historyScope.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   After a trade event the trading socket service reloads ("refreshes") the
 *   saved trade history. There are three history caches: the closed positions,
 *   the deals, and the deals of the account. Reloading the closed positions is
 *   expensive: the server needs many requests and writes a journal line for
 *   each one. So the rule is:
 *     - an OPEN or an INCREASE (nothing was closed) refreshes only the two deal
 *       caches,
 *     - every event that can CLOSE volume refreshes all three caches.
 *   The tests also check the tricky cases: a partial close that arrives as a
 *   plain update, several events combined into one refresh, and a close that
 *   arrives while another refresh is still running.
 *
 * HOW THIS TEST RUNS THE REAL CODE (important, it is unusual)
 *   The service imports React Native, so it cannot simply be imported here.
 *   Instead the test reads the whole service file as plain text, turns it into
 *   normal JavaScript with the TypeScript compiler, and runs it in a separate
 *   sandbox. In that sandbox every import of the service is answered from a
 *   table: the small helper modules are the REAL ones, while storage, network,
 *   the session store and the screen are FAKES. The WebSocket and the timers are
 *   fakes too, so the test decides when messages arrive and when timers fire.
 *   If the service starts to import a new module, the sandbox refuses it and the
 *   test fails with "unexpected import" until the table gets that module.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "deliver" feeds one socket message to the service
 *   - "settle" lets the service finish its work (promises and timers)
 *   - "takeHistoryRoots" gives the history caches refreshed since the last call
 *   - "assert.deepEqual(a, b)" means: a must be equal to b, otherwise it fails
 */

// Node's built-in tools: compare values, read files, build paths, run code in a
// sandbox, register tests. "ts" is the TypeScript compiler.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// The real helper modules. They are handed to the service in place of its imports.
import * as accountSocketHelpers from './accountSocket.helpers';
import * as binaryTradeEvents from './binaryTradeEvents';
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
// Read the service file as text and turn it into plain JavaScript, once.
const compiled = ts.transpileModule(
  readFileSync(resolve(process.cwd(), 'src/api/ws/BrokerRealtimeService.ts'), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } },
).outputText;

// The fake account number, and the cache name of its fake session.
const LOGIN = '200025';
const NAMESPACE = 'broker-a:200025:1:test-nonce';

// All three history caches (sorted): what a closing event must refresh.
const ALL_HISTORY_ROOTS = ['accountDeals', 'deals', 'positionHistory'];

// Only the two deal caches (sorted): what an open or an increase must refresh.
const ENTRY_DEAL_ROOTS = ['accountDeals', 'deals'];

// Waits until every promise callback that is ready has run.
const flushMicrotasks = () => new Promise<void>((done) => setImmediate(done));

// Counter that gives every built message its own event id.
let eventSequence = 0;

// Builds one position message in the nested shape, as JSON text: a fake XAUUSD
// buy position with ticket 5201234. The second argument adds or changes fields.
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

// Starts the real service in the sandbox with all fakes, opens its fake socket,
// and gives back small controls for the test.
async function mountConnectedRealtimeService() {
  // Fake timers: each one is stored here and runs only when the test fires it.
  const timeouts = new Map<number, () => void>();
  let timerId = 0;

  // Every cache refresh asked through the query client: cache name, session
  // cache name, and the "cancel a running load" flag.
  const historyKeys: Array<readonly unknown[]> = [];

  // Every cache name refreshed through the session refresh helper (account
  // summary, orders, ...).
  const lifecycleRoots: string[] = [];

  // Every console error the service writes. The tests expect none.
  const errors: unknown[][] = [];

  // While holding is on, a cache refresh does not finish until the test lets it
  // go. This lets a test act while a refresh is still running.
  const held: Array<() => void> = [];
  let holdInvalidations = false;

  // Every fake socket the service opened.
  type FakeSocket = InstanceType<typeof FakeWebSocket>;
  const sockets: FakeSocket[] = [];

  // A fake WebSocket. It records the messages the service sends, and the test
  // calls its open and message handlers by hand.
  class FakeWebSocket {
    // The four socket states, with the same numbers as a real WebSocket.
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;

    // A new socket starts in the connecting state.
    readyState: number = FakeWebSocket.CONNECTING;

    // Every message the service sent on this socket.
    readonly sent: string[] = [];

    // The handlers the service sets: open, message, close, error.
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event?: { code?: number }) => void) | null = null;
    onerror: (() => void) | null = null;

    // A new socket remembers its address and adds itself to the list.
    constructor(readonly url: string) {
      sockets.push(this);
    }

    // Sending only records the message.
    send(message: string) {
      this.sent.push(message);
    }

    // Closing only changes the state.
    close() {
      this.readyState = FakeWebSocket.CLOSED;
    }
  }

  // The fake active broker session.
  const session = {
    brokerId: 'broker-a',
    accountLogin: LOGIN,
    apiBase: 'https://broker-a.example/api/v2',
    tradeWsBase: 'wss://broker-a.example/ws/v2',
    cacheNamespace: NAMESPACE,
    sessionEpoch: 1,
  };

  // The fake owner stamp: the full identity of the session that owns the socket.
  const ownerStamp = {
    brokerId: session.brokerId,
    accountLogin: session.accountLogin,
    apiBase: session.apiBase,
    cacheNamespace: session.cacheNamespace,
    sessionEpoch: session.sessionEpoch,
    credentialGeneration: 1,
    credentialIdentity: 'credential-1',
  };

  // A fake positions store. The test can set the positions the app holds; the
  // methods that change positions do nothing.
  const positionsState = {
    positions: [] as Array<{ id: string; volume: number; side: 'buy' | 'sell' }>,
    applyPositionsSnapshot() {},
    upsertPosition() {},
    finishOptimisticClose() {},
    refreshPositions: async () => {},
  };

  // Every import of the service, answered by a fake or by a real module.
  const modules: Record<string, unknown> = {
    // Fake broker API: gives the socket address with a token.
    '../brokerApi': { brokerApi: { getWebSocketUrl: async () => `${session.tradeWsBase}?token=access-1` } },

    // Real pending order helpers, with fake pending order stores.
    './pendingOrderEvents': pendingOrderEvents,
    '../orders/pendingOrders': { normalizePendingOrderDto: (row: unknown) => row },
    '../../state/pendingOrdersState': {
      removePendingOrder() {},
      upsertPendingOrder() {},
      usePendingOrdersState: { getState: () => ({ cacheNamespace: NAMESPACE, orders: [] }) },
    },
    '../../state/pendingOrderNotifications': { notifyPendingOrder() {} },

    // React Native: app state and platform OS.
    'react-native': { AppState: { currentState: 'active' }, Platform: { OS: 'ios' } },

    // Fake feed WebSocket factory returning the test FakeWebSocket.
    './feedWebSocket': {
      createFeedWebSocket: (url: string) => new FakeWebSocket(url),
    },

    // Fake live account store.
    '../../state/liveAccountState': {
      useLiveAccountState: { getState: () => ({ applyMetricsSnapshot() {}, updateMetrics() {} }) },
    },

    // The fake positions store from above.
    '../../state/positionsState': { usePositionsState: { getState: () => positionsState } },

    // Fake query client: records each refresh, and holds it when asked to.
    '../../state/providers/AppProviders': {
      appQueryClient: {
        invalidateQueries: (filters: { queryKey: readonly unknown[] }, options?: { cancelRefetch?: boolean }) => {
          historyKeys.push([...filters.queryKey, options?.cancelRefetch]);
          if (!holdInvalidations) return Promise.resolve();
          return new Promise<void>((release) => held.push(release));
        },
      },
    },

    // Fake active session store: one session that is always current.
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

    // Real socket helpers.
    './socketClosePolicy': socketClosePolicy,
    './socketPayloadIdentity': socketPayloadIdentity,
    './reconnectBackoff': reconnectBackoff,

    // Fake redaction: gives back the value unchanged.
    '../../utils/securityRedaction': { redactDiagnosticValue: (value: unknown) => value },

    // Fake session cache refresh: records the cache names.
    '../../query/authenticatedQueryScope': {
      invalidateSessionQueryRoots: async (_client: unknown, _namespace: string, roots: readonly string[]) => {
        lifecycleRoots.push(...roots);
      },
    },

    // Real position policy and account helpers.
    './realtimePositionPolicy': realtimePositionPolicy,
    './accountSocket.helpers': accountSocketHelpers,

    // Fake modify-position coordinator.
    '../../features/trade/modifyPositionCoordinator': {
      notifyModifyPositionSocketHint() {},
      notifyModifyPositionSocketSubscription() {},
    },

    // No local position change is in progress.
    '../../state/positionsMutationBarrier': { hasProtectedPositionsMutation: () => false },

    // Real position state helpers.
    '../../state/positionsState.helpers': positionsStateHelpers,

    // Fake Terminal journal.
    '../../state/terminalJournalState': {
      recordProtectionTriggeredJournalEvent() {},
      recordTerminalExecutionEvent: () => false,
    },

    // Fake order command realtime notifier.
    '../orders/orderCommands': {
      notifyOrderCommandRealtimeEvent: () => false,
    },

    // Real protection event, binary trade event, and trade socket protocol helpers.
    './binaryTradeEvents': binaryTradeEvents,
    './protectionTriggeredEvent': protectionTriggeredEvent,
    './tradeSocketProtocol': tradeSocketProtocol,
    '../../state/useConnectionTelemetryStore': {
      useConnectionTelemetryStore: {
        getState: () => ({
          setConnectionState() {},
          setAccountStreamState() {},
          setTradeApiState() {},
          recordWsLatency() {},
          resetWsLatency() {},
        }),
      },
    },
    '../../utils/rttFormat': {
      extractPongEchoId: () => null,
      monotonicNow: () => Date.now(),
      WS_PONG_TIMEOUT_MS: 15_000,
    },
  };

  // The sandbox writes the exports of the service here.
  const exports = {} as {
    brokerRealtimeService: { connect: () => void };
  };

  // Run the service code in the sandbox, with the fakes below.
  runInNewContext(compiled, {
    exports,

    // The fake WebSocket class.
    WebSocket: FakeWebSocket,

    // A quiet console that only records errors.
    console: {
      log() {},
      warn() {},
      error: (...args: unknown[]) => { errors.push(args); },
    },

    // Fake timers: stored, and run only when the test fires them.
    setTimeout: (task: () => void) => { timeouts.set(++timerId, task); return timerId; },
    clearTimeout: (id: number) => { timeouts.delete(id); },

    // The 15 s heartbeat is never due inside a test.
    setInterval: () => ++timerId,
    clearInterval: () => {},

    // Only the modules in the table may be imported.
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

  // One full step of the service: let promises run, fire the timers, and let
  // promises run again.
  const settle = async () => {
    await flushMicrotasks();
    fireTimers();
    await flushMicrotasks();
  };

  /** History roots invalidated since the last call, sorted. */
  const takeHistoryRoots = (): string[] => {
    // Take every recorded refresh and empty the list.
    const keys = historyKeys.splice(0);

    // Each refresh must use this session's cache name and cancel a stale load.
    for (const key of keys) {
      assert.equal(key[1], NAMESPACE, 'invalidation is fenced to the session namespace');
      assert.equal(key[2], true, 'a history refresh cancels the stale in-flight read');
    }

    // Give back only the cache names, sorted.
    return keys.map((key) => String(key[0])).sort();
  };

  // Start the service. It gets the address and opens one fake socket.
  exports.brokerRealtimeService.connect();
  await flushMicrotasks();
  assert.equal(sockets.length, 1, 'the trade socket was opened');

  // Mark the socket open and call its open handler, as a real socket would.
  const socket = sockets[0];
  socket.readyState = FakeWebSocket.OPEN;
  assert.ok(socket.onopen && socket.onmessage);
  socket.onopen();
  await settle();

  // Keep the refreshes caused by the connect (the first test checks them),
  // then clear both lists so every test starts clean.
  const reconnectRoots = takeHistoryRoots();
  lifecycleRoots.splice(0);

  // The controls for the test.
  return {
    // The history caches refreshed by the connect.
    reconnectRoots,

    // Feeds one message to the socket's message handler.
    deliver: (frame: string) => { socket.onmessage?.({ data: frame }); },
    settle,
    takeHistoryRoots,

    // The other cache names refreshed since the last call, sorted.
    takeLifecycleRoots: () => lifecycleRoots.splice(0).sort(),

    /** The open positions the app already holds when the next frame arrives. */
    setPositions: (positions: typeof positionsState.positions) => { positionsState.positions = positions; },

    // Start holding cache refreshes (they do not finish).
    holdRefreshes: () => { holdInvalidations = true; },

    // Stop holding, and let every held refresh finish.
    releaseRefreshes: () => {
      holdInvalidations = false;
      held.splice(0).forEach((release) => release());
    },

    // The service wrote no console errors.
    assertNoErrors: () => assert.deepEqual(errors, []),
  };
}

// RULE: opening or increasing a position refreshes only the two deal caches,
// never the closed-position history. The account and order caches still follow.
test('opening or increasing a position refreshes deals but never re-walks closed-position history', async () => {
  const realtime = await mountConnectedRealtimeService();

  // A (re)connect may have missed a close, so it still refreshes everything.
  assert.deepEqual(realtime.reconnectRoots, ALL_HISTORY_ROOTS);

  // An open, then an increase: each one refreshes only the deal caches.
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

// RULE: every event that can close volume refreshes all three history caches.
test('every event that can close volume still refreshes closed-position history', async () => {
  const realtime = await mountConnectedRealtimeService();

  // A close, a stop loss close, a partial close, a decrease and a reversal.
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

// RULE: a partial close can arrive as a plain update event. Lost volume or a
// flipped side refreshes the history; a price update or a bigger size does not.
// The same is true inside a batch of rows.
test('a partial close arrives as position_updated: lost volume refreshes closed history, a reprice does not', async () => {
  const realtime = await mountConnectedRealtimeService();

  // The app holds one buy position of 0.02 lots.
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

// RULE: when an open and a close are combined into one refresh, that refresh
// covers all three caches, in either order. The next open alone is narrow again.
test('one closing event widens a coalesced batch, and the next entry is narrow again', async () => {
  const realtime = await mountConnectedRealtimeService();

  // An open, then a close, before the refresh runs: a full refresh.
  realtime.deliver(positionEvent('position_opened', { ticket: 5201235 }));
  realtime.deliver(positionEvent('position_closed', { ticket: 5201234 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ALL_HISTORY_ROOTS, 'open then close in one batch');

  // A close, then an open: also a full refresh.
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

// RULE: a close that arrives while a narrow (deals only) refresh is still running
// is not lost: a full refresh runs after the first one ends. Many quick opens in a
// row stay narrow.
test('a close that lands while an entry refresh is in flight gets its own full refresh', async () => {
  const realtime = await mountConnectedRealtimeService();

  // Hold refreshes, then open a position: the narrow refresh starts and waits.
  realtime.holdRefreshes();
  realtime.deliver(positionEvent('position_opened', { ticket: 5201240 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), ENTRY_DEAL_ROOTS, 'the entry refresh started narrow');

  // Still in flight: the close is queued, not dropped and not merged away.
  realtime.deliver(positionEvent('position_closed', { ticket: 5201240 }));
  await realtime.settle();
  assert.deepEqual(realtime.takeHistoryRoots(), [], 'nothing overlaps the in-flight refresh');

  // Let the first refresh finish: the queued full refresh runs.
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

test('position_opened and position_modified reconcile positions via REST even without terminal fields', async () => {
  const timeouts: Array<() => void> = [];
  let refreshCount = 0;
  const sockets: Array<{
    readyState: number;
    onopen: (() => void) | null;
    onmessage: ((event: { data: string }) => void) | null;
    onclose: (() => void) | null;
    onerror: (() => void) | null;
    sent: string[];
    close: () => void;
  }> = [];
  class FakeWebSocket {
    static readonly CONNECTING = 0;
    static readonly OPEN = 1;
    static readonly CLOSING = 2;
    static readonly CLOSED = 3;
    readyState = FakeWebSocket.CONNECTING;
    readonly sent: string[] = [];
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() { sockets.push(this); }
    send(msg: string) { this.sent.push(msg); }
    close() { this.readyState = FakeWebSocket.CLOSED; }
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
    positions: [{ id: '5201234', volume: 0.01, side: 'buy' as const, sl: 0, tp: 0 }],
    applyPositionsSnapshot() {},
    upsertPosition() {},
    finishOptimisticClose() {},
    refreshPositions: async () => { refreshCount += 1; },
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
    './feedWebSocket': { createFeedWebSocket: () => new FakeWebSocket() },
    '../../state/liveAccountState': {
      useLiveAccountState: { getState: () => ({ applyMetricsSnapshot() {}, updateMetrics() {} }) },
    },
    '../../state/positionsState': { usePositionsState: { getState: () => positionsState } },
    '../../state/providers/AppProviders': {
      appQueryClient: { invalidateQueries: () => Promise.resolve() },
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
    '../../utils/securityRedaction': { redactDiagnosticValue: (v: unknown) => v },
    '../../query/authenticatedQueryScope': { invalidateSessionQueryRoots: async () => {} },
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
    './binaryTradeEvents': binaryTradeEvents,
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
  runInNewContext(compiled, {
    exports,
    WebSocket: FakeWebSocket,
    console: { log() {}, warn() {}, error() {} },
    setTimeout: (task: () => void) => { timeouts.push(task); return timeouts.length; },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    require: (name: string) => modules[name],
  });
  exports.brokerRealtimeService.connect();
  await flushMicrotasks();
  const socket = sockets[0];
  socket.readyState = FakeWebSocket.OPEN;
  socket.onopen?.();
  while (timeouts.length) timeouts.shift()?.();
  await flushMicrotasks();
  refreshCount = 0;

  // Remote position_modified with updated SL triggers REST reconcile even though it is non-terminal.
  socket.onmessage?.({
    data: positionEvent('position_modified', { ticket: 5201234, price_sl: 4010.0, price_tp: 4100.0 }),
  });
  while (timeouts.length) timeouts.shift()?.();
  await flushMicrotasks();
  assert.equal(refreshCount, 1);

  // Remote position_opened triggers REST reconcile to populate full protection/margin state.
  socket.onmessage?.({
    data: positionEvent('position_opened', { ticket: 5209999 }),
  });
  while (timeouts.length) timeouts.shift()?.();
  await flushMicrotasks();
  assert.equal(refreshCount, 2);
});
