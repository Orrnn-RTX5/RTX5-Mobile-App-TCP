// =============================================================================
// FILE: src/ui/components/TradePositionRow/tradePositionRowLimitsSource.test.ts
//
// What this file does in the UI (in simple words):
// Source-contract regression test verifying that the expanded trade row in
// `TradePositionRow.tsx` renders only the clean 2x2 tabular metadata grid
// (`OPEN`, `Ticket`, `Swap`, `Commission`) without `Limits`, `SL / TP`, or an
// inline `Modify Position` label, while the Trade top bar renders an icon-only
// Modify Position button (`create-outline`) directly before the `+` (`add`) icon.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const rowSource = readFileSync(
  resolve(process.cwd(), 'src/ui/components/TradePositionRow/TradePositionRow.tsx'),
  'utf8',
);
const styleSource = readFileSync(
  resolve(process.cwd(), 'src/ui/components/TradePositionRow/styles.ts'),
  'utf8',
);
const topBarSource = readFileSync(
  resolve(process.cwd(), 'src/features/trade/TradeScreen/TradeIosLayout.tsx'),
  'utf8',
);

test('expanded trade row removes Limits, SL / TP, and inline Modify Position label, moving icon-only Modify Position before "+" in the Trade top bar', () => {
  // 1. Must NOT render a `Limits` caption or `'SL / TP'` in `TradePositionRow.tsx`.
  assert.doesNotMatch(rowSource, />\s*Limits\s*</);
  assert.doesNotMatch(rowSource, /['"]SL \/ TP['"]/);
  assert.doesNotMatch(rowSource, />\s*SL\s*\/\s*TP\s*</);

  // 2. Expanded details section renders the 2x2 ledger (`OPEN`, `Ticket`, `Swap`, `Commission`)
  //    with NO inline `Modify Position` button/label inside the row.
  const expandedStart = rowSource.indexOf('{expanded && (');
  const expandedEnd = rowSource.indexOf('{/* Render overlay', expandedStart);
  assert.ok(expandedStart >= 0 && expandedEnd > expandedStart, 'expanded section must exist in TradePositionRow.tsx');
  const expandedSlice = rowSource.slice(expandedStart, expandedEnd);

  assert.doesNotMatch(expandedSlice, /Modify Position/);
  assert.doesNotMatch(expandedSlice, /navigateToModifyPosition/);
  assert.match(expandedSlice, />OPEN<\/Text>/);
  assert.match(expandedSlice, />Ticket<\/Text>/);
  assert.match(expandedSlice, />Swap<\/Text>/);
  assert.match(expandedSlice, />Commission<\/Text>/);

  // 3. Trade top bar renders the icon-only Modify Position button (`create-outline`)
  //    immediately before the `+` (`add`) button, with zero visible "Modify Position" text label.
  const modifyIdx = topBarSource.indexOf('testID="trade-ios-modify-position-button"');
  const addIdx = topBarSource.indexOf('testID="trade-ios-new-order-button"');
  assert.ok(modifyIdx > 0 && addIdx > modifyIdx, 'Modify Position icon button must sit before the "+" button');

  const modifyButtonSlice = topBarSource.slice(modifyIdx - 500, addIdx);
  assert.match(modifyButtonSlice, /onPress=\{onModifyPosition\}/);
  assert.match(modifyButtonSlice, /name="create-outline"/);
  assert.doesNotMatch(modifyButtonSlice, /<Text\b/);
  assert.doesNotMatch(modifyButtonSlice, />\s*Modify Position\s*</);

  // 4. `styles.ts` uses design-system typography tokens (zero hardcoded numeric `fontSize`).
  assert.doesNotMatch(styleSource, /\bfontSize\s*:\s*\d+(?:\.\d+)?\b/);
});
