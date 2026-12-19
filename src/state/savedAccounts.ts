// ============================================================================
// FILE: src/state/savedAccounts.ts
//
// WHAT THIS FILE DOES:
// Defines the persistent Zustand registry (`useSavedAccounts`) of trading
// accounts the user has logged into on this device, along with SecureStore
// credential helpers (`setSavedAccountPassword`, `getSavedAccountPassword`,
// `removeSavedAccountPassword`) that store each account's master password
// separately from non-sensitive AsyncStorage metadata.
//
// WHAT THIS DOES IN THE UI:
// - Powers the "Other Connected Accounts" list on the Accounts screen
//   (`AccountsScreen.tsx`), displaying each saved account's name, login,
//   broker logo, server name, DEMO/REAL/CONTEST badge, and last known balance/equity
//   snapshot.
// - Enables one-tap account switching when `hasCredentials` is true (using the
//   password stored in `expo-secure-store`), or prompts for login if credentials
//   were forgotten/removed.
// ============================================================================

/**
 * Persistent registry of trading accounts the user has logged into on this
 * device. Powers the "Other Connected Accounts" section + one-tap account
 * switching.
 *
 * Public metadata (login, name, brokerId, server URL, accountType, lastUsedAt) is
 * persisted via AsyncStorage. The master password for each saved account is
 * stored separately in expo-secure-store via the credential helpers below so
 * sensitive material never lands in plain AsyncStorage.
 */

// Import AsyncStorage to persist non-sensitive saved-account metadata on device.
import AsyncStorage from '@react-native-async-storage/async-storage';

// Import `create` from Zustand to construct the saved-accounts store.
import { create } from 'zustand';

// Import Zustand persistence middleware types and helpers.
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';

// Import platform-safe SecureStore wrappers for reading, writing, and deleting account passwords.
import {
  getSecureItemAsync,
  isNativeSecureStoragePlatform,
  removeSecureItemAsync,
  setSecureItemAsync,
} from '../utils/secureStorage';

// Import account environment classification types and merge helpers (`demo`, `real`, `contest`, `unknown`).
import {
  buildAccountEnvironmentKey,
  mergeAccountEnvironment,
  type AccountEnvironment,
  type AccountEnvironmentSource,
  type AccountEnvironmentState,
} from '../domain/accountType';

// Import terminal journal helper to log account-registry mutations in the local journal.
import { recordAccountJournalEvent } from './terminalJournalState';

// Import the per-account FIFO credential queue so password reads/writes/deletes never race.
import { createSavedAccountCredentialQueue } from './savedAccountCredentialQueue';

// Import remembered-login SecureStore reader for cross-store password fallback & autofill resolution.
import { readSavedLoginCredentials } from './savedLoginCredentials';

// Alias for the resolved account environment (`'demo' | 'real' | 'contest' | 'unknown'`).
export type SavedAccountType = AccountEnvironment;

// Last-known financial summary cached on a saved account card for offline/inactive display.
export type SavedAccountSnapshot = {
  // UI: Account balance displayed on the expanded saved-account card.
  balance: number;

  // UI: Account equity displayed on the expanded saved-account card.
  equity: number;

  // UI: Free margin displayed on the expanded saved-account card.
  freeMargin: number;

  // UI: Account leverage ratio (e.g. 100 for 1:100) displayed on the saved-account card.
  leverage: number;

  // UI: Floating profit/loss snapshot when the account was last active.
  floatingPnl: number;

  // UI: Count of open positions when the account was last active.
  openPositions: number;

  // UI: 3-letter account currency code (e.g. `'USD'`) used to format money amounts on the card.
  currency: string;

  // Epoch milliseconds when this financial snapshot was captured.
  updatedAt: number;
};

// Public metadata record for a single saved trading account.
export type SavedAccount = {
  // UI: Account login number string displayed on the saved-account card.
  login: string;

  // UI: Account holder display name shown at the top of the saved-account card.
  name: string;

  // Canonical broker identifier owning this account.
  brokerId: string;

  // UI: Broker server display name shown on the saved-account card.
  server: string;

  // Validated broker server base URL used to verify health and authenticate on account switch.
  serverUrl?: string;

  // UI: Broker brand logo URL rendered in the `BrokerLogoAvatar` on the saved-account card.
  logoUrl?: string;

  // UI: Resolved account environment (`'demo' | 'real' | 'contest' | 'unknown'`) driving the card's corner ribbon badge.
  accountType: SavedAccountType;

  // Provenance of how `accountType` was determined (used when merging updates).
  accountEnvironmentSource: AccountEnvironmentSource;

  // Optional raw MT5 group string from the backend used for environment classification.
  rawGroup?: string;

  // Epoch milliseconds when the account was last used (drives sort order in the list).
  lastUsedAt: number;

  // UI: Optional cached financial metrics displayed when expanding the saved-account card.
  snapshot?: SavedAccountSnapshot;

  /**
   * True when a master password was successfully stored in expo-secure-store
   * during the originating login/register flow. Backfilled entries (e.g. the
   * pre-existing active session captured by the Accounts screen) have this
   * set to false until the user signs in via the form again.
   */
  // UI: Indicates whether one-tap Switch can authenticate directly from SecureStore.
  hasCredentials: boolean;
};

// Shape of the `useSavedAccounts` Zustand store.
type SavedAccountsState = {
  // UI: List of saved trading accounts rendered in the "Other Connected Accounts" section.
  accounts: SavedAccount[];

  // True once AsyncStorage hydration has finished.
  hasHydrated: boolean;

  // UI: Inserts or updates a saved account and moves it to the top of the list.
  upsertAccount: (account: SavedAccount) => void;

  // UI: Removes a saved account card matching `(login, brokerId)` from the list.
  removeAccount: (login: string, brokerId: string) => void;

  // Updates `lastUsedAt` to `Date.now()` for the specified `(login, brokerId)`.
  touchLastUsed: (login: string, brokerId: string) => void;

  // UI: Clears all saved accounts from the registry.
  clearAll: () => void;
};

// AsyncStorage key under which the public saved-accounts metadata list is stored.
const STORAGE_KEY = 'savedAccounts';

// Safely narrows an unknown value to a plain key-value object record.
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Safely extracts a trimmed non-empty string or returns `fallback`.
const asString = (value: unknown, fallback = ''): string => {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
};

// Safely extracts a finite number or returns `fallback`.
const asFiniteNumber = (value: unknown, fallback = 0): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

// Safely extracts a boolean or returns `fallback`.
const asBoolean = (value: unknown, fallback = false): boolean =>
  typeof value === 'boolean' ? value : fallback;

// Type guard checking whether `value` is a valid `SavedAccountType`.
const isSavedAccountType = (value: unknown): value is SavedAccountType =>
  value === 'demo' || value === 'real' || value === 'contest' || value === 'unknown';

// Type guard checking whether `value` is a recognized `AccountEnvironmentSource`.
const isAccountEnvironmentSource = (value: unknown): value is AccountEnvironmentSource =>
  value === 'backend-explicit'
  || value === 'backend-group'
  || value === 'demo-registration'
  || value === 'initial-fallback'
  || value === 'legacy-persisted'
  || value === 'unknown';

// Normalizes a persisted financial snapshot object, returning `undefined` if empty or invalid.
const normalizeSavedAccountSnapshot = (value: unknown): SavedAccountSnapshot | undefined => {
  const snapshot = asRecord(value);
  if (Object.keys(snapshot).length === 0) return undefined;

  return {
    balance: asFiniteNumber(snapshot.balance),
    equity: asFiniteNumber(snapshot.equity),
    freeMargin: asFiniteNumber(snapshot.freeMargin),
    leverage: asFiniteNumber(snapshot.leverage),
    floatingPnl: asFiniteNumber(snapshot.floatingPnl),
    openPositions: asFiniteNumber(snapshot.openPositions),
    currency: asString(snapshot.currency, 'USD'),
    updatedAt: asFiniteNumber(snapshot.updatedAt),
  };
};

// True when two saved-account financial snapshots contain identical values.
export const areSavedAccountSnapshotsEqual = (
  left: SavedAccountSnapshot | undefined,
  right: SavedAccountSnapshot | undefined,
): boolean => {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.balance === right.balance
    && left.equity === right.equity
    && left.freeMargin === right.freeMargin
    && left.leverage === right.leverage
    && left.floatingPnl === right.floatingPnl
    && left.openPositions === right.openPositions
    && left.currency === right.currency
    && left.updatedAt === right.updatedAt
  );
};

// Validates and normalizes a single persisted `SavedAccount` record, returning `null` if missing `login` or `brokerId`.
const normalizeSavedAccount = (value: unknown): SavedAccount | null => {
  const account = asRecord(value);
  const login = asString(account.login);
  const brokerId = asString(account.brokerId);

  // Both `login` and `brokerId` are required to identify a saved account.
  if (!login || !brokerId) return null;

  const snapshot = normalizeSavedAccountSnapshot(account.snapshot);
  const accountType = isSavedAccountType(account.accountType)
    ? account.accountType
    : 'unknown';

  const accountEnvironmentSource = isAccountEnvironmentSource(account.accountEnvironmentSource)
    ? account.accountEnvironmentSource
    : accountType === 'unknown'
      ? 'unknown'
      : 'legacy-persisted';

  const rawGroup = typeof account.rawGroup === 'string' ? account.rawGroup : '';

  return {
    login,
    name: asString(account.name, `Account ${login}`),
    brokerId,
    server: asString(account.server),
    serverUrl: asString(account.serverUrl) || undefined,
    logoUrl: asString(account.logoUrl) || undefined,
    accountType,
    accountEnvironmentSource,
    ...(rawGroup ? { rawGroup } : {}),
    lastUsedAt: asFiniteNumber(account.lastUsedAt),
    ...(snapshot ? { snapshot } : {}),
    hasCredentials: asBoolean(account.hasCredentials),
  };
};

// Cap persisted saved accounts at 50 (LRU by `lastUsedAt`) so the AsyncStorage blob stays bounded.
const MAX_SAVED_ACCOUNTS = 50;

const capSavedAccountsLru = (accounts: readonly SavedAccount[]): SavedAccount[] => {
  if (accounts.length <= MAX_SAVED_ACCOUNTS) {
    return Array.isArray(accounts) ? [...accounts] : [];
  }
  return [...accounts]
    .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))
    .slice(0, MAX_SAVED_ACCOUNTS);
};

// Normalizes the persisted Zustand state payload during hydration so corrupt entries are dropped safely.
const normalizeSavedAccountsPersistedState = (state: unknown): Pick<SavedAccountsState, 'accounts'> => {
  const accounts = asRecord(state).accounts;

  return {
    accounts: Array.isArray(accounts)
      ? capSavedAccountsLru(
          accounts
            .map(normalizeSavedAccount)
            .filter((account): account is SavedAccount => account !== null),
        )
      : [],
  };
};

// Backoff delays for transient AsyncStorage SQLite lock/busy contention right after OTA reload.
const SAVED_ACCOUNTS_READ_RETRY_DELAYS_MS = [60, 150, 320] as const;

const sleepSavedAccountsRetry = (ms: number): Promise<void> =>
  typeof setTimeout === 'function'
    ? new Promise<void>((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

// Guards against a pre-hydration write (e.g. from an eager screen or login racing cold-start
// hydration) overwriting persisted `savedAccounts` on disk with a partial subset, and serializes
// AsyncStorage writes with latest-only post-frame coalescing so `JSON.stringify` stays off the tap turn
// and `flushSavedAccountsPersistence()` can drain everything before OTA reload.
type PersistedSavedAccountsState = Pick<SavedAccountsState, 'accounts'>;
const SAVED_ACCOUNTS_WRITE_DEBOUNCE_MS = 120;
let hasCompletedSavedAccountsHydration = false;
let hasDeferredPreHydrationWrite = false;
let hasTransientHydrationReadFailure = false;
let savedAccountsWriteQueue: Promise<void> = Promise.resolve();
const pendingSavedAccountsStorageWrites = new Set<Promise<unknown>>();
const pendingSavedAccountsSnapshots = new Map<string, StorageValue<PersistedSavedAccountsState>>();
let savedAccountsWriteDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let cancelSavedAccountsFrameFlush: (() => void) | null = null;

const trackSavedAccountsStorageWrite = <T>(promise: Promise<T>): Promise<T> => {
  pendingSavedAccountsStorageWrites.add(promise);
  return promise.finally(() => {
    pendingSavedAccountsStorageWrites.delete(promise);
  });
};

const enqueueSavedAccountsStorageWrite = (operation: () => Promise<void>): Promise<void> => {
  const next = savedAccountsWriteQueue.then(operation, operation);
  savedAccountsWriteQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return trackSavedAccountsStorageWrite(next);
};

// If the initial AsyncStorage read failed transiently during OTA boot, re-read and merge
// before writing so a subsequent upsert can never clobber existing accounts on disk.
const persistSavedAccountsSafely = (
  name: string,
  snapshot: StorageValue<PersistedSavedAccountsState>,
): Promise<void> =>
  enqueueSavedAccountsStorageWrite(async () => {
    let snapshotToWrite = snapshot;
    if (hasTransientHydrationReadFailure) {
      try {
        const diskRaw = await AsyncStorage.getItem(name);
        hasTransientHydrationReadFailure = false;
        if (diskRaw != null) {
          const parsedDisk = JSON.parse(diskRaw);
          const diskAccounts = normalizeSavedAccountsPersistedState(parsedDisk?.state ?? parsedDisk).accounts;
          const incomingAccounts = normalizeSavedAccountsPersistedState(snapshot?.state ?? snapshot).accounts;
          const merged = mergeHydratedSavedAccounts(diskAccounts, incomingAccounts);
          snapshotToWrite = {
            state: { accounts: merged },
            version: typeof snapshot?.version === 'number' ? snapshot.version : 0,
          };
          if (merged.length > incomingAccounts.length) {
            useSavedAccounts.setState({ accounts: merged });
          }
        }
      } catch (error) {
        if (error instanceof SyntaxError) {
          hasTransientHydrationReadFailure = false;
        } else {
          // Disk is still transiently unreadable; avoid clobbering persisted accounts.
          return;
        }
      }
    }
    await AsyncStorage.setItem(name, JSON.stringify(snapshotToWrite));
  });

const flushPendingSavedAccountsSnapshots = (): Promise<void> => {
  if (savedAccountsWriteDebounceTimer !== null) {
    clearTimeout(savedAccountsWriteDebounceTimer);
    savedAccountsWriteDebounceTimer = null;
  }
  cancelSavedAccountsFrameFlush?.();
  cancelSavedAccountsFrameFlush = null;

  if (pendingSavedAccountsSnapshots.size === 0) {
    return savedAccountsWriteQueue;
  }

  const batch = Array.from(pendingSavedAccountsSnapshots.entries());
  pendingSavedAccountsSnapshots.clear();
  let lastPromise: Promise<void> = savedAccountsWriteQueue;
  for (const [name, snapshot] of batch) {
    lastPromise = persistSavedAccountsSafely(name, snapshot);
  }
  return lastPromise;
};

const scheduleSavedAccountsWriteFlush = (): void => {
  if (savedAccountsWriteDebounceTimer !== null) {
    clearTimeout(savedAccountsWriteDebounceTimer);
  }
  cancelSavedAccountsFrameFlush?.();
  cancelSavedAccountsFrameFlush = null;

  savedAccountsWriteDebounceTimer = setTimeout(() => {
    savedAccountsWriteDebounceTimer = null;
    cancelSavedAccountsFrameFlush = scheduleAfterVisualFrame(() => {
      cancelSavedAccountsFrameFlush = null;
      void flushPendingSavedAccountsSnapshots().catch(() => undefined);
    });
  }, SAVED_ACCOUNTS_WRITE_DEBOUNCE_MS);
  (savedAccountsWriteDebounceTimer as { unref?: () => void }).unref?.();
};

// Merges persisted `savedAccounts` with any in-memory entries written before hydration finished,
// so neither persisted accounts nor newly saved passwords/accounts are ever dropped on OTA reload.
export const mergeHydratedSavedAccounts = (
  persistedAccounts: readonly SavedAccount[],
  currentAccounts: readonly SavedAccount[],
  knownCredentialKeys: ReadonlySet<string> = savedCredentialKeys,
): SavedAccount[] => {
  const mergedByKey = new Map<string, SavedAccount>();

  for (const persisted of persistedAccounts) {
    const key = buildAccountEnvironmentKey(persisted.brokerId, persisted.login);
    if (!key) continue;
    mergedByKey.set(key, {
      ...persisted,
      hasCredentials: persisted.hasCredentials || knownCredentialKeys.has(key),
    });
  }

  for (const current of currentAccounts) {
    const key = buildAccountEnvironmentKey(current.brokerId, current.login);
    if (!key) continue;
    const existing = mergedByKey.get(key);
    if (!existing) {
      mergedByKey.set(key, {
        ...current,
        hasCredentials: current.hasCredentials || knownCredentialKeys.has(key),
      });
      continue;
    }

    const previousEnvironment: AccountEnvironmentState | null =
      existing.accountType !== 'unknown'
        ? {
            accountKey: key,
            accountType: existing.accountType,
            accountEnvironmentSource: existing.accountEnvironmentSource,
            isDemoAccount: existing.accountType === 'demo',
          }
        : null;
    const mergedEnvironment = mergeAccountEnvironment(previousEnvironment, {
      accountKey: key,
      resolved: current.accountType,
      source: current.accountEnvironmentSource,
    });

    mergedByKey.set(key, {
      ...existing,
      ...current,
      name: current.name || existing.name,
      server: current.server || existing.server,
      serverUrl: current.serverUrl || existing.serverUrl,
      logoUrl: current.logoUrl || existing.logoUrl,
      rawGroup: current.rawGroup || existing.rawGroup,
      snapshot: current.snapshot ?? existing.snapshot,
      lastUsedAt: Math.max(existing.lastUsedAt || 0, current.lastUsedAt || 0),
      accountType: mergedEnvironment?.accountType ?? current.accountType,
      accountEnvironmentSource:
        mergedEnvironment?.accountEnvironmentSource ?? current.accountEnvironmentSource,
      hasCredentials: existing.hasCredentials || current.hasCredentials || knownCredentialKeys.has(key),
    });
  }

  return capSavedAccountsLru(Array.from(mergedByKey.values()));
};

// Create the persisted `useSavedAccounts` Zustand store.
export const useSavedAccounts = create<SavedAccountsState>()(
  persist(
    (set, get) => ({
      accounts: [],
      hasHydrated: false,

      // UI: Inserts or updates a saved account, preserving existing URLs/logos/environment authority and `hasCredentials`.
      upsertAccount: (account) => {
        const accountKey = buildAccountEnvironmentKey(account.brokerId, account.login);
        const existingBeforeUpdate = get().accounts.find(
          (a) => buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey,
        );
        let didChange = false;

        set((state) => {
          const existing = state.accounts.find(
            (a) => buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey,
          );

          // hasCredentials should never regress from true → false on a
          // backfill upsert (e.g. AccountsScreen recording the current
          // session before the user has typed their password into the form
          // post-update). Secure password removal explicitly clears this flag.
          const previousEnvironment: AccountEnvironmentState | null =
            existing && existing.accountType !== 'unknown'
              ? {
                  accountKey,
                  accountType: existing.accountType,
                  accountEnvironmentSource: existing.accountEnvironmentSource,
                  isDemoAccount: existing.accountType === 'demo',
                }
              : null;

          const mergedEnvironment = mergeAccountEnvironment(previousEnvironment, {
            accountKey,
            resolved: account.accountType,
            source: account.accountEnvironmentSource,
          });

          const merged: SavedAccount = {
            ...account,
            serverUrl: account.serverUrl || existing?.serverUrl,
            logoUrl: account.logoUrl || existing?.logoUrl,
            accountType: mergedEnvironment?.accountType ?? account.accountType,
            accountEnvironmentSource:
              mergedEnvironment?.accountEnvironmentSource
              ?? account.accountEnvironmentSource,
            rawGroup: account.rawGroup || existing?.rawGroup,
            hasCredentials:
              account.hasCredentials
              || (existing ? existing.hasCredentials : savedCredentialKeys.has(accountKey)),
          };

          // Structural no-op guard: if every effective field matches the existing entry
          // and no explicit LRU promotion (`lastUsedAt` bump) is requested, return the
          // exact same `state` reference so Zustand skips subscriber notifications and
          // prevents render/effect update loops (Sentry #7906493559).
          if (
            existing
            && existing.login === merged.login
            && existing.name === merged.name
            && existing.brokerId === merged.brokerId
            && existing.server === merged.server
            && (existing.serverUrl ?? '') === (merged.serverUrl ?? '')
            && (existing.logoUrl ?? '') === (merged.logoUrl ?? '')
            && existing.accountType === merged.accountType
            && existing.accountEnvironmentSource === merged.accountEnvironmentSource
            && (existing.rawGroup ?? '') === (merged.rawGroup ?? '')
            && existing.hasCredentials === merged.hasCredentials
            && existing.lastUsedAt === merged.lastUsedAt
            && areSavedAccountSnapshotsEqual(existing.snapshot, merged.snapshot)
            && (state.accounts[0] === existing || account.lastUsedAt === existing.lastUsedAt)
          ) {
            return state;
          }

          didChange = true;
          const others = state.accounts.filter(
            (a) => buildAccountEnvironmentKey(a.brokerId, a.login) !== accountKey,
          );

          return { accounts: capSavedAccountsLru([merged, ...others]) };
        });

        if (!didChange) {
          return;
        }

        // Record an informational or success entry in the local terminal journal.
        recordAccountJournalEvent(
          existingBeforeUpdate
            ? `saved account updated for broker ${account.brokerId}`
            : `saved account added for broker ${account.brokerId}`,
          {
            level: existingBeforeUpdate ? 'info' : 'success',
            accountLogin: account.login,
          },
        );
      },

      // UI: Removes the saved account matching `(login, brokerId)` from the Accounts screen list.
      removeAccount: (login, brokerId) => {
        const accountKey = buildAccountEnvironmentKey(brokerId, login);
        const existed = get().accounts.some(
          (a) => buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey,
        );

        set((state) => ({
          accounts: state.accounts.filter(
            (a) => buildAccountEnvironmentKey(a.brokerId, a.login) !== accountKey,
          ),
        }));

        if (existed) {
          recordAccountJournalEvent(`saved account removed for broker ${brokerId}`, {
            level: 'success',
            accountLogin: login,
          });
        }
      },

      // Updates `lastUsedAt` for `(login, brokerId)` when the user selects or switches to that account.
      touchLastUsed: (login, brokerId) => {
        const accountKey = buildAccountEnvironmentKey(brokerId, login);
        const existed = get().accounts.some(
          (a) => buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey,
        );

        set((state) => ({
          accounts: state.accounts.map((a) =>
            buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey
              ? { ...a, lastUsedAt: Date.now() }
              : a,
          ),
        }));

        if (existed) {
          recordAccountJournalEvent(`saved account selected for broker ${brokerId}`, {
            accountLogin: login,
          });
        }
      },

      // UI: Removes all saved accounts from the store and logs the count in the journal.
      clearAll: () => {
        const count = get().accounts.length;
        set({ accounts: [] });
        if (count > 0) {
          recordAccountJournalEvent(`cleared ${count} saved account${count === 1 ? '' : 's'}`, {
            level: 'success',
          });
        }
      },
    }),
    {
      name: STORAGE_KEY,

      // Corrupt-data tolerant without wiping valid accounts on transient SQLite/OTA lock errors:
      // retries transient native `AsyncStorage.getItem` failures and only clears storage on genuine
      // JSON `SyntaxError`. Pre-hydration writes are buffered until merged hydration completes, and
      // post-hydration writes coalesce off the caller stack via a debounced, latest-only queue.
      storage: {
        getItem: async (name) => {
          let value: string | null = null;
          let readSucceeded = false;
          let lastReadError: unknown = null;
          for (let attempt = 0; attempt <= SAVED_ACCOUNTS_READ_RETRY_DELAYS_MS.length; attempt += 1) {
            try {
              value = await AsyncStorage.getItem(name);
              readSucceeded = true;
              break;
            } catch (error) {
              lastReadError = error;
              if (attempt < SAVED_ACCOUNTS_READ_RETRY_DELAYS_MS.length) {
                await sleepSavedAccountsRetry(SAVED_ACCOUNTS_READ_RETRY_DELAYS_MS[attempt]);
              }
            }
          }

          if (!readSucceeded) {
            hasTransientHydrationReadFailure = true;
            console.error('[SavedAccounts] Transient storage read failure; preserving persisted accounts', lastReadError);
            return null;
          }
          hasTransientHydrationReadFailure = false;
          if (value == null) return null;

          try {
            return JSON.parse(value) as StorageValue<PersistedSavedAccountsState>;
          } catch (error) {
            console.error('[SavedAccounts] Ignoring unreadable persisted accounts', error);
            if (error instanceof SyntaxError) {
              void AsyncStorage.removeItem(name).catch(() => {});
            }
            return null;
          }
        },
        setItem: (name, value) => {
          if (!hasCompletedSavedAccountsHydration) {
            hasDeferredPreHydrationWrite = true;
            return;
          }
          pendingSavedAccountsSnapshots.set(name, value);
          scheduleSavedAccountsWriteFlush();
        },
        removeItem: (name) => {
          pendingSavedAccountsSnapshots.delete(name);
          return enqueueSavedAccountsStorageWrite(() => AsyncStorage.removeItem(name));
        },
      } satisfies PersistStorage<PersistedSavedAccountsState>,

      // Persist only the `accounts` array (excluding transient flags like `hasHydrated`).
      partialize: (state) => ({ accounts: state.accounts }),

      // Normalize persisted accounts, merge with any pre-hydration in-memory updates, and mark `hasHydrated: true`.
      merge: (persistedState, currentState) => ({
        ...currentState,
        accounts: mergeHydratedSavedAccounts(
          normalizeSavedAccountsPersistedState(persistedState).accounts,
          currentState.accounts,
        ),
        hasHydrated: true,
      }),

      // Ensure `hasHydrated` is set to `true` and flush any pre-hydration writes after merging.
      onRehydrateStorage: () => (state) => {
        hasCompletedSavedAccountsHydration = true;
        if (state) {
          (state as SavedAccountsState).hasHydrated = true;
        }
        if (hasDeferredPreHydrationWrite) {
          hasDeferredPreHydrationWrite = false;
          const mergedAccounts = useSavedAccounts.getState().accounts;
          pendingSavedAccountsSnapshots.set(STORAGE_KEY, {
            state: { accounts: mergedAccounts },
            version: 0,
          });
          scheduleSavedAccountsWriteFlush();
        }
      },
    },
  ),
);

/**
 * Awaits initial AsyncStorage rehydration of `useSavedAccounts` (resolving immediately when
 * already hydrated) so post-OTA credential lookups never observe an empty pre-hydration list.
 */
export const awaitSavedAccountsHydrated = async (timeoutMs = 1500): Promise<void> => {
  if (hasTransientHydrationReadFailure && typeof useSavedAccounts.persist?.rehydrate === 'function') {
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        Promise.resolve(useSavedAccounts.persist.rehydrate()).catch(() => undefined),
        new Promise<void>((resolve) => {
          retryTimer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
      }
    }
    return;
  }
  if (useSavedAccounts.getState().hasHydrated || useSavedAccounts.persist?.hasHydrated?.()) {
    return;
  }
  const onFinish = useSavedAccounts.persist?.onFinishHydration;
  if (typeof onFinish !== 'function') {
    return;
  }
  await new Promise<void>((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    unsubscribe = onFinish(() => finish());
    if (useSavedAccounts.getState().hasHydrated || useSavedAccounts.persist?.hasHydrated?.()) {
      finish();
    }
  });
};

/** Awaits any in-flight `savedAccounts` AsyncStorage writes before an OTA runtime reload. */
export async function flushSavedAccountsPersistence(): Promise<void> {
  if (hasDeferredPreHydrationWrite && hasCompletedSavedAccountsHydration) {
    hasDeferredPreHydrationWrite = false;
    const mergedAccounts = useSavedAccounts.getState().accounts;
    pendingSavedAccountsSnapshots.set(STORAGE_KEY, {
      state: { accounts: mergedAccounts },
      version: 0,
    });
  }
  await flushPendingSavedAccountsSnapshots().catch(() => undefined);
  if (pendingSavedAccountsStorageWrites.size === 0) return;
  await Promise.allSettled(Array.from(pendingSavedAccountsStorageWrites));
}

// Encodes an arbitrary string into hex code-points joined by underscores so SecureStore keys contain only `[A-Za-z0-9._-]`.
const encodeCredentialKeyPart = (value: string) =>
  Array.from(value)
    .map((char) => char.codePointAt(0)?.toString(16).padStart(4, '0') ?? '0000')
    .join('_') || 'empty';

// Builds the native-safe SecureStore key for a saved account's master password.
export const makeSavedAccountCredentialKey = (brokerId: string, login: string) =>
  `rtx5_saved_account_pass.${encodeCredentialKeyPart(brokerId)}.${encodeCredentialKeyPart(login)}`;

// Normalized case-insensitive, trimmed SecureStore key so broker-ID case differences
// (e.g. "YoForex" vs "yoforex") or trailing whitespace never orphan saved passwords.
export const makeNormalizedSavedAccountCredentialKey = (brokerId: string, login: string) =>
  makeSavedAccountCredentialKey(brokerId.trim().toLowerCase(), login.trim());

// Shared per-account FIFO queue for serializing password saves, reads, and removals.
const enqueueCredentialOperation = createSavedAccountCredentialQueue();

// Active credential write promises tracked so pre-OTA reload quiesce can flush them cleanly.
const pendingCredentialWrites = new Set<Promise<unknown>>();

const trackCredentialWrite = <T>(promise: Promise<T>): Promise<T> => {
  pendingCredentialWrites.add(promise);
  return promise.finally(() => {
    pendingCredentialWrites.delete(promise);
  });
};

/** Awaits any in-flight saved-account password writes before an OTA runtime reload. */
export async function waitForSavedAccountCredentialWrites(): Promise<void> {
  if (pendingCredentialWrites.size === 0) return;
  await Promise.allSettled(Array.from(pendingCredentialWrites));
}

// In-memory set of `accountKey`s whose passwords were saved during the current runtime session.
const savedCredentialKeys = new Set<string>();

// Persists `password` in SecureStore for `(brokerId, login)` and marks `hasCredentials: true` on the saved account.
export async function setSavedAccountPassword(
  brokerId: string,
  login: string,
  password: string,
): Promise<void> {
  const accountKey = buildAccountEnvironmentKey(brokerId, login);
  await trackCredentialWrite(enqueueCredentialOperation(accountKey, async () => {
    const exactKey = makeSavedAccountCredentialKey(brokerId, login);
    await setSecureItemAsync(makeSavedAccountCredentialKey(brokerId, login), password);
    if (typeof makeNormalizedSavedAccountCredentialKey === 'function') {
      const normalizedKey = makeNormalizedSavedAccountCredentialKey(brokerId, login);
      if (normalizedKey !== exactKey) {
        await setSecureItemAsync(normalizedKey, password).catch(() => undefined);
      }
    }
    savedCredentialKeys.add(accountKey);
    useSavedAccounts.setState((state) => ({
      accounts: state.accounts.map((account) =>
        buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey
          ? { ...account, hasCredentials: true } : account),
    }));
  }));
}

// Reads the saved master password for `(brokerId, login)` from SecureStore, ordered behind any pending write.
// Falls back to the normalized (case-insensitive broker / trimmed login) key and finally the
// remembered `rtx5_saved_login` entry when matching, self-healing the primary per-account key on hit.
// On native platforms, rethrows transient Keychain/Keystore read failures instead of returning `null`,
// so callers never misclassify a transient post-OTA storage error as a missing password and erase it.
export async function getSavedAccountPassword(
  brokerId: string,
  login: string,
): Promise<string | null> {
  const accountKey = buildAccountEnvironmentKey(brokerId, login);
  return enqueueCredentialOperation(accountKey, async () => {
    const isNative = typeof isNativeSecureStoragePlatform === 'function' && isNativeSecureStoragePlatform();
    let nativeReadError: unknown = null;

    const exactKey = makeSavedAccountCredentialKey(brokerId, login);
    let exactValue: string | null = null;
    try {
      exactValue = isNative
        ? await getSecureItemAsync(exactKey, true)
        : await getSecureItemAsync(makeSavedAccountCredentialKey(brokerId, login));
    } catch (error) {
      nativeReadError = error;
    }
    if (exactValue) {
      return exactValue;
    }

    if (typeof makeNormalizedSavedAccountCredentialKey === 'function') {
      const normalizedKey = makeNormalizedSavedAccountCredentialKey(brokerId, login);
      if (normalizedKey !== exactKey) {
        let normalizedValue: string | null = null;
        try {
          normalizedValue = await getSecureItemAsync(normalizedKey, isNative);
        } catch (error) {
          if (nativeReadError === null) nativeReadError = error;
        }
        if (normalizedValue) {
          void setSecureItemAsync(exactKey, normalizedValue).catch(() => undefined);
          return normalizedValue;
        }
      }
    }

    // Legacy mixed-case brokerId fallback: if the account was saved in an earlier version under
    // different brokerId casing (recorded on the `useSavedAccounts` entry), recover from that
    // stored exact key and self-heal both exact & normalized keys.
    if (typeof useSavedAccounts !== 'undefined' && typeof useSavedAccounts.getState === 'function') {
      const storedEntry = useSavedAccounts.getState().accounts.find(
        (account) => buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey,
      );
      if (storedEntry) {
        const storedExactKey = makeSavedAccountCredentialKey(storedEntry.brokerId, storedEntry.login);
        const normalizedKey = typeof makeNormalizedSavedAccountCredentialKey === 'function'
          ? makeNormalizedSavedAccountCredentialKey(brokerId, login)
          : exactKey;
        if (storedExactKey !== exactKey && storedExactKey !== normalizedKey) {
          let storedValue: string | null = null;
          try {
            storedValue = await getSecureItemAsync(storedExactKey, isNative);
          } catch (error) {
            if (nativeReadError === null) nativeReadError = error;
          }
          if (storedValue) {
            void setSecureItemAsync(exactKey, storedValue).catch(() => undefined);
            if (normalizedKey !== exactKey) {
              void setSecureItemAsync(normalizedKey, storedValue).catch(() => undefined);
            }
            return storedValue;
          }
        }
      }
    }

    // Cross-store fallback: if `rtx5_saved_login` holds a remembered password for the
    // exact same `(broker, login)` (case-insensitive broker, trimmed login), reuse and
    // self-heal the per-account key so one-tap switching and autofill never lose it.
    if (typeof readSavedLoginCredentials === 'function') {
      let remembered: Awaited<ReturnType<typeof readSavedLoginCredentials>> = null;
      try {
        remembered = await readSavedLoginCredentials({
          getItem: (key) => getSecureItemAsync(key, isNative),
        });
      } catch (error) {
        if (nativeReadError === null) nativeReadError = error;
      }
      if (
        remembered?.pass
        && buildAccountEnvironmentKey(remembered.broker, remembered.login) === accountKey
      ) {
        void setSecureItemAsync(exactKey, remembered.pass).catch(() => undefined);
        if (typeof makeNormalizedSavedAccountCredentialKey === 'function') {
          const normalizedKey = makeNormalizedSavedAccountCredentialKey(brokerId, login);
          if (normalizedKey !== exactKey) {
            void setSecureItemAsync(normalizedKey, remembered.pass).catch(() => undefined);
          }
        }
        return remembered.pass;
      }
    }

    if (nativeReadError !== null) {
      throw nativeReadError;
    }

    return null;
  });
}

// Deletes the saved master password for `(brokerId, login)` from SecureStore and marks `hasCredentials: false`.
export async function removeSavedAccountPassword(
  brokerId: string,
  login: string,
): Promise<void> {
  const accountKey = buildAccountEnvironmentKey(brokerId, login);
  await enqueueCredentialOperation(accountKey, async () => {
    const exactKey = makeSavedAccountCredentialKey(brokerId, login);
    await removeSecureItemAsync(makeSavedAccountCredentialKey(brokerId, login));
    if (typeof makeNormalizedSavedAccountCredentialKey === 'function') {
      const normalizedKey = makeNormalizedSavedAccountCredentialKey(brokerId, login);
      if (normalizedKey !== exactKey) {
        await removeSecureItemAsync(normalizedKey).catch(() => undefined);
      }
    }
    if (typeof savedCredentialKeys !== 'undefined') {
      savedCredentialKeys.delete(accountKey);
    }

    useSavedAccounts.setState((state) => ({
      accounts: state.accounts.map((account) =>
        buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey
          ? { ...account, hasCredentials: false } : account),
    }));
  });
}

export type ResolvedSavedBrokerCredentials = {
  brokerId: string;
  login: string;
  password: string;
  serverUrl?: string;
  logoUrl?: string;
};

/**
 * Resolves the most relevant saved `(login, password)` pair for a given broker
 * (or across all brokers when `brokerId` is omitted). Checks `rtx5_saved_login`
 * first, then falls back to the most recently used `useSavedAccounts` entry
 * whose password exists in SecureStore.
 */
export async function resolveSavedCredentialsForBroker(
  brokerId?: string | null,
): Promise<ResolvedSavedBrokerCredentials | null> {
  const targetBroker = String(brokerId ?? '').trim().toLowerCase();

  // 1) Check the primary remembered-login SecureStore entry first.
  const remembered = await readSavedLoginCredentials({
    getItem: (key) => getSecureItemAsync(key),
  }).catch(() => null);

  if (
    remembered?.login
    && remembered?.pass
    && (!targetBroker || remembered.broker.trim().toLowerCase() === targetBroker)
  ) {
    return {
      brokerId: remembered.broker || String(brokerId ?? '').trim(),
      login: remembered.login,
      password: remembered.pass,
      ...(remembered.server_url ? { serverUrl: remembered.server_url } : {}),
      ...(remembered.logo_url ? { logoUrl: remembered.logo_url } : {}),
    };
  }

  // 2) Fall back to the per-account SecureStore credentials in `useSavedAccounts`,
  //    awaiting AsyncStorage hydration first so post-OTA login screens never read an empty list.
  await awaitSavedAccountsHydrated();
  const accounts = useSavedAccounts.getState().accounts;
  const candidates = accounts
    .filter((account) => !targetBroker || account.brokerId.trim().toLowerCase() === targetBroker)
    .slice()
    .sort((left, right) => (
      Number(right.hasCredentials) - Number(left.hasCredentials)
      || (right.lastUsedAt || 0) - (left.lastUsedAt || 0)
    ));

  for (const candidate of candidates) {
    const password = await getSavedAccountPassword(candidate.brokerId, candidate.login).catch(() => null);
    if (!password) continue;

    // Self-heal stale `hasCredentials: false` metadata when SecureStore holds a valid password.
    if (!candidate.hasCredentials) {
      const candidateKey = buildAccountEnvironmentKey(candidate.brokerId, candidate.login);
      savedCredentialKeys.add(candidateKey);
      useSavedAccounts.setState((state) => ({
        accounts: state.accounts.map((account) =>
          buildAccountEnvironmentKey(account.brokerId, account.login) === candidateKey
            ? { ...account, hasCredentials: true }
            : account),
      }));
    }

    return {
      brokerId: candidate.brokerId,
      login: candidate.login,
      password,
      ...(candidate.serverUrl ? { serverUrl: candidate.serverUrl } : {}),
      ...(candidate.logoUrl ? { logoUrl: candidate.logoUrl } : {}),
    };
  }

  return null;
}
