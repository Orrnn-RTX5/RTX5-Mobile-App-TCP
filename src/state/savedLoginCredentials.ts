// ============================================================================
// FILE: src/state/savedLoginCredentials.ts
//
// WHAT THIS FILE DOES:
// Provides `clearSavedLoginPassword`, which removes the saved autofill password
// (`pass`) from the `rtx5_saved_login` SecureStore entry when it belongs to the
// specified `(brokerId, login)`, while preserving the non-secret `broker`,
// `login`, and `server_url` fields.
//
// WHAT THIS DOES IN THE UI:
// - When the user taps "Forget Password" or deletes a saved account's credentials,
//   this prevents the Login screen (`app/login.tsx`) from auto-filling the
//   forgotten password on next visit while still remembering the user's last
//   selected broker and account login ID.
// ============================================================================

// SecureStore key holding the login screen's remembered autofill payload.
export const SAVED_LOGIN_KEY = 'rtx5_saved_login';

// Normalized shape stored under `rtx5_saved_login` in native SecureStore.
export type SavedLoginCredentials = {
  broker: string;
  server_url?: string;
  logo_url?: string;
  login: string;
  pass?: string;
};

// Minimal async key-value storage contract (satisfied by SecureStore adapters).
type SecureLoginStorage = {
  // Reads the raw JSON string for `key`, or `null` if absent.
  getItem: (key: string) => Promise<string | null>;

  // Writes the updated JSON string for `key`.
  setItem: (key: string, value: string) => Promise<void>;
};

const normalizeBroker = (value: unknown): string => String(value ?? '').trim().toLowerCase();
const normalizeLogin = (value: unknown): string => String(value ?? '').trim();

// Tracks in-flight `rtx5_saved_login` SecureStore mutations so `prepareForOtaReload()`
// awaits them before `Updates.reloadAsync()` restarts the JS runtime.
const pendingSavedLoginWrites = new Set<Promise<unknown>>();

const trackSavedLoginWrite = <T>(promise: Promise<T>): Promise<T> => {
  pendingSavedLoginWrites.add(promise);
  return promise.finally(() => {
    pendingSavedLoginWrites.delete(promise);
  });
};

/** Awaits any in-flight `rtx5_saved_login` SecureStore writes before an OTA reload. */
export async function waitForSavedLoginCredentialWrites(): Promise<void> {
  if (pendingSavedLoginWrites.size === 0) return;
  await Promise.allSettled(Array.from(pendingSavedLoginWrites));
}

export function parseSavedLoginCredentials(raw: string | null | undefined): SavedLoginCredentials | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const broker = typeof parsed.broker === 'string' ? parsed.broker.trim() : '';
    const login = typeof parsed.login === 'string' || typeof parsed.login === 'number'
      ? String(parsed.login).trim()
      : '';
    const pass = typeof parsed.pass === 'string' && parsed.pass.length > 0 ? parsed.pass : undefined;
    const serverUrl = typeof parsed.server_url === 'string' && parsed.server_url.trim()
      ? parsed.server_url.trim()
      : undefined;
    const logoUrl = typeof parsed.logo_url === 'string' && parsed.logo_url.trim()
      ? parsed.logo_url.trim()
      : undefined;
    if (!broker && !login && !pass) return null;
    return {
      broker,
      ...(serverUrl ? { server_url: serverUrl } : {}),
      ...(logoUrl ? { logo_url: logoUrl } : {}),
      login,
      ...(pass ? { pass } : {}),
    };
  } catch {
    return null;
  }
}

export async function readSavedLoginCredentials(
  storage: Pick<SecureLoginStorage, 'getItem'>,
): Promise<SavedLoginCredentials | null> {
  const raw = await storage.getItem(SAVED_LOGIN_KEY);
  return parseSavedLoginCredentials(raw);
}

/**
 * Persists remembered login autofill credentials under `rtx5_saved_login`,
 * preserving previously stored `server_url` / `logo_url` when omitted for the same broker.
 */
export async function saveSavedLoginCredentials(
  input: {
    broker: string;
    server_url?: string | null;
    logo_url?: string | null;
    login: string;
    pass: string;
  },
  storage: SecureLoginStorage,
): Promise<void> {
  const broker = input.broker.trim();
  const login = input.login.trim();
  if (!broker || !login || !input.pass) return;

  await trackSavedLoginWrite((async () => {
    let existing: SavedLoginCredentials | null = null;
    try {
      existing = parseSavedLoginCredentials(await storage.getItem(SAVED_LOGIN_KEY));
    } catch {
      existing = null;
    }

    const sameBroker = existing && normalizeBroker(existing.broker) === normalizeBroker(broker);
    const serverUrl = (input.server_url ?? '').trim() || (sameBroker ? existing?.server_url : '') || '';
    const logoUrl = (input.logo_url ?? '').trim() || (sameBroker ? existing?.logo_url : '') || '';

    await storage.setItem(
      SAVED_LOGIN_KEY,
      JSON.stringify({
        broker,
        ...(serverUrl ? { server_url: serverUrl } : {}),
        ...(logoUrl ? { logo_url: logoUrl } : {}),
        login,
        pass: input.pass,
      }),
    );
  })());
}

/**
 * Updates `pass` inside `rtx5_saved_login` after a Master password change when the
 * stored autofill entry matches `(brokerId, login)` (case-insensitive broker, trimmed login).
 */
export async function updateSavedLoginPasswordIfMatching(
  brokerId: string,
  login: string,
  newPassword: string,
  storage: SecureLoginStorage,
): Promise<boolean> {
  if (!brokerId.trim() || !login.trim() || !newPassword) return false;
  return trackSavedLoginWrite((async () => {
    const raw = await storage.getItem(SAVED_LOGIN_KEY);
    if (!raw) return false;
    let saved: unknown;
    try {
      saved = JSON.parse(raw);
    } catch {
      return false;
    }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
    const record = saved as Record<string, unknown>;
    if (
      normalizeBroker(record.broker) !== normalizeBroker(brokerId)
      || normalizeLogin(record.login) !== normalizeLogin(login)
    ) {
      return false;
    }
    await storage.setItem(SAVED_LOGIN_KEY, JSON.stringify({ ...record, pass: newPassword }));
    return true;
  })());
}

/** Forget this account's autofill password while preserving broker/login fields. */
export async function clearSavedLoginPassword(
  brokerId: string,
  login: string,
  storage: SecureLoginStorage,
): Promise<void> {
  await trackSavedLoginWrite((async () => {
    // SecureStore key holding the login screen's last autofill payload.
    const key = 'rtx5_saved_login';

    // Read the current serialized autofill JSON blob.
    const raw = await storage.getItem(key);

    // Nothing to clear if no autofill blob is stored.
    if (!raw) return;

    // Parse the stored JSON payload.
    const saved = JSON.parse(raw);

    // Ignore malformed non-object or array payloads.
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return;

    // Only strip the password if the stored autofill entry belongs to the exact same broker (case-insensitive) and login.
    if (String(saved.broker ?? '').trim().toLowerCase() !== brokerId.trim().toLowerCase()
      || String(saved.login ?? '').trim() !== login.trim()) return;

    // UI: Destructure out `pass` so the Login form's password input is no longer prefilled, keeping broker/login fields intact.
    const { pass: _password, ...withoutPassword } = saved;

    // Persist the sanitized autofill object back to SecureStore.
    await storage.setItem(key, JSON.stringify(withoutPassword));
  })());
}

/**
 * Removes the `rtx5_saved_login` autofill entry ONLY when it belongs to the deleted
 * `(brokerId, login)` account (case-insensitive broker, trimmed login), so deleting one
 * account never removes another saved account's password.
 */
export async function removeSavedLoginCredentialsIfMatching(
  brokerId: string,
  login: string,
  storage: Pick<SecureLoginStorage, 'getItem'> & {
    removeItem: (key: string) => Promise<void>;
  },
): Promise<boolean> {
  const normalizedTargetBroker = normalizeBroker(brokerId);
  const normalizedTargetLogin = normalizeLogin(login);
  if (!normalizedTargetBroker || !normalizedTargetLogin) return false;

  return trackSavedLoginWrite((async () => {
    const raw = await storage.getItem(SAVED_LOGIN_KEY);
    if (!raw) return false;
    const saved = parseSavedLoginCredentials(raw);
    if (!saved) return false;
    if (
      normalizeBroker(saved.broker) !== normalizedTargetBroker
      || normalizeLogin(saved.login) !== normalizedTargetLogin
    ) {
      return false;
    }
    await storage.removeItem(SAVED_LOGIN_KEY);
    return true;
  })());
}
