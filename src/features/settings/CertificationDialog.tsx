// =============================================================================
// FILE: src/features/settings/CertificationDialog.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays a simple centered modal popup showing the app's "Certification"
// information with a scrollable body and an "OK" button to dismiss it.
// =============================================================================

import { useEffect, useRef } from 'react';
import { Alert, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import { FastPressable } from '../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { useTheme } from '../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Centered overlay dialog showing app certification information with backdrop and OK dismissal.
export function CertificationDialog({ visible, onClose }: {
  visible: boolean;
  onClose: () => void;
}) {
  const T = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const isDark = T.bg !== '#F2F4F8' && T.bg !== '#F2F2F7' && T.glass2 !== '#FFFFFF';
  const wasVisibleRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const translateRef = useRef(t);
  const isDarkRef = useRef(isDark);
  onCloseRef.current = onClose;
  translateRef.current = t;
  isDarkRef.current = isDark;

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!visible) {
      wasVisibleRef.current = false;
      return;
    }
    if (wasVisibleRef.current) return;
    wasVisibleRef.current = true;

    let settled = false;
    const handleDismiss = () => {
      if (settled) return;
      settled = true;
      onCloseRef.current();
    };

    const translate = translateRef.current;
    Alert.alert(
      translate('Certification'),
      translate('Certification info will be displayed here.'),
      [{ text: translate('OK'), onPress: handleDismiss }],
      {
        cancelable: true,
        onDismiss: handleDismiss,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, visible]);

  if (!visible || isNativeAlertPlatform) return null;

  return (
    <Modal {...OVERLAY_MODAL_PROPS} visible transparent animationType={Platform.OS === 'ios' ? 'none' : 'fade'} onRequestClose={onClose}>
      <View style={[styles.overlay, {
        paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24,
        paddingLeft: insets.left + 24, paddingRight: insets.right + 24,
      }]}>
        {/* Tapping anywhere on the dimmed backdrop closes the dialog */}
        <FastPressable
          style={StyleSheet.absoluteFillObject}
          onPress={onClose}
          accessible={false}
          importantForAccessibility="no"
        />

        {/* Dialog card containing scrollable certification copy and footer OK button */}
        <View
          testID="certification-dialog"
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[styles.dialog, { backgroundColor: T.glass2, borderColor: T.border }]}
        >
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            bounces={false}
          >
            <Text accessibilityRole="header" style={[styles.title, { color: T.text }]}>
              {t('Certification')}
            </Text>
            <Text style={[styles.message, { color: T.textSub }]}>
              {t('Certification info will be displayed here.')}
            </Text>
          </ScrollView>
          <FastPressable
            testID="certification-dialog-close"
            accessibilityRole="button"
            onPress={onClose}
            style={({ pressed }) => [styles.button, {
              borderTopColor: T.border, backgroundColor: pressed ? T.inputBg : T.glass2,
            }]}
          >
            <Text style={[styles.buttonText, { color: T.accent }]}>{t('OK')}</Text>
          </FastPressable>
        </View>
      </View>
    </Modal>
  );
}

// Layout and typography styles for the centered certification dialog overlay.
const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' },
  dialog: { width: '100%', maxWidth: 360, maxHeight: '100%', flexShrink: 1, borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { padding: 24 },
  title: { fontSize: FONT_SIZE.heading, fontWeight: FONT_WEIGHT.medium },
  message: { marginTop: 12, fontSize: FONT_SIZE.lg, lineHeight: 22 },
  button: { minHeight: 48, flexShrink: 0, paddingHorizontal: 24, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'flex-end', justifyContent: 'center' },
  buttonText: { fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.uiSemibold },
});
