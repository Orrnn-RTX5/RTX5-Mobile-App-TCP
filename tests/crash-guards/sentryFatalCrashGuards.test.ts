// =============================================================================
// FILE: tests/crash-guards/sentryFatalCrashGuards.test.ts
//
// PURPOSE:
//   Permanent runtime + source/config regression suite guarding all 3 production
//   Sentry fatal crashes and their root lifecycle / native / OTA fixes:
//     1. iOS SIGPIPE (Signal 13 on `In Foreground: true, Is Active: false`,
//        Sentry #7906069051):
//        - Bug A: `orrnnDemoPublicMarketSocket` iOS `background -> inactive -> active`
//          wake race (must NOT fire visibility=true on `background -> inactive`,
//          while preserving live socket on transient `active -> inactive -> active`).
//        - Bug B: `PublicMarketSocketService` `restartReusingCatalog()` and
//          `subscribeTimedFetchLifecycle` wake barrier (must NOT consume
//          `needsLoopbackReadyCheckOnWake` while suspended, must await
//          `waitForLoopbackBridgeReady` before dialing `127.0.0.1:18404`, and
//          must re-arm the wake barrier if re-suspended mid-await).
//        - Binary TCP Order Fast-Lane WS lifecycle suspension & background reset.
//        - Native iOS Build #44 `Rtx5BinaryTcpBridgeLoader.m` SIGPIPE guards.
//     2. iOS 26 `UITextSelectionDisplayInteraction _caretRectForPosition:` focus safety:
//        - `app/_layout.tsx` blurs active `TextInput.State.currentlyFocusedInput()`
//          and calls `Keyboard.dismiss()` on iOS `AppState === 'background'`
//          (skipping transient `'inactive'` overlays).
//     3. Android `Task::execute` / `HadesGC` (+0x2789bc, Sentry #7906048960) &
//        `MethodWrapper::dispatch` / `~localRunnable` (+0x56effc, Sentry #7906193551):
//        - `package.json` ships `react-native-worklets` >= 0.13.3 (never 0.13.0)
//          and has zero `@shopify/react-native-skia`.
//        - `scripts/patch-reanimated-android-teardown.js` runs `cleanupSensors()`
//          before `uiRuntime_.reset()` and synchronizes `SensorSetter` /
//          `KeyboardWorkletWrapper` / `KeyboardAnimationManager`.
//        - `AndroidKeyboardInsetHost.tsx` short-circuits `null` when inactive and
//          quantizes Android root padding glide steps.
//        - `ChartScreen.native.tsx` stabilizes trade-sheet gesture callbacks via ref
//          to avoid Reanimated worklet closure churn (`RetainingSerializableStore`),
//          and zero production files use `executeOnUIRuntimeSync`.
//     4. OTA Modal & Safe Recovery hardening:
//        - `OtaUpdateModal.tsx` spreads `OVERLAY_MODAL_PROPS`, uses `useSafeAreaInsets()`,
//          and hardens touch responsiveness with zero press delay while keeping
//          anti-brick RN `Pressable` isolation.
//        - `OtaSafeRecoveryScreen.tsx` reads safe-area insets without throwing
//          outside `<SafeAreaProvider>` and hardens touch responsiveness with zero
//          press delay while keeping crash-bunker isolation.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import {
  BIN_ACTION_PLACE_MARKET,
  BIN_SIDE_BUY,
  executeBinaryOrderFast,
  isBinaryOrderLifecycleSuspended,
  prewarmBinaryOrderFastLane,
  resetBinaryOrderFastLaneSocket,
} from '../../src/api/binaryTcpOrderClient';
import { PublicMarketSocketService } from '../../src/api/ws/publicMarketSocketCore';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../../src/state/activeBrokerSession';
import {
  getPublicBrokerContext,
  setPublicBrokerContext,
} from '../../src/state/publicBrokerContext';
import { publicBrokerFixture } from '../../src/testFixtures/publicBroker';
import { useTradingState } from '../../src/state/tradingState';
import {
  isRunningInExpoGo,
} from '../../src/services/pushNativeAdapter';
import {
  isTimedFetchOtaReloadQuiesced,
  setTimedFetchBackgroundSuspended,
  setTimedFetchOtaReloadQuiesced,
} from '../../src/utils/apiLatency';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8').replace(/\r\n/g, '\n');

const settle = () => new Promise<void>((resolveWait) => setImmediate(resolveWait));

function loopbackPublicBrokerFixture(brokerId = 'Nexa') {
  return publicBrokerFixture(brokerId, {
    broker_name: `${brokerId} Loopback Demo`,
    services_domain: '127.0.0.1:18404',
    server_url: 'http://127.0.0.1:18404',
    market_api_url: 'http://127.0.0.1:18404/api/v2',
    feed_wss_url: 'ws://127.0.0.1:18404/ws/feed',
    feed_status_https_url: 'http://127.0.0.1:18404/ws/feed/status',
    trade_wss_url: 'ws://127.0.0.1:18404/ws/v2',
  });
}

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  readyState = 0;
  sent: Array<unknown> = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(public readonly url: string) {}

  send(value: unknown) {
    this.sent.push(typeof value === 'string' ? JSON.parse(value) : value);
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}

type BridgeReadyGate = {
  url: string;
  shouldContinue: () => boolean;
  resolve: () => void;
};

/**
 * Loads the REAL `src/api/ws/orrnnDemoPublicMarketSocket.ts` inside an isolated VM
 * backed by the REAL `PublicMarketSocketService`, REAL `publicBrokerContext`, and
 * REAL `apiLatency` lifecycle gate, with controllable `AppState`, `Platform.OS`,
 * `FakeWebSocket`, and `waitForLoopbackBridgeReady`.
 */
function loadRealOrrnnPublicMarketSocket(
  t: TestContext,
  options: {
    platformOs: 'ios' | 'android';
    initialAppState: 'active' | 'inactive' | 'background';
    brokerId?: string;
  },
) {
  const source = readSource('src/api/ws/orrnnDemoPublicMarketSocket.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const brokerId = options.brokerId ?? 'Nexa';
  const originalFetch = globalThis.fetch;
  setPublicBrokerContext(loopbackPublicBrokerFixture(brokerId));
  useTradingState.getState().resetSessionMarketData();
  setTimedFetchBackgroundSuspended(false);
  setTimedFetchOtaReloadQuiesced(false);

  globalThis.fetch = (async (url: RequestInfo | URL) =>
    new Response(
      JSON.stringify(
        String(url).endsWith('/instruments')
          ? [{ symbol: 'EURUSD.pro', digits: 5 }]
          : [],
      ),
    )) as typeof fetch;

  const sockets: FakeWebSocket[] = [];
  const bridgeReadyGates: BridgeReadyGate[] = [];
  const appStateListeners = new Set<(state: string) => void>();
  const appStateMock = {
    currentState: options.initialAppState as string,
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  };

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'react-native':
        return {
          AppState: appStateMock,
          Platform: { OS: options.platformOs },
        };
      case './feedWebSocket':
        return {
          createFeedWebSocket: (socketUrl: string) => {
            const ws = new FakeWebSocket(socketUrl);
            sockets.push(ws);
            return ws as unknown as WebSocket;
          },
        };
      case '../../state/userPreferences':
        return {
          useUserPreferences: {
            getState: () => ({ isLoggedIn: false, brokerId }),
            subscribe: () => () => undefined,
          },
        };
      case '../../state/publicBrokerContext':
        return { getPublicBrokerContext };
      case './publicMarketSocketCore':
        return { PublicMarketSocketService };
      case '../../utils/loopbackBridgeReady':
        return {
          waitForLoopbackBridgeReady: (
            url: string,
            opts?: { shouldContinue?: () => boolean },
          ) =>
            new Promise<void>((resolveGate) => {
              bridgeReadyGates.push({
                url,
                shouldContinue: opts?.shouldContinue ?? (() => true),
                resolve: resolveGate,
              });
            }),
        };
      case '../../utils/apiLatency':
        return { isTimedFetchOtaReloadQuiesced };
      default:
        throw new Error(`Unexpected require in orrnnDemoPublicMarketSocket test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    console,
    setTimeout,
    clearTimeout,
  });

  const exportsTyped = moduleObj.exports as {
    orrnnDemoPublicMarketSocket: PublicMarketSocketService;
    resolvePublicMarketSocketVisibility: (
      nextState: string,
      previousState: string | null | undefined,
      previousVisible: boolean,
      platformOs?: string,
    ) => boolean;
  };

  t.after(() => {
    exportsTyped.orrnnDemoPublicMarketSocket.dispose();
    globalThis.fetch = originalFetch;
    setPublicBrokerContext(null);
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  });

  const emitAppState = (nextState: 'active' | 'inactive' | 'background') => {
    appStateMock.currentState = nextState;
    for (const listener of [...appStateListeners]) {
      listener(nextState);
    }
  };

  return {
    service: exportsTyped.orrnnDemoPublicMarketSocket,
    resolveVisibility: exportsTyped.resolvePublicMarketSocketVisibility,
    sockets,
    bridgeReadyGates,
    emitAppState,
  };
}

// =============================================================================
// 1. iOS SIGPIPE (#7906069051) — Bug A + Bug B Runtime Wake-Race Proof
// =============================================================================

test('iOS SIGPIPE Bug A: orrnnDemoPublicMarketSocket suppresses wake on background->inactive, preserves live socket on active->inactive->active, and awaits loopback bridge on active', async (t) => {
  const { service, resolveVisibility, sockets, bridgeReadyGates, emitAppState } =
    loadRealOrrnnPublicMarketSocket(t, {
      platformOs: 'ios',
      initialAppState: 'active',
    });

  // Pure state-machine verification across all iOS & Android transitions.
  assert.equal(resolveVisibility('inactive', 'active', true, 'ios'), true);
  assert.equal(resolveVisibility('background', 'inactive', true, 'ios'), false);
  assert.equal(resolveVisibility('inactive', 'background', false, 'ios'), false);
  assert.equal(resolveVisibility('inactive', 'inactive', false, 'ios'), false);
  assert.equal(resolveVisibility('active', 'inactive', false, 'ios'), true);
  assert.equal(resolveVisibility('inactive', 'active', true, 'android'), false);
  assert.equal(resolveVisibility('active', 'inactive', false, 'android'), true);

  // 1. Subscribe while active -> initial feed socket opens without needing wake barrier.
  const unsub = service.subscribeToSymbol('EURUSD.pro', () => undefined);
  t.after(unsub);
  await settle();
  assert.equal(sockets.length, 1);
  assert.equal(bridgeReadyGates.length, 0);
  sockets[0].open();

  // 2. Transient iOS system overlay (`active -> inactive -> active`, e.g. Face ID / Control Center):
  //    live socket stays connected and is NOT torn down or restarted.
  setTimedFetchBackgroundSuspended(true);
  emitAppState('inactive');
  await settle();
  assert.equal(sockets[0].readyState, 1, 'Transient active->inactive must keep live socket open');
  assert.equal(sockets.length, 1);
  assert.equal(bridgeReadyGates.length, 0);

  setTimedFetchBackgroundSuspended(false);
  emitAppState('active');
  await settle();
  assert.equal(sockets[0].readyState, 1, 'Returning from transient inactive must keep same socket');
  assert.equal(sockets.length, 1);
  assert.equal(bridgeReadyGates.length, 0);

  // 3. Real OS backgrounding (`active -> background`):
  //    socket closes cleanly and `needsLoopbackReadyCheckOnWake` arms.
  setTimedFetchBackgroundSuspended(true);
  emitAppState('background');
  await settle();
  assert.equal(sockets[0].readyState, 3, 'Backgrounding must close the live socket');
  assert.equal(
    (service as unknown as { needsLoopbackReadyCheckOnWake: boolean }).needsLoopbackReadyCheckOnWake,
    true,
    'Backgrounding must arm needsLoopbackReadyCheckOnWake',
  );

  // 4. iOS wake phase 1 (`background -> inactive`, matching Sentry #7906069051
  //    `In Foreground: true, Is Active: false`):
  //    MUST NOT fire visibility=true, MUST NOT consume `needsLoopbackReadyCheckOnWake`,
  //    MUST NOT probe bridge or dial any socket!
  emitAppState('inactive');
  await settle();
  assert.equal(sockets.length, 1, 'background->inactive must NOT dial any socket');
  assert.equal(bridgeReadyGates.length, 0, 'background->inactive must NOT start bridge wake probe');
  assert.equal(
    (service as unknown as { needsLoopbackReadyCheckOnWake: boolean }).needsLoopbackReadyCheckOnWake,
    true,
    'background->inactive must NOT consume needsLoopbackReadyCheckOnWake',
  );

  // 5. iOS wake phase 2 (`inactive -> active`):
  //    Lift fetch gate and emit `active`: service MUST await `waitForLoopbackBridgeReady`
  //    before dialing `ws://127.0.0.1:18404/ws/feed`.
  setTimedFetchBackgroundSuspended(false);
  emitAppState('active');
  await settle();
  assert.equal(bridgeReadyGates.length, 1, 'Active wake must await waitForLoopbackBridgeReady first');
  assert.match(bridgeReadyGates[0].url, /127\.0\.0\.1:18404/);
  assert.equal(sockets.length, 1, 'Socket must NOT dial until loopback bridge ready probe resolves');

  // Once the Go bridge finishes rebinding, the new socket dials cleanly.
  bridgeReadyGates[0].resolve();
  await settle();
  await settle();
  assert.equal(sockets.length, 2, 'Socket must dial once loopback bridge is ready');
});

test('iOS SIGPIPE Bug B: PublicMarketSocketService preserves wake barrier across suspended restartReusingCatalog, enforces waitForBridgeReady on lifecycle unsuspend, and re-arms on mid-wait re-suspend', async (t) => {
  const originalFetch = globalThis.fetch;
  setPublicBrokerContext(loopbackPublicBrokerFixture('Nexa'));
  useTradingState.getState().resetSessionMarketData();
  setTimedFetchBackgroundSuspended(false);
  setTimedFetchOtaReloadQuiesced(false);

  globalThis.fetch = (async (url: RequestInfo | URL) =>
    new Response(
      JSON.stringify(
        String(url).endsWith('/instruments')
          ? [{ symbol: 'EURUSD.pro', digits: 5 }]
          : [],
      ),
    )) as typeof fetch;

  const sockets: FakeWebSocket[] = [];
  const bridgeGates: BridgeReadyGate[] = [];
  let emitVisibility: (active: boolean) => void = () => undefined;

  const service = new PublicMarketSocketService({
    initialActive: true,
    isGuest: () => true,
    subscribeGuest: () => () => undefined,
    subscribeVisibility: (listener) => {
      emitVisibility = listener;
      return () => undefined;
    },
    openSocket: (url) => {
      const ws = new FakeWebSocket(url);
      sockets.push(ws);
      return ws as unknown as WebSocket;
    },
    waitForBridgeReady: (url, shouldContinue) =>
      new Promise<void>((resolveGate) => {
        bridgeGates.push({ url, shouldContinue, resolve: resolveGate });
      }),
  });

  t.after(() => {
    service.dispose();
    globalThis.fetch = originalFetch;
    setPublicBrokerContext(null);
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  });

  // 1. Open active loopback guest feed.
  const unsub = service.subscribeToSymbol('EURUSD.pro', () => undefined);
  t.after(unsub);
  await settle();
  assert.equal(sockets.length, 1);
  sockets[0].open();

  // 2. Background & engage timedFetch suspension.
  setTimedFetchBackgroundSuspended(true);
  emitVisibility(false);
  await settle();
  assert.equal(sockets[0].readyState, 3);

  // 3. Race condition: `visibility(true)` fires BEFORE `setTimedFetchBackgroundSuspended(false)`.
  //    `restartReusingCatalog()` MUST return early without consuming `needsLoopbackReadyCheckOnWake`
  //    and without dialing or probing while suspended.
  emitVisibility(true);
  await settle();
  assert.equal(sockets.length, 1, 'Suspended restartReusingCatalog must not dial');
  assert.equal(bridgeGates.length, 0, 'Suspended restartReusingCatalog must not probe bridge');
  assert.equal(
    (service as unknown as { needsLoopbackReadyCheckOnWake: boolean }).needsLoopbackReadyCheckOnWake,
    true,
    'Suspended restartReusingCatalog must preserve needsLoopbackReadyCheckOnWake',
  );

  // 4. AppProviders lifts suspension (`setTimedFetchBackgroundSuspended(false)`):
  //    `subscribeTimedFetchLifecycle` MUST await `waitForBridgeReady` instead of calling
  //    `reconcileDemand()` directly!
  setTimedFetchBackgroundSuspended(false);
  await settle();
  assert.equal(bridgeGates.length, 1, 'Lifecycle unsuspend must await waitForBridgeReady before dialing');
  assert.equal(sockets.length, 1, 'Must not open socket while waitForBridgeReady is still pending');

  // 5. Re-suspend mid-await (user immediately swipes away while bridge is still rebinding):
  //    `shouldContinue()` turns false, resolving the aborted wait MUST NOT dial, and
  //    `needsLoopbackReadyCheckOnWake` MUST re-arm for the next active resume!
  setTimedFetchBackgroundSuspended(true);
  assert.equal(
    bridgeGates[0].shouldContinue(),
    false,
    'shouldContinue() must become false immediately when lifecycle re-suspends',
  );
  bridgeGates[0].resolve();
  await settle();
  await settle();
  assert.equal(sockets.length, 1, 'Aborted wake probe must NOT dial while re-suspended');
  assert.equal(
    (service as unknown as { needsLoopbackReadyCheckOnWake: boolean }).needsLoopbackReadyCheckOnWake,
    true,
    'Re-suspending mid-await must re-arm needsLoopbackReadyCheckOnWake',
  );

  // 6. Final clean resume: awaits a fresh bridge readiness check, then dials once ready.
  setTimedFetchBackgroundSuspended(false);
  await settle();
  assert.equal(bridgeGates.length, 2, 'Next resume must run a fresh waitForBridgeReady barrier');
  assert.equal(sockets.length, 1);

  bridgeGates[1].resolve();
  await settle();
  await settle();
  assert.equal(sockets.length, 2, 'Socket must dial cleanly once fresh bridge barrier resolves');
});

// =============================================================================
// 2. Binary TCP Order Fast-Lane WS Lifecycle Suspension & Background Reset
// =============================================================================

test('binaryTcpOrderClient suppresses prewarm/dials while lifecycle-suspended and resets open fast-lane WS on background', async (t) => {
  const originalWebSocket = globalThis.WebSocket;
  const openedSockets: FakeWebSocket[] = [];

  class TrackingWebSocket extends FakeWebSocket {
    constructor(url: string) {
      super(url);
      openedSockets.push(this);
    }
  }

  globalThis.WebSocket = TrackingWebSocket as unknown as typeof WebSocket;
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'Nexa',
      accountLogin: '100234',
      apiBase: 'http://127.0.0.1:18404/api/v2',
      feedWsBase: 'ws://127.0.0.1:18404/ws/feed',
      tradeWsBase: 'ws://127.0.0.1:18404/ws/v2',
      feedStatusUrl: 'http://127.0.0.1:18404/ws/feed/status',
      servicesDomain: '127.0.0.1:18404',
      configVersion: '1',
    },
    {
      accessToken: 'test-jwt-token',
      refreshToken: 'test-refresh-token',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );
  setTimedFetchBackgroundSuspended(false);
  setTimedFetchOtaReloadQuiesced(false);
  resetBinaryOrderFastLaneSocket();
  openedSockets.length = 0;

  t.after(() => {
    resetBinaryOrderFastLaneSocket();
    clearActiveBrokerSession();
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
    globalThis.WebSocket = originalWebSocket;
  });

  // 1. Prewarm while foreground-active opens the loopback fast-lane socket.
  assert.equal(isBinaryOrderLifecycleSuspended(), false);
  prewarmBinaryOrderFastLane();
  assert.equal(openedSockets.length, 1);
  assert.match(openedSockets[0].url, /127\.0\.0\.1:18404\/__rtx5_binary_order_ws/);
  openedSockets[0].open();

  // 2. Engaging background suspension immediately resets/closes the persistent fast-lane WS
  //    via `subscribeTimedFetchLifecycle` and blocks new prewarms.
  setTimedFetchBackgroundSuspended(true);
  assert.equal(isBinaryOrderLifecycleSuspended(), true);
  assert.equal(openedSockets[0].readyState, 3, 'Background suspension must close the open fast-lane WS');

  prewarmBinaryOrderFastLane();
  assert.equal(openedSockets.length, 1, 'prewarmBinaryOrderFastLane must not dial while suspended');

  // 3. Attempting an order fast-lane write while suspended does NOT open a WS.
  const suspendedResp = await executeBinaryOrderFast(
    { action: BIN_ACTION_PLACE_MARKET, side: BIN_SIDE_BUY, symbol: 'EURUSD', volume: 0.01 },
  ).catch(() => null);
  assert.equal(suspendedResp, null);
  assert.equal(openedSockets.length, 1, 'Suspended order must not dial fast-lane WebSocket');

  // 4. Source contract: fast-lane client guards open/flush and auto-resets via lifecycle subscription.
  const binarySource = readSource('src/api/binaryTcpOrderClient.ts');
  assert.match(binarySource, /export function isBinaryOrderLifecycleSuspended\(\): boolean/);
  assert.match(binarySource, /subscribeTimedFetchLifecycle\(\(\) => \{\s*if \(isBinaryOrderLifecycleSuspended\(\)\) \{\s*resetBinaryOrderFastLaneSocket\(\);/);
  assert.match(binarySource, /if \(isBinaryOrderLifecycleSuspended\(\)\) \{\s*throw new Error\('binary order fast lane suspended'\);/);
});

// =============================================================================
// 3. iOS 26 `UITextSelectionDisplayInteraction _caretRectForPosition:` Focus Safety
// =============================================================================

test('app/_layout.tsx blurs active UITextInput and dismisses keyboard on iOS background while skipping transient inactive', () => {
  const layout = readSource('app/_layout.tsx');

  assert.match(layout, /import \{[^}]*\bKeyboard\b[^}]*\bTextInput\b[^}]*\} from 'react-native'/);
  assert.match(
    layout,
    /if \(Platform\.OS !== 'ios'\) \{\s*return undefined;\s*\}\s*const subscription = AppState\.addEventListener\('change', \(nextAppState\) => \{\s*if \(nextAppState !== 'background'\) \{\s*return;\s*\}/,
  );
  assert.match(layout, /TextInput\.State\?\.currentlyFocusedInput\?\.\(\)/);
  assert.match(layout, /\.blur\?\.\(\)/);
  assert.match(layout, /TextInput\.State\?\.blurTextInput\?\.\(focusedInput\)/);
  assert.match(layout, /Keyboard\.dismiss\(\)/);
});

// =============================================================================
// 4. Android Build #103 Crash Fixes (#7906048960 HadesGC & #7906193551 ~localRunnable)
// =============================================================================

test('Android Build #103 native crash fixes: worklets >= 0.13.3, no Skia, Reanimated teardown order, keyboard inset host quantization, and ChartScreen worklet stability', () => {
  // 1. package.json pins react-native-worklets >= 0.13.3 (never 0.13.0) and excludes Skia.
  const pkg = JSON.parse(readSource('package.json')) as {
    dependencies: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts: Record<string, string>;
  };
  const workletsVersion = String(pkg.dependencies['react-native-worklets'] ?? '');
  assert.notEqual(workletsVersion, '0.13.0', 'Must never ship broken worklets 0.13.0');
  const match = workletsVersion.match(/(\d+)\.(\d+)\.(\d+)/);
  assert.ok(match, `Expected semver for react-native-worklets, got "${workletsVersion}"`);
  const [major, minor, patch] = match.slice(1).map(Number);
  const meetsMinimum =
    major > 0 || (major === 0 && (minor > 13 || (minor === 13 && patch >= 3)));
  assert.equal(meetsMinimum, true, `react-native-worklets must be >= 0.13.3 (got ${workletsVersion})`);
  assert.equal(pkg.dependencies['@shopify/react-native-skia'], undefined);
  assert.equal(pkg.devDependencies?.['@shopify/react-native-skia'], undefined);
  assert.match(pkg.scripts.postinstall, /patch-reanimated-android-teardown\.js/);
  assert.match(pkg.scripts.postinstall, /patch-webview-android-stability\.js/);

  // 2. Reanimated Android teardown patch orders cleanupSensors() before uiRuntime_.reset()
  //    and synchronizes SensorSetter / KeyboardWorkletWrapper / KeyboardAnimationManager.
  const teardownPatch = readSource('scripts/patch-reanimated-android-teardown.js');
  const cleanupIdx = teardownPatch.indexOf('reanimatedModuleProxy_->cleanupSensors();');
  const afterBlockStart = teardownPatch.indexOf('const after = `void NativeProxy::invalidateCpp()');
  assert.ok(afterBlockStart >= 0);
  const patchedCleanupIdx = teardownPatch.indexOf('reanimatedModuleProxy_->cleanupSensors();', afterBlockStart);
  const patchedUiResetIdx = teardownPatch.indexOf('uiRuntime_.reset();', afterBlockStart);
  assert.ok(
    cleanupIdx >= 0 && patchedCleanupIdx > afterBlockStart && patchedUiResetIdx > patchedCleanupIdx,
    'NativeProxy::invalidateCpp() patch must call cleanupSensors() before uiRuntime_.reset()',
  );
  assert.match(teardownPatch, /@Synchronized fun safeSensorSetter\(/);
  assert.match(teardownPatch, /@Synchronized fun safeInvoke\(/);
  assert.match(teardownPatch, /reanimatedSensorContainer\.unregisterAll\(\)/);
  assert.match(teardownPatch, /keyboardAnimationManager\.unsubscribeAll\(\)/);

  // 3. AndroidKeyboardInsetHost short-circuits null when inactive and quantizes glide steps.
  const keyboardHost = readSource('src/ui/components/AndroidKeyboardInsetHost.tsx');
  assert.match(keyboardHost, /const ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP = 8;/);
  assert.match(keyboardHost, /if \(chartFooterLotTranslateMode\.value !== 1\) \{\s*return null;\s*\}/);
  assert.match(
    keyboardHost,
    /Math\.round\(rawKeyboardHeight \/ ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP\) \*\s*ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP/,
  );

  // 4. ChartScreen stabilizes trade-sheet focus state via ref so input focus changes do not
  //    churn `chartTradeSheetDragGesture` Reanimated worklets, and never uses executeOnUIRuntimeSync.
  const chartScreen = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartScreen, /const chartTradeSheetFocusStateRef = useRef\(/);
  assert.doesNotMatch(chartScreen, /\bexecuteOnUIRuntimeSync\b/);
  assert.match(chartScreen, /androidLayerType="none"/);
});

// =============================================================================
// 5. iOS Build #44 Native SIGPIPE Loader + OTA Modal / Recovery Hardening
// =============================================================================

test('iOS Build #44 native SIGPIPE guards and OTA Modal / Safe Recovery touch & safe-area contracts remain intact', () => {
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  // +load installs signal(SIGPIPE, SIG_IGN) and Sentry swizzle guard.
  const loadStart = bridgePlugin.indexOf("'+ (void)load {',");
  const loadEnd = bridgePlugin.indexOf("'+ (NSString *)bridgeDataDir {',", loadStart);
  assert.ok(loadStart > 0 && loadEnd > loadStart);
  const loadBlock = bridgePlugin.slice(loadStart, loadEnd);
  assert.match(loadBlock, /signal\(SIGPIPE, SIG_IGN\);/);
  assert.match(loadBlock, /\[self installSentrySigpipeGuard\];/);
  assert.match(loadBlock, /UIApplicationWillEnterForegroundNotification[\s\S]{0,180}\[self handleForegroundResume\];/);
  assert.match(loadBlock, /UISceneDidActivateNotification[\s\S]{0,200}signal\(SIGPIPE, SIG_IGN\);/);
  assert.match(bridgePlugin, /\+ \(void\)handleForegroundResume \{',\s*'  signal\(SIGPIPE, SIG_IGN\);/);
  assert.match(bridgePlugin, /\+ \(void\)installSentrySigpipeGuard \{/);

  // OtaUpdateModal: OVERLAY_MODAL_PROPS, useSafeAreaInsets(), zero-delay Pressable with anti-brick isolation.
  const otaModal = readSource('src/ui/components/OtaUpdateModal.tsx');
  assert.match(otaModal, /import \{ OVERLAY_MODAL_PROPS \} from '\.\.\/overlayModalProps';/);
  assert.match(otaModal, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(otaModal, /useSafeAreaInsets\(\)/);
  assert.match(otaModal, /unstable_pressDelay=\{0\}/);
  assert.match(otaModal, /pressRetentionOffset=\{OTA_PRESS_RETENTION_OFFSET\}/);

  // OtaSafeRecoveryScreen: crash-safe dynamic safe-area insets (never throws outside SafeAreaProvider)
  // + zero-delay Pressable CTAs + preserved anti-brick bunker isolation.
  const otaRecovery = readSource('src/ui/components/OtaSafeRecoveryScreen.tsx');
  assert.match(otaRecovery, /function useRecoverySafeAreaInsets\(\)/);
  assert.match(otaRecovery, /initialWindowMetrics/);
  assert.match(otaRecovery, /paddingTop: insets\.top/);
  assert.match(otaRecovery, /paddingBottom: insets\.bottom/);
  assert.match(otaRecovery, /unstable_pressDelay=\{0\}/);
  assert.match(otaRecovery, /pressRetentionOffset=\{RECOVERY_PRESS_RETENTION_OFFSET\}/);

  // Zero hardcoded device models or OS build numbers across all edited files.
  for (const relPath of [
    'src/api/ws/orrnnDemoPublicMarketSocket.ts',
    'src/api/ws/publicMarketSocketCore.ts',
    'app/_layout.tsx',
    'src/ui/components/OtaUpdateModal.tsx',
    'src/ui/components/OtaSafeRecoveryScreen.tsx',
    'src/features/chart/ChartScreen.native.tsx',
  ]) {
    const src = readSource(relPath);
    assert.doesNotMatch(
      src,
      /moto\s*g54|MT6855|iPhone\s*15\s*Pro|iPhone\s*11|iPhone\s*XR|iPhone\s*8|D83AP|D431AP|N841AP|D211AP|26\.2\.1|26\.5\.2|26\.6/i,
      `${relPath} must never hardcode specific device models or OS builds`,
    );
  }
});

// =============================================================================
// 6. Android 14 Go ANR (#7906304135) — Large Heap + Low-Memory Prewarm & List Throttling
// =============================================================================

test('Android 14 Go ANR (#7906304135): largeHeap enabled, RetainedRoutePrewarm subscribes to memory conservation, and primary Android FlatLists throttle under conserveMemory', () => {
  // 1. Both the Expo config plugin and generated AndroidManifest enable android:largeHeap="true".
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /mainApplication\.\$\['android:largeHeap'\]\s*=\s*'true';/);

  const manifest = readSource('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /<application\b[^>]*\bandroid:largeHeap="true"/);

  // 2. RetainedRoutePrewarm subscribes reactively to device memory conservation and gates prewarmAllowed.
  const prewarm = readSource('src/ui/components/RetainedRoutePrewarm.tsx');
  assert.match(prewarm, /subscribeDeviceMemoryConservation/);
  assert.match(prewarm, /useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(prewarm, /const prewarmAllowed = allowed && firstPaintComplete && !conserveMemory;/);

  // 3. QuotesScreen, TradeScreen, and HistoryScreen all subscribe to memory conservation and
  //    throttle Android FlatList batching when `androidLowMemoryListThrottling` is active.
  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(quotes, /const conserveMemory = useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(quotes, /const androidLowMemoryListThrottling = Platform\.OS === 'android' && conserveMemory;/);
  assert.match(quotes, /maxToRenderPerBatch=\{Platform\.OS === 'ios' \? 6 : \(androidLowMemoryListThrottling \? 4 : 8\)\}/);
  assert.match(quotes, /updateCellsBatchingPeriod=\{androidLowMemoryListThrottling \? 50 : 16\}/);
  assert.match(quotes, /windowSize=\{androidLowMemoryListThrottling \? 3 : 5\}/);

  const trade = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(trade, /const conserveMemory = React\.useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(trade, /const androidLowMemoryListThrottling = Platform\.OS === 'android' && conserveMemory;/);
  assert.match(trade, /maxToRenderPerBatch=\{\s*androidLowMemoryListThrottling\s*\?\s*Math\.min\(TRADE_POSITION_RENDER_BATCH_SIZE,\s*4\)\s*:\s*TRADE_POSITION_RENDER_BATCH_SIZE\s*\}/);
  assert.match(trade, /updateCellsBatchingPeriod=\{androidLowMemoryListThrottling \? 50 : 16\}/);

  const history = readSource('src/features/history/HistoryScreen.tsx');
  assert.match(history, /const conserveMemory = useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(history, /const androidLowMemoryListThrottling = Platform\.OS === 'android' && conserveMemory;/);
  assert.match(history, /maxToRenderPerBatch=\{Platform\.OS === 'ios' \? 6 : \(androidLowMemoryListThrottling \? 4 : 8\)\}/);
  assert.match(history, /updateCellsBatchingPeriod=\{Platform\.OS === 'ios' \? 32 : \(androidLowMemoryListThrottling \? 50 : 16\)\}/);
});

// =============================================================================
// 7. Duplicate Sibling Key Guard (`ChartScreen.native.tsx`)
// =============================================================================

test('ChartScreen.native.tsx gives ChartLiveQuoteHeadlessBridge a distinct live-quote key from sibling ChartTradeOverlayLiveBridge', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

  assert.match(
    chartSource,
    /<ChartLiveQuoteHeadlessBridge\s+key=\{\`live-quote:\$\{chartTradeDisplayQuoteScopeKey\}\`\}/,
  );
  assert.match(
    chartSource,
    /<ChartTradeOverlayLiveBridge\s+key=\{chartTradeDisplayQuoteScopeKey\}/,
  );

  // AST check confirming both sibling components exist and their key expressions differ.
  const sf = ts.createSourceFile('ChartScreen.native.tsx', chartSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let headlessKey: string | null = null;
  let overlayKey: string | null = null;

  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node)) {
      const name = node.tagName.getText(sf);
      if (name === 'ChartLiveQuoteHeadlessBridge' || name === 'ChartTradeOverlayLiveBridge') {
        for (const prop of node.attributes.properties) {
          if (ts.isJsxAttribute(prop) && prop.name.getText(sf) === 'key' && prop.initializer) {
            const text = prop.initializer.getText(sf);
            if (name === 'ChartLiveQuoteHeadlessBridge') headlessKey = text;
            else overlayKey = text;
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);

  assert.ok(headlessKey && overlayKey, 'Both ChartLiveQuoteHeadlessBridge and ChartTradeOverlayLiveBridge must carry explicit keys');
  assert.notEqual(headlessKey, overlayKey, 'Sibling bridge components must never share the same React key');
});

// =============================================================================
// 8. Expo Go `expo-notifications` Guard (`pushNativeAdapter.ts` & `alertActionDispatch.ts`)
// =============================================================================

test('Expo Go guard: pushNativeAdapter and alertActionDispatch return null before requiring expo-notifications under storeClient/expo', () => {
  // 1. Direct runtime unit verification of `isRunningInExpoGo`.
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'storeClient' }), true);
  assert.equal(isRunningInExpoGo({ appOwnership: 'expo' }), true);
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'bare', appOwnership: null }), false);
  assert.equal(isRunningInExpoGo({ executionEnvironment: 'standalone', appOwnership: 'standalone' }), false);
  assert.equal(isRunningInExpoGo(null), false);
  assert.equal(isRunningInExpoGo(undefined), false);

  // 2. Runtime VM proof for `pushNativeAdapter.ts`: `require('expo-notifications')` is NEVER invoked in Expo Go.
  const pushAdapterSource = readSource('src/services/pushNativeAdapter.ts');
  const pushTranspiled = ts.transpileModule(pushAdapterSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  for (const expoGoConstants of [
    { executionEnvironment: 'storeClient' },
    { appOwnership: 'expo' },
  ]) {
    let requiredNotifications = false;
    const modExports: Record<string, unknown> = {};
    const modObj = { exports: modExports };
    runInNewContext(pushTranspiled, {
      exports: modExports,
      module: modObj,
      require: (specifier: string) => {
        if (specifier === 'expo-constants') return { default: expoGoConstants };
        if (specifier === 'expo-notifications') {
          requiredNotifications = true;
          throw new Error('Must NOT require expo-notifications in Expo Go');
        }
        if (specifier === 'expo-modules-core') {
          return { requireOptionalNativeModule: () => ({}) };
        }
        if (specifier === './pushRegistration') {
          return {
            getPushTokenAdapter: () => ({ id: 'unavailable' }),
            registerPushDevice: async () => ({ status: 'skipped', deviceId: '' }),
            registerPushTokenAdapter: () => undefined,
          };
        }
        return {};
      },
    });
    const createAdapter = (modObj.exports as { createExpoPushTokenAdapter: () => unknown }).createExpoPushTokenAdapter;
    assert.equal(createAdapter(), null, 'createExpoPushTokenAdapter must return null in Expo Go');
    assert.equal(requiredNotifications, false, 'pushNativeAdapter must never require expo-notifications in Expo Go');
  }

  // 3. Runtime VM proof for `alertActionDispatch.ts`: `require('expo-notifications')` is NEVER invoked in Expo Go.
  const alertDispatchSource = readSource('src/features/chart/PriceAlertsScreen/alertActionDispatch.ts');
  const alertTranspiled = ts.transpileModule(alertDispatchSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  for (const expoGoConstants of [
    { executionEnvironment: 'storeClient' },
    { appOwnership: 'expo' },
  ]) {
    let requiredNotifications = false;
    const modExports: Record<string, unknown> = {};
    const modObj = { exports: modExports };
    runInNewContext(alertTranspiled, {
      exports: modExports,
      module: modObj,
      require: (specifier: string) => {
        if (specifier === 'expo-constants') return { default: expoGoConstants };
        if (specifier === 'expo-notifications') {
          requiredNotifications = true;
          throw new Error('Must NOT require expo-notifications in Expo Go');
        }
        if (specifier === 'expo-modules-core') {
          return { requireOptionalNativeModule: () => ({}) };
        }
        if (specifier === '../../../utils/backendPrice') {
          return { formatBackendPrice: (v: number) => String(v) };
        }
        if (specifier === '../../../utils/brokerTime') {
          return { formatBrokerTime: (v: number) => String(v) };
        }
        return {};
      },
    });
    const scheduleLocal = (modObj.exports as {
      scheduleLocalAlertNotification: (alert: Record<string, unknown>) => void;
    }).scheduleLocalAlertNotification;
    scheduleLocal({
      id: 1,
      symbol: 'EURUSD',
      condition: 'above',
      price: 1.1,
      message: '',
      source: 'bid',
      action: 'notification',
      sound: 'alert',
      iterationCount: 0,
    });
    assert.equal(requiredNotifications, false, 'alertActionDispatch must never require expo-notifications in Expo Go');
  }

  // 4. Source ordering contract: Expo Go checks precede `require('expo-notifications')` in both files.
  const pushGuardIdx = pushAdapterSource.indexOf('if (defaultIsExpoGo())');
  const pushRequireIdx = pushAdapterSource.indexOf("require('expo-notifications')");
  assert.ok(pushGuardIdx > 0 && pushRequireIdx > pushGuardIdx);

  const alertGuardIdx = alertDispatchSource.indexOf("constantsRoot?.executionEnvironment === 'storeClient'");
  const alertRequireIdx = alertDispatchSource.indexOf("require('expo-notifications')");
  assert.ok(alertGuardIdx > 0 && alertRequireIdx > alertGuardIdx);
});

// =============================================================================
// 9. Node 24 Metro `ERR_INVALID_STATE` WebStream Close-Race Guard
// =============================================================================

test('Node 24 Metro ERR_INVALID_STATE guard: patcher, live @expo/cli errors.js, and start-dev-client-usb drainResponseBody guard undici close races', () => {
  // 1. Postinstall patcher contains the idempotent Node 24 WebStream ERR_INVALID_STATE patch.
  const patcher = readSource('scripts/patch-react-native-dev-middleware.js');
  assert.match(patcher, /error\.code === 'ERR_INVALID_STATE'/);
  assert.match(patcher, /ReadableStream\|Controller is already closed/);
  assert.match(patcher, /webstreams\\\\\/readablestream\|deps\\\\\/undici/);

  // 2. Live node_modules/@expo/cli/build/src/utils/errors.js has the guard applied before `throw error;`.
  const expoCliErrors = readSource('node_modules/@expo/cli/build/src/utils/errors.js');
  const handlerStart = expoCliErrors.indexOf('function handleTooManyOpenFileErrors(error)');
  const guardIdx = expoCliErrors.indexOf("error.code === 'ERR_INVALID_STATE'", handlerStart);
  const throwIdx = expoCliErrors.indexOf('throw error;', handlerStart);
  assert.ok(
    handlerStart > 0 && guardIdx > handlerStart && throwIdx > guardIdx,
    'Live @expo/cli errors.js must swallow transient Node 24 WebStream ERR_INVALID_STATE before rethrowing',
  );
  assert.match(expoCliErrors, /\/ReadableStream\|Controller is already closed\/i\.test\(error\.message\)/);
  assert.match(expoCliErrors, /\/webstreams\\\/readablestream\|deps\\\/undici\/i\.test\(error\.stack\)/);

  // 3. scripts/android/start-dev-client-usb.js safely drains response bodies and ignores Node 24 undici ERR_INVALID_STATE.
  const usbLauncher = readSource('scripts/android/start-dev-client-usb.js');
  assert.match(usbLauncher, /const drainResponseBody = async \(response\) => \{/);
  assert.match(usbLauncher, /if \(typeof body\.cancel === 'function' && !body\.locked\)/);
  assert.match(usbLauncher, /if \(err\?\.code !== 'ERR_INVALID_STATE'\) \{\s*throw err;\s*\}/);
});
