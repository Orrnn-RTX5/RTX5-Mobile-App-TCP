// =============================================================================
// FILE: priceAlertLines.test.ts
//
// Tests for price alert lines on the chart. A price alert tells the user when the price goes above
// a level, below a level, or crosses it. Each alert is drawn as a horizontal line. How it checks:
// the first test runs the real line builder; the second reads the alert row component as text.
// Rules protected: the three alert kinds get their own label and color, and a "cross" alert is
// never shown as "below".
// =============================================================================

// Test tools, file reading helpers, the alert type and the line builder under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import type { PriceAlert } from '../../../api/alerts';
import { buildPriceAlertLines } from './lineBuilders';

// Helper: a sample EURUSD alert with the given id and condition. The price grows a little with the
// id so the lines do not overlap.
const alert = (id: number, condition: PriceAlert['condition']): PriceAlert => ({
  id,
  symbol: 'EURUSD',
  condition,
  price: 1.1 + id / 1000,
  message: '',
  triggered: false,
  created_at: 0,
});

// One alert of each kind gives the titles "ALERT ABOVE", "ALERT BELOW" and "ALERT CROSS", and
// three different colors.
test('chart alert lines label above, below and cross separately', () => {
  const lines = buildPriceAlertLines(
    [alert(1, 'above'), alert(2, 'below'), alert(3, 'cross')],
    'EURUSD',
  );

  assert.deepEqual(lines.map((line) => line.title), ['ALERT ABOVE', 'ALERT BELOW', 'ALERT CROSS']);
  assert.equal(new Set(lines.map((line) => line.color)).size, 3);
});

// The row in the price alerts list checks for the cross condition and shows its own "Cross" label
// with an up-down arrow.
test('alert rows show a Cross label instead of treating cross as Below', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/PriceAlertsScreen/AlertRow.tsx'),
    'utf8',
  );

  assert.match(source, /isCross = alert\.condition === 'cross'/);
  assert.match(source, /'↕ Cross'/);
});
