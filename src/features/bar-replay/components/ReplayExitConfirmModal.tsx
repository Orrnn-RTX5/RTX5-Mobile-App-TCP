import React, { useEffect, useState } from 'react';
import { Animated, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { useReplayModalCardAnimation } from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import { useReplayStore } from '../useReplayStore';

/**
 * Exit Confirmation Modal:
 * "Log out of this replay?" + unchecked-by-default "Save this replay" checkbox + Cancel / Log out.
 */
export const ReplayExitConfirmModal: React.FC = () => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const insets = useSafeAreaInsets();

  const visible = useReplayStore((s) => s.exitConfirmOpen);
  const setExitConfirmOpen = useReplayStore((s) => s.setExitConfirmOpen);
  const exitReplay = useReplayStore((s) => s.exitReplay);

  const [saveReplay, setSaveReplay] = useState(false);
  const { mounted, backdropOpacity, contentAnimatedStyle } = useReplayModalCardAnimation(visible, 'card');

  // Always reset checkbox to unchecked when modal opens
  useEffect(() => {
    if (visible) {
      setSaveReplay(false);
    }
  }, [visible]);

  if (!mounted) return null;

  const surfaceBg = palette.sheetBg;
  const borderCol = palette.border;
  const textPrimary = palette.textPrimary;
  const accent = palette.accent;

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType="none"
      onRequestClose={() => setExitConfirmOpen(false)}
    >
      <View
        pointerEvents={visible ? 'auto' : 'none'}
        style={[
          styles.modalRoot,
          {
            paddingTop: Math.max(IS_IOS ? 24 : 20, insets.top + 12),
            paddingBottom: Math.max(IS_IOS ? 24 : 20, insets.bottom + 12),
            paddingLeft: Math.max(IS_IOS ? 24 : 20, insets.left + 12),
            paddingRight: Math.max(IS_IOS ? 24 : 20, insets.right + 12),
          },
        ]}
      >
        <Animated.View
          pointerEvents="none"
          style={[styles.backdrop, { backgroundColor: palette.backdrop, opacity: backdropOpacity }]}
        />
        <Pressable style={styles.backdrop} onPress={() => setExitConfirmOpen(false)} />
        <Animated.View
          needsOffscreenAlphaCompositing={false}
          style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }, contentAnimatedStyle]}
        >
          <Text style={[styles.title, { color: textPrimary }]}>Log out of this replay?</Text>
          <Text style={[styles.desc, { color: palette.textSecondary }]}>
            Simulated trades and replay-only drawings are discarded when exiting Bar Replay.
          </Text>

          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: saveReplay }}
            onPress={() => {
              triggerReplayHapticSelection();
              setSaveReplay((v) => !v);
            }}
            style={styles.checkboxRow}
          >
            <View
              style={[
                styles.checkboxBox,
                {
                  borderColor: saveReplay ? accent : palette.borderStrong,
                  backgroundColor: saveReplay ? accent : 'transparent',
                },
              ]}
            >
              {saveReplay ? <Ionicons name="checkmark" size={14} color="#FFFFFF" /> : null}
            </View>
            <Text style={[styles.checkboxLabel, { color: textPrimary }]}>Save this replay</Text>
          </Pressable>

          <View style={styles.actions}>
            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('light');
                setExitConfirmOpen(false);
              }}
              style={[styles.btn, { backgroundColor: palette.controlBg, borderWidth: StyleSheet.hairlineWidth, borderColor: borderCol }]}
            >
              <Text style={[styles.btnText, { color: textPrimary }]}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('medium');
                exitReplay({
                  saveSession: saveReplay,
                  showSummary: true,
                });
              }}
              style={[styles.btn, { backgroundColor: palette.sell }]}
            >
              <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Log out</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: IS_IOS ? 24 : 20,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    borderRadius: IS_IOS ? 16 : 12,
    borderWidth: 1,
    padding: IS_IOS ? 18 : 14,
    gap: IS_IOS ? 12 : 10,
    zIndex: 2,
  },
  title: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.15,
    ...TEXT_METRICS,
  },
  desc: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 10 : 8,
    minHeight: IS_IOS ? 38 : 34,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: IS_IOS ? 6 : 5,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxLabel: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  actions: {
    flexDirection: 'row',
    gap: IS_IOS ? 10 : 8,
    marginTop: IS_IOS ? 4 : 2,
  },
  btn: {
    flex: 1,
    minHeight: IS_IOS ? 42 : 38,
    paddingVertical: 8,
    borderRadius: IS_IOS ? 10 : 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
