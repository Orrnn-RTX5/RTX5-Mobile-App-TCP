// ============================================================================
// FILE: src/state/brokerSessionStorage.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   High-level persistence facade over `SecureCredentialBundleStore` and
//   `secureStorage` for reading, replacing, migrating, and clearing
//   authenticated broker session credentials:
//     1. Enforces native-only hardware-backed credential storage: on `'web'`,
//        `assertNativeAuthCredentialStorage` scrubs any legacy web keys from
//        `AsyncStorage` and throws so tokens are never persisted in browser
//        storage.
//     2. `replaceAuthSessionCredentials`, `getStoredAuthSessionCredentials`,
//        and `migrateLegacyAuthSessionCredentials` delegate to the serialized
//        `SecureCredentialBundleStore` bound to `(brokerId, accountLogin)`.
//     3. `clearLegacySelectedBrokerSession`, `clearAuthSessionTokens`, and
//        `clearLegacyAuthSessionCredentials` remove obsolete pre-epoch route
//        aliases (`broker_id`, `server_url`, `logo_url`) and legacy unbound
//        token keys.
// ============================================================================

// Plain key-value storage used on web only to scrub legacy auth keys.
import AsyncStorage from '@react-native-async-storage/async-storage';

// React Native platform detector (`'ios'`, `'android'`, `'web'`).
import { Platform } from 'react-native';

// Hardware-backed SecureStore wrappers.
import {
  getSecureItemAsync,
  removeSecureItemAsync,
  setSecureItemAsync,
} from '../utils/secureStorage';

// Versioned credential bundle store, key constants, and types.
import {
  AUTH_CREDENTIAL_BUNDLE_KEY,
  LEGACY_AUTH_CREDENTIAL_KEYS,
  LEGACY_ACCESS_TOKEN_KEY,
  LEGACY_EXPIRES_AT_KEY,
  LEGACY_REFRESH_TOKEN_KEY,
  SecureCredentialBundleStore,
  type LegacyAuthCredentialInput,
  type SecureAuthCredentialBundle,
  type SecureAuthCredentialInput,
} from './secureCredentialBundle';

// Legacy SecureStore key that previously held the selected broker ID.
export const ACTIVE_BROKER_ID_KEY = 'broker_id';

// Legacy SecureStore key that previously held the selected broker server URL.
export const ACTIVE_BROKER_SERVER_URL_KEY = 'server_url';

// Legacy SecureStore key that previously held the selected broker logo URL.
export const ACTIVE_BROKER_LOGO_URL_KEY = 'logo_url';

// Re-exported legacy individual access-token key constant.
export const ACCESS_TOKEN_KEY = LEGACY_ACCESS_TOKEN_KEY;

// Re-exported legacy individual refresh-token key constant.
export const REFRESH_TOKEN_KEY = LEGACY_REFRESH_TOKEN_KEY;

// Re-exported legacy individual token-expiration key constant.
export const EXPIRES_AT_KEY = LEGACY_EXPIRES_AT_KEY;

// Re-exported canonical versioned credential bundle key (`'rtx5_auth_credential_bundle_v1'`).
export { AUTH_CREDENTIAL_BUNDLE_KEY };

// Singleton credential bundle store wired to hardware-backed `secureStorage`.
// Throw on transient native read errors so callers never mistake a busy Keychain/Keystore
// during rapid OTA reload for missing credentials and wipe the session manifest.
const secureCredentialBundleStore = new SecureCredentialBundleStore({
  getItem: (key) => getSecureItemAsync(key, Platform.OS !== 'web'),
  setItem: setSecureItemAsync,
  removeItem: removeSecureItemAsync,
});

// Complete list of auth credential keys to scrub from `AsyncStorage` when running on web.
const WEB_AUTH_STORAGE_KEYS = [
  AUTH_CREDENTIAL_BUNDLE_KEY,
  ...LEGACY_AUTH_CREDENTIAL_KEYS,
] as const;

// Removes all canonical and legacy auth token keys from web `AsyncStorage`.
async function clearLegacyWebAuthStorage(): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.multiRemove([...WEB_AUTH_STORAGE_KEYS]);
  }
}

// Guards credential read/write operations so web builds scrub `AsyncStorage` and fail closed.
async function assertNativeAuthCredentialStorage(): Promise<void> {
  if (Platform.OS === 'web') {
    await clearLegacyWebAuthStorage();
    throw new Error('Secure broker credential storage is unavailable on web.');
  }
}

/**
 * Removes the pre-epoch route aliases. Authenticated routing is owned by the
 * versioned active-session manifest and must never be reconstructed by pairing
 * one of these mutable values with a credential bundle.
 */
export async function clearLegacySelectedBrokerSession(): Promise<void> {
  await Promise.all([
    removeSecureItemAsync(ACTIVE_BROKER_ID_KEY),
    removeSecureItemAsync(ACTIVE_BROKER_SERVER_URL_KEY),
    removeSecureItemAsync(ACTIVE_BROKER_LOGO_URL_KEY),
  ]);
}

// Clears the active credential bundle and all legacy token aliases (on logout or session reset).
export async function clearAuthSessionTokens(): Promise<void> {
  if (Platform.OS === 'web') {
    await clearLegacyWebAuthStorage();
    return;
  }

  await secureCredentialBundleStore.clear();
}

/** Removes obsolete unbound aliases without changing the active credential bundle. */
export async function clearLegacyAuthSessionCredentials(): Promise<void> {
  if (Platform.OS === 'web') {
    await AsyncStorage.multiRemove([...LEGACY_AUTH_CREDENTIAL_KEYS]);
    return;
  }

  await secureCredentialBundleStore.clearLegacy();
}

// Atomically replaces the stored `(brokerId, accountLogin)` credential bundle in SecureStore.
export async function replaceAuthSessionCredentials(
  input: SecureAuthCredentialInput,
): Promise<SecureAuthCredentialBundle> {
  await assertNativeAuthCredentialStorage();
  return secureCredentialBundleStore.replace(input);
}

// Reads the stored credential bundle from SecureStore and verifies it matches `expected` (if provided).
export async function getStoredAuthSessionCredentials(expected?: {
  brokerId?: string | null;
  accountLogin?: string | number | null;
}): Promise<SecureAuthCredentialBundle | null> {
  await assertNativeAuthCredentialStorage();
  return secureCredentialBundleStore.get(expected);
}

// Migrates legacy preference-bound tokens into the canonical v1 SecureStore bundle and scrubs legacy keys.
export async function migrateLegacyAuthSessionCredentials(input: {
  brokerId: string;
  accountLogin: string | number;
  credentials?: LegacyAuthCredentialInput | null;
}): Promise<SecureAuthCredentialBundle | null> {
  await assertNativeAuthCredentialStorage();
  return secureCredentialBundleStore.migrateLegacy(input);
}
