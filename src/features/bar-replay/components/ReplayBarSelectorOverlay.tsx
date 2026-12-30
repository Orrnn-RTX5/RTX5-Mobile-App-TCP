import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Animated as RNAnimated,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { FONT_SIZE, FONT_WEIGHT, TABULAR_NUMS } from '../../../ui/theme/typography';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import {
  REPLAY_PILL_HIDDEN_TRANSLATE_Y,
  REPLAY_SCISSORS_HIDDEN_SCALE,
  useReplayPresenceAnimation,
} from '../replayMotion';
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

interface ReplayBarSelectorOverlayRuntimeProps extends ReplayBarSelectorOverlayProps {
  active: boolean;
  entryProgress: RNAnimated.Value;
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

const ReplayBarSelectorOverlayInner: React.FC<ReplayBarSelectorOverlayRuntimeProps> = React.memo(({
  panelId,
  chartWidth,
  chartHeight,
  onQueryTimeAtX,
  onCommitCutTime,
  topOffset = 56,
  bottomOffset = 96,
  active,
  entryProgress,
}) => {
  const isDark = useIsDarkTheme();
  const T = useTheme();
  const insets = useSafeAreaInsets();

  const previewTimeSec = useReplayStore((s) => s.previewTimeSec);

  const safeWidth = Math.max(120, chartWidth);
  const safeHeight = Math.max(160, chartHeight);
  const effectiveTopOffset = Math.max(topOffset, insets.top);
  const effectiveBottomOffset = Math.max(bottomOffset, insets.bottom);
  const minCutX = Math.max(24, insets.left + 16);
  const maxCutX = Math.max(minCutX, safeWidth - Math.max(56, insets.right + 48));
  const minPillX = Math.max(8, insets.left + 8);
  const maxPillX = Math.max(minPillX, safeWidth - PILL_WIDTH - Math.max(8, insets.right + 8));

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
    if (!active) return;
    const initialX = Math.round(safeWidth * 0.55);
    cutXShared.value = initialX;
    dragStartXShared.value = initialX;
    isDraggingShared.value = false;
    onQueryTimeAtX(initialX, false);
  }, [active, cutXShared, dragStartXShared, isDraggingShared, onQueryTimeAtX, safeWidth]);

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
        .enabled(active)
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
          const clampedX = Math.max(minCutX, Math.min(maxCutX, dragStartXShared.value + event.translationX));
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
    [active, commitCutAtXJs, cutXShared, dragStartXShared, isDraggingShared, lastQueryAtShared, maxCutX, minCutX, queryTimeAtXThrottledJs],
  );

  const badgeEntryStyle = useMemo(
    () => ({
      transform: [
        {
          scale: entryProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_SCISSORS_HIDDEN_SCALE, 1],
          }),
        },
      ],
    }),
    [entryProgress],
  );

  const pillEntryStyle = useMemo(
    () => ({
      transform: [
        {
          translateY: entryProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_PILL_HIDDEN_TRANSLATE_Y, 0],
          }),
        },
      ],
    }),
    [entryProgress],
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
          minPillX,
          Math.min(maxPillX, cutXShared.value - PILL_WIDTH / 2),
        ),
      },
    ],
  }), [maxPillX, minPillX]);

  const handleTop = effectiveTopOffset + Math.max(48, Math.round(safeHeight * 0.42));

  return (
    <RNAnimated.View
      pointerEvents={active ? 'box-none' : 'none'}
      needsOffscreenAlphaCompositing={false}
      style={[StyleSheet.absoluteFill, styles.rootClip, { opacity: entryProgress }]}
    >
      {/* Dimmed right-side future shroud strictly scoped to chart plot area */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.futureShroud,
          {
            top: effectiveTopOffset,
            bottom: effectiveBottomOffset,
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
            top: effectiveTopOffset,
            bottom: effectiveBottomOffset,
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
          <RNAnimated.View style={badgeEntryStyle}>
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
          </RNAnimated.View>
        </Animated.View>
      </GestureDetector>

      {/* Bottom time-axis pill right above the docked replay toolbar */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.timeAxisPill,
          {
            bottom: effectiveBottomOffset + 6,
            width: PILL_WIDTH,
            backgroundColor: T.accent,
          },
          timeAxisPillAnimatedStyle,
        ]}
      >
        <RNAnimated.View style={pillEntryStyle}>
          <Text style={styles.timeAxisPillText} numberOfLines={1}>
            {formatReplayAxisDateUtc(previewTimeSec)}
          </Text>
        </RNAnimated.View>
      </Animated.View>
    </RNAnimated.View>
  );
});

const ReplayBarSelectorOverlayLegacyAndroid: React.FC<ReplayBarSelectorOverlayRuntimeProps> = React.memo(({
  panelId,
  chartWidth,
  chartHeight,
  onQueryTimeAtX,
  onCommitCutTime,
  topOffset = 56,
  bottomOffset = 96,
  active,
  entryProgress,
}) => {
  const isDark = useIsDarkTheme();
  const T = useTheme();
  const insets = useSafeAreaInsets();
  const previewTimeSec = useReplayStore((s) => s.previewTimeSec);

  const safeWidth = Math.max(120, chartWidth);
  const safeHeight = Math.max(160, chartHeight);
  const effectiveTopOffset = Math.max(topOffset, insets.top);
  const effectiveBottomOffset = Math.max(bottomOffset, insets.bottom);
  const minCutX = Math.max(24, insets.left + 16);
  const maxCutX = Math.max(minCutX, safeWidth - Math.max(56, insets.right + 48));
  const minPillX = Math.max(8, insets.left + 8);
  const maxPillX = Math.max(minPillX, safeWidth - PILL_WIDTH - Math.max(8, insets.right + 8));

  const initialCutX = Math.round(safeWidth * 0.55);
  const cutXAnim = useRef(new RNAnimated.Value(initialCutX)).current;
  const pillXAnim = useRef(
    new RNAnimated.Value(Math.max(minPillX, Math.min(maxPillX, initialCutX - PILL_WIDTH / 2))),
  ).current;
  const cutXRef = useRef(initialCutX);
  const dragStartXRef = useRef(initialCutX);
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

  useEffect(() => {
    if (!active) return;
    const initialX = Math.round(safeWidth * 0.55);
    cutXRef.current = initialX;
    dragStartXRef.current = initialX;
    cutXAnim.setValue(initialX);
    pillXAnim.setValue(Math.max(minPillX, Math.min(maxPillX, initialX - PILL_WIDTH / 2)));
    onQueryTimeAtX(initialX, false);
  }, [active, cutXAnim, maxPillX, minPillX, onQueryTimeAtX, pillXAnim, safeWidth]);

  const queryTimeAtXThrottledJs = useCallback((x: number) => {
    const now = Date.now();
    if (now - lastQueryAtRef.current >= QUERY_THROTTLE_MS) {
      lastQueryAtRef.current = now;
      onQueryTimeAtX(x, false);
    }
  }, [onQueryTimeAtX]);

  const commitCutAtXJs = useCallback((finalX: number) => {
    triggerReplayHapticImpact('medium');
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

  const activeRef = useRef(active);
  activeRef.current = active;
  const boundsRef = useRef({ minCutX, maxCutX, minPillX, maxPillX });
  boundsRef.current = { minCutX, maxCutX, minPillX, maxPillX };
  const queryRef = useRef(queryTimeAtXThrottledJs);
  queryRef.current = queryTimeAtXThrottledJs;
  const commitRef = useRef(commitCutAtXJs);
  commitRef.current = commitCutAtXJs;

  // Pure RN Core PanResponder on legacy Android (< 103) to avoid RNGH worklet
  // hooks on unpatched worklets@0.13.0 (`RTX5-MOBILE-4E`).
  const legacyPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => activeRef.current,
        onMoveShouldSetPanResponder: () => activeRef.current,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          dragStartXRef.current = cutXRef.current;
          triggerReplayHapticSelection();
        },
        onPanResponderMove: (_evt, gestureState) => {
          const b = boundsRef.current;
          const clampedX = Math.max(b.minCutX, Math.min(b.maxCutX, dragStartXRef.current + gestureState.dx));
          cutXRef.current = clampedX;
          cutXAnim.setValue(clampedX);
          pillXAnim.setValue(Math.max(b.minPillX, Math.min(b.maxPillX, clampedX - PILL_WIDTH / 2)));
          queryRef.current(clampedX);
        },
        onPanResponderRelease: () => {
          commitRef.current(cutXRef.current);
        },
        onPanResponderTerminate: () => {
          commitRef.current(cutXRef.current);
        },
      }),
    [cutXAnim, pillXAnim],
  );

  const badgeEntryStyle = useMemo(
    () => ({
      transform: [
        {
          scale: entryProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_SCISSORS_HIDDEN_SCALE, 1],
          }),
        },
      ],
    }),
    [entryProgress],
  );

  const pillEntryTranslateY = useMemo(
    () =>
      entryProgress.interpolate({
        inputRange: [0, 1],
        outputRange: [REPLAY_PILL_HIDDEN_TRANSLATE_Y, 0],
      }),
    [entryProgress],
  );

  const handleTop = effectiveTopOffset + Math.max(48, Math.round(safeHeight * 0.42));

  return (
    <RNAnimated.View
      pointerEvents={active ? 'box-none' : 'none'}
      needsOffscreenAlphaCompositing={false}
      style={[StyleSheet.absoluteFill, styles.rootClip, { opacity: entryProgress }]}
    >
      <RNAnimated.View
        pointerEvents="none"
        style={[
          styles.futureShroud,
          {
            top: effectiveTopOffset,
            bottom: effectiveBottomOffset,
            width: safeWidth,
            backgroundColor: isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.14)',
            transform: [{ translateX: cutXAnim }],
          },
        ]}
      />
      <RNAnimated.View
        pointerEvents="none"
        style={[
          styles.cutLine,
          {
            top: effectiveTopOffset,
            bottom: effectiveBottomOffset,
            backgroundColor: T.accent,
            transform: [{ translateX: RNAnimated.subtract(cutXAnim, 1) }],
          },
        ]}
      />
      <RNAnimated.View
        accessibilityRole="adjustable"
        accessibilityLabel="Drag scissors to choose replay start bar"
        {...legacyPanResponder.panHandlers}
        style={[
          styles.scissorsHitTarget,
          {
            top: handleTop - 24,
            transform: [{ translateX: RNAnimated.subtract(cutXAnim, 24) }],
          },
        ]}
      >
        <RNAnimated.View style={[styles.scissorsBadge, { backgroundColor: T.accent }, badgeEntryStyle]}>
          <Ionicons name="cut" size={18} color="#FFFFFF" />
        </RNAnimated.View>
      </RNAnimated.View>
      <RNAnimated.View
        pointerEvents="none"
        style={[
          styles.timeAxisPill,
          {
            bottom: effectiveBottomOffset + 6,
            width: PILL_WIDTH,
            backgroundColor: T.accent,
            transform: [{ translateX: pillXAnim }, { translateY: pillEntryTranslateY }],
          },
        ]}
      >
        <Text style={styles.timeAxisPillText} numberOfLines={1}>
          {formatReplayAxisDateUtc(previewTimeSec)}
        </Text>
      </RNAnimated.View>
    </RNAnimated.View>
  );
});

export const ReplayBarSelectorOverlay: React.FC<ReplayBarSelectorOverlayProps> = React.memo((props) => {
  const isVisible = useReplayStore(
    (s) => s.activePanelId === props.panelId && s.status === 'selecting',
  );
  const { mounted, progress } = useReplayPresenceAnimation(isVisible);
  if (!mounted) return null;
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <ReplayBarSelectorOverlayLegacyAndroid {...props} active={isVisible} entryProgress={progress} />;
  }
  return <ReplayBarSelectorOverlayInner {...props} active={isVisible} entryProgress={progress} />;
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
    minHeight: 24,
    paddingVertical: 3,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    zIndex: 17,
  },
  timeAxisPillText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.bold,
    fontVariant: TABULAR_NUMS,
  },
});
