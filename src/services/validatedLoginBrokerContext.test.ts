// =============================================================================
// TEST FILE for: validatedLoginBrokerContext.ts
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/validatedLoginBrokerContext.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import type { ActivateBrokerSessionInput } from '../state/activeBrokerSession';
import {
  createPublicBrokerContext,
  setPublicBrokerContext,
  type PublicBrokerContext,
} from '../state/publicBrokerContext';
import { publicBrokerFixture } from '../testFixtures/publicBroker';
import { validateLoginBrokerContext } from './validatedLoginBrokerContext';

// Helper: session data built from a broker context, for login 200003.
const sessionFor = (context: PublicBrokerContext): ActivateBrokerSessionInput => ({
  ...context.endpoints,
  accountLogin: '200003',
});

// After each test: clear the pick.
test.afterEach(() => setPublicBrokerContext(null));

// TEST 1: the current pick passes without any network request, and it is
// read-only (frozen).
test('the exact current directory context authorizes handoff without another network request', () => {
  const context = setPublicBrokerContext(publicBrokerFixture())!;
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (() => {
    requests += 1;
    throw new Error('Validation must not fetch the directory again.');
  }) as typeof fetch;
  try {
    assert.equal(validateLoginBrokerContext(context, sessionFor(context)), context);
    assert.equal(requests, 0);
    assert.equal(Object.isFrozen(context), true);
    assert.equal(Object.isFrozen(context.endpoints), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

// TEST 2: copies, or a newly built context with the same values, are refused.
test('cloned and independently constructed contexts cannot authorize the fast handoff', () => {
  const context = setPublicBrokerContext(publicBrokerFixture())!;
  for (const supplied of [
    { ...context },
    Object.freeze({ ...context }),
    createPublicBrokerContext(publicBrokerFixture()),
  ]) {
    assert.throws(() => validateLoginBrokerContext(supplied, sessionFor(context)), /selection changed/);
  }
});

// TEST 3: picking another broker, a new setup version, picking again, or
// clearing the pick makes an old context invalid.
test('broker selection, configuration refresh, and clearing selection invalidate earlier login contexts', () => {
  for (const next of [
    publicBrokerFixture('Other'),
    publicBrokerFixture('Nexa', { config_version: 'test-2' }),
    publicBrokerFixture(),
    null,
  ]) {
    const context = setPublicBrokerContext(publicBrokerFixture())!;
    const session = sessionFor(context);
    setPublicBrokerContext(next);
    assert.throws(() => validateLoginBrokerContext(context, session), /selection changed/);
  }
});

// TEST 4: broker id and version must match exactly (no upper / lower case
// changes, no extra space, no number instead of text).
test('broker identity and configuration must match exactly without case folding or numeric coercion', () => {
  const context = setPublicBrokerContext(publicBrokerFixture('Nexa', { config_version: '1' }))!;
  for (const change of [
    { brokerId: 'nexa' },
    { brokerId: 'NEXA' },
    { brokerId: 'Nexa ' },
    { configVersion: '2' },
    { configVersion: 1 },
  ]) {
    assert.throws(() => validateLoginBrokerContext(context, { ...sessionFor(context), ...change }), /configuration changed/);
  }
});

// TEST 5: every address must match exactly (even an extra "/" at the end or
// capital letters make it fail).
test('each session routing field must equal the authorized directory value', () => {
  const context = setPublicBrokerContext(publicBrokerFixture())!;
  const changes: Partial<ActivateBrokerSessionInput>[] = [
    { apiBase: 'https://other.example.com/api/v2' },
    { apiBase: `${context.apiBase}/` },
    { feedWsBase: 'wss://other.example.com/ws/feed' },
    { feedStatusUrl: 'https://other.example.com/ws/feed/status' },
    { tradeWsBase: 'wss://other.example.com/ws/v2' },
    { tradeWsBase: undefined },
    { servicesDomain: 'other.example.com' },
    { servicesDomain: 'SERVICES.EXAMPLE.COM' },
  ];
  for (const change of changes) {
    assert.throws(() => validateLoginBrokerContext(context, { ...sessionFor(context), ...change }), /endpoints do not match/);
  }
});

// TEST 6: when the directory row has no trade address, the derived address
// must still match.
test('a directory-derived trade endpoint must also match when the record omits it', () => {
  const context = setPublicBrokerContext(publicBrokerFixture('Nexa', { trade_wss_url: undefined }))!;
  const session = sessionFor(context);
  assert.equal(context.endpoints.tradeWsBase, 'wss://services.example.com/ws/v2');
  assert.equal(validateLoginBrokerContext(context, session), context);
  for (const tradeWsBase of [null, undefined, '', 'wss://other.example.com/ws/v2']) {
    assert.throws(() => validateLoginBrokerContext(context, { ...session, tradeWsBase }), /endpoints do not match/);
  }
});
