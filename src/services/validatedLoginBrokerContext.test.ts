// =============================================================================
// FILE: src/services/validatedLoginBrokerContext.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `validateLoginBrokerContext` in
//   `validatedLoginBrokerContext.ts`. Verifies that:
//     1. Passing the exact active `PublicBrokerContext` reference with matching
//        session endpoints succeeds immediately without making any network
//        requests, and the context object is frozen.
//     2. Cloned or independently constructed `PublicBrokerContext` objects are
//        rejected even when their fields are identical.
//     3. Selecting another broker, refreshing `config_version`, re-selecting,
//        or clearing the selection invalidates earlier contexts.
//     4. `brokerId` and `configVersion` must match with exact string equality
//        (no case-folding, trimming, or numeric coercion).
//     5. Every routing field (`apiBase`, `feedWsBase`, `feedStatusUrl`,
//        `tradeWsBase`, `servicesDomain`) must match the authorized directory
//        context exactly.
//     6. When `trade_wss_url` is omitted from the directory row, the derived
//        `tradeWsBase` endpoint must still match on `session`.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/validatedLoginBrokerContext.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the public broker context / validator helpers under test.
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

// Helper: builds an `ActivateBrokerSessionInput` from `context.endpoints` for login `'200003'`.
const sessionFor = (context: PublicBrokerContext): ActivateBrokerSessionInput => ({
  ...context.endpoints,
  accountLogin: '200003',
});

// Clear the global `PublicBrokerContext` after each test.
test.afterEach(() => setPublicBrokerContext(null));

// TEST 1: The exact active `PublicBrokerContext` reference authorizes session handoff with zero network fetches.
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

// TEST 2: Shallow clones or separately constructed contexts fail the reference-identity check (`isPublicBrokerContextCurrent`).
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

// TEST 3: Any subsequent `setPublicBrokerContext(...)` call invalidates the previously captured `context`.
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

// TEST 4: `brokerId` and `configVersion` require strict `===` equality without case folding or numeric coercion.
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

// TEST 5: Any difference in `apiBase`, `feedWsBase`, `feedStatusUrl`, `tradeWsBase`, or `servicesDomain` throws `/endpoints do not match/`.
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

// TEST 6: When `trade_wss_url` is omitted from the directory fixture, the derived `tradeWsBase` must still match on `session`.
test('a directory-derived trade endpoint must also match when the record omits it', () => {
  const context = setPublicBrokerContext(publicBrokerFixture('Nexa', { trade_wss_url: undefined }))!;
  const session = sessionFor(context);
  assert.equal(context.endpoints.tradeWsBase, 'wss://services.example.com/ws/v2');
  assert.equal(validateLoginBrokerContext(context, session), context);
  for (const tradeWsBase of [null, undefined, '', 'wss://other.example.com/ws/v2']) {
    assert.throws(() => validateLoginBrokerContext(context, { ...session, tradeWsBase }), /endpoints do not match/);
  }
});
