// =============================================================================
// FILE: accountEnvironmentSession.ts
//
// WHAT IT DOES
// Finds out whether the logged-in account is a DEMO or a REAL account, and
// saves that answer in the app.
//
// HOW IT WORKS
//   1. Ask the server for the details of the account.
//   2. Read the account type (Demo / Real) from the reply.
//   3. Before saving, check that the user is still logged into the SAME account
//      and that no newer check has started. If anything changed, the answer is
//      thrown away.
//   4. Save the answer in two places: the user settings and the list of saved
//      accounts.
//
// WORDS USED
//   account environment = Demo or Real
//   provenance = a stamp that says exactly which login session some work belongs
//                to (broker, account, and counters that change on every login)
//   payload    = the raw data the server sent back
//   stale      = belongs to an old session or an older request; must be ignored
//   commit     = actually save the answer
//
// NOTE: tests read this file as plain text and look for exact code lines (and
// for certain words that must NOT appear). Renaming things here can fail them.
// =============================================================================

// Asks the server for the details of one account.
import { getAccountByIdResult } from '../api/accounts';
// Tools that work out Demo / Real from server data and build account labels.
import {
  buildAccountEnvironmentKey,
  readRawAccountGroup,
  resolveAccountEnvironment,
  type AccountEnvironment,
} from '../domain/accountType';
// Tools that tell which login session is active right now.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';
// The list of accounts the user has saved on this phone.
import { useSavedAccounts } from '../state/savedAccounts';
// The user settings store. It also holds the current account type.
import { useUserPreferences } from '../state/userPreferences';
// The "latest request wins" tracker and the safe login reader.
import {
  createAccountEnvironmentRefreshOrder,
  readRawAccountLogin,
  type AccountEnvironmentRefreshOrderToken,
} from './accountEnvironmentRefreshCore';

// The ticket for one refresh. Same as the tracker's ticket, with a shorter name.
export type AccountEnvironmentRefreshToken = AccountEnvironmentRefreshOrderToken;

// The possible results of trying to save an account type:
//   updated         = saved; also tells which type it is (demo or real)
//   unknown         = the reply did not say clearly; nothing was saved
//   stale           = the session changed or a newer refresh started; nothing saved
//   invalid-payload = the reply was unusable or was about another account
//   no-session      = nobody is logged in
//   failed          = the request itself failed; the error is included
export type AccountEnvironmentCommitResult =
  | Readonly<{ status: 'updated'; accountType: Exclude<AccountEnvironment, 'unknown'> }>
  | Readonly<{ status: 'unknown' | 'stale' | 'invalid-payload' | 'no-session' }>
  | Readonly<{ status: 'failed'; error: unknown }>;

// One shared tracker for the whole app. It remembers the newest refresh.
const accountEnvironmentRefreshOrder = createAccountEnvironmentRefreshOrder();

// Helper: returns the value only if it is a plain object, otherwise null.
const asRecord = (value: unknown): Record<string, unknown> | null => {
  try {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
};

// Helper: text or a number becomes trimmed text. Anything else becomes empty text.
const cleanIdentityPart = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number'
    ? String(value).trim()
    : '';

// Helper: builds one text label for the login session. When the user logs out,
// switches account or receives new login tokens, this label changes.
const buildRefreshOwnerKey = (provenance: ActiveBrokerSessionProvenance): string =>
  [
    provenance.cacheNamespace,
    provenance.identity.sessionEpoch,
    provenance.credentialGeneration,
    provenance.credentialIdentity,
  ].join(':');

// START A REFRESH. Gives back a ticket, or null when the given session is no
// longer the active one.
export function beginAccountEnvironmentRefresh(
  expectedProvenance: ActiveBrokerSessionProvenance,
): AccountEnvironmentRefreshToken | null {
  // The session we were asked about is already old: do not start.
  if (!isActiveBrokerSessionProvenanceCurrent(expectedProvenance)) {
    return null;
  }

  // Label for the session.
  const ownerKey = buildRefreshOwnerKey(expectedProvenance);
  // Label for the account (broker + login).
  const accountKey = buildAccountEnvironmentKey(
    expectedProvenance.identity.brokerId,
    expectedProvenance.identity.accountLogin,
  );
  // Register this refresh as the newest one and hand back its ticket.
  return accountEnvironmentRefreshOrder.begin(ownerKey, accountKey);
}

// Helper: is this ticket still the newest refresh for this session and account?
const isRefreshTokenCurrent = (
  token: AccountEnvironmentRefreshToken | undefined,
  expectedProvenance: ActiveBrokerSessionProvenance,
): boolean => {
  // No ticket given means the caller does not use ordering: allow it.
  if (!token) return true;
  // Build the same two labels again and ask the tracker.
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

// SAVE THE ANSWER. Takes a server reply and, if every check passes, saves the
// account type. Each "return" below gives one of the results listed above.
export function commitActiveAccountEnvironmentPayload(
  payload: unknown,
  expectedProvenance: ActiveBrokerSessionProvenance,
  refreshToken?: AccountEnvironmentRefreshToken,
): AccountEnvironmentCommitResult {
  // CHECK 1: still the same session, and still the newest refresh? If not, stop.
  if (
    !isActiveBrokerSessionProvenanceCurrent(expectedProvenance) ||
    !isRefreshTokenCurrent(refreshToken, expectedProvenance)
  ) {
    return { status: 'stale' };
  }

  // CHECK 2: the reply must be a plain object.
  const record = asRecord(payload);
  if (!record) {
    return { status: 'invalid-payload' };
  }

  // CHECK 3: the reply must be about OUR account. The login inside the reply is
  // compared with the login of the session.
  const payloadAccountLogin = readRawAccountLogin(record);
  if (
    !payloadAccountLogin ||
    payloadAccountLogin !== cleanIdentityPart(expectedProvenance.identity.accountLogin)
  ) {
    return { status: 'invalid-payload' };
  }

  // Work out Demo or Real from the reply. The result also says where the answer
  // came from (its "source").
  const environmentEvidence = resolveAccountEnvironment(record, true);
  const resolved = environmentEvidence.accountType;
  // The reply did not make it clear: keep whatever was saved before.
  if (resolved === 'unknown') {
    return { status: 'unknown' };
  }

  // Label for this account (broker + login).
  const accountKey = buildAccountEnvironmentKey(
    expectedProvenance.identity.brokerId,
    expectedProvenance.identity.accountLogin,
  );
  // SAVE 1: write the account type into the user settings.
  useUserPreferences.getState().mergeAccountEnvironmentForAccount(
    accountKey,
    resolved,
    environmentEvidence.source,
  );

  // SAVE 2: update the same account in the saved-accounts list, if it is there.
  const savedAccounts = useSavedAccounts.getState();
  // Find the saved account with the same broker and login.
  const saved = savedAccounts.accounts.find(
    (account) =>
      buildAccountEnvironmentKey(account.brokerId, account.login) === accountKey,
  );
  if (saved) {
    // The account's group name from the reply, if the reply has one.
    const group = readRawAccountGroup(record);
    // Write the saved account back with the new type. Everything else stays as it
    // was; the group name is replaced only when the reply had one.
    savedAccounts.upsertAccount({
      ...saved,
      accountType: resolved,
      accountEnvironmentSource: environmentEvidence.source,
      ...(group ? { rawGroup: group } : {}),
    });
  }

  // Done: report success and the type.
  return { status: 'updated', accountType: resolved };
}

// THE WHOLE JOB IN ONE CALL: ask the server, then save the answer.
// Used when the app wants to check the account type again.
export async function refreshActiveAccountEnvironment(
  expectedProvenance?: ActiveBrokerSessionProvenance,
): Promise<AccountEnvironmentCommitResult> {
  // Who is logged in right now? If nobody is, stop.
  const capture = captureActiveBrokerSession();
  if (!capture) {
    return { status: 'no-session' };
  }

  // Use the session the caller named, or else the active one.
  const provenance =
    expectedProvenance ?? getActiveBrokerSessionProvenance(capture.session);
  // Register this refresh as the newest. Null means the session is already old.
  const refreshToken = beginAccountEnvironmentRefresh(provenance);
  if (!refreshToken) {
    return { status: 'stale' };
  }

  try {
    // Ask the server for the account. "raw" is the reply exactly as it was sent.
    const { raw } = await getAccountByIdResult(provenance.identity.accountLogin);
    // Run the checks and save.
    return commitActiveAccountEnvironmentPayload(raw, provenance, refreshToken);
  } catch (error) {
    // The request failed. If the session changed while waiting, the failure does
    // not matter any more: report "stale".
    if (
      !isActiveBrokerSessionProvenanceCurrent(provenance) ||
      !isRefreshTokenCurrent(refreshToken, provenance)
    ) {
      return { status: 'stale' };
    }
    // Otherwise report the real failure together with its error.
    return { status: 'failed', error };
  }
}
