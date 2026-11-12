// =============================================================================
// FILE: bootstrapApp.ts
//
// WHAT IT DOES
// The "first data load" after login. When the user logs in (or the app starts
// with a saved login), this file asks the server for everything the main
// screens need, ALL AT THE SAME TIME, and stores each answer in the app's
// memory (the cache) as soon as that answer arrives.
//
// It asks the server for six things:
//   1. /auth/me            - who is logged in
//   2. /account/<login>    - the account details and money numbers
//   3. /positions/<login>  - the open trades
//   4. /orders/<login>     - the orders
//   5. /instruments        - the list of symbols that can be traded
//   6. /market/status      - which markets are open or closed
//
// TWO "FINISH LINES"
//   ready    = the 3 answers needed before trading is allowed
//              (who is logged in, the account, the symbols)
//   complete = all 6 answers
// A caller chooses which one to wait for.
//
// SAFETY
// Every answer is tied to the login session that asked for it. If the user
// logs out or switches account while waiting, a late answer is thrown away.
//
// WORDS USED
//   bootstrap = the first data load after login
//   session   = one login to one account at one broker
//   provenance / cache namespace = labels that say which session data
//               belongs to (they change on every login or switch)
//   snapshot  = one full answer from the server at one moment
//   cache     = the app's memory of server answers; the screens read it
//   promise   = a result that will arrive later
//
// NOTE: tests read this file as plain text and check exact lines and their
// order. When editing, keep the code lines as they are.
// =============================================================================

// The main server connection, plus the error it uses when an answer belongs
// to an old login session.
import {
  brokerApi,
  StaleBrokerSessionError,
  type BrokerApiJsonResponse,
} from '../api/brokerApi';
// The app's shared memory (cache) of server answers. Screens read from it.
import { appQueryClient } from '../state/providers/AppProviders';
// Live account numbers shown on screen (balance, equity, margin...).
import { useLiveAccountState } from '../state/liveAccountState';
// The list of open trades.
import { usePositionsState } from '../state/positionsState';
// General trading data, including the account summary.
import { useTradingState } from '../state/tradingState';
// User settings: login state, saved symbols, account name.
import { useUserPreferences } from '../state/userPreferences';
// Helpers that build the cache "address" (key) of each kind of data, so the
// screens can find it later.
import { getAccountDetailQueryKey } from '../query/accounts';
import { getAccountSummaryQueryKey } from '../query/account';
import { getOrdersByLoginQueryKey } from '../query/orders';
// Turns one raw order row from the server into the app's order format.
import { normalizeOrderHistoryRow } from '../api/orders/orderHistory';
// Cache address of one symbol's market status (open / closed).
import { getMarketStatusQueryKey } from '../query/marketStatus';
// Shows the trade history saved on the phone, and refreshes it later.
import {
  hydrateAndPrewarmTradeHistory,
  hydratePersistedTradeHistorySnapshot,
} from './tradeHistoryPrewarm';
// Downloads the symbol list and fills the per-symbol details cache.
import { fetchInstrumentCatalogResponse, primeInstrumentMetaCacheFromCatalogPayload } from '../api/instruments';
// Takes just the symbol names out of the symbol list.
import { extractMarketSymbols } from '../domain/marketSymbols';
// Cleans up the market-status reply into a simple list.
import { normalizeMarketStatusListPayload } from '../api/marketStatus';
// The live connection to the broker (account and trade updates).
import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';
// The live price feed (bid / ask prices).
import { quotesWsService } from '../api/ws/quotesSocket';
// Builds the web address of one account, like /account/12345.
import { buildAccountDetailPath } from '../api/accountsRoutes';
// Requests one account's details from the server.
import { fetchAccountSnapshotResponse } from '../api/accountSnapshotRequests';
// Converts a raw account reply into the app's account format.
import {
  mapRawAccount,
  type TradingAccount,
  type TradingAccountRaw,
} from '../api/accounts';
// Converts the same reply into the short account summary for the dashboard.
import { mapAccountSummaryApiResponse, type AccountSummary, type AccountSummaryApiResponse } from '../api/account';
// Makes a web address safe to print in logs.
import { sanitizeApiLatencyEndpoint } from '../utils/apiLatency';
// Tools that tell which login session is active, and whether a given
// session is still the active one.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';
// Writes an event into the app's diagnostics log.
import { recordMarketDataEvent } from '../market/marketDataTelemetry';
// Cleans a symbol name into one standard spelling.
import { normalizeQuoteSymbolKey } from '../domain/symbols';
// Reads the account money numbers out of a server reply.
import { extractLiveAccountMetrics } from '../api/ws/accountSocket.helpers';
// Works out Demo / Real from the account reply and saves it
// (see accountEnvironmentSession.ts).
import {
  beginAccountEnvironmentRefresh,
  commitActiveAccountEnvironmentPayload,
} from './accountEnvironmentSession';
// Unlocks trading once the needed data has arrived (see tradingAccess.ts).
import { acceptTradingHydration } from './tradingAccess';
// Lets two callers share one running load (see bootstrapRequestCoordinator.ts).
import { createBootstrapRequestCoordinator, type BootstrapRun } from './bootstrapRequestCoordinator';
// One request with at most one automatic retry (see bootstrapSnapshotRetry.ts).
import { readBootstrapSnapshot } from './bootstrapSnapshotRetry';

// The final result: one slot per request. A slot is null when that request
// failed or was skipped.
type BootstrapResult = {
  me: unknown;
  accounts: unknown;
  positions: unknown;
  orders: unknown;
  instruments: unknown;
  marketStatus: unknown;
};

// Helper: servers sometimes send a plain list and sometimes put the list
// inside an object, for example { data: [...] }. This finds the list in both
// cases. If there is no list, it gives back an empty list.
const unwrapArray = (value: unknown): unknown[] => {
  // Already a plain list: use it.
  if (Array.isArray(value)) return value;
  // Not an object: there is no list in it.
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  // Look for the list under these common field names, in this order.
  for (const key of ['data', 'items', 'result', 'positions', 'orders', 'accounts', 'instruments']) {
    if (Array.isArray(record[key])) {
      return record[key] as unknown[];
    }
  }
  return [];
};

// Options a caller can pass to the main function:
type BootstrapOptions = {
  // accountLogin: which account to load. It must be the logged-in account.
  accountLogin?: string | number;
  // expectedProvenance: the session the caller belongs to. If that session is
  // no longer the active one, nothing is loaded.
  expectedProvenance?: ActiveBrokerSessionProvenance;
  // waitFor: 'trading' = give back the result as soon as trading can start;
  // 'complete' (the default) = wait for all six answers.
  /** Authentication needs verified identity, account policy and catalog only. */
  waitFor?: 'trading' | 'complete';
};

// Helper: a result where every slot is empty (used when loading is refused).
const emptyBootstrapResult = (): BootstrapResult => ({
  me: null,
  accounts: null,
  positions: null,
  orders: null,
  instruments: null,
  marketStatus: null,
});

// Helper: like the list finder above, but when the reply is ONE account
// object (not a list), it is treated as a list with one account in it.
const unwrapAccountRows = (value: unknown): unknown[] => {
  const rows = unwrapArray(value);
  if (rows.length > 0) return rows;
  return value && typeof value === 'object' && !Array.isArray(value) ? [value] : [];
};

// Helper: makes ONE server request of the first load.
//   - It uses the retry helper (one retry for short network problems).
//   - It gives back null instead of an error, so one failed request never
//     stops the others.
//   - If the session changes while waiting, it also gives back null.
const requestJson = async <T>(
  endpoint: string,
  // read: how to make the request. By default a plain GET of the address;
  // a caller can pass its own request function instead.
  read = () => brokerApi.getJsonResponse<T>(endpoint),
): Promise<BrokerApiJsonResponse<T> | null> => {
  // Remember which session was active when the request started.
  const capture = captureActiveBrokerSession();
  const provenance = capture ? getActiveBrokerSessionProvenance(capture.session) : null;
  try {
    // Make the request (with at most one retry). The isCurrent check lets the
    // retry helper stop if the user logged out or switched account meanwhile.
    const result = await readBootstrapSnapshot({
      endpoint,
      read,
      isCurrent: () => Boolean(provenance && isActiveBrokerSessionProvenanceCurrent(provenance)),
    });
    // null means the session changed: there is nothing to give back.
    if (!result) return null;
    // The server answered with an error code (like 500). Turn it into an error,
    // so the catch block below handles it the same way as other failures.
    if (!result.ok) {
      throw { response: { status: result.status, data: result.data } };
    }
    // Success: give back the answer. (It is saved into the cache later, by the
    // save helper further down.)
    return result;
  } catch (error) {
    // Expected (offline, 401 refresh, stale session): bootstrap degrades to null.
    // Developer builds only: print a short note with the cleaned address and
    // the error's name. The full error is NOT printed, to keep private data out
    // of the logs.
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log('[Bootstrap] Request failed', {
        endpoint: sanitizeApiLatencyEndpoint(endpoint),
        errorName: error instanceof Error ? error.name : 'RequestError',
      });
    }
    // Any failure becomes null: the first load simply goes on without this part.
    return null;
  }
};

// Helper: picks this account's row from the reply and converts it twice:
// into the full account details and into the short summary. The "previous"
// values are the ones already in the cache; they fill gaps in the reply.
/**
 * `GET /account/{login}` returns one object. Pick the row for the session
 * login (tolerating a legacy array/wrapper) and map it for the detail cache.
 */
const mapBootstrapAccountRow = (
  value: unknown,
  accountLogin: string,
  previous: TradingAccount | undefined,
  previousSummary: AccountSummary | undefined,
): { detail: TradingAccount; summary: AccountSummary } | null => {
  // Get the rows and keep only real objects.
  const rows = unwrapAccountRows(value).filter(
    (row): row is TradingAccountRaw =>
      Boolean(row) && typeof row === 'object' && !Array.isArray(row),
  );
  // Pick the row whose login matches ours. If none matches, use the first row.
  const selected = rows.find((row) => String(row.login ?? '') === accountLogin) ?? rows[0];
  // Convert the row into both formats, or give back null if there is no row.
  return selected ? {
    detail: mapRawAccount(selected, previous),
    summary: mapAccountSummaryApiResponse(selected as AccountSummaryApiResponse, previousSummary),
  } : null;
};

// Helper: SAVES one server answer into the app.
// The "commit" function passed in does the actual saving. Before it runs,
// the server connection checks that the answer belongs to the same session
// (cache namespace) it was requested for. An answer from an old session is
// quietly dropped (null). Any other error is passed on.
const commitBootstrapResponse = <T, R>(
  result: BrokerApiJsonResponse<T> | null,
  cacheNamespace: string,
  commit: (data: T) => R,
): R | null => {
  // No answer: nothing to save.
  if (!result) return null;
  try {
    return brokerApi.commitJsonResponse(result, cacheNamespace, commit);
  } catch (error) {
    // Answer from an old session: drop it quietly.
    if (error instanceof StaleBrokerSessionError) return null;
    // A real error: pass it on.
    throw error;
  }
};

// Helper: copies the money numbers from the account reply into the live
// account screens.
const updateAccountMetricsFromBootstrap = (accounts: unknown, accountLogin: string | undefined) => {
  // Find this account's row (by login, account_login or id). If none matches,
  // use the first row.
  const rows = unwrapAccountRows(accounts);
  const selected = rows.find((item) => {
    const record = item as Record<string, unknown>;
    return String(record.login ?? record.account_login ?? record.id ?? '') === String(accountLogin ?? '');
  }) ?? rows[0];
  const record = selected as Record<string, unknown> | undefined;
  // No row: nothing to update.
  if (!record) return;

  // In plain words: if the server did not send a number, the app keeps showing
  // the last known value (marked as old). It never guesses the number itself.
  // Contract v3: equity, used_margin, free_margin, margin_level and
  // floating_pnl are present only when the server calculation succeeds.
  // Missing ones keep their last value (flagged stale); they are never
  // recomputed here, because a local balance-based guess would be misleading.
  // Read all known account numbers from the reply in one go.
  const parsedMetrics = extractLiveAccountMetrics(record) ?? {};
  // Helper: turns a value into a number. Empty, missing or invalid values give
  // "undefined", which means "not sent".
  const parseFiniteNumber = (value: unknown): number | undefined => {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'string' && value.trim() === '') return undefined;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  // Pick out each number. "undefined" means the server did not send it.
  const login = parsedMetrics.login ?? parseFiniteNumber(record.id);
  const balance = parsedMetrics.balance;
  const credit = parseFiniteNumber(record.credit);
  const floating = parsedMetrics.floating;
  const margin = parsedMetrics.margin;
  const equity = parsedMetrics.equity;
  const freeMargin = parsedMetrics.margin_free;
  const marginLevel = parsedMetrics.margin_level;

  // Build an update for the live account numbers that holds ONLY the numbers
  // that were really sent. The pattern  ...(x !== undefined ? { x } : {})
  // adds a field only when it has a value.
  const liveMetrics = {
    ...(login !== undefined ? { login } : {}),
    ...(balance !== undefined ? { balance } : {}),
    ...(equity !== undefined ? { equity } : {}),
    ...(margin !== undefined ? { margin } : {}),
    ...(freeMargin !== undefined ? { margin_free: freeMargin } : {}),
    ...(marginLevel !== undefined ? { margin_level: marginLevel } : {}),
    ...(floating !== undefined ? { floating } : {}),
  };
  // Apply the update only if it has at least one number.
  if (Object.keys(liveMetrics).length > 0) {
    useLiveAccountState.getState().applyMetricsSnapshot(liveMetrics);
  }

  // The account currency, if it was sent and is not blank.
  const currency = typeof record.currency === 'string' && record.currency.trim()
    ? record.currency.trim()
    : undefined;
  // The same idea for the account summary in the trading store: only the
  // fields that were sent.
  const accountPatch = {
    ...(balance !== undefined ? { balance } : {}),
    ...(credit !== undefined ? { credit } : {}),
    ...(equity !== undefined ? { equity } : {}),
    ...(margin !== undefined ? { margin } : {}),
    ...(freeMargin !== undefined ? { freeMargin } : {}),
    ...(marginLevel !== undefined ? { marginLevel } : {}),
    ...(floating !== undefined ? { floating } : {}),
    ...(currency !== undefined ? { currency } : {}),
  };
  // Apply it only if there is something to apply.
  if (Object.keys(accountPatch).length > 0) {
    // setAccount merges partial snapshots, so omitted/blank bootstrap fields do
    // not replace valid metrics that arrived earlier from realtime.
    useTradingState.getState().setAccount(accountPatch);
  }
};

// One shared "join or start" helper for the whole app. If a first load for
// the same session is already running, a second caller joins it instead of
// sending the same requests again.
const joinBootstrapRequest = createBootstrapRequestCoordinator<BootstrapResult>();

// ---------------------------------------------------------------------------
// MAIN FUNCTION: start (or join) the first data load.
// ---------------------------------------------------------------------------
// Before loading, it makes three safety checks. If one fails, it writes the
// reason into the diagnostics log and gives back an empty result (no request
// is sent).
export async function bootstrapApp(options: BootstrapOptions = {}): Promise<BootstrapResult> {
  // CHECK 1: someone must be logged in.
  const sessionCapture = captureActiveBrokerSession();
  if (!sessionCapture) {
    recordMarketDataEvent('bootstrap_gate', { outcome: 'blocked', reason: 'no_active_session' });
    return emptyBootstrapResult();
  }

  // The label of the active session.
  const activeProvenance = getActiveBrokerSessionProvenance(sessionCapture.session);
  // CHECK 2: if the caller named a session, it must still be the active one.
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

  // CHECK 3: the account asked for must be the logged-in account. If no
  // account was given, the logged-in one is used.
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

  // A label for this session and these login tokens. Callers with the same
  // label share one load.
  const requestKey = `${activeProvenance.cacheNamespace}:${activeProvenance.credentialGeneration}`;
  // Join a running load or start a new one. The caller gets the "ready" or
  // the "complete" result, depending on waitFor.
  return joinBootstrapRequest(requestKey, options.waitFor ?? 'complete', () =>
    startBootstrapRequest(sessionCapture, activeProvenance));
}

// ---------------------------------------------------------------------------
// THE ACTUAL LOAD: starts all six requests at the same time.
// ---------------------------------------------------------------------------
// Gives back two promises (results that arrive later):
//   ready    = arrives when the 3 answers needed for trading are in
//   complete = arrives when all 6 answers are in
function startBootstrapRequest(
  sessionCapture: NonNullable<ReturnType<typeof captureActiveBrokerSession>>,
  activeProvenance: ActiveBrokerSessionProvenance,
): BootstrapRun<BootstrapResult> {
  // Note in the diagnostics log that a load has started.
  recordMarketDataEvent('bootstrap_gate', {
    outcome: 'started',
    brokerId: sessionCapture.session.brokerId,
    sessionEpoch: sessionCapture.session.sessionEpoch,
  });

  // The account login, a copy that is safe inside a web address, and the
  // cache "folder" (namespace) of this session.
  const accountLogin = sessionCapture.session.accountLogin;
  const encodedAccountLogin = encodeURIComponent(accountLogin);
  const cacheNamespace = sessionCapture.session.cacheNamespace;
  // Register a Demo / Real check for this session now, so that an older check
  // can not overwrite the answer that comes with this load.
  const accountEnvironmentRefresh = beginAccountEnvironmentRefresh(activeProvenance);
  // Show the trade history saved on the phone right away, while fresh data
  // is loading.
  hydratePersistedTradeHistorySnapshot(
    sessionCapture.session.brokerId,
    accountLogin,
    cacheNamespace,
    activeProvenance,
  );

  // If the user is logged in with a token, open the live connections now.
  const state = useUserPreferences.getState();
  if (state.isLoggedIn && state.accountDetails?.credentials?.accessToken) {
    // Open the live account / trade connection.
    brokerRealtimeService.connect();
    // Warm the market quote socket before Quotes/Chart finish mounting so the
    // first watchlist paint is not waiting on React focus + health-probe serial work.
    // The user's saved symbols, cleaned up, without duplicates or blanks.
    const warmSymbols = Array.from(
      new Set(
        (state.quoteSymbols ?? [])
          .map((symbol) => normalizeQuoteSymbolKey(String(symbol ?? '')))
          .filter(Boolean),
      ),
    );
    // Start receiving live prices for them.
    if (warmSymbols.length > 0) {
      quotesWsService.setSubscriptions(warmSymbols);
    }
  }

  // Start startup requests together and apply each result as soon as it lands.
  // This keeps quotes/account/positions from waiting on a slower endpoint.
  // REQUEST 1 - /auth/me: who is logged in. The answer is stored as it is.
  const mePromise = requestJson('/auth/me').then((result) =>
    commitBootstrapResponse(result, cacheNamespace, (data) => data));
  // REQUEST 2 - /account/<login>: the account details. When it arrives:
  // fill the account detail and summary caches, set the account name, update
  // the live money numbers and save Demo / Real. (Skipped if there is no login.)
  const accountsPromise = accountLogin
    ? requestJson(buildAccountDetailPath(accountLogin), () => fetchAccountSnapshotResponse(accountLogin)).then((result) =>
      commitBootstrapResponse(result, cacheNamespace, (accounts) => {
        // Seed the singular account detail cache. `GET /accounts` is never
        // called: it returns 403 for traders (contract v3).
        // The two cache addresses of this account.
        const detailKey = getAccountDetailQueryKey(cacheNamespace, Number(accountLogin));
        const summaryKey = getAccountSummaryQueryKey(cacheNamespace, accountLogin);
        // Convert the reply, keeping earlier cached values where the reply has gaps.
        const snapshots = mapBootstrapAccountRow(
          accounts,
          accountLogin,
          appQueryClient.getQueryData<TradingAccount>(detailKey),
          appQueryClient.getQueryData<AccountSummary>(summaryKey),
        );
        // Store both versions and set the display name ("Account 12345" when the
        // server sends no name).
        if (snapshots) {
          appQueryClient.setQueryData<TradingAccount>(detailKey, snapshots.detail);
          appQueryClient.setQueryData<AccountSummary>(summaryKey, snapshots.summary);
          useUserPreferences.getState().updateAccountDetails({
            name: snapshots.detail.name || `Account ${snapshots.detail.login}`,
          });
        }
        // Update the live money numbers.
        updateAccountMetricsFromBootstrap(accounts, accountLogin);
        // Save Demo / Real, but only if this check is still the newest one.
        if (accountEnvironmentRefresh) {
          commitActiveAccountEnvironmentPayload(
            accounts,
            activeProvenance,
            accountEnvironmentRefresh,
          );
        }
        // Give back the raw reply as this request's result.
        return accounts;
      }))
    // No login: this request is skipped (its result is null).
    : Promise.resolve(null);
  // REQUEST 3 - /positions/<login>: the open trades. The whole open-trades
  // list is replaced (trades that are missing from the reply are removed).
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
  // REQUEST 4 - /orders/<login>: the orders. Stored twice: once raw, and once
  // converted for the order history screen (the two extra "undefined" values
  // in the cache address mean "no date filter").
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
  // REQUEST 5 - /instruments: the symbol list. It fills the per-symbol details
  // cache and the symbol list the dashboard uses.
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
  // `/market/status` returns a bare array of per-symbol rows. Each normalized
  // row seeds the per-symbol market-status query used by the UI.
  // REQUEST 6 - /market/status: open / closed per symbol. Each symbol's row is
  // stored under its own cache address.
  const marketStatusPromise = requestJson('/market/status').then((result) =>
    commitBootstrapResponse(result, cacheNamespace, (payload) => {
      const marketStatus = normalizeMarketStatusListPayload(payload);
      for (const row of marketStatus) {
        appQueryClient.setQueryData(getMarketStatusQueryKey(cacheNamespace, row.symbol), row);
      }
      return marketStatus;
    }));

  // Only these authoritative snapshots gate authentication. The remaining
  // requests keep updating their session-scoped stores in the background.
  // FINISH LINE 1 ("ready"): waits only for who / account / symbols. Then it
  // unlocks trading for this session. The other three requests keep running in
  // the background.
  const ready = Promise.all([mePromise, accountsPromise, instrumentsPromise])
    .then(([me, accounts, instruments]) => {
      // Unlock trading, if the three answers are valid for this session.
      acceptTradingHydration(cacheNamespace, me, accounts, instruments);
      // The result with these three slots filled; the other slots stay empty.
      return { ...emptyBootstrapResult(), me, accounts, instruments };
    });
  // FINISH LINE 2 ("complete"): waits for all six answers.
  const complete = Promise.all([
    mePromise,
    accountsPromise,
    positionsPromise,
    ordersPromise,
    instrumentsPromise,
    marketStatusPromise,
  ]).then(([me, accounts, positions, orders, instruments, marketStatus]) => {
    // Everything is loaded: now refresh the trade history in the background.
    hydrateAndPrewarmTradeHistory(
      sessionCapture.session.brokerId,
      accountLogin,
      cacheNamespace,
      activeProvenance,
    );
    // Note in the diagnostics log that the load finished, and how many of the
    // six answers arrived.
    recordMarketDataEvent('bootstrap_gate', {
      outcome: 'completed',
      brokerId: sessionCapture.session.brokerId,
      sessionEpoch: sessionCapture.session.sessionEpoch,
      completedSnapshots: [me, accounts, positions, orders, instruments, marketStatus]
        .filter((value) => value !== null).length,
    });
    // The full result.
    return { me, accounts, positions, orders, instruments, marketStatus };
  });
  // Hand both finish lines to the "join or start" helper.
  return { ready, complete };
}
