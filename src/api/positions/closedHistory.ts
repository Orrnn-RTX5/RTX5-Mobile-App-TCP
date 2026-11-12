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
  assignNumberAlias, // Copy a number to its standard field name.
  assignTimestampAlias, // Copy a time value to its standard field name.
  isJsonRecord, // Is this value a plain object?
  pickArrayPayload, // Find the list of rows inside a server answer.
  pickString, // First usable text found under several possible names.
} from './payloadHelpers';
// Shapes of the data (types.ts).
import type { ClosedPosition, JsonRecord } from './types';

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
function normalizeClosedHistoryRecord(record: unknown): ClosedPosition | null {
  // A row that is not a plain object cannot be used.
  if (!isJsonRecord(record)) {
    return null;
  }

  // Start from a copy of the row, so the original object is never changed.
  const normalized: JsonRecord = { ...record };
  // Read the symbol, the side and the comment, trying several possible names.
  const symbol = pickString(record, ['symbol', 'Symbol', 'instrument', 'name']);
  const side = pickString(record, ['side', 'type', 'order_type', 'action', 'cmd']);
  const comment = pickString(record, ['comment', 'reason', 'description']);

  // Store the symbol under its standard name, when one was found.
  if (symbol) {
    normalized.symbol = symbol;
  }
  // Turn the side into exactly "buy" or "sell".
  if (side) {
    // Compare in lower case, so "SELL", "Sell" and "sell" are all the same.
    const sideLower = side.toLowerCase();
    // "sell" is tested first. Any text that contains "sell" (for example
    // "SELL_LIMIT") becomes "sell"; any text that contains "buy" becomes "buy".
    if (sideLower.includes('sell')) {
      normalized.side = 'sell';
    } else if (sideLower.includes('buy')) {
      normalized.side = 'buy';
    }
    // When neither word is found (for example the number 0 or 1), the `side`
    // field is not changed.
  }
  // Store the comment under its standard name, when one was found.
  if (comment) {
    normalized.comment = comment;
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
function buildClosedHistoryRecordKey(record: ClosedPosition, fallbackIndex: number): string {
  // Look at the row as a plain object, so that any field can be read.
  const source = record as unknown as JsonRecord;
  // The fields that together describe one trade.
  const parts = [
    source.ticket,
    source.position_ticket,
    source.order_ticket,
    source.deal_ticket,
    source.id,
    source.symbol,
    source.side,
    source.time_close,
    source.time_done,
    source.closed_at,
    source.time_update,
    source.time_create,
    source.volume,
    source.price_open,
    source.price_close,
    source.profit,
  ]
    // Turn each value into trimmed text; a missing value becomes "".
    .map((value) => (value === undefined || value === null ? '' : String(value).trim()))
    // Drop the empty texts. (`filter(Boolean)` keeps only non-empty values.)
    .filter(Boolean);

  // Join the parts with "|". A row without any usable field gets the text
  // "closed-history-<index>" instead.
  return parts.length > 0 ? parts.join('|') : `closed-history-${fallbackIndex}`;
}

// ---------------------------------------------------------------------------
// PAGE SIZES AND WINDOW SETTINGS
// ---------------------------------------------------------------------------

/** Page size of a gateway that ignores `limit`. */
export const POSITION_HISTORY_ROW_CAP = 500;
/** The largest page a gateway serves when it honours `limit`. */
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
export const positionHistoryPageMayBeTruncated = (count: number): boolean =>
  count === POSITION_HISTORY_ROW_CAP || count >= POSITION_HISTORY_PAGE_LIMIT;

/** The size of one time window: 90 days, in seconds (90 x 24 h x 60 min x 60 s). */
export const POSITION_HISTORY_WINDOW_SECONDS = 90 * 24 * 60 * 60;
/**
 * Unbounded walks stop after ~2 years of 90-day windows.
 * (8 windows x 90 days = 720 days. "Unbounded" = no `from` date was given.)
 */
export const POSITION_HISTORY_MAX_WINDOWS = 8;
/** Unbounded walks stop after this many consecutive empty windows. */
export const POSITION_HISTORY_EMPTY_WINDOW_STOP = 2;
// A window of 60 seconds or less is never split again.
const MIN_SPLIT_WINDOW_SECONDS = 60;
// A window is split at most 8 levels deep (so into at most 2^8 = 256 pieces).
const MAX_SPLIT_DEPTH = 8;

/**
 * Options for getPositionHistory. Every option may be left out.
 */
export type PositionHistoryOptions = Readonly<{
  /** Range start, unix seconds. Omitted = walk back until empty windows. */
  from?: number;
  /** Range end, unix seconds. Omitted = now. */
  to?: number;
  /**
   * The most windows to load. When left out: 8 without a `from` date, and no
   * fixed maximum with a `from` date (the walk then ends at `from`).
   */
  maxWindows?: number;
  /** The size of one window in seconds. Default: 90 days. Never below 60 seconds. */
  windowSeconds?: number;
  /** What "now" is, in Unix seconds. Tests set it so their results never change. */
  nowSeconds?: number;
  /**
   * Test seam; defaults to the authenticated gateway request.
   * (Simple words: tests pass in a fake loader here, so no server is needed.)
   */
  fetchWindow?: (login: number, from: number, to: number) => Promise<ClosedPosition[]>;
  /**
   * Optional progressive callback invoked as each non-empty window resolves.
   * (Simple words: it receives ALL rows found so far, every time a window
   * adds new rows, so a screen can show results before the walk is done.)
   */
  onProgress?: (records: ClosedPosition[]) => void;
  /**
   * Returns true once a newer load has replaced this one. The walk then stops
   * before its next request and reports nothing further: a replaced load must
   * not keep requesting windows, and its older rows must not overwrite the
   * newer load's result through `onProgress`.
   */
  isSuperseded?: () => boolean;
}>;

/**
 * Rejection of a walk that stopped because a newer load replaced it.
 *
 * Simple words: the error thrown when a newer history load has replaced this
 * one. It tells the caller: "this result is out of date, do not use it".
 */
export class PositionHistorySupersededError extends Error {
  constructor() {
    super('Closed-position history load was replaced by a newer one.'); // The error message.
    this.name = 'PositionHistorySupersededError'; // The name shown in logs.
  }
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
async function fetchClosedHistoryWindow(
  login: number,
  from: number,
  to: number,
): Promise<ClosedPosition[]> {
  // Build the query part of the address from three values: from, to, and the
  // biggest page size. It becomes "from=...&to=...&limit=1000".
  const params = new URLSearchParams({
    from: String(from),
    to: String(to),
    limit: String(POSITION_HISTORY_PAGE_LIMIT),
  });
  // Send the request, for example:
  // GET /positions/200074/history?from=1782000000&to=1790000000&limit=1000
  const response = await apiClient(`/positions/${login}/history?${params.toString()}`);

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
  }

  // Read the answer body as JSON.
  const json = await response.json();
  // Find the list of rows inside the answer (it may be wrapped in an object).
  const rows = pickArrayPayload(json);
  // No list found: treat it as "no trades in this window".
  if (!rows) return [];
  return rows
    // Tidy up every row ...
    .map(normalizeClosedHistoryRecord)
    // ... and drop the rows that could not be used (they became null).
    .filter((record): record is ClosedPosition => record !== null);
}

/**
 * A "fingerprint" of a whole page: the fingerprints of all its rows, one per
 * line. Two pages with the same signature hold the same rows in the same
 * order. It is used to notice a server that ignores the from/to times (such a
 * server sends the same page for every window).
 */
const pageSignature = (rows: ClosedPosition[]): string =>
  rows.map((record, index) => buildClosedHistoryRecordKey(record, index)).join('\n');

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
export async function getPositionHistory(
  login: number,
  options: PositionHistoryOptions = {},
): Promise<ClosedPosition[]> {
  // ----- Settings: the caller's options, or the defaults -----
  // The loader for one window: a test's fake loader, or the real one.
  const fetchWindow = options.fetchWindow ?? fetchClosedHistoryWindow;
  // "Now" in whole seconds. (Date.now() counts milliseconds, so divide by 1000.)
  const nowSeconds = Math.floor(options.nowSeconds ?? Date.now() / 1000);
  // The window size in whole seconds, never smaller than 60 seconds.
  const windowSeconds = Math.max(
    MIN_SPLIT_WINDOW_SECONDS,
    Math.floor(options.windowSeconds ?? POSITION_HISTORY_WINDOW_SECONDS),
  );
  // The oldest time to load (`from`), or null when the walk has no fixed start.
  const lowerBound = Number.isFinite(options.from) ? Math.floor(options.from as number) : null;
  // The most windows to load (never fewer than 1):
  //  - the caller's number, when one was given;
  //  - otherwise, with a `from` date: no fixed maximum (the walk ends at `from`);
  //  - otherwise: 8 windows (about 2 years).
  const maxWindows = Math.max(
    1,
    Math.floor(
      Number.isFinite(options.maxWindows)
        ? (options.maxWindows as number)
        : lowerBound !== null
          ? Number.MAX_SAFE_INTEGER
          : POSITION_HISTORY_MAX_WINDOWS,
    ),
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
  // Stops the walk with PositionHistorySupersededError when a newer load has
  // replaced this one. (`?.()` calls the function only when one was given.)
  const stopIfSuperseded = () => {
    if (options.isSuperseded?.()) throw new PositionHistorySupersededError();
  };

  /**
   * Loads ALL rows of one window [from, to]. When the page may have been cut
   * short, the window is split into two halves and the function calls itself
   * for each half (this is called "recursion").
   *
   *   depth : how many times this window was already split (0 = not yet).
   */
  const collect = async (from: number, to: number, depth: number): Promise<ClosedPosition[]> => {
    // Do not send a request for a load that was already replaced.
    stopIfSuperseded();
    // Load the window.
    const rows = await fetchWindow(login, from, to);
    // Keep the rows as they are when ANY of these is true:
    //  - the page is surely complete (see positionHistoryPageMayBeTruncated);
    //  - the window is already 60 seconds or shorter;
    //  - the window was already split 8 levels deep.
    if (
      !positionHistoryPageMayBeTruncated(rows.length) ||
      to - from <= MIN_SPLIT_WINDOW_SECONDS ||
      depth >= MAX_SPLIT_DEPTH
    ) {
      return rows;
    }
    // The page may be cut short: find the middle of the window ...
    const mid = from + Math.floor((to - from) / 2);
    // ... and load the NEWER half first: [mid + 1, to].
    const newer = await collect(mid + 1, to, depth + 1);
    // While loading that half we found out that the server ignores from/to:
    // splitting cannot help, so keep the rows we already have.
    if (serverIgnoresRange) return rows;
    // Load the OLDER half: [from, mid].
    const older = await collect(from, mid, depth + 1);
    // The fingerprint of the page that was split.
    const parentSignature = pageSignature(rows);
    if (
      pageSignature(newer) === parentSignature &&
      pageSignature(older) === parentSignature
    ) {
      // Both disjoint halves returned the parent's capped rows: the server is
      // ignoring from/to, so splitting further cannot help.
      // (Simple words: two halves that do not overlap cannot hold the same
      // rows, unless the server ignores the times we send.)
      serverIgnoresRange = true;
      return rows;
    }
    // Normal case: the rows of both halves together, the newer half first.
    return [...newer, ...older];
  };

  // ----- The walk: one window after another, going back in time -----
  // How many empty windows came one after another.
  let emptyStreak = 0;
  for (let windowIndex = 0; windowIndex < maxWindows; windowIndex += 1) {
    // With a `from` date: stop once the windows have moved past it.
    if (lowerBound !== null && end < lowerBound) break;
    // This window's start: `windowSeconds` before its end, but never before
    // the `from` date (when there is one).
    const start = lowerBound !== null
      ? Math.max(lowerBound, end - windowSeconds)
      : end - windowSeconds;
    // Load every row of this window (splitting it when needed).
    const rows = await collect(start, end, 0);
    // Replaced while this window was in flight: report neither progress nor a result.
    stopIfSuperseded();

    // A page that we already saw in an earlier window means the server sends
    // the same rows whatever times we ask for: it ignores from/to.
    if (rows.length > 0) {
      const signature = pageSignature(rows);
      if (seenSignatures.has(signature)) {
        serverIgnoresRange = true;
      }
      seenSignatures.add(signature);
    }

    // Add the rows that are new, and skip the duplicates.
    let addedInWindow = false;
    rows.forEach((record, index) => {
      // The row's fingerprint.
      const key = buildClosedHistoryRecordKey(record, index);
      // Not seen before: remember the fingerprint and keep the row.
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        records.push(record);
        addedInWindow = true;
      }
    });

    // Report the rows found so far. `records.slice()` hands over a COPY of
    // the list, so later additions do not change what the caller received.
    if (addedInWindow && options.onProgress) {
      options.onProgress(records.slice());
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
  }

  // All unique rows, in the order they were found (newer windows first).
  return records;
}
