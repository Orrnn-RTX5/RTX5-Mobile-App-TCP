// =============================================================================
// FILE: src/services/brokerSessionCommitAuthorization.ts
//
// WHAT THIS FILE DOES:
//   Implements one-shot "permission tickets" (`BrokerSessionCommitAuthorization`)
//   for user-initiated login and account-switch attempts:
//     - `issueBrokerSessionCommitAuthorization(startingSessionEpoch)`: Issues a
//       new ticket and immediately invalidates any earlier pending ticket.
//     - `cancelBrokerSessionCommitAuthorization(authorization)`: Invalidates a
//       still-active ticket (e.g., when a login screen unmounts or is aborted).
//     - `consumeBrokerSessionCommitAuthorization(authorization, currentSessionEpoch)`:
//       Verifies at coordinator queue-execution time that `authorization` is
//       still the latest ticket and that `currentSessionEpoch` matches
//       `startingSessionEpoch`, then consumes it so it can never be reused.
//     - `isStaleBrokerSessionCommitError(error)`: Type guard recognizing
//       `StaleBrokerSessionCommitError`.
// =============================================================================

// Immutable ticket representing one authorized login or account-switch attempt.
export type BrokerSessionCommitAuthorization = Readonly<{
  // Monotonically increasing identifier for this attempt.
  attemptId: number;

  // Active broker session epoch captured when the user initiated the attempt.
  startingSessionEpoch: number;
}>;

// Typed error thrown when a superseded, cancelled, or epoch-mismatched ticket is consumed.
export class StaleBrokerSessionCommitError extends Error {
  // Stable machine-readable error code for cross-module detection.
  public readonly code = 'STALE_BROKER_SESSION_COMMIT';

  constructor() {
    super('A newer broker session action replaced this sign-in attempt.');
    this.name = 'StaleBrokerSessionCommitError';
  }
}

// Monotonically increasing sequence counter for issued and consumed tickets.
let authorizationSequence = 0;

// Identifier of the single currently valid ticket (`0` before any ticket is issued).
let activeAuthorizationId = 0;

/**
 * Authorizes one user-initiated login/switch operation without changing the
 * currently authenticated route. Issuing a newer authorization immediately
 * makes earlier pending auth responses ineligible to commit.
 */
export const issueBrokerSessionCommitAuthorization = (
  startingSessionEpoch: number,
): BrokerSessionCommitAuthorization => {
  // Advance the sequence and set the new value as the sole active `attemptId`.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;

  // Return the frozen authorization ticket bound to `startingSessionEpoch`.
  return Object.freeze({
    attemptId: activeAuthorizationId,
    startingSessionEpoch,
  });
};

/** Cancels a still-pending authorization, for example when its screen unmounts. */
export const cancelBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization | null | undefined,
): void => {
  // Ignore null/undefined tickets or tickets that were already superseded by a newer attempt.
  if (!authorization || authorization.attemptId !== activeAuthorizationId) {
    return;
  }

  // Advance `activeAuthorizationId` past `authorization.attemptId` so the cancelled ticket can never be consumed.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;
};

/**
 * Consumes an authorization at coordinator execution time. Both the newest
 * user attempt and the session generation that existed when it started must
 * still match. A successful consume is one-shot.
 */
export const consumeBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization,
  currentSessionEpoch: number,
): void => {
  // Reject if a newer attempt was issued/cancelled or if the active session epoch changed since the attempt began.
  if (
    authorization.attemptId !== activeAuthorizationId ||
    authorization.startingSessionEpoch !== currentSessionEpoch
  ) {
    throw new StaleBrokerSessionCommitError();
  }

  // Advance `activeAuthorizationId` so this ticket cannot be consumed a second time.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;
};

// Type guard that checks whether `error` is a `StaleBrokerSessionCommitError` instance or carries its `code`.
export const isStaleBrokerSessionCommitError = (
  error: unknown,
): error is StaleBrokerSessionCommitError =>
  error instanceof StaleBrokerSessionCommitError ||
  (
    Boolean(error) &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'STALE_BROKER_SESSION_COMMIT'
  );

// Test-only helper that resets the module-level authorization sequence counters back to zero.
export const __resetBrokerSessionCommitAuthorizationForTests = (): void => {
  authorizationSequence = 0;
  activeAuthorizationId = 0;
};
