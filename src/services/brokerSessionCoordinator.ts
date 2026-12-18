// =============================================================================
// FILE: src/services/brokerSessionCoordinator.ts
//
// WHAT THIS FILE DOES:
//   Acts as the single serialized authority for all broker session transitions:
//     1. Interactive Login / Account Switch: Validates the broker against the
//        approved directory, tears down the previous runtime, atomically writes
//        credentials and routing manifest to secure storage, activates the new
//        session, and updates `useUserPreferences`.
//     2. Cold Startup Restore: Reads the persisted manifest and credentials,
//        revalidates endpoints against the live broker directory, migrates
//        legacy storage formats when needed, and activates the restored session
//        (or fails closed on any discrepancy).
//     3. User Logout: Synchronously flips the epoch and preference state so the
//        UI transitions on the tap frame, then queues socket teardown, cache
//        removal, and secure storage erasure.
//     4. Forced Session Invalidation (`invalidateBrokerSession`): Invoked when
//        token refresh or auth integrity fails for the current session epoch.
//
// WHAT THIS DOES IN THE UI:
//   - Updates `useUserPreferences` (`login` / `logout`) so the app switches
//     between authenticated tabs and the guest/login flow, and populates the
//     account name, server label, broker logo, and Demo/Real badge in the UI.
//   - Binds/unbinds `feedHealthRuntime` so `<BrokerFeedHealthBanner />` tracks
//     the active session.
//   - Defers non-critical legacy cleanup and preference disk flushes behind
//     `scheduleAfterFirstFrame` / `scheduleAfterVisualFrame` so login, restore,
//     and logout screen transitions render without frame drops.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Serialized authority: only one login/switch/logout transition runs at a time
//   so two taps can never leave half-switched account state.
// - Routing manifest: the saved record of which verified broker URLs belong to
//   the signed-in session.
// - Epoch: an incrementing session counter used to ignore stale network callbacks.
// - Fail-closed: refusing to restore a session and signing out safely when any
//   stored URL, token, or broker approval check fails.
// =============================================================================

// Atomic writer that persists credentials and the routing manifest to secure storage in parallel.
import { persistBrokerSessionAuthority } from './persistBrokerSessionAuthority';

// Tracker that determines when a logged-out user can take the fast guest broker selection path.
import { createGuestSessionReadiness } from './guestSessionReadiness';

// Restore planner that decides whether stored credentials or manifest require a canonical rewrite.
import { resolveBrokerSessionRestoreWrites } from './brokerSessionRestorePlan';

// Frame schedulers used to defer housekeeping until after the UI has painted.
import { scheduleAfterFirstFrame } from '../utils/startupScheduler';
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

// Main authenticated REST client.
import { brokerApi } from '../api/brokerApi';

// Broker directory lookup and binary TCP broker switcher.
import { getBrokerDirectory, getBrokerDirectoryForBroker, isTcpBridgeOnBroker, switchTcpBroker } from '../api/broker';

// Public broker context factory and type.
import { createPublicBrokerContext, type PublicBrokerContext } from '../state/publicBrokerContext';

// Validator ensuring the interactive login context still matches the selected public broker.
import { validateLoginBrokerContext } from './validatedLoginBrokerContext';

// Helper that closes any open authentication modal/sheet in the UI.
import { dismissAuthFlow } from '../features/trade/authFlowState';

// WebSocket services that must be disconnected during session teardown.
import { accountWsService } from '../api/ws/accountSocket';
import { brokerRealtimeService } from '../api/ws/BrokerRealtimeService';
import { quotesWsService } from '../api/ws/quotesSocket';
import { wsService } from '../api/ws/socket';

// Chart candle memory cache, live stream, WebSocket, and persisted session reset helpers.
import { candleMemoryCache } from '../domain/candles/stream/candleMemoryCache';
import { liveCandleStream } from '../domain/candles/stream/liveCandleStream';
import { candlesWsService } from '../domain/candles/ws/candlesSocket';
import { resetPersistedCandleCacheSession } from '../domain/candles/state/persistedCandleCache';

// Per-session runtime state resetters for quotes, symbol resolution, instrument metadata, and order symbol caches.
import { resetQuoteRuntimeState } from '../features/quotes/resetQuoteRuntimeState';
import { resetBrokerSymbolResolverCache } from '../api/orders/symbolResolver';
import { resetInstrumentMetaCache } from '../api/instrumentMeta';
import { resetAcceptedMarketOrderSymbolCache } from '../api/orders/placeMarketOrder';
import { resetAcceptedPendingOrderSymbolCache } from '../api/orders/placePendingOrder';
import { resetOrderCommandRealtimeCache } from '../api/orders/orderCommands';
import { clearSuperAdminBrokerLogoCache } from '../api/superAdminBrokerLogos';
import { clearTradeHistoryPrewarmState } from './tradeHistoryPrewarm';
import { clearSyncedPushSessions } from './pushNativeAdapter';
import { clearEconomicCalendarCache } from '../api/economicCalendar';
import { clearAllReplayLiveTradingBlocks } from '../features/bar-replay/liveOrderGuard';
import { useReplayStore } from '../features/bar-replay/useReplayStore';
import { resetPendingOrdersSessionState } from '../state/pendingOrdersState';
import { clearOrderLatencyTelemetry } from '../state/orderLatencyTelemetry';

// Query keys/namespaces for session-independent public data (broker list and public demo market) preserved across teardown.
import { BROKER_SERVERS_KEY } from '../query/broker';
import { ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE } from '../config/orrnnDemoPublicMarket';

// In-memory active broker session state and epoch transition helpers.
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

// One-shot login commit authorization ticket helpers.
import {
  cancelBrokerSessionCommitAuthorization as cancelCommitAuthorization,
  consumeBrokerSessionCommitAuthorization,
  issueBrokerSessionCommitAuthorization,
  type BrokerSessionCommitAuthorization,
} from './brokerSessionCommitAuthorization';

// Secure storage readers/writers for the active broker session routing manifest.
import {
  ACTIVE_BROKER_SESSION_MANIFEST_KEY,
  clearActiveBrokerSessionManifest,
  clearLegacyActiveBrokerSessionManifest,
  createActiveBrokerSessionManifest,
  readActiveBrokerSessionManifest,
  writeActiveBrokerSessionManifest,
  type ActiveBrokerSessionManifest,
} from '../state/activeBrokerSessionStorage';

// Secure storage readers/writers for auth session tokens and legacy storage cleanup helpers.
import {
  AUTH_CREDENTIAL_BUNDLE_KEY,
  clearAuthSessionTokens,
  clearLegacyAuthSessionCredentials,
  clearLegacySelectedBrokerSession,
  getStoredAuthSessionCredentials,
  replaceAuthSessionCredentials,
} from '../state/brokerSessionStorage';
import { getSecureItemAsync, isNativeSecureStoragePlatform } from '../utils/secureStorage';

// App-wide Zustand stores and TanStack Query client reset during session transitions.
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

// Feed-health session lifecycle binders for the active broker session.
import {
  bindFeedHealthSession,
  unbindFeedHealthSession,
} from '../market/feedHealthRuntime';

// HTTPS and WSS URL normalizers that reject cleartext or malformed broker endpoints.
import {
  normalizeBrokerHttpsUrl,
  normalizeBrokerWssUrl,
} from '../api/brokerRouting';

// Account environment key builder and Demo/Real classification types.
import {
  buildAccountEnvironmentKey,
  type AccountEnvironment,
  type AccountEnvironmentSource,
} from '../domain/accountType';

// Display profile metadata associated with a signed-in account for UI rendering.
export type BrokerSessionAccountProfile = Readonly<{
  name: string;
  serverName: string;
  logoUrl?: string;
  accountType: AccountEnvironment;
  accountEnvironmentSource: AccountEnvironmentSource;
}>;

// Input payload required to commit a new authenticated broker session.
export type CommitBrokerSessionInput = Readonly<{
  // Optional callback returning `false` if the caller aborted the sign-in flow.
  isCurrent?: () => boolean;

  /** In-memory, directory-approved selection used for this authentication request. */
  verifiedContext?: PublicBrokerContext;

  /** Starts session-owned reads after secure activation, alongside preference persistence. */
  onActivated?: (capture: ActiveBrokerSessionCapture) => void;

  // Validated broker routing endpoints and account login.
  session: ActivateBrokerSessionInput;

  // Access/refresh tokens and expiration timestamp.
  credentials: ActiveBrokerCredentials;

  // UI display profile (name, serverName, logoUrl, accountType, accountEnvironmentSource).
  account: BrokerSessionAccountProfile;
}>;

// Discriminated union returned by `restoreBrokerSession()` on app startup.
export type BrokerSessionRestoreResult =
  | { status: 'restored'; capture: ActiveBrokerSessionCapture }
  | { status: 'logged_out' }
  | { status: 'invalidated'; reason: string };

// Serialized promise queue ensuring only one session transition (login, restore, logout, invalidation) runs at a time.
let mutationQueue: Promise<void> = Promise.resolve();

// Tracks whether any authenticated session runtime (sockets, caches, replay) has been
// activated in this process so a fresh cold boot can skip evaluating 25+ teardown modules.
let hasSessionRuntimeBeenTouched = false;

/**
 * Starts read-only SecureStore reads for the session manifest and credential
 * bundle in parallel with AsyncStorage preference hydration. Populates the
 * single-flight in-process read cache in `secureStorage.ts` without mutating
 * session state or swallowing real restore errors.
 */
export const prewarmBrokerSessionRestoreReads = (): void => {
  if (!isNativeSecureStoragePlatform()) return;
  void getSecureItemAsync(ACTIVE_BROKER_SESSION_MANIFEST_KEY, false).catch(() => null);
  void getSecureItemAsync(AUTH_CREDENTIAL_BUNDLE_KEY, false).catch(() => null);
};

const isLoopbackBrokerApiBase = (url: string): boolean =>
  /^https?:\/\/(?:127\.0\.0\.1|localhost|10\.0\.2\.2)(?::\d+)?(?:\/|$)/i.test(url);

const isOfflineSessionNetwork = (): boolean => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const nq = require('../utils/networkQuality') as { isOfflineNetwork?: () => boolean };
    return Boolean(nq?.isOfflineNetwork?.());
  } catch {
    return false;
  }
};

const LOCAL_BRIDGE_READY_BUDGET_MS = 1_200;
const LOCAL_BRIDGE_POLL_TIMEOUT_MS = 300;

const pickRestoreDirectoryMatch = (
  selectableServers: Awaited<ReturnType<typeof getBrokerDirectoryForBroker>>['selectableServers'],
  currentManifest: ActiveBrokerSessionManifest,
) => {
  const targetBrokerId = currentManifest.brokerId.toLowerCase();
  const brokerRows = selectableServers.filter(
    (row) => row.broker_id.toLowerCase() === targetBrokerId,
  );
  if (brokerRows.length === 0) return null;

  // Prefer exact endpoint match first (deduplicating identical `(broker_id, apiBase)` rows).
  for (const row of brokerRows) {
    try {
      const verified = createPublicBrokerContext(row);
      if (
        verified.apiBase === currentManifest.apiBase &&
        verified.feedWsBase === currentManifest.feedWsBase &&
        verified.feedStatusUrl === currentManifest.feedStatusUrl &&
        (verified.endpoints.tradeWsBase ?? '') === (currentManifest.tradeWsBase ?? '')
      ) {
        return { row, verified };
      }
    } catch {
      // Ignore malformed candidate row.
    }
  }

  // Endpoint/URL migration across OTA or infra updates (e.g., cloud HTTPS -> `127.0.0.1:18404`
  // TCP bridge, updated domain/port, or newly added `tradeWsBase`): migrate to the canonical
  // directory entry for this exact `broker_id` (preferring local TCP loopback rows) instead of
  // logging the user out.
  const validById: Array<{ row: (typeof brokerRows)[number]; verified: PublicBrokerContext }> = [];
  for (const row of brokerRows) {
    try {
      validById.push({ row, verified: createPublicBrokerContext(row) });
    } catch {
      // Ignore malformed candidate row.
    }
  }
  if (validById.length === 0) return null;
  const loopbackMatch = validById.find(({ verified }) => isLoopbackBrokerApiBase(verified.apiBase));
  return loopbackMatch ?? validById[0];
};

// Revalidates a fast-path restored session against the live broker directory in the background
// after the first visual frame paints (aligning the local loopback bridge if it had not yet bound
// during the 450 ms cold-start gate probe, and migrating SecureStore or bridge targets if infra changed).
const reconcileRestoredBrokerSessionInBackground = async (
  manifest: ActiveBrokerSessionManifest,
  credentials: Awaited<ReturnType<typeof getStoredAuthSessionCredentials>>,
  capture: ActiveBrokerSessionCapture,
  options?: { bridgeAlreadyLocked?: boolean },
): Promise<void> => {
  if (!credentials || !isCommittedBrokerSessionCurrent(capture)) {
    return;
  }
  try {
    const isDirectCloudSession = !isLoopbackBrokerApiBase(manifest.apiBase);
    let bridgeLocked = isDirectCloudSession || options?.bridgeAlreadyLocked === true;
    if (!bridgeLocked && isCommittedBrokerSessionCurrent(capture)) {
      const pollStartedAt = Date.now();
      while (Date.now() - pollStartedAt < LOCAL_BRIDGE_READY_BUDGET_MS) {
        if (!isCommittedBrokerSessionCurrent(capture)) return;
        const attemptStartedAt = Date.now();
        const remainingMs = LOCAL_BRIDGE_READY_BUDGET_MS - (attemptStartedAt - pollStartedAt);
        if (remainingMs <= 0) break;
        bridgeLocked = await isTcpBridgeOnBroker(manifest.brokerId, '', undefined, {
          timeoutMs: Math.min(LOCAL_BRIDGE_POLL_TIMEOUT_MS, remainingMs),
          caseInsensitive: true,
          useStartupCache: false,
        });
        if (bridgeLocked) break;
        const elapsedInAttempt = Date.now() - attemptStartedAt;
        const remainingAfter = LOCAL_BRIDGE_READY_BUDGET_MS - (Date.now() - pollStartedAt);
        if (elapsedInAttempt < 80 && remainingAfter > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, Math.min(100, remainingAfter)));
        }
      }
      if (!bridgeLocked && isCommittedBrokerSessionCurrent(capture)) {
        const controller = typeof AbortController === 'function' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
        try {
          await switchTcpBroker({ broker_id: manifest.brokerId }, controller?.signal).catch(() => undefined);
        } finally {
          if (timer !== null) clearTimeout(timer);
        }
      }
    }

    if (!isCommittedBrokerSessionCurrent(capture)) {
      return;
    }
    const directory = await getBrokerDirectoryForBroker(manifest.brokerId, {
      skipAdditionalLogos: true,
    });
    if (!isCommittedBrokerSessionCurrent(capture)) {
      return;
    }
    const matched = pickRestoreDirectoryMatch(directory.selectableServers, manifest);
    if (!matched) {
      return;
    }
    const { verified, row } = matched;
    const nextManifest = createActiveBrokerSessionManifest({
      ...manifest,
      brokerId: verified.brokerId,
      apiBase: verified.apiBase,
      feedWsBase: verified.feedWsBase,
      tradeWsBase: verified.endpoints.tradeWsBase,
      feedStatusUrl: verified.feedStatusUrl,
      servicesDomain: verified.endpoints.servicesDomain,
      configVersion: verified.configVersion,
    });
    const { rewriteCredentials, rewriteManifest } = resolveBrokerSessionRestoreWrites(
      manifest,
      credentials,
      nextManifest,
    );
    if (rewriteCredentials || rewriteManifest) {
      await enqueueMutation(async () => {
        if (!isCommittedBrokerSessionCurrent(capture)) return;
        try {
          await persistBrokerSessionAuthority({
            writeCredentials: () => rewriteCredentials
              ? replaceAuthSessionCredentials({ ...credentials, brokerId: verified.brokerId })
              : Promise.resolve(credentials),
            writeManifest: () => rewriteManifest
              ? writeActiveBrokerSessionManifest(nextManifest)
              : Promise.resolve(nextManifest),
          });
        } catch {
          // Best-effort background migration; active session stays intact.
        }
      });
    }
    if (isLoopbackBrokerApiBase(nextManifest.apiBase) && isCommittedBrokerSessionCurrent(capture)) {
      await switchTcpBroker(row).catch(() => undefined);
    }
  } catch {
    // Background directory reconciliation is strictly non-blocking and best-effort.
  }
};

/** Awaits any currently queued session commit/restore/migration before an OTA runtime reload. */
export const waitForBrokerSessionCoordinatorIdle = async (): Promise<void> => {
  await mutationQueue;
};

// Readiness tracker that gates the fast guest broker selection path.
const guestSessionReadiness = createGuestSessionReadiness();

// Re-export commit authorization types and error guard for callers of `brokerSessionCoordinator`.
export type { BrokerSessionCommitAuthorization } from './brokerSessionCommitAuthorization';
export { isStaleBrokerSessionCommitError } from './brokerSessionCommitAuthorization';

/**
 * Called when a user starts an unauthenticated login/switch request. This does
 * not disturb the active session, but only the newest issued attempt may later
 * enter the atomic coordinator commit.
 */
export const authorizeBrokerSessionCommit = (): BrokerSessionCommitAuthorization =>
  issueBrokerSessionCommitAuthorization(getActiveBrokerSessionEpoch());

// Cancels a pending commit authorization ticket (e.g., when a login screen unmounts).
export const cancelBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization | null | undefined,
): void => cancelCommitAuthorization(authorization);

// Appends `operation` to `mutationQueue` so session mutations execute strictly in serial order.
const enqueueMutation = <T>(operation: () => Promise<T>): Promise<T> => {
  // Record an in-flight mutation in `guestSessionReadiness` until `next` settles.
  const finishMutation = guestSessionReadiness.beginMutation();

  // Chain `operation` after the previous queued mutation regardless of whether the previous one resolved or rejected.
  const next = mutationQueue.then(operation, operation).finally(finishMutation);

  // Keep `mutationQueue` alive as a resolved promise while returning `next` (with its real result/error) to the caller.
  mutationQueue = next.then(
    () => undefined,
    () => undefined,
  );

  return next;
};

/** Fast guest selection is permitted only after secure cleanup and all queued transitions finish. */
export const tryPrepareGuestBrokerSelection = (): boolean => guestSessionReadiness.tryPrepare({
  // Check whether an in-memory broker session is active.
  hasActiveSession: Boolean(captureActiveBrokerSession()),

  // Check whether `useUserPreferences` still holds authenticated state.
  hasAuthenticatedPreferences: useUserPreferences.getState().isLoggedIn || Boolean(useUserPreferences.getState().accountDetails),

  // When the fast path is taken, dismiss any open auth UI flow and advance the session epoch to invalidate pending logins.
  invalidate: () => {
    dismissAuthFlow();
    beginActiveBrokerSessionTransition();
  },
});

// Converts a string or number to a trimmed string; returns `''` for other types.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Validates and normalizes `input` before any session state is mutated; throws if any endpoint or token is invalid.
const validateCommitInput = (
  input: CommitBrokerSessionInput,
): CommitBrokerSessionInput => {
  // Build and validate the session manifest structure.
  const manifest = createActiveBrokerSessionManifest(input.session);

  // Normalize HTTPS and WSS URLs (returns `''` if cleartext, credential-bearing, or malformed).
  const apiBase = normalizeBrokerHttpsUrl(manifest.apiBase);
  const feedWsBase = normalizeBrokerWssUrl(manifest.feedWsBase);
  const tradeWsBase = manifest.tradeWsBase
    ? normalizeBrokerWssUrl(manifest.tradeWsBase)
    : '';

  const feedStatusUrl = normalizeBrokerHttpsUrl(manifest.feedStatusUrl);

  // Require a non-empty access token.
  const accessToken = cleanString(input.credentials.accessToken);

  // Throw if any required normalized endpoint or the access token is missing.
  if (
    !apiBase ||
    !feedWsBase ||
    !feedStatusUrl ||
    (manifest.tradeWsBase && !tradeWsBase) ||
    !accessToken
  ) {
    throw new Error('Broker session handoff is missing a validated endpoint or access token.');
  }

  // Return a deeply frozen copy of the validated session, credentials, and UI account profile.
  return Object.freeze({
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
    credentials: Object.freeze({
      accessToken,
      refreshToken: cleanString(input.credentials.refreshToken),
      expiresAt: cleanString(input.credentials.expiresAt),
    }),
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

// Binds `feedHealthRuntime` to the newly activated broker session identity so UI feed banners track this session.
const bindCommittedFeedHealthSession = (
  capture: ActiveBrokerSessionCapture,
): void => {
  const { session } = capture;
  const identity = getActiveBrokerSessionIdentity(session);
  bindFeedHealthSession({
    identity,
    transportConfigured: Boolean(session.feedWsBase && session.feedStatusUrl),
    credentialApproved: true,

    // The bound session starts fail-closed. Its authenticated status probe
    // installs the broker-approved health_policy for this exact identity.
  });
};

/**
 * Synchronous teardown portion of every handoff. The epoch has already moved
 * before this runs, so any late async completion is stale before caches clear.
 */
export const teardownBrokerSessionRuntime = async (): Promise<void> => {
  // Immediately tear down any active Bar Replay session on logout / account switch (no summary, no save).
  try {
    useReplayStore.getState().teardownForSessionChange();
  } catch {
    // Ignore store errors during teardown.
  }
  clearAllReplayLiveTradingBlocks();

  // Abort all in-flight HTTP requests on `brokerApi`.
  brokerApi.abortInFlightRequests();

  // Disconnect all live WebSocket connections.
  quotesWsService.disconnect();
  accountWsService.disconnect();
  candlesWsService.disconnect();
  brokerRealtimeService.disconnect();
  wsService.disconnect();

  // Unbind the feed-health runtime from the old session.
  unbindFeedHealthSession();

  // Dispose the live candle stream and clear in-memory chart candles.
  liveCandleStream.dispose();
  candleMemoryCache.clear();

  // Reset all session-scoped runtime caches (quotes, market data, positions, symbol resolvers, instrument meta, candles).
  resetQuoteRuntimeState();
  resetSessionMarketData();
  resetPositionsSessionState();
  resetBrokerSymbolResolverCache();
  resetInstrumentMetaCache();
  resetAcceptedMarketOrderSymbolCache();
  resetAcceptedPendingOrderSymbolCache();
  resetOrderCommandRealtimeCache();
  resetPersistedCandleCacheSession();
  resetPendingOrdersSessionState();
  clearSuperAdminBrokerLogoCache();
  clearTradeHistoryPrewarmState();
  clearSyncedPushSessions();
  clearOrderLatencyTelemetry();
  clearEconomicCalendarCache();

  // Clear live account metrics displayed in the UI header.
  useLiveAccountState.getState().resetMetrics();

  // Preserve only session-independent queries (the public broker directory and public demo market catalog).
  const isSessionIndependentQuery = (queryKey: readonly unknown[]) =>
    queryKey[0] === BROKER_SERVERS_KEY
    || queryKey.includes(ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE);

  // Cancel all in-flight account-scoped TanStack Query requests.
  await appQueryClient.cancelQueries({
    predicate: (query) => !isSessionIndependentQuery(query.queryKey),
  });

  // The broker directory and tokenless public-market data are not account-
  // scoped. Preserve them across startup's fail-closed session teardown so a
  // logged-out Quotes/Chart warm-up cannot be cancelled or erased after its
  // request has already started. Every authenticated query is still wiped.
  appQueryClient.removeQueries({
    predicate: (query) => !isSessionIndependentQuery(query.queryKey),
  });

  // Clear the TanStack Query mutation cache from the previous session.
  appQueryClient.getMutationCache().clear();
};

// Erases persisted auth tokens, active session manifest, and legacy broker selection from secure storage.
const erasePersistedSession = async (): Promise<void> => {
  const results = await Promise.allSettled([
    clearAuthSessionTokens(),
    clearActiveBrokerSessionManifest(),
    clearLegacySelectedBrokerSession(),
  ]);

  // Re-throw the first rejection if any secure storage deletion failed.
  const failure = results.find((result) => result.status === 'rejected');
  if (failure?.status === 'rejected') {
    throw failure.reason;
  }

  // Mark secure storage as proven empty so `guestSessionReadiness` can allow fast guest broker selection.
  guestSessionReadiness.markSecureAuthorityEmpty();
};

// Prunes obsolete session caches from AsyncStorage while preserving whichever session is active when enumeration completes.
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

// Best-effort housekeeping that removes legacy session storage keys and prunes obsolete session caches.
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

// Flushes `useUserPreferences` to disk on a best-effort basis without invalidating the active secure session on failure.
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

// Resolves UI display metadata (name, serverName, logoUrl, accountType) for a restored session from preferences or saved accounts.
const resolveRestoredAccountProfile = (
  manifest: ActiveBrokerSessionManifest,
): BrokerSessionAccountProfile => {
  // Check whether `useUserPreferences` currently matches the restored `brokerId` and `accountLogin`.
  const preferences = useUserPreferences.getState();
  const normalizedManifestBrokerId = cleanString(manifest.brokerId).toLowerCase();
  const preferenceIdentityMatches =
    cleanString(preferences.brokerId).toLowerCase() === normalizedManifestBrokerId &&
    cleanString(preferences.accountDetails?.id) === manifest.accountLogin;

  // Look up the matching saved account entry in `useSavedAccounts` as a fallback source.
  const savedAccount = useSavedAccounts.getState().accounts.find((account) =>
    cleanString(account.brokerId).toLowerCase() === normalizedManifestBrokerId &&
    cleanString(account.login) === manifest.accountLogin,
  );

  // Reuse the Demo/Real classification from preferences only if `accountEnvironmentKey` matches this exact account.
  const expectedAccountEnvironmentKey = buildAccountEnvironmentKey(
    manifest.brokerId,
    manifest.accountLogin,
  );

  const preferenceEnvironmentMatches =
    preferenceIdentityMatches &&
    preferences.accountEnvironmentKey === expectedAccountEnvironmentKey;

  // Prefer matching preference fields, then saved-account fields, then safe defaults.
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

// Fails closed during session restore by advancing the epoch, tearing down runtime state, and logging out preferences.
// When `preserveSecureStorage` is true (transient Keychain/Keystore read contention during rapid OTA reload),
// stored SecureStore secrets are preserved intact so the next retry/launch does not lose the user's login.
const failClosed = async (
  reason: string,
  options?: { preserveSecureStorage?: boolean },
): Promise<BrokerSessionRestoreResult> => {
  // Advance the session epoch, tear down all active sockets/caches, and reset `useUserPreferences` to logged-out UI state.
  beginActiveBrokerSessionTransition();
  await teardownBrokerSessionRuntime();
  useUserPreferences.getState().logout();

  if (!options?.preserveSecureStorage) {
    // Storage can itself be the failure source. The epoch and memory state are
    // already invalidated; cleanup remains best-effort without re-enabling UI.
    const cleanup = await Promise.allSettled([
      clearAuthSessionTokens(),
      clearActiveBrokerSessionManifest(),
      clearLegacySelectedBrokerSession(),
    ]);

    if (cleanup.every(result => result.status === 'fulfilled')) guestSessionReadiness.markSecureAuthorityEmpty();

    // Defer legacy metadata cleanup and preference persistence until after the next visual frame.
    scheduleAfterVisualFrame(() => { void cleanupLegacySessionMetadata(); void persistSessionPreferences(); });
  }

  // Return the `'invalidated'` status and diagnostic reason.
  return { status: 'invalidated', reason };
};

// Executes the serialized login/switch commit inside `mutationQueue`: validates directory routing, tears down old state,
// persists credentials + manifest, activates the session, and updates UI preferences.
const commitBrokerSessionInternal = async (
  rawInput: CommitBrokerSessionInput,
): Promise<ActiveBrokerSessionCapture> => {
  // Step 1: Validate and normalize all endpoints, credentials, and profile fields.
  const input = validateCommitInput(rawInput);

  // Capture start timestamp and current session epoch before async directory validation.
  const commitStartedAt = Date.now();
  const startingEpoch = getActiveBrokerSessionEpoch();

  // Step 2: Validate the broker against either the live `verifiedContext` or a fresh directory lookup.
  let verified: PublicBrokerContext;
  if (rawInput.verifiedContext) {
    verified = validateLoginBrokerContext(rawInput.verifiedContext, input.session);
  } else {
    const directory = await getBrokerDirectoryForBroker(input.session.brokerId);
    const supported = directory.selectableServers.find(row => row.broker_id === input.session.brokerId && row.market_api_url === input.session.apiBase);
    if (!supported) throw new Error('This trading session is not supported by the current broker directory.');
    verified = createPublicBrokerContext(supported);
  }

  // Verify `configVersion` and all routing endpoints match the directory-approved context.
  if (verified.configVersion !== input.session.configVersion) throw new Error('Broker configuration changed. Select the broker again before signing in.');
  if (verified.apiBase !== input.session.apiBase || verified.feedWsBase !== input.session.feedWsBase || verified.feedStatusUrl !== input.session.feedStatusUrl || (verified.endpoints.tradeWsBase ?? '') !== (input.session.tradeWsBase ?? '')) throw new Error('Trading session endpoints do not match the broker directory.');

  // Abort if the caller cancelled or if the session epoch changed during directory validation.
  if (rawInput.isCurrent && !rawInput.isCurrent()) throw new Error('Authentication was cancelled.');
  if (getActiveBrokerSessionEpoch() !== startingEpoch) throw new Error('Trading session changed during broker validation.');
  const validatedAt = Date.now();

  // Step 3: Advance the session epoch, tear down the previous session's sockets/caches, and clear `useUserPreferences`.
  const transition = beginActiveBrokerSessionTransition();

  // Clear the old runtime before persisting the new secure session authority.
  await teardownBrokerSessionRuntime();
  useUserPreferences.getState().logout();
  const runtimeClearedAt = Date.now();

  try {
    // These touch separate keys. Wait for ALL writers even on failure so a
    // late manifest write cannot recreate a session after rollback erased it.
    // Step 4: Mark secure storage as populated and write both credentials and manifest atomically.
    guestSessionReadiness.markSecureAuthorityPresent();
    const credentials = await persistBrokerSessionAuthority({
      writeCredentials: () => replaceAuthSessionCredentials({
        brokerId: input.session.brokerId,
        accountLogin: input.session.accountLogin,
        accessToken: input.credentials.accessToken,
        refreshToken: input.credentials.refreshToken,
        expiresAt: input.credentials.expiresAt,
      }),
      writeManifest: () => writeActiveBrokerSessionManifest(input.session),
    });

    const persistedAt = Date.now();

    // Re-verify caller cancellation and `verifiedContext` after the async storage write settles.
    if (rawInput.isCurrent && !rawInput.isCurrent()) throw new Error('Authentication was cancelled before session activation.');
    if (rawInput.verifiedContext) validateLoginBrokerContext(rawInput.verifiedContext, input.session);

    // Step 5: Activate the in-memory broker session and bind `feedHealthRuntime`.
    hasSessionRuntimeBeenTouched = true;
    const capture = activateBrokerSession(transition, input.session, {
      accessToken: credentials.accessToken,
      refreshToken: credentials.refreshToken,
      expiresAt: credentials.expiresAt,
    });

    bindCommittedFeedHealthSession(capture);

    // Step 6: Update `useUserPreferences` so the UI transitions to the signed-in account and displays its profile.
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

    // Invoke `onActivated` so the caller can start `bootstrapApp` immediately.
    rawInput.onActivated?.(capture);

    // login() already schedules preference persistence after the next frame.
    // Do not force serialization or cache/legacy cleanup ahead of that frame.
    scheduleAfterFirstFrame(cleanupLegacySessionMetadata);

    // Log phase timings in development builds.
    if (__DEV__) console.info('[AuthTiming] session commit', {
      directoryMs: validatedAt - commitStartedAt,
      teardownMs: runtimeClearedAt - validatedAt,
      securePersistenceMs: persistedAt - runtimeClearedAt,
      activationMs: Date.now() - persistedAt,
    });

    return capture;
  } catch (error) {
    // Rollback: if anything failed after teardown began, ensure no partial session remains active or persisted.
    if (captureActiveBrokerSession()) {
      beginActiveBrokerSessionTransition();
    }

    await teardownBrokerSessionRuntime();
    await pruneDisposableSessionStorage();
    useUserPreferences.getState().logout();
    await Promise.allSettled([
      clearAuthSessionTokens(),
      clearActiveBrokerSessionManifest(),
      clearLegacySelectedBrokerSession(),
    ]);

    await persistSessionPreferences();
    throw error;
  }
};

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

    if (__DEV__) console.info('[AuthTiming] coordinator queue', Date.now() - queuedAt);
    return commitBrokerSessionInternal(input);
  });
};

// Waits until `useUserPreferences` has finished its initial AsyncStorage rehydration
// (resolving synchronously when already hydrated) so `restoreBrokerSession` can run
// SecureStore + loopback TCP checks in parallel with AsyncStorage without risking
// Zustand's `onRehydrateStorage` overwriting restored login/logout state.
const awaitUserPreferencesHydrated = (): Promise<void> => {
  if (useUserPreferences.getState().hasHydrated || useUserPreferences.persist?.hasHydrated?.()) {
    return Promise.resolve();
  }
  const onFinish = useUserPreferences.persist?.onFinishHydration;
  if (typeof onFinish !== 'function') {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    const timer = setTimeout(finish, 1500);
    unsubscribe = onFinish(() => finish());
    if (useUserPreferences.getState().hasHydrated || useUserPreferences.persist?.hasHydrated?.()) {
      finish();
    }
  });
};

// Restores the persisted broker session at app startup, revalidating against the broker directory
// without ever destructively wiping valid credentials on OTA reload, offline boot, or URL migration.
export const restoreBrokerSession = (): Promise<BrokerSessionRestoreResult> =>
  enqueueMutation(async () => {
    // Step 1: Read the stored routing manifest from secure storage; preserve storage on transient Keychain/Keystore errors.
    let manifest;
    try {
      manifest = await readActiveBrokerSessionManifest();
    } catch {
      return failClosed('Stored broker session manifest could not be read securely.', { preserveSecureStorage: true });
    }

    // If no manifest is stored, ensure runtime and preferences are cleanly logged out and return `'logged_out'`.
    if (!manifest) {
      await awaitUserPreferencesHydrated();
      // An explicit logout removes this secure manifest. Plain AsyncStorage may
      // still contain an older `isLoggedIn` snapshot, but it cannot resurrect a
      // session without the matching secure authority record.
      beginActiveBrokerSessionTransition();
      if (hasSessionRuntimeBeenTouched || captureActiveBrokerSession()) {
        await teardownBrokerSessionRuntime();
      }
      useUserPreferences.getState().logout();

      // Defer the 11 SecureStore legacy-key deletes until after the first visual frame paints
      // so logged-out cold launches reveal Quotes immediately without Keychain/Keystore XPC stalls.
      scheduleAfterVisualFrame(() => {
        void Promise.allSettled([
          clearAuthSessionTokens(),
          clearLegacySelectedBrokerSession(),
        ]).then((cleanup) => {
          if (cleanup.every(result => result.status === 'fulfilled')) {
            guestSessionReadiness.markSecureAuthorityEmpty();
          }
        });
        void cleanupLegacySessionMetadata();
        void persistSessionPreferences();
      });

      return { status: 'logged_out' };
    }

    // Mark secure storage as containing an authority record so the guest fast-path stays disabled.
    guestSessionReadiness.markSecureAuthorityPresent();

    // Step 2: Read the stored auth credential bundle bound to `manifest.brokerId` and `manifest.accountLogin`.
    let credentials;
    let credentialsRewritten = false;
    try {
      credentials = await getStoredAuthSessionCredentials({
        brokerId: manifest.brokerId,
        accountLogin: manifest.accountLogin,
      });
    } catch {
      return failClosed('Stored broker credentials could not be read securely.', { preserveSecureStorage: true });
    }

    if (!credentials) {
      return failClosed('Stored broker credentials are missing or belong to another identity.');
    }

    // Step 3: Cold-start S-F1 fast-path — cap the splash-gate probe strictly to the single
    // 450 ms startup-cache read. If the bridge is already locked OR we hold a previously
    // directory-validated SecureStore manifest, activate immediately and run any bridge bind
    // polling, `switchTcpBroker`, and directory migration in `reconcileRestoredBrokerSessionInBackground`
    // after the first visual frame paints.
    let deferredDirectoryReconcile = false;
    const isDirectCloudSession = !isLoopbackBrokerApiBase(manifest.apiBase);
    const bridgeAlreadyLockedToBroker = isDirectCloudSession
      ? true
      : await isTcpBridgeOnBroker(manifest.brokerId, '', undefined, {
        timeoutMs: 450,
        caseInsensitive: true,
        useStartupCache: true,
      });

    const hasValidPersistedManifest = Boolean(manifest.brokerId && manifest.apiBase);

    // Helper for bounded local loopback switch on fallback paths so we never hang the splash screen
    // while still awaiting loopback alignment before activating session state.
    const switchTcpBrokerBounded = async (brokerId: string, maxWaitMs = 1500): Promise<void> => {
      if (isDirectCloudSession) return;
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), maxWaitMs) : null;
      try {
        await switchTcpBroker({ broker_id: brokerId }, controller?.signal).catch(() => undefined);
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    };

    if (bridgeAlreadyLockedToBroker || hasValidPersistedManifest) {
      deferredDirectoryReconcile = true;
    } else {
      try {
        const DIRECTORY_RESTORE_RETRY_DELAYS_MS = [80, 250, 800, 1500] as const;
        let matched: {
          row: Awaited<ReturnType<typeof getBrokerDirectoryForBroker>>['selectableServers'][number];
          verified: PublicBrokerContext;
        } | null = null;

        for (let attempt = 0; attempt <= DIRECTORY_RESTORE_RETRY_DELAYS_MS.length; attempt++) {
          let attemptFailed = false;
          try {
            const directory = await getBrokerDirectoryForBroker(manifest.brokerId, {
              skipAdditionalLogos: true,
              forceRefresh: attempt > 0,
            });
            matched = pickRestoreDirectoryMatch(directory.selectableServers, manifest);
            if (matched) {
              break;
            }
          } catch {
            // Transient bridge warm-up or slow-network error.
            attemptFailed = true;
          }

          // When we already have a valid persisted manifest and the first remote directory
          // attempt fails or times out (or the device went offline), immediately activate the
          // restored session and reconcile asynchronously in background so the splash screen
          // never blocks for 15–60s or trips `boot-crash-loop` Safe OTA Recovery.
          if (hasValidPersistedManifest && (attemptFailed || isOfflineSessionNetwork() || attempt === 0)) {
            deferredDirectoryReconcile = true;
            break;
          }

          if (attempt < DIRECTORY_RESTORE_RETRY_DELAYS_MS.length) {
            await new Promise<void>((resolve) => {
              setTimeout(resolve, DIRECTORY_RESTORE_RETRY_DELAYS_MS[attempt]);
            });
          }
        }

        if (matched) {
          // CRITICAL: `await` the local Go TCP bridge switch BEFORE activating the session so
          // `foregroundSessionRecovery`, `bootstrapApp`, and WebSockets never send this broker's
          // JWT or single-use refresh token to a different broker (which causes immediate 401 logout).
          await switchTcpBroker(matched.row).catch(() => undefined);

          const { verified } = matched;
          // Build the canonical manifest using the directory's exact `brokerId` casing,
          // canonical migrated endpoints, and current `configVersion`.
          const nextManifest = createActiveBrokerSessionManifest({
            ...manifest,
            brokerId: verified.brokerId,
            apiBase: verified.apiBase,
            feedWsBase: verified.feedWsBase,
            tradeWsBase: verified.endpoints.tradeWsBase,
            feedStatusUrl: verified.feedStatusUrl,
            servicesDomain: verified.endpoints.servicesDomain,
            configVersion: verified.configVersion,
          });

          // Determine whether credentials or manifest need a canonical migration write.
          const { rewriteCredentials, rewriteManifest } = resolveBrokerSessionRestoreWrites(manifest, credentials, nextManifest);
          credentialsRewritten = rewriteCredentials;
          if (rewriteCredentials || rewriteManifest) {
            const restoredCredentials = credentials;

            // Best-effort migration write: if SecureStore is momentarily busy, keep the
            // already-persisted valid session usable instead of forcing a logout.
            try {
              credentials = await persistBrokerSessionAuthority({
                writeCredentials: () => rewriteCredentials
                  ? replaceAuthSessionCredentials({ ...restoredCredentials, brokerId: verified.brokerId })
                  : Promise.resolve(restoredCredentials),
                writeManifest: () => rewriteManifest ? writeActiveBrokerSessionManifest(nextManifest) : Promise.resolve(nextManifest),
              });
              manifest = nextManifest;
            } catch {
              // Keep existing persisted manifest/credentials intact; migration will retry on next launch.
            }
          } else {
            manifest = nextManifest;
          }
        } else {
          // Offline / slow network / temporary directory warm-up: keep the user logged in using
          // their previously directory-validated SecureStore manifest (pinned to `servicesDomain`),
          // align local bridge with a bounded timeout, and reconcile directory in background.
          deferredDirectoryReconcile = true;
          await switchTcpBrokerBounded(manifest.brokerId);
        }
      } catch {
        // Never wipe a valid SecureStore session on transient directory/network errors during OTA reload.
        deferredDirectoryReconcile = true;
        await switchTcpBrokerBounded(manifest.brokerId);
      }
    }

    // Preferences and saved accounts supply display metadata only. A stale GTA
    // snapshot cannot reject a valid Achiever manifest/credential pair.
    // Step 4: Ensure preferences hydration has finished before reading display metadata and committing login state.
    await awaitUserPreferencesHydrated();
    const profile = resolveRestoredAccountProfile(manifest);
    const transition = beginActiveBrokerSessionTransition();
    if (hasSessionRuntimeBeenTouched || captureActiveBrokerSession()) {
      await teardownBrokerSessionRuntime();
    }
    useUserPreferences.getState().logout();

    // Activate the restored session, bind `feedHealthRuntime`, and populate `useUserPreferences` for the UI.
    try {
      hasSessionRuntimeBeenTouched = true;
      const capture = activateBrokerSession(transition, manifest, {
        accessToken: credentials.accessToken,
        refreshToken: credentials.refreshToken,
        expiresAt: credentials.expiresAt,
      });

      bindCommittedFeedHealthSession(capture);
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

      // Defer legacy metadata cleanup, preference persistence, and fast-path background directory
      // reconciliation until after the first visual frame paints.
      const restoredManifestSnapshot = manifest;
      const restoredCredentialsSnapshot = credentials;
      scheduleAfterVisualFrame(() => { void cleanupLegacySessionMetadata(!credentialsRewritten);
        void persistSessionPreferences();
        if (deferredDirectoryReconcile) {
          void reconcileRestoredBrokerSessionInBackground(
            restoredManifestSnapshot,
            restoredCredentialsSnapshot,
            capture,
            { bridgeAlreadyLocked: bridgeAlreadyLockedToBroker },
          );
        }
      });

      return { status: 'restored', capture };
    } catch {
      return failClosed('Stored broker session failed endpoint validation.');
    }
  });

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
  // Fast synchronous path: close auth modals, bump session epoch, and flip `useUserPreferences` to logged-out UI state immediately.
  dismissAuthFlow();
  beginActiveBrokerSessionTransition();
  useUserPreferences.getState().logout();

  // Queue the asynchronous socket teardown, cache removal, and secure storage erasure.
  return enqueueMutation(async () => {
    // Let the login screen commit its first frame before the teardown
    // competes for the JS thread (bounded so cleanup can never stall).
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
    if (captureActiveBrokerSession()) beginActiveBrokerSessionTransition();

    // Disconnect sockets and clear session-scoped caches.
    await teardownBrokerSessionRuntime();

    // Re-assert logged-out preference state in case an earlier commit had just finished.
    const preferences = useUserPreferences.getState();
    if (preferences.isLoggedIn || preferences.accountDetails) preferences.logout();

    // Erase secure storage tokens/manifest and flush updated preferences.
    await erasePersistedSession();
    await persistSessionPreferences();

    // Cache enumeration is housekeeping, so it must not keep the next login
    // behind logout's serialized credential cleanup.
    scheduleAfterFirstFrame(pruneDisposableSessionStorage);
  });
};

/** Used after refresh/auth integrity failure; never changes to another broker. */
export const invalidateBrokerSession = (
  brokerId: string,
  accountLogin: string,
  sessionEpoch: number,
): Promise<void> =>
  enqueueMutation(async () => {
    // Ignore the invalidation request if the specified `(brokerId, accountLogin, sessionEpoch)` is no longer the active session.
    if (!isActiveBrokerSessionCurrent({ brokerId, accountLogin, sessionEpoch })) {
      return;
    }

    // Dismiss auth flows, advance the epoch, tear down runtime state, log out UI preferences, and erase stored credentials.
    dismissAuthFlow();
    beginActiveBrokerSessionTransition();
    await teardownBrokerSessionRuntime();
    await pruneDisposableSessionStorage();
    useUserPreferences.getState().logout();
    await erasePersistedSession();
    await persistSessionPreferences();
  });

// Returns `true` if `capture` still represents the currently active broker session.
export const isCommittedBrokerSessionCurrent = (
  capture: ActiveBrokerSessionCapture,
): boolean => isActiveBrokerSessionCurrent(
  getActiveBrokerSessionIdentity(capture.session),
);

/** Recomputes fail-closed feed readiness after an atomic credential rotation. */
export const rebindActiveBrokerFeedHealthSession = (
  capture: ActiveBrokerSessionCapture,
): void => {
  if (isCommittedBrokerSessionCurrent(capture)) {
    bindCommittedFeedHealthSession(capture);
  }
};

// Register `invalidateBrokerSession` as `brokerApi`'s automatic session-invalidation handler on unrecoverable 401/auth errors.
brokerApi.setSessionInvalidationHandler((identity) =>
  invalidateBrokerSession(
    identity.brokerId,
    identity.accountLogin,
    identity.sessionEpoch,
  ),
);

// Register synchronous rotated-credential persister and feed-health rebind hook
// so token rotation never awaits dynamic imports on the hot path.
brokerApi.setCredentialReplacerHandler(replaceAuthSessionCredentials);
brokerApi.setFeedHealthRebindHandler(rebindActiveBrokerFeedHealthSession);
