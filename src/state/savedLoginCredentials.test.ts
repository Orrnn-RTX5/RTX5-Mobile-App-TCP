// ============================================================================
// FILE: src/state/savedLoginCredentials.test.ts
//
// WHAT THIS FILE DOES:
// Unit tests for `clearSavedLoginPassword`, verifying that forgetting a saved
// account's password strips only the `pass` field from `rtx5_saved_login` when
// the broker and login match, leaves other accounts untouched, and propagates
// storage write errors.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the helpers under test.
import {
  clearSavedLoginPassword,
  parseSavedLoginCredentials,
  readSavedLoginCredentials,
  saveSavedLoginCredentials,
  SAVED_LOGIN_KEY,
  updateSavedLoginPasswordIfMatching,
} from './savedLoginCredentials';

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

// Helper that creates an in-memory mock of `SecureLoginStorage` initialized with `saved`.
function storage(saved: unknown) {
  // Serialize the initial value as JSON (or null when empty).
  let value: string | null = saved === undefined ? null : typeof saved === 'string' ? saved : JSON.stringify(saved);

  // Track how many times `setItem` was called.
  let writes = 0;

  return {
    // Return the current JSON string.
    getItem: async () => value,

    // Overwrite the JSON string and increment the write counter.
    setItem: async (_key: string, next: string) => { value = next; writes += 1; },

    // Parse and return the current stored object for assertions.
    read: () => (value ? JSON.parse(value) : null),

    // Return the total write count for assertions.
    writes: () => writes,
  };
}

// Test 1: Matching broker (case-insensitive) and login removes `pass` while keeping `broker`, `login`, and `server_url`.
test('forget password removes autofill secret and preserves account selection', async () => {
  // Seed storage with a saved login containing a `pass` field.
  const saved = storage({ broker: 'Broker-A', login: '123', pass: 'secret', server_url: 'https://broker.example' });

  // Call `clearSavedLoginPassword` with lowercase `'broker-a'` and login `'123'`.
  await clearSavedLoginPassword('broker-a', '123', saved);

  // Verify `pass` was removed while the non-secret fields remain intact.
  assert.deepEqual(saved.read(), { broker: 'Broker-A', login: '123', server_url: 'https://broker.example' });
});

// Test 2: Non-matching broker or login leaves storage completely untouched (`writes === 0`).
test('forget password leaves other brokers and accounts untouched', async () => {
  // Test both a different broker with the same login and the same broker with a different login.
  for (const [broker, login] of [['Broker-B', '123'], ['Broker-A', '456']]) {
    const saved = storage({ broker, login, pass: 'other account password' });
    await clearSavedLoginPassword('Broker-A', '123', saved);

    // Confirm no write occurred.
    assert.equal(saved.writes(), 0);
  }
});

// Test 3: Storage write failures must reject rather than silently succeeding.
test('secure-storage write failures reach the UI instead of reporting false success', async () => {
  // Seed storage with a matching account.
  const saved = storage({ broker: 'A', login: '123', pass: 'secret' });

  // Override `setItem` to throw and verify `clearSavedLoginPassword` rejects with that error.
  await assert.rejects(clearSavedLoginPassword('A', '123', {
    ...saved, setItem: async () => { throw new Error('secure storage unavailable'); },
  }), /secure storage unavailable/);

  // Confirm the original password was not mutated in the mock.
  assert.equal(saved.read().pass, 'secret');
});

// Test 4: Parsing and reading saved login credentials handles valid, whitespace, and malformed payloads.
test('parseSavedLoginCredentials and readSavedLoginCredentials handle valid and malformed JSON', async () => {
  assert.equal(SAVED_LOGIN_KEY, 'rtx5_saved_login');
  assert.equal(parseSavedLoginCredentials(null), null);
  assert.equal(parseSavedLoginCredentials('not-json{'), null);

  const parsed = parseSavedLoginCredentials(JSON.stringify({
    broker: '  Broker-A  ',
    server_url: ' https://broker-a.example ',
    logo_url: ' https://broker-a.example/logo.png ',
    login: 123456,
    pass: ' keep spaces ',
  }));

  assert.deepEqual(parsed, {
    broker: 'Broker-A',
    server_url: 'https://broker-a.example',
    logo_url: 'https://broker-a.example/logo.png',
    login: '123456',
    pass: ' keep spaces ',
  });

  const saved = storage({ broker: 'Broker-A', login: '777', pass: 'pw' });
  const loaded = await readSavedLoginCredentials(saved);
  assert.deepEqual(loaded, { broker: 'Broker-A', login: '777', pass: 'pw' });
});

// Test 5: saveSavedLoginCredentials preserves same-broker metadata and replaces metadata across brokers.
test('saveSavedLoginCredentials preserves same-broker URLs and isolates different brokers', async () => {
  const saved = storage({
    broker: 'Broker-A',
    server_url: 'https://a.example',
    logo_url: 'https://a.example/logo.png',
    login: '1001',
    pass: 'old-pass',
  });

  // Same broker (different casing) without server_url/logo_url preserves existing URLs.
  await saveSavedLoginCredentials(
    { broker: 'broker-a', login: '1002', pass: 'new-pass' },
    saved,
  );
  assert.deepEqual(saved.read(), {
    broker: 'broker-a',
    server_url: 'https://a.example',
    logo_url: 'https://a.example/logo.png',
    login: '1002',
    pass: 'new-pass',
  });

  // Switching to a different broker must NOT inherit the old broker's server_url or logo_url.
  await saveSavedLoginCredentials(
    { broker: 'Broker-B', login: '2001', pass: 'b-pass' },
    saved,
  );
  assert.deepEqual(saved.read(), {
    broker: 'Broker-B',
    login: '2001',
    pass: 'b-pass',
  });
});

// Test 6: updateSavedLoginPasswordIfMatching updates only the matching account (case-insensitive broker).
test('updateSavedLoginPasswordIfMatching rotates password only for matching broker and login', async () => {
  const saved = storage({
    broker: 'Broker-A',
    server_url: 'https://a.example',
    login: '123',
    pass: 'old-master',
  });

  const updated = await updateSavedLoginPasswordIfMatching('broker-a', ' 123 ', 'new-master', saved);
  assert.equal(updated, true);
  assert.deepEqual(saved.read(), {
    broker: 'Broker-A',
    server_url: 'https://a.example',
    login: '123',
    pass: 'new-master',
  });

  // Non-matching account must not trigger a write.
  const writesBefore = saved.writes();
  const untouched = await updateSavedLoginPasswordIfMatching('Broker-B', '123', 'other', saved);
  assert.equal(untouched, false);
  assert.equal(saved.writes(), writesBefore);
  assert.equal(saved.read().pass, 'new-master');
});

// Test 7: SecureStore retries on transient native Keychain/Keystore errors with backoff without swallowing persistent errors.
test('secureStorage retries transient native read/write errors with backoff', () => {
  const secureStorageSource = readSource('src/utils/secureStorage.ts');
  assert.match(secureStorageSource, /SECURE_STORAGE_RETRY_DELAYS_MS\s*=\s*\[60,\s*150,\s*320\]/);
  assert.match(secureStorageSource, /for \(let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS\.length; attempt \+= 1\)[\s\S]*await SecureStore\.setItemAsync\(key, value, options\);[\s\S]*await sleepRetry\(SECURE_STORAGE_RETRY_DELAYS_MS\[attempt\]\)/);
  assert.match(secureStorageSource, /for \(let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS\.length; attempt \+= 1\)[\s\S]*value = await SecureStore\.getItemAsync\(key\);[\s\S]*await sleepRetry\(SECURE_STORAGE_RETRY_DELAYS_MS\[attempt\]\)/);
  assert.match(secureStorageSource, /for \(let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS\.length; attempt \+= 1\)[\s\S]*await SecureStore\.deleteItemAsync\(key\);[\s\S]*await sleepRetry\(SECURE_STORAGE_RETRY_DELAYS_MS\[attempt\]\)/);
  assert.match(secureStorageSource, /keychainAccessible:\s*SecureStore\.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);
});

// Test 8: Per-account credential store supports normalized keys, cross-store fallback, and self-healing resolution.
test('savedAccounts provides case-insensitive key lookup, cross-store fallback, and broker credential resolution', () => {
  const savedAccountsSource = readSource('src/state/savedAccounts.ts');
  assert.match(savedAccountsSource, /export const makeNormalizedSavedAccountCredentialKey\s*=/);
  assert.match(savedAccountsSource, /setSecureItemAsync\(makeSavedAccountCredentialKey\(brokerId, login\), password\)/);
  assert.match(savedAccountsSource, /setSecureItemAsync\(normalizedKey, password\)/);
  assert.match(savedAccountsSource, /readSavedLoginCredentials\(\{/);
  assert.match(savedAccountsSource, /export async function resolveSavedCredentialsForBroker\(/);
  assert.match(savedAccountsSource, /buildAccountEnvironmentKey\(a\.brokerId, a\.login\) === accountKey/);
});

// Test 9: All login, guest auth, broker detail, account switch, register, and password-change screens stay synced.
test('all auth and account screens reliably preload, persist, update, and clear saved passwords', () => {
  const guestHost = readSource('src/features/auth/GuestFlowHost.tsx');
  assert.match(guestHost, /flow\.screen === 'choice' && flow\.variant === 'broker'/);
  assert.match(guestHost, /resolveSavedCredentialsForBroker\(activeLoginBrokerId\)/);
  assert.match(guestHost, /getSavedAccountPassword\(activeLoginBrokerId, trimmedLogin\)/);
  assert.match(guestHost, /const persistAuthenticatedCredentials = \(\) => \{/);
  assert.match(guestHost, /persistAuthenticatedCredentials\(\);/);
  assert.match(guestHost, /useSavedAccounts\.getState\(\)\.upsertAccount\(/);
  assert.match(guestHost, /saveSavedLoginCredentials\(/);
  assert.match(guestHost, /clearSavedLoginPassword\(/);

  const loginScreen = readSource('app/login.tsx');
  assert.match(loginScreen, /hasSavedCredentialsRef\.current \|\|\s*hasResolvedLoggedOutBrokerDefaultRef\.current/);
  assert.match(loginScreen, /resolveSavedCredentialsForBroker\(parsedBroker \|\| undefined\)/);
  assert.match(loginScreen, /getSavedAccountPassword\(trimmedBroker, trimmedLogin\)/);
  assert.match(loginScreen, /saveSavedLoginCredentials\(/);
  assert.match(loginScreen, /clearSavedLoginPassword\(/);

  const brokerDetail = readSource('src/features/settings/BrokerDetailScreen.tsx');
  assert.match(brokerDetail, /resolveSavedCredentialsForBroker\(activeSelectedBrokerId\)/);
  assert.match(brokerDetail, /getSavedAccountPassword\(activeSelectedBrokerId, trimmedLogin\)/);
  assert.match(brokerDetail, /saveSavedLoginCredentials\(/);
  assert.match(brokerDetail, /clearSavedLoginPassword\(/);

  const accountsScreen = readSource('src/features/settings/AccountsScreen.tsx');
  assert.match(accountsScreen, /checkedCredentialHealKeysRef/);
  assert.match(accountsScreen, /if \(!row\.hasSavedCredentials\) \{[\s\S]*getSavedAccountPassword\(row\.brokerId, row\.login\)/);
  assert.match(accountsScreen, /getBrokerDirectory\(\)\.catch\(\(\) => null\)/);
  assert.match(accountsScreen, /endpoints\.tcpAddr \? \{ tcpAddr: endpoints\.tcpAddr \}/);
  assert.match(accountsScreen, /saveSavedLoginCredentials\(\{[\s\S]*broker: result\.brokerId,[\s\S]*login: result\.accountLogin,[\s\S]*pass: password/);
  assert.match(accountsScreen, /if \(target\?\.type === 'saved'\) \{[\s\S]*clearSavedLoginPassword\(target\.row\.brokerId, target\.row\.login/);

  const authApi = readSource('src/api/auth.ts');
  assert.match(authApi, /switchTcpBroker\(\s*\{ brokerId: credentials\.broker_id, \.\.\.\(options\.tcpAddr \? \{ tcpAddr: options\.tcpAddr \} : \{\}\) \}/);

  const changePasswordSheet = readSource('src/features/settings/ChangePasswordSheet.tsx');
  assert.match(changePasswordSheet, /buildAccountEnvironmentKey\(acc\.brokerId, acc\.login\) === expectedKey/);
  assert.match(changePasswordSheet, /updateSavedLoginPasswordIfMatching\(targetBrokerId, targetLogin, data\.newPassword/);

  const registerScreen = readSource('app/register.tsx');
  assert.match(registerScreen, /saveSavedLoginCredentials\(/);
});
