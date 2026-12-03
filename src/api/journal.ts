// ============================================================================
// FILE: src/api/journal.ts
// PURPOSE: Fetches MT5-compatible server journal logs (`GET /api/v2/journal`)
//          for the currently active broker account session.
//
// WHAT IT DOES IN THE UI:
//   - Powers the Server Journal tab on the Journal Screen
//     (`src/features/settings/JournalScreen`), allowing traders to filter
//     server-side execution, authentication, and gateway events by time range
//     (`mode`), category (`type`), and free-text search (`filter`), and displaying
//     clear timeout or HTTP error messages when the journal endpoint fails.
// ============================================================================

// Import the authenticated broker HTTP client.
import { apiClient } from './apiClient';

// Import default filter constants, option lists, response normalizer, and types from the JournalScreen model.
import {
  JOURNAL_DEFAULT_MODE,
  JOURNAL_DEFAULT_TYPE,
  LOG_MODES,
  LOG_TYPES,
  TIME_RANGES,
  normalizeJournalResponse,
  type JournalLogEntry,
  type JournalResponse,
} from '../features/settings/JournalScreen/serverJournal/journalModel';

// Re-export the journal UI filter constants, response normalizer, and types for feature callers.
export {
  LOG_MODES,
  LOG_TYPES,
  TIME_RANGES,
  normalizeJournalResponse,
  type JournalLogEntry,
  type JournalResponse,
};

/**
 * GET {broker}/api/v2/journal?mode=&type=&filter=
 *
 * Reuses the authenticated broker client: Bearer token, `accept` header,
 * single-flight 401 refresh with one retry, and session-change aborts all
 * come from `apiClient`. The selected account is enforced by the active
 * broker session rather than by a caller-supplied login.
 */

// Maximum time (30 seconds) to wait for a server journal query before showing a timeout error in the UI.
export const JOURNAL_REQUEST_TIMEOUT_MS = 30_000;

// User-facing timeout message displayed on the Server Journal screen when a query exceeds 30 seconds.
const TIMEOUT_MESSAGE = 'Request timed out after 30 seconds';

// Single-space wildcard filter required by the MT5 WebTerminal journal contract when no search text is entered.
export const JOURNAL_MATCH_ALL_FILTER = ' ';

/**
 * Query parameters accepted by the Server Journal filter controls in the Journal Screen UI.
 */
export type JournalQuery = {
  // Time-range mode selector (e.g., today, last 3 days, week, all).
  mode?: number;

  // Log entry type category selector (e.g., all, trade, system, auth).
  type?: number;

  // Optional free-text search string entered in the Journal search bar.
  filter?: string;

  // Optional Unix-seconds lower bound (`from`) to avoid downloading stale rows.
  from?: number;

  // Optional max row cap (`limit`, server defaults to 1000 when omitted).
  limit?: number;
};

/**
 * Builds the URL query string (`mode=...&type=...&filter=...[&from=...][&limit=...]`) for `GET /api/v2/journal`.
 * Uses `JOURNAL_MATCH_ALL_FILTER` (`' '`, encoded as `%20`) when the user's search input is empty.
 */
export function buildJournalQuery(params: JournalQuery = {}): string {
  // Fall back to default mode when not specified by the UI filter state.
  const mode = params.mode ?? JOURNAL_DEFAULT_MODE;

  // Fall back to default log type when not specified by the UI filter state.
  const type = params.type ?? JOURNAL_DEFAULT_TYPE;

  // Trim user search text or default to the single-space match-all wildcard.
  const filter = params.filter?.trim() || JOURNAL_MATCH_ALL_FILTER;

  const parts = [
    `mode=${encodeURIComponent(String(mode))}`,
    `type=${encodeURIComponent(String(type))}`,
    `filter=${encodeURIComponent(filter)}`,
  ];

  if (typeof params.from === 'number' && Number.isFinite(params.from) && params.from > 0) {
    parts.push(`from=${encodeURIComponent(String(Math.floor(params.from)))}`);
  }

  if (typeof params.limit === 'number' && Number.isFinite(params.limit) && params.limit > 0) {
    parts.push(`limit=${encodeURIComponent(String(Math.min(1000, Math.floor(params.limit))))}`);
  }

  // Return the URL-encoded query parameter string.
  return parts.join('&');
}

// Extract a human-readable error message from a non-2xx journal HTTP response body or status code.
const readErrorMessage = async (response: Response): Promise<string> => {
  try {
    // Attempt to parse a JSON error object and read `message` or `error`.
    const body = await response.json() as Record<string, unknown> | null;
    const message = body && typeof body === 'object' ? body.message ?? body.error : undefined;
    if (typeof message === 'string' && message.trim()) return message;
  } catch {
    // Fall through to the status message.
  }

  // Fallback status error shown in the Journal UI when the body has no JSON message.
  return `HTTP Error: ${response.status}`;
};

/**
 * Fetches and normalizes server journal logs from `GET /api/v2/journal` for the active account.
 * Powers the log list and error/retry states on the Journal Screen UI.
 */
export async function getJournalLogs(
  params: JournalQuery = {},
  options: { signal?: AbortSignal } = {},
): Promise<JournalResponse> {
  // Serialize the filter parameters into a query string.
  const query = buildJournalQuery(params);
  let response: Response;
  try {
    // Execute the authenticated v2 GET request with a 30-second timeout.
    response = await apiClient(`/journal?${query}`, {
      method: 'GET',
      apiVersion: 'v2',
      signal: options.signal,
      timeoutMs: JOURNAL_REQUEST_TIMEOUT_MS,
    });
  } catch (error) {
    // Re-throw immediately if the caller's AbortSignal cancelled the request.
    if (options.signal?.aborted) throw error;

    // Normalize low-level timeout errors into the user-facing 30-second timeout copy.
    const message = error instanceof Error ? error.message : '';
    if (/timed out/i.test(message)) throw new Error(TIMEOUT_MESSAGE);
    throw error instanceof Error ? error : new Error(String(error));
  }

  // Throw an Error with the server's message or HTTP status code on non-2xx responses.
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  // Normalize and return the parsed journal response (`{ count, logs }`) for UI rendering.
  return normalizeJournalResponse(await response.json());
}

/**
 * Object facade exposing `getLogs` for feature modules and hooks.
 */
export const journalApi = {
  getLogs: getJournalLogs,
};
