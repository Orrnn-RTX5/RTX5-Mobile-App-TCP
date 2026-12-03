/**
 * ============================================================================
 * TEST FILE: socketLifecycleIntegritySource.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It checks the "life cycle" rules of the app's sockets: what happens when
 *   the app goes to the background and comes back, when a socket closes,
 *   when the login token is refreshed, and when no screen needs prices for a
 *   moment. The sockets checked are the trading socket (BrokerRealtimeService),
 *   the account socket, the old general socket, the candle socket and the
 *   live price (quote) socket.
 *
 * HOW THIS KIND OF TEST WORKS (IMPORTANT)
 *   These tests do NOT run the socket code. They read other source files as
 *   plain text and check that text with regular expressions (search
 *   patterns). Sockets need a real phone and a real server, so this is a
 *   cheap way to make sure that important lines are still there and that
 *   forbidden lines did not come back.
 *   Because of this, the code AND the comments in the checked files must
 *   keep the checked patterns. A comment that repeats a forbidden name can
 *   break a test, and a comment placed between two lines that must follow
 *   each other closely can break a test too.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "readSource(path)" reads one file of the project as text
 *   - "assert.match(text, pattern)" means: the text MUST contain the pattern
 *   - "assert.doesNotMatch(text, pattern)" means: the text must NOT contain it
 *   - "text.slice(start, end)" cuts out one part of a file (for example one
 *     method), so a check can look at that part only
 *   - "indexOf" finds where a piece of text starts (-1 means not found)
 *   - inside a pattern, a backslash before a sign means "this exact sign",
 *     and the part that matches "any text" lets other lines sit in between
 */

// Node's built-in tools: "assert" compares values, "readFileSync" reads a
// file, "resolve" builds a full path, "test" registers one test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads one project file (path from the project root) as plain text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// RULE: when the app goes to the background, every socket except the price
// socket is paused. When it comes back, the login is checked FIRST, then the
// sockets continue, and only then is the account data loaded again.
test('background lifecycle suspends every non-quote socket before foreground validation', () => {
  // The main app layout file wires the app life cycle to the sockets.
  const layout = readSource('app/_layout.tsx');

  // Each of the four sockets is paused there.
  assert.match(layout, /brokerRealtimeService\.suspend\(\)/);
  assert.match(layout, /accountWsService\.suspend\(\)/);
  assert.match(layout, /candlesWsService\.suspend\(\)/);
  assert.match(layout, /wsService\.suspend\(\)/);

  // The recovery is given: a "still the current session?" check, a token
  // check, and a reload of the account data for that session.
  assert.match(layout, /isCurrent: \(identity\) => isActiveBrokerSessionCurrent\(identity\)/);
  assert.match(layout, /validate: \(\) => brokerApi\.getValidAccessToken\(false\)/);
  assert.match(layout, /refresh: \(identity\) => bootstrapApp\(\{ accountLogin: identity\.accountLogin \}\)/);

  // The layout listens to network changes and stops listening on clean-up.
  assert.match(layout, /NetInfo\.addEventListener/);
  assert.match(layout, /unsubscribeNetwork\(\)/);

  // In the recovery file the order must be: token check, then continue the
  // sockets, then reload the data. Each search starts after the one before.
  const recovery = readSource('src/services/foregroundSessionRecovery.ts');
  const validated = recovery.indexOf('if (!token) throw');
  const resume = recovery.indexOf('options.resume()', validated);
  const refresh = recovery.indexOf('options.refresh(identity)', resume);

  // All three were found, and in this order.
  assert.ok(validated > -1 && resume > validated && refresh > resume);
});

// RULE: a pause (background) keeps what the user asked for and the data on
// screen. Only a full stop (logout) throws everything away.
test('socket suspension preserves demand and caches while disconnect keeps logout teardown', () => {
  // The four socket files, read as text.
  const sources = [
    readSource('src/api/ws/BrokerRealtimeService.ts'),
    readSource('src/api/ws/accountSocket.ts'),
    readSource('src/api/ws/socket.ts'),
    readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts'),
  ];

  // Every socket has a pause and a continue method, and starts paused only when
  // the app is explicitly in the background at the moment the socket object is created.
  for (const source of sources) {
    assert.match(source, /suspend\(\): void/);
    assert.match(source, /resume\(\): void/);
    assert.match(source, /private isSuspended = AppState\.currentState === 'background'/);
  }

  // Candle socket: the pause method (the text from its start up to the
  // continue method) must not empty the subscriptions, the candle cache or
  // the engine link. The full stop method must empty the first two.
  const candles = sources[3];
  const candleSuspend = candles.slice(candles.indexOf('public suspend()'), candles.indexOf('public resume()'));
  assert.doesNotMatch(candleSuspend, /subscriptions\.clear|candleCache = \[\]|engineUnsubscribe/);
  assert.match(candles, /public disconnect\(\): void \{[\s\S]*subscriptions\.clear\(\)[\s\S]*candleCache = \[\]/);

  // Account socket: the pause method must not empty the positions or the
  // account numbers.
  const account = sources[1];
  const accountSuspend = account.slice(account.indexOf('public suspend()'), account.indexOf('public resume()'));
  assert.doesNotMatch(accountSuspend, /clearPositions|resetMetrics/);

  // Old general socket: the pause method must not forget the channel list.
  const legacy = sources[2];
  const legacySuspend = legacy.slice(legacy.indexOf('public suspend()'), legacy.indexOf('public resume()'));
  assert.doesNotMatch(legacySuspend, /activeSubscriptions\.clear/);
});

// RULE: the trading and candle sockets wait a random, growing, capped time
// before a retry (full jitter), and they only forget old failures after the
// connection has proved healthy, never just because the socket opened.
test('broker realtime and candles use capped full jitter and do not reset on TCP open', () => {
  // The two socket files, read as text.
  const broker = readSource('src/api/ws/BrokerRealtimeService.ts');
  const candles = readSource('src/domain/candles/ws/candlesSocket/CandlesWebSocketService.ts');

  // Both files must have each of these pieces.
  for (const source of [broker, candles]) {
    // The shared retry wait helper.
    assert.match(source, /resolveFullJitterBackoffMs\(\{/);

    // A timer that checks if the connection stayed up long enough.
    assert.match(source, /startStableConnectionTimer\(socket, identity\)/);

    // The shared "is the connection really healthy?" helper.
    assert.match(source, /hasStableConnectionSucceeded\(\{/);

    // A counter of good messages since the socket opened.
    assert.match(source, /acceptedPayloadCount \+= 1/);

    // A step that marks the connection as healthy.
    assert.match(source, /markConnectionHealthy\(\)/);

    // The open handler (the text from it up to the message handler) must
    // NOT set the retry counter back to zero.
    const onOpen = source.slice(source.indexOf('socket.onopen ='), source.indexOf('socket.onmessage ='));
    assert.doesNotMatch(onOpen, /reconnectAttempts = 0/);
  }

  // In both files a message is first checked, and only an accepted message
  // can mark the connection as healthy.
  assert.match(broker, /const accepted = this\.handleMessage[\s\S]*if \(accepted\) \{[\s\S]*this\.markConnectionHealthy\(\)/);
  assert.match(candles, /const accepted = this\.handlePayload[\s\S]*if \(accepted\) \{[\s\S]*this\.markConnectionHealthy\(\)/);
});

// RULE: after the login tokens are refreshed, the price socket simply
// connects again. It has no "this address was rejected" memory that could
// keep it stuck, and it never asks for a new token itself.
test('quote socket recovers after active-session credentials refresh without any auth latch', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // It listens to session events and reacts to the "credentials updated" one.
  assert.match(quotes, /subscribeActiveBrokerSession/);
  assert.match(quotes, /event\.type !== 'credentials_updated'/);

  // It reports the refresh to the feed health tracking.
  assert.match(quotes, /reportFeedCredentialsRefreshed\(identity\)/);

  // Prices stay on screen but are marked old and not tradable, instead of
  // being wiped.
  assert.match(quotes, /markQuoteMarketDataUnavailable\(\)/);
  assert.doesNotMatch(quotes, /resetQuoteMarketData\(\)/);

  // The wish to reconnect follows whether any screen still needs prices.
  assert.match(quotes, /this\.shouldReconnect = this\.hasActiveDemand\(\)/);

  // Contract v3: /ws/feed has no token, so there is no rejected-URL latch and
  // no forced access-token refresh from the quote socket.
  // (The names below are old code that must not come back.)
  assert.doesNotMatch(quotes, /authRefreshAttemptedCredentialIdentity/);
  assert.doesNotMatch(quotes, /rejectedSocketUrl/);
  assert.doesNotMatch(quotes, /getValidAccessToken/);
  assert.doesNotMatch(quotes, /isQuoteSocketAuthenticationFailure|isBrokerMarketAuthFailure/);
  assert.doesNotMatch(quotes, /feedToken|feedAuthContext|accessTokenSnippet|DEBUG_SESSION_AUTH|Quotes WS DEBUG/);
});

// RULE: every callback and timer of the price socket (and of the feed health
// check) carries an "owner stamp" of the login it was made for. A stamp from
// an older login is ignored, so late events cannot touch the new session.
test('quote socket callbacks and timers are fenced by credential owner generation', () => {
  // The price socket file and the feed health check file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');
  const health = readSource('src/market/feedHealthProbe.ts');

  // The price socket takes a stamp, checks it, and keeps it per socket.
  assert.match(quotes, /captureActiveBrokerSessionOwnerStamp/);
  assert.match(quotes, /isActiveBrokerSessionOwnerStampCurrent\(owner\)/);
  assert.match(quotes, /socketOwnerStamp/);

  // The fallback after an error before the socket opened also carries it.
  assert.match(quotes, /schedulePreOpenErrorFallback\(socket, owner, identity\)/);
  assert.match(quotes, /QUOTE_WS_PREOPEN_ERROR_CLOSE_WAIT_MS/);

  // The feed health check takes and checks the stamp too.
  assert.match(health, /captureActiveBrokerSessionOwnerStamp/);
  assert.match(health, /isActiveBrokerSessionOwnerStampCurrent\(owner\)/);
});

// RULE: the price socket opens as soon as its address is known. The feed
// status check is never allowed to block or delay the connection.
test('quote socket opens right after URL resolve and the status endpoint can never stop it', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // Cut out the connect method (from its start up to the next method).
  const connectStart = quotes.indexOf('public connect(): void');
  const connectEnd = quotes.indexOf('private openResolvedSocket(', connectStart);
  const connectSource = quotes.slice(connectStart, connectEnd);

  // It opens the socket with the resolved address,
  assert.match(connectSource, /this\.openResolvedSocket\(resolved\)/);

  // and it does not wait for any health check first.
  assert.doesNotMatch(connectSource, /probeActiveFeedHealth|healthConfirmed|shouldPauseForConfirmedHealth/);

  // Old "health blocks the socket" code must not exist anywhere in the file.
  assert.doesNotMatch(quotes, /feedHealthBlocksSocketConnection|stopForHealthBlock|scheduleHealthProbe/);
});

// RULE: whatever the reason a price socket closes (even a server restart
// with a 503 error), it always tries again with a growing wait. A close is
// never treated as a login problem that would stop it for good.
test('every quote-socket close reconnects with backoff (503 restart included)', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // Cut out the close handler (from its start up to the error handler).
  const closeStart = quotes.indexOf('socket.onclose = (event) =>');
  const closeEnd = quotes.indexOf('socket.onerror = () =>', closeStart);
  const closeSource = quotes.slice(closeStart, closeEnd);

  // The close is logged as a network (transport) problem, never as a login one.
  assert.match(closeSource, /category: 'transport'/);
  assert.doesNotMatch(closeSource, /category: 'authentication'/);

  // It never switches the reconnect wish off.
  assert.doesNotMatch(closeSource, /this\.shouldReconnect = false/);

  // It reports the close to the feed health tracking.
  assert.match(closeSource, /reportFeedSocketClosed\(identity\)/);

  // A socket that closed before it ever opened goes through a special step
  // that retries the same broker price socket.
  assert.match(closeSource, /markBrokerSocketUnavailable\(socketUrl, 'closed before open'\)/);

  // It closes quietly and right after that plans the reconnect (only spaces
  // and line breaks are allowed between the two lines).
  assert.match(closeSource, /this\.teardownSocket\(false\);\s*this\.attemptReconnect\(\);/);
});

// RULE: the price socket sends no ping messages of its own, and an
// "unsupported request" error from the server does not break it.
test('quote socket sends no app-level ping and tolerates unsupported_request errors', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // No ping message and no heartbeat timer.
  assert.doesNotMatch(quotes, /type: 'ping'/);
  assert.doesNotMatch(quotes, /startHeartbeat|heartbeatInterval/);

  // A helper reads server errors, and the unsupported request error is known.
  assert.match(quotes, /const extractFeedError = /);
  assert.match(quotes, /unsupported_request/);
});

// RULE: when no prices arrive, the prices turn grey after 8 seconds. The
// socket is only rebuilt after 60 seconds of silence, and only when the
// market is open (a closed market is silent on purpose).
test('silence watchdog greys prices at 8 s and reconnects only after 60 s with the market open', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // Cut out the watchdog method (from its start up to the stop method).
  const watchdogStart = quotes.indexOf('private startWatchdog(): void');
  const watchdogEnd = quotes.indexOf('private stopWatchdog(): void', watchdogStart);
  const watchdogSource = quotes.slice(watchdogStart, watchdogEnd);

  // It asks a shared helper what to do for this length of silence,
  assert.match(watchdogSource, /decideQuoteSocketSilenceAction\(silentFor\)/);

  // reports the silence,
  assert.match(watchdogSource, /reportFeedSilence\(this\.socketIdentity, now\)/);

  // and has a "check the market, then reconnect" step.
  assert.match(watchdogSource, /action === 'check_market_then_reconnect'/);

  // The 8 s stage never tears the socket down.
  // (Cut out the part between the silence length and that step.)
  const staleStage = watchdogSource.slice(
    watchdogSource.indexOf('const silentFor'),
    watchdogSource.indexOf("action === 'check_market_then_reconnect'"),
  );

  // That part exists,
  assert.ok(staleStage.length > 0);

  // and it does not close or rebuild the socket.
  assert.doesNotMatch(staleStage, /teardownSocket|triggerInvisibleReconnect|markBrokerSocketUnavailable/);

  // The reconnect step: load the market hours, check if the market is open
  // (if loading fails, return null and only force reconnect after 60 s),
  // stop when it is closed, else reconnect.
  assert.match(
    watchdogSource,
    /fetchAllMarketStatuses\(\)[\s\S]*isMarketOpenForSymbols\(statuses, symbols\)[\s\S]*\.catch\(\(\) => null\)[\s\S]*if \(marketOpen === false \|\| \(marketOpen === null && silentForMs < 60_000\)\) \{[\s\S]*return;[\s\S]*this\.triggerInvisibleReconnect\(\)/,
  );

  // /ws/feed/status is probed on demand at the silence check only.
  assert.match(watchdogSource, /void probeActiveFeedHealth\(owner\)/);

  // Backoff still resets only after sustained valid traffic (3 ticks, 3 s).
  assert.match(quotes, /this\.acceptedTicksSinceOpen >= 3 &&[\s\S]*receivedAt - this\.connectedAt >= 3_000[\s\S]*this\.reconnectAttempts = 0/);
});

// RULE: when asking the phone for its network state fails, the price socket
// uses the same retry rules (counter goes up, growing wait, a log event).
test('NetInfo failures use the same advancing reconnect policy and telemetry', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // A failed network question plans a normal retry with its own reason name.
  assert.match(quotes, /\.catch\(\(\) => \{[\s\S]*this\.scheduleNextBackoffReconnect\('network_status_failed'\)/);

  // The retry uses the shared helper and the current retry counter.
  assert.match(quotes, /resolveNextReconnectAttempt\(\{[\s\S]*currentAttempt: this\.reconnectAttempts/);

  // Each planned retry is recorded with its reason and its try number.
  assert.match(quotes, /recordMarketDataEvent\('reconnect_scheduled',[\s\S]*trigger,[\s\S]*attempt: decision\.attempt/);
});

// RULE: the "socket open" and "subscription confirmed" log events are only
// written for the current session, and they name that session.
test('quote socket open and subscription ACK telemetry require the current session identity', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // Open handler: owner stamp check first, then the event with broker and
  // session epoch.
  assert.match(
    quotes,
    /socket\.onopen = \(\) => \{[\s\S]*isActiveBrokerSessionOwnerStampCurrent\(owner\)[\s\S]*recordMarketDataEvent\('socket_open',[\s\S]*brokerId: identity\.brokerId[\s\S]*sessionEpoch: identity\.sessionEpoch/,
  );

  // Subscription answer: read the socket's identity and stamp, check the
  // stamp, then write the event with the symbol count and session epoch.
  assert.match(
    quotes,
    /handleSubscriptionAckPayload\(payload: unknown\)[\s\S]*const identity = this\.socketIdentity;[\s\S]*const owner = this\.socketOwnerStamp;[\s\S]*isActiveBrokerSessionOwnerStampCurrent\(owner\)[\s\S]*recordMarketDataEvent\('subscribe_ack',[\s\S]*symbolCount: symbols\.length[\s\S]*sessionEpoch: identity\.sessionEpoch/,
  );
});

// RULE: live prices come ONLY from the price socket. The trading socket and
// the old general socket must never write prices.
test('broker and legacy trade sockets cannot write executable quotes', () => {
  // The two trade socket files, read as text.
  const broker = readSource('src/api/ws/BrokerRealtimeService.ts');
  const legacy = readSource('src/api/ws/socket.ts');

  // No price-writing names in either file.
  assert.doesNotMatch(broker, /setQuote|handleTick|ticks\.|calculateFloatingPnlFromTick/);
  assert.doesNotMatch(legacy, /setQuote|extendActiveCandlesFromQuoteTick/);

  // The old socket actively refuses price channels.
  assert.match(legacy, /normalized === 'prices' \|\| normalized\.startsWith\('quotes\.'\)/);
});

// RULE: when the chart switches symbol, for a moment no screen needs prices.
// The price socket must not close in that short gap; it waits 1.5 seconds
// and closes only if nobody needs prices by then.
test('a momentary zero-demand window (chart symbol switch) keeps the quote socket open', () => {
  // The price socket file, read as text.
  const quotes = readSource('src/api/ws/quotesSocket/QuotesWebSocketService.ts');

  // The grace time is 1500 ms.
  assert.match(quotes, /const QUOTE_WS_IDLE_TEARDOWN_GRACE_MS = 1_500;/);

  // Both demand-sync paths defer teardown instead of closing on the spot.
  assert.match(
    quotes,
    /private syncActiveSymbols\(\): void \{[\s\S]*?this\.scheduleIdleTeardown\(\);[\s\S]*?\n  \}/,
  );

  assert.match(
    quotes,
    /private syncActiveCandleSubscriptions\(\): void \{[\s\S]*?if \(!this\.hasActiveDemand\(\)\) \{\s*this\.scheduleIdleTeardown\(\);/,
  );

  // The deferred teardown re-checks demand, and every real teardown (logout,
  // suspend, session change) cancels a pending one.
  assert.match(
    quotes,
    /private scheduleIdleTeardown\(\): void \{[\s\S]*?if \(this\.hasActiveDemand\(\)\) \{\s*return;\s*\}[\s\S]*?this\.teardownSocket\(\);[\s\S]*?QUOTE_WS_IDLE_TEARDOWN_GRACE_MS\);/,
  );

  assert.match(quotes, /private teardownSocket\(resetDemand: boolean = false\): void \{[\s\S]*?this\.cancelIdleTeardown\(\);/);
});
