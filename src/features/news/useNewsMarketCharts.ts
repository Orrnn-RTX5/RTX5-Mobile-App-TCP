/**
 * React hook supplying real live broker OHLCV chart series to Market News cards.
 *
 * - Reads live symbols & already-cached candles from `useTradingState` immediately.
 * - Fetches the active broker's live `/api/v2/instruments` catalog once per focus.
 * - Resolves each news item to a real broker symbol via `resolveNewsArticleSymbol`.
 * - Fetches real H1 OHLCV candles for deduplicated symbols with bounded concurrency
 *   and clean `AbortController` teardown on blur/unmount.
 */

import { useEffect, useMemo, useState } from 'react';
import { useTradingState } from '../../state/tradingState';
import {
  buildNewsChartSeries,
  fetchNewsBrokerInstruments,
  fetchNewsSymbolCandles,
  getCachedNewsChartSeries,
  normalizeNewsChartCandles,
  resolveNewsArticleSymbol,
  type NewsBrokerInstrument,
  type NewsChartSeries,
} from './newsMarketChart';
import type { NewsItem } from './types';

const MAX_SYMBOLS_TO_HYDRATE = 16;
const CONCURRENT_CANDLE_REQUESTS = 4;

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
  const quotes = useTradingState((s) => s.quotes);
  const storeCandles = useTradingState((s) => s.candles);

  const [remoteInstruments, setRemoteInstruments] = useState<NewsBrokerInstrument[]>([]);
  const [fetchedSeriesBySymbol, setFetchedSeriesBySymbol] = useState<
    Record<string, NewsChartSeries>
  >({});

  // Fetch the active broker's live instrument catalog when News is visible.
  useEffect(() => {
    if (!active || !enabled) return undefined;
    const controller = new AbortController();
    void fetchNewsBrokerInstruments(controller.signal).then((list) => {
      if (!controller.signal.aborted && list.length > 0) {
        setRemoteInstruments(list);
      }
    });
    return () => {
      controller.abort();
    };
  }, [active, enabled]);

  // Combine live broker instruments with live quote/candle symbols already in memory.
  const instruments = useMemo<NewsBrokerInstrument[]>(() => {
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

    for (const quoteSym of Object.keys(quotes)) {
      if (quoteSym) add({ symbol: quoteSym });
    }

    for (const candleKey of Object.keys(storeCandles)) {
      const dotIdx = candleKey.lastIndexOf('.');
      const sym = dotIdx > 0 ? candleKey.slice(0, dotIdx) : candleKey;
      if (sym) add({ symbol: sym });
    }

    return merged;
  }, [quotes, remoteInstruments, storeCandles]);

  // Resolve each visible news article to a real broker wire symbol (or null).
  const { symbolByItemId, uniqueSymbols } = useMemo(() => {
    const map = new Map<number, string>();
    const unique: string[] = [];
    const seen = new Set<string>();

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      const sym = resolveNewsArticleSymbol(item, instruments, selectedSymbol);
      if (!sym) continue;
      map.set(item.id, sym);
      const upper = sym.toUpperCase();
      if (!seen.has(upper) && unique.length < MAX_SYMBOLS_TO_HYDRATE) {
        seen.add(upper);
        unique.push(sym);
      }
    }

    return { symbolByItemId: map, uniqueSymbols: unique };
  }, [instruments, items, selectedSymbol]);

  const symbolListKey = uniqueSymbols.join('|');

  // Hydrate missing real H1 OHLCV candles for deduplicated matched broker symbols.
  useEffect(() => {
    if (!active || !enabled || uniqueSymbols.length === 0) return undefined;

    const controller = new AbortController();
    const toFetch: string[] = [];
    const immediateHits: Record<string, NewsChartSeries> = {};

    for (let i = 0; i < uniqueSymbols.length; i += 1) {
      const sym = uniqueSymbols[i];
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

    if (Object.keys(immediateHits).length > 0) {
      setFetchedSeriesBySymbol((prev) => ({ ...prev, ...immediateHits }));
    }

    if (toFetch.length === 0) {
      return () => controller.abort();
    }

    let cursor = 0;
    const worker = async () => {
      while (!controller.signal.aborted && cursor < toFetch.length) {
        const sym = toFetch[cursor];
        cursor += 1;
        const series = await fetchNewsSymbolCandles(sym, controller.signal);
        if (controller.signal.aborted || !series) continue;
        const upper = sym.toUpperCase();
        setFetchedSeriesBySymbol((prev) => {
          const existing = prev[upper];
          if (
            existing &&
            existing.candles.length === series.candles.length &&
            existing.candles[existing.candles.length - 1]?.time ===
              series.candles[series.candles.length - 1]?.time &&
            existing.candles[existing.candles.length - 1]?.close ===
              series.candles[series.candles.length - 1]?.close
          ) {
            return prev;
          }
          return { ...prev, [upper]: series };
        });
      }
    };

    const workerCount = Math.min(CONCURRENT_CANDLE_REQUESTS, toFetch.length);
    for (let w = 0; w < workerCount; w += 1) {
      void worker();
    }

    return () => {
      controller.abort();
    };
  }, [active, enabled, symbolListKey, storeCandles]);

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
