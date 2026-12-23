/**
 * ============================================================================
 * FILE: candlesSocket/CandlesWebSocketService.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the chart candle socket. A WebSocket is a connection to the
 *   server that stays open, so the server can push news to the phone at any
 *   time. Through this socket the app tells the broker server: "please send
 *   me live candles for this market and this timeframe". Every candle that
 *   comes back is checked and then handed to the live candle engine (the part
 *   of the app that keeps the candle lists of the chart). When the list of
 *   the engine changes, this service tells its listeners what changed.
 *
 * WHY WE NEED IT
 *   A chart needs its newest candle to move in real time. This service owns
 *   the one connection used for server candles, keeps it alive (it connects
 *   again after a drop), and makes sure a candle can only reach the chart
 *   when it belongs to the broker, account and login that are active now.
 *
 * IMPORTANT (how it is used today)
 *   Today the chart builds its live candles from the quote feed socket (see
 *   the folder src/api/ws/quotesSocket). At the moment no screen asks this
 *   service for a candle stream, so its socket normally stays closed: it only
 *   opens while at least one stream is wanted. The service object is still
 *   created at start-up, and it is paused, woken up and shut down together
 *   with the other sockets, so it is ready when a stream is asked for.
 *
 * WHO USES THIS FILE
 *   - candlesSocket/index.ts : creates the one shared object and hands it out.
 *   - app/_layout.tsx : pauses the service when the app goes to the
 *     background and wakes it up when the app comes back.
 *   - src/services/brokerSessionCoordinator.ts : fully disconnects it on
 *     logout and when the user switches broker or account.
 *   - src/features/chart/DataAnalyzer.ts : a tool for developers only. It
 *     listens to the stream events of this service for a short time.
 *
 * HOW IT WORKS (step by step)
 *   1. A caller asks for a stream (one symbol plus one timeframe). The
 *      service remembers it in a list and counts how many callers want it.
 *      It also starts listening to the live candle engine for that stream.
 *   2. If no socket is open, the service connects. It takes a snapshot of the
 *      active broker session, checks that the session has a valid secure
 *      trading socket address, and asks the broker API for the exact address
 *      (it includes the login token). The address is never built in this file.
 *   3. When the socket opens, the service sends one "subscribe" message for
 *      every remembered stream. It also starts a timer that later checks if
 *      the connection is really healthy.
 *   4. Each message from the server is checked: is it from the current
 *      socket, for the current session, for our broker and our account?
 *      Only then are the candles unpacked and handed to the engine.
 *   5. The engine calls back. The service compares the new candle list with
 *      the old one and tells its listeners what changed: a new candle, a
 *      changed last candle, or a whole new list.
 *   6. If the socket closes, the service waits a random, growing time and
 *      connects again. The retry counter goes back to zero only after the
 *      connection stayed open for 10 seconds AND delivered a good candle.
 *   7. If the server closes with a "login rejected" code, it stops retrying.
 *   8. If the login token is renewed, or the user switches broker or
 *      account, the old socket is closed at once and a new one is opened.
 *   9. When the app goes to the background the socket is closed, but the
 *      wanted streams, the listeners and the candles are KEPT. When the app
 *      comes back, the socket is opened again.
 *  10. On logout everything is closed and forgotten.
 *
 * WORDS YOU WILL SEE
 *   - candle        : one bar on the chart: the open, high, low and close
 *                     price of one time slot.
 *   - symbol        : the name of a market, for example EURUSD.
 *   - timeframe     : the length of one candle (M1 is one minute, H1 is one
 *                     hour). Often shortened to "tf".
 *   - stream        : the live candle list of one symbol and one timeframe.
 *   - subscribe     : tell the server "send me this stream". Unsubscribe
 *                     means "stop sending it".
 *   - channel       : the name of one stream on the server side.
 *   - consumer      : one part of the app that wants a stream.
 *   - listener      : a function that the service calls when candles change.
 *   - engine        : the live candle engine that keeps the candle lists.
 *   - singleton     : a class that has only ONE object for the whole app.
 *   - session       : one login of one account at one broker.
 *   - identity      : broker id, account login and session epoch together.
 *   - session epoch : a counter that goes up on every login or switch. It
 *                     lets us notice that a callback belongs to an old session.
 *   - payload       : the content of one message.
 *   - backoff       : the waiting time before a retry. It grows after every
 *                     failure.
 *   - jitter        : a random part of the waiting time, so phones do not
 *                     all retry at the same moment.
 *   - suspend       : pause while the app is in the background.
 *   - resume        : continue when the app comes back.
 *   - teardown      : close a socket and remove its event handlers.
 *   - hot reload    : during development, new code is swapped into the running
 *                     app (HMR). An old object may then miss a new method.
 *   - redact        : hide secrets (like the token) before writing to the log.
 */

/**
 * Backend live-candle WebSocket service.
 *
 * This service subscribes to backend candle messages and forwards valid
 * payloads into the canonical `liveCandlesEngine` stream.
 *
 * Authentication: candle channels use the same authenticated `/ws/v2` broker
 * market socket as the webterminal.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The broker API. It gives the exact socket address (with the login token)
// for the active session.
import { brokerApi } from '../../../../api/brokerApi';

// Tells us if the app is on screen ("active") or in the background, plus platform OS.
import { AppState, Platform } from 'react-native';

// Opens native mobile WebSockets with an explicit empty Origin header.
import { createFeedWebSocket } from '../../../../api/ws/feedWebSocket';

// The live candle engine. It keeps the candle list of every stream. In this
// file it is used under the name liveCandlesEngine.
import { liveCandleStream as liveCandlesEngine } from '../../stream/liveCandleStream';

// The candle protocol rules (see candlesSocketProtocol.ts):
// - build the channel name of one stream,
// - find the symbol and timeframe of a message,
// - unpack the candles from a message,
// - check that an item really is a candle,
// - check the trading socket address of the session.
import {
  createCandleChannel,
  extractCandlePayloadContext,
  getCandlePayloadItems,
  hasBackendCandleShape,
  resolveCandlesWsUrl,
} from '../candlesSocketProtocol';

// The shape of one change event that is sent to stream listeners.
import type { CandleStreamEvent } from '../../core/candles';

// Helpers that clean a market name and a timeframe into their standard form.
import { normalizeSymbol, normalizeTimeframeStrict } from '../../core/candles';

// The shape of one candle as the app stores it.
import type { Candle } from '../../../../state/tradingState';

// Builds the unique key of one stream from its symbol and timeframe.
import { createSubscriptionKey } from './authToken';

// The listener shapes and the stream record shape (see types.ts).
import type { ArrayListener, StreamListener, SubscriptionState, TickListener } from './types';

// Tools for the active broker session:
// - take a snapshot of it,
// - get its identity (broker, account, epoch),
// - check if a saved identity is still the current one,
// - get told when the session changes (login, switch, new token).
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionIdentity,
} from '../../../../state/activeBrokerSession';

// Says if a close code means "the server rejected our login".
import { isSocketAuthenticationFailure } from '../../../../api/ws/socketClosePolicy';

// Says if a message belongs to our broker, account and session.
import { payloadMatchesSocketIdentity } from '../../../../api/ws/socketPayloadIdentity';

// The retry maths: is a connection really healthy, and how long to wait
// before the next retry (a random, growing time).
import {
  hasStableConnectionSucceeded,
  resolveFullJitterBackoffMs,
} from '../../../../api/ws/reconnectBackoff';

// Hide secrets (tokens, passwords) before something is written to the log.
import {
  redactDiagnosticValue,
  redactSensitiveString,
} from '../../../../utils/securityRedaction';

type LazyApiLatencyModule = {
  isTimedFetchBackgroundSuspended?: () => boolean;
  isTimedFetchOtaReloadQuiesced?: () => boolean;
};

const loadApiLatencySafe = (): LazyApiLatencyModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../../../utils/apiLatency') as LazyApiLatencyModule;
  } catch {
    return null;
  }
};

const isCandlesLifecycleSuspended = (): boolean => {
  const apiLatency = loadApiLatencySafe();
  return Boolean(
    apiLatency?.isTimedFetchBackgroundSuspended?.() ||
    apiLatency?.isTimedFetchOtaReloadQuiesced?.(),
  );
};

// ----------------------------------------------------------------------------
// SECTION 2: SETTINGS
// ----------------------------------------------------------------------------

// The waiting window of the first retry: 1 second (1000 milliseconds).
const RECONNECT_BASE_MS = 1_000;

// The waiting window doubles after each failure but never grows above
// 30 seconds.
const RECONNECT_CAP_MS = 30_000;

// A connection counts as healthy only after it stayed open for 10 seconds
// (and delivered at least one good candle).
const STABLE_CONNECTION_MS = 10_000;

// ----------------------------------------------------------------------------
// SECTION 3: SMALL HELPERS
// ----------------------------------------------------------------------------

// Hides the login token inside a socket address before it is written to the
// log. The address carries the token, so it must never be logged as it is.
const redactCandleSocketUrl = (url: string): string => redactSensitiveString(url);

/** Recoverable transport diagnostics: dev builds only, console.log (no LogBox toast). */
const logCandlesSocketDiagnostic = (...args: unknown[]): void => {
  // Only write to the log in a development build, never in the store app.
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    // Remove secrets from every value first, then print them.
    console.log(...args.map(redactDiagnosticValue));
  }
};

// Checks if two identities describe exactly the same session.
// The left one may be missing (null) when no socket is open.
const sameIdentity = (
  left: ActiveBrokerSessionIdentity | null,
  right: ActiveBrokerSessionIdentity,
): boolean => Boolean(
  // The left identity must exist.
  left &&
  // Same broker.
  left.brokerId === right.brokerId &&
  // Same trading account.
  left.accountLogin === right.accountLogin &&
  // Same login session (not an older one).
  left.sessionEpoch === right.sessionEpoch,
);

// ----------------------------------------------------------------------------
// SECTION 4: THE SERVICE CLASS
// ----------------------------------------------------------------------------

// The chart candle socket service. Only one object of it exists in the app.
export class CandlesWebSocketService {
  // -------------------------------------------------------------------------
  // SECTION 4.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // The one shared object of this class (see the singleton getter below).
  private static instance: CandlesWebSocketService | null = null;

  // Native AppState subscription handle, cleaned up on disconnect/destroy.
  private appStateSubscription: { remove: () => void } | null = null;

  // The open socket, or null when there is none.
  private ws: WebSocket | null = null;

  // The full socket address used last time (with the token). Empty at start.
  private url = '';

  // The session that the open socket belongs to, or null.
  private activeIdentity: ActiveBrokerSessionIdentity | null = null;

  // True while we wait for the broker API to give us the socket address.
  // It stops two connection attempts from running at the same time.
  private isResolvingSocketUrl = false;

  // The function that stops watching for session changes, or null when the
  // watcher is not running.
  private tokenWatcherUnsubscribe: (() => void) | null = null;

  // The waiting timer for the next retry, or null when none is waiting.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // The timer that checks, 10 seconds after opening, if the connection is
  // healthy. Null when it is not running.
  private stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;

  // How many retries were made since the last healthy connection. It makes
  // the waiting time grow.
  private reconnectAttempts = 0;

  // True when the socket was closed on purpose (logout, or the server
  // rejected the login). Then no automatic retry may happen.
  private manualDisconnect = false;

  // True while the app is in the background. On iOS cold launch AppState.currentState
  // can initially be 'unknown' or 'inactive', so only treat explicit 'background' as suspended.
  private isSuspended = AppState.currentState === 'background';

  // True while the socket is open and ready.
  private isConnected = false;

  // The clock time (in ms) when the socket opened. Zero means "not open" or
  // "already confirmed healthy".
  private connectedAt = 0;

  // How many good candle messages arrived since the socket opened.
  private acceptedPayloadCount = 0;

  // Every wanted stream, found by its key (symbol plus timeframe). It is kept
  // while the socket is closed, so the streams can be asked for again later.
  private subscriptions = new Map<string, SubscriptionState>();

  // Listeners that want only the newest candle of a stream.
  private tickListeners: Set<TickListener> = new Set();

  // Listeners that want the whole candle list on every change.
  private arrayListeners: Set<ArrayListener> = new Set();

  // Listeners that want one change event at a time.
  private streamListeners: Set<StreamListener> = new Set();

  // The candle list of the stream that changed most recently. Other code may
  // read it directly. It is emptied on logout.
  public candleCache: Candle[] = [];

  // -------------------------------------------------------------------------
  // SECTION 4.2: GET THE ONE SHARED OBJECT / WATCH THE APP STATE
  // -------------------------------------------------------------------------

  // Returns the single shared object. It is created on the first call.
  public static getInstance(): CandlesWebSocketService {
    // No object yet: create it now.
    if (!CandlesWebSocketService.instance) {
      CandlesWebSocketService.instance = new CandlesWebSocketService();
    }

    // Always give back the same object.
    return CandlesWebSocketService.instance;
  }

  // The constructor is private so nobody can create a second object.
  // It also starts watching if the app is on screen or in the background.
  private constructor() {
    this.ensureAppStateSubscription();
  }

  private ensureAppStateSubscription(): void {
    if (this.appStateSubscription) {
      return;
    }
    // Watching the app state may fail in a test, so it is wrapped.
    try {
      // Run this every time the app state changes.
      this.appStateSubscription = AppState.addEventListener('change', (nextState) => {
        // On iOS, brief 'inactive' transitions (alerts, Face ID, Control Center,
        // notification banners) keep the app visible; ignore them so /ws/candles
        // does not thrash unnecessarily.
        if (Platform.OS === 'ios' && nextState === 'inactive') {
          return;
        }

        // The app came back to the screen: when an authenticated broker session is
        // active, `app/_layout.tsx`'s `foregroundSessionRecovery` validates the
        // access token first and calls `resume()`, so avoid racing an un-refreshed
        // reconnect at t=0ms here.
        if (nextState === 'active') {
          if (!captureActiveBrokerSession()) {
            this.resume();
          }

        // The app went to the background (or non-active on Android): pause.
        } else if (nextState === 'background' || nextState === 'inactive') {
          this.suspend();
        }
      });
    } catch (_error) {
      // Ignore in test environments where AppState may be mocked
    }
  }

  private clearAppStateSubscription(): void {
    if (this.appStateSubscription) {
      try {
        this.appStateSubscription.remove();
      } catch (_error) {}
      this.appStateSubscription = null;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.3: CONNECT
  // -------------------------------------------------------------------------

  // Public entry: "please make sure the socket is connected".
  /**
   * Establishes the WebSocket connection and resubscribes all active candle channels.
   */
  public connect(): void {
    this.ensureAppStateSubscription();

    // A connection is wanted again, so lift an earlier "closed on purpose" mark.
    this.manualDisconnect = false;

    // The app is in the background: do not open now. Resume will do it later.
    if (this.isSuspended) {
      return;
    }

    // Start the real work. "void" means we do not wait for it to finish here.
    void this.connectAsync();
  }

  // Does the real work of opening the socket. It is "async" because asking
  // the broker API for the address takes a moment.
  private async connectAsync(): Promise<void> {
    // In the background / lifecycle-suspended, or no stream is wanted:
    // there is no reason to open a socket.
    if (this.isSuspended || isCandlesLifecycleSuspended() || this.subscriptions.size === 0) {
      return;
    }

    // Another attempt is already asking for the address. Do not start a
    // second one.
    if (this.isResolvingSocketUrl) {
      return;
    }

    // Take a snapshot of the active broker session.
    const capture = captureActiveBrokerSession();

    // No session, or the session has no valid secure trading socket address:
    // there is nowhere to connect. Write a note for developers and leave.
    // No retry is planned here; the session watcher or a new stream request
    // will try again later.
    if (!capture || !resolveCandlesWsUrl(capture.session.tradeWsBase)) {
      logCandlesSocketDiagnostic('[Candles WS] Active broker has no validated trading WebSocket endpoint.');
      return;
    }

    // Remember exactly which session (broker, account, epoch) we connect for.
    const identity = getActiveBrokerSessionIdentity(capture.session);

    // Mark that we are now asking for the socket address.
    this.isResolvingSocketUrl = true;

    // The address will be stored here.
    let nextUrl = '';
    try {
      // Ask the broker API for the exact address. It may first renew the
      // login token, because the token is part of the address.
      nextUrl = await brokerApi.getWebSocketUrl();
    } catch (error) {
      // Asking failed. We are not asking any more.
      this.isResolvingSocketUrl = false;

      // Write a note for developers (secrets are hidden).
      logCandlesSocketDiagnostic('[Candles WS] Failed to resolve broker candle websocket URL.', error);

      // Plan a retry, but only if the session is still the same one.
      if (isActiveBrokerSessionCurrent(identity)) {
        this.scheduleReconnect(identity);
      }

      // Nothing more can be done in this attempt.
      return;
    }

    // Asking is finished.
    this.isResolvingSocketUrl = false;

    // Things may have changed while we waited. Stop if any of these is true:
    // the session is not the current one any more, the app went to the
    // background, the socket was closed on purpose, no stream is wanted any
    // more, or no address came back.
    if (
      !isActiveBrokerSessionCurrent(identity) ||
      this.isSuspended ||
      isCandlesLifecycleSuspended() ||
      this.manualDisconnect ||
      this.subscriptions.size === 0 ||
      !nextUrl
    ) {
      return;
    }

    // A socket is already open or opening, but it belongs to another session
    // or uses another address (for example an old token). Close it, so the
    // new socket below uses the current session and address.
    // If the socket is already up but the connection identity has rotated, tear
    // it down so the next connection uses the current broker URL/auth mode.
    if (
      (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) &&
      (!sameIdentity(this.activeIdentity, identity) || this.url !== nextUrl)
    ) {
      // Remember the new address, then close the old socket.
      this.url = nextUrl;
      this.tearDownSocketSafe();

    // A socket for this same session and address is already open or opening:
    // everything is fine, do not create a second one.
    } else if (
      this.ws?.readyState === WebSocket.OPEN ||
      this.ws?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    // Remember the address we are about to use.
    this.url = nextUrl;

    // A connection is wanted.
    this.manualDisconnect = false;

    // Cancel a waiting retry: we are connecting right now.
    this.clearReconnectTimer();

    // Defensive call: under hot-module-reload the singleton may pre-date the
    // method being added to the prototype. Skip silently rather than crash —
    // the worst outcome is that token rotation won't trigger an auto-reconnect
    // until the next cold start, but live candles still flow on the current
    // token.
    // Start the session watcher (if it is not running yet). It closes this
    // socket at once when the token is renewed or the session changes.
    if (typeof this.startTokenWatcher === 'function') {
      // A failure here must never stop the connection, so it is ignored.
      try {
        this.startTokenWatcher();
      } catch (_error) {}
    }

    // Creating a socket can throw (for example on a bad address), so wrap it.
    try {
      // Remember which session the new socket belongs to.
      this.activeIdentity = identity;

      // Keep a private copy of the address for the handlers of THIS socket,
      // so a later address change cannot mix up their log notes.
      const wsUrl = this.url;

      // Open the new socket through the Origin-safe native factory.
      const socket = createFeedWebSocket(wsUrl, Platform.OS);

      // Remember it as the current socket.
      this.ws = socket;

      // ---- EVENT: the socket is open --------------------------------------
      socket.onopen = () => {
        // Safety check. If this is no longer the current socket, or the app
        // went to the background, or the session changed: close it and stop.
        if (
          this.ws !== socket ||
          this.isSuspended ||
          !isActiveBrokerSessionCurrent(identity)
        ) {
          socket.close();
          return;
        }

        // The connection is ready.
        this.isConnected = true;

        // Note the open time and start counting good messages from zero.
        // The retry counter is NOT reset here: an open socket alone is no
        // proof that the connection works.
        this.connectedAt = Date.now();
        this.acceptedPayloadCount = 0;

        // Start the timer that checks the health of the connection later.
        this.startStableConnectionTimer(socket, identity);

        // Ask the server again for every wanted stream. The server forgets
        // all streams when a socket closes.
        this.sendSubscriptions();

        // Heal candle history across a disconnect (for example code 1006):
        // any active chart context whose live ticks jumped past missing
        // intermediate candles, or whose cached seed went stale while the
        // socket was down, gets one bounded REST backfill. Feature-detected
        // and guarded so candle healing can never break socket open.
        try {
          if (typeof liveCandlesEngine.refreshHistoryAfterReconnect === 'function') {
            liveCandlesEngine.refreshHistoryAfterReconnect();
          }
        } catch {
          // Candle backfill is best-effort; the socket must stay open.
        }
      };

      // ---- EVENT: a message arrived ---------------------------------------
      socket.onmessage = (event) => {
        // Ignore messages of an old socket or of a session that is not current.
        if (this.ws !== socket || !isActiveBrokerSessionCurrent(identity)) return;

        // Bad message text must not crash the app, so wrap the handling.
        try {
          // The message is text in JSON form. Turn it into an object and
          // hand it to the message handler. The answer says if at least one
          // good candle was used.
          const accepted = this.handlePayload(JSON.parse(event.data as string), identity);

          // A good candle arrived:
          if (accepted) {
            // count it,
            this.acceptedPayloadCount += 1;

            // and check if the connection may now be called healthy: open
            // long enough AND at least one good message.
            if (hasStableConnectionSucceeded({
              // When the socket opened.
              connectedAt: this.connectedAt,

              // The time right now.
              now: Date.now(),

              // How many good messages arrived so far.
              acceptedPayloadCount: this.acceptedPayloadCount,

              // How long the socket must stay open (10 seconds).
              stableAfterMs: STABLE_CONNECTION_MS,
            })) {
              // Healthy: forget the earlier failed retries.
              this.markConnectionHealthy();
            }
          }
        } catch (error) {
          // The text was not valid JSON. Note it and carry on.
          logCandlesSocketDiagnostic('[Candles WS] Parse error', error);
        }
      };

      // ---- EVENT: the socket closed ---------------------------------------
      socket.onclose = (event) => {
        // A close event of an old socket is not interesting.
        if (this.ws !== socket) return;

        // Stop the health check timer of this socket.
        this.clearStableConnectionTimer();

        // Forget the socket and mark the service as not connected.
        this.isConnected = false;
        this.ws = null;
        this.activeIdentity = null;

        // Reset the open time and the message counter.
        this.connectedAt = 0;
        this.acceptedPayloadCount = 0;

        // The session changed meanwhile: do nothing more. The session watcher
        // takes care of the new session.
        if (!isActiveBrokerSessionCurrent(identity)) return;

        // Did the server close because it rejected our login?
        if (isSocketAuthenticationFailure(event?.code)) {
          // Yes: trying again with the same login cannot work. Mark the
          // socket as closed on purpose and cancel any waiting retry.
          this.manualDisconnect = true;
          this.clearReconnectTimer();
          return;
        }

        // An unexpected close while streams are still wanted: write a note
        // for developers.
        if (!this.manualDisconnect && this.subscriptions.size > 0) {
          logCandlesSocketDiagnostic('[Candles WS] closed', {
            // The close code the server or the phone gave.
            code: event?.code,

            // The close reason, with any secret hidden.
            reason: redactSensitiveString(String(event?.reason ?? '')),

            // The address of this socket, with the token hidden.
            socketUrl: redactCandleSocketUrl(wsUrl),
          });
        }

        // Same condition: plan a retry after a random, growing wait.
        if (!this.manualDisconnect && this.subscriptions.size > 0) {
          this.scheduleReconnect(identity);
        }
      };

      // ---- EVENT: a connection error --------------------------------------
      socket.onerror = () => {
        // Only note errors of the current socket and session. No retry is
        // started here, because a close event always follows an error.
        if (this.ws !== socket || !isActiveBrokerSessionCurrent(identity)) return;
        logCandlesSocketDiagnostic('[Candles WS] connection error', {
          // The state of the socket (connecting, open, closing, closed).
          readyState: socket.readyState,

          // The address of this socket, with the token hidden.
          socketUrl: redactCandleSocketUrl(wsUrl),
        });
      };
    } catch (error) {
      // Creating the socket itself failed. Note it for developers.
      logCandlesSocketDiagnostic('[Candles WS] connection failed', error);

      // Plan a retry, but only for the session that is still current.
      if (isActiveBrokerSessionCurrent(identity)) {
        this.scheduleReconnect(identity);
      }
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.4: STOP, PAUSE AND CONTINUE
  // -------------------------------------------------------------------------

  // Full stop. Used on logout and on a broker or account switch.
  // Every wanted stream and every saved candle is forgotten.
  /**
   * Intentionally closes the WebSocket connection and halts the automatic reconnect loop.
   * Cleans up all subscriptions and internal state.
   */
  public disconnect(): void {
    // Mark the close as "on purpose", so no automatic retry starts.
    this.manualDisconnect = true;

    // Cancel a waiting retry.
    this.clearReconnectTimer();

    // Stop the health check timer.
    this.clearStableConnectionTimer();

    // Stop watching for session changes. The method is checked first, because
    // after a hot reload an old object may not have it.
    if (typeof this.stopTokenWatcher === 'function') {
      // A failure here must not stop the shutdown, so it is ignored.
      try {
        this.stopTokenWatcher();
      } catch (_error) {}
    }

    // For every wanted stream, stop listening to the live candle engine.
    for (const state of this.subscriptions.values()) {
      state.engineUnsubscribe?.();
    }

    // Forget every wanted stream.
    this.subscriptions.clear();

    // Clear listener sets on full disconnect so stale closures cannot leak across sessions.
    this.tickListeners.clear();
    this.arrayListeners.clear();
    this.streamListeners.clear();

    // Forget the saved candles, so the next account never sees them.
    this.candleCache = [];

    // Forget the session of the socket.
    this.activeIdentity = null;

    // Close the socket (if there is one).
    this.tearDownSocketSafe();

    // Release AppState listener while disconnected; re-attached lazily on connect/resume.
    this.clearAppStateSubscription();
  }

  /** Permanently tears down the singleton and releases all native listeners. */
  public destroy(): void {
    this.disconnect();
    if (CandlesWebSocketService.instance === this) {
      CandlesWebSocketService.instance = null;
    }
  }

  // Pause. Used when the app goes to the background.
  // The socket is closed to save battery and data. The wanted streams, the
  // listeners and the saved candles are all KEPT, so resume can rebuild all.
  /** Stop network work while retaining consumer counts, listeners, and candles. */
  public suspend(): void {
    // Already paused: nothing to do.
    if (this.isSuspended) return;

    // Mark the service as paused. Every callback checks this flag.
    this.isSuspended = true;

    // Cancel a waiting retry.
    this.clearReconnectTimer();

    // Stop the health check timer.
    this.clearStableConnectionTimer();

    // Close the socket.
    this.tearDownSocketSafe();
  }

  // Continue. Used when the app comes back to the screen.
  /** Revalidate the active immutable session, then restore existing demand. */
  public resume(): void {
    // Not paused: nothing to do.
    if (!this.isSuspended) return;

    // The service is active again.
    this.isSuspended = false;

    // Closed on purpose, or no stream is wanted: no socket is needed.
    if (this.manualDisconnect || this.subscriptions.size === 0) return;

    // Take a fresh snapshot of the active session.
    const capture = captureActiveBrokerSession();

    // No session, or no valid secure trading address: do not connect.
    if (!capture || !resolveCandlesWsUrl(capture.session.tradeWsBase)) return;

    // Open the socket again. Its open handler asks again for every stream.
    this.connect();
  }

  // -------------------------------------------------------------------------
  // SECTION 4.5: CLOSE THE SOCKET SAFELY (also after a hot reload)
  // -------------------------------------------------------------------------

  /**
   * Closes the WebSocket and resets `this.ws`/`this.isConnected`. Inlines the
   * cleanup so the call site never crashes if a hot-module-reload swap left a
   * stale singleton without the `teardownSocket` method on its prototype.
   */
  private tearDownSocketSafe(): void {
    // Normal case: the real close method exists. Use it and stop here.
    if (typeof this.teardownSocket === 'function') {
      // If it throws, fall through to the copy of the cleanup below.
      try {
        this.teardownSocket();
        return;
      } catch (_error) {}
    }

    // Backup case: do the same cleanup right here.
    // Keep a handle on the old socket so we can close it below.
    const socket = this.ws;

    // Stop the health check timer.
    this.clearStableConnectionTimer();

    // Forget the socket and mark the service as not connected.
    this.ws = null;
    this.isConnected = false;
    this.activeIdentity = null;

    // Reset the open time and the message counter.
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;

    // There was no socket: nothing more to close.
    if (!socket) {
      return;
    }

    // Remove all event handlers, so the old socket cannot call us any more.
    // A failure here is ignored.
    try {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    } catch (_error) {}

    // Close the old socket. A failure here (already closed) is ignored.
    try {
      socket.close();
    } catch (_error) {}
  }

  // -------------------------------------------------------------------------
  // SECTION 4.6: ASK FOR A STREAM / STOP A STREAM
  // -------------------------------------------------------------------------

  // A part of the app wants live candles for one symbol and one timeframe.
  /**
   * Requests a live candle stream for a specific market symbol and timeframe.
   * Multiplexes the subscription if the socket is already open, or initiates a connection.
   */
  public subscribe(symbol: string, tf: string): void {
    // Clean the market name and the timeframe into their standard form.
    const normalizedSymbol = normalizeSymbol(symbol);
    const normalizedTimeframe = normalizeTimeframeStrict(tf);

    // An empty symbol or an unknown timeframe cannot be streamed: ignore it.
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    // Build the unique key of this stream and look for an existing record.
    const key = createSubscriptionKey(normalizedSymbol, normalizedTimeframe);
    let state = this.subscriptions.get(key);

    // Nobody wanted this stream before: create a new record for it.
    if (!state) {
      state = {
        // The unique key of the stream.
        key,

        // The cleaned market name.
        symbol: normalizedSymbol,

        // The cleaned timeframe.
        tf: normalizedTimeframe,

        // Nobody counted yet; it goes up by one just below.
        consumerCount: 0,

        // No candles seen yet.
        candles: [],

        // Not listening to the engine yet; set on the next line.
        engineUnsubscribe: null,
      };

      // Listen to the live candle engine for this stream. Every time the
      // engine changes this candle list, tell our own listeners. The engine
      // gives back the function that stops this listening; keep it.
      state.engineUnsubscribe = liveCandlesEngine.subscribe(normalizedSymbol, normalizedTimeframe, () => {
        this.handleEngineUpdate(state as SubscriptionState);
      });

      // Store the new record in the list of wanted streams.
      this.subscriptions.set(key, state);
    }

    // One more part of the app uses this stream.
    state.consumerCount += 1;

    // Make sure the socket is open (it does nothing if it already is).
    this.connect();

    // If the socket is already open, ask the server for this stream right
    // away. If it is not open yet, the open handler will ask for all streams.
    if (this.isConnected) {
      this.sendSubscription(normalizedSymbol, normalizedTimeframe);
    }
  }

  // A part of the app does not need a stream any more.
  /**
   * Decrements the consumer count for a specific stream. If no consumers remain,
   * sends an unsubscribe message to the backend and cleans up the engine listener.
   */
  public unsubscribe(symbol?: string, tf?: string): void {
    // Clean the market name and the timeframe (a missing name becomes empty).
    const normalizedSymbol = normalizeSymbol(symbol ?? '');
    const normalizedTimeframe = normalizeTimeframeStrict(tf);

    // An empty symbol or an unknown timeframe: there is nothing to stop.
    if (!normalizedSymbol || !normalizedTimeframe) {
      return;
    }

    // Find the record of this stream.
    const key = createSubscriptionKey(normalizedSymbol, normalizedTimeframe);
    const state = this.subscriptions.get(key);

    // Nobody asked for this stream: nothing to do.
    if (!state) {
      return;
    }

    // One user less. The count never goes below zero.
    state.consumerCount = Math.max(0, state.consumerCount - 1);

    // Other parts of the app still use this stream: keep it running.
    if (state.consumerCount > 0) {
      return;
    }

    // Nobody uses it any more. Stop listening to the engine for it,
    state.engineUnsubscribe?.();

    // remove it from the list of wanted streams,
    this.subscriptions.delete(key);

    // and tell the server to stop sending it.
    this.sendUnsubscription(normalizedSymbol, normalizedTimeframe);

    // That was the last stream: release pinned candle cache and close any open
    // socket to save battery and memory.
    if (this.subscriptions.size === 0) {
      this.candleCache = [];
      if (this.ws) {
        this.tearDownSocketSafe();
      }
    }
  }

  // Asks the live candle engine to load fresh history candles for one stream
  // from the server (useful when the candles may be out of date).
  public refresh(symbol: string, tf: string): void {
    liveCandlesEngine.refresh(symbol, tf);
  }

  // -------------------------------------------------------------------------
  // SECTION 4.7: ADD AND REMOVE LISTENERS
  // A listener is a function that wants to hear about candle changes. A Set
  // is used, so the same function is never stored twice.
  // -------------------------------------------------------------------------

  // Start telling this function about the newest candle of every stream.
  public addTickListener(listener: TickListener): void {
    this.tickListeners.add(listener);
  }

  // Stop telling this function about the newest candle.
  public removeTickListener(listener: TickListener): void {
    this.tickListeners.delete(listener);
  }

  // Start giving this function the whole candle list on every change.
  public addArrayListener(listener: ArrayListener): void {
    this.arrayListeners.add(listener);
  }

  // Stop giving this function the whole candle list.
  public removeArrayListener(listener: ArrayListener): void {
    this.arrayListeners.delete(listener);
  }

  // Start sending this function one change event at a time.
  public addStreamListener(listener: StreamListener): void {
    this.streamListeners.add(listener);
  }

  // Stop sending change events to this function.
  public removeStreamListener(listener: StreamListener): void {
    this.streamListeners.delete(listener);
  }

  // -------------------------------------------------------------------------
  // SECTION 4.8: HANDLE A MESSAGE FROM THE SERVER
  // The answer is true when at least one good candle was handed to the
  // engine. The message handler uses that answer for the health check.
  // -------------------------------------------------------------------------

  /**
   * Processes all incoming WebSocket messages. Routes them to the correct candle stream
   * based on explicit channel metadata or payload context.
   */
  private handlePayload(payload: unknown, identity: ActiveBrokerSessionIdentity): boolean {
    // Three safety checks. Reject the message if the session is not the
    // current one any more, or the socket now belongs to another session, or
    // the message names another broker, account or session.
    if (
      !isActiveBrokerSessionCurrent(identity) ||
      !sameIdentity(this.activeIdentity, identity) ||
      !payloadMatchesSocketIdentity(payload, identity)
    ) {
      return false;
    }

    // Unpack the candles from the message into a plain list.
    const items = getCandlePayloadItems(payload);

    // No candles inside (for example a reply to our subscribe message).
    if (items.length === 0) {
      return false;
    }

    // The symbol and timeframe written on the message itself (the outer
    // wrapper). Used when a single candle does not name them.
    const outerContext = extractCandlePayloadContext(payload);

    // A plain list of all wanted streams, to match candles against.
    const states = Array.from(this.subscriptions.values());

    // Becomes true as soon as one candle is used.
    let accepted = false;

    // Look at every candle in the message.
    for (const item of items) {
      // Not a real candle (open, high, low or close is missing): skip it.
      if (!hasBackendCandleShape(item)) {
        continue;
      }

      // The symbol and timeframe written on this candle.
      const itemContext = extractCandlePayloadContext(item);

      // Use what the candle says; if it says nothing, use what the message says.
      const symbol = itemContext.symbol ?? outerContext.symbol;
      const tf = itemContext.tf ?? outerContext.tf;

      // Both are known: hand the candle to the engine for that exact stream.
      if (symbol && tf) {
        liveCandlesEngine.ingestLiveCandle(item, symbol, tf);
        accepted = true;
        continue;
      }

      // Only part (or nothing) is known. Find the wanted streams that fit
      // what IS known.
      const candidates = states.filter((state) => {
        // A known symbol must match the symbol of the stream.
        if (symbol && state.symbol !== symbol) return false;

        // A known timeframe must match the timeframe of the stream.
        if (tf && state.tf !== tf) return false;

        // Everything that is known fits this stream.
        return true;
      });

      // A backend candle without enough routing metadata is safe only when it
      // maps to exactly one active subscription. Otherwise applying it would
      // pollute other symbols/timeframes.
      if (candidates.length === 1) {
        // Exactly one stream fits: hand the candle to the engine for it.
        liveCandlesEngine.ingestLiveCandle(item, candidates[0].symbol, candidates[0].tf);
        accepted = true;
      }
    }

    // Tell the caller if any candle was used.
    return accepted;
  }

  // -------------------------------------------------------------------------
  // SECTION 4.9: TELL THE LISTENERS WHAT CHANGED
  // The engine calls this after it changed the candle list of a stream.
  // We compare the new list with the old one to name the kind of change.
  // -------------------------------------------------------------------------

  private handleEngineUpdate(state: SubscriptionState): void {
    // The new candle list of this stream, as the engine has it now.
    const candles = liveCandlesEngine.getCandles(state.symbol, state.tf);

    // The list we saw last time, for the comparison below.
    const previous = state.candles;

    // Remember the new list for the next comparison.
    state.candles = candles;

    // Also keep it as the most recent list for direct readers.
    this.candleCache = candles;

    // Listeners of kind 2 always get the whole new list.
    this.arrayListeners.forEach((listener) => listener(state.symbol, state.tf, candles));

    // The last candle of the old list and of the new list (may be missing).
    const previousLast = previous[previous.length - 1];
    const nextLast = candles[candles.length - 1];

    // The new list is empty: send the full (empty) list so the chart clears.
    if (!nextLast) {
      this.emitStream({
        // A full replacement of the list.
        type: 'full_sync',

        // Which stream it is.
        symbol: state.symbol,
        tf: state.tf,

        // The whole new list.
        candles,

        // Why: the list had to be sent again in full.
        reason: 'resync',
      });

      return;
    }

    // A big change: there was no old list, or the list got shorter, or more
    // than one candle was added. A small update cannot describe that, so
    // send the full new list.
    if (!previousLast || candles.length < previous.length || candles.length > previous.length + 1) {
      this.emitStream({
        // A full replacement of the list.
        type: 'full_sync',

        // Which stream it is.
        symbol: state.symbol,
        tf: state.tf,

        // The whole new list.
        candles,

        // Why: the list had to be sent again in full.
        reason: 'resync',
      });

      return;
    }

    // The last candle has the same start time as before: the price of the
    // still-growing candle changed. Tell the tick listeners about it and send
    // a "replace the last candle" event.
    if (previousLast.time === nextLast.time) {
      this.tickListeners.forEach((listener) => listener(state.symbol, state.tf, [nextLast]));
      this.emitStream({ type: 'replace_last', symbol: state.symbol, tf: state.tf, candle: nextLast });
      return;
    }

    // Otherwise exactly one new candle was added at the end (a new time slot
    // began). Tell the tick listeners and send an "add a candle" event.
    this.tickListeners.forEach((listener) => listener(state.symbol, state.tf, [nextLast]));
    this.emitStream({ type: 'append', symbol: state.symbol, tf: state.tf, candle: nextLast });
  }

  // Sends one change event to every stream listener (kind 3).
  private emitStream(event: CandleStreamEvent): void {
    this.streamListeners.forEach((listener) => listener(event));
  }

  // -------------------------------------------------------------------------
  // SECTION 4.10: SEND "SUBSCRIBE" AND "UNSUBSCRIBE" MESSAGES
  // The server understands one of three message styles. The style is chosen
  // from the path of the socket address:
  //   1. channel style : the v2 path. One message per channel name. This is
  //                      the style of the trading socket used today.
  //   2. history style : the history path. One message per symbol plus
  //                      timeframe.
  //   3. old style     : any other path. One message with a list of symbols.
  // -------------------------------------------------------------------------

  // Asks the server for EVERY wanted stream. Used right after the socket opens.
  private sendSubscriptions(): void {
    // A plain list of all wanted streams.
    const states = Array.from(this.subscriptions.values());

    // Channel style:
    if (this.usesChannelProtocol()) {
      // Build the channel name of every stream, drop the ones that could not
      // be built (empty), and remove doubles (the Set keeps each name once).
      const channels = Array.from(
        new Set(states.map((state) => createCandleChannel(state.symbol, state.tf)).filter(Boolean)),
      );

      // Send one subscribe message for each channel name.
      channels.forEach((channel) => {
        this.send({ action: 'subscribe', channel });
      });

      return;
    }

    // History style (`/ws/history`): expects `timeframe` (not `tf`).
    if (this.usesHistoryProtocol()) {
      states.forEach((state) => {
        this.send({ action: 'subscribe', symbol: state.symbol, timeframe: state.tf });
      });

      return;
    }

    // Old style: collect each market name once (no doubles).
    const symbols = Array.from(new Set(states.map((state) => state.symbol)));

    // Send one message with all names, but only when there is at least one.
    if (symbols.length > 0) {
      this.send({ type: 'subscribe', symbols });
    }
  }

  // Asks the server for ONE stream. Used when a stream is added while the
  // socket is already open.
  private sendSubscription(symbol: string, tf: string): void {
    // The channel name of this stream (null if it cannot be built).
    const channel = createCandleChannel(symbol, tf);

    // Channel style, and the name could be built: send it.
    if (this.usesChannelProtocol() && channel) {
      this.send({ action: 'subscribe', channel });
      return;
    }

    // History style (`/ws/history`): send `symbol` and `timeframe`.
    if (this.usesHistoryProtocol()) {
      this.send({ action: 'subscribe', symbol, timeframe: tf });
      return;
    }

    // Old style: send a list with this one symbol.
    this.send({ type: 'subscribe', symbols: [symbol] });
  }

  // Tells the server to stop ONE stream. Same three styles as above.
  private sendUnsubscription(symbol: string, tf: string): void {
    // The channel name of this stream (null if it cannot be built).
    const channel = createCandleChannel(symbol, tf);

    // Channel style, and the name could be built: stop that channel.
    if (this.usesChannelProtocol() && channel) {
      this.send({ action: 'unsubscribe', channel });
      return;
    }

    // History style (`/ws/history`): stop by `symbol` and `timeframe`.
    if (this.usesHistoryProtocol()) {
      this.send({ action: 'unsubscribe', symbol, timeframe: tf });
      return;
    }

    // Old style: stop a list with this one symbol.
    this.send({ type: 'unsubscribe', symbols: [symbol] });
  }

  // True when the socket address uses the v2 path (the path ends there, or a
  // question mark with the token follows).
  private usesChannelProtocol(): boolean {
    return /\/ws\/v2(?:$|\?)/.test(this.url);
  }

  // True when the socket address uses the history path (same rule).
  private usesHistoryProtocol(): boolean {
    return /\/ws\/history(?:$|\?)/.test(this.url);
  }

  // Sends one message to the server, but only while the socket is open.
  // A message for a closed socket is simply dropped; that is safe, because
  // the open handler asks again for every stream.
  private send(payload: unknown): void {
    if (this.isSuspended || AppState.currentState === 'background') {
      return;
    }
    if (isCandlesLifecycleSuspended()) {
      return;
    }
    // Is the socket open right now?
    if (this.ws?.readyState === WebSocket.OPEN) {
      // Turn the object into JSON text and send it.
      this.ws.send(JSON.stringify(payload));
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.11: PLAN A RETRY
  // There is no limit on the number of retries: the wait grows from up to
  // 1 second to up to 30 seconds and then stays there, as long as streams
  // are wanted and the session is the same.
  // -------------------------------------------------------------------------

  private scheduleReconnect(identity: ActiveBrokerSessionIdentity): void {
    // Do not plan a retry when: the app is in the background / lifecycle-suspended,
    // the socket was closed on purpose, a retry is already waiting, or the session changed.
    if (
      this.isSuspended ||
      AppState.currentState === 'background' ||
      isCandlesLifecycleSuspended() ||
      this.manualDisconnect ||
      this.reconnectTimer ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // How long to wait: a random time inside a window that doubles with
    // every retry (see reconnectBackoff.ts).
    const delay = resolveFullJitterBackoffMs({
      // How many retries were already made (zero for the first one).
      attempt: this.reconnectAttempts,

      // The window of the first retry: 1 second.
      baseMs: RECONNECT_BASE_MS,

      // The window never grows above 30 seconds.
      capMs: RECONNECT_CAP_MS,
    });

    // Count this retry, so the next wait window is bigger.
    this.reconnectAttempts += 1;

    // Start the waiting timer.
    this.reconnectTimer = setTimeout(() => {
      // The timer has fired, so no retry is waiting any more.
      this.reconnectTimer = null;

      // Check again: still wanted, not paused or lifecycle-suspended, streams wanted, same session.
      if (
        !this.manualDisconnect &&
        !this.isSuspended &&
        !isCandlesLifecycleSuspended() &&
        this.subscriptions.size > 0 &&
        isActiveBrokerSessionCurrent(identity)
      ) {
        // All good: try to connect again.
        this.connect();
      }
    }, delay);
  }

  // Cancels a waiting retry (if there is one).
  private clearReconnectTimer(): void {
    // Only when a retry timer is waiting:
    if (this.reconnectTimer) {
      // stop the timer and forget it.
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.12: CLOSE THE SOCKET (the normal way)
  // -------------------------------------------------------------------------

  private teardownSocket(): void {
    // Stop the health check timer.
    this.clearStableConnectionTimer();

    // Reset the open time and the message counter.
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;

    // No socket: only make sure the state says "not connected", then leave.
    if (!this.ws) {
      this.isConnected = false;
      this.activeIdentity = null;
      return;
    }

    // Keep a handle on the old socket so we can close it below.
    const socket = this.ws;

    // Forget the socket and mark the service as not connected.
    this.ws = null;
    this.isConnected = false;
    this.activeIdentity = null;

    // Remove all event handlers, so the old socket cannot call us any more
    // (not even with its own close event).
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;

    // Close the old socket. A failure here (already closed) is ignored.
    try {
      socket.close();
    } catch (_error) {}
  }

  // -------------------------------------------------------------------------
  // SECTION 4.13: IS THE CONNECTION REALLY HEALTHY?
  // An open socket alone is no proof. The connection counts as healthy only
  // after it stayed open for 10 seconds AND delivered a good candle. Only
  // then is the retry counter set back to zero. Two places check this: the
  // message handler (on every good candle) and the timer below (exactly
  // 10 seconds after opening, for a candle that arrived earlier).
  // -------------------------------------------------------------------------

  private startStableConnectionTimer(
    // The socket that just opened.
    socket: WebSocket,

    // The session that socket belongs to.
    identity: ActiveBrokerSessionIdentity,
  ): void {
    // Stop an older health timer first, so only one runs.
    this.clearStableConnectionTimer();

    // Check once, 10 seconds from now.
    this.stableConnectionTimer = setTimeout(() => {
      // The timer has fired, so it is not running any more.
      this.stableConnectionTimer = null;

      // Healthy only when ALL of these are true: it is still the same socket,
      // it is still open, the app is on screen, the session is the same, and
      // the health rule says yes (open long enough and a good candle came).
      if (
        this.ws === socket &&
        socket.readyState === WebSocket.OPEN &&
        !this.isSuspended &&
        isActiveBrokerSessionCurrent(identity) &&
        hasStableConnectionSucceeded({
          connectedAt: this.connectedAt,
          now: Date.now(),
          acceptedPayloadCount: this.acceptedPayloadCount,
          stableAfterMs: STABLE_CONNECTION_MS,
        })
      ) {
        // Healthy: forget the earlier failed retries.
        this.markConnectionHealthy();
      }
    }, STABLE_CONNECTION_MS);
  }

  // Stops the health timer (if it is running).
  private clearStableConnectionTimer(): void {
    // Only when the timer is running:
    if (this.stableConnectionTimer) {
      // stop it and forget it.
      clearTimeout(this.stableConnectionTimer);
      this.stableConnectionTimer = null;
    }
  }

  // The connection is proven healthy.
  private markConnectionHealthy(): void {
    // Forget the earlier failed retries: the next drop starts with a short wait.
    this.reconnectAttempts = 0;

    // Set the open time and the counter back to zero. A zero open time makes
    // the health rule say "no" from now on, so this runs only once per socket.
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;

    // The health timer is not needed any more.
    this.clearStableConnectionTimer();
  }

  // -------------------------------------------------------------------------
  // SECTION 4.14: WATCH THE ACTIVE SESSION
  // The login token is part of the socket address, and the server checks it
  // only when the socket opens. So when the token is renewed, or the user
  // logs in again or switches broker or account, the old socket must be
  // closed at once and a new one opened.
  // -------------------------------------------------------------------------

  // Credential refreshes and broker/account transitions must never leave the
  // old socket alive. The coordinator may also disconnect explicitly; this
  // watcher is a synchronous isolation backstop.
  private startTokenWatcher(): void {
    // The watcher is already running: do not start a second one.
    if (this.tokenWatcherUnsubscribe) {
      return;
    }

    // Starting the watcher should not fail, but if it does it must not crash.
    try {
      // Get told about every session change. Keep the function that stops it.
      this.tokenWatcherUnsubscribe = subscribeActiveBrokerSession((event) => {
        // No stream is wanted: there is no socket to fix.
        if (this.subscriptions.size === 0) {
          return;
        }

        // Close the old socket right now (it carries the old token or
        // belongs to the old session).
        this.tearDownSocketSafe();

        // Cancel a waiting retry of the old session.
        this.clearReconnectTimer();

        // A new session starts with a fresh retry counter.
        this.reconnectAttempts = 0;

        // If the app is on screen and the new session has a trading socket
        // address, connect again for the new session.
        if (!this.isSuspended && event.activeSession?.tradeWsBase) {
          this.connect();
        }
      });
    } catch (_error) {
      // Starting failed: remember that no watcher is running.
      this.tokenWatcherUnsubscribe = null;
    }
  }

  // Stops watching the active session (used on logout).
  private stopTokenWatcher(): void {
    // Only when the watcher is running:
    if (this.tokenWatcherUnsubscribe) {
      // stop it (a failure is ignored),
      try {
        this.tokenWatcherUnsubscribe();
      } catch (_error) {}

      // and remember that it is not running any more.
      this.tokenWatcherUnsubscribe = null;
    }
  }
}
