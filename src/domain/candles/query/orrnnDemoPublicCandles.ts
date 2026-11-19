// =============================================================================
// FILE: src/domain/candles/query/orrnnDemoPublicCandles.ts
//
// WHAT THIS FILE DOES (in simple words):
// Defines the TanStack Query configuration (cache keys, REST fetcher, retry
// schedule, and staleness/retention rules) for fetching public (guest) chart
// candle histories. Keeps previously visited symbol charts in memory for the
// whole app session (`gcTime: Infinity`) so switching back to a chart is fast.
//
// WORDS USED:
// - `staleTime` (30s): How long cached candles are considered fresh before a
//   background refresh runs.
// - `gcTime` (Infinity): How long unused cached queries stay in memory before
//   garbage collection removes them.
// =============================================================================

import { queryOptions } from '@tanstack/react-query';
import {
  getOrrnnDemoPublicCandles,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
  resolveOrrnnDemoPublicCandleTimeframe,
} from '../../../api/orrnnDemoPublicMarket';
import {
  normalizeCandleSeries,
  normalizeSymbol,
  normalizeTimeframeStrict,
} from '../core/candles';
import type { CandleParams } from '../stream/liveCandleStream';
import { candleKeys } from './candles';

export const ORRNN_DEMO_PUBLIC_CANDLE_INITIAL_LIMIT = 120;
export const ORRNN_DEMO_PUBLIC_CANDLE_LIMIT = 500;
export const ORRNN_DEMO_PUBLIC_CANDLE_STALE_MS = 30_000;

// Preserve visited public-chart histories for the lifetime of this QueryClient
// (the app session). Staleness still triggers background refreshes, while an
// inactive symbol is no longer discarded and forced through a cold load.
export const ORRNN_DEMO_PUBLIC_CANDLE_GC_MS = Number.POSITIVE_INFINITY;
const PUBLIC_CANDLE_RETRY_DELAYS_MS = [1_000, 2_000, 5_000, 10_000] as const;

export type OrrnnDemoPublicCandleSelection = Readonly<{
  symbol: string;
  timeframe: string;
}>;

// Validates and normalizes a symbol/timeframe pair against what the public
// candle API supports; returns `null` for unsupported timeframes.
export const resolveOrrnnDemoPublicCandleSelection = (
  symbol: string,
  timeframe: string,
): OrrnnDemoPublicCandleSelection | null => {
  const normalizedSymbol = String(symbol).trim();
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);
  if (
    !normalizedSymbol
    || !normalizedTimeframe
    || !resolveOrrnnDemoPublicCandleTimeframe(normalizedTimeframe)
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

  const response = await getOrrnnDemoPublicCandles(
    selection.symbol,
    selection.timeframe,
    limit,
    signal,
  );

  return normalizeCandleSeries(
    response.candles,
    selection.timeframe,
  ).map((candle) => ({ ...candle, source: 'rest' as const }));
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
    retry: 4,
    retryDelay: (attemptIndex) => PUBLIC_CANDLE_RETRY_DELAYS_MS[
      Math.min(attemptIndex, PUBLIC_CANDLE_RETRY_DELAYS_MS.length - 1)
    ],
  });
};
