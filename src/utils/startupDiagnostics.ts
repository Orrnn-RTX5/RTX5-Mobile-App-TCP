/**
 * ============================================================================
 * FILE: src/utils/startupDiagnostics.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file collects app build/runtime metadata (`getStartupDiagnostics`),
 * logs redacted startup milestones (`logStartupDiagnostic`) and startup errors
 * (`logStartupError`), and installs global uncaught JS exception / unhandled
 * Promise rejection hooks (`installGlobalStartupErrorHandlers`).
 *
 * Every event name and payload object is passed through `redactSensitiveString`
 * and `redactDiagnosticValue` before reaching `console.info` or `console.error`.
 *
 * UI NOTE:
 * Purely diagnostic/telemetry utility; does not directly render UI.
 * ============================================================================
 */

// Import native application version/build metadata from `expo-application`.
import * as Application from 'expo-application';

// Import Expo Constants to read `expoConfig` and `easConfig` metadata.
import Constants from 'expo-constants';

// Import `expo-updates` to inspect OTA channel, runtimeVersion, and embedded launch state.
import * as Updates from 'expo-updates';

// Import Platform from React Native to log the current OS (`'ios'`, `'android'`, `'web'`).
import { Platform } from 'react-native';

// Import default API and public broker directory fallback URLs.
import { DEFAULT_API_BASE_URL, PUBLIC_BROKER_DIRECTORY_BASE_URL } from '../api/brokerRouting';

// Import the human-readable app display version string.
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';

// Import the startup error serializer helper.
import { serializeStartupError } from './errorSerialization';

// Import secret redaction helpers so no sensitive values can leak into startup logs.
import { redactDiagnosticValue, redactSensitiveString } from './securityRedaction';

// Import OTA boot crash recorder so fatal JS crashes persist immediately before Sentry flush.
import { recordOtaBootCrash } from './otaCrashRecovery';

// Re-export `serializeStartupError` for callers that import it from `startupDiagnostics`.
export { serializeStartupError } from './errorSerialization';

// Structural type for React Native's global `ErrorUtils` crash handler registry.
type ErrorUtilsLike = {
  getGlobalHandler?: () => ((error: Error, isFatal?: boolean) => void) | undefined;
  setGlobalHandler?: (handler: (error: Error, isFatal?: boolean) => void) => void;
};

// Extended `globalThis` type with optional React Native `ErrorUtils` and `onunhandledrejection`.
type GlobalWithReactNativeHandlers = typeof globalThis & {
  ErrorUtils?: ErrorUtilsLike;
  onunhandledrejection?: ((event: unknown) => void) | null;
};

// Module-level guard ensuring global error handlers are installed at most once.
let globalHandlersInstalled = false;

// Converts a `Date` or truthy value into an ISO-8601 string (or `null` if empty or invalid Date).
const toIsoString = (value: unknown): string | null => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString() : null;
  }
  return String(value);
};

// Safely returns `Constants.expoConfig.extra` as a plain record (or `{}` if absent).
const extra = (): Record<string, any> =>
  (Constants.expoConfig?.extra && typeof Constants.expoConfig.extra === 'object'
    ? Constants.expoConfig.extra
    : {}) as Record<string, any>;

// Builds a snapshot of non-secret build, OTA update, and environment metadata for startup logs.
export const getStartupDiagnostics = () => ({
  platform: Platform.OS,
  environment: extra().appEnv ?? process.env.EXPO_PUBLIC_APP_ENV ?? null,
  appDisplayVersion: APP_DISPLAY_VERSION,
  appVersion:
    Application.nativeApplicationVersion ??
    Constants.nativeAppVersion ??
    Constants.expoConfig?.version ??
    null,
  nativeBuildVersion:
    Application.nativeBuildVersion ??
    Constants.nativeBuildVersion ??
    null,
  runtimeVersion: Updates.runtimeVersion ?? null,
  channel: Updates.channel ?? null,
  updatesUrl: Constants.expoConfig?.updates?.url ?? null,
  updateId: Updates.updateId ?? null,
  isEnabled: Updates.isEnabled,
  isEmbeddedLaunch: Updates.isEmbeddedLaunch,
  createdAt: toIsoString(Updates.createdAt),
  emergencyLaunchReason: Updates.emergencyLaunchReason ?? null,
  apiBaseUrl: extra().apiBaseUrl ?? DEFAULT_API_BASE_URL,
  brokerDirectoryBaseUrl: extra().brokerDirectoryBaseUrl ?? PUBLIC_BROKER_DIRECTORY_BASE_URL,
  easProjectId: extra().eas?.projectId ?? (Constants as any).easConfig?.projectId ?? null,
  easBuildProfile: extra().easBuildProfile ?? null,
  gitCommitSha: extra().gitCommitSha ?? null,
  gitDirty: extra().gitDirty ?? null,
  otaReleaseChannel: 'yoforex-rtx5-1.11.16',
});

// The full build/runtime context is identical for every startup event, so it
// is printed once per launch; later events carry only their own details.
// Errors always include the full context.
let startupContextLogged = false;

// Logs an informational `[Startup]` event with redacted event name and details (dev builds only).
export function logStartupDiagnostic(event: string, details: Record<string, unknown> = {}) {
  if (typeof __DEV__ === 'undefined' || !__DEV__) {
    return;
  }
  try {
    const includeContext = !startupContextLogged;
    startupContextLogged = true;
    console.info(`[Startup] ${redactSensitiveString(event)}`, redactDiagnosticValue(
      includeContext ? { ...getStartupDiagnostics(), ...details } : details,
    ));
  } catch {
    // Telemetry must never throw outside ErrorBoundary during startup or OTA reload.
  }
}

// Logs a `[Startup]` error event with full build context, redacted details, and serialized error.
export function logStartupError(
  event: string,
  error: unknown,
  details: Record<string, unknown> = {},
) {
  try {
    console.error(`[Startup] ${redactSensitiveString(event)}`, redactDiagnosticValue({
      ...getStartupDiagnostics(),
      ...details,
      error: serializeStartupError(error),
    }));
  } catch {
    // Telemetry must never throw recursively inside global error handlers.
  }
}

// Hooks `globalThis.ErrorUtils` and `globalThis.onunhandledrejection` to log uncaught startup errors.
export function installGlobalStartupErrorHandlers() {
  if (globalHandlersInstalled) return;
  globalHandlersInstalled = true;

  const globalRef = globalThis as GlobalWithReactNativeHandlers;

  // Chain onto any existing `ErrorUtils` global handler so React Native's default behavior still runs.
  const previousGlobalHandler = globalRef.ErrorUtils?.getGlobalHandler?.();
  globalRef.ErrorUtils?.setGlobalHandler?.((error, isFatal) => {
    logStartupError('global-js-error', error, { isFatal: Boolean(isFatal) });
    if (isFatal) {
      void recordOtaBootCrash('fatal-js-error', error);
    }
    previousGlobalHandler?.(error, isFatal);
  });

  // Chain onto any existing `onunhandledrejection` handler to log unhandled Promise rejections.
  const previousUnhandledRejection = globalRef.onunhandledrejection;
  globalRef.onunhandledrejection = (event: unknown) => {
    const reason = event && typeof event === 'object' && 'reason' in event
      ? (event as { reason?: unknown }).reason
      : event;

    logStartupError('unhandled-promise-rejection', reason);
    previousUnhandledRejection?.(event);
  };
}
