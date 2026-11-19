import { useLayoutEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Dimensions, Modal, Platform, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import type { ThemeColors } from '../../../ui/theme/glass';
import { getLogoutDialogLayout } from './logoutDialogLayout';

export function LogoutConfirmation({ visible, T, onCancel, onConfirm }: {
  visible: boolean;
  T: ThemeColors;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  const screen = Dimensions.get('screen');

  return <PresentedLogoutConfirmation
    key={`${screen.width}:${screen.height}:${fontScale}`}
    layout={getLogoutDialogLayout(width, height, fontScale, insets)}
    T={T} onCancel={onCancel} onConfirm={onConfirm}
  />;
}

function PresentedLogoutConfirmation({ layout, T, onCancel, onConfirm }: {
  layout: ReturnType<typeof getLogoutDialogLayout>;
  T: ThemeColors;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const isDark = T.bg !== '#F2F2F7';

  // Keep this opening's viewport bounds through native window/inset changes.
  // Rotation or font-scale changes remount with fresh bounds.
  const [frame] = useState(layout);
  const [nativeVisible, setNativeVisible] = useState(true);
  const confirmPhase = useRef<'open' | 'dismissing' | 'complete'>('open');
  const mounted = useRef(true);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const handleConfirm = () => {
    if (!mounted.current || confirmPhase.current !== 'open') return;
    if (Platform.OS === 'ios') {
      // Login presents another native Modal. Keep this component mounted until
      // UIKit acknowledges its dismissal, then let the session guard log out.
      confirmPhase.current = 'dismissing';
      setNativeVisible(false);
      return;
    }

    confirmPhase.current = 'complete';
    onConfirm();
  };

  const handleDismiss = () => {
    if (!mounted.current || confirmPhase.current !== 'dismissing') return;
    confirmPhase.current = 'complete';
    onConfirm();
  };

  const handleCancel = () => {
    if (!mounted.current || confirmPhase.current === 'complete') return;
    confirmPhase.current = 'complete';
    onCancel();
  };

  return (
    <Modal {...OVERLAY_MODAL_PROPS} visible={nativeVisible} transparent animationType="none" onRequestClose={handleCancel} onDismiss={handleDismiss}>
      <View style={[styles.overlay, {
        width: frame.viewportWidth,
        height: frame.viewportHeight,
        paddingTop: frame.paddingTop,
        paddingBottom: frame.paddingBottom,
        paddingLeft: frame.paddingLeft,
        paddingRight: frame.paddingRight,
      }]}>
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={handleCancel}
          accessible={false}
          importantForAccessibility="no"
        />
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
              borderColor: isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.09)',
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
                { backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)' },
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
                    borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.10)',
                    backgroundColor: pressed
                      ? T.inputBg
                      : (isDark ? '#2A2A2D' : '#F1F5F9'),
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

const styles = StyleSheet.create({
  overlay: { backgroundColor: 'rgba(0,0,0,0.68)', justifyContent: 'center', alignItems: 'center' },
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

  title: { minWidth: 0, fontSize: 21, fontWeight: '700', letterSpacing: -0.3 },
  message: { alignSelf: 'stretch', marginTop: 12, paddingHorizontal: 4, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  divider: { alignSelf: 'stretch', height: 1, marginTop: 18, marginBottom: 16 },
  actions: { alignSelf: 'stretch', flexDirection: 'row', gap: 12 },
  actionsStacked: { flexDirection: 'column' },
  button: { minHeight: 48, borderRadius: 12, borderWidth: 1, paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  buttonInline: { flex: 1, minWidth: 0 },
  buttonText: { maxWidth: '100%', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  confirmButtonText: { fontWeight: '700' },
  pressed: { transform: [{ scale: 0.98 }] },
});
