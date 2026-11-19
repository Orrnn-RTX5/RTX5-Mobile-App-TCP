// ============================================================================
// FILE: src/api/alerts.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for the Price Alerts API helpers (`normalizeAlertCondition`,
//   `buildCreateAlertBody`, `mapPriceAlert`, and `mapPriceAlertList`).
//   Verifies that:
//   - Only `'above'`, `'below'`, and `'cross'` are accepted as valid alert
//     conditions.
//   - `POST /alerts` bodies include only contract fields (`symbol`, `condition`,
//     `price`, and optional trimmed `message`).
//   - `201` creation responses and `GET /alerts` list responses normalize
//     cleanly while dropping malformed rows.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import alert normalization and payload builder helpers under test
import {
  buildCreateAlertBody,
  mapPriceAlert,
  mapPriceAlertList,
  normalizeAlertCondition,
} from './alerts';

// Verify allowed condition values and rejection of unsupported strings
test('alert conditions are above, below and cross', () => {
  assert.equal(normalizeAlertCondition('above'), 'above');
  assert.equal(normalizeAlertCondition('BELOW'), 'below');
  assert.equal(normalizeAlertCondition('cross'), 'cross');
  assert.equal(normalizeAlertCondition('crosses'), null);
});

// Verify that `buildCreateAlertBody` trims `message` and omits it when blank
test('POST /alerts body carries only symbol, condition, price and an optional message', () => {
  assert.deepEqual(
    buildCreateAlertBody({ symbol: 'EURUSD', condition: 'cross', price: 1.14, message: '  hit  ' }),
    { symbol: 'EURUSD', condition: 'cross', price: 1.14, message: 'hit' },
  );

  assert.deepEqual(
    buildCreateAlertBody({ symbol: 'EURUSD', condition: 'above', price: 1.14, message: '   ' }),
    { symbol: 'EURUSD', condition: 'above', price: 1.14 },
  );
});

// Verify that a minimal 201 creation response fills in default `message`, `triggered`, and `created_at`
test('201 create response {id, symbol, condition, price} maps to an alert', () => {
  assert.deepEqual(
    mapPriceAlert({ id: 7, symbol: 'EURUSD', condition: 'above', price: 1.14 }),
    { id: 7, symbol: 'EURUSD', condition: 'above', price: 1.14, message: '', triggered: false, created_at: 0 },
  );
});

// Verify that `mapPriceAlertList` parses bare arrays and `{data:[...]}` envelopes while dropping invalid rows
test('GET /alerts is a bare array; invalid rows are dropped', () => {
  const alerts = mapPriceAlertList([
    { id: 1, symbol: 'EURUSD', condition: 'below', price: '1.13', message: 'dip', triggered: true, created_at: 1790241500 },
    { id: 2, symbol: 'BTCUSD', condition: 'cross', price: 83000 },
    { id: 3, symbol: 'BTCUSD', condition: 'sideways', price: 1 },
    { symbol: 'XAUUSD', condition: 'above', price: 1 },
  ]);

  assert.equal(alerts.length, 2);
  assert.deepEqual(alerts[0], {
    id: 1, symbol: 'EURUSD', condition: 'below', price: 1.13, message: 'dip', triggered: true, created_at: 1790241500,
  });

  assert.equal(alerts[1].condition, 'cross');
  assert.deepEqual(mapPriceAlertList({ data: [{ id: 5, symbol: 'EURUSD', condition: 'above', price: 1 }] }).length, 1);
  assert.deepEqual(mapPriceAlertList(null), []);
});
