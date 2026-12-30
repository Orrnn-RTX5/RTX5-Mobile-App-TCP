/**
 * ============================================================================
 * FILE: QuotesWebSocketService.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the live price socket of the app. A WebSocket is a connection to
 *   the server that stays open, so the server can push every new price to
 *   the phone at once. For each trading symbol (for example EURUSD) the
 *   server sends "ticks": small messages with the newest bid and ask price.
 *   This file opens that socket, tells the server which symbols and which
 *   chart candles the app wants, receives the ticks, checks them, and hands
 *   them to the screens.
 *
 * WHY WE NEED IT
 *   Prices on the Quotes list, the chart and the trade screen must move in
 *   real time. Asking the server again and again with normal web requests
 *   would be slow and heavy. One open socket that carries only the symbols
 *   the screens need is fast and cheap. This class also keeps the socket
 *   healthy: it reconnects after a drop, closes in the background, and makes
 *   sure a price from an old login is never used for a new login.
 *
 * WHO USES THIS FILE
 *   The entry file of this folder (index.ts) creates the ONE shared object of
 *   this class and exports it as the quote socket service. Through it:
 *   - src/query/websocket.ts : hooks that connect, subscribe and unsubscribe.
 *   - src/features/quotes/useLiveQuotes.ts and QuotesScreen.tsx : the live
 *     rows of the Quotes list and the fixed list of symbols on that screen.
 *   - src/features/chart/ChartScreen.native.tsx : the live chart price.
 *   - src/domain/candles/hooks/useLiveCandles.ts : live chart candles.
 *   - TradeScreen.tsx and src/market/BrokerFeedHealthBanner.tsx : ask for a
 *     connection.
 *   - SidebarDrawer.tsx and SettingsScreen.tsx : ask the service to wait with
 *     a reconnect while an animation runs, so the screen stays smooth.
 *   - src/services/bootstrapApp.ts : sets the first symbol list after login.
 *   - src/services/brokerSessionCoordinator.ts : full stop on logout or on a
 *     broker or account switch.
 *   Helper files in this folder do part of the work: tickProcessor.ts reads
 *   each message, flushPipeline.ts writes prices into the store once per
 *   screen frame, candleSubscriptions.ts builds the candle messages, and
 *   quoteSocketFailurePolicy.ts decides what a silent socket means.
 *
 * HOW IT WORKS (step by step)
 *   1. Demand: screens tell the service which symbols (and candles) they
 *      need. Every request is counted. A symbol stays wanted while at least
 *      one screen still counts it.
 *   2. When there is demand, the service asks the broker API for the exact
 *      address of the price feed of the logged-in broker. No login token is
 *      added to this address; the feed does not need one.
 *   3. The socket is opened. When it is open, the service sends one subscribe
 *      message with all wanted symbols, and the wanted candle streams.
 *   4. Every message is turned from JSON text into an object. Server replies
 *      (subscribe answers, errors) are noted. Each price tick is checked (right
 *      session? newer than the last tick?) and then handed to:
 *        a) the listeners of that symbol at once (the fast path), and
 *        b) a queue that is written into the shared store once per frame.
 *   5. When demand changes, only the difference is sent: new symbols are
 *      subscribed, symbols that nobody needs any more are unsubscribed.
 *   6. A watchdog timer looks for silence. After 8 seconds without any
 *      message the prices are marked stale (grey), but the socket stays open.
 *      After 60 seconds, and only while the market is open, the socket is
 *      rebuilt.
 *   7. When the socket closes, the service waits a random, growing time and
 *      connects again. If the phone is offline it waits for the network.
 *      When all tries are used up it rests for 10 seconds and starts again.
 *   8. In the background the socket is closed, but the demand is kept. When
 *      the app comes back to the screen it reconnects at once.
 *   9. When the login credentials are refreshed, the old prices are marked as
 *      not usable for trading and a fresh socket is opened.
 *  10. When demand drops to zero, the socket is closed only after a short
 *      grace time, because a chart symbol switch drops demand for a moment.
 *  11. On logout everything is closed and all demand is forgotten.
 *
 * WORDS YOU WILL SEE
 *   - tick       : one price update for one symbol.
 *   - bid / ask  : the price to sell at / the price to buy at.
 *   - symbol     : the name of a market, for example EURUSD or XAUUSD.
 *   - transport symbol : the exact spelling of a symbol that is sent to the
 *                  server (for example with the broker suffix kept).
 *   - candle     : one bar of the chart (open, high, low, close) for one time
 *                  frame such as 1 minute. "tf" means time frame.
 *   - demand     : what the screens want right now (symbols and candles).
 *   - consumer count : how many screens (or hooks) want one symbol.
 *   - sticky symbols : a fixed list of symbols set by the Quotes screen. They
 *                  stay wanted even when no row listens to them.
 *   - subscribe / unsubscribe : tell the server to start / stop sending.
 *   - ack        : a reply of the server that says "done".
 *   - listener   : a function that is called with each new tick.
 *   - flush      : write all waiting price updates into the store at once.
 *   - store      : the shared app state (Zustand) that the screens read.
 *   - session    : one login of one account at one broker.
 *   - identity   : broker id + account login + session epoch together.
 *   - owner stamp : the identity plus the version of the login credentials.
 *                  It changes also when only the token is refreshed, so an
 *                  old callback can see that it is too old.
 *   - epoch / generation : a counter that goes up on every change, so a late
 *                  answer that belongs to older work can be ignored.
 *   - stale      : a price that is too old to trust. It is shown grey.
 *   - watchdog   : a repeating timer that checks that the socket is alive.
 *   - backoff    : the waiting time before a reconnect. It grows each time.
 *   - jitter     : a random part of that waiting time.
 *   - cooldown   : a longer rest after all reconnect tries are used up.
 *   - teardown   : close a socket and remove its event handlers.
 *   - payload / frame : the content of one message.
 *   - telemetry  : events and counters recorded to study problems later.
 *   - ms         : milliseconds (1000 ms = 1 second).
 */

/**
 * High-frequency WebSocket service delivering minimal-latency Bid/Ask quote ticks.
 * Syncs directly into a Zustand store, aggregating batches via requestAnimationFrame for performance.
 *
 * Originally a single 800-line file; split for the 500-line ceiling. Tick
 * normalization lives in `tickProcessor.ts`, the rAF/setTimeout flush
 * pipeline in `flushPipeline.ts`. The class below owns connection state,
 * subscription bookkeeping, reconnect strategy, and listener fan-out.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// AppState tells us if the app is on screen ("active") or in the background.
// Platform tells us the system the app runs on (ios, android or web).
import { AppState, Platform } from 'react-native';

// Opens the price feed socket with the right handshake headers for the phone.
import { createFeedWebSocket } from '../feedWebSocket';

// Tells us if the phone has a network connection (wifi or mobile data).
import NetInfo from '@react-native-community/netinfo';

// The broker API. It gives the exact price feed address of the active broker.
import { brokerApi } from '../../brokerApi';

// Tools to read the active broker session, to take a stamp of it, to check
// later if that stamp is still the current one, and to hear about changes.
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionIdentity,
  type ActiveBrokerSessionOwnerStamp,
} from '../../../state/activeBrokerSession';

// Developer tool: records a long pause between two price messages.
import { recordUiFeedGap } from '../../../dev/uiInteractionDiagnostics';

// Helpers for the symbol demand: change a count, build the list of wanted
// symbols, and turn screen symbols into the exact spelling for the server.
import {
  applyQuoteSubscriptionDeltaInPlace,
  expandQuoteTransportSymbols,
  normalizeQuoteTransportSymbol,
  resolveQuoteTransportSymbols,
} from '../quoteSubscriptionState';

import { liveCandleStream } from '../../../domain/candles/stream/liveCandleStream';

// Clean up a symbol name so different spellings of one symbol match.
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../../../domain/symbols';

// Types only: a cleaned price update, and the tick event given to listeners.
import type { NormalizedQuoteFeedUpdate, QuoteTickEvent } from '../quoteTickNormalizer';
import { normalizeQuoteTickTimestampToMs } from '../quoteTimestamp';
import { notifyHealthyDuplicateQuoteLiveness } from '../../../market/quoteLivenessRuntime';

// The flush pipeline: plans, cancels and runs the "write waiting prices into
// the store" step. The run step is renamed here because this class has a
// public method with the same name.
import {
  cancelFlush,
  flushUpdates as flushUpdatesImpl,
  scheduleFlush,
  type FlushPipelineState,
  type StagedCandleQuoteTick,
} from './flushPipeline';

// The tick processor: reads one message and sends each tick to the right place.
// The bridge type lists the methods it may call on this class.
import {
  processIncomingPayload,
  type TickProcessorBridge,
} from './tickProcessor';

// The silence rules: how long silence must last before a reconnect, what to
// do after some silence, and whether the market is open for our symbols.
import {
  QUOTE_WS_SILENT_RECONNECT_MS,
  QUOTE_WS_SILENT_STALE_MS,
  decideQuoteSocketSilenceAction,
  isMarketOpenForSymbols,
} from './quoteSocketFailurePolicy';

// Candle helpers: build the start and stop messages for candle streams, and
// create the record of one wanted candle stream.
import {
  buildFeedCandleSubscriptionMessages,
  createCandleFeedSubscription,
  type CandleFeedSubscription,
} from './candleSubscriptions';

// Asks the server (normal web request) which markets are open or closed.
import { fetchAllMarketStatuses } from '../../marketStatus';

// Types of the two kinds of listener functions (all ticks / one symbol).
import type { GlobalTickListener, SymbolTickListener } from './types';

// Checks that a tick belongs to our session and is newer than the last one.
// The cursor type remembers the last accepted tick of one symbol.
import {
  evaluateQuoteStreamTick,
  type QuoteOrderCursor,
} from '../../../market/quoteStreamIntegrity';

// Report feed events to the feed health state (it drives the health banner):
// connecting, credentials refreshed, a tick arrived, silence, socket closed.
import {
  reportFeedConnecting,
  reportFeedCredentialsRefreshed,
  reportFeedLocalTick,
  reportFeedSilence,
  reportFeedSocketClosed,
} from '../../../market/feedHealthRuntime';

// Hides secrets (tokens, passwords) before something is written to the log.
import {
  redactDiagnosticValue,
} from '../../../utils/securityRedaction';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../../../utils/apiLatency';

// The feed status check (for diagnostics only): stop a running check, or
// start one for the current session.
import {
  cancelActiveFeedHealthProbe,
  probeActiveFeedHealth,
} from '../../../market/feedHealthProbe';

// Says if a message names our broker, account and session (or none at all).
import { payloadMatchesSocketIdentity } from '../socketPayloadIdentity';

// After a reconnect, asks the Quotes code to reload a fresh price snapshot,
// so prices missed while the socket was down are filled in.
import { requestQuoteSnapshotReconcile } from '../../../market/quoteSnapshotReconcileRuntime';

// Telemetry: record a market data event, and set the "live socket" flag.
import {
  recordMarketDataEvent,
  setLiveQuoteSocketConnected,
} from '../../../market/marketDataTelemetry';
import {
  MARKET_QUOTE_STALE_AFTER_MS,
  isQuoteStatusExecutable,
} from '../../../market/quotePolicy';
import {
  FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS,
  FEED_LOCAL_TICK_STALE_AFTER_MS,
} from '../../../market/feedHealthState';

// Works out the next reconnect try and its random waiting time.
import { resolveNextReconnectAttempt } from '../reconnectBackoff';

// Keeps the old prices on screen but marks them as not usable for trading.
import { markQuoteMarketDataUnavailable } from '../../../state/tradingState';

// Hides the private parts of a socket address before it is logged.
import { redactMarketSocketUrl } from './quoteSocketDiagnostics';
import {
  isLinkDownNetwork,
  isLowBandwidthNetwork,
  reportNetworkSuccess,
  updateNetworkQualityFromNetInfo,
} from '../../../utils/networkQuality';
import {
  isLoopbackBridgeUrl,
  waitForLoopbackBridgeReady,
} from '../../../utils/loopbackBridgeReady';

// ----------------------------------------------------------------------------
// SECTION 2: DEBUG LOG SWITCHES
// Logs are off by default. A developer turns them on with an environment
// setting, so normal builds do not fill the console with messages.
// ----------------------------------------------------------------------------

// True only when the candle feed debug setting is turned on.
// The first check avoids a crash where no environment object exists.
const shouldLogCandleDiagnostics = (): boolean =>
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CANDLE_FEED === 'true';

// True only when the quote socket debug setting is turned on. It controls the
// connect, close and reconnect messages of this file.
/** Verbose Quotes WS lifecycle logs are off unless explicitly enabled (avoids LogBox spam). */
const shouldLogQuotesWsLifecycle = (): boolean =>
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_QUOTES_WS === 'true';

// ----------------------------------------------------------------------------
// SECTION 3: TIMING AND LIMIT SETTINGS
// All times are in milliseconds (1000 ms = 1 second).
// ----------------------------------------------------------------------------

// After this many reconnect tries in a row the service takes a longer rest.
const QUOTE_WS_MAX_RECONNECT_ATTEMPTS = 20;

// The waiting window before the first reconnect try (0.75 seconds).
const QUOTE_WS_RECONNECT_BASE_DELAY_MS = 750;

// The waiting window never grows bigger than this (5 seconds).
const QUOTE_WS_RECONNECT_MAX_DELAY_MS = 5_000;

// The rest time after all reconnect tries are used up (10 seconds).
const QUOTE_WS_RECONNECT_COOLDOWN_MS = 10_000;

// How often the watchdog timer checks the socket for silence (3 seconds).
// Watchdog (contract v3): 8 s silence => prices stale, socket kept open;
// 60 s silence while /market/status shows the market open => reconnect.
// On iOS, half-open TCP/WebSocket connections frequently stay in readyState=OPEN
// without emitting onclose/onerror across transient overlays or network handoffs,
// so verify market-open and reconnect after 15 s of silence on iOS.
// Dead sockets are detected through onclose/onerror. No app-level ping is
// sent: /ws/feed answers {"type":"ping"} with an unsupported_request error and
// the server's own protocol pings are answered by React Native.
const readPositiveEnvInt = (name: string, fallback: number): number => {
  try {
    const raw = typeof process !== 'undefined' ? process.env?.[name] : undefined;
    if (typeof raw === 'string' && raw.trim()) {
      const parsed = Number(raw.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.floor(parsed);
      }
    }
  } catch {
    // Ignore env access failures in restricted runtimes.
  }
  return fallback;
};

const QUOTE_WS_WATCHDOG_INTERVAL_MS = 3_000;
const IOS_QUOTE_WS_SILENT_RECONNECT_MS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_IOS_SILENT_RECONNECT_MS',
  MARKET_QUOTE_STALE_AFTER_MS,
);
const ANDROID_QUOTE_WS_SILENT_RECONNECT_MS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_ANDROID_SILENT_RECONNECT_MS',
  MARKET_QUOTE_STALE_AFTER_MS,
);
const QUOTE_WS_LOW_BANDWIDTH_SILENT_MULTIPLIER =
  FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS / FEED_LOCAL_TICK_STALE_AFTER_MS;
const QUOTE_WS_PENDING_SUBSCRIBE_RESEND_MS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_SUBSCRIBE_RESEND_MS',
  QUOTE_WS_SILENT_STALE_MS,
);
const QUOTE_WS_CURSOR_HEAL_MIN_REJECTS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_CURSOR_HEAL_MIN_REJECTS',
  3,
);
const QUOTE_WS_CURSOR_HEAL_FORCE_REJECTS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_CURSOR_HEAL_FORCE_REJECTS',
  5,
);
const QUOTE_WS_CURSOR_HEAL_WINDOW_MS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_CURSOR_HEAL_WINDOW_MS',
  QUOTE_WS_WATCHDOG_INTERVAL_MS,
);
const QUOTE_WS_MAX_CONSECUTIVE_PARSE_ERRORS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_MAX_PARSE_ERRORS',
  3,
);

// How long a reconnect waits by default while the user is busy with a screen
// animation (2.5 seconds). A new socket costs work on the main thread.
const QUOTE_WS_INTERACTION_RECONNECT_DEFER_MS = 2_500;

// After an error before the socket opened, how long we wait for the close
// event before we handle the failure ourselves (1.5 seconds).
const QUOTE_WS_PREOPEN_ERROR_CLOSE_WAIT_MS = 1_500;

// How long demand must stay at zero before the idle socket is closed.
// Demand drops to zero for a moment on every chart symbol switch: React runs
// all effect cleanups (old symbol) before the new effects subscribe. Closing
// right then forced a new socket + handshake per switch, so an idle socket is
// only torn down once demand has stayed at zero for this long.
const QUOTE_WS_IDLE_TEARDOWN_GRACE_MS = 1_500;

// Window after a fresh acceptable tick during which one closed/illiquid symbol's
// stale/non-executable frame will not poison session-wide feed health.
// Aligned with the shared local-tick stale policy (`8s` normal, `16s` low-bandwidth)
// so a normal 4-7s market lull followed by one closed watchlist symbol cannot flip
// every live symbol on Quotes to `STALE`.
const QUOTE_WS_STALE_TICK_HEALTH_SUPPRESS_MS = FEED_LOCAL_TICK_STALE_AFTER_MS;

const getStaleTickHealthSuppressMs = (): number =>
  isLowBandwidthNetwork()
    ? FEED_LOCAL_TICK_STALE_AFTER_LOW_BANDWIDTH_MS
    : QUOTE_WS_STALE_TICK_HEALTH_SUPPRESS_MS;

// ----------------------------------------------------------------------------
// SECTION 4: TYPES AND SMALL HELPERS
// Pure helpers: they only read their input and give back an answer.
// ----------------------------------------------------------------------------

// Why the broker price socket could not be used, for the log message:
// no login, no feed address, no broker domain, or no problem (null).
type BrokerMarketBlockReason = 'logged_out' | 'feed_url' | 'broker_domain' | null;

// Gives the names under which listeners of one symbol are stored. A symbol
// can have two spellings (with and without a broker suffix), so a listener
// is stored under both and a tick finds it by either name.
const resolveQuoteListenerKeys = (symbol: string): string[] => {
  // The cleaned spelling that keeps the broker suffix.
  const rawKey = normalizeQuoteSymbolKey(symbol);

  // The plain base spelling of the symbol.
  const baseKey = normalizeSymbol(symbol);

  // Drop empty names and duplicates, then give back a plain list.
  return Array.from(new Set([rawKey, baseKey].filter(Boolean)));
};

// Gives the value back as a plain object, or null when it is not an object
// (null, a list, a number, text). This makes later field reads safe.
const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

// Turns a field that may hold one symbol or a list of symbols into a clean
// list of non-empty symbol names.
const extractSymbolList = (value: unknown): string[] => {
  // A list: make every entry text, cut spaces, and drop empty entries.
  if (Array.isArray(value)) {
    return value
      .map((entry) => String(entry ?? '').trim())
      .filter(Boolean);
  }

  // A single value: make it text and cut spaces.
  const symbol = String(value ?? '').trim();

  // A list with that one name, or an empty list when the name is empty.
  return symbol ? [symbol] : [];
};

// Builds the channel name of one symbol for the older channel protocol,
// for example the word ticks, a dot, and then EURUSD.
const createTickChannel = (symbol: string): string => `ticks.${symbol}`;

// The opposite of the helper above: takes a channel name and gives back the
// symbol part, or empty text when it is not a tick channel.
const extractSymbolFromTickChannel = (channel: string): string => {
  // Cut spaces at both ends.
  const trimmed = channel.trim();

  // A tick channel (any letter case): return the text after the prefix.
  // Anything else: return empty text.
  return trimmed.toLowerCase().startsWith('ticks.')
    ? trimmed.slice('ticks.'.length).trim()
    : '';
};

// Reads a server reply that confirms that candle streams were started or
// stopped. Gives back its kind, its symbols and its time frame, or null when
// the message is not such a reply.
/** `{"type":"subscribed_candles","symbols":["EURUSD"],"tf":"1m"}` */
const extractCandleSubscriptionAck = (
  payload: unknown,
): { type: 'subscribed_candles' | 'unsubscribed_candles'; symbols: string[]; tf: string } | null => {
  // Make sure we have a plain object (or null).
  const record = asRecord(payload);

  // Read the message kind as clean lower-case text.
  const type = String(record?.type ?? '').trim().toLowerCase();

  // Not an object, or not one of the two candle reply kinds: not ours.
  if (!record || (type !== 'subscribed_candles' && type !== 'unsubscribed_candles')) {
    return null;
  }

  // Build the answer. The server may send the symbols as a list field or as
  // one single symbol field, so both are read and joined.
  return {
    type,
    symbols: extractSymbolList(record.symbols).concat(extractSymbolList(record.symbol)),
    tf: String(record.tf ?? '').trim(),
  };
};

// Reads an error message of the feed. Such an error only says that one
// request was not understood; the server keeps the socket open. Gives back
// the error code and the name of the failed request, or null.
/** `{"type":"error","code":"unsupported_request",...}` leaves the socket open. */
const extractFeedError = (payload: unknown): { code: string; request: string } | null => {
  // Make sure we have a plain object (or null).
  const record = asRecord(payload);

  // Not an object, or its kind is not an error: not an error message.
  if (!record || String(record.type ?? '').trim().toLowerCase() !== 'error') {
    return null;
  }

  // Give back the error code and the request it was about, as clean text.
  return {
    code: String(record.code ?? '').trim(),
    request: String(record.request ?? '').trim(),
  };
};

// Reads a server reply that confirms that price symbols were subscribed or
// unsubscribed. Gives back the kind and the symbols, or null.
const extractSubscriptionAck = (
  payload: unknown,
): { type: 'subscribed' | 'unsubscribed'; symbols: string[] } | null => {
  // Make sure we have a plain object.
  const record = asRecord(payload);

  // Not an object: not a reply.
  if (!record) {
    return null;
  }

  // Different server versions put the reply kind in different fields, so the
  // first field that exists is used, as clean lower-case text.
  const type = String(record.type ?? record.event ?? record.status ?? '').trim().toLowerCase();

  // Only the two subscribe reply kinds are handled here.
  if (type !== 'subscribed' && type !== 'unsubscribed') {
    return null;
  }

  // Symbols can come as a list field or as one single symbol field.
  const symbols = extractSymbolList(record.symbols).concat(extractSymbolList(record.symbol));

  // The older channel protocol names channels instead of symbols.
  const channels = extractSymbolList(record.channels).concat(extractSymbolList(record.channel));

  // Take the symbol out of each tick channel name and drop the empty results.
  const channelSymbols = channels.map(extractSymbolFromTickChannel).filter(Boolean);

  // Join both lists into one.
  symbols.push(...channelSymbols);

  // A reply without any symbol tells us nothing, so treat it as null.
  return symbols.length > 0 ? { type, symbols } : null;
};

// ----------------------------------------------------------------------------
// SECTION 5: THE SERVICE CLASS
// One object of this class runs the whole price socket of the app.
// ----------------------------------------------------------------------------

// The class also fulfils the two contracts that the helper files need: the
// tick processor may call some of its methods (the bridge), and the flush
// pipeline may read and change some of its fields (the flush state).
export class QuotesWebSocketService implements TickProcessorBridge, FlushPipelineState {
  // -------------------------------------------------------------------------
  // SECTION 5.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // ---- Connection state ----------------------------------------------------
  // The one shared object of this class (see the getter in section 5.3).
  private static instance: QuotesWebSocketService;

  // The socket, or null when there is none.
  private ws: WebSocket | null = null;

  // The address of the current socket. It starts empty and is filled only
  // with the address that the broker API gives for the logged-in session.
  private url = '';

  // How many reconnect tries were made since the last healthy connection.
  private reconnectAttempts = 0;

  // After this many tries in a row the service rests for the cooldown time.
  private maxReconnectAttempts = QUOTE_WS_MAX_RECONNECT_ATTEMPTS;

  // The waiting window of the first reconnect try.
  private reconnectDelay = QUOTE_WS_RECONNECT_BASE_DELAY_MS;

  // The rest time after all tries are used up.
  private reconnectCooldownMs = QUOTE_WS_RECONNECT_COOLDOWN_MS;

  // True while the socket is open and ready.
  private isConnected = false;

  // True while somebody wants the connection. False after logout or when no
  // screen needs prices any more.
  private shouldReconnect = false;

  // True while we wait for the broker API to give us the socket address.
  // It stops two address lookups from running at the same time.
  private isResolvingSocketUrl = false;

  // A counter that goes up for every address lookup and every reset. When a
  // late answer arrives with an older number, it is ignored.
  private socketResolutionGeneration = 0;

  // Why the last address lookup failed. Used only to choose a log message.
  private pendingBrokerMarketBlockReason: BrokerMarketBlockReason = null;

  // ---- Symbol and candle demand --------------------------------------------
  // The symbols the app wants right now (the fixed list plus counted ones).
  private activeSymbols: Set<string> = new Set();

  // The symbols we have asked the server to send on this socket.
  private sentSymbols: Set<string> = new Set();

  // Symbols with a subscribe request sent but no confirmation yet.
  private pendingSubscribeSymbols: Set<string> = new Set();

  // Timestamp (ms) when each unacknowledged symbol's last subscribe frame was sent.
  private pendingSubscribeSentAt: Map<string, number> = new Map();

  // Consecutive ordering rejections per symbol so a single bad/future timestamp
  // cursor or multi-LP failover clock step self-heals instead of permanently
  // freezing that symbol.
  private orderingRejectionsBySymbol: Map<
    string,
    {
      count: number;
      firstRejectedAt: number;
      lastRejectedTimestampMs: number;
      lastRejectedSequence?: number;
    }
  > = new Map();

  // Microtask coalescer for synchronous multi-symbol subscribe/unsubscribe loops
  // on an already-open socket so N calls emit 1 batched wire diff instead of N frames.
  private pendingSubscriptionSync = false;
  private subscriptionSyncGeneration = 0;

  // Consecutive JSON parse errors on the current socket (reconnects after threshold).
  private consecutiveParseErrors = 0;

  // Symbols with an unsubscribe request sent but no confirmation yet.
  private pendingUnsubscribeSymbols: Set<string> = new Set();

  // Symbols the server has confirmed, by a reply or by sending a tick.
  private confirmedSymbols: Set<string> = new Set();

  // The fixed symbol list set by the Quotes screen (and at app start).
  private stickySymbols: Set<string> = new Set();

  // For each symbol: how many per-symbol listeners want it.
  private symbolConsumerCounts: Map<string, number> = new Map();

  // For each symbol: how many callers want its price in the shared store.
  private storeConsumerCounts: Map<string, number> = new Map();

  // Normalized uppercase membership index of `storeConsumerCounts` for O(1) per-symbol
  // staging checks without scanning or duplicating refcounts.
  private normalizedStoreConsumerSymbols: Set<string> = new Set();

  // Wildcard (`'*'`) whole-map store consumer count.
  private wildcardStoreConsumers = 0;

  // For each candle stream: how many callers want it.
  private candleConsumerCounts: Map<string, number> = new Map();

  // The candle streams the app wants right now, by stream key.
  private activeCandleSubscriptions: Map<string, CandleFeedSubscription> = new Map();

  // The candle streams we have already asked the server to send.
  private sentCandleSubscriptions: Map<string, CandleFeedSubscription> = new Map();

  // ---- Fields used by the flush pipeline (they must be public) ------------
  // Waiting price updates, at most one (the newest) per symbol.
  /** @internal Used by the flush pipeline. */
  public pendingUpdates: Map<string, any> = new Map();

  // Spare swap map reused across flushes to avoid allocating `new Map()` per flush.
  /** @internal Used by the flush pipeline. */
  public sparePendingUpdates: Map<string, any> = new Map();

  // Coalesced active-candle quote ticks, flushed alongside pendingUpdates at ~30Hz.
  /** @internal Used by the flush pipeline. */
  public pendingCandleTicks: Map<string, StagedCandleQuoteTick> = new Map();

  // Spare swap map for coalesced candle quote ticks.
  /** @internal Used by the flush pipeline. */
  public sparePendingCandleTicks: Map<string, StagedCandleQuoteTick> = new Map();

  // True while a flush is planned and has not run yet.
  /** @internal Used by the flush pipeline. */
  public flushScheduled = false;

  // The id of the planned "next screen frame" callback, or null.
  /** @internal Used by the flush pipeline. */
  public flushAnimationFrame: number | null = null;

  // The backup timer of the flush, or null.
  /** @internal Used by the flush pipeline. */
  public flushTimer: ReturnType<typeof setTimeout> | null = null;

  // ---- Listeners and timers ------------------------------------------------
  // The waiting timer of the next reconnect, or null when none is waiting.
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // Android foreground-resume / network-restored stagger: delays the self
  // reconnect 250ms so it never bypasses the session-recovery coordinator and
  // hammers Frame 0 at T+0 alongside the other socket handshakes. Null when idle.
  private foregroundResumeReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  // The clock time until which reconnects should wait because the user is
  // busy with an animation. Zero means "no wait".
  private reconnectDeferredUntil = 0;

  // The function that stops listening to network changes, or null.
  private netInfoUnsubscribe: (() => void) | null = null;

  // The clock time when the last message arrived. Used to measure silence.
  private lastMessageAt: number = Date.now();

  // The clock time when a long gap between messages was last recorded.
  private lastRecordedFeedGapAt: number = 0;

  // The repeating watchdog timer, or null when it is not running.
  private watchdogInterval: ReturnType<typeof setInterval> | null = null;

  // Listeners that receive every tick of every symbol.
  private tickListeners: Set<GlobalTickListener> = new Set();
  private static readonly EMPTY_GLOBAL_TICK_LISTENERS: readonly GlobalTickListener[] = [];
  private tickListenersSnapshot: readonly GlobalTickListener[] = QuotesWebSocketService.EMPTY_GLOBAL_TICK_LISTENERS;

  // Listeners of single symbols, stored by symbol name.
  // Per-symbol listeners — fire synchronously for each parsed tick, bypassing
  // the global Zustand state pipeline. This is the canonical path for live
  // bid/ask UI on the Quotes screen because it survives JS-thread throttling
  // that can stall the rAF/setTimeout-driven `flushUpdates` queue under load.
  private symbolListeners: Map<string, Set<SymbolTickListener>> = new Map();

  // Bounded hot-path dispatch caches (max 512 entries) so steady-state ticks
  // avoid repeated `resolveQuoteListenerKeys` / `expandQuoteTransportSymbols` /
  // `Set` allocations on every incoming tick.
  private static readonly MAX_EMIT_DISPATCH_CACHE_ENTRIES = 512;
  private static readonly EMPTY_SYMBOL_TICK_LISTENERS: readonly SymbolTickListener[] = [];
  private symbolTickListenersCache: Map<string, readonly SymbolTickListener[]> = new Map();
  private confirmedTickSymbolCache: Set<string> = new Set();

  // How many times each debug event was logged (to limit log spam).
  private diagnosticLogCounts: Map<string, number> = new Map();

  // Rate-limiter state for throwing tick/symbol listeners so a buggy listener
  // cannot flood Hermes console / Sentry at 2,000 log lines/sec.
  private listenerErrorLogState: Record<'symbol' | 'tick', { count: number; lastLoggedAt: number }> = {
    symbol: { count: 0, lastLoggedAt: 0 },
    tick: { count: 0, lastLoggedAt: 0 },
  };

  // ---- Session ownership and health ----------------------------------------
  // The session (broker, account, epoch) that the socket belongs to.
  private socketIdentity: ActiveBrokerSessionIdentity | null = null;

  // The owner stamp of the socket. Callbacks compare it with the current
  // session to find out if they are too old.
  private socketOwnerStamp: ActiveBrokerSessionOwnerStamp | null = null;

  // True once the current silence was reported, so it is reported only once.
  private silenceStaleReported = false;

  // True while the market status check after a long silence is running.
  private silenceCheckInFlight = false;

  // The clock time of the last market status check after a long silence.
  private lastSilenceCheckAt = 0;

  // The backup timer after an error before the socket opened, or null.
  private preOpenErrorTimer: ReturnType<typeof setTimeout> | null = null;

  // The grace timer before an idle socket is closed, or null.
  private idleTeardownTimer: ReturnType<typeof setTimeout> | null = null;

  // The last accepted tick of each symbol. A new tick must be newer.
  private readonly lastAcceptedTickBySymbol = new Map<string, QuoteOrderCursor>();

  // True while the app is on screen. Treat cold-start null/unknown states (and
  // iOS transient 'inactive' launch/FaceID/banner states) as active so initial
  // quote/candle subscriptions never deadlock on iOS before AppState settles.
  private isAppActive =
    AppState.currentState == null ||
    AppState.currentState === 'unknown' ||
    AppState.currentState === 'active' ||
    (Platform.OS === 'ios' && AppState.currentState === 'inactive');

  // The clock time when the socket opened. Zero means "not open".
  private connectedAt = 0;

  // How many valid ticks arrived since the socket opened.
  private acceptedTicksSinceOpen = 0;

  // Timestamp of the last fresh non-stale/non-degraded tick received across ANY
  // subscribed symbol on this socket. Prevents one quiet/closed watchlist symbol
  // with `stale: true` from poisoning global feed health while live symbols stream.
  private lastFreshAcceptableTickAt = 0;

  // Set when entering true OS background so the next loopback `127.0.0.1:18404`
  // wake-up waits briefly for native `EnsureMobileBridgeActive()` to rebind before dialing.
  private needsLoopbackReadyCheckOnWake = false;

  // -------------------------------------------------------------------------
  // SECTION 5.2: START-UP (the constructor and its two listeners)
  // -------------------------------------------------------------------------

  // The constructor is private so nobody can create a second object. It sets
  // up two listeners that live as long as the app: one for the app going to
  // the background or coming back, and one for broker session changes.
  private constructor() {
    // Listener 1: process-lifetime listener for app foreground/background transitions.
    AppState.addEventListener('change', (nextAppState) => {
      // On iOS, transient 'inactive' transitions occur during alerts, Face ID,
      // notification banners, and Control Center overlays while the app is still
      // visible on screen. Keep the live feed socket warm across 'inactive' and
      // only suspend when truly entering 'background'.
      if (Platform.OS === 'ios' && nextAppState === 'inactive') {
        return;
      }

      const wasAppActive = this.isAppActive;

      // Remember if the app is on screen now.
      this.isAppActive = nextAppState === 'active';

      // The app went to the background.
      if (!this.isAppActive) {
        // Remember that we left for true background so loopback bridge sockets wait
        // for listener rebind before dialing on resume.
        this.needsLoopbackReadyCheckOnWake = true;

        // Stop a running feed status check, it is not needed now.
        cancelActiveFeedHealthProbe();

        // Cancel a waiting reconnect.
        this.clearReconnectTimer();

        // Stop waiting for the network to come back.
        this.clearNetInfoListener();

        // Close the socket to save battery and data. The demand is kept
        // (false = do not forget the wanted symbols), so we can rebuild later.
        this.teardownSocket(false);

        // Nothing more to do while in the background.
        return;
      }

      // If iOS returned from a brief 'inactive' overlay while the socket stayed
      // open and is still receiving fresh frames, avoid tearing down a live stream.
      // If the socket went silent (>8s) or was already marked stale during the
      // transition, fall through to reconnect immediately so live data recovers.
      const silentForOnResume = this.lastMessageAt > 0 ? Date.now() - this.lastMessageAt : 0;
      if (
        wasAppActive &&
        this.ws?.readyState === WebSocket.OPEN &&
        !this.silenceStaleReported &&
        silentForOnResume <= QUOTE_WS_SILENT_STALE_MS
      ) {
        return;
      }

      // The app is back on screen. Reconnect only if a connection is wanted
      // and some screen still needs prices or candles.
      if (this.shouldReconnect && this.hasActiveDemand()) {
        // Write a developer note when the debug setting is on.
        if (shouldLogQuotesWsLifecycle()) {
          console.log('[Quotes WS] App wake up detected. Reconnecting feed...');
        }

        // Build a fresh socket, staggered 250ms on Android so wake-up dials
        // de-burst; immediate on other platforms.
        this.scheduleStaggeredResumeReconnect(() => this.triggerInvisibleReconnect());
      }
    });

    // Listener 2: process-lifetime listener for active broker session changes.
    subscribeActiveBrokerSession((event) => {
      // Only a refresh of the login credentials matters here, and only when
      // there is an active session. Other events are handled elsewhere.
      if (event.type !== 'credentials_updated' || !event.activeSession) {
        return;
      }

      // Build the identity (broker, account, epoch) of the session.
      const identity = getActiveBrokerSessionIdentity(event.activeSession);

      // The event is about a session that is no longer current: ignore it.
      if (!isActiveBrokerSessionCurrent(identity)) {
        return;
      }

      // Tell the feed health state that the credentials were refreshed.
      reportFeedCredentialsRefreshed(identity);

      // Keep the old prices on screen, but mark them as not usable for trading
      // until the new socket sends fresh ones.
      // A credential refresh advances the feed generation while keeping the
      // account/session cache namespace. Old websocket quotes must become
      // immediately ineligible until the replacement socket proves itself.
      // Keep their last prices and timestamps painted during that handoff.
      markQuoteMarketDataUnavailable();

      // Make any address lookup that is still running "too old", so its late
      // answer is ignored, and mark that no lookup is running now.
      this.socketResolutionGeneration += 1;
      this.isResolvingSocketUrl = false;

      // Forget the old failure reason.
      this.pendingBrokerMarketBlockReason = null;

      // Start the reconnect counter from zero for the new credentials.
      this.reconnectAttempts = 0;

      // Cancel a waiting reconnect.
      this.clearReconnectTimer();

      // Stop waiting for the network to come back.
      this.clearNetInfoListener();

      // Close the old socket but keep the demand (false = keep symbols).
      this.teardownSocket(false);

      // Forget the last tick of each symbol. The new socket starts a new
      // order, so its first ticks must not be compared with old ones.
      this.lastAcceptedTickBySymbol.clear();

      // The socket now belongs to this session identity.
      this.socketIdentity = identity;

      // A connection is wanted only if some screen still needs data.
      this.shouldReconnect = this.hasActiveDemand();

      // On screen and wanted: open a fresh socket now.
      if (this.isAppActive && this.shouldReconnect) {
        this.connect();
      }
    });
  }

  // Rebuilds the socket quickly and quietly (for example when the app comes
  // back to the screen, or after a long silence while the market is open).
  // The user should not notice a break in the prices.
  private triggerInvisibleReconnect() {
    // Nothing to do when no connection is wanted or nobody needs data.
    if (!this.shouldReconnect || !this.hasActiveDemand()) {
      return;
    }

    // If the user is busy with an animation, plan the reconnect for when it
    // ends, instead of doing the work now.
    const deferredMs = this.getInteractionReconnectDelay();
    if (deferredMs > 0) {
      this.scheduleReconnect(deferredMs);
      return;
    }

    // Cancel a waiting reconnect.
    this.clearReconnectTimer();

    // Stop waiting for the network to come back.
    this.clearNetInfoListener();

    // Close the old socket (demand is kept).
    this.teardownSocket();

    // Connect immediately without an extra setTimeout(0) macrotask hop.
    this.connect();
  }

  // -------------------------------------------------------------------------
  // SECTION 5.3: GET THE ONE SHARED OBJECT / READ THE STATUS
  // -------------------------------------------------------------------------

  // Returns the single shared object. It is created on the first call.
  public static getInstance(): QuotesWebSocketService {
    // No object yet: create it now.
    if (!QuotesWebSocketService.instance) {
      QuotesWebSocketService.instance = new QuotesWebSocketService();
    }

    // Always give back the same object.
    return QuotesWebSocketService.instance;
  }

  // Tells the caller if the socket is open right now.
  public getConnectionStatus(): boolean {
    return this.isConnected;
  }

  // -------------------------------------------------------------------------
  // SECTION 5.4: WAIT WITH RECONNECTS WHILE THE USER IS BUSY
  // Opening a socket costs work on the main thread. While a drawer or a
  // screen animates, that work could make the animation stutter. So screens
  // can ask the service to hold reconnects for a short time.
  // -------------------------------------------------------------------------

  // A screen says: "the user is busy, please wait with reconnects for this
  // long". The default wait is 2.5 seconds.
  public deferReconnectForInteraction(durationMs = QUOTE_WS_INTERACTION_RECONNECT_DEFER_MS): void {
    // The clock time when the wait ends (a negative length counts as zero).
    const until = Date.now() + Math.max(0, durationMs);

    // A longer wait is already planned: keep it and do nothing.
    if (until <= this.reconnectDeferredUntil) {
      return;
    }

    // Remember the new end of the wait.
    this.reconnectDeferredUntil = until;

    // A reconnect timer is already waiting: restart it. The planning step
    // always waits at least until the end of the busy time, so the
    // reconnect now happens right after the user is done.
    if (this.reconnectTimer) {
      this.clearReconnectTimer();
      this.scheduleReconnect(0);
    }
  }

  // A screen says: "the user is done, reconnect now if needed".
  public resumeReconnectAfterInteraction(): void {
    // End the busy time.
    this.reconnectDeferredUntil = 0;

    // Nothing to do when the socket is open or opening, when no connection
    // is wanted, or when no screen needs data.
    if (
      this.isConnected
      || this.ws?.readyState === WebSocket.OPEN
      || this.ws?.readyState === WebSocket.CONNECTING
      || !this.shouldReconnect
      || !this.hasActiveDemand()
    ) {
      return;
    }

    // Cancel a waiting reconnect and connect at once.
    this.clearReconnectTimer();
    this.connect();
  }

  // How many milliseconds are left of the busy time (zero when none).
  private getInteractionReconnectDelay(now = Date.now()): number {
    return Math.max(0, this.reconnectDeferredUntil - now);
  }

  // -------------------------------------------------------------------------
  // SECTION 5.5: FIND THE SOCKET ADDRESS
  // The address is never built or guessed here. It always comes from the
  // broker API for the session that is logged in right now.
  // -------------------------------------------------------------------------

  // Asks the broker API for the price feed address. Gives back the address
  // together with the session identity and owner stamp it belongs to, so the
  // caller can check later that the session did not change meanwhile.
  private async resolveSocketUrlAsync(): Promise<{
    url: string;
    identity: ActiveBrokerSessionIdentity;
    owner: ActiveBrokerSessionOwnerStamp;
  }> {
    // Take a snapshot of the active broker session (may be missing).
    const capture = captureActiveBrokerSession();

    // Take the owner stamp of that session (may be missing).
    const owner = captureActiveBrokerSessionOwnerStamp();

    // Nobody is logged in: remember the reason and fail this lookup.
    if (!capture || !owner) {
      this.pendingBrokerMarketBlockReason = 'logged_out';
      throw new Error('No active broker session is available.');
    }

    // Build the identity (broker, account, epoch) of the session.
    const identity = getActiveBrokerSessionIdentity(capture.session);

    // Remember the identity and the stamp for the socket we are about to open.
    this.socketIdentity = identity;
    this.socketOwnerStamp = owner;

    try {
      // Ask the broker API for the address. This waits for an answer.
      // Contract v3: the plain feed_wss_url (at most ?broker_id=), no token.
      const socketUrl = await brokerApi.getQuoteWebSocketUrl();

      // The session changed while we waited: this address is for an old
      // session, so fail the lookup instead of using it.
      if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
        throw new Error('Broker session changed while resolving the quote socket.');
      }

      // Success: there is no failure reason any more.
      this.pendingBrokerMarketBlockReason = null;

      // Give back the address with its session identity and stamp.
      return { url: socketUrl, identity, owner };
    } catch (error) {
      // Get the error text, whatever kind of error it is.
      const message = error instanceof Error ? error.message : String(error ?? '');

      // Store a failure reason only if the session is still the same one.
      // A reason from an old session must not change the state of a new one.
      if (isActiveBrokerSessionOwnerStampCurrent(owner)) {
        // The error text says the broker web domain is missing: say so.
        // Any other error: the feed address itself is not available.
        this.pendingBrokerMarketBlockReason = /domain is missing|domain unavailable|backend domain/i.test(message)
          ? 'broker_domain'
          : 'feed_url';
      }

      // Pass the error on to the caller, which plans a retry.
      throw error;
    }
  }

  // True when a failed socket should simply be retried on the same broker
  // feed: the socket has a session, that session is still the current one,
  // and the address ends with the feed path (or the older v2 path).
  private shouldStayOnBrokerMarketSocket(socketUrl: string): boolean {
    return Boolean(
      this.socketIdentity &&
      this.socketOwnerStamp &&
      isActiveBrokerSessionOwnerStampCurrent(this.socketOwnerStamp) &&
      /\/ws\/(?:feed|v2)(?:\?|$)/.test(socketUrl),
    );
  }

  // Handles a broker feed socket that failed before it ever opened. When the
  // socket should stay on this broker feed, it closes it and plans a retry,
  // and gives back true ("handled"). Otherwise it gives back false.
  private markBrokerSocketUnavailable(socketUrl: string, reason: string): boolean {
    // Should we keep retrying this broker feed?
    if (this.shouldStayOnBrokerMarketSocket(socketUrl)) {
      // Write a developer note (with the private parts of the address hidden).
      if (shouldLogQuotesWsLifecycle()) {
        console.log(
          `[Quotes WS] Broker market socket unavailable (${reason}). Retrying the selected broker market socket.`,
          { socketUrl: redactMarketSocketUrl(socketUrl) },
        );
      }

      // Cancel a waiting reconnect, so the new plan starts clean.
      this.clearReconnectTimer();

      // Close the failed socket but keep the demand, then plan the next try.
      this.teardownSocket(false);
      this.attemptReconnect();

      // Tell the caller that the failure is handled.
      return true;
    }

    // Not handled here: the caller does its normal close handling.
    return false;
  }

  // -------------------------------------------------------------------------
  // SECTION 5.6: LISTENERS (who gets each tick)
  // -------------------------------------------------------------------------

  // Adds a listener that receives every tick of every symbol.
  public addTickListener(listener: GlobalTickListener): void {
    // Remember the listener.
    this.tickListeners.add(listener);
    this.tickListenersSnapshot = Array.from(this.tickListeners);

    // Debug note with the new number of listeners (at most 10 such notes).
    this.logCandleFeed('tick_listener_added', { listeners: this.tickListeners.size }, 10);
  }

  // Removes a listener that was added with the method above.
  public removeTickListener(listener: GlobalTickListener): void {
    // Forget the listener.
    this.tickListeners.delete(listener);
    this.tickListenersSnapshot =
      this.tickListeners.size === 0
        ? QuotesWebSocketService.EMPTY_GLOBAL_TICK_LISTENERS
        : Array.from(this.tickListeners);

    // Debug note with the new number of listeners (at most 10 such notes).
    this.logCandleFeed('tick_listener_removed', { listeners: this.tickListeners.size }, 10);
  }

  // Listens to the ticks of ONE symbol. Gives back a function that stops the
  // listening. It also counts the demand, so the symbol is subscribed on the
  // server when the first listener comes and dropped when the last one goes.
  /**
   * Subscribe to ticks for a specific symbol with synchronous delivery.
   *
   * This is the canonical live-bid/ask path for the Quotes screen. Each parsed
   * tick is emitted to the symbol's listeners immediately — there's no queue,
   * no rAF, no setTimeout, and no Zustand setState in between.
   *
   * Also takes care of demand-counting so the underlying socket subscription
   * is opened/closed automatically when the first/last consumer arrives/leaves.
   */
  public subscribeToSymbol(symbol: string, listener: SymbolTickListener): () => void {
    // The names under which the listener is stored (both spellings).
    const listenerKeys = resolveQuoteListenerKeys(symbol);

    // The exact spellings that must be subscribed on the server.
    const transportSymbols = resolveQuoteTransportSymbols(symbol);

    // An empty or invalid symbol: nothing to listen to. Give back a stop
    // function that does nothing, so the caller can still call it safely.
    if (listenerKeys.length === 0 || transportSymbols.length === 0) {
      return () => { };
    }

    // Store the listener under every name of the symbol.
    for (const key of listenerKeys) {
      // The group of listeners already stored under this name, if any.
      let bucket = this.symbolListeners.get(key);

      // No group yet: create an empty one and store it.
      if (!bucket) {
        bucket = new Set();
        this.symbolListeners.set(key, bucket);
      }

      // Add the listener to the group.
      bucket.add(listener);
    }

    // Invalidate per-symbol hot-path listener cache whenever listeners change.
    this.symbolTickListenersCache.clear();

    // Count one more user for each server spelling of the symbol (in place).
    const demandChanged = applyQuoteSubscriptionDeltaInPlace(this.symbolConsumerCounts, transportSymbols, 1);

    // Rebuild the wanted symbol list only when membership changed or disconnected.
    if (demandChanged || !this.isConnected) {
      this.syncActiveSymbols();
    }

    // Remembers if the stop function already ran, so a second call is harmless.
    let unsubscribed = false;

    // The stop function given to the caller.
    return () => {
      // Already stopped: do nothing.
      if (unsubscribed) return;

      // Mark as stopped.
      unsubscribed = true;

      // Remove the listener from every name it was stored under.
      for (const key of listenerKeys) {
        // The group of listeners of this name.
        const set = this.symbolListeners.get(key);

        // The group exists:
        if (set) {
          // remove our listener from it,
          set.delete(listener);

          // and drop the whole group when it is now empty.
          if (set.size === 0) {
            this.symbolListeners.delete(key);
          }
        }
      }

      // Invalidate per-symbol hot-path listener cache whenever listeners change.
      this.symbolTickListenersCache.clear();

      // Count one user less for each server spelling of the symbol (in place).
      const removalChanged = applyQuoteSubscriptionDeltaInPlace(this.symbolConsumerCounts, transportSymbols, -1);

      // Rebuild the wanted symbol list only when membership changed.
      if (removalChanged) {
        this.syncActiveSymbols();
      }
    };
  }

  // Rate-limited listener error logger (first 5 immediate, then every 1000th or after 10s cooldown).
  private logListenerError(kind: 'symbol' | 'tick', error: unknown): void {
    const state = this.listenerErrorLogState[kind];
    const nextCount = state.count + 1;
    state.count = nextCount;
    const now = Date.now();
    if (nextCount <= 5 || nextCount % 1000 === 0 || now - state.lastLoggedAt >= 10_000) {
      state.lastLoggedAt = now;
      console.error(
        kind === 'symbol' ? '[Quotes WS] Symbol listener error' : '[Quotes WS] Tick listener error',
        redactDiagnosticValue(error),
        { count: nextCount },
      );
    }
  }

  // Called by the tick processor for every accepted tick. Hands the tick at
  // once to every listener of that symbol (no queue, no waiting for a frame).
  /** @internal Used by `processTick`. */
  public emitSymbolTick(symbol: string, tick: QuoteTickEvent): void {
    const rawSym = tick.rawSymbol ?? '';
    const cacheKey =
      symbol === tick.symbol && (rawSym === '' || rawSym === symbol)
        ? symbol
        : `${symbol}\0${tick.symbol}\0${rawSym}`;

    // A tick for a symbol proves that the server sends it, so mark the
    // symbol as confirmed under each of its names (once per active subscription epoch).
    if (!this.confirmedTickSymbolCache.has(cacheKey)) {
      this.markSymbolsConfirmed([symbol, tick.symbol, tick.rawSymbol ?? '']);
      if (this.confirmedTickSymbolCache.size >= QuotesWebSocketService.MAX_EMIT_DISPATCH_CACHE_ENTRIES) {
        this.confirmedTickSymbolCache.clear();
      }
      this.confirmedTickSymbolCache.add(cacheKey);
    }

    // Fast path: reuse cached deduplicated listener array for this symbol spelling.
    let resolvedListeners = this.symbolTickListenersCache.get(cacheKey);
    if (resolvedListeners === undefined) {
      // Collect every name the listeners of this tick could be stored under,
      // without duplicates.
      const listenerKeys = new Set([
        // The names of the symbol given by the caller.
        ...resolveQuoteListenerKeys(symbol),

        // The names of the cleaned symbol inside the tick.
        ...resolveQuoteListenerKeys(tick.symbol),

        // The names of the raw server symbol, when the tick has one.
        ...(tick.rawSymbol ? resolveQuoteListenerKeys(tick.rawSymbol) : []),
      ]);

      // The listeners to call. A set, so one listener stored under two names
      // is still called only once.
      const listeners = new Set<SymbolTickListener>();

      // Gather the listeners of each name.
      listenerKeys.forEach((key) => {
        // The group of listeners of this name.
        const bucket = this.symbolListeners.get(key);

        // No group or an empty group: skip this name.
        if (!bucket || bucket.size === 0) {
          return;
        }

        // Add every listener of the group.
        bucket.forEach((listener) => listeners.add(listener));
      });

      resolvedListeners =
        listeners.size === 0
          ? QuotesWebSocketService.EMPTY_SYMBOL_TICK_LISTENERS
          : Array.from(listeners);

      if (this.symbolTickListenersCache.size >= QuotesWebSocketService.MAX_EMIT_DISPATCH_CACHE_ENTRIES) {
        this.symbolTickListenersCache.clear();
      }
      this.symbolTickListenersCache.set(cacheKey, resolvedListeners);
    }

    // Nobody listens to this symbol: stop here.
    if (resolvedListeners.length === 0) {
      return;
    }

    // Call each listener with the tick.
    for (let i = 0; i < resolvedListeners.length; i += 1) {
      try {
        resolvedListeners[i](tick);
      } catch (error) {
        // One broken listener must not stop the others. Rate-limit error logs
        // so a buggy listener cannot create a per-tick console storm.
        this.logListenerError('symbol', error);
      }
    }
  }

  /** @internal Flushes a coalesced active-candle quote tick into `liveCandleStream`. */
  public flushCandleTick = (symbol: string, tick: StagedCandleQuoteTick): void => {
    try {
      liveCandleStream.extendActiveCandlesFromQuoteTick(symbol, {
        price: tick.price,
        high: tick.high,
        low: tick.low,
        time: tick.time,
        volume: tick.volume,
        allowFlatNewBucket: tick.allowFlatNewBucket,
      });
    } catch {
      // Defensive: under hot-module-reload the singleton may pre-date this method.
    }
  };

  /** @internal Coalesces quote-driven active candle extensions into the 33ms flush window. */
  public stageCandleQuoteTick(
    symbol: string,
    tick: {
      price: number;
      high: number;
      low: number;
      time: number;
      volume?: number;
      allowFlatNewBucket: boolean;
    },
  ): boolean {
    if (
      typeof liveCandleStream.hasActiveEntriesForSymbol === 'function' &&
      !liveCandleStream.hasActiveEntriesForSymbol(symbol)
    ) {
      return false;
    }

    const timeSec = tick.time > 1e11 ? tick.time / 1000 : tick.time;
    const minuteBucket = Math.floor(timeSec / 60);
    const existing = this.pendingCandleTicks.get(symbol);

    if (existing) {
      if (existing.minuteBucket !== minuteBucket) {
        // Flush prior minute's coalesced tick immediately before staging the next bucket
        // so candle high/low wicks never smear across a bucket rollover boundary.
        this.pendingCandleTicks.delete(symbol);
        this.flushCandleTick(symbol, existing);
        this.pendingCandleTicks.set(symbol, {
          price: tick.price,
          high: tick.high,
          low: tick.low,
          time: tick.time,
          volume: tick.volume,
          allowFlatNewBucket: tick.allowFlatNewBucket,
          minuteBucket,
        });
      } else {
        existing.price = tick.price;
        if (tick.high > existing.high) existing.high = tick.high;
        if (tick.low < existing.low) existing.low = tick.low;
        existing.time = tick.time;
        if (tick.volume !== undefined) existing.volume = tick.volume;
        if (tick.allowFlatNewBucket) existing.allowFlatNewBucket = true;
      }
      return true;
    }

    this.pendingCandleTicks.set(symbol, {
      price: tick.price,
      high: tick.high,
      low: tick.low,
      time: tick.time,
      volume: tick.volume,
      allowFlatNewBucket: tick.allowFlatNewBucket,
      minuteBucket,
    });
    return true;
  }

  // -------------------------------------------------------------------------
  // SECTION 5.7: GATES USED BY THE TICK PROCESSOR AND THE FLUSH PIPELINE
  // Before a tick or candle is used, these methods check that it belongs to
  // the current session and that it is not older than what we already have.
  // -------------------------------------------------------------------------

  // Decides if one cleaned tick may be used. Gives back true (use it) or
  // false (drop it). On true it also updates the feed health and may reset
  // the reconnect counter.
  /** @internal Session identity and monotonic-order gate used by `processTick`. */
  public acceptNormalizedTick(
    raw: unknown,
    update: NormalizedQuoteFeedUpdate,
    receivedAt: number,
  ): boolean {
    const fromFeedSnapshot = update.fromFeedSnapshot === true;
    // The session identity and owner stamp of the socket.
    const identity = this.socketIdentity;
    const owner = this.socketOwnerStamp;

    // No session, or the session changed since the socket opened: drop it.
    if (!identity || !owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) {
      return false;
    }

    // The plain base name of the symbol, used as the key of the last tick.
    const symbol = normalizeSymbol(update.symbol);
    const previousCursor = this.lastAcceptedTickBySymbol.get(symbol);
    const isNonExecutableUpdate = !isQuoteStatusExecutable(update);

    // A subscribe-handshake `{"type":"snapshot"}` frame carrying non-executable
    // flags (for example `tradable: false, market_state: "source_mismatch"` while
    // incremental ticks stream `tradable: true`) must never downgrade an already
    // live executable symbol or poison `lastAcceptedTickBySymbol` against the
    // immediately following live tick.
    if (fromFeedSnapshot && isNonExecutableUpdate) {
      const identityCheck = evaluateQuoteStreamTick(
        raw,
        update,
        identity,
        undefined,
        receivedAt,
      );
      if (!identityCheck.accepted) {
        recordMarketDataEvent('payload_dropped', {
          transport: 'quotes_ws',
          payloadType: 'quote',
          reason: identityCheck.reason,
          brokerId: identity.brokerId,
          sessionEpoch: identity.sessionEpoch,
        });
        this.logCandleFeed('tick_dropped_stream_integrity', {
          symbol,
          reason: identityCheck.reason,
        }, 20);
        return false;
      }

      if (previousCursor?.executable === true) {
        return false;
      }

      // Cold subscribe-handshake `{"type":"snapshot"}` frames often include
      // closed or `source_mismatch` symbols before the first live tick arrives
      // (`lastFreshAcceptableTickAt === 0`). Keep the symbol's own truthful
      // `stale`/`tradable: false` flags flowing to its row, without poisoning
      // session-wide `feedHealthState` for all open live symbols.
      return true;
    }

    // Check the tick: does it name our session, and is it newer than the last
    // accepted tick of the same symbol?
    let result = evaluateQuoteStreamTick(
      raw,
      update,
      identity,
      previousCursor,
      receivedAt,
    );

    // Self-heal a poisoned per-symbol ordering cursor (e.g. one future/clock-skewed
    // tick, device-clock-seeded cursor, or multi-LP failover clock/sequence reset).
    // A single stray out-of-order replay is still rejected; 2+ consecutive strictly
    // advancing healthy executable ticks heal immediately instead of stalling 12-20s.
    if (
      !result.accepted &&
      (result.reason === 'backward_time' || result.reason === 'lower_sequence')
    ) {
      const prior = this.orderingRejectionsBySymbol.get(symbol);
      const nextCount = (prior?.count ?? 0) + 1;
      const firstRejectedAt = prior?.firstRejectedAt ?? receivedAt;
      const incomingTimestampMs = normalizeQuoteTickTimestampToMs(update.timestamp) ?? receivedAt;
      const parsedSeq =
        typeof update.sequence === 'number'
          ? update.sequence
          : typeof update.sequence === 'string' && /^\d+$/.test(update.sequence.trim())
            ? Number(update.sequence.trim())
            : undefined;
      const incomingSequence =
        parsedSeq !== undefined && Number.isSafeInteger(parsedSeq) && parsedSeq >= 0
          ? parsedSeq
          : undefined;
      const isAdvancingHealthyStream =
        prior !== undefined &&
        nextCount >= 2 &&
        update.stale !== true &&
        update.degraded !== true &&
        isQuoteStatusExecutable(update) &&
        (
          incomingTimestampMs > prior.lastRejectedTimestampMs ||
          (
            incomingSequence !== undefined &&
            prior.lastRejectedSequence !== undefined &&
            incomingSequence > prior.lastRejectedSequence
          )
        );
      if (
        isAdvancingHealthyStream ||
        nextCount >= QUOTE_WS_CURSOR_HEAL_FORCE_REJECTS ||
        (nextCount >= QUOTE_WS_CURSOR_HEAL_MIN_REJECTS &&
          receivedAt - firstRejectedAt >= QUOTE_WS_CURSOR_HEAL_WINDOW_MS)
      ) {
        const healed = evaluateQuoteStreamTick(raw, update, identity, undefined, receivedAt);
        if (healed.accepted) {
          this.orderingRejectionsBySymbol.delete(symbol);
          this.logCandleFeed('tick_cursor_self_healed', {
            symbol,
            reason: result.reason,
            rejectedCount: nextCount,
            advancingStream: isAdvancingHealthyStream,
          }, 20);
          result = healed;
        } else {
          this.orderingRejectionsBySymbol.set(symbol, {
            count: nextCount,
            firstRejectedAt,
            lastRejectedTimestampMs: incomingTimestampMs,
            ...(incomingSequence === undefined ? {} : { lastRejectedSequence: incomingSequence }),
          });
        }
      } else {
        this.orderingRejectionsBySymbol.set(symbol, {
          count: nextCount,
          firstRejectedAt,
          lastRejectedTimestampMs: incomingTimestampMs,
          ...(incomingSequence === undefined ? {} : { lastRejectedSequence: incomingSequence }),
        });
      }
    }

    // The check failed: record why, and drop the tick.
    if (!result.accepted) {
      // Exact duplicate ticks on quiet/illiquid symbols still prove feed liveness when
      // healthy: refresh both session liveness and per-symbol snapshot freshness
      // without advancing the ordering cursor or forcing redundant price redraws.
      if (result.reason === 'duplicate') {
        this.orderingRejectionsBySymbol.delete(symbol);
        if (update.stale !== true && update.degraded !== true && update.sourceMismatch !== true) {
          this.lastFreshAcceptableTickAt = receivedAt;
          this.markSymbolsConfirmed([symbol]);
          reportFeedLocalTick(identity, {
            receivedAt,
            bid: update.bid,
            ask: update.ask,
            transport: 'websocket',
            stale: update.stale,
            degraded: update.degraded,
          });
          if (isQuoteStatusExecutable(update) && previousCursor?.executable !== false) {
            notifyHealthyDuplicateQuoteLiveness({
              symbol,
              rawSymbol: update.rawSymbol,
              bid: update.bid,
              ask: update.ask,
              receivedAt,
              stale: update.stale,
              degraded: update.degraded,
              tradable: update.tradable,
              sourceMismatch: update.sourceMismatch,
              marketState: update.marketState,
            });
          }
        }
      }

      // Telemetry event with the reason and the session details.
      recordMarketDataEvent('payload_dropped', {
        transport: 'quotes_ws',
        payloadType: 'quote',
        reason: result.reason,
        brokerId: identity.brokerId,
        sessionEpoch: identity.sessionEpoch,
      });

      // Debug note (at most 20 such notes).
      this.logCandleFeed('tick_dropped_stream_integrity', {
        symbol,
        reason: result.reason,
      }, 20);

      // Tell the tick processor not to use this tick.
      return false;
    }

    // Valid tick accepted: clear any ordering-rejection streak and update cursor.
    this.orderingRejectionsBySymbol.delete(symbol);

    // Remember this tick as the newest one of the symbol.
    this.lastAcceptedTickBySymbol.set(symbol, result.cursor);

    // Tell the feed health state that a valid tick arrived, with its prices
    // and its own stale and degraded flags from the server. If another symbol
    // on the same socket recently delivered a fresh acceptable tick (within the
    // active local-tick stale window), do not let one closed/illiquid watchlist
    // symbol's `stale: true` flag poison session-wide feed health into "Stale Data".
    const tickIsFreshAcceptable =
      update.stale !== true && update.degraded !== true && update.sourceMismatch !== true;
    if (tickIsFreshAcceptable) {
      this.lastFreshAcceptableTickAt = receivedAt;
      reportFeedLocalTick(identity, {
        receivedAt,
        bid: update.bid,
        ask: update.ask,
        transport: 'websocket',
        stale: update.stale,
        degraded: update.degraded,
      });
    } else if (
      this.lastFreshAcceptableTickAt === 0 ||
      receivedAt - this.lastFreshAcceptableTickAt > getStaleTickHealthSuppressMs()
    ) {
      reportFeedLocalTick(identity, {
        receivedAt,
        bid: update.bid,
        ask: update.ask,
        transport: 'websocket',
        stale: update.stale,
        degraded: update.degraded,
      });
    }

    // Count one more valid tick on this socket.
    this.acceptedTicksSinceOpen += 1;

    // The socket is proven healthy when it delivered at least 3 valid ticks
    // AND has been open for at least 3 seconds. Only then the reconnect
    // counter goes back to zero. An open socket alone proves nothing.
    if (
      this.acceptedTicksSinceOpen >= 3 &&
      this.connectedAt > 0 &&
      receivedAt - this.connectedAt >= 3_000
    ) {
      // Backoff resets only after sustained valid traffic, never on TCP open.
      this.reconnectAttempts = 0;
    }

    // Tell the tick processor to use this tick.
    return true;
  }

  // Decides if a candle message may be used: the socket must belong to the
  // current session, and the message must not name another session.
  /** @internal Rejects explicit candle payloads for another socket identity. */
  public acceptCandlePayload(raw: unknown): boolean {
    // The session identity and owner stamp of the socket.
    const identity = this.socketIdentity;
    const owner = this.socketOwnerStamp;

    // All four checks must be true.
    return Boolean(
      identity &&
      owner &&
      isActiveBrokerSessionOwnerStampCurrent(owner) &&
      payloadMatchesSocketIdentity(raw, identity),
    );
  }

  // Rebuilds the uppercase normalized symbol lookup whenever `storeConsumerCounts` membership changes.
  private rebuildNormalizedStoreConsumerSymbols(): void {
    this.normalizedStoreConsumerSymbols.clear();
    this.storeConsumerCounts.forEach((count, sym) => {
      if (count <= 0) return;
      const normalized = normalizeSymbol(sym);
      if (normalized) {
        this.normalizedStoreConsumerSymbols.add(normalized);
      }
    });
  }

  // True when a caller wants prices for `symbol` (or wildcard `'*'`) in the shared store.
  // When only per-symbol row listeners or unrelated store symbols are active, skip staging
  // unsubscribed symbols so Zustand doesn't clone all ~198 quotes at 30 Hz.
  /** @internal Used by `processTick` to skip global store churn for unsubscribed symbols. */
  public shouldStageQuoteUpdate(symbol?: string): boolean {
    if (this.wildcardStoreConsumers > 0) {
      return true;
    }
    if (this.storeConsumerCounts.size === 0) {
      return false;
    }
    if (!symbol) {
      return true;
    }
    if (this.storeConsumerCounts.has(symbol)) {
      return true;
    }
    const normalized = normalizeSymbol(symbol);
    return normalized ? this.normalizedStoreConsumerSymbols.has(normalized) : false;
  }

  // Asked by the flush pipeline right before it writes waiting prices into
  // the store. True only when the socket still belongs to the current
  // session, so prices of an old session are never written.
  /** @internal Prevents a queued frame from committing after an epoch change. */
  public canCommitPendingUpdates = (): boolean => Boolean(
    this.socketIdentity &&
    this.socketOwnerStamp &&
    isActiveBrokerSessionOwnerStampCurrent(this.socketOwnerStamp),
  );

  // -------------------------------------------------------------------------
  // SECTION 5.8: CONNECT
  // Step one finds the address (it waits for the broker API). Step two opens
  // the socket and connects its four event handlers.
  // -------------------------------------------------------------------------

  // Public entry: "please make sure the price socket is connected". It is
  // also used by the reconnect timer.
  /** Dispatches the initial connection sequence and applies auto-reconnect logic. */
  public connect(): void {
    // No screen needs data: do not connect, and do not want a connection either.
    if (!this.hasActiveDemand()) {
      this.shouldReconnect = false;
      return;
    }

    // From now on a connection is wanted (retain intent even if currently
    // backgrounded so returning to foreground always reconnects the quote stream).
    this.shouldReconnect = true;

    // The app is in the background: wait for the foreground transition to open.
    if (!this.isAppActive) {
      return;
    }

    // The user is busy with an animation: plan the connect for later.
    const deferredMs = this.getInteractionReconnectDelay();
    if (deferredMs > 0) {
      this.scheduleReconnect(deferredMs);
      return;
    }

    // We connect now, so a waiting reconnect timer is not needed any more.
    this.clearReconnectTimer();

    // An address lookup is already running: its answer will open the socket.
    if (this.isResolvingSocketUrl) {
      return;
    }

    // Mark that a lookup is running.
    this.isResolvingSocketUrl = true;

    // Give this lookup a new number. Only the answer with the newest number
    // is used; answers of older lookups are ignored.
    const resolutionGeneration = ++this.socketResolutionGeneration;

    // Start the lookup. "void" means we do not wait here; the answer comes
    // later in one of the two callbacks below.
    void this.resolveSocketUrlAsync()

      // The lookup succeeded.
      .then(async (resolved) => {
        // A newer lookup or a reset happened meanwhile: ignore this answer.
        if (resolutionGeneration !== this.socketResolutionGeneration) return;

        // When resuming from true OS background against the embedded loopback bridge,
        // wait briefly (~2-50ms) for the native listener to finish rebinding so dialing
        // does not hit immediate ECONNREFUSED and trigger multi-second reconnect backoff.
        if (this.needsLoopbackReadyCheckOnWake) {
          this.needsLoopbackReadyCheckOnWake = false;
          if (isLoopbackBridgeUrl(resolved.url)) {
            await waitForLoopbackBridgeReady(resolved.url, {
              shouldContinue: () =>
                this.isAppActive &&
                this.shouldReconnect &&
                this.hasActiveDemand() &&
                resolutionGeneration === this.socketResolutionGeneration &&
                isActiveBrokerSessionOwnerStampCurrent(resolved.owner),
            });
            if (resolutionGeneration !== this.socketResolutionGeneration) return;
          }
        }

        // The lookup is finished.
        this.isResolvingSocketUrl = false;

        // If the app went to background or lost demand while waiting, skip opening now.
        if (!this.isAppActive || !this.shouldReconnect || !this.hasActiveDemand()) {
          return;
        }

        // The session changed while we waited: the address is for an old
        // session, so do not use it.
        if (!isActiveBrokerSessionOwnerStampCurrent(resolved.owner)) {
          return;
        }

        // Open the socket with the address we got.
        // Open right away. /ws/feed needs no token and /ws/feed/status is only
        // an on-demand diagnostic, so nothing gates or stops the socket here.
        this.openResolvedSocket(resolved);
      })

      // The lookup failed (no login, no address, network problem, ...).
      .catch((error) => {
        // A newer lookup or a reset happened meanwhile: ignore this failure.
        if (resolutionGeneration !== this.socketResolutionGeneration) return;

        // The lookup is finished.
        this.isResolvingSocketUrl = false;

        // Write a developer note with secrets hidden.
        if (shouldLogQuotesWsLifecycle()) {
          console.log(
            '[Quotes WS] Failed to resolve broker socket URL. Will retry.',
            redactDiagnosticValue(error),
          );
        }

        // Plan the next try with the normal waiting rules.
        this.attemptReconnect();
      });
  }

  // Step two of the connect: opens the socket for an address that was just
  // found, and connects the open, message, close and error handlers.
  private openResolvedSocket(resolved: {
    url: string;
    identity: ActiveBrokerSessionIdentity;
    owner: ActiveBrokerSessionOwnerStamp;
  }): void {
    // Take the address, the session identity and the owner stamp out of the
    // lookup answer. The address is called "next" because it may differ from
    // the address of the current socket.
    const { url: nextUrl, identity, owner } = resolved;

    // Check again, because time passed during the lookup: the app must be on
    // screen, a connection must be wanted, some screen must need data, and
    // the session must not have changed.
    if (
      !this.isAppActive ||
      !this.shouldReconnect ||
      !this.hasActiveDemand() ||
      !isActiveBrokerSessionOwnerStampCurrent(owner)
    ) {
      return;
    }

    // The user became busy with an animation meanwhile: plan it for later.
    const deferredMs = this.getInteractionReconnectDelay();
    if (deferredMs > 0) {
      this.scheduleReconnect(deferredMs);
      return;
    }

    // Never dial a non-loopback remote WebSocket while the OS reports genuine link-down
    // (`NETWORK_LOST`), avoiding OkHttp/Okio Android buffer races on rapid pause -> resume
    // offline reconnect storms (`RTX5-MOBILE-4C`); wait cleanly for NetInfo recovery instead.
    if (!isLoopbackBridgeUrl(nextUrl) && isLinkDownNetwork()) {
      this.attemptReconnect();
      return;
    }

    // The broker API gave an empty address: there is nothing to connect to.
    if (!nextUrl) {
      // The old address was not empty: forget it and close its socket.
      if (this.url !== nextUrl) {
        this.url = nextUrl;
        this.teardownSocket();
      }

      // The reason stored by the lookup, used to pick the log message.
      const reason = this.pendingBrokerMarketBlockReason;

      // Write a developer note that matches the reason: not logged in, no
      // feed address, or no broker domain yet.
      if (shouldLogQuotesWsLifecycle()) {
        console.log(
          reason === 'logged_out'
            ? '[Quotes WS] Market data requires a logged-in broker session. Skipping public feed fallback.'
            : reason === 'feed_url'
              ? '[Quotes WS] Broker feed WebSocket URL is unavailable. Retrying with backoff.'
              : '[Quotes WS] No broker market WebSocket URL available for logged-in session. Waiting for broker domain.',
        );
      }

      // Plan the next try. There is no public fallback feed on purpose.
      this.attemptReconnect();

      return;
    }

    // The address changed: remember the new one and close the old socket,
    // because it is connected to the old address.
    if (this.url !== nextUrl) {
      this.url = nextUrl;
      this.teardownSocket();
    }

    // A socket to this address is already open or opening: do not create a
    // second one.
    if (this.ws?.readyState === WebSocket.OPEN || this.ws?.readyState === WebSocket.CONNECTING) {
      return;
    }

    // Detach any CLOSING(2) or CLOSED socket synchronously before dialing a
    // replacement so its handlers cannot race with the new socket.
    if (this.ws) {
      this.disposeStaleSocket(this.ws);
      this.ws = null;
    }

    try {
      // Keep a local copy of the address for the handlers below.
      // Enable bridge 16ms frame batching (`?batch=true`) on native `/ws/feed` sockets
      // to slash RN JS-bridge frame crossings under bursty quotes.
      let socketUrl = this.url;
      if (
        Platform.OS !== 'web' &&
        this.usesFeedProtocol() &&
        !/[?&]batch=/i.test(socketUrl)
      ) {
        socketUrl = `${socketUrl}${socketUrl.includes('?') ? '&' : '?'}batch=true`;
      }

      // Becomes true when this socket really opens. Some failure handling
      // differs before and after the open.
      let didOpen = false;

      // The new socket belongs to this session identity and owner stamp.
      this.socketIdentity = identity;
      this.socketOwnerStamp = owner;

      // Tell the feed health state that we are connecting.
      reportFeedConnecting(identity);

      // Create the socket. The helper adds the right handshake headers for
      // the system (on phones it sends an empty origin header, which the feed
      // server needs to accept a phone app).
      const socket = createFeedWebSocket(socketUrl, Platform.OS);

      // Remember it as the current socket.
      this.ws = socket;

      // ---- EVENT: the socket is open --------------------------------------
      socket.onopen = () => {
        // Safety check: if this is no longer the current socket, or the
        // session changed, close this old socket quietly and stop.
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionOwnerStampCurrent(owner)
        ) {
          this.disposeStaleSocket(socket);
          return;
        }

        // Telemetry: the socket opened, for this broker and session epoch.
        recordMarketDataEvent('socket_open', {
          transport: 'quotes_ws',
          brokerId: identity.brokerId,
          sessionEpoch: identity.sessionEpoch,
        });

        // Mark that this socket really opened.
        didOpen = true;

        // An earlier error backup timer is not needed any more.
        this.clearPreOpenErrorTimer();

        // Write a developer note with the private parts of the address hidden.
        if (shouldLogQuotesWsLifecycle()) {
          console.log('[Quotes WS] Connected to', redactMarketSocketUrl(socketUrl));
        }

        // The connection is ready.
        this.isConnected = true;

        // Remember when it opened, and start counting valid ticks from zero.
        // Both are needed to decide later that the socket is really healthy.
        this.connectedAt = Date.now();
        this.acceptedTicksSinceOpen = 0;
        this.lastFreshAcceptableTickAt = 0;

        // Start the silence clock now, as if a message just arrived.
        this.lastMessageAt = Date.now();

        // A new socket has no reported silence and no silence check yet.
        this.silenceStaleReported = false;
        this.lastSilenceCheckAt = 0;

        // We are online, so heal any stale offline state and stop waiting for the network.
        reportNetworkSuccess();
        this.clearNetInfoListener();

        // The server knows nothing about this new socket yet, so forget what
        // was sent or confirmed on the old one.
        this.resetTransportSubscriptionState();

        // Start the repeating silence check.
        this.startWatchdog();

        // Some symbols are wanted: subscribe them all on the new socket.
        if (this.activeSymbols.size > 0) {
          this.sendSubscription();
        }

        // Some candle streams are wanted: request them all on the new socket.
        if (this.activeCandleSubscriptions.size > 0) {
          this.sendCandleSubscriptionDiff();
        }

        // Ask the Quotes code to reload a price snapshot, to fill in prices
        // that changed while there was no socket.
        requestQuoteSnapshotReconcile(identity);

        // Heal candle history across a disconnect (for example code 1006):
        // any active chart context whose live ticks jumped past missing
        // intermediate candles, or whose cached seed went stale while the
        // socket was down, gets one bounded REST backfill. Feature-detected
        // and guarded so candle healing can never break socket open.
        try {
          if (typeof liveCandleStream.refreshHistoryAfterReconnect === 'function') {
            liveCandleStream.refreshHistoryAfterReconnect();
          }
        } catch {
          // Candle backfill is best-effort; the socket must stay open.
        }
      };

      // ---- EVENT: a message arrived ---------------------------------------
      socket.onmessage = (event) => {
        // Safety check: a message of an old socket or an old session is not
        // used. Close that socket quietly and stop.
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionOwnerStampCurrent(owner)
        ) {
          this.disposeStaleSocket(socket);
          return;
        }

        try {
          // The clock time now.
          const now = Date.now();

          // The message is text in JSON form. Parse BEFORE crediting liveness so
          // malformed/corrupt frames can never keep the silence watchdog suppressed.
          const payload = JSON.parse(event.data as string);

          // Valid JSON frame parsed: clear consecutive parse-error streak.
          this.consecutiveParseErrors = 0;

          // Error frames (`{"type":"error",...}`) are not market-data liveness;
          // log them without advancing `lastMessageAt` or clearing `silenceStaleReported`
          // so server error replies can never mask a silent upstream feed.
          // Single-pass scan for batched frames: avoids walking the array twice
          // (error pre-scan + ack fan-out) and skips ack extraction on plain ticks.
          const isPureErrorFrame = Array.isArray(payload)
            ? this.handleBatchedFrameAcksAndCheckPureErrors(payload)
            : extractFeedError(payload) !== null;

          if (!isPureErrorFrame) {
            // How long it was since the message before this one.
            const feedGapMs = now - this.lastMessageAt;

            // Restart the silence clock: a valid message just arrived.
            this.lastMessageAt = now;

            // The silence is over, so a new silence may be reported again later.
            this.silenceStaleReported = false;

            // Record the pause for developers when it was long.
            this.recordFeedGapIfNeeded(feedGapMs);
          }

          // First note server replies (subscribe answers and feed errors) on single frames;
          // batched arrays were already dispatched in the single pass above.
          if (!Array.isArray(payload)) {
            this.handleSubscriptionAckPayload(payload);
          }

          // Then let the tick processor handle the prices and candles in it.
          // If it accepted something and price or candle updates are waiting,
          // plan one flush for the next screen frame / 33ms tick.
          if (
            !isPureErrorFrame &&
            processIncomingPayload(this, payload) &&
            (this.pendingUpdates.size > 0 || this.pendingCandleTicks.size > 0)
          ) {
            scheduleFlush(this);
          }
        } catch (e) {
          this.consecutiveParseErrors += 1;
          recordMarketDataEvent('payload_dropped', {
            transport: 'quotes_ws',
            payloadType: 'frame',
            reason: 'parse_error',
            brokerId: identity.brokerId,
            sessionEpoch: identity.sessionEpoch,
          });
          // The text was not valid JSON (or reading it failed). Write a
          // developer note and rebuild the socket if corrupt frames repeat.
          if (shouldLogQuotesWsLifecycle()) {
            console.log('[Quotes WS] Parse error', redactDiagnosticValue(e));
          }
          if (this.consecutiveParseErrors >= QUOTE_WS_MAX_CONSECUTIVE_PARSE_ERRORS) {
            this.consecutiveParseErrors = 0;
            this.triggerInvisibleReconnect();
          }
        }
      };

      // ---- EVENT: the socket closed ---------------------------------------
      socket.onclose = (event) => {
        // The close event came, so the error backup timer is not needed.
        this.clearPreOpenErrorTimer();

        // A close of an old socket or of an old session: just clean it up.
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionOwnerStampCurrent(owner)
        ) {
          this.disposeStaleSocket(socket);
          return;
        }

        // Telemetry: the socket closed. Every close is a network kind of
        // failure here, with the close code and the session details.
        // Contract v3: /ws/feed has no auth and no special close codes. Any
        // close, including an HTTP 503 while the server restarts, reconnects
        // with the normal backoff.
        recordMarketDataEvent('socket_close', {
          transport: 'quotes_ws',
          category: 'transport',
          code: event?.code,
          brokerId: identity.brokerId,
          sessionEpoch: identity.sessionEpoch,
        });

        // Tell the feed health state that the socket closed.
        reportFeedSocketClosed(identity);

        // The socket closed before it ever opened: let the broker feed
        // handler close it and plan a retry. If it handled it, we are done.
        if (!didOpen && this.markBrokerSocketUnavailable(socketUrl, 'closed before open')) {
          return;
        }

        // Write a developer note.
        if (shouldLogQuotesWsLifecycle()) {
          console.log('[Quotes WS] Closed');
        }

        // Clean up the closed socket but keep the demand, then plan the next
        // try with the normal growing wait. No close reason stops the retries.
        this.teardownSocket(false);
        this.attemptReconnect();
      };

      // ---- EVENT: a connection error --------------------------------------
      socket.onerror = () => {
        // The error came before the socket opened (a failed handshake).
        if (!didOpen) {
          // Start a backup timer, in case the close event never comes.
          // React Native follows a failed handshake error with a close event.
          // Let onclose own the retry; the fallback covers a missing close.
          this.schedulePreOpenErrorFallback(socket, owner, identity);
          return;
        }

        // An error on an open socket: only write a developer note. A close
        // event always follows, and the close handler plans the retry.
        if (shouldLogQuotesWsLifecycle()) {
          console.log('[Quotes WS] Connection error (will auto-reconnect)');
        }
      };
    } catch (e) {
      // Creating the socket itself failed (for example a bad address).
      // Write a developer note with secrets hidden.
      if (shouldLogQuotesWsLifecycle()) {
        console.log(
          '[Quotes WS] Connection failed during initialization. Will retry.',
          redactDiagnosticValue(e),
        );
      }

      // Clean up whatever was created, then plan the next try.
      this.teardownSocket();
      this.attemptReconnect();
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 5.9: HELPERS FOR A FAILED OR OLD SOCKET
  // -------------------------------------------------------------------------

  // Backup plan for an error before the socket opened. Normally a close
  // event follows such an error and the close handler plans the retry. If
  // the close event does not come within 1.5 seconds, this timer does it.
  private schedulePreOpenErrorFallback(
    socket: WebSocket,
    owner: ActiveBrokerSessionOwnerStamp,
    identity: ActiveBrokerSessionIdentity,
  ): void {
    // Only one backup timer at a time: cancel an older one.
    this.clearPreOpenErrorTimer();

    // Start the backup timer.
    this.preOpenErrorTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.preOpenErrorTimer = null;

      // The socket was replaced or the session changed meanwhile: just close
      // the old socket quietly and stop.
      if (
        this.ws !== socket ||
        !isActiveBrokerSessionOwnerStampCurrent(owner)
      ) {
        this.disposeStaleSocket(socket);
        return;
      }

      // Write a developer note.
      if (shouldLogQuotesWsLifecycle()) {
        console.log('[Quotes WS] Broker market socket closed without handshake details. Retrying with transport backoff.');
      }

      // Do what the close handler would have done: report the close, clean up
      // the socket but keep the demand, and plan the next try.
      reportFeedSocketClosed(identity);
      this.teardownSocket(false);
      this.attemptReconnect();
    }, QUOTE_WS_PREOPEN_ERROR_CLOSE_WAIT_MS);
  }

  // Cancels the backup timer above, if it is waiting.
  private clearPreOpenErrorTimer(): void {
    // A timer exists: stop it and mark that none is waiting.
    if (this.preOpenErrorTimer) {
      clearTimeout(this.preOpenErrorTimer);
      this.preOpenErrorTimer = null;
    }
  }

  // Closes a socket that is not the current one any more (old socket or old
  // session). It touches only that socket and never the state of the
  // service, which may already belong to a newer socket.
  private disposeStaleSocket(socket: WebSocket): void {
    // Remove all event handlers, so this socket can no longer call us.
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try {
      // Close the connection.
      socket.close();
    } catch {
      // Stale socket cleanup is best-effort and never mutates the new owner.
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 5.10: FULL STOP (logout, broker or account switch)
  // -------------------------------------------------------------------------

  // Stops everything and forgets all demand. Used on logout and when the user
  // switches broker or account. After this the service is like new.
  public disconnect(): void {
    // Stop a running feed status check.
    cancelActiveFeedHealthProbe();

    // Make any running address lookup "too old" so its answer is ignored,
    // and mark that no lookup is running.
    this.socketResolutionGeneration += 1;
    this.isResolvingSocketUrl = false;

    // Forget the last failure reason.
    this.pendingBrokerMarketBlockReason = null;

    // Nobody wants a connection any more.
    this.shouldReconnect = false;

    // Start the reconnect counter from zero for the next login.
    this.reconnectAttempts = 0;

    // A silence check that is still running must not act any more.
    this.silenceCheckInFlight = false;

    // Cancel a waiting reconnect.
    this.clearReconnectTimer();

    // Stop waiting for the network to come back.
    this.clearNetInfoListener();

    // Forget the wanted symbols.
    this.activeSymbols.clear();

    // Forget what was sent to or confirmed by the server.
    this.resetTransportSubscriptionState();

    // Forget the fixed list and every demand count (symbols, store, candles).
    this.stickySymbols.clear();
    this.symbolConsumerCounts.clear();
    this.storeConsumerCounts.clear();
    this.normalizedStoreConsumerSymbols.clear();
    this.wildcardStoreConsumers = 0;
    this.candleConsumerCounts.clear();

    // Forget the wanted candle streams.
    this.activeCandleSubscriptions.clear();

    // Forget the last tick of each symbol.
    this.lastAcceptedTickBySymbol.clear();

    // Clear listeners and emit caches on full logout/session-reset teardown so
    // unmounted closures cannot leak across sessions.
    this.tickListeners.clear();
    this.tickListenersSnapshot = QuotesWebSocketService.EMPTY_GLOBAL_TICK_LISTENERS;
    this.symbolListeners.clear();
    this.symbolTickListenersCache.clear();
    this.confirmedTickSymbolCache.clear();
    this.diagnosticLogCounts.clear();
    this.listenerErrorLogState.symbol.count = 0;
    this.listenerErrorLogState.symbol.lastLoggedAt = 0;
    this.listenerErrorLogState.tick.count = 0;
    this.listenerErrorLogState.tick.lastLoggedAt = 0;

    // The socket belongs to no session now.
    this.socketIdentity = null;

    // Reset the "healthy connection" measurements.
    this.connectedAt = 0;
    this.acceptedTicksSinceOpen = 0;
    this.lastFreshAcceptableTickAt = 0;
    this.needsLoopbackReadyCheckOnWake = false;

    // Close the socket.
    this.teardownSocket();
  }

  // -------------------------------------------------------------------------
  // SECTION 5.11: THE SILENCE WATCHDOG
  // The feed server sends no keep-alive messages, and a quiet market can be
  // silent for a long time. So silence alone does not mean "broken":
  //   - silent for more than 8 seconds  -> show the prices as stale (grey),
  //                                        but keep the socket open;
  //   - silent for 60 seconds or more   -> ask the server if the market is
  //                                        open; only then rebuild the socket.
  // A really dead socket is noticed through its close or error event.
  // -------------------------------------------------------------------------

  // Starts the repeating silence check (every 3 seconds).
  private startWatchdog(): void {
    // Only one watchdog at a time: stop an older one first.
    this.stopWatchdog();

    // Run the check below again and again.
    this.watchdogInterval = setInterval(() => {
      // Never write subscribe retries or launch REST probes while backgrounded,
      // during iOS swipe-home `inactive`, or while timed fetches are suspended/quiesced.
      if (!this.isAppActive || AppState.currentState === 'background') {
        return;
      }
      if (Platform.OS === 'ios' && AppState.currentState !== 'active') {
        return;
      }
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const apiLatency = require('../../../utils/apiLatency') as {
          isTimedFetchBackgroundSuspended?: () => boolean;
          isTimedFetchOtaReloadQuiesced?: () => boolean;
        };
        if (
          apiLatency?.isTimedFetchBackgroundSuspended?.() ||
          apiLatency?.isTimedFetchOtaReloadQuiesced?.()
        ) {
          return;
        }
      } catch {
        // Pure-Node sandbox tests may omit apiLatency.
      }

      // The socket is not open: there is nothing to watch.
      if (!this.isConnected || this.ws?.readyState !== WebSocket.OPEN) return;

      // No screen needs data: silence does not matter.
      if (!this.hasActiveDemand()) return;

      // The socket has no owner stamp, or its session is not current any
      // more: close it (keep the demand) and stop this check.
      if (
        !this.socketOwnerStamp ||
        !isActiveBrokerSessionOwnerStampCurrent(this.socketOwnerStamp)
      ) {
        this.teardownSocket(false);
        return;
      }

      // The clock time now.
      const now = Date.now();

      // Re-send any desired symbols whose subscribe frame went unacknowledged/quiet.
      this.resendStalePendingSubscriptions(now);

      // How long the socket has been silent.
      const silentFor = now - this.lastMessageAt;

      // Ask the silence rules what to do: nothing, mark stale, or check the
      // market and then maybe reconnect.
      const action = decideQuoteSocketSilenceAction(silentFor);

      // Short silence: all is fine.
      if (action === 'none') {
        return;
      }

      // Long enough silence: report it once to the feed health state, which
      // greys out the prices. The socket stays open in this stage.
      // > 8 s (QUOTE_WS_SILENT_STALE_MS): grey prices out, keep the socket open.
      // Quiet symbols / closed markets legitimately stop sending frames.
      if (!this.silenceStaleReported && this.socketIdentity) {
        this.silenceStaleReported = true;
        reportFeedSilence(this.socketIdentity, now);
      }

      // Very long silence: check if the market is open before doing more.
      // Verify market-open and recover half-open sockets using the policy-derived
      // platform stale window (scaled on low-bandwidth networks to prevent dual REST
      // probe + reconnect thrashing) instead of waiting a full 60s while the market is open.
      const basePlatformSilentReconnectMs =
        Platform.OS === 'ios'
          ? IOS_QUOTE_WS_SILENT_RECONNECT_MS
          : ANDROID_QUOTE_WS_SILENT_RECONNECT_MS;
      const platformSilentReconnectMs = isLowBandwidthNetwork()
        ? Math.round(basePlatformSilentReconnectMs * QUOTE_WS_LOW_BANDWIDTH_SILENT_MULTIPLIER)
        : basePlatformSilentReconnectMs;
      if (
        action === 'check_market_then_reconnect' ||
        silentFor >= platformSilentReconnectMs
      ) {
        this.checkMarketThenReconnectAfterSilence(now, platformSilentReconnectMs);
      }
    }, QUOTE_WS_WATCHDOG_INTERVAL_MS);
  }

  // Runs after a very long silence. Asks the server for the market status
  // and rebuilds the socket only when the market is (or may be) open.
  /**
   * QUOTE_WS_SILENT_RECONNECT_MS (or IOS_QUOTE_WS_SILENT_RECONNECT_MS on iOS)
   * without any frame: reconnect only when /market/status shows a subscribed
   * symbol open (unknown counts as open). The feed status endpoint is probed at
   * the same moment for diagnostics only; its verdict never stops or restarts
   * the socket.
   */
  private checkMarketThenReconnectAfterSilence(
    now: number,
    silentReconnectWindowMs: number = QUOTE_WS_SILENT_RECONNECT_MS,
  ): void {
    // Do not start a second check while one is running, and do not check
    // again before another full silence window has passed since the last one.
    if (
      this.silenceCheckInFlight ||
      (this.lastSilenceCheckAt > 0 && now - this.lastSilenceCheckAt < silentReconnectWindowMs)
    ) {
      return;
    }

    // Remember the socket and its owner stamp, to see later if they changed.
    const socket = this.ws;
    const owner = this.socketOwnerStamp;

    // No socket or no owner: nothing to check.
    if (!socket || !owner) {
      return;
    }

    // Mark that a check is running, and when it started.
    this.silenceCheckInFlight = true;
    this.lastSilenceCheckAt = now;

    // Also start a feed status check, only for diagnostics. We do not wait
    // for it, and its answer never closes or opens the socket.
    void probeActiveFeedHealth(owner);

    // A copy of the wanted symbols, for the market open check.
    const symbols = Array.from(this.activeSymbols);

    // Ask the server which markets are open. We do not wait here.
    void fetchAllMarketStatuses()

      // Is any of our symbols open (or unknown, which counts as open)?
      .then((statuses): boolean | null => isMarketOpenForSymbols(statuses, symbols))

      // Network/2G failure fetching market status: do NOT blindly assume market-open
      // every 15s (which causes a thrash reconnect loop on weak cellular); return null
      // so we only force reconnect after an extended 60s silence window.
      .catch(() => null)

      // Now act on the answer.
      .then((marketOpen) => {
        // The check is finished.
        this.silenceCheckInFlight = false;

        // Stop when things changed meanwhile: the socket was replaced, the
        // session changed, or a message arrived (the silence is over).
        const silentForMs = Date.now() - this.lastMessageAt;
        if (
          this.ws !== socket ||
          !isActiveBrokerSessionOwnerStampCurrent(owner) ||
          silentForMs < silentReconnectWindowMs
        ) {
          return;
        }

        // Market explicitly closed, or status check failed while silence is still under 60s.
        if (marketOpen === false || (marketOpen === null && silentForMs < 60_000)) {
          return;
        }

        // Write a developer note.
        if (shouldLogQuotesWsLifecycle()) {
          console.log(
            `[Quotes WS] No frames for ${Math.round(silentReconnectWindowMs / 1000)}s while the market is open. Reconnecting.`,
          );
        }

        // The market is open but nothing arrives: the socket is probably
        // stuck. Rebuild it quietly.
        this.triggerInvisibleReconnect();
      });
  }

  // Stops the repeating silence check, if it runs.
  private stopWatchdog(): void {
    // A timer exists: stop it and mark that none runs.
    if (this.watchdogInterval) {
      clearInterval(this.watchdogInterval);
      this.watchdogInterval = null;
    }
  }

  // Developer diagnostics: records a long pause between two messages, so
  // slow or stuck price updates can be found later.
  private recordFeedGapIfNeeded(feedGapMs: number): void {
    // No screen needs data: a pause is expected, do not record it.
    if (!this.hasActiveDemand()) {
      return;
    }

    // A pause shorter than 1.2 seconds is normal: do not record it.
    if (feedGapMs < 1_200) {
      return;
    }

    // Record at most one pause every 5 seconds, to keep the records small.
    const now = Date.now();
    if (now - this.lastRecordedFeedGapAt < 5_000) {
      return;
    }

    // Remember when we recorded, and record the pause with the symbol count.
    this.lastRecordedFeedGapAt = now;
    recordUiFeedGap('quotes.ws.gap', feedGapMs, `${this.activeSymbols.size} active symbol(s)`);
  }

  // -------------------------------------------------------------------------
  // SECTION 5.12: DEMAND (which symbols and candles the screens want)
  // Callers only change counts or lists here. The two sync methods at the
  // end of this section then compare the new demand with the old one and
  // subscribe, unsubscribe, connect or plan an idle close as needed.
  // -------------------------------------------------------------------------

  // Adds demand for a group of symbols whose prices must be written into the
  // shared store. Each call counts one more user per symbol; it does not
  // remove symbols that other callers want.
  /**
   * Subscribes to tick updates for a batch of symbols.
   * Does not overwrite existing active symbols.
   */
  public subscribe(symbols: string[]): void {
    let hasWildcard = false;
    let transportInput: string[] = symbols;
    if (symbols.includes('*')) {
      hasWildcard = true;
      transportInput = symbols.filter((s) => s !== '*');
    }
    if (hasWildcard) {
      this.wildcardStoreConsumers += 1;
    }

    // Turn the names into server spellings and count one more user for each (in place).
    const demandChanged =
      transportInput.length > 0 &&
      applyQuoteSubscriptionDeltaInPlace(
        this.storeConsumerCounts,
        expandQuoteTransportSymbols(transportInput),
        1,
      );
    if (demandChanged) {
      this.rebuildNormalizedStoreConsumerSymbols();
    }

    // Debug note (at most 20 such notes).
    this.logCandleFeed('subscribe_requested', { symbols }, 20);

    // Rebuild the wanted symbol list only when membership changed or disconnected.
    if (demandChanged || !this.isConnected) {
      this.syncActiveSymbols();
    }
  }

  // Removes demand that was added with the method above (one user less each).
  public unsubscribe(symbols: string[]): void {
    let hasWildcard = false;
    let transportInput: string[] = symbols;
    if (symbols.includes('*')) {
      hasWildcard = true;
      transportInput = symbols.filter((s) => s !== '*');
    }
    if (hasWildcard) {
      this.wildcardStoreConsumers = Math.max(0, this.wildcardStoreConsumers - 1);
    }

    // Turn the names into server spellings and count one user less for each (in place).
    const demandChanged =
      transportInput.length > 0 &&
      applyQuoteSubscriptionDeltaInPlace(
        this.storeConsumerCounts,
        expandQuoteTransportSymbols(transportInput),
        -1,
      );
    if (demandChanged) {
      this.rebuildNormalizedStoreConsumerSymbols();
    }

    // Debug note (at most 20 such notes).
    this.logCandleFeed('unsubscribe_requested', { symbols }, 20);

    // Rebuild the wanted symbol list only when membership changed.
    if (demandChanged) {
      this.syncActiveSymbols();
    }
  }

  // Replaces the whole fixed (sticky) symbol list. The Quotes screen sets it
  // to its visible list, and to an empty list when it goes away.
  /** Exact override for the active symbol subscription list. */
  public setSubscriptions(symbols: string[]): void {
    // Store the new list in server spellings, without duplicates.
    this.stickySymbols = new Set(expandQuoteTransportSymbols(symbols));

    // Rebuild the wanted symbol list and act on the change.
    this.syncActiveSymbols();
  }

  // Asks for live candles of one symbol and one time frame (for the chart).
  // Gives back a function that removes this demand again.
  public subscribeToCandles(symbol: string, tf: string): () => void {
    // Build the record of this candle stream (cleaned symbol, time frame and
    // the time frame name the server uses). Null when the input is invalid.
    const subscription = createCandleFeedSubscription(symbol, tf);

    // Invalid input: nothing to ask for. Give back a stop function that does
    // nothing, so the caller can still call it safely.
    if (!subscription) {
      return () => { };
    }

    // Count one more user of this candle stream.
    this.candleConsumerCounts.set(
      subscription.key,
      (this.candleConsumerCounts.get(subscription.key) ?? 0) + 1,
    );

    // Remember the stream as wanted.
    this.activeCandleSubscriptions.set(subscription.key, subscription);

    // Debug note (at most 20 such notes).
    this.logCandleFeed('subscribe_candle_channels_requested', {
      symbol: subscription.symbol,
      tf: subscription.tf,
      bridgeTf: subscription.bridgeTf,
    }, 20);

    // Act on the new candle demand (send the request or connect).
    this.syncActiveCandleSubscriptions();

    // Remembers if the stop function already ran, so a second call is harmless.
    let unsubscribed = false;

    // The stop function given to the caller.
    return () => {
      // Already stopped: do nothing.
      if (unsubscribed) return;

      // Mark as stopped.
      unsubscribed = true;

      // The number of users after this one leaves.
      const nextCount = (this.candleConsumerCounts.get(subscription.key) ?? 0) - 1;

      // Nobody uses the stream any more: forget its count and the stream.
      if (nextCount <= 0) {
        this.candleConsumerCounts.delete(subscription.key);
        this.activeCandleSubscriptions.delete(subscription.key);
      } else {
        // Others still use it: only store the smaller count.
        this.candleConsumerCounts.set(subscription.key, nextCount);
      }

      // Act on the changed candle demand (it may send a stop request).
      this.syncActiveCandleSubscriptions();
    };
  }

  // Sends the server the difference between all wanted symbols and what was
  // already sent. Right after a new socket opens this means "all of them".
  private sendSubscription(): void {
    this.sendSubscriptionDiff(new Set(this.activeSymbols));
  }

  // Coalesces same-turn synchronous multi-symbol subscribe/unsubscribe loops
  // (e.g. `useWatchlistLiveQuotes` mounting or unmounting 20 symbols) into a
  // single wire diff in the same microtask checkpoint (0ms wall-clock delay).
  private scheduleCoalescedSubscriptionSync(): void {
    if (this.pendingSubscriptionSync) {
      return;
    }
    this.pendingSubscriptionSync = true;
    const generation = this.subscriptionSyncGeneration;
    const flush = () => {
      this.pendingSubscriptionSync = false;
      if (generation !== this.subscriptionSyncGeneration || !this.isConnected) {
        return;
      }
      this.sendSubscription();
    };
    if (typeof queueMicrotask === 'function') {
      queueMicrotask(flush);
    } else {
      void Promise.resolve().then(flush);
    }
  }

  // Rebuilds the wanted symbol list from the fixed list and all counts, and
  // acts on the change: subscribe, unsubscribe, connect, or plan an idle close.
  private syncActiveSymbols(): void {
    // Build the wanted set directly from already-normalized keys while deduping
    // case-equivalent spellings (e.g. `XAUUSDm` vs `XAUUSDM`, `EURUSD.pro` vs `EURUSD.PRO`)
    // in favor of the broker-exact mixed-case suffix so two screens never create
    // duplicate subscriptions or trigger an 8s re-subscribe loop.
    const preferredByCanonical = new Map<string, string>();
    const addPreferredSymbol = (rawSymbol: string) => {
      const symbol = normalizeQuoteTransportSymbol(rawSymbol);
      if (!symbol) return;
      const canonical = normalizeSymbol(symbol);
      if (!canonical) return;
      const existing = preferredByCanonical.get(canonical);
      if (!existing) {
        preferredByCanonical.set(canonical, symbol);
        return;
      }
      // Prefer a spelling containing a broker-exact lowercase suffix over all-caps.
      if (existing === canonical && symbol !== canonical) {
        preferredByCanonical.set(canonical, symbol);
      }
    };

    for (const rawSymbol of this.stickySymbols) {
      addPreferredSymbol(rawSymbol);
    }
    this.symbolConsumerCounts.forEach((count, symbol) => {
      if (count > 0 && symbol) addPreferredSymbol(symbol);
    });
    this.storeConsumerCounts.forEach((count, symbol) => {
      if (count > 0 && symbol) addPreferredSymbol(symbol);
    });

    const nextActiveSymbols = new Set<string>(preferredByCanonical.values());

    // Did the list change? It did when the size differs, or when the new
    // list holds a symbol that the old list does not have.
    let changed = nextActiveSymbols.size !== this.activeSymbols.size;
    if (!changed) {
      for (const symbol of nextActiveSymbols) {
        if (!this.activeSymbols.has(symbol)) {
          changed = true;
          break;
        }
      }
    }

    // No change in the list.
    if (!changed) {
      // Still, if symbols are wanted and there is no connection, connect.
      if (this.activeSymbols.size > 0 && !this.isConnected) {
        this.connect();
      }

      return;
    }

    // Store the new wanted list.
    this.activeSymbols = nextActiveSymbols;

    // No symbol is wanted any more.
    if (this.activeSymbols.size === 0) {
      // The socket is open and still carries symbols: coalesce unsubscribe
      // diffs so same-turn cleanup + re-subscribe emits zero churn.
      if (this.isConnected && this.sentSymbols.size > 0) {
        this.scheduleCoalescedSubscriptionSync();
      }

      // Candle streams are still wanted, so the socket is still needed.
      if (this.hasActiveDemand()) {
        // Do not close it, and connect if it is not connected.
        this.cancelIdleTeardown();
        if (!this.isConnected) {
          this.connect();
        }

        return;
      }

      // Nothing at all is wanted: close the socket after a grace time, in
      // case a new screen asks for data a moment later.
      this.scheduleIdleTeardown();

      return;
    }

    // Some symbols are wanted: the socket must stay, so cancel an idle close.
    this.cancelIdleTeardown();

    // Connected: coalesce same-turn diffs into one batched wire frame.
    if (this.isConnected) {
      this.scheduleCoalescedSubscriptionSync();
      return;
    }

    // Not connected: connect. The open handler sends all wanted symbols.
    this.connect();
  }

  // Acts on a change of the candle demand: send start or stop requests,
  // connect, or plan an idle close.
  private syncActiveCandleSubscriptions(): void {
    // No candle stream is wanted any more.
    if (this.activeCandleSubscriptions.size === 0) {
      // The socket is open and still carries candle streams: stop them.
      if (this.isConnected && this.sentCandleSubscriptions.size > 0) {
        this.sendCandleSubscriptionDiff();
      }

      // When no symbol is wanted either, close the socket after a grace time.
      if (!this.hasActiveDemand()) {
        this.scheduleIdleTeardown();
      }

      return;
    }

    // Some candle streams are wanted: the socket must stay.
    this.cancelIdleTeardown();

    // Connected: send only the difference to the server.
    if (this.isConnected) {
      this.sendCandleSubscriptionDiff();
      return;
    }

    // Not connected: connect. The open handler sends all wanted streams.
    this.connect();
  }

  // -------------------------------------------------------------------------
  // SECTION 5.13: CLOSE AN IDLE SOCKET AFTER A GRACE TIME
  // -------------------------------------------------------------------------

  // Plans to close the socket when nothing is wanted. It waits 1.5 seconds
  // first, because a chart symbol switch drops the demand to zero for a
  // moment before the new symbol is asked for.
  /**
   * Tears the socket down only if demand is still zero after the grace period
   * (see QUOTE_WS_IDLE_TEARDOWN_GRACE_MS). While waiting, the socket stays
   * open but unsubscribed, and a closed socket is not reconnected because
   * reconnect paths require active demand.
   */
  private scheduleIdleTeardown(): void {
    // A close is already planned: do not plan a second one.
    if (this.idleTeardownTimer !== null) {
      return;
    }

    // Start the grace timer.
    this.idleTeardownTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.idleTeardownTimer = null;

      // Demand came back during the grace time: keep the socket.
      if (this.hasActiveDemand()) {
        return;
      }

      // Still nothing wanted: stop wanting a connection,
      this.shouldReconnect = false;

      // start the reconnect counter from zero,
      this.reconnectAttempts = 0;

      // cancel a waiting reconnect,
      this.clearReconnectTimer();

      // stop waiting for the network,
      this.clearNetInfoListener();

      // and close the socket.
      this.teardownSocket();
    }, QUOTE_WS_IDLE_TEARDOWN_GRACE_MS);
  }

  // Cancels a planned idle close, because something is wanted again.
  private cancelIdleTeardown(): void {
    // A timer exists: stop it and mark that none is waiting.
    if (this.idleTeardownTimer !== null) {
      clearTimeout(this.idleTeardownTimer);
      this.idleTeardownTimer = null;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 5.14: SEND SUBSCRIBE AND UNSUBSCRIBE MESSAGES
  // Only the difference between "wanted" and "already sent" is sent, so the
  // server never gets the same request twice.
  // -------------------------------------------------------------------------

  // Sends one message to the server, but only while the socket is open.
  private send(msg: any): void {
    // The socket is open: turn the message object into JSON text and send it.
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  // True when the current address ends with the feed path. Such a socket
  // speaks the feed message format (symbols lists). Other addresses speak
  // the older channel format (one tick channel per symbol).
  private usesFeedProtocol(): boolean {
    return /\/ws\/feed(?:\?|$)/.test(this.url);
  }

  // Compares the wanted symbols with the symbols already sent, then sends
  // one unsubscribe message for the extra ones and one subscribe message for
  // the missing ones. It also updates the bookkeeping sets.
  private sendSubscriptionDiff(nextDesiredSymbols: Set<string>): void {
    // Wanted but not sent yet: these must be subscribed.
    const subscribeSymbols = Array.from(nextDesiredSymbols).filter((symbol) => !this.sentSymbols.has(symbol));

    // Sent but not wanted any more: these must be unsubscribed.
    const unsubscribeSymbols = Array.from(this.sentSymbols).filter((symbol) => !nextDesiredSymbols.has(symbol));

    // There is something to unsubscribe.
    if (unsubscribeSymbols.length > 0) {
      // Send the stop message in the format of this socket: a symbol list for `/ws/feed`,
      // or one singular `channel` message per symbol for `/ws/v2` (gateway ignores `channels` arrays).
      if (this.usesFeedProtocol()) {
        this.send({ type: 'unsubscribe', symbols: unsubscribeSymbols });
      } else {
        unsubscribeSymbols.forEach((symbol) => {
          this.send({ action: 'unsubscribe', channel: createTickChannel(symbol) });
        });
      }

      // Update the bookkeeping for each stopped symbol.
      unsubscribeSymbols.forEach((symbol) => {
        // It is no longer sent and no longer confirmed,
        this.sentSymbols.delete(symbol);
        this.confirmedSymbols.delete(symbol);

        // no subscribe is waiting for it,
        this.pendingSubscribeSymbols.delete(symbol);
        this.pendingSubscribeSentAt.delete(symbol);

        // and its unsubscribe now waits for the server reply.
        this.pendingUnsubscribeSymbols.add(symbol);
      });
      this.confirmedTickSymbolCache.clear();

      // Debug note (at most 20 such notes).
      this.logCandleFeed('unsubscribe_diff_sent', { symbols: unsubscribeSymbols }, 20);
    }

    // There is something to subscribe.
    if (subscribeSymbols.length > 0) {
      const sentAt = Date.now();
      // Send the start message in the format of this socket: a symbol list for `/ws/feed`,
      // or one singular `channel` message per symbol for `/ws/v2`.
      if (this.usesFeedProtocol()) {
        this.send({ type: 'subscribe', symbols: subscribeSymbols });
      } else {
        subscribeSymbols.forEach((symbol) => {
          this.send({ action: 'subscribe', channel: createTickChannel(symbol) });
        });
      }

      // Update the bookkeeping for each started symbol.
      subscribeSymbols.forEach((symbol) => {
        // It is now sent,
        this.sentSymbols.add(symbol);

        // no unsubscribe is waiting for it,
        this.pendingUnsubscribeSymbols.delete(symbol);

        // and its subscribe now waits for the server reply.
        this.pendingSubscribeSymbols.add(symbol);
        this.pendingSubscribeSentAt.set(symbol, sentAt);
      });

      // Debug note (at most 20 such notes).
      this.logCandleFeed('subscribe_diff_sent', { symbols: subscribeSymbols }, 20);
    }
  }

  // Re-sends subscribe frames for desired symbols that never received an ack or
  // first tick within `QUOTE_WS_PENDING_SUBSCRIBE_RESEND_MS`, preventing a single
  // dropped subscribe frame from leaving a symbol permanently frozen.
  private resendStalePendingSubscriptions(now: number): void {
    if (!this.isConnected || this.ws?.readyState !== WebSocket.OPEN) {
      return;
    }
    if (this.pendingSubscribeSymbols.size === 0) {
      return;
    }

    const retrySymbols: string[] = [];
    for (const symbol of this.pendingSubscribeSymbols) {
      if (!this.activeSymbols.has(symbol) || this.confirmedSymbols.has(symbol)) {
        this.pendingSubscribeSymbols.delete(symbol);
        this.pendingSubscribeSentAt.delete(symbol);
        continue;
      }
      const sentAt = this.pendingSubscribeSentAt.get(symbol) ?? 0;
      if (now - sentAt >= QUOTE_WS_PENDING_SUBSCRIBE_RESEND_MS) {
        retrySymbols.push(symbol);
      }
    }

    if (retrySymbols.length === 0) {
      return;
    }

    if (this.usesFeedProtocol()) {
      this.send({ type: 'subscribe', symbols: retrySymbols });
    } else {
      retrySymbols.forEach((symbol) => {
        this.send({ action: 'subscribe', channel: createTickChannel(symbol) });
      });
    }

    retrySymbols.forEach((symbol) => {
      this.pendingSubscribeSentAt.set(symbol, now);
    });
    this.logCandleFeed('subscribe_resend_unacked', { symbols: retrySymbols }, 20);
  }

  // The same idea for candle streams: stop the streams that are no longer
  // wanted, and start the wanted streams that were not requested yet.
  private sendCandleSubscriptionDiff(): void {
    // Sent before but not wanted any more: these must be stopped.
    const unsubscribeSubscriptions = Array.from(this.sentCandleSubscriptions.entries())
      .filter(([key]) => !this.activeCandleSubscriptions.has(key))
      .map(([, subscription]) => subscription);

    // Wanted but not sent yet: these must be started.
    const subscribeSubscriptions = Array.from(this.activeCandleSubscriptions.entries())
      .filter(([key]) => !this.sentCandleSubscriptions.has(key))
      .map(([, subscription]) => subscription);

    // Build one stop message per symbol and time frame, and send each one.
    for (const message of buildFeedCandleSubscriptionMessages('unsubscribe', unsubscribeSubscriptions)) {
      // Send the message.
      this.send(message);

      // Debug note (at most 20 such notes).
      this.logCandleFeed('unsubscribe_candles_sent', {
        symbol: message.symbol,
        tf: message.tf,
      }, 20);
    }

    // The stopped streams are no longer "sent".
    unsubscribeSubscriptions.forEach((subscription) => {
      this.sentCandleSubscriptions.delete(subscription.key);
    });

    // Build one start message per symbol and time frame, and send each one.
    for (const message of buildFeedCandleSubscriptionMessages('subscribe', subscribeSubscriptions)) {
      // Send the message.
      this.send(message);

      // Debug note (at most 20 such notes).
      this.logCandleFeed('subscribe_candles_sent', {
        symbol: message.symbol,
        tf: message.tf,
      }, 20);
    }

    // Remember the started streams as "sent".
    subscribeSubscriptions.forEach((subscription) => {
      this.sentCandleSubscriptions.set(subscription.key, subscription);
    });
  }

  // -------------------------------------------------------------------------
  // SECTION 5.15: SERVER REPLIES (acks and errors)
  // -------------------------------------------------------------------------

  // Single-pass helper for batched array frames: dispatches control/ack/error
  // items while skipping ack extraction on plain live ticks, and reports whether
  // every element in a non-empty batch was a feed error frame.
  private handleBatchedFrameAcksAndCheckPureErrors(items: unknown[]): boolean {
    if (items.length === 0) {
      return false;
    }
    let allErrors = true;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const itemType = (item as Record<string, unknown>).type;
        if (itemType === 'tick') {
          allErrors = false;
          continue;
        }
        if (itemType === 'error') {
          if (extractFeedError(item) === null) {
            allErrors = false;
          }
          this.handleSubscriptionAckPayload(item);
          continue;
        }
        if (
          itemType === 'subscribed' ||
          itemType === 'unsubscribed' ||
          itemType === 'subscribed_candles' ||
          itemType === 'unsubscribed_candles'
        ) {
          allErrors = false;
          this.handleSubscriptionAckPayload(item);
          continue;
        }
      }
      if (extractFeedError(item) === null) {
        allErrors = false;
      }
      this.handleSubscriptionAckPayload(item);
    }
    return allErrors;
  }

  // Looks at one incoming message for server replies: feed errors, candle
  // stream replies and symbol subscribe replies. Price ticks are not handled
  // here; the tick processor does that.
  private handleSubscriptionAckPayload(payload: unknown): void {
    // The server can send a list of messages in one frame: handle each one.
    if (Array.isArray(payload)) {
      payload.forEach((item) => this.handleSubscriptionAckPayload(item));
      return;
    }

    // Is it a feed error message?
    const feedError = extractFeedError(payload);
    if (feedError) {
      // Only note it for developers (at most 5 notes). Nothing else to do.
      // e.g. {"type":"error","code":"unsupported_request","request":"ping"}.
      // The server keeps the socket open, so this is informational only.
      this.logCandleFeed('feed_error_frame', feedError, 5);
      return;
    }

    // Is it a reply about candle streams?
    const candleAck = extractCandleSubscriptionAck(payload);
    if (candleAck) {
      // Only note it for developers (at most 20 notes).
      this.logCandleFeed('candle_subscription_ack', candleAck, 20);
      return;
    }

    // Is it a reply about price symbols? If not, there is nothing to do here.
    const ack = extractSubscriptionAck(payload);
    if (!ack) {
      return;
    }

    // The session identity and owner stamp of the socket.
    const identity = this.socketIdentity;
    const owner = this.socketOwnerStamp;

    // A reply for an old session must not change our bookkeeping.
    if (!identity || !owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) {
      return;
    }

    // The symbols of the reply in server spelling, matched case-insensitively
    // against tracked broker-exact suffixes (`EURUSD.pro`, `XAUUSDm`) so an
    // uppercase/lowercase ack always confirms the exact subscribed entry.
    const symbols = expandQuoteTransportSymbols(ack.symbols);
    const matchedTargets = this.resolveTrackedSymbolAliases(symbols);

    // Update the bookkeeping of each symbol.
    matchedTargets.forEach((symbol) => {
      // The server confirms a subscribe.
      if (ack.type === 'subscribed') {
        // Nothing is waiting for this symbol any more,
        this.pendingSubscribeSymbols.delete(symbol);
        this.pendingSubscribeSentAt.delete(symbol);
        this.pendingUnsubscribeSymbols.delete(symbol);

        // it counts as sent,
        this.sentSymbols.add(symbol);

        // and it is confirmed, but only while we still want it.
        if (this.activeSymbols.has(symbol)) {
          this.confirmedSymbols.add(symbol);
        }

        return;
      }

      // The server confirms an unsubscribe: forget the symbol everywhere.
      this.pendingUnsubscribeSymbols.delete(symbol);
      this.pendingSubscribeSymbols.delete(symbol);
      this.pendingSubscribeSentAt.delete(symbol);
      this.confirmedSymbols.delete(symbol);
      this.sentSymbols.delete(symbol);
    });

    // Telemetry: the kind of reply, how many symbols, and the session details.
    recordMarketDataEvent('subscribe_ack', {
      transport: 'quotes_ws',
      operation: ack.type,
      symbolCount: symbols.length,
      brokerId: identity.brokerId,
      sessionEpoch: identity.sessionEpoch,
    });

    // Debug note (at most 20 such notes).
    this.logCandleFeed('subscription_ack', { type: ack.type, symbols }, 20);
  }

  // Resolves broker-exact tracked spellings (`EURUSD.pro`, `XAUUSDm`) whose canonical
  // uppercase key matches any symbol in `symbols`, preventing case-folding mismatches
  // between subscribed names and server ack/tick names from stranding entries in
  // `pendingSubscribeSymbols` and triggering an 8s re-subscribe loop.
  private resolveTrackedSymbolAliases(symbols: string[]): string[] {
    if (symbols.length === 0) {
      return [];
    }
    const canonicalSet = new Set<string>();
    const resolved = new Set<string>();
    for (let i = 0; i < symbols.length; i += 1) {
      const sym = symbols[i];
      if (!sym) continue;
      resolved.add(sym);
      const canonical = normalizeSymbol(sym);
      if (canonical) {
        canonicalSet.add(canonical);
      }
    }
    if (canonicalSet.size === 0) {
      return Array.from(resolved);
    }
    const matchSet = (tracked: Set<string>) => {
      for (const candidate of tracked) {
        if (canonicalSet.has(normalizeSymbol(candidate))) {
          resolved.add(candidate);
        }
      }
    };
    matchSet(this.activeSymbols);
    matchSet(this.sentSymbols);
    matchSet(this.pendingSubscribeSymbols);
    matchSet(this.pendingUnsubscribeSymbols);
    return Array.from(resolved);
  }

  // Marks symbols as confirmed because a tick for them arrived. A tick is
  // proof that the server sends the symbol, even without a reply message.
  private markSymbolsConfirmed(symbols: string[]): void {
    // The given names in server spelling, plus any case-equivalent tracked entries
    // (`EURUSD.pro` / `XAUUSDm`) in `activeSymbols` or `pendingSubscribeSymbols`.
    const transportSymbols = this.resolveTrackedSymbolAliases(expandQuoteTransportSymbols(symbols));

    // Update each symbol.
    transportSymbols.forEach((symbol) => {
      // A symbol we do not want any more is not marked.
      if (!this.activeSymbols.has(symbol)) {
        return;
      }

      // It counts as sent, nothing is waiting for it, and it is confirmed.
      this.sentSymbols.add(symbol);
      this.pendingSubscribeSymbols.delete(symbol);
      this.pendingSubscribeSentAt.delete(symbol);
      this.pendingUnsubscribeSymbols.delete(symbol);
      this.confirmedSymbols.add(symbol);
    });
  }

  // -------------------------------------------------------------------------
  // SECTION 5.16: RECONNECT AFTER A FAILURE
  // First check the network. Offline: wait for the network to come back.
  // Online: wait a random, growing time (backoff with jitter), then connect.
  // -------------------------------------------------------------------------

  // Plans the next connection try after a failure or a close.
  private attemptReconnect(): void {
    // Do nothing when: the app is in the background, no connection is
    // wanted, no screen needs data, or a reconnect timer is already waiting.
    if (
      !this.isAppActive ||
      AppState.currentState === 'background' ||
      !this.shouldReconnect ||
      !this.hasActiveDemand() ||
      this.reconnectTimer
    ) {
      return;
    }

    // Take the owner stamp of the active session. Without a current session
    // (for example after logout) there is nothing to reconnect to.
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) {
      return;
    }

    // The user is busy with an animation: plan the try for after it.
    const deferredMs = this.getInteractionReconnectDelay();
    if (deferredMs > 0) {
      this.scheduleReconnect(deferredMs);
      return;
    }

    // Ask the phone if it has a network at all. The answer comes later.
    NetInfo.fetch()

      // We got the network state.
      .then((state) => {
        // Things changed while we waited: the app backgrounded, the session changed,
        // the connection is not wanted any more, or nobody needs data. Stop.
        if (
          !this.isAppActive ||
          !isActiveBrokerSessionOwnerStampCurrent(owner) ||
          !this.shouldReconnect ||
          !this.hasActiveDemand()
        ) {
          return;
        }

        updateNetworkQualityFromNetInfo(state);

        // Pause reconnects ONLY on genuine OS link-down / airplane mode (`isConnected === false`).
        // Flaky `isInternetReachable === false` probes must never hard-deadlock live WS reconnects.
        const linkDown = state.isConnected === false;
        if (linkDown) {
          // Write a developer note.
          if (shouldLogQuotesWsLifecycle()) {
            console.log('[Quotes WS] Network link down. Pausing reconnect attempts.');
          }

          // Start listening for network changes, but only once.
          if (!this.netInfoUnsubscribe) {
            // The listener gives back a function that stops the listening.
            this.netInfoUnsubscribe = NetInfo.addEventListener((nextState) => {
              updateNetworkQualityFromNetInfo(nextState);
              if (
                !this.isAppActive ||
                !this.shouldReconnect ||
                AppState.currentState !== 'active' ||
                isTimedFetchBackgroundSuspended() ||
                isTimedFetchOtaReloadQuiesced()
              ) {
                return;
              }
              // Resume as soon as the OS link is back (`isConnected === true`), without
              // waiting on flaky `isInternetReachable` reachability probes.
              if (
                nextState.isConnected === true &&
                isActiveBrokerSessionOwnerStampCurrent(owner) &&
                this.shouldReconnect &&
                this.hasActiveDemand()
              ) {
                // Write a developer note.
                if (shouldLogQuotesWsLifecycle()) {
                  console.log('[Quotes WS] Network restored. Resuming connection...');
                }

                // Stop listening and connect (250ms stagger on Android so the
                // network-restored dial de-bursts from other resume handshakes).
                this.clearNetInfoListener();
                this.scheduleStaggeredResumeReconnect(() => this.connect());
              }
            });
          }

          // Do not start a timer while link is down.
          return;
        }

        // The phone is online: plan the next try with the growing wait.
        this.scheduleNextBackoffReconnect('network_ready');
      })

      // Asking for the network state failed. We cannot know if we are
      // online, so we try anyway with the same growing wait.
      .catch(() => {
        // Same checks as above: stop when things changed meanwhile.
        if (
          !this.isAppActive ||
          !isActiveBrokerSessionOwnerStampCurrent(owner) ||
          !this.shouldReconnect ||
          !this.hasActiveDemand()
        ) {
          return;
        }

        // Plan the next try, and record that the network check failed.
        this.scheduleNextBackoffReconnect('network_status_failed');
      });
  }

  // Counts one more try and plans it after a random, growing wait. When all
  // tries are used up, it rests for the cooldown time and starts counting
  // from zero again. The trigger says why we got here (for telemetry).
  private scheduleNextBackoffReconnect(
    trigger: 'network_ready' | 'network_status_failed',
  ): void {
    // Ask the backoff helper for the next try number and its wait.
    const decision = resolveNextReconnectAttempt({
      currentAttempt: this.reconnectAttempts,
      maxAttempts: this.maxReconnectAttempts,
      baseMs: this.reconnectDelay,
      capMs: QUOTE_WS_RECONNECT_MAX_DELAY_MS,
    });

    // All tries are used up.
    if (decision.exhausted) {
      // Write a developer note with the rest time in seconds.
      if (shouldLogQuotesWsLifecycle()) {
        console.log(
          `[Quotes WS] Reconnect budget exhausted. Cooling down for ${Math.round(this.reconnectCooldownMs / 1000)}s before retrying.`,
        );
      }

      // Telemetry: a cooldown try was planned.
      recordMarketDataEvent('reconnect_scheduled', {
        transport: 'quotes_ws',
        trigger,
        category: 'cooldown',
        attempt: this.reconnectAttempts,
        delayMs: this.reconnectCooldownMs,
      });

      // Start counting from zero, and try again after the rest time. The
      // service never gives up while prices are wanted.
      this.reconnectAttempts = 0;
      this.scheduleReconnect(this.reconnectCooldownMs);

      return;
    }

    // Store the new try number.
    this.reconnectAttempts = decision.attempt;

    // Telemetry: a normal try was planned, with its number and wait.
    recordMarketDataEvent('reconnect_scheduled', {
      transport: 'quotes_ws',
      trigger,
      attempt: decision.attempt,
      delayMs: decision.delayMs,
    });

    // The start of the developer note depends on why we got here.
    const prefix = trigger === 'network_status_failed'
      ? '[Quotes WS] Network status check failed. Retrying'
      : '[Quotes WS] Reconnecting';

    // Write the developer note with the wait and the try number.
    if (shouldLogQuotesWsLifecycle()) {
      console.log(
        `${prefix} in ${Math.round(decision.delayMs)}ms (${decision.attempt}/${this.maxReconnectAttempts})`,
      );
    }

    // Start the waiting timer for this try.
    this.scheduleReconnect(decision.delayMs);
  }

  // -------------------------------------------------------------------------
  // SECTION 5.17: SMALL HELPERS ABOUT DEMAND AND DEBUG LOGS
  // -------------------------------------------------------------------------

  // True when some screen needs data: at least one symbol or candle stream.
  private hasActiveDemand(): boolean {
    return this.activeSymbols.size > 0 || this.activeCandleSubscriptions.size > 0;
  }

  // Writes a debug note about the candle and tick feed, only when the candle
  // debug setting is on. Each kind of note is printed at most "limit" times,
  // and after that only every 1000th time, so the console is not flooded.
  /** @internal Used by the tick processor for rate-limited debug logs. */
  public logCandleFeed(event: string, details?: Record<string, unknown>, limit = 12): void {
    // The debug setting is off: do nothing (this is the normal case).
    if (!shouldLogCandleDiagnostics()) {
      return;
    }

    // Count this note: one more than before for this kind of event.
    const nextCount = (this.diagnosticLogCounts.get(event) ?? 0) + 1;
    this.diagnosticLogCounts.set(event, nextCount);

    // Print while under the limit, and after that every 1000th time. The
    // count is added to the details so the reader sees how often it happened.
    if (nextCount <= limit || nextCount % 1000 === 0) {
      console.log(`[CANDLE-FEED] ${event}`, details ? { ...details, count: nextCount } : { count: nextCount });
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 5.18: TIMER AND LISTENER CLEAN-UP, AND CLOSING THE SOCKET
  // -------------------------------------------------------------------------

  // Starts the waiting timer for the next connect. All reconnect paths end
  // here. It never waits less than the rest of the user's busy time.
  private scheduleReconnect(delayMs: number): void {
    // Do nothing when: the app is in the background, no connection is
    // wanted, no screen needs data, or a timer is already waiting.
    if (
      !this.isAppActive ||
      AppState.currentState === 'background' ||
      !this.shouldReconnect ||
      !this.hasActiveDemand() ||
      this.reconnectTimer
    ) {
      return;
    }

    // Take the owner stamp of the active session; stop when there is no
    // current session.
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner || !isActiveBrokerSessionOwnerStampCurrent(owner)) {
      return;
    }

    // The real wait: the asked wait, or the rest of the busy time if longer.
    const resolvedDelayMs = Math.max(delayMs, this.getInteractionReconnectDelay());

    // Start the timer.
    this.reconnectTimer = setTimeout(() => {
      // The timer has fired, so it is not waiting any more.
      this.reconnectTimer = null;

      // The session changed while we waited: this try is not for it.
      if (!isActiveBrokerSessionOwnerStampCurrent(owner)) {
        return;
      }

      // Connect (the connect method checks everything again).
      this.connect();
    }, resolvedDelayMs);
  }

  // Cancels the waiting reconnect timer, if there is one.
  private clearReconnectTimer(): void {
    // A timer exists: stop it and mark that none is waiting.
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // Cancels a pending Android foreground-resume staggered reconnect.
  private clearForegroundResumeReconnectTimer(): void {
    if (this.foregroundResumeReconnectTimer) {
      clearTimeout(this.foregroundResumeReconnectTimer);
      this.foregroundResumeReconnectTimer = null;
    }
  }

  // Android: run the given reconnect action after a 250ms stagger (re-checked
  // against active/wanted/demand at fire time) so wake-up handshakes de-burst
  // instead of all colliding at T+0. Other platforms run it immediately.
  private scheduleStaggeredResumeReconnect(reconnect: () => void): void {
    this.clearForegroundResumeReconnectTimer();
    if (Platform.OS === 'android') {
      this.foregroundResumeReconnectTimer = setTimeout(() => {
        this.foregroundResumeReconnectTimer = null;
        if (this.isAppActive && this.shouldReconnect && this.hasActiveDemand()) {
          reconnect();
        }
      }, 250);
      (this.foregroundResumeReconnectTimer as { unref?: () => void }).unref?.();
      return;
    }
    reconnect();
  }

  // Stops listening for network changes, if we were listening.
  private clearNetInfoListener(): void {
    // A stop function exists: call it and mark that we do not listen.
    if (this.netInfoUnsubscribe) {
      this.netInfoUnsubscribe();
      this.netInfoUnsubscribe = null;
    }
  }

  // Closes the current socket quietly, without starting a reconnect, and
  // stops every timer that belongs to it. With resetDemand set to true it
  // also forgets all demand; the default (false) keeps the demand, so the
  // socket can be rebuilt later with the same symbols.
  private teardownSocket(resetDemand: boolean = false): void {
    // A pending staggered resume reconnect belongs to the old socket lifecycle.
    this.clearForegroundResumeReconnectTimer();

    // Keep a local copy of the socket so we can still close it below.
    const currentSocket = this.ws;

    // Cancel a planned idle close; we are closing now anyway.
    this.cancelIdleTeardown();

    // Stop the silence check.
    this.stopWatchdog();

    // Stop the error backup timer.
    this.clearPreOpenErrorTimer();

    // Cancel a planned store write and drop the waiting price updates.
    cancelFlush(this);

    // Mark the service and the telemetry as not connected.
    this.isConnected = false;
    setLiveQuoteSocketConnected(false);

    // Forget the socket and its owner stamp.
    this.ws = null;
    this.socketOwnerStamp = null;

    // Forget what was sent to or confirmed by the server on this socket.
    this.resetTransportSubscriptionState();

    // There was a socket: close it.
    if (currentSocket) {
      // Remove all event handlers first. This way the close below does not
      // call our own close handler, which would plan a reconnect.
      currentSocket.onopen = null;
      currentSocket.onmessage = null;
      currentSocket.onerror = null;
      currentSocket.onclose = null;
      try {
        // Now really close the connection.
        currentSocket.close();
      } catch (error) {
        // Closing failed. Only write a developer note; the socket is
        // already forgotten, so nothing else needs to happen.
        if (shouldLogQuotesWsLifecycle()) {
          console.log('[Quotes WS] Socket close failed', redactDiagnosticValue(error));
        }
      }
    }

    // The caller asked to forget all demand as well.
    if (resetDemand) {
      // Forget the wanted symbols, the fixed list and all counts.
      this.activeSymbols.clear();
      this.stickySymbols.clear();
      this.symbolConsumerCounts.clear();
      this.storeConsumerCounts.clear();
      this.normalizedStoreConsumerSymbols.clear();
      this.wildcardStoreConsumers = 0;
      this.candleConsumerCounts.clear();

      // Forget the wanted candle streams.
      this.activeCandleSubscriptions.clear();
    }
  }

  // Forgets everything we sent to the server or that the server confirmed.
  // Needed for every new socket, because a new socket starts with nothing.
  private resetTransportSubscriptionState(): void {
    // Invalidate any queued microtask diff from the prior socket lifecycle.
    this.subscriptionSyncGeneration += 1;
    this.pendingSubscriptionSync = false;

    // Symbols: sent, waiting for subscribe, waiting for unsubscribe, confirmed.
    this.sentSymbols.clear();
    this.pendingSubscribeSymbols.clear();
    this.pendingSubscribeSentAt.clear();
    this.pendingUnsubscribeSymbols.clear();
    this.confirmedSymbols.clear();
    this.confirmedTickSymbolCache.clear();

    // Clear ordering cursors and parse-error streak on every socket teardown/reconnect
    // so a poisoned cursor from a prior socket can never permanently freeze ticks.
    this.lastAcceptedTickBySymbol.clear();
    this.orderingRejectionsBySymbol.clear();
    this.consecutiveParseErrors = 0;

    // Candle streams that were requested.
    this.sentCandleSubscriptions.clear();
  }

  // -------------------------------------------------------------------------
  // SECTION 5.19: HAND TICKS TO THE ALL-SYMBOL LISTENERS / RUN A FLUSH
  // -------------------------------------------------------------------------

  // Called by the tick processor for each accepted tick: gives the tick to
  // every listener that wants all ticks.
  /** @internal Used by the tick processor. */
  public emitTick(tick: QuoteTickEvent): void {
    const listeners = this.tickListenersSnapshot;
    if (listeners.length === 0) {
      return;
    }

    // Call each cached listener with the tick.
    for (let i = 0; i < listeners.length; i += 1) {
      try {
        listeners[i](tick);
      } catch (error) {
        // One broken listener must not stop the others. Rate-limit error logs
        // so a buggy listener cannot create a per-tick console storm.
        this.logListenerError('tick', error);
      }
    }
  }

  // Writes the waiting price updates into the store right now. Mainly used
  // by tests; in the app the flush pipeline runs it once per screen frame.
  /** @internal Test seam — exposes the flush body for direct invocation. */
  public flushUpdates(): void {
    flushUpdatesImpl(this);
  }
}
