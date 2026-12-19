import test from 'node:test';
import assert from 'node:assert/strict';
import { __setBarReplayFlagOverridesForTests } from '../flags';
import { SimulatedReplayBroker } from '../simulatedBroker';
import type { ReplaySymbolSnapshot } from '../types';

const EURUSD_SNAPSHOT: ReplaySymbolSnapshot = {
  symbol: 'EURUSD',
  digits: 5,
  tickSize: 0.00001,
  contractSize: 100_000,
  minVolume: 0.01,
  maxVolume: 100,
  volumeStep: 0.01,
  stopsLevel: 0,
  spreadPoints: 10, // 0.00010 spread
  commissionPerLot: 7,
  leverage: 100,
  accountCurrency: 'USD',
  lotDivisor: 1,
};

test('SimulatedReplayBroker fills BUY at ask / SELL at bid, debits commission, supports partial close & summary', () => {
  __setBarReplayFlagOverridesForTests({ allowTradingWhilePaused: true });
  try {
    const broker = new SimulatedReplayBroker(EURUSD_SNAPSHOT, { initialBalance: 10_000 }, 'M15');
    broker.seedFromCandle({
      time: 1_700_000_000,
      open: 1.1,
      high: 1.101,
      low: 1.099,
      close: 1.1,
      volume: 100,
    });

    // BUY 1.00 lot at ask (1.10010), opening commission = $7.00 debited immediately
    const pos = broker.placeMarketOrder({ side: 'BUY', volume: 1, isPlaying: false });
    assert.equal(pos.openPrice, 1.1001);
    assert.equal(pos.commission, 7);
    assert.equal(broker.getMetrics().balance, 9_993);

    // Price rises to Bid 1.10210 -> +20 pips = +$200 gross on 1.00 lot
    broker.syncFromBar({
      time: 1_700_000_060,
      open: 1.1005,
      high: 1.1025,
      low: 1.1002,
      close: 1.1021,
      volume: 120,
    });
    assert.equal(broker.getPositions()[0].unrealizedPnL, 200);
    assert.equal(broker.getMetrics().equity, 10_193);

    // Partial close 0.50 lot -> gross +$100, proportional commission $3.50, realized +$96.50
    const partial = broker.closePosition(pos.id, { volume: 0.5, isPlaying: false });
    assert.equal(partial.volume, 0.5);
    assert.equal(partial.commission, 3.5);
    assert.equal(partial.realizedPnL, 96.5);
    assert.equal(broker.getPositions()[0].volume, 0.5);
    assert.equal(broker.getMetrics().balance, 10_093);

    // Close remaining 0.50 lot
    const rest = broker.closePosition(pos.id, { isPlaying: false });
    assert.equal(rest.realizedPnL, 96.5);
    assert.equal(broker.getPositions().length, 0);
    assert.equal(broker.getMetrics().balance, 10_193);

    const summary = broker.buildSessionSummary();
    assert.equal(summary.totalTrades, 2);
    assert.equal(summary.winningTrades, 2);
    assert.equal(summary.losingTrades, 0);
    assert.equal(summary.winRatePercent, 100);
    assert.equal(summary.netPnL, 193);
    assert.equal(summary.profitFactor, Number.POSITIVE_INFINITY);
  } finally {
    __setBarReplayFlagOverridesForTests(null);
  }
});

test('SimulatedReplayBroker conservative tie-break lets SL win when both SL and TP hit on same bar', () => {
  const broker = new SimulatedReplayBroker(
    { ...EURUSD_SNAPSHOT, commissionPerLot: 0 },
    { initialBalance: 10_000 },
    'M1',
  );
  broker.seedFromCandle({
    time: 1_700_000_000,
    open: 1.1,
    high: 1.1,
    low: 1.1,
    close: 1.1,
    volume: 10,
  });

  broker.placeMarketOrder({
    side: 'BUY',
    volume: 1,
    sl: 1.095,
    tp: 1.105,
    isPlaying: true,
  });

  // Huge engulfing bar hits BOTH SL (low 1.090) and TP (high 1.110)
  broker.syncFromBar({
    time: 1_700_000_060,
    open: 1.1,
    high: 1.11,
    low: 1.09,
    close: 1.108,
    volume: 500,
  });

  assert.equal(broker.getPositions().length, 0);
  const closed = broker.getClosedTrades();
  assert.equal(closed.length, 1);
  assert.equal(closed[0].closeReason, 'sl');
  assert.equal(closed[0].closePrice, 1.095);
});

test('SimulatedReplayBroker fills pending orders with gap pricing and skips SL/TP on the trigger bar', () => {
  const broker = new SimulatedReplayBroker(
    { ...EURUSD_SNAPSHOT, spreadPoints: 0, commissionPerLot: 0 },
    { initialBalance: 10_000 },
    'M1',
  );
  broker.seedFromCandle({
    time: 1_700_000_000,
    open: 1.1,
    high: 1.1,
    low: 1.1,
    close: 1.1,
    volume: 10,
  });

  // BUY_LIMIT at 1.09800 with tight SL at 1.09700
  broker.placePendingOrder({
    type: 'BUY_LIMIT',
    volume: 0.5,
    price: 1.098,
    sl: 1.097,
    tp: 1.105,
    isPlaying: true,
  });

  // Gap down open at 1.09600 (favorable fill at min(askOpen, price) = 1.09600) AND low 1.09500
  // MUST NOT immediately trigger SL on the same bar it filled!
  broker.syncFromBar({
    time: 1_700_000_060,
    open: 1.096,
    high: 1.099,
    low: 1.095,
    close: 1.0985,
    volume: 100,
  });

  assert.equal(broker.getPendingOrders().length, 0);
  assert.equal(broker.getPositions().length, 1);
  assert.equal(broker.getPositions()[0].openPrice, 1.096);
  assert.equal(broker.getClosedTrades().length, 0);
});

test('SimulatedReplayBroker respects REPLAY_ALLOW_TRADING_WHILE_PAUSED=false when overridden', () => {
  __setBarReplayFlagOverridesForTests({ allowTradingWhilePaused: false });
  try {
    const broker = new SimulatedReplayBroker(EURUSD_SNAPSHOT, { initialBalance: 10_000 });
    broker.seedFromCandle({
      time: 1_700_000_000,
      open: 1.1,
      high: 1.1,
      low: 1.1,
      close: 1.1,
      volume: 1,
    });
    assert.throws(
      () => broker.placeMarketOrder({ side: 'BUY', volume: 0.1, isPlaying: false }),
      /only available while replay is playing/i,
    );
  } finally {
    __setBarReplayFlagOverridesForTests(null);
  }
});

test('SimulatedReplayBroker enforces stopsLevel in validateSlTp across market, pending, and modify', () => {
  const broker = new SimulatedReplayBroker(
    { ...EURUSD_SNAPSHOT, stopsLevel: 50, spreadPoints: 0, commissionPerLot: 0 }, // 50 points = 0.00050
    { initialBalance: 10_000 },
    'M1',
  );
  broker.seedFromCandle({
    time: 1_700_000_000,
    open: 1.1,
    high: 1.1,
    low: 1.1,
    close: 1.1,
    volume: 10,
  });

  // BUY SL too close (20 points < 50 points stopsLevel) -> rejected
  assert.throws(
    () => broker.placeMarketOrder({ side: 'BUY', volume: 0.1, sl: 1.0998, tp: 1.102, isPlaying: true }),
    /at least 50 points/i,
  );
  // BUY TP too close -> rejected
  assert.throws(
    () => broker.placeMarketOrder({ side: 'BUY', volume: 0.1, sl: 1.098, tp: 1.1002, isPlaying: true }),
    /at least 50 points/i,
  );
  // Valid stopsLevel (>= 50 points) -> accepted
  const pos = broker.placeMarketOrder({ side: 'BUY', volume: 0.1, sl: 1.0995, tp: 1.1005, isPlaying: true });
  assert.equal(pos.sl, 1.0995);
  assert.equal(pos.tp, 1.1005);

  // modifyPosition also enforces stopsLevel against current market mark price
  assert.throws(
    () => broker.modifyPosition({ positionId: pos.id, sl: 1.0998, isPlaying: true }),
    /at least 50 points/i,
  );

  // Pending order enforces stopsLevel against pending order entry price
  assert.throws(
    () => broker.placePendingOrder({
      type: 'BUY_LIMIT',
      volume: 0.1,
      price: 1.095,
      sl: 1.0948,
      tp: 1.1,
      isPlaying: true,
    }),
    /at least 50 points/i,
  );
});

test('SimulatedReplayBroker liquidates worst losing position on stop-out (margin level <= 50%)', () => {
  const broker = new SimulatedReplayBroker(
    { ...EURUSD_SNAPSHOT, spreadPoints: 0, commissionPerLot: 0, leverage: 100 },
    { initialBalance: 1_000 },
    'M1',
  );
  broker.seedFromCandle({
    time: 1_700_000_000,
    open: 1.0,
    high: 1.0,
    low: 1.0,
    close: 1.0,
    volume: 10,
  });

  // Margin for 0.80 lot at 1.0 with 100x leverage = $800. Stop-out at 50% margin level = $400 equity.
  broker.placeMarketOrder({ side: 'BUY', volume: 0.8, isPlaying: true });
  assert.equal(broker.getPositions().length, 1);

  // Drop by 0.0080 -> -$640 PnL -> equity = $360 -> marginLevel = 45% <= 50% -> stop-out liquidation!
  broker.syncFromBar({
    time: 1_700_000_060,
    open: 0.999,
    high: 1.0,
    low: 0.992,
    close: 0.992,
    volume: 100,
  });

  assert.equal(broker.getPositions().length, 0, 'position must be liquidated on stop-out');
  assert.equal(broker.getClosedTrades().length, 1);
  assert.equal(broker.getMetrics().balance, 360);
});
