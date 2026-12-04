/**
 * ReplayChartAdapter implementation for React Native WebView Lightweight Charts.
 *
 * Performance & isolation guarantees:
 * - On incremental steps (including 30x playback), sends ONLY the single `latestCandle`
 *   via `window.updateReplayTick(...)` (zero full-array serialization over RN bridge).
 * - On full rebuilds (initial cut, step back, timeframe switch, earlier history),
 *   uses `window.updateChartData(...)`.
 * - Removes live ASK / LAST / Bid guide lines on freeze so faraway live prices
 *   never compress historical Y-axis auto-scale.
 * - Toggles WebView touch-scissors pick mode cleanly without blocking native pan/pinch.
 */

import type {
  ReplayBatchChartUpdate,
  ReplayCandle,
  ReplayChartAdapter,
  ReplayChartSnapshot,
  ReplayPriceQuote,
} from './types';

export interface WebViewReplayAdapterDeps {
  injectJavaScript: (script: string) => void;
  getDataContextSig: () => string;
  getChartType: () => string;
  onRestoreLiveChart: (snapshot: ReplayChartSnapshot) => void;
}

function serializeReplayBarForChart(candle: ReplayCandle, chartType: string) {
  const normalizedType = chartType.trim().toLowerCase();
  if (normalizedType === 'line' || normalizedType === 'area') {
    return {
      time: Math.floor(candle.time),
      value: candle.close,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
    };
  }
  return {
    time: Math.floor(candle.time),
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    volume: candle.volume,
    ...(candle.tickVolume !== undefined ? { tickVolume: candle.tickVolume } : {}),
    ...(candle.realVolume !== undefined ? { realVolume: candle.realVolume } : {}),
  };
}

export function createWebViewReplayChartAdapter(
  deps: WebViewReplayAdapterDeps,
): ReplayChartAdapter {
  let replayRevision = 1;

  return {
    setSeriesData(candles, options) {
      const chartType = deps.getChartType();
      const dataContextSig = deps.getDataContextSig();
      const serialized = candles.map((c) => serializeReplayBarForChart(c, chartType));
      const opts = {
        preserveVisibleLogicalSpan: !options?.resetVisibleRange,
        resetVisibleRange: options?.resetVisibleRange === true,
        dataContextSig,
        replayMode: true,
      };
      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.setCandleCountdownActive === 'function') {
              window.setCandleCountdownActive(false);
            }
            if (typeof window.setCandleCountdownLiveDataActive === 'function') {
              window.setCandleCountdownLiveDataActive(false);
            }
            if (typeof window.setReplayModeActive === 'function') {
              window.setReplayModeActive(true);
            }
            if (typeof window.updateChartData === 'function') {
              window.updateChartData(${JSON.stringify(serialized)}, ${JSON.stringify(opts)});
            }
          } catch (_e) {}
        })();
        true;
      `);
    },

    updateLatestCandle(candle: ReplayCandle, quote: ReplayPriceQuote | null) {
      const chartType = deps.getChartType();
      const dataContextSig = deps.getDataContextSig();
      const serializedBar = serializeReplayBarForChart(candle, chartType);
      replayRevision += 1;

      const payload = {
        candle: serializedBar,
        dataContextSig,
        livePrice: quote ? quote.bid : candle.close,
        liveAsk: quote ? quote.ask : null,
        showLivePriceLine: true,
        revision: replayRevision,
      };

      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.updateReplayTick === 'function') {
              window.updateReplayTick(${JSON.stringify(payload)});
            } else if (typeof window.updateTick === 'function') {
              window.updateTick(${JSON.stringify(serializedBar)});
            }
          } catch (_e) {}
        })();
        true;
      `);
    },

    updateReplayBatch(batch: ReplayBatchChartUpdate) {
      if (!batch.candles || batch.candles.length === 0) return;
      const chartType = deps.getChartType();
      const dataContextSig = deps.getDataContextSig();
      const serialized = batch.candles.map((c) => serializeReplayBarForChart(c, chartType));
      const last = batch.candles[batch.candles.length - 1];
      replayRevision += 1;

      const payload: Record<string, unknown> = {
        candles: serialized,
        dataContextSig,
        livePrice: batch.quote ? batch.quote.bid : last.close,
        liveAsk: batch.quote ? batch.quote.ask : null,
        showLivePriceLine: true,
        revision: replayRevision,
      };
      if (batch.overlayPayload !== undefined) {
        payload.overlayPayload = batch.overlayPayload;
      } else if (batch.overlayPatches && batch.overlayPatches.length > 0) {
        payload.overlayPatches = batch.overlayPatches;
      }

      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.updateReplayBatch === 'function') {
              window.updateReplayBatch(${JSON.stringify(payload)});
            } else if (typeof window.updateReplayTick === 'function') {
              window.updateReplayTick({
                candle: ${JSON.stringify(serialized[serialized.length - 1])},
                dataContextSig: ${JSON.stringify(dataContextSig)},
                livePrice: ${JSON.stringify(payload.livePrice)},
                liveAsk: ${JSON.stringify(payload.liveAsk)},
                showLivePriceLine: true,
              });
            }
          } catch (_e) {}
        })();
        true;
      `);
    },

    clearLivePriceLines() {
      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.setReplayModeActive === 'function') {
              window.setReplayModeActive(true);
            }
            if (typeof window.setAskPriceLine === 'function') {
              window.setAskPriceLine(null);
            }
            if (typeof window.setBidPriceLine === 'function') {
              window.setBidPriceLine(null);
            }
            if (typeof window.setLastPriceLineVisible === 'function') {
              window.setLastPriceLineVisible(false);
            }
            if (typeof window.setCandleCountdownActive === 'function') {
              window.setCandleCountdownActive(false);
            }
            if (typeof window.setCandleCountdownLiveDataActive === 'function') {
              window.setCandleCountdownLiveDataActive(false);
            }
          } catch (_e) {}
        })();
        true;
      `);
    },

    setSelectionPickMode(enabled: boolean) {
      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.setReplayCutPickMode === 'function') {
              window.setReplayCutPickMode(${enabled ? 'true' : 'false'});
            }
          } catch (_e) {}
        })();
        true;
      `);
    },

    restoreLiveChart(snapshot: ReplayChartSnapshot) {
      deps.injectJavaScript(`
        (function() {
          try {
            if (typeof window.setReplayCutPickMode === 'function') {
              window.setReplayCutPickMode(false);
            }
            if (typeof window.setReplayModeActive === 'function') {
              window.setReplayModeActive(false);
            }
            if (typeof window.setLastPriceLineVisible === 'function') {
              window.setLastPriceLineVisible(true);
            }
          } catch (_e) {}
        })();
        true;
      `);
      deps.onRestoreLiveChart(snapshot);
    },
  };
}
