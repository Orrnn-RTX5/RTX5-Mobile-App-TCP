/**
 * ============================================================================
 * FILE: accountSocket.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the ACCOUNT socket of the app. A WebSocket is a connection to the
 *   server that stays open, so the server can push news to the phone at any
 *   time. On this socket the app listens to the live numbers of the trading
 *   account (balance, equity, margin, free margin, margin level, floating
 *   profit) and to changes of the open positions (trades). Each message is
 *   checked and then written into two stores: the live account store and the
 *   positions store. The screens read those stores and update by themselves.
 *
 * WHY WE NEED IT
 *   Account numbers change every second while trades are open. Asking the
 *   server again and again would be slow and costly. A socket lets the server
 *   send each change the moment it happens.
 *
 * WHO USES THIS FILE
 *   - app/_layout.tsx : pauses this socket when the app goes to the
 *     background and lets it continue when the app comes back.
 *   - src/services/brokerSessionCoordinator.ts : stops it fully on logout and
 *     when the user switches broker or account.
 *   NOTE: at the time of writing, no code in the app calls the connect method
 *   of this service. Live account numbers and positions now arrive on the
 *   main trading socket (BrokerRealtimeService). Because the continue step
 *   only reconnects when a connection was asked for earlier, this socket
 *   stays closed in today's app. It is still wired to the pause, continue and
 *   stop steps, so it behaves safely if it is used again.
 *
 * HOW IT WORKS (step by step)
 *   1. Somebody asks to connect. The service takes a snapshot of the active
 *      broker session (broker, account, session epoch). Without a session it
 *      stops and waits for the next login.
 *   2. It asks the broker API for the exact socket address of that session.
 *      The address is never built or guessed in this file.
 *   3. When the socket opens, it subscribes to five channels of the account:
 *      metrics, account, positions, orders and history. It also starts a
 *      heartbeat: a small ping message every 15 seconds keeps the line alive.
 *   4. Each message is checked: is this still the current socket, the current
 *      session and the right account? Only then is it used:
 *        - account numbers go into the live account store,
 *        - position lists and position changes go into the positions store,
 *        - an order status message asks the server for a fresh positions list.
 *   5. If the socket closes, the service waits and connects again. The wait
 *      doubles each time (2, 4, 8, then 10 seconds). After 5 tries it stops
 *      until the next login.
 *   6. If the server closes with a "login rejected" code, it stops at once.
 *   7. When the app goes to the background the socket is closed, but the
 *      account numbers and positions stay in the stores, so the screens still
 *      show the last values. When the app comes back, the socket opens again.
 *   8. On logout or account switch everything is closed and the stores of
 *      the old account are emptied.
 *
 * WORDS YOU WILL SEE
 *   - singleton      : a class that has only ONE object for the whole app.
 *   - channel        : a named topic on the socket, like a radio station. Here
 *                      the name is the topic plus the account number.
 *   - subscribe      : tell the server "send me the messages of this channel".
 *   - session        : one login of one account at one broker.
 *   - identity       : broker id + account login + session epoch together.
 *   - session epoch  : a counter that goes up on every login or account
 *                      switch. It lets us notice that a callback is too old.
 *   - payload        : the content of one message.
 *   - metrics        : the live account numbers (balance, equity, margin ...).
 *   - position       : one open trade.
 *   - snapshot       : a list of positions sent in one message. A FULL
 *                      snapshot is the complete list; positions missing from
 *                      it are closed. A partial one only lists some positions.
 *   - upsert         : add the item when it is new, or update it when it exists.
 *   - heartbeat      : a small message sent on a timer to keep the line alive.
 *   - reconnect      : open the socket again after it closed.
 *   - suspend/resume : pause while the app is in the background / continue.
 *   - teardown       : close a socket and remove its event handlers.
 */

/**
 * Core module: accountSocket.ts
 *
 * Singleton WebSocket service for live account data.
 *
 * Protocol:
 *   1. Connect to the active session's exact validated tradeWsBase using the
 *      credential URL returned by brokerApi.
 *   2. Subscribe: { "action": "subscribe", "channel": "metrics.LOGIN" }
 *                  { "action": "subscribe", "channel": "positions.LOGIN" }
 *
 *   - metrics.LOGIN   -> balance, equity, margin, free margin, margin level, floating
 *   - positions.LOGIN -> live profit per open trade (position updates)
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The store that holds the live account numbers for the screens.
import { useLiveAccountState } from '../../state/liveAccountState';

// Tells us if the app is on screen ("active") or in the background, plus platform OS.
import { AppState, Platform } from 'react-native';

// Opens native mobile WebSockets with an explicit empty Origin header.
import { createFeedWebSocket } from './feedWebSocket';

// The store that holds the list of open positions for the screens.
import { usePositionsState } from '../../state/positionsState';

// The broker API. It gives the exact socket address for the active session.
import { brokerApi } from '../brokerApi';

// Says if a close code means "the server rejected our login".
import { isSocketAuthenticationFailure } from './socketClosePolicy';

// Says if a message belongs to our broker, account and session.
import { payloadMatchesSocketIdentity } from './socketPayloadIdentity';

// Tools to take a snapshot of the active broker session and to check if a
// saved identity is still the current one.
import {
  captureActiveBrokerSession,
  isActiveBrokerSessionCurrent,
} from '../../state/activeBrokerSession';

// Helpers of this socket: read account numbers from a message, build the
// socket session from the snapshot, and the type of that session.
import {
  extractLiveAccountMetrics,
  resolveAccountWsSession,
  type AccountWsSession,
} from './accountSocket.helpers';

// Hides secrets (tokens, passwords) before something is written to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';
import { isLinkDownNetwork } from '../../utils/networkQuality';
import { isLoopbackBridgeUrl } from '../../utils/loopbackBridgeReady';

type LazyNetInfoState = {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
};

type LazyNetInfoModule = {
  fetch?: () => Promise<LazyNetInfoState>;
  addEventListener?: (listener: (state: LazyNetInfoState) => void) => () => void;
};

const loadNetInfoSafe = (): LazyNetInfoModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-community/netinfo') as { default?: LazyNetInfoModule } & LazyNetInfoModule;
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
};

type LazyApiLatencyModule = {
  isTimedFetchBackgroundSuspended?: () => boolean;
  isTimedFetchOtaReloadQuiesced?: () => boolean;
};

const loadApiLatencySafe = (): LazyApiLatencyModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../utils/apiLatency') as LazyApiLatencyModule;
  } catch {
    return null;
  }
};

// ----------------------------------------------------------------------------
// SECTION 2: DEBUG LOGGING
// The log notes of this socket are OFF by default. A developer can switch
// them on with a setting in the environment file. Secrets are always hidden.
// ----------------------------------------------------------------------------

// True only when the debug switch EXPO_PUBLIC_DEBUG_ACCOUNT_WS is set to true.
// The first check avoids a crash where no "process" object exists.
const DEBUG_ACCOUNT_WS =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_ACCOUNT_WS === 'true';

// Writes a normal note for developers (for example that the socket opened).
const logAccountWsDiagnostic = (...args: Parameters<typeof console.log>) => {
  // Only when the debug switch is on.
  if (DEBUG_ACCOUNT_WS) {
    // Remove secrets from every value first, then print them.
    console.log(...args.map(redactDiagnosticValue));
  }
};

// Writes a note about a problem that the socket can recover from by itself.
// It also uses the normal log. In a development build a real warning would
// pop up a warning box on the screen; a normal log does not.
const warnAccountWsDiagnostic = (...args: Parameters<typeof console.log>) => {
  // Only when the debug switch is on.
  if (DEBUG_ACCOUNT_WS) {
    // Remove secrets from every value first, then print them.
    console.log(...args.map(redactDiagnosticValue));
  }
};

// ----------------------------------------------------------------------------
// SECTION 3: SMALL MESSAGE HELPERS
// ----------------------------------------------------------------------------

// Returns the value as a plain object, or null when it is not one.
// Arrays, numbers, texts and empty values all give null.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

// Makes event names easy to compare. The server may write the same event in
// different ways, for example POSITION_UPDATE or position-update. Both end up
// as the same name: small letters, with a dot in place of each run of
// underscores or dashes. A missing value becomes an empty text.
const normalizeEventName = (value: unknown): string =>
  // Turn the value into text,
  String(value ?? '')

    // cut spaces at both ends,
    .trim()

    // use small letters only,
    .toLowerCase()

    // and replace underscores and dashes with one dot.
    .replace(/[_-]+/g, '.');

// Finds the real content of a message. The server puts it in a field called
// data, payload or result (tried in that order). When none of them exists,
// the whole message is the content.
const getPayloadData = (payload: Record<string, unknown>): unknown =>
  payload.data ?? payload.payload ?? payload.result ?? payload;

// ----------------------------------------------------------------------------
// SECTION 4: FIND POSITIONS INSIDE A MESSAGE
// A positions message can have many shapes: one position, a list of
// positions, or a position wrapped inside other objects. The helpers below
// dig through the message and return a plain list of position objects.
// ----------------------------------------------------------------------------

// Checks if an object looks like ONE position (one open trade).
const isPositionLikeRecord = (record: Record<string, unknown>): boolean =>
  // Yes when it has any kind of ticket or id number,
  record.ticket !== undefined ||
  record.id !== undefined ||
  record.position_ticket !== undefined ||
  record.order_ticket !== undefined ||
  // or when it names a symbol AND has at least one typical trade field.
  (
    record.symbol !== undefined &&
    (
      record.volume !== undefined ||
      record.side !== undefined ||
      record.type !== undefined ||
      record.price_open !== undefined ||
      record.openPrice !== undefined ||
      record.profit !== undefined ||
      record.pnl !== undefined
    )
  );

// Copies the "what happened" fields of an object (event, type, action,
// status, state ...). These hints tell the positions store if a position
// was opened, changed or closed. A wrapper often holds the hint while the
// position itself sits inside, so the hints are handed down to the inside.
const getLifecycleHints = (record: Record<string, unknown>): Record<string, unknown> => {
  // Start with no hints.
  const hints: Record<string, unknown> = {};

  // Look at each known hint field.
  for (const key of ['event', 'type', 'action', 'status', 'state', 'position_state', 'positionStatus']) {
    // Copy the field only when the object has it.
    if (record[key] !== undefined) {
      hints[key] = record[key];
    }
  }

  // Give back the hints that were found (may be empty).
  return hints;
};

// Joins the hints of the wrapper with one position. The position's own
// fields are written last, so they win over the wrapper's hints.
const mergeLifecycleHints = (
  item: Record<string, unknown>,
  parentHints: Record<string, unknown>,
): Record<string, unknown> => ({
  ...parentHints,
  ...item,
});

// Digs through any value and returns every position found in it, as a flat
// list. The hints of the wrappers are added to each position. The visited
// list stops an endless loop when an object points back to itself.
const extractPositionItems = (
  value: unknown,
  parentHints: Record<string, unknown> = {},
  seen = new WeakSet<object>(),
): Record<string, unknown>[] => {
  // A list: dig through each element and join all results into one list.
  if (Array.isArray(value)) {
    return value.flatMap((item) => extractPositionItems(item, parentHints, seen));
  }

  // Anything else must be a plain object.
  const record = asRecord(value);

  // Not an object, or already visited on this walk: nothing to find here.
  if (!record || seen.has(record)) {
    return [];
  }

  // Remember that this object is now being read.
  seen.add(record);

  // The hints for the inside: the wrapper's hints plus this object's own.
  const hints = { ...parentHints, ...getLifecycleHints(record) };

  // This object is itself a position: return it with the wrapper's hints.
  // (Its own hint fields are already part of it.)
  if (isPositionLikeRecord(record)) {
    return [mergeLifecycleHints(record, parentHints)];
  }

  // Not a position: try the usual wrapper fields, in this order.
  for (const key of ['positions', 'items', 'data', 'payload', 'result', 'position', 'item']) {
    // The value inside this wrapper field.
    const nested = record[key];

    // Only look when the field exists.
    if (nested !== undefined) {
      // Dig into it, handing down the hints collected so far.
      const nestedItems = extractPositionItems(nested, hints, seen);

      // The first wrapper that holds positions gives the answer.
      if (nestedItems.length > 0) {
        return nestedItems;
      }
    }
  }

  // No positions anywhere inside this object.
  return [];
};

// Decides if a message carries a LIST of positions (a snapshot) and returns
// that list. Returns null when the message is not a list (then the caller
// treats it as single position changes). An empty list is still a list: it
// means "no positions", which is different from null.
const extractPositionSnapshot = (value: unknown): Record<string, unknown>[] | null => {
  // The content is a list itself: read the positions from it.
  if (Array.isArray(value)) {
    return extractPositionItems(value);
  }

  // Otherwise it must be a plain object.
  const record = asRecord(value);

  // Not an object: this is not a snapshot.
  if (!record) {
    return null;
  }

  // Look for a list inside the usual wrapper fields, in this order.
  for (const key of ['positions', 'items', 'data', 'result']) {
    // The value inside this wrapper field.
    const nested = record[key];

    // The first field that holds a list is the snapshot. The wrapper's
    // hints are handed down to each position in it.
    if (Array.isArray(nested)) {
      return extractPositionItems(nested, getLifecycleHints(record));
    }
  }

  // No list found: this is not a snapshot.
  return null;
};

// ----------------------------------------------------------------------------
// SECTION 5: IS THIS LIST THE FULL LIST OF POSITIONS?
// This matters a lot. When the server sends the FULL list, every position
// that is missing from it has been closed and must be removed from the
// screen. When the server sends only SOME positions (a partial update), the
// missing positions are still open and must be kept.
// ----------------------------------------------------------------------------

// Reads a yes / no flag that the server may send as true or as a word.
// Yes means: true, or one of the words true, full, complete or snapshot
// (any capital letters, any outer spaces). Everything else means no.
const isTruthySnapshotFlag = (value: unknown): boolean => {
  // The real value true: yes.
  if (value === true) {
    return true;
  }

  // A text value: check the word.
  if (typeof value === 'string') {
    // Cut outer spaces and use small letters, so the compare is simple.
    const normalized = value.trim().toLowerCase();

    // Yes only for one of the four accepted words.
    return normalized === 'true' || normalized === 'full' || normalized === 'complete' || normalized === 'snapshot';
  }

  // Anything else (false, numbers, missing): no.
  return false;
};

// Returns true when a positions list is the FULL list (so missing positions
// must be removed), and false when it may be only a part of the list.
// When there is no clear sign the answer is false, so positions are only
// removed when the server clearly says that the list is complete.
const isAuthoritativePositionSnapshot = (
  value: unknown,
  parentHints: Record<string, unknown> = {},
): boolean => {
  // The list's wrapper object (null when the value is a bare list).
  const record = asRecord(value);

  // Collect the event names from the outer message hints and from the
  // wrapper itself, all cleaned into the same simple form.
  const eventHints = [
    parentHints.event,
    parentHints.type,
    parentHints.action,
    record?.event,
    record?.type,
    record?.action,
  ].map(normalizeEventName);

  // The server says this is an UPDATE of some positions: not the full list.
  // This check comes first so it always wins.
  if (eventHints.some((hint) => hint === 'position.update' || hint === 'positions.update')) {
    return false;
  }

  // The server names this a snapshot or a full list: it is the full list.
  if (
    eventHints.some(
      (hint) =>
        hint === 'position.snapshot' ||
        hint === 'positions.snapshot' ||
        hint === 'positions.full' ||
        hint === 'account.snapshot',
    )
  ) {
    return true;
  }

  // The wrapper carries a yes flag that marks the list as complete.
  if (
    isTruthySnapshotFlag(record?.snapshot) ||
    isTruthySnapshotFlag(record?.is_snapshot) ||
    isTruthySnapshotFlag(record?.full) ||
    isTruthySnapshotFlag(record?.complete)
  ) {
    return true;
  }

  // No clear sign: treat it as a partial list.
  return false;
};

// ----------------------------------------------------------------------------
// SECTION 6: COMPARE TWO SOCKET SESSIONS
// ----------------------------------------------------------------------------

// Checks if two socket sessions are exactly the same. The left one may be
// missing (null) when no session is stored.
const sameAccountWsSession = (
  left: AccountWsSession | null,
  right: AccountWsSession,
): boolean => Boolean(
  // The left session must exist,
  left &&
  // with the same account number used in the channel names,
  left.login === right.login &&
  // the same broker,
  left.identity.brokerId === right.identity.brokerId &&
  // the same trading account,
  left.identity.accountLogin === right.identity.accountLogin &&
  // and the same login session (not an older one).
  left.identity.sessionEpoch === right.identity.sessionEpoch,
);

// ----------------------------------------------------------------------------
// SECTION 7: THE SERVICE CLASS
// ----------------------------------------------------------------------------

// The account socket service. Only one object of it exists (see SECTION 8).
class AccountWebSocketService {
  // -------------------------------------------------------------------------
  // SECTION 7.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // The one shared object of this class (see the singleton getter below).
  private static instance: AccountWebSocketService;

  // The open socket, or null when there is none.
  private ws: WebSocket | null = null;

  // The repeating heartbeat timer, or null when it is not running.
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;

  // The waiting timer for the next retry, or null when none is waiting.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // True when somebody wants the connection. False after logout, after a
  // rejected login and after too many failed tries.
  private shouldReconnect = false;

  // True while the app is in the background. On iOS cold launch AppState.currentState
  // can initially be 'unknown' or 'inactive', so only treat explicit 'background' as suspended.
  private isSuspended = AppState.currentState === 'background';

  // How many reconnect tries were made since the last good connection.
  private reconnectAttempts = 0;

  // After this many tries we stop trying until the next login.
  private readonly maxReconnectAttempts = 5;

  // The session (login + identity) that the socket was opened for, or null.
  private activeSession: AccountWsSession | null = null;

  // True while we wait for the broker API to give us the socket address.
  // It stops two connection attempts from running at the same time.
  private isResolvingSocketUrl = false;

  // Lazy NetInfo listener waiting for connectivity to return after offline drops.
  private netInfoUnsubscribe: (() => void) | null = null;
  private netInfoSessionKey: string | null = null;
  private isCheckingNetworkForReconnect = false;

  // The constructor is private so nobody can create a second object.
  private constructor() {}

  // -------------------------------------------------------------------------
  // SECTION 7.2: GET THE ONE SHARED OBJECT
  // -------------------------------------------------------------------------

  // Returns the single shared object. It is created on the first call.
  public static getInstance(): AccountWebSocketService {
    // No object yet: create it now.
    if (!AccountWebSocketService.instance) {
      AccountWebSocketService.instance = new AccountWebSocketService();
    }

    // Always give back the same object.
    return AccountWebSocketService.instance;
  }

  // -------------------------------------------------------------------------
  // SECTION 7.3: START, STOP, PAUSE AND CONTINUE
  // -------------------------------------------------------------------------

  // Public entry: "please connect for the account that is active now".
  public connect(): void {
    // Build the socket session from the active broker session.
    const desiredSession = this.resolveSession();

    // No usable session (no login, no token or no socket address):
    if (!desiredSession) {
      // close everything and wait for the next login,
      this.pauseUntilNextLogin();

      // and leave.
      return;
    }

    // Remember that a connection is wanted from now on.
    this.shouldReconnect = true;

    // A fresh request starts the retry counter from zero.
    this.reconnectAttempts = 0;

    // Cancel a retry that may still be waiting from before.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // A socket session is stored and it is NOT the one wanted now (the user
    // switched account, broker or login session):
    if (
      this.activeSession &&
      !sameAccountWsSession(this.activeSession, desiredSession)
    ) {
      // Account changed: clear stale metrics/positions immediately so the UI
      // does not keep rendering the old account while the new socket boots.
      // (In simple words: empty the account numbers and the positions list
      // of the old account right now.)
      useLiveAccountState.getState().resetMetrics();
      usePositionsState.getState().clearPositions();

      // Close the old account's socket. The numbers were just emptied above,
      // so this close does not need to empty them again.
      this.teardownSocket(false);
    }

    // The app is in the background or lifecycle-suspended: do not open now.
    if (this.isLifecycleSuspended()) return;

    // Start connecting. "void" means we do not wait for the result here.
    void this.doConnect();
  }

  // Full stop. Used on logout and on a broker or account switch.
  // Everything is forgotten and the stores of this account are emptied.
  public disconnect(): void {
    // Nobody wants the connection any more.
    this.shouldReconnect = false;

    // Start the retry counter from zero for the next login.
    this.reconnectAttempts = 0;

    // Forget the session of the socket.
    this.activeSession = null;

    // Cancel a waiting retry and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Empty the positions list, so the next account never sees these trades.
    usePositionsState.getState().clearPositions();

    // Close the socket AND empty the live account numbers (the true below).
    this.teardownSocket(true);
  }

  // Pause. Used when the app goes to the background.
  // The socket is closed to save battery and data, but the wish to be
  // connected is KEPT, so the continue step can open it again.
  public suspend(): void {
    // Already paused: nothing to do.
    if (this.isSuspended) return;

    // Mark the service as paused. Every callback checks this flag.
    this.isSuspended = true;

    // Cancel a waiting retry and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Close the socket only. The false below means: keep the account numbers
    // and the positions in the stores, so the screens still show the last
    // values while the app is away.
    this.teardownSocket(false);
  }

  // Continue. Used when the app comes back to the screen.
  public resume(): void {
    // Not paused: nothing to do.
    if (!this.isSuspended) return;

    // The service is active again.
    this.isSuspended = false;

    // Nobody asked for a connection before the pause: stay closed.
    if (!this.shouldReconnect) return;

    // Take a fresh snapshot of the active session.
    const session = this.resolveSession();

    // The session is gone (for example the user logged out meanwhile):
    if (!session) {
      // close everything and wait for the next login,
      this.pauseUntilNextLogin();

      // and leave.
      return;
    }

    // Remember the session that the new socket will be opened for.
    this.activeSession = session;

    // Connect again. We do not wait for the result here.
    void this.doConnect();
  }

  // -------------------------------------------------------------------------
  // SECTION 7.4: OPEN THE SOCKET
  // -------------------------------------------------------------------------

  // Builds the socket session from a fresh snapshot of the active broker
  // session. Returns null when there is no usable session.
  private resolveSession(): AccountWsSession | null {
    return resolveAccountWsSession(captureActiveBrokerSession());
  }

  // Does the real work of opening the socket for the active session.
  private async doConnect(): Promise<void> {
    // Stop when any of these is true: the app is in the background, another
    // attempt is already asking for the socket address, or a socket is
    // already open or opening. We must never create a second socket.
    if (
      this.isSuspended ||
      this.isLifecycleSuspended() ||
      this.isResolvingSocketUrl ||
      this.ws?.readyState === WebSocket.OPEN ||
      this.ws?.readyState === WebSocket.CONNECTING
    ) {
      return;
    }

    // Take a fresh snapshot of the session this socket will serve.
    const session = this.resolveSession();

    // No usable session: close everything and wait for the next login.
    if (!session) {
      this.pauseUntilNextLogin();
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

      // Only react if the app is on screen, the session is still the current
      // one and a connection is still wanted.
      if (
        !this.isLifecycleSuspended() &&
        isActiveBrokerSessionCurrent(session.identity) &&
        this.shouldReconnect
      ) {
        // Write a note for developers and plan a retry.
        warnAccountWsDiagnostic('[Account WS] Trading websocket unavailable.', error);
        this.attemptReconnect(session);
      }

      // Nothing more can be done in this attempt.
      return;
    }

    // Asking is finished.
    this.isResolvingSocketUrl = false;

    // Things may have changed while we waited: a logout happened, the app
    // went to the background, no address came back, or the user switched
    // to another session.
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      this.isLifecycleSuspended() ||
      !wsUrl ||
      !isActiveBrokerSessionCurrent(session.identity)
    ) {
      // If a connection is still wanted, we are not suspended, and a usable
      // session exists now, start again from the top for that session.
      if (!this.isLifecycleSuspended() && this.shouldReconnect && this.resolveSession()) {
        void this.doConnect();
      }

      // The address we got belongs to the old situation, so do not use it.
      return;
    }

    // Never dial a non-loopback remote WebSocket while the OS explicitly reports
    // NETWORK_LOST (`isLinkDownNetwork()`), avoiding OkHttp/Okio Android buffer
    // races on offline pause -> resume (`RTX5-MOBILE-4C`); wait for NetInfo recovery.
    if (!isLoopbackBridgeUrl(wsUrl) && isLinkDownNetwork()) {
      this.attachNetInfoReconnectListener(session);
      return;
    }

    // Remember which session the new socket belongs to.
    this.activeSession = session;

    try {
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
          !isActiveBrokerSessionCurrent(session.identity)
        ) {
          socket.close();
          return;
        }

        // Write a note for developers.
        logAccountWsDiagnostic('[Account WS] Connected');

        // It worked, so forget the earlier failed tries and any offline watcher.
        this.reconnectAttempts = 0;
        this.clearNetInfoListener();

        // Start the ping timer that keeps the line alive.
        this.startHeartbeat(session);

        // Different backend deployments still expose either `metrics.LOGIN`
        // or `account.LOGIN` for the same live account-summary stream.
        // `deals.LOGIN` is dropped (contract v3: nothing is sent on it).
        // (In simple words: ask for five channels of this account. Each
        // channel name is the topic, a dot, and the account number.)
        ['metrics', 'account', 'positions', 'orders', 'history'].forEach((channelPrefix) => {
          // Send one subscribe message per channel.
          this.send({ action: 'subscribe', channel: `${channelPrefix}.${session.login}` });
        });
      };

      // ---- EVENT: a message arrived ---------------------------------------
      socket.onmessage = (event) => {
        // Ignore messages from an old socket, while in the background, or
        // for a session that is not current any more.
        if (
          this.ws !== socket ||
          this.isSuspended ||
          !isActiveBrokerSessionCurrent(session.identity)
        ) return;

        try {
          // The message is text in JSON form. Turn it into an object.
          const payload = JSON.parse(event.data as string);

          // Check it and store its data.
          this.handlePayload(payload, session);
        } catch (error) {
          // The text was not valid JSON (or storing failed). Note it and
          // carry on with the next message.
          warnAccountWsDiagnostic('[Account WS] Parse error', error);
        }
      };

      // ---- EVENT: the socket closed ---------------------------------------
      socket.onclose = (event) => {
        // A close event of an old socket is not interesting.
        if (this.ws !== socket) return;

        // Write a note for developers.
        logAccountWsDiagnostic('[Account WS] Closed');

        // No more pings on a closed line.
        this.stopHeartbeat();

        // Forget the socket.
        this.ws = null;

        // Did the server close because it rejected our login?
        if (isSocketAuthenticationFailure(event?.code)) {
          // Yes: trying again with the same login cannot work. Stop and wait
          // for the next login.
          this.pauseUntilNextLogin();
          return;
        }

        // Any other reason: try again, but only for the current session.
        if (isActiveBrokerSessionCurrent(session.identity)) {
          this.attemptReconnect(session);
        }
      };

      // ---- EVENT: a connection error --------------------------------------
      socket.onerror = () => {
        // Only note it for the current socket and session. No retry is
        // started here, because a close event always follows an error.
        if (this.ws !== socket || !isActiveBrokerSessionCurrent(session.identity)) return;

        // The state of the socket at the moment of the error (a number:
        // 0 opening, 1 open, 2 closing, 3 closed). It helps when debugging.
        const state = socket.readyState;

        // Write a note for developers.
        warnAccountWsDiagnostic(`[Account WS] Connection error - readyState: ${state}`);
      };
    } catch (error) {
      // Creating the socket itself failed (for example a bad address).
      logAccountWsDiagnostic('[Account WS] Connection initialization failed', error);

      // Plan a retry.
      this.attemptReconnect(session);
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 7.5: HANDLE ONE MESSAGE FROM THE SERVER
  // -------------------------------------------------------------------------

  // Checks one parsed message and writes its data into the right store.
  private handlePayload(payload: any, session: AccountWsSession): void {
    // Drop the message when the session is not current any more, when the
    // socket now serves another session, or when the message itself names
    // another broker, account or session.
    if (
      !isActiveBrokerSessionCurrent(session.identity) ||
      !sameAccountWsSession(this.activeSession, session) ||
      !payloadMatchesSocketIdentity(payload, session.identity)
    ) {
      return;
    }

    // The message as a plain object (null when it is a list or a value).
    const payloadRecord = asRecord(payload);

    // The channel name, or empty text when the message has none.
    const channel = typeof payloadRecord?.channel === 'string' ? payloadRecord.channel : '';

    // The event name in its cleaned form. Some servers call it "type".
    const eventName = normalizeEventName(payloadRecord?.event ?? payloadRecord?.type);

    // The real content of the message. When the message is not an object,
    // the message itself is the content.
    const data = payloadRecord ? getPayloadData(payloadRecord) : payload;

    // CASE 1: account numbers. They come on the metrics or account channel,
    // or with an event name that starts with account or metrics.
    if (
      data &&
      (channel.startsWith('metrics.') ||
        channel.startsWith('account.') ||
        eventName.startsWith('account') ||
        eventName.startsWith('metrics'))
    ) {
      // Read the numbers in the store's own shape.
      const metrics = extractLiveAccountMetrics(data);

      // Save them when any were found. Screens update by themselves.
      if (metrics) {
        useLiveAccountState.getState().updateMetrics(metrics);
      }
    }

    // CASE 2: positions. They come on the positions channel, or with an
    // event name that starts with position.
    if (data && (channel.startsWith('positions.') || eventName.startsWith('position'))) {
      // Hand the content on, with the message's event hints and the login.
      this.handlePositionsPayload(data, getLifecycleHints(payloadRecord ?? {}), session.login);
    }

    // CASE 3: an order changed its status. Open positions may have changed
    // too, so ask the server for a fresh positions list. We do not wait.
    if (eventName === 'order.status' && data) {
      void usePositionsState.getState().refreshPositions(session.login);
    }

    // CASE 4: a full account snapshot. Its numbers are saved here as well.
    // Note: CASE 1 already matched this event name (it starts with account),
    // so the same numbers are written a second time; the screen does not
    // change from that.
    if (eventName === 'account.snapshot' && data) {
      // Read the numbers in the store's own shape.
      const metrics = extractLiveAccountMetrics(data);

      // Save them when any were found.
      if (metrics) {
        useLiveAccountState.getState().updateMetrics(metrics);
      }
    }
  }

  // Writes the positions part of a message into the positions store.
  private handlePositionsPayload(
    data: any,
    parentHints: Record<string, unknown> = {},
    accountLogin?: string,
  ): void {
    // Does the content carry a LIST of positions? (null when it does not)
    const snapshot = extractPositionSnapshot(data);

    // Yes, it is a list (maybe empty):
    if (snapshot) {
      // Is it the FULL list, or only a part of it?
      const isAuthoritativeSnapshot = isAuthoritativePositionSnapshot(data, parentHints);

      // Give the list to the store. For a partial list the store is told to
      // keep the positions that are missing from it; for a full list the
      // missing positions are removed (they were closed).
      usePositionsState.getState().applyPositionsSnapshot(snapshot, accountLogin, {
        preserveMissingExisting: !isAuthoritativeSnapshot,
      });

      // The list is handled; nothing more to do.
      return;
    }

    // Not a list: collect the single position changes in the message.
    const updates = extractPositionItems(data, parentHints);

    // Nothing that looks like a position: ignore the message.
    if (updates.length === 0) {
      return;
    }

    // Add each new position, or update the one that is already there.
    for (const update of updates) {
      usePositionsState.getState().upsertPosition(update);
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 7.6: SEND ONE MESSAGE
  // -------------------------------------------------------------------------

  // Sends one message to the server, but only while the socket is open and foregrounded.
  // A message sent at another moment would fail or hit a reclaimed iOS socket, so skip it.
  private isLifecycleSuspended(): boolean {
    if (this.isSuspended || AppState.currentState === 'background') {
      return true;
    }
    const apiLatency = loadApiLatencySafe();
    return Boolean(
      apiLatency?.isTimedFetchBackgroundSuspended?.() ||
      apiLatency?.isTimedFetchOtaReloadQuiesced?.(),
    );
  }

  private send(message: Record<string, unknown>): void {
    if (this.isLifecycleSuspended()) {
      return;
    }
    // The socket exists and is open:
    if (this.ws?.readyState === WebSocket.OPEN) {
      // turn the message object into JSON text and send it.
      this.ws.send(JSON.stringify(message));
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 7.7: RECONNECT AFTER A FAILURE
  // -------------------------------------------------------------------------

  private getSessionKey(session: AccountWsSession): string {
    return `${session.identity.brokerId}:${session.identity.accountLogin}:${session.identity.sessionEpoch}`;
  }

  // Plans the next connection try after a failure.
  private attemptReconnect(session: AccountWsSession): void {
    // Do nothing when no connection is wanted, the app is in the background /
    // lifecycle-suspended, a retry or network probe is already waiting, or the
    // session is not the current one any more.
    if (
      !this.shouldReconnect ||
      this.isLifecycleSuspended() ||
      this.reconnectTimer ||
      this.isCheckingNetworkForReconnect ||
      !isActiveBrokerSessionCurrent(session.identity)
    ) {
      return;
    }

    // Look at the session that is active now.
    const currentSession = this.resolveSession();

    // It is gone, or it is a different session than the failed socket had:
    // retrying the old one makes no sense. Stop and wait for the next login.
    if (!currentSession || !sameAccountWsSession(currentSession, session)) {
      this.pauseUntilNextLogin();
      return;
    }

    // All allowed burst tries are used up: attach a NetInfo online recovery
    // listener so connectivity restoration automatically reconnects instead of
    // staying permanently dead after 5 offline attempts.
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      warnAccountWsDiagnostic('[Account WS] Max reconnect attempts reached; awaiting network recovery.');
      if (!this.attachNetInfoReconnectListener(session)) {
        this.shouldReconnect = false;
      }
      return;
    }

    const netInfo = loadNetInfoSafe();
    if (netInfo?.fetch) {
      this.isCheckingNetworkForReconnect = true;
      void netInfo
        .fetch()
        .then((network) => {
          this.isCheckingNetworkForReconnect = false;
          if (
            !this.shouldReconnect ||
            this.isLifecycleSuspended() ||
            this.reconnectTimer ||
            !isActiveBrokerSessionCurrent(session.identity)
          ) {
            return;
          }
          if (network?.isConnected === false) {
            this.attachNetInfoReconnectListener(session);
            return;
          }
          this.scheduleBackoffReconnect(session);
        })
        .catch(() => {
          this.isCheckingNetworkForReconnect = false;
          if (
            !this.shouldReconnect ||
            this.isLifecycleSuspended() ||
            this.reconnectTimer ||
            !isActiveBrokerSessionCurrent(session.identity)
          ) {
            return;
          }
          this.scheduleBackoffReconnect(session);
        });
      return;
    }

    this.scheduleBackoffReconnect(session);
  }

  private scheduleBackoffReconnect(session: AccountWsSession): void {
    if (
      !this.shouldReconnect ||
      this.isLifecycleSuspended() ||
      this.reconnectTimer ||
      !isActiveBrokerSessionCurrent(session.identity)
    ) {
      return;
    }

    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      if (!this.attachNetInfoReconnectListener(session)) {
        this.shouldReconnect = false;
      }
      return;
    }

    // Count this try.
    this.reconnectAttempts += 1;

    // Work out the wait. It doubles each time but never goes above 10
    // seconds: 2 s, 4 s, 8 s, then 10 s, 10 s.
    const timeout = Math.min(1000 * 2 ** this.reconnectAttempts, 10000);

    // Write a note for developers with the wait and the try number.
    logAccountWsDiagnostic(
      `[Account WS] Reconnecting in ${timeout}ms... (Attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`,
    );

    // Start the waiting timer.
    this.scheduleRetry(timeout, session);
  }

  private attachNetInfoReconnectListener(session: AccountWsSession): boolean {
    const nextSessionKey = this.getSessionKey(session);
    if (this.netInfoUnsubscribe) {
      if (this.netInfoSessionKey === nextSessionKey) {
        return true;
      }
      this.clearNetInfoListener();
    }

    const netInfo = loadNetInfoSafe();
    if (!netInfo?.addEventListener) {
      return false;
    }

    this.netInfoSessionKey = nextSessionKey;
    this.netInfoUnsubscribe = netInfo.addEventListener((nextNetwork) => {
      if (
        this.isLifecycleSuspended() ||
        AppState.currentState !== 'active' ||
        !this.shouldReconnect ||
        nextNetwork?.isConnected !== true ||
        !isActiveBrokerSessionCurrent(session.identity)
      ) {
        return;
      }

      this.clearNetInfoListener();
      this.clearReconnectTimer();
      this.reconnectAttempts = 0;
      void this.doConnect();
    });
    return true;
  }

  private clearNetInfoListener(): void {
    this.isCheckingNetworkForReconnect = false;
    this.netInfoSessionKey = null;
    if (this.netInfoUnsubscribe) {
      try {
        this.netInfoUnsubscribe();
      } catch {
        // Ignore cleanup errors.
      }
      this.netInfoUnsubscribe = null;
    }
  }

  // Starts the timer that connects again after the given wait.
  private scheduleRetry(timeoutMs: number, session: AccountWsSession): void {
    // Do nothing when no connection is wanted, the app is in the background,
    // a retry is already waiting, or the session is not current any more.
    if (
      !this.shouldReconnect ||
      this.isLifecycleSuspended() ||
      this.reconnectTimer ||
      !isActiveBrokerSessionCurrent(session.identity)
    ) {
      return;
    }

    // Start the waiting timer.
    this.reconnectTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.reconnectTimer = null;

      // Connect again unless the app went to the background / lifecycle-suspended
      // or the session changed while we waited.
      if (!this.isLifecycleSuspended() && isActiveBrokerSessionCurrent(session.identity)) {
        void this.doConnect();
      }
    }, timeoutMs);
  }

  // Cancels the waiting retry, if there is one.
  private clearReconnectTimer(): void {
    // A retry is waiting:
    if (this.reconnectTimer) {
      // stop the timer,
      clearTimeout(this.reconnectTimer);

      // and mark that no retry is waiting.
      this.reconnectTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 7.8: HEARTBEAT (KEEP THE LINE ALIVE)
  // -------------------------------------------------------------------------

  // Starts sending a small ping message every 15 seconds. Without traffic,
  // some networks and servers close a connection they think is idle.
  private startHeartbeat(session: AccountWsSession): void {
    // Stop an old heartbeat first, so two timers never run together.
    this.stopHeartbeat();

    // Start the repeating timer.
    this.heartbeatInterval = setInterval(() => {
      // On transient iOS `inactive` (Face ID, notification banner, incoming call, Control Center),
      // skip this single ping tick without permanently killing `this.heartbeatInterval`.
      const apiLatency = loadApiLatencySafe();
      const isHardSuspended =
        this.isSuspended ||
        AppState.currentState === 'background' ||
        Boolean(apiLatency?.isTimedFetchOtaReloadQuiesced?.());
      if (!isHardSuspended && Boolean(apiLatency?.isTimedFetchBackgroundSuspended?.())) {
        return;
      }

      // Never send heartbeat frames while background-suspended or OTA-quiesced.
      if (this.isLifecycleSuspended()) {
        this.stopHeartbeat();
        return;
      }

      // The session changed (logout or account switch):
      if (!isActiveBrokerSessionCurrent(session.identity)) {
        // close this old socket quietly (this also stops the heartbeat),
        this.teardownSocket(false);

        // and send nothing.
        return;
      }

      // Send the ping message.
      this.send({ type: 'ping' });
    }, 15000);
  }

  // Stops the heartbeat timer, if it is running.
  private stopHeartbeat(): void {
    // The timer is running:
    if (this.heartbeatInterval) {
      // stop it,
      clearInterval(this.heartbeatInterval);

      // and mark that it is not running.
      this.heartbeatInterval = null;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 7.9: CLEAN-UP HELPERS
  // -------------------------------------------------------------------------

  // Closes the socket quietly, without starting a reconnect. When the flag
  // is true, the live account numbers are emptied as well.
  private teardownSocket(resetMetrics: boolean): void {
    // Keep a local copy of the socket so we can still close it below.
    const currentSocket = this.ws;

    // No more pings.
    this.stopHeartbeat();

    // Forget the socket.
    this.ws = null;

    // There was a socket:
    if (currentSocket) {
      // Remove all event handlers. This way the close below does not call
      // our own close handler, which would otherwise try to reconnect.
      currentSocket.onopen = null;
      currentSocket.onmessage = null;
      currentSocket.onerror = null;
      currentSocket.onclose = null;

      // Now really close the connection.
      currentSocket.close();
    }

    // The caller asked to empty the live account numbers too (logout).
    if (resetMetrics) {
      useLiveAccountState.getState().resetMetrics();
    }
  }

  // Stops everything and waits until somebody asks to connect again, for
  // example after the next login. Used when there is no usable session or
  // when the server rejected our login. The stores are NOT emptied here.
  private pauseUntilNextLogin(): void {
    // Nobody wants the connection any more.
    this.shouldReconnect = false;

    // Start the retry counter from zero for the next time.
    this.reconnectAttempts = 0;

    // Forget the session of the socket.
    this.activeSession = null;

    // Forget a running address request. If it still returns, it will see
    // that no connection is wanted and do nothing.
    this.isResolvingSocketUrl = false;

    // Cancel a waiting retry and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Close the socket quietly and keep the account numbers.
    this.teardownSocket(false);
  }
}

// ----------------------------------------------------------------------------
// SECTION 8: THE SHARED OBJECT
// ----------------------------------------------------------------------------

// The one object that the rest of the app imports and uses.
export const accountWsService = AccountWebSocketService.getInstance();
