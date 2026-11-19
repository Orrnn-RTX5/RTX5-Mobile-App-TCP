// ============================================================================
// FILE: src/api/tcpBrokerSwitch.test.ts
// PURPOSE: Unit tests for `switchTcpBroker` (`src/api/broker.ts`) and
//          `authenticateGuest` (`src/api/guestAuthentication.ts`) verifying
//          that the local TCP client bridge (`127.0.0.1:18404`) checks
//          `/api/tcp-client/status` before calling `/api/tcp-client/switch-broker`,
//          avoids redundant redials when already connected to the target broker,
//          and honors `AbortSignal` cancellation before sending credentials.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner and TestContext type.
import test, { type TestContext } from 'node:test';

// Import the TCP bridge broker-switching helper under test.
import { switchTcpBroker } from './broker';

// Import guest authentication helpers to verify login integration with `switchTcpBroker`.
import { authenticateGuest, GuestAuthError, loginRequestBody } from './guestAuthentication';

// Import public broker context setter for configuring guest login test fixtures.
import { setPublicBrokerContext } from '../state/publicBrokerContext';

// Import the public broker fixture builder.
import { publicBrokerFixture } from '../testFixtures/publicBroker';

// The bridge closes and redials both encrypted broker sessions on every
// switch-broker call, even to its current target, and the next request waits
// for that redial. Its status read is local and costs a few milliseconds.
const STATUS_URL = 'http://127.0.0.1:18404/api/tcp-client/status';
const SWITCH_URL = 'http://127.0.0.1:18404/api/tcp-client/switch-broker';
const YO4X_ADDR = '185.126.217.108:4443';

// Helper returning a 200 OK bridge status response indicating the bridge is already connected to `yo4x`.
const onYo4x = () => json({ app: 'mobile', broker_id: 'yo4x', broker_name: 'yo4x', target_tcp: YO4X_ADDR, connected: true });

// Helper to construct a 200 OK JSON HTTP Response.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

// Recorded request entry captured by `mockFetch`.
type BridgeRequest = { url: string; body?: unknown };

// Replace `globalThis.fetch` for the duration of a test and record all bridge/auth HTTP calls.
function mockFetch(t: TestContext, respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const original = globalThis.fetch;
  const requests: BridgeRequest[] = [];
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined });
    if (String(url) === SWITCH_URL) return json({ ok: true });
    return respond(String(url), init);
  }) as typeof fetch;

  t.after(() => { globalThis.fetch = original; setPublicBrokerContext(null); });

  return requests;
}

// Verify `switchTcpBroker` skips `/api/tcp-client/switch-broker` when `/api/tcp-client/status` already matches.
test('a bridge that already targets the broker is not redialed', async t => {
  const requests = mockFetch(t, onYo4x);
  await switchTcpBroker({ broker_id: 'yo4x', broker_name: 'yo4x', tcp_addr: YO4X_ADDR });

  // Callers that know only the broker ID compare the ID alone.
  await switchTcpBroker({ brokerId: 'yo4x' });
  assert.deepEqual(requests.map(request => request.url), [STATUS_URL, STATUS_URL]);
});

// Verify `switchTcpBroker` calls `/api/tcp-client/switch-broker` when broker_id, tcp_addr, or casing differs.
test('a different broker, address or ID spelling still switches the bridge', async t => {
  const requests = mockFetch(t, onYo4x);
  await switchTcpBroker({ broker_id: 'tradex', broker_name: 'Tradex', tcp_addr: '194.110.169.111:4443' });
  assert.deepEqual(requests, [
    { url: STATUS_URL, body: undefined },
    { url: SWITCH_URL, body: { broker_id: 'tradex', name: 'Tradex', tcp_addr: '194.110.169.111:4443' } },
  ]);

  for (const target of [{ broker_id: 'yo4x', tcp_addr: '185.126.217.109:4443' }, { brokerId: 'YO4X' }]) {
    requests.length = 0;
    await switchTcpBroker(target);
    assert.deepEqual(requests.map(request => request.url), [STATUS_URL, SWITCH_URL]);
  }
});

// Verify `switchTcpBroker` safely falls back to calling `/api/tcp-client/switch-broker` whenever status check fails or is incomplete.
test('an unavailable or unreadable bridge status falls back to switching', async t => {
  const answers: Array<() => Response> = [
    () => new Response('{}', { status: 404 }),
    () => { throw new TypeError('Network request failed'); },
    () => new Response('not json', { status: 200 }),
    () => json(null),
    () => json({ broker_id: 'yo4x' }),
    () => json({ broker_id: 7, target_tcp: YO4X_ADDR }),
  ];

  let answer = answers[0];
  const requests = mockFetch(t, () => answer());
  for (const next of answers) {
    answer = next; requests.length = 0;
    await switchTcpBroker({ broker_id: 'yo4x', tcp_addr: YO4X_ADDR });
    assert.deepEqual(requests.map(request => request.url), [STATUS_URL, SWITCH_URL]);
  }
});

// Verify an already-aborted signal prevents both the status check and the switch call.
test('a cancelled caller neither reads nor switches the bridge', async t => {
  const requests = mockFetch(t, onYo4x);
  const controller = new AbortController(); controller.abort();
  await switchTcpBroker({ broker_id: 'tradex', tcp_addr: '194.110.169.111:4443' }, controller.signal);
  assert.deepEqual(requests, []);
});

// Verify `authenticateGuest` checks bridge status and immediately posts `/auth/login` when already on the target broker.
test('login on the current broker sends the credentials right after the status read', async t => {
  const requests = mockFetch(t, url => url === STATUS_URL
    ? onYo4x()
    : json({ access_token: 'jwt', account_login: 10001, broker_id: 'yo4x' }));

  const context = setPublicBrokerContext(publicBrokerFixture('yo4x', { tcp_addr: YO4X_ADDR }))!;
  assert.equal(context.endpoints.tcpAddr, YO4X_ADDR);
  const session = await authenticateGuest(context, 'login', loginRequestBody('10001', 'secret', 'yo4x'), new AbortController().signal);
  assert.equal(session.accountLogin, '10001');
  assert.deepEqual(requests.map(request => request.url), [STATUS_URL, `${context.extendedApiBase}/auth/login`]);
});

// Verify cancelling login while the bridge status check is in flight aborts before sending `/auth/login` credentials.
test('a login cancelled during the bridge check never sends the credentials', async t => {
  const requests = mockFetch(t, (_url, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })), { once: true });
  }));

  const context = setPublicBrokerContext(publicBrokerFixture('yo4x', { tcp_addr: YO4X_ADDR }))!;
  const controller = new AbortController();
  const login = authenticateGuest(context, 'login', loginRequestBody('10001', 'secret', 'yo4x'), controller.signal);
  controller.abort();
  await assert.rejects(login, error => error instanceof GuestAuthError && error.code === 'AUTH_CANCELLED');
  assert.deepEqual(requests.map(request => request.url), [STATUS_URL]);
});
