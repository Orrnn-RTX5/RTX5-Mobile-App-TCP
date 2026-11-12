/**
 * ============================================================================
 * FILE: socketClosePolicy.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   When a WebSocket closes, the server sends a small number called the
 *   "close code". The number tells us WHY the connection was closed.
 *   This file answers one question: "Did the server close the connection
 *   because our login is no longer accepted?"
 *
 * WHY WE NEED IT
 *   Most closes are network problems. For those the app simply connects
 *   again. But if the server says "your login is not valid", connecting
 *   again with the same login can never work. It would only repeat the same
 *   failure in a loop. So for these special codes the sockets stop retrying
 *   and wait for fresh credentials or a new login.
 *
 * WHO USES THIS FILE
 *   - the account socket (accountSocket.ts)
 *   - the legacy trading socket (socket.ts)
 *   - BrokerRealtimeService (the main trading socket)
 *   - CandlesWebSocketService (the chart candle socket)
 *
 * HOW IT WORKS (step by step)
 *   1. A fixed list holds the close codes that mean "login rejected".
 *   2. One small function checks if a given code is in that list.
 *
 * WORDS YOU WILL SEE
 *   - close code     : the number a WebSocket gives when it closes.
 *   - authentication : proving who you are (the login / access token).
 *   - Set            : a list without duplicates that is fast to search.
 */

// ----------------------------------------------------------------------------
// SECTION 1: THE CLOSE CODES THAT MEAN "LOGIN REJECTED"
// ----------------------------------------------------------------------------

// The list of close codes that mean the server refused our login:
//   1008 = standard WebSocket code "policy violation"
//   4001 = app code "not authorised"
//   4401 = app code that copies the web error 401 (not logged in)
//   4403 = app code that copies the web error 403 (not allowed)
const AUTH_FAILURE_CLOSE_CODES = new Set([1008, 4001, 4401, 4403]);

// ----------------------------------------------------------------------------
// SECTION 2: THE CHECK
// ----------------------------------------------------------------------------

/** Authentication close codes require refreshed credentials or a new login. */
export const isSocketAuthenticationFailure = (code: unknown): boolean =>
  // The answer is true only when the code is a real number AND it is in the
  // list above. A missing code or a text value gives false (keep retrying).
  typeof code === 'number' && AUTH_FAILURE_CLOSE_CODES.has(code);
