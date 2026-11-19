// ============================================================================
// FILE: accountConnectionStatus.ts
//
// WHAT THIS FILE DOES (in simple words):
// It answers one question: "Is the user REALLY logged in to an account right now?"
// The green "Connected" badge is shown only when the answer is yes.
//
// Having a saved account on the phone is NOT enough. A real login gives us two
// things: an account id and an access token. Both must be present.
//
// USED BY: SettingsScreen.tsx and AccountsScreen.tsx.
// ============================================================================
//
// Import only the TYPE (the shape) of the user preferences store. No code is loaded.
import type { UserPreferencesState } from '../../state/userPreferences/types';

// AccountDetails = the shape of the "accountDetails" object kept in user preferences.
// It holds the account id, name, server and the login tokens. It can also be null.
type AccountDetails = UserPreferencesState['accountDetails'];

// ---- hasAuthenticatedAccountSession ----------------------------------------
// Returns true only when ALL of these are true:
// 1. the app says the user is logged in,
// 2. there is an account id,
// 3. there is an access token.
export function hasAuthenticatedAccountSession(
  // isLoggedIn = the "logged in" flag from the app state.
  isLoggedIn: boolean,

  // accountDetails = details of the current account (can be null when logged out).
  accountDetails: AccountDetails,
): boolean {
  // Read the account id and remove extra spaces.
  // "?." means: if the object is missing, give undefined instead of crashing.
  // A saved account is not enough for the green Connected badge.
  // Show it only after a real login session gives us both login id and token.
  const accountId = accountDetails?.id?.trim();

  // Read the access token (the secret pass the server gives after login) and trim it.
  const accessToken = accountDetails?.credentials?.accessToken?.trim();

  // Final answer: the logged-in flag is on AND both id and token are not empty.
  return isLoggedIn && Boolean(accountId && accessToken);
}
