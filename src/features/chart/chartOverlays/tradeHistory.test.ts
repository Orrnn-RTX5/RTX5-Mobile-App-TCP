// =============================================================================
// FILE: tradeHistory.test.ts
//
// Tests for tradeHistory.ts, which draws the user's past trades on the chart: an arrow where a
// trade was opened, an arrow where it was closed, and a thin connector line between them. Data
// sources, from best to fallback:
// - deals: single executed buys or sells from the server ("entry in" opens, "entry out" closes),
//   linked to their position by a position ticket (the position's id number);
// - closed positions: one row per closed trade, used when deals are missing or late;
// - open positions: give the entry arrow while the deal history has not arrived yet.
// How it checks: it runs the real builder with small hand-made deals, closed positions and
// candles, and compares the markers (arrows) and connector segments exactly. Rules protected here:
// - arrows sit at the exact trade price, on the candle that contains the trade time;
// - arrow shape and color follow the side of each execution; the connector uses the opening side;
// - the entry arrow stays the same when the trade closes;
// - deals win over fallbacks without duplicates, and broker symbol suffixes still match;
// - partial closes are matched first-in first-out (FIFO) when no ticket links them;
// - times in seconds, milliseconds, microseconds or nanoseconds all work;
// - an event outside the loaded candles is not drawn at the chart edge;
// - non-trade rows, other symbols and incomplete rows are skipped.
// =============================================================================

// Test tools, the deal and closed position types, timeframe helpers, the candle type and the
// builder under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Deal } from '../../../api/deals';
import type { ClosedPosition } from '../../../api/positions';
import {
  SUPPORTED_TIMEFRAMES,
  getBucketStart,
  getExpectedNextCandleTime,
} from '../../../domain/candles/core/timeframeUtils';
import type { ChartOverlayCandle } from './types';
import {
  buildChartTradeHistoryOverlay,
  isOverlappingTradeHistoryArrow,
  isOverlappingTradeHistorySegment,
  type RenderedTradeHistoryArrowPoint,
  type RenderedTradeHistorySegmentBounds,
} from './tradeHistory';

// A base time in seconds (a whole minute), plus fixed buy and sell colors.
const BASE = 1_800_000_000;
const BUY_COLOR = '#2563EB';
const SELL_COLOR = '#EF4444';

// Helper: a candle at the given time. The prices do not matter for these tests.
const candle = (time: number): ChartOverlayCandle => ({
  time,
  open: 1.1,
  high: 1.2,
  low: 1,
  close: 1.15,
});

// Helper: a sample deal (by default an EURUSD buy that opens position 100, five seconds after the
// base time). Each test changes only the fields it needs.
const deal = (overrides: Partial<Deal>): Deal => ({
  ticket: 1,
  order_ticket: 1,
  position_ticket: 100,
  account_login: 200156,
  symbol: 'EURUSD',
  action: 'deal_buy',
  entry: 'entry_in',
  volume: 1,
  price: 1.1,
  profit: 0,
  swap: 0,
  commission: 0,
  fee: 0,
  magic: 0,
  comment: '',
  time: BASE + 5,
  ...overrides,
});

// Helper: a sample closed EURUSD buy (position 100) opened in the first minute and closed in the
// second, with a profit.
const closedPosition = (overrides: Partial<ClosedPosition>): ClosedPosition => ({
  ticket: 100,
  account_login: 200156,
  symbol: 'EURUSD',
  side: 'buy',
  volume: 1,
  price_open: 1.1,
  price_close: 1.2,
  profit: 10,
  swap: 0,
  time_create: BASE + 5,
  time_update: BASE + 65,
  time_close: BASE + 65,
  ...overrides,
});

// Helper: run the builder on an M1 EURUSD chart with three one-minute candles and no trades. Each
// test passes only what it changes.
const build = (
  overrides: Partial<Parameters<typeof buildChartTradeHistoryOverlay>[0]> = {},
) => buildChartTradeHistoryOverlay({
  chartSymbol: 'EURUSD',
  chartTimeframe: 'M1',
  candles: [candle(BASE), candle(BASE + 60), candle(BASE + 120)],
  deals: [],
  closedPositions: [],
  buyColor: BUY_COLOR,
  sellColor: SELL_COLOR,
  ...overrides,
});

// A buy opened and then closed by a sell. "Atomic" means it comes from single deal records.
test('atomic buy deal uses exact prices, execution-side arrows, and opening-side segment color', () => {
  const result = build({
    deals: [
      // The closing deal's time is given in milliseconds on purpose, to show it is understood too.
      deal({ ticket: 11, position_ticket: 501, time: BASE + 5, price: 1.10101 }),
      deal({
        ticket: 12,
        position_ticket: 501,
        action: 'deal_sell',
        entry: 'entry_out',
        time: (BASE + 125) * 1_000,
        price: 1.10222,
      }),
    ],
  });

  // Entry: buy-colored up arrow below the price on the first candle. Exit: sell-colored down arrow
  // above the price on the third candle. Both at the exact deal prices.
  assert.deepEqual(result.markers, [
    {
      id: 'trade-history-open-deal-11',
      time: BASE,
      price: 1.10101,
      position: 'atPriceBottom',
      shape: 'arrowUp',
      color: BUY_COLOR,
      size: 2,
    },
    {
      id: 'trade-history-close-deal-12',
      time: BASE + 120,
      price: 1.10222,
      position: 'atPriceTop',
      shape: 'arrowDown',
      color: SELL_COLOR,
      size: 2,
    },
  ]);

  // One crisp solid connector from entry to exit, in the buy color (the side that opened the trade).
  assert.deepEqual(result.tradeHistorySegments, [{
    id: 'trade-history-segment-deal-11-deal-12',
    fromTime: BASE,
    fromPrice: 1.10101,
    toTime: BASE + 120,
    toPrice: 1.10222,
    color: BUY_COLOR,
    lineWidth: 0.55,
  }]);
});

// While a sell is open, only its entry arrow is drawn. When it closes, that same arrow stays
// exactly as it was, and an exit arrow and a connector are added.
test('an entry arrow appears before close, then remains while close arrow and connector are added', () => {
  const openingDeal = deal({
    ticket: 13,
    position_ticket: 502,
    action: 'deal_sell',
    entry: 'entry_in',
    time: BASE + 5,
    price: 1.1042,
  });

  // Open only: one sell-colored down arrow above the price, no connector.
  const opened = build({ deals: [openingDeal] });

  assert.equal(opened.markers.length, 1);
  assert.deepEqual(opened.tradeHistorySegments, []);
  assert.deepEqual(opened.markers[0], {
    id: 'trade-history-open-deal-13',
    time: BASE,
    price: 1.1042,
    position: 'atPriceTop',
    shape: 'arrowDown',
    color: SELL_COLOR,
    size: 2,
  });

  // After the closing buy deal arrives: two arrows and one thin connector.
  const closed = build({
    deals: [
      openingDeal,
      deal({
        ticket: 14,
        position_ticket: 502,
        action: 'deal_buy',
        entry: 'entry_out',
        time: BASE + 65,
        price: 1.1028,
      }),
    ],
  });

  assert.deepEqual(
    closed.markers.find((marker) => marker.id === opened.markers[0].id),
    opened.markers[0],
    'closing must keep the exact opening arrow instead of replacing or moving it',
  );

  assert.equal(closed.markers.length, 2);
  assert.equal(closed.markers.find((marker) => marker.id.endsWith('14'))?.price, 1.1028);
  assert.equal(closed.tradeHistorySegments.length, 1);
  assert.equal(closed.tradeHistorySegments[0].lineWidth, 0.55);
});

// For every timeframe (M1 to MN), an open trade gives one arrow on its candle, and a closed one
// gives two arrows (the exit on the next candle) and one connector.
test('still-open and completed trades map correctly on every supported timeframe', () => {
  SUPPORTED_TIMEFRAMES.forEach((timeframe, index) => {
    // Pick a candle start for this timeframe and the start of the next candle.
    const bucketStart = getBucketStart(BASE + index * 12_345, timeframe);
    assert.notEqual(bucketStart, null, timeframe);
    const nextBucketStart = getExpectedNextCandleTime(bucketStart!, timeframe);

    // A buy deal just after the first candle opens and a sell deal just after the next one opens.
    const openExecution = deal({
      ticket: 100 + index * 2,
      position_ticket: 700 + index,
      time: bucketStart! + 5,
      price: 1.1 + index / 10_000,
    });

    const closeExecution = deal({
      ticket: 101 + index * 2,
      position_ticket: 700 + index,
      action: 'deal_sell',
      entry: 'entry_out',
      time: nextBucketStart + 5,
      price: 1.2 + index / 10_000,
    });

    const timeframeInput = {
      chartTimeframe: timeframe,
      candles: [candle(bucketStart!), candle(nextBucketStart)],
    };

    // Open only: one arrow on the first candle and no connector.
    const opened = build({ ...timeframeInput, deals: [openExecution] });
    assert.equal(opened.markers.length, 1, `${timeframe} open arrow`);
    assert.equal(opened.markers[0].time, bucketStart, `${timeframe} open candle`);
    assert.equal(opened.tradeHistorySegments.length, 0, `${timeframe} open connector`);

    // Closed: two arrows, the exit on the next candle, and one connector.
    const closed = build({ ...timeframeInput, deals: [openExecution, closeExecution] });
    assert.equal(closed.markers.length, 2, `${timeframe} completed arrows`);
    assert.equal(
      closed.markers.find((marker) => marker.id.endsWith(String(closeExecution.ticket)))?.time,
      nextBucketStart,
      `${timeframe} close candle`,
    );

    assert.equal(closed.tradeHistorySegments.length, 1, `${timeframe} connector`);
  });
});

// Right after a trade is opened, the deal history may not have the deal yet. The open position
// (here with a broker suffix) already gives the entry arrow.
test('currently-open position supplies the entry arrow while deal history is still delayed', () => {
  const result = build({
    openPositions: [{
      id: '503',
      symbol: 'EURUSDm',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1065,
      openTime: new Date((BASE + 5) * 1_000).toISOString(),
    }],
  });

  assert.equal(result.markers.length, 1);
  assert.equal(result.markers[0].time, BASE);
  assert.equal(result.markers[0].price, 1.1065);
  assert.equal(result.markers[0].shape, 'arrowUp');
  assert.deepEqual(result.tradeHistorySegments, []);
});

// When both the open position and its opening deal are known, only the deal's arrow is drawn, not
// two arrows.
test('atomic opening deal replaces the matching open-position fallback without duplication', () => {
  const result = build({
    openPositions: [{
      id: '504',
      symbol: 'EURUSD',
      side: 'sell',
      volume: 0.1,
      openPrice: 1.1071,
      openTime: new Date((BASE + 6) * 1_000).toISOString(),
    }],
    deals: [deal({
      ticket: 15,
      position_ticket: 504,
      action: 'deal_sell',
      entry: 'entry_in',
      time: BASE + 5,
      price: 1.107,
    })],
  });

  assert.equal(result.markers.length, 1);
  assert.equal(result.markers[0].id, 'trade-history-open-deal-15');
});

// The position was open (arrow from the open position). Then only the close deal arrives. The
// original entry arrow must stay, and the connector joins it to the exit.
test('retained opening stays visible and connects when only the close deal has arrived', () => {
  const retainedOpening = {
    id: '505',
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.1,
    openPrice: 1.108,
    openTime: new Date((BASE + 5) * 1_000).toISOString(),
  } as const;

  const whileOpen = build({ openPositions: [retainedOpening] });
  const afterClose = build({
    openPositions: [retainedOpening],
    deals: [deal({
      ticket: 16,
      position_ticket: 505,
      action: 'deal_buy',
      entry: 'entry_out',
      time: BASE + 65,
      price: 1.106,
    })],
  });

  // The entry arrow is unchanged, and the connector goes from the entry price to the exit price.
  const openingMarker = whileOpen.markers[0];
  assert.equal(whileOpen.markers.length, 1);
  assert.deepEqual(
    afterClose.markers.find((marker) => marker.id === openingMarker.id),
    openingMarker,
    'the original entry arrow must survive the live-position to history handoff',
  );

  assert.equal(afterClose.markers.length, 2);
  assert.equal(afterClose.tradeHistorySegments.length, 1);
  assert.equal(afterClose.tradeHistorySegments[0].fromPrice, 1.108);
  assert.equal(afterClose.tradeHistorySegments[0].toPrice, 1.106);
});

// A sell opened and closed within the same minute: both ends of the connector are on that one
// candle. The connector is in the sell color; entry is a down arrow, exit an up arrow.
test('sell entry and buy exit in the same candle share one candle time', () => {
  const result = build({
    deals: [
      deal({
        ticket: 21,
        position_ticket: 601,
        action: 'deal_sell',
        entry: 'entry_in',
        time: BASE + 5,
        price: 1.105,
      }),
      deal({
        ticket: 22,
        position_ticket: 601,
        action: 'deal_buy',
        entry: 'entry_out',
        time: BASE + 45,
        price: 1.103,
      }),
    ],
  });

  assert.equal(result.tradeHistorySegments.length, 1);
  assert.equal(result.tradeHistorySegments[0].fromTime, BASE);
  assert.equal(result.tradeHistorySegments[0].toTime, BASE);
  assert.equal(result.tradeHistorySegments[0].color, SELL_COLOR);
  assert.equal(result.markers.find((marker) => marker.id.endsWith('21'))?.shape, 'arrowDown');
  assert.equal(result.markers.find((marker) => marker.id.endsWith('22'))?.shape, 'arrowUp');
});

// The same trade is known from deals and from a closed position row. Only the deal arrows are
// drawn. The symbols are written in several broker styles and still match the chart.
test('atomic deal pair takes precedence over the matching closed-position fallback', () => {
  const result = build({
    chartSymbol: ' EUR/USD.pro ',
    deals: [
      // The close uses the short action and entry names ("sell", "out"), which are also accepted.
      deal({ ticket: 31, position_ticket: 701, symbol: 'EURUSDm' }),
      deal({
        ticket: 32,
        position_ticket: 701,
        symbol: 'EURUSD.c',
        action: 'sell',
        entry: 'out',
        time: BASE + 65,
        price: 1.2,
      }),
    ],
    closedPositions: [closedPosition({ ticket: 701, symbol: 'EURUSDpro' })],
  });

  assert.equal(result.markers.length, 2);
  assert.equal(result.tradeHistorySegments.length, 1);
  assert.ok(result.markers.every((marker) => marker.id.includes('deal-')));
});

// Index and oil symbols with a broker suffix (US30m, GER40m, USOILm) match their chart symbol.
test('broker suffix matching covers short index and commodity symbols', () => {
  const symbolCases = [
    ['US30', 'US30m'],
    ['GER40', 'GER40m'],
    ['USOIL', 'USOILm'],
  ] as const;

  // For each symbol: an open and a close deal give two arrows and one connector.
  symbolCases.forEach(([chartSymbol, brokerSymbol], index) => {
    const positionTicket = 750 + index;
    const result = build({
      chartSymbol,
      deals: [
        deal({
          ticket: 35 + index * 2,
          position_ticket: positionTicket,
          symbol: brokerSymbol,
        }),
        deal({
          ticket: 36 + index * 2,
          position_ticket: positionTicket,
          symbol: brokerSymbol,
          action: 'deal_sell',
          entry: 'entry_out',
          time: BASE + 65,
          price: 1.2,
        }),
      ],
    });

    assert.equal(result.markers.length, 2, brokerSymbol);
    assert.equal(result.tradeHistorySegments.length, 1, brokerSymbol);
  });
});

// Currency, gold, crypto, index and oil symbols with many suffix styles all match. The matching
// does not depend on a fixed list of currency pairs.
test('still-open arrows are symbol-scoped without a forex-only instrument list', () => {
  const symbolCases = [
    ['EURUSD', 'EURUSDm'],
    ['XAUUSD', 'XAUUSD.raw'],
    ['BTCUSD', 'BTCUSDpro'],
    ['US30', 'US30m'],
    ['GER40', 'GER40.c'],
    ['USOIL', 'USOILstd'],
  ] as const;

  // For each symbol: one opening deal gives one arrow and no connector.
  symbolCases.forEach(([chartSymbol, brokerSymbol], index) => {
    const result = build({
      chartSymbol,
      deals: [deal({
        ticket: 300 + index,
        position_ticket: 900 + index,
        symbol: brokerSymbol,
      })],
    });

    assert.equal(result.markers.length, 1, brokerSymbol);
    assert.equal(result.tradeHistorySegments.length, 0, brokerSymbol);
  });
});

// Deals without tickets: two buys (0.4 and 0.6 lots) and two partial sells (0.5 each). Exits are
// matched to entries in time order (first in, first out), splitting where needed.
test('no-ticket partial exits consume same-symbol opening lots in deterministic FIFO order', () => {
  const inputDeals = [
    deal({ ticket: 0, position_ticket: 0, volume: 0.4, time: BASE + 1, price: 1.11 }),
    deal({ ticket: 0, position_ticket: 0, volume: 0.6, time: BASE + 2, price: 1.12 }),
    deal({
      ticket: 0,
      position_ticket: 0,
      action: 'deal_sell',
      entry: 'entry_out',
      volume: 0.5,
      time: BASE + 61,
      price: 1.13,
    }),
    deal({
      ticket: 0,
      position_ticket: 0,
      action: 'deal_sell',
      entry: 'entry_out',
      volume: 0.5,
      time: BASE + 121,
      price: 1.14,
    }),
  ];

  // The input order must not matter: reversed input gives the same result.
  const forward = build({ deals: inputDeals });
  const reversed = build({ deals: [...inputDeals].reverse() });

  assert.deepEqual(reversed, forward);

  // Four arrows (one per deal) and three connectors: the first exit closes 0.4 of the first buy
  // and 0.1 of the second; the second exit closes the rest of the second buy.
  assert.equal(forward.markers.length, 4, 'each execution gets one marker despite split matching');
  assert.equal(forward.tradeHistorySegments.length, 3);
  assert.deepEqual(
    forward.tradeHistorySegments.map((segment) => [segment.fromPrice, segment.toPrice]),
    [[1.11, 1.13], [1.12, 1.13], [1.12, 1.14]],
  );
});

// When deals carry position tickets, exits join their own position, even if a time-order match
// would pair them differently.
test('position ticket matching wins over global FIFO matching', () => {
  const result = build({
    deals: [
      deal({ ticket: 41, position_ticket: 801, time: BASE + 1, price: 1.11 }),
      deal({ ticket: 42, position_ticket: 802, time: BASE + 2, price: 1.12 }),
      deal({
        ticket: 43,
        position_ticket: 802,
        action: 'deal_sell',
        entry: 'entry_out',
        time: BASE + 61,
        price: 1.13,
      }),
      deal({
        ticket: 44,
        position_ticket: 801,
        action: 'deal_sell',
        entry: 'entry_out',
        time: BASE + 62,
        price: 1.14,
      }),
    ],
  });

  // Position 801 goes from 1.11 to 1.14, position 802 from 1.12 to 1.13.
  assert.deepEqual(
    result.tradeHistorySegments.map((segment) => [segment.fromPrice, segment.toPrice]),
    [[1.11, 1.14], [1.12, 1.13]],
  );
});

// MT5 (the MetaTrader 5 trading server) has a "close by" exit, where one position closes another.
// Its entry name is also understood as an exit, with the exact closing price.
test('MT5 close-by exit aliases still produce the exact closing arrow', () => {
  const result = build({
    deals: [
      deal({ ticket: 441, position_ticket: 811, time: BASE + 1, price: 1.11 }),
      deal({
        ticket: 442,
        position_ticket: 811,
        action: 'deal_sell',
        entry: 'entry_out_by',
        time: BASE + 61,
        price: 1.13,
      }),
    ],
  });

  assert.equal(result.tradeHistorySegments.length, 1);
  assert.equal(result.markers.find((marker) => marker.id.endsWith('442'))?.price, 1.13);
});

// The deal feed shows only a partial exit (half the lots). The closed position row fills in the
// rest: two exit arrows and two connectors, but still only one entry arrow.
test('closed fallback completes a position when the atomic deal feed has only a partial exit', () => {
  const result = build({
    deals: [
      deal({ ticket: 45, position_ticket: 850, volume: 1, time: BASE + 5, price: 1.1 }),
      deal({
        ticket: 46,
        position_ticket: 850,
        action: 'deal_sell',
        entry: 'entry_out',
        volume: 0.5,
        time: BASE + 35,
        price: 1.2,
      }),
    ],
    closedPositions: [closedPosition({
      ticket: 850,
      volume: 0.5,
      price_open: 1.1,
      price_close: 1.3,
      time_create: BASE + 5,
      time_close: BASE + 65,
    })],
  });

  assert.deepEqual(
    result.tradeHistorySegments.map((segment) => segment.toPrice),
    [1.2, 1.3],
  );

  assert.equal(result.markers.filter((marker) => marker.id.includes('open')).length, 1);
  assert.equal(result.markers.filter((marker) => marker.id.includes('close')).length, 2);
});

// Two different positions opened at the same second and price (one from deals, one from a closed
// row) are not merged: each keeps its own entry arrow and connector.
test('different tickets opened at the same second and price keep separate opening arrows', () => {
  const result = build({
    deals: [
      deal({ ticket: 47, position_ticket: 851, time: BASE + 5, price: 1.1 }),
      deal({
        ticket: 48,
        position_ticket: 851,
        action: 'deal_sell',
        entry: 'entry_out',
        time: BASE + 35,
        price: 1.2,
      }),
    ],
    closedPositions: [closedPosition({
      ticket: 852,
      price_open: 1.1,
      price_close: 1.3,
      time_create: BASE + 5,
      time_close: BASE + 65,
    })],
  });

  assert.equal(result.markers.filter((marker) => marker.id.includes('open')).length, 2);
  assert.equal(result.tradeHistorySegments.length, 2);
});

// One sell position closed in two parts gives two closed rows with the same ticket. It must give
// one entry arrow, two exit arrows and two connectors, all in the sell color.
test('closed positions provide exact fallback arrows and one opening arrow for partial-close rows', () => {
  const result = build({
    closedPositions: [
      closedPosition({
        ticket: 901,
        side: 'sell',
        volume: 0.4,
        price_open: 1.15,
        price_close: 1.14,
        time_create: BASE + 5,
        time_close: BASE + 35,
      }),
      closedPosition({
        ticket: 901,
        side: 'sell',
        volume: 0.6,
        price_open: 1.15,
        price_close: 1.13,
        time_create: BASE + 5,
        time_close: BASE + 65,
      }),
    ],
  });

  assert.equal(result.markers.filter((marker) => marker.id.includes('closed-open')).length, 1);
  assert.equal(result.markers.filter((marker) => marker.id.includes('closed-close')).length, 2);
  assert.equal(result.tradeHistorySegments.length, 2);
  assert.ok(result.tradeHistorySegments.every((segment) => segment.color === SELL_COLOR));

  // The sell entry arrow points down, sits above the price, at the exact entry price.
  const opening = result.markers.find((marker) => marker.id.includes('closed-open'));
  assert.equal(opening?.shape, 'arrowDown');
  assert.equal(opening?.position, 'atPriceTop');
  assert.equal(opening?.price, 1.15);
});

// Servers send times in different units. All four units must land on the right candle.
test('seconds, milliseconds, microseconds, and nanoseconds normalize to loaded candle seconds', () => {
  const multipliers = [1, 1_000, 1_000_000, 1_000_000_000];

  // Each unit gets its own candle and a closed trade inside it.
  multipliers.forEach((multiplier, index) => {
    const offset = index * 60;
    const result = build({
      candles: [candle(BASE + offset)],
      closedPositions: [closedPosition({
        ticket: 1_000 + index,
        time_create: (BASE + offset + 5) * multiplier,
        time_close: (BASE + offset + 45) * multiplier,
      })],
    });

    assert.equal(result.markers.length, 2, `timestamp multiplier ${multiplier}`);
    assert.equal(result.tradeHistorySegments[0]?.fromTime, BASE + offset);
    assert.equal(result.tradeHistorySegments[0]?.toTime, BASE + offset);
  });
});

// A trade is placed on the candle that contains its time. A trade from before the first loaded
// candle is not drawn at all (it is not moved to a later candle).
test('events align only to a loaded containing candle and never to a later candle', () => {
  const contained = build({
    candles: [candle(BASE + 5)],
    closedPositions: [closedPosition({ time_create: BASE + 20, time_close: BASE + 40 })],
  });

  assert.equal(contained.tradeHistorySegments[0]?.fromTime, BASE + 5);

  const futureOnly = build({
    candles: [candle(BASE + 5)],
    closedPositions: [closedPosition({ time_create: BASE + 1, time_close: BASE + 2 })],
  });

  assert.deepEqual(futureOnly, { markers: [], tradeHistorySegments: [] });
});

// Some brokers start their candles at shifted times (here 5 seconds for M1, 5 hours for D1). A
// trade is placed on the broker candle that really contains it, not on the standard slot.
test('shifted broker candles contain executions across canonical M1 and D1 boundaries', () => {
  const shiftedM1 = build({
    candles: [candle(BASE + 5), candle(BASE + 65)],
    closedPositions: [closedPosition({
      time_create: BASE + 10,
      time_close: BASE + 62,
    })],
  });

  assert.equal(shiftedM1.tradeHistorySegments[0]?.fromTime, BASE + 5);
  assert.equal(shiftedM1.tradeHistorySegments[0]?.toTime, BASE + 5);

  // D1 case: the trade opens and closes inside the same shifted day candle.
  const day = 24 * 60 * 60;
  const shiftedD1 = build({
    chartTimeframe: 'D1',
    candles: [candle(BASE + 5 * 60 * 60), candle(BASE + day + 5 * 60 * 60)],
    closedPositions: [closedPosition({
      time_create: BASE + 6 * 60 * 60,
      time_close: BASE + day + 4 * 60 * 60,
    })],
  });

  assert.equal(shiftedD1.tradeHistorySegments[0]?.fromTime, BASE + 5 * 60 * 60);
  assert.equal(shiftedD1.tradeHistorySegments[0]?.toTime, BASE + 5 * 60 * 60);
});

// Monthly candles use real calendar months, and a broker time shift is respected.
test('monthly tail candle uses its real calendar boundary and preserves broker offset', () => {
  const januaryStart = Date.UTC(2026, 0, 1) / 1_000;
  const februaryStart = Date.UTC(2026, 1, 1) / 1_000;
  const marchStart = Date.UTC(2026, 2, 1) / 1_000;

  // A trade on 31 January belongs to the January candle.
  const january31 = build({
    chartTimeframe: 'MN',
    candles: [candle(januaryStart)],
    closedPositions: [closedPosition({
      ticket: 1106,
      time_create: Date.UTC(2026, 0, 31, 12) / 1_000,
      time_close: Date.UTC(2026, 0, 31, 13) / 1_000,
    })],
  });

  assert.equal(january31.markers.length, 2);
  assert.equal(january31.tradeHistorySegments[0]?.fromTime, januaryStart);

  // A trade in March is not drawn on the February candle (it is past its end).
  const afterFebruary = build({
    chartTimeframe: 'MN',
    candles: [candle(februaryStart)],
    closedPositions: [closedPosition({
      ticket: 1107,
      time_create: marchStart + 12 * 60 * 60,
      time_close: marchStart + 13 * 60 * 60,
    })],
  });

  assert.deepEqual(afterFebruary, { markers: [], tradeHistorySegments: [] });

  // The broker's January candle starts 5 hours late. A trade 4 hours after the standard start of
  // February is still inside that shifted January candle.
  const fiveHourBrokerShift = 5 * 60 * 60;
  const fourHourBrokerOffset = 4 * 60 * 60;
  const shiftedJanuary = build({
    chartTimeframe: 'MN',
    candles: [candle(januaryStart + fiveHourBrokerShift)],
    closedPositions: [closedPosition({
      ticket: 1108,
      time_create: februaryStart + fourHourBrokerOffset,
      time_close: februaryStart + fourHourBrokerOffset + 30 * 60,
    })],
  });

  assert.equal(
    shiftedJanuary.tradeHistorySegments[0]?.fromTime,
    januaryStart + fiveHourBrokerShift,
  );

  assert.equal(
    shiftedJanuary.tradeHistorySegments[0]?.toTime,
    januaryStart + fiveHourBrokerShift,
  );
});

// The entry time is before the first loaded candle. Its arrow is not drawn at the chart's left
// edge; only the exit arrow is drawn, with no connector.
test('an endpoint outside the loaded candle range is not snapped to the chart edge', () => {
  const result = build({
    candles: [candle(BASE + 60), candle(BASE + 120)],
    deals: [
      deal({ ticket: 51, position_ticket: 1001, time: BASE + 5 }),
      deal({
        ticket: 52,
        position_ticket: 1001,
        action: 'deal_sell',
        entry: 'entry_out',
        time: BASE + 65,
        price: 1.2,
      }),
    ],
  });

  assert.equal(result.markers.length, 1);
  assert.equal(result.markers[0].id, 'trade-history-close-deal-52');
  assert.equal(result.tradeHistorySegments.length, 0);
});

// A balance deal (money in or out, not a trade), other symbols, a zero price, and closed rows
// without a close price or close time all produce nothing.
test('non-trade actions, incomplete close rows, and other symbols are skipped', () => {
  const result = build({
    deals: [
      deal({ ticket: 61, action: 'balance', entry: 'entry_in' }),
      deal({ ticket: 62, symbol: 'GBPUSD' }),
      deal({ ticket: 63, price: 0 }),
    ],
    closedPositions: [
      closedPosition({ ticket: 1101, symbol: 'GBPUSD' }),
      closedPosition({ ticket: 1102, price_close: undefined }),
      closedPosition({ ticket: 1103, time_close: undefined, time_update: 0 }),
    ],
  });

  assert.deepEqual(result, { markers: [], tradeHistorySegments: [] });
});

// If a closed row has no close time, its last update time is used as the close time.
test('closed-position fallback uses time_update when time_close is omitted', () => {
  const result = build({
    closedPositions: [closedPosition({
      ticket: 1104,
      time_close: undefined,
      time_update: BASE + 65,
    })],
  });

  assert.equal(result.markers.length, 2);
  assert.equal(result.markers.find((marker) => marker.id.includes('closed-close'))?.time, BASE + 60);
  assert.equal(result.tradeHistorySegments[0]?.toTime, BASE + 60);
});

// Some brokers send zero as "no value" (a sentinel). Zero is treated like a missing close time.
test('closed-position fallback uses time_update when time_close is a broker sentinel', () => {
  const result = build({
    closedPositions: [closedPosition({
      ticket: 1105,
      time_close: 0,
      time_update: BASE + 65,
    })],
  });

  assert.equal(result.markers.length, 2);
  assert.equal(result.tradeHistorySegments[0]?.toTime, BASE + 60);
});

// If a closed row has no close price, its last current price is used as the exit price.
test('closed-position fallback accepts terminal price_current when price_close is omitted', () => {
  const result = build({
    closedPositions: [closedPosition({
      ticket: 1109,
      price_close: undefined,
      price_current: 1.2345,
    })],
  });

  assert.equal(result.markers.length, 2);
  assert.equal(result.markers.find((marker) => marker.id.includes('closed-close'))?.price, 1.2345);
  assert.equal(result.tradeHistorySegments[0]?.toPrice, 1.2345);
});

// Twelve closed trades give 24 arrows and 12 connectors. An old limit of eight markers must not
// come back.
test('history is bounded by loaded candles but is not truncated to the legacy eight-marker limit', () => {
  const rows = Array.from({ length: 12 }, (_, index) => closedPosition({
    ticket: 2_000 + index,
    price_open: 1.1 + index / 10_000,
    price_close: 1.2 + index / 10_000,
    time_create: BASE + 1,
    time_close: BASE + 61,
  }));

  const result = build({ closedPositions: rows });

  assert.equal(result.markers.length, 24);
  assert.equal(result.tradeHistorySegments.length, 12);
});

// The same deals sent twice still give two arrows and one connector.
test('duplicate atomic records do not duplicate markers or segments', () => {
  const opening = deal({ ticket: 71, position_ticket: 1201 });
  const closing = deal({
    ticket: 72,
    position_ticket: 1201,
    action: 'deal_sell',
    entry: 'entry_out',
    time: BASE + 65,
    price: 1.2,
  });

  const result = build({ deals: [opening, closing, opening, closing] });

  assert.equal(result.markers.length, 2);
  assert.equal(result.tradeHistorySegments.length, 1);
});

// A trade closed a few seconds after the last loaded candle ended, before the next candle exists.
// It must still be drawn on the last candle, and later deal records (newer server format "v3",
// without position tickets) must not create duplicates.
test('freshly closed trade on the live tail stays visible before next candle opens and reconciles cleanly when v3 deals arrive', () => {
  // The open position as last seen, and the closed row that was added at once when it closed.
  const retainedOpening = {
    id: '1501',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.101,
    openTime: new Date((BASE + 65) * 1_000).toISOString(),
  };

  const optimisticClosed = closedPosition({
    ticket: 1501,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    price_open: 1.101,
    price_close: 1.104,
    time_create: BASE + 65,

    // Slightly past the end of the latest loaded M1 candle (BASE + 120..180)
    // before the next live tick opens the BASE + 180 bar.
    time_close: BASE + 185,
    time_update: BASE + 185,
  });

  // Before deals arrive: two arrows, one connector, ending on the last loaded candle.
  const beforeDealsArrive = build({
    openPositions: [retainedOpening],
    closedPositions: [optimisticClosed],
  });

  assert.equal(beforeDealsArrive.markers.length, 2);
  assert.equal(beforeDealsArrive.tradeHistorySegments.length, 1);
  assert.equal(beforeDealsArrive.tradeHistorySegments[0]?.fromTime, BASE + 60);
  assert.equal(beforeDealsArrive.tradeHistorySegments[0]?.toTime, BASE + 120);

  // After deals arrive: still two arrows and one connector, now ending at the deal's exact price.
  // When v3 deals arrive (without position_ticket and with broker close time),
  // the trade stays visible and does not duplicate arrows or connector segments.
  const afterV3DealsArrive = build({
    openPositions: [retainedOpening],
    deals: [
      deal({
        ticket: 9001,
        position_ticket: undefined,
        symbol: 'EURUSD',
        action: 'deal_buy',
        entry: 'entry_in',
        volume: 0.1,
        price: 1.101,
        time: BASE + 65,
      }),
      deal({
        ticket: 9002,
        position_ticket: undefined,
        symbol: 'EURUSD',
        action: 'deal_sell',
        entry: 'entry_out',
        volume: 0.1,
        price: 1.1042,
        time: BASE + 186,
      }),
    ],
    closedPositions: [optimisticClosed],
  });

  assert.equal(afterV3DealsArrive.markers.length, 2);
  assert.equal(afterV3DealsArrive.tradeHistorySegments.length, 1);
  assert.equal(afterV3DealsArrive.tradeHistorySegments[0]?.toPrice, 1.1042);
});

test('50 bulk BTCUSD trades opened at 45000 and closed at 46000 collapse into one clean connector line', () => {
  const bulkDeals: Deal[] = [];
  for (let i = 0; i < 50; i += 1) {
    const ticketBase = 5000 + i * 2;
    const positionTicket = 9000 + i;
    bulkDeals.push(
      deal({
        ticket: ticketBase,
        position_ticket: positionTicket,
        symbol: 'BTCUSD',
        action: 'deal_buy',
        entry: 'entry_in',
        price: 45000,
        time: BASE + 5,
      }),
      deal({
        ticket: ticketBase + 1,
        position_ticket: positionTicket,
        symbol: 'BTCUSD',
        action: 'deal_sell',
        entry: 'entry_out',
        price: 46000,
        time: BASE + 125,
      }),
    );
  }

  const fromDeals = build({
    chartSymbol: 'BTCUSD',
    deals: bulkDeals,
  });

  assert.equal(fromDeals.tradeHistorySegments.length, 1);
  assert.equal(fromDeals.tradeHistorySegments[0]?.fromPrice, 45000);
  assert.equal(fromDeals.tradeHistorySegments[0]?.toPrice, 46000);
  assert.equal(fromDeals.tradeHistorySegments[0]?.color, BUY_COLOR);

  // Same guarantee when closed positions provide the history rows directly
  const bulkClosed = Array.from({ length: 50 }, (_, i) =>
    closedPosition({
      ticket: 9500 + i,
      symbol: 'BTCUSD',
      side: 'buy',
      price_open: 45000,
      price_close: 46000,
      time_create: BASE + 5,
      time_close: BASE + 125,
    }),
  );

  const fromClosed = build({
    chartSymbol: 'BTCUSD',
    closedPositions: bulkClosed,
  });
  assert.equal(fromClosed.tradeHistorySegments.length, 1);
  assert.equal(fromClosed.tradeHistorySegments[0]?.fromPrice, 45000);
  assert.equal(fromClosed.tradeHistorySegments[0]?.toPrice, 46000);

  // Opposite-side trades at the same candles/prices remain distinct
  const mixedSides = build({
    chartSymbol: 'BTCUSD',
    closedPositions: [
      closedPosition({
        ticket: 9901,
        symbol: 'BTCUSD',
        side: 'buy',
        price_open: 45000,
        price_close: 46000,
        time_create: BASE + 5,
        time_close: BASE + 125,
      }),
      closedPosition({
        ticket: 9902,
        symbol: 'BTCUSD',
        side: 'sell',
        price_open: 45000,
        price_close: 46000,
        time_create: BASE + 5,
        time_close: BASE + 125,
      }),
    ],
  });
  assert.equal(mixedSides.tradeHistorySegments.length, 2);
});

test('screen-space overlap deduplication collapses stacked near-identical connectors and arrows while keeping distinct trades visible', () => {
  // 50 rapid-fire trades with slight tick slippage (all projecting within 4px on screen)
  const acceptedSegments: RenderedTradeHistorySegmentBounds[] = [];
  for (let i = 0; i < 50; i += 1) {
    const candidate: RenderedTradeHistorySegmentBounds = {
      fromX: 120 + (i % 3),
      fromY: 300 + (i % 5),
      toX: 280 + (i % 2),
      toY: 140 + (i % 4),
      color: BUY_COLOR,
    };
    if (!isOverlappingTradeHistorySegment(candidate, acceptedSegments)) {
      acceptedSegments.push(candidate);
    }
  }
  assert.equal(acceptedSegments.length, 1);

  // A clearly distinct price target (> 8px away) or opposite side renders its own line
  const distinctTarget: RenderedTradeHistorySegmentBounds = {
    fromX: 120,
    fromY: 300,
    toX: 280,
    toY: 100,
    color: BUY_COLOR,
  };
  const oppositeSide: RenderedTradeHistorySegmentBounds = {
    fromX: 120,
    fromY: 300,
    toX: 280,
    toY: 140,
    color: SELL_COLOR,
  };
  assert.equal(isOverlappingTradeHistorySegment(distinctTarget, acceptedSegments), false);
  assert.equal(isOverlappingTradeHistorySegment(oppositeSide, acceptedSegments), false);

  // 50 stacked entry arrows collapse into 1 crisp arrow, while sell arrows at same point remain separate
  const acceptedArrows: RenderedTradeHistoryArrowPoint[] = [];
  for (let i = 0; i < 50; i += 1) {
    const arrow: RenderedTradeHistoryArrowPoint = {
      x: 120 + (i % 3),
      y: 300 + (i % 4),
      shape: 'arrowUp',
      color: BUY_COLOR,
    };
    if (!isOverlappingTradeHistoryArrow(arrow, acceptedArrows)) {
      acceptedArrows.push(arrow);
    }
  }
  assert.equal(acceptedArrows.length, 1);
  assert.equal(
    isOverlappingTradeHistoryArrow(
      { x: 120, y: 300, shape: 'arrowDown', color: SELL_COLOR },
      acceptedArrows,
    ),
    false,
  );
});
