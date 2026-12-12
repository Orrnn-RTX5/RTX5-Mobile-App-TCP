/**
 * ============================================================================
 * TEST FILE: feedContractFrames.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   The server team wrote down the exact messages the price feed sends (the
 *   "backend contract"). This file copies real examples of those messages
 *   and checks that the app reads each one the right way:
 *     - answers to subscribe requests and error messages are control
 *       messages, not broken prices;
 *     - a snapshot gives one price per quoted symbol and skips symbols with
 *       no price;
 *     - a single price message is cleaned correctly (sequence as text,
 *       times in seconds or ms, session high and low, yesterday's close);
 *     - broken prices are still refused;
 *     - prices out of order and prices for another broker are refused;
 *     - a candle message goes to the live chart candle stream.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.ok(a)" means: a must be a real value (true, not null)
 *   - a text after the two values is the message shown when the check fails
 */
/**
 * Pins the /ws/feed pipeline to the real frames from Backend Contract v3
 * (MOBILE_APP_PROMPT_FROM_BACKEND.md, section 5.1).
 */
// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The live chart candle stream. The tests swap two of its methods for fakes.
import { liveCandleStream } from '../../../domain/candles/stream/liveCandleStream';

// Cleans one candle, to prove the routed candle is valid.
import { normalizeLiveCandle } from '../../../domain/candles/normalization/candleNormalizer';

// The check that refuses prices out of order or for another session.
import { evaluateQuoteStreamTick } from '../../../market/quoteStreamIntegrity';

// The price cleaner, the sequence reader, and the tick event type.
import { normalizeQuoteTickPayload, parseQuoteSequence, type QuoteTickEvent } from '../quoteTickNormalizer';

// The message helpers under test, and the bridge type.
import {
  isFeedCandleFrame,
  isFeedControlFrame,
  processIncomingPayload,
  type TickProcessorBridge,
} from './tickProcessor';

// EXAMPLE 1: the server's answer to our subscribe request (a control message).
// It lists the symbols, including one that does not exist.
const ACK_FRAME = {
  type: 'subscribed', symbols: ['EURUSD', 'BTCUSD', 'NOSUCHSYM'], broker_id: 'Orrnn',
  requested_symbols: ['EURUSD', 'BTCUSD', 'NOSUCHSYM'], wildcard: false, resolved_symbol_count: 3,
  server_time: 1790241466944, snapshot_follows: true,
};

// EXAMPLE 2: the snapshot sent right after the answer. EURUSD has a fresh
// price, BTCUSD has a stale (old) price, and NOSUCHSYM has no price at all.
const SNAPSHOT_FRAME = {
  type: 'snapshot', broker_id: 'Orrnn', requested_symbols: ['EURUSD', 'BTCUSD', 'NOSUCHSYM'], symbol_count: 3,
  quoted_symbol_count: 2, server_time_ms: 1790241466944, authority: 'rtx5_hub',
  symbols: [
    {
      symbol: 'EURUSD', broker_id: 'Orrnn', bid: 1.13736, ask: 1.13751, spread: 0.00015, daily_open: 1.13838,
      quote_time_ms: 1790241466611, quote_time_unix: 1790241466, age_ms: 333, age_sec: 0, has_quote: true, fresh: true,
      stale: false, tradable: true, market_state: 'live', state_reason: 'quoting normally', source: 'cserver',
      expected_source: 'cserver', source_mismatch: false, sequence: '293894', authority: 'rtx5_hub',
    },
    {
      symbol: 'BTCUSD', broker_id: 'Orrnn', bid: 83380.1, ask: 83440.1, has_quote: true, fresh: false,
      stale: true, tradable: false, market_state: 'delayed', quote_time_ms: 1790241400000, sequence: '293890',
    },
    { symbol: 'NOSUCHSYM', broker_id: 'Orrnn', has_quote: false, fresh: false, stale: true, market_state: 'no_quote' },
  ],
};

// EXAMPLE 3: one live price message (no type word). It has many time fields,
// the session high and low, and the sequence number written as text.
const TICK_FRAME = {
  symbol: 'BTCUSD', broker_id: 'Orrnn', bid: 83385.56, ask: 83445.56, spread: 60, daily_change_pct: -0.98,
  daily_open: 84305.69, previous_close: 84212.04,
  session: { high_bid: 83720.82, low_bid: 83200.08, high_ask: 83764.75, low_ask: 83265.36 },
  time: 1790241467, timestamp: 1790241467000, time_ms: 1790241467000, timestamp_ms: 1790241467000,
  provider_timestamp: 1790241467000, hub_ingest_timestamp: 1790241467000, hub_publish_timestamp: 1790241467000,
  age_ms: 0, source_seq: '293935', sequence: '293935', authority: 'rtx5_hub', expected_source: 'cserver',
  source_mismatch: false, age_sec: 0, stale: false, tradable: true, source: 'cserver',
};

// EXAMPLE 4: one live candle message for EURUSD on the one-minute timeframe.
const CANDLE_FRAME = {
  type: 'candle', symbol: 'EURUSD', tf: '1m', open: 1.1376, high: 1.137625, low: 1.137205, close: 1.137205,
  time: 1790241360, volume: 12, closed: false,
};

// EXAMPLE 5: the error the server sends when the app sends a ping it does
// not support.
const UNSUPPORTED_PING_ERROR = {
  type: 'error', code: 'unsupported_request',
  message: 'unsupported request type; supported: subscribe, unsubscribe, subscribe_candles, unsubscribe_candles',
  request: 'ping',
};

// Helper: builds a fake bridge (in place of the live price socket) that
// collects every tick handed out, and every "price dropped" debug event.
const createBridge = () => {
  // Ticks given to the all-symbol listeners.
  const ticks: QuoteTickEvent[] = [];

  // Details of each price the tick step refused.
  const dropped: unknown[] = [];
  const bridge: TickProcessorBridge = {
    pendingUpdates: new Map(),
    emitTick: (tick) => ticks.push(tick),
    emitSymbolTick: () => {},

    // Pretend a screen reads the store, so records go into the waiting list.
    shouldStageQuoteUpdate: () => true,

    // Keep only the "dropped before store" debug events.
    logCandleFeed: (event, details) => {
      if (event === 'tick_dropped_before_store') dropped.push(details);
    },

    // Accept every price and every candle (no session checks here).
    acceptNormalizedTick: () => true,
    acceptCandlePayload: () => true,
  };

  return { bridge, ticks, dropped };
};

// Helper: runs a piece of test code while the candle stream is replaced by
// fakes that only record their calls. The real methods are always put back.
const withStubbedCandleStream = <T>(run: (calls: { ingested: unknown[]; extended: unknown[] }) => T): T => {
  // Lists of the candles handed in, and of the candle moves asked for.
  const calls = { ingested: [] as unknown[], extended: [] as unknown[] };

  // Keep the real methods.
  const originalIngest = liveCandleStream.ingestLiveCandle;
  const originalExtend = liveCandleStream.extendActiveCandlesFromQuoteTick;

  // Put in the fakes.
  (liveCandleStream as any).ingestLiveCandle = (candle: unknown) => calls.ingested.push(candle);
  (liveCandleStream as any).extendActiveCandlesFromQuoteTick = (_symbol: string, options: unknown) =>
    calls.extended.push(options);
  try {
    // Run the test code with the recorded calls.
    return run(calls);
  } finally {
    // Put the real methods back.
    (liveCandleStream as any).ingestLiveCandle = originalIngest;
    (liveCandleStream as any).extendActiveCandlesFromQuoteTick = originalExtend;
  }
};

// RULE: subscribe answers and error messages are control messages. They give
// no tick, and they are NOT counted as broken prices.
test('subscribe ack and unsupported_request error frames are control frames, not dropped quotes', () => {
  // Each answer and error is seen as a control message; a price is not.
  assert.equal(isFeedControlFrame(ACK_FRAME), true);
  assert.equal(isFeedControlFrame(UNSUPPORTED_PING_ERROR), true);
  assert.equal(isFeedControlFrame({ type: 'subscribed_candles', symbols: ['EURUSD'], tf: '1m' }), true);
  assert.equal(isFeedControlFrame(TICK_FRAME), false);

  // Feeding them through the main entry gives "nothing new" each time ...
  const { bridge, ticks, dropped } = createBridge();
  assert.equal(processIncomingPayload(bridge, ACK_FRAME), false);
  assert.equal(processIncomingPayload(bridge, UNSUPPORTED_PING_ERROR), false);
  assert.equal(processIncomingPayload(bridge, { type: 'subscribed_candles', symbols: ['EURUSD'], tf: '1m' }), false);

  // ... no tick, and no dropped price.
  assert.equal(ticks.length, 0);
  assert.equal(dropped.length, 0);
});

// RULE: a snapshot gives one tick per symbol that has a price, quietly skips
// the symbol without a price, and keeps the stale flag and the market state.
test('snapshot frame yields quotes, skips has_quote:false and keeps stale + market_state', () => {
  withStubbedCandleStream(() => {
    const { bridge, ticks, dropped } = createBridge();

    // The snapshot gives new prices.
    assert.equal(processIncomingPayload(bridge, SNAPSHOT_FRAME), true);

    // Two ticks, in order. The symbol without a price is not an error.
    assert.deepEqual(ticks.map((tick) => tick.symbol), ['EURUSD', 'BTCUSD']);
    assert.equal(dropped.length, 0, 'NOSUCHSYM (has_quote:false) is skipped silently');

    // EURUSD: prices, sequence as a number, live state, and the quote time.
    const [eurusd, btcusd] = ticks;
    assert.equal(eurusd.bid, 1.13736);
    assert.equal(eurusd.ask, 1.13751);
    assert.equal(eurusd.sequence, 293894);
    assert.equal(eurusd.marketState, 'live');
    assert.equal(eurusd.stale, false);
    assert.equal(eurusd.feedTickAt, 1790241466611, 'quote_time_ms is the quote clock');

    // BTCUSD: marked stale and delayed, also in the waiting list for the store.
    assert.equal(btcusd.stale, true, 'stale entries are marked stale (greyed)');
    assert.equal(btcusd.marketState, 'delayed');
    assert.equal(bridge.pendingUpdates.get('BTCUSD')?.stale, true);
  });
});

// RULE: a plain price message is cleaned right: the text sequence becomes a
// number, the ms time is used, and the session high/low, yesterday's close,
// daily open and daily change are read.
test('bare tick frame: string sequence, timestamp_ms, session high/low, previous_close', () => {
  // Clean the price; it must succeed.
  const result = normalizeQuoteTickPayload(TICK_FRAME);
  assert.equal(result.ok, true);

  // Tell the type checker that the result is the success shape.
  if (!result.ok) return;
  const update = result.update;

  // Check each cleaned field.
  assert.equal(update.symbol, 'BTCUSD');
  assert.equal(update.sequence, 293935);
  assert.equal(update.timestamp, 1790241467000);
  assert.equal(update.timestampSource, 'feed');
  assert.equal(update.high, 83720.82);
  assert.equal(update.low, 83200.08);
  assert.equal(update.previousClose, 84212.04);
  assert.equal(update.dailyOpen, 84305.69);
  assert.equal(update.changePct, -0.98);
});

// RULE: a yesterday's close of 0 means "unknown" (one broker sends 0).
test('previous_close: 0 is treated as unknown (Trivanta)', () => {
  const result = normalizeQuoteTickPayload({ ...TICK_FRAME, previous_close: 0 });
  assert.equal(result.ok, true);
  if (!result.ok) return;

  // The zero is not kept.
  assert.equal(result.update.previousClose, undefined);
});

// RULE: when only the seconds time is sent, the cleaner keeps it in seconds,
// and the tick event later gives the feed time in ms.
test('`time` alone is Unix seconds and is scaled to milliseconds downstream', () => {
  // Remove every ms time field, so only the seconds time is left.
  const { timestamp_ms, timestamp, time_ms, provider_timestamp, hub_ingest_timestamp, hub_publish_timestamp, ...secondsOnly } =
    TICK_FRAME;

  // Mark the removed values as used, so the code checker does not complain.
  void timestamp_ms; void timestamp; void time_ms; void provider_timestamp; void hub_ingest_timestamp; void hub_publish_timestamp;

  // The cleaner keeps the seconds value.
  const result = normalizeQuoteTickPayload(secondsOnly);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.update.timestamp, 1790241467);

  // Through the main entry, the tick's feed time is in ms.
  const { bridge, ticks } = createBridge();
  withStubbedCandleStream(() => processIncomingPayload(bridge, secondsOnly));
  assert.equal(ticks[0]?.feedTickAt, 1790241467000);
});

// RULE: a price with ask below bid, or without a bid, is still refused.
test('ask < bid and missing bid/ask ticks are still dropped', () => {
  // Ask below bid: refused.
  assert.equal(normalizeQuoteTickPayload({ ...TICK_FRAME, ask: 83000 }).ok, false);

  // No bid: refused.
  const { bid, ...noBid } = TICK_FRAME;
  void bid;
  assert.equal(normalizeQuoteTickPayload(noBid).ok, false);
});

// RULE: sequence numbers sent as text are compared as numbers, so a lower
// number is refused as out of order and a higher one is accepted.
test('string sequences are compared numerically, including "293935"', () => {
  // Reading sequences: number text becomes a number (spaces removed), a
  // number stays a number, other text stays text, empty text is unknown.
  assert.equal(parseQuoteSequence('293935'), 293935);
  assert.equal(parseQuoteSequence(' 42 '), 42);
  assert.equal(parseQuoteSequence(7), 7);
  assert.equal(parseQuoteSequence('abc-1'), 'abc-1');
  assert.equal(parseQuoteSequence(''), undefined);

  // The session the prices must belong to.
  const identity = { brokerId: 'Orrnn', accountLogin: '200074', sessionEpoch: 1 };

  // The first price is accepted and gives a cursor (the last accepted point).
  const first = normalizeQuoteTickPayload(TICK_FRAME);
  assert.ok(first.ok);
  if (!first.ok) return;
  const accepted = evaluateQuoteStreamTick(TICK_FRAME, first.update, identity);
  assert.equal(accepted.accepted, true);
  if (!accepted.accepted) return;
  assert.equal(accepted.cursor.sequence, 293935);

  // "99999" < "293935" numerically even though it is larger as a string.
  // So the lower sequence is refused as out of order.
  const lower = normalizeQuoteTickPayload({ ...TICK_FRAME, sequence: '99999', source_seq: '99999', bid: 83386 });
  assert.ok(lower.ok);
  if (!lower.ok) return;
  assert.deepEqual(
    evaluateQuoteStreamTick(TICK_FRAME, lower.update, identity, accepted.cursor),
    { accepted: false, reason: 'lower_sequence' },
  );

  // The next sequence number, a little later, is accepted.
  const next = normalizeQuoteTickPayload({
    ...TICK_FRAME, sequence: '293936', source_seq: '293936', timestamp_ms: 1790241467100, bid: 83386,
  });

  assert.ok(next.ok);
  if (!next.ok) return;
  assert.equal(evaluateQuoteStreamTick(TICK_FRAME, next.update, identity, accepted.cursor).accepted, true);
});

// RULE: the broker name on a price matches the session in any letter case,
// but a different broker is refused.
test('broker_id is compared to the session ignoring case', () => {
  const result = normalizeQuoteTickPayload(TICK_FRAME);
  assert.ok(result.ok);
  if (!result.ok) return;

  // Three spellings of the same broker are all accepted.
  for (const brokerId of ['Orrnn', 'orrnn', 'ORRNN']) {
    assert.equal(
      evaluateQuoteStreamTick(TICK_FRAME, result.update, { brokerId, accountLogin: '1', sessionEpoch: 1 }).accepted,
      true,
      brokerId,
    );
  }

  // Another broker is refused.
  assert.equal(
    evaluateQuoteStreamTick(TICK_FRAME, result.update, { brokerId: 'trivanta-markets', accountLogin: '1', sessionEpoch: 1 }).accepted,
    false,
  );
});

// RULE: in the default candle mode, a feed candle message goes to the live
// candle stream (with its time and the app's timeframe name), is not a price,
// and later prices still move the forming candle.
test('/ws/feed candle frames are routed to the live candle stream in the default quote mode', () => {
  // Remove the candle mode setting, so the default mode is used.
  const previousMode = process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE;
  delete process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE;
  try {
    // The example is seen as a feed candle message.
    assert.equal(isFeedCandleFrame(CANDLE_FRAME), true);
    withStubbedCandleStream((calls) => {
      const { bridge, ticks, dropped } = createBridge();

      // The candle is handed over exactly once.
      assert.equal(processIncomingPayload(bridge, CANDLE_FRAME), true);
      assert.equal(calls.ingested.length, 1);

      // It keeps its time, and its timeframe uses the app's name (M1).
      assert.equal((calls.ingested[0] as Record<string, unknown>).time, 1790241360);
      assert.equal((calls.ingested[0] as Record<string, unknown>).timeframe, 'M1');

      // The handed-over candle is a valid candle with the right close price.
      const liveCandle = normalizeLiveCandle(calls.ingested[0]);
      assert.ok(liveCandle, 'the routed feed candle is a valid live candle');
      assert.equal(liveCandle?.close, 1.137205);

      // No tick and no dropped price came from the candle.
      assert.equal(ticks.length, 0, 'a candle frame is not a quote');
      assert.equal(dropped.length, 0);

      // Quote-driven extension of the active candle is kept.
      // A price message still moves the forming candle once.
      processIncomingPayload(bridge, TICK_FRAME);
      assert.equal(calls.extended.length, 1);
    });
  } finally {
    // Put the candle mode setting back as it was.
    if (previousMode === undefined) delete process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE;
    else process.env.EXPO_PUBLIC_CANDLE_SOURCE_MODE = previousMode;
  }
});

// RULE: `?batch=true` JSON arrays may carry wrapped `{"type":"ticks","ticks":[...]}`
// envelopes alongside `candle` and `snapshot` frames. Wrapped ticks must be unwrapped
// and processed (never dropped as `missing_symbol`), and snapshot items must carry
// `fromFeedSnapshot: true`.
test('batched JSON arrays unwrap nested `type: "ticks"` envelopes alongside candle and snapshot frames', () => {
  withStubbedCandleStream((calls) => {
    const { bridge, ticks, dropped } = createBridge();

    const batchPayload = [
      CANDLE_FRAME,
      SNAPSHOT_FRAME,
      { type: 'ticks', ticks: [TICK_FRAME] },
      ACK_FRAME,
    ];

    assert.equal(processIncomingPayload(bridge, batchPayload), true);
    assert.equal(dropped.length, 0, 'batched ticks envelope must never be dropped as missing_symbol');
    assert.equal(calls.ingested.length, 1, 'batched candle frame still routes cleanly');

    // 2 quoted symbols from SNAPSHOT_FRAME + 1 live tick from nested `ticks` envelope.
    assert.deepEqual(ticks.map((tick) => tick.symbol), ['EURUSD', 'BTCUSD', 'BTCUSD']);
    assert.equal(ticks[0].fromFeedSnapshot, true);
    assert.equal(ticks[1].fromFeedSnapshot, true);
    assert.equal(ticks[2].fromFeedSnapshot, undefined);
    assert.equal(ticks[2].bid, TICK_FRAME.bid);
    assert.equal(ticks[2].tradable, true);
  });
});
