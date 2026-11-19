// =============================================================================
// FILE: chartBrokerSymbols.test.ts
//
// Tests for chartBrokerSymbols.ts, which builds the list of symbols the chart may show and repairs
// a saved chart symbol that the broker does not offer. A symbol is a market name such as EURUSD
// (euro / US dollar) or XAUUSD (gold). Each broker has its own catalog (list of symbols),
// sometimes with a suffix such as ".pro". How it checks: it runs the real functions with small
// sample catalogs. Rules protected here:
// - once the broker catalog is loaded, it is the only truth (even when it is empty);
// - the current symbol is listed first;
// - while the catalog is still loading, nothing is switched;
// - names are compared without caring about upper/lower case, but suffixes are kept;
// - a missing symbol is replaced by gold, then EURUSD, then the first symbol in the catalog.
// =============================================================================

// Test tools and the two functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAvailableChartSymbols, resolveBrokerChartSymbol } from './chartBrokerSymbols';

// The saved symbol (XAUAUD) is not in this broker's catalog, so it is not listed, and the app's
// built-in default symbols are not added either. The chart switches to gold (XAUUSD).
test('ORRNN catalog excludes an unavailable saved pair and built-in extras', () => {
  const catalog = ['BTCUSD', 'EURUSD', 'XAUUSD'];
  assert.deepEqual(buildAvailableChartSymbols('XAUAUD', catalog), catalog);
  assert.equal(resolveBrokerChartSymbol('XAUAUD', catalog), 'XAUUSD');
});

// A saved symbol that the broker offers moves to the top of the list. The repair function returns
// "no change needed" because the name already matches exactly.
test('an enabled selection stays first and is preserved across catalog refreshes', () => {
  assert.deepEqual(buildAvailableChartSymbols('EURUSD', ['BTCUSD', 'EURUSD', 'XAUUSD']),
    ['EURUSD', 'BTCUSD', 'XAUUSD']);
  assert.equal(resolveBrokerChartSymbol('EURUSD', ['XAUUSD', 'EURUSD']), null);
});

// While the catalog is not loaded yet, the built-in list (with the saved symbol) is used and no
// repair happens. An empty catalog gives an empty list and still no repair.
test('catalog loading and empty catalogs do not switch symbols or invent availability', () => {
  assert.ok(buildAvailableChartSymbols('XAUAUD').includes('XAUAUD'));
  assert.equal(resolveBrokerChartSymbol('XAUAUD'), null);
  assert.deepEqual(buildAvailableChartSymbols('XAUAUD', []), []);
  assert.equal(resolveBrokerChartSymbol('XAUAUD', []), null);
});

// Spaces are trimmed, empty names are dropped and names that differ only by case are merged (the
// upper-case spelling wins). A suffixed name such as "EURUSD.pro" is a separate symbol.
test('symbols deduplicate case-insensitively while preserving broker suffixes', () => {
  assert.deepEqual(buildAvailableChartSymbols(' eurusd ', ['eurusd', ' EURUSD ', '', 'EURUSD.pro']),
    ['EURUSD', 'EURUSD.pro']);

  // A saved name with the wrong case is fixed to the broker's spelling.
  assert.equal(resolveBrokerChartSymbol('eurusd', ['EURUSD']), 'EURUSD');

  // A saved name that is not in the catalog is replaced by the first catalog symbol, which here is
  // the broker's suffixed gold.
  assert.equal(resolveBrokerChartSymbol('XAUUSD', ['XAUUSD.pro']), 'XAUUSD.pro');
});

// A broker without gold: EURUSD is chosen. A broker with neither: its first symbol is chosen. The
// chart always ends on a symbol the broker really has.
test('recovery chooses an actual catalog symbol for brokers without gold', () => {
  assert.equal(resolveBrokerChartSymbol('XAUAUD', ['BTCUSD', 'EURUSD']), 'EURUSD');
  assert.equal(resolveBrokerChartSymbol('XAUAUD', ['US30']), 'US30');
});
