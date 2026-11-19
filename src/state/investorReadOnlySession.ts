// ============================================================================
// FILE: src/state/investorReadOnlySession.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Provides the pure investor (read-only) selector over `ActiveBrokerSession`
//   (`selectInvestorReadOnly` and `isActiveSessionInvestorReadOnly`) along with
//   the standard title and message constants for read-only account alerts.
//
// WHAT THIS DOES IN THE UI:
//   - `INVESTOR_READ_ONLY_TITLE` and `INVESTOR_READ_ONLY_MESSAGE` are displayed
//     in the native alert dialog (`useInvestorReadOnlySession`) whenever a user
//     signed in with an investor (read-only) password taps a trade action on
//     `TradeScreen`, `OrderTicketScreen`, `ClosePositionScreen`,
//     `BulkOperationScreen`, `ModifyPositionScreen`, or the Chart quick-trade
//     buttons (`ChartTradeButtonsFeature`).
// ============================================================================

/**
 * Pure investor (read-only) selector over the active broker session. The
 * React hook and alert guard live in hooks/useInvestorReadOnlySession.
 */
// Domain predicate that checks whether a session descriptor has `investor === true`.
import { isInvestorReadOnlySession } from '../api/investorSession';

// Active broker session reader and session type.
import {
  getActiveBrokerSession,
  type ActiveBrokerSession,
} from './activeBrokerSession';

// UI: Alert dialog title shown when a read-only investor session attempts to place/modify/close a trade.
export const INVESTOR_READ_ONLY_TITLE = 'Read-Only Account';

// UI: Alert dialog body text explaining why trading is disabled for an investor login.
export const INVESTOR_READ_ONLY_MESSAGE =
  'You are logged in with a read-only (investor) password. Trading is not allowed on this login.';

// Pure selector that returns `true` if `session` is an investor (read-only) login.
export const selectInvestorReadOnly = (
  session: ActiveBrokerSession | null | undefined,
): boolean => isInvestorReadOnlySession(session ? { investor: session.investor } : null);

// Returns `true` if the currently active broker session is logged in with an investor (read-only) password.
export const isActiveSessionInvestorReadOnly = (): boolean =>
  selectInvestorReadOnly(getActiveBrokerSession());
