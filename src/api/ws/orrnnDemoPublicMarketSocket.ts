/**
 * ============================================================================
 * FILE: orrnnDemoPublicMarketSocket.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   It creates the ONE shared "public market socket" object of the app. This
 *   object gives live prices and live candles to a guest: a user who opened
 *   the app and picked a broker, but did not log in.
 *
 * WHY WE NEED IT
 *   All the real work (connect, subscribe, reconnect, read messages) lives in
 *   the class in publicMarketSocketCore.ts. That class does not know about
 *   React Native or about the app's stores, so it can be tested in plain
 *   Node. This file is the "glue": it gives the class the few app-specific
 *   things it needs:
 *     - is the app on screen right now?
 *     - is the user a guest of the chosen broker?
 *     - tell me when the login state or the broker changes,
 *     - tell me when the app goes to the background or comes back,
 *     - how to open a price socket on this device.
 *
 * WHO USES THIS FILE
 *   - src/query/websocket.ts : live price hooks for a guest.
 *   - src/features/quotes/useLiveQuotes.ts and QuotesScreen.tsx : the price
 *     list screen.
 *   - src/features/chart/ChartScreen.native.tsx : the price on the chart.
 *   - src/domain/candles/hooks/useOrrnnDemoPublicCandles.ts : live candles.
 *
 * HOW IT WORKS
 *   1. When this file is first imported, one service object is built.
 *   2. The service starts as active (working) only if the app is on screen.
 *   3. The service calls the helpers below whenever it needs to know about
 *      the app, and it listens to the change events they offer.
 *   4. Screens then subscribe to symbols or candles on this one object.
 *
 * WORDS YOU WILL SEE
 *   - guest      : a user who is not logged in. Guests see public prices only.
 *   - public     : data any user may see without a login.
 *   - broker     : the company whose market data and accounts the app shows.
 *   - AppState   : React Native's report of the app state. The value active
 *                  means the app is on screen; other values mean it is not.
 *   - listener   : a function that is called when something changes.
 *   - unsubscribe: the function you call to stop listening.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// AppState: tells if the app is on screen. Platform: tells which device kind
// this is (android, ios or web).
import { AppState, type AppStateStatus, Platform } from 'react-native';

// The one safe way to open a price feed socket (it fixes the Origin header).
import { createFeedWebSocket } from './feedWebSocket';

// The store with the user's settings: is the user logged in, which broker.
import { useUserPreferences } from '../../state/userPreferences';

// Reads the broker that is currently chosen for public (guest) market data.
import { getPublicBrokerContext } from '../../state/publicBrokerContext';

// The class that does the real socket work.
import { PublicMarketSocketService } from './publicMarketSocketCore';
import { waitForLoopbackBridgeReady } from '../../utils/loopbackBridgeReady';
import { isTimedFetchOtaReloadQuiesced } from '../../utils/apiLatency';

// Pass on the type of a live candle listener, so other files can import it
// from here.
export type { OrrnnDemoPublicCandleListener } from './publicMarketSocketCore';

/**
 * Resolves the next visibility boolean for the public guest market socket on an
 * `AppState` transition:
 * - Android/other platforms: visible strictly when `nextState === 'active'`.
 * - iOS:
 *   - `any -> 'active'`: `true`
 *   - `any -> 'background'`: `false`
 *   - `'active' -> 'inactive'` (transient Face ID / Control Center / notification
 *     overlay while already foreground-active): preserves `previousVisible` (`true`)
 *     so live sockets are not torn down during brief system overlays.
 *   - `'background' -> 'inactive'` (waking from OS suspension — `In Foreground: true,
 *     Is Active: false`): stays `false` until `'active'` actually arrives so the
 *     guest socket never restarts or dials `127.0.0.1:18404` before the Go bridge
 *     finishes rebinding.
 */
export function resolvePublicMarketSocketVisibility(
  nextState: AppStateStatus,
  previousState: AppStateStatus | null | undefined,
  previousVisible: boolean,
  platformOs: string = Platform.OS,
): boolean {
  if (platformOs !== 'ios') {
    return nextState === 'active';
  }
  if (nextState === 'active') {
    return true;
  }
  if (nextState === 'background') {
    return false;
  }
  if (nextState === 'inactive') {
    return previousState === 'background' ? false : previousVisible;
  }
  return false;
}

// ----------------------------------------------------------------------------
// SECTION 2: THE ONE SHARED SERVICE OBJECT
// It is created once when the file is loaded. Every screen uses this object.
// ----------------------------------------------------------------------------

export const orrnnDemoPublicMarketSocket = new PublicMarketSocketService({
  // Start active when the app state is still unknown (empty), active, or on iOS
  // transient 'inactive' (launch/banner/Face ID) matching subscribeVisibility below.
  // In 'background' the service stays quiet.
  initialActive:
    AppState.currentState == null ||
    AppState.currentState === 'active' ||
    (Platform.OS === 'ios' && AppState.currentState === 'inactive'),

  // Answers "is the user a guest of the chosen broker?". It reads the user's
  // settings, and the answer is yes only when the user is NOT logged in AND
  // the public broker that is set up is the same broker the user picked.
  isGuest: () => { const preferences = useUserPreferences.getState(); return !preferences.isLoggedIn && getPublicBrokerContext()?.brokerId === preferences.brokerId; },

  // Lets the service hear about login and broker changes. It listens to the
  // settings store, and it calls the listener only when the login state or
  // the chosen broker really changed (other setting changes are ignored).
  // The store gives back an unsubscribe function, which is returned as is.
  subscribeGuest: listener => useUserPreferences.subscribe((state, previous) => { if (state.isLoggedIn !== previous.isLoggedIn || state.brokerId !== previous.brokerId) listener(); }),

  // Lets the service hear when the app goes to the background or comes back.
  // On iOS, transient `active -> inactive` overlays keep the feed visible,
  // while `background -> inactive` (wake from OS suspension) stays `false`
  // until `'active'` actually arrives so no socket restarts pre-active.
  subscribeVisibility: listener => {
    let previousState: AppStateStatus = AppState.currentState;
    let lastVisible =
      previousState == null ||
      previousState === 'active' ||
      (Platform.OS === 'ios' && previousState === 'inactive');
    const subscription = AppState.addEventListener('change', state => {
      const nextVisible = resolvePublicMarketSocketVisibility(
        state,
        previousState,
        lastVisible,
        Platform.OS,
      );
      previousState = state;
      if (nextVisible === lastVisible) {
        return;
      }
      lastVisible = nextVisible;
      listener(nextVisible);
    });
    return () => subscription.remove();
  },

  // How to open a socket: always through the safe feed socket helper, with
  // the platform name of this device.
  openSocket: socketUrl => createFeedWebSocket(socketUrl, Platform.OS),

  // Wait briefly for embedded loopback `127.0.0.1:18404` bridge rebind on wake.
  // iOS `inactive` must not launch fresh probes while the user swipes home
  // (`RTX5-MOBILE-N`): only probe while AppState is fully `'active'`.
  waitForBridgeReady: (url, shouldContinue) =>
    waitForLoopbackBridgeReady(url, {
      shouldContinue: () =>
        (Platform.OS === 'ios'
          ? AppState.currentState == null || AppState.currentState === 'active'
          : AppState.currentState === 'active') &&
        !isTimedFetchOtaReloadQuiesced() &&
        shouldContinue(),
    }),
});

