// ============================================================================
// FILE: src/query/websocket.ts
// ============================================================================
//
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
// This module provides the React hooks and runtime coordinators that connect UI
// screens to real-time WebSocket market quotes, bounded REST fallback quote
// snapshots, and live account metrics:
//   1. `pauseLiveSymbolQuoteNotifications(durationMs)`:
//      Temporarily buffers incoming symbol ticks per listener during drawer or
//      bottom-sheet animations so UI transitions remain smooth at 60fps, then
//      flushes the latest buffered tick per listener as soon as the gesture ends.
//   2. Bounded REST Quote Snapshot Fallback (`subscribeLiveSymbolRestQuoteFallback`):
//      When a screen subscribes to a symbol that hasn't emitted a live WebSocket
//      tick yet (for example, on initial screen open or during closed/quiet
//      market hours), performs a bounded retry sequence (`[0, 750, 2000, 4000]` ms)
//      against `GET /quotes?symbols=...` to seed an exact Bid/Ask snapshot without
//      creating an infinite background polling loop. Once a direct WebSocket tick
//      is observed, the REST fallback permanently stops for that subscription.
//   3. `resetLiveSymbolQuoteRuntimeState()`:
//      Clears all module-level pause timers, buffered ticks, and REST fallback
//      entries when the user switches accounts or logs out.
//   4. `useWebSocketConnection()`:
//      Top-level hook that connects the global WebSocket service on app mount.
//   5. `useMarketData(symbols, active)`:
//      Multi-symbol hook backed by `useTradingState` with a shallow Zustand
//      selector so components only re-render when their subscribed symbols tick.
//   6. `useLiveSymbolQuote(symbol, active, commitIntervalMs)`:
//      High-frequency single-symbol hook that subscribes directly to the
//      per-symbol WebSocket emitter + bounded REST fallback, coalesces state
//      updates to visual frames (`scheduleAfterVisualFrame` for <=16ms) or
//      `React.startTransition` timers, and enforces strict session provenance
//      and context-key isolation.
//   7. `useLiveSymbolQuotes(symbols, active, commitIntervalMs)`:
//      Multi-symbol sibling of `useLiveSymbolQuote` that batches incoming ticks
//      across multiple symbols into a single visual-frame React state commit
//      via `SymbolQuoteBatch`, keeping aggregate open-position floating P&L
//      responsive even under heavy Trade screen load.
//   8. `useLiveAccount(accountId)`:
//      Subscribes to the `account.<accountId>` WebSocket channel and returns the
//      live account summary from `useTradingState`.
//
// IN THE UI:
// - Powers real-time Bid/Ask prices, spread badges, flash colors, and floating
//   P&L across Watchlist rows, Quote Details, Chart headers, Order Tickets, and
//   Open Position rows (`TradeScreen`).
// - Ensures smooth sidebar/drawer navigation by pausing React listener commits
//   during gestures (`pauseLiveSymbolQuoteNotifications`) and immediately
//   catching up once the drawer settles.
// - Prevents cross-account or cross-symbol price flashes when switching accounts
//   or symbols by binding every state commit to `ActiveBrokerSessionProvenance`
//   and a synchronous `liveQuoteContextKey`.
//
// WORDS YOU WILL SEE (plain English for new engineers — see JUNIOR_DEVELOPER_GUIDE.md):
// - Tick: one live price update (Bid = sell price, Ask = buy price) from the broker.
// - Coalesce / batch: grouping many rapid ticks into one screen repaint per frame.
// - Bounded REST fallback: making a few normal HTTP quote fetches when a WebSocket
//   has not pushed a tick yet, then stopping automatically once live ticks arrive.
// - Provenance: checking the active session tag so old-account ticks are ignored.
// ============================================================================

/**
 * Core module: websocket.ts
 */

// Import React and core hooks for state, lifecycle, memoized callbacks, and external store sync
import React, { useEffect, useCallback, useSyncExternalStore } from 'react';

// Import Zustand's shallow equality selector helper so multi-symbol selectors only re-render when their slice changes
import { useShallow } from 'zustand/shallow';

// Import the authenticated HTTP client used by bounded REST quote snapshot repair
import { apiClient } from '../api/apiClient';

// Import the global account/event WebSocket service
import { wsService } from '../api/ws/socket';

// Import the dedicated market quotes WebSocket service
import { quotesWsService } from '../api/ws/quotesSocket';
import { interactionLifecycle } from '../utils/interactionLifecycle';
import {
  isTimedFetchBackgroundSuspended,
  isTimedFetchOtaReloadQuiesced,
} from '../utils/apiLatency';

// Import the public demo market WebSocket service used before login when browsing ORRNN Demo
import { orrnnDemoPublicMarketSocket } from '../api/ws/orrnnDemoPublicMarketSocket';

// Import the normalized quote tick event type emitted by WebSocket and REST normalizers
import type { QuoteTickEvent } from '../api/ws/quoteTickNormalizer';

// Import the timestamp normalizer that converts seconds/milliseconds/ISO strings into epoch ms
import { normalizeQuoteTickTimestampToMs } from '../api/ws/quoteTimestamp';

// Import the global Zustand trading state store (holds shared quotes and account state)
import { useTradingState } from '../state/tradingState';

// Import user preferences store (tracks login state and selected broker ID)
import { useUserPreferences } from '../state/userPreferences';

// Import public broker context accessors for unauthenticated public demo market mode
import { getPublicBrokerContext, subscribePublicBrokerContext } from '../state/publicBrokerContext';

// Import active broker session capture and provenance validators to prevent cross-account quote leaks
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  getActiveBrokerSessionProvenance,
  isActiveBrokerSessionOwnerStampCurrent,
  isActiveBrokerSessionProvenanceCurrent,
  type ActiveBrokerSessionProvenance,
} from '../state/activeBrokerSession';

// Import diagnostic redaction helper so sensitive tokens/URLs are scrubbed from dev logs
import { redactDiagnosticValue } from '../utils/securityRedaction';

// Import the domain QuoteItem shape consumed by UI components
import type { QuoteItem } from '../domain/tradingModels';

// Import symbol normalizer (trims and uppercases symbol names)
import { normalizeSymbol } from '../domain/symbols';

// Import helper that detects whether Bid or Ask changed between two snapshots
import { hasQuotePriceChange } from '../utils/quotePriceChange';

// Import spread calculator and display digits resolver
import { calculateQuoteSpreadPoints, resolveQuoteDisplayDigits } from '../utils/quoteSpread';

// Import helper that preserves valid backend volume when a tick omits volume
import { resolveBackendQuoteVolume } from '../utils/quoteVolume';

// Import helper that converts a raw REST `/quotes` item into a normalized QuoteTickEvent
import { buildRestQuoteTickEvent } from './restQuoteTick';

// Import hooks that read the active authenticated broker session and its credential scope key
import {
  useActiveBrokerCredentialScopeKey,
  useActiveBrokerQuerySession,
} from './authenticatedQueryScope';

// Import provenance guard that executes a quote state commit only if the broker session is still current
import { commitQuoteSnapshotIfSessionCurrent } from './quoteCommitProvenance';

// Import the maximum age (ms) before a quote is considered stale
import { MARKET_QUOTE_STALE_AFTER_MS } from '../market/quotePolicy';
import {
  getHealthyDuplicateQuoteLiveness,
  resetHealthyDuplicateQuoteLiveness,
  subscribeHealthyDuplicateQuoteLiveness,
} from '../market/quoteLivenessRuntime';
import {
  applyAccountSpreadMarkup,
  onAccountSpreadMarkupChange,
} from '../market/accountSpreadMarkup';
import {
  getRegisteredSingleLiveQuote,
  registerSecondaryConversionQuotesReader,
} from '../utils/currencyConversion';

// Import predicate that checks whether the app is currently browsing the unauthenticated ORRNN public demo market
import { isOrrnnDemoPublicMarketSelection } from '../api/orrnnDemoPublicMarket';

// Import context-bound symbol guard that blocks mismatched symbol snapshots from leaking across renders
import { resolveContextBoundLiveSymbolQuote } from './liveSymbolQuoteContext';

// Import the per-frame multi-symbol batch accumulator used by `useLiveSymbolQuotes`
import { SymbolQuoteBatch } from './symbolQuoteBatch';

// Import visual-frame scheduler (`requestAnimationFrame` + post-paint scheduling) for smooth 60fps UI updates
import { scheduleAfterVisualFrame } from '../utils/afterVisualFrame';
import { getMarketOrderBurstRemainingMs, isMarketOrderBurstActive } from '../api/orders/marketOrderInFlight';
import { deferUntilAndroidKeyboardGlideSettled, isAndroidKeyboardGlidePaused } from '../ui/components/androidKeyboardGlideState';

type IosScrollPauseModule = {
  isIosScrollPaused: () => boolean;
  subscribeIosScrollPause: (listener: (paused: boolean) => void) => () => void;
};

let cachedIosScrollPauseModule: IosScrollPauseModule | null | undefined;
function getIosScrollPauseModule(): IosScrollPauseModule | null {
  if (cachedIosScrollPauseModule !== undefined) {
    return cachedIosScrollPauseModule;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../utils/iosScrollPauseState') as Partial<IosScrollPauseModule>;
    cachedIosScrollPauseModule =
      typeof mod?.isIosScrollPaused === 'function' && typeof mod?.subscribeIosScrollPause === 'function'
        ? (mod as IosScrollPauseModule)
        : null;
  } catch {
    cachedIosScrollPauseModule = null;
  }
  return cachedIosScrollPauseModule;
}

const LiveSymbolQuoteCommitIntervalContext =
  typeof React?.createContext === 'function'
    ? React.createContext<number | undefined>(undefined)
    : null;

/**
 * Optional provider allowing a scrollable screen (such as TradeScreen on iOS)
 * to apply a minimum quote commit interval to descendant `useLiveSymbolQuote`
 * hooks while keeping Android and non-wrapped callers at their explicit interval.
 */
export function LiveSymbolQuoteCommitIntervalProvider({
  intervalMs,
  children,
}: {
  intervalMs: number | undefined;
  children: React.ReactNode;
}) {
  if (!LiveSymbolQuoteCommitIntervalContext) {
    return children as React.ReactElement;
  }
  return React.createElement(
    LiveSymbolQuoteCommitIntervalContext.Provider,
    { value: intervalMs },
    children,
  );
}

// Maximum age in milliseconds for a quote snapshot to be considered fresh
const LIVE_QUOTE_STALE_MS = MARKET_QUOTE_STALE_AFTER_MS;

// Default minimum interval (~1 frame at 60fps) between React state commits for a live symbol quote
const LIVE_SYMBOL_QUOTE_COMMIT_INTERVAL_MS = 16;

// Suppresses REST fallback snapshot commits if a real WebSocket tick arrived within the last 2,000ms
const LIVE_SYMBOL_REST_DIRECT_TICK_SUPPRESS_MS = 2_000;

// Closed markets can be silent on websocket by design. Retry only a few times
// so a transient 409/503 from the exact quote snapshot cannot permanently hide
// the retained Bid line, while still avoiding a background polling loop.
const LIVE_SYMBOL_REST_RETRY_DELAYS_MS = [0, 750, 2_000, 4_000] as const;

// Shared frozen empty map returned when a multi-symbol quote hook is inactive or has no symbols
const EMPTY_LIVE_QUOTES: Record<string, any> = Object.freeze({});

// Callback signature for per-symbol tick listeners (used by both WS and REST fallback)
type LiveSymbolQuoteListener = (tick: QuoteTickEvent) => void;

// Callback returning the timestamp (ms) of the latest direct WebSocket tick observed by a listener
type LiveSymbolDirectTickAnchor = () => number;

// Tracks how many nested callers have currently paused live symbol quote notifications (e.g. sidebar animation)
let liveSymbolNotificationPauseDepth = 0;

// Buffers only the most recent QuoteTickEvent per listener while notifications are paused
const pendingLiveSymbolTicks = new Map<LiveSymbolQuoteListener, QuoteTickEvent>();

// Tracks active auto-release timeout handles for `pauseLiveSymbolQuoteNotifications`
const liveSymbolPauseTimers = new Set<ReturnType<typeof setTimeout>>();

// Monotonic generation counter incremented on session reset to invalidate in-flight REST fallback requests
let liveQuoteRuntimeGeneration = 0;

// Delivers a quote tick to a listener immediately, or buffers the latest tick if notifications are paused
const deliverLiveSymbolTick = (listener: LiveSymbolQuoteListener, tick: QuoteTickEvent): void => {
  // When a UI transition (like drawer open/close or keyboard glide) has paused notifications,
  // keep only the newest tick per listener and flush once the glide/pause settles.
  if (liveSymbolNotificationPauseDepth > 0 || isAndroidKeyboardGlidePaused()) {
    pendingLiveSymbolTicks.set(listener, tick);
    if (isAndroidKeyboardGlidePaused()) {
      deferUntilAndroidKeyboardGlideSettled(flushPausedLiveSymbolTicks);
    }
    return;
  }

  try {
    // Invoke the listener synchronously when notifications are not paused
    listener(tick);
  } catch (error) {
    // Isolate listener exceptions so one faulty component cannot break other quote subscribers
    console.error('[Quotes] Symbol listener error', error);
  }
};

// Flushes all buffered latest ticks once the notification pause depth returns to zero
const flushPausedLiveSymbolTicks = (): void => {
  // Do nothing if still paused or if no ticks arrived during the pause window
  if (
    liveSymbolNotificationPauseDepth > 0 ||
    isAndroidKeyboardGlidePaused() ||
    pendingLiveSymbolTicks.size === 0
  ) {
    if (isAndroidKeyboardGlidePaused() && pendingLiveSymbolTicks.size > 0) {
      deferUntilAndroidKeyboardGlideSettled(flushPausedLiveSymbolTicks);
    }
    return;
  }

  // Snapshot and clear the map before delivering so re-entrant pauses behave predictably
  const pending = Array.from(pendingLiveSymbolTicks.entries());
  pendingLiveSymbolTicks.clear();

  // Deliver the latest buffered tick to each waiting listener
  pending.forEach(([listener, tick]) => deliverLiveSymbolTick(listener, tick));
};

/**
 * Temporarily buffers the newest direct tick per listener without stopping the
 * socket. Drawer and sheet motion can therefore remain responsive, then every
 * visible quote catches up to the latest value when the interaction settles.
 */
export const pauseLiveSymbolQuoteNotifications = (durationMs = 2_500): (() => void) => {
  // Increment the active pause depth counter
  liveSymbolNotificationPauseDepth += 1;

  // Ensure the returned release callback is idempotent
  let released = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  // Release callback that decrements pause depth and flushes buffered ticks when depth reaches 0
  const release = () => {
    if (released) {
      return;
    }

    released = true;

    // Clear the safety auto-release timer if it is still pending
    if (timeoutId) {
      clearTimeout(timeoutId);
      liveSymbolPauseTimers.delete(timeoutId);
      timeoutId = null;
    }

    // Decrement depth (clamped at 0) and flush buffered ticks if all pauses have ended
    liveSymbolNotificationPauseDepth = Math.max(0, liveSymbolNotificationPauseDepth - 1);
    flushPausedLiveSymbolTicks();
  };

  // Schedule an automatic safety release after `durationMs` so a missed gesture callback never freezes quotes
  timeoutId = setTimeout(release, Math.max(0, durationMs));
  liveSymbolPauseTimers.add(timeoutId);

  return release;
};

// Per-symbol state entry for bounded REST quote snapshot repair
type RestQuoteFallbackEntry = {
  // Normalized symbol name (e.g., "EURUSD")
  symbol: string;

  // Active component listeners waiting for a fallback snapshot for this symbol
  listeners: Set<LiveSymbolQuoteListener>;

  // Functions returning the last direct WebSocket tick timestamp for each listener
  directTickAnchors: Map<LiveSymbolQuoteListener, LiveSymbolDirectTickAnchor>;

  // Number of REST snapshot attempts made in the current bounded cycle
  attemptCount: number;

  // True once the bounded retry cycle has either resolved or exhausted all retry delays
  completed: boolean;

  // True while an HTTP request for this symbol's quote snapshot is currently in flight
  inFlight: boolean;

  // Active timeout handle for the next scheduled retry attempt, or null
  retryTimer: ReturnType<typeof setTimeout> | null;
};

// Result classification for a single REST quote fallback attempt
type RestQuoteFallbackOutcome = 'resolved' | 'retry' | 'stop';

// Module-level registry mapping normalized symbols to their active REST fallback state entry
const restQuoteFallbackEntries = new Map<string, RestQuoteFallbackEntry>();

// Checks whether any listener for this symbol received a direct WebSocket tick within the last 2,000ms
const hasRecentDirectSymbolTick = (entry: RestQuoteFallbackEntry, now = Date.now()): boolean => {
  for (const getDirectTickAt of entry.directTickAnchors.values()) {
    const directTickAt = getDirectTickAt();
    if (
      Number.isFinite(directTickAt) &&
      directTickAt > 0 &&
      now - directTickAt <= LIVE_SYMBOL_REST_DIRECT_TICK_SUPPRESS_MS
    ) {
      return true;
    }
  }

  return false;
};

// Checks whether any listener for this symbol has ever received at least one direct WebSocket tick
const hasObservedDirectSymbolTick = (entry: RestQuoteFallbackEntry): boolean => {
  for (const getDirectTickAt of entry.directTickAnchors.values()) {
    const directTickAt = getDirectTickAt();
    if (Number.isFinite(directTickAt) && directTickAt > 0) {
      return true;
    }
  }

  return false;
};

// Validates that a quote snapshot contains positive finite Bid and Ask prices with Ask >= Bid
const hasExactQuotePair = (quote?: Partial<QuoteItem>): boolean => {
  const bid = Number(quote?.bid);
  const ask = Number(quote?.ask);
  return Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask >= bid;
};

// Extracts the best available reception/tick timestamp in milliseconds to evaluate quote freshness
function getQuoteFreshnessAnchorMs(liveQuote?: Partial<QuoteItem>): number | null {
  return (
    normalizeQuoteTickTimestampToMs(liveQuote?.lastReceivedAt) ??
    normalizeQuoteTickTimestampToMs(liveQuote?.lastTickAt)
  );
}

// Returns true if the quote exists and its freshness timestamp (or healthy
// duplicate-tick liveness clock for quiet actively-streamed symbols) is within `LIVE_QUOTE_STALE_MS`
function isFreshLiveQuote(liveQuote?: Partial<QuoteItem>): boolean {
  const liveQuoteTickAt = getQuoteFreshnessAnchorMs(liveQuote);
  if (!liveQuote || liveQuoteTickAt === null) {
    return false;
  }
  const now = Date.now();
  if (now - liveQuoteTickAt <= LIVE_QUOTE_STALE_MS) {
    return true;
  }
  if (liveQuote.symbol) {
    const liveness = getHealthyDuplicateQuoteLiveness(liveQuote.symbol);
    if (
      liveness &&
      now - liveness.receivedAt <= LIVE_QUOTE_STALE_MS &&
      (liveQuote.bid === undefined || liveQuote.bid === liveness.bid) &&
      (liveQuote.ask === undefined || liveQuote.ask === liveness.ask)
    ) {
      return true;
    }
  }
  return false;
}

// Public helper used by screens/selectors to check whether a quote snapshot has fresh live feed data
export function hasLiveQuoteFeedData(liveQuote?: Partial<QuoteItem>): boolean {
  return isFreshLiveQuote(liveQuote);
}

// Unwraps various backend `/quotes` response envelopes (`[]`, `{ data: [] }`, `{ items: [] }`,
// `{ quotes: [] }`, `{ symbols: [] }`, `{ ticks: [] }`, nested `{ data: { quotes: [] } }`,
// symbol-keyed object maps, or a single quote object).
const asQuoteSnapshotArray = (payload: unknown): unknown[] => {
  if (Array.isArray(payload)) {
    return payload;
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of ['data', 'items', 'quotes', 'symbols', 'ticks', 'results'] as const) {
      const value = record[key];
      if (Array.isArray(value)) {
        return value;
      }

      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const unwrapped = asQuoteSnapshotArray(value);
        if (unwrapped.length > 0 && unwrapped[0] !== value) {
          return unwrapped;
        }

        const nestedRecord = value as Record<string, unknown>;
        if (typeof nestedRecord.symbol !== 'string' && typeof nestedRecord.Symbol !== 'string') {
          const mapEntries = Object.entries(nestedRecord)
            .filter(([, entryVal]) => Boolean(entryVal) && typeof entryVal === 'object' && !Array.isArray(entryVal))
            .map(([entryKey, entryVal]) => ({ symbol: entryKey, ...(entryVal as Record<string, unknown>) }));
          if (mapEntries.length > 0) {
            return mapEntries;
          }
        }
      }
    }

    if (typeof record.symbol !== 'string' && typeof record.Symbol !== 'string' && typeof record.s !== 'string') {
      const mapEntries = Object.entries(record)
        .filter(([, entryVal]) => {
          if (!entryVal || typeof entryVal !== 'object' || Array.isArray(entryVal)) return false;
          const candidate = entryVal as Record<string, unknown>;
          return 'bid' in candidate || 'ask' in candidate || 'Bid' in candidate || 'Ask' in candidate || 'volume' in candidate || 'tick_volume' in candidate || 'tickVolume' in candidate || 'tick_count' in candidate || 'tickCount' in candidate || 'ticks' in candidate || 'real_volume' in candidate || 'realVolume' in candidate;
        })
        .map(([entryKey, entryVal]) => ({ symbol: entryKey, ...(entryVal as Record<string, unknown>) }));
      if (mapEntries.length > 0) {
        return mapEntries;
      }
    }

    return [record];
  }

  return [];
};

// Writes a normalized QuoteTickEvent into the shared `useTradingState` quote store
const publishQuoteTickToSharedStores = (tick: QuoteTickEvent): void => {
  useTradingState.getState().setQuote(tick.rawSymbol || tick.symbol, {
    bid: tick.bid,
    ask: tick.ask,
    ...(tick.rawBid !== undefined ? { rawBid: tick.rawBid } : {}),
    ...(tick.rawAsk !== undefined ? { rawAsk: tick.rawAsk } : {}),
    ...(tick.spreadMarkup !== undefined ? { spreadMarkup: tick.spreadMarkup } : {}),
    lastTickAt: tick.timestamp,
    lastReceivedAt: tick.receivedAt,
    feedTickAt: tick.feedTickAt ?? tick.timestamp,
    ...(tick.last !== undefined ? { close: tick.last } : {}),
    ...(tick.high !== undefined ? { high: tick.high } : {}),
    ...(tick.low !== undefined ? { low: tick.low } : {}),
    ...(tick.open !== undefined ? { open: tick.open } : {}),
    ...(tick.spread !== undefined ? { spread: tick.spread } : {}),
    ...(tick.volume !== undefined ? { volume: tick.volume, volumeSource: 'backend' as const } : {}),
    ...(tick.tickVolume !== undefined ? { tickVolume: tick.tickVolume } : {}),
    ...(tick.realVolume !== undefined ? { realVolume: tick.realVolume } : {}),
    ...(tick.digits !== undefined ? { digits: tick.digits } : {}),
    ...(tick.digits !== undefined ? { digitsSource: 'backend' as const } : {}),
    ...(tick.point !== undefined ? { point: tick.point } : {}),
    ...(tick.tickSize !== undefined ? { tickSize: tick.tickSize } : {}),
    transport: tick.transport,
    stale: tick.stale,
    tradable: tick.tradable,
    degraded: tick.degraded,
    degradationReason: tick.degradationReason,
    marketState: tick.marketState,
    ageMs: tick.ageMs,
    ageSec: tick.ageSec,
    sequence: tick.sequence,
    tickId: tick.tickId,
    source: tick.source,
    authority: tick.authority,
  });

};

// Performs a single bounded REST quote snapshot fetch (`GET /quotes?symbols=...`) for a fallback entry
const fetchRestQuoteSnapshotForEntry = async (
  entry: RestQuoteFallbackEntry,
): Promise<RestQuoteFallbackOutcome> => {
  // Never fire loopback/broker quote REST snapshots while app is backgrounded or reloading OTA (`RTX5-MOBILE-6`).
  if (
    !interactionLifecycle.isForeground() ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced()
  ) {
    return 'stop';
  }

  // Abort immediately if a request is already in flight or all listeners have unsubscribed
  if (entry.inFlight || entry.listeners.size === 0) {
    return 'stop';
  }

  // A real websocket tick is authoritative and permanently settles this
  // subscription's fallback. Do not wake a live/24x7 symbol with later retries.
  if (hasObservedDirectSymbolTick(entry)) {
    return 'resolved';
  }

  // If the shared store already holds a fresh quote with valid Bid/Ask, no network call is needed
  const liveQuote = useTradingState.getState().quotes[entry.symbol];
  if (isFreshLiveQuote(liveQuote) && hasExactQuotePair(liveQuote)) {
    return 'resolved';
  }

  // Mark the entry as in-flight and increment the bounded attempt counter
  entry.inFlight = true;
  entry.attemptCount += 1;

  // Capture the current runtime generation to detect account/session resets while awaiting network I/O
  const requestGeneration = liveQuoteRuntimeGeneration;
  try {
    // Verify that an authenticated broker session exists before issuing the REST call
    const sessionCapture = captureActiveBrokerSession();
    if (!sessionCapture) {
      return 'stop';
    }

    // Capture the session owner stamp so we can verify the same account is still active when the response arrives
    const owner = captureActiveBrokerSessionOwnerStamp();
    if (!owner) {
      return 'stop';
    }

    // Request the exact symbol snapshot from the backend REST endpoint
    const response = await apiClient(`/quotes?symbols=${encodeURIComponent(entry.symbol)}`);
    if (!response.ok) {
      // Transient HTTP errors (e.g., 409/503 during warmup) schedule the next bounded retry
      return 'retry';
    }

    // Parse the JSON payload and normalize the matching symbol snapshot into a QuoteTickEvent
    const payload = await response.json();
    const receivedAt = Date.now();
    const requestedSymbol = normalizeSymbol(entry.symbol);
    let selectedTick: QuoteTickEvent | null = null;
    for (const snapshot of asQuoteSnapshotArray(payload)) {
      const tick = buildRestQuoteTickEvent(entry.symbol, snapshot, receivedAt);
      if (!tick) {
        continue;
      }

      if (!requestedSymbol || normalizeSymbol(tick.symbol) === requestedSymbol) {
        selectedTick = tick;
        break;
      }
    }

    // If the payload did not contain a valid Bid/Ask snapshot for our symbol, retry within bounds
    if (!selectedTick) {
      return 'retry';
    }

    // Discard the response if the runtime generation changed, the session switched, or all listeners unmounted
    if (
      requestGeneration !== liveQuoteRuntimeGeneration ||
      !isActiveBrokerSessionOwnerStampCurrent(owner) ||
      entry.listeners.size === 0
    ) {
      return 'stop';
    }

    // Do not overwrite a real WebSocket tick that arrived while the REST request was in flight,
    // but still backfill display-only backend volume if the live quote lacks it.
    if (hasRecentDirectSymbolTick(entry) || hasObservedDirectSymbolTick(entry)) {
      if (selectedTick.volume !== undefined) {
        const existingQuote = useTradingState.getState().quotes[normalizeSymbol(selectedTick.rawSymbol || selectedTick.symbol)];
        if (existingQuote && (existingQuote.volumeSource !== 'backend' || existingQuote.volume === undefined)) {
          useTradingState.getState().setQuote(selectedTick.rawSymbol || selectedTick.symbol, {
            volume: selectedTick.volume,
            volumeSource: 'backend',
          });
        }
      }

      return 'resolved';
    }

    // Publish the repaired REST quote snapshot to the shared store and notify all symbol listeners
    publishQuoteTickToSharedStores(selectedTick);
    entry.listeners.forEach((listener) => listener(selectedTick));

    return 'resolved';
  } catch (error) {
    // Expected when offline; the caller retries.
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.log(
        '[Quotes REST] Bounded symbol snapshot repair failed',
        redactDiagnosticValue(error),
      );
    }

    return 'retry';
  } finally {
    // Always clear the in-flight flag when the attempt finishes
    entry.inFlight = false;
  }
};

// Schedules the next bounded REST snapshot attempt according to `LIVE_SYMBOL_REST_RETRY_DELAYS_MS`
const scheduleRestQuoteSnapshotFallback = (entry: RestQuoteFallbackEntry): void => {
  // Bail out if completed, already running, timer already scheduled, no listeners left, backgrounded, or WS tick already seen
  if (
    entry.completed ||
    entry.inFlight ||
    entry.retryTimer !== null ||
    entry.listeners.size === 0 ||
    !interactionLifecycle.isForeground() ||
    isTimedFetchBackgroundSuspended() ||
    isTimedFetchOtaReloadQuiesced() ||
    hasObservedDirectSymbolTick(entry)
  ) {
    return;
  }

  // Look up the delay for the current attempt index (`[0, 750, 2_000, 4_000]`)
  const delayMs = LIVE_SYMBOL_REST_RETRY_DELAYS_MS[entry.attemptCount];
  if (delayMs === undefined) {
    // All 4 bounded attempts have been exhausted; mark completed to prevent infinite polling
    entry.completed = true;
    return;
  }

  // Schedule the one-shot timeout for the next REST snapshot attempt
  const requestGeneration = liveQuoteRuntimeGeneration;
  entry.retryTimer = setTimeout(() => {
    entry.retryTimer = null;

    // Verify the entry is still valid and still needs a fallback when the timer fires
    if (
      requestGeneration !== liveQuoteRuntimeGeneration ||
      restQuoteFallbackEntries.get(entry.symbol) !== entry ||
      entry.listeners.size === 0 ||
      hasObservedDirectSymbolTick(entry)
    ) {
      entry.completed = true;
      return;
    }

    // Execute the REST snapshot fetch and either settle or schedule the next bounded retry
    void fetchRestQuoteSnapshotForEntry(entry).then((outcome) => {
      if (outcome !== 'retry') {
        entry.completed = true;
        return;
      }

      scheduleRestQuoteSnapshotFallback(entry);
    });
  }, delayMs);
};

// Registers a symbol listener for bounded REST snapshot repair and returns an unsubscribe cleanup function
const subscribeLiveSymbolRestQuoteFallback = (
  symbol: string,
  listener: LiveSymbolQuoteListener,
  getDirectTickAt?: LiveSymbolDirectTickAnchor,
): (() => void) => {
  const normalizedSymbol = normalizeSymbol(symbol);
  if (!normalizedSymbol) {
    return () => {};
  }

  // Reuse or create the shared REST fallback entry for this normalized symbol
  let entry = restQuoteFallbackEntries.get(normalizedSymbol);
  if (!entry) {
    entry = {
      symbol: normalizedSymbol,
      listeners: new Set(),
      directTickAnchors: new Map(),
      attemptCount: 0,
      completed: false,
      inFlight: false,
      retryTimer: null,
    };

    restQuoteFallbackEntries.set(normalizedSymbol, entry);
  }

  // Attach the component's listener and its direct WebSocket tick timestamp anchor
  entry.listeners.add(listener);
  entry.directTickAnchors.set(listener, getDirectTickAt ?? (() => 0));
  if (entry.completed && !hasObservedDirectSymbolTick(entry)) {
    // A previous bounded cycle may have ended on transient 409/503 responses.
    // A later screen consumer is a new explicit demand signal, so give it one
    // fresh bounded cycle. The fetch path still exits before network I/O when
    // an exact recent snapshot is already present.
    entry.attemptCount = 0;
    entry.completed = false;
  }

  // Kick off the bounded fallback schedule if not already running
  scheduleRestQuoteSnapshotFallback(entry);

  // Return cleanup callback that detaches this listener and cancels the entry when the last listener leaves
  return () => {
    const activeEntry = restQuoteFallbackEntries.get(normalizedSymbol);
    if (!activeEntry) {
      return;
    }

    activeEntry.listeners.delete(listener);
    activeEntry.directTickAnchors.delete(listener);
    if (activeEntry.listeners.size > 0) {
      return;
    }

    if (activeEntry.retryTimer !== null) {
      clearTimeout(activeEntry.retryTimer);
      activeEntry.retryTimer = null;
    }

    restQuoteFallbackEntries.delete(normalizedSymbol);
  };
};

// Session-scoped LRU cache of the freshest merged per-symbol live quote snapshots
// received by `useLiveSymbolQuote` / `useLiveSymbolQuotes` so direct in-place
// trade close actions always observe the latest tick synchronously while bounding
// retained memory to the 256 most recently active symbols.
const MAX_MERGED_LIVE_QUOTES_CACHE = 256;
const latestMergedLiveQuotesBySymbol = new Map<string, Partial<QuoteItem>>();

const setLruMapEntry = <V,>(
  map: Map<string, V>,
  key: string,
  value: V,
  maxEntries: number,
): void => {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
};

/** Clears module-level quote listeners and bounded REST repair state on epoch changes. */
export const resetLiveSymbolQuoteRuntimeState = (): void => {
  // Bump generation counter so any in-flight REST fallback responses are ignored
  liveQuoteRuntimeGeneration += 1;

  // Discard cached per-symbol merged live quote snapshots from the previous session
  latestMergedLiveQuotesBySymbol.clear();
  resetHealthyDuplicateQuoteLiveness();

  // Clear all active notification pause timers and reset pause depth
  liveSymbolPauseTimers.forEach((timer) => clearTimeout(timer));
  liveSymbolPauseTimers.clear();
  liveSymbolNotificationPauseDepth = 0;

  // Discard any buffered ticks from the previous session
  pendingLiveSymbolTicks.clear();

  // Cancel all pending REST retry timers and clear listener sets
  restQuoteFallbackEntries.forEach((entry) => {
    if (entry.retryTimer !== null) {
      clearTimeout(entry.retryTimer);
      entry.retryTimer = null;
    }

    entry.listeners.clear();
    entry.directTickAnchors.clear();
  });

  restQuoteFallbackEntries.clear();
};

// ─── WebSocket Global Connection Hook ───────────────────────────────────────

/**
 * Initializes and manages the global WebSocket connection.
 * Mount this in a top-level provider (e.g., _layout.tsx) so the WS connection
 * persists across screens.
 */
export function useWebSocketConnection() {
  useEffect(() => {
    // Attempt connection on mount
    wsService.connect();

    // Clean up on unmount
    return () => {
      wsService.disconnect();
    };
  }, []);

  // Return current connection status boolean
  return { connected: wsService.getConnectionStatus() };
}

// ─── Component Data Hooks (TanStack Query + Zustand) ────────────────────────

/**
 * Hook to subscribe to live price ticks for a specific array of symbols.
 * 
 * NOTE ON ARCHITECTURE:
 * We use `useEffect` to tell the WebSocketService to subscribe.
 * The WebSocketService independently dispatches ticks directly to `useTradingState`.
 * We return the `useTradingState` selector so the component only re-renders
 * when the specific symbols it cares about update.
 */
export function useMarketData(symbols: string[] = [], active = true) {
  // Read authentication status and selected broker ID from user preferences
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const selectedBrokerId = useUserPreferences((state) => state.brokerId);

  // Subscribe to public broker context changes so unauthenticated demo selection updates reactively
  useSyncExternalStore(
    subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  // Check whether the user is browsing the unauthenticated ORRNN public demo market
  const isPublicDemoMarket = isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  // Subscriptions are active when the caller enables `active` AND we are either logged in or in public demo mode
  const isActive = active && (isLoggedIn || isPublicDemoMarket);
  const symbolsKey = symbols.length === 0 ? '' : symbols.join('\u0000');

  // Deduplicate trimmed raw symbol names for transport subscription requests
  const transportSymbols = React.useMemo(
    () => Array.from(new Set(symbols.map((symbol) => symbol.trim()).filter(Boolean))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [symbolsKey],
  );

  // Deduplicate normalized symbol keys for reading from `useTradingState.getState().quotes`
  const normalizedSymbols = React.useMemo(
    () => Array.from(new Set(symbols.map((symbol) => normalizeSymbol(symbol)).filter(Boolean))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [symbolsKey],
  );

  // Selector that picks ONLY the quotes this component cares about.
  // Zustand + shallow comparison ensures we only re-render when one of
  // OUR symbols changes — not when an unrelated symbol ticks.
  // This is the key optimization: a QuoteDetails page watching EURUSD
  // no longer re-renders when BTCUSD ticks.
  const stableKey = React.useMemo(() => normalizedSymbols.join('\u0000'), [normalizedSymbols]);
  const selector = useCallback(
    (state: any) => {
      if (!isActive || normalizedSymbols.length === 0) return EMPTY_LIVE_QUOTES;
      const result: Record<string, any> = {};
      for (const sym of normalizedSymbols) {
        if (state.quotes[sym]) result[sym] = state.quotes[sym];
      }

      return result;
    },

    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isActive, stableKey],
  );

  // Subscribe to the slice of `useTradingState` using shallow equality comparison
  const liveQuotes = useTradingState(useShallow(selector));

  // Manage WebSocket transport subscriptions for the requested symbols
  useEffect(() => {
    if (!isActive || transportSymbols.length === 0) return;

    // In unauthenticated public demo mode, subscribe via the public demo market socket
    if (isPublicDemoMarket) {
      const unsubscribers = transportSymbols.map((symbol) =>
        orrnnDemoPublicMarketSocket.subscribeToSymbol(symbol, () => {}),
      );

      return () => {
        unsubscribers.forEach((unsubscribe) => unsubscribe());
      };
    }

    // In authenticated mode, connect the quotes WebSocket and subscribe to the symbol list
    quotesWsService.connect();
    quotesWsService.subscribe(transportSymbols);

    return () => {
      quotesWsService.unsubscribe(transportSymbols);
    };
  }, [isActive, isPublicDemoMarket, transportSymbols]);

  // Filter out stale quotes and key the returned dictionary by the caller's requested symbol names.
  // Memoized by source identity (`liveQuotes`, `isActive`, `symbolsKey`) so parent re-renders
  // preserve referential stability downstream and reuse `live` directly when `live.symbol` matches.
  return React.useMemo(() => {
    if (!isActive || symbols.length === 0) return liveQuotes;

    const acc: Record<string, any> = {};
    for (let i = 0; i < symbols.length; i += 1) {
      const sym = symbols[i];
      const normalizedSymbol = normalizeSymbol(sym);
      const live = liveQuotes[sym] || liveQuotes[normalizedSymbol];
      if (!live || !isFreshLiveQuote(live)) {
        continue;
      }

      acc[sym] = live.symbol === normalizedSymbol ? live : { ...live, symbol: normalizedSymbol };
    }

    return acc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, liveQuotes, symbolsKey]);
}

// Normalizes a quote snapshot for `requestedSymbol` and returns `undefined` if missing or stale
function resolveMergedQuoteSnapshot(
  requestedSymbol: string,
  liveQuote?: Partial<QuoteItem>,
): Partial<QuoteItem> | undefined {
  const normalizedSymbol = normalizeSymbol(requestedSymbol);
  if (!normalizedSymbol) {
    return undefined;
  }

  const freshLiveQuote = isFreshLiveQuote(liveQuote) ? liveQuote : undefined;

  if (liveQuote && !freshLiveQuote) {
    return undefined;
  }

  if (!freshLiveQuote) {
    return undefined;
  }

  return {
    ...freshLiveQuote,
    symbol: normalizedSymbol,
  };
}

/**
 * Returns a point-in-time map of all fresh merged live quote snapshots held by
 * `useLiveSymbolQuote` / `useLiveSymbolQuotes` for cross-currency conversion
 * and synchronous P&L lookups across Trade, Chart, and Close Position screens.
 */
export function getAllLatestMergedLiveQuotes(): Record<string, Partial<QuoteItem>> {
  if (latestMergedLiveQuotesBySymbol.size === 0) {
    return EMPTY_LIVE_QUOTES;
  }

  const result: Record<string, Partial<QuoteItem>> = {};
  for (const [normalized, quote] of latestMergedLiveQuotesBySymbol.entries()) {
    if (!quote || !isFreshLiveQuote(quote)) continue;
    result[normalized] = quote;
  }
  return result;
}

registerSecondaryConversionQuotesReader(getAllLatestMergedLiveQuotes);

// Keep quiet actively-streamed symbols fresh in `latestMergedLiveQuotesBySymbol`
// when `/ws/feed` delivers healthy executable duplicate ticks so initial seeding
// and synchronous P&L reads never treat a flat live symbol as stale after 15s.
subscribeHealthyDuplicateQuoteLiveness((event) => {
  if (
    event.stale === true ||
    event.degraded === true ||
    event.tradable === false ||
    event.sourceMismatch === true ||
    !Number.isFinite(event.receivedAt) ||
    event.receivedAt <= 0
  ) {
    return;
  }
  const normalized = normalizeSymbol(event.symbol);
  if (!normalized) return;
  const existing = latestMergedLiveQuotesBySymbol.get(normalized);
  if (!existing) return;
  if (
    (existing.bid !== undefined && existing.bid !== event.bid) ||
    (existing.ask !== undefined && existing.ask !== event.ask)
  ) {
    return;
  }
  if ((existing.lastReceivedAt ?? 0) >= event.receivedAt) {
    return;
  }
  setLruMapEntry(
    latestMergedLiveQuotesBySymbol,
    normalized,
    {
      ...existing,
      lastReceivedAt: event.receivedAt,
      stale: false,
      tradable: event.tradable ?? existing.tradable,
    },
    MAX_MERGED_LIVE_QUOTES_CACHE,
  );
});

// Re-shape cached Trade quotes in `latestMergedLiveQuotesBySymbol` and
// `useTradingState.quotes` whenever broker instrument/catalogue spread shaping
// updates so Trade prices never drift from Quotes/Chart after catalogue sync.
onAccountSpreadMarkupChange(() => {
  if (latestMergedLiveQuotesBySymbol.size > 0) {
    for (const [normalized, existing] of Array.from(latestMergedLiveQuotesBySymbol.entries())) {
      if (!existing || existing.bid === undefined || existing.ask === undefined) continue;
      const shaped = applyAccountSpreadMarkup(normalized, existing);
      if (shaped === existing) continue;
      const bid = typeof shaped.bid === 'number' && Number.isFinite(shaped.bid) ? shaped.bid : existing.bid;
      const ask = typeof shaped.ask === 'number' && Number.isFinite(shaped.ask) ? shaped.ask : existing.ask;
      const digits = resolveQuoteDisplayDigits(normalized, bid, existing.digits, existing.point);
      setLruMapEntry(
        latestMergedLiveQuotesBySymbol,
        normalized,
        {
          ...shaped,
          bid,
          ask,
          spread: calculateQuoteSpreadPoints(bid, ask, digits),
        },
        MAX_MERGED_LIVE_QUOTES_CACHE,
      );
    }
  }

  const tradingState = useTradingState.getState();
  const storeQuotes = tradingState.quotes;
  const quoteKeys = Object.keys(storeQuotes);
  for (let i = 0; i < quoteKeys.length; i += 1) {
    const sym = quoteKeys[i];
    const existing = storeQuotes[sym];
    if (!existing || existing.bid === undefined || existing.ask === undefined) continue;
    const shaped = applyAccountSpreadMarkup(sym, existing);
    if (shaped === existing) continue;
    const bid = typeof shaped.bid === 'number' && Number.isFinite(shaped.bid) ? shaped.bid : existing.bid;
    const ask = typeof shaped.ask === 'number' && Number.isFinite(shaped.ask) ? shaped.ask : existing.ask;
    const digits = resolveQuoteDisplayDigits(sym, bid, existing.digits, existing.point);
    tradingState.setQuote(sym, {
      ...shaped,
      bid,
      ask,
      spread: calculateQuoteSpreadPoints(bid, ask, digits),
    });
  }
});

const readExternalLiveQuoteSeed = (normalizedSymbol: string): Partial<QuoteItem> | undefined =>
  getRegisteredSingleLiveQuote(normalizedSymbol) as Partial<QuoteItem> | undefined;

/**
 * Synchronously reads the freshest cached live quote for one symbol from the
 * session-scoped live quote cache, primary `useLiveQuotes` cache, and shared
 * trading store using the exact same freshness/normalization rules as `useLiveSymbolQuote`.
 */
export function getLatestLiveSymbolQuote(symbol: string): Partial<QuoteItem> | undefined {
  const normalized = normalizeSymbol(symbol);
  if (!normalized) {
    return undefined;
  }

  const cachedDirect = resolveMergedQuoteSnapshot(
    symbol,
    latestMergedLiveQuotesBySymbol.get(normalized),
  );
  const cachedExternal = resolveMergedQuoteSnapshot(
    symbol,
    readExternalLiveQuoteSeed(normalized),
  );
  const storeQuotes = useTradingState.getState().quotes;
  const cachedStore = resolveMergedQuoteSnapshot(
    symbol,
    storeQuotes[symbol] ?? storeQuotes[normalized],
  );

  let best = cachedDirect;
  let bestAnchor = best ? (getQuoteFreshnessAnchorMs(best) ?? 0) : -1;
  for (const candidate of [cachedExternal, cachedStore]) {
    if (!candidate) continue;
    const candidateAnchor = getQuoteFreshnessAnchorMs(candidate) ?? 0;
    if (!best || candidateAnchor > bestAnchor) {
      best = candidate;
      bestAnchor = candidateAnchor;
    }
  }
  return best;
}

/**
 * Synchronously reads the freshest cached live quotes for a batch of symbols
 * (e.g. direct one-tap bulk close actions on the Trade tab).
 */
export function getLatestLiveSymbolQuotes(
  symbols: readonly string[],
): Record<string, Partial<QuoteItem> | undefined> {
  const result: Record<string, Partial<QuoteItem> | undefined> = {};
  for (const symbol of symbols) {
    if (!symbol || Object.prototype.hasOwnProperty.call(result, symbol)) {
      continue;
    }

    result[symbol] = getLatestLiveSymbolQuote(symbol);
  }

  return result;
}

// Fast field-by-field equality check to avoid redundant React state commits when a tick produces no visible change
const areQuoteSnapshotsEqual = (
  left: Partial<QuoteItem> | undefined,
  right: Partial<QuoteItem> | undefined,
): boolean => {
  if (left === right) {
    return true;
  }

  if (!left || !right) {
    return !left && !right;
  }

  return (
    left.symbol === right.symbol &&
    left.bid === right.bid &&
    left.ask === right.ask &&
    left.rawBid === right.rawBid &&
    left.rawAsk === right.rawAsk &&
    left.spreadMarkup === right.spreadMarkup &&
    left.digits === right.digits &&
    left.digitsSource === right.digitsSource &&
    left.point === right.point &&
    left.tickSize === right.tickSize &&
    left.feedTickAt === right.feedTickAt &&
    left.lastTickAt === right.lastTickAt &&
    left.lastReceivedAt === right.lastReceivedAt &&
    left.lastPriceChangedAt === right.lastPriceChangedAt &&
    left.spread === right.spread &&
    left.volume === right.volume &&
    left.volumeSource === right.volumeSource &&
    left.changePct === right.changePct &&
    left.transport === right.transport &&
    left.stale === right.stale &&
    left.tradable === right.tradable &&
    left.degraded === right.degraded &&
    left.degradationReason === right.degradationReason &&
    left.sequence === right.sequence &&
    left.tickId === right.tickId
  );
};

// Upstream per-symbol merged-tick cache keyed weakly on `latestMergedLiveQuotesBySymbol`
// so N mounted listeners watching the same symbol merge each incoming tick ONCE instead
// of running N full `mergeQuoteTickIntoSnapshot` merges per tick.
type UpstreamMergedTickEntry = {
  tick: QuoteTickEvent;
  transport: QuoteTickEvent['transport'];
  snapshot: Partial<QuoteItem> | undefined;
};
const upstreamMergedTickCacheByHub = new WeakMap<
  Map<string, Partial<QuoteItem>>,
  Map<string, UpstreamMergedTickEntry>
>();

const getUpstreamMergedTickCache = (): Map<string, UpstreamMergedTickEntry> => {
  let cache = upstreamMergedTickCacheByHub.get(latestMergedLiveQuotesBySymbol);
  if (!cache) {
    cache = new Map();
    upstreamMergedTickCacheByHub.set(latestMergedLiveQuotesBySymbol, cache);
  } else if (latestMergedLiveQuotesBySymbol.size === 0 && cache.size > 0) {
    cache.clear();
  }
  return cache;
};

// Merges an incoming `QuoteTickEvent` into the previous `QuoteItem` snapshot, computing digits, spread, and price-change timestamps.
// Accepts an optional `transportOverride` to avoid per-listener `{ ...tick, transport: 'websocket' }` clones,
// folds freshness validation into the already-normalized `lastReceivedAt`, and allocates a single merged object.
const mergeQuoteTickIntoSnapshot = (
  requestedSymbol: string,
  currentSnapshot: Partial<QuoteItem> | undefined,
  tick: QuoteTickEvent,
  transportOverride?: QuoteTickEvent['transport'],
): Partial<QuoteItem> | undefined => {
  const normalizedSymbol = normalizeSymbol(requestedSymbol);
  if (!normalizedSymbol) {
    return undefined;
  }

  // Reject ticks whose reception timestamp is already older than `LIVE_QUOTE_STALE_MS`
  const now = Date.now();
  const lastReceivedAt = normalizeQuoteTickTimestampToMs(tick.receivedAt) ?? now;
  if (now - lastReceivedAt > LIVE_QUOTE_STALE_MS) {
    return undefined;
  }

  // Normalize feed timestamp and fall back to reception timestamp
  const feedTickAt = normalizeQuoteTickTimestampToMs(tick.feedTickAt ?? tick.timestamp);
  const lastTickAt = feedTickAt ?? lastReceivedAt;

  // Track when Bid or Ask actually moved so UI flash animations only fire on real price changes
  const priceChanged = hasQuotePriceChange(currentSnapshot, tick);
  const lastPriceChangedAt = priceChanged
    ? lastReceivedAt
    : currentSnapshot?.lastPriceChangedAt;

  // Preserve previous backend volume if the incoming tick omitted volume
  const volume = resolveBackendQuoteVolume({ incoming: tick.volume, previous: currentSnapshot });

  // Resolve precision digits from the tick, previous snapshot, or symbol heuristics
  const backendDigits =
    typeof tick.digits === 'number' && Number.isFinite(tick.digits)
      ? tick.digits
      : undefined;

  const digits = resolveQuoteDisplayDigits(
    normalizedSymbol,
    tick.bid,
    backendDigits ?? currentSnapshot?.digits,
    tick.point ?? currentSnapshot?.point,
  );

  // Build the merged QuoteItem snapshot in a single allocation (freshness of
  // `lastReceivedAt` was already validated above, avoiding redundant timestamp
  // re-normalization and second spread copy in `resolveMergedQuoteSnapshot`).
  const merged: Partial<QuoteItem> = currentSnapshot ? { ...currentSnapshot } : {};
  merged.symbol = normalizedSymbol;
  merged.bid = tick.bid;
  merged.ask = tick.ask;
  if (tick.rawBid !== undefined) {
    merged.rawBid = tick.rawBid;
  } else {
    delete merged.rawBid;
  }
  if (tick.rawAsk !== undefined) {
    merged.rawAsk = tick.rawAsk;
  } else {
    delete merged.rawAsk;
  }
  if (tick.spreadMarkup !== undefined) {
    merged.spreadMarkup = tick.spreadMarkup;
  } else {
    delete merged.spreadMarkup;
  }
  merged.digits = digits;
  if (backendDigits !== undefined) merged.digitsSource = 'backend';
  if (tick.point !== undefined) merged.point = tick.point;
  if (tick.tickSize !== undefined) merged.tickSize = tick.tickSize;
  merged.feedTickAt = feedTickAt ?? undefined;
  merged.lastTickAt = lastTickAt;
  merged.lastReceivedAt = lastReceivedAt;
  merged.lastPriceChangedAt = lastPriceChangedAt;
  merged.volume = volume;
  merged.volumeSource = volume === undefined ? undefined : 'backend';
  merged.transport = transportOverride ?? tick.transport;
  merged.stale = tick.stale;
  merged.tradable = tick.tradable;
  merged.degraded = tick.degraded;
  merged.degradationReason = tick.degradationReason;
  merged.marketState = tick.marketState;
  merged.ageMs = tick.ageMs;
  merged.ageSec = tick.ageSec;
  merged.sequence = tick.sequence;
  merged.tickId = tick.tickId;
  merged.source = tick.source;
  merged.authority = tick.authority;
  merged.spread = calculateQuoteSpreadPoints(tick.bid, tick.ask, digits);

  return merged;
};

// Merges a tick once per normalized symbol across all mounted listeners receiving
// the same tick instance/sequence+transport, fanning out the single merged snapshot.
const mergeQuoteTickForSymbolOnce = (
  normalizedSymbol: string,
  requestedSymbol: string,
  currentSnapshot: Partial<QuoteItem> | undefined,
  tick: QuoteTickEvent,
  transportOverride?: QuoteTickEvent['transport'],
): Partial<QuoteItem> | undefined => {
  const effectiveTransport = transportOverride ?? tick.transport;
  const cache = getUpstreamMergedTickCache();
  const cached = cache.get(normalizedSymbol);

  if (
    cached &&
    cached.transport === effectiveTransport &&
    (
      cached.tick === tick ||
      (
        tick.sequence !== undefined &&
        cached.tick.sequence === tick.sequence &&
        cached.tick.receivedAt === tick.receivedAt &&
        cached.tick.bid === tick.bid &&
        cached.tick.ask === tick.ask &&
        cached.tick.tradable === tick.tradable &&
        cached.tick.stale === tick.stale
      )
    )
  ) {
    return cached.snapshot;
  }

  const hubSnapshot = latestMergedLiveQuotesBySymbol.get(normalizedSymbol);
  const baseSnapshot =
    currentSnapshot &&
    (!hubSnapshot || (currentSnapshot.lastReceivedAt ?? 0) > (hubSnapshot.lastReceivedAt ?? 0))
      ? currentSnapshot
      : (hubSnapshot ?? currentSnapshot);

  const merged = mergeQuoteTickIntoSnapshot(requestedSymbol, baseSnapshot, tick, effectiveTransport);
  setLruMapEntry(
    cache,
    normalizedSymbol,
    { tick, transport: effectiveTransport, snapshot: merged },
    MAX_MERGED_LIVE_QUOTES_CACHE,
  );
  if (merged) {
    setLruMapEntry(
      latestMergedLiveQuotesBySymbol,
      normalizedSymbol,
      merged,
      MAX_MERGED_LIVE_QUOTES_CACHE,
    );
  }

  return merged;
};

// Picks the freshest in-memory seed snapshot across direct merged ticks
// (`latestMergedLiveQuotesBySymbol`), the primary `useLiveQuotes` store
// (Quotes/Chart/OrderTicket), and `useTradingState.quotes` so switching to the
// Trade tab or opening a new position renders live Floating P&L at frame 0
// instead of starting empty and waiting for the next WebSocket/REST tick.
const pickFresherLiveSeedQuote = (
  requestedSymbol: string,
  normalizedSymbol: string,
  storeQuotes: Record<string, Partial<QuoteItem> | undefined>,
): Partial<QuoteItem> | undefined => {
  const cachedDirect = normalizedSymbol
    ? resolveMergedQuoteSnapshot(
        requestedSymbol,
        latestMergedLiveQuotesBySymbol.get(normalizedSymbol),
      )
    : undefined;
  const cachedExternal =
    typeof readExternalLiveQuoteSeed === 'function' && normalizedSymbol
      ? resolveMergedQuoteSnapshot(requestedSymbol, readExternalLiveQuoteSeed(normalizedSymbol))
      : undefined;
  const cachedStore = resolveMergedQuoteSnapshot(
    requestedSymbol,
    storeQuotes[requestedSymbol] ?? (normalizedSymbol ? storeQuotes[normalizedSymbol] : undefined),
  );

  const readSeedAnchor = (snapshot: Partial<QuoteItem> | undefined): number => {
    if (!snapshot) return -1;
    let best = -1;
    for (const field of [snapshot.lastReceivedAt, snapshot.lastTickAt, snapshot.feedTickAt]) {
      if (typeof field === 'number' && Number.isFinite(field) && field > best) {
        best = field;
      }
    }
    return best;
  };

  let best = cachedDirect;
  let bestAnchor = readSeedAnchor(best);
  for (const candidate of [cachedExternal, cachedStore]) {
    if (!candidate) continue;
    const candidateAnchor = readSeedAnchor(candidate);
    if (!best || candidateAnchor > bestAnchor) {
      best = candidate;
      bestAnchor = candidateAnchor;
    }
  }
  return best;
};

// Internal hook that subscribes a single symbol to the unauthenticated ORRNN public demo WebSocket feed
function useOrrnnDemoPublicLiveSymbolQuote(
  symbol: string,
  active: boolean,
  commitIntervalMs: number,
): Partial<QuoteItem> | undefined {
  useSyncExternalStore(
    subscribePublicBrokerContext,
    getPublicBrokerContext,
    getPublicBrokerContext,
  );

  const normalizedSymbol = React.useMemo(() => normalizeSymbol(symbol), [symbol]);
  const safeCommitIntervalMs = Math.max(0, Math.floor(commitIntervalMs));

  // Build a context key binding active state and normalized symbol to prevent stale symbol leaks on prop change
  const quoteContextKey = `${active ? 'active' : 'inactive'}:${normalizedSymbol}`;
  const [quote, setQuote] = React.useState<Partial<QuoteItem> | undefined>();
  const [quoteOwnerContextKey, setQuoteOwnerContextKey] = React.useState(quoteContextKey);
  const quoteRef = React.useRef<Partial<QuoteItem> | undefined>(undefined);
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setQuoteOwnerContextKey(quoteContextKey);
    if (!active || !normalizedSymbol) {
      quoteRef.current = undefined;
      setQuote(undefined);
      return;
    }

    // Seed initial quote state from `useTradingState` if a fresh snapshot is already available
    const seed = resolveMergedQuoteSnapshot(
      symbol,
      useTradingState.getState().quotes[normalizedSymbol],
    );

    quoteRef.current = seed;
    setQuote(seed);

    // Commits the latest ref snapshot into React state if it differs from the current state
    let iosScrollUnsubscribe: (() => void) | null = null;
    const commit = () => {
      commitTimerRef.current = null;
      if (deferUntilAndroidKeyboardGlideSettled(commit)) {
        return;
      }
      const iosScrollPause = getIosScrollPauseModule();
      if (iosScrollPause?.isIosScrollPaused()) {
        if (!iosScrollUnsubscribe) {
          iosScrollUnsubscribe = iosScrollPause.subscribeIosScrollPause((paused) => {
            if (!paused) {
              iosScrollUnsubscribe?.();
              iosScrollUnsubscribe = null;
              commit();
            }
          });
        }
        return;
      }
      const next = quoteRef.current;
      setQuote((current) =>
        areQuoteSnapshotsEqual(current, next) ? current : next,
      );
    };

    // Coalesces rapid ticks according to `safeCommitIntervalMs`
    const scheduleCommit = () => {
      if (safeCommitIntervalMs === 0) {
        commit();
        return;
      }

      if (!commitTimerRef.current) {
        commitTimerRef.current = setTimeout(commit, safeCommitIntervalMs);
      }
    };

    // Subscribe to the public demo market socket for this symbol
    const unsubscribe = orrnnDemoPublicMarketSocket.subscribeToSymbol(
      normalizedSymbol,
      (tick) => {
        if (normalizeSymbol(tick.symbol) !== normalizedSymbol) {
          return;
        }

        quoteRef.current = mergeQuoteTickIntoSnapshot(
          symbol,
          quoteRef.current,
          tick,
          'websocket',
        );

        scheduleCommit();
      },
    );

    return () => {
      unsubscribe();
      if (iosScrollUnsubscribe) {
        iosScrollUnsubscribe();
        iosScrollUnsubscribe = null;
      }
      if (commitTimerRef.current) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }

      quoteRef.current = undefined;
    };
  }, [active, normalizedSymbol, quoteContextKey, safeCommitIntervalMs, symbol]);

  return active && quoteOwnerContextKey === quoteContextKey
    ? resolveContextBoundLiveSymbolQuote(symbol, quote)
    : undefined;
}

export function useLiveSymbolQuote(
  symbol: string,
  active = true,
  commitIntervalMs = LIVE_SYMBOL_QUOTE_COMMIT_INTERVAL_MS,
): Partial<QuoteItem> | undefined {
  // Read login state and selected broker ID to determine whether public demo mode or authenticated mode applies
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const selectedBrokerId = useUserPreferences((state) => state.brokerId);
  const isPublicDemoActive = active && isOrrnnDemoPublicMarketSelection({
    brokerId: selectedBrokerId,
    isLoggedIn,
  });

  // Delegate to the public demo hook when browsing the unauthenticated demo market
  const publicDemoQuote = useOrrnnDemoPublicLiveSymbolQuote(
    symbol,
    isPublicDemoActive,
    commitIntervalMs,
  );

  // Read the active authenticated broker session and its credential scope key
  const activeSession = useActiveBrokerQuerySession();
  const credentialScopeKey = useActiveBrokerCredentialScopeKey();
  const isActive = active && isLoggedIn && Boolean(activeSession);
  const contextCommitIntervalMs =
    LiveSymbolQuoteCommitIntervalContext && typeof React?.useContext === 'function'
      ? React.useContext(LiveSymbolQuoteCommitIntervalContext)
      : undefined;
  const effectiveCommitIntervalMs =
    contextCommitIntervalMs !== undefined
      ? Math.max(commitIntervalMs, contextCommitIntervalMs)
      : commitIntervalMs;
  const safeCommitIntervalMs = Math.max(0, Math.floor(effectiveCommitIntervalMs));
  const normalizedSymbol = React.useMemo(() => normalizeSymbol(symbol), [symbol]);

  // Synchronous context key binding active status, credential scope, and symbol to prevent cross-account/cross-symbol bleed
  const liveQuoteContextKey = `${isActive ? 'active' : 'inactive'}:${credentialScopeKey}:${normalizedSymbol}`;

  // Seed initial state from the freshest cached live quote (direct WS hub, `useLiveQuotes`, or `useTradingState`)
  const seedQuote = React.useMemo(
    () =>
      isActive
        ? pickFresherLiveSeedQuote(
            symbol,
            normalizedSymbol,
            useTradingState.getState().quotes,
          )
        : undefined,
    [credentialScopeKey, isActive, normalizedSymbol, symbol],
  );

  const [liveQuote, setLiveQuote] = React.useState<Partial<QuoteItem> | undefined>(seedQuote);
  const [liveQuoteOwnerContextKey, setLiveQuoteOwnerContextKey] = React.useState(liveQuoteContextKey);
  const liveQuoteRef = React.useRef<Partial<QuoteItem> | undefined>(seedQuote);

  // Tracks the last timestamp a direct WebSocket tick arrived so REST fallback knows when to yield
  const directQuoteTickAtRef = React.useRef(0);
  const quoteCommitCancelRef = React.useRef<(() => void) | null>(null);
  const quoteCommitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommittedAtRef = React.useRef(0);
  const iosScrollUnsubscribeRef = React.useRef<(() => void) | null>(null);
  const scheduledCommitProvenanceRef = React.useRef<ActiveBrokerSessionProvenance | null>(null);
  const pendingCommitFnRef = React.useRef<(() => void) | null>(null);
  const flushAfterGlideRef = React.useRef<(() => void) | null>(null);
  if (flushAfterGlideRef.current === null) {
    flushAfterGlideRef.current = () => {
      if (scheduledCommitProvenanceRef.current !== null) {
        pendingCommitFnRef.current?.();
      }
    };
  }

  // Cancels any pending visual-frame or timer commit
  const cancelScheduledCommit = React.useCallback(() => {
    quoteCommitCancelRef.current?.();
    quoteCommitCancelRef.current = null;
    if (quoteCommitTimerRef.current) {
      clearTimeout(quoteCommitTimerRef.current);
      quoteCommitTimerRef.current = null;
    }
    if (iosScrollUnsubscribeRef.current) {
      iosScrollUnsubscribeRef.current();
      iosScrollUnsubscribeRef.current = null;
    }

    scheduledCommitProvenanceRef.current = null;
    pendingCommitFnRef.current = null;
  }, []);

  // Schedules a provenance-guarded React state commit for the latest merged tick in `liveQuoteRef`
  const scheduleQuoteCommit = React.useCallback((provenance: ActiveBrokerSessionProvenance) => {
    if (
      quoteCommitCancelRef.current !== null ||
      quoteCommitTimerRef.current ||
      iosScrollUnsubscribeRef.current !== null
    ) {
      scheduledCommitProvenanceRef.current = provenance;
      return;
    }

    scheduledCommitProvenanceRef.current = provenance;

    const commit = () => {
      quoteCommitCancelRef.current = null;
      if (quoteCommitTimerRef.current) {
        clearTimeout(quoteCommitTimerRef.current);
        quoteCommitTimerRef.current = null;
      }

      if (typeof isMarketOrderBurstActive === 'function' && isMarketOrderBurstActive()) {
        quoteCommitTimerRef.current = setTimeout(commit, Math.max(40, getMarketOrderBurstRemainingMs() + 16));
        (quoteCommitTimerRef.current as { unref?: () => void }).unref?.();
        return;
      }

      if (flushAfterGlideRef.current && deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current)) {
        return;
      }

      const iosScrollPause = getIosScrollPauseModule();
      if (iosScrollPause?.isIosScrollPaused()) {
        if (!iosScrollUnsubscribeRef.current) {
          iosScrollUnsubscribeRef.current = iosScrollPause.subscribeIosScrollPause((paused) => {
            if (!paused) {
              iosScrollUnsubscribeRef.current?.();
              iosScrollUnsubscribeRef.current = null;
              if (scheduledCommitProvenanceRef.current !== null) {
                commit();
              }
            }
          });
        }
        return;
      }

      const scheduledProvenance = scheduledCommitProvenanceRef.current;
      scheduledCommitProvenanceRef.current = null;
      lastCommittedAtRef.current = Date.now();

      // Verify session provenance both before calling `setLiveQuote` and inside the state updater
      const updateLiveQuote = () => {
        // Re-check glide pause inside the transition callback so a React 19 `startTransition`
        // scheduled moments before a drawer/keyboard glide cannot commit mid-slide.
        if (isAndroidKeyboardGlidePaused()) {
          scheduledCommitProvenanceRef.current = scheduledProvenance;
          if (flushAfterGlideRef.current) {
            deferUntilAndroidKeyboardGlideSettled(flushAfterGlideRef.current);
          }
          return;
        }
        commitQuoteSnapshotIfSessionCurrent(scheduledProvenance, () => {
          const nextSnapshot = liveQuoteRef.current;
          setLiveQuote((current) => {
            let guardedSnapshot = current;
            commitQuoteSnapshotIfSessionCurrent(scheduledProvenance, () => {
              guardedSnapshot = areQuoteSnapshotsEqual(current, nextSnapshot) ? current : nextSnapshot;
            });

            return guardedSnapshot;
          });
        });
      };

      // Urgent commits (<=33ms) run without startTransition deferral; slower intervals use `React.startTransition`
      if (safeCommitIntervalMs <= 33) {
        updateLiveQuote();
      } else {
        React.startTransition(updateLiveQuote);
      }
    };
    pendingCommitFnRef.current = commit;

    if (safeCommitIntervalMs === 0) {
      commit();
      return;
    }

    if (safeCommitIntervalMs <= 16) {
      quoteCommitCancelRef.current = scheduleAfterVisualFrame(commit);
      return;
    }

    const elapsed = Date.now() - lastCommittedAtRef.current;
    if (
      !getIosScrollPauseModule()?.isIosScrollPaused() &&
      !isAndroidKeyboardGlidePaused() &&
      elapsed >= safeCommitIntervalMs
    ) {
      commit();
      return;
    }

    quoteCommitTimerRef.current = setTimeout(
      commit,
      elapsed >= safeCommitIntervalMs ? safeCommitIntervalMs : Math.max(1, safeCommitIntervalMs - elapsed),
    );
  }, [safeCommitIntervalMs]);

  // Synchronize seed state and context ownership key whenever session, credential scope, or symbol changes
  useEffect(() => {
    setLiveQuoteOwnerContextKey(liveQuoteContextKey);
    if (!activeSession) {
      liveQuoteRef.current = undefined;
      setLiveQuote(undefined);
      return;
    }

    const seedProvenance = getActiveBrokerSessionProvenance(activeSession);
    if (!isActiveBrokerSessionProvenanceCurrent(seedProvenance)) {
      return;
    }

    liveQuoteRef.current = seedQuote;
    setLiveQuote((current) => {
      let guardedSnapshot = current;
      commitQuoteSnapshotIfSessionCurrent(seedProvenance, () => {
        guardedSnapshot = areQuoteSnapshotsEqual(current, seedQuote) ? current : seedQuote;
      });

      return guardedSnapshot;
    });
  }, [activeSession, credentialScopeKey, liveQuoteContextKey, seedQuote]);

  // Subscribe to per-symbol WebSocket ticks and bounded REST fallback snapshots
  useEffect(() => {
    if (!isActive || !activeSession || !normalizedSymbol) {
      cancelScheduledCommit();
      liveQuoteRef.current = undefined;
      directQuoteTickAtRef.current = 0;
      lastCommittedAtRef.current = 0;
      setLiveQuote(undefined);

      return;
    }

    const effectProvenance = getActiveBrokerSessionProvenance(activeSession);
    if (!isActiveBrokerSessionProvenanceCurrent(effectProvenance)) {
      return;
    }

    // Merge incoming tick once upstream across listeners on this symbol and schedule a coalesced UI commit
    const applyQuoteTick = (tick: QuoteTickEvent, transportOverride?: QuoteTickEvent['transport']) => {
      if (normalizeSymbol(tick.symbol) !== normalizedSymbol) {
        return;
      }

      commitQuoteSnapshotIfSessionCurrent(effectProvenance, () => {
        const merged = mergeQuoteTickForSymbolOnce(
          normalizedSymbol,
          symbol,
          liveQuoteRef.current,
          tick,
          transportOverride,
        );
        liveQuoteRef.current = merged;
        scheduleQuoteCommit(effectProvenance);
      });
    };

    // Direct WebSocket ticks record their arrival time so bounded REST fallback is suppressed/settled
    const wsListener: LiveSymbolQuoteListener = (tick) => {
      directQuoteTickAtRef.current = Date.now();
      applyQuoteTick(tick, 'websocket');
    };

    const restListener: LiveSymbolQuoteListener = (tick) => applyQuoteTick(tick);

    // Wrap both listeners in `deliverLiveSymbolTick` so sidebar/sheet gesture pauses buffer ticks cleanly
    const guardedWsListener: LiveSymbolQuoteListener = (tick) => deliverLiveSymbolTick(wsListener, tick);
    const guardedRestListener: LiveSymbolQuoteListener = (tick) => deliverLiveSymbolTick(restListener, tick);

    const unsubscribe = quotesWsService.subscribeToSymbol(symbol, guardedWsListener);
    const unsubscribeRestFallback = subscribeLiveSymbolRestQuoteFallback(
      symbol,
      guardedRestListener,
      () => directQuoteTickAtRef.current,
    );

    return () => {
      unsubscribe();
      unsubscribeRestFallback();
      pendingLiveSymbolTicks.delete(wsListener);
      pendingLiveSymbolTicks.delete(restListener);
      directQuoteTickAtRef.current = 0;
      cancelScheduledCommit();
    };
  }, [
    activeSession,
    cancelScheduledCommit,
    credentialScopeKey,
    isActive,
    normalizedSymbol,
    scheduleQuoteCommit,
    symbol,
  ]);

  if (!active) return undefined;
  if (isPublicDemoActive) {
    return resolveContextBoundLiveSymbolQuote(symbol, publicDemoQuote);
  }

  return liveQuoteOwnerContextKey === liveQuoteContextKey
    ? resolveContextBoundLiveSymbolQuote(symbol, liveQuote)
    : undefined;
}

/**
 * Multi-symbol sibling of {@link useLiveSymbolQuote}.
 *
 * Subscribes to several symbols through the SAME synchronous per-symbol tick
 * path the position rows use (`subscribeToSymbol` → `emitSymbolTick`), then
 * commits one coalesced snapshot map per frame. This deliberately bypasses the
 * global `useTradingState` flush pipeline, which can stall under the Trade
 * screen's load and leave the aggregate floating P&L frozen even while the rows
 * tick. The returned map is keyed by normalized symbol.
 */
export function useLiveSymbolQuotes(
  symbols: string[],
  active = true,
  commitIntervalMs = LIVE_SYMBOL_QUOTE_COMMIT_INTERVAL_MS,
): Record<string, Partial<QuoteItem>> {
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const activeSession = useActiveBrokerQuerySession();
  const credentialScopeKey = useActiveBrokerCredentialScopeKey();
  const isActive = active && isLoggedIn && Boolean(activeSession);
  const safeCommitIntervalMs = Math.max(0, Math.floor(commitIntervalMs));
  const symbolsKey = symbols.length === 0 ? '' : symbols.join('\u0000');

  // Key the result map by the ORIGINAL position symbol, because consumers look
  // up quotes via `quotesBySymbol[position.symbol]` (see sumLivePositionPnl).
  const requestedSymbols = React.useMemo(
    () => Array.from(new Set(symbols.map((sym) => sym?.trim?.() || sym).filter(Boolean))),

    // eslint-disable-next-line react-hooks/exhaustive-deps
    [symbolsKey],
  );

  const stableKey = React.useMemo(() => requestedSymbols.join('\u0000'), [requestedSymbols]);

  // Builds the initial quote map from the freshest cached live quotes across all in-memory layers
  const buildSeed = React.useCallback(() => {
    if (!isActive || requestedSymbols.length === 0) {
      return EMPTY_LIVE_QUOTES;
    }

    const storeQuotes = useTradingState.getState().quotes;
    const seed: Record<string, Partial<QuoteItem>> = {};
    for (const sym of requestedSymbols) {
      const normalized = normalizeSymbol(sym);
      const snapshot = pickFresherLiveSeedQuote(sym, normalized, storeQuotes);
      if (snapshot) {
        seed[sym] = snapshot;
      }
    }

    return seed;

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [credentialScopeKey, isActive, stableKey]);

  const liveQuotesRef = React.useRef<Record<string, Partial<QuoteItem>>>(EMPTY_LIVE_QUOTES);

  // Lazily instantiate `SymbolQuoteBatch` to stage dirty symbol updates between frames
  const quoteBatchRef = React.useRef<SymbolQuoteBatch<Partial<QuoteItem>> | null>(null);
  if (quoteBatchRef.current === null) quoteBatchRef.current = new SymbolQuoteBatch();
  const quoteBatch = quoteBatchRef.current;
  const directQuoteTickAtBySymbolRef = React.useRef<Record<string, number>>({});
  const [liveQuotes, setLiveQuotes] = React.useState<Record<string, Partial<QuoteItem>>>(() => {
    const seed = buildSeed();
    liveQuotesRef.current = seed;
    return seed;
  });

  const commitCancelRef = React.useRef<(() => void) | null>(null);
  const commitTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastCommittedAtRef = React.useRef(0);
  const iosScrollUnsubscribeRef = React.useRef<(() => void) | null>(null);
  const scheduledCommitProvenanceRef = React.useRef<ActiveBrokerSessionProvenance | null>(null);
  const pendingMultiCommitFnRef = React.useRef<(() => void) | null>(null);
  const flushMultiAfterGlideRef = React.useRef<(() => void) | null>(null);
  if (flushMultiAfterGlideRef.current === null) {
    flushMultiAfterGlideRef.current = () => {
      if (scheduledCommitProvenanceRef.current !== null) {
        pendingMultiCommitFnRef.current?.();
      }
    };
  }

  // Cancels any pending frame/timer commit and clears staged dirty symbols in `quoteBatch`
  const cancelScheduledCommit = React.useCallback(() => {
    commitCancelRef.current?.();
    commitCancelRef.current = null;
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (iosScrollUnsubscribeRef.current) {
      iosScrollUnsubscribeRef.current();
      iosScrollUnsubscribeRef.current = null;
    }

    scheduledCommitProvenanceRef.current = null;
    pendingMultiCommitFnRef.current = null;
    quoteBatch.clear();
  }, [quoteBatch]);

  // Coalesces all symbol ticks that arrived during the current frame into a single `setLiveQuotes` commit
  const scheduleCommit = React.useCallback((provenance: ActiveBrokerSessionProvenance) => {
    if (
      commitCancelRef.current !== null ||
      commitTimerRef.current ||
      iosScrollUnsubscribeRef.current !== null
    ) {
      scheduledCommitProvenanceRef.current = provenance;
      return;
    }

    scheduledCommitProvenanceRef.current = provenance;
    const commit = () => {
      commitCancelRef.current = null;
      commitTimerRef.current = null;
      if (typeof isMarketOrderBurstActive === 'function' && isMarketOrderBurstActive()) {
        commitTimerRef.current = setTimeout(commit, Math.max(40, getMarketOrderBurstRemainingMs() + 16));
        (commitTimerRef.current as { unref?: () => void }).unref?.();
        return;
      }

      if (flushMultiAfterGlideRef.current && deferUntilAndroidKeyboardGlideSettled(flushMultiAfterGlideRef.current)) {
        return;
      }

      const iosScrollPause = getIosScrollPauseModule();
      if (iosScrollPause?.isIosScrollPaused()) {
        if (!iosScrollUnsubscribeRef.current) {
          iosScrollUnsubscribeRef.current = iosScrollPause.subscribeIosScrollPause((paused) => {
            if (!paused) {
              iosScrollUnsubscribeRef.current?.();
              iosScrollUnsubscribeRef.current = null;
              if (scheduledCommitProvenanceRef.current !== null) {
                commit();
              }
            }
          });
        }
        return;
      }

      const scheduledProvenance = scheduledCommitProvenanceRef.current;
      scheduledCommitProvenanceRef.current = null;
      lastCommittedAtRef.current = Date.now();
      commitQuoteSnapshotIfSessionCurrent(scheduledProvenance, () => {
        const nextSnapshots = quoteBatch.commit(liveQuotesRef.current);
        liveQuotesRef.current = nextSnapshots;
        setLiveQuotes((current) => {
          let guardedSnapshots = current;
          commitQuoteSnapshotIfSessionCurrent(scheduledProvenance, () => {
            guardedSnapshots = nextSnapshots;
          });

          return guardedSnapshots;
        });
      });
    };
    pendingMultiCommitFnRef.current = commit;

    if (safeCommitIntervalMs === 0) {
      commit();
      return;
    }

    if (safeCommitIntervalMs <= 16) {
      commitCancelRef.current = scheduleAfterVisualFrame(commit);
      return;
    }

    const elapsed = Date.now() - lastCommittedAtRef.current;
    if (
      !getIosScrollPauseModule()?.isIosScrollPaused() &&
      !isAndroidKeyboardGlidePaused() &&
      elapsed >= safeCommitIntervalMs
    ) {
      commit();
      return;
    }

    commitTimerRef.current = setTimeout(
      commit,
      elapsed >= safeCommitIntervalMs ? safeCommitIntervalMs : Math.max(1, safeCommitIntervalMs - elapsed),
    );
  }, [quoteBatch, safeCommitIntervalMs]);

  // Subscribe to per-symbol WebSocket and bounded REST fallback streams for every requested symbol
  useEffect(() => {
    if (!isActive || !activeSession || requestedSymbols.length === 0) {
      cancelScheduledCommit();
      liveQuotesRef.current = EMPTY_LIVE_QUOTES;
      directQuoteTickAtBySymbolRef.current = {};
      lastCommittedAtRef.current = 0;
      setLiveQuotes(EMPTY_LIVE_QUOTES);

      return;
    }

    const effectProvenance = getActiveBrokerSessionProvenance(activeSession);
    if (!isActiveBrokerSessionProvenanceCurrent(effectProvenance)) {
      return;
    }

    // Reset staged batch and seed with fresh store snapshots for the current symbol set
    quoteBatch.clear();
    liveQuotesRef.current = buildSeed();
    directQuoteTickAtBySymbolRef.current = {};
    setLiveQuotes((current) => {
      let guardedSnapshots = current;
      commitQuoteSnapshotIfSessionCurrent(effectProvenance, () => {
        guardedSnapshots = liveQuotesRef.current;
      });

      return guardedSnapshots;
    });

    const unsubscribers = requestedSymbols.map((requestedSymbol) => {
      const normalizedSymbol = normalizeSymbol(requestedSymbol);
      const applyQuoteTick = (tick: QuoteTickEvent, transportOverride?: QuoteTickEvent['transport']) => {
        if (normalizeSymbol(tick.symbol) !== normalizedSymbol) {
          return;
        }

        commitQuoteSnapshotIfSessionCurrent(effectProvenance, () => {
          const current = quoteBatch.get(requestedSymbol, liveQuotesRef.current);
          const merged = mergeQuoteTickForSymbolOnce(
            normalizedSymbol,
            requestedSymbol,
            current,
            tick,
            transportOverride,
          );
          if (!merged || areQuoteSnapshotsEqual(current, merged)) {
            return;
          }

          quoteBatch.set(requestedSymbol, merged);
          scheduleCommit(effectProvenance);
        });
      };

      const wsListener: LiveSymbolQuoteListener = (tick) => {
        directQuoteTickAtBySymbolRef.current[requestedSymbol] = Date.now();
        applyQuoteTick(tick, 'websocket');
      };

      const restListener: LiveSymbolQuoteListener = (tick) => applyQuoteTick(tick);
      const guardedWsListener: LiveSymbolQuoteListener = (tick) => deliverLiveSymbolTick(wsListener, tick);
      const guardedRestListener: LiveSymbolQuoteListener = (tick) => deliverLiveSymbolTick(restListener, tick);

      const unsubscribeWs = quotesWsService.subscribeToSymbol(requestedSymbol, guardedWsListener);
      const unsubscribeRest = subscribeLiveSymbolRestQuoteFallback(
        requestedSymbol,
        guardedRestListener,
        () => directQuoteTickAtBySymbolRef.current[requestedSymbol] ?? 0,
      );

      return () => {
        unsubscribeWs();
        unsubscribeRest();
        pendingLiveSymbolTicks.delete(wsListener);
        pendingLiveSymbolTicks.delete(restListener);
        delete directQuoteTickAtBySymbolRef.current[requestedSymbol];
      };
    });

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
      cancelScheduledCommit();
    };
  }, [
    activeSession,
    buildSeed,
    cancelScheduledCommit,
    credentialScopeKey,
    isActive,
    quoteBatch,
    scheduleCommit,
    stableKey,
  ]);

  return liveQuotes;
}

/**
 * Hook to subscribe to live account metrics (equity, balance, etc).
 */
export function useLiveAccount(accountId: string) {
  // Read live account state from the global trading store
  const account = useTradingState(state => state.account);

  useEffect(() => {
    if (!accountId) return;

    // Subscribe to the account-specific WebSocket channel while mounted
    const channel = `account.${accountId}`;
    wsService.subscribe(channel);

    return () => {
      wsService.unsubscribe(channel);
    };
  }, [accountId]);

  return account;
}
