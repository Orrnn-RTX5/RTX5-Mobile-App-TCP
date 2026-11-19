// =============================================================================
// FILE: src/services/accountEnvironmentSession.ts
//
// WHAT THIS FILE DOES:
//   Resolves and commits the signed-in account's environment classification
//   (`'demo'` or `'real'`) from the singular `/account/{login}` snapshot:
//     1. `beginAccountEnvironmentRefresh(expectedProvenance)`: Issues an
//        ordering token bound to the active broker session provenance so
//        concurrent or older refreshes cannot overwrite newer ones.
//     2. `commitActiveAccountEnvironmentPayload(payload, expectedProvenance, refreshToken)`:
//        Validates session provenance, refresh token ordering, and account login
//        identity before classifying the payload via `resolveAccountEnvironment`.
//     3. `refreshActiveAccountEnvironment(expectedProvenance)`: Fetches the raw
//        account snapshot via `getAccountByIdResult` and commits its classification.
//
// WHAT THIS DOES IN THE UI:
//   - When `commitActiveAccountEnvironmentPayload` resolves `'demo'` or `'real'`,
//     it updates `useUserPreferences` (`mergeAccountEnvironmentForAccount`) and
//     `useSavedAccounts` (`upsertAccount`), which drive the Demo / Real badges
//     and environment ribbons displayed in the Header, Settings, and Accounts
//     screens.
// =============================================================================

// Singular account snapshot fetcher (`GET /account/{login}`).
import { getAccountByIdResult } from '../api/accounts';

// Domain helpers that build scoped account keys, read raw group names, and classify Demo vs Real.
import {
  buildAccountEnvironmentKey,
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironment,
} from '../domain/accountType';

// Active broker session capture and provenance verification helpers.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

// Saved-accounts store used by the Accounts screen UI list.
import { useSavedAccounts } from '../state/savedAccounts';

// User preferences store holding the active account's Demo / Real badge state for the UI.
import { useUserPreferences } from '../state/userPreferences';

// Last-started-wins refresh order tracker and exact login identity reader.
import {
  createAccountEnvironmentRefreshOrder,
  readRawAccountLogin,
  type AccountEnvironmentRefreshOrderToken,
} from './accountEnvironmentRefreshCore';

// Re-export the refresh ordering token type under the session module's public name.
export type AccountEnvironmentRefreshToken = AccountEnvironmentRefreshOrderToken;

// Discriminated union describing the outcome of an account-environment commit or refresh:
//   - `'updated'`: classification succeeded and updated the stores with `accountType` (`'demo'` | `'real'`)
//   - `'unknown'`: payload lacked conclusive Demo/Real evidence; existing classification was preserved
//   - `'stale'`: session provenance or refresh token was superseded before commit
//   - `'invalid-payload'`: payload was not an object or its login did not match the session login
//   - `'no-session'`: no active broker session existed when refresh was requested
//   - `'failed'`: network/API fetch failed while the session and token were still current
export type AccountEnvironmentCommitResult =
  | Readonly<{ status: 'updated'; accountType: Exclude<AccountEnvironment, 'unknown'> }>
  | Readonly<{ status: 'unknown' | 'stale' | 'invalid-payload' | 'no-session' }>
  | Readonly<{ status: 'failed'; error: unknown }>;

// Module-level refresh order tracker shared across all environment refresh callers.
const accountEnvironmentRefreshOrder = createAccountEnvironmentRefreshOrder();

// Safely narrows `value` to a plain object record, returning `null` for primitives, arrays, or throwing proxies.
const asRecord = (value: unknown): Record<string, unknown> | null => {
  try {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
};

// Converts a string or number into a trimmed string; returns `''` for any other type.
const cleanIdentityPart = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Builds a composite owner key from `provenance` that rotates on session epoch or credential changes.
const buildRefreshOwnerKey = (provenance: ActiveBrokerSessionProvenance): string =>
  [
    provenance.cacheNamespace,
    provenance.identity.sessionEpoch,
    provenance.credentialGeneration,
    provenance.credentialIdentity,
  ].join(':');

// Starts a tracked environment refresh for `expectedProvenance`, or returns `null` if `expectedProvenance` is already stale.
export function beginAccountEnvironmentRefresh(
  expectedProvenance: ActiveBrokerSessionProvenance,
): AccountEnvironmentRefreshToken | null {
  // Refuse to issue a token if `expectedProvenance` no longer matches the active session.
  if (!isActiveBrokerSessionProvenanceCurrent(expectedProvenance)) {
    return null;
  }

  // Derive the session owner key and scoped `brokerId:accountLogin` key.
  const ownerKey = buildRefreshOwnerKey(expectedProvenance);
  const accountKey = buildAccountEnvironmentKey(
    expectedProvenance.identity.brokerId,
    expectedProvenance.identity.accountLogin,
  );

  // Issue and return the latest refresh token from `accountEnvironmentRefreshOrder`.
  return accountEnvironmentRefreshOrder.begin(ownerKey, accountKey);
}

// Checks whether `token` (when provided) is still the latest refresh token for `expectedProvenance`.
const isRefreshTokenCurrent = (
  token: AccountEnvironmentRefreshToken | undefined,
  expectedProvenance: ActiveBrokerSessionProvenance,
): boolean => {
  // When no token was supplied, skip token-order enforcement.
  if (!token) return true;

  // Recompute the expected owner and account keys from `expectedProvenance` and verify against the tracker.
  const expectedOwnerKey = buildRefreshOwnerKey(expectedProvenance);
  const expectedAccountKey = buildAccountEnvironmentKey(
    expectedProvenance.identity.brokerId,
    expectedProvenance.identity.accountLogin,
  );

  return accountEnvironmentRefreshOrder.isCurrent(
    token,
    expectedOwnerKey,
    expectedAccountKey,
  );
};

// Validates `payload` against `expectedProvenance` and `refreshToken`, then commits `'demo'` or `'real'` to app state.
export function commitActiveAccountEnvironmentPayload(
  payload: unknown,
  expectedProvenance: ActiveBrokerSessionProvenance,
  refreshToken?: AccountEnvironmentRefreshToken,
): AccountEnvironmentCommitResult {
  // Guard 1: Abort as `'stale'` if the session provenance changed or a newer refresh token was issued.
  if (
    !isActiveBrokerSessionProvenanceCurrent(expectedProvenance) ||
    !isRefreshTokenCurrent(refreshToken, expectedProvenance)
  ) {
    return { status: 'stale' };
  }

  // Guard 2: Require `payload` to be a plain object record.
  const record = asRecord(payload);
  if (!record) {
    return { status: 'invalid-payload' };
  }

  // Guard 3: Verify that the login inside `record` matches `expectedProvenance.identity.accountLogin`.
  const payloadAccountLogin = readRawAccountLogin(record);
  if (
    !payloadAccountLogin ||
    payloadAccountLogin !== cleanIdentityPart(expectedProvenance.identity.accountLogin)
  ) {
    return { status: 'invalid-payload' };
  }

  // Classify the raw account record (`'demo'` | `'real'` | `'unknown'`) and capture the evidence source.
  const environmentEvidence = resolveAccountEnvironment(record, true);
  const resolved = environmentEvidence.accountType;

  // Preserve existing classification when the payload does not conclusively establish `'demo'` or `'real'`.
  if (resolved === 'unknown') {
    return { status: 'unknown' };
  }

  // Build the canonical `brokerId:accountLogin` key for the active account.
  const accountKey = buildAccountEnvironmentKey(
    expectedProvenance.identity.brokerId,
    expectedProvenance.identity.accountLogin,
  );

  // Update the active account's Demo/Real state in `useUserPreferences` so UI badges reflect the authoritative type.
  useUserPreferences.getState().mergeAccountEnvironmentForAccount(
    accountKey,
    resolved,
    environmentEvidence.source,
  );

  // If this account is also stored in `useSavedAccounts`, update its saved card metadata for the Accounts screen UI.
  const savedAccounts = useSavedAccounts.getState();

  // Locate the matching saved account entry by `brokerId` and `login`.
  const saved = savedAccounts.accounts.find(
    (account) =>
      buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey,
  );

  if (saved) {
    // Extract the raw backend group string when present in `record`.
    const group = readRawAccountGroup(record);

    // Upsert the saved account with the resolved `accountType`, `accountEnvironmentSource`, and optional `rawGroup`.
    savedAccounts.upsertAccount({
      ...saved,
      accountType: resolved,
      accountEnvironmentSource: environmentEvidence.source,
      ...(group ? { rawGroup: group } : {}),
    });
  }

  // Return `'updated'` along with the committed `'demo'` or `'real'` accountType.
  return { status: 'updated', accountType: resolved };
}

// Fetches the singular account snapshot for the active session and commits its Demo/Real classification.
export async function refreshActiveAccountEnvironment(
  expectedProvenance?: ActiveBrokerSessionProvenance,
): Promise<AccountEnvironmentCommitResult> {
  // Capture the currently active broker session; return `'no-session'` if logged out.
  const capture = captureActiveBrokerSession();
  if (!capture) {
    return { status: 'no-session' };
  }

  // Use the caller's `expectedProvenance` if provided, or derive it from the captured active session.
  const provenance =
    expectedProvenance ?? getActiveBrokerSessionProvenance(capture.session);

  // Issue a refresh ordering token; return `'stale'` if `provenance` is already outdated.
  const refreshToken = beginAccountEnvironmentRefresh(provenance);
  if (!refreshToken) {
    return { status: 'stale' };
  }

  try {
    // Request the singular `/account/{login}` snapshot and extract its raw response object.
    const { raw } = await getAccountByIdResult(provenance.identity.accountLogin);

    // Validate and commit the classification under `provenance` and `refreshToken`.
    return commitActiveAccountEnvironmentPayload(raw, provenance, refreshToken);
  } catch (error) {
    // If the session or refresh token became stale while the request was in flight, report `'stale'`.
    if (
      !isActiveBrokerSessionProvenanceCurrent(provenance) ||
      !isRefreshTokenCurrent(refreshToken, provenance)
    ) {
      return { status: 'stale' };
    }

    // Otherwise return `'failed'` with the underlying error.
    return { status: 'failed', error };
  }
}
