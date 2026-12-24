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
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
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
  applyIosStatusProbeConnectionCloseHeader,
  isIosStatusProbeHttpUrl,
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

// =============================================================================
// 16. Sentry #7881172415 — iOS App Hang & Post-Background Status Probe Race
// =============================================================================

test('Sentry #7881172415: latency probes re-check lifecycle suspension before every status leg, AppProviders suspends on iOS inactive at boot, startup prewarm guards its raw fetch, and the iOS bridge never configures the audio session synchronously on resume', () => {
  // 1. connectionLatency.ts exports both suspension guards and re-checks them
  //    inside tryFetchStatus, before the external fallback leg, and at fetch launch.
  const latency = readSource('src/state/connectionLatency.ts');
  assert.match(latency, /export function isAppStateSuspendedForLatencyProbe\(\): boolean \{/);
  assert.match(latency, /return AppState\?\.currentState === 'background' \|\| \(Platform\.OS === 'ios' && AppState\?\.currentState === 'inactive'\);/);
  assert.match(latency, /export function isLatencyProbeLifecycleSuspended\(\): boolean \{/);
  assert.match(latency, /isAppStateSuspendedForLatencyProbe\(\)\s*\)\s*;/);
  assert.match(
    latency,
    /const tryFetchStatus = async \(url: string\): Promise<TcpWireStatus \| null> => \{[\s\S]*?if \(isLatencyProbeLifecycleSuspended\(\) \|\| controller\.signal\.aborted\) \{\s*return null;\s*\}/,
  );
  assert.match(latency, /const canTryFallback =\s*!isLatencyProbeLifecycleSuspended\(\) &&/);
  assert.match(
    latency,
    /if \(isLatencyProbeLifecycleSuspended\(\)\) \{\s*return;\s*\}\s*const fallbackParsed = await tryFetchStatus\(fallbackStatusUrl\);/,
  );
  assert.match(
    latency,
    /Final launch check right before the native request:[\s\S]*?if \(isLatencyProbeLifecycleSuspended\(\)\) \{\s*controller\.abort\(\);/,
  );
  assert.match(
    latency,
    /export function abortInFlightGatewayLatencyProbe\(\): void \{[\s\S]*?stopPolling\(\);/,
  );
  assert.match(latency, /probeAbortController\?\.abort\(\);/);

  // 2. AppProviders.tsx treats a cold launch in iOS 'inactive' as initially
  //    suspended (and mirrors it into the interaction lifecycle).
  const providers = readSource('src/state/providers/AppProviders.tsx');
  assert.match(
    providers,
    /const initiallySuspended = initialState === 'background' \|\| \(Platform\.OS === 'ios' && initialState === 'inactive'\);[\s\S]*?setTimedFetchBackgroundSuspended\(initiallySuspended\);/,
  );
  assert.match(
    providers,
    /if \(Platform\.OS === 'ios' && initialState === 'inactive'\) \{[\s\S]*?setActive\?\.\(false, true\);/,
  );

  // 3. startupIoPrewarm.ts guards its raw loopback fetch with the same
  //    lifecycle checks at launch and again immediately before fetching.
  const prewarm = readSource('src/utils/startupIoPrewarm.ts');
  assert.match(prewarm, /export function isStartupPrewarmLifecycleSuspended\(\): boolean \{/);
  assert.match(prewarm, /!isStartupPrewarmLifecycleSuspended\(\) &&[\s\S]*?!isTimedFetchBackgroundSuspended\(\) &&/);
  assert.match(
    prewarm,
    /if \(isStartupPrewarmLifecycleSuspended\(\)\) \{\s*return null;\s*\}[\s\S]*?await globalThis\.fetch\(/,
  );
  assert.match(prewarm, /export function abortStartupIoPrewarmFetch\(\): void \{/);

  // 4. withRtx5BinaryTcpBridge.js: neither startBridgeOnceIfNeeded nor
  //    handleForegroundResume may call the synchronous audio-session setup;
  //    both must go through the async (off-main) variant only.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  const startStart = bridgePlugin.indexOf("'+ (BOOL)startBridgeOnceIfNeeded {',");
  const startEnd = bridgePlugin.indexOf("'+ (nullable id)ensureBridgeReady {',", startStart);
  assert.ok(startStart > 0 && startEnd > startStart);
  const startBlock = bridgePlugin.slice(startStart, startEnd);
  assert.match(startBlock, /\[self configureAmbientAudioSessionAsync\];/);
  assert.doesNotMatch(
    startBlock,
    /\[self configureAmbientAudioSession\];/,
    'startBridgeOnceIfNeeded must never configure the audio session synchronously',
  );

  const resumeStart = bridgePlugin.indexOf("'+ (void)handleForegroundResume {',");
  const resumeEnd = bridgePlugin.indexOf("        '@end',", resumeStart);
  assert.ok(resumeStart > 0 && resumeEnd > resumeStart);
  const resumeBlock = bridgePlugin.slice(resumeStart, resumeEnd);
  assert.match(resumeBlock, /\[self configureAmbientAudioSessionAsync\];/);
  assert.doesNotMatch(
    resumeBlock,
    /\[self configureAmbientAudioSession\];/,
    'handleForegroundResume must never configure the audio session synchronously',
  );
});

// =============================================================================
// 17. Sentry #7909361566 / #7909669362 / #7905619392 — Android Fabric clipping
//     (85 combined Android events): every production list disables clipped
//     sub-view removal unconditionally, in src/ and app/ alike.
// =============================================================================

test('Sentry #7909361566/#7909669362/#7905619392: every production FlatList/Animated.FlatList/SectionList/VirtualizedList in src and app disables clipped-subView removal (no Platform-conditional variants), zero production files pass removeClippedSubviews={true} or a Platform value, all 11 listed list/ScrollView sites pass removeClippedSubviews={false}, and BrokersLaunchShell uses composite broker keys', () => {
  // 1. The 11 named list/ScrollView sites explicitly pass the prop.
  const sites: Array<[string, number]> = [
    ['src/features/quotes/QuotesScreen.tsx', 2],
    ['src/features/trade/TradeScreen/TradeScreen.tsx', 1],
    ['src/features/history/HistoryScreen.tsx', 1],
    ['src/features/mail/MailboxScreen.tsx', 1],
    ['src/features/news/NewsScreen.tsx', 1],
    ['src/features/chart/ObjectsScreen/ObjectsHomeView.tsx', 1],
    ['src/ui/components/ActionSheet/ActionSheet.tsx', 1],
    ['src/features/settings/BrokersScreen/BrokersScreen.tsx', 1],
    ['src/features/settings/SettingsScreen/SettingsScreen.tsx', 1],
    ['src/features/chart/components/ChartTradeFeature.tsx', 1],
  ];
  let siteTotal = 0;
  for (const [relPath, minimum] of sites) {
    const src = readSource(relPath);
    const count = (src.match(/removeClippedSubviews=\{false\}/g) ?? []).length;
    assert.ok(
      count >= minimum,
      `${relPath} must pass removeClippedSubviews={false} at least ${minimum} time(s) (got ${count})`,
    );
    siteTotal += minimum;
  }
  assert.equal(siteTotal, 11, 'The guarded Android list/ScrollView site list must cover all 11 sites');

  // 2. AST sweep: every production list JSX element in src/ AND app/ carries
  //    removeClippedSubviews={false}; none omit it and none make it
  //    Platform-conditional. Covers FlatList, Animated.FlatList, SectionList,
  //    Animated.SectionList, and VirtualizedList so no list variant can slip past.
  const listTagNames = new Set([
    'FlatList',
    'Animated.FlatList',
    'SectionList',
    'Animated.SectionList',
    'VirtualizedList',
    'Animated.VirtualizedList',
  ]);
  const collectTsx = (dir: string, out: string[]): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        collectTsx(full, out);
      } else if (entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.includes('.test.')) {
        out.push(full);
      }
    }
    return out;
  };

  const collectProdFiles = (dir: string, out: string[]): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        collectProdFiles(full, out);
      } else if (
        entry.isFile() &&
        /\.(?:ts|tsx|js|jsx)$/.test(entry.name) &&
        !entry.name.includes('.test.')
      ) {
        out.push(full);
      }
    }
    return out;
  };

  const prodRoots = [
    resolve(process.cwd(), 'src'),
    resolve(process.cwd(), 'app'),
  ];
  const prodTsxFiles = prodRoots.flatMap((root) => collectTsx(root, []));
  const prodFiles = prodRoots.flatMap((root) => collectProdFiles(root, []));
  assert.ok(prodTsxFiles.length > 0, 'Expected production .tsx files under src/ and app/');
  assert.ok(prodFiles.length > 0, 'Expected production files under src/ and app/');

  const violations: string[] = [];
  let flatListCount = 0;
  let animatedFlatListCount = 0;
  for (const filePath of prodTsxFiles) {
    const text = readFileSync(filePath, 'utf8');
    if (!text.includes('FlatList') && !text.includes('SectionList') && !text.includes('VirtualizedList')) continue;
    const sf = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (node: ts.Node) => {
      if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
        const tagName = node.tagName.getText(sf);
        if (listTagNames.has(tagName)) {
          flatListCount += 1;
          if (tagName === 'Animated.FlatList') animatedFlatListCount += 1;
          const attr = node.attributes.properties.find(
            (prop): prop is ts.JsxAttribute =>
              ts.isJsxAttribute(prop) && prop.name.getText(sf) === 'removeClippedSubviews',
          );
          const initializer = attr?.initializer?.getText(sf) ?? '';
          if (!attr || initializer.replace(/\s+/g, '') !== '{false}') {
            violations.push(`${filePath}: <${tagName}> without removeClippedSubviews={false} (got "${initializer}")`);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.ok(flatListCount >= 11, `Expected at least 11 production list elements, got ${flatListCount}`);
  assert.ok(animatedFlatListCount >= 1, `Expected at least one Animated.FlatList element, got ${animatedFlatListCount}`);
  assert.deepEqual(violations, [], 'Zero production lists (src/ and app/) may omit removeClippedSubviews or pass a Platform-conditional value');
  assert.doesNotMatch(
    sites.map(([relPath]) => readSource(relPath)).join('\n'),
    /removeClippedSubviews=\{[^}]*Platform/,
    'No guarded site may make removeClippedSubviews conditional on Platform.OS',
  );

  // 3. Zero production files anywhere in src/ or app/ may enable clipped
  //    sub-view removal or make it Platform-conditional.
  const clippedViolations: string[] = [];
  for (const filePath of prodFiles) {
    const text = readFileSync(filePath, 'utf8');
    if (/removeClippedSubviews\s*=\s*\{\s*true\s*\}/.test(text)) {
      clippedViolations.push(`${filePath}: removeClippedSubviews={true}`);
    }
    if (/removeClippedSubviews\s*=\s*\{[^}]*Platform/.test(text)) {
      clippedViolations.push(`${filePath}: removeClippedSubviews conditional on Platform`);
    }
  }
  assert.deepEqual(
    clippedViolations,
    [],
    'Zero production src/ or app/ files may pass removeClippedSubviews={true} or a Platform-conditional value',
  );

  // 4. BrokersLaunchShell rows use composite broker+server keys, never a bare
  //    brokerId key that would collide for the same broker on two servers.
  const brokersLaunchShell = readSource('src/features/settings/BrokersLaunchShell.tsx');
  assert.match(
    brokersLaunchShell,
    /key=\{`\$\{row\.brokerId\}\|\$\{row\.serverUrl \?\? ''\}`\}/,
    'BrokersLaunchShell rows must use composite brokerId|serverUrl keys',
  );
  assert.doesNotMatch(
    brokersLaunchShell,
    /key=\{row\.brokerId\}/,
    'BrokersLaunchShell must never use bare key={row.brokerId}',
  );
});

// =============================================================================
// 18. Sentry #7905666263 — Android 15 glDeleteTextures SIGSEGV Recurrence
// =============================================================================

test('Sentry #7905666263: Android WebViews stay mounted at opacity 1 with staggered remounts, chart resize is deduplicated by size+DPR, and the WebView stability patch enforces V3', () => {
  // 1. TradeSoundHost.tsx retains the mounted Android WebView across idle,
  //    mute, memoryWarning, and background (silence/reload only), while iOS
  //    keeps its deferred pendingIdleUnmountRef teardown.
  const sound = readSource('src/ui/components/TradeSoundHost.tsx');
  assert.match(
    sound,
    /idleUnmountTimerRef\.current = setTimeout\(\(\) => \{[\s\S]*?if \(Platform\.OS === 'android'\) \{[\s\S]*?silenceAndroidAudioWebView\(\);\s*return;\s*\}/,
  );
  assert.match(
    sound,
    /if \(!tradeSoundsEnabled\) \{[\s\S]*?if \(Platform\.OS === 'android'\) \{\s*silenceAndroidAudioWebView\(\);[\s\S]*?androidAudioStaleRef\.current = true;\s*return;\s*\}/,
  );
  const memWarnIdx = sound.indexOf("reason === 'memoryWarning'");
  assert.ok(memWarnIdx > 0);
  const memWarnSlice = sound.slice(memWarnIdx, memWarnIdx + 1100);
  assert.match(memWarnSlice, /if \(Platform\.OS === 'android'\) \{[\s\S]*?androidAudioStaleRef\.current = true;\s*return;\s*\}/);
  assert.match(memWarnSlice, /if \(Platform\.OS === 'android'\) \{\s*silenceAndroidAudioWebView\(\);\s*androidAudioStaleRef\.current = true;\s*return;\s*\}/);
  assert.match(memWarnSlice, /if \(mountedRef\.current\) \{\s*pendingIdleUnmountRef\.current = true;\s*\}/);
  assert.match(
    sound,
    /nextState === 'background' && shouldConserveDeviceMemory\(\)\) \{[\s\S]*?if \(Platform\.OS === 'android'\) \{[\s\S]*?androidAudioStaleRef\.current = true;\s*return;\s*\}/,
  );
  assert.match(
    sound,
    /const scheduleAndroidStaggeredRemount = useCallback\(\(\) => \{[\s\S]*?setMounted\(false\);[\s\S]*?setTimeout\(\(\) => \{[\s\S]*?setGeneration\(\(current\) => current \+ 1\);[\s\S]*?setMounted\(true\);/,
  );
  assert.match(sound, /onRenderProcessGone=\{handleProcessTerminated\}/);
  const procIdx = sound.indexOf('const handleProcessTerminated');
  assert.ok(procIdx > 0);
  assert.match(
    sound.slice(procIdx, procIdx + 1400),
    /if \(Platform\.OS === 'android'\) \{[\s\S]*?scheduleAndroidStaggeredRemount\(\);\s*return;\s*\}/,
  );

  // 2. ChartScreen.native.tsx: Android WebView at unconditional opacity 1,
  //    Android skips the deferred clearCache, foreground Android trims never
  //    toggle the runtime (the 1x1 collapse pair), and renderer-loss remounts
  //    are staggered on Android.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(
    chart,
    /opacity: Platform\.OS === 'android' \? 1 : \(hasUsableRetainedChart \|\| retainPreviousChartSurface \? 1 : 0\)/,
  );
  assert.match(
    chart,
    /if \(aggressive && Platform\.OS !== 'android'\) \{[\s\S]*?clearCache\?\.\(true\)/,
  );
  assert.match(
    chart,
    /const isAndroidForegroundFocusedTrim =\s*Platform\.OS === 'android' && restoreActiveAfterTrim;/,
  );
  assert.match(chart, /aggressive && !isAndroidForegroundFocusedTrim/);
  assert.match(
    chart,
    /const scheduleAndroidStaggeredChartRemount = useCallback\(\(\) => \{[\s\S]*?setRemountingAndroidWebView\(true\);[\s\S]*?setTimeout\(\(\) => \{[\s\S]*?setChartWebViewGeneration\(\(generation\) => generation \+ 1\);[\s\S]*?setRemountingAndroidWebView\(false\);/,
  );
  assert.match(
    chart,
    /if \(Platform\.OS === 'android'\) \{\s*scheduleAndroidStaggeredChartRemount\(\);\s*\} else \{\s*setChartWebViewGeneration\(\(generation\) => generation \+ 1\);/,
  );

  // 3. ChartWebViewHtml.ts and LiveChartPreview.native.tsx deduplicate
  //    chart.resize by (width, height, dpr) and stay 100% ASCII.
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(
    chartHtml,
    /lastAppliedChartWidth !== w \|\| lastAppliedChartHeight !== h \|\| lastAppliedChartDpr !== appliedDpr\) \{\s*chart\.resize\(w, h\);[\s\S]*?lastAppliedChartDpr = appliedDpr;/,
  );
  assert.equal(/[^\x00-\x7F]/.test(chartHtml), false, 'ChartWebViewHtml.ts must remain 100% pure ASCII');

  const preview = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  assert.match(
    preview,
    /lastAppliedPreviewChartWidth !== width \|\| lastAppliedPreviewChartHeight !== height \|\| lastAppliedPreviewChartDpr !== appliedPreviewDpr\) \{\s*try \{ chart\.resize\(width, height\); \}/,
  );
  assert.equal(/[^\x00-\x7F]/.test(preview), false, 'LiveChartPreview.native.tsx must remain 100% pure ASCII');

  // 4. scripts/patch-webview-android-stability.js enforces the V3 contract:
  //    Choreographer-deferred destroy, onDetachedFromWindow pause hooks, and
  //    the LAYER_TYPE_NONE clamp for "hardware".
  const webviewPatch = readSource('scripts/patch-webview-android-stability.js');
  assert.match(webviewPatch, /const MARKER = 'RTX5-WEBVIEW-ANDROID-STABILITY-V3';/);
  assert.match(webviewPatch, /protected void onDetachedFromWindow\(\) \{/);
  assert.match(webviewPatch, /Choreographer\.getInstance\(\)\.postFrameCallback\(new Choreographer\.FrameCallback\(\) \{/);
  assert.match(webviewPatch, /"hardware" -> View\.LAYER_TYPE_NONE/);
});

// =============================================================================
// 19. Sentry #7909489898 — Android 10 Low-Tier ANR After LOW_MEMORY Level 80
// =============================================================================

test('Sentry #7909489898: memoryWarning trims coalesce behind 4s/15s rate limits, the chart has one coalesced trim entry, low-memory quote flush runs at 120ms, alert-metadata trim persists async, and the Go bridge caps GC at 50% / 24MiB', () => {
  // 1. memoryPressure.ts coalesces repeated 'memoryWarning' dispatches.
  const memoryPressure = readSource('src/utils/memoryPressure.ts');
  assert.match(memoryPressure, /export const MEMORY_WARNING_TRIM_COOLDOWN_MS = 4_000;/);
  assert.match(
    memoryPressure,
    /\} else if \(reason === 'memoryWarning' && !options\?\.force\) \{\s*const now = Date\.now\(\);\s*if \(now - lastMemoryWarningTrimAtMs < MEMORY_WARNING_TRIM_COOLDOWN_MS\) \{\s*return;\s*\}/,
  );

  // 2. ChartScreen.native.tsx funnels OS memory warnings through the single
  //    coalesced bus entry (no second direct AppState memoryWarning listener).
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(
    chart,
    /if \(reason === 'memoryWarning'\) \{\s*\/\/ Single coalesced entry point for OS memory warnings[\s\S]*?trimIosWebViewMemory\(\);\s*return;\s*\}/,
  );
  assert.doesNotMatch(
    chart,
    /addEventListener\('memoryWarning'/,
    'ChartScreen must not register a second direct memoryWarning listener beside the coalesced bus',
  );

  // 3. flushPipeline.ts uses the 120ms low-memory flush cadence.
  const flushPipeline = readSource('src/api/ws/quotesSocket/flushPipeline.ts');
  assert.match(flushPipeline, /const LOW_MEMORY_QUOTE_STORE_FLUSH_INTERVAL_MS = 120;/);
  assert.match(
    flushPipeline,
    /export const resolveNativeQuoteFlushIntervalMs = \([\s\S]*?\? LOW_MEMORY_QUOTE_STORE_FLUSH_INTERVAL_MS/,
  );

  // 4. priceAlertMetadataStore.ts defers trim persistence to the next macrotask.
  const alertStore = readSource('src/state/priceAlertMetadataStore.ts');
  assert.match(
    alertStore,
    /registerMemoryPressureListener\(\(reason\) => \{[\s\S]*?setTimeout\(\(\) => \{\s*flushAllPendingBucketWritesNow\(\);\s*\}, 0\);/,
  );
  assert.match(
    alertStore,
    /setTimeout\(\(\) => \{\s*flushBucketWriteNow\(ns\);\s*\}, 0\);/,
  );

  // 5. withRtx5BinaryTcpBridge.js rate-limits JS memoryWarning emits to one
  //    per 15s and fires them from onTrimMemory only at levels 15/80.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(
    bridgePlugin,
    /private fun emitJsMemoryWarning\(\) \{[\s\S]*?if \(lastEmitMs != 0L && nowMs - lastEmitMs < 15_000L\) return/,
  );
  const pressureGateIdx = bridgePlugin.indexOf('val isTrueMemoryPressure =');
  assert.ok(pressureGateIdx > 0);
  const pressureGateSlice = bridgePlugin.slice(pressureGateIdx, pressureGateIdx + 500);
  assert.match(pressureGateSlice, /TRIM_MEMORY_RUNNING_CRITICAL/);
  assert.match(pressureGateSlice, /TRIM_MEMORY_COMPLETE/);
  assert.match(pressureGateSlice, /if \(isTrueMemoryPressure\) \{\s*emitJsMemoryWarning\(\)/);
  assert.doesNotMatch(
    pressureGateSlice,
    /TRIM_MEMORY_RUNNING_LOW|TRIM_MEMORY_BACKGROUND/,
    'onTrimMemory must never emit a JS memoryWarning at levels 10 (RUNNING_LOW) or 40 (BACKGROUND)',
  );

  // 6. Go bridge memory caps.
  const mainGo = readSource('native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go');
  assert.match(mainGo, /debug\.SetGCPercent\(50\)/);
  assert.match(mainGo, /debug\.SetMemoryLimit\(24 << 20\)/);
});

// =============================================================================
// 20. Sentry #7907627414 — Android 15 ShadowNode Destructor SIGSEGV
// =============================================================================

test('Sentry #7907627414: chart/keyboard/row/sheet hosts cancel Reanimated shared values on unmount and background, the teardown patch clears pinned shadow roots under the updates lock before runtime reset, and no guarded production file hardcodes device models or OS versions', () => {
  // 1. AndroidKeyboardInsetHost.tsx cancels every shared value on unmount/background.
  const keyboardHost = readSource('src/ui/components/AndroidKeyboardInsetHost.tsx');
  assert.match(
    keyboardHost,
    /const cancelAndroidKeyboardAnimations = \(\) => \{[\s\S]*?cancelAnimation\(bottomInsetShared\);[\s\S]*?cancelAnimation\(chartFooterLotTranslateMode\);[\s\S]*?cancelAnimation\(keyboard\.height\);[\s\S]*?cancelAnimation\(keyboard\.state\);/,
  );
  assert.match(
    keyboardHost,
    /AppState\.addEventListener\('change', \(state\) => \{\s*if \(state === 'background'\) \{\s*cancelAndroidKeyboardAnimations\(\);/,
  );
  assert.match(
    keyboardHost,
    /return \(\) => \{\s*appStateSub\.remove\(\);\s*cancelAndroidKeyboardAnimations\(\);\s*\};/,
  );

  // 2. ChartScreen.native.tsx cancels every chart-owned shared value likewise.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(
    chart,
    /const cancelChartSharedAnimations = \(\) => \{[\s\S]*?cancelAnimation\(androidFooterLotFallbackZero\);[\s\S]*?cancelAnimation\(chartTradeSheetTranslateY\);[\s\S]*?cancelAnimation\(iosTradeSheetFooterLiftShared\);/,
  );
  assert.match(
    chart,
    /AppState\.addEventListener\('change', \(state\) => \{\s*if \(state === 'background'\) \{\s*cancelChartSharedAnimations\(\);/,
  );
  assert.match(
    chart,
    /return \(\) => \{\s*appStateSub\.remove\(\);\s*cancelChartSharedAnimations\(\);\s*\};/,
  );

  // 3. TradePositionRow.tsx cancels every row shared value likewise.
  const tradeRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  assert.match(
    tradeRow,
    /const cancelRowAnimations = \(\) => \{[\s\S]*?cancelAnimation\(translateX\);[\s\S]*?cancelAnimation\(startDragX\);[\s\S]*?cancelAnimation\(actionsWidthShared\);[\s\S]*?cancelAnimation\(overlayOpenShared\);/,
  );
  assert.match(
    tradeRow,
    /AppState\.addEventListener\('change', \(state\) => \{\s*if \(state === 'background'\) \{\s*cancelRowAnimations\(\);/,
  );
  assert.match(
    tradeRow,
    /return \(\) => \{\s*appStateSub\.remove\(\);\s*cancelRowAnimations\(\);\s*\};/,
  );

  // 4. ActionSheet.tsx cancels its MT5 shared values on hide, unmount, and background.
  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(
    actionSheet,
    /const cancelMt5Animations = \(\) => \{[\s\S]*?cancelReanimatedAnimation\(mt5HostOpacity\);[\s\S]*?cancelReanimatedAnimation\(mt5SheetTranslateY\);/,
  );
  assert.match(
    actionSheet,
    /AppState\.addEventListener\('change', \(state\) => \{\s*if \(state === 'background'\) \{\s*cancelMt5Animations\(\);/,
  );
  assert.match(
    actionSheet,
    /return \(\) => \{\s*appStateSub\.remove\(\);\s*cancelMt5Animations\(\);\s*\};/,
  );

  // 5. patch-reanimated-android-teardown.js clears the pinned
  //    last-mounted shadow roots under the updates-registry lock from
  //    cleanupSensors(), which NativeProxy::invalidateCpp() runs before
  //    uiRuntime_.reset().
  const teardownPatch = readSource('scripts/patch-reanimated-android-teardown.js');
  assert.match(teardownPatch, /void clearAllLastMountedRoots\(\);/);
  assert.match(
    teardownPatch,
    /void ViewStylesRepository::clearAllLastMountedRoots\(\) \{[\s\S]*?lastMountedRootBySurface_\.clear\(\);/,
  );
  const proxyPatchIdx = teardownPatch.indexOf('const after = `void ReanimatedModuleProxy::cleanupSensors() {');
  assert.ok(proxyPatchIdx > 0);
  const proxyPatchSlice = teardownPatch.slice(proxyPatchIdx, proxyPatchIdx + 1400);
  const lockIdx = proxyPatchSlice.indexOf('auto lock = updatesRegistryManager_->lock();');
  const clearIdx = proxyPatchSlice.indexOf('viewStylesRepository_->clearAllLastMountedRoots();');
  assert.ok(lockIdx > 0 && clearIdx > lockIdx, 'cleanupSensors() must clear pinned roots under updatesRegistryManager_->lock()');

  const invalidatePatchIdx = teardownPatch.indexOf('const after = `void NativeProxy::invalidateCpp()');
  assert.ok(invalidatePatchIdx > 0);
  const invalidateSlice = teardownPatch.slice(invalidatePatchIdx, invalidatePatchIdx + 1200);
  const sensorsIdx = invalidateSlice.indexOf('reanimatedModuleProxy_->cleanupSensors();');
  const uiResetIdx = invalidateSlice.indexOf('uiRuntime_.reset();');
  assert.ok(
    sensorsIdx > 0 && uiResetIdx > sensorsIdx,
    'NativeProxy::invalidateCpp() must run cleanupSensors() (which clears pinned roots) before uiRuntime_.reset()',
  );

  // 6. Zero hardcoded device models or OS versions in the guarded production files.
  const modelPattern = /\bmoto\s*g\d+|MT6855|Redmi\s*Y3|iPhone\s*13\b|iPhone\s*15\s*Pro|iPhone\s*11\b|iPhone\s*XR|iPhone\s*8\b|D83AP|D431AP|N841AP|D211AP|27\.2\.1|26\.2\.1|26\.5\.2/i;
  for (const relPath of [
    'src/state/connectionLatency.ts',
    'src/state/providers/AppProviders.tsx',
    'src/utils/startupIoPrewarm.ts',
    'withRtx5BinaryTcpBridge.js',
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
    'src/utils/memoryPressure.ts',
    'src/api/ws/quotesSocket/flushPipeline.ts',
    'src/state/priceAlertMetadataStore.ts',
    'src/ui/components/AndroidKeyboardInsetHost.tsx',
    'src/ui/components/TradePositionRow/TradePositionRow.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/query/account.ts',
    'scripts/patch-webview-android-stability.js',
    'scripts/patch-reanimated-android-teardown.js',
    'native/rtx5-mobile-bridge/desktop-clients/cmd/rtx5-mobile-bridge/main.go',
  ]) {
    assert.doesNotMatch(
      readSource(relPath),
      modelPattern,
      `${relPath} must never hardcode a specific device model or OS version`,
    );
  }
});

// =============================================================================
// 21. Sentry #7901227642 / #7902292591 — libfbjni HybridData teardown + SVG churn
// =============================================================================

function loadWorkletsTeardownSafetyInNode() {
  const source = readSource('src/utils/workletsTeardownSafety.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const modExports: Record<string, unknown> = {};
  const modObj = { exports: modExports };
  runInNewContext(transpiled, {
    exports: modExports,
    module: modObj,
    console,
    require: (specifier: string) => {
      switch (specifier) {
        case 'react-native':
          return { NativeModules: {}, Platform: { OS: 'android' } };
        case 'expo-application':
          return { nativeBuildVersion: null };
        default:
          throw new Error(`Unexpected require in workletsTeardownSafety VM test: ${specifier}`);
      }
    },
  });
  return modObj.exports as {
    MIN_ANDROID_SAFE_WORKLETS_BUILD: number;
    isAndroidWorkletsTeardownSafe: (options?: {
      platform?: string;
      hasWorkletsTeardownSafeCapability?: boolean;
      nativeBuildVersion?: string | number | null;
    }) => boolean;
  };
}

test('Sentry #7901227642/#7902292591: Android worklets teardown safety matrix gates the keyboard/shake fallbacks, native bridges advertise workletsTeardownSafe, the sensor patch cleans init failures, and per-tick SVG charts use Android solid fills', () => {
  // 1. Runtime-verify the real workletsTeardownSafety module (loaded in a VM
  //    with stubbed react-native, since the real package cannot load in Node):
  //    unsafe older Android builds fail closed, safe builds and the native
  //    capability pass, and non-Android platforms are always safe.
  const { MIN_ANDROID_SAFE_WORKLETS_BUILD, isAndroidWorkletsTeardownSafe } =
    loadWorkletsTeardownSafetyInNode();
  assert.equal(MIN_ANDROID_SAFE_WORKLETS_BUILD, 103);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: 102 }), false);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: '102' }), false);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: null }), false);
  assert.equal(
    isAndroidWorkletsTeardownSafe({ platform: 'android', hasWorkletsTeardownSafeCapability: false, nativeBuildVersion: null }),
    false,
  );
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: 103 }), true);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'android', nativeBuildVersion: '103' }), true);
  assert.equal(
    isAndroidWorkletsTeardownSafe({ platform: 'android', hasWorkletsTeardownSafeCapability: true, nativeBuildVersion: null }),
    true,
  );
  assert.equal(
    isAndroidWorkletsTeardownSafe({ platform: 'android', hasWorkletsTeardownSafeCapability: true, nativeBuildVersion: '1' }),
    true,
  );
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'ios', nativeBuildVersion: null }), true);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'ios', nativeBuildVersion: 102 }), true);
  assert.equal(isAndroidWorkletsTeardownSafe({ platform: 'web', nativeBuildVersion: null }), true);

  // 2. AndroidKeyboardInsetHost defines a zero-Reanimated legacy host and
  //    routes unsafe Android builds to it, keeping the native host for safe ones.
  const keyboardHost = readSource('src/ui/components/AndroidKeyboardInsetHost.tsx');
  assert.match(keyboardHost, /function AndroidKeyboardInsetHostLegacyAndroid\(\{ children \}: PropsWithChildren\) \{/);
  const legacyStart = keyboardHost.indexOf('function AndroidKeyboardInsetHostLegacyAndroid');
  assert.ok(legacyStart > 0);
  const legacyEnd = keyboardHost.indexOf('Matches Apple', legacyStart);
  assert.ok(legacyEnd > legacyStart);
  const legacySlice = keyboardHost.slice(legacyStart, legacyEnd);
  assert.doesNotMatch(
    legacySlice,
    /useAnimatedKeyboard|useAnimatedStyle|useDerivedValue|useSharedValue|useAnimatedReaction/,
    'Legacy Android keyboard host must use zero Reanimated animated hooks',
  );
  assert.match(
    keyboardHost,
    /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{[\s\S]{0,300}<AndroidKeyboardInsetHostLegacyAndroid>/,
  );
  assert.match(keyboardHost, /isAndroidWorkletsTeardownSafe\(\)[\s\S]{0,400}<AndroidKeyboardInsetHostNative>/);

  // 3. ShakeToReportBugHost guards the Reanimated sensor fallback the same way.
  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  assert.match(
    shakeHost,
    /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return UNAVAILABLE_SHAKE_SENSOR;\s*\}/,
  );
  const shakeGuardIdx = shakeHost.indexOf("Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()");
  const shakeFallbackIdx = shakeHost.indexOf('return reanimatedFallback;', shakeGuardIdx);
  assert.ok(shakeGuardIdx > 0 && shakeFallbackIdx > shakeGuardIdx, 'Shake guard must sit before the Reanimated fallback return');

  // 4. Native bridges export workletsTeardownSafe on both Android and iOS.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /constants\["workletsTeardownSafe"\] = true/);
  assert.match(bridgePlugin, /@"workletsTeardownSafe": @YES,/);

  // 5. The teardown patch destroys a failed sensor init via setter.resetNative().
  const teardownPatch = readSource('scripts/patch-reanimated-android-teardown.js');
  assert.match(teardownPatch, /function patchReanimatedSensorContainer\(source\) \{/);
  assert.match(teardownPatch, /const hasInitFailureCleanup = source\.includes\('setter\.resetNative\(\)'\);/);
  const containerStart = teardownPatch.indexOf('function patchReanimatedSensorContainer(source) {');
  assert.ok(containerStart > 0);
  const containerSlice = teardownPatch.slice(containerStart, containerStart + 3000);
  assert.match(containerSlice, /setter\.resetNative\(\)/);

  // 6. Per-tick SVG charts skip gradient definitions on Android and use solid
  //    area fills there instead of churning a new gradient every tick.
  const svgCases: Array<{ rel: string; solid: RegExp }> = [
    {
      rel: 'src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{bidAreaPath\} fill=\{resolvedBidColor\} fillOpacity=\{isDark \? 0\.16 : 0\.1\}/,
    },
    {
      rel: 'src/features/modify-position/MiniTickChart.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{bidAreaPath\} fill=\{palette\.bidColor\} fillOpacity=\{isDark \? 0\.13 : 0\.1\}/,
    },
    {
      rel: 'src/features/trade/OrderTypePreviewCard.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{areaPath\} fill=\{T\.accent\} fillOpacity=\{0\.28\}/,
    },
    {
      rel: 'src/features/news/components/NewsEditorialArtwork.tsx',
      solid: /Platform\.OS === 'android'[\s\S]*?<Path d=\{chart\.areaPath\} fill=\{theme\.strokeColor\} fillOpacity=\{theme\.areaTopOpacity\}/,
    },
  ];
  for (const { rel, solid } of svgCases) {
    const svgSource = readSource(rel);
    assert.match(
      svgSource,
      /Platform\.OS !== 'android' \? \([\s\S]*?<(?:Svg)?LinearGradient/,
      `${rel} must skip its SVG gradient definitions on Android`,
    );
    assert.match(svgSource, solid, `${rel} must use a solid fill with opacity on Android`);
    assert.match(svgSource, /fill=(?:\{`url\(#|'url\(#)/, `${rel} must keep the gradient fill on non-Android platforms`);
  }
});

// =============================================================================
// 22. Sentry #7909050879 / #7909087773 / #7909094734 — Android Background ANRs
// =============================================================================

test('Sentry #7909050879/#7909087773/#7909094734: Android background work is deferred/staggered/skipped behind closed-state guards and WebView pause uses the V3 cached WeakReference list', () => {
  // 1. useAppForeground defers only the Android true -> false React broadcast by 400ms.
  const foreground = readSource('src/hooks/useAppForeground.ts');
  assert.match(foreground, /const ANDROID_BACKGROUND_REACT_DEFER_MS = 400;/);
  assert.match(
    foreground,
    /if \(Platform\?\.OS !== 'android'\) \{[\s\S]{0,300}reactForeground = false;/,
    'iOS/web must keep publishing background immediately',
  );
  assert.match(
    foreground,
    /if \(transitioned && reactForeground === true && androidBackgroundTimer === null\) \{\s*androidBackgroundTimer = setTimeout\(publishBackgroundToReact, ANDROID_BACKGROUND_REACT_DEFER_MS\);/,
  );

  // 2. AppProviders defers the Android background cache trim by 1200ms.
  const providers = readSource('src/state/providers/AppProviders.tsx');
  assert.match(providers, /const ANDROID_BACKGROUND_TRIM_DEFER_MS = 1200;/);
  assert.match(providers, /\}, ANDROID_BACKGROUND_TRIM_DEFER_MS\);/);

  // 3. DeferredRouteMount staggers Android background releases per mount.
  const deferredMount = readSource('src/ui/components/DeferredRouteMount.tsx');
  assert.match(deferredMount, /backgroundReleaseStaggerRef\.current = 150 \+ \(deferredRouteMountInstanceCounter % 6\) \* 120;/);
  assert.match(
    deferredMount,
    /if \(reason === 'background' && Platform\.OS === 'android'\) \{[\s\S]{0,800}backgroundReleaseTimerRef\.current = setTimeout\(/,
  );

  // 4. TradePositionRow uses a single shared module-level AppState listener.
  const tradeRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  assert.match(tradeRow, /let sharedRowAppStateSub: \{ remove: \(\) => void \} \| null = null;/);
  assert.match(tradeRow, /function attachSharedRowAppStateListener\(\): void \{/);
  assert.match(tradeRow, /sharedRowAppStateSub = AppState\.addEventListener\('change',/);
  assert.equal(
    (tradeRow.match(/AppState\.addEventListener/g) ?? []).length,
    1,
    'TradePositionRow must register exactly one shared AppState listener for all rows',
  );

  // 5. ActionSheet skips background animation commits when already parked closed.
  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(
    actionSheet,
    /if \(\s*!reactVisibleRef\.current &&\s*retainedVisualOwnerRef\.current === null &&\s*!closeAnimationRunningRef\.current &&\s*hostHiddenImperativelyRef\.current\s*\) \{\s*return;/,
  );
  assert.match(
    actionSheet,
    /AppState\.addEventListener\('change', \(state\) => \{\s*if \(state === 'background'\) \{\s*cancelMt5Animations\(\);/,
  );

  // 6. SidebarDrawer skips background commits when already parked closed.
  const sidebarDrawer = readSource('src/ui/components/SidebarDrawer.tsx');
  assert.match(
    sidebarDrawer,
    /const isAlreadyParkedClosed =[\s\S]{0,400}!animatedVisibleRef\.current &&[\s\S]{0,200}!isClosingRef\.current &&[\s\S]{0,200}!isDrawerOpenShared\.value &&[\s\S]{0,200}translateX\.value === closedTranslateXRef\.current;/,
  );
  assert.match(sidebarDrawer, /if \(!isAlreadyParkedClosed\) \{[\s\S]{0,300}snapClosedForNavigation\(\);/);

  // 7. ChartTapRadialMenu skips the background native write when already hidden.
  const radialMenu = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  assert.match(radialMenu, /const hadOpen = parentOpenAnchorRef\.current !== null \|\| nativeOpenedAnchorRef\.current !== null;/);
  assert.match(radialMenu, /Closed and already hidden: skip the native write entirely/);
  const suspendIdx = radialMenu.indexOf("phase === 'suspend'");
  assert.ok(suspendIdx > 0);
  assert.match(
    radialMenu.slice(suspendIdx, suspendIdx + 1200),
    /if \(hadOpen\) \{\s*layerRef\.current\?\.setNativeProps\(/,
  );

  // 8. otaUpdates never reveals the modal while not active.
  const ota = readSource('src/utils/otaUpdates.ts');
  assert.match(
    ota,
    /const revealAvailableModal = useCallback\(\(\) => \{[\s\S]{0,500}if \(AppState\.currentState !== 'active'\) \{[\s\S]{0,400}pendingRevealRef\.current = true;\s*return;/,
  );

  // 9. Native V3 lifecycle pauses only the cached WeakReference WebViews in
  //    onPause, with zero recursive decorView traversal there.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /const WEBVIEW_LIFECYCLE_V3_MARKER = 'rtx5-webview-lifecycle-v3';/);
  assert.match(bridgePlugin, /private val rtx5CachedWebViews = java\.util\.ArrayList<java\.lang\.ref\.WeakReference<android\.webkit\.WebView>>\(4\)/);
  const v3PauseIdx = bridgePlugin.indexOf('override fun onPause() {');
  assert.ok(v3PauseIdx > 0);
  const v3PauseEnd = bridgePlugin.indexOf('override fun onResume() {', v3PauseIdx);
  assert.ok(v3PauseEnd > v3PauseIdx);
  const v3PauseSlice = bridgePlugin.slice(v3PauseIdx, v3PauseEnd);
  assert.match(v3PauseSlice, /setCachedWebViewsPaused\(true\)/);
  assert.doesNotMatch(
    v3PauseSlice,
    /collectAttachedWebViews|getChildAt|decorView/,
    'V3 onPause must not walk the decorView tree',
  );
});

// =============================================================================
// 23. Sentry #7909112570 / #7910038327 — configureYogaTree / appendChild null node
// =============================================================================

test('Sentry #7909112570/#7910038327: FastTabNavigator only imperatively reveals Fabric-committed routes and ChartScreen guards the fullscreen min height against non-finite values', () => {
  const fastTabs = readSource('src/ui/navigation/FastTabNavigator.tsx');
  assert.match(fastTabs, /const committedRouteKeysRef = useRef<Set<string>>\(new Set\(\)\);/);
  const committedIdx = fastTabs.indexOf('useLayoutEffect(() => {', fastTabs.indexOf('committedRouteKeysRef'));
  assert.ok(committedIdx > 0, 'Committed-route tracking must live in a layout effect');
  assert.match(
    fastTabs.slice(committedIdx, committedIdx + 400),
    /committedRouteKeysRef\.current\.add\(route\.key\);/,
  );
  const applyIdx = fastTabs.indexOf('const applyNativeVisualRouteNow = useCallback(');
  assert.ok(applyIdx > 0);
  assert.match(
    fastTabs.slice(applyIdx, applyIdx + 2000),
    /if \(!committedRouteKeysRef\.current\.has\(nextRouteKey\)\) \{\s*return;\s*\}/,
  );

  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(
    chart,
    /const fullscreenChartMinHeight = Math\.max\(\s*1,\s*Number\.isFinite\(chartTradeSheetHostHeight\) && chartTradeSheetHostHeight > 0[\s\S]{0,500}Number\.isFinite\(screenHeight\)[\s\S]{0,300}Number\.isFinite\(safeInsets\.top\)[\s\S]{0,300}Number\.isFinite\(safeInsets\.bottom\)/,
  );
});

// =============================================================================
// 24. Sentry #7903032228 — iOS App Hang (fully blocked and non-fully blocked)
// =============================================================================

test('Sentry #7903032228: iOS AppHang tracking pauses in background and resumes after settle, OTA/AppProviders/TradeSoundHost/Chart defer their resume bursts, and no touched production file hardcodes a device', () => {
  // 1. sentry.ts exports the pause/resume helpers and keeps the 5s watchdog on.
  const sentry = readSource('src/services/sentry.ts');
  assert.match(sentry, /enableAppHangTracking:\s*true,/);
  assert.match(sentry, /appHangTimeoutInterval:\s*5,/);
  assert.match(sentry, /export const pauseSentryAppHangTracking = \(\): void => \{/);
  assert.match(sentry, /export const resumeSentryAppHangTracking = \(\): void => \{/);
  assert.match(sentry, /Sentry\.pauseAppHangTracking\(\)/);
  assert.match(sentry, /Sentry\.resumeAppHangTracking\(\)/);

  // 2. app/_layout.tsx pauses on iOS background and resumes 900ms after active.
  const layout = readSource('app/_layout.tsx');
  assert.match(layout, /pauseSentryAppHangTracking,\s*resumeSentryAppHangTracking,/);
  assert.match(
    layout,
    /if \(nextAppState === 'background'\) \{[\s\S]{0,300}pauseSentryAppHangTracking\(\);/,
  );
  assert.match(
    layout,
    /if \(nextAppState === 'active'\) \{[\s\S]{0,600}resumeTimer = setTimeout\(\(\) => \{[\s\S]{0,400}resumeSentryAppHangTracking\(\);[\s\S]{0,200}\}, 900\);/,
  );

  // 3. otaUpdates routes NetInfo retry checks through foregroundCheckTimer.
  const ota = readSource('src/utils/otaUpdates.ts');
  const netInfoIdx = ota.indexOf('NetInfo.addEventListener((state) => {');
  assert.ok(netInfoIdx > 0);
  const netInfoSlice = ota.slice(netInfoIdx, netInfoIdx + 1800);
  const netInfoTimerIdx = netInfoSlice.indexOf('foregroundCheckTimer = setTimeout(');
  const netInfoRetryIdx = netInfoSlice.indexOf("void checkForAvailableUpdate('retry');");
  assert.ok(
    netInfoTimerIdx > 0 && netInfoRetryIdx > netInfoTimerIdx,
    'NetInfo retry must run inside foregroundCheckTimer, never synchronously',
  );
  assert.match(netInfoSlice, /if \(AppState\.currentState !== 'active'\) \{\s*return;\s*\}/);

  // 4. AppProviders defers iOS lifecycle-aborted query recovery on resume.
  const providers = readSource('src/state/providers/AppProviders.tsx');
  assert.match(
    providers,
    /const scheduleIosResumeRecovery = \(\) => \{[\s\S]{0,600}iosResumeRecoverTimer = setTimeout\(\(\) => \{[\s\S]{0,400}void recoverLifecycleAbortedActiveQueries\(appQueryClient\)[\s\S]{0,200}\}, 350\);/,
  );
  assert.match(
    providers,
    /if \(Platform\.OS === 'ios'\) \{[\s\S]{0,400}scheduleIosResumeRecovery\(\);/,
  );

  // 5. TradeSoundHost defers iOS foreground-resume pending unmount/recovery.
  const soundHost = readSource('src/ui/components/TradeSoundHost.tsx');
  const soundResumeIdx = soundHost.indexOf("pendingIdleUnmountRef.current || pendingProcessRecoveryRef.current) && Platform.OS === 'ios'");
  assert.ok(soundResumeIdx > 0);
  const soundResumeSlice = soundHost.slice(soundResumeIdx, soundResumeIdx + 1800);
  const soundTimerIdx = soundResumeSlice.indexOf('iosResumeTeardownTimerRef.current = setTimeout(');
  assert.ok(soundTimerIdx > 0, 'iOS resume teardown must be timer-deferred');
  assert.match(soundResumeSlice.slice(soundTimerIdx), /pendingIdleUnmountRef\.current = false;[\s\S]{0,400}setMounted\(false\);/);
  assert.match(soundResumeSlice.slice(soundTimerIdx), /pendingProcessRecoveryRef\.current = false;/);
  assert.match(soundResumeSlice, /\}, 1000\);/);

  // 6. ChartScreen defers the foreground-resume refresh/recovery burst.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chart, /if \(!wasBackgrounded\) \{\s*return;\s*\}/);
  const chartTimerIdx = chart.indexOf('deferredForegroundOverlayRefreshTimerRef.current = setTimeout(');
  assert.ok(chartTimerIdx > 0);
  const chartSlice = chart.slice(chartTimerIdx, chartTimerIdx + 700);
  const chartRefreshIdx = chartSlice.indexOf('refreshShowOnChartSources();');
  const chartRecoverIdx = chartSlice.indexOf('requestChartViewportRecovery(');
  assert.ok(
    chartRefreshIdx > 0 && chartRecoverIdx > chartRefreshIdx,
    'Foreground-resume refresh and viewport recovery must run inside the deferred timer',
  );
  assert.match(chartSlice, /paintCanonicalLiveTickRef\.current\?\.\(true\);/);
  assert.match(chartSlice, /\}, 450\);/);

  // 7. Zero hardcoded device models, chipsets, or OS versions in every
  //    production file touched by sections 21-24 above.
  const devicePattern = /23076RA4BC|moto g\(9\)|itel C671L|TB336FU|21091116I|2312DRA50I|MT6855|PowerVR|iPhone 14 Plus|26\.6\.2/i;
  for (const relPath of [
    'src/utils/workletsTeardownSafety.ts',
    'src/ui/components/AndroidKeyboardInsetHost.tsx',
    'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx',
    'withRtx5BinaryTcpBridge.js',
    'scripts/patch-reanimated-android-teardown.js',
    'src/features/trade/OrderTickExecutionGraph/OrderTickExecutionGraph.tsx',
    'src/features/modify-position/MiniTickChart.tsx',
    'src/features/trade/OrderTypePreviewCard.tsx',
    'src/features/news/components/NewsEditorialArtwork.tsx',
    'src/hooks/useAppForeground.ts',
    'src/state/providers/AppProviders.tsx',
    'src/ui/components/DeferredRouteMount.tsx',
    'src/ui/components/TradePositionRow/TradePositionRow.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/ui/components/SidebarDrawer.tsx',
    'src/features/chart/components/ChartTapRadialMenu.tsx',
    'src/utils/otaUpdates.ts',
    'src/ui/navigation/FastTabNavigator.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/services/sentry.ts',
    'app/_layout.tsx',
    'src/ui/components/TradeSoundHost.tsx',
  ]) {
    assert.doesNotMatch(
      readSource(relPath),
      devicePattern,
      `${relPath} must apply universally and never hardcode a device model, chipset, or OS version`,
    );
  }
});

// =============================================================================
// 25. Sentry #7910219835 (RTX5-MOBILE-23) — Expo Router Imperative Router Guard
// =============================================================================

test('Sentry #7910219835: navigation.ts provides unbound-router safe wrappers with single-latest TTL queue, _layout flushes on mount, and critical press paths avoid bare singleton throws', () => {
  const nav = readSource('src/utils/navigation.ts');
  assert.match(nav, /export function isExpoRouterNotReadyError\(error: unknown\): boolean/);
  assert.match(nav, /imperative router is unavailable\|before mounting the Root Layout\|outside the Expo Router root/i);
  assert.match(nav, /const PENDING_NAV_TTL_MS = 3000;/);
  assert.match(nav, /export function flushPendingNavigation\(\): void/);
  assert.match(nav, /export function safeRouterNavigate\(/);
  assert.match(nav, /export function safeRouterPush\(/);
  assert.match(nav, /export function safeRouterReplace\(/);
  assert.match(nav, /export function safeRouterDismiss\(/);
  assert.match(nav, /export function safeRouterDismissTo\(/);
  assert.match(nav, /export function safeRouterSetParams\(/);
  // safeRouterBack fallback must go through safeRouterReplace so all back callers are safe when unbound.
  const backStart = nav.indexOf('export function safeRouterBack(');
  const backEnd = nav.indexOf('let cancelPendingBackNavigation', backStart);
  assert.ok(backStart > 0 && backEnd > backStart);
  assert.match(nav.slice(backStart, backEnd), /safeRouterReplace\(router, fallbackHref\);/);
  // Suspend lifecycle must drop queued forward navigation alongside pending back pops.
  assert.match(nav, /if \(phase === 'suspend'\) \{[\s\S]{0,250}dropPendingNavigation\(\);/);

  // Root layout flushes any queued navigation intent after <Stack> commits.
  const layout = readSource('app/_layout.tsx');
  assert.match(layout, /flushPendingNavigation/);
  assert.match(layout, /useEffect\(\(\) => \{\s*flushPendingNavigation\(\);\s*\}, \[\]\);/);

  // Critical forward-navigation press sites use safe wrappers instead of bare throws.
  const tradeHandler = readSource('src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts');
  assert.match(tradeHandler, /safeRouterNavigate\(router,\s*\{[\s\S]{0,120}pathname:\s*'\/trade\/order-ticket'/);
  assert.doesNotMatch(tradeHandler, /\brouter\.navigate\(/);

  const chartWeb = readSource('src/features/chart/ChartScreen.web.tsx');
  assert.match(chartWeb, /safeRouterNavigate\(router,\s*\{[\s\S]{0,120}pathname:\s*'\/trade\/order-ticket'/);

  const tradeIos = readSource('src/features/trade/TradeScreen/TradeIosLayout.tsx');
  assert.match(tradeIos, /safeRouterPush\(router,/);
  assert.doesNotMatch(tradeIos, /\brouter\.(?:push|navigate|replace)\(/);

  const tradeScreen = readSource('src/features/trade/TradeScreen/TradeScreen.tsx');
  assert.match(tradeScreen, /safeRouterNavigate\(router,/);
  assert.match(tradeScreen, /safeRouterPush\(router,/);

  const positionRow = readSource('src/ui/components/TradePositionRow/TradePositionRow.tsx');
  assert.match(positionRow, /safeRouterPush\(router,/);
  assert.doesNotMatch(positionRow, /\brouter\.(?:push|navigate|replace)\(/);

  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(quotesScreen, /safeRouterPush\(router,\s*\{\s*pathname:\s*'\/trade\/order-ticket'/);

  const pendingOrders = readSource('src/features/trade/PendingOrdersSection.tsx');
  assert.match(pendingOrders, /safeRouterPush\(router,\s*\{[\s\S]{0,120}pathname:\s*'\/trade\/pending-order'/);

  const modifyPosition = readSource('src/features/trade/ModifyPositionScreen.tsx');
  assert.match(modifyPosition, /safeRouterSetParams\(router,\s*\{\s*positionId:\s*nextPositionId\s*\}\)/);

  const sidebar = readSource('src/ui/components/SidebarDrawer.tsx');
  assert.match(sidebar, /safeRouterPush\(router,/);
  assert.match(sidebar, /safeRouterNavigate\(router,/);
  assert.match(sidebar, /safeRouterReplace\(router,/);
  assert.match(sidebar, /safeRouterDismissTo\(router,/);
  assert.doesNotMatch(sidebar, /\brouter\.(?:push|navigate|replace|dismissTo)\(/);
});

// =============================================================================
// 26. Sentry #7909888395 (RTX5-MOBILE-1Y) — Android CannotDeliverBroadcastException
// =============================================================================

test('Sentry #7909888395: Rtx5DeviceAudioModule uses LifecycleEventListener pause/resume and a dedicated HandlerThread receiver in both plugin template and generated Kotlin', () => {
  const pluginSource = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(pluginSource, /RTX5-DEVICE-AUDIO-LIFECYCLE-V2/);
  assert.match(pluginSource, /LifecycleEventListener/);
  assert.match(pluginSource, /HandlerThread\("Rtx5DeviceAudioReceiver"\)/);
  assert.match(pluginSource, /registerReceiver\(audioStateReceiver,\s*filter,\s*null,\s*handler,\s*Context\.RECEIVER_NOT_EXPORTED\)/);
  assert.match(pluginSource, /registerReceiver\(audioStateReceiver,\s*filter,\s*null,\s*handler\)/);
  assert.match(pluginSource, /override fun onHostPause\(\)[\s\S]{0,120}unregisterAudioReceivers\(\)/);
  assert.match(pluginSource, /override fun onHostResume\(\)[\s\S]{0,220}registerAudioReceivers\(\)/);
  assert.match(pluginSource, /override fun onHostDestroy\(\)[\s\S]{0,120}unregisterAudioReceivers\(\)/);
  assert.match(pluginSource, /removeLifecycleEventListener\(this\)/);
  assert.match(pluginSource, /quitSafely\(\)/);

  // If the generated Android Kotlin module exists locally, assert it stays in sync.
  const ktPath = resolve(process.cwd(), 'android/app/src/main/java/com/rtx5/app/Rtx5DeviceAudioModule.kt');
  if (existsSync(ktPath)) {
    const ktSource = readFileSync(ktPath, 'utf8');
    assert.match(ktSource, /RTX5-DEVICE-AUDIO-LIFECYCLE-V2/);
    assert.match(ktSource, /HandlerThread\("Rtx5DeviceAudioReceiver"\)/);
    assert.match(ktSource, /override fun onHostPause\(\)[\s\S]{0,120}unregisterAudioReceivers\(\)/);
    assert.match(ktSource, /override fun onHostResume\(\)[\s\S]{0,220}registerAudioReceivers\(\)/);
    assert.match(ktSource, /quitSafely\(\)/);
  }
});

// =============================================================================
// 27. Sentry #7910243580 (RTX5-MOBILE-24) — Low-Tier PreAllocateView Transform ANR
// =============================================================================

test('Sentry #7910243580: SidebarDrawer, ActionSheet, DeferredTabRetainedHosts, and ChartTapRadialMenu gate speculative transform-heavy mounts on confirmed high-RAM or first open', () => {
  const sidebar = readSource('src/ui/components/SidebarDrawer.tsx');
  assert.match(sidebar, /hasConfirmedHighRamDevice/);
  assert.match(sidebar, /const renderDrawerBody = hasConfirmedHighRam \|\| interactive;/);

  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(actionSheet, /hasConfirmedHighRamDevice/);
  assert.match(actionSheet, /const shouldKeepActionSheetHostMounted = \(\) =>\s*ACTION_SHEET_KEEP_HOST_MOUNTED && hasConfirmedHighRamDevice\(\);/);
  assert.match(actionSheet, /const keepHostMounted = ACTION_SHEET_KEEP_HOST_MOUNTED && hasConfirmedHighRam;/);

  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const deferredTabStart = tabsLayout.indexOf('const DeferredTabRetainedHosts =');
  assert.ok(deferredTabStart > 0);
  const deferredTabSlice = tabsLayout.slice(deferredTabStart, deferredTabStart + 2600);
  assert.match(deferredTabSlice, /hasConfirmedHighRamDevice/);
  assert.match(deferredTabSlice, /hasConfirmedHighRam \? 80 : 280/);
  assert.match(deferredTabSlice, /\{hasConfirmedHighRam \|\| mountStage >= 2 \? <QuotesSymbolActionSheetHost \/> : null\}/);

  const radial = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
  assert.match(radial, /const applyItemTransforms = visible \|\| hasOpenedOnce;/);
  assert.match(
    radial,
    /applyItemTransforms\s*\?\s*\{\s*transform:\s*\[\{\s*rotate:\s*getRadialTextRotation\(item\.angle\)\s*\}\]\s*\}\s*:\s*null/,
  );
});

// =============================================================================
// 28. Sentry #7910038515 (RTX5-MOBILE-21) — Android OTA Reload ReactInstance SIGSEGV
// =============================================================================

test('Sentry #7910038515: OTA check/reload share one global lock with foreground guard, Android post-catch settle, full socket suspension, and non-orphaning quiesce timeout', () => {
  const otaReload = readSource('src/utils/otaReload.ts');
  assert.match(otaReload, /export function runSharedOtaReload\(/);
  assert.match(otaReload, /export function runSharedOtaCheck</);
  assert.match(otaReload, /export function isSharedOtaReloadInFlight\(/);
  assert.match(otaReload, /export async function waitForForegroundBeforeOtaReload\(/);

  // All three OTA subsystems must route checks and reloads through the shared coordinators.
  const errorBoundary = readSource('src/ui/components/ErrorBoundary.tsx');
  assert.match(errorBoundary, /Platform\.OS === 'android' \? 2600 : 1500/);
  assert.match(errorBoundary, /Platform\.OS === 'android' \? 2400 : 1400/);
  assert.match(errorBoundary, /await waitForForegroundBeforeOtaReload\(\);/);
  assert.match(errorBoundary, /runSharedOtaReload\(\(\) => Updates\.reloadAsync\(\)\)/);
  assert.match(errorBoundary, /runSharedOtaCheck\(\(\) => Updates\.checkForUpdateAsync\(\)\)/);
  assert.match(errorBoundary, /if \(!canInstallOtaFromBoundary\(\) \|\| this\.autoCheckInFlight \|\| this\.state\.installStatus === 'working'\)/);
  assert.match(errorBoundary, /this\.autoCheckDelayTimer = setTimeout\(\(\) => \{[\s\S]{0,120}this\.autoCheckAndApplyOtaFix\(\);[\s\S]{0,40}\}, 1200\);/);

  const otaUpdates = readSource('src/utils/otaUpdates.ts');
  assert.match(otaUpdates, /runSharedOtaReload\(\(\) => Updates\.reloadAsync\(\)\)/);
  assert.match(otaUpdates, /runSharedOtaCheck\(\(\) => Updates\.checkForUpdateAsync\(\)\)/);
  assert.match(otaUpdates, /await waitForForegroundBeforeOtaReload\(\{/);

  const crashRecovery = readSource('src/utils/otaCrashRecovery.ts');
  assert.match(crashRecovery, /runSharedOtaCheck\(/);
  assert.match(crashRecovery, /runSharedOtaReload\(/);
  assert.match(crashRecovery, /waitForForegroundBeforeOtaReload/);

  // otaSessionQuiesce must give Android a real teardown settle, stop public/depth sockets,
  // isolate per-service teardowns, and abort remaining steps if the timeout fires.
  const quiesce = readSource('src/utils/otaSessionQuiesce.ts');
  assert.match(quiesce, /export const OTA_ANDROID_NATIVE_TEARDOWN_SETTLE_MS = 650;/);
  assert.match(quiesce, /waitForTwoAnimationFrames/);
  assert.match(quiesce, /if \(timedOut\) return;/);
  assert.match(quiesce, /orrnnDemoPublicMarketSocket\.suspend\(\)/);
  assert.match(quiesce, /suspendAllDepthSockets\(\)/);
  assert.match(quiesce, /resumeAllDepthSockets\(\)/);

  // Public market socket exposes public suspend(), depth exposes suspend/resume, and
  // binary fast-lane socket nulls handlers before close().
  const publicSocket = readSource('src/api/ws/publicMarketSocketCore.ts');
  assert.match(publicSocket, /public suspend\(\): void/);

  const depth = readSource('src/api/depth.ts');
  assert.match(depth, /export function suspendAllDepthSockets\(\): void/);
  assert.match(depth, /export function resumeAllDepthSockets\(\): void/);

  const binaryClient = readSource('src/api/binaryTcpOrderClient.ts');
  const resetIdx = binaryClient.indexOf('export function resetBinaryOrderFastLaneSocket(): void');
  assert.ok(resetIdx > 0);
  const resetSlice = binaryClient.slice(resetIdx, resetIdx + 900);
  assert.match(resetSlice, /current\.ws\.onopen = null;[\s\S]{0,140}current\.ws\.onclose = null;[\s\S]{0,120}current\.ws\?\.close\(\)/);
});

// =============================================================================
// 29. Sentry #7910029768 (RTX5-MOBILE-1Z) — Quotes Depth Flattening & Batch 3 Universal Guard
// =============================================================================

test('Sentry #7910029768: QuotesScreen folds redundant inner screen wrapper and Batch 3 production files never hardcode device models, chipsets, or OS build IDs', () => {
  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(
    quotes,
    /<Screen noBottomInset style=\{\{\s*backgroundColor:\s*'transparent',\s*flex:\s*1,\s*paddingTop:\s*0\s*\}\}>/,
  );
  assert.doesNotMatch(quotes, /<View style=\{\[s\.screen,\s*\{\s*paddingTop:\s*0\s*\}\]\}>/);

  const batch3DevicePattern = /AGM_Note_N1|Spreadtrum|T606|V2351|MT6835|CPH2681|moto g54|PD2357BF|BP2A/i;
  for (const relPath of [
    'src/utils/navigation.ts',
    'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts',
    'src/features/chart/ChartScreen.web.tsx',
    'src/features/trade/TradeScreen/TradeIosLayout.tsx',
    'src/features/trade/TradeScreen/TradeScreen.tsx',
    'src/ui/components/TradePositionRow/TradePositionRow.tsx',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/trade/PendingOrdersSection.tsx',
    'src/features/trade/ModifyPositionScreen.tsx',
    'src/ui/components/SidebarDrawer.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'app/(tabs)/_layout.tsx',
    'src/features/chart/components/ChartTapRadialMenu.tsx',
    'app/_layout.tsx',
    'withRtx5BinaryTcpBridge.js',
    'src/utils/otaReload.ts',
    'src/utils/otaSessionQuiesce.ts',
    'src/utils/otaUpdates.ts',
    'src/utils/otaCrashRecovery.ts',
    'src/ui/components/ErrorBoundary.tsx',
    'src/api/ws/publicMarketSocketCore.ts',
    'src/api/depth.ts',
    'src/api/binaryTcpOrderClient.ts',
  ]) {
    assert.doesNotMatch(
      readSource(relPath),
      batch3DevicePattern,
      `${relPath} must apply universally and never hardcode a device model, chipset, or OS build ID`,
    );
  }
});

// =============================================================================
// 30. Sentry Production Wave (RTX5-MOBILE-2C / 2B / B / G / E / 25 / 2A / 3 / C)
//     OTA v1.40.4 foreground de-bursting + silent-prefetch gate, Android
//     worklets teardown render gate, and iOS AppHang / status-probe / inset
//     hardening (Native Builds #103+ / #44+).
// =============================================================================

test('RTX5-MOBILE-B (#7901227642) & RTX5-MOBILE-G (#7903028523): ShakeToReportBugHost render-gates the Reanimated sensor on Android worklets teardown safety and the teardown patch synchronizes SensorSetter resetNative/safeSensorSetter', () => {
  // 1. Explicit render-side gate immediately before <ReanimatedShakeMotionSensor />:
  //    an OTA bundle minted by an older embedded binary must never mount the sensor
  //    on an unsafe Android build, even before any hook-level fallback runs.
  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  const gateIdx = shakeHost.indexOf("(Platform.OS !== 'android' || isAndroidWorkletsTeardownSafe())");
  const sensorIdx = shakeHost.indexOf('<ReanimatedShakeMotionSensor', gateIdx);
  assert.ok(gateIdx > 0 && sensorIdx > gateIdx, 'Render gate must sit before <ReanimatedShakeMotionSensor />');
  assert.match(
    shakeHost.slice(Math.max(0, gateIdx - 200), sensorIdx),
    /sensorGeneration > 0 && \(Platform\.OS === 'android' \|\| Platform\.OS === 'ios'\) && \(Platform\.OS !== 'android' \|\| isAndroidWorkletsTeardownSafe\(\)\)/,
  );
  // The hook-level fallback guard from section 21 stays intact alongside it.
  assert.match(
    shakeHost,
    /if \(Platform\.OS === 'android' && !isAndroidWorkletsTeardownSafe\(\)\) \{\s*return UNAVAILABLE_SHAKE_SENSOR;\s*\}/,
  );

  // 2. Teardown patch: SensorSetter.destroy paths are synchronized end to end.
  const teardownPatch = readSource('scripts/patch-reanimated-android-teardown.js');
  assert.match(teardownPatch, /@Synchronized fun resetNative\(\) \{/);
  assert.match(teardownPatch, /mHybridData\.resetNative\(\)/);
  assert.match(teardownPatch, /@Synchronized fun safeSensorSetter\(value: FloatArray, orientationDegrees: Int\) \{/);
  assert.match(teardownPatch, /setter\.safeSensorSetter\(data, orientationDegrees\)/);
  assert.match(teardownPatch, /'SensorSetter resetNative',\s*patchSensorSetter,/);
  assert.match(teardownPatch, /'ReanimatedSensorListener safeSensorSetter',/);
});

function loadOtaUpdatesModuleInNode() {
  const source = readSource('src/utils/otaUpdates.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  const breadcrumbs: Array<{ message?: string; category?: string; data?: Record<string, unknown> }> = [];
  const modExports: Record<string, unknown> = {};
  const modObj = { exports: modExports };

  runInNewContext(transpiled, {
    exports: modExports,
    module: modObj,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    process,
    require: (specifier: string) => {
      switch (specifier) {
        case 'react':
          return {
            useCallback: (fn: unknown) => fn,
            useEffect: () => undefined,
            useRef: (value: unknown) => ({ current: value }),
            useState: (value: unknown) => [value, () => undefined],
          };
        case 'react-native':
          return {
            AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
            Platform: { OS: 'android' },
          };
        case '@react-native-community/netinfo':
          return {
            __esModule: true,
            default: { addEventListener: () => () => undefined, fetch: async () => ({ isConnected: true }) },
          };
        case 'expo-constants':
          return { __esModule: true, default: { expoConfig: { extra: {} } } };
        case 'expo-updates':
          return {};
        case './otaReload':
          return {
            createOtaReloadCoordinator: () => ({}),
            runSharedOtaCheck: (fn: () => unknown) => fn(),
            runSharedOtaReload: (fn: () => unknown) => fn(),
            waitForForegroundBeforeOtaReload: async () => undefined,
          };
        case './otaSessionQuiesce':
          return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
        case '../config/appDisplayVersion':
          return { APP_DISPLAY_VERSION: '1.40.4' };
        case './startupDiagnostics':
          return { logStartupDiagnostic: () => undefined, serializeStartupError: (error: unknown) => String(error) };
        case '@sentry/react-native':
          return { addBreadcrumb: (breadcrumb: (typeof breadcrumbs)[number]) => { breadcrumbs.push(breadcrumb); } };
        default:
          throw new Error(`Unexpected require in otaUpdates VM test: ${specifier}`);
      }
    },
  });

  return {
    breadcrumbs,
    exports: modObj.exports as {
      OTA_CHECK_TIMEOUT_MS: number;
      OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT: number;
      OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES: number;
      withOtaCheckWatchdog: <T>(promise: Promise<T>) => Promise<T>;
      resolveOtaCheckRetryLimit: (options?: { platformOs?: string; reason?: string; isLowBandwidth?: boolean }) => number;
      evaluateSilentOtaPrefetchGate: (overrides?: {
        conserving?: boolean;
        isLowBandwidth?: boolean;
        memoryWarningSeen?: boolean;
        freeDiskBytes?: number | null;
      }) => Promise<{ allowed: boolean; reason: string; conserving: boolean }>;
      logOtaPrefetchDecisionBreadcrumb: (decision: { allowed: boolean; reason: string; conserving: boolean }) => void;
      hasSeenOtaSessionMemoryWarning: () => boolean;
    },
  };
}

test('RTX5-MOBILE-2C (#7913799244) / 2B (#7913388802) / 25 (#7910319395) / 2A (#7912661424) / E (#7902292591): otaUpdates silently-prefetch gate defers on conserving, low-bandwidth, session memoryWarning and under 150 MiB free disk, the 15s check watchdog and Android single-attempt retries bound every check, and persistedCandleCache cools down under memory pressure and storage-full', async () => {
  const { breadcrumbs, exports: ota } = loadOtaUpdatesModuleInNode();
  const MiB = 1024 * 1024;

  // Constants pin the shipped budgets.
  assert.equal(ota.OTA_CHECK_TIMEOUT_MS, 15_000);
  assert.equal(ota.OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT, 1);
  assert.equal(ota.OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES, 150 * MiB);

  // Runtime gate matrix (every signal overridden, so no native probe is needed):
  // healthy device stages silently; each distress signal defers with its own reason.
  const allowedDecision = await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: false, memoryWarningSeen: false, freeDiskBytes: 200 * MiB });
  assert.equal(allowedDecision.allowed, true);
  assert.equal(allowedDecision.reason, 'allowed');
  assert.equal(allowedDecision.conserving, false);
  const conservingDecision = await ota.evaluateSilentOtaPrefetchGate({ conserving: true, isLowBandwidth: true, memoryWarningSeen: true, freeDiskBytes: 0 });
  assert.equal(conservingDecision.allowed, false);
  assert.equal(conservingDecision.reason, 'conserving', 'Conserving/low-RAM must win precedence over every other defer signal');
  assert.equal(conservingDecision.conserving, true);
  assert.equal(
    (await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: true, memoryWarningSeen: true, freeDiskBytes: 0 })).reason,
    'low-bandwidth',
  );
  assert.equal(
    (await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: false, memoryWarningSeen: true, freeDiskBytes: 0 })).reason,
    'memory-warning',
  );
  assert.equal(
    (await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: false, memoryWarningSeen: false, freeDiskBytes: 100 * MiB })).reason,
    'low-disk-space',
  );
  // Boundary: exactly 150 MiB free passes (< threshold defers), unknown space fails open.
  assert.equal(
    (await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: false, memoryWarningSeen: false, freeDiskBytes: 150 * MiB })).allowed,
    true,
  );
  assert.equal(
    (await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: false, memoryWarningSeen: false, freeDiskBytes: null })).allowed,
    true,
    'Unknown free disk (probe unavailable) must fail open',
  );
  // Session memory-warning latch fails open when the pressure bus is unavailable.
  assert.equal(ota.hasSeenOtaSessionMemoryWarning(), false);

  // Retry-limit matrix: Android automatic checks get exactly 1 attempt, manual keeps 3.
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'launch' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'foreground' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'retry' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'manual' }), 3);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'ios', reason: 'launch' }), 3);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'manual', isLowBandwidth: true }), 1);

  // Watchdog pass-through: fast results and fast failures settle immediately.
  assert.equal(await ota.withOtaCheckWatchdog(Promise.resolve(42)), 42);
  await assert.rejects(ota.withOtaCheckWatchdog(Promise.reject(new Error('boom'))), /boom/);

  // Breadcrumb: every prefetch decision is recorded PII-free.
  ota.logOtaPrefetchDecisionBreadcrumb({ allowed: false, reason: 'conserving', conserving: true });
  assert.equal(breadcrumbs.length, 1);
  assert.equal(breadcrumbs[0].message, 'ota.prefetch_decision');
  assert.equal(breadcrumbs[0].category, 'ota');
  assert.equal(breadcrumbs[0].data?.reason, 'conserving');
  assert.equal(breadcrumbs[0].data?.allowed, false);

  // Source contracts: launch-check stamp, gated silent entry point, watchdog-wrapped check.
  const otaSource = readSource('src/utils/otaUpdates.ts');
  assert.match(otaSource, /const lastForegroundCheckAtRef = useRef\(0\);/);
  const stampIdx = otaSource.indexOf("if (reason === 'launch' || reason === 'foreground') {");
  const stampCallIdx = otaSource.indexOf('lastForegroundCheckAtRef.current = Date.now();', stampIdx);
  assert.ok(stampIdx > 0 && stampCallIdx > stampIdx, 'Launch/foreground checks must stamp lastForegroundCheckAtRef at check start');
  assert.match(otaSource, /const decision = await evaluateSilentOtaPrefetchGate\(\);[\s\S]{0,200}logOtaPrefetchDecisionBreadcrumb\(decision\);/);
  assert.match(otaSource, /await withOtaCheckWatchdog\(\s*runSharedOtaCheck\(\(\) => Updates\.checkForUpdateAsync\(\)\),\s*\);/);
  assert.match(otaSource, /nowMs - lastForegroundCheckAtRef\.current < OTA_FOREGROUND_CHECK_COOLDOWN_MS/);

  // persistedCandleCache: non-essential writes skip under memory pressure and
  // storage-full failures trip a 5-minute cooldown instead of retry-churning disk.
  const candleCache = readSource('src/domain/candles/state/persistedCandleCache.ts');
  assert.match(candleCache, /export const hasRecentMemoryPressure = \(nowMs: number = Date\.now\(\)\): boolean =>/);
  assert.match(candleCache, /const isPersistedCandleCacheWriteCoolingDown = \(nowMs: number = Date\.now\(\)\): boolean =>\s*hasRecentMemoryPressure\(nowMs\) \|\| nowMs < candleCacheStorageFullCooldownUntilMs;/);
  assert.match(candleCache, /const isStorageFullError = \(error: unknown\): boolean => \{/);
  assert.match(candleCache, /sqlitefull\|database is full\|database full\|disk full\|no space left\|enospc\|storage\.\*full\|quota\.\*exceed/);
  assert.match(candleCache, /if \(isStorageFullError\(error\)\) \{\s*candleCacheStorageFullCooldownUntilMs = Date\.now\(\) \+ CANDLE_CACHE_STORAGE_FULL_COOLDOWN_MS;/);
  const flushIdx = candleCache.indexOf('const flushPersistedEntry = ');
  assert.ok(flushIdx > 0);
  assert.match(
    candleCache.slice(flushIdx, flushIdx + 1600),
    /if \(isPersistedCandleCacheWriteCoolingDown\(\)\) \{\s*clearPersistedCandleCacheSignatures\(\[key\]\);\s*return;\s*\}/,
    'Timer-fired writes during cooldown must be dropped, not written',
  );
});

test('RTX5-MOBILE-2B/25/2A/E foreground de-bursting: Android resume staggers queries (350ms), sockets (120/240ms), Quotes reconnect (250ms), TradeSound reload (1500ms) and ModifyPosition refresh (350ms), ChartScreen coalesces resume injects, and tradingState coalesces at 50ms only while conserving', () => {
  // AppProviders: Android shares the iOS 350ms scheduleIosResumeRecovery deferral
  // instead of recovering lifecycle-aborted queries synchronously at T+0.
  const providers = readSource('src/state/providers/AppProviders.tsx');
  const androidResumeIdx = providers.indexOf("} else if (Platform.OS === 'android') {");
  assert.ok(androidResumeIdx > 0);
  const androidElseIdx = providers.indexOf('} else {', androidResumeIdx);
  const androidResumeSlice = providers.slice(androidResumeIdx, androidElseIdx > androidResumeIdx ? androidElseIdx : androidResumeIdx + 600);
  assert.match(androidResumeSlice, /scheduleIosResumeRecovery\(\);/);
  assert.doesNotMatch(
    androidResumeSlice,
    /void recoverLifecycleAbortedActiveQueries\(appQueryClient\)\.catch/,
    'Android resume must not fire query recovery synchronously at T+0',
  );
  assert.match(
    providers,
    /iosResumeRecoverTimer = setTimeout\(\(\) => \{[\s\S]{0,300}void recoverLifecycleAbortedActiveQueries\(appQueryClient\)[\s\S]{0,120}\}, 350\);/,
  );

  // app/_layout: secondary Android socket resumes stagger at 120/240ms behind
  // an Android-only gate with active + session rechecks at fire time.
  const layout = readSource('app/_layout.tsx');
  assert.match(layout, /const scheduleSecondaryResume = \(resumeSocket: \(\) => void, delayMs: number\) => \{\s*if \(Platform\.OS !== 'android'\) \{\s*resumeSocket\(\);\s*return;\s*\}/);
  assert.match(layout, /scheduleSecondaryResume\(\(\) => wsService\.resume\(\), 120\);/);
  assert.match(layout, /scheduleSecondaryResume\(\(\) => accountWsService\.resume\(\), 240\);/);
  assert.match(layout, /scheduleSecondaryResume\(\(\) => candlesWsService\.resume\(\), 240\);/);

  // QuotesWebSocketService: Android self-reconnect staggers 250ms, rechecked at fire time.
  const quotesWs = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const staggerIdx = quotesWs.indexOf('private scheduleStaggeredResumeReconnect(reconnect: () => void): void {');
  assert.ok(staggerIdx > 0);
  const staggerSlice = quotesWs.slice(staggerIdx, staggerIdx + 900);
  assert.match(staggerSlice, /if \(Platform\.OS === 'android'\) \{[\s\S]{0,400}if \(this\.isAppActive && this\.shouldReconnect && this\.hasActiveDemand\(\)\) \{\s*reconnect\(\);\s*\}[\s\S]{0,120}\}, 250\);/);
  assert.match(staggerSlice, /foregroundResumeReconnectTimer as \{ unref\?: \(\) => void \}\)\.unref\?\.\(\);/);

  // TradeSoundHost: Android resume reload defers 1500ms and never unmounts (#7905666263).
  const soundHost = readSource('src/ui/components/TradeSoundHost.tsx');
  const androidReloadIdx = soundHost.indexOf("pendingIdleUnmountRef.current && Platform.OS === 'android'");
  assert.ok(androidReloadIdx > 0);
  const androidReloadSlice = soundHost.slice(androidReloadIdx, androidReloadIdx + 900);
  assert.match(androidReloadSlice, /androidResumeReloadTimerRef\.current = setTimeout\(\(\) => \{/);
  assert.match(androidReloadSlice, /reloadAndroidAudioWebView\(\);[\s\S]{0,80}\}, 1500\);/);
  assert.doesNotMatch(androidReloadSlice, /setMounted\(false\)/, 'Android resume reload must never unmount the audio WebView');

  // ModifyPositionModal: resume position refresh staggers 350ms, cancelled on background.
  const modifyModal = readSource('src/features/modify-position/ModifyPositionModal.tsx');
  const modifyResumeIdx = modifyModal.indexOf("AppState.addEventListener('change', (nextState) => {", modifyModal.indexOf('resumeRefreshTimer'));
  assert.ok(modifyResumeIdx > 0);
  const modifySlice = modifyModal.slice(modifyResumeIdx, modifyResumeIdx + 900);
  const modifyTimerIdx = modifySlice.indexOf('resumeRefreshTimer = setTimeout(');
  const modifyRefreshIdx = modifySlice.indexOf('.refreshPositions(accountId)');
  assert.ok(modifyTimerIdx > 0 && modifyRefreshIdx > modifyTimerIdx, 'Resume refresh must run inside the 350ms timer');
  assert.match(modifySlice, /\}, 350\);/);

  // ChartScreen: O(N) sanitize fast-path, unchanged-resume full-reload skip, and
  // Android conserving/memoryWarning resume-inject coalescing into one 450ms timer.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chart, /const isChartCandleSeriesSanitized = \([\s\S]{0,400}for \(let index = 0; index < candles\.length; index \+= 1\) \{/);
  assert.match(chart, /\? isChartCandleSeriesSanitized\(candles, \{[\s\S]{0,500}\? \(candles as ReturnType<typeof sanitizeCandlesForChart>\)\s*: sanitizeCandlesForChart\(candles, \{/);
  const skipIdx = chart.indexOf('const skipRedundantFullReload =');
  assert.ok(skipIdx > 0);
  assert.match(
    chart.slice(skipIdx, skipIdx + 500),
    /&& lastInjectedFullReloadSignatureRef\.current === fullReloadSignature;/,
  );
  const deferIdx = chart.indexOf('const deferAndroidResumeInject =');
  assert.ok(deferIdx > 0);
  const deferSlice = chart.slice(deferIdx, deferIdx + 1200);
  assert.match(deferSlice, /Platform\.OS === 'android'\s*&& active\s*&& !isInitialSync\s*&& \(shouldConserveDeviceMemory\(\) \|\| Date\.now\(\) - lastChartMemoryWarningAtRef\.current < 4000\);/);
  assert.match(deferSlice, /deferredAndroidRuntimeResumeTimerRef\.current = setTimeout\(\(\) => \{/);
  assert.match(deferSlice, /\}, 450\);/);

  // tradingState: the 50ms burst coalescer engages only while conserving memory.
  const tradingState = readSource('src/state/tradingState.ts');
  assert.match(
    tradingState,
    /installBurstCoalescedSubscribe\(api, \{ fallbackMs: 50, minNotifyIntervalMs: shouldConserveDeviceMemory\(\) \? 50 : 0 \}\)/,
  );
});

test('RTX5-MOBILE-C (#7901561802) & RTX5-MOBILE-3 (#7881172415): AppHang pauses on iOS inactive/background and after deferred init, resumes 1500ms total past TradeSoundHost recovery, external status probes send Connection: close with 2500ms suppress + shared 60s cooldown + 350ms staggered resume, UIScrollView insets stay disabled, and Native Build #44 guards retry on foreground/scene activation', () => {
  // sentry.ts: right after Sentry.init(...) the deferred-init hole closes by
  // pausing AppHang tracking whenever iOS is not strictly active.
  const sentry = readSource('src/services/sentry.ts');
  const initIdx = sentry.indexOf('Sentry.init({');
  const initPauseIdx = sentry.indexOf('pauseSentryAppHangTracking();', initIdx);
  const otaTagIdx = sentry.indexOf("Sentry.setTag('ota_version'", initIdx);
  assert.ok(initIdx > 0 && initPauseIdx > initIdx && otaTagIdx > initPauseIdx, 'Deferred-init AppHang pause must sit immediately after Sentry.init');
  assert.match(
    sentry.slice(initPauseIdx - 200, initPauseIdx),
    /if \(Platform\.OS === 'ios' && AppState\?\.currentState && AppState\.currentState !== 'active'\) \{/,
  );

  // app/_layout: BOTH iOS inactive and background pause; resume nests 900ms + 600ms
  // (1500ms total, strictly after TradeSoundHost's 1000ms iOS recovery timer).
  const layout = readSource('app/_layout.tsx');
  assert.match(layout, /if \(nextAppState === 'background'\) \{[\s\S]{0,200}pauseSentryAppHangTracking\(\);/);
  assert.match(layout, /if \(nextAppState === 'inactive'\) \{[\s\S]{0,200}pauseSentryAppHangTracking\(\);/);
  const nestedIdx = layout.indexOf('resumeTimer = setTimeout(() => {');
  assert.ok(nestedIdx > 0);
  const nestedSlice = layout.slice(nestedIdx, nestedIdx + 800);
  assert.match(nestedSlice, /resumeTimer = setTimeout\(\(\) => \{[\s\S]{0,200}if \(AppState\.currentState === 'active'\) \{\s*resumeSentryAppHangTracking\(\);[\s\S]{0,120}\}, 600\);[\s\S]{0,80}\}, 900\);/);
  const soundHost = readSource('src/ui/components/TradeSoundHost.tsx');
  const iosRecoveryIdx = soundHost.indexOf("pendingIdleUnmountRef.current || pendingProcessRecoveryRef.current) && Platform.OS === 'ios'");
  assert.ok(iosRecoveryIdx > 0);
  assert.match(soundHost.slice(iosRecoveryIdx, iosRecoveryIdx + 1400), /\}, 1000\);/);
  assert.ok(900 + 600 > 1000, 'AppHang resume (1500ms total) must land strictly after TradeSoundHost recovery (1000ms)');

  // apiLatency runtime: status-probe URLs on any origin match, and iOS probes
  // gain Connection: close without overwriting a caller-set header.
  const externalStatusUrl = 'https://webterminal.orrnn.com/api/tcp-client/status';
  assert.equal(isIosStatusProbeHttpUrl(externalStatusUrl), true);
  assert.equal(isIosStatusProbeHttpUrl(`${externalStatusUrl}?ts=1`), true);
  assert.equal(isIosStatusProbeHttpUrl('http://127.0.0.1:18404/api/tcp-client/status'), true);
  assert.equal(isIosStatusProbeHttpUrl('https://webterminal.orrnn.com/api/tcp-client/other'), false);
  assert.equal(isIosStatusProbeHttpUrl(''), false);
  const iosProbeInit = applyIosStatusProbeConnectionCloseHeader(externalStatusUrl, undefined, 'ios');
  assert.deepEqual(iosProbeInit?.headers, { Connection: 'close' });
  const iosProbeWithHeaders = applyIosStatusProbeConnectionCloseHeader(
    externalStatusUrl,
    { headers: { 'X-Test': '1' } },
    'ios',
  );
  assert.deepEqual(iosProbeWithHeaders?.headers, { 'X-Test': '1', Connection: 'close' });
  const callerInit: RequestInit = { headers: { connection: 'keep-alive' } };
  assert.equal(
    applyIosStatusProbeConnectionCloseHeader(externalStatusUrl, callerInit, 'ios'),
    callerInit,
    'A caller-set Connection header must never be overwritten',
  );
  assert.equal(
    applyIosStatusProbeConnectionCloseHeader(externalStatusUrl, callerInit, 'android'),
    callerInit,
    'Non-iOS probes must pass through untouched',
  );
  assert.equal(
    applyIosStatusProbeConnectionCloseHeader('https://example.test/other', undefined, 'ios'),
    undefined,
    'Non-status-probe URLs must pass through untouched on iOS',
  );

  // connectionLatency source: shared 60s external cooldown + 2500ms resume
  // suppression on the no-session external primary, 350ms staggered resume probes.
  const latency = readSource('src/state/connectionLatency.ts');
  assert.match(latency, /export const EXTERNAL_STATUS_FALLBACK_COOLDOWN_MS = 60_000;/);
  assert.match(latency, /export const EXTERNAL_STATUS_RESUME_SUPPRESS_MS = 2500;/);
  assert.match(latency, /export const GATEWAY_RESUME_PROBE_STAGGER_MS = 350;/);
  assert.match(latency, /const isNoSessionExternalPrimary =[\s\S]{0,300}statusUrl\.startsWith\(resolveConfiguredWebTerminalStatusOrigin\(\)\);/);
  assert.match(latency, /if \(isNoSessionExternalPrimary && \(withinExternalResumeSuppress \|\| externalCooldownActive\)\) \{\s*statusUrl = fallbackStatusUrl as string;\s*fallbackStatusUrl = null;/);
  assert.match(latency, /const scheduleResumeStaggeredProbe = \(\): void => \{[\s\S]{0,400}\}, GATEWAY_RESUME_PROBE_STAGGER_MS\);/);
  assert.match(latency, /subscribeActiveBrokerSession\(\(\) => \{[\s\S]{0,1500}?scheduleResumeStaggeredProbe\(\);/);
  assert.ok(
    (latency.match(/scheduleResumeStaggeredProbe\(\);/g) ?? []).length >= 2,
    'Both session-change and broker-context resume paths must route through the staggered probe',
  );
  assert.match(latency, /return AppState\?\.currentState === 'background' \|\| \(Platform\.OS === 'ios' && AppState\?\.currentState === 'inactive'\);/);

  // iOS UIScrollView inset protection: WebView props, outer disabled ScrollView,
  // both trade-sheet ScrollViews, rounded layout bounds, and the watchlist list.
  const chart = readSource('src/features/chart/ChartScreen.native.tsx');
  const iosPropsIdx = chart.indexOf('const IOS_ONLY_CHART_WEBVIEW_PROPS');
  assert.ok(iosPropsIdx > 0);
  const iosPropsSlice = chart.slice(iosPropsIdx, iosPropsIdx + 500);
  assert.match(iosPropsSlice, /automaticallyAdjustContentInsets: false,/);
  assert.match(iosPropsSlice, /contentInsetAdjustmentBehavior: 'never',/);
  assert.match(chart, /\{\.\.\.IOS_ONLY_CHART_WEBVIEW_PROPS\}/);
  assert.ok(
    (chart.match(/contentInsetAdjustmentBehavior="never"/g) ?? []).length >= 3,
    'Outer ScrollView and both trade-sheet ScrollViews must disable inset adjustment',
  );
  assert.ok(
    (chart.match(/automaticallyAdjustContentInsets=\{false\}/g) ?? []).length >= 3,
    'Outer ScrollView and both trade-sheet ScrollViews must disable automatic content insets',
  );
  assert.match(chart, /scrollEnabled=\{false\}[\s\S]{0,300}contentInsetAdjustmentBehavior="never"/);
  assert.match(chart, /const roundedLayoutWidth = Math\.round\(width\);[\s\S]{0,200}const roundedLayoutHeight = Math\.round\(height\);/);

  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  const quotesInsetIdx = quotes.indexOf('contentInsetAdjustmentBehavior="never"');
  assert.ok(quotesInsetIdx > 0);
  assert.match(quotes.slice(quotesInsetIdx - 4000, quotesInsetIdx + 200), /<FlatList/);
  assert.match(quotes.slice(quotesInsetIdx, quotesInsetIdx + 200), /automaticallyAdjustContentInsets=\{false\}/);

  // Split-pane & settings preview WKWebView + secondary iOS scroll surfaces also disable insets.
  const preview = readSource('src/features/chart/preview/LiveChartPreview.native.tsx');
  const previewIosPropsIdx = preview.indexOf('const IOS_ONLY_PREVIEW_WEBVIEW_PROPS');
  assert.ok(previewIosPropsIdx > 0);
  const previewIosPropsSlice = preview.slice(previewIosPropsIdx, previewIosPropsIdx + 400);
  assert.match(previewIosPropsSlice, /automaticallyAdjustContentInsets: false,/);
  assert.match(previewIosPropsSlice, /contentInsetAdjustmentBehavior: 'never',/);

  for (const relScrollPath of [
    'src/features/settings/ChartPropertiesScreen.tsx',
    'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
    'src/features/trade/ModifyPositionIosLayout.tsx',
  ]) {
    const scrollSrc = readSource(relScrollPath);
    assert.match(scrollSrc, /contentInsetAdjustmentBehavior="never"/, `${relScrollPath} must disable UIKit contentInset adjustment`);
    assert.match(scrollSrc, /automaticallyAdjustContentInsets=\{false\}/, `${relScrollPath} must disable automatic content insets`);
  }

  // depth.ts: loopback wake barrier on background->active + Android 240ms wake stagger.
  const depth = readSource('src/api/depth.ts');
  assert.match(depth, /export const DEPTH_ANDROID_RESUME_STAGGER_MS = 240;/);
  assert.match(depth, /needsLoopbackReadyCheckOnWake && isLoopbackBridgeUrl\(wsUrl\)/);
  assert.match(depth, /await waitForLoopbackBridgeReady\(wsUrl,/);
  assert.match(depth, /if \(wasBackground && runtimePlatformOs === 'android'\) \{[\s\S]{0,250}DEPTH_ANDROID_RESUME_STAGGER_MS/);

  // Native Build #44: SIGPIPE guard retries on foreground resume and scene
  // activation, completion is tracked, and the EAS env check warns on a
  // missing SENTRY_AUTH_TOKEN in production.
  const bridgePlugin = readSource('withRtx5BinaryTcpBridge.js');
  assert.match(bridgePlugin, /static BOOL gRtx5SentrySigpipeGuardComplete = NO;/);
  assert.match(bridgePlugin, /gRtx5SentrySigpipeGuardComplete = gRtx5SwizzledSentryCls != Nil &&[\s\S]{0,300}\(gRtx5RNSentryInitGuarded \|\| gRtx5RNSentryInitRejecterGuarded\)/);
  const resumeDefIdx = bridgePlugin.indexOf("'+ (void)handleForegroundResume {',");
  assert.ok(resumeDefIdx > 0);
  assert.match(
    bridgePlugin.slice(resumeDefIdx, resumeDefIdx + 400),
    /signal\(SIGPIPE, SIG_IGN\);[\s\S]{0,120}\[self installSentrySigpipeGuard\];/,
    'handleForegroundResume must retry installSentrySigpipeGuard',
  );
  const sceneIdx = bridgePlugin.indexOf('UISceneDidActivateNotification');
  assert.ok(sceneIdx > 0);
  assert.match(
    bridgePlugin.slice(sceneIdx, sceneIdx + 500),
    /\[self installSentrySigpipeGuard\];/,
    'UISceneDidActivateNotification handler must retry installSentrySigpipeGuard',
  );

  const easEnv = readSource('scripts/ota/check-eas-env.js');
  assert.match(easEnv, /if \(environment === 'production' && !configured\.has\('SENTRY_AUTH_TOKEN'\)\) \{/);
  assert.match(easEnv, /console\.warn\('\[OTA env\] warning: SENTRY_AUTH_TOKEN is missing/);
});

test('Production wave guard: zero newly touched files hardcode device models, chipsets, or OS build numbers', () => {
  const devicePattern = /23076RA4BC|moto g\(9\)|moto\s*g54|itel C671L|itel A6610L|TB336FU|21091116I|2312DRA50I|Redmi Y3|Redmi Note 8|CPH2387|CPH2527|CPH2185|CPH2681|TECNO BG7|TECNO BG6i|STK-L21|RMX3171|RMX2151|RMX3690|Infinix X6525D|Infinix X6840|Infinix X6517|Infinix X6531B|vivo V2120|Neon Smarta|MT6855|MT6769|SC9863T|PowerVR|iPhone 14 Plus|iPhone12,1|iPhone15,4|iPhone18,3|D83AP|D431AP|N841AP|D211AP|26\.2\.1|26\.5\.2|26\.6\.2|27\.2\.1/i;
  for (const relPath of [
    'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx',
    'scripts/patch-reanimated-android-teardown.js',
    'src/utils/otaUpdates.ts',
    'src/domain/candles/state/persistedCandleCache.ts',
    'src/state/providers/AppProviders.tsx',
    'app/_layout.tsx',
    'src/api/ws/quotesSocket/QuotesWebSocketService.ts',
    'src/ui/components/TradeSoundHost.tsx',
    'src/features/modify-position/ModifyPositionModal.tsx',
    'src/features/chart/ChartScreen.native.tsx',
    'src/state/tradingState.ts',
    'src/services/sentry.ts',
    'src/utils/apiLatency.ts',
    'src/state/connectionLatency.ts',
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/quotes/QuotesHeaderSearch.tsx',
    'src/ui/components/ActionSheet/ActionSheet.tsx',
    'src/features/chart/rendering/ChartWebViewHtml.ts',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
    'src/features/chart/components/ChartWindowsLayout.tsx',
    'src/features/chart/ChartAnalyticsScreen.tsx',
    'src/features/chart/ChartActionLaunchHost.tsx',
    'src/features/auth/LoginAccountScreen.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/settings/BrokersLaunchHost.tsx',
    'src/features/settings/HelpScreen.tsx',
    'src/features/settings/InterfaceScreen.tsx',
    'src/features/settings/ChartPropertiesScreen.tsx',
    'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
    'src/features/trade/ModifyPositionIosLayout.tsx',
    'src/ui/navigation/FastTabNavigator.tsx',
    'src/ui/components/SidebarDestinationHost.tsx',
    'src/api/depth.ts',
    'withRtx5BinaryTcpBridge.js',
    'scripts/ota/check-eas-env.js',
  ]) {
    assert.doesNotMatch(
      readSource(relPath),
      devicePattern,
      `${relPath} must apply universally and never hardcode a device model, chipset, or OS build number`,
    );
  }
});

// =============================================================================
// 31. Sentry Production Wave 4 (RTX5-MOBILE-2M / 2G / 2S / E / Y / 2P / 2R)
// =============================================================================

test('RTX5-MOBILE-2M (#7914731782): Android ReactEditText avoids offscreen alpha layers and hidden retained-host mounts alongside Chromium WebView', () => {
  const quotesSearch = readSource('src/features/quotes/QuotesHeaderSearch.tsx');
  assert.match(quotesSearch, /needsOffscreenAlphaCompositing=\{false\}/);
  assert.match(
    quotesSearch,
    /style=\{Platform\.OS === 'android' \? styles\.field : \[styles\.field, fieldAnimatedStyle\]\}/,
    'QuotesHeaderSearch must not animate opacity 0..1 around ReactEditText on Android',
  );
  assert.match(
    quotesSearch,
    /\{Platform\.OS === 'android' && !open \? \(/,
    'QuotesHeaderSearch must unmount ReactEditText during closing shrink on Android',
  );
  assert.match(quotesSearch, /cancelAnimation\(progress\);/);
  assert.match(quotesSearch, /cancelAnimation\(collapsedLeftShared\);/);

  const actionSheet = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(
    actionSheet,
    /\{Platform\.OS === 'android' && !visible \? \(/,
    'ActionSheet must not keep a dormant ReactEditText mounted inside hidden opacity-0 retained hosts on Android',
  );
  assert.ok(
    (actionSheet.match(/needsOffscreenAlphaCompositing=\{false\}/g) ?? []).length >= 4,
    'ActionSheet visibility barrier, overlay, and animated sheet wrappers must set needsOffscreenAlphaCompositing={false}',
  );

  const quotesScreen = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(
    quotesScreen,
    /\{Platform\.OS === 'android' && !visible \? \(/,
    'QuotesAddSymbolModal must not keep a dormant ReactEditText mounted while prewarmed hidden on Android',
  );
  assert.ok(
    (quotesScreen.match(/needsOffscreenAlphaCompositing=\{false\}/g) ?? []).length >= 2,
    'QuotesAddSymbolModal Animated.View wrappers must disable offscreen alpha compositing',
  );
});

test('RTX5-MOBILE-2G (#7914322197), 2S (#7915816247) & E (#7902292591): ChartWebViewHtml cancels pending rAFs, deduplicates background trims & geometry IPC, uses constant touch-state JSON, and FastTabNavigator/ChartWindowsLayout flatten ViewGroup nesting above WebView', () => {
  const chartHtml = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.equal(/[^\x00-\x7F]/.test(chartHtml), false, 'ChartWebViewHtml.ts must stay 100% pure ASCII');
  assert.match(chartHtml, /var CHART_TOUCH_STATE_ACTIVE_JSON = '\{"type":"CHART_TOUCH_STATE","active":true\}';/);
  assert.match(chartHtml, /var CHART_TOUCH_STATE_IDLE_JSON = '\{"type":"CHART_TOUCH_STATE","active":false\}';/);
  assert.match(chartHtml, /var lastPostedChartGeometrySig = '';/);
  assert.match(chartHtml, /var _backgroundHiddenTrimDone = false;/);
  assert.match(chartHtml, /function cancelPendingChartAnimationFrames\(\) \{/);
  assert.match(chartHtml, /if \(!chartRuntimeActive \|\| document\.hidden\) \{\s*cancelPendingChartAnimationFrames\(\);/);

  // collapseHiddenAndroidChartCanvases must run BEFORE series.setData inside trimChartMemoryForBackground
  // so Android background trims never rasterize a full-screen canvas after MainActivity.onStop.
  const trimStart = chartHtml.indexOf('function trimChartMemoryForBackground(aggressive)');
  const trimSlice = chartHtml.slice(trimStart, trimStart + 7000);
  const collapsePos = trimSlice.indexOf('collapseHiddenAndroidChartCanvases();');
  const setDataPos = trimSlice.indexOf('series.setData(trimmedMapped);');
  assert.ok(collapsePos > 0 && setDataPos > 0 && collapsePos < setDataPos, 'trimChartMemoryForBackground must collapse hidden canvas to 1x1 before series.setData');

  // visibilitychange and pagehide must deduplicate background trims via _backgroundHiddenTrimDone.
  const visIdx = chartHtml.indexOf("document.addEventListener('visibilitychange'");
  assert.ok(visIdx > 0);
  const visSlice = chartHtml.slice(visIdx, visIdx + 900);
  assert.match(visSlice, /if \(!_backgroundHiddenTrimDone\) \{\s*_backgroundHiddenTrimDone = true;/);
  assert.match(visSlice, /_backgroundHiddenTrimDone = false;/);

  // FastTabNavigator SceneContent skips redundant ViewGroup when headerShown === false && !sceneStyle.
  const fastTab = readSource('src/ui/navigation/FastTabNavigator.tsx');
  assert.match(fastTab, /if \(headerShown === false && !sceneStyle\) \{\s*return content;\s*\}/);

  // ChartWindowsLayout skips outer ViewGroup & overflow clipping when single-pane.
  const windowsLayout = readSource('src/features/chart/components/ChartWindowsLayout.tsx');
  assert.match(windowsLayout, /if \(!rendersAuxiliaryPane && !auxiliaryPaneTouchesToolbar\) \{\s*return activeChart;\s*\}/);
  assert.match(windowsLayout, /rendersAuxiliaryPane && styles\.paneOverflowHidden/);
});

test('RTX5-MOBILE-Y (#7905619392), 2P (#7914914831) & 2R (#7915379320): FlatList data deduplicates keys, dynamic ScrollViews disable clipping, LayoutAnimation is iOS-only, _layout disables freezeOnBlur on Android routes, and imperative setNativeProps omits iOS-only accessibilityElementsHidden on Android', () => {
  const brokers = readSource('src/features/settings/BrokersScreen/BrokersScreen.tsx');
  assert.match(brokers, /const seenKeys = new Set<string>\(\);[\s\S]{0,250}brokerKeyExtractor\(row\)/);

  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(quotes, /const currentScopeSymbols = useMemo\(\(\) => \{[\s\S]{0,600}const seen = new Set<string>\(\);/);

  const analytics = readSource('src/features/chart/ChartAnalyticsScreen.tsx');
  assert.match(analytics, /if \(Platform\.OS === 'ios'\) \{\s*LayoutAnimation\.configureNext\(LayoutAnimation\.Presets\.easeInEaseOut\);/);

  const login = readSource('src/features/auth/LoginAccountScreen.tsx');
  assert.match(login, /if \(Platform\.OS === 'ios' && animate && typeof LayoutAnimation\?\.configureNext === 'function'\)/);

  const help = readSource('src/features/settings/HelpScreen.tsx');
  assert.match(help, /<ScrollView[\s\S]{0,120}removeClippedSubviews=\{false\}/);

  const iface = readSource('src/features/settings/InterfaceScreen.tsx');
  assert.match(iface, /<ScrollView[\s\S]{0,120}removeClippedSubviews=\{false\}/);

  const fastTab = readSource('src/ui/navigation/FastTabNavigator.tsx');
  assert.match(fastTab, /\.\.\.\(isIos \? \{ accessibilityElementsHidden: false \} : null\)/);
  assert.match(fastTab, /accessibilityElementsHidden=\{Platform\.OS === 'ios' \? !visualFocused : undefined\}/);

  const brokersHost = readSource('src/features/settings/BrokersLaunchHost.tsx');
  assert.match(brokersHost, /\.\.\.\(Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: !visible \} : null\)/);

  const sidebarHost = readSource('src/ui/components/SidebarDestinationHost.tsx');
  assert.match(sidebarHost, /\.\.\.\(Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: !visible \} : null\)/);

  const chartHost = readSource('src/features/chart/ChartActionLaunchHost.tsx');
  assert.match(chartHost, /\.\.\.\(Platform\.OS === 'ios' \? \{ accessibilityElementsHidden: !visible \} : null\)/);

  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /NO_HEADER_NONE_ANIM_SCREEN_OPTIONS =[\s\S]{0,500}presentation: 'containedTransparentModal',\s*freezeOnBlur: false,/);
});
