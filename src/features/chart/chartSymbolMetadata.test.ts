// =============================================================================
// FILE: chartSymbolMetadata.test.ts
//
// Tests for chartSymbolMetadata.ts: the built-in symbol list, and the readable names and
// categories shown in the chart header (for example "EURUSD" gives "Euro / US Dollar" and
// "FOREX"). A symbol is a market name; brokers often add a suffix such as ".c", "m" or "pro". How
// it checks: it runs the real functions with many symbol names and compares the results.
// =============================================================================

// Test tools and the functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_CHART_SYMBOLS,
  resolveChartSymbolCategory,
  resolveChartSymbolFullName,
  resolveChartSymbolKey,
} from './chartSymbolMetadata';

// The built-in list (used when the broker list is not loaded) has at least ten symbols, no
// duplicates, and includes the main ones.
test('default chart symbols provide a stable picker fallback', () => {
  assert.ok(DEFAULT_CHART_SYMBOLS.length >= 10);
  assert.equal(new Set(DEFAULT_CHART_SYMBOLS).size, DEFAULT_CHART_SYMBOLS.length);
  assert.ok(DEFAULT_CHART_SYMBOLS.includes('EURUSD'));
  assert.ok(DEFAULT_CHART_SYMBOLS.includes('GBPUSD'));
  assert.ok(DEFAULT_CHART_SYMBOLS.includes('XAUUSD'));
  assert.ok(DEFAULT_CHART_SYMBOLS.includes('BTCUSD'));
});

// Suffixes are removed to get the plain key, and the readable name is found even with a suffix.
test('chart symbol metadata resolves pair names and broker suffixes', () => {
  assert.equal(resolveChartSymbolKey('GBPUSD.c'), 'GBPUSD');
  assert.equal(resolveChartSymbolKey('XAUUSDm'), 'XAUUSD');
  assert.equal(resolveChartSymbolKey('BTCUSDpro'), 'BTCUSD');
  assert.equal(resolveChartSymbolFullName('GBPUSD.c'), 'British Pound / US Dollar');
  assert.equal(resolveChartSymbolFullName('EURJPY'), 'Euro / Japanese Yen');
  assert.equal(resolveChartSymbolFullName('XAGUSDm'), 'Silver / US Dollar');
});

// Currency pairs are FOREX, gold is METAL, Bitcoin and Solana are CRYPTO, and an unknown name has
// no category.
test('chart symbol metadata resolves header categories', () => {
  assert.equal(resolveChartSymbolCategory('EURUSD'), 'FOREX');
  assert.equal(resolveChartSymbolCategory('GBPUSD.c'), 'FOREX');
  assert.equal(resolveChartSymbolCategory('XAUUSDm'), 'METAL');
  assert.equal(resolveChartSymbolCategory('BTCUSDpro'), 'CRYPTO');
  assert.equal(resolveChartSymbolCategory('SOLUSDpro'), 'CRYPTO');
  assert.equal(resolveChartSymbolCategory('ABCDEF'), null);
});

// Wider coverage: less common currency pairs, stock indices, oil and gas, copper, metals priced in
// euro, and the name "GOLD".
test('chart symbol metadata classifies exotic FX, indices, energies, commodities and non-USD metals', () => {
  // Each of these pairs is FOREX. The symbol is passed as the failure message.
  // Exotic / minor FX pairs (currencies beyond the original eight).
  for (const pair of ['USDZAR', 'USDMXN', 'USDSEK', 'USDNOK', 'USDSGD', 'USDHKD', 'USDPLN', 'USDHUF', 'USDCZK', 'USDCNH', 'USDTRY', 'USDINR', 'USDBRL', 'USDRUB', 'USDILS', 'USDDKK', 'EURZAR', 'EURSEK', 'EURNOK']) {
    assert.equal(resolveChartSymbolCategory(pair), 'FOREX', pair);
  }

  // Each of these is an INDEX.
  // Indices.
  for (const index of ['SPX500', 'US30', 'NAS100', 'UK100', 'GER40', 'FRA40', 'JPN225', 'AUS200', 'HK50']) {
    assert.equal(resolveChartSymbolCategory(index), 'INDEX', index);
  }

  // Each of these is ENERGY.
  // Energies.
  for (const energy of ['USOIL', 'UKOIL', 'NATGAS']) {
    assert.equal(resolveChartSymbolCategory(energy), 'ENERGY', energy);
  }

  // Commodities.
  assert.equal(resolveChartSymbolCategory('COPPER'), 'COMMODITY');

  // Metals quoted in a non-USD currency (and long-form aliases).
  assert.equal(resolveChartSymbolCategory('XAUEUR'), 'METAL');
  assert.equal(resolveChartSymbolCategory('GOLD'), 'METAL');

  // Silver with a suffix looks like a currency pair (six letters) but must still be METAL.
  // Metals must win over the FX heuristic even when broker-suffixed.
  assert.equal(resolveChartSymbolCategory('XAGUSDm'), 'METAL');
});

// An unknown six-letter name is split into two halves with a slash.
test('unknown six-letter pairs still get a readable pair subtitle', () => {
  assert.equal(resolveChartSymbolFullName('ABCDEF'), 'ABC / DEF');
});

// Readable names for an exotic pair, an index, oil, gold in euro, and copper.
test('extended instruments resolve readable subtitles', () => {
  assert.equal(resolveChartSymbolFullName('USDZAR'), 'US Dollar / South African Rand');
  assert.equal(resolveChartSymbolFullName('SPX500'), 'S&P 500 Index');
  assert.equal(resolveChartSymbolFullName('USOIL'), 'US Crude Oil (WTI)');
  assert.equal(resolveChartSymbolFullName('XAUEUR'), 'Gold / Euro');
  assert.equal(resolveChartSymbolFullName('COPPER'), 'Copper');
});
