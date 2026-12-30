// =============================================================================
// FILE: useLiveQuotes.ts
//
// What this file does:
// This is the app's in-memory "live price store". It keeps the newest price (a "snapshot") for
// each symbol (EURUSD, XAUUSD, ...) and lets screens read it and redraw when it changes. The
// Quotes list, the chart, the order ticket, pending orders and other screens all read prices from
// here.
//
// Trading words used here: bid = the price you can sell at, ask = the price you can buy at, spread
// = the gap between them, tick = one price update from the server.
//
// Where prices come from:
// 1. Websocket ticks (a live connection that pushes every price change). A logged-in user gets
//    them from the broker's quotes socket. A guest who only browses a public broker's market gets
//    them from the public market socket.
// 2. A one-time REST request to /quotes ("snapshot repair"). It fills in a price when no fresh
//    tick has arrived yet, and fills in the trading volume, which live ticks usually do not carry.
//
// Main pieces, in order:
// - Module-level storage: the snapshot map, the listener map and the update-batching timers.
// - "Scope" helpers: every stored price is tagged with the current broker / account / login token,
//   so prices from one account can never be shown for another account.
// - Notification helpers: many ticks can arrive in one frame, so screens are told about changes on
//   a short timer, and the telling can be paused for a moment (for example while a sheet opens).
// - Tick and REST ingestion: turning incoming data into snapshots.
// - React hooks: start the live feed for symbols, and read one symbol's snapshot or the newest
//   update time for a group of symbols.
// - A reset function used when the user logs out or switches account.
//
// The price-merging rules themselves live in liveQuoteSnapshot.ts.
// =============================================================================

// Imports: React hooks, the API client, the two quote sockets (broker and public guest market),
// symbol name helpers, app state stores, session ("who is logged in") helpers, latency
// diagnostics, and the snapshot helpers from the files next to this one.
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { apiClient } from '../../api/apiClient';
import {
  extractBackendQuoteVolume,
  extractBackendQuoteVolumeFields,
  normalizeQuoteTickPayload,
} from '../../api/ws/quoteTickNormalizer';
import { quotesWsService, type QuoteTickEvent } from '../../api/ws/quotesSocket';
import { orrnnDemoPublicMarketSocket } from '../../api/ws/orrnnDemoPublicMarketSocket';
import {
  isOrrnnDemoPublicMarketSelection,
  ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE,
} from '../../api/orrnnDemoPublicMarket';
import { normalizeQuoteSymbolKey, normalizeSymbol } from '../../domain/symbols';
import { normalizeQuoteVolume } from '../../utils/quoteVolume';
import { useTradingState } from '../../state/tradingState';
import { useUserPreferences } from '../../state/userPreferences';
import {
  captureActiveBrokerSession,
  captureActiveBrokerSessionOwnerStamp,
  isActiveBrokerSessionCurrent,
  isActiveBrokerSessionOwnerStampCurrent,
  subscribeActiveBrokerSession,
} from '../../state/activeBrokerSession';
import { redactDiagnosticValue } from '../../utils/securityRedaction';
import {
  quoteLatencyMonotonicNow,
  recordQuoteCacheCommit,
  resetQuoteLatencyMetrics,
} from '../../market/quoteLatencyMetrics';
import { subscribeQuoteSnapshotReconcile } from '../../market/quoteSnapshotReconcileRuntime';
import type { HealthyDuplicateQuoteLivenessEvent } from '../../market/quoteLivenessRuntime';
import { subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { subscribePublicQuoteInvalidation } from '../../state/publicQuoteAvailability';
import { getMarketOrderBurstRemainingMs, isMarketOrderBurstActive } from '../../api/orders/marketOrderInFlight';
import { deferUntilAndroidKeyboardGlideSettled, isAndroidKeyboardGlidePaused } from '../../ui/components/androidKeyboardGlideState';
import { isIosScrollPaused, subscribeIosScrollPause } from '../../utils/iosScrollPauseState';
import { registerExecutionQuoteReader } from '../../market/executionQuoteSource';
import { registerConversionQuotesReader, type ConversionQuoteLike } from '../../utils/currencyConversion';
import { markQuoteSnapshotUnavailable, QuoteSnapshotContinuity } from './quoteSnapshotContinuity';
import {
  applyLiveQuoteTickToSnapshot,
  buildInitialLiveQuoteSnapshot,
  buildUnavailableQuoteSnapshot,
  getQuoteFreshnessAnchor,
  hasDisplayableLiveQuotePrice,
  isQuoteStatusExecutable,
  LIVE_QUOTE_FUTURE_SKEW_MS,
  LIVE_QUOTE_STALE_MS,
  type LiveQuoteSnapshot,
} from './liveQuoteSnapshot';

// A function to call when a symbol's price changes. It takes no data: the caller reads the new
// snapshot itself.
type SnapshotListener = () => void;

// The price store. Key = "scope|SYMBOL" (see the scope helpers below), value = newest snapshot.
const snapshotsBySymbol = new Map<string, LiveQuoteSnapshot | undefined>();

// Keeps the last price per symbol when only the login token is renewed, so the screen does not go
// blank for a moment. Those kept prices are marked as "not tradable" until a new tick arrives.
const quoteSnapshotContinuity = new QuoteSnapshotContinuity();

// Who wants to hear about each symbol. Key = the same "scope|SYMBOL" key as the price store.
const listenersBySymbol = new Map<string, Set<SnapshotListener>>();

// Symbols whose price changed but whose listeners have not been told yet (waiting for the timer).
const pendingNotifySymbols = new Set<string>();

// A counter that goes up on every accepted update, so each snapshot gets a unique, increasing
// number.
let updateSeq = 0;

// Goes up on every full reset. A REST answer that started before a reset is thrown away.
let quoteRuntimeGeneration = 0;

// Handle for a pending "next animation frame" notification. In this file it is only ever
// cancelled; the timer below is what actually schedules notifications.
let notifyAnimationFrame: number | null = null;

// Handle for the pending short timer that tells listeners about changed prices.
let notifyTimer: ReturnType<typeof setTimeout> | null = null;

// Timestamp of the last batched flush so the first tick after an idle period
// still paints immediately (leading edge) while burst ticks coalesce onto one
// shared ~30Hz timer instead of N per-row timers.
let lastBatchFlushAt = 0;

// How many pauses are active right now. While above zero, listeners are not told about changes.
let snapshotNotificationPauseDepth = 0;

// The safety timers that end each pause automatically. Kept so a reset can cancel them.
const snapshotPauseTimers = new Set<ReturnType<typeof setTimeout>>();

// Listeners waiting for an active notification pause to finish (used by deferred REST repairs).
const pauseResumeListeners = new Set<() => void>();

// Listeners notified whenever `resetLiveQuoteSnapshotRuntimeState()` wipes `listenersBySymbol`
// so mounted hooks re-subscribe even when the namespace string itself did not change (e.g. Guest Mode).
const runtimeResetListeners = new Set<() => void>();

const subscribeQuoteRuntimeGeneration = (listener: () => void): (() => void) => {
  runtimeResetListeners.add(listener);
  return () => {
    runtimeResetListeners.delete(listener);
  };
};

const getQuoteRuntimeGenerationSnapshot = (): number => quoteRuntimeGeneration;
const getServerQuoteRuntimeGenerationSnapshot = (): number => 0;

const useQuoteRuntimeGeneration = (): number =>
  useSyncExternalStore(
    subscribeQuoteRuntimeGeneration,
    getQuoteRuntimeGenerationSnapshot,
    getServerQuoteRuntimeGenerationSnapshot,
  );

// Memory-only, session-scoped backend volumes received before a symbol's first priced tick lands.
// Cleared immediately on scope/session change or runtime reset.
type PendingBackendVolume = {
  volume: number;
  tickVolume?: number;
  realVolume?: number;
};

const pendingBackendVolumeBySymbol = new Map<string, PendingBackendVolume>();

// Coalesce burst watchlist ticks onto one ~30Hz store flush (33 ms) so all
// pending visible rows commit together instead of N per-row timers.
const WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 33;

// On memory-constrained Android devices (<=4 GB / Android Go / 128 MiB Java heap),
// coalesce watchlist UI commits to 10Hz (100 ms), stepping down to 5Hz (200 ms) on
// ultra-low-RAM Android devices (<= 2.8 GiB / budgetScale <= 0.35) so burst ticks
// do not saturate ART GC or `HardwareRenderer.nSyncAndDrawFrame` (`RTX5-MOBILE-39` / `29`).
const CONSERVED_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 100;
const ULTRA_LOW_RAM_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 200;

let cachedQuotesPlatformOs: string | null = null;
let cachedDeviceTierModule: {
  shouldConserveDeviceMemory?: () => boolean;
  getMemoryBudgetScale?: () => number;
} | null | undefined;

const resolveWatchlistQuoteNotifyIntervalMs = (): number => {
  if (cachedQuotesPlatformOs === null) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rn = require('react-native') as { Platform?: { OS?: unknown } } | null;
      cachedQuotesPlatformOs = typeof rn?.Platform?.OS === 'string' ? rn.Platform.OS : '';
    } catch {
      cachedQuotesPlatformOs = '';
    }
  }
  if (cachedQuotesPlatformOs !== 'android') {
    return WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS;
  }
  if (cachedDeviceTierModule === undefined) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedDeviceTierModule = require('../../utils/devicePerformanceTier') as {
        shouldConserveDeviceMemory?: () => boolean;
        getMemoryBudgetScale?: () => number;
      };
    } catch {
      cachedDeviceTierModule = null;
    }
  }
  if (cachedDeviceTierModule?.shouldConserveDeviceMemory?.()) {
    const budgetScale = cachedDeviceTierModule.getMemoryBudgetScale?.();
    if (typeof budgetScale === 'number' && Number.isFinite(budgetScale) && budgetScale <= 0.35) {
      return ULTRA_LOW_RAM_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS;
    }
    return CONSERVED_ANDROID_WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS;
  }
  return WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS;
};

// If no tick has arrived for 2 seconds, the price counts as old and REST may replace it.
const QUOTE_REST_SNAPSHOT_STALE_MS = 2_000;

// Maximum rendered quote age during an active market-order burst before commits
// bypass burst coalescing (half the shared `LIVE_QUOTE_STALE_MS` freshness budget).
const QUOTE_BURST_DEFER_MAX_RENDER_AGE_MS = Math.floor(LIVE_QUOTE_STALE_MS / 2);

// Default length of a pause: 2.5 seconds, after which it ends by itself.
const QUOTE_SNAPSHOT_NOTIFICATION_PAUSE_MS = 2_500;

// Throttle interval for refreshing `lastReceivedAt` on healthy duplicate ticks
// (quiet symbols that keep streaming identical bid/ask). Derived directly from
// `QUOTE_REST_SNAPSHOT_STALE_MS` so actively-streamed quiet symbols stay inside
// the REST-freshness threshold without extra snapshot allocations or magic numbers.
const DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS = QUOTE_REST_SNAPSHOT_STALE_MS;

// Returns the "credential key": a text that names exactly who the prices belong to. It changes
// when the broker, the account or even just the login token changes. An empty text means nobody is
// active, so nothing may be stored.
// Quote snapshots are memory-only and scoped by the immutable active namespace.
// Persisting a symbol-only volume cache could leak broker A display data into
// broker B, so the bounded REST snapshot repair repopulates volume per session.
// Cached namespace string keyed by the frozen active owner stamp reference so
// hot-path tick reads avoid re-allocating `[...].join(':')` hundreds of times/sec.
let cachedOwnerStampForNamespace: ReturnType<typeof captureActiveBrokerSessionOwnerStamp> = null;
let cachedOwnerNamespaceString = '';

const getQuoteCacheNamespace = (): string =>
  (() => {
    // Read the chosen broker and whether the user is logged in.
    const { brokerId, isLoggedIn } = useUserPreferences.getState();

    // A guest browsing a public broker's market (not logged in): use that market's own fixed key.
    if (isOrrnnDemoPublicMarketSelection({ brokerId, isLoggedIn })) {
      return ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE;
    }

    // Logged-in user: read the current session's "owner stamp" (broker, account, token
    // generation).
    const owner = captureActiveBrokerSessionOwnerStamp();

    // Build the key from the session's storage name plus the token generation and token identity,
    // so a renewed token gives a new key.
    if (owner) {
      if (owner === cachedOwnerStampForNamespace) {
        return cachedOwnerNamespaceString;
      }
      cachedOwnerStampForNamespace = owner;
      cachedOwnerNamespaceString = [
        owner.cacheNamespace,
        owner.credentialGeneration,
        owner.credentialIdentity,
      ].join(':');
      return cachedOwnerNamespaceString;
    }

    // No active session (for example during logout): no key.
    return '';
  })();

// Returns two keys together:
// - sessionKey: names the broker + account + login, and stays the same when only the token renews.
// - credentialKey: the stricter key from above, which also changes when the token renews.
// Cached by (sessionKey, credentialKey) so hot-path tick/read paths avoid allocating a fresh object.
let cachedDisplayScope: { sessionKey: string; credentialKey: string } = {
  sessionKey: '',
  credentialKey: '',
};

const getQuoteDisplayScope = () => {
  // Guest public market uses its fixed key; otherwise the active session's storage name (or
  // empty).
  // The active namespace is unique to an activation; rotating its token is the
  // only boundary allowed to retain display prices. Public configuration has
  // its own generation-scoped namespace and never shares authenticated data.
  const sessionKey = isOrrnnDemoPublicMarketSelection(useUserPreferences.getState())
    ? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE
    : captureActiveBrokerSession()?.session.cacheNamespace ?? '';

  // The stricter key that includes the login token.
  const credentialKey = getQuoteCacheNamespace();

  if (
    cachedDisplayScope.sessionKey === sessionKey &&
    cachedDisplayScope.credentialKey === credentialKey
  ) {
    return cachedDisplayScope;
  }

  cachedDisplayScope = { sessionKey, credentialKey };
  return cachedDisplayScope;
};

// The scope the current contents of the price store belong to.
let snapshotCacheScope = { sessionKey: '', credentialKey: '' };

// Makes sure the price store belongs to the current user and token. If the scope has changed, it
// empties the store (keeping a "last known price" copy only when the same account just renewed its
// token) and returns the current credential key. Called before almost every read and write.
const synchronizeQuoteSnapshotScope = (): string => {
  // Work out the current credential key.
  const namespace = getQuoteCacheNamespace();

  // Nothing changed since last time (the normal case): keep everything.
  if (snapshotCacheScope.credentialKey === namespace) return namespace;

  // Something changed. Read the new session key and credential key.
  const nextScope = getQuoteDisplayScope();

  // Same account, only the login token was renewed: copy every current price into the continuity
  // store so rows can keep showing the last price (marked "not tradable") until new ticks come.
  if (snapshotCacheScope.sessionKey === nextScope.sessionKey) {
    // Keep only one last price per symbol across token rotation, including
    // volume-only repairs that arrived after the last websocket tick. The
    // continuity cache marks those prices unavailable for the new credential.
    for (const snapshot of snapshotsBySymbol.values()) {
      if (snapshot) quoteSnapshotContinuity.retain(snapshotCacheScope, snapshot.symbol, snapshot);
    }

  // Different broker, account or logout: forget all old prices completely.
  } else {
    quoteSnapshotContinuity.clear();
  }

  // Remember the new scope.
  snapshotCacheScope = nextScope;

  // Empty the price store, drop all listeners and forget changes that were waiting to be
  // announced. Listeners belong to the old scope; screens subscribe again because their scope key
  // changed.
  snapshotsBySymbol.clear();
  pendingBackendVolumeBySymbol.clear();
  listenersBySymbol.clear();
  pendingNotifySymbols.clear();

  // Cancel any notification that was still scheduled for the old scope.
  if (notifyAnimationFrame !== null) {
    cancelAnimationFrame(notifyAnimationFrame);
    notifyAnimationFrame = null;
  }

  if (notifyTimer) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
  }
  lastBatchFlushAt = 0;

  // Give the caller the new credential key.
  return namespace;
};

// Calls the listener whenever something that affects the credential key may have changed:
// the public broker choice, the active login session, or the logged-in flag / broker in
// preferences. Returns a function that stops listening to all three.
const subscribeQuoteCacheNamespace = (listener: () => void): (() => void) => {
  // The guest public broker was chosen or changed.
  const unsubscribePublic = subscribePublicBrokerContext(listener);

  // The logged-in session started, ended, or renewed its token.
  const unsubscribeSession = subscribeActiveBrokerSession(() => listener());

  // The user logged in or out, or picked another broker. Other preference changes are ignored.
  const unsubscribePreferences = useUserPreferences.subscribe((state, previous) => {
    if (
      state.isLoggedIn !== previous.isLoggedIn ||
      state.brokerId !== previous.brokerId
    ) {
      listener();
    }
  });

  // Clean-up: stop all three subscriptions.
  return () => {
    unsubscribeSession();
    unsubscribePreferences();
    unsubscribePublic();
  };
};

// Runs once when the file is first loaded and stays for the life of the app.
// One runtime subscription releases old credential scopes even while no quote
// row is mounted. Hook subscriptions still own their normal render lifecycle.
subscribeQuoteCacheNamespace(synchronizeQuoteSnapshotScope);

// Flush any live quote notifications that were buffered during an active iOS
// scroll deceleration as soon as the scroll view settles.
subscribeIosScrollPause((paused) => {
  if (!paused) {
    flushPendingNotifications();
  }
});

// Prune unsubscribed symbol snapshots on background/memoryWarning/manual pressure
// while keeping snapshots that still have active listeners warm.
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const memoryPressureMod = require('../../utils/memoryPressure') as {
    registerMemoryPressureListener?: (listener: (reason: 'background' | 'memoryWarning' | 'manual') => void) => () => void;
  };
  if (typeof memoryPressureMod?.registerMemoryPressureListener === 'function') {
    memoryPressureMod.registerMemoryPressureListener((reason) => {
      if (reason === 'background' || reason === 'memoryWarning' || reason === 'manual') {
        for (const key of Array.from(snapshotsBySymbol.keys())) {
          const listeners = listenersBySymbol.get(key);
          if (!listeners || listeners.size === 0) {
            snapshotsBySymbol.delete(key);
          }
        }
        if (reason === 'memoryWarning' || reason === 'manual') {
          pendingBackendVolumeBySymbol.clear();
        }
      }
    });
  }
} catch {
  // Sandboxed tests with custom module maps may omit memoryPressure.
}

// Read the current credential key (and clean the store if it changed). Used by the hook below.
const getQuoteCacheNamespaceSnapshot = (): string =>
  synchronizeQuoteSnapshotScope();

// Version for server-side rendering, which this app does not use. Always "no key".
const getServerQuoteCacheNamespaceSnapshot = (): string => '';

// Hook that gives the current credential key and redraws the component when it changes.
// useSyncExternalStore = a React hook that reads a value kept outside React and redraws the
// component whenever that value changes (it gets a "subscribe" function and a "read" function).
const useActiveQuoteCacheNamespace = (): string =>
  useSyncExternalStore(
    subscribeQuoteCacheNamespace,
    getQuoteCacheNamespaceSnapshot,
    getServerQuoteCacheNamespaceSnapshot,
  );

// Builds the store key "credential key|SYMBOL". Returns empty text when there is no active user or
// no symbol, which callers treat as "do not store".
const scopeQuoteSnapshotKey = (symbolKey: string): string => {
  const namespace = synchronizeQuoteSnapshotScope();
  return namespace && symbolKey ? `${namespace}|${symbolKey}` : '';
};

// The symbol a tick is for. Prefer the broker's exact name (for example "EURUSD.pro") when sent.
const getTickSymbolKey = (tick: QuoteTickEvent): string =>
  normalizeQuoteSymbolKey(tick.rawSymbol ?? tick.symbol);

// All store keys that may hold this symbol: the cleaned key and the canonical name. Duplicates and
// empty values are removed, so this is usually a single key.
const getSnapshotKeys = (symbol: string): string[] => {
  const rawKey = normalizeQuoteSymbolKey(symbol);
  const baseKey = normalizeSymbol(symbol);
  if (!rawKey) return baseKey ? [baseKey] : [];
  if (!baseKey || rawKey === baseKey) return [rawKey];
  return [rawKey, baseKey];
};

// The same as above for a list of symbols, with duplicates removed.
const uniqueQuoteSymbolKeys = (symbols: string[]): string[] =>
  Array.from(new Set(symbols.flatMap(getSnapshotKeys)));

// Tells every listener of one store key that its price changed.
const notifySymbol = (symbol: string): void => {
  const listeners = listenersBySymbol.get(symbol);
  if (!listeners) return;
  listeners.forEach((listener) => listener());
};

// Tells listeners about every symbol that changed since the last time. Runs when the short timer
// fires, or when the last pause ends.
const flushPendingNotifications = (): void => {
  // First cancel any scheduled run, because this run handles everything now.
  if (notifyAnimationFrame !== null) {
    cancelAnimationFrame(notifyAnimationFrame);
    notifyAnimationFrame = null;
  }

  if (notifyTimer) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
  }

  // Nothing changed: nothing to do.
  if (pendingNotifySymbols.size === 0) {
    return;
  }

  // A pause is active: keep the list and wait until the pause ends.
  if (snapshotNotificationPauseDepth > 0 || isAndroidKeyboardGlidePaused() || isIosScrollPaused()) {
    if (isAndroidKeyboardGlidePaused()) {
      deferUntilAndroidKeyboardGlideSettled(flushPendingNotifications);
    }
    return;
  }

  // Take a copy of the list and empty it before telling anyone, so new changes during the calls
  // start a fresh list.
  lastBatchFlushAt = Date.now();
  const symbols = Array.from(pendingNotifySymbols);
  pendingNotifySymbols.clear();
  symbols.forEach(notifySymbol);
};

/**
 * True while some screen has paused live price redraws.
 */
export const areLiveQuoteSnapshotNotificationsPaused = (): boolean =>
  snapshotNotificationPauseDepth > 0;

/**
 * Stops telling screens about price changes for a short time, so a heavy action (opening a sheet,
 * the side menu, switching theme) runs smoothly. Prices are still stored; only the redraws wait.
 * Returns a "release" function that ends the pause early. The pause also ends by itself after the
 * given time, so a forgotten release cannot freeze prices. Several pauses can overlap; redraws
 * come back only when all of them have ended.
 */
export const pauseLiveQuoteSnapshotNotifications = (
  durationMs = QUOTE_SNAPSHOT_NOTIFICATION_PAUSE_MS,
): (() => void) => {
  // Count this pause.
  snapshotNotificationPauseDepth += 1;

  // Remembers whether this pause has already ended, so calling release twice does no harm.
  let released = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  // Ends this pause (by hand or by the safety timer).
  const release = () => {
    // Already ended: do nothing.
    if (released) {
      return;
    }

    released = true;

    // Cancel the safety timer, because the pause is ending now.
    if (timeoutId) {
      clearTimeout(timeoutId);
      snapshotPauseTimers.delete(timeoutId);
      timeoutId = null;
    }

    // Remove this pause from the count (never below zero).
    snapshotNotificationPauseDepth = Math.max(0, snapshotNotificationPauseDepth - 1);

    // That was the last pause: announce all price changes that waited and run any deferred repairs.
    if (snapshotNotificationPauseDepth === 0) {
      flushPendingNotifications();
      const resumeCallbacks = Array.from(pauseResumeListeners);
      pauseResumeListeners.clear();
      resumeCallbacks.forEach((callback) => {
        try {
          callback();
        } catch {
          // One deferred repair listener must never block others.
        }
      });
    }
  };

  // Safety timer that ends the pause by itself.
  timeoutId = setTimeout(release, Math.max(0, durationMs));
  snapshotPauseTimers.add(timeoutId);

  return release;
};

// Tells one symbol's listeners right now, skipping the timer.
const notifySymbolImmediately = (symbol: string): void => {
  pendingNotifySymbols.delete(symbol);
  notifySymbol(symbol);
};

// Guest public market only: when the public feed says a symbol has no usable data any more, keep
// its last price on screen but mark it stale and not tradable, and redraw at once.
subscribePublicQuoteInvalidation(symbol => {
  // Ignore this when the user is logged in (it only applies to the guest public market).
  if (!isOrrnnDemoPublicMarketSelection(useUserPreferences.getState())) return;
  for (const key of getSnapshotKeys(symbol)) {
    const scopedKey = scopeQuoteSnapshotKey(key);

    // Copy of the current price (or the one in app state) with the "unavailable" flags set.
    const retained = markQuoteSnapshotUnavailable(
      snapshotsBySymbol.get(scopedKey) ?? getStateQuote(key),
    );

    // Store it, keep it for continuity too, and tell the screen straight away.
    snapshotsBySymbol.set(scopedKey, retained);
    quoteSnapshotContinuity.retain(getQuoteDisplayScope(), key, retained);
    notifySymbolImmediately(scopedKey);
  }
});

// Plans to tell a symbol's listeners that its price changed: at once, or batched on the short
// timer.
const scheduleSymbolNotification = (symbol: string, immediate = false): void => {
  // A pause is active: just remember the symbol. It is announced when the pause ends.
  if (snapshotNotificationPauseDepth > 0) {
    pendingNotifySymbols.add(symbol);
    return;
  }

  if (isAndroidKeyboardGlidePaused() || isIosScrollPaused()) {
    pendingNotifySymbols.add(symbol);
    if (isAndroidKeyboardGlidePaused()) {
      deferUntilAndroidKeyboardGlideSettled(flushPendingNotifications);
    }
    return;
  }

  // The caller wants the screen updated right now (e.g. single-symbol execution path).
  if (immediate) {
    notifySymbolImmediately(symbol);
    return;
  }

  // Leading-edge first tick after idle: commit immediately with zero extra latency
  // so quiet markets still paint on Frame 0, while subsequent burst ticks coalesce
  // onto one shared timer.
  const nowMs = Date.now();
  const notifyIntervalMs = resolveWatchlistQuoteNotifyIntervalMs();
  if (
    notifyAnimationFrame === null &&
    !notifyTimer &&
    pendingNotifySymbols.size === 0 &&
    (lastBatchFlushAt === 0 || nowMs - lastBatchFlushAt >= notifyIntervalMs)
  ) {
    lastBatchFlushAt = nowMs;
    notifySymbolImmediately(symbol);
    return;
  }

  // Otherwise add it to the waiting list.
  pendingNotifySymbols.add(symbol);

  // A timer is already planned and will include this symbol too.
  if (notifyAnimationFrame !== null || notifyTimer) {
    return;
  }

  // Start one shared trailing timer for all pending symbols.
  const elapsedMs = lastBatchFlushAt > 0 && nowMs >= lastBatchFlushAt ? nowMs - lastBatchFlushAt : 0;
  const delayMs = Math.max(1, notifyIntervalMs - elapsedMs);
  notifyTimer = setTimeout(flushPendingNotifications, delayMs);
};

// Builds a starting snapshot from the quote already saved in the shared trading state (if any).
// Tries the exact key first, then the canonical symbol name.
const getStateQuote = (symbol: string): LiveQuoteSnapshot | undefined => {
  const state = useTradingState.getState();
  const symbolKey = normalizeQuoteSymbolKey(symbol);
  const baseSymbol = normalizeSymbol(symbol);

  return buildInitialLiveQuoteSnapshot(
    symbol,
    state.quotes[symbolKey] ?? state.quotes[baseSymbol],
  );
};

// Returns the stored snapshot for a symbol. The first time a symbol is asked for, it creates the
// entry from the kept "last known price" (after a token renewal) or from the trading state.
const ensureSnapshot = (symbol: string): LiveQuoteSnapshot | undefined => {
  const normalizedSymbol = normalizeQuoteSymbolKey(symbol);
  const scopedKey = scopeQuoteSnapshotKey(normalizedSymbol);

  // No symbol or no active user: nothing to return.
  if (!normalizedSymbol || !scopedKey) return undefined;

  // First time this symbol is used in this scope: fill the entry. It may stay undefined when no
  // price is known; the entry still exists so this lookup is not repeated.
  if (!snapshotsBySymbol.has(scopedKey)) {
    const displayScope = getQuoteDisplayScope();
    const snapshot = quoteSnapshotContinuity.read(displayScope, normalizedSymbol)
      ?? getStateQuote(normalizedSymbol);
    snapshotsBySymbol.set(
      scopedKey,
      snapshot,
    );

    // Also save it as the last known price for a future token renewal.
    quoteSnapshotContinuity.retain(displayScope, normalizedSymbol, snapshot);
  }

  return snapshotsBySymbol.get(scopedKey);
};

// Adds a listener for one symbol under each of its store keys. Returns a function that removes it.
const subscribeSnapshot = (symbol: string, listener: SnapshotListener): (() => void) => {
  const keys = getSnapshotKeys(symbol)
    .map(scopeQuoteSnapshotKey)
    .filter(Boolean);

  // No active user or no symbol: nothing to listen to, so return a clean-up that does nothing.
  if (keys.length === 0) return () => {};

  // Add the listener to each key's set, creating the set the first time.
  for (const key of keys) {
    let listeners = listenersBySymbol.get(key);
    if (!listeners) {
      listeners = new Set();
      listenersBySymbol.set(key, listeners);
    }

    listeners.add(listener);
  }

  // Clean-up: remove the listener, and remove a key's set when it becomes empty.
  return () => {
    for (const key of keys) {
      const current = listenersBySymbol.get(key);
      if (!current) continue;
      current.delete(listener);
      if (current.size === 0) {
        listenersBySymbol.delete(key);
      }
    }
  };
};

const isLiveExecutableWebsocketSnapshot = (
  snapshot: LiveQuoteSnapshot | undefined,
  now = Date.now(),
): boolean => {
  if (
    !snapshot ||
    snapshot.transport !== 'websocket' ||
    !isQuoteStatusExecutable(snapshot)
  ) {
    return false;
  }

  const anchor = getQuoteFreshnessAnchor(snapshot);
  return anchor !== undefined && now - anchor >= -LIVE_QUOTE_FUTURE_SKEW_MS && now - anchor <= LIVE_QUOTE_STALE_MS;
};

// Finds the best snapshot for a symbol across its store keys: prefers a fresh executable live
// websocket snapshot over a REST/unavailable snapshot, then prefers the newest updateSeq/anchor,
// keeping the exact symbol key on ties.
const resolveSnapshot = (symbol: string): LiveQuoteSnapshot | undefined => {
  const keys = getSnapshotKeys(symbol);
  const snapshots = keys
    .map((key) => ensureSnapshot(key))
    .filter((snapshot): snapshot is LiveQuoteSnapshot => snapshot !== undefined);

  if (snapshots.length <= 1) {
    return snapshots[0];
  }

  const now = Date.now();
  let best = snapshots[0];
  let bestLive = isLiveExecutableWebsocketSnapshot(best, now);
  let bestAnchor = getQuoteFreshnessAnchor(best);
  let bestSeq = best.updateSeq ?? -1;

  for (let i = 1; i < snapshots.length; i += 1) {
    const candidate = snapshots[i];
    const candidateLive = isLiveExecutableWebsocketSnapshot(candidate, now);
    const candidateAnchor = getQuoteFreshnessAnchor(candidate);
    const candidateSeq = candidate.updateSeq ?? -1;

    if (candidateLive !== bestLive) {
      if (candidateLive) {
        best = candidate;
        bestLive = candidateLive;
        bestAnchor = candidateAnchor;
        bestSeq = candidateSeq;
      }
      continue;
    }

    if (bestAnchor === undefined && candidateAnchor !== undefined) {
      best = candidate;
      bestAnchor = candidateAnchor;
      bestSeq = candidateSeq;
      continue;
    }

    if (candidateSeq > bestSeq || (candidateSeq === bestSeq && (candidateAnchor ?? -1) > (bestAnchor ?? -1))) {
      best = candidate;
      bestAnchor = candidateAnchor;
      bestSeq = candidateSeq;
    }
  }

  return best;
};

// Reads the newest stored price right now, without waiting for any batched redraw. Used to check
// the price at the moment an order is sent.
/**
 * Imperative latest-value read for execution-time integrity checks.
 *
 * A screen may coalesce render notifications to keep touch work responsive,
 * while this accessor still returns the newest in-memory websocket snapshot.
 */
export const getCurrentLiveQuoteSnapshot = (
  symbol: string,
): LiveQuoteSnapshot | undefined => resolveSnapshot(normalizeQuoteSymbolKey(symbol));

/**
 * Returns a point-in-time map of all live quote snapshots in the active broker
 * scope merged with `useTradingState.quotes` (live snapshots take precedence).
 * Used for cross-currency conversion (e.g. NZDUSD for EURNZD SL/TP previews)
 * and close-position multi-key quote lookup.
 */
export const getAllCurrentLiveQuoteSnapshots = (): Record<string, ConversionQuoteLike | undefined> => {
  const namespace = synchronizeQuoteSnapshotScope();
  const result: Record<string, ConversionQuoteLike | undefined> = {};

  // Seed with persisted/Zustand quotes for the active scope first.
  const storeQuotes = useTradingState.getState().quotes;
  for (const [sym, quote] of Object.entries(storeQuotes)) {
    if (quote) {
      result[sym] = quote;
    }
  }

  // Overlay fresher in-memory live websocket/REST snapshots for the active scope.
  if (namespace) {
    const prefix = `${namespace}|`;
    for (const [key, snapshot] of snapshotsBySymbol.entries()) {
      if (!snapshot || !key.startsWith(prefix)) continue;
      const symbolKey = snapshot.symbol || key.slice(prefix.length);
      result[symbolKey] = snapshot;
    }
  }

  return result;
};

registerConversionQuotesReader(getAllCurrentLiveQuoteSnapshots, getCurrentLiveQuoteSnapshot);

// Lets the order-sending code (which lives outside the UI) read prices from this store. It only
// answers for the session it asks about; for any other session it returns nothing.
registerExecutionQuoteReader((namespace, symbol) => (
  getQuoteDisplayScope().sessionKey === namespace
    ? getCurrentLiveQuoteSnapshot(symbol)
    : undefined
));

/**
 * Calls one listener when any of the given symbols changes price. Returns a function that stops
 * it.
 */
export const subscribeLiveQuoteSnapshots = (
  symbols: string[],
  listener: SnapshotListener,
): (() => void) => {
  const normalizedSymbols = uniqueQuoteSymbolKeys(symbols);

  // No symbols given: nothing to do.
  if (normalizedSymbols.length === 0) {
    return () => {};
  }

  // Subscribe to each symbol, and on clean-up remove every subscription.
  const unsubscribers = normalizedSymbols.map((symbol) =>
    subscribeSnapshot(symbol, listener),
  );

  return () => {
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
};

/**
 * Returns the time (milliseconds) of the newest price update among the given symbols, or 0 when
 * none of them has a price. Screens use it to show "last updated" and to detect a frozen feed.
 */
export const getLiveQuoteFreshnessAnchorForSymbols = (symbols: string[]): number => {
  const normalizedSymbols = uniqueQuoteSymbolKeys(symbols);

  return normalizedSymbols.reduce((latest, symbol) => {
    // Look at each symbol's snapshot in turn.
    const snapshot = resolveSnapshot(symbol);

    // No bid/ask price yet for this symbol: skip it.
    if (!hasDisplayableLiveQuotePrice(snapshot)) {
      return latest;
    }

    // Keep the latest update time seen so far.
    const freshnessAnchor = getQuoteFreshnessAnchor(snapshot);

    return freshnessAnchor === undefined ? latest : Math.max(latest, freshnessAnchor);
  }, 0);
};

const isNonExecutableFeedSnapshotTick = (tick: QuoteTickEvent): boolean =>
  tick.fromFeedSnapshot === true && !isQuoteStatusExecutable(tick);

/**
 * Puts one incoming price update into the store and plans the screen update. By default listeners
 * are told at once; REST snapshots pass false to use the batching timer.
 */
export const ingestLiveQuoteTick = (tick: QuoteTickEvent, notifyImmediately = true): void => {
  const symbol = getTickSymbolKey(tick);
  const scopedKey = scopeQuoteSnapshotKey(symbol);

  // No symbol in the tick, or no active user: ignore it.
  if (!symbol || !scopedKey) return;

  // The current snapshot to merge the tick into.
  const previous = ensureSnapshot(symbol);

  // Never let a subscribe-handshake `{"type":"snapshot"}` carrying non-executable flags
  // (e.g. `tradable: false, market_state: "source_mismatch"` on live hubs after tab switch)
  // downgrade an already-fresh live executable websocket quote.
  if (isNonExecutableFeedSnapshotTick(tick) && isLiveExecutableWebsocketSnapshot(previous)) {
    return;
  }

  // If a backend volume arrived earlier for this exact session scope before the first tick,
  // apply it now when the incoming tick itself omits volume.
  let effectiveTick = tick;
  if (effectiveTick.volume === undefined && pendingBackendVolumeBySymbol.size > 0) {
    const pendingVol = getSnapshotKeys(symbol)
      .map((key) => scopeQuoteSnapshotKey(key))
      .map((key) => (key ? pendingBackendVolumeBySymbol.get(key) : undefined))
      .find((value) => value !== undefined);

    if (pendingVol !== undefined) {
      effectiveTick = {
        ...tick,
        volume: pendingVol.volume,
        ...(pendingVol.tickVolume === undefined ? {} : { tickVolume: pendingVol.tickVolume }),
        ...(pendingVol.realVolume === undefined ? {} : { realVolume: pendingVol.realVolume }),
      };
      for (const key of getSnapshotKeys(symbol)) {
        const candidateScoped = scopeQuoteSnapshotKey(key);
        if (candidateScoped) pendingBackendVolumeBySymbol.delete(candidateScoped);
      }
    }
  }

  // Give this update the next sequence number.
  const nextUpdateSeq = ++updateSeq;

  // Merge the tick into the snapshot. A bad tick (wrong symbol, missing price, ask below bid)
  // leaves the previous snapshot as it was.
  const next = applyLiveQuoteTickToSnapshot(symbol, previous, effectiveTick, nextUpdateSeq);

  // Save the result and also keep it as the last known price.
  snapshotsBySymbol.set(scopedKey, next);
  quoteSnapshotContinuity.retain(getQuoteDisplayScope(), symbol, next);

  // A live websocket tick that was really accepted (the snapshot carries the new sequence number):
  // record timing data for the latency diagnostics.
  if (tick.transport === 'websocket' && next?.updateSeq === nextUpdateSeq) {
    recordQuoteCacheCommit({
      sessionKey: getQuoteCacheNamespace(),
      updateSeq: nextUpdateSeq,
      sourceTimestampMs: tick.feedTickAt,
      receivedTimestampMs: tick.receivedAt,
      receiptMonotonicTimestampMs: tick.receiptMonotonicAt,
      cacheTimestampMs: Date.now(),
      cacheMonotonicTimestampMs: quoteLatencyMonotonicNow(),
    });
  }

  // Tell the screens about the change (now or on the short timer).
  scheduleSymbolNotification(scopedKey, notifyImmediately);
};

/**
 * Refreshes ONLY `lastReceivedAt` for an already-live, executable WebSocket
 * snapshot when the backend continues streaming healthy identical quotes
 * (deduplicated by `evaluateQuoteStreamTick`).
 *
 * Truthfulness invariant:
 * - Never creates a snapshot or modifies `bid`/`ask`/`prevBid`/`prevAsk`.
 * - Never refreshes when the backend event or retained snapshot is `stale`,
 *   `degraded`, `sourceMismatch`, non-executable, or a REST snapshot.
 * - Never refreshes if prices differ from the retained snapshot.
 * - Throttled to `DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS` (derived from `QUOTE_REST_SNAPSHOT_STALE_MS`).
 */
export const refreshLiveQuoteSnapshotLiveness = (
  event: HealthyDuplicateQuoteLivenessEvent,
): boolean => {
  if (
    !Number.isFinite(event.bid) ||
    event.bid <= 0 ||
    !Number.isFinite(event.ask) ||
    event.ask < event.bid ||
    !Number.isFinite(event.receivedAt) ||
    event.receivedAt <= 0 ||
    event.stale === true ||
    event.degraded === true ||
    event.tradable === false ||
    event.sourceMismatch === true ||
    !isQuoteStatusExecutable(event)
  ) {
    return false;
  }

  const candidateSymbols = uniqueQuoteSymbolKeys(
    [event.rawSymbol ?? '', event.symbol].filter(Boolean),
  );
  if (candidateSymbols.length === 0) {
    return false;
  }

  let refreshed = false;
  const displayScope = getQuoteDisplayScope();
  for (const key of candidateSymbols) {
    const scopedKey = scopeQuoteSnapshotKey(key);
    if (!scopedKey) continue;
    const existing = snapshotsBySymbol.get(scopedKey);
    if (!existing) {
      continue;
    }
    const matchesEventPrice =
      (existing.bid === event.bid && existing.ask === event.ask) ||
      (existing.rawBid === event.bid && existing.rawAsk === event.ask);
    if (
      existing.transport !== 'websocket' ||
      existing.stale === true ||
      existing.degraded === true ||
      existing.sourceMismatch === true ||
      !isQuoteStatusExecutable(existing) ||
      !matchesEventPrice
    ) {
      continue;
    }

    const previousReceivedAt = existing.lastReceivedAt ?? 0;
    if (
      event.receivedAt <= previousReceivedAt ||
      event.receivedAt - previousReceivedAt < DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS
    ) {
      continue;
    }

    const nextSnapshot: LiveQuoteSnapshot = {
      ...existing,
      lastReceivedAt: event.receivedAt,
      updateSeq: ++updateSeq,
    };
    snapshotsBySymbol.set(scopedKey, nextSnapshot);
    quoteSnapshotContinuity.retain(displayScope, key, nextSnapshot);
    scheduleSymbolNotification(scopedKey, false);
    refreshed = true;
  }

  const stateSymbolKey = normalizeSymbol(event.rawSymbol || event.symbol);
  if (stateSymbolKey) {
    const existingStateQuote = useTradingState.getState().quotes[stateSymbolKey];
    const prevStateReceivedAt = existingStateQuote?.lastReceivedAt ?? 0;
    const matchesStatePrice =
      Boolean(existingStateQuote) &&
      (
        (existingStateQuote.bid === event.bid && existingStateQuote.ask === event.ask) ||
        (existingStateQuote.rawBid === event.bid && existingStateQuote.rawAsk === event.ask)
      );
    if (
      existingStateQuote &&
      existingStateQuote.transport === 'websocket' &&
      existingStateQuote.stale !== true &&
      existingStateQuote.degraded !== true &&
      existingStateQuote.tradable !== false &&
      existingStateQuote.sourceMismatch !== true &&
      matchesStatePrice &&
      event.receivedAt > prevStateReceivedAt &&
      event.receivedAt - prevStateReceivedAt >= DUPLICATE_LIVENESS_REFRESH_THROTTLE_MS
    ) {
      useTradingState.getState().setQuote(event.rawSymbol || event.symbol, {
        bid: existingStateQuote.bid,
        ask: existingStateQuote.ask,
        lastReceivedAt: event.receivedAt,
        transport: 'websocket',
      });
      refreshed = true;
    }
  }

  return refreshed;
};

// Subscribe to healthy duplicate-tick liveness events emitted by QuotesWebSocketService
// using a guarded require so VM-sandboxed unit tests with explicit dependency maps keep working.
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const quoteLivenessMod = require('../../market/quoteLivenessRuntime') as {
    subscribeHealthyDuplicateQuoteLiveness?: (
      listener: (event: HealthyDuplicateQuoteLivenessEvent) => void,
    ) => () => void;
  };
  if (typeof quoteLivenessMod?.subscribeHealthyDuplicateQuoteLiveness === 'function') {
    quoteLivenessMod.subscribeHealthyDuplicateQuoteLiveness(refreshLiveQuoteSnapshotLiveness);
  }
} catch {
  // Sandboxed tests with custom module maps may omit quoteLivenessRuntime.
}

// Guarded loader for account-group spread shaping and spread-point calculation
// so VM-sandboxed unit tests with explicit dependency maps stay compatible.
type AccountSpreadMarkupRuntime = {
  applyAccountSpreadMarkup: <T extends { bid?: unknown; ask?: unknown; rawBid?: number; rawAsk?: number; spreadMarkup?: number }>(
    symbol: unknown,
    quote: T,
  ) => T & { rawBid?: number; rawAsk?: number; spreadMarkup?: number };
  getAccountSpreadMarkup: (symbol: unknown) => { digits: number } | undefined;
  onAccountSpreadMarkupChange: (listener: () => void) => () => void;
};

type QuoteSpreadHelperRuntime = {
  calculateQuoteSpreadPoints: (bid?: number, ask?: number, digits?: number) => number | undefined;
  resolveQuoteDisplayDigits: (symbol: string, price?: number, explicitDigits?: number, point?: number) => number | undefined;
};

let accountSpreadMarkupRuntime: AccountSpreadMarkupRuntime | null = null;
let quoteSpreadHelperRuntime: QuoteSpreadHelperRuntime | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const spreadMod = require('../../market/accountSpreadMarkup') as Partial<AccountSpreadMarkupRuntime>;
  if (
    typeof spreadMod?.applyAccountSpreadMarkup === 'function' &&
    typeof spreadMod?.getAccountSpreadMarkup === 'function' &&
    typeof spreadMod?.onAccountSpreadMarkupChange === 'function'
  ) {
    accountSpreadMarkupRuntime = spreadMod as AccountSpreadMarkupRuntime;
  }
} catch {
  // Sandboxed tests with custom module maps may omit accountSpreadMarkup.
}

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const quoteSpreadMod = require('../../utils/quoteSpread') as Partial<QuoteSpreadHelperRuntime>;
  if (
    typeof quoteSpreadMod?.calculateQuoteSpreadPoints === 'function' &&
    typeof quoteSpreadMod?.resolveQuoteDisplayDigits === 'function'
  ) {
    quoteSpreadHelperRuntime = quoteSpreadMod as QuoteSpreadHelperRuntime;
  }
} catch {
  // Sandboxed tests with custom module maps may omit quoteSpread.
}

// Re-shape all retained authenticated quotes immediately when `/instruments`
// finishes loading or a real-time `catalogue` WS push changes group spread terms.
const reapplyAccountSpreadMarkupToRetainedQuotes = (): void => {
  if (!accountSpreadMarkupRuntime) return;
  if (isOrrnnDemoPublicMarketSelection(useUserPreferences.getState())) return;

  const namespace = synchronizeQuoteSnapshotScope();
  const displayScope = getQuoteDisplayScope();
  if (namespace) {
    const scopePrefix = `${namespace}|`;
    for (const [scopedKey, snapshot] of snapshotsBySymbol.entries()) {
      if (!snapshot || !scopedKey.startsWith(scopePrefix)) continue;
      const reshaped = accountSpreadMarkupRuntime.applyAccountSpreadMarkup(snapshot.symbol, snapshot);
      if (reshaped === snapshot) continue;

      const entryDigits = accountSpreadMarkupRuntime.getAccountSpreadMarkup(snapshot.symbol)?.digits;
      const digits = quoteSpreadHelperRuntime?.resolveQuoteDisplayDigits(
        snapshot.symbol,
        reshaped.bid,
        snapshot.digits ?? entryDigits,
        snapshot.point,
      ) ?? snapshot.digits ?? entryDigits;
      const spread = quoteSpreadHelperRuntime?.calculateQuoteSpreadPoints(
        reshaped.bid,
        reshaped.ask,
        digits,
      ) ?? snapshot.spread;

      const updated: LiveQuoteSnapshot = {
        ...reshaped,
        ...(spread !== undefined ? { spread } : {}),
        updateSeq: ++updateSeq,
      };
      snapshotsBySymbol.set(scopedKey, updated);
      quoteSnapshotContinuity.retain(displayScope, snapshot.symbol, updated);
      scheduleSymbolNotification(scopedKey, true);
    }
  }

  useTradingState.setState((tradingState) => {
    let nextQuotes: typeof tradingState.quotes | null = null;
    for (const [sym, existing] of Object.entries(tradingState.quotes)) {
      if (!existing) continue;
      const reshaped = accountSpreadMarkupRuntime.applyAccountSpreadMarkup(sym, existing);
      if (reshaped === existing) continue;
      const entryDigits = accountSpreadMarkupRuntime.getAccountSpreadMarkup(sym)?.digits;
      const digits = quoteSpreadHelperRuntime?.resolveQuoteDisplayDigits(
        sym,
        reshaped.bid,
        existing.digits ?? entryDigits,
        existing.point,
      ) ?? existing.digits ?? entryDigits;
      const spread = quoteSpreadHelperRuntime?.calculateQuoteSpreadPoints(
        reshaped.bid,
        reshaped.ask,
        digits,
      ) ?? existing.spread;
      if (!nextQuotes) {
        nextQuotes = { ...tradingState.quotes };
      }
      nextQuotes[sym] = {
        ...reshaped,
        ...(spread !== undefined ? { spread } : {}),
      };
    }
    return nextQuotes ? { quotes: nextQuotes, tickCount: tradingState.tickCount + 1 } : tradingState;
  });
};

if (accountSpreadMarkupRuntime) {
  accountSpreadMarkupRuntime.onAccountSpreadMarkupChange(reapplyAccountSpreadMarkupToRetainedQuotes);
}

// Stores one quote that came from the REST /quotes answer (used when there is no fresh live
// price). It is saved both in this store and in the shared trading state, and marked as a REST
// snapshot that is NOT tradable, so orders still wait for a real live tick. Returns false if the
// data is unusable.
const ingestRestQuoteSnapshot = (requestedSymbol: string, payload: unknown): boolean => {
  const now = Date.now();

  // Never downgrade an already-fresh live websocket quote to a non-tradable REST snapshot;
  // backfill only backend volume instead so Buy/Sell stay enabled while live prices stream.
  if (isLiveExecutableWebsocketSnapshot(resolveSnapshot(requestedSymbol), now)) {
    ingestRestQuoteVolumeOnly(requestedSymbol, payload);
    return false;
  }

  // Clean up the server data into the standard tick shape. The requested symbol is added first, so
  // it is used when the server row has no symbol field of its own.
  const normalized = normalizeQuoteTickPayload(
    {
      symbol: requestedSymbol,
      ...(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}),
    },
    now,
  );

  // The row could not be read (for example no price or explicit bid: null, ask: null).
  // When the broker explicitly returns null/missing bid/ask for a symbol with no valid live
  // price yet (e.g. `USOIL` with `tradeMode="full"` and dead LP feed), record a `quoteUnavailable`
  // marker so Order Ticket / Chart clearly surface "No live price feed" instead of hammering orders.
  if (!normalized.ok) {
    if (normalized.reason === 'no_quote' || normalized.reason === 'missing_bid_ask') {
      const record = payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : null;
      const explicitNullBidAsk =
        normalized.reason === 'no_quote' ||
        (record !== null && (record.bid === null || record.ask === null || record.Bid === null || record.Ask === null));
      if (explicitNullBidAsk) {
        const namespace = synchronizeQuoteSnapshotScope();
        if (namespace) {
          const existing = resolveSnapshot(requestedSymbol);
          if (!hasDisplayableLiveQuotePrice(existing)) {
            const unavailable = buildUnavailableQuoteSnapshot(
              requestedSymbol,
              normalized.reason,
              existing,
              ++updateSeq,
              now,
            );
            if (unavailable) {
              getSnapshotKeys(requestedSymbol).forEach((key) => {
                const scopedKey = scopeQuoteSnapshotKey(key);
                if (!scopedKey) return;
                snapshotsBySymbol.set(scopedKey, unavailable);
                scheduleSymbolNotification(scopedKey, false);
              });
            }
          }
        }
      }
    }
    return false;
  }

  const { update } = normalized;
  const quoteSymbolForMarkup = update.rawSymbol || update.symbol;
  const shapedRestPrices = accountSpreadMarkupRuntime
    ? accountSpreadMarkupRuntime.applyAccountSpreadMarkup(quoteSymbolForMarkup, {
      bid: update.bid,
      ask: update.ask,
    })
    : { bid: update.bid, ask: update.ask, rawBid: undefined, rawAsk: undefined, spreadMarkup: undefined };
  const shapedRestSpread = shapedRestPrices.bid !== update.bid || shapedRestPrices.ask !== update.ask
    ? quoteSpreadHelperRuntime?.calculateQuoteSpreadPoints(
      shapedRestPrices.bid,
      shapedRestPrices.ask,
      update.digits ?? accountSpreadMarkupRuntime?.getAccountSpreadMarkup(quoteSymbolForMarkup)?.digits,
    ) ?? update.spread
    : update.spread;

  // Use the server's time for the quote, or "now" if it sent none.
  const timestamp = update.timestamp ?? now;

  // Only treat the time as the market's own tick time when it really came from the price feed.
  const feedTickAt = update.timestampSource === 'feed' ? timestamp : undefined;

  // Merge it into this store like a tick, but flagged as a REST snapshot, not tradable and
  // degraded ("lower quality"). The last argument false means: use the batching timer, not an
  // instant redraw.
  ingestLiveQuoteTick(
    {
      // Copy all price fields from the cleaned server data.
      symbol: update.symbol,
      rawSymbol: update.rawSymbol,
      bid: shapedRestPrices.bid,
      ask: shapedRestPrices.ask,
      ...(shapedRestPrices.rawBid !== undefined ? { rawBid: shapedRestPrices.rawBid } : {}),
      ...(shapedRestPrices.rawAsk !== undefined ? { rawAsk: shapedRestPrices.rawAsk } : {}),
      ...(shapedRestPrices.spreadMarkup !== undefined ? { spreadMarkup: shapedRestPrices.spreadMarkup } : {}),
      last: update.last,
      high: update.high,
      low: update.low,
      ...(update.bidHigh !== undefined ? { bidHigh: update.bidHigh } : {}),
      ...(update.bidLow !== undefined ? { bidLow: update.bidLow } : {}),
      ...(update.askHigh !== undefined ? { askHigh: update.askHigh } : {}),
      ...(update.askLow !== undefined ? { askLow: update.askLow } : {}),
      ...(update.high24h !== undefined ? { high24h: update.high24h } : {}),
      ...(update.low24h !== undefined ? { low24h: update.low24h } : {}),
      open: update.open,
      dailyOpen: update.dailyOpen,
      previousClose: update.previousClose,
      changePct: update.changePct,
      ...(update.dailyChange !== undefined ? { dailyChange: update.dailyChange } : {}),
      spread: shapedRestSpread,
      volume: update.volume,
      ...(update.tickVolume !== undefined ? { tickVolume: update.tickVolume } : {}),
      ...(update.realVolume !== undefined ? { realVolume: update.realVolume } : {}),
      ...(update.bidVolume !== undefined ? { bidVolume: update.bidVolume } : {}),
      ...(update.askVolume !== undefined ? { askVolume: update.askVolume } : {}),
      digits: update.digits,
      ...(update.source !== undefined ? { source: update.source } : {}),
      ...(update.authority !== undefined ? { authority: update.authority } : {}),
      ...(update.sourceRevision !== undefined ? { sourceRevision: update.sourceRevision } : {}),
      ...(update.sourceMismatch !== undefined ? { sourceMismatch: update.sourceMismatch } : {}),
      ...(update.stale !== undefined ? { stale: update.stale } : {}),
      ...(update.staleReason !== undefined ? { staleReason: update.staleReason } : {}),
      ...(update.marketState !== undefined ? { marketState: update.marketState } : {}),
      ...(update.ageMs !== undefined ? { ageMs: update.ageMs } : {}),
      ...(update.ageSec !== undefined ? { ageSec: update.ageSec } : {}),

      // Mark it as REST data that may not be used to place an order, and as lower quality.
      transport: 'rest_snapshot',
      tradable: false,
      degraded: true,

      // The market's own time (if known), the time the app received it, and the quote time.
      feedTickAt,
      receivedAt: now,
      timestamp,
    },
    false,
  );

  // Copy the same price into the shared trading state so other parts of the app see it too.
  // Optional fields are only copied when the server sent them.
  useTradingState.getState().setQuote(update.rawSymbol || update.symbol, {
    bid: shapedRestPrices.bid,
    ask: shapedRestPrices.ask,
    ...(shapedRestPrices.rawBid !== undefined ? { rawBid: shapedRestPrices.rawBid } : {}),
    ...(shapedRestPrices.rawAsk !== undefined ? { rawAsk: shapedRestPrices.rawAsk } : {}),
    ...(shapedRestPrices.spreadMarkup !== undefined ? { spreadMarkup: shapedRestPrices.spreadMarkup } : {}),
    lastTickAt: timestamp,
    lastReceivedAt: now,
    feedTickAt,
    ...(update.last !== undefined ? { close: update.last } : {}),
    ...(update.high !== undefined ? { high: update.high } : {}),
    ...(update.low !== undefined ? { low: update.low } : {}),
    ...(update.bidHigh !== undefined ? { bidHigh: update.bidHigh } : {}),
    ...(update.bidLow !== undefined ? { bidLow: update.bidLow } : {}),
    ...(update.askHigh !== undefined ? { askHigh: update.askHigh } : {}),
    ...(update.askLow !== undefined ? { askLow: update.askLow } : {}),
    ...(update.open !== undefined ? { open: update.open } : {}),
    ...(update.previousClose !== undefined ? { previousClose: update.previousClose } : {}),
    ...(update.changePct !== undefined ? { changePct: update.changePct } : {}),
    ...(shapedRestSpread !== undefined ? { spread: shapedRestSpread } : {}),

    // Volume is marked as coming from the server, which is the only trusted source of volume.
    ...(update.volume !== undefined ? { volume: update.volume, volumeSource: 'backend' as const } : {}),
    ...(update.tickVolume !== undefined ? { tickVolume: update.tickVolume } : {}),
    ...(update.realVolume !== undefined ? { realVolume: update.realVolume } : {}),
    ...(update.digits !== undefined ? { digits: update.digits } : {}),
    ...(update.source !== undefined ? { source: update.source } : {}),
    ...(update.authority !== undefined ? { authority: update.authority } : {}),
    ...(update.sourceRevision !== undefined ? { sourceRevision: update.sourceRevision } : {}),
    ...(update.sourceMismatch !== undefined ? { sourceMismatch: update.sourceMismatch } : {}),
    ...(update.stale !== undefined ? { stale: update.stale } : {}),
    ...(update.staleReason !== undefined ? { staleReason: update.staleReason } : {}),
    ...(update.marketState !== undefined ? { marketState: update.marketState } : {}),
    ...(update.ageMs !== undefined ? { ageMs: update.ageMs } : {}),
    ...(update.ageSec !== undefined ? { ageSec: update.ageSec } : {}),

    // The same "REST, not tradable, lower quality" flags in the shared trading state.
    transport: 'rest_snapshot',
    tradable: false,
    degraded: true,
  });

  return true;
};

const toPositiveOptionalRestNumber = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(num) && num > 0 ? num : undefined;
};

const toFiniteOptionalRestNumber = (value: unknown): number | undefined => {
  const num = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  return Number.isFinite(num) ? num : undefined;
};

const getRestUtcDay = (rawTs: unknown): number | null => {
  const num = typeof rawTs === 'number' ? rawTs : Number(rawTs);
  if (!Number.isFinite(num) || num <= 0) return null;
  const ms = num < 100_000_000_000 ? num * 1000 : num > 10_000_000_000_000 ? Math.floor(num / 1000) : num;
  return Math.floor(ms / 86_400_000);
};

const pickRestAnchorNumber = (
  records: Record<string, unknown>[],
  keys: readonly string[],
  positiveOnly: boolean,
): number | undefined => {
  for (const record of records) {
    for (const key of keys) {
      const val = record[key];
      if (val === undefined || val === null || val === '') continue;
      const parsed = positiveOnly ? toPositiveOptionalRestNumber(val) : toFiniteOptionalRestNumber(val);
      if (parsed !== undefined) return parsed;
    }
  }
  return undefined;
};

const extractRestSessionAnchors = (payload: unknown) => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  const root = payload as Record<string, unknown>;
  const records = [
    root,
    ...(typeof root.data === 'object' && root.data && !Array.isArray(root.data) ? [root.data as Record<string, unknown>] : []),
    ...(typeof root.quote === 'object' && root.quote && !Array.isArray(root.quote) ? [root.quote as Record<string, unknown>] : []),
    ...(typeof root.session === 'object' && root.session && !Array.isArray(root.session) ? [root.session as Record<string, unknown>] : []),
    ...(typeof root.stats === 'object' && root.stats && !Array.isArray(root.stats) ? [root.stats as Record<string, unknown>] : []),
  ];
  const open = pickRestAnchorNumber(records, ['daily_open', 'dailyOpen', 'open', 'Open', 'OPEN', 'dayOpen'], true);
  const previousClose = pickRestAnchorNumber(records, ['previous_close', 'previousClose', 'prev_close', 'prevClose'], true);
  const bidHigh = pickRestAnchorNumber(records, ['bidHigh', 'bid_high', 'high_bid', 'highBid'], true);
  const bidLow = pickRestAnchorNumber(records, ['bidLow', 'bid_low', 'low_bid', 'lowBid'], true);
  const askHigh = pickRestAnchorNumber(records, ['askHigh', 'ask_high', 'high_ask', 'highAsk'], true);
  const askLow = pickRestAnchorNumber(records, ['askLow', 'ask_low', 'low_ask', 'lowAsk'], true);
  const high24h = pickRestAnchorNumber(records, ['high24h', 'high_24h', '24h_high', '24hHigh'], true);
  const low24h = pickRestAnchorNumber(records, ['low24h', 'low_24h', '24h_low', '24hLow'], true);
  const high = pickRestAnchorNumber(records, ['high', 'High', 'HIGH', 'high_bid', 'highBid', 'daily_high', 'dailyHigh', 'dayHigh'], true) ?? high24h;
  const low = pickRestAnchorNumber(records, ['low', 'Low', 'LOW', 'low_bid', 'lowBid', 'daily_low', 'dailyLow', 'dayLow'], true) ?? low24h;
  const changePct = pickRestAnchorNumber(records, ['changePct', 'dailyChangePct', 'daily_change_pct', 'change_pct', 'changePercent'], false);
  const dailyChange = pickRestAnchorNumber(records, ['dailyChange', 'daily_change', 'change', 'Change', 'netChange', 'net_change'], false);

  return {
    open,
    dailyOpen: open,
    previousClose,
    high,
    low,
    bidHigh,
    bidLow,
    askHigh,
    askLow,
    high24h,
    low24h,
    changePct,
    dailyChange,
  };
};

// Used when the live price is already fresh: merges backend volume AND delayed REST
// session anchors (`open`, `previousClose`, `high`, `low`, `bidHigh/Low`, `askHigh/Low`,
// `changePct`) behind the live WebSocket tick without ever downgrading its live
// `bid`/`ask` or `transport`/`tradable` provenance.
const ingestRestQuoteVolumeOnly = (requestedSymbol: string, payload: unknown): void => {
  const now = Date.now();

  // Clean up the server row the same way as above.
  const normalized = normalizeQuoteTickPayload(
    {
      symbol: requestedSymbol,
      ...(payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}),
    },
    now,
  );

  // Extract backend volume even when a volume-only REST row omits bid/ask.
  const extractedFields = extractBackendQuoteVolumeFields(payload);
  const volume = normalizeQuoteVolume(
    normalized.ok ? normalized.update.volume : (extractedFields.volume ?? extractBackendQuoteVolume(payload)),
  );
  const tickVolume = normalizeQuoteVolume(
    normalized.ok ? normalized.update.tickVolume : extractedFields.tickVolume,
  );
  const realVolume = normalizeQuoteVolume(
    normalized.ok ? normalized.update.realVolume : extractedFields.realVolume,
  );

  const fallbackAnchors = normalized.ok ? undefined : extractRestSessionAnchors(payload);
  const restOpen = normalized.ok ? (normalized.update.dailyOpen ?? normalized.update.open) : fallbackAnchors?.open;
  const restDailyOpen = normalized.ok ? (normalized.update.dailyOpen ?? normalized.update.open) : fallbackAnchors?.dailyOpen;
  const restPreviousClose = normalized.ok ? normalized.update.previousClose : fallbackAnchors?.previousClose;
  const restHigh = normalized.ok ? normalized.update.high : fallbackAnchors?.high;
  const restLow = normalized.ok ? normalized.update.low : fallbackAnchors?.low;
  const restBidHigh = normalized.ok ? normalized.update.bidHigh : fallbackAnchors?.bidHigh;
  const restBidLow = normalized.ok ? normalized.update.bidLow : fallbackAnchors?.bidLow;
  const restAskHigh = normalized.ok ? normalized.update.askHigh : fallbackAnchors?.askHigh;
  const restAskLow = normalized.ok ? normalized.update.askLow : fallbackAnchors?.askLow;
  const restHigh24h = normalized.ok ? normalized.update.high24h : fallbackAnchors?.high24h;
  const restLow24h = normalized.ok ? normalized.update.low24h : fallbackAnchors?.low24h;
  const restChangePct = normalized.ok ? normalized.update.changePct : fallbackAnchors?.changePct;
  const restDailyChange = normalized.ok ? normalized.update.dailyChange : fallbackAnchors?.dailyChange;

  const hasSessionAnchor =
    restOpen !== undefined ||
    restPreviousClose !== undefined ||
    restHigh !== undefined ||
    restLow !== undefined ||
    restBidHigh !== undefined ||
    restBidLow !== undefined ||
    restAskHigh !== undefined ||
    restAskLow !== undefined ||
    restHigh24h !== undefined ||
    restLow24h !== undefined ||
    restChangePct !== undefined ||
    restDailyChange !== undefined;

  if (volume === undefined && !hasSessionAnchor) {
    return;
  }

  // Candidate store keys for this symbol (broker-exact raw key + canonical key + requested key).
  const candidateKeys = Array.from(new Set([
    ...(normalized.ok ? getSnapshotKeys(normalized.update.rawSymbol ?? normalized.update.symbol) : []),
    ...getSnapshotKeys(requestedSymbol),
  ].filter(Boolean)));

  if (candidateKeys.length === 0) {
    return;
  }

  // Find the first candidate key that already holds a priced snapshot.
  let targetKey = candidateKeys[0];
  let targetScopedKey = scopeQuoteSnapshotKey(targetKey);
  if (!targetScopedKey) {
    return;
  }

  let previous: LiveQuoteSnapshot | undefined;
  for (const key of candidateKeys) {
    const candidateScoped = scopeQuoteSnapshotKey(key);
    if (!candidateScoped) continue;
    const existing = ensureSnapshot(key);
    if (existing) {
      targetKey = key;
      targetScopedKey = candidateScoped;
      previous = existing;
      break;
    }
  }

  // If no priced snapshot exists yet, stash this exact session-scoped volume so the
  // next live tick for this symbol adopts it immediately.
  if (!previous) {
    if (volume !== undefined) {
      const pendingEntry: PendingBackendVolume = {
        volume,
        ...(tickVolume === undefined ? {} : { tickVolume }),
        ...(realVolume === undefined ? {} : { realVolume }),
      };
      for (const key of candidateKeys) {
        const candidateScoped = scopeQuoteSnapshotKey(key);
        if (candidateScoped) {
          pendingBackendVolumeBySymbol.set(candidateScoped, pendingEntry);
        }
      }
    }

    return;
  }

  // Avoid merging stale session anchors from an older UTC quote day than the live tick.
  const prevUtcDay = getRestUtcDay(previous.feedTickAt ?? previous.lastTickAt ?? previous.lastReceivedAt);
  const restFeedDay = normalized.ok && normalized.update.timestampSource === 'feed'
    ? getRestUtcDay(normalized.update.timestamp)
    : null;
  const allowSessionMerge = prevUtcDay === null || restFeedDay === null || restFeedDay >= prevUtcDay;

  const widenMax = (a: number | undefined, b: number | undefined): number | undefined => {
    const numA = toPositiveOptionalRestNumber(a);
    const numB = toPositiveOptionalRestNumber(b);
    if (numA !== undefined && numB !== undefined) return Math.max(numA, numB);
    return numA ?? numB;
  };
  const widenMin = (a: number | undefined, b: number | undefined): number | undefined => {
    const numA = toPositiveOptionalRestNumber(a);
    const numB = toPositiveOptionalRestNumber(b);
    if (numA !== undefined && numB !== undefined) return Math.min(numA, numB);
    return numA ?? numB;
  };

  const nextOpen = allowSessionMerge ? (previous.open ?? restOpen) : previous.open;
  const nextDailyOpen = allowSessionMerge ? (previous.dailyOpen ?? restDailyOpen) : previous.dailyOpen;
  const nextPreviousClose = allowSessionMerge ? (previous.previousClose ?? restPreviousClose) : previous.previousClose;
  const nextHigh = allowSessionMerge ? widenMax(previous.high, restHigh) : previous.high;
  const nextLow = allowSessionMerge ? widenMin(previous.low, restLow) : previous.low;
  const nextBidHigh = allowSessionMerge ? widenMax(previous.bidHigh, restBidHigh) : previous.bidHigh;
  const nextBidLow = allowSessionMerge ? widenMin(previous.bidLow, restBidLow) : previous.bidLow;
  const nextAskHigh = allowSessionMerge ? widenMax(previous.askHigh, restAskHigh) : previous.askHigh;
  const nextAskLow = allowSessionMerge ? widenMin(previous.askLow, restAskLow) : previous.askLow;
  const nextHigh24h = allowSessionMerge ? widenMax(previous.high24h, restHigh24h) : previous.high24h;
  const nextLow24h = allowSessionMerge ? widenMin(previous.low24h, restLow24h) : previous.low24h;
  const nextChangePct = allowSessionMerge
    ? (toFiniteOptionalRestNumber(previous.changePct) ?? restChangePct)
    : previous.changePct;
  const nextDailyChange = allowSessionMerge
    ? (toFiniteOptionalRestNumber(previous.dailyChange) ?? restDailyChange)
    : previous.dailyChange;

  const volumeUnchanged =
    volume === undefined || (
      previous.volumeSource === 'backend' &&
      normalizeQuoteVolume(previous.volume) === volume &&
      (tickVolume === undefined || normalizeQuoteVolume(previous.tickVolume) === tickVolume) &&
      (realVolume === undefined || normalizeQuoteVolume(previous.realVolume) === realVolume)
    );

  const sessionAnchorsUnchanged =
    nextOpen === previous.open &&
    nextDailyOpen === previous.dailyOpen &&
    nextPreviousClose === previous.previousClose &&
    nextHigh === previous.high &&
    nextLow === previous.low &&
    nextBidHigh === previous.bidHigh &&
    nextBidLow === previous.bidLow &&
    nextAskHigh === previous.askHigh &&
    nextAskLow === previous.askLow &&
    nextHigh24h === previous.high24h &&
    nextLow24h === previous.low24h &&
    nextChangePct === previous.changePct &&
    nextDailyChange === previous.dailyChange;

  if (volumeUnchanged && sessionAnchorsUnchanged) {
    return;
  }

  // Save a copy of the snapshot with delayed session anchors and/or backend volume merged behind
  // the live price (the live bid/ask and transport/tradable provenance stay untouched).
  const nextSnapshot: LiveQuoteSnapshot = {
    ...previous,
    ...(nextOpen !== undefined ? { open: nextOpen } : {}),
    ...(nextDailyOpen !== undefined ? { dailyOpen: nextDailyOpen } : {}),
    ...(nextPreviousClose !== undefined ? { previousClose: nextPreviousClose } : {}),
    ...(nextHigh !== undefined ? { high: nextHigh } : {}),
    ...(nextLow !== undefined ? { low: nextLow } : {}),
    ...(nextBidHigh !== undefined ? { bidHigh: nextBidHigh } : {}),
    ...(nextBidLow !== undefined ? { bidLow: nextBidLow } : {}),
    ...(nextAskHigh !== undefined ? { askHigh: nextAskHigh } : {}),
    ...(nextAskLow !== undefined ? { askLow: nextAskLow } : {}),
    ...(nextHigh24h !== undefined ? { high24h: nextHigh24h } : {}),
    ...(nextLow24h !== undefined ? { low24h: nextLow24h } : {}),
    ...(nextChangePct !== undefined ? { changePct: nextChangePct } : {}),
    ...(nextDailyChange !== undefined ? { dailyChange: nextDailyChange } : {}),
    ...(volume !== undefined ? { volume, volumeSource: 'backend' as const } : {}),
    ...(tickVolume !== undefined ? { tickVolume } : {}),
    ...(realVolume !== undefined ? { realVolume } : {}),
    updateSeq: ++updateSeq,
  };

  snapshotsBySymbol.set(targetScopedKey, nextSnapshot);
  quoteSnapshotContinuity.retain(getQuoteDisplayScope(), targetKey, nextSnapshot);
  scheduleSymbolNotification(targetScopedKey);

  // Mirror merged volume and session anchors onto an existing tradingState quote without
  // creating a price-less quote or disturbing live bid/ask/transport.
  const stateSymbol = normalized.ok ? (normalized.update.rawSymbol || normalized.update.symbol) : targetKey;
  if (useTradingState.getState().quotes[normalizeSymbol(stateSymbol)]) {
    useTradingState.getState().setQuote(stateSymbol, {
      ...(nextOpen !== undefined ? { open: nextOpen } : {}),
      ...(nextHigh !== undefined ? { high: nextHigh } : {}),
      ...(nextLow !== undefined ? { low: nextLow } : {}),
      ...(nextChangePct !== undefined ? { changePct: nextChangePct } : {}),
      ...(volume !== undefined ? { volume } : {}),
      ...(tickVolume !== undefined ? { tickVolume } : {}),
      ...(realVolume !== undefined ? { realVolume } : {}),
    });
  }
};

/**
 * Applies a backend-sourced volume reading (e.g. from today's D1 candle or a
 * session candle backfill) onto an existing session-scoped live quote snapshot
 * without disturbing bid/ask prices or inventing prices for unquoted symbols.
 */
export const ingestLiveQuoteVolumeUpdate = (
  requestedSymbol: string,
  payload: { volume?: number; tickVolume?: number; realVolume?: number },
  options?: { preferHigher?: boolean; allowReplacePositive?: boolean },
): void => {
  const tickVolume = normalizeQuoteVolume(payload.tickVolume);
  const realVolume = normalizeQuoteVolume(payload.realVolume);
  const directVolume = normalizeQuoteVolume(payload.volume);
  const resolvedVolume =
    (tickVolume !== undefined && tickVolume > 0 ? tickVolume : undefined) ??
    (directVolume !== undefined && directVolume > 0 ? directVolume : undefined) ??
    (realVolume !== undefined && realVolume > 0 ? realVolume : undefined) ??
    tickVolume ??
    directVolume ??
    realVolume;

  if (resolvedVolume === undefined) {
    return;
  }

  const candidateKeys = getSnapshotKeys(requestedSymbol);
  if (candidateKeys.length === 0) {
    return;
  }

  let existing: LiveQuoteSnapshot | undefined;
  for (const key of candidateKeys) {
    const snap = ensureSnapshot(key);
    if (snap) {
      existing = snap;
      break;
    }
  }

  const prevVolume =
    existing?.volumeSource === 'backend' ? normalizeQuoteVolume(existing.volume) : undefined;

  if (
    prevVolume !== undefined &&
    prevVolume > 0 &&
    !options?.allowReplacePositive &&
    !options?.preferHigher
  ) {
    return;
  }

  const nextVolume =
    options?.preferHigher && prevVolume !== undefined
      ? Math.max(prevVolume, resolvedVolume)
      : resolvedVolume;
  const prevTickVolume =
    existing?.volumeSource === 'backend' ? normalizeQuoteVolume(existing.tickVolume) : undefined;
  const prevRealVolume =
    existing?.volumeSource === 'backend' ? normalizeQuoteVolume(existing.realVolume) : undefined;
  const nextTickVolume =
    tickVolume === undefined
      ? prevTickVolume
      : options?.preferHigher
        ? Math.max(prevTickVolume ?? prevVolume ?? 0, tickVolume)
        : tickVolume;
  const nextRealVolume =
    realVolume === undefined
      ? prevRealVolume
      : options?.preferHigher
        ? Math.max(prevRealVolume ?? 0, realVolume)
        : realVolume;

  ingestRestQuoteVolumeOnly(requestedSymbol, {
    symbol: requestedSymbol,
    volume: nextVolume,
    ...(nextTickVolume === undefined ? {} : { tick_volume: nextTickVolume }),
    ...(nextRealVolume === undefined ? {} : { real_volume: nextRealVolume }),
  });
};

// The /quotes answer has come in several shapes over time. This turns any of them into a plain
// list: an array, a list under "data", "items", "quotes", "symbols", "ticks", "results"
// (including one level nested inside "data"), a symbol-keyed object map, or a single quote object.
const asQuoteSnapshotArray = (payload: unknown): unknown[] => {
  // The answer is already a list.
  if (Array.isArray(payload)) {
    return payload;
  }

  // The answer is an object: look for a list or symbol map inside it under known container keys.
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
        if (typeof nestedRecord.symbol !== 'string' && typeof nestedRecord.Symbol !== 'string' && typeof nestedRecord.s !== 'string') {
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

    // No list or map inside: treat the object itself as one quote.
    return [record];
  }

  // Anything else (text, null, ...): no quotes.
  return [];
};

// True when the symbol has no price yet, or its last update is older than 2 seconds (or 15 seconds
// when an active executable websocket quote is already present, so REST repair never downgrades
// live tradable quotes to non-tradable REST snapshots after a 2-second quiet pause).
const isRestQuotePriceStale = (symbol: string, now = Date.now()): boolean => {
  const snapshot = resolveSnapshot(symbol);
  const freshnessAnchor = getQuoteFreshnessAnchor(snapshot);
  if (isLiveExecutableWebsocketSnapshot(snapshot, now)) {
    return false;
  }

  return freshnessAnchor === undefined || now - freshnessAnchor > QUOTE_REST_SNAPSHOT_STALE_MS;
};

// True when the snapshot already shows a valid volume that came from the server.
const hasBackendQuoteVolume = (snapshot: LiveQuoteSnapshot | undefined): boolean =>
  snapshot?.volumeSource === 'backend' && normalizeQuoteVolume(snapshot?.volume) !== undefined;

// Decides whether a symbol should be asked for over REST: its price is old or missing, or it has
// no server volume yet. For symbols whose broker feed explicitly returned null/dead quotes (e.g.
// USOIL with bid: null, ask: null), back off REST polling to `LIVE_QUOTE_STALE_MS` (15s) instead
// of hammering `/quotes` every 2s; live WS ticks still recover immediately at 0ms.
const needsRestQuoteSnapshot = (symbol: string, now = Date.now()): boolean => {
  const snapshot = resolveSnapshot(symbol);
  if (snapshot?.quoteUnavailable === true) {
    const freshnessAnchor = getQuoteFreshnessAnchor(snapshot);
    return freshnessAnchor === undefined || now - freshnessAnchor > LIVE_QUOTE_STALE_MS;
  }

  if (isRestQuotePriceStale(symbol, now)) {
    return true;
  }

  // A single REST request may backfill display-only volume; it never becomes a
  // high-frequency live-price loop.
  return !hasBackendQuoteVolume(snapshot);
};

// Asks the server once for the given symbols with GET /quotes?symbols=A,B,C and stores the
// answers. Answers that arrive after a reset or after the user/account/token changed are thrown
// away.
const fetchRestQuoteSnapshots = async (
  symbols: string[],
  requestGeneration = quoteRuntimeGeneration,
): Promise<void> => {
  // Nothing to ask for.
  if (symbols.length === 0) {
    return;
  }

  // The store keys that were asked for, so unrelated rows in the answer can be ignored.
  const requestedKeys = new Set(symbols.flatMap(getSnapshotKeys));

  // Build the comma-separated symbol list, made safe for a web address.
  const symbolsQuery = symbols.map(encodeURIComponent).join(',');

  // Remember who is logged in when the request starts. If nobody is, do not send it.
  const sessionCapture = captureActiveBrokerSession();
  const requestOwner = captureActiveBrokerSessionOwnerStamp();
  if (!sessionCapture || !requestOwner) {
    return;
  }

  const applyQuoteSnapshotsPayload = (payload: unknown): number => {
    let matchedCount = 0;

    // Handle each quote row in the answer.
    asQuoteSnapshotArray(payload).forEach((snapshot) => {
      const record = snapshot && typeof snapshot === 'object'
        ? (snapshot as Record<string, unknown>)
        : null;

      // Read the row's symbol (the server has used "symbol", "Symbol" and "s"). Skip rows with none.
      const symbol = String(record?.symbol ?? record?.Symbol ?? record?.s ?? '');
      if (!symbol) {
        return;
      }

      // Skip rows for symbols that were not asked for.
      const matchesRequestedSymbol = getSnapshotKeys(symbol).some((key) => requestedKeys.has(key));
      if (!matchesRequestedSymbol) {
        return;
      }

      matchedCount += 1;

      // Check again now, because a live tick may have arrived while the request was on its way.
      if (isRestQuotePriceStale(symbol)) {
        // Price stale/absent — safe to adopt the whole REST snapshot.
        ingestRestQuoteSnapshot(symbol, snapshot);
      } else {
        // Live ticks already own a fresh price; keep it and only backfill volume.
        ingestRestQuoteVolumeOnly(symbol, snapshot);
      }
    });

    return matchedCount;
  };

  // Send the primary filtered request; if it fails or returns no matching rows
  // (e.g. a broker gateway that ignores `?symbols=` or uses different casing),
  // fall back once to unfiltered `GET /quotes`.
  let matchedRows = 0;
  const response = await apiClient(`/quotes?symbols=${symbolsQuery}`);
  if (response.ok) {
    const payload = await response.json();

    // The app was reset, or the session or login token changed while waiting: drop it.
    if (
      requestGeneration !== quoteRuntimeGeneration ||
      !isActiveBrokerSessionOwnerStampCurrent(requestOwner)
    ) {
      return;
    }

    matchedRows = applyQuoteSnapshotsPayload(payload);
  }

  if (matchedRows === 0) {
    const fallbackResponse = await apiClient('/quotes');
    if (!fallbackResponse.ok) {
      return;
    }

    const fallbackPayload = await fallbackResponse.json();
    if (
      requestGeneration !== quoteRuntimeGeneration ||
      !isActiveBrokerSessionOwnerStampCurrent(requestOwner)
    ) {
      return;
    }

    applyQuoteSnapshotsPayload(fallbackPayload);
  }

  // One /quotes response received for the batch — stop letting missing volume
  // force further fetches (price staleness still triggers normal refreshes).
};

// Bounded one-shot retry delays (ms) when initial REST repair misses volume on cold start.
const QUOTE_REST_REPAIR_RETRY_DELAYS_MS = [1_500, 4_000] as const;

// Hook: while active, asks REST once for any listed symbol that has no fresh price or no volume.
// It asks again each time the quote socket reconnects, and schedules at most two bounded retries
// if the initial cold-start request ran while paused or before the backend had volume ready.
// It never polls on a repeating interval.
const useRestQuoteSnapshotRepair = (
  symbols: string[],
  active: boolean,
  cacheNamespace: string,
): void => {
  // The symbol list as text, so the effect below only restarts when the list really changes (a new
  // array with the same symbols does not count).
  const symbolsKey = JSON.stringify(symbols);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up.
  useEffect(() => {
    // Not active, nobody logged in, or no symbols: do nothing.
    if (!active || !cacheNamespace || symbols.length === 0) {
      return;
    }

    // Becomes true on clean-up so late work stops.
    let cancelled = false;
    let retryIndex = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let deferredResumeCallback: (() => void) | null = null;

    // Remember the reset counter so answers from before a reset are thrown away.
    const requestGeneration = quoteRuntimeGeneration;

    const clearRetryTimer = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const clearDeferredResume = () => {
      if (deferredResumeCallback) {
        pauseResumeListeners.delete(deferredResumeCallback);
        deferredResumeCallback = null;
      }
    };

    // One repair pass.
    const repairSnapshots = async () => {
      // Skip when the hook was cleaned up, or while a screen has paused live updates for a smooth
      // action. When paused (e.g. sidebar drawer close animation), run once the pause releases.
      if (cancelled || areLiveQuoteSnapshotNotificationsPaused()) {
        if (!cancelled && !deferredResumeCallback) {
          deferredResumeCallback = () => {
            deferredResumeCallback = null;
            if (!cancelled) {
              void repairSnapshots();
            }
          };

          pauseResumeListeners.add(deferredResumeCallback);
        }

        return;
      }

      // Only ask for symbols that really need it. If none do, stop.
      const symbolsNeedingFallback = symbols.filter((symbol) => needsRestQuoteSnapshot(symbol));
      if (symbolsNeedingFallback.length === 0) {
        return;
      }

      // Ask the server. Errors are expected when offline: the socket or the next pass fixes the
      // price. In development builds the error is logged with private data hidden.
      try {
        await fetchRestQuoteSnapshots(symbolsNeedingFallback, requestGeneration);
      } catch (error) {
        // Expected when offline; the socket or the next pass repairs it.
        if (!cancelled && typeof __DEV__ !== 'undefined' && __DEV__) {
          console.log(
            '[Quotes REST] One-shot snapshot repair failed',
            redactDiagnosticValue(error),
          );
        }
      }

      if (cancelled || requestGeneration !== quoteRuntimeGeneration) {
        return;
      }

      // If any watchlist symbol still lacks backend volume after a cold-start or
      // transient bridge warmup error, perform at most 2 bounded one-shot retries.
      const stillMissingVolume = symbols.some((symbol) => !hasBackendQuoteVolume(resolveSnapshot(symbol)));
      if (stillMissingVolume && retryIndex < QUOTE_REST_REPAIR_RETRY_DELAYS_MS.length) {
        const delayMs = QUOTE_REST_REPAIR_RETRY_DELAYS_MS[retryIndex++];
        clearRetryTimer();
        retryTimer = setTimeout(() => {
          retryTimer = null;
          if (!cancelled) {
            void repairSnapshots();
          }
        }, delayMs);
        (retryTimer as { unref?: () => void }).unref?.();
      }
    };

    // Run one pass right away.
    void repairSnapshots();

    // Run another pass each time the quote socket has reconnected and restored its subscriptions.
    const unsubscribeReconcile = subscribeQuoteSnapshotReconcile((identity) => {
      const capture = captureActiveBrokerSession();

      // Ignore the signal when the hook was cleaned up, nobody is logged in, the credential key
      // changed, or the signal is for a different session.
      if (
        cancelled ||
        !capture ||
        getQuoteCacheNamespace() !== cacheNamespace ||
        !isActiveBrokerSessionCurrent(identity)
      ) {
        return;
      }

      retryIndex = 0;
      clearRetryTimer();
      void repairSnapshots();
    });

    // Clean-up: stop late work and stop listening for reconnects.
    return () => {
      cancelled = true;
      clearRetryTimer();
      clearDeferredResume();
      unsubscribeReconcile();
    };
  }, [active, cacheNamespace, symbolsKey]);
};

/**
 * Hook that keeps a live price feed running for ONE symbol while "active" is true. Every tick is
 * written into the store; read the price with the snapshot hook further down.
 */
// Preserves broker-exact lowercase suffixes (e.g. `EURUSD.pro`, `XAUUSDm`, `US30Cash`)
// when sending transport subscriptions so watchlist and single-symbol feeds never
// uppercase suffixes into mismatches that trigger infinite 8s re-subscribe loops.
const normalizeTransportSubscriptionSymbol = (symbol: string): string => {
  const compact = String(symbol ?? '').trim().replace(/[\/\s]+/g, '');
  if (!compact) return '';
  const separatorSuffixStart = compact.search(/[._-]/);
  const lowercaseSuffixStart = compact.search(/[a-z]/);
  const suffixStart =
    separatorSuffixStart > 0
      ? separatorSuffixStart
      : lowercaseSuffixStart > 0
        ? lowercaseSuffixStart
        : -1;
  return suffixStart > 0
    ? `${normalizeQuoteSymbolKey(compact.slice(0, suffixStart))}${compact.slice(suffixStart)}`
    : normalizeQuoteSymbolKey(compact);
};

export function useLiveQuoteSubscription(symbol: string, active: boolean): void {
  // Current credential key; the feed restarts when the user, account or token changes.
  const cacheNamespace = useActiveQuoteCacheNamespace();
  const runtimeGeneration = useQuoteRuntimeGeneration();

  const transportSymbol = useMemo(
    () => normalizeTransportSubscriptionSymbol(symbol),
    [symbol],
  );

  // The store keys for this symbol. useMemo = remembers a calculated value and only recalculates
  // when the listed inputs change.
  const symbolKeys = useMemo(
    () => getSnapshotKeys(symbol),
    [symbol],
  );

  // The keys as one text, used as a stable value for the effect below.
  const symbolKeysKey = symbolKeys.join('|');

  useEffect(() => {
    // Not active, nobody logged in, or no symbol: no feed.
    if (!active || !cacheNamespace || !transportSymbol || symbolKeys.length === 0) {
      return;
    }

    // Create the store entries now so the screen can show a starting price straight away.
    symbolKeys.forEach(ensureSnapshot);

    // Guest public market uses the public socket; a logged-in user uses the broker's quotes
    // socket.
    const socket = cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE
      ? orrnnDemoPublicMarketSocket
      : quotesWsService;

    // Subscribe and write each tick into the store (treated as a websocket tick if it does not
    // say). Deliver immediately on both iOS and Android; downstream `useLiveQuoteSnapshot` hooks
    // enforce per-screen `renderIntervalMs` and `isIosScrollPaused()`.
    return socket.subscribeToSymbol(transportSymbol, (tick) => {
      ingestLiveQuoteTick(
        tick.transport ? tick : { ...tick, transport: 'websocket' },
        true,
      );
    });
  }, [active, cacheNamespace, runtimeGeneration, symbolKeysKey, transportSymbol]);
}

/**
 * Hook used by the Quotes list (watchlist): keeps live feeds running for MANY symbols while
 * active, and also runs the REST repair for them. Returns the symbols that are really subscribed
 * (an empty list when inactive or nobody is logged in). Option restFallbackActive: turn the REST
 * repair on or off separately from the live feed.
 */
export function useWatchlistLiveQuotes(
  symbols: string[],
  active: boolean,
  options?: { restFallbackActive?: boolean },
): string[] {
  // Current credential key and quote runtime generation; feeds restart when either changes.
  const cacheNamespace = useActiveQuoteCacheNamespace();
  const runtimeGeneration = useQuoteRuntimeGeneration();

  // The list as text, so new arrays with the same symbols do not restart anything.
  const symbolsKey = JSON.stringify(symbols);

  // The names to subscribe on the socket: broker-exact transport spellings (`EURUSD.pro`, `XAUUSDm`),
  // deduplicated case-insensitively while preferring lowercase suffixes over all-caps duplicates.
  const subscriptionSymbols = useMemo(() => {
    const byCanonical = new Map<string, string>();
    for (let i = 0; i < symbols.length; i += 1) {
      const transport = normalizeTransportSubscriptionSymbol(symbols[i]);
      if (!transport) continue;
      const canonical = normalizeQuoteSymbolKey(transport);
      const existing = byCanonical.get(canonical);
      if (!existing || (existing === existing.toUpperCase() && transport !== transport.toUpperCase())) {
        byCanonical.set(canonical, transport);
      }
    }
    return Array.from(byCanonical.values());
  }, [symbolsKey]);

  // The store keys for all symbols, no duplicates.
  const normalizedSymbols = useMemo(
    () => uniqueQuoteSymbolKeys(symbols),
    [symbolsKey],
  );

  // Both lists as text, used to decide when the effect below must restart.
  const subscriptionSymbolsKey = subscriptionSymbols.join('|');
  const normalizedSymbolsKey = normalizedSymbols.join('|');

  useEffect(() => {
    // Not active, nobody logged in, or empty list: no feed.
    if (!active || !cacheNamespace || subscriptionSymbols.length === 0) {
      return;
    }

    // Create the store entries now so rows show a starting price straight away.
    normalizedSymbols.forEach(ensureSnapshot);

    // Quick lookup of the symbols this hook cares about.
    const symbolSet = new Set(normalizedSymbols);

    // Called for every tick. Ticks for other symbols are ignored; the rest go into the store and
    // the screen is told at once.
    const listener = (tick: QuoteTickEvent) => {
      const tickKeys = getSnapshotKeys(tick.rawSymbol ?? tick.symbol);
      if (!tickKeys.some((key) => symbolSet.has(key))) {
        return;
      }

      ingestLiveQuoteTick({ ...tick, transport: tick.transport ?? 'websocket' }, false);
    };

    // Guest public market: its socket takes the whole list in one call.
    if (cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE) {
      return orrnnDemoPublicMarketSocket.subscribeToSymbols(
        subscriptionSymbols,
        listener,
      );
    }

    // Logged-in user: subscribe each symbol on the broker's quotes socket, and on clean-up
    // unsubscribe them all.
    const unsubscribers = subscriptionSymbols.map((symbol) =>
      quotesWsService.subscribeToSymbol(symbol, listener),
    );

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [active, cacheNamespace, normalizedSymbolsKey, runtimeGeneration, subscriptionSymbolsKey]);

  // Start the one-shot REST repair. It is never used for the guest public market; otherwise it
  // follows the option when given, else "active".
  useRestQuoteSnapshotRepair(
    normalizedSymbols,
    cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE
      ? false
      : options?.restFallbackActive ?? active,
    cacheNamespace,
  );

  // Report which symbols are live.
  return active && cacheNamespace ? subscriptionSymbols : [];
}

/**
 * Hook that returns the newest stored snapshot (bid, ask, spread, ...) for one symbol and redraws
 * the component when it changes. It does NOT start a feed by itself; one of the hooks above must
 * do that.
 * - active: when false, it returns nothing and does not listen (used by hidden screens).
 * - renderIntervalMs: when above 0, redraws at most once per that many milliseconds, showing the
 *   newest price each time. 0 means redraw on every announced change.
 */
// Compares only rendered display fields so timestamp-only heartbeat ticks
// (same bid/ask/spread/volume/status) skip redundant React row re-renders.
const hasQuoteDisplayChanged = (
  prev: LiveQuoteSnapshot | undefined,
  next: LiveQuoteSnapshot | undefined,
): boolean => {
  if (prev === next) return false;
  if (!prev || !next) return true;
  return (
    prev.bid !== next.bid ||
    prev.ask !== next.ask ||
    prev.prevBid !== next.prevBid ||
    prev.prevAsk !== next.prevAsk ||
    prev.changePct !== next.changePct ||
    prev.spread !== next.spread ||
    prev.volume !== next.volume ||
    prev.low !== next.low ||
    prev.high !== next.high ||
    prev.digits !== next.digits ||
    prev.stale !== next.stale ||
    prev.tradable !== next.tradable ||
    prev.transport !== next.transport ||
    prev.marketState !== next.marketState ||
    prev.degraded !== next.degraded ||
    prev.symbol !== next.symbol
  );
};

export function useLiveQuoteSnapshot(
  symbol: string,
  active = true,
  renderIntervalMs = 0,
): LiveQuoteSnapshot | undefined {
  // Current credential key and runtime reset generation so hooks always re-register
  // after `resetLiveQuoteSnapshotRuntimeState()` wipes `listenersBySymbol`.
  const cacheNamespace = useActiveQuoteCacheNamespace();
  const runtimeGeneration = useQuoteRuntimeGeneration();

  // The cleaned symbol name.
  const normalizedSymbol = useMemo(() => normalizeQuoteSymbolKey(symbol), [symbol]);

  // Make sure the redraw interval is a whole, non-negative number.
  const safeRenderIntervalMs = Math.max(0, Math.floor(renderIntervalMs));

  // Keep `active` and `renderScopeKey` in refs so visibility flips during scrolling
  // do not tear down and resubscribe `useSyncExternalStore` listeners on every row.
  const activeRef = useRef(active);
  activeRef.current = active;

  const baseScopeKey = cacheNamespace && normalizedSymbol
    ? `${runtimeGeneration}|${cacheNamespace}|${normalizedSymbol}`
    : '';

  // A key for "this symbol for this user while active". Empty when there is nothing to show.
  const renderScopeKey = active && baseScopeKey ? baseScopeKey : '';
  const renderScopeKeyRef = useRef(renderScopeKey);
  renderScopeKeyRef.current = renderScopeKey;

  // The value last shown in slow-redraw mode, together with the key it belongs to. useRef = a box
  // that keeps a value between redraws without causing a redraw.
  const renderSnapshotRef = useRef<{
    scopeKey: string;
    value: LiveQuoteSnapshot | undefined;
  }>({ scopeKey: '', value: undefined });

  // The symbol, user or active flag changed: load the right starting value at once, so the screen
  // never shows the old symbol's price.
  if (renderSnapshotRef.current.scopeKey !== renderScopeKey) {
    renderSnapshotRef.current = {
      scopeKey: renderScopeKey,
      value: renderScopeKey ? resolveSnapshot(normalizedSymbol) : undefined,
    };
  }

  // Tells React how to listen for changes. Identity stays stable across `active` flips
  // so scrolling rows into/out of view never churns `listenersBySymbol`.
  const subscribe = useCallback(
    (listener: SnapshotListener) => {
      // Nobody logged in or no symbol: do not listen.
      if (!cacheNamespace || !normalizedSymbol) {
        return () => {};
      }

      // Normal mode: listen directly while `activeRef.current` is true.
      if (safeRenderIntervalMs === 0) {
        return subscribeSnapshot(normalizedSymbol, () => {
          if (activeRef.current) {
            listener();
          }
        });
      }

      // Slow-redraw mode starts here. First save the newest value when active, in case a tick
      // arrived between drawing and subscribing.
      if (activeRef.current) {
        renderSnapshotRef.current = {
          scopeKey: renderScopeKeyRef.current,
          value: resolveSnapshot(normalizedSymbol),
        };
      }

      // The pending redraw timer, scroll pause listener, clean-up flag, and last commit timestamp.
      let renderTimer: ReturnType<typeof setTimeout> | null = null;
      let iosScrollUnsubscribe: (() => void) | null = null;
      let cancelled = false;
      let lastCommittedAt = 0;

      const commitRenderSnapshot = () => {
        if (cancelled || !activeRef.current) {
          return;
        }
        const nextValue = resolveSnapshot(normalizedSymbol);
        const currentScopeKey = renderScopeKeyRef.current;
        if (
          renderSnapshotRef.current.scopeKey === currentScopeKey &&
          !hasQuoteDisplayChanged(renderSnapshotRef.current.value, nextValue)
        ) {
          return;
        }
        lastCommittedAt = Date.now();
        renderSnapshotRef.current = {
          scopeKey: currentScopeKey,
          value: nextValue,
        };
        listener();
      };

      const deferForIosScrollPause = () => {
        if (!iosScrollUnsubscribe) {
          iosScrollUnsubscribe = subscribeIosScrollPause((paused) => {
            if (!paused) {
              iosScrollUnsubscribe?.();
              iosScrollUnsubscribe = null;
              if (cancelled || !activeRef.current) {
                return;
              }
              if (isMarketOrderBurstActive()) {
                notifyAtRenderCadence();
                return;
              }
              commitRenderSnapshot();
            }
          });
        }
      };

      const shouldCommitImmediatelyDespiteBurst = (nowMs: number): boolean => {
        const latest = resolveSnapshot(normalizedSymbol);
        if (!isLiveExecutableWebsocketSnapshot(latest, nowMs)) {
          return false;
        }
        const rendered = renderSnapshotRef.current.value;
        // Never let a slow in-flight market order or rapid-tap burst defer
        // Chart Buy/Sell renders into staleness when a fresh live tick exists.
        if (!isLiveExecutableWebsocketSnapshot(rendered, nowMs)) {
          return true;
        }
        const renderedAnchor = getQuoteFreshnessAnchor(rendered);
        return renderedAnchor === undefined || nowMs - renderedAnchor >= QUOTE_BURST_DEFER_MAX_RENDER_AGE_MS;
      };

      // Called on every change. Commits immediately on the leading edge after a
      // quiet period, and arms one trailing timer for burst ticks inside the
      // cadence window so rapid updates coalesce into one trailing redraw.
      const notifyAtRenderCadence = () => {
        if (!activeRef.current || renderTimer || iosScrollUnsubscribe) {
          return;
        }

        const nowMs = Date.now();
        const burstActive = isMarketOrderBurstActive() && !shouldCommitImmediatelyDespiteBurst(nowMs);
        if (!burstActive && isIosScrollPaused()) {
          deferForIosScrollPause();
          return;
        }

        const elapsedMs =
          lastCommittedAt > 0 && nowMs >= lastCommittedAt
            ? nowMs - lastCommittedAt
            : safeRenderIntervalMs;

        if (!burstActive && (safeRenderIntervalMs <= 0 || elapsedMs >= safeRenderIntervalMs)) {
          if (deferUntilAndroidKeyboardGlideSettled(commitRenderSnapshot)) {
            return;
          }

          commitRenderSnapshot();
          return;
        }

        const delayMs = isMarketOrderBurstActive()
          ? Math.max(safeRenderIntervalMs, getMarketOrderBurstRemainingMs() + 16)
          : Math.max(1, safeRenderIntervalMs - elapsedMs);

        // Burst ticks update the in-memory snapshot synchronously; one
        // trailing notification then commits the latest value to this screen.
        renderTimer = setTimeout(() => {
          renderTimer = null;
          if (cancelled || !activeRef.current) {
            return;
          }

          if (isMarketOrderBurstActive() && !shouldCommitImmediatelyDespiteBurst(Date.now())) {
            notifyAtRenderCadence();
            return;
          }

          if (isIosScrollPaused()) {
            deferForIosScrollPause();
            return;
          }

          if (deferUntilAndroidKeyboardGlideSettled(commitRenderSnapshot)) {
            return;
          }

          commitRenderSnapshot();
        }, delayMs);

        (renderTimer as { unref?: () => void }).unref?.();
      };

      // Listen through the slow-redraw function.
      const unsubscribe = subscribeSnapshot(normalizedSymbol, notifyAtRenderCadence);

      // Clean-up: cancel a waiting timer and stop listening.
      return () => {
        cancelled = true;
        if (renderTimer) {
          clearTimeout(renderTimer);
          renderTimer = null;
        }
        if (iosScrollUnsubscribe) {
          iosScrollUnsubscribe();
          iosScrollUnsubscribe = null;
        }

        unsubscribe();
      };
    },
    [baseScopeKey, cacheNamespace, normalizedSymbol, safeRenderIntervalMs],
  );

  // Tells React what the current value is. Reads `activeRef.current` so identity
  // stays stable across visibility flips while still returning `undefined` when inactive.
  const getSnapshot = useCallback(
    () => {
      if (!activeRef.current || !cacheNamespace || !normalizedSymbol) {
        return undefined;
      }

      return safeRenderIntervalMs === 0
        ? resolveSnapshot(normalizedSymbol)
        : renderSnapshotRef.current.value;
    },
    [cacheNamespace, normalizedSymbol, safeRenderIntervalMs],
  );

  // Connect both functions to React (the same read function is used for server rendering).
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Hook that returns the newest price update time (milliseconds) among the given symbols, or 0.
 * Redraws when any of them changes. Returns 0 while inactive or when nobody is logged in.
 */
export function useLiveQuoteFreshnessAnchor(symbols: string[], active: boolean): number {
  // Current credential key, and the symbol list turned into store keys (only recalculated when the
  // list's text changes).
  const cacheNamespace = useActiveQuoteCacheNamespace();
  const runtimeGeneration = useQuoteRuntimeGeneration();
  const symbolsKey = JSON.stringify(symbols);
  const normalizedSymbols = useMemo(
    () => uniqueQuoteSymbolKeys(symbols),
    [symbolsKey],
  );

  const normalizedSymbolsKey = normalizedSymbols.join('|');

  // Listen to all the symbols, but only while active and logged in.
  const subscribe = useCallback(
    (listener: SnapshotListener) => {
      if (!active || !cacheNamespace || normalizedSymbols.length === 0) {
        return () => {};
      }

      return subscribeLiveQuoteSnapshots(normalizedSymbols, listener);
    },
    [active, cacheNamespace, normalizedSymbolsKey, runtimeGeneration],
  );

  // Read the newest update time; 0 when not listening, so a hidden screen does not redraw.
  const getSnapshot = useCallback(() => {
    if (!active || !cacheNamespace || normalizedSymbols.length === 0) {
      return 0;
    }

    return getLiveQuoteFreshnessAnchorForSymbols(normalizedSymbols);
  }, [active, cacheNamespace, normalizedSymbolsKey]);

  // Connect both functions to React.
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

// Forgets everything this file holds for the current session: all prices, listeners, waiting
// redraws, pauses, timers and latency numbers. Used on logout or account switch. The user's
// watchlist (the list of symbols) is not touched.
/**
 * Clears session-scoped quote snapshots, listeners, one-shot REST state, and
 * pending notification/cache timers without touching the user's watchlist.
 */
export const resetLiveQuoteSnapshotRuntimeState = (): void => {
  // Bump the reset counter so REST answers still on their way are thrown away.
  quoteRuntimeGeneration += 1;

  // Clear the latency diagnostics.
  resetQuoteLatencyMetrics();

  // Cancel any planned redraw.
  if (notifyAnimationFrame !== null) {
    cancelAnimationFrame(notifyAnimationFrame);
    notifyAnimationFrame = null;
  }

  if (notifyTimer) {
    clearTimeout(notifyTimer);
    notifyTimer = null;
  }
  lastBatchFlushAt = 0;

  // Cancel all pause safety timers and deferred resume callbacks.
  snapshotPauseTimers.forEach((timer) => clearTimeout(timer));
  snapshotPauseTimers.clear();
  pauseResumeListeners.clear();

  // Empty the price store, scope, continuity copy, listeners and waiting list, and set the pause
  // count and sequence counter back to zero.
  cachedOwnerStampForNamespace = null;
  cachedOwnerNamespaceString = '';
  cachedDisplayScope = { sessionKey: '', credentialKey: '' };
  snapshotsBySymbol.clear();
  pendingBackendVolumeBySymbol.clear();
  snapshotCacheScope = { sessionKey: '', credentialKey: '' };
  quoteSnapshotContinuity.clear();
  listenersBySymbol.clear();
  pendingNotifySymbols.clear();
  snapshotNotificationPauseDepth = 0;
  updateSeq = 0;

  // Notify mounted snapshot hooks so they immediately re-register into `listenersBySymbol`
  // even when `cacheNamespace` stayed unchanged (e.g. Guest Mode fail-closed startup teardown).
  runtimeResetListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // One subscriber error must never break runtime reset notifications.
    }
  });
};

// No symbol-only quote cache is restored across broker sessions.
