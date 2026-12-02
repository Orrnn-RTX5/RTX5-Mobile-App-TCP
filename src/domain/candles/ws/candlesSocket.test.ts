/**
 * ============================================================================
 * TEST FILE: candlesSocket.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the candle protocol rules in candlesSocketProtocol.ts:
 *     - only the exact, secure trading socket address of a broker is allowed,
 *     - app timeframes (M1, H1, ...) are translated to the server spelling
 *       (1m, 1h, ...),
 *     - channel names are built and read back correctly,
 *     - candles are unpacked from the different server message layouts.
 *   The last two tests check the live candle cleaner from the normalization
 *   folder: it must keep the candle start time apart from the server clock
 *   time, and turn every time into Unix seconds.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.ok(a)" means: a must exist (not empty, not null)
 *   - an empty text as the answer of the address check means "not allowed"
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The protocol helpers under test.
import {
  createCandleChannel,
  extractCandlePayloadContext,
  getCandlePayloadItems,
  resolveCandlesWsUrl,
  resolveCandleWsTimeframe,
} from './candlesSocketProtocol';

// The helper that cleans one live candle from the server (tested at the end).
import { normalizeLiveCandle } from '../normalization/candleNormalizer';

// RULE: only an exact, clean, secure trading socket address is accepted.
test('resolveCandlesWsUrl accepts only an exact validated trading websocket', () => {
  // No address at all -> not allowed.
  assert.equal(resolveCandlesWsUrl(undefined), '');

  // A clean secure address on an approved host -> given back unchanged.
  assert.equal(
    resolveCandlesWsUrl('wss://services.alpha-broker.com/ws/v2'),
    'wss://services.alpha-broker.com/ws/v2',
  );

  // The same address with a query part (a token) -> not allowed. The stored
  // base address must never carry a token; the broker API adds it later.
  assert.equal(resolveCandlesWsUrl('wss://services.alpha-broker.com/ws/v2?token=redacted'), '');
});

// RULE: unsafe or wrong kinds of address are refused, and no address is ever
// made up from them.
test('resolveCandlesWsUrl rejects cleartext, raw-IP, and REST origins without synthesis', () => {
  // Not encrypted (plain ws) -> not allowed.
  assert.equal(resolveCandlesWsUrl('ws://services.alpha-broker.com/ws/v2'), '');

  // A raw IP number instead of a host name -> not allowed.
  assert.equal(resolveCandlesWsUrl('wss://69.197.178.27/ws/v2'), '');

  // A web (https) REST address instead of a socket address -> not allowed.
  assert.equal(resolveCandlesWsUrl('https://services.alpha-broker.com/api/v2'), '');
});

// RULE: app timeframes are translated to the server spelling, and timeframes
// the app does not support give null.
test('resolveCandleWsTimeframe maps app timeframes to backend live-channel tokens', () => {
  // Supported timeframes. Gateway rejects '1M' as ambiguous and expects 'MN' for monthly candles.
  assert.equal(resolveCandleWsTimeframe('M1'), '1m');
  assert.equal(resolveCandleWsTimeframe('M5'), '5m');
  assert.equal(resolveCandleWsTimeframe('H1'), '1h');
  assert.equal(resolveCandleWsTimeframe('MN'), 'MN');

  // Three minutes, two hours and nonsense are not supported -> null.
  assert.equal(resolveCandleWsTimeframe('M3'), null);
  assert.equal(resolveCandleWsTimeframe('H2'), null);
  assert.equal(resolveCandleWsTimeframe('bad'), null);
});

// RULE: a channel name keeps the exact broker symbol (only upper-cased, the
// suffix stays) and uses the server timeframe spelling.
test('createCandleChannel preserves exact broker symbols and uses backend websocket timeframe tokens', () => {
  // A symbol with a dot suffix keeps the suffix.
  assert.equal(createCandleChannel('EURUSD.c', 'M1'), 'candles.EURUSD.C.1m');

  // A symbol with a letter suffix keeps the letter.
  assert.equal(createCandleChannel('XAUUSDm', 'H1'), 'candles.XAUUSDM.1h');
});

// RULE: the symbol and the timeframe can be read back from a channel name.
test('extractCandlePayloadContext parses v2 candle channels', () => {
  // The server spelling 1m comes back as the app spelling M1.
  assert.deepEqual(
    extractCandlePayloadContext({ channel: 'candles.EURUSD.1m' }),
    { symbol: 'EURUSD', tf: 'M1' },
  );
});

// RULE: candles are unpacked from all three v2 message layouts.
test('getCandlePayloadItems unwraps v2 snapshot and update payloads', () => {
  // Layout 1, a snapshot: a data object holding a list of candles.
  const snapshot = {
    channel: 'candles.EURUSD.1m',
    data: {
      candles: [
        { time: 1777431540, open: 1.17076, high: 1.17076, low: 1.17073, close: 1.17074, volume: 7 },
        { time: 1777431480, open: 1.17083, high: 1.17083, low: 1.17073, close: 1.17074, volume: 13 },
      ],
    },
  };

  // Layout 2, an update: a data object holding one candle field.
  const update = {
    channel: 'candles.EURUSD.1m',
    data: {
      candle: { time: 1777431600, open: 1.17074, high: 1.1708, low: 1.1707, close: 1.17078, volume: 5 },
    },
  };

  // Layout 3, a direct update: the data object IS the candle.
  const directUpdate = {
    channel: 'candles.EURUSD.1m',
    data: {
      type: 'candle',
      symbol: 'EURUSD',
      tf: '1m',
      time: 1777431660,
      open: 1.17078,
      high: 1.17082,
      low: 1.17072,
      close: 1.1708,
      volume: 6,
      closed: false,
    },
  };

  // The snapshot gives both candles.
  assert.equal(getCandlePayloadItems(snapshot).length, 2);

  // The update gives a list with its one candle.
  assert.deepEqual(getCandlePayloadItems(update), [update.data.candle]);

  // The direct update gives a list with the data object itself.
  assert.deepEqual(getCandlePayloadItems(directUpdate), [directUpdate.data]);
});

// RULE: the candle start time and the server clock time are kept apart.
// The start time places the candle on the chart; the server time only says
// when the last change happened.
test('normalizeLiveCandle keeps candle bucket time separate from backend server_time', () => {
  // A live candle with times written as date text.
  const candle = normalizeLiveCandle({
    event: 'candle.replace_last',
    channel: 'candles.XAUUSD.1m',
    symbol: 'XAUUSD',
    timeframe: '1m',
    time: '2026-06-30T11:30:00.000Z',
    server_time: '2026-06-30T11:30:12.500Z',
    open: 4030.51,
    high: 4031.16,
    low: 4029.66,
    close: 4031.11,
    volume: 55,
    closed: false,
  });

  // A candle came out.
  assert.ok(candle);

  // The start time is 11:30:00 in Unix seconds.
  assert.equal(candle.time, 1782819000);

  // The update time is 11:30:12 in Unix seconds (the half second is dropped).
  assert.equal(candle.updateTime, 1782819012);

  // The symbol is kept and the timeframe is in the app spelling.
  assert.equal(candle.symbol, 'XAUUSD');
  assert.equal(candle.timeframe, 'M1');

  // The candle is still growing (not closed).
  assert.equal(candle.closed, false);
});

// RULE: a bridge candle with a short timeframe field and a time already in
// Unix seconds is understood, and the time is not changed.
test('normalizeLiveCandle maps bridge tf and keeps server candle time as Unix seconds', () => {
  // A live candle with the time as a number of seconds.
  const candle = normalizeLiveCandle({
    type: 'candle',
    symbol: 'EURUSD',
    tf: '1m',
    time: 1_777_431_660,
    open: 1.17078,
    high: 1.17082,
    low: 1.17072,
    close: 1.1708,
    volume: 6,
    closed: false,
  });

  // A candle came out with the app timeframe spelling.
  assert.ok(candle);
  assert.equal(candle.timeframe, 'M1');

  // The time is still in seconds (not turned into milliseconds).
  assert.equal(candle.time, 1_777_431_660);
  assert.equal(candle.time * 1000, 1_777_431_660_000);

  // The candle is still growing (not closed).
  assert.equal(candle.closed, false);
});
