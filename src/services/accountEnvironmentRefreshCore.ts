// =============================================================================
// FILE: accountEnvironmentRefreshCore.ts
//
// WHAT IT DOES
// Two small helper tools. They do not depend on the rest of the app, which
// makes them easy to test.
//
//   PART 1 - a "latest request wins" tracker.
//     The app sometimes asks the server "is this account Demo or Real?" several
//     times in a row. Only the NEWEST request may save its answer. An older
//     answer that arrives late is ignored.
//
//   PART 2 - a safe reader for the account login number.
//     It takes the login out of a server reply without changing it in any way.
//
// WORDS USED
//   account environment = whether an account is Demo or Real
//   refresh             = one request that asks the server for that answer
//   token               = a small ticket handed out when a refresh starts; later
//                         it is shown to ask "am I still the newest refresh?"
//   owner               = the login session that started the refresh
//   stale               = old, replaced by something newer; must be ignored
// =============================================================================

// The ticket handed out when a refresh starts.
export type AccountEnvironmentRefreshOrderToken = Readonly<{
  // Which account the refresh is for (broker + login).
  accountKey: string;
  // Which login session started it.
  ownerKey: string;
  // A counter number. A higher number means it started later.
  generation: number;
}>;

// The shape of the tracker. It offers two functions.
export type AccountEnvironmentRefreshOrder = Readonly<{
  // begin: call this when a refresh starts. It gives back a new ticket.
  begin: (
    ownerKey: string,
    accountKey: string,
  ) => AccountEnvironmentRefreshOrderToken;
  // isCurrent: asks "is this ticket still the newest one?" Answer: true or false.
  isCurrent: (
    token: AccountEnvironmentRefreshOrderToken | undefined,
    expectedOwnerKey: string,
    expectedAccountKey: string,
  ) => boolean;
}>;

// Helper: returns the value only if it is a plain object (not empty, not a
// list). Otherwise returns null. The try/catch protects against unusual objects
// that throw an error just by being looked at.
const asRecord = (value: unknown): Record<string, unknown> | null => {
  try {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? value as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
};

// Helper: turns a login value into text WITHOUT changing its meaning.
const readExactIdentity = (value: unknown): string => {
  // Text: keep it as it is, only remove spaces at both ends.
  if (typeof value === 'string') {
    return value.trim();
  }
  // A normal number: turn it into text. ("Not a number" and infinity are refused.)
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  // Anything else (true/false, objects, nothing) counts as "no login".
  return '';
};

// Helper: safely reads one named field from an object.
const readField = (
  record: Record<string, unknown> | null,
  key: string,
): unknown => {
  // No object, so there is nothing to read.
  if (!record) return undefined;
  // Some unusual objects throw an error when a field is read. Catch that and
  // act as if the field is missing.
  try {
    return record[key];
  } catch {
    return undefined;
  }
};

// ---------------------------------------------------------------------------
// PART 1: the "latest request wins" tracker
// ---------------------------------------------------------------------------
// Makes one tracker. Each tracker has its own private memory (the two
// variables just below), so two trackers never mix.
/**
 * Creates an isolated last-started-wins guard for account-environment refreshes.
 *
 * Starting work for another owner or account immediately makes the previous
 * token stale. The generation is monotonic across owner changes, and token
 * identity is checked, so switching A -> B -> A cannot revive A's first token.
 */
export function createAccountEnvironmentRefreshOrder():
  AccountEnvironmentRefreshOrder {
  // A counter that only goes up. Each new refresh gets the next number.
  let latestGeneration = 0;
  // The newest ticket handed out so far. Only this one counts as "current".
  let currentToken: AccountEnvironmentRefreshOrderToken | null = null;

  // Give back the two functions. "freeze" means nobody can change them later.
  return Object.freeze({
    // START A REFRESH: count up, make a new ticket, remember it as the newest.
    begin(
      ownerKey: string,
      accountKey: string,
    ): AccountEnvironmentRefreshOrderToken {
      // Count up by one.
      latestGeneration += 1;
      // Make the new ticket (frozen, so it cannot be edited) and remember it.
      // From this moment every earlier ticket is stale.
      currentToken = Object.freeze({
        accountKey,
        ownerKey,
        generation: latestGeneration,
      });
      // Hand the ticket to the caller.
      return currentToken;
    },

    // CHECK A TICKET. It is current only when ALL four things below are true.
    isCurrent(
      token: AccountEnvironmentRefreshOrderToken | undefined,
      expectedOwnerKey: string,
      expectedAccountKey: string,
    ): boolean {
      // 1) a ticket was actually given,
      // 2) it is the very same ticket object that was handed out last (not a copy),
      // 3) it belongs to the expected login session,
      // 4) it is for the expected account.
      return (
        token !== undefined &&
        token === currentToken &&
        token.ownerKey === expectedOwnerKey &&
        token.accountKey === expectedAccountKey
      );
    },
  });
}

// ---------------------------------------------------------------------------
// PART 2: reading the login from a server reply
// ---------------------------------------------------------------------------
/**
 * Reads the backend's raw account identity without parseInt/Number coercion.
 *
 * Alias priority is root, account, then data. Invalid or blank values are
 * skipped so a valid lower-priority alias can still establish identity.
 */
export function readRawAccountLogin(payload: unknown): string {
  // The reply must be a plain object. If it is not, there is no login.
  const root = asRecord(payload);
  if (!root) return '';

  // The login can be in three places. Look in this order: the reply itself,
  // then its "account" part, then its "data" part.
  const containers = [
    root,
    asRecord(readField(root, 'account')),
    asRecord(readField(root, 'data')),
  ];

  // Go through the three places in that order.
  for (const container of containers) {
    // This place does not exist in the reply: try the next one.
    if (!container) continue;
    // The field can have three different names. Try each of them.
    for (const alias of ['login', 'account_login', 'accountLogin'] as const) {
      // Read the field and turn it into clean text.
      const identity = readExactIdentity(readField(container, alias));
      // The first non-empty value wins. Stop here.
      if (identity) return identity;
    }
  }

  // Looked everywhere and found nothing.
  return '';
}
