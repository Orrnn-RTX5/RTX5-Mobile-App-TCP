// =================================================================================================
// FILE: marketOrderFeedback.ts
//
// WHAT THIS FILE DOES (in simple words)
// It answers one small question: "Is this order result still for the account and login session the
// user is looking at right now?"
//
// WHY IT IS NEEDED
// When an order finishes, the app wants to show a result message. But the user may have logged out
// or switched to another account while the order was running. In that case the old result must NOT
// be shown.
//
// HOW IT WORKS
// Every login session of one account has a text label called "cacheNamespace". A normal token
// refresh keeps the same label. A logout, an account switch, or a new login gives a new label. So
// comparing labels tells us if the session is still the same.
// =================================================================================================

// Gives a snapshot of who is logged in right now (broker, account, session label).
import { captureActiveBrokerSessionOwnerStamp } from '../../state/activeBrokerSession';

// Input: the session label that was saved when the order was sent.
// Output: true = still the same session, safe to show the result. false = the session changed, hide
// the result.
/** UI-only fence after the market API has validated its response owner.
 * A causal token refresh preserves the account/session namespace. Account
 * switches and new login epochs never do. Transport validation stays strict.
 */
export function isMarketOrderFeedbackCurrent(cacheNamespace: string): boolean {
  // True only when (1) a label was given and (2) the label of the session that is active right now
  // is exactly the same. The "?." part means: when nobody is logged in, the comparison simply gives
  // false.
  return Boolean(cacheNamespace && captureActiveBrokerSessionOwnerStamp()?.cacheNamespace === cacheNamespace);
}
