/**
 * ============================================================================
 * FILE: candlesSocket/authToken.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   Two small helpers for the candle socket code:
 *     1. Read the login token of the broker session that is active right now.
 *     2. Build one unique text key for one market plus one timeframe.
 *
 * WHY WE NEED IT
 *   1. Some code must know if the user is logged in before it asks the server
 *      for data. The token is read ONLY from the active session, so a token of
 *      an old account or an old login can never be used by mistake.
 *   2. The candle socket keeps a list of the streams the app wants. The key
 *      makes sure one market and one timeframe is stored only once, even when
 *      several screens ask for the same stream.
 *
 * WHO USES THIS FILE
 *   - CandlesWebSocketService.ts in this folder: uses the key helper.
 *   - src/features/chart/DataAnalyzer.ts: a tool for developers only. It uses
 *     the token reader to wait until the user has logged in.
 *
 * HOW IT WORKS (step by step)
 *   1. The token reader takes a snapshot of the active broker session and
 *      returns its access token, or nothing when there is no session.
 *   2. The key helper cleans the symbol and the timeframe into their standard
 *      form and joins them with two colons in between.
 *
 * WORDS YOU WILL SEE
 *   - access token  : a secret text that the server gives after login. It
 *                     proves who we are on every request.
 *   - JWT           : the format of that token ("JSON Web Token").
 *   - session       : one login of one account at one broker.
 *   - normalize     : clean a value into one standard form (for example a
 *                     symbol in upper case).
 *   - deterministic : the same input always gives the same output.
 *   - deduplicate   : make sure the same thing is not stored twice.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Gives a snapshot of the broker session that is active right now (or nothing).
import { captureActiveBrokerSession } from '../../../../state/activeBrokerSession';

// Helpers that clean a market name and a timeframe into their standard form.
import { normalizeSymbol, normalizeTimeframeStrict } from '../../core/candles';

// ----------------------------------------------------------------------------
// SECTION 2: READ THE LOGIN TOKEN
// Note: the older note below speaks of a "preferences store". Today the token
// is read from the active broker session instead (see the code line).
// ----------------------------------------------------------------------------

/**
 * Safely extracts the user's current JWT access token from the Zustand preferences store.
 * Returns null if the user is a guest or the token is unavailable.
 */
export const getStoredAccessToken = (): string | null => {
  // Reading the session should never fail. But if it ever throws an error,
  // the caller must not crash, so we catch it below.
  try {
    // Take a snapshot of the active session and give back its access token.
    // No session (a guest, or nobody logged in) or no token gives null.
    return captureActiveBrokerSession()?.credentials.accessToken ?? null;
  } catch {
    // Something went wrong while reading: act as if there is no token.
    return null;
  }
};

// ----------------------------------------------------------------------------
// SECTION 3: BUILD THE KEY OF ONE STREAM
// ----------------------------------------------------------------------------

/**
 * Generates a unique, deterministic string identifier for a given market symbol and timeframe.
 * Used internally by the WebSocket service to deduplicate active subscriptions.
 */
export const createSubscriptionKey = (symbol: string, tf: string): string => {
  // Turn the timeframe into its standard form (for example M1 or H1).
  // A timeframe that the app does not know gives null.
  const normalizedTimeframe = normalizeTimeframeStrict(tf);

  // Join the cleaned symbol and the cleaned timeframe with two colons between
  // them. An unknown timeframe becomes empty text, so the key keeps its layout.
  return `${normalizeSymbol(symbol)}::${normalizedTimeframe ?? ''}`;
};
