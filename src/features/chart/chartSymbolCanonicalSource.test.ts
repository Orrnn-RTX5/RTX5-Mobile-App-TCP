// =============================================================================
// FILE: chartSymbolCanonicalSource.test.ts
//
// Check that the chart symbol dropdown shows each broker symbol once, in its upper-case spelling.
// How it checks: it reads both Chart screens (phone and web) as text to make sure they use the
// shared broker symbol helpers, and runs the real list builder once.
// =============================================================================

// Test tools, file reading helpers and the symbol list builder.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { buildAvailableChartSymbols } from './chartBrokerSymbols';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

// Both Chart screens import the shared helpers, and a list with "eurusd" and "EURUSD" gives one
// "EURUSD" entry, while a suffixed symbol stays as it is.
test('chart symbol dropdown prefers canonical uppercase broker symbols', () => {
  for (const sourcePath of [
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/ChartScreen.web.tsx',
  ]) {
    const source = readSource(sourcePath);

    assert.match(source, /import \{ buildAvailableChartSymbols, resolveBrokerChartSymbol \} from '\.\/chartBrokerSymbols'/, sourcePath);
  }

  assert.deepEqual(buildAvailableChartSymbols('eurusd', ['eurusd', 'EURUSD', 'XAUUSD.pro']),
    ['EURUSD', 'XAUUSD.pro']);
});
