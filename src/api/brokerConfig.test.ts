// ============================================================================
// FILE: src/api/brokerConfig.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// Unit tests for parsing `/broker/config` responses in `src/api/broker.ts`.
// A full config carries a usable `broker_id`; the unauthenticated/platform
// fallback response (HTTP 200) omits it. Parsing must never crash on a
// missing or non-string `broker_id`, must never stamp another broker's ID
// onto a fallback payload, and must reject malformed payloads with
// `BrokerConfigError`.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { BrokerConfigError, getBrokerConfig, isBrokerConfigFull, parseBrokerConfigPayload } from './broker';

// Checks that a full config keeps its trimmed broker_id and all other fields
test('full config payload parses with broker_id intact', () => {
  const parsed = parseBrokerConfigPayload({
    broker_id: ' broker-a ',
    broker_name: 'Broker A',
    server_name: 'BrokerA-Live',
    logo_url: 'https://cdn.broker-a.com/logo.png',
    status: 'active',
  });
  assert.equal(parsed.broker_id, 'broker-a');
  assert.equal(parsed.server_name, 'BrokerA-Live');
  assert.equal(parsed.logo_url, 'https://cdn.broker-a.com/logo.png');
  assert.equal(isBrokerConfigFull(parsed), true);
});

// Checks that the unauthenticated fallback (HTTP 200 without broker_id) parses
// without crashing, keeps server_name/logo fields, and is not reported as full
test('fallback payload without broker_id parses cleanly and is not full', () => {
  const parsed = parseBrokerConfigPayload({
    broker_name: 'Platform',
    server_name: 'RTX5-Live',
    logo_url: 'https://platform.example.com/default.png',
  });
  assert.equal(parsed.broker_id, undefined);
  assert.equal(parsed.server_name, 'RTX5-Live');
  assert.equal(parsed.logo_url, 'https://platform.example.com/default.png');
  assert.equal(isBrokerConfigFull(parsed), false);
});

// Checks that empty, blank, null, or non-string broker_id values become "no broker_id"
test('unusable broker_id values are dropped instead of crashing', () => {
  for (const broker_id of [undefined, null, '', '   ', 123, true, {}, ['broker-a']]) {
    const parsed = parseBrokerConfigPayload({ broker_id, server_name: 'RTX5-Live' });
    assert.equal(parsed.broker_id, undefined);
    assert.equal(parsed.server_name, 'RTX5-Live');
    assert.equal(isBrokerConfigFull(parsed), false);
  }
});

// Checks that a { data: { ... } } envelope is unwrapped for full and fallback payloads
test('data envelope payloads are unwrapped', () => {
  const full = parseBrokerConfigPayload({ data: { broker_id: 'broker-a', server_name: 'BrokerA-Live' } });
  assert.equal(full.broker_id, 'broker-a');
  assert.equal(full.server_name, 'BrokerA-Live');
  assert.equal(isBrokerConfigFull(full), true);

  const fallback = parseBrokerConfigPayload({ data: { server_name: 'RTX5-Live', logo_url: 'https://platform.example.com/default.png' } });
  assert.equal(fallback.broker_id, undefined);
  assert.equal(fallback.server_name, 'RTX5-Live');
  assert.equal(isBrokerConfigFull(fallback), false);
});

// Checks that parsing does not mutate the caller's payload object
test('parsing returns a copy and leaves the input untouched', () => {
  const payload = { broker_id: ' broker-a ', server_name: 'BrokerA-Live' };
  const parsed = parseBrokerConfigPayload(payload);
  assert.equal(parsed.broker_id, 'broker-a');
  assert.equal(payload.broker_id, ' broker-a ');
});

// Checks that non-object payloads throw BrokerConfigError carrying the HTTP status
test('malformed non-object payloads throw BrokerConfigError with the response status', () => {
  for (const payload of [null, undefined, 42, 'not json', true, ['broker-a']]) {
    assert.throws(
      () => parseBrokerConfigPayload(payload, 503),
      (error: unknown) => error instanceof BrokerConfigError && error.statusCode === 503,
    );
  }
  assert.throws(() => parseBrokerConfigPayload(null), BrokerConfigError);
});

// Checks that the type guard never throws on null, undefined, or primitive values
test('isBrokerConfigFull is total and only accepts a non-empty string broker_id', () => {
  assert.equal(isBrokerConfigFull({ broker_id: 'broker-a' }), true);
  assert.equal(isBrokerConfigFull({ broker_id: ' broker-a ' }), true);
  for (const value of [
    null, undefined, 0, 42, 'broker-a', true, [], {},
    { broker_id: '' }, { broker_id: '   ' }, { broker_id: null },
    { broker_id: 123 }, { broker_name: 'Platform' },
  ]) {
    assert.equal(isBrokerConfigFull(value), false);
  }
});

// Checks that getBrokerConfig without an authenticated session fails with a
// BrokerConfigError instead of a trim TypeError on a fallback payload
test('getBrokerConfig without a session rejects with BrokerConfigError, not a crash', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({
    broker_name: 'Platform',
    server_name: 'RTX5-Live',
    logo_url: 'https://platform.example.com/default.png',
  })) as typeof globalThis.fetch;
  try {
    await assert.rejects(
      getBrokerConfig(),
      (error: unknown) => error instanceof BrokerConfigError && !/trim/.test(error.message),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
