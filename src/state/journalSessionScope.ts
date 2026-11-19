// ============================================================================
// FILE: src/state/journalSessionScope.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Builds a normalized, token-free session scope key (`buildJournalSessionScopeKey`)
//   for the Journal subsystem (server journal cache, local trade latency rows,
//   and latency readout):
//     1. `journalServerUrlFromApiBase(apiBase)`: Normalizes a broker REST API
//        base URL (lowercased, trailing slashes removed, `/api/v2` stripped)
//        into its canonical backend origin.
//     2. `buildJournalSessionScopeKey(session)`: Combines authentication status
//        (`'authenticated'` vs `'anonymous'`), trimmed `accountLogin`,
//        normalized `brokerId`, and normalized backend server origin into a
//        pipe-delimited key (`authenticated|5001|fxtrust|https://...`). Because
//        tokens are excluded, in-place credential refreshes preserve the scope.
// ============================================================================

/**
 * Journal session scope: everything in the Journal (server rows, cache,
 * local trade rows, latency readout) belongs to one scope. It changes only
 * on a committed login/logout, account switch or broker/server switch, and
 * never contains tokens, so token rotation alone keeps the scope.
 */

// Minimal session descriptor required to compute a Journal session scope key.
export type JournalScopeSession = {
  // Numeric or string MT5 account login ID.
  accountLogin?: string | number | null;

  // Broker identifier string.
  brokerId?: string | null;

  /** The broker REST base, e.g. `https://host/api/v2`. */
  apiBase?: string | null;
};

// Coerces `value` to a trimmed, lowercased string with trailing slashes stripped.
const normalizePart = (value: unknown): string =>
  String(value ?? '').trim().replace(/\/+$/, '').toLowerCase();

/** The broker backend origin, i.e. the REST base without its `/api/v2` suffix. */
export function journalServerUrlFromApiBase(apiBase: string | null | undefined): string {
  return normalizePart(apiBase).replace(/\/api\/v2$/, '');
}

// Builds a deterministic `<auth>|<accountLogin>|<brokerId>|<serverOrigin>` scope key for `session`.
export function buildJournalSessionScopeKey(session: JournalScopeSession | null | undefined): string {
  const authenticated = Boolean(session);

  return [
    authenticated ? 'authenticated' : 'anonymous',
    session?.accountLogin === undefined || session?.accountLogin === null ? '' : String(session.accountLogin).trim(),
    normalizePart(session?.brokerId),
    journalServerUrlFromApiBase(session?.apiBase),
  ].join('|');
}
