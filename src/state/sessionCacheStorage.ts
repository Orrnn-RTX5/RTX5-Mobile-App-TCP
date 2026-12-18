// ============================================================================
// FILE: src/state/sessionCacheStorage.ts
//
// WHAT THIS FILE DOES:
// Defines the AsyncStorage key prefixes and janitor utilities
// (`selectObsoleteSessionCacheKeys`, `pruneObsoleteSessionCaches`,
// `isAsyncStorageCapacityError`) for disposable, session-scoped caches
// (chart candles and open positions).
//
// Because each broker session activation creates a new `cacheNamespace`
// (`brokerId:accountLogin:sessionEpoch`), old session keys become unreachable
// orphans and are safely garbage-collected by this module without touching
// user preferences, saved accounts, or journal entries.
// ============================================================================

// Import AsyncStorage as the default storage backend for enumerating and deleting obsolete cache keys.
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * These caches are disposable, session-scoped accelerators. Their keys include
 * a new immutable session namespace on every activation, so an older namespace
 * can never be read by a later login or cold start.
 */
// AsyncStorage key prefix for session-scoped persisted chart candle caches.
export const CANDLE_SESSION_CACHE_STORAGE_PREFIX = 'rtx5:chart-candle-cache:v2';

// AsyncStorage key prefix for session-scoped persisted open-position caches.
export const OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX = 'rtx5-open-positions-v2';

// AsyncStorage key prefix for session-scoped persisted price-alert parity metadata buckets.
export const PRICE_ALERT_METADATA_SESSION_CACHE_STORAGE_PREFIX = 'rtx_price_alert_metadata:v1';

// Tuple of all disposable session-scoped AsyncStorage key prefixes managed by the janitor.
const SESSION_CACHE_STORAGE_PREFIXES = [
  CANDLE_SESSION_CACHE_STORAGE_PREFIX,
  OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX,
  PRICE_ALERT_METADATA_SESSION_CACHE_STORAGE_PREFIX,
] as const;

// Builds the exact AsyncStorage key for a given `prefix` and `cacheNamespace`.
const getSessionCacheStorageKey = (prefix: string, cacheNamespace: string): string =>
  `${prefix}:${encodeURIComponent(cacheNamespace)}`;

/**
 * Pure selector kept separate from AsyncStorage so the deletion boundary is
 * easy to audit and test. It never selects preferences, saved accounts,
 * journals, credentials, or any key outside the two disposable cache families.
 */
export const selectObsoleteSessionCacheKeys = (
  storageKeys: readonly string[],
  preserveCacheNamespace?: string | null,
): string[] => {
  // Build the set of keys belonging to the currently active `preserveCacheNamespace` (if any).
  const preservedKeys = preserveCacheNamespace
    ? new Set(
        SESSION_CACHE_STORAGE_PREFIXES.map((prefix) =>
          getSessionCacheStorageKey(prefix, preserveCacheNamespace),
        ),
      )
    : null;

  // Return only keys that start with one of the disposable prefixes followed by `:` and are not in `preservedKeys`.
  return storageKeys.filter((key) => {
    const isDisposableSessionCache = SESSION_CACHE_STORAGE_PREFIXES.some((prefix) =>
      key.startsWith(`${prefix}:`),
    );

    return isDisposableSessionCache && !preservedKeys?.has(key);
  });
};

/** Removes only cache namespaces that the active session can no longer use. */
export const pruneObsoleteSessionCaches = async (
  preserveCacheNamespace?: string | null | (() => string | null | undefined),
  storage: Pick<typeof AsyncStorage, 'getAllKeys' | 'multiRemove'> = AsyncStorage,
): Promise<number> => {
  // Enumerate all keys currently stored in AsyncStorage.
  const storageKeys = await storage.getAllKeys();

  // Background cleanup can outlive a login or account switch. Resolve the
  // current namespace after enumeration, then select and queue removal in
  // this same turn. Any later activation uses a new namespace that cannot
  // appear in this snapshot, so its caches cannot be removed by this pass.
  const currentNamespace = typeof preserveCacheNamespace === 'function'
    ? preserveCacheNamespace()
    : preserveCacheNamespace;

  // Filter down to obsolete disposable session cache keys.
  const obsoleteKeys = selectObsoleteSessionCacheKeys(
    storageKeys,
    currentNamespace,
  );

  // Batch-delete obsolete keys if any were found.
  if (obsoleteKeys.length > 0) {
    await storage.multiRemove(obsoleteKeys);
  }

  // Return the count of deleted keys.
  return obsoleteKeys.length;
};

/** React Native surfaces SQLite capacity errors with different wrapper shapes. */
export const isAsyncStorageCapacityError = (error: unknown): boolean => {
  // Nullish values are never capacity errors.
  if (!error) return false;

  // Extract `name`, `message`, and `code` fields when `error` is an object.
  const record = typeof error === 'object'
    ? error as Record<string, unknown>
    : null;

  const diagnostic = [
    typeof error === 'string' ? error : '',
    record?.name,
    record?.message,
    record?.code,
  ]
    .filter((value): value is string | number =>
      typeof value === 'string' || typeof value === 'number')
    .join(' ');

  // Match Android/iOS SQLite full error signatures (`SQLITE_FULL`, `database or disk is full`, `code 13`).
  return /SQLITE_FULL|database (?:or disk )?is full|code\s*13\b/i.test(diagnostic);
};
