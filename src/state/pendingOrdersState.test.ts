import assert from 'node:assert/strict';
import test from 'node:test';

import {
  comparePendingOrderStateVersions,
  compareUnsignedDigitStrings,
  publishPendingOrdersSnapshot,
  resetPendingOrdersSessionState,
  upsertPendingOrder,
  usePendingOrdersState,
} from './pendingOrdersState';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSessionOwnerStamp,
  __resetActiveBrokerSessionForTests,
} from './activeBrokerSession';
import type { PendingOrderReadModel } from '../api/orders/pendingOrders';

const makePendingOrder = (
  ticket: number,
  stateVersion: string | null,
  price: string,
): PendingOrderReadModel => ({
  ticket,
  accountLogin: 10001,
  symbol: 'EURUSD',
  type: 'buy_limit',
  status: 'pending',
  timeSetup: 1_790_000_000,
  volume: '0.1',
  price,
  priceLimit: null,
  sl: null,
  tp: null,
  expiry: null,
  timeDone: null,
  comment: null,
  stateVersion,
  triggerPhase: 'armed',
  timeInForce: 'GTC',
});

test('comparePendingOrderStateVersions and compareUnsignedDigitStrings compare 64-bit integer strings without 53-bit precision loss', () => {
  // Beyond Number.MAX_SAFE_INTEGER (9007199254740991): Number('9007199254740992') === Number('9007199254740993')!
  assert.equal(Number('9007199254740992') === Number('9007199254740993'), true);
  assert.equal(comparePendingOrderStateVersions('9007199254740992', '9007199254740993'), -1);
  assert.equal(comparePendingOrderStateVersions('9007199254740993', '9007199254740992'), 1);
  assert.equal(comparePendingOrderStateVersions('9007199254740993', '9007199254740993'), 0);

  // Full unsigned 64-bit integer boundary.
  assert.equal(comparePendingOrderStateVersions('18446744073709551614', '18446744073709551615'), -1);
  assert.equal(comparePendingOrderStateVersions('18446744073709551615', '18446744073709551614'), 1);

  // Leading zeros and numeric fallback comparator.
  assert.equal(compareUnsignedDigitStrings('0009007199254740992', '9007199254740993'), -1);
  assert.equal(compareUnsignedDigitStrings('9', '10'), -1);
  assert.equal(compareUnsignedDigitStrings('0042', '42'), 0);

  // Missing/blank/non-numeric returns null.
  assert.equal(comparePendingOrderStateVersions('', '10'), null);
  assert.equal(comparePendingOrderStateVersions(undefined, '10'), null);
  assert.equal(comparePendingOrderStateVersions('not-a-num', '10'), null);
});

test('upsertPendingOrder and publishPendingOrdersSnapshot enforce 64-bit stateVersion ordering', () => {
  __resetActiveBrokerSessionForTests();
  resetPendingOrdersSessionState();
  try {
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-a',
        accountLogin: '10001',
        apiBase: 'https://services.broker-a.com/api/v2',
        feedWsBase: 'wss://services.broker-a.com/ws/feed',
        tradeWsBase: 'wss://services.broker-a.com/ws/v2',
        feedStatusUrl: 'https://services.broker-a.com/ws/feed/status',
        servicesDomain: 'services.broker-a.com',
        configVersion: 'cfg-1',
      },
      { accessToken: 'token-a', refreshToken: 'refresh-a', expiresAt: '2099-01-01T00:00:00.000Z' },
    );
    const owner = captureActiveBrokerSessionOwnerStamp()!;

    // Snapshot deduplication keeps 9007199254740993 over older 9007199254740992 even if older appears later.
    publishPendingOrdersSnapshot(owner, [
      makePendingOrder(501, '9007199254740993', '1.105'),
      makePendingOrder(501, '9007199254740992', '1.101'),
    ]);
    assert.equal(usePendingOrdersState.getState().orders.length, 1);
    assert.equal(usePendingOrdersState.getState().orders[0]?.price, '1.105');

    // Out-of-order upsert with 64-bit older version 9007199254740992 is rejected!
    upsertPendingOrder(owner, makePendingOrder(501, '9007199254740992', '1.099'));
    assert.equal(usePendingOrdersState.getState().orders[0]?.price, '1.105');

    // Newer 64-bit version 9007199254740994 is accepted!
    upsertPendingOrder(owner, makePendingOrder(501, '9007199254740994', '1.108'));
    assert.equal(usePendingOrdersState.getState().orders[0]?.price, '1.108');
  } finally {
    resetPendingOrdersSessionState();
    __resetActiveBrokerSessionForTests();
  }
});
