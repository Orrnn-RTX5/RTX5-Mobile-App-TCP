/**
 * ============================================================================
 * FILE: socket.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the OLD ("legacy") general WebSocket of the app. A WebSocket is a
 *   connection to the server that stays open, so the server can push news to
 *   the phone at any time. On this socket the app can "subscribe" to a
 *   channel (a named topic). Today only one kind of channel is still used:
 *   the account channel. When a message arrives on it, the account data in
 *   the trading store is updated.
 *
 * WHY WE NEED IT
 *   Some older screens and hooks still ask for the account channel through
 *   this service. Live prices are NOT allowed here any more. Prices come only
 *   from the separate quote feed socket, so a price can never arrive from two
 *   places. This file refuses every price channel on purpose.
 *
 * WHO USES THIS FILE
 *   - src/query/websocket.ts : hooks that connect, subscribe and unsubscribe.
 *   - src/services/brokerSessionCoordinator.ts : disconnects on logout or
 *     when the user switches broker or account.
 *   - app/_layout.tsx : pauses the socket when the app goes to the background
 *     and wakes it up when the app comes back.
 *
 * HOW IT WORKS (step by step)
 *   1. Somebody subscribes to a channel. The channel name is remembered.
 *   2. If no socket is open, the service connects. It takes a snapshot of the
 *      active broker session and asks the broker API for the exact socket
 *      address. The address is never built or guessed in this file.
 *   3. When the socket opens, every remembered channel is sent to the server
 *      as a subscribe message.
 *   4. Each message from the server is checked: is this still the current
 *      socket, the current session, the right account? Only then is it used.
 *   5. If the socket closes, the service waits a little and connects again.
 *      Each wait is longer than the one before. After 10 tries it gives up.
 *      If the phone has no network, it waits for the network to come back.
 *   6. If the server closes with a "login rejected" code, it stops retrying.
 *   7. When the app goes to the background the socket is closed but the list
 *      of channels is kept. When the app returns, the socket is opened again.
 *   8. On logout everything is closed and the list of channels is emptied.
 *
 * WORDS YOU WILL SEE
 *   - singleton      : a class that has only ONE object for the whole app.
 *   - channel        : a named topic on the socket, like a radio station.
 *   - subscribe      : tell the server "send me the messages of this channel".
 *   - session        : one login of one account at one broker.
 *   - identity       : broker id + account login + session epoch together.
 *   - session epoch  : a counter that goes up on every login or account
 *                      switch. It lets us notice that a callback is too old.
 *   - reconnect      : open the socket again after it closed.
 *   - suspend/resume : pause while the app is in the background / continue.
 *   - teardown       : close a socket and remove its event handlers.
 *   - payload        : the content of one message.
 */

/** Legacy multi-channel trading socket, isolated to one immutable broker session. */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Tells us if the phone has a network connection (wifi or mobile data).
import NetInfo from '@react-native-community/netinfo';

// Tells us if the app is on screen ("active") or in the background.
import { AppState, Platform } from 'react-native';

// Tools to read the active broker session and to check if a saved identity
// is still the current one.
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  type ActiveBrokerSessionIdentity,
} from '../../state/activeBrokerSession';

// The store that holds trading data for the screens (here: the account).
import { useTradingState } from '../../state/tradingState';

// The broker API. It gives the exact socket address for the active session.
import { brokerApi } from '../brokerApi';
import { createFeedWebSocket } from './feedWebSocket';

// Says if a close code means "the server rejected our login".
import { isSocketAuthenticationFailure } from './socketClosePolicy';

// Says if a message belongs to our broker, account and session.
import { payloadMatchesSocketIdentity } from './socketPayloadIdentity';

// Hides secrets (tokens, passwords) before something is written to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';
import { isLinkDownNetwork, reportNetworkSuccess, updateNetworkQualityFromNetInfo } from '../../utils/networkQuality';
import { isLoopbackBridgeUrl } from '../../utils/loopbackBridgeReady';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../../utils/apiLatency';
import {
  hasStableConnectionSucceeded,
  resolveFullJitterBackoffMs,
} from './reconnectBackoff';

const HEARTBEAT_PING_INTERVAL_MS = 20_000;
const HEARTBEAT_PONG_TIMEOUT_MS = 15_000;
const STABLE_CONNECTION_MS = 10_000;
const RECONNECT_BASE_DELAY_MS = 2_000;
const RECONNECT_CAP_DELAY_MS = 30_000;

// ----------------------------------------------------------------------------
// SECTION 2: MESSAGE TYPES (what the app may send to the server)
// ----------------------------------------------------------------------------

// A message that starts or stops one channel.
type SubscriptionMessage = {
  // Start listening or stop listening.
  type: 'subscribe' | 'unsubscribe';

  // The name of the channel.
  channel: string;
};

// Every message this socket may send: a channel message, a "ping" (are you
// there?) or a request for the list of channels.
type WsMessage = SubscriptionMessage | { type: 'ping' | 'get_channels' };

// ----------------------------------------------------------------------------
// SECTION 3: SMALL HELPERS
// ----------------------------------------------------------------------------

/** Recoverable transport diagnostics: dev builds only, console.log (no LogBox toast). */
const logTradingSocketDiagnostic = (...args: unknown[]): void => {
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

/**
 * Legacy general-purpose channel service. The endpoint is never derived: it
 * can connect only to the active session's exact validated tradeWsBase.
 */
export class WebSocketService {
  // -------------------------------------------------------------------------
  // SECTION 4.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // The one shared object of this class (see the singleton getter below).
  private static instance: WebSocketService;

  // The open socket, or null when there is none.
  private ws: WebSocket | null = null;

  // How many reconnect tries were made since the last good connection.
  private reconnectAttempts = 0;

  // True while the socket is open and ready.
  private isConnected = false;

  // True when somebody wants the connection. False after logout.
  private shouldReconnect = false;

  // True while the app is in the background. On iOS cold launch AppState.currentState
  // can initially be 'unknown' or 'inactive', so only treat explicit 'background' as suspended.
  private isSuspended = AppState.currentState === 'background';

  // True while we wait for the broker API to give us the socket address.
  // It stops two connection attempts from running at the same time.
  private isResolvingSocketUrl = false;

  // The session that the open socket belongs to, or null.
  private activeIdentity: ActiveBrokerSessionIdentity | null = null;

  // The function that stops listening to network changes, or null.
  private netInfoUnsubscribe: (() => void) | null = null;

  // The waiting timer for the next retry, or null when none is waiting.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Heartbeat interval + pong timeout to detect half-open/NAT-dropped sockets.
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private pongTimeout: ReturnType<typeof setTimeout> | null = null;

  // Stable-connection timer & counters so reconnectAttempts resets only after
  // sustained uptime + valid traffic (never on TCP open alone).
  private stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;
  private connectedAt = 0;
  private lastDataTime = 0;
  private acceptedPayloadCount = 0;

  // The names of all channels the app wants. It is kept while the socket is
  // closed, so the channels can be requested again after a reconnect.
  private activeSubscriptions: Set<string> = new Set();

  // The constructor is private so nobody can create a second object.
  private constructor() {}

  // -------------------------------------------------------------------------
  // SECTION 4.2: GET THE ONE SHARED OBJECT / READ THE STATUS
  // -------------------------------------------------------------------------

  // Returns the single shared object. It is created on the first call.
  public static getInstance(): WebSocketService {
    // No object yet: create it now.
    if (!WebSocketService.instance) {
      WebSocketService.instance = new WebSocketService();
    }

    // Always give back the same object.
    return WebSocketService.instance;
  }

  // Tells the caller if the socket is open right now.
  public getConnectionStatus(): boolean {
    return this.isConnected;
  }

  // -------------------------------------------------------------------------
  // SECTION 4.3: CONNECT
  // -------------------------------------------------------------------------

  // Public entry: "please make sure the socket is connected".
  public connect(): void {
    // Take a snapshot of the active broker session (may be missing).
    const capture = captureActiveBrokerSession();

    // No session, or the session has no checked trading socket address:
    if (!capture?.session.tradeWsBase) {
      // there is nowhere to connect, so stop wanting a connection,
      this.shouldReconnect = false;

      // write a note for developers,
      logTradingSocketDiagnostic('[WebSocket] Active broker has no validated trading WebSocket endpoint.');

      // and leave.
      return;
    }

    // Remember that a connection is wanted from now on.
    this.shouldReconnect = true;

    // The app is in the background or lifecycle-suspended: do not open now.
    if (
      this.isSuspended ||
      isTimedFetchBackgroundSuspended() ||
      isTimedFetchOtaReloadQuiesced()
    ) return;

    // Start connecting for this exact session. "void" means we do not wait
    // for the result here.
    void this.connectForIdentity(getActiveBrokerSessionIdentity(capture.session));
  }

  // Does the real work of opening the socket for one session.
  private async connectForIdentity(identity: ActiveBrokerSessionIdentity): Promise<void> {
    // Stop when any of these is true: nobody wants a connection, the app is
    // in the background / lifecycle-suspended, the session is not the current
    // one any more, or another attempt is already asking for the socket address.
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      isTimedFetchBackgroundSuspended() ||
      isTimedFetchOtaReloadQuiesced() ||
      !isActiveBrokerSessionCurrent(identity) ||
      this.isResolvingSocketUrl
    ) {
      return;
    }

    // Stop when a socket for this same session is already open or opening.
    // We must not create a second one.
    if (
      (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) &&
      sameIdentity(this.activeIdentity, identity)
    ) {
      return;
    }

    // Mark that we are now asking for the socket address.
    this.isResolvingSocketUrl = true;

    // The address will be stored here.
    let wsUrl = '';
    try {
      // Ask the broker API for the exact address. This takes a moment
      // because it may need to refresh the login token first.
      wsUrl = await brokerApi.getWebSocketUrl();
    } catch (error) {
      // Asking failed. We are not asking any more.
      this.isResolvingSocketUrl = false;

      // Only react if the connection is still wanted for this same session.
      if (
        !this.isSuspended &&
        !isTimedFetchBackgroundSuspended() &&
        !isTimedFetchOtaReloadQuiesced() &&
        this.shouldReconnect &&
        isActiveBrokerSessionCurrent(identity)
      ) {
        // Write a note for developers and plan a retry.
        logTradingSocketDiagnostic('[WebSocket] Trading WebSocket URL unavailable.', error);
        this.attemptReconnect(identity);
      }

      // Nothing more can be done in this attempt.
      return;
    }

    // Asking is finished.
    this.isResolvingSocketUrl = false;

    // Things may have changed while we waited: the app went to the
    // background / lifecycle-suspended, a logout happened, no address came
    // back, or the user switched to another session.
    if (
      this.isSuspended ||
      isTimedFetchBackgroundSuspended() ||
      isTimedFetchOtaReloadQuiesced() ||
      !this.shouldReconnect ||
      !wsUrl ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      // Look at the session that is active now.
      const current = captureActiveBrokerSession();

      // If a connection is still wanted, we are not suspended, and that
      // session can be reached, start again from the top for the new session.
      if (
        !this.isSuspended &&
        !isTimedFetchBackgroundSuspended() &&
        !isTimedFetchOtaReloadQuiesced() &&
        this.shouldReconnect &&
        current?.session.tradeWsBase
      ) this.connect();

      // The address we got belongs to the old situation, so do not use it.
      return;
    }

    // Re-verify post-await readyState/identity so concurrent dials never overwrite a live socket.
    if (
      (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) &&
      sameIdentity(this.activeIdentity, identity)
    ) {
      return;
    }

    // Never dial a non-loopback remote WebSocket while the OS explicitly reports
    // NETWORK_LOST (`isLinkDownNetwork()`), avoiding OkHttp/Okio buffer races on
    // Android offline pause -> resume (`RTX5-MOBILE-4C`); defer to NetInfo recovery.
    if (!isLoopbackBridgeUrl(wsUrl) && isLinkDownNetwork()) {
      this.attemptReconnect(identity);
      return;
    }

    // Close an old socket first, so two sockets never live together.
    if (this.ws) this.teardownSocket();
    try {
      // Open the new socket via the loopback-rewriting feed WebSocket wrapper.
      const socket = createFeedWebSocket(wsUrl, Platform.OS);

      // Remember it as the current socket.
      this.ws = socket;

      // Remember which session it belongs to.
      this.activeIdentity = identity;

      // ---- EVENT: the socket is open --------------------------------------
      socket.onopen = () => {
        // Safety check. If this is no longer the current socket, or the app
        // went to the background, or the session changed: close it and stop.
        if (this.ws !== socket || this.isSuspended || !isActiveBrokerSessionCurrent(identity)) {
          socket.close();
          return;
        }

        // The connection is ready. Do not reset `reconnectAttempts` on TCP open
        // alone; gate backoff reset on sustained stable uptime + valid traffic.
        this.isConnected = true;
        this.connectedAt = Date.now();
        this.lastDataTime = this.connectedAt;
        this.acceptedPayloadCount = 0;
        reportNetworkSuccess();
        this.clearNetInfoListener();

        this.startHeartbeat(identity);
        this.startStableConnectionTimer(socket, identity);

        // Ask the server again for every channel the app wants. The server
        // forgets all channels when a socket closes.
        this.activeSubscriptions.forEach((channel) => {
          this.send({ type: 'subscribe', channel }, identity);
        });
      };

      // ---- EVENT: a message arrived ---------------------------------------
      socket.onmessage = (event) => {
        // Ignore messages from an old socket, while in the background, or
        // for a session that is not current any more.
        if (this.ws !== socket || this.isSuspended || !isActiveBrokerSessionCurrent(identity)) return;
        try {
          this.lastDataTime = Date.now();
          this.clearPongTimeout();

          // The message is text in JSON form. Turn it into an object and
          // hand it to the message handler.
          const accepted = this.handleMessage(JSON.parse(event.data as string), identity);
          if (accepted) {
            this.acceptedPayloadCount += 1;
            if (
              hasStableConnectionSucceeded({
                connectedAt: this.connectedAt,
                now: this.lastDataTime,
                acceptedPayloadCount: this.acceptedPayloadCount,
                stableAfterMs: STABLE_CONNECTION_MS,
              })
            ) {
              this.markConnectionHealthy();
            }
          }
        } catch (error) {
          // The text was not valid JSON. Note it and carry on.
          logTradingSocketDiagnostic('[WebSocket] Error parsing message', error);
        }
      };

      // ---- EVENT: the socket closed ---------------------------------------
      socket.onclose = (event) => {
        // A close event of an old socket is not interesting.
        if (this.ws !== socket) return;

        // Stop heartbeat and stable-connection timers before clearing socket state.
        this.stopHeartbeat();
        this.clearStableConnectionTimer();

        // Forget the socket and mark the service as not connected.
        this.ws = null;
        this.isConnected = false;
        this.activeIdentity = null;
        this.connectedAt = 0;
        this.acceptedPayloadCount = 0;

        // Did the server close because it rejected our login?
        if (isSocketAuthenticationFailure(event?.code)) {
          // Yes: trying again with the same login cannot work. Stop.
          this.shouldReconnect = false;
          return;
        }

        // Any other reason: try again, but only for the current session.
        if (isActiveBrokerSessionCurrent(identity)) this.attemptReconnect(identity);
      };

      // ---- EVENT: a connection error --------------------------------------
      socket.onerror = () => {
        // Only note it for the current socket and session. No retry is
        // started here, because a close event always follows an error.
        if (this.ws === socket && isActiveBrokerSessionCurrent(identity)) {
          logTradingSocketDiagnostic('[WebSocket] Trading connection error.');
        }
      };
    } catch (error) {
      // Creating the socket itself failed (for example a bad address).
      logTradingSocketDiagnostic('[WebSocket] Connection initialization failed.', error);

      // Plan a retry.
      this.attemptReconnect(identity);
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.4: STOP, PAUSE AND CONTINUE
  // -------------------------------------------------------------------------

  // Full stop. Used on logout and on a broker or account switch.
  // Everything is forgotten, also the list of wanted channels.
  public disconnect(): void {
    // Nobody wants the connection any more.
    this.shouldReconnect = false;

    // Start the retry counter from zero for the next login.
    this.reconnectAttempts = 0;

    // Forget every wanted channel.
    this.activeSubscriptions.clear();

    // Cancel a waiting retry.
    this.clearReconnectTimer();

    // Stop waiting for the network to come back.
    this.clearNetInfoListener();

    // Close the socket.
    this.teardownSocket();
  }

  // Pause. Used when the app goes to the background.
  // The socket is closed to save battery and data, but the wish to be
  // connected and the wanted channels are KEPT, so resume can rebuild all.
  public suspend(): void {
    // Already paused: nothing to do.
    if (this.isSuspended) return;

    // Mark the service as paused. Every callback checks this flag.
    this.isSuspended = true;

    // Cancel a waiting retry.
    this.clearReconnectTimer();

    // Stop waiting for the network to come back.
    this.clearNetInfoListener();

    // Close the socket.
    this.teardownSocket();
  }

  // Continue. Used when the app comes back to the screen.
  public resume(): void {
    // Not paused: nothing to do.
    if (!this.isSuspended) return;

    // The service is active again.
    this.isSuspended = false;

    // Open a socket only if a connection is wanted and at least one channel
    // is wanted. Without channels the socket would have no work.
    if (!this.shouldReconnect || this.activeSubscriptions.size === 0) return;

    // Take a fresh snapshot of the active session.
    const capture = captureActiveBrokerSession();

    // Without a socket address or without a login token we cannot connect.
    if (!capture?.session.tradeWsBase || !capture.credentials.accessToken) return;

    // Connect for the session that is active now.
    void this.connectForIdentity(getActiveBrokerSessionIdentity(capture.session));
  }

  // -------------------------------------------------------------------------
  // SECTION 4.5: SUBSCRIBE AND UNSUBSCRIBE TO CHANNELS
  // -------------------------------------------------------------------------

  // Start listening to one channel.
  public subscribe(channel: string): void {
    // Clean the name: make it text and cut spaces at both ends.
    const normalized = String(channel ?? '').trim();

    // Price channels are forbidden on this socket. Live prices must come
    // only from the quote feed socket, so they can never be doubled.
    if (normalized === 'prices' || normalized.startsWith('quotes.')) {
      // Report the wrong use loudly and do nothing else.
      console.error('[WebSocket] Quote channels are disabled; executable quotes use /ws/feed only.');
      return;
    }

    // An empty name, or a channel we already listen to: nothing to do.
    if (!normalized || this.activeSubscriptions.has(normalized)) return;

    // Remember the channel as wanted.
    this.activeSubscriptions.add(normalized);

    // Socket is open: tell the server right now.
    if (this.isConnected && this.activeIdentity) {
      this.send({ type: 'subscribe', channel: normalized }, this.activeIdentity);
    } else {
      // Socket is not open: connect. The channel is sent when it opens.
      this.connect();
    }
  }

  // Stop listening to one channel.
  public unsubscribe(channel: string): void {
    // Clean the name the same way as in subscribe.
    const normalized = String(channel ?? '').trim();

    // Remove it from the wanted list. If it was not in the list, stop here.
    if (!this.activeSubscriptions.delete(normalized)) return;

    // Socket is open: tell the server to stop sending this channel.
    if (this.isConnected && this.activeIdentity) {
      this.send({ type: 'unsubscribe', channel: normalized }, this.activeIdentity);
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.6: SEND ONE MESSAGE
  // -------------------------------------------------------------------------

  // Sends one message to the server, but only when the socket is open and foregrounded.
  private send(message: WsMessage, identity: ActiveBrokerSessionIdentity): void {
    if (this.isSuspended || AppState.currentState === 'background') {
      return;
    }
    if (isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced()) {
      return;
    }
    // All three must be true: the socket is open, the socket belongs to the
    // same session as the caller, and that session is still the current one.
    if (
      this.ws?.readyState === WebSocket.OPEN &&
      sameIdentity(this.activeIdentity, identity) &&
      isActiveBrokerSessionCurrent(identity)
    ) {
      // Turn the message object into JSON text and send it.
      this.ws.send(JSON.stringify(message));
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.7: RECONNECT AFTER A FAILURE
  // -------------------------------------------------------------------------

  // Plans the next connection try after a failure. Never permanently gives up;
  // caps full-jitter exponential backoff at 30 seconds.
  private attemptReconnect(identity: ActiveBrokerSessionIdentity): void {
    // Do nothing when: no connection is wanted, the app is in the
    // background / lifecycle-suspended, a retry is already waiting, or the session changed.
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      isTimedFetchBackgroundSuspended() ||
      isTimedFetchOtaReloadQuiesced() ||
      this.reconnectTimer ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // First ask the phone if it has a network at all. The answer comes later.
    void NetInfo.fetch().then((network) => {
      // The situation may have changed while we waited for the answer.
      if (
        this.isSuspended ||
        isTimedFetchBackgroundSuspended() ||
        isTimedFetchOtaReloadQuiesced() ||
        !this.shouldReconnect ||
        this.reconnectTimer ||
        !isActiveBrokerSessionCurrent(identity)
      ) return;

      updateNetworkQualityFromNetInfo(network);

      // Pause reconnects ONLY on genuine OS link-down / airplane mode (`isConnected === false`).
      // Flaky `isInternetReachable === false` probes must never hard-deadlock WS reconnects.
      const linkDown = network.isConnected === false;
      if (linkDown) {
        // Start listening for network changes, but only once.
        if (!this.netInfoUnsubscribe) {
          // The listener gives back a function that stops the listening.
          this.netInfoUnsubscribe = NetInfo.addEventListener((nextNetwork) => {
            updateNetworkQualityFromNetInfo(nextNetwork);
            // Keep waiting while the app is in the background/inactive/OTA-quiesced,
            // the network link is still down, or the session is not current any more.
            if (
              this.isSuspended ||
              AppState.currentState !== 'active' ||
              isTimedFetchBackgroundSuspended() ||
              isTimedFetchOtaReloadQuiesced() ||
              nextNetwork.isConnected !== true ||
              !isActiveBrokerSessionCurrent(identity)
            ) return;

            // The network is back: stop listening and connect at once.
            this.clearNetInfoListener();
            void this.connectForIdentity(identity);
          });
        }

        // Do not start a timer while link is down.
        return;
      }

      // Compute capped full-jitter exponential backoff (2s base, 30s cap) without permanent give-up.
      const delay = resolveFullJitterBackoffMs({
        attempt: this.reconnectAttempts,
        baseMs: RECONNECT_BASE_DELAY_MS,
        capMs: RECONNECT_CAP_DELAY_MS,
      });
      this.reconnectAttempts += 1;

      // Start the waiting timer.
      this.reconnectTimer = setTimeout(() => {
        // The timer has fired, so it is not waiting any more.
        this.reconnectTimer = null;

        // Connect again unless the app went to the background or lifecycle-suspended meanwhile.
        if (
          !this.isSuspended &&
          !isTimedFetchBackgroundSuspended() &&
          !isTimedFetchOtaReloadQuiesced()
        ) {
          void this.connectForIdentity(identity);
        }
      }, delay);
    });
  }

  // Starts periodic ping + pong timeout mirroring BrokerRealtimeService so
  // half-open/NAT-dropped connections self-heal instead of sitting OPEN forever.
  private startHeartbeat(identity: ActiveBrokerSessionIdentity): void {
    this.stopHeartbeat();
    this.heartbeatInterval = setInterval(() => {
      // On transient iOS `inactive` (Face ID, notification banner, incoming call, Control Center),
      // skip this single ping tick without permanently killing `this.heartbeatInterval`.
      const isHardSuspended =
        this.isSuspended ||
        AppState.currentState === 'background' ||
        isTimedFetchOtaReloadQuiesced();
      if (!isHardSuspended && isTimedFetchBackgroundSuspended()) {
        return;
      }
      if (isHardSuspended) {
        this.stopHeartbeat();
        return;
      }
      if (!sameIdentity(this.activeIdentity, identity) || !isActiveBrokerSessionCurrent(identity)) {
        this.teardownSocket();
        return;
      }
      const socket = this.ws;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        return;
      }
      const pingTime = Date.now();
      this.clearPongTimeout();
      this.send({ type: 'ping' }, identity);
      this.pongTimeout = setTimeout(() => {
        this.pongTimeout = null;
        if (
          this.ws !== socket ||
          this.lastDataTime > pingTime ||
          this.isSuspended ||
          AppState.currentState === 'background' ||
          isTimedFetchBackgroundSuspended() ||
          isTimedFetchOtaReloadQuiesced()
        ) {
          return;
        }
        try {
          socket.close(4000, 'WebSocket heartbeat timeout');
        } catch {
          // Socket already closing.
        }
      }, HEARTBEAT_PONG_TIMEOUT_MS);
    }, HEARTBEAT_PING_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.clearPongTimeout();
  }

  private clearPongTimeout(): void {
    if (this.pongTimeout) {
      clearTimeout(this.pongTimeout);
      this.pongTimeout = null;
    }
  }

  private startStableConnectionTimer(socket: WebSocket, identity: ActiveBrokerSessionIdentity): void {
    this.clearStableConnectionTimer();
    this.stableConnectionTimer = setTimeout(() => {
      this.stableConnectionTimer = null;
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
        this.markConnectionHealthy();
      }
    }, STABLE_CONNECTION_MS);
  }

  private clearStableConnectionTimer(): void {
    if (this.stableConnectionTimer) {
      clearTimeout(this.stableConnectionTimer);
      this.stableConnectionTimer = null;
    }
  }

  private markConnectionHealthy(): void {
    this.reconnectAttempts = 0;
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;
    this.clearStableConnectionTimer();
  }

  // -------------------------------------------------------------------------
  // SECTION 4.8: CLEAN-UP HELPERS
  // -------------------------------------------------------------------------

  // Cancels the waiting retry, if there is one.
  private clearReconnectTimer(): void {
    // Stop the timer when it exists.
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    // Mark that no retry is waiting.
    this.reconnectTimer = null;
  }

  // Stops listening for network changes, if we were listening.
  private clearNetInfoListener(): void {
    // Call the stop function when it exists.
    this.netInfoUnsubscribe?.();

    // Mark that we are not listening any more.
    this.netInfoUnsubscribe = null;
  }

  // Closes the socket quietly, without starting a reconnect.
  private teardownSocket(): void {
    // Stop heartbeat and stable-connection timers first.
    this.stopHeartbeat();
    this.clearStableConnectionTimer();

    // Keep a local copy of the socket so we can still close it below.
    const socket = this.ws;

    // Forget the socket and reset the connection state first.
    this.ws = null;
    this.isConnected = false;
    this.activeIdentity = null;
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;

    // There was no socket: nothing to close.
    if (!socket) return;

    // Remove all event handlers. This way the close below does not call our
    // own close handler, which would otherwise try to reconnect.
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;

    // Now really close the connection.
    socket.close();
  }

  // -------------------------------------------------------------------------
  // SECTION 4.9: HANDLE ONE MESSAGE FROM THE SERVER
  // -------------------------------------------------------------------------

  // Checks one parsed message and stores its data when it is valid.
  // Returns true for any identity-validated server payload (including pong/ack)
  // so stable-connection gating knows traffic is flowing.
  private handleMessage(payload: unknown, identity: ActiveBrokerSessionIdentity): boolean {
    // The socket must still belong to this session, and the session must
    // still be the current one. Otherwise drop the message.
    if (!sameIdentity(this.activeIdentity, identity) || !isActiveBrokerSessionCurrent(identity)) return false;

    // The message itself must not name another broker, account or session.
    if (!payloadMatchesSocketIdentity(payload, identity)) return false;

    // Take the three fields we need out of the message.
    const { type, channel, data } = payload as Record<string, any>;

    // Replies like "subscribed" or "pong" confirm connection liveness.
    if (type !== 'channel_message' || typeof channel !== 'string') {
      return type === 'pong' || type === 'subscribed' || type === 'unsubscribed';
    }

    // Get the trading store so we can write into it.
    const store = useTradingState.getState();

    // A message on an account channel carries the newest account data.
    if (channel.startsWith('account.')) {
      // Save it. Screens that show the account update by themselves.
      store.setAccount(data);
    }

    return true;
  }
}

// ----------------------------------------------------------------------------
// SECTION 5: THE SHARED OBJECT
// ----------------------------------------------------------------------------

// The one object that the rest of the app imports and uses.
export const wsService = WebSocketService.getInstance();
