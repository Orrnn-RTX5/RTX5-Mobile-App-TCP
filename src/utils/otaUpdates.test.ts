/**
 * ============================================================================
 * FILE: src/utils/otaUpdates.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * Runtime unit tests for the silent OTA prefetch hardening in `otaUpdates.ts`
 * plus source-contract checks for the two companion guards:
 *   1. Silent prefetch gate (`evaluateSilentOtaPrefetchGate`): conserved /
 *      low-RAM devices, low-bandwidth links, sessions that already saw an OS
 *      `memoryWarning`, and devices under 150 MiB free disk must defer the
 *      background download instead of bursting ~15 MB into the foreground
 *      (`RTX5-MOBILE-2C`/`25`/`2A` ANRs). Manual installs bypass the gate.
 *   2. Manifest-check watchdog (`withOtaCheckWatchdog`, 15s) so a hung native
 *      `checkForUpdateAsync()` can never stall JS indefinitely.
 *   3. Retry budget (`resolveOtaCheckRetryLimit`): Android automatic checks get
 *      1 attempt (no 2s+4s churn in the Android 15 foreground window,
 *      `RTX5-MOBILE-E`); manual checks and iOS keep the full budget.
 *   4. `ota.prefetch_decision` Sentry breadcrumb carries only
 *      `{ allowed, reason, conserving }` (no PII).
 *   5. Source contracts: `ShakeToReportBugHost` render-side sensor gate and
 *      `persistedCandleCache` memory-pressure / storage-full write cooldowns.
 *
 * The module is loaded through a transpiled VM sandbox with stubbed
 * RN/Expo/native modules, mirroring `otaUpdatesPromptSource.test.ts`.
 * ============================================================================
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const currentDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(currentDir, '../..');
const otaSource = readFileSync(resolve(currentDir, 'otaUpdates.ts'), 'utf8');

type FakeTimerEntry = { id: number; fn: () => void; ms: number };

function loadOtaModule(options?: {
  platformOs?: string;
  conserving?: boolean;
  lowBandwidth?: boolean;
  freeDiskAsync?: () => Promise<number>;
  modernFreeDiskBytes?: number;
  initialTrimReason?: string | null;
  fakeTimers?: boolean;
}) {
  const timers = new Map<number, FakeTimerEntry>();
  const clearedTimerIds: number[] = [];
  let nextTimerId = 1;
  const fakeSetTimeout = (fn: () => void, ms = 0) => {
    const id = nextTimerId++;
    timers.set(id, { id, fn, ms });
    return id;
  };
  const fakeClearTimeout = (id: number) => {
    clearedTimerIds.push(id);
    timers.delete(id);
  };

  const memoryListeners = new Set<(reason: string) => void>();
  const memoryBus = {
    registerMemoryPressureListener: (listener: (reason: string) => void) => {
      memoryListeners.add(listener);
      return () => {
        memoryListeners.delete(listener);
      };
    },
    getMemoryPressureDiagnostics: () => ({
      listenerCount: memoryListeners.size,
      trimCount: 0,
      lastTrimReason: options?.initialTrimReason ?? null,
      lastTrimAtMs: 0,
    }),
    dispatch: (reason: string) => {
      memoryListeners.forEach((listener) => listener(reason));
    },
  };

  const breadcrumbs: Array<Record<string, unknown>> = [];

  const stubRequire = (specifier: string) => {
    switch (specifier) {
      case 'react':
        return {
          useCallback: (fn: unknown) => fn,
          useEffect: () => undefined,
          useRef: (initial: unknown) => ({ current: initial }),
          useState: (initial: unknown) => [initial, () => undefined],
        };
      case 'react-native':
        return {
          AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
          Platform: { OS: options?.platformOs ?? 'android' },
        };
      case '@react-native-community/netinfo':
        return { __esModule: true, default: { addEventListener: () => () => undefined } };
      case 'expo-constants':
        return {
          __esModule: true,
          default: {
            expoConfig: { updates: { requestHeaders: { 'expo-channel-name': 'yoforex-rtx5' } } },
          },
        };
      case 'expo-updates':
        return {
          channel: 'yoforex-rtx5',
          isEnabled: true,
          runtimeVersion: 'test-rv',
          latestContext: { isUpdatePending: false },
          useUpdates: () => ({ isUpdateAvailable: false, isUpdatePending: false, downloadProgress: 0 }),
          checkForUpdateAsync: async () => ({ isAvailable: false, isRollBackToEmbedded: false }),
          fetchUpdateAsync: async () => ({ isNew: false, isRollBackToEmbedded: false }),
          reloadAsync: async () => undefined,
        };
      case './otaReload':
        return {
          createOtaReloadCoordinator: (fn: unknown) => fn,
          runSharedOtaCheck: (fn: () => Promise<unknown>) => fn(),
          runSharedOtaReload: (fn: () => Promise<unknown>) => fn(),
          waitForForegroundBeforeOtaReload: async () => undefined,
        };
      case './otaSessionQuiesce':
        return { prepareForOtaReload: async () => undefined, releaseOtaReloadQuiesce: () => undefined };
      case '../config/appDisplayVersion':
        return { APP_DISPLAY_VERSION: '1.40.3' };
      case './startupDiagnostics':
        return { logStartupDiagnostic: () => undefined, serializeStartupError: (e: unknown) => String(e) };
      case './networkQuality':
        return {
          isOfflineNetwork: () => false,
          isLowBandwidthNetwork: () => Boolean(options?.lowBandwidth),
          is2gCellularNetwork: () => false,
        };
      case './devicePerformanceTier':
        return {
          shouldConserveDeviceMemory: () => Boolean(options?.conserving),
          hasConfirmedHighRamDevice: () => !options?.conserving,
          getObservedTotalDeviceRamBytes: () => (options?.conserving ? 3 : 8) * 1024 * 1024 * 1024,
          subscribeDeviceMemoryConservation: () => () => undefined,
        };
      case './memoryPressure':
        return memoryBus;
      case 'expo-file-system/legacy':
        return {
          getFreeDiskStorageAsync:
            options?.freeDiskAsync ?? (async () => 1024 * 1024 * 1024),
        };
      case 'expo-file-system':
        return { Paths: { availableDiskSpace: options?.modernFreeDiskBytes } };
      case '@sentry/react-native':
        return {
          addBreadcrumb: (breadcrumb: Record<string, unknown>) => {
            breadcrumbs.push(breadcrumb);
          },
        };
      default:
        throw new Error(`Unexpected require in otaUpdates test: ${specifier}`);
    }
  };

  const transpiled = ts.transpileModule(otaSource, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const moduleExports: Record<string, unknown> = {};
  const moduleObj = { exports: moduleExports };

  runInNewContext(transpiled, {
    exports: moduleExports,
    module: moduleObj,
    require: stubRequire,
    process: { env: { EXPO_PUBLIC_APP_ENV: 'production', EXPO_PUBLIC_DISABLE_OTA_UPDATES: 'false' } },
    setTimeout: options?.fakeTimers ? fakeSetTimeout : setTimeout,
    clearTimeout: options?.fakeTimers ? fakeClearTimeout : clearTimeout,
  });

  return {
    timers,
    clearedTimerIds,
    memoryBus,
    breadcrumbs,
    exports: moduleObj.exports as {
      OTA_CHECK_TIMEOUT_MS: number;
      OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT: number;
      OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES: number;
      OTA_SILENT_PREFETCH_DISK_CHECK_TIMEOUT_MS: number;
      resolveOtaCheckRetryLimit: (options?: {
        platformOs?: string;
        reason?: string;
        isLowBandwidth?: boolean;
      }) => number;
      evaluateSilentOtaPrefetchGate: (overrides?: Record<string, unknown>) => Promise<{
        allowed: boolean;
        reason: string;
        conserving: boolean;
      }>;
      withOtaCheckWatchdog: <T>(promise: Promise<T>) => Promise<T>;
      hasSeenOtaSessionMemoryWarning: () => boolean;
      __resetOtaSessionMemoryWarningForTests: () => void;
      logOtaPrefetchDecisionBreadcrumb: (decision: {
        allowed: boolean;
        reason: string;
        conserving: boolean;
      }) => void;
    },
  };
}

// VM-realm objects fail `deepStrictEqual` prototype checks against host
// literals, so decisions are compared field by field.
function assertDecision(
  actual: { allowed: boolean; reason: string; conserving: boolean },
  expected: { allowed: boolean; reason: string; conserving: boolean },
) {
  assert.equal(actual.allowed, expected.allowed, `allowed (got reason=${actual.reason})`);
  assert.equal(actual.reason, expected.reason);
  assert.equal(actual.conserving, expected.conserving);
}

test('ota check retry budget: Android automatic checks retry once, manual and iOS keep full budget', () => {
  const { exports: ota } = loadOtaModule({ platformOs: 'android' });

  assert.equal(ota.OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT, 1);
  assert.equal(ota.OTA_CHECK_TIMEOUT_MS, 15_000);

  // Android automatic paths (launch / foreground / NetInfo recovery): 1 attempt.
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'launch' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'foreground' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'retry' }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit(), 1, 'defaults to the live (Android) platform');

  // Manual checks keep the full budget on every platform.
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'manual' }), 3);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'ios', reason: 'manual' }), 3);

  // Non-Android automatic checks keep the full budget.
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'ios', reason: 'launch' }), 3);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'ios', reason: 'foreground' }), 3);

  // Low bandwidth always caps at 1 attempt, manual included (pre-existing rule).
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'ios', reason: 'manual', isLowBandwidth: true }), 1);
  assert.equal(ota.resolveOtaCheckRetryLimit({ platformOs: 'android', reason: 'launch', isLowBandwidth: true }), 1);
});

test('silent prefetch gate blocks conserving, low-bandwidth, memory-warning, and low-disk cases', async () => {
  const { exports: ota } = loadOtaModule({});

  assert.equal(ota.OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES, 150 * 1024 * 1024);
  assert.equal(ota.OTA_SILENT_PREFETCH_DISK_CHECK_TIMEOUT_MS, 500);

  // Healthy device (live stubs: not conserving, full bandwidth, 1 GiB free) -> allowed.
  assertDecision(await ota.evaluateSilentOtaPrefetchGate(), {
    allowed: true,
    reason: 'allowed',
    conserving: false,
  });

  // Conserved/low-RAM device defers first, regardless of every other signal.
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ conserving: true, isLowBandwidth: true, freeDiskBytes: 0 }),
    { allowed: false, reason: 'conserving', conserving: true },
  );

  // Low-bandwidth link defers next.
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ conserving: false, isLowBandwidth: true }),
    { allowed: false, reason: 'low-bandwidth', conserving: false },
  );

  // A memory warning seen this session defers even on a healthy device.
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ conserving: false, memoryWarningSeen: true }),
    { allowed: false, reason: 'memory-warning', conserving: false },
  );

  // Under 150 MiB free disk defers; exactly 150 MiB is enough; unknown (null) fails open.
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ freeDiskBytes: 100 * 1024 * 1024 }),
    { allowed: false, reason: 'low-disk-space', conserving: false },
  );
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ freeDiskBytes: ota.OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES }),
    { allowed: true, reason: 'allowed', conserving: false },
  );
  assertDecision(
    await ota.evaluateSilentOtaPrefetchGate({ freeDiskBytes: null }),
    { allowed: true, reason: 'allowed', conserving: false },
  );
});

test('silent prefetch gate reads live device tier, bandwidth, and disk signals', async () => {
  // Conserved device tier stub blocks without any overrides.
  const conserved = loadOtaModule({ conserving: true });
  assertDecision(await conserved.exports.evaluateSilentOtaPrefetchGate(), {
    allowed: false,
    reason: 'conserving',
    conserving: true,
  });

  // Low-bandwidth live signal blocks.
  const slowLink = loadOtaModule({ lowBandwidth: true });
  assertDecision(await slowLink.exports.evaluateSilentOtaPrefetchGate(), {
    allowed: false,
    reason: 'low-bandwidth',
    conserving: false,
  });

  // Live legacy disk probe reporting 10 MiB free blocks staging.
  const lowDisk = loadOtaModule({ freeDiskAsync: async () => 10 * 1024 * 1024 });
  assertDecision(await lowDisk.exports.evaluateSilentOtaPrefetchGate(), {
    allowed: false,
    reason: 'low-disk-space',
    conserving: false,
  });

  // A throwing disk probe fails open (and the modern reader is also absent).
  const brokenProbe = loadOtaModule({
    freeDiskAsync: async () => {
      throw new Error('native disk probe unavailable');
    },
  });
  assertDecision(await brokenProbe.exports.evaluateSilentOtaPrefetchGate(), {
    allowed: true,
    reason: 'allowed',
    conserving: false,
  });
});

test('silent prefetch gate latches on a session memoryWarning but not on background trims', async () => {
  const { exports: ota, memoryBus } = loadOtaModule({});

  assert.equal(ota.hasSeenOtaSessionMemoryWarning(), false);

  // Background trims are routine and must not latch the session.
  memoryBus.dispatch('background');
  assert.equal(ota.hasSeenOtaSessionMemoryWarning(), false);
  assert.equal((await ota.evaluateSilentOtaPrefetchGate()).allowed, true);

  // A genuine OS memory warning latches for the rest of the session.
  memoryBus.dispatch('memoryWarning');
  assert.equal(ota.hasSeenOtaSessionMemoryWarning(), true);
  assertDecision(await ota.evaluateSilentOtaPrefetchGate(), {
    allowed: false,
    reason: 'memory-warning',
    conserving: false,
  });

  // Test reset clears the latch (listeners stay subscribed for future warnings).
  ota.__resetOtaSessionMemoryWarningForTests();
  assert.equal(ota.hasSeenOtaSessionMemoryWarning(), false);

  // A warning already recorded in diagnostics before first evaluation also latches.
  const seeded = loadOtaModule({ initialTrimReason: 'memoryWarning' });
  assert.equal(seeded.exports.hasSeenOtaSessionMemoryWarning(), true);
});

test('ota check watchdog resolves fast values, rejects hung checks, and cleans its timer', async () => {
  const { exports: ota, timers, clearedTimerIds } = loadOtaModule({ fakeTimers: true });

  // Fast resolution passes through and the watchdog timer is cleared.
  const fast = ota.withOtaCheckWatchdog(Promise.resolve(42));
  assert.equal(timers.size, 1, 'watchdog timer armed');
  const [armed] = Array.from(timers.values());
  assert.equal(armed.ms, 15_000, 'watchdog uses OTA_CHECK_TIMEOUT_MS');
  assert.equal(await fast, 42);
  assert.equal(timers.size, 0, 'watchdog timer removed after settle');
  assert.deepEqual(clearedTimerIds, [armed.id], 'clearTimeout ran for the watchdog timer');

  // A hung native check rejects when the watchdog fires instead of stalling JS.
  const hung = ota.withOtaCheckWatchdog(new Promise<number>(() => undefined));
  const [hangTimer] = Array.from(timers.values());
  hangTimer.fn();
  await assert.rejects(hung, /timed out after 15000ms/);
});

test('ota prefetch decision breadcrumb is concise and PII-free', () => {
  const { exports: ota, breadcrumbs } = loadOtaModule({});

  ota.logOtaPrefetchDecisionBreadcrumb({ allowed: false, reason: 'conserving', conserving: true });

  assert.equal(breadcrumbs.length, 1);
  const breadcrumb = breadcrumbs[0] as {
    message: string;
    category: string;
    level: string;
    data: Record<string, unknown>;
  };
  assert.equal(breadcrumb.message, 'ota.prefetch_decision');
  assert.equal(breadcrumb.category, 'ota');
  assert.equal(breadcrumb.level, 'info');
  assert.equal(breadcrumb.data.allowed, false);
  assert.equal(breadcrumb.data.reason, 'conserving');
  assert.equal(breadcrumb.data.conserving, true);
  assert.equal(
    Object.keys(breadcrumb.data).sort().join(','),
    'allowed,conserving,reason',
    'breadcrumb data carries exactly the three decision fields',
  );
});

test('shake host render gate can never mount the Reanimated sensor on unsafe Android builds', () => {
  const shakeSource = readFileSync(
    resolve(repoRoot, 'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx'),
    'utf8',
  );

  const gateOffset = shakeSource.indexOf(
    "(Platform.OS !== 'android' || isAndroidWorkletsTeardownSafe())",
  );
  const mountOffset = shakeSource.indexOf('<ReanimatedShakeMotionSensor');
  assert.ok(gateOffset > 0, 'render-side teardown-safety gate must exist');
  assert.ok(mountOffset > gateOffset, 'gate must sit on the sensor mount condition');
  assert.match(
    shakeSource,
    /sensorGeneration > 0 && \(Platform\.OS === 'android' \|\| Platform\.OS === 'ios'\) && \(Platform\.OS !== 'android' \|\| isAndroidWorkletsTeardownSafe\(\)\)/,
  );
});

test('persisted candle cache skips/cools down writes under memory pressure and storage-full', () => {
  const candleSource = readFileSync(
    resolve(repoRoot, 'src/domain/candles/state/persistedCandleCache.ts'),
    'utf8',
  );

  // Recent-memory-pressure window + 5-minute storage-full cooldown.
  assert.match(candleSource, /export const hasRecentMemoryPressure = /);
  assert.match(candleSource, /CANDLE_CACHE_MEMORY_WARNING_COOLDOWN_MS = 5 \* 60_000;/);
  assert.match(candleSource, /CANDLE_CACHE_STORAGE_FULL_COOLDOWN_MS = 5 \* 60_000;/);
  assert.match(candleSource, /reason === 'memoryWarning'/);
  assert.match(candleSource, /lastCandleCacheMemoryWarningAtMs = Date\.now\(\);/);

  // Storage-full errors (SQLiteFull / ENOSPC / disk full) trip the cooldown.
  assert.match(candleSource, /const isStorageFullError = /);
  assert.match(candleSource, /sqlitefull\|database is full\|database full\|disk full\|no space left\|enospc/);
  assert.match(
    candleSource,
    /candleCacheStorageFullCooldownUntilMs = Date\.now\(\) \+ CANDLE_CACHE_STORAGE_FULL_COOLDOWN_MS;/,
  );

  // Persist entry point skips early under cooldown, before signature/sanitize work.
  assert.match(
    candleSource,
    /export const persistCanonicalCandleCache = \([\s\S]*?if \(isPersistedCandleCacheWriteCoolingDown\(\)\) \{\s*return;\s*\}/,
  );

  // The scheduled flush also drops writes that fire during a cooldown.
  assert.match(
    candleSource,
    /const flushPersistedEntry = \([\s\S]*?if \(isPersistedCandleCacheWriteCoolingDown\(\)\) \{\s*clearPersistedCandleCacheSignatures\(\[key\]\);\s*return;\s*\}/,
  );
});
