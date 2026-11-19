// =============================================================================
// FILE: src/config/orrnnDemoPublicMarket.test.ts
//
// WHAT THIS FILE DOES
//   Automatic tests for orrnnDemoPublicMarket.ts and for the "public broker
//   context" it reads (src/state/publicBrokerContext.ts). Three tests:
//   1. An old, automatically saved guest broker is cleared.
//   2. Picking a broker fills in the right values, and a new pick gives a new
//      cache name.
//   3. Unsafe or unverified broker settings are refused with an error.
//
// TEST DATA
//   publicBrokerFixture(id, overrides) builds a FAKE broker list entry with
//   test addresses (services.example.com). "overrides" replaces some of its
//   fields, to test bad settings.
//
// HOW TO RUN IT
//   node ./scripts/run-tsx-cli.js --test src/config/orrnnDemoPublicMarket.test.ts
// =============================================================================

// Check functions. "strict" means values are compared with ===.
import assert from 'node:assert/strict';

// Node's built-in test runner. Each test(...) call is one test case.
import test from 'node:test';

// The things we test from orrnnDemoPublicMarket.ts.
import { resolveBrokerConnectionWithPublicDemoDefault, ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE, ORRNN_DEMO_PUBLIC_BROKER_ID } from './orrnnDemoPublicMarket';

// setPublicBrokerContext picks a broker (or null = none);
// createPublicBrokerContext checks a broker entry and builds its context.
import { setPublicBrokerContext, createPublicBrokerContext } from '../state/publicBrokerContext';

// Builds a fake broker list entry for tests.
import { publicBrokerFixture } from '../testFixtures/publicBroker';

// TEST 1: a new install (no broker saved) and an old automatically saved guest
// broker ('orrnn-demo') must both end with NO broker, so the user picks one.
test('fresh install and legacy synthetic guest identities require broker selection', () => {
  // Fresh install: nothing saved, not logged in -> stays empty.
  assert.deepEqual(resolveBrokerConnectionWithPublicDemoDefault({ brokerId: '', serverUrl: '', isLoggedIn: false }), { brokerId: '', serverUrl: '' });

  // Old guest value 'orrnn-demo', not logged in -> cleared to empty.
  // (deepEqual compares the contents of the two objects, field by field.)
  assert.deepEqual(resolveBrokerConnectionWithPublicDemoDefault({ brokerId: 'orrnn-demo', serverUrl: 'https://service.orrnn.com', isLoggedIn: false }), { brokerId: '', serverUrl: '' });
});

// TEST 2: picking a checked ("verified") broker fills in the right values.
test('verified context preserves exact ID, configured origins and fallback identity', () => {
  // Pick the fake broker 'Nexa'. The "!" at the end tells TypeScript
  // "this is not null" (picking a real entry always gives a context).
  const context = setPublicBrokerContext(publicBrokerFixture('Nexa'))!;

  // The id is kept EXACTLY (capital N stays). The live export in
  // orrnnDemoPublicMarket.ts was updated by itself to the same id.
  assert.equal(context.brokerId, 'Nexa'); assert.equal(ORRNN_DEMO_PUBLIC_BROKER_ID, 'Nexa');

  // The fake entry has no "extended" API address, so the extended address
  // falls back to the normal API address. It also has no separate feed broker
  // id, so the feed broker id falls back to the broker id.
  assert.equal(context.extendedApiBase, context.apiBase); assert.equal(context.feedBrokerId, 'Nexa');

  // The connection type is 'gateway-v2', and the context object is locked
  // (frozen), so no code can change it later.
  assert.equal(context.protocolMode, 'gateway-v2'); assert.equal(Object.isFrozen(context), true);

  // Remember the cache name for this pick.
  const firstNamespace = ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE;

  // Pick another broker. The cache name must change, so saved data of the two
  // brokers can never be mixed up.
  setPublicBrokerContext(publicBrokerFixture('Other')); assert.notEqual(ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE, firstNamespace);

  // Clean up: un-pick the broker, so other tests start from a clean state.
  setPublicBrokerContext(null);
});

// TEST 3: "fails closed" means: when a setting looks unsafe or unverified,
// refuse it with an error instead of carrying on with a guess.
// assert.throws(fn) passes only if fn throws an error.
test('insecure, opaque and unverified bridge routing fails closed', () => {
  // An extended API address with plain http:// (not encrypted https://) is refused.
  assert.throws(() => createPublicBrokerContext(publicBrokerFixture('Nexa', { extended_api_url: 'http://example.com' })));

  // The 'bridge' connection type is not verified for guest market data, so it is refused.
  assert.throws(() => createPublicBrokerContext(publicBrokerFixture('Nexa', { protocol_mode: 'bridge' })));

  // A broker that is switched off in the broker list is refused.
  assert.throws(() => createPublicBrokerContext(publicBrokerFixture('Nexa', { enabled: false })));
});

