// ============================================================================
// FILE: src/api/orrnnDemoPublicMarket.test.ts
// PURPOSE: Unit tests for `src/api/orrnnDemoPublicMarket.ts` verifying guest/public
//          broker scope selection, anonymous `/instruments` + `/quotes` catalog
//          joining, candle history fetching (including `/api/v1/candles` fallback),
//          quote snapshot decoding, stale broker-switch rejection, and linear-time
//          exact/normalized wire symbol indexing.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import the built-in Node test runner.
import test from 'node:test';

// Import public market functions and types under test.
import { getOrrnnDemoPublicMarketCatalog, getOrrnnDemoPublicCandles, getOrrnnDemoPublicQuotePayloads, isOrrnnDemoPublicMarketSelection, resolveOrrnnDemoPublicCandleTimeframe, resolvePublicWireSymbol, type OrrnnDemoPublicCatalog } from './orrnnDemoPublicMarket';

// Import public broker context setter to simulate guest broker selection in tests.
import { setPublicBrokerContext } from '../state/publicBrokerContext';

// Import the test fixture for a verified public broker context.
import { publicBrokerFixture } from '../testFixtures/publicBroker';

// Helper to construct a 200 OK JSON HTTP Response.
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

// Verify `isOrrnnDemoPublicMarketSelection` only returns true when not logged in and the exact verified broker is selected.
test('guest scope requires a selected verified broker and never activates for a different identity', () => {
  setPublicBrokerContext(null); assert.equal(isOrrnnDemoPublicMarketSelection({ brokerId: '', isLoggedIn: false }), false);
  setPublicBrokerContext(publicBrokerFixture());
  assert.equal(isOrrnnDemoPublicMarketSelection({ brokerId: 'Nexa', isLoggedIn: false }), true);
  assert.equal(isOrrnnDemoPublicMarketSelection({ brokerId: 'nexa', isLoggedIn: false }), false);
  assert.equal(isOrrnnDemoPublicMarketSelection({ brokerId: 'Nexa', isLoggedIn: true }), false);
  setPublicBrokerContext(null);
});

// Verify `getOrrnnDemoPublicMarketCatalog` joins enabled instruments with matching quotes using anonymous headers (`X-Broker-ID`, no auth).
test('catalog joins wrappers and exact symbols with snapshots under anonymous request policy', async t => {
  const original = fetch; t.after(() => { globalThis.fetch = original; setPublicBrokerContext(null); });
  setPublicBrokerContext(publicBrokerFixture());
  const requests: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), init });

    return String(url).endsWith('/instruments') ? json({ data: { instruments: [{ symbol: 'EURUSD.pro', digits: 5, tick_size: .00001 }, { symbol: 'DISABLED', enabled: false }] } })
      : json({ quotes: [{ symbol: 'EURUSD.pro', has_quote: false }, { symbol: 'UNAUTHORIZED', bid: 2, ask: 3 }] });
  }) as typeof fetch;

  const [first, second] = await Promise.all([getOrrnnDemoPublicMarketCatalog(), getOrrnnDemoPublicMarketCatalog()]);
  assert.strictEqual(first, second); assert.equal(requests.length, 2); assert.deepEqual(first.symbols, ['EURUSD.pro']);
  assert.equal(first.instruments[0].digits, 5); assert.equal(first.quotes.length, 1); assert.equal(first.quotes[0].has_quote, false);
  for (const { init } of requests) {
    const headers = new Headers(init?.headers); assert.equal(headers.get('X-Broker-ID'), 'Nexa');
    assert.equal(headers.has('Authorization'), false); assert.equal(headers.has('X-API-Key'), false); assert.equal(init?.credentials, 'omit');
  }
});

// Verify `getOrrnnDemoPublicCandles` deduplicates and sorts bars by timestamp, validates symbol/timeframe, and maps timeframes.
test('candle history preserves provider times/finality, sorts buckets, and validates the complete selection', async t => {
  const original = fetch; t.after(() => { globalThis.fetch = original; setPublicBrokerContext(null); });
  setPublicBrokerContext(publicBrokerFixture());
  let mismatch = false; const requests: string[] = [];
  globalThis.fetch = (async url => {
    const path = String(url); requests.push(path);
    if (path.endsWith('/instruments')) return json([{ symbol: 'EURUSD.pro' }]);
    if (path.endsWith('/quotes')) return json({ data: [] });

    return json({ symbol: mismatch ? 'OTHER' : 'EURUSD.pro', timeframe: 'M1', candles: [{ time: 160, closed: true }, { time: 100, closed: false }, { time: 160, closed: true, volume: 12 }] });
  }) as typeof fetch;

  const bars = await getOrrnnDemoPublicCandles('EURUSD.PRO', 'M1', 3);
  assert.equal(bars.symbol, 'EURUSD.pro'); assert.deepEqual(bars.candles, [{ time: 100, closed: false }, { time: 160, closed: true, volume: 12 }]);
  assert.ok(requests.some(url => url.includes('/candles/EURUSD.pro?timeframe=M1&limit=3')));
  await assert.rejects(getOrrnnDemoPublicCandles('UNKNOWN', 'M1'), /unavailable/);
  mismatch = true; await assert.rejects(getOrrnnDemoPublicCandles('EURUSD.pro', 'M1'), /mismatch/);
  assert.equal(resolveOrrnnDemoPublicCandleTimeframe('W1'), '1w'); assert.equal(resolveOrrnnDemoPublicCandleTimeframe('MN'), '1M'); assert.equal(resolveOrrnnDemoPublicCandleTimeframe('INVALID'), null);
});

// Verify `getOrrnnDemoPublicQuotePayloads` extracts rows from `snapshot`, `ticks`, `quotes`, or single quote objects without inventing prices.
test('snapshot availability rows reach the decoder without manufacturing zero prices', () => {
  const unavailable = { symbol: 'EURUSD', has_quote: false, market_state: 'no_quote' };
  assert.deepEqual(getOrrnnDemoPublicQuotePayloads({ type: 'snapshot', symbols: [unavailable] }), [unavailable]);
  const quote = { symbol: 'EURUSD', bid: 1, ask: 2 };
  assert.deepEqual(getOrrnnDemoPublicQuotePayloads({ type: 'ticks', ticks: [quote] }), [quote]);
  assert.deepEqual(getOrrnnDemoPublicQuotePayloads(quote), [quote]);
});

// Verify switching the public broker context mid-request rejects the stale in-flight catalog response.
test('a broker switch rejects stale in-flight catalog responses', async t => {
  const original = fetch; t.after(() => { globalThis.fetch = original; setPublicBrokerContext(null); });
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  setPublicBrokerContext(publicBrokerFixture());
  globalThis.fetch = (async url => { await gate; return String(url).endsWith('/instruments') ? json([{ symbol: 'EURUSD' }]) : json([]); }) as typeof fetch;
  const pending = getOrrnnDemoPublicMarketCatalog(); setPublicBrokerContext(publicBrokerFixture('Other')); release();
  await assert.rejects(pending, /changed/);
});

// Verify `resolvePublicWireSymbol` prefers exact matches, rejects ambiguous case-normalized collisions, and never strips suffixes.
test('wire symbol index preserves exact spelling, ambiguity rejection and broker suffix identity', () => {
  const catalog: OrrnnDemoPublicCatalog = {
    symbols: ['EURUSD.pro', 'EURUSD.PRO', 'EURUSD', 'XAUUSDm'],
    timeframes: [], instruments: [], quotes: [],
  };

  assert.equal(resolvePublicWireSymbol('EURUSD.pro', catalog), 'EURUSD.pro');
  assert.equal(resolvePublicWireSymbol('EURUSD.PRO', catalog), 'EURUSD.PRO');
  assert.equal(resolvePublicWireSymbol('eurusd.pro', catalog), null);
  assert.equal(resolvePublicWireSymbol('eurusd', catalog), 'EURUSD');
  assert.equal(resolvePublicWireSymbol('xauusdm', catalog), 'XAUUSDm');
  assert.equal(resolvePublicWireSymbol('XAUUSD', catalog), null);
  assert.equal(resolvePublicWireSymbol('MISSING', catalog), null);
  const refreshed = { ...catalog, symbols: ['EURUSD.PRO'] };
  assert.equal(resolvePublicWireSymbol('eurusd.pro', refreshed), 'EURUSD.PRO');
  assert.equal(resolvePublicWireSymbol('eurusd.pro', catalog), null);
});

// Verify `resolvePublicWireSymbol` builds its WeakMap index in O(N) once and performs subsequent lookups in O(1).
test('large catalogs are indexed once across continuous wire symbol lookups', () => {
  let elementReads = 0;
  const symbols = new Proxy(Array.from({ length: 5_000 }, (_, index) => `SYMBOL-${index}.pro`), {
    get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/.test(key)) elementReads += 1;
      return Reflect.get(target, key, receiver);
    },
  });

  const catalog: OrrnnDemoPublicCatalog = { symbols, timeframes: [], instruments: [], quotes: [] };
  assert.equal(resolvePublicWireSymbol('symbol-4999.pro', catalog), 'SYMBOL-4999.pro');
  const initialReads = elementReads;
  assert.ok(initialReads <= symbols.length * 2, 'index construction is linear');
  for (let index = 0; index < 1_000; index += 1) {
    assert.equal(resolvePublicWireSymbol(`symbol-${index}.pro`, catalog), `SYMBOL-${index}.pro`);
  }

  assert.equal(elementReads, initialReads, 'warm lookups do not walk the instrument list');
});

// Verify `getOrrnnDemoPublicCandles` falls back to `/api/v1/candles` when `/api/v2/candles/{symbol}` returns an empty array.
test('public candle history falls back to /api/v1/candles when /api/v2/candles returns empty rows on weekend crypto feeds', async t => {
  const original = fetch; t.after(() => { globalThis.fetch = original; setPublicBrokerContext(null); });
  setPublicBrokerContext(publicBrokerFixture());
  const requests: string[] = [];
  globalThis.fetch = (async url => {
    const path = String(url); requests.push(path);
    if (path.endsWith('/instruments')) return json([{ symbol: 'BTCUSD' }]);
    if (path.endsWith('/quotes')) return json({ data: [] });
    if (path.includes('/api/v2/candles/BTCUSD')) return json({ symbol: 'BTCUSD', timeframe: 'M1', candles: [] });
    if (path.includes('/api/v1/candles?symbol=BTCUSD&tf=1m&limit=5')) {
      return json({ symbol: 'BTCUSD', tf: '1m', count: 2, candles: [{ time: 1700000060, open: 67000, high: 67100, low: 66950, close: 67050, volume: 3 }, { time: 1700000000, open: 66900, high: 67000, low: 66850, close: 67000, volume: 2 }] });
    }

    return json({ candles: [] });
  }) as typeof fetch;

  const bars = await getOrrnnDemoPublicCandles('BTCUSD', 'M1', 5);
  assert.equal(bars.symbol, 'BTCUSD');
  assert.equal(bars.count, 2);
  assert.equal((bars.candles[0] as any).time, 1700000000);
  assert.equal((bars.candles[1] as any).time, 1700000060);
  assert.ok(requests.some(url => url.includes('/api/v1/candles?symbol=BTCUSD&tf=1m&limit=5')));
});
