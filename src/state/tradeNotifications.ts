// ============================================================================
// FILE: src/state/tradeNotifications.ts
// WHAT THIS FILE DOES:
//   Persists a per-account dictionary (`enabledKeys` keyed by `${brokerId}:${login}`)
//   in AsyncStorage indicating which broker accounts have Trade Notifications
//   enabled, sanitizing any malformed or legacy array-based storage on hydrate.
//
// WHAT THIS DOES IN THE UI:
//   - Drives the "Trade Notifications" toggle switch in the Settings / Accounts UI
//     for each broker account and determines whether trade execution notifications
//     are shown in the UI for that account.
// ============================================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

// Shape of the Zustand store managing per-account trade notification toggles.
type TradeNotificationsState = {
  // UI: Map of `${brokerId}:${login}` keys to `true` for accounts with notifications enabled.
  enabledKeys: Record<string, true>;

  // UI: Enables or disables trade notifications for a specific `${brokerId}:${login}` key.
  setEnabled: (key: string, enabled: boolean) => void;
};

// Subset of `TradeNotificationsState` persisted to AsyncStorage.
type PersistedTradeNotificationsState = Pick<TradeNotificationsState, 'enabledKeys'>;

// AsyncStorage key under which trade notification preferences are stored.
const STORAGE_KEY = 'tradeNotifications';

// Safely narrows an unknown value to a plain object record, returning `{}` for primitives, null, or arrays.
const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

// Normalizes either a legacy `string[]` or a `Record<string, unknown>` into a clean `Record<string, true>`.
const normalizeEnabledKeys = (value: unknown): Record<string, true> => {
  // Support legacy persisted arrays of account keys by converting non-empty strings to `{ [key]: true }`.
  if (Array.isArray(value)) {
    return Object.fromEntries(
      value
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
        .map((key) => [key, true] as const),
    );
  }

  // Filter plain object entries down to non-empty keys whose value is strictly `true`.
  return Object.fromEntries(
    Object.entries(asRecord(value))
      .filter(([key, enabled]) => key.trim().length > 0 && enabled === true)
      .map(([key]) => [key, true] as const),
  );
};

// Sanitizes raw hydrated JSON state into a valid `PersistedTradeNotificationsState`.
const normalizeTradeNotificationsPersistedState = (
  state: unknown,
): PersistedTradeNotificationsState => ({
  enabledKeys: normalizeEnabledKeys(asRecord(state).enabledKeys),
});

// Resilient JSON storage adapter that validates JSON on read and purges corrupted entries.
const tradeNotificationsStorage = createJSONStorage<PersistedTradeNotificationsState>(() => ({
  getItem: async (name) => {
    try {
      // Read the raw JSON string from AsyncStorage.
      const value = await AsyncStorage.getItem(name);
      if (value == null) return null;

      // Validate that the stored string parses as valid JSON before handing it to Zustand persist.
      JSON.parse(value);

      return value;
    } catch (error) {
      // If corrupted JSON is encountered, log the error, remove the bad key, and fall back to defaults.
      console.error('[TradeNotifications] Ignoring unreadable persisted settings', error);
      void AsyncStorage.removeItem(name).catch(() => {});
      return null;
    }
  },

  // Write serialized JSON string to AsyncStorage.
  setItem: (name, value) => AsyncStorage.setItem(name, value),

  // Remove the key from AsyncStorage.
  removeItem: (name) => AsyncStorage.removeItem(name),
}));

// UI: Persisted Zustand store consumed by Settings / Accounts toggle rows and trade notification dispatchers.
export const useTradeNotifications = create<TradeNotificationsState>()(
  persist(
    (set) => ({
      // Default to no accounts having trade notifications enabled until hydrated or toggled.
      enabledKeys: {},

      // UI: Updates `enabledKeys` when the user flips the Trade Notifications switch for an account.
      setEnabled: (key, enabled) =>
        set((state) => {
          if (enabled) {
            // No-op if the key is already enabled to avoid unnecessary re-renders.
            if (state.enabledKeys[key]) return state;

            // Add `[key]: true` immutably.
            return { enabledKeys: { ...state.enabledKeys, [key]: true } };
          }

          // No-op if the key is already disabled.
          if (!state.enabledKeys[key]) return state;

          // Clone the map and delete the disabled key.
          const next = { ...state.enabledKeys };
          delete next[key];

          return { enabledKeys: next };
        }),
    }),
    {
      // Persist under `'tradeNotifications'` in AsyncStorage.
      name: STORAGE_KEY,
      storage: tradeNotificationsStorage,

      // Persist only the `enabledKeys` dictionary (excluding action functions).
      partialize: (state) => ({ enabledKeys: state.enabledKeys }),

      // Normalize hydrated state before merging into the live store.
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...normalizeTradeNotificationsPersistedState(persistedState),
      }),
    },
  ),
);

// Builds the canonical `${brokerId}:${login}` lookup key used in `enabledKeys`.
export function buildTradeNotificationKey(brokerId: string, login: string) {
  return `${brokerId}:${login}`;
}
