/**
 * Authoritative live candle hook.
 *
 * Candle formation now lives in one shared engine instead of being rebuilt
 * inside every mounted chart screen. That makes the chart resilient to
 * refreshes, remounts, and screen transitions while keeping one canonical
 * candle stream per symbol/timeframe.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  EMPTY_CANDLES,
  liveCandleStream as liveCandlesEngine,
  type CandleParams,
} from '../stream/liveCandleStream';
import { quotesWsService } from '../../../api/ws/quotesSocket';
import {
  normalizeSymbol,
  normalizeTimeframeStrict,
} from '../core/candles';
import { normalizeTimestampToMs } from '../core/timeframeUtils';
import { hasLiveQuoteFeedData, useMarketData } from '../../../query/websocket';
import { hydratePersistedCandleCache } from '../state/persistedCandleCache';
import { useUserPreferences } from '../../../state/userPreferences';
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../../../state/publicBrokerContext';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../../market/quotePolicy';
import {
  isOrrnnDemoPublicMarketSelection,
} from '../../../api/orrnnDemoPublicMarket';
import { getMarketOrderBurstRemainingMs, isMarketOrderBurstActive } from '../../../api/orders/marketOrderInFlight';
import { deferUntilAndroidKeyboardGlideSettled } from '../../../ui/components/androidKeyboardGlideState';
import { useOrrnnDemoPublicCandles } from './useOrrnnDemoPublicCandles';

// Cache the empty-snapshot reference for useSyncExternalStore. Returning a new
// `[]` each call would trip React's "cache the snapshot" guard and infinite-loop.
const emptyCandles = EMPTY_CANDLES as CandleParams[];
const EMPTY_STREAM_SNAPSHOT_KEY = 'empty';
const getEmptyStreamSnapshotKey = () => EMPTY_STREAM_SNAPSHOT_KEY;
const NOOP_PUBLIC_BROKER_SUBSCRIBE = () => () => { };
const LIVE_TICK_STALE_MS = MARKET_QUOTE_STALE_AFTER_MS;

export type UseLiveCandlesOptions = {
  /**
   * When true, keep the stream subscription 100% live in `liveCandlesEngine`
   * while skipping React re-renders for forming-bar price/volume-only ticks.
   * React still commits on loading/error/connectivity/cache/history-provenance
   * changes, candle-count changes (first load, bar rollover, pagination), and
   * first/last candle timestamp changes.
   */
  skipTailPriceOnlyRenders?: boolean;
};

const LiveCandlesOptionsContext =
  typeof createContext === 'function'
    ? createContext<UseLiveCandlesOptions | undefined>(undefined)
    : null;

/**
 * Optional scoped provider allowing a host screen (such as native ChartScreen,
 * whose live forming candle is painted directly into WebView via imperative
 * `paintCanonicalLiveTick`) to opt its subtree's `useLiveCandles` calls into
 * structural-only React commits without altering other callers.
 */
export function LiveCandlesOptionsProvider({
  value,
  children,
}: {
  value: UseLiveCandlesOptions | undefined;
  children: React.ReactNode;
}) {
  if (!LiveCandlesOptionsContext) {
    return children as React.ReactElement;
  }
  return React.createElement(LiveCandlesOptionsContext.Provider, { value }, children);
}

const getCandleStreamSnapshotKey = (
  symbol: string,
  timeframe: string,
  skipTailPriceOnlyRenders = false,
): string => {
  const state = liveCandlesEngine.getState(symbol, timeframe);
  if (!state) {
    return EMPTY_STREAM_SNAPSHOT_KEY;
  }

  const first = state.candles[0];
  const last = state.candles[state.candles.length - 1];

  if (skipTailPriceOnlyRenders) {
    return [
      state.requestId,
      state.loading ? 1 : 0,
      state.error ?? '',
      state.isLiveConnected ? 1 : 0,
      state.seededFromCache ? 1 : 0,
      hasCommittedHistoryCandles(state.candles) ? 1 : 0,
      state.candles.length,
      first?.time ?? '',
      last?.time ?? '',
    ].join('|');
  }

  return [
    state.requestId,
    state.loading ? 1 : 0,
    state.error ?? '',
    state.isLiveConnected ? 1 : 0,

    // Consumers gate the chart's loading overlay on this, so a change must be
    // able to move the key on its own — otherwise the flag can flip inside the
    // engine and never reach React.
    state.seededFromCache ? 1 : 0,
    state.lastUpdateTime ?? 0,
    state.candles.length,
    last?.time ?? '',
    last?.open ?? '',
    last?.high ?? '',
    last?.low ?? '',
    last?.close ?? '',
  ].join('|');
};

const getQuotePrice = (quote: Record<string, any> | undefined): number | null => {
  if (quote && typeof quote.bid === 'number' && Number.isFinite(quote.bid)) {
    return quote.bid;
  }

  if (quote && typeof quote.ask === 'number' && Number.isFinite(quote.ask)) {
    return quote.ask;
  }

  return null;
};

export type LivePriceTick = {
  time: number;
  timestamp: number;
  close: number;
  bid?: number;
  ask?: number;
};

const getQuoteTimestampMs = (quote: Record<string, any> | undefined): number | null => {
  if (!quote) {
    return null;
  }

  const lastReceivedAt = normalizeTimestampToMs(quote.lastReceivedAt);
  const lastTickAt = normalizeTimestampToMs(quote.lastTickAt);
  const freshnessAnchor = lastReceivedAt ?? lastTickAt;
  if (freshnessAnchor !== null && Date.now() - freshnessAnchor > LIVE_TICK_STALE_MS) {
    return null;
  }

  if (lastReceivedAt !== null) {
    return lastReceivedAt;
  }

  const candidates = [quote.time, quote.timestamp, quote.t];
  for (const candidate of candidates) {
    const normalized = normalizeTimestampToMs(candidate);
    if (normalized !== null) {
      return normalized;
    }
  }

  return null;
};

export type { CandleParams } from '../stream/liveCandleStream';

const hasCommittedHistoryCandles = (candles: readonly CandleParams[]): boolean =>
  candles.some((candle) => candle.source === 'history' || candle.source === 'rest' || candle.closed === true);

/**
 * React hook that binds a specific market symbol and timeframe to the `LiveCandleStreamManager`.
 * 
 * - Triggers WebSocket subscription logic for the requested stream.
 * - Utilizes `useSyncExternalStore` for optimized, tearing-free React renders.
 * - Manages the lifecycle of cache hydration and prefetching when the component mounts.
 * 
 * @param symbol The requested market symbol (e.g. 'EURUSD').
 * @param timeframe The requested bucket size (e.g. 'M1').
 * @returns An object containing the active candle series and pagination/refresh controllers.
 */
export function useLiveCandles(
  symbol: string,
  timeframe: string,
  active = true,
  commitIntervalMs = 0,
  options?: UseLiveCandlesOptions,
) {
  const contextOptions = LiveCandlesOptionsContext ? useContext(LiveCandlesOptionsContext) : undefined;
  const skipTailPriceOnlyRenders =
    options?.skipTailPriceOnlyRenders ?? contextOptions?.skipTailPriceOnlyRenders ?? false;
  const normalizedSymbol = useMemo(() => normalizeSymbol(symbol), [symbol]);
  const normalizedTimeframe = useMemo(() => normalizeTimeframeStrict(timeframe), [timeframe]);
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const selectedBrokerId = useUserPreferences((state) => state.brokerId);
  useSyncExternalStore(
    isLoggedIn ? NOOP_PUBLIC_BROKER_SUBSCRIBE : subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  const isPublicDemoSelection = isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  const isPublicDemoActive = active && isPublicDemoSelection;
  const publicDemoCandles = useOrrnnDemoPublicCandles(
    symbol,
    timeframe,
    isPublicDemoActive,
  );

  const isLiveActive = active && isLoggedIn;
  const safeCommitIntervalMs = Math.max(0, Math.floor(commitIntervalMs));

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!isLiveActive || !normalizedSymbol || !normalizedTimeframe) {
        return () => { };
      }

      // Contract v3: live candles come from the same /ws/feed socket
      // (subscribe_candles). They append to REST history, which can lag hours
      // behind. Quote ticks keep extending the active candle as well.
      const unsubscribeCandleDemand = quotesWsService.subscribeToCandles(
        normalizedSymbol,
        normalizedTimeframe,
      );

      const unsubscribeQuoteDemand = quotesWsService.subscribeToSymbol(symbol, () => { });
      let disposed = false;
      let lastNotificationAt = 0;
      let notificationTimer: ReturnType<typeof setTimeout> | null = null;
      const readLoadStateKey = () => {
        const state = liveCandlesEngine.getState(normalizedSymbol, normalizedTimeframe);
        return state ? `${state.loading ? 1 : 0}|${state.error ?? ''}` : '';
      };

      let lastNotifiedLoadStateKey = readLoadStateKey();
      let lastNotifiedStructuralKey = skipTailPriceOnlyRenders
        ? getCandleStreamSnapshotKey(normalizedSymbol, normalizedTimeframe, true)
        : '';
      const notifyReact = () => {
        if (disposed) {
          return;
        }
        if (notificationTimer !== null) {
          clearTimeout(notificationTimer);
        }

        notificationTimer = null;
        let currentStructuralKey = '';
        if (skipTailPriceOnlyRenders) {
          currentStructuralKey = getCandleStreamSnapshotKey(
            normalizedSymbol,
            normalizedTimeframe,
            true,
          );
          if (currentStructuralKey === lastNotifiedStructuralKey) {
            return;
          }
        }
        if (safeCommitIntervalMs > 0 && readLoadStateKey() === lastNotifiedLoadStateKey) {
          if (isMarketOrderBurstActive()) {
            notificationTimer = setTimeout(notifyReact, Math.max(40, getMarketOrderBurstRemainingMs() + 16));
            (notificationTimer as { unref?: () => void }).unref?.();
            return;
          }
          if (deferUntilAndroidKeyboardGlideSettled(notifyReact)) {
            return;
          }
        }

        lastNotificationAt = Date.now();
        lastNotifiedLoadStateKey = readLoadStateKey();
        if (skipTailPriceOnlyRenders) {
          lastNotifiedStructuralKey = currentStructuralKey;
        }
        listener();
      };

      const scheduleReactNotification = () => {
        if (skipTailPriceOnlyRenders) {
          const currentStructuralKey = getCandleStreamSnapshotKey(
            normalizedSymbol,
            normalizedTimeframe,
            true,
          );
          if (currentStructuralKey === lastNotifiedStructuralKey) {
            return;
          }
        }

        if (safeCommitIntervalMs === 0) {
          notifyReact();
          return;
        }

        // History arriving (loading -> false) or failing is what removes the
        // loading cover; it must not wait up to a full live-tick throttle
        // window behind an unrelated tick notification.
        if (readLoadStateKey() !== lastNotifiedLoadStateKey) {
          notifyReact();
          return;
        }

        if (notificationTimer !== null) {
          return;
        }

        const elapsedMs = Date.now() - lastNotificationAt;
        const baseDelayMs = Math.max(0, safeCommitIntervalMs - elapsedMs);
        const delayMs = isMarketOrderBurstActive()
          ? Math.max(baseDelayMs, getMarketOrderBurstRemainingMs() + 16)
          : baseDelayMs;

        if (delayMs === 0) {
          notifyReact();
          return;
        }

        notificationTimer = setTimeout(notifyReact, delayMs);
        (notificationTimer as { unref?: () => void }).unref?.();
      };

      const unsubscribeEngine = liveCandlesEngine.subscribe(
        normalizedSymbol,
        normalizedTimeframe,
        scheduleReactNotification,
      );

      return () => {
        disposed = true;
        if (notificationTimer !== null) {
          clearTimeout(notificationTimer);
          notificationTimer = null;
        }

        unsubscribeQuoteDemand();
        unsubscribeEngine();
        unsubscribeCandleDemand();
      };
    },
    [
      isLiveActive,
      normalizedSymbol,
      normalizedTimeframe,
      safeCommitIntervalMs,
      skipTailPriceOnlyRenders,
      symbol,
    ],
  );

  const getSnapshot = useCallback(() => {
    // Must mirror the subscribe gate. An inactive instance never subscribes,
    // so its snapshot must stay frozen too — if it kept returning the live
    // stream key, every candle tick would fail React's store-consistency check
    // and force synchronous re-renders of hidden retained screens (warmed
    // routes, chart previews) that share the focused chart's symbol/timeframe.
    if (!isLiveActive || !normalizedSymbol || !normalizedTimeframe) {
      return EMPTY_STREAM_SNAPSHOT_KEY;
    }

    return getCandleStreamSnapshotKey(
      normalizedSymbol,
      normalizedTimeframe,
      skipTailPriceOnlyRenders,
    );
  }, [isLiveActive, normalizedSymbol, normalizedTimeframe, skipTailPriceOnlyRenders]);

  const streamSnapshotKey = useSyncExternalStore(subscribe, getSnapshot, getEmptyStreamSnapshotKey);

  const engineCandles = useMemo(() => {
    if (!normalizedSymbol || !normalizedTimeframe) {
      return emptyCandles;
    }

    return liveCandlesEngine.getCandles(normalizedSymbol, normalizedTimeframe);
  }, [normalizedSymbol, normalizedTimeframe, streamSnapshotKey]);

  const streamState = useMemo(() => {
    if (!normalizedSymbol || !normalizedTimeframe) {
      return null;
    }

    return liveCandlesEngine.getState(normalizedSymbol, normalizedTimeframe);
  }, [normalizedSymbol, normalizedTimeframe, streamSnapshotKey]);

  // Eagerly prefetch history on symbol/timeframe change so the engine
  // starts fetching before the full subscribe lifecycle completes.
  useEffect(() => {
    if (!isLiveActive || !normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    void liveCandlesEngine.prefetchHistory(normalizedSymbol, normalizedTimeframe);
  }, [isLiveActive, normalizedSymbol, normalizedTimeframe]);

  useEffect(() => {
    if (!isLiveActive || !normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    let cancelled = false;
    void hydratePersistedCandleCache(normalizedSymbol, normalizedTimeframe).then((hydratedCandles) => {
      if (!cancelled && hydratedCandles.length > 0) {
        liveCandlesEngine.hydrateFromCache(
          normalizedSymbol,
          normalizedTimeframe,
          hydratedCandles as CandleParams[],
        );
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isLiveActive, normalizedSymbol, normalizedTimeframe]);

  const candles = useMemo(() => engineCandles, [engineCandles]);
  const hasHistoryCandles = useMemo(() => hasCommittedHistoryCandles(engineCandles), [engineCandles]);

  const refresh = useCallback(() => {
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    liveCandlesEngine.refresh(normalizedSymbol, normalizedTimeframe);
  }, [normalizedSymbol, normalizedTimeframe]);

  const paginate = useCallback(() => {
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    liveCandlesEngine.paginateHistory(normalizedSymbol, normalizedTimeframe);
  }, [normalizedSymbol, normalizedTimeframe]);

  const authenticatedCandles = {
    candles,
    hasHistoryCandles,
    loading: streamState?.loading ?? false,
    error: streamState?.error ?? null,
    refresh,
    paginate,
    seededFromCache: streamState?.seededFromCache ?? false,
  };

  // Logged-out history may pre-render the retained WebView while inactive;
  // useOrrnnDemoPublicCandles still gates its WebSocket on isPublicDemoActive.
  return isPublicDemoSelection ? publicDemoCandles : authenticatedCandles;
}

/**
 * A lightweight hook that provides just the most recent real-time quote tick
 * for a given symbol, completely bypassing the heavy candle aggregation pipeline.
 * Useful for simple UI overlays that just need to display the current bid/ask.
 * 
 * Includes staleness checks to discard quotes older than `LIVE_TICK_STALE_MS`.
 */
export function useLiveTick(symbol: string, _timeframe?: string, active = true): LivePriceTick | null {
  const normalizedSymbol = useMemo(() => normalizeSymbol(symbol), [symbol]);
  const liveQuotes = useMarketData(symbol ? [symbol] : [], active);
  const liveQuote = liveQuotes[symbol] || liveQuotes[normalizedSymbol];

  return useMemo(() => {
    if (!hasLiveQuoteFeedData(liveQuote)) {
      return null;
    }

    const price = getQuotePrice(liveQuote);
    const timestampMs = getQuoteTimestampMs(liveQuote);
    if (price === null || timestampMs === null) {
      return null;
    }

    return {
      time: timestampMs,
      timestamp: timestampMs,
      close: price,
      bid: typeof liveQuote?.bid === 'number' ? liveQuote.bid : price,
      ask: typeof liveQuote?.ask === 'number' ? liveQuote.ask : undefined,
    };
  }, [liveQuote]);
}
