// ============================================================================
// FILE: src/utils/backendPriceReadouts.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Integration tests verifying that live quote snapshots preserve exact
//   backend/LP decimal digits across Quotes, Chart trade buttons, and OHLC.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeQuoteTickPayload } from '../api/ws/quoteTickNormalizer';
import { applyLiveQuoteTickToSnapshot } from '../features/quotes/liveQuoteSnapshot';
import { resolveChartDisplayDecimals } from '../features/chart/chartPricePrecision';
import { splitFormattedChartTradePrice } from '../features/chart/components/ChartTradeButtonsFeature/pricePresentation';
import { formatBackendPrice } from './backendPrice';
import { fmt } from './format';
import { normalizeHistoryCandle } from '../domain/candles/normalization/candleNormalizer';
import { convertCandlesForChart } from '../domain/candles/normalization/chartAdapter';
import { resolveQuoteDisplayDigits } from './quoteSpread';

test('live readouts preserve exact backend/LP digits across all instrument classes', () => {
  const cases = [
    { symbol: 'EURUSD', digits: 5, bid: 1.11854, ask: 1.11867, text: ['1.11854', '1.11867'] },
    { symbol: 'EURUSD.PRO', digits: 5, bid: 1.1184800000000001, ask: 1.11867, text: ['1.11848', '1.11867'] },
    { symbol: 'EURJPY', digits: 3, bid: 176.985, ask: 177.009, text: ['176.985', '177.009'] },
    { symbol: 'USDJPY', digits: 3, bid: 158.23, ask: 158.23899999999998, text: ['158.230', '158.239'] },
    { symbol: 'XAGUSD', digits: 2, bid: 58.872, ask: 58.931, text: ['58.87', '58.93'] },
    { symbol: 'BTCUSD', digits: 2, bid: 82535.65000000001, ask: 82558.15000000001, text: ['82535.65', '82558.15'] },
    { symbol: 'XAUUSD', digits: 2, bid: 4122.237, ask: 4122.459, text: ['4122.24', '4122.46'] },
    { symbol: 'US30', digits: 1, bid: 50685, ask: 50700.2, text: ['50685.0', '50700.2'] },
    { symbol: 'WHOLE', digits: 0, bid: 123, ask: 124, text: ['123', '124'] },
  ];

  for (const payload of cases) {
    const normalized = normalizeQuoteTickPayload(payload, 1700000000000);
    assert.equal(normalized.ok, true);
    const tick = { ...normalized.update, receivedAt: 1700000000000, timestamp: 1700000000000 };
    const snapshot = applyLiveQuoteTickToSnapshot(payload.symbol, undefined, tick, 1);
    assert.ok(snapshot);
    const displayDigits = resolveQuoteDisplayDigits(payload.symbol, snapshot.bid, snapshot.digits, snapshot.point);
    for (const side of ['bid', 'ask'] as const) {
      const expected = payload.text[side === 'bid' ? 0 : 1];
      assert.equal(formatBackendPrice(snapshot[side], '--', displayDigits), expected);
      assert.equal(snapshot[side], payload[side]);

      const parts = splitFormattedChartTradePrice(formatBackendPrice(snapshot[side], '--', displayDigits));
      assert.equal(parts.leading + parts.trailing, expected);
    }
  }
});

test('price scales keep broker precision matching backend readouts', () => {
  const bid = 58.872;
  const scaleDigits = resolveChartDisplayDecimals({ instrumentDigits: 2, liveQuoteBid: bid, liveQuoteAsk: 58.931 });
  assert.equal(scaleDigits, 2);
  assert.equal(fmt.price(bid, scaleDigits), '58.87');
  assert.equal(formatBackendPrice(bid, '--', scaleDigits), '58.87');
  const forexScaleDigits = resolveChartDisplayDecimals({ instrumentDigits: 5, liveQuoteBid: 1.11854, liveQuoteAsk: 1.11867 });
  assert.equal(forexScaleDigits, 5);
  assert.equal(fmt.price(1.11854, forexScaleDigits), '1.11854');
  assert.equal(formatBackendPrice(1.11854, '--', forexScaleDigits), '1.11854');
});

test('BTCUSD OHLC readouts preserve exact backend decimals without float tails', () => {
  const raw = {
    time: 1791528300, open: 82512.79, high: 82554.83,
    low: 82469.79, close: 82535.65000000001,
  };

  const normalized = normalizeHistoryCandle(raw);
  assert.ok(normalized);
  const [candle] = convertCandlesForChart([normalized]);
  assert.ok(candle);
  const expected = { open: '82512.79', high: '82554.83', low: '82469.79', close: '82535.65' };
  for (const field of ['open', 'high', 'low', 'close'] as const) {
    assert.equal(candle[field], raw[field]);
    assert.equal(formatBackendPrice(candle[field], '--', 2), expected[field]);
  }
});
