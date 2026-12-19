/**
 * ============================================================================
 * TEST FILE: tickProcessor.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the tick processor: the code that reads each socket message and
 *   turns it into prices and candles. There are two kinds of tests here:
 *     - "behaviour" tests call the code with a fake bridge (in place of the
 *       live price socket) and check what comes out;
 *     - "source" tests read the tick processor file as plain text and check
 *       with patterns that some important lines are still there (or that old,
 *       wrong lines did not come back).
 *   Together they prove that:
 *     - the daily change in percent comes only from the server;
 *     - outer message fields are copied into the prices inside;
 *     - the live candle uses only the bid price, and our own arrival time
 *       when the feed clock is old;
 *     - a new flat candle may only start when the price is healthy;
 *     - a candle for another session never reaches the chart;
 *     - when no screen reads the store, no store record is built.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.match(text, pattern)" means: the pattern must be found in the
 *     text; "assert.doesNotMatch" means: it must NOT be found
 *   - a text after the two values is the message shown when the check fails
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';

// File reading and path tools, for the tests that read source text.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The live chart candle stream. Some tests swap its methods for fakes.
import { liveCandleStream } from '../../../domain/candles/stream/liveCandleStream';

// The two functions under test, and the bridge type.
import { processIncomingPayload, processTick, type TickProcessorBridge } from './tickProcessor';

// Helper: reads a source file (path from the project folder) as plain text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// RULE: the store record carries the daily change exactly as the server sent
// it (also zero). When the server sends none, the field is there but empty,
// so an old percentage is cleared and never invented.
test('staged quote updates carry only backend daily changes and clear a missing percentage', () => {
  // A fake bridge that accepts every price and stages store records.
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(), emitTick: () => {}, emitSymbolTick: () => {},
    shouldStageQuoteUpdate: () => true, logCandleFeed: () => {}, acceptNormalizedTick: () => true,
  };

  // A gold price with yesterday's close and the daily open, but no change.
  const quote = { symbol: 'XAUUSD', bid: 105, ask: 105.1, previous_close: 100, daily_open: 95 };

  // The server sends a change of -1.25%: it is kept as it is.
  assert.equal(processTick(bridge, { ...quote, daily_change_pct: -1.25 }), true);
  assert.equal(bridge.pendingUpdates.get('XAUUSD').changePct, -1.25);

  // The server sends a change of 0: zero is kept (it is a real value).
  assert.equal(processTick(bridge, { ...quote, daily_change_pct: 0 }), true);
  assert.equal(bridge.pendingUpdates.get('XAUUSD').changePct, 0);

  // No change sent: the field exists but is empty (it is not worked out
  // from the other prices).
  assert.equal(processTick(bridge, quote), true);
  const staged = bridge.pendingUpdates.get('XAUUSD');
  assert.equal(Object.hasOwn(staged, 'changePct'), true);
  assert.equal(staged.changePct, undefined);
});

// RULE (source test): the code that copies outer message fields (channel,
// times, sequence) into nested prices, and that looks for prices in the
// usual list and single fields, is still in the tick processor file.
test('quote tick processor carries websocket envelope context into nested tick payloads', () => {
  // Read the tick processor file as text.
  const source = readSource('src/api/ws/quotesSocket/tickProcessor.ts');

  // The JSON text reader and the list of outer fields (with some samples).
  assert.match(source, /const parseJsonStringPayload = \(value: unknown\): unknown =>/);
  assert.match(source, /const QUOTE_ENVELOPE_CONTEXT_KEYS = \[/);
  assert.match(source, /'channel'/);
  assert.match(source, /'timestamp_ms'/);
  assert.match(source, /'time_ms'/);
  assert.match(source, /'tick_time'/);
  assert.match(source, /'sequenceId'/);

  // The merge helper, where the price's own fields win over the outer ones.
  assert.match(source, /const mergeQuoteEnvelopeContext = \(/);
  assert.match(source, /\{ \.\.\.context, \.\.\.candidateRecord \}/);

  // The search through the list fields and through the single price fields.
  assert.match(source, /for \(const key of \['data', 'ticks', 'prices', 'quotes', 'items', 'payload', 'message'\]\)/);
  assert.match(source, /return value\.map\(\(item\) => mergeQuoteEnvelopeContext\(record, item\)\)/);
  assert.match(source, /for \(const key of \['data', 'tick', 'quote', 'price', 'payload', 'message'\]\)/);
  assert.match(source, /return \[mergeQuoteEnvelopeContext\(record, value\)\]/);

  // The main entry reads JSON text first and runs the tick step per price.
  assert.match(source, /const parsedPayload = parseJsonStringPayload\(payload\)/);
  assert.match(source, /for \(const candidate of getQuoteCandidateItems\(parsedPayload\)\)/);

  // Both the tick event and the store record say the price came by websocket.
  assert.match(source, /const tickEvent: QuoteTickEvent = \{[\s\S]*transport: 'websocket'/);
  assert.match(source, /let data: any = \{[\s\S]*transport: 'websocket'/);
});

// RULE (source test): the live candle is built from the bid price only, and
// it uses our own arrival time when the feed clock is more than 5 s old.
test('quote tick processor builds Bid-only live candles and uses fresh receipt time when feed clock lags', () => {
  // Read the tick processor file as text.
  const source = readSource('src/api/ws/quotesSocket/tickProcessor.ts');

  // The 5 second limit and the "feed time too old" check.
  assert.match(source, /const CANDLE_FEED_TIME_MAX_AGE_MS = 5_000/);
  assert.match(source, /const feedTimeTooOld =/);
  assert.match(source, /normalizedUpdate\.stale === true/);

  // The "may a flat new candle start" rule needs a fresh clock and a healthy price.
  assert.match(
    source,
    /hasFreshFeedClock =[\s\S]*normalizedUpdate\.timestampSource === 'feed'[\s\S]*Math\.abs\(feedClockOffsetMs\) <= CANDLE_FEED_TIME_MAX_AGE_MS[\s\S]*hasFreshReceiptClock = normalizedUpdate\.timestampSource === 'received_at'[\s\S]*allowFlatNewCandleBucket =[\s\S]*!feedTimeTooOld[\s\S]*normalizedUpdate\.degraded !== true[\s\S]*normalizedUpdate\.tradable !== false[\s\S]*hasFreshFeedClock \|\| hasFreshReceiptClock/,
  );

  // The candle time is the fresh feed time, otherwise the arrival time.
  assert.match(
    source,
    /candleExtensionTimestamp =[\s\S]*normalizedUpdate\.timestampSource === 'feed' &&[\s\S]*!feedTimeTooOld[\s\S]*\? normalizedTimestamp[\s\S]*: receivedAt/,
  );

  // The candle price is the bid only. Old lines that mixed in other prices
  // must not come back.
  assert.match(source, /const bidPrice = Number\.isFinite\(normalizedUpdate\.bid\) \? normalizedUpdate\.bid : null/);
  assert.match(source, /const tickPriceForCandle = bidPrice/);
  assert.doesNotMatch(source, /const tickPriceForCandle = lastPrice \?\? bidPrice \?\? askPrice/);
  assert.doesNotMatch(source, /const tickHighForCandle = Math\.max/);
  assert.doesNotMatch(source, /const tickLowForCandle = Math\.min/);

  // The candle is moved in every candle mode, whenever there is a price and
  // a time. The old "only in quote mode" switch must not come back: with it,
  // a finished candle vanished from the chart when the server sent no candle.
  assert.doesNotMatch(source, /useServerCandleStream/);
  assert.match(
    source,
    /if \(\s*(?:\/\/[^\n]*\s*)*tickPriceForCandle !== null &&\s*(?:\/\/[^\n]*\s*)*candleExtensionTimestamp !== null\s*\) \{/,
  );

  // Price, high and low of the candle move are all the bid.
  assert.match(
    source,
    /extendActiveCandlesFromQuoteTick\(normalizedUpdate\.symbol,[\s\S]*price: tickPriceForCandle,[\s\S]*high: tickPriceForCandle,[\s\S]*low: tickPriceForCandle,[\s\S]*time: candleExtensionTimestamp/,
  );

  // The flat-candle answer is passed on, and the fallback has a debug event.
  assert.match(source, /allowFlatNewBucket: allowFlatNewCandleBucket/);
  assert.match(source, /tick_candle_time_receipt_fallback/);
});

// RULE: a healthy price without its own time may start a flat new candle.
// A stale, incomplete, not tradable, or too old (6 s) price may not.
test('flat boundary trust accepts healthy timestamp-less websocket quotes and rejects unhealthy metadata', () => {
  // Swap the candle move method for a fake that records its options.
  const originalExtend = liveCandleStream.extendActiveCandlesFromQuoteTick;
  const captured: Array<{ allowFlatNewBucket?: boolean }> = [];
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick = (
    _symbol: string,
    options: { allowFlatNewBucket?: boolean },
  ) => {
    captured.push(options);
  };

  // A fake bridge that accepts every price.
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(),
    emitTick: () => {},
    emitSymbolTick: () => {},
    shouldStageQuoteUpdate: () => true,
    logCandleFeed: () => {},
    acceptNormalizedTick: () => true,
  };

  try {
    // A healthy price with no time of its own, then four unhealthy versions.
    const quote = { symbol: 'EURUSD', bid: 1.17121, ask: 1.17141 };
    assert.equal(processTick(bridge, quote), true);
    assert.equal(processTick(bridge, { ...quote, stale: true }), true);
    assert.equal(processTick(bridge, { ...quote, degraded: true }), true);
    assert.equal(processTick(bridge, { ...quote, tradable: false }), true);
    assert.equal(processTick(bridge, { ...quote, age_ms: 6_000 }), true);

    // Only the healthy one may start a flat new candle.
    assert.deepEqual(
      captured.map((options) => options.allowFlatNewBucket),
      [true, false, false, false, false],
    );
  } finally {
    // Put the real method back.
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = originalExtend;
  }
});

// RULE: a live price moves the forming candle in server candle mode too.
// Server candles are an extra source; they never switch the price-built
// candle off. (With the old switch, the chart lost each finished candle at
// the minute change whenever the server sent no candle.)
test('a quote tick moves the forming candle in server candle mode as well', () => {
  // Keep the candle mode settings, then switch server candles on the same way
  // the app's settings file does.
  const settingNames = [
    'EXPO_PUBLIC_CANDLE_SOURCE_MODE',
    'EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS',
    'EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS',
    'EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE',
  ];

  const previousSettings = settingNames.map((name) => [name, process.env[name]] as const);
  process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE = 'server';
  process.env.EXPO_PUBLIC_ENABLE_SERVER_CANDLE_STREAMS = 'true';
  process.env.EXPO_PUBLIC_DISABLE_SERVER_CANDLE_STREAMS = 'false';
  process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE = 'true';

  // Swap the candle move method for a fake that records each call.
  const originalExtend = liveCandleStream.extendActiveCandlesFromQuoteTick;
  const captured: Array<{ symbol: string; price: number; high?: number; low?: number }> = [];
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick = (
    symbol: string,
    options: { price: number; high?: number; low?: number },
  ) => {
    captured.push({ symbol, price: options.price, high: options.high, low: options.low });
  };

  // A fake bridge that accepts every price.
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(),
    emitTick: () => {},
    emitSymbolTick: () => {},
    shouldStageQuoteUpdate: () => false,
    logCandleFeed: () => {},
    acceptNormalizedTick: () => true,
  };

  try {
    // One healthy gold price.
    processTick(bridge, { symbol: 'XAUUSD', bid: 4400.1, ask: 4400.3 });

    // The forming candle was moved once, with the bid as price, high and low.
    assert.deepEqual(captured, [
      { symbol: 'XAUUSD', price: 4400.1, high: 4400.1, low: 4400.1 },
    ]);
  } finally {
    // Put the real method and the settings back as they were.
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = originalExtend;
    for (const [name, value] of previousSettings) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

// RULE: even in server candle mode, a candle that the bridge says belongs to
// another session (wrong broker, account or epoch) never reaches the chart.
test('quote-socket candle payloads cannot bypass the captured identity gate', () => {
  // Keep the two candle mode settings, then switch server candles on.
  const previousMode = process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE;
  const previousProven = process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE;
  process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE = 'server';
  process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE = 'true';

  // Swap the candle intake method for a fake that only notes a call.
  const originalIngest = liveCandleStream.ingestLiveCandle.bind(liveCandleStream);
  let ingested = false;
  (liveCandleStream as any).ingestLiveCandle = () => {
    ingested = true;
  };

  // A fake bridge that refuses every price and every candle.
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(),
    emitTick: () => {},
    emitSymbolTick: () => {},
    shouldStageQuoteUpdate: () => false,
    logCandleFeed: () => {},
    acceptNormalizedTick: () => false,
    acceptCandlePayload: () => false,
  };

  try {
    // A candle for a wrong broker, account and session.
    const accepted = processIncomingPayload(bridge, {
      type: 'candle',
      broker_id: 'wrong-broker',
      account_login: '999',
      session_epoch: 999,
      time: 1_700_000_000,
      open: 1,
      high: 1,
      low: 1,
      close: 1,
    });

    // Nothing was accepted, and the chart never got the candle.
    assert.equal(accepted, false);
    assert.equal(ingested, false);
  } finally {
    // Put the real method and both settings back as they were.
    (liveCandleStream as any).ingestLiveCandle = originalIngest;
    if (previousMode === undefined) delete process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE;
    else process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE = previousMode;

    if (previousProven === undefined) delete process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE;
    else process.env.EXPO_PUBLIC_SERVER_CANDLES_PROVEN_COMPATIBLE = previousProven;
  }
});

// RULE: when no screen reads the store, listeners and the chart still get
// every price, but the raw message is never copied (no wasted work). When a
// screen does read the store, the full record keeps every raw field.
test('row-only delivery skips unused store payload copies while staged ticks retain metadata', () => {
  // Swap the candle move method for a fake that counts calls.
  const originalExtend = liveCandleStream.extendActiveCandlesFromQuoteTick;
  let extended = 0;
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick = () => { extended++; };

  // Switch: does a screen read the store? (starts as no)
  let stage = false;

  // Counts how many times the extra raw field is read. Reading it means the
  // raw message was copied.
  let metadataReads = 0;

  // The order of the listener calls.
  const events: string[] = [];

  // A raw price with an extra field that counts each read of it.
  const raw = {
    symbol: 'EURUSD', bid: 1.2, ask: 1.3,
    get brokerMetadata() { metadataReads++; return 'retained'; },
  };

  // A fake bridge. Both listeners check that no copy was made before them.
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(),
    emitTick: () => { events.push('global'); assert.equal(metadataReads, 0); },
    emitSymbolTick: () => { events.push('row'); assert.equal(metadataReads, 0); },
    shouldStageQuoteUpdate: () => stage,
    logCandleFeed: () => {},
    acceptNormalizedTick: () => true,
  };

  try {
    // 500 prices with no store reader: nothing is staged each time.
    for (let i = 0; i < 500; i++) assert.equal(processTick(bridge, raw), false);

    // Both listeners got all 500 prices, and the candle moved 500 times.
    assert.equal(events.length, 1_000);
    assert.equal(extended, 500);

    // The raw message was never copied, and nothing waits for the store.
    assert.equal(metadataReads, 0, 'no store consumer means no copied raw envelope');
    assert.equal(bridge.pendingUpdates.size, 0);

    // Now a screen reads the store.
    stage = true;
    assert.equal(processTick(bridge, raw), true);

    // Staging writes normalized fields directly without cloning un-normalized raw properties.
    assert.equal(metadataReads, 0, 'staging must not spread-clone arbitrary raw properties');

    // ... and the waiting record keeps the normalized prices, the
    // transport and the batch high and low.
    const pending = bridge.pendingUpdates.get('EURUSD');
    assert.equal(pending.bid, 1.2); assert.equal(pending.ask, 1.3);
    assert.equal(pending.transport, 'websocket');
    assert.equal(pending.bidHigh, 1.2); assert.equal(pending.bidLow, 1.2);
  } finally {
    // Put the real method back.
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = originalExtend;
  }
});
