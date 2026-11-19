/**
 * ============================================================================
 * FILE: liveCandlesEngine.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This file has no logic of its own. It is a "door" (a re-export). It takes
 *   a few things from the live candle stream module in the domain folder and
 *   offers them again from this place, under the old names the app knows.
 *
 * WHY WE NEED IT
 *   The live candle code once lived here, in the ws folder. Later it moved to
 *   the domain candles stream folder. Older screens still import it from
 *   here. This small file keeps those imports working, so nothing had to be
 *   rewritten when the code moved.
 *
 * WHO USES THIS FILE
 *   - src/features/chart/ChartScreen.native.tsx : the chart screen. It asks
 *     the engine for candle history and for live candle updates.
 *   - src/utils/navigationPrefetch.ts : loads candle history early, before
 *     the user opens the chart, so the chart shows faster.
 *
 * HOW IT WORKS
 *   1. The one shared live candle stream object is imported from the domain
 *      folder.
 *   2. It is given the name "live candles engine" here (the old name).
 *   3. A few constants and the manager class are passed through unchanged.
 *
 * WORDS YOU WILL SEE
 *   - candle    : one bar on the chart. It holds the open, high, low and close
 *                 price for one time slot (for example one minute).
 *   - timeframe : the length of the time slot of one candle (1 minute, 1 hour).
 *   - history   : old candles loaded from the server once, by a normal request.
 *   - live      : new candle updates that arrive while the chart is open.
 *   - re-export : to offer something from this file that was made in another
 *                 file.
 */

// ----------------------------------------------------------------------------
// SECTION 1: RE-EXPORTS FROM THE LIVE CANDLE STREAM MODULE
// Every name below is made in the domain candles stream folder. This file
// only passes the names on.
// ----------------------------------------------------------------------------

export {
  // A shared, frozen empty list of candles. Screens use it as "no candles
  // yet", so they do not create a new empty list on every render.
  EMPTY_CANDLES,

  // How many old candles to load when the market is closed, so the chart can
  // still show the last real candles before the close.
  CLOSED_MARKET_HISTORY_WARM_LIMIT,

  // How many old candles to load the first time a chart opens. It is small on
  // purpose, so the first paint is fast. Older candles load on scroll.
  INITIAL_HISTORY_LIMIT,

  // The one shared candle stream object of the whole app. It is offered here
  // under its old name, "live candles engine".
  liveCandleStream as liveCandlesEngine,

  // The class that builds the candle stream object (useful for tests).
  LiveCandleStreamManager,

  // The shape of one candle as the chart uses it.
  type CandleParams,
} from '../../domain/candles/stream/liveCandleStream';
