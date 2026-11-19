// =============================================================================
// FILE: src/services/validatedLoginBrokerContext.ts
//
// WHAT THIS FILE DOES:
//   Verifies before committing an interactive login (`commitBrokerSession`)
//   that the `PublicBrokerContext` captured when the login request started is
//   still the exact active public broker selection and that every routing
//   endpoint on `session` matches it:
//     1. Object reference identity check (`isPublicBrokerContextCurrent(context)`).
//     2. Exact `brokerId` and `configVersion` equality.
//     3. Exact endpoint equality (`apiBase`, `feedWsBase`, `feedStatusUrl`,
//        `tradeWsBase`, and `servicesDomain`).
//   This allows interactive login commits to reuse the already-verified
//   in-memory broker context without re-fetching the broker directory over the
//   network.
// =============================================================================

// Input session routing structure passed to `activateBrokerSession`.
import type { ActivateBrokerSessionInput } from '../state/activeBrokerSession';

// Reference-identity check and type for the currently selected `PublicBrokerContext`.
import {
  isPublicBrokerContextCurrent,
  type PublicBrokerContext,
} from '../state/publicBrokerContext';

/** Reuse only the live directory context that authorized this login request. */
export function validateLoginBrokerContext(
  context: PublicBrokerContext,
  session: ActivateBrokerSessionInput,
): PublicBrokerContext {
  // Identity is deliberate: matching persisted fields or a cloned context do
  // not establish directory provenance, even if their generation is current.
  if (!isPublicBrokerContextCurrent(context)) {
    throw new Error('Broker selection changed. Select the broker again before signing in.');
  }

  // Verify exact `brokerId` and `configVersion` equality.
  if (
    context.brokerId !== session.brokerId ||
    context.configVersion !== session.configVersion
  ) {
    throw new Error('Broker configuration changed. Select the broker again before signing in.');
  }

  // Verify every normalized endpoint URL and `servicesDomain` matches `context`.
  if (
    context.apiBase !== session.apiBase ||
    context.feedWsBase !== session.feedWsBase ||
    context.feedStatusUrl !== session.feedStatusUrl ||
    (context.endpoints.tradeWsBase ?? '') !== (session.tradeWsBase ?? '') ||
    context.endpoints.servicesDomain !== session.servicesDomain
  ) {
    throw new Error('Trading session endpoints do not match the verified broker context.');
  }

  // Return the verified `PublicBrokerContext`.
  return context;
}
