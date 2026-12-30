import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { FONT_SIZE, FONT_WEIGHT, LINE_HEIGHT, TABULAR_NUMS, TEXT_METRICS } from '../../../ui/theme/typography';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  formatUpdateIntervalLabel,
  getSupportedUpdateIntervals,
  ORDERED_UPDATE_INTERVALS,
} from '../aggregation';
import { triggerReplayHapticImpact, triggerReplayHapticSelection } from '../haptics';
import {
  REPLAY_ENTER_DURATION_MS,
  REPLAY_PILL_HIDDEN_TRANSLATE_Y,
  useReplayModalCardAnimation,
} from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import {
  REPLAY_SPEED_OPTIONS,
  type ReplaySpeed,
  type ReplayTimeframe,
  type ReplayUpdateInterval,
} from '../types';
import { useReplayStore } from '../useReplayStore';

export interface ReplayToolbarProps {
  panelId: string;
  timeframe: ReplayTimeframe;
  showSyncAllCharts?: boolean;
  onDismissPopoversRef?: React.MutableRefObject<(() => boolean) | null>;
  keepMountedWhileExiting?: boolean;
}

type SheetKind = 'start' | 'speed' | 'interval' | null;

const SPEED_RATE_SHORT: Record<ReplaySpeed, string> = {
  0.1: '1 / 10s',
  0.25: '1 / 4s',
  0.5: '1 / 2s',
  1: '1 / sec',
  2: '2 / sec',
  3: '3 / sec',
  5: '5 / sec',
  10: '10 / sec',
  30: '30 / sec',
};

function formatUtcCursorShort(cursorSec: number | null): string {
  if (cursorSec === null || !Number.isFinite(cursorSec) || cursorSec <= 0) {
    return '--';
  }
  const d = new Date(Math.floor(cursorSec) * 1_000);
  const mon = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mon}/${day} ${hh}:${mm}`;
}

/**
 * Isolated throttled UTC cursor readout so ReplayToolbar itself NEVER re-renders on playback ticks!
 */
const ReplayCursorChip: React.FC<{ pillBg: string; textMuted: string }> = React.memo(
  ({ pillBg, textMuted }) => {
    const [cursorSec, setCursorSec] = useState<number | null>(
      () => useReplayStore.getState().cursorSec,
    );

    useEffect(() => {
      let lastEmitMs = 0;
      let pendingTimer: ReturnType<typeof setTimeout> | null = null;

      const push = (val: number | null) => {
        lastEmitMs = Date.now();
        setCursorSec((prev) => (prev === val ? prev : val));
      };

      push(useReplayStore.getState().cursorSec);

      const unsub = useReplayStore.subscribe((state) => {
        const throttleMs = state.status === 'playing' && state.speed >= 5 ? 120 : 0;
        const elapsed = Date.now() - lastEmitMs;
        if (throttleMs === 0 || elapsed >= throttleMs) {
          if (pendingTimer !== null) {
            clearTimeout(pendingTimer);
            pendingTimer = null;
          }
          push(state.cursorSec);
        } else if (pendingTimer === null) {
          pendingTimer = setTimeout(() => {
            pendingTimer = null;
            push(useReplayStore.getState().cursorSec);
          }, throttleMs - elapsed);
        }
      });

      return () => {
        unsub();
        if (pendingTimer !== null) clearTimeout(pendingTimer);
      };
    }, []);

    if (cursorSec === null) return null;

    return (
      <View style={[styles.cursorBadge, { backgroundColor: pillBg }]}>
        <Text style={[styles.cursorText, styles.tabular, { color: textMuted }]}>
          {formatUtcCursorShort(cursorSec)}
        </Text>
      </View>
    );
  },
);

export const ReplayToolbar: React.FC<ReplayToolbarProps> = React.memo(({
  panelId,
  timeframe,
  showSyncAllCharts = false,
  onDismissPopoversRef,
  keepMountedWhileExiting = false,
}) => {
  const isDark = useIsDarkTheme();
  const palette = getReplayPalette(isDark);
  const insets = useSafeAreaInsets();

  const activePanelId = useReplayStore((s) => s.activePanelId);
  const status = useReplayStore((s) => s.status);
  const speed = useReplayStore((s) => s.speed);
  const updateInterval = useReplayStore((s) => s.updateInterval);
  const autoSelectInterval = useReplayStore((s) => s.autoSelectInterval);
  const availableIntervals = useReplayStore((s) => s.availableIntervals);
  const canStepBack = useReplayStore((s) => s.canStepBack);
  const toolbarCollapsed = useReplayStore((s) => s.toolbarCollapsed);
  const syncAllCharts = useReplayStore((s) => s.syncAllCharts);

  const enterSelectionMode = useReplayStore((s) => s.enterSelectionMode);
  const setDatePickerOpen = useReplayStore((s) => s.setDatePickerOpen);
  const selectFirstAvailableDay = useReplayStore((s) => s.selectFirstAvailableDay);
  const selectRandomBar = useReplayStore((s) => s.selectRandomBar);
  const togglePlayPause = useReplayStore((s) => s.togglePlayPause);
  const stepForward = useReplayStore((s) => s.stepForward);
  const stepBack = useReplayStore((s) => s.stepBack);
  const setSpeed = useReplayStore((s) => s.setSpeed);
  const setUpdateInterval = useReplayStore((s) => s.setUpdateInterval);
  const setAutoSelectInterval = useReplayStore((s) => s.setAutoSelectInterval);
  const jumpToRealtime = useReplayStore((s) => s.jumpToRealtime);
  const requestExitReplay = useReplayStore((s) => s.requestExitReplay);
  const setToolbarCollapsed = useReplayStore((s) => s.setToolbarCollapsed);
  const setSyncAllCharts = useReplayStore((s) => s.setSyncAllCharts);

  const [openSheet, setOpenSheet] = useState<SheetKind>(null);
  const [renderedSheet, setRenderedSheet] = useState<SheetKind>(null);
  const [startLabelMode, setStartLabelMode] = useState<'bar' | 'date'>('bar');

  useEffect(() => {
    if (openSheet !== null) {
      setRenderedSheet(openSheet);
    }
  }, [openSheet]);

  const {
    mounted: sheetMounted,
    backdropOpacity: sheetBackdropOpacity,
    contentAnimatedStyle: sheetCardAnimatedStyle,
  } = useReplayModalCardAnimation(openSheet !== null, 'sheet');

  useEffect(() => {
    if (!sheetMounted && openSheet === null) {
      setRenderedSheet(null);
    }
  }, [openSheet, sheetMounted]);

  // Smooth native-driver settle when toggling between expanded toolbar and collapsed pill.
  const collapseProgress = useRef(new Animated.Value(1)).current;
  const collapseAnimRef = useRef<Animated.CompositeAnimation | null>(null);
  const prevCollapsedRef = useRef(toolbarCollapsed);

  useEffect(() => {
    if (prevCollapsedRef.current === toolbarCollapsed) return;
    prevCollapsedRef.current = toolbarCollapsed;
    collapseAnimRef.current?.stop();
    collapseProgress.setValue(0);
    const anim = Animated.timing(collapseProgress, {
      toValue: 1,
      duration: REPLAY_ENTER_DURATION_MS,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    collapseAnimRef.current = anim;
    anim.start(({ finished }) => {
      if (finished && collapseAnimRef.current === anim) {
        collapseAnimRef.current = null;
      }
    });
  }, [collapseProgress, toolbarCollapsed]);

  useEffect(() => () => {
    collapseAnimRef.current?.stop();
    collapseAnimRef.current = null;
  }, []);

  const collapseAnimatedStyle = useMemo(
    () => ({
      opacity: collapseProgress,
      transform: [
        {
          translateY: collapseProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_PILL_HIDDEN_TRANSLATE_Y, 0],
          }),
        },
      ],
    }),
    [collapseProgress],
  );

  if (onDismissPopoversRef) {
    onDismissPopoversRef.current = () => {
      if (openSheet !== null) {
        setOpenSheet(null);
        return true;
      }
      return false;
    };
  }

  const concreteIntervals = useMemo(() => {
    const source: readonly ReplayUpdateInterval[] =
      availableIntervals.length > 0
        ? availableIntervals
        : getSupportedUpdateIntervals([timeframe]);
    const allowed = new Set<ReplayUpdateInterval>(source);
    return ORDERED_UPDATE_INTERVALS.filter((item) => allowed.has(item));
  }, [availableIntervals, timeframe]);

  const isVisible = (activePanelId === panelId && status !== 'idle') || keepMountedWhileExiting;
  if (!isVisible) return null;

  const isSelecting = status === 'selecting';
  const isBuffering = status === 'buffering';
  const isPlaying = status === 'playing';
  const playbackDisabled = isSelecting || isBuffering;
  const isWeeklyOrMonthly = timeframe === 'W1' || timeframe === 'MN';

  const currentIntervalLabel = formatUpdateIntervalLabel(
    autoSelectInterval ? 'auto' : updateInterval,
    timeframe,
  );
  const effectiveAutoLabel = formatUpdateIntervalLabel('auto', timeframe);

  const speedIdx = REPLAY_SPEED_OPTIONS.indexOf(speed);
  const stepSpeed = (delta: -1 | 1) => {
    const curIdx = speedIdx >= 0 ? speedIdx : 3;
    const nextIdx = Math.max(0, Math.min(REPLAY_SPEED_OPTIONS.length - 1, curIdx + delta));
    const nextSpeed = REPLAY_SPEED_OPTIONS[nextIdx];
    if (nextSpeed !== speed) {
      triggerReplayHapticSelection();
      setSpeed(nextSpeed);
    }
  };

  const surfaceBg = palette.toolbarBg;
  const sheetBg = palette.sheetBg;
  const borderCol = palette.border;
  const borderSubtle = palette.borderSubtle;
  const textPrimary = palette.textPrimary;
  const textSecondary = palette.textSecondary;
  const textMuted = palette.textMuted;
  const pillBg = palette.controlBg;
  const accent = palette.accent;
  const accentSoft = palette.accentSoft;
  const accentBorder = palette.accentBorder;

  if (toolbarCollapsed) {
    return (
      <Animated.View
        needsOffscreenAlphaCompositing={false}
        style={[styles.collapsedWrap, collapseAnimatedStyle]}
        pointerEvents="box-none"
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Expand Replay toolbar"
          onPress={() => {
            triggerReplayHapticSelection();
            setToolbarCollapsed(false);
          }}
          style={[
            styles.collapsedPill,
            { backgroundColor: sheetBg, borderColor: borderCol },
          ]}
        >
          <Ionicons name="play-back" size={14} color={accent} />
          <Text style={[styles.collapsedText, { color: textPrimary }]}>Replay ▲</Text>
        </Pressable>
      </Animated.View>
    );
  }

  const activeSheetKind = openSheet ?? renderedSheet;

  return (
    <>
      <Animated.View
        needsOffscreenAlphaCompositing={false}
        style={[
          styles.toolbarContainer,
          { backgroundColor: surfaceBg, borderColor: borderCol },
          collapseAnimatedStyle,
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.toolbarScrollContent}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
          {/* Start-Mode Split Button */}
          <View style={[styles.splitGroup, { backgroundColor: pillBg, borderColor: borderSubtle }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={startLabelMode === 'date' ? 'Select date' : 'Select bar'}
              onPress={() => {
                triggerReplayHapticImpact('light');
                if (startLabelMode === 'date') {
                  setDatePickerOpen(true);
                } else {
                  enterSelectionMode();
                }
              }}
              style={[
                styles.splitMainBtn,
                isSelecting && { backgroundColor: accentSoft },
              ]}
            >
              <Ionicons
                name={startLabelMode === 'date' ? 'calendar-outline' : 'cut-outline'}
                size={14}
                color={isSelecting ? accent : textPrimary}
              />
              <Text
                style={[
                  styles.pillLabel,
                  { color: isSelecting ? accent : textPrimary },
                ]}
              >
                {startLabelMode === 'date' ? 'Date' : 'Bar'}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose replay start mode"
              onPress={() => {
                triggerReplayHapticSelection();
                setOpenSheet('start');
              }}
              hitSlop={4}
              style={[styles.splitChevronBtn, { borderLeftColor: borderSubtle }]}
            >
              <Ionicons name="chevron-down" size={13} color={textMuted} />
            </Pressable>
          </View>

          {/* Step Back */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Step back one bar"
            disabled={playbackDisabled || !canStepBack}
            onPress={() => {
              triggerReplayHapticImpact('light');
              void stepBack();
            }}
            hitSlop={4}
            style={[
              styles.iconBtn,
              { opacity: playbackDisabled || !canStepBack ? 0.35 : 1 },
            ]}
          >
            <Ionicons name="play-skip-back" size={16} color={textPrimary} />
          </Pressable>

          {/* Play / Pause */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? 'Pause replay' : 'Play replay'}
            disabled={isSelecting || status === 'ended'}
            onPress={() => {
              triggerReplayHapticImpact('medium');
              togglePlayPause();
            }}
            hitSlop={4}
            style={[
              styles.playBtn,
              {
                backgroundColor: accent,
                opacity: isSelecting || status === 'ended' ? 0.45 : 1,
              },
            ]}
          >
            {isBuffering ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name={isPlaying ? 'pause' : 'play'} size={16} color="#FFFFFF" />
            )}
          </Pressable>

          {/* Step Forward */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Step forward one bar"
            disabled={playbackDisabled || status === 'ended'}
            onPress={() => {
              triggerReplayHapticImpact('light');
              void stepForward();
            }}
            hitSlop={4}
            style={[
              styles.iconBtn,
              { opacity: playbackDisabled || status === 'ended' ? 0.35 : 1 },
            ]}
          >
            <Ionicons name="play-skip-forward" size={16} color={textPrimary} />
          </Pressable>

          {/* Speed Selector Pill */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Replay speed ${speed}x`}
            onPress={() => {
              triggerReplayHapticSelection();
              setOpenSheet('speed');
            }}
            style={[
              styles.pillBtn,
              {
                backgroundColor: openSheet === 'speed' ? accentSoft : pillBg,
                borderColor: openSheet === 'speed' ? accentBorder : borderSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.pillLabel,
                styles.tabular,
                { color: openSheet === 'speed' ? accent : textPrimary },
              ]}
            >
              {speed}x
            </Text>
            <Ionicons
              name="chevron-down"
              size={13}
              color={openSheet === 'speed' ? accent : textMuted}
            />
          </Pressable>

          {/* Update Interval Pill */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Update interval ${currentIntervalLabel}`}
            onPress={() => {
              triggerReplayHapticSelection();
              setOpenSheet('interval');
            }}
            style={[
              styles.pillBtn,
              {
                backgroundColor: openSheet === 'interval' ? accentSoft : pillBg,
                borderColor: openSheet === 'interval' ? accentBorder : borderSubtle,
              },
            ]}
          >
            <Text
              style={[
                styles.pillLabel,
                styles.tabular,
                { color: openSheet === 'interval' ? accent : textPrimary },
              ]}
            >
              {currentIntervalLabel}
            </Text>
            <Ionicons
              name="chevron-down"
              size={13}
              color={openSheet === 'interval' ? accent : textMuted}
            />
          </Pressable>

          {/* Isolated UTC Cursor Readout */}
          <ReplayCursorChip pillBg={pillBg} textMuted={textMuted} />

          {/* Sync All Charts (Tablet / Multi-Chart) */}
          {showSyncAllCharts ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Sync all charts"
              onPress={() => {
                triggerReplayHapticSelection();
                setSyncAllCharts(!syncAllCharts);
              }}
              style={[
                styles.iconBtn,
                syncAllCharts && { backgroundColor: accentSoft, borderRadius: 10 },
              ]}
            >
              <Ionicons
                name="sync-outline"
                size={18}
                color={syncAllCharts ? accent : textPrimary}
              />
            </Pressable>
          ) : null}

          {/* Jump to Real-Time */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to real-time"
            onPress={() => {
              triggerReplayHapticImpact('medium');
              jumpToRealtime();
            }}
            hitSlop={4}
            style={styles.iconBtn}
          >
            <Ionicons name="play-forward" size={16} color={textPrimary} />
          </Pressable>

          {/* Hide / Collapse Toolbar */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide replay toolbar"
            onPress={() => {
              triggerReplayHapticSelection();
              setToolbarCollapsed(true);
            }}
            hitSlop={4}
            style={styles.iconBtn}
          >
            <Ionicons name="chevron-down" size={16} color={textMuted} />
          </Pressable>

          {/* Exit Replay (X) */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Exit Bar Replay"
            onPress={() => {
              triggerReplayHapticImpact('light');
              requestExitReplay();
            }}
            hitSlop={4}
            style={styles.iconBtn}
          >
            <Ionicons name="close" size={18} color={palette.loss} />
          </Pressable>
        </ScrollView>
      </Animated.View>

      {/* Start Mode / Speed / Interval Bottom ActionSheet (matches native app ActionSheet) */}
      {sheetMounted && activeSheetKind !== null ? (
        <Modal
          {...OVERLAY_MODAL_PROPS}
          visible
          transparent
          animationType="none"
          onRequestClose={() => setOpenSheet(null)}
        >
        <View pointerEvents={openSheet !== null ? 'auto' : 'none'} style={styles.modalRoot}>
          <Animated.View
            pointerEvents="none"
            style={[
              styles.modalBackdrop,
              { backgroundColor: palette.sheetBackdrop, opacity: sheetBackdropOpacity },
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close replay options"
            style={styles.modalBackdrop}
            onPress={() => setOpenSheet(null)}
          />

          <Animated.View
            needsOffscreenAlphaCompositing={false}
            style={[
              styles.sheetCard,
              {
                backgroundColor: sheetBg,
                borderColor: borderCol,
                paddingBottom: Math.max(24, insets.bottom + 12),
                paddingLeft: insets.left,
                paddingRight: insets.right,
              },
              sheetCardAnimatedStyle,
            ]}
          >
            <View style={styles.sheetHandleWrap}>
              <View style={[styles.sheetHandle, { backgroundColor: palette.handleColor }]} />
            </View>

            {activeSheetKind === 'start' ? (
              <>
                <View style={[styles.sheetHeaderRow, { borderBottomColor: borderSubtle }]}>
                  <Text style={[styles.sheetHeading, { color: textPrimary }]}>
                    Select Starting Point
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                    onPress={() => setOpenSheet(null)}
                    hitSlop={8}
                    style={[styles.sheetCloseBtn, { backgroundColor: pillBg }]}
                  >
                    <Ionicons name="close" size={16} color={textSecondary} />
                  </Pressable>
                </View>

                <View style={styles.optionList}>
                  {[
                    {
                      key: 'bar',
                      icon: 'cut-outline' as const,
                      label: 'Select Bar on Chart',
                      sub: 'Tap any candle or drag the scissors line',
                      onPress: () => {
                        setStartLabelMode('bar');
                        setOpenSheet(null);
                        enterSelectionMode();
                      },
                    },
                    {
                      key: 'date',
                      icon: 'calendar-outline' as const,
                      label: 'Select Date & Time…',
                      sub: 'Jump directly to a specific UTC calendar date',
                      onPress: () => {
                        setStartLabelMode('date');
                        setOpenSheet(null);
                        setDatePickerOpen(true);
                      },
                    },
                    {
                      key: 'first',
                      icon: 'flag-outline' as const,
                      label: 'First Available Date',
                      sub: 'Start from the earliest cached historical bar',
                      onPress: () => {
                        setOpenSheet(null);
                        void selectFirstAvailableDay();
                      },
                    },
                    {
                      key: 'random',
                      icon: 'shuffle-outline' as const,
                      label: 'Random Bar',
                      sub: 'Blind backtesting from a random historical point',
                      onPress: () => {
                        setOpenSheet(null);
                        void selectRandomBar();
                      },
                    },
                  ].map((opt, idx, arr) => (
                    <Pressable
                      key={opt.key}
                      style={({ pressed }) => [
                        styles.optionRow,
                        idx < arr.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: borderSubtle,
                        },
                        pressed && { backgroundColor: palette.controlBg },
                      ]}
                      onPress={() => {
                        triggerReplayHapticImpact('light');
                        opt.onPress();
                      }}
                    >
                      <View style={[styles.optionIconBadge, { backgroundColor: accentSoft }]}>
                        <Ionicons name={opt.icon} size={16} color={accent} />
                      </View>
                      <View style={styles.optionTextCol}>
                        <Text style={[styles.sheetRowText, { color: textPrimary }]}>
                          {opt.label}
                        </Text>
                        <Text style={[styles.sheetRowSub, { color: textMuted }]}>
                          {opt.sub}
                        </Text>
                      </View>
                      <Ionicons name="chevron-forward" size={15} color={textMuted} />
                    </Pressable>
                  ))}
                </View>
              </>
            ) : null}

            {activeSheetKind === 'speed' ? (
              <>
                <View style={[styles.sheetHeaderRow, { borderBottomColor: borderSubtle }]}>
                  <View style={styles.sheetHeaderTitleGroup}>
                    <Text style={[styles.sheetHeading, { color: textPrimary }]}>
                      Playback Speed
                    </Text>
                    <Text style={[styles.sheetHeaderMeta, styles.tabular, { color: textMuted }]}>
                      {speed}x · {SPEED_RATE_SHORT[speed]}
                    </Text>
                  </View>
                  <View style={styles.speedStepGroup}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Decrease replay speed"
                      disabled={speedIdx <= 0}
                      onPress={() => stepSpeed(-1)}
                      style={[
                        styles.speedStepBtn,
                        {
                          backgroundColor: pillBg,
                          borderColor: borderSubtle,
                          opacity: speedIdx <= 0 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="remove" size={16} color={textPrimary} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Increase replay speed"
                      disabled={speedIdx >= REPLAY_SPEED_OPTIONS.length - 1}
                      onPress={() => stepSpeed(1)}
                      style={[
                        styles.speedStepBtn,
                        {
                          backgroundColor: pillBg,
                          borderColor: borderSubtle,
                          opacity: speedIdx >= REPLAY_SPEED_OPTIONS.length - 1 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Ionicons name="add" size={16} color={textPrimary} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Close"
                      onPress={() => setOpenSheet(null)}
                      hitSlop={8}
                      style={[styles.sheetCloseBtn, { backgroundColor: pillBg }]}
                    >
                      <Ionicons name="close" size={16} color={textSecondary} />
                    </Pressable>
                  </View>
                </View>

                {/* All 9 speeds visible at once in a clean 3x3 grid */}
                <View style={styles.speedGrid}>
                  {REPLAY_SPEED_OPTIONS.map((opt) => {
                    const selected = opt === speed;
                    return (
                      <Pressable
                        key={String(opt)}
                        accessibilityRole="button"
                        accessibilityLabel={`Set speed ${opt}x`}
                        accessibilityState={{ selected }}
                        onPress={() => {
                          triggerReplayHapticSelection();
                          setSpeed(opt);
                          setOpenSheet(null);
                        }}
                        style={[
                          styles.speedCell,
                          {
                            backgroundColor: selected ? accent : palette.inputBg,
                            borderColor: selected ? accent : borderSubtle,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.speedCellMain,
                            styles.tabular,
                            { color: selected ? '#FFFFFF' : textPrimary },
                          ]}
                        >
                          {opt}x
                        </Text>
                        <Text
                          style={[
                            styles.speedCellSub,
                            styles.tabular,
                            { color: selected ? 'rgba(255,255,255,0.86)' : textMuted },
                          ]}
                        >
                          {SPEED_RATE_SHORT[opt]}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}

            {activeSheetKind === 'interval' ? (
              <>
                <View style={[styles.sheetHeaderRow, { borderBottomColor: borderSubtle }]}>
                  <Text style={[styles.sheetHeading, { color: textPrimary }]}>
                    Update Interval
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close"
                    onPress={() => setOpenSheet(null)}
                    hitSlop={8}
                    style={[styles.sheetCloseBtn, { backgroundColor: pillBg }]}
                  >
                    <Ionicons name="close" size={16} color={textSecondary} />
                  </Pressable>
                </View>
                {!isWeeklyOrMonthly ? (
                  <View
                    style={[
                      styles.sheetSwitchCard,
                      { backgroundColor: palette.inputBg, borderColor: borderSubtle },
                    ]}
                  >
                    <View style={styles.optionTextCol}>
                      <Text style={[styles.sheetRowText, { color: textPrimary }]}>
                        Auto select interval
                      </Text>
                      <Text style={[styles.sheetRowSub, { color: textMuted }]}>
                        Matches chart timeframe ({effectiveAutoLabel})
                      </Text>
                    </View>
                    <Switch
                      value={autoSelectInterval}
                      onValueChange={(val) => {
                        triggerReplayHapticSelection();
                        setAutoSelectInterval(val);
                      }}
                      trackColor={{ false: palette.switchTrackOff, true: accent }}
                      thumbColor="#FFFFFF"
                    />
                  </View>
                ) : null}
                <ScrollView
                  style={styles.sheetListMax}
                  contentContainerStyle={styles.optionList}
                  keyboardShouldPersistTaps="always"
                  canCancelContentTouches={Platform.OS === 'ios'}
                >
                  {concreteIntervals.map((item, idx) => {
                    const selected = !autoSelectInterval && updateInterval === item;
                    return (
                      <Pressable
                        key={item}
                        style={[
                          styles.intervalRow,
                          {
                            backgroundColor: selected ? accentSoft : 'transparent',
                            borderBottomWidth: idx < concreteIntervals.length - 1 ? StyleSheet.hairlineWidth : 0,
                            borderBottomColor: borderSubtle,
                          },
                        ]}
                        onPress={() => {
                          triggerReplayHapticSelection();
                          setUpdateInterval(item);
                          setOpenSheet(null);
                        }}
                      >
                        <Text
                          style={[
                            styles.sheetRowText,
                            {
                              color: selected ? accent : textPrimary,
                              fontWeight: selected ? FONT_WEIGHT.semibold : FONT_WEIGHT.medium,
                            },
                          ]}
                        >
                          {formatUpdateIntervalLabel(item, timeframe)} ({item})
                        </Text>
                        {selected ? (
                          <Ionicons name="checkmark" size={17} color={accent} />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            ) : null}
          </Animated.View>
        </View>
      </Modal>
      ) : null}
    </>
  );
});

const IS_IOS = Platform.OS === 'ios';

const styles = StyleSheet.create({
  toolbarContainer: {
    borderTopWidth: 1,
    minHeight: IS_IOS ? 48 : 42,
    justifyContent: 'center',
  },
  toolbarScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: IS_IOS ? 12 : 6,
    paddingVertical: IS_IOS ? 6 : 4,
    gap: IS_IOS ? 8 : 5,
  },
  splitGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: IS_IOS ? 9 : 7,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    minHeight: 34,
  },
  splitMainBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 5 : 4,
    paddingHorizontal: IS_IOS ? 10 : 8,
    paddingVertical: 5,
    minHeight: 34,
  },
  splitChevronBtn: {
    width: IS_IOS ? 26 : 24,
    minHeight: 34,
    alignSelf: 'stretch',
    borderLeftWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtn: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: IS_IOS ? 9 : 7,
  },
  playBtn: {
    width: IS_IOS ? 36 : 34,
    height: IS_IOS ? 36 : 34,
    borderRadius: IS_IOS ? 18 : 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 4 : 3,
    minHeight: 34,
    paddingVertical: 5,
    paddingHorizontal: IS_IOS ? 10 : 8,
    borderRadius: IS_IOS ? 9 : 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  pillLabel: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  cursorBadge: {
    minHeight: IS_IOS ? 30 : 28,
    paddingVertical: 4,
    paddingHorizontal: IS_IOS ? 9 : 7,
    borderRadius: IS_IOS ? 8 : 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cursorText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  tabular: {
    fontVariant: TABULAR_NUMS,
  },
  collapsedWrap: {
    alignItems: 'center',
    paddingVertical: IS_IOS ? 6 : 3,
  },
  collapsedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: IS_IOS ? 34 : 30,
    paddingVertical: 4,
    paddingHorizontal: IS_IOS ? 14 : 12,
    borderRadius: IS_IOS ? 17 : 15,
    borderWidth: 1,
    elevation: 3,
  },
  collapsedText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    ...TEXT_METRICS,
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFillObject,
  },
  sheetCard: {
    borderTopLeftRadius: IS_IOS ? 20 : 16,
    borderTopRightRadius: IS_IOS ? 20 : 16,
    borderTopWidth: 1,
    paddingBottom: 18,
    maxHeight: '72%',
    zIndex: 2,
    overflow: 'hidden',
  },
  sheetHandleWrap: {
    alignItems: 'center',
    paddingTop: IS_IOS ? 10 : 6,
    paddingBottom: IS_IOS ? 6 : 4,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: IS_IOS ? 16 : 14,
    paddingTop: IS_IOS ? 6 : 4,
    paddingBottom: IS_IOS ? 12 : 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetHeaderTitleGroup: {
    gap: 1,
  },
  sheetHeading: {
    fontSize: FONT_SIZE.lg,
    lineHeight: LINE_HEIGHT.lg,
    fontWeight: FONT_WEIGHT.semibold,
    letterSpacing: -0.15,
    ...TEXT_METRICS,
  },
  sheetHeaderMeta: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  sheetCloseBtn: {
    width: IS_IOS ? 30 : 28,
    height: IS_IOS ? 30 : 28,
    borderRadius: IS_IOS ? 15 : 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionList: {
    paddingTop: IS_IOS ? 4 : 2,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: IS_IOS ? 16 : 14,
    paddingVertical: IS_IOS ? 12 : 10,
    gap: IS_IOS ? 12 : 10,
  },
  optionIconBadge: {
    width: IS_IOS ? 34 : 30,
    height: IS_IOS ? 34 : 30,
    borderRadius: IS_IOS ? 10 : 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  optionTextCol: {
    flex: 1,
    minWidth: 0,
    gap: IS_IOS ? 2 : 1,
  },
  speedStepGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: IS_IOS ? 8 : 6,
  },
  speedStepBtn: {
    width: IS_IOS ? 30 : 28,
    height: IS_IOS ? 30 : 28,
    borderRadius: IS_IOS ? 8 : 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: IS_IOS ? 16 : 12,
    paddingTop: IS_IOS ? 12 : 10,
    gap: IS_IOS ? 8 : 6,
  },
  speedCell: {
    width: IS_IOS ? '31.2%' : '31.6%',
    minHeight: IS_IOS ? 48 : 44,
    borderRadius: IS_IOS ? 10 : 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: IS_IOS ? 8 : 6,
    paddingHorizontal: 4,
  },
  speedCellMain: {
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.semibold,
    ...TEXT_METRICS,
  },
  speedCellSub: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 1,
    ...TEXT_METRICS,
  },
  sheetListMax: {
    maxHeight: IS_IOS ? 300 : 280,
  },
  intervalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: IS_IOS ? 46 : 42,
    paddingHorizontal: IS_IOS ? 16 : 14,
  },
  sheetRowText: {
    fontSize: FONT_SIZE.base,
    lineHeight: LINE_HEIGHT.md,
    fontWeight: FONT_WEIGHT.medium,
    ...TEXT_METRICS,
  },
  sheetRowSub: {
    fontSize: FONT_SIZE.sm,
    lineHeight: LINE_HEIGHT.sm,
    fontWeight: FONT_WEIGHT.regular,
    ...TEXT_METRICS,
  },
  sheetSwitchCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: IS_IOS ? 16 : 12,
    marginTop: IS_IOS ? 12 : 10,
    marginBottom: IS_IOS ? 6 : 4,
    paddingHorizontal: IS_IOS ? 14 : 12,
    paddingVertical: IS_IOS ? 10 : 8,
    borderRadius: IS_IOS ? 10 : 8,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
});
