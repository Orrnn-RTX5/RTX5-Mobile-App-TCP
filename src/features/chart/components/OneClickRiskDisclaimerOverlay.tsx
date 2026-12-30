// =============================================================================
// FILE: src/features/chart/components/OneClickRiskDisclaimerOverlay.tsx
//
// What this file does in the UI (in simple words):
// Renders a compact, theme-adaptive "One-Click Trading" confirmation dialog
// with "Reject" and "Accept" actions when the user enables One-Click Trading
// or taps a One-Click order for the first time.
// Always matches the active in-app Light or Dark theme on Android, iOS, and Web.
// =============================================================================

import React, { memo, useEffect } from 'react';
import {
  BackHandler,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../../i18n/useTranslation';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import {
  FONT_SIZE,
  FONT_WEIGHT,
  LETTER_SPACING,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TEXT_METRICS,
} from '../../../ui/theme/typography';
import { getOneClickDialogPalette } from '../../trade/oneClickDialogTheme';

// Callback invoked once after the user taps "Accept" on the disclaimer popup.
export type OneClickDisclaimerConfirmCallback = () => void;

type OneClickDisclaimerListener = (visible: boolean) => void;

export {
  markOneClickPromptAcceptedForLaunch,
  resetOneClickLaunchPromptStateForTests,
  shouldPromptOneClickOnEnableTap,
} from '../oneClickLaunchPrompt';

// Lightweight module-level pub/sub store so any screen (Chart, Trade, Settings)
// can request the One-Click disclaimer popup without threading props through navigation.
let disclaimerVisible = false;
let pendingConfirmCallback: OneClickDisclaimerConfirmCallback | null = null;
const disclaimerListeners = new Set<OneClickDisclaimerListener>();

// Updates visibility and notifies every mounted host listener.
function emitDisclaimerVisibility(nextVisible: boolean): void {
  disclaimerVisible = nextVisible;
  disclaimerListeners.forEach((listener) => listener(nextVisible));
}

// Opens the One-Click risk disclaimer popup and optionally stores an action
// (such as enabling One-Click mode or executing the pending tap) to run on Accept.
export function requestOneClickRiskDisclaimer(
  onConfirm?: OneClickDisclaimerConfirmCallback,
): void {
  pendingConfirmCallback = onConfirm ?? null;
  emitDisclaimerVisibility(true);
}

// Closes the disclaimer popup and discards any stored confirmation callback.
export function dismissOneClickRiskDisclaimer(): void {
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);
}

// Closes the disclaimer popup and returns (and clears) the pending callback so
// the host can run it exactly once after the user taps "Accept".
export function consumeOneClickRiskDisclaimerConfirm(): OneClickDisclaimerConfirmCallback | null {
  const callback = pendingConfirmCallback;
  pendingConfirmCallback = null;
  emitDisclaimerVisibility(false);

  return callback;
}

// Returns whether the One-Click disclaimer popup is currently shown.
export function getOneClickRiskDisclaimerVisible(): boolean {
  return disclaimerVisible;
}

// Subscribes to visibility changes and returns an unsubscribe cleanup function.
export function subscribeOneClickRiskDisclaimer(
  listener: OneClickDisclaimerListener,
): () => void {
  disclaimerListeners.add(listener);

  return () => {
    disclaimerListeners.delete(listener);
  };
}

// Props for the centered One-Click Trading confirmation dialog component.
export type OneClickRiskDisclaimerOverlayProps = Readonly<{
  visible: boolean;
  isDark: boolean;
  onCancel: () => void;
  onAccept: () => void;
}>;

// Zero-cost outer wrapper so hidden screens never subscribe to viewport/safe-area updates.
export const OneClickRiskDisclaimerOverlay = memo(function OneClickRiskDisclaimerOverlay({
  visible,
  isDark,
  onCancel,
  onAccept,
}: OneClickRiskDisclaimerOverlayProps) {
  if (!visible) {
    return null;
  }

  return (
    <PresentedOneClickRiskDisclaimerOverlay
      isDark={isDark}
      onCancel={onCancel}
      onAccept={onAccept}
    />
  );
});

const PresentedOneClickRiskDisclaimerOverlay = memo(function PresentedOneClickRiskDisclaimerOverlay({
  isDark,
  onCancel,
  onAccept,
}: Omit<OneClickRiskDisclaimerOverlayProps, 'visible'>) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();

  // Intercept Android's hardware back button while the modal is open.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onCancel();
      return true;
    });

    return () => subscription.remove();
  }, [onCancel]);

  const palette = getOneClickDialogPalette(isDark, 'warning');
  const stackActions = fontScale >= 1.35 || windowWidth < 300;
  const dialogMaxHeight = Math.max(180, windowHeight - insets.top - insets.bottom - 32);

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={onCancel}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: palette.backdrop,
            paddingTop: Math.max(16, insets.top + 12),
            paddingBottom: Math.max(16, insets.bottom + 12),
            paddingLeft: Math.max(28, insets.left + 20),
            paddingRight: Math.max(28, insets.right + 20),
          },
        ]}
        testID="one-click-risk-disclaimer-overlay"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close disclaimer')}
          style={styles.backdrop}
          onPress={onCancel}
          unstable_pressDelay={0}
        />

        <View
          accessibilityViewIsModal
          onAccessibilityEscape={onCancel}
          style={[
            styles.dialog,
            {
              maxHeight: dialogMaxHeight,
              backgroundColor: palette.cardBg,
              borderColor: palette.cardBorder,
              shadowColor: palette.shadowColor,
              shadowOpacity: palette.shadowOpacity,
            },
          ]}
        >
          <ScrollView
            bounces={false}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            style={styles.contentScroll}
            contentContainerStyle={styles.content}
          >
            <Text
              accessibilityRole="header"
              style={[styles.title, { color: palette.titleColor }]}
              numberOfLines={2}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.heading}
            >
              {t('One-Click Trading')}
            </Text>

            <Text
              style={[styles.message, { color: palette.messageColor }]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
            >
              {t('Orders execute immediately without confirmation. Enable One-Click Trading?')}
            </Text>
          </ScrollView>

          <View style={[styles.actionsRow, stackActions && styles.actionsRowStacked]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Reject')}
              testID="one-click-disclaimer-reject"
              latencyLabel="chart.oneClick.disclaimer.reject"
              style={({ pressed }) => [
                styles.button,
                !stackActions && styles.buttonInline,
                { backgroundColor: pressed ? palette.secondaryPressedBg : palette.secondaryBg },
                pressed && styles.buttonPressed,
              ]}
              onPress={onCancel}
              unstable_pressDelay={0}
            >
              <Text
                style={[styles.secondaryText, { color: palette.secondaryText }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              >
                {t('Reject')}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Accept')}
              testID="one-click-disclaimer-accept"
              latencyLabel="chart.oneClick.disclaimer.accept"
              style={({ pressed }) => [
                styles.button,
                !stackActions && styles.buttonInline,
                { backgroundColor: pressed ? palette.primaryPressedBg : palette.primaryBg },
                pressed && styles.buttonPressed,
              ]}
              onPress={onAccept}
              unstable_pressDelay={0}
            >
              <Text
                style={[styles.primaryText, { color: palette.primaryText }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              >
                {t('Accept')}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
});

// Compact, native-clean layout styles for the centered confirmation card.
const styles = StyleSheet.create({
  root: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },

  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },

  dialog: {
    width: '100%',
    maxWidth: 316,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 18,
    overflow: 'hidden',
    elevation: 6,
    shadowOffset: { width: 0, height: 8 },
    shadowRadius: 18,
  },

  contentScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },

  content: {
    gap: 8,
  },

  title: {
    fontSize: FONT_SIZE.titleSm,
    lineHeight: LINE_HEIGHT.titleSm,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: LETTER_SPACING.title,
    ...TEXT_METRICS,
  },

  message: {
    fontSize: FONT_SIZE.base,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },

  actionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
  },

  actionsRowStacked: {
    flexDirection: 'column',
  },

  button: {
    minHeight: 44,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },

  buttonInline: {
    flex: 1,
    minWidth: 0,
  },

  buttonPressed: {
    opacity: 0.9,
  },

  secondaryText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },

  primaryText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.base,
    fontWeight: FONT_WEIGHT.semibold,
    textAlign: 'center',
    ...TEXT_METRICS,
  },
});
