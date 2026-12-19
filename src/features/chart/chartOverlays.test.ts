// =============================================================================
// FILE: chartOverlays.test.ts
//
// Tests for chartOverlays.ts, which builds the "overlay payload": the list of trade lines, labels
// and markers that the app sends to the chart WebView to draw on top of the candles. Overlays
// include: the entry line of each open position (an open trade), its SL/TP lines (stop loss / take
// profit), pending order lines (orders waiting for a price), and markers (small arrows or pattern
// signs on candles). How it checks: it runs the real builder functions with sample candles and
// positions and checks the lines it returns: ids, prices, colors, line style, label texts and drag
// keys. Rules protected here:
// - entry lines sit at the exact broker entry price and use the buy or sell color;
// - symbol names with broker suffixes (EURUSDm, GBP/USD, XAUUSDpro...) still match the chart;
// - SL/TP labels show the expected profit/loss with the right sign, while their colors depend only
//   on the line type (SL red, TP green);
// - closed positions disappear at once, together with their SL/TP;
// - profit labels use the same P/L the Trade screen shows (from the server);
// - live label updates change only the text, never the line position or style;
// - the "show on chart" switches hide buy trades, sell trades or SL/TP levels;
// - many positions at the same price each keep their own line.
// =============================================================================

// Test tools, the overlay functions under test, the pending order line builder, the order type,
// and the helper that merges position updates (used to simulate an SL/TP hit).
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyChartOpenPositionLabelPatches,
  buildChartOpenPositionLabelPatches,
  buildChartPositionStopDragKey,
  buildChartOverlayPayload,
  CHART_LINE_STYLE,
  formatTpSlOverlayLabel,
  LIVE_CHART_PNL_COLORS,
  normalizeChartOverlaySymbol,
  type ChartOverlayCandle,
} from './chartOverlays';
import { buildPendingOrderLines } from './chartOverlays/lineBuilders';
import type { LoginOrder } from '../../api/orders';
import { buildMergedPositions } from '../../state/positionsState.helpers';

// A full set of chart colors. Trade open color, TP color and stop-out (SL) color are the ones most
// checks look at.
const TEST_CHART_COLORS = {
  background: '#000000',
  foreground: '#94A3B8',
  grid: 'rgba(255,255,255,0.04)',
  candlesUptrend: '#2962FF',
  candlesDowntrend: '#EF5350',
  hollowBody: '#1E293B',
  barsUptrend: '#2962FF',
  barsDowntrend: '#EF5350',
  lineBody: '#2962FF',
  tradeOpen: '#2962FF',
  tradeTpSl: '#089981',
  tradeStopOut: '#DC2626',
} as const;

// Forty one-minute sample candles with slowly rising prices, alternating up and down candles.
const candles: ChartOverlayCandle[] = Array.from({ length: 40 }, (_, index) => {
  const open = 1.1 + index * 0.001;
  const close = open + (index % 2 === 0 ? 0.0004 : -0.0002);

  return {
    time: 1_700_000_000 + index * 60,
    open,
    high: Math.max(open, close) + 0.0006,
    low: Math.min(open, close) - 0.0005,
    close,
    volume: 100 + index,
  };
});

// "Show on chart" settings with everything on, and with everything off.
const BOTH_SIDES = { buyTrade: true, sellTrade: true, slTpLevels: true } as const;
const NO_SIDES = { buyTrade: false, sellTrade: false, slTpLevels: false } as const;

// For both buy and sell positions: the entry line is at the exact broker entry price (even
// though the current price is far away), dashed, colored blue (`tradeOpen`) for BUY and red
// (`sellColor`) for SELL, while the live P/L value (`labelValueColor`) is blue in profit and red
// in loss regardless of trade direction.
test('BUY lines stay blue and SELL lines stay red while live P/L flips blue (profit) / red (loss)', () => {
  // Custom non-default profit color (#FFA500) is preserved; default dark-canvas sell red upgrades to LIVE_CHART_PNL_COLORS.darkCanvas.loss.
  for (const side of ['buy', 'sell'] as const) {
    const expectedSideColor = side === 'sell' ? LIVE_CHART_PNL_COLORS.darkCanvas.loss : '#FFA500';
    for (const [pnl, expectedPnlColor] of [[3, '#FFA500'], [-3, LIVE_CHART_PNL_COLORS.darkCanvas.loss]] as const) {
      const payload = buildChartOverlayPayload({
        chartSymbol: 'EURUSD', candles, colors: { ...TEST_CHART_COLORS, tradeOpen: '#FFA500' },
        sellColor: '#EF5350', showOnChart: BOTH_SIDES,
        positions: [{
          id: '21', symbol: 'EURUSD', side, volume: 0.01, openPrice: 1.123456,
          currentPrice: 1.2, pnl, swap: 0, openTime: new Date(candles[0].time * 1000).toISOString()
        }],
        positionControlScope: { sessionScope: 'account', dataContextSig: 'EURUSD:M1', chartGeneration: 1, symbol: 'EURUSD' },
      });

      const entry = payload.priceLines.find((line) => line.id === 'open-21')!;
      assert.equal(entry.price, 1.123456);
      assert.equal(entry.color, expectedSideColor);
      assert.equal(entry.lineStyle, CHART_LINE_STYLE.Dashed);
      assert.equal(entry.positionControl?.positionId, '21');
      assert.equal(entry.labelSideColor, expectedSideColor);
      assert.equal(entry.labelValueColor, expectedPnlColor);
    }
  }

  // Light canvas (#FFFFFF) keeps SELL line red while flipping its P/L value blue in profit and red in loss.
  for (const [pnl, expectedLightPnlColor] of [[5, LIVE_CHART_PNL_COLORS.lightCanvas.profit], [-5, LIVE_CHART_PNL_COLORS.lightCanvas.loss]] as const) {
    const lightPayload = buildChartOverlayPayload({
      chartSymbol: 'EURUSD',
      candles,
      colors: { ...TEST_CHART_COLORS, background: '#FFFFFF' },
      sellColor: '#DC2626',
      showOnChart: BOTH_SIDES,
      positions: [{ id: '22', symbol: 'EURUSD', side: 'sell', volume: 0.05, openPrice: 1.12, currentPrice: 1.12, pnl, swap: 0, openTime: '2026-01-01T00:00:00Z' }],
    });
    const entry = lightPayload.priceLines.find((line) => line.id === 'open-22')!;
    assert.equal(entry.color, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
    assert.equal(entry.labelSideColor, LIVE_CHART_PNL_COLORS.lightCanvas.loss);
    assert.equal(entry.labelValueColor, expectedLightPnlColor);
  }
});

// Brokers add endings to symbol names. All these variants must reduce to the plain name, so a
// position on "EURUSDm" still shows on the "EURUSD" chart.
test('normalizeChartOverlaySymbol strips broker suffix variants consistently', () => {
  // Suffixes after a dot, underscore or slash, short letter endings, and extra spaces.
  // Separator-based suffixes
  assert.equal(normalizeChartOverlaySymbol('EURUSDm'), 'EURUSD');
  assert.equal(normalizeChartOverlaySymbol('EURUSD.c'), 'EURUSD');
  assert.equal(normalizeChartOverlaySymbol('xauusd_m'), 'XAUUSD');
  assert.equal(normalizeChartOverlaySymbol('GBP/USD'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol(' GBP / USD.c '), 'GBPUSD');

  // Longer endings glued to the name (pro, std, micro, raw, cent...), also on indices and oil.
  // Concatenated broker suffixes (NO separator)
  assert.equal(normalizeChartOverlaySymbol('GBPUSDpro'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDe'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDstd'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDmicro'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDraw'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDstp'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('GBPUSDcent'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('XAUUSDpro'), 'XAUUSD');
  assert.equal(normalizeChartOverlaySymbol('BTCUSDm'), 'BTCUSD');
  assert.equal(normalizeChartOverlaySymbol('BTCUSDpro'), 'BTCUSD');
  assert.equal(normalizeChartOverlaySymbol('US30m'), 'US30');
  assert.equal(normalizeChartOverlaySymbol('GER40m'), 'GER40');
  assert.equal(normalizeChartOverlaySymbol('USOILm'), 'USOIL');
  assert.equal(normalizeChartOverlaySymbol('SPX500pro'), 'SPX500');

  // Plain names stay as they are.
  // Plain symbols (no suffix)
  assert.equal(normalizeChartOverlaySymbol('GBPUSD'), 'GBPUSD');
  assert.equal(normalizeChartOverlaySymbol('XAUUSD'), 'XAUUSD');
  assert.equal(normalizeChartOverlaySymbol('BTCUSD'), 'BTCUSD');
});

// The main case: a EURUSD buy with SL and TP on the EURUSD chart, plus a GBPUSD sell that must not
// appear there.
test('buildChartOverlayPayload maps open positions for the chart symbol with their SL/TP', () => {
  // The builder input: chart symbol, candles, two positions (the first with a broker suffix),
  // colors and visibility settings.
  const input: Parameters<typeof buildChartOverlayPayload>[0] = {
    chartSymbol: 'EURUSD',
    candles,
    positions: [
      {
        id: '1',
        symbol: 'EURUSDm',
        side: 'buy',
        volume: 0.2,
        openPrice: 1.11111,
        currentPrice: 1.1185,
        pnl: 42,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.106,
        tp: 1.124,
      },
      {
        id: '2',
        symbol: 'GBPUSD',
        side: 'sell',
        volume: 0.1,
        openPrice: 1.25,
        currentPrice: 1.24,
        pnl: 5,
        swap: 0,
        openTime: new Date(candles[6].time * 1000).toISOString(),
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  };

  // Build once with SL/TP dragging allowed (the broker supports changing them).
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    ...input,
    allowPositionStopDragging: true,
  });

  // Only the EURUSD position is in-symbol; the GBPUSD one is excluded.
  assert.deepEqual(
    payload.priceLines.map((line: any) => line.id).sort(),
    ['sl-1', 'open-1', 'tp-1'].sort(),
  );

  // The entry line: thin, dashed, in the trade open color, with the label "BUY 0.20" and the
  // profit "+42.00 USD", placed on the line itself.
  const openLine = payload.priceLines.find((line: any) => line.id === 'open-1');
  assert.equal(openLine?.lineWidth, 1);
  assert.equal(openLine?.lineStyle, CHART_LINE_STYLE.Dashed);
  assert.equal(openLine?.title, 'BUY 0.20, +42.00 USD');
  assert.equal(openLine?.color, LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.equal(openLine?.labelSideText, 'BUY 0.20');
  assert.equal(openLine?.labelValueText, '+42.00 USD');
  assert.equal(openLine?.labelSideColor, LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.equal(openLine?.labelValueColor, LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.equal(openLine?.labelPlacement, 'line');

  // The SL and TP lines are thin with labels on the line. TP text is green, SL text is red.
  assert.equal(payload.priceLines.find((line: any) => line.id === 'tp-1')?.lineWidth, 1);
  assert.equal(payload.priceLines.find((line: any) => line.id === 'sl-1')?.lineWidth, 1);
  assert.equal(payload.priceLines.find((line: any) => line.id === 'tp-1')?.labelPlacement, 'line');
  assert.equal(payload.priceLines.find((line: any) => line.id === 'sl-1')?.labelPlacement, 'line');
  assert.equal(
    payload.priceLines.find((line: any) => line.id === 'tp-1')?.labelValueColor,
    TEST_CHART_COLORS.tradeTpSl,
  );

  assert.equal(
    payload.priceLines.find((line: any) => line.id === 'sl-1')?.labelValueColor,
    TEST_CHART_COLORS.tradeStopOut,
  );

  // With dragging allowed, SL and TP get drag keys that name the position and the level.
  assert.equal(payload.priceLines.find((line: any) => line.id === 'tp-1')?.dragKey, buildChartPositionStopDragKey('1', 'tp'));
  assert.equal(payload.priceLines.find((line: any) => line.id === 'sl-1')?.dragKey, buildChartPositionStopDragKey('1', 'sl'));

  // One entry marker: an up arrow at the entry price (it is a buy).
  assert.equal(payload.markers.length, 1);
  assert.equal(payload.markers[0].price, 1.11111);
  assert.equal(payload.markers[0].shape, 'arrowUp');

  // Built again without permission to drag: SL and TP get no drag keys.
  const lockedPayload = buildChartOverlayPayload(input);
  assert.equal(
    lockedPayload.priceLines.find((line: any) => line.id === 'tp-1')?.dragKey,
    undefined,
  );

  assert.equal(
    lockedPayload.priceLines.find((line: any) => line.id === 'sl-1')?.dragKey,
    undefined,
  );
});

// The SL/TP label shows what the user would win or lose if that level is hit, plus the distance in
// points. An SL is not always a loss: if it was moved past the entry, it locks in a profit. The
// sign must follow the side (buy or sell) and where the level is compared to the entry.
test('SL/TP projected labels use the position side instead of assuming every SL loses', () => {
  // Buy with SL above the entry: profit (+). Buy with SL below: loss (-). For a sell it is the
  // other way round.
  assert.equal(
    formatTpSlOverlayLabel('sl', 'XAUUSD', 'buy', 4053.25, 4057.76, 0.01),
    'SL, +4.51 USD, 451 points',
  );

  assert.equal(
    formatTpSlOverlayLabel('sl', 'XAUUSD', 'buy', 4053.25, 4048.74, 0.01),
    'SL, -4.51 USD, 451 points',
  );

  assert.equal(
    formatTpSlOverlayLabel('sl', 'XAUUSD', 'sell', 4053.25, 4048.74, 0.01),
    'SL, +4.51 USD, 451 points',
  );

  assert.equal(
    formatTpSlOverlayLabel('sl', 'XAUUSD', 'sell', 4053.25, 4057.76, 0.01),
    'SL, -4.51 USD, 451 points',
  );
});

// SL and TP keep their own colors (SL red, TP green) even when their expected profit sign is the
// unusual one. The color shows what the line is; the text shows the money.
test('SL/TP protection colors stay type-owned when their projected P/L signs are inverted', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'XAUUSD',
    candles,
    positions: [
      {
        id: 'inverted-protection',
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.01,
        openPrice: 4053.25,
        currentPrice: 4053.25,
        pnl: 0,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),

        // Deliberately invert the usual price relationship to prove that the
        // signed value remains financial while the color remains semantic.
        sl: 4057.76,
        tp: 4048.74,
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  // The SL here shows a profit but stays red in all its parts; the TP shows a loss but stays
  // green.
  const slLine = payload.priceLines.find((line) => line.id === 'sl-inverted-protection');
  const tpLine = payload.priceLines.find((line) => line.id === 'tp-inverted-protection');

  assert.equal(slLine?.labelValueText, '+4.51 USD, 451 points');
  assert.equal(slLine?.color, TEST_CHART_COLORS.tradeStopOut);
  assert.equal(slLine?.labelSideColor, TEST_CHART_COLORS.tradeStopOut);
  assert.equal(slLine?.labelValueColor, TEST_CHART_COLORS.tradeStopOut);

  assert.equal(tpLine?.labelValueText, '-4.51 USD, 451 points');
  assert.equal(tpLine?.color, TEST_CHART_COLORS.tradeTpSl);
  assert.equal(tpLine?.labelSideColor, TEST_CHART_COLORS.tradeTpSl);
  assert.equal(tpLine?.labelValueColor, TEST_CHART_COLORS.tradeTpSl);
});

// A pending "buy stop limit" order with SL and TP. A stop limit order has two prices: the stop
// price that triggers it and the limit price used after that. Its stop-limit line, SL line and TP
// line must each have the label placed on the line.
test('buildPendingOrderLines anchors pending SL, TP, and stop-limit labels to visible guide lines', () => {
  const lines = buildPendingOrderLines(
    [
      {
        ticket: 77,
        account_login: 10001,
        symbol: 'XAUUSD',
        type: 'buy_stop_limit',
        side: 'buy',
        volume: 0.1,
        price_open: 4150.1,
        stopLimitPrice: 4148.9,
        price_sl: 4142.5,
        price_tp: 4161.8,
        status: 'placed',
        comment: '',
        time_setup: 1_700_000_000,
        time_done: 0,
      } satisfies LoginOrder,
    ],
    TEST_CHART_COLORS,
    '#EF5350',
  );

  // The stop-limit line is at the limit price with the title "BUY STOP LIMIT 0.10".
  const stopLimitLine = lines.find((line) => line.id === 'order-stop-limit-77');
  assert.equal(stopLimitLine?.price, 4148.9);
  assert.equal(stopLimitLine?.title, 'BUY STOP LIMIT 0.10');
  assert.equal(stopLimitLine?.labelPlacement, 'line');
  assert.equal(lines.find((line) => line.id === 'order-tp-77')?.labelPlacement, 'line');
  assert.equal(lines.find((line) => line.id === 'order-sl-77')?.labelPlacement, 'line');
});

// When a position is gone from the open list (for example its TP was hit), its entry line, SL, TP
// and marker all disappear.
test('buildChartOverlayPayload drops a position and its SL/TP once it is no longer active', () => {
  const openPosition = {
    id: 'hit-501',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.111,
    currentPrice: 1.116,
    pnl: 50,
    swap: 0,
    openTime: new Date(candles[5].time * 1000).toISOString(),
    sl: 1.106,
    tp: 1.116,
  };

  // While open: entry, SL and TP lines.
  const beforeHit = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions: [openPosition],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  assert.deepEqual(
    beforeHit.priceLines.map((line: any) => line.id).sort(),
    ['open-hit-501', 'sl-hit-501', 'tp-hit-501'].sort(),
  );

  // After it is gone: nothing is drawn.
  const afterHit = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions: [],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  assert.deepEqual(afterHit.priceLines, []);
  assert.deepEqual(afterHit.markers, []);
});

// A server event says one position hit its SL (or TP). Only that position's lines go away; another
// position on the same symbol keeps all of its lines.
test('an exact SL or TP hit removes the full matching overlay while preserving a peer position', () => {
  // The position that gets hit, and a second "peer" position on the same symbol.
  const hitPosition = {
    id: 'hit-601',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.111,
    currentPrice: 1.114,
    pnl: 30,
    swap: 0,
    openTime: new Date(candles[5].time * 1000).toISOString(),
    sl: 1.106,
    tp: 1.116,
  };

  const peerPosition = {
    ...hitPosition,
    id: 'peer-602',
    openPrice: 1.112,
    sl: 1.107,
    tp: 1.117,
  };

  // For both events: merge the event into the position list the way the app does, then build the
  // overlays. Only the peer position and its three lines remain.
  for (const event of ['position.sl_hit', 'position.tp_hit']) {
    const remainingPositions = buildMergedPositions(
      [hitPosition, peerPosition],
      [{ ticket: hitPosition.id, event }],
      { preserveMissingExisting: true },
    );

    const payload = buildChartOverlayPayload({
      accountCurrency: 'USD',
      chartSymbol: 'EURUSD',
      candles,
      positions: remainingPositions,
      colors: TEST_CHART_COLORS,
      sellColor: '#EF5350',
      liveAccount: null,
      showOnChart: BOTH_SIDES,
    });

    const lineIds = payload.priceLines.map((line) => line.id).sort();

    assert.deepEqual(remainingPositions.map((position) => position.id), [peerPosition.id], event);
    assert.deepEqual(
      lineIds,
      [`open-${peerPosition.id}`, `sl-${peerPosition.id}`, `tp-${peerPosition.id}`].sort(),
      event,
    );
  }
});

// Three positions with live prices given. The labels must stream live P/L computed from live bid
// (for buys) and live ask (for sells), including swap/commission, rather than staying frozen at
// stale snapshot values. Buy lines use the trade open color; the sell line uses the sell color.
test('buildChartOverlayPayload updates open position labels from live bid and ask prices', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'BTCUSD',
    candles,

    // Two buys and one sell on BTC at entry price with stale snapshot P/L of +/-999 so the test
    // confirms the chart trade line computes live P/L from liveBid/liveAsk instead of freezing.
    positions: [
      {
        id: 'buy-live',
        symbol: 'BTCUSD',
        side: 'buy',
        volume: 0.01,
        openPrice: 61000,
        currentPrice: 61000,
        pnl: -999,
        swap: -0.01,
        commission: -0.02,
        openTime: new Date(candles[5].time * 1000).toISOString(),
      },
      {
        id: 'buy-loss-live',
        symbol: 'BTCUSD',
        side: 'buy',
        volume: 0.01,
        openPrice: 61030,
        currentPrice: 61030,
        pnl: 999,
        swap: 0,
        commission: 0,
        openTime: new Date(candles[7].time * 1000).toISOString(),
      },
      {
        id: 'sell-live',
        symbol: 'BTCUSDm',
        side: 'sell',
        volume: 0.02,
        openPrice: 61020,
        currentPrice: 61020,
        pnl: -999,
        swap: 0,
        commission: 0,
        openTime: new Date(candles[6].time * 1000).toISOString(),
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',

    // Live bid and ask (sell and buy prices) given to the builder.
    liveBid: 61025.3,
    liveAsk: 60950,
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  // Lookup tables from line id to title, color and label parts, to keep the checks short.
  const titleById = new Map(payload.priceLines.map((line: any) => [line.id, line.title]));
  const colorById = new Map(payload.priceLines.map((line: any) => [line.id, line.color]));
  const sideTextById = new Map(payload.priceLines.map((line: any) => [line.id, line.labelSideText]));
  const valueTextById = new Map(payload.priceLines.map((line: any) => [line.id, line.labelValueText]));
  const valueColorById = new Map(payload.priceLines.map((line: any) => [line.id, line.labelValueColor]));

  // First buy: canonical floating (`profit + swap`, excluding entry commission already settled in Balance):
  // (61025.3 - 61000) * 0.01 - 0.01 = +0.243 -> +0.24 USD (BUY line blue, profit blue).
  assert.equal(titleById.get('open-buy-live'), 'BUY 0.01, +0.24 USD');
  assert.equal(colorById.get('open-buy-live'), LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.equal(sideTextById.get('open-buy-live'), 'BUY 0.01');
  assert.equal(valueTextById.get('open-buy-live'), '+0.24 USD');
  assert.equal(valueColorById.get('open-buy-live'), LIVE_CHART_PNL_COLORS.darkCanvas.profit);

  // Second buy: (61025.3 - 61030) * 0.01 = -0.047 -> -0.05 USD (BUY line stays blue, loss value red).
  assert.equal(titleById.get('open-buy-loss-live'), 'BUY 0.01, -0.05 USD');
  assert.equal(colorById.get('open-buy-loss-live'), LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  assert.equal(valueTextById.get('open-buy-loss-live'), '-0.05 USD');
  assert.equal(valueColorById.get('open-buy-loss-live'), LIVE_CHART_PNL_COLORS.darkCanvas.loss);

  // Sell (with a broker suffix): (61020 - 60950) * 0.02 = +1.40 USD (SELL line stays red, profit value blue).
  assert.equal(titleById.get('open-sell-live'), 'SELL 0.02, +1.40 USD');
  assert.equal(colorById.get('open-sell-live'), LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.equal(sideTextById.get('open-sell-live'), 'SELL 0.02');
  assert.equal(valueTextById.get('open-sell-live'), '+1.40 USD');
  assert.equal(valueColorById.get('open-sell-live'), LIVE_CHART_PNL_COLORS.darkCanvas.profit);
});

// On every price tick the app sends small "patches" that change only the label text of open
// positions. This is much lighter than rebuilding all lines. The line price, color, style and side
// text must stay exactly the same, and markers must not change.
test('per-tick open-position patches update only label values and preserve line geometry', () => {
  // A BTC buy and a BTC sell (with a broker suffix), each with a small profit from the server.
  const positions = [
    {
      id: 'buy-tick',
      symbol: 'BTCUSD',
      side: 'buy' as const,
      volume: 0.01,
      openPrice: 61000,
      currentPrice: 61010,
      pnl: 0.1,
      swap: 0,
      commission: 0,
      openTime: new Date(candles[5].time * 1000).toISOString(),
    },
    {
      id: 'sell-tick',
      symbol: 'BTCUSDm',
      side: 'sell' as const,
      volume: 0.02,
      openPrice: 61020,
      currentPrice: 61010,
      pnl: 0.2,
      swap: 0,
      commission: 0,
      openTime: new Date(candles[6].time * 1000).toISOString(),
    },
  ];

  // The full payload built once, and a copy of each line's fixed parts to compare later.
  const basePayload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'BTCUSD',
    candles,
    positions,
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveBid: 61000,
    liveAsk: 61020,
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  const geometryBefore = basePayload.priceLines.map((line) => ({
    id: line.id,
    price: line.price,
    lineWidth: line.lineWidth,
    lineStyle: line.lineStyle,
    labelPlacement: line.labelPlacement,
    labelSideText: line.labelSideText,
  }));

  // First tick: build patches from the same positions and apply them.
  const firstPayload = applyChartOpenPositionLabelPatches(
    basePayload,
    buildChartOpenPositionLabelPatches({
      accountCurrency: 'USD',
      chartSymbol: 'BTCUSD',
      positions,
      colors: TEST_CHART_COLORS,
      sellColor: '#EF5350',
      liveBid: 61010,
      liveAsk: 61010,
      liveQuote: { bid: 61010, ask: 61010, lastReceivedAt: Date.now() },
      showOnChart: BOTH_SIDES,
    }),
  );

  // Second tick: live bid/ask moves against both trades WITHOUT any new server position snapshot.
  // The trade line P/L must stream live to -0.10 USD / -0.20 USD solely from the live quote tick.
  const secondPayload = applyChartOpenPositionLabelPatches(
    firstPayload,
    buildChartOpenPositionLabelPatches({
      accountCurrency: 'USD',
      chartSymbol: 'BTCUSD',
      positions,
      colors: TEST_CHART_COLORS,
      sellColor: '#EF5350',
      liveBid: 60990,
      liveAsk: 61030,
      liveQuote: { bid: 60990, ask: 61030, lastReceivedAt: Date.now() },
      showOnChart: BOTH_SIDES,
    }),
  );

  // The profit text follows the server P/L at each tick.
  assert.equal(firstPayload.priceLines.find((line) => line.id === 'open-buy-tick')?.labelValueText, '+0.10 USD');
  assert.equal(firstPayload.priceLines.find((line) => line.id === 'open-sell-tick')?.labelValueText, '+0.20 USD');
  assert.equal(secondPayload.priceLines.find((line) => line.id === 'open-buy-tick')?.labelValueText, '-0.10 USD');
  assert.equal(secondPayload.priceLines.find((line) => line.id === 'open-sell-tick')?.labelValueText, '-0.20 USD');

  // BUY line & side tag stay blue, SELL line & side tag stay red, while the changing P/L value
  // flips between blue (profit) and red (loss) on BOTH buy and sell lines.
  for (const line of firstPayload.priceLines) {
    const expectedSideColor = line.id === 'open-sell-tick'
      ? LIVE_CHART_PNL_COLORS.darkCanvas.loss
      : LIVE_CHART_PNL_COLORS.darkCanvas.profit;
    assert.equal(line.color, expectedSideColor);
    assert.equal(line.labelSideColor, expectedSideColor);
    assert.equal(line.labelValueColor, LIVE_CHART_PNL_COLORS.darkCanvas.profit);
  }

  for (const line of secondPayload.priceLines) {
    const expectedSideColor = line.id === 'open-sell-tick'
      ? LIVE_CHART_PNL_COLORS.darkCanvas.loss
      : LIVE_CHART_PNL_COLORS.darkCanvas.profit;
    assert.equal(line.color, expectedSideColor);
    assert.equal(line.labelSideColor, expectedSideColor);
    assert.equal(line.labelValueColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  }

  // The fixed geometry parts of every line are unchanged after two ticks.
  assert.deepEqual(
    secondPayload.priceLines.map((line) => ({
      id: line.id,
      price: line.price,
      lineWidth: line.lineWidth,
      lineStyle: line.lineStyle,
      labelPlacement: line.labelPlacement,
      labelSideText: line.labelSideText,
    })),
    geometryBefore,
  );

  // The markers list is the very same object, so the WebView does not redraw markers.
  assert.equal(secondPayload.markers, basePayload.markers);
});

// The chart label streams the exact same broker-calibrated live P/L as the Trade screen row
// (`resolveLivePositionPnl`) when live prices tick.
test('per-tick chart labels stream live calibrated PnL matching the Trade row', () => {
  const position = {
    id: 'calibrated-tick',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 12.5,
    swap: -0.25,
    commission: -0.1,
    openTime: new Date(candles[5].time * 1000).toISOString(),
  };

  // Build the patch for one tick (liveBid = 1.102 -> canonical floating = +25.45 USD, matching Trade & Equity).
  const [patch] = buildChartOpenPositionLabelPatches({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    positions: [position],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveBid: 1.102,
    liveAsk: 1.10215,
    liveQuote: {
      bid: 1.102,
      ask: 1.10215,
      lastReceivedAt: Date.now(),
      contractSize: 100000,
    },
    showOnChart: BOTH_SIDES,
  });

  assert.equal(patch?.labelValueText, '+25.45 USD');
  assert.equal(patch?.title, 'BUY 0.10, +25.45 USD');
});

// When the live price is missing or very old ("stale": received long ago), the label falls back to
// the position's last known canonical floating P/L (`profit + swap`), just like the Trade screen.
test('cold or stale chart labels use the same position snapshot fallback as Trade', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions: [{
      id: 'stale-fallback',
      symbol: 'EURUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.1,
      currentPrice: 1.101,
      pnl: 12.5,
      swap: -0.25,
      commission: -0.1,
      openTime: new Date(candles[5].time * 1000).toISOString(),
    }],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveBid: 9,
    liveAsk: 10,

    // A live quote received at time 1 (long ago), so it counts as stale.
    liveQuote: { bid: 9, ask: 10, lastReceivedAt: 1 },
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  // The label shows the last known canonical floating P/L (12.5 - (-0.1) = +12.60 USD).
  const line = payload.priceLines.find((item) => item.id === 'open-stale-fallback');
  assert.equal(line?.labelValueText, '+12.60 USD');
  assert.equal(line?.title, 'BUY 0.10, +12.60 USD');
});

// A sell position is closed at the ask (buy price). Here only the bid is known. The builder must
// not pretend the bid is the ask; it keeps the server P/L and the sell color.
test('buildChartOverlayPayload does not substitute bid for a missing sell-side ask', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'GBPUSD',
    candles,
    positions: [
      {
        id: 'sell-one-sided',
        symbol: 'GBPUSD',
        side: 'sell',
        volume: 0.1,
        openPrice: 1.2,
        currentPrice: 1.2,
        pnl: -999,
        swap: 0,
        commission: 0,
        openTime: new Date(candles[8].time * 1000).toISOString(),
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',

    // Only a live bid is given; there is no live ask.
    liveBid: 1.199,
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  // The label keeps the server P/L and every part uses the dark-canvas loss red color.
  const openLine = payload.priceLines.find((line: any) => line.id === 'open-sell-one-sided');
  assert.equal(openLine?.title, 'SELL 0.10, -999.00 USD');
  assert.equal(openLine?.color, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.equal(openLine?.labelSideColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
  assert.equal(openLine?.labelValueColor, LIVE_CHART_PNL_COLORS.darkCanvas.loss);
});

// The buy and sell switches in "show on chart" decide which positions are drawn.
test('buildChartOverlayPayload filters open trades by side via the buy/sell toggles', () => {
  // One buy and one sell (the sell has a broker suffix).
  const positions = [
    {
      id: 'buy-1',
      symbol: 'EURUSD',
      side: 'buy' as const,
      volume: 0.1,
      openPrice: 1.11,
      currentPrice: 1.115,
      pnl: 10,
      swap: 0,
      openTime: new Date(candles[5].time * 1000).toISOString(),
    },
    {
      id: 'sell-1',
      symbol: 'EURUSDm',
      side: 'sell' as const,
      volume: 0.1,
      openPrice: 1.12,
      currentPrice: 1.115,
      pnl: 10,
      swap: 0,
      openTime: new Date(candles[6].time * 1000).toISOString(),
    },
  ];

  // Only buys on: only the buy line.
  const buyOnly = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions,
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: { buyTrade: true, sellTrade: false, slTpLevels: true },
  });

  assert.deepEqual(
    buyOnly.priceLines.map((line: any) => line.id),
    ['open-buy-1'],
  );

  // Only sells on: only the sell line.
  const sellOnly = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions,
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: { buyTrade: false, sellTrade: true, slTpLevels: true },
  });

  assert.deepEqual(
    sellOnly.priceLines.map((line: any) => line.id),
    ['open-sell-1'],
  );

  // Both on: both lines.
  const both = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions,
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  assert.deepEqual(
    both.priceLines.map((line: any) => line.id).sort(),
    ['open-buy-1', 'open-sell-1'].sort(),
  );
});

// Candle pattern markers come from the "patterns" drawing tool, not from trades. They must still
// show when all trade switches are off.
test('buildChartOverlayPayload still renders pattern markers from the drawing tool regardless of trade toggles', () => {
  // Change the sample candles so the pattern finder has something to find: a steady rise and one
  // special candle in the middle.
  const patternCandles = candles.map((candle, index) => ({
    ...candle,
    close: candle.open + index * 0.0003,
    high: candle.open + index * 0.0003 + 0.0007,
    low: candle.open + index * 0.0003 - 0.0008,
  }));

  patternCandles[6] = {
    ...patternCandles[6],
    open: 1.204,
    close: 1.2044,
    high: 1.20445,
    low: 1.203,
  };

  // No positions and all trade switches off, but the patterns tool is active.
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles: patternCandles,
    positions: [],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: NO_SIDES,
    activeTool: 'patterns',
  });

  // No trade lines, but at least one pattern marker.
  assert.equal(payload.priceLines.length, 0);
  assert.ok(payload.markers.some((marker: any) => marker.id.startsWith('pattern-')));
});

// With all trade switches and trade history off, the builder returns one shared empty payload
// object, whatever the input. Returning the very same object lets the app see that nothing changed
// and skip sending it to the WebView.
test('buildChartOverlayPayload returns one shared empty payload when trade sides and history are disabled', () => {
  const baseInput = {
    chartSymbol: 'BTCUSD',
    candles,
    positions: [
      {
        id: '1',
        symbol: 'BTCUSD',
        side: 'buy' as const,
        volume: 0.1,
        openPrice: 71234.5,
        currentPrice: 71300,
        pnl: 6.5,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: NO_SIDES,
    showTradeHistory: false,
  };

  // Two calls with different candles give the exact same object, and it is empty.
  const payloadA = buildChartOverlayPayload(baseInput);
  const payloadB = buildChartOverlayPayload({
    accountCurrency: 'USD',
    ...baseInput,
    candles: candles.slice(0, 10),
  });

  assert.equal(payloadA, payloadB);
  assert.deepEqual(payloadA, { priceLines: [], markers: [], tradeHistorySegments: [] });
});

// The same position with SL/TP is drawn fully when all switches are on, and not at all when they
// are off.
test('buildChartOverlayPayload shows or hides trades directly from the buy/sell toggles', () => {
  // A EURUSD buy (with a broker suffix) that has both SL and TP.
  const baseInput = {
    chartSymbol: 'EURUSD',
    candles,
    positions: [
      {
        id: '1',
        symbol: 'EURUSDm',
        side: 'buy' as const,
        volume: 0.2,
        openPrice: 1.11111,
        currentPrice: 1.1185,
        pnl: 42,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.106,
        tp: 1.124,
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: NO_SIDES,
  };

  // Build once with everything shown and once with everything hidden.
  const visiblePayload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    ...baseInput,
    showOnChart: BOTH_SIDES,
  });

  const hiddenPayload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    ...baseInput,
    showOnChart: NO_SIDES,
  });

  assert.deepEqual(
    visiblePayload.priceLines.map((line: any) => line.id).sort(),
    ['open-1', 'sl-1', 'tp-1'].sort(),
  );

  assert.equal(hiddenPayload.priceLines.length, 0);
});

// With the SL/TP switch off, only the entry line of the position is drawn.
test('buildChartOverlayPayload hides SL/TP levels while keeping visible trade entries', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions: [
      {
        id: 'sltp-filter',
        symbol: 'EURUSDm',
        side: 'buy',
        volume: 0.2,
        openPrice: 1.11111,
        currentPrice: 1.1185,
        pnl: 42,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.106,
        tp: 1.124,
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: { buyTrade: true, sellTrade: true, slTpLevels: false },
  });

  assert.deepEqual(payload.priceLines.map((line: any) => line.id), ['open-sltp-filter']);
});

// On the GBPUSD chart, positions on "GBP/USD" and "GBPUSDm" are both drawn, with the SL and TP of
// the first one.
test('buildChartOverlayPayload matches all open positions across slash and suffix symbol variants', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'GBPUSD',
    candles,
    positions: [
      {
        id: '1',
        symbol: 'GBP/USD',
        side: 'sell',
        volume: 0.1,
        openPrice: 1.34198,
        currentPrice: 1.34449,
        pnl: -25.1,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
        sl: 1.33,
        tp: 1.35,
      },
      {
        id: '2',
        symbol: 'GBPUSDm',
        side: 'buy',
        volume: 0.2,
        openPrice: 1.34266,
        currentPrice: 1.34442,
        pnl: 35.2,
        swap: 0,
        openTime: new Date(candles[6].time * 1000).toISOString(),
      },
    ],
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  assert.deepEqual(
    payload.priceLines.map((line: any) => line.id).sort(),
    ['open-1', 'open-2', 'sl-1', 'tp-1'].sort(),
  );
});

// Ten buys opened at the same price (for example quick repeated taps). Like MT5 (the MetaTrader 5
// trading app), each one keeps its own line and label instead of being merged into one.
test('buildChartOverlayPayload keeps each stacked open position line visible', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'GBPUSD',
    candles,

    // Ten positions with the same entry price and different profits.
    positions: Array.from({ length: 10 }, (_unused, index) => ({
      id: `stack-${index + 1}`,
      symbol: 'GBPUSD',
      side: 'buy' as const,
      volume: 0.01,
      openPrice: 1.34266,
      currentPrice: 1.3533,
      pnl: index + 1,
      swap: 0,
      openTime: new Date(candles[(index % 2) + 5].time * 1000).toISOString(),
    })),
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    liveAccount: null,
    showOnChart: BOTH_SIDES,
  });

  // Pick the entry lines at that price.
  const stackedLines = payload.priceLines.filter(
    (line: any) => line.id.startsWith('open-') && line.price === 1.34266,
  );

  // Ten lines with ten different ids, none shows a box on the price axis by itself (the WebView
  // draws those boxes), and all have their label on the line.
  // MT5-parity: rapid same-price entries remain visible as concentrated
  // labels/lines instead of being hidden by de-duping.
  assert.equal(stackedLines.length, 10);
  assert.equal(new Set(stackedLines.map((line: any) => line.id)).size, 10);
  assert.ok(stackedLines.every((line: any) => line.axisLabelVisible === false));
  assert.ok(stackedLines.every((line: any) => line.labelPlacement === 'line'));
});

test('buildChartOverlayPayload wires price alert lines and potential stop-out line cleanly', () => {
  const payload = buildChartOverlayPayload({
    accountCurrency: 'USD',
    chartSymbol: 'EURUSD',
    candles,
    positions: [
      {
        id: 'so-1',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 1,
        openPrice: 1.139,
        currentPrice: 1.139,
        pnl: 0,
        swap: 0,
        openTime: new Date(candles[5].time * 1000).toISOString(),
      },
    ],
    alerts: [
      {
        id: 77,
        symbol: 'EURUSD',
        condition: 'above',
        price: 1.15,
        message: '',
        triggered: false,
        created_at: 1_700_000_000,
      },
      {
        id: 78,
        symbol: 'EURUSD',
        condition: 'below',
        price: 1.09,
        message: '',
        triggered: true,
        created_at: 1_700_000_000,
      },
    ],
    liveAccount: { equity: 5000, margin: 2000 },
    colors: TEST_CHART_COLORS,
    sellColor: '#EF5350',
    showOnChart: BOTH_SIDES,
  });

  const alertLine = payload.priceLines.find((line) => line.id === 'alert-77');
  assert.ok(alertLine, 'active price alert should be emitted on matching symbol');
  assert.equal(alertLine.price, 1.15);
  assert.equal(payload.priceLines.find((line) => line.id === 'alert-78'), undefined, 'triggered alert must be omitted');

  const stopOutLine = payload.priceLines.find((line) => line.id === 'potential-stop-out');
  assert.ok(stopOutLine, 'potential stop-out line should be emitted when liveAccount equity/margin are valid');
  assert.ok(stopOutLine.price < 1.139, 'long position stop-out price must sit below current price');
});
