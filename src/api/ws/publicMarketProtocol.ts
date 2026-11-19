/**
 * ============================================================================
 * FILE: publicMarketProtocol.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A guest (a user who is not logged in) can still see live prices and live
 *   candles from the public market sockets of the chosen broker. This file
 *   holds three small helpers that speak the "language" (the protocol) of
 *   those public sockets:
 *     1. Build the name of a candle channel for one symbol and timeframe.
 *     2. Read a candle socket answer and list the channels the server
 *        accepted.
 *     3. Read a price socket answer and list which symbols were accepted and
 *        which were rejected.
 *
 * WHY WE NEED IT
 *   The server answers a subscribe request with a short "yes" or "no"
 *   message. Different server versions use slightly different field names
 *   for that answer. Keeping the reading rules in one place means the socket
 *   code stays simple, and the rules can be tested on their own.
 *
 * WHO USES THIS FILE
 *   - publicMarketSocketCore.ts : the guest market socket service. It builds
 *     candle channel names with helper 1 and reads server answers with
 *     helpers 2 and 3.
 *
 * HOW IT WORKS
 *   All three are pure functions: a value goes in, an answer comes out. They
 *   do not open sockets, do not store anything and do not read the clock.
 *
 * WORDS YOU WILL SEE
 *   - channel     : a named topic on a socket, like a radio station. Example:
 *                   candles, then the symbol, then the timeframe, joined by dots.
 *   - symbol      : the short name of a market, like EURUSD.
 *   - timeframe   : the length of one candle, like M1 (one minute).
 *   - payload     : the content of one message from the server.
 *   - ack         : short for "acknowledgment": the server says "yes, done".
 *   - subscribe   : ask the server to start sending updates for a topic.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Turns any way of writing a timeframe (for example "1m") into the one
// standard spelling the server expects (for example "M1"). The "strict"
// version refuses names it does not know.
import { normalizeTimeframeStrict } from '../../domain/candles/core/candles';

// ----------------------------------------------------------------------------
// SECTION 2: BUILD A CANDLE CHANNEL NAME
// ----------------------------------------------------------------------------

// Builds the channel name for one symbol and one timeframe: the word
// candles, then the symbol, then the standard timeframe, joined by dots.
// The symbol is used exactly as given, so a symbol that has dots inside it
// (a broker suffix) keeps those dots.
export const candleChannel = (symbol: string, timeframe: string) => `candles.${symbol}.${normalizeTimeframeStrict(timeframe)}`;

// ----------------------------------------------------------------------------
// SECTION 3: READ A CANDLE SOCKET ANSWER
// Returns the list of candle channels that the server confirmed. An empty
// list means "this message is not a confirmation" or "the server said no".
// ----------------------------------------------------------------------------

export function acknowledgedChannels(payload: any): string[] {
  // Stop with an empty list when one of these is true:
  //   - the message kind (read from the type field, or else the action field)
  //     is not one of the three known "confirmed" words,
  //   - the message says success is false,
  //   - the message carries an error.
  // Only a clear and positive answer may mark a channel as confirmed.
  if (!['subscribed', 'subscribe_ack', 'ack'].includes(payload?.type ?? payload?.action) || payload?.success === false || payload?.error) return [];

  // The server may name many channels in a list, or one channel in a single
  // field. If there is a list, keep only the entries that are text. Else, if
  // there is one text channel, return it inside a list. Else return nothing.
  return Array.isArray(payload.channels) ? payload.channels.filter((channel: unknown) => typeof channel === 'string') : typeof payload.channel === 'string' ? [payload.channel] : [];
}

// ----------------------------------------------------------------------------
// SECTION 4: READ A PRICE (QUOTE) SOCKET ANSWER
// Returns the symbols the server accepted and the symbols it rejected.
// Returns null when the message is not a subscribe answer at all (for
// example a price update or a reply to a ping). The caller then treats the
// message as normal data.
// ----------------------------------------------------------------------------

export function quoteAcknowledgment(payload: any): { accepted: string[]; rejected: string[] } | null {
  // Only these three message kinds are subscribe answers. For any other kind
  // return null, which means "not an answer, look at it as data".
  if (!['subscribed', 'subscribe_ack', 'subscription_ack'].includes(payload?.type)) return null;

  // A small helper: if the value is a list, keep only its text entries.
  // If the value is not a list, give back an empty list.
  const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

  // Build the answer. The accepted list is read from the first field that
  // exists among three possible names (accepted, subscribed, symbols). The
  // rejected list is read from rejected, or else from invalid symbols.
  return { accepted: strings(payload.accepted ?? payload.subscribed ?? payload.symbols), rejected: strings(payload.rejected ?? payload.invalid_symbols) };
}
