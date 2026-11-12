// =============================================================================
// TEST FILE for: bootstrapApp.ts  (text check)
//
// HOW IT WORKS
// This test does not run the code. It opens bootstrapApp.ts as plain text and
// checks that the right lines are there, in the right order, that only the
// allowed web addresses are used, and that some forbidden ones are NOT there.
// The word "match" below means "the text must contain this pattern".
//
// RUN IT: node ./scripts/run-tsx-cli.js --test src/services/bootstrapAppSource.test.ts
// =============================================================================

// Test tools: assert = checker, readFileSync = read a file, resolve = build a
// file path, test = define one test case.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read bootstrapApp.ts as text (fresh each time it is called).
const source = () => readFileSync(resolve(process.cwd(), 'src/services/bootstrapApp.ts'), 'utf8');

// TEST 1: all six requests start together, the live connection opens first,
// each answer is stored when it arrives, and only allowed addresses are used.
test('bootstrap applies live data as each startup request resolves', () => {
  const bootstrapSource = source();

  // Find where each important line is in the file (-1 means "not found").
  const realtimeConnectIndex = bootstrapSource.indexOf('brokerRealtimeService.connect()');
  const mePromiseIndex = bootstrapSource.indexOf("const mePromise = requestJson('/auth/me')");
  const accountsPromiseIndex = bootstrapSource.indexOf('const accountsPromise = accountLogin');
  const positionsPromiseIndex = bootstrapSource.indexOf('const positionsPromise = accountLogin');
  const ordersPromiseIndex = bootstrapSource.indexOf('const ordersPromise = accountLogin');
  const instrumentsPromiseIndex = bootstrapSource.indexOf("const instrumentsPromise = requestJson('/instruments', () => fetchInstrumentCatalogResponse(cacheNamespace)).then");
  const marketStatusPromiseIndex = bootstrapSource.indexOf("const marketStatusPromise = requestJson('/market/status').then");
  const promiseAllIndex = bootstrapSource.indexOf('const complete = Promise.all([');

  // The live connection is opened before the first request starts.
  assert.ok(realtimeConnectIndex > -1 && realtimeConnectIndex < mePromiseIndex);
  // The saved symbols start the live price feed.
  assert.match(bootstrapSource, /import \{ quotesWsService \} from '\.\.\/api\/ws\/quotesSocket'/);
  assert.match(bootstrapSource, /quotesWsService\.setSubscriptions\(warmSymbols\)/);
  // All six requests exist...
  assert.notEqual(mePromiseIndex, -1);
  assert.notEqual(accountsPromiseIndex, -1);
  assert.notEqual(positionsPromiseIndex, -1);
  assert.notEqual(ordersPromiseIndex, -1);
  assert.notEqual(instrumentsPromiseIndex, -1);
  assert.notEqual(marketStatusPromiseIndex, -1);
  // ...and the "wait for all six" step comes after them.
  assert.ok(promiseAllIndex > marketStatusPromiseIndex);
  // The account request uses the single-account address and updates the live
  // money numbers.
  assert.match(bootstrapSource, /accountsPromise = accountLogin[\s\S]*requestJson\(buildAccountDetailPath\(accountLogin\), \(\) => fetchAccountSnapshotResponse\(accountLogin\)\)[\s\S]*updateAccountMetricsFromBootstrap\(accounts, accountLogin\)/);
  // The account reply fills the account detail cache.
  assert.match(
    bootstrapSource,
    /const detailKey = getAccountDetailQueryKey\(cacheNamespace, Number\(accountLogin\)\)[\s\S]*mapBootstrapAccountRow\([\s\S]*appQueryClient\.getQueryData<TradingAccount>\(detailKey\)[\s\S]*setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/,
  );
  // The row converter keeps earlier cached values.
  assert.match(
    bootstrapSource,
    /const mapBootstrapAccountRow = \([\s\S]*mapRawAccount\(selected, previous\)/,
  );
  // Demo / Real is registered first and then saved from the account reply.
  assert.match(
    bootstrapSource,
    /const accountEnvironmentRefresh = beginAccountEnvironmentRefresh\(activeProvenance\)[\s\S]*commitActiveAccountEnvironmentPayload\([\s\S]*accounts,[\s\S]*activeProvenance,[\s\S]*accountEnvironmentRefresh/,
  );
  // Open trades use the per-account address.
  assert.match(bootstrapSource, /positionsPromise = accountLogin[\s\S]*requestJson\(`\/positions\/\$\{encodedAccountLogin\}`\)[\s\S]*applyPositionsSnapshot\(resolvedRows, accountLogin/);
  // No old paging parameters.
  assert.doesNotMatch(bootstrapSource, /limit=50&offset=0/);
  // Orders use the per-account address and their own cache address.
  assert.match(bootstrapSource, /ordersPromise = accountLogin[\s\S]*requestJson\(`\/orders\/\$\{encodedAccountLogin\}`\)[\s\S]*getOrdersByLoginQueryKey\(cacheNamespace, Number\(accountLogin\)\)/);
  // Forbidden addresses (the all-accounts list answers 403 for traders). These
  // must not appear anywhere in bootstrapApp.ts - not even inside a comment.
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/accounts'\)/);
  assert.doesNotMatch(bootstrapSource, /getAccountsListQueryKey|ACCOUNTS_LIST_PATH|'\/accounts'|'\/exposure'|\/api\/mt5/);
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/positions'\)/);
  assert.doesNotMatch(bootstrapSource, /requestJson\('\/orders'\)/);
  // The symbol list fills the symbol details cache...
  assert.match(bootstrapSource, /instrumentsPromise = requestJson\('\/instruments', \(\) => fetchInstrumentCatalogResponse\(cacheNamespace\)\)\.then\(\(result\) =>[\s\S]*primeInstrumentMetaCacheFromCatalogPayload\(instruments, cacheNamespace\)/);
  // ...and the dashboard's symbol list.
  assert.match(bootstrapSource, /setQueryData\([\s\S]*\['market', cacheNamespace, 'symbols', 'instrument-catalog-v3'\],[\s\S]*extractMarketSymbols\(instruments\)/);
  // No favourites filter, and no old symbol-details setter.
  assert.doesNotMatch(bootstrapSource, /favorites=true|\['instruments', cacheNamespace, 'favorites'\]/);
  assert.doesNotMatch(bootstrapSource, /setInstrumentSpecs/);
  // Market status: each symbol's row is stored under its own address, and the
  // old combined address is not used.
  assert.match(bootstrapSource, /marketStatusPromise = requestJson\('\/market\/status'\)\.then\(\(result\) =>[\s\S]*const marketStatus = normalizeMarketStatusListPayload\(payload\)[\s\S]*setQueryData\(getMarketStatusQueryKey\(cacheNamespace, row\.symbol\), row\)/);
  assert.doesNotMatch(bootstrapSource, /\['marketStatus', cacheNamespace\]/);
});

// TEST 2: one account reply fills both the detail cache and the summary
// cache, and sets the account name.
test('one bootstrap account response seeds both dashboard account caches and its display name', () => {
  const bootstrapSource = source();
  assert.match(bootstrapSource, /summary: mapAccountSummaryApiResponse\(selected as AccountSummaryApiResponse, previousSummary\)/);
  assert.match(bootstrapSource, /const summaryKey = getAccountSummaryQueryKey\(cacheNamespace, accountLogin\)/);
  assert.match(bootstrapSource, /appQueryClient\.getQueryData<AccountSummary>\(summaryKey\)/);
  // Cut out the part of the file from the account request's save step up to
  // the open-trades request.
  const commit = bootstrapSource.slice(
    bootstrapSource.indexOf('commitBootstrapResponse(result, cacheNamespace, (accounts)'),
    bootstrapSource.indexOf('const positionsPromise'),
  );
  // Inside that part: both caches are filled and the name is set.
  assert.match(commit, /setQueryData<TradingAccount>\(detailKey, snapshots.detail\)/);
  assert.match(commit, /setQueryData<AccountSummary>\(summaryKey, snapshots.summary\)/);
  assert.match(commit, /updateAccountDetails\(\{[\s\S]*name: snapshots.detail.name/);
});

// TEST 3: every request and every save is tied to one session.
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

// TEST 4: login joins a running load and waits only for the 3 trading answers.
test('authentication joins current bootstrap work and waits only for verified trading snapshots', () => {
  const bootstrapSource = source();
  // The join label is made from the session folder and the token generation.
  assert.match(bootstrapSource, /const requestKey = `\$\{activeProvenance.cacheNamespace\}:\$\{activeProvenance.credentialGeneration\}`/);
  assert.match(bootstrapSource, /joinBootstrapRequest\(requestKey, options.waitFor \?\? 'complete'/);
  // Cut out the "ready" part...
  const ready = bootstrapSource.slice(
    bootstrapSource.indexOf('const ready = Promise.all('),
    bootstrapSource.indexOf('const complete = Promise.all('),
  );
  // ...it waits for exactly who / account / symbols, unlocks trading, and does
  // NOT mention the other three requests.
  assert.match(ready, /Promise.all\(\[mePromise, accountsPromise, instrumentsPromise\]\)/);
  assert.match(ready, /acceptTradingHydration\(cacheNamespace, me, accounts, instruments\)/);
  assert.doesNotMatch(ready, /positionsPromise|ordersPromise|marketStatusPromise/);
  // The login screen asks for "trading" and unlocks trading before it finishes
  // the login.
  const auth = readFileSync(resolve(process.cwd(), 'src/features/auth/GuestFlowHost.tsx'), 'utf8');
  assert.match(auth, /expectedProvenance: getActiveBrokerSessionProvenance\(capture.session\), waitFor: 'trading'/);
  assert.ok(auth.indexOf('!acceptTradingHydration(') < auth.indexOf('completeAuthenticatedFlow(attempt'));
});

// TEST 5: account numbers are read with the shared reader, blank values are
// ignored, and missing numbers are never calculated on the phone.
test('bootstrap account metrics accepts common backend account aliases', () => {
  const bootstrapSource = source();

  assert.match(bootstrapSource, /const unwrapAccountRows = \(value: unknown\): unknown\[\] => \{/);
  assert.match(bootstrapSource, /import \{ extractLiveAccountMetrics \} from '\.\.\/api\/ws\/accountSocket\.helpers'/);
  assert.match(bootstrapSource, /const parsedMetrics = extractLiveAccountMetrics\(record\) \?\? \{\}/);
  assert.match(bootstrapSource, /typeof value === 'string' && value\.trim\(\) === ''/);
  assert.match(bootstrapSource, /const freeMargin = parsedMetrics\.margin_free;/);
  // Contract v3: missing server metrics are not recomputed; they stay stale.
  // No home-made formulas for margin level, equity or free margin.
  assert.doesNotMatch(bootstrapSource, /\(equity \/ margin\) \* 100|balance \+ \(credit \?\? 0\) \+ \(floating \?\? 0\)|equity - margin/);
  assert.match(bootstrapSource, /useLiveAccountState\.getState\(\)\.applyMetricsSnapshot\(liveMetrics\)/);
  assert.match(bootstrapSource, /setAccount merges partial snapshots/);
  assert.doesNotMatch(bootstrapSource, /const margin = Number\(record\./);
});
