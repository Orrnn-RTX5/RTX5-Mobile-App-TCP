// ============================================================================
// TEST FILE for equity.ts
//
// It checks the main rule of equity.ts: the app shows the profit numbers that
// the backend sends. It does NOT calculate profit again from live prices.
// So in every test:
// floating = the sum of the "pnl" values of the positions,
// equity = the balance that was given.
// ============================================================================
//
// Node's checking tool.
import assert from 'node:assert/strict';

// Node's test function.
import test from 'node:test';

// The two functions that we want to test.
import {
  buildContractSizeMap,
  calculateEquityFromTick,
} from './equity';

// Type only: the shape of one open position.
import type { PositionItem } from '../../dev/mock/tradingData';

// A basic fake position (1 lot EURUSD buy, no profit yet). Tests copy it and
// change a few fields.
const basePosition: PositionItem = {
  id: '1',
  symbol: 'EURUSD',
  side: 'buy',
  volume: 1,
  openPrice: 1.1,
  currentPrice: 1.1,
  pnl: 0,
  swap: 0,
  openTime: '2026.01.01 00:00:00',
};

// TEST 1: a buy position. The pnl comes from the backend, not from the tick price.
test('calculateEquityFromTick returns backend position pnl without frontend tick calculation', () => {
  // Call the function.
  const result = calculateEquityFromTick({
    // Balance 1000.
    balance: 1000,

    // One position with a backend pnl of 100.
    positions: [{ ...basePosition, pnl: 100 }],

    // A new price. It must not change the result.
    tick: { symbol: 'EURUSD', price: 1.101 },

    // A contract size table. It must not change the result either.
    contractSizes: buildContractSizeMap([{ symbol: 'EURUSD', contractSize: 100000 }]),
  });

  // floating = 100 (the backend pnl).
  assert.equal(Math.round(result.floating), 100);

  // equity = 1000 (the balance).
  assert.equal(Math.round(result.equity), 1000);
});

// TEST 2: the same for a sell position.
test('calculateEquityFromTick preserves sell position backend pnl without frontend tick calculation', () => {
  const result = calculateEquityFromTick({
    balance: 1000,

    // A sell position with a backend pnl of 100.
    positions: [{ ...basePosition, side: 'sell', pnl: 100 }],
    tick: { symbol: 'EURUSD', price: 1.099 },
  });

  // floating = 100.
  assert.equal(Math.round(result.floating), 100);

  // equity = 1000.
  assert.equal(Math.round(result.equity), 1000);
});

// TEST 3: positions of different symbols are added together.
test('calculateEquityFromTick sums backend pnl values across symbols', () => {
  const result = calculateEquityFromTick({
    balance: 1000,

    // Two positions: 100 on EURUSD and 25 on GBPUSD.
    positions: [
      { ...basePosition, pnl: 100 },
      { ...basePosition, id: '2', symbol: 'GBPUSD', pnl: 25 },
    ],
    tick: { symbol: 'EURUSD', price: 1.101 },
  });

  // floating = 100 + 25 = 125.
  assert.equal(Math.round(result.floating), 125);

  // equity = 1000.
  assert.equal(Math.round(result.equity), 1000);
});

// TEST 4: a USDJPY position (its profit is first counted in yen). The backend
// value 332 must be used as it is, with no recalculation.
test('calculateEquityFromTick preserves backend USDJPY snapshot pnl directly', () => {
  // Build the USDJPY position.
  const usdJpy: PositionItem = {
    ...basePosition,
    symbol: 'USDJPY',
    openPrice: 150.0,
    currentPrice: 150.5,
    pnl: 332,
  };

  // Call the function with a newer price of 150.6.
  const result = calculateEquityFromTick({
    balance: 1000,
    positions: [usdJpy],
    tick: { symbol: 'USDJPY', price: 150.6 },
    contractSizes: buildContractSizeMap([{ symbol: 'USDJPY', contractSize: 100000 }]),
  });

  // floating = 332, exactly as the backend said.
  assert.equal(Number(result.floating.toFixed(1)), 332);

  // equity = 1000.
  assert.equal(Number(result.equity.toFixed(1)), 1000);
});

// TEST 5: swap and commission are already inside the backend pnl. They must
// not be added or removed a second time.
test('calculateEquityFromTick returns backend net pnl without re-adding swap or commission', () => {
  const result = calculateEquityFromTick({
    balance: 1000,
    positions: [
      // The pnl 98 already includes the swap of -1.5 and the commission of -0.5.
      {
        ...basePosition,
        pnl: 98,
        swap: -1.5,
        commission: -0.5,
      },
    ],
    tick: { symbol: 'EURUSD', price: 1.101 },
    contractSizes: buildContractSizeMap([{ symbol: 'EURUSD', contractSize: 100000 }]),
  });

  // floating = 98, unchanged.
  assert.equal(Number(result.floating.toFixed(2)), 98);

  // equity = 1000.
  assert.equal(Number(result.equity.toFixed(2)), 1000);
});
