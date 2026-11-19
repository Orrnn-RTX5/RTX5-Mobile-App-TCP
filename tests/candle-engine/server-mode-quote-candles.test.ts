/**
 * ============================================================================
 * TEST FILE: server-mode-quote-candles.test.ts  (folder: tests/candle-engine)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   A finished candle must stay on the chart.
 *
 *   The bug this file guards against: the app was set to "server candle
 *   mode". In that mode the phone did not build candles from live prices; it
 *   waited for ready-made candles from the server. The price feed of the TCP
 *   bridge delivered prices but no usable candles, so nothing ever stored a
 *   candle when its minute ended. On the chart the live candle was drawn
 *   while its minute was running, and then it vanished at the minute change.
 *
 *   The rule now: live prices ALWAYS build the candles on the phone, in both
 *   candle modes. Candles from the server are joined in when they come.
 *
 *   The tests send real price messages through the real price step and a real
 *   candle engine, across three minutes, and then look at the candle list.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - the clock of the test is a fake clock that we move by hand, so a test
 *     can cross three minutes in a few milliseconds
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The price step under test: it reads one price message from the feed.
import {
  processIncomingPayload,
  processTick,
  type TickProcessorBridge,
} from '../../src/api/ws/quotesSocket/tickProcessor';

// The candle engine, the shared engine object of the app, and the wait time
// of the engine before it applies the prices it collected.
import {
  FLUSH_INTERVAL_MS,
  LiveCandleStreamManager,
  liveCandleStream,
  type StreamEntry,
} from '../../src/domain/candles/stream/liveCandleStream';

// Builds the name under which the engine stores one symbol and timeframe.
import { createCandleStreamKey } from '../../src/domain/candles/core/timeframeUtils';

// The small helper of the chart screen that draws the forming candle.
import {
  accumulateChartBidTick,
  projectChartLiveTickCandles,
  type ChartLiveTickAccumulator,
} from '../../src/features/chart/chartLiveTickAccumulator';

// Test helpers: one history candle, and a UTC time in seconds.
import { makeTrustedHistoryCandle, secondsUtc } from '../support/candleTestUtils';

// ----------------------------------------------------------------------------
// SECTION 1: THE TIMES USED IN THE TESTS
// ----------------------------------------------------------------------------

// One minute, in seconds.
const MINUTE = 60;

// The last three finished minutes that the history from the server holds.
const HISTORY_TIMES = [
  secondsUtc(2026, 10, 13, 8, 17, 0),
  secondsUtc(2026, 10, 13, 8, 18, 0),
  secondsUtc(2026, 10, 13, 8, 19, 0),
];

// The three minutes in which live prices arrive. They follow the history.
const LIVE_MINUTE_1 = HISTORY_TIMES[2] + MINUTE;
const LIVE_MINUTE_2 = LIVE_MINUTE_1 + MINUTE;
const LIVE_MINUTE_3 = LIVE_MINUTE_2 + MINUTE;

// ----------------------------------------------------------------------------
// SECTION 2: HELPERS
// ----------------------------------------------------------------------------

// The four build settings that choose the candle mode.
const CANDLE_MODE_SETTINGS = [
  'EXPO_PUBLIC_CANDLE_SOURCE_MODE',
  'EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS',
  'EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS',
  'EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE',
] as const;

// The two candle modes. "server" uses the same values as the app's .env file.
const CANDLE_MODES: Record<'quote' | 'server', Record<string, string>> = {
  quote: {},
  server: {
    EXPO_PUBLIC_CANDLE_SOURCE_MODE: 'server',
    EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS: 'true',
    EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS: 'false',
    EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE: 'true',
  },
};

// Waits a short real time, so the engine can apply the prices it collected.
const waitForEngineFlush = () =>
  new Promise<void>((resolve) => setTimeout(resolve, FLUSH_INTERVAL_MS + 25));

// A fake price socket that accepts every price and every candle.
const createBridge = (): TickProcessorBridge => ({
  pendingUpdates: new Map(),
  emitTick: () => {},
  emitSymbolTick: () => {},

  // No screen reads the price store in this test.
  shouldStageQuoteUpdate: () => false,
  logCandleFeed: () => {},
  acceptNormalizedTick: () => true,
  acceptCandlePayload: () => true,
});

// Builds a real candle engine that already holds three history candles for
// gold (XAUUSD) on the one-minute timeframe, as if the chart were open.
const createOpenChartEngine = () => {
  const manager = new LiveCandleStreamManager();
  const key = createCandleStreamKey('XAUUSD', 'M1');
  const entry = {
    key,
    symbol: 'XAUUSD',
    timeframe: 'M1',
    streamKey: key,
    requestId: 1,

    // Three finished candles from the server.
    historyCandles: HISTORY_TIMES.map((time) =>
      makeTrustedHistoryCandle(time, { open: 4399, high: 4399.6, low: 4398.7, close: 4399.4 })),
    liveCandleMap: new Map(),

    // The newest finished history candle.
    historyLastTime: HISTORY_TIMES[2],
    lastLiveEdgeGapRefreshBoundary: null,
    historyPaginationCursorTime: null,
    renderHistoryLimit: 200,
    candles: [],
    listeners: new Set(),
    consumers: 1,

    // The history is loaded: nothing is waiting.
    loading: false,
    historyLoading: false,
    historyPageLoading: false,
    error: null,
    isLiveConnected: false,
    lastUpdateTime: null,
    abortController: null,
    historyRequestTimeoutTimer: null,
    bufferedEvents: [],
    pendingEvents: [],
    flushFrame: null,
    flushTimer: null,
    eventOrder: 0,
    historyRetryTimer: null,
    historyRetryAttempt: 0,
    seededFromCache: false,
  } as unknown as StreamEntry;

  manager.entries.set(key, entry);

  // Publish the history, as the engine does after a history load.
  manager.commit(entry);

  return manager;
};

// Runs one test body with:
//   - the wanted candle mode in the build settings,
//   - a fake clock (the body moves it with "setNow"),
//   - the shared engine object of the app pointed at our own engine.
// Everything is put back afterwards, also when the test fails.
const withLiveChart = async (
  mode: 'quote' | 'server',
  run: (tools: {
    manager: LiveCandleStreamManager;
    bridge: TickProcessorBridge;

    // Sends one live price for gold at the given time (seconds).
    sendPrice: (timeSeconds: number, bid: number) => void;
  }) => Promise<void>,
): Promise<void> => {
  // Remember the settings, the clock and the two engine methods.
  const previousSettings = CANDLE_MODE_SETTINGS.map((name) => [name, process.env[name]] as const);
  const realNow = Date.now;
  const originalExtend = liveCandleStream.extendActiveCandlesFromQuoteTick;
  const originalIngest = liveCandleStream.ingestLiveCandle;

  // Apply the candle mode.
  for (const name of CANDLE_MODE_SETTINGS) delete process.env[name];
  Object.assign(process.env, CANDLE_MODES[mode]);

  const manager = createOpenChartEngine();
  const bridge = createBridge();

  // The price step talks to the shared engine object. Send those two calls to
  // our own engine, so the test sees what a real open chart would hold.
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick =
    manager.extendActiveCandlesFromQuoteTick.bind(manager);
  (liveCandleStream as any).ingestLiveCandle = manager.ingestLiveCandle.bind(manager);

  try {
    await run({
      manager,
      bridge,
      sendPrice: (timeSeconds, bid) => {
        // Move the fake clock to the time of the price.
        Date.now = () => timeSeconds * 1000;

        // One price message, with the fields the feed really sends.
        processTick(bridge, {
          symbol: 'XAUUSD',
          bid,
          ask: bid + 0.2,
          timestamp_ms: timeSeconds * 1000,
          stale: false,
          tradable: true,
        });
      },
    });
  } finally {
    // Put everything back.
    Date.now = realNow;
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = originalExtend;
    (liveCandleStream as any).ingestLiveCandle = originalIngest;
    manager.dispose();
    for (const [name, value] of previousSettings) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
};

// Keeps only the time and the four prices of each candle, to compare them.
const toOhlc = (candles: readonly { time: number; open: number; high: number; low: number; close: number }[]) =>
  candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));

// ----------------------------------------------------------------------------
// SECTION 3: THE TESTS
// ----------------------------------------------------------------------------

// RULE: in both candle modes, each minute of live prices becomes a candle,
// and the candle stays in the list after its minute has ended.
for (const mode of ['quote', 'server'] as const) {
  test(`live prices build candles that stay after the minute ends (${mode} candle mode)`, async () => {
    await withLiveChart(mode, async ({ manager, sendPrice }) => {
      // Minute 1: four prices. Open 4400.1, high 4400.9, low 4399.8, close 4400.25.
      sendPrice(LIVE_MINUTE_1 + 2, 4400.1);
      sendPrice(LIVE_MINUTE_1 + 20, 4400.9);
      sendPrice(LIVE_MINUTE_1 + 41, 4399.8);
      sendPrice(LIVE_MINUTE_1 + 58, 4400.25);
      await waitForEngineFlush();

      // Minute 2: three prices. Open 4400.3, high 4401, low 4400.3, close 4401.
      sendPrice(LIVE_MINUTE_2 + 1, 4400.3);
      sendPrice(LIVE_MINUTE_2 + 30, 4400.7);
      sendPrice(LIVE_MINUTE_2 + 59, 4401);
      await waitForEngineFlush();

      // Minute 3 has just started: one price.
      sendPrice(LIVE_MINUTE_3 + 1, 4401.05);
      await waitForEngineFlush();

      const candles = manager.getCandles('XAUUSD', 'M1');

      // The three history candles, then one candle for each live minute.
      assert.deepEqual(
        candles.map((candle) => candle.time),
        [...HISTORY_TIMES, LIVE_MINUTE_1, LIVE_MINUTE_2, LIVE_MINUTE_3],
        'the candles of the two finished minutes must still be in the list',
      );

      // The finished candles keep the exact prices they had while forming.
      assert.deepEqual(toOhlc(candles.slice(-3)), [
        { time: LIVE_MINUTE_1, open: 4400.1, high: 4400.9, low: 4399.8, close: 4400.25 },
        { time: LIVE_MINUTE_2, open: 4400.3, high: 4401, low: 4400.3, close: 4401 },
        { time: LIVE_MINUTE_3, open: 4401.05, high: 4401.05, low: 4401.05, close: 4401.05 },
      ]);
    });
  });
}

// RULE: the list that the chart screen draws keeps the finished candle when
// the next minute starts. This is the exact moment the candle used to vanish.
test('the chart list keeps the finished candle at the minute change (server candle mode)', async () => {
  await withLiveChart('server', async ({ manager, sendPrice }) => {
    // The chart screen keeps one forming candle of its own, built from the
    // same prices. Feed it each price, as the chart screen does.
    const contextKey = 'test-account:XAUUSD:M1';
    let accumulator: ChartLiveTickAccumulator | null = null;
    const sendPriceToChart = (timeSeconds: number, bid: number) => {
      sendPrice(timeSeconds, bid);
      const engineCandles = manager.getCandles('XAUUSD', 'M1');
      accumulator = accumulateChartBidTick(accumulator, {
        contextKey,
        timeframe: 'M1',
        canonicalTail: engineCandles[engineCandles.length - 1] ?? null,
        quote: {
          scopeKey: 'test',
          bid,
          ask: bid + 0.2,
          feedTickAt: timeSeconds * 1000,
          receivedAt: timeSeconds * 1000,
        },
      });
    };

    // What the chart would draw right now.
    const readChartTimes = () =>
      projectChartLiveTickCandles(manager.getCandles('XAUUSD', 'M1'), accumulator, contextKey)
        .candles.map((candle) => candle.time);

    // Minute 1 runs and ends.
    sendPriceToChart(LIVE_MINUTE_1 + 3, 4400.1);
    sendPriceToChart(LIVE_MINUTE_1 + 57, 4400.6);
    await waitForEngineFlush();
    assert.deepEqual(readChartTimes(), [...HISTORY_TIMES, LIVE_MINUTE_1]);

    // The first price of minute 2 arrives. The chart is asked at once, before
    // the engine has applied that price.
    sendPriceToChart(LIVE_MINUTE_2 + 1, 4400.7);
    assert.deepEqual(
      readChartTimes(),
      [...HISTORY_TIMES, LIVE_MINUTE_1, LIVE_MINUTE_2],
      'the candle of minute 1 must not vanish when minute 2 starts',
    );

    // The same check after the engine caught up, and again one minute later.
    await waitForEngineFlush();
    assert.deepEqual(readChartTimes(), [...HISTORY_TIMES, LIVE_MINUTE_1, LIVE_MINUTE_2]);
    sendPriceToChart(LIVE_MINUTE_3 + 2, 4400.9);
    await waitForEngineFlush();
    assert.deepEqual(
      readChartTimes(),
      [...HISTORY_TIMES, LIVE_MINUTE_1, LIVE_MINUTE_2, LIVE_MINUTE_3],
    );
  });
});

// RULE: candles from the server still work in server candle mode. A server
// candle for a minute with no live price is added, next to the candles that
// were built from live prices.
test('a server candle and price-built candles share one list (server candle mode)', async () => {
  await withLiveChart('server', async ({ manager, bridge, sendPrice }) => {
    // Minute 1 is built from live prices.
    sendPrice(LIVE_MINUTE_1 + 5, 4400.1);
    sendPrice(LIVE_MINUTE_1 + 50, 4400.4);
    await waitForEngineFlush();

    // The server sends a ready-made candle for minute 2 (no live price yet).
    const routed = processIncomingPayload(bridge, {
      type: 'candle',
      symbol: 'XAUUSD',
      tf: '1m',
      time: LIVE_MINUTE_2,
      open: 4400.4,
      high: 4400.8,
      low: 4400.2,
      close: 4400.5,
      volume: 9,
      closed: false,
    });

    assert.equal(routed, true, 'the server candle is handed to the candle engine');
    await waitForEngineFlush();

    assert.deepEqual(toOhlc(manager.getCandles('XAUUSD', 'M1').slice(-2)), [
      { time: LIVE_MINUTE_1, open: 4400.1, high: 4400.4, low: 4400.1, close: 4400.4 },
      { time: LIVE_MINUTE_2, open: 4400.4, high: 4400.8, low: 4400.2, close: 4400.5 },
    ]);
  });
});
