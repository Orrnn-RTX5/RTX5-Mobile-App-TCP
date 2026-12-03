import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

import {
  AUTH_CREDENTIAL_BUNDLE_KEY,
  SecureCredentialBundleStore,
  type SecureCredentialStorage,
} from '../state/secureCredentialBundle';
import { resolveRefreshIdentityMismatch } from '../api/brokerApi';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('OTA reload quiesces sockets, flushes in-flight auth refreshes, and persists preferences before Updates.reloadAsync', () => {
  const otaSource = readSource('src/utils/otaUpdates.ts');
  const quiesceSource = readSource('src/utils/otaSessionQuiesce.ts');
  const errorBoundarySource = readSource('src/ui/components/ErrorBoundary.tsx');

  // Both normal OTA install and ErrorBoundary recovery OTA call prepareForOtaReload before reloadAsync.
  // Normal OTA install also dismisses the native <Modal> and settles cleanly before `Updates.reloadAsync()`
  // so iOS Fabric `RCTFabricModalHostViewController` never collides with `ReloadScreenManager.show()`.
  assert.match(
    otaSource,
    /await prepareForOtaReload\(\);[\s\S]*?setVisible\(false\);[\s\S]*?await delayMs\(OTA_MODAL_DISMISS_SETTLE_MS\);[\s\S]*?await reloadRef\.current!\(\);/,
  );
  assert.match(errorBoundarySource, /prepareForOtaReload\(\)[\s\S]*await Updates\.reloadAsync\(\)/);

  // Quiesce suspends all sockets (including quotesWsService), aborts in-flight HTTP tasks, and drains
  // in-flight refreshes, coordinator mutations, saved-password writes, and preferences with bounded timeout.
  assert.match(quiesceSource, /quotesWsService\.disconnect\(\)/);
  assert.match(quiesceSource, /resetBinaryOrderFastLaneSocket\(\)/);
  assert.match(quiesceSource, /brokerApi\.abortInFlightRequests\(\)/);
  assert.match(quiesceSource, /waitForPendingRefreshes\(\)/);
  assert.match(quiesceSource, /waitForBrokerSessionCoordinatorIdle\(\)/);
  assert.match(quiesceSource, /waitForSavedAccountCredentialWrites\(\)/);
  assert.match(quiesceSource, /flushUserPreferencesPersistence\(\)/);
  assert.match(quiesceSource, /Promise\.race\(/);
});

test('restoreBrokerSession awaits switchTcpBroker, retries with forceRefresh, migrates endpoints, and never wipes SecureStore on offline/transient errors', () => {
  const coordinatorSource = readSource('src/services/brokerSessionCoordinator.ts');
  const restoreStart = coordinatorSource.indexOf('export const restoreBrokerSession =');
  const restoreEnd = coordinatorSource.indexOf('export const logoutBrokerSession =', restoreStart);
  assert.ok(restoreStart >= 0 && restoreEnd > restoreStart);
  const restoreBody = coordinatorSource.slice(restoreStart, restoreEnd);

  // Must await TCP bridge switch BEFORE activating session so post-OTA requests never hit wrong broker
  assert.match(restoreBody, /await switchTcpBroker\(matched\.row\)/);
  assert.doesNotMatch(restoreBody, /void switchTcpBroker\(/);
  assert.ok(
    restoreBody.indexOf('await switchTcpBroker(matched.row)') <
      restoreBody.indexOf('activateBrokerSession('),
    'switchTcpBroker must settle before session activation',
  );

  // Retries with forceRefresh to bypass stale startup warmup cache
  assert.match(restoreBody, /forceRefresh:\s*attempt > 0/);

  // Transient SecureStore read failures preserve stored credentials instead of erasing them
  assert.match(
    restoreBody,
    /failClosed\('Stored broker session manifest could not be read securely\.',\s*\{\s*preserveSecureStorage:\s*true\s*\}\)/,
  );
  assert.match(
    restoreBody,
    /failClosed\('Stored broker credentials could not be read securely\.',\s*\{\s*preserveSecureStorage:\s*true\s*\}\)/,
  );

  // Offline / unreachable directory during OTA reload keeps user logged in on their already-validated manifest
  assert.doesNotMatch(
    restoreBody,
    /failClosed\('Broker directory could not revalidate the stored session\.'\)/,
  );
});

test('case-insensitive brokerId matching prevents post-OTA refresh and SecureStore identity mismatches', async () => {
  assert.equal(
    resolveRefreshIdentityMismatch(
      { brokerId: 'YO4X', accountLogin: '200074' },
      { brokerId: 'yo4x', accountLogin: '200074' },
    ),
    null,
  );
  assert.equal(
    resolveRefreshIdentityMismatch(
      { brokerId: 'other-broker', accountLogin: '200074' },
      { brokerId: 'yo4x', accountLogin: '200074' },
    ),
    'broker_identity_mismatch',
  );

  const values = new Map<string, string>();
  const storage: SecureCredentialStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
  const store = new SecureCredentialBundleStore(storage);
  await store.replace({
    brokerId: 'YO4X',
    accountLogin: '200074',
    accessToken: 'token-1',
    refreshToken: 'refresh-1',
    expiresAt: '2030-01-01T00:00:00.000Z',
  });
  assert.ok(values.has(AUTH_CREDENTIAL_BUNDLE_KEY));
  const fetched = await store.get({ brokerId: 'yo4x', accountLogin: '200074' });
  assert.equal(fetched?.accessToken, 'token-1');
});

test('SecureStore retries transient native contention and throws on native errors during manifest/credential restore', () => {
  const secureStorageSource = readSource('src/utils/secureStorage.ts');
  const manifestStorageSource = readSource('src/state/activeBrokerSessionStorage.ts');
  const bundleStorageSource = readSource('src/state/brokerSessionStorage.ts');

  assert.match(secureStorageSource, /SECURE_STORAGE_RETRY_DELAYS_MS = \[60, 150, 320\]/);
  assert.match(secureStorageSource, /export const isNativeSecureStoragePlatform = \(\): boolean => Platform\.OS !== 'web';/);
  assert.match(manifestStorageSource, /getSecureItemAsync\(\s*ACTIVE_BROKER_SESSION_MANIFEST_KEY,\s*isNativeSecureStoragePlatform\(\)/);
  assert.doesNotMatch(manifestStorageSource, /import\s*\(\s*['"]react-native['"]\s*\)/);
  assert.match(bundleStorageSource, /getItem:\s*\(key\) => getSecureItemAsync\(key,\s*Platform\.OS !== 'web'\)/);
});

test('runtime sources never use dynamic import("react-native") or namespace import * as from "react-native" (prevents iOS PushNotificationIOS NativeEventEmitter fatal crash)', () => {
  const walkRuntimeFiles = (dir: string, acc: string[] = []): string[] => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        walkRuntimeFiles(fullPath, acc);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)) {
        acc.push(fullPath);
      }
    }
    return acc;
  };

  const violations: string[] = [];
  for (const rootDir of ['src', 'app']) {
    for (const filePath of walkRuntimeFiles(resolve(process.cwd(), rootDir))) {
      const content = readFileSync(filePath, 'utf8');
      if (/\bimport\s*\(\s*['"]react-native['"]\s*\)/.test(content)) {
        violations.push(`${filePath}: dynamic import('react-native') triggers metroImportAll -> PushNotificationIOS crash on iOS`);
      }
      if (/^\s*import\s+\*\s+as\s+\w+\s+from\s+['"]react-native['"]/m.test(content)) {
        violations.push(`${filePath}: namespace import * from 'react-native' triggers metroImportAll -> PushNotificationIOS crash on iOS`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('brokerApi wires silent saved-credential re-auth fallback before invalidating an expired session', () => {
  const brokerApiSource = readSource('src/api/brokerApi.ts');
  const silentReauthSource = readSource('src/services/silentSessionReauth.ts');

  assert.match(brokerApiSource, /trySilentSavedReauth/);
  assert.match(brokerApiSource, /attemptSilentSavedCredentialReauth/);
  assert.match(silentReauthSource, /if \(Platform\.OS === 'web'\)\s*\{\s*return null;\s*\}/);
  assert.match(silentReauthSource, /requires_2fa === true/);
});

test('iOS post-OTA crash guards protect startupDiagnostics Date formatting, optional native modules, NotificationResponseBridge, and RequotePromptModal', () => {
  const startupDiagSource = readSource('src/utils/startupDiagnostics.ts');
  const alertDispatchSource = readSource('src/features/chart/PriceAlertsScreen/alertActionDispatch.ts');
  const pushAdapterSource = readSource('src/services/pushNativeAdapter.ts');
  const rootLayoutSource = readSource('app/_layout.tsx');
  const requoteModalSource = readSource('src/features/trade/RequotePromptModal.tsx');

  // startupDiagnostics must never throw RangeError on invalid Updates.createdAt Date or throw out of log helpers.
  assert.match(startupDiagSource, /Number\.isFinite\(value\.getTime\(\)\)\s*\?\s*value\.toISOString\(\)\s*:\s*null/);
  assert.match(startupDiagSource, /export function logStartupDiagnostic[\s\S]*?try\s*\{/);
  assert.match(startupDiagSource, /export function logStartupError[\s\S]*?try\s*\{/);

  // Optional native modules added after Store Build #43/#102 must check requireOptionalNativeModule before require().
  assert.match(alertDispatchSource, /requireOptionalNativeModule\('ExpoHaptics'\)/);
  assert.match(alertDispatchSource, /requireOptionalNativeModule\('ExpoNotificationScheduler'\)/);
  assert.match(pushAdapterSource, /'ExpoNotificationsHandlerModule'/);
  assert.match(pushAdapterSource, /'ExpoNotificationsEmitter'/);
  assert.match(pushAdapterSource, /'ExpoNotificationPermissionsModule'/);
  assert.match(pushAdapterSource, /'ExpoPushTokenManager'/);
  assert.match(pushAdapterSource, /subscription\?\.remove\?\.\(\)/);

  // Root layout native adapter bootstrap must be guarded so absent native modules never crash NotificationResponseBridge.
  assert.match(rootLayoutSource, /try\s*\{\s*installExpoBiometricAdapter\(\);/);
  assert.match(rootLayoutSource, /try\s*\{\s*installExpoPushTokenAdapter\(\);/);
  assert.match(rootLayoutSource, /try\s*\{\s*unsubscribe = subscribeExpoNotificationResponses/);

  // RequotePromptModal follows the hardened iOS Fabric Modal policy (no fade teardown race).
  assert.match(requoteModalSource, /animationType=\{Platform\.OS === 'ios' \? 'none' : 'fade'\}/);
  assert.match(requoteModalSource, /presentationStyle="overFullScreen"/);
});
