/**
 * ============================================================================
 * TEST FILE: quoteTickNormalizer.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the main function of quoteTickNormalizer.ts, the one that turns
 *   any raw price message into one clean price update. Each test builds a
 *   message the way a real server could send it (other field names, prices
 *   as text, data nested inside other objects, missing fields ...) and then
 *   checks the clean result, or the reason why it was refused.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - the line that returns early when the result is not ok stops the test
 *     there; the check just above it has already failed in that case
 *   - symbols come back in capital letters, because the cleaner makes them so
 */

// Node's built-in tools: "assert" checks values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The function under test.
import { normalizeQuoteTickPayload } from './quoteTickNormalizer';

// RULE: other names for bid and ask (and prices sent as text) are understood,
// and a broker symbol with a suffix keeps its suffix.
test('normalizeQuoteTickPayload maps bid ask aliases and broker symbol suffixes', () => {
  // The prices use the longer field names and are written as text.
  const result = normalizeQuoteTickPayload({
    symbol: 'XAUUSDm',
    bidPrice: '2300.10',
    askPrice: '2300.40',
    serverTime: 1713705000,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // Canonical symbol is uppercased while rawSymbol preserves broker-exact suffix casing.
  assert.equal(result.update.symbol, 'XAUUSDM');
  assert.equal(result.update.rawSymbol, 'XAUUSDm');
  assert.equal(result.update.bid, 2300.1);
  assert.equal(result.update.ask, 2300.4);
  assert.equal(result.update.timestamp, 1713705000);
});

// RULE: a price inside a nested quote object is found, even with one-letter
// field names.
test('normalizeQuoteTickPayload accepts nested quote objects from transport payloads', () => {
  // Everything sits inside a quote object; s, b and a are the short names.
  const result = normalizeQuoteTickPayload({
    quote: {
      s: 'EURUSD.c',
      b: 1.085,
      a: 1.0852,
      lastPrice: 1.0851,
      lastTickAt: '1713705060',
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // Canonical symbol is uppercased while rawSymbol preserves broker-exact `.c` suffix casing.
  assert.equal(result.update.symbol, 'EURUSD.C');
  assert.equal(result.update.rawSymbol, 'EURUSD.c');
  assert.equal(result.update.bid, 1.085);
  assert.equal(result.update.ask, 1.0852);
  assert.equal(result.update.last, 1.0851);
  assert.equal(result.update.timestamp, 1713705060);
});

// RULE: a price two levels deep (a tick inside a payload) is found, and a
// written creation date is used as the time.
test('normalizeQuoteTickPayload accepts nested payload tick objects and createdAt timestamps', () => {
  const result = normalizeQuoteTickPayload({
    type: 'quote',
    payload: {
      tick: {
        instrumentSymbol: 'XAUUSD.c',
        bid_price: '2320.10',
        ask_price: '2320.45',
        createdAt: '2024-03-22T10:06:05.000Z',
      },
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // The written date is turned into milliseconds; rawSymbol preserves `.c` suffix casing.
  assert.equal(result.update.symbol, 'XAUUSD.C');
  assert.equal(result.update.rawSymbol, 'XAUUSD.c');
  assert.equal(result.update.bid, 2320.1);
  assert.equal(result.update.ask, 2320.45);
  assert.equal(result.update.timestamp, 1711101965000);
});

// RULE: a message with a bid but no ask is refused, even when the symbol can
// be read from the channel name.
test('normalizeQuoteTickPayload rejects channel-scoped quote ticks missing ask', () => {
  const result = normalizeQuoteTickPayload({
    event: 'quote.tick',
    channel: 'quotes.EURUSD',
    data: {
      bid: '1.07123',
      tick_time: '2026-06-25T10:00:00.000Z',
      sequence: '991881',
      source_tick_id: 'tick-991881',
    },
  });

  // Refused for "no valid bid and ask"; the top-level field names are given.
  assert.deepEqual(result, {
    ok: false,
    reason: 'missing_bid_ask',
    rawKeys: ['event', 'channel', 'data'],
  });
});

// RULE: when there is no symbol field, the symbol is taken from the channel
// name, and the prices are found inside a nested price object.
test('normalizeQuoteTickPayload accepts nested price envelopes with channel symbol fallback', () => {
  const result = normalizeQuoteTickPayload({
    channel: 'ticks.XAUUSD',
    price: {
      bid: 2331.1,
      ask: 2331.4,
      server_time: '2026-06-25T10:00:00.050Z',
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.update.symbol, 'XAUUSD');
  assert.equal(result.update.bid, 2331.1);
  assert.equal(result.update.ask, 2331.4);
  assert.equal(result.update.timestamp, 1782381600050);
});

// RULE: a time field in milliseconds wins over a time field in seconds, and
// a sequence written as digits becomes a number.
test('normalizeQuoteTickPayload accepts explicit millisecond timestamp fields', () => {
  const result = normalizeQuoteTickPayload({
    type: 'ticks',
    data: {
      symbol: 'EURUSD',
      bid: 1.07123,
      ask: 1.07135,
      time: 1780000000,
      timestamp_ms: 1780000000123,
      source_seq: '100',
      tick_id: 'example',
    },
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // The millisecond field was chosen.
  assert.equal(result.update.symbol, 'EURUSD');
  assert.equal(result.update.timestamp, 1780000000123);

  // Decimal sequence strings are parsed to numbers for the ordering gate.
  assert.equal(result.update.sequence, 100);
  assert.equal(result.update.tickId, 'example');
});

// RULE: a price without any time is still accepted (so the bid and ask can be
// shown), but the time is marked as missing, so charts do not use it.
test('normalizeQuoteTickPayload can update bid ask UI store while flagging missing candle timestamp', () => {
  // No time field and no fallback time.
  const result = normalizeQuoteTickPayload({
    symbol: 'BTCUSD',
    bid: 85000,
    ask: 85025,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.update.bid, 85000);
  assert.equal(result.update.ask, 85025);

  // No time, and the source says it is missing.
  assert.equal(result.update.timestamp, null);
  assert.equal(result.update.timestampSource, 'missing');
});

// RULE: when the message has no time but the caller gives a receive time,
// that time is used and marked as a receive time.
test('normalizeQuoteTickPayload uses receive-time fallback when socket feed omits timestamp', () => {
  // The second value is the receive time given by the caller.
  const result = normalizeQuoteTickPayload(
    {
      symbol: 'BTCUSD',
      bid: 85000,
      ask: 85025,
    },
    1713705123456,
  );

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.update.bid, 85000);
  assert.equal(result.update.ask, 85025);

  // The receive time is used, and the source says so.
  assert.equal(result.update.timestamp, 1713705123456);
  assert.equal(result.update.timestampSource, 'received_at');
});

// RULE: all the extra fields the live feed really sends are read, including
// today's high and low that sit only inside the session object.
test('normalizeQuoteTickPayload maps verified live feed session fields', () => {
  // A message shaped like a real live feed message.
  const result = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.17121,
    ask: 1.17141,
    daily_open: 1.17223,
    previous_close: 1.17204,
    source: 'rtx_market_data',
    authority: 'rtx5_hub',
    stale: false,
    degraded: false,
    tradable: true,
    age_ms: 12,
    session: {
      high_bid: 1.17269,
      low_bid: 1.16773,
      high_ask: 1.17272,
      low_ask: 1.16776,
    },
    time: 1777409940,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // Symbol and prices.
  assert.equal(result.update.symbol, 'EURUSD');
  assert.equal(result.update.rawSymbol, 'EURUSD');
  assert.equal(result.update.bid, 1.17121);
  assert.equal(result.update.ask, 1.17141);

  // Daily facts, source details, yes/no flags and age.
  assert.equal(result.update.dailyOpen, 1.17223);
  assert.equal(result.update.previousClose, 1.17204);
  assert.equal(result.update.source, 'rtx_market_data');
  assert.equal(result.update.authority, 'rtx5_hub');
  assert.equal(result.update.stale, false);
  assert.equal(result.update.degraded, false);
  assert.equal(result.update.tradable, true);
  assert.equal(result.update.ageMs, 12);

  // High and low come from the session object (the bid values).
  assert.equal(result.update.high, 1.17269);
  assert.equal(result.update.low, 1.16773);

  // The time stays in seconds here; another helper converts it later.
  assert.equal(result.update.timestamp, 1777409940);
});

// RULE: the other name for the "degraded" flag is understood too.
test('normalizeQuoteTickPayload preserves degraded flag aliases', () => {
  const result = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.17121,
    ask: 1.17141,
    is_degraded: true,
    time: 1777409940,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.update.degraded, true);
});

// RULE: other names for decimals, price step and tick size are understood,
// and values sent as text become numbers.
test('normalizeQuoteTickPayload maps backend precision aliases', () => {
  const result = normalizeQuoteTickPayload({
    symbol: 'GBPUSD',
    bid: 1.33628,
    ask: 1.3364,
    symbol_digits: '5',
    point: '0.00001',
    tick_size: '0.00001',
    time: 1777409940,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  assert.equal(result.update.digits, 5);
  assert.equal(result.update.point, 0.00001);
  assert.equal(result.update.tickSize, 0.00001);
});

// RULE: a volume of zero is kept, but a negative volume is dropped (the price
// itself is still accepted).
test('normalizeQuoteTickPayload accepts only non-negative backend volume', () => {
  // A tick volume of zero, written as text.
  const accepted = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.17121,
    ask: 1.17141,
    tick_volume: '0',
  });

  // A negative volume.
  const rejected = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.17121,
    ask: 1.17141,
    volume: -1,
  });

  // Zero is kept as zero.
  assert.equal(accepted.ok, true);
  if (accepted.ok) {
    assert.equal(accepted.update.volume, 0);
  }

  // The price is accepted, but the negative volume is left out.
  assert.equal(rejected.ok, true);
  if (rejected.ok) {
    assert.equal(rejected.update.volume, undefined);
  }
});

// RULE: a broker variant symbol is never shortened to the base symbol.
test('normalizeQuoteTickPayload keeps raw broker variants distinct from the base symbol', () => {
  const result = normalizeQuoteTickPayload({
    symbol: 'EURUSD.X1782',
    bid: 1.17121,
    ask: 1.17141,
    time: 1777409940,
  });

  assert.equal(result.ok, true);
  if (!result.ok) return;

  // The full variant name is kept in both fields.
  assert.equal(result.update.symbol, 'EURUSD.X1782');
  assert.equal(result.update.rawSymbol, 'EURUSD.X1782');
});

// RULE: a bid that is not a real number is refused, so it can never reach
// the chart candles.
test('normalizeQuoteTickPayload rejects non-finite bid ask before it reaches candles', () => {
  // The bid is NaN ("not a number").
  const result = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    bidPrice: Number.NaN,
    askPrice: 2300.4,
    serverTime: 1713705000,
  });

  // Refused, with the reason and the field names of the message.
  assert.deepEqual(result, {
    ok: false,
    reason: 'missing_bid_ask',
    rawKeys: ['symbol', 'bidPrice', 'askPrice', 'serverTime'],
  });
});

// RULE: an ask of zero is not a valid price, so the message is refused.
test('normalizeQuoteTickPayload rejects invalid ask when ask is present', () => {
  const result = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.07123,
    ask: 0,
    time: 1780000000,
  });

  // Refused, with the reason and the field names of the message.
  assert.deepEqual(result, {
    ok: false,
    reason: 'missing_bid_ask',
    rawKeys: ['symbol', 'bid', 'ask', 'time'],
  });
});

// RULE: backend volume aliases, nested stats objects, comma strings, and MT5
// payloads that send `volume: 0` alongside a positive `tick_volume` all produce
// the exact backend volume without dropping it.
test('normalizeQuoteTickPayload resolves backend volume aliases and prefers positive tick_volume over zero volume', () => {
  const mt5TickVolume = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.17121,
    ask: 1.17141,
    volume: 0,
    tick_volume: 4520,
  });

  assert.equal(mt5TickVolume.ok, true);
  if (mt5TickVolume.ok) {
    assert.equal(mt5TickVolume.update.volume, 4520);
  }

  const nestedStats = normalizeQuoteTickPayload({
    symbol: 'XAUUSD',
    bid: 2650.1,
    ask: 2650.3,
    stats: { session_volume: '12,340' },
  });

  assert.equal(nestedStats.ok, true);
  if (nestedStats.ok) {
    assert.equal(nestedStats.update.volume, 12340);
  }

  const shortAlias = normalizeQuoteTickPayload({
    symbol: 'BTCUSD',
    bid: 83000,
    ask: 83050,
    v: 912,
  });

  assert.equal(shortAlias.ok, true);
  if (shortAlias.ok) {
    assert.equal(shortAlias.update.volume, 912);
  }

  const tickCountAndReal = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.0845,
    ask: 1.0847,
    tick_count: 340,
    REAL_VOLUME: 12500,
  });

  assert.equal(tickCountAndReal.ok, true);
  if (tickCountAndReal.ok) {
    assert.equal(tickCountAndReal.update.tickVolume, 340);
    assert.equal(tickCountAndReal.update.realVolume, 12500);
    assert.equal(tickCountAndReal.update.volume, 340);
  }

  const ticksOnly = normalizeQuoteTickPayload({
    symbol: 'GBPUSD',
    bid: 1.261,
    ask: 1.2612,
    ticks: 89,
  });

  assert.equal(ticksOnly.ok, true);
  if (ticksOnly.ok) {
    assert.equal(ticksOnly.update.tickVolume, 89);
    assert.equal(ticksOnly.update.volume, 89);
  }
});

// RULE: flat canonical broker ticks hit the zero-allocation fast-path with full
// field parity while non-canonical aliases & higher-priority fields still fall through cleanly.
test('normalizeQuoteTickPayload canonical flat fast-path preserves exact parity with full path', () => {
  const canonical = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.105,
    ask: 1.1052,
    timestamp: 1_790_241_467_000,
    volume: 120,
    open: 1.101,
    high: 1.108,
    low: 1.1,
    close: 1.1051,
    change: 0.0041,
    change_pct: 0.37,
    spread: 0.0002,
    digits: 5,
  });

  assert.equal(canonical.ok, true);
  if (!canonical.ok) return;
  assert.equal(canonical.update.symbol, 'EURUSD');
  assert.equal(canonical.update.rawSymbol, 'EURUSD');
  assert.equal(canonical.update.bid, 1.105);
  assert.equal(canonical.update.ask, 1.1052);
  assert.equal(canonical.update.last, 1.1051);
  assert.equal(canonical.update.open, 1.101);
  assert.equal(canonical.update.dailyOpen, 1.101);
  assert.equal(canonical.update.high, 1.108);
  assert.equal(canonical.update.low, 1.1);
  assert.equal(canonical.update.dailyChange, 0.0041);
  assert.equal(canonical.update.changePct, 0.37);
  assert.equal(canonical.update.spread, 0.0002);
  assert.equal(canonical.update.volume, 120);
  assert.equal(canonical.update.digits, 5);
  assert.equal(canonical.update.timestamp, 1_790_241_467_000);
  assert.equal(canonical.update.timestampSource, 'feed');

  // Canonical zero timestamp falls back cleanly to received_at / missing.
  const zeroTsWithFallback = normalizeQuoteTickPayload(
    { symbol: 'EURUSD', bid: 1.1, ask: 1.1002, timestamp: 0, volume: 0 },
    1_790_241_500_000,
  );
  assert.equal(zeroTsWithFallback.ok, true);
  if (zeroTsWithFallback.ok) {
    assert.equal(zeroTsWithFallback.update.timestamp, 1_790_241_500_000);
    assert.equal(zeroTsWithFallback.update.timestampSource, 'received_at');
    assert.equal(zeroTsWithFallback.update.volume, 0);
  }

  // Canonical has_quote: false reports no_quote; crossed ask < bid reports missing_bid_ask.
  assert.deepEqual(normalizeQuoteTickPayload({ symbol: 'EURUSD', has_quote: false }), {
    ok: false,
    reason: 'no_quote',
    rawKeys: ['symbol', 'has_quote'],
  });
  assert.deepEqual(normalizeQuoteTickPayload({ symbol: 'EURUSD', bid: 1.2, ask: 1.1 }), {
    ok: false,
    reason: 'missing_bid_ask',
    rawKeys: ['symbol', 'bid', 'ask'],
  });

  // Adding a higher-priority non-canonical field (`last` over `close`, `provider_timestamp` over `timestamp`)
  // falls through to the full path and preserves exact legacy precedence.
  const mixed = normalizeQuoteTickPayload({
    symbol: 'EURUSD',
    bid: 1.105,
    ask: 1.1052,
    close: 1.1049,
    last: 1.1051,
    timestamp: 1_790_241_467_000,
    provider_timestamp: 1_790_241_468_500,
  });
  assert.equal(mixed.ok, true);
  if (mixed.ok) {
    assert.equal(mixed.update.last, 1.1051);
    assert.equal(mixed.update.timestamp, 1_790_241_468_500);
  }
});
