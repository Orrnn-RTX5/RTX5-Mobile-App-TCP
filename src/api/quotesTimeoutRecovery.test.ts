// ============================================================================
// FILE: src/api/quotesTimeoutRecovery.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   1. Loopback `getBrokerDirectory()` with an allowlisted secondary broker
//      (`yo4x`) returns immediately instead of blocking on a hung or 401
//      remote Super Admin, still awaits it on `forceRefresh: true`, enters a
//      failure cooldown after a 401, and retries the loopback directory once
//      after a transient network refusal.
//   2. `selectGuestBroker` waits for the bounded TCP bridge switch before
//      setting the public broker context, and an older selection can never
//      overwrite a newer one.
//   3. `GuestFlowHost` reconcile syncs guest preferences, falls back to
//      case-insensitive broker ID matching, resets a failed startup
//      selection, and awaits the bounded loopback switch before exposing
//      the new public context.
//   4. `releaseOtaReloadQuiesce()` releases the quiesce flag synchronously
//      and schedules best-effort socket and query recovery without throwing.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/api/quotesTimeoutRecovery.test.ts
// ============================================================================

// Import strict assertion helpers, filesystem/path utilities, Node VM runner, test runner, and TypeScript compiler.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

// Import the valid public broker fixture builder (no runtime dependencies).
import { publicBrokerFixture } from '../testFixtures/publicBroker';

// Configure the loopback primary plus allowlisted secondary Super Admin
// before any dynamic import reads the directory configuration.
process.env.EXPO_PUBLIC_BROKER_DIRECTORY_BASE_URL = 'http://127.0.0.1:18404/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_DIRECTORY_BASE_URL = 'https://superadmin.orrnn.com/api/v2';
process.env.EXPO_PUBLIC_ADDITIONAL_BROKER_IDS = 'yo4x';

// Expo's winter runtime (pulled in by the OTA recovery dynamic imports)
// expects the usual React Native __DEV__ global to exist under Node.
(globalThis as { __DEV__?: boolean }).__DEV__ = false;

const PRIMARY_URL = 'http://127.0.0.1:18404/api/v2/broker/servers';
const ADDITIONAL_URL = 'https://superadmin.orrnn.com/api/v2/broker/servers';
const BRIDGE_STATUS_URL = 'http://127.0.0.1:18404/api/tcp-client/status';

// Minimal valid loopback directory row served by the embedded bridge.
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

// Wrap a JSON body in a 200 OK Response with helpers from the other suites.
const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

let originalFetch: typeof globalThis.fetch;

test.beforeEach(() => {
  originalFetch = globalThis.fetch;
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

// TEST 1: Default loopback reads defer the remote Super Admin (hung and 401),
// forced refreshes still await it, and a 401 enters the deferred cooldown.
test('loopback directory with yo4x allowlisted does not block on hung or 401 Super Admin and cools down after failure', async () => {
  const { getBrokerDirectory, __clearBrokerDirectoryReadCacheForTests } = await import('./broker');

  // Phase A: a hung Super Admin must not block the default loopback read,
  // while the background warmup is still kicked off exactly once.
  __clearBrokerDirectoryReadCacheForTests();
  let releaseSuperAdmin!: () => void;
  const superAdminGate = new Promise<void>((resolve) => { releaseSuperAdmin = resolve; });
  let superAdminRequests = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === PRIMARY_URL) return jsonResponse([SAMPLE_SERVER]);
    if (url === ADDITIONAL_URL) {
      superAdminRequests += 1;
      await superAdminGate;
      return jsonResponse([{ ...SAMPLE_SERVER, logo_url: 'https://superadmin.orrnn.com/logos/orrnn.png' }]);
    }
    if (url === BRIDGE_STATUS_URL) return jsonResponse({ connected: true });
    return jsonResponse([]);
  }) as typeof fetch;

  const fastResult = await Promise.race([
    getBrokerDirectory(),
    new Promise<'TIMED_OUT'>((resolve) => setTimeout(() => resolve('TIMED_OUT'), 250)),
  ]);
  assert.notEqual(fastResult, 'TIMED_OUT', 'default loopback read must not await hung Super Admin');
  if (fastResult !== 'TIMED_OUT') {
    assert.equal(fastResult.selectableServers.length, 1);
    assert.equal(fastResult.selectableServers[0].broker_id, 'Orrnn');
  }
  assert.equal(superAdminRequests, 1, 'background Super Admin warmup should be kicked off once');
  releaseSuperAdmin();
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Phase B: forceRefresh still awaits the remote Super Admin directory.
  __clearBrokerDirectoryReadCacheForTests();
  let releaseForced!: () => void;
  const forcedGate = new Promise<void>((resolve) => { releaseForced = resolve; });
  let forcedSettled = false;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === PRIMARY_URL) return jsonResponse([SAMPLE_SERVER]);
    if (url === ADDITIONAL_URL) {
      await forcedGate;
      return jsonResponse({ detail: 'unauthorized' }, 401);
    }
    return jsonResponse([]);
  }) as typeof fetch;

  const forcedPromise = getBrokerDirectory({ forceRefresh: true }).then((res) => {
    forcedSettled = true;
    return res;
  });
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(forcedSettled, false, 'forceRefresh: true must still await Super Admin');
  releaseForced();
  const forcedResult = await forcedPromise;
  assert.equal(forcedSettled, true);
  assert.equal(forcedResult.selectableServers[0]?.broker_id, 'Orrnn');

  // Phase C: a 401 background failure enters the deferred cooldown, so the
  // next default read resolves from loopback without hammering Super Admin.
  __clearBrokerDirectoryReadCacheForTests();
  let unauthorizedRequests = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === PRIMARY_URL) return jsonResponse([SAMPLE_SERVER]);
    if (url === ADDITIONAL_URL) {
      unauthorizedRequests += 1;
      return jsonResponse({ detail: 'unauthorized' }, 401);
    }
    return jsonResponse([]);
  }) as typeof fetch;

  const first = await getBrokerDirectory();
  assert.equal(first.selectableServers[0]?.broker_id, 'Orrnn');
  assert.equal(unauthorizedRequests, 1, 'first default read kicks one background warmup');

  // Give the background failure time to record its cooldown timestamp.
  await new Promise((resolve) => setTimeout(resolve, 100));

  const second = await getBrokerDirectory();
  assert.equal(second.selectableServers[0]?.broker_id, 'Orrnn');
  assert.equal(unauthorizedRequests, 1, 'deferred failure cooldown must stop Super Admin hammering');
});

// TEST 1B: A transient loopback network refusal retries once after bridge readiness.
test('loopback broker servers retry once after bridge readiness on transient network failure', async () => {
  const { getBrokerDirectory, __clearBrokerDirectoryReadCacheForTests } = await import('./broker');
  __clearBrokerDirectoryReadCacheForTests();

  let serversAttempts = 0;
  let probeAttempts = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === PRIMARY_URL) {
      serversAttempts += 1;
      if (serversAttempts === 1) throw new TypeError('Network request failed');
      return jsonResponse([SAMPLE_SERVER]);
    }
    if (url === BRIDGE_STATUS_URL) {
      probeAttempts += 1;
      return jsonResponse({ connected: true, broker_id: 'Orrnn' });
    }
    if (url === ADDITIONAL_URL) return jsonResponse({ detail: 'unauthorized' }, 401);
    return jsonResponse([]);
  }) as typeof fetch;

  const directory = await getBrokerDirectory();
  assert.equal(directory.selectableServers[0]?.broker_id, 'Orrnn');
  assert.equal(serversAttempts, 2, 'transient loopback refusal must retry the servers read once');
  assert.ok(probeAttempts >= 1, 'retry must wait for loopback bridge readiness first');
});

// TEST 2: selectGuestBroker awaits the TCP switch before setting context and
// rejects out-of-order older selections, verified with a gated switch promise.
test('selectGuestBroker awaits switchTcpBroker before setPublicBrokerContext and guards out-of-order selections', async () => {
  const publicContext = await import('../state/publicBrokerContext');
  publicContext.setPublicBrokerContext(null);

  try {
    const compiled = ts.transpileModule(readFileSync(resolve(process.cwd(), 'src/services/selectGuestBroker.ts'), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
    }).outputText;

    const preferences = {
      isLoggedIn: false,
      brokerId: '',
      setQuoteSymbols: (_symbols: string[]) => undefined,
      setHasSetInitialSymbols: (_value: boolean) => undefined,
      setBrokerConnection: (id: string) => { preferences.brokerId = id; },
    };

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const switchOrder: string[] = [];

    const modules: Record<string, unknown> = {
      '../api/broker': {
        getBrokerDirectoryForBroker: async () => ({ selectableServers: [] }),
        switchTcpBroker: async (record: { broker_id: string }) => {
          switchOrder.push(record.broker_id);
          if (record.broker_id === 'First') await firstGate;
        },
      },
      '../state/publicBrokerContext': publicContext,
      '../state/userPreferences': { useUserPreferences: { getState: () => preferences } },
      '../state/activeBrokerSession': { captureActiveBrokerSession: () => null },
    };

    const exportsObj: { selectGuestBroker?: (record: any) => Promise<boolean> } = {};
    runInNewContext(compiled, {
      exports: exportsObj,
      AbortController,
      setTimeout,
      clearTimeout,
      require: (id: string) => {
        assert.ok(id in modules, `unexpected selection dependency: ${id}`);
        return modules[id];
      },
    });
    const select = exportsObj.selectGuestBroker!;
    assert.equal(typeof select, 'function');

    // Start the First selection; its switch is gated, so no context may be set yet.
    const firstPromise = select(publicBrokerFixture('First'));
    assert.equal(publicContext.getPublicBrokerContext(), null, 'context must wait for the TCP switch to settle');

    // A newer selection whose switch resolves immediately wins and commits.
    assert.equal(await select(publicBrokerFixture('Second')), true);
    assert.equal(publicContext.getPublicBrokerContext()?.brokerId, 'Second');
    assert.equal(preferences.brokerId, 'Second');

    // Releasing the gated older switch must not overwrite the newer selection.
    releaseFirst();
    assert.equal(await firstPromise, false, 'stale selection must return false after awaiting its switch');
    assert.equal(publicContext.getPublicBrokerContext()?.brokerId, 'Second');
    assert.deepEqual(switchOrder, ['First', 'Second']);
  } finally {
    publicContext.setPublicBrokerContext(null);
  }
});

// TEST 3: GuestFlowHost source contract for preference sync, case-insensitive
// fallback, startup reset, and the bounded loopback switch ordering.
test('GuestFlowHost reconcile syncs guest preferences, handles casing fallback, and bounds the loopback switch', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'), 'utf8');

  // No new imports: the VM-mocked host tests load this file with a fixed allowlist.
  assert.equal((source.match(/^import /gm) ?? []).length, 40, 'GuestFlowHost must not gain new imports');
  assert.equal((source.match(/import\s*\(/g) ?? []).length, 0, 'GuestFlowHost must not add dynamic imports');

  // Case-insensitive broker ID fallback when the exact filter finds nothing.
  assert.match(source, /row\.broker_id\.trim\(\)\.toLowerCase\(\) === normalizedTargetBrokerId/);

  // A rejected startup selection resets the attempted flag for a later retry.
  assert.match(source, /startupBrokerSelectionAttempted\.current = false;/);

  // Guest preference sync helper with the required mock-safe guard.
  assert.match(source, /const syncGuestPreferenceBroker = \(\) => \{/);
  assert.match(source, /typeof prefs\.setBrokerConnection === 'function'/);
  assert.match(source, /prefs\.setBrokerConnection\(verified\.brokerId, '', selected\.logo_url \?\? ''\)/);

  // The same-context early return still syncs preferences before returning.
  assert.match(source, /context\?\.brokerId === verified\.brokerId[\s\S]*?syncGuestPreferenceBroker\(\);\s*return;/);

  // Loopback guest brokers await the bounded switch before setting context.
  const loopbackIndex = source.indexOf("verified.apiBase.includes('127.0.0.1:18404')");
  const awaitIndex = source.indexOf('await switchTcpBroker(selected');
  assert.ok(loopbackIndex > 0, 'loopback guest detection must be present');
  assert.ok(awaitIndex > loopbackIndex, 'bounded loopback switch await must follow loopback detection');
  const setAfterAwait = source.indexOf('setPublicBrokerContext(selected)', awaitIndex);
  assert.ok(setAfterAwait > awaitIndex, 'loopback switch must settle before setPublicBrokerContext');
  assert.match(source, /setTimeout\([^\n]*1500\)/, 'loopback switch must be bounded to 1500ms');
});

// TEST 4: OTA quiesce release is synchronous, never throws, and schedules recovery.
test('releaseOtaReloadQuiesce releases the flag and schedules socket and query recovery without throwing', async () => {
  // Load the quiesce module in a VM sandbox (like the other host tests) so
  // its scheduled recovery imports resolve to recorders instead of pulling
  // React Native into the Node loader.
  const resumed: string[] = [];
  const recordResume = (name: string) => () => { resumed.push(name); };

  const sandboxModules: Record<string, unknown> = {
    './apiLatency': await import('../utils/apiLatency'),
    './startupDiagnostics': { logStartupDiagnostic: () => undefined },
    './loopbackBridgeReady': await import('../utils/loopbackBridgeReady'),
    '../api/ws/BrokerRealtimeService': { brokerRealtimeService: { resume: recordResume('brokerRealtimeService') } },
    '../api/ws/accountSocket': { accountWsService: { resume: recordResume('accountWsService') } },
    '../domain/candles/ws/candlesSocket': { candlesWsService: { resume: recordResume('candlesWsService') } },
    '../api/ws/socket': { wsService: { resume: recordResume('wsService') } },
    '../api/ws/quotesSocket': { quotesWsService: { connect: recordResume('quotesWsService.connect') } },
    '../api/ws/orrnnDemoPublicMarketSocket': { orrnnDemoPublicMarketSocket: { rescan: recordResume('orrnnDemoPublicMarketSocket.rescan') } },
    '../state/providers/AppProviders': {
      appQueryClient: {},
      recoverLifecycleAbortedActiveQueries: async () => { resumed.push('recoverLifecycleAbortedActiveQueries'); },
    },
    '../state/activeBrokerSession': { captureActiveBrokerSession: () => null },
    '../state/publicBrokerContext': { getPublicBrokerContext: () => ({ brokerId: 'Orrnn' }) },
  };

  const compiled = ts.transpileModule(readFileSync(resolve(process.cwd(), 'src/utils/otaSessionQuiesce.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exportsObj: { releaseOtaReloadQuiesce?: () => void } = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    setTimeout,
    clearTimeout,
    console,
    require: (id: string) => {
      assert.ok(id in sandboxModules, `unexpected quiesce dependency: ${id}`);
      return sandboxModules[id];
    },
  });
  const releaseOtaReloadQuiesce = exportsObj.releaseOtaReloadQuiesce!;
  assert.equal(typeof releaseOtaReloadQuiesce, 'function');

  const { isTimedFetchOtaReloadQuiesced, setTimedFetchOtaReloadQuiesced } = await import('../utils/apiLatency');

  try {
    setTimedFetchOtaReloadQuiesced(true);
    assert.equal(isTimedFetchOtaReloadQuiesced(), true);

    assert.doesNotThrow(() => releaseOtaReloadQuiesce());
    assert.equal(isTimedFetchOtaReloadQuiesced(), false, 'quiesce flag must release synchronously');

    // Wait for the scheduled best-effort recovery to run against the recorders.
    const deadline = Date.now() + 2000;
    while (!resumed.includes('recoverLifecycleAbortedActiveQueries') && Date.now() < deadline) {
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 25));
    }
    assert.deepEqual(
      [...resumed].sort(),
      [
        'accountWsService',
        'brokerRealtimeService',
        'candlesWsService',
        'orrnnDemoPublicMarketSocket.rescan',
        'recoverLifecycleAbortedActiveQueries',
        'wsService',
      ].sort(),
      'guest recovery must resume sockets, rescan the public socket, and recover queries',
    );
    assert.equal(isTimedFetchOtaReloadQuiesced(), false);
  } finally {
    setTimedFetchOtaReloadQuiesced(false);
  }

  const source = readFileSync(resolve(process.cwd(), 'src/utils/otaSessionQuiesce.ts'), 'utf8');
  assert.match(source, /export function releaseOtaReloadQuiesce\(\): void/);
  assert.match(source, /brokerRealtimeService\.resume\(\)/);
  assert.match(source, /accountWsService\.resume\(\)/);
  assert.match(source, /candlesWsService\.resume\(\)/);
  assert.match(source, /wsService\.resume\(\)/);
  assert.match(source, /quotesWsService\.connect\(\)/);
  assert.match(source, /orrnnDemoPublicMarketSocket\.rescan\(\)/);
  assert.match(source, /recoverLifecycleAbortedActiveQueries\(appQueryClient\)/);
});

// TEST 5: iOS cold-launch lifecycle abort preserves AbortError so
// recoverLifecycleAbortedActiveQueries refetches /broker/servers on 'active',
// and loopback 503 during 5G bridge startup retries cleanly for both directory & catalog.
test('iOS lifecycle abort stays recognizable for auto-recovery and loopback 503 retries cleanly on directory & guest catalog', async () => {
  const { getBrokerDirectory, __clearBrokerDirectoryReadCacheForTests } = await import('./broker');
  const {
    isAbortOrLifecycleSuspensionError,
    setTimedFetchBackgroundSuspended,
  } = await import('../utils/apiLatency');
  const publicContext = await import('../state/publicBrokerContext');
  const {
    getOrrnnDemoPublicMarketCatalog,
    resetOrrnnDemoPublicMarketCatalogCache,
  } = await import('./orrnnDemoPublicMarket');

  // 5A: When timedFetch is suspended (iOS cold-launch `'inactive'` frame), getBrokerDirectory
  // MUST throw an AbortError recognized by `isAbortOrLifecycleSuspensionError` instead of
  // wrapping it into a plain BrokerConfigError that hides it from query recovery.
  __clearBrokerDirectoryReadCacheForTests();
  try {
    setTimedFetchBackgroundSuspended(true);
    let caught: unknown = null;
    try {
      await getBrokerDirectory();
    } catch (err) {
      caught = err;
    }
    assert.ok(caught, 'suspended getBrokerDirectory must reject');
    assert.equal(
      isAbortOrLifecycleSuspensionError(caught),
      true,
      'getBrokerDirectory must preserve lifecycle-suspension abort so recoverLifecycleAbortedActiveQueries recovers it on active',
    );
  } finally {
    setTimedFetchBackgroundSuspended(false);
  }

  // 5B: Loopback `/broker/servers` transient HTTP 503 retries once after bridge readiness.
  __clearBrokerDirectoryReadCacheForTests();
  let serverCalls = 0;
  globalThis.fetch = (async (input) => {
    const url = String(input);
    if (url === PRIMARY_URL) {
      serverCalls += 1;
      if (serverCalls === 1) return jsonResponse({ detail: 'bridge connecting' }, 503);
      return jsonResponse([SAMPLE_SERVER]);
    }
    if (url === BRIDGE_STATUS_URL) return jsonResponse({ connected: true });
    if (url === ADDITIONAL_URL) return jsonResponse({ detail: 'unauthorized' }, 401);
    return jsonResponse([]);
  }) as typeof fetch;

  const dir = await getBrokerDirectory();
  assert.equal(dir.selectableServers[0]?.broker_id, 'Orrnn');
  assert.equal(serverCalls, 2, 'loopback HTTP 503 on /broker/servers must retry once after bridge readiness');

  // 5C: Loopback guest `/instruments` transient HTTP 503 retries once after bridge readiness.
  publicContext.setPublicBrokerContext(null);
  resetOrrnnDemoPublicMarketCatalogCache();
  try {
    publicContext.setPublicBrokerContext(dir.selectableServers[0]);
    let instrumentCalls = 0;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url === BRIDGE_STATUS_URL) return jsonResponse({ connected: true });
      if (url.endsWith('/instruments')) {
        instrumentCalls += 1;
        if (instrumentCalls === 1) return jsonResponse({ detail: 'tunnel warming' }, 503);
        return jsonResponse([{ symbol: 'EURUSD', enabled: true }]);
      }
      if (url.endsWith('/quotes')) return jsonResponse([]);
      return jsonResponse([]);
    }) as typeof fetch;

    const catalog = await getOrrnnDemoPublicMarketCatalog();
    assert.deepEqual(catalog.symbols, ['EURUSD']);
    assert.equal(instrumentCalls, 2, 'loopback guest /instruments HTTP 503 must retry once after bridge readiness');
  } finally {
    publicContext.setPublicBrokerContext(null);
    resetOrrnnDemoPublicMarketCatalogCache();
  }
});
