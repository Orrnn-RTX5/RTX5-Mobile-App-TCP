// ============================================================================
// FILE: src/domain/symbols.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for normalizing trading instrument symbol names (like EURUSD or
//   BTCUSD.pro) and identifying crypto pairs. Ensures broker suffixes are kept
//   intact so distinct broker variants never collide in quote or chart caches.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';

import { isCryptoSymbol, normalizeQuoteSymbolKey, normalizeSymbol } from './symbols';

// Check that quote lookup keys uppercase symbols and remove slashes while keeping broker suffixes
test('normalizeQuoteSymbolKey preserves broker feed suffixes for live quote matching', () => {
  assert.equal(normalizeQuoteSymbolKey('eurusd.x1782'), 'EURUSD.X1782');
  assert.equal(normalizeQuoteSymbolKey(' GBP/USD_pro '), 'GBPUSD_PRO');
  assert.equal(normalizeQuoteSymbolKey('BTCUSD.P'), 'BTCUSD.P');
});

// Check that standard FX, metal, and crypto symbols normalize cleanly to uppercase without slashes
test('normalizeSymbol keeps live backend symbols unchanged', () => {
  assert.equal(normalizeSymbol('GBPUSD'), 'GBPUSD');
  assert.equal(normalizeSymbol('btcusd'), 'BTCUSD');
  assert.equal(normalizeSymbol('XAUUSD'), 'XAUUSD');
  assert.equal(normalizeSymbol('GBP/USD'), 'GBPUSD');
});

// Check that broker-specific suffixes remain unique so different contract variants do not merge
test('normalizeSymbol preserves broker suffixes as exact instrument identity', () => {
  assert.equal(normalizeSymbol('BTCUSDm'), 'BTCUSDM');
  assert.equal(normalizeSymbol('xauusdm'), 'XAUUSDM');
  assert.equal(normalizeSymbol('ETHUSDm'), 'ETHUSDM');
  assert.equal(normalizeSymbol(' XAU / USD m '), 'XAUUSDM');
  assert.equal(normalizeSymbol('GBPUSD.c'), 'GBPUSD.C');
  assert.equal(normalizeSymbol('GBP/USD_pro'), 'GBPUSD_PRO');
  assert.equal(normalizeSymbol('EURUSDstd'), 'EURUSDSTD');

  assert.equal(
    new Set([
      normalizeSymbol('EURUSD'),
      normalizeSymbol('EURUSD.pro'),
      normalizeSymbol('EURUSDm'),
    ]).size,
    3,
  );
});

// Check that crypto detection handles broker suffixes while returning false for gold and forex
test('isCryptoSymbol recognizes crypto pairs with broker suffixes', () => {
  assert.equal(isCryptoSymbol('BTCUSD'), true);
  assert.equal(isCryptoSymbol('btcusdm'), true);
  assert.equal(isCryptoSymbol('SOLUSDpro'), true);
  assert.equal(isCryptoSymbol('ETHUSDT'), true);
  assert.equal(isCryptoSymbol('DOGEUSD'), true);
  assert.equal(isCryptoSymbol('DOGEUSDT'), true);
  assert.equal(isCryptoSymbol('DOGEUSDm'), true);
  assert.equal(isCryptoSymbol('LINKUSD.pro'), true);
  assert.equal(isCryptoSymbol('AVAXUSD_ECN'), true);
  assert.equal(isCryptoSymbol('MATICUSD'), true);
  assert.equal(isCryptoSymbol('SHIBUSD'), true);
  assert.equal(isCryptoSymbol('TONUSD'), true);
  assert.equal(isCryptoSymbol('SUIUSD'), true);
  assert.equal(isCryptoSymbol('TRXUSDT'), true);
  assert.equal(isCryptoSymbol('XAUUSD'), false);
  assert.equal(isCryptoSymbol('XAGUSD'), false);
  assert.equal(isCryptoSymbol('EURUSD'), false);
  assert.equal(isCryptoSymbol('GBPUSD'), false);
  assert.equal(isCryptoSymbol('USDJPY'), false);
  assert.equal(isCryptoSymbol('US30'), false);
});
