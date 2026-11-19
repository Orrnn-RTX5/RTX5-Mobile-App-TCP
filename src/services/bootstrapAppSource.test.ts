// =============================================================================
// FILE: src/services/bootstrapAppSource.test.ts
//
// WHAT THIS FILE DOES:
//   Source-contract test suite for `src/services/bootstrapApp.ts` (and its
//   integration with `src/features/auth/GuestFlowHost.tsx`). Reads the source
//   files as plain text and verifies that:
//     1. Realtime WebSocket connection and quote subscriptions start before the
//        six parallel HTTP snapshots, and each snapshot commits as it resolves.
//     2. One `/account/{login}` response seeds both the detail and summary
//        caches and updates the account display name.
//     3. Every request and cache commit is bound to the active session's
//        `cacheNamespace` and provenance.
//     4. Authentication joins in-flight bootstrap work via `waitFor: 'trading'`
//        and gates only on `mePromise`, `accountsPromise`, and `instrumentsPromise`.
//     5. Account metrics use `extractLiveAccountMetrics` without client-side
//        recomputation of missing server fields.
//
// RUN IT:
//   node ./scripts/run-tsx-cli.js --test src/services/bootstrapAppSource.test.ts
// =============================================================================

// Import strict assertion helpers, filesystem reader, path resolver, and Node's test runner.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: reads `src/services/bootstrapApp.ts` as UTF-8 text.
const source = () => readFileSync(resolve(process.cwd(), 'src/services/bootstrapApp.ts'), 'utf8');

// TEST 1: Verifies that `bootstrapApp.ts` connects realtime sockets first, launches all six snapshot
// promises in parallel, commits each as it resolves, and avoids retired v2 endpoints.
test('bootstrap applies live data as each startup request resolves', () => {
  const bootstrapSource = source();

  // Locate the character positions of the socket connect call, the six snapshot promises, and `Promise.all`.
  const realtimeConnectIndex = bootstrapSource.indexOf('brokerRealtimeService.connect()');
  const mePromiseIndex = bootstrapSource.indexOf("const mePromise = requestJson('/auth/me')");
  const accountsPromiseIndex = bootstrapSource.indexOf('const accountsPromise = accountLogin');
  const positionsPromiseIndex = bootstrapSource.indexOf('const positionsPromise = accountLogin');
  const ordersPromiseIndex = bootstrapSource.indexOf('const ordersPromise = accountLogin');
  const instrumentsPromiseIndex = bootstrapSource.indexOf("const instrumentsPromise = requestJson('/instruments', () => fetchInstrumentCatalogResponse(cacheNamespace)).then");
  const marketStatusPromiseIndex = bootstrapSource.indexOf("const marketStatusPromise = requestJson('/market/status').then");
  const promiseAllIndex = bootstrapSource.indexOf('const complete = Promise.all([');

  // Verify `brokerRealtimeService.connect()` appears before `mePromise`.
  assert.ok(realtimeConnectIndex > -1 && realtimeConnectIndex < mePromiseIndex);

  // Verify `quotesWsService` is imported and warms subscriptions with `warmSymbols`.
  assert.match(bootstrapSource, /import \{ quotesWsService \} from '\.\.\/api\/ws\/quotesSocket'/);
  assert.match(bootstrapSource, /quotesWsService\.setSubscriptions\(warmSymbols\)/);

  // Verify all six snapshot promises exist in the file.
  assert.notEqual(mePromiseIndex, -1);
  assert.notEqual(accountsPromiseIndex, -1);
  assert.notEqual(positionsPromiseIndex, -1);
  assert.notEqual(ordersPromiseIndex, -1);
  assert.notEqual(instrumentsPromiseIndex, -1);
  assert.notEqual(marketStatusPromiseIndex, -1);

  // Verify `const complete = Promise.all([` comes after all six promises are started.
  assert.ok(promiseAllIndex > marketStatusPromiseIndex);

  // Verify `accountsPromise` calls `fetchAccountSnapshotResponse(accountLogin)` and updates live metrics.
  assert.match(bootstrapSource, /accountsPromise = accountLogin[\s\S]*requestJson\(buildAccountDetailPath\(accountLogin\), \(\) => fetchAccountSnapshotResponse\(accountLogin\)\)[\s\S]*updateAccountMetricsFromBootstrap\(accounts, accountLogin\)/);

  // Verify `accountsPromise` maps the row and writes `snapshots.detail` to `detailKey`.
  assert.match(
    bootstrapSource,
    /const detailKey = getAccountDetailQueryKey\(cacheNamespace, Number\(accountLogin\)\)[\s\S]*mapBootstrapAccountRow\([\s\S]*appQueryClient\.getQueryData<TradingAccount>\(detailKey\)[\s\S]*setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/,
  );

  // Verify `mapBootstrapAccountRow` delegates to `mapRawAccount(selected, previous)`.
  assert.match(
    bootstrapSource,
    /const mapBootstrapAccountRow = \([\s\S]*mapRawAccount\(selected, previous\)/,
  );

  // Verify `beginAccountEnvironmentRefresh` and `commitActiveAccountEnvironmentPayload` are wired in.
  assert.match(
    bootstrapSource,
    /const accountEnvironmentRefresh = beginAccountEnvironmentRefresh\(activeProvenance\)[\s\S]*commitActiveAccountEnvironmentPayload\([\s\S]*accounts,[\s\S]*activeProvenance,[\s\S]*accountEnvironmentRefresh/,
  );

  // Verify `positionsPromise` fetches `/positions/${encodedAccountLogin}` and applies the snapshot.
  assert.match(bootstrapSource, /positionsPromise = accountLogin[\s\S]*requestJson\(`\/positions\/\$\{encodedAccountLogin\}`\)[\s\S]*applyPositionsSnapshot\(resolvedRows, accountLogin/);

  // Verify legacy `limit=50&offset=0` query params are not used.
  assert.doesNotMatch(bootstrapSource, /limit=50&offset=0/);

  // Verify `ordersPromise` fetches `/orders/${encodedAccountLogin}` and writes to `getOrdersByLoginQueryKey`.
  assert.match(bootstrapSource, /ordersPromise = accountLogin[\s\S]*requestJson\(`\/orders\/\$\{encodedAccountLogin\}`\)[\s\S]*getOrdersByLoginQueryKey\(cacheNamespace, Number\(accountLogin\)\)/);

  // Verify retired un-scoped or v2 endpoints never appear anywhere in `bootstrapApp.ts`.
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/accounts'\)/);
  assert.doesNotMatch(bootstrapSource, /getAccountsListQueryKey|ACCOUNTS_LIST_PATH|'\/accounts'|'\/exposure'|\/api\/mt5/);
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/positions'\)/);
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/orders'\)/);

  // Verify `instrumentsPromise` primes the instrument metadata cache and seeds the v3 symbol catalog query.
  assert.match(bootstrapSource, /instrumentsPromise = requestJson\('\/instruments', \(\) => fetchInstrumentCatalogResponse\(cacheNamespace\)\)\.then\(\(result\) =>[\s\S]*primeInstrumentMetaCacheFromCatalogPayload\(instruments, cacheNamespace\)/);
  assert.match(bootstrapSource, /setQueryData\([\s\S]*\['market', cacheNamespace, 'symbols', 'instrument-catalog-v3'\],[\s\S]*extractMarketSymbols\(instruments\)/);

  // Verify legacy `favorites=true` and `setInstrumentSpecs` are absent.
  assert.doesNotMatch(bootstrapSource, /favorites=true|\['instruments', cacheNamespace, 'favorites'\]/);
  assert.doesNotMatch(bootstrapSource, /setInstrumentSpecs/);

  // Verify `marketStatusPromise` normalizes rows and seeds per-symbol `getMarketStatusQueryKey` entries.
  assert.match(bootstrapSource, /marketStatusPromise = requestJson\('\/market\/status'\)\.then\(\(result\) =>[\s\S]*const marketStatus = normalizeMarketStatusListPayload\(payload\)[\s\S]*setQueryData\(getMarketStatusQueryKey\(cacheNamespace, row\.symbol\), row\)/);
  assert.doesNotMatch(bootstrapSource, /\['marketStatus', cacheNamespace\]/);
});

// TEST 2: Verifies that a single account response seeds both `detailKey` and `summaryKey` and updates `name`.
test('one bootstrap account response seeds both dashboard account caches and its display name', () => {
  const bootstrapSource = source();

  // Verify `mapBootstrapAccountRow` produces `summary` via `mapAccountSummaryApiResponse`.
  assert.match(bootstrapSource, /summary: mapAccountSummaryApiResponse\(selected as AccountSummaryApiResponse, previousSummary\)/);

  // Verify `summaryKey` is built and read from `appQueryClient`.
  assert.match(bootstrapSource, /const summaryKey = getAccountSummaryQueryKey\(cacheNamespace, accountLogin\)/);
  assert.match(bootstrapSource, /appQueryClient\.getQueryData<AccountSummary>\(summaryKey\)/);

  // Slice the `accountsPromise` commit callback up to `const positionsPromise`.
  const commit = bootstrapSource.slice(
    bootstrapSource.indexOf('commitBootstrapResponse(result, cacheNamespace, (accounts)'),
    bootstrapSource.indexOf('const positionsPromise'),
  );

  // Verify both `detailKey` and `summaryKey` are written and `updateAccountDetails` updates `name`.
  assert.match(commit, /setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/);
  assert.match(commit, /setQueryData<AccountSummary>\(summaryKey, snapshots.summary\)/);
  assert.match(commit, /updateAccountDetails\(\{[\s\S]*name: snapshots.detail.name/);
});

// TEST 3: Verifies that `bootstrapApp.ts` enforces session capture, provenance, account login, and `cacheNamespace` on all commits.
test('bootstrap binds every parsed response and cache write to one session namespace', () => {
  const bootstrapSource = source();

  assert.match(bootstrapSource, /const sessionCapture = captureActiveBrokerSession\(\)/);
  assert.match(bootstrapSource, /const activeProvenance = getActiveBrokerSessionProvenance\(sessionCapture\.session\)/);
  assert.match(bootstrapSource, /options\.expectedProvenance\.cacheNamespace !== activeProvenance\.cacheNamespace/);
  assert.match(bootstrapSource, /!isActiveBrokerSessionProvenanceCurrent\(options\.expectedProvenance\)/);
  assert.match(bootstrapSource, /requestedAccountLogin !== sessionCapture\.session\.accountLogin/);
  assert.match(bootstrapSource, /const cacheNamespace = sessionCapture\.session\.cacheNamespace/);
  assert.match(bootstrapSource, /brokerApi\.getJsonResponse<T>\(endpoint\)/);
  assert.match(bootstrapSource, /brokerApi\.commitJsonResponse\(result, cacheNamespace, commit\)/);
  assert.match(bootstrapSource, /commitActiveAccountEnvironmentPayload/);
  assert.match(bootstrapSource, /error instanceof StaleBrokerSessionError/);
});

// TEST 4: Verifies that `ready` awaits only `[mePromise, accountsPromise, instrumentsPromise]` and unlocks trading,
// and that `GuestFlowHost.tsx` uses `waitFor: 'trading'`.
test('authentication joins current bootstrap work and waits only for verified trading snapshots', () => {
  const bootstrapSource = source();

  // Verify `requestKey` combines `cacheNamespace` and `credentialGeneration` and passes `options.waitFor ?? 'complete'`.
  assert.match(bootstrapSource, /const requestKey = `\$\{activeProvenance.cacheNamespace\}:\$\{activeProvenance.credentialGeneration\}`/);
  assert.match(bootstrapSource, /joinBootstrapRequest\(requestKey, options.waitFor \?\? 'complete'/);

  // Slice the `ready` block between `const ready = Promise.all(` and `const complete = Promise.all(`.
  const ready = bootstrapSource.slice(
    bootstrapSource.indexOf('const ready = Promise.all('),
    bootstrapSource.indexOf('const complete = Promise.all('),
  );

  // Verify `ready` awaits only the three core promises, calls `acceptTradingHydration`, and never references the ancillary promises.
  assert.match(ready, /Promise.all\(\[mePromise, accountsPromise, instrumentsPromise\]\)/);
  assert.match(ready, /acceptTradingHydration\(cacheNamespace, me, accounts, instruments\)/);
  assert.doesNotMatch(ready, /positionsPromise|ordersPromise|marketStatusPromise/);

  // Verify `GuestFlowHost.tsx` requests `waitFor: 'trading'` and checks `acceptTradingHydration` before `completeAuthenticatedFlow`.
  const auth = readFileSync(resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'), 'utf8');
  assert.match(auth, /expectedProvenance: getActiveBrokerSessionProvenance\(capture.session\), waitFor: 'trading'/);
  assert.ok(auth.indexOf('!acceptTradingHydration(') < auth.indexOf('completeAuthenticatedFlow(attempt'));
});

// TEST 5: Verifies that `updateAccountMetricsFromBootstrap` uses `extractLiveAccountMetrics` and never recomputes missing server metrics.
test('bootstrap account metrics accepts common backend account aliases', () => {
  const bootstrapSource = source();

  assert.match(bootstrapSource, /const unwrapAccountRows = \(value: unknown\): unknown\[\] => \{/);
  assert.match(bootstrapSource, /import \{ extractLiveAccountMetrics \} from '\.\.\/api\/ws\/accountSocket\.helpers'/);
  assert.match(bootstrapSource, /const parsedMetrics = extractLiveAccountMetrics\(record\) \?\? \{\}/);
  assert.match(bootstrapSource, /typeof value === 'string' && value\.trim\(\) === ''/);
  assert.match(bootstrapSource, /const freeMargin = parsedMetrics\.margin_free;/);

  // Verify no local fallback formulas for margin level, equity, or free margin exist.
  assert.doesNotMatch(bootstrapSource, /\(equity \/ margin\) \* 100|balance \+ \(credit \?\? 0\) \+ \(floating \?\? 0\)|equity - margin/);
  assert.match(bootstrapSource, /useLiveAccountState\.getState\(\)\.applyMetricsSnapshot\(liveMetrics\)/);
  assert.match(bootstrapSource, /setAccount merges partial snapshots/);
  assert.doesNotMatch(bootstrapSource, /const margin = Number\(record\./);
});
