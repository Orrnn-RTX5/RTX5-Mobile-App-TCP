// =============================================================================
// FILE: src/ui/components/LiveRamOverlay.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders a compact, draggable, non-blocking floating HUD pill that displays
// real-time running App RAM (Android kernel PSS / iOS Mach phys_footprint),
// Hermes JS Heap, running session Peak RAM, and a live ticking timestamp across
// Quotes, Chart, Trade, Order Ticket, History, and Settings.
//
// PERFORMANCE & SAFETY GUARANTEES:
// - When disabled (default), returns `null` after a single boolean selector
//   (0 timers, 0 listeners, 0 layout hooks, 0 native probes).
// - Polls at 4-second intervals ONLY while `AppState.currentState === 'active'`.
// - Skips ticks during active iOS scrolling (`isIosScrollPaused()`).
// - Uses `collectLiveRamSample()` (single-flight deduplicated, zero disk walks,
//   and direct kernel `/proc/self/smaps_rollup` on Android without Sentry scope
//   serialization).
// - Outer layer uses `pointerEvents="box-none"` so all touches outside the pill
//   pass straight through to trading screens and Chart WebView.
// =============================================================================

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  AppState,
  type LayoutChangeEvent,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { FastPressable as Pressable } from './FastPressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type {
  MemoryDiagnosticsSnapshot,
  MemoryHealthLevel,
} from '../../services/memoryDiagnostics';
import { useLiveRamOverlayState } from '../../state/liveRamOverlayState';
import { isIosScrollPaused } from '../../utils/iosScrollPauseState';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS } from '../theme/typography';

type MemoryDiagnosticsModule = typeof import('../../services/memoryDiagnostics');

let cachedMemoryDiagnosticsModule: MemoryDiagnosticsModule | null = null;
function getMemoryDiagnostics(): MemoryDiagnosticsModule {
  if (!cachedMemoryDiagnosticsModule) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedMemoryDiagnosticsModule = require('../../services/memoryDiagnostics') as MemoryDiagnosticsModule;
  }
  return cachedMemoryDiagnosticsModule;
}

const collectLiveRamSample: MemoryDiagnosticsModule['collectLiveRamSample'] = (...args) =>
  getMemoryDiagnostics().collectLiveRamSample(...args);
const formatLiveClockTime: MemoryDiagnosticsModule['formatLiveClockTime'] = (...args) =>
  getMemoryDiagnostics().formatLiveClockTime(...args);
const formatMemoryBytes: MemoryDiagnosticsModule['formatMemoryBytes'] = (...args) =>
  getMemoryDiagnostics().formatMemoryBytes(...args);
const formatMemoryPercent: MemoryDiagnosticsModule['formatMemoryPercent'] = (...args) =>
  getMemoryDiagnostics().formatMemoryPercent(...args);
const getLastMemoryDiagnosticsSnapshot: MemoryDiagnosticsModule['getLastMemoryDiagnosticsSnapshot'] = (...args) =>
  getMemoryDiagnostics().getLastMemoryDiagnosticsSnapshot(...args);
const getLiveRamSessionStats: MemoryDiagnosticsModule['getLiveRamSessionStats'] = (...args) =>
  getMemoryDiagnostics().getLiveRamSessionStats(...args);
const subscribeMemoryDiagnosticsSnapshot: MemoryDiagnosticsModule['subscribeMemoryDiagnosticsSnapshot'] = (...args) =>
  getMemoryDiagnostics().subscribeMemoryDiagnosticsSnapshot(...args);

// Live running overlay poll interval (4 seconds) while app is active in foreground.
const LIVE_OVERLAY_POLL_INTERVAL_MS = 4000;

// Horizontal edge margin when clamping the draggable pill inside screen bounds.
const EDGE_MARGIN = 8;
const DEFAULT_PILL_WIDTH = 246;
const DEFAULT_PILL_HEIGHT = 44;

const HEALTH_DOT_COLORS: Record<MemoryHealthLevel, string> = {
  optimal: '#10B981',
  moderate: '#F59E0B',
  high: '#EF4444',
};

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, value));
}

const LiveRamOverlayActive = memo(function LiveRamOverlayActive() {
  const setEnabled = useLiveRamOverlayState((state) => state.setEnabled);
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [snapshot, setSnapshot] = useState<MemoryDiagnosticsSnapshot | null>(() =>
    getLastMemoryDiagnosticsSnapshot(),
  );
  const [isAppActive, setIsAppActive] = useState(() => AppState.currentState === 'active');

  const isMountedRef = useRef(true);
  const isSamplingRef = useRef(false);
  const pillSizeRef = useRef({ width: DEFAULT_PILL_WIDTH, height: DEFAULT_PILL_HEIGHT });

  const initialTop = Math.max(insets.top, 12) + 4;
  const initialMinX = EDGE_MARGIN + insets.left;
  const initialMaxX = Math.max(
    initialMinX,
    windowWidth - insets.right - DEFAULT_PILL_WIDTH - EDGE_MARGIN,
  );
  const initialLeft = clamp(
    Math.round((windowWidth - DEFAULT_PILL_WIDTH) / 2),
    initialMinX,
    initialMaxX,
  );

  const offsetRef = useRef({ x: initialLeft, y: initialTop });
  const pan = useRef(new Animated.ValueXY({ x: initialLeft, y: initialTop })).current;
  const boundsRef = useRef({
    minX: initialMinX,
    maxX: initialMaxX,
    minY: initialTop,
    maxY: Math.max(initialTop, windowHeight - insets.bottom - DEFAULT_PILL_HEIGHT - 12),
  });

  const syncBoundsAndClamp = useCallback(
    (pillWidth: number, pillHeight: number) => {
      const minX = EDGE_MARGIN + insets.left;
      const maxX = Math.max(minX, windowWidth - insets.right - pillWidth - EDGE_MARGIN);
      const minY = Math.max(insets.top, 12) + 4;
      const maxY = Math.max(minY, windowHeight - insets.bottom - pillHeight - 12);
      boundsRef.current = { minX, maxX, minY, maxY };

      const clampedX = clamp(offsetRef.current.x, minX, maxX);
      const clampedY = clamp(offsetRef.current.y, minY, maxY);
      offsetRef.current = { x: clampedX, y: clampedY };
      pan.setValue({ x: clampedX, y: clampedY });
    },
    [insets.bottom, insets.left, insets.right, insets.top, pan, windowHeight, windowWidth],
  );

  useEffect(() => {
    syncBoundsAndClamp(pillSizeRef.current.width, pillSizeRef.current.height);
  }, [syncBoundsAndClamp]);

  const handlePillLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      if (
        width > 0 &&
        height > 0 &&
        (Math.abs(width - pillSizeRef.current.width) > 2 ||
          Math.abs(height - pillSizeRef.current.height) > 2)
      ) {
        pillSizeRef.current = { width, height };
        syncBoundsAndClamp(width, height);
      }
    },
    [syncBoundsAndClamp],
  );

  const dragStartRef = useRef({ x: initialLeft, y: initialTop });
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5,
        onPanResponderGrant: () => {
          dragStartRef.current = { ...offsetRef.current };
        },
        onPanResponderMove: (_evt, gesture) => {
          const { minX, maxX, minY, maxY } = boundsRef.current;
          const nextX = clamp(dragStartRef.current.x + gesture.dx, minX, maxX);
          const nextY = clamp(dragStartRef.current.y + gesture.dy, minY, maxY);
          offsetRef.current = { x: nextX, y: nextY };
          pan.setValue({ x: nextX, y: nextY });
        },
        onPanResponderRelease: (_evt, gesture) => {
          const { minX, maxX, minY, maxY } = boundsRef.current;
          const nextX = clamp(dragStartRef.current.x + gesture.dx, minX, maxX);
          const nextY = clamp(dragStartRef.current.y + gesture.dy, minY, maxY);
          offsetRef.current = { x: nextX, y: nextY };
          pan.setValue({ x: nextX, y: nextY });
        },
      }),
    [pan],
  );

  const sampleOnce = useCallback(async (force = false) => {
    if (isSamplingRef.current) return;
    if (!force && Platform.OS === 'ios' && isIosScrollPaused()) return;
    isSamplingRef.current = true;
    try {
      const next = await collectLiveRamSample({ force });
      if (isMountedRef.current) {
        setSnapshot(next);
      }
    } catch {
      // Keep last valid sample gracefully.
    } finally {
      isSamplingRef.current = false;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const unsubscribe = subscribeMemoryDiagnosticsSnapshot((next) => {
      if (isMountedRef.current) {
        setSnapshot(next);
      }
    });
    return () => {
      isMountedRef.current = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      setIsAppActive(state === 'active');
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!isAppActive) {
      return;
    }
    void sampleOnce(true);
    const intervalId = setInterval(() => {
      void sampleOnce(false);
    }, LIVE_OVERLAY_POLL_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [isAppActive, sampleOnce]);

  const handleClose = useCallback(() => {
    setEnabled(false);
  }, [setEnabled]);

  const sessionStats = getLiveRamSessionStats();
  const healthColor = snapshot ? HEALTH_DOT_COLORS[snapshot.health] : '#10B981';
  const ramValue = formatMemoryBytes(snapshot?.native.appMemoryBytes ?? null);
  const jsValue = formatMemoryBytes(snapshot?.hermes.allocatedBytes ?? null);
  const peakValue = formatMemoryBytes(sessionStats.peakAppMemoryBytes);
  const sharePct = snapshot?.native.appShareOfDeviceRamPct ?? null;
  const clockLabel = formatLiveClockTime(snapshot?.capturedAtMs ?? null);

  const secondaryParts: string[] = [];
  if (sessionStats.peakAppMemoryBytes !== null) {
    secondaryParts.push(`Peak ${peakValue}`);
  }
  if (sharePct !== null) {
    secondaryParts.push(`${formatMemoryPercent(sharePct)} RAM`);
  }
  if (clockLabel !== '—') {
    secondaryParts.push(clockLabel);
  }
  const secondaryLine = secondaryParts.join(' · ');

  return (
    <View pointerEvents="box-none" style={styles.root}>
      <Animated.View
        onLayout={handlePillLayout}
        style={[
          styles.pillContainer,
          {
            transform: pan.getTranslateTransform(),
          },
        ]}
        {...panResponder.panHandlers}
      >
        <View style={styles.contentColumn}>
          <View style={styles.primaryRow}>
            <View style={[styles.liveDot, { backgroundColor: healthColor }]} />
            <Text style={styles.primaryText} numberOfLines={1}>
              RAM {ramValue} · JS {jsValue}
            </Text>
          </View>
          {secondaryLine.length > 0 ? (
            <Text style={styles.secondaryText} numberOfLines={1}>
              {secondaryLine}
            </Text>
          ) : null}
        </View>

        <Pressable
          onPress={handleClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Close live RAM monitor"
          style={styles.closeButton}
        >
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </Animated.View>
    </View>
  );
});

/**
 * Floating draggable Live Running RAM Monitor mounted at root level.
 * Short-circuits before any hooks or timers when disabled (`enabled === false`).
 */
export const LiveRamOverlay = memo(function LiveRamOverlay() {
  const enabled = useLiveRamOverlayState((state) => state.enabled);
  if (!enabled) {
    return null;
  }
  return <LiveRamOverlayActive />;
});

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 24,
  },
  pillContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(15, 23, 42, 0.90)',
    borderWidth: 1,
    borderColor: 'rgba(148, 163, 184, 0.28)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 10,
  },
  contentColumn: {
    flexShrink: 1,
  },
  primaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  primaryText: {
    color: '#F8FAFC',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: TABULAR_NUMS,
  },
  secondaryText: {
    color: '#94A3B8',
    fontSize: FONT_SIZE.micro,
    marginTop: 1,
    marginLeft: 13,
    fontVariant: TABULAR_NUMS,
  },
  closeButton: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: '#E2E8F0',
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});
