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

// In-process read cache & single-flight deduplicator for native SecureStore reads.
// `src/utils/secureStorage.ts` is the sole wrapper around `expo-secure-store`, so
// caching confirmed values (invalidated on every write/delete and never caching errors)
// eliminates duplicate iOS Keychain / Android Keystore IPC round trips during cold start.
const cachedSecureValues = new Map<string, string>();
const inFlightSecureReads = new Map<string, Promise<string | null>>();
const keyWriteEpoch = new Map<string, number>();

const bumpKeyWriteEpoch = (key: string): void => {
  keyWriteEpoch.set(key, (keyWriteEpoch.get(key) ?? 0) + 1);
};

// Test-only helper to clear the absent-key & read caches between isolated unit tests.
export const __resetKnownAbsentSecureKeysForTests = (): void => {
  knownAbsentSecureKeys.clear();
  cachedSecureValues.clear();
  inFlightSecureReads.clear();
  keyWriteEpoch.clear();
};

// Returns `true` on native platforms (iOS/Android) where hardware-backed SecureStore is active.
export const isNativeSecureStoragePlatform = (): boolean => Platform.OS !== 'web';

// Guards against calling secure credential storage on web where hardware keystore is unavailable.
const assertNativeSecureStorage = (): void => {
  if (!isNativeSecureStoragePlatform()) {
    throw new Error('Secure credential storage is unavailable on web.');
  }
};

// Backoff schedule (ms) for transient iOS Keychain (`securityd` XPC) / Android Keystore
// lock contention during rapid OTA reload, cold boot, or foreground unlock transitions.
const SECURE_STORAGE_RETRY_DELAYS_MS = [60, 150, 320] as const;

const sleepRetry = (ms: number): Promise<void> =>
  typeof setTimeout === 'function'
    ? new Promise<void>((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

// Encrypts and writes `value` under `key` in native SecureStore (retrying on transient native errors).
export const setSecureItemAsync = async (key: string, value: string): Promise<void> => {
  assertNativeSecureStorage();
  bumpKeyWriteEpoch(key);
  knownAbsentSecureKeys.delete(key);
  cachedSecureValues.delete(key);
  inFlightSecureReads.delete(key);
  const options = Platform.OS === 'ios' ? IOS_SECURE_STORE_WRITE_OPTIONS : undefined;
  let firstError: unknown = null;
  for (let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await SecureStore.setItemAsync(key, value, options);
      bumpKeyWriteEpoch(key);
      knownAbsentSecureKeys.delete(key);
      cachedSecureValues.set(key, value);
      return;
    } catch (error) {
      if (firstError === null) firstError = error;
      if (attempt < SECURE_STORAGE_RETRY_DELAYS_MS.length) {
        await sleepRetry(SECURE_STORAGE_RETRY_DELAYS_MS[attempt]);
        knownAbsentSecureKeys.delete(key);
        cachedSecureValues.delete(key);
      }
    }
  }
  throw firstError;
};

// Reads and decrypts the string stored under `key` from native SecureStore (or returns `null`).
export const getSecureItemAsync = async (key: string, throwOnError = false): Promise<string | null> => {
  try {
    assertNativeSecureStorage();
    if (cachedSecureValues.has(key)) {
      return cachedSecureValues.get(key) ?? null;
    }
    if (knownAbsentSecureKeys.has(key)) {
      return null;
    }

    let readPromise = inFlightSecureReads.get(key);
    if (!readPromise) {
      const readEpoch = keyWriteEpoch.get(key) ?? 0;
      readPromise = (async () => {
        let value: string | null = null;
        let lastError: unknown = null;
        let succeeded = false;
        for (let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS.length; attempt += 1) {
          try {
            value = await SecureStore.getItemAsync(key);
            succeeded = true;
            break;
          } catch (error) {
            if (Platform.OS === 'web') {
              throw error;
            }
            lastError = error;
            if (attempt < SECURE_STORAGE_RETRY_DELAYS_MS.length) {
              await sleepRetry(SECURE_STORAGE_RETRY_DELAYS_MS[attempt]);
            }
          }
        }
        if (!succeeded) {
          throw lastError;
        }
        // Only cache the result if no concurrent write/delete touched `key` while this read was in flight.
        // Never cache saved-credential keys as permanently absent in `knownAbsentSecureKeys`,
        // so saved passwords are always queried live from Keychain/Keystore when not positively cached.
        if ((keyWriteEpoch.get(key) ?? 0) === readEpoch) {
          const isSavedCredentialKey =
            key === 'rtx5_saved_login' || key.startsWith('rtx5_saved_account_pass.');
          if (value === null) {
            cachedSecureValues.delete(key);
            if (!isSavedCredentialKey) {
              knownAbsentSecureKeys.add(key);
            }
          } else {
            knownAbsentSecureKeys.delete(key);
            cachedSecureValues.set(key, value);
          }
        }
        return value;
      })();

      inFlightSecureReads.set(key, readPromise);
      const cleanup = () => {
        if (inFlightSecureReads.get(key) === readPromise) {
          inFlightSecureReads.delete(key);
        }
      };
      void readPromise.then(cleanup, cleanup);
    }

    return await readPromise;
  } catch (error) {
    // Web has no secure store by design (expected); a native read failure is not.
    if (Platform.OS !== 'web') {
      console.error('[SecureStorage] Failed to read secure item', { key, error });
    }

    if (throwOnError) throw error;
    return null;
  }
};

// Deletes the secret stored under `key` from native SecureStore (retrying on transient native errors).
export const removeSecureItemAsync = async (key: string): Promise<void> => {
  assertNativeSecureStorage();
  bumpKeyWriteEpoch(key);
  cachedSecureValues.delete(key);
  inFlightSecureReads.delete(key);
  const isSavedCredentialKey =
    key === 'rtx5_saved_login' || key.startsWith('rtx5_saved_account_pass.');
  if (knownAbsentSecureKeys.has(key)) {
    return;
  }
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= SECURE_STORAGE_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await SecureStore.deleteItemAsync(key);
      bumpKeyWriteEpoch(key);
      cachedSecureValues.delete(key);
      if (!isSavedCredentialKey) {
        knownAbsentSecureKeys.add(key);
      }
      return;
    } catch (error) {
      lastError = error;
      if (attempt < SECURE_STORAGE_RETRY_DELAYS_MS.length) {
        await sleepRetry(SECURE_STORAGE_RETRY_DELAYS_MS[attempt]);
      }
    }
  }
  throw lastError;
};
