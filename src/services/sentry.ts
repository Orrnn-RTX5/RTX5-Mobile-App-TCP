// =============================================================================
// FILE: src/services/sentry.ts
//
// WHAT THIS FILE DOES:
//   Initializes `@sentry/react-native` for the `yoforex` / `rtx5-mobile`
//   Sentry project with strict secret redaction and crash-safe fallbacks:
//     - `isSentryEnabled`: `true` whenever a non-empty Sentry DSN is configured
//       via `EXPO_PUBLIC_SENTRY_DSN` or `Constants.expoConfig.extra.sentryDsn`.
//     - `wrapWithSentry(Component)`: Wraps the root component with `Sentry.wrap`
//       when Sentry is enabled (or returns `Component` unchanged when disabled).
//     - `captureErrorBoundaryException(error, errorInfo)`: Reports React render
//       crashes caught by `ErrorBoundary` with redacted messages, stacks, and
//       component stacks.
//     - `captureSentryException(error, context)`: Captures non-boundary errors
//       with full secret redaction.
//
// OTA & EXPO GO COMPATIBILITY:
//   `@sentry/react-native` automatically checks `NATIVE.isNativeAvailable()`
//   and falls back to JS fetch transport when the `RNSentry` native module is
//   not linked (e.g. Expo Go or older store binaries receiving OTA updates).
//   `enableNativeNagger: false` suppresses noisy warnings in those runtimes
//   while full native crash reporting activates automatically on rebuilt
//   native binaries.
// =============================================================================

import Constants from 'expo-constants';
import type { ComponentType, ErrorInfo } from 'react';
import { AppState, Dimensions, NativeModules, Platform } from 'react-native';
import * as Sentry from '@sentry/react-native';
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';
import {
  getMemoryBudgetScale,
  isLowEndDeviceTier,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../utils/devicePerformanceTier';
import {
  redactDiagnosticValue,
  redactSensitiveString,
} from '../utils/securityRedaction';

type SentryExpoExtra = {
  sentryDsn?: unknown;
  appEnv?: unknown;
};

const expoExtra = Constants.expoConfig?.extra as SentryExpoExtra | undefined;

const resolveSentryDsn = (): string => {
  const value = process.env.EXPO_PUBLIC_SENTRY_DSN ?? expoExtra?.sentryDsn;
  return typeof value === 'string' ? value.trim() : '';
};

export const resolveSentryEnvironment = (options?: {
  appEnv?: unknown;
  isDev?: boolean;
}): string => {
  const isDev =
    options?.isDev !== undefined
      ? options.isDev
      : typeof __DEV__ !== 'undefined' && __DEV__;
  // Never let a local `.env` with `EXPO_PUBLIC_APP_ENV=production` tag Metro
  // Fast Refresh / development sessions as production in Sentry (`RTX5-MOBILE-5`).
  if (isDev) {
    return 'development';
  }
  const value =
    options !== undefined
      ? options.appEnv
      : process.env.EXPO_PUBLIC_APP_ENV ?? expoExtra?.appEnv;
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return 'production';
};

export const resolveSentryEnabled = (options?: {
  dsn?: unknown;
  isDev?: boolean;
  enableInDev?: unknown;
}): boolean => {
  const dsn =
    options !== undefined
      ? (typeof options.dsn === 'string' ? options.dsn.trim() : '')
      : resolveSentryDsn();
  if (!dsn) {
    return false;
  }
  const isDev =
    options?.isDev !== undefined
      ? options.isDev
      : typeof __DEV__ !== 'undefined' && __DEV__;
  if (isDev) {
    const flag =
      options !== undefined
        ? options.enableInDev
        : process.env.EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV;
    return flag === true || flag === 'true';
  }
  return true;
};

const sentryDsn = resolveSentryDsn();
const sentryEnvironment = resolveSentryEnvironment();

// Indicates whether Sentry crash reporting is active in this build.
// Disabled by default during `__DEV__` Metro / Fast Refresh sessions unless
// `EXPO_PUBLIC_SENTRY_ENABLE_IN_DEV=true` is explicitly enabled (`RTX5-MOBILE-5`).
export const isSentryEnabled = resolveSentryEnabled({ dsn: sentryDsn });

export const isLocalTcpBridgeBreadcrumb = (
  breadcrumb: Pick<Sentry.Breadcrumb, 'data'> | null | undefined,
): boolean => {
  const url = breadcrumb?.data?.url;
  return (
    typeof url === 'string' &&
    (url.startsWith('http://127.0.0.1:18404') ||
      url.startsWith('http://localhost:18404') ||
      url.startsWith('http://127.0.0.1:18414') ||
      url.startsWith('http://localhost:18414'))
  );
};

const sanitizeSentryArray = (items: readonly unknown[], depth: number): unknown[] => {
  if (depth > 4) {
    return [];
  }
  const out: unknown[] = [];
  for (const item of items) {
    if (item === null || item === undefined) {
      continue;
    }
    if (typeof item === 'number' && !Number.isFinite(item)) {
      continue;
    }
    if (Array.isArray(item)) {
      const nestedArray = sanitizeSentryArray(item, depth + 1);
      if (nestedArray.length > 0) {
        out.push(nestedArray);
      }
      continue;
    }
    if (typeof item === 'object') {
      const nestedObj = sanitizeSentryContext(item as Record<string, unknown>, depth + 1);
      if (Object.keys(nestedObj).length > 0) {
        out.push(nestedObj);
      }
      continue;
    }
    out.push(item);
  }
  return out;
};

// Strips null/undefined/non-finite entries recursively from plain context maps and arrays
// before they cross the native JNI/ObjC bridge (`ReadableNativeMap` / `ReadableNativeArray`).
export const sanitizeSentryContext = (
  context: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> => {
  const result: Record<string, unknown> = {};
  if (!context || typeof context !== 'object' || depth > 4) {
    return result;
  }
  for (const [key, value] of Object.entries(context)) {
    if (typeof key !== 'string' || key.length === 0 || value === null || value === undefined) {
      continue;
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      continue;
    }
    if (Array.isArray(value)) {
      const sanitizedArray = sanitizeSentryArray(value, depth + 1);
      if (sanitizedArray.length > 0) {
        result[key] = sanitizedArray;
      }
      continue;
    }
    if (typeof value === 'object') {
      const nested = sanitizeSentryContext(value as Record<string, unknown>, depth + 1);
      if (Object.keys(nested).length > 0) {
        result[key] = nested;
      }
      continue;
    }
    result[key] = value;
  }
  return result;
};

export const MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD = 44;

const readNativeSigpipeGuardCapabilitySync = (): boolean => {
  try {
    const caps = (NativeModules as Record<string, unknown> | undefined)?.Rtx5BridgeCapabilities as
      | { sigpipeGuard?: unknown }
      | undefined;
    return caps?.sigpipeGuard === true;
  } catch {
    return false;
  }
};

const readNativeBuildVersionSync = (): string | null => {
  try {
    // Lazy require keeps this module safe in isolated Node/VM unit tests where
    // `expo-application` is not stubbed.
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
 * Determines whether native POSIX signal / Mach crash handlers should be armed
 * during `Sentry.init()`.
 *
 * On iOS binaries older than `MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD` that do not
 * advertise the synchronous native `Rtx5BridgeCapabilities.sigpipeGuard` hook,
 * `SentryCrashMonitor_Signal` overwrites the Go runtime's safe `SIGPIPE`
 * disposition and can turn benign closed-socket `SIGPIPE` into fatal Signal 13.
 * Keeping `enableNative: true` with `enableNativeCrashHandling: false` on those
 * legacy iOS binaries preserves JS exceptions, breadcrumbs, tags, and native
 * device contexts while eliminating the SIGPIPE crash vector over OTA.
 */
export const resolveEnableNativeCrashHandling = (options?: {
  platform?: string;
  hasNativeSigpipeGuard?: boolean;
  nativeBuildVersion?: string | number | null;
}): boolean => {
  const platform = options?.platform ?? Platform.OS;
  if (platform !== 'ios') {
    return true;
  }

  const hasNativeSigpipeGuard =
    options?.hasNativeSigpipeGuard !== undefined
      ? options.hasNativeSigpipeGuard === true
      : readNativeSigpipeGuardCapabilitySync();
  if (hasNativeSigpipeGuard) {
    return true;
  }

  const rawBuildVersion =
    options !== undefined && 'nativeBuildVersion' in options
      ? options.nativeBuildVersion
      : readNativeBuildVersionSync();
  const parsed = parseBase10BuildNumber(rawBuildVersion);
  return Number.isFinite(parsed) && parsed >= MIN_IOS_NATIVE_SIGPIPE_GUARD_BUILD;
};

let sentryInitialized = false;
let deviceTierSubscriptionActive = false;

const resolveDynamicDeviceTier = (): 'low' | 'standard' => {
  const conserve =
    typeof shouldConserveDeviceMemory === 'function'
      ? shouldConserveDeviceMemory()
      : isLowEndDeviceTier();
  return conserve ? 'low' : 'standard';
};

const resolveScaledMaxBreadcrumbs = (): number => {
  const rawScale =
    typeof getMemoryBudgetScale === 'function' ? getMemoryBudgetScale() : 1;
  const scale = Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 1;
  return Math.max(20, Math.round(50 * scale));
};

/**
 * Idempotently initializes the Sentry native/JS SDK and attaches device/OTA tags.
 * Deferred until right after Frame 0 paints on healthy launches (so `RNSentry.initNativeSdk()`
 * never blocks cold launch), while invoked synchronously on demand before any crash capture.
 */
export const ensureSentryInitialized = (): void => {
  if (sentryInitialized || !isSentryEnabled) {
    return;
  }
  sentryInitialized = true;
  try {
    const nativeCrashHandlingEnabled = resolveEnableNativeCrashHandling();
    const maxBreadcrumbs = resolveScaledMaxBreadcrumbs();
    Sentry.init({
      dsn: sentryDsn,
      enabled: true,
      environment: sentryEnvironment,
      enableNative: true,
      enableNativeCrashHandling: nativeCrashHandlingEnabled,
      // Match Android's 5s ANR threshold on iOS so transient UIKit resume layout blips (<5s)
      // do not emit false AppHang noise while genuine hangs still report cleanly.
      enableAppHangTracking: true,
      appHangTimeoutInterval: 5,
      enableNativeNagger: false,
      enableLogs: false,
      enableAutoPerformanceTracing: false,
      enableNativeFramesTracking: false,
      enableAppStartTracking: false,
      enableStallTracking: false,
      enableAutoSessionTracking: false,
      // Disable native iOS NSURLSession swizzling for HTTP breadcrumbs so internal
      // loopback 127.0.0.1:18404/18414 requests never bypass JS `beforeBreadcrumb`
      // filtering or add extra native URLSession instrumentation overhead.
      enableNetworkBreadcrumbs: false,
      sendClientReports: true,
      maxBreadcrumbs,
      sendDefaultPii: false,
      // Disable TurboModuleContext to avoid 18 native Sentry scope writes + disk
      // persistence per RNSentry.fetchNativeDeviceContexts() call (sentry-react-native#6886).
      integrations: (defaults) =>
        defaults.filter((integration) => integration.name !== 'TurboModuleContext'),
      beforeSend: (event) => redactDiagnosticValue(event) as typeof event,
      beforeBreadcrumb: (breadcrumb) => {
        // Drop internal loopback TCP bridge HTTP polling breadcrumbs before redaction/persistence.
        if (isLocalTcpBridgeBreadcrumb(breadcrumb)) {
          return null;
        }
        // Drop high-frequency noisy breadcrumbs before deep-cloning / regex redaction / RN bridge crossing.
        const category = breadcrumb?.category;
        if (category === 'touch' || category === 'ui.click') {
          return null;
        }
        if (
          category === 'console' &&
          breadcrumb.level !== 'error' &&
          breadcrumb.level !== 'fatal'
        ) {
          return null;
        }
        if (category === 'xhr' || category === 'fetch' || category === 'http') {
          const statusCode = breadcrumb.data?.status_code ?? breadcrumb.data?.statusCode;
          if (typeof statusCode === 'number' && statusCode >= 200 && statusCode < 400) {
            return null;
          }
        }
        return redactDiagnosticValue(breadcrumb) as typeof breadcrumb;
      },
    });
    // Close the deferred-init hole: if this (Frame-0-deferred) init lands while
    // iOS is inactive/backgrounded, AppHang tracking must start paused so the
    // suspended span never counts toward the 5s watchdog. Guarded for Node
    // tests where AppState may be partial/absent.
    try {
      if (Platform.OS === 'ios' && AppState?.currentState && AppState.currentState !== 'active') {
        pauseSentryAppHangTracking();
      }
    } catch {}
    Sentry.setTag('ota_version', APP_DISPLAY_VERSION);
    Sentry.setTag(
      'native_crash_handler',
      nativeCrashHandlingEnabled ? 'on' : 'off_legacy_ios_sigpipe',
    );
    try {
      const win = Dimensions.get('window');
      const platformConstants = (Platform.constants ?? {}) as Record<string, unknown>;
      const baseDeviceContext = {
        platform: Platform.OS,
        osVersion:
          Platform.OS === 'android'
            ? String(platformConstants.Release ?? Platform.Version ?? '')
            : String(platformConstants.osVersion ?? Platform.Version ?? ''),
        apiLevel: Platform.OS === 'android' ? Number(Platform.Version) || null : null,
        brand: typeof platformConstants.Brand === 'string' ? platformConstants.Brand : null,
        manufacturer:
          typeof platformConstants.Manufacturer === 'string'
            ? platformConstants.Manufacturer
            : null,
        model: typeof platformConstants.Model === 'string' ? platformConstants.Model : null,
        interfaceIdiom:
          typeof platformConstants.interfaceIdiom === 'string'
            ? platformConstants.interfaceIdiom
            : null,
        windowWidth: Number.isFinite(win?.width) ? Math.round(win.width) : null,
        windowHeight: Number.isFinite(win?.height) ? Math.round(win.height) : null,
        screenScale: Number.isFinite(win?.scale) ? win.scale : null,
        fontScale: Number.isFinite(win?.fontScale) ? win.fontScale : null,
        otaVersion: APP_DISPLAY_VERSION,
      };
      const applyDeviceTierContext = (deviceTier: 'low' | 'standard') => {
        Sentry.setTag('device_tier', deviceTier);
        Sentry.setContext('rtx5_device', sanitizeSentryContext({
          ...baseDeviceContext,
          deviceTier,
        }));
      };
      let publishedTier = resolveDynamicDeviceTier();
      applyDeviceTierContext(publishedTier);
      if (
        !deviceTierSubscriptionActive &&
        typeof subscribeDeviceMemoryConservation === 'function'
      ) {
        deviceTierSubscriptionActive = true;
        subscribeDeviceMemoryConservation(() => {
          try {
            const nextTier = resolveDynamicDeviceTier();
            if (nextTier !== publishedTier) {
              publishedTier = nextTier;
              applyDeviceTierContext(nextTier);
            }
          } catch {
            // Never let reactive device-tier updates disrupt runtime execution.
          }
        });
      }
    } catch {
      // Never let optional device context enrichment disrupt startup.
    }
  } catch {
    // Never let telemetry initialization break app startup.
  }
};

// Pause iOS AppHang tracking while the app is backgrounded/suspended so the
// suspended wall-clock span never counts toward the 5s hang watchdog
// (Sentry #7903032228 false positives). Crash-safe no-op on other platforms,
// when Sentry is disabled/not yet initialized, or on SDKs without the API.
export const pauseSentryAppHangTracking = (): void => {
  if (!sentryInitialized || !isSentryEnabled || Platform.OS !== 'ios') return;
  try {
    if (typeof Sentry.pauseAppHangTracking === 'function') Sentry.pauseAppHangTracking();
  } catch {}
};

// Resume iOS AppHang tracking after foreground settle (the caller delays this
// past resume layout). Same crash-safe guards as the pause helper above.
export const resumeSentryAppHangTracking = (): void => {
  if (!sentryInitialized || !isSentryEnabled || Platform.OS !== 'ios') return;
  try {
    if (typeof Sentry.resumeAppHangTracking === 'function') Sentry.resumeAppHangTracking();
  } catch {}
};

// Wraps the root React component with Sentry instrumentation when enabled.
export const wrapWithSentry = <P extends Record<string, unknown>>(
  Component: ComponentType<P>,
): ComponentType<P> => (isSentryEnabled ? Sentry.wrap(Component) : Component);

const createRedactedError = (error: Error): Error => {
  const redacted = new Error(redactSensitiveString(error.message));
  redacted.name = redactSensitiveString(error.name);
  redacted.stack = error.stack ? redactSensitiveString(error.stack) : undefined;
  return redacted;
};

// Reports a React ErrorBoundary crash and redacted component stack to Sentry.
export const captureErrorBoundaryException = (error: Error, errorInfo: ErrorInfo) => {
  if (!isSentryEnabled) {
    return;
  }
  ensureSentryInitialized();

  Sentry.withScope((scope) => {
    const reactContext = sanitizeSentryContext({
      componentStack: errorInfo.componentStack
        ? redactSensitiveString(errorInfo.componentStack)
        : null,
    });
    if (Object.keys(reactContext).length > 0) {
      scope.setContext('react', reactContext);
    }
    Sentry.captureException(createRedactedError(error));
  });
};

// Reports an arbitrary caught error with redacted context metadata to Sentry.
export const captureSentryException = (
  error: unknown,
  context?: Record<string, unknown>,
) => {
  if (!isSentryEnabled) {
    return;
  }
  ensureSentryInitialized();

  Sentry.withScope((scope) => {
    if (context && Object.keys(context).length > 0) {
      const sanitized = sanitizeSentryContext(
        redactDiagnosticValue(context) as Record<string, unknown>,
      );
      if (Object.keys(sanitized).length > 0) {
        scope.setContext('rtx5', sanitized);
      }
    }
    const normalizedError =
      error instanceof Error
        ? createRedactedError(error)
        : new Error(redactSensitiveString(String(error)));
    Sentry.captureException(normalizedError);
  });
};
