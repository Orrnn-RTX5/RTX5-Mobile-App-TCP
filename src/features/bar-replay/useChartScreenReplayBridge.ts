/**
 * Dedicated ChartScreen <-> Bar Replay bridge hook (Zero-Rerender High-Speed Architecture).
 *
 * Performance & isolation guarantees:
 * - React hooks inside `ChartScreen.native.tsx` subscribe ONLY to 3 coarse booleans
 *   (`isReplayActive`, `isReplayDataFrozen`, `isReplayPlaying`) — ZERO 20k-line ChartScreen
 *   re-renders during playback (even at 30x!) or scissors dragging!
 * - Streams incremental candles + simulated overlay P&L patches into the WebView via
 *   a single rAF-coalesced `window.updateReplayBatch(...)` IPC call per frame (<= 60fps).
 * - Only injects drawings when `drawingsRevision` actually changes (0 drawing IPC calls when unchanged).
 * - Syncs top-left OHLC legend imperatively via `onUpdateReplayOhlc` without React re-renders.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useUIState } from '../../state/uiState';
import { EMPTY_CHART_OVERLAY_PAYLOAD } from '../chart/chartOverlays/types';
import { parseChartPositionStopDragKey } from '../chart/chartOverlays/positionStopDragKeys';
import { createWebViewReplayChartAdapter } from './chartAdapter';
import {
  buildReplayChartOverlayPayload,
  buildReplayOverlayPnlPatches,
  type ReplayOverlayChartColors,
} from './components/ReplayTradeOverlays';
import type { ReplayDrawingRecordLike } from './drawingVisibility';
import { isBarReplayEnabled } from './flags';
import { triggerReplayHapticImpact } from './haptics';
import { ReplayIndicatorSyncScheduler } from './indicatorSyncScheduler';
import { normalizeReplayTimeframe } from './timeframeBoundary';
import type {
  ReplayCandle,
  ReplayChartSnapshot,
  ReplayTimeframe,
  ReplayVisibleRange,
} from './types';
import {
  selectIsReplayDataFrozen,
  useReplayStore,
  type ReplayStoreState,
} from './useReplayStore';

export interface UseChartScreenReplayBridgeParams {
  panelId: string;
  /** Whether the user is logged into an account (Bar Replay is disabled & torn down when logged out). */
  isAuthenticated?: boolean;
  chartSymbol: string;
  chartTimeframe: string;
  chartVisualType: string;
  chartColors?: ReplayOverlayChartColors;
  liveCandles: readonly ReplayCandle[];
  liveDrawings: readonly ReplayDrawingRecordLike[];
  dataContextSig: string;
  webViewReady: boolean;
  chartCanvasReady: boolean;
  injectJavaScript: (script: string) => void;
  onSyncTimeframeAfterReplay: (timeframe: ReplayTimeframe) => void;
  onRefreshLiveHistory: () => void;
  onReplayExited?: () => void;
  availablePaneIds?: readonly string[];
  onUpdateReplayOhlc?: (candle: ReplayCandle | null) => void;
  hasActiveIndicators?: () => boolean;
  onSyncIndicatorOhlc?: (candles: readonly ReplayCandle[]) => void;
}

function buildOverlayGeometrySig(state: ReplayStoreState): string {
  return [
    state.simPositions.map((p) => `${p.id}:${p.volume}:${p.sl ?? ''}:${p.tp ?? ''}`).join('|'),
    state.simPendingOrders.map((o) => `${o.id}:${o.price}:${o.sl ?? ''}:${o.tp ?? ''}`).join('|'),
    String(state.simClosedTrades.length),
  ].join('::');
}

const REPLAY_INDICATOR_MAX_MIRROR_BARS = 5_000;

export function useChartScreenReplayBridge(params: UseChartScreenReplayBridgeParams) {
  const {
    panelId,
    isAuthenticated = true,
    chartSymbol,
    chartTimeframe,
    chartVisualType,
    chartColors,
    liveCandles,
    liveDrawings,
    dataContextSig,
    webViewReady,
    chartCanvasReady,
    injectJavaScript,
    onSyncTimeframeAfterReplay,
    onRefreshLiveHistory,
    onReplayExited,
    availablePaneIds,
    onUpdateReplayOhlc,
    hasActiveIndicators,
    onSyncIndicatorOhlc,
  } = params;

  // Subscribe ONLY to 3 coarse booleans so ChartScreen.native.tsx NEVER re-renders per replay tick!
  const isOwned = useReplayStore(
    (s) => s.activePanelId === panelId && s.status !== 'idle',
  );
  const isReplayDataFrozen = useReplayStore((s) => selectIsReplayDataFrozen(s, panelId));
  const isReplayPlaying = useReplayStore(
    (s) => s.activePanelId === panelId && s.status === 'playing',
  );

  const isReplayActiveRef = useRef(isOwned);
  isReplayActiveRef.current = isOwned;
  const isReplayDataFrozenRef = useRef(isReplayDataFrozen);
  isReplayDataFrozenRef.current = isReplayDataFrozen;
  const isAuthenticatedRef = useRef(isAuthenticated);
  isAuthenticatedRef.current = isAuthenticated;

  const dataContextSigRef = useRef(dataContextSig);
  dataContextSigRef.current = dataContextSig;
  const chartVisualTypeRef = useRef(chartVisualType);
  chartVisualTypeRef.current = chartVisualType;
  const chartColorsRef = useRef(chartColors);
  chartColorsRef.current = chartColors;
  const chartTimeframeRef = useRef(chartTimeframe);
  chartTimeframeRef.current = chartTimeframe;
  const liveCandlesRef = useRef(liveCandles);
  liveCandlesRef.current = liveCandles;
  const liveDrawingsRef = useRef(liveDrawings);
  liveDrawingsRef.current = liveDrawings;
  const webViewReadyRef = useRef(webViewReady);
  webViewReadyRef.current = webViewReady;
  const chartCanvasReadyRef = useRef(chartCanvasReady);
  chartCanvasReadyRef.current = chartCanvasReady;
  const onUpdateReplayOhlcRef = useRef(onUpdateReplayOhlc);
  onUpdateReplayOhlcRef.current = onUpdateReplayOhlc;
  const onReplayExitedRef = useRef(onReplayExited);
  onReplayExitedRef.current = onReplayExited;

  const panelIdRef = useRef(panelId);
  panelIdRef.current = panelId;
  const visibleRangeRef = useRef<ReplayVisibleRange | null>(null);
  const lastTappedBarTimeRef = useRef<number | null>(null);
  const queryReqIdRef = useRef(1);
  const restoreRangeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const needsFullSeriesSyncRef = useRef(false);

  const adapter = useMemo(
    () =>
      createWebViewReplayChartAdapter({
        injectJavaScript,
        getDataContextSig: () => dataContextSigRef.current,
        getChartType: () => chartVisualTypeRef.current,
        onRestoreLiveChart: (snapshot) => {
          if (snapshot.timeframe && snapshot.timeframe !== chartTimeframeRef.current) {
            onSyncTimeframeAfterReplay(snapshot.timeframe);
          }
          if (snapshot.visibleRange) {
            const { from, to } = snapshot.visibleRange;
            if (restoreRangeTimerRef.current !== null) {
              clearTimeout(restoreRangeTimerRef.current);
              restoreRangeTimerRef.current = null;
            }
            restoreRangeTimerRef.current = setTimeout(() => {
              restoreRangeTimerRef.current = null;
              injectJavaScript(`
                if (typeof window.restoreChartVisibleRange === 'function') {
                  window.restoreChartVisibleRange(${Math.floor(from)}, ${Math.floor(to)});
                }
                true;
              `);
            }, 180);
          }
          onRefreshLiveHistory();
        },
      }),
    [injectJavaScript, onSyncTimeframeAfterReplay, onRefreshLiveHistory],
  );

  const indicatorSchedulerRef = useRef<ReplayIndicatorSyncScheduler | null>(null);
  useEffect(() => {
    const scheduler = new ReplayIndicatorSyncScheduler({
      hasActiveIndicators: hasActiveIndicators ?? (() => false),
      onSyncOhlc: onSyncIndicatorOhlc ?? (() => undefined),
    });
    indicatorSchedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      indicatorSchedulerRef.current = null;
    };
  }, [hasActiveIndicators, onSyncIndicatorOhlc]);

  // Single imperative subscription engine: zero ChartScreen React re-renders per tick,
  // 1 rAF-coalesced WebView `updateReplayBatch` IPC call per frame even at 30x speed!
  useEffect(() => {
    let lastAppliedDataRevision = -1;
    let lastQueuedDataRevision = -1;
    let pendingBatchRevision = -1;
    let lastAppliedSimRevision = -1;
    let lastAppliedDrawingsRevision = -1;
    let pendingDrawingsRevision = -1;
    let lastOverlayGeomSig = '';
    let lastPickMode: boolean | null = null;
    let lastFrozen = false;
    let wasOwned = false;
    let lastSnapshot: ReplayChartSnapshot | null = null;

    const pendingBatchByTime = new Map<number, ReplayCandle>();
    let rafHandle: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let drawingsRafHandle: number | null = null;
    let drawingsFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const cancelPendingFrame = () => {
      if (rafHandle !== null) {
        try {
          if (typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(rafHandle);
          }
        } catch {
          // Ignore already fired frame.
        }
        rafHandle = null;
      }
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const cancelPendingDrawingsFrame = () => {
      if (drawingsRafHandle !== null) {
        try {
          if (typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(drawingsRafHandle);
          }
        } catch {
          // Ignore already fired frame.
        }
        drawingsRafHandle = null;
      }
      if (drawingsFallbackTimer !== null) {
        clearTimeout(drawingsFallbackTimer);
        drawingsFallbackTimer = null;
      }
    };

    const isSurfaceReady = () => webViewReadyRef.current && chartCanvasReadyRef.current;

    const flushPendingDrawingsFrame = () => {
      cancelPendingDrawingsFrame();
      if (!isSurfaceReady()) {
        pendingDrawingsRevision = -1;
        return;
      }
      const state = useReplayStore.getState();
      const owned = state.activePanelId === panelId && state.status !== 'idle';
      if (!owned) {
        pendingDrawingsRevision = -1;
        return;
      }
      if (state.drawingsRevision === lastAppliedDrawingsRevision) {
        pendingDrawingsRevision = -1;
        return;
      }
      injectJavaScript(`
        if (typeof window.setSerializedDrawings === 'function') {
          window.setSerializedDrawings(${JSON.stringify(state.visibleDrawings)});
        }
        true;
      `);
      lastAppliedDrawingsRevision = state.drawingsRevision;
      pendingDrawingsRevision = -1;
    };

    const scheduleDrawingsFlush = () => {
      if (drawingsRafHandle !== null || drawingsFallbackTimer !== null) return;
      drawingsFallbackTimer = setTimeout(flushPendingDrawingsFrame, 24);
      if (typeof requestAnimationFrame === 'function') {
        drawingsRafHandle = requestAnimationFrame(flushPendingDrawingsFrame);
      }
    };

    const syncStandaloneOverlays = (state: ReplayStoreState, forceFullRebuild = false) => {
      if (!isSurfaceReady()) return;
      const geomSig = buildOverlayGeometrySig(state);
      const currency = state.simSymbolSnapshot?.accountCurrency ?? 'USD';
      const digits = state.simSymbolSnapshot?.digits ?? 5;
      const ctxSig = dataContextSigRef.current;

      if (forceFullRebuild || geomSig !== lastOverlayGeomSig) {
        lastOverlayGeomSig = geomSig;
        const payload = buildReplayChartOverlayPayload({
          positions: state.simPositions,
          pendingOrders: state.simPendingOrders,
          closedTrades: state.simClosedTrades,
          candles: state.candles,
          accountCurrency: currency,
          digits,
          dataContextSig: ctxSig,
          chartColors: chartColorsRef.current,
        });
        injectJavaScript(`
          if (typeof window.setChartOverlays === 'function') {
            window.setChartOverlays(${JSON.stringify(payload)}, ${JSON.stringify(ctxSig)});
          }
          true;
        `);
      } else if (state.simPositions.length > 0) {
        const patches = buildReplayOverlayPnlPatches(state.simPositions, currency, chartColorsRef.current);
        injectJavaScript(`
          if (typeof window.updateOverlayTradeLabelValues === 'function') {
            window.updateOverlayTradeLabelValues(${JSON.stringify(patches)}, ${JSON.stringify(ctxSig)});
          }
          true;
        `);
      }
    };

    const flushPendingBatchFrame = () => {
      cancelPendingFrame();
      if (pendingBatchByTime.size === 0) {
        pendingBatchRevision = -1;
        return;
      }
      if (!isSurfaceReady()) {
        pendingBatchByTime.clear();
        pendingBatchRevision = -1;
        lastQueuedDataRevision = lastAppliedDataRevision;
        needsFullSeriesSyncRef.current = true;
        return;
      }

      const state = useReplayStore.getState();
      const owned = state.activePanelId === panelId && state.status !== 'idle';
      const frozen = owned && state.status !== 'selecting';
      if (!frozen) {
        pendingBatchByTime.clear();
        pendingBatchRevision = -1;
        lastQueuedDataRevision = lastAppliedDataRevision;
        return;
      }

      const batchCandles = Array.from(pendingBatchByTime.values()).sort((a, b) => a.time - b.time);
      const flushedRevision = pendingBatchRevision;
      pendingBatchByTime.clear();
      pendingBatchRevision = -1;
      if (batchCandles.length === 0) return;

      const latest = batchCandles[batchCandles.length - 1];
      const currency = state.simSymbolSnapshot?.accountCurrency ?? 'USD';
      const digits = state.simSymbolSnapshot?.digits ?? 5;
      const ctxSig = dataContextSigRef.current;
      const geomSig = buildOverlayGeometrySig(state);

      let overlayPayload: unknown;
      let overlayPatches:
        | Array<{ id: string; title: string; labelValueText: string; labelValueColor: string }>
        | undefined;

      if (geomSig !== lastOverlayGeomSig) {
        lastOverlayGeomSig = geomSig;
        overlayPayload = buildReplayChartOverlayPayload({
          positions: state.simPositions,
          pendingOrders: state.simPendingOrders,
          closedTrades: state.simClosedTrades,
          candles: state.candles,
          accountCurrency: currency,
          digits,
          dataContextSig: ctxSig,
          chartColors: chartColorsRef.current,
        });
      } else if (state.simPositions.length > 0) {
        overlayPatches = buildReplayOverlayPnlPatches(state.simPositions, currency, chartColorsRef.current);
      }
      lastAppliedSimRevision = state.simRevision;

      if (adapter.updateReplayBatch) {
        adapter.updateReplayBatch({
          candles: batchCandles,
          quote: state.simQuote,
          overlayPayload,
          overlayPatches,
        });
      } else {
        adapter.updateLatestCandle(latest, state.simQuote);
      }

      if (flushedRevision >= 0) {
        lastAppliedDataRevision = Math.max(lastAppliedDataRevision, flushedRevision);
      }
      onUpdateReplayOhlcRef.current?.(latest);
      const indicatorScheduler = indicatorSchedulerRef.current;
      if (indicatorScheduler) {
        const indicatorSyncOpts = {
          isPlaying: state.status === 'playing',
          speed: state.speed,
        };
        for (let i = 0; i < batchCandles.length; i += 1) {
          indicatorScheduler.applyIncremental(batchCandles[i], indicatorSyncOpts);
        }
        if (indicatorScheduler.getMirroredLength() > REPLAY_INDICATOR_MAX_MIRROR_BARS) {
          const boundedCandles =
            state.candles.length > REPLAY_INDICATOR_MAX_MIRROR_BARS
              ? state.candles.slice(-REPLAY_INDICATOR_MAX_MIRROR_BARS)
              : state.candles;
          indicatorScheduler.replaceAll(boundedCandles, indicatorSyncOpts);
        }
      }
    };

    const scheduleBatchFlush = () => {
      if (rafHandle !== null || fallbackTimer !== null) return;
      // Fallback timer guarantees Android WebView frames never stall even if rAF is delayed.
      fallbackTimer = setTimeout(flushPendingBatchFrame, 24);
      if (typeof requestAnimationFrame === 'function') {
        rafHandle = requestAnimationFrame(flushPendingBatchFrame);
      }
    };

    const handleStoreUpdate = (state: ReplayStoreState) => {
      const owned = state.activePanelId === panelId && state.status !== 'idle';
      const frozen = owned && state.status !== 'selecting';
      const ready = isSurfaceReady();

      if (owned && state.originalSnapshot) {
        lastSnapshot = state.originalSnapshot;
      }

      // Exit transition: restore live chart, live drawings, and clear simulated overlays
      if (wasOwned && !owned) {
        cancelPendingFrame();
        cancelPendingDrawingsFrame();
        pendingBatchByTime.clear();
        pendingBatchRevision = -1;
        pendingDrawingsRevision = -1;
        needsFullSeriesSyncRef.current = false;
        lastOverlayGeomSig = '';
        lastPickMode = null;
        lastFrozen = false;
        lastAppliedDataRevision = state.dataRevision;
        lastQueuedDataRevision = state.dataRevision;
        lastAppliedSimRevision = state.simRevision;
        lastAppliedDrawingsRevision = state.drawingsRevision;
        wasOwned = false;

        const snapshot = lastSnapshot;
        lastSnapshot = null;

        if (ready) {
          injectJavaScript(`
            if (typeof window.setChartOverlays === 'function') {
              window.setChartOverlays(${JSON.stringify(EMPTY_CHART_OVERLAY_PAYLOAD)}, ${JSON.stringify(dataContextSigRef.current)});
            }
            if (typeof window.setSerializedDrawings === 'function') {
              window.setSerializedDrawings(${JSON.stringify(liveDrawingsRef.current)});
            }
            true;
          `);
        }

        if (snapshot) {
          adapter.restoreLiveChart(snapshot);
        } else {
          onRefreshLiveHistory();
        }
        onReplayExitedRef.current?.();
        return;
      }

      wasOwned = owned;

      if (!owned) {
        return;
      }

      // 1. Sync selection pick mode into WebView only when toggled
      const pickMode = state.status === 'selecting';
      if (ready && pickMode !== lastPickMode) {
        lastPickMode = pickMode;
        adapter.setSelectionPickMode?.(pickMode);
      }

      // 2. Remove live ASK/LAST price lines once on freeze transition
      if (ready && frozen && !lastFrozen) {
        lastFrozen = true;
        adapter.clearLivePriceLines();
      } else if (!frozen) {
        lastFrozen = false;
      }

      // 3. Flush indicator mirror synchronously on pause / end / buffering exit
      if (state.status !== 'playing') {
        indicatorSchedulerRef.current?.flush();
      }

      // 4. Stream replay candles (coalesced batch incremental vs immediate full series rebuild)
      if (frozen && state.candles.length > 0) {
        if (!ready) {
          if (state.dataRevision !== lastAppliedDataRevision) {
            needsFullSeriesSyncRef.current = true;
          }
        } else if (
          needsFullSeriesSyncRef.current ||
          (state.dataRevision !== lastAppliedDataRevision &&
            state.dataRevision !== lastQueuedDataRevision)
        ) {
          if (state.lastUpdateIncremental && !needsFullSeriesSyncRef.current) {
            const changed =
              state.lastChangedBars.length > 0
                ? state.lastChangedBars
                : state.latestCandle
                  ? [state.latestCandle]
                  : [];
            for (let i = 0; i < changed.length; i += 1) {
              const c = changed[i];
              pendingBatchByTime.set(c.time, c);
            }
            lastQueuedDataRevision = state.dataRevision;
            pendingBatchRevision = state.dataRevision;
            if (state.status !== 'playing') {
              // Single stepForward while paused -> flush synchronously on this turn for instant tap feel.
              flushPendingBatchFrame();
            } else {
              scheduleBatchFlush();
            }
          } else {
            // Non-incremental full rebuild (initial cut, step back, timeframe switch, earlier history, or post-unready recovery)
            cancelPendingFrame();
            pendingBatchByTime.clear();
            pendingBatchRevision = -1;
            needsFullSeriesSyncRef.current = false;
            adapter.setSeriesData(state.candles, { resetVisibleRange: false });
            lastAppliedDataRevision = state.dataRevision;
            lastQueuedDataRevision = state.dataRevision;
            onUpdateReplayOhlcRef.current?.(state.latestCandle);
            const boundedIndicatorCandles =
              state.candles.length > REPLAY_INDICATOR_MAX_MIRROR_BARS
                ? state.candles.slice(-REPLAY_INDICATOR_MAX_MIRROR_BARS)
                : state.candles;
            indicatorSchedulerRef.current?.replaceAll(boundedIndicatorCandles, {
              isPlaying: state.status === 'playing',
              speed: state.speed,
            });
            lastAppliedSimRevision = state.simRevision;
            syncStandaloneOverlays(state, true);
          }
        } else if (
          state.simRevision !== lastAppliedSimRevision &&
          pendingBatchByTime.size === 0
        ) {
          // Standalone simulated trading action (place/close/modify/cancel order while paused or between ticks)
          lastAppliedSimRevision = state.simRevision;
          syncStandaloneOverlays(state, false);
        }
      }

      // 5. Sync cursor-filtered & ephemeral drawings ONLY when drawingsRevision actually changed (rAF-coalesced)
      if (
        ready &&
        state.drawingsRevision !== lastAppliedDrawingsRevision &&
        state.drawingsRevision !== pendingDrawingsRevision
      ) {
        pendingDrawingsRevision = state.drawingsRevision;
        scheduleDrawingsFlush();
      }
    };

    // Initial sync when effect mounts or WebView transitions to ready
    handleStoreUpdate(useReplayStore.getState());

    const unsubscribe = useReplayStore.subscribe(handleStoreUpdate);
    return () => {
      unsubscribe();
      if (pendingBatchByTime.size > 0) {
        needsFullSeriesSyncRef.current = true;
      }
      cancelPendingFrame();
      cancelPendingDrawingsFrame();
      pendingBatchByTime.clear();
      pendingBatchRevision = -1;
      pendingDrawingsRevision = -1;
    };
  }, [panelId, webViewReady, chartCanvasReady, adapter, injectJavaScript, onRefreshLiveHistory]);

  // Keep global UI state synced so the bottom menubar stays hidden while Replay owns this panel
  // and immediately returns whenever Replay exits, logs out, or tears down.
  useEffect(() => {
    useUIState.getState().setChartBarReplayActive(isOwned);
  }, [isOwned]);

  // Auth guard: if the user logs out or loses auth while Bar Replay is active, tear down cleanly.
  useEffect(() => {
    if (isAuthenticated) return;
    const cur = useReplayStore.getState();
    if (cur.activePanelId === panelId && cur.status !== 'idle') {
      cur.teardownForSessionChange();
    }
  }, [isAuthenticated, panelId]);

  // Split-pane safety: if the pane that owned an active Replay session is closed/removed,
  // tear down Replay immediately so liveOrderGuard is never stranded active on an orphan pane.
  useEffect(() => {
    if (!availablePaneIds || availablePaneIds.length === 0) return;
    const cur = useReplayStore.getState();
    if (cur.status !== 'idle' && cur.activePanelId && !availablePaneIds.includes(cur.activePanelId)) {
      cur.teardownForSessionChange();
      useUIState.getState().setChartBarReplayActive(false);
    }
  }, [availablePaneIds]);

  // Unmount safety: always disengage Tier-1 live order kill-switch if ChartScreen unmounts
  // (decoupled from panelId switches via ref so split-screen switching preserves active sessions).
  useEffect(() => {
    return () => {
      if (restoreRangeTimerRef.current !== null) {
        clearTimeout(restoreRangeTimerRef.current);
        restoreRangeTimerRef.current = null;
      }
      const cur = useReplayStore.getState();
      if (cur.activePanelId === panelIdRef.current) {
        cur.teardownForSessionChange();
      }
      useUIState.getState().setChartBarReplayActive(false);
    };
  }, []);

  const openReplayInternal = useCallback(
    (initialCursorSec?: number | null) => {
      if (!isBarReplayEnabled() || !isAuthenticatedRef.current) return;
      const st = useReplayStore.getState();
      if (st.activePanelId === panelId && st.status !== 'idle' && initialCursorSec == null) {
        st.requestExitReplay();
        return;
      }

      if (webViewReadyRef.current && chartCanvasReadyRef.current) {
        injectJavaScript(`
          if (typeof window.requestChartVisibleRange === 'function') {
            window.requestChartVisibleRange();
          }
          true;
        `);
      }

      const normTf = normalizeReplayTimeframe(chartTimeframeRef.current) ?? 'M1';
      triggerReplayHapticImpact('light');
      st.openReplay({
        panelId,
        symbol: chartSymbol,
        timeframe: normTf,
        chartType: chartVisualTypeRef.current,
        visibleRange: visibleRangeRef.current,
        initialCursorSec: initialCursorSec ?? null,
        chartCandlesHint: liveCandlesRef.current,
        liveDrawings: liveDrawingsRef.current,
      });
    },
    [panelId, chartSymbol, injectJavaScript],
  );

  const openReplayFromToolbar = useCallback(() => {
    openReplayInternal(null);
  }, [openReplayInternal]);

  const openReplayFromHere = useCallback(
    (explicitTimeSec?: number | null) => {
      const targetTime = explicitTimeSec ?? lastTappedBarTimeRef.current;
      openReplayInternal(targetTime);
    },
    [openReplayInternal],
  );

  const queryTimeAtX = useCallback(
    (x: number, commit = false) => {
      if (!webViewReadyRef.current || !chartCanvasReadyRef.current) return;
      const reqId = queryReqIdRef.current++;
      injectJavaScript(`
        if (typeof window.queryReplayTimeAtX === 'function') {
          window.queryReplayTimeAtX(${Math.round(x)}, ${reqId}, ${commit ? 'true' : 'false'});
        }
        true;
      `);
    },
    [injectJavaScript],
  );

  const commitCutTime = useCallback((timeSec: number) => {
    void useReplayStore.getState().selectBarTime(timeSec, liveCandlesRef.current);
  }, []);

  const handleReplayTimeframeSwitch = useCallback(
    (nextTimeframe: string): boolean => {
      if (!isReplayActiveRef.current) return false;
      const normTf = normalizeReplayTimeframe(nextTimeframe);
      if (!normTf) return true;
      // Keep mid-replay timeframe changes inside Bar Replay without mutating the live chart's
      // dataContextSig mid-session (which would mismatch WebView lastInitDataContextSig and blank
      // the chart on iOS). Exit cleanly restores the original live chart snapshot.
      void useReplayStore.getState().switchTimeframe(normTf);
      return true;
    },
    [],
  );

  /**
   * Intercepts Replay-specific WebView messages AND isolates live mutations during Replay.
   * Returns `true` if the message was completely handled by Bar Replay.
   */
  const handleReplayWebViewMessage = useCallback((msg: Record<string, unknown>): boolean => {
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'CHART_VISIBLE_RANGE_SNAPSHOT') {
      const from = Number(msg.from);
      const to = Number(msg.to);
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) {
        visibleRangeRef.current = { from: Math.floor(from), to: Math.floor(to) };
      }
      return true;
    }

    if (type === 'REPLAY_CUT_TIME_AT_X') {
      const t = Number(msg.time);
      if (Number.isFinite(t) && t > 0) {
        useReplayStore.getState().setPreviewTimeSec(Math.floor(t));
      }
      return true;
    }

    if (type === 'REPLAY_START_BAR_SELECTED') {
      const t = Number(msg.time);
      if (Number.isFinite(t) && t > 0) {
        triggerReplayHapticImpact('medium');
        void useReplayStore.getState().selectBarTime(Math.floor(t), liveCandlesRef.current);
      }
      return true;
    }

    // Track last tapped bar timestamp even outside replay so "Replay from here" works immediately
    if (type === 'CHART_TAP') {
      const t = Number(msg.time);
      if (Number.isFinite(t) && t > 0) {
        lastTappedBarTimeRef.current = Math.floor(t);
      }
      return false;
    }

    if (!isReplayActiveRef.current) {
      return false;
    }

    // Ephemeral replay drawings: NEVER persist to live AsyncStorage!
    if (type === 'DRAWINGS_CHANGED') {
      const list = Array.isArray(msg.drawings)
        ? (msg.drawings as ReplayDrawingRecordLike[])
        : [];
      useReplayStore.getState().syncReplayDrawingsFromChart(list);
      return true;
    }

    // Route left-scroll pagination to bounded historical replay pagination
    if (type === 'ON_PAGINATE_HISTORY' && isReplayDataFrozenRef.current) {
      const st = useReplayStore.getState();
      const earliest = st.candles.length > 0 ? st.candles[0].time : st.cursorSec;
      if (earliest !== null && Number.isFinite(earliest)) {
        void st.loadEarlierReplayHistory(earliest);
      }
      return true;
    }

    // Route on-chart simulated position actions (close / add / reverse / sl / tp)
    if (type === 'CHART_POSITION_ACTION') {
      const posId = String(msg.positionId ?? '');
      const action = String(msg.action ?? '');
      const st = useReplayStore.getState();
      if (action === 'close') {
        st.simClosePosition(posId);
      } else if (action === 'add' || action === 'double') {
        st.simDoublePosition(posId);
      } else if (action === 'reverse') {
        st.simReversePosition(posId);
      } else if (action === 'sl' || action === 'tp' || action === 'modify') {
        st.setTradingSheetExpanded(true);
      }
      return true;
    }

    if (type === 'CHART_PENDING_ORDER_ACTION') {
      useReplayStore.getState().setTradingSheetExpanded(true);
      return true;
    }

    // Route touch-draggable simulated SL/TP line drops to SimulatedReplayBroker
    if (type === 'CHART_TRADE_LINE_DRAG') {
      const dragKey = typeof msg.dragKey === 'string' ? msg.dragKey : '';
      const phase = String(msg.phase ?? '');
      const price = Number(msg.price);
      if (
        dragKey.startsWith('position-stop:') &&
        (phase === 'end' || phase === 'commit' || phase === 'drop') &&
        Number.isFinite(price) &&
        price > 0
      ) {
        const parsed = parseChartPositionStopDragKey(dragKey);
        if (parsed) {
          const patch = parsed.kind === 'sl' ? { sl: price } : { tp: price };
          useReplayStore.getState().simModifyPosition(parsed.positionId, patch);
        }
      }
      return true;
    }

    return false;
  }, []);

  return {
    isReplayActive: isOwned,
    isReplayDataFrozen,
    isReplayPlaying,
    isReplayActiveRef,
    isReplayDataFrozenRef,
    openReplayFromToolbar,
    openReplayFromHere,
    queryTimeAtX,
    commitCutTime,
    handleReplayTimeframeSwitch,
    handleReplayWebViewMessage,
  };
}
