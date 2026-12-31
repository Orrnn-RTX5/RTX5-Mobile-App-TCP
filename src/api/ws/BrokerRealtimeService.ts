/**
 * ============================================================================
 * FILE: BrokerRealtimeService.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the main TRADING socket of the app. A WebSocket is a connection to
 *   the server that stays open, so the server can push news to the phone at
 *   any moment. On this socket the server tells us, in real time, about the
 *   trading account of the user:
 *     - open positions (a trade was opened, changed, partly closed, closed),
 *     - account metrics (balance, equity, margin, free margin, profit),
 *     - pending orders (an order was placed, changed, cancelled or filled).
 *   This file opens the socket, keeps it alive, checks every message, and
 *   writes the news into the app stores, so the screens update by themselves.
 *
 * WHY WE NEED IT
 *   Without it the app would have to ask the server again and again if
 *   something changed. That is slow and wastes battery and data. With the
 *   socket, a closed trade or a new balance shows up within a moment.
 *   Live PRICES are NOT handled here. Prices come only from the separate quote
 *   feed socket. This file must never write a price or a profit that is
 *   worked out from a price. Then a price can never come from two places.
 *
 * WHO USES THIS FILE
 *   - app/_layout.tsx : connects after login, pauses the socket when the app
 *     goes to the background, wakes it up when the app comes back, and
 *     disconnects on logout.
 *   - src/services/bootstrapApp.ts : connects while it loads the account data.
 *   - src/hooks/useTradeFacingData.ts : connects when a trading screen opens.
 *   - src/services/brokerSessionCoordinator.ts : disconnects when the user
 *     logs out or switches to another broker or account.
 *
 * HOW IT WORKS (step by step)
 *   1. Somebody asks to connect. The service takes the active broker session
 *      and makes the list of channels for this account: positions, metrics
 *      and orders.
 *   2. It asks the broker API for the exact socket address. The address holds
 *      the current login token. The address is never built in this file.
 *   3. When the socket opens, it starts a heartbeat (a small ping message
 *      every 15 seconds), sends one subscribe message for each channel, and
 *      asks the server (with a normal one-time request) for a fresh list of
 *      positions, because news may have been missed while the socket was shut.
 *   4. Every message is checked first: is it from the current socket, the
 *      current session and the right account? Then it is sorted:
 *        - pong / ack       : only proof that the line is alive.
 *        - order events     : update the pending orders list, tell the user.
 *        - position events  : update the list of open positions.
 *        - metrics events   : update balance, equity, margin and so on.
 *        - closing events   : reload the trade history lists (a bit later and
 *                             grouped together, see step 6).
 *   5. Socket messages about positions are only "hints". They may update
 *      simple fields like the profit, but they may never decide the stop loss
 *      or the take profit, and they may never delete a position only because
 *      it is missing from a list. For those things the app asks the server
 *      again with a normal request ("reconcile"), at most once in 5 seconds.
 *   6. History reloads are grouped: many events close together give only one
 *      reload (it waits at least 250 ms, and at least 1 second must pass
 *      between two reloads).
 *   7. If the socket closes, the service waits a random time that grows after
 *      every failure, and opens it again. The retry counter goes back to zero
 *      only after the line stayed up for 10 seconds AND brought a valid
 *      message.
 *   8. If the server rejects the login, or there is no login any more, the
 *      service stops completely until the next login.
 *   9. When the login token is renewed, the socket is closed and opened again
 *      with the new token, because the server checks the token only once,
 *      at the moment the socket opens.
 *
 * WORDS YOU WILL SEE
 *   - singleton      : a class that has only ONE object for the whole app.
 *   - channel        : a named topic on the socket, like a radio station.
 *   - subscribe      : tell the server "send me the messages of this channel".
 *   - frame          : one message that came over the socket.
 *   - payload        : the content (the data) inside one message.
 *   - envelope       : the outer wrapper of a message. It holds the event name
 *                      and the inner data.
 *   - event          : one piece of news, for example "position closed".
 *   - position       : an open trade. Each one has a number called a ticket.
 *   - pending order  : an order that waits for a price before it becomes a
 *                      trade.
 *   - SL / TP        : stop loss / take profit. Prices where the server closes
 *                      a trade by itself. A hit is called "protection
 *                      triggered".
 *   - metrics        : account numbers like balance, equity and margin.
 *   - session        : one login of one account at one broker.
 *   - identity       : broker id + account login + session epoch together.
 *   - session epoch  : a counter that goes up on every login or account
 *                      switch. It lets us notice that a callback is too old.
 *   - owner stamp    : the identity plus the server address, the cache name
 *                      and the version of the login token. It also goes old
 *                      when only the token is renewed.
 *   - cache namespace: a name that keeps the saved data of one session apart
 *                      from the saved data of another session.
 *   - REST           : normal one-time requests to the server (not the socket).
 *   - reconcile      : ask REST for the true list and fix the local list.
 *   - invalidate     : mark saved (cached) data as old so it is loaded again.
 *   - coalesce       : join many requests that come close together into one.
 *   - heartbeat      : a small ping message sent again and again so the line
 *                      stays open.
 *   - backoff        : the waiting time before a reconnect try.
 *   - jitter         : a random part of that waiting time.
 *   - netting        : an account type that keeps only one position for each
 *                      symbol.
 *   - optimistic     : the screen changes first, before the server confirms.
 *   - teardown       : close a socket and remove its event handlers.
 *   - journal        : the list of trading events the user can read in the app.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// The broker API. It gives the exact socket address (with the login token).
import { brokerApi } from '../brokerApi';

// Tools that read a pending order event: what happened (placed, filled, ...)
// and what message to show the user about it.
import { pendingOrderEventKind, pendingEventNotification } from './pendingOrderEvents';

// Turns a raw pending order from the server into the shape the app uses.
import { normalizePendingOrderDto } from '../orders/pendingOrders';

// The store of pending orders, with tools to add/update or remove one order.
import { removePendingOrder, upsertPendingOrder, usePendingOrdersState } from '../../state/pendingOrdersState';

// Shows a short notice to the user about a pending order (for example "filled").
import { notifyPendingOrder } from '../../state/pendingOrderNotifications';

// Tells us if the app is on screen ("active") or in the background, plus platform OS.
import { AppState, Platform } from 'react-native';

// Opens native mobile WebSockets with an explicit empty Origin header so iOS/Android
// handshakes are never rejected by origin allowlists or loopback checks.
import { createFeedWebSocket } from './feedWebSocket';

// The store of live account numbers (balance, equity, margin, ...).
import { markOptimisticCloseConfirmed, useLiveAccountState } from '../../state/liveAccountState';

// The store of open positions.
import { usePositionsState } from '../../state/positionsState';

// The shared cache of server data. We mark parts of it as old to reload them.
import { appQueryClient } from '../../state/providers/AppProviders';

// Tools to read the active broker session and to check if a saved identity
// or owner stamp is still the current one. Also a way to hear about changes.
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionIdentity,
  type ActiveBrokerSessionOwnerStamp,
} from '../../state/activeBrokerSession';

// Says if a close code means "the server rejected our login".
import { isSocketAuthenticationFailure } from './socketClosePolicy';

// Says if a message belongs to our broker, account and session.
import { payloadMatchesSocketIdentity } from './socketPayloadIdentity';

// Reconnect maths: is the line really healthy, and how long to wait.
import {
  hasStableConnectionSucceeded,
  resolveFullJitterBackoffMs,
} from './reconnectBackoff';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import {
  extractPongEchoId,
  monotonicNow,
  WS_PONG_TIMEOUT_MS,
} from '../../utils/rttFormat';

// Hides secrets (tokens, passwords) before something is written to the log.
import { redactDiagnosticValue } from '../../utils/securityRedaction';

// Marks cached data of the current session as old, so it is loaded again.
import { invalidateSessionQueryRoots } from '../../query/authenticatedQueryScope';

// Rules for position rows that come over the socket: which rows we accept,
// which tickets show a stop loss / take profit change, and which rows show
// that volume left a position.
import {
  filterRealtimePositionRows,
  resolveProtectionChangeHintTickets,
  rowsReduceKnownPositions,
} from './realtimePositionPolicy';

// Reads balance, equity, margin and the other account numbers from a message.
import { extractLiveAccountMetrics } from './accountSocket.helpers';

// Tells the "modify position" helper (the screen that edits stop loss and
// take profit) that the socket saw news, or that the socket subscribed again.
import {
  notifyModifyPositionSocketHint,
  notifyModifyPositionSocketSubscription,
} from '../../features/trade/modifyPositionCoordinator';

// Says if a protected change of positions (like an SL/TP edit) is running now.
import { hasProtectedPositionsMutation } from '../../state/positionsMutationBarrier';

// Says if a position row means "this position is finished" (closed).
import { isTerminalPositionUpdate } from '../../state/positionsState.helpers';

// Writes rows into the journal: an SL/TP hit, or a confirmed order/close.
import {
  recordProtectionTriggeredJournalEvent,
  recordTerminalExecutionEvent,
} from '../../state/terminalJournalState';

// Wakes pending 202 order_accepted polling waiters as soon as WS confirms execution.
import { notifyOrderCommandRealtimeEvent } from '../orders/orderCommands';

// Reads a "stop loss or take profit was hit" event into one clean shape.
import {
  normalizeProtectionTriggeredEvent,
  type NormalizedProtectionTriggeredEvent,
} from './protectionTriggeredEvent';

// The rules of the trade socket protocol: build subscribe messages, read a
// frame, sort position events into kinds, and decide when to reopen.
import {
  buildTradeSocketSubscriptionMessages,
  classifyPositionEvent,
  extractBulkClosedEvent,
  extractChartDrawingRealtimeEvent,
  extractPositionCloseTicket,
  isAccountChangingPositionEvent,
  isEntryOnlyPositionEvent,
  isHistoryChangingPositionEvent,
  isMetricsEventName,
  parseTradeSocketFrame,
  readPositionCloseReason,
  shouldCycleTradeSocketForSessionEvent,
  type ExtractedBulkClosedEvent,
} from './tradeSocketProtocol';
import { chartDrawingsSync } from '../../features/chart/chartDrawingsSync';

// Low-latency Binary TCP 0x3A trade event subscriber against the embedded local
// Go bridge (127.0.0.1:18404) so WebTerminal closes reach mobile in <5ms.
import { BinaryTradeEventSubscriber } from './binaryTradeEvents';

type LazyNetInfoState = {
  isConnected?: boolean | null;
  isInternetReachable?: boolean | null;
  type?: string | null;
  details?: {
    cellularGeneration?: string | null;
    isConnectionExpensive?: boolean | null;
  } | null;
};

type LazyNetInfoModule = {
  fetch?: () => Promise<LazyNetInfoState>;
  addEventListener?: (listener: (state: LazyNetInfoState) => void) => () => void;
};

const loadNetInfoSafe = (): LazyNetInfoModule | null => {
  try {
    // Lazy require preserves isolated VM sandbox tests that whitelist static imports.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-community/netinfo') as { default?: LazyNetInfoModule } & LazyNetInfoModule;
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
};

type LazyNetworkQualityModule = {
  isLinkDownNetwork?: () => boolean;
  isLowBandwidthNetwork?: () => boolean;
  isOfflineNetwork?: () => boolean;
  reportNetworkSuccess?: () => void;
  updateNetworkQualityFromNetInfo?: (state: LazyNetInfoState | null | undefined) => void;
};

const loadNetworkQualitySafe = (): LazyNetworkQualityModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../utils/networkQuality') as LazyNetworkQualityModule;
  } catch {
    return null;
  }
};

type LazyApiLatencyModule = {
  isTimedFetchBackgroundSuspended?: () => boolean;
  isTimedFetchOtaReloadQuiesced?: () => boolean;
  subscribeTimedFetchLifecycle?: (listener: () => void) => () => void;
};

const loadApiLatencySafe = (): LazyApiLatencyModule | null => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('../../utils/apiLatency') as LazyApiLatencyModule;
  } catch {
    return null;
  }
};

const isBrokerRealtimeLifecycleSuspended = (isSuspended: boolean): boolean => {
  if (isSuspended || AppState.currentState === 'background') {
    return true;
  }
  const apiLatency = loadApiLatencySafe();
  return Boolean(
    apiLatency?.isTimedFetchBackgroundSuspended?.() ||
    apiLatency?.isTimedFetchOtaReloadQuiesced?.(),
  );
};

const HEARTBEAT_PING_INTERVAL_MS = 20_000;
const HEARTBEAT_PING_INTERVAL_LOW_BANDWIDTH_MS = 25_000;
const HEARTBEAT_PONG_TIMEOUT_LOW_BANDWIDTH_MS = 25_000;

// Cooldown window (ms) to deduplicate socket onopen invalidation against a recent foreground bootstrap.
const FOREGROUND_BOOTSTRAP_DEDUPE_MS = 2_500;

const hasRecentForegroundBootstrap = (now = Date.now()): boolean => {
  const globalStamp =
    typeof globalThis !== 'undefined'
      ? (globalThis as { __rtx5LastForegroundBootstrapAt?: unknown }).__rtx5LastForegroundBootstrapAt
      : undefined;
  const latestBootstrapAt =
    typeof globalStamp === 'number' && Number.isFinite(globalStamp) ? globalStamp : 0;
  return latestBootstrapAt > 0 && now - latestBootstrapAt < FOREGROUND_BOOTSTRAP_DEDUPE_MS;
};

// ----------------------------------------------------------------------------
// SECTION 2: DEVELOPER LOG
// ----------------------------------------------------------------------------

/** Recoverable transport diagnostics: dev builds only, console.log (no LogBox toast). */
const logBrokerRealtimeDiagnostic = (...args: unknown[]): void => {
  // Only write to the log in a development build, never in the store app.
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    // Remove secrets from every value first, then print them.
    console.log(...args.map(redactDiagnosticValue));
  }
};

// ----------------------------------------------------------------------------
// SECTION 3: SETTINGS (fixed numbers, names and text patterns)
// ----------------------------------------------------------------------------

// The waiting window for the first reconnect try: 1 second.
const RECONNECT_BASE_MS = 1000;

// The waiting window never grows bigger than 15 seconds.
const RECONNECT_MAX_MS = 15000;

// The socket must stay open this long (10 seconds) before we call it healthy
// and forget the earlier failed tries.
const STABLE_CONNECTION_MS = 10_000;

// At most one REST reload of the positions list every 5 seconds.
const POSITIONS_RECONCILE_COOLDOWN_MS = 5_000;

// Fast coalesce window for urgent cross-device close / bulk-close / state
// invalidation reconciliations so remote closes settle without waiting 5s.
const POSITIONS_URGENT_RECONCILE_COALESCE_MS = 200;

// Wait at least 250 ms before a history reload, so events that come close
// together are joined into one reload.
const HISTORY_INVALIDATION_COALESCE_MS = 250;

// At least 1 second must pass between two history reloads.
const HISTORY_INVALIDATION_COOLDOWN_MS = 1_000;

// Reconnect-driven history reloads are throttled much harder (15 s): a
// flapping socket that reopens every second must not re-walk the closed-
// position history on every `onopen`. Real trade/close events bypass this
// cooldown (they call with source 'trade'); only bare reconnects wait.
const RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS = 15_000;

// Reconnect-driven positions and account/order list refreshes share the same
// 15 s cooldown so socket flaps on /trade do not trigger repeated REST bursts.
// Initial session connects, session switches, and real trade events bypass.
const RECONNECT_POSITIONS_RECONCILE_COOLDOWN_MS = 15_000;
const RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS = 15_000;

// Minimum spacing between credential-driven forced reconnects. Token refresh
// cycles can emit several `credentials_updated` events in a burst; cycling
// the socket 1:1 for each one churns the connection for no benefit (the
// server checks the token only at upgrade time).
const CREDENTIAL_CYCLE_COOLDOWN_MS = 3_000;

// Error texts that mean "there is no valid login at all". When we see one of
// them, retrying is useless, so the service waits for the next login.
const AUTH_SESSION_UNAVAILABLE_PATTERN =
  /No authenticated broker session available|Refresh token invalid or expired|No refresh token available/i;

// The names of the cached lists that hold trade history: closed positions,
// deals, and the deals of the account. A closing event reloads all three.
const HISTORY_CACHE_KEYS = [
  'positionHistory',
  'deals',
  'accountDeals',
] as const;

// The smaller list for an event that only opens or grows a position: only
// the two deal lists. The comment below explains why.
/**
 * Roots refreshed by an entry-only event (position opened / increased). The
 * closed-position history is left alone: it cannot change on an entry, its
 * reload is a multi-request window walk, and the gateway writes a
 * "Position history loaded" row to the account journal for every request,
 * which would bury the journal row of the entry itself.
 */
const ENTRY_DEAL_CACHE_KEYS = [
  'deals',
  'accountDeals',
] as const;

// How wide one history reload is: every history list, or only the deal lists.
type HistoryInvalidationScope = 'all' | 'entry-deals';

// Picks the reload width for one event name: an event that only opens or
// grows a position needs only the deal lists; every other event needs all.
const historyInvalidationScopeFor = (eventName: string): HistoryInvalidationScope =>
  isEntryOnlyPositionEvent(eventName) ? 'entry-deals' : 'all';

// The names of other cached lists that change when a trade happens: the
// account summary and the three lists of orders. They are not history lists.
const LIFECYCLE_NON_HISTORY_CACHE_KEYS = [
  'accountSummary',
  'pendingOrders',
  'ordersByLogin',
  'accountOrders',
] as const;

// We remember at most 500 handled SL/TP events, so a repeated event is not
// handled twice. Older ones are forgotten so the memory does not grow forever.
const TERMINAL_EVENT_DEDUPE_LIMIT = 500;

// Matches event names that speak about deals or history, for example a name
// with the word deal, deals or history as one of its dotted parts.
const HISTORY_EVENT_PATTERN = /(^|\.)(deal|deals|history)(\.|$)/;

// Matches the names of control messages (ack, heartbeat, ping, pong,
// subscribe and friends). These are not real trading news.
const SOCKET_CONTROL_EVENT_PATTERN =
  /(^|\.)(ack|heartbeat|ping|pong|subscribe|subscribed|subscription|unsubscribe|unsubscribed)(\.|$)/;

// ----------------------------------------------------------------------------
// SECTION 4: THE SUBSCRIBE MESSAGES
// ----------------------------------------------------------------------------

// Builds the subscribe messages for one account: one message for each
// channel (positions, metrics and orders of that account). The real work is
// done by the protocol helper; this name is kept for other code to use.
/**
 * Contract v3: `positions.<login>` and `metrics.<login>` only, one channel per
 * message. `deals.<login>` is dropped; `position_closed` refreshes history instead.
 */
export const buildBrokerRealtimeSubscriptionMessages = (
  accountLogin: string | number,
): ReadonlyArray<Readonly<{ action: 'subscribe'; channel: string }>> =>
  buildTradeSocketSubscriptionMessages(accountLogin);

// ----------------------------------------------------------------------------
// SECTION 5: SMALL HELPERS
// These are plain functions. They do not touch the socket or any timer.
// ----------------------------------------------------------------------------

// Gives back the value as a plain object (a "record") when it is one.
// Anything else (nothing, a number, a text, a list) gives back null.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// Turns any value into text and cuts the spaces at both ends.
// A missing value becomes an empty text.
const normalizeChannel = (value: unknown): string => String(value ?? '').trim();

// Cleans an event name so that every spelling looks the same: text, small
// letters, and every run of underscores or dashes becomes one dot.
// Example: the names with an underscore and with a dot become equal.
const normalizeEventName = (value: unknown): string =>
  normalizeChannel(value)
    .toLowerCase()
    .replace(/[_-]+/g, '.');

// Says if a message is about deals or trade history, so the history lists
// must be reloaded.
const isHistoryPayloadEvent = (
  channel: string,
  eventName: string,
  statusName: string,
): boolean => {
  // A control message (ack, ping, pong, subscribe, ...) is never history
  // news, even when the channel name looks like a history channel.
  if (
    SOCKET_CONTROL_EVENT_PATTERN.test(eventName) ||
    SOCKET_CONTROL_EVENT_PATTERN.test(statusName)
  ) {
    return false;
  }

  // It is history news when the channel is a deals or history channel, or
  // when the event name speaks about deals or history.
  // `deals.*` / `history.*` are no longer subscribed (contract v3) but remain
  // tolerated if a deployment still publishes them.
  return (
    channel.startsWith('deals.') ||
    channel.startsWith('history.') ||
    HISTORY_EVENT_PATTERN.test(eventName)
  );
};

// Gives back the first value in the list that is a real number.
// Gives back nothing (undefined) when no value is a real number.
const numberFrom = (...values: unknown[]): number | undefined => {
  // Look at the values one by one, in the order they were given.
  for (const value of values) {
    // Skip absent/blank fields BEFORE Number(): Number(null), Number(undefined →
    // NaN handled), and Number('') all coerce to 0, which would record a fake 0
    // (e.g. balance/margin) and mark the metric as "present". Only treat genuine
    // numeric values as found; otherwise fall through to the next candidate.
    // A missing value: go on to the next one.
    if (value === null || value === undefined) {
      continue;
    }

    // An empty text (or only spaces): go on to the next one.
    if (typeof value === 'string' && value.trim() === '') {
      continue;
    }

    // Try to turn the value into a number.
    const numeric = Number(value);

    // It is a real number (not NaN, not Infinity): this is our answer.
    if (Number.isFinite(numeric)) {
      return numeric;
    }
  }

  // No value was a real number.
  return undefined;
};

// Says if an error means "there is no valid login at all" (no session, or
// the refresh token is missing or expired). Then retrying cannot help.
const isAuthSessionUnavailable = (error: unknown): boolean => {
  // Take the error text. A real error object has a message; anything else is
  // turned into text.
  const message = error instanceof Error ? error.message : String(error ?? '');

  // Check the text against the list of "no login" error texts.
  return AUTH_SESSION_UNAVAILABLE_PATTERN.test(message);
};

// Makes a safe copy of a position row from the socket.
// - Always strips status/lifecycle fields (`status`, `state`, `position_state`,
//   `positionStatus`, `action`, `event`) so terminal transitions are handled
//   explicitly by close handlers rather than silently mutating open rows.
// - Preserves `type` because backend position rows carry direction (`buy`/`sell`
//   or MT5 numeric `0`/`1`) in `type` when `side` is omitted.
// - Preserves `price_sl`, `price_tp`, `sl`, `tp` when the row carries a server
//   `state_version` / `stateVersion` (authoritative versioned protection update);
//   strips them on unversioned hint rows so only versioned or REST snapshots set SL/TP.
export const stripUnversionedPositionProtection = (
  row: Record<string, unknown>,
): Record<string, unknown> => {
  const hasStateVersion =
    (row.state_version !== undefined && row.state_version !== null && String(row.state_version).trim() !== '') ||
    (row.stateVersion !== undefined && row.stateVersion !== null && String(row.stateVersion).trim() !== '');

  if (hasStateVersion) {
    const {
      status: _status,
      state: _state,
      position_state: _positionState,
      positionStatus: _positionStatus,
      action: _action,
      event: _event,
      ...safeVersioned
    } = row;
    return safeVersioned;
  }

  const {
    // Stop loss and take profit prices (two spellings each).
    price_sl: _priceSl,
    price_tp: _priceTp,
    sl: _sl,
    tp: _tp,

    // Fields that could say "this position is closed" or change its state.
    status: _status,
    state: _state,
    position_state: _positionState,
    positionStatus: _positionStatus,

    // Lifecycle event fields (keep `type` so position side `'buy'`/`'sell'`/`0`/`1` survives).
    action: _action,
    event: _event,

    // Everything else is safe to use.
    ...safe
  } = row;

  return safe;
};

// Returns true when a socket position row is a display-only live PnL tick (`update_kind: "pnl"`).
const isPnlDisplayOnlyRow = (row: Record<string, unknown>): boolean =>
  String(row.update_kind ?? row.updateKind ?? '').trim().toLowerCase() === 'pnl';

// Finds the position tickets that the "modify position" helper must hear
// about: tickets whose stop loss / take profit seem to have changed, and
// tickets of positions that are now finished. Each ticket appears only once.
const resolvePositionHintTickets = (
  rows: ReadonlyArray<Record<string, unknown>>,
  currentPositions: Parameters<typeof resolveProtectionChangeHintTickets>[1],
): Array<string | number> => {
  // A map from the ticket as text to the ticket itself. Using the text as
  // the key means the number 5 and the text 5 count as the same ticket.
  const tickets = new Map<string, string | number>();

  // Add every ticket whose stop loss / take profit seems to have changed.
  for (const ticket of resolveProtectionChangeHintTickets(rows, currentPositions)) {
    tickets.set(String(ticket), ticket);
  }

  // Also add the ticket of every row that says "this position is finished".
  for (const row of rows) {
    // Skip rows of positions that are still open.
    if (!isTerminalPositionUpdate(row)) continue;

    // The ticket can be in one of two fields.
    const ticket = row.ticket ?? row.position_ticket;

    // Keep it only when it is a text or a number.
    if (typeof ticket === 'string' || typeof ticket === 'number') {
      tickets.set(String(ticket), ticket);
    }
  }

  // Give back the tickets as a plain list.
  return [...tickets.values()];
};

// Checks if two identities describe exactly the same session.
// The left one may be missing (null), then the answer is false.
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

// Checks if two owner stamps are exactly the same. This is stricter than the
// identity check: it also compares the server address, the cache name and
// the version of the login token.
const sameOwnerStamp = (
  left: ActiveBrokerSessionOwnerStamp | null,
  right: ActiveBrokerSessionOwnerStamp,
): boolean => Boolean(
  // The left stamp must exist.
  left &&
  // Same broker and same trading account.
  left.brokerId === right.brokerId &&
  left.accountLogin === right.accountLogin &&
  // Same server address for normal requests.
  left.apiBase === right.apiBase &&
  // Same cache name, so saved data belongs to the same session.
  left.cacheNamespace === right.cacheNamespace &&
  // Same login session.
  left.sessionEpoch === right.sessionEpoch &&
  // Same version of the login token (it changes when the token is renewed).
  left.credentialGeneration === right.credentialGeneration &&
  left.credentialIdentity === right.credentialIdentity,
);

// ----------------------------------------------------------------------------
// SECTION 6: THE SERVICE CLASS
// ----------------------------------------------------------------------------

// The trading socket service. Only one object of it exists (a singleton).
class BrokerRealtimeService {
  // -------------------------------------------------------------------------
  // SECTION 6.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // The one shared object of this class, or null before it is created.
  private static instance: BrokerRealtimeService | null = null;

  // The current socket, or null when there is none.
  private ws: WebSocket | null = null;

  // The waiting timer for the next reconnect try, or null when none waits.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Lazy NetInfo listener waiting for connectivity to return while offline.
  private netInfoUnsubscribe: (() => void) | null = null;
  private netInfoIdentityKey: string | null = null;
  private isCheckingNetworkForReconnect = false;

  // True when subscribe() was deferred during a transient iOS `inactive` suspension
  // so it flushes immediately once lifecycle suspension lifts.
  private needsSubscribeOnResume = false;

  // A timer that checks, 10 seconds after the open, if the line is healthy.
  private stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;

  // The repeating timer that sends a ping every 15 seconds, or null.
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;

  // Pong timeout and monotonic start clock for measuring live WebSocket RTT.
  private pongTimeout: ReturnType<typeof setTimeout> | null = null;
  private lastPingSentAt = 0;
  private lastPingStartedAt = 0;
  private lastDataTime = 0;

  // How many reconnect tries were made since the last healthy connection.
  private reconnectAttempts = 0;

  // True when somebody wants the socket. False after logout or a login error.
  private shouldReconnect = false;

  // True while the app is in the background. On iOS cold launch AppState.currentState
  // can initially be 'unknown' or 'inactive', so only treat explicit 'background' as suspended.
  private isSuspended = AppState.currentState === 'background';

  // True while we wait for the broker API to give us the socket address.
  // It stops two open attempts from running at the same time.
  private isOpening = false;

  // The session that the current socket belongs to, or null.
  private activeIdentity: ActiveBrokerSessionIdentity | null = null;

  // The owner stamp (session + token version) of the current socket, or null.
  private activeOwnerStamp: ActiveBrokerSessionOwnerStamp | null = null;

  // The names of the channels we subscribe to (positions, metrics, orders).
  private activeChannels: string[] = [];

  // The clock time (in ms) when the socket opened. Zero means "not counting".
  private connectedAt = 0;

  // How many valid messages arrived since the socket opened.
  private acceptedPayloadCount = 0;

  // The timer of the next REST reload of the positions list, or null.
  private positionsReconcileTimer: ReturnType<typeof setTimeout> | null = null;

  // The socket, identity and owner stamp that the planned positions reload
  // belongs to. If one of them changes, the plan is old and is thrown away.
  private positionsReconcileSocket: WebSocket | null = null;
  private positionsReconcileIdentity: ActiveBrokerSessionIdentity | null = null;
  private positionsReconcileOwnerStamp: ActiveBrokerSessionOwnerStamp | null = null;

  // The clock time (in ms) of the last positions reload. Used for the
  // 5 second pause between two reloads.
  private lastPositionsReconcileAt = 0;

  // The clock time (in ms) of the last reconnect-driven positions reload for
  // the current session identity. Survives socket/token rotations on the same
  // session so flapping reconnects do not trigger a REST burst on every open.
  private lastReconnectPositionsReconcileAt = 0;

  // The timer of the next history reload, or null when none is waiting.
  private historyInvalidationTimer: ReturnType<typeof setTimeout> | null = null;

  // True while a history reload is running right now.
  private historyInvalidationInFlight = false;

  // True when a history reload is wanted but has not started yet.
  private historyInvalidationPending = false;

  // True when the waiting reload must cover ALL history lists (not only the
  // deal lists), because one of its events may have closed volume.
  /** The pending batch holds an event that may have closed volume. */
  private historyInvalidationCoversClosedPositions = false;

  // A counter that goes up every time the history work is cancelled. A
  // timer or reload with an older number knows it is too old and stops.
  private historyInvalidationEpoch = 0;

  // The clock time (in ms) of the last history reload. Used for the
  // 1 second pause between two reloads.
  private lastHistoryInvalidationAt = 0;

  // The clock time (in ms) of the last reconnect-driven history reload.
  // Survives socket teardowns so reconnect flapping cannot reset the
  // 15-second reconnect-history cooldown.
  private lastReconnectHistoryInvalidationAt = 0;

  // True when the pending history reload batch came only from a bare
  // reconnect (no trade/close event). A trade event upgrades it to a
  // bypass-the-cooldown batch.
  private historyInvalidationFromReconnect = false;

  // The clock time / owner-stamp key of the last credential-driven forced
  // reconnect, used to dedupe unchanged-token events and rapid refresh bursts.
  private lastCredentialCycleAt = 0;
  private lastCredentialCycleStampKey: string | null = null;

  // Coalesced, barrier-aware invalidation state for LIFECYCLE_NON_HISTORY_CACHE_KEYS
  // (accountSummary, pendingOrders, ordersByLogin, accountOrders) so bursts of fills
  // do not fire N parallel GET /orders/pending + /account requests mid-order-burst.
  private lifecycleNonHistoryTimer: ReturnType<typeof setTimeout> | null = null;
  private lifecycleNonHistoryInFlight = false;
  private lifecycleNonHistoryPending = false;
  private lifecycleNonHistoryEpoch = 0;
  private lastLifecycleNonHistoryAt = 0;
  private lastReconnectLifecycleNonHistoryAt = 0;
  private lifecycleNonHistoryFromReconnect = false;
  private lifecycleNonHistoryIdentity: ActiveBrokerSessionIdentity | null = null;

  // The keys of the SL/TP events we already handled, so a repeated event is
  // not handled twice. "readonly" means this set object is never replaced.
  private readonly processedTerminalEvents = new Set<string>();

  // Parallel local-bridge Binary TCP 0x3A trade-event stream subscriber.
  private readonly binaryTradeEvents = new BinaryTradeEventSubscriber();

  // Separate short-coalesce timer used for urgent cross-device close/bulk-close reconciles.
  private urgentPositionsReconcileTimer: ReturnType<typeof setTimeout> | null = null;
  private urgentPositionsReconcileOwnerStamp: ActiveBrokerSessionOwnerStamp | null = null;

  // True when the login token was renewed while we were still waiting for
  // the socket address. Then the address may hold the old token, and we must
  // ask again.
  /** Set when credentials rotate while a URL resolution is in flight. */
  private pendingCredentialCycle = false;

  // Stored disposer for constructor's active-broker-session subscription so
  // HMR or explicit destroy() can detach it cleanly without leaking listeners.
  private sessionSubscription: (() => void) | null = null;

  // Stored disposer for timedFetch lifecycle subscription so transient iOS
  // `inactive` / OTA quiesce lifts recover deferred dials, subscriptions, and 0x3A.
  private timedFetchLifecycleSubscription: (() => void) | null = null;

  // -------------------------------------------------------------------------
  // SECTION 6.2: CREATE THE ONE OBJECT AND LISTEN FOR TOKEN RENEWALS
  // -------------------------------------------------------------------------

  // The constructor is private so nobody can create a second object.
  // It starts listening to changes of the active broker session.
  private constructor() {
    // This callback runs on every change of the active session.
    this.sessionSubscription = subscribeActiveBrokerSession((event) => {
      // /ws/v2 authenticates only at upgrade time and never re-checks the
      // token. brokerApi's refresh path commits every rotated token through
      // updateActiveBrokerSessionCredentials(), which emits
      // `credentials_updated`; close and reopen with the new token each time.
      // Do nothing unless this change is a token renewal while the socket is
      // wanted, and the change names an active session.
      if (!shouldCycleTradeSocketForSessionEvent(event, this.shouldReconnect) || !event.activeSession) {
        return;
      }

      // Work out the identity of the session named in the change.
      const identity = getActiveBrokerSessionIdentity(event.activeSession);

      // That session is not the current one any more: do nothing.
      if (!isActiveBrokerSessionCurrent(identity)) {
        return;
      }

      // Dedupe credential cycles: skip events that carry the exact owner
      // stamp the live socket already runs (unchanged token), and skip
      // bursts that arrive inside the cooldown window after a cycle we
      // already performed. A skipped burst does not extend the cooldown,
      // so the next event after the window cycles with the latest token.
      const ownerStamp = captureActiveBrokerSessionOwnerStamp();
      if (ownerStamp) {
        const stampKey = `${ownerStamp.cacheNamespace}:${ownerStamp.credentialGeneration}:${ownerStamp.credentialIdentity ?? ''}`;
        const now = Date.now();
        const socketLiveForStamp =
          (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) &&
          this.activeOwnerStamp !== null &&
          sameOwnerStamp(this.activeOwnerStamp, ownerStamp);
        if (socketLiveForStamp) {
          return;
        }
        const withinCooldown =
          this.lastCredentialCycleAt > 0 &&
          now - this.lastCredentialCycleAt < CREDENTIAL_CYCLE_COOLDOWN_MS;
        if (withinCooldown && stampKey === this.lastCredentialCycleStampKey) {
          return;
        }
        if (withinCooldown && this.ws?.readyState === WebSocket.OPEN) {
          // Never return while leaving `activeOwnerStamp` pointing at the expired
          // credential generation (which causes `socket.onmessage` to silently drop
          // 100% of WS frames for ~20s). Advance `activeOwnerStamp` in place and
          // re-authenticate the open `/ws/v2` socket in-band with the rotated JWT.
          const currentCapture = captureActiveBrokerSession();
          if (
            currentCapture &&
            this.activeIdentity &&
            sameIdentity(this.activeIdentity, getActiveBrokerSessionIdentity(currentCapture.session))
          ) {
            this.activeOwnerStamp = ownerStamp;
            const rotatedToken = currentCapture.credentials.accessToken?.trim();
            if (rotatedToken) {
              this.send({ action: 'auth', token: rotatedToken });
            }
            this.syncBinaryTradeEvents(this.activeIdentity, ownerStamp);
            return;
          }
        }
        this.lastCredentialCycleStampKey = stampKey;
        this.lastCredentialCycleAt = now;
      }

      // Close the socket and open it again with the new token.
      this.reconnect();
    });

    // Recover any deferred reconnect, subscription, heartbeat, or 0x3A fast-lane
    // stream when a transient iOS `inactive` (Control Center, Face ID, call,
    // notification banner) or OTA quiesce gate lifts without a full background transition.
    this.timedFetchLifecycleSubscription =
      loadApiLatencySafe()?.subscribeTimedFetchLifecycle?.(() => {
        this.handleTimedFetchLifecycleChange();
      }) ?? null;
  }

  /** Detaches constructor subscriptions and tears down the socket (for HMR/tests). */
  destroy(): void {
    this.sessionSubscription?.();
    this.sessionSubscription = null;
    this.timedFetchLifecycleSubscription?.();
    this.timedFetchLifecycleSubscription = null;
    this.disconnect();
  }

  private getIdentityKey(identity: ActiveBrokerSessionIdentity): string {
    return `${identity.brokerId}:${identity.accountLogin}:${identity.sessionEpoch}`;
  }

  private syncBinaryTradeEventsForIdentity(identity: ActiveBrokerSessionIdentity): void {
    const ownerStamp = this.resolveEventOwnerStamp(identity) ?? captureActiveBrokerSessionOwnerStamp();
    if (
      ownerStamp &&
      ownerStamp.brokerId === identity.brokerId &&
      ownerStamp.accountLogin === identity.accountLogin &&
      ownerStamp.sessionEpoch === identity.sessionEpoch &&
      isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      this.syncBinaryTradeEvents(identity, ownerStamp);
    }
  }

  private handleTimedFetchLifecycleChange(): void {
    if (
      isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
      !this.shouldReconnect ||
      this.isSuspended ||
      AppState.currentState !== 'active'
    ) {
      return;
    }

    const identity = this.resolveIdentity();
    if (!identity || !isActiveBrokerSessionCurrent(identity)) {
      return;
    }

    this.activeChannels = this.resolveChannels(identity);
    this.syncBinaryTradeEventsForIdentity(identity);

    if (
      this.ws?.readyState === WebSocket.OPEN &&
      sameIdentity(this.activeIdentity, identity)
    ) {
      if (this.needsSubscribeOnResume) {
        this.subscribe(identity);
        this.send({ action: 'ping' });
      }
      if (!this.heartbeatInterval) {
        this.startHeartbeat(identity);
      }
      return;
    }

    if (
      this.ws?.readyState === WebSocket.CONNECTING &&
      sameIdentity(this.activeIdentity, identity)
    ) {
      return;
    }

    if (
      !this.isOpening &&
      !this.reconnectTimer &&
      !this.isCheckingNetworkForReconnect &&
      !loadNetworkQualitySafe()?.isLinkDownNetwork?.()
    ) {
      this.clearNetInfoListener();
      void this.open(identity);
    }
  }

  // Gives back the single shared object. It is created on the first call.
  static getInstance(): BrokerRealtimeService {
    // No object yet: create it now.
    if (!BrokerRealtimeService.instance) {
      BrokerRealtimeService.instance = new BrokerRealtimeService();
    }

    // Always give back the same object.
    return BrokerRealtimeService.instance;
  }

  // -------------------------------------------------------------------------
  // SECTION 6.3: PUBLIC CONTROLS (connect, reconnect, stop, pause, continue)
  // -------------------------------------------------------------------------

  // Public entry: "please make sure the trading socket is connected".
  connect(): void {
    // Find the current session (it needs a socket address and a login token).
    const identity = this.resolveIdentity();

    // No usable login: stop everything and wait for the next login.
    if (!identity) {
      this.pauseUntilNextLogin();
      return;
    }

    // Remember that a connection is wanted from now on.
    this.shouldReconnect = true;

    // Make the channel list for this account.
    this.activeChannels = this.resolveChannels(identity);

    // The app is in the background: do not open now. Resume will do it.
    if (this.isSuspended) {
      return;
    }

    // Drop any offline NetInfo listener bound to a superseded broker/account identity.
    if (this.netInfoUnsubscribe && this.netInfoIdentityKey !== this.getIdentityKey(identity)) {
      this.clearNetInfoListener();
    }

    // Bind parallel 0x3A binary trade events right away so cross-device pushes
    // remain active while /ws/v2 connects or reconnects.
    this.syncBinaryTradeEventsForIdentity(identity);

    // A socket is already open or opening.
    if (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) {
      // It is for this same session: only send the subscribe messages
      // (they are skipped while the socket is still opening) and stop.
      if (sameIdentity(this.activeIdentity, identity)) {
        this.subscribe(identity);
        return;
      }

      // It is for another session: close it, so two sockets never live
      // together.
      this.teardownSocket();
    }

    // Open a new socket for this session. "void" means we do not wait here.
    void this.open(identity);
  }

  // Closes the socket and opens a new one at once. Used after a token renewal,
  // because the server checks the token only when the socket opens.
  reconnect(): void {
    // Find the current session.
    const identity = this.resolveIdentity();

    // No usable login: stop everything and wait for the next login.
    if (!identity) {
      this.pauseUntilNextLogin();
      return;
    }

    // Mark the connection as wanted (if it was not wanted already).
    if (!this.shouldReconnect) {
      this.shouldReconnect = true;
    }

    // The app is in the background: do not open now. Resume will do it.
    if (this.isSuspended) {
      return;
    }

    // An open attempt is already waiting for the socket address. That address
    // may hold the old token, so mark that the attempt must ask again.
    if (this.isOpening) {
      this.pendingCredentialCycle = true;
    }

    // Cancel a waiting reconnect try and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Close the old socket quietly.
    this.teardownSocket();

    // Make the channel list for this account again.
    this.activeChannels = this.resolveChannels(identity);

    // Open a new socket (it asks for a fresh address with the new token).
    void this.open(identity);
  }

  // Full stop. Used on logout and on a broker or account switch.
  disconnect(): void {
    // Nobody wants the connection any more.
    this.shouldReconnect = false;

    // Start the retry counter from zero for the next login.
    this.reconnectAttempts = 0;
    this.pendingCredentialCycle = false;
    this.needsSubscribeOnResume = false;
    this.lastCredentialCycleAt = 0;
    this.lastCredentialCycleStampKey = null;

    // Forget the channels.
    this.activeChannels = [];

    // Cancel a waiting reconnect try and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Cancel a planned positions reload and forget whom it belonged to.
    this.clearPositionsReconcileTimer(true);

    // Stop and unbind the parallel binary TCP trade-event stream.
    this.binaryTradeEvents.stop(true);

    // Close the socket.
    this.teardownSocket();
  }

  // Pause. Used when the app goes to the background. The socket is closed to
  // save battery and data, but the wish to be connected is KEPT, and so are
  // the saved positions and account numbers. Resume can then rebuild all.
  /** Pause transport work without dropping lifecycle demand or cached state. */
  suspend(): void {
    // Already paused: nothing to do.
    if (this.isSuspended) return;

    // Mark the service as paused. Every open attempt checks this flag.
    this.isSuspended = true;

    // Cancel a waiting reconnect try and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Cancel pending routine/urgent REST positions reconcile timers so backgrounded
    // apps never fire HTTP refreshPositions() calls.
    this.clearPositionsReconcileTimer(false);

    // Pause the parallel binary TCP trade-event stream without unbinding account demand.
    this.binaryTradeEvents.stop(false);

    // Close the socket.
    this.teardownSocket();
  }

  // Continue. Used when the app comes back to the screen.
  /** Resume only the demand that existed before the app left the foreground. */
  resume(): void {
    // Not paused: nothing to do.
    if (!this.isSuspended) return;

    // The service is active again.
    this.isSuspended = false;

    // Nobody wanted the socket before the pause: do not open one now.
    if (!this.shouldReconnect) return;

    // Find the current session.
    const identity = this.resolveIdentity();

    // No usable login any more: stop everything and wait for the next login.
    if (!identity) {
      this.pauseUntilNextLogin();
      return;
    }

    // Make the channel list for this account.
    this.activeChannels = this.resolveChannels(identity);

    // Immediately re-bind the parallel 0x3A binary trade fast lane (matching connect())
    // so cross-device closes resume right away while /ws/v2 handshakes.
    this.syncBinaryTradeEventsForIdentity(identity);

    // Open a new socket for this session.
    void this.open(identity);
  }

  // -------------------------------------------------------------------------
  // SECTION 6.4: OPEN THE SOCKET AND SUBSCRIBE
  // -------------------------------------------------------------------------

  // Does the real work of opening the socket for one session.
  // It is "async" because it must wait for the socket address.
  private async open(identity: ActiveBrokerSessionIdentity): Promise<void> {
    // Stop when any of these is true: nobody wants a connection, the app is
    // in the background, the session is not the current one any more, or
    // another attempt is already waiting for the socket address.
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
      !isActiveBrokerSessionCurrent(identity) ||
      this.isOpening
    ) {
      return;
    }

    if (loadNetworkQualitySafe()?.isLinkDownNetwork?.()) {
      this.attachNetInfoReconnectListener(identity);
      return;
    }

    // Mark that we are now waiting for the socket address.
    this.isOpening = true;
    try {
      // Ask the broker API for the exact address. It holds the login token,
      // so it is asked fresh for every open. This may take a moment, because
      // the token may need to be renewed first.
      const wsUrl = await brokerApi.getWebSocketUrl();

      // The wait is over.
      this.isOpening = false;

      // Take the owner stamp of the session as it is right now.
      const ownerStamp = captureActiveBrokerSessionOwnerStamp();

      // Things may have changed while we waited. Throw this address away when:
      // the app went to the background, nobody wants the socket, there is no
      // owner stamp, the token was renewed meanwhile, the session is not
      // current any more, or the stamp is for another broker, account or
      // session.
      if (
        this.isSuspended ||
        isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
        !this.shouldReconnect ||
        !ownerStamp ||
        // A credential rotation that raced the URL resolution may have put a
        // superseded token into wsUrl; resolve again with the current token.
        this.consumePendingCredentialCycle() ||
        !isActiveBrokerSessionCurrent(identity) ||
        ownerStamp.brokerId !== identity.brokerId ||
        ownerStamp.accountLogin !== identity.accountLogin ||
        ownerStamp.sessionEpoch !== identity.sessionEpoch
      ) {
        // Look at the session that is current now.
        const current = this.resolveIdentity();

        // If the socket is still wanted, we are not lifecycle-suspended, and a
        // session exists, start again from the top for that session (with a fresh address).
        if (!isBrokerRealtimeLifecycleSuspended(this.isSuspended) && this.shouldReconnect && current) {
          void this.open(current);
        }

        // The old address must not be used.
        return;
      }

      // Re-verify readyState/identity after awaiting URL resolution so concurrent
      // resume/session-event dials can never double-open or overwrite a live socket.
      if (
        (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) &&
        sameIdentity(this.activeIdentity, identity) &&
        sameOwnerStamp(this.activeOwnerStamp, ownerStamp)
      ) {
        this.subscribe(identity);
        return;
      }
      if (this.ws) {
        this.teardownSocket();
      }

      // Open the new socket through the Origin-safe native factory.
      const socket = createFeedWebSocket(wsUrl, Platform.OS);

      // Remember it as the current socket.
      this.ws = socket;

      // Remember which session and which owner stamp it belongs to.
      this.activeIdentity = identity;
      this.activeOwnerStamp = ownerStamp;

      // Bind the parallel Binary TCP 0x3A trade-event stream when backed by the
      // local embedded Go bridge so WebTerminal closes reach mobile in <5ms.
      this.syncBinaryTradeEvents(identity, ownerStamp);

      // ---- EVENT: the socket is open --------------------------------------
      socket.onopen = () => {
        // Safety check: this must still be the current socket, for the
        // current session, with the current token. Otherwise close it.
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionCurrent(identity) ||
          !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
        ) {
          try {
            socket.close();
          } catch {
            // Ignore close errors on superseded socket.
          }
          return;
        }

        // Make the channel list for this account again.
        this.activeChannels = this.resolveChannels(identity);

        // Start counting from now, for the "is it healthy" check. The retry
        // counter is NOT reset here: an open line alone proves nothing.
        this.connectedAt = Date.now();
        this.lastDataTime = this.connectedAt;
        this.acceptedPayloadCount = 0;

        // Publish live trading stream state for the connection telemetry indicator.
        loadNetworkQualitySafe()?.reportNetworkSuccess?.();
        this.clearNetInfoListener();
        const telemetry = useConnectionTelemetryStore.getState();
        telemetry.setConnectionState('connected');
        telemetry.setAccountStreamState('live');
        telemetry.setTradeApiState('ready');

        // Start the regular ping, so the line does not go idle.
        this.startHeartbeat(identity);

        // Start the 10 second timer that checks if the line is healthy.
        this.startStableConnectionTimer(socket, identity);

        // Ask the server for every channel. The server forgets all channels
        // when a socket closes.
        this.subscribe(identity);

        // Trigger an immediate ping so fallback WebSocket RTT populates right away.
        this.send({ action: 'ping' });

        // Reconcile the active chart symbol's server drawings after reconnect so
        // edits made on WebTerminal while disconnected sync immediately.
        chartDrawingsSync.refreshActiveSymbolOnReconnect();

        // News may have been missed while the socket was shut, so plan a
        // REST reload of positions and invalidate cached lists — unless a
        // foreground recovery bootstrap just ran within the deduplication window.
        if (!hasRecentForegroundBootstrap(this.connectedAt)) {
          this.schedulePositionsReconciliation(identity, 'reconnect');

          if (loadNetworkQualitySafe()?.isLowBandwidthNetwork?.()) {
            // On low-bandwidth links, refresh active trading state (accountSummary +
            // pendingOrders) on reconnect and skip heavy history roots to avoid
            // multi-MB REST storms on every 2G/3G blip — still respecting the
            // 15 s reconnect cooldown on the same session identity.
            const now = Date.now();
            const sameLifecycleSession = sameIdentity(this.lifecycleNonHistoryIdentity, identity);
            if (
              !sameLifecycleSession ||
              this.lastReconnectLifecycleNonHistoryAt === 0 ||
              now - this.lastReconnectLifecycleNonHistoryAt >= RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS
            ) {
              this.lifecycleNonHistoryIdentity = identity;
              this.lastReconnectLifecycleNonHistoryAt = now;
              void invalidateSessionQueryRoots(appQueryClient, ownerStamp.cacheNamespace, [
                'accountSummary',
                'pendingOrders',
              ]);
            }
          } else {
            // For the same reason, mark the account summary, order and history
            // lists as old, so they are loaded again. All reconnect-sourced
            // reloads are throttled to one per 15 s (real trade events bypass).
            this.invalidateLifecycleQueryRoots(identity, 'all', 'reconnect');
          }
        }
      };

      // ---- EVENT: a message arrived ---------------------------------------
      socket.onmessage = (event) => {
        // Read the latest in-place rotated `activeOwnerStamp` when the socket
        // re-authenticated in-band during a credential-rotation cooldown.
        const effectiveOwnerStamp = this.activeOwnerStamp ?? ownerStamp;
        // Ignore a message from an old socket, for an old session, or from
        // before a token renewal.
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionCurrent(identity) ||
          !isActiveBrokerSessionOwnerStampCurrent(effectiveOwnerStamp)
        ) return;

        try {
          // The message is JSON text. Turn it into an object and hand it to
          // the message handler. The answer says if the message was valid.
          const accepted = this.handleMessage(JSON.parse(event.data as string), identity);

          // Count only valid messages.
          if (accepted) {
            this.acceptedPayloadCount += 1;

            // Has the line now been up long enough, with valid messages?
            if (hasStableConnectionSucceeded({
              connectedAt: this.connectedAt,
              now: Date.now(),
              acceptedPayloadCount: this.acceptedPayloadCount,
              stableAfterMs: STABLE_CONNECTION_MS,
            })) {
              // Yes: the line is healthy, so forget the earlier failed tries.
              this.markConnectionHealthy();
            }
          }
        } catch (error) {
          // The text was not valid JSON (or handling failed). Note it and go on.
          logBrokerRealtimeDiagnostic('[BrokerRealtime] Failed to parse message', error);
        }
      };

      // ---- EVENT: the socket closed ---------------------------------------
      socket.onclose = (event) => {
        // A close event of an old socket is not interesting.
        if (this.ws !== socket) return;

        // Stop the ping and the health timer.
        this.stopHeartbeat();
        this.clearStableConnectionTimer();

        // Cancel waiting history reloads. They belonged to this socket.
        this.clearHistoryQueryInvalidation();

        // Forget the socket and whom it belonged to.
        this.ws = null;
        this.activeIdentity = null;
        this.activeOwnerStamp = null;

        // Reset the health counters.
        this.connectedAt = 0;
        this.acceptedPayloadCount = 0;
        this.needsSubscribeOnResume = false;

        const telemetry = useConnectionTelemetryStore.getState();
        telemetry.resetWsLatency();
        telemetry.setAccountStreamState('polling');

        // Did the server close because it rejected our login?
        if (isSocketAuthenticationFailure(event?.code)) {
          telemetry.setConnectionState('error');
          // Yes: trying again with the same login cannot work. Stop until
          // the next login.
          this.pauseUntilNextLogin();
          return;
        }

        // Any other reason: plan a reconnect, but only for the current session.
        if (isActiveBrokerSessionCurrent(identity)) {
          telemetry.setConnectionState(this.shouldReconnect && !this.isSuspended ? 'reconnecting' : 'disconnected');
          this.scheduleReconnect(identity);
        } else {
          telemetry.setConnectionState('disconnected');
        }
      };

      // ---- EVENT: a connection error --------------------------------------
      // Nothing is done here on purpose: a close event always follows an
      // error, and the close handler plans the reconnect.
      socket.onerror = () => {
        // onclose performs reconnect scheduling on React Native.
      };
    } catch (error) {
      // Asking for the address (or creating the socket) failed.
      this.isOpening = false;

      // There is no valid login at all: retrying is useless. Stop until the
      // next login.
      if (isAuthSessionUnavailable(error)) {
        this.pauseUntilNextLogin();
        return;
      }

      // Any other failure: write a note for developers.
      logBrokerRealtimeDiagnostic('[BrokerRealtime] Connection failed', error);

      // Plan a reconnect, but only for the current session.
      if (isActiveBrokerSessionCurrent(identity)) this.scheduleReconnect(identity);
    }
  }

  // Reads the "token was renewed while we waited" flag and clears it at the
  // same time. Gives back true when the flag was set.
  private consumePendingCredentialCycle(): boolean {
    // Keep the old value.
    const pending = this.pendingCredentialCycle;

    // Clear the flag, so it is used only once.
    this.pendingCredentialCycle = false;

    // Give back the old value.
    return pending;
  }

  // Gives back the channel names for the account of this session.
  private resolveChannels(identity: ActiveBrokerSessionIdentity): string[] {
    // Build the subscribe messages and keep only their channel names.
    return buildBrokerRealtimeSubscriptionMessages(identity.accountLogin)
      .map((message) => message.channel);
  }

  // Sends one subscribe message for every channel, when it is safe to do so.
  private subscribe(identity: ActiveBrokerSessionIdentity): void {
    // Do nothing when: the socket is not open, there are no channels, the
    // socket belongs to another session, or the session is not current.
    if (
      this.ws?.readyState !== WebSocket.OPEN ||
      this.activeChannels.length === 0 ||
      !sameIdentity(this.activeIdentity, identity) ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // Defer channel subscriptions if socket.onopen or connect() ran during a
    // transient iOS `inactive` / OTA suspension so they flush as soon as suspension lifts.
    if (isBrokerRealtimeLifecycleSuspended(this.isSuspended)) {
      this.needsSubscribeOnResume = true;
      return;
    }

    this.needsSubscribeOnResume = false;

    // One message for each channel. The server wants one channel per message.
    this.activeChannels.forEach((channel) => {
      this.send({ action: 'subscribe', channel });
    });

    // Also subscribe to account updates (`account.<login>`), deal updates (`deals.<login>`),
    // account state invalidations (`state.<login>`), and live broker instrument catalogue
    // updates (`catalogue`) exposed by `/ws/v2`.
    const login = String(identity.accountLogin ?? '').trim();
    if (login) {
      this.send({ action: 'subscribe', channel: `account.${login}` });
      this.send({ action: 'subscribe', channel: `deals.${login}` });
      this.send({ action: 'subscribe', channel: `state.${login}` });
    }
    this.send({ action: 'subscribe', channel: 'catalogue' });

    // Tell the "modify position" helper that a fresh subscription started.
    // It uses this to know that older position reads may be out of date.
    notifyModifyPositionSocketSubscription();
  }

  // -------------------------------------------------------------------------
  // SECTION 6.5: HANDLE ONE MESSAGE FROM THE SERVER
  // -------------------------------------------------------------------------

  private resolveEventOwnerStamp(
    identity: ActiveBrokerSessionIdentity,
  ): ActiveBrokerSessionOwnerStamp | null {
    const capture = captureActiveBrokerSession();
    const candidate = this.activeOwnerStamp ?? captureActiveBrokerSessionOwnerStamp();
    if (
      !capture ||
      !candidate ||
      !sameIdentity(getActiveBrokerSessionIdentity(capture.session), identity) ||
      candidate.brokerId !== identity.brokerId ||
      candidate.accountLogin !== identity.accountLogin ||
      candidate.sessionEpoch !== identity.sessionEpoch ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(candidate)
    ) {
      return null;
    }

    return candidate;
  }

  // Checks one parsed message, sorts it, and sends it to the right handler.
  // Gives back true when the message was valid and useful (this counts for
  // the "is the line healthy" check), false when it was dropped.
  private handleMessage(payload: unknown, identity: ActiveBrokerSessionIdentity): boolean {
    // Drop the message when: the active socket identity belongs to another
    // session, the session is not current any more, or the message itself
    // names another broker, account or session.
    if (
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !payloadMatchesSocketIdentity(payload, identity)
    ) {
      return false;
    }

    // The message must be a plain object.
    const record = asRecord(payload);

    // It is not (for example a list or a number): drop it.
    if (!record) {
      return false;
    }

    // Find out what kind of message this is (pong, ack, error, event, ...).
    this.lastDataTime = Date.now();
    const frame = parseTradeSocketFrame(record);

    // A pong (answer to our ping) or an ack (answer to a subscribe).
    if (frame.kind === 'pong' || frame.kind === 'ack') {
      if (frame.kind === 'pong') {
        this.clearPongTimeout();
        if (this.lastPingSentAt > 0 && this.lastPingStartedAt > 0) {
          const echo = extractPongEchoId(record);
          if (echo === null || echo === this.lastPingSentAt) {
            const rttMs = monotonicNow() - this.lastPingStartedAt;
            if (Number.isFinite(rttMs) && rttMs >= 0) {
              useConnectionTelemetryStore.getState().recordWsLatency(rttMs, Date.now());
            }
            this.lastPingSentAt = 0;
            this.lastPingStartedAt = 0;
          }
        }
      }

      // Liveness evidence only; subscriptions need no client-side bookkeeping.
      // It is valid: it proves the line is alive.
      return true;
    }

    // The server reports an error on a channel.
    if (frame.kind === 'error') {
      // Write a note for developers with the channel and the error text.
      logBrokerRealtimeDiagnostic('[BrokerRealtime] Channel error', {
        channel: frame.channel,
        message: frame.message,
      });

      // An error is not a valid message.
      return false;
    }

    // Anything that is not an event is unknown to us: drop it.
    if (frame.kind !== 'event') {
      return false;
    }

    // From here on the message is an event. Take its channel name (cleaned)
    // and its event name.
    const channel = normalizeChannel(frame.channel);
    const eventName = frame.eventName;

    // Acknowledge reliable-delivery trade events (`ack_required: true`) so the
    // gateway clears them from its redelivery queue.
    const rawEventId = frame.envelope?.event_id;
    if (
      frame.envelope?.ack_required === true &&
      typeof rawEventId === 'string' &&
      rawEventId.trim().length > 0
    ) {
      this.send({ action: 'trade_ack', event_id: rawEventId.trim() });
    }

    // ---- LIVE BROKER INSTRUMENT CATALOGUE CHANGE (`catalogue`) ----
    if (channel === 'catalogue' || eventName === 'instrument.catalogue.changed') {
      const owner = this.resolveEventOwnerStamp(identity);
      if (owner) {
        void invalidateSessionQueryRoots(appQueryClient, owner.cacheNamespace, [
          'instruments',
          'instrumentMeta',
        ]);
      }
      return true;
    }

    // ---- ACCOUNT LIFECYCLE STATUS CHANGE (`account_status_changed`) ----
    if (eventName === 'account.status.changed') {
      const owner = this.resolveEventOwnerStamp(identity);
      if (owner) {
        void invalidateSessionQueryRoots(appQueryClient, owner.cacheNamespace, [
          'accountSummary',
          'accounts',
        ]);
      }
      return true;
    }

    // ---- CROSS-DEVICE CHART DRAWINGS (`drawings.<account_login>`) ----
    if (
      channel.startsWith('drawings.') ||
      eventName === 'drawing.updated' ||
      eventName === 'drawings.updated' ||
      eventName === 'drawings.cleared' ||
      eventName === 'drawing.cleared'
    ) {
      const owner = this.resolveEventOwnerStamp(identity);
      if (!owner) return false;
      const drawingEvent = extractChartDrawingRealtimeEvent(frame);
      if (drawingEvent) {
        void chartDrawingsSync.handleRealtimeEvent(drawingEvent, identity);
      }
      return true;
    }

    // The event data as an object. An order event may wrap the order inside
    // an inner order field; then use that inner part, else the data itself.
    const rawOrderPayload = asRecord(frame.payload);
    const innerOrderPayload = asRecord(rawOrderPayload?.order) ?? rawOrderPayload;

    // Find out if this is a pending order event, and which one (placed,
    // modified, cancelled, expired or filled). The status of the order is
    // also looked at, but only for the orders channel or an event name that
    // starts with the word pending or order.
    const pendingKind = pendingOrderEventKind(
      eventName,
      channel.startsWith('orders.') || /^(?:pending|order)\./.test(eventName)
        ? (innerOrderPayload?.status ?? rawOrderPayload?.status)
        : undefined,
    );

    // ---- A PENDING ORDER EVENT (or any message on the orders channel) ----
    if (pendingKind || channel.startsWith('orders.')) {
      // The owner stamp of the current session (from WS or active capture for 0x3A).
      const owner = this.resolveEventOwnerStamp(identity);

      // No stamp, or the stamp is old (the token was renewed): drop it.
      if (!owner) return false;

      // The order data from the message.
      const order = innerOrderPayload;

      // The order names another account: it is not ours, so drop it.
      if (order && order.account_login != null && String(order.account_login) !== owner.accountLogin) return false;
      if (frame.clientOrderId) {
        try {
          notifyOrderCommandRealtimeEvent({
            clientOrderId: frame.clientOrderId,
            accountLogin: owner.accountLogin,
            eventName,
            payload: frame.payload,
            envelope: frame.envelope,
          });
        } catch {
          // Best-effort acceleration only; REST poll remains active fallback.
        }
      }

      // The order number. It can be in one of three fields.
      const ticket = Number(order?.ticket ?? order?.order_ticket ?? order?.id);

      // We know what happened, we have the order, and the number is a real
      // whole number above zero: update the pending orders list.
      if (pendingKind && order && Number.isSafeInteger(ticket) && ticket > 0) {
        // Read the pending orders store.
        const state = usePendingOrdersState.getState();

        // Find the order as we knew it before, but only when the store holds
        // the data of this same session.
        const previous = state.cacheNamespace === owner.cacheNamespace ? state.orders.find(row => row.ticket === ticket) : undefined;

        // The order was placed or changed: add it or update it in the list.
        if (pendingKind === 'placed' || pendingKind === 'modified') {
          try {
            // Build the full order: start from the old values we knew, put
            // the new values from the message on top, and mark it as pending.
            upsertPendingOrder(owner, normalizePendingOrderDto({
              // The old values (only when we knew the order before).
              ...(previous ? {
                symbol: previous.symbol, type: previous.type, volume: previous.volume,
                price: previous.price, price_limit: previous.priceLimit, sl: previous.sl, tp: previous.tp,
                expiry: previous.expiry, time_in_force: previous.timeInForce, time_setup: previous.timeSetup,
              } : {}),

              // The new values from the message, the clean number, and the
              // pending status.
              ...order, ticket, status: 'PENDING',
            }, owner.accountLogin));

            // A message with too few fields cannot be turned into an order.
            // That is fine: the list reload below fixes it.
          } catch { /* Partial events without a baseline are resolved by the scoped GET below. */ }
        } else {
          // The order is gone (cancelled, expired or filled): remove it.
          removePendingOrder(owner, ticket);

          // Build a short notice for the user. Use the old symbol, side and
          // volume when the message does not carry them.
          const notification = pendingEventNotification(pendingKind, ticket, {
            ...(previous ? { symbol: previous.symbol, side: previous.type, volume: previous.volume } : {}), ...order,
          });

          // Show the notice. The key (order number + kind) stops the same
          // notice from being shown twice.
          if (notification) notifyPendingOrder(owner, `${ticket}:${pendingKind}`, notification);

          // A filled order became a position: reload the positions list.
          if (pendingKind === 'filled') void usePositionsState.getState().refreshPositions(owner.accountLogin);
        }
      }

      // Mark the three order lists as old so they are loaded again. A filled
      // order also changes the balance and the history, so mark the account
      // summary and the three history lists too.
      void invalidateSessionQueryRoots(appQueryClient, owner.cacheNamespace, [
        'pendingOrders', 'ordersByLogin', 'accountOrders',
        ...(pendingKind === 'filled' ? ['accountSummary', 'positionHistory', 'deals', 'accountDeals'] : []),
      ]);

      // The order message was valid and is fully handled.
      return true;
    }

    // ---- A CONFIRMATION OF A COMMAND THIS PHONE SENT ----
    // The event carries the id of an order or close that this phone sent.
    if (frame.clientOrderId) {
      try {
        notifyOrderCommandRealtimeEvent({
          clientOrderId: frame.clientOrderId,
          accountLogin: identity.accountLogin,
          eventName,
          payload: frame.payload,
          envelope: frame.envelope,
        });
      } catch {
        // Best-effort acceleration only; REST poll remains active fallback.
      }

      // The terminal's execution confirmation for a command this phone sent:
      // journal it as the Terminal "Order/Close executed" row. Journaling
      // never affects how the event itself is applied below.
      try {
        // Write the confirmation row into the journal (with its latency).
        recordTerminalExecutionEvent(frame.clientOrderId, eventName, frame.payload);
      } catch {
        // Best-effort diagnostics only.
      }
    }

    // Pick the data to hand to the position handler: for a nested message
    // the whole envelope, for an old flat message its data.
    // Nested contract: the envelope is `data` ({event_id, type, data}) and the
    // row(s) live in `data.data`. Flat legacy frames pass their data object.
    const data = frame.nested ? frame.envelope : frame.payload;

    // The event data as an object, or else the envelope.
    const dataRecord = asRecord(frame.payload) ?? frame.envelope;

    // The status word of the event, cleaned. Look in the data first, then in
    // the outer message.
    const statusName =
      normalizeEventName(dataRecord?.status) ||
      normalizeEventName(record.status);

    // Becomes true when one of the handlers below used the message.
    let accepted = false;

    // ---- A STATE INVALIDATION EVENT (`state.<login>` / `state_changed`) ----
    if (channel.startsWith('state.') || eventName === 'state.changed') {
      const statePayload = asRecord(frame.payload) ?? frame.envelope;
      const rawEntities = statePayload?.entities ?? statePayload?.entity;
      const entities = Array.isArray(rawEntities)
        ? rawEntities.map((entry) => String(entry ?? '').trim().toLowerCase())
        : typeof rawEntities === 'string' && rawEntities.trim()
          ? [rawEntities.trim().toLowerCase()]
          : [];

      if (entities.length === 0 || entities.includes('positions') || entities.includes('*')) {
        this.scheduleUrgentPositionsReconciliation(identity);
      }

      this.invalidateLifecycleQueryRoots(identity);
      return true;
    }

    // Is this an account numbers message? Yes when the channel is a metrics
    // or account channel, or the event name speaks about metrics or account.
    const isMetricsFrame =
      channel.startsWith('metrics.') ||
      channel.startsWith('account.') ||
      isMetricsEventName(eventName) ||
      eventName.startsWith('account');

    const classifiedPositionKind = classifyPositionEvent(eventName);

    // ---- A POSITION EVENT ----
    // Not an account message (or an explicit close/bulk_close carried on account.*),
    // and it is about positions: the positions channel, an event name with the word
    // position or bulk, or a known position event. Hand it to the position handler.
    if (
      (!isMetricsFrame || classifiedPositionKind === 'closed' || classifiedPositionKind === 'bulk_closed') &&
      (channel.startsWith('positions.') ||
        eventName.includes('position') ||
        eventName.includes('bulk') ||
        classifiedPositionKind !== 'unknown')
    ) {
      accepted = this.handlePositions(data, eventName, identity) || accepted;
    }

    // ---- AN ACCOUNT NUMBERS (METRICS) EVENT ----
    if (isMetricsFrame) {
      // The server sends a metrics snapshot right after subscribe. Fields whose
      // server calculation failed are absent, so the live store keeps the last
      // values instead of receiving fake zeros.
      // Hand the data to the account handler. The last value says if this is
      // a full snapshot (all numbers) or only a partial update.
      accepted = this.handleAccount(
        dataRecord ?? record,
        identity,
        eventName === 'metrics.update' ||
          eventName === 'account.snapshot' ||
          eventName === 'account_snapshot',
      ) || accepted;
    }

    // ---- A HISTORY EVENT ----
    // Contract v3 drops `deals.LOGIN`: a closing/partial-closing position
    // event is the history refresh signal. Legacy `deals.`/`history.`
    // envelopes are still tolerated if a deployment publishes them.
    // The event changes the trade history, or it is an old style deals or
    // history message: plan a grouped history reload. Its width (all lists,
    // or only the deal lists) depends on the event name.
    if (
      isHistoryChangingPositionEvent(eventName) ||
      isHistoryPayloadEvent(channel, eventName, statusName)
    ) {
      this.scheduleHistoryQueryInvalidation(identity, historyInvalidationScopeFor(eventName));

      // The message was useful.
      accepted = true;
    }

    // Tell the caller if any handler used the message.
    return accepted;
  }

  // -------------------------------------------------------------------------
  // SECTION 6.6: POSITION EVENTS
  // -------------------------------------------------------------------------

  // Handles one position message. The data can be a list of rows, a message
  // that holds a list, an SL/TP hit, a partial close, a close, or one row.
  // Gives back true when the message was used.
  private handlePositions(
    data: unknown,
    eventName: string,
    identity: ActiveBrokerSessionIdentity,
  ): boolean {
    // The data is a plain list of position rows: apply them as a batch.
    if (Array.isArray(data)) {
      this.applyRealtimePositionsBatch(data, eventName, identity);
      return true;
    }

    // Otherwise the data must be an object.
    const record = asRecord(data);

    // It is not: we cannot use it.
    if (!record) {
      return false;
    }

    // Is this a "stop loss or take profit was hit" event? If yes, read it
    // into one clean shape.
    const protectionTriggered = normalizeProtectionTriggeredEvent(record, eventName);

    // Yes: it has its own handler.
    if (protectionTriggered) {
      return this.handleProtectionTriggered(protectionTriggered, identity);
    }

    // Is this a `positions_bulk_closed` / `bulk_closed` event (e.g. Close All,
    // Close Profitable, Close Losing, or Close Symbol executed from WebTerminal)?
    const bulkClosed = extractBulkClosedEvent(record, eventName);
    if (bulkClosed) {
      return this.handlePositionsBulkClosed(bulkClosed, identity);
    }

    // Does the object hold a list of rows? It can be in one of three fields.
    const positions = record.positions ?? record.items ?? record.data;

    // Yes: apply the list as a batch. The object itself is passed too, so the
    // batch can find the event name in it when needed.
    if (Array.isArray(positions)) {
      this.applyRealtimePositionsBatch(positions, eventName, identity, record);
      return true;
    }

    // Sort the event by its name (opened, closed, partial close, ...).
    const positionEventKind = classifyPositionEvent(eventName);

    // A partial close, or an account level event like a margin call.
    if (positionEventKind === 'partial_close' || positionEventKind === 'account') {
      // On `position_partial_close`, immediately reflect any explicit remaining volume
      // in local open positions so the UI updates at 0ms while authoritative REST reconciles.
      if (positionEventKind === 'partial_close') {
        const partialRow =
          asRecord(record.position) ??
          asRecord(record.closed_position) ??
          asRecord(record.result) ??
          asRecord(record.data) ??
          record;
        const partialTicket = extractPositionCloseTicket({ ...record, ...partialRow });
        const positionsState = usePositionsState.getState();
        const existingPos =
          partialTicket && Array.isArray(positionsState.positions)
            ? positionsState.positions.find((pos) => String(pos.id) === String(partialTicket))
            : undefined;
        if (existingPos && typeof positionsState.upsertPosition === 'function') {
          const readNum = (value: unknown): number | undefined => {
            const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
            return Number.isFinite(parsed) ? parsed : undefined;
          };
          const explicitRemaining =
            readNum(partialRow.volume_remaining) ??
            readNum(partialRow.remaining_volume) ??
            readNum(partialRow.new_volume) ??
            readNum(record.volume_remaining) ??
            readNum(record.remaining_volume);
          const closedVolume =
            readNum(partialRow.volume_closed) ??
            readNum(partialRow.closed_volume) ??
            readNum(record.volume_closed);
          const hasPositiveExistingVolume = Number.isFinite(existingPos.volume) && existingPos.volume > 0;
          const nextVolume =
            explicitRemaining !== undefined && explicitRemaining > 0
              ? explicitRemaining
              : hasPositiveExistingVolume && closedVolume !== undefined && closedVolume > 0 && existingPos.volume > closedVolume
                ? Math.round((existingPos.volume - closedVolume) * 1e8) / 1e8
                : undefined;

          if (hasPositiveExistingVolume && nextVolume !== undefined && nextVolume > 0 && nextVolume < existingPos.volume) {
            // `existingPos.pnl` already includes swap + commission; recover gross profit and
            // scale all three components by the remaining fraction so `positionsMapper` does
            // not subtract/add swap and commission a second time.
            const existingSwap = Number.isFinite(existingPos.swap) ? existingPos.swap : 0;
            const existingCommission = Number.isFinite(existingPos.commission) ? (existingPos.commission ?? 0) : 0;
            const existingGrossProfit = Number.isFinite(existingPos.pnl)
              ? existingPos.pnl - existingSwap - existingCommission
              : 0;
            const remainingRatio = nextVolume / existingPos.volume;
            positionsState.upsertPosition({
              ticket: partialTicket,
              symbol: existingPos.symbol,
              side: existingPos.side,
              volume: nextVolume,
              price_open: existingPos.openPrice,
              price_current: existingPos.currentPrice,
              profit: existingGrossProfit * remainingRatio,
              swap: existingSwap * remainingRatio,
              commission: existingCommission * remainingRatio,
            });
          }
        }
      }

      // Reconcile authoritative state from REST (urgent for partial closes, routine otherwise).
      if (positionEventKind === 'partial_close') {
        this.scheduleUrgentPositionsReconciliation(identity);
      } else {
        this.schedulePositionsReconciliation(identity);
      }

      // And mark the related cached lists as old.
      this.invalidateLifecycleQueries(eventName, identity);
      return true;
    }

    // A position was closed.
    if (positionEventKind === 'closed') {
      // Unwrap nested close containers (`closed_position`, `position`, `result`, `data`)
      // while preserving outer ticket/close_reason fields if omitted from the inner row.
      const nestedClosedRow =
        asRecord(record.closed_position) ??
        asRecord(record.position) ??
        asRecord(record.result) ??
        asRecord(record.data);
      const closedRow = nestedClosedRow
        ? {
            ...record,
            ...nestedClosedRow,
          }
        : record;

      // The close handler used it: we are done. If the row had no usable
      // ticket, it gives back false and we go on below like a normal row.
      if (this.handlePositionClosed(closedRow, identity)) {
        return true;
      }
    }

    // Copy the event, status, ticket and similar fields from the outer
    // object. They help when the inner row does not carry them.
    const lifecycleHints = this.getLifecycleHints(record, eventName);

    // Look for one position row inside the object, in one of three fields.
    const nestedPosition =
      asRecord(record.position) ??
      asRecord(record.item) ??
      asRecord(record.data);

    // One inner row was found.
    if (nestedPosition) {
      // Apply it. The inner row wins over the outer hints. The ticket is
      // taken from the row, or else from the hints.
      this.applyRealtimePositionUpdate({
        ...lifecycleHints,
        ...nestedPosition,
        ticket: nestedPosition.ticket ?? lifecycleHints.ticket,
        position_ticket: nestedPosition.position_ticket ?? lifecycleHints.position_ticket ?? lifecycleHints.ticket,
      }, identity, eventName);

      // Mark the related cached lists as old when the event needs it.
      this.invalidateLifecycleQueries(eventName, identity);
      return true;
    }

    // No inner row: the object itself is the row. Apply it with the hints.
    this.applyRealtimePositionUpdate({
      ...lifecycleHints,
      ...record,
    }, identity, eventName);

    // Mark the related cached lists as old when the event needs it.
    this.invalidateLifecycleQueries(eventName, identity);

    return true;
  }

  // Handles a "position closed" event. Gives back false when the row has no
  // usable ticket, so the caller can treat it like a normal row instead.
  /**
   * Explicit `position_closed` (manual close, stop-out). SL/TP hits are routed
   * through handleProtectionTriggered first. Netting closes/reversals may keep
   * the ticket alive on netting accounts, so they only reconcile from REST.
   * Returns false when the row has no usable ticket (caller falls back).
   */
  private handlePositionClosed(
    row: Record<string, unknown>,
    identity: ActiveBrokerSessionIdentity,
  ): boolean {
    // Extract a canonical positive numeric ticket from any gateway close alias
    // (`ticket`, `position_ticket`, `position_id`, `closed_ticket`, `id`, `*_text`).
    const ticket = extractPositionCloseTicket(row);
    if (!ticket) {
      return false;
    }

    // Read why the position was closed (stop loss, stop out, netting, ...).
    const closeReason = readPositionCloseReason(row);

    // On a netting account the same ticket may stay alive after a netting
    // close or reversal. In every other case the position is really gone,
    // so remove it from the list now (and finish a close the user started).
    if (closeReason !== 'netting_close' && closeReason !== 'netting_reverse') {
      const positionsState = usePositionsState.getState();
      const openPositions = Array.isArray(positionsState.positions) ? positionsState.positions : [];
      const existingPosition = openPositions.find((pos) => String(pos.id) === String(ticket));

      // If this close arrived remotely (not already optimistically removed locally),
      // immediately record its closed trade/deal and reflect realized P/L + margin at 0ms.
      if (existingPosition) {
        const readNum = (value: unknown): number | undefined => {
          const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN;
          return Number.isFinite(parsed) ? parsed : undefined;
        };
        const closePrice =
          readNum(row.price_close) ??
          readNum(row.close_price) ??
          readNum(row.price) ??
          readNum(row.price_current);
        const rowProfit = readNum(row.profit);
        const existingSwap = Number.isFinite(existingPosition.swap) ? existingPosition.swap : 0;
        const resolvedSwap = readNum(row.swap) ?? existingSwap;
        const exitCommission = readNum(row.commission) ?? 0;
        const existingEntryCommission = Number.isFinite(existingPosition.commission)
          ? (existingPosition.commission ?? 0)
          : 0;
        const rowCommission = readNum(row.commission);
        const resolvedCommission =
          rowCommission !== undefined && rowCommission !== 0
            ? rowCommission
            : existingEntryCommission;
        const rawFee = readNum(row.fee) ?? 0;
        const resolvedFee = rawFee > 0 ? -rawFee : rawFee;
        const closeTimeSeconds = readNum(row.time_close) ?? readNum(row.time);
        // Entry commission was already debited from settled balance at open; add only
        // gross profit + swap + exit-leg commission + fee to settled balance on close.
        const grossProfit =
          rowProfit !== undefined
            ? rowProfit
            : (Number.isFinite(existingPosition.pnl)
                ? existingPosition.pnl - existingSwap - existingEntryCommission
                : 0);
        const realizedBalanceDelta =
          rowProfit !== undefined
            ? rowProfit + resolvedSwap + exitCommission + resolvedFee
            : (Number.isFinite(existingPosition.pnl)
                ? grossProfit + resolvedSwap + exitCommission + resolvedFee
                : 0);

        positionsState.recordClosedPosition?.(existingPosition, {
          closePrice: closePrice !== undefined && closePrice > 0 ? closePrice : undefined,
          profit: grossProfit,
          swap: resolvedSwap,
          commission: resolvedCommission,
          fee: resolvedFee,
          dealTicket: (row.deal_ticket ?? row.dealTicket) as number | string | undefined,
          orderTicket: (row.order_ticket ?? row.orderTicket) as number | string | undefined,
          closeTimeSeconds: closeTimeSeconds !== undefined && closeTimeSeconds > 0 ? closeTimeSeconds : undefined,
          accountLogin: identity.accountLogin,
        });

        const remainingPositions = openPositions.filter((pos) => String(pos.id) !== String(ticket));
        const remainingEquityFloating = remainingPositions.reduce(
          (sum, pos) =>
            sum +
            (Number.isFinite(pos.pnl) ? pos.pnl : 0) -
            (Number.isFinite(pos.commission) ? (pos.commission ?? 0) : 0),
          0,
        );
        const remainingTotalSwap = remainingPositions.reduce(
          (sum, pos) => sum + (Number.isFinite(pos.swap) ? pos.swap : 0),
          0,
        );
        const remainingFloating = remainingEquityFloating;
        const explicitMargin =
          readNum(row.margin) ??
          readNum(row.used_margin) ??
          readNum((existingPosition as unknown as Record<string, unknown>).margin);

        useLiveAccountState.getState().applyOptimisticCloseBalanceDelta?.(realizedBalanceDelta, {
          remainingOpenPositions: remainingPositions.length,
          freedMargin: explicitMargin !== undefined && explicitMargin > 0 ? explicitMargin : undefined,
          remainingFloating,
          remainingEquityFloating,
          remainingTotalSwap,
          ticketIds: [ticket],
        });
        // Server already confirmed this close: immediately allow the companion post-close
        // WS `metrics_update` frame to clear the shield and commit exact account figures.
        markOptimisticCloseConfirmed?.([ticket], {
          expectedFlat: remainingPositions.length === 0,
        });
      }

      usePositionsState.getState().finishOptimisticClose(ticket);
    }

    // Tell the "modify position" helper that this ticket changed.
    notifyModifyPositionSocketHint([ticket], identity.accountLogin);

    // Plan a single urgent REST reload of the positions to confirm authoritative state
    // (avoid scheduling both standard and urgent timers back-to-back on every close).
    this.scheduleUrgentPositionsReconciliation(identity);

    // Mark the account summary, order and history lists as old.
    this.invalidateLifecycleQueryRoots(identity);

    return true;
  }

  // Handles a "stop loss or take profit was hit" event. The position is gone,
  // so it is removed at once, the journal gets a row, and a REST reload is
  // planned. A repeated event is ignored.
  private handleProtectionTriggered(
    terminalEvent: NormalizedProtectionTriggeredEvent,
    identity: ActiveBrokerSessionIdentity,
  ): boolean {
    // The session is not current any more: ignore the event.
    if (!isActiveBrokerSessionCurrent(identity)) {
      return false;
    }

    // Build a key that names this exact event in this exact session:
    // broker, account, session epoch and the fingerprint of the event,
    // joined with colons.
    const dedupeKey = [
      identity.brokerId,
      identity.accountLogin,
      identity.sessionEpoch,
      terminalEvent.eventFingerprint,
    ].join(':');

    // We handled this event already (the server may send it twice): it is
    // still a valid message, but there is nothing more to do.
    if (this.processedTerminalEvents.has(dedupeKey)) {
      return true;
    }

    // Remember the event as handled.
    this.processedTerminalEvents.add(dedupeKey);

    // Too many remembered events: forget the oldest one.
    if (this.processedTerminalEvents.size > TERMINAL_EVENT_DEDUPE_LIMIT) {
      // A set keeps the order of adding, so the first value is the oldest.
      const oldest = this.processedTerminalEvents.values().next().value;

      // Remove it (when there is one).
      if (oldest !== undefined) {
        this.processedTerminalEvents.delete(oldest);
      }
    }

    // Settle local account metrics and record closed position/deal immediately when an SL/TP
    // close removes an open position, and mark confirmed so the companion post-close WS
    // `metrics_update` lands immediately.
    const positionsState = usePositionsState.getState();
    const openPositions = Array.isArray(positionsState.positions) ? positionsState.positions : [];
    const existingPosition = openPositions.find((pos) => String(pos.id) === String(terminalEvent.ticket));
    if (existingPosition) {
      const row = terminalEvent.row;
      const readNum = (value: unknown): number | undefined => {
        const parsed =
          typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim()
              ? Number(value)
              : NaN;
        return Number.isFinite(parsed) ? parsed : undefined;
      };
      const closePrice =
        readNum(row.price_close) ??
        readNum(row.close_price) ??
        readNum(row.price) ??
        readNum(row.price_current);
      const rowProfit = readNum(row.profit);
      const existingSwap = Number.isFinite(existingPosition.swap) ? existingPosition.swap : 0;
      const resolvedSwap = readNum(row.swap) ?? existingSwap;
      const exitCommission = readNum(row.commission) ?? 0;
      const existingEntryCommission = Number.isFinite(existingPosition.commission)
        ? (existingPosition.commission ?? 0)
        : 0;
      const rowCommission = readNum(row.commission);
      const resolvedCommission =
        rowCommission !== undefined && rowCommission !== 0
          ? rowCommission
          : existingEntryCommission;
      const rawFee = readNum(row.fee) ?? 0;
      const resolvedFee = rawFee > 0 ? -rawFee : rawFee;
      const closeTimeSeconds = readNum(row.time_close) ?? readNum(row.time);
      const grossProfit =
        rowProfit !== undefined
          ? rowProfit
          : Number.isFinite(existingPosition.pnl)
            ? existingPosition.pnl - existingSwap - existingEntryCommission
            : 0;
      const realizedBalanceDelta =
        rowProfit !== undefined
          ? rowProfit + resolvedSwap + exitCommission + resolvedFee
          : Number.isFinite(existingPosition.pnl)
            ? grossProfit + resolvedSwap + exitCommission + resolvedFee
            : 0;

      positionsState.recordClosedPosition?.(existingPosition, {
        closePrice: closePrice !== undefined && closePrice > 0 ? closePrice : undefined,
        profit: grossProfit,
        swap: resolvedSwap,
        commission: resolvedCommission,
        fee: resolvedFee,
        dealTicket: (row.deal_ticket ?? row.dealTicket) as number | string | undefined,
        orderTicket: (row.order_ticket ?? row.orderTicket) as number | string | undefined,
        closeTimeSeconds:
          closeTimeSeconds !== undefined && closeTimeSeconds > 0 ? closeTimeSeconds : undefined,
        accountLogin: identity.accountLogin,
      });

      const remainingPositions = openPositions.filter((pos) => String(pos.id) !== String(terminalEvent.ticket));
      const remainingEquityFloating = remainingPositions.reduce(
        (sum, pos) =>
          sum +
          (Number.isFinite(pos.pnl) ? pos.pnl : 0) -
          (Number.isFinite(pos.commission) ? (pos.commission ?? 0) : 0),
        0,
      );
      const remainingTotalSwap = remainingPositions.reduce(
        (sum, pos) => sum + (Number.isFinite(pos.swap) ? pos.swap : 0),
        0,
      );
      const remainingFloating = remainingEquityFloating;
      const existingMargin =
        readNum(row.margin) ??
        readNum(row.used_margin) ??
        (typeof existingPosition.margin === 'number' &&
        Number.isFinite(existingPosition.margin) &&
        existingPosition.margin > 0
          ? existingPosition.margin
          : undefined);
      useLiveAccountState.getState().applyOptimisticCloseBalanceDelta?.(realizedBalanceDelta, {
        remainingOpenPositions: remainingPositions.length,
        freedMargin: existingMargin,
        remainingFloating,
        remainingEquityFloating,
        remainingTotalSwap,
        ticketIds: [terminalEvent.ticket],
      });
      markOptimisticCloseConfirmed?.([terminalEvent.ticket], {
        expectedFlat: remainingPositions.length === 0,
      });
    }

    // First remove the position from the list (the server closed it).
    usePositionsState.getState().finishOptimisticClose(terminalEvent.ticket);

    // Then tell the "modify position" helper that this ticket changed.
    notifyModifyPositionSocketHint(
      [terminalEvent.ticket],
      identity.accountLogin,
    );

    // Write a row into the journal, so the user can read about the hit.
    recordProtectionTriggeredJournalEvent(
      terminalEvent.journalPayload,
      identity.accountLogin,
    );

    // Plan an urgent REST reload (200ms) of the positions to confirm authoritative state.
    this.scheduleUrgentPositionsReconciliation(identity);

    // Mark the account summary, order and history lists as old.
    this.invalidateLifecycleQueryRoots(identity);

    return true;
  }

  // Applies a list of position rows from the socket. Rows are checked first,
  // and they are only hints: they never set the stop loss or take profit,
  // and a position that is missing from the list is NOT removed.
  private applyRealtimePositionsBatch(
    rows: unknown[],
    eventName: string,
    identity: ActiveBrokerSessionIdentity,
    envelope?: Record<string, unknown>,
  ): void {
    // Read the positions store.
    const positionsState = usePositionsState.getState();

    // Split the rows into accepted rows and a count of rejected rows. A new
    // row is accepted only with a believable ticket, so fake rows cannot
    // create ghost positions.
    const { acceptedRows, rejectedRows } = filterRealtimePositionRows(
      rows,
      positionsState.positions,
    );

    // Tell the "modify position" helper which tickets seem to have a changed
    // stop loss / take profit, or are now finished.
    const hintTickets = resolvePositionHintTickets(acceptedRows, positionsState.positions);
    notifyModifyPositionSocketHint(
      hintTickets,
      identity.accountLogin,
    );

    const positionEventKind = classifyPositionEvent(
      eventName || normalizeEventName(envelope?.event ?? envelope?.type ?? envelope?.action),
    );

    // Does any accepted row say "this position is finished"?
    const hasTerminalPosition = acceptedRows.some(isTerminalPositionUpdate);

    // Backend v1.35.63 streams live `update_kind: "pnl"` ticks over `/ws/v2`
    // (`position_updated`). Treat pure PnL batches as display-only so they update
    // Trade PnL immediately without triggering a 5s REST reconciliation storm.
    const isPnlDisplayOnlyBatch =
      acceptedRows.length > 0 && acceptedRows.every(isPnlDisplayOnlyRow);

    // Some rows were rejected, or a non-PnL position was opened/modified remotely
    // or carries changed SL/TP protection hints: plan a coalesced REST reload
    // (skip when a terminal row below already schedules an urgent reconcile).
    if (
      !hasTerminalPosition &&
      (rejectedRows > 0 ||
        (!isPnlDisplayOnlyBatch && positionEventKind === 'upsert') ||
        (!isPnlDisplayOnlyBatch && hintTickets.length > 0))
    ) {
      this.schedulePositionsReconciliation(identity);
    }

    // Yes: immediately tombstone/remove each closed row BEFORE stripping status
    // fields so closed positions disappear in 0ms and can never be resurrected
    // by `applyPositionsSnapshot` below.
    if (hasTerminalPosition) {
      for (const acceptedRow of acceptedRows) {
        if (!isTerminalPositionUpdate(acceptedRow)) continue;
        const closeReason = readPositionCloseReason(acceptedRow);
        if (closeReason === 'netting_close' || closeReason === 'netting_reverse') continue;
        const terminalTicket = extractPositionCloseTicket(acceptedRow);
        if (terminalTicket) {
          positionsState.finishOptimisticClose(terminalTicket);
        }
      }

      this.scheduleUrgentPositionsReconciliation(identity);
      this.scheduleHistoryQueryInvalidation(identity);
    } else if (!isPnlDisplayOnlyBatch && rowsReduceKnownPositions(acceptedRows, positionsState.positions)) {
      // No finished row, but some row shows that volume left a known
      // position (it got smaller, or its side flipped).
      // A partial close or netting reduction: closed history gained a record.
      // So plan a reload of all history.
      this.scheduleHistoryQueryInvalidation(identity);
    }

    // Authoritative `positions_snapshot` frames represent the full open ledger
    // for the account, so absent tickets are closed and removed immediately
    // (clearing 60s `clientCreatedAt` ghosts). Incremental batches keep absent rows.
    const isAuthoritativeSnapshot = positionEventKind === 'snapshot';
    positionsState.applyPositionsSnapshot(
      acceptedRows.map(stripUnversionedPositionProtection),
      identity.accountLogin,
      isAuthoritativeSnapshot
        ? {
            preserveMissingExisting: false,
            clearClientCreatedAtOnAbsence: true,
          }
        : {
            preserveMissingExisting: true,
          },
    );

    // Skip lifecycle REST query invalidation on display-only PnL tick batches.
    if (!isPnlDisplayOnlyBatch || hasTerminalPosition || isAuthoritativeSnapshot) {
      this.invalidateLifecycleQueries(
        eventName || normalizeEventName(envelope?.event ?? envelope?.type ?? envelope?.action),
        identity,
      );
    }
  }

  // Applies one position row from the socket. Same rules as the list: the
  // row is checked first, and it never sets the stop loss or take profit.
  private applyRealtimePositionUpdate(
    row: Record<string, unknown>,
    identity: ActiveBrokerSessionIdentity,
    eventName = '',
  ): void {
    // Read the positions store.
    const positionsState = usePositionsState.getState();

    // Check the row with the same filter that a list uses.
    const { acceptedRows, rejectedRows } = filterRealtimePositionRows(
      [row],
      positionsState.positions,
    );

    // The row was rejected: do not apply it. Plan a REST reload instead.
    if (rejectedRows > 0) {
      this.schedulePositionsReconciliation(identity);
      return;
    }

    // The row was accepted.
    if (acceptedRows[0]) {
      const hintTickets = resolvePositionHintTickets(acceptedRows, positionsState.positions);
      const positionEventKind = classifyPositionEvent(
        eventName || normalizeEventName(row.event ?? row.type ?? row.action),
      );

      // Tell the "modify position" helper about a changed or finished ticket.
      notifyModifyPositionSocketHint(
        hintTickets,
        identity.accountLogin,
      );

      // The row says "this position is finished": tombstone and remove it in 0ms
      // BEFORE stripping status fields so `upsertPosition` cannot resurrect it,
      // then plan an urgent REST reload and a reload of all history.
      if (isTerminalPositionUpdate(acceptedRows[0])) {
        const closeReason = readPositionCloseReason(acceptedRows[0]);
        const terminalTicket = extractPositionCloseTicket(acceptedRows[0]);
        if (closeReason !== 'netting_close' && closeReason !== 'netting_reverse') {
          if (terminalTicket) {
            positionsState.finishOptimisticClose(terminalTicket);
          }
        }

        this.scheduleUrgentPositionsReconciliation(identity);
        this.scheduleHistoryQueryInvalidation(identity);

        // Terminal closed rows must not fall through to upsertPosition (especially
        // netting_close/netting_reverse where a stale non-zero volume would re-insert
        // the closed position until urgent REST reconciliation returns).
        if (
          closeReason === 'netting_close' ||
          closeReason === 'netting_reverse' ||
          !(Number(acceptedRows[0]?.volume) > 0)
        ) {
          if (terminalTicket && (closeReason === 'netting_close' || closeReason === 'netting_reverse')) {
            positionsState.finishOptimisticClose(terminalTicket);
          }
          return;
        }
      } else if (!isPnlDisplayOnlyRow(acceptedRows[0])) {
        if (
          positionEventKind === 'upsert' ||
          hintTickets.length > 0
        ) {
          // Non-PnL position update or SL/TP hint: reconcile authoritative protection/fields from REST.
          this.schedulePositionsReconciliation(identity);
        }

        if (rowsReduceKnownPositions(acceptedRows, positionsState.positions)) {
          // Not finished, but the row shows that volume left a known position.
          // A partial close or netting reduction: closed history gained a record.
          // So plan a reload of all history.
          this.scheduleHistoryQueryInvalidation(identity);
        }
      }

      // Add the row to the store, or update the position it names, without
      // its SL/TP and status fields.
      positionsState.upsertPosition(stripUnversionedPositionProtection(acceptedRows[0]));
    }
  }

  // Handles a `positions_bulk_closed` / `bulk_closed` event emitted when a
  // trader executes Close All / Profitable / Losing / Buy / Sell / Symbol from
  // WebTerminal or another device: removes all closed tickets in 0ms.
  private handlePositionsBulkClosed(
    bulkClosed: ExtractedBulkClosedEvent,
    identity: ActiveBrokerSessionIdentity,
  ): boolean {
    const positionsState = usePositionsState.getState();
    const openPositions = Array.isArray(positionsState.positions) ? [...positionsState.positions] : [];
    const removedTickets: string[] = [];
    const removedTicketSet = new Set<string>();

    if (bulkClosed.closedTickets.length > 0) {
      for (const ticket of bulkClosed.closedTickets) {
        const normalizedTicket = String(ticket).trim();
        positionsState.finishOptimisticClose(ticket);
        removedTickets.push(ticket);
        if (normalizedTicket) {
          removedTicketSet.add(normalizedTicket);
        }
      }
    } else if (bulkClosed.filterType || bulkClosed.symbol) {
      const normalizedSymbol = bulkClosed.symbol.toUpperCase();
      for (const position of openPositions) {
        const symbolMatches =
          !normalizedSymbol || String(position.symbol ?? '').toUpperCase() === normalizedSymbol;
        if (!symbolMatches) continue;

        let filterMatches = true;
        if (bulkClosed.filterType === 'buy' || bulkClosed.filterType === 'long') {
          filterMatches = position.side === 'buy';
        } else if (bulkClosed.filterType === 'sell' || bulkClosed.filterType === 'short') {
          filterMatches = position.side === 'sell';
        } else if (bulkClosed.filterType === 'profitable' || bulkClosed.filterType === 'profit') {
          const equityPnl =
            (Number.isFinite(position.pnl) ? position.pnl : 0) -
            (Number.isFinite(position.commission) ? (position.commission ?? 0) : 0);
          filterMatches = equityPnl > 0;
        } else if (bulkClosed.filterType === 'losing' || bulkClosed.filterType === 'loss') {
          const equityPnl =
            (Number.isFinite(position.pnl) ? position.pnl : 0) -
            (Number.isFinite(position.commission) ? (position.commission ?? 0) : 0);
          filterMatches = equityPnl < 0;
        }

        if (filterMatches) {
          const ticket = String(position.id).trim();
          if (ticket) {
            positionsState.finishOptimisticClose(ticket);
            removedTickets.push(ticket);
            removedTicketSet.add(ticket);
          }
        }
      }
    }

    const closedPositions = removedTickets.length > 0
      ? openPositions.filter((pos) => removedTicketSet.has(String(pos.id).trim()))
      : [];
    if (closedPositions.length > 0) {
      const remainingPositions = openPositions.filter((pos) => !removedTicketSet.has(String(pos.id).trim()));
      const estimatedBalanceDelta = closedPositions.reduce(
        (sum, pos) =>
          sum +
          (Number.isFinite(pos.pnl) ? pos.pnl : 0) -
          (Number.isFinite(pos.commission) ? (pos.commission ?? 0) : 0),
        0,
      );
      const freedMarginSum = closedPositions.reduce(
        (sum, pos) =>
          sum + (typeof pos.margin === 'number' && Number.isFinite(pos.margin) && pos.margin > 0 ? pos.margin : 0),
        0,
      );
      const remainingEquityFloating = remainingPositions.reduce(
        (sum, pos) =>
          sum +
          (Number.isFinite(pos.pnl) ? pos.pnl : 0) -
          (Number.isFinite(pos.commission) ? (pos.commission ?? 0) : 0),
        0,
      );
      const remainingTotalSwap = remainingPositions.reduce(
        (sum, pos) => sum + (Number.isFinite(pos.swap) ? pos.swap : 0),
        0,
      );
      useLiveAccountState.getState().applyOptimisticCloseBalanceDelta?.(estimatedBalanceDelta, {
        remainingOpenPositions: remainingPositions.length,
        freedMargin: freedMarginSum > 0 ? freedMarginSum : undefined,
        remainingFloating: remainingEquityFloating,
        remainingEquityFloating,
        remainingTotalSwap,
        ticketIds: removedTickets,
      });
      markOptimisticCloseConfirmed?.(removedTickets, {
        expectedFlat: remainingPositions.length === 0,
      });
    } else if (
      positionsState.hydratedLogin === String(identity.accountLogin) &&
      usePositionsState.getState().positions.length === 0
    ) {
      const liveAccount = useLiveAccountState.getState();
      if (
        String(liveAccount.login ?? '') === String(identity.accountLogin) &&
        liveAccount.total_swap !== undefined &&
        liveAccount.total_swap !== 0
      ) {
        liveAccount.updateMetrics?.({
          login: Number(identity.accountLogin),
          total_swap: 0,
        });
      }
    }

    if (removedTickets.length > 0) {
      notifyModifyPositionSocketHint(removedTickets, identity.accountLogin);
    }

    this.scheduleUrgentPositionsReconciliation(identity);
    this.invalidateLifecycleQueryRoots(identity);
    return true;
  }

  // -------------------------------------------------------------------------
  // SECTION 6.7: RELOAD THE POSITIONS LIST FROM REST ("reconcile")
  // Socket rows are only hints. When something important happens, we ask the
  // server for the true list with a normal request. Many requests close
  // together become one, and there is at least 5 seconds between two reloads.
  // -------------------------------------------------------------------------

  // Plans one REST reload of the positions list for the current session (WS or 0x3A).
  private schedulePositionsReconciliation(
    identity: ActiveBrokerSessionIdentity,
    source: 'trade' | 'reconnect' = 'trade',
  ): void {
    // Take the current socket (nullable when 0x3A pushes arrive off-socket) and owner stamp.
    const socket = this.ws;
    const ownerStamp = this.activeOwnerStamp ?? this.resolveEventOwnerStamp(identity);

    // Do nothing when: there is no valid owner stamp, an active socket belongs
    // to another session, or the stamp/session is no longer current.
    if (
      !ownerStamp ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      return;
    }

    const identityChanged = !sameIdentity(this.positionsReconcileIdentity, identity);

    // A reload is already planned.
    if (this.positionsReconcileTimer) {
      // It is for this same socket (or null), session and stamp: it will do the job,
      // so there is nothing more to plan.
      if (
        this.positionsReconcileSocket === socket &&
        !identityChanged &&
        sameOwnerStamp(this.positionsReconcileOwnerStamp, ownerStamp)
      ) {
        return;
      }

      // It is for an old socket or session: cancel it.
      clearTimeout(this.positionsReconcileTimer);
      this.positionsReconcileTimer = null;
    }

    // Bind the plan to the current socket/session/stamp. Only reset the
    // cooldown clocks when the actual session identity changes (account switch
    // or fresh login); socket/token rotations on the same session preserve the
    // clocks so flapping reconnects cannot fire a REST burst on every open.
    if (
      this.positionsReconcileSocket !== socket ||
      identityChanged ||
      !sameOwnerStamp(this.positionsReconcileOwnerStamp, ownerStamp)
    ) {
      this.positionsReconcileSocket = socket;
      this.positionsReconcileIdentity = identity;
      this.positionsReconcileOwnerStamp = ownerStamp;
      if (identityChanged) {
        this.lastPositionsReconcileAt = 0;
        this.lastReconnectPositionsReconcileAt = 0;
      }
    }

    const now = Date.now();
    // Bare reconnects on the same session are throttled to one positions
    // reload per 15 s (first connect of a session always runs immediately;
    // trade-driven and urgent reconciliations bypass).
    if (
      source === 'reconnect' &&
      this.lastReconnectPositionsReconcileAt > 0 &&
      now - this.lastReconnectPositionsReconcileAt < RECONNECT_POSITIONS_RECONCILE_COOLDOWN_MS
    ) {
      return;
    }

    // How long to wait: until 5 seconds have passed since the last reload,
    // or no wait at all (never below zero).
    const delayMs = Math.max(
      0,
      this.lastPositionsReconcileAt + POSITIONS_RECONCILE_COOLDOWN_MS - now,
    );

    // Start the timer for the reload.
    const reconcileTimer = setTimeout(() => {
      // This timer was replaced or cancelled meanwhile: do nothing.
      if (this.positionsReconcileTimer !== reconcileTimer) {
        return;
      }

      // The timer has fired, so it is not waiting any more.
      this.positionsReconcileTimer = null;

      // Find the session that is current now.
      const currentIdentity = this.resolveIdentity();

      // Check again that nothing changed while we waited: a session exists,
      // any captured WS socket is still the same, the plan is still current,
      // and the session and stamp are still active.
      if (
        !currentIdentity ||
        (socket !== null && this.ws !== socket) ||
        this.positionsReconcileSocket !== socket ||
        !sameIdentity(currentIdentity, identity) ||
        !isActiveBrokerSessionCurrent(identity) ||
        !sameOwnerStamp(this.positionsReconcileOwnerStamp, ownerStamp) ||
        (this.activeOwnerStamp && !sameOwnerStamp(this.activeOwnerStamp, ownerStamp)) ||
        !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
      ) {
        // Something changed: forget the plan and do not reload.
        this.positionsReconcileSocket = null;
        this.positionsReconcileIdentity = null;
        this.positionsReconcileOwnerStamp = null;
        if (!currentIdentity || !sameIdentity(currentIdentity, identity)) {
          this.lastPositionsReconcileAt = 0;
          this.lastReconnectPositionsReconcileAt = 0;
        }

        return;
      }

      // Remember when this reload happened, for both the 5 s trade pause and
      // the 15 s reconnect cooldown.
      const refreshedAt = Date.now();
      this.lastPositionsReconcileAt = refreshedAt;
      this.lastReconnectPositionsReconcileAt = refreshedAt;

      // A local SL/TP edit is running right now: notify the modify coordinator AND
      // defer a retry instead of permanently dropping an unrelated remote WS reconcile.
      if (hasProtectedPositionsMutation()) {
        notifyModifyPositionSocketHint(undefined, identity.accountLogin);
        this.lastPositionsReconcileAt = Math.max(0, refreshedAt - POSITIONS_RECONCILE_COOLDOWN_MS + 500);
        this.schedulePositionsReconciliation(identity);
        return;
      }

      // Ask the server for the true positions list and store it.
      void usePositionsState.getState().refreshPositions(identity.accountLogin);
    }, delayMs);

    // Remember the timer, so it can be found and cancelled later.
    this.positionsReconcileTimer = reconcileTimer;
  }

  // Cancels a planned positions reload. When asked, it also forgets the
  // socket, session and stamp of the plan, and the time of the last reload.
  private clearPositionsReconcileTimer(resetIdentity = false): void {
    // A reload is planned: cancel its timer.
    if (this.positionsReconcileTimer) {
      clearTimeout(this.positionsReconcileTimer);
      this.positionsReconcileTimer = null;
    }

    if (this.urgentPositionsReconcileTimer) {
      clearTimeout(this.urgentPositionsReconcileTimer);
      this.urgentPositionsReconcileTimer = null;
    }

    // Full reset (used on logout and when the login is gone).
    if (resetIdentity) {
      this.positionsReconcileSocket = null;
      this.positionsReconcileIdentity = null;
      this.positionsReconcileOwnerStamp = null;
      this.urgentPositionsReconcileOwnerStamp = null;
      this.lastPositionsReconcileAt = 0;
      this.lastReconnectPositionsReconcileAt = 0;
      this.lastLifecycleNonHistoryAt = 0;
      this.lastReconnectLifecycleNonHistoryAt = 0;
      this.lifecycleNonHistoryIdentity = null;
    }
  }

  // Schedules a fast 200ms coalesced REST positions reconcile after explicit
  // remote closes, bulk closes, partial closes, or state invalidations so
  // WebTerminal -> Mobile sync settles immediately instead of waiting 5s.
  private scheduleUrgentPositionsReconciliation(identity: ActiveBrokerSessionIdentity): void {
    const ownerStamp = this.resolveEventOwnerStamp(identity);
    if (
      !ownerStamp ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      return;
    }

    if (this.positionsReconcileTimer) {
      clearTimeout(this.positionsReconcileTimer);
      this.positionsReconcileTimer = null;
    }

    if (
      this.urgentPositionsReconcileTimer &&
      sameOwnerStamp(this.urgentPositionsReconcileOwnerStamp, ownerStamp)
    ) {
      return;
    }

    if (this.urgentPositionsReconcileTimer) {
      clearTimeout(this.urgentPositionsReconcileTimer);
      this.urgentPositionsReconcileTimer = null;
    }

    this.urgentPositionsReconcileOwnerStamp = ownerStamp;
    const urgentTimer = setTimeout(() => {
      if (this.urgentPositionsReconcileTimer !== urgentTimer) {
        return;
      }

      this.urgentPositionsReconcileTimer = null;
      const currentIdentity = this.resolveIdentity();
      if (
        !currentIdentity ||
        !sameIdentity(currentIdentity, identity) ||
        !isActiveBrokerSessionCurrent(identity) ||
        !sameOwnerStamp(this.urgentPositionsReconcileOwnerStamp, ownerStamp) ||
        (this.activeOwnerStamp && !sameOwnerStamp(this.activeOwnerStamp, ownerStamp)) ||
        !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
      ) {
        this.urgentPositionsReconcileOwnerStamp = null;
        return;
      }

      const refreshedAt = Date.now();
      this.lastPositionsReconcileAt = refreshedAt;
      this.lastReconnectPositionsReconcileAt = refreshedAt;
      if (hasProtectedPositionsMutation()) {
        notifyModifyPositionSocketHint(undefined, identity.accountLogin);
        this.lastPositionsReconcileAt = Math.max(0, refreshedAt - POSITIONS_RECONCILE_COOLDOWN_MS + 500);
        this.schedulePositionsReconciliation(identity);
        return;
      }

      void usePositionsState.getState().refreshPositions(identity.accountLogin);
    }, POSITIONS_URGENT_RECONCILE_COALESCE_MS);

    this.urgentPositionsReconcileTimer = urgentTimer;
  }

  // Connects/updates the parallel local-bridge Binary TCP 0x3A trade-event stream
  // (`POST /__rtx5_binary_account_sub` + `GET /__rtx5_binary_stream`).
  private syncBinaryTradeEvents(
    identity: ActiveBrokerSessionIdentity,
    ownerStamp: ActiveBrokerSessionOwnerStamp,
  ): void {
    if (this.isSuspended || !this.shouldReconnect) {
      return;
    }

    const capture = captureActiveBrokerSession();
    if (
      !capture ||
      !sameIdentity(getActiveBrokerSessionIdentity(capture.session), identity) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      return;
    }

    this.binaryTradeEvents.start({
      apiBase: capture.session.apiBase,
      accountLogin: identity.accountLogin,
      accessToken: capture.credentials.accessToken,
      onPayload: (payload) => {
        if (
          this.isSuspended ||
          !this.shouldReconnect ||
          (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
          (this.activeOwnerStamp && !sameOwnerStamp(this.activeOwnerStamp, ownerStamp)) ||
          !isActiveBrokerSessionCurrent(identity) ||
          !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
        ) {
          return;
        }

        this.handleMessage(payload, identity);
      },
    });
  }

  // -------------------------------------------------------------------------
  // SECTION 6.8: RELOAD THE TRADE HISTORY LISTS (grouped)
  // The flow has three steps: "schedule" says a reload is wanted, "arm"
  // starts one waiting timer, and "flush" really marks the lists as old.
  // Many events close together give only one reload. While a reload runs,
  // new wishes wait and get one more reload when it ends.
  // -------------------------------------------------------------------------

  // Says "a history reload is wanted". The width is all history lists by
  // default, or only the deal lists for an event that opens or grows a trade.
  private scheduleHistoryQueryInvalidation(
    identity: ActiveBrokerSessionIdentity,
    scope: HistoryInvalidationScope = 'all',
    source: 'trade' | 'reconnect' = 'trade',
  ): void {
    // Take the current socket (nullable for 0x3A pushes) and its owner stamp.
    const socket = this.ws;
    const ownerStamp = this.resolveEventOwnerStamp(identity);

    // Do nothing when: there is no valid stamp, an active socket belongs
    // to another session, or the session/stamp is no longer current.
    if (
      !ownerStamp ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      return;
    }

    // Track the batch origin BEFORE marking it pending. A bare reconnect
    // starts a reconnect-sourced batch and is throttled to one reload per
    // RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS; a real trade/close event
    // upgrades any pending batch so it bypasses that cooldown entirely.
    const wasPending = this.historyInvalidationPending;
    const wasFromReconnect = this.historyInvalidationFromReconnect;
    if (source === 'reconnect' && !wasPending) {
      const now = Date.now();
      if (
        this.lastReconnectHistoryInvalidationAt > 0 &&
        now - this.lastReconnectHistoryInvalidationAt < RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS
      ) {
        return;
      }
      this.historyInvalidationFromReconnect = true;
    } else if (source === 'trade') {
      this.historyInvalidationFromReconnect = false;
    }

    // Remember that a reload is wanted.
    this.historyInvalidationPending = true;

    // A full width wish makes the whole waiting reload full width, even when
    // the other events in the group only wanted the deal lists.
    if (scope === 'all') {
      // One closing event widens the whole coalesced batch.
      this.historyInvalidationCoversClosedPositions = true;
    }

    // A real trade event that upgrades a pending reconnect-only batch must
    // not wait out that batch's long reconnect timer: cancel it and re-arm
    // at the short trade delay below, so the event is served immediately.
    if (
      source === 'trade' &&
      wasFromReconnect &&
      this.historyInvalidationTimer &&
      !this.historyInvalidationInFlight
    ) {
      clearTimeout(this.historyInvalidationTimer);
      this.historyInvalidationTimer = null;
      this.armHistoryQueryInvalidation(
        socket,
        identity,
        ownerStamp,
        this.historyInvalidationEpoch,
      );
      return;
    }

    // A timer is already waiting, or a reload is running: it will pick up
    // this wish, so there is nothing more to do now.
    if (this.historyInvalidationTimer || this.historyInvalidationInFlight) {
      return;
    }

    // Start the waiting timer. The current cancel counter goes with it, so
    // the timer can notice later if the work was cancelled meanwhile.
    this.armHistoryQueryInvalidation(
      socket,
      identity,
      ownerStamp,
      this.historyInvalidationEpoch,
    );
  }

  // Starts the waiting timer of one history reload.
  private armHistoryQueryInvalidation(
    socket: WebSocket | null,
    identity: ActiveBrokerSessionIdentity,
    ownerStamp: ActiveBrokerSessionOwnerStamp,
    epoch: number,
  ): void {
    // Do nothing when: the work was cancelled since (the counter moved on),
    // no reload is wanted, a timer is already waiting, or a reload is running.
    if (
      epoch !== this.historyInvalidationEpoch ||
      !this.historyInvalidationPending ||
      this.historyInvalidationTimer ||
      this.historyInvalidationInFlight
    ) {
      return;
    }

    // How long to wait: at least 250 ms (to group events). A reconnect-
    // sourced batch additionally waits out the 1 second spacing and the
    // 15 s reconnect-history cooldown. A real trade batch bypasses both
    // spacing clocks, so a close that arrives moments after any earlier
    // reload (or after a socket close kept those clocks) still refreshes
    // history at the short coalesce delay instead of waiting them out.
    const now = Date.now();
    const delayMs = Math.max(
      HISTORY_INVALIDATION_COALESCE_MS,
      this.historyInvalidationFromReconnect
        ? this.lastHistoryInvalidationAt + HISTORY_INVALIDATION_COOLDOWN_MS - now
        : 0,
      this.historyInvalidationFromReconnect
        ? this.lastReconnectHistoryInvalidationAt + RECONNECT_HISTORY_INVALIDATION_COOLDOWN_MS - now
        : 0,
    );

    // Start the timer.
    const invalidationTimer = setTimeout(() => {
      // This timer was replaced or cancelled meanwhile: do nothing.
      if (this.historyInvalidationTimer !== invalidationTimer) {
        return;
      }

      // The timer has fired, so it is not waiting any more.
      this.historyInvalidationTimer = null;

      // Do the reload now. "void" means we do not wait for it here.
      void this.flushHistoryQueryInvalidation(socket, identity, ownerStamp, epoch);
    }, delayMs);

    // Remember the timer, so it can be found and cancelled later.
    this.historyInvalidationTimer = invalidationTimer;
  }

  // Really does one history reload: it marks the history lists of this
  // session as old, so the screens load them again.
  private async flushHistoryQueryInvalidation(
    socket: WebSocket | null,
    identity: ActiveBrokerSessionIdentity,
    ownerStamp: ActiveBrokerSessionOwnerStamp,
    epoch: number,
  ): Promise<void> {
    // Do nothing when: the work was cancelled since, no reload is wanted any
    // more, or another reload is already running.
    if (
      epoch !== this.historyInvalidationEpoch ||
      !this.historyInvalidationPending ||
      this.historyInvalidationInFlight
    ) {
      return;
    }

    // Take a fresh snapshot of the active session.
    const capture = captureActiveBrokerSession();

    // Check that nothing changed while we waited: a session exists, any captured
    // WS socket is still current, active identity/owner stamp agree, and the
    // session and stamp are still valid.
    if (
      !capture ||
      (socket !== null && this.ws !== socket) ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !sameIdentity(getActiveBrokerSessionIdentity(capture.session), identity) ||
      (this.activeOwnerStamp && !sameOwnerStamp(this.activeOwnerStamp, ownerStamp)) ||
      capture.session.cacheNamespace !== ownerStamp.cacheNamespace ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      // Something changed: drop the wish, and do not reload.
      this.historyInvalidationPending = false;
      this.historyInvalidationCoversClosedPositions = false;
      this.historyInvalidationFromReconnect = false;
      return;
    }

    // Yield background history refetches while market orders are actively executing so
    // non-critical GETs do not contend for HTTP host slots during order bursts.
    if (hasProtectedPositionsMutation()) {
      this.armHistoryQueryInvalidation(socket, identity, ownerStamp, epoch);
      return;
    }

    // Pick the lists to reload: all history lists when some event in the
    // group may have closed volume, else only the two deal lists.
    const roots: readonly string[] = this.historyInvalidationCoversClosedPositions
      ? HISTORY_CACHE_KEYS
      : ENTRY_DEAL_CACHE_KEYS;

    // The wish is now being served, so clear it and its width.
    const servedFromReconnect = this.historyInvalidationFromReconnect;
    this.historyInvalidationPending = false;
    this.historyInvalidationCoversClosedPositions = false;
    this.historyInvalidationFromReconnect = false;

    // Mark that a reload is running.
    this.historyInvalidationInFlight = true;

    // Remember when it started, for the 1 second pause.
    this.lastHistoryInvalidationAt = Date.now();
    if (servedFromReconnect) {
      this.lastReconnectHistoryInvalidationAt = this.lastHistoryInvalidationAt;
    }
    try {
      // Mark every chosen list of this session as old, all at the same time,
      // and wait until all are done. "Cancel refetch" stops a load that is
      // already running, because it may bring old data.
      await Promise.all(
        roots.map((root) => appQueryClient.invalidateQueries(
          { queryKey: [root, capture.session.cacheNamespace] },
          { cancelRefetch: true },
        )),
      );
    } catch (error) {
      // The reload failed. Report it (without secrets).
      console.error(
        '[BrokerRealtime] Failed to invalidate history queries',
        redactDiagnosticValue(error),
      );
    } finally {
      // This part runs after success and after failure.
      // The work was cancelled while we waited (for example the socket
      // closed). The cancel already reset everything, so stop here.
      if (epoch !== this.historyInvalidationEpoch) {
        return;
      }

      // The reload is no longer running.
      this.historyInvalidationInFlight = false;

      // New wishes came in while it ran: start one more waiting timer.
      if (this.historyInvalidationPending) {
        this.armHistoryQueryInvalidation(socket, identity, ownerStamp, epoch);
      }
    }
  }

  // Cancels all history reload work. Used when the socket closes or is torn
  // down, because the work belongs to that socket.
  private clearHistoryQueryInvalidation(): void {
    // Move the cancel counter on. Any timer or running reload that holds the
    // old number now knows it is too old.
    this.historyInvalidationEpoch += 1;

    // Stop the waiting timer, if there is one.
    if (this.historyInvalidationTimer) {
      clearTimeout(this.historyInvalidationTimer);
      this.historyInvalidationTimer = null;
    }

    // Reset every flag, but deliberately KEEP the last-reload timestamps:
    // this runs on every socket close/teardown, and resetting them here let
    // a flapping socket defeat both cooldowns on every reconnect.
    this.historyInvalidationInFlight = false;
    this.historyInvalidationPending = false;
    this.historyInvalidationCoversClosedPositions = false;
    this.historyInvalidationFromReconnect = false;

    // Also cancel any waiting lifecycle non-history invalidation owned by this socket.
    this.clearLifecycleNonHistoryInvalidation();
  }

  private scheduleLifecycleNonHistoryInvalidation(
    identity: ActiveBrokerSessionIdentity,
    source: 'trade' | 'reconnect' = 'trade',
  ): void {
    const socket = this.ws;
    const ownerStamp = this.resolveEventOwnerStamp(identity);
    if (
      !ownerStamp ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      return;
    }

    if (!sameIdentity(this.lifecycleNonHistoryIdentity, identity)) {
      this.lifecycleNonHistoryIdentity = identity;
      this.lastLifecycleNonHistoryAt = 0;
      this.lastReconnectLifecycleNonHistoryAt = 0;
    }

    const wasPending = this.lifecycleNonHistoryPending;
    const now = Date.now();
    // Reconnect-only account/order invalidations are throttled to one per 15 s
    // on the same session identity. Real trade events always bypass.
    if (
      source === 'reconnect' &&
      !wasPending &&
      this.lastReconnectLifecycleNonHistoryAt > 0 &&
      now - this.lastReconnectLifecycleNonHistoryAt < RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS
    ) {
      return;
    }

    const upgradingFromReconnect =
      source === 'trade' && wasPending && this.lifecycleNonHistoryFromReconnect;

    this.lifecycleNonHistoryPending = true;
    if (source === 'reconnect' && !wasPending) {
      this.lifecycleNonHistoryFromReconnect = true;
    } else if (source === 'trade') {
      this.lifecycleNonHistoryFromReconnect = false;
    }

    if (upgradingFromReconnect && this.lifecycleNonHistoryTimer && !this.lifecycleNonHistoryInFlight) {
      clearTimeout(this.lifecycleNonHistoryTimer);
      this.lifecycleNonHistoryTimer = null;
    }

    if (this.lifecycleNonHistoryTimer || this.lifecycleNonHistoryInFlight) {
      return;
    }

    this.armLifecycleNonHistoryInvalidation(
      socket,
      identity,
      ownerStamp,
      this.lifecycleNonHistoryEpoch,
    );
  }

  private armLifecycleNonHistoryInvalidation(
    socket: WebSocket | null,
    identity: ActiveBrokerSessionIdentity,
    ownerStamp: ActiveBrokerSessionOwnerStamp,
    epoch: number,
  ): void {
    if (
      epoch !== this.lifecycleNonHistoryEpoch ||
      !this.lifecycleNonHistoryPending ||
      this.lifecycleNonHistoryTimer ||
      this.lifecycleNonHistoryInFlight
    ) {
      return;
    }

    const now = Date.now();
    const spacingDelayMs = this.lifecycleNonHistoryFromReconnect
      ? Math.max(
          this.lastLifecycleNonHistoryAt + HISTORY_INVALIDATION_COALESCE_MS - now,
          this.lastReconnectLifecycleNonHistoryAt > 0
            ? this.lastReconnectLifecycleNonHistoryAt + RECONNECT_LIFECYCLE_NON_HISTORY_COOLDOWN_MS - now
            : 0,
        )
      : this.lastLifecycleNonHistoryAt + HISTORY_INVALIDATION_COALESCE_MS - now;
    const delayMs = Math.max(HISTORY_INVALIDATION_COALESCE_MS, spacingDelayMs);

    const invalidationTimer = setTimeout(() => {
      if (this.lifecycleNonHistoryTimer !== invalidationTimer) {
        return;
      }

      this.lifecycleNonHistoryTimer = null;
      void this.flushLifecycleNonHistoryInvalidation(socket, identity, ownerStamp, epoch);
    }, delayMs);

    this.lifecycleNonHistoryTimer = invalidationTimer;
  }

  private async flushLifecycleNonHistoryInvalidation(
    socket: WebSocket | null,
    identity: ActiveBrokerSessionIdentity,
    ownerStamp: ActiveBrokerSessionOwnerStamp,
    epoch: number,
  ): Promise<void> {
    if (
      epoch !== this.lifecycleNonHistoryEpoch ||
      !this.lifecycleNonHistoryPending ||
      this.lifecycleNonHistoryInFlight
    ) {
      return;
    }

    const capture = captureActiveBrokerSession();
    if (
      !capture ||
      (socket !== null && this.ws !== socket) ||
      (this.activeIdentity && !sameIdentity(this.activeIdentity, identity)) ||
      !sameIdentity(getActiveBrokerSessionIdentity(capture.session), identity) ||
      (this.activeOwnerStamp && !sameOwnerStamp(this.activeOwnerStamp, ownerStamp)) ||
      capture.session.cacheNamespace !== ownerStamp.cacheNamespace ||
      !isActiveBrokerSessionCurrent(identity) ||
      !isActiveBrokerSessionOwnerStampCurrent(ownerStamp)
    ) {
      this.lifecycleNonHistoryPending = false;
      this.lifecycleNonHistoryFromReconnect = false;
      return;
    }

    if (hasProtectedPositionsMutation()) {
      this.armLifecycleNonHistoryInvalidation(socket, identity, ownerStamp, epoch);
      return;
    }

    this.lifecycleNonHistoryPending = false;
    this.lifecycleNonHistoryFromReconnect = false;
    this.lifecycleNonHistoryInFlight = true;
    this.lastLifecycleNonHistoryAt = Date.now();
    this.lastReconnectLifecycleNonHistoryAt = this.lastLifecycleNonHistoryAt;
    try {
      await invalidateSessionQueryRoots(
        appQueryClient,
        capture.session.cacheNamespace,
        LIFECYCLE_NON_HISTORY_CACHE_KEYS,
      );
    } catch (error) {
      console.error(
        '[BrokerRealtime] Failed to invalidate lifecycle query roots',
        redactDiagnosticValue(error),
      );
    } finally {
      if (epoch !== this.lifecycleNonHistoryEpoch) {
        return;
      }

      this.lifecycleNonHistoryInFlight = false;
      if (this.lifecycleNonHistoryPending) {
        this.armLifecycleNonHistoryInvalidation(socket, identity, ownerStamp, epoch);
      }
    }
  }

  private clearLifecycleNonHistoryInvalidation(): void {
    this.lifecycleNonHistoryEpoch += 1;
    if (this.lifecycleNonHistoryTimer) {
      clearTimeout(this.lifecycleNonHistoryTimer);
      this.lifecycleNonHistoryTimer = null;
    }

    // Deliberately keep lastLifecycleNonHistoryAt / lastReconnectLifecycleNonHistoryAt
    // across socket teardowns on the same session so flapping sockets cannot
    // reset the 15 s reconnect cooldown on every reopen.
    this.lifecycleNonHistoryInFlight = false;
    this.lifecycleNonHistoryPending = false;
    this.lifecycleNonHistoryFromReconnect = false;
  }

  // -------------------------------------------------------------------------
  // SECTION 6.9: ACCOUNT NUMBERS (METRICS)
  // -------------------------------------------------------------------------

  // Reads balance, equity, margin and the other account numbers from a
  // message and writes them into the live account store. A full snapshot
  // replaces all numbers; a partial update changes only the numbers it has.
  // Gives back true when at least one number was found.
  private handleAccount(
    data: Record<string, unknown>,
    identity: ActiveBrokerSessionIdentity,
    isFullSnapshot = false,
  ): boolean {
    // Use the same tested normalizer as the legacy account socket. It handles
    // nested envelopes, numeric strings, snake/camel aliases, and skips blank
    // fields so a partial event cannot clear a valid metric with a fake zero.
    const extractedMetrics = extractLiveAccountMetrics(data);
    const readNestedTotalSwap = (
      source: unknown,
      seen = new WeakSet<object>(),
    ): number | undefined => {
      const rec = asRecord(source);
      if (!rec || seen.has(rec)) return undefined;
      seen.add(rec);
      const direct =
        numberFrom(rec.total_swap) ??
        numberFrom(rec.totalSwap);
      for (const key of ['data', 'account', 'snapshot', 'metrics', 'payload']) {
        const nested = readNestedTotalSwap(rec[key], seen);
        if (nested !== undefined) {
          return nested;
        }
      }
      return direct;
    };
    const totalSwap = extractedMetrics?.total_swap ?? readNestedTotalSwap(data);

    // The account number: from the message, or else from our own session.
    const login = extractedMetrics?.login ?? numberFrom(identity.accountLogin);

    // Put the numbers together, with the account number when we have one.
    const metrics = {
      ...(extractedMetrics ?? {}),
      ...(totalSwap !== undefined ? { total_swap: totalSwap } : {}),
      ...(login !== undefined ? { login } : {}),
    };

    // Nothing was found: the message was of no use.
    if (Object.keys(metrics).length === 0) return false;

    // A full snapshot of all numbers.
    if (isFullSnapshot) {
      // `metrics_update` carries every metric; one that is missing failed on
      // the server, so keep its last value and flag it stale.
      useLiveAccountState.getState().applyMetricsSnapshot(metrics);
    } else {
      // A partial update: change only the numbers that came in this message.
      useLiveAccountState.getState().updateMetrics(metrics);
    }

    // The numbers were stored.
    return true;
  }

  // -------------------------------------------------------------------------
  // SECTION 6.10: MARK RELATED CACHED LISTS AS OLD AFTER A TRADE EVENT
  // -------------------------------------------------------------------------

  // Copies the event, status, ticket and a few other fields from an outer
  // message object. They are added to a position row that lacks them.
  private getLifecycleHints(record: Record<string, unknown>, eventName: string): Record<string, unknown> {
    // The copied fields go here.
    const hints: Record<string, unknown> = {};

    // Look at each of these field names: the event, type, action, status and
    // state fields, the three kinds of ticket, the login and the correlation
    // id (an id that links a reply to its request).
    for (const key of [
      'event',
      'type',
      'action',
      'status',
      'state',
      'position_state',
      'positionStatus',
      'ticket',
      'position_ticket',
      'order_ticket',
      'login',
      'correlation_id',
    ]) {
      // Copy the field only when the message has it.
      if (record[key] !== undefined) {
        hints[key] = record[key];
      }
    }

    // The message had no event field: use the event name we already know.
    if (!hints.event && eventName) {
      hints.event = eventName;
    }

    // Give back the copied fields.
    return hints;
  }

  // Marks the account summary, order and history lists as old, but only for
  // events that change them (a trade opened, closed, filled, rejected, ...).
  private invalidateLifecycleQueries(
    eventName: string,
    identity: ActiveBrokerSessionIdentity,
  ): void {
    // Without an event name we cannot tell: do nothing.
    if (!eventName) {
      return;
    }

    // True when the event changes the account: a known account changing
    // event, a "position finished" event, or a name with one of these words:
    // partial closed, closed, filled, rejected, SL triggered, TP triggered.
    const shouldInvalidate =
      isAccountChangingPositionEvent(eventName) ||
      isTerminalPositionUpdate({ event: eventName }) ||
      eventName.includes('partial.closed') ||
      eventName.includes('closed') ||
      eventName.includes('filled') ||
      eventName.includes('rejected') ||
      eventName.includes('sl.triggered') ||
      eventName.includes('tp.triggered');

    // A simple update (for example only a new profit): nothing to reload.
    if (!shouldInvalidate) {
      return;
    }

    // Mark the lists as old. The history width depends on the event name.
    this.invalidateLifecycleQueryRoots(identity, historyInvalidationScopeFor(eventName));
  }

  // Marks the account summary and order lists as old at once, and plans a
  // grouped history reload. By default the reload covers all history lists.
  private invalidateLifecycleQueryRoots(
    identity: ActiveBrokerSessionIdentity,
    historyScope: HistoryInvalidationScope = 'all',
    historySource: 'trade' | 'reconnect' = 'trade',
  ): void {
    // Take a fresh snapshot of the active session.
    const capture = captureActiveBrokerSession();

    // Do nothing when there is no session, or the active session is not our
    // session, or our session is not current.
    if (
      !capture ||
      !sameIdentity(getActiveBrokerSessionIdentity(capture.session), identity) ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // Plan the grouped history reload with the chosen width.
    this.scheduleHistoryQueryInvalidation(identity, historyScope, historySource);

    // Coalesce and defer the account summary and three order list invalidations
    // until active market orders settle so rapid trade bursts are not starved
    // by background GET storms. Reconnect-only invalidations share the 15 s
    // same-session throttle while real trade events bypass immediately.
    this.scheduleLifecycleNonHistoryInvalidation(identity, historySource);
  }

  // -------------------------------------------------------------------------
  // SECTION 6.11: RECONNECT AFTER A FAILURE, AND CLOSE THE SOCKET
  // -------------------------------------------------------------------------

  // Plans the next open try after the socket closed or failed to open.
  // There is no limit on the number of tries, but the wait never grows
  // bigger than 15 seconds.
  private scheduleReconnect(identity: ActiveBrokerSessionIdentity): void {
    // Do nothing when: nobody wants the socket, the app is in the
    // background / lifecycle-suspended, a try is already waiting, or the session is not current.
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      AppState.currentState === 'background' ||
      isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
      this.reconnectTimer ||
      this.isCheckingNetworkForReconnect ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // Find the session that is current now.
    const currentIdentity = this.resolveIdentity();

    // There is no usable login, or it is another session: stop everything
    // and wait for the next login.
    if (!currentIdentity || !sameIdentity(currentIdentity, identity)) {
      this.pauseUntilNextLogin();
      return;
    }

    const networkQuality = loadNetworkQualitySafe();
    if (networkQuality?.isLinkDownNetwork?.()) {
      this.attachNetInfoReconnectListener(identity);
      return;
    }

    const netInfo = loadNetInfoSafe();
    if (netInfo?.fetch) {
      this.isCheckingNetworkForReconnect = true;
      void netInfo.fetch()
        .then((state) => {
          this.isCheckingNetworkForReconnect = false;
          if (
            !this.shouldReconnect ||
            this.isSuspended ||
            AppState.currentState === 'background' ||
            isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
            this.reconnectTimer ||
            !isActiveBrokerSessionCurrent(identity)
          ) {
            return;
          }

          loadNetworkQualitySafe()?.updateNetworkQualityFromNetInfo?.(state);
          const linkDown = state?.isConnected === false;
          if (linkDown) {
            this.attachNetInfoReconnectListener(identity);
            return;
          }

          this.armReconnectBackoffTimer(identity);
        })
        .catch(() => {
          this.isCheckingNetworkForReconnect = false;
          if (
            !this.shouldReconnect ||
            this.isSuspended ||
            AppState.currentState === 'background' ||
            isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
            this.reconnectTimer ||
            !isActiveBrokerSessionCurrent(identity)
          ) {
            return;
          }
          this.armReconnectBackoffTimer(identity);
        });
      return;
    }

    this.armReconnectBackoffTimer(identity);
  }

  private armReconnectBackoffTimer(identity: ActiveBrokerSessionIdentity): void {
    if (
      !this.shouldReconnect ||
      this.isSuspended ||
      AppState.currentState === 'background' ||
      isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
      this.reconnectTimer ||
      !isActiveBrokerSessionCurrent(identity)
    ) {
      return;
    }

    // Work out a random wait. Its upper limit starts at 1 second and doubles
    // after every failed try, up to 15 seconds.
    const delay = resolveFullJitterBackoffMs({
      attempt: this.reconnectAttempts,
      baseMs: RECONNECT_BASE_MS,
      capMs: RECONNECT_MAX_MS,
    });

    // Count this try.
    this.reconnectAttempts += 1;

    // Start the waiting timer.
    this.reconnectTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.reconnectTimer = null;

      // Open again, unless the app went to the background / lifecycle-suspended
      // or the session changed meanwhile.
      if (
        !this.isSuspended &&
        !isBrokerRealtimeLifecycleSuspended(this.isSuspended) &&
        isActiveBrokerSessionCurrent(identity)
      ) {
        void this.open(identity);
      }
    }, delay);
  }

  private attachNetInfoReconnectListener(identity: ActiveBrokerSessionIdentity): void {
    const nextIdentityKey = this.getIdentityKey(identity);
    if (this.netInfoUnsubscribe) {
      if (this.netInfoIdentityKey === nextIdentityKey) {
        return;
      }
      this.clearNetInfoListener();
    }

    const netInfo = loadNetInfoSafe();
    if (!netInfo?.addEventListener) {
      return;
    }

    this.netInfoIdentityKey = nextIdentityKey;
    this.netInfoUnsubscribe = netInfo.addEventListener((nextState) => {
      loadNetworkQualitySafe()?.updateNetworkQualityFromNetInfo?.(nextState);
      if (
        isBrokerRealtimeLifecycleSuspended(this.isSuspended) ||
        AppState.currentState !== 'active' ||
        !this.shouldReconnect ||
        nextState?.isConnected !== true ||
        !isActiveBrokerSessionCurrent(identity)
      ) {
        return;
      }

      this.clearNetInfoListener();
      this.clearReconnectTimer();
      void this.open(identity);
    });
  }

  private clearNetInfoListener(): void {
    this.isCheckingNetworkForReconnect = false;
    this.netInfoIdentityKey = null;
    if (this.netInfoUnsubscribe) {
      try {
        this.netInfoUnsubscribe();
      } catch {
        // Ignore cleanup errors.
      }
      this.netInfoUnsubscribe = null;
    }
  }

  // Cancels the waiting reconnect try, if there is one.
  private clearReconnectTimer(): void {
    // A try is waiting: stop its timer and forget it.
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // Closes the socket quietly, without starting a reconnect.
  private teardownSocket(): void {
    // Keep a local copy of the socket so we can still close it below.
    const socket = this.ws;

    // Cancel waiting history reloads. They belonged to this socket.
    this.clearHistoryQueryInvalidation();

    // Forget the socket and whom it belonged to.
    this.ws = null;
    this.activeIdentity = null;
    this.activeOwnerStamp = null;

    // Reset the health counters.
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;
    this.needsSubscribeOnResume = false;

    // Stop the ping and the health timer.
    this.stopHeartbeat();
    this.clearStableConnectionTimer();

    // There was no socket: nothing to close.
    if (!socket) {
      return;
    }

    // Remove all event handlers. This way the close below does not call our
    // own close handler, which would otherwise plan a reconnect.
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;

    // Now really close the connection.
    try {
      socket.close();
    } catch {
      // Ignore close errors on already-closing sockets.
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 6.12: HEARTBEAT AND THE "IS THE LINE HEALTHY" CHECK
  // -------------------------------------------------------------------------

  // Starts the ping while the socket is open (20 s normal, 25 s low bandwidth)
  // so the next ping interval never races the 15 s pong timeout.
  private startHeartbeat(identity: ActiveBrokerSessionIdentity): void {
    // Stop an older heartbeat first, so there is never more than one.
    this.stopHeartbeat();

    const pingIntervalMs = loadNetworkQualitySafe()?.isLowBandwidthNetwork?.()
      ? HEARTBEAT_PING_INTERVAL_LOW_BANDWIDTH_MS
      : HEARTBEAT_PING_INTERVAL_MS;

    // Run the code below again and again on the adaptive heartbeat cadence.
    this.heartbeatInterval = setInterval(() => {
      // On transient iOS `inactive` (Face ID, notification banner, incoming call, Control Center),
      // skip this single ping tick without killing `this.heartbeatInterval`.
      const isHardSuspended =
        this.isSuspended ||
        AppState.currentState === 'background' ||
        Boolean(loadApiLatencySafe()?.isTimedFetchOtaReloadQuiesced?.());
      if (!isHardSuspended && isBrokerRealtimeLifecycleSuspended(false)) {
        return;
      }

      // Never write heartbeat pings onto a loopback/remote socket while background-suspended
      // or OTA-quiesced (protects iOS against reclaimed-socket SIGPIPE if lifecycle lags).
      if (isBrokerRealtimeLifecycleSuspended(this.isSuspended)) {
        this.stopHeartbeat();
        return;
      }

      // The session is not current any more: close the socket quietly.
      if (!isActiveBrokerSessionCurrent(identity)) {
        this.teardownSocket();
        return;
      }

      // There is no owner stamp, or it is old (the token was renewed):
      // close the socket quietly. The identity is still the active
      // session, so schedule a reconnect instead of leaving the
      // connection permanently dead when no other event revives it.
      if (
        !this.activeOwnerStamp ||
        !isActiveBrokerSessionOwnerStampCurrent(this.activeOwnerStamp)
      ) {
        this.teardownSocket();
        if (
          this.shouldReconnect &&
          !this.isSuspended &&
          !this.isOpening &&
          !this.ws
        ) {
          this.scheduleReconnect(identity);
        }
        return;
      }

      // All is fine: send a ping. The server answers with a pong.
      this.send({ action: 'ping' });
    }, pingIntervalMs);
  }

  // Stops the regular ping, if it is running.
  private stopHeartbeat(): void {
    // The ping timer exists: stop it and forget it.
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.clearPongTimeout();
    this.lastPingSentAt = 0;
    this.lastPingStartedAt = 0;
  }

  private clearPongTimeout(): void {
    if (this.pongTimeout) {
      clearTimeout(this.pongTimeout);
      this.pongTimeout = null;
    }
  }

  // Starts a timer that checks, 10 seconds after the open, if the line is
  // healthy. This covers a quiet line where no new message arrives at the
  // 10 second mark to trigger the same check in the message handler.
  private startStableConnectionTimer(
    socket: WebSocket,
    identity: ActiveBrokerSessionIdentity,
  ): void {
    // Stop an older health timer first.
    this.clearStableConnectionTimer();

    // Start the new one.
    this.stableConnectionTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.stableConnectionTimer = null;

      // The line is healthy when all of these are true: it is still the
      // current socket, it is open, the app is on screen, the session and the
      // owner stamp are still current, and the line was up long enough and
      // brought at least one valid message.
      if (
        this.ws === socket &&
        socket.readyState === WebSocket.OPEN &&
        !this.isSuspended &&
        isActiveBrokerSessionCurrent(identity) &&
        Boolean(
          this.activeOwnerStamp &&
          isActiveBrokerSessionOwnerStampCurrent(this.activeOwnerStamp)
        ) &&
        hasStableConnectionSucceeded({
          connectedAt: this.connectedAt,
          now: Date.now(),
          acceptedPayloadCount: this.acceptedPayloadCount,
          stableAfterMs: STABLE_CONNECTION_MS,
        })
      ) {
        // Healthy: forget the earlier failed tries.
        this.markConnectionHealthy();
      }
    }, STABLE_CONNECTION_MS);
  }

  // Stops the health timer, if it is waiting.
  private clearStableConnectionTimer(): void {
    // The timer exists: stop it and forget it.
    if (this.stableConnectionTimer) {
      clearTimeout(this.stableConnectionTimer);
      this.stableConnectionTimer = null;
    }
  }

  // The line proved to be healthy. Apart from a full stop (logout or no
  // login), this is the ONLY place where the retry counter goes back to zero.
  private markConnectionHealthy(): void {
    // Forget the earlier failed tries, so the next wait starts small again.
    this.reconnectAttempts = 0;

    // Stop counting: the check is done for this socket.
    this.connectedAt = 0;
    this.acceptedPayloadCount = 0;

    // The health timer is not needed any more.
    this.clearStableConnectionTimer();
  }

  // -------------------------------------------------------------------------
  // SECTION 6.13: SMALL HELPERS OF THE CLASS
  // -------------------------------------------------------------------------

  // Sends one message to the server, but only when the socket is open and foregrounded.
  private send(message: Record<string, unknown>): void {
    if (isBrokerRealtimeLifecycleSuspended(this.isSuspended)) {
      return;
    }
    // The socket is open: turn the message object into JSON text and send it.
    if (this.ws?.readyState === WebSocket.OPEN) {
      if (message.action === 'ping') {
        const socket = this.ws;
        const pingTime = Date.now();
        const startedAt = monotonicNow();
        this.lastPingSentAt = pingTime;
        this.lastPingStartedAt = startedAt;
        this.clearPongTimeout();
        try {
          socket.send(JSON.stringify({
            action: 'ping',
            type: 'ping',
            request_id: pingTime,
            timestamp: pingTime,
          }));
        } catch {
          this.lastPingSentAt = 0;
          this.lastPingStartedAt = 0;
          return;
        }
        const pongTimeoutMs = loadNetworkQualitySafe()?.isLowBandwidthNetwork?.()
          ? Math.max(WS_PONG_TIMEOUT_MS, HEARTBEAT_PONG_TIMEOUT_LOW_BANDWIDTH_MS)
          : WS_PONG_TIMEOUT_MS;
        this.pongTimeout = setTimeout(() => {
          this.pongTimeout = null;
          if (
            this.ws !== socket ||
            this.lastDataTime > pingTime ||
            isBrokerRealtimeLifecycleSuspended(this.isSuspended)
          ) {
            return;
          }
          if (monotonicNow() - startedAt < pongTimeoutMs - 50) return;
          try {
            socket.close(4000, 'WebSocket heartbeat timeout');
          } catch {
            // Socket already closing.
          }
        }, pongTimeoutMs);
        return;
      }

      try {
        this.ws.send(JSON.stringify(message));
      } catch {
        // Ignore send errors on closing/broken sockets; onclose drives recovery.
      }
    }
  }

  // Gives back the identity of the active session, or null when there is no
  // session that can use this socket.
  private resolveIdentity(): ActiveBrokerSessionIdentity | null {
    // Take a snapshot of the active session (may be missing).
    const capture = captureActiveBrokerSession();

    // No session, no checked trading socket address, or no login token: the
    // socket cannot be used, so give back null.
    if (!capture?.session.tradeWsBase || !capture.credentials.accessToken) return null;

    // Give back the broker, account and session epoch of this session.
    return getActiveBrokerSessionIdentity(capture.session);
  }

  // Full stop until the user logs in again. Used when there is no usable
  // login, or the server rejected the login.
  private pauseUntilNextLogin(): void {
    // Nobody wants the socket now. Only a new connect call can change this.
    this.shouldReconnect = false;

    // Start the retry counter from zero for the next login.
    this.reconnectAttempts = 0;
    this.pendingCredentialCycle = false;
    this.needsSubscribeOnResume = false;

    // Forget the channels and the session.
    this.activeChannels = [];
    this.activeIdentity = null;

    // Cancel a waiting reconnect try and any offline network listener.
    this.clearReconnectTimer();
    this.clearNetInfoListener();

    // Cancel a planned positions reload and forget whom it belonged to.
    this.clearPositionsReconcileTimer(true);

    // Stop the health timer.
    this.clearStableConnectionTimer();

    // Stop and unbind the parallel binary TCP trade-event stream.
    this.binaryTradeEvents.stop(true);

    // Close the socket quietly.
    this.teardownSocket();
  }
}

// ----------------------------------------------------------------------------
// SECTION 7: THE SHARED OBJECT
// ----------------------------------------------------------------------------

// The one object that the rest of the app imports and uses.
export const brokerRealtimeService = BrokerRealtimeService.getInstance();
