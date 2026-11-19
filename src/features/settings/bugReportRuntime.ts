// =============================================================================
// FILE: src/features/settings/bugReportRuntime.ts
//
// WHAT THIS FILE DOES (in simple words):
// Collects safe, non-sensitive diagnostic context (current route, app version,
// OS version, screen size, timezone/locale, feed connection status, and active
// chart symbol/quote age) right before the Bug Report screen opens. Also
// provides the current account draft-scope key (`brokerId:accountLogin`) and a
// close-guard hook so closing the Shake-to-Report modal still warns about
// unsaved bug report drafts.
// =============================================================================

import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { Dimensions, Platform } from 'react-native';
import { sanitizeBugReportContext, type BugReportContext } from '../../api/bugReports';
import { getFeedHealthSnapshot } from '../../market/feedHealthRuntime';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { useTradingState } from '../../state/tradingState';
import { useUserPreferences } from '../../state/userPreferences';
import { sidebarDestinationController } from '../../ui/components/sidebarDestinationHostController';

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
  const version = Application.nativeApplicationVersion ?? Constants.expoConfig?.version;
  const build = Application.nativeBuildVersion;

  // Intl is part of the existing Hermes runtime and does not require the new
  // ExpoLocalization native module on older installed binaries.
  let locale: Intl.ResolvedDateTimeFormatOptions | undefined;
  try { locale = Intl.DateTimeFormat().resolvedOptions(); } catch { /* Context is optional. */ }

  // Pass every collected field through sanitizeBugReportContext so only allowlisted diagnostics leave the device.
  return sanitizeBugReportContext({
    route, page: `RTX Mobile / ${route.split('/').filter(Boolean).join(' / ') || 'Home'}`,
    ...(version ? { app_version: `RTX Mobile ${version}${build ? ` (build ${build})` : ''}` } : {}),
    ...(Platform.OS !== 'web' ? { os: Platform.OS === 'android' ? `Android ${Platform.constants.Release}` : `iOS ${Platform.Version}`, browser: '' } : {}),
    screen_resolution: `${Math.round(dimensions.width * dimensions.scale)}x${Math.round(dimensions.height * dimensions.scale)}`,
    ...(locale?.timeZone ? { timezone: locale.timeZone } : {}),
    ...(locale?.locale ? { locale: locale.locale } : {}),
    connection_state: health.status,
    ...(symbol ? { symbol, timeframe: preferences.chartTimeframe } : {}),
    ...(quote?.lastReceivedAt ? { quote_age_ms: Math.max(0, Math.round(Date.now() - quote.lastReceivedAt)) } : {}),
  });
}

// Re-export draft persistence helpers and store one-shot diagnostic context captured before opening the form.
export { readBugReportDraft, saveBugReportDraft, clearBugReportDraft } from './bugReportDraftState';
let pendingContext: BugReportContext | undefined;

// Snapshots diagnostic context right as the user taps "Report a Bug" or shakes the phone.
export function primeBugReportContext(pathname: string) { pendingContext = captureBugReportContext(pathname); }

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
