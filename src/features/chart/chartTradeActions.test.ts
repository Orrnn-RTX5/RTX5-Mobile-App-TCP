// =============================================================================
// FILE: chartTradeActions.test.ts
//
// Tests for the function that builds the request body ("payload") for a market order sent from the
// chart (buy or sell now at the current price). SL/TP = stop loss / take profit. How it checks: it
// runs the real builder and compares the exact object it returns with the field names the trading
// API expects.
// =============================================================================

// Test tools and the payload builder under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildChartMarketOrderPayload } from './chartTradeActions.ts';

// With SL and TP set, they are sent in the API's SL and TP fields, with the account, symbol, side,
// volume and comment.
test('chart market order payload includes enabled SL and TP prices', () => {
  assert.deepEqual(
    buildChartMarketOrderPayload({
      accountLogin: 200074,
      symbol: 'AUDJPY',
      side: 'buy',
      volume: 0.01,
      stopLossPrice: 94.12,
      takeProfitPrice: 94.42,
      comment: 'chart',
    }),
    {
      account_login: 200074,
      symbol: 'AUDJPY',
      side: 'buy',
      volume: 0.01,
      price_sl: 94.12,
      price_tp: 94.42,
      comment: 'chart',
    },
  );
});

// An SL of zero, a missing TP and an empty comment are left out of the payload completely, so the
// server does not get empty values. The account number may also be given as text.
test('chart market order payload omits disabled SL and TP prices', () => {
  assert.deepEqual(
    buildChartMarketOrderPayload({
      accountLogin: '200074',
      symbol: 'EURUSD',
      side: 'sell',
      volume: 0.1,
      stopLossPrice: 0,
      takeProfitPrice: null,
      comment: '  ',
    }),
    {
      account_login: '200074',
      symbol: 'EURUSD',
      side: 'sell',
      volume: 0.1,
    },
  );
});
