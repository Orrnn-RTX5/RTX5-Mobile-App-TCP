// =============================================================================
// FILE: src/utils/devicePerformanceTier.ts
//
// WHAT THIS FILE DOES (in simple words):
// Lightweight, pure-JS runtime detector for lower-version / low-RAM phones
// (2 GB - 3 GB RAM Android 7-10 devices, compact/older iPhones on iOS < 17,
// or any device that has observed an OS `memoryWarning`).
//
// WHY IT EXISTS:
// Lets memory-intensive optional prewarms (background Chart WebView boot,
// hidden sidebar destination pre-mounting, eager AddSymbolModal prewarming,
// 20 Hz accelerometer polling) gracefully step down on constrained hardware
// without changing any native dependencies (100% OTA ABI-safe) and without
// importing React Native at top level (safe in pure Node unit tests).
// =============================================================================

import { registerMemoryPressureListener } from './memoryPressure';

let observedMemoryWarning = false;
let observedNativeLowRamDevice = false;
let cachedStaticLowEndTier: boolean | null = null;
let observedTotalDeviceRamBytes: number | null = null;
let attemptedSyncNativeCapabilitiesRead = false;
let attemptedSyncAndroidMemInfoRead = false;
let attemptedSyncIosRamRead = false;
let cachedReactNative: MinimalReactNative | null | undefined = undefined;
const memoryConservationListeners = new Set<() => void>();

function notifyDeviceMemoryConservationListeners(): void {
  memoryConservationListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Keep subscriber failures isolated.
    }
  });
}

// Latch low-memory conservation mode for the rest of the session if the OS ever
// fires a real low-memory warning (`memoryWarning`).
registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning' && !observedMemoryWarning) {
    const prevConserve = shouldConserveDeviceMemory();
    const prevHighRam = hasConfirmedHighRamDevice();
    observedMemoryWarning = true;
    if (
      shouldConserveDeviceMemory() !== prevConserve ||
      hasConfirmedHighRamDevice() !== prevHighRam
    ) {
      notifyDeviceMemoryConservationListeners();
    }
  }
});

function parseMajorVersion(version: unknown): number | null {
  if (typeof version === 'number' && Number.isFinite(version)) {
    return version;
  }
  if (typeof version === 'string') {
    const match = version.trim().match(/^(\d+)/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      return Number.isFinite(parsed) ? parsed : null;
    }
  }
  return null;
}

type MinimalReactNative = {
  Platform?: {
    OS?: string;
    Version?: string | number;
    isPad?: boolean;
    constants?: { interfaceIdiom?: string };
  };
  Dimensions?: {
    get?: (dim: 'window' | 'screen') => { width: number; height: number; scale?: number };
  };
  NativeModules?: Record<string, Record<string, unknown> | undefined>;
};

function loadReactNativeSafe(): MinimalReactNative | null {
  if (cachedReactNative !== undefined) {
    return cachedReactNative;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedReactNative = require('react-native') as MinimalReactNative;
    return cachedReactNative;
  } catch {
    cachedReactNative = null;
    return null;
  }
}

function parseProcMemInfoTotalBytesSync(memInfoText: string): number | null {
  const match = /(?:^|\r?\n)MemTotal:\s*(\d+)\s*kB\b/i.exec(memInfoText);
  if (!match) {
    return null;
  }
  const kb = Number(match[1]);
  return Number.isFinite(kb) && kb > 0 ? kb * 1024 : null;
}

/**
 * Lazy, one-shot synchronous physical RAM & low-RAM flag reader on BOTH iOS and Android
 * via `NativeModules.Rtx5BridgeCapabilities` (`physicalMemoryBytes`, `isLowRamDevice`)
 * so <= 4.25 GiB phones and Android Go (`ActivityManager.isLowRamDevice`) classify
 * synchronously at Frame 0 with zero `/proc/meminfo` SELinux dependency.
 */
function trySeedObservedNativeBridgeCapabilitiesSync(rnOverride?: MinimalReactNative | null): void {
  if (attemptedSyncNativeCapabilitiesRead) {
    return;
  }
  attemptedSyncNativeCapabilitiesRead = true;
  const rn = rnOverride !== undefined ? rnOverride : loadReactNativeSafe();
  const os = rn?.Platform?.OS;
  if (os !== 'ios' && os !== 'android') {
    return;
  }
  try {
    const caps = rn?.NativeModules?.Rtx5BridgeCapabilities;
    if (!caps || typeof caps !== 'object') {
      return;
    }
    if (caps.isLowRamDevice === true) {
      observedNativeLowRamDevice = true;
    }
    const rawBytes = rn?.NativeModules?.Rtx5BridgeCapabilities?.physicalMemoryBytes;
    const totalBytes =
      typeof rawBytes === 'number'
        ? rawBytes
        : typeof rawBytes === 'string'
          ? Number(rawBytes)
          : NaN;
    if (Number.isFinite(totalBytes) && totalBytes > 0 && observedTotalDeviceRamBytes === null) {
      observedTotalDeviceRamBytes = totalBytes;
    }
  } catch {
    // Fall back gracefully when the native bridge capability export is unavailable.
  }
}

/**
 * Lazy, one-shot synchronous Android RAM reader: prefers native
 * `NativeModules.Rtx5BridgeCapabilities` (`ActivityManager.getMemoryInfo()` / `isLowRamDevice`)
 * BEFORE falling back to `/proc/meminfo` (`MemTotal`) on older store binaries so
 * <= 4.25 GiB Android 11-16 & Android Go devices classify synchronously at Frame 0.
 * Safely no-ops in Node/Jest/VM environments or when `expo-file-system` / `textSync` is absent.
 */
function trySeedObservedAndroidTotalRamSync(rnOverride?: MinimalReactNative | null): void {
  const rn = rnOverride !== undefined ? rnOverride : loadReactNativeSafe();
  if (rn?.Platform?.OS !== 'android') {
    return;
  }
  trySeedObservedNativeBridgeCapabilitiesSync(rn);
  if (observedTotalDeviceRamBytes !== null || attemptedSyncAndroidMemInfoRead) {
    return;
  }
  attemptedSyncAndroidMemInfoRead = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsModern = require('expo-file-system') as {
      File?: new (uri: string) => { textSync?: () => string };
    };
    if (typeof fsModern?.File === 'function') {
      const memInfoFile = new fsModern.File('file:///proc/meminfo');
      if (typeof memInfoFile?.textSync === 'function') {
        const text = memInfoFile.textSync();
        if (typeof text === 'string' && text.length > 0) {
          const totalBytes = parseProcMemInfoTotalBytesSync(text);
          if (totalBytes !== null && totalBytes > 0 && observedTotalDeviceRamBytes === null) {
            observedTotalDeviceRamBytes = totalBytes;
          }
        }
      }
    }
  } catch {
    // Fall back gracefully when native expo-file-system or procfs is unavailable.
  }
}

/**
 * Lazy, one-shot synchronous physical RAM reader on iOS via the native bridge
 * capabilities export (`NativeModules.Rtx5BridgeCapabilities.physicalMemoryBytes`)
 * so <= 4.25 GiB iOS devices classify synchronously at Frame 0 without waiting
 * on async startup probes.
 * Safely no-ops in Node/Jest/VM environments or older builds without the native constant.
 */
function trySeedObservedIosTotalRamSync(rnOverride?: MinimalReactNative | null): void {
  if (observedTotalDeviceRamBytes !== null || attemptedSyncIosRamRead) {
    return;
  }
  attemptedSyncIosRamRead = true;
  const rn = rnOverride !== undefined ? rnOverride : loadReactNativeSafe();
  if (rn?.Platform?.OS !== 'ios') {
    return;
  }
  trySeedObservedNativeBridgeCapabilitiesSync(rn);
}

/**
 * Pure-JS static check for older / 2 GB-class Android & iOS phones.
 * - Android API < 30 (Android 7, 8, 9, 10): overwhelmingly 2-3 GB RAM & slower WebViews.
 * - iOS < 17 (2-3 GB RAM older phones) or compact <= 375pt physical screen width @ <= 2x
 *   scale non-tablet devices (excludes tablets in narrow Split View / Slide Over windows).
 * - Web / Node tests: returns `false`.
 */
export function isLowEndDeviceTier(): boolean {
  if (cachedStaticLowEndTier !== null) {
    trySeedObservedAndroidTotalRamSync();
    trySeedObservedIosTotalRamSync();
    return cachedStaticLowEndTier;
  }

  try {
    const rn = loadReactNativeSafe();
    const os = rn?.Platform?.OS;
    if (os === 'android') {
      trySeedObservedAndroidTotalRamSync(rn);
      if (observedNativeLowRamDevice) {
        cachedStaticLowEndTier = true;
        return true;
      }
      const apiLevel = parseMajorVersion(rn?.Platform?.Version);
      cachedStaticLowEndTier = apiLevel !== null && apiLevel > 0 && apiLevel < 30;
      return cachedStaticLowEndTier;
    }

    if (os === 'ios') {
      trySeedObservedIosTotalRamSync(rn);
      const iosMajor = parseMajorVersion(rn?.Platform?.Version);
      if (iosMajor !== null && iosMajor > 0 && iosMajor < 17) {
        cachedStaticLowEndTier = true;
        return true;
      }
      // Tablets opened in 320pt/375pt Split View or Slide Over must never be misclassified
      // by their narrow window width; low-RAM tablets are still caught via total RAM observation.
      const isTablet =
        rn?.Platform?.isPad === true ||
        rn?.Platform?.constants?.interfaceIdiom === 'pad';
      if (isTablet) {
        cachedStaticLowEndTier = false;
        return false;
      }
      const rawScreen = rn?.Dimensions?.get?.('screen');
      const dim =
        rawScreen &&
        Number.isFinite(rawScreen.width) &&
        rawScreen.width > 0 &&
        Number.isFinite(rawScreen.height) &&
        rawScreen.height > 0
          ? rawScreen
          : rn?.Dimensions?.get?.('window');
      const shortSide =
        dim && Number.isFinite(dim.width) && Number.isFinite(dim.height)
          ? Math.min(dim.width, dim.height)
          : 0;
      const scale = dim && Number.isFinite(dim.scale) ? (dim.scale as number) : 0;
      // Compact <= 375pt @ <= 2x non-tablet iOS phones have tighter Jetsam budgets (2-3 GB).
      cachedStaticLowEndTier = shortSide > 0 && shortSide <= 375 && scale > 0 && scale <= 2;
      return cachedStaticLowEndTier;
    }
  } catch {
    // Non-RN test environment fallback.
  }

  cachedStaticLowEndTier = false;
  return false;
}

/** True if the OS has delivered at least one `memoryWarning` during this session. */
export function hasObservedMemoryPressure(): boolean {
  return observedMemoryWarning;
}

const GIB_BYTES = 1024 * 1024 * 1024;
const FOUR_GB_CONSERVATION_THRESHOLD_BYTES = 4.25 * GIB_BYTES;
const MIN_MEMORY_BUDGET_SCALE = 0.25;
const MAX_MEMORY_BUDGET_SCALE = 1.0;
const MEMORY_BUDGET_FULL_RAM_GIB = 8;

/**
 * Returns a continuous capability-driven memory budget scale in `[0.25, 1.0]`
 * computed directly from measured physical RAM (`clamp(ramGiB / 8, 0.25, 1.0)`),
 * stepped down when the OS has delivered a live `memoryWarning`.
 * When physical RAM has not yet been observed, returns `0.5` if static runtime
 * signals indicate a constrained environment, or `1.0` otherwise.
 */
export function getMemoryBudgetScale(): number {
  trySeedObservedAndroidTotalRamSync();
  trySeedObservedIosTotalRamSync();

  let scale: number;
  if (observedTotalDeviceRamBytes !== null && observedTotalDeviceRamBytes > 0) {
    const ramGiB = observedTotalDeviceRamBytes / GIB_BYTES;
    scale = Math.min(
      MAX_MEMORY_BUDGET_SCALE,
      Math.max(MIN_MEMORY_BUDGET_SCALE, ramGiB / MEMORY_BUDGET_FULL_RAM_GIB),
    );
  } else if (isLowEndDeviceTier()) {
    scale = 0.5;
  } else {
    scale = MAX_MEMORY_BUDGET_SCALE;
  }

  if (observedMemoryWarning) {
    scale = Math.max(MIN_MEMORY_BUDGET_SCALE, scale * 0.5);
  }

  return Number(scale.toFixed(4));
}

/**
 * Reports the observed total device RAM in bytes. Used for tier detection on <= 4 GB-class devices.
 */
export function reportObservedTotalDeviceRamBytes(totalBytes: number): void {
  if (typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0) {
    const prevConserve = shouldConserveDeviceMemory();
    const prevHighRam = hasConfirmedHighRamDevice();
    observedTotalDeviceRamBytes = totalBytes;
    if (
      shouldConserveDeviceMemory() !== prevConserve ||
      hasConfirmedHighRamDevice() !== prevHighRam
    ) {
      notifyDeviceMemoryConservationListeners();
    }
  }
}

/**
 * Subscribes to transitions in `shouldConserveDeviceMemory()` (e.g., when async
 * total-RAM probing classifies a <= 4 GB phone or an OS `memoryWarning` fires).
 */
export function subscribeDeviceMemoryConservation(listener: () => void): () => void {
  memoryConservationListeners.add(listener);
  return () => {
    memoryConservationListeners.delete(listener);
  };
}

/**
 * Returns the observed total device RAM in bytes, or null if not yet observed.
 */
export function getObservedTotalDeviceRamBytes(): number | null {
  trySeedObservedAndroidTotalRamSync();
  trySeedObservedIosTotalRamSync();
  return observedTotalDeviceRamBytes;
}

/**
 * True when the app should skip speculative background prewarming and lower
 * sensor/cache footprints to prevent OOM kills or hangs on <= 4 GB-class devices.
 */
export function shouldConserveDeviceMemory(): boolean {
  trySeedObservedAndroidTotalRamSync();
  trySeedObservedIosTotalRamSync();
  if (observedMemoryWarning || observedNativeLowRamDevice || isLowEndDeviceTier()) {
    return true;
  }
  if (
    observedTotalDeviceRamBytes !== null &&
    observedTotalDeviceRamBytes <= FOUR_GB_CONSERVATION_THRESHOLD_BYTES
  ) {
    return true;
  }
  return false;
}

/**
 * True only when the device is NOT conserving memory AND (on mobile platforms)
 * physical RAM has been confirmed above the 4.25 GiB threshold.
 * On iOS/Android, returns `false` while `observedTotalDeviceRamBytes` is still
 * unknown so speculative prewarms wait cleanly until physical RAM is confirmed
 * rather than firing during the Frame-0 probe race on 4 GB phones.
 * On web / non-RN environments, returns `true` whenever `!shouldConserveDeviceMemory()`.
 */
export function hasConfirmedHighRamDevice(): boolean {
  if (shouldConserveDeviceMemory()) {
    return false;
  }
  const rn = loadReactNativeSafe();
  trySeedObservedAndroidTotalRamSync(rn);
  trySeedObservedIosTotalRamSync(rn);
  const os = rn?.Platform?.OS;
  if (os === 'ios' || os === 'android') {
    return (
      observedTotalDeviceRamBytes !== null &&
      observedTotalDeviceRamBytes > FOUR_GB_CONSERVATION_THRESHOLD_BYTES
    );
  }
  return true;
}

/** Test-only reset helper. */
export function __resetDevicePerformanceTierForTests(overrideStatic?: boolean | null): void {
  observedMemoryWarning = false;
  observedNativeLowRamDevice = false;
  cachedStaticLowEndTier = overrideStatic === undefined ? null : overrideStatic;
  observedTotalDeviceRamBytes = null;
  attemptedSyncNativeCapabilitiesRead = false;
  attemptedSyncAndroidMemInfoRead = false;
  attemptedSyncIosRamRead = false;
  cachedReactNative = undefined;
}
