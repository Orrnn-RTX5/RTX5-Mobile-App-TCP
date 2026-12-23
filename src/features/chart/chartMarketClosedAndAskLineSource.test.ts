// =============================================================================
// FILE: chartMarketClosedAndAskLineSource.test.ts
//
// Source-contract tests for two chart behaviors:
// - Reopen clamp recovery: when the market reopens, the one-shot history
//   repair used to stay stuck forever if the reload failed (for example a
//   transient network storm). It must now retry a bounded number of times
//   and then clear the stale closed clamp cleanly.
// - Ask-line clarity: holding an open SELL position on the chart symbol
//   always shows the Ask line (the SELL close/P&L price), while the saved
//   `showAskPriceLine` default stays false and the settings copy mentions
//   closing SELL positions.
// - Market-closed quick trades: native and web hosts pass the confirmed
//   closed state into the trade buttons.
//
// How it checks: reads the real source files as text and searches them.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

test('native reopen history repair retries bounded times then clears the stale clamp', () => {
  const source = readSource('src/features/chart/ChartScreen.native.tsx');

  // The repair state carries an attempt counter.
  assert.match(source, /chartReopenHistoryRepair[\s\S]*attempts: number/);
  assert.match(source, /setChartReopenHistoryRepair\(\{[\s\S]*sawLoading: false,[\s\S]*attempts: 0,/);

  // A failed reload increments attempts, retries below the bound, and at the
  // bound clears the repair and the stored session close.
  assert.match(
    source,
    /if \(chartDataError\) \{[\s\S]*const attempts = repair\.attempts \+ 1;[\s\S]*if \(attempts < 3\) \{[\s\S]*refreshChartHistory\(\);[\s\S]*\} else \{[\s\S]*setChartReopenHistoryRepair\(null\);[\s\S]*sessionClose = null;/,
  );
});

test('native and web show the Ask line automatically for an open SELL position', () => {
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const web = readSource('src/features/chart/ChartScreen.web.tsx');

  assert.match(native, /const hasOpenSellPositionOnChartSymbol = hasOpenSellPositionForSymbol\(positions, chartSymbol\);/);
  assert.match(native, /const showAskPriceLineEffective =\s*chartDisplay\.showAskPriceLine \|\| hasOpenSellPositionOnChartSymbol;/);
  assert.match(native, /showAskPriceLineEffective && hasLiveChartQuote && overlayLiveAsk/);

  assert.match(web, /const hasOpenSellPositionOnChartSymbol = hasOpenSellPositionForSymbol\(positions, chartSymbol\);/);
  assert.match(web, /if \(showAskPriceLineEffective && hasLiveChartQuote && overlayLiveAsk/);
});

test('native and web wire confirmed market-closed state into quick trades', () => {
  const native = readSource('src/features/chart/ChartScreen.native.tsx');
  const web = readSource('src/features/chart/ChartScreen.web.tsx');

  assert.match(native, /const isChartTradeMarketClosed = resolveChartTradeMarketClosed\(\{/);
  assert.match(native, /isMarketClosed=\{isChartTradeMarketClosed\}[\s\S]*marketClosedReason=\{chartMarketClosedReason\}/);

  assert.match(web, /const isChartMarketClosed = resolveChartTradeMarketClosed\(\{/);
  assert.match(web, /isMarketClosed=\{isChartMarketClosed\} marketClosedReason=\{chartMarketClosedReason\}/);
  assert.match(web, /if \(marketClosed\) \{[\s\S]*Alert\.alert\('Market Closed', marketClosedMessage\)/);
});

test('Ask line settings copy mentions BUY orders and closing SELL positions', () => {
  const settings = readSource('src/features/chart/ChartSettingsScreen.tsx');
  assert.match(
    settings,
    /showAskPriceLine[\s\S]*Show the Ask price line \(used for BUY orders and closing SELL positions\)/,
  );
});
