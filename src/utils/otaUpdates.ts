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
 *   4. If the user dismisses the modal (`onDismiss`), defers further prompts
 *      until the next foreground transition.
 * ============================================================================
 */

// Import standard React hooks for state, memoized callbacks, refs, and effects.
import { useCallback, useEffect, useRef, useState } from 'react';

// Import AppState and Platform from React Native to check foreground state and non-web platform.
import { AppState, Platform } from 'react-native';

// Import Expo Updates SDK for checking, downloading, and reloading OTA updates.
import * as Updates from 'expo-updates';

// Import the reload coordinator that prevents concurrent `Updates.reloadAsync()` calls.
import { createOtaReloadCoordinator } from './otaReload';

// Import the human-readable app display version string shown in diagnostics and UI.
import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';

// Import startup diagnostic logger and error serializer.
import { logStartupDiagnostic, serializeStartupError } from './startupDiagnostics';

// Wait 1.5s after launch before running the initial OTA update check so startup stays fast.
const OTA_CHECK_DELAY_MS = 1500;

// Retry interval (1s) when waiting for `AppState.currentState === 'active'` at launch.
const OTA_ACTIVE_RETRY_MS = 1000;

// Maximum number of 1s retries waiting for the app to become active on launch.
const OTA_ACTIVE_RETRY_LIMIT = 10;

// Number of network attempts when checking or downloading an update before surfacing an error.
const OTA_NETWORK_RETRY_LIMIT = 3;

// Base backoff delay (2s * attempt) between transient network retries.
const OTA_NETWORK_RETRY_DELAY_MS = 2000;

// Allowlisted EAS update channels where OTA updates are enabled.
const EAS_UPDATE_CHANNELS = new Set(['preview', 'staging', 'production', 'yoforex-rtx5']);

// Environment flag to explicitly disable OTA update checks.
const DISABLE_OTA_UPDATES = process.env.EXPO_PUBLIC_DISABLE_OTA_UPDATES === 'true';

// Simple Promise-based sleep helper for retry backoff delays.
const delayMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Resolves the active update channel from `Updates.channel` or `EXPO_PUBLIC_APP_ENV`.
const getActiveUpdateChannel = () => Updates.channel ?? process.env.EXPO_PUBLIC_APP_ENV ?? null;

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

  // Tracks whether the user dismissed the prompt during the current foreground session.
  const deferredRef = useRef(false);

  // Lazily create the reload coordinator wrapping `Updates.reloadAsync()`.
  const reloadRef = useRef<ReturnType<typeof createOtaReloadCoordinator> | null>(null);
  if (!reloadRef.current) reloadRef.current = createOtaReloadCoordinator(() => Updates.reloadAsync());

  // Current status of the OTA update flow ('idle' | 'available' | 'downloading' | 'restarting' | 'error').
  const [status, setStatus] = useState<OtaUpdateStatus>('idle');

  // Whether `<OtaUpdateModal />` is currently visible on screen.
  const [visible, setVisible] = useState(false);

  // User-facing error string when a download fails, or null when healthy.
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Convert the 0..1 native download progress into a 0..100 percentage for the UI progress bar.
  const nativeProgress = updateState.downloadProgress ?? 0;
  const progressPercent =
    status === 'restarting' || updateState.isUpdatePending
      ? 100
      : status === 'downloading'
        ? Math.max(1, Math.min(99, Math.round(nativeProgress * 100)))
        : 0;

  // Checks EAS for an available OTA update with bounded retries.
  const checkForAvailableUpdate = useCallback(async (reason: 'launch' | 'foreground' | 'retry') => {
    // Skip if OTA is disabled, user dismissed the prompt, or a check/install is already running.
    if (!canCheckForUpdates || deferredRef.current || isCheckingRef.current || isInstallingRef.current) {
      return;
    }

    isCheckingRef.current = true;
    logStartupDiagnostic('updates.check.started', { reason });
    try {
      let lastError: unknown = null;

      // Attempt `Updates.checkForUpdateAsync()` up to `OTA_NETWORK_RETRY_LIMIT` times.
      for (let attempt = 1; attempt <= OTA_NETWORK_RETRY_LIMIT; attempt += 1) {
        try {
          const checkResult = await Updates.checkForUpdateAsync();
          const manifestId = getUpdateManifestId(checkResult);
          logStartupDiagnostic('updates.check.finished', {
            reason,
            attempt,
            isAvailable: checkResult.isAvailable,
            isRollBackToEmbedded: checkResult.isRollBackToEmbedded,
            manifest: manifestId,
          });

          if (!isMountedRef.current) return;

          // If a new bundle or rollback is available, open the update modal in 'available' state.
          if (checkResult.isAvailable || checkResult.isRollBackToEmbedded) {
            setErrorMessage(null);
            setStatus('available');
            setVisible(true);
          }

          return;
        } catch (error) {
          lastError = error;

          // Wait with linear backoff before retrying if attempts remain.
          if (attempt < OTA_NETWORK_RETRY_LIMIT && isMountedRef.current) {
            await delayMs(OTA_NETWORK_RETRY_DELAY_MS * attempt);
          }
        }
      }

      if (lastError) {
        throw lastError;
      }
    } catch (error) {
      // Expected when offline: informational, not a console.error.
      logStartupDiagnostic('updates.check.failed', { reason, error: serializeStartupError(error) });
    } finally {
      isCheckingRef.current = false;
    }
  }, [canCheckForUpdates]);

  // Downloads and applies the latest OTA update when the user taps Install or Retry in the modal.
  const installLatestUpdate = useCallback(async () => {
    if (!canCheckForUpdates || isInstallingRef.current) {
      return;
    }

    isInstallingRef.current = true;
    setVisible(true);
    setStatus('downloading');
    setErrorMessage(null);
    logStartupDiagnostic('updates.fetch.started', {
      targetVersion: APP_DISPLAY_VERSION,
    });

    try {
      // If the update was already downloaded in the background, reload immediately.
      if (updateState.isUpdatePending) {
        logStartupDiagnostic('updates.reload.pending', {
          targetVersion: APP_DISPLAY_VERSION,
        });

        setStatus('restarting');
        await reloadRef.current!();

        return;
      }

      // Otherwise fetch the update bundle with up to `OTA_NETWORK_RETRY_LIMIT` attempts.
      let fetchResult: Awaited<ReturnType<typeof Updates.fetchUpdateAsync>> | null = null;
      let lastFetchError: unknown = null;
      for (let attempt = 1; attempt <= OTA_NETWORK_RETRY_LIMIT; attempt += 1) {
        try {
          fetchResult = await Updates.fetchUpdateAsync();
          lastFetchError = null;
          break;
        } catch (error) {
          lastFetchError = error;
          if (attempt < OTA_NETWORK_RETRY_LIMIT && isMountedRef.current) {
            await delayMs(OTA_NETWORK_RETRY_DELAY_MS * attempt);
          }
        }
      }

      if (lastFetchError || !fetchResult) {
        throw lastFetchError ?? new Error('Failed to download update');
      }

      logStartupDiagnostic('updates.fetch.finished', {
        isNew: fetchResult.isNew,
        isRollBackToEmbedded: fetchResult.isRollBackToEmbedded,
        manifest: fetchResult.manifest?.id ?? null,
      });

      if (!isMountedRef.current) return;

      // If a new bundle or rollback was downloaded, transition to 'restarting' and reload the app.
      if (fetchResult.isNew || fetchResult.isRollBackToEmbedded || updateState.isUpdatePending) {
        setStatus('restarting');
        await reloadRef.current!();
        return;
      }

      // If `fetchUpdateAsync` resolved without a new bundle, show a retryable error in the modal.
      isInstallingRef.current = false;
      setStatus('error');
      setErrorMessage('The update was not downloaded. Please try again.');
    } catch (error) {
      // Expected when offline; the prompt shows the failure to the user.
      logStartupDiagnostic('updates.fetch.failed', { error: serializeStartupError(error) });
      if (!isMountedRef.current) return;
      isInstallingRef.current = false;
      setStatus('error');
      setErrorMessage(getErrorMessage(error));
    }
  }, [canCheckForUpdates, updateState.isUpdatePending]);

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

    const runLaunchCheck = () => {
      if (AppState.currentState !== 'active') {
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

      void checkForAvailableUpdate('launch');
    };

    timeout = setTimeout(runLaunchCheck, OTA_CHECK_DELAY_MS);

    return () => {
      if (timeout) {
        clearTimeout(timeout);
      }
    };
  }, [canCheckForUpdates, checkForAvailableUpdate]);

  // Re-check for OTA updates whenever the app returns to the `'active'` foreground state.
  useEffect(() => {
    if (!canCheckForUpdates) return;

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !visible) {
        deferredRef.current = false;
        void checkForAvailableUpdate('foreground');
      }
    });

    return () => subscription.remove();
  }, [canCheckForUpdates, checkForAvailableUpdate, visible]);

  // Surface the modal if `expo-updates` native state reports an update is available or pending.
  useEffect(() => {
    if (
      (updateState.isUpdateAvailable || updateState.isUpdatePending) &&
      !isInstallingRef.current && !deferredRef.current
    ) {
      setStatus('available');
      setVisible(true);
    }
  }, [updateState.isUpdateAvailable, updateState.isUpdatePending]);

  // Track mounted lifecycle so async network retries bail out cleanly on unmount.
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  // Allows the user to dismiss the update prompt until the next foreground session (unless installing).
  const dismissUpdate = useCallback(() => {
    if (isInstallingRef.current) return;
    deferredRef.current = true;
    setVisible(false);
  }, []);

  // Return the UI state and action callbacks for `<OtaUpdateModal />`.
  return {
    visible,
    targetVersion: APP_DISPLAY_VERSION,
    status,
    progressPercent,
    errorMessage,
    onInstall: installLatestUpdate,
    onRetry: installLatestUpdate,
    onDismiss: dismissUpdate,
  };
}
