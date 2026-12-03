import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  AUTH_CREDENTIAL_BUNDLE_KEY,
  SecureCredentialBundleStore,
  type SecureCredentialStorage,
} from '../state/secureCredentialBundle';
import { resolveRefreshIdentityMismatch } from '../api/brokerApi';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('OTA reload quiesces sockets, flushes in-flight auth refreshes, and persists preferences before Updates.reloadAsync', () => {
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const quiesceSource = readSource('src/utils/otaSessionQuiesce.ts');
  const errorBoundarySource = readSource('src/ui/components/ErrorBoundary.tsx');

  // Both normal OTA install and ErrorBoundary recovery OTA call prepareForOtaReload before reloadAsync
  assert.match(otaSource, /await prepareForOtaReload\(\);\s*await reloadRef\.current!\(\);/);
  assert.match(errorBoundarySource, /prepareForOtaReload\(\)[\s\S]*await Updates\.reloadAsync\(\)/);

  // Quiesce drains in-flight refreshes, coordinator mutations, saved-password writes, and preferences with bounded timeout
  assert.match(quiesceSource, /waitForPendingRefreshes\(\)/);
  assert.match(quiesceSource, /waitForBrokerSessionCoordinatorIdle\(\)/);
  assert.match(quiesceSource, /waitForSavedAccountCredentialWrites\(\)/);
  assert.match(quiesceSource, /flushUserPreferencesPersistence\(\)/);
  assert.match(quiesceSource, /Promise\.race\(/);
});

test('restoreBrokerSession awaits switchTcpBroker, retries with forceRefresh, migrates endpoints, and never wipes SecureStore on offline/transient errors', () => {
  const coordinatorSource = readSource('src/services/brokerSessionCoordinator.ts');
  const restoreStart = coordinatorSource.indexOf('export const restoreBrokerSession =');
  const restoreEnd = coordinatorSource.indexOf('export const logoutBrokerSession =', restoreStart);
  assert.ok(restoreStart >= 0 && restoreEnd > restoreStart);
  const restoreBody = coordinatorSource.slice(restoreStart, restoreEnd);

  // Must await TCP bridge switch BEFORE activating session so post-OTA requests never hit wrong broker
  assert.match(restoreBody, /await switchTcpBroker\(matched\.row\)/);
  assert.doesNotMatch(restoreBody, /void switchTcpBroker\(/);
  assert.ok(
    restoreBody.indexOf('await switchTcpBroker(matched.row)') <
      restoreBody.indexOf('activateBrokerSession('),
    'switchTcpBroker must settle before session activation',
  );

  // Retries with forceRefresh to bypass stale startup warmup cache
  assert.match(restoreBody, /forceRefresh:\s*attempt > 0/);

  // Transient SecureStore read failures preserve stored credentials instead of erasing them
  assert.match(
    restoreBody,
    /failClosed\('Stored broker session manifest could not be read securely\.',\s*\{\s*preserveSecureStorage:\s*true\s*\}\)/,
  );
  assert.match(
    restoreBody,
    /failClosed\('Stored broker credentials could not be read securely\.',\s*\{\s*preserveSecureStorage:\s*true\s*\}\)/,
  );

  // Offline / unreachable directory during OTA reload keeps user logged in on their already-validated manifest
  assert.doesNotMatch(
    restoreBody,
    /failClosed\('Broker directory could not revalidate the stored session\.'\)/,
  );
});

test('case-insensitive brokerId matching prevents post-OTA refresh and SecureStore identity mismatches', async () => {
  assert.equal(
    resolveRefreshIdentityMismatch(
      { brokerId: 'YO4X', accountLogin: '200074' },
      { brokerId: 'yo4x', accountLogin: '200074' },
    ),
    null,
  );
  assert.equal(
    resolveRefreshIdentityMismatch(
      { brokerId: 'other-broker', accountLogin: '200074' },
      { brokerId: 'yo4x', accountLogin: '200074' },
    ),
    'broker_identity_mismatch',
  );

  const values = new Map<string, string>();
  const storage: SecureCredentialStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
  const store = new SecureCredentialBundleStore(storage);
  await store.replace({
    brokerId: 'YO4X',
    accountLogin: '200074',
    accessToken: 'token-1',
    refreshToken: 'refresh-1',
    expiresAt: '2030-01-01T00:00:00.000Z',
  });
  assert.ok(values.has(AUTH_CREDENTIAL_BUNDLE_KEY));
  const fetched = await store.get({ brokerId: 'yo4x', accountLogin: '200074' });
  assert.equal(fetched?.accessToken, 'token-1');
});

test('SecureStore retries transient native contention and throws on native errors during manifest/credential restore', () => {
  const secureStorageSource = readSource('src/utils/secureStorage.ts');
  const manifestStorageSource = readSource('src/state/activeBrokerSessionStorage.ts');
  const bundleStorageSource = readSource('src/state/brokerSessionStorage.ts');

  assert.match(secureStorageSource, /SECURE_STORAGE_RETRY_DELAYS_MS = \[60, 150, 320\]/);
  assert.match(manifestStorageSource, /getSecureItemAsync\(\s*ACTIVE_BROKER_SESSION_MANIFEST_KEY,\s*Platform\.OS !== 'web'/);
  assert.match(bundleStorageSource, /getItem:\s*\(key\) => getSecureItemAsync\(key,\s*Platform\.OS !== 'web'\)/);
});

test('brokerApi wires silent saved-credential re-auth fallback before invalidating an expired session', () => {
  const brokerApiSource = readSource('src/api/brokerApi.ts');
  const silentReauthSource = readSource('src/services/silentSessionReauth.ts');

  assert.match(brokerApiSource, /trySilentSavedReauth/);
  assert.match(brokerApiSource, /attemptSilentSavedCredentialReauth/);
  assert.match(silentReauthSource, /if \(Platform\.OS === 'web'\)\s*\{\s*return null;\s*\}/);
  assert.match(silentReauthSource, /requires_2fa === true/);
});
