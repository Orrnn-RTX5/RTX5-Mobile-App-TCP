// =============================================================================
// FILE: src/ui/components/OtaUpdateModal.tsx
// PURPOSE: Full-screen modal dialog prompting the user to install an available
//   Over-The-Air (OTA) app update or retry a failed update download.
// UI ROLE:
//   - Floats above all screens (`Modal` with `overFullScreen` and translucent
//     dark backdrop) when `visible` is true.
//   - Displays update status ("Update available" or "Update failed"), a live
//     percentage progress bar (`0..100%`) and spinner while downloading or
//     restarting, a primary "Install latest version" / "Retry install" button,
//     and a secondary "Later" deferral button when idle.
//   - Deliberately uses React Native's built-in `Pressable` rather than
//     `FastPressable` so the install CTA remains tappable even if app-level
//     gesture lifecycle state is unhealthy.
// =============================================================================

// Import React hooks for memoized styles, presentation watchdog state, and refs.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

// Import active theme hook and color palette type.
import { useTheme, type ThemeColors } from '../theme/useTheme';

// Import i18n translation hook for localized modal strings.
import { useTranslation } from '../../i18n/useTranslation';

// Import core React Native primitives (`Modal`, `Pressable`, `ActivityIndicator`, layout and text views).
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

// Import safe-area provider, view, and synchronous boot metrics so frame 1 inside the Modal window never flashes or jumps insets.
import { SafeAreaProvider, SafeAreaView, initialWindowMetrics } from 'react-native-safe-area-context';

// Import the controller state/callbacks contract from the OTA update manager.
import type { OtaUpdatePromptController } from '../../utils/otaUpdates';
import { MODAL_SUPPORTED_ORIENTATIONS } from '../overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';

// On iOS, UIKit silently drops a `<Modal>` presentation if another native modal (e.g. GuestFlowHost) is already presented.
// If `onShow` has not fired within 800ms, remount the modal up to 8 times every 2.5s until it presents cleanly.
const OTA_MODAL_SHOW_WATCHDOG_MS = 800;
const OTA_MODAL_RETRY_INTERVAL_MS = 2500;
const OTA_MODAL_MAX_RETRIES = 8;

// Props for `OtaUpdateModal` match the `OtaUpdatePromptController` state and action callbacks.
type OtaUpdateModalProps = OtaUpdatePromptController;

/**
 * OTA install prompt with safe deferral before installation. Uses RN Pressable (not FastPressable) so install
 * remains tappable even when the trading tree is unhealthy or gesture systems
 * are wedged after a crash recovery.
 */
export function OtaUpdateModal(props: OtaUpdateModalProps) {
  // Zero-cost Frame-0 fast-path: skip theme/translation hooks, StyleSheet
  // allocation, and modal watchdog effects entirely while hidden.
  if (!props.visible) {
    return null;
  }

  return <OtaUpdateModalContent {...props} />;
}

function OtaUpdateModalContent({
  // Whether the OTA update prompt modal should be displayed on screen.
  visible,

  // Current stage of the OTA update lifecycle (`'available' | 'downloading' | 'restarting' | 'error'`).
  status,

  // Download/install completion percentage (`0` to `100`).
  progressPercent,

  // Optional error message string when `status === 'error'`.
  errorMessage,

  // Callback to start downloading and installing the OTA update.
  onInstall,

  // Callback to retry downloading after an error.
  onRetry,

  // Callback to dismiss/defer the prompt ("Later").
  onDismiss,

  // Callback notifying the OTA controller when native `<Modal>` presentation actually succeeds.
  onModalShown,

  // Monotonic foreground retry counter from the OTA controller when a prior presentation was dropped.
  presentationRetryKey = 0,
}: OtaUpdateModalProps) {
  // Subscribe to theme updates only while the modal is visible on screen.
  const T = useTheme({ active: visible });

  // Access the localization translator function `t`.
  const { t } = useTranslation();

  // Rebuild the modal stylesheet only when the active theme palette changes.
  const styles = useMemo(() => makeStyles(T), [T]);

  // Tracks whether native `<Modal>` fired `onShow` during the current visible lifecycle.
  const hasShownRef = useRef(false);

  // Bounded remount counter used on iOS to recover from competing `<Modal>` presentation drops.
  const [modalRetryAttempt, setModalRetryAttempt] = useState(0);

  // Reset the local retry counter when the controller triggers a fresh foreground presentation retry.
  useEffect(() => {
    if (visible && !hasShownRef.current) {
      setModalRetryAttempt(0);
    }
  }, [presentationRetryKey, visible]);

  // Watchdog: if `visible` is true on iOS and `onShow` never fired (e.g. GuestFlowHost modal was open),
  // remount `<Modal>` with bounded backoff so the update prompt is never permanently wedged invisible.
  useEffect(() => {
    if (!visible) {
      hasShownRef.current = false;
      setModalRetryAttempt(0);
      return;
    }

    if (Platform.OS !== 'ios' || hasShownRef.current || modalRetryAttempt >= OTA_MODAL_MAX_RETRIES) {
      return;
    }

    const delay = modalRetryAttempt === 0 ? OTA_MODAL_SHOW_WATCHDOG_MS : OTA_MODAL_RETRY_INTERVAL_MS;
    const timer = setTimeout(() => {
      if (!hasShownRef.current) {
        setModalRetryAttempt((attempt) => attempt + 1);
      }
    }, delay);

    return () => clearTimeout(timer);
  }, [visible, modalRetryAttempt, presentationRetryKey]);

  // Mark the modal as presented once UIKit/Android fires `onShow`.
  const handleModalShow = useCallback(() => {
    hasShownRef.current = true;
    onModalShown?.();
  }, [onModalShown]);

  // True while the update bundle is actively downloading or restarting the app (disables dismissal and buttons).
  const isInstalling = status === 'downloading' || status === 'restarting';

  // Show the progress bar and spinner section whenever installation is in progress.
  const showProgress = isInstalling;

  // Choose the primary CTA button label based on whether the previous attempt failed.
  const buttonText = t(status === 'error' ? 'Retry install' : 'Install latest version');

  // Bind the primary CTA button to `onRetry` on error or `onInstall` otherwise.
  const handlePress = status === 'error' ? onRetry : onInstall;

  // Short-circuit and render nothing when the OTA prompt is hidden.
  if (!visible) {
    return null;
  }

  // Render the hardware-accelerated full-screen modal overlay containing the update card.
  return (
    <Modal
      // Remount key recovers cleanly if iOS UIKit dropped presentation due to a competing modal.
      key={`ota-modal-${presentationRetryKey}-${modalRetryAttempt}`}

      // Control native modal visibility.
      visible={visible}

      // Notify watchdog and controller once the native modal is visibly presented.
      onShow={handleModalShow}

      // Render over a translucent dark backdrop so the underlying screen is dimmed.
      transparent

      // Allow Android hardware back button to dismiss the modal only when an install is not actively running.
      onRequestClose={() => { if (!isInstalling) onDismiss(); }}

      // Use instant presentation on iOS to avoid UIKit animated cross-dissolve Modal races
      // (especially with the presentation retry watchdog); keep smooth fade on Android.
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}

      // Extend the dimmed backdrop behind the Android status bar.
      statusBarTranslucent

      // Keep the underlying view hierarchy mounted beneath the full-screen modal on iOS.
      presentationStyle="overFullScreen"

      // Allow iPhone & iPad portrait and landscape rotation while the update prompt is displayed.
      supportedOrientations={MODAL_SUPPORTED_ORIENTATIONS}

      // Keep above any crashed error UI / absolute overlays.
      hardwareAccelerated
    >
      {/* Provide safe-area metrics immediately from frame 1 inside the isolated Modal window */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      {/* Dimmed full-screen backdrop respecting safe-area insets */}
      <SafeAreaView style={styles.backdrop}>
        {/* Scrollable wrapper so the dialog card remains accessible on small screens or large font scales */}
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
        {/* Centered modal card panel with accessibility modal semantics */}
        <View style={styles.panel} accessibilityViewIsModal importantForAccessibility="yes">
          {/* Modal headline: "Update available" or "Update failed" */}
          <Text style={styles.title}>
            {t(status === 'error' ? 'Update failed' : 'Update available')}
          </Text>

          {/* Descriptive body copy or specific error explanation */}
          <Text style={styles.message}>
            {status === 'error'
              ? t(errorMessage ?? 'Please check your internet connection and try again.')
              : t('Install the latest version to get the newest app update.')}
          </Text>

          {/* Live download/restart progress bar and spinner shown while `isInstalling` is true */}
          {showProgress ? (
            <View style={styles.progressSection}>
              {/* Row showing current phase label on the left and numeric percentage on the right */}
              <View style={styles.progressHeader}>
                <Text style={styles.progressLabel}>
                  {t(status === 'restarting' ? 'Finishing update' : 'Installing update')}
                </Text>
                <Text style={styles.progressValue}>{progressPercent}%</Text>
              </View>

              {/* Horizontal progress bar track and accent-colored fill bar */}
              <View style={styles.progressTrack} accessible accessibilityRole="progressbar" accessibilityLabel={t('Installing update')} accessibilityValue={{ min: 0, max: 100, now: progressPercent }}>
                <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
              </View>

              {/* Indeterminate activity spinner below the progress bar */}
              <ActivityIndicator color={T.accent} />
            </View>
          ) : null}

          {/* Primary action button ("Install latest version" / "Retry install" / "Installing...") */}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isInstalling, busy: isInstalling }}
            disabled={isInstalling}
            onPress={handlePress}
            hitSlop={16}

            // Large min hit target — users reported the install control was untappable.
            style={({ pressed }) => [
              styles.button,
              isInstalling ? styles.buttonDisabled : null,
              pressed && !isInstalling ? styles.buttonPressed : null,
            ]}
          >
            <Text style={styles.buttonText}>
              {isInstalling ? t('Installing...') : buttonText}
            </Text>
          </Pressable>

          {/* Secondary "Later" dismissal button, hidden once download/installation has started */}
          {!isInstalling ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('Later')} onPress={onDismiss} style={styles.laterButton}>
              <Text style={styles.laterText}>{t('Later')}</Text>
            </Pressable>
          ) : null}
        </View>
        </ScrollView>
      </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

// Theme-aware stylesheet generator for the OTA update modal.
const makeStyles = (T: ThemeColors) => StyleSheet.create({
  // Full-screen 78%-opaque black backdrop dimming the app behind the dialog.
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
  },

  // Flex-fill scroll container.
  scroll: { flex: 1, minHeight: 0 },

  // Center the dialog panel vertically and horizontally with 16px outer margin.
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },

  // Dialog card surface (max 360px wide, elevated glass surface with subtle border).
  panel: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: T.border,
    padding: 20,
    backgroundColor: T.glass2,
    elevation: 24,
    zIndex: 100000,
  },

  // Bold 20px modal title text.
  title: {
    color: T.text,
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // Secondary 14px body message below the title.
  message: {
    marginTop: 10,
    color: T.textSub,
    fontSize: FONT_SIZE.base,
    lineHeight: 20,
  },

  // Vertical stack containing the progress header, progress bar track, and spinner.
  progressSection: {
    gap: 12,
    marginTop: 20,
  },

  // Space-between row for the progress phase label and numeric percentage.
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  // Left-side status text ("Installing update" / "Finishing update").
  progressLabel: {
    flexShrink: 1,
    color: T.text,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  // Right-side accent-colored percentage readout (`0%`..`100%`).
  progressValue: {
    color: T.accent,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  // 8px-tall rounded pill track for the download progress bar.
  progressTrack: {
    height: 8,
    overflow: 'hidden',
    borderRadius: 999,
    backgroundColor: T.glass3,
  },

  // Accent-colored fill bar whose width scales from `0%` to `100%`.
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: T.accent,
  },

  // Primary CTA button (min 52px height, accent background).
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    marginTop: 22,
    borderRadius: 8,
    backgroundColor: T.accent,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },

  // Pressed state style for the primary CTA button.
  buttonPressed: {
    backgroundColor: T.accent,
  },

  // Dimmed opacity while the install is in progress.
  buttonDisabled: {
    opacity: 0.72,
  },

  // Secondary "Later" dismissal button below the primary button.
  laterButton: { minHeight: 48, marginTop: 8, alignItems: 'center', justifyContent: 'center' },

  // Muted text style for the "Later" button.
  laterText: { color: T.textSub, fontSize: FONT_SIZE.lg },

  // Bold white label inside the primary CTA button.
  buttonText: {
    textAlign: 'center',
    color: '#ffffff',
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});
