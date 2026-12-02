import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  ORDER_TIME_DAY,
  ORDER_TIME_GTC,
  ORDER_TIME_SPECIFIED,
  ORDER_TIME_SPECIFIED_DAY,
  pendingExpiry,
  pendingTimeTypeCode,
} from './pendingOrders';
import { buildPendingOrderRequestBody } from '../api/orders/pendingOrderPayload';
import { normalizePendingOrderDto } from '../api/orders/pendingOrders';

test('ORDER_TIME_SPECIFIED_DAY constants and end-of-day expiry calculation', () => {
  assert.equal(ORDER_TIME_GTC, 0);
  assert.equal(ORDER_TIME_DAY, 1);
  assert.equal(ORDER_TIME_SPECIFIED, 2);
  assert.equal(ORDER_TIME_SPECIFIED_DAY, 3);

  assert.equal(pendingTimeTypeCode('GTC'), ORDER_TIME_GTC);
  assert.equal(pendingTimeTypeCode('DAY'), ORDER_TIME_DAY);
  assert.equal(pendingTimeTypeCode('GTD'), ORDER_TIME_SPECIFIED);
  assert.equal(pendingTimeTypeCode('SPECIFIED_DAY'), ORDER_TIME_SPECIFIED_DAY);

  const nextYear = new Date().getFullYear() + 1;
  const sampleDateSeconds = Math.floor(Date.UTC(nextYear, 6, 15, 10, 30, 0) / 1000);
  const resolvedExpiry = pendingExpiry('SPECIFIED_DAY', sampleDateSeconds);
  const expectedEndOfUtcDay = Math.floor(Date.UTC(nextYear, 6, 15, 23, 59, 59) / 1000);
  assert.equal(resolvedExpiry, expectedEndOfUtcDay);
});

test('pendingOrderPayload and normalizePendingOrderDto round-trip SPECIFIED_DAY cleanly', () => {
  const nextYear = new Date().getFullYear() + 1;
  const sampleDateSeconds = Math.floor(Date.UTC(nextYear, 6, 15, 14, 0, 0) / 1000);
  const expectedEndOfDay = Math.floor(Date.UTC(nextYear, 6, 15, 23, 59, 59) / 1000);
  const body = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.085,
    time_in_force: 'SPECIFIED_DAY',
    expiry: sampleDateSeconds,
    execution_policy: 'BOC',
  });

  assert.equal(body.time_in_force, 'SPECIFIED_DAY');
  assert.equal(body.time_type, ORDER_TIME_SPECIFIED_DAY);
  assert.equal(body.expiry, expectedEndOfDay);
  assert.equal(body.execution_policy, 'BOC');

  const normalizedFromTimeType = normalizePendingOrderDto({
    ticket: 5501,
    account_login: 9003,
    symbol: 'EURUSD',
    type: 'buy_limit',
    volume: '0.1',
    price: '1.08500',
    time_setup: Math.floor(Date.now() / 1000),
    time_type: ORDER_TIME_SPECIFIED_DAY,
    time_expiry: expectedEndOfDay,
    status: 'pending',
  });

  assert.equal(normalizedFromTimeType.timeInForce, 'SPECIFIED_DAY');
  assert.equal(normalizedFromTimeType.expiry, expectedEndOfDay);
});

test('PendingOrderFields exposes Specified day option in PendingExpirationPicker', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/trade/PendingOrderFields.tsx'),
    'utf8',
  );
  assert.match(source, /SPECIFIED_DAY/);
  assert.match(source, /Specified day/);
});
