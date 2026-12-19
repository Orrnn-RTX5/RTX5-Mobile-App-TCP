// =============================================================================
// FILE: src/domain/candles/query/orrnnDemoPublicCandles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the TanStack Query configuration (cache keys, REST fetcher, retry
// schedule, and staleness/retention rules) for fetching public (guest) chart
// candle histories. Keeps recently visited symbol charts warm for 60 seconds
// (`gcTime: 60_000`) so rapid back-navigation is instant without pinning
// unbounded guest histories in RAM for the whole session.
//
// WORDS USED:
// - `staleTime` (30s): How long cached candles are considered fresh before a
//   background refresh runs.
// - `gcTime` (60s): How long unused cached queries stay in memory before
//   garbage collection removes them.
// =============================================================================

import { queryOptions } from '@tanstack/react-query';
import {
  getOrrnnDemoPublicCandles,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
  resolveOrrnnDemoPublicCandleTimeframe,
} from '../../../api/orrnnDemoPublicMarket';
import {
  aggregateCandlesToTimeframe,
  computeBaseAggregationFetchCount,
  getBaseAggregationTimeframe,
  normalizeCandleSeries,
  normalizeTimeframeStrict,
} from '../core/candles';
import type { CandleParams } from '../stream/liveCandleStream';
import { candleKeys } from './candles';
import { createBoundedQueryRetry } from '../../../query/retryPolicy';

export const ORRNN_DEMO_PUBLIC_CANDLE_INITIAL_LIMIT = 120;
export const ORRNN_DEMO_PUBLIC_CANDLE_LIMIT = 500;
export const ORRNN_DEMO_PUBLIC_CANDLE_STALE_MS = 30_000;

// Retain inactive public-chart histories briefly (60 s) so fast tab/symbol
// switches avoid cold loads without leaking unbounded guest series in RAM.
export const ORRNN_DEMO_PUBLIC_CANDLE_GC_MS = 60_000;
const PUBLIC_CANDLE_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000] as const;

export type OrrnnDemoPublicCandleSelection = Readonly<{
  symbol: string;
  timeframe: string;
}>;

// Validates and normalizes a symbol/timeframe pair against what the public
// candle API supports directly or via client-side base-bar aggregation; returns `null` for unsupported timeframes.
export const resolveOrrnnDemoPublicCandleSelection = (
  symbol: string,
  timeframe: string,
): OrrnnDemoPublicCandleSelection | null => {
  const normalizedSymbol = String(symbol).trim();
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  const baseTimeframe = normalizedTimeframe
    ? getBaseAggregationTimeframe(normalizedTimeframe)
    : null;
  if (
    !normalizedSymbol
    || !normalizedTimeframe
    || (!resolveOrrnnDemoPublicCandleTimeframe(normalizedTimeframe)
      && (!baseTimeframe || !resolveOrrnnDemoPublicCandleTimeframe(baseTimeframe)))
  ) {
    return null;
  }

  return {
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
  };
};

export const getOrrnnDemoPublicCandleQueryKey = (
  symbol: string,
  timeframe: string,
) => {
  const selection = resolveOrrnnDemoPublicCandleSelection(symbol, timeframe);

  return candleKeys.history(
    ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
    selection?.symbol ?? '',
    selection?.timeframe ?? '',
  );
};

// Fetches public historical candles over HTTP and normalizes them into the
// app's standard `CandleParams` format tagged with `source: 'rest'`.
export const fetchOrrnnDemoPublicCandleSeries = async (
  symbol: string,
  timeframe: string,
  limit = ORRNN_DEMO_PUBLIC_CANDLE_INITIAL_LIMIT,
  signal?: AbortSignal,
): Promise<CandleParams[]> => {
  const selection = resolveOrrnnDemoPublicCandleSelection(symbol, timeframe);
  if (!selection) {
    throw new Error(`Unsupported public candle selection: ${symbol} ${timeframe}.`);
  }

  const targetTimeframe = normalizeTimeframeStrict(selection.timeframe);
  if (!targetTimeframe) {
    throw new Error(`Unsupported public candle timeframe: ${selection.timeframe}.`);
  }

  const hasDirectFeedTf = Boolean(resolveOrrnnDemoPublicCandleTimeframe(targetTimeframe));
  const baseTimeframe = getBaseAggregationTimeframe(targetTimeframe);
  const requestTimeframe = hasDirectFeedTf || !baseTimeframe ? targetTimeframe : baseTimeframe;
  const fetchLimit = requestTimeframe === targetTimeframe
    ? limit
    : computeBaseAggregationFetchCount(limit, requestTimeframe, targetTimeframe, ORRNN_DEMO_PUBLIC_CANDLE_LIMIT);

  const response = await getOrrnnDemoPublicCandles(
    selection.symbol,
    requestTimeframe,
    fetchLimit,
    signal,
  );

  const normalizedBase = normalizeCandleSeries(
    response.candles,
    requestTimeframe,
  );

  const candles = requestTimeframe === targetTimeframe
    ? normalizedBase.slice(-limit)
    : aggregateCandlesToTimeframe(normalizedBase, targetTimeframe).slice(-limit);

  return candles.map((candle) => ({ ...candle, source: 'rest' as const }));
};

// Builds the TanStack Query options object shared by `useOrrnnDemoPublicCandles`
// and any chart prefetchers so both read/write the exact same cache entry.
export const getOrrnnDemoPublicCandleQueryOptions = (
  symbol: string,
  timeframe: string,
  enabled = true,
) => {
  const selection = resolveOrrnnDemoPublicCandleSelection(symbol, timeframe);

  return queryOptions({
    queryKey: getOrrnnDemoPublicCandleQueryKey(symbol, timeframe),
    queryFn: async ({ signal }): Promise<CandleParams[]> => {
      return fetchOrrnnDemoPublicCandleSeries(
        selection?.symbol ?? symbol,
        selection?.timeframe ?? timeframe,
        ORRNN_DEMO_PUBLIC_CANDLE_INITIAL_LIMIT,
        signal,
      );
    },
    enabled: enabled && Boolean(selection),

    // A hidden public Chart receives exactly the prefetched REST snapshot so it
    // can paint the warmed WebView before the first tap. Only `data` may wake
    // that retained tree; fetch-status churn and the live socket stay gated by
    // route activation in useOrrnnDemoPublicCandles.
    notifyOnChangeProps: enabled ? undefined : ['data'],
    staleTime: ORRNN_DEMO_PUBLIC_CANDLE_STALE_MS,
    gcTime: ORRNN_DEMO_PUBLIC_CANDLE_GC_MS,
    retry: createBoundedQueryRetry(4),
    retryDelay: (attemptIndex) => PUBLIC_CANDLE_RETRY_DELAYS_MS[
      Math.min(attemptIndex, PUBLIC_CANDLE_RETRY_DELAYS_MS.length - 1)
    ],
  });
};
