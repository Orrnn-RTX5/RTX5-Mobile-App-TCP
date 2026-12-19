// =============================================================================
// FILE: src/ui/components/TradePositionRow/tradePositionRowLimitsSource.test.ts
//
// What this file does in the UI (in simple words):
// Source-contract regression test verifying that the expanded trade row action
// cell in `TradePositionRow.tsx` omits the old `"Limits"` caption and `"SL / TP"`
// label, and instead renders an institutional tappable `"Modify Position"`
// action pill wired to `navigateToModifyPosition` with clean `minHeight` styling.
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

test('expanded trade row removes Limits and SL / TP labels and renders Modify Position action pill', () => {
  // 1. Must NOT render a `Limits` caption in the expanded details grid.
  assert.doesNotMatch(rowSource, />\s*Limits\s*</);

  // 2. Must NOT render `'SL / TP'` anywhere in `TradePositionRow.tsx`.
  assert.doesNotMatch(rowSource, /['"]SL \/ TP['"]/);
  assert.doesNotMatch(rowSource, />\s*SL\s*\/\s*TP\s*</);

  // 3. Expanded details section must render the tappable `Modify Position` action pill
  //    wired to `onPress={navigateToModifyPosition}` on release (preserving swipe cancel).
  const expandedStart = rowSource.indexOf('{expanded && (');
  assert.ok(expandedStart >= 0, 'expanded section must exist in TradePositionRow.tsx');
  const expandedSlice = rowSource.slice(expandedStart);

  assert.match(expandedSlice, /onPress=\{navigateToModifyPosition\}/);
  assert.match(expandedSlice, /hitSlop=\{12\}/);
  assert.match(expandedSlice, /unstable_pressDelay=\{0\}/);
  assert.match(expandedSlice, /accessibilityLabel="Modify Position"/);
  assert.match(expandedSlice, />\s*Modify Position\s*</);
  assert.match(expandedSlice, /name="create-outline"/);
  assert.match(expandedSlice, /name="chevron-forward"/);

  // 4. `styles.ts` preserves clean `limitsPill` sizing with `minHeight` and safe text shrink.
  assert.match(styleSource, /limitsPill:\s*\{[\s\S]*?minHeight:\s*34,/);
  assert.match(styleSource, /limitsPillText:\s*\{[\s\S]*?flexShrink:\s*1,/);
  assert.doesNotMatch(styleSource, /\bfontSize\s*:\s*\d+(?:\.\d+)?\b/);
});
