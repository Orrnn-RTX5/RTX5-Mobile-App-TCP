// =============================================================================
// FILE: src/features/settings/bugReportRuntime.ts
//
// WHAT THIS FILE DOES (in simple words):
// Collects safe, non-sensitive diagnostic context (current route, live OTA app
// version + native build, OS version + detected device brand/model, screen
// size, timezone/locale, feed connection status, and active chart symbol/quote
// age) right before the Bug Report screen opens. Also provides the current
// account draft-scope key (`brokerId:accountLogin`), an async cold-start device
// model enricher for iOS, and a close-guard hook so closing the Shake-to-Report
// modal still warns about unsaved bug report drafts.
// =============================================================================

import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Dimensions, Platform } from 'react-native';
import { sanitizeBugReportContext, type BugReportContext } from '../../api/bugReports';
import { APP_DISPLAY_VERSION } from '../../config/appDisplayVersion';
import { getFeedHealthSnapshot } from '../../market/feedHealthRuntime';
import {
  getCachedNativeDeviceIdentity,
  probeNativeDeviceIdentityOnce,
  type NativeDeviceIdentity,
} from '../../services/memoryDiagnostics';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { useTradingState } from '../../state/tradingState';
import { useUserPreferences } from '../../state/userPreferences';
import { sidebarDestinationController } from '../../ui/components/sidebarDestinationHostController';
import {
  formatBugReportAppVersion,
  formatBugReportOsValue,
  type FormattedBugReportOs,
} from './bugReportDeviceIdentity';

function readPlatformStringConstant(
  constants: Record<string, unknown>,
  key: string,
): string | null {
  const value = constants[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function buildRuntimeOsSnapshot(
  nativeIdentity: NativeDeviceIdentity = getCachedNativeDeviceIdentity(),
): FormattedBugReportOs {
  const platformConstants = (Platform.constants ?? {}) as Record<string, unknown>;
  const androidModel =
    Platform.OS === 'android'
      ? readPlatformStringConstant(platformConstants, 'Model') ??
        (typeof Constants.deviceName === 'string' ? Constants.deviceName : null)
      : null;

  return formatBugReportOsValue({
    platformOs: Platform.OS,
    osVersion:
      Platform.OS === 'android'
        ? (platformConstants.Release as string | number | undefined) ?? Platform.Version
        : (platformConstants.osVersion as string | number | undefined) ?? Platform.Version,
    androidBrand:
      Platform.OS === 'android'
        ? readPlatformStringConstant(platformConstants, 'Brand')
        : null,
    androidManufacturer:
      Platform.OS === 'android'
        ? readPlatformStringConstant(platformConstants, 'Manufacturer')
        : null,
    androidModel,
    nativeDeviceBrand: nativeIdentity.deviceBrand,
    nativeDeviceModel: nativeIdentity.deviceModel,
    iosInterfaceIdiom:
      Platform.OS === 'ios'
        ? readPlatformStringConstant(platformConstants, 'interfaceIdiom')
        : null,
  });
}

function buildRuntimeAppVersion(): string | undefined {
  const nativeVersion = Application.nativeApplicationVersion ?? Constants.expoConfig?.version;
  return formatBugReportAppVersion({
    displayVersion: APP_DISPLAY_VERSION,
    nativeVersion,
    nativeBuild: Application.nativeBuildVersion,
  });
}

function tryEnsureSentryReadyForDeviceIdentity(): void {
  try {
    // Lazy require avoids pulling Sentry initialization into minimal test harnesses.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sentryMod = require('../../services/sentry') as {
      ensureSentryInitialized?: () => void;
    };
    sentryMod?.ensureSentryInitialized?.();
  } catch {
    // Optional telemetry bridge; never block bug reporting if unavailable.
  }
}

/** Capture before navigation/overlay visibility changes, never inspect storage or session dumps. */
export function captureBugReportContext(pathname: string): BugReportContext {
  // Read current route, active chart symbol (if on Chart), live quote freshness, and app/screen info.
  const route = sanitizeBugReportContext({ route: sidebarDestinationController.getSnapshot().activePath ?? pathname }).route ?? '';
  const chart = /chart/i.test(route);
  const preferences = useUserPreferences.getState();
  const health = getFeedHealthSnapshot();
  const symbol = chart ? preferences.chartSymbol : undefined;
  const quote = symbol ? useTradingState.getState().quotes[symbol] : undefined;
  const dimensions = Dimensions.get('screen');
  const appVersion = buildRuntimeAppVersion();
  const osSnapshot = buildRuntimeOsSnapshot();

  // Intl is part of the existing Hermes runtime and does not require the new
  // ExpoLocalization native module on older installed binaries.
  let locale: Intl.ResolvedDateTimeFormatOptions | undefined;
  try { locale = Intl.DateTimeFormat().resolvedOptions(); } catch { /* Context is optional. */ }

  // Pass every collected field through sanitizeBugReportContext so only allowlisted diagnostics leave the device.
  return sanitizeBugReportContext({
    route, page: `RTX Mobile / ${route.split('/').filter(Boolean).join(' / ') || 'Home'}`,
    ...(appVersion ? { app_version: appVersion } : {}),
    ...(Platform.OS !== 'web' ? { ...(osSnapshot.os ? { os: osSnapshot.os } : {}), browser: '' } : {}),
    screen_resolution: `${Math.round(dimensions.width * dimensions.scale)}x${Math.round(dimensions.height * dimensions.scale)}`,
    ...(locale?.timeZone ? { timezone: locale.timeZone } : {}),
    ...(locale?.locale ? { locale: locale.locale } : {}),
    connection_state: health.status,
    ...(symbol ? { symbol, timeframe: preferences.chartTimeframe } : {}),
    ...(quote?.lastReceivedAt ? { quote_age_ms: Math.max(0, Math.round(Date.now() - quote.lastReceivedAt)) } : {}),
  });
}

/**
 * Ensures `context.os` (with hardware device model) and `context.app_version`
 * (with live OTA display version) are populated. Runs synchronously in 0ms on
 * Android and warmed iOS sessions; performs one bounded single-flight native
 * lookup on iOS cold starts when hardware identity has not resolved yet.
 */
export async function enrichBugReportContextWithDeviceModel(
  context?: BugReportContext,
  options?: { timeoutMs?: number },
): Promise<BugReportContext | undefined> {
  if (Platform.OS === 'web') {
    return context;
  }

  let osSnapshot = buildRuntimeOsSnapshot();
  if (osSnapshot.needsAsyncHardwareProbe) {
    if (Platform.OS === 'ios') {
      tryEnsureSentryReadyForDeviceIdentity();
    }
    const probed = await probeNativeDeviceIdentityOnce({ timeoutMs: options?.timeoutMs });
    osSnapshot = buildRuntimeOsSnapshot(probed);
  }

  const appVersion = buildRuntimeAppVersion();
  const nextOs = osSnapshot.os ?? context?.os;
  const nextAppVersion = appVersion ?? context?.app_version;

  if (
    context &&
    context.os === nextOs &&
    context.app_version === nextAppVersion
  ) {
    return context;
  }

  return sanitizeBugReportContext({
    ...context,
    ...(nextOs ? { os: nextOs } : {}),
    ...(nextAppVersion ? { app_version: nextAppVersion } : {}),
    browser: context?.browser ?? '',
  });
}

// Re-export draft persistence helpers and store one-shot diagnostic context captured before opening the form.
export { readBugReportDraft, saveBugReportDraft, clearBugReportDraft } from './bugReportDraftState';
let pendingContext: BugReportContext | undefined;

// Snapshots diagnostic context right as the user taps "Report a Bug" or shakes the phone.
export function primeBugReportContext(pathname: string) {
  const snapshot = captureBugReportContext(pathname);
  pendingContext = snapshot;

  // On iOS cold starts before startup RAM probing finishes, kick off one silent
  // background hardware-model probe so `pendingContext` upgrades before form mount.
  if (Platform.OS === 'ios' && buildRuntimeOsSnapshot().needsAsyncHardwareProbe) {
    tryEnsureSentryReadyForDeviceIdentity();
    void probeNativeDeviceIdentityOnce()
      .then((probed) => {
        if (pendingContext !== snapshot || !probed.deviceModel) return;
        const upgraded = buildRuntimeOsSnapshot(probed);
        if (upgraded.os && upgraded.os !== pendingContext.os) {
          pendingContext = sanitizeBugReportContext({
            ...pendingContext,
            os: upgraded.os,
            browser: pendingContext.browser ?? '',
          });
        }
      })
      .catch(() => undefined);
  }
}

// Consumes the primed diagnostic snapshot once (or captures fresh context if none was primed).
export function takeBugReportContext(pathname: string) {
  const value = pendingContext ?? captureBugReportContext(pathname);
  pendingContext = undefined; return value;
}

// Returns a per-account key ("brokerId:login" or "signed-out") so drafts stay isolated between accounts.
export function bugReportDraftScope(): string {
  const capture = captureActiveBrokerSession();
  return capture ? `${capture.session.brokerId}:${capture.session.accountLogin}` : 'signed-out';
}

// Optional callback registered by BugReportScreen so Back presses prompt before discarding unsaved edits.
let closeGuard: (() => void) | undefined;

// Registers BugReportScreen's unsaved-draft close guard and returns a cleanup unregister function.
export function registerBugReportCloseGuard(guard: () => void) {
  closeGuard = guard; return () => { if (closeGuard === guard) closeGuard = undefined; };
}

// Invokes the registered close guard if active, or closes immediately via the fallback callback.
export function requestBugReportClose(fallback: () => void) { if (closeGuard) closeGuard(); else fallback(); }
