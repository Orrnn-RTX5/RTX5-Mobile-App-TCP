// ============================================================================
// FILE: src/api/investorSession.ts
// PURPOSE: Pure helper functions that detect whether an authenticated session
//          is an Investor (read-only) session from login, token-refresh, or
//          `/auth/me` payloads.
//
// WHAT IT DOES IN THE UI:
//   - Determines the read-only investor state (`isInvestorSession`) stored in
//     AuthContext. When true, the UI hides or disables Buy/Sell buttons, Order
//     Tickets, Position Close/Modify actions, Pending Order cancellations, and
//     SL/TP editing across the Trade, Chart, and Watchlist screens because the
//     backend rejects every non-GET trade action with `403 INVESTOR_READ_ONLY`.
// ============================================================================

/**
 * Investor (read-only) sessions: login with `login_type:"investor"`, or a
 * refresh/me response with `investor:true`. Every non-GET call returns
 * `403 INVESTOR_READ_ONLY`, so trading buttons must be hidden.
 *
 * Kept dependency-free so auth/refresh code can use it without import cycles.
 */
export function isInvestorReadOnlySession(
  payload: Readonly<{ login_type?: unknown; loginType?: unknown; investor?: unknown }> | null | undefined,
): boolean {
  // Null or undefined payloads are not investor sessions.
  if (!payload) return false;

  // An explicit boolean `investor: true` flag marks the session as read-only.
  if (payload.investor === true) return true;

  // Normalize `login_type` / `loginType` string and check if it equals `'investor'`.
  const loginType = String(payload.login_type ?? payload.loginType ?? '').trim().toLowerCase();

  return loginType === 'investor';
}

/**
 * Reads an explicit investor verdict from a refresh/me response. Returns
 * undefined when the payload carries neither `investor` nor `login_type`, so a
 * caller keeps the flag it already has.
 */
export function readInvestorSessionFlag(payload: unknown): boolean | undefined {
  // Ignore null, primitive, or array payloads.
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined;
  const root = payload as Record<string, unknown>;

  // If the backend explicitly sent a boolean `investor` property, return it directly.
  if (typeof root.investor === 'boolean') return root.investor;

  // Otherwise check if a non-empty `login_type` or `loginType` string was provided.
  const loginType = root.login_type ?? root.loginType;
  if (typeof loginType === 'string' && loginType.trim()) {
    return isInvestorReadOnlySession(root);
  }

  // Return undefined when neither field is present so existing session state is preserved.
  return undefined;
}
