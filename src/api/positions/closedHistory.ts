/**
 * ============================================================================
 * FILE: closedHistory.ts
 * ============================================================================
 *
 * Closed-position history loader.
 *
 * `/positions/{login}/history` returns the newest rows of a from/to window and
 * stops at a page size: 500 on gateways that ignore `limit`, up to 1000 on
 * gateways that honour it (TCP gateway v1.7.0 and later). History is therefore
 * paged by from/to time windows, always asking for the largest page.
 *
 * Keep the request count low: the gateway writes a "Position history loaded"
 * row to the account journal for every request to this endpoint.
 *
 * Field shapes vary across broker integrations, so each row is normalised and
 * deduplicated across windows.
 *
 * WHAT THIS FILE DOES (in simple words)
 * -------------------------------------
 * It loads the list of FINISHED (closed) trades of a trading account.
 *
 * The problem: one request gives back at most ONE "page" of rows, namely the
 * newest rows inside the asked time range:
 *   - older servers stop at 500 rows (and ignore the `limit` we send);
 *   - newer servers (TCP gateway v1.7.0 and later) give up to 1000 rows.
 * So a busy account cannot be loaded with a single request.
 *
 * The solution: walk BACKWARDS in time, one time "window" after another
 * (90 days each, by default):
 *
 *     now <-- window 1 --> <-- window 2 --> <-- window 3 --> ... (older)
 *
 *   - A window whose page comes back FULL may be cut short, so it is split
 *     into two halves and each half is loaded on its own (again and again,
 *     when needed).
 *   - The walk stops after 2 empty windows in a row, or after 8 windows
 *     (about 2 years), or at the `from` date when the caller gives one.
 *   - The same trade can arrive twice; duplicates are removed.
 *   - Every request also writes a row into the account's journal on the
 *     server, so the code sends as few requests as it can.
 *
 * NOTE FOR FUTURE EDITS
 * ---------------------
 * Two tests read the TEXT of this file:
 *   - src/api/positions/closedHistoryPaginationSource.test.ts checks the exact
 *     lines that build the request address (so do not put comments inside the
 *     URLSearchParams object below), and fails when an offset query parameter
 *     appears anywhere in this file, even inside a comment;
 *   - src/utils/hiddenScreenWorkContract.test.ts checks that no debug log
 *     prints the raw server answer.
 */

// Sends a request to the trading server (it adds the login token for us).
import { apiClient } from '../apiClient';

// Turns an HTTP error answer into the app's standard trading error.
import { createTradingApiError } from '../tradingErrors';

// Small helpers that read values out of messy server data (payloadHelpers.ts).
import {
  // Copy a number to its standard field name.
  assignNumberAlias,

  // Copy a time value to its standard field name.
  assignTimestampAlias,

  // Is this value a plain object?
  isJsonRecord,

  // Find the list of rows inside a server answer.
  pickArrayPayload,

  // First usable text found under several possible names.
  pickString,

// Load those helpers from ./payloadHelpers.
} from './payloadHelpers';

// Shapes of the data (types.ts).
import type { ClosedPosition, JsonRecord } from './types';
import {
  getMemoryBudgetScale,
  shouldConserveDeviceMemory,
} from '../../utils/devicePerformanceTier';

// ---------------------------------------------------------------------------
// TIDY UP ONE ROW
// ---------------------------------------------------------------------------

/**
 * Takes ONE raw row from the server and gives it back with the standard
 * field names that the app expects (symbol, side, ticket, price_open,
 * time_close ...).
 *
 * Different brokers use different names for the same thing. For example the
 * open price may be called "price_open", "priceOpen", "open_price",
 * "openPrice" or "open". The row's original fields are kept; the standard
 * fields are added (or replaced).
 *
 * Gives back `null` when the row is not an object at all.
 */
// Converts a single untrusted history item into a normalized `ClosedPosition` (or `null` if invalid).
function normalizeClosedHistoryRecord(record: unknown): ClosedPosition | null {
  // A row that is not a plain object cannot be used.
  if (!isJsonRecord(record)) {
    // Return `null` so the caller can filter out this bad entry.
    return null;

  // End of plain-object check.
  }

  // Exclude admin-canceled closed positions so reverted trades do not pollute History or Net P/L.
  if (record.canceled === true || record.cancelled === true) {
    return null;
  }

  // Start from a copy of the row, so the original object is never changed.
  const normalized: JsonRecord = { ...record };

  // Read the trading symbol, trying several possible property names in order.
  const symbol = pickString(record, ['symbol', 'Symbol', 'instrument', 'name']);

  // Read the trade direction ("buy" or "sell"), trying several possible property names.
  const side = pickString(record, ['side', 'type', 'order_type', 'action', 'cmd']);

  // Read the trade note/comment, trying several possible property names.
  const comment = pickString(record, ['comment', 'reason', 'description']);

  // Store the symbol under its standard name, when one was found.
  if (symbol) {
    // Save the cleaned symbol string onto `normalized.symbol`.
    normalized.symbol = symbol;

  // End of symbol check.
  }

  // Turn the side into exactly "buy" or "sell".
  if (side) {
    // Compare in lower case, so "SELL", "Sell" and "sell" are all the same.
    const sideLower = side.toLowerCase();

    // "sell" is tested first. Any text that contains "sell" (for example "SELL_LIMIT") becomes "sell".
    if (sideLower.includes('sell')) {
      // Standardize the side to `'sell'`.
      normalized.side = 'sell';

    // Otherwise check whether the text contains "buy" (for example "BUY_STOP").
    } else if (sideLower.includes('buy')) {
      // Standardize the side to `'buy'`.
      normalized.side = 'buy';

    // When neither word is found (for example the number 0 or 1), `side` is left as-is.
    }

  // End of side normalization.
  }

  // Store the comment under its standard name, when one was found.
  if (comment) {
    // Save the cleaned comment string onto `normalized.comment`.
    normalized.comment = comment;

  // End of comment check.
  }

  // NUMBERS: for each standard name (3rd value), copy the first usable number
  // found under the possible names in the list (4th value).
  // ticket: the trade's id. Some servers only send an order id, a deal id or "id".
  assignNumberAlias(normalized, record, 'ticket', ['ticket', 'position_ticket', 'positionTicket', 'order_ticket', 'orderTicket', 'deal_ticket', 'dealTicket', 'id']);

  // account_login: the trading account number.
  assignNumberAlias(normalized, record, 'account_login', ['account_login', 'accountLogin', 'login', 'account']);

  // volume: the trade size in lots ("volume_closed" = the size that was closed).
  assignNumberAlias(normalized, record, 'volume', ['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed']);

  // price_open: the price when the trade was opened.
  assignNumberAlias(normalized, record, 'price_open', ['price_open', 'priceOpen', 'open_price', 'openPrice', 'open']);

  // price_close: the price when the trade was closed.
  assignNumberAlias(normalized, record, 'price_close', ['price_close', 'priceClose', 'close_price', 'closePrice', 'close']);

  // price_current: a market price stored with the row ("price" is the last try).
  assignNumberAlias(normalized, record, 'price_current', ['price_current', 'priceCurrent', 'current_price', 'currentPrice', 'price']);

  // profit: the final profit or loss ("pnl" / "pl" = profit and loss).
  assignNumberAlias(normalized, record, 'profit', ['profit', 'pnl', 'pl', 'close_profit', 'closed_profit']);

  // swap: overnight interest.
  assignNumberAlias(normalized, record, 'swap', ['swap', 'swaps']);

  // commission: the broker's fee.
  assignNumberAlias(normalized, record, 'commission', ['commission', 'commissions']);

  // fee: an extra fee.
  assignNumberAlias(normalized, record, 'fee', ['fee', 'fees']);

  // TIMES: the same idea for time values (a number, or a date text).
  // time_create: when the trade was opened.
  assignTimestampAlias(normalized, record, 'time_create', ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at']);

  // time_update: when the trade was last changed.
  assignTimestampAlias(normalized, record, 'time_update', ['time_update', 'timeUpdate', 'updated_at']);

  // time_close: when the trade was closed ("time" is the last try).
  assignTimestampAlias(normalized, record, 'time_close', ['time_close', 'timeClose', 'close_time', 'closeTime', 'time_done', 'timeDone', 'closed_at', 'time']);

  // Tell TypeScript to treat the tidy object as a ClosedPosition. Nothing is
  // checked while the app runs: a field the server never sent stays missing.
  return normalized as unknown as ClosedPosition;

// End of `normalizeClosedHistoryRecord`.
}

// ---------------------------------------------------------------------------
// A "FINGERPRINT" FOR EACH ROW (used to find duplicates)
// ---------------------------------------------------------------------------

/**
 * Builds a "fingerprint" text for one row, by joining many of its fields
 * with "|", for example "2002|EURUSD|buy|1790241600|...|1.2|1".
 * Two rows with the same fingerprint are treated as the SAME trade, so the
 * second one is dropped as a duplicate.
 *
 *   record        : the tidy row.
 *   fallbackIndex : the row's position in its page. It is used only when the
 *                   row has none of the fields listed below.
 */
// Creates a unique string key for a closed-position row so duplicates across windows can be skipped.
function buildClosedHistoryRecordKey(record: ClosedPosition, fallbackIndex: number): string {
  // Look at the row as a plain object, so that any field can be read.
  const source = record as unknown as JsonRecord;

  // Collect the fields that together uniquely identify one closed trade.
  const parts = [
    // Primary ticket number of the closed trade.
    source.ticket,

    // Position ticket number, if provided separately by the server.
    source.position_ticket,

    // Order ticket number that closed the trade, if provided.
    source.order_ticket,

    // Deal ticket numbers of the opening and closing deals, if provided (prevents same-second partial-close collisions).
    source.open_deal,
    source.close_deal,
    source.deal_ticket,

    // Generic record ID, if the server used `id`.
    source.id,

    // Traded instrument symbol (e.g. "EURUSD").
    source.symbol,

    // Trade direction ("buy" or "sell").
    source.side,

    // Standardized close timestamp.
    source.time_close,

    // Alternative completion timestamp (`time_done`), if present.
    source.time_done,

    // Alternative completion timestamp (`closed_at`), if present.
    source.closed_at,

    // Last update timestamp of the record.
    source.time_update,

    // Open/creation timestamp of the trade.
    source.time_create,

    // Trade size in lots.
    source.volume,

    // Entry price when the trade was opened.
    source.price_open,

    // Exit price when the trade was closed.
    source.price_close,

    // Realized profit or loss of the trade.
    source.profit,

  // End of raw key parts array.
  ]

    // Turn each value into trimmed text; a missing value becomes "".
    .map((value) => (value === undefined || value === null ? '' : String(value).trim()))

    // Drop the empty texts. (`filter(Boolean)` keeps only non-empty values.)
    .filter(Boolean);

  // Join the parts with "|". A row without any usable field gets the text
  // "closed-history-<index>" instead.
  return parts.length > 0 ? parts.join('|') : `closed-history-${fallbackIndex}`;

// End of `buildClosedHistoryRecordKey`.
}

// ---------------------------------------------------------------------------
// PAGE SIZES AND WINDOW SETTINGS
// ---------------------------------------------------------------------------

/** Page size of a gateway that ignores `limit`. */
// Old servers cap each history response at 500 rows regardless of `limit`.
export const POSITION_HISTORY_ROW_CAP = 500;

/** The largest page a gateway serves when it honours `limit`. */
// Newer servers (TCP gateway v1.7.0+) return up to 1000 rows when asked via `limit=1000`.
export const POSITION_HISTORY_PAGE_LIMIT = 1000;

/**
 * Whether a page of `count` rows may have been cut short by the gateway.
 *
 * Every request asks for POSITION_HISTORY_PAGE_LIMIT rows, but the loader
 * cannot know which gateway answers. A gateway that honours `limit` returns
 * fewer rows than that only when the window holds no more; one that ignores
 * it stops at POSITION_HISTORY_ROW_CAP. So a count strictly between the two
 * proves the page is complete, while exactly the old cap, or a full page, may
 * hide older rows and must be split.
 *
 * Simple words - how many rows came back, and what that means:
 *   0 to 499     -> complete (even an old server would have sent 500 if it had more)
 *   exactly 500  -> MAYBE cut short (an old server stops at 500)    -> split the window
 *   501 to 999   -> complete (only a new server sends more than 500,
 *                   and it would have sent 1000 if it had more)
 *   1000 or more -> MAYBE cut short (a full page)                    -> split the window
 */
// Returns `true` when `count` rows might be a truncated page that needs time-window splitting.
export const positionHistoryPageMayBeTruncated = (count: number): boolean =>
  // True when `count` hits the legacy 500-row cap OR reaches/exceeds the 1000-row page limit.
  count === POSITION_HISTORY_ROW_CAP || count >= POSITION_HISTORY_PAGE_LIMIT;

/** The size of one time window: 90 days, in seconds (90 x 24 h x 60 min x 60 s). */
// Default duration of a single history time window in seconds (7,776,000 seconds = 90 days).
export const POSITION_HISTORY_WINDOW_SECONDS = 90 * 24 * 60 * 60;

/**
 * Unbounded walks stop after ~2 years of 90-day windows.
 * (8 windows x 90 days = 720 days. "Unbounded" = no `from` date was given.)
 */
// Maximum number of 90-day windows to walk back when the caller did not specify a `from` timestamp.
export const POSITION_HISTORY_MAX_WINDOWS = 8;

// Hard cap on outer time windows even when the caller specifies an explicit `from` bound.
export const POSITION_HISTORY_BOUNDED_MAX_WINDOWS = 50;

// Explicit per-window HTTP timeout budget (ms) for `/positions/{login}/history`.
export const POSITION_HISTORY_WINDOW_TIMEOUT_MS = 30_000;

// Default wall-clock budget (ms) for a multi-window closed-position history walk.
export const POSITION_HISTORY_DEFAULT_WALL_CLOCK_BUDGET_MS = 60_000;

// Hard cap on collected closed-position rows kept in memory (newest 5,000 rows).
export const POSITION_HISTORY_MAX_RECORDS = 5_000;

/** Unbounded walks stop after this many consecutive empty windows. */
// Stop walking further back in time after seeing 2 empty windows in a row (when `from` is omitted).
export const POSITION_HISTORY_EMPTY_WINDOW_STOP = 2;

// A window of 60 seconds or less is never split again.
const MIN_SPLIT_WINDOW_SECONDS = 60;

// A window is split at most 8 levels deep (so into at most 2^8 = 256 pieces).
const MAX_SPLIT_DEPTH = 8;

/**
 * Options for getPositionHistory. Every option may be left out.
 */
// Configuration object accepted by `getPositionHistory`.
export type PositionHistoryOptions = Readonly<{
  /** Range start, unix seconds. Omitted = walk back until empty windows. */
  // Optional oldest timestamp (in Unix seconds) to include in the history search.
  from?: number;

  /** Range end, unix seconds. Omitted = now. */
  // Optional newest timestamp (in Unix seconds) to include in the history search.
  to?: number;

  /**
   * The most windows to load. When left out: 8 without a `from` date, and no
   * fixed maximum with a `from` date (the walk then ends at `from`).
   */
  // Optional cap on how many outer time windows the loader may fetch.
  maxWindows?: number;

  /** The size of one window in seconds. Default: 90 days. Never below 60 seconds. */
  // Optional custom width (in seconds) for each time window step.
  windowSeconds?: number;

  /** What "now" is, in Unix seconds. Tests set it so their results never change. */
  // Optional current time override (in Unix seconds) used by unit tests for deterministic windows.
  nowSeconds?: number;

  /**
   * Test seam; defaults to the authenticated gateway request.
   * (Simple words: tests pass in a fake loader here, so no server is needed.)
   */
  // Optional custom window-fetching function injected by tests instead of calling the live network.
  fetchWindow?: (
    login: number,
    from: number,
    to: number,
    requestOptions?: Readonly<{ signal?: AbortSignal; timeoutMs?: number }>,
  ) => Promise<ClosedPosition[]>;

  // Optional abort signal threaded into window fetches and checked between splits/windows.
  signal?: AbortSignal;

  // Optional per-window HTTP timeout budget in milliseconds.
  timeoutMs?: number;

  // Optional wall-clock budget in milliseconds for the entire multi-window walk.
  maxWallClockMs?: number;

  /**
   * Optional progressive callback invoked as each non-empty window resolves.
   * (Simple words: it receives ALL rows found so far, every time a window
   * adds new rows, so a screen can show results before the walk is done.)
   */
  // Optional callback fired with a fresh copy of accumulated rows whenever a window adds new trades.
  onProgress?: (records: ClosedPosition[]) => void;

  /**
   * Returns true once a newer load has replaced this one. The walk then stops
   * before its next request and reports nothing further: a replaced load must
   * not keep requesting windows, and its older rows must not overwrite the
   * newer load's result through `onProgress`.
   */
  // Optional check returning `true` when this history load has been superseded by a newer request.
  isSuperseded?: () => boolean;

  /**
   * Session-isolation scope for the in-flight walk sharing below (the query
   * layer passes its cache namespace). Two sessions that happen to share a
   * login number and range never join each other's walk when they pass
   * different scopes.
   */
  // Optional session scope that isolates shared in-flight history walks per broker session.
  dedupScope?: string;

// End of `PositionHistoryOptions` type.
}>;

/**
 * Rejection of a walk that stopped because a newer load replaced it.
 *
 * Simple words: the error thrown when a newer history load has replaced this
 * one. It tells the caller: "this result is out of date, do not use it".
 */
// Custom error class thrown when `options.isSuperseded()` returns `true` during a history walk.
export class PositionHistorySupersededError extends Error {
  // Construct the error with a fixed human-readable message and error name.
  constructor() {
    // Pass the descriptive message to the base JavaScript `Error` class.
    super('Closed-position history load was replaced by a newer one.');

    // Set the error's `.name` so logs and `instanceof` / name checks identify it clearly.
    this.name = 'PositionHistorySupersededError';

  // End of constructor.
  }

// End of `PositionHistorySupersededError` class.
}

// ---------------------------------------------------------------------------
// LOAD ONE WINDOW FROM THE SERVER
// ---------------------------------------------------------------------------

/**
 * Loads the closed trades of ONE time window from the server.
 * This is the real loader; tests replace it through `options.fetchWindow`.
 *
 *   login : the trading account number.
 *   from  : the window start, in Unix seconds (included).
 *   to    : the window end, in Unix seconds (included).
 *
 * Gives back the tidy rows (an empty list when the answer holds no list).
 * Throws a trading error when the server answers with an error status.
 */
// Fetches and normalizes one `[from, to]` window of closed positions from the backend gateway.
async function fetchClosedHistoryWindow(
  // Trading account login number whose closed positions are being requested.
  login: number,

  // Window start timestamp in Unix seconds (inclusive).
  from: number,

  // Window end timestamp in Unix seconds (inclusive).
  to: number,

  // Optional abort signal and per-window timeout budget.
  requestOptions?: Readonly<{ signal?: AbortSignal; timeoutMs?: number }>,

// Returns a promise resolving to an array of normalized `ClosedPosition` objects.
): Promise<ClosedPosition[]> {
  // Build the query part of the address from three values: from, to, and the
  // biggest page size. It becomes "from=...&to=...&limit=1000".
  // (Do not insert comments inside `new URLSearchParams({ ... })` — source test matches this exact block.)
  const params = new URLSearchParams({
    from: String(from),
    to: String(to),
    limit: String(POSITION_HISTORY_PAGE_LIMIT),
  });

  // Send the request, for example:
  // GET /positions/200074/history?from=1782000000&to=1790000000&limit=1000
  const response = await apiClient(`/positions/${login}/history?${params.toString()}`, {
    ...(requestOptions?.signal ? { signal: requestOptions.signal } : {}),
    timeoutMs: requestOptions?.timeoutMs ?? POSITION_HISTORY_WINDOW_TIMEOUT_MS,
  });

  // The server answered with an error status (not 200-299).
  if (!response.ok) {
    // Try to read the error details; use an empty object when that fails.
    const errorData = await response.json().catch(() => ({}));

    // Extra headers that are attached to the error.
    const headers: Record<string, string> = {};

    // 429 = too many requests: keep "retry-after" (how long to wait).
    if (response.status === 429) headers['retry-after'] = response.headers.get('retry-after') || '';

    // Stop with a trading error.
    throw createTradingApiError(response.status, errorData, headers);

  // End of error-status handling.
  }

  // Read the answer body as JSON.
  const json = await response.json();

  // Find the list of rows inside the answer (it may be wrapped in an object).
  const rows = pickArrayPayload(json);

  // No list found: treat it as "no trades in this window".
  if (!rows) return [];

  // Normalize every raw row and keep only valid `ClosedPosition` objects.
  return rows

    // Tidy up every row ...
    .map(normalizeClosedHistoryRecord)

    // ... and drop the rows that could not be used (they became null).
    .filter((record): record is ClosedPosition => record !== null);

// End of `fetchClosedHistoryWindow`.
}

/**
 * A "fingerprint" of a whole page: the fingerprints of all its rows, one per
 * line. Two pages with the same signature hold the same rows in the same
 * order. It is used to notice a server that ignores the from/to times (such a
 * server sends the same page for every window).
 */
// Compact deterministic dual-32-bit FNV-1a hash over the row count and each row key, so identical pages match without retaining a large joined string per page.
const pageSignature = (rows: ClosedPosition[]): string => {
  let hashA = 2166136261;
  let hashB = 2246822519;
  const mixText = (text: string): void => {
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      hashA ^= code;
      hashA = Math.imul(hashA, 16777619);
      hashB ^= code;
      hashB = Math.imul(hashB, 16777619);
      hashB ^= hashB >>> 13;
    }
    hashA ^= 31;
    hashA = Math.imul(hashA, 16777619);
    hashB ^= 31;
    hashB = Math.imul(hashB, 16777619);
    hashB ^= hashB >>> 13;
  };
  mixText(String(rows.length));
  rows.forEach((record, index) => {
    mixText(buildClosedHistoryRecordKey(record, index));
  });
  return `${rows.length}:${(hashA >>> 0).toString(36)}:${(hashB >>> 0).toString(36)}`;
};

// ---------------------------------------------------------------------------
// IN-FLIGHT WALK SHARING (cross-screen deduplication)
// ---------------------------------------------------------------------------

/**
 * How long a finished walk may still be joined by a late caller, in ms.
 * Screens mount within the same second (Chart + History + Journal + the
 * background prewarm), so a caller that arrives just after the shared walk
 * settled still reuses its rows instead of firing a second multi-window
 * walk. Kept brief (1 s) so a trade close right after a walk is never
 * served pre-close rows for long.
 */
export const POSITION_HISTORY_DEDUP_COALESCE_MS = 1_000;

// One shared walk: its promise plus every joined caller's progress and
// supersession callbacks, fanned out from the single underlying walk.
type PositionHistoryWalkEntry = {
  // Effective window budget of the underlying walk (joiners need >= their own).
  effectiveMaxWindows: number;
  // The shared walk promise; null only in the brief moment before it is set.
  promise: Promise<ClosedPosition[]> | null;
  // Epoch ms when the walk settled successfully; 0 while still running.
  settledAtMs: number;
  // Every joined caller's progress callback.
  progressCallbacks: Set<(records: ClosedPosition[]) => void>;
  // Every joined caller's supersession check; the walk stops only when ALL say yes.
  supersededChecks: Set<() => boolean>;
  // Latest partial snapshot, replayed to late joiners so they paint at once.
  lastProgress: ClosedPosition[] | null;
};

// Shared walks by base key (login + scope + range + window size + loader identity).
const sharedPositionHistoryWalks = new Map<string, PositionHistoryWalkEntry[]>();

// Identity numbers for injected test loaders, so two different fakes never
// share a walk while the same fake used twice concurrently does.
const fetchWindowIdentityIds = new WeakMap<object, number>();
let nextFetchWindowIdentityId = 0;
const fetchWindowIdentityPart = (fetchWindow?: PositionHistoryOptions['fetchWindow']): string => {
  if (!fetchWindow) return '';
  let id = fetchWindowIdentityIds.get(fetchWindow);
  if (id === undefined) {
    nextFetchWindowIdentityId += 1;
    id = nextFetchWindowIdentityId;
    fetchWindowIdentityIds.set(fetchWindow, id);
  }
  return `fw-${id}`;
};

// The effective window budget a walk runs with, mirroring the defaults below.
const resolveEffectiveWalkMaxWindows = (options: PositionHistoryOptions): number => {
  if (Number.isFinite(options.maxWindows)) {
    return Math.max(1, Math.floor(options.maxWindows as number));
  }
  return Number.isFinite(options.from)
    ? POSITION_HISTORY_BOUNDED_MAX_WINDOWS
    : POSITION_HISTORY_MAX_WINDOWS;
};

/**
 * Builds the sharing key for one history walk: login, session scope, the
 * effective from/to range, the window size and the loader identity. A
 * missing range end joins other missing-end walks (their start "now" differs
 * by at most a second or two, and sharing the fresher-or-equal walk is the
 * point); a missing window budget is NOT part of the key — coverage is
 * matched by effective budget at join time instead.
 */
export function buildPositionHistoryWalkKey(
  login: number,
  options: PositionHistoryOptions = {},
): string {
  const fromPart = Number.isFinite(options.from) ? String(Math.floor(options.from as number)) : '';
  const toPart = Number.isFinite(options.to)
    ? String(Math.floor(options.to as number))
    : Number.isFinite(options.nowSeconds)
      ? String(Math.floor(options.nowSeconds as number))
      : 'now';
  const windowPart = Number.isFinite(options.windowSeconds)
    ? String(Math.floor(options.windowSeconds as number))
    : '';
  return [
    String(login),
    options.dedupScope ?? '',
    fromPart,
    toPart,
    windowPart,
    fetchWindowIdentityPart(options.fetchWindow),
  ].join('|');
}

/** Test seam: drops every shared walk (in-flight promises still settle for their callers). */
export function __resetPositionHistoryWalkSharingForTests(): void {
  sharedPositionHistoryWalks.clear();
}

// ---------------------------------------------------------------------------
// THE MAIN FUNCTION
// ---------------------------------------------------------------------------

/**
 * Closed-position history (backend contract v3, 6.4).
 *
 * `GET /positions/{login}/history?from&to&limit` returns the newest rows of
 * the window, at most one page (see `positionHistoryPageMayBeTruncated`).
 * Older gateways ignore `limit` and `offset`, so offset paging cannot be
 * relied on. The loader instead walks BACKWARDS in from/to time windows:
 * - bounded range (`from` given): windows cover [from, to] exactly;
 * - unbounded: 90-day windows until 2 consecutive empty windows or 8 windows;
 * - a window whose page may be truncated is split in half (recursively) so a
 *   busy period is not silently cut short;
 * - if the server ignores from/to (identical rows for different windows) the
 *   walk stops instead of looping.
 * Rows are deduplicated across windows. Positions closed by the new close
 * path may be missing here (BACKEND PENDING); the History screen fills them
 * from `entry_out` deals (derivedClosedPositions.ts).
 *
 * Simple words: this is the function the rest of the app calls. It gives back
 * every closed trade of the account (without duplicates) for the asked time
 * range. Trades closed through the newer close path may be missing here,
 * because that part of the backend is not finished yet ("BACKEND PENDING").
 * The History screen adds them from the closing ("entry_out") deals, see
 * src/features/history/derivedClosedPositions.ts.
 *
 *   login   : the trading account number.
 *   options : see PositionHistoryOptions above (every option may be left out).
 *
 * Throws PositionHistorySupersededError when a newer load replaced this one,
 * and a trading error when the server answers with an error.
 */
// Loads and deduplicates closed positions for `login` by walking backward across time windows.
async function walkPositionHistory(
  // Trading account login number to load history for.
  login: number,

  // Optional range, window size, progress, and test overrides (defaults to `{}`).
  options: PositionHistoryOptions = {},

// Resolves to the deduplicated array of `ClosedPosition` records ordered newest-window-first.
): Promise<ClosedPosition[]> {
  // ----- Settings: the caller's options, or the defaults -----
  // The loader for one window: a test's fake loader, or the real one.
  const fetchWindow = options.fetchWindow ?? fetchClosedHistoryWindow;

  // "Now" in whole seconds. (Date.now() counts milliseconds, so divide by 1000.)
  const nowSeconds = Math.floor(options.nowSeconds ?? Date.now() / 1000);

  // The window size in whole seconds, never smaller than 60 seconds.
  const windowSeconds = Math.max(
    // Enforce the 60-second minimum window width.
    MIN_SPLIT_WINDOW_SECONDS,

    // Round the configured or default 90-day window size down to whole seconds.
    Math.floor(options.windowSeconds ?? POSITION_HISTORY_WINDOW_SECONDS),

  // End of `windowSeconds` calculation.
  );

  // The oldest time to load (`from`), or null when the walk has no fixed start.
  const lowerBound = Number.isFinite(options.from) ? Math.floor(options.from as number) : null;

  // Scale default record and window caps under memory conservation so <=4 GB
  // devices avoid loading up to 5,000 closed positions into Hermes RAM at once.
  const conservingMemory = shouldConserveDeviceMemory();
  const memoryScale = conservingMemory ? getMemoryBudgetScale() : 1;
  const effectiveMaxRecords = conservingMemory
    ? Math.max(1_000, Math.round(POSITION_HISTORY_MAX_RECORDS * memoryScale))
    : POSITION_HISTORY_MAX_RECORDS;
  const defaultMaxWindows =
    lowerBound !== null
      ? POSITION_HISTORY_BOUNDED_MAX_WINDOWS
      : POSITION_HISTORY_MAX_WINDOWS;
  const effectiveDefaultMaxWindows = conservingMemory
    ? Math.max(2, Math.round(defaultMaxWindows * memoryScale))
    : defaultMaxWindows;

  // The most windows to load (never fewer than 1):
  const maxWindows = Math.max(
    // Always allow at least 1 window.
    1,

    // Round the chosen maximum window count down to a whole integer.
    Math.floor(
      // If the caller gave a finite `maxWindows`, use it.
      Number.isFinite(options.maxWindows)
        ? (options.maxWindows as number)

        // Otherwise use the bounded/unbounded window budget (scaled under memory conservation).
        : effectiveDefaultMaxWindows,

    // End of `Math.floor`.
    ),

  // End of `maxWindows` calculation.
  );

  // The end of the first window: the caller's `to`, or now.
  // It moves back in time after every window.
  let end = Number.isFinite(options.to) ? Math.floor(options.to as number) : nowSeconds;

  // ----- What is remembered during the walk -----
  // All rows found so far, without duplicates.
  const records: ClosedPosition[] = [];

  // The fingerprints of the rows already in `records`, to spot duplicates.
  const seenKeys = new Set<string>();

  // The fingerprints of whole pages seen so far, to spot a server that
  // ignores from/to.
  const seenSignatures = new Set<string>();

  // Becomes true once we notice that the server ignores the from/to times.
  let serverIgnoresRange = false;

  // Enforce a wall-clock budget for live gateway walks (or whenever explicitly configured).
  const walkStartedAtMs = Date.now();
  const wallClockBudgetMs = Number.isFinite(options.maxWallClockMs)
    ? Math.max(0, options.maxWallClockMs as number)
    : options.fetchWindow
      ? null
      : POSITION_HISTORY_DEFAULT_WALL_CLOCK_BUDGET_MS;
  const hasExceededWallClockBudget = (): boolean =>
    wallClockBudgetMs !== null && Date.now() - walkStartedAtMs >= wallClockBudgetMs;

  const windowRequestOptions =
    options.signal || Number.isFinite(options.timeoutMs)
      ? {
          ...(options.signal ? { signal: options.signal } : {}),
          ...(Number.isFinite(options.timeoutMs)
            ? { timeoutMs: Math.max(1_000, Math.floor(options.timeoutMs as number)) }
            : {}),
        }
      : undefined;

  // Stops the walk with PositionHistorySupersededError when a newer load has
  // replaced this one, or an AbortError when the caller's signal aborted.
  const stopIfSuperseded = () => {
    // Check `isSuperseded()` if provided, and throw immediately if this load was replaced.
    if (options.isSuperseded?.()) throw new PositionHistorySupersededError();
    if (options.signal?.aborted) {
      const abortError = new Error('Closed-position history request aborted.');
      abortError.name = 'AbortError';
      throw abortError;
    }

  // End of `stopIfSuperseded`.
  };

  /**
   * Loads ALL rows of one window [from, to]. When the page may have been cut
   * short, the window is split into two halves and the function calls itself
   * for each half (this is called "recursion").
   *
   *   depth : how many times this window was already split (0 = not yet).
   */
  // Recursively fetches `[from, to]`, splitting the time range in half whenever a page may be truncated.
  // A per-window `branchBudget` tracks leaf rows already collected within the current top-level window
  // (never shared across sequential outer windows, preventing double-counting with `records.length`).
  const collect = async (
    from: number,
    to: number,
    depth: number,
    branchBudget: { leafCount: number } = { leafCount: 0 },
  ): Promise<ClosedPosition[]> => {
    // Do not send a request for a load that was already replaced or aborted.
    stopIfSuperseded();

    // Stop fetching further splits once the in-memory record cap or wall-clock budget is reached.
    if (records.length + branchBudget.leafCount >= effectiveMaxRecords || hasExceededWallClockBudget()) return [];

    // Load the window from the server (or test fake).
    const rows = windowRequestOptions
      ? await fetchWindow(login, from, to, windowRequestOptions)
      : await fetchWindow(login, from, to);

    // Keep the rows as they are when ANY of these is true:
    if (
      // 1) The row count proves the page was not cut short by the server;
      !positionHistoryPageMayBeTruncated(rows.length) ||
      // 2) The time window is already 60 seconds or narrower;
      to - from <= MIN_SPLIT_WINDOW_SECONDS ||
      // 3) We have already split 8 levels deep (`MAX_SPLIT_DEPTH`);
      depth >= MAX_SPLIT_DEPTH ||
      // 4) Wall-clock budget has been exhausted.
      hasExceededWallClockBudget()
    ) {
      branchBudget.leafCount += rows.length;
      // Return the rows directly without splitting further.
      return rows;

    // End of base-case check.
    }

    // Viewport-first fast paint: when the very first busy window hits the page cap
    // and is about to split recursively, stream its newest rows right away so the
    // History viewport renders on request #1 instead of waiting for all split halves.
    if (
      depth === 0 &&
      records.length === 0 &&
      rows.length > 0 &&
      options.onProgress &&
      !options.isSuperseded?.()
    ) {
      options.onProgress(rows.slice());
    }

    // The page may be cut short: find the middle timestamp of `[from, to]` ...
    const mid = from + Math.floor((to - from) / 2);

    // Run newer half first at deeper recursion levels (depth >= 2) to bound fan-out and let
    // `branchBudget.leafCount` short-circuit the older half immediately without spawning up to
    // 2^8 concurrent requests. Keep depth 0-1 concurrent for fast initial fill.
    let newer: ClosedPosition[];
    let older: ClosedPosition[];
    if (depth >= 2) {
      newer = await collect(mid + 1, to, depth + 1, branchBudget);
      older =
        serverIgnoresRange ||
        records.length + branchBudget.leafCount >= effectiveMaxRecords ||
        hasExceededWallClockBudget()
          ? []
          : await collect(from, mid, depth + 1, branchBudget);
    } else {
      const newerPromise = collect(mid + 1, to, depth + 1, branchBudget);
      const olderPromise =
        serverIgnoresRange ||
        records.length + branchBudget.leafCount >= effectiveMaxRecords
          ? Promise.resolve<ClosedPosition[]>([])
          : collect(from, mid, depth + 1, branchBudget);
      newerPromise.catch(() => undefined);
      olderPromise.catch(() => undefined);
      [newer, older] = await Promise.all([newerPromise, olderPromise]);
    }

    // While loading those halves we found out that the server ignores from/to:
    // splitting cannot help, so keep the rows we already have.
    if (serverIgnoresRange) return rows;

    // Compute the fingerprint of the parent page that was split.
    const parentSignature = pageSignature(rows);

    // Check whether both non-overlapping halves returned the exact same rows as the parent window.
    if (
      // Newer half has the exact same page signature as the parent ...
      pageSignature(newer) === parentSignature &&
      // ... and older half also has the exact same page signature as the parent.
      pageSignature(older) === parentSignature
    ) {
      // Both disjoint halves returned the parent's capped rows: the server is
      // ignoring from/to, so splitting further cannot help.
      // (Simple words: two halves that do not overlap cannot hold the same
      // rows, unless the server ignores the times we send.)
      serverIgnoresRange = true;

      // Return the parent rows once and stop splitting.
      return rows;

    // End of server-ignores-range check.
    }

    // Stop retaining the older split once the newer rows already fill the record cap.
    if (records.length + newer.length >= effectiveMaxRecords) return newer;

    // Normal case: return the rows of both halves combined, newer half first.
    return [...newer, ...older];

  // End of `collect`.
  };

  // ----- The walk: one window after another, going back in time -----
  // How many empty windows came one after another.
  let emptyStreak = 0;

  // Walk backward for up to `maxWindows` windows.
  for (let windowIndex = 0; windowIndex < maxWindows; windowIndex += 1) {
    // Stop fetching further windows once the in-memory record cap or wall-clock budget is reached.
    if (records.length >= effectiveMaxRecords || hasExceededWallClockBudget()) break;

    // With a `from` date: stop once the windows have moved past it.
    if (lowerBound !== null && end < lowerBound) break;

    // This window's start: `windowSeconds` before its end, but never before
    // the `from` date (when there is one).
    const start = lowerBound !== null

      // Clamp the start to `lowerBound` so we do not fetch earlier than `options.from`.
      ? Math.max(lowerBound, end - windowSeconds)

      // Unbounded walk: step back by a full `windowSeconds`.
      : end - windowSeconds;

    // Load every row of this window (splitting it when needed).
    const rows = await collect(start, end, 0);

    // Replaced while this window was in flight: report neither progress nor a result.
    stopIfSuperseded();

    // A page that we already saw in an earlier window means the server sends
    // the same rows whatever times we ask for: it ignores from/to.
    if (rows.length > 0) {
      // Build the whole-page fingerprint for this window's rows.
      const signature = pageSignature(rows);

      // If an earlier window already produced this exact same page signature ...
      if (seenSignatures.has(signature)) {
        // ... mark that the server is ignoring `from`/`to` parameters.
        serverIgnoresRange = true;

      // End of duplicate-page check.
      }

      // Remember this page signature for future windows.
      seenSignatures.add(signature);

    // End of non-empty window signature check.
    }

    // Track whether this window contributed at least one brand-new row.
    let addedInWindow = false;

    // Add the rows that are new, and skip the duplicates, stopping once the cap is reached.
    for (let index = 0; index < rows.length; index += 1) {
      if (records.length >= effectiveMaxRecords) break;
      const record = rows[index];
      const key = buildClosedHistoryRecordKey(record, index);
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        records.push(record);
        addedInWindow = true;
      }
    }

    // Report the rows found so far. `records.slice()` hands over a COPY of
    // the list, so later additions do not change what the caller received.
    if (addedInWindow && options.onProgress) {
      // Send a shallow copy of all records collected so far to the caller's progress callback.
      options.onProgress(records.slice());

    // End of progress notification.
    }

    // The server ignores from/to: more windows would only repeat the same rows.
    if (serverIgnoresRange) break;

    // Count the empty windows in a row (a window with rows resets it to 0).
    emptyStreak = rows.length === 0 ? emptyStreak + 1 : 0;

    // Without a `from` date: stop after 2 empty windows in a row.
    if (lowerBound === null && emptyStreak >= POSITION_HISTORY_EMPTY_WINDOW_STOP) break;

    // Windows are inclusive on both ends; step past `start` so a close at the
    // boundary is fetched once.
    // (Simple words: the next window ends 1 second before this one started,
    // so no second is loaded twice and no second is skipped.)
    end = start - 1;

  // End of window walk loop.
  }

  // All unique rows, in the order they were found (newer windows first), capped at the newest records.
  return records.length > effectiveMaxRecords ? records.slice(0, effectiveMaxRecords) : records;

// End of `getPositionHistory`.
}

/**
 * Closed-position history with cross-screen walk sharing.
 *
 * Chart markers, the History screen, the Server Journal and the background
 * trade-history prewarm can all ask for the same account/range in the same
 * second. Each used to fire its own multi-window walk (and the gateway
 * journals every window request). Concurrent callers now join ONE in-flight
 * walk when an existing walk's window budget covers theirs: progress is
 * fanned out to every joiner, the walk stops only when every joiner has
 * been superseded, and a caller arriving within
 * POSITION_HISTORY_DEDUP_COALESCE_MS of the walk settling reuses its rows.
 * A caller whose budget exceeds every running walk starts its own. Callers
 * with an abort signal never share (their cancellation stays private).
 */
export async function getPositionHistory(
  login: number,
  options: PositionHistoryOptions = {},
): Promise<ClosedPosition[]> {
  if (options.signal) {
    return walkPositionHistory(login, options);
  }

  const key = buildPositionHistoryWalkKey(login, options);
  const effectiveMaxWindows = resolveEffectiveWalkMaxWindows(options);
  const nowMs = Date.now();

  // Drop expired settled entries, then pick the smallest running walk whose
  // coverage meets this caller's budget.
  const existing = (sharedPositionHistoryWalks.get(key) ?? []).filter(
    (entry) => entry.settledAtMs === 0 || nowMs - entry.settledAtMs <= POSITION_HISTORY_DEDUP_COALESCE_MS,
  );
  let entry = existing
    .filter((candidate) => candidate.effectiveMaxWindows >= effectiveMaxWindows)
    .sort((a, b) => a.effectiveMaxWindows - b.effectiveMaxWindows)[0];

  const isNewEntry = !entry;
  if (!entry) {
    entry = {
      effectiveMaxWindows,
      promise: null,
      settledAtMs: 0,
      progressCallbacks: new Set(),
      supersededChecks: new Set(),
      lastProgress: null,
    };
  }

  // Register this caller's callbacks BEFORE starting a new walk: the walk's
  // first supersession check runs synchronously, and a caller that is
  // already superseded must stop it before its first request.
  if (options.onProgress) {
    entry.progressCallbacks.add(options.onProgress);
    if (entry.lastProgress) {
      try {
        options.onProgress(entry.lastProgress);
      } catch {
        // A throwing progress handler must not break the shared walk.
      }
    }
  }
  if (options.isSuperseded) {
    entry.supersededChecks.add(options.isSuperseded);
  }

  if (isNewEntry) {
    const sharedEntry = entry;
    const promise = walkPositionHistory(login, {
      ...options,
      onProgress: (records) => {
        sharedEntry.lastProgress = records;
        for (const callback of [...sharedEntry.progressCallbacks]) {
          try {
            callback(records);
          } catch {
            // One joiner's progress handler must not break the shared walk.
          }
        }
      },
      isSuperseded: () => sharedEntry.supersededChecks.size > 0
        && [...sharedEntry.supersededChecks].every((check) => {
          try {
            return check();
          } catch {
            return false;
          }
        }),
    });
    sharedEntry.promise = promise;
    existing.push(sharedEntry);
    sharedPositionHistoryWalks.set(key, existing);
    // Success keeps the entry for the brief coalescing window; failure never does.
    promise.then(
      () => {
        sharedEntry.settledAtMs = Date.now();
      },
      () => {
        const entries = sharedPositionHistoryWalks.get(key);
        if (entries) {
          sharedPositionHistoryWalks.set(
            key,
            entries.filter((candidate) => candidate !== sharedEntry),
          );
        }
      },
    );
  }

  return entry.promise as Promise<ClosedPosition[]>;
}
