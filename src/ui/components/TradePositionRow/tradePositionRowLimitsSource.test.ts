// =============================================================================
// FILE: src/ui/components/TradePositionRow/tradePositionRowLimitsSource.test.ts
//
// What this file does in the UI (in simple words):
// Source-contract regression test verifying that the expanded `Limits` cell in
// `TradePositionRow.tsx` displays the position's actual Stop Loss (`SL`) and
// Take Profit (`TP`) prices (`"SL <sl> / TP <tp>"`) rather than a hardcoded
// static `"SL / TP"` placeholder, and applies `lineHeight: 18` (`limitsValue`
// in `styles.ts`) so two-line wrapped SL/TP values render cleanly in the UI.
// =============================================================================

// Strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Synchronous file reader used to inspect UI source and StyleSheet files.
import { readFileSync } from 'node:fs';

// Path resolver used to build absolute paths from the workspace root.
import { resolve } from 'node:path';

// Node's built-in test runner.
import test from 'node:test';

// Read the `TradePositionRow.tsx` component source file.
const rowSource = readFileSync(resolve(process.cwd(), 'src/ui/components/TradePositionRow/TradePositionRow.tsx'), 'utf8');

// Read the co-located `styles.ts` StyleSheet source file.
const styleSource = readFileSync(resolve(process.cwd(), 'src/ui/components/TradePositionRow/styles.ts'), 'utf8');

// Verify that expanded position rows format and render dynamic SL/TP values with 18px line height.
test('expanded trade row limits show actual SL and TP values when present', () => {
  // 1. `formatTradeLimits(item: PositionItem): string` helper must exist in `TradePositionRow.tsx`.
  assert.match(rowSource, /function formatTradeLimits\(item: PositionItem\): string/);

  // 2. When SL or TP is present, `formatTradeLimits` must format `"SL ${slText ?? '--'} / TP ${tpText ?? '--'}"`.
  assert.match(rowSource, /return `SL \$\{slText \?\? '--'\} \/ TP \$\{tpText \?\? '--'\}`;/);

  // 3. `limitsText` must be computed via `formatTradeLimits(...)`.
  assert.match(rowSource, /const limitsText = formatTradeLimits\(item\);/);

  // 4. The expanded Limits `<Text>` must render `{limitsText}`.
  assert.match(rowSource, /\{limitsText\}/);

  // 5. Must not hardcode static `SL / TP` text inside the expanded detail value element.
  assert.doesNotMatch(rowSource, /<Text style=\{\[styles\.detailValue, \{ color: T\.accent \}\]\}>\s*SL \/ TP\s*<\/Text>/);

  // 6. `styles.ts` must define `limitsValue` with `lineHeight: 18` for comfortable two-line SL/TP wrapping.
  assert.match(styleSource, /limitsValue: \{\s*lineHeight: 18,/);
});
