// ============================================================================
// FILE: src/api/auth.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Handles authentication HTTP requests against the V2 Broker Auth API:
//   - `loginAPI`: Authenticates a trader (`POST {serverUrl}/api/v2/auth/login`)
//     after ensuring the local TCP bridge is pointed at the target broker.
//     Enforces an 8-second timeout, distinguishes user-initiated cancellation
//     (`LoginRequestAbortedError`) from network timeouts, and records telemetry.
//   - `registerAPI`: Creates a new trading account (`POST /auth/register`).
//   - `changePasswordAPI`: Changes the current user's password
//     (`POST /auth/change-password`) using the authenticated `apiClient`.
//   - `extractBackendErrorMessage`, `extractBackendErrorCode`, and
//     `createBackendAuthError`: Parse Contract v3 gateway error envelopes into
//     structured errors with `statusCode` and `code`.
//
// IN THE UI:
//   - Powers the Login screen (`app/login.tsx`), Broker Detail sign-in screen
//     (`src/features/settings/BrokerDetailScreen.tsx`), and saved-account
//     switching in `AccountsScreen.tsx`.
//   - Powers the Demo/Live Registration flow (`app/register.tsx`).
//   - Powers the Change Password modal/screen in Settings (`changePasswordAPI`).
//   - Supplies user-readable error messages and status codes displayed in the
//     login/password form error banners.
// ============================================================================

// Import authenticated API client and default base URL
import { apiClient, API_BASE_URL } from './apiClient';

// Import broker URL builders and validation helpers
import {
  buildBrokerApiBaseUrl,
  getBrokerBackendDomainUnavailableMessage,
  isBrokerServiceBaseUrl,
} from './brokerRouting';

// Import latency-instrumented fetch wrapper
import { timedFetch } from '../utils/apiLatency';

// Import lossless numeric login body serializer and validator
import { loginRequestBody, positiveAccountLogin } from './guestAuthentication';

// Import local TCP bridge broker switcher so the bridge targets the broker before login
import { switchTcpBroker } from './broker';

// Import telemetry helpers to record login/register outcomes without leaking host secrets
import {
  fingerprintMarketDataHost,
  recordMarketDataEvent,
} from '../market/marketDataTelemetry';

// Maximum time (20 seconds) allowed for a login HTTP request before aborting on slow 2G/3G links
const AUTH_LOGIN_TIMEOUT_MS = 20000;

// Separate bounded budget for local TCP bridge switching before the login HTTP timeout starts
const AUTH_BRIDGE_SWITCH_TIMEOUT_MS = 8000;

// Checks whether an unknown error was caused by an AbortController abort or timedFetch timeout
const isAbortError = (error: unknown) =>
  error instanceof Error && (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    error.message.toLowerCase().includes('aborted')
  );

/**
 * Gateway errors are `{"error":"<CODE>","message":"<text>"}` (contract v3).
 * The message is what the user sees; older `detail` / nested shapes remain
 * accepted. A bare `error` string is used only when no message exists.
 */
export const extractBackendErrorMessage = (payload: any, fallback: string): string => {
  // Ordered list of fields where the server may place a human-readable message
  const candidates = [
    payload?.message,
    payload?.detail,
    payload?.error?.message,
    payload?.error?.detail,
    payload?.error,
  ];

  // Return the first non-empty trimmed string found
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  // Fall back to the caller-supplied default message when no string was found
  return fallback;
};

/** Machine code of a gateway error body (`error`, or legacy `code`), if any. */
export const extractBackendErrorCode = (payload: any): string | undefined => {
  // Accept UPPER_SNAKE_CASE codes, lowercase rtxwire snake_case codes (`invalid_totp`,
  // `not_found`, `bad_request`), and numeric retcodes (`"10029"` / `10029`).
  for (const candidate of [payload?.error, payload?.code, payload?.error?.code]) {
    if (typeof candidate === 'number' && Number.isSafeInteger(candidate) && candidate >= 0) {
      return String(candidate);
    }
    if (typeof candidate === 'string') {
      const trimmed = candidate.trim();
      if (/^(?:[A-Z0-9][A-Z0-9_]*|[a-z0-9][a-z0-9_]*|\d+)$/.test(trimmed)) {
        return trimmed;
      }
    }
  }

  return undefined;
};

// Error type thrown when an authentication endpoint returns a non-2xx HTTP response
export type BackendAuthError = Error & {
  /** HTTP status of the rejected auth request. */
  statusCode?: number;

  /** Gateway error code, e.g. INVALID_BROKER, UNAUTHORIZED, RATE_LIMITED. */
  code?: string;

  /** True when the backend explicitly flagged an OTP / 2FA challenge on login. */
  otpRequired?: boolean;
};

const hasExplicitOtpChallengeFlag = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  return (
    record.otp_required === true ||
    record.two_factor_required === true ||
    record.mfa_required === true ||
    record.requires_2fa === true ||
    record.totp_required === true
  );
};

const OTP_CHALLENGE_PATTERN =
  /\b(?:otp|totp|2fa|two[-_ ]?factor|mfa)(?:[-_ ]?(?:required|challenge|invalid|code|replayed))?\b/i;

/** Reports whether a login HTTP 200 payload represents a pending 2FA/OTP challenge without issued tokens. */
export const isLoginOtpRequiredResponse = (payload: unknown): boolean => {
  if (!payload || typeof payload !== 'object') return false;
  const record = payload as Record<string, unknown>;
  const hasToken =
    (typeof record.access_token === 'string' && record.access_token.trim().length > 0) ||
    (typeof record.token === 'string' && record.token.trim().length > 0);
  if (hasToken) return false;
  return hasExplicitOtpChallengeFlag(record);
};

/** Reports whether a thrown auth error indicates the login requires or rejected a 2FA/TOTP OTP code. */
export const isLoginOtpChallengeError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { otpRequired?: unknown; code?: unknown; message?: unknown };
  if (candidate.otpRequired === true) return true;
  const text = [
    typeof candidate.code === 'string' ? candidate.code : '',
    typeof candidate.message === 'string' ? candidate.message : '',
  ].join(' ');
  return OTP_CHALLENGE_PATTERN.test(text);
};

// Builds a `BackendAuthError` with `message`, `statusCode`, and optional machine `code`
export const createBackendAuthError = (
  payload: unknown,
  status: number,
  fallback: string,
): BackendAuthError => {
  const error = new Error(extractBackendErrorMessage(payload, fallback)) as BackendAuthError;
  error.statusCode = status;
  const code = extractBackendErrorCode(payload);
  if (code) error.code = code;
  if (hasExplicitOtpChallengeFlag(payload) || (code && OTP_CHALLENGE_PATTERN.test(code))) {
    error.otpRequired = true;
  }

  return error;
};

// ═══════════════════════════════════════════════════════════════════════════════
// V2 Auth API — https://backend.orrnn.com/api/v2/auth
//
// Endpoints integrated:
//   POST   /auth/login           — Authenticate and receive JWT tokens
//   POST   /auth/register        — Create a new trading account
//   POST   /auth/refresh         — Exchange refresh token for new token pair (handled in apiClient.ts)
//   POST   /auth/change-password — Change current user's password (requires Bearer)
//
// Token lifecycle (cyclic — no forced logout):
//   access_token expires after 24 hours.
//   refresh_token → POST /auth/refresh → returns NEW access_token + NEW refresh_token.
//   The cycle repeats perpetually, so the refresh token never truly expires.
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Request Types ──────────────────────────────────────────────────────────────

/** POST /auth/login — request body */
type LoginRequestBase = {
  // Trader's master or investor password
  password: string;

  // Exact case-sensitive broker identifier from the broker directory
  broker_id: string;

  // Optional 2FA/TOTP or recovery code supplied when the account/server challenges login
  otp_code?: string;
  totp_code?: string;
  code?: string;
};

// Union allowing login by either `username` or numeric/string `login`
export type LoginRequest = LoginRequestBase & (
  | { username: string; login?: never }
  | { login: number | string; username?: never }
);

// Options for `loginAPI` specifying the broker's server URL, optional TCP address, and AbortSignal
export type LoginRequestOptions = {
  serverUrl?: string;
  tcpAddr?: string;
  signal?: AbortSignal;
};

// Dedicated error class thrown when the user or caller cancels an in-flight login attempt
export class LoginRequestAbortedError extends Error {
  public readonly code = 'LOGIN_REQUEST_ABORTED';

  constructor() {
    super('Login request was cancelled.');
    this.name = 'LoginRequestAbortedError';
  }
}

// Type guard checking whether an error is a `LoginRequestAbortedError`
export const isLoginRequestAbortedError = (
  error: unknown,
): error is LoginRequestAbortedError =>
  error instanceof LoginRequestAbortedError ||
  (
    Boolean(error) &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'LOGIN_REQUEST_ABORTED'
  );

/** POST /auth/register — request body */
export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  broker_id: string;
  group: string;
  leverage: number;
  currency: string;
}

/** POST /auth/change-password — request body */
export interface ChangePasswordRequest {
  // User's existing password for verification
  current_password: string;

  // New password chosen by the user in the Change Password form
  new_password: string;
}


// ─── Response Types ─────────────────────────────────────────────────────────────

/**
 * Shared auth response for login, register, and refresh endpoints.
 * Contains JWT token pair and account metadata.
 */
export interface AuthResponse {
  access_token: string;
  refresh_token: string;
  token_type: string;   // "Bearer"
  expires_in: number;   // seconds (e.g. 86400 = 24h)
  account_login: number; // account login number returned by V2
  username: string;
  name?: string;
  account_name?: string;
  accountName?: string;
  server?: string;      // Note: backend may not always return server directly in V2
  broker_id?: string;
  group?: string;
  account_group?: string;
  account_type?: string;
  accountType?: string;
  is_demo?: boolean;
  isDemo?: boolean;
  is_contest?: boolean;
  isContest?: boolean;
  expires_at?: number;
  otp_required?: boolean;
  two_factor_required?: boolean;
  mfa_required?: boolean;
  requires_2fa?: boolean;
  role?: string;
  user_id?: number;
}


// ─── API Functions ──────────────────────────────────────────────────────────────

/**
 * POST /auth/login
 *
 * Authenticate with login credentials and receive JWT tokens.
 * Does NOT require existing Bearer token — this is the entry point.
 *
 * @param credentials - { username, password, broker_id } or { login, password, broker_id }
 * @returns AuthResponse with access_token, refresh_token, expires_in, account_login
 * @throws Error with server message on 401 (invalid credentials) or other failures
 */
export const loginAPI = async (
  credentials: LoginRequest,
  options: LoginRequestOptions = {},
): Promise<unknown> => {
  // Create an internal AbortController that combines caller cancellation and the login timeout
  const controller = new AbortController();
  const bridgeController = new AbortController();
  let didCallerAbort = Boolean(options.signal?.aborted);
  const abortFromCaller = () => {
    didCallerAbort = true;
    bridgeController.abort();
    controller.abort();
  };

  if (options.signal?.aborted) {
    bridgeController.abort();
    controller.abort();
  } else {
    options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  }

  let timeout: ReturnType<typeof setTimeout> | undefined;
  let bridgeTimeout: ReturnType<typeof setTimeout> | undefined;
  let response: Response;
  let apiHostFingerprint = 'unresolved';
  try {
    // Require a valid broker service base URL before sending credentials
    if (!isBrokerServiceBaseUrl(options.serverUrl)) {
      throw new Error(getBrokerBackendDomainUnavailableMessage(credentials.broker_id));
    }

    // Normalize the broker's `/api/v2` base URL
    const apiBaseUrl = buildBrokerApiBaseUrl(options.serverUrl);
    apiHostFingerprint = fingerprintMarketDataHost(apiBaseUrl);

    // Point the local TCP bridge at the selected broker on its own timeout budget BEFORE
    // starting the login HTTP timeout so slow bridge switching does not starve `/auth/login`.
    bridgeTimeout = setTimeout(() => {
      bridgeController.abort();
    }, AUTH_BRIDGE_SWITCH_TIMEOUT_MS);
    try {
      await switchTcpBroker(
        { brokerId: credentials.broker_id, ...(options.tcpAddr ? { tcpAddr: options.tcpAddr } : {}) },
        bridgeController.signal,
      );
    } finally {
      clearTimeout(bridgeTimeout);
      bridgeTimeout = undefined;
    }

    if (didCallerAbort || controller.signal.aborted) {
      throw new LoginRequestAbortedError();
    }

    // Start the 20-second login HTTP timeout timer now that bridge switching finished
    timeout = setTimeout(() => {
      controller.abort();
    }, AUTH_LOGIN_TIMEOUT_MS);

    const rawOtp = credentials.otp_code ?? credentials.totp_code ?? credentials.code;
    const trimmedOtp = typeof rawOtp === 'string' ? rawOtp.trim() : '';

    // Execute the POST /auth/login request (preserving exact 64-bit integer login digits)
    response = await timedFetch(`${apiBaseUrl}/auth/login`, {
      method: 'POST',
      credentials: 'omit',
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
      },
      body: credentials.login !== undefined
        ? positiveAccountLogin(credentials.login)
          ? loginRequestBody(String(credentials.login), credentials.password, credentials.broker_id, trimmedOtp)
          : (() => { throw new Error('Invalid numeric trading login.'); })()
        : trimmedOtp
          ? JSON.stringify({
            ...credentials,
            otp_code: trimmedOtp,
            totp_code: trimmedOtp,
            code: trimmedOtp,
          })
          : JSON.stringify(credentials),
      signal: controller.signal,
    }, {
      label: 'auth.login',
      method: 'POST',
      endpoint: '/auth/login',
      source: 'auth',
      timeoutMs: AUTH_LOGIN_TIMEOUT_MS,
    });
  } catch (error) {
    // Distinguish caller cancellation from internal timeout when aborted
    if (controller.signal.aborted || isAbortError(error)) {
      if (didCallerAbort) {
        recordMarketDataEvent('auth_outcome', {
          operation: 'login', outcome: 'cancelled', brokerId: credentials.broker_id,
          apiHostFingerprint,
        });

        throw new LoginRequestAbortedError();
      }

      recordMarketDataEvent('auth_outcome', {
        operation: 'login', outcome: 'timeout', brokerId: credentials.broker_id,
        apiHostFingerprint,
      });

      throw new Error('Login request timed out. Please check your connection and try again.');
    }

    // Record network/transport failure telemetry and rethrow
    recordMarketDataEvent('auth_outcome', {
      operation: 'login', outcome: 'request_failed', brokerId: credentials.broker_id,
      apiHostFingerprint,
    });

    throw error;
  } finally {
    // Always clean up timeouts and abort listener
    clearTimeout(bridgeTimeout);
    clearTimeout(timeout);
    options.signal?.removeEventListener('abort', abortFromCaller);
  }

  // Handle non-2xx HTTP responses by constructing a structured BackendAuthError
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const error = createBackendAuthError(errorBody, response.status, 'Login failed');
    recordMarketDataEvent('auth_outcome', {
      operation: 'login', outcome: 'rejected', brokerId: credentials.broker_id,
      apiHostFingerprint, status: response.status,
      ...(error.code ? { errorCode: error.code } : {}),
    });

    throw error;
  }

  // Parse the 200 JSON body, throwing a clear error if the gateway returned HTML/invalid JSON
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    recordMarketDataEvent('auth_outcome', {
      operation: 'login', outcome: 'invalid_response', brokerId: credentials.broker_id,
      apiHostFingerprint, status: response.status,
    });

    throw new Error('Login server returned an invalid response. Please try again.');
  }

  // Record successful login outcome telemetry and return the parsed response
  recordMarketDataEvent('auth_outcome', {
    operation: 'login', outcome: 'accepted', brokerId: credentials.broker_id,
    apiHostFingerprint, status: response.status,
  });

  return payload;
};

/**
 * POST /auth/register
 *
 * Create a new trading account. Returns JWT tokens on success.
 * Does NOT require existing Bearer token.
 *
 * @param data - { email, password, name, broker_id, group, leverage, currency }
 * @returns AuthResponse (same shape as login)
 * @throws Error on 400 (validation) or 409 (email already registered)
 */
export const registerAPI = async (data: RegisterRequest): Promise<AuthResponse> => {
  // Post registration payload to `/auth/register`
  const response = await timedFetch(`${API_BASE_URL}/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(data),
  }, {
    label: 'auth.register',
    method: 'POST',
    endpoint: '/auth/register',
    source: 'register',
  });

  // Extract backend error message and record rejection telemetry on non-2xx status
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    recordMarketDataEvent('auth_outcome', {
      operation: 'register', outcome: 'rejected', brokerId: data.broker_id,
      apiHostFingerprint: fingerprintMarketDataHost(API_BASE_URL), status: response.status,
    });

    throw new Error(extractBackendErrorMessage(errorBody, 'Registration failed'));
  }

  // Parse response JSON and record acceptance telemetry
  const payload = await response.json() as AuthResponse;
  recordMarketDataEvent('auth_outcome', {
    operation: 'register', outcome: 'accepted', brokerId: data.broker_id,
    apiHostFingerprint: fingerprintMarketDataHost(API_BASE_URL), status: response.status,
  });

  return payload;
};

/**
 * POST /auth/change-password
 *
 * Change the current user's Master password. Requires Bearer authentication.
 * Note: the gateway immediately revokes all prior refresh tokens and closes
 * open WebSockets after committing the password change, returning
 * `{ status: "password_changed" }`. Callers must silently re-authenticate
 * with the new password to rotate active session tokens.
 *
 * @param data - { current_password, new_password }
 * @returns { status?: string; message?: string }
 * @throws Error on 400 (validation), 401 (invalid current password), or 403 (investor read-only)
 */
export const changePasswordAPI = async (
  data: ChangePasswordRequest,
): Promise<{ status?: string; message?: string }> => {
  // Send authenticated POST request to `/auth/change-password`
  const response = await apiClient('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify(data),
  });

  // Convert non-2xx responses into a BackendAuthError for the Settings password UI
  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw createBackendAuthError(errorBody, response.status, 'Password change failed');
  }

  // Return the server acknowledgement object
  return response.json();
};

/**
 * POST /accounts/{login}/investor-password
 *
 * Set or rotate the read-only Investor password for a trading account.
 * Backend contract (`auth_ext.go:SetInvestorPassword`):
 * - Accepts `{ new_password }` (does NOT require `current_password`)
 * - Enforces password complexity (8-72 bytes, >=1 ASCII letter, >=1 digit)
 * - Rejects matching the master password (`400 PASSWORDS_MUST_DIFFER`)
 * - Rejects investor read-only sessions (`403 INVESTOR_READ_ONLY`)
 * - Revokes linked user tokens/WS (`AUTH-F1`), returning `{ login, status: "investor_password_set" }`
 */
export const setInvestorPasswordAPI = async (
  login: string | number,
  newPassword: string,
): Promise<{ login?: number; status?: string; message?: string }> => {
  const normalizedLogin = String(login).trim();
  if (!normalizedLogin) {
    throw new Error('Account login is required to change investor password');
  }

  const response = await apiClient(`/accounts/${encodeURIComponent(normalizedLogin)}/investor-password`, {
    method: 'POST',
    body: JSON.stringify({ new_password: newPassword }),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw createBackendAuthError(errorBody, response.status, 'Investor password change failed');
  }

  return response.json();
};
