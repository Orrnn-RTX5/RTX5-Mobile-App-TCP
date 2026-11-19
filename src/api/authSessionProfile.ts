// ============================================================================
// FILE: src/api/authSessionProfile.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Non-blocking post-login profile enrichment for Contract v3.
//   Because `POST /auth/login` in Contract v3 does not return the trader's
//   display `name` or `server_name`, `enrichSignedInAccountProfile` runs in the
//   background right after login (or bootstrap) to fetch:
//   1. `GET /account/{login}` -> extracts `name`
//   2. `GET /broker/config` -> extracts `server_name`
//   Then it verifies the broker session is still current and updates both
//   `useUserPreferences` and `useSavedAccounts`.
//
// IN THE UI:
//   - Updates the signed-in trader's display name and server label on the
//     Settings tab header, Accounts screen active card, and saved account list
//     cards without delaying the login transition.
// ============================================================================

/**
 * Post-login account profile enrichment (backend contract v3).
 *
 * Login no longer returns the account name, server or account type. After the
 * session is committed this module fills in, without blocking login:
 * - name   from GET /account/{login} `name`;
 * - server from GET /broker/config `server_name`, else the directory
 *   `broker_name` the caller already used as its initial label.
 * The account type is committed separately from the same /account/{login}
 * `group` by accountEnvironmentSession (bootstrap or
 * refreshActiveAccountEnvironment); "demo" in the group means demo, and an
 * account without that evidence keeps the login-time "real" fallback.
 *
 * Every failure is swallowed: the login-time fallbacks stay in place.
 */

// Import provenance check to ensure background enrichment never writes after an account switch
import {
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

// Import composite key builder (`brokerId` + `accountLogin`) for matching saved account rows
import { buildAccountEnvironmentKey } from '../domain/accountType';

// Import safe display name reader that verifies the payload belongs to `accountLogin`
import { readAccountDisplayName } from './authSession';

// Input parameters for `enrichSignedInAccountProfile`
export type AccountProfileEnrichmentInput = Readonly<{
  // Session provenance captured when the login/bootstrap started
  provenance: ActiveBrokerSessionProvenance;

  /** Broker id as stored on the saved-account row. */
  brokerId: string;

  // Active trading account login string
  accountLogin: string;

  /**
   * The raw GET /account/{login} payload when the caller already has it (for
   * example from bootstrapApp). When omitted, the account is fetched here.
   */
  accountDetail?: Promise<unknown> | unknown;
}>;

// Returned enrichment values (empty object if nothing changed or session switched)
export type AccountProfileEnrichmentResult = Readonly<{
  name?: string;
  serverName?: string;
}>;

// Runs an async task and swallows any rejection, returning `undefined` on failure
const settle = async <T>(work: () => Promise<T> | T): Promise<T | undefined> => {
  try {
    return await work();
  } catch {
    return undefined;
  }
};

// Fetches `name` and `server_name` in parallel and updates `useUserPreferences` and `useSavedAccounts`
export async function enrichSignedInAccountProfile(
  input: AccountProfileEnrichmentInput,
): Promise<AccountProfileEnrichmentResult> {
  // Fetch `/account/{login}` (or await caller-supplied promise) and `/broker/config` concurrently
  const [accountDetail, brokerConfig] = await Promise.all([
    settle(async () => {
      if (input.accountDetail !== undefined) return input.accountDetail;
      const { getAccountByIdResult } = await import('./accounts');
      return (await getAccountByIdResult(input.accountLogin)).raw;
    }),
    settle(async () => {
      const { getBrokerConfig } = await import('./broker');
      return getBrokerConfig();
    }),
  ]);

  // Abort if the user switched accounts or logged out while awaiting the network
  if (!isActiveBrokerSessionProvenanceCurrent(input.provenance)) return {};

  // Extract the account holder's `name` (only if the payload matches `input.accountLogin`)
  const name = readAccountDisplayName(accountDetail, input.accountLogin);

  // Extract `server_name` from `/broker/config`
  const serverNameRaw = (brokerConfig as { server_name?: unknown } | undefined)?.server_name;
  const serverName = typeof serverNameRaw === 'string' ? serverNameRaw.trim() : '';

  // Nothing to update if both fields were absent
  if (!name && !serverName) return {};

  // Build partial update object for the stores
  const updates = {
    ...(name ? { name } : {}),
    ...(serverName ? { server: serverName } : {}),
  };

  // Dynamically import state stores to avoid circular dependencies
  const { useUserPreferences } = await import('../state/userPreferences');
  const { useSavedAccounts } = await import('../state/savedAccounts');

  // Re-verify session provenance after dynamic imports
  if (!isActiveBrokerSessionProvenanceCurrent(input.provenance)) return {};

  // Update the active account header details in `useUserPreferences`
  const preferences = useUserPreferences.getState();
  if (String(preferences.accountDetails?.id ?? '').trim() === input.accountLogin) {
    preferences.updateAccountDetails(updates);
  }

  // Update the corresponding saved account row in `useSavedAccounts`
  const accountKey = buildAccountEnvironmentKey(input.brokerId, input.accountLogin);
  const savedAccounts = useSavedAccounts.getState();
  const saved = savedAccounts.accounts.find(
    (account) => buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey,
  );

  if (saved) {
    savedAccounts.upsertAccount({ ...saved, ...updates });
  }

  // Return frozen summary of enriched fields
  return Object.freeze({
    ...(name ? { name } : {}),
    ...(serverName ? { serverName } : {}),
  });
}
