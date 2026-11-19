/**
 * ============================================================================
 * FILE: candlesSocket/types.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It only describes shapes. There is no running code in it. It says:
 *     - what the three kinds of "listener" functions of the candle socket
 *       service look like, and
 *     - what the service remembers about each candle stream that some part
 *       of the app asked for.
 *
 * WHY WE NEED IT
 *   The service class and the code outside it must agree on these shapes.
 *   Keeping them in one small file lets other files import the shapes without
 *   importing the whole service class.
 *
 * WHO USES THIS FILE
 *   - CandlesWebSocketService.ts in this folder (the candle socket service).
 *   - index.ts in this folder, which passes the shapes on to the rest of the app.
 *
 * WORDS YOU WILL SEE
 *   - candle    : one bar on the chart. It holds the open, high, low and close
 *                 price of one time slot (for example one minute).
 *   - symbol    : the name of a market, for example EURUSD or XAUUSD.
 *   - timeframe : the length of one candle. M1 means one minute, H1 means one
 *                 hour, and so on. In the code it is often shortened to "tf".
 *   - listener  : a function that the service calls when something changes.
 *   - tick      : one small live price change. Here it means "only the newest
 *                 candle changed".
 *   - stream    : the live list of candles for one symbol and one timeframe.
 *   - consumer  : one part of the app (a screen, a hook) that wants a stream.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The shape of one candle as the app stores it (time, open, high, low, close).
import type { Candle } from '../../../../state/tradingState';

// ----------------------------------------------------------------------------
// SECTION 2: LISTENER TYPES
// A listener is a function that outside code hands to the service. The service
// calls it every time new candle data is ready. There are three kinds, so each
// caller can pick the kind of news it wants.
// ----------------------------------------------------------------------------

// Kind 1: it gets the market name, the timeframe and a list that holds only
// the newest candle. Good for code that only cares about the latest price.
/** Callback triggered when only the most recent candle in a series changes (tick update). */
export type TickListener = (symbol: string, tf: string, mutatedCandles: Candle[]) => void;

// Kind 2: it gets the market name, the timeframe and the WHOLE list of candles
// every time anything changes. Good for code that redraws everything.
/** Callback triggered when the entire series array updates or a new candle is appended. */
export type ArrayListener = (symbol: string, tf: string, allCandles: Candle[]) => void;

// The shape of one change event of a candle stream. An event says what kind
// of change happened: a full new list, a changed last candle, or a new candle.
import type { CandleStreamEvent } from '../../core/candles';

// Kind 3: it gets one change event at a time. Good for a chart that wants to
// apply only the small change instead of redrawing all candles.
/** Callback triggered for granular, event-based updates on the stream (append, replace, sync). */
export type StreamListener = (event: CandleStreamEvent) => void;

// ----------------------------------------------------------------------------
// SECTION 3: WHAT THE SERVICE REMEMBERS ABOUT ONE STREAM
// The service keeps one of these records for every symbol plus timeframe pair
// that the app asked for.
// ----------------------------------------------------------------------------

// One record per wanted stream.
/** Internal tracking metadata for an active WebSocket stream subscription. */
export type SubscriptionState = {
  // The unique name of this stream: the symbol and the timeframe joined
  // together. It is used to find the record again in the list.
  key: string;

  // The market name, already cleaned into its standard form.
  symbol: string;

  // The timeframe, already cleaned into its standard form (M1, H1, ...).
  tf: string;

  // How many parts of the app use this stream right now. The stream is only
  // stopped when this number goes back to zero.
  consumerCount: number;

  // The list of candles the service saw the last time. It is compared with
  // the next list to find out what changed (one candle or many).
  candles: Candle[];

  // The function that stops listening to the live candle engine for this
  // stream, or null when no such listening was started.
  engineUnsubscribe: (() => void) | null;
};
