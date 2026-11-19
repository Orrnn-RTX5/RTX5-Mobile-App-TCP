/**
 * ============================================================================
 * TEST FILE: quoteSocketDiagnostics.test.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   Before the live price socket writes its address into a log, the helper
 *   under test must cut off every secret part. Only the scheme (wss), the
 *   host and the path may stay. A token or a broker id after the question
 *   mark, and the part after the hash sign, must be gone.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.doesNotMatch(text, pattern)" means: the pattern must NOT be
 *     found anywhere in the text
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The helper under test: it makes a socket address safe to log.
import { redactMarketSocketUrl } from './quoteSocketDiagnostics';

// RULE: only the scheme, the host and the path are kept; secrets are removed.
test('quote socket diagnostics retain only scheme, host, and path', () => {
  // A made-up address with a fake token, a broker id and a hash part.
  const sanitized = redactMarketSocketUrl(
    'wss://service.example/ws/feed?token=synthetic-secret&broker_id=broker-a#fragment',
  );

  // Everything after the path is cut off.
  assert.equal(sanitized, 'wss://service.example/ws/feed');

  // Double check: none of the secret words is left anywhere.
  assert.doesNotMatch(sanitized, /token|broker_id|synthetic-secret|fragment/);
});
