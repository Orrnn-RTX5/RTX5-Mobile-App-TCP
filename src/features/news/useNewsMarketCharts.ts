/**
 * React hook supplying real live broker OHLCV chart series to Market News cards.
 *
 * - Reads live symbols & already-cached candles from `useTradingState` immediately.
 * - Fetches the active broker's live `/api/v2/instruments` catalog once per focus.
 * - Resolves each news item to a real broker symbol via `resolveNewsArticleSymbol`.
 * - Fetches real H1 OHLCV candles for deduplicated symbols with bounded concurrency
 *   and clean `AbortController` teardown on blur/unmount.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { appQueryClient } from '../../state/providers/AppProviders';
import { subscribeTcpBrokerSwitch } from '../../state/tcpBrokerSwitchEvents';
import { useTradingState } from '../../state/tradingState';
import {
  isLowBandwidthNetwork,
  isOfflineNetwork,
  subscribeNetworkQuality,
} from '../../utils/networkQuality';
import {
  buildNewsChartSeries,
  buildNewsInstrumentIndex,
  clearNewsMarketChartCaches,
  fetchNewsBrokerInstruments,
  fetchNewsSymbolCandles,
  getCachedNewsChartSeries,
  normalizeNewsChartCandles,
  resolveNewsArticleSymbolWithIndex,
  type NewsBrokerInstrument,
  type NewsChartSeries,
} from './newsMarketChart';
import type { NewsItem } from './types';

const MAX_SYMBOLS_TO_HYDRATE = 16;
const CONCURRENT_CANDLE_REQUESTS = 2;
const STORE_INVENTORY_THROTTLE_MS = 500;
const EMPTY_INSTRUMENTS: NewsBrokerInstrument[] = [];

function shouldSkipSpeculativeNewsNetwork(): boolean {
  return isLowBandwidthNetwork() || isOfflineNetwork();
}

function readHydratedQueryInstruments(): NewsBrokerInstrument[] {
  try {
    const entries = appQueryClient.getQueriesData<unknown>({ queryKey: ['market'] });
    const result: NewsBrokerInstrument[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < entries.length; i += 1) {
      const [queryKey, data] = entries[i];
      if (!Array.isArray(queryKey) || !queryKey.includes('symbols') || !Array.isArray(data)) {
        continue;
      }
      for (let j = 0; j < data.length; j += 1) {
        const raw = data[j];
        if (typeof raw !== 'string') continue;
        const trimmed = raw.trim();
        const key = trimmed.toUpperCase();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push({ symbol: trimmed });
      }
    }
    return result;
  } catch {
    return EMPTY_INSTRUMENTS;
  }
}

function countRecordKeys(record: Record<string, unknown>): number {
  let count = 0;
  for (const _ in record) {
    count += 1;
  }
  return count;
}

export interface UseNewsMarketChartsOptions {
  active: boolean;
  enabled: boolean;
  items: readonly NewsItem[];
  selectedSymbol: string | null;
}

export interface UseNewsMarketChartsResult {
  seriesByItemId: ReadonlyMap<number, NewsChartSeries>;
}

export function useNewsMarketCharts({
  active,
  enabled,
  items,
  selectedSymbol,
}: UseNewsMarketChartsOptions): UseNewsMarketChartsResult {
  const [remoteInstruments, setRemoteInstruments] = useState<NewsBrokerInstrument[]>([]);
  const [fetchedSeriesBySymbol, setFetchedSeriesBySymbol] = useState<
    Record<string, NewsChartSeries>
  >({});
  const [storeSymbolVersion, setStoreSymbolVersion] = useState(0);
  const [brokerRevision, setBrokerRevision] = useState(0);
  const skipSpeculativeNetwork = useSyncExternalStore(
    subscribeNetworkQuality,
    shouldSkipSpeculativeNewsNetwork,
    shouldSkipSpeculativeNewsNetwork,
  );

  // Clear local and shared chart caches whenever the active broker changes so
  // stale candles from the previous broker never leak into the new broker's news cards.
  useEffect(() => {
    const resetForBrokerSwitch = () => {
      clearNewsMarketChartCaches();
      setRemoteInstruments([]);
      setFetchedSeriesBySymbol({});
      setBrokerRevision((revision) => revision + 1);
    };

    const unsubscribeSession = subscribeActiveBrokerSession((event) => {
      if (event.type === 'activated' || event.type === 'transition') {
        resetForBrokerSwitch();
      }
    });
    const unsubscribePublic = subscribePublicBrokerContext(resetForBrokerSwitch);
    const unsubscribeTcpBridge = subscribeTcpBrokerSwitch(resetForBrokerSwitch);

    return () => {
      unsubscribeSession();
      unsubscribePublic();
      unsubscribeTcpBridge();
    };
  }, []);

  // Subscribe only to symbol-inventory count changes while News is actively visible;
  // throttled so high-frequency trading-store mutations do not scan both maps per tick.
  useEffect(() => {
    if (!active || !enabled) return undefined;

    const initialState = useTradingState.getState();
    let lastQuotesRef = initialState.quotes;
    let lastCandlesRef = initialState.candles;
    let lastQuoteCount = countRecordKeys(initialState.quotes);
    let lastCandleCount = countRecordKeys(initialState.candles);
    let throttleTimer: ReturnType<typeof setTimeout> | null = null;
    setStoreSymbolVersion((version) => version + 1);

    const checkInventory = () => {
      throttleTimer = null;
      const state = useTradingState.getState();
      const nextQuoteCount = countRecordKeys(state.quotes);
      const nextCandleCount = countRecordKeys(state.candles);
      if (nextQuoteCount !== lastQuoteCount || nextCandleCount !== lastCandleCount) {
        lastQuoteCount = nextQuoteCount;
        lastCandleCount = nextCandleCount;
        setStoreSymbolVersion((version) => version + 1);
      }
    };

    const unsubscribe = useTradingState.subscribe((state) => {
      if (state.quotes === lastQuotesRef && state.candles === lastCandlesRef) {
        return;
      }
      lastQuotesRef = state.quotes;
      lastCandlesRef = state.candles;
      if (throttleTimer === null) {
        throttleTimer = setTimeout(checkInventory, STORE_INVENTORY_THROTTLE_MS);
      }
    });

    return () => {
      unsubscribe();
      if (throttleTimer !== null) {
        clearTimeout(throttleTimer);
        throttleTimer = null;
      }
    };
  }, [active, enabled]);

  // Fetch the active broker's live instrument catalog when News is visible,
  // unless already hydrated in `appQueryClient` / `useTradingState` or on a low-bandwidth/offline link.
  useEffect(() => {
    if (!active || !enabled || skipSpeculativeNetwork) return undefined;

    const cachedQueryInstruments = readHydratedQueryInstruments();
    const { quotes, candles } = useTradingState.getState();
    if (
      cachedQueryInstruments.length > 0 ||
      countRecordKeys(quotes) > 0 ||
      countRecordKeys(candles) > 0
    ) {
      return undefined;
    }

    const controller = new AbortController();
    void fetchNewsBrokerInstruments(controller.signal).then((list) => {
      if (!controller.signal.aborted && list.length > 0) {
        setRemoteInstruments(list);
      }
    });
    return () => {
      controller.abort();
    };
  }, [active, brokerRevision, enabled, skipSpeculativeNetwork]);

  // Combine live broker instruments with cached query catalog and live quote/candle symbols already in memory.
  const instruments = useMemo<NewsBrokerInstrument[]>(() => {
    if (!active || !enabled) return EMPTY_INSTRUMENTS;

    const cachedQueryInstruments = readHydratedQueryInstruments();
    const { quotes, candles: storeCandles } = useTradingState.getState();
    const merged: NewsBrokerInstrument[] = [];
    const seen = new Set<string>();

    const add = (inst: NewsBrokerInstrument) => {
      const key = inst.symbol.toUpperCase();
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(inst);
    };

    for (let i = 0; i < remoteInstruments.length; i += 1) {
      add(remoteInstruments[i]);
    }

    for (let i = 0; i < cachedQueryInstruments.length; i += 1) {
      add(cachedQueryInstruments[i]);
    }

    for (const quoteSym of Object.keys(quotes)) {
      if (quoteSym) add({ symbol: quoteSym });
    }

    for (const candleKey of Object.keys(storeCandles)) {
      const dotIdx = candleKey.lastIndexOf('.');
      const sym = dotIdx > 0 ? candleKey.slice(0, dotIdx) : candleKey;
      if (sym) add({ symbol: sym });
    }

    return merged;
  }, [active, brokerRevision, enabled, remoteInstruments, storeSymbolVersion]);

  // Build the broker instrument index once per `instruments` change (O(instruments)),
  // avoiding per-article map rebuilds and O(items * instruments) scans during render.
  const instrumentIndex = useMemo(
    () => buildNewsInstrumentIndex(instruments),
    [instruments],
  );

  // Resolve each visible news article to a real broker wire symbol (or null).
  const { symbolByItemId, uniqueSymbols } = useMemo(() => {
    const map = new Map<number, string>();
    const unique: string[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const sym = resolveNewsArticleSymbolWithIndex(item, instrumentIndex, selectedSymbol);
      if (!sym) continue;
      map.set(item.id, sym);
      const upper = sym.toUpperCase();
      if (!seen.has(upper) && unique.length < MAX_SYMBOLS_TO_HYDRATE) {
        seen.add(upper);
        unique.push(sym);
      }
    }

    return { symbolByItemId: map, uniqueSymbols: unique };
  }, [instrumentIndex, items, selectedSymbol]);

  const symbolListKey = uniqueSymbols.join('|');
  const uniqueSymbolsRef = useRef<string[]>(uniqueSymbols);
  uniqueSymbolsRef.current = uniqueSymbols;

  // Hydrate missing real H1 OHLCV candles for deduplicated matched broker symbols.
  // Keyed on `symbolListKey` (not `storeSymbolVersion`) so unrelated store inventory
  // bumps never abort in-flight candle fetches, and worker results commit in batches.
  useEffect(() => {
    const symbolsToHydrate = uniqueSymbolsRef.current;
    if (!active || !enabled || symbolsToHydrate.length === 0) return undefined;

    const storeCandles = useTradingState.getState().candles;
    const controller = new AbortController();
    const toFetch: string[] = [];
    const immediateHits: Record<string, NewsChartSeries> = {};

    for (let i = 0; i < symbolsToHydrate.length; i += 1) {
      const sym = symbolsToHydrate[i];
      const upper = sym.toUpperCase();

      // 1. Check live in-memory store candles first (prefer H1, then M15/H4/D1/any)
      const preferredStoreSeries =
        storeCandles[`${upper}.H1`] ??
        storeCandles[`${sym}.H1`] ??
        storeCandles[`${upper}.M15`] ??
        storeCandles[`${upper}.H4`] ??
        storeCandles[`${upper}.D1`];

      if (preferredStoreSeries && preferredStoreSeries.length >= 2) {
        const normalized = normalizeNewsChartCandles(preferredStoreSeries, 24);
        const built = buildNewsChartSeries(sym, normalized);
        if (built) {
          immediateHits[upper] = built;
          continue;
        }
      }

      // 2. Check TTL candle cache
      const cached = getCachedNewsChartSeries(sym);
      if (cached !== undefined) {
        if (cached) immediateHits[upper] = cached;
        continue;
      }

      toFetch.push(sym);
    }

    const mergeSeriesBatch = (batch: Record<string, NewsChartSeries>) => {
      const keys = Object.keys(batch);
      if (keys.length === 0) return;
      setFetchedSeriesBySymbol((prev) => {
        let changed = false;
        let next = prev;
        for (let i = 0; i < keys.length; i += 1) {
          const upper = keys[i];
          const series = batch[upper];
          const existing = prev[upper];
          if (
            existing &&
            existing.candles.length === series.candles.length &&
            existing.candles[existing.candles.length - 1]?.time ===
              series.candles[series.candles.length - 1]?.time &&
            existing.candles[existing.candles.length - 1]?.close ===
              series.candles[series.candles.length - 1]?.close
          ) {
            continue;
          }
          if (!changed) {
            next = { ...prev };
            changed = true;
          }
          next[upper] = series;
        }
        return changed ? next : prev;
      });
    };

    if (Object.keys(immediateHits).length > 0) {
      mergeSeriesBatch(immediateHits);
    }

    if (toFetch.length === 0 || skipSpeculativeNetwork || shouldSkipSpeculativeNewsNetwork()) {
      return () => controller.abort();
    }

    let cursor = 0;
    let pendingBatch: Record<string, NewsChartSeries> = {};
    let batchFlushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushPendingBatch = () => {
      if (batchFlushTimer !== null) {
        clearTimeout(batchFlushTimer);
        batchFlushTimer = null;
      }
      if (controller.signal.aborted) {
        pendingBatch = {};
        return;
      }
      const snapshot = pendingBatch;
      pendingBatch = {};
      mergeSeriesBatch(snapshot);
    };

    const worker = async () => {
      while (!controller.signal.aborted && cursor < toFetch.length) {
        const sym = toFetch[cursor];
        cursor += 1;
        const series = await fetchNewsSymbolCandles(sym, controller.signal);
        if (controller.signal.aborted || !series) continue;
        pendingBatch[sym.toUpperCase()] = series;
        if (batchFlushTimer === null) {
          batchFlushTimer = setTimeout(flushPendingBatch, 60);
        }
      }
    };

    const workerCount = Math.min(CONCURRENT_CANDLE_REQUESTS, toFetch.length);
    const workers: Promise<void>[] = [];
    for (let w = 0; w < workerCount; w += 1) {
      workers.push(worker());
    }
    void Promise.all(workers).then(() => {
      flushPendingBatch();
    });

    return () => {
      if (batchFlushTimer !== null) {
        clearTimeout(batchFlushTimer);
        batchFlushTimer = null;
      }
      controller.abort();
    };
  }, [active, brokerRevision, enabled, skipSpeculativeNetwork, symbolListKey]);

  // Produce a stable `itemId -> NewsChartSeries` map containing strictly real series.
  const seriesByItemId = useMemo<ReadonlyMap<number, NewsChartSeries>>(() => {
    const out = new Map<number, NewsChartSeries>();
    symbolByItemId.forEach((sym, itemId) => {
      const series = fetchedSeriesBySymbol[sym.toUpperCase()];
      if (series && series.candles.length >= 2) {
        out.set(itemId, series);
      }
    });
    return out;
  }, [fetchedSeriesBySymbol, symbolByItemId]);

  return { seriesByItemId };
}
