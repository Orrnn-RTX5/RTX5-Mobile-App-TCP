// =============================================================================
// FILE: liveQuoteScopeLifecycle.test.ts
//
// What this test file protects:
// How the live price store (useLiveQuotes) behaves when the login session changes: when the access
// token is renewed ("credential rotation"), when the user switches account, and when the user logs
// out. Prices (quotes: bid = sell price, ask = buy price) of an old session must never be used to
// trade in a new one, old memory must be freed, and the screen may keep showing the last price
// (marked as not tradable) until a fresh one arrives.
//
// How it checks: it loads the real useLiveQuotes source, turns it into plain JavaScript and runs
// it in a sandbox where every import is replaced by a real helper module or a small fake. Fake
// timers control time. A small extra piece of code is added to look inside the store (how many
// prices, listeners and pending notifications it holds).
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import * as sessions from '../../state/activeBrokerSession';
import * as symbols from '../../domain/symbols';
import * as snapshots from './liveQuoteSnapshot';
import * as continuity from './quoteSnapshotContinuity';
import * as quoteVolume from '../../utils/quoteVolume';
import * as normalizer from '../../api/ws/quoteTickNormalizer';
import { readExecutionQuote, registerExecutionQuoteReader } from '../../market/executionQuoteSource';

// The fixed "current time" for the fake clock.
const now = 1_800_000_000_000;

// Starts a fake logged-in broker session for the given account number (addresses and tokens are
// made up).
const activate = (accountLogin = '10001') => sessions.activateBrokerSession(sessions.beginActiveBrokerSessionTransition(), {
  brokerId: 'broker-a', accountLogin, apiBase: 'https://services.broker-a.com/api/v2',
  feedWsBase: 'wss://services.broker-a.com/ws/feed', tradeWsBase: 'wss://services.broker-a.com/ws/v2',
  feedStatusUrl: 'https://services.broker-a.com/ws/feed/status', servicesDomain: 'services.broker-a.com', configVersion: 'cfg-1',
}, { accessToken: 'initial-access', refreshToken: '', expiresAt: '2099-01-01T00:00:00.000Z' });

// Sets up one test: resets the session, turns on fake timers, logs in, and loads the live price
// store in the sandbox. Returns the store plus helpers to renew the token and to send a price
// tick.
function harness(t: TestContext) {
  sessions.__resetActiveBrokerSessionForTests();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
  activate();
  const exports: Record<string, any> = {};

  // A fake shared trading store and fake user settings (logged in to broker-a).
  const tradingState = { quotes: {} as Record<string, unknown>, setQuote: () => {} };
  const prefs = { brokerId: 'broker-a', isLoggedIn: true };
  let releaseExecutionReader = () => {};

  // What each import of the store file is replaced with. Network access throws, so the test fails
  // if the store tries to load anything from the server.
  const dependencies: Record<string, unknown> = {
    react: {},
    'react-native': { Platform: { OS: 'android' } },
    '../../api/apiClient': { apiClient: () => { throw new Error('Unexpected network request'); } },
    '../../api/ws/quoteTickNormalizer': normalizer,
    '../../api/ws/quotesSocket': { quotesWsService: {} },
    '../../api/ws/orrnnDemoPublicMarketSocket': { orrnnDemoPublicMarketSocket: {} },
    '../../api/orrnnDemoPublicMarket': {
      isOrrnnDemoPublicMarketSelection: () => false,
      ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE: 'public-market:unselected',
    },
    '../../domain/symbols': symbols,
    '../../utils/quoteVolume': quoteVolume,
    '../../state/tradingState': { useTradingState: { getState: () => tradingState } },
    '../../state/userPreferences': { useUserPreferences: { getState: () => prefs, subscribe: () => () => {} } },
    '../../state/activeBrokerSession': sessions,
    '../../utils/securityRedaction': { redactDiagnosticValue: (value: unknown) => value },
    '../../market/quoteLatencyMetrics': {
      quoteLatencyMonotonicNow: () => 0, recordQuoteCacheCommit: () => {}, resetQuoteLatencyMetrics: () => {},
    },
    '../../market/quoteSnapshotReconcileRuntime': { subscribeQuoteSnapshotReconcile: () => () => {} },

    // The real "price for placing orders" registry is used, and the release function is kept so it
    // can be cleaned up after the test.
    '../../market/executionQuoteSource': {
      registerExecutionQuoteReader: (reader: Parameters<typeof registerExecutionQuoteReader>[0]) => {
        releaseExecutionReader = registerExecutionQuoteReader(reader);
        return releaseExecutionReader;
      },
    },
    '../../state/publicBrokerContext': { subscribePublicBrokerContext: () => () => {} },
    '../../state/publicQuoteAvailability': { subscribePublicQuoteInvalidation: () => () => {} },
    '../../api/orders/marketOrderInFlight': {
      getMarketOrderBurstRemainingMs: () => 0,
      isMarketOrderBurstActive: () => false,
    },
    '../../ui/components/androidKeyboardGlideState': {
      deferUntilAndroidKeyboardGlideSettled: () => false,
      isAndroidKeyboardGlidePaused: () => false,
    },
    '../../utils/iosScrollPauseState': {
      isIosScrollPaused: () => false,
      subscribeIosScrollPause: () => () => {},
    },
    '../../utils/currencyConversion': {
      registerConversionQuotesReader: () => () => {},
    },
    './quoteSnapshotContinuity': continuity,
    './liveQuoteSnapshot': snapshots,
  };

  // Read the store source and add a few lines that expose its private maps for inspection.
  const source = readFileSync(resolve(process.cwd(), 'src/features/quotes/useLiveQuotes.ts'), 'utf8');
  const inspection = `
    exports.inspect = () => ({
      keys: [...snapshotsBySymbol.keys()], snapshots: snapshotsBySymbol.size,
      listeners: listenersBySymbol.size, pending: pendingNotifySymbols.size,
      continuity: quoteSnapshotContinuity.snapshots.size,
    });
    exports.ingestVolume = ingestRestQuoteVolumeOnly;
  `;

  // Turn the TypeScript into JavaScript and run it in the sandbox. Asking for an import that is
  // not in the list above is an error.
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText + inspection, {
    exports, Date, setTimeout, clearTimeout, cancelAnimationFrame: () => {},
    require: (name: string) => {
      if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
      return dependencies[name];
    },
  });

  // Clean everything up after each test so tests do not affect each other.
  t.after(() => { releaseExecutionReader(); exports.resetLiveQuoteSnapshotRuntimeState(); sessions.__resetActiveBrokerSessionForTests(); t.mock.timers.reset(); });

  // Renews the session's access token (same account, new token), as happens during normal use.
  const rotate = (generation: number) => {
    const capture = sessions.captureActiveBrokerSession()!;
    assert.equal(sessions.updateActiveBrokerSessionCredentials(sessions.getActiveBrokerSessionIdentity(capture.session), {
      ...capture.credentials, accessToken: `token-${generation}`,
    }), true);
  };

  // Sends one live price update for a symbol, as the price feed would.
  const tick = (symbol = 'EURUSD.pro', bid = 1.1, immediate = true) => exports.ingestLiveQuoteTick({
    symbol, rawSymbol: symbol, bid, ask: bid + .0002, timestamp: Date.now(), receivedAt: Date.now(), feedTickAt: Date.now(),
    transport: 'websocket', stale: false, tradable: true, degraded: false,
  }, immediate);

  return { runtime: exports, rotate, tick, tradingState };
}

// Order placing reads the price of exactly this symbol in exactly this session. A similar symbol
// name or another session gets nothing. After a token renewal the old price is not tradable until
// a new tick arrives, and after an account switch the old prices are gone.
test('order guard reads the exact live symbol and session even without a batched store consumer', t => {
  const { runtime, tick, rotate, tradingState } = harness(t);
  const namespace = sessions.captureActiveBrokerSession()!.session.cacheNamespace;
  tick();
  assert.deepEqual(tradingState.quotes, {});
  assert.strictEqual(readExecutionQuote(namespace, 'EURUSD.pro'), runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro'));
  assert.equal(readExecutionQuote(namespace, 'EURUSD'), undefined, 'broker suffixes cannot borrow another symbol quote');
  assert.equal(readExecutionQuote('another-session', 'EURUSD.pro'), undefined);
  rotate(1);
  assert.equal(readExecutionQuote(namespace, 'EURUSD.pro')?.tradable, false, 'credential rotation invalidates execution');
  tick();
  assert.equal(readExecutionQuote(namespace, 'EURUSD.pro')?.tradable, true);
  activate('10002');
  assert.equal(readExecutionQuote(namespace, 'EURUSD.pro'), undefined, 'old accounts cannot read new account quotes');
  const nextNamespace = sessions.captureActiveBrokerSession()!.session.cacheNamespace;
  assert.equal(readExecutionQuote(nextNamespace, 'EURUSD.pro'), undefined);
});

// Over 100 token renewals: old entries are freed at once, the last price is still shown but marked
// stale and not tradable, listeners from the old session are dropped, a late cleanup of an old
// listener cannot remove the new one, and new ticks make prices tradable again. Memory stays the
// same size every round.
test('100 credential rotations retain only current snapshots and listeners with unavailable-price continuity', t => {
  const { runtime, rotate, tick } = harness(t);
  tick(); tick('GBPUSD.pro', 1.3);
  let notifications = 0;
  let unsubscribe = runtime.subscribeLiveQuoteSnapshots(['EURUSD.pro'], () => notifications++);
  for (let generation = 1; generation <= 100; generation += 1) {
    // Remember the price before the renewal, then renew the token.
    const previous = runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro');
    rotate(generation);
    assert.equal(runtime.inspect().snapshots, 0, 'rotation eagerly releases old generation entries');
    assert.equal(runtime.inspect().listeners, 0);

    // The kept copy has the same price and times as before, but is marked stale, not tradable and
    // degraded. Reading it twice gives the very same object.
    const retained = runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro');
    assert.equal(retained.bid, previous.bid);
    assert.equal(retained.lastReceivedAt, previous.lastReceivedAt);
    assert.equal(retained.feedTickAt, previous.feedTickAt);
    assert.equal(retained.stale, true); assert.equal(retained.tradable, false); assert.equal(retained.degraded, true);
    assert.strictEqual(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro'), retained, 'same-scope reads keep snapshot identity stable');

    // A screen subscribes again for the new session, and the old subscription is removed
    // afterwards (like a late cleanup).
    const nextUnsubscribe = runtime.subscribeLiveQuoteSnapshots(['EURUSD.pro'], () => notifications++);
    unsubscribe(); // A delayed old effect cleanup cannot remove the new listener.
    t.mock.timers.tick(1);

    // New ticks arrive: exactly one more notification, two live prices, one listener, and every
    // stored key belongs to the current session.
    tick('EURUSD.pro', 1.1 + generation / 10_000);
    tick('GBPUSD.pro', 1.3);
    assert.equal(notifications, generation);
    assert.equal(runtime.inspect().snapshots, 2);
    assert.equal(runtime.inspect().listeners, 1);
    assert.equal(runtime.inspect().continuity, 2);
    assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro').tradable, true);
    const owner = sessions.captureActiveBrokerSessionOwnerStamp()!;
    const prefix = `${owner.cacheNamespace}:${owner.credentialGeneration}:${owner.credentialIdentity}|`;
    assert.ok(runtime.inspect().keys.every((key: string) => key.startsWith(prefix)));
    unsubscribe = nextUnsubscribe;
  }

  unsubscribe();
  assert.equal(runtime.inspect().listeners, 0);
});

// Old entries are freed even when nothing reads prices or receives ticks between renewals; only
// the "last price shown" copy remains, not tradable.
test('inactive rotations release old scopes without a subsequent quote read, tick or mounted row', t => {
  const { runtime, rotate, tick } = harness(t);
  tick();
  for (let generation = 1; generation <= 100; generation += 1) {
    rotate(generation);
    assert.equal(runtime.inspect().snapshots, 0);
    assert.equal(runtime.inspect().listeners, 0);
    assert.equal(runtime.inspect().continuity, 1);
  }

  assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro').bid, 1.1);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro').tradable, false);
});

// A notification waiting to be sent for the old session is cancelled by a renewal. The first tick
// after idle paints immediately (leading-edge), while burst ticks coalesce on the shared 33 ms timer.
test('scope rotation cancels old pending notifications and preserves leading-edge plus 33 ms burst cadence', t => {
  const { runtime, rotate, tick } = harness(t);
  let oldNotifications = 0; let currentNotifications = 0;
  const stopOld = runtime.subscribeLiveQuoteSnapshots(['EURUSD.pro'], () => oldNotifications++);
  tick('EURUSD.pro', 1.1, false);
  assert.equal(oldNotifications, 1, 'leading-edge first tick commits immediately');
  tick('EURUSD.pro', 1.11, false);
  assert.equal(runtime.inspect().pending, 1, 'burst tick within cadence queues for trailing flush');
  rotate(1);
  assert.equal(runtime.inspect().pending, 0);
  const stopCurrent = runtime.subscribeLiveQuoteSnapshots(['EURUSD.pro'], () => currentNotifications++);
  stopOld();
  tick('EURUSD.pro', 1.2, false);
  assert.equal(currentNotifications, 1, 'first tick in new scope commits immediately on leading edge');
  tick('EURUSD.pro', 1.21, false);
  t.mock.timers.tick(32);
  assert.equal(currentNotifications, 1);
  t.mock.timers.tick(1);
  assert.equal(oldNotifications, 1); assert.equal(currentNotifications, 2);
  stopCurrent();
  assert.equal(runtime.inspect().listeners, 0);
});

// After a token renewal the last price keeps its trade volume. After switching account or logging
// out, all old prices and "last price" copies are deleted, so nothing from the old account is
// shown.
test('account change and logout discard continuity while same-session volume repair is retained', t => {
  const { runtime, rotate, tick } = harness(t);
  tick();
  runtime.ingestVolume('EURUSD.pro', { symbol: 'EURUSD.pro', bid: 1.1, ask: 1.1002, volume: 543 });
  rotate(1);
  const retained = runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro');
  assert.equal(retained.volume, 543);
  assert.equal(retained.tradable, false);
  activate('10002');
  assert.equal(runtime.inspect().snapshots, 0); assert.equal(runtime.inspect().continuity, 0);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro'), undefined);
  tick('EURUSD.pro', 2.2);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro').bid, 2.2);
  sessions.clearActiveBrokerSession();
  assert.equal(runtime.inspect().snapshots, 0); assert.equal(runtime.inspect().listeners, 0);
  assert.equal(runtime.inspect().continuity, 0);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('EURUSD.pro'), undefined);
});

// Volume-only REST rows (even without bid/ask or arriving before the first live tick)
// attach backend volume to the symbol without fabricating prices or leaking across accounts.
test('volume-only backfill works without bid/ask and seeds volume for the first live tick', t => {
  const { runtime, tick } = harness(t);

  // Volume arrives before the first live tick (no bid/ask present).
  runtime.ingestVolume('XAUUSD', { symbol: 'XAUUSD', tick_volume: 3210 });
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('XAUUSD'), undefined, 'volume alone must never invent a price');

  // First live WS tick arrives without volume -> inherits the pending session-scoped backend volume.
  tick('XAUUSD', 2650.5);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('XAUUSD').volume, 3210);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('XAUUSD').volumeSource, 'backend');

  // Later volume-only REST update (without bid/ask) updates volume in place without changing live price.
  runtime.ingestVolume('XAUUSD', { symbol: 'XAUUSD', vol: 4890 });
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('XAUUSD').bid, 2650.5);
  assert.equal(runtime.getCurrentLiveQuoteSnapshot('XAUUSD').volume, 4890);
});
