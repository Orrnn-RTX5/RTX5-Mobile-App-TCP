import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { FONT_SIZE, FONT_WEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { getReplayPalette } from '../replayTheme';
import { useReplayStore } from '../useReplayStore';

export interface ReplayStatusBadgeProps {
  panelId: string;
  topOffset?: number;
  bottomOffset?: number;
}

/**
 * Clean, clutter-free transient notice toaster for Bar Replay.
 *
 * Keeps the top of the mobile chart completely uncluttered (no permanent floating popup
 * above the candles — active/playing state is already indicated in the chart header and
 * bottom replay toolbar). Renders ONLY when a transient warning/info/error notice occurs
 * (e.g. "Data point unavailable", "End of replay", or network error).
 */
export const ReplayStatusBadge: React.FC<ReplayStatusBadgeProps> = React.memo(({
  topOffset = 64,
  bottomOffset = 112,
}) => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);

  const notice = useReplayStore((s) => s.notice);
  const dismissNotice = useReplayStore((s) => s.dismissNotice);

  // Auto-dismiss info/warning notices after 4s
  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => {
      dismissNotice();
    }, 4000);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);

  if (!notice) return null;

  const noticeBg =
    notice.kind === 'error'
      ? '#B91C1C'
      : notice.kind === 'warning'
        ? '#B45309'
        : isDark
          ? palette.sheetBg
          : '#111827';

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Pressable
        accessibilityRole="alert"
        onPress={dismissNotice}
        style={[
          styles.noticeBanner,
          notice.placement === 'bottom-left'
            ? [styles.noticeBottomLeft, { bottom: bottomOffset }]
            : [styles.noticeTopCenter, { top: topOffset }],
          { backgroundColor: noticeBg },
        ]}
      >
        <Ionicons
          name={
            notice.kind === 'error'
              ? 'alert-circle'
              : notice.kind === 'warning'
                ? 'warning'
                : 'information-circle'
          }
          size={15}
          color="#FFFFFF"
        />
        <Text style={styles.noticeText} numberOfLines={3}>
          {notice.message}
        </Text>
        <Ionicons name="close" size={14} color="rgba(255,255,255,0.75)" />
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  noticeBanner: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    maxWidth: '88%',
    zIndex: 35,
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  noticeTopCenter: {
    alignSelf: 'center',
  },
  noticeBottomLeft: {
    left: 12,
  },
  noticeText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.medium,
    flexShrink: 1,
    ...TEXT_METRICS,
  },
});
