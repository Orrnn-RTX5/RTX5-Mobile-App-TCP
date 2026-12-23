// ============================================================================
// FILE: src/utils/errorBoundaryReliability.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit and source-contract tests verifying crash recovery and startup
//   reliability:
//   1. `app/_layout.tsx` wraps `<InnerLayout />` in `<ErrorBoundary>` while
//      keeping `<OtaUpdateModal>` outside so OTA recovery survives a crash.
//   2. `ErrorBoundary.tsx` supports both subtree remount (`resetKey + 1`) and
//      fetching/applying the latest OTA update.
//   3. Persisted auth and secondary Zustand stores fail closed or normalize
//      corrupted storage shapes on startup.
//   4. `serializeStartupError` handles circular/throwing non-Error objects
//      without throwing and redacts sensitive tokens from messages and stacks.
//   Note: This is a pure Node test file and does not directly render UI.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { serializeStartupError } from './errorSerialization';

// Helper to read a repository source file as UTF-8 text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Verify `app/_layout.tsx` wraps `InnerLayout` inside `ErrorBoundary` and places `OtaUpdateModal` outside `ErrorBoundary`.
test('root layout is protected by the app error boundary', () => {
  const source = readSource('app/_layout.tsx');

  assert.match(source, /import \{ ErrorBoundary \} from '\.\.\/src\/ui\/components\/ErrorBoundary'/);
  assert.match(source, /const NO_HEADER_SCREEN_OPTIONS = \{ headerShown: false \} as const/);
  assert.match(source, /<Stack\.Screen name='index' options=\{NO_HEADER_SCREEN_OPTIONS\} \/>/);
  assert.match(source, /<ErrorBoundary>[\s\S]*<InnerLayout \/>[\s\S]*<\/ErrorBoundary>/);

  // OTA install modal must survive a trading-tree crash (was nested inside ErrorBoundary)
  // and stays isolated in memoized OtaUpdateHost so OTA progress ticks never re-render RootLayout.
  assert.match(
    source,
    /<\/ErrorBoundary>\s*<OtaUpdateHost \/>/,
  );
  assert.match(
    source,
    /const OtaUpdateHost = memo\(function OtaUpdateHost\(\) \{[\s\S]*const otaUpdatePrompt = useOtaUpdateOnLaunch\(\);[\s\S]*return <OtaUpdateModal \{\.\.\.otaUpdatePrompt\} \/>;[\s\S]*\}\);/,
  );

  assert.match(source, /OtaUpdateModal MUST sit outside ErrorBoundary/);
});

// Verify `ErrorBoundary.tsx` logs caught errors, increments `resetKey` to remount, uses anti-brick
// zero-delay stock `Pressable` buttons, and wraps OTA recovery reloads in `reloadWithTimeout`.
test('error boundary reload remounts the crashed subtree and recovers OTA through anti-brick Pressable buttons', () => {
  const source = readSource('src/ui/components/ErrorBoundary.tsx');

  assert.match(source, /import \{[^}]*\bPressable\b[^}]*\} from 'react-native'/);
  assert.doesNotMatch(source, /FastPressable/);
  assert.match(source, /resetKey: number/);
  assert.match(source, /resetKey: 0/);
  assert.match(source, /getDerivedStateFromError\(error: Error\): Partial<State>/);
  assert.match(source, /logStartupError\('error-boundary\.caught'/);
  assert.match(source, /this\.setState\(\(state\) => \(\{[\s\S]*resetKey: state\.resetKey \+ 1/);
  assert.match(source, /<React\.Fragment key=\{this\.state\.resetKey\}>/);

  // Both recovery CTAs use stock RN Pressable hardened for zero-delay immediate tap response.
  assert.match(
    source,
    /<Pressable[\s\S]*?onPress=\{this\.handleInstallUpdate\}[\s\S]*?hitSlop=\{16\}[\s\S]*?pressRetentionOffset=\{ERROR_BOUNDARY_PRESS_RETENTION_OFFSET\}[\s\S]*?accessibilityRole="button"[\s\S]*?unstable_pressDelay=\{0\}/,
  );
  assert.match(
    source,
    /<Pressable[\s\S]*?onPress=\{this\.handleRestart\}[\s\S]*?hitSlop=\{16\}[\s\S]*?pressRetentionOffset=\{ERROR_BOUNDARY_PRESS_RETENTION_OFFSET\}[\s\S]*?accessibilityRole="button"[\s\S]*?unstable_pressDelay=\{0\}/,
  );

  // Recovery path for users stuck on a crashed OTA build (e.g. 1.1.28) uses bounded timeout protection.
  assert.match(source, /const OTA_RELOAD_TIMEOUT_MS = 9_000;/);
  assert.match(
    source,
    /private reloadWithTimeout = async \(\) => \{[\s\S]*?prepareForOtaReload\([\s\S]*?waitForForegroundBeforeOtaReload\(\);[\s\S]*?Promise\.race\(\[\s*runSharedOtaReload\(\(\) => Updates\.reloadAsync\(\)\),[\s\S]*?OTA_RELOAD_TIMEOUT_MS/,
  );
  assert.match(source, /await this\.reloadWithTimeout\(\)/);
  assert.match(source, /Install latest update/);
  assert.match(source, /Updates\.fetchUpdateAsync/);
  assert.match(source, /Updates\.reloadAsync/);
  assert.match(source, /Updates\.latestContext\.isUpdatePending/);
  assert.doesNotMatch(source, /Updates\.isUpdatePending/);
});

// Verify `userPreferences/store.ts` sanitizes persisted auth state and fails closed if secure credentials are missing.
test('persisted auth restore requires a broker-bound secure credential bundle', () => {
  const source = readSource('src/state/userPreferences/store.ts');

  assert.match(source, /sanitizePreferenceAuthStorageValue\(parsed\)/);
  assert.match(source, /migrateLegacyAuthSessionCredentials\(\{/);
  assert.match(source, /failClosedPersistedAuthState\(persistedStorageValue\)/);
  assert.match(source, /Boolean\(accountDetails\?\.credentials\?\.accessToken\)/);
});

// Verify `secureStorage.ts` configures iOS keychain accessibility and returns `null` when native reads fail.
test('secure storage reads fail closed during startup restore', () => {
  const source = readSource('src/utils/secureStorage.ts');

  assert.match(source, /keychainAccessible: SecureStore\.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);
  assert.match(source, /Platform\.OS === 'ios' \? IOS_SECURE_STORE_WRITE_OPTIONS : undefined/);
  assert.match(source, /try \{[\s\S]*SecureStore\.getItemAsync\(key\)/);

  // Native read failures are genuine errors; web has no secure store by design.
  assert.match(
    source,
    /if \(Platform\.OS !== 'web'\) \{\s*console\.error\('\[SecureStorage\] Failed to read secure item'/,
  );

  assert.doesNotMatch(source, /console\.warn\(/);
  assert.match(source, /return null;/);
  assert.doesNotMatch(source, /import AsyncStorage|from '@react-native-async-storage\/async-storage'/);
  assert.match(source, /Secure credential storage is unavailable on web/);
});

// Verify `savedAccounts.ts` and `tradeNotifications.ts` normalize persisted storage payloads before hydrating Zustand state.
test('secondary persisted stores normalize valid-but-invalid shapes before hydration', () => {
  const savedAccountsSource = readSource('src/state/savedAccounts.ts');
  const tradeNotificationsSource = readSource('src/state/tradeNotifications.ts');

  assert.match(savedAccountsSource, /normalizeSavedAccountsPersistedState/);
  assert.match(savedAccountsSource, /accounts: Array\.isArray\(accounts\)/);
  assert.match(savedAccountsSource, /filter\(\(account\): account is SavedAccount => account !== null\)/);
  assert.match(savedAccountsSource, /merge: \(persistedState, currentState\) => \(\{/);
  assert.match(savedAccountsSource, /hasHydrated: true/);

  assert.match(tradeNotificationsSource, /normalizeTradeNotificationsPersistedState/);
  assert.match(tradeNotificationsSource, /normalizeEnabledKeys\(asRecord\(state\)\.enabledKeys\)/);
  assert.match(tradeNotificationsSource, /partialize: \(state\) => \(\{ enabledKeys: state\.enabledKeys \}\)/);
  assert.match(tradeNotificationsSource, /merge: \(persistedState, currentState\) => \(\{/);
});

// Verify `serializeStartupError` safely returns `[Unserializable value]` when given a circular object whose `toString()` throws.
test('startup diagnostics stringify non-error throws without throwing again', () => {
  const source = readSource('src/utils/errorSerialization.ts');

  assert.match(source, /const stringifyFallback = \(value: unknown\): string => \{/);
  assert.match(source, /const serialized = JSON\.stringify\(value\)/);
  assert.match(source, /return '\[Unserializable value\]'/);
  assert.match(source, /message: redactSensitiveString\([\s\S]*safeStringify\(error\)/);

  const circular: { self?: unknown; toString: () => string } = {
    toString: () => {
      throw new Error('toString exploded');
    },
  };

  circular.self = circular;

  assert.deepEqual(serializeStartupError(circular), {
    name: 'NonError',
    message: '[Unserializable value]',
    stack: null,
  });
});

// Verify `serializeStartupError` and `startupDiagnostics.ts` redact Bearer tokens, query tokens, and stack signatures.
test('startup diagnostics redact credential-bearing error text and stacks', () => {
  const error = new Error('request failed Authorization: Bearer secret-token?token=query-secret');
  error.stack = 'Error: feed?sig=stack-secret';

  const serialized = serializeStartupError(error);
  assert.doesNotMatch(serialized.message, /secret-token|query-secret/);
  assert.doesNotMatch(serialized.stack ?? '', /stack-secret/);
  assert.match(serialized.message, /\[redacted\]/);

  const diagnosticsSource = readSource('src/utils/startupDiagnostics.ts');
  assert.match(diagnosticsSource, /redactDiagnosticValue\(\{/);
  assert.match(diagnosticsSource, /redactSensitiveString\(event\)/);
});

// Verify `bootstrapApp.ts` logs transient bootstrap failures via `console.log` in dev without noisy stack traces or LogBox errors.
test('transient account hydration failures stay stack-free in Expo diagnostics', () => {
  const source = readSource('src/services/bootstrapApp.ts');
  const requestStart = source.indexOf('const requestJson = async');
  const requestEnd = source.indexOf('const mapBootstrapAccountRow', requestStart);
  assert.ok(requestStart >= 0 && requestEnd > requestStart);
  const request = source.slice(requestStart, requestEnd);
  assert.match(request, /readBootstrapSnapshot\(/);
  assert.match(request, /if \(typeof __DEV__ !== 'undefined' && __DEV__\)/);
  assert.match(request, /console\.log\('\[Bootstrap\] Request failed'/);
  assert.match(request, /endpoint: sanitizeApiLatencyEndpoint\(endpoint\)/);
  assert.match(request, /errorName: error instanceof Error \? error.name/);
  assert.match(request, /return null/);
  assert.doesNotMatch(request, /console\.(?:warn|error)|error\.stack|redactDiagnosticValue\(error\)/);
  const root = readSource('app/_layout.tsx');
  assert.doesNotMatch(root, /getAccountByIdResult|Initial account metrics temporarily unavailable/);
});
