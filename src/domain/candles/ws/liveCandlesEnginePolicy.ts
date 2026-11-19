/**
 * ============================================================================
 * FILE: liveCandlesEnginePolicy.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   A "policy" is a set of small yes/no rules. This file holds the rules of
 *   the live candle engine (the part of the app that keeps the candle lists
 *   of the chart up to date). The rules answer questions like:
 *     1. May candle messages from the server be used for the live candles,
 *        next to the candles that the phone builds itself from live quote
 *        prices?
 *     2. When the chart starts, should it show the candles saved on the
 *        phone from last time?
 *     3. Which list of candles should the chart show right now: the history
 *        from the server, the live candles, or both together?
 *     4. Should the shown list be saved on the phone for next time?
 *
 * WHY WE NEED IT
 *   Keeping these decisions in one place, as pure functions, makes them easy
 *   to read and easy to test. The engine and the sockets only ask the
 *   question; they do not each invent their own answer.
 *
 * WHO USES THIS FILE
 *   - src/api/ws/quotesSocket/tickProcessor.ts : asks if candle messages from
 *     the server may be used. It does NOT ask this before it builds the
 *     active candle from quote prices: that always happens, in both modes.
 *   - The other helpers are checked by the tests in tests/candle-engine and
 *     by liveCandlesEnginePolicy.test.ts.
 *
 * HOW IT WORKS
 *   Every helper is pure: values go in, an answer comes out. The candle
 *   source mode is read from build settings (environment variables) each time
 *   it is asked, so tests can change the settings between calls.
 *
 * WORDS YOU WILL SEE
 *   - candle       : one bar on the chart (open, high, low, close of one time
 *                    slot).
 *   - series       : a list of candles in time order.
 *   - quote        : a live price of a market (bid and ask).
 *   - quote mode   : the candles are built on the phone from quote prices.
 *                    Only the plain candle frames of the price feed are
 *                    joined in.
 *   - server mode  : the same, and every other candle message of the server
 *                    is joined in too. The phone still builds its own candles:
 *                    a mode never turns that off, because without it a
 *                    finished candle is lost when the server sends none.
 *   - environment variable : a setting that is fixed when the app is built
 *                    (for example in a release build). It is always text.
 *   - fail-closed  : when in doubt, choose the safe option (here: quote mode).
 *   - bootstrap    : the start-up phase, while the first data is loading.
 *   - cache        : candles saved on the phone from an earlier visit.
 *   - history      : older candles loaded from the server with a normal
 *                    web request (REST), not over the socket.
 *   - live candles : candles that arrived over a live socket.
 */

// ----------------------------------------------------------------------------
// SECTION 1: TYPES
// ----------------------------------------------------------------------------

// The smallest candle these rules need: only its start time. Real candles
// have more fields, but the rules here look at the time only.
export type MinimalEngineCandle = {
  // When the candle starts, in Unix seconds.
  time: number;
};

// The candle source mode: only quote-built candles (quote), or quote-built
// candles plus every candle message of the server (server).
export type ActiveCandleSourceMode = 'quote' | 'server';

// ----------------------------------------------------------------------------
// SECTION 2: WHERE DO LIVE CANDLES COME FROM?
// The default is quote mode. Server mode is used only when a release build
// asks for it AND says that the server candles were proven to be correct.
// In both modes the phone builds the candles from quote prices. The mode only
// decides which candle messages of the server are joined in as well.
// ----------------------------------------------------------------------------

// The texts that count as "yes" in a build setting.
const TRUE_ENV_VALUES = new Set(['1', 'true', 'yes', 'on']);

// True when a build setting says "yes". Spaces and upper case are ignored.
// A missing setting, or any value that is not text, counts as "no".
const isTruthyEnv = (value: unknown): boolean =>
  typeof value === 'string' && TRUE_ENV_VALUES.has(value.trim().toLowerCase());

// Decides the candle source mode from the build settings.
export const getActiveCandleSourceMode = (): ActiveCandleSourceMode => {
  // Read the mode setting as clean lower-case text. Missing becomes empty.
  const requestedMode = String(process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE ?? '')
    .trim()
    .toLowerCase();

  // Quote mode is asked for when the mode setting says quote (or quotes), or
  // when the "turn off server candles" switch is on.
  const quoteModeRequested =
    requestedMode === 'quote' ||
    requestedMode === 'quotes' ||
    isTruthyEnv(process.env.EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS);

  // An explicit quote request always wins. This is the quick way back
  // (rollback) if server candles ever cause trouble.
  if (quoteModeRequested) {
    return 'quote';
  }

  // Server mode is asked for when the mode setting says server (or broker),
  // or when the "turn on server candles" switch is on.
  const serverModeRequested =
    requestedMode === 'server' ||
    requestedMode === 'broker' ||
    isTruthyEnv(process.env.EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS);

  // A second switch that a release turns on only after somebody checked that
  // the server candles match what the app expects.
  const serverContractProven = isTruthyEnv(
    process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE,
  );

  // Server mode needs BOTH the request and the proof. In every other case the
  // safe choice, quote mode, is used.
  // V2 is deliberately fail-closed: only quote-built candles are used unless
  // a release explicitly requests server candles and records that the broker
  // candle contract has been proven compatible.
  return serverModeRequested && serverContractProven ? 'server' : 'quote';
};

// True only in server mode: candle messages from the server are used too.
export const shouldUseServerCandleStream = (): boolean =>
  getActiveCandleSourceMode() === 'server';

// The same rule under a second name. The quote socket asks this question
// before it passes candle messages from the server into the candle engine.
export const shouldRouteBackendCandlePayloads = shouldUseServerCandleStream;

// ----------------------------------------------------------------------------
// SECTION 3: SHOULD THE CHART USE THE CANDLES SAVED ON THE PHONE?
// ----------------------------------------------------------------------------

// True when two candle lists have the same candles at the same times. Only
// the start times are compared, not the prices.
const areSeriesStructurallyEqual = (
  currentCandles: MinimalEngineCandle[],
  cachedCandles: MinimalEngineCandle[],
): boolean => {
  // The very same list object: equal, no need to look inside.
  if (currentCandles === cachedCandles) {
    return true;
  }

  // A different number of candles: not equal.
  if (currentCandles.length !== cachedCandles.length) {
    return false;
  }

  // Walk through both lists side by side.
  for (let index = 0; index < currentCandles.length; index += 1) {
    // One candle with a different start time is enough: not equal.
    if (currentCandles[index].time !== cachedCandles[index].time) {
      return false;
    }
  }

  // Every start time matched: equal.
  return true;
};

// A quick preview while the chart starts. It is turned off: the answer is
// always no. The inputs are kept (and ignored) so callers do not have to change.
export const shouldRenderBootstrapPreview = (
  _historyCandlesLength: number,
  _visibleCandlesLength: number,
): boolean => false;

/**
 * Determines whether the stream manager should replace its currently active series 
 * with a series loaded from the local storage cache. 
 * Allows the UI to render immediately on boot while fetching fresh REST history in the background.
 */
export const shouldAdoptCachedSeries = (
  // The loading state of the stream: not started, starting, or ready.
  status: 'idle' | 'bootstrapping' | 'ready',

  // How many history candles have been loaded from the server so far.
  historyCandlesLength: number,

  // The candle list the engine has right now.
  currentCandles: MinimalEngineCandle[],

  // The candle list saved on the phone.
  cachedCandles: MinimalEngineCandle[],
): boolean => {
  // Nothing saved, or the saved list is the same as the current one: there is
  // nothing to gain, so do not switch.
  if (cachedCandles.length === 0 || areSeriesStructurallyEqual(currentCandles, cachedCandles)) {
    return false;
  }

  // The start time of the newest saved candle (0 when there is none).
  const cachedLastTime = cachedCandles[cachedCandles.length - 1]?.time ?? 0;

  // The start time of the newest current candle (0 when there is none).
  const liveLastTime = currentCandles[currentCandles.length - 1]?.time ?? 0;

  // Use the saved list when it is more useful than what we have. That is the
  // case when ANY of these is true:
  // - the engine has no candles yet,
  // - the stream is still starting (not ready),
  // - no history has come from the server yet,
  // - the saved list is longer,
  // - the saved list reaches a later time.
  return (
    currentCandles.length === 0 ||
    status !== 'ready' ||
    historyCandlesLength === 0 ||
    cachedCandles.length > currentCandles.length ||
    cachedLastTime > liveLastTime
  );
};

// ----------------------------------------------------------------------------
// SECTION 4: WHICH CANDLES SHOULD THE CHART SHOW?
// ----------------------------------------------------------------------------

// The four possible answers:
// - empty   : there is nothing to show.
// - current : only live or current candles, no history yet.
// - history : only history candles, no live candles yet.
// - merged  : history and live candles joined into one list.
/** Describes the current state of the chart data pipeline. */
export type VisibleSeriesMode = 'empty' | 'current' | 'history' | 'merged';

/**
 * Evaluates the available data sources (REST history vs Live WS stream) to determine 
 * how the final chart series should be constructed.
 */
export const resolveVisibleSeriesMode = (
  // Older candles loaded from the server.
  historyCandles: MinimalEngineCandle[],

  // Candles that arrived over a live socket.
  liveCandles: MinimalEngineCandle[],

  // The candle list the engine has right now.
  currentCandles: MinimalEngineCandle[],

  // The timeframe. Not used today; kept so callers do not have to change.
  _timeframe: string,
): VisibleSeriesMode => {
  // No history yet:
  if (historyCandles.length === 0) {
    // show the live or current candles if there are any, otherwise nothing.
    return liveCandles.length > 0 || currentCandles.length > 0 ? 'current' : 'empty';
  }

  // History but no live candles: show the history only.
  if (liveCandles.length === 0) {
    return 'history';
  }

  // Both exist: always join them, even when there is a time gap between them.
  return 'merged';
};

/**
 * Selects the most authoritative array of candles to display based on the current state.
 * Live data takes precedence if available, falling back to cached or historical data.
 */
export const resolveCurrentVisibleSeries = <TCandle extends MinimalEngineCandle>(
  // Older candles loaded from the server.
  historyCandles: readonly TCandle[],

  // Candles that arrived over a live socket.
  liveCandles: readonly TCandle[],

  // The candle list the engine has right now.
  currentCandles: readonly TCandle[],
): readonly TCandle[] => {
  // First choice: the live candles, because they are the freshest.
  if (liveCandles.length > 0) {
    return liveCandles;
  }

  // Second choice: the current list of the engine.
  if (currentCandles.length > 0) {
    return currentCandles;
  }

  // Third choice: the history from the server.
  if (historyCandles.length > 0) {
    return historyCandles;
  }

  // Nothing at all: an empty list.
  return [];
};

// ----------------------------------------------------------------------------
// SECTION 5: SAVING AND LOADING DECISIONS
// ----------------------------------------------------------------------------

// Should the list the chart shows be saved on the phone for next time?
export const shouldSyncVisibleSeriesCache = (
  // Which kind of list the chart shows (see the four answers above).
  visibleSeriesMode: VisibleSeriesMode,

  // The candles the chart shows.
  visibleCandles: MinimalEngineCandle[],

  // The timeframe. Not used today; kept so callers do not have to change.
  _timeframe: string,
): boolean => {
  // Never save an empty list: it would wipe out a good saved list.
  if (visibleSeriesMode === 'empty' || visibleCandles.length === 0) {
    return false;
  }

  // Any list with candles in it is worth saving.
  return true;
};

// When loading the history from the server fails, should the chart keep
// showing its "starting" state? Yes, but only while there is nothing at all
// to show. If some candles are visible, the chart leaves the starting state.
export const shouldKeepBootstrappingOnHistoryFailure = (
  historyCandlesLength: number,
  visibleCandlesLength: number,
): boolean => historyCandlesLength === 0 && visibleCandlesLength === 0;
