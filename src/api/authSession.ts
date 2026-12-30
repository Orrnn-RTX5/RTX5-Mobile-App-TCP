// ============================================================================
// FILE: src/api/authSession.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Wraps `loginAPI` to normalize the Contract v3 login response into a
//   validated `SignInResult`:
//   - Verifies that `access_token` is present, `account_login` is a valid
//     positive login (throwing `NO_TRADING_ACCOUNT_MESSAGE` when `null`), and
//     `broker_id` matches the selected broker with exact case.
//   - Normalizes token expiry (`expiresAtIso`), initial display name, server
//     label (`resolveLoginServerName`), account environment classification, and
//     investor read-only status (`investor: boolean`).
//
// IN THE UI:
//   - Used by Login, Broker Detail sign-in, and Account Switching flows to
//     validate the server's login response before committing the session.
//   - Surfaces `"No trading account linked to this user"` when a user logs in
//     without a linked MT5 trading account.
//   - Sets `investor: true` for read-only investor passwords so the UI hides
//     Buy/Sell/Close/Modify trading buttons across the app.
// ============================================================================

/**
 * Thin wrapper over loginAPI that normalizes the auth response.
 *
 * Backend contract v3 (2026-09-24) login keys are exactly:
 * access_token, refresh_token, token_type, expires_in, expires_at (epoch s),
 * user_id, username, role, login_type, account_login (number | null),
 * broker_id. There is no feed token, account name, server or account type:
 * - name comes later from GET /account/{login} `name`
 *   ({@link readAccountDisplayName});
 * - server comes from GET /broker/config `server_name`, otherwise the
 *   directory `broker_name` ({@link resolveLoginServerName});
 * - account type comes from GET /account/{login} environment fields or `group`
 *   via the shared resolver; unrecognized groups remain unclassified.
 */

// Import low-level `/auth/login` caller
import { loginAPI } from './auth';

// Import account environment and group resolvers
import {
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironment,
  type AccountEnvironmentSource,
} from '../domain/accountType';

// Import investor read-only session detector
import { isInvestorReadOnlySession } from './investorSession';

// Import positive integer account login validator
import { positiveAccountLogin } from './guestAuthentication';

// Message shown in the UI when a user has no linked trading account (`account_login: null`)
export const NO_TRADING_ACCOUNT_MESSAGE = 'No trading account linked to this user';

// Input parameters for `signInWithCredentials`
export interface SignInRequest {
  // Login ID or username entered in the sign-in form
  username: string;

  // Password entered in the sign-in form
  password: string;

  /** Sent exactly as the directory lists it; broker_id is case-sensitive. */
  brokerId: string;

  /** Directory `broker_name`, used as the server label until /broker/config answers. */
  brokerName?: string;

  // Broker service base URL from the directory
  serverUrl?: string;

  // Optional direct Binary TCP target address (`IP:port`) for local clientcore bridge switches
  tcpAddr?: string;

  // Optional broker logo URL for saved account cards
  logoUrl?: string;

  // Optional AbortSignal to cancel the sign-in request
  signal?: AbortSignal;
}

// Normalized result returned after a successful sign-in
export interface SignInResult {
  // JWT access token
  accessToken: string;

  // Refresh token for cyclic token renewal
  refreshToken: string;

  // ISO-8601 expiration timestamp for the access token
  expiresAtIso: string;

  // Validated numeric trading account login string
  accountLogin: string;

  // Initial account holder display name (enriched post-login from `/account/{login}`)
  accountName: string;

  // Initial server display label (enriched post-login from `/broker/config`)
  serverName: string;

  // Exact case-sensitive broker identifier
  brokerId: string;

  // Broker service base URL
  serverUrl: string;

  // Broker logo URL
  logoUrl: string;

  // Initial account environment classification ('demo' | 'real' | 'contest' | 'unknown')
  accountType: AccountEnvironment;

  // Source of the initial account environment classification
  accountEnvironmentSource: AccountEnvironmentSource;

  // Raw account group if included in the login response
  accountGroup?: string;

  /** `login_type: "investor"`: read-only session, trading is hidden. */
  investor: boolean;
}

// Custom error class thrown when login response validation fails
export class SignInError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignInError';
  }
}

// Trims a string value or returns `''` when not a string
const cleanText = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

/**
 * Reads the trading account login from a login response.
 *
 * `account_login` is a JSON number that the backend sends as `null` when the
 * user has no trading account; that case must stop the login. Older shapes
 * without the key keep their nested fallbacks.
 */
export function readLoginAccountLogin(response: unknown, _typedLogin?: string): string {
  // Narrow response to a plain object record
  const root = response && typeof response === 'object' && !Array.isArray(response)
    ? response as Record<string, any>
    : {};

  // Explicitly reject `account_login: null` or `""` with NO_TRADING_ACCOUNT_MESSAGE
  if (
    Object.prototype.hasOwnProperty.call(root, 'account_login') &&
    (root.account_login === null || root.account_login === '')
  ) {
    throw new SignInError(NO_TRADING_ACCOUNT_MESSAGE);
  }

  // Read `account_login` from top-level or legacy nested fields
  const raw =
    root.account_login ??
    root.accountLogin ??
    root.user?.account_login;

  // Validate that the login is a positive integer string
  const value = positiveAccountLogin(raw);
  if (!value) {
    throw new SignInError(NO_TRADING_ACCOUNT_MESSAGE);
  }

  return value;
}

/** broker_id in the response must equal the selected broker (case-sensitive). */
export function isSameBrokerId(a: unknown, b: unknown): boolean {
  const left = typeof a === 'string' || typeof a === 'number' ? String(a).trim() : '';
  const right = typeof b === 'string' || typeof b === 'number' ? String(b).trim() : '';
  return Boolean(left) && left === right;
}

/** Server label: /broker/config `server_name`, else directory `broker_name`, else broker id. */
export function resolveLoginServerName(input: {
  brokerConfigServerName?: unknown;
  directoryBrokerName?: unknown;
  brokerId?: unknown;
}): string {
  return cleanText(input.brokerConfigServerName)
    || cleanText(input.directoryBrokerName)
    || cleanText(input.brokerId);
}

/**
 * `name` from GET /account/{login}. Returns '' when the payload is missing,
 * malformed or belongs to another login, so callers keep their fallback.
 */
export function readAccountDisplayName(accountDetail: unknown, expectedLogin?: string | number): string {
  const record = accountDetail && typeof accountDetail === 'object' && !Array.isArray(accountDetail)
    ? accountDetail as Record<string, unknown>
    : null;

  if (!record) return '';

  // Guard against using a display name from a different account login
  if (expectedLogin !== undefined && expectedLogin !== null && record.login !== undefined) {
    const loginValue = record.login;
    if (
      (typeof loginValue !== 'number' && typeof loginValue !== 'string') ||
      String(loginValue).trim() !== String(expectedLogin).trim()
    ) {
      return '';
    }
  }

  return cleanText(record.name);
}

// Converts `expires_at` (epoch seconds/ms or ISO string) or `expires_in` (seconds) into an ISO-8601 string
export function resolveLoginExpiresAtIso(response: Record<string, any>): string {
  if (typeof response.expires_at === 'number' && response.expires_at > 0) {
    // Contract v3: epoch seconds. Millisecond values are tolerated.
    const ms = response.expires_at > 1e12 ? response.expires_at : response.expires_at * 1000;
    return new Date(ms).toISOString();
  }

  if (typeof response.expires_at === 'string' && Number.isFinite(Date.parse(response.expires_at))) return new Date(response.expires_at).toISOString();
  const expiresInSec = Number(response.expires_in);

  return expiresInSec > 0 ? new Date(Date.now() + expiresInSec * 1000).toISOString() : '';
}

// Authenticates the user via `loginAPI` and normalizes the response into a `SignInResult`
export async function signInWithCredentials({
  username,
  password,
  brokerId,
  brokerName,
  serverUrl,
  tcpAddr,
  logoUrl,
  signal,
}: SignInRequest): Promise<SignInResult> {
  // Send numeric usernames as `login` and alphanumeric usernames as `username`
  const response: any = await loginAPI({
    ...(/^\d+$/.test(username.trim()) ? { login: username.trim() } : { username }),
    password,

    // Exactly as the directory lists it (e.g. "Orrnn", "trivanta-markets").
    broker_id: brokerId,
  }, { serverUrl, tcpAddr, signal });

  // Extract access and refresh tokens
  const accessToken = response?.access_token ?? response?.token;
  const refreshToken = response?.refresh_token ?? response?.refreshToken ?? '';
  if (!accessToken) {
    throw new SignInError('Login server did not return an access token.');
  }

  // Extract and validate `account_login`
  const accountLogin = readLoginAccountLogin(response, username);

  // Verify that the returned `broker_id` matches the requested `brokerId` with exact case
  const canonicalBrokerId = response.broker_id ?? response.brokerId;
  if (!isSameBrokerId(canonicalBrokerId, brokerId)) {
    throw new SignInError('Login response did not match the selected broker.');
  }

  // Resolve initial account display name (falls back to `username` or `'Trader'` until `/account/{login}` loads)
  const accountName =
    cleanText(response.account_name) ||
    cleanText(response.accountName) ||
    cleanText(response.name) ||
    cleanText(response.username) ||
    'Trader';

  // Resolve initial server name label
  const serverName = resolveLoginServerName({
    brokerConfigServerName: response.server ?? response.broker_server,
    directoryBrokerName: brokerName,
  });

  // Resolve any account environment evidence present in the login payload
  const accountEnvironmentEvidence = resolveAccountEnvironment(response, true);

  // Read raw group string if present
  const accountGroup = readRawAccountGroup(response);

  // Return the normalized SignInResult
  return {
    accessToken,
    refreshToken,
    expiresAtIso: resolveLoginExpiresAtIso(response),
    accountLogin,
    accountName,
    serverName,

    // The selected directory id keeps its exact case for later requests.
    brokerId,
    serverUrl: serverUrl ?? '',
    logoUrl: logoUrl ?? '',
    accountType: accountEnvironmentEvidence.accountType,
    accountEnvironmentSource: accountEnvironmentEvidence.source,
    ...(accountGroup ? { accountGroup } : {}),
    investor: isInvestorReadOnlySession(response),
  };
}
