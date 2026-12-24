// =============================================================================
// FILE: src/utils/otaCrashRecovery.ts
// PURPOSE: Multi-layer OTA anti-brick and crash-loop self-healing engine.
//
// WHY THIS EXISTS:
//   If a shipped OTA update crashes immediately on startup (during module
//   evaluation, async boot restore, or React render), normal JS update checks
//   (`useOtaUpdateOnLaunch` after 1.5s) never get a chance to run before the
//   OS terminates the process — leaving users stuck in a crash loop on every
//   tap of the app icon.
//
// HOW THIS PROTECTS BOTH SHIPPED STORE BINARIES (#102 / #43) AND FUTURE BUILDS:
//   1. Boot Crash-Loop Watchdog (persisted in AsyncStorage, read BEFORE
//      `expo-router/build/qualified-entry` evaluates):
//      - Tracks `incompleteBoots` and `explicitCrashes` per `(updateId, version)`.
//      - If the previous launch recorded an explicit boot crash (`>= 1`) or
//        failed to reach healthy uptime twice in a row within 5 minutes
//        (`>= 2` incomplete boots), enters Safe Recovery Mode BEFORE loading
//        any app screen/store/service and automatically fetches & applies a
//        fixed OTA update from XPrem.
//   2. Live Fatal JS Error Interceptor (installed BEFORE `Sentry.init()`):
//      - Because Sentry wraps the previous `ErrorUtils` global handler, Sentry
//        ALWAYS captures and flushes the fatal crash with full device/OS/OTA
//        context FIRST, then invokes our handler.
//      - When the minimal recovery host is mounted and not yet in recovery, we
//        persist the crash, switch immediately to `<OtaSafeRecoveryScreen />`,
//        suppress RN's `SIGABRT` teardown, and download/apply any fixed OTA
//        with 0ms delay.
//   3. Module-Load Catch in `entry-classic.js`:
//      - Catches synchronous exceptions thrown while evaluating `app/_layout.tsx`
//        or any imported screen/store, reports to Sentry best-effort, and enters
//        Safe Recovery Mode automatically.
//   4. Native `app.json` (`checkAutomatically: "ON_ERROR_RECOVERY"`):
//      - On next native Store binaries, enables `expo-updates` native
//        `ERROR_RECOVERY_ONLY` remote fetch & rollback even for pre-JS crashes,
//        with zero behavior change on healthy launches.
//
// DEPENDENCY DISCIPLINE:
//   Keep imports ultra-minimal (no Zustand, React Query, Reanimated, Expo
//   Router, FastPressable, Ionicons, or trading modules) so a broken app module
//   can NEVER break recovery itself.
// =============================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Updates from 'expo-updates';
import { AppState, Platform } from 'react-native';
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';
import { serializeStartupError } from './errorSerialization';
import { redactSensitiveString } from './securityRedaction';
import {
  __resetSharedOtaCoordinatorsForTests,
  runSharedOtaCheck,
  runSharedOtaReload,
  waitForForegroundBeforeOtaReload,
} from './otaReload';

export const OTA_BOOT_WATCHDOG_STORAGE_KEY = 'rtx5.ota.boot_watchdog.v1';

// Time the real app UI (`InnerLayout`) must survive cleanly before boot counters reset.
// 1.5s after `InnerLayout` has hydrated preferences, restored session, loaded fonts, and
// painted is long enough to catch real Frame-0/mount crash loops while short enough that
// normal quick open -> close -> reopen checks (e.g. testing a silent OTA update) never
// falsely accumulate `incompleteBoots`.
export const OTA_BOOT_HEALTHY_SETTLE_MS = 1500;

// Window during which repeated explicit crashes count as a crash loop (5 min).
export const OTA_CRASH_LOOP_WINDOW_MS = 5 * 60 * 1000;

// Tighter window for silent incomplete boots (with 0 explicit JS crashes). Real pre-UI
// native crash loops happen back-to-back within 90s; normal quick app checks spaced a
// couple of minutes apart must never false-trigger Safe Recovery Mode.
export const OTA_INCOMPLETE_BOOT_WINDOW_MS = 90 * 1000;

// Number of prior consecutive silent incomplete boots (0 explicit crashes) required to
// trigger pre-load Safe Recovery (3 prior failed launches within 90s => 4th launch
// enters Safe Recovery before loading app code). Explicit JS crashes (`explicitCrashes >= 1`)
// still trigger immediately on the very next launch.
export const OTA_INCOMPLETE_BOOT_THRESHOLD = 3;

// Cap initial AsyncStorage read so slow/corrupted storage never stalls healthy launches.
export const OTA_BOOT_WATCH_READ_TIMEOUT_MS = 100;

// Cap `prepareForOtaReload()` quiesce wait during emergency recovery reload.
// Android gets a longer outer budget because native teardown needs more drain
// time there; the inner prepare budget is 2400ms on Android and 1400ms else.
export const OTA_RECOVERY_QUIESCE_TIMEOUT_MS = 1500;
export const OTA_RECOVERY_QUIESCE_TIMEOUT_MS_ANDROID = 2600;

const resolveOtaRecoveryQuiesceMs = (platformOs: string): number =>
  platformOs === 'android' ? 2400 : 1400;

const resolveOtaRecoveryQuiesceOuterMs = (platformOs: string): number =>
  platformOs === 'android' ? OTA_RECOVERY_QUIESCE_TIMEOUT_MS_ANDROID : OTA_RECOVERY_QUIESCE_TIMEOUT_MS;

// Watchdog timeout if native `Updates.reloadAsync()` fails to restart the JS runtime.
export const OTA_RECOVERY_RELOAD_TIMEOUT_MS = 9000;

// Bounded retry policy for XPrem manifest/bundle fetches during recovery.
const OTA_RECOVERY_RETRY_LIMIT = 2;
const OTA_RECOVERY_RETRY_DELAY_MS = 1000;

export type OtaRecoveryPhase =
  | 'inactive'
  | 'checking'
  | 'downloading'
  | 'restarting'
  | 'no-update'
  | 'error';

export type OtaRecoveryReason =
  | 'boot-crash-loop'
  | 'module-load-error'
  | 'fatal-js-error'
  | 'error-boundary'
  | 'manual';

export interface BootWatchdogRecord {
  updateKey: string;
  incompleteBoots: number;
  explicitCrashes: number;
  lastAttemptAt: number;
  lastCrashSummary: string | null;
}

export interface OtaRecoverySnapshot {
  active: boolean;
  phase: OtaRecoveryPhase;
  reason: OtaRecoveryReason | null;
  errorSummary: string | null;
  statusMessage: string | null;
  targetVersion: string | null;
  retryNonce: number;
  bypassBootWatch: boolean;
}

type ErrorUtilsLike = {
  getGlobalHandler?: () => ((error: Error, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void;
};

type GlobalWithErrorUtils = typeof globalThis & {
  ErrorUtils?: ErrorUtilsLike;
  __rtx5NotifyAppReady?: () => void;
};

type RecoveryDependencies = {
  storage: Pick<typeof AsyncStorage, 'getItem' | 'setItem' | 'removeItem'>;
  updates: {
    isEnabled: boolean;
    isEmbeddedLaunch?: boolean;
    isEmergencyLaunch?: boolean;
    updateId?: string | null;
    latestContext?: { isUpdatePending?: boolean } | null;
    checkForUpdateAsync: typeof Updates.checkForUpdateAsync;
    fetchUpdateAsync: typeof Updates.fetchUpdateAsync;
    reloadAsync: typeof Updates.reloadAsync;
  };
  platformOs: () => string;
  isDev: () => boolean;
  now: () => number;
  quiesceBeforeReload: () => Promise<void>;
};

const defaultQuiesceBeforeReload = async (): Promise<void> => {
  try {
    const mod = await import('./otaSessionQuiesce');
    if (typeof mod.prepareForOtaReload === 'function') {
      let platformOs = 'unknown';
      try {
        const candidate = deps.platformOs();
        if (typeof candidate === 'string' && candidate.length > 0) platformOs = candidate;
      } catch {
        try {
          platformOs = Platform.OS;
        } catch {
          platformOs = 'unknown';
        }
      }
      await mod.prepareForOtaReload(resolveOtaRecoveryQuiesceMs(platformOs));
    }
  } catch {
    // Never let session quiesce failures block emergency OTA recovery reload.
  }
};

const releaseReloadQuiesceBestEffort = (): void => {
  try {
    void import('./otaSessionQuiesce')
      .then((mod) => {
        if (typeof mod.releaseOtaReloadQuiesce === 'function') {
          mod.releaseOtaReloadQuiesce();
        }
      })
      .catch(() => undefined);
  } catch {
    // Non-fatal in minimal test/recovery contexts.
  }
};

const createDefaultDependencies = (): RecoveryDependencies => ({
  storage: AsyncStorage,
  updates: {
    get isEnabled() {
      return Boolean(Updates.isEnabled);
    },
    get isEmbeddedLaunch() {
      return Boolean(Updates.isEmbeddedLaunch);
    },
    get isEmergencyLaunch() {
      return Boolean((Updates as { isEmergencyLaunch?: boolean }).isEmergencyLaunch);
    },
    get updateId() {
      return Updates.updateId ?? null;
    },
    get latestContext() {
      return Updates.latestContext ?? null;
    },
    checkForUpdateAsync: (...args) => Updates.checkForUpdateAsync(...args),
    fetchUpdateAsync: (...args) => Updates.fetchUpdateAsync(...args),
    reloadAsync: (...args) => Updates.reloadAsync(...args),
  },
  platformOs: () => Platform.OS,
  isDev: () => typeof __DEV__ !== 'undefined' && Boolean(__DEV__),
  now: () => Date.now(),
  quiesceBeforeReload: defaultQuiesceBeforeReload,
});

let deps: RecoveryDependencies = createDefaultDependencies();

const INITIAL_SNAPSHOT: OtaRecoverySnapshot = {
  active: false,
  phase: 'inactive',
  reason: null,
  errorSummary: null,
  statusMessage: null,
  targetVersion: null,
  retryNonce: 0,
  bypassBootWatch: false,
};

let snapshot: OtaRecoverySnapshot = { ...INITIAL_SNAPSHOT };
const listeners = new Set<() => void>();

let fatalInterceptorInstalled = false;
let previousNativeFatalHandler: ((error: Error, isFatal?: boolean) => void) | undefined;
let recoveryHostMounted = false;
let bootHealthy = false;
let innerLayoutMounted = false;
let bootCrashRecordedThisSession = false;
let bootRecordClearedThisSession = false;
let pendingBootPersistTimer: ReturnType<typeof setTimeout> | null = null;
let bootWatchPromise: Promise<'proceed' | 'recover'> | null = null;
let inFlightRecoveryPromise: Promise<void> | null = null;
let backgroundResetCleanup: (() => void) | null = null;

const cancelPendingBootPersistTimer = () => {
  if (pendingBootPersistTimer !== null) {
    clearTimeout(pendingBootPersistTimer);
    pendingBootPersistTimer = null;
  }
};

const emitSnapshot = () => {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Listener errors must never destabilize crash recovery.
    }
  }
};

const updateSnapshot = (patch: Partial<OtaRecoverySnapshot>) => {
  snapshot = { ...snapshot, ...patch };
  emitSnapshot();
};

const delayMs = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const raceWithTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
};

const sanitizeCrashSummary = (error: unknown): string | null => {
  if (error === undefined || error === null) return null;
  try {
    const serialized = serializeStartupError(error);
    const raw = serialized.message || serialized.name || 'Unexpected error';
    const cleaned = redactSensitiveString(raw).trim();
    if (!cleaned) return null;
    return cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned;
  } catch {
    return 'Unexpected startup error';
  }
};

const extractManifestVersion = (manifest: unknown): string | null => {
  if (!manifest || typeof manifest !== 'object') return null;
  const extra = (manifest as { extra?: unknown }).extra;
  if (!extra || typeof extra !== 'object') return null;
  const expoClient = (extra as { expoClient?: unknown }).expoClient;
  if (!expoClient || typeof expoClient !== 'object') return null;
  const version = (expoClient as { version?: unknown }).version;
  return typeof version === 'string' && version.trim() ? version.trim() : null;
};

const parseBootWatchdogRecord = (raw: string | null): BootWatchdogRecord | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<BootWatchdogRecord> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.updateKey !== 'string' || !parsed.updateKey.trim()) return null;
    const incompleteBoots =
      typeof parsed.incompleteBoots === 'number' && Number.isFinite(parsed.incompleteBoots)
        ? Math.max(0, Math.floor(parsed.incompleteBoots))
        : 0;
    const explicitCrashes =
      typeof parsed.explicitCrashes === 'number' && Number.isFinite(parsed.explicitCrashes)
        ? Math.max(0, Math.floor(parsed.explicitCrashes))
        : 0;
    const lastAttemptAt =
      typeof parsed.lastAttemptAt === 'number' && Number.isFinite(parsed.lastAttemptAt)
        ? parsed.lastAttemptAt
        : 0;
    const lastCrashSummary =
      typeof parsed.lastCrashSummary === 'string' && parsed.lastCrashSummary.trim()
        ? parsed.lastCrashSummary.trim()
        : null;
    return {
      updateKey: parsed.updateKey,
      incompleteBoots,
      explicitCrashes,
      lastAttemptAt,
      lastCrashSummary,
    };
  } catch {
    return null;
  }
};

/**
 * Stable identifier for the currently running JS bundle (OTA update ID + display version).
 * Changing OTA updates or reinstalling a Store build automatically rotates this key and
 * resets any prior crash-loop counters.
 */
export function getOtaBootUpdateKey(): string {
  const updateId = deps.updates.updateId || 'embedded';
  return `${updateId}:${APP_DISPLAY_VERSION}`;
}

/**
 * Returns true on native production builds where `expo-updates` is enabled.
 */
export function canUseOtaCrashRecovery(): boolean {
  try {
    return (
      deps.platformOs() !== 'web' &&
      !deps.isDev() &&
      Boolean(deps.updates.isEnabled)
    );
  } catch {
    return false;
  }
}

/**
 * Pure decision helper determining whether persisted boot telemetry indicates an
 * active startup crash loop for the current bundle.
 */
export function shouldTriggerBootRecovery(
  record: BootWatchdogRecord | null,
  currentUpdateKey: string,
  nowMs: number,
): boolean {
  if (!record) return false;
  if (record.updateKey !== currentUpdateKey) return false;
  if (record.lastAttemptAt <= 0) return false;
  const elapsedMs = nowMs - record.lastAttemptAt;
  if (elapsedMs < 0 || elapsedMs > OTA_CRASH_LOOP_WINDOW_MS) {
    return false;
  }
  if (record.explicitCrashes >= 1) {
    return true;
  }
  return (
    elapsedMs <= OTA_INCOMPLETE_BOOT_WINDOW_MS &&
    record.incompleteBoots >= OTA_INCOMPLETE_BOOT_THRESHOLD
  );
}

const persistBootRecord = async (record: BootWatchdogRecord): Promise<void> => {
  try {
    await deps.storage.setItem(OTA_BOOT_WATCHDOG_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Storage failures must never break app startup or crash recovery.
  }
};

const clearBootRecord = async (): Promise<void> => {
  bootRecordClearedThisSession = true;
  cancelPendingBootPersistTimer();
  try {
    await deps.storage.removeItem(OTA_BOOT_WATCHDOG_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors.
  }
};

const readBootRecordWithTimeout = async (): Promise<BootWatchdogRecord | null> => {
  try {
    const raw = await raceWithTimeout<string | null>(
      deps.storage.getItem(OTA_BOOT_WATCHDOG_STORAGE_KEY).catch(() => null),
      OTA_BOOT_WATCH_READ_TIMEOUT_MS,
      null,
    );
    return parseBootWatchdogRecord(raw);
  } catch {
    return null;
  }
};

/**
 * Returns the latest immutable Safe Recovery snapshot for `useSyncExternalStore`.
 */
export function getOtaRecoverySnapshot(): OtaRecoverySnapshot {
  return snapshot;
}

/**
 * Subscribes a React component to Safe Recovery state transitions.
 */
export function subscribeOtaRecovery(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Tracks whether a root component capable of rendering `<OtaSafeRecoveryScreen />`
 * is mounted. Fatal interception only suppresses native `SIGABRT` when the recovery
 * host is mounted so pre-mount fatal crashes still fall through to native
 * `expo-updates` `ErrorRecovery`.
 */
export function setOtaRecoveryHostMounted(mounted: boolean): void {
  recoveryHostMounted = mounted;
}

/**
 * Dismisses the Frame-0 boot splash overlay if still visible so the Safe Recovery
 * UI is never hidden behind the startup logo.
 */
const dismissBootSplashOverlay = () => {
  try {
    const notifyReady = (globalThis as GlobalWithErrorUtils).__rtx5NotifyAppReady;
    if (typeof notifyReady === 'function') {
      notifyReady();
    }
  } catch {
    // Ignore splash dismissal errors.
  }
};

/**
 * Records an explicit startup crash (ErrorBoundary, module-load, or fatal JS error)
 * so that even if the user force-quits or the OS terminates the app, the very next
 * launch enters Safe Recovery Mode before executing broken app code.
 */
export function recordOtaBootCrash(
  reason: OtaRecoveryReason,
  error?: unknown,
): Promise<void> {
  if (!canUseOtaCrashRecovery() || bootHealthy || bootCrashRecordedThisSession) {
    return Promise.resolve();
  }
  bootCrashRecordedThisSession = true;
  bootRecordClearedThisSession = false;
  cancelPendingBootPersistTimer();
  const updateKey = getOtaBootUpdateKey();
  const nowMs = deps.now();
  const summary = sanitizeCrashSummary(error) ?? reason;

  return (async () => {
    const existing = await readBootRecordWithTimeout();
    const sameActiveWindow =
      existing !== null &&
      existing.updateKey === updateKey &&
      nowMs - existing.lastAttemptAt <= OTA_CRASH_LOOP_WINDOW_MS;

    await persistBootRecord({
      updateKey,
      incompleteBoots: sameActiveWindow ? Math.max(1, existing.incompleteBoots) : 1,
      explicitCrashes: (sameActiveWindow ? existing.explicitCrashes : 0) + 1,
      lastAttemptAt: nowMs,
      lastCrashSummary: summary,
    });
  })();
}

/**
 * Marks the current boot as healthy after the real app UI has survived cleanly for
 * `OTA_BOOT_HEALTHY_SETTLE_MS`. Clears any persisted crash counters.
 */
export function markOtaBootHealthy(): void {
  if (bootHealthy) return;
  bootHealthy = true;
  if (backgroundResetCleanup) {
    backgroundResetCleanup();
    backgroundResetCleanup = null;
  }
  if (!canUseOtaCrashRecovery()) return;
  void clearBootRecord();
}

const ANDROID_BACKGROUND_CLEAR_BOOT_RECORD_DEFER_MS = 100;

/**
 * Marks that `InnerLayout` has mounted. If the user cleanly backgrounds the app
 * right after seeing the real UI (with zero crashes recorded), reset `incompleteBoots`
 * so quick open-and-switch behavior never false-triggers Safe Recovery Mode.
 */
export function markOtaInnerLayoutMounted(): void {
  if (innerLayoutMounted) return;
  innerLayoutMounted = true;
  if (!canUseOtaCrashRecovery() || bootHealthy) return;

  try {
    let androidBackgroundClearTimer: ReturnType<typeof setTimeout> | null = null;
    let isBackgrounded = false;
    const clearPendingAndroidBackgroundClear = () => {
      if (androidBackgroundClearTimer !== null) {
        clearTimeout(androidBackgroundClearTimer);
        androidBackgroundClearTimer = null;
      }
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      isBackgrounded = nextState === 'background';
      if (nextState === 'active') {
        clearPendingAndroidBackgroundClear();
        return;
      }
      // On iOS, swiping directly into the App Switcher to force-close fires `'inactive'`
      // before (or without completing) `'background'`. Because `InnerLayout` has already
      // mounted with 0 crashes, clearing `incompleteBoots` on `'inactive'` prevents
      // quick iOS swipe-kill false positives while `bootHealthy` stays false until settle
      // so any real explicit JS crash still records `explicitCrashes: 1`.
      if (
        nextState === 'inactive' &&
        deps.platformOs() === 'ios' &&
        !bootCrashRecordedThisSession &&
        !bootHealthy
      ) {
        void clearBootRecord();
        return;
      }
      if (nextState === 'background' && !bootCrashRecordedThisSession && !bootHealthy) {
        if (deps.platformOs() === 'android') {
          clearPendingAndroidBackgroundClear();
          androidBackgroundClearTimer = setTimeout(() => {
            androidBackgroundClearTimer = null;
            if (isBackgrounded && !bootCrashRecordedThisSession && !bootHealthy) {
              void clearBootRecord();
            }
          }, ANDROID_BACKGROUND_CLEAR_BOOT_RECORD_DEFER_MS);
        } else {
          void clearBootRecord();
        }
      }
    });
    backgroundResetCleanup = () => {
      isBackgrounded = false;
      clearPendingAndroidBackgroundClear();
      try {
        subscription.remove();
      } catch {
        // Ignore cleanup errors.
      }
    };
  } catch {
    // Ignore AppState listener errors in non-RN test environments.
  }
}

/**
 * Begins the async boot watchdog check (idempotent). Called as early as possible
 * in `entry-classic.js` so the AsyncStorage read overlaps with Frame-0 splash paint.
 */
export function beginOtaBootWatch(): Promise<'proceed' | 'recover'> {
  if (bootWatchPromise) return bootWatchPromise;

  if (!canUseOtaCrashRecovery() || snapshot.bypassBootWatch) {
    bootWatchPromise = Promise.resolve('proceed');
    return bootWatchPromise;
  }

  bootWatchPromise = (async (): Promise<'proceed' | 'recover'> => {
    const updateKey = getOtaBootUpdateKey();
    const nowMs = deps.now();
    const record = await readBootRecordWithTimeout();

    if (shouldTriggerBootRecovery(record, updateKey, nowMs)) {
      activateOtaSafeRecovery(
        'boot-crash-loop',
        record?.lastCrashSummary ? new Error(record.lastCrashSummary) : undefined,
      );
      return 'recover';
    }

    const sameActiveWindow =
      record !== null &&
      record.updateKey === updateKey &&
      nowMs - record.lastAttemptAt >= 0 &&
      nowMs - record.lastAttemptAt <= OTA_CRASH_LOOP_WINDOW_MS;
    const sameIncompleteWindow =
      sameActiveWindow &&
      nowMs - record.lastAttemptAt <= OTA_INCOMPLETE_BOOT_WINDOW_MS;

    // Defer persisting this boot attempt by one macrotask so the read-only
    // `rtx5-user-preferences` query enters Android's serial SQLite queue AHEAD
    // of this disk write transaction while still landing well before app settle.
    const nextRecord: BootWatchdogRecord = {
      updateKey,
      incompleteBoots: (sameIncompleteWindow ? record.incompleteBoots : 0) + 1,
      explicitCrashes: sameActiveWindow ? record.explicitCrashes : 0,
      lastAttemptAt: nowMs,
      lastCrashSummary: sameActiveWindow ? record.lastCrashSummary : null,
    };
    cancelPendingBootPersistTimer();
    pendingBootPersistTimer = setTimeout(() => {
      pendingBootPersistTimer = null;
      if (!bootHealthy && !bootCrashRecordedThisSession && !bootRecordClearedThisSession) {
        void persistBootRecord(nextRecord);
      }
    }, 0);

    return 'proceed';
  })();

  return bootWatchPromise;
}

/**
 * Awaits the in-flight boot watchdog decision before evaluating app modules.
 */
export function waitForOtaBootWatch(): Promise<'proceed' | 'recover'> {
  if (snapshot.bypassBootWatch) {
    return Promise.resolve('proceed');
  }
  return beginOtaBootWatch();
}

/**
 * Runs a deduplicated check -> download -> quiesce -> reload OTA recovery cycle
 * against XPrem (`otadeploy.yopips.com`).
 */
export function runOtaRecoveryUpdate(): Promise<void> {
  if (inFlightRecoveryPromise) {
    return inFlightRecoveryPromise;
  }

  if (!canUseOtaCrashRecovery()) {
    updateSnapshot({
      phase: 'no-update',
      statusMessage: 'Automatic update recovery is only active in production builds.',
    });
    return Promise.resolve();
  }

  const run = (async () => {
    updateSnapshot({
      phase: 'checking',
      statusMessage: 'Checking for the latest RTX5 update fix...',
    });

    const reloadIntoUpdate = async () => {
      updateSnapshot({
        phase: 'restarting',
        statusMessage: 'Applying fix and restarting RTX5...',
      });

      // Clear prior crash counters for the outgoing bundle before restarting.
      await raceWithTimeout(clearBootRecord(), 400, undefined);

      // Flush in-flight auth/session writes with a strict timeout so wedged storage
      // cannot block emergency recovery reload. Android gets the longer budget.
      let recoveryPlatformOs = 'unknown';
      try {
        const candidate = deps.platformOs();
        if (typeof candidate === 'string' && candidate.length > 0) recoveryPlatformOs = candidate;
      } catch {
        recoveryPlatformOs = 'unknown';
      }
      await raceWithTimeout(
        deps.quiesceBeforeReload().catch(() => undefined),
        resolveOtaRecoveryQuiesceOuterMs(recoveryPlatformOs),
        undefined,
      );

      // Never reload while backgrounded. Only wait when a real RN AppState
      // value exists, so pure-Node unit tests without AppState stay clean.
      let hasRealAppState = false;
      try {
        hasRealAppState = typeof AppState?.currentState === 'string';
      } catch {
        hasRealAppState = false;
      }
      if (hasRealAppState) {
        await waitForForegroundBeforeOtaReload();
      }

      let reloadStalled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          runSharedOtaReload(() => deps.updates.reloadAsync()),
          new Promise<void>((_, reject) => {
            stallTimer = setTimeout(() => {
              reloadStalled = true;
              reject(new Error('Restart did not complete automatically. Please tap Retry or reopen RTX5.'));
            }, OTA_RECOVERY_RELOAD_TIMEOUT_MS);
          }),
        ]);
      } catch (reloadError) {
        releaseReloadQuiesceBestEffort();
        throw reloadError;
      } finally {
        if (stallTimer !== null) {
          clearTimeout(stallTimer);
        }
      }

      if (reloadStalled) {
        releaseReloadQuiesceBestEffort();
        throw new Error('Restart did not complete automatically. Please tap Retry or reopen RTX5.');
      }
    };

    const isNativeUpdatePending = (): boolean =>
      Boolean(deps.updates.latestContext?.isUpdatePending);

    try {
      // If a fixed update is already downloaded & pending natively, restart immediately
      // (unless the user already dismissed Safe Recovery to open the app).
      if (isNativeUpdatePending()) {
        if (!snapshot.active) return;
        await reloadIntoUpdate();
        return;
      }

      let checkResult: Awaited<ReturnType<typeof Updates.checkForUpdateAsync>> | null = null;
      let lastCheckError: unknown = null;
      for (let attempt = 1; attempt <= OTA_RECOVERY_RETRY_LIMIT; attempt += 1) {
        try {
          checkResult = await runSharedOtaCheck(() => deps.updates.checkForUpdateAsync());
          lastCheckError = null;
          break;
        } catch (error) {
          lastCheckError = error;
          if (attempt < OTA_RECOVERY_RETRY_LIMIT) {
            await delayMs(OTA_RECOVERY_RETRY_DELAY_MS * attempt);
          }
        }
      }

      if (!snapshot.active) {
        return;
      }

      if (lastCheckError || !checkResult) {
        throw lastCheckError ?? new Error('Unable to reach the update server.');
      }

      if (checkResult.isAvailable || checkResult.isRollBackToEmbedded) {
        const remoteVersion = checkResult.isAvailable
          ? extractManifestVersion(checkResult.manifest)
          : null;

        updateSnapshot({
          phase: 'downloading',
          targetVersion: remoteVersion,
          statusMessage: remoteVersion
            ? `Downloading RTX5 v${remoteVersion} fix...`
            : 'Downloading RTX5 update fix...',
        });

        let fetchResult: Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null = null;
        let lastFetchError: unknown = null;
        for (let attempt = 1; attempt <= OTA_RECOVERY_RETRY_LIMIT; attempt += 1) {
          try {
            fetchResult = await deps.updates.fetchUpdateAsync();
            lastFetchError = null;
            break;
          } catch (error) {
            lastFetchError = error;
            if (attempt < OTA_RECOVERY_RETRY_LIMIT) {
              await delayMs(OTA_RECOVERY_RETRY_DELAY_MS * attempt);
            }
          }
        }

        // If the user tapped "Try Opening App" while downloading, let the newly staged
        // bundle sit quietly on disk for next launch and NEVER force a mid-session reload.
        if (!snapshot.active) {
          return;
        }

        if (lastFetchError || !fetchResult) {
          throw lastFetchError ?? new Error('Failed to download the update fix.');
        }

        if (
          fetchResult.isNew ||
          fetchResult.isRollBackToEmbedded ||
          isNativeUpdatePending()
        ) {
          if (!snapshot.active) return;
          await reloadIntoUpdate();
          return;
        }
      }

      if (!snapshot.active) {
        return;
      }

      updateSnapshot({
        phase: 'no-update',
        statusMessage:
          'No newer update is available yet. We reported this issue automatically — tap Check Again once a fix is published, or try opening the app.',
      });
    } catch (error) {
      if (!snapshot.active) {
        return;
      }
      const summary = sanitizeCrashSummary(error);
      updateSnapshot({
        phase: 'error',
        statusMessage:
          summary ||
          'Could not check for updates. Check your internet connection and tap Retry.',
      });
    }
  })();

  inFlightRecoveryPromise = run.finally(() => {
    inFlightRecoveryPromise = null;
  });

  return inFlightRecoveryPromise;
}

/**
 * Activates Safe Recovery Mode immediately, dismisses the boot splash overlay,
 * and starts downloading any available OTA fix from XPrem with 0ms delay.
 */
export function activateOtaSafeRecovery(
  reason: OtaRecoveryReason,
  error?: unknown,
): void {
  dismissBootSplashOverlay();

  if (snapshot.active) {
    // Already in Safe Recovery Mode — never loop or overwrite the initial crash reason.
    return;
  }

  const summary = sanitizeCrashSummary(error);
  updateSnapshot({
    active: true,
    phase: 'checking',
    reason,
    errorSummary: summary,
    statusMessage: 'Checking for the latest RTX5 update fix...',
    targetVersion: null,
  });

  void runOtaRecoveryUpdate();
}

/**
 * Allows the user to manually exit Safe Recovery Mode and attempt opening the app
 * (e.g. if offline or no newer OTA fix is published yet).
 */
export function dismissOtaSafeRecoveryAndContinue(): void {
  releaseReloadQuiesceBestEffort();
  bootCrashRecordedThisSession = false;
  bootWatchPromise = Promise.resolve('proceed');
  void clearBootRecord();

  updateSnapshot({
    active: false,
    phase: 'inactive',
    reason: null,
    errorSummary: null,
    statusMessage: null,
    targetVersion: null,
    retryNonce: snapshot.retryNonce + 1,
    bypassBootWatch: true,
  });
}

/**
 * Best-effort lazy Sentry reporting for pre-`RootLayout` module evaluation crashes
 * caught directly inside `entry-classic.js`.
 */
export function reportBootstrapCrashToSentry(
  reason: OtaRecoveryReason,
  error: unknown,
): void {
  try {
    void import('../services/sentry')
      .then(({ captureSentryException }) => {
        if (typeof captureSentryException === 'function') {
          captureSentryException(error, {
            recoveryReason: reason,
            otaUpdateId: deps.updates.updateId ?? null,
            otaVersion: APP_DISPLAY_VERSION,
            isEmbeddedLaunch: Boolean(deps.updates.isEmbeddedLaunch),
          });
        }
      })
      .catch(() => undefined);
  } catch {
    // Telemetry must never disrupt crash recovery.
  }
}

/**
 * Installs the fatal JS exception recovery interceptor on React Native's `ErrorUtils`.
 *
 * CRITICAL ORDERING:
 *   Call this BEFORE `Sentry.init()` runs (inside `entry-classic.js` and
 *   `installRuntimeConsole.ts`). That way Sentry wraps OUR handler:
 *     1. Fatal JS error fires -> Sentry captures & flushes full crash report FIRST!
 *     2. Sentry calls its `defaultHandler` -> OUR interceptor runs SECOND!
 *     3. If the recovery UI host is mounted & not already in recovery -> we switch
 *        to `<OtaSafeRecoveryScreen />`, auto-fetch the fixed OTA, and do NOT invoke
 *        RN's original `ExceptionsManager` (`SIGABRT`) so the user heals immediately!
 *     4. If pre-mount or already in recovery or dev mode -> forwards straight to
 *        RN's original handler (triggering native `expo-updates` `ErrorRecovery`).
 */
export function installOtaFatalErrorInterceptor(): void {
  if (fatalInterceptorInstalled) return;
  fatalInterceptorInstalled = true;

  const globalRef = globalThis as GlobalWithErrorUtils;
  const errorUtils = globalRef.ErrorUtils;
  if (!errorUtils || typeof errorUtils.setGlobalHandler !== 'function') {
    return;
  }

  previousNativeFatalHandler = errorUtils.getGlobalHandler?.();

  errorUtils.setGlobalHandler((error: Error, isFatal?: boolean) => {
    const fatal = Boolean(isFatal);

    // Record the startup crash if we haven't settled healthy yet (even pre-mount).
    if (fatal && canUseOtaCrashRecovery() && !bootHealthy) {
      void recordOtaBootCrash('fatal-js-error', error);
    }

    // Intercept fatal JS crashes in production once the recovery host is mounted
    // (and never recurse if a crash somehow occurred inside recovery itself).
    if (
      fatal &&
      canUseOtaCrashRecovery() &&
      recoveryHostMounted &&
      !snapshot.active
    ) {
      activateOtaSafeRecovery('fatal-js-error', error);
      return;
    }

    // Otherwise forward to React Native's original handler (which also triggers
    // native `expo-updates` ErrorRecovery with `ON_ERROR_RECOVERY` on pre-mount crashes).
    previousNativeFatalHandler?.(error, isFatal);
  });
}

/**
 * Test-only hook allowing unit tests to inject deterministic storage/Updates/clock
 * doubles and reset module state cleanly between test cases.
 */
export function __resetOtaCrashRecoveryForTests(
  overrides?: Partial<RecoveryDependencies>,
): void {
  if (backgroundResetCleanup) {
    backgroundResetCleanup();
    backgroundResetCleanup = null;
  }
  deps = {
    ...createDefaultDependencies(),
    ...(overrides ?? {}),
  };
  snapshot = { ...INITIAL_SNAPSHOT };
  listeners.clear();
  fatalInterceptorInstalled = false;
  previousNativeFatalHandler = undefined;
  recoveryHostMounted = false;
  bootHealthy = false;
  innerLayoutMounted = false;
  bootCrashRecordedThisSession = false;
  bootRecordClearedThisSession = false;
  cancelPendingBootPersistTimer();
  bootWatchPromise = null;
  inFlightRecoveryPromise = null;
  try {
    if (typeof __resetSharedOtaCoordinatorsForTests === 'function') {
      __resetSharedOtaCoordinatorsForTests();
    }
  } catch {
    // Shared coordinators are best-effort in minimal test contexts.
  }
}
