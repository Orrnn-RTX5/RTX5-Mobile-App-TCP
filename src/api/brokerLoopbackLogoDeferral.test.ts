// ============================================================================
// FILE: src/api/brokerLoopbackLogoDeferral.test.ts
// ============================================================================
//
// Regression test for L5:
//   When the primary broker directory origin is the embedded loopback bridge
//   (`http://127.0.0.1:18404/api/v2`) and no extra secondary broker IDs are
//   configured (`EXPO_PUBLIC_ADDITIONAL_BROKER_IDS = ''`), `getBrokerDirectory()`
//   must return the loopback primary directory immediately without blocking
//   Guest startup on a slow remote HTTPS SuperAdmin logo download.
//   When `forceRefresh: true` is passed, fresh SuperAdmin logos are still awaited.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL = 'http://127.0.0.1:18404/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL =
  'https://superadmin-prod.orrnn.com/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_IDS = '';

let originalFetch: typeof globalThis.fetch;

test.beforeEach(() => {
  originalFetch = globalThis.fetch;
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

const SAMPLE_SERVER = {
  id: 4,
  broker_id: 'Orrnn',
  broker_name: 'ORRNN',
  created_at: 1_789_643_254,
  protocol: 'http',
  server: '127.0.0.1:18404',
  server_ip: '127.0.0.1',
  server_port: 18404,
  server_url: 'http://127.0.0.1:18404',
  market_api_url: 'http://127.0.0.1:18404',
  services_domain: '127.0.0.1:18404',
  feed_wss_url: 'ws://127.0.0.1:18404/ws/feed',
  feed_status_https_url: 'http://127.0.0.1:18404/ws/feed/status',
};

test('L5: loopback getBrokerDirectory returns immediately without awaiting slow SuperAdmin logos unless forceRefresh is true', async () => {
  const { getBrokerDirectory, __clearBrokerDirectoryReadCacheForTests } = await import('./broker');
  __clearBrokerDirectoryReadCacheForTests();

  let releaseSuperAdmin!: () => void;
  const superAdminGate = new Promise<void>((resolve) => {
    releaseSuperAdmin = resolve;
  });
  let superAdminRequests = 0;

  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1:18404/')) {
      return new Response(JSON.stringify([SAMPLE_SERVER]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.startsWith('https://superadmin-prod.orrnn.com/')) {
      superAdminRequests += 1;
      await superAdminGate;
      return new Response(
        JSON.stringify([
          {
            ...SAMPLE_SERVER,
            logo_url: 'https://superadmin-prod.orrnn.com/logos/orrnn.png',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  // 1. Default call MUST resolve while SuperAdmin fetch is still blocked behind `superAdminGate`.
  const fastResult = await Promise.race([
    getBrokerDirectory(),
    new Promise<'TIMED_OUT'>((resolve) => setTimeout(() => resolve('TIMED_OUT'), 250)),
  ]);
  assert.notEqual(fastResult, 'TIMED_OUT', 'getBrokerDirectory must not block on remote SuperAdmin logos');
  if (fastResult === 'TIMED_OUT') return;
  assert.equal(fastResult.selectableServers.length, 1);
  assert.equal(fastResult.selectableServers[0].broker_id, 'Orrnn');
  assert.equal(superAdminRequests, 1, 'background logo warmup should still have been triggered');

  // 2. Release the gate and confirm forceRefresh: true STILL awaits SuperAdmin.
  let forcedSettled = false;
  let releaseForcedGate!: () => void;
  const forcedGate = new Promise<void>((resolve) => {
    releaseForcedGate = resolve;
  });
  releaseSuperAdmin();
  await Promise.resolve();
  await Promise.resolve();

  __clearBrokerDirectoryReadCacheForTests();
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url.startsWith('http://127.0.0.1:18404/')) {
      return new Response(JSON.stringify([SAMPLE_SERVER]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    await forcedGate;
    return new Response(
      JSON.stringify([
        {
          ...SAMPLE_SERVER,
          logo_url: 'https://superadmin-prod.orrnn.com/logos/orrnn.png',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  const forcedPromise = getBrokerDirectory({ forceRefresh: true }).then((res) => {
    forcedSettled = true;
    return res;
  });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(forcedSettled, false, 'forceRefresh: true must await remote SuperAdmin logos');

  releaseForcedGate();
  const forcedResult = await forcedPromise;
  assert.equal(forcedSettled, true);
  assert.equal(forcedResult.selectableServers[0].broker_id, 'Orrnn');
});
