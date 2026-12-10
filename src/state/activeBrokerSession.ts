// ============================================================================
// FILE: src/state/activeBrokerSession.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Single process-wide authority for the currently authenticated broker
//   session, its validated endpoint set (`apiBase`, `feedWsBase`, `tradeWsBase`,
//   `feedStatusUrl`, `servicesDomain`), its in-memory auth tokens, and its
//   monotonic epoch / credential-generation stamps:
//     1. `beginActiveBrokerSessionTransition()` increments `currentEpoch`,
//        immediately clears `activeCapture` to `null`, and broadcasts a
//        `'transition'` event so all in-flight queries, sockets, and caches for
//        the prior account/broker are invalidated before the next login commits.
//     2. `activateBrokerSession(transition, input, credentials)` validates the
//        broker/login identity and endpoint provenance via
//        `revalidateBrokerSessionEndpointSet`, generates a cold-start-unique
//        `cacheNamespace`, freezes the session + credentials, increments
//        `credentialGeneration`, and broadcasts `'activated'`.
//     3. `updateActiveBrokerSessionCredentials(identity, credentials, sessionUpdate)`
//        atomically rotates tokens (and optional `investor` read-only status)
//        for the matching active session, bumps `credentialGeneration`, and
//        broadcasts `'credentials_updated'` so open trade sockets reconnect
//        with the new token.
//     4. Provides `ActiveBrokerSessionIdentity`, `ActiveBrokerSessionProvenance`,
//        and `ActiveBrokerSessionOwnerStamp` snapshots and validators so async
//        REST responses, WebSocket callbacks, and disk cache writes can verify
//        they still belong to the current session and token generation.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Session epoch: a counter (1, 2, 3...) that increases on every login, logout,
//   or account switch so late responses from an old account get thrown away.
// - Provenance / Owner stamp: a frozen snapshot of broker, login, epoch, and
//   token version used to prove a finished request still belongs to this user.
// - Cache namespace: a unique key per broker + account that isolates caches.
// - Monotonic: a number that only ever increases and never goes backward.
// ============================================================================

// Endpoint-set validator that ensures all REST/WS URLs belong to the approved broker `servicesDomain`.
import {
  revalidateBrokerSessionEndpointSet,
} from '../api/brokerRouting';

// Telemetry helpers for host fingerprinting and session lifecycle diagnostics.
import {
  fingerprintMarketDataHost,
  recordMarketDataEvent,
} from '../market/marketDataTelemetry';

// Immutable descriptor of the currently active authenticated broker session.
export type ActiveBrokerSession = Readonly<{
  // Identifier of the connected broker (e.g. `'orrnn'`, `'trivanta-markets'`).
  brokerId: string;

  // Numeric MT5 account login ID stored as a normalized string.
  accountLogin: string;

  // Validated HTTPS/HTTP REST API v2 base URL for this broker.
  apiBase: string;

  // Validated WSS/WS quote feed base URL for this broker.
  feedWsBase: string;

  // Optional validated WSS/WS trade/account realtime stream URL (`/ws/v2`).
  tradeWsBase?: string;

  // Validated HTTPS/HTTP quote feed health status URL.
  feedStatusUrl: string;

  // Canonical lowercased services domain that pins all broker endpoints.
  servicesDomain: string;

  /**
   * Investor (read-only) login: login `login_type: "investor"` or refresh
   * `investor: true`. UX only; the server still enforces 403 INVESTOR_READ_ONLY.
   */
  investor: boolean;

  // Unique session-scoped cache namespace (`<brokerId>:<accountLogin>:<nonce>:<epoch>`).
  cacheNamespace: string;

  // Monotonically increasing process-local transition counter.
  sessionEpoch: number;

  // Directory configuration version tag for endpoint provenance.
  configVersion: string;
}>;

// Immutable triple of in-memory authentication tokens for the active session.
export type ActiveBrokerCredentials = Readonly<{
  // Bearer JWT access token sent on authenticated REST and trade WS requests.
  accessToken: string;

  // Long-lived refresh token used to rotate `accessToken` when expired.
  refreshToken: string;

  // Expiration timestamp string for `accessToken`.
  expiresAt: string;
}>;

// Lightweight session identity tuple used to guard async callbacks across account/broker switches.
export type ActiveBrokerSessionIdentity = Readonly<{
  // Active broker identifier.
  brokerId: string;

  // Active account login string.
  accountLogin: string;

  // Epoch number when the session was activated.
  sessionEpoch: number;
}>;

// Provenance stamp binding a request/cache operation to both the session identity and token generation.
export type ActiveBrokerSessionProvenance = Readonly<{
  // Core `{ brokerId, accountLogin, sessionEpoch }` identity.
  identity: ActiveBrokerSessionIdentity;

  // Validated REST API base URL.
  apiBase: string;

  // Unique cache namespace for this session activation.
  cacheNamespace: string;

  // Monotonic counter incremented on every activation and token refresh.
  credentialGeneration: number;

  // Random/unique nonce rotated on every activation and token refresh.
  credentialIdentity: string;
}>;

/**
 * Strong owner stamp for mutations and sockets whose callbacks must also be
 * invalidated by an in-place credential rotation.
 */
export type ActiveBrokerSessionOwnerStamp = Readonly<{
  // Active broker identifier.
  brokerId: string;

  // Active account login string.
  accountLogin: string;

  // Validated REST API base URL.
  apiBase: string;

  // Unique cache namespace for this session activation.
  cacheNamespace: string;

  // Epoch number when the session was activated.
  sessionEpoch: number;

  // Monotonic counter incremented on every activation and token refresh.
  credentialGeneration: number;

  // Random/unique nonce rotated on every activation and token refresh.
  credentialIdentity: string;
}>;

// Combined immutable snapshot of both the active session metadata and its credentials.
export type ActiveBrokerSessionCapture = Readonly<{
  // Validated session routing and identity metadata.
  session: ActiveBrokerSession;

  // In-memory bearer and refresh tokens.
  credentials: ActiveBrokerCredentials;
}>;

// Token returned by `beginActiveBrokerSessionTransition` that authorizes a single `activateBrokerSession` call.
export type ActiveBrokerSessionTransition = Readonly<{
  // Target epoch reserved by this transition.
  sessionEpoch: number;
}>;

// Raw input accepted by `activateBrokerSession` before normalization and endpoint revalidation.
export type ActivateBrokerSessionInput = Readonly<{
  // Broker identifier string.
  brokerId: string;

  // Account login ID (string or safe positive integer).
  accountLogin: string | number;

  // Candidate REST API base URL.
  apiBase: string;

  // Candidate WebSocket quote feed URL.
  feedWsBase: string;

  // Optional candidate WebSocket trade stream URL.
  tradeWsBase?: string | null;

  // Candidate HTTPS quote feed health status URL.
  feedStatusUrl: string;

  // Approved services domain from the broker directory.
  servicesDomain: string;

  /** Investor (read-only) session. Missing means false. */
  investor?: boolean | null;

  // Configuration version tag from the broker directory.
  configVersion: string | number;
}>;

// Payload emitted to subscribers whenever a session transitions, activates, or rotates credentials.
export type ActiveBrokerSessionEvent = Readonly<{
  // Lifecycle event kind.
  type: 'transition' | 'activated' | 'credentials_updated';

  // Current session epoch at the time of the event.
  sessionEpoch: number;

  // Session that was active immediately before this event (or `null`).
  previousSession: ActiveBrokerSession | null;

  // Session that is active immediately after this event (or `null` during `'transition'`).
  activeSession: ActiveBrokerSession | null;
}>;

// Callback signature for `subscribeActiveBrokerSession` listeners.
type ActiveBrokerSessionListener = (event: ActiveBrokerSessionEvent) => void;

// Process-local monotonic counter tracking every session transition.
let currentEpoch = 0;

// Currently committed `{ session, credentials }` capture, or `null` when logged out / transitioning.
let activeCapture: ActiveBrokerSessionCapture | null = null;

// Registered lifecycle subscribers.
const listeners = new Set<ActiveBrokerSessionListener>();

// Fallback sequence counter used when `crypto.randomUUID` is unavailable.
let cacheNamespaceNonceSequence = 0;

// Monotonic counter incremented on every session activation and credential rotation.
let credentialGeneration = 0;

// Unique nonce string rotated on every session activation and credential rotation.
let credentialIdentity = '';

// Cached frozen owner stamp invalidated on any session transition, activation, or credential rotation.
let cachedOwnerStamp: ActiveBrokerSessionOwnerStamp | null = null;

/**
 * Epochs intentionally remain small process-local counters for ordering, but
 * disk-backed caches also need a process/activation-unique component. Without
 * it, the first login after every cold start reused `broker:account:1` and
 * could hydrate positions/candles written by an earlier authenticated session.
 */
const createCacheNamespaceNonce = (): string => {
  // Advance the fallback sequence counter on every nonce request.
  cacheNamespaceNonceSequence += 1;

  // Prefer the standard Web Crypto `randomUUID()` generator when available in the runtime.
  const runtimeCrypto = globalThis.crypto as { randomUUID?: () => string } | undefined;
  if (typeof runtimeCrypto?.randomUUID === 'function') {
    try {
      return runtimeCrypto.randomUUID();
    } catch {
      // Fall through to the dependency-free React Native-safe nonce below.
    }
  }

  // Fallback nonce combining base-36 timestamp, monotonic sequence, and random suffix.
  return [
    Date.now().toString(36),
    cacheNamespaceNonceSequence.toString(36),
    Math.random().toString(36).slice(2, 14),
  ].join('-');
};

// Coerces a string or number to a trimmed string; returns `''` for nullish or non-primitive values.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Trims and normalizes a raw broker identifier value.
const normalizeBrokerId = (value: unknown): string => cleanString(value);

// Validates and freezes an `ActiveBrokerCredentials` object, stripping any unknown properties.
const normalizeCredentials = (
  credentials: ActiveBrokerCredentials,
): ActiveBrokerCredentials => {
  // Require a non-empty access token.
  const accessToken = cleanString(credentials.accessToken);
  if (!accessToken) {
    throw new Error('Active broker credentials require an access token.');
  }

  // Only the three known fields are kept; unknown legacy fields are dropped.
  return Object.freeze({
    accessToken,
    refreshToken: cleanString(credentials.refreshToken),
    expiresAt: cleanString(credentials.expiresAt),
  });
};

// Returns `true` if `session` has the exact same `sessionEpoch`, `brokerId`, and `accountLogin` as `identity`.
const identityMatches = (
  session: ActiveBrokerSession,
  identity: ActiveBrokerSessionIdentity,
): boolean =>
  session.sessionEpoch === identity.sessionEpoch &&
  session.brokerId === normalizeBrokerId(identity.brokerId) &&
  session.accountLogin === cleanString(identity.accountLogin);

// Broadcasts `event` to a snapshot copy of all registered `listeners`.
const emit = (event: ActiveBrokerSessionEvent): void => {
  for (const listener of [...listeners]) {
    listener(event);
  }
};

// Invalidates any active session, advances `currentEpoch`, and returns a transition token for the next activation.
export function beginActiveBrokerSessionTransition(): ActiveBrokerSessionTransition {
  // Capture the outgoing session (if any) for the transition event payload.
  const previousSession = activeCapture?.session ?? null;

  // Increment the process-wide epoch counter and clear the active capture.
  currentEpoch += 1;
  activeCapture = null;
  cachedOwnerStamp = null;

  // Freeze the transition token bound to `currentEpoch`.
  const transition = Object.freeze({ sessionEpoch: currentEpoch });

  // Record telemetry for the epoch transition.
  recordMarketDataEvent('session_epoch_changed', {
    phase: 'transition',
    sessionEpoch: currentEpoch,
    hadPreviousSession: Boolean(previousSession),
  });

  // Notify all subscribers (such as positions cache, candle cache, and sockets) of the transition.
  emit(Object.freeze({
    type: 'transition',
    sessionEpoch: currentEpoch,
    previousSession,
    activeSession: null,
  }));

  return transition;
}

/** Current transition generation, including the logged-out state. */
export function getActiveBrokerSessionEpoch(): number {
  return currentEpoch;
}

// Validates and commits a new active broker session for `transition`, returning the frozen capture.
export function activateBrokerSession(
  transition: ActiveBrokerSessionTransition,
  input: ActivateBrokerSessionInput,
  credentials: ActiveBrokerCredentials,
): ActiveBrokerSessionCapture {
  // Reject if another transition has started since `transition` was created or if `transition` was already committed.
  if (transition.sessionEpoch !== currentEpoch || activeCapture) {
    throw new Error('Active broker transition is stale or already committed.');
  }

  // Normalize required string fields from `input`.
  const brokerId = normalizeBrokerId(input.brokerId);
  const accountLogin = cleanString(input.accountLogin);
  const configVersion = cleanString(input.configVersion);
  const servicesDomain = cleanString(input.servicesDomain);

  // Require a non-empty `brokerId` and a positive safe-integer `accountLogin`.
  if (!brokerId || !/^\d+$/.test(accountLogin) || !/[1-9]/.test(accountLogin) || typeof input.accountLogin === 'number' && !Number.isSafeInteger(input.accountLogin)) {
    throw new Error('Active broker session requires brokerId and accountLogin.');
  }

  // Require both `configVersion` and `servicesDomain` for endpoint provenance verification.
  if (!configVersion || !servicesDomain) {
    throw new Error('Active broker session requires versioned endpoint provenance.');
  }

  // Revalidate every endpoint URL (`apiBase`, `feedWsBase`, `tradeWsBase`, `feedStatusUrl`) against `servicesDomain`.
  const resolution = revalidateBrokerSessionEndpointSet({
    brokerId,
    apiBase: input.apiBase,
    feedWsBase: input.feedWsBase,
    tradeWsBase: input.tradeWsBase,
    feedStatusUrl: input.feedStatusUrl,
    servicesDomain,
    configVersion,
  });

  // Fail closed if any endpoint URL is malformed, uses an insecure scheme, or points outside `servicesDomain`.
  if (!resolution.ok) {
    throw new Error(`Active broker session endpoint validation failed: ${resolution.message}`);
  }

  const endpoints = resolution.endpoints;

  // `activeCapture` is already `null` after `beginActiveBrokerSessionTransition`.
  const previousSession = null;

  // Generate a process/activation-unique nonce so cold-start epochs never collide on disk.
  const cacheNamespaceNonce = createCacheNamespaceNonce();

  // Construct and freeze the canonical `ActiveBrokerSession` record.
  const session = Object.freeze({
    brokerId,
    accountLogin,
    apiBase: endpoints.apiBase,
    feedWsBase: endpoints.feedWsBase,
    ...(endpoints.tradeWsBase ? { tradeWsBase: endpoints.tradeWsBase } : {}),
    feedStatusUrl: endpoints.feedStatusUrl,
    servicesDomain: endpoints.servicesDomain,
    investor: input.investor === true,
    cacheNamespace: `${brokerId}:${accountLogin}:${cacheNamespaceNonce}:${currentEpoch}`,
    sessionEpoch: currentEpoch,
    configVersion: endpoints.configVersion,
  });

  // Commit the frozen session + normalized credentials capture.
  activeCapture = Object.freeze({
    session,
    credentials: normalizeCredentials(credentials),
  });

  // Advance the credential generation and rotate the credential identity nonce.
  credentialGeneration += 1;
  credentialIdentity = createCacheNamespaceNonce();
  cachedOwnerStamp = null;

  // Record activation telemetry with anonymized host fingerprints.
  recordMarketDataEvent('session_epoch_changed', {
    phase: 'activated',
    sessionEpoch: currentEpoch,
    brokerId,
    hostFingerprints: {
      api: fingerprintMarketDataHost(session.apiBase),
      feed: fingerprintMarketDataHost(session.feedWsBase),
      status: fingerprintMarketDataHost(session.feedStatusUrl),
      ...(session.tradeWsBase
        ? { trade: fingerprintMarketDataHost(session.tradeWsBase) }
        : {}),
    },
  });

  // Broadcast the `'activated'` event to all listeners.
  emit(Object.freeze({
    type: 'activated',
    sessionEpoch: currentEpoch,
    previousSession,
    activeSession: session,
  }));

  return activeCapture;
}

// Alias for `activateBrokerSession`.
export const activateActiveBrokerSession = activateBrokerSession;

// Returns the currently committed `{ session, credentials }` capture, or `null` if logged out.
export function captureActiveBrokerSession(): ActiveBrokerSessionCapture | null {
  return activeCapture;
}

// Returns the currently committed `ActiveBrokerSession`, or `null` if logged out.
export function getActiveBrokerSession(): ActiveBrokerSession | null {
  return activeCapture?.session ?? null;
}

// Extracts a frozen `{ brokerId, accountLogin, sessionEpoch }` identity from `session`.
export function getActiveBrokerSessionIdentity(
  session: ActiveBrokerSession,
): ActiveBrokerSessionIdentity {
  return Object.freeze({
    brokerId: session.brokerId,
    accountLogin: session.accountLogin,
    sessionEpoch: session.sessionEpoch,
  });
}

// Builds a frozen `ActiveBrokerSessionProvenance` for `session`, binding it to the current credential generation if still owned.
export function getActiveBrokerSessionProvenance(
  session: ActiveBrokerSession,
): ActiveBrokerSessionProvenance {
  // Capture the current owner stamp to verify whether `session` is still the active owner.
  const owner = captureActiveBrokerSessionOwnerStamp();
  const belongsToCurrentOwner = Boolean(
    owner &&
    owner.brokerId === session.brokerId &&
    owner.accountLogin === session.accountLogin &&
    owner.apiBase === session.apiBase &&
    owner.cacheNamespace === session.cacheNamespace &&
    owner.sessionEpoch === session.sessionEpoch,
  );

  // If `session` is no longer the active owner, stamp invalid sentinel values (`-1` and `''`).
  return Object.freeze({
    identity: getActiveBrokerSessionIdentity(session),
    apiBase: session.apiBase,
    cacheNamespace: session.cacheNamespace,
    credentialGeneration: belongsToCurrentOwner
      ? owner!.credentialGeneration
      : -1,
    credentialIdentity: belongsToCurrentOwner
      ? owner!.credentialIdentity
      : '',
  });
}

// Captures the provenance of the currently active session, or returns `null` if logged out.
export function captureActiveBrokerSessionProvenance(): ActiveBrokerSessionProvenance | null {
  return activeCapture
    ? getActiveBrokerSessionProvenance(activeCapture.session)
    : null;
}

// Captures a strong owner stamp including session endpoints, namespace, epoch, and credential generation.
export function captureActiveBrokerSessionOwnerStamp(): ActiveBrokerSessionOwnerStamp | null {
  // Fail closed with `null` when no session is active or credentials have not been initialized.
  if (!activeCapture || !credentialIdentity || credentialGeneration <= 0) {
    return null;
  }

  if (cachedOwnerStamp) {
    return cachedOwnerStamp;
  }

  cachedOwnerStamp = Object.freeze({
    brokerId: activeCapture.session.brokerId,
    accountLogin: activeCapture.session.accountLogin,
    apiBase: activeCapture.session.apiBase,
    cacheNamespace: activeCapture.session.cacheNamespace,
    sessionEpoch: activeCapture.session.sessionEpoch,
    credentialGeneration,
    credentialIdentity,
  });

  return cachedOwnerStamp;
}

// Returns `true` only if `owner` matches the active session AND the exact current credential generation/nonce.
export function isActiveBrokerSessionOwnerStampCurrent(
  owner: ActiveBrokerSessionOwnerStamp,
): boolean {
  return Boolean(
    activeCapture &&
    owner.brokerId === activeCapture.session.brokerId &&
    owner.accountLogin === activeCapture.session.accountLogin &&
    owner.apiBase === activeCapture.session.apiBase &&
    owner.cacheNamespace === activeCapture.session.cacheNamespace &&
    owner.sessionEpoch === activeCapture.session.sessionEpoch &&
    owner.credentialGeneration === credentialGeneration &&
    owner.credentialIdentity === credentialIdentity,
  );
}

// Returns `true` only if `provenance` matches the active session, namespace, AND current credential generation/nonce.
export function isActiveBrokerSessionProvenanceCurrent(
  provenance: ActiveBrokerSessionProvenance,
): boolean {
  return Boolean(
    activeCapture &&
    activeCapture.session.apiBase === provenance.apiBase &&
    activeCapture.session.cacheNamespace === provenance.cacheNamespace &&
    identityMatches(activeCapture.session, provenance.identity) &&
    provenance.credentialGeneration === credentialGeneration &&
    provenance.credentialIdentity === credentialIdentity,
  );
}

// Returns `true` if `identity` (`{ brokerId, accountLogin, sessionEpoch }`) matches the currently active session.
export function isActiveBrokerSessionCurrent(
  identity: ActiveBrokerSessionIdentity,
): boolean {
  return Boolean(activeCapture && identityMatches(activeCapture.session, identity));
}

/**
 * Atomically rotates the credentials of the current session.
 *
 * Token-rotation signal: every successful call bumps the owner stamp's
 * `credentialGeneration` and emits a `credentials_updated` event through
 * {@link subscribeActiveBrokerSession}. The trade socket (`/ws/v2?token=`)
 * must close and reopen on that event because the server never re-checks the
 * token of an open socket.
 */
export function updateActiveBrokerSessionCredentials(
  identity: ActiveBrokerSessionIdentity,
  credentials: ActiveBrokerCredentials,

  /**
   * Refresh `investor` verdict. Only the in-memory session flag changes; the
   * cache namespace, epoch and endpoints stay the same.
   */
  sessionUpdate?: Readonly<{ investor?: boolean }>,
): boolean {
  // Reject stale credential updates if the session has transitioned or does not match `identity`.
  if (!activeCapture || !identityMatches(activeCapture.session, identity)) {
    return false;
  }

  const previousSession = activeCapture.session;
  const nextInvestor = sessionUpdate?.investor;

  // Clone and freeze `session` only if the `investor` read-only flag changed during refresh.
  const nextSession: ActiveBrokerSession =
    typeof nextInvestor === 'boolean' && nextInvestor !== previousSession.investor
      ? Object.freeze({ ...previousSession, investor: nextInvestor })
      : previousSession;

  // Commit the rotated credentials while keeping the same epoch and cache namespace.
  activeCapture = Object.freeze({
    session: nextSession,
    credentials: normalizeCredentials(credentials),
  });

  // Bump `credentialGeneration` and rotate `credentialIdentity` so token-bound sockets/callbacks know tokens rotated.
  credentialGeneration += 1;
  credentialIdentity = createCacheNamespaceNonce();
  cachedOwnerStamp = null;

  // Record telemetry for the committed token refresh.
  recordMarketDataEvent('refresh_outcome', {
    outcome: 'credentials_committed',
    sessionEpoch: currentEpoch,
  });

  // Broadcast `'credentials_updated'` to subscribers.
  emit(Object.freeze({
    type: 'credentials_updated',
    sessionEpoch: currentEpoch,
    previousSession,
    activeSession: nextSession,
  }));

  return true;
}

// Subscribes `listener` to session lifecycle events and returns an unsubscribe cleanup function.
export function subscribeActiveBrokerSession(
  listener: ActiveBrokerSessionListener,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Clears the active broker session by starting a new transition epoch.
export function clearActiveBrokerSession(): ActiveBrokerSessionTransition {
  return beginActiveBrokerSessionTransition();
}

// Resets all module-level session state and listeners back to initial cold-start values (for unit tests only).
export function __resetActiveBrokerSessionForTests(): void {
  activeCapture = null;
  currentEpoch = 0;
  credentialGeneration = 0;
  credentialIdentity = '';
  cachedOwnerStamp = null;
  listeners.clear();
}
