// =============================================================================
// FILE: src/services/brokerSessionRestorePlan.test.ts
//
// WHAT THIS FILE DOES:
//   Unit tests for `resolveBrokerSessionRestoreWrites` in
//   `brokerSessionRestorePlan.ts`. Verifies that during cold startup restore:
//     1. Canonical stored manifest and credential records require zero
//        redundant SecureStore writes (`rewriteCredentials: false`,
//        `rewriteManifest: false`).
//     2. Records carrying legacy fields (`feedAuthContext`, `feedToken`) or
//        untrimmed whitespace trigger rewrites of the affected records.
//     3. Directory `configVersion` updates rewrite only the manifest, whereas
//        broker ID casing migrations or cloned (non-proven) credential objects
//        rewrite both records.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/brokerSessionRestorePlan.test.ts
// =============================================================================

// Import strict assertion helpers, Node's test runner, and the storage/restore helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createActiveBrokerSessionManifest, parseActiveBrokerSessionManifest } from '../state/activeBrokerSessionStorage';
import { AUTH_CREDENTIAL_BUNDLE_KEY, SecureCredentialBundleStore } from '../state/secureCredentialBundle';
import { resolveBrokerSessionRestoreWrites } from './brokerSessionRestorePlan';

// Baseline valid session manifest input fixture.
const input = {
  brokerId: 'Broker-A', accountLogin: '10001',
  apiBase: 'https://services.broker-a.example/api/v2',
  feedWsBase: 'wss://services.broker-a.example/ws/feed',
  tradeWsBase: 'wss://services.broker-a.example/ws/v2',
  feedStatusUrl: 'https://services.broker-a.example/ws/feed/status',
  servicesDomain: 'services.broker-a.example', configVersion: 'cfg-1',
};

// Baseline canonical credential bundle fixture.
const bundle = { version: 1, brokerId: 'Broker-A', accountLogin: '10001', accessToken: 'access', refreshToken: '', expiresAt: '' };

// Helper: reads a credential bundle through `SecureCredentialBundleStore` with a mock read-only storage driver.
async function readBundle(extra: Record<string, unknown> = {}) {
  const store = new SecureCredentialBundleStore({
    getItem: async key => key === AUTH_CREDENTIAL_BUNDLE_KEY ? JSON.stringify({ ...bundle, ...extra }) : null,
    setItem: async () => assert.fail('reading current credentials must not write storage'),
    removeItem: async () => assert.fail('reading current credentials must not delete storage'),
  });

  return (await store.get())!;
}

// TEST 1: Already-canonical manifest and credential records require no SecureStore writes on restore.
test('current exact records restore without redundant credential or manifest writes', async () => {
  const next = createActiveBrokerSessionManifest(input);
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify(next))!;
  const credentials = await readBundle();
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, next), { rewriteCredentials: false, rewriteManifest: false });
});

// TEST 2: Legacy `feedAuthContext` / `feedToken` fields or untrimmed whitespace trigger secure rewrites.
test('legacy fields and noncanonical values still require secure rewrite', async () => {
  const next = createActiveBrokerSessionManifest(input);
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify({ ...next, feedAuthContext: { token: 'old' } }))!;
  const credentials = await readBundle({ feedToken: 'old' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, next), { rewriteCredentials: true, rewriteManifest: true });
  const normalizedCredentials = await readBundle({ refreshToken: '   ' });
  assert.equal(resolveBrokerSessionRestoreWrites(manifest, normalizedCredentials, next).rewriteCredentials, true);
});

// TEST 3: A `configVersion` change rewrites only the manifest; a `brokerId` casing migration or cloned credential bundle rewrites both.
test('directory configuration and exact-ID migrations rewrite only affected authority records', async () => {
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify(createActiveBrokerSessionManifest(input)))!;
  const credentials = await readBundle();
  const newConfiguration = createActiveBrokerSessionManifest({ ...input, configVersion: 'cfg-2' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, newConfiguration), { rewriteCredentials: false, rewriteManifest: true });
  const newIdentity = createActiveBrokerSessionManifest({ ...input, brokerId: 'broker-a' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, newIdentity), { rewriteCredentials: true, rewriteManifest: true });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, { ...credentials }, newConfiguration), { rewriteCredentials: true, rewriteManifest: true }, 'cloned values have no secure-read canonicality proof');
});
