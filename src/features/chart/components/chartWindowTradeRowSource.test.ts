// =============================================================================
// FILE: chartWindowTradeRowSource.test.ts
//
// Tests the trade row (Sell / lot size / Buy) of the second chart pane when the chart screen is
// split. The second pane must use the same trade buttons as the main chart, with its own symbol,
// pane id and lot limits, must check at tap time that it may still trade, and must keep a readable
// lot value when the pane is narrow.
//
// How it checks: it reads the pane trade row, the trade buttons component, the trade handler hook
// and the trade buttons styles as plain text, and searches for the key props and checks.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// The components folder, and the three source files read once as text.
const componentDirectory = __dirname;

const tradeRowSource = readFileSync(
  path.join(componentDirectory, 'ChartWindowTradeRow.tsx'),
  'utf8',
);

const tradeButtonsSource = readFileSync(
  path.join(componentDirectory, 'ChartTradeButtonsFeature', 'ChartTradeButtonsFeature.tsx'),
  'utf8',
);

const tradeHandlerSource = readFileSync(
  path.join(componentDirectory, 'ChartTradeButtonsFeature', 'useTradeHandler.ts'),
  'utf8',
);

// Rule: the pane trade row uses the normal chart trade buttons with the pane's symbol and pane id,
// passes the result, receipt and lot change callbacks, and checks the lot size against the pane's
// own lot limits. It sends no SL/TP (stop loss / take profit) from the main chart.
test('secondary windows reuse the production chart trade controls', () => {
  assert.match(tradeRowSource, /<ChartTradeButtons/);
  assert.match(tradeRowSource, /symbol=\{context\.symbol\}/);
  assert.match(tradeRowSource, /chartWindowPaneId=\{context\.paneId\}/);
  assert.match(tradeRowSource, /onTradeResult=\{onTradeResult\}/);
  assert.match(tradeRowSource, /onTradeQueueEvent=\{onTradeQueueEvent\}/);
  assert.match(tradeRowSource, /onDecreaseLot=\{onDecreaseLot\}/);
  assert.match(tradeRowSource, /onIncreaseLot=\{onIncreaseLot\}/);
  assert.match(tradeRowSource, /volumeBounds=\{context\.volumeBounds\}/);
  assert.match(
    tradeRowSource,
    /const paneLotInvalid = lotInvalid[\s\S]*!isValidTradeVolume\(lotSize, context\.volumeBounds\)/,
  );

  assert.match(tradeRowSource, /lotInvalid=\{paneLotInvalid\}/);
  assert.doesNotMatch(tradeRowSource, /stopLossPrice|takeProfitPrice|protectionDraftId/);
});

// Rule: at the moment of the tap, the handler asks if this pane may still trade this symbol. If
// not, the trade stops before it is sent ("fail closed" means the answer is "no" when unsure).
// There is no trade queue, and a refused tap reports why (old chart pane or old symbol).
test('secondary trade execution has a fail-closed tap-time pane ownership gate', () => {
  assert.match(tradeButtonsSource, /isSymbolExecutionOwner/);
  assert.match(tradeButtonsSource, /isSymbolExecutionOwner,/);
  assert.match(tradeHandlerSource, /resolveSymbolExecutionOwnership/);
  assert.match(tradeHandlerSource, /customOwnershipCheck\(\) === true/);
  assert.match(
    tradeHandlerSource,
    /const executeTrade = \(side: TradeSide\) => \{[\s\S]*if \(!resolveSymbolExecutionOwnership\(\)\)/,
  );

  assert.match(tradeHandlerSource, /resolveSymbolExecutionOwnership\(\)[\s\S]*dispatchChartTradeImmediately\(\{/);
  assert.doesNotMatch(tradeHandlerSource, /tradeQueueRef|processNextQueuedTrade|clearQueuedTrades/);
  assert.match(tradeHandlerSource, /reason: isSymbolExecutionOwner \? 'stale-chart-window' : 'stale-symbol'/);
});

// Rule: in a narrow pane the lot box is 82 wide and the + / - buttons and the icon box are 22
// wide, so the lot value in the middle stays readable.
test('compact chart-window lot controls preserve a readable center value', () => {
  const stylesSource = readFileSync(
    path.join(componentDirectory, 'ChartTradeButtonsFeature', 'styles.ts'),
    'utf8',
  );

  assert.match(stylesSource, /actionLotSlotCompact:\s*\{[\s\S]*width: 82/);
  assert.match(stylesSource, /actionLotAdjustButtonCompact:\s*\{[\s\S]*width: 22/);
  assert.match(stylesSource, /actionLotCommittedIconBoxCompact:\s*\{[\s\S]*width: 22/);
  assert.match(tradeButtonsSource, /compactPane && baseStyles\.actionLotAdjustButtonCompact/);
  assert.match(tradeButtonsSource, /compactPane && baseStyles\.actionLotCommittedIconBoxCompact/);
});
