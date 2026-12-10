// =============================================================================
// FILE: src/utils/sentryIssueFixes.test.ts
//
// WHAT THIS FILE TESTS:
//   End-to-end runtime and contract regression suite covering all 6 Sentry
//   issues audited in `yoforex / rtx5-mobile` (`RTX5-MOBILE-1` .. `RTX5-MOBILE-6`):
//     1. RTX5-MOBILE-6 & RTX5-MOBILE-3 (iOS fatal SIGPIPE on background/resume):
//        - `timedFetch` aborts in-flight requests (including `timeoutMs: 0`) and
//          blocks post-background GET/HEAD reads without calling native `fetch`.
//        - `connectionLatency` aborts in-flight `/api/tcp-client/status` probes
//          and refuses to start probes while suspended.
//        - `AppProviders`, `app/_layout.tsx`, and `websocket.ts` gate background
//          reads and never retry aborted queries while suspended.
//        - Native iOS loader (`withRtx5BinaryTcpBridge.js`) and Go mobile bridge
//          (`ios_bridge.go`, `sigpipe_unix.go`, `client.go`) ignore `SIGPIPE`,
//          close loopback connections on suspend, and abort directory dials when
//          suspended.
//     2. RTX5-MOBILE-4 (iOS fatal EXC_BAD_ACCESS in Hermes finalizer during OTA reload):
//        - `timedFetch` blocks all new requests while OTA reload quiesce is active.
//        - `otaSessionQuiesce.ts` & `otaUpdates.ts` quiesce sockets, probes,
//          Bar Replay, TanStack Query, and timed fetches with a bounded settle
//          window before `Updates.reloadAsync()`, and release on reload failure.
//     3. RTX5-MOBILE-5 (Android Metro Fast Refresh ReferenceError in production Sentry):
//        - `resolveSentryEnvironment` always returns `'development'` in `__DEV__`
//          even when `EXPO_PUBLIC_APP_ENV='production'`.
//        - `resolveSentryEnabled` defaults to `false` in `__DEV__` unless
//          `EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV='true'`, while staying `true` in
//          release builds.
//        - `LoginAccountScreen.tsx` has zero `draftSummary` references.
//     4. RTX5-MOBILE-2 (HistoryScreenInner Maximum update depth exceeded):
//        - `useOrdersByLoginQuery`, `usePositionHistoryQuery`, `useAccountDealsQuery`,
//          and `useInstrumentMeta` stabilize `placeholderData` via `useCallback`
//          and set `refetchIntervalInBackground: false`.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  abortAllInFlightTimedFetches,
  applyIosLoopbackConnectionCloseHeader,
  clearApiLatencySamples,
  isAbortOrLifecycleSuspensionError,
  isLoopbackBridgeHttpUrl,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
  setTimedFetchOtaReloadQuiesced,
  timedFetch,
} from './apiLatency';
import { waitForLoopbackBridgeReady } from './loopbackBridgeReady';
import { fetchAllAccountOrders } from '../api/orders/orderHistory';
import { fetchAccountDealHistory } from '../api/deals';
import {
  __resetConnectionLatencyForTests,
  abortInFlightGatewayLatencyProbe,
  probeGatewayLatencyOnce,
} from '../state/connectionLatency';
import {
  __clearSuperAdminBrokerLogoCacheForTests,
  abortInFlightSuperAdminLogoFetches,
  resolveRenderableSuperAdminLogoUri,
} from '../api/superAdminBrokerLogos';
import { BinaryTradeEventSubscriber } from '../api/ws/binaryTradeEvents';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

function loadSentryHelpers(options?: {
  isDev?: boolean;
  appEnv?: string;
  enableInDev?: string;
  dsn?: string;
}) {
  const source = readSource('src/services/sentry.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'expo-constants':
        return {
          __esModule: true,
          default: {
            expoConfig: {
              extra: {
                sentryDsn: options?.dsn ?? 'https://example@o1.ingest.sentry.io/1',
                appEnv: 'production',
              },
            },
          },
        };
      case 'react-native':
        return {
          Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
          Platform: { OS: 'ios', Version: '18.0', constants: {} },
        };
      case '@sentry/react-native':
        return {
          init: () => undefined,
          setTag: () => undefined,
          setContext: () => undefined,
          wrap: <T,>(c: T) => c,
          withScope: (fn: (s: { setContext: () => void }) => void) =>
            fn({ setContext: () => undefined }),
          captureException: () => undefined,
        };
      case '../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION: '1.6.1' };
      case '../utils/devicePerformanceTier':
        return { isLowEndDeviceTier: () => false };
      case '../utils/securityRedaction':
        return {
          redactDiagnosticValue: <T,>(v: T) => v,
          redactSensitiveString: (v: string) => v,
        };
      default:
        throw new Error(`Unexpected require in sentry test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    __DEV__: options?.isDev ?? false,
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    process: {
      env: {
        EXPO_PUBLIC_SENTRY_DSN: options?.dsn ?? 'https://example@o1.ingest.sentry.io/1',
        EXPO_PUBLIC_APP_ENV: options?.appEnv ?? 'production',
        EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV: options?.enableInDev ?? '',
      },
    },
  });

  return moduleObj.exports as {
    isSentryEnabled: boolean;
    resolveSentryEnvironment: (opts?: { appEnv?: unknown; isDev?: boolean }) => string;
    resolveSentryEnabled: (opts?: {
      dsn?: unknown;
      isDev?: boolean;
      enableInDev?: unknown;
    }) => boolean;
  };
}

test('RTX5-MOBILE-6 & RTX5-MOBILE-3: timedFetch blocks post-background GET reads and aborts all in-flight fetches (including timeoutMs: 0)', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCallCount = 0;
  const abortedUrls: string[] = [];

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    fetchCallCount += 1;
    const url = String(input);
    if (init?.method === 'POST') {
      return Promise.resolve(new Response('{}', { status: 200 }));
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        abortedUrls.push(url);
        const err = new Error('The request was aborted.');
        err.name = 'AbortError';
        reject(err);
      });
    });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    clearApiLatencySamples();
  });

  // 1. Start two long-running reads (one normal timeout, one `timeoutMs: 0` candle load).
  const historyReq = timedFetch(
    'http://127.0.0.1:18404/api/v2/positions/200034/history?limit=1000',
    { method: 'GET' },
    { label: 'apiClient.GET', method: 'GET', endpoint: '/positions/200034/history', source: 'apiClient', timeoutMs: 30_000 },
  );
  const candleReq = timedFetch(
    'http://127.0.0.1:18404/api/v2/candles/BTCUSD',
    { method: 'GET' },
    { label: 'candles.GET', method: 'GET', endpoint: '/candles/BTCUSD', source: 'candles', timeoutMs: 0 },
  );

  // 2. App enters OS background: engage gate and abort all in-flight fetches.
  setTimedFetchBackgroundSuspended(true);
  assert.equal(isTimedFetchBackgroundSuspended(), true);
  const abortedCount = abortAllInFlightTimedFetches();
  assert.equal(abortedCount, 2);

  await assert.rejects(() => historyReq, (err: unknown) => isAbortOrLifecycleSuspensionError(err));
  await assert.rejects(() => candleReq, (err: unknown) => isAbortOrLifecycleSuspensionError(err));
  assert.equal(abortedUrls.length, 2);

  // 3. Any brand-new GET/HEAD fired after `background` fails synchronously without touching native `fetch`.
  const callsBeforeBlocked = fetchCallCount;
  await assert.rejects(
    () =>
      timedFetch(
        'http://127.0.0.1:18404/api/v2/quotes?symbols=BTCUSD',
        { method: 'GET' },
        { label: 'apiClient.GET', method: 'GET', endpoint: '/quotes', source: 'apiClient' },
      ),
    (err: unknown) => isAbortOrLifecycleSuspensionError(err),
  );
  assert.equal(fetchCallCount, callsBeforeBlocked, 'Blocked background GET must never invoke native fetch');

  // 4. Returning to active foreground lifts the gate immediately.
  setTimedFetchBackgroundSuspended(false);
  assert.equal(isTimedFetchBackgroundSuspended(), false);
  const postResp = await timedFetch(
    'http://127.0.0.1:18404/api/v2/orders',
    { method: 'POST' },
    { label: 'trade.POST', method: 'POST', endpoint: '/orders', source: 'trade' },
  );
  assert.equal(postResp.status, 200);
});

test('RTX5-MOBILE-3: connectionLatency refuses probes while background-suspended and aborts in-flight probes', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  let aborted = false;

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    fetchCount += 1;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true;
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    __resetConnectionLatencyForTests();
  });

  // Active probe is aborted cleanly by `abortInFlightGatewayLatencyProbe()`.
  const pendingProbe = probeGatewayLatencyOnce({ baseUrl: 'http://127.0.0.1:18404' });
  assert.equal(fetchCount, 1);
  abortInFlightGatewayLatencyProbe();
  await pendingProbe;
  assert.equal(aborted, true);

  // While background-suspended, new probes must not invoke `fetch`.
  setTimedFetchBackgroundSuspended(true);
  await probeGatewayLatencyOnce({ baseUrl: 'http://127.0.0.1:18404' });
  assert.equal(fetchCount, 1, 'Background-suspended gateway probe must not touch native fetch');
});

test('RTX5-MOBILE-4: OTA reload quiesce blocks all new native fetches until released and enforces settle window', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchOtaReloadQuiesced(false);
    clearApiLatencySamples();
  });

  setTimedFetchOtaReloadQuiesced(true);
  assert.equal(isTimedFetchOtaReloadQuiesced(), true);

  await assert.rejects(
    () =>
      timedFetch(
        'http://127.0.0.1:18404/api/v2/orders',
        { method: 'POST' },
        { label: 'trade.POST', method: 'POST', endpoint: '/orders', source: 'trade' },
      ),
    (err: unknown) => isAbortOrLifecycleSuspensionError(err),
  );
  assert.equal(fetchCount, 0, 'No native fetch may start while OTA reload quiesce is active');

  setTimedFetchOtaReloadQuiesced(false);
  const okResp = await timedFetch(
    'http://127.0.0.1:18404/api/v2/orders',
    { method: 'POST' },
    { label: 'trade.POST', method: 'POST', endpoint: '/orders', source: 'trade' },
  );
  assert.equal(okResp.status, 200);
  assert.equal(fetchCount, 1);

  const quiesceSource = readSource('src/utils/otaSessionQuiesce.ts');
  const otaUpdatesSource = readSource('src/utils/otaUpdates.ts');
  assert.match(quiesceSource, /setTimedFetchOtaReloadQuiesced\(true\)/);
  assert.match(quiesceSource, /abortAllInFlightTimedFetches\(\)/);
  assert.match(quiesceSource, /abortInFlightGatewayLatencyProbe\(\)/);
  assert.match(quiesceSource, /teardownForSessionChange\(\)/);
  assert.match(quiesceSource, /appQueryClient\.cancelQueries\(\)/);
  assert.match(quiesceSource, /OTA_NATIVE_TEARDOWN_SETTLE_MS\s*=\s*140/);
  assert.match(quiesceSource, /export function releaseOtaReloadQuiesce\(/);
  assert.match(otaUpdatesSource, /OTA_MODAL_DISMISS_SETTLE_MS\s*=\s*220/);
  assert.match(otaUpdatesSource, /releaseOtaReloadQuiesce\(\)/);
});

test('RTX5-MOBILE-5: Sentry disables dev Fast Refresh reporting by default and forces development env even when EXPO_PUBLIC_APP_ENV=production', () => {
  // Dev build with `.env` setting `EXPO_PUBLIC_APP_ENV=production` -> disabled + development env.
  const devModule = loadSentryHelpers({ isDev: true, appEnv: 'production', enableInDev: '' });
  assert.equal(devModule.isSentryEnabled, false);
  assert.equal(devModule.resolveSentryEnvironment({ appEnv: 'production', isDev: true }), 'development');
  assert.equal(
    devModule.resolveSentryEnabled({ dsn: 'https://example@o1.ingest.sentry.io/1', isDev: true, enableInDev: '' }),
    false,
  );
  assert.equal(
    devModule.resolveSentryEnabled({
      dsn: 'https://example@o1.ingest.sentry.io/1',
      isDev: true,
      enableInDev: 'true',
    }),
    true,
  );

  // Release build (`__DEV__ === false`) -> enabled + production env preserved.
  const prodModule = loadSentryHelpers({ isDev: false, appEnv: 'production', enableInDev: '' });
  assert.equal(prodModule.isSentryEnabled, true);
  assert.equal(prodModule.resolveSentryEnvironment({ appEnv: 'production', isDev: false }), 'production');
  assert.equal(
    prodModule.resolveSentryEnabled({ dsn: 'https://example@o1.ingest.sentry.io/1', isDev: false }),
    true,
  );
  assert.equal(prodModule.resolveSentryEnabled({ dsn: '', isDev: false }), false);

  // `draftSummary` must remain completely absent from LoginAccountScreen.
  const loginSource = readSource('src/features/auth/LoginAccountScreen.tsx');
  assert.doesNotMatch(loginSource, /\bdraftSummary\b/);
});

test('RTX5-MOBILE-2: History and instrument TanStack Query hooks stabilize placeholderData with useCallback and disable background polling', () => {
  const ordersSource = readSource('src/query/orders.ts');
  const positionsSource = readSource('src/query/positions.ts');
  const dealsSource = readSource('src/query/deals.ts');
  const instrumentsSource = readSource('src/query/instruments.ts');
  const accountSource = readSource('src/query/account.ts');

  assert.match(ordersSource, /const resolvePlaceholderData = useCallback\(/);
  assert.match(ordersSource, /placeholderData:\s*resolvePlaceholderData,/);
  assert.doesNotMatch(ordersSource, /placeholderData:\s*\(/);
  assert.match(ordersSource, /refetchIntervalInBackground:\s*false/);

  assert.match(positionsSource, /const resolvePlaceholderData = useCallback\(/);
  assert.match(positionsSource, /placeholderData:\s*resolvePlaceholderData,/);
  assert.doesNotMatch(positionsSource, /placeholderData:\s*\(/);
  assert.match(positionsSource, /refetchIntervalInBackground:\s*false/);

  assert.match(dealsSource, /placeholderData:\s*resolvePlaceholderData,/);
  assert.doesNotMatch(dealsSource, /placeholderData:\s*\(/);
  const dealsBgFlags = dealsSource.match(/refetchIntervalInBackground:\s*false/g) ?? [];
  assert.ok(dealsBgFlags.length >= 3, 'All polling deal queries must set refetchIntervalInBackground: false');

  assert.match(instrumentsSource, /const resolvePlaceholderData = useCallback\(/);
  assert.match(instrumentsSource, /placeholderData:\s*resolvePlaceholderData,/);
  assert.doesNotMatch(instrumentsSource, /placeholderData:\s*\(/);

  assert.match(accountSource, /refetchIntervalInBackground:\s*false/);
});

test('RTX5-MOBILE-6 & RTX5-MOBILE-3: native iOS loader, Go mobile bridge, AppProviders, and root layout enforce SIGPIPE & background guards', () => {
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /#include <signal\.h>/);
  const sigPipeMatches = bridgePlugin.match(/signal\(SIGPIPE, SIG_IGN\);/g) ?? [];
  assert.ok(sigPipeMatches.length >= 2, 'ObjC bridge loader must ignore SIGPIPE in +load and +startBridgeOnceIfNeeded');

  const iosBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go');
  assert.match(iosBridgeGo, /signal\.Ignore\(syscall\.SIGPIPE\)/);

  const sigpipeUnixGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/sigpipe_unix.go');
  assert.match(sigpipeUnixGo, /signal\.Ignore\(syscall\.SIGPIPE\)/);

  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  assert.match(clientGo, /ignoreSigPipe\(\)/);
  assert.match(clientGo, /closeAllLoopbackConns\(\)/);
  assert.match(clientGo, /for _, cand := range candidates \{\s*if c\.suspended\.Load\(\)/);

  const appProviders = readSource('src/state/providers/AppProviders.tsx');
  assert.match(appProviders, /isAbortOrLifecycleSuspensionError\(error\)/);
  assert.match(appProviders, /setTimedFetchBackgroundSuspended\(true\)/);
  assert.match(appProviders, /abortAllInFlightTimedFetches\(\)/);
  assert.match(appProviders, /appQueryClient\.cancelQueries\(\)/);
  assert.match(appProviders, /setTimedFetchBackgroundSuspended\(false\)/);

  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /setTimedFetchBackgroundSuspended\(true\)/);
  assert.match(rootLayout, /setTimedFetchBackgroundSuspended\(false\);\s*recovery\.request\(\);/);
  assert.match(rootLayout, /abortInFlightGatewayLatencyProbe\(\)/);

  const websocketQuery = readSource('src/query/websocket.ts');
  assert.match(websocketQuery, /!interactionLifecycle\.isForeground\(\)/);
  assert.match(websocketQuery, /isTimedFetchBackgroundSuspended\(\)/);

  // Re-assert SIGPIPE=SIG_IGN after deferred Frame-0 SDK init (SentryCrash) across
  // inactive, background suspend, and foreground resume notifications.
  assert.ok(sigPipeMatches.length >= 5, 'ObjC bridge loader must ignore SIGPIPE across load, start, resignActive, suspend, and resume');
  assert.match(bridgePlugin, /UIApplicationWillResignActiveNotification/);
  assert.match(iosBridgeGo, /func Rtx5SuspendMobileBridge\(\)\s*\{\s*signal\.Ignore\(syscall\.SIGPIPE\)/);
  assert.match(clientGo, /func SuspendMobileBridge\(\)\s*\{\s*ignoreSigPipe\(\)/);
  assert.match(clientGo, /func EnsureMobileBridgeActive\(\) bool\s*\{\s*ignoreSigPipe\(\)/);

  const binaryOrderBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go');
  assert.match(
    binaryOrderBridgeGo,
    /c\.orderDialMu\.Lock\(\)\s*defer c\.orderDialMu\.Unlock\(\)\s*if c\.suspended\.Load\(\)/,
    'getOrDialOrderSession must re-check c.suspended after acquiring orderDialMu',
  );

  // Foreground session recovery must never re-open sockets while OTA reload quiesce is active.
  assert.match(rootLayout, /isForeground:\s*\(\)\s*=>\s*AppState\.currentState === 'active' && !isTimedFetchOtaReloadQuiesced\(\)/);
  assert.match(rootLayout, /resume:\s*\(\)\s*=>\s*\{\s*if \(isTimedFetchOtaReloadQuiesced\(\)\)/);

  // AppProviders & otaSessionQuiesce must abort logo and startup prewarm raw fetches too.
  assert.match(appProviders, /abortInFlightSuperAdminLogoFetches\(\)/);
  assert.match(appProviders, /abortStartupIoPrewarmFetch\(\)/);
  const quiesceSource = readSource('src/utils/otaSessionQuiesce.ts');
  assert.match(quiesceSource, /abortInFlightSuperAdminLogoFetches\(\)/);
  assert.match(quiesceSource, /abortStartupIoPrewarmFetch\(\)/);

  // ErrorBoundary & otaCrashRecovery must bound quiesce budget and always release quiesce on reload failure/dismissal.
  const errorBoundarySource = readSource('src/ui/components/ErrorBoundary.tsx');
  assert.match(errorBoundarySource, /prepareForOtaReload\(1400\)/);
  assert.ok(
    (errorBoundarySource.match(/releaseOtaReloadQuiesce\(\)/g) ?? []).length >= 4,
    'ErrorBoundary must release OTA reload quiesce across auto-fix catch, handleRestart, inner fallback catch, and outer catch',
  );
  const crashRecoverySource = readSource('src/utils/otaCrashRecovery.ts');
  assert.match(crashRecoverySource, /releaseReloadQuiesceBestEffort\(\)/);
  assert.match(crashRecoverySource, /dismissOtaSafeRecoveryAndContinue\(\): void \{\s*releaseReloadQuiesceBestEffort\(\)/);
});

test('RTX5-MOBILE-4 & RTX5-MOBILE-6: exempt raw fetches (Super Admin logos & binary trade stream) honor background/OTA quiesce and abort cleanly', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;
  let logoAborted = false;

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    fetchCount += 1;
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        logoAborted = true;
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  }) as typeof fetch;

  const subscriber = new BinaryTradeEventSubscriber();
  t.after(() => {
    subscriber.stop(false);
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    __clearSuperAdminBrokerLogoCacheForTests();
  });

  // 1. In-flight Super Admin logo fetch is aborted cleanly on lifecycle teardown.
  const logoUrl = 'https://superadmin.orrnn.com/api/v1/brokers/orrnn/logo';
  const pendingLogo = resolveRenderableSuperAdminLogoUri(logoUrl);
  assert.equal(fetchCount, 1);
  assert.equal(abortInFlightSuperAdminLogoFetches(), 1);
  assert.equal(await pendingLogo, logoUrl);
  assert.equal(logoAborted, true);

  // 2. While background-suspended or OTA-quiesced, neither logo fetch nor binary trade stream invokes native fetch.
  setTimedFetchOtaReloadQuiesced(true);
  assert.equal(await resolveRenderableSuperAdminLogoUri(logoUrl), logoUrl);
  subscriber.start({
    apiBase: 'http://127.0.0.1:18404/api/v2',
    accountLogin: '200034',
    accessToken: 'jwt-token',
    onPayload: () => undefined,
  });
  await Promise.resolve();
  assert.equal(fetchCount, 1, 'OTA quiesce must block raw logo and binary trade stream fetches');

  // 3. Lifting quiesce allows BinaryTradeEventSubscriber.start() to connect cleanly (not stuck running=true).
  setTimedFetchOtaReloadQuiesced(false);
  subscriber.start({
    apiBase: 'http://127.0.0.1:18404/api/v2',
    accountLogin: '200034',
    accessToken: 'jwt-token',
    onPayload: () => undefined,
  });
  assert.ok(fetchCount >= 2, 'BinaryTradeEventSubscriber must reconnect once quiesce is lifted');
});

test('RTX5-MOBILE-7 & RTX5-MOBILE-3: iOS loopback fetches send Connection: close, inactive gates new reads, pagination halts on suspend, and loopbackBridgeReady honors lifecycle quiesce', async (t) => {
  // 1. `isLoopbackBridgeHttpUrl` matches ONLY local bridge ports 18404 / 18414.
  assert.equal(isLoopbackBridgeHttpUrl('http://127.0.0.1:18404/api/v2/positions/200034'), true);
  assert.equal(isLoopbackBridgeHttpUrl('http://localhost:18414/api/fast-order'), true);
  assert.equal(isLoopbackBridgeHttpUrl('https://backend.orrnn.com/api/v2/positions/200034'), false);
  assert.equal(isLoopbackBridgeHttpUrl('http://127.0.0.1:8081/status'), false);

  // 2. `applyIosLoopbackConnectionCloseHeader` injects `Connection: close` ONLY on iOS loopback URLs
  //    without mutating caller headers or overriding an explicit `Connection` header.
  const iosNoHeaders = applyIosLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18404/api/v2/account/200034',
    { method: 'GET' },
    'ios',
  );
  assert.deepEqual(iosNoHeaders?.headers, { Connection: 'close' });

  const originalPlainHeaders = { Authorization: 'Bearer tok' };
  const iosPlain = applyIosLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18404/api/v2/account/200034',
    { method: 'GET', headers: originalPlainHeaders },
    'ios',
  );
  assert.deepEqual(iosPlain?.headers, { Authorization: 'Bearer tok', Connection: 'close' });
  assert.equal('Connection' in originalPlainHeaders, false, 'Must not mutate caller header object');

  const originalHeadersInstance = new Headers({ Accept: 'application/json' });
  const iosHeadersInstance = applyIosLoopbackConnectionCloseHeader(
    'http://localhost:18404/api/tcp-client/status',
    { method: 'GET', headers: originalHeadersInstance },
    'ios',
  );
  assert.ok(iosHeadersInstance?.headers instanceof Headers);
  assert.equal((iosHeadersInstance?.headers as Headers).get('connection'), 'close');
  assert.equal(originalHeadersInstance.has('connection'), false);

  const iosTuples = applyIosLoopbackConnectionCloseHeader(
    'http://127.0.0.1:18414/api/fast',
    { method: 'POST', headers: [['X-Broker-ID', 'orrnn']] },
    'ios',
  );
  assert.deepEqual(iosTuples?.headers, [
    ['X-Broker-ID', 'orrnn'],
    ['Connection', 'close'],
  ]);

  const explicitInit = { method: 'GET', headers: { connection: 'keep-alive' } };
  assert.equal(
    applyIosLoopbackConnectionCloseHeader('http://127.0.0.1:18404/api/v2/test', explicitInit, 'ios'),
    explicitInit,
    'Explicit Connection header must be preserved',
  );

  const androidInit = { method: 'GET', headers: { Accept: 'application/json' } };
  assert.equal(
    applyIosLoopbackConnectionCloseHeader('http://127.0.0.1:18404/api/v2/test', androidInit, 'android'),
    androidInit,
    'Android must keep normal keep-alive pooling untouched',
  );

  const remoteInit = { method: 'GET' };
  assert.equal(
    applyIosLoopbackConnectionCloseHeader('https://backend.orrnn.com/api/v2/test', remoteInit, 'ios'),
    remoteInit,
    'Remote HTTPS origins must not get Connection: close',
  );

  // 3. `waitForLoopbackBridgeReady` skips raw fetch while background-suspended or OTA-quiesced.
  const originalFetch = globalThis.fetch;
  let readyProbeCalls = 0;
  globalThis.fetch = (async () => {
    readyProbeCalls += 1;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  });

  setTimedFetchBackgroundSuspended(true);
  await waitForLoopbackBridgeReady('http://127.0.0.1:18404/api/v2');
  assert.equal(readyProbeCalls, 0, 'waitForLoopbackBridgeReady must skip probes while suspended');

  setTimedFetchBackgroundSuspended(false);
  setTimedFetchOtaReloadQuiesced(true);
  await waitForLoopbackBridgeReady('http://127.0.0.1:18404/api/v2');
  assert.equal(readyProbeCalls, 0, 'waitForLoopbackBridgeReady must skip probes during OTA quiesce');

  setTimedFetchOtaReloadQuiesced(false);

  // 4. Multi-page orders & deals pagination loops abort cleanly before firing next page on suspend.
  let orderPagesRequested = 0;
  await assert.rejects(
    () =>
      fetchAllAccountOrders({
        fetchPage: async (limit, offset) => {
          orderPagesRequested += 1;
          setTimedFetchBackgroundSuspended(true);
          return Array.from({ length: limit }, (_, idx) => ({ ticket: offset + idx + 1 }));
        },
      }),
    (err: unknown) => isAbortOrLifecycleSuspensionError(err),
  );
  assert.equal(orderPagesRequested, 1, 'fetchAllAccountOrders must halt before page 2 when suspended');
  setTimedFetchBackgroundSuspended(false);

  let dealPagesRequested = 0;
  await assert.rejects(
    () =>
      fetchAccountDealHistory({
        fetchPage: async (limit, offset) => {
          dealPagesRequested += 1;
          setTimedFetchBackgroundSuspended(true);
          return Array.from({ length: limit }, (_, idx) => ({
            ticket: offset + idx + 1,
            account_login: 200034,
            order_ticket: offset + idx + 1,
            position_ticket: offset + idx + 1,
            symbol: 'XAUUSD',
            action: 'buy',
            entry: 'entry_in',
            volume: 0.01,
            price: 2600,
            profit: 0,
            swap: 0,
            commission: 0,
            fee: 0,
            magic: 0,
            comment: '',
            time: 1700000000 + idx,
          }));
        },
      }),
    (err: unknown) => isAbortOrLifecycleSuspensionError(err),
  );
  assert.equal(dealPagesRequested, 1, 'fetchAccountDealHistory must halt before page 2 when suspended');
  setTimedFetchBackgroundSuspended(false);

  // 5. Source contract: iOS `inactive` gates timedFetch in both root layout and AppProviders,
  //    and loopback raw callers wire `applyIosLoopbackConnectionCloseHeader`.
  const rootLayout = readSource('app/_layout.tsx');
  const appProviders = readSource('src/state/providers/AppProviders.tsx');
  const readySource = readSource('src/utils/loopbackBridgeReady.ts');
  const latencySource = readSource('src/state/connectionLatency.ts');
  const binaryTradeSource = readSource('src/api/ws/binaryTradeEvents.ts');

  assert.match(rootLayout, /if \(Platform\.OS === 'ios' && nextState === 'inactive'\) \{\s*setTimedFetchBackgroundSuspended\(true\);\s*return;\s*\}/);
  assert.match(appProviders, /if \(Platform\.OS === 'ios' && state === 'inactive'\) \{[\s\S]*?setTimedFetchBackgroundSuspended\(true\);\s*return;\s*\}/);
  assert.match(readySource, /applyIosLoopbackConnectionCloseHeader/);
  assert.match(latencySource, /applyIosLoopbackConnectionCloseHeader/);
  assert.match(binaryTradeSource, /applyIosLoopbackConnectionCloseHeader/);
});
