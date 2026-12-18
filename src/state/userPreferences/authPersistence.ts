// ============================================================================
// FILE: src/state/userPreferences/authPersistence.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Enforces security boundaries for user preference persistence so sensitive
//   authentication tokens (`accessToken`, `refreshToken`, `feed_broker_token`,
//   etc.) are NEVER stored in plain-text AsyncStorage:
//     1. `sanitizePreferenceAuthStorageValue(storageValue)`:
//        - Inspects a persisted Zustand preference envelope (`{ state, version }`).
//        - Extracts the non-sensitive account identity (`id`, `name`, `server`)
//          and any legacy plain-text tokens (`accessToken`, `refreshToken`,
//          `expiresAt`) so they can be migrated once into hardware-backed
//          `SecureStore`.
//        - Deeply strips all sensitive auth keys from the envelope using
//          `isSensitiveAuthKey` and replaces `state.accountDetails` with
//          the stripped `{ id, name, server }` identity.
//     2. `injectRuntimeCredentials(sanitizedStorageValue, bundle, accountIdentity)`:
//        - Re-attaches verified credentials from `SecureStore` into the
//          in-memory hydration object ONLY (never written back to AsyncStorage).
//     3. `failClosedPersistedAuthState(sanitizedStorageValue)`:
//        - If secure credential restoration fails or is incomplete, resets
//          `isLoggedIn` to `false`, clears `accountDetails` to `null`, and
//          resets `accountType`, `accountEnvironmentSource`,
//          `accountEnvironmentKey`, and `isDemoAccount` so the session fails
//          closed into a safe logged-out state.
// ============================================================================

// Type representing the hardware-backed credential bundle stored in SecureStore.
import type { SecureAuthCredentialBundle } from '../secureCredentialBundle';

// Predicate that identifies sensitive auth/token property names requiring redaction.
import { isSensitiveAuthKey } from '../../utils/securityRedaction';

// Convenience alias for an arbitrary key-value object record.
type UnknownRecord = Record<string, unknown>;

// WeakSet tagging snapshots freshly produced by `partializeUserPreferences` so the hot-path
// disk sanitizer can perform an O(1) shallow credential check instead of recursively deep-cloning.
const cleanPartializedPreferenceStates = new WeakSet<object>();

export function markCleanPersistedPreferencesState<T extends object>(state: T): T {
  cleanPartializedPreferenceStates.add(state);
  return state;
}

// Non-sensitive account identity fields safe to persist in plain AsyncStorage.
export type PersistedAccountIdentity = {
  // Broker account login ID (e.g. `'1001'`).
  id: string;

  // Display name of the trader/account holder.
  name: string;

  // Broker server display name (e.g. `'Broker A'`).
  server: string;
};

// Legacy token triple extracted from older plain-text preference blobs for one-time migration.
export type LegacyPreferenceCredentials = {
  // Bearer JWT access token used for authenticated REST/WS requests.
  accessToken: string;

  // Long-lived refresh token used to obtain a new access token when expired.
  refreshToken: string;

  // ISO-8601 timestamp or numeric string indicating when `accessToken` expires.
  expiresAt: string;
};

// Result returned by `sanitizePreferenceAuthStorageValue`.
export type SanitizedPreferenceAuthSnapshot = {
  // Deep-redacted storage envelope safe to write back to AsyncStorage.
  sanitizedStorageValue: UnknownRecord;

  // Non-sensitive `{ id, name, server }` identity, or `null` if no valid account ID was present.
  accountIdentity: PersistedAccountIdentity | null;

  // Trimmed broker identifier associated with the persisted state.
  brokerId: string;

  // Whether `state.isLoggedIn` was `true` in the persisted snapshot.
  shouldRestoreAuthenticatedSession: boolean;

  // Extracted legacy tokens (if present in the raw blob) for migration to SecureStore, else `null`.
  legacyCredentials: LegacyPreferenceCredentials | null;

  // `true` when the raw input contained sensitive keys that were stripped during sanitization.
  containedAuthSecrets: boolean;
};

// Narrowing helper: returns `value` as an `UnknownRecord` if it is a non-null, non-array object, or `{}` otherwise.
const asRecord = (value: unknown): UnknownRecord =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : {};

// Coerces a string or number to a trimmed string; returns `''` for all other types.
const cleanString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Searches `records` in order and returns the first non-empty trimmed string found under any key in `keys`.
const firstString = (records: UnknownRecord[], keys: string[]): string => {
  // Iterate through candidate objects from highest priority to lowest priority.
  for (const record of records) {
    // Check each candidate property name on the current object.
    for (const key of keys) {
      const value = cleanString(record[key]);

      // Return immediately on the first non-empty string value.
      if (value) return value;
    }
  }

  // No matching non-empty string was found across any record/key pair.
  return '';
};

// Recursively clones `value` while omitting every object property whose key matches `isSensitiveAuthKey`.
const stripSensitiveFields = (
  value: unknown,
  tracker?: { removed: boolean },
): unknown => {
  // Recursively sanitize each element of an array.
  if (Array.isArray(value)) {
    return value.map((item) => stripSensitiveFields(item, tracker));
  }

  // Primitives and `null`/`undefined` pass through unchanged.
  if (!value || typeof value !== 'object') {
    return value;
  }

  // Construct a new plain object excluding any key flagged as a sensitive auth secret.
  const next: UnknownRecord = {};
  for (const [key, nestedValue] of Object.entries(value as UnknownRecord)) {
    if (!isSensitiveAuthKey(key)) {
      next[key] = stripSensitiveFields(nestedValue, tracker);
    } else if (tracker) {
      tracker.removed = true;
    }
  }

  return next;
};

// Extracts account identity and legacy tokens from `storageValue`, and returns a secret-free envelope.
export function sanitizePreferenceAuthStorageValue(
  storageValue: unknown,
): SanitizedPreferenceAuthSnapshot {
  // Unwrap the top-level Zustand persist envelope (`{ state, version }`).
  const envelope = asRecord(storageValue);

  // Unwrap the inner `state` object holding persisted user preferences.
  const state = asRecord(envelope.state);

  // Unwrap `state.accountDetails` and any nested `credentials` object.
  const accountDetails = asRecord(state.accountDetails);
  const credentials = asRecord(accountDetails.credentials);

  // Read the account login ID string.
  const accountId = cleanString(accountDetails.id);

  // Build the non-sensitive identity object when an `accountId` exists; fallback name to `Account <id>`.
  const accountIdentity = accountId
    ? {
        id: accountId,
        name: cleanString(accountDetails.name) || `Account ${accountId}`,
        server: cleanString(accountDetails.server),
      }
    : null;

  // Check nested `credentials`, `accountDetails`, and top-level `state` for legacy token fields.
  const credentialSources = [credentials, accountDetails, state];

  // Extract an access token (supporting both camelCase `accessToken` and snake_case `access_token`).
  const accessToken = firstString(credentialSources, ['accessToken', 'access_token']);

  // If an access token was found, package the legacy credential bundle for migration to SecureStore.
  const legacyCredentials = accessToken
    ? {
        accessToken,
        refreshToken: firstString(credentialSources, ['refreshToken', 'refresh_token']),
        expiresAt: firstString(credentialSources, ['expiresAt', 'expires_at']),
      }
    : null;

  // Hot path: if `partializeUserPreferences` already shaped `state` and `envelope` contains only
  // non-sensitive `{ state, version }` keys with a clean `accountDetails`, perform an O(1) shallow
  // verification and avoid recursively deep-cloning the entire preference blob on every save.
  if (
    storageValue !== null &&
    typeof storageValue === 'object' &&
    !Array.isArray(storageValue) &&
    envelope.state !== null &&
    typeof envelope.state === 'object' &&
    cleanPartializedPreferenceStates.has(envelope.state as object) &&
    !legacyCredentials &&
    !('credentials' in accountDetails) &&
    !('credentials' in state) &&
    !('feed_broker_token' in state) &&
    !('accessToken' in state) &&
    !('refreshToken' in state) &&
    !('access_token' in state) &&
    !('refresh_token' in state)
  ) {
    const rawAccountDetails = state.accountDetails;
    const accountDetailsClean =
      rawAccountDetails === null ||
      (typeof rawAccountDetails === 'object' &&
        !Array.isArray(rawAccountDetails) &&
        accountIdentity !== null &&
        Object.keys(rawAccountDetails as UnknownRecord).length === 3 &&
        (rawAccountDetails as UnknownRecord).id === accountIdentity.id &&
        (rawAccountDetails as UnknownRecord).name === accountIdentity.name &&
        (rawAccountDetails as UnknownRecord).server === accountIdentity.server);

    const envelopeKeys = Object.keys(envelope);
    const envelopeClean = envelopeKeys.every((key) => key === 'state' || key === 'version');

    if (accountDetailsClean && envelopeClean) {
      return {
        sanitizedStorageValue: envelope,
        accountIdentity,
        brokerId: cleanString(state.brokerId),
        shouldRestoreAuthenticatedSession: state.isLoggedIn === true,
        legacyCredentials: null,
        containedAuthSecrets: false,
      };
    }
  }

  // Deeply strip all sensitive keys (`credentials`, `accessToken`, `refreshToken`, `feed_broker_token`, etc.)
  // while tracking directly whether any sensitive key was removed (avoids 2 full JSON.stringify calls per save!).
  const stripTracker = { removed: false };
  const sanitizedEnvelope = asRecord(stripSensitiveFields(envelope, stripTracker));
  const sanitizedState = asRecord(sanitizedEnvelope.state);

  // Detect whether replacing `accountDetails` altered its structure (e.g. stripped extra non-identity keys).
  const rawAccountDetails = state.accountDetails;
  let accountDetailsAltered = false;
  if (rawAccountDetails !== null && rawAccountDetails !== undefined) {
    if (!accountIdentity || typeof rawAccountDetails !== 'object' || Array.isArray(rawAccountDetails)) {
      accountDetailsAltered = true;
    } else {
      const rawRecord = rawAccountDetails as UnknownRecord;
      const keys = Object.keys(rawRecord);
      accountDetailsAltered =
        keys.length !== 3 ||
        rawRecord.id !== accountIdentity.id ||
        rawRecord.name !== accountIdentity.name ||
        rawRecord.server !== accountIdentity.server;
    }
  } else if (accountIdentity !== null) {
    accountDetailsAltered = true;
  }

  // Restore the clean, credential-free `accountIdentity` (or `null`) on the sanitized state.
  sanitizedState.accountDetails = accountIdentity;
  sanitizedEnvelope.state = sanitizedState;

  // Return the sanitized envelope along with metadata needed by the hydration pipeline.
  return {
    sanitizedStorageValue: sanitizedEnvelope,
    accountIdentity,
    brokerId: cleanString(state.brokerId),
    shouldRestoreAuthenticatedSession: state.isLoggedIn === true,
    legacyCredentials,

    // O(1) detection of stripped secrets or altered account details with zero JSON.stringify overhead.
    containedAuthSecrets: stripTracker.removed || accountDetailsAltered || Boolean(legacyCredentials),
  };
}

// Injects verified `SecureStore` credentials into a cloned runtime hydration envelope (in-memory only).
export function injectRuntimeCredentials(
  sanitizedStorageValue: UnknownRecord,
  bundle: SecureAuthCredentialBundle,
  accountIdentity: PersistedAccountIdentity,
): UnknownRecord {
  // Clone and re-verify that no stray sensitive fields exist on the base envelope.
  const envelope = asRecord(stripSensitiveFields(sanitizedStorageValue));
  const state = asRecord(envelope.state);

  // Mark the in-memory state as authenticated (`isLoggedIn = true`).
  state.isLoggedIn = true;

  // Attach the account identity together with the runtime credentials loaded from SecureStore.
  state.accountDetails = {
    ...accountIdentity,
    credentials: {
      accessToken: bundle.accessToken,
      refreshToken: bundle.refreshToken,
      expiresAt: bundle.expiresAt,
    },
  };

  envelope.state = state;

  return envelope;
}

// Resets auth and account-environment fields to a safe logged-out state when credential restore fails.
export function failClosedPersistedAuthState(
  sanitizedStorageValue: UnknownRecord,
): UnknownRecord {
  // Clone and strip any sensitive fields from the persisted envelope.
  const envelope = asRecord(stripSensitiveFields(sanitizedStorageValue));
  const state = asRecord(envelope.state);

  // Clear authentication status and account identity so the app boots signed out.
  state.isLoggedIn = false;
  state.accountDetails = null;

  // Reset canonical and derived account environment fields together so no stale Demo/Real badge remains.
  state.accountType = 'unknown';
  state.accountEnvironmentSource = 'unknown';
  state.accountEnvironmentKey = '';
  state.isDemoAccount = false;
  envelope.state = state;

  return envelope;
}
