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
let cachedStaticLowEndTier: boolean | null = null;

// Latch low-memory conservation mode for the rest of the session if the OS ever
// fires a real low-memory warning (`memoryWarning`).
registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning') {
    observedMemoryWarning = true;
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
  Platform?: { OS?: string; Version?: string | number };
  Dimensions?: { get?: (dim: 'window') => { width: number; height: number; scale?: number } };
};

function loadReactNativeSafe(): MinimalReactNative | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native') as MinimalReactNative;
  } catch {
    return null;
  }
}

/**
 * Pure-JS static check for older / 2 GB-class Android & iOS phones.
 * - Android API < 30 (Android 7, 8, 9, 10): overwhelmingly 2-3 GB RAM & slower WebViews.
 * - iOS < 17 (e.g. iOS 16.x on iPhone 8 [2 GB RAM] / iPhone X [3 GB RAM]) or
 *   compact <= 375pt width @ <= 2x scale devices (iPhone 8 / SE2 / SE3 / XR class).
 * - Web / Node tests: returns `false`.
 */
export function isLowEndDeviceTier(): boolean {
  if (cachedStaticLowEndTier !== null) {
    return cachedStaticLowEndTier;
  }

  try {
    const rn = loadReactNativeSafe();
    const os = rn?.Platform?.OS;
    if (os === 'android') {
      const apiLevel = parseMajorVersion(rn?.Platform?.Version);
      cachedStaticLowEndTier = apiLevel !== null && apiLevel > 0 && apiLevel < 30;
      return cachedStaticLowEndTier;
    }

    if (os === 'ios') {
      const iosMajor = parseMajorVersion(rn?.Platform?.Version);
      if (iosMajor !== null && iosMajor > 0 && iosMajor < 17) {
        cachedStaticLowEndTier = true;
        return true;
      }
      const win = rn?.Dimensions?.get?.('window');
      const shortSide =
        win && Number.isFinite(win.width) && Number.isFinite(win.height)
          ? Math.min(win.width, win.height)
          : 0;
      const scale = win && Number.isFinite(win.scale) ? (win.scale as number) : 0;
      // iPhone 8 / SE2 / SE3 (375pt @2x) and older compact iPhones have tighter Jetsam budgets (2-3 GB).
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

/**
 * True when the app should skip speculative background prewarming and lower
 * sensor/cache footprints to prevent OOM kills or hangs on 2 GB-class devices.
 */
export function shouldConserveDeviceMemory(): boolean {
  return observedMemoryWarning || isLowEndDeviceTier();
}

/** Test-only reset helper. */
export function __resetDevicePerformanceTierForTests(overrideStatic?: boolean | null): void {
  observedMemoryWarning = false;
  cachedStaticLowEndTier = overrideStatic === undefined ? null : overrideStatic;
}
