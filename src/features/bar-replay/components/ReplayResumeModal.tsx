import React, { useEffect, useRef } from 'react';
import { Alert, Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { formatUpdateIntervalLabel } from '../aggregation';
import { triggerReplayHapticImpact } from '../haptics';
import { getReplayPalette } from '../replayTheme';
import { useReplayStore } from '../useReplayStore';
import { formatReplayAxisDateUtc } from './ReplayBarSelectorOverlay';

/**
 * Saved-session resume modal: displays saved cursor details and offers
 * "Start new" vs "Continue".
 */
export const ReplayResumeModal: React.FC = () => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const insets = useSafeAreaInsets();

  const saved = useReplayStore((s) => s.resumePromptSession);
  const continueSavedSession = useReplayStore((s) => s.continueSavedSession);
  const startNewSession = useReplayStore((s) => s.startNewSession);

  const isNativeAlertPlatform = Platform.OS === 'ios' || Platform.OS === 'android';
  const alertedSessionRef = useRef<typeof saved>(null);
  const continueRef = useRef(continueSavedSession);
  const startNewRef = useRef(startNewSession);
  const isDarkRef = useRef(isDark);
  continueRef.current = continueSavedSession;
  startNewRef.current = startNewSession;
  isDarkRef.current = isDark;

  useEffect(() => {
    if (!isNativeAlertPlatform) return;
    if (!saved) {
      alertedSessionRef.current = null;
      return;
    }
    if (alertedSessionRef.current === saved) return;
    alertedSessionRef.current = saved;

    const intervalText = formatUpdateIntervalLabel(
      saved.autoSelectInterval ? 'auto' : saved.updateInterval,
      saved.timeframe,
    );
    const cursorText = formatReplayAxisDateUtc(saved.cursorSec).replace(/^Re:\s*/, '');
    const message = [
      'You have a saved replay position for this account. Continue where you left off or start a new session.',
      '',
      `${saved.symbol} · ${saved.timeframe}`,
      `UTC: ${cursorText}`,
      `Speed: ${saved.speed}x · ${intervalText}`,
    ].join('\n');

    let settled = false;
    const handleStartNew = () => {
      if (settled) return;
      settled = true;
      triggerReplayHapticImpact('light');
      startNewRef.current();
    };
    const handleContinue = () => {
      if (settled) return;
      settled = true;
      triggerReplayHapticImpact('medium');
      void continueRef.current();
    };

    Alert.alert(
      'Resume saved Bar Replay?',
      message,
      [
        { text: 'Start new', style: 'cancel', onPress: handleStartNew },
        { text: 'Continue', onPress: handleContinue },
      ],
      {
        cancelable: true,
        onDismiss: handleStartNew,
        userInterfaceStyle: isDarkRef.current ? 'dark' : 'light',
      },
    );
  }, [isNativeAlertPlatform, saved]);

  if (!saved || isNativeAlertPlatform) return null;

  const surfaceBg = palette.sheetBg;
  const borderCol = palette.border;
  const textPrimary = palette.textPrimary;
  const textSecondary = palette.textSecondary;
  const textMuted = palette.textMuted;
  const boxBg = palette.inputBg;
  const accent = palette.accent;

  const intervalLabel = formatUpdateIntervalLabel(
    saved.autoSelectInterval ? 'auto' : saved.updateInterval,
    saved.timeframe,
  );

  return (
    <Modal
      {...OVERLAY_MODAL_PROPS}
      visible
      transparent
      animationType="fade"
      onRequestClose={() => startNewSession()}
    >
      <View
        style={[
          styles.backdrop,
          {
            backgroundColor: palette.backdrop,
            paddingTop: Math.max(IS_IOS ? 24 : 20, insets.top + 12),
            paddingBottom: Math.max(IS_IOS ? 24 : 20, insets.bottom + 12),
            paddingLeft: Math.max(IS_IOS ? 24 : 20, insets.left + 12),
            paddingRight: Math.max(IS_IOS ? 24 : 20, insets.right + 12),
          },
        ]}
      >
        <View style={[styles.card, { backgroundColor: surfaceBg, borderColor: borderCol }]}>
          <View style={styles.header}>
            <View style={[styles.iconBadge, { backgroundColor: palette.accentSoft }]}>
              <Ionicons name="play-back" size={15} color={accent} />
            </View>
            <Text style={[styles.title, { color: textPrimary }]}>Resume saved Bar Replay?</Text>
          </View>

          <Text style={[styles.desc, { color: textSecondary }]}>
            You have a saved replay position for this account. Continue where you left off or start a new session.
          </Text>

          <View style={[styles.summaryBox, { backgroundColor: boxBg, borderColor: palette.borderSubtle }]}>
            <View style={styles.row}>
              <Text style={[styles.label, { color: textMuted }]}>Symbol / TF</Text>
              <Text style={[styles.val, { color: textPrimary }]}>
                {saved.symbol} · {saved.timeframe}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={[styles.label, { color: textMuted }]}>Saved Cursor (UTC)</Text>
              <Text style={[styles.val, { color: textPrimary }]}>
                {formatReplayAxisDateUtc(saved.cursorSec).replace(/^Re:\s*/, '')}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={[styles.label, { color: textMuted }]}>Speed / Interval</Text>
              <Text style={[styles.val, { color: textPrimary }]}>
                {saved.speed}x · {intervalLabel}
              </Text>
            </View>
          </View>

          <View style={styles.actions}>
            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('light');
                startNewSession();
              }}
              style={[styles.btn, { backgroundColor: palette.controlBg, borderWidth: StyleSheet.hairlineWidth, borderColor: borderCol }]}
            >
              <Text style={[styles.btnText, { color: textPrimary }]}>Start new</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                triggerReplayHapticImpact('medium');
                void continueSavedSession();
              }}
              style={[styles.btn, { backgroundColor: accent }]}
            >
              <Text style={[styles.btnText, { color: '#FFFFFF' }]}>Continue</Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: IS_IOS ? 24 : 20,
  },
  card: {
    borderRadius: IS_IOS ? 16 : 12,
    borderWidth: 1,
    padding: IS_IOS ? 18 : 14,
    gap: IS_IOS ? 12 : 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 10 : 8,
  },
  iconBadge: {
    width: IS_IOS ? 32 : 28,
    height: IS_IOS ? 32 : 28,
    borderRadius: IS_IOS ? 9 : 8,
    alignItems: 'center',
    justifyContent: 'center',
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
  summaryBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: IS_IOS ? 10 : 8,
    paddingHorizontal: IS_IOS ? 12 : 10,
    paddingVertical: IS_IOS ? 10 : 8,
    gap: IS_IOS ? 8 : 6,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  label: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  val: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: TABULAR_NUMS,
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
