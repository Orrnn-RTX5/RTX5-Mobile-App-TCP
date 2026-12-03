// ============================================================================
// FILE: src/utils/credentialStorageSecurity.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Static source-code contract test that verifies credential storage security:
//   1. No static `EXPO_PUBLIC_*FEED*TOKEN` exists in `.env`, `app.config.js`,
//      or OTA environment checks (backend contract v3).
//   2. `src/utils/secureStorage.ts` never falls back to plaintext `AsyncStorage`
//      on web and throws when attempting to write credentials on web.
//   3. `brokerSessionStorage.ts` persists credentials as an atomic, broker-bound
//      versioned bundle via `secureCredentialBundleStore`.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper to read a repository source file as UTF-8 text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify `.env.example` (and local `.env` if present) and `scripts/ota/check-eas-env.js` do not contain legacy static feed broker tokens.
test('no feed credential is tracked in env or read by the OTA env check (contract v3)', () => {
  const envExampleSource = readSource('.env.example');
  const otaCheckSource = readSource('scripts/ota/check-eas-env.js');

  assert.doesNotMatch(envExampleSource, /^EXPO_PUBLIC_[A-Z_]*FEED_(?:BROKER_)?(?:TOKEN|ID)=/m);
  if (existsSync(resolve(process.cwd(), '.env'))) {
    const envSource = readSource('.env');
    assert.doesNotMatch(envSource, /^EXPO_PUBLIC_[A-Z_]*FEED_(?:BROKER_)?(?:TOKEN|ID)=/m);
  }
  assert.doesNotMatch(otaCheckSource, /EXPO_PUBLIC_FEED_BROKER_TOKEN/);
});

// Verify `src/api/feedAuth.ts` remains deleted and `app.config.js` exposes no `EXPO_PUBLIC_*FEED_TOKEN`.
test('no broker (Achiever included) can select a static EXPO_PUBLIC feed credential', () => {
  // The env-token resolver module was deleted with backend contract v3.
  assert.equal(existsSync(resolve(process.cwd(), 'src/api/feedAuth.ts')), false);
  assert.doesNotMatch(readSource('app.config.js'), /EXPO_PUBLIC_[A-Z_]*FEED_TOKEN/);
});

// Verify `secureStorage.ts` never imports `AsyncStorage` and throws on web writes.
test('secure storage refuses a plaintext AsyncStorage fallback on web', () => {
  const source = readSource('src/utils/secureStorage.ts');

  assert.doesNotMatch(source, /@react-native-async-storage\/async-storage/);
  assert.match(source, /Platform\.OS === 'web'/);
  assert.match(source, /throw new Error\('Secure credential storage is unavailable on web\.'\)/);
});

// Verify `brokerSessionStorage.ts` uses `secureCredentialBundleStore.replace` / `.clear` instead of loose token keys.
test('broker auth persistence uses the bound versioned bundle, not individual token writes', () => {
  const source = readSource('src/state/brokerSessionStorage.ts');
  const bundleSource = readSource('src/state/secureCredentialBundle.ts');

  assert.match(source, /secureCredentialBundleStore\.replace\(input\)/);
  assert.match(bundleSource, /const bundle = createBundle\(input\)/);
  assert.match(bundleSource, /const brokerId = normalizeBrokerId\(input\.brokerId\)/);
  assert.match(bundleSource, /const accountLogin = cleanString\(input\.accountLogin\)/);
  assert.doesNotMatch(bundleSource, /feedAuthContext:/);
  assert.match(source, /secureCredentialBundleStore\.clear\(\)/);
  assert.doesNotMatch(source, /setSecureItemAsync\(ACCESS_TOKEN_KEY/);
  assert.doesNotMatch(source, /setSecureItemAsync\(FEED_BROKER_TOKEN_KEY/);
});
