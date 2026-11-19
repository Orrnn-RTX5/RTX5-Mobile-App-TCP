// =============================================================================
// FILE: chartPricePrecision.test.ts
//
// Tests for chartPricePrecision.ts, which decides how many decimals the chart shows for prices
// (for example 5 for EURUSD, 2 for gold, 3 for USDJPY). The function looks at several sources in a
// fixed order: the instrument's own digits from the server, its point and tick size (smallest
// price step), the digits sent with the live quote, and the decimals seen in real prices. How it
// checks: it runs the real functions with sample inputs and compares the number of decimals they
// return.
// =============================================================================

// Test tools and the functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  inferChartPriceDecimalsFromValues,
  normalizeChartDisplayDecimals,
  normalizeChartPriceStepDecimals,
  resolveChartDisplayDecimals,
} from './chartPricePrecision.ts';

// The instrument's own digits from the server win over the quote's digits.
test('chart display decimals prefer backend instrument digits', () => {
  assert.equal(
    resolveChartDisplayDecimals({
      instrumentDigits: 2,
      liveQuoteDigits: 5,
      liveQuoteDigitsFromBackend: true,
    }),
    2,
  );
});

// If the instrument says 8 digits but real prices only use 5, show 5. The same with a tiny point
// size and real candle prices. This avoids long rows of useless zeros.
test('chart display decimals trim over-precise metadata to observed backend prices', () => {
  assert.equal(
    resolveChartDisplayDecimals({
      instrumentDigits: 8,
      liveQuoteBid: 1.33628,
      liveQuoteAsk: 1.3364,
    }),
    5,
  );

  assert.equal(
    resolveChartDisplayDecimals({
      instrumentPoint: '0.00000001',
      candlePrices: [1.33629, 1.33633, 1.33626, 1.33628],
    }),
    5,
  );
});

// Digits sent by the server with the quote are trusted. Digits that did not come from the server
// are not; then the decimals of the price text are used instead ("2350.50" gives 2).
test('chart display decimals prefer backend quote digits before inferred or fallback digits', () => {
  assert.equal(
    resolveChartDisplayDecimals({
      liveQuoteDigits: 5,
      liveQuoteDigitsFromBackend: true,
      liveQuoteBid: '2350.50',
    }),
    5,
  );

  assert.equal(
    resolveChartDisplayDecimals({
      liveQuoteDigits: 5,
      liveQuoteDigitsFromBackend: false,
      liveQuoteBid: '2350.50',
    }),
    2,
  );
});

// Counting decimals in price text: 5, 3 and 2. A whole number gives no answer.
test('chart display decimals infer from live price text before metadata fallback digits', () => {
  assert.equal(inferChartPriceDecimalsFromValues(['1.23456', '1.23470']), 5);
  assert.equal(inferChartPriceDecimalsFromValues(['156.123']), 3);
  assert.equal(inferChartPriceDecimalsFromValues(['2350.50']), 2);
  assert.equal(inferChartPriceDecimalsFromValues([65000]), undefined);

  // When the price text has no decimals to count, or there is no price, the fallback digits are
  // used.
  assert.equal(
    resolveChartDisplayDecimals({
      liveQuoteDigits: 2,
      liveQuoteDigitsFromBackend: false,
      liveQuoteBid: 65000,
    }),
    2,
  );

  assert.equal(
    resolveChartDisplayDecimals({
      liveQuoteDigits: 2,
      liveQuoteDigitsFromBackend: false,
      liveQuoteBid: undefined,
    }),
    2,
  );
});

// The point size from the server decides first (0.01 gives 2). With only a tick size, it decides
// (0.00001 gives 5), even over the quote digits.
test('chart display decimals derive from backend point and tick size before live quotes', () => {
  assert.equal(
    resolveChartDisplayDecimals({
      instrumentPoint: 0.01,
      instrumentTickSize: 0.00001,
      liveQuoteDigits: 5,
      liveQuoteDigitsFromBackend: true,
    }),
    2,
  );

  assert.equal(
    resolveChartDisplayDecimals({
      instrumentTickSize: '0.00001',
      liveQuoteDigits: 2,
      liveQuoteDigitsFromBackend: true,
    }),
    5,
  );

  // A point of 0.01 with a gold-like price also gives 2 decimals.
  assert.equal(
    resolveChartDisplayDecimals({
      instrumentPoint: 0.01,
      liveQuoteBid: 2350.5,
    }),
    2,
  );
});

// Digit values are cleaned up: text is turned into a number, the result stays between 0 and 8, and
// empty text gives no value.
test('chart display decimals clamp backend digit values', () => {
  assert.equal(normalizeChartDisplayDecimals('4'), 4);
  assert.equal(normalizeChartDisplayDecimals(12), 8);
  assert.equal(normalizeChartDisplayDecimals(-1), 0);
  assert.equal(normalizeChartDisplayDecimals(''), undefined);
});

// A price step becomes its number of decimals (0.25 gives 2, 0.00001 gives 5), capped at 8. A zero
// step gives no value.
test('chart price step decimals normalize broker step metadata', () => {
  assert.equal(normalizeChartPriceStepDecimals(0.25), 2);
  assert.equal(normalizeChartPriceStepDecimals('0.00001'), 5);
  assert.equal(normalizeChartPriceStepDecimals(1e-9), 8);
  assert.equal(normalizeChartPriceStepDecimals(0), undefined);
});
