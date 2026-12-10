import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import { useReplayStore } from '../useReplayStore';

export interface ReplayBarSelectorOverlayProps {
  panelId: string;
  chartWidth: number;
  chartHeight: number;
  onQueryTimeAtX: (x: number, commit?: boolean) => void;
  onCommitCutTime: (timeSec: number) => void;
  topOffset?: number;
  bottomOffset?: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatReplayAxisDateUtc(timeSec: number | null): string {
  if (timeSec === null || !Number.isFinite(timeSec) || timeSec <= 0) {
    return 'Re: Select bar';
  }
  const d = new Date(Math.floor(timeSec) * 1_000);
  const wd = WEEKDAYS[d.getUTCDay()];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTHS[d.getUTCMonth()];
  const yr = String(d.getUTCFullYear()).slice(-2);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `Re: ${wd} ${day} ${mon} '${yr} ${hh}:${mm}`;
}

/**
 * Clean TradingView-style non-blocking touch scissors bar selector (zero top popup clutter).
 *
 * Uses `pointerEvents="box-none"` on the root so native 1-finger chart pan &
 * 2-finger pinch-zoom on the WebView remain 100% unblocked!
 * Users can EITHER:
 *   1. Tap directly on any candle (WebView emits REPLAY_START_BAR_SELECTED), OR
 *   2. Drag the centered scissors handle horizontally and release to cut at that exact candle.
 */
const PILL_WIDTH = 172;
const QUERY_THROTTLE_MS = 40;

export const ReplayBarSelectorOverlay: React.FC<ReplayBarSelectorOverlayProps> = React.memo(({
  panelId,
  chartWidth,
  chartHeight,
  onQueryTimeAtX,
  onCommitCutTime,
  topOffset = 56,
  bottomOffset = 96,
}) => {
  const isDark = useIsDarkTheme();
  const T = useTheme();

  const activePanelId = useReplayStore((s) => s.activePanelId);
  const status = useReplayStore((s) => s.status);
  const previewTimeSec = useReplayStore((s) => s.previewTimeSec);

  const isVisible = activePanelId === panelId && status === 'selecting';
  const safeWidth = Math.max(120, chartWidth);
  const safeHeight = Math.max(160, chartHeight);

  const initialCutX = Math.round(safeWidth * 0.55);
  const cutXShared = useSharedValue<number>(initialCutX);
  const dragStartXShared = useSharedValue<number>(initialCutX);
  const isDraggingShared = useSharedValue<boolean>(false);
  const lastQueryAtShared = useSharedValue<number>(0);

  const previewTimeRef = useRef<number | null>(previewTimeSec);
  previewTimeRef.current = previewTimeSec;
  const lastQueryAtRef = useRef(0);
  const commitFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (commitFallbackTimerRef.current !== null) {
      clearTimeout(commitFallbackTimerRef.current);
      commitFallbackTimerRef.current = null;
    }
  }, []);

  // Initialize scissors X when entering selection mode or when chart width changes
  useEffect(() => {
    if (!isVisible) return;
    const initialX = Math.round(safeWidth * 0.55);
    cutXShared.value = initialX;
    dragStartXShared.value = initialX;
    isDraggingShared.value = false;
    onQueryTimeAtX(initialX, false);
  }, [cutXShared, dragStartXShared, isDraggingShared, isVisible, onQueryTimeAtX, safeWidth]);

  const queryTimeAtXThrottledJs = useCallback((x: number) => {
    const now = Date.now();
    if (now - lastQueryAtRef.current >= QUERY_THROTTLE_MS) {
      lastQueryAtRef.current = now;
      onQueryTimeAtX(x, false);
    }
  }, [onQueryTimeAtX]);

  const commitCutAtXJs = useCallback((finalX: number) => {
    triggerReplayHapticImpact('medium');
    // Ask WebView to resolve exact bar at released X and commit directly; fallback if unavailable.
    onQueryTimeAtX(finalX, true);
    const fallbackTime = previewTimeRef.current;
    if (fallbackTime !== null && Number.isFinite(fallbackTime)) {
      if (commitFallbackTimerRef.current !== null) {
        clearTimeout(commitFallbackTimerRef.current);
      }
      commitFallbackTimerRef.current = setTimeout(() => {
        commitFallbackTimerRef.current = null;
        const cur = useReplayStore.getState();
        if (cur.activePanelId === panelId && cur.status === 'selecting') {
          onCommitCutTime(fallbackTime);
        }
      }, 140);
    }
  }, [onCommitCutTime, onQueryTimeAtX, panelId]);

  const panGesture = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .onStart(() => {
          'worklet';
          dragStartXShared.value = cutXShared.value;
          isDraggingShared.value = true;
          lastQueryAtShared.value = 0;
          runOnJS(triggerReplayHapticSelection)();
        })
        .onUpdate((event) => {
          'worklet';
          const clampedX = Math.max(24, Math.min(safeWidth - 56, dragStartXShared.value + event.translationX));
          cutXShared.value = clampedX;
          const now = Date.now();
          if (now - lastQueryAtShared.value >= QUERY_THROTTLE_MS) {
            lastQueryAtShared.value = now;
            runOnJS(queryTimeAtXThrottledJs)(clampedX);
          }
        })
        .onEnd(() => {
          'worklet';
          isDraggingShared.value = false;
          runOnJS(commitCutAtXJs)(cutXShared.value);
        })
        .onFinalize(() => {
          'worklet';
          isDraggingShared.value = false;
        }),
    [commitCutAtXJs, cutXShared, dragStartXShared, isDraggingShared, lastQueryAtShared, queryTimeAtXThrottledJs, safeWidth],
  );

  const shroudAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(safeWidth, cutXShared.value)) }],
  }), [safeWidth]);

  const cutLineAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(safeWidth, cutXShared.value)) - 1 }],
  }), [safeWidth]);

  const scissorsTargetAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, Math.min(safeWidth, cutXShared.value)) - 24 }],
  }), [safeWidth]);

  const scissorsBadgeAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        scale: withSpring(isDraggingShared.value ? 1.12 : 1, {
          damping: 18,
          stiffness: 320,
        }),
      },
    ],
  }));

  const timeAxisPillAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: Math.max(
          8,
          Math.min(safeWidth - PILL_WIDTH - 8, cutXShared.value - PILL_WIDTH / 2),
        ),
      },
    ],
  }), [safeWidth]);

  if (!isVisible) return null;

  const handleTop = topOffset + Math.max(48, Math.round(safeHeight * 0.42));

  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.rootClip]}>
      {/* Dimmed right-side future shroud strictly scoped to chart plot area */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.futureShroud,
          {
            top: topOffset,
            bottom: bottomOffset,
            width: safeWidth,
            backgroundColor: isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.14)',
          },
          shroudAnimatedStyle,
        ]}
      />

      {/* 2pt Vertical accent cut line scoped to chart plot area */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.cutLine,
          {
            top: topOffset,
            bottom: bottomOffset,
            backgroundColor: T.accent,
          },
          cutLineAnimatedStyle,
        ]}
      />

      {/* Centered draggable scissors handle (>= 48x48pt touch target) driven on UI thread */}
      <GestureDetector gesture={panGesture}>
        <Animated.View
          accessibilityRole="adjustable"
          accessibilityLabel="Drag scissors to choose replay start bar"
          style={[
            styles.scissorsHitTarget,
            {
              top: handleTop - 24,
            },
            scissorsTargetAnimatedStyle,
          ]}
        >
          <Animated.View
            style={[
              styles.scissorsBadge,
              {
                backgroundColor: T.accent,
              },
              scissorsBadgeAnimatedStyle,
            ]}
          >
            <Ionicons name="cut" size={18} color="#FFFFFF" />
          </Animated.View>
        </Animated.View>
      </GestureDetector>

      {/* Bottom time-axis pill right above the docked replay toolbar */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.timeAxisPill,
          {
            bottom: bottomOffset + 6,
            width: PILL_WIDTH,
            backgroundColor: T.accent,
          },
          timeAxisPillAnimatedStyle,
        ]}
      >
        <Text style={styles.timeAxisPillText} numberOfLines={1}>
          {formatReplayAxisDateUtc(previewTimeSec)}
        </Text>
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  rootClip: {
    overflow: 'hidden',
  },
  futureShroud: {
    position: 'absolute',
    left: 0,
    zIndex: 14,
  },
  cutLine: {
    position: 'absolute',
    left: 0,
    width: 2,
    zIndex: 15,
  },
  scissorsHitTarget: {
    position: 'absolute',
    left: 0,
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 18,
  },
  scissorsBadge: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 6,
  },
  timeAxisPill: {
    position: 'absolute',
    left: 0,
    height: 24,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    zIndex: 17,
  },
  timeAxisPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
