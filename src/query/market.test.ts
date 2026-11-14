// ============================================================================
// FILE: src/query/market.test.ts
// PURPOSE: Unit tests for `extractMarketSymbols` verifying that instrument
//          catalog payloads (flat, nested, paginated, and broker-suffixed)
//          are parsed into deduplicated symbol lists without injecting fake
//          default symbols when the payload is empty.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import { extractMarketSymbols } from '../domain/marketSymbols';

// Verify that `extractMarketSymbols` trims whitespace, skips invalid/empty entries, and deduplicates symbols.
test('extractMarketSymbols returns only symbols present in the instruments API payload', () => {
  assert.deepEqual(
    extractMarketSymbols({
      instruments: [
        { symbol: 'EURUSD' },
        { symbol: ' XAUUSDm ' },
        'BTCUSD',
        { name: 'missing-symbol-field' },
        { symbol: '' },
        null,
        'BTCUSD',
      ],
    }),
    ['EURUSD', 'XAUUSDm', 'BTCUSD'],
  );
});

// Verify that nested arrays (`data.items`, `result.records`, `symbols`) and alternate field names (`Symbol`, `instrumentSymbol`, `code`, `ticker`) are extracted.
test('extractMarketSymbols reads every symbol from nested and paginated instrument payloads', () => {
  assert.deepEqual(
    extractMarketSymbols({
      data: {
        items: [
          { symbol: 'EURUSD' },
          { Symbol: 'GBPUSD.c' },
        ],
      },
      result: {
        records: [
          { instrumentSymbol: 'XAUUSDm' },
          { code: 'BTCUSD' },
        ],
      },
      symbols: ['ETHUSD', { ticker: 'US30' }],
      metadata: { total: 6 },
    }),
    ['ETHUSD', 'US30', 'EURUSD', 'GBPUSD.c', 'XAUUSDm', 'BTCUSD'],
  );
});

// Verify that distinct broker suffixes (e.g. `GBPUSD`, `GBPUSD.c`, `GBPUSDm`) are preserved as separate symbols.
test('extractMarketSymbols preserves exact broker symbols with distinct suffixes', () => {
  assert.deepEqual(
    extractMarketSymbols({
      instruments: [
        { symbol: 'GBPUSD' },
        { symbol: 'GBPUSD.c' },
        { symbol: 'GBPUSDm' },
        { symbol: 'GBPUSD' },
      ],
    }),
    ['GBPUSD', 'GBPUSD.c', 'GBPUSDm'],
  );
});

// Verify that empty or null payloads return `[]` rather than hardcoded fallback symbols.
test('extractMarketSymbols does not inject default chart symbols when API payload is empty', () => {
  assert.deepEqual(extractMarketSymbols({ instruments: [] }), []);
  assert.deepEqual(extractMarketSymbols({}), []);
  assert.deepEqual(extractMarketSymbols(null), []);
});
