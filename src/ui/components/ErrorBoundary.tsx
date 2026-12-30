// =============================================================================
// FILE: src/ui/components/ErrorBoundary.tsx
// PURPOSE: Top-level React Error Boundary that catches unhandled render or
//   lifecycle exceptions anywhere in the trading UI tree.
// UI ROLE:
//   - Prevents a full native crash by replacing the crashed subtree with a dark
//     recovery screen ("Something went wrong — Your positions are safe on the
//     server").
//   - Logs the crash to startup diagnostics and Sentry (`captureErrorBoundaryException`).
//   - Provides two self-healing user actions:
//       1. "Install latest update" — checks, downloads, and reloads into the
//          latest Expo OTA bundle directly from the boundary (so users stuck on
//          a bad OTA release can recover even when `OtaUpdateModal` is unmounted).
//       2. "Tap to Reload" — increments `resetKey` to cleanly remount the child
//          React tree from scratch.
// =============================================================================

// Import React class `Component` base and error boundary types (`ErrorInfo`, `ReactNode`).
import React, { Component, ErrorInfo, ReactNode } from 'react';

// Import core React Native UI primitives (stock `Pressable` preserves anti-brick isolation
// so recovery buttons remain tappable even if app-level gesture/lifecycle state crashed).
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text } from 'react-native';

// Import safe-area provider and view so the recovery screen respects notches even if a parent provider crashed.
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

// Import Ionicons for warning, cloud-download, and refresh button icons.
import Ionicons from '@expo/vector-icons/Ionicons';

// Import `expo-updates` to check for, download, and reload into an OTA fix directly from the crash screen.
import * as Updates from 'expo-updates';

// Import startup diagnostic logger to persist crash details locally.
import { logStartupError } from '../../utils/startupDiagnostics';

// Import Sentry error reporter to upload the exception and React component stack trace.
import { captureErrorBoundaryException } from '../../services/sentry';

// Import boot crash recorder so startup ErrorBoundary crashes engage Safe Recovery on next launch.
import { recordOtaBootCrash } from '../../utils/otaCrashRecovery';
import { runSharedOtaCheck, runSharedOtaReload, waitForForegroundBeforeOtaReload } from '../../utils/otaReload';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER } from '../theme/typography';

const ERROR_BOUNDARY_PRESS_RETENTION_OFFSET = { top: 20, bottom: 20, left: 20, right: 20 } as const;
const ERROR_BOUNDARY_ANDROID_RIPPLE = { color: 'rgba(148, 163, 184, 0.2)', foreground: true } as const;
const OTA_QUIESCE_TIMEOUT_MS = Platform.OS === 'android' ? 2600 : 1500;
const OTA_RELOAD_TIMEOUT_MS = 9_000;
const FABRIC_SHADOW_NODE_RECOVERY_COOLDOWN_MS = 10_000;

/**
 * Matches React Native Fabric's transient null-ShadowNode clone error
 * (`RTX5-MOBILE-3B`: `Value state is nullptr, expected a ShadowNode reference`)
 * that can fire once during freeze/unfreeze or Activity transitions; a single
 * clean remount recovers the UI without stranding the user or tripping Safe Recovery.
 */
export const isTransientFabricShadowNodeError = (error: unknown): boolean => {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  return /Value (?:state is nullptr, expected|is not) a ShadowNode reference/i.test(message);
};

// Props accepted by `ErrorBoundary` (wraps the application's child component tree).
interface Props {
  // Descendant React tree protected by this error boundary.
  children?: ReactNode;
}

// Internal state tracked by `ErrorBoundary` during normal operation and crash recovery.
interface State {
  // `true` when a descendant component has thrown an unhandled render/lifecycle error.
  hasError: boolean;

  // The captured `Error` instance, or `null` when healthy.
  error: Error | null;

  // Monotonically increasing key applied to the child Fragment so "Tap to Reload" forces a fresh remount.
  resetKey: number;

  // Current status of the in-boundary OTA update recovery flow.
  installStatus: 'idle' | 'working' | 'error';

  // Human-readable error message displayed if the OTA recovery check/download fails.
  installError: string | null;
}

// Helper that returns `true` only on native production builds where `expo-updates` is enabled.
const canInstallOtaFromBoundary = () =>
  Platform.OS !== 'web' &&
  (typeof __DEV__ === 'undefined' || !__DEV__) &&
  Updates.isEnabled;

// React class component implementing `getDerivedStateFromError` and `componentDidCatch`.
export class ErrorBoundary extends Component<Props, State> {
  // Initialize the boundary in a healthy (`hasError: false`) state.
  public state: State = {
    hasError: false,
    error: null,
    resetKey: 0,
    installStatus: 'idle',
    installError: null,
  };

  // React lifecycle called during render phase when a descendant throws; flips `hasError` to render the fallback UI.
  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error, installStatus: 'idle', installError: null };
  }

  // React lifecycle called during commit phase after a descendant throws; records diagnostics and reports to Sentry.
  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Persist the error and component stack in startup diagnostics storage.
    logStartupError('error-boundary.caught', error, {
      componentStack: errorInfo.componentStack,
    });

    // Forward the exception and React component stack trace to Sentry.
    captureErrorBoundaryException(error, errorInfo);

    // Self-heal once per cooldown window on transient Fabric null-ShadowNode
    // clone exceptions (`RTX5-MOBILE-3B`) without tripping the OTA boot crash
    // watchdog or leaving the trader stranded on a recovery screen.
    if (isTransientFabricShadowNodeError(error)) {
      const nowMs = Date.now();
      if (nowMs - this.lastFabricShadowNodeRecoveryAtMs >= FABRIC_SHADOW_NODE_RECOVERY_COOLDOWN_MS) {
        this.lastFabricShadowNodeRecoveryAtMs = nowMs;
        if (this.fabricShadowNodeRecoveryTimer !== null) {
          clearTimeout(this.fabricShadowNodeRecoveryTimer);
        }
        this.fabricShadowNodeRecoveryTimer = setTimeout(() => {
          this.fabricShadowNodeRecoveryTimer = null;
          if (this.isBoundaryMounted && this.state.hasError) {
            this.handleRestart();
          }
        }, 16);
        return;
      }
    }

    // Record the crash in the OTA boot watchdog so a crashing startup bundle enters Safe Recovery
    // automatically on next tap if the user exits before an update is downloaded.
    void recordOtaBootCrash('error-boundary', error);

    // Probe for a fix in the background so a fixed OTA bundle can be downloaded and
    // applied without waiting for manual taps. On Android, wait a bounded settle
    // first so an actively unwinding native error finishes unwinding before any
    // native update check or reload starts.
    if (Platform.OS === 'android') {
      if (this.autoCheckDelayTimer !== null) {
        clearTimeout(this.autoCheckDelayTimer);
      }
      this.autoCheckDelayTimer = setTimeout(() => {
        this.autoCheckDelayTimer = null;
        this.autoCheckAndApplyOtaFix();
      }, 1200);
    } else {
      this.autoCheckAndApplyOtaFix();
    }
  }

  // Track whether an automatic post-crash OTA check is already running for this error instance.
  private autoCheckInFlight = false;
  private isBoundaryMounted = false;
  // Android-only post-catch settle timer before the automatic OTA check starts.
  private autoCheckDelayTimer: ReturnType<typeof setTimeout> | null = null;
  private fabricShadowNodeRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFabricShadowNodeRecoveryAtMs = 0;

  public componentDidMount() {
    this.isBoundaryMounted = true;
  }

  public componentWillUnmount() {
    this.isBoundaryMounted = false;
    if (this.autoCheckDelayTimer !== null) {
      clearTimeout(this.autoCheckDelayTimer);
      this.autoCheckDelayTimer = null;
    }
    if (this.fabricShadowNodeRecoveryTimer !== null) {
      clearTimeout(this.fabricShadowNodeRecoveryTimer);
      this.fabricShadowNodeRecoveryTimer = null;
    }
  }

  // Shared timeout-protected OTA reload helper used by both automatic post-crash recovery
  // and manual "Install latest update" taps so `Updates.reloadAsync()` can never wedge
  // the boundary indefinitely if native teardown or reload stalls.
  private reloadWithTimeout = async () => {
    let quiesceTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        import('../../utils/otaSessionQuiesce')
          .then(({ prepareForOtaReload }) => prepareForOtaReload(Platform.OS === 'android' ? 2400 : 1400))
          .catch(() => undefined),
        new Promise<void>((resolve) => {
          quiesceTimer = setTimeout(resolve, OTA_QUIESCE_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (quiesceTimer !== null) {
        clearTimeout(quiesceTimer);
      }
    }

    // Never reload while backgrounded: native teardown would race the dying
    // JS runtime. This throws a retryable error when the app stays inactive.
    await waitForForegroundBeforeOtaReload();

    let reloadTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        runSharedOtaReload(() => Updates.reloadAsync()),
        new Promise<void>((_, reject) => {
          reloadTimer = setTimeout(() => reject(new Error('Reload timed out')), OTA_RELOAD_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (reloadTimer !== null) {
        clearTimeout(reloadTimer);
      }
    }
  };

  // Automatically checks XPrem for a newer OTA fix or rollback right after a render crash.
  private autoCheckAndApplyOtaFix = () => {
    if (!canInstallOtaFromBoundary() || this.autoCheckInFlight || this.state.installStatus === 'working') {
      return;
    }
    this.autoCheckInFlight = true;

    void (async () => {
      try {
        if (Updates.latestContext.isUpdatePending) {
          if (this.isBoundaryMounted) {
            this.setState({ installStatus: 'working', installError: null });
          }
          if (!this.isBoundaryMounted) return;
          await this.reloadWithTimeout();
          return;
        }

        const check = await runSharedOtaCheck(() => Updates.checkForUpdateAsync());
        if (check.isAvailable || check.isRollBackToEmbedded) {
          if (this.isBoundaryMounted) {
            this.setState({ installStatus: 'working', installError: null });
          }
          if (!this.isBoundaryMounted) return;
          const fetchResult = await Updates.fetchUpdateAsync();
          if (fetchResult.isNew || fetchResult.isRollBackToEmbedded) {
            if (!this.isBoundaryMounted) return;
            await this.reloadWithTimeout();
            return;
          }
          if (this.isBoundaryMounted) {
            this.setState({ installStatus: 'idle', installError: null });
          }
        }
      } catch {
        void import('../../utils/otaSessionQuiesce')
          .then(({ releaseOtaReloadQuiesce }) => releaseOtaReloadQuiesce())
          .catch(() => undefined);
        // Stay calmly on the ErrorBoundary recovery UI with manual retry buttons ready.
        if (this.isBoundaryMounted && this.state.installStatus === 'working') {
          this.setState({ installStatus: 'idle', installError: null });
        }
      } finally {
        this.autoCheckInFlight = false;
      }
    })();
  };

  // Handler for the "Tap to Reload" button: releases any lingering OTA quiesce gate and remounts children.
  private handleRestart = () => {
    if (this.autoCheckDelayTimer !== null) {
      clearTimeout(this.autoCheckDelayTimer);
      this.autoCheckDelayTimer = null;
    }
    void import('../../utils/otaSessionQuiesce')
      .then(({ releaseOtaReloadQuiesce }) => releaseOtaReloadQuiesce())
      .catch(() => undefined);
    this.setState((state) => ({
      hasError: false,
      error: null,
      resetKey: state.resetKey + 1,
      installStatus: 'idle',
      installError: null,
    }));
  };

  /**
   * Stuck on a crashed OTA build (e.g. 1.1.28): the error UI used to replace the
   * whole tree — including the OTA install modal — so users could not recover.
   * This path fetches + reloads with bounded 9 s timeout protection and safe
   * recovery fallback without needing the modal or a clean remount.
   */
  private handleInstallUpdate = () => {
    // Ignore taps if OTA updates are unavailable in this environment, an install is
    // already running, or an automatic post-crash check is still in flight.
    if (!canInstallOtaFromBoundary() || this.autoCheckInFlight || this.state.installStatus === 'working') {
      return;
    }

    // Show the spinner inside the primary CTA button and clear any previous error message.
    this.setState({ installStatus: 'working', installError: null });

    // Run the async OTA check, download, and timeout-protected app reload sequence.
    void (async () => {
      try {
        // Query the Expo Updates server for a newer bundle or rollback directive.
        const check = await runSharedOtaCheck(() => Updates.checkForUpdateAsync());
        if (check.isAvailable || check.isRollBackToEmbedded) {
          // Download the new OTA bundle or rollback package to local storage.
          const fetchResult = await Updates.fetchUpdateAsync();
          if (fetchResult.isNew || fetchResult.isRollBackToEmbedded) {
            // Quiesce in-flight auth/session writes and reload with 9 s timeout protection.
            await this.reloadWithTimeout();
            return;
          }
        }

        // Already pending from a previous download.
        if (Updates.latestContext.isUpdatePending || !Updates.isEmbeddedLaunch) {
          try {
            // Reload the app to apply a previously fetched update or recover the current launch.
            await this.reloadWithTimeout();
            return;
          } catch {
            void import('../../utils/otaSessionQuiesce')
              .then(({ releaseOtaReloadQuiesce }) => releaseOtaReloadQuiesce())
              .catch(() => undefined);
            // Fall through to the safe recovery fallback prompt below.
          }
        }

        // Inform the user if no newer OTA bundle exists on the update channel.
        if (this.isBoundaryMounted) {
          this.setState({
            installStatus: 'error',
            installError: 'No newer update was found. Try Reload, or reinstall from the store.',
          });
        }
      } catch (error) {
        void import('../../utils/otaSessionQuiesce')
          .then(({ releaseOtaReloadQuiesce }) => releaseOtaReloadQuiesce())
          .catch(() => undefined);
        // Log the OTA failure and surface a clear recovery message on screen.
        logStartupError('error-boundary.ota-install.failed', error);
        const message =
          error instanceof Error && error.message.trim()
            ? error.message
            : 'Could not download the update. Check your connection and try again.';

        if (this.isBoundaryMounted) {
          this.setState({ installStatus: 'error', installError: message });
        }
      }
    })();
  };

  // Render either the full-screen dark recovery UI (when `hasError` is true) or the normal child tree.
  public render() {
    if (this.state.hasError) {
      // Track whether the OTA download/reload flow is currently active to disable buttons and show a spinner.
      const installing = this.state.installStatus === 'working';

      // Determine whether to render the "Install latest update" primary button.
      const showOtaInstall = canInstallOtaFromBoundary();

      return (
        // Wrap in its own SafeAreaProvider in case the error occurred above the app's normal provider.
        <SafeAreaProvider>
        {/* Full-screen dark surface respecting hardware safe areas */}
        <SafeAreaView style={styles.surface}>
        {/* Scrollable centered container so recovery buttons remain reachable on small screens or large font scales */}
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
          {/* Red warning triangle icon at the top of the crash card */}
          <Ionicons name="warning-outline" size={64} color="#F87171" style={styles.icon} />

          {/* Primary crash headline */}
          <Text style={styles.title} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}>
            Something went wrong
          </Text>

          {/* Reassuring subtitle explaining that server-side trading positions are unaffected */}
          <Text style={styles.subtitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
            An unexpected error occurred in the trading UI. Your positions are safe on the server.
          </Text>

          {/* Optional inline error banner if an OTA update check or download failed */}
          {this.state.installError ? (
            <Text style={styles.installError} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}>
              {this.state.installError}
            </Text>
          ) : null}

          {/* Primary CTA (production native builds only): check, download, and reload into the latest OTA update */}
          {showOtaInstall ? (
            <Pressable
              style={({ pressed }) => [
                styles.buttonPrimary,
                installing && styles.buttonDisabled,
                pressed && !installing && styles.buttonPressed,
              ]}
              onPress={this.handleInstallUpdate}
              disabled={installing}
              hitSlop={16}
              pressRetentionOffset={ERROR_BOUNDARY_PRESS_RETENTION_OFFSET}
              android_ripple={!installing ? ERROR_BOUNDARY_ANDROID_RIPPLE : undefined}
              accessibilityRole="button"
              accessibilityState={{ disabled: installing, busy: installing }}
              unstable_pressDelay={0}
            >
              {/* Show an activity spinner while fetching the update, or a cloud-download icon when idle */}
              {installing ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Ionicons name="cloud-download-outline" size={18} color="#FFF" />
              )}

              {/* Button label reflecting current OTA installation progress */}
              <Text style={styles.buttonText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}>
                {installing ? 'Installing update…' : 'Install latest update'}
              </Text>
            </Pressable>
          ) : null}

          {/* Secondary CTA: remount the React tree in-place by incrementing `resetKey` */}
          <Pressable
            style={({ pressed }) => [
              styles.buttonSecondary,
              installing && styles.buttonDisabled,
              pressed && !installing && styles.buttonPressed,
            ]}
            onPress={this.handleRestart}
            hitSlop={16}
            pressRetentionOffset={ERROR_BOUNDARY_PRESS_RETENTION_OFFSET}
            android_ripple={!installing ? ERROR_BOUNDARY_ANDROID_RIPPLE : undefined}
            accessibilityRole="button"
            accessibilityState={{ disabled: installing }}
            unstable_pressDelay={0}
            disabled={installing}
          >
            {/* Refresh icon beside the "Tap to Reload" label */}
            <Ionicons name="refresh" size={18} color="#FFF" />
            <Text style={styles.buttonText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}>
              Tap to Reload
            </Text>
          </Pressable>
        </ScrollView>
        </SafeAreaView>
        </SafeAreaProvider>
      );
    }

    // Normal healthy render path: key the wrapper Fragment by `resetKey` so "Tap to Reload" forces a clean remount.
    return <React.Fragment key={this.state.resetKey}>{this.props.children}</React.Fragment>;
  }
}

// Static dark-themed stylesheet for the crash recovery screen.
const styles = StyleSheet.create({
  // Full-screen dark background container (`#121212`).
  surface: { flex: 1, backgroundColor: '#121212' },

  // Centered scroll content container with generous 24px padding and top z-index priority.
  container: {
    flexGrow: 1,
    backgroundColor: '#121212',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: 99999,
  },

  // Spacing below the 64px red warning icon.
  icon: {
    marginBottom: 16,
  },

  // Bold white headline ("Something went wrong").
  title: {
    color: '#F8FAFC',
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.uiSemibold,
    marginBottom: 8,
    textAlign: 'center',
    letterSpacing: -0.5,
  },

  // Muted slate-grey reassurance text explaining that trading positions remain safe on the server.
  subtitle: {
    color: '#94A3B8',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 22,
  },

  // Soft red error message shown when the OTA update check/download fails.
  installError: {
    color: '#FCA5A5',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 18,
    paddingHorizontal: 8,
  },

  // Sky-blue pill button for the primary "Install latest update" recovery action.
  buttonPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0ea5e9',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 999,
    gap: 8,
    width: '100%',
    maxWidth: 400,
    minHeight: 48,
    marginBottom: 12,
  },

  // Royal-blue pill button for the secondary "Tap to Reload" action.
  buttonSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#3b82f6',
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 999,
    gap: 8,
    width: '100%',
    maxWidth: 400,
    minHeight: 48,
  },

  // Reduced opacity state while an OTA update is actively downloading/installing.
  buttonDisabled: {
    opacity: 0.75,
  },

  // Subtle pressed feedback for stock RN Pressable CTAs.
  buttonPressed: {
    opacity: 0.85,
  },

  // High-contrast bold white button label text.
  buttonText: {
    flexShrink: 1,
    textAlign: 'center',
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 0.5,
  },
});
