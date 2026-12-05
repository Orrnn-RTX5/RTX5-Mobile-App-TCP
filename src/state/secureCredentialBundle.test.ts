// ============================================================================
// FILE: src/state/secureCredentialBundle.test.ts
//
// WHAT THIS FILE DOES:
// Unit tests for `SecureCredentialBundleStore`, verifying atomic broker/account-
// bound credential storage in SecureStore, serialized replacement queueing,
// legacy key scrubbing (`LEGACY_AUTH_CREDENTIAL_KEYS`), one-time migration from
// bound legacy preference credentials, and stripping of retired pre-v3 feed-token
// fields.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the credential bundle store, storage key constants, and storage interface under test.
import {
  AUTH_CREDENTIAL_BUNDLE_KEY,
  LEGACY_AUTH_CREDENTIAL_KEYS,
  SecureCredentialBundleStore,
  type SecureCredentialStorage,
} from './secureCredentialBundle';

// In-memory mock implementation of `SecureCredentialStorage` with optional first-write delay simulation.
class MemorySecureStorage implements SecureCredentialStorage {
  // Backing map storing raw key-value strings.
  readonly values = new Map<string, string>();

  // Optional artificial delay (in ms) applied to the very first canonical bundle write.
  delayFirstBundleWriteMs = 0;

  // Counter tracking how many times `AUTH_CREDENTIAL_BUNDLE_KEY` has been written.
  private bundleWriteCount = 0;

  // Reads a key from the backing map, returning `null` when absent.
  async getItem(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  // Writes a key-value pair to the backing map, optionally delaying the first bundle write.
  async setItem(key: string, value: string): Promise<void> {
    if (key === AUTH_CREDENTIAL_BUNDLE_KEY) {
      this.bundleWriteCount += 1;
      if (this.bundleWriteCount === 1 && this.delayFirstBundleWriteMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.delayFirstBundleWriteMs));
      }
    }

    this.values.set(key, value);
  }

  // Deletes a key from the backing map.
  async removeItem(key: string): Promise<void> {
    this.values.delete(key);
  }
}

// Helper that builds a valid `SecureAuthCredentialInput` test fixture.
const credentials = (
  brokerId: string,
  accountLogin: string,
  accessToken: string,
) => ({
  brokerId,
  accountLogin,
  accessToken,
  refreshToken: `refresh-${accountLogin}`,
  expiresAt: '2030-01-01T00:00:00.000Z',
});

// Test 1: `clearLegacy()` deletes all legacy keys without altering the canonical bundle.
test('legacy-only cleanup scrubs aliases without changing canonical authority', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);

  // Write a canonical credential bundle for Broker-A / 1001.
  await store.replace(credentials('Broker-A', '1001', 'access-a'));
  const canonical = storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY);

  // Seed all legacy credential keys with obsolete values.
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach(key => storage.values.set(key, 'obsolete'));

  // Run legacy-only housekeeping.
  await store.clearLegacy();

  // Verify the canonical bundle is untouched and all legacy keys are removed.
  assert.equal(storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY), canonical);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach(key => assert.equal(storage.values.has(key), false));
});

// Test 2: `clearLegacy()` queues behind an in-flight `replace()` and never deletes the canonical bundle key.
test('deferred legacy cleanup serializes behind a replacement and cannot clear its new bundle', async () => {
  const values = new Map<string, string>();
  const removed: string[] = [];
  let finishWrite!: () => void;
  const writeGate = new Promise<void>(resolve => { finishWrite = resolve; });
  const store = new SecureCredentialBundleStore({
    getItem: async key => values.get(key) ?? null,
    setItem: async (key, value) => { await writeGate; values.set(key, value); },
    removeItem: async key => { removed.push(key); values.delete(key); },
  });

  // Start a replacement write that pauses on `writeGate`.
  const replacement = store.replace(credentials('Broker-B', '2002', 'access-b'));
  await new Promise(resolve => setImmediate(resolve));

  // Queue a legacy cleanup while the replacement is still in flight.
  const cleanup = store.clearLegacy();
  await new Promise(resolve => setImmediate(resolve));

  // Only the replacement's own legacy removals should have executed so far.
  assert.equal(removed.length, LEGACY_AUTH_CREDENTIAL_KEYS.length, 'background cleanup must wait for the active credential writer');

  // Release the replacement write and await both promises.
  finishWrite();
  await Promise.all([replacement, cleanup]);

  // Verify both legacy removal passes ran, the canonical bundle was never removed, and `access-b` is readable.
  assert.equal(removed.length, LEGACY_AUTH_CREDENTIAL_KEYS.length * 2);
  assert.equal(removed.includes(AUTH_CREDENTIAL_BUNDLE_KEY), false);
  assert.equal((await store.get())?.accessToken, 'access-b');
});

// Test 3: A failure inside `clearLegacy()` rejects to the caller but leaves the canonical bundle intact.
test('failed legacy-only cleanup does not roll back current credentials', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  await store.replace(credentials('Broker-A', '1001', 'access-a'));
  const canonical = storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY);

  // Force `removeItem` to fail on the first legacy key.
  storage.removeItem = async key => { if (key === LEGACY_AUTH_CREDENTIAL_KEYS[0]) throw new Error('legacy delete failed'); storage.values.delete(key); };
  await assert.rejects(store.clearLegacy(), /legacy delete failed/);

  // Confirm the canonical bundle was not rolled back.
  assert.equal(storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY), canonical);
});

// Test 4: `replace()` binds credentials to `(brokerId, accountLogin)` and scrubs all legacy keys.
test('credential replacement is broker/account bound and removes legacy feed-token aliases', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach((key) => storage.values.set(key, `legacy-${key}`));

  // Replace credentials with Broker-A / 1001.
  await store.replace(credentials('Broker-A', '1001', 'access-a'));
  const brokerA = await store.get({ brokerId: 'Broker-A', accountLogin: '1001' });
  assert.equal(brokerA?.accessToken, 'access-a');
  assert.equal('feedToken' in (brokerA ?? {}), false);

  // Querying with a mismatched brokerId must return `null`.
  assert.equal(await store.get({ brokerId: 'broker-b', accountLogin: '1001' }), null);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach((key) => assert.equal(storage.values.has(key), false));

  // Re-seed legacy feed token keys and replace with broker-b / 2002.
  storage.values.set('feed_token', 'stale-feed-a');
  storage.values.set('broker_feed_token', 'stale-feed-a-alias');
  await store.replace(credentials('broker-b', '2002', 'access-b'));

  const brokerB = await store.get({ brokerId: 'broker-b', accountLogin: '2002' });
  assert.equal(brokerB?.accessToken, 'access-b');
  assert.equal('feedToken' in (brokerB ?? {}), false);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach((key) => assert.equal(storage.values.has(key), false));
});

// Test 5: Concurrent `replace()` calls serialize in the mutation queue so the second call always wins.
test('serialized replacements cannot let an earlier slow write overwrite the newer session', async () => {
  const storage = new MemorySecureStorage();
  storage.delayFirstBundleWriteMs = 25;
  const store = new SecureCredentialBundleStore(storage);

  // Fire two replacements back-to-back where the first write is artificially slow.
  const first = store.replace(credentials('broker-a', '1001', 'access-a'));
  const second = store.replace(credentials('broker-b', '2002', 'access-b'));
  await Promise.all([first, second]);

  // Confirm the second replacement is the one persisted in storage.
  const current = await store.get();
  assert.equal(current?.brokerId, 'broker-b');
  assert.equal(current?.accountLogin, '2002');
  assert.equal(current?.accessToken, 'access-b');
  assert.equal('feedToken' in (current ?? {}), false);
});

// Test 6: `migrateLegacy()` migrates bound preference credentials into the v1 bundle once and deletes legacy keys.
test('legacy credentials migrate once into the versioned bundle and are erased', async () => {
  const storage = new MemorySecureStorage();
  storage.values.set('feed_broker_token', 'legacy-feed');
  storage.values.set('refresh_token', 'unbound-legacy-refresh');
  const store = new SecureCredentialBundleStore(storage);

  // Migrate bound legacy credentials for broker-a / 1001.
  const migrated = await store.migrateLegacy({
    brokerId: 'broker-a',
    accountLogin: '1001',
    credentials: {
      accessToken: 'legacy-access',
      refreshToken: 'bound-legacy-refresh',
      expiresAt: '2030-01-01T00:00:00.000Z',
    },
  });

  assert.equal(migrated?.accessToken, 'legacy-access');
  assert.equal(migrated?.refreshToken, 'bound-legacy-refresh');
  assert.equal('feedToken' in (migrated ?? {}), false);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach((key) => assert.equal(storage.values.has(key), false));

  // Calling `migrateLegacy` a second time for the same identity returns the already-migrated bundle.
  const restored = await store.migrateLegacy({
    brokerId: 'broker-a',
    accountLogin: '1001',
  });

  assert.deepEqual(restored, migrated);
});

// Test 7: `migrateLegacy()` with a different broker/account must not erase or overwrite an existing valid bundle.
test('stale preference identity cannot erase the current secure session bundle', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  await store.replace(credentials('broker-a', '1001', 'access-a'));

  // Attempt migration for a stale preference identity (`broker-b` / `2002`).
  const migrated = await store.migrateLegacy({ brokerId: 'broker-b', accountLogin: '2002' });

  // Verify migration returns `null` and leaves `broker-a` / `1001` intact.
  assert.equal(migrated, null);
  assert.equal(
    JSON.parse(storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY) ?? '{}').brokerId,
    'broker-a',
  );

  assert.equal(
    JSON.parse(storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY) ?? '{}').accountLogin,
    '1001',
  );
});

// Test 8: `migrateLegacy()` carrying stale legacy tokens for another broker must not overwrite an existing bundle.
test('stale legacy credentials cannot overwrite the current secure session bundle', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  await store.replace(credentials('achiever-financials', '200002', 'achiever-access'));

  const migrated = await store.migrateLegacy({
    brokerId: 'gta',
    accountLogin: '100001',
    credentials: {
      accessToken: 'stale-gta-access',
      refreshToken: 'stale-gta-refresh',
    },
  });

  assert.equal(migrated, null);
  const current = await store.get();
  assert.equal(current?.brokerId, 'achiever-financials');
  assert.equal(current?.accountLogin, '200002');
  assert.equal(current?.accessToken, 'achiever-access');
});

// Test 9: Unbound individual legacy keys in SecureStore are deleted rather than adopted into a bundle.
test('unbound individual legacy tokens are erased rather than rebound to a broker', async () => {
  const storage = new MemorySecureStorage();
  storage.values.set('access_token', 'unbound-access');
  storage.values.set('refresh_token', 'unbound-refresh');
  storage.values.set('feed_token', 'unbound-feed');
  const store = new SecureCredentialBundleStore(storage);

  // Call `migrateLegacy` without bound `credentials`.
  const migrated = await store.migrateLegacy({ brokerId: 'broker-b', accountLogin: '2002' });

  // Confirm no bundle was created and all unbound legacy keys were erased.
  assert.equal(migrated, null);
  assert.equal(storage.values.has(AUTH_CREDENTIAL_BUNDLE_KEY), false);
  LEGACY_AUTH_CREDENTIAL_KEYS.forEach((key) => assert.equal(storage.values.has(key), false));
});

// Test 10: Extra pre-v3 `feedToken` / `feedAuthContext` fields on an input object are stripped before writing.
test('pre-v3 feed-token fields on an input are never persisted', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  const legacyInput = {
    ...credentials('trivanta-markets', '200074', 'access-a'),
    feedToken: 'legacy-feed-secret',
    feedAuthContext: {
      mode: 'query',
      credential: 'feed_token',
      tokenQueryParam: 'token',
      brokerIdQueryParam: 'broker_id',
    },
  };

  const stored = await store.replace(legacyInput);

  // Verify only the 6 canonical v1 bundle keys exist on the returned and persisted object.
  assert.deepEqual(Object.keys(stored).sort(), [
    'accessToken',
    'accountLogin',
    'brokerId',
    'expiresAt',
    'refreshToken',
    'version',
  ]);

  assert.doesNotMatch(
    storage.values.get(AUTH_CREDENTIAL_BUNDLE_KEY) ?? '',
    /legacy-feed-secret|feedToken|feedAuthContext/,
  );
});

// Test 11: A pre-v3 stored bundle containing `feedToken` / `feedAuthContext` still parses and restores cleanly.
test('a pre-v3 bundle carrying feed-token fields still restores the session', async () => {
  const storage = new MemorySecureStorage();
  storage.values.set(AUTH_CREDENTIAL_BUNDLE_KEY, JSON.stringify({
    version: 1,
    brokerId: 'orrnn',
    accountLogin: '200074',
    accessToken: 'access-old',
    refreshToken: 'rtx5_rt_old',
    expiresAt: '2030-01-01T00:00:00.000Z',
    feedToken: 'legacy-feed-secret',
    feedAuthContext: { mode: 'disabled_unconfigured', reason: 'missing_credential' },
  }));

  const store = new SecureCredentialBundleStore(storage);

  const restored = await store.get({ brokerId: 'orrnn', accountLogin: 200074 });

  // Verify the restored bundle contains the clean v1 fields without the retired feed-token properties.
  assert.deepEqual(restored, {
    version: 1,
    brokerId: 'orrnn',
    accountLogin: '200074',
    accessToken: 'access-old',
    refreshToken: 'rtx5_rt_old',
    expiresAt: '2030-01-01T00:00:00.000Z',
  });
});

// Test 12: Legacy key removal runs concurrently with the bundle write, and if cleanup fails, rollback waits for the write to settle before erasing the bundle.
test('legacy cleanup overlaps a slow bundle write, but a cleanup failure waits before erasing it', async () => {
  const storage = new MemorySecureStorage();
  let finishWrite!: () => void;
  const pendingWrite = new Promise<void>(resolve => { finishWrite = resolve; });
  const removed: string[] = [];
  const cleanupError = new Error('legacy delete failed');
  let failCleanup = true;
  storage.setItem = async (key, value) => {
    await pendingWrite;
    storage.values.set(key, value);
  };

  storage.removeItem = async key => {
    removed.push(key);
    if (failCleanup && key === LEGACY_AUTH_CREDENTIAL_KEYS[0]) {
      failCleanup = false;
      throw cleanupError;
    }

    storage.values.delete(key);
  };

  const store = new SecureCredentialBundleStore(storage);
  let settled = false;
  const replacement = store.replace(credentials('Broker-A', '1001', 'access-a'))
    .catch(error => { settled = true; assert.equal(error, cleanupError); });
  await new Promise(resolve => setImmediate(resolve));

  // Confirm legacy key deletion started immediately while `setItem` is still waiting on `pendingWrite`.
  assert.ok(removed.includes(LEGACY_AUTH_CREDENTIAL_KEYS[0]), 'cleanup starts before the bundle write finishes');
  assert.equal(removed.includes(AUTH_CREDENTIAL_BUNDLE_KEY), false, 'rollback waits for the pending writer');
  assert.equal(settled, false);

  // Finish the bundle write and verify rollback removes the bundle key and leaves the store empty.
  finishWrite(); await replacement;
  assert.equal(storage.values.has(AUTH_CREDENTIAL_BUNDLE_KEY), false);
  assert.equal(await store.get(), null);
});

// Test 13: Clean cold-start `migrateLegacy()` when a canonical bundle already exists and no legacy accessToken is passed performs zero SecureStore deletes.
test('clean cold-start migrateLegacy skips legacy key deletes when canonical bundle already exists', async () => {
  const storage = new MemorySecureStorage();
  const store = new SecureCredentialBundleStore(storage);
  await store.replace(credentials('Broker-A', '1001', 'access-a'));

  const removed: string[] = [];
  const origRemove = storage.removeItem.bind(storage);
  storage.removeItem = async (key) => {
    removed.push(key);
    return origRemove(key);
  };

  const migrated = await store.migrateLegacy({
    brokerId: 'Broker-A',
    accountLogin: '1001',
  });

  assert.equal(migrated?.brokerId, 'Broker-A');
  assert.equal(migrated?.accountLogin, '1001');
  assert.equal(migrated?.accessToken, 'access-a');
  assert.deepEqual(removed, [], 'clean cold start must not pay 7 serialized SecureStore delete calls');
});
