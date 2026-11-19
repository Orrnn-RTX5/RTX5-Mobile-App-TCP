/**
 * ============================================================================
 * FILE: quoteSocketDiagnostics.ts  (folder: quotesSocket)
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It makes a socket address safe to print in a log.
 *
 * WHY WE NEED IT
 *   A web address can carry secrets after the question mark, for example a
 *   login token. Logs can be seen by other people (support, crash reports),
 *   so a secret must never be printed. This helper cuts the dangerous part
 *   off before the address is logged.
 *
 * WHO USES THIS FILE
 *   - QuotesWebSocketService (the live price socket), when it logs that it
 *     connected or that a connection failed.
 *
 * HOW IT WORKS (step by step)
 *   1. Find the first question mark or hash sign in the address.
 *   2. Keep only the text before it (the scheme, the host and the path).
 *   3. Run the shared redactor over what is left, as a second safety net.
 *   Example: an address like   wss://host/ws/feed?token=secret#part
 *            is turned into    wss://host/ws/feed
 *
 * WORDS YOU WILL SEE
 *   - URL      : a web address.
 *   - query    : the part of a URL after the question mark.
 *   - fragment : the part of a URL after the hash sign.
 *   - redact   : to hide or remove secret text.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The shared helper that hides secrets (tokens, passwords) inside any text.
import { redactSensitiveString } from '../../../utils/securityRedaction';

// ----------------------------------------------------------------------------
// SECTION 2: MAKE A SOCKET ADDRESS SAFE FOR LOGS
// ----------------------------------------------------------------------------

/**
 * Diagnostics need the selected host/path, never credential-bearing query
 * parameters or fragments. Strip both before applying the shared redactor.
 */
export const redactMarketSocketUrl = (url: string): string => {
  // Look for the first question mark or hash sign. The answer is its position
  // in the text, or -1 when the address has neither of them.
  const queryOrFragmentStart = url.search(/[?#]/);

  // Build the address without the query part and without the fragment part.
  const withoutQuery =
    // Was nothing found?
    queryOrFragmentStart === -1

      // Nothing found: the address is already clean, so keep all of it.
      ? url

      // Something found: keep only the text that comes before it.
      : url.slice(0, queryOrFragmentStart);

  // Last safety step: let the shared redactor hide any secret that may still
  // be left in the text, then give the safe address back to the caller.
  return redactSensitiveString(withoutQuery);
};
