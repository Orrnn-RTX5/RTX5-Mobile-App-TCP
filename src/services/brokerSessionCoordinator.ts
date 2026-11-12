// =============================================================================
// FILE: brokerSessionCoordinator.ts
//
// WHAT IT DOES
// The "control centre" for login sessions. It is the only place that may:
//   - LOG IN  : safely save a new login and switch the app over to it
//   - RESTORE : at app start, bring back the login saved on the phone
//   - LOG OUT : end the session and erase it from the phone
//   - FORCED LOGOUT : end the session when the server says the login is
//                     no longer valid
//
// HOW IT STAYS SAFE
//   1. One at a time: all these actions wait in ONE queue, so two of them
//      never run at the same moment.
//   2. Session counter (epoch): every session change increases a counter.
//      Work that started under an older number is "stale" and is ignored.
//   3. Secure storage first: the login tokens and the server addresses (the
//      "manifest") are written to the phone's secure storage BEFORE the new
//      session is switched on. If writing fails, everything is undone and the
//      user is logged out.
//   4. Fail closed: if anything looks wrong during restore, the app logs out
//      instead of guessing. ("Closed" = when in doubt, lock the door.)
//   5. Clean switch: before a new session starts, every live connection and
//      every bit of cached data of the old session is cleared.
//
// WORDS USED
//   session     = one login to one account at one broker
//   broker      = the trading company and its servers
//   credentials = the login tokens (access token, refresh token, expiry time)
//   manifest    = the saved record of WHICH broker, account and server
//                 addresses the session uses
//   epoch       = the session counter described above
//   capture     = a snapshot of the active session (details + tokens)
//   teardown    = closing connections and clearing old data
//   broker directory = the official list of brokers and their addresses
//   the queue   = the line that session actions wait in (see point 1)
//
// NOTE: several tests read this file as plain text and check exact lines and
// their order. When editing, keep the code lines as they are.
// =============================================================================

// Writes the login tokens and the manifest to secure storage, together.
import { persistBrokerSessionAuthority } from './persistBrokerSessionAuthority';
// Tracks when a logged-out user may take the "quick path" to pick a broker.
import { createGuestSessionReadiness } from './guestSessionReadiness';
// At restore: decides if saved login data must be written again (new format).
import { resolveBrokerSessionRestoreWrites } from './brokerSessionRestorePlan';
// Lines 4-5: run a job only after the screen has been drawn, so the user sees
// the screen first.
import { scheduleAfterFirstFrame } from '../utils/startupScheduler';
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';
// The main server connection.
import { brokerApi } from '../api/brokerApi';
// The broker directory, and a helper that tells the phone's TCP connection
// which broker to use.
import { getBrokerDirectory, getBrokerDirectoryForBroker, switchTcpBroker } from '../api/broker';
// Builds a checked, read-only description of a broker from a directory row.
import { createPublicBrokerContext, type PublicBrokerContext } from '../state/publicBrokerContext';
// Checks that a login still matches the broker the user picked.
import { validateLoginBrokerContext } from './validatedLoginBrokerContext';
// Closes the login form.
import { dismissAuthFlow } from '../features/trade/authFlowState';
// Lines 11-14: the live connections (account updates, broker updates,
// prices, general).
import { accountWsService } from '../api/ws/accountSocket';
import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';
import { quotesWsService } from '../api/ws/quotesSocket';
import { wsService } from '../api/ws/socket';
// Lines 15-18: chart candle data (memory, live stream, connection, saved copy).
import { candleMemoryCache } from '../domain/candles/stream/candleMemoryCache';
import { liveCandleStream } from '../domain/candles/stream/liveCandleStream';
import { candlesWsService } from '../domain/candles/ws/candlesSocket';
import { resetPersistedCandleCacheSession } from '../domain/candles/state/persistedCandleCache';
// Lines 19-23: reset helpers that clear per-session memory (prices, symbol
// names, symbol details, order caches).
import { resetQuoteRuntimeState } from '../features/quotes/resetQuoteRuntimeState';
import { resetBrokerSymbolResolverCache } from '../api/orders/symbolResolver';
import { resetInstrumentMetaCache } from '../api/instrumentMeta';
import { resetAcceptedMarketOrderSymbolCache } from '../api/orders/placeMarketOrder';
import { resetAcceptedPendingOrderSymbolCache } from '../api/orders/placePendingOrder';
// Labels of cached data that is NOT tied to a login (the broker list and the
// public demo market). That data is kept when the session changes.
import { BROKER_SERVERS_KEY } from '../query/broker';
import { ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE } from '../config/orrnnDemoPublicMarket';
// The in-memory "active session" and its counter (epoch).
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSession,
  getActiveBrokerSessionEpoch,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  type ActivateBrokerSessionInput,
  type ActiveBrokerCredentials,
  type ActiveBrokerSessionCapture,
} from '../state/activeBrokerSession';
// The one-time permission ticket of a login attempt
// (see brokerSessionCommitAuthorization.ts).
import {
  cancelBrokerSessionCommitAuthorization as cancelCommitAuthorization,
  consumeBrokerSessionCommitAuthorization,
  issueBrokerSessionCommitAuthorization,
  type BrokerSessionCommitAuthorization,
} from './brokerSessionCommitAuthorization';
// Secure storage of the manifest (which broker / account / addresses).
import {
  clearActiveBrokerSessionManifest,
  clearLegacyActiveBrokerSessionManifest,
  createActiveBrokerSessionManifest,
  readActiveBrokerSessionManifest,
  writeActiveBrokerSessionManifest,
  type ActiveBrokerSessionManifest,
} from '../state/activeBrokerSessionStorage';
// Secure storage of the login tokens, plus clean-up of old storage formats.
import {
  clearAuthSessionTokens,
  clearLegacyAuthSessionCredentials,
  clearLegacySelectedBrokerSession,
  getStoredAuthSessionCredentials,
  replaceAuthSessionCredentials,
} from '../state/brokerSessionStorage';
// Lines 58-67: app stores that must be reset when the session changes.
import { useLiveAccountState } from '../state/liveAccountState';
import { resetPositionsSessionState } from '../state/positionsState';
import { appQueryClient } from '../state/providers/AppProviders';
import { useSavedAccounts } from '../state/savedAccounts';
import { pruneObsoleteSessionCaches } from '../state/sessionCacheStorage';
import { resetSessionMarketData } from '../state/tradingState';
import {
  flushUserPreferencesPersistence,
  useUserPreferences,
} from '../state/userPreferences';
// Feed health: watches whether the live price feed works for this session.
import {
  bindFeedHealthSession,
  unbindFeedHealthSession,
} from '../market/feedHealthRuntime';
// Checks that server addresses are secure (https / wss) and well-formed.
import {
  normalizeBrokerHttpsUrl,
  normalizeBrokerWssUrl,
} from '../api/brokerRouting';
// Account type (Demo / Real) tools.
import {
  buildAccountEnvironmentKey,
  type AccountEnvironment,
  type AccountEnvironmentSource,
} from '../domain/accountType';

// Display details of an account (shown on screen; not used for security).
export type BrokerSessionAccountProfile = Readonly<{
  name: string;
  serverName: string;
  logoUrl?: string;
  accountType: AccountEnvironment;
  accountEnvironmentSource: AccountEnvironmentSource;
}>;

// Everything a LOGIN needs:
export type CommitBrokerSessionInput = Readonly<{
  // isCurrent: optional check "is this login attempt still wanted?"
  // (false = the user cancelled).
  isCurrent?: () => boolean;
  // verifiedContext: the broker the user picked, already checked against the
  // directory.
  /** In-memory, directory-approved selection used for this authentication request. */
  verifiedContext?: PublicBrokerContext;
  // onActivated: called right after the new session is switched on, so data
  // loading can start early.
  /** Starts session-owned reads after secure activation, alongside preference persistence. */
  onActivated?: (capture: ActiveBrokerSessionCapture) => void;
  // session = broker, account and addresses; credentials = login tokens;
  // account = display details.
  session: ActivateBrokerSessionInput;
  credentials: ActiveBrokerCredentials;
  account: BrokerSessionAccountProfile;
}>;

// Result of a RESTORE at app start:
//   restored    = logged in again
//   logged_out  = nothing was saved
//   invalidated = saved data was bad, so the app logged out (reason = why)
export type BrokerSessionRestoreResult =
  | { status: 'restored'; capture: ActiveBrokerSessionCapture }
  | { status: 'logged_out' }
  | { status: 'invalidated'; reason: string };

// THE QUEUE: every login / restore / logout / forced logout is chained onto
// this, so they run one after another and never at the same time.
let mutationQueue: Promise<void> = Promise.resolve();
// Tracks the logged-out "quick path" (see guestSessionReadiness.ts).
const guestSessionReadiness = createGuestSessionReadiness();

// Pass these on, so other files can import them from here.
export type { BrokerSessionCommitAuthorization } from './brokerSessionCommitAuthorization';
export { isStaleBrokerSessionCommitError } from './brokerSessionCommitAuthorization';

// STEP 0 OF A LOGIN: called when the user taps Login or Switch. It hands out
// a permission ticket. Only the NEWEST ticket may later finish a login.
/**
 * Called when a user starts an unauthenticated login/switch request. This does
 * not disturb the active session, but only the newest issued attempt may later
 * enter the atomic coordinator commit.
 */
export const authorizeBrokerSessionCommit = (): BrokerSessionCommitAuthorization =>
  issueBrokerSessionCommitAuthorization(getActiveBrokerSessionEpoch());

// Cancels a ticket, for example when the login screen closes.
export const cancelBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization | null | undefined,
): void => cancelCommitAuthorization(authorization);

// Helper: put a job at the end of THE QUEUE and give back its result.
const enqueueMutation = <T>(operation: () => Promise<T>): Promise<T> => {
  // Tell the readiness tracker that a job is waiting (and, at the end, done).
  const finishMutation = guestSessionReadiness.beginMutation();
  // Run the job after the previous one, whether that one worked or failed.
  const next = mutationQueue.then(operation, operation).finally(finishMutation);
  // The queue goes on after this job. Errors are swallowed HERE only, so one
  // failed job does not block the next one; the caller still gets its error.
  mutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
};

// QUICK PATH for a logged-out user who picks a broker. Allowed only if the
// saved login is known to be erased, nothing is waiting in the queue, and no
// session or "logged in" settings exist.
/** Fast guest selection is permitted only after secure cleanup and all queued transitions finish. */
export const tryPrepareGuestBrokerSelection = (): boolean => guestSessionReadiness.tryPrepare({
  // Is a session active? Do the settings say someone is logged in?
  hasActiveSession: Boolean(captureActiveBrokerSession()),
  hasAuthenticatedPreferences: useUserPreferences.getState().isLoggedIn || Boolean(useUserPreferences.getState().accountDetails),
  // If allowed: close any login form and increase the session counter, so any
  // half-finished login is ignored.
  invalidate: () => {
    dismissAuthFlow();
    beginActiveBrokerSessionTransition();
  },
});

// Helper: text or a number becomes trimmed text; anything else becomes ''.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// LOGIN CHECK 1: check and clean the login data before anything is changed.
// Throws an error if something is missing or unsafe. Gives back a frozen
// (read-only) copy.
const validateCommitInput = (
  input: CommitBrokerSessionInput,
): CommitBrokerSessionInput => {
  // Manifest validation covers identity and endpoint provenance. Transport
  // normalization rejects cleartext, credentials in URLs, and malformed URLs.
  // Contract v3: there is no feed token, so none is required or stored.
  // Build the manifest (this also checks broker, account and addresses).
  const manifest = createActiveBrokerSessionManifest(input.session);
  // Check each address: it must start with https:// or wss://, must not hold
  // a password, and must be well-formed. A bad address becomes ''.
  const apiBase = normalizeBrokerHttpsUrl(manifest.apiBase);
  const feedWsBase = normalizeBrokerWssUrl(manifest.feedWsBase);
  // The trade connection address is optional.
  const tradeWsBase = manifest.tradeWsBase
    ? normalizeBrokerWssUrl(manifest.tradeWsBase)
    : '';
  const feedStatusUrl = normalizeBrokerHttpsUrl(manifest.feedStatusUrl);
  // The access token must not be empty.
  const accessToken = cleanString(input.credentials.accessToken);

  // Something is missing: stop the login with an error.
  if (
    !apiBase ||
    !feedWsBase ||
    !feedStatusUrl ||
    (manifest.tradeWsBase && !tradeWsBase) ||
    !accessToken
  ) {
    throw new Error('Broker session handoff is missing a validated endpoint or access token.');
  }

  // Give back the cleaned data, frozen.
  return Object.freeze({
    // Broker, account and checked addresses.
    session: Object.freeze({
      brokerId: manifest.brokerId,
      accountLogin: manifest.accountLogin,
      apiBase,
      feedWsBase,
      ...(tradeWsBase ? { tradeWsBase } : {}),
      feedStatusUrl,
      servicesDomain: manifest.servicesDomain,
      configVersion: manifest.configVersion,
      investor: manifest.investor === true,
    }),
    // Login tokens.
    credentials: Object.freeze({
      accessToken,
      refreshToken: cleanString(input.credentials.refreshToken),
      expiresAt: cleanString(input.credentials.expiresAt),
    }),
    // Display details, with simple defaults ("Trader", the broker id) when missing.
    account: Object.freeze({
      name: cleanString(input.account.name) || 'Trader',
      serverName: cleanString(input.account.serverName) || manifest.brokerId,
      ...(cleanString(input.account.logoUrl)
        ? { logoUrl: cleanString(input.account.logoUrl) }
        : {}),
      accountType: input.account.accountType,
      accountEnvironmentSource: input.account.accountEnvironmentSource,
    }),
  });
};

// Helper: start watching the live price feed's health for this session.
const bindCommittedFeedHealthSession = (
  capture: ActiveBrokerSessionCapture,
): void => {
  const { session } = capture;
  const identity = getActiveBrokerSessionIdentity(session);
  bindFeedHealthSession({
    identity,
    transportConfigured: Boolean(session.feedWsBase && session.feedStatusUrl),
    // The quote feed takes no credential (contract v3), so it is always approved.
    credentialApproved: true,
    // The bound session starts fail-closed. Its authenticated status probe
    // installs the broker-approved health_policy for this exact identity.
  });
};

// TEARDOWN: closes every live connection and clears all data of the old
// session. The session counter has already moved on before this runs, so a
// late answer from the old session is ignored.
/**
 * Synchronous teardown portion of every handoff. The epoch has already moved
 * before this runs, so any late async completion is stale before caches clear.
 */
export const teardownBrokerSessionRuntime = async (): Promise<void> => {
  // Cancel all server requests that are still running.
  brokerApi.abortInFlightRequests();
  // Close all live connections.
  quotesWsService.disconnect();
  accountWsService.disconnect();
  candlesWsService.disconnect();
  brokerRealtimeService.disconnect();
  wsService.disconnect();
  // Stop watching the feed health.
  unbindFeedHealthSession();
  // Clear chart candles in memory.
  liveCandleStream.dispose();
  candleMemoryCache.clear();
  // Clear prices, market data, open trades, symbol caches, order caches and the
  // saved-candle session.
  resetQuoteRuntimeState();
  resetSessionMarketData();
  resetPositionsSessionState();
  resetBrokerSymbolResolverCache();
  resetInstrumentMetaCache();
  resetAcceptedMarketOrderSymbolCache();
  resetAcceptedPendingOrderSymbolCache();
  resetPersistedCandleCacheSession();
  // Clear the live account numbers.
  useLiveAccountState.getState().resetMetrics();
  // Helper: true for cached data that is NOT tied to a login (the broker list
  // and public demo market data). That data is kept.
  const isSessionIndependentQuery = (queryKey: readonly unknown[]) =>
    queryKey[0] === BROKER_SERVERS_KEY
    || queryKey.includes(ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE);
  // Stop all running cache requests, except the kept ones.
  await appQueryClient.cancelQueries({
    predicate: (query) => !isSessionIndependentQuery(query.queryKey),
  });
  // The broker directory and tokenless public-market data are not account-
  // scoped. Preserve them across startup's fail-closed session teardown so a
  // logged-out Quotes/Chart warm-up cannot be cancelled or erased after its
  // request has already started. Every authenticated query is still wiped.
  // Delete all cached server answers, except the kept ones.
  appQueryClient.removeQueries({
    predicate: (query) => !isSessionIndependentQuery(query.queryKey),
  });
  // Forget pending changes ("mutations") of the old session.
  appQueryClient.getMutationCache().clear();
};

// Helper: erase the saved login from the phone (tokens, manifest, old format).
// All three are tried. If any of them failed, its error is passed on.
const erasePersistedSession = async (): Promise<void> => {
  const results = await Promise.allSettled([
    clearAuthSessionTokens(),
    clearActiveBrokerSessionManifest(),
    clearLegacySelectedBrokerSession(),
  ]);
  // Did any of the three fail?
  const failure = results.find((result) => result.status === 'rejected');
  if (failure?.status === 'rejected') {
    throw failure.reason;
  }
  // All erased: remember that the saved login is now gone.
  guestSessionReadiness.markSecureAuthorityEmpty();
};

// Helper (housekeeping): delete cached data on the phone that belongs to old
// sessions. A failure is only logged; it never blocks a login.
const pruneDisposableSessionStorage = async (): Promise<void> => {
  try {
    // Resolve ownership after asynchronous key enumeration. A login or switch
    // may finish while cleanup is pending; never select its active namespace.
    await pruneObsoleteSessionCaches(() => captureActiveBrokerSession()?.session.cacheNamespace);
  } catch (error) {
    // Cache cleanup is recovery/housekeeping. Secure session validation remains
    // authoritative even if the device temporarily refuses this deletion.
    console.error('[Session] Failed to prune obsolete session caches', error);
  }
};

// Helper (housekeeping): delete leftovers from older app versions. When asked
// (includeLegacyAuth), it also deletes tokens stored in the old format.
// Failures are only logged and tried again next time.
const cleanupLegacySessionMetadata = async (includeLegacyAuth = false): Promise<void> => {
  // These obsolete aliases are never accepted as session authority. Optional
  // auth-alias cleanup never deletes or rewrites the current secure bundle.
  const results = await Promise.allSettled([
    ...(includeLegacyAuth ? [clearLegacyAuthSessionCredentials()] : []),
    clearLegacySelectedBrokerSession(),
    clearLegacyActiveBrokerSessionManifest(),
    pruneDisposableSessionStorage(),
  ]);
  if (results.some(result => result.status === 'rejected')) {
    console.error('[Session] Legacy metadata cleanup will retry on the next session transition');
  }
};

// Helper: save the user settings to the phone. A failure is only logged,
// because the settings hold display data, not the login itself.
const persistSessionPreferences = async (): Promise<void> => {
  try {
    await flushUserPreferencesPersistence();
  } catch (error) {
    // Preferences contain profile/UI metadata, never the secure session
    // authority. Keep the validated SecureStore session usable and retry on
    // later writes instead of forcing the user through another broker login.
    console.error('[Session] Secure session is active but preferences were not persisted', error);
  }
};

// Helper used by RESTORE: find display details (name, server, logo,
// Demo / Real) for the restored account. They come from the user settings if
// those are for the same account, else from the saved-accounts list, else
// simple defaults are used.
const resolveRestoredAccountProfile = (
  manifest: ActiveBrokerSessionManifest,
): BrokerSessionAccountProfile => {
  // Do the settings belong to this broker and account?
  const preferences = useUserPreferences.getState();
  const preferenceIdentityMatches =
    cleanString(preferences.brokerId).toLowerCase() === manifest.brokerId &&
    cleanString(preferences.accountDetails?.id) === manifest.accountLogin;
  // The same account in the saved-accounts list, if it is there.
  const savedAccount = useSavedAccounts.getState().accounts.find((account) =>
    cleanString(account.brokerId).toLowerCase() === manifest.brokerId &&
    cleanString(account.login) === manifest.accountLogin,
  );
  // Demo / Real from the settings is used only if it was saved for exactly
  // this account.
  const expectedAccountEnvironmentKey = buildAccountEnvironmentKey(
    manifest.brokerId,
    manifest.accountLogin,
  );
  const preferenceEnvironmentMatches =
    preferenceIdentityMatches &&
    preferences.accountEnvironmentKey === expectedAccountEnvironmentKey;

  // Build the details: settings first, then the saved account, then defaults.
  return {
    name: preferenceIdentityMatches
      ? cleanString(preferences.accountDetails?.name) || `Account ${manifest.accountLogin}`
      : cleanString(savedAccount?.name) || `Account ${manifest.accountLogin}`,
    serverName: preferenceIdentityMatches
      ? cleanString(preferences.accountDetails?.server) || manifest.brokerId
      : cleanString(savedAccount?.server) || manifest.brokerId,
    logoUrl: preferenceIdentityMatches
      ? cleanString(preferences.brokerLogoUrl)
      : cleanString(savedAccount?.logoUrl),
    accountType: preferenceEnvironmentMatches
      ? preferences.accountType
      : savedAccount?.accountType ?? 'unknown',
    accountEnvironmentSource: preferenceEnvironmentMatches
      ? preferences.accountEnvironmentSource
      : savedAccount?.accountEnvironmentSource ?? 'unknown',
  };
};

// FAIL CLOSED: used when saved login data is bad or can not be read.
// It logs out completely and erases the saved login.
const failClosed = async (reason: string): Promise<BrokerSessionRestoreResult> => {
  // Increase the session counter, clear everything, log out in the settings.
  beginActiveBrokerSessionTransition();
  await teardownBrokerSessionRuntime();
  useUserPreferences.getState().logout();
  // Storage can itself be the failure source. The epoch and memory state are
  // already invalidated; cleanup remains best-effort without re-enabling UI.
  // Try to erase the saved login. If every erase worked, remember that the
  // saved login is gone.
  const cleanup = await Promise.allSettled([
    clearAuthSessionTokens(),
    clearActiveBrokerSessionManifest(),
    clearLegacySelectedBrokerSession(),
  ]);
  if (cleanup.every(result => result.status === 'fulfilled')) guestSessionReadiness.markSecureAuthorityEmpty();
  // After the screen is drawn: housekeeping and saving the settings.
  scheduleAfterVisualFrame(() => { void cleanupLegacySessionMetadata(); void persistSessionPreferences(); });
  // Report why the restore failed.
  return { status: 'invalidated', reason };
};

// ---------------------------------------------------------------------------
// LOG IN - the real work. It runs inside THE QUEUE.
// ---------------------------------------------------------------------------
//   Step 1: check the input
//   Step 2: check the broker against the directory
//   Step 3: clear the old session
//   Step 4: save tokens + manifest to secure storage
//   Step 5: switch the new session on
//   Step 6: update the settings
// If anything fails after step 3, everything is undone (see the catch block
// at the end) and the user ends up logged out.
const commitBrokerSessionInternal = async (
  rawInput: CommitBrokerSessionInput,
): Promise<ActiveBrokerSessionCapture> => {
  // STEP 1: check and clean the input.
  const input = validateCommitInput(rawInput);
  // Start time (for developer timing logs) and the session counter right now.
  const commitStartedAt = Date.now();
  const startingEpoch = getActiveBrokerSessionEpoch();
  // STEP 2: check the broker. If the login screen passed the broker the user
  // picked, check that it is still the current pick and matches. Otherwise look
  // the broker up in the directory.
  let verified: PublicBrokerContext;
  if (rawInput.verifiedContext) {
    verified = validateLoginBrokerContext(rawInput.verifiedContext, input.session);
  } else {
    const directory = await getBrokerDirectoryForBroker(input.session.brokerId);
    // Find this exact broker and API address in the directory. Not found =
    // not allowed.
    const supported = directory.selectableServers.find(row => row.broker_id === input.session.brokerId && row.market_api_url === input.session.apiBase);
    if (!supported) throw new Error('This trading session is not supported by the current broker directory.');
    // Build the checked broker description.
    verified = createPublicBrokerContext(supported);
  }
  // The broker's setup must not have changed since the user picked it...
  if (verified.configVersion !== input.session.configVersion) throw new Error('Broker configuration changed. Select the broker again before signing in.');
  // ...and every address must match the directory exactly.
  if (verified.apiBase !== input.session.apiBase || verified.feedWsBase !== input.session.feedWsBase || verified.feedStatusUrl !== input.session.feedStatusUrl || (verified.endpoints.tradeWsBase ?? '') !== (input.session.tradeWsBase ?? '')) throw new Error('Trading session endpoints do not match the broker directory.');
  // Did the user cancel in the meantime?
  if (rawInput.isCurrent && !rawInput.isCurrent()) throw new Error('Authentication was cancelled.');
  // Did another session action happen in the meantime?
  if (getActiveBrokerSessionEpoch() !== startingEpoch) throw new Error('Trading session changed during broker validation.');
  const validatedAt = Date.now();
  // STEP 3: increase the session counter (old work becomes stale), then clear
  // the old session and log out in the settings.
  const transition = beginActiveBrokerSessionTransition();
  // Clear the old runtime before persisting the new secure session authority.
  await teardownBrokerSessionRuntime();
  useUserPreferences.getState().logout();
  const runtimeClearedAt = Date.now();

  // From here on, any failure is undone in the catch block below.
  try {
    // These touch separate keys. Wait for ALL writers even on failure so a
    // late manifest write cannot recreate a session after rollback erased it.
    // STEP 4: a login is about to be saved, so the quick path is no longer allowed.
    guestSessionReadiness.markSecureAuthorityPresent();
    // Write the tokens and the manifest at the same time, and wait for both.
    const credentials = await persistBrokerSessionAuthority({
      // The tokens, saved for this exact broker and account.
      writeCredentials: () => replaceAuthSessionCredentials({
        brokerId: input.session.brokerId,
        accountLogin: input.session.accountLogin,
        accessToken: input.credentials.accessToken,
        refreshToken: input.credentials.refreshToken,
        expiresAt: input.credentials.expiresAt,
      }),
      // The manifest (broker, account, addresses).
      writeManifest: () => writeActiveBrokerSessionManifest(input.session),
    });
    const persistedAt = Date.now();

    // Check again: cancelled? Is the picked broker still the same?
    if (rawInput.isCurrent && !rawInput.isCurrent()) throw new Error('Authentication was cancelled before session activation.');
    if (rawInput.verifiedContext) validateLoginBrokerContext(rawInput.verifiedContext, input.session);

    // STEP 5: switch the new session on, using the tokens that were just saved.
    const capture = activateBrokerSession(transition, input.session, {
      accessToken: credentials.accessToken,
      refreshToken: credentials.refreshToken,
      expiresAt: credentials.expiresAt,
    });
    // Start watching the price feed of the new session.
    bindCommittedFeedHealthSession(capture);

    // STEP 6: mark the user as logged in, in the settings (account, name,
    // server, tokens, broker, logo, Demo / Real).
    useUserPreferences.getState().login(
      String(input.session.accountLogin),
      input.account.name,
      input.account.serverName,
      {
        access_token: credentials.accessToken,
        refresh_token: credentials.refreshToken,
        expires_at: credentials.expiresAt,
      },
      input.session.brokerId,
      {
        serverUrl: input.session.apiBase,
        logoUrl: input.account.logoUrl,
        accountType: input.account.accountType,
        accountEnvironmentSource: input.account.accountEnvironmentSource,
      },
    );
    // Let the caller start loading data now.
    rawInput.onActivated?.(capture);
    // login() already schedules preference persistence after the next frame.
    // Do not force serialization or cache/legacy cleanup ahead of that frame.
    // Housekeeping, after the screen is drawn.
    scheduleAfterFirstFrame(cleanupLegacySessionMetadata);
    // Developer builds: print how long each step took.
    if (__DEV__) console.info('[AuthTiming] session commit', {
      directoryMs: validatedAt - commitStartedAt,
      teardownMs: runtimeClearedAt - validatedAt,
      securePersistenceMs: persistedAt - runtimeClearedAt,
      activationMs: Date.now() - persistedAt,
    });
    // Done: give back the new session.
    return capture;
  // UNDO: something failed. Undo everything so the user is cleanly logged out,
  // then pass the error on.
  } catch (error) {
    // If a session was already switched on, increase the counter again.
    if (captureActiveBrokerSession()) {
      beginActiveBrokerSessionTransition();
    }
    // Clear everything, log out, erase saved tokens and manifest, save settings.
    await teardownBrokerSessionRuntime();
    await pruneDisposableSessionStorage();
    useUserPreferences.getState().logout();
    await Promise.allSettled([
      clearAuthSessionTokens(),
      clearActiveBrokerSessionManifest(),
      clearLegacySelectedBrokerSession(),
    ]);
    await persistSessionPreferences();
    // Give the original error to the caller.
    throw error;
  }
};

// ---------------------------------------------------------------------------
// PUBLIC: LOG IN
// ---------------------------------------------------------------------------
// Puts the login into THE QUEUE. When its turn comes, the permission ticket
// is checked first: if a newer login, a logout or a switch happened while it
// waited, this login is refused.
/** Commits credentials + the exact endpoint set before authenticated UI starts. */
export const commitBrokerSession = (
  input: CommitBrokerSessionInput,
  authorization: BrokerSessionCommitAuthorization,
): Promise<ActiveBrokerSessionCapture> => {
  const queuedAt = Date.now();
  return enqueueMutation(() => {
    // This check deliberately runs inside the mutation queue. A logout,
    // completed switch, or newer login that wins while auth is in flight has
    // already changed either the epoch or the active attempt by this point.
    consumeBrokerSessionCommitAuthorization(
      authorization,
      getActiveBrokerSessionEpoch(),
    );
    // Developer builds: how long the login waited in the queue.
    if (__DEV__) console.info('[AuthTiming] coordinator queue', Date.now() - queuedAt);
    // Ticket accepted: do the real login work.
    return commitBrokerSessionInternal(input);
  });
};

// ---------------------------------------------------------------------------
// PUBLIC: RESTORE AT APP START
// ---------------------------------------------------------------------------
// Brings back the login that is saved on the phone:
//   Step 1: read the manifest (nothing saved = logged out)
//   Step 2: read the tokens of that broker + account
//   Step 3: check the broker against the directory (and update old formats)
//   Step 4: clear old state and switch the session on
// Any problem = fail closed (log out).
export const restoreBrokerSession = (): Promise<BrokerSessionRestoreResult> =>
  enqueueMutation(async () => {
    // STEP 1: read the saved manifest. If it can not be read: fail closed.
    let manifest;
    try {
      manifest = await readActiveBrokerSessionManifest();
    } catch {
      return failClosed('Stored broker session manifest could not be read securely.');
    }
    // No manifest: the user had logged out. Make sure everything is cleared and
    // report "logged_out".
    if (!manifest) {
      // An explicit logout removes this secure manifest. Plain AsyncStorage may
      // still contain an older `isLoggedIn` snapshot, but it cannot resurrect a
      // session without the matching secure authority record.
      beginActiveBrokerSessionTransition();
      await teardownBrokerSessionRuntime();
      useUserPreferences.getState().logout();
      const cleanup = await Promise.allSettled([
        clearAuthSessionTokens(),
        clearLegacySelectedBrokerSession(),
      ]);
      if (cleanup.every(result => result.status === 'fulfilled')) guestSessionReadiness.markSecureAuthorityEmpty();
      scheduleAfterVisualFrame(() => { void cleanupLegacySessionMetadata(); void persistSessionPreferences(); });
      return { status: 'logged_out' };
    }
    // A saved login exists, so the quick path is not allowed.
    guestSessionReadiness.markSecureAuthorityPresent();

    // STEP 2: read the tokens saved for exactly this broker and account.
    // Unreadable or missing: fail closed.
    let credentials;
    // Becomes true if the tokens are saved again in the new format (below).
    let credentialsRewritten = false;
    try {
      credentials = await getStoredAuthSessionCredentials({
        brokerId: manifest.brokerId,
        accountLogin: manifest.accountLogin,
      });
    } catch {
      return failClosed('Stored broker credentials could not be read securely.');
    }
    if (!credentials) {
      return failClosed('Stored broker credentials are missing or belong to another identity.');
    }
    // Legacy versions lowercased IDs. Migrate only a unique directory identity
    // whose endpoints still match; stored addresses cannot authorize routing.
    // STEP 3: check the saved broker against the directory. Any error in this
    // block = fail closed.
    try {
      // Find directory rows with the same broker id (upper / lower case ignored)
      // and the same addresses.
      const directory = await getBrokerDirectoryForBroker(manifest.brokerId);
      const matches = directory.selectableServers.filter(row => {
        if (row.broker_id.toLowerCase() !== manifest!.brokerId.toLowerCase()) return false;
        try { const verified = createPublicBrokerContext(row); return verified.apiBase === manifest!.apiBase && verified.feedWsBase === manifest!.feedWsBase && verified.feedStatusUrl === manifest!.feedStatusUrl; } catch { return false; }
      });
      // Exactly one row must match. None or several: fail closed.
      if (matches.length !== 1) return failClosed('Stored broker is not uniquely supported by the directory.');
      // Point the phone's TCP connection at that broker (in the background).
      void switchTcpBroker(matches[0]);
      // All addresses must still match exactly.
      const verified = createPublicBrokerContext(matches[0]);
      if (verified.apiBase !== manifest.apiBase || verified.feedWsBase !== manifest.feedWsBase || verified.feedStatusUrl !== manifest.feedStatusUrl || (verified.endpoints.tradeWsBase ?? '') !== (manifest.tradeWsBase ?? '')) return failClosed('Stored broker endpoints no longer match the directory.');
      // The manifest as it SHOULD be saved now (exact broker id spelling and the
      // current setup version).
      const nextManifest = createActiveBrokerSessionManifest({ ...manifest, brokerId: verified.brokerId, configVersion: verified.configVersion });
      // Does anything need to be saved again?
      const { rewriteCredentials, rewriteManifest } = resolveBrokerSessionRestoreWrites(manifest, credentials, nextManifest);
      credentialsRewritten = rewriteCredentials;
      // Only when needed: save tokens and / or manifest again, in the same safe way
      // as at login.
      if (rewriteCredentials || rewriteManifest) {
        const restoredCredentials = credentials;
        // Only actual migrations write secure storage. Both independent writes
        // settle before rollback, exactly as for an interactive login.
        credentials = await persistBrokerSessionAuthority({
          writeCredentials: () => rewriteCredentials
            ? replaceAuthSessionCredentials({ ...restoredCredentials, brokerId: verified.brokerId })
            : Promise.resolve(restoredCredentials),
          writeManifest: () => rewriteManifest ? writeActiveBrokerSessionManifest(nextManifest) : Promise.resolve(nextManifest),
        });
      }
      // From now on, use the up-to-date manifest.
      manifest = nextManifest;
    } catch { return failClosed('Broker directory could not revalidate the stored session.'); }

    // Preferences and saved accounts supply display metadata only. A stale GTA
    // snapshot cannot reject a valid Achiever manifest/credential pair.
    // STEP 4: get the display details, increase the counter, clear old state and
    // log out in the settings (the login follows right after).
    const profile = resolveRestoredAccountProfile(manifest);
    const transition = beginActiveBrokerSessionTransition();
    await teardownBrokerSessionRuntime();
    useUserPreferences.getState().logout();

    // Switch the restored session on and mark the user as logged in.
    try {
      // Pre-v3 bundles/manifests may still hold feed-token fields; the
      // storage parsers already dropped them, so this restore needs no re-login.
      const capture = activateBrokerSession(transition, manifest, {
        accessToken: credentials.accessToken,
        refreshToken: credentials.refreshToken,
        expiresAt: credentials.expiresAt,
      });
      // Start watching the price feed.
      bindCommittedFeedHealthSession(capture);
      // Mark the user as logged in, in the settings.
      useUserPreferences.getState().login(
        manifest.accountLogin,
        profile.name,
        profile.serverName,
        {
          access_token: credentials.accessToken,
          refresh_token: credentials.refreshToken,
          expires_at: credentials.expiresAt,
        },
        manifest.brokerId,
        {
          serverUrl: manifest.apiBase,
          logoUrl: profile.logoUrl,
          accountType: profile.accountType,
          accountEnvironmentSource: profile.accountEnvironmentSource,
        },
      );
      // After the screen is drawn: housekeeping (old-format tokens are deleted only
      // if they were not just saved again) and saving the settings.
      scheduleAfterVisualFrame(() => { void cleanupLegacySessionMetadata(!credentialsRewritten); void persistSessionPreferences(); });
      // Success.
      return { status: 'restored', capture };
    // Switching on failed: fail closed.
    } catch {
      return failClosed('Stored broker session failed endpoint validation.');
    }
  });

// ---------------------------------------------------------------------------
// PUBLIC: LOG OUT
// ---------------------------------------------------------------------------
// In simple words: the screen switches to "logged out" INSTANTLY; the slow
// clean-up runs afterwards, inside THE QUEUE.
/**
 * Logs out the active broker session.
 *
 * The session is invalidated SYNCHRONOUSLY (epoch bump + preference logout)
 * before this returns, so callers can reveal the login screen in the same
 * frame as the tap. The expensive parts — socket teardown, query-cache
 * clear, SecureStore erase — run afterwards inside the serialized mutation
 * queue. Safety is unchanged: a login commit that races the fast-path
 * fail-closes on its stale transition epoch, a follow-up login queues
 * behind this cleanup, and the queued body re-asserts the logged-out state
 * in case a commit was already past activation when the fast-path ran.
 */
export const logoutBrokerSession = (): Promise<void> => {
  // FAST PART (right now): close the login form, increase the session counter,
  // log out in the settings.
  dismissAuthFlow();
  beginActiveBrokerSessionTransition();
  useUserPreferences.getState().logout();
  // SLOW PART (in the queue):
  return enqueueMutation(async () => {
    // Let the login screen commit its first frame before the teardown
    // competes for the JS thread (bounded so cleanup can never stall).
    // Wait until the login screen is drawn, or 80 ms at most.
    await new Promise<void>((resolve) => {
      const failsafe = setTimeout(resolve, 80);
      scheduleAfterFirstFrame(() => {
        clearTimeout(failsafe);
        resolve();
      });
    });
    // The synchronous logout already invalidated the old epoch. Only a
    // restore/commit that actually reactivated a session needs invalidating
    // again; an unconditional bump would reject a new Login tapped while
    // this queued storage cleanup was finishing.
    // Only if a session got switched on meanwhile, increase the counter again.
    if (captureActiveBrokerSession()) beginActiveBrokerSessionTransition();
    // Close the connections and clear the data.
    await teardownBrokerSessionRuntime();
    // Make sure the settings say "logged out".
    const preferences = useUserPreferences.getState();
    if (preferences.isLoggedIn || preferences.accountDetails) preferences.logout();
    // Erase the saved login from the phone, then save the settings.
    await erasePersistedSession();
    await persistSessionPreferences();
    // Cache enumeration is housekeeping, so it must not keep the next login
    // behind logout's serialized credential cleanup.
    scheduleAfterFirstFrame(pruneDisposableSessionStorage);
  });
};

// ---------------------------------------------------------------------------
// PUBLIC: FORCED LOGOUT
// ---------------------------------------------------------------------------
// Used when the server rejects the login (for example when the token can not
// be renewed). It only acts if the given session is still the active one.
/** Used after refresh/auth integrity failure; never changes to another broker. */
export const invalidateBrokerSession = (
  brokerId: string,
  accountLogin: string,
  sessionEpoch: number,
): Promise<void> =>
  enqueueMutation(async () => {
    // Already a different session: nothing to do.
    if (!isActiveBrokerSessionCurrent({ brokerId, accountLogin, sessionEpoch })) {
      return;
    }
    // Close the login form, increase the counter, clear everything, log out and
    // erase the saved login.
    dismissAuthFlow();
    beginActiveBrokerSessionTransition();
    await teardownBrokerSessionRuntime();
    await pruneDisposableSessionStorage();
    useUserPreferences.getState().logout();
    await erasePersistedSession();
    await persistSessionPreferences();
  });

// Is this session snapshot still the active session?
export const isCommittedBrokerSessionCurrent = (
  capture: ActiveBrokerSessionCapture,
): boolean => isActiveBrokerSessionCurrent(
  getActiveBrokerSessionIdentity(capture.session),
);

// After new tokens arrive (token renewal), check the price feed again for
// the same session.
/** Recomputes fail-closed feed readiness after an atomic credential rotation. */
export const rebindActiveBrokerFeedHealthSession = (
  capture: ActiveBrokerSessionCapture,
): void => {
  if (isCommittedBrokerSessionCurrent(capture)) {
    bindCommittedFeedHealthSession(capture);
  }
};

// Runs once when this file is loaded: tell the server connection to call
// FORCED LOGOUT when the server says the login is no longer valid.
brokerApi.setSessionInvalidationHandler((identity) =>
  invalidateBrokerSession(
    identity.brokerId,
    identity.accountLogin,
    identity.sessionEpoch,
  ),
);
