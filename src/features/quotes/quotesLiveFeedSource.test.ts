// =============================================================================
// FILE: quotesLiveFeedSource.test.ts
//
// What this test file protects:
// The whole live price path of the Quotes tab, from the price connection (websocket) to the rows
// on screen: which server address is used, how the app subscribes to symbols, reconnects after
// errors or silence, falls back to one-off price requests (REST) only when needed, keeps prices of
// one login session away from another, and how the Quotes screen and its speed/LIVE indicator use
// all this.
//
// How it checks: it reads many source files as text (the quotes socket service, its reconnect and
// silence rules, the tick processor, the live price store, the shared websocket hooks, the Quotes
// screen and the public demo market socket) and checks for the expected code pieces, or their
// absence. This is one long test that pins down a large, carefully tuned design.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// One test for the whole live price path; the comments below mark each part.
test('quotes tab owns the full watchlist live feed snapshot path', () => {
  const serviceSource = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const reconnectBackoffSource = readSource('src/api/ws/reconnectBackoff.ts');
  const failurePolicySource = readSource('src/api/ws/quotesSocket/quoteSocketFailurePolicy.ts');
  const tickProcessorSource = readSource('src/api/ws/quotesSocket/tickProcessor.ts');
  const queryWebsocketSource = readSource('src/query/websocket.ts');
  const liveQuotesSource = readSource('src/features/quotes/useLiveQuotes.ts');
  const quotesScreenSource = readSource('src/features/quotes/QuotesScreen.tsx');
  const publicMarketSocketSource = readSource('src/api/ws/orrnnDemoPublicMarketSocket.ts');

  // Find the "subscribe to a symbol" function in the socket service.
  const subscribeToSymbolStart = serviceSource.indexOf('public subscribeToSymbol');
  const unsubscribeStart = serviceSource.indexOf('let unsubscribed = false', subscribeToSymbolStart);
  assert.notEqual(subscribeToSymbolStart, -1);
  assert.notEqual(unsubscribeStart, -1);

  // Socket address: it comes from the logged-in broker session (never a fixed address), the
  // broker's own socket is retried instead of being blocked, and no close code counts as a login
  // failure because the price feed has no login.
  assert.match(serviceSource, /import \{ brokerApi \} from '..\/..\/brokerApi'/);
  assert.match(
    serviceSource,
    /private async resolveSocketUrlAsync\(\): Promise<\{[\s\S]*url: string;[\s\S]*identity: ActiveBrokerSessionIdentity;[\s\S]*owner: ActiveBrokerSessionOwnerStamp;[\s\S]*\}>/,
  );

  assert.doesNotMatch(serviceSource, /private failedBrokerSocketUrls: Set<string> = new Set\(\)/);
  assert.match(serviceSource, /brokerApi\.getQuoteWebSocketUrl\(\)/);
  assert.match(serviceSource, /private markBrokerSocketUnavailable\(socketUrl: string, reason: string\): boolean/);
  assert.match(serviceSource, /private shouldStayOnBrokerMarketSocket\(socketUrl: string\): boolean/);
  assert.match(serviceSource, /Retrying the selected broker market socket/);

  // Contract v3: /ws/feed has no auth, so no close code is treated as an
  // authentication failure (1008/4001/4401/4403 and pre-open 401 all retry).
  assert.doesNotMatch(serviceSource, /isQuoteSocketAuthenticationFailure|isBrokerMarketAuthFailure/);
  assert.doesNotMatch(serviceSource, /4401|4403|1008/);

  // A socket error alone must not tear the socket down or reconnect (the close event handles
  // that).
  const socketErrorStart = serviceSource.indexOf('socket.onerror = () =>');
  const socketErrorEnd = serviceSource.indexOf('\n      };', socketErrorStart);
  assert.notEqual(socketErrorStart, -1);
  assert.notEqual(socketErrorEnd, -1);
  const socketErrorSource = serviceSource.slice(socketErrorStart, socketErrorEnd);
  assert.doesNotMatch(
    socketErrorSource,
    /markBrokerSocketUnavailable|teardownSocket|attemptReconnect/,
  );

  // Without a logged-in session the socket does not start and there is no public fallback.
  // Addresses are hidden in logs.
  assert.match(
    serviceSource,
    /const capture = captureActiveBrokerSession\(\);[\s\S]*const owner = captureActiveBrokerSessionOwnerStamp\(\);[\s\S]*if \(!capture \|\| !owner\) \{[\s\S]*this\.pendingBrokerMarketBlockReason = 'logged_out';[\s\S]*throw new Error\('No active broker session is available\.'\)/,
  );

  assert.match(serviceSource, /Market data requires a logged-in broker session\. Skipping public feed fallback/);
  assert.match(serviceSource, /redactMarketSocketUrl\(socketUrl\)/);

  // Message formats for subscribing and unsubscribing prices and candles (chart bars).
  assert.match(serviceSource, /createTickChannel = \(symbol: string\): string => `ticks\.\$\{symbol\}`/);
  assert.match(serviceSource, /type: 'subscribe', symbols: subscribeSymbols/);
  assert.match(serviceSource, /type: 'unsubscribe', symbols: unsubscribeSymbols/);
  assert.match(serviceSource, /buildFeedCandleSubscriptionMessages\('subscribe'/);
  assert.match(serviceSource, /buildFeedCandleSubscriptionMessages\('unsubscribe'/);
  assert.doesNotMatch(serviceSource, /DEFAULT_QUOTES_WS_URL|EXPO_PUBLIC_QUOTES_WS_URL/);

  // The socket only accepts ticks that pass the stream checks and belong to the current session;
  // it also follows the app going to the background and back.
  assert.match(serviceSource, /this\.openResolvedSocket\(resolved\)/);
  assert.match(serviceSource, /isActiveBrokerSessionOwnerStampCurrent\(owner\)/);
  assert.match(
    serviceSource,
    /public acceptNormalizedTick\([\s\S]*evaluateQuoteStreamTick\([\s\S]*this\.lastAcceptedTickBySymbol\.set/,
  );

  assert.match(serviceSource, /AppState\.addEventListener\('change'/);

  // Reconnect timing: a growing, random wait (from 750 ms up to 5 s), a 10 s cool-down, 8 s of
  // silence greys the prices, 60 s of silence reconnects, a check every 3 s, and a 2.5 s pause
  // while the user is tapping.
  assert.match(serviceSource, /resolveNextReconnectAttempt\(\{[\s\S]*currentAttempt: this\.reconnectAttempts/);
  assert.match(reconnectBackoffSource, /const upperBound = Math\.min\(safeCap, safeBase \* 2 \*\* safeAttempt\)/);
  assert.match(reconnectBackoffSource, /return Math\.floor\(sample \* upperBound\)/);
  assert.match(serviceSource, /const QUOTE_WS_RECONNECT_BASE_DELAY_MS = 750/);
  assert.match(serviceSource, /const QUOTE_WS_RECONNECT_MAX_DELAY_MS = 5_000/);
  assert.match(serviceSource, /const QUOTE_WS_RECONNECT_COOLDOWN_MS = 10_000/);
  assert.match(failurePolicySource, /export const QUOTE_WS_SILENT_STALE_MS = 8_000/);
  assert.match(failurePolicySource, /export const QUOTE_WS_SILENT_RECONNECT_MS = 60_000/);
  assert.match(serviceSource, /const QUOTE_WS_WATCHDOG_INTERVAL_MS = 3_000/);
  assert.match(serviceSource, /const QUOTE_WS_INTERACTION_RECONNECT_DEFER_MS = 2_500/);

  // Every received tick is reported to the feed health monitor as a live (websocket) tick.
  assert.match(
    serviceSource,
    /reportFeedLocalTick\(identity, \{[\s\S]*receivedAt,[\s\S]*transport: 'websocket'/,
  );

  // The "pause reconnect while tapping" feature: it can be started and ended, and any reconnect
  // waits at least until the pause ends.
  assert.match(serviceSource, /private reconnectDeferredUntil = 0/);
  assert.match(serviceSource, /public deferReconnectForInteraction\(durationMs = QUOTE_WS_INTERACTION_RECONNECT_DEFER_MS\): void \{/);
  assert.match(serviceSource, /public resumeReconnectAfterInteraction\(\): void \{[\s\S]*this\.reconnectDeferredUntil = 0;[\s\S]*this\.clearReconnectTimer\(\);[\s\S]*this\.connect\(\);/);
  assert.match(serviceSource, /private getInteractionReconnectDelay\(now = Date\.now\(\)\): number \{/);
  assert.match(serviceSource, /const deferredMs = this\.getInteractionReconnectDelay\(\);[\s\S]*this\.scheduleReconnect\(deferredMs\);[\s\S]*return;/);
  assert.match(serviceSource, /const resolvedDelayMs = Math\.max\(delayMs, this\.getInteractionReconnectDelay\(\)\)/);
  assert.match(reconnectBackoffSource, /Math\.min\([\s\S]*capMs[\s\S]*\)/);

  // The silence rule decides what to do; reconnecting happens quietly only when the market is
  // open.
  // Silence: 8 s greys prices (socket kept), 60 s + open market reconnects.
  assert.match(serviceSource, /const action = decideQuoteSocketSilenceAction\(silentFor\)/);
  assert.doesNotMatch(serviceSource, /Silent TCP drop detected|'silent after open'/);
  assert.match(
    serviceSource,
    /No frames for[\s\S]*while the market is open\. Reconnecting\.[\s\S]*this\.triggerInvisibleReconnect\(\)/,
  );

  // The socket address starts empty and is only filled from the broker session.
  const eagerUrlIndex = serviceSource.indexOf("private url = ''");
  assert.ok(eagerUrlIndex > -1, 'quote socket URL should start empty and resolve from the authenticated broker session');

  // Subscribing adds the listener, updates the per-symbol user counts and then syncs the server
  // subscription once, instead of sending a message for every listener.
  const subscribeToSymbolSource = serviceSource.slice(subscribeToSymbolStart, unsubscribeStart);
  assert.match(
    subscribeToSymbolSource,
    /for \(const key of listenerKeys\) \{[\s\S]*bucket\.add\(listener\);[\s\S]*this\.symbolConsumerCounts = applyQuoteSubscriptionDelta/,
  );

  assert.match(subscribeToSymbolSource, /this\.symbolConsumerCounts = applyQuoteSubscriptionDelta/);
  assert.match(subscribeToSymbolSource, /this\.syncActiveSymbols\(\)/);
  assert.doesNotMatch(subscribeToSymbolSource, /this\.send\(\{ type: 'subscribe', symbols: transportSymbols \}\)/);

  // A tick reaches listeners under every name of its symbol (requested name, cleaned name,
  // broker's raw name), each listener only once.
  assert.match(
    serviceSource,
    /public emitSymbolTick\(symbol: string, tick: QuoteTickEvent\): void \{[\s\S]*const listenerKeys = new Set\(\[[\s\S]*resolveQuoteListenerKeys\(symbol\)[\s\S]*resolveQuoteListenerKeys\(tick\.symbol\)[\s\S]*tick\.rawSymbol \? resolveQuoteListenerKeys\(tick\.rawSymbol\) : \[\][\s\S]*const listeners = new Set<SymbolTickListener>\(\)/,
  );

  assert.match(tickProcessorSource, /bridge\.emitSymbolTick\(normalizedUpdate\.rawSymbol \|\| normalizedUpdate\.symbol, tickEvent\)/);
  assert.doesNotMatch(tickProcessorSource, /if \(normalizedUpdate\.rawSymbol !== normalizedUpdate\.symbol\) \{[\s\S]*bridge\.emitSymbolTick\(normalizedUpdate\.symbol, tickEvent\)/);

  // The tick processor keeps the broker's raw symbol name, marks ticks as live, and drops ticks
  // the socket rejects.
  assert.match(tickProcessorSource, /const tickEvent: QuoteTickEvent = \{[\s\S]*rawSymbol: normalizedUpdate\.rawSymbol/);
  assert.match(tickProcessorSource, /transport: 'websocket'/);
  assert.match(tickProcessorSource, /bridge\.acceptNormalizedTick\?\.\(raw, normalized\.update, receivedAt\) === false/);

  // The live price store and the websocket hooks check the current session before using data.
  assert.match(
    liveQuotesSource,
    /captureActiveBrokerSession,[\s\S]*captureActiveBrokerSessionOwnerStamp,[\s\S]*isActiveBrokerSessionCurrent,[\s\S]*isActiveBrokerSessionOwnerStampCurrent/,
  );

  assert.match(
    queryWebsocketSource,
    /captureActiveBrokerSession,[\s\S]*captureActiveBrokerSessionOwnerStamp,[\s\S]*getActiveBrokerSessionProvenance,[\s\S]*isActiveBrokerSessionOwnerStampCurrent,[\s\S]*isActiveBrokerSessionProvenanceCurrent/,
  );

  // Shared websocket hooks: price saves are only committed for the session that started them, and
  // one-off price requests are skipped when a live tick arrived in the last 2 seconds.
  assert.match(queryWebsocketSource, /const activeSession = useActiveBrokerQuerySession\(\)/);
  assert.match(queryWebsocketSource, /scheduledCommitProvenanceRef/);
  assert.match(queryWebsocketSource, /scheduleQuoteCommit\(effectProvenance\)/);
  assert.match(queryWebsocketSource, /scheduleCommit\(effectProvenance\)/);
  assert.match(queryWebsocketSource, /commitQuoteSnapshotIfSessionCurrent\(scheduledProvenance/);
  assert.match(queryWebsocketSource, /const LIVE_SYMBOL_REST_DIRECT_TICK_SUPPRESS_MS = 2_000/);
  assert.match(queryWebsocketSource, /const hasRecentDirectSymbolTick = \(entry: RestQuoteFallbackEntry/);
  assert.match(queryWebsocketSource, /if \(hasObservedDirectSymbolTick\(entry\)\) \{[\s\S]*return 'resolved';/);

  // A one-off price request stops when logged out, retries when it got nothing, and only publishes
  // when the session and generation are still current and no live tick came in meanwhile.
  assert.match(
    queryWebsocketSource,
    /const sessionCapture = captureActiveBrokerSession\(\);[\s\S]*if \(!sessionCapture\) \{[\s\S]*return 'stop';[\s\S]*\}[\s\S]*const owner = captureActiveBrokerSessionOwnerStamp\(\);[\s\S]*if \(!owner\) \{[\s\S]*return 'stop';/,
  );

  assert.match(
    queryWebsocketSource,
    /if \(!selectedTick\) \{[\s\S]*return 'retry';[\s\S]*\}[\s\S]*requestGeneration !== liveQuoteRuntimeGeneration[\s\S]*!isActiveBrokerSessionOwnerStampCurrent\(owner\)[\s\S]*hasRecentDirectSymbolTick\(entry\)[\s\S]*publishQuoteTickToSharedStores\(selectedTick\)/,
  );

  // The single-symbol hook remembers when the last live tick came, so the one-off request knows to
  // stay quiet.
  assert.match(queryWebsocketSource, /directTickAnchors: Map<LiveSymbolQuoteListener, LiveSymbolDirectTickAnchor>/);
  assert.match(queryWebsocketSource, /const subscribeLiveSymbolRestQuoteFallback = \([\s\S]*getDirectTickAt\?: LiveSymbolDirectTickAnchor/);
  assert.match(queryWebsocketSource, /const wsListener: LiveSymbolQuoteListener = \(tick\) => \{[\s\S]*directQuoteTickAtRef\.current = Date\.now\(\);[\s\S]*transport: 'websocket'/);
  assert.match(queryWebsocketSource, /const restListener: LiveSymbolQuoteListener = applyQuoteTick/);
  assert.match(queryWebsocketSource, /subscribeLiveSymbolRestQuoteFallback\([\s\S]*\(\) => directQuoteTickAtRef\.current/);

  // Live price store: symbol keys are unique, a tick can notify at once or grouped, and the
  // single-symbol subscription uses the public demo socket or the normal one.
  assert.match(liveQuotesSource, /const uniqueQuoteSymbolKeys = \(symbols: string\[\]\): string\[\] =>\s*Array\.from\(new Set\(symbols\.flatMap\(getSnapshotKeys\)\)\)/);
  assert.match(liveQuotesSource, /const notifySymbolImmediately = \(symbol: string\): void => \{[\s\S]*pendingNotifySymbols\.delete\(symbol\);[\s\S]*notifySymbol\(symbol\);[\s\S]*\}/);
  assert.match(liveQuotesSource, /export const ingestLiveQuoteTick = \(tick: QuoteTickEvent, notifyImmediately = true\): void =>/);
  assert.match(liveQuotesSource, /scheduleSymbolNotification\(scopedKey, notifyImmediately\)/);
  assert.match(liveQuotesSource, /export function useLiveQuoteSubscription\(symbol: string, active: boolean\): void \{[\s\S]*const socket = cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE[\s\S]*socket\.subscribeToSymbol\(symbol, \(tick\) => \{[\s\S]*transport: tick\.transport \?\? 'websocket'/);

  // The watchlist hook: subscribes every symbol on the right socket, removes all subscriptions on
  // cleanup, saves each tick at once, repairs missing prices with one-off requests only when
  // allowed, and does not use the old global tick listener.
  const watchlistHookStart = liveQuotesSource.indexOf('export function useWatchlistLiveQuotes');
  const snapshotHookStart = liveQuotesSource.indexOf('export function useLiveQuoteSnapshot', watchlistHookStart);
  assert.notEqual(watchlistHookStart, -1);
  assert.notEqual(snapshotHookStart, -1);
  const watchlistHookSource = liveQuotesSource.slice(watchlistHookStart, snapshotHookStart);
  assert.match(watchlistHookSource, /const subscriptionSymbols = useMemo\(/);
  assert.match(
    watchlistHookSource,
    /cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE\) \{[\s\S]*orrnnDemoPublicMarketSocket\.subscribeToSymbols\([\s\S]*subscriptionSymbols,[\s\S]*listener/,
  );

  assert.match(
    watchlistHookSource,
    /subscriptionSymbols\.map\(\(symbol\) =>[\s\S]*quotesWsService\.subscribeToSymbol\(symbol, listener\)/,
  );

  assert.match(watchlistHookSource, /unsubscribers\.forEach\(\(unsubscribe\) => unsubscribe\(\)\)/);
  assert.match(watchlistHookSource, /ingestLiveQuoteTick\(\{ \.\.\.tick, transport: tick\.transport \?\? 'websocket' \}, true\)/);
  assert.match(watchlistHookSource, /useRestQuoteSnapshotRepair\([\s\S]*normalizedSymbols,[\s\S]*cacheNamespace === ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE[\s\S]*false[\s\S]*options\?\.restFallbackActive \?\? active,[\s\S]*cacheNamespace/);
  assert.match(watchlistHookSource, /return active && cacheNamespace \? subscriptionSymbols : \[\]/);
  assert.doesNotMatch(watchlistHookSource, /addTickListener/);

  // Screens can subscribe to price changes of several symbols, and ask for the newest "price time"
  // of a group of symbols.
  assert.match(liveQuotesSource, /export const subscribeLiveQuoteSnapshots = \(/);
  assert.match(
    liveQuotesSource,
    /subscribeLiveQuoteSnapshots[\s\S]*uniqueQuoteSymbolKeys\(symbols\)[\s\S]*subscribeSnapshot\(symbol, listener\)/,
  );

  assert.match(liveQuotesSource, /export const getLiveQuoteFreshnessAnchorForSymbols = \(symbols: string\[\]\): number =>/);
  assert.match(
    liveQuotesSource,
    /getLiveQuoteFreshnessAnchorForSymbols[\s\S]*hasDisplayableLiveQuotePrice\(snapshot\)[\s\S]*getQuoteFreshnessAnchor\(snapshot\)/,
  );

  assert.match(liveQuotesSource, /export function useLiveQuoteFreshnessAnchor\(symbols: string\[\], active: boolean\): number \{/);
  assert.match(
    liveQuotesSource,
    /useLiveQuoteFreshnessAnchor[\s\S]*return subscribeLiveQuoteSnapshots\(normalizedSymbols, listener\)[\s\S]*return getLiveQuoteFreshnessAnchorForSymbols\(normalizedSymbols\)/,
  );

  // One-off price requests: only with a logged-in session, results are dropped if the session
  // changed, and only for symbols whose price is older than 2 seconds.
  assert.match(liveQuotesSource, /apiClient\(`\/quotes\?symbols=\$\{symbolsQuery\}`\)/);
  assert.match(
    liveQuotesSource,
    /const sessionCapture = captureActiveBrokerSession\(\);[\s\S]*const requestOwner = captureActiveBrokerSessionOwnerStamp\(\);[\s\S]*if \(!sessionCapture \|\| !requestOwner\) \{[\s\S]*return;/,
  );

  assert.match(liveQuotesSource, /!isActiveBrokerSessionOwnerStampCurrent\(requestOwner\)/);
  assert.match(liveQuotesSource, /asQuoteSnapshotArray\(payload\)\.forEach/);
  assert.match(liveQuotesSource, /const QUOTE_REST_SNAPSHOT_STALE_MS = 2_000/);
  assert.match(liveQuotesSource, /const needsRestQuoteSnapshot = \(symbol: string, now = Date\.now\(\)\): boolean =>/);
  assert.match(liveQuotesSource, /const freshnessAnchor = getQuoteFreshnessAnchor\(snapshot\)/);
  assert.match(liveQuotesSource, /const symbolsNeedingFallback = symbols\.filter\(\(symbol\) => needsRestQuoteSnapshot\(symbol\)\)/);
  assert.match(liveQuotesSource, /await fetchRestQuoteSnapshots\(symbolsNeedingFallback, requestGeneration\)/);

  // A symbol with a fresh price still takes the volume from a one-off request, so "Vol: --" does
  // not linger when the screen opens.
  // Volume backfill: the REST /quotes snapshot is the lone volume source, so a
  // fresh-priced symbol must still adopt its volume (no "Vol: --" lag on open)
  // instead of dropping the whole payload behind the price-freshness guard.
  assert.match(
    liveQuotesSource,
    /if \(isRestQuotePriceStale\(symbol\)\) \{[\s\S]*ingestRestQuoteSnapshot\(symbol, snapshot\)[\s\S]*\} else \{[\s\S]*ingestRestQuoteVolumeOnly\(symbol, snapshot\)/,
  );

  assert.match(liveQuotesSource, /const ingestRestQuoteVolumeOnly = \(requestedSymbol: string, payload: unknown\): void =>/);
  assert.match(liveQuotesSource, /return !hasBackendQuoteVolume\(resolveSnapshot\(symbol\)\)/);

  // No requests without login, no repeating timers, no mock prices, and one-off prices are never
  // tradable.
  assert.doesNotMatch(liveQuotesSource, /skipAuth: true/);
  assert.doesNotMatch(liveQuotesSource, /QUOTE_REST_SNAPSHOT_POLL_MS|setInterval\s*\(/);
  assert.doesNotMatch(queryWebsocketSource, /setInterval\s*\(/);
  assert.doesNotMatch(queryWebsocketSource, /quotes as mockQuotes/);
  assert.match(liveQuotesSource, /transport: 'rest_snapshot'[\s\S]*tradable: false/);

  // Notifications are grouped every 16 ms (about one frame) and can be paused; while paused,
  // changed symbols are remembered and sent later.
  assert.match(liveQuotesSource, /WATCHLIST_QUOTE_NOTIFY_INTERVAL_MS = 16/);
  assert.match(liveQuotesSource, /let snapshotNotificationPauseDepth = 0/);
  assert.match(liveQuotesSource, /export const areLiveQuoteSnapshotNotificationsPaused = \(\): boolean =>/);
  assert.match(liveQuotesSource, /export const pauseLiveQuoteSnapshotNotifications = \(/);
  assert.match(liveQuotesSource, /if \(snapshotNotificationPauseDepth > 0\) \{[\s\S]*pendingNotifySymbols\.add\(symbol\);[\s\S]*return;[\s\S]*\}/);
  assert.match(liveQuotesSource, /cancelled \|\| areLiveQuoteSnapshotNotificationsPaused\(\)/);

  // Stored prices are keyed by the session (namespace, credential generation and identity) and
  // kept only in memory, never saved to the phone.
  // Quote display caches are bound to the immutable session namespace and are
  // memory-only; a symbol-only persisted cache could leak broker A into B.
  assert.match(
    liveQuotesSource,
    /captureActiveBrokerSessionOwnerStamp\(\)[\s\S]*owner\.cacheNamespace,[\s\S]*owner\.credentialGeneration,[\s\S]*owner\.credentialIdentity/,
  );

  assert.match(liveQuotesSource, /const scopeQuoteSnapshotKey = \(symbolKey: string\): string =>/);
  assert.doesNotMatch(liveQuotesSource, /AsyncStorage|QUOTE_VOLUME_CACHE_STORAGE_KEY|loadVolumeCache/);

  // Quotes screen rows: volume display, row heights, real measured row positions, the row layout,
  // and no "Last" price.
  assert.match(quotesScreenSource, /volumeLabel\(item\.volume \?\? item\.cachedVolume\)/);
  assert.match(quotesScreenSource, /const QUOTE_ROW_HEIGHT = 88/);
  assert.match(quotesScreenSource, /const QUOTE_ROW_SIMPLE_HEIGHT = 64/);

  // Inline metadata and enlarged text can also grow; real measured offsets avoid clipping.
  assert.doesNotMatch(quotesScreenSource, /getItemLayout=|const getQuoteItemLayout/);
  assert.match(quotesScreenSource, /layout=\{quoteCardLayout\}/);
  assert.doesNotMatch(quotesScreenSource, /const rawLastPrice = item\.close \?\? item\.last/);
  assert.doesNotMatch(quotesScreenSource, /\{t\('Last'\)\}:/);

  // When the Quotes feed is on, which symbols it subscribes, and that one-off price repair needs a
  // login.
  assert.match(quotesScreenSource, /const quoteStickyFeedActive = quoteCatalogActive && \(isLoggedIn \|\| isPublicDemoMarket\)/);
  assert.doesNotMatch(quotesScreenSource, /useFeedStatusActiveSymbols/);
  assert.match(quotesScreenSource, /const feedAwareSymbols = apiSymbols/);
  assert.match(quotesScreenSource, /quotesWsService\.setSubscriptions\(quoteFeedSymbols\)/);
  assert.doesNotMatch(quotesScreenSource, /reportFeedLocalTick/);
  assert.doesNotMatch(quotesScreenSource, /quotesWsService\.addTickListener\(/);
  assert.match(
    quotesScreenSource,
    /useWatchlistLiveQuotes\(quoteFeedSymbols, quoteStickyFeedActive, \{[\s\S]*restFallbackActive: quoteRestFallbackActive,[\s\S]*\}\)/,
  );

  assert.match(quotesScreenSource, /const quoteRestFallbackActive = quoteCatalogActive && isLoggedIn/);

  // Opening a symbol sheet pauses price notifications and reconnects, and releases them later.
  assert.match(quotesScreenSource, /pauseLiveQuoteSnapshotNotifications/);
  assert.match(quotesScreenSource, /quotesWsService\.deferReconnectForInteraction\?\.\(durationMs\)/);
  assert.match(quotesScreenSource, /quotesWsService\.resumeReconnectAfterInteraction\?\.\(\)/);
  assert.match(quotesScreenSource, /pauseQuoteSheetFeed\(routeChange \? QUOTE_SHEET_ROUTE_FEED_PAUSE_MS : QUOTE_SHEET_OPTION_FEED_PAUSE_MS\)/);
  assert.match(quotesScreenSource, /const handleSymbolPressIn = useCallback\([\s\S]*pauseQuoteSheetFeed\(\)/);

  // Only visible rows subscribe; hidden rows read the current price once instead of following
  // every tick.
  assert.match(quotesScreenSource, /liveUpdatesActive=\{isQuoteRowLive\(quoteStickyFeedActive, sym, index, visibleQuoteSymbols\)\}/);
  assert.match(
    quotesScreenSource,
    /const observedLiveItem = useLiveQuoteSnapshot\(liveSymbol, liveUpdatesActive\);[\s\S]*const liveItem =[\s\S]*observedLiveItem \?\?[\s\S]*\(!liveUpdatesActive \? getCurrentLiveQuoteSnapshot\(liveSymbol\) : undefined\)/,
  );

  assert.doesNotMatch(
    quotesScreenSource,
    /useLiveQuoteSnapshot\(liveSymbol, true\)/,
    'display continuity must not re-enable hidden per-tick row subscriptions',
  );

  // The speed counter and the rows get the same feed health status, and the short status label is
  // worked out from it.
  assert.match(quotesScreenSource, /<TickCounter[\s\S]*active=\{quoteStickyFeedActive\}[\s\S]*symbols=\{quoteFeedSymbols\}/);
  assert.match(
    quotesScreenSource,
    /const quoteFeedHealthStatus: FeedHealthStatus = isPublicDemoMarket[\s\S]*publicMarketStatus === 'live'[\s\S]*: scopedFeedHealth\.status/,
  );

  assert.match(
    quotesScreenSource,
    /<QuoteCard[\s\S]*feedHealthStatus=\{quoteFeedHealthStatus\}/,
  );

  assert.match(
    quotesScreenSource,
    /<TickCounter[\s\S]*feedHealthStatus=\{quoteFeedHealthStatus\}/,
  );

  assert.match(
    quotesScreenSource,
    /resolveCompactFeedStatusLabel\(feedHealthStatus, false\)/,
  );

  assert.match(
    quotesScreenSource,
    /const statusLabel = resolveCompactFeedStatusLabel\(feedHealthStatus, hasFreshFeed\)/,
  );

  // Old state flags and old pause features must not come back.
  assert.match(quotesScreenSource, /areLiveQuoteSnapshotNotificationsPaused\(\)/);
  assert.doesNotMatch(quotesScreenSource, /quotesActionSheetOpen|quoteSheetTouchPending|quoteSheetInteractionBusy|quoteVisibleFeedActive/);
  assert.doesNotMatch(quotesScreenSource, /const quoteFeedActive\s*=/);
  assert.doesNotMatch(quotesScreenSource, /useSidebarQuoteFeedPaused|SIDEBAR_QUOTE_FEED_PAUSE/);

  // Speed counter: samples every 250 ms over a 1 s window, counts only ticks accepted by the LIVE
  // proof rules, shows 0 unless the feed is proven live, and resets when the login changes.
  assert.match(quotesScreenSource, /const QUOTE_SPEED_SAMPLE_INTERVAL_MS = 250/);
  assert.match(quotesScreenSource, /const QUOTE_SPEED_WINDOW_MS = 1_000/);
  assert.match(quotesScreenSource, /const trackedSymbols = useMemo\([\s\S]*normalizeQuoteSymbolKey/);
  assert.match(quotesScreenSource, /const tickTimesRef = useRef<number\[\]>\(\[\]\)/);
  assert.match(
    quotesScreenSource,
    /advanceQuoteLiveProof\([\s\S]*trackedSymbolSet,[\s\S]*LIVE_SYMBOL_STALE_MS/,
  );

  assert.match(
    quotesScreenSource,
    /if \(result\.accepted\) \{[\s\S]*tickTimesRef\.current\.push\(result\.state\.lastQualifyingTickAt\)/,
  );

  assert.match(quotesScreenSource, /const socket = publicDemoMarket[\s\S]*orrnnDemoPublicMarketSocket[\s\S]*quotesWsService[\s\S]*socket\.subscribeToSymbol\(symbol, listener\)/);
  assert.match(quotesScreenSource, /unsubscribers\.forEach\(\(unsubscribe\) => unsubscribe\(\)\)/);

  // The speed counter does not use the old global tick listener.
  const tickCounterSource = quotesScreenSource.slice(quotesScreenSource.indexOf('function TickCounter'));
  assert.doesNotMatch(tickCounterSource, /quotesWsService\.addTickListener\(listener\)/);
  assert.doesNotMatch(tickCounterSource, /quotesWsService\.removeTickListener\(listener\)/);
  assert.match(quotesScreenSource, /Date\.now\(\) - QUOTE_SPEED_WINDOW_MS/);
  assert.match(
    quotesScreenSource,
    /setTps\(hasSustainedFeed \? Math\.max\(0, tickTimesRef\.current\.length\) : 0\)/,
  );

  assert.match(quotesScreenSource, /hasFreshSustainedQuoteLiveProof\(/);
  assert.match(
    quotesScreenSource,
    /const quoteLiveProofGenerationKey = useActiveBrokerCredentialScopeKey\(\)/,
  );

  assert.match(
    quotesScreenSource,
    /generationKey=\{quoteLiveProofGenerationKey\}/,
  );

  // Old counting methods must not come back.
  assert.doesNotMatch(quotesScreenSource, /lastTickAtRef/);
  assert.doesNotMatch(quotesScreenSource, /snapshotTimesRef|latestSnapshotAtRef|visibleUpdateCount/);
  assert.doesNotMatch(quotesScreenSource, /lastSampledStateTicks|stateTickDelta|useTradingState\.getState\(\)\.tickCount/);
  assert.doesNotMatch(quotesScreenSource, /useLiveQuoteSubscription\(liveSymbol, feedActive\)/);

  // Public demo market socket: opened through the safe socket factory, never sends login tokens,
  // subscribes prices and candles, retries with a growing wait up to 30 s, drops data of an old
  // broker context, and follows app state and settings changes.
  // Opened through the Origin-safe factory (see src/api/ws/feedWebSocket.ts).
  assert.match(publicMarketSocketSource, /createFeedWebSocket\(socketUrl, Platform\.OS\)/);
  const publicCoreSource = readSource('src/api/ws/publicMarketSocketCore.ts');
  assert.match(publicCoreSource, /getOrrnnDemoPublicQuotePayloads\(payload\)/);
  assert.match(publicCoreSource, /normalizeQuoteTickPayload\([\s\S]*this\.instrumentMetadata\.get\(raw\)/);
  assert.doesNotMatch(publicCoreSource, /Authorization|accessToken|refreshToken|feedToken/);
  assert.match(publicCoreSource, /type: 'subscribe', symbols/);
  assert.match(publicCoreSource, /candleChannel\(demand\.symbol, demand\.tf\)/);
  assert.match(publicCoreSource, /getOrrnnDemoPublicCandles\(demand\.symbol, demand\.tf, 3/);
  assert.match(publicCoreSource, /Math\.min\(30000, 750 \* 2 \*\* this\.retries/);
  assert.match(publicCoreSource, /isPublicBrokerContextCurrent\(context\)/);
  assert.match(publicCoreSource, /resetQuoteMarketData\(\)/);
  assert.match(publicMarketSocketSource, /AppState\.addEventListener\('change'/);
  assert.match(publicMarketSocketSource, /useUserPreferences\.subscribe\(\(state, previous\) =>/);
});
