import assert from 'node:assert/strict';
import test from 'node:test';

import {
  BROKER_TIMEZONE_OFFSET_HOURS,
  extractBrokerTimezoneOffsetSeconds,
  formatBrokerTime,
  getActiveBrokerTimezoneOffsetHours,
  getActiveBrokerTimezoneOffsetSeconds,
  getBrokerTimeDate,
  resetBrokerTimezoneOffset,
  setBrokerTimezoneOffsetHours,
  setBrokerTimezoneOffsetSeconds,
  syncBrokerTimezoneFromConfig,
} from './brokerTime';
import {
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  __resetActiveBrokerSessionForTests,
} from '../state/activeBrokerSession';

const UTC_NOON_SEC = Math.floor(Date.UTC(2026, 5, 15, 12, 0, 0) / 1000);

test('FE-P0-15: brokerTime defaults cleanly to BROKER_TIMEZONE_OFFSET_HOURS (UTC+5:30) when unset', () => {
  __resetActiveBrokerSessionForTests();
  resetBrokerTimezoneOffset();
  try {
    assert.equal(BROKER_TIMEZONE_OFFSET_HOURS, 5.5);
    assert.equal(getActiveBrokerTimezoneOffsetHours(), 5.5);
    assert.equal(getActiveBrokerTimezoneOffsetSeconds(), 19_800);
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 17:30:00');
    assert.equal(formatBrokerTime(UTC_NOON_SEC * 1000), '2026-06-15 17:30:00');
    assert.equal(formatBrokerTime(0), '--');
  } finally {
    resetBrokerTimezoneOffset();
  }
});

test('FE-P0-15: explicit setter and syncBrokerTimezoneFromConfig activate dynamic server_timezone_offset_sec per broker', () => {
  __resetActiveBrokerSessionForTests();
  resetBrokerTimezoneOffset();
  try {
    // 1. Explicit runtime override (UTC+2 = 7200s, UTC-5 = -18000s, UTC+0 = 0s).
    setBrokerTimezoneOffsetSeconds(7200);
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 14:00:00');
    setBrokerTimezoneOffsetSeconds(0);
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 12:00:00');
    setBrokerTimezoneOffsetHours(-5);
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 07:00:00');
    setBrokerTimezoneOffsetSeconds(null);
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 17:30:00');

    // 2. Per-broker isolation when active broker session switches.
    assert.equal(
      syncBrokerTimezoneFromConfig({ broker_id: 'broker-eet', server_timezone_offset_sec: 10_800 }),
      10_800,
    );
    // Config without server_timezone_offset_sec is a safe no-op returning null.
    assert.equal(syncBrokerTimezoneFromConfig({ broker_id: 'broker-default' }), null);

    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-eet',
        accountLogin: '10001',
        apiBase: 'https://services.broker-eet.com/api/v2',
        feedWsBase: 'wss://services.broker-eet.com/ws/feed',
        tradeWsBase: 'wss://services.broker-eet.com/ws/v2',
        feedStatusUrl: 'https://services.broker-eet.com/ws/feed/status',
        servicesDomain: 'services.broker-eet.com',
        configVersion: 'cfg-1',
      },
      { accessToken: 'tok', refreshToken: 'ref', expiresAt: '2099-01-01T00:00:00.000Z' },
    );
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 15:00:00');

    // Switching to another broker that does not emit server_timezone_offset_sec must NOT leak broker-eet's offset.
    activateBrokerSession(
      beginActiveBrokerSessionTransition(),
      {
        brokerId: 'broker-default',
        accountLogin: '20002',
        apiBase: 'https://services.broker-default.com/api/v2',
        feedWsBase: 'wss://services.broker-default.com/ws/feed',
        tradeWsBase: 'wss://services.broker-default.com/ws/v2',
        feedStatusUrl: 'https://services.broker-default.com/ws/feed/status',
        servicesDomain: 'services.broker-default.com',
        configVersion: 'cfg-1',
      },
      { accessToken: 'tok2', refreshToken: 'ref2', expiresAt: '2099-01-01T00:00:00.000Z' },
    );
    assert.equal(formatBrokerTime(UTC_NOON_SEC), '2026-06-15 17:30:00');

    // 3. Invalid/out-of-range offsets are ignored safely.
    assert.equal(extractBrokerTimezoneOffsetSeconds({ server_timezone_offset_sec: 999_999 }), null);
    assert.equal(extractBrokerTimezoneOffsetSeconds({ server_timezone_offset_sec: Number.NaN }), null);
    assert.equal(extractBrokerTimezoneOffsetSeconds({ server_timezone_offset_sec: '7200' }), 7200);
    assert.equal(extractBrokerTimezoneOffsetSeconds({ server_timezone_offset_min: 180 }), 10_800);
    assert.equal(extractBrokerTimezoneOffsetSeconds({ server_timezone_offset_hours: 3 }), 10_800);

    // 4. getBrokerTimeDate honors explicit override cleanly.
    const utcNow = getBrokerTimeDate(0);
    const plusTwoNow = getBrokerTimeDate(7200);
    assert.ok(Math.abs(plusTwoNow.getTime() - utcNow.getTime() - 7200 * 1000) < 100);
  } finally {
    resetBrokerTimezoneOffset();
    __resetActiveBrokerSessionForTests();
  }
});
