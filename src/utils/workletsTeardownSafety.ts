// =============================================================================
// FILE: src/utils/workletsTeardownSafety.ts
//
// WHAT THIS FILE DOES (in simple words):
//   Decides whether this running app binary is safe to use the Reanimated
//   keyboard and sensor worklets on Android. Older shipped Android binaries
//   can crash while native worklet objects are torn down, so this file lets
//   the app quietly switch those screens to a plain path that uses no
//   Reanimated worklets at all. Newer binaries keep the smooth animated path.
//
// HOW IT WORKS:
//   - Non-Android platforms are always treated as safe.
//   - A native bridge capability flag can prove the binary is safe right away.
//   - Otherwise the native build number is read and compared with the first
//     safe build number. Anything older or unknown fails closed (unsafe).
//   - Every native read is wrapped so plain unit tests that have no native
//     modules available simply fall back to the build-number check.
// =============================================================================

import { NativeModules, Platform } from 'react-native';

// First Android build whose native worklet teardown path is safe to use.
// Older shipped builds fail closed and use the plain fallback paths instead.
export const MIN_ANDROID_SAFE_WORKLETS_BUILD = 103;

const readNativeWorkletsTeardownCapabilitySync = (): boolean => {
  try {
    const caps = (NativeModules as Record<string, unknown> | undefined)?.Rtx5BridgeCapabilities as
      | { workletsTeardownSafe?: unknown }
      | undefined;
    return caps?.workletsTeardownSafe === true;
  } catch {
    return false;
  }
};

const readNativeBuildVersionSync = (): string | null => {
  try {
    // Lazy require keeps this module safe in isolated Node unit tests where
    // the native application module is not available.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const app = require('expo-application') as { nativeBuildVersion?: unknown } | null;
    const raw = app?.nativeBuildVersion;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
};

const parseBase10BuildNumber = (value: string | number | null | undefined): number => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : Number.NaN;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return Number.NaN;
    }
    return Number.parseInt(trimmed, 10);
  }
  return Number.NaN;
};

/**
 * Returns true when worklet teardown is safe on this binary.
 * Returns true immediately on non-Android platforms. On Android it returns
 * true only when the native capability flag is present or when the native
 * build number reaches the first safe build. Older or unknown Android
 * builds return false so callers can use plain non-worklet fallbacks.
 */
export const isAndroidWorkletsTeardownSafe = (options?: {
  platform?: string;
  hasWorkletsTeardownSafeCapability?: boolean;
  nativeBuildVersion?: string | number | null;
}): boolean => {
  const platform = options?.platform ?? Platform.OS;
  if (platform !== 'android') {
    return true;
  }

  if (options?.hasWorkletsTeardownSafeCapability === true) {
    return true;
  }
  if (readNativeWorkletsTeardownCapabilitySync()) {
    return true;
  }

  const rawBuildVersion =
    options !== undefined && 'nativeBuildVersion' in options
      ? options.nativeBuildVersion
      : readNativeBuildVersionSync();
  const parsed = parseBase10BuildNumber(rawBuildVersion);
  return Number.isFinite(parsed) && parsed >= MIN_ANDROID_SAFE_WORKLETS_BUILD;
};
