// =============================================================================
// FILE: auxiliaryChartPaneLayout.test.ts
//
// Tests how the second chart pane (auxiliary pane) picks its size settings ("density") when the
// chart screen is split. A narrow pane gets a compact header and a smaller lot box; a low pane
// gets a shorter trade row; small panes keep fewer candles in memory.
//
// How it checks: it runs the real density helper with sample pane sizes and compares the result.
// The layout name "horizontal" means one chart above the other (full width); "vertical" means side
// by side (half width).
// =============================================================================

// Test tools and the density helper under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import { resolveAuxiliaryChartPaneDensity } from './auxiliaryChartPaneLayout';

// Rule: a full-width pane of normal height gets the normal header, the normal trade row like MT5
// (MetaTrader 5), the wide lot box, and up to 320 candles.
test('full-width horizontal panes keep the standard MT5 trade row', () => {
  assert.deepEqual(
    resolveAuxiliaryChartPaneDensity({ width: 390, height: 300 }, 'horizontal'),
    {
      compact: false,
      short: false,
      headerHeight: 58,
      tradeRowHeight: 40,
      lotSlotWidth: 172,
      maxCandles: 320,
      candleCommitIntervalMs: 32,
    },
  );
});

// Rule: a narrow side by side pane is compact: a small lot box and at most 180 candles. This saves
// space and work when two charts run at the same time.
test('side-by-side bounds shrink chrome and cap retained candle history', () => {
  const density = resolveAuxiliaryChartPaneDensity(
    { width: 195, height: 620 },
    'vertical',
  );

  assert.equal(density.compact, true);
  assert.equal(density.short, false);
  assert.equal(density.lotSlotWidth, 82);
  assert.equal(density.maxCandles, 180);
});

// Rule: a full-width but low pane keeps the normal header, uses a shorter trade row and keeps at
// most 180 candles, so there is still room for the chart itself.
test('short stacked panes preserve usable chart space', () => {
  const density = resolveAuxiliaryChartPaneDensity(
    { width: 390, height: 180 },
    'horizontal',
  );

  assert.equal(density.compact, false);
  assert.equal(density.short, true);
  assert.equal(density.headerHeight, 58);
  assert.equal(density.tradeRowHeight, 36);
  assert.equal(density.maxCandles, 180);
});

// Rule: before the pane size is known, the layout name decides: side by side is compact, stacked
// is not. A size that is not a number counts as unknown and gives the normal settings.
test('layout gives a safe density before native bounds are measured', () => {
  assert.equal(resolveAuxiliaryChartPaneDensity(null, 'horizontal').compact, false);
  assert.equal(resolveAuxiliaryChartPaneDensity(null, 'vertical').compact, true);
  assert.equal(resolveAuxiliaryChartPaneDensity({ width: Number.NaN }).maxCandles, 320);
});
