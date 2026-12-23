/**
 * ============================================================================
 * FILE: src/utils/navigationPrefetch.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file provides React Query data prefetching helpers triggered right before
 * or during screen transitions (e.g., tapping a symbol in Quotes to open the
 * Chart, Quote Details, or Order Ticket screen).
 *
 * By warming the React Query cache (`appQueryClient`) and the live candle engine
 * cache in the background for the active broker session's `cacheNamespace`, the
 * destination screen can render real data immediately without showing a loading
 * spinner.
 *
 * UI NOTE:
 * Indirectly speeds up data display on the Chart, Quote Details, and Order
 * Ticket UI screens; does not render UI components directly.
 * ============================================================================
 */

// Import the API call that fetches the account summary for a specific login.
import { getAccountSummary } from '../api/account';

// Import candle history API fetchers and provenance commit helpers.
import {
  commitCandleHistoryResponse,
  getCandleHistory,
} from '../domain/candles/api/candles';

// Import the API call that fetches instrument metadata (digits, contract size, volume step, etc.).
import { fetchInstrumentMeta } from '../api/instruments';

// Import the market status API call and DTO type (`quote_open`, `trade_open`).
import { fetchMarketStatus, type MarketStatusDTO } from '../api/marketStatus';

// Import candle history constants and strict timeframe normalization.
import {
  CANDLE_HISTORY_QUERY_GC_MS,
  DEFAULT_CANDLE_HISTORY_LIMIT,
  LATEST_DAILY_CANDLE_HISTORY_LIMIT,
  normalizeCandleHistoryTimeframeStrict,
} from '../domain/candles/core/candles';

// Import symbol normalization helper.
import { normalizeSymbol } from '../domain/symbols';

// Import the shared React Query client instance.
import { appQueryClient } from '../state/providers/AppProviders';

// Import active broker session capture helper so prefetches stay strictly session-scoped.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

// Import query key builder for account summary queries.
import { getAccountSummaryQueryKey } from '../query/account';

// Import session-bound query execution and namespace validation helpers.
import {
  isSessionQueryCacheNamespaceCurrent,
  runSessionBoundQuery,
} from '../query/authenticatedQueryScope';

// Import query key builder for market status queries.
import { getMarketStatusQueryKey } from '../query/marketStatus';

// Import query key version constant for instrument metadata.
import { INSTRUMENT_META_QUERY_VERSION } from '../query/instruments';

// Import query key factory for candle history and latest daily candle queries.
import { candleKeys } from '../domain/candles/query/candles';

// Import logged-out public demo candle query options and symbol/timeframe resolver.
import {
  getOrrnnDemoPublicCandleQueryOptions,
  resolveOrrnnDemoPublicCandleSelection,
} from '../domain/candles/query/orrnnDemoPublicCandles';

// Import helper to merge fetched historical bars into the in-memory candle cache.
import { mergeHistoryIntoCandleCache } from '../domain/candles/state/candleCache';

// Import the singleton live candles engine for authenticated chart history prefetching.
import { liveCandlesEngine } from '../api/ws/liveCandlesEngine';

// Import policy that chooses 120 bars when open/unknown or 500 bars when `quote_open === false`.
import { resolveChartSelectionHistoryWarmLimit } from '../market/chartHistoryWarmupPolicy';

// Import helper to detect whether the user is viewing the logged-out public demo market.
import { isOrrnnDemoPublicMarketSelection } from '../api/orrnnDemoPublicMarket';

// Import user preferences store to read `brokerId`, `isLoggedIn`, and `tradeVolume`.
import { useUserPreferences } from '../state/userPreferences';

// Import margin calculator API and payload type for Order Ticket margin prefetching.
import { calculatorsApi, isCalculatorCoolingDown, type MarginCalcPayload } from '../api/calculators';

// Import query key builder for margin calculation queries.
import { getMarginCalculationQueryKey, isCalculatorFeedProviderDown } from '../query/calculators';

// Live feed-health snapshot: suppress margin prefetches while the provider is down.
import { getFeedHealthSnapshot } from '../market/feedHealthRuntime';

// Import volume normalization helper so prefetched margin uses the same clamped lot size as Order Ticket.
import { normalizeTradeVolume } from './tradeVolume';
import { isLowBandwidthNetwork, isOfflineNetwork } from './networkQuality';
import { notifyChartSurfacePrefetchReady } from '../features/chart/chartSurfacePrewarmController';

// Prefetches the account summary for `login` into the active broker session's React Query cache.
export function prefetchAccountSummary(login?: string) {
  // Capture the current signed-in broker session; bail out if missing or no login provided.
  const capture = captureActiveBrokerSession();
  if (!login || !capture) return;
  const cacheNamespace = capture.session.cacheNamespace;

  // Trigger a fire-and-forget React Query prefetch with a 2-second staleTime.
  void appQueryClient.prefetchQuery({
    queryKey: getAccountSummaryQueryKey(cacheNamespace, login),
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => getAccountSummary(login),
    ),
    staleTime: 2_000,
  }).catch(() => {});
}

// Prefetches instrument specification metadata for `symbol` into the active session's cache.
export function prefetchInstrument(symbol: string) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const capture = captureActiveBrokerSession();
  const cacheNamespace = capture?.session.cacheNamespace ?? '';

  // Bail out if symbol is blank or no active broker session exists.
  if (!normalizedSymbol || !capture) {
    return Promise.resolve();
  }

  // Prefetch instrument metadata with a 1-hour staleTime.
  return appQueryClient.prefetchQuery({
    queryKey: ['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol],
    queryFn: () => fetchInstrumentMeta(symbol, cacheNamespace),
    staleTime: 60 * 60_000,
  }).catch(() => {});
}

// Prefetches standard chart candle history for `symbol` and `timeframe` and merges it into `candleCache`.
export function prefetchChartCandles(symbol: string, timeframe: string) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeCandleHistoryTimeframeStrict(timeframe);
  const capture = captureActiveBrokerSession();
  const cacheNamespace = capture?.session.cacheNamespace ?? '';

  // Bail out if symbol, timeframe, or active broker session is missing.
  if (!normalizedSymbol || !normalizedTimeframe || !capture) {
    return Promise.resolve();
  }

  // Prefetch the candle history query and commit the result into the shared candle cache.
  return appQueryClient.prefetchQuery({
    queryKey: candleKeys.history(cacheNamespace, normalizedSymbol, normalizedTimeframe),
    queryFn: async () => {
      const response = await getCandleHistory(
        normalizedSymbol,
        normalizedTimeframe,
        DEFAULT_CANDLE_HISTORY_LIMIT,
        { cacheNamespace },
      );

      return commitCandleHistoryResponse(response, (current) => {
        mergeHistoryIntoCandleCache(normalizedSymbol, normalizedTimeframe, current.candles, {
          provenance: current.provenance,
        });

        return current.candles;
      });
    },
    staleTime: 30_000,
    gcTime: CANDLE_HISTORY_QUERY_GC_MS,
  }).catch(() => {});
}

/** Starts or joins anonymous REST history without attaching the live socket. */
export function prefetchOrrnnDemoPublicCandles(
  symbol: string,
  timeframe: string,
): Promise<number> {
  // Validate and normalize the symbol/timeframe for the public demo market.
  const selection = resolveOrrnnDemoPublicCandleSelection(symbol, timeframe);
  if (!selection) {
    return Promise.resolve(0);
  }

  // Fetch or join the in-flight public demo candle query and return the bar count.
  return appQueryClient.fetchQuery(
    getOrrnnDemoPublicCandleQueryOptions(selection.symbol, selection.timeframe),
  ).then((candles) => candles.length).catch(() => 0);
}

/**
 * Warms the exact chart history for an explicit symbol selection.
 *
 * Open/unknown symbols keep the small 120-bar first request. Only an explicit
 * backend `quote_open: false` response upgrades that same session-scoped warm-
 * up to 500 bars, which avoids a second request when a broken adapter leaves a
 * long frozen tail after market close. No symbol class or trading calendar is
 * guessed here, so 24x7 crypto remains on the normal path unless its backend
 * explicitly reports maintenance closure.
 */
export function prefetchChartSelectionHistory(symbol: string, timeframe: string): Promise<number> {
  const requestedSymbol = symbol.trim();
  const normalizedSymbol = normalizeSymbol(requestedSymbol);
  const normalizedTimeframe = normalizeCandleHistoryTimeframeStrict(timeframe);

  // Bail out if the symbol or timeframe is invalid.
  if (!requestedSymbol || !normalizedSymbol || !normalizedTimeframe) {
    return Promise.resolve(0);
  }

  // Check if the user is browsing the logged-out public demo market.
  const preferences = useUserPreferences.getState();
  if (isOrrnnDemoPublicMarketSelection({
    brokerId: preferences.brokerId,
    isLoggedIn: preferences.isLoggedIn,
  })) {
    // QueryClient owns the exact-key cache and in-flight request. The focused
    // public candle hook uses these same options, so it can synchronously read
    // a completed warm-up or join one still in progress without starting a
    // hidden WebSocket subscription.
    return prefetchOrrnnDemoPublicCandles(normalizedSymbol, normalizedTimeframe);
  }

  // Require an active authenticated broker session for private broker history prefetching.
  const capture = captureActiveBrokerSession();
  const cacheNamespace = capture?.session.cacheNamespace ?? '';
  if (!capture || isOfflineNetwork()) {
    return Promise.resolve(0);
  }

  // Check if market status is already cached to decide the initial bar limit (120 vs 500).
  const statusQueryKey = getMarketStatusQueryKey(cacheNamespace, requestedSymbol);
  const cachedStatus = appQueryClient.getQueryData<MarketStatusDTO>(statusQueryKey);
  const initialLimit = resolveChartSelectionHistoryWarmLimit(cachedStatus);

  // Immediately start prefetching candle history with `initialLimit`.
  const initialHistoryPromise = liveCandlesEngine.prefetchHistory(
    normalizedSymbol,
    normalizedTimeframe,
    initialLimit,
  );

  // Notify a mounted hidden Chart surface as soon as the initial 120-bar
  // real backend history lands in `candleMemoryCache`, without waiting for
  // the parallel `/market-status` probe to finish.
  void initialHistoryPromise.then((count) => {
    if (count > 0 && isSessionQueryCacheNamespaceCurrent(cacheNamespace)) {
      notifyChartSurfacePrefetchReady(normalizedSymbol, normalizedTimeframe);
    }
  });

  // On slow 2G/3G or high-RTT networks, avoid launching a concurrent market-status
  // probe + duplicate 500-bar upgrade alongside the initial 120-bar download.
  if (isLowBandwidthNetwork()) {
    return initialHistoryPromise;
  }

  // Concurrently fetch/verify the symbol's market status (`quote_open`).
  const statusPromise = appQueryClient.fetchQuery({
    queryKey: statusQueryKey,
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => fetchMarketStatus(requestedSymbol),
    ),
    staleTime: 30_000,
  });

  // If the market status explicitly reports `quote_open: false`, upgrade the prefetch to 500 bars.
  return statusPromise
    .then((status) => {
      if (
        status.quote_open !== false ||
        !isSessionQueryCacheNamespaceCurrent(cacheNamespace)
      ) {
        return initialHistoryPromise;
      }

      return liveCandlesEngine.prefetchHistory(
        normalizedSymbol,
        normalizedTimeframe,
        resolveChartSelectionHistoryWarmLimit(status),
      );
    })
    .catch(() => initialHistoryPromise);
}

// Prefetches the latest daily (`D1`) candle for `symbol` so daily change/high/low are warm.
export function prefetchLatestDailyCandle(symbol: string) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const capture = captureActiveBrokerSession();
  const cacheNamespace = capture?.session.cacheNamespace ?? '';

  if (!normalizedSymbol || !capture) {
    return Promise.resolve();
  }

  return appQueryClient.prefetchQuery({
    queryKey: candleKeys.latestDaily(cacheNamespace, normalizedSymbol),
    queryFn: async () => {
      const response = await getCandleHistory(
        normalizedSymbol,
        'D1',
        LATEST_DAILY_CANDLE_HISTORY_LIMIT,
        { cacheNamespace },
      );

      return commitCandleHistoryResponse(
        response,
        (current) => current.currentCandle ?? current.candles[current.candles.length - 1] ?? null,
      );
    },
    staleTime: 30_000,
    gcTime: CANDLE_HISTORY_QUERY_GC_MS,
  }).catch(() => {});
}

// Prefetches both instrument metadata and chart candle history in parallel.
export async function prefetchChartContext(symbol: string, timeframe: string) {
  await Promise.allSettled([
    prefetchInstrument(symbol),
    prefetchChartCandles(symbol, timeframe),
  ]);
}

// Alias helper that prefetches the latest daily candle for `symbol`.
export function prefetchDailyCandles(symbol: string) {
  prefetchLatestDailyCandle(symbol);
}

// Prefetches both instrument metadata and the latest daily candle for the Quote Details screen.
export function prefetchQuoteDetails(symbol: string) {
  prefetchInstrument(symbol);
  prefetchDailyCandles(symbol);
}

// Prefetches the margin calculation for the user's current `tradeVolume` on `symbol` and `login`.
export function prefetchOrderTicketMargin(login?: string, symbol?: string) {
  const normalizedSymbol = symbol ? normalizeSymbol(symbol) : '';
  const loginNum = Number(login);
  const capture = captureActiveBrokerSession();

  // Require a valid symbol, positive numeric login, and active broker session.
  if (!normalizedSymbol || !Number.isFinite(loginNum) || loginNum <= 0 || !capture) {
    return;
  }

  const cacheNamespace = capture.session.cacheNamespace;

  // Do not hammer a 503-ing calculator gateway (or a down provider) on every
  // button press: the shared breaker / provider_down gate suppresses the
  // prefetch until it clears. The Order Ticket query guards the same way.
  if (isCalculatorCoolingDown(cacheNamespace)) {
    return;
  }
  if (isCalculatorFeedProviderDown(getFeedHealthSnapshot(), {
    brokerId: capture.session.brokerId,
    accountLogin: String(capture.session.accountLogin ?? ''),
    sessionEpoch: capture.session.sessionEpoch,
  })) {
    return;
  }

  // Read cached instrument volume constraints if available so the prefetched volume matches Order Ticket.
  const cachedMeta = appQueryClient.getQueryData<{
    minVolume?: number;
    maxVolume?: number;
    stepVolume?: number;
  }>(['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol]);

  const volume = normalizeTradeVolume(useUserPreferences.getState().tradeVolume, {
    minVolume: cachedMeta?.minVolume,
    maxVolume: cachedMeta?.maxVolume,
    stepVolume: cachedMeta?.stepVolume,
  });

  if (!(volume > 0)) {
    return;
  }

  // Build the exact margin calculation request payload used by the Order Ticket screen.
  const payload: MarginCalcPayload = {
    account_login: loginNum,
    symbol: normalizedSymbol,
    side: 'buy',
    volume,
  };

  // Prefetch the margin calculation result with a 30-second staleTime.
  void appQueryClient.prefetchQuery({
    queryKey: getMarginCalculationQueryKey(cacheNamespace, payload),
    queryFn: () => runSessionBoundQuery(
      cacheNamespace,
      () => calculatorsApi.calculateMargin(payload, cacheNamespace),
    ),
    staleTime: 30_000,
  }).catch(() => {});
}

// Prefetches account summary, instrument metadata, and initial margin when opening the Order Ticket.
export function prefetchOrderTicketData(login?: string, symbol?: string) {
  prefetchAccountSummary(login);
  if (symbol) {
    prefetchInstrument(symbol);
    prefetchOrderTicketMargin(login, symbol);
  }
}
