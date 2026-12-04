import React, { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { getReplayPalette } from '../replayTheme';
import { useReplayStore } from '../useReplayStore';

/**
 * Exit Confirmation Modal:
 * "Log out of this replay?" + unchecked-by-default "Save this replay" checkbox + Cancel / Log out.
 */
export const ReplayExitConfirmModal: React.FC = () => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);

  const visible = useReplayStore((s) => s.exitConfirmOpen);
  const setExitConfirmOpen = useReplayStore((s) => s.setExitConfirmOpen);
  const exitReplay = useReplayStore((s) => s.exitReplay);

  const [saveReplay, setSaveReplay] = useState(false);

  // Always reset checkbox to unchecked when modal opens
  useEffect(() => {
    if (visible) {
      setSaveReplay(false);
    }
  }, [visible]);

  if (!visible) return null;

  const surfaceBg = palette.sheetBg;
  const borderCol = palette.border;
  const textPrimary = palette.textPrimary;
  const textMuted = palette.textMuted;
  const accent = palette.accent;

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={() => setExitConfirmOpen(false)}
    >
      <View style={styles.modalRoot}>
        <Pressable style={[styles.backdrop, { backgroundColor: palette.backdrop }]} onPress={() => setExitConfirmOpen(false)} />
        <View style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }]}>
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
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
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
    gap: 8,
    minHeight: 34,
  },
  checkboxBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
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
    gap: 8,
    marginTop: 2,
  },
  btn: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
});
