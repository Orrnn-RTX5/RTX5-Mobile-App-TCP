/**
 * ============================================================================
 * TEST FILE: liveCandlesEnginePolicy.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the small yes/no rules in liveCandlesEnginePolicy.ts:
 *     - where the live candle comes from (quote prices by default, server
 *       candles only when a build asks for it AND says it was proven),
 *     - when the chart may use the candles saved on the phone,
 *     - which candle list the chart shows (history, live, or both),
 *     - when the shown list may be saved, and when the chart keeps its
 *       "starting" state after a failed history load.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole lists
 *   - a fake candle here has only a start time, because the rules look at
 *     the time only
 *   - build settings (environment variables) are changed only for the time
 *     of one check and are put back afterwards (see the helper below)
 */

// Node's built-in tools: "test" registers one test, "assert" compares values.
import test from 'node:test';
import assert from 'node:assert/strict';

// The rules under test.
import {
  getActiveCandleSourceMode,
  resolveCurrentVisibleSeries,
  resolveVisibleSeriesMode,
  shouldAdoptCachedSeries,
  shouldKeepBootstrappingOnHistoryFailure,
  shouldRenderBootstrapPreview,
  shouldRouteBackendCandlePayloads,
  shouldSyncVisibleSeriesCache,
  shouldUseServerCandleStream,
} from './liveCandlesEnginePolicy';

// Makes a fake candle that has only a start time.
const makeCandle = (time: number) => ({ time });

// Runs one check with some build settings changed, then puts the old
// settings back, even when the check fails. A setting given as undefined is
// removed for the time of the check.
const withEnv = (nextEnv: Record<string, string | undefined>, run: () => void): void => {
  // Step 1: remember the current value of every setting we will touch.
  const previous = Object.fromEntries(
    Object.keys(nextEnv).map((key) => [key, process.env[key]]),
  ) as Record<string, string | undefined>;

  // Step 2: apply the new values (undefined means "remove the setting").
  Object.entries(nextEnv).forEach(([key, value]) => {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  });

  // Step 3: run the check.
  try {
    run();
  } finally {
    // Step 4: always put the old values back, so other tests are not affected.
    Object.entries(previous).forEach(([key, value]) => {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  }
};

// RULE: with no settings at all, the live candle is built from quote prices.
test('active candle source defaults to quote-built candles until a server contract is proven', () => {
  withEnv(
    // Remove all four candle source settings.
    {
      EXPO_PUBLIC_CANDLE_SOURCE_MODE: undefined,
      EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS: undefined,
      EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE: undefined,
      EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: undefined,
    },
    () => {
      // Quote mode, and both "use server candles" questions say no.
      assert.equal(getActiveCandleSourceMode(), 'quote');
      assert.equal(shouldUseServerCandleStream(), false);
      assert.equal(shouldRouteBackendCandlePayloads(), false);
    },
  );
});

// RULE: server mode needs BOTH a request and the "proven" switch.
test('server candle mode requires both an explicit request and proven compatibility', () => {
  // Case 1: server mode is asked for, but nobody proved it works -> quote mode.
  withEnv(
    {
      EXPO_PUBLIC_CANDLE_SOURCE_MODE: 'server',
      EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS: undefined,
      EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE: undefined,
      EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: undefined,
    },
    () => assert.equal(getActiveCandleSourceMode(), 'quote'),
  );

  // Case 2: server mode is asked for AND proven -> server mode.
  withEnv(
    {
      EXPO_PUBLIC_CANDLE_SOURCE_MODE: 'server',
      EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE: 'true',
      EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: undefined,
    },
    () => {
      // Server mode, and both "use server candles" questions say yes.
      assert.equal(getActiveCandleSourceMode(), 'server');
      assert.equal(shouldUseServerCandleStream(), true);
      assert.equal(shouldRouteBackendCandlePayloads(), true);
    },
  );
});

// RULE: quote mode can always be forced back (a quick rollback).
test('active candle source can be forced back to quote mode for rollback', () => {
  // Way 1: the mode setting says quote.
  withEnv(
    {
      EXPO_PUBLIC_CANDLE_SOURCE_MODE: 'quote',
      EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: undefined,
    },
    () => {
      assert.equal(getActiveCandleSourceMode(), 'quote');
      assert.equal(shouldUseServerCandleStream(), false);
    },
  );

  // Way 2: the "turn off server candles" switch is on.
  withEnv(
    {
      EXPO_PUBLIC_CANDLE_SOURCE_MODE: undefined,
      EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: 'true',
    },
    () => {
      assert.equal(getActiveCandleSourceMode(), 'quote');
      assert.equal(shouldRouteBackendCandlePayloads(), false);
    },
  );
});

// RULE: the start-up preview is turned off: the answer is always no.
test('shouldRenderBootstrapPreview remains disabled for the production policy', () => {
  assert.equal(shouldRenderBootstrapPreview(0, 0), false);
  assert.equal(shouldRenderBootstrapPreview(0, 1), false);
  assert.equal(shouldRenderBootstrapPreview(2, 0), false);
});

// RULE: while the chart is still starting, a useful saved list is used.
test('shouldAdoptCachedSeries accepts useful cache while entry is still bootstrapping', () => {
  // The engine has one candle; the saved list has three, reaching later.
  const current = [makeCandle(200)];
  const cached = [makeCandle(100), makeCandle(160), makeCandle(220)];

  // Still starting and no history yet -> use the saved list.
  assert.equal(shouldAdoptCachedSeries('bootstrapping', 0, current, cached), true);
});

// RULE: once ready, a shorter and older saved list is NOT used.
test('shouldAdoptCachedSeries rejects a shorter stale cache once the engine is ready', () => {
  // The engine has three candles; the saved list has only the first two.
  const current = [makeCandle(100), makeCandle(160), makeCandle(220)];
  const cached = [makeCandle(100), makeCandle(160)];

  // Ready, history loaded, saved list is shorter and older -> do not switch.
  assert.equal(shouldAdoptCachedSeries('ready', current.length, current, cached), false);
});

// RULE: a saved list that is the same as the current one is not used.
test('shouldAdoptCachedSeries rejects an identical cache snapshot', () => {
  const current = [makeCandle(100), makeCandle(160), makeCandle(220)];

  // The same list on both sides -> nothing to gain, do not switch.
  assert.equal(shouldAdoptCachedSeries('ready', current.length, current, current), false);
});

// RULE: without history, live candles are still shown.
test('resolveVisibleSeriesMode allows backend live data when history is absent', () => {
  // No history, but live and current candles -> show the current candles.
  assert.equal(resolveVisibleSeriesMode([], [makeCandle(220)], [makeCandle(160)], 'M1'), 'current');

  // No history, only live candles -> show the current candles.
  assert.equal(resolveVisibleSeriesMode([], [makeCandle(220)], [], 'M1'), 'current');

  // Nothing anywhere -> empty.
  assert.equal(resolveVisibleSeriesMode([], [], [], 'M1'), 'empty');
});

// RULE: history plus live candles are always joined, even with a time gap
// between them.
test('resolveVisibleSeriesMode always merges history and live without splitting detached gaps', () => {
  // History ends at 220; live candles start much later, at 520.
  const history = [makeCandle(100), makeCandle(160), makeCandle(220)];
  const detachedLive = [makeCandle(520), makeCandle(580)];

  // A gap still gives merged.
  assert.equal(resolveVisibleSeriesMode(history, detachedLive, history, 'M1'), 'merged');

  // Live candles right after the history also give merged.
  assert.equal(resolveVisibleSeriesMode([makeCandle(100), makeCandle(160)], [makeCandle(220)], [makeCandle(160)], 'M1'), 'merged');
});

// RULE: the freshest list wins: live first, then current, then history.
test('resolveCurrentVisibleSeries keeps the freshest live segment for API callers', () => {
  const liveOnly = [makeCandle(340), makeCandle(400)];
  const current = [makeCandle(100), makeCandle(160), makeCandle(220)];

  // Live candles exist -> the live list is chosen.
  assert.deepEqual(
    resolveCurrentVisibleSeries([makeCandle(100), makeCandle(160)], liveOnly, current),
    liveOnly,
  );

  // No live candles -> the current list is chosen.
  assert.deepEqual(resolveCurrentVisibleSeries([makeCandle(100), makeCandle(160)], [], current), current);
});

// RULE: any shown list with candles is saved; an empty one never is.
test('shouldSyncVisibleSeriesCache stores any non-empty canonical visible series', () => {
  assert.equal(shouldSyncVisibleSeriesCache('history', [makeCandle(100)], 'M1'), true);
  assert.equal(shouldSyncVisibleSeriesCache('merged', [makeCandle(100), makeCandle(160)], 'M1'), true);
  assert.equal(shouldSyncVisibleSeriesCache('current', [makeCandle(340)], 'M1'), true);

  // Empty -> not saved, so a good saved list is not wiped out.
  assert.equal(shouldSyncVisibleSeriesCache('empty', [], 'M1'), false);
});

// RULE: after a failed history load, the chart stays in its "starting" state
// only while there is nothing at all to show.
test('shouldKeepBootstrappingOnHistoryFailure stays true only while nothing is visible', () => {
  // No history and nothing visible -> keep starting.
  assert.equal(shouldKeepBootstrappingOnHistoryFailure(0, 0), true);

  // Some history -> stop starting.
  assert.equal(shouldKeepBootstrappingOnHistoryFailure(1, 0), false);

  // Some visible candles -> stop starting.
  assert.equal(shouldKeepBootstrappingOnHistoryFailure(0, 2), false);
});
