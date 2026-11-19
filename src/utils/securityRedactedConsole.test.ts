/**
 * ============================================================================
 * FILE: src/utils/securityRedactedConsole.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests `installSecurityRedactedConsole` from `securityRedactedConsole.ts`
 * to verify that:
 *   1. Installing the console wrapper multiple times on the same target is
 *      idempotent (only wraps once).
 *   2. Calls to `console.error` and `console.warn` are routed through the
 *      underlying `log` method with `[console.error]` / `[console.warn]` tags
 *      so they don't trigger Expo's blocking LogBox UI overlay.
 *   3. All sensitive tokens/credentials in strings and objects are replaced
 *      with `'[redacted]'`.
 *
 * UI NOTE:
 * This is a Node unit test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the security-redacted console installer under test.
import { installSecurityRedactedConsole } from './securityRedactedConsole';

// Verify redaction, LogBox overlay avoidance, and idempotent installation.
test('global console defense redacts every method, avoids Expo overlays, and installs once', () => {
  // Record all calls made to each underlying console method.
  const calls: Record<string, unknown[][]> = {
    debug: [], error: [], info: [], log: [], warn: [],
  };

  const target = {
    debug: (...args: unknown[]) => calls.debug.push(args),
    error: (...args: unknown[]) => calls.error.push(args),
    info: (...args: unknown[]) => calls.info.push(args),
    log: (...args: unknown[]) => calls.log.push(args),
    warn: (...args: unknown[]) => calls.warn.push(args),
  };

  // Call `installSecurityRedactedConsole` twice to verify the WeakSet guard prevents double-wrapping.
  installSecurityRedactedConsole(target);
  installSecurityRedactedConsole(target);

  // Emit a simulated error and warning containing Bearer and refresh tokens.
  target.error('Authorization: Bearer secret-access', { token: 'secret-feed' });
  target.warn('refresh token=secret-refresh');

  // Verify raw `.error` and `.warn` were not called directly, and both were routed to `.log`.
  assert.equal(calls.error.length, 0);
  assert.equal(calls.warn.length, 0);
  assert.equal(calls.log.length, 2);
  assert.equal(calls.log[0]?.[0], '[console.error]');
  assert.equal(calls.log[1]?.[0], '[console.warn]');

  // Verify no secret strings survived in the logged output.
  const serialized = JSON.stringify(calls.log);
  assert.doesNotMatch(serialized, /secret-access|secret-feed/);
  assert.doesNotMatch(serialized, /secret-refresh/);
  assert.match(serialized, /\[redacted\]/);
});
