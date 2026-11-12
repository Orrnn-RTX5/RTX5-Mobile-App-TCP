// =============================================================================
// TEST FILE for: sentry.ts
//
// HOW IT WORKS
// This test does not run the code. It opens sentry.ts as plain text and checks
// that certain exact lines are still written there. It protects against someone
// switching Sentry back on by accident.
//
// RUN IT: node ./scripts/run-tsx-cli.js --test src/services/sentrySource.test.ts
// =============================================================================

// Test tools:
//   assert       = checks a condition and fails the test when it is not true
//   readFileSync = reads a file from disk
//   resolve      = builds a full file path
//   test         = defines one test case
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read the whole sentry.ts file as one piece of text.
const sentrySource = readFileSync(resolve(process.cwd(), 'src/services/sentry.ts'), 'utf8');

// The only test: Sentry must stay off, with harmless do-nothing helpers.
test('Sentry is disabled in Binary TCP builds with safe no-op wrappers', () => {
  // The on/off flag must be set to false.
  assert.match(sentrySource, /export const isSentryEnabled = false;/);
  // The wrapper must return the screen it was given, unchanged.
  assert.match(sentrySource, /export const wrapWithSentry = <P extends object>\(Component: ComponentType<P>\): ComponentType<P> =>\s*Component;/);
  // The crash-report function must still exist with the same inputs.
  assert.match(sentrySource, /export const captureErrorBoundaryException = \(_error: Error, _errorInfo: ErrorInfo\) => \{/);
  // The explaining comment inside the empty function must still be there.
  assert.match(sentrySource, /Sentry disabled in Binary TCP builds/);
});
