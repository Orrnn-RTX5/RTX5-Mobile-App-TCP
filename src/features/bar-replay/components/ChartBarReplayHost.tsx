import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, AppState, BackHandler, Platform, StyleSheet, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useIsDarkTheme } from '../../../state/themeMode';
import {
  computeReplaySolidDockHeight,
  IOS_MAX_HARDWARE_BOTTOM_INSET,
  IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT,
  IOS_REPLAY_TOOLBAR_DOCK_HEIGHT,
  IOS_REPLAY_TRADING_HANDLE_HEIGHT,
  REPLAY_INLINE_TRADE_ROW_HEIGHT,
  REPLAY_QUICK_TRADE_HEIGHT,
  REPLAY_TOOLBAR_DOCK_HEIGHT,
  REPLAY_TRADING_HANDLE_HEIGHT,
  resolveReplayBottomInsetOffset,
  resolveReplayInlineTradeRowHeight,
  resolveReplayToolbarDockHeight,
  resolveReplayTradingHandleHeight,
  resolveReplayTradingSheetHeights,
} from '../dockLayout';
import { isReplayTradingEnabled } from '../flags';
import { REPLAY_DOCK_HIDDEN_TRANSLATE_Y, useReplayPresenceAnimation } from '../replayMotion';
import { getReplayPalette } from '../replayTheme';
import type { ReplayTimeframe, SimulatedPosition } from '../types';
import { selectIsReplayActive, useReplayStore } from '../useReplayStore';
import { ReplayBarSelectorOverlay } from './ReplayBarSelectorOverlay';
import { ReplayDatePickerModal } from './ReplayDatePickerModal';
import { ReplayExitConfirmModal } from './ReplayExitConfirmModal';
import { ReplayResumeModal } from './ReplayResumeModal';
import { ReplaySessionSummaryModal } from './ReplaySessionSummaryModal';
import { ReplayStatusBadge } from './ReplayStatusBadge';
import { ReplayToolbar } from './ReplayToolbar';
import { ReplaySlTpEditModal } from './ReplayTradeOverlays';
import { ReplayTradingSheet } from './ReplayTradingSheet';

export {
  computeReplaySolidDockHeight,
  IOS_MAX_HARDWARE_BOTTOM_INSET,
  IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT,
  IOS_REPLAY_TOOLBAR_DOCK_HEIGHT,
  IOS_REPLAY_TRADING_HANDLE_HEIGHT,
  REPLAY_INLINE_TRADE_ROW_HEIGHT,
  REPLAY_QUICK_TRADE_HEIGHT,
  REPLAY_TOOLBAR_DOCK_HEIGHT,
  REPLAY_TRADING_HANDLE_HEIGHT,
  resolveReplayBottomInsetOffset,
  resolveReplayInlineTradeRowHeight,
  resolveReplayToolbarDockHeight,
  resolveReplayTradingHandleHeight,
  resolveReplayTradingSheetHeights,
};

export interface ReplayDockLayoutSpacerProps {
  panelId: string;
  bottomInsetOffset: number;
}

/**
 * Reserves the exact height of the solid docked Bar Replay bar below the chart WebView
 * so the chart's bottom time axis remains fully visible right above the Replay dock,
 * while expanding the Paper Trading Sheet still overlays cleanly without resizing the chart.
 *
 * Subscribes only to low-frequency layout flags (zero per-tick re-renders during playback).
 */
export const ReplayDockLayoutSpacer: React.FC<ReplayDockLayoutSpacerProps> = React.memo(({
  panelId,
  bottomInsetOffset,
}) => {
  const isDark = useIsDarkTheme();
  const isReplayActive = useReplayStore(selectIsReplayActive);
  const activePanelId = useReplayStore((s) => s.activePanelId);
  const toolbarCollapsed = useReplayStore((s) => s.toolbarCollapsed);

  if (!isReplayActive || activePanelId !== panelId) {
    return null;
  }

  const height = computeReplaySolidDockHeight({
    toolbarCollapsed,
    tradingEnabled: isReplayTradingEnabled(),
    bottomInsetOffset,
    platform: Platform.OS,
  });

  if (height <= 0) return null;

  const palette = getReplayPalette(isDark);

  return (
    <View
      pointerEvents="none"
      testID="replay-dock-layout-spacer"
      style={{
        height,
        backgroundColor: palette.dockBg,
      }}
    />
  );
});

export interface ChartBarReplayHostProps {
  panelId: string;
  chartSymbol: string;
  chartTimeframe: ReplayTimeframe;
  chartWidth: number;
  chartHeight: number;
  topInsetOffset?: number;
  bottomInsetOffset: number;
  /** Height of the inline bottom Buy/Sell bar when mounted below the chart (0 when at top or hidden). */
  bottomQuickTradeHeight?: number;
  showSyncAllCharts?: boolean;
  /** Whether the hosting Chart screen is currently focused; losing focus pauses active playback. */
  isScreenFocused?: boolean;
  onQueryTimeAtX: (x: number, commit?: boolean) => void;
  onCommitCutTime: (timeSec: number) => void;
}

/**
 * Unified mobile Bar Replay overlay & lifecycle host mounted inside ChartScreen.native.
 *
 * Performance guarantee:
 * - Does NOT subscribe to per-tick fields (`simQuote`, `candles`, `cursorSec`, `simPositions`),
 *   so this host and its children have ZERO unnecessary re-renders during playback (even at 30x!).
 */
export const ChartBarReplayHost: React.FC<ChartBarReplayHostProps> = React.memo(({
  panelId,
  chartSymbol,
  chartTimeframe,
  chartWidth,
  chartHeight,
  topInsetOffset = 56,
  bottomInsetOffset,
  bottomQuickTradeHeight = 0,
  showSyncAllCharts = false,
  isScreenFocused = true,
  onQueryTimeAtX,
  onCommitCutTime,
}) => {
  const isReplayActive = useReplayStore(selectIsReplayActive);
  const activePanelId = useReplayStore((s) => s.activePanelId);
  const toolbarCollapsed = useReplayStore((s) => s.toolbarCollapsed);
  const replaySymbol = useReplayStore((s) => s.symbol);
  const replayTimeframe = useReplayStore((s) => s.timeframe);
  const simSymbolSnapshot = useReplayStore((s) => s.simSymbolSnapshot);
  const simModifyPosition = useReplayStore((s) => s.simModifyPosition);
  const pause = useReplayStore((s) => s.pause);
  const saveCursorSnapshotNow = useReplayStore((s) => s.saveCursorSnapshotNow);
  const handleSymbolChanged = useReplayStore((s) => s.handleSymbolChanged);
  const emitNotice = useReplayStore((s) => s.emitNotice);

  const [editingPosition, setEditingPosition] = useState<SimulatedPosition | null>(null);
  const dismissToolbarPopoversRef = useRef<(() => boolean) | null>(null);
  const prevConnectedRef = useRef<boolean | null>(null);

  const isOwnedByPanel = isReplayActive && activePanelId === panelId;
  const { mounted: dockMounted, progress: dockProgress } = useReplayPresenceAnimation(isOwnedByPanel);

  const dockAnimatedStyle = useMemo(
    () => ({
      opacity: dockProgress,
      transform: [
        {
          translateY: dockProgress.interpolate({
            inputRange: [0, 1],
            outputRange: [REPLAY_DOCK_HIDDEN_TRANSLATE_Y, 0],
          }),
        },
      ],
    }),
    [dockProgress],
  );

  // 1. Auto-exit cleanly when user switches chart symbol during active replay
  useEffect(() => {
    if (!isOwnedByPanel || !replaySymbol) return;
    if (chartSymbol.trim().toUpperCase() !== replaySymbol.trim().toUpperCase()) {
      handleSymbolChanged(chartSymbol);
    }
  }, [isOwnedByPanel, replaySymbol, chartSymbol, handleSymbolChanged]);

  // 2. AppState -> auto-pause & save cursor on background / inactive
  useEffect(() => {
    if (!isOwnedByPanel) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        const cur = useReplayStore.getState();
        if (cur.status === 'playing' || cur.status === 'buffering') {
          pause();
        }
        void saveCursorSnapshotNow();
      }
    });
    return () => sub.remove();
  }, [isOwnedByPanel, pause, saveCursorSnapshotNow]);

  // 2b. Pause playback & persist cursor whenever the Chart tab loses focus (tab switch / stack push)
  useEffect(() => {
    if (!isOwnedByPanel || isScreenFocused) return;
    const cur = useReplayStore.getState();
    if (cur.status === 'playing' || cur.status === 'buffering') {
      pause();
      void saveCursorSnapshotNow();
    }
  }, [isOwnedByPanel, isScreenFocused, pause, saveCursorSnapshotNow]);

  // 3. NetInfo -> keep buffered replay alive offline; surface retryable warning if offline during buffering
  useEffect(() => {
    if (!isOwnedByPanel) {
      prevConnectedRef.current = null;
      return;
    }
    const unsub = NetInfo.addEventListener((net) => {
      const isConnected = net.isConnected !== false && net.isInternetReachable !== false;
      if (prevConnectedRef.current === true && !isConnected) {
        const curStatus = useReplayStore.getState().status;
        if (curStatus === 'buffering' || curStatus === 'error') {
          emitNotice({
            kind: 'warning',
            message: 'Offline: buffered bars remain playable; reconnect to load more history.',
            placement: 'top',
          });
        }
      }
      prevConnectedRef.current = isConnected;
    });
    return () => unsub();
  }, [isOwnedByPanel, emitNotice]);

  // 4. Android Hardware BackHandler priority stack:
  //    SL/TP modal -> Toolbar popovers -> Date/Exit/Resume/Summary modals -> TradingSheet -> Cancel selection -> Exit Confirm
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (editingPosition) {
        setEditingPosition(null);
        return true;
      }

      if (dismissToolbarPopoversRef.current?.()) {
        return true;
      }

      const st = useReplayStore.getState();
      if (st.datePickerOpen) {
        st.setDatePickerOpen(false);
        return true;
      }
      if (st.exitConfirmOpen) {
        st.setExitConfirmOpen(false);
        return true;
      }
      if (st.resumePromptSession) {
        st.startNewSession();
        return true;
      }
      if (st.summaryModal) {
        st.dismissSummaryModal();
        return true;
      }
      if (!st.activePanelId || st.activePanelId !== panelId || st.status === 'idle') {
        return false;
      }
      if (st.tradingSheetExpanded) {
        st.setTradingSheetExpanded(false);
        return true;
      }
      if (st.status === 'selecting') {
        if (st.cursorSec !== null) {
          st.pause();
        } else {
          st.exitReplay({ saveSession: false, showSummary: false });
        }
        return true;
      }
      st.requestExitReplay();
      return true;
    });
    return () => sub.remove();
  }, [editingPosition, panelId]);

  const effectiveTimeframe = replayTimeframe ?? chartTimeframe;
  const tradingEnabled = isReplayTradingEnabled();
  const safeBottomInset =
    Number.isFinite(bottomInsetOffset) && bottomInsetOffset > 0 ? bottomInsetOffset : 0;
  const safeBottomTradeHeight =
    Number.isFinite(bottomQuickTradeHeight) && bottomQuickTradeHeight > 0
      ? bottomQuickTradeHeight
      : 0;
  const liveDockBottom = safeBottomTradeHeight + safeBottomInset;
  const lastActiveDockBottomRef = useRef(liveDockBottom);
  if (isOwnedByPanel) {
    lastActiveDockBottomRef.current = liveDockBottom;
  }
  const exitingDockBottomDelta = isOwnedByPanel ? 0 : lastActiveDockBottomRef.current - liveDockBottom;
  const solidDockHeight = computeReplaySolidDockHeight({
    toolbarCollapsed,
    tradingEnabled,
    bottomInsetOffset: safeBottomInset,
    platform: Platform.OS,
  });
  const selectorBottomOffset = solidDockHeight + safeBottomTradeHeight;
  const noticeBottomOffset = solidDockHeight + safeBottomTradeHeight + 12;

  return (
    <>
      {/* Chart-surface overlays (non-blocking box-none) */}
      <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <ReplayStatusBadge
          panelId={panelId}
          topOffset={topInsetOffset + 8}
          bottomOffset={noticeBottomOffset}
        />

        <ReplayBarSelectorOverlay
          panelId={panelId}
          chartWidth={chartWidth}
          chartHeight={chartHeight}
          onQueryTimeAtX={onQueryTimeAtX}
          onCommitCutTime={onCommitCutTime}
          topOffset={topInsetOffset}
          bottomOffset={selectorBottomOffset}
        />

        {/* Docked Replay stack: sits directly ABOVE the pinned bottom Buy/Sell bar + bottom
            safe-area cap (or flush above the bottom safe-area cap when Buy/Sell is at top/hidden). */}
        {dockMounted ? (
          <Animated.View
            pointerEvents={isOwnedByPanel ? 'box-none' : 'none'}
            needsOffscreenAlphaCompositing={false}
            style={[
              styles.bottomDock,
              { bottom: safeBottomTradeHeight + safeBottomInset + exitingDockBottomDelta },
              dockAnimatedStyle,
            ]}
          >
            <ReplayToolbar
              panelId={panelId}
              timeframe={effectiveTimeframe}
              showSyncAllCharts={showSyncAllCharts}
              onDismissPopoversRef={dismissToolbarPopoversRef}
              keepMountedWhileExiting={!isOwnedByPanel}
            />

            <ReplayTradingSheet
              panelId={panelId}
              onEditPositionSlTp={(pos) => setEditingPosition(pos)}
              keepMountedWhileExiting={!isOwnedByPanel}
            />
          </Animated.View>
        ) : null}
      </View>

      {/* Modals (rendered even after exitReplay for ReplaySessionSummaryModal) */}
      <ReplaySlTpEditModal
        visible={editingPosition !== null}
        position={editingPosition}
        symbolSnapshot={simSymbolSnapshot}
        onClose={() => setEditingPosition(null)}
        onSave={(positionId, sl, tp) => {
          const res = simModifyPosition({ positionId, sl, tp });
          return res.ok ? { ok: true } : { ok: false, error: res.error };
        }}
      />
      <ReplayDatePickerModal />
      <ReplayResumeModal />
      <ReplayExitConfirmModal />
      <ReplaySessionSummaryModal />
    </>
  );
});

const styles = StyleSheet.create({
  bottomDock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 28,
  },
});
