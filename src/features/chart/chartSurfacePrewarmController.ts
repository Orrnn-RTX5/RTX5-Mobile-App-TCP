// =============================================================================
// FILE: src/features/chart/chartSurfacePrewarmController.ts
//
// Lightweight imperative coordination bridge between Quotes (ActionSheet settle
// & Chart option tap) and the Chart WebView surface.
//
// Keeps Quotes decoupled from `ChartScreen` while allowing an explicit user
// interaction on Quotes (opening a symbol ActionSheet or tapping "Chart") to:
//   1. Boot the Chart WebView surface on demand (including Android, where cold
//      startup deliberately skips speculative background Chromium boot).
//   2. Recover a hidden WebView process killed by the OS or expand a 1x1
//      collapsed Android canvas after memory pressure / backgrounding.
//   3. Notify a mounted, ready Chart screen when prefetched real backend
//      candles finish landing in `candleMemoryCache` so the hidden surface can
//      paint before the tab reveal instead of flashing blank.
// =============================================================================

import { normalizeSymbol, normalizeCandleHistoryTimeframeStrict } from '../../domain/candles/core/candles';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
} from '../../utils/devicePerformanceTier';

export type ChartSurfacePrewarmRequest = {
  seq: number;
  symbol: string;
  rawSymbol: string;
  timeframe: string;
  immediate: boolean;
  requestedAt: number;
};

export type ChartSurfacePrefetchReadyEvent = {
  seq: number;
  symbol: string;
  timeframe: string;
  readyAt: number;
};

type PrewarmListener = () => void;

type ChartSurfacePrewarmGlobal = typeof globalThis & {
  __rtx5ChartSurfacePrewarmRequested?: boolean;
  __rtx5ChartSurfacePrewarmSeq?: number;
  __rtx5ChartSurfacePrewarmRequest?: ChartSurfacePrewarmRequest | null;
  __rtx5ChartSurfacePrefetchReadySeq?: number;
  __rtx5ChartSurfacePrefetchReadyEvent?: ChartSurfacePrefetchReadyEvent | null;
  __rtx5ChartSurfacePreviewCancelSeq?: number;
};

const controllerGlobal = globalThis as ChartSurfacePrewarmGlobal;

const prewarmListeners = new Set<PrewarmListener>();
const prefetchReadyListeners = new Set<PrewarmListener>();
const previewCancelListeners = new Set<PrewarmListener>();

function emitListeners(listeners: Set<PrewarmListener>): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // Never let a single subscriber error break chart prewarm coordination.
    }
  }
}

/**
 * Signals that the user has expressed intent to inspect a chart (e.g., settled
 * on a Quotes symbol ActionSheet or tapped "Chart"). Latches the on-demand
 * surface boot flag and notifies any mounted Chart screen to recover a killed
 * WebView or collapsed Android canvas before the Chart tab becomes visible.
 */
export function requestChartSurfacePrewarm(options?: {
  symbol?: string;
  timeframe?: string;
  immediate?: boolean;
}): void {
  const isImmediate = options?.immediate === true;
  if (!isImmediate && (shouldConserveDeviceMemory() || !hasConfirmedHighRamDevice())) {
    return;
  }
  const rawSymbol = options?.symbol ? options.symbol.trim() : '';
  const normalizedSymbol = rawSymbol ? normalizeSymbol(rawSymbol) : '';
  const normalizedTimeframe = options?.timeframe
    ? (normalizeCandleHistoryTimeframeStrict(options.timeframe) ?? options.timeframe.trim().toUpperCase())
    : '';
  const nextSeq = (controllerGlobal.__rtx5ChartSurfacePrewarmSeq ?? 0) + 1;

  controllerGlobal.__rtx5ChartSurfacePrewarmRequested = true;
  controllerGlobal.__rtx5ChartSurfacePrewarmSeq = nextSeq;
  controllerGlobal.__rtx5ChartSurfacePrewarmRequest = {
    seq: nextSeq,
    symbol: normalizedSymbol,
    rawSymbol,
    timeframe: normalizedTimeframe,
    immediate: options?.immediate === true,
    requestedAt: Date.now(),
  };

  emitListeners(prewarmListeners);
}

/**
 * Signals that real backend candle history for `(symbol, timeframe)` finished
 * writing into `candleMemoryCache` via prefetch. A mounted, initialized hidden
 * Chart screen targeting that exact context can paint those real bars right
 * away instead of waiting for post-focus React activation.
 */
export function notifyChartSurfacePrefetchReady(symbol: string, timeframe: string): void {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeCandleHistoryTimeframeStrict(timeframe);
  if (!normalizedSymbol || !normalizedTimeframe) {
    return;
  }

  const nextSeq = (controllerGlobal.__rtx5ChartSurfacePrefetchReadySeq ?? 0) + 1;
  controllerGlobal.__rtx5ChartSurfacePrefetchReadySeq = nextSeq;
  controllerGlobal.__rtx5ChartSurfacePrefetchReadyEvent = {
    seq: nextSeq,
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
    readyAt: Date.now(),
  };

  emitListeners(prefetchReadyListeners);
}

export function isChartSurfacePrewarmRequested(): boolean {
  return controllerGlobal.__rtx5ChartSurfacePrewarmRequested === true;
}

export function getChartSurfacePrewarmRequest(): ChartSurfacePrewarmRequest | null {
  return controllerGlobal.__rtx5ChartSurfacePrewarmRequest ?? null;
}

export function getChartSurfacePrefetchReadyEvent(): ChartSurfacePrefetchReadyEvent | null {
  return controllerGlobal.__rtx5ChartSurfacePrefetchReadyEvent ?? null;
}

export function subscribeChartSurfacePrewarm(listener: PrewarmListener): () => void {
  prewarmListeners.add(listener);
  return () => {
    prewarmListeners.delete(listener);
  };
}

export function subscribeChartSurfacePrefetchReady(listener: PrewarmListener): () => void {
  prefetchReadyListeners.add(listener);
  return () => {
    prefetchReadyListeners.delete(listener);
  };
}

/**
 * Signals that the user dismissed the Quotes ActionSheet (or chose a non-Chart
 * destination) without opening Chart. Clears the pending preview target and
 * asks the hidden Chart WebView to restore its actual active symbol so a later
 * bottom-tab tap on Chart never shows the cancelled symbol.
 */
export function cancelChartSurfacePrewarmPreview(): void {
  controllerGlobal.__rtx5ChartSurfacePrewarmRequest = null;
  controllerGlobal.__rtx5ChartSurfacePreviewCancelSeq =
    (controllerGlobal.__rtx5ChartSurfacePreviewCancelSeq ?? 0) + 1;
  emitListeners(previewCancelListeners);
}

export function subscribeChartSurfacePreviewCancel(listener: PrewarmListener): () => void {
  previewCancelListeners.add(listener);
  return () => {
    previewCancelListeners.delete(listener);
  };
}

export function resetChartSurfacePrewarmForTests(): void {
  controllerGlobal.__rtx5ChartSurfacePrewarmRequested = false;
  controllerGlobal.__rtx5ChartSurfacePrewarmSeq = 0;
  controllerGlobal.__rtx5ChartSurfacePrewarmRequest = null;
  controllerGlobal.__rtx5ChartSurfacePrefetchReadySeq = 0;
  controllerGlobal.__rtx5ChartSurfacePrefetchReadyEvent = null;
  controllerGlobal.__rtx5ChartSurfacePreviewCancelSeq = 0;
  prewarmListeners.clear();
  prefetchReadyListeners.clear();
  previewCancelListeners.clear();
}
