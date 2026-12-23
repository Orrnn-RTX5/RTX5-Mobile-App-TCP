/**
 * ============================================================================
 * FILE: publicMarketSocketCore.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (in simple words)
 *   This is the engine that gives live market data to a GUEST: a user who
 *   picked a broker but did not log in. It uses two public sockets of that
 *   broker:
 *     - the price socket (the feed): live bid and ask prices per symbol,
 *     - the candle socket: live chart candles per symbol and timeframe.
 *   Before it connects, it downloads the broker's public catalog with a
 *   normal web request: the list of symbols, extra facts per symbol (for
 *   example how many decimals a price has) and the latest known prices.
 *   It then opens only the sockets that some screen needs, subscribes only
 *   to the symbols that some screen needs, cleans every price, saves it in
 *   the trading store and hands it to the screens that listen.
 *
 * WHY WE NEED IT
 *   A guest has no login, so the private broker sockets cannot be used. This
 *   service uses only public data and sends no login secret of any kind.
 *   It also has to be careful:
 *     - stop all work when the app goes to the background,
 *     - follow a change of broker at once,
 *     - never let a message from an old socket or an old broker write a
 *       price into the new one,
 *     - never show an old price as if it were new.
 *
 * WHO USES THIS FILE
 *   - orrnnDemoPublicMarketSocket.ts : creates the ONE object of this class
 *     and gives it the app-specific helpers (app on screen? user a guest?).
 *   - Through that one object: the quotes screen, the chart screen, the live
 *     price hooks in src/query/websocket.ts and the guest candle hook.
 *   - publicMarketSocketCore.test.ts : tests it with fake sockets.
 *
 * HOW IT WORKS (step by step)
 *   1. A screen subscribes to a symbol (prices) or to a symbol plus a
 *      timeframe (candles). The listener is remembered. All remembered
 *      listeners together are called the "demand".
 *   2. The service works only when it is "eligible": the app is on screen,
 *      the user is a guest, a public broker is chosen, and there is demand.
 *   3. Connect: download the catalog of the chosen broker.
 *   4. Update the demand: turn each app symbol into the exact symbol name the
 *      server uses, open the price socket and/or the candle socket when
 *      needed, or send subscribe / unsubscribe messages on an open socket.
 *      Newly wanted symbols first get their catalog price, so the screen is
 *      not empty while it waits for the first live price.
 *   5. Each message is checked: is it from the current socket and the current
 *      broker? Prices are cleaned; a price older than the one already shown is
 *      dropped. Good prices are saved and sent to listeners. Candles are sent
 *      to candle listeners.
 *   6. A watch timer runs every 3 seconds. It sends a ping, sends subscribe
 *      again for symbols the server has not confirmed, restarts a socket that
 *      has been silent too long, and for candle channels the server has not
 *      confirmed it loads the last 3 candles with a normal web request.
 *   7. If a socket closes, everything is stopped and a new try is planned.
 *      The wait grows each time: 0.75 s, 1.5 s, 3 s, 6 s ... up to 30 s.
 *   8. When the app goes to the background, the user logs in, or the broker
 *      changes, everything is stopped. Prices stay on screen but are marked
 *      "not tradable". A broker change also removes all old prices.
 *
 * WORDS YOU WILL SEE
 *   - guest        : a user who is not logged in.
 *   - context      : the chosen public broker: its ids and socket addresses.
 *                    A new context object is made every time the broker
 *                    changes, so comparing objects tells "still the same?".
 *   - catalog      : the broker's public list of symbols, symbol facts and
 *                    latest prices, loaded by a normal web request.
 *   - wire symbol  : the exact spelling of a symbol on the server (it may
 *                    have a broker suffix, like a dot and a few letters).
 *   - demand       : what the screens want right now.
 *   - ack          : the server's "yes, you are subscribed" answer.
 *   - lifecycle    : a counter that goes up on every stop. Slow work that
 *                    started under an older number sees that it is too old
 *                    and does nothing.
 *   - readyState   : the socket state: 0 connecting, 1 open, 2 closing,
 *                    3 closed.
 *   - ping / pong  : "are you there?" / "yes, I am here" messages.
 *   - snapshot     : the latest prices taken from the catalog download.
 *   - poll         : ask again and again with a normal web request.
 *   - abort        : cancel a web request that is still running.
 *   - tick         : one price update for one symbol.
 *   - bid / ask    : the price you can sell at / the price you can buy at.
 *   - stale        : the price is old; tradable : the price may be used to
 *                    trade.
 */

// ----------------------------------------------------------------------------
// SECTION 1: WHAT THE APP MUST GIVE THIS SERVICE
// The service does not know React Native or the app stores. The creator
// passes these helpers in. This keeps the class easy to test with fakes.
// ----------------------------------------------------------------------------

export type PublicMarketSocketRuntime = {
  // Is the app on screen when the service is created?
  initialActive: boolean;

  // Answers "is the user a guest of the chosen broker right now?".
  isGuest: () => boolean;

  // Calls the listener when the login state or the chosen broker changes.
  // Returns a function that stops listening.
  subscribeGuest: (listener: () => void) => () => void;

  // Calls the listener with true (app on screen) or false (in background).
  // Returns a function that stops listening.
  subscribeVisibility: (listener: (active: boolean) => void) => () => void;

  // Opens one socket for the given address.
  openSocket: (url: string) => WebSocket;

  // Optional readiness hook for embedded loopback `127.0.0.1:18404` bridge wake-up.
  waitForBridgeReady?: (url: string, shouldContinue: () => boolean) => Promise<void>;
};

// ----------------------------------------------------------------------------
// SECTION 2: IMPORTS
// ----------------------------------------------------------------------------

// Public market helpers: load the catalog, load candles by web request, find
// the price rows inside a message, turn an app symbol into the server's
// spelling, turn a timeframe into one the public server supports, and the
// shape of the catalog.
import { getOrrnnDemoPublicMarketCatalog, getOrrnnDemoPublicCandles, getOrrnnDemoPublicQuotePayloads, resolvePublicWireSymbol, resolveOrrnnDemoPublicCandleTimeframe, type OrrnnDemoPublicCatalog } from '../orrnnDemoPublicMarket';

// Cleans one raw price message into one standard shape, and that shape.
import {
  extractBackendQuoteVolume,
  extractBackendQuoteVolumeFields,
  normalizeQuoteTickPayload,
  type QuoteTickEvent,
} from './quoteTickNormalizer';

// Turns any price time (seconds, ms, ...) into milliseconds.
import { normalizeQuoteTickTimestampToMs } from './quoteTimestamp';

// Turns a symbol into the app's standard key (upper case, cleaned).
import { normalizeSymbol } from '../../domain/symbols';
import { useConnectionTelemetryStore } from '../../state/useConnectionTelemetryStore';
import { extractPongEchoId, monotonicNow } from '../../utils/rttFormat';

// Cleans one raw candle message into one standard candle (or nothing).
import { normalizeLiveCandle } from '../../domain/candles/normalization/candleNormalizer';

// The shape of one candle as the chart uses it.
import type { CandleParams } from '../../domain/candles/stream/liveCandleStream';

// The trading store and two helpers: remove all prices, and mark one price
// as "not usable for trading" while it stays on screen.
import { useTradingState, resetQuoteMarketData, markQuoteMarketDataUnavailable } from '../../state/tradingState';
import { hasQuotePriceChange } from '../../utils/quotePriceChange';
import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';

// The chosen public broker: read it, check it is still the current one,
// hear when it changes, and its shape.
import { getPublicBrokerContext, isPublicBrokerContextCurrent, subscribePublicBrokerContext, type PublicBrokerContext } from '../../state/publicBrokerContext';

// A clock that only moves forward. Used to measure price delay.
import { quoteLatencyMonotonicNow } from '../../market/quoteLatencyMetrics';
import {
  isQuoteStatusExecutable,
  MARKET_QUOTE_FUTURE_SKEW_MS,
  MARKET_QUOTE_STALE_AFTER_MS,
} from '../../market/quotePolicy';

// Small helpers for the public socket messages (see publicMarketProtocol.ts).
import { candleChannel, acknowledgedChannels, quoteAcknowledgment } from './publicMarketProtocol';

// Sets the guest market status the screens show (loading, live, offline...).
import { setPublicMarketStatus } from '../../state/publicMarketStatus';

// Tells listening screens "this symbol has no usable price any more".
import { invalidatePublicQuote } from '../../state/publicQuoteAvailability';
import {
  isLinkDownNetwork,
  isLowBandwidthNetwork,
  reportNetworkSuccess,
  reportObservedNetworkRttMs,
  subscribeNetworkQuality,
} from '../../utils/networkQuality';
import {
  isLoopbackBridgeUrl,
  waitForLoopbackBridgeReady,
} from '../../utils/loopbackBridgeReady';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
  subscribeTimedFetchLifecycle,
} from '../../utils/apiLatency';

const findLoopbackTargetUrl = (context: PublicBrokerContext): string => {
  for (const candidate of [
    context.feedWsBase,
    context.candleWsBase,
    context.apiBase,
    context.extendedApiBase,
  ]) {
    if (isLoopbackBridgeUrl(candidate)) {
      return candidate;
    }
  }
  return '';
};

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

// Shared watchdog interval (3s) and policy/env-driven ordering-cursor heal thresholds
// (aligned with authenticated `QuotesWebSocketService`, no ad-hoc magic literals).
const PUBLIC_FEED_WATCHDOG_INTERVAL_MS = 3_000;
const PUBLIC_FEED_SILENCE_TIMEOUT_MS = 30_000;
const PUBLIC_FEED_PING_UNSUPPORTED_SILENCE_TIMEOUT_MS = 120_000;
const PUBLIC_CANDLE_SILENCE_TIMEOUT_MS = 60_000;
const PUBLIC_ORDER_HEAL_MIN_REJECTS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_CURSOR_HEAL_MIN_REJECTS',
  3,
);
const PUBLIC_ORDER_HEAL_WINDOW_MS = readPositiveEnvInt(
  'EXPO_PUBLIC_QUOTE_WS_CURSOR_HEAL_WINDOW_MS',
  PUBLIC_FEED_WATCHDOG_INTERVAL_MS,
);

// Resolve runtime OS once at module load instead of calling `require('react-native')`
// on every incoming quote tick (keeps pure-Node unit tests safe when RN is absent).
const RUNTIME_PLATFORM_OS: string | undefined = (() => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    return typeof rn?.Platform?.OS === 'string' ? rn.Platform.OS : undefined;
  } catch {
    return undefined;
  }
})();

type PublicIosScrollPauseModule = {
  isIosScrollPaused: () => boolean;
  subscribeIosScrollPause: (listener: (paused: boolean) => void) => () => void;
};

let cachedPublicIosScrollPause: PublicIosScrollPauseModule | null | undefined;
function getPublicIosScrollPause(): PublicIosScrollPauseModule | null {
  if (cachedPublicIosScrollPause !== undefined) {
    return cachedPublicIosScrollPause;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../utils/iosScrollPauseState') as Partial<PublicIosScrollPauseModule>;
    cachedPublicIosScrollPause =
      typeof mod?.isIosScrollPaused === 'function' && typeof mod?.subscribeIosScrollPause === 'function'
        ? (mod as PublicIosScrollPauseModule)
        : null;
  } catch {
    cachedPublicIosScrollPause = null;
  }
  return cachedPublicIosScrollPause;
}

// ----------------------------------------------------------------------------
// SECTION 3: TYPES USED INSIDE THIS FILE
// ----------------------------------------------------------------------------

// A function that receives one cleaned price update.
type QuoteListener = (tick: QuoteTickEvent) => void;

// A function that receives one cleaned candle (also used by other files).
export type OrrnnDemoPublicCandleListener = (candle: CandleParams) => void;

// Everything we remember about one wanted candle stream (one symbol plus one
// timeframe):
//   symbol    : the symbol (after checking: the exact server spelling),
//   tf        : the timeframe,
//   listeners : the screens that want these candles,
//   ack       : true when the server confirmed the channel,
//   rejected  : true when the server refused the channel,
//   valid     : not checked yet (empty), found in the catalog (true) or not,
//   controller: cancels the running candle web request, if there is one,
//   polling   : true while a candle web request is running.
type CandleDemand = { symbol: string; tf: string; listeners: Set<OrrnnDemoPublicCandleListener>; ack: boolean; rejected: boolean; valid?: boolean; controller?: AbortController; polling?: boolean; lastPollAt?: number };

// ----------------------------------------------------------------------------
// SECTION 4: THE SERVICE CLASS
// ----------------------------------------------------------------------------

export class PublicMarketSocketService {
  // -------------------------------------------------------------------------
  // SECTION 4.1: THE STATE THE SERVICE REMEMBERS
  // -------------------------------------------------------------------------

  // Price listeners per app symbol key. One symbol can have many listeners.
  private quoteListeners = new Map<string, Set<QuoteListener>>();

  // Candle demand per key (app symbol key plus timeframe).
  private candleListeners = new Map<string, CandleDemand>();

  // The price socket, or null when it is not open.
  private feed: WebSocket | null = null;

  // The candle socket, or null when it is not open.
  private candles: WebSocket | null = null;

  // The broker this connection was made for, or null when stopped.
  private context: PublicBrokerContext | null = null;

  // The downloaded catalog, or null when we have none.
  private catalog: OrrnnDemoPublicCatalog | null = null;

  // For each wanted app symbol: its exact server spelling.
  private wireSymbols = new Map<string, string>();

  // The server symbols we asked the price socket for (used to find what
  // was added and what was removed since the last update).
  private demandedWireSymbols = new Set<string>();

  // The catalog prices, grouped by server symbol. Used to fill the screen
  // at once when a symbol is newly wanted.
  private snapshotQuotesBySymbol = new Map<string, Record<string, unknown>[]>();

  // The valid candle demands, found by their channel name.
  private candleChannels = new Map<string, CandleDemand>();

  // Extra catalog facts per server symbol (for example price decimals).
  private instrumentMetadata = new Map<string, Record<string, unknown>>();

  // Server symbols that the price socket confirmed (acknowledged).
  private acknowledged = new Set<string>();

  // Server symbols actually sent via `subscribe` on the currently open price socket,
  // tracked separately from `demandedWireSymbols` so deltas survive transient suspension.
  private sentFeedSymbols = new Set<string>();

  // Server symbols explicitly rejected in a subscribe ACK on the current price socket
  // so the 8s watch timer does not spam subscribe requests for rejected symbols.
  private rejectedFeedSymbols = new Set<string>();

  // Candle channels actually sent via `subscribe` on the currently open candle socket.
  private sentCandleChannels = new Set<string>();

  // Set when socket `onopen` or `updateDemand` was gated by transient lifecycle
  // suspension so subscriptions/unsubscriptions flush immediately when suspension lifts.
  private feedSubscribePending = false;
  private candleSubscribePending = false;

  // True while the app is on screen.
  private active = true;

  // The 3 second watch timer, or null when it is not running.
  private timer: ReturnType<typeof setInterval> | null = null;

  // The planned reconnect timer, or null when no reconnect is planned.
  private reconnect: ReturnType<typeof setTimeout> | null = null;
  private feedReconnect: ReturnType<typeof setTimeout> | null = null;
  private candleReconnect: ReturnType<typeof setTimeout> | null = null;

  // True while the catalog is being downloaded.
  private connecting = false;

  // Cancels the running catalog download, if there is one.
  private catalogController: AbortController | null = null;

  // Goes up by one on every stop. Old slow work compares it to see that it
  // is too old.
  private lifecycle = 0;

  // How many reconnects in a row were planned. It makes the wait longer.
  private retries = 0;
  private feedRetries = 0;
  private candleRetries = 0;

  // True after the first good price arrived (for the status text).
  private hasReceivedQuote = false;

  // When the last price socket message arrived (ms).
  private lastFeedMessage = 0;

  // Timestamp & monotonic start of the latest outbound public-feed ping.
  private lastFeedPingSentAt = 0;
  private lastFeedPingStartedAt = 0;

  // Set when the active public feed server rejects JSON `{"type":"ping"}` with
  // `{"type":"error","code":"unsupported_request","request":"ping"}` (e.g.
  // Broker `/ws/feed` and SuperAdmin `PublicFeedHub`) so we stop spamming pings.
  private feedPingUnsupported = false;

  // Tracks whether the current feed socket received a non-snapshot live tick and
  // how many consecutive silence restarts occurred without live ticks, so closed/weekend
  // markets relax to 120s instead of thrashing every 30s while open-market stalls recover in 30s.
  private receivedLiveFeedTick = false;
  private consecutiveSilentFeedRestarts = 0;

  // When the last candle socket message arrived (ms).
  private lastCandleMessage = 0;

  // When we last sent a price subscribe request (ms).
  private subscribedAt = 0;

  // True when reconnect was deferred because the device link is down.
  private waitingForOnline = false;

  // Set when entering background so loopback `127.0.0.1:18404` brokers wait
  // briefly for native bridge listener rebind on foreground resume.
  private needsLoopbackReadyCheckOnWake = false;

  // Symbols whose latest stored quote originated from a cold-start non-executable
  // `{"type":"snapshot"}` frame (e.g. `source_mismatch` / `tradable: false`), so
  // its `feedTickAt` never blocks the immediately-following real live tick.
  private nonExecutableSnapshotSymbols = new Set<string>();

  // Consecutive backward-timestamp rejections per normalized symbol so Guest Mode
  // self-heals on multi-LP failover / clock step instead of freezing permanently.
  private orderingRejectionsBySymbol = new Map<
    string,
    { count: number; firstRejectedAt: number; lastRejectedTickMs: number }
  >();

  // Latest accepted backend `source_revision` per normalized symbol (matches
  // backend `tick_bridge.go` `compare_payload_order`: higher revision supersedes
  // immediately; lower revision is strictly fenced).
  private lastSourceRevisionBySymbol = new Map<string, number>();

  // Case-insensitive lookup of demanded wire symbols (normalized -> wire symbol).
  private demandedWireByNormalized = new Map<string, string>();

  // Functions that stop our outside listeners. All are called on dispose.
  private disposers: (() => void)[] = [];

  // -------------------------------------------------------------------------
  // SECTION 4.2: SET UP
  // The app helpers are stored as a private, read-only field. Then the
  // service starts to listen to three outside changes.
  // -------------------------------------------------------------------------

  constructor(private readonly runtime: PublicMarketSocketRuntime) {
    // Start on screen or in background, as the creator says.
    this.active = runtime.initialActive;

    // Listen to app on screen / background changes. If nothing really
    // changed, do nothing. Otherwise store the new state; when the app went
    // to the background show the offline status and stop cleanly; on return
    // reuse any valid cached catalog and wait for loopback bridge readiness.
    this.disposers.push(runtime.subscribeVisibility(active => {
      if (active === this.active) return;
      this.active = active;
      if (!active) {
        this.needsLoopbackReadyCheckOnWake = true;
        setPublicMarketStatus('offline');
        this.stop();
        return;
      }
      this.restartReusingCatalog();
    }));

    // Listen to broker changes. Stop all old work, forget old retries and the
    // "first price arrived" flag, remove every old price from the store
    // (they belong to the old broker), then connect for the new broker.
    this.disposers.push(subscribePublicBrokerContext(() => { this.stop(); this.nonExecutableSnapshotSymbols.clear(); this.orderingRejectionsBySymbol.clear(); this.lastSourceRevisionBySymbol.clear(); this.retries = 0; this.feedRetries = 0; this.candleRetries = 0; this.hasReceivedQuote = false; resetQuoteMarketData(); void this.connect(); }));

    // Listen to login or broker choice changes. Then check the demand again:
    // a user who logged in is no longer a guest, so the work must stop.
    this.disposers.push(runtime.subscribeGuest(() => this.reconcileDemand()));

    // Pause reconnect attempts ONLY on genuine OS link-down (`isConnected === false`)
    // and auto-resume as soon as the link returns.
    this.disposers.push(subscribeNetworkQuality((snapshot) => {
      if (snapshot.isConnected === false) {
        if (this.reconnect) {
          clearTimeout(this.reconnect);
          this.reconnect = null;
          this.waitingForOnline = true;
        }
        if (this.feedReconnect) {
          clearTimeout(this.feedReconnect);
          this.feedReconnect = null;
          this.waitingForOnline = true;
        }
        if (this.candleReconnect) {
          clearTimeout(this.candleReconnect);
          this.candleReconnect = null;
          this.waitingForOnline = true;
        }
        return;
      }

      if (
        this.waitingForOnline &&
        this.eligible() &&
        !this.isLifecycleSuspended() &&
        !this.connecting &&
        !this.reconnect
      ) {
        this.waitingForOnline = false;
        this.retries = 0;
        this.feedRetries = 0;
        this.candleRetries = 0;
        if (this.context && this.catalog && isPublicBrokerContextCurrent(this.context)) {
          if (!this.awaitLoopbackReadyThenReconcile(this.context)) {
            this.reconcileDemand();
          }
        } else if (!this.feed && !this.candles) {
          void this.connect();
        }
      }
    }));

    // Resume deferred demand & flush pending subscriptions when a transient iOS
    // `inactive` / OTA quiesce gate lifts without a full `background` visibility transition.
    this.disposers.push(subscribeTimedFetchLifecycle(() => {
      if (this.isLifecycleSuspended() || !this.eligible()) return;

      const needsFeed = this.quoteListeners.size > 0 && !this.feed && !this.feedReconnect;
      const needsCandles = this.candleListeners.size > 0 && !this.candles && !this.candleReconnect;

      // When waking from OS background on a loopback bridge broker (`127.0.0.1:18404`),
      // NEVER dial or flush directly before awaiting `waitForLoopbackBridgeReady(...)`.
      if (
        this.needsLoopbackReadyCheckOnWake &&
        !this.connecting &&
        !this.reconnect &&
        (needsFeed || needsCandles || this.feedSubscribePending || this.candleSubscribePending)
      ) {
        const wakeContext =
          this.context && isPublicBrokerContextCurrent(this.context)
            ? this.context
            : getPublicBrokerContext();
        if (wakeContext && this.awaitLoopbackReadyThenReconcile(wakeContext)) {
          return;
        }
      }

      if (this.feedSubscribePending && this.feed?.readyState === 1) {
        this.feedSubscribePending = false;
        this.lastFeedMessage = Date.now();
        this.flushOpenFeedDelta();
      }

      if (this.candleSubscribePending && this.candles?.readyState === 1) {
        this.candleSubscribePending = false;
        this.lastCandleMessage = Date.now();
        for (const channel of [...this.sentCandleChannels]) {
          if (!this.candleChannels.has(channel)) {
            if (this.safeSend(this.candles, JSON.stringify({ action: 'unsubscribe', channel, channels: [channel] }))) {
              this.sentCandleChannels.delete(channel);
            } else {
              this.candleSubscribePending = true;
            }
          }
        }
        for (const demand of this.candleListeners.values()) {
          if (demand.valid && !demand.ack) {
            this.sendCandle('subscribe', demand);
          }
        }
      }

      if (
        !this.connecting &&
        !this.reconnect &&
        (needsFeed || needsCandles)
      ) {
        this.reconcileDemand();
      }
    }));
  }

  // -------------------------------------------------------------------------
  // SECTION 4.3: SMALL CHECKS
  // -------------------------------------------------------------------------

  // Does any screen want prices or candles right now?
  private hasDemand() { return this.quoteListeners.size > 0 || this.candleListeners.size > 0; }

  // True while the app is suspended for background, iOS `inactive` read-gating,
  // or OTA reload quiesce so no outbound WebSocket frames or dials leak into
  // background-reclaimed iOS sockets.
  private isLifecycleSuspended(): boolean {
    return isTimedFetchBackgroundSuspended() || isTimedFetchOtaReloadQuiesced();
  }

  // Writes a frame only when the socket is open and the app is not lifecycle-suspended.
  private safeSend(socket: WebSocket | null, payload: string): boolean {
    if (!socket || socket.readyState !== 1 || this.isLifecycleSuspended()) return false;
    try {
      socket.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  // May the service work right now? Only when all four are true: the app is
  // on screen, the user is a guest, a public broker is chosen, and some
  // screen wants data.
  private eligible() { return this.active && this.runtime.isGuest() && Boolean(getPublicBrokerContext()) && this.hasDemand(); }

  // Stop everything, then start a fresh connect.
  private restart() { this.stop(); void this.connect(); }

  // Isolated silence restart for the price feed socket ONLY (leaves candle socket untouched).
  private restartFeedForSilence() {
    const telemetry = useConnectionTelemetryStore.getState();
    telemetry.resetWsLatency();
    telemetry.setConnectionState('reconnecting');
    if (this.feedReconnect) { clearTimeout(this.feedReconnect); this.feedReconnect = null; }
    this.closeSocket(this.feed);
    this.feed = null;
    this.acknowledged.clear();
    this.sentFeedSymbols.clear();
    this.rejectedFeedSymbols.clear();
    this.feedSubscribePending = false;
    this.feedPingUnsupported = false;
    this.receivedLiveFeedTick = false;
    this.consecutiveSilentFeedRestarts += 1;
    this.lastFeedPingSentAt = 0;
    this.lastFeedPingStartedAt = 0;
    this.subscribedAt = 0;

    if (this.context && isPublicBrokerContextCurrent(this.context) && this.runtime.isGuest()) {
      for (const wire of this.wireSymbols.values()) this.markUnavailable(wire);
    }

    if (!this.candles && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      setPublicMarketStatus('offline');
      return;
    }

    if (!this.eligible()) return;
    if (this.context && this.catalog && isPublicBrokerContextCurrent(this.context)) {
      this.reconcileDemand();
    } else {
      void this.connect();
    }
  }

  // Isolated silence restart for the candle socket ONLY (never tears down a healthy
  // price feed or invalidates watchlist quotes).
  private restartCandlesForSilence() {
    if (this.candleReconnect) { clearTimeout(this.candleReconnect); this.candleReconnect = null; }
    this.closeSocket(this.candles);
    this.candles = null;
    this.candleSubscribePending = false;
    this.sentCandleChannels.clear();
    for (const demand of this.candleListeners.values()) {
      demand.ack = false;
    }

    if (!this.feed && this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      return;
    }

    if (!this.eligible()) return;
    if (this.context && this.catalog && isPublicBrokerContextCurrent(this.context)) {
      this.reconcileDemand();
    } else {
      void this.connect();
    }
  }

  // Shared foreground wake barrier for embedded loopback (`127.0.0.1:18404`) brokers:
  // consumes `needsLoopbackReadyCheckOnWake` strictly while unsuspended, awaits native
  // bridge readiness, re-validates suspension/lifecycle/broker state after await, and
  // restores the wake barrier if the app is re-suspended mid-wait.
  private awaitLoopbackReadyThenReconcile(targetContext: PublicBrokerContext): boolean {
    if (this.isLifecycleSuspended() || !this.needsLoopbackReadyCheckOnWake) {
      return false;
    }
    const loopbackTargetUrl = findLoopbackTargetUrl(targetContext);
    this.needsLoopbackReadyCheckOnWake = false;
    if (!loopbackTargetUrl) {
      return false;
    }

    const lifecycle = this.lifecycle;
    this.connecting = true;
    const shouldContinue = () =>
      !this.isLifecycleSuspended() &&
      this.eligible() &&
      isPublicBrokerContextCurrent(targetContext) &&
      (this.context === null || this.context === targetContext) &&
      lifecycle === this.lifecycle;
    const waitPromise = this.runtime.waitForBridgeReady
      ? this.runtime.waitForBridgeReady(loopbackTargetUrl, shouldContinue)
      : waitForLoopbackBridgeReady(loopbackTargetUrl, { shouldContinue });
    void waitPromise
      .catch(() => undefined)
      .finally(() => {
        if (lifecycle !== this.lifecycle) return;
        this.connecting = false;
        if (this.isLifecycleSuspended()) {
          this.needsLoopbackReadyCheckOnWake = true;
          return;
        }
        if (!shouldContinue()) return;
        this.reconcileDemand();
      });
    return true;
  }

  private restartReusingCatalog() {
    // Never tear down reusable state or consume `needsLoopbackReadyCheckOnWake` while
    // lifecycle-suspended (e.g. iOS wake before AppProviders lifts the background gate);
    // `subscribeTimedFetchLifecycle` will honor the loopback wake barrier once unsuspended.
    if (this.isLifecycleSuspended()) {
      return;
    }

    const reusableContext = this.context;
    const reusableCatalog =
      this.catalog &&
        this.catalog.instruments.length > 0 &&
        reusableContext &&
        isPublicBrokerContextCurrent(reusableContext)
        ? this.catalog
        : null;
    const reusableInstrumentMetadata = reusableCatalog ? new Map(this.instrumentMetadata) : null;
    const reusableSnapshotQuotes = reusableCatalog ? new Map(this.snapshotQuotesBySymbol) : null;

    this.stop();

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      setPublicMarketStatus('offline');
      return;
    }

    if (
      reusableCatalog &&
      reusableContext &&
      reusableInstrumentMetadata &&
      reusableSnapshotQuotes &&
      this.eligible() &&
      isPublicBrokerContextCurrent(reusableContext)
    ) {
      this.context = reusableContext;
      this.catalog = reusableCatalog;
      this.instrumentMetadata = reusableInstrumentMetadata;
      this.snapshotQuotesBySymbol = reusableSnapshotQuotes;

      if (this.awaitLoopbackReadyThenReconcile(reusableContext)) {
        return;
      }

      this.reconcileDemand();
      return;
    }

    void this.connect();
  }

  // Public Network Rescan entry: restarts active guest transport cleanly.
  public rescan(): void {
    if (!this.eligible()) return;
    this.retries = 0;
    this.feedRetries = 0;
    this.candleRetries = 0;
    this.consecutiveSilentFeedRestarts = 0;
    this.restartReusingCatalog();
  }

  // Public OTA suspend entry: stops the feed socket, the candle socket, the
  // 3 second watch timer, and any planned reconnect, while keeping the
  // listener demand so a later `rescan()` can restore the same streams.
  // Safe to call when already stopped, and it never throws.
  public suspend(): void {
    try {
      this.stop();
    } catch {
      // Best-effort suspend only: OTA quiesce must continue for other services.
    }
  }

  // Reconciles wire subscribe/unsubscribe delta on an already-open feed socket
  // against `this.sentFeedSymbols` (what was actually sent over the wire).
  private flushOpenFeedDelta() {
    if (!this.feed || this.feed.readyState !== 1) return;

    const toUnsubscribe = [...this.sentFeedSymbols].filter(
      symbol => !this.demandedWireSymbols.has(symbol),
    );
    const toSubscribe = [...this.demandedWireSymbols].filter(
      symbol => !this.sentFeedSymbols.has(symbol) && !this.rejectedFeedSymbols.has(symbol),
    );

    if (this.isLifecycleSuspended()) {
      if (toUnsubscribe.length > 0 || toSubscribe.length > 0) {
        this.feedSubscribePending = true;
      }
      return;
    }

    let pending = false;
    if (toUnsubscribe.length > 0) {
      if (this.safeSend(this.feed, JSON.stringify({ type: 'unsubscribe', symbols: toUnsubscribe }))) {
        for (const symbol of toUnsubscribe) this.sentFeedSymbols.delete(symbol);
      } else {
        pending = true;
      }
    }

    if (toSubscribe.length > 0) {
      this.subscribedAt = Date.now();
      if (this.safeSend(this.feed, JSON.stringify({ type: 'subscribe', symbols: toSubscribe }))) {
        for (const symbol of toSubscribe) this.sentFeedSymbols.add(symbol);
      } else {
        pending = true;
      }
    }

    this.feedSubscribePending = pending;
  }

  // -------------------------------------------------------------------------
  // SECTION 4.4: MATCH THE SOCKETS TO WHAT THE SCREENS WANT
  // -------------------------------------------------------------------------

  // A safe wrapper around the demand update below. If the update throws (for
  // example the phone could not create a socket), stop everything, show the
  // offline status and plan a new try.
  /** Listener changes update subscriptions in place; they are not transport failures. */
  private reconcileDemand() {
    // Try the normal update.
    try { this.updateDemand(); }
    // It failed: stop, show offline, and plan a reconnect.
    catch { this.stop(); setPublicMarketStatus('offline'); this.scheduleReconnect(); }
  }

  // Brings the sockets and subscriptions in line with the current demand.
  private updateDemand() {
    // Not allowed to work (background, logged in, no broker, no demand):
    // stop everything and leave.
    if (!this.eligible()) { this.stop(); return; }

    // A catalog download or a planned reconnect is already on its way. That
    // work will call this update again when it is done, so leave now.
    if (this.connecting || this.reconnect) return;

    // Take local copies of the broker and the catalog.
    const context = this.context;
    const catalog = this.catalog;

    // No broker, no catalog, or the broker changed since we connected: we
    // must connect (and download the catalog) first.
    if (!context || !catalog || !isPublicBrokerContextCurrent(context)) { void this.connect(); return; }

    // Keep the old set of wanted server symbols, to compare with the new one.
    const previous = this.demandedWireSymbols;

    // Build the symbol table again from zero.
    this.wireSymbols.clear();

    // For every symbol a screen wants...
    for (const symbol of this.quoteListeners.keys()) {
      // ...find its exact spelling on the server (null if unknown there).
      const wire = resolvePublicWireSymbol(symbol, catalog);

      // Remember it only when the server knows the symbol.
      if (wire) this.wireSymbols.set(symbol, wire);
    }

    // The new set of server symbols we want. Two app symbols can map to the
    // same server symbol, and a set keeps it only once.
    const next = new Set(this.wireSymbols.values());

    // Store the new set as the current one (plus case-insensitive fallback map).
    this.demandedWireSymbols = next;
    this.demandedWireByNormalized.clear();
    for (const wire of next) {
      const normalized = normalizeSymbol(wire);
      if (normalized && !this.demandedWireByNormalized.has(normalized)) {
        this.demandedWireByNormalized.set(normalized, wire);
      }
    }

    // Server symbols that were wanted before but not any more.
    const removed = [...previous].filter(symbol => !next.has(symbol));

    // Server symbols that are newly wanted.
    const added = [...next].filter(symbol => !previous.has(symbol));

    // For each removed symbol: forget its confirmation/rejection and mark its price as
    // not usable, because no new prices will arrive for it.
    for (const symbol of removed) {
      this.acknowledged.delete(symbol);
      this.rejectedFeedSymbols.delete(symbol);
      this.markUnavailable(symbol);
    }

    // No price is wanted at all: close the price socket and forget it.
    if (!next.size) {
      if (this.feedReconnect) { clearTimeout(this.feedReconnect); this.feedReconnect = null; }
      this.closeSocket(this.feed);
      this.feed = null;
      this.sentFeedSymbols.clear();
      this.rejectedFeedSymbols.clear();
      this.feedSubscribePending = false;
      this.subscribedAt = 0;
    }

    // Prices are wanted but there is no price socket yet: open one (skip while lifecycle-suspended
    // or while a feed-only reconnect backoff timer is waiting).
    else if (!this.feed && !this.feedReconnect) {
      if (!this.isLifecycleSuspended()) {
        // Build the price socket address and add the feed broker id to it.
        const url = new URL(context.feedWsBase); url.searchParams.set('broker_id', context.feedBrokerId);

        // Start the silence clock now; `subscribedAt` is stamped inside `onopen`
        // after the WebSocket handshake completes to prevent premature 3s resubscribe storms.
        this.lastFeedMessage = Date.now();
        this.subscribedAt = 0;

        // Open the socket. Its open handler subscribes to all wanted symbols.
        this.feed = this.open(url.toString(), context, 'feed');
      }

      // The price socket is already open (state 1): diff against `sentFeedSymbols` so
      // demand changes during transient suspension never drop subscribes or unsubscribes.
    } else if (this.feed && this.feed.readyState === 1) {
      this.flushOpenFeedDelta();
    }

    // Candle streams that became valid in this update (they must be
    // subscribed on an already open candle socket).
    const addedCandles: CandleDemand[] = [];

    // Check every candle demand that was not checked before.
    for (const demand of this.candleListeners.values()) {
      // Already checked: skip it.
      if (demand.valid !== undefined) continue;

      // Find the server spelling of its symbol.
      const wire = resolvePublicWireSymbol(demand.symbol, catalog);

      // Valid only when the server knows the symbol.
      demand.valid = Boolean(wire);

      // If valid, use the server spelling from now on and note it as new.
      if (wire) { demand.symbol = wire; addedCandles.push(demand); }
    }

    // Build the channel table again from zero.
    this.candleChannels.clear();

    // Add every valid candle demand under its channel name.
    for (const demand of this.candleListeners.values()) {
      if (demand.valid) this.candleChannels.set(candleChannel(demand.symbol, demand.tf), demand);
    }

    // No candles are wanted: close the candle socket and forget it.
    if (!this.candleChannels.size) {
      if (this.candleReconnect) { clearTimeout(this.candleReconnect); this.candleReconnect = null; }
      this.closeSocket(this.candles);
      this.candles = null;
      this.sentCandleChannels.clear();
      this.candleSubscribePending = false;
    }

    // Candles are wanted but there is no candle socket: start its silence
    // clock now and open it (skip while lifecycle-suspended or waiting for candle backoff).
    else if (!this.candles && !this.candleReconnect) {
      if (!this.isLifecycleSuspended()) {
        this.lastCandleMessage = Date.now();
        this.candles = this.open(context.candleWsBase, context, 'candles');
      }
    }

    // The candle socket exists: subscribe only the newly valid channels (or defer if suspended).
    else if (this.candles) {
      if (addedCandles.length > 0 && this.candles.readyState === 1 && this.isLifecycleSuspended()) {
        this.candleSubscribePending = true;
      } else {
        for (const demand of addedCandles) this.sendCandle('subscribe', demand);
      }
    }

    // Seed newly demanded symbols only. Adding a second listener must not scan
    // the broker's entire catalog or replay snapshots over live prices.
    for (const wire of added) {
      // Send each catalog price of this symbol as a snapshot price.
      for (const row of this.snapshotQuotesBySymbol.get(wire) ?? []) this.publish(row, 'rest_snapshot');
    }

    // A socket exists but the watch timer is not running: start it (every
    // 3 seconds).
    if ((this.feed || this.candles) && !this.timer) this.timer = setInterval(() => this.watch(), 3000);

    // No socket exists but the timer still runs: stop it and forget it.
    else if (!this.feed && !this.candles && this.timer) { clearInterval(this.timer); this.timer = null; }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.5: CONNECT (DOWNLOAD THE CATALOG FIRST)
  // This is an arrow function field, so it keeps the right object even when
  // it is passed around as a plain function.
  // -------------------------------------------------------------------------

  connect = async (): Promise<void> => {
    // Do nothing when work is not allowed, lifecycle-suspended, or when a connect
    // is already running, or when a socket is already there.
    if (!this.eligible() || this.isLifecycleSuspended() || this.connecting || this.feed || this.candles) return;

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      setPublicMarketStatus('offline');
      return;
    }
    this.waitingForOnline = false;

    // Take the chosen broker (it must exist, the eligible check proved it),
    // remember it, and mark "connect is running".
    const context = getPublicBrokerContext()!; this.context = context; this.connecting = true;

    // Show the reconnecting status when we had prices or failures before,
    // else show the loading status (the very first connect).
    setPublicMarketStatus(this.hasReceivedQuote || this.retries > 0 ? 'reconnecting' : 'loading');

    // Remember the current stop counter, to notice a stop during the wait.
    const lifecycle = this.lifecycle;

    // Make a cancel handle for the download and keep it, so a stop can
    // cancel the download.
    const controller = new AbortController(); this.catalogController = controller;
    try {
      const loopbackTargetUrl = this.needsLoopbackReadyCheckOnWake
        ? findLoopbackTargetUrl(context)
        : '';
      this.needsLoopbackReadyCheckOnWake = false;
      if (loopbackTargetUrl) {
        const shouldContinue = () =>
          !this.isLifecycleSuspended() &&
          this.eligible() &&
          isPublicBrokerContextCurrent(context) &&
          this.context === context &&
          lifecycle === this.lifecycle;
        if (this.runtime.waitForBridgeReady) {
          await this.runtime.waitForBridgeReady(loopbackTargetUrl, shouldContinue);
        } else {
          await waitForLoopbackBridgeReady(loopbackTargetUrl, { shouldContinue });
        }
        if (this.isLifecycleSuspended()) {
          this.needsLoopbackReadyCheckOnWake = true;
          return;
        }
        if (!shouldContinue()) return;
      }

      // Download the catalog of the chosen broker (this takes some time).
      const catalog = await getOrrnnDemoPublicMarketCatalog(controller.signal);

      // While we waited, something may have changed: work no longer allowed,
      // another broker chosen, or a stop happened. Then drop this result.
      if (!this.eligible() || !isPublicBrokerContextCurrent(context) || this.context !== context || lifecycle !== this.lifecycle) return;

      // Keep the catalog.
      this.catalog = catalog;

      // Index the extra symbol facts by server symbol for fast lookup.
      this.instrumentMetadata = new Map(catalog.instruments.map(row => [String(row.symbol), row]));

      // Group the catalog prices by server symbol, starting from empty.
      this.snapshotQuotesBySymbol.clear();
      for (const row of catalog.quotes) {
        // The server symbol of this price row, as text.
        const symbol = String(row.symbol);

        // The rows we already have for this symbol (or a new empty list).
        const rows = this.snapshotQuotesBySymbol.get(symbol) ?? [];

        // Add this row and store the list.
        rows.push(row);
        this.snapshotQuotesBySymbol.set(symbol, rows);
      }

      // The connect step is done. Clear the flag first, because the demand
      // update below leaves early while it is set.
      this.connecting = false;

      // Now open the sockets and subscribe for what the screens want.
      this.reconcileDemand();

      // On failure: only when no stop happened meanwhile, stop everything, show
      // offline and plan a reconnect. Finally (success or failure): forget the
      // cancel handle if it is still ours, and clear the running flag if no
      // stop happened meanwhile.
    } catch { if (lifecycle === this.lifecycle) { this.stop(); setPublicMarketStatus('offline'); this.scheduleReconnect(); } } finally {
      if (this.catalogController === controller) this.catalogController = null;
      if (lifecycle === this.lifecycle) this.connecting = false;
    }
  };

  // -------------------------------------------------------------------------
  // SECTION 4.6: OPEN ONE SOCKET AND HANDLE ITS EVENTS
  // The same code serves both kinds of socket. The kind (price feed or
  // candles) decides how messages are read.
  // -------------------------------------------------------------------------

  private open(url: string, context: PublicBrokerContext, kind: 'feed' | 'candles'): WebSocket {
    // Ask the app to open the socket.
    const socket = this.runtime.openSocket(url);

    // Retry backoff resets only after THIS socket receives its first valid data frame
    // (never on bare TCP open, preventing 750ms open-then-drop spin loops).
    let receivedDataFrame = false;

    // A check used by every event below: is this socket still the one we
    // use? It must be the same broker, the work must still be allowed, and
    // the stored socket of this kind must be this very socket. Events of an
    // old socket are ignored this way.
    const current = () => isPublicBrokerContextCurrent(context) && this.context === context && this.eligible() && (kind === 'feed' ? this.feed : this.candles) === socket;

    // When the socket has opened:
    socket.onopen = () => {
      // It is an old socket: close it and do nothing else.
      if (!current()) { try { socket.close(); } catch { } return; }
      if (this.isLifecycleSuspended()) {
        if (kind === 'feed') {
          this.feedSubscribePending = true;
        } else {
          this.candleSubscribePending = true;
        }
        return;
      }

      // The connection opened, so heal any stale offline state (backoff reset
      // stays gated until this socket receives its first valid data frame).
      reportNetworkSuccess();

      // Price socket: subscribe to all wanted server symbols at once and stamp
      // `subscribedAt` now that the handshake has actually completed.
      if (kind === 'feed') {
        this.feedSubscribePending = false;
        this.sentFeedSymbols.clear();
        this.rejectedFeedSymbols.clear();
        useConnectionTelemetryStore.getState().setConnectionState('connected');
        this.feedPingUnsupported = false;
        this.receivedLiveFeedTick = false;
        this.lastFeedPingSentAt = 0;
        this.lastFeedPingStartedAt = 0;
        const symbols = [...this.demandedWireSymbols];
        if (symbols.length > 0) {
          this.subscribedAt = Date.now();
          if (this.safeSend(socket, JSON.stringify({ type: 'subscribe', symbols }))) {
            for (const sym of symbols) this.sentFeedSymbols.add(sym);
          } else {
            this.feedSubscribePending = true;
          }
        } else {
          this.subscribedAt = 0;
        }
      }

      // Candle socket: subscribe to every wanted candle channel.
      else {
        this.candleSubscribePending = false;
        this.sentCandleChannels.clear();
        for (const demand of this.candleListeners.values()) this.sendCandle('subscribe', demand);
      }
    };

    // When a message arrives:
    socket.onmessage = event => {
      // Ignore messages of an old socket.
      if (!current()) return;

      // Read the message. Text is read as JSON; other data is used as it is.
      // A broken message is ignored.
      let payload: any; try { payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }

      // If the message names a broker, it must be our broker (case-insensitive,
      // matching authenticated `evaluateQuoteStreamTick`).
      const expectedBrokerId = kind === 'feed' ? context.feedBrokerId : context.brokerId;
      if (
        payload?.broker_id !== undefined &&
        String(payload.broker_id).trim().toLowerCase() !== String(expectedBrokerId ?? '').trim().toLowerCase()
      ) return;

      // ---- Price socket messages ----
      if (kind === 'feed') {
        const isErrorFrame = String(payload?.type ?? '').trim().toLowerCase() === 'error';

        // Note the time only for non-error messages so server error replies
        // (including `unsupported_request` for ping) can never reset the 30s
        // silence watchdog and mask a silent upstream feed.
        if (!isErrorFrame) {
          this.lastFeedMessage = Date.now();
        }

        // The server asks "are you there?": answer with a pong that carries
        // the same time value (skipped while lifecycle-suspended).
        if (payload?.type === 'ping') this.safeSend(socket, JSON.stringify({ type: 'pong', timestamp: payload.timestamp }));

        // Measure public feed ping -> pong RTT when server replies to our heartbeat ping.
        if (payload?.type === 'pong' || payload?.action === 'pong') {
          if (this.lastFeedPingSentAt > 0 && this.lastFeedPingStartedAt > 0) {
            const echo = extractPongEchoId(payload);
            if (echo === null || echo === this.lastFeedPingSentAt) {
              const rttMs = monotonicNow() - this.lastFeedPingStartedAt;
              if (Number.isFinite(rttMs) && rttMs >= 0) {
                useConnectionTelemetryStore.getState().recordWsLatency(rttMs, Date.now());
                reportObservedNetworkRttMs(rttMs);
              }
              this.lastFeedPingSentAt = 0;
              this.lastFeedPingStartedAt = 0;
            }
          }
        }

        // Is this message a subscribe answer?
        const ack = quoteAcknowledgment(payload);

        // Yes: remember the accepted symbols as confirmed. For rejected ones,
        // forget the confirmation, stop resubscribe spam, and mark their price unavailable.
        if (ack) {
          for (const symbol of ack.accepted) {
            this.acknowledged.add(symbol);
            this.rejectedFeedSymbols.delete(symbol);
          }
          for (const symbol of ack.rejected) {
            this.acknowledged.delete(symbol);
            this.rejectedFeedSymbols.add(symbol);
            this.markUnavailable(symbol);
          }
        }

        // The server reports an error: ignore benign `unsupported_request` replies
        // (bridge `/ws/feed` and SuperAdmin `PublicFeedHub` reject JSON
        // `{"type":"ping"}` with `unsupported_request` while keeping the stream
        // open), and stop sending further JSON pings on this connection. For any
        // real feed error, mark every wanted symbol unavailable.
        else if (isErrorFrame) {
          const errorCode = String(payload?.code ?? '').trim().toLowerCase();
          const errorRequest = String(payload?.request ?? '').trim().toLowerCase();
          if (errorCode === 'unsupported_request' && errorRequest === 'ping') {
            this.feedPingUnsupported = true;
            this.lastFeedPingSentAt = 0;
            this.lastFeedPingStartedAt = 0;
          } else if (errorCode !== 'unsupported_request') {
            for (const wire of this.wireSymbols.values()) this.markUnavailable(wire);
          }

          // Otherwise it is price data: find every price row in it and publish
          // each one as a live socket price.
        } else {
          const isSnapshotFrame = payload?.type === 'snapshot';
          const quoteRows = getOrrnnDemoPublicQuotePayloads(payload);
          if (!receivedDataFrame && quoteRows.length > 0) {
            receivedDataFrame = true;
            this.feedRetries = 0;
            this.retries = 0;
          }
          if (!isSnapshotFrame && quoteRows.length > 0) {
            this.receivedLiveFeedTick = true;
            this.consecutiveSilentFeedRestarts = 0;
          }
          for (const row of quoteRows) this.publish(row, 'websocket', isSnapshotFrame);
        }

        // ---- Candle socket messages ----
      } else {
        // Note the time, so the watch timer knows the socket is alive.
        this.lastCandleMessage = Date.now();

        // For every channel the server confirmed in this message...
        for (const channel of acknowledgedChannels(payload)) {
          // ...find our demand for that channel...
          const demand = this.candleChannels.get(channel);

          // ...mark it confirmed, not rejected, and cancel any running candle
          // web request, because live candles will now come by socket.
          if (demand) { demand.ack = true; demand.rejected = false; demand.controller?.abort(); }
        }

        // The channel name of this message (empty text if it has none).
        const channel = typeof payload?.channel === 'string' ? payload.channel : '';

        // Find our demand for that channel.
        const demand = this.candleChannels.get(channel);

        // Not one of our channels: ignore the message.
        if (!demand) return;

        // The server refused or failed this channel: mark it not confirmed and
        // rejected, and load the latest candles by web request instead.
        if (payload.type === 'error' || payload.error || payload.action === 'error') { demand.ack = false; demand.rejected = true; void this.poll(demand); return; }

        // The candle data may sit inside a data field, or be the message itself.
        const data = payload.data ?? payload;

        // Find the list of candles. It may be under data, under the message,
        // be the data itself, or be one single candle (then wrap it in a list).
        const rows = Array.isArray(data?.candles) ? data.candles : Array.isArray(payload.candles) ? payload.candles : Array.isArray(data) ? data : [data];

        if (!receivedDataFrame && rows.length > 0) {
          receivedDataFrame = true;
          this.candleRetries = 0;
          this.retries = 0;
        }

        // Clean and send each candle to the listeners.
        for (const row of rows) this.publishCandle(demand, row);
      }
    };

    // Errors need no work here: a close event always follows an error.
    socket.onerror = () => { };

    // When the socket closes and it is still our socket: tear down and reopen
    // ONLY this socket kind (feed vs candles), leaving the sibling socket undisturbed.
    socket.onclose = () => {
      if (!current()) return;
      if (kind === 'feed') {
        const telemetry = useConnectionTelemetryStore.getState();
        telemetry.resetWsLatency();
        telemetry.setConnectionState('reconnecting');
        this.closeSocket(this.feed);
        this.feed = null;
        this.acknowledged.clear();
        this.sentFeedSymbols.clear();
        this.rejectedFeedSymbols.clear();
        this.feedSubscribePending = false;
        this.feedPingUnsupported = false;
        this.receivedLiveFeedTick = false;
        this.lastFeedPingSentAt = 0;
        this.lastFeedPingStartedAt = 0;
        this.subscribedAt = 0;
        if (this.context && isPublicBrokerContextCurrent(this.context) && this.runtime.isGuest()) {
          for (const wire of this.wireSymbols.values()) this.markUnavailable(wire);
        }
        if (!this.candles && this.timer) {
          clearInterval(this.timer);
          this.timer = null;
        }
        this.scheduleKindReconnect('feed');
      } else {
        this.closeSocket(this.candles);
        this.candles = null;
        this.sentCandleChannels.clear();
        this.candleSubscribePending = false;
        for (const demand of this.candleListeners.values()) {
          demand.ack = false;
        }
        if (!this.feed && this.timer) {
          clearInterval(this.timer);
          this.timer = null;
        }
        this.scheduleKindReconnect('candles');
      }
    };

    // Give the new socket back to the caller, who stores it.
    return socket;
  }

  // -------------------------------------------------------------------------
  // SECTION 4.7: SEND PRICES AND CANDLES TO THE APP
  // -------------------------------------------------------------------------

  // Marks one symbol's price as not usable for trading. The price stays on
  // screen, and listening screens are told the symbol has no live price.
  private markUnavailable(symbol: string) {
    // Drop any staged coalesced quote patch so a queued pre-drop tick cannot overwrite unavailable state.
    const pendingKey = normalizeSymbol(symbol);
    if (pendingKey) {
      this.pendingIosStoreQuotes.delete(pendingKey);
    }

    // Mark the price in the trading store (shown, but not tradable).
    markQuoteMarketDataUnavailable(symbol);

    // Tell the guest screens that this symbol's price is no longer valid.
    invalidatePublicQuote(symbol);
  }

  // Checks, cleans, saves and sends one price row. The transport says where
  // the row came from: the live socket or the catalog snapshot.
  private publish(payload: unknown, transport: 'websocket' | 'rest_snapshot', fromFeedSnapshot = false) {
    // Not an object: there is nothing to read.
    if (!payload || typeof payload !== 'object') return;

    // Treat the row as a plain record of named fields.
    const row = payload as Record<string, unknown>;

    // If the row names a broker, it must be our feed broker (case-insensitive).
    if (
      row.broker_id !== undefined &&
      String(row.broker_id).trim().toLowerCase() !== String(this.context?.feedBrokerId ?? '').trim().toLowerCase()
    ) return;

    // The server symbol of the row (empty text if missing). Match exact wire
    // spelling first, then normalized case-insensitive spelling.
    const incomingRaw = String(row.symbol ?? '').trim();
    const raw = this.demandedWireSymbols.has(incomingRaw)
      ? incomingRaw
      : this.demandedWireByNormalized.get(normalizeSymbol(incomingRaw)) ?? '';

    // Ignore symbols that no screen wants right now.
    if (!raw) return;

    // The price the store already holds for this symbol (if any), overlaid with any
    // staged coalesced tick not yet flushed to Zustand so ordering & partial-field checks stay accurate.
    const normalizedRetainedKey = normalizeSymbol(raw);
    const storeRetained = useTradingState.getState().quotes[normalizedRetainedKey];
    const pendingPatch = this.pendingIosStoreQuotes.get(normalizedRetainedKey);
    const retained = pendingPatch
      ? (storeRetained ? { ...storeRetained, ...pendingPatch } : pendingPatch)
      : storeRetained;

    // A catalog price must never replace a price we already have, because
    // the catalog price is older. However, if the live quote lacks backend
    // volume and the catalog snapshot carries one, backfill ONLY the volume.
    if (transport === 'rest_snapshot' && retained) {
      if (retained.volumeSource !== 'backend' || retained.volume === undefined) {
        const snapshotVolumeFields = extractBackendQuoteVolumeFields(row);
        const snapshotVolume = snapshotVolumeFields.volume ?? extractBackendQuoteVolume(row);
        if (snapshotVolume !== undefined) {
          useTradingState.getState().setQuote(raw, {
            volume: snapshotVolume,
            ...(snapshotVolumeFields.tickVolume === undefined ? {} : { tickVolume: snapshotVolumeFields.tickVolume }),
            ...(snapshotVolumeFields.realVolume === undefined ? {} : { realVolume: snapshotVolumeFields.realVolume }),
            volumeSource: 'backend',
          });
          if (typeof retained.bid === 'number' && typeof retained.ask === 'number') {
            const volumeBackfillTick: QuoteTickEvent = {
              symbol: normalizeSymbol(raw),
              rawSymbol: raw,
              bid: retained.bid,
              ask: retained.ask,
              volume: snapshotVolume,
              ...(snapshotVolumeFields.tickVolume === undefined ? {} : { tickVolume: snapshotVolumeFields.tickVolume }),
              ...(snapshotVolumeFields.realVolume === undefined ? {} : { realVolume: snapshotVolumeFields.realVolume }),
              digits: retained.digits,
              point: retained.point,
              tickSize: retained.tickSize,
              sequence: retained.sequence,
              stale: retained.stale,
              tradable: retained.tradable,
              degraded: retained.degraded,
              marketState: retained.marketState,
              transport: retained.transport ?? 'websocket',
              feedTickAt: retained.feedTickAt,
              receivedAt: retained.lastReceivedAt ?? Date.now(),
              timestamp: retained.lastTickAt ?? Date.now(),
            };
            this.quoteListeners.get(normalizeSymbol(raw))?.forEach(listener => listener(volumeBackfillTick));
          }
        }
      }
      return;
    }

    // The server says it has no price for this symbol: mark it not usable.
    if (row.has_quote === false) { this.markUnavailable(raw); return; }

    // Clean the row. The catalog facts of the symbol (like decimals) go
    // first, so fields of the row itself win. If the row has no time, the
    // current time is used. If cleaning failed (for example no bid or ask,
    // or ask below bid), drop the row.
    const now = Date.now();
    const result = normalizeQuoteTickPayload({ ...this.instrumentMetadata.get(raw), ...row }, now); if (!result.ok) return;

    const isIncomingExecutable = isQuoteStatusExecutable(result.update);
    const isRetainedExecutable = Boolean(
      retained &&
      retained.transport === 'websocket' &&
      isQuoteStatusExecutable(retained),
    );
    const retainedFreshnessAnchor = retained?.lastReceivedAt ?? retained?.lastTickAt;
    const isRetainedFreshLiveExecutable = Boolean(
      isRetainedExecutable &&
      typeof retainedFreshnessAnchor === 'number' &&
      now - retainedFreshnessAnchor >= -MARKET_QUOTE_FUTURE_SKEW_MS &&
      now - retainedFreshnessAnchor <= MARKET_QUOTE_STALE_AFTER_MS,
    );

    // Never let a subscribe-handshake `{"type":"snapshot"}` with non-executable flags
    // (e.g. `tradable: false, market_state: "source_mismatch"`) downgrade a fresh live quote.
    if (fromFeedSnapshot && !isIncomingExecutable && isRetainedFreshLiveExecutable) {
      return;
    }

    // The price time, in milliseconds (or null if unknown).
    let normalizedTickMs = normalizeQuoteTickTimestampToMs(result.update.timestamp);
    const normalizedSymbolKey = normalizeSymbol(raw);

    // Backend `source_revision` authority (`tick_bridge.go` `compare_payload_order`):
    // - Lower `source_revision` is strictly fenced (stale old quote source).
    // - Higher `source_revision` supersedes the old source's timestamp baseline
    //   immediately on tick #1 without waiting for fallback heuristics.
    const incomingSourceRevision = result.update.sourceRevision;
    const previousSourceRevision = this.lastSourceRevisionBySymbol.get(normalizedSymbolKey);
    let sourceRevisionAdvanced = false;
    if (
      incomingSourceRevision !== undefined &&
      previousSourceRevision !== undefined &&
      incomingSourceRevision !== previousSourceRevision
    ) {
      if (incomingSourceRevision < previousSourceRevision) {
        return;
      }
      sourceRevisionAdvanced = true;
    }

    // Mixed-resolution tolerance: when a prior snapshot carried millisecond
    // precision and the next incremental tick arrives in the same UTC second
    // with Unix-second precision, clamp to `retained.feedTickAt` instead of
    // falsely dropping it as older.
    if (
      !sourceRevisionAdvanced &&
      result.update.timestampSource === 'feed' &&
      retained?.feedTickAt !== undefined &&
      normalizedTickMs !== null &&
      normalizedTickMs < retained.feedTickAt
    ) {
      const rawNumericTs =
        typeof result.update.timestamp === 'number' && Number.isFinite(result.update.timestamp)
          ? result.update.timestamp
          : null;
      if (
        rawNumericTs !== null &&
        rawNumericTs > 0 &&
        rawNumericTs < 1e11 &&
        retained.feedTickAt - normalizedTickMs < 1_000 &&
        Math.floor(normalizedTickMs / 1_000) === Math.floor(retained.feedTickAt / 1_000)
      ) {
        normalizedTickMs = retained.feedTickAt;
      }
    }

    // When the time came from the feed itself and it is OLDER than the feed
    // time of the price we already show, drop single out-of-order replays.
    // If the backend bumped `source_revision`, accept immediately above;
    // otherwise self-heal on 2+ consecutive strictly advancing healthy executable
    // ticks or sustained rejections across `PUBLIC_ORDER_HEAL_WINDOW_MS`.
    const supersedesNonExecutableSnapshot =
      !fromFeedSnapshot &&
      isIncomingExecutable &&
      this.nonExecutableSnapshotSymbols.has(normalizedSymbolKey);
    if (
      !sourceRevisionAdvanced &&
      !supersedesNonExecutableSnapshot &&
      result.update.timestampSource === 'feed' &&
      retained?.feedTickAt !== undefined &&
      normalizedTickMs !== null &&
      normalizedTickMs < retained.feedTickAt
    ) {
      const prior = this.orderingRejectionsBySymbol.get(normalizedSymbolKey);
      const nextCount = (prior?.count ?? 0) + 1;
      const firstRejectedAt = prior?.firstRejectedAt ?? now;
      const isAdvancingHealthyStream =
        prior !== undefined &&
        nextCount >= 2 &&
        result.update.stale !== true &&
        result.update.degraded !== true &&
        result.update.sourceMismatch !== true &&
        isIncomingExecutable &&
        normalizedTickMs > prior.lastRejectedTickMs;
      const isSustainedRejection =
        nextCount >= PUBLIC_ORDER_HEAL_MIN_REJECTS &&
        result.update.stale !== true &&
        result.update.degraded !== true &&
        result.update.sourceMismatch !== true &&
        isIncomingExecutable &&
        now - firstRejectedAt >= PUBLIC_ORDER_HEAL_WINDOW_MS;
      if (isAdvancingHealthyStream || isSustainedRejection) {
        this.orderingRejectionsBySymbol.delete(normalizedSymbolKey);
      } else {
        this.orderingRejectionsBySymbol.set(normalizedSymbolKey, {
          count: nextCount,
          firstRejectedAt,
          lastRejectedTickMs: normalizedTickMs,
        });
        return;
      }
    } else {
      this.orderingRejectionsBySymbol.delete(normalizedSymbolKey);
    }

    if (incomingSourceRevision !== undefined) {
      this.lastSourceRevisionBySymbol.set(normalizedSymbolKey, incomingSourceRevision);
    }

    if (fromFeedSnapshot && !isIncomingExecutable) {
      this.nonExecutableSnapshotSymbols.add(normalizedSymbolKey);
    } else if (!fromFeedSnapshot) {
      this.nonExecutableSnapshotSymbols.delete(normalizedSymbolKey);
    }

    // We have received at least one good price.
    this.hasReceivedQuote = true;

    // Any valid live WebSocket tick proves both subscription receipt and feed
    // liveness even if the server omitted an explicit `subscribed` ACK frame.
    if (transport === 'websocket') {
      this.acknowledged.add(raw);
      setPublicMarketStatus('live');
    }

    // A short name for the cleaned update.
    const update = result.update;

    // Build the final price event. Start from the cleaned update and repeat
    // symbol, bid and ask so they are always present.
    const rawSequence =
      row.sequence ??
      row.seq ??
      row.source_seq ??
      row.sourceSeq ??
      row.sequence_id ??
      row.sequenceId ??
      row.source_sequence ??
      row.sourceSequence;

    const tick: QuoteTickEvent = {
      ...update, symbol: update.symbol, bid: update.bid, ask: update.ask,

      // The sequence: if the row has a sequence field (under any of its wire
      // names, including SuperAdmin `sequence_id` / `source_sequence`) that is
      // text, keep it as text exactly. Otherwise use the cleaned sequence. A
      // long digit text could lose digits as a number.
      // Sequence identifiers are opaque even when they consist solely of digits.
      sequence: typeof rawSequence === 'string' ? rawSequence : update.sequence,

      // When we received it (wall clock and forward-only clock), and the
      // price time (the current time when the price time is unknown).
      receivedAt: Date.now(), receiptMonotonicAt: quoteLatencyMonotonicNow(), timestamp: normalizedTickMs ?? Date.now(),

      // The feed time only when it really came from the feed, and the source.
      feedTickAt: update.timestampSource === 'feed' ? normalizedTickMs ?? undefined : undefined,
      transport,
      ...(fromFeedSnapshot ? { fromFeedSnapshot: true } : {}),
    };

    // Save the price in the trading store, so every screen can show it. On iOS,
    // coalesce rapid guest ticks (~33ms) instead of cloning `{ ...quotes }`
    // synchronously on every incoming frame while keeping symbol listeners immediate.
    // Status/integrity fields are always written explicitly so a fresh live tick
    // never inherits stale `sourceMismatch`/`staleReason`/`ageMs`/`ageSec` from a
    // prior snapshot.
    this.stageTradingStateQuote(raw, {
      bid: tick.bid, ask: tick.ask, lastTickAt: tick.timestamp, lastReceivedAt: tick.receivedAt, feedTickAt: tick.feedTickAt,
      ...(tick.high !== undefined ? { high: tick.high } : {}),
      ...(tick.low !== undefined ? { low: tick.low } : {}),
      ...(tick.open !== undefined ? { open: tick.open } : {}),
      ...(tick.last !== undefined ? { close: tick.last } : {}),
      ...(tick.changePct !== undefined ? { changePct: tick.changePct } : {}),
      ...(tick.spread !== undefined ? { spread: tick.spread } : {}),
      ...(tick.volume !== undefined ? { volume: tick.volume, volumeSource: 'backend' as const } : {}),
      ...(tick.tickVolume !== undefined ? { tickVolume: tick.tickVolume } : {}),
      ...(tick.realVolume !== undefined ? { realVolume: tick.realVolume } : {}),
      digits: tick.digits, digitsSource: tick.digits === undefined ? undefined : 'backend', point: tick.point, tickSize: tick.tickSize, sequence: tick.sequence,
      ...(tick.source !== undefined ? { source: tick.source } : {}),
      ...(tick.authority !== undefined ? { authority: tick.authority } : {}),
      sourceRevision: tick.sourceRevision,
      sourceMismatch: tick.sourceMismatch,
      staleReason: tick.staleReason,
      ageMs: tick.ageMs,
      ageSec: tick.ageSec,
      stale: tick.stale, tradable: tick.tradable, degraded: tick.degraded, marketState: tick.marketState, transport
    });

    // Give the price to every listener of this symbol, at once.
    this.quoteListeners.get(normalizeSymbol(raw))?.forEach(listener => listener(tick));
  }

  private pendingIosStoreQuotes = new Map<string, any>();
  private pendingIosStoreFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private sparePendingIosStoreQuotes = new Map<string, any>();
  private iosScrollPauseUnsubscribe: (() => void) | null = null;

  private armPublicIosScrollWakeup(iosScrollPause: PublicIosScrollPauseModule): void {
    if (this.iosScrollPauseUnsubscribe) return;
    this.iosScrollPauseUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
      if (!paused) {
        this.iosScrollPauseUnsubscribe?.();
        this.iosScrollPauseUnsubscribe = null;
        if (this.pendingIosStoreQuotes.size > 0) {
          this.flushPendingMobileStoreQuotes();
        }
      }
    });
  }

  private flushPendingMobileStoreQuotes(): void {
    if (this.pendingIosStoreQuotes.size === 0) return;

    const iosScrollPause = getPublicIosScrollPause();
    if (iosScrollPause?.isIosScrollPaused()) {
      this.armPublicIosScrollWakeup(iosScrollPause);
      return;
    }
    if (this.iosScrollPauseUnsubscribe) {
      this.iosScrollPauseUnsubscribe();
      this.iosScrollPauseUnsubscribe = null;
    }

    // Swap two preallocated Maps instead of allocating `new Map()` on every flush.
    const batch = this.pendingIosStoreQuotes;
    const nextPending = this.sparePendingIosStoreQuotes;
    nextPending.clear();
    this.pendingIosStoreQuotes = nextPending;
    this.sparePendingIosStoreQuotes = batch;

    const now = Date.now();
    try {
      useTradingState.setState((state) => {
        // Clone `state.quotes` lazily only when at least one symbol actually changed.
        let nextQuotes: typeof state.quotes | null = null;
        let count = 0;

        batch.forEach((data, symKey) => {
          const existing = (nextQuotes ?? state.quotes)[symKey];
          const priceChanged = hasQuotePriceChange(existing, data);
          const existingAny = existing as any;
          const changePctChanged =
            'changePct' in data && data.changePct !== existingAny?.changePct;
          const lastReceivedAt =
            typeof data.lastReceivedAt === 'number' && Number.isFinite(data.lastReceivedAt)
              ? data.lastReceivedAt
              : now;

          // Skip cloning `state.quotes` and `existing` for rapid identical-price heartbeats
          // within 1s when status/flags/OHLC/volume/digits/metadata are unchanged.
          if (
            existing &&
            !priceChanged &&
            !changePctChanged &&
            data.transport !== 'rest_snapshot' &&
            existing.stale === data.stale &&
            existing.tradable === data.tradable &&
            existing.sourceMismatch === data.sourceMismatch &&
            existing.sourceRevision === data.sourceRevision &&
            existing.staleReason === data.staleReason &&
            existing.degraded === data.degraded &&
            existing.degradationReason === data.degradationReason &&
            existing.marketState === data.marketState &&
            existing.ageMs === data.ageMs &&
            existing.ageSec === data.ageSec &&
            (data.volume === undefined || data.volume === existing.volume) &&
            (data.tickVolume === undefined || data.tickVolume === existing.tickVolume) &&
            (data.realVolume === undefined || data.realVolume === existing.realVolume) &&
            (data.high === undefined || data.high === existing.high) &&
            (data.low === undefined || data.low === existing.low) &&
            (data.open === undefined || data.open === existing.open) &&
            (data.dailyOpen === undefined || data.dailyOpen === existingAny.dailyOpen) &&
            (data.previousClose === undefined || data.previousClose === existingAny.previousClose) &&
            (data.digits === undefined || data.digits === existing.digits) &&
            (data.point === undefined || data.point === existing.point) &&
            (data.tickSize === undefined || data.tickSize === existing.tickSize) &&
            (data.spread === undefined || data.spread === existing.spread) &&
            typeof existing.lastReceivedAt === 'number' &&
            lastReceivedAt >= existing.lastReceivedAt &&
            lastReceivedAt - existing.lastReceivedAt < 1_000
          ) {
            return;
          }

          if (!nextQuotes) {
            nextQuotes = { ...state.quotes };
          }
          nextQuotes[symKey] = existing ? { ...existing, ...data, symbol: symKey } : { symbol: symKey, ...data };
          count += 1;
        });

        if (count === 0 || !nextQuotes) return state;
        return { quotes: nextQuotes, tickCount: state.tickCount + count };
      });
    } finally {
      batch.clear();
    }
  }

  private stageTradingStateQuote(symbol: string, patch: any) {
    if (RUNTIME_PLATFORM_OS !== 'ios' && RUNTIME_PLATFORM_OS !== 'android') {
      useTradingState.getState().setQuote(symbol, patch);
      return;
    }
    const key = normalizeSymbol(symbol);
    if (!key) return;
    const prevPending = this.pendingIosStoreQuotes.get(key);
    this.pendingIosStoreQuotes.set(key, prevPending ? { ...prevPending, ...patch } : patch);

    // Pause store flush timers while an iOS scroll view is dragging/decelerating;
    // incoming ticks continue coalescing and flush in one batch when scrolling settles.
    const iosScrollPause = getPublicIosScrollPause();
    if (iosScrollPause?.isIosScrollPaused()) {
      this.armPublicIosScrollWakeup(iosScrollPause);
      return;
    }

    if (this.pendingIosStoreFlushTimer !== null) return;
    const flushDelayMs = shouldConserveDeviceMemory()
      ? 50
      : RUNTIME_PLATFORM_OS === 'ios'
        ? 33
        : 32;
    this.pendingIosStoreFlushTimer = setTimeout(() => {
      this.pendingIosStoreFlushTimer = null;
      this.flushPendingMobileStoreQuotes();
    }, flushDelayMs);
  }

  // Cleans one raw candle row and sends it to the listeners of one demand.
  private publishCandle(demand: CandleDemand, row: any) {
    // Clean the row. The symbol and timeframe of the demand are added, so the
    // candle is always tagged correctly.
    const candle = normalizeLiveCandle({ ...row, symbol: demand.symbol, timeframe: demand.tf });

    // Not a usable candle: drop it.
    if (!candle) return;

    // Send it to every listener, marked as a live candle.
    demand.listeners.forEach(listener => listener({ ...candle, source: 'live_candle' }));
  }

  // Sends a subscribe or unsubscribe message for one candle channel.
  private sendCandle(action: 'subscribe' | 'unsubscribe', demand: CandleDemand) {
    // Only for a valid demand, and only when the candle socket is open.
    if (!demand.valid || this.candles?.readyState !== 1) return;

    // Defer when transiently lifecycle-suspended so subscribe/unsubscribe flushes on wake.
    if (this.isLifecycleSuspended()) {
      this.candleSubscribePending = true;
      return;
    }

    // The channel name for this symbol and timeframe.
    const channel = candleChannel(demand.symbol, demand.tf);

    // Send it. The channel is given both alone and in a list, because servers
    // read one or the other.
    if (this.safeSend(this.candles, JSON.stringify({ action, channel, channels: [channel] }))) {
      if (action === 'subscribe') {
        this.sentCandleChannels.add(channel);
      } else {
        this.sentCandleChannels.delete(channel);
      }
    } else {
      this.candleSubscribePending = true;
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.8: THE WATCH TIMER AND CANDLE POLLING
  // -------------------------------------------------------------------------

  // Runs every 3 seconds while a socket exists.
  private watch() {
    // Work no longer allowed: stop everything and leave.
    if (!this.eligible()) { this.stop(); return; }

    // Skip outbound keepalive pings, resubscribes, silence restarts, and HTTP
    // candle polls while background/inactive-suspended or OTA-quiesced so no
    // guest socket writes leak into background-reclaimed iOS sockets.
    if (this.isLifecycleSuspended()) return;

    // The time now, used for all checks below.
    const now = Date.now();

    // Only while the price socket is open:
    if (this.feed?.readyState === 1) {
      // Send initial ping on the first 3s tick for immediate RTT seeding, then
      // throttle subsequent keepalive pings to every 25s — unless the server
      // explicitly rejected JSON ping with `unsupported_request`.
      if (
        !this.feedPingUnsupported &&
        (this.lastFeedPingSentAt === 0 || now - this.lastFeedPingSentAt >= 25_000)
      ) {
        this.lastFeedPingSentAt = now;
        this.lastFeedPingStartedAt = monotonicNow();
        this.safeSend(this.feed, JSON.stringify({ type: 'ping', timestamp: now }));
      }

      // The wanted symbols that the server has neither confirmed nor explicitly rejected.
      const missing = [...this.demandedWireSymbols].filter(
        symbol => !this.acknowledged.has(symbol) && !this.rejectedFeedSymbols.has(symbol),
      );

      // If some are missing (either initial subscribe was deferred during suspension so
      // `subscribedAt === 0`, or after the cooldown: 8s normal, 15s low bandwidth),
      // ask for those symbols again and advance `subscribedAt` to avoid spamming.
      const resubscribeCooldownMs = isLowBandwidthNetwork() ? 15_000 : 8_000;
      if (missing.length && (this.subscribedAt === 0 || now - this.subscribedAt > resubscribeCooldownMs)) {
        this.subscribedAt = now;
        this.feedSubscribePending = false;
        if (this.safeSend(this.feed, JSON.stringify({ type: 'subscribe', symbols: missing }))) {
          for (const sym of missing) this.sentFeedSymbols.add(sym);
        }
      }

      // Silence timeout: when the server rejects JSON pings and no live ticks have arrived
      // (or after a prior silent restart, e.g. weekend/closed market), relax to 120s to avoid
      // 30s reconnect thrash while keeping 30s recovery for active mid-session stalls.
      const feedSilenceTimeoutMs =
        this.feedPingUnsupported && (!this.receivedLiveFeedTick || this.consecutiveSilentFeedRestarts > 0)
          ? PUBLIC_FEED_PING_UNSUPPORTED_SILENCE_TIMEOUT_MS
          : PUBLIC_FEED_SILENCE_TIMEOUT_MS;
      if (now - this.lastFeedMessage > feedSilenceTimeoutMs) {
        this.restartFeedForSilence();
        return;
      }
    }

    // The candle socket sent nothing for 60 seconds: restart ONLY the candle socket
    // so a quiet chart feed never tears down healthy watchlist price streaming.
    if (this.candles && now - this.lastCandleMessage > PUBLIC_CANDLE_SILENCE_TIMEOUT_MS) {
      this.restartCandlesForSilence();
      return;
    }

    // For every candle stream the server has not confirmed, load the latest
    // candles by web request at a bounded cadence (10s normal, 15s low bandwidth).
    const candlePollIntervalMs = isLowBandwidthNetwork() ? 15_000 : 10_000;
    for (const demand of this.candleListeners.values()) {
      if (!demand.ack && (!demand.lastPollAt || now - demand.lastPollAt >= candlePollIntervalMs)) {
        demand.lastPollAt = now;
        void this.poll(demand);
      }
    }
  }

  // Loads the latest 3 candles of one demand by a normal web request.
  private async poll(demand: CandleDemand) {
    // Skip when the demand is not valid, a request is already running, work
    // is not allowed, lifecycle-suspended, there is no broker, or the socket
    // already confirmed it.
    if (!demand.valid || demand.polling || !this.eligible() || this.isLifecycleSuspended() || !this.context || demand.ack) return;

    // Remember the broker and the stop counter, to check them after the wait.
    const context = this.context;
    const lifecycle = this.lifecycle;

    // A cancel handle for this one request.
    const controller = new AbortController();

    // Mark "request running" and keep the cancel handle on the demand.
    demand.polling = true; demand.controller = controller;
    try {
      // Ask the server for the latest 3 candles of this symbol and timeframe.
      const result = await getOrrnnDemoPublicCandles(demand.symbol, demand.tf, 3, controller.signal);

      // Use the answer only if all of this is still true: not cancelled, still
      // the newest request of this demand, no stop happened, work is allowed,
      // same broker, and the demand is still the one for its channel.
      if (!controller.signal.aborted && demand.controller === controller && lifecycle === this.lifecycle &&
        this.eligible() && isPublicBrokerContextCurrent(context) &&
        this.candleChannels.get(candleChannel(demand.symbol, demand.tf)) === demand) {
        // Clean and send each candle to the listeners.
        for (const row of result.candles) this.publishCandle(demand, row);
      }

      // A failed request is ignored; the next timer round tries again. Finally,
      // if this request is still the demand's own, clear the running flag and
      // the cancel handle (a newer request must keep its own).
    } catch { } finally {
      if (demand.controller === controller) { demand.polling = false; demand.controller = undefined; }
    }
  }

  // -------------------------------------------------------------------------
  // SECTION 4.9: PLAN A RECONNECT
  // -------------------------------------------------------------------------

  private scheduleKindReconnect(kind: 'feed' | 'candles') {
    const existingTimer = kind === 'feed' ? this.feedReconnect : this.candleReconnect;
    if (existingTimer || this.reconnect || !this.eligible() || this.isLifecycleSuspended()) return;

    if (kind === 'feed') {
      setPublicMarketStatus('reconnecting');
    }

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      return;
    }
    this.waitingForOnline = false;

    const attempt = kind === 'feed' ? this.feedRetries++ : this.candleRetries++;
    const baseDelayMs = Math.min(30000, 750 * 2 ** attempt);
    const jitteredDelayMs = Math.round(baseDelayMs * (0.75 + Math.random() * 0.5));
    const timer = setTimeout(() => {
      if (kind === 'feed') {
        this.feedReconnect = null;
      } else {
        this.candleReconnect = null;
      }
      if (!this.eligible() || this.isLifecycleSuspended()) return;
      if (this.context && this.catalog && isPublicBrokerContextCurrent(this.context)) {
        this.reconcileDemand();
      } else {
        void this.connect();
      }
    }, jitteredDelayMs);

    if (kind === 'feed') {
      this.feedReconnect = timer;
    } else {
      this.candleReconnect = timer;
    }
  }

  private scheduleReconnect() {
    // A reconnect is already planned, work is not allowed, or lifecycle-suspended: do nothing.
    if (this.reconnect || !this.eligible() || this.isLifecycleSuspended()) return;

    // Show the reconnecting status.
    setPublicMarketStatus('reconnecting');

    if (isLinkDownNetwork()) {
      this.waitingForOnline = true;
      return;
    }
    this.waitingForOnline = false;

    // Wait, then clear the timer field and connect again. The wait is 750 ms
    // doubled for every earlier retry (750, 1500, 3000, ...), capped at 30 s,
    // with ±25% random jitter to avoid synchronized reconnect storms.
    const baseDelayMs = Math.min(30000, 750 * 2 ** this.retries++);
    const jitteredDelayMs = Math.round(baseDelayMs * (0.75 + Math.random() * 0.5));
    this.reconnect = setTimeout(() => { this.reconnect = null; void this.connect(); }, jitteredDelayMs);
  }

  // -------------------------------------------------------------------------
  // SECTION 4.10: WHAT SCREENS CALL (SUBSCRIBE AND UNSUBSCRIBE)
  // Each subscribe returns a function. Calling that function unsubscribes.
  // -------------------------------------------------------------------------

  // Listen to live prices of many symbols with one listener.
  subscribeToSymbols(symbols: readonly string[], listener: QuoteListener): () => void {
    // Turn each symbol into the app's standard key, drop empty ones, and
    // remove doubles.
    const keys = [...new Set(symbols.map(normalizeSymbol).filter(Boolean))];

    // For each key: take its listener set (or a new one), add the listener,
    // and store the set.
    for (const key of keys) { const set = this.quoteListeners.get(key) ?? new Set(); set.add(listener); this.quoteListeners.set(key, set); }

    // Update sockets and subscriptions for the new demand.
    this.reconcileDemand();

    // The unsubscribe function: remove the listener from each key, delete a
    // key that has no listeners left, then update the demand again.
    return () => { for (const key of keys) { const set = this.quoteListeners.get(key); set?.delete(listener); if (!set?.size) this.quoteListeners.delete(key); } this.reconcileDemand(); };
  }

  // Listen to live prices of one symbol (a short form of the method above).
  subscribeToSymbol(symbol: string, listener: QuoteListener) { return this.subscribeToSymbols([symbol], listener); }

  // Listen to live candles of one symbol and timeframe.
  subscribeCandle(symbol: string, timeframe: string, listener: OrrnnDemoPublicCandleListener): () => void {
    // Turn the timeframe into one the public server supports. If it is not
    // supported, return an unsubscribe function that does nothing.
    const tf = resolveOrrnnDemoPublicCandleTimeframe(timeframe); if (!tf) return () => { };

    // The key: the standard symbol key and the timeframe, joined by a bar.
    const key = normalizeSymbol(symbol) + '|' + tf;

    // Reuse the demand for this key, or make a new one (not confirmed, not
    // rejected, not checked yet).
    const demand = this.candleListeners.get(key) ?? { symbol, tf, listeners: new Set(), ack: false, rejected: false };

    // Add the listener, store the demand, and update sockets and channels.
    demand.listeners.add(listener); this.candleListeners.set(key, demand); this.reconcileDemand();

    // The unsubscribe function: remove the listener. When it was the last
    // one, tell the server to stop this channel, cancel any running candle
    // request, and delete the demand. Then update the demand again.
    return () => { demand.listeners.delete(listener); if (!demand.listeners.size) { this.sendCandle('unsubscribe', demand); demand.controller?.abort(); this.candleListeners.delete(key); } this.reconcileDemand(); };
  }

  // -------------------------------------------------------------------------
  // SECTION 4.11: CLEAN UP
  // -------------------------------------------------------------------------

  // Ends the service for good: stop all work, stop listening to outside
  // changes, and forget all listeners.
  dispose() { this.waitingForOnline = false; this.needsLoopbackReadyCheckOnWake = false; this.stop(); this.disposers.forEach(dispose => dispose()); this.quoteListeners.clear(); this.candleListeners.clear(); }

  // Closes one socket safely.
  private closeSocket(socket: WebSocket | null) {
    // No socket: nothing to close.
    if (!socket) return;

    // Remove all event handlers first, so no late event of this socket can
    // reach our code.
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;

    // Close it only when it is open (1) or still connecting (0).
    try {
      if (socket.readyState === 1 || socket.readyState === 0) socket.close();
    } catch { }
  }

  // Stops ALL work: sockets, timers, running requests. The listeners are
  // kept, so a later connect can restore the same demand.
  private stop() {
    // Raise the stop counter. Every slow job that started before now will see
    // that it is too old and do nothing.
    this.lifecycle += 1;

    // If the broker is still the current one and the user is still a guest,
    // the prices on screen stay but are marked as not usable for trading,
    // because no live updates will come for now.
    if (this.context && isPublicBrokerContextCurrent(this.context) && this.runtime.isGuest()) {
      for (const wire of this.wireSymbols.values()) this.markUnavailable(wire);
    }

    // Forget the broker of this connection.
    this.context = null;

    // The API layer owns the bounded catalog cache. A suspended, disposed or
    // private-session transport must not retain a second set of public indexes.
    this.catalog = null;

    // Forget the symbol table, the symbol facts and the catalog prices.
    this.wireSymbols.clear();
    this.instrumentMetadata.clear();
    this.snapshotQuotesBySymbol.clear();

    // No connect is running any more.
    this.connecting = false;

    // Cancel a running catalog download and forget its cancel handle.
    this.catalogController?.abort(); this.catalogController = null;

    // Stop the watch timer (if any) and forget it.
    if (this.timer) clearInterval(this.timer); this.timer = null;

    // Cancel a planned reconnect (if any) and forget it.
    if (this.reconnect) clearTimeout(this.reconnect); this.reconnect = null;
    if (this.feedReconnect) clearTimeout(this.feedReconnect); this.feedReconnect = null;
    if (this.candleReconnect) clearTimeout(this.candleReconnect); this.candleReconnect = null;

    // Discard any pending coalesced quote batch and timer so stopped sockets cannot fire late writes.
    if (this.pendingIosStoreFlushTimer !== null) {
      clearTimeout(this.pendingIosStoreFlushTimer);
      this.pendingIosStoreFlushTimer = null;
    }
    if (this.iosScrollPauseUnsubscribe) {
      this.iosScrollPauseUnsubscribe();
      this.iosScrollPauseUnsubscribe = null;
    }
    this.pendingIosStoreQuotes.clear();
    this.sparePendingIosStoreQuotes.clear();

    // Forget all confirmations, sent/rejected tracking, wanted server symbols and channels.
    this.waitingForOnline = false;
    this.acknowledged.clear();
    this.sentFeedSymbols.clear();
    this.rejectedFeedSymbols.clear();
    this.sentCandleChannels.clear();
    this.feedSubscribePending = false;
    this.candleSubscribePending = false;
    this.subscribedAt = 0;
    this.demandedWireSymbols.clear();
    this.demandedWireByNormalized.clear();
    this.orderingRejectionsBySymbol.clear();
    this.lastSourceRevisionBySymbol.clear();
    this.candleChannels.clear();

    // Reset each candle demand: not confirmed, must be checked again, cancel
    // its running request, and clear the request fields.
    for (const demand of this.candleListeners.values()) {
      demand.ack = false; demand.valid = undefined; demand.controller?.abort();
      demand.controller = undefined; demand.polling = false; demand.lastPollAt = undefined;
    }

    // Reset ping and silence-tracking state for the next socket connection.
    this.feedPingUnsupported = false;
    this.receivedLiveFeedTick = false;
    this.consecutiveSilentFeedRestarts = 0;
    this.lastFeedPingSentAt = 0;
    this.lastFeedPingStartedAt = 0;

    // Close both sockets and forget them.
    for (const socket of [this.feed, this.candles]) this.closeSocket(socket);
    this.feed = this.candles = null;
  }
}



