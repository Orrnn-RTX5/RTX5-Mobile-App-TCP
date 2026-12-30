import React, { useEffect, useMemo, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { FONT_SIZE, FONT_WEIGHT, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  REPLAY_BACKDROP_ENTER_DURATION_MS,
  REPLAY_NOTICE_HIDDEN_TRANSLATE_Y,
  useReplayPresenceAnimation,
} from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import type { ReplayNotice } from '../types';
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
  const [renderedNotice, setRenderedNotice] = useState<ReplayNotice | null>(notice);

  useEffect(() => {
    if (notice) {
      setRenderedNotice(notice);
    }
  }, [notice]);

  const { mounted, progress } = useReplayPresenceAnimation(notice !== null, {
    enterDurationMs: REPLAY_BACKDROP_ENTER_DURATION_MS,
  });

  useEffect(() => {
    if (!mounted && notice === null) {
      setRenderedNotice(null);
    }
  }, [mounted, notice]);

  // Auto-dismiss info/warning notices after 4s
  useEffect(() => {
    if (!notice || notice.kind === 'error') return;
    const timer = setTimeout(() => {
      dismissNotice();
    }, 4000);
    return () => clearTimeout(timer);
  }, [notice, dismissNotice]);

  const activeNotice = notice ?? renderedNotice;
  const isBottomPlacement = activeNotice?.placement === 'bottom-left';

  const noticeAnimatedStyle = useMemo(
    () => ({
      opacity: progress,
      transform: [
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [
              isBottomPlacement
                ? REPLAY_NOTICE_HIDDEN_TRANSLATE_Y
                : -REPLAY_NOTICE_HIDDEN_TRANSLATE_Y,
              0,
            ],
          }),
        },
      ],
    }),
    [isBottomPlacement, progress],
  );

  if (!mounted || !activeNotice) return null;

  const noticeBg =
    activeNotice.kind === 'error'
      ? '#B91C1C'
      : activeNotice.kind === 'warning'
        ? '#B45309'
        : isDark
          ? palette.sheetBg
          : '#111827';

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <Animated.View
        pointerEvents={notice !== null ? 'box-none' : 'none'}
        needsOffscreenAlphaCompositing={false}
        style={[
          styles.noticePositioner,
          isBottomPlacement
            ? [styles.noticeBottomLeft, { bottom: bottomOffset }]
            : [styles.noticeTopCenter, { top: topOffset }],
          noticeAnimatedStyle,
        ]}
      >
        <Pressable
          accessibilityRole="alert"
          onPress={dismissNotice}
          style={[styles.noticeBanner, { backgroundColor: noticeBg }]}
        >
          <Ionicons
            name={
              activeNotice.kind === 'error'
                ? 'alert-circle'
                : activeNotice.kind === 'warning'
                  ? 'warning'
                  : 'information-circle'
            }
            size={15}
            color="#FFFFFF"
          />
          <Text style={styles.noticeText} numberOfLines={3}>
            {activeNotice.message}
          </Text>
          <Ionicons name="close" size={14} color="rgba(255,255,255,0.75)" />
        </Pressable>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  noticePositioner: {
    position: 'absolute',
    maxWidth: '88%',
    zIndex: 35,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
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
