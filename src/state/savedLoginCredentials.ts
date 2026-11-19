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

// Minimal async key-value storage contract (satisfied by SecureStore adapters).
type SecureLoginStorage = {
  // Reads the raw JSON string for `key`, or `null` if absent.
  getItem: (key: string) => Promise<string | null>;

  // Writes the updated JSON string for `key`.
  setItem: (key: string, value: string) => Promise<void>;
};

/** Forget this account's autofill password while preserving broker/login fields. */
export async function clearSavedLoginPassword(
  brokerId: string,
  login: string,
  storage: SecureLoginStorage,
): Promise<void> {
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
}
