/**
 * Historical Candlestick Data API (V2)
 * 
 * Fetches paginated OHLCV (Open, High, Low, Close, Volume) data
 * required to render the initial state of the Lightweight Charts.
 */

import { apiClient, apiJsonClient, commitApiJson } from '../../../api/apiClient';
import { StaleBrokerSessionError } from '../../../api/brokerApi';
import { toBrokerServiceRoot } from '../../../api/brokerRouting';
import { resolveLocalBridgeOrigin } from '../../../api/ws/binaryTradeEvents';
import { fetchFeedCandleRows } from './feedCandleHistory';
import {
  buildCandleHistorySearchParams,
  extractCandleHistoryPayload,
  getCandleHistoryRequestTimeframes,
  resolveCandleHistoryRouteContract,
} from './candleHistoryQuery';
import type { CandleHistoryQueryStyle, CandleHistoryRequestOptions } from './candleHistoryQuery';
import type { Candle } from '../../../state/tradingState';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../../../state/activeBrokerSession';
import {
  aggregateCandlesToTimeframe,
  canAggregateTimeframe,
  computeBaseAggregationFetchCount,
  decodeRtx5RawBinaryCandles,
  DEFAULT_CANDLE_HISTORY_LIMIT,
  getBaseAggregationTimeframe,
  getExpectedNextCandleTime,
  isRecentCandleBootstrapSeed,
  MAX_CANDLE_SERIES_LENGTH,
  normalizeCandleSeries,
  normalizeSymbol,
  normalizeTimeframeStrict,
  sortAndDedupeCandles,
} from '../core/candles';
import { resolveFeedCandleTimeframe } from './feedCandleHistory';
import {
  getConfiguredCandlePriceBasis,
  normalizeCandlePriceBasis,
  splitRestHistoryCandles,
  type CandlePriceBasis,
  type TrustedHistoryCandle,
} from '../core/candleProvenance';

/** Response shape from GET /api/v2/candles */
export interface CandleHistoryResponse {
  symbol: string;
  timeframe: string;
  count: number;
  candles: Candle[];
  closedCandles: TrustedHistoryCandle[];
  currentCandle: Candle | null;
  priceBasis: CandlePriceBasis;
  provenance: ActiveBrokerSessionProvenance;
}

export type { CandleHistoryRequestOptions } from './candleHistoryQuery';

export const isCandleHistoryResponseCurrent = (
  response: CandleHistoryResponse,
): boolean => isActiveBrokerSessionProvenanceCurrent(response.provenance);

export const commitCandleHistoryResponse = <T>(
  response: CandleHistoryResponse,
  commit: (currentResponse: CandleHistoryResponse) => T,
): T => {
  if (!isCandleHistoryResponseCurrent(response)) {
    throw new StaleBrokerSessionError();
  }

  return commit(response);
};

/** 
 * Represents a single attempt to fetch and parse historical candle data.
 * Used internally to aggregate results from authenticated history requests.
 */
type CandleHistoryAttempt = {
  extractedPayload: ReturnType<typeof extractCandleHistoryPayload>;
  resolvedTimeframe: string;
  normalizedCandles: Candle[];
  resolvedPriceBasis: CandlePriceBasis;
};

type CandleHistoryRoute = {
  pathPrefix: string;
  queryStyle: CandleHistoryQueryStyle;
};

const isObjectRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

const isAbortSignalLike = (value: unknown): value is AbortSignal => {
  if (!isObjectRecord(value)) return false;
  return typeof value.aborted === 'boolean' && typeof value.addEventListener === 'function';
};

// Chart-history fallbacks and failures are recorded in the in-app Journal
// (Settings > Journal, Network), so a field report shows the failing stage.
// The Journal module is required lazily, only when a line is recorded: that
// keeps React Native state modules out of the candle engine's static import
// graph (its node tests) and adds nothing to app startup. Self-heal retries
// run every few seconds, so one line per symbol/timeframe per minute is enough.
const CHART_HISTORY_JOURNAL_INTERVAL_MS = 60_000;
const lastChartHistoryJournalAt = new Map<string, number>();

const recordChartHistoryJournal = (
  key: string,
  level: 'info' | 'error',
  message: string,
): void => {
  const now = Date.now();
  if (now - (lastChartHistoryJournalAt.get(key) ?? 0) < CHART_HISTORY_JOURNAL_INTERVAL_MS) {
    return;
  }

  lastChartHistoryJournalAt.set(key, now);
  try {
    const journal = require('../../../state/terminalJournalState') as {
      recordAppActionJournalEvent: (event: {
        message: string;
        source: 'Network';
        level: 'info' | 'error';
      }) => void;
    };

    journal.recordAppActionJournalEvent({ source: 'Network', level, message });
  } catch {
    // Diagnostics must never affect chart loading.
  }
};

const isAbortError = (error: unknown): boolean => {
  if (!isObjectRecord(error)) return false;
  const name = typeof error.name === 'string' ? error.name : '';
  const message = typeof error.message === 'string' ? error.message : '';

  return name === 'AbortError' || /\babort(?:ed)?\b/i.test(message);
};

/**
 * Aggregates real base-timeframe bars (`M1`->`M2..H1`, `H1`->`H2..H12`, `D1`->`W1/MN`)
 * into `targetTimeframe` without inventing synthetic/mock candles.
 */
export const aggregateBaseBarsForTargetTimeframe = (
  candles: readonly Candle[],
  sourceTimeframe: string,
  targetTimeframe: string,
  count: number,
  nowInSeconds: number = Math.floor(Date.now() / 1000),
): Candle[] => {
  const normalizedTarget = normalizeTimeframeStrict(targetTimeframe);
  if (!normalizedTarget || candles.length === 0) {
    return [];
  }

  const normalizedSource = normalizeTimeframeStrict(sourceTimeframe);
  if (normalizedSource === normalizedTarget) {
    return candles.slice(-Math.max(1, count));
  }

  if (normalizedSource && !canAggregateTimeframe(normalizedSource, normalizedTarget)) {
    return [];
  }

  const aggregated = aggregateCandlesToTimeframe(candles, normalizedTarget);
  const sliced = aggregated.slice(-Math.max(1, count));
  if (sliced.length === 0) {
    return [];
  }

  const lastIndex = sliced.length - 1;
  const lastBar = sliced[lastIndex];
  if (
    getExpectedNextCandleTime(lastBar.time, normalizedTarget) > nowInSeconds
    && lastBar.closed !== false
  ) {
    sliced[lastIndex] = { ...lastBar, closed: false };
  }

  return sliced;
};

/**
 * Processes a parsed response from the backend candle API.
 * 
 * - Parses JSON and extracts the standard payload structure.
 * - Resolves the exact timeframe and price basis returned by the server.
 * - Aggregates base-timeframe bars client-side when the server responds with a finer base timeframe.
 * - Normalizes the raw data into strict `Candle` objects and applies the count limit.
 * 
 * @throws Error if the response is not OK or if parsing fails.
 */
export const readCandleHistoryPayload = (
  payload: unknown,
  responseOk: boolean,
  responseStatus: number,
  requestTimeframe: string,
  count: number,
  currentPriceBasis: CandlePriceBasis,
  targetTimeframe?: string,
): CandleHistoryAttempt => {
  if (!responseOk) {
    let errorMsg = 'Failed to fetch candle history';
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const errorData = payload as Record<string, unknown>;
      const serverMessage = errorData.message ?? errorData.error;
      if (typeof serverMessage === 'string' && serverMessage.trim()) {
        errorMsg = serverMessage.trim();
      }
    }

    throw new Error(`API Error ${responseStatus}: ${errorMsg}`);
  }

  const extractedPayload = extractCandleHistoryPayload(payload);
  const requestNormalizedTimeframe = normalizeTimeframeStrict(requestTimeframe);
  if (!requestNormalizedTimeframe) {
    throw new Error(`Unsupported candle timeframe: ${requestTimeframe}`);
  }

  const normalizedTargetTimeframe =
    (targetTimeframe ? normalizeTimeframeStrict(targetTimeframe) : null) ??
    requestNormalizedTimeframe;

  const returnedTimeframe =
    normalizeTimeframeStrict(extractedPayload.timeframe) ?? requestNormalizedTimeframe;
  const resolvedPriceBasis =
    normalizeCandlePriceBasis(extractedPayload.priceBasis) ??
    currentPriceBasis;

  const series = normalizeCandleSeries(extractedPayload.candles, returnedTimeframe);
  if (
    returnedTimeframe !== normalizedTargetTimeframe
    && canAggregateTimeframe(returnedTimeframe, normalizedTargetTimeframe)
  ) {
    const aggregatedCandles = aggregateBaseBarsForTargetTimeframe(
      series,
      returnedTimeframe,
      normalizedTargetTimeframe,
      count,
    );

    return {
      extractedPayload,
      resolvedTimeframe: normalizedTargetTimeframe,
      normalizedCandles: aggregatedCandles,
      resolvedPriceBasis,
    };
  }

  const normalizedCandles = series.slice(-count);

  return {
    extractedPayload,
    resolvedTimeframe: returnedTimeframe,
    normalizedCandles,
    resolvedPriceBasis,
  };
};

const binaryCandlesUnsupportedOrigins = new Set<string>();

/**
 * Zero-JSON binary candle fast path (`GET /api/v2/binary-candles/{symbol}`) when
 * talking to the local Binary TCP bridge (`127.0.0.1` / `10.0.2.2`). Cuts wire
 * payload size ~3x and eliminates JSON.parse overhead on low-RAM / 2G-3G phones.
 * Automatically falls back to JSON `/api/v2/candles/{symbol}` if unsupported.
 */
const tryFetchLoopbackBinaryCandleHistory = async (
  requestedSymbol: string,
  requestTimeframe: string,
  params: URLSearchParams,
  requestOptions: CandleHistoryRequestOptions | undefined,
  currentPriceBasis: CandlePriceBasis,
  route: CandleHistoryRoute,
  cacheNamespace: string,
  targetTimeframe: string,
  targetCount: number,
): Promise<CandleHistoryAttempt | null> => {
  if (route.pathPrefix !== 'candles') {
    return null;
  }

  const capture = captureActiveBrokerSession();
  if (!capture || capture.session.cacheNamespace !== cacheNamespace) {
    throw new StaleBrokerSessionError();
  }

  const bridgeOrigin = resolveLocalBridgeOrigin(capture.session.apiBase);
  if (!bridgeOrigin || binaryCandlesUnsupportedOrigins.has(bridgeOrigin)) {
    return null;
  }

  const pathSymbol = encodeURIComponent(requestedSymbol);
  try {
    const response = await apiClient(`/binary-candles/${pathSymbol}?${params.toString()}`, {
      signal: requestOptions?.signal,
      headers: { Accept: 'application/octet-stream' },
      timeoutMs: 30_000,
    });

    const afterCapture = captureActiveBrokerSession();
    if (!afterCapture || afterCapture.session.cacheNamespace !== cacheNamespace) {
      throw new StaleBrokerSessionError();
    }

    const contentType = response.headers?.get?.('content-type')?.toLowerCase() ?? '';
    if (!response.ok || !contentType.includes('application/octet-stream')) {
      if (response.status === 404 || response.status === 405 || response.status === 501) {
        binaryCandlesUnsupportedOrigins.add(bridgeOrigin);
      }
      return null;
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength < 4) {
      return null;
    }

    const decoded = decodeRtx5RawBinaryCandles(buffer);
    const requestNormalizedTimeframe = normalizeTimeframeStrict(requestTimeframe);
    if (!requestNormalizedTimeframe) {
      return null;
    }
    const normalizedTargetTimeframe =
      normalizeTimeframeStrict(targetTimeframe) ?? requestNormalizedTimeframe;
    const series = normalizeCandleSeries(decoded, requestNormalizedTimeframe);
    const normalizedCandles =
      requestNormalizedTimeframe !== normalizedTargetTimeframe &&
      canAggregateTimeframe(requestNormalizedTimeframe, normalizedTargetTimeframe)
        ? aggregateBaseBarsForTargetTimeframe(
            series,
            requestNormalizedTimeframe,
            normalizedTargetTimeframe,
            targetCount,
          )
        : series.slice(-targetCount);

    return {
      extractedPayload: {
        candles: normalizedCandles,
        symbol: requestedSymbol,
        timeframe: normalizedTargetTimeframe,
        priceBasis: currentPriceBasis,
      },
      resolvedTimeframe: normalizedTargetTimeframe,
      normalizedCandles,
      resolvedPriceBasis: currentPriceBasis,
    };
  } catch (error) {
    if (isAbortError(error) || error instanceof StaleBrokerSessionError) {
      throw error;
    }
    return null;
  }
};

/**
 * Attempts to fetch history using the authenticated API client.
 * Relies on the standard `apiClient` wrapper which handles auth headers automatically.
 */
const fetchAuthenticatedCandleHistory = async (
  requestedSymbol: string,
  requestTimeframe: string,
  fetchCount: number,
  requestOptions: CandleHistoryRequestOptions | undefined,
  currentPriceBasis: CandlePriceBasis,
  route: CandleHistoryRoute,
  cacheNamespace: string,
  targetTimeframe: string = requestTimeframe,
  targetCount: number = fetchCount,
): Promise<CandleHistoryAttempt> => {
  const params = buildCandleHistorySearchParams(
    requestTimeframe,
    fetchCount,
    requestOptions,
    route.queryStyle,
  );

  const binaryAttempt = await tryFetchLoopbackBinaryCandleHistory(
    requestedSymbol,
    requestTimeframe,
    params,
    requestOptions,
    currentPriceBasis,
    route,
    cacheNamespace,
    targetTimeframe,
    targetCount,
  );
  if (binaryAttempt) {
    return binaryAttempt;
  }

  const pathSymbol = encodeURIComponent(requestedSymbol);
  const result = await apiJsonClient<unknown>(`/${route.pathPrefix}/${pathSymbol}?${params.toString()}`, {
    signal: requestOptions?.signal,

    // Allow generous 30s timeout for heavy chart history on 2G/3G while
    // ensuring dropped half-open mobile sockets never hang loading spinners forever.
    timeoutMs: 30_000,
  });

  return commitApiJson(result, cacheNamespace, (payload) =>
    readCandleHistoryPayload(
      payload,
      result.ok,
      result.status,
      requestTimeframe,
      targetCount,
      currentPriceBasis,
      targetTimeframe,
    ));
};

/**
 * Fetches historical candlestick data for a given symbol and timeframe.
 *
 * Uses the one exact release-configured path and query style. When that
 * contract is absent, history fails closed instead of probing alternatives.
 *
 * @param symbol    - Trading pair (e.g. 'EURUSD', 'XAUUSD')
 * @param timeframe - Candle period (e.g. 'M1', 'M5', 'H1', 'D1')
 * @param count     - Number of candles to fetch (default 200)
 */
export async function getCandleHistory(
  symbol: string,
  timeframe: string,
  count: number = DEFAULT_CANDLE_HISTORY_LIMIT,
  options?: AbortSignal | CandleHistoryRequestOptions,
): Promise<CandleHistoryResponse> {
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    throw new Error('No authenticated broker session available for candle history.');
  }

  const provenance = getActiveBrokerSessionProvenance(sessionCapture.session);
  const requestedSymbol = normalizeSymbol(symbol);
  const requestedTimeframe = normalizeTimeframeStrict(timeframe);
  if (!requestedSymbol || !requestedTimeframe) {
    throw new Error(`Unsupported candle history request: ${symbol} ${timeframe}`);
  }

  const requestOptions = isAbortSignalLike(options)
    ? { signal: options }
    : options;

  const expectedCacheNamespace = requestOptions?.cacheNamespace ?? provenance.cacheNamespace;
  if (
    !expectedCacheNamespace ||
    expectedCacheNamespace !== provenance.cacheNamespace ||
    !isActiveBrokerSessionProvenanceCurrent(provenance)
  ) {
    throw new StaleBrokerSessionError();
  }

  const requestTimeframes = getCandleHistoryRequestTimeframes(requestedTimeframe);
  const route = resolveCandleHistoryRouteContract();
  if (!route) {
    throw new Error(
      'Candle history contract is unconfigured. Set an approved path and query style before requesting history.',
    );
  }

  let extractedPayload = extractCandleHistoryPayload([]);
  let resolvedTimeframe: string = requestedTimeframe;
  let normalizedCandles: Candle[] = [];
  let resolvedPriceBasis = getConfiguredCandlePriceBasis();
  let lastHttpError: Error | null = null;
  let hadSuccessfulResponse = false;

  const applyAttempt = (attempt: CandleHistoryAttempt): void => {
    extractedPayload = attempt.extractedPayload;
    resolvedTimeframe = attempt.resolvedTimeframe;
    resolvedPriceBasis = attempt.resolvedPriceBasis;
    normalizedCandles = attempt.normalizedCandles;
  };

  const acceptAttempt = (attempt: CandleHistoryAttempt): boolean => {
    hadSuccessfulResponse = true;
    applyAttempt(attempt);
    return attempt.normalizedCandles.length > 0;
  };

  let foundUsableAttempt = false;
  for (let index = 0; index < requestTimeframes.length && !foundUsableAttempt; index += 1) {
    const requestTimeframe = requestTimeframes[index];
    try {
      const attempt = await fetchAuthenticatedCandleHistory(
        requestedSymbol,
        requestTimeframe,
        count,
        requestOptions,
        resolvedPriceBasis,
        route,
        expectedCacheNamespace,
        requestedTimeframe,
        count,
      );

      if (acceptAttempt(attempt)) {
        foundUsableAttempt = true;
      }
    } catch (error) {
      if (isAbortError(error)) {
        throw error;
      }

      if (error instanceof StaleBrokerSessionError) {
        throw error;
      }

      lastHttpError = error instanceof Error ? error : new Error(String(error));
    }
  }

  // Client-side base-bar aggregation fallback (`M1`->`M2..H1`, `H1`->`H2..H12`, `D1`->`W1/MN`)
  // for derived timeframes (e.g. M2, M3, H2, H6) or when the native higher-timeframe endpoint returns empty/errors.
  const baseAggregationTimeframe = getBaseAggregationTimeframe(requestedTimeframe);
  if (!foundUsableAttempt && baseAggregationTimeframe) {
    const baseFetchCount = computeBaseAggregationFetchCount(
      count,
      baseAggregationTimeframe,
      requestedTimeframe,
      MAX_CANDLE_SERIES_LENGTH,
    );
    try {
      const baseAttempt = await fetchAuthenticatedCandleHistory(
        requestedSymbol,
        baseAggregationTimeframe,
        baseFetchCount,
        requestOptions,
        resolvedPriceBasis,
        route,
        expectedCacheNamespace,
        requestedTimeframe,
        count,
      );

      if (acceptAttempt(baseAttempt)) {
        foundUsableAttempt = true;
        lastHttpError = null;
      }
    } catch (error) {
      if (isAbortError(error) || error instanceof StaleBrokerSessionError) {
        throw error;
      }

      lastHttpError = error instanceof Error ? error : new Error(String(error));
    }
  }

  // Same fallback as the web terminal: when the v2 history request failed or
  // returned no bars for an initial (unpaginated) load, read the live feed's
  // recent bars instead of leaving the chart without history.
  //
  // A 200 with bars is not automatically usable history: the broker's v2
  // history writer can stall while /ws/feed and /api/v1/candles stay current
  // (service.orrnn.com answered 1828 XAUUSD M1 bars whose newest bar was
  // 2026-09-25T15:59Z on 2026-09-29). Accepting that as success left the chart
  // with a days-old block parked off-screen left of the live edge, which reads
  // as "no history", while the web terminal looked correct because it reads the
  // feed. So a stale non-empty answer backfills from the feed too.
  const isInitialWindow = requestOptions?.from === undefined && requestOptions?.to === undefined;
  const historyIsStale =
    normalizedCandles.length > 0 &&
    !isRecentCandleBootstrapSeed(normalizedCandles, resolvedTimeframe);

  const staleHistoryLastTime = historyIsStale
    ? normalizedCandles[normalizedCandles.length - 1]?.time ?? null
    : null;

  if ((normalizedCandles.length === 0 || historyIsStale) && isInitialWindow) {
    const primaryOutcome = lastHttpError
      ? lastHttpError.message
      : historyIsStale
        ? `stopped at ${staleHistoryLastTime ?? 'unknown'}`
        : 'returned no bars';

    const journalKey = `${requestedSymbol}:${requestedTimeframe}`;
    try {
      let feedCandles: Candle[] = [];

      if (resolveFeedCandleTimeframe(requestedTimeframe)) {
        const feedRows = await fetchFeedCandleRows(
          toBrokerServiceRoot(sessionCapture.session.apiBase),
          requestedSymbol,
          requestedTimeframe,
          count,
          requestOptions?.signal,
        );
        feedCandles = normalizeCandleSeries(feedRows, requestedTimeframe).slice(-count);
      }

      if (feedCandles.length === 0 && baseAggregationTimeframe && resolveFeedCandleTimeframe(baseAggregationTimeframe)) {
        const baseFeedLimit = computeBaseAggregationFetchCount(
          count,
          baseAggregationTimeframe,
          requestedTimeframe,
          MAX_CANDLE_SERIES_LENGTH,
        );
        const baseFeedRows = await fetchFeedCandleRows(
          toBrokerServiceRoot(sessionCapture.session.apiBase),
          requestedSymbol,
          baseAggregationTimeframe,
          baseFeedLimit,
          requestOptions?.signal,
        );
        const normalizedBaseFeed = normalizeCandleSeries(baseFeedRows, baseAggregationTimeframe);
        feedCandles = aggregateBaseBarsForTargetTimeframe(
          normalizedBaseFeed,
          baseAggregationTimeframe,
          requestedTimeframe,
          count,
        );
      }

      if (feedCandles.length > 0) {
        // Stale v2 bars are still valid older history: keep them and overlay
        // the feed's recent bars on top, deduped by bucket time.
        const mergedCandles =
          historyIsStale && normalizedCandles.length > 0
            ? sortAndDedupeCandles([...normalizedCandles, ...feedCandles]).slice(-count)
            : feedCandles;

        extractedPayload = { candles: mergedCandles, symbol: requestedSymbol, timeframe: requestedTimeframe };
        resolvedTimeframe = requestedTimeframe;
        normalizedCandles = mergedCandles;
        hadSuccessfulResponse = true;
        lastHttpError = null;
        recordChartHistoryJournal(
          journalKey,
          'info',
          `Chart history ${requestedSymbol} ${requestedTimeframe}: broker history ${primaryOutcome}; backfilled ${feedCandles.length} recent bars from the live feed (${mergedCandles.length} renderable)`,
        );
      } else {
        recordChartHistoryJournal(
          journalKey,
          'error',
          `Chart history ${requestedSymbol} ${requestedTimeframe} unavailable: broker history ${primaryOutcome}; live feed returned no bars`,
        );
      }
    } catch (feedError) {
      if (isAbortError(feedError) || feedError instanceof StaleBrokerSessionError) {
        throw feedError;
      }

      recordChartHistoryJournal(
        journalKey,
        'error',
        `Chart history ${requestedSymbol} ${requestedTimeframe} unavailable: broker history ${primaryOutcome}; ${feedError instanceof Error ? feedError.message : String(feedError)}`,
      );
    }
  }

  if (normalizedCandles.length === 0 && !hadSuccessfulResponse && lastHttpError) {
    throw lastHttpError;
  }

  const rawCount = Array.isArray(extractedPayload.candles) ? extractedPayload.candles.length : 0;
  if (rawCount > 0 && normalizedCandles.length === 0) {
    // The API sent bars but every single one was dropped by validation.
    // Almost always means a schema mismatch (unexpected field names, a
    // timestamp unit we don't recognise, or OHLC fields that aren't finite).
    console.error(
      `[api/candles] Received ${rawCount} raw bars for ${requestedSymbol} ${requestedTimeframe} but 0 passed validation. Sample bar:`,
      extractedPayload.candles[0],
    );
  }

  const { closedHistory, currentCandle } = splitRestHistoryCandles(
    normalizedCandles,
    resolvedTimeframe,
    resolvedPriceBasis,
  );

  if (!isActiveBrokerSessionProvenanceCurrent(provenance)) {
    throw new StaleBrokerSessionError();
  }

  return {
    symbol: normalizeSymbol(extractedPayload.symbol ?? requestedSymbol),
    timeframe: resolvedTimeframe,
    count: normalizedCandles.length,
    candles: normalizedCandles,
    closedCandles: closedHistory,
    currentCandle,
    priceBasis: resolvedPriceBasis,
    provenance,
  };
}
