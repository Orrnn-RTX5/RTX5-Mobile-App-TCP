// =============================================================================
// FILE: chartTradeSheetChromeSource.test.ts
//
// Tests the look of the trade panel (trade sheet) that slides up on the chart screen. It makes
// sure the full-width divider lines around the symbol header stay removed, that the panel keeps
// one thin top border, and that the drag handle keeps its size.
//
// How it checks: it reads the chart styles file as plain text, cuts out single style blocks by
// name, and searches them for style values. It does not draw anything.
// =============================================================================

// Test tools and the file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The chart screen styles file, read once as text.
const stylesSource = readFileSync(
  resolve(process.cwd(), 'src/features/chart/ChartScreen.styles.ts'),
  'utf8',
);

// Returns the text of one style block: from the given style name up to the next named style. Fails
// at once if a style is missing or the order changed, so the test cannot pass by mistake.
const styleBlock = (name: string, nextName: string) => {
  const start = stylesSource.indexOf(`${name}: {`);
  const end = stylesSource.indexOf(`${nextName}: {`, start);

  assert.ok(start >= 0, `${name} style must exist`);
  assert.ok(end > start, `${nextName} style must follow ${name}`);

  return stylesSource.slice(start, end);
};

// Rule: the symbol header and the drag area have no bottom divider line. The panel itself keeps a
// 1-pixel top border in the panel border colour, and the drag handle is 52 wide and 5 high.
test('chart trade sheet removes the full-width dividers around the symbol header', () => {
  const sheet = styleBlock('chartTradeSheet', 'chartTradeSheetPending');
  const symbolHeader = styleBlock('chartTradeSheetHeader', 'chartTradeSheetHeaderPending');
  const dragRegion = styleBlock('chartTradeSheetDragRegion', 'chartTradeSheetDragRegionPending');
  const handle = styleBlock('chartTradeSheetHandle', 'chartTradeSheetHandleCompact');

  // No bottom line under the header or under the drag area.
  assert.doesNotMatch(symbolHeader, /borderBottomWidth/);
  assert.doesNotMatch(symbolHeader, /borderBottomColor/);
  assert.doesNotMatch(dragRegion, /borderBottomWidth/);
  assert.doesNotMatch(dragRegion, /borderBottomColor/);

  // The panel keeps its thin top border and the handle keeps its size.
  assert.match(sheet, /borderTopWidth:\s*1/);
  assert.match(sheet, /borderColor:\s*TRADE_SHEET_BORDER/);
  assert.match(handle, /width:\s*52/);
  assert.match(handle, /height:\s*5/);
});
