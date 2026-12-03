// ============================================================================
// FILE: src/state/sessionCacheIsolationSource.test.ts
//
// WHAT THIS FILE DOES:
// Source-level contract test suite verifying that open-position caches,
// persisted chart candle caches, market/instrument queries, and session
// teardown logic are strictly isolated by the immutable `cacheNamespace` of
// the active broker session so data can never bleed across account switches.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import `readFileSync` to inspect source files directly from disk.
import { readFileSync } from 'node:fs';

// Import `resolve` to construct absolute paths from the workspace root.
import { resolve } from 'node:path';

// Import the test runner from Node's built-in test module.
import test from 'node:test';

// Helper that reads a workspace source file as a UTF-8 string.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Test 1: Open-position AsyncStorage cache keys and hydration checks must bind to the immutable session `cacheNamespace`.
test('open-position cache is bound to the immutable active-session namespace', () => {
  // Read `positionsState.ts` source text.
  const source = readSource('src/state/positionsState.ts');

  // Verify the shared v2 cache prefix is used.
  assert.match(source, /OPEN_POSITIONS_CACHE_PREFIX = OPEN_POSITIONS_SESSION_CACHE_STORAGE_PREFIX/);

  // Verify cache keys are derived from `cacheNamespace` rather than bare `accountLogin`.
  assert.match(source, /getOpenPositionsCacheKey = \(cacheNamespace: string\)/);
  assert.match(source, /cacheNamespace: scope\.cacheNamespace/);

  // Verify session identity is re-checked against the active broker session.
  assert.match(source, /isActiveBrokerSessionCurrent\(scope\.identity\)/);

  // Verify hydration re-checks `isPositionsCacheScopeCurrent(cacheScope)` immediately after awaiting `readCachedOpenPositions`.
  assert.match(source, /const cachedPositions = await readCachedOpenPositions\(cacheScope\);[\s\S]*if \(!isPositionsCacheScopeCurrent\(cacheScope\)\)/);

  // Ensure legacy login-only cache keys and unvalidated JSON array casts are absent.
  assert.doesNotMatch(source, /getOpenPositionsCacheKey\(accountLogin\)/);
  assert.doesNotMatch(source, /JSON\.parse\(rawValue\)[\s\S]{0,160}\? payload\s*:/);
});

// Test 2: `resetPositionsSessionState` must cancel pending timers/maps and run automatically on session `'transition'`.
test('position reset cancels deferred writes and clears prior-session memory', () => {
  const source = readSource('src/state/positionsState.ts');

  // Verify `resetPositionsSessionState` is exported and clears the debounce timer and all session maps.
  assert.match(source, /export const resetPositionsSessionState = \(\): void => \{/);
  assert.match(source, /clearTimeout\(openPositionsCacheWriteTimer\)/);
  assert.match(source, /pendingOpenPositionsCacheWrites\.clear\(\)/);
  assert.match(source, /latestOpenPositionsCacheSignatureByNamespace\.clear\(\)/);
  assert.match(source, /positionsRateLimitUntilByNamespace\.clear\(\)/);
  assert.match(source, /optimisticCloseUntilByPositionId\.clear\(\)/);

  // Verify the active broker session listener triggers `resetPositionsSessionState()` on `'transition'`.
  assert.match(source, /event\.type === 'transition'[\s\S]*resetPositionsSessionState\(\)/);
});

// Test 3: `scheduleOpenPositionsCacheWrite` must compare the structural signature before queueing a write, deferring `normalizeCachedPositions` until `flushOpenPositionsCacheWrites`.
test('open-position cache skips market-only ticks before rebuilding or writing the payload', () => {
  const source = readSource('src/state/positionsState.ts').replace(/\r\n/g, '\n');

  const flushFnStart = source.indexOf('const flushOpenPositionsCacheWrites = () => {');
  const scheduleFnStart = source.indexOf('const scheduleOpenPositionsCacheWrite = (');
  const readFnStart = source.indexOf('const readCachedOpenPositions = async (');
  assert.ok(flushFnStart >= 0 && scheduleFnStart > flushFnStart && readFnStart > scheduleFnStart);

  const flushFn = source.slice(flushFnStart, scheduleFnStart);
  const scheduleFn = source.slice(scheduleFnStart, readFnStart);

  // Locate the signature gate and the queued write inside `scheduleOpenPositionsCacheWrite`.
  const signatureGate = scheduleFn.indexOf(
    'latestOpenPositionsCacheSignatureByNamespace.get(scope.cacheNamespace) === signature',
  );
  const queueWrite = scheduleFn.indexOf('pendingOpenPositionsCacheWrites.set(', signatureGate);

  // Confirm the signature gate returns before queueing a write and normalization stays deferred to flush.
  assert.ok(signatureGate >= 0);
  assert.ok(queueWrite > signatureGate);
  assert.doesNotMatch(scheduleFn, /normalizeCachedPositions\(/);
  assert.match(flushFn, /const normalizedPositions = normalizeCachedPositions\(positions\)/);
  assert.match(flushFn, /positions: normalizedPositions/);
  assert.match(scheduleFn, /const signature = buildOpenPositionsCacheSignature\(positions\)/);
  assert.match(scheduleFn, /latestOpenPositionsCacheSignatureByNamespace\.set\(scope\.cacheNamespace, signature\)/);
  assert.match(flushFn, /latestOpenPositionsCacheSignatureByNamespace\.delete\(scope\.cacheNamespace\)/);
});

// Test 4: Persisted chart candle cache must also namespace its AsyncStorage keys and guard async reads/writes.
test('persisted candle cache is session-namespaced and guards async hydration and writes', () => {
  const source = readSource('src/domain/candles/state/persistedCandleCache.ts');

  assert.match(source, /STORAGE_KEY_PREFIX = CANDLE_SESSION_CACHE_STORAGE_PREFIX/);
  assert.match(source, /getPersistedCandleStorageKey = \(cacheNamespace: string\)/);
  assert.match(source, /parsed\.cacheNamespace !== expectedCacheNamespace/);
  assert.match(source, /await readStorage\(scope\);[\s\S]*if \(!isCandleCacheScopeCurrent\(scope\)\)/);
  assert.match(source, /AsyncStorage\.setItem\([\s\S]*getPersistedCandleStorageKey\(scope\.cacheNamespace\)/);
  assert.doesNotMatch(source, /AsyncStorage\.getItem\(STORAGE_KEY\)/);
});

// Test 5: `resetPersistedCandleCacheSession` must cancel write timers and clear in-memory candles on session `'transition'`.
test('persisted candle reset cancels timers and clears in-memory candles', () => {
  const source = readSource('src/domain/candles/state/persistedCandleCache.ts');

  assert.match(source, /export const resetPersistedCandleCacheSession = \(\): void => \{/);
  assert.match(source, /for \(const timer of writeTimers\.values\(\)\)[\s\S]*clearTimeout\(timer\)/);
  assert.match(source, /pendingWrites\.clear\(\)/);
  assert.match(source, /hydrationPromises\.clear\(\)/);
  assert.match(source, /useTradingState\.setState\(\{ candles: \{\} \}\)/);
  assert.match(source, /event\.type === 'transition'[\s\S]*resetPersistedCandleCacheSession\(\)/);
});

// Test 6: Market symbol and instrument metadata queries must key by `cacheNamespace` and commit via `commitApiJson`.
test('market and instrument queries use the active epoch namespace and guarded JSON commits', () => {
  const market = readSource('src/query/market.ts');
  const instruments = readSource('src/query/instruments.ts');
  const instrumentApi = readSource('src/api/instruments.ts');

  assert.match(market, /const authenticatedCacheNamespace = getSessionQueryCacheNamespace\(session\)/);
  assert.match(
    market,
    /const cacheNamespace = isPublicDemoMarket[\s\S]*\? ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE[\s\S]*: authenticatedCacheNamespace/,
  );

  assert.match(market, /queryKey: \['market', cacheNamespace, 'symbols', 'instrument-catalog-v3'\]/);
  assert.match(market, /if \(isPublicDemoMarket\) \{[\s\S]*getOrrnnDemoPublicMarketCatalog\(\)[\s\S]*return catalog\.symbols/);
  assert.match(market, /fetchInstrumentCatalogResponse\(authenticatedCacheNamespace\)/);
  assert.match(market, /commitApiJson\(result, authenticatedCacheNamespace/);
  assert.match(market, /primeInstrumentMetaCacheFromCatalogPayload\(data, authenticatedCacheNamespace\)/);
  assert.doesNotMatch(market, /placeholderData: \(previousData\) => previousData/);

  assert.match(instruments, /INSTRUMENT_META_QUERY_VERSION = 'instrument-meta-v4'/);
  assert.match(instruments, /queryKey: \['instrument', cacheNamespace, INSTRUMENT_META_QUERY_VERSION, normalizedSymbol\]/);
  assert.match(instruments, /fetchInstrumentMeta\(symbol, cacheNamespace\)/);
  assert.match(instrumentApi, /commitApiJson\(result, cacheNamespace/);
  assert.match(instrumentApi, /primeInstrumentMetaCacheFromCatalogPayload\(catalog, cacheNamespace\)/);
});

// Test 7: `brokerSessionCoordinator` teardown must cancel and remove all queries except broker-directory and public demo market queries.
test('session teardown preserves only broker-directory and tokenless public-market queries', () => {
  const coordinator = readSource('src/services/brokerSessionCoordinator.ts');

  assert.match(coordinator, /ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE/);
  assert.match(
    coordinator,
    /const isSessionIndependentQuery = \(queryKey: readonly unknown\[\]\) =>[\s\S]*queryKey\[0\] === BROKER_SERVERS_KEY[\s\S]*queryKey\.includes\(ORRNN_DEMO_PUBLIC_CACHE_NAMESPACE\)/,
  );

  assert.match(
    coordinator,
    /appQueryClient\.cancelQueries\(\{[\s\S]*predicate: \(query\) => !isSessionIndependentQuery\(query\.queryKey\)/,
  );

  assert.match(
    coordinator,
    /appQueryClient\.removeQueries\(\{[\s\S]*predicate: \(query\) => !isSessionIndependentQuery\(query\.queryKey\)/,
  );
});

// Test 8: Candle history fetch, query, in-memory merge, and disk persistence must propagate `ActiveBrokerSessionProvenance`.
test('candle history parse, query, memory merge, and disk persist share one provenance', () => {
  const api = readSource('src/domain/candles/api/candles.ts');
  const query = readSource('src/domain/candles/query/candles.ts');
  const cache = readSource('src/domain/candles/state/candleCache.ts');
  const persisted = readSource('src/domain/candles/state/persistedCandleCache.ts');

  assert.match(api, /apiJsonClient<unknown>/);
  assert.match(api, /commitApiJson\(result, cacheNamespace/);
  assert.match(api, /provenance: ActiveBrokerSessionProvenance/);
  assert.match(query, /candleKeys\.history\(cacheNamespace/);
  assert.match(query, /commitCandleHistoryResponse\(res/);
  assert.match(query, /provenance: current\.provenance/);
  assert.match(cache, /isActiveBrokerSessionProvenanceCurrent\(provenance\)/);
  assert.match(cache, /persistCanonicalCandleCache\(normalized\.symbol, normalized\.timeframe, nextCandles, provenance\)/);
  assert.match(persisted, /captureCandleCacheScope\(provenance\)/);
  assert.match(persisted, /expectedProvenance\.cacheNamespace !== capture\.session\.cacheNamespace/);
});
