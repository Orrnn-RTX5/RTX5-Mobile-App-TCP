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
import { create as createZustand } from 'zustand';
import { persist as persistZustand } from 'zustand/middleware';

import {
  BIN_ACTION_PLACE_MARKET,
  BIN_SIDE_BUY,
  executeBinaryOrderFast,
  isBinaryOrderLifecycleSuspended,
  prewarmBinaryOrderFastLane,
  resetBinaryOrderFastLaneSocket,
} from '../../src/api/binaryTcpOrderClient';
import { PublicMarketSocketService } from '../../src/api/ws/publicMarketSocketCore';
import * as accountTypeDomain from '../../src/domain/accountType';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  clearActiveBrokerSession,
} from '../../src/state/activeBrokerSession';
import {
  getPublicBrokerContext,
  setPublicBrokerContext,
} from '../../src/state/publicBrokerContext';
import { createSavedAccountCredentialQueue } from '../../src/state/savedAccountCredentialQueue';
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
  const originalFetch = globalThis.fetch;
  const openedSockets: FakeWebSocket[] = [];

  class TrackingWebSocket extends FakeWebSocket {
    constructor(url: string) {
      super(url);
      openedSockets.push(this);
    }
  }

  globalThis.WebSocket = TrackingWebSocket as unknown as typeof WebSocket;
  globalThis.fetch = (async () => {
    throw new Error('fetch disabled in unit test');
  }) as unknown as typeof fetch;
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
    globalThis.fetch = originalFetch;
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
// 6. Low-Memory ANR & Jetsam Guard (#7906304135 / #7907380361) — Large Heap + Cross-Platform List Throttling
// =============================================================================

test('Low-memory ANR & Jetsam guard (#7906304135): largeHeap enabled, RetainedRoutePrewarm gates on high-RAM/conservation, and primary FlatLists throttle cross-platform under lowMemoryListThrottling', () => {
  // 1. Both the Expo config plugin and generated AndroidManifest enable android:largeHeap="true".
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /mainApplication\.\$\['android:largeHeap'\]\s*=\s*'true';/);

  const manifest = readSource('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /<application\b[^>]*\bandroid:largeHeap="true"/);

  // 2. RetainedRoutePrewarm subscribes reactively to device memory conservation & confirmed high RAM.
  const prewarm = readSource('src/ui/components/RetainedRoutePrewarm.tsx');
  assert.match(prewarm, /subscribeDeviceMemoryConservation/);
  assert.match(prewarm, /useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*hasConfirmedHighRamDevice,\s*hasConfirmedHighRamDevice,?\s*\)/);
  assert.match(prewarm, /useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(prewarm, /const allowed = startupAllowed && highRamConfirmed;/);
  assert.match(prewarm, /const prewarmAllowed = allowed && firstPaintComplete && !conserveMemory;/);

  // 3. QuotesScreen, TradeScreen, and HistoryScreen all subscribe to memory conservation and
  //    throttle FlatList batching/windows cross-platform (Android Go AND low-RAM iOS) via `lowMemoryListThrottling = conserveMemory`.
  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(quotes, /const conserveMemory = useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(quotes, /const lowMemoryListThrottling = conserveMemory;/);
  assert.match(quotes, /maxToRenderPerBatch=\{lowMemoryListThrottling \? 4 : \(Platform\.OS === 'ios' \? 6 : 8\)\}/);
  assert.match(quotes, /updateCellsBatchingPeriod=\{lowMemoryListThrottling \? 50 : 16\}/);
  assert.match(quotes, /windowSize=\{lowMemoryListThrottling \? \(isScreenFocused \? 3 : 1\) : 5\}/);

  const trade = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(trade, /const conserveMemory = React\.useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(trade, /const lowMemoryListThrottling = conserveMemory;/);
  assert.match(trade, /maxToRenderPerBatch=\{\s*lowMemoryListThrottling\s*\?\s*Math\.min\(TRADE_POSITION_RENDER_BATCH_SIZE,\s*4\)\s*:\s*TRADE_POSITION_RENDER_BATCH_SIZE\s*\}/);
  assert.match(trade, /windowSize=\{lowMemoryListThrottling \? \(isScreenFocused \? 3 : 1\) : 5\}/);
  assert.match(trade, /windowSize=\{\s*lowMemoryListThrottling\s*\?\s*\(isScreenFocused \? 3 : 1\)\s*:\s*\(Platform\.OS === 'android' \? 3 : 5\)\s*\}/);
  assert.match(trade, /updateCellsBatchingPeriod=\{lowMemoryListThrottling \? 50 : 16\}/);

  const history = readSource('src/features/history/HistoryScreen.tsx');
  assert.match(history, /const conserveMemory = useSyncExternalStore\(\s*subscribeDeviceMemoryConservation,\s*shouldConserveDeviceMemory,\s*shouldConserveDeviceMemory,?\s*\)/);
  assert.match(history, /const lowMemoryListThrottling = conserveMemory;/);
  assert.match(history, /maxToRenderPerBatch=\{lowMemoryListThrottling \? 4 : \(Platform\.OS === 'ios' \? 6 : 8\)\}/);
  assert.match(history, /updateCellsBatchingPeriod=\{lowMemoryListThrottling \? 50 : \(Platform\.OS === 'ios' \? 32 : 16\)\}/);
  assert.match(history, /const effectiveListWindowSize = lowMemoryListThrottling\s*\?\s*\(isScreenFocused \? 3 : 1\)\s*:\s*listWindowSize;/);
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

// =============================================================================
// 10. Sentry #7907380361 — iOS Build #43 OTA SIGPIPE Shield (`src/services/sentry.ts`)
// =============================================================================

function loadSentryModuleInNode() {
  const source = readSource('src/services/sentry.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const modExports: Record<string, unknown> = {};
  const modObj = { exports: modExports };
  runInNewContext(transpiled, {
    __DEV__: false,
    exports: modExports,
    module: modObj,
    process: {
      env: {
        EXPO_PUBLIC_SENTRY_DSN: 'https://example@o1.ingest.sentry.io/1',
        EXPO_PUBLIC_APP_ENV: 'production',
      },
    },
    require: (specifier: string) => {
      switch (specifier) {
        case 'expo-constants':
          return {
            __esModule: true,
            default: {
              expoConfig: {
                extra: {
                  sentryDsn: 'https://example@o1.ingest.sentry.io/1',
                  appEnv: 'production',
                },
              },
            },
          };
        case 'react-native':
          return {
            Dimensions: { get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }) },
            NativeModules: {},
            Platform: { OS: 'ios', Version: '18.0', constants: {} },
          };
        case '@sentry/react-native':
          return {
            init: () => undefined,
            setTag: () => undefined,
            setContext: () => undefined,
            wrap: <T,>(component: T) => component,
            withScope: (fn: (s: { setContext: () => void }) => void) =>
              fn({ setContext: () => undefined }),
            captureException: () => undefined,
          };
        case '../config/appDisplayVersion':
          return { APP_DISPLAY_VERSION: '1.11.18' };
        case '../utils/devicePerformanceTier':
          return {
            getMemoryBudgetScale: () => 1,
            isLowEndDeviceTier: () => false,
            shouldConserveDeviceMemory: () => false,
            subscribeDeviceMemoryConservation: () => () => undefined,
          };
        case '../utils/securityRedaction':
          return {
            redactDiagnosticValue: <T,>(v: T) => v,
            redactSensitiveString: (v: string) => v,
          };
        default:
          throw new Error(`Unexpected require in sentry VM test: ${specifier}`);
      }
    },
  });

  return modObj.exports as {
    MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD: number;
    resolveEnableNativeCrashHandling: (options?: {
      platform?: string;
      hasNativeSigpipeGuard?: boolean;
      nativeBuildVersion?: string | number | null;
    }) => boolean;
  };
}

test('Sentry #7907380361: iOS Build #43 OTA SIGPIPE shield disables legacy native crash handler while preserving native contexts, dynamic breadcrumbs, and zero model hardcoding', () => {
  const {
    MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD,
    resolveEnableNativeCrashHandling,
  } = loadSentryModuleInNode();

  assert.equal(MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD, 44);

  // Runtime matrix verification across platforms, build versions, and capability flags.
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'android', nativeBuildVersion: '43', hasNativeSigpipeGuard: false }),
    true,
    'Android must keep native crash handling enabled',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'web', nativeBuildVersion: null, hasNativeSigpipeGuard: false }),
    true,
    'Web must keep native crash handling flag true',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'ios', nativeBuildVersion: '43', hasNativeSigpipeGuard: false }),
    false,
    'iOS Build #43 without native SIGPIPE guard must disable native crash handler over OTA',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'ios', nativeBuildVersion: '44', hasNativeSigpipeGuard: false }),
    true,
    'iOS Build #44+ must re-enable native crash handling',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'ios', nativeBuildVersion: '1', hasNativeSigpipeGuard: true }),
    true,
    'iOS dev/custom build advertising Rtx5BridgeCapabilities.sigpipeGuard must enable native crash handling',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'ios', nativeBuildVersion: '1', hasNativeSigpipeGuard: false }),
    false,
    'iOS Build #1 without native SIGPIPE guard must fail closed',
  );
  assert.equal(
    resolveEnableNativeCrashHandling({ platform: 'ios', nativeBuildVersion: null, hasNativeSigpipeGuard: false }),
    false,
    'iOS with unknown/null nativeBuildVersion and no guard capability must fail closed',
  );

  // Source contracts for src/services/sentry.ts.
  const sentrySource = readSource('src/services/sentry.ts');
  assert.match(sentrySource, /enableNative:\s*true,/);
  assert.match(sentrySource, /enableNativeCrashHandling:\s*nativeCrashHandlingEnabled,/);
  assert.match(
    sentrySource,
    /Sentry\.setTag\(\s*'native_crash_handler',\s*nativeCrashHandlingEnabled \? 'on' : 'off_legacy_ios_sigpipe',?\s*\)/,
  );
  assert.match(sentrySource, /subscribeDeviceMemoryConservation\(/);
  assert.match(sentrySource, /getMemoryBudgetScale\(\)/);
  assert.match(sentrySource, /Math\.max\(20,\s*Math\.round\(50 \* scale\)\)/);
  assert.match(sentrySource, /maxBreadcrumbs,/);

  // Zero hardcoded device model names or OS versions in sentry.ts.
  assert.doesNotMatch(
    sentrySource,
    /moto\s*g54|MT6855|iPhone\s*15\s*Pro|iPhone\s*11|iPhone\s*XR|iPhone\s*8|iPhone12,1|D83AP|D431AP|N841AP|D211AP|26\.2\.1|26\.5\.2|26\.6/i,
    'src/services/sentry.ts must never hardcode device model names or OS versions',
  );
});

// =============================================================================
// 11. Build #44 Native SIGPIPE Swizzles + Capabilities + iOS Audio + Go SO_NOSIGPIPE
// =============================================================================

test('Build #44 native hardening: Swift/ObjC Sentry swizzles guard SIGPIPE before & after gOrig, Rtx5BridgeCapabilities & Rtx5DeviceAudio are exported and force-linked, and Go crypto_tunnel.go copies are byte-identical with setConnNoSigPipe', () => {
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');

  // 1. Swift _TtC6Sentry9SentrySDK and pure-ObjC SentrySDKInternal (+startWithOptions: & +installIntegrations) swizzles.
  assert.match(bridgePlugin, /NSClassFromString\(@"_TtC6Sentry9SentrySDK"\)/);
  assert.match(bridgePlugin, /NSClassFromString\(@"SentrySDKInternal"\)/);
  assert.match(bridgePlugin, /NSSelectorFromString\(@"installIntegrations"\)/);
  assert.match(bridgePlugin, /SEL internalStartSel = @selector\(startWithOptions:\);/);

  // Helper confirms rtx5ReassertSigpipeOnMainIfNeeded calls rtx5IgnoreSigpipe() synchronously.
  const reassertStart = bridgePlugin.indexOf('static void rtx5ReassertSigpipeOnMainIfNeeded(void)');
  const reassertEnd = bridgePlugin.indexOf('static nw_path_monitor_t', reassertStart);
  assert.ok(reassertStart > 0 && reassertEnd > reassertStart);
  assert.match(bridgePlugin.slice(reassertStart, reassertEnd), /rtx5IgnoreSigpipe\(\);/);

  // Every swizzled Sentry block must call rtx5IgnoreSigpipe() BEFORE gOrig... and re-assert AFTER gOrig...
  const swizzleSectionStart = bridgePlugin.indexOf('+ (void)installSentrySigpipeGuard {');
  const swizzleSectionEnd = bridgePlugin.indexOf('+ (int)interfaceTypeMaskForPath:', swizzleSectionStart);
  assert.ok(swizzleSectionStart > 0 && swizzleSectionEnd > swizzleSectionStart);
  const swizzleSection = bridgePlugin.slice(swizzleSectionStart, swizzleSectionEnd);
  const blockMatches = Array.from(
    swizzleSection.matchAll(/imp_implementationWithBlock\([\s\S]*?method_setImplementation\(/g),
  );
  assert.ok(blockMatches.length >= 10, `Expected at least 10 swizzled Sentry blocks, got ${blockMatches.length}`);
  for (const [block] of blockMatches) {
    const beforeIdx = block.indexOf('rtx5IgnoreSigpipe();');
    const origIdx = block.search(/gOrig[A-Za-z0-9_]+\(/);
    const afterReassertIdx = block.indexOf('rtx5ReassertSigpipeOnMainIfNeeded();', origIdx);
    const afterIgnoreIdx = block.indexOf('rtx5IgnoreSigpipe();', origIdx);
    assert.ok(
      beforeIdx >= 0 && origIdx > beforeIdx,
      `Swizzled block must call rtx5IgnoreSigpipe() BEFORE invoking gOrig*: ${block.slice(0, 140)}`,
    );
    assert.ok(
      afterReassertIdx > origIdx || afterIgnoreIdx > origIdx,
      `Swizzled block must re-assert rtx5IgnoreSigpipe() AFTER invoking gOrig*: ${block.slice(0, 140)}`,
    );
  }

  // 2. Rtx5BridgeCapabilities exports sigpipeGuard, backgroundSuspend, and physicalMemoryBytes.
  const capsStart = bridgePlugin.indexOf('@implementation Rtx5BridgeCapabilities');
  const capsEnd = bridgePlugin.indexOf('@end', capsStart);
  assert.ok(capsStart > 0 && capsEnd > capsStart);
  const capsBlock = bridgePlugin.slice(capsStart, capsEnd);
  assert.match(capsBlock, /RCT_EXPORT_MODULE\(\);/);
  assert.match(capsBlock, /@"sigpipeGuard":\s*@YES/);
  assert.match(capsBlock, /@"backgroundSuspend":\s*@YES/);
  assert.match(capsBlock, /@"physicalMemoryBytes":\s*@\(\(double\)\[NSProcessInfo processInfo\]\.physicalMemory\)/);

  // 3. iOS Rtx5DeviceAudio exports playTradeSound:.
  const audioStart = bridgePlugin.indexOf('@implementation Rtx5DeviceAudio');
  const audioEnd = bridgePlugin.indexOf('@end', audioStart);
  assert.ok(audioStart > 0 && audioEnd > audioStart);
  const audioBlock = bridgePlugin.slice(audioStart, audioEnd);
  assert.match(audioBlock, /RCT_EXPORT_MODULE\(\);/);
  assert.match(audioBlock, /RCT_EXPORT_METHOD\(playTradeSound:\(nullable NSString \*\)kind\)/);

  // 4. Podspec OTHER_LDFLAGS force-links both Rtx5BridgeCapabilities and Rtx5DeviceAudio ObjC classes.
  const podspecStart = bridgePlugin.indexOf('const podspecContent = [');
  const podspecEnd = bridgePlugin.indexOf('].join', podspecStart);
  assert.ok(podspecStart > 0 && podspecEnd > podspecStart);
  const podspecBlock = bridgePlugin.slice(podspecStart, podspecEnd);
  assert.match(podspecBlock, /OTHER_LDFLAGS/);
  assert.match(podspecBlock, /-Wl,-u,_OBJC_CLASS_\$_Rtx5BridgeCapabilities/);
  assert.match(podspecBlock, /-Wl,-u,_OBJC_CLASS_\$_Rtx5DeviceAudio/);

  // 5. Both Go crypto_tunnel.go copies call setConnNoSigPipe(c) inside configureTCPSocket and are byte-identical.
  const pkgTunnelRaw = readFileSync(
    resolve(process.cwd(), 'native/rtx5-mobile-bridge/pkg/rtx5-tcp-protocol/crypto_tunnel.go'),
  );
  const vendorTunnelRaw = readFileSync(
    resolve(process.cwd(), 'native/rtx5-mobile-bridge/desktop-clients/vendor/rtx5-tcp-protocol/crypto_tunnel.go'),
  );
  assert.equal(
    Buffer.compare(pkgTunnelRaw, vendorTunnelRaw),
    0,
    'pkg/rtx5-tcp-protocol/crypto_tunnel.go and vendor/rtx5-tcp-protocol/crypto_tunnel.go must be byte-identical',
  );
  const pkgTunnelText = pkgTunnelRaw.toString('utf8');
  assert.match(pkgTunnelText, /func configureTCPSocket\(c net\.Conn\)\s*\{\s*setConnNoSigPipe\(c\)/);
});

// =============================================================================
// 12. iOS 4 GB RAM & Part-by-Part Memory / Runtime Optimization Contracts
// =============================================================================

test('iOS 4 GB RAM & part-by-part optimization contracts: sync RAM capability, LazyTabGate tabs, AppProviders GC/sweep, iOS Chart canvas collapse, monomorphic hot quotes, and foreground-gated intervals', () => {
  // 1. devicePerformanceTier.ts reads Rtx5BridgeCapabilities.physicalMemoryBytes synchronously and exports hasConfirmedHighRamDevice().
  const tierSource = readSource('src/utils/devicePerformanceTier.ts');
  assert.match(tierSource, /function trySeedObservedIosTotalRamSync\(/);
  assert.match(tierSource, /rn\?\.NativeModules\?\.Rtx5BridgeCapabilities\?\.physicalMemoryBytes/);
  assert.match(tierSource, /export function hasConfirmedHighRamDevice\(\): boolean/);

  // 2. app/(tabs)/{chart,trade,history,settings}.tsx wrap screens in LazyTabGate.
  for (const tabFile of [
    'app/(tabs)/chart.tsx',
    'app/(tabs)/trade.tsx',
    'app/(tabs)/history.tsx',
    'app/(tabs)/settings.tsx',
  ]) {
    const tabSource = readSource(tabFile);
    assert.match(
      tabSource,
      /import \{ LazyTabGate \} from '\.\.\/\.\.\/src\/ui\/components\/RetainedRoutePrewarm'/,
      `${tabFile} must import LazyTabGate`,
    );
    assert.match(
      tabSource,
      /<LazyTabGate\b[^>]*>[\s\S]*?<\/LazyTabGate>/,
      `${tabFile} must wrap its screen in LazyTabGate`,
    );
  }

  // 3. AppProviders.tsx covers heavy query heads, scales gcTime via getMemoryBudgetScale(),
  //    and does NOT skip dataUpdatedAt === 0 inactive heavy queries.
  const providersSource = readSource('src/state/providers/AppProviders.tsx');
  const heavyStart = providersSource.indexOf('const isHeavyMemoryQueryHead =');
  const heavyEnd = providersSource.indexOf(';', heavyStart);
  assert.ok(heavyStart > 0 && heavyEnd > heavyStart);
  const heavyBlock = providersSource.slice(heavyStart, heavyEnd);
  for (const head of ['market-status', 'accountDetail', 'brokerConfig', 'brokerServers', 'calc']) {
    assert.ok(
      heavyBlock.includes(`head === '${head}'`),
      `isHeavyMemoryQueryHead must include '${head}'`,
    );
  }
  assert.match(
    providersSource,
    /export function computeDynamicQueryGcTime[\s\S]*?baseMs \* getMemoryBudgetScale\(\) \* warningMultiplier/,
  );
  assert.match(providersSource, /gcTime:\s*computeDynamicQueryGcTime\(afterMemoryWarning\)/);
  assert.match(
    providersSource,
    /query\.state\.dataUpdatedAt === 0 \|\| query\.state\.dataUpdatedAt < staleCutoffMs/,
  );
  assert.match(
    providersSource,
    /const isUnstampedHydrated = query\.state\.dataUpdatedAt <= 0;[\s\S]*?isHeavyMemoryQueryHead\(head\) &&\s*\(isUnstampedHydrated \|\| query\.state\.dataUpdatedAt < staleCutoffMs\)/,
  );
  assert.doesNotMatch(
    providersSource,
    /query\.state\.dataUpdatedAt > 0 &&\s*query\.state\.dataUpdatedAt < staleCutoffMs/,
    'AppProviders must NOT skip dataUpdatedAt === 0 inactive heavy queries',
  );

  // 4. ChartWebViewHtml.ts collapses hidden chart canvases on BOTH Android and iOS (no !isAndroidWebView skip) and stays 100% ASCII.
  const chartHtmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  const collapseStart = chartHtmlSource.indexOf('function collapseHiddenAndroidChartCanvases()');
  const collapseEnd = chartHtmlSource.indexOf('function restoreHiddenAndroidChartCanvases()', collapseStart);
  assert.ok(collapseStart > 0 && collapseEnd > collapseStart);
  const collapseBody = chartHtmlSource.slice(collapseStart, collapseEnd);
  assert.doesNotMatch(
    collapseBody,
    /if\s*\(\s*!isAndroidWebView/,
    'collapseHiddenAndroidChartCanvases must run on iOS as well as Android (no !isAndroidWebView skip)',
  );
  assert.match(collapseBody, /chart\.resize\(1,\s*1\)/);
  assert.equal(/[^\x00-\x7F]/.test(chartHtmlSource), false, 'ChartWebViewHtml.ts must remain 100% pure ASCII');

  // 5. Hot quote objects in flushPipeline.ts and tradingState.ts avoid hidden-class `delete` deoptimizations.
  for (const hotQuotePath of [
    'src/api/ws/quotesSocket/flushPipeline.ts',
    'src/state/tradingState.ts',
  ]) {
    const hotSrc = readSource(hotQuotePath);
    assert.doesNotMatch(
      hotSrc,
      /\bdelete\s+(?:updated|merged)\./,
      `${hotQuotePath} must not use delete updated.* / delete merged.* on hot quote objects`,
    );
  }

  // 6. PendingOrderScreen.tsx and DemoAccountScreen.tsx guard live timers/intervals with useAppForeground().
  const pendingOrderSource = readSource('src/features/trade/PendingOrderScreen.tsx');
  assert.match(pendingOrderSource, /import \{ useAppForeground \} from '\.\.\/\.\.\/hooks\/useAppForeground';/);
  assert.match(pendingOrderSource, /const appForeground = useAppForeground\(\);/);
  assert.match(pendingOrderSource, /enabled=\{focused && scopeCurrent && appForeground\}/);
  assert.match(pendingOrderSource, /if \(phase === 'suspend'\) \{\s*stopVolumeHold\(\);\s*\}/);

  const demoAccountSource = readSource('src/features/auth/DemoAccountScreen.tsx');
  assert.match(demoAccountSource, /import \{ useAppForeground \} from '\.\.\/\.\.\/hooks\/useAppForeground';/);
  assert.match(demoAccountSource, /const appForeground = useAppForeground\(\);/);
  assert.match(
    demoAccountSource,
    /if \(!appForeground\) \{\s*setVisible\(true\);\s*return;\s*\}[\s\S]{0,120}setInterval\(/,
  );
});

// =============================================================================
// 13. Sentry #7906493559 — AccountsScreen `Maximum update depth exceeded` Guard
// =============================================================================

function loadSavedAccountsModuleInNode() {
  const source = readSource('src/state/savedAccounts.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const asyncStore = new Map<string, string>();
  const modExports: Record<string, unknown> = {};
  const modObj = { exports: modExports };

  runInNewContext(transpiled, {
    exports: modExports,
    module: modObj,
    console,
    setTimeout,
    clearTimeout,
    require: (specifier: string) => {
      switch (specifier) {
        case '@react-native-async-storage/async-storage':
          return {
            __esModule: true,
            default: {
              getItem: async (key: string) => asyncStore.get(key) ?? null,
              setItem: async (key: string, value: string) => {
                asyncStore.set(key, value);
              },
              removeItem: async (key: string) => {
                asyncStore.delete(key);
              },
            },
          };
        case 'zustand':
          return { create: createZustand };
        case 'zustand/middleware':
          return { persist: persistZustand };
        case '../utils/afterVisualFrame':
          return {
            scheduleAfterVisualFrame: (cb: () => void) => {
              cb();
              return () => undefined;
            },
          };
        case '../utils/secureStorage':
          return {
            getSecureItemAsync: async () => null,
            isNativeSecureStoragePlatform: () => false,
            removeSecureItemAsync: async () => undefined,
            setSecureItemAsync: async () => undefined,
          };
        case '../domain/accountType':
          return accountTypeDomain;
        case './terminalJournalState':
          return { recordAccountJournalEvent: () => undefined };
        case './savedAccountCredentialQueue':
          return { createSavedAccountCredentialQueue };
        case './savedLoginCredentials':
          return { readSavedLoginCredentials: async () => null };
        default:
          throw new Error(`Unexpected require in savedAccounts VM test: ${specifier}`);
      }
    },
  });

  type SavedAccountRecord = {
    login: string;
    name: string;
    brokerId: string;
    server: string;
    serverUrl?: string;
    logoUrl?: string;
    accountType: accountTypeDomain.AccountEnvironment;
    accountEnvironmentSource: accountTypeDomain.AccountEnvironmentSource;
    rawGroup?: string;
    lastUsedAt: number;
    hasCredentials: boolean;
  };

  return modObj.exports as {
    useSavedAccounts: {
      getState: () => {
        accounts: SavedAccountRecord[];
        upsertAccount: (account: SavedAccountRecord) => void;
      };
      subscribe: (listener: () => void) => () => void;
    };
    awaitSavedAccountsHydrated: (timeoutMs?: number) => Promise<void>;
    flushSavedAccountsPersistence: () => Promise<void>;
  };
}

test('Sentry #7906493559: useSavedAccounts.upsertAccount is a zero-notification no-op for equivalent/lower-authority upserts, promotes on newer lastUsedAt, and AccountsScreen normalizes nextRawGroup + effectiveEnvironment before diffing', async (t) => {
  const {
    useSavedAccounts,
    awaitSavedAccountsHydrated,
    flushSavedAccountsPersistence,
  } = loadSavedAccountsModuleInNode();
  await awaitSavedAccountsHydrated();
  await settle();

  const baseDemoAccount = {
    login: '500101',
    name: 'Demo Trader',
    brokerId: 'Nexa',
    server: 'Nexa-Demo',
    serverUrl: 'https://demo.nexa.test',
    logoUrl: 'https://demo.nexa.test/logo.png',
    accountType: 'demo' as const,
    accountEnvironmentSource: 'backend-explicit' as const,
    rawGroup: 'demo\\std',
    lastUsedAt: 1_700_000_000_000,
    hasCredentials: true,
  };

  const newerAccount = {
    login: '500102',
    name: 'Other Trader',
    brokerId: 'Nexa',
    server: 'Nexa-Live',
    accountType: 'real' as const,
    accountEnvironmentSource: 'backend-explicit' as const,
    rawGroup: 'real\\pro',
    lastUsedAt: 1_700_000_001_000,
    hasCredentials: false,
  };

  useSavedAccounts.getState().upsertAccount(baseDemoAccount);
  useSavedAccounts.getState().upsertAccount(newerAccount);
  assert.equal(useSavedAccounts.getState().accounts[0]?.login, '500102');
  assert.equal(useSavedAccounts.getState().accounts[1]?.login, '500101');

  let listenerNotifications = 0;
  const unsubscribe = useSavedAccounts.subscribe(() => {
    listenerNotifications += 1;
  });
  t.after(async () => {
    unsubscribe();
    await flushSavedAccountsPersistence();
  });

  // (a) Equivalent/lower-authority upserts (`rawGroup: undefined`, `accountType: 'unknown'`, or
  //     weaker `'initial-fallback'`) must return the EXACT SAME `accounts` array reference and
  //     emit 0 Zustand listener notifications (zero infinite update loop).
  const accountsRefBefore = useSavedAccounts.getState().accounts;

  useSavedAccounts.getState().upsertAccount({
    ...baseDemoAccount,
    rawGroup: undefined,
  });
  assert.equal(
    useSavedAccounts.getState().accounts,
    accountsRefBefore,
    'Upserting with rawGroup: undefined must keep the exact same accounts array reference',
  );
  assert.equal(listenerNotifications, 0, 'No-op rawGroup: undefined upsert must emit 0 Zustand notifications');

  useSavedAccounts.getState().upsertAccount({
    ...baseDemoAccount,
    accountType: 'unknown',
    accountEnvironmentSource: 'unknown',
    rawGroup: undefined,
    hasCredentials: false,
  });
  assert.equal(
    useSavedAccounts.getState().accounts,
    accountsRefBefore,
    'Upserting lower-authority accountType: "unknown" must keep the exact same accounts array reference',
  );
  assert.equal(listenerNotifications, 0, 'Lower-authority unknown upsert must emit 0 Zustand notifications');

  useSavedAccounts.getState().upsertAccount({
    ...baseDemoAccount,
    accountType: 'real',
    accountEnvironmentSource: 'initial-fallback',
    rawGroup: undefined,
  });
  assert.equal(
    useSavedAccounts.getState().accounts,
    accountsRefBefore,
    'Upserting weaker initial-fallback must keep the exact same accounts array reference',
  );
  assert.equal(listenerNotifications, 0, 'Weaker initial-fallback upsert must emit 0 Zustand notifications');
  assert.equal(useSavedAccounts.getState().accounts[1]?.accountType, 'demo');
  assert.equal(useSavedAccounts.getState().accounts[1]?.accountEnvironmentSource, 'backend-explicit');
  assert.equal(useSavedAccounts.getState().accounts[1]?.rawGroup, 'demo\\std');

  // (b) Explicitly updating `lastUsedAt` to a newer timestamp must promote the account to index 0.
  const promotedAt = 1_700_000_005_000;
  useSavedAccounts.getState().upsertAccount({
    ...baseDemoAccount,
    accountType: 'unknown',
    accountEnvironmentSource: 'unknown',
    rawGroup: undefined,
    lastUsedAt: promotedAt,
  });
  const accountsAfterPromote = useSavedAccounts.getState().accounts;
  assert.notEqual(accountsAfterPromote, accountsRefBefore, 'Newer lastUsedAt must update accounts array');
  assert.equal(listenerNotifications, 1, 'Newer lastUsedAt must emit exactly 1 Zustand notification');
  assert.equal(accountsAfterPromote[0]?.login, '500101', 'Updated account must promote to index 0');
  assert.equal(accountsAfterPromote[0]?.lastUsedAt, promotedAt);
  assert.equal(accountsAfterPromote[0]?.accountType, 'demo');
  assert.equal(accountsAfterPromote[0]?.accountEnvironmentSource, 'backend-explicit');
  assert.equal(accountsAfterPromote[0]?.rawGroup, 'demo\\std');

  // Source check: AccountsScreen.tsx normalizes `nextRawGroup` (never undefined) and computes
  // `effectiveEnvironment` via `mergeAccountEnvironment` BEFORE the equality check.
  const accountsScreen = readSource('src/features/settings/AccountsScreen.tsx');
  const rawGroupIdx = accountsScreen.indexOf("const nextRawGroup = activeAccount.group || existing?.rawGroup || '';");
  const effectiveEnvIdx = accountsScreen.indexOf('const effectiveEnvironment =');
  const mergeCallIdx = accountsScreen.indexOf('mergeAccountEnvironment(previousSavedEnvironment,', effectiveEnvIdx);
  const equalityCheckIdx = accountsScreen.indexOf('&& existing.accountType === effectiveEnvironment.accountType', effectiveEnvIdx);
  const rawGroupEqIdx = accountsScreen.indexOf("&& (existing.rawGroup ?? '') === nextRawGroup", equalityCheckIdx);
  const upsertCallIdx = accountsScreen.indexOf('upsertSavedAccount({', rawGroupEqIdx);

  assert.ok(rawGroupIdx > 0, 'AccountsScreen.tsx must normalize nextRawGroup to a non-undefined string');
  assert.ok(
    effectiveEnvIdx > rawGroupIdx && mergeCallIdx > effectiveEnvIdx,
    'AccountsScreen.tsx must compute effectiveEnvironment via mergeAccountEnvironment(previousSavedEnvironment, ...)',
  );
  assert.ok(
    equalityCheckIdx > mergeCallIdx && rawGroupEqIdx > equalityCheckIdx && upsertCallIdx > rawGroupEqIdx,
    'AccountsScreen.tsx must compare existing against effectiveEnvironment and nextRawGroup BEFORE calling upsertSavedAccount',
  );
  assert.match(
    accountsScreen.slice(equalityCheckIdx, upsertCallIdx),
    /existing\.accountEnvironmentSource === effectiveEnvironment\.accountEnvironmentSource/,
  );
});

// =============================================================================
// 14. Sentry #7903032228 — iOS `AppHang` (4.1–4.9s on `background -> active`)
// =============================================================================

test('Sentry #7903032228: iOS foreground-resume AppHang guards stagger OTA launch checks, cool down startup work, delay TradeSoundHost prewarm >= 5s, set appHangTimeoutInterval: 5, and dispatch AVAudioSession off-main', () => {
  // 1. src/utils/otaUpdates.ts defers pending launch OTA checks on foreground resume via foregroundCheckTimer
  //    (no immediate 0ms `void checkForAvailableUpdate('launch')` directly on `active`).
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const pendingBlockStart = otaSource.indexOf('if (launchCheckPendingRef.current && !launchCheckCompletedRef.current)');
  const pendingBlockEnd = otaSource.indexOf('// If the update modal is flagged visible', pendingBlockStart);
  assert.ok(pendingBlockStart > 0 && pendingBlockEnd > pendingBlockStart);
  const pendingBlock = otaSource.slice(pendingBlockStart, pendingBlockEnd);
  const timerSetIdx = pendingBlock.indexOf('foregroundCheckTimer = setTimeout(');
  const launchCallIdx = pendingBlock.indexOf("void checkForAvailableUpdate('launch');");
  assert.ok(
    timerSetIdx > 0 && launchCallIdx > timerSetIdx,
    'otaUpdates.ts must defer pending launch OTA checks inside foregroundCheckTimer = setTimeout(...)',
  );
  assert.match(pendingBlock, /Math\.max\(OTA_CHECK_DELAY_MS,\s*2500\)/);

  // 2. src/utils/startupWorkGate.ts applies a foreground-resume cooldown timer on background -> active.
  const workGateSource = readSource('src/utils/startupWorkGate.ts');
  const cooldownMatch = workGateSource.match(/const FOREGROUND_RESUME_SETTLE_COOLDOWN_MS = (\d+);/);
  assert.ok(
    cooldownMatch && Number(cooldownMatch[1]) >= 500,
    'startupWorkGate.ts must define a positive FOREGROUND_RESUME_SETTLE_COOLDOWN_MS',
  );
  assert.match(workGateSource, /export const isStartupBackgroundWorkAllowed = \(\): boolean =>\s*!resumeSettlePending &&/);
  assert.match(
    workGateSource,
    /if \(state === 'active'\) \{\s*if \(wasBackgrounded\) \{[\s\S]*?resumeSettlePending = true;[\s\S]*?resumeSettleTimer = setTimeout\([\s\S]*?FOREGROUND_RESUME_SETTLE_COOLDOWN_MS\);/,
  );

  // 3. src/ui/components/TradeSoundHost.tsx uses AUDIO_HOST_IDLE_PREWARM_MS = 6_000 (>= 5_000).
  const tradeSoundSource = readSource('src/ui/components/TradeSoundHost.tsx');
  const prewarmMatch = tradeSoundSource.match(/const AUDIO_HOST_IDLE_PREWARM_MS = ([\d_]+);/);
  assert.ok(prewarmMatch, 'TradeSoundHost.tsx must define AUDIO_HOST_IDLE_PREWARM_MS');
  const prewarmMs = Number(prewarmMatch[1].replace(/_/g, ''));
  assert.ok(prewarmMs >= 5_000, `AUDIO_HOST_IDLE_PREWARM_MS must be >= 5000ms (got ${prewarmMs})`);

  // 4. src/services/sentry.ts explicitly sets appHangTimeoutInterval: 5.
  const sentrySource = readSource('src/services/sentry.ts');
  assert.match(sentrySource, /enableAppHangTracking:\s*true,/);
  assert.match(sentrySource, /appHangTimeoutInterval:\s*5,/);

  // 5. withRtx5BinaryTcpBridge.js dispatches AVAudioSession setup off-main (configureAmbientAudioSessionAsync
  //    on audioQueue / lifecycleQueue) — never synchronously inside handleForegroundResume.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  const asyncAudioStart = bridgePlugin.indexOf('+ (void)configureAmbientAudioSessionAsync {');
  const asyncAudioEnd = bridgePlugin.indexOf('+ (BOOL)startBridgeOnceIfNeeded {', asyncAudioStart);
  assert.ok(asyncAudioStart > 0 && asyncAudioEnd > asyncAudioStart);
  const asyncAudioBlock = bridgePlugin.slice(asyncAudioStart, asyncAudioEnd);
  assert.match(asyncAudioBlock, /\[Rtx5DeviceAudio audioQueue\]/);
  assert.match(asyncAudioBlock, /\[self lifecycleQueue\]/);
  assert.match(asyncAudioBlock, /dispatch_async\(targetQueue,\s*\^\{[\s\S]*?\[self configureAmbientAudioSession\];/);

  const resumeStart = bridgePlugin.indexOf('+ (void)handleForegroundResume {');
  const resumeEnd = bridgePlugin.indexOf('@end', resumeStart);
  assert.ok(resumeStart > 0 && resumeEnd > resumeStart);
  const resumeBlock = bridgePlugin.slice(resumeStart, resumeEnd);
  assert.match(resumeBlock, /\[self configureAmbientAudioSessionAsync\];/);
  assert.doesNotMatch(
    resumeBlock,
    /\[self configureAmbientAudioSession\];/,
    'handleForegroundResume must NEVER call synchronous configureAmbientAudioSession on the main thread',
  );
  assert.doesNotMatch(
    resumeBlock,
    /\bAVAudioSession\b/,
    'handleForegroundResume must NEVER touch AVAudioSession directly on the main thread',
  );
});

// =============================================================================
// 15. Sentry #7907569039 — Android 14 Go `Background ANR` + Sync RAM Capability
// =============================================================================

test('Sentry #7907569039: Android background ANR guards defer background storage/cache/boot-record work, skip WebView IPC/clearCache on background, and read Rtx5BridgeCapabilities synchronously on both iOS and Android', () => {
  // 1. app/_layout.tsx enables post-Sentry RAM probe follow-up for BOTH 'ios' and 'android',
  //    and defers Android 'background' flushTerminalJournalStorage().
  const layoutSource = readSource('app/_layout.tsx');
  assert.match(
    layoutSource,
    /allowPostSentryFollowUp &&\s*\(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\)[\s\S]{0,220}ensureSentryInitialized\(\)/,
  );
  assert.match(
    layoutSource,
    /const retryStartupDeviceRamProbeAfterSentry = useCallback\(\(\) => \{[\s\S]{0,220}\(Platform\.OS !== 'ios' && Platform\.OS !== 'android'\)/,
  );
  assert.match(
    layoutSource,
    /if \(state === 'background'\) \{\s*if \(Platform\.OS === 'android'\) \{[\s\S]*?androidBackgroundFlushTimer = setTimeout\(\(\) => \{[\s\S]*?if \(AppState\.currentState === 'background'\) \{\s*void flushTerminalJournalStorage\(\);/,
  );
  assert.match(
    layoutSource,
    /if \(state === 'active'\) \{\s*clearAndroidBackgroundFlushTimer\(\);/,
  );

  // 2. src/state/providers/AppProviders.tsx defers Android 'background' trimInactiveQueryCaches('background')
  //    and cancels the timer on 'active' and 'memoryWarning'.
  const providersSource = readSource('src/state/providers/AppProviders.tsx');
  assert.match(providersSource, /const ANDROID_BACKGROUND_TRIM_DEFER_MS = \d+;/);
  assert.match(
    providersSource,
    /const scheduleBackgroundTrim = \(\) => \{\s*if \(Platform\.OS !== 'android'\) \{\s*trimInactiveQueryCaches\('background'\);\s*return;\s*\}\s*clearAndroidBackgroundTrimTimer\(\);\s*androidBackgroundTrimTimerRef\.current = setTimeout\(\(\) => \{[\s\S]*?if \(AppState\.currentState === 'background'\) \{\s*trimInactiveQueryCaches\('background'\);\s*\}/,
  );
  assert.match(
    providersSource,
    /AppState\.addEventListener\('memoryWarning', \(\) => \{\s*clearAndroidBackgroundTrimTimer\(\);/,
  );
  assert.match(
    providersSource,
    /else if \(state === 'active'\) \{\s*clearAndroidBackgroundTrimTimer\(\);/,
  );

  // 3. src/utils/otaCrashRecovery.ts defers Android 'background' clearBootRecord().
  const crashRecoverySource = readSource('src/utils/otaCrashRecovery.ts');
  assert.match(crashRecoverySource, /const ANDROID_BACKGROUND_CLEAR_BOOT_RECORD_DEFER_MS = \d+;/);
  assert.match(
    crashRecoverySource,
    /if \(nextState === 'background' && !bootCrashRecordedThisSession && !bootHealthy\) \{\s*if \(deps\.platformOs\(\) === 'android'\) \{[\s\S]*?androidBackgroundClearTimer = setTimeout\(\(\) => \{[\s\S]*?void clearBootRecord\(\);[\s\S]*?ANDROID_BACKGROUND_CLEAR_BOOT_RECORD_DEFER_MS\);/,
  );
  assert.match(
    crashRecoverySource,
    /if \(nextState === 'active'\) \{\s*clearPendingAndroidBackgroundClear\(\);/,
  );

  // 4. src/features/chart/ChartScreen.native.tsx skips injectJavaScript & synchronous clearCache on Android 'background'.
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const trimInternalStart = chartSource.indexOf("if (options?.skipWebViewInject || AppState.currentState === 'background')");
  const trimInternalEnd = chartSource.indexOf('const trimIosWebViewMemory = () => {', trimInternalStart);
  assert.ok(trimInternalStart > 0 && trimInternalEnd > trimInternalStart);
  const trimInternalBlock = chartSource.slice(trimInternalStart, trimInternalEnd);
  const injectIdx = trimInternalBlock.indexOf('webViewRef.current?.injectJavaScript(');
  const clearCacheTimerIdx = trimInternalBlock.indexOf('deferredAndroidCacheClearTimer = setTimeout(');
  const clearCacheCallIdx = trimInternalBlock.indexOf('clearCache?.(true)');
  assert.ok(
    injectIdx > 0 && clearCacheTimerIdx > injectIdx && clearCacheCallIdx > clearCacheTimerIdx,
    'ChartScreen.native.tsx must guard injectJavaScript behind background/skip check and defer Android clearCache inside a foreground-checked timer',
  );
  assert.match(
    trimInternalBlock.slice(clearCacheTimerIdx),
    /if \(!isAppForegroundRef\.current \|\| AppState\.currentState !== 'active'\) \{\s*return;\s*\}/,
  );
  assert.match(
    chartSource,
    /if \(state === 'background'\) \{[\s\S]{0,360}trimWebViewMemoryInternal\(true,\s*\{\s*skipWebViewInject:\s*true\s*\}\);/,
  );
  assert.match(
    chartSource,
    /skipWebViewInject:\s*reason === 'background' \|\|\s*AppState\.currentState !== 'active'/,
  );

  // 5. withRtx5BinaryTcpBridge.js defines Android Rtx5BridgeCapabilitiesModule exporting physicalMemoryBytes
  //    and isLowRamDevice, and devicePerformanceTier.ts reads NativeModules.Rtx5BridgeCapabilities synchronously
  //    on BOTH iOS and Android.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  const androidCapsStart = bridgePlugin.indexOf('class Rtx5BridgeCapabilitiesModule(');
  const androidCapsEnd = bridgePlugin.indexOf('const ANDROID_DEVICE_AUDIO_PACKAGE_KT =', androidCapsStart);
  assert.ok(androidCapsStart > 0 && androidCapsEnd > androidCapsStart);
  const androidCapsBlock = bridgePlugin.slice(androidCapsStart, androidCapsEnd);
  assert.match(androidCapsBlock, /override fun getName\(\): String = "Rtx5BridgeCapabilities"/);
  assert.match(androidCapsBlock, /constants\["physicalMemoryBytes"\] = physicalMemoryBytes/);
  assert.match(androidCapsBlock, /constants\["isLowRamDevice"\] = isLowRamDevice/);
  assert.match(androidCapsBlock, /isLowRamDevice = activityManager\.isLowRamDevice/);
  assert.match(bridgePlugin, /Rtx5BridgeCapabilitiesModule\(reactContext\),/);
  assert.match(bridgePlugin, /Rtx5BridgeCapabilitiesModule\.kt/);

  const tierSource = readSource('src/utils/devicePerformanceTier.ts');
  const syncCapsStart = tierSource.indexOf('function trySeedObservedNativeBridgeCapabilitiesSync(');
  const syncCapsEnd = tierSource.indexOf('function trySeedObservedAndroidTotalRamSync(', syncCapsStart);
  assert.ok(syncCapsStart > 0 && syncCapsEnd > syncCapsStart);
  const syncCapsBlock = tierSource.slice(syncCapsStart, syncCapsEnd);
  assert.match(syncCapsBlock, /if \(os !== 'ios' && os !== 'android'\)/);
  assert.match(syncCapsBlock, /rn\?\.NativeModules\?\.Rtx5BridgeCapabilities/);
  assert.match(syncCapsBlock, /caps\.isLowRamDevice === true/);
  assert.match(syncCapsBlock, /rn\?\.NativeModules\?\.Rtx5BridgeCapabilities\?\.physicalMemoryBytes/);
  const androidSyncStart = tierSource.indexOf('function trySeedObservedAndroidTotalRamSync(');
  const iosSyncStart = tierSource.indexOf('function trySeedObservedIosTotalRamSync(', androidSyncStart);
  const iosSyncEnd = tierSource.indexOf('export function isLowEndDeviceTier()', iosSyncStart);
  assert.ok(androidSyncStart > 0 && iosSyncStart > androidSyncStart && iosSyncEnd > iosSyncStart);
  assert.match(
    tierSource.slice(androidSyncStart, iosSyncStart),
    /trySeedObservedNativeBridgeCapabilitiesSync\(rn\);/,
  );
  assert.match(
    tierSource.slice(iosSyncStart, iosSyncEnd),
    /trySeedObservedNativeBridgeCapabilitiesSync\(rn\);/,
  );
});
