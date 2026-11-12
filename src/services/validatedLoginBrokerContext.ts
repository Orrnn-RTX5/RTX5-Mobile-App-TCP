// =============================================================================
// FILE: validatedLoginBrokerContext.ts
//
// WHAT IT DOES
// Before a login is saved, checks that the broker the user picked is STILL
// the current pick and that the session uses exactly its addresses. This
// lets the login skip downloading the broker directory a second time.
//
// RULES (any mismatch throws an error)
//   1. It must be the very same object that is currently picked. A copy with
//      the same values is NOT accepted.
//   2. Broker id and setup version must match exactly.
//   3. Every server address must match exactly.
// =============================================================================

// The session data that is about to be saved.
import type { ActivateBrokerSessionInput } from '../state/activeBrokerSession';
// The "public" broker the user picked, and a check whether a given one is
// still the current pick.
import {
  isPublicBrokerContextCurrent,
  type PublicBrokerContext,
} from '../state/publicBrokerContext';

// Gives back the context when every check passes; otherwise throws.
/** Reuse only the live directory context that authorized this login request. */
export function validateLoginBrokerContext(
  context: PublicBrokerContext,
  session: ActivateBrokerSessionInput,
): PublicBrokerContext {
  // Identity is deliberate: matching persisted fields or a cloned context do
  // not establish directory provenance, even if their generation is current.
  // CHECK 1: still the current pick (the very same object).
  if (!isPublicBrokerContextCurrent(context)) {
    throw new Error('Broker selection changed. Select the broker again before signing in.');
  }
  // CHECK 2: the same broker id and the same setup version.
  if (
    context.brokerId !== session.brokerId ||
    context.configVersion !== session.configVersion
  ) {
    throw new Error('Broker configuration changed. Select the broker again before signing in.');
  }
  // CHECK 3: every address matches: API, price feed, feed status, trade
  // connection (both empty counts as equal) and services domain.
  if (
    context.apiBase !== session.apiBase ||
    context.feedWsBase !== session.feedWsBase ||
    context.feedStatusUrl !== session.feedStatusUrl ||
    (context.endpoints.tradeWsBase ?? '') !== (session.tradeWsBase ?? '') ||
    context.endpoints.servicesDomain !== session.servicesDomain
  ) {
    throw new Error('Trading session endpoints do not match the verified broker context.');
  }
  // All good.
  return context;
}
