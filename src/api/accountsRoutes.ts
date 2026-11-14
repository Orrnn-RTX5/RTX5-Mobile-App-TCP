// ============================================================================
// FILE: src/api/accountsRoutes.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Builds the URL paths for single-account REST endpoints in Contract v3:
//   - `buildAccountDetailPath(login)` -> `/account/{login}`
//   - `buildAccountMetricsPath(login)` -> `/account/{login}/metrics`
//   (`GET /accounts` is intentionally not exported because Contract v3 returns
//   403 Forbidden for trader sessions.)
// ============================================================================

/**
 * Contract v3: the trader's account is the session `account_login`; read it
 * with `GET /account/{login}`. `GET /accounts` returns 403 for traders and
 * must not be called, so no list path is exported.
 */
// Builds the URL-encoded path for fetching a single account's summary/details
export function buildAccountDetailPath(login: number | string): string {
  return `/account/${encodeURIComponent(String(login))}`;
}

// Builds the URL-encoded path for fetching a single account's live metrics snapshot
export function buildAccountMetricsPath(login: number | string): string {
  return `/account/${encodeURIComponent(String(login))}/metrics`;
}
