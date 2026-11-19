// =============================================================================
// FILE: src/features/trade/modifyPositionSessionKey.ts
//
// WHAT THIS FILE DOES (in simple words):
// Builds a unique identifier string for the currently active broker/account
// session and decides when a session change should clear the Modify Position
// coordinator's in-progress state.
//
// WHY THIS EXISTS:
// While a user is editing SL/TP on a position, auth tokens may refresh in the
// background without switching accounts — that should NOT interrupt their edit.
// However, if the user switches brokers, server endpoints, accounts, or starts
// a new session epoch (`transition` event), we MUST reset pending edit state so
// edits from Account A never leak into Account B.
//
// WORDS USED:
// - Session epoch: An incrementing number assigned each time a fresh broker
//   session begins (login, account switch, or reconnect reset).
// =============================================================================

import type {
  ActiveBrokerSession,
  ActiveBrokerSessionEvent,
} from '../../state/activeBrokerSession';

type ModifyPositionSessionScope = Pick<
  ActiveBrokerSession,
  'brokerId' | 'apiBase' | 'accountLogin' | 'cacheNamespace' | 'sessionEpoch'
>;

/**
 * Stable ownership for one broker/account activation. Credential refreshes do
 * not change this key; broker, endpoint, account, or epoch transitions do.
 */
export const buildModifyPositionSessionKey = (
  session: ModifyPositionSessionScope,
): string => JSON.stringify([
  session.brokerId,
  session.apiBase,
  session.accountLogin,
  session.cacheNamespace,
  session.sessionEpoch,
]);

export const shouldResetModifyPositionCoordinator = (
  eventType: ActiveBrokerSessionEvent['type'],
): boolean => eventType === 'transition';

export const handleModifyPositionSessionEvent = (
  eventType: ActiveBrokerSessionEvent['type'],
  resetSession: () => void,
): void => {
  if (shouldResetModifyPositionCoordinator(eventType)) {
    resetSession();
  }
};
