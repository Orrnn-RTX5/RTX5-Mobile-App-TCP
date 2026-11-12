// =============================================================================
// FILE: brokerSessionCommitAuthorization.ts
//
// WHAT IT DOES
// "Permission tickets" for login attempts. When the user taps Login (or
// Switch account), the app hands out a ticket. Later, when the server has
// answered and the login wants to be saved, the ticket is checked.
//
// RULES
//   - Only the NEWEST ticket is valid. A new ticket makes all older ones invalid.
//   - A ticket can be used only ONCE.
//   - A ticket also stops working if the session changed (logout, switch)
//     after it was handed out.
//   - A ticket can be cancelled (for example when the login screen closes).
//
// WHY
// A slow server answer for an OLD login attempt must never replace a newer
// choice the user made.
// =============================================================================

// A ticket:
//   attemptId            = the ticket's number
//   startingSessionEpoch = the session counter when the ticket was handed out
export type BrokerSessionCommitAuthorization = Readonly<{
  attemptId: number;
  startingSessionEpoch: number;
}>;

// The error thrown when an outdated ticket is used. It has a fixed code, so
// it can be recognised.
export class StaleBrokerSessionCommitError extends Error {
  public readonly code = 'STALE_BROKER_SESSION_COMMIT';

  constructor() {
    super('A newer broker session action replaced this sign-in attempt.');
    this.name = 'StaleBrokerSessionCommitError';
  }
}

// Ticket number counter (it only goes up).
let authorizationSequence = 0;
// The number of the ONE ticket that is valid right now.
let activeAuthorizationId = 0;

// HAND OUT A TICKET. The new ticket becomes the only valid one.
/**
 * Authorizes one user-initiated login/switch operation without changing the
 * currently authenticated route. Issuing a newer authorization immediately
 * makes earlier pending auth responses ineligible to commit.
 */
export const issueBrokerSessionCommitAuthorization = (
  startingSessionEpoch: number,
): BrokerSessionCommitAuthorization => {
  // Next number; it becomes the valid one. A frozen ticket is given back.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;
  return Object.freeze({
    attemptId: activeAuthorizationId,
    startingSessionEpoch,
  });
};

// CANCEL A TICKET.
/** Cancels a still-pending authorization, for example when its screen unmounts. */
export const cancelBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization | null | undefined,
): void => {
  // Only the currently valid ticket can be cancelled. Cancelling an older
  // ticket changes nothing.
  if (!authorization || authorization.attemptId !== activeAuthorizationId) {
    return;
  }
  // Move the "valid" number to an unused number, so no ticket is valid now.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;
};

// USE A TICKET (when the login's turn comes in the queue).
/**
 * Consumes an authorization at coordinator execution time. Both the newest
 * user attempt and the session generation that existed when it started must
 * still match. A successful consume is one-shot.
 */
export const consumeBrokerSessionCommitAuthorization = (
  authorization: BrokerSessionCommitAuthorization,
  currentSessionEpoch: number,
): void => {
  // The ticket must be the valid one AND the session counter must be
  // unchanged. Otherwise: error.
  if (
    authorization.attemptId !== activeAuthorizationId ||
    authorization.startingSessionEpoch !== currentSessionEpoch
  ) {
    throw new StaleBrokerSessionCommitError();
  }

  // Success: move the "valid" number on, so the same ticket can not be used
  // a second time.
  authorizationSequence += 1;
  activeAuthorizationId = authorizationSequence;
};

// Is this error the "outdated ticket" error? It is also recognised by its
// code (useful when the error object was copied).
export const isStaleBrokerSessionCommitError = (
  error: unknown,
): error is StaleBrokerSessionCommitError =>
  error instanceof StaleBrokerSessionCommitError ||
  (
    Boolean(error) &&
    typeof error === 'object' &&
    (error as { code?: unknown }).code === 'STALE_BROKER_SESSION_COMMIT'
  );

// For tests only: reset both counters.
export const __resetBrokerSessionCommitAuthorizationForTests = (): void => {
  authorizationSequence = 0;
  activeAuthorizationId = 0;
};
