// =============================================================================
// FILE: selectGuestBroker.ts
//
// WHAT IT DOES
// Runs when the user picks a broker from the broker list (before logging in,
// or to add another account). It makes that broker the "public" broker -
// the broker used while not logged in.
//
// It does NOT log anyone out. An existing login stays as it is; only a
// successful new login can replace it. (A test checks that this file never
// calls the logout function.)
// =============================================================================

// A broker row from the directory that passed the checks.
import type { ValidatedBrokerServer } from '../api/broker';
// Directory lookup, and the helper that points the TCP connection at a broker.
import { getBrokerDirectoryForBroker, switchTcpBroker } from '../api/broker';
// Build / set the "public" broker (the broker picked before login).
import { createPublicBrokerContext, setPublicBrokerContext } from '../state/publicBrokerContext';
// User settings.
import { useUserPreferences } from '../state/userPreferences';
// Who is logged in right now.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';
// Counts the picks. Only the newest pick may finish.
let selection = 0;
// PICK BY ID: look the broker up in the directory, then pick it. Gives back
// false if a newer pick happened meanwhile, or if the caller cancelled
// (isCurrent gives false).
export async function selectGuestBrokerById(brokerId: string, isCurrent: () => boolean = () => true) {
  // This pick's number.
  const attempt = ++selection;
  // Ask the directory (this can take a moment).
  const directory = await getBrokerDirectoryForBroker(brokerId);
  // A newer pick happened, or it was cancelled: stop.
  if (attempt !== selection || !isCurrent()) return false;
  // The broker must be in the directory.
  const record = directory.selectableServers.find(row => row.broker_id === brokerId);
  if (!record) throw new Error('This broker is no longer supported by the current directory.');
  // Pick it.
  return selectGuestBroker(record);
}
// PICK A BROKER ROW.
export async function selectGuestBroker(record: ValidatedBrokerServer) {
  // Check the row first (it throws if unsafe), so a bad row never replaces
  // the current pick.
  createPublicBrokerContext(record); // validate before discarding the previous selection
  // Count this pick; a slower "pick by id" that is still running becomes outdated.
  ++selection;
  // Point the TCP connection at this broker (in the background).
  if (typeof switchTcpBroker === 'function') {
    void switchTcpBroker(record);
  }
  // Public selection cancels the previous auth form and its requests. Only a
  // successful, verified session commit may replace the authenticated account.
  // Make it the current public broker. This also cancels old requests that
  // were made while not logged in.
  setPublicBrokerContext(record);
  // If NOBODY is logged in: clear the saved symbol list and remember this
  // broker in the settings.
  const preferences = useUserPreferences.getState();
  if (!preferences.isLoggedIn && !captureActiveBrokerSession()) {
    preferences.setQuoteSymbols([]); preferences.setHasSetInitialSymbols(false);
    preferences.setBrokerConnection(record.broker_id, '', record.logo_url ?? '');
  }
  // Pick done.
  return true;
}
