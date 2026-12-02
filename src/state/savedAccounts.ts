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

// Import Zustand persistence middleware to hydrate and save metadata to AsyncStorage.
import { createJSONStorage, persist } from 'zustand/middleware';

// Import platform-safe SecureStore wrappers for reading, writing, and deleting account passwords.
import {
  getSecureItemAsync,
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

// Normalizes the persisted Zustand state payload during hydration so corrupt entries are dropped safely.
const normalizeSavedAccountsPersistedState = (state: unknown): Pick<SavedAccountsState, 'accounts'> => {
  const accounts = asRecord(state).accounts;

  return {
    accounts: Array.isArray(accounts)
      ? accounts
          .map(normalizeSavedAccount)
          .filter((account): account is SavedAccount => account !== null)
      : [],
  };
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

        set((state) => {
          const existing = state.accounts.find(
            (a) => buildAccountEnvironmentKey(a.brokerId, a.login) === accountKey,
          );

          const others = state.accounts.filter(
            (a) => buildAccountEnvironmentKey(a.brokerId, a.login) !== accountKey,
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

          return { accounts: [merged, ...others] };
        });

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

      // Corrupt-data tolerant: a malformed persisted blob is cleared and treated
      // as empty rather than throwing during rehydrate (mirrors userPreferences).
      // The inner storage validates the JSON and drops it on parse failure.
      storage: createJSONStorage(() => ({
        getItem: async (name) => {
          try {
            const value = await AsyncStorage.getItem(name);
            if (value == null) return null;
            JSON.parse(value);

            return value;
          } catch (error) {
            console.error('[SavedAccounts] Ignoring unreadable persisted accounts', error);
            void AsyncStorage.removeItem(name).catch(() => {});
            return null;
          }
        },
        setItem: (name, value) => AsyncStorage.setItem(name, value),
        removeItem: (name) => AsyncStorage.removeItem(name),
      })),

      // Persist only the `accounts` array (excluding transient flags like `hasHydrated`).
      partialize: (state) => ({ accounts: state.accounts }),

      // Normalize persisted accounts on merge and mark `hasHydrated: true`.
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...normalizeSavedAccountsPersistedState(persistedState),
        hasHydrated: true,
      }),

      // Ensure `hasHydrated` is set to `true` even when storage was empty.
      onRehydrateStorage: () => (state) => {
        if (state) {
          (state as SavedAccountsState).hasHydrated = true;
        }
      },
    },
  ),
);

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
export async function getSavedAccountPassword(
  brokerId: string,
  login: string,
): Promise<string | null> {
  const accountKey = buildAccountEnvironmentKey(brokerId, login);
  return enqueueCredentialOperation(accountKey, async () => {
    const exactKey = makeSavedAccountCredentialKey(brokerId, login);
    const exactValue = await getSecureItemAsync(makeSavedAccountCredentialKey(brokerId, login));
    if (exactValue) {
      return exactValue;
    }

    if (typeof makeNormalizedSavedAccountCredentialKey === 'function') {
      const normalizedKey = makeNormalizedSavedAccountCredentialKey(brokerId, login);
      if (normalizedKey !== exactKey) {
        const normalizedValue = await getSecureItemAsync(normalizedKey);
        if (normalizedValue) {
          void setSecureItemAsync(exactKey, normalizedValue).catch(() => undefined);
          return normalizedValue;
        }
      }
    }

    // Cross-store fallback: if `rtx5_saved_login` holds a remembered password for the
    // exact same `(broker, login)` (case-insensitive broker, trimmed login), reuse and
    // self-heal the per-account key so one-tap switching and autofill never lose it.
    if (typeof readSavedLoginCredentials === 'function') {
      const remembered = await readSavedLoginCredentials({
        getItem: (key) => getSecureItemAsync(key),
      }).catch(() => null);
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
  //    preferring accounts marked `hasCredentials: true` and most recently used.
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
