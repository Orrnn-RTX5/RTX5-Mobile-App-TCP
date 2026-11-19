// =============================================================================
// FILE: chartTradeOrderUtils.test.ts
//
// Tests for the order helpers used by the chart trade panel. They check the trading rules the
// panel follows before it lets the user send an order:
// which order types are pending (an order waiting for a price), which side (buy or sell) each type
// is, which fill policy label to show, where a pending price may be placed, and where SL/TP (stop
// loss / take profit) may be placed.
//
// How it checks: it runs the real helper functions with sample prices and compares the answers.
// The rules follow MT5 (the MetaTrader 5 trading server the app talks to), so the app never offers
// an order the server would refuse.
//
// Prices used: bid is the sell price and ask is the buy price. A point is the smallest price step.
// =============================================================================

// Test tools and the order helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getChartOrderSide,
  isPendingChartOrderType,
  isPendingChartTradeValid,
  isStopLimitChartOrderType,
  resolveStablePendingChartTradeEnabled,
  resolveDefaultStopLimitPrice,
  resolveChartTradeFillPolicyLabel,
  supportsChartTradeFillPolicy,
  validateChartTradeProtectionLevels,
  type ChartOrderType,
} from './chartTradeOrderUtils.ts';

// Rounds a price to 5 decimals, like a normal currency pair, so float noise does not break checks.
const roundPrice = (value: number) => Number(value.toFixed(5));

// Rule: a market order runs at once and is not pending; a Buy Limit is pending. The panel shows
// the extra price fields only for pending orders.
test('market execution is not treated as a pending order', () => {
  assert.equal(isPendingChartOrderType('Market Execution'), false);
  assert.equal(isPendingChartOrderType('Buy Limit'), true);
});

// Rule: the fill policy choice (how the server fills the volume) is offered for market, limit and
// stop-limit orders, but not for plain stop orders, as in MT5.
test('supportsChartTradeFillPolicy matches MT5 market/limit availability', () => {
  assert.equal(supportsChartTradeFillPolicy('Market Execution'), true);
  assert.equal(supportsChartTradeFillPolicy('Buy Limit'), true);
  assert.equal(supportsChartTradeFillPolicy('Sell Stop Limit'), true);
  assert.equal(supportsChartTradeFillPolicy('Buy Stop'), false);
});

// Rule: only the "Stop Limit" types count as stop-limit. A plain "Buy Stop" does not. Stop-limit
// orders need a second price, so a wrong answer would show a wrong field.
test('stop-limit order detection is strict', () => {
  assert.equal(isStopLimitChartOrderType('Buy Stop Limit'), true);
  assert.equal(isStopLimitChartOrderType('Sell Stop Limit'), true);
  assert.equal(isStopLimitChartOrderType('Buy Stop'), false);
});

// Rule: types that start with "Sell" are sell orders; the others are buy orders.
test('getChartOrderSide resolves sell-prefixed order types to sell', () => {
  assert.equal(getChartOrderSide('Sell Limit'), 'sell');
  assert.equal(getChartOrderSide('Buy Stop'), 'buy');
});

// Rule: the default second price of a stop-limit order is one step away from the trigger price:
// below it for a buy, above it for a sell. Other types get no default (zero).
test('resolveDefaultStopLimitPrice places buy stop-limit below the trigger price', () => {
  assert.equal(resolveDefaultStopLimitPrice('Buy Stop Limit', 1.205, 0.002, roundPrice), 1.203);
  assert.equal(resolveDefaultStopLimitPrice('Sell Stop Limit', 1.205, 0.002, roundPrice), 1.207);
  assert.equal(resolveDefaultStopLimitPrice('Buy Limit', 1.205, 0.002, roundPrice), 0);
});

// Rule: the fill policy from the broker data can come under different field names and spellings.
// It is turned into one MT5 label (FOK, IOC, Return, BOC). With no data the label is FOK.
test('resolveChartTradeFillPolicyLabel normalizes broker metadata to MT5 labels', () => {
  assert.equal(resolveChartTradeFillPolicyLabel({ fillPolicy: 'ioc' }), 'IOC');
  assert.equal(resolveChartTradeFillPolicyLabel({ filling_mode: ['return', 'fok'] }), 'Return');
  assert.equal(resolveChartTradeFillPolicyLabel({ fill_policies: 'book_or_cancel, ioc' }), 'BOC');
  assert.equal(resolveChartTradeFillPolicyLabel(undefined), 'FOK');
});

// Rule: each pending order type must be on the correct side of the live price. Limit orders wait
// for a better price; stop orders wait for the price to break through. Stop-limit orders also need
// a valid second (limit) price.
test('pending order validation matches MT5-style trigger direction rules', () => {
  // Live prices used by every case: bid, ask and the point size of a 5-decimal pair.
  const sharedInput = {
    bid: 1.2,
    ask: 1.2002,
    pointSize: 0.00001,
  };

  // Prices on the correct side for each order type. All must be accepted.
  const validCases: Array<{ orderType: ChartOrderType; entryPrice: number; stopLimitPrice?: number }> = [
    { orderType: 'Buy Limit', entryPrice: 1.1998 },
    { orderType: 'Sell Limit', entryPrice: 1.2003 },
    { orderType: 'Buy Stop', entryPrice: 1.2004 },
    { orderType: 'Sell Stop', entryPrice: 1.1999 },
    { orderType: 'Buy Stop Limit', entryPrice: 1.2004, stopLimitPrice: 1.2000 },
    { orderType: 'Sell Stop Limit', entryPrice: 1.1998, stopLimitPrice: 1.2001 },
  ];

  validCases.forEach((input) => {
    assert.equal(isPendingChartTradeValid({ ...sharedInput, ...input }), true, input.orderType);
  });

  // Prices on the wrong side (or a missing limit price). All must be refused.
  const invalidCases: Array<{ orderType: ChartOrderType; entryPrice: number; stopLimitPrice?: number }> = [
    { orderType: 'Buy Limit', entryPrice: 1.2004 },
    { orderType: 'Sell Limit', entryPrice: 1.1998 },
    { orderType: 'Buy Stop', entryPrice: 1.1998 },
    { orderType: 'Sell Stop', entryPrice: 1.2004 },
    { orderType: 'Buy Stop Limit', entryPrice: 1.2004, stopLimitPrice: 0 },
    { orderType: 'Sell Stop Limit', entryPrice: 1.2004, stopLimitPrice: 1.1997 },
  ];

  invalidCases.forEach((input) => {
    assert.equal(isPendingChartTradeValid({ ...sharedInput, ...input }), false, input.orderType);
  });
});

// Rule: the check that enables the pending order button uses the exact live rule every time. It
// does not keep the button on just because it was on before, it does not add a made-up minimum
// distance, a price equal to the live price is refused, and a missing price keeps the button off.
// This avoids sending orders the server would reject.
test('pending order validation is strict at the live boundary without an invented distance', () => {
  // A Buy Limit at 1.2. A Buy Limit is valid only while the ask (buy price) is above it.
  const sharedInput = {
    orderType: 'Buy Limit' as ChartOrderType,
    entryPrice: 1.2,
    bid: 1.1997,
    stopLimitPrice: undefined,
    pointSize: 0.00001,
  };

  // Ask below the entry: refused, even though the button was on before.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: 1.1999,
      previouslyEnabled: true,
    }),
    false,
  );

  // Ask below the entry and the button was off: still refused.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: 1.1999,
      previouslyEnabled: false,
    }),
    false,
  );

  // Ask above the entry: accepted.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: 1.2003,
      previouslyEnabled: false,
    }),
    true,
  );

  // The ask fell below the entry: the button turns off.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: 1.1996,
      previouslyEnabled: true,
    }),
    false,
  );

  // Ask exactly at the entry is refused: the rule is strict, equal is not enough.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: 1.2,
      previouslyEnabled: true,
    }),
    false,
    'equality is rejected',
  );

  // No live price (not a number) keeps the button off. Without a price the app cannot judge.
  assert.equal(
    resolveStablePendingChartTradeEnabled({
      ...sharedInput,
      ask: Number.NaN,
      previouslyEnabled: false,
    }),
    false,
    'a missing quote fails closed',
  );
});

// Rule: for a buy, stop loss must be below the entry and take profit above it. For a sell it is
// the other way round. Wrong sides are refused before the order is sent.
test('SL/TP protection validation follows MT5 entry-side rules', () => {
  const sharedInput = {
    entryPrice: 1.2,
    pointSize: 0.00001,
    slEnabled: true,
    tpEnabled: true,
  };

  // Buy with SL below and TP above the entry: valid with no message.
  assert.deepEqual(
    validateChartTradeProtectionLevels({
      ...sharedInput,
      side: 'buy',
      slPrice: 1.199,
      tpPrice: 1.201,
    }),
    { valid: true, message: '' },
  );

  // Sell with SL above and TP below the entry: valid with no message.
  assert.deepEqual(
    validateChartTradeProtectionLevels({
      ...sharedInput,
      side: 'sell',
      slPrice: 1.201,
      tpPrice: 1.199,
    }),
    { valid: true, message: '' },
  );

  // Buy with SL above the entry: refused.
  assert.equal(
    validateChartTradeProtectionLevels({
      ...sharedInput,
      side: 'buy',
      slPrice: 1.201,
      tpPrice: 1.202,
    }).valid,
    false,
  );

  // Sell with SL below the entry: refused.
  assert.equal(
    validateChartTradeProtectionLevels({
      ...sharedInput,
      side: 'sell',
      slPrice: 1.199,
      tpPrice: 1.198,
    }).valid,
    false,
  );
});
