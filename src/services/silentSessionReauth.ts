/**
 * ============================================================================
 * FILE: src/services/silentSessionReauth.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * Last-resort silent session recovery when a signed-in user's refresh token
 * has expired or been rotated/evicted (for example after an OTA update, long
 * background period, or backend Redis restart). If the user has saved their
 * account password in hardware-backed SecureStore (`savedAccounts` /
 * `rtx5_saved_login`), silently re-authenticates on the exact verified broker
 * endpoint without ever dropping the user to the Login screen.
 *
 * Safety rules:
 *   - Native only (`Platform.OS !== 'web'`).
 *   - Only uses credentials explicitly stored for the exact active
 *     `(brokerId, accountLogin)` identity.
 *   - Never bypasses 2FA: if the server requests a 2FA challenge, returns null.
 *   - Never switches brokers or uses unverified endpoints: posts strictly to
 *     the active session's verified `session.apiBase`.
 * ============================================================================
 */

import { Platform } from 'react-native';
import { timedFetch } from '../utils/apiLatency';
import { normalizeBrokerRefreshResponse, type NormalizedAuthResponse } from '../api/brokerApi';

export type SilentReauthSessionContext = Readonly<{
  brokerId: string;
  accountLogin: string;
  apiBase: string;
}>;

const SILENT_REAUTH_TIMEOUT_MS = 18000;

/**
 * Attempts a silent `/auth/login` using the active account's saved password in
 * SecureStore. Returns normalized fresh tokens on success, or `null` if no
 * saved password exists, 2FA is required, or authentication fails.
 */
export async function attemptSilentSavedCredentialReauth(
  session: SilentReauthSessionContext,
  signal?: AbortSignal,
): Promise<NormalizedAuthResponse | null> {
  if (Platform.OS === 'web') {
    return null;
  }

  const brokerId = String(session.brokerId ?? '').trim();
  const accountLogin = String(session.accountLogin ?? '').trim();
  const apiBase = String(session.apiBase ?? '').trim();
  if (!brokerId || !accountLogin || !apiBase) {
    return null;
  }

  let savedPassword: string | null = null;
  try {
    const { getSavedAccountPassword } = await import('../state/savedAccounts');
    savedPassword = await getSavedAccountPassword(brokerId, accountLogin);
  } catch {
    return null;
  }

  if (!savedPassword) {
    return null;
  }

  try {
    // Ensure the local loopback TCP bridge points at this exact broker before sending credentials.
    const { switchTcpBroker } = await import('../api/broker');
    await switchTcpBroker({ broker_id: brokerId }, signal).catch(() => undefined);
  } catch {
    // Non-fatal: continue with verified `apiBase`.
  }

  try {
    const response = await timedFetch(
      `${apiBase}/auth/login`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          username: accountLogin,
          password: savedPassword,
          broker_id: brokerId,
        }),
        ...(signal ? { signal } : {}),
      },
      {
        label: 'apiClient.silentReauth',
        method: 'POST',
        endpoint: '/auth/login',
        source: 'auth',
        timeoutMs: SILENT_REAUTH_TIMEOUT_MS,
      },
    );

    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as Record<string, unknown> | null;
    if (!payload || typeof payload !== 'object') {
      return null;
    }

    // Never bypass interactive 2FA challenges.
    if (
      payload.requires_2fa === true ||
      payload.requiresTwoFactor === true ||
      Boolean(payload.challenge_token ?? payload.challengeToken)
    ) {
      return null;
    }

    // Normalize both top-level and nested `{ user: { broker_id, account_login, investor } }` shapes.
    const nestedUser =
      payload.user && typeof payload.user === 'object' && !Array.isArray(payload.user)
        ? (payload.user as Record<string, unknown>)
        : null;
    const mergedPayload: Record<string, unknown> = {
      ...payload,
      ...(payload.broker_id == null && nestedUser?.broker_id != null
        ? { broker_id: nestedUser.broker_id }
        : {}),
      ...(payload.account_login == null && nestedUser?.account_login != null
        ? { account_login: nestedUser.account_login }
        : {}),
      ...(payload.investor == null && nestedUser?.investor != null
        ? { investor: nestedUser.investor }
        : {}),
    };

    return normalizeBrokerRefreshResponse(mergedPayload);
  } catch {
    return null;
  }
}
