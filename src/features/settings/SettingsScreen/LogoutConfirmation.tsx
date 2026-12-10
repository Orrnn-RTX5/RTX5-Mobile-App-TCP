// =============================================================================
// FILE: src/features/settings/SettingsScreen/LogoutConfirmation.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Shows the "Logout" confirmation popup when a user taps Logout in Settings,
// asking them to confirm before clearing their session and returning to sign-in.
//
// HOW IT WORKS:
// - Uses getLogoutDialogLayout to size the dialog cleanly inside device safe
//   areas and automatically stacks Cancel / Logout buttons vertically on narrow
//   screens or large system font scales.
// - On iOS, waits for UIKit's `onDismiss` callback before invoking `onConfirm`
//   so the Logout modal finishes closing before the Login modal opens.
// =============================================================================

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import type { ThemeColors } from '../../../ui/theme/glass';
import { getLogoutDialogLayout } from './logoutDialogLayout';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';

// Public logout confirmation popup wrapper that computes safe-area dialog bounds when visible.
export function LogoutConfirmation({ visible, T, isDark, onCancel, onConfirm }: {
  visible: boolean;
  T: ThemeColors;
  isDark?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const resolvedIsDark =
    typeof isDark === 'boolean'
      ? isDark
      : T.bg !== '#F2F4F8' && T.bg !== '#F2F2F7' && T.glass2 !== '#FFFFFF';
  const wasVisibleRef = useRef(false);
  const mountedRef = useRef(true);
  const onCancelRef = useRef(onCancel);
  const onConfirmRef = useRef(onConfirm);
  const translateRef = useRef(t);
  const isDarkRef = useRef(resolvedIsDark);
  onCancelRef.current = onCancel;
  onConfirmRef.current = onConfirm;
  translateRef.current = t;
  isDarkRef.current = resolvedIsDark;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;
    wasVisibleRef.current = true;

    let settled = false;
    const handleNativeCancel = () => {
      if (settled || !mountedRef.current) return;
      settled = true;
      onCancelRef.current();
    };
    const handleNativeConfirm = () => {
      if (settled || !mountedRef.current) return;
      settled = true;
      onConfirmRef.current();
    };

    const translate = translateRef.current;
    Alert.alert(
      translate('Logout'),
      translate('Are you sure you want to logout? You will need to sign in again.'),
      [
        { text: translate('Cancel'), style: 'cancel', onPress: handleNativeCancel },
        { text: translate('Logout'), style: 'destructive', onPress: handleNativeConfirm },
      ],
      {
        cancelable: true,
        onDismiss: handleNativeCancel,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, visible]);

  if (!visible || isNativeAlertPlatform) return null;

  return <PresentedLogoutConfirmation
    layout={getLogoutDialogLayout(width, height, fontScale, insets)}
    T={T} isDark={isDark} onCancel={onCancel} onConfirm={onConfirm}
  />;
}

// Inner dialog instance sized reactively to the live viewport layout.
function PresentedLogoutConfirmation({ layout, T, isDark, onCancel, onConfirm }: {
  layout: ReturnType<typeof getLogoutDialogLayout>;
  T: ThemeColors;
  isDark?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  // Prefer an explicit `isDark` prop, and fall back safely to light-palette tokens
  // (`GLight.bg` = `#F2F4F8`, `GLight.glass2` = `#FFFFFF`) so light theme never
  // mis-detects as dark on either Android or iOS.
  const resolvedIsDark =
    typeof isDark === 'boolean'
      ? isDark
      : T.bg !== '#F2F4F8' && T.bg !== '#F2F2F7' && T.glass2 !== '#FFFFFF';

  // Follow live viewport, safe-area, and Dynamic Type changes across rotation,
  // iPad Split View, Slide Over, and Stage Manager without remounting the modal.
  const frame = layout;
  const [nativeVisible, setNativeVisible] = useState(true);
  const confirmPhase = useRef<'open' | 'dismissing' | 'complete'>('open');
  const dismissFallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);

  const clearDismissFallback = () => {
    if (dismissFallbackTimer.current !== null) {
      clearTimeout(dismissFallbackTimer.current);
      dismissFallbackTimer.current = null;
    }
  };

  // Track mount status synchronously so delayed native dismissal callbacks never fire after unmount.
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearDismissFallback();
    };
  }, []);

  // Confirms logout once: on iOS hides this overlay first so UIKit finishes dismissing before Login opens.
  const handleConfirm = () => {
    if (!mounted.current || confirmPhase.current !== 'open') return;
    if (Platform.OS === 'ios') {
      // Login presents another native overlay. Keep this component mounted until
      // UIKit acknowledges its dismissal, with a bounded fallback in case iOS
      // Fabric skips `onDismiss` for `animationType="none"`.
      confirmPhase.current = 'dismissing';
      setNativeVisible(false);
      clearDismissFallback();
      dismissFallbackTimer.current = setTimeout(() => {
        dismissFallbackTimer.current = null;
        if (!mounted.current || confirmPhase.current !== 'dismissing') return;
        confirmPhase.current = 'complete';
        onConfirm();
      }, 250);
      return;
    }

    confirmPhase.current = 'complete';
    onConfirm();
  };

  // Fires on iOS once UIKit finishes closing this overlay, completing the deferred logout handoff.
  const handleDismiss = () => {
    clearDismissFallback();
    if (!mounted.current || confirmPhase.current !== 'dismissing') return;
    confirmPhase.current = 'complete';
    onConfirm();
  };

  // Dismisses the confirmation popup without signing the user out.
  const handleCancel = () => {
    clearDismissFallback();
    if (!mounted.current || confirmPhase.current === 'complete') return;
    confirmPhase.current = 'complete';
    onCancel();
  };

  return (
    <Modal {...OVERLAY_MODAL_PROPS} visible={nativeVisible} transparent animationType="none" onRequestClose={handleCancel} onDismiss={handleDismiss}>
      <View style={[styles.overlay, {
        paddingTop: frame.paddingTop,
        paddingBottom: frame.paddingBottom,
        paddingLeft: frame.paddingLeft,
        paddingRight: frame.paddingRight,
      }]}>
        {/* Dimmed backdrop press cancels logout */}
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={handleCancel}
          accessible={false}
          importantForAccessibility="no"
        />

        {/* Centered confirmation card sized to fit inside safe areas and large font scales */}
        <View
          testID="logout-confirmation-dialog"
          accessibilityViewIsModal
          onAccessibilityEscape={handleCancel}
          style={[
            styles.dialog,
            {
              width: frame.width,
              maxHeight: frame.maxHeight,
              backgroundColor: T.glass2,
              borderColor: resolvedIsDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)',
            },
          ]}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[styles.content, {
              paddingHorizontal: frame.contentPaddingHorizontal,
              paddingVertical: frame.contentPaddingVertical,
            }]}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            showsVerticalScrollIndicator={false}
            bounces={false}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
          >
            {/* Dialog heading, warning message, hairline divider, and Cancel / Logout buttons */}
            <View style={styles.headerRow}>
              <Ionicons name="log-out-outline" size={23} color={T.trading.loss} accessible={false} />
              <Text accessibilityRole="header" style={[styles.title, { color: T.text }]}>{t('Logout')}</Text>
            </View>
            <Text style={[styles.message, { color: T.textSub }]}>
              {t('Are you sure you want to logout? You will need to sign in again.')}
            </Text>
            <View
              accessible={false}
              style={[
                styles.divider,
                { backgroundColor: resolvedIsDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)' },
              ]}
            />
            <View style={[styles.actions, frame.stackActions && styles.actionsStacked]}>
              <FastPressable
                onPress={handleCancel}
                accessibilityRole="button"
                testID="logout-confirmation-cancel"
                latencyLabel="settings.logout.cancel"
                style={({ pressed }) => [
                  styles.button,
                  !frame.stackActions && styles.buttonInline,
                  {
                    borderColor: resolvedIsDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)',
                    backgroundColor: pressed
                      ? (resolvedIsDark ? T.inputBg : '#E2E8F0')
                      : (resolvedIsDark ? '#2A2A2D' : '#F1F5F9'),
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.buttonText, { color: T.text }]}>{t('Cancel')}</Text>
              </FastPressable>
              <FastPressable
                onPress={handleConfirm}
                accessibilityRole="button"
                testID="logout-confirmation-confirm"
                latencyLabel="settings.logout.confirm"
                style={({ pressed }) => [
                  styles.button,
                  !frame.stackActions && styles.buttonInline,
                  {
                    borderColor: T.trading.sell.primary,
                    backgroundColor: pressed ? T.trading.sell.active : T.trading.sell.primary,
                  },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.buttonText, styles.confirmButtonText, { color: '#FFFFFF' }]}>{t('Logout')}</Text>
              </FastPressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// Overlay backdrop, card container, typography, and stacked/inline button styles.
const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'center', alignItems: 'center' },
  dialog: {
    flexGrow: 0, flexShrink: 0, borderRadius: 22, borderWidth: 1, overflow: 'hidden',
    shadowColor: '#000000', shadowOffset: { width: 0, height: 16 },
    shadowOpacity: 0.36, shadowRadius: 28, elevation: 16,
  },

  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { alignItems: 'center' },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },

  title: { minWidth: 0, fontSize: FONT_SIZE.heading, fontWeight: FONT_WEIGHT.uiSemibold, letterSpacing: -0.3 },
  message: { alignSelf: 'stretch', marginTop: 12, paddingHorizontal: 4, fontSize: FONT_SIZE.base, lineHeight: 21, textAlign: 'center' },
  divider: { alignSelf: 'stretch', height: 1, marginTop: 18, marginBottom: 16 },
  actions: { alignSelf: 'stretch', flexDirection: 'row', gap: 12 },
  actionsStacked: { flexDirection: 'column' },
  button: { minHeight: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  buttonInline: { flex: 1, minWidth: 0 },
  buttonText: { maxWidth: '100%', fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold, textAlign: 'center' },
  confirmButtonText: { fontWeight: FONT_WEIGHT.semibold },
  pressed: { transform: [{ scale: 0.98 }] },
});
