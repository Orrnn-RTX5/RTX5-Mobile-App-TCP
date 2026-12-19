/**
 * Central Zustand Store for Bar Replay (Phase 1 Playback + Phase 2 Simulated Trading).
 *
 * Guarantees:
 * - Engages Tier-1 `registerReplayLiveTradingBlock(panelId)` SYNCHRONOUSLY inside
 *   `openReplay()` BEFORE any UI mounts or async work begins.
 * - Disengages only in `exitReplay()` / `teardownForSessionChange()`.
 * - Selection-mode prewarm: starts 1 cancellable background fetch (limit 1500) on cold symbols (<200 warm bars).
 * - Synchronous seed hydration (<2ms) combining read-only snapshots from previous replay buffer,
 *   live `candleMemoryCache`, matching chart candles, and selection prewarm buffer.
 * - Coordinates `ReplayController`, `SimulatedReplayBroker`, `ReplayDrawingIsolationManager`,
 *   `ReplayIndicatorSyncScheduler`, and AsyncStorage session persistence.
 */

import { create } from 'zustand';
import { candleMemoryCache } from '../../domain/candles/stream/candleMemoryCache';
import { useUIState } from '../../state/uiState';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import {
  getReplayBaseTimeframe,
  getReplayUnsupportedReason,
  getSupportedUpdateIntervals,
} from './aggregation';
import { REPLAY_INITIAL_FORWARD_LIMIT } from './chunkBuffer';
import {
  ReplayDrawingIsolationManager,
  type ReplayDrawingRecordLike,
} from './drawingVisibility';
import { isBarReplayEnabled, isReplayTradingEnabled } from './flags';
import { cloneReplayCandles, createDefaultReplayHistoryFetcher } from './historyFetcher';
import {
  registerReplayLiveTradingBlock,
  unregisterReplayLiveTradingBlock,
} from './liveOrderGuard';
import {
  ReplayController,
  type ReplayControllerNotice,
  type ReplayControllerState,
} from './replayController';
import {
  clearReplaySession,
  loadReplaySession,
  resolveCurrentReplayAccountScopeKey,
  saveReplaySession,
} from './sessionStorage';
import {
  DEFAULT_REPLAY_INITIAL_BALANCE,
  SimulatedReplayBroker,
} from './simulatedBroker';
import {
  createDefaultReplayOverrides,
  resolveReplaySymbolSnapshot,
} from './symbolSnapshotResolver';
import type {
  ReplayBaseTimeframe,
  ReplayBrokerOverrides,
  ReplayCandle,
  ReplayChartSnapshot,
  ReplayDataOutput,
  ReplayHistoryFetcher,
  ReplayNotice,
  ReplayPriceQuote,
  ReplaySavedSession,
  ReplaySessionSummary,
  ReplaySpeed,
  ReplayStatus,
  ReplaySymbolSnapshot,
  ReplayTimeframe,
  ReplayUpdateInterval,
  ReplayVisibleRange,
  SimulatedAccountMetrics,
  SimulatedClosedTrade,
  SimulatedPendingOrder,
  SimulatedPendingOrderType,
  SimulatedPosition,
  SimulatedSide,
} from './types';

export const REPLAY_NOTICE_SYMBOL_CHANGED = 'Bar Replay exited because the symbol changed';

export interface OpenReplayOptions {
  panelId: string;
  symbol: string;
  timeframe: ReplayTimeframe;
  chartType: string;
  visibleRange?: ReplayVisibleRange | null;
  accountScopeKey?: string;
  isSymbolAvailable?: (symbol: string) => boolean;
  fetcher?: ReplayHistoryFetcher;
  boundaryOffsetSeconds?: number;
  initialCursorSec?: number | null;
  chartCandlesHint?: readonly ReplayCandle[];
  liveDrawings?: readonly ReplayDrawingRecordLike[];
  symbolSnapshotOverride?: ReplaySymbolSnapshot;
}

export interface ExitReplayOptions {
  saveSession?: boolean;
  showSummary?: boolean;
  exitNotice?: Omit<ReplayNotice, 'id'> | null;
}

export type SimActionResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export interface SimPlaceMarketOrderInput {
  side: SimulatedSide;
  volume: number;
  sl?: number | null;
  tp?: number | null;
}

export interface SimPlacePendingOrderInput {
  type: SimulatedPendingOrderType;
  volume: number;
  price: number;
  sl?: number | null;
  tp?: number | null;
}

export interface SimModifyPositionInput {
  positionId: string;
  sl?: number | null;
  tp?: number | null;
}

export interface SimModifyPendingOrderInput {
  orderId: string;
  price?: number;
  sl?: number | null;
  tp?: number | null;
}

export interface ReplayStoreState {
  activePanelId: string | null;
  symbol: string | null;
  timeframe: ReplayTimeframe | null;
  status: ReplayStatus;
  cursorSec: number | null;
  speed: ReplaySpeed;
  updateInterval: ReplayUpdateInterval;
  autoSelectInterval: boolean;
  availableIntervals: ReplayUpdateInterval[];
  candles: ReplayCandle[];
  latestCandle: ReplayCandle | null;
  lastChangedBars: ReplayCandle[];
  dataRevision: number;
  lastUpdateIncremental: boolean;
  previewTimeSec: number | null;
  notice: ReplayNotice | null;

  toolbarCollapsed: boolean;
  syncAllCharts: boolean;
  datePickerOpen: boolean;
  exitConfirmOpen: boolean;
  resumePromptSession: ReplaySavedSession | null;
  summaryModal: ReplaySessionSummary | null;
  tradingSheetExpanded: boolean;
  settingsOpen: boolean;
  canStepBack: boolean;
  originalSnapshot: ReplayChartSnapshot | null;

  // Ephemeral drawings visible at current cursor
  visibleDrawings: ReplayDrawingRecordLike[];
  drawingsRevision: number;

  // Phase 2 Simulated Trading reactive state
  simQuote: ReplayPriceQuote | null;
  simSymbolSnapshot: ReplaySymbolSnapshot | null;
  simOverrides: ReplayBrokerOverrides;
  simMetrics: SimulatedAccountMetrics | null;
  simPositions: SimulatedPosition[];
  simPendingOrders: SimulatedPendingOrder[];
  simClosedTrades: SimulatedClosedTrade[];
  simRevision: number;

  // Lifecycle & playback actions
  openReplay: (options: OpenReplayOptions) => boolean;
  continueSavedSession: () => Promise<void>;
  startNewSession: () => void;
  enterSelectionMode: () => void;
  selectBarTime: (timeSec: number, chartCandlesHint?: readonly ReplayCandle[]) => Promise<void>;
  selectDateTime: (timeSec: number) => Promise<void>;
  selectFirstAvailableDay: () => Promise<void>;
  selectRandomBar: () => Promise<void>;
  play: () => void;
  pause: () => void;
  togglePlayPause: () => void;
  stepForward: () => Promise<boolean>;
  stepBack: () => Promise<boolean>;
  setSpeed: (speed: ReplaySpeed) => void;
  setUpdateInterval: (interval: ReplayUpdateInterval) => void;
  setAutoSelectInterval: (auto: boolean) => void;
  switchTimeframe: (nextTimeframe: ReplayTimeframe) => Promise<boolean>;
  handleSymbolChanged: (nextSymbol: string) => void;
  jumpToRealtime: () => void;
  requestExitReplay: () => void;
  exitReplay: (options?: ExitReplayOptions) => ReplayDrawingRecordLike[];
  teardownForSessionChange: () => void;

  // UI toggles
  setPreviewTimeSec: (timeSec: number | null) => void;
  setToolbarCollapsed: (collapsed: boolean) => void;
  setSyncAllCharts: (sync: boolean) => void;
  setDatePickerOpen: (open: boolean) => void;
  setExitConfirmOpen: (open: boolean) => void;
  setTradingSheetExpanded: (expanded: boolean) => void;
  setSettingsOpen: (open: boolean) => void;
  emitNotice: (notice: Omit<ReplayNotice, 'id'>) => void;
  dismissNotice: () => void;
  dismissSummaryModal: () => void;
  loadEarlierReplayHistory: (beforeSec: number) => Promise<ReplayCandle[]>;
  saveCursorSnapshotNow: () => Promise<void>;

  // Drawing isolation actions
  syncReplayDrawingsFromChart: (nextDrawings: readonly ReplayDrawingRecordLike[]) => void;
  getLiveDrawingsToRestore: () => ReplayDrawingRecordLike[];

  // Phase 2 Simulated Trading actions
  simPlaceMarketOrder: (params: SimPlaceMarketOrderInput) => SimActionResult<SimulatedPosition>;
  simPlacePendingOrder: (
    params: SimPlacePendingOrderInput,
  ) => SimActionResult<SimulatedPendingOrder>;
  simModifyPosition: (
    input: string | SimModifyPositionInput,
    patch?: { sl?: number | null; tp?: number | null },
  ) => SimActionResult<SimulatedPosition>;
  simClosePosition: (
    input: string | { positionId: string; volume?: number },
    volumeOrOptions?: number | { volume?: number },
  ) => SimActionResult<SimulatedClosedTrade>;
  simCloseAllPositions: () => SimActionResult<SimulatedClosedTrade[]>;
  simDoublePosition: (positionId: string) => SimActionResult<SimulatedPosition>;
  simReversePosition: (positionId: string) => SimActionResult<SimulatedPosition>;
  simModifyPendingOrder: (
    input: string | SimModifyPendingOrderInput,
    patch?: { price?: number; sl?: number | null; tp?: number | null },
  ) => SimActionResult<SimulatedPendingOrder>;
  simCancelPendingOrder: (input: string | { orderId: string }) => SimActionResult<boolean>;
  simUpdateOverrides: (
    overrides: Partial<ReplayBrokerOverrides>,
  ) => SimActionResult<ReplayBrokerOverrides>;
  simResetAccount: (
    overrides?: Partial<ReplayBrokerOverrides>,
  ) => SimActionResult<SimulatedAccountMetrics>;
}

const defaultReplayHistoryFetcher = createDefaultReplayHistoryFetcher();

// Isolated non-reactive runtime objects (completely discarded on replay exit).
let activeController: ReplayController | null = null;
let activeBroker: SimulatedReplayBroker | null = null;
let activeDrawingManager: ReplayDrawingIsolationManager<ReplayDrawingRecordLike> | null = null;
let lastVisibleDrawingSig = '';
let pendingBrokerDirtyInTick = false;
let activeAccountScopeKey = 'anonymous';
let activeFetcher: ReplayHistoryFetcher = defaultReplayHistoryFetcher;
let activeUseWarmCache = true;
let activeBoundaryOffsetSeconds = 0;
let nextNoticeId = 1;

interface ReplayPrewarmSlot {
  symbol: string;
  baseTimeframe: ReplayBaseTimeframe;
  bars: ReplayCandle[];
  controller: AbortController | null;
}

let activePrewarm: ReplayPrewarmSlot | null = null;

function cancelActivePrewarm(): void {
  if (!activePrewarm) return;
  activePrewarm.controller?.abort();
  activePrewarm = null;
}

function normalizeWarmSymbol(symbol: string): string {
  return symbol.trim().toUpperCase();
}

/**
 * Read-only defensive snapshot of warm base bars (`M1` or `D1`) from live
 * `candleMemoryCache` and the selection prewarm slot. Never mutates live caches.
 */
function readWarmBaseBars(symbol: string, baseTimeframe: ReplayBaseTimeframe): ReplayCandle[] {
  const normSym = normalizeWarmSymbol(symbol);
  if (!normSym) return [];

  const collected: ReplayCandle[] = [];

  if (activeUseWarmCache) {
    try {
      const memBars = candleMemoryCache.get(symbol, baseTimeframe);
      if (memBars.length > 0) {
        for (let i = 0; i < memBars.length; i += 1) {
          const b = memBars[i];
          collected.push({
            time: Math.floor(Number(b.time)),
            open: Number(b.open),
            high: Number(b.high),
            low: Number(b.low),
            close: Number(b.close),
            volume: Number.isFinite(Number(b.volume)) ? Number(b.volume) : 0,
            ...(b.tickVolume !== undefined ? { tickVolume: Number(b.tickVolume) } : {}),
            ...(b.realVolume !== undefined ? { realVolume: Number(b.realVolume) } : {}),
          });
        }
      }
    } catch {
      // Ignore cache read failures safely.
    }
  }

  if (
    activePrewarm &&
    normalizeWarmSymbol(activePrewarm.symbol) === normSym &&
    activePrewarm.baseTimeframe === baseTimeframe &&
    activePrewarm.bars.length > 0
  ) {
    collected.push(...cloneReplayCandles(activePrewarm.bars));
  }

  return collected;
}

/**
 * Selection-Mode Prewarm: while in `selecting` mode on a cold symbol (< 200 warm base bars),
 * kicks off 1 cancellable background fetch (limit 1500) so the user's tap cut hydrates synchronously.
 */
function maybeStartSelectionPrewarm(
  symbol: string,
  timeframe: ReplayTimeframe,
  fetcher: ReplayHistoryFetcher,
): void {
  const baseTf = getReplayBaseTimeframe(timeframe);
  const existingWarm = readWarmBaseBars(symbol, baseTf);
  if (existingWarm.length >= 200) {
    return;
  }

  cancelActivePrewarm();
  const abort = new AbortController();
  const slot: ReplayPrewarmSlot = {
    symbol,
    baseTimeframe: baseTf,
    bars: [],
    controller: abort,
  };
  activePrewarm = slot;

  const nowSec = Math.floor(Date.now() / 1_000);
  void fetcher
    .fetchCandles({
      symbol,
      timeframe: baseTf,
      to: nowSec,
      limit: REPLAY_INITIAL_FORWARD_LIMIT,
      signal: abort.signal,
    })
    .then((bars) => {
      if (activePrewarm === slot && !abort.signal.aborted && Array.isArray(bars)) {
        slot.bars = cloneReplayCandles(bars);
      }
    })
    .catch(() => {
      // Prewarm is strictly best-effort.
    });
}

function makeNotice(notice: Omit<ReplayNotice, 'id'>): ReplayNotice {
  return {
    ...notice,
    id: nextNoticeId++,
  };
}

function buildBrokerSlice(): Pick<
  ReplayStoreState,
  | 'simQuote'
  | 'simSymbolSnapshot'
  | 'simOverrides'
  | 'simMetrics'
  | 'simPositions'
  | 'simPendingOrders'
  | 'simClosedTrades'
> {
  if (!activeBroker) {
    return {
      simQuote: null,
      simSymbolSnapshot: null,
      simOverrides: createDefaultReplayOverrides(),
      simMetrics: null,
      simPositions: [],
      simPendingOrders: [],
      simClosedTrades: [],
    };
  }

  return {
    simQuote: activeBroker.getQuote(),
    simSymbolSnapshot: activeBroker.getSymbolSnapshot(),
    simOverrides: activeBroker.getOverrides(),
    simMetrics: activeBroker.getMetrics(),
    simPositions: activeBroker.getPositions(),
    simPendingOrders: activeBroker.getPendingOrders(),
    simClosedTrades: activeBroker.getClosedTrades(),
  };
}

function computeDrawingsSignature(drawings: readonly ReplayDrawingRecordLike[]): string {
  if (drawings.length === 0) return '0';
  let sig = `${drawings.length}:`;
  for (let i = 0; i < drawings.length; i += 1) {
    const d = drawings[i] as Record<string, unknown>;
    sig += `${String(d?.id ?? i)},`;
  }
  return sig;
}

function intervalsEqual(
  a: readonly ReplayUpdateInterval[],
  b: readonly ReplayUpdateInterval[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const useReplayStore = create<ReplayStoreState>((set, get) => {
  const syncBrokerIntoStore = () => {
    pendingBrokerDirtyInTick = false;
    set((state) => ({
      ...buildBrokerSlice(),
      simRevision: state.simRevision + 1,
    }));
  };

  const resolveChangedDrawingsPatch = (
    cursorSec: number | null,
    currentDrawingsRevision: number,
  ): Partial<ReplayStoreState> | null => {
    if (!activeDrawingManager || cursorSec === null) return null;
    // O(log B) boundary short-circuit: skip full visibility recomputation & signature scan
    // whenever the cursor has not crossed any precomputed drawing anchor timestamp.
    if (
      lastVisibleDrawingSig !== '' &&
      activeDrawingManager.isCursorInCachedVisibilityBucket(cursorSec)
    ) {
      return null;
    }
    const visible = activeDrawingManager.getVisibleDrawingsAtCursor(cursorSec);
    const nextSig = computeDrawingsSignature(visible);
    if (nextSig === lastVisibleDrawingSig) {
      return null;
    }
    lastVisibleDrawingSig = nextSig;
    return {
      visibleDrawings: visible,
      drawingsRevision: currentDrawingsRevision + 1,
    };
  };

  const wireController = (
    symbol: string,
    timeframe: ReplayTimeframe,
    fetcher: ReplayHistoryFetcher,
    boundaryOffsetSeconds: number,
  ): ReplayController => {
    activeController?.dispose();
    const controller = new ReplayController({
      symbol,
      timeframe,
      fetcher,
      boundaryOffsetSeconds,
      seedBarsProvider: (sym, baseTf) => readWarmBaseBars(sym, baseTf),
      callbacks: {
        onStateChange: (ctrlState: ReplayControllerState) => {
          activeBroker?.setTimeframe(ctrlState.timeframe);
          const prev = get();
          const drawingsPatch = resolveChangedDrawingsPatch(
            ctrlState.cursorSec,
            prev.drawingsRevision,
          );
          const sameState =
            prev.status === ctrlState.status &&
            prev.timeframe === ctrlState.timeframe &&
            prev.cursorSec === ctrlState.cursorSec &&
            prev.speed === ctrlState.speed &&
            prev.updateInterval === ctrlState.updateInterval &&
            prev.autoSelectInterval === ctrlState.autoSelectInterval &&
            prev.canStepBack === ctrlState.canStepBack &&
            intervalsEqual(prev.availableIntervals, ctrlState.availableIntervals);

          // Skip redundant Zustand broadcast during steady-state playback ticks when `onData`
          // already committed the new `cursorSec` and no control metadata changed!
          if (sameState && !drawingsPatch) {
            return;
          }

          set({
            ...(sameState
              ? {}
              : {
                  status: ctrlState.status,
                  timeframe: ctrlState.timeframe,
                  cursorSec: ctrlState.cursorSec,
                  speed: ctrlState.speed,
                  updateInterval: ctrlState.updateInterval,
                  autoSelectInterval: ctrlState.autoSelectInterval,
                  availableIntervals: intervalsEqual(
                    prev.availableIntervals,
                    ctrlState.availableIntervals,
                  )
                    ? prev.availableIntervals
                    : ctrlState.availableIntervals,
                  canStepBack: ctrlState.canStepBack,
                }),
            ...(drawingsPatch ?? {}),
          });
        },
        onStepBaseBars: (stepBars: readonly ReplayCandle[]) => {
          if (!activeBroker || !isReplayTradingEnabled()) return;
          for (let i = 0; i < stepBars.length; i += 1) {
            activeBroker.syncFromBar(stepBars[i]);
          }
          // Fold broker snapshot into the immediate `onData` atomic `set()` right after this callback.
          pendingBrokerDirtyInTick = true;
        },
        onData: (output: ReplayDataOutput) => {
          // On non-incremental rebuilds (initial cut, step back, TF switch), seed broker quote
          // without triggering SL/TP or pending fills.
          if (!output.incremental && activeBroker && output.latestCandle) {
            activeBroker.seedFromCandle(output.latestCandle);
            pendingBrokerDirtyInTick = true;
          }

          const shouldSyncBroker = pendingBrokerDirtyInTick;
          pendingBrokerDirtyInTick = false;

          set((state) => {
            const drawingsPatch = resolveChangedDrawingsPatch(
              output.cursorSec,
              state.drawingsRevision,
            );
            const brokerPatch = shouldSyncBroker
              ? {
                  ...buildBrokerSlice(),
                  simRevision: state.simRevision + 1,
                }
              : null;

            return {
              candles: output.candles,
              latestCandle: output.latestCandle,
              lastChangedBars:
                output.changedBars ?? (output.latestCandle ? [output.latestCandle] : []),
              cursorSec: output.cursorSec,
              lastUpdateIncremental: output.incremental,
              dataRevision: state.dataRevision + 1,
              ...(brokerPatch ?? {}),
              ...(drawingsPatch ?? {}),
            };
          });
        },
        onNotice: (notice: ReplayControllerNotice) => {
          set({ notice: makeNotice(notice) });
        },
      },
    });
    activeController = controller;
    return controller;
  };

  return {
    activePanelId: null,
    symbol: null,
    timeframe: null,
    status: 'idle',
    cursorSec: null,
    speed: 1,
    updateInterval: 'auto',
    autoSelectInterval: true,
    availableIntervals: ['auto', 'M1'],
    candles: [],
    latestCandle: null,
    lastChangedBars: [],
    dataRevision: 0,
    lastUpdateIncremental: false,
    previewTimeSec: null,
    notice: null,

    toolbarCollapsed: false,
    syncAllCharts: false,
    datePickerOpen: false,
    exitConfirmOpen: false,
    resumePromptSession: null,
    summaryModal: null,
    tradingSheetExpanded: false,
    settingsOpen: false,
    canStepBack: false,
    originalSnapshot: null,

    visibleDrawings: [],
    drawingsRevision: 0,

    simQuote: null,
    simSymbolSnapshot: null,
    simOverrides: createDefaultReplayOverrides(),
    simMetrics: null,
    simPositions: [],
    simPendingOrders: [],
    simClosedTrades: [],
    simRevision: 0,

    openReplay: (options: OpenReplayOptions): boolean => {
      if (!isBarReplayEnabled()) return false;

      const unsupportedReason = getReplayUnsupportedReason({
        symbol: options.symbol,
        chartType: options.chartType,
        timeframe: options.timeframe,
      });
      if (unsupportedReason) {
        set({
          notice: makeNotice({
            kind: 'warning',
            message: unsupportedReason,
            placement: 'top',
          }),
        });
        return false;
      }

      // NON-NEGOTIABLE: engage Tier-1 live-order kill-switch SYNCHRONOUSLY before any UI mounts.
      registerReplayLiveTradingBlock(options.panelId);
      useUIState.getState().setChartBarReplayActive(true);

      // Tear down any previous replay panel cleanly if switching panels.
      const prevPanel = get().activePanelId;
      if (prevPanel && prevPanel !== options.panelId) {
        unregisterReplayLiveTradingBlock(prevPanel);
      }
      cancelActivePrewarm();
      activeController?.dispose();
      activeController = null;

      activeAccountScopeKey = resolveCurrentReplayAccountScopeKey(options.accountScopeKey);
      activeFetcher = options.fetcher ?? defaultReplayHistoryFetcher;
      activeUseWarmCache = !options.fetcher;
      activeBoundaryOffsetSeconds = options.boundaryOffsetSeconds ?? 0;

      const snapshot: ReplayChartSnapshot = {
        panelId: options.panelId,
        symbol: options.symbol.trim(),
        timeframe: options.timeframe,
        chartType: options.chartType,
        visibleRange: options.visibleRange ?? null,
      };

      activeDrawingManager = new ReplayDrawingIsolationManager(options.liveDrawings ?? []);
      const initialLiveDrawings = activeDrawingManager.getLiveDrawingsSnapshot();
      lastVisibleDrawingSig = computeDrawingsSignature(initialLiveDrawings);
      pendingBrokerDirtyInTick = false;

      if (isReplayTradingEnabled()) {
        const symbolSnap =
          options.symbolSnapshotOverride ?? resolveReplaySymbolSnapshot(snapshot.symbol);
        activeBroker = new SimulatedReplayBroker(
          symbolSnap,
          { initialBalance: DEFAULT_REPLAY_INITIAL_BALANCE },
          snapshot.timeframe,
        );
      } else {
        activeBroker = null;
      }

      const controller = wireController(
        snapshot.symbol,
        snapshot.timeframe,
        activeFetcher,
        activeBoundaryOffsetSeconds,
      );

      const initialIntervals = getSupportedUpdateIntervals([snapshot.timeframe]);

      set((state) => ({
        activePanelId: snapshot.panelId,
        symbol: snapshot.symbol,
        timeframe: snapshot.timeframe,
        status: 'selecting',
        cursorSec: null,
        speed: 1,
        updateInterval: snapshot.timeframe === 'W1' || snapshot.timeframe === 'MN' ? 'D1' : 'auto',
        autoSelectInterval: !(snapshot.timeframe === 'W1' || snapshot.timeframe === 'MN'),
        availableIntervals: initialIntervals,
        candles: [],
        latestCandle: null,
        lastChangedBars: [],
        lastUpdateIncremental: false,
        previewTimeSec: null,
        notice: null,
        toolbarCollapsed: false,
        datePickerOpen: false,
        exitConfirmOpen: false,
        resumePromptSession: null,
        summaryModal: null,
        tradingSheetExpanded: false,
        settingsOpen: false,
        canStepBack: false,
        originalSnapshot: snapshot,
        visibleDrawings: activeDrawingManager?.getLiveDrawingsSnapshot() ?? [],
        drawingsRevision: state.drawingsRevision + 1,
        ...buildBrokerSlice(),
        simRevision: state.simRevision + 1,
      }));

      // If opened via "Replay from here" long-press/tap on a specific bar, cut immediately.
      if (
        options.initialCursorSec !== undefined &&
        options.initialCursorSec !== null &&
        Number.isFinite(options.initialCursorSec)
      ) {
        const baseTf = getReplayBaseTimeframe(snapshot.timeframe);
        const hint =
          options.chartCandlesHint && snapshot.timeframe === baseTf
            ? cloneReplayCandles(options.chartCandlesHint)
            : undefined;
        void controller.startAtTime(options.initialCursorSec, undefined, hint);
        return true;
      }

      // Selection-mode background prewarm on cold symbols.
      maybeStartSelectionPrewarm(snapshot.symbol, snapshot.timeframe, activeFetcher);

      // Check for a saved session for this account & symbol.
      void loadReplaySession({
        accountScopeKey: activeAccountScopeKey,
        isSymbolAvailable: options.isSymbolAvailable,
      }).then((saved) => {
        if (!saved) return;
        const cur = get();
        if (
          cur.activePanelId === snapshot.panelId &&
          cur.status === 'selecting' &&
          cur.symbol &&
          normalizeWarmSymbol(saved.symbol) === normalizeWarmSymbol(cur.symbol)
        ) {
          set({ resumePromptSession: saved });
        }
      });

      return true;
    },

    continueSavedSession: async () => {
      const saved = get().resumePromptSession;
      if (!saved || !activeController) return;

      set({ resumePromptSession: null });

      if (saved.timeframe !== get().timeframe) {
        await activeController.switchTimeframe(saved.timeframe);
      }
      activeController.setSpeed(saved.speed);
      activeController.setAutoSelectInterval(saved.autoSelectInterval);
      if (!saved.autoSelectInterval) {
        activeController.setUpdateInterval(saved.updateInterval);
      }
      await activeController.startAtTime(saved.cursorSec);
    },

    startNewSession: () => {
      set({ resumePromptSession: null });
      void clearReplaySession(activeAccountScopeKey);
      activeController?.enterSelectionMode();
    },

    enterSelectionMode: () => {
      if (!activeController) return;
      const { symbol, timeframe } = get();
      if (symbol && timeframe) {
        maybeStartSelectionPrewarm(symbol, timeframe, activeFetcher);
      }
      activeController.enterSelectionMode();
    },

    selectBarTime: async (timeSec: number, chartCandlesHint?: readonly ReplayCandle[]) => {
      if (!activeController) return;
      set({ resumePromptSession: null, datePickerOpen: false });
      const tf = get().timeframe;
      const baseTf = tf ? getReplayBaseTimeframe(tf) : 'M1';
      const hint =
        chartCandlesHint && tf === baseTf ? cloneReplayCandles(chartCandlesHint) : undefined;
      await activeController.startAtTime(timeSec, undefined, hint);
    },

    selectDateTime: async (timeSec: number) => {
      if (!activeController) return;
      set({ resumePromptSession: null, datePickerOpen: false });
      await activeController.startAtTime(timeSec);
    },

    selectFirstAvailableDay: async () => {
      if (!activeController) return;
      set({ resumePromptSession: null, datePickerOpen: false });
      await activeController.startAtFirstAvailable();
    },

    selectRandomBar: async () => {
      if (!activeController) return;
      set({ resumePromptSession: null, datePickerOpen: false });
      await activeController.startAtRandomBar();
    },

    play: () => {
      activeController?.play();
    },

    pause: () => {
      activeController?.pause();
    },

    togglePlayPause: () => {
      activeController?.togglePlayPause();
    },

    stepForward: async () => {
      if (!activeController) return false;
      return activeController.stepForward();
    },

    stepBack: async () => {
      if (!activeController) return false;
      return activeController.stepBack();
    },

    setSpeed: (speed: ReplaySpeed) => {
      activeController?.setSpeed(speed);
    },

    setUpdateInterval: (interval: ReplayUpdateInterval) => {
      activeController?.setUpdateInterval(interval);
    },

    setAutoSelectInterval: (auto: boolean) => {
      activeController?.setAutoSelectInterval(auto);
    },

    switchTimeframe: async (nextTimeframe: ReplayTimeframe) => {
      if (!activeController) return false;
      return activeController.switchTimeframe(nextTimeframe);
    },

    handleSymbolChanged: (nextSymbol: string) => {
      const state = get();
      if (!state.activePanelId || state.status === 'idle') return;
      if (state.symbol && normalizeWarmSymbol(state.symbol) === normalizeWarmSymbol(nextSymbol)) {
        return;
      }
      get().exitReplay({
        saveSession: true,
        showSummary: true,
        exitNotice: {
          kind: 'info',
          message: REPLAY_NOTICE_SYMBOL_CHANGED,
          placement: 'top',
        },
      });
    },

    jumpToRealtime: () => {
      get().exitReplay({
        saveSession: false,
        showSummary: true,
      });
    },

    requestExitReplay: () => {
      const state = get();
      if (!state.activePanelId || state.status === 'idle') return;
      // Pause playback before showing confirmation dialog.
      activeController?.pause();
      if (state.cursorSec === null) {
        get().exitReplay({ saveSession: false, showSummary: false });
        return;
      }
      set({ exitConfirmOpen: true });
    },

    exitReplay: (options?: ExitReplayOptions): ReplayDrawingRecordLike[] => {
      const state = get();
      const panelId = state.activePanelId;

      const saveSession = options?.saveSession === true;
      const showSummary = options?.showSummary !== false;

      if (saveSession && state.symbol && state.timeframe && state.cursorSec !== null) {
        void saveReplaySession(
          {
            symbol: state.symbol,
            timeframe: state.timeframe,
            cursorSec: state.cursorSec,
            status: state.status === 'ready' ? 'ready' : 'paused',
            speed: state.speed,
            updateInterval: state.updateInterval,
            autoSelectInterval: state.autoSelectInterval,
          },
          activeAccountScopeKey,
        );
      } else if (options?.saveSession === false) {
        void clearReplaySession(activeAccountScopeKey);
      }

      let summary: ReplaySessionSummary | null = null;
      if (showSummary && activeBroker && activeBroker.hasActivity()) {
        summary = activeBroker.buildSessionSummary();
      }

      const restoredLiveDrawings = activeDrawingManager
        ? activeDrawingManager.exitAndRestoreLiveDrawings()
        : [];

      cancelActivePrewarm();
      activeController?.dispose();
      activeController = null;
      activeBroker = null;
      activeDrawingManager = null;
      lastVisibleDrawingSig = '';
      pendingBrokerDirtyInTick = false;

      if (panelId) {
        unregisterReplayLiveTradingBlock(panelId);
      }
      useUIState.getState().setChartBarReplayActive(false);

      set((prev) => ({
        activePanelId: null,
        symbol: null,
        timeframe: null,
        status: 'idle',
        cursorSec: null,
        candles: [],
        latestCandle: null,
        lastChangedBars: [],
        lastUpdateIncremental: false,
        previewTimeSec: null,
        dataRevision: prev.dataRevision + 1,
        toolbarCollapsed: false,
        datePickerOpen: false,
        exitConfirmOpen: false,
        resumePromptSession: null,
        tradingSheetExpanded: false,
        settingsOpen: false,
        canStepBack: false,
        originalSnapshot: null,
        visibleDrawings: restoredLiveDrawings,
        drawingsRevision: prev.drawingsRevision + 1,
        summaryModal: summary,
        notice: options?.exitNotice ? makeNotice(options.exitNotice) : null,
        ...buildBrokerSlice(),
        simRevision: prev.simRevision + 1,
      }));

      return restoredLiveDrawings;
    },

    teardownForSessionChange: () => {
      const state = get();
      if (!state.activePanelId && state.status === 'idle') {
        useUIState.getState().setChartBarReplayActive(false);
        return;
      }
      get().exitReplay({
        saveSession: false,
        showSummary: false,
      });
    },

    setPreviewTimeSec: (timeSec: number | null) =>
      set((state) => (state.previewTimeSec === timeSec ? state : { previewTimeSec: timeSec })),
    setToolbarCollapsed: (collapsed: boolean) => set({ toolbarCollapsed: collapsed }),
    setSyncAllCharts: (sync: boolean) => set({ syncAllCharts: sync }),
    setDatePickerOpen: (open: boolean) => set({ datePickerOpen: open }),
    setExitConfirmOpen: (open: boolean) => set({ exitConfirmOpen: open }),
    setTradingSheetExpanded: (expanded: boolean) => set({ tradingSheetExpanded: expanded }),
    setSettingsOpen: (open: boolean) => set({ settingsOpen: open }),
    emitNotice: (notice: Omit<ReplayNotice, 'id'>) => set({ notice: makeNotice(notice) }),
    dismissNotice: () => set({ notice: null }),
    dismissSummaryModal: () => set({ summaryModal: null }),

    loadEarlierReplayHistory: async (beforeSec: number) => {
      if (!activeController) return [];
      return activeController.loadEarlierHistory(beforeSec);
    },

    saveCursorSnapshotNow: async () => {
      const state = get();
      if (!state.activePanelId || !state.symbol || !state.timeframe || state.cursorSec === null) {
        return;
      }
      await saveReplaySession(
        {
          symbol: state.symbol,
          timeframe: state.timeframe,
          cursorSec: state.cursorSec,
          status: state.status === 'ready' ? 'ready' : 'paused',
          speed: state.speed,
          updateInterval: state.updateInterval,
          autoSelectInterval: state.autoSelectInterval,
        },
        activeAccountScopeKey,
      );
    },

    syncReplayDrawingsFromChart: (nextDrawings: readonly ReplayDrawingRecordLike[]) => {
      const cursorSec = get().cursorSec;
      if (!activeDrawingManager || cursorSec === null) return;
      activeDrawingManager.syncFromReplayChartDrawings(nextDrawings, cursorSec);
      const visible = activeDrawingManager.getVisibleDrawingsAtCursor(cursorSec);
      lastVisibleDrawingSig = computeDrawingsSignature(visible);
      set((state) => ({
        visibleDrawings: visible,
        drawingsRevision: state.drawingsRevision + 1,
      }));
    },

    getLiveDrawingsToRestore: () =>
      activeDrawingManager ? activeDrawingManager.getLiveDrawingsSnapshot() : [],

    simPlaceMarketOrder: (params: SimPlaceMarketOrderInput) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const position = activeBroker.placeMarketOrder({
          ...params,
          isPlaying: get().status === 'playing',
        });
        syncBrokerIntoStore();
        return { ok: true, data: position };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to place simulated order',
        };
      }
    },

    simPlacePendingOrder: (params: SimPlacePendingOrderInput) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const order = activeBroker.placePendingOrder({
          ...params,
          isPlaying: get().status === 'playing',
        });
        syncBrokerIntoStore();
        return { ok: true, data: order };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to place pending order',
        };
      }
    },

    simModifyPosition: (input, patch) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const normalized: SimModifyPositionInput =
          typeof input === 'string'
            ? { positionId: input, sl: patch?.sl, tp: patch?.tp }
            : input;
        const updated = activeBroker.modifyPosition({
          ...normalized,
          isPlaying: get().status === 'playing',
        });
        syncBrokerIntoStore();
        return { ok: true, data: updated };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to modify simulated position',
        };
      }
    },

    simClosePosition: (input, volumeOrOptions) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const positionId = typeof input === 'string' ? input : input.positionId;
        const volume =
          typeof input === 'object'
            ? input.volume
            : typeof volumeOrOptions === 'number'
              ? volumeOrOptions
              : volumeOrOptions?.volume;
        const closed = activeBroker.closePosition(positionId, {
          volume,
          isPlaying: get().status === 'playing',
          reason: 'manual',
        });
        syncBrokerIntoStore();
        return { ok: true, data: closed };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to close simulated position',
        };
      }
    },

    simCloseAllPositions: () => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const closed = activeBroker.closeAllPositions({
          isPlaying: get().status === 'playing',
          reason: 'manual',
        });
        syncBrokerIntoStore();
        return { ok: true, data: closed };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to close simulated positions',
        };
      }
    },

    simDoublePosition: (positionId: string) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const pos = activeBroker.doublePosition(positionId, get().status === 'playing');
        syncBrokerIntoStore();
        return { ok: true, data: pos };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to double simulated position',
        };
      }
    },

    simReversePosition: (positionId: string) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const pos = activeBroker.reversePosition(positionId, get().status === 'playing');
        syncBrokerIntoStore();
        return { ok: true, data: pos };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to reverse simulated position',
        };
      }
    },

    simModifyPendingOrder: (input, patch) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const normalized: SimModifyPendingOrderInput =
          typeof input === 'string'
            ? { orderId: input, price: patch?.price, sl: patch?.sl, tp: patch?.tp }
            : input;
        const updated = activeBroker.modifyPendingOrder({
          ...normalized,
          isPlaying: get().status === 'playing',
        });
        syncBrokerIntoStore();
        return { ok: true, data: updated };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to modify pending order',
        };
      }
    },

    simCancelPendingOrder: (input) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const orderId = typeof input === 'string' ? input : input.orderId;
        const ok = activeBroker.cancelPendingOrder(orderId, get().status === 'playing');
        syncBrokerIntoStore();
        return { ok: true, data: ok };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to cancel pending order',
        };
      }
    },

    simUpdateOverrides: (overrides: Partial<ReplayBrokerOverrides>) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const updated = activeBroker.updateOverrides(overrides);
        syncBrokerIntoStore();
        return { ok: true, data: updated };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to update replay settings',
        };
      }
    },

    simResetAccount: (overrides?: Partial<ReplayBrokerOverrides>) => {
      if (!isReplayTradingEnabled() || !activeBroker) {
        return { ok: false, error: 'Simulated replay trading is unavailable' };
      }
      try {
        const metrics = activeBroker.resetAccount(overrides);
        syncBrokerIntoStore();
        return { ok: true, data: metrics };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Failed to reset simulated account',
        };
      }
    },
  };
});

/** Convenience selector: true when any chart panel has an active replay session. */
export function selectIsReplayActive(state: ReplayStoreState): boolean {
  return state.activePanelId !== null && state.status !== 'idle';
}

/** Convenience selector: true when live market data/overlays should be frozen on a panel. */
export function selectIsReplayDataFrozen(state: ReplayStoreState, panelId?: string): boolean {
  if (!state.activePanelId || state.status === 'idle') return false;
  if (panelId && state.activePanelId !== panelId) return false;
  return state.status !== 'selecting';
}

// Reclaim speculative selection prewarm bars and trim inactive replay buffers under OS
// memory pressure or backgrounding while leaving active foreground playback uninterrupted.
registerMemoryPressureListener((reason) => {
  cancelActivePrewarm();
  const currentStatus = useReplayStore.getState().status;
  if (currentStatus !== 'playing') {
    activeController?.trimMemory(reason);
  }
});
