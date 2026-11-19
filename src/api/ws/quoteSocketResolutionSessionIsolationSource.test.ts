/**
 * ============================================================================
 * TEST FILE: quoteSocketResolutionSessionIsolationSource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   Before the live price socket of a logged-in user can open, the service
 *   must first ask the broker for the socket address. That question takes
 *   time. If the user logs out or switches account while it waits, the late
 *   answer must NOT change the new session. The service guards this with a
 *   counter ("generation"): every new question and every disconnect raises
 *   it, and a late answer with an old number is thrown away.
 *
 *   This test does not run the service. It reads the service source code as
 *   plain text and checks that the guard lines are still there.
 *
 * HOW TO READ A TEST
 *   - "assert.match(text, /pattern/)" means: the text must contain the pattern
 *   - "assert.ok(x)" means: x must be true
 *   - in a pattern, [\s\S]*? means "any text in between, as short as possible"
 */

// Node's built-in tools: "assert" checks values, "readFileSync" reads a file,
// "resolve" builds a full file path, "test" registers one test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// The full source code of the live price socket service, as one text.
const source = readFileSync(
  resolve(process.cwd(), 'src/api/ws/quotesSocket/QuotesWebSocketService.ts'),
  'utf8',
);

// RULE: a late answer to the "which socket address?" question can never
// change a broker session that started after the question was asked.
test('late quote-socket URL resolution cannot mutate a later broker session', () => {
  // The service keeps a counter that starts at zero.
  assert.match(source, /private socketResolutionGeneration = 0/);

  // Each new question raises the counter and keeps its own number.
  assert.match(source, /const resolutionGeneration = \+\+this\.socketResolutionGeneration/);

  // At least two places after a wait drop out when the number is old.
  assert.ok(
    (source.match(/if \(resolutionGeneration !== this\.socketResolutionGeneration\) return;/g) ?? []).length >= 2,
  );

  // On a failed question, the reason for the block is saved only when the
  // session that asked is still the current one.
  assert.match(
    source,
    /catch \(error\) \{[\s\S]*?if \(isActiveBrokerSessionOwnerStampCurrent\(owner\)\) \{[\s\S]*?this\.pendingBrokerMarketBlockReason/,
  );

  // A disconnect raises the counter (so open questions become old), stops
  // the "question running" flag and clears the saved block reason.
  assert.match(
    source,
    /public disconnect\(\): void \{[\s\S]*?this\.socketResolutionGeneration \+= 1;[\s\S]*?this\.isResolvingSocketUrl = false;[\s\S]*?this\.pendingBrokerMarketBlockReason = null;/,
  );
});
