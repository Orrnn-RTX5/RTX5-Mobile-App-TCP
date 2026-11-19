/**
 * ============================================================================
 * FILE: candleSubscriptions.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It describes the wish "send me live candles for this symbol and this
 *   timeframe", and it turns that wish into the exact messages the server
 *   understands.
 *
 * WHY WE NEED IT
 *   The chart must move while the market moves. The live price socket can
 *   also stream candles, but only after we ask for them, with one message
 *   for each symbol and timeframe. Two things can go wrong when asking:
 *     - the app writes timeframes one way (M1, H1) and the server another
 *       way (1m, 1h), so the name must be translated;
 *     - two screens can ask for the same candles, and the server must not
 *       get the same request twice.
 *   The helpers here solve both problems in one place.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket in this folder).
 *
 * HOW IT WORKS (step by step)
 *   1. A screen asks the socket for live candles of a symbol and timeframe.
 *   2. The "create" helper cleans both values and builds a small record
 *      with a unique key. If the server cannot stream that timeframe (for
 *      example week or month), it answers "nothing" and no request is made.
 *   3. The socket keeps these records while the screens need them.
 *   4. When the socket talks to the server, the "build" helper turns the
 *      records into subscribe or unsubscribe messages and skips duplicates.
 *
 * IMPORTANT
 *   Nothing here sends anything. These are pure functions: values go in, a
 *   record or a list of messages comes out. The socket does the sending.
 *
 * WORDS YOU WILL SEE
 *   - symbol      : the name of something you can trade, like EURUSD.
 *   - candle      : one bar on the chart. It holds the open, high, low and
 *                   close price of one time period.
 *   - timeframe   : how long one candle lasts (one minute, one hour, ...).
 *                   The short form "tf" means the same.
 *   - feed        : the server stream of live prices and candles.
 *   - bridge tf   : the timeframe written the way the feed wants it.
 *   - subscribe   : tell the server "start sending me this data".
 *   - unsubscribe : tell the server "stop sending me this data".
 *   - key         : a short unique text used to find one item quickly.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Helpers from the candle core part of the app.
import {
  // Cleans a symbol name: removes spaces and slashes, makes it upper case.
  normalizeSymbol,

  // Turns timeframe text into the app's own timeframe name. It gives back
  // nothing when the text is not a timeframe the app knows.
  normalizeTimeframeStrict,

  // Translates the app's timeframe name into the spelling the feed wants.
  // It gives back nothing when the feed cannot stream that timeframe.
  toBridgeCandleTf,

  // The type that lists the timeframe spellings the feed accepts.
  type BridgeCandleTimeframe,
} from '../../../domain/candles/core/candles';

// The type that lists the app's own timeframe names.
import type { Timeframe } from '../../../domain/candles/core/candleTypes';

// ----------------------------------------------------------------------------
// SECTION 2: TYPES
// These only describe the shape of the data used below.
// ----------------------------------------------------------------------------

// One stored wish: "I want live candles for this symbol and timeframe".
export type CandleFeedSubscription = {
  // Unique text for this wish (symbol plus timeframe). Used to find it again.
  key: string;

  // The cleaned symbol name.
  symbol: string;

  // The timeframe in the app's own spelling.
  tf: Timeframe;

  // The same timeframe in the spelling the feed expects.
  bridgeTf: BridgeCandleTimeframe;
};

// The two things we can ask the server to do: start sending or stop sending.
export type CandleChannelSubscriptionMessageType = 'subscribe' | 'unsubscribe';

/**
 * `/ws/feed` live-candle request. One message per symbol/timeframe:
 * `{"type":"subscribe_candles","symbol":"EURUSD","tf":"1m"}`. The server acks
 * with `{"type":"subscribed_candles","symbols":["EURUSD"],"tf":"1m"}` and then
 * streams `{"type":"candle",...}` frames on the same socket.
 */
export type FeedCandleSubscriptionMessage = {
  // The command word: start the candle stream or stop it.
  type: 'subscribe_candles' | 'unsubscribe_candles';

  // The symbol the command is about.
  symbol: string;

  // The timeframe, written the way the feed expects it.
  tf: BridgeCandleTimeframe;
};

// ----------------------------------------------------------------------------
// SECTION 3: BUILD THE UNIQUE KEY
// ----------------------------------------------------------------------------

// Joins the symbol and the timeframe with two colons between them.
// The same symbol and timeframe always give the same key, so the socket can
// use the key to store, find and remove one wish.
export const createCandleFeedSubscriptionKey = (symbol: string, tf: string): string =>
  `${symbol}::${tf}`;

// ----------------------------------------------------------------------------
// SECTION 4: CREATE ONE SUBSCRIPTION RECORD
// Input: raw symbol text and raw timeframe text from a screen.
// Output: a clean record, or null when live candles are not possible.
// ----------------------------------------------------------------------------

export const createCandleFeedSubscription = (
  symbol: string,
  tf: string,
): CandleFeedSubscription | null => {
  // Clean the symbol name so the same symbol is always written the same way.
  const normalizedSymbol = normalizeSymbol(symbol);

  // Turn the timeframe text into the app's own timeframe name.
  const normalizedTimeframe = normalizeTimeframeStrict(tf);

  // Translate that name into the spelling the feed expects.
  const bridgeTf = toBridgeCandleTf(normalizedTimeframe);

  // If the symbol is empty, the timeframe is unknown, or the feed cannot
  // stream this timeframe (week and month), we cannot subscribe.
  if (!normalizedSymbol || !normalizedTimeframe || !bridgeTf) {
    // Tell the caller "no subscription". The chart then uses history only.
    return null;
  }

  // Everything is valid: build the record.
  return {
    // The unique key made from the clean symbol and the clean timeframe.
    key: createCandleFeedSubscriptionKey(normalizedSymbol, normalizedTimeframe),

    // The clean symbol name.
    symbol: normalizedSymbol,

    // The timeframe in the app's spelling.
    tf: normalizedTimeframe,

    // The timeframe in the feed's spelling.
    bridgeTf,
  };
};

// ----------------------------------------------------------------------------
// SECTION 5: TURN RECORDS INTO SERVER MESSAGES
// Input: the action (subscribe or unsubscribe) and a list of records.
// Output: one message per symbol and timeframe, with duplicates removed.
// ----------------------------------------------------------------------------

export const buildFeedCandleSubscriptionMessages = (
  action: CandleChannelSubscriptionMessageType,
  subscriptions: Iterable<CandleFeedSubscription>,
): FeedCandleSubscriptionMessage[] => {
  // Remembers which symbol and timeframe pairs already got a message.
  const seen = new Set<string>();

  // The list of messages we will give back.
  const messages: FeedCandleSubscriptionMessage[] = [];

  // Look at every record, one after the other.
  for (const subscription of subscriptions) {
    // Build a text that is the same for two records that would ask the
    // server for the same thing (same symbol, same feed timeframe).
    const dedupeKey = `${subscription.symbol}::${subscription.bridgeTf}`;

    // Already made a message for this pair? Then skip this record.
    if (seen.has(dedupeKey)) continue;

    // First time we see this pair: remember it.
    seen.add(dedupeKey);

    // Add the message for this pair to the list.
    messages.push({
      // Pick the command word that matches the wanted action.
      type: action === 'subscribe' ? 'subscribe_candles' : 'unsubscribe_candles',

      // The symbol to start or stop.
      symbol: subscription.symbol,

      // The timeframe in the feed's spelling.
      tf: subscription.bridgeTf,
    });
  }

  // Give the finished list to the caller, which sends it over the socket.
  return messages;
};
