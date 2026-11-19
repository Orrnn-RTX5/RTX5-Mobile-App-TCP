// ============================================================================
// FILE: src/api/accounts.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Fetches the authenticated trader's account detail object from
//   `GET /account/{login}` and maps it to a normalized `TradingAccount` while
//   also preserving the raw response object for environment classification.
//   Provides structured `AccountsApiError` errors with HTTP status codes and
//   user-friendly messages.
//
// IN THE UI:
//   - Powers the Accounts screen (`src/features/settings/AccountsScreen.tsx`)
//     and Settings account profile card (showing account holder name, login ID,
//     Demo/Real/Contest badge, leverage `1:X`, balance, equity, margin, and
//     free margin).
//   - Powers background account environment verification (`accountEnvironmentService`)
//     so the Demo/Real badge in the UI reflects authoritative backend evidence.
//   - Supplies `AccountsApiError` (`statusCode` + human-readable copy) so the
//     Accounts screen can display specific error/retry states (401 re-login,
//     503 maintenance, or network offline banners).
// ============================================================================

/**
 * Trading Accounts Management API (V2)
 * 
 * Fetches and models the list of trading accounts mapped to a single authenticated User.
 * Provides normalization mappers converting backend snake_case to UI camelCase formats.
 */

// Import session-guarded JSON commit helper
import { commitApiJson } from './apiClient';

// Import single-flight account snapshot fetcher shared with `account.ts` and bootstrap
import { fetchAccountSnapshotResponse } from './accountSnapshotRequests';

// Import stale-session error and typed JSON response wrapper
import { StaleBrokerSessionError, type BrokerApiJsonResponse } from './brokerApi';

// Import the raw-to-UI account mapper and its types
import { mapRawAccount, type TradingAccount, type TradingAccountRaw } from './accountsMapper';

// Re-export mapper and types for consumers of `src/api/accounts`
export { mapRawAccount };
export type { TradingAccount, TradingAccountRaw };

// Result bundle containing both the untouched raw backend payload and the normalized UI account
export type AccountDetailResult = Readonly<{
  /**
   * Original backend object. Classification must use this value so explicit
   * aliases such as `account_type` and `is_demo` are not lost by UI mapping.
   */
  raw: TradingAccountRaw;

  // Normalized camelCase account object for UI components
  account: TradingAccount;
}>;

// ═══════════════════════════════════════════════════════════════════════════════
// V2 Accounts API
//
// Endpoints integrated:
//   GET /account/{login} — Get details of the session's account (`account_login`)
//
// `GET /accounts` is NOT called: contract v3 returns 403 FORBIDDEN for traders.
// The user's only trading account is the session `account_login`.
//
// Authentication:
//   Requires Bearer token (JWT). Returns 401 if no token provided.
//   Token injection and 401 refresh are handled automatically by apiClient.
//
// Response format:
//   GET /account/{login} → single JSON object: { login, name, group, ..., used_margin, ... }
//   Note: open_positions / pending_orders are not sent; derive them from the
//   positions and pending-orders list lengths.
//
// Error responses handled:
//   200 — Success
//   401 — Unauthorized (handled by apiClient token refresh cycle)
//   403 — Forbidden (insufficient permissions)
//   404 — Account not found (GET /account/{login} only)
//   422 — Validation error
//   500 — Internal server error
//   503 — Service unavailable (backend down or maintenance)
// ═══════════════════════════════════════════════════════════════════════════════

// ─── Error Class ────────────────────────────────────────────────────────────────

/**
 * Structured error for accounts API failures.
 * Consumers can check `statusCode` to differentiate error types
 * (e.g., show a re-login prompt for 401 vs. a "server down" banner for 503).
 */
export class AccountsApiError extends Error {
  // HTTP status code (or 0 for network/parse errors) inspected by UI error states
  public readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    // Initialize the base Error with the human-readable message
    super(message);

    // Set distinct error name for instanceof / debugging checks
    this.name = 'AccountsApiError';

    // Store the numeric HTTP status code
    this.statusCode = statusCode;
  }
}

// ─── Status-specific error messages ─────────────────────────────────────────────

// Maps HTTP error status codes to user-friendly explanations shown in UI banners
const HTTP_ERROR_MESSAGES: Record<number, string> = {
  401: 'Authentication required — please log in again',
  403: 'Access denied — insufficient permissions',
  404: 'Account not found — the specified login does not exist',
  422: 'Validation error — unable to process request',
  429: 'Too many requests — please wait a moment and retry',
  500: 'Server error — the trading platform encountered an issue',
  502: 'Bad gateway — unable to reach the trading backend',
  503: 'Service unavailable — the trading platform is under maintenance',
  504: 'Gateway timeout — the trading backend took too long to respond',
};

// ─── API Function: Single Account ───────────────────────────────────────────────

/**
 * GET /account/{login}
 *
 * Fetches details for a specific trading account by login number.
 * Uses apiClient for automatic Bearer token injection and 401 refresh handling.
 *
 * Response is a single JSON object (same shape as list items, but may
 * omit open_positions).
 *
 * @param login - The MT5 account login number (e.g. 200052)
 * @param previous - Optional previous TradingAccount to preserve omitted server metrics
 * @returns Single AccountDetailResult with both raw and normalized TradingAccount
 * @throws AccountsApiError with status-specific message on failure:
 *         - 401: Unauthorized (token expired/missing)
 *         - 404: Account not found
 *         - 500: Internal server error
 *         - 503: Service unavailable / maintenance mode
 *         - Network: Connection failure
 */
export async function getAccountByIdResult(
  login: number | string,
  previous?: TradingAccount | null,
): Promise<AccountDetailResult> {
  // Holds the resolved JSON response from the shared snapshot request
  let response: BrokerApiJsonResponse<unknown>;

  try {
    // Share or initiate the single-flight `GET /account/{login}` call
    response = await fetchAccountSnapshotResponse(login);
  } catch (networkError) {
    // Re-throw session change errors so callers know the active account switched
    if (networkError instanceof StaleBrokerSessionError) throw networkError;

    // Network-level failures (DNS, timeout, connection refused)
    throw new AccountsApiError(
      0,
      'Network error — unable to connect to the trading server. Please check your connection.'
    );
  }

  // ─── Handle non-200 HTTP responses with status-specific messages ────────
  if (!response.ok) {
    let serverMessage = '';
    try {
      const errorData = response.data as Record<string, any>;

      // 404 error response uses nested { error: { code, message } } shape
      serverMessage = errorData.error?.message || errorData.detail || errorData.message || errorData.error || '';
    } catch (_e) {
      // Response body not parseable — use status-based message
    }

    // Pick the friendly status message or a generic HTTP status fallback
    const statusMessage = HTTP_ERROR_MESSAGES[response.status]
      || `Unexpected error (HTTP ${response.status})`;

    // Append server-specific detail if present
    const fullMessage = serverMessage
      ? `${statusMessage}: ${serverMessage}`
      : statusMessage;

    // Throw the structured AccountsApiError for UI error handling
    throw new AccountsApiError(response.status, fullMessage);
  }

  // API returns a single account object; guard commit against session switches
  return commitApiJson(response, response.cacheNamespace, (raw) => {
    // Reject non-object or array responses
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new AccountsApiError(0, 'Invalid account response — expected an object');
    }

    // Cast validated object to TradingAccountRaw
    const typedRaw = raw as TradingAccountRaw;

    // Return frozen bundle containing both raw payload and normalized UI model
    return Object.freeze({
      raw: typedRaw,
      account: mapRawAccount(typedRaw, previous),
    });
  });
}

// Convenience wrapper that returns only the normalized `TradingAccount` for UI consumers
export async function getAccountById(
  login: number | string,
  previous?: TradingAccount | null,
): Promise<TradingAccount> {
  // Fetch the full result bundle
  const result = await getAccountByIdResult(login, previous);

  // Return the camelCase UI account object
  return result.account;
}
