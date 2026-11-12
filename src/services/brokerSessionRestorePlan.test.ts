// =============================================================================
// TEST FILE for: brokerSessionRestorePlan.ts
//
// HOW IT WORKS
// Builds saved data the same way the app does, then asks the helper what
// must be written again.
//
// RUN IT:
// node ./scripts/run-tsx-cli.js --test src/services/brokerSessionRestorePlan.test.ts
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { createActiveBrokerSessionManifest, parseActiveBrokerSessionManifest } from '../state/activeBrokerSessionStorage';
import { AUTH_CREDENTIAL_BUNDLE_KEY, SecureCredentialBundleStore } from '../state/secureCredentialBundle';
import { resolveBrokerSessionRestoreWrites } from './brokerSessionRestorePlan';

// A sample broker session used by all tests.
const input = {
  brokerId: 'Broker-A', accountLogin: '10001',
  apiBase: 'https://services.broker-a.example/api/v2',
  feedWsBase: 'wss://services.broker-a.example/ws/feed',
  tradeWsBase: 'wss://services.broker-a.example/ws/v2',
  feedStatusUrl: 'https://services.broker-a.example/ws/feed/status',
  servicesDomain: 'services.broker-a.example', configVersion: 'cfg-1',
};
// Sample saved tokens.
const bundle = { version: 1, brokerId: 'Broker-A', accountLogin: '10001', accessToken: 'access', refreshToken: '', expiresAt: '' };
// Helper: read the tokens through the real secure-storage reader (with fake
// storage). Any write or delete during the read fails the test.
async function readBundle(extra: Record<string, unknown> = {}) {
  const store = new SecureCredentialBundleStore({
    getItem: async key => key === AUTH_CREDENTIAL_BUNDLE_KEY ? JSON.stringify({ ...bundle, ...extra }) : null,
    setItem: async () => assert.fail('reading current credentials must not write storage'),
    removeItem: async () => assert.fail('reading current credentials must not delete storage'),
  });
  return (await store.get())!;
}

// TEST 1: data already in today's format: nothing is written again.
test('current exact records restore without redundant credential or manifest writes', async () => {
  const next = createActiveBrokerSessionManifest(input);
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify(next))!;
  const credentials = await readBundle();
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, next), { rewriteCredentials: false, rewriteManifest: false });
});

// TEST 2: old fields, or values with extra spaces, must be written again.
test('legacy fields and noncanonical values still require secure rewrite', async () => {
  const next = createActiveBrokerSessionManifest(input);
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify({ ...next, feedAuthContext: { token: 'old' } }))!;
  const credentials = await readBundle({ feedToken: 'old' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, next), { rewriteCredentials: true, rewriteManifest: true });
  const normalizedCredentials = await readBundle({ refreshToken: '   ' });
  assert.equal(resolveBrokerSessionRestoreWrites(manifest, normalizedCredentials, next).rewriteCredentials, true);
});

// TEST 3: a new setup version rewrites only the manifest; a new broker id
// spelling rewrites both; copied tokens (not read from storage) are always
// written again.
test('directory configuration and exact-ID migrations rewrite only affected authority records', async () => {
  const manifest = parseActiveBrokerSessionManifest(JSON.stringify(createActiveBrokerSessionManifest(input)))!;
  const credentials = await readBundle();
  const newConfiguration = createActiveBrokerSessionManifest({ ...input, configVersion: 'cfg-2' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, newConfiguration), { rewriteCredentials: false, rewriteManifest: true });
  const newIdentity = createActiveBrokerSessionManifest({ ...input, brokerId: 'broker-a' });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, credentials, newIdentity), { rewriteCredentials: true, rewriteManifest: true });
  assert.deepEqual(resolveBrokerSessionRestoreWrites(manifest, { ...credentials }, newConfiguration), { rewriteCredentials: true, rewriteManifest: true }, 'cloned values have no secure-read canonicality proof');
});
