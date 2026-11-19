// ============================================================================
// FILE: src/state/userPreferences/authPersistence.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `src/state/userPreferences/authPersistence.ts`.
//   Verifies that:
//     1. `sanitizePreferenceAuthStorageValue` extracts legacy credentials and
//        the non-sensitive account identity (`id`, `name`, `server`) while
//        completely stripping `accessToken`, `refreshToken`, `feed_broker_token`,
//        and `credentials` from the persisted storage envelope.
//     2. `injectRuntimeCredentials` attaches `SecureStore` credentials to a
//        new runtime copy without mutating the sanitized storage envelope.
//     3. `failClosedPersistedAuthState` clears `isLoggedIn`, `accountDetails`,
//        `accountType`, `accountEnvironmentSource`, `accountEnvironmentKey`,
//        and `isDemoAccount` when secure credential restoration fails.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import the three auth-persistence helpers under test.
import {
  failClosedPersistedAuthState,
  injectRuntimeCredentials,
  sanitizePreferenceAuthStorageValue,
} from './authPersistence';

// Sample legacy persisted Zustand envelope containing plain-text auth tokens and a feed token.
const legacyStorageValue = {
  state: {
    // User was previously marked logged in.
    isLoggedIn: true,

    // Broker identifier persisted in preferences.
    brokerId: 'broker-a',

    // Saved theme mode.
    themeMode: 'dark',

    // Legacy top-level feed token that must be redacted from disk storage.
    feed_broker_token: 'legacy-feed',

    // Persisted account record containing both public identity and sensitive `credentials`.
    accountDetails: {
      id: '1001',
      name: 'Trader',
      server: 'Broker A',
      credentials: {
        accessToken: 'legacy-access',
        refreshToken: 'legacy-refresh',
        expiresAt: '2030-01-01T00:00:00.000Z',
      },
    },
  },

  // Persisted storage schema version.
  version: 21,
};

// Test 1: Verifies that `sanitizePreferenceAuthStorageValue` extracts legacy tokens for migration
// while removing all secret fields from `sanitizedStorageValue`.
test('preference sanitizer extracts legacy credentials but persists identity only', () => {
  // Run the sanitizer on the legacy storage envelope.
  const result = sanitizePreferenceAuthStorageValue(legacyStorageValue);

  // Serialize the sanitized envelope to inspect what would be written to AsyncStorage.
  const serialized = JSON.stringify(result.sanitizedStorageValue);

  // Non-sensitive identity fields (`id`, `name`, `server`) are preserved in `accountIdentity`.
  assert.deepEqual(result.accountIdentity, {
    id: '1001',
    name: 'Trader',
    server: 'Broker A',
  });

  // Legacy tokens are extracted into `legacyCredentials` so the caller can migrate them to SecureStore.
  assert.deepEqual(result.legacyCredentials, {
    accessToken: 'legacy-access',
    refreshToken: 'legacy-refresh',
    expiresAt: '2030-01-01T00:00:00.000Z',
  });

  // Flag confirms that secret fields were detected and stripped from the raw input.
  assert.equal(result.containedAuthSecrets, true);

  // None of the secret values or the `credentials` key may appear in the serialized output.
  assert.doesNotMatch(serialized, /legacy-access|legacy-refresh|legacy-feed|credentials/);

  // `state.accountDetails` in the sanitized envelope contains only the non-sensitive identity.
  assert.deepEqual(
    (result.sanitizedStorageValue.state as Record<string, unknown>).accountDetails,
    result.accountIdentity,
  );
});

// Test 2: Verifies that `injectRuntimeCredentials` populates runtime-only credentials without
// mutating the disk-bound object, and `failClosedPersistedAuthState` clears auth + environment state.
test('secure credentials are injected into runtime only and fail-closed state drops identity', () => {
  // First sanitize the legacy storage envelope.
  const sanitized = sanitizePreferenceAuthStorageValue(legacyStorageValue);

  // Inject a hardware-backed credential bundle into a runtime copy for Zustand hydration.
  const runtime = injectRuntimeCredentials(
    sanitized.sanitizedStorageValue,
    {
      version: 1,
      brokerId: 'broker-a',
      accountLogin: '1001',
      accessToken: 'secure-access',
      refreshToken: 'secure-refresh',
      expiresAt: '2031-01-01T00:00:00.000Z',
    },
    sanitized.accountIdentity!,
  );

  // Runtime state contains the injected `secure-access` token for in-memory API/WS use.
  assert.match(JSON.stringify(runtime), /secure-access/);

  // The sanitized storage envelope remains completely free of `secure-access` or `credentials`.
  assert.doesNotMatch(JSON.stringify(sanitized.sanitizedStorageValue), /secure-access|credentials/);

  // Simulate a failed credential restore by running `failClosedPersistedAuthState`.
  const failed = failClosedPersistedAuthState(sanitized.sanitizedStorageValue);
  const failedState = failed.state as Record<string, unknown>;

  // Auth state and all account environment classifications are reset to logged-out defaults.
  assert.equal(failedState.isLoggedIn, false);
  assert.equal(failedState.accountDetails, null);
  assert.equal(failedState.accountType, 'unknown');
  assert.equal(failedState.accountEnvironmentSource, 'unknown');
  assert.equal(failedState.accountEnvironmentKey, '');
  assert.equal(failedState.isDemoAccount, false);
});
