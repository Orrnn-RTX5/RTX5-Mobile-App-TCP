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
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  abortAllInFlightTimedFetches,
  abortInFlightSuspendableTimedFetches,
  applyIosLoopbackConnectionCloseHeader,
  clearApiLatencySamples,
  isAbortOrLifecycleSuspensionError,
  isBackgroundSuspendableRequest,
  isLoopbackBridgeHttpUrl,
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
  setTimedFetchOtaReloadQuiesced,
  timedFetch,
} from './apiLatency';
import {
  abortInFlightLoopbackBridgeReadyProbe,
  waitForLoopbackBridgeReady,
} from './loopbackBridgeReady';
import { fetchAllAccountOrders } from '../api/orders/orderHistory';
import { fetchAccountDealHistory } from '../api/deals';
import {
  __resetConnectionLatencyForTests,
  abortInFlightGatewayLatencyProbe,
  GATEWAY_RESUME_PROBE_STAGGER_MS,
  probeGatewayLatencyOnce,
  subscribeConnectionLatency,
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
    sanitizeSentryContext: (context: Record<string, unknown>) => Record<string, unknown>;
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

  // 5. Source contract: iOS `inactive` gates timedFetch and aborts in-flight non-mutating reads
  //    in both root layout and AppProviders, and all loopback raw callers wire
  //    `applyIosLoopbackConnectionCloseHeader`.
  const rootLayout = readSource('app/_layout.tsx');
  const appProviders = readSource('src/state/providers/AppProviders.tsx');
  const readySource = readSource('src/utils/loopbackBridgeReady.ts');
  const latencySource = readSource('src/state/connectionLatency.ts');
  const binaryTradeSource = readSource('src/api/ws/binaryTradeEvents.ts');
  const startupPrewarmSource = readSource('src/utils/startupIoPrewarm.ts');

  assert.match(
    rootLayout,
    /if \(Platform\.OS === 'ios' && nextState === 'inactive'\) \{\s*setTimedFetchBackgroundSuspended\(true\);\s*abortInFlightGatewayLatencyProbe\(\);\s*abortStartupIoPrewarmFetch\(\);\s*abortInFlightSuspendableTimedFetches\(\);\s*abortInFlightLoopbackBridgeReadyProbe\(\);\s*return;\s*\}/,
  );
  assert.match(
    appProviders,
    /if \(Platform\.OS === 'ios' && state === 'inactive'\) \{[\s\S]*?setTimedFetchBackgroundSuspended\(true\);\s*abortInFlightGatewayLatencyProbe\(\);\s*abortStartupIoPrewarmFetch\(\);\s*abortInFlightSuspendableTimedFetches\(\);\s*abortInFlightLoopbackBridgeReadyProbe\(\);\s*return;\s*\}/,
  );
  assert.match(readySource, /applyIosLoopbackConnectionCloseHeader/);
  assert.match(latencySource, /applyIosLoopbackConnectionCloseHeader/);
  assert.match(binaryTradeSource, /applyIosLoopbackConnectionCloseHeader\(streamUrl,/);
  assert.match(startupPrewarmSource, /applyIosLoopbackConnectionCloseHeader\(LOCAL_TCP_BRIDGE_STATUS_URL,/);
});

test('RTX5-MOBILE-3 & RTX5-MOBILE-C: read-only calculator POSTs are gated during background/inactive and abortInFlightSuspendableTimedFetches spares active trade mutations', async (t) => {
  // 1. Pure classifier covers GET, HEAD, and calculator POSTs while excluding real mutations.
  assert.equal(isBackgroundSuspendableRequest('GET', '/quotes'), true);
  assert.equal(isBackgroundSuspendableRequest('HEAD', '/health'), true);
  assert.equal(isBackgroundSuspendableRequest('POST', '/calculate/margin'), true);
  assert.equal(isBackgroundSuspendableRequest('POST', 'http://127.0.0.1:18404/api/v2/calculate/margin'), true);
  assert.equal(isBackgroundSuspendableRequest('POST', '/api/v2/calculate/profit?debug=1'), true);
  assert.equal(isBackgroundSuspendableRequest('POST', '/orders'), false);
  assert.equal(isBackgroundSuspendableRequest('POST', '/positions/41225178/close'), false);
  assert.equal(isBackgroundSuspendableRequest('PUT', '/positions/41225178'), false);
  assert.equal(isBackgroundSuspendableRequest('POST', '/auth/login'), false);

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  const abortedUrls: string[] = [];
  let resolveTradeOrder!: (resp: Response) => void;

  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls += 1;
    const url = String(input);
    if (url.includes('/orders')) {
      return new Promise<Response>((resolveResp, reject) => {
        resolveTradeOrder = resolveResp;
        init?.signal?.addEventListener('abort', () => {
          abortedUrls.push(url);
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        abortedUrls.push(url);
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
    clearApiLatencySamples();
  });

  // 2. Start an in-flight quote GET, a margin calculator POST, and an active trade POST.
  const quoteReq = timedFetch(
    'http://127.0.0.1:18404/api/v2/quotes?symbols=XAUUSD',
    { method: 'GET' },
    { label: 'quotes.GET', method: 'GET', endpoint: '/quotes', source: 'apiClient', timeoutMs: 15_000 },
  );
  const calcReq = timedFetch(
    'http://127.0.0.1:18404/api/v2/calculate/margin',
    { method: 'POST' },
    { label: 'calc.margin', method: 'POST', endpoint: '/calculate/margin', source: 'apiClient', timeoutMs: 15_000 },
  );
  const orderReq = timedFetch(
    'http://127.0.0.1:18404/api/v2/orders',
    { method: 'POST' },
    { label: 'trade.POST', method: 'POST', endpoint: '/orders', source: 'trade', timeoutMs: 15_000 },
  );

  // 3. iOS enters `inactive`: suspend reads and abort ONLY suspendable requests.
  setTimedFetchBackgroundSuspended(true);
  const aborted = abortInFlightSuspendableTimedFetches();
  assert.equal(aborted, 2, 'Only GET /quotes and POST /calculate/margin should abort on iOS inactive');

  await assert.rejects(() => quoteReq, (err: unknown) => isAbortOrLifecycleSuspensionError(err));
  await assert.rejects(() => calcReq, (err: unknown) => isAbortOrLifecycleSuspensionError(err));
  assert.equal(abortedUrls.length, 2);

  // 4. Brand-new POST /calculate/margin while suspended fails synchronously without native fetch.
  const callsBeforeCalc = fetchCalls;
  await assert.rejects(
    () =>
      timedFetch(
        'http://127.0.0.1:18404/api/v2/calculate/margin',
        { method: 'POST' },
        { label: 'calc.margin', method: 'POST', endpoint: '/calculate/margin', source: 'apiClient' },
      ),
    (err: unknown) => isAbortOrLifecycleSuspensionError(err),
  );
  assert.equal(fetchCalls, callsBeforeCalc, 'Background-suspended calculator POST must never invoke native fetch');

  // 5. The in-flight trade order mutation completes cleanly without being aborted on inactive.
  resolveTradeOrder(new Response('{}', { status: 200 }));
  const orderResp = await orderReq;
  assert.equal(orderResp.status, 200);
});

test('RTX5-MOBILE-D: connectionLatency staggers post-suspend /api/tcp-client/status resume probe and iOS loader re-asserts SIGPIPE on activation + post-Frame-0', async (t) => {
  const originalFetch = globalThis.fetch;
  let fetchCount = 0;

  globalThis.fetch = (async () => {
    fetchCount += 1;
    return new Response(JSON.stringify({ connected: true, avg_rtt_ms: 8.5 }), { status: 200 });
  }) as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    __resetConnectionLatencyForTests();
  });

  // 1. Cold foreground subscribe probes immediately (zero launch delay).
  const unsubscribe = subscribeConnectionLatency(() => undefined);
  t.after(() => unsubscribe());
  assert.equal(fetchCount, 1, 'Initial foreground subscribe should probe immediately');

  // 2. Suspend via background/inactive gate, then resume: post-resume probe MUST stagger
  //    rather than firing at 0ms while iOS NSURLSession/Go bridge are still waking up.
  setTimedFetchBackgroundSuspended(true);
  setTimedFetchBackgroundSuspended(false);
  assert.equal(
    fetchCount,
    1,
    'Resuming from background/inactive must stagger the first /api/tcp-client/status probe instead of firing at 0ms',
  );

  // 3. After `GATEWAY_RESUME_PROBE_STAGGER_MS`, the staggered probe executes cleanly.
  await new Promise((resolveWait) => setTimeout(resolveWait, GATEWAY_RESUME_PROBE_STAGGER_MS + 80));
  assert.equal(fetchCount, 2, 'Staggered post-resume probe should run after the resume settle window');

  // 4. Native iOS bridge plugin re-asserts SIG_IGN after deferred Frame-0 Sentry init
  //    (without re-introducing UIApplicationDidBecomeActiveNotification churn).
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /dispatch_after\(dispatch_time\(DISPATCH_TIME_NOW, \(int64_t\)\(1\.5 \* NSEC_PER_SEC\)\)[\s\S]*?signal\(SIGPIPE, SIG_IGN\);/);
  assert.match(bridgePlugin, /dispatch_after\(dispatch_time\(DISPATCH_TIME_NOW, \(int64_t\)\(4\.0 \* NSEC_PER_SEC\)\)[\s\S]*?signal\(SIGPIPE, SIG_IGN\);/);
});

test('RTX5-MOBILE-B & RTX5-MOBILE-4: production sources ban ephemeral executeOnUIRuntimeSync closures, skip idle background sheet worklets, and keep ShakeToReport off Reanimated when expo-sensors reports unavailable', () => {
  const walkProdFiles = (dir: string, acc: string[] = []): string[] => {
    for (const entry of readdirSync(dir)) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walkProdFiles(fullPath, acc);
      } else if (/\.(?:ts|tsx|js|jsx)$/.test(entry) && !entry.includes('.test.')) {
        acc.push(fullPath);
      }
    }
    return acc;
  };

  const prodFiles = [
    ...walkProdFiles(resolve(process.cwd(), 'app')),
    ...walkProdFiles(resolve(process.cwd(), 'src')),
  ];
  const syncWorkletViolations: string[] = [];
  for (const filePath of prodFiles) {
    const content = readFileSync(filePath, 'utf8');
    if (/\bexecuteOnUIRuntimeSync\b|\brunOnUISync\b/.test(content)) {
      syncWorkletViolations.push(filePath);
    }
  }
  assert.deepEqual(
    syncWorkletViolations,
    [],
    'Production sources must use hoisted module-level worklets with runOnUI instead of executeOnUIRuntimeSync/runOnUISync (`RTX5-MOBILE-B`)',
  );

  const quotesSheet = readSource('src/features/quotes/QuotesSymbolActionSheet.tsx');
  assert.match(quotesSheet, /const writeHiddenValuesWorklet = \(/);
  assert.match(quotesSheet, /const startOpenAnimationWorklet = \(/);
  assert.match(quotesSheet, /const startCloseAnimationWorklet = \(/);
  assert.match(quotesSheet, /const hasWrittenHiddenRef = useRef\(true\);/);
  assert.match(quotesSheet, /if \(!isVisibleNow && !isClosingRef\.current && hasWrittenHiddenRef\.current\) \{\s*return;\s*\}/);

  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(actionSheet, /const writeMt5ActionSheetValuesWorklet = \(/);
  assert.match(actionSheet, /const startMt5ActionSheetEntryWorklet = \(/);
  assert.match(actionSheet, /if \(shouldResetMt5OnUI\) \{\s*writeMt5ActionSheetValuesOnUI\(/);
  assert.match(
    actionSheet,
    /if \(cachedConfigRef\.current\.actions\.length > 0\) \{\s*cachedConfigRef\.current = \{ \.\.\.cachedConfigRef\.current, actions: \[\] \};\s*refreshHiddenConfig\(\(revision\) => revision \+ 1\);\s*\}/,
  );

  const loginScreen = readSource('src/features/auth/LoginAccountScreen.tsx');
  assert.match(loginScreen, /const runChoiceSheetOpenWorklet = \(/);
  assert.match(loginScreen, /const runChoiceSheetCloseWorklet = \(/);
  assert.match(loginScreen, /runOnUI\(runChoiceSheetOpenWorklet\)/);
  assert.match(loginScreen, /runOnUI\(runChoiceSheetCloseWorklet\)/);

  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  assert.match(shakeHost, /const UNAVAILABLE_SHAKE_SENSOR: ShakeSensor/);
  assert.match(shakeHost, /return available \? accel : UNAVAILABLE_SHAKE_SENSOR;/);

  // QuotesHeaderSearch keeps `collapsedLeft` inside a SharedValue so the first `onLayout`
  // pass never stops/recreates `barAnimatedStyle` and drops RetainingSerializable + SerializableArray
  // onto Hermes GC right before background `onTrimMemory` (`RTX5-MOBILE-B`).
  const quotesSearch = readSource('src/features/quotes/QuotesHeaderSearch.tsx');
  assert.match(quotesSearch, /const collapsedLeftShared = useSharedValue\(collapsedLeft\);/);
  assert.match(quotesSearch, /left: collapsedLeftShared\.value \* \(1 - progress\.value\)/);
  assert.match(quotesSearch, /if \(!hasOpenedOnceRef\.current\) \{\s*return undefined;\s*\}/);

  // AppProviders also resets binary order fast-lane sockets on `background` for logged-out/guest
  // users (`RTX5-MOBILE-3` Event 2), and `otaSessionQuiesce` aborts suspendable reads in Step 1 (`RTX5-MOBILE-4`).
  const appProviders = readSource('src/state/providers/AppProviders.tsx');
  assert.match(appProviders, /abortAllInFlightTimedFetches\(\);\s*resetBinaryOrderFastLaneSocket\(\);/);
  const otaQuiesce = readSource('src/utils/otaSessionQuiesce.ts');
  assert.match(otaQuiesce, /abortInFlightSuspendableTimedFetches\(\);/);
});

test('RTX5-MOBILE-P/N/H/C: loopback readiness probe coalesces concurrent callers, aborts in-flight fetch and sleep on lifecycle, backs off when tunnel redials, and Go/ObjC layers enforce zero-gap SIGPIPE guards', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    abortInFlightLoopbackBridgeReadyProbe();
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  });

  // 1. Single-flight coalescing: two concurrent default callers share ONE probe
  //    loop (3 probes total until `{ connected: true }`, not 6).
  let coalescedProbes = 0;
  globalThis.fetch = (async () => {
    coalescedProbes += 1;
    return new Response(
      JSON.stringify({ connected: coalescedProbes >= 3 }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;
  await Promise.all([
    waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed'),
    waitForLoopbackBridgeReady('http://127.0.0.1:18404/api/v2'),
  ]);
  assert.equal(
    coalescedProbes,
    3,
    'Concurrent default waitForLoopbackBridgeReady callers must coalesce onto a single probe loop',
  );

  // 2. Progressive backoff while listener answers `{ connected: false }`: the
  //    default 500ms budget must produce only a handful of probes (120ms then
  //    200ms sleeps), never a 30 Hz / 25ms storm.
  let backoffProbes = 0;
  globalThis.fetch = (async () => {
    backoffProbes += 1;
    return new Response(JSON.stringify({ connected: false }), { status: 200 });
  }) as typeof fetch;
  await waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed');
  assert.ok(
    backoffProbes >= 1 && backoffProbes <= 5,
    `Default disconnected polling must back off progressively (got ${backoffProbes} probes in 500ms)`,
  );

  // 3. Lifecycle abort of an in-flight probe fetch: `setTimedFetchBackgroundSuspended(true)`
  //    (which notifies `subscribeTimedFetchLifecycle` listeners) aborts the fetch instantly.
  let hangingFetchAborted = false;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        hangingFetchAborted = true;
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })) as typeof fetch;
  const hangingWait = waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed', {
    maxWaitMs: 5000,
    pollIntervalMs: 25,
    probeTimeoutMs: 4000,
  });
  await new Promise((resolveWait) => setTimeout(resolveWait, 20));
  setTimedFetchBackgroundSuspended(true);
  const hangingStartedAt = Date.now();
  await hangingWait;
  assert.equal(hangingFetchAborted, true, 'Lifecycle suspension must abort the in-flight status probe fetch');
  assert.ok(Date.now() - hangingStartedAt < 1000, 'Lifecycle-aborted probe wait must resolve promptly, not at maxWaitMs');
  setTimedFetchBackgroundSuspended(false);

  // 4. `abortInFlightLoopbackBridgeReadyProbe()` wakes a pending retry sleep
  //    immediately instead of waiting out the poll interval.
  let sleepProbes = 0;
  globalThis.fetch = (async () => {
    sleepProbes += 1;
    return new Response(JSON.stringify({ connected: false }), { status: 200 });
  }) as typeof fetch;
  const sleepingWait = waitForLoopbackBridgeReady('ws://127.0.0.1:18404/ws/feed', {
    maxWaitMs: 5000,
    pollIntervalMs: 400,
    probeTimeoutMs: 50,
  });
  await new Promise((resolveWait) => setTimeout(resolveWait, 30));
  const abortedProbeCount = abortInFlightLoopbackBridgeReadyProbe();
  assert.ok(abortedProbeCount >= 1, 'abortInFlightLoopbackBridgeReadyProbe must report the aborted probe loop');
  const sleepAbortStartedAt = Date.now();
  await sleepingWait;
  assert.ok(Date.now() - sleepAbortStartedAt < 200, 'Aborted retry sleep must wake immediately, not after pollIntervalMs');
  assert.ok(sleepProbes <= 2, 'Aborted probe loop must not fire further probes');

  // 5. Source contracts: Go kernel-level SO_NOSIGPIPE on listener, accepted
  //    conns, and every outbound dialer (clientcore + rtx5-tcp-protocol +
  //    vendored copy used by `-mod=vendor` builds).
  const clientCoreDarwin = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/nosigpipe_darwin.go');
  assert.match(clientCoreDarwin, /\/\/go:build darwin \|\| ios/);
  assert.match(clientCoreDarwin, /syscall\.SetsockoptInt\(int\(fd\), syscall\.SOL_SOCKET, syscall\.SO_NOSIGPIPE, 1\)/);
  assert.match(clientCoreDarwin, /func setConnNoSigPipe\(conn net\.Conn\)/);
  const clientCoreOther = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/nosigpipe_other.go');
  assert.match(clientCoreOther, /\/\/go:build !darwin && !ios/);

  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  assert.match(clientGo, /net\.ListenConfig\{Control: setSocketNoSigPipeControl\}/);
  assert.match(clientGo, /setConnNoSigPipe\(conn\)/);
  assert.match(clientGo, /listenLoopbackNoSigPipe\(/);

  const protocolDarwin = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/nosigpipe_darwin.go');
  assert.match(protocolDarwin, /syscall\.SO_NOSIGPIPE/);
  const vendorDarwin = readSource('native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/nosigpipe_darwin.go');
  assert.match(vendorDarwin, /syscall\.SO_NOSIGPIPE/);
  const dialDefault = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_default.go');
  assert.match(dialDefault, /Control: setSocketNoSigPipeControl/);
  const dialIos = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/dial_ios.go');
  assert.match(dialIos, /func dialTCPNoSigPipe\(/);
  assert.match(dialIos, /net\.Dialer\{Control: setSocketNoSigPipeControl\}/);
  assert.doesNotMatch(dialIos, /net\.DialTimeout\(/);
  const muxSession = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  assert.match(muxSession, /Control:\s+setSocketNoSigPipeControl/);
  assert.match(muxSession, /NetDialContext:/);
  const binaryOrderMux = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/binary_order_mux.go');
  assert.ok(
    (binaryOrderMux.match(/Control:\s+setSocketNoSigPipeControl/g) ?? []).length >= 2,
    'Both raw binary gateway dialers must set SO_NOSIGPIPE control',
  );

  const iosBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/ios_bridge.go');
  assert.match(iosBridgeGo, /func Rtx5TrimMobileBridgeMemory\(\)\s*\{\s*signal\.Ignore\(syscall\.SIGPIPE\)/);

  // 6. Source contracts: Obj-C loader wraps Sentry start + RNSentry init with a
  //    synchronous next-line SIG_IGN restore, observes scene foreground, and
  //    re-asserts SIG_IGN in handleMemoryWarning.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /\+ \(void\)installSentrySigpipeGuard;/);
  assert.match(bridgePlugin, /SEL startWithOptionsSel = @selector\(startWithOptions:\);/);
  assert.match(bridgePlugin, /class_getClassMethod\(sentryCls, startWithOptionsSel\)/);
  assert.match(bridgePlugin, /SEL startWithConfigureSel = @selector\(startWithConfigureOptions:\);/);
  assert.match(bridgePlugin, /class_getClassMethod\(sentryCls, startWithConfigureSel\)/);
  assert.match(bridgePlugin, /SEL initNativeSdkSel = NSSelectorFromString\(@"initNativeSdk:resolve:reject:"\);/);
  assert.match(bridgePlugin, /class_getInstanceMethod\(rnSentryCls, initNativeSdkSel\)/);
  assert.match(bridgePlugin, /imp_implementationWithBlock\(/);
  // Regression guard: imp_implementationWithBlock never passes _cmd to the
  // block, so a SEL block parameter shifts every argument by one register
  // and crashes on launch. Blocks must take only (id selfObj, ...args) and
  // forward the captured SEL variable to the original IMP instead.
  const guardStartIdx = bridgePlugin.indexOf('+ (void)installSentrySigpipeGuard {');
  assert.ok(guardStartIdx >= 0, 'installSentrySigpipeGuard definition must exist');
  const nextMethodIdx = bridgePlugin.indexOf('+ (dispatch_queue_t)lifecycleQueue', guardStartIdx);
  assert.ok(nextMethodIdx > guardStartIdx, 'installSentrySigpipeGuard section must be bounded');
  const guardSection = bridgePlugin.slice(guardStartIdx, nextMethodIdx);
  const guardBlockParams = [...guardSection.matchAll(/imp_implementationWithBlock\(\^([^)]*)\)/g)].map((m) => m[1]);
  assert.equal(
    guardBlockParams.length,
    3,
    'installSentrySigpipeGuard must wrap exactly three methods via imp_implementationWithBlock',
  );
  for (const params of guardBlockParams) {
    assert.doesNotMatch(
      params,
      /\bSEL\b/,
      `imp_implementationWithBlock block must not declare a SEL parameter (got: ^(${params}))`,
    );
  }
  assert.doesNotMatch(guardSection, /imp_implementationWithBlock\(\^\(id selfObj, SEL /);
  assert.match(guardSection, /gOrigSentryStartWithOptionsIMP\(selfObj, startWithOptionsSel, arg\);/);
  assert.match(guardSection, /gOrigSentryStartWithConfigureIMP\(selfObj, startWithConfigureSel, arg\);/);
  assert.match(guardSection, /gOrigRNSentryInitNativeSdkIMP\(selfObj, initNativeSdkSel, arg1, arg2, arg3\);/);
  assert.match(bridgePlugin, /\[self installSentrySigpipeGuard\];/);
  assert.match(bridgePlugin, /UISceneWillEnterForegroundNotification/);
  assert.match(bridgePlugin, /handleMemoryWarning \{',\s*'  signal\(SIGPIPE, SIG_IGN\);/);
  const origStartIdx = bridgePlugin.indexOf('gOrigSentryStartWithOptionsIMP(selfObj, startWithOptionsSel, arg);');
  assert.ok(origStartIdx >= 0, 'Sentry startWithOptions wrapper must invoke the original IMP');
  const restoredIdx = bridgePlugin.indexOf('signal(SIGPIPE, SIG_IGN);', origStartIdx);
  assert.ok(
    restoredIdx > origStartIdx && restoredIdx - origStartIdx < 200,
    'SIG_IGN must be restored synchronously on the next line after the original Sentry start IMP returns (zero-ms race window)',
  );

  // 7. Source contracts: lifecycle callers abort in-flight loopback probes.
  const quiesceSource = readSource('src/utils/otaSessionQuiesce.ts');
  assert.match(quiesceSource, /abortInFlightLoopbackBridgeReadyProbe\(\)/);
  const readySource = readSource('src/utils/loopbackBridgeReady.ts');
  assert.match(readySource, /export function abortInFlightLoopbackBridgeReadyProbe\(\)/);
  assert.match(readySource, /subscribeTimedFetchLifecycle\(/);
  assert.match(readySource, /DEFAULT_POLL_INTERVAL_MS = 80/);
});

test('iOS background SIGPIPE / JSC::PreciseAllocation::lastChanceToFinalize: WebViews defer background termination recovery, JS sockets/XHR/logos self-guard, and Go/ObjC close hijacked WebSockets with SO_NOSIGPIPE', async (t) => {
  // 1. WebView process-termination handlers in TradeSoundHost and CompanyScreen defer
  //    remount/unmount until AppState returns to `'active'` (matching ChartScreen & LiveChartPreview).
  const tradeSoundHost = readSource('src/ui/components/TradeSoundHost.tsx');
  assert.match(tradeSoundHost, /const pendingProcessRecoveryRef = useRef\(false\);/);
  assert.match(
    tradeSoundHost,
    /const handleProcessTerminated = useCallback\(\(\) => \{[\s\S]*?if \(AppState\.currentState !== 'active'\) \{\s*pendingProcessRecoveryRef\.current = true;\s*return;\s*\}/,
  );
  assert.match(tradeSoundHost, /if \(pendingProcessRecoveryRef\.current\)/);

  const companyScreen = readSource('src/features/company/CompanyScreen.tsx');
  assert.match(companyScreen, /const pendingProcessTerminationRef = useRef\(false\);/);
  assert.match(
    companyScreen,
    /const handleProcessTerminated = useCallback\(\(\) => \{[\s\S]*?if \(AppState\.currentState !== 'active'\) \{\s*pendingProcessTerminationRef\.current = true;\s*return;\s*\}/,
  );

  // 2. Heartbeat / watchdog / prewarm / XHR / logo fetch paths all honor background suspension
  //    and iOS loopback `Connection: close`.
  const brokerRealtime = readSource('src/api/ws/BrokerRealtimeService.ts');
  assert.match(brokerRealtime, /isBrokerRealtimeLifecycleSuspended\(this\.isSuspended\)/);
  assert.match(brokerRealtime, /this\.heartbeatInterval = setInterval\(\(\) => \{[\s\S]*?if \(isBrokerRealtimeLifecycleSuspended\(this\.isSuspended\)\) \{\s*this\.stopHeartbeat\(\);\s*return;\s*\}/);

  const accountSocket = readSource('src/api/ws/accountSocket.ts');
  assert.match(accountSocket, /private isLifecycleSuspended\(\): boolean/);
  assert.match(accountSocket, /this\.heartbeatInterval = setInterval\(\(\) => \{[\s\S]*?if \(this\.isLifecycleSuspended\(\)\) \{\s*this\.stopHeartbeat\(\);\s*return;\s*\}/);

  const quotesSocket = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  assert.match(quotesSocket, /this\.watchdogInterval = setInterval\(\(\) => \{[\s\S]*?if \(!this\.isAppActive \|\| AppState\.currentState === 'background'\)/);
  assert.match(quotesSocket, /if \(Platform\.OS === 'ios' && AppState\.currentState !== 'active'\)/);

  const binaryOrderClient = readSource('src/api/binaryTcpOrderClient.ts');
  assert.match(
    binaryOrderClient,
    /export function prewarmBinaryOrderFastLane\(\): void \{\s*if \(isTimedFetchBackgroundSuspended\(\) \|\| isTimedFetchOtaReloadQuiesced\(\)\) \{\s*return;\s*\}/,
  );

  const brokerApi = readSource('src/api/brokerApi.ts');
  assert.match(brokerApi, /const normalizedConfig = applyIosLoopbackConnectionCloseHeader\(url, config\);/);
  assert.match(brokerApi, /const unsubscribeLifecycle = subscribeTimedFetchLifecycle\(/);

  const superAdminLogos = readSource('src/api/superAdminBrokerLogos.ts');
  assert.match(superAdminLogos, /ensureLogoLifecycleSubscription\(\);/);
  assert.match(superAdminLogos, /applyIosLoopbackConnectionCloseHeader\(fetchUrl,/);

  // Runtime check: triggering timedFetch lifecycle suspend aborts an in-flight logo fetch automatically.
  const originalFetch = globalThis.fetch;
  let autoAbortedLogo = false;
  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        autoAbortedLogo = true;
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    })) as typeof fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    __clearSuperAdminBrokerLogoCacheForTests();
  });
  const logoUrl = 'https://superadmin.orrnn.com/api/v1/brokers/rtx5/logo';
  const pendingLogo = resolveRenderableSuperAdminLogoUri(logoUrl);
  setTimedFetchBackgroundSuspended(true);
  assert.equal(await pendingLogo, logoUrl);
  assert.equal(autoAbortedLogo, true, 'Lifecycle suspend must auto-abort in-flight logo fetches');
  setTimedFetchBackgroundSuspended(false);

  // 3. Native Sentry network breadcrumbs disabled so loopback 127.0.0.1:18404/18414 GETs never leak.
  const sentrySource = readSource('src/services/sentry.ts');
  assert.match(sentrySource, /enableNetworkBreadcrumbs:\s*false/);
  assert.match(sentrySource, /http:\/\/127\.0\.0\.1:18414/);

  // 4. Go bridge tracks hijacked WebSocket conns, sets SO_NOSIGPIPE on accepted/upgraded conns,
  //    aborts blocked WS pump writers immediately on MuxSession.Close, and halts binary stream/order
  //    writes once suspended.
  const clientGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/client.go');
  assert.match(clientGo, /hijackedConns\s+map\[net\.Conn\]struct\{\}/);
  assert.match(clientGo, /ConnContext:\s+withLoopbackConnContext/);
  assert.match(clientGo, /if st == http\.StateNew \{\s*setConnNoSigPipe\(conn\)\s*\}/);
  assert.match(clientGo, /else if st == http\.StateHijacked \{[\s\S]*?c\.hijackedConns\[conn\] = struct\{\}\{\}/);
  assert.match(clientGo, /for conn := range c\.hijackedConns \{/);

  const binaryStreamGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_stream.go');
  assert.match(binaryStreamGo, /if c\.suspended\.Load\(\) \{\s*http\.Error\(w, "mobile bridge suspended", http\.StatusServiceUnavailable\)/);
  assert.match(binaryStreamGo, /case <-keepAlive\.C:\s*if c\.suspended\.Load\(\) \|\| sub\.closed\.Load\(\)/);

  const binaryOrderBridgeGo = readSource('native/rtx5-mobile-bridge/desktop-clients/clientcore/binary_order_bridge.go');
  assert.match(binaryOrderBridgeGo, /setConnNoSigPipe\(netConn\)/);
  assert.match(binaryOrderBridgeGo, /conn\.SetWriteDeadline\(now\)/);
  assert.match(binaryOrderBridgeGo, /if c\.suspended\.Load\(\) \|\| connClosed\.Load\(\)/);

  const muxSessionGo = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/mux_session.go');
  assert.match(muxSessionGo, /conn\s+atomic\.Pointer\[websocket\.Conn\]/);
  assert.match(muxSessionGo, /func \(ws \*wsTunnelStream\) attachConn\(conn \*websocket\.Conn\)/);
  assert.match(muxSessionGo, /setConnNoSigPipe\(wsConn\.UnderlyingConn\(\)\)/);
  assert.match(muxSessionGo, /stream\.attachConn\(wsConn\)/);

  // 5. Obj-C loader installs Sentry SIGPIPE guard in +load with per-target retryable latches,
  //    deferred post-start SIG_IGN re-assert, and iOS 13+ UISceneDidEnterBackground suspension.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /gRtx5SentryOptionsGuarded/);
  assert.match(bridgePlugin, /gRtx5SentryConfigureGuarded/);
  assert.match(bridgePlugin, /gRtx5RNSentryInitGuarded/);
  assert.match(bridgePlugin, /scheduleDeferredSigpipeReassert/);
  assert.match(bridgePlugin, /UISceneWillDeactivateNotification/);
  assert.match(bridgePlugin, /UISceneDidEnterBackgroundNotification/);

  // 6. Universal cross-device hardening: no background unsubscribe write in depth.ts,
  //    background memoryWarning defers TradeSoundHost WebView teardown, candles/legacy sockets
  //    guard send(), useTcpStatusPoller cancels resume timer on iOS inactive, and Go TunnelConn
  //    expires deadlines & rejects writes after Close().
  const depthSource = readSource('src/api/depth.ts');
  assert.match(depthSource, /closeDepthSocket\(false\)/);
  assert.match(tradeSoundHost, /if \(reason === 'memoryWarning'\) \{[\s\S]*?if \(AppState\.currentState !== 'active'\) \{\s*pendingProcessRecoveryRef\.current = true;\s*return;\s*\}/);
  const candlesSocket = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');
  assert.match(candlesSocket, /private send\(payload: unknown\): void \{\s*if \(this\.isSuspended \|\| AppState\.currentState === 'background'\)/);
  const legacySocket = readSource('src/api/ws/socket.ts');
  assert.match(legacySocket, /private send\(message: WsMessage, identity: ActiveBrokerSessionIdentity\): void \{\s*if \(this\.isSuspended \|\| AppState\.currentState === 'background'\)/);
  const tcpPoller = readSource('src/hooks/useTcpStatusPoller.ts');
  assert.match(tcpPoller, /if \(Platform\.OS === 'ios' && nextState === 'inactive'\) \{\s*clearSharedResumeProbeTimer\(\);\s*return;\s*\}/);
  const cryptoTunnelGo = readSource('native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go');
  assert.match(cryptoTunnelGo, /func \(t \*TunnelConn\) Close\(\) error \{[\s\S]*?t\.raw\.SetDeadline\(time\.Now\(\)\)/);
  assert.match(cryptoTunnelGo, /if t\.closed\.Load\(\) \{\s*return net\.ErrClosed\s*\}/);
  assert.match(muxSessionGo, /s\.httpClient\.CloseIdleConnections\(\)/);

  // 7. Zero device/model/OS hardcoding in any of our crash-fix modules.
  for (const relPath of [
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/company/CompanyScreen.tsx',
    'src/api/depth.ts',
    'src/api/brokerApi.ts',
    'src/api/superAdminBrokerLogos.ts',
    'src/api/binaryTcpOrderClient.ts',
    'src/hooks/useTcpStatusPoller.ts',
    'src/services/sentry.ts',
    'withRtx5BinaryTcpBridge.js',
  ]) {
    const src = readSource(relPath);
    assert.doesNotMatch(
      src,
      /iPhone\s*8|D211AP|16\.7\.16|20H392/i,
      `${relPath} must apply universally and never hardcode a specific device model or OS build`,
    );
  }
});

test('Android glDeleteTextures SIGSEGV (#7905666263) & ReadableNativeMap.importKeys (#7905800245): all WebViews use androidLayerType="none", native WebView pause checks isAttachedToWindow, Sentry strips null context entries, and root keyboard lift avoids redundant Fabric commits', () => {
  // 1. Every Android WebView uses View.LAYER_TYPE_NONE unconditionally so HWUI uses
  //    Chromium's direct DrawGL functor without offscreen FBO allocation or
  //    foreground/background layer-type toggling (`glDeleteTextures` SIGSEGV).
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const previewSource = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const companySource = readSource('src/features/company/CompanyScreen.tsx');
  const soundHostSource = readSource('src/ui/components/TradeSoundHost.tsx');

  for (const [label, src] of [
    ['ChartScreen.native.tsx', chartSource],
    ['LiveChartPreview.native.tsx', previewSource],
    ['CompanyScreen.tsx', companySource],
    ['TradeSoundHost.tsx', soundHostSource],
  ] as const) {
    assert.match(
      src,
      /androidLayerType="none"/,
      `${label} must set androidLayerType="none" unconditionally`,
    );
    assert.doesNotMatch(
      src,
      /androidLayerType=\{[^}]*hardware/,
      `${label} must never toggle androidLayerType to 'hardware'`,
    );
  }

  // 2. Native MainActivity.setWebViewsPaused guards against detached WebViews before onPause/onResume.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(
    bridgePlugin,
    /if \(root is android\.webkit\.WebView\) \{\s*if \(!root\.isAttachedToWindow\) return/,
  );

  // 3. Sentry context sanitization strips null/undefined/NaN entries before crossing JNI ReadableNativeMap.
  const sentryHelpers = loadSentryHelpers({ isDev: false, appEnv: 'production' });
  assert.deepEqual(
    JSON.parse(
      JSON.stringify(
        sentryHelpers.sanitizeSentryContext({
          platform: 'android',
          apiLevel: 35,
          interfaceIdiom: null,
          unused: undefined,
          badNum: Number.NaN,
          infNum: Number.POSITIVE_INFINITY,
          nested: { keep: 'ok', drop: null, emptyChild: { gone: undefined } },
          '': 'empty-key-dropped',
        }),
      ),
    ),
    {
      platform: 'android',
      apiLevel: 35,
      nested: { keep: 'ok' },
    },
  );

  const sentrySource = readSource('src/services/sentry.ts');
  assert.match(sentrySource, /Sentry\.setContext\('rtx5_device',\s*sanitizeSentryContext\(/);
  assert.match(sentrySource, /const reactContext = sanitizeSentryContext\(/);
  assert.match(sentrySource, /const sanitized = sanitizeSentryContext\(/);

  // 4. AndroidKeyboardInsetHost short-circuits lift when keyboard height <= 0 so edge-to-edge
  //    insets updates during startup never trigger spurious root ShadowNode commits on Fabric.
  const keyboardHostSource = readSource('src/ui/components/AndroidKeyboardInsetHost.tsx');
  assert.match(
    keyboardHostSource,
    /const safeBottom = Number\.isFinite\(insets\.bottom\) && insets\.bottom > 0 \? insets\.bottom : 0;\s*if \(bottomInsetShared\.value !== safeBottom\)/,
  );
  assert.match(
    keyboardHostSource,
    /const lift = useDerivedValue\(\(\) => \{\s*const rawKeyboardHeight = keyboard\.height\.value;\s*if \(!Number\.isFinite\(rawKeyboardHeight\) \|\| rawKeyboardHeight <= 0\) \{\s*return 0;\s*\}/,
  );
});

test('iOS background SIGPIPE (#7903040211, #7903032228, #7902117937): guest/depth/NetInfo sockets self-guard lifecycle suspension, Animated.loop stops when AppState !== active, and iOS 13+ UISceneDidActivate re-asserts SIG_IGN universally', () => {
  // 1. Public guest socket guards all outbound sends, polls, reconnects, and dials when suspended.
  const publicCore = readSource('src/api/ws/publicMarketSocketCore.ts');
  assert.match(publicCore, /private isLifecycleSuspended\(\): boolean \{\s*return isTimedFetchBackgroundSuspended\(\) \|\| isTimedFetchOtaReloadQuiesced\(\);/);
  assert.match(publicCore, /private safeSend\(socket: WebSocket \| null, payload: string\): boolean \{/);
  assert.match(publicCore, /private watch\(\) \{[\s\S]*?if \(this\.isLifecycleSuspended\(\)\) return;/);
  assert.match(publicCore, /subscribeTimedFetchLifecycle\(/);

  // 2. Depth socket guards open/onopen/unmount unsubscribe against background/inactive/OTA suspension.
  const depthSource = readSource('src/api/depth.ts');
  assert.match(depthSource, /const isLifecycleSuspended = \(\): boolean =>/);
  assert.match(depthSource, /const canSendUnsubscribe =\s*sendUnsubscribe &&\s*!isLifecycleSuspended\(\) &&\s*\(!appState \|\| appState\.currentState === 'active'\);/);
  assert.match(depthSource, /closeDepthSocket\(!isLifecycleSuspended\(\) && \(!appState \|\| appState\.currentState === 'active'\)\);/);

  // 3. NetInfo reconnect callbacks never dial sockets while inactive, backgrounded, or OTA-quiesced.
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  assert.match(quotesWs, /AppState\.currentState !== 'active' \|\|\s*isTimedFetchBackgroundSuspended\(\) \|\|\s*isTimedFetchOtaReloadQuiesced\(\)/);
  const legacySocket = readSource('src/api/ws/socket.ts');
  assert.match(legacySocket, /this\.isSuspended \|\|\s*AppState\.currentState !== 'active' \|\|\s*isTimedFetchBackgroundSuspended\(\) \|\|\s*isTimedFetchOtaReloadQuiesced\(\)/);
  const brokerRt = readSource('src/api/ws/BrokerRealtimeService.ts');
  assert.match(brokerRt, /isBrokerRealtimeLifecycleSuspended\(this\.isSuspended\) \|\|\s*AppState\.currentState !== 'active'/);
  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /state\.isConnected === true &&\s*AppState\.currentState === 'active' &&\s*!isTimedFetchOtaReloadQuiesced\(\)/);

  // 4. Every native-driver Animated.loop (CADisplayLink) pauses whenever AppState !== 'active'.
  for (const relPath of [
    'src/features/news/NewsScreen.tsx',
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/company/CompanyScreen.tsx',
    'src/features/quotes/QuotesScreen.tsx',
  ]) {
    const src = readSource(relPath);
    assert.match(
      src,
      /AppState\.addEventListener\('change', syncVisibility\)/,
      `${relPath} must pause native-driver Animated.loop when AppState leaves 'active'`,
    );
  }

  // 5. Native iOS loader re-asserts SIG_IGN on UISceneDidActivateNotification (without re-adding DidBecomeActive churn).
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /UISceneDidActivateNotification[\s\S]{0,220}signal\(SIGPIPE, SIG_IGN\);/);

  // 6. Universal fix guarantee: ZERO hardcoded device models, chipsets, or OS builds anywhere in touched files.
  for (const relPath of [
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
    'src/features/company/CompanyScreen.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/ui/components/AndroidKeyboardInsetHost.tsx',
    'src/services/sentry.ts',
    'src/api/ws/publicMarketSocketCore.ts',
    'src/api/depth.ts',
    'src/api/ws/quotesSocket/QuotesWebSocketService.ts',
    'src/api/ws/socket.ts',
    'src/api/ws/BrokerRealtimeService.ts',
    'app/_layout.tsx',
    'withRtx5BinaryTcpBridge.js',
  ]) {
    const src = readSource(relPath);
    assert.doesNotMatch(
      src,
      /moto\s*g54|MT6855|V1TDS35H|iPhone\s*15\s*Pro|iPhone\s*11|iPhone\s*XR|D83AP|D431AP|N841AP|26\.2\.1|26\.5\.2|26\.6|18\.7\.12/i,
      `${relPath} must apply universally and never hardcode a specific device model, chipset, or OS build`,
    );
  }
});
