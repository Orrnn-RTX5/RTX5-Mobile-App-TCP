// =============================================================================
// FILE: src/utils/otaCrashRecovery.test.ts
// PURPOSE: Behavioral and static-contract tests for the 4-layer anti-brick
//   OTA crash-recovery architecture:
//     1. Persistent boot crash-loop watchdog (`beginOtaBootWatch` / `waitForOtaBootWatch`)
//     2. Live fatal JS error interception with Sentry-first flush ordering
//     3. Pre-`qualified-entry` module-load catch in `entry-classic.js`
//     4. `ErrorBoundary` automatic post-crash OTA probe
//     5. Native `app.json` `checkAutomatically: "ON_ERROR_RECOVERY"` config
//     6. Dependency isolation of `OtaSafeRecoveryScreen.tsx`
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { serializeStartupError } from './errorSerialization';
import { redactSensitiveString } from './securityRedaction';

const repoRoot = process.cwd();
const readSource = (relativePath: string) =>
  readFileSync(resolve(repoRoot, relativePath), 'utf8');

type LoadedRecoveryModule = typeof import('./otaCrashRecovery');

function loadOtaCrashRecoveryModule(options?: {
  initialStorage?: Record<string, string>;
  storageGetItemOverride?: (key: string) => Promise<string | null>;
  isDev?: boolean;
  platformOs?: string;
  updatesEnabled?: boolean;
  updateId?: string | null;
  isEmbeddedLaunch?: boolean;
  isUpdatePending?: boolean;
  checkResult?: { isAvailable: boolean; isRollBackToEmbedded?: boolean; manifest?: unknown };
  checkError?: Error;
  fetchResult?: { isNew: boolean; isRollBackToEmbedded?: boolean };
  fetchError?: Error;
  reloadImpl?: () => Promise<void>;
  quiesceImpl?: () => Promise<void>;
  nowMs?: () => number;
  appStateCurrentState?: string | null;
}) {
  const source = readSource('src/utils/otaCrashRecovery.ts');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const store = new Map<string, string>(Object.entries(options?.initialStorage ?? {}));
  let checkCalls = 0;
  let fetchCalls = 0;
  let reloadCalls = 0;
  let quiesceCalls = 0;
  let splashDismissCalls = 0;
  let globalErrorHandler: ((error: Error, isFatal?: boolean) => void) | undefined;
  const appStateListeners = new Set<(state: string) => void>();

  const updatesMock = {
    isEnabled: options?.updatesEnabled ?? true,
    isEmbeddedLaunch: options?.isEmbeddedLaunch ?? false,
    isEmergencyLaunch: false,
    updateId: options?.updateId !== undefined ? options.updateId : 'ota-update-1',
    latestContext: { isUpdatePending: options?.isUpdatePending ?? false },
    checkForUpdateAsync: async () => {
      checkCalls += 1;
      if (options?.checkError) throw options.checkError;
      return options?.checkResult ?? { isAvailable: false, isRollBackToEmbedded: false };
    },
    fetchUpdateAsync: async () => {
      fetchCalls += 1;
      if (options?.fetchError) throw options.fetchError;
      return options?.fetchResult ?? { isNew: false, isRollBackToEmbedded: false };
    },
    reloadAsync: async () => {
      reloadCalls += 1;
      if (options?.reloadImpl) {
        await options.reloadImpl();
      }
    },
  };

  const storageMock = {
    getItem: async (key: string) => {
      if (options?.storageGetItemOverride) {
        return options.storageGetItemOverride(key);
      }
      return store.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: async (key: string) => {
      store.delete(key);
    },
  };

  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  const sandboxGlobal: Record<string, unknown> = {
    __DEV__: options?.isDev ?? false,
    __rtx5NotifyAppReady: () => {
      splashDismissCalls += 1;
    },
    ErrorUtils: {
      getGlobalHandler: () => globalErrorHandler,
      setGlobalHandler: (handler: (error: Error, isFatal?: boolean) => void) => {
        globalErrorHandler = handler;
      },
    },
  };
  sandboxGlobal.globalThis = sandboxGlobal;

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case '@react-native-async-storage/async-storage':
        return { __esModule: true, default: storageMock };
      case 'expo-updates':
        return updatesMock;
      case 'react-native':
        return {
          Platform: { OS: options?.platformOs ?? 'ios' },
          AppState: {
            currentState:
              options?.appStateCurrentState !== undefined ? options.appStateCurrentState : 'active',
            addEventListener: (_event: string, listener: (state: string) => void) => {
              appStateListeners.add(listener);
              return { remove: () => appStateListeners.delete(listener) };
            },
          },
        };
      case './otaReload': {
        // Faithful single-flight stand-in for the real shared coordinators:
        // concurrent reloads/checks join one in-flight promise, locks release
        // in finally, and the foreground guard throws when RN AppState is a
        // real non-active string (and resolves when it is missing/active).
        let sharedReloadPending: Promise<void> | null = null;
        let sharedCheckPending: Promise<unknown> | null = null;
        return {
          createOtaReloadCoordinator: (fn: () => Promise<void>) => {
            let pending: Promise<void> | null = null;
            return () => {
              if (!pending) {
                pending = Promise.resolve().then(fn).finally(() => { pending = null; });
              }
              return pending;
            };
          },
          runSharedOtaReload: (fn: () => Promise<void>) => {
            if (!sharedReloadPending) {
              sharedReloadPending = Promise.resolve().then(fn).finally(() => { sharedReloadPending = null; });
            }
            return sharedReloadPending;
          },
          runSharedOtaCheck: <T,>(fn: () => Promise<T>) => {
            if (!sharedCheckPending) {
              sharedCheckPending = Promise.resolve().then(fn).finally(() => { sharedCheckPending = null; });
            }
            return sharedCheckPending as Promise<T>;
          },
          isSharedOtaReloadInFlight: () => sharedReloadPending !== null,
          waitForForegroundBeforeOtaReload: async () => {
            const state =
              options?.appStateCurrentState !== undefined ? options.appStateCurrentState : 'active';
            if (typeof state === 'string' && state !== 'active') {
              throw new Error(
                'OTA reload skipped while the app is not in the foreground. Please reopen the app and try again.',
              );
            }
          },
          __resetSharedOtaCoordinatorsForTests: () => {
            sharedReloadPending = null;
            sharedCheckPending = null;
          },
        };
      }
      case '../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION: '1.4.46' };
      case './errorSerialization':
        return { serializeStartupError };
      case './securityRedaction':
        return { redactSensitiveString };
      case './otaSessionQuiesce':
        return {
          prepareForOtaReload: async () => {
            quiesceCalls += 1;
            if (options?.quiesceImpl) await options.quiesceImpl();
          },
        };
      default:
        throw new Error(`Unexpected require in otaCrashRecovery test: ${specifier}`);
    }
  };

  runInNewContext(transpiled, {
    ...sandboxGlobal,
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    setTimeout,
    clearTimeout,
    console,
  });

  const mod = moduleObj.exports as LoadedRecoveryModule;
  mod.__resetOtaCrashRecoveryForTests({
    storage: storageMock,
    updates: updatesMock as never,
    platformOs: () => options?.platformOs ?? 'ios',
    isDev: () => options?.isDev ?? false,
    now: options?.nowMs ?? (() => 1_700_000_000_000),
    quiesceBeforeReload: async () => {
      quiesceCalls += 1;
      if (options?.quiesceImpl) await options.quiesceImpl();
    },
  });

  return {
    mod,
    store,
    updatesMock,
    sandboxGlobal,
    appStateListeners,
    setInitialGlobalHandler: (fn: (error: Error, isFatal?: boolean) => void) => {
      globalErrorHandler = fn;
    },
    getGlobalHandler: () => globalErrorHandler,
    getCounts: () => ({ checkCalls, fetchCalls, reloadCalls, quiesceCalls, splashDismissCalls }),
  };
}

test('shouldTriggerBootRecovery accurately separates normal launches from crash loops', () => {
  const { mod } = loadOtaCrashRecoveryModule();
  const now = 1_700_000_000_000;
  const key = 'ota-1:1.4.46';

  assert.equal(mod.OTA_BOOT_HEALTHY_SETTLE_MS, 1500);
  assert.equal(mod.OTA_INCOMPLETE_BOOT_THRESHOLD, 3);
  assert.equal(mod.OTA_INCOMPLETE_BOOT_WINDOW_MS, 90_000);
  assert.equal(mod.shouldTriggerBootRecovery(null, key, now), false);
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: key, incompleteBoots: 1, explicitCrashes: 0, lastAttemptAt: now - 5000, lastCrashSummary: null },
      key,
      now,
    ),
    false,
    'Single incomplete boot with 0 explicit crashes must not false-trigger recovery',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: key, incompleteBoots: 2, explicitCrashes: 0, lastAttemptAt: now - 5000, lastCrashSummary: null },
      key,
      now,
    ),
    false,
    '2 quick open/close cycles with 0 explicit crashes must not false-trigger recovery (e.g. closing & reopening to pick up silent OTA)',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: key, incompleteBoots: 3, explicitCrashes: 0, lastAttemptAt: now - 5000, lastCrashSummary: null },
      key,
      now,
    ),
    true,
    '3 consecutive prior incomplete boots (4th launch) within 90s must trigger Safe Recovery',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      {
        updateKey: key,
        incompleteBoots: 3,
        explicitCrashes: 0,
        lastAttemptAt: now - mod.OTA_INCOMPLETE_BOOT_WINDOW_MS - 1,
        lastCrashSummary: null,
      },
      key,
      now,
    ),
    false,
    'Silent incomplete boots older than the 90s incomplete-boot window must expire cleanly without false-triggering',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: key, incompleteBoots: 1, explicitCrashes: 1, lastAttemptAt: now - 5000, lastCrashSummary: 'boom' },
      key,
      now,
    ),
    true,
    'Explicit recorded boot crash must trigger Safe Recovery on very next launch',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: 'older-ota:1.4.45', incompleteBoots: 5, explicitCrashes: 3, lastAttemptAt: now - 1000, lastCrashSummary: 'old' },
      key,
      now,
    ),
    false,
    'Installing a newer OTA rotates updateKey and resets stale crash counters',
  );
  assert.equal(
    mod.shouldTriggerBootRecovery(
      { updateKey: key, incompleteBoots: 4, explicitCrashes: 2, lastAttemptAt: now - mod.OTA_CRASH_LOOP_WINDOW_MS - 1, lastCrashSummary: 'stale' },
      key,
      now,
    ),
    false,
    'Crash records older than the crash-loop window expire cleanly',
  );
});

test('boot watchdog recovers automatically on 4th launch after 3 hard crashes within 90s and installs fixed OTA', async () => {
  let now = 1_700_000_000_000;
  const sharedStorage: Record<string, string> = {};

  // Launch 1: proceeds and persists incompleteBoots = 1 (simulates hard native crash before healthy settle).
  const launch1 = loadOtaCrashRecoveryModule({ initialStorage: sharedStorage, nowMs: () => now });
  assert.equal(await launch1.mod.beginOtaBootWatch(), 'proceed');
  await new Promise((r) => setTimeout(r, 10));
  Object.assign(sharedStorage, Object.fromEntries(launch1.store.entries()));

  // Launch 2: proceeds and persists incompleteBoots = 2 (simulates 2nd hard native crash).
  now += 15_000;
  const launch2 = loadOtaCrashRecoveryModule({ initialStorage: sharedStorage, nowMs: () => now });
  assert.equal(await launch2.mod.beginOtaBootWatch(), 'proceed');
  await new Promise((r) => setTimeout(r, 10));
  Object.assign(sharedStorage, Object.fromEntries(launch2.store.entries()));

  // Launch 3: proceeds and persists incompleteBoots = 3 (simulates 3rd hard native crash).
  now += 15_000;
  const launch3 = loadOtaCrashRecoveryModule({ initialStorage: sharedStorage, nowMs: () => now });
  assert.equal(await launch3.mod.beginOtaBootWatch(), 'proceed');
  await new Promise((r) => setTimeout(r, 10));
  Object.assign(sharedStorage, Object.fromEntries(launch3.store.entries()));

  // Launch 4: pre-load watchdog triggers Safe Recovery BEFORE app loads and installs fixed OTA v1.4.47.
  now += 15_000;
  const launch4 = loadOtaCrashRecoveryModule({
    initialStorage: sharedStorage,
    nowMs: () => now,
    checkResult: {
      isAvailable: true,
      manifest: { id: 'fixed-update-id', extra: { expoClient: { version: '1.4.47' } } },
    },
    fetchResult: { isNew: true },
  });
  assert.equal(await launch4.mod.beginOtaBootWatch(), 'recover');
  await launch4.mod.runOtaRecoveryUpdate();

  const counts = launch4.getCounts();
  assert.equal(counts.checkCalls, 1);
  assert.equal(counts.fetchCalls, 1);
  assert.equal(counts.quiesceCalls, 1);
  assert.equal(counts.reloadCalls, 1);
  assert.equal(counts.splashDismissCalls >= 1, true);
  assert.equal(launch4.mod.getOtaRecoverySnapshot().active, true);
  assert.equal(launch4.mod.getOtaRecoverySnapshot().targetVersion, '1.4.47');
  assert.equal(launch4.store.has(launch4.mod.OTA_BOOT_WATCHDOG_STORAGE_KEY), false);
});

test('healthy boot, iOS inactive app-switcher swipe, and stale persist cancellation prevent false-positive boot recovery', async () => {
  const ctx = loadOtaCrashRecoveryModule();
  assert.equal(await ctx.mod.beginOtaBootWatch(), 'proceed');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ctx.store.has(ctx.mod.OTA_BOOT_WATCHDOG_STORAGE_KEY), true);

  ctx.mod.markOtaBootHealthy();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ctx.store.has(ctx.mod.OTA_BOOT_WATCHDOG_STORAGE_KEY), false);

  // Clean backgrounding after InnerLayout mounts with 0 crashes also resets incompleteBoots.
  const ctx2 = loadOtaCrashRecoveryModule();
  assert.equal(await ctx2.mod.beginOtaBootWatch(), 'proceed');
  await new Promise((r) => setTimeout(r, 10));
  ctx2.mod.markOtaInnerLayoutMounted();
  for (const listener of ctx2.appStateListeners) listener('background');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ctx2.store.has(ctx2.mod.OTA_BOOT_WATCHDOG_STORAGE_KEY), false);

  // iOS App Switcher swipe (`inactive` after InnerLayout mounted) clears incompleteBoots
  // BEFORE the deferred persistBootRecord timer can resurrect it.
  const ctx3 = loadOtaCrashRecoveryModule({ platformOs: 'ios' });
  assert.equal(await ctx3.mod.beginOtaBootWatch(), 'proceed');
  ctx3.mod.markOtaInnerLayoutMounted();
  for (const listener of ctx3.appStateListeners) listener('inactive');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ctx3.store.has(ctx3.mod.OTA_BOOT_WATCHDOG_STORAGE_KEY), false);
});

test('dismissing Safe Recovery via Try Opening App during download cancels reloadAsync cleanly', async () => {
  const deferredFetch: { resolve: ((value: { isNew: boolean }) => void) | null } = { resolve: null };
  const ctx = loadOtaCrashRecoveryModule({
    checkResult: {
      isAvailable: true,
      manifest: { id: 'fix-cancel', extra: { expoClient: { version: '1.65.2' } } },
    },
  });
  ctx.updatesMock.fetchUpdateAsync = async () =>
    await new Promise<{ isNew: boolean }>((resolve) => {
      deferredFetch.resolve = resolve;
    });

  ctx.mod.activateOtaSafeRecovery('boot-crash-loop');
  const recoveryPromise = ctx.mod.runOtaRecoveryUpdate();

  // Wait for check -> downloading phase.
  for (let i = 0; i < 20 && ctx.mod.getOtaRecoverySnapshot().phase !== 'downloading'; i += 1) {
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.equal(ctx.mod.getOtaRecoverySnapshot().phase, 'downloading');

  // User taps "Try Opening App" mid-download.
  ctx.mod.dismissOtaSafeRecoveryAndContinue();
  assert.equal(ctx.mod.getOtaRecoverySnapshot().active, false);

  // Download completes in background; reloadAsync must NOT fire mid-session!
  deferredFetch.resolve?.({ isNew: true });
  await recoveryPromise;
  assert.equal(ctx.getCounts().reloadCalls, 0);
  assert.equal(ctx.mod.getOtaRecoverySnapshot().active, false);

  // Verify OtaSafeRecoveryScreen keeps "Try Opening App" enabled during checking/downloading
  // and disables it only while restarting.
  const recoveryScreen = readSource('src/ui/components/OtaSafeRecoveryScreen.tsx');
  assert.match(recoveryScreen, /const isRestarting = recovery\.phase === 'restarting';/);
  assert.match(
    recoveryScreen,
    /disabled=\{isRestarting\}[\s\S]{0,260}onPress=\{dismissOtaSafeRecoveryAndContinue\}/,
  );
});

test('live fatal JS error interceptor lets Sentry flush first, then recovers via OTA without native SIGABRT', async () => {
  const ctx = loadOtaCrashRecoveryModule({
    checkResult: {
      isAvailable: true,
      manifest: { id: 'fix-2', extra: { expoClient: { version: '1.4.47' } } },
    },
    fetchResult: { isNew: true },
  });

  const events: string[] = [];
  // 1. Original RN ExceptionsManager (SIGABRT) handler.
  ctx.setInitialGlobalHandler((_err, isFatal) => {
    events.push(`rn-native-fatal:${Boolean(isFatal)}`);
  });

  // 2. Install our recovery interceptor BEFORE Sentry.init().
  ctx.mod.installOtaFatalErrorInterceptor();
  const recoveryHandler = ctx.getGlobalHandler()!;

  // 3. Simulate Sentry wrapping our handler (captures + flushes FIRST, then calls defaultHandler).
  const sentryWrappedHandler = (err: Error, isFatal?: boolean) => {
    events.push(`sentry-captured:${err.message}`);
    events.push('sentry-flushed');
    recoveryHandler(err, isFatal);
  };
  (ctx.sandboxGlobal.ErrorUtils as { setGlobalHandler: (h: typeof sentryWrappedHandler) => void }).setGlobalHandler(
    sentryWrappedHandler,
  );

  // Mount the Safe Recovery host (as BootstrapApp does on Frame 0).
  ctx.mod.setOtaRecoveryHostMounted(true);

  // Trigger a production fatal JS crash (with sensitive token in message to verify redaction).
  const fatalErr = new Error('NativeEventEmitter null Authorization: Bearer super-secret-jwt');
  ctx.getGlobalHandler()!(fatalErr, true);
  await ctx.mod.runOtaRecoveryUpdate();

  // Sentry MUST capture & flush FIRST, and RN native SIGABRT MUST NOT have fired!
  assert.deepEqual(events, [
    'sentry-captured:NativeEventEmitter null Authorization: Bearer super-secret-jwt',
    'sentry-flushed',
  ]);
  const snap = ctx.mod.getOtaRecoverySnapshot();
  assert.equal(snap.active, true);
  assert.equal(snap.reason, 'fatal-js-error');
  assert.doesNotMatch(snap.errorSummary ?? '', /super-secret-jwt/);
  assert.equal(ctx.getCounts().reloadCalls, 1);

  // If a second fatal fires WHILE already in Safe Recovery Mode, forward to RN native handler (no recursion).
  ctx.getGlobalHandler()!(new Error('secondary recovery failure'), true);
  assert.equal(events.includes('rn-native-fatal:true'), true);
});

test('pre-mount fatal JS errors and dev-mode errors forward cleanly to RN native handler', () => {
  // Pre-mount (recoveryHostMounted === false): must forward so native expo-updates ErrorRecovery runs.
  const preMount = loadOtaCrashRecoveryModule();
  let nativeForwarded = 0;
  preMount.setInitialGlobalHandler(() => {
    nativeForwarded += 1;
  });
  preMount.mod.installOtaFatalErrorInterceptor();
  preMount.getGlobalHandler()!(new Error('early boot crash'), true);
  assert.equal(nativeForwarded, 1);

  // Dev mode: must never suppress RedBox/LogBox.
  const devCtx = loadOtaCrashRecoveryModule({ isDev: true });
  let devForwarded = 0;
  devCtx.setInitialGlobalHandler(() => {
    devForwarded += 1;
  });
  devCtx.mod.installOtaFatalErrorInterceptor();
  devCtx.mod.setOtaRecoveryHostMounted(true);
  devCtx.getGlobalHandler()!(new Error('dev crash'), true);
  assert.equal(devForwarded, 1);
  assert.equal(devCtx.mod.getOtaRecoverySnapshot().active, false);
});

test('recovery handles pending updates, no-update fallback, manual continue, and slow storage fail-open', async () => {
  // Already-pending native update reloads immediately without re-checking or re-fetching.
  const pendingCtx = loadOtaCrashRecoveryModule({ isUpdatePending: true });
  pendingCtx.mod.activateOtaSafeRecovery('boot-crash-loop');
  await pendingCtx.mod.runOtaRecoveryUpdate();
  assert.equal(pendingCtx.getCounts().checkCalls, 0);
  assert.equal(pendingCtx.getCounts().fetchCalls, 0);
  assert.equal(pendingCtx.getCounts().reloadCalls, 1);

  // No update available transitions to 'no-update', and Try Opening App clears state & increments retryNonce.
  const noUpdateCtx = loadOtaCrashRecoveryModule({
    checkResult: { isAvailable: false, isRollBackToEmbedded: false },
  });
  noUpdateCtx.mod.activateOtaSafeRecovery('module-load-error', new Error('syntax error'));
  await noUpdateCtx.mod.runOtaRecoveryUpdate();
  assert.equal(noUpdateCtx.mod.getOtaRecoverySnapshot().phase, 'no-update');

  noUpdateCtx.mod.dismissOtaSafeRecoveryAndContinue();
  const afterDismiss = noUpdateCtx.mod.getOtaRecoverySnapshot();
  assert.equal(afterDismiss.active, false);
  assert.equal(afterDismiss.bypassBootWatch, true);
  assert.equal(afterDismiss.retryNonce, 1);

  // Hung AsyncStorage fails open within timeout instead of freezing startup.
  const hungStorageCtx = loadOtaCrashRecoveryModule({
    storageGetItemOverride: () => new Promise<string | null>(() => undefined),
  });
  const startedAt = Date.now();
  const decision = await hungStorageCtx.mod.beginOtaBootWatch();
  assert.equal(decision, 'proceed');
  assert.ok(Date.now() - startedAt < 1500, 'Boot watch should fail open quickly when storage hangs');
});

test('recovery routes check and reload through shared coordinators with Android budgets and foreground guard', async () => {
  const source = readSource('src/utils/otaCrashRecovery.ts');
  assert.match(source, /runSharedOtaCheck\(\(\) => deps\.updates\.checkForUpdateAsync\(\)\)/);
  assert.match(source, /runSharedOtaReload\(\(\) => deps\.updates\.reloadAsync\(\)\)/);
  assert.match(source, /waitForForegroundBeforeOtaReload\(\)/);
  assert.match(source, /OTA_RECOVERY_QUIESCE_TIMEOUT_MS_ANDROID = 2600/);
  assert.match(source, /platformOs === 'android' \? 2400 : 1400/);

  // Real RN AppState backgrounded: foreground guard must block the reload.
  const backgrounded = loadOtaCrashRecoveryModule({
    platformOs: 'android',
    appStateCurrentState: 'background',
    checkResult: { isAvailable: true, manifest: { id: 'x', extra: { expoClient: { version: '1.4.47' } } } },
    fetchResult: { isNew: true },
  });
  backgrounded.mod.activateOtaSafeRecovery('boot-crash-loop');
  await backgrounded.mod.runOtaRecoveryUpdate();
  assert.equal(backgrounded.getCounts().reloadCalls, 0, 'Backgrounded reload must never reach native reloadAsync');
  assert.equal(backgrounded.mod.getOtaRecoverySnapshot().phase, 'error');

  // Missing AppState (pure Node): guard is skipped and the reload proceeds.
  const noAppState = loadOtaCrashRecoveryModule({
    platformOs: 'android',
    appStateCurrentState: null,
    checkResult: { isAvailable: true, manifest: { id: 'y', extra: { expoClient: { version: '1.4.47' } } } },
    fetchResult: { isNew: true },
  });
  noAppState.mod.activateOtaSafeRecovery('boot-crash-loop');
  await noAppState.mod.runOtaRecoveryUpdate();
  assert.equal(noAppState.getCounts().reloadCalls, 1, 'Missing AppState in Node must not block recovery reload');
});

test('4-layer anti-brick static architecture contracts remain intact across app.json, entry-classic, layout, ErrorBoundary, and recovery screen', () => {
  const appJson = JSON.parse(readSource('app.json'));
  assert.equal(appJson.expo.updates.checkAutomatically, 'ON_ERROR_RECOVERY');
  assert.equal(appJson.expo.updates.fallbackToCacheTimeout, 0);

  const patchScript = readSource('scripts/patch-react-native-dev-middleware.js');
  assert.match(patchScript, /installOtaFatalErrorInterceptor\(\)/);
  assert.match(patchScript, /waitForOtaBootWatch\(\)/);
  assert.match(patchScript, /reportBootstrapCrashToSentry\('module-load-error'/);
  assert.match(patchScript, /activateOtaSafeRecovery\('module-load-error'/);
  assert.match(patchScript, /React\.createElement\(OtaSafeRecoveryScreen\)/);

  const runtimeConsole = readSource('src/utils/installRuntimeConsole.ts');
  assert.match(runtimeConsole, /installOtaFatalErrorInterceptor\(\)/);

  const rootLayout = readSource('app/_layout.tsx');
  assert.match(rootLayout, /markOtaInnerLayoutMounted\(\)/);
  assert.match(rootLayout, /markOtaBootHealthy\(\)/);
  assert.match(rootLayout, /OTA_BOOT_HEALTHY_SETTLE_MS/);
  assert.match(rootLayout, /<OtaSafeRecoveryScreen \/>/);

  const errorBoundary = readSource('src/ui/components/ErrorBoundary.tsx');
  assert.match(errorBoundary, /recordOtaBootCrash\('error-boundary'/);
  assert.match(errorBoundary, /this\.autoCheckAndApplyOtaFix\(\)/);

  // Recovery screen bunker MUST have zero heavy app/UI library dependencies (strip comments first).
  const recoveryScreen = readSource('src/ui/components/OtaSafeRecoveryScreen.tsx');
  const recoveryScreenCodeOnly = recoveryScreen.replace(/\/\/[^\n]*/g, '');
  assert.doesNotMatch(
    recoveryScreenCodeOnly,
    /FastPressable|SafeAreaProvider|Ionicons|zustand|react-query|reanimated|expo-router|useTheme|useTranslation/,
  );
  assert.doesNotMatch(recoveryScreenCodeOnly, /import\(\s*['"]react-native['"]\s*\)/);
});
