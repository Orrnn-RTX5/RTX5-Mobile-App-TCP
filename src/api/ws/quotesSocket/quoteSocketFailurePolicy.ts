/**
 * ============================================================================
 * FILE: quoteSocketFailurePolicy.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It holds the rules the live price socket follows when something goes
 *   wrong. It answers three questions:
 *     1. The socket closed. What kind of failure is that?
 *     2. No message came for some time. What should we do about the silence?
 *     3. Is the market open for the symbols we watch? Silence while the
 *        market is closed is normal and needs no reconnect.
 *
 * WHY WE NEED IT
 *   The price feed (the server address that ends in /ws/feed) needs no login
 *   token. So a close can never mean "your login is wrong". Every close is a
 *   normal network problem, and the fix is to try again a bit later.
 *   The server also sends no "I am still here" messages. A quiet symbol, a
 *   weekend or a closed market can give a long silence. If we reconnected
 *   after every short silence, we would throw away a healthy socket for
 *   nothing. These rules keep that balance in one small place that is easy
 *   to test.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket in this folder). Its
 *     watchdog timer asks the silence rule every few seconds, and it asks the
 *     market rule before a silence reconnect.
 *   - The test file with the same name checks every rule.
 *
 * HOW IT WORKS (step by step)
 *   1. Any close of the socket is called a "transport" failure. The socket
 *      then tries again with backoff.
 *   2. The watchdog measures how long no message has arrived:
 *        - 8 seconds or less   -> do nothing.
 *        - more than 8 seconds -> show prices as stale (grey), keep the socket.
 *        - 60 seconds or more  -> check the market, and reconnect only if it
 *                                 is open.
 *   3. The market check reads the market status list from the server. Only a
 *      clear "closed" for every matching symbol blocks the reconnect. If the
 *      answer is missing or unclear, we act as if the market is open.
 *
 * WORDS YOU WILL SEE
 *   - close code    : a number the socket gives when it closes (1000, 1006, ...).
 *   - transport     : the network connection itself (not the login).
 *   - backoff       : waiting a little longer before each new retry.
 *   - stale         : old. A stale price is greyed out because it may be out
 *                     of date.
 *   - silence       : a time in which no message at all came from the server.
 *   - market status : a list from the server that says, for each symbol, if
 *                     prices and trading are open or closed right now.
 *   - ms            : milliseconds (1000 ms = 1 second).
 */
/**
 * Close/silence policy for the `/ws/feed` quote socket (Backend Contract v3).
 *
 * The feed needs no token, so there is no authentication failure to latch:
 * every close (including 1008/4001/4401/4403, a pre-open 401 and an HTTP 503
 * while the server restarts) is a transport failure retried with backoff.
 *
 * The server sends no heartbeat data frames and quiet symbols can be silent
 * for long stretches (market closed, weekends). Silence therefore only marks
 * prices stale; a reconnect needs 60 s of silence while the market is open.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The shape of one row in the market status list from the server.
// "import type" brings in only the type; no code is loaded at run time.
import type { MarketStatusDTO } from '../../marketStatus';

// Two helpers that clean a symbol name (upper case, no spaces, no slashes),
// so the same symbol written in two ways still gives the same text.
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../../../domain/symbols';

// ----------------------------------------------------------------------------
// SECTION 2: TYPES AND TIME LIMITS
// ----------------------------------------------------------------------------

// The only kind of failure the price socket knows. It means "a network
// problem", and the answer to a network problem is to try again later.
export type QuoteSocketFailureCategory = 'transport';

// The facts we know about one socket close.
export type QuoteSocketCloseDetails = Readonly<{
  // The close code number, when the socket gave one.
  code?: number;

  // The close reason text. It can be empty or missing.
  reason?: string | null;

  // True when the socket had opened before it closed.
  // False when it failed during the very first connect.
  didOpen: boolean;
}>;

// Silence limit 1: 8 seconds without any message. After that the prices are
// shown as stale (grey), but the socket stays open.
/** After this much silence prices are shown stale; the socket stays open. */
export const QUOTE_WS_SILENT_STALE_MS = 8_000;

// Silence limit 2: 60 seconds without any message. After that we check the
// market, and we reconnect only when the market is open.
/** Silence needed (with the market open) before a silence reconnect. */
export const QUOTE_WS_SILENT_RECONNECT_MS = 60_000;

// ----------------------------------------------------------------------------
// SECTION 3: WHAT KIND OF FAILURE IS A CLOSE?
// On this feed every close has the same answer: it is a network problem.
// ----------------------------------------------------------------------------

// Input: the facts about one close. Output: the kind of failure.
// The answer is always the same, so the input is not read. The underscore at
// the start of its name says "not used on purpose". The input is still kept
// so callers and tests pass the close facts, and the rule can grow later
// without changing the callers.
/** Every quote-socket close is retried with the normal transport backoff. */
export const classifyQuoteSocketClose = (
  // The facts about the close (not used today, see above).
  _details: QuoteSocketCloseDetails,

  // The answer is always the word transport: retry with backoff.
): QuoteSocketFailureCategory => 'transport';

// ----------------------------------------------------------------------------
// SECTION 4: WHAT TO DO ABOUT SILENCE?
// The watchdog of the live price socket calls this rule every few seconds.
// ----------------------------------------------------------------------------

// The three possible answers of the silence rule:
//   none                        -> all is fine, do nothing.
//   mark_stale                  -> show prices as stale, keep the socket open.
//   check_market_then_reconnect -> ask if the market is open; if yes, reconnect.
export type QuoteSocketSilenceAction = 'none' | 'mark_stale' | 'check_market_then_reconnect';

// Input: how many milliseconds passed since the last message from the server.
// Output: one of the three answers above.
export const decideQuoteSocketSilenceAction = (silentForMs: number): QuoteSocketSilenceAction => {
  // A broken number (NaN or Infinity), or a silence of 8 seconds or less:
  // nothing to do. Short pauses between prices are normal.
  if (!Number.isFinite(silentForMs) || silentForMs <= QUOTE_WS_SILENT_STALE_MS) {
    // Tell the watchdog to do nothing.
    return 'none';
  }

  // The silence is longer than 8 seconds. At 60 seconds or more, ask for the
  // market check (and maybe a reconnect). Below that, only grey the prices.
  return silentForMs >= QUOTE_WS_SILENT_RECONNECT_MS ? 'check_market_then_reconnect' : 'mark_stale';
};

// ----------------------------------------------------------------------------
// SECTION 5: IS THE MARKET OPEN FOR OUR SYMBOLS?
// A long silence is only a problem while the market is open. When the market
// is closed, no prices come, and that is expected.
// ----------------------------------------------------------------------------

// Gives every cleaned way to write one symbol, so a status row and a
// subscribed symbol still match when they are written a little differently.
// The Set removes doubles, and empty text is dropped.
const symbolKeys = (symbol: string): string[] =>
  Array.from(new Set([normalizeQuoteSymbolKey(symbol), normalizeSymbol(symbol)].filter(Boolean)));

// Input: the market status rows from the server (or nothing, when that request
// failed) and the symbols the socket watches. Output: true when a silence
// reconnect is allowed.
/**
 * True when `/market/status` shows any of the subscribed symbols open, or when
 * the status is unknown (request failed, no matching rows, no open/closed
 * evidence). Only explicit "closed" evidence for every matched symbol blocks a
 * silence reconnect.
 */
export const isMarketOpenForSymbols = (
  // The status rows. Only four fields of each row are needed here. It is null
  // or undefined when the status request failed.
  statuses: readonly Pick<MarketStatusDTO, 'symbol' | 'status' | 'quote_open' | 'trade_open'>[] | null | undefined,

  // The symbols the socket is subscribed to right now.
  symbols: Iterable<string>,
): boolean => {
  // No status at all: we cannot know, so we answer "open". A reconnect that
  // was not needed costs little; a missed one could leave prices frozen.
  if (!statuses || statuses.length === 0) return true;

  // One set with every cleaned spelling of every subscribed symbol.
  const wanted = new Set(Array.from(symbols).flatMap(symbolKeys));

  // Keep only the status rows that belong to one of our symbols.
  const matched = statuses.filter((row) => symbolKeys(row.symbol).some((key) => wanted.has(key)));

  // No row for any of our symbols: unknown again, so we answer "open".
  if (matched.length === 0) return true;

  // Remembers if we saw at least one row that clearly says "closed".
  let sawClosed = false;

  // Look at each matching row, one after the other.
  for (const row of matched) {
    // Unverified backend fallback (`"instrument unavailable"` / `"schedule unavailable"` with no
    // `session_close`) must fail open so missing schedules never suppress WS reconnects.
    const rowRecord = row as { message?: unknown; session_close?: unknown };
    const isUnavailableFallback =
      typeof rowRecord.message === 'string' &&
      /^\s*(?:instrument|schedule)\s+unavailable\s*$/i.test(rowRecord.message) &&
      !(typeof rowRecord.session_close === 'number' && Number.isFinite(rowRecord.session_close) && rowRecord.session_close > 0);
    if (isUnavailableFallback) return true;

    // Any clear sign of "open" (prices open, trading open, or status open)
    // for ANY one symbol is enough: the market is open, reconnect is allowed.
    if (row.quote_open === true || row.trade_open === true || row.status === 'open') return true;

    // A clear sign of "closed" for this symbol: remember it, keep looking.
    if (row.quote_open === false || row.trade_open === false || row.status === 'closed') {
      // Note that we saw a closed symbol.
      sawClosed = true;
    } else {
      // This row has neither an open sign nor a closed sign.
      // No evidence for this symbol: unknown is treated as open.
      return true;
    }
  }

  // We only get here when every matching row clearly said "closed". Then the
  // answer is false: the market is closed and the silence is expected.
  return !sawClosed;
};
