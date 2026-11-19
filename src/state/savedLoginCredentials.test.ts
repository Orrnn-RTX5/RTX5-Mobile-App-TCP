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

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the helper under test.
import { clearSavedLoginPassword } from './savedLoginCredentials';

// Helper that creates an in-memory mock of `SecureLoginStorage` initialized with `saved`.
function storage(saved: unknown) {
  // Serialize the initial value as JSON.
  let value = JSON.stringify(saved);

  // Track how many times `setItem` was called.
  let writes = 0;

  return {
    // Return the current JSON string.
    getItem: async () => value,

    // Overwrite the JSON string and increment the write counter.
    setItem: async (_key: string, next: string) => { value = next; writes += 1; },

    // Parse and return the current stored object for assertions.
    read: () => JSON.parse(value),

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
