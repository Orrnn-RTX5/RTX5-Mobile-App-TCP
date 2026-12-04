import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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

  const [cutX, setCutX] = useState<number>(() => Math.round(safeWidth * 0.55));
  const [dragging, setDragging] = useState(false);

  const cutXRef = useRef(cutX);
  cutXRef.current = cutX;
  const dragStartXRef = useRef(cutX);
  const previewTimeRef = useRef<number | null>(previewTimeSec);
  previewTimeRef.current = previewTimeSec;
  const lastQueryAtRef = useRef(0);

  // Initialize scissors X when entering selection mode or when chart width changes
  useEffect(() => {
    if (!isVisible) return;
    const initialX = Math.round(safeWidth * 0.55);
    setCutX(initialX);
    cutXRef.current = initialX;
    onQueryTimeAtX(initialX, false);
  }, [isVisible, safeWidth, onQueryTimeAtX]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStartXRef.current = cutXRef.current;
          setDragging(true);
          triggerReplayHapticSelection();
        },
        onPanResponderMove: (_evt, gesture) => {
          const clampedX = Math.max(24, Math.min(safeWidth - 56, dragStartXRef.current + gesture.dx));
          setCutX(clampedX);
          cutXRef.current = clampedX;
          const now = Date.now();
          if (now - lastQueryAtRef.current >= 40) {
            lastQueryAtRef.current = now;
            onQueryTimeAtX(clampedX, false);
          }
        },
        onPanResponderRelease: () => {
          setDragging(false);
          triggerReplayHapticImpact('medium');
          // Ask WebView to resolve exact bar at released X and commit directly; fallback if unavailable.
          onQueryTimeAtX(cutXRef.current, true);
          const fallbackTime = previewTimeRef.current;
          if (fallbackTime !== null && Number.isFinite(fallbackTime)) {
            setTimeout(() => {
              const cur = useReplayStore.getState();
              if (cur.activePanelId === panelId && cur.status === 'selecting') {
                onCommitCutTime(fallbackTime);
              }
            }, 140);
          }
        },
        onPanResponderTerminate: () => {
          setDragging(false);
        },
      }),
    [safeWidth, panelId, onQueryTimeAtX, onCommitCutTime],
  );

  if (!isVisible) return null;

  const shroudLeft = Math.max(0, Math.min(safeWidth, cutX));
  const handleTop = topOffset + Math.max(48, Math.round(safeHeight * 0.42));
  const pillWidth = 172;
  const pillLeft = Math.max(8, Math.min(safeWidth - pillWidth - 8, cutX - pillWidth / 2));

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Dimmed right-side future shroud strictly scoped to chart plot area */}
      <View
        pointerEvents="none"
        style={[
          styles.futureShroud,
          {
            top: topOffset,
            bottom: bottomOffset,
            left: shroudLeft,
            backgroundColor: isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(15, 23, 42, 0.14)',
          },
        ]}
      />

      {/* 2pt Vertical accent cut line scoped to chart plot area */}
      <View
        pointerEvents="none"
        style={[
          styles.cutLine,
          {
            top: topOffset,
            bottom: bottomOffset,
            left: shroudLeft - 1,
            backgroundColor: T.accent,
          },
        ]}
      />

      {/* Centered draggable scissors handle (>= 48x48pt touch target) */}
      <View
        {...panResponder.panHandlers}
        accessibilityRole="adjustable"
        accessibilityLabel="Drag scissors to choose replay start bar"
        style={[
          styles.scissorsHitTarget,
          {
            left: shroudLeft - 24,
            top: handleTop - 24,
          },
        ]}
      >
        <View
          style={[
            styles.scissorsBadge,
            {
              backgroundColor: T.accent,
              transform: [{ scale: dragging ? 1.12 : 1 }],
            },
          ]}
        >
          <Ionicons name="cut" size={18} color="#FFFFFF" />
        </View>
      </View>

      {/* Bottom time-axis pill right above the docked replay toolbar */}
      <View
        pointerEvents="none"
        style={[
          styles.timeAxisPill,
          {
            left: pillLeft,
            bottom: bottomOffset + 6,
            width: pillWidth,
            backgroundColor: T.accent,
          },
        ]}
      >
        <Text style={styles.timeAxisPillText} numberOfLines={1}>
          {formatReplayAxisDateUtc(previewTimeSec)}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  futureShroud: {
    position: 'absolute',
    right: 0,
    zIndex: 14,
  },
  cutLine: {
    position: 'absolute',
    width: 2,
    zIndex: 15,
  },
  scissorsHitTarget: {
    position: 'absolute',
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
