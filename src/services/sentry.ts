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
import { Dimensions, Platform } from 'react-native';
import * as Sentry from '@sentry/react-native';
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';
import { isLowEndDeviceTier } from '../utils/devicePerformanceTier';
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

let sentryInitialized = false;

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
    Sentry.init({
      dsn: sentryDsn,
      enabled: true,
      environment: sentryEnvironment,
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
      maxBreadcrumbs: 50,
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
    Sentry.setTag('ota_version', APP_DISPLAY_VERSION);
    try {
      const lowEnd = isLowEndDeviceTier();
      const win = Dimensions.get('window');
      const platformConstants = (Platform.constants ?? {}) as Record<string, unknown>;
      Sentry.setTag('device_tier', lowEnd ? 'low' : 'standard');
      Sentry.setContext('rtx5_device', sanitizeSentryContext({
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
        deviceTier: lowEnd ? 'low' : 'standard',
        otaVersion: APP_DISPLAY_VERSION,
      }));
    } catch {
      // Never let optional device context enrichment disrupt startup.
    }
  } catch {
    // Never let telemetry initialization break app startup.
  }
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
