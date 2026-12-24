// =============================================================================
// FILE: chartTradeHistoryNativeSource.test.ts
//
// Source checks for trade history on the native Chart screen: arrows where trades were opened and
// closed, joined by thin connector lines. How it checks: it reads ChartScreen.native.tsx as text
// and searches it with regular expressions. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The native Chart screen source as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
  'utf8',
);
const renderIsolationSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/chartRenderIsolation.ts'),
  'utf8',
);

// The history comes from deals (single executed buys or sells), with closed positions as a
// fallback and kept open positions for trades whose deals have not arrived yet.
test('native chart builds execution history from deals with closed-position fallback', () => {
  // The deals are loaded for the account, and passed with the other sources to the history
  // builder.
  assert.match(source, /useChartDealsQuery\(accountLogin,/);
  assert.match(
    source,
    /buildChartTradeHistoryOverlay\(\{[\s\S]*chartSymbol,[\s\S]*chartTimeframe,[\s\S]*candles: overlayMarkerCandles,[\s\S]*openPositions: retainedChartTradeOpenings,[\s\S]*deals: chartDeals,[\s\S]*closedPositions,/,
  );

  // Open positions are remembered per data cache, so a just-closed trade keeps its entry arrow.
  // After a trade, closed positions and deals are both reloaded.
  assert.match(source, /retainChartTradeOpenings\([\s\S]*chartMarketDataCacheNamespace,[\s\S]*positions/);
  assert.match(source, /refetchClosedPositions\(\)[\s\S]*refetchChartDeals\(\)/);
});

// History is shown only when its own saved switch is on, and never on a Renko chart (Renko bricks
// are not tied to time, so arrows would be in the wrong place).
test('trade history follows only its own persisted toggle and stays off Renko', () => {
  assert.match(
    source,
    /chartType === 'renko'[\s\S]*chartDisplay\.showTradeHistory !== true[\s\S]*tradeHistorySegments: EMPTY_CHART_TRADE_HISTORY_SEGMENTS/,
  );

  assert.match(
    source,
    /key: 'showTradeHistory', label: 'Show trade history'/,
  );
});

// The connector lines are part of the payload sent to the WebView, and their exact start and end
// points are part of the change signature, so moving a point triggers a redraw. The payload is
// sent together with the current chart data signature.
test('native overlay signature and bridge payload include exact connector geometry', () => {
  assert.match(
    source,
    /const overlayPayload = useMemo\(\(\) => \(\{[\s\S]*tradeHistorySegments: tradeHistoryOverlay\.tradeHistorySegments/,
  );

  assert.match(
    source,
    /overlayTradeHistoryGeometrySignature[\s\S]*buildChartOverlayTradeHistoryGeometrySignature\(tradeHistoryOverlay\.tradeHistorySegments\)/,
  );
  assert.match(
    renderIsolationSource,
    /buildChartOverlayTradeHistoryGeometrySignature[\s\S]*hasher\.mixField\(segment\.fromTime\)[\s\S]*hasher\.mixField\(segment\.fromPrice\)[\s\S]*hasher\.mixField\(segment\.toTime\)[\s\S]*hasher\.mixField\(segment\.toPrice\)/,
  );

  assert.match(
    source,
    /setChartOverlays\([\s\S]*JSON\.stringify\(latestPayload\)[\s\S]*JSON\.stringify\(chartDataContextSig\)/,
  );
});
