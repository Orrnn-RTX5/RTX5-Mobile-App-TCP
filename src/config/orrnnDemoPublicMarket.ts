// =============================================================================
// FILE: src/config/orrnnDemoPublicMarket.ts
//
// WHAT "PUBLIC MARKET" MEANS
//   When nobody is logged in (a "guest"), the app can still show live prices
//   and charts. That data comes from a broker that the user picked from the
//   broker list (the "broker directory"). We call it "public market data".
//   The picked broker and its web addresses are kept in
//   src/state/publicBrokerContext.ts (the "public broker context").
//
// WHAT THIS FILE DOES
//   1. It copies the addresses of the picked broker into simple exported
//      variables, and keeps them up to date whenever the user picks another
//      broker.
//   2. It has one helper, resolveBrokerConnectionWithPublicDemoDefault(),
//      that clears an old, automatically saved guest broker.
//
// WHY THE NAMES SAY "ORRNN_DEMO"
//   In the past, public market data always came from the "Orrnn demo" broker.
//   Now it comes from whichever broker the user picks. The old names were
//   kept so that older chart code, which still imports them, keeps working.
//
// LIVE VALUES ("export let")
//   These variables are made with "export let", not "export const", because
//   this file changes them later. Other files always see the newest value when
//   they read the imported name. So read them at the moment you need them;
//   do not copy them into your own constant when your file loads, or you will
//   keep an old value.
//
// WHO USES IT
//   Chart screens, the live chart preview, the candle hooks, the broker
//   session coordinator and the user preferences store.
//   (src/api/orrnnDemoPublicMarket.ts re-exports this file under another path.)
// =============================================================================

// Compatibility names retained for chart callers; routing is now directory-scoped.
// getPublicBrokerContext() gives the currently picked broker (or null if none).
// subscribePublicBrokerContext(fn) calls fn every time the picked broker changes.
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../state/publicBrokerContext';

// Id of the picked broker, for example 'Nexa'. Empty text when none is picked.
export let ORRNN_DEMO_PUBLIC_BROKER_ID = '';

// The same broker id under an older, second name.
export let ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID = '';

// The server's root address: the market API address without "/api/v2" at the end.
export let ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL = '';

// A name used to keep saved (cached) market data of different brokers apart.
// It looks like 'public-market:Nexa:2' and changes every time the picked
// broker changes, so data from one broker is never shown for another.
// Before any broker is picked it is 'public-market:unselected'.
export let ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE = 'public-market:unselected';

// Address of the market data REST API (it ends with /api/v2).
export let ORRNN_DEMO_PUBLIC_MARKET_API_BASE_URL = '';

// WebSocket address of the live price feed. (A WebSocket is a connection that
// stays open, so the server can push every new price at once.)
export let ORRNN_DEMO_PUBLIC_FEED_WS_URL = '';

// Address used to check whether the live price feed is working.
export let ORRNN_DEMO_PUBLIC_FEED_STATUS_URL = '';

// Copies the current public broker's values into the variables above.
// If no broker is picked (context is null), every value goes back to its
// starting value.
// - "context?.x" gives undefined when context is null instead of crashing.
// - "a ?? b" means "use a, but if a is null or undefined, use b".
function update() {
  // The currently picked broker (null if none).
  const context = getPublicBrokerContext();

  // Set BOTH id names in one line (a = b = value sets b first, then a).
  ORRNN_DEMO_PUBLIC_BROKER_ID = ORRNN_PUBLIC_DEMO_LOGIN_BROKER_ID = context?.brokerId ?? '';

  // Market data REST API address.
  ORRNN_DEMO_PUBLIC_MARKET_API_BASE_URL = context?.apiBase ?? '';

  // Root address: cut "/api/v2" from the END of the API address.
  // Example: 'https://services.example.com/api/v2' -> 'https://services.example.com'
  // (In the pattern, \/ is a "/" character and $ means "at the very end".)
  ORRNN_DEMO_PUBLIC_GATEWAY_BASE_URL = context?.apiBase.replace(/\/api\/v2$/, '') ?? '';

  // Cache name for this broker selection.
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE = context?.cacheNamespace ?? 'public-market:unselected';

  // Live price feed WebSocket address.
  ORRNN_DEMO_PUBLIC_FEED_WS_URL = context?.feedWsBase ?? '';

  // Live price feed status address.
  ORRNN_DEMO_PUBLIC_FEED_STATUS_URL = context?.feedStatusUrl ?? '';
}

// Runs once, when this file is first loaded:
// 1. subscribePublicBrokerContext(update): run update() again every time the
//    picked broker changes. (This listener is never removed; it lives as long
//    as the app.)
// 2. update(): fill in the values right now, so they are correct from the start.
subscribePublicBrokerContext(update); update();

/**
 * Cleans up an old, automatically saved guest broker.
 *
 * Older app versions saved 'orrnn-demo' as the broker for every guest
 * (a "synthetic guest identity"). We no longer trust that value. So:
 * - Not logged in AND the saved broker is exactly 'orrnn-demo'
 *     -> return an empty broker. The user must pick a broker again.
 * - In every other case
 *     -> return the saved broker and server address unchanged.
 *
 * Used by src/state/userPreferences/store.ts when it loads the saved settings.
 */
export function resolveBrokerConnectionWithPublicDemoDefault(input: { brokerId: string; serverUrl: string; isLoggedIn: boolean }) {
  // "condition ? A : B" means "if the condition is true use A, otherwise B".
  // "!input.isLoggedIn" means "not logged in". "&&" means "and".
  return !input.isLoggedIn && input.brokerId === 'orrnn-demo'
    ? { brokerId: '', serverUrl: '' } : { brokerId: input.brokerId, serverUrl: input.serverUrl };
}

