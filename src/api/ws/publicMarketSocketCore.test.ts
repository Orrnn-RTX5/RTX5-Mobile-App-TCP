/**
 * ============================================================================
 * TEST FILE: publicMarketSocketCore.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the guest market data engine in publicMarketSocketCore.ts: the
 *   service that gives live prices and live candles to a user who is not
 *   logged in. The tests check that it subscribes only to what is wanted,
 *   keeps old prices from replacing new ones, reconnects after a drop, stops
 *   in the background, follows a broker change, and loads candles by web
 *   request when the candle socket does not confirm a channel.
 *
 * HOW THE TESTS WORK
 *   - No real network is used. A fake socket class records every message
 *     the service sends, and the test can "open", "close" or "send a message
 *     into" it by hand.
 *   - The web request function is replaced by a fake that answers with a
 *     fixed catalog (the list of symbols and prices) or fixed candles.
 *   - The clock and the timers are fake too. The test moves time forward by
 *     hand, so a 3 second timer runs at once and the result is always the
 *     same.
 *   - The settle helper waits one turn, so that pending async work (like
 *     the catalog download) can finish before the next check.
 *   - The chosen public broker is a test broker. Its id is Nexa unless a
 *     test asks for another one.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *   - "assert.ok(x)" means: x must be true
 *   - sockets[0] is the first socket the service opened, sockets[1] the next
 *   - a socket state of 1 means open, 3 means closed
 */

// Node's built-in tools: "assert" checks values, "test" registers one test.
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';

// The service under test.
import { PublicMarketSocketService } from './publicMarketSocketCore';

// A ready-made test broker record (id, addresses).
import { publicBrokerFixture } from '../../testFixtures/publicBroker';

// Sets the chosen public broker (null means none).
import { setPublicBrokerContext } from '../../state/publicBrokerContext';

// The trading store, where saved prices can be read.
import { useTradingState } from '../../state/tradingState';

// Lets the test hear "this symbol has no usable price any more".
import { subscribePublicQuoteInvalidation } from '../../state/publicQuoteAvailability';

// Reads the guest market status (loading, live, reconnecting ...).
import { getPublicMarketStatus } from '../../state/publicMarketStatus';
import {
  setTimedFetchBackgroundSuspended,
  setTimedFetchOtaReloadQuiesced,
} from '../../utils/apiLatency';

// A fake socket. It starts in the connecting state (0), keeps every sent
// message (read back as an object), and has the same event handler fields
// as a real socket.
class FakeSocket {
  readyState = 0; sent: any[] = []; onopen: (() => void) | null = null; onmessage: ((event: any) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;

  // Remember the address the service asked for.
  constructor(public url: string) {}

  // The service sends a text; store it as an object so tests can compare it.
  send(value: string) { this.sent.push(JSON.parse(value)); }

  // Test helper: pretend the server accepted the connection.
  open() { this.readyState = 1; this.onopen?.(); }

  // Test helper: pretend the server sent this message.
  message(value: any) { this.onmessage?.({ data: JSON.stringify(value) }); }

  // Close the socket (used by the service, or by a test to simulate a drop).
  close() { this.readyState = 3; this.onclose?.(); }
}

// Waits one turn of the event loop, so pending async work can finish.
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

// Shared set-up for most tests. It chooses the test broker, empties the
// price store, starts the fake clock, fakes the web requests (the catalog
// has two symbols with 5 decimals, and the given prices), and builds a
// service whose sockets are fake. The test can also run some code before
// each socket is opened (for example to make one fail).
function quoteHarness(t: TestContext, quotes: unknown[] = [], beforeOpen?: (url: string) => void) {
  // Keep the real web request function, to put it back at the end.
  const original = fetch;

  // Choose the test broker and empty the price store.
  setPublicBrokerContext(publicBrokerFixture());
  useTradingState.getState().resetSessionMarketData();

  // Use a fake clock and fake timers, starting at a fixed time.
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1800000000000 } as any);

  // Fake web requests: the instruments address gives two symbols; any other
  // address gives the prices passed in.
  globalThis.fetch = (async url => new Response(JSON.stringify(String(url).endsWith('/instruments')
    ? [{ symbol: 'EURUSD.pro', digits: 5 }, { symbol: 'GBPUSD.pro', digits: 5 }] : quotes))) as typeof fetch;

  // Every fake socket the service opens, in order.
  const sockets: FakeSocket[] = [];

  // The service's "app on screen" listener, so the test can call it.
  let visibility: (active: boolean) => void = () => {};

  // Build the service: on screen, the user is a guest, and fake sockets.
  const service = new PublicMarketSocketService({
    initialActive: true, isGuest: () => true, subscribeGuest: () => () => {},
    subscribeVisibility: listener => { visibility = listener; return () => {}; },
    openSocket: url => { beforeOpen?.(url); const socket = new FakeSocket(url); sockets.push(socket); return socket as unknown as WebSocket; },
  });

  // After the test: end the service, reset the clock, restore the real web
  // request function, and clear the chosen broker.
  t.after(() => { service.dispose(); t.mock.timers.reset(); globalThis.fetch = original; setPublicBrokerContext(null); });

  // Give the test the sockets, the service and a way to change visibility.
  return { sockets, service, visibility: (active: boolean) => visibility(active) };
}

// RULE: a guest price stream checks symbols against the catalog, keeps the
// server's flags and exact sequence text, ignores other brokers, sends pings,
// reconnects after a drop, and stops / restarts with the app visibility.
test('anonymous quotes validate catalog, preserve flags and sequence, heartbeat and resume after reconnect', async t => {
  // Set-up (like the shared helper, written out here): broker, fake clock,
  // a catalog with one symbol, fake sockets.
  const original = fetch; setPublicBrokerContext(publicBrokerFixture());
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1800000000000 } as any);
  globalThis.fetch = (async url => new Response(JSON.stringify(String(url).endsWith('/instruments') ? [{ symbol: 'EURUSD.pro', digits: 5 }] : []))) as typeof fetch;
  const sockets: FakeSocket[] = []; let visibility: (active: boolean) => void = () => {};
  const service = new PublicMarketSocketService({ initialActive: true, isGuest: () => true, subscribeGuest: () => () => {}, subscribeVisibility: listener => { visibility = listener; return () => {}; }, openSocket: url => { const socket = new FakeSocket(url); sockets.push(socket); return socket as unknown as WebSocket; } });
  t.after(() => { service.dispose(); t.mock.timers.reset(); globalThis.fetch = original; setPublicBrokerContext(null); });

  // Ask for a known symbol (written in other letters) and an unknown symbol.
  const ticks: any[] = []; const unsubscribe = service.subscribeToSymbols(['EURUSD.PRO', 'UNKNOWN'], tick => ticks.push(tick));

  // Also record every "no usable price" notice.
  const unavailable: string[] = []; const stopAvailability = subscribePublicQuoteInvalidation(symbol => unavailable.push(symbol)); t.after(stopAvailability);

  // One price socket is opened, for the test broker.
  await settle(); assert.equal(sockets.length, 1); assert.equal(new URL(sockets[0].url).searchParams.get('broker_id'), 'Nexa');

  // On open it subscribes only the known symbol, in the server's spelling.
  sockets[0].open(); assert.deepEqual(sockets[0].sent[0], { type: 'subscribe', symbols: ['EURUSD.pro'] });

  // The server confirms the symbol.
  sockets[0].message({ type: 'subscribed', broker_id: 'Nexa', symbols: ['EURUSD.pro'], server_time: 1800000000000 });

  // A price from another broker is ignored.
  sockets[0].message({ type: 'ticks', broker_id: 'Other', ticks: [{ symbol: 'EURUSD.pro', bid: 1, ask: 2 }] }); assert.equal(ticks.length, 0);

  // A price with a very long sequence text and server flags.
  sockets[0].message({ symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1800000000000, sequence: '00090071992547409930001', tradable: false, stale: true, market_state: 'delayed' });

  // The sequence text is kept exactly; the flags are kept.
  assert.equal(ticks[0].sequence, '00090071992547409930001'); assert.equal(ticks[0].marketState, 'delayed'); assert.equal(ticks[0].tradable, false);

  // The decimals come from the catalog.
  assert.equal(ticks[0].digits, 5);

  // The server says it has no price for the symbol any more.
  sockets[0].message({ type: 'snapshot', symbols: [{ symbol: 'EURUSD.pro', has_quote: false }] });

  // The last price stays in the store, but it is marked old and not tradable.
  const retained = useTradingState.getState().quotes['EURUSD.PRO'];
  assert.equal(retained.bid, 1); assert.equal(retained.ask, 1.1);
  assert.equal(retained.stale, true); assert.equal(retained.tradable, false);

  // And one "no usable price" notice was sent for it.
  assert.deepEqual(unavailable, ['EURUSD.pro']);

  // After 3 seconds the watch timer sends a ping with the current time.
  t.mock.timers.tick(3000); assert.ok(sockets[0].sent.some(row => row.type === 'ping' && row.timestamp === 1800000003000));

  // The socket drops. Within the jittered ~750 ms window (563-938 ms) a new socket opens and subscribes again.
  sockets[0].close(); t.mock.timers.tick(1000); await settle(); assert.equal(sockets.length, 2); sockets[1].open(); assert.deepEqual(sockets[1].sent[0].symbols, ['EURUSD.pro']);

  // App to the background: the socket is closed and no new one is opened.
  visibility(false); assert.equal(sockets[1].readyState, 3); t.mock.timers.tick(60000); assert.equal(sockets.length, 2);

  // App back on screen: a new socket. The last unsubscribe closes it.
  visibility(true); await settle(); assert.equal(sockets.length, 3); unsubscribe(); assert.equal(sockets[2].readyState, 3);
});

// RULE: while the candle socket has not confirmed (or has refused) a channel,
// the latest three candles are loaded by web request every three seconds.
// This stops once the channel is confirmed or the listener leaves.
test('unacknowledged/rejected candle channels poll latest three bars every three seconds and stop on acknowledgment/dismissal', async t => {
  // Set-up: broker and fake clock.
  const original = fetch; setPublicBrokerContext(publicBrokerFixture());
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1800000000000 } as any);

  // Record every web request address.
  const requests: string[] = [];

  // Fake web requests: the catalog has one symbol; a candle request gives
  // one closed candle; anything else gives an empty list.
  globalThis.fetch = (async url => { const path = String(url); requests.push(path); return new Response(JSON.stringify(path.endsWith('/instruments') ? [{ symbol: 'EURUSD.pro.a' }] : path.includes('/candles/') ? { symbol: 'EURUSD.pro.a', timeframe: 'M1', candles: [{ time: 1799999940, open: 1, high: 2, low: .5, close: 1.5, volume: 10, closed: true }] } : [])); }) as typeof fetch;

  // The service with fake sockets.
  const sockets: FakeSocket[] = [];
  const service = new PublicMarketSocketService({ initialActive: true, isGuest: () => true, subscribeGuest: () => () => {}, subscribeVisibility: () => () => {}, openSocket: url => { const socket = new FakeSocket(url); sockets.push(socket); return socket as unknown as WebSocket; } });
  t.after(() => { service.dispose(); t.mock.timers.reset(); globalThis.fetch = original; setPublicBrokerContext(null); });

  // Ask for one-minute candles of a symbol with two dots in its name.
  const bars: any[] = []; const unsubscribe = service.subscribeCandle('EURUSD.pro.a', 'M1', bar => bars.push(bar)); await settle();

  // Only the candle socket is opened, at the broker's candle address.
  assert.equal(sockets[0].url, 'wss://services.example.com/ws/v2'); sockets[0].open();

  // On open it subscribes the full channel name.
  assert.deepEqual(sockets[0].sent[0], { action: 'subscribe', channel: 'candles.EURUSD.pro.a.M1', channels: ['candles.EURUSD.pro.a.M1'] });

  // No confirmation yet: after 3 s one candle arrives by web request, asking
  // for the latest 3 candles.
  t.mock.timers.tick(3000); await settle(); assert.equal(bars.length, 1); assert.equal(bars[0].closed, true); assert.ok(requests.at(-1)?.endsWith('limit=3'));

  // After 10 more seconds (low-bandwidth-safe poll cadence): one more web request, one more candle.
  t.mock.timers.tick(10000); await settle(); assert.equal(bars.length, 2);

  // The server confirms the channel: no more web requests.
  sockets[0].message({ type: 'subscribed', channel: 'candles.EURUSD.pro.a.M1' }); t.mock.timers.tick(3000); await settle(); assert.equal(bars.length, 2);

  // A live candle on our channel is delivered.
  sockets[0].message({ channel: 'candles.EURUSD.pro.a.M1', data: { time: 1800000000, open: 1, high: 2, low: .5, close: 1.7, volume: 12, closed: false } }); assert.equal(bars.length, 3);

  // A candle on another channel (without the suffix) is ignored.
  sockets[0].message({ channel: 'candles.EURUSD.M1', data: { time: 1800000000, open: 1, high: 2, low: .5, close: 1.7, volume: 12 } }); assert.equal(bars.length, 3);

  // The server refuses the channel: a web request runs at once.
  sockets[0].message({ type: 'error', channel: 'candles.EURUSD.pro.a.M1' }); await settle(); assert.equal(bars.length, 4);

  // After unsubscribe, no web request is made any more.
  unsubscribe(); const count = requests.length; t.mock.timers.tick(30000); await settle(); assert.equal(requests.length, count);
});

// RULE: more listeners for the same symbol, and adding or removing other
// symbols, all use the same one price socket and send only the changes.
test('duplicate listeners and changing symbol demand reuse one quote connection', async t => {
  const { sockets, service } = quoteHarness(t);

  // Two listeners for the same symbol (written in two ways).
  const first: any[] = []; const second: any[] = [];
  const stopFirst = service.subscribeToSymbol('EURUSD.pro', tick => first.push(tick));
  const stopSecond = service.subscribeToSymbol('EURUSD.PRO', tick => second.push(tick));

  // One socket only. A price reaches both listeners.
  await settle(); assert.equal(sockets.length, 1); const socket = sockets[0]; socket.open();
  socket.message({ symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1800000000000 });
  assert.equal(first.length, 1); assert.equal(second.length, 1);

  // A third listener comes and goes, and the first one leaves.
  const stopThird = service.subscribeToSymbol('EURUSD.pro', () => {});
  stopFirst(); stopThird(); await settle();

  // The socket stays open and nothing extra was sent.
  assert.equal(sockets.length, 1); assert.equal(socket.readyState, 1);
  assert.equal(socket.sent.length, 1, 'same-symbol listeners must not resend subscriptions');

  // A new symbol: only that symbol is subscribed.
  const stopGbp = service.subscribeToSymbol('GBPUSD.pro', () => {});
  assert.deepEqual(socket.sent.at(-1), { type: 'subscribe', symbols: ['GBPUSD.pro'] });

  // It gets a price, then its listener leaves: only that symbol is unsubscribed.
  socket.message({ symbol: 'GBPUSD.pro', bid: 1.3, ask: 1.4, tradable: true, stale: false });
  stopGbp(); assert.deepEqual(socket.sent.at(-1), { type: 'unsubscribe', symbols: ['GBPUSD.pro'] });

  // Its last price stays in the store but is no longer tradable.
  assert.equal(useTradingState.getState().quotes['GBPUSD.PRO'].bid, 1.3);
  assert.equal(useTradingState.getState().quotes['GBPUSD.PRO'].tradable, false);

  // Still the same open socket.
  assert.equal(sockets.length, 1); assert.equal(socket.readyState, 1);

  // The remaining listener still gets prices.
  socket.message({ symbol: 'EURUSD.pro', bid: 1.2, ask: 1.3, time_ms: 1800000001000 });
  assert.equal(second.length, 2);

  // When the last listener leaves, the socket is closed.
  stopSecond(); assert.equal(socket.readyState, 3);
});

// RULE: candle listeners use their own socket. Opening and closing them never
// disturbs the price socket.
test('opening and closing candle listeners leaves the quote transport connected', async t => {
  const { sockets, service } = quoteHarness(t);

  // A price listener: the price socket opens.
  service.subscribeToSymbol('EURUSD.pro', () => {}); await settle(); sockets[0].open();

  // A candle listener: a second (candle) socket opens.
  const stopCandle = service.subscribeCandle('EURUSD.pro', 'M1', () => {});
  assert.equal(sockets.length, 2); sockets[1].open();

  // A second listener for the same candles comes and goes: nothing changes.
  const stopDuplicate = service.subscribeCandle('EURUSD.pro', 'M1', () => {});
  stopDuplicate(); assert.equal(sockets.length, 2); assert.equal(sockets[1].readyState, 1);
  assert.equal(sockets[1].sent.length, 1);

  // The last candle listener leaves: the candle socket closes...
  stopCandle(); assert.equal(sockets[1].readyState, 3);

  // ...but the price socket stays open and untouched.
  assert.equal(sockets[0].readyState, 1); assert.equal(sockets[0].sent.length, 1);

  // The watch timer still pings the price socket.
  t.mock.timers.tick(3000); assert.equal(sockets[0].sent.at(-1).type, 'ping');
});

// RULE: after a reconnect, the newest price stays. The older catalog price is
// not replayed, the price is not made to look fresh, and late, broken or
// "no price" messages do not replace it.
test('reconnect retains the newest price without replaying the catalog snapshot or advancing freshness', async t => {
  // The catalog holds one older price for the symbol.
  const { sockets, service } = quoteHarness(t, [{ symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1799999999000 }]);

  // Subscribe: the catalog price is delivered first (1 tick).
  const ticks: any[] = []; service.subscribeToSymbol('EURUSD.pro', tick => ticks.push(tick)); await settle(); sockets[0].open();
  assert.equal(ticks.length, 1);

  // A newer live price arrives.
  sockets[0].message({ symbol: 'EURUSD.pro', bid: 1.2, ask: 1.3, time_ms: 1800000000000, stale: false, tradable: true });
  const live = useTradingState.getState().quotes['EURUSD.PRO'];

  // The socket drops and comes back within the jittered ~750 ms window.
  sockets[0].close(); t.mock.timers.tick(1000); await settle(); sockets[1].open();
  assert.equal(getPublicMarketStatus(), 'reconnecting');

  // The live price is still there, with the same times, and no catalog replay.
  const retained = useTradingState.getState().quotes['EURUSD.PRO'];
  assert.equal(ticks.length, 2); assert.equal(retained.bid, 1.2); assert.equal(retained.ask, 1.3);
  assert.equal(retained.lastReceivedAt, live.lastReceivedAt); assert.equal(retained.feedTickAt, live.feedTickAt);

  // During the drop it was marked old and not tradable.
  assert.equal(retained.stale, true); assert.equal(retained.tradable, false);

  // An older price, a broken price (ask below bid) and a "no price" message.
  sockets[1].message({ symbol: 'EURUSD.pro', bid: 1.1, ask: 1.2, time_ms: 1799999999999 });
  sockets[1].message({ symbol: 'EURUSD.pro', bid: 2, ask: 1, time_ms: 1800000001000 });
  sockets[1].message({ symbol: 'EURUSD.pro', has_quote: false });

  // None of them changed the price or reached the listener.
  assert.equal(ticks.length, 2); assert.equal(useTradingState.getState().quotes['EURUSD.PRO'].bid, 1.2);

  // A newer, good price replaces it and is fresh and tradable again.
  sockets[1].message({ symbol: 'EURUSD.pro', bid: 1.4, ask: 1.5, time_ms: 1800000001000, stale: false, tradable: true, degraded: false });
  const fresh = useTradingState.getState().quotes['EURUSD.PRO'];
  assert.equal(ticks.length, 3); assert.equal(fresh.bid, 1.4); assert.equal(fresh.tradable, true); assert.equal(fresh.stale, false);
});

// RULE: if the phone fails to create a socket while new demand arrives, the
// service does not crash, closes the half-made set-up and recovers later.
test('a socket construction failure during new demand recovers without leaking partial transports', async t => {
  // The first try to open a candle socket throws an error.
  let failCandleOnce = true;
  const { sockets, service } = quoteHarness(t, [], url => {
    if (url.endsWith('/ws/v2') && failCandleOnce) { failCandleOnce = false; throw new Error('temporary native socket failure'); }
  });

  // A working price socket first.
  service.subscribeToSymbol('EURUSD.pro', () => {}); await settle(); sockets[0].open();

  // Asking for candles must not throw, even though the candle socket fails.
  assert.doesNotThrow(() => service.subscribeCandle('EURUSD.pro', 'M1', () => {}));

  // Everything was stopped, so the price socket is closed too.
  assert.equal(sockets[0].readyState, 3);

  // After the jittered ~750 ms wait, both sockets are opened again.
  t.mock.timers.tick(1000); await settle();
  assert.equal(sockets.length, 3); assert.ok(sockets[2].url.endsWith('/ws/v2'));

  // Both subscribe what is wanted.
  sockets[1].open(); sockets[2].open();
  assert.deepEqual(sockets[1].sent[0].symbols, ['EURUSD.pro']);
  assert.equal(sockets[2].sent[0].channel, 'candles.EURUSD.pro.M1');
});

// RULE: a broker change removes all old prices, and a late message from the
// old broker's socket is ignored.
test('broker changes discard retained quotes and reject the old socket callback', async t => {
  const { sockets, service } = quoteHarness(t);

  // Get one price from the first broker.
  const ticks: any[] = []; service.subscribeToSymbol('EURUSD.pro', tick => ticks.push(tick)); await settle(); sockets[0].open();
  sockets[0].message({ symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1800000000000 });

  // Keep the old message handler, to call it after the change.
  const lateMessage = sockets[0].onmessage;

  // Switch to another broker: the old socket closes and the store is empty.
  setPublicBrokerContext(publicBrokerFixture('Other'));
  assert.equal(sockets[0].readyState, 3); assert.deepEqual(useTradingState.getState().quotes, {});

  // A late message through the old handler changes nothing.
  lateMessage?.({ data: JSON.stringify({ symbol: 'EURUSD.pro', bid: 9, ask: 10 }) });
  assert.equal(ticks.length, 1); assert.deepEqual(useTradingState.getState().quotes, {});

  // A new socket is opened for the new broker.
  await settle(); assert.equal(sockets.length, 2);
  assert.equal(new URL(sockets[1].url).searchParams.get('broker_id'), 'Other');
});

// RULE: a newly wanted symbol gets only its own catalog price, and a fast
// burst of live prices reaches the listener one by one, none skipped.
test('new quote demand seeds only its own snapshot and live bursts remain synchronous', async t => {
  // The catalog has prices for two symbols.
  const { sockets, service } = quoteHarness(t, [
    { symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1799999999000 },
    { symbol: 'GBPUSD.pro', bid: 1.3, ask: 1.4, time_ms: 1799999999000 },
  ]);

  const eur: any[] = []; const gbp: any[] = [];

  // Ask for EURUSD only: it gets its catalog price; GBPUSD is not stored.
  service.subscribeToSymbol('EURUSD.pro', tick => eur.push(tick));
  await settle(); sockets[0].open();
  assert.equal(eur.length, 1);
  assert.equal(useTradingState.getState().quotes['GBPUSD.PRO'], undefined);

  // Ask for GBPUSD: it gets its own catalog price; EURUSD gets nothing new.
  service.subscribeToSymbol('GBPUSD.pro', tick => gbp.push(tick));
  assert.equal(eur.length, 1); assert.equal(gbp.length, 1);

  // Send 500 live EURUSD prices quickly, each a little higher.
  for (let i = 0; i < 500; i++) {
    sockets[0].message({ symbol: 'EURUSD.pro', bid: 1 + i / 10_000, ask: 1.1 + i / 10_000, time_ms: 1800000000000 + i });
  }

  // All 500 arrived (plus the first one); the last one has the last bid.
  assert.equal(eur.length, 501, 'the indexed demand path must not batch away listener ticks');
  assert.equal(gbp.length, 1);
  assert.equal(eur.at(-1).bid, 1.0499);

  // An extra EURUSD listener comes and goes: no new socket, no replays.
  const stopDuplicate = service.subscribeToSymbol('EURUSD.pro', () => {});
  stopDuplicate();
  assert.equal(sockets.length, 1); assert.equal(eur.length, 501); assert.equal(gbp.length, 1);
});

// RULE: after the app comes back to the screen, candle loading by web
// request starts again even if an old, cancelled request never finished.
// The late answer of that old request is thrown away.
test('foreground candle polling resumes despite an unfinished aborted request and rejects its late response', async t => {
  const { sockets, service, visibility } = quoteHarness(t);

  // Keep the harness's fake web request for the catalog.
  const catalogFetch = globalThis.fetch;

  // Candle requests are kept here and only answered when the test says so.
  const requests: { signal: AbortSignal | null | undefined; resolve: (response: Response) => void }[] = [];

  // Candle requests wait; all other requests go to the catalog fake.
  globalThis.fetch = ((url, init) => String(url).includes('/candles/')
    ? new Promise<Response>(resolve => requests.push({ signal: init?.signal, resolve }))
    : catalogFetch(url, init)) as typeof fetch;

  // Ask for candles; the candle socket opens but never confirms.
  const bars: any[] = [];
  const stop = service.subscribeCandle('EURUSD.pro', 'M1', bar => bars.push(bar));
  await settle(); sockets[0].open();

  // After 3 s one candle web request is waiting.
  t.mock.timers.tick(3_000); await settle(); assert.equal(requests.length, 1);

  // App to the background: the waiting request is cancelled.
  visibility(false); assert.equal(requests[0].signal?.aborted, true);

  // App back: a new candle socket opens, and after 3 s a new request starts.
  visibility(true); await settle(); sockets[1].open();
  t.mock.timers.tick(3_000); await settle();
  assert.equal(requests.length, 2, 'an aborted old request must not block the resumed feed');

  // Helper: a candle answer with the given close price.
  const response = (close: number) => new Response(JSON.stringify({
    symbol: 'EURUSD.pro', timeframe: 'M1',
    candles: [{ time: 1800000000, open: 1, high: 10, low: .5, close, volume: 10 }],
  }));

  // The old request answers late: its candle is ignored.
  requests[0].resolve(response(9)); await settle();
  assert.equal(bars.length, 0, 'the previous lifecycle must not publish into the resumed chart');

  // The new request is still running, so no third request starts.
  t.mock.timers.tick(3_000); await settle();
  assert.equal(requests.length, 2, 'old cleanup must not clear the replacement request ownership');

  // The new request answers: its candle is delivered.
  requests[1].resolve(response(1.5)); await settle();
  assert.equal(bars.length, 1); assert.equal(bars[0].close, 1.5);

  // After the listener leaves, no more requests are made.
  stop(); t.mock.timers.tick(60_000); await settle(); assert.equal(requests.length, 2);
});

// RULE: going to the background and disposing free all catalog data held by
// the service. Coming back restores the demand and the symbol facts, without
// replaying old catalog prices.
test('suspending and disposing release public catalog indexes while resume restores demand and metadata', async t => {
  // The catalog has one price for EURUSD.
  const { sockets, service, visibility } = quoteHarness(t, [
    { symbol: 'EURUSD.pro', bid: 1, ask: 1.1, time_ms: 1799999999000 },
  ]);

  // Ask for prices and candles; open both sockets.
  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', tick => ticks.push(tick));
  service.subscribeCandle('EURUSD.pro', 'M1', () => {});
  await settle(); sockets.forEach(socket => socket.open());

  // Look inside the service at its private catalog data.
  const retained = service as unknown as {
    catalog: unknown; instrumentMetadata: Map<string, unknown>; snapshotQuotesBySymbol: Map<string, unknown>;
    wireSymbols: Map<string, string>; demandedWireSymbols: Set<string>; candleChannels: Map<string, unknown>;
  };

  // Helper: the catalog is gone and every index is empty.
  const assertReleased = () => {
    assert.equal(retained.catalog, null);
    for (const index of [retained.instrumentMetadata, retained.snapshotQuotesBySymbol,
      retained.wireSymbols, retained.demandedWireSymbols, retained.candleChannels]) assert.equal(index.size, 0);
  };

  // While running, the catalog is held.
  assert.ok(retained.catalog);

  // Background: everything is released.
  visibility(false); assertReleased();

  // Back on screen: two new sockets that subscribe the same things again.
  visibility(true); await settle(); assert.equal(sockets.length, 4);
  sockets[2].open(); sockets[3].open();
  assert.deepEqual(sockets[2].sent[0].symbols, ['EURUSD.pro']);
  assert.equal(sockets[3].sent[0].channel, 'candles.EURUSD.pro.M1');

  // The old catalog price was not sent again.
  assert.equal(ticks.length, 1, 'resume must not advance retained quote freshness through a catalog replay');

  // A live price arrives and has the decimals from the reloaded catalog.
  sockets[2].message({ symbol: 'EURUSD.pro', bid: 1.2, ask: 1.3, time_ms: 1800000000000 });
  assert.equal(ticks.length, 2); assert.equal(ticks[1].digits, 5);

  // Dispose: everything is released again.
  service.dispose(); assertReleased();
});

// RULE: guest mode preserves backend volume in the shared trading store and
// backfills catalog snapshot volume even when a live WS tick without volume arrives first.
test('guest mode stores backend volume in trading state and backfills catalog snapshot volume', async t => {
  const { sockets, service } = quoteHarness(t, [
    { symbol: 'EURUSD.pro', bid: 1.1, ask: 1.1002, volume: 0, tick_volume: 4407, time_ms: 1799999999000 },
  ]);

  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', tick => ticks.push(tick));
  await settle();

  // Catalog snapshot seeded tradingState with backend volume.
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.volume, 4407);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.volumeSource, 'backend');

  // A subsequent live WS tick without volume preserves the backend volume.
  sockets[0].open();
  sockets[0].message({ symbol: 'EURUSD.pro', bid: 1.1005, ask: 1.1007, time_ms: 1800000000000 });
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.bid, 1.1005);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.volume, 4407);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.volumeSource, 'backend');

  // A live WS tick carrying a newer volume updates tradingState immediately.
  sockets[0].message({ symbol: 'EURUSD.pro', bid: 1.1006, ask: 1.1008, volume: 5120, time_ms: 1800000001000 });
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.volume, 5120);
  assert.equal(ticks.at(-1)?.volume, 5120);
});

// RULE: a subscribe-handshake `{"type":"snapshot"}` carrying `tradable: false, market_state: "source_mismatch"`
// must neither block the immediately-following live `tradable: true` tick via `feedTickAt` nor downgrade
// an already-fresh live `tradable: true` quote on re-subscribe.
test('guest mode non-executable source_mismatch snapshot does not poison feedTickAt or downgrade live quotes', async t => {
  const { sockets, service } = quoteHarness(t, []);

  const ticks: any[] = [];
  service.subscribeToSymbol('EURUSD.pro', tick => ticks.push(tick));
  await settle();
  sockets[0].open();

  // 1. Cold-start handshake snapshot carries `source_mismatch` + `tradable: false` with a newer clock.
  sockets[0].message({
    type: 'snapshot',
    symbols: [{
      symbol: 'EURUSD.pro',
      bid: 1.1010,
      ask: 1.1012,
      quote_time_ms: 1800000005000,
      has_quote: true,
      fresh: true,
      stale: false,
      tradable: false,
      market_state: 'source_mismatch',
    }],
  });
  assert.equal(ticks.length, 1);
  assert.equal(ticks[0].fromFeedSnapshot, true);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.tradable, false);

  // 2. Real live incremental tick arrives with an earlier provider timestamp (`1800000004500`):
  //    must be ACCEPTED and make the quote tradable!
  sockets[0].message({
    type: 'ticks',
    ticks: [{
      symbol: 'EURUSD.pro',
      bid: 1.1011,
      ask: 1.1013,
      timestamp_ms: 1800000004500,
      stale: false,
      tradable: true,
    }],
  });
  assert.equal(ticks.length, 2);
  assert.equal(ticks[1].fromFeedSnapshot, undefined);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.tradable, true);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.bid, 1.1011);

  // 3. Another `source_mismatch` handshake snapshot arrives while the live quote is fresh:
  //    must be IGNORED so Buy/Sell buttons stay enabled!
  sockets[0].message({
    type: 'snapshot',
    symbols: [{
      symbol: 'EURUSD.pro',
      bid: 1.1009,
      ask: 1.1011,
      quote_time_ms: 1800000006000,
      has_quote: true,
      fresh: true,
      stale: false,
      tradable: false,
      market_state: 'source_mismatch',
    }],
  });
  assert.equal(ticks.length, 2);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.tradable, true);
  assert.equal(useTradingState.getState().quotes['EURUSD.PRO']?.bid, 1.1011);
});

test('guest socket suppresses outbound pings, pongs, resubscribes, and dials while lifecycle-suspended and resumes cleanly', async t => {
  const { sockets, service } = quoteHarness(t);
  t.after(() => {
    setTimedFetchBackgroundSuspended(false);
    setTimedFetchOtaReloadQuiesced(false);
  });

  // 1. Open guest feed while active.
  const unsub = service.subscribeToSymbol('EURUSD.PRO', () => {});
  t.after(unsub);
  await settle();
  assert.equal(sockets.length, 1);
  sockets[0].open();
  const sentBeforeSuspend = sockets[0].sent.length;

  // 2. Enter iOS `inactive`/background lifecycle suspension without tearing down the warm socket:
  //    watch() 3s ticks, server ping frames, and resubscribe cooldowns must emit ZERO outbound writes.
  setTimedFetchBackgroundSuspended(true);
  t.mock.timers.tick(30_000);
  sockets[0].message({ type: 'ping', timestamp: 1800000030000 });
  assert.equal(
    sockets[0].sent.length,
    sentBeforeSuspend,
    'PublicMarketSocketService must send zero outbound frames while lifecycle-suspended',
  );
  assert.equal(sockets.length, 1, 'Must not trigger silence restart dials while lifecycle-suspended');

  // 3. Lift lifecycle suspension: next watch() tick resumes normal heartbeat ping cleanly.
  setTimedFetchBackgroundSuspended(false);
  t.mock.timers.tick(3_000);
  assert.ok(
    sockets[0].sent.slice(sentBeforeSuspend).some((frame) => frame.type === 'ping'),
    'Normal heartbeat ping should resume once lifecycle suspension lifts',
  );

  // 4. Socket drops while lifecycle-suspended: reconnect dial is deferred until suspension lifts,
  //    then `subscribeTimedFetchLifecycle` immediately reconciles and opens a fresh socket.
  setTimedFetchBackgroundSuspended(true);
  sockets[0].close();
  t.mock.timers.tick(10_000);
  await settle();
  assert.equal(sockets.length, 1, 'Closed guest socket must not dial while lifecycle-suspended');

  setTimedFetchBackgroundSuspended(false);
  await settle();
  assert.equal(sockets.length, 2, 'Lifting lifecycle suspension must auto-resume deferred guest socket dial');
});
