// =============================================================================
// FILE: src/services/selectGuestBroker.ts
//
// WHAT THIS FILE DOES:
//   Validates and activates a broker selected from the Brokers picker as the
//   current `PublicBrokerContext` (used by unauthenticated Login / Register
//   flows and Add-Account flows) without disturbing any currently signed-in
//   broker session.
//
// WHAT THIS DOES IN THE UI:
//   - Updates `PublicBrokerContext` so the Login / Register UI targets the
//     newly picked broker's endpoints and branding.
//   - When the user is completely logged out (`!preferences.isLoggedIn && !captureActiveBrokerSession()`),
//     clears `quoteSymbols`, resets `hasSetInitialSymbols` to `false`, and
//     updates `setBrokerConnection` in `useUserPreferences` so the guest Quotes
//     and Login UI switch to the new broker.
// =============================================================================

// Validated broker directory server record type.
import type { ValidatedBrokerServer } from '../api/broker';

// Broker directory lookup and binary TCP target switcher.
import { getBrokerDirectoryForBroker, switchTcpBroker } from '../api/broker';

// Public broker context validator and setter.
import { createPublicBrokerContext, setPublicBrokerContext } from '../state/publicBrokerContext';

// Persisted user preferences store.
import { useUserPreferences } from '../state/userPreferences';

// Active broker session reader used to check whether an authenticated session is currently active.
import { captureActiveBrokerSession } from '../state/activeBrokerSession';

// Monotonic counter ensuring only the latest broker selection attempt can commit.
let selection = 0;

// Looks up `brokerId` in the broker directory and selects it if no newer selection or caller cancellation occurred.
export async function selectGuestBrokerById(brokerId: string, isCurrent: () => boolean = () => true) {
  // Increment and capture the sequence number for this selection attempt.
  const attempt = ++selection;

  // Fetch the directory entry for `brokerId`.
  const directory = await getBrokerDirectoryForBroker(brokerId);

  // Return `false` if a newer selection started while awaiting the directory or if the caller cancelled (`!isCurrent()`).
  if (attempt !== selection || !isCurrent()) return false;

  // Locate the matching broker record in `selectableServers`; throw if no longer supported.
  const record = directory.selectableServers.find(row => row.broker_id === brokerId);
  if (!record) throw new Error('This broker is no longer supported by the current directory.');

  // Delegate to `selectGuestBroker(record)`.
  return selectGuestBroker(record);
}

// Validates `record`, switches the binary TCP target, updates `PublicBrokerContext`, and updates guest preferences when logged out.
export async function selectGuestBroker(record: ValidatedBrokerServer) {
  // Validate `record` first so an invalid or cleartext broker configuration throws before replacing the current selection.
  createPublicBrokerContext(record); // validate before discarding the previous selection

  // Advance `selection` and capture it so any older in-flight
  // `selectGuestBrokerById` call becomes stale.
  const currentSelection = ++selection;

  const preferences = useUserPreferences.getState();
  const isGuestSession = !preferences.isLoggedIn && !captureActiveBrokerSession();

  // Wait (bounded) for the binary TCP client to retarget ONLY for signed-out
  // guests whose quotes/instruments immediately query the loopback bridge once
  // PublicBrokerContext changes. When the user is already signed in (e.g. tapping
  // a broker in Accounts -> + -> Brokers to open the Login/Demo form), switching
  // the live TCP bridge here stalls opening the screen by up to 1500ms and tears
  // down the active account's encrypted TCP sessions before they even submit
  // (`authenticateGuest` switches the TCP bridge right before login/demo submit).
  if (isGuestSession && typeof switchTcpBroker === 'function') {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller && typeof setTimeout === 'function'
      ? setTimeout(() => { try { controller.abort(); } catch { /* ignore abort errors */ } }, 1500)
      : null;
    try {
      await switchTcpBroker(record, controller?.signal);
    } catch {
      // Best effort: a failed or slow bridge switch must not block guest selection.
    } finally {
      if (timer !== null && typeof clearTimeout === 'function') clearTimeout(timer);
    }
  }

  // A newer selection started while awaiting the bridge switch, so this
  // older selection must never overwrite it.
  if (currentSelection !== selection) return false;

  // Public selection cancels the previous auth form and its requests. Only a
  // successful, verified session commit may replace the authenticated account.
  setPublicBrokerContext(record);

  // If no user session is active in preferences or memory, reset guest quote symbols and persist the selected broker in UI preferences.
  const latestPreferences = useUserPreferences.getState();
  if (!latestPreferences.isLoggedIn && !captureActiveBrokerSession()) {
    latestPreferences.setQuoteSymbols([]); latestPreferences.setHasSetInitialSymbols(false);
    latestPreferences.setBrokerConnection(record.broker_id, '', record.logo_url ?? '');
  }

  // Return `true` to indicate the broker selection succeeded.
  return true;
}
