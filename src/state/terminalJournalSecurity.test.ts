// ============================================================================
// FILE: src/state/terminalJournalSecurity.test.ts
//
// WHAT THIS FILE DOES:
// Unit test verifying that `sanitizeTerminalJournalMessage` redacts Bearer
// tokens, Authorization headers, and URL query parameter values before journal
// entries are persisted to AsyncStorage.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Import the journal message sanitizer under test.
import { sanitizeTerminalJournalMessage } from './terminalJournalSecurity';

// Test: Bearer tokens and WebSocket URL query parameters (`jwt`, `broker_id`) are replaced with `[redacted]`.
test('persistent terminal journal strips payload secrets and arbitrary URL query values', () => {
  // Pass a multi-line message containing a Bearer token and a WebSocket URL with query secrets.
  const sanitized = sanitizeTerminalJournalMessage(
    'login failed Authorization: Bearer access-secret\n' +
    'wss://services.example/ws/feed?jwt=feed-secret&broker_id=broker-a',
  );

  // Confirm none of the raw secret values appear in the sanitized output.
  assert.doesNotMatch(sanitized, /access-secret|feed-secret|broker-a/);

  // Confirm the Authorization header and query parameter values were replaced with `[redacted]`.
  assert.match(sanitized, /Authorization: \[redacted\]/);
  assert.match(sanitized, /jwt=\[redacted\]/);
});
