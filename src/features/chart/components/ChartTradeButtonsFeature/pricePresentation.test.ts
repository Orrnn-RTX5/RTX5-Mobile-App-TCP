// =============================================================================
// FILE: pricePresentation.test.ts
//
// Tests how the Buy and Sell buttons on the chart split a price for display. Like in MT5
// (MetaTrader 5), the last one or two decimal digits of the price are shown bigger, so the user
// can read the changing part fast. The helper splits the price text into a normal "leading" part
// and a big "trailing" part.
//
// How it checks: it runs the real helper with sample price texts and compares the two parts.
// =============================================================================

// Test tools and the price split helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { splitFormattedChartTradePrice } from './pricePresentation';

// Rule: at most the last two decimal digits are big. A price with no decimals has no big part; a
// price with one decimal has one big digit.
test('terminal price presentation emphasizes at most the last two fractional digits', () => {
  assert.deepEqual(splitFormattedChartTradePrice('4055'), {
    leading: '4055',
    trailing: '',
  });

  assert.deepEqual(splitFormattedChartTradePrice('4055.2'), {
    leading: '4055.',
    trailing: '2',
  });

  assert.deepEqual(splitFormattedChartTradePrice('4055.27'), {
    leading: '4055.',
    trailing: '27',
  });

  assert.deepEqual(splitFormattedChartTradePrice('1.12345'), {
    leading: '1.123',
    trailing: '45',
  });

  assert.deepEqual(splitFormattedChartTradePrice('1.12345678'), {
    leading: '1.123456',
    trailing: '78',
  });
});

// Rule: the "---" shown when there is no price yet stays as it is, with no big part.
test('terminal price presentation leaves placeholders untouched', () => {
  assert.deepEqual(splitFormattedChartTradePrice('---'), {
    leading: '---',
    trailing: '',
  });
});

// Rule: the two parts together are always exactly the price text from the server, with no rounding
// and no lost digits, and the big part is never longer than two characters.
test('terminal price emphasis retains full backend precision', () => {
  for (const price of ['58.870999999999995', '1.234567891234', '0.00000000123', '123']) {
    const parts = splitFormattedChartTradePrice(price);
    assert.equal(parts.leading + parts.trailing, price);
    assert.ok(parts.trailing.length <= 2);
  }
});
