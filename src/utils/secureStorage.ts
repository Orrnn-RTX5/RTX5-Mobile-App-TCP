/**
 * ============================================================================
 * FILE: src/utils/secureStorage.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file wraps `expo-secure-store` (iOS Keychain / Android Keystore) for
 * reading, writing, and deleting encrypted credentials and session tokens:
 *   - `setSecureItemAsync(key, value)`: Writes a secret on native platforms
 *     (using `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY` on iOS) and throws on web.
 *   - `getSecureItemAsync(key, throwOnError)`: Reads a secret on native platforms,
 *     logging any unexpected native read error and returning `null` on web.
 *   - `removeSecureItemAsync(key)`: Deletes a secret from native secure storage.
 *
 * UI NOTE:
 * Purely logical security storage layer; does not directly render UI.
 * ============================================================================
 */

// Import Expo SecureStore API for hardware-backed iOS Keychain and Android Keystore storage.
import * as SecureStore from 'expo-secure-store';

// Import Platform from React Native to detect iOS vs. Android vs. web.
import { Platform } from 'react-native';

/**
 * Platform-aware Secure Storage Wrapper.
 * 
 * Uses Expo SecureStore (Keychain/Keystore) natively to meet security controls.
 * Web deliberately has no fallback: writing credentials to unencrypted storage would
 * silently downgrade protected secrets to plaintext application storage.
 */

// iOS Keychain accessibility option: accessible after first device unlock, never synced to iCloud backups.
const IOS_SECURE_STORE_WRITE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

// In-memory cache of keys already confirmed absent in native SecureStore during this process.
// Avoids repeating 7+ serialized iOS Keychain `securityd` XPC delete calls for retired legacy keys
// on every login or account switch. Any write clears the key from this set immediately.
const knownAbsentSecureKeys = new Set<string>();

// Test-only helper to clear the absent-key cache between isolated unit tests.
export const __resetKnownAbsentSecureKeysForTests = (): void => {
  knownAbsentSecureKeys.clear();
};

// Guards against calling secure credential storage on web where hardware keystore is unavailable.
const assertNativeSecureStorage = (): void => {
  if (Platform.OS === 'web') {
    throw new Error('Secure credential storage is unavailable on web.');
  }
};

// Encrypts and writes `value` under `key` in native SecureStore (retrying once on transient native error).
export const setSecureItemAsync = async (key: string, value: string): Promise<void> => {
  assertNativeSecureStorage();
  knownAbsentSecureKeys.delete(key);
  const options = Platform.OS === 'ios' ? IOS_SECURE_STORE_WRITE_OPTIONS : undefined;
  try {
    await SecureStore.setItemAsync(key, value, options);
  } catch (firstError) {
    // Retry once after a short backoff in case Android Keystore or iOS Keychain
    // was momentarily busy during foreground/unlock transitions.
    if (typeof setTimeout === 'function') {
      await new Promise<void>((resolve) => setTimeout(resolve, 60));
    }
    knownAbsentSecureKeys.delete(key);
    try {
      await SecureStore.setItemAsync(key, value, options);
    } catch {
      throw firstError;
    }
  }
};

// Reads and decrypts the string stored under `key` from native SecureStore (or returns `null`).
export const getSecureItemAsync = async (key: string, throwOnError = false): Promise<string | null> => {
  try {
    assertNativeSecureStorage();
    let value: string | null;
    try {
      value = await SecureStore.getItemAsync(key);
    } catch (firstError) {
      if (Platform.OS === 'web') {
        throw firstError;
      }
      // Retry once after a short backoff to survive transient Keychain / Keystore lock contention.
      if (typeof setTimeout === 'function') {
        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      }
      value = await SecureStore.getItemAsync(key);
    }
    if (value === null) {
      knownAbsentSecureKeys.add(key);
    } else {
      knownAbsentSecureKeys.delete(key);
    }
    return value;
  } catch (error) {
    // Web has no secure store by design (expected); a native read failure is not.
    if (Platform.OS !== 'web') {
      console.error('[SecureStorage] Failed to read secure item', { key, error });
    }

    if (throwOnError) throw error;
    return null;
  }
};

// Deletes the secret stored under `key` from native SecureStore.
export const removeSecureItemAsync = async (key: string): Promise<void> => {
  assertNativeSecureStorage();
  if (knownAbsentSecureKeys.has(key)) {
    return;
  }
  await SecureStore.deleteItemAsync(key);
  knownAbsentSecureKeys.add(key);
};
