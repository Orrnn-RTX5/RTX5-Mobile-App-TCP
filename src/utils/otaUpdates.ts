/**
 * ============================================================================
 * FILE: src/utils/otaUpdates.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file implements the `useOtaUpdateOnLaunch()` React hook that checks for
 * Over-The-Air (OTA) updates via `expo-updates` on native production/staging/preview
 * builds and drives the `OtaUpdateModal` UI prompt.
 *
 * How it works in the UI:
 *   1. Waits 1.5s after launch (when AppState is `'active'`) or when returning
 *      to the foreground, then checks if a new EAS update is available.
 *   2. When an update is available, sets `visible: true` and `status: 'available'`
 *      so `OtaUpdateModal` appears over the screen.
 *   3. When the user taps "Install latest version", downloads the update while
 *      reporting live `progressPercent` (1–99%), then restarts into the new
 *      bundle (`status: 'restarting'`).
 *   4. If the user cancels/dismisses the modal (`onDismiss`), stays dismissed
 *      for the rest of the trading session (never interrupting active trades)
 *      and silently finishes staging the update bundle via `fetchUpdateAsync()`
 *      in the background so native `expo-updates` applies it automatically the
 *      next time the user closes and reopens the app (Android & iOS).
 * ============================================================================
 */

// Import standard React hooks for state, memoized callbacks, refs, and effects.
import { useCallback, useEffect, useRef, useState } from 'react';

// Import AppState and Platform from React Native to check foreground state and non-web platform.
import { AppState, type AppStateStatus, Platform } from 'react-native';

// Import NetInfo to retry previously offline OTA checks as soon as connectivity returns.
import NetInfo from '@react-native-community/netinfo';

// Import Expo Constants to read fallback update channel headers from `app.json` when native `Updates.channel` is empty.
import Constants from 'expo-constants';

// Import Expo Updates SDK for checking, downloading, and reloading OTA updates.
import * as Updates from 'expo-updates';

// Import the reload coordinator that prevents concurrent `Updates.reloadAsync()` calls,
// plus the shared single-flight locks and foreground guard shared with the other OTA paths.
import {
  createOtaReloadCoordinator,
  runSharedOtaCheck,
  runSharedOtaReload,
  waitForForegroundBeforeOtaReload,
} from './otaReload';

// Import pre-reload session quiesce helper so active logins and rotated refresh tokens are flushed before restart.
import { prepareForOtaReload, releaseOtaReloadQuiesce } from './otaSessionQuiesce';

// Import the human-readable app display version string shown in diagnostics and UI.
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';

// Import startup diagnostic logger and error serializer.
import { logStartupDiagnostic, serializeStartupError } from './startupDiagnostics';

// Silent background OTA policy: never interrupt the running session with an update popup
// modal or mid-session reload. Available updates download quietly in the background via
// `Updates.fetchUpdateAsync()` and automatically activate on the next cold app launch
// when the user closes and reopens the app (Android & iOS).
const OTA_SILENT_BACKGROUND_AUTO_APPLY = true;

// Wait 1.5s after launch before running the initial OTA update check so startup stays out of the critical path
// while still starting background pre-download early enough for silent staging.
const OTA_CHECK_DELAY_MS = 1500;

// Maximum time to silently pre-download a newly discovered OTA update in the background before revealing
// the prompt modal. On normal Wi-Fi/4G/5G the trimmed bundle finishes within this window so tapping
// "Install latest version" skips waiting and restarts immediately; on slower links the modal reveals
// cleanly while the exact same single-flight download keeps streaming in the background.
const OTA_SILENT_PREFETCH_REVEAL_MS = 4500;
const OTA_CONSERVED_LAUNCH_CHECK_DELAY_MS = 12_000;
// Short non-intrusive delay after tapping Cancel before silently staging the update in the
// background so the modal dismissal and active trading screens remain completely smooth,
// while still finishing before the user closes the app.
const OTA_DEFERRED_NEXT_LAUNCH_STAGE_DELAY_MS = 400;
const OTA_FOUR_GB_THRESHOLD_BYTES = 4.25 * 1024 * 1024 * 1024;

type OtaNetworkQualityModule = {
  isOfflineNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
  is2gCellularNetwork?: () => boolean;
};

let cachedOtaNetworkQuality: OtaNetworkQualityModule | null = null;
const readOtaNetworkQuality = (): OtaNetworkQualityModule | null => {
  if (cachedOtaNetworkQuality) return cachedOtaNetworkQuality;
  try {
    // Lazy require preserves isolated VM-sandbox unit tests that do not mock `./networkQuality`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedOtaNetworkQuality = require('./networkQuality') as OtaNetworkQualityModule;
    return cachedOtaNetworkQuality;
  } catch {
    return null;
  }
};

type OtaDeviceTierModule = {
  shouldConserveDeviceMemory?: () => boolean;
  hasConfirmedHighRamDevice?: () => boolean;
  getObservedTotalDeviceRamBytes?: () => number | null;
  subscribeDeviceMemoryConservation?: (listener: () => void) => () => void;
};

let cachedOtaDeviceTier: OtaDeviceTierModule | null = null;
let attemptedOtaDeviceTierLoad = false;
const readOtaDeviceTier = (): OtaDeviceTierModule | null => {
  if (attemptedOtaDeviceTierLoad) return cachedOtaDeviceTier;
  attemptedOtaDeviceTierLoad = true;
  try {
    // Lazy require preserves isolated VM-sandbox unit tests that do not mock `./devicePerformanceTier`.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedOtaDeviceTier = require('./devicePerformanceTier') as OtaDeviceTierModule;
    return cachedOtaDeviceTier;
  } catch {
    return null;
  }
};

const shouldDeferSilentOtaPrefetch = (): boolean => {
  const tier = readOtaDeviceTier();
  if (!tier) return false;
  if (tier.shouldConserveDeviceMemory?.()) return true;
  if (typeof tier.hasConfirmedHighRamDevice === 'function') {
    return !tier.hasConfirmedHighRamDevice();
  }
  if (Platform.OS !== 'web' && typeof tier.getObservedTotalDeviceRamBytes === 'function') {
    const observed = tier.getObservedTotalDeviceRamBytes();
    return observed === null || observed <= OTA_FOUR_GB_THRESHOLD_BYTES;
  }
  return false;
};

// Retry interval (1s) when waiting for `AppState.currentState === 'active'` at launch.
const OTA_ACTIVE_RETRY_MS = 1000;

// Maximum number of 1s retries waiting for the app to become active on launch.
const OTA_ACTIVE_RETRY_LIMIT = 10;

// Number of network attempts when checking or downloading an update before surfacing an error.
const OTA_NETWORK_RETRY_LIMIT = 3;

// Automatic (launch/foreground/recovery) manifest checks on Android get a single
// attempt: chained 2s+4s native retries stacked OkHttp/ICU/finalizer churn into
// the fragile 0-12s foreground window on Android 15 (`RTX5-MOBILE-E`).
// Manual checks and non-Android platforms keep the full retry budget.
export const OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT = 1;

// JS-side watchdog for `Updates.checkForUpdateAsync()`: the native manifest
// probe has no bounded await of its own, so a hung OkHttp/NSURLSession call
// must never stall the JS thread (or the retry loop) indefinitely.
export const OTA_CHECK_TIMEOUT_MS = 15_000;

// Silent background staging only starts when the device reports at least this
// much free disk (150 MiB); below it a 15 MB / 39-file download must not churn
// a nearly-full device into `DEVICE_STORAGE_LOW` failures (`RTX5-MOBILE-2C`).
export const OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES = 150 * 1024 * 1024;

// Bounded budget for the optional free-disk probe before silent staging;
// expiry or any probe failure fails open (staging is allowed) by design.
export const OTA_SILENT_PREFETCH_DISK_CHECK_TIMEOUT_MS = 500;

// Base backoff delay (2s * attempt) between transient network retries.
const OTA_NETWORK_RETRY_DELAY_MS = 2000;

// Minimum cooldown (30 min) between foreground-resume OTA manifest checks to save cellular data & wakeups.
const OTA_FOREGROUND_CHECK_COOLDOWN_MS = 30 * 60_000;

// Safety watchdog timeout (9s) after `Updates.reloadAsync()` so the modal can never stall forever in 'restarting'.
const OTA_RELOAD_TIMEOUT_MS = 9000;

// UIKit/Fabric modal dismissal + Hermes JSI teardown settle delay before `Updates.reloadAsync()`
// so native `RCTFabricModalHostViewController` finishes detaching and old JSI HostObject
// finalizers drain cleanly before `RCTHost` teardown and `ReloadScreenManager.show()` (`RTX5-MOBILE-4`).
const OTA_MODAL_DISMISS_SETTLE_MS = 220;

// Poll interval (250ms) while waiting for AppState to return to 'active' right before OTA reload.
const OTA_RELOAD_FOREGROUND_POLL_MS = 250;

// Max wait (2s) for the app to become 'active' before OTA reload; covers transient
// 'inactive' overlays (notification shade / OS dialog) without letting a reload
// proceed while truly backgrounded (`RTX5-MOBILE-B`).
const OTA_RELOAD_FOREGROUND_WAIT_MS = 2000;

// Allowlisted EAS update channels where OTA updates are enabled.
const EAS_UPDATE_CHANNELS = new Set(['preview', 'staging', 'production', 'yoforex-rtx5']);

// Environment flag to explicitly disable OTA update checks.
const DISABLE_OTA_UPDATES = process.env.EXPO_PUBLIC_DISABLE_OTA_UPDATES === 'true';

// Simple Promise-based sleep helper for retry backoff delays.
const delayMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Races a promise against a bounded timer, always clearing the timer afterwards
// so no watchdog/disk-probe timer can leak and fire into a later OTA check.
const raceWithTimeout = async <T>(promise: Promise<T>, timeoutMs: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`OTA operation timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
};

// Watchdog-wrapped `Updates.checkForUpdateAsync()`: rejects after
// `OTA_CHECK_TIMEOUT_MS` (timer cleaned up in `raceWithTimeout`) so the retry
// loop and `isCheckingRef` can never wedge behind a hung native manifest call.
export const withOtaCheckWatchdog = async <T>(promise: Promise<T>): Promise<T> =>
  raceWithTimeout(promise, OTA_CHECK_TIMEOUT_MS);

// Resolves how many native manifest-check attempts an automatic/manual check gets.
// Low bandwidth always caps at 1 attempt; Android automatic checks (launch,
// foreground resume, NetInfo recovery) also cap at 1 to avoid retry churn during
// the fragile foreground window, while manual checks keep the full budget.
export const resolveOtaCheckRetryLimit = (options?: {
  platformOs?: string;
  reason?: 'launch' | 'foreground' | 'retry' | 'manual' | string;
  isLowBandwidth?: boolean;
}): number => {
  if (options?.isLowBandwidth) {
    return 1;
  }
  const platformOs = options?.platformOs ?? Platform.OS;
  if (platformOs === 'android' && options?.reason !== 'manual') {
    return OTA_ANDROID_AUTOMATIC_CHECK_RETRY_LIMIT;
  }
  return OTA_NETWORK_RETRY_LIMIT;
};

// Session-scoped latch: once the OS reports a `memoryWarning` during this app
// session, silent background OTA downloads stay off for the rest of the session
// (a 15 MB staged download must never compete with an OS memory-pressure episode).
let otaSessionMemoryWarningSeen = false;
let otaMemoryPressureTrackingStarted = false;

const ensureOtaSessionMemoryPressureTracking = (): void => {
  if (otaMemoryPressureTrackingStarted) {
    return;
  }
  otaMemoryPressureTrackingStarted = true;
  try {
    // Lazy require (mirrors network/device-tier reads above) so isolated VM
    // tests without a `./memoryPressure` stub fail open instead of throwing.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const memoryPressure = require('./memoryPressure') as {
      registerMemoryPressureListener?: (listener: (reason: string) => void) => unknown;
      getMemoryPressureDiagnostics?: () => { lastTrimReason?: string | null };
    } | null;
    try {
      if (memoryPressure?.getMemoryPressureDiagnostics?.().lastTrimReason === 'memoryWarning') {
        otaSessionMemoryWarningSeen = true;
      }
    } catch {
      // Diagnostics are best-effort; the live listener below still tracks future warnings.
    }
    memoryPressure?.registerMemoryPressureListener?.((reason) => {
      if (reason === 'memoryWarning') {
        otaSessionMemoryWarningSeen = true;
      }
    });
  } catch {
    // Memory-pressure bus unavailable (isolated tests / stripped binaries):
    // this one gate signal simply fails open.
  }
};

// True once an OS `memoryWarning` has been observed during this app session.
export const hasSeenOtaSessionMemoryWarning = (): boolean => {
  ensureOtaSessionMemoryPressureTracking();
  return otaSessionMemoryWarningSeen;
};

/** Test helper: clears the session memory-warning latch without unsubscribing listeners. */
export const __resetOtaSessionMemoryWarningForTests = (): void => {
  otaSessionMemoryWarningSeen = false;
};

// Reads free disk space through the optional `expo-file-system` module with a
// bounded timeout. Legacy async API first, modern sync `Paths` reader second;
// every failure resolves to `null` (unknown space), which the gate treats as
// fail-open so a missing/slow probe never blocks silent staging by itself.
const readOtaFreeDiskStorageBytes = async (): Promise<number | null> => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const legacyFs = require('expo-file-system/legacy') as {
      getFreeDiskStorageAsync?: () => Promise<number>;
    } | null;
    if (typeof legacyFs?.getFreeDiskStorageAsync === 'function') {
      try {
        const freeBytes = await raceWithTimeout(
          legacyFs.getFreeDiskStorageAsync(),
          OTA_SILENT_PREFETCH_DISK_CHECK_TIMEOUT_MS,
        );
        if (typeof freeBytes === 'number' && Number.isFinite(freeBytes) && freeBytes >= 0) {
          return freeBytes;
        }
      } catch {
        // Bounded probe failed/timed out; fall through to the modern sync reader.
      }
    }
  } catch {
    // Legacy entry unavailable on this binary; try the modern reader below.
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const modernFs = require('expo-file-system') as {
      Paths?: { availableDiskSpace?: number };
    } | null;
    const freeBytes = modernFs?.Paths?.availableDiskSpace;
    if (typeof freeBytes === 'number' && Number.isFinite(freeBytes) && freeBytes >= 0) {
      return freeBytes;
    }
  } catch {
    // Fail open below: unknown free space must never block silent staging alone.
  }
  return null;
};

// Why a silent background prefetch was allowed or deferred this time.
export type OtaPrefetchGateReason =
  | 'allowed'
  | 'conserving'
  | 'low-bandwidth'
  | 'memory-warning'
  | 'low-disk-space';

// Gate verdict for silent background staging (manual installs bypass this gate).
export type OtaPrefetchDecision = {
  allowed: boolean;
  reason: OtaPrefetchGateReason;
  conserving: boolean;
};

// Optional per-signal overrides so unit tests can pin each gate branch without
// stubbing every lazy native module; production callers pass nothing.
export type OtaSilentPrefetchGateOverrides = {
  conserving?: boolean;
  isLowBandwidth?: boolean;
  memoryWarningSeen?: boolean;
  freeDiskBytes?: number | null;
};

// Decides whether a silent background OTA download may start right now.
// Conserved/low-RAM devices, low-bandwidth links, sessions that already saw an
// OS memory warning, and devices under 150 MiB free disk all defer staging
// (the update stays flagged for next-launch staging and is retried on the next
// foreground/NetInfo recovery once conditions clear).
export const evaluateSilentOtaPrefetchGate = async (
  overrides?: OtaSilentPrefetchGateOverrides,
): Promise<OtaPrefetchDecision> => {
  const conserving = overrides?.conserving ?? shouldDeferSilentOtaPrefetch();
  if (conserving) {
    return { allowed: false, reason: 'conserving', conserving };
  }
  const isLowBandwidth =
    overrides?.isLowBandwidth ??
    Boolean(readOtaNetworkQuality()?.isLowBandwidthNetwork?.());
  if (isLowBandwidth) {
    return { allowed: false, reason: 'low-bandwidth', conserving };
  }
  const memoryWarningSeen =
    overrides?.memoryWarningSeen ?? hasSeenOtaSessionMemoryWarning();
  if (memoryWarningSeen) {
    return { allowed: false, reason: 'memory-warning', conserving };
  }
  const freeDiskBytes =
    overrides && 'freeDiskBytes' in overrides
      ? overrides.freeDiskBytes ?? null
      : await readOtaFreeDiskStorageBytes();
  if (
    typeof freeDiskBytes === 'number' &&
    freeDiskBytes >= 0 &&
    freeDiskBytes < OTA_SILENT_PREFETCH_MIN_FREE_DISK_BYTES
  ) {
    return { allowed: false, reason: 'low-disk-space', conserving };
  }
  return { allowed: true, reason: 'allowed', conserving };
};

// Emits the concise, PII-free `ota.prefetch_decision` Sentry breadcrumb for every
// silent-prefetch evaluation. Best-effort only: a missing/unlinked Sentry SDK
// (older binaries, isolated tests) is swallowed so diagnostics can never break OTA.
export const logOtaPrefetchDecisionBreadcrumb = (decision: OtaPrefetchDecision): void => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sentry = require('@sentry/react-native') as {
      addBreadcrumb?: (breadcrumb: {
        message: string;
        category: string;
        level: string;
        data: Record<string, string | number | boolean>;
      }) => void;
    } | null;
    sentry?.addBreadcrumb?.({
      message: 'ota.prefetch_decision',
      category: 'ota',
      level: 'info',
      data: {
        allowed: decision.allowed,
        reason: decision.reason,
        conserving: decision.conserving,
      },
    });
  } catch {
    // Breadcrumb is best-effort diagnostics only; never let it affect OTA staging.
  }
};

// The shared foreground guard from `otaReload.ts` polls AppState with this
// interval and budget. A reload that runs while paused/stopped/backgrounded
// races native worklet/sensor finalizers against JS-runtime teardown
// (`RTX5-MOBILE-B` Android SIGSEGV in `facebook::jsi::Value::~Value()`), so
// it must never proceed. Throwing there flows into the existing reload error
// path (quiesce released, modal shows a retryable error) and the
// already-downloaded update reloads instantly on retry.

// Normalizes optional string candidates so empty strings never shadow valid fallback channels.
const normalizeChannelValue = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

// Reads the configured `expo-channel-name` header from `app.json` (`expoConfig.updates.requestHeaders`) as a last-resort fallback.
const getConfiguredUpdateHeaderChannel = (): string | null => {
  const headers = Constants.expoConfig?.updates?.requestHeaders as Record<string, unknown> | undefined;
  return normalizeChannelValue(headers?.['expo-channel-name']);
};

// Resolves the active update channel from `Updates.channel`, `EXPO_PUBLIC_APP_ENV`, or `app.json` request headers.
// Using empty-string-safe checks ensures bare/XPrem native builds where `Updates.channel === ""` still check for OTA updates.
export const resolveActiveUpdateChannel = (options?: {
  updatesChannel?: unknown;
  envChannel?: unknown;
  configHeaderChannel?: unknown;
}): string | null =>
  normalizeChannelValue(options ? options.updatesChannel : Updates.channel) ??
  normalizeChannelValue(options ? options.envChannel : process.env.EXPO_PUBLIC_APP_ENV) ??
  normalizeChannelValue(options ? options.configHeaderChannel : getConfiguredUpdateHeaderChannel());

const getActiveUpdateChannel = () => resolveActiveUpdateChannel();

// Reads both hook state and live native `Updates.latestContext` so async install callbacks never observe a stale `isUpdatePending` closure.
const hasPendingNativeUpdate = (updateStatePending: boolean): boolean =>
  updateStatePending ||
  Boolean(
    (Updates as { latestContext?: { isUpdatePending?: boolean } }).latestContext?.isUpdatePending,
  );

// Extracts the remote release version from an OTA manifest (`extra.expoClient.version`), returning null when absent.
const extractManifestDisplayVersion = (manifest: unknown): string | null => {
  if (!manifest || typeof manifest !== 'object') return null;
  const extra = (manifest as { extra?: unknown }).extra;
  if (!extra || typeof extra !== 'object') return null;
  const expoClient = (extra as { expoClient?: unknown }).expoClient;
  if (!expoClient || typeof expoClient !== 'object') return null;
  const version = (expoClient as { version?: unknown }).version;
  if (typeof version !== 'string') return null;
  const trimmed = version.trim();
  return trimmed.length > 0 ? trimmed : null;
};

// Returns true only on native release builds connected to an approved EAS update channel.
const canUseOtaUpdates = () =>
  Platform.OS !== 'web' &&
  (typeof __DEV__ === 'undefined' || !__DEV__) &&
  !DISABLE_OTA_UPDATES &&
  Updates.isEnabled &&
  Boolean(Updates.runtimeVersion) &&
  EAS_UPDATE_CHANNELS.has(getActiveUpdateChannel() ?? '');

// Lifecycle state of the OTA update modal shown to the user.
export type OtaUpdateStatus = 'idle' | 'available' | 'downloading' | 'restarting' | 'error';

// Controller object returned by `useOtaUpdateOnLaunch()` and consumed by `<OtaUpdateModal />`.
export type OtaUpdatePromptController = {
  visible: boolean;
  targetVersion: string;
  status: OtaUpdateStatus;
  progressPercent: number;
  errorMessage: string | null;
  onInstall: () => void;
  onRetry: () => void;
  onDismiss: () => void;
  onModalShown?: () => void;
  presentationRetryKey?: number;
};

// Safely extracts the manifest ID from an `Updates.checkForUpdateAsync()` result when available.
const getUpdateManifestId = (
  result: Awaited<ReturnType<typeof Updates.checkForUpdateAsync>>,
): string | null => {
  if (!result.isAvailable) return null;
  return result.manifest?.id ?? null;
};

// Formats an unknown caught error into a user-friendly message for the OTA modal.
const getErrorMessage = (error: unknown) => {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }

  return 'Please check your internet connection and try again.';
};

// React hook mounted in the root layout that manages OTA update checks and the install modal state.
export function useOtaUpdateOnLaunch(): OtaUpdatePromptController {
  // Subscribe to native `expo-updates` state (`isUpdateAvailable`, `isUpdatePending`, `downloadProgress`).
  const updateState = Updates.useUpdates();

  // Determine whether OTA updates are supported in this build/environment.
  const canCheckForUpdates = canUseOtaUpdates();

  // Ref guard preventing overlapping `checkForUpdateAsync()` calls.
  const isCheckingRef = useRef(false);

  // Ref guard preventing overlapping `fetchUpdateAsync()` / reload calls.
  const isInstallingRef = useRef(false);

  // Tracks whether the component is still mounted so async callbacks don't update unmounted state.
  const isMountedRef = useRef(true);

  // Tracks whether the user dismissed/cancelled the prompt during this app session.
  const deferredRef = useRef(false);

  // Sticky session-level cancel flag: once a trader taps Cancel (e.g. mid-position), never
  // interrupt them again during this process lifetime — even across background/foreground
  // app switches — while staging the bundle quietly so it auto-applies on the next cold launch.
  const cancelledForSessionRef = useRef(false);

  // Set when the user taps Cancel while a download is already running so the download finishes
  // silently in the background for next launch without triggering an in-session reload.
  const cancelledDuringInstallRef = useRef(false);

  // Tracks whether a cancelled update still needs silent background staging (`fetchUpdateAsync`)
  // so closing and reopening the app applies the new OTA automatically.
  const needsNextLaunchStageRef = useRef(false);
  const nextLaunchStageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mirrors current modal status for synchronous guards inside Cancel callbacks.
  const statusRef = useRef<OtaUpdateStatus>('idle');

  // Tracks AppState history so only genuine background -> active transitions clear user deferral.
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const wasBackgroundedRef = useRef(AppState.currentState === 'background');

  // Tracks whether the initial launch check was skipped while non-active (e.g. OS permission dialog) so it runs on next active transition.
  const launchCheckPendingRef = useRef(false);
  const launchCheckCompletedRef = useRef(false);

  // Tracks whether the most recent update check failed (e.g. offline) so NetInfo recovery retries once connectivity returns.
  const lastCheckFailedOfflineRef = useRef(false);

  // Timestamp of the last completed foreground OTA check (enforces 30-min cooldown on app switching).
  const lastForegroundCheckAtRef = useRef(0);

  // Tracks modal visibility and whether native Modal `onShow` fired (guards against competing modal presentation drops).
  const visibleRef = useRef(false);
  const modalShownRef = useRef(false);

  // Latest resolved remote target version (defaults to embedded display version until manifest arrives).
  const targetVersionRef = useRef<string>(APP_DISPLAY_VERSION);

  // Watchdog timer that unlocks the modal if `Updates.reloadAsync()` fails to terminate/restart the JS runtime.
  const reloadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Single-flight background prefetch promise + readiness flag so tapping Install joins or skips downloading.
  const inFlightPrefetchRef = useRef<Promise<Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null> | null>(null);
  const prefetchedReadyRef = useRef(false);
  const silentPrefetchPendingRef = useRef(false);
  const silentPrefetchRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set when an available-update reveal was requested while the app was not
  // active; flushed cleanly on the next foreground return instead of
  // presenting the modal while backgrounded/stopped.
  const pendingRevealRef = useRef(false);

  // Lazily create the reload coordinator wrapping the shared single-flight reload
  // so this hook, the error boundary, and crash recovery all share one native reload.
  const reloadRef = useRef<ReturnType<typeof createOtaReloadCoordinator> | null>(null);
  if (!reloadRef.current) {
    reloadRef.current = createOtaReloadCoordinator(() => runSharedOtaReload(() => Updates.reloadAsync()));
  }

  // Current status of the OTA update flow ('idle' | 'available' | 'downloading' | 'restarting' | 'error').
  const [status, setStatus] = useState<OtaUpdateStatus>('idle');

  // Whether `<OtaUpdateModal />` is currently visible on screen.
  const [visible, setVisible] = useState(false);

  // Remote version advertised by the manifest (or `APP_DISPLAY_VERSION` fallback).
  const [targetVersion, setTargetVersion] = useState<string>(APP_DISPLAY_VERSION);

  // User-facing error string when a download fails, or null when healthy.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Monotonic key incremented on foreground recovery if a visible modal never fired `onShow`.
  const [presentationRetryKey, setPresentationRetryKey] = useState(0);

  visibleRef.current = visible;
  statusRef.current = status;

  const clearReloadTimeout = useCallback(() => {
    if (reloadTimeoutRef.current) {
      clearTimeout(reloadTimeoutRef.current);
      reloadTimeoutRef.current = null;
    }
  }, []);

  const clearNextLaunchStageTimer = useCallback(() => {
    if (nextLaunchStageTimerRef.current) {
      clearTimeout(nextLaunchStageTimerRef.current);
      nextLaunchStageTimerRef.current = null;
    }
  }, []);

  const clearSilentPrefetchRevealTimer = useCallback(() => {
    if (silentPrefetchRevealTimerRef.current) {
      clearTimeout(silentPrefetchRevealTimerRef.current);
      silentPrefetchRevealTimerRef.current = null;
    }
    silentPrefetchPendingRef.current = false;
  }, []);

  const revealAvailableModal = useCallback(() => {
    clearSilentPrefetchRevealTimer();
    if (!isMountedRef.current || deferredRef.current || cancelledForSessionRef.current || isInstallingRef.current) {
      return;
    }
    if (AppState.currentState !== 'active') {
      // Never present the modal while backgrounded/stopped; remember the
      // reveal and flush it cleanly when the app returns to active.
      pendingRevealRef.current = true;
      return;
    }
    pendingRevealRef.current = false;
    // Silent background mode: never display an in-session popup UI; stage quietly for next cold launch.
    if (OTA_SILENT_BACKGROUND_AUTO_APPLY) {
      needsNextLaunchStageRef.current = true;
      return;
    }
    if (!visibleRef.current) {
      modalShownRef.current = false;
    }
    setErrorMessage(null);
    setStatus('available');
    visibleRef.current = true;
    setVisible(true);
  }, [clearSilentPrefetchRevealTimer]);

  const syncTargetVersionFromManifest = useCallback((manifest: unknown): string => {
    const resolved = extractManifestDisplayVersion(manifest) ?? APP_DISPLAY_VERSION;
    targetVersionRef.current = resolved;
    setTargetVersion(resolved);
    return resolved;
  }, []);

  // Starts a single-flight silent background download of the newly discovered OTA bundle so tapping
  // "Install latest version" either restarts immediately (~250ms) or joins the already-streaming download.
  const startBackgroundPrefetch = useCallback((): Promise<Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null> => {
    if (prefetchedReadyRef.current || hasPendingNativeUpdate(updateState.isUpdatePending)) {
      prefetchedReadyRef.current = true;
      return Promise.resolve(null);
    }
    if (inFlightPrefetchRef.current) {
      return inFlightPrefetchRef.current;
    }

    const startedAt = Date.now();
    logStartupDiagnostic('updates.prefetch.started', {
      targetVersion: targetVersionRef.current,
    });

    const prefetchPromise = Updates.fetchUpdateAsync()
      .then((fetchResult) => {
        if (fetchResult.isNew && fetchResult.manifest) {
          syncTargetVersionFromManifest(fetchResult.manifest);
        }
        if (
          fetchResult.isNew ||
          fetchResult.isRollBackToEmbedded ||
          hasPendingNativeUpdate(false)
        ) {
          prefetchedReadyRef.current = true;
          needsNextLaunchStageRef.current = false;
        }
        logStartupDiagnostic('updates.prefetch.finished', {
          isNew: fetchResult.isNew,
          isRollBackToEmbedded: fetchResult.isRollBackToEmbedded,
          manifest: fetchResult.manifest?.id ?? null,
          targetVersion: targetVersionRef.current,
          elapsedMs: Date.now() - startedAt,
        });
        return fetchResult;
      })
      .catch((error) => {
        needsNextLaunchStageRef.current = true;
        logStartupDiagnostic('updates.prefetch.failed', {
          targetVersion: targetVersionRef.current,
          elapsedMs: Date.now() - startedAt,
          error: serializeStartupError(error),
        });
        return null;
      })
      .finally(() => {
        if (inFlightPrefetchRef.current === prefetchPromise) {
          inFlightPrefetchRef.current = null;
        }
      });

    inFlightPrefetchRef.current = prefetchPromise;
    return prefetchPromise;
  }, [syncTargetVersionFromManifest, updateState.isUpdatePending]);

  // Single entry point for every SILENT background download (launch check,
  // Cancel staging, foreground/NetInfo recovery): evaluates
  // `evaluateSilentOtaPrefetchGate()` first so conserved/low-RAM devices,
  // low-bandwidth links, memory-warning sessions, and near-full disks never
  // download 15 MB in the foreground. A blocked decision leaves
  // `needsNextLaunchStageRef` set so recovery paths retry once conditions
  // clear. Manual "Update Now" taps bypass this gate via `installLatestUpdate`.
  const tryStartSilentBackgroundPrefetch = useCallback(async () => {
    const decision = await evaluateSilentOtaPrefetchGate();
    logOtaPrefetchDecisionBreadcrumb(decision);
    logStartupDiagnostic('updates.prefetch.decision', {
      allowed: decision.allowed,
      reason: decision.reason,
      conserving: decision.conserving,
    });
    if (!decision.allowed) {
      return null;
    }
    return startBackgroundPrefetch();
  }, [startBackgroundPrefetch]);

  // Silently stages an available OTA bundle on disk in the background after the user taps
  // Cancel so closing and reopening the app automatically boots into the new OTA update
  // without ever showing the modal again or interrupting active trades.
  const scheduleSilentStageForNextLaunch = useCallback(() => {
    if (
      !canCheckForUpdates ||
      prefetchedReadyRef.current ||
      hasPendingNativeUpdate(updateState.isUpdatePending)
    ) {
      prefetchedReadyRef.current = true;
      needsNextLaunchStageRef.current = false;
      return;
    }

    needsNextLaunchStageRef.current = true;
    if (inFlightPrefetchRef.current) {
      return;
    }

    clearNextLaunchStageTimer();
    nextLaunchStageTimerRef.current = setTimeout(() => {
      nextLaunchStageTimerRef.current = null;
      if (
        !isMountedRef.current ||
        AppState.currentState !== 'active' ||
        prefetchedReadyRef.current ||
        hasPendingNativeUpdate(updateState.isUpdatePending)
      ) {
        if (prefetchedReadyRef.current || hasPendingNativeUpdate(updateState.isUpdatePending)) {
          needsNextLaunchStageRef.current = false;
        }
        return;
      }

      const networkQuality = readOtaNetworkQuality();
      if (networkQuality?.isOfflineNetwork?.() || networkQuality?.is2gCellularNetwork?.()) {
        // Keep `needsNextLaunchStageRef = true` so NetInfo/foreground recovery stages it once online.
        return;
      }

      // Gated like every silent download: a Cancel-tap (or foreground-resume)
      // stage must still defer on conserved devices / low bandwidth / low disk.
      void tryStartSilentBackgroundPrefetch();
    }, OTA_DEFERRED_NEXT_LAUNCH_STAGE_DELAY_MS);
  }, [
    canCheckForUpdates,
    clearNextLaunchStageTimer,
    tryStartSilentBackgroundPrefetch,
    updateState.isUpdatePending,
  ]);

  // Arms a stall-recovery timeout before invoking native reload so the UI never freezes in 'restarting'.
  const triggerNativeReload = useCallback(async () => {
    setStatus('restarting');
    clearReloadTimeout();
    reloadTimeoutRef.current = setTimeout(() => {
      reloadTimeoutRef.current = null;
      if (!isMountedRef.current) return;
      logStartupDiagnostic('updates.reload.stalled', {
        targetVersion: targetVersionRef.current,
        timeoutMs: OTA_RELOAD_TIMEOUT_MS,
      });
      releaseOtaReloadQuiesce();
      isInstallingRef.current = false;
      visibleRef.current = true;
      setVisible(true);
      setStatus('error');
      setErrorMessage('Restart did not complete automatically. Please try again or reopen the app.');
    }, OTA_RELOAD_TIMEOUT_MS);

    try {
      // Flush in-flight token refreshes, SecureStore writes, and preferences before restarting the JS runtime
      // so logged-in users remain signed in seamlessly after installing an OTA update.
      await prepareForOtaReload();
      // Dismiss the native modal cleanly before `Updates.reloadAsync()` so Fabric/UIKit never tears down
      // an actively presented `RCTFabricModalHostViewController` mid-relaunch while `ReloadScreenManager`
      // creates its reload `UIWindow`.
      modalShownRef.current = false;
      visibleRef.current = false;
      setVisible(false);
      await delayMs(OTA_MODAL_DISMISS_SETTLE_MS);
      // RTX5-MOBILE-B: the user may have backgrounded the app during the download
      // or session quiesce above. Never call `Updates.reloadAsync()` (via the reload
      // coordinator) while not 'active': background native teardown then races
      // retained worklets against the dying JS runtime. This bounded foreground
      // wait doubles as a settle window for native sensor/keyboard listeners.
      await waitForForegroundBeforeOtaReload({
        pollMs: OTA_RELOAD_FOREGROUND_POLL_MS,
        maxWaitMs: OTA_RELOAD_FOREGROUND_WAIT_MS,
      });
      await reloadRef.current!();
    } catch (error) {
      clearReloadTimeout();
      releaseOtaReloadQuiesce();
      if (isMountedRef.current) {
        visibleRef.current = true;
        setVisible(true);
      }
      throw error;
    }
  }, [clearReloadTimeout]);

  // Convert the 0..1 native download progress into a 0..100 percentage for the UI progress bar.
  const nativeProgress = updateState.downloadProgress ?? 0;
  const progressPercent =
    status === 'restarting' ||
      prefetchedReadyRef.current ||
      hasPendingNativeUpdate(updateState.isUpdatePending)
      ? 100
      : status === 'downloading'
        ? Math.max(1, Math.min(99, Math.round(nativeProgress * 100)))
        : 0;

  // Checks EAS for an available OTA update with bounded retries.
  const checkForAvailableUpdate = useCallback(async (reason: 'launch' | 'foreground' | 'retry' | 'manual') => {
    // Skip if OTA is disabled, user dismissed the prompt, or a check/install is already running.
    if (!canCheckForUpdates || deferredRef.current || isCheckingRef.current || isInstallingRef.current) {
      return;
    }

    const networkQuality = readOtaNetworkQuality();
    const isOffline = Boolean(networkQuality?.isOfflineNetwork?.());
    const is2g = Boolean(networkQuality?.is2gCellularNetwork?.());
    const isLowBandwidth = Boolean(networkQuality?.isLowBandwidthNetwork?.());

    // Skip automatic startup/resume manifest checks when offline or on 2G cellular
    // (manual Settings/About update checks still proceed on demand).
    if (reason !== 'manual' && (isOffline || is2g)) {
      lastCheckFailedOfflineRef.current = true;
      logStartupDiagnostic('updates.check.skipped', {
        reason,
        network: isOffline ? 'offline' : '2g',
      });
      return;
    }

    // Android automatic checks cap at a single attempt (see
    // `resolveOtaCheckRetryLimit`); low bandwidth always caps at 1, manual
    // checks keep the full `OTA_NETWORK_RETRY_LIMIT` budget on every platform.
    const retryLimit = resolveOtaCheckRetryLimit({ reason, isLowBandwidth });
    if (isLowBandwidth) {
      logStartupDiagnostic('updates.check.lowBandwidth', {
        reason,
        retryLimit,
      });
    }

    isCheckingRef.current = true;
    // Stamp the foreground-check clock when a launch/foreground check actually
    // starts so the first warm resume after cold launch respects the 30-minute
    // cooldown instead of firing a duplicate manifest check at +1500ms.
    if (reason === 'launch' || reason === 'foreground') {
      lastForegroundCheckAtRef.current = Date.now();
    }
    logStartupDiagnostic('updates.check.started', { reason, retryLimit });
    try {
      let lastError: unknown = null;

      // Attempt the shared single-flight update check up to `retryLimit` times
      // (capped to 1 on low bandwidth and on Android automatic checks).
      // Concurrent checks from the error boundary or crash recovery join this
      // same in-flight native check. The 15s watchdog guarantees this await
      // settles even if the native manifest probe hangs.
      for (let attempt = 1; attempt <= retryLimit; attempt += 1) {
        try {
          const checkResult = await withOtaCheckWatchdog(
            runSharedOtaCheck(() => Updates.checkForUpdateAsync()),
          );
          lastCheckFailedOfflineRef.current = false;
          const manifestId = getUpdateManifestId(checkResult);
          const remoteVersion = checkResult.isAvailable
            ? syncTargetVersionFromManifest(checkResult.manifest)
            : targetVersionRef.current;

          logStartupDiagnostic('updates.check.finished', {
            reason,
            attempt,
            isAvailable: checkResult.isAvailable,
            isRollBackToEmbedded: checkResult.isRollBackToEmbedded,
            manifest: manifestId,
            targetVersion: remoteVersion,
          });

          if (!isMountedRef.current) return;

          // If a new bundle or rollback is available, silently download and persist it in the
          // background without showing any popup UI or interrupting the active session. Native
          // `expo-updates` automatically launches the staged bundle the next time the user closes
          // and reopens the app (Android & iOS).
          if (checkResult.isAvailable || checkResult.isRollBackToEmbedded) {
            if (prefetchedReadyRef.current || hasPendingNativeUpdate(updateState.isUpdatePending)) {
              prefetchedReadyRef.current = true;
              needsNextLaunchStageRef.current = false;
              if (!OTA_SILENT_BACKGROUND_AUTO_APPLY) {
                revealAvailableModal();
              }
            } else if (OTA_SILENT_BACKGROUND_AUTO_APPLY) {
              needsNextLaunchStageRef.current = true;
              if (!isOffline && !is2g) {
                // Gated silent prefetch: conserved/low-RAM devices, low-bandwidth
                // links, memory-warning sessions, and near-full disks defer the
                // download instead of bursting 15 MB into the foreground window.
                void tryStartSilentBackgroundPrefetch();
              }
            } else if (
              reason !== 'manual' &&
              !isOffline &&
              !is2g &&
              !isLowBandwidth &&
              !shouldDeferSilentOtaPrefetch()
            ) {
              const prefetchPromise = startBackgroundPrefetch();
              clearSilentPrefetchRevealTimer();
              silentPrefetchPendingRef.current = true;
              silentPrefetchRevealTimerRef.current = setTimeout(() => {
                revealAvailableModal();
              }, OTA_SILENT_PREFETCH_REVEAL_MS);
              void prefetchPromise.finally(() => {
                if (silentPrefetchPendingRef.current) {
                  revealAvailableModal();
                }
              });
            } else {
              revealAvailableModal();
            }
          }

          return;
        } catch (error) {
          lastError = error;

          // Wait with linear backoff before retrying if attempts remain.
          if (attempt < retryLimit && isMountedRef.current) {
            await delayMs(OTA_NETWORK_RETRY_DELAY_MS * attempt);
          }
        }
      }

      if (lastError) {
        throw lastError;
      }
    } catch (error) {
      lastCheckFailedOfflineRef.current = true;
      // Expected when offline: informational, not a console.error.
      logStartupDiagnostic('updates.check.failed', { reason, error: serializeStartupError(error) });
    } finally {
      isCheckingRef.current = false;
    }
  }, [
    canCheckForUpdates,
    clearSilentPrefetchRevealTimer,
    revealAvailableModal,
    startBackgroundPrefetch,
    syncTargetVersionFromManifest,
    tryStartSilentBackgroundPrefetch,
    updateState.isUpdatePending,
  ]);

  // Downloads and applies the latest OTA update when the user taps Install or Retry in the modal.
  const installLatestUpdate = useCallback(async () => {
    if (!canCheckForUpdates || isInstallingRef.current) {
      return;
    }

    isInstallingRef.current = true;
    cancelledDuringInstallRef.current = false;
    clearSilentPrefetchRevealTimer();
    clearNextLaunchStageTimer();
    visibleRef.current = true;
    setVisible(true);
    const alreadyDownloaded =
      prefetchedReadyRef.current || hasPendingNativeUpdate(updateState.isUpdatePending);
    setStatus(alreadyDownloaded ? 'restarting' : 'downloading');
    setErrorMessage(null);
    logStartupDiagnostic('updates.fetch.started', {
      targetVersion: targetVersionRef.current,
      prefetchedReady: alreadyDownloaded,
      joiningPrefetch: Boolean(inFlightPrefetchRef.current),
    });

    try {
      // If the update was already downloaded in the background, reload immediately with zero download wait.
      if (alreadyDownloaded) {
        logStartupDiagnostic('updates.reload.pending', {
          targetVersion: targetVersionRef.current,
        });

        await triggerNativeReload();
        return;
      }

      // If a silent background prefetch is already streaming, join it instead of restarting from 0%.
      if (inFlightPrefetchRef.current) {
        const joinedResult = await inFlightPrefetchRef.current;
        if (!isMountedRef.current) return;
        if (
          prefetchedReadyRef.current ||
          hasPendingNativeUpdate(updateState.isUpdatePending) ||
          joinedResult?.isNew ||
          joinedResult?.isRollBackToEmbedded
        ) {
          prefetchedReadyRef.current = true;
          needsNextLaunchStageRef.current = false;
          if (cancelledDuringInstallRef.current) {
            return;
          }
          await triggerNativeReload();
          return;
        }
        if (cancelledDuringInstallRef.current) {
          return;
        }
      }

      // Otherwise fetch the update bundle with up to `OTA_NETWORK_RETRY_LIMIT` attempts.
      let fetchResult: Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null = null;
      let lastFetchError: unknown = null;
      for (let attempt = 1; attempt <= OTA_NETWORK_RETRY_LIMIT; attempt += 1) {
        let trackedFetch: Promise<Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null> | null = null;
        try {
          const attemptPromise = Updates.fetchUpdateAsync();
          // Register the active fetch in `inFlightPrefetchRef` so tapping Cancel mid-download
          // lets this exact single-flight native download finish staging for next launch
          // instead of starting a second concurrent `Updates.fetchUpdateAsync()` call.
          trackedFetch = attemptPromise.catch(() => null);
          inFlightPrefetchRef.current = trackedFetch;
          fetchResult = await attemptPromise;
          lastFetchError = null;
          break;
        } catch (error) {
          lastFetchError = error;
          if (cancelledDuringInstallRef.current) {
            break;
          }
          if (attempt < OTA_NETWORK_RETRY_LIMIT && isMountedRef.current) {
            await delayMs(OTA_NETWORK_RETRY_DELAY_MS * attempt);
          }
        } finally {
          if (trackedFetch && inFlightPrefetchRef.current === trackedFetch) {
            inFlightPrefetchRef.current = null;
          }
        }
      }

      if (lastFetchError || !fetchResult) {
        if (cancelledDuringInstallRef.current) {
          needsNextLaunchStageRef.current = true;
          return;
        }
        throw lastFetchError ?? new Error('Failed to download update');
      }

      if (fetchResult.isNew && fetchResult.manifest) {
        syncTargetVersionFromManifest(fetchResult.manifest);
      }

      logStartupDiagnostic('updates.fetch.finished', {
        isNew: fetchResult.isNew,
        isRollBackToEmbedded: fetchResult.isRollBackToEmbedded,
        manifest: fetchResult.manifest?.id ?? null,
        targetVersion: targetVersionRef.current,
      });

      if (!isMountedRef.current) return;

      // If a new bundle or rollback was downloaded, mark it staged; only reload immediately
      // if the user did not tap Cancel while downloading.
      if (
        fetchResult.isNew ||
        fetchResult.isRollBackToEmbedded ||
        hasPendingNativeUpdate(updateState.isUpdatePending)
      ) {
        prefetchedReadyRef.current = true;
        needsNextLaunchStageRef.current = false;
        if (cancelledDuringInstallRef.current) {
          return;
        }
        await triggerNativeReload();
        return;
      }

      if (cancelledDuringInstallRef.current) {
        return;
      }

      // If `fetchUpdateAsync` resolved without a new bundle, show a retryable error in the modal.
      isInstallingRef.current = false;
      setStatus('error');
      setErrorMessage('The update was not downloaded. Please try again.');
    } catch (error) {
      clearReloadTimeout();
      // Expected when offline; the prompt shows the failure to the user unless they already cancelled.
      logStartupDiagnostic('updates.fetch.failed', { error: serializeStartupError(error) });
      if (!isMountedRef.current) return;
      isInstallingRef.current = false;
      if (cancelledDuringInstallRef.current) {
        needsNextLaunchStageRef.current = true;
        return;
      }
      setStatus('error');
      setErrorMessage(getErrorMessage(error));
    }
  }, [
    canCheckForUpdates,
    clearNextLaunchStageTimer,
    clearReloadTimeout,
    clearSilentPrefetchRevealTimer,
    syncTargetVersionFromManifest,
    triggerNativeReload,
    updateState.isUpdatePending,
  ]);

  // Log the initial OTA configuration once on mount.
  useEffect(() => {
    logStartupDiagnostic('updates.launch', {
      canCheckForUpdates,
      disabledByEnv: DISABLE_OTA_UPDATES,
      activeChannel: getActiveUpdateChannel(),
    });
  }, [canCheckForUpdates]);

  // Schedule the post-launch update check after `OTA_CHECK_DELAY_MS`, retrying if AppState isn't active yet.
  useEffect(() => {
    if (!canCheckForUpdates) return;

    let retryCount = 0;
    let timeout: ReturnType<typeof setTimeout> | null = null;
    let unsubscribeMemoryTier: (() => void) | null = null;

    const runLaunchCheck = () => {
      if (launchCheckCompletedRef.current) return;

      if (AppState.currentState !== 'active') {
        launchCheckPendingRef.current = true;
        logStartupDiagnostic('updates.check.skipped', {
          appState: AppState.currentState,
          reason: 'launch',
          retryCount,
        });

        if (retryCount < OTA_ACTIVE_RETRY_LIMIT) {
          retryCount += 1;
          timeout = setTimeout(runLaunchCheck, OTA_ACTIVE_RETRY_MS);
        }

        return;
      }

      unsubscribeMemoryTier?.();
      unsubscribeMemoryTier = null;
      launchCheckPendingRef.current = false;
      launchCheckCompletedRef.current = true;
      void checkForAvailableUpdate('launch');
    };

    const deferInitialLaunchCheck = shouldDeferSilentOtaPrefetch();
    const initialDelayMs = deferInitialLaunchCheck
      ? OTA_CONSERVED_LAUNCH_CHECK_DELAY_MS
      : OTA_CHECK_DELAY_MS;
    timeout = setTimeout(runLaunchCheck, initialDelayMs);

    if (deferInitialLaunchCheck) {
      const tier = readOtaDeviceTier();
      if (typeof tier?.subscribeDeviceMemoryConservation === 'function') {
        unsubscribeMemoryTier = tier.subscribeDeviceMemoryConservation(() => {
          if (launchCheckCompletedRef.current || shouldDeferSilentOtaPrefetch()) {
            return;
          }
          if (timeout) {
            clearTimeout(timeout);
          }
          timeout = setTimeout(runLaunchCheck, OTA_CHECK_DELAY_MS);
        });
      }
    }

    return () => {
      unsubscribeMemoryTier?.();
      unsubscribeMemoryTier = null;
      if (timeout) {
        clearTimeout(timeout);
      }
    };
  }, [canCheckForUpdates, checkForAvailableUpdate]);

  // Coordinate pending launch checks, modal recovery, and genuine background -> active foreground re-checks.
  useEffect(() => {
    if (!canCheckForUpdates) return;

    appStateRef.current = AppState.currentState;
    wasBackgroundedRef.current = AppState.currentState === 'background';

    let foregroundCheckTimer: ReturnType<typeof setTimeout> | null = null;
    const clearForegroundCheckTimer = () => {
      if (foregroundCheckTimer !== null) {
        clearTimeout(foregroundCheckTimer);
        foregroundCheckTimer = null;
      }
    };

    const subscription = AppState.addEventListener('change', (nextState) => {
      const previousState = appStateRef.current;
      appStateRef.current = nextState;

      if (nextState === 'background') {
        wasBackgroundedRef.current = true;
        clearForegroundCheckTimer();
        clearNextLaunchStageTimer();
        // Clear only the silent-prefetch reveal timer on backgrounding (the
        // pending flag stays so a finishing prefetch can still request the
        // reveal, which then defers via pendingRevealRef until active).
        if (silentPrefetchRevealTimerRef.current) {
          clearTimeout(silentPrefetchRevealTimerRef.current);
          silentPrefetchRevealTimerRef.current = null;
        }
        return;
      }

      if (nextState !== 'active') {
        clearForegroundCheckTimer();
        return;
      }

      const returnedFromBackground = previousState === 'background' || wasBackgroundedRef.current;
      wasBackgroundedRef.current = false;

      // Flush a reveal that was deferred while backgrounded/stopped — unless the user
      // explicitly cancelled the update prompt for this trading session.
      if (returnedFromBackground && !cancelledForSessionRef.current) {
        deferredRef.current = false;
      }
      if (pendingRevealRef.current && !cancelledForSessionRef.current) {
        pendingRevealRef.current = false;
        revealAvailableModal();
      }

      // Defer a skipped launch check through the staggered foreground timer instead of firing at 0ms
      // so native expo-updates manifest IPC never collides with foreground resume layout & recovery.
      if (launchCheckPendingRef.current && !launchCheckCompletedRef.current) {
        clearForegroundCheckTimer();
        foregroundCheckTimer = setTimeout(() => {
          foregroundCheckTimer = null;
          if (!isMountedRef.current || AppState.currentState !== 'active' || launchCheckCompletedRef.current) {
            return;
          }
          launchCheckPendingRef.current = false;
          launchCheckCompletedRef.current = true;
          void checkForAvailableUpdate('launch');
        }, Math.max(OTA_CHECK_DELAY_MS, 2500));
        return;
      }

      // If the update modal is flagged visible but never reported `onShow`, nudge a clean remount.
      if (visibleRef.current && !modalShownRef.current) {
        setPresentationRetryKey((key) => key + 1);
      }

      // If an earlier silent background download was interrupted (e.g. offline/2G or backgrounded),
      // resume staging quietly on foreground return without showing any popup UI.
      if (returnedFromBackground && OTA_SILENT_BACKGROUND_AUTO_APPLY) {
        if (needsNextLaunchStageRef.current && !prefetchedReadyRef.current) {
          scheduleSilentStageForNextLaunch();
          return;
        }
      }

      // If the user cancelled the prompt for this session, stay completely out of their way
      // and finish staging the update silently in the background if it has not been downloaded yet.
      if (returnedFromBackground && cancelledForSessionRef.current) {
        if (needsNextLaunchStageRef.current && !prefetchedReadyRef.current) {
          scheduleSilentStageForNextLaunch();
        }
        return;
      }

      // Defer foreground OTA re-checks past resume layout so they never compete with frame-0 recovery.
      if (returnedFromBackground) {
        if (!visibleRef.current) {
          clearForegroundCheckTimer();
          foregroundCheckTimer = setTimeout(() => {
            foregroundCheckTimer = null;
            if (!isMountedRef.current || AppState.currentState !== 'active' || visibleRef.current) {
              return;
            }
            const nowMs = Date.now();
            if (
              lastForegroundCheckAtRef.current > 0 &&
              nowMs - lastForegroundCheckAtRef.current < OTA_FOREGROUND_CHECK_COOLDOWN_MS
            ) {
              return;
            }
            lastForegroundCheckAtRef.current = nowMs;
            void checkForAvailableUpdate('foreground');
          }, OTA_CHECK_DELAY_MS);
        }
      }
    });

    return () => {
      clearForegroundCheckTimer();
      subscription.remove();
    };
  }, [
    canCheckForUpdates,
    checkForAvailableUpdate,
    clearNextLaunchStageTimer,
    revealAvailableModal,
    scheduleSilentStageForNextLaunch,
  ]);

  // Retry once automatically when network connectivity recovers after an offline OTA check failure.
  useEffect(() => {
    if (!canCheckForUpdates) return;

    let foregroundCheckTimer: ReturnType<typeof setTimeout> | null = null;
    const clearForegroundCheckTimer = () => {
      if (foregroundCheckTimer !== null) {
        clearTimeout(foregroundCheckTimer);
        foregroundCheckTimer = null;
      }
    };

    const unsubscribe = NetInfo.addEventListener((state) => {
      if (AppState.currentState !== 'active') {
        return;
      }
      const isOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
      const is2gTransition =
        (state.type === 'cellular' && (state.details as { cellularGeneration?: string } | null)?.cellularGeneration === '2g') ||
        Boolean(readOtaNetworkQuality()?.is2gCellularNetwork?.());
      const needsOfflineCheckRetry = lastCheckFailedOfflineRef.current;
      const needsSilentStageRetry =
        (OTA_SILENT_BACKGROUND_AUTO_APPLY || cancelledForSessionRef.current) &&
        needsNextLaunchStageRef.current &&
        !prefetchedReadyRef.current;

      if (!isOnline || is2gTransition || (!needsOfflineCheckRetry && !needsSilentStageRetry)) {
        return;
      }

      if (needsOfflineCheckRetry) {
        lastCheckFailedOfflineRef.current = false;
      }
      logStartupDiagnostic('updates.check.networkRecovered', {
        connectionType: state.type,
        needsSilentStageRetry,
      });
      // Stagger the retry past foreground-resume layout instead of firing the
      // manifest check synchronously at T+0ms when connectivity returns.
      clearForegroundCheckTimer();
      foregroundCheckTimer = setTimeout(() => {
        foregroundCheckTimer = null;
        if (!isMountedRef.current || AppState.currentState !== 'active') {
          if (needsOfflineCheckRetry) {
            lastCheckFailedOfflineRef.current = true;
          }
          return;
        }
        if (needsSilentStageRetry && !prefetchedReadyRef.current) {
          void tryStartSilentBackgroundPrefetch();
          return;
        }
        void checkForAvailableUpdate('retry');
      }, Math.max(OTA_CHECK_DELAY_MS, 2500));
    });

    return () => {
      clearForegroundCheckTimer();
      unsubscribe();
    };
  }, [canCheckForUpdates, checkForAvailableUpdate, tryStartSilentBackgroundPrefetch]);

  // React to native `expo-updates` availability: in silent background mode, stage quietly on
  // disk without ever surfacing a popup modal; otherwise reveal the prompt.
  useEffect(() => {
    const pending = hasPendingNativeUpdate(updateState.isUpdatePending);
    if (pending) {
      prefetchedReadyRef.current = true;
      needsNextLaunchStageRef.current = false;
    }
    if (
      (updateState.isUpdateAvailable || pending) &&
      !isInstallingRef.current &&
      !deferredRef.current &&
      !cancelledForSessionRef.current
    ) {
      const nativeManifest =
        updateState.downloadedUpdate?.manifest ?? updateState.availableUpdate?.manifest;
      if (nativeManifest) {
        syncTargetVersionFromManifest(nativeManifest);
      }
      if (OTA_SILENT_BACKGROUND_AUTO_APPLY) {
        if (!pending && updateState.isUpdateAvailable) {
          scheduleSilentStageForNextLaunch();
        }
        return;
      }
      // If the update is still silently pre-downloading within the brief background window,
      // wait for prefetch completion (or timer expiry) instead of showing an un-downloaded prompt early.
      if (!pending && silentPrefetchPendingRef.current) {
        return;
      }
      revealAvailableModal();
    }
  }, [
    revealAvailableModal,
    scheduleSilentStageForNextLaunch,
    syncTargetVersionFromManifest,
    updateState.availableUpdate?.manifest,
    updateState.downloadedUpdate?.manifest,
    updateState.isUpdateAvailable,
    updateState.isUpdatePending,
  ]);

  // Track mounted lifecycle and clean up reload/prefetch timers so async callbacks bail out cleanly on unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearReloadTimeout();
      clearSilentPrefetchRevealTimer();
      clearNextLaunchStageTimer();
    };
  }, [clearNextLaunchStageTimer, clearReloadTimeout, clearSilentPrefetchRevealTimer]);

  // Records that `<OtaUpdateModal />` actually presented on screen (`onShow` fired).
  const onModalShown = useCallback(() => {
    modalShownRef.current = true;
    logStartupDiagnostic('updates.modal.shown', {
      targetVersion: targetVersionRef.current,
    });
  }, []);

  // Cancels the OTA prompt for the remainder of the current trading session (even if a download
  // is currently in progress, as long as native reload has not begun) and silently stages the
  // update bundle on disk in the background so closing and reopening the app applies it cleanly.
  const dismissUpdate = useCallback(() => {
    if (statusRef.current === 'restarting') return;
    deferredRef.current = true;
    cancelledForSessionRef.current = true;
    cancelledDuringInstallRef.current = true;
    isInstallingRef.current = false;
    clearSilentPrefetchRevealTimer();
    pendingRevealRef.current = false;
    modalShownRef.current = false;
    visibleRef.current = false;
    setVisible(false);
    setStatus('idle');
    setErrorMessage(null);
    logStartupDiagnostic('updates.prompt.cancelled', {
      targetVersion: targetVersionRef.current,
      alreadyStaged: prefetchedReadyRef.current || hasPendingNativeUpdate(updateState.isUpdatePending),
    });
    scheduleSilentStageForNextLaunch();
  }, [
    clearSilentPrefetchRevealTimer,
    scheduleSilentStageForNextLaunch,
    updateState.isUpdatePending,
  ]);

  // Return the UI state and action callbacks for `<OtaUpdateModal />`.
  return {
    visible,
    targetVersion,
    status,
    progressPercent,
    errorMessage,
    onInstall: installLatestUpdate,
    onRetry: installLatestUpdate,
    onDismiss: dismissUpdate,
    onModalShown,
    presentationRetryKey,
  };
}
