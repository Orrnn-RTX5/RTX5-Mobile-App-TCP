// =============================================================================
// FILE: src/services/sentrySource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract test for `src/services/sentry.ts`. Reads the file as plain
//   text and verifies that Sentry remains disabled (`isSentryEnabled = false`)
//   with safe no-op `wrapWithSentry` and `captureErrorBoundaryException`
//   exports in Binary TCP builds.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/sentrySource.test.ts
// =============================================================================

// Import strict assertion helpers, filesystem reader, path resolver, and Node's test runner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/services/sentry.ts` as UTF-8 text.
const sentrySource = readFileSync(resolve(process.cwd(), 'src/services/sentry.ts'), 'utf8');

// TEST 1: Verifies that `isSentryEnabled` is `false` and both wrapper/capture helpers are safe no-ops.
test('Sentry is disabled in Binary TCP builds with safe no-op wrappers', () => {
  // Verify `isSentryEnabled` is exported as `false`.
  assert.match(sentrySource, /export const isSentryEnabled = false;/);

  // Verify `wrapWithSentry` returns `Component` unchanged.
  assert.match(sentrySource, /export const wrapWithSentry = <P extends object>\(Component: ComponentType<P>\): ComponentType<P> =>\s*Component;/);

  // Verify `captureErrorBoundaryException` signature is preserved.
  assert.match(sentrySource, /export const captureErrorBoundaryException = \(_error: Error, _errorInfo: ErrorInfo\) => \{/);

  // Verify the explanatory comment inside `captureErrorBoundaryException` is present.
  assert.match(sentrySource, /Sentry disabled in Binary TCP builds/);
});
