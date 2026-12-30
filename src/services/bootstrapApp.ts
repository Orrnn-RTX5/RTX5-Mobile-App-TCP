// =============================================================================
// FILE: src/services/bootstrapApp.ts
//
// WHAT THIS FILE DOES:
//   Orchestrates the initial authenticated data hydration ("bootstrap") right
//   after login, account switch, or session restore. Fires six session-scoped
//   REST snapshot requests concurrently and commits each response into the
//   appropriate store or TanStack Query cache as soon as it resolves:
//     1. `GET /auth/me`            -> Verified session identity
//     2. `GET /account/{login}`    -> Account detail, summary, live metrics, and Demo/Real classification
//     3. `GET /positions/{login}`  -> Open positions snapshot
//     4. `GET /orders/{login}`     -> Active/history orders cache
//     5. `GET /instruments`        -> Instrument catalog and per-symbol metadata cache
//     6. `GET /market/status`      -> Per-symbol market open/closed status cache
//
//   Exposes two completion stages via `waitFor`:
//     - `'trading'` (`ready`): Resolves as soon as `/auth/me`, `/account/{login}`,
//       and `/instruments` finish and `acceptTradingHydration` unlocks order placement.
//     - `'complete'` (`complete`): Resolves when all six snapshots settle and
//       schedules background trade-history prewarming.
//
// WHAT THIS DOES IN THE UI:
//   - Hydrates persisted trade history from disk immediately so the History tab
//     can render cached rows on first paint.
//   - Connects `brokerRealtimeService` and subscribes `quotesWsService` to saved
//     watchlist symbols (`warmSymbols`) so Quotes and Chart screens receive live
//     ticks without waiting for screen-mount effects.
//   - Seeds `appQueryClient`, `useLiveAccountState`, `useTradingState`,
//     `usePositionsState`, and `useUserPreferences` so the Trade header,
//     Dashboard, Quotes, Chart, Order Ticket, and History screens render populated
//     account and market data immediately.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Bootstrap / Hydration: the initial batch of data loads right after sign-in
//   so every tab has real account balances, positions, symbols, and prices.
// - Provenance: the session ID tag checked before saving any snapshot so an old
//   account's slow response can never overwrite a newly switched account.
// - Deduplication: letting two callers share one already-running bootstrap call.
// =============================================================================

// Main authenticated REST client, stale-session error class, and typed JSON response wrapper.
import {
  brokerApi,
  StaleBrokerSessionError,
  type BrokerApiJsonResponse,
} from '../api/brokerApi';

// Shared TanStack Query client read by UI screens across the app.
import { appQueryClient } from '../state/providers/AppProviders';

// Live account financial metrics store (balance, equity, margin, free margin, margin level, floating P/L) displayed in the UI header.
import { useLiveAccountState } from '../state/liveAccountState';

// Open positions Zustand store rendered by the Trade tab and Chart overlay.
import { usePositionsState } from '../state/positionsState';

// General trading store holding the account summary snapshot.
import { useTradingState } from '../state/tradingState';

// Persisted user preferences store (login status, watchlist symbols, account display name).
import { useUserPreferences } from '../state/userPreferences';

// Query key builders for account detail, account summary, and per-login orders caches.
import { getAccountDetailQueryKey } from '../query/accounts';
import { getAccountSummaryQueryKey } from '../query/account';
import { getOrdersByLoginQueryKey } from '../query/orders';

// Normalizer that maps raw order rows into the canonical order history shape for the History UI.
import { normalizeOrderHistoryRow } from '../api/orders/orderHistory';

// Query key builder and lightweight catalog map primer for per-symbol market open/closed status.
import { getMarketStatusQueryKey, primeMarketStatusSnapshotCache } from '../query/marketStatus';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
} from '../utils/devicePerformanceTier';

// Trade history disk hydration and idle network prewarm helpers for the History and Chart screens.
import {
  hydrateAndPrewarmTradeHistory,
  hydratePersistedTradeHistorySnapshot,
} from './tradeHistoryPrewarm';

// Instrument catalog fetcher and per-symbol metadata cache primer used by Order Ticket and Chart screens.
import { fetchInstrumentCatalogResponse, primeInstrumentMetaCacheFromCatalogPayload } from '../api/instruments';

// Extractor that converts raw catalog payloads into the normalized `MarketSymbol[]` list.
import { extractMarketSymbols } from '../domain/marketSymbols';

// Normalizer that converts `/market/status` payloads into an array of per-symbol status records.
import { normalizeMarketStatusListPayload } from '../api/marketStatus';

// Realtime WebSocket service for live account and trade updates.
import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';

// Live quotes WebSocket service for streaming bid/ask ticks.
import { quotesWsService } from '../api/ws/quotesSocket';

// Route builder for the singular account detail endpoint (`/account/{login}`).
import { buildAccountDetailPath } from '../api/accountsRoutes';

// Request helper that fetches the singular account snapshot.
import { fetchAccountSnapshotResponse } from '../api/accountSnapshotRequests';

// Mappers and types for full `TradingAccount` detail records.
import {
  mapRawAccount,
  type TradingAccount,
  type TradingAccountRaw,
} from '../api/accounts';

// Mapper and types for `AccountSummary` dashboard records.
import { mapAccountSummaryApiResponse, type AccountSummary, type AccountSummaryApiResponse } from '../api/account';

// Endpoint path sanitizer that strips sensitive path/query segments before logging.
import { sanitizeApiLatencyEndpoint } from '../utils/apiLatency';

// Active broker session capture and provenance verification utilities.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

// Telemetry logger for recording bootstrap lifecycle events.
import { recordMarketDataEvent } from '../market/marketDataTelemetry';

// Canonical symbol key normalizer used when warming watchlist quote subscriptions.
import { normalizeQuoteSymbolKey } from '../domain/symbols';

// Helper that extracts numeric account metrics from raw account payloads.
import { extractLiveAccountMetrics } from '../api/ws/accountSocket.helpers';

// Account environment (Demo / Real) refresh token and payload commit helpers.
import {
  beginAccountEnvironmentRefresh,
  commitActiveAccountEnvironmentPayload,
} from './accountEnvironmentSession';

// Trading safety gate unlocker invoked once core snapshots resolve.
import { acceptTradingHydration } from './tradingAccess';

// In-flight request deduplicator that lets concurrent callers join the same bootstrap run.
import { createBootstrapRequestCoordinator, type BootstrapRun } from './bootstrapRequestCoordinator';

// Bounded single-retry wrapper for transient startup snapshot failures.
import { readBootstrapSnapshot } from './bootstrapSnapshotRetry';
import {
  installExpoPushTokenAdapter,
  syncAuthenticatedPushDeviceRegistration,
} from './pushNativeAdapter';

// Shape of the resolved bootstrap payload containing all six startup snapshot slots (`null` when failed or skipped).
type BootstrapResult = {
  me: unknown;
  accounts: unknown;
  positions: unknown;
  orders: unknown;
  instruments: unknown;
  marketStatus: unknown;
};

// Extracts an array from either a bare array response or a common envelope object (`data`, `items`, `result`, etc.).
const unwrapArray = (value: unknown): unknown[] => {
  // Return `value` directly when it is already an array.
  if (Array.isArray(value)) return value;

  // Return an empty array for primitives or `null`.
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;

  // Check standard wrapper keys in priority order and return the first array found.
  for (const key of ['data', 'items', 'result', 'positions', 'orders', 'accounts', 'instruments']) {
    if (Array.isArray(record[key])) {
      return record[key] as unknown[];
    }
  }

  return [];
};

// Options accepted by `bootstrapApp(options)`.
type BootstrapOptions = {
  // Optional target account login; defaults to the active session's `accountLogin` and must match it.
  accountLogin?: string | number;

  // Optional session provenance stamp captured by the caller; blocks bootstrap if superseded.
  expectedProvenance?: ActiveBrokerSessionProvenance;

  /** Authentication needs verified identity, account policy and catalog only. */
  // Completion stage to await: `'trading'` (core 3 snapshots) or `'complete'` (all 6 snapshots, default).
  waitFor?: 'trading' | 'complete';
};

// Creates an empty `BootstrapResult` with all six slots set to `null`.
const emptyBootstrapResult = (): BootstrapResult => ({
  me: null,
  accounts: null,
  positions: null,
  orders: null,
  instruments: null,
  marketStatus: null,
});

// Extracts account row objects from either an array/envelope or a singular `/account/{login}` object.
const unwrapAccountRows = (value: unknown): unknown[] => {
  const rows = unwrapArray(value);
  if (rows.length > 0) return rows;
  return value && typeof value === 'object' && !Array.isArray(value) ? [value] : [];
};

// Executes one startup GET request with single-retry recovery and degrades any failure or stale session to `null`.
const requestJson = async <T>(
  endpoint: string,

  // Custom reader function; defaults to `brokerApi.getJsonResponse<T>(endpoint)`.
  read = () => brokerApi.getJsonResponse<T>(endpoint),
): Promise<BrokerApiJsonResponse<T> | null> => {
  // Capture the active broker session and its provenance before starting the request.
  const capture = captureActiveBrokerSession();
  const provenance = capture ? getActiveBrokerSessionProvenance(capture.session) : null;
  try {
    // Run the request through `readBootstrapSnapshot` (allowing one retry for transient startup errors while provenance stays current).
    const result = await readBootstrapSnapshot({
      endpoint,
      read,
      isCurrent: () => Boolean(provenance && isActiveBrokerSessionProvenanceCurrent(provenance)),
    });

    // Return `null` if the session became stale before or during the request.
    if (!result) return null;

    // Convert non-OK HTTP responses into a thrown object handled uniformly by `catch`.
    if (!result.ok) {
      throw { response: { status: result.status, data: result.data } };
    }

    // Return the successful session-tagged JSON response.
    return result;
  } catch (error) {
    // Expected (offline, 401 refresh, stale session): bootstrap degrades to null.
    // In development builds, log only the sanitized endpoint and error class name.
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[Bootstrap] Request failed', {
        endpoint: sanitizeApiLatencyEndpoint(endpoint),
        errorName: error instanceof Error ? error.name : 'RequestError',
      });
    }

    // Degrade individual snapshot failures to `null` so sibling bootstrap requests can still succeed.
    return null;
  }
};

/**
 * `GET /account/{login}` returns one object. Pick the row for the session
 * login (tolerating a legacy array/wrapper) and map it for the detail cache.
 */
// Selects the account row matching `accountLogin` and maps it into both `TradingAccount` detail and `AccountSummary` shapes.
const mapBootstrapAccountRow = (
  value: unknown,
  accountLogin: string,
  previous: TradingAccount | undefined,
  previousSummary: AccountSummary | undefined,
): { detail: TradingAccount; summary: AccountSummary } | null => {
  // Filter unwrapped rows down to non-null, non-array object records.
  const rows = unwrapAccountRows(value).filter(
    (row): row is TradingAccountRaw =>
      Boolean(row) && typeof row === 'object' && !Array.isArray(row),
  );

  // Prefer the row whose `login` matches `accountLogin`, falling back to the first row.
  const selected = rows.find((row) => String(row.login ?? '') === accountLogin) ?? rows[0];

  // Map the selected row into both `detail` and `summary` (preserving prior cached fields when omitted), or return `null`.
  return selected ? {
    detail: mapRawAccount(selected, previous),
    summary: mapAccountSummaryApiResponse(selected as AccountSummaryApiResponse, previousSummary),
  } : null;
};

// Commits `result` via `brokerApi.commitJsonResponse` only if `cacheNamespace` is still active; drops `StaleBrokerSessionError` as `null`.
const commitBootstrapResponse = <T, R>(
  result: BrokerApiJsonResponse<T> | null,
  cacheNamespace: string,
  commit: (data: T) => R,
): R | null => {
  // Nothing to commit when the request returned `null`.
  if (!result) return null;
  try {
    // Verify response provenance against `cacheNamespace` and invoke `commit(result.data)`.
    return brokerApi.commitJsonResponse(result, cacheNamespace, commit);
  } catch (error) {
    // Quietly ignore responses belonging to an older broker session.
    if (error instanceof StaleBrokerSessionError) return null;

    // Re-throw any unexpected commit error.
    throw error;
  }
};

// Extracts live financial metrics from the account snapshot and updates `useLiveAccountState` and `useTradingState` for the UI.
const updateAccountMetricsFromBootstrap = (accounts: unknown, accountLogin: string | undefined) => {
  // Unwrap candidate account rows and find the record matching `accountLogin` (or fall back to the first row).
  const rows = unwrapAccountRows(accounts);
  const selected = rows.find((item) => {
    const record = item as Record<string, unknown>;
    return String(record.login ?? record.account_login ?? record.id ?? '') === String(accountLogin ?? '');
  }) ?? rows[0];

  const record = selected as Record<string, unknown> | undefined;

  // Exit early if no account object was found.
  if (!record) return;

  // Contract v3: equity, used_margin, free_margin, margin_level and
  // floating_pnl are present only when the server calculation succeeds.
  // Missing ones keep their last value (flagged stale); they are never
  // recomputed here, because a local balance-based guess would be misleading.
  // Parse all recognized account metric aliases from `record`.
  const parsedMetrics = extractLiveAccountMetrics(record) ?? {};

  // Helper: parses a finite number, returning `undefined` for `null`, `undefined`, blank strings, or `NaN`.
  const parseFiniteNumber = (value: unknown): number | undefined => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'string' && value.trim() === '') return undefined;
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : undefined;
  };

  // Extract individual numeric and profile fields (`undefined` when omitted by the server).
  const login = parsedMetrics.login ?? parseFiniteNumber(record.id);
  const balance = parsedMetrics.balance;
  const credit = parsedMetrics.credit ?? parseFiniteNumber(record.credit);
  const totalSwap =
    parsedMetrics.total_swap ??
    parseFiniteNumber(record.total_swap ?? record.totalSwap);
  const floating = parsedMetrics.floating;
  const margin = parsedMetrics.margin;
  const equity = parsedMetrics.equity;
  const freeMargin = parsedMetrics.margin_free;
  const marginLevel = parsedMetrics.margin_level;
  const currency =
    parsedMetrics.currency ??
    (typeof record.currency === 'string' && record.currency.trim()
      ? record.currency.trim().toUpperCase()
      : undefined);
  const currencyDigits = parsedMetrics.currency_digits;
  const leverage = parsedMetrics.leverage ?? parseFiniteNumber(record.leverage);
  const publicationToken =
    parsedMetrics.publication_token ??
    (typeof record.publication_token === 'string' && record.publication_token.trim()
      ? record.publication_token.trim()
      : typeof record.publicationToken === 'string' && record.publicationToken.trim()
        ? record.publicationToken.trim()
        : undefined);

  // Assemble the partial live metrics snapshot containing all financial and profile fields present.
  const liveMetrics = {
    ...(login !== undefined ? { login } : {}),
    ...(balance !== undefined ? { balance } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(totalSwap !== undefined ? { total_swap: totalSwap } : {}),
    ...(equity !== undefined ? { equity } : {}),
    ...(margin !== undefined ? { margin } : {}),
    ...(freeMargin !== undefined ? { margin_free: freeMargin } : {}),
    ...(marginLevel !== undefined ? { margin_level: marginLevel } : {}),
    ...(floating !== undefined ? { floating } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(currencyDigits !== undefined ? { currency_digits: currencyDigits } : {}),
    ...(leverage !== undefined && leverage > 0 ? { leverage } : {}),
    ...(publicationToken !== undefined ? { publication_token: publicationToken } : {}),
  };

  // Push the metrics into `useLiveAccountState` so the Trade/Header UI displays them immediately.
  if (Object.keys(liveMetrics).length > 0) {
    useLiveAccountState.getState().applyMetricsSnapshot(liveMetrics);
  }

  // Assemble the partial account summary patch for `useTradingState`.
  const accountPatch = {
    ...(balance !== undefined ? { balance } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(totalSwap !== undefined ? { totalSwap } : {}),
    ...(equity !== undefined ? { equity } : {}),
    ...(margin !== undefined ? { margin } : {}),
    ...(freeMargin !== undefined ? { freeMargin } : {}),
    ...(marginLevel !== undefined ? { marginLevel } : {}),
    ...(floating !== undefined ? { floating } : {}),
    ...(currency !== undefined ? { currency } : {}),
    ...(leverage !== undefined && leverage > 0 ? { leverage } : {}),
  };

  // Merge the partial snapshot into `useTradingState` without clobbering fields that arrived earlier via WebSocket.
  if (Object.keys(accountPatch).length > 0) {
    // setAccount merges partial snapshots, so omitted/blank bootstrap fields do
    // not replace valid metrics that arrived earlier from realtime.
    useTradingState.getState().setAccount(accountPatch);
  }
};

// Module-level coordinator that deduplicates concurrent `bootstrapApp` calls for the same session and credential generation.
const joinBootstrapRequest = createBootstrapRequestCoordinator<BootstrapResult>();

// Validates active session ownership and starts (or joins) the initial data bootstrap for the signed-in account.
export async function bootstrapApp(options: BootstrapOptions = {}): Promise<BootstrapResult> {
  // Gate 1: Require an active broker session; log `no_active_session` and return empty result when logged out.
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    recordMarketDataEvent('bootstrap_gate', { outcome: 'blocked', reason: 'no_active_session' });
    return emptyBootstrapResult();
  }

  // Derive the active session's provenance stamp.
  const activeProvenance = getActiveBrokerSessionProvenance(sessionCapture.session);

  // Gate 2: If the caller supplied `expectedProvenance`, verify it still matches the active session.
  if (
    options.expectedProvenance &&
    (
      options.expectedProvenance.cacheNamespace !== activeProvenance.cacheNamespace ||
      !isActiveBrokerSessionProvenanceCurrent(options.expectedProvenance)
    )
  ) {
    recordMarketDataEvent('bootstrap_gate', {
      outcome: 'blocked', reason: 'stale_provenance',
      brokerId: sessionCapture.session.brokerId,
      sessionEpoch: sessionCapture.session.sessionEpoch,
    });

    return emptyBootstrapResult();
  }

  // Gate 3: Resolve the requested account login and verify it matches `sessionCapture.session.accountLogin`.
  const requestedAccountLogin = options.accountLogin === undefined || options.accountLogin === null
    ? sessionCapture.session.accountLogin
    : String(options.accountLogin).trim();

  if (!requestedAccountLogin || requestedAccountLogin !== sessionCapture.session.accountLogin) {
    recordMarketDataEvent('bootstrap_gate', {
      outcome: 'blocked', reason: 'account_mismatch',
      brokerId: sessionCapture.session.brokerId,
      sessionEpoch: sessionCapture.session.sessionEpoch,
    });

    return emptyBootstrapResult();
  }

  // Build the deduplication key from `cacheNamespace` and `credentialGeneration`.
  const requestKey = `${activeProvenance.cacheNamespace}:${activeProvenance.credentialGeneration}`;

  // Join an in-flight bootstrap run for `requestKey` or start a new one, awaiting either `'trading'` or `'complete'`.
  return joinBootstrapRequest(requestKey, options.waitFor ?? 'complete', () =>
    startBootstrapRequest(sessionCapture, activeProvenance));
}

// Starts all six session-scoped bootstrap requests concurrently and returns `{ ready, complete }` promises.
function startBootstrapRequest(
  sessionCapture: NonNullable<ReturnType<typeof captureActiveBrokerSession>>,
  activeProvenance: ActiveBrokerSessionProvenance,
): BootstrapRun<BootstrapResult> {
  // Record telemetry indicating that bootstrap has started for this broker and session epoch.
  recordMarketDataEvent('bootstrap_gate', {
    outcome: 'started',
    brokerId: sessionCapture.session.brokerId,
    sessionEpoch: sessionCapture.session.sessionEpoch,
  });

  // Extract the account login, its URL-encoded form, and the session's `cacheNamespace`.
  const accountLogin = sessionCapture.session.accountLogin;
  const encodedAccountLogin = encodeURIComponent(accountLogin);
  const cacheNamespace = sessionCapture.session.cacheNamespace;

  // Issue an account-environment refresh ordering token so stale environment checks cannot overwrite this run.
  const accountEnvironmentRefresh = beginAccountEnvironmentRefresh(activeProvenance);

  // Hydrate persisted open positions from disk immediately so `hydratedLogin` and
  // open-position live quote subscriptions warm from frame 0 before `GET /positions/{login}`
  // completes or the user taps the Trade tab (matching WebTerminal's always-warm P&L).
  if (accountLogin && typeof usePositionsState.getState().hydrateCachedPositions === 'function') {
    void usePositionsState.getState().hydrateCachedPositions(accountLogin);
  }

  // Hydrate persisted trade history from disk eagerly only on confirmed high-RAM devices;
  // constrained/unprobed devices hydrate on demand when the user visits the History screen.
  const allowEagerHistoryDiskHydrate =
    !shouldConserveDeviceMemory() && hasConfirmedHighRamDevice();
  if (allowEagerHistoryDiskHydrate) {
    hydratePersistedTradeHistorySnapshot(
      sessionCapture.session.brokerId,
      accountLogin,
      cacheNamespace,
      activeProvenance,
    );
  }

  // If the user is signed in with an access token, connect realtime sockets and warm watchlist quote subscriptions.
  const state = useUserPreferences.getState();
  const warmSymbols = Array.from(
    new Set(
      (state.quoteSymbols ?? [])
        .map((symbol) => normalizeQuoteSymbolKey(String(symbol ?? '')))
        .filter(Boolean),
    ),
  );
  const warmSymbolSet = new Set(warmSymbols);
  if (state.isLoggedIn && state.accountDetails?.credentials?.accessToken) {
    // Connect the broker realtime WebSocket for live account/order/position events.
    brokerRealtimeService.connect();

    // Warm the market quote socket before Quotes/Chart finish mounting so the
    // first watchlist paint is not waiting on React focus + health-probe serial work.
    // Subscribe `quotesWsService` to the deduplicated watchlist symbols so live prices stream into the UI early.
    if (warmSymbols.length > 0) {
      quotesWsService.setSubscriptions(warmSymbols);
    }
  }

  // Start startup requests together and apply each result as soon as it lands.
  // This keeps quotes/account/positions from waiting on a slower endpoint.
  // Snapshot 1: `GET /auth/me` — verifies authenticated user/session metadata.
  const mePromise = requestJson('/auth/me').then((result) =>
    commitBootstrapResponse(result, cacheNamespace, (data) => data));

  // Snapshot 2: `GET /account/{login}` — seeds account detail & summary caches, display name, live metrics, and Demo/Real type.
  const accountsPromise = accountLogin
    ? requestJson(buildAccountDetailPath(accountLogin), () => fetchAccountSnapshotResponse(accountLogin)).then((result) =>
      commitBootstrapResponse(result, cacheNamespace, (accounts) => {
        // Build the session-scoped query keys for account detail and account summary.
        const detailKey = getAccountDetailQueryKey(cacheNamespace, Number(accountLogin));
        const summaryKey = getAccountSummaryQueryKey(cacheNamespace, accountLogin);

        // Map the raw account payload while preserving any existing cached fields.
        const snapshots = mapBootstrapAccountRow(
          accounts,
          accountLogin,
          appQueryClient.getQueryData<TradingAccount>(detailKey),
          appQueryClient.getQueryData<AccountSummary>(summaryKey),
        );

        // Seed both TanStack Query caches and update the account display name in `useUserPreferences` for the UI.
        if (snapshots) {
          appQueryClient.setQueryData<TradingAccount>(detailKey, snapshots.detail);
          appQueryClient.setQueryData<AccountSummary>(summaryKey, snapshots.summary);
          useUserPreferences.getState().updateAccountDetails({
            name: snapshots.detail.name || `Account ${snapshots.detail.login}`,
          });
        }

        // Push financial metrics into `useLiveAccountState` and `useTradingState` for the UI header and Trade tab.
        updateAccountMetricsFromBootstrap(accounts, accountLogin);

        // Commit the authoritative Demo/Real environment classification if our refresh token was issued.
        if (accountEnvironmentRefresh) {
          commitActiveAccountEnvironmentPayload(
            accounts,
            activeProvenance,
            accountEnvironmentRefresh,
          );
        }

        // Return the raw account payload for `BootstrapResult.accounts`.
        return accounts;
      }))
    : Promise.resolve(null);

  // Snapshot 3: `GET /positions/{login}` — replaces the open positions list in `usePositionsState` for the Trade UI.
  const positionsPromise = accountLogin
    ? requestJson(`/positions/${encodedAccountLogin}`).then((result) =>
      commitBootstrapResponse(result, cacheNamespace, (positions) => {
        const resolvedRows = unwrapArray(positions);
        usePositionsState.getState().applyPositionsSnapshot(resolvedRows, accountLogin, {
          preserveMissingExisting: false,
        });

        return positions;
      }))
    : Promise.resolve(null);

  // `/orders/{login}` still works (max 500 rows) and matches the orders cache
  // shape; `/account/orders` is preferred for paged order history elsewhere.
  // Snapshot 4: `GET /orders/{login}` — seeds both raw orders and normalized order history in `appQueryClient`.
  const ordersPromise = accountLogin
    ? requestJson(`/orders/${encodedAccountLogin}`).then((result) =>
      commitBootstrapResponse(result, cacheNamespace, (orders) => {
        const rawOrders = unwrapArray(orders);
        appQueryClient.setQueryData(
          getOrdersByLoginQueryKey(cacheNamespace, Number(accountLogin)),
          rawOrders,
        );

        appQueryClient.setQueryData(
          [...getOrdersByLoginQueryKey(cacheNamespace, Number(accountLogin)), undefined, undefined],
          rawOrders.map(normalizeOrderHistoryRow),
        );

        return orders;
      }))
    : Promise.resolve(null);

  // Contract v3: plain /instruments (no favorites filter). The catalog primes
  // the per-session instrument-meta cache that order tickets and charts read.
  // Snapshot 5: `GET /instruments` — primes per-symbol metadata and seeds the market symbol catalog query for Quotes/Chart UI.
  const instrumentsPromise = requestJson('/instruments', () => fetchInstrumentCatalogResponse(cacheNamespace)).then((result) =>
    commitBootstrapResponse(result, cacheNamespace, (instruments) => {
      primeInstrumentMetaCacheFromCatalogPayload(instruments, cacheNamespace);

      // The dashboard uses this same catalog. Seed its query so mounting after
      // bootstrap completes does not immediately request /instruments again.
      appQueryClient.setQueryData(
        ['market', cacheNamespace, 'symbols', 'instrument-catalog-v3'],
        extractMarketSymbols(instruments),
      );

      return instruments;
    }));

  // `/market/status` returns a bare array of per-symbol rows. Store the full
  // snapshot in a lightweight module Map read by `useMarketStatus` as `initialData`,
  // and eagerly seed TanStack Query only for active watchlist symbols (<= 30)
  // so cold boot never allocates 200-1,000 idle Query instances.
  // Snapshot 6: `GET /market/status` — primes the catalog map and active watchlist queries.
  const marketStatusPromise = requestJson('/market/status').then((result) =>
    commitBootstrapResponse(result, cacheNamespace, (payload) => {
      const marketStatus = normalizeMarketStatusListPayload(payload);
      primeMarketStatusSnapshotCache(cacheNamespace, marketStatus);
      const maxEagerSeed = shouldConserveDeviceMemory() ? 15 : 30;
      let seededCount = 0;
      for (const row of marketStatus) {
        const normalizedRowSymbol = normalizeQuoteSymbolKey(row.symbol);
        if (
          seededCount >= maxEagerSeed ||
          (warmSymbolSet.size > 0 && !warmSymbolSet.has(normalizedRowSymbol))
        ) {
          continue;
        }
        appQueryClient.setQueryData(getMarketStatusQueryKey(cacheNamespace, row.symbol), row);
        seededCount += 1;
      }

      return marketStatus;
    }));

  // Only these authoritative snapshots gate authentication. The remaining
  // requests keep updating their session-scoped stores in the background.
  const ready = Promise.all([mePromise, accountsPromise, instrumentsPromise])
    .then(([me, accounts, instruments]) => {
      // Unlock trading for `cacheNamespace` when `me`, `accounts`, and `instruments` are valid.
      acceptTradingHydration(cacheNamespace, me, accounts, instruments);

      // Register this device push token once per authenticated session after `/auth/me` confirms auth.
      if (me !== null) {
        installExpoPushTokenAdapter();
        void syncAuthenticatedPushDeviceRegistration(cacheNamespace).catch(() => {});
      }

      // Return the partial `BootstrapResult` with the three core trading snapshots populated.
      return { ...emptyBootstrapResult(), me, accounts, instruments };
    });

  // Stage 2 (`complete`): Waits for all six startup snapshots to finish.
  const complete = Promise.all([
    mePromise,
    accountsPromise,
    positionsPromise,
    ordersPromise,
    instrumentsPromise,
    marketStatusPromise,
  ]).then(([me, accounts, positions, orders, instruments, marketStatus]) => {
    // Schedule idle background prewarming of full deals, closed positions, and orders for the History UI.
    // Disk snapshot was already hydrated at the start of bootstrap above.
    hydrateAndPrewarmTradeHistory(
      sessionCapture.session.brokerId,
      accountLogin,
      cacheNamespace,
      activeProvenance,
      { skipDiskHydrate: true },
    );

    // Record completion telemetry with the count of non-null snapshots received.
    recordMarketDataEvent('bootstrap_gate', {
      outcome: 'completed',
      brokerId: sessionCapture.session.brokerId,
      sessionEpoch: sessionCapture.session.sessionEpoch,
      completedSnapshots: [me, accounts, positions, orders, instruments, marketStatus]
        .filter((value) => value !== null).length,
    });

    // Return the complete six-slot `BootstrapResult`.
    return { me, accounts, positions, orders, instruments, marketStatus };
  });

  // Return both completion stages to `joinBootstrapRequest`.
  return { ready, complete };
}
