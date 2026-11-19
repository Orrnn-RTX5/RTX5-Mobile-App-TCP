// =================================================================================================
// TEST FILE: placeMarketOrder.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests placeMarketOrder.ts and placeMarketOrderCandidates.ts.
//   - The first four tests run the real symbol-candidate function.
//   - One test runs the real request-ID helper in a sandbox.
//   - All other tests are "source tests": they read placeMarketOrder.ts as plain text and check
//     that important lines are still there, in the right order, and that some forbidden things are
//     NOT there.
//
// NOTE FOR THE FUTURE
// Many checks below look for exact pieces of code. If you rename or rewrite a checked line in
// placeMarketOrder.ts, update the matching pattern here so it still checks the same rule. The
// comments in placeMarketOrder.ts are part of the text these tests read, so a comment there must
// never contain a forbidden word checked below (for example the word "graceful").
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/placeMarketOrder.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// readFileSync reads a file from the disk as text.
import { readFileSync } from 'node:fs';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// resolve builds a full file path.
import { resolve } from 'node:path';

// runInNewContext runs JavaScript in a closed sandbox that can only see the variables we give it.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler, used to find a function in the source code and convert it to JavaScript.
import ts from 'typescript';

// The symbol-candidate function that is tested in the first four tests.
import { buildMarketOrderSymbolCandidates } from './placeMarketOrderCandidates.ts';

// The text of placeMarketOrder.ts. The source tests below search in it.
const marketOrderSource = readFileSync(resolve(process.cwd(), 'src/api/orders/placeMarketOrder.ts'), 'utf8');

// TEST 1: spellings with a DIFFERENT suffix are never tried. Only the caller's "XAUUSDm" is in the
// list.
test('market order symbol candidates reject accepted and catalog aliases with different suffixes', () => {
  // Compare the candidate list against `['XAUUSDm']`.
  assert.deepEqual(
    // Call `buildMarketOrderSymbolCandidates` with conflicting suffixes `.pro` and `.c`.
    buildMarketOrderSymbolCandidates({
      // Caller requested `XAUUSDm`.
      callerSymbol: 'XAUUSDm',

      // Previously accepted symbol has a different suffix (`.pro`).
      acceptedSymbol: 'XAUUSD.pro',

      // Cached catalog symbol has a different suffix (`.c`).
      cachedCatalogSymbol: 'XAUUSD.c',
    }),

    // Only the caller's exact suffix identity `XAUUSDm` is kept.
    ['XAUUSDm'],
  );
});

// TEST 2: the same spelling from two places appears only once.
test('market order symbol candidates dedupe exact and normalized matches', () => {
  // Verify that duplicate identical symbols are deduplicated.
  assert.deepEqual(
    // Both callerSymbol and cachedCatalogSymbol are `'EURUSD'`.
    buildMarketOrderSymbolCandidates({
      // Caller requested `'EURUSD'`.
      callerSymbol: 'EURUSD',

      // Catalog also has `'EURUSD'`.
      cachedCatalogSymbol: 'EURUSD',
    }),

    // Result contains `'EURUSD'` only once.
    ['EURUSD'],
  );
});

// TEST 3: different spellings of the SAME instrument are all kept, in this order: accepted before,
// the caller's, the catalog's.
test('market order symbol candidates keep broker-authoritative spelling for the same exact key', () => {
  // Verify candidate ordering when casing differs for the same symbol identity.
  assert.deepEqual(
    // Pass lowercase caller symbol, uppercase accepted symbol, and mixed-case catalog symbol.
    buildMarketOrderSymbolCandidates({
      // Caller's lowercase spelling.
      callerSymbol: 'eurusd.pro',

      // Previously accepted uppercase spelling (highest priority).
      acceptedSymbol: 'EURUSD.PRO',

      // Catalog mixed-case spelling (third priority).
      cachedCatalogSymbol: 'EURUSD.pro',
    }),

    // Ordered as: acceptedSymbol -> callerSymbol -> cachedCatalogSymbol.
    ['EURUSD.PRO', 'eurusd.pro', 'EURUSD.pro'],
  );
});

// TEST 4: no suffixes are guessed. Only the caller's own symbol is tried.
test('market order symbol candidates do not brute-force hardcoded suffixes', () => {
  // Verify that no extra suffixes are invented when only `callerSymbol` is provided.
  assert.deepEqual(
    // Pass only `callerSymbol: 'GBPUSD'`.
    buildMarketOrderSymbolCandidates({
      // Caller's symbol.
      callerSymbol: 'GBPUSD',
    }),

    // Result is just `['GBPUSD']`.
    ['GBPUSD'],
  );
});

// TEST 5: the body says "type: market", and the volume is cleaned into decimal text.
test('market order request explicitly identifies market execution', () => {
  // Cut out the part of the source that builds the body.
  const orderBodySource = marketOrderSource.slice(
    marketOrderSource.indexOf('const orderBody:'),
    marketOrderSource.indexOf("logOrderDiagnostic('[RTX5 Order] active broker session:'"),
  );

  assert.match(orderBodySource, /type: 'market'/);
  assert.match(orderBodySource, /volume: toCanonicalDecimalString\(restWithoutBroker\.volume/);
});

// TEST 6: the body uses one official name per field and never sends unwanted fields.
test('market order wire body uses one canonical field family and never sends magic', () => {
  const orderBodySource = marketOrderSource.slice(
    marketOrderSource.indexOf('const orderBody:'),
    marketOrderSource.indexOf("logOrderDiagnostic('[RTX5 Order] active broker session:'"),
  );

  // The account is sent as "account_login" (not as "login").
  assert.match(orderBodySource, /account_login: loginInt/);
  assert.doesNotMatch(orderBodySource, /\blogin: loginInt/);

  // Stop Loss and Take Profit are sent under their official names "sl" and "tp", translated from
  // the older names when needed.
  assert.match(orderBodySource, /orderBody\[canonicalKey\] = toCanonicalDecimalString/);
  assert.match(orderBodySource, /\['sl', 'price_sl', 'Stop Loss'\]/);
  assert.match(orderBodySource, /\['tp', 'price_tp', 'Take Profit'\]/);

  // The older names, broker_id and the robot number are never put into the body.
  assert.doesNotMatch(orderBodySource, /orderBody\.price_sl|orderBody\.price_tp/);
  assert.doesNotMatch(orderBodySource, /\bbroker_id\s*:/);
  assert.doesNotMatch(orderBodySource, /orderBody\.magic|magic\s*:/);
});

// TEST 7: the Stop Loss / Take Profit permission check comes BEFORE the body is built and before
// the request is sent.
test('market protection is capability-checked before request construction and transport', () => {
  // Find where each of the three steps is in the text.
  const guardIndex = marketOrderSource.indexOf('assertActiveMarketProtectionAllowed(');
  const bodyIndex = marketOrderSource.indexOf('const orderBody:');
  const transportIndex = marketOrderSource.indexOf("apiClient('/orders'");

  // The check exists and comes first.
  assert.ok(guardIndex >= 0);
  assert.ok(guardIndex < bodyIndex);
  assert.ok(guardIndex < transportIndex);
});

// TEST 8: the request ID is in the body, and it is tied to the exact body text.
test('market client_order_id is sent in the body and bound to the exact wire payload', () => {
  // Contract v3 6.0: idempotency is the BODY field client_order_id; one id
  // per distinct body, reused for identical resends of the same action.
  // The ID is stored per exact body text...
  assert.match(marketOrderSource, /idsBySerializedBody = new Map<string, string>\(\)/);
  assert.match(marketOrderSource, /idsBySerializedBody\.get\(serializedBody\)/);
  assert.match(marketOrderSource, /idsBySerializedBody\.set\(serializedBody, created\)/);

  // ...a new ID is made when needed...
  assert.match(marketOrderSource, /: createMarketOrderClientOrderId\(\)/);

  // ...the body text is made first, then its ID is looked up...
  assert.match(marketOrderSource, /const serializedBody = JSON\.stringify\(body\)/);
  assert.match(marketOrderSource, /const clientOrderId = resolveClientOrderId\(serializedBody\)/);

  // ...the ID is put at the front of the body that is sent, and also into the header.
  assert.match(
    marketOrderSource,
    /const wireBody = JSON\.stringify\(\{ client_order_id: clientOrderId, \.\.\.body \}\)/,
  );

  assert.match(marketOrderSource, /headers: \{ 'Idempotency-Key': clientOrderId \}/);
  assert.match(marketOrderSource, /body: wireBody/);

  // The source explains the 409 IDEMPOTENCY_CONFLICT error (the same ID with a different body).
  assert.match(marketOrderSource, /IDEMPOTENCY_CONFLICT/);

  // The old ID generator is not used, and "response ok" is never trusted (only the exact status
  // code counts).
  assert.doesNotMatch(marketOrderSource, /createTradeIdempotencyKey\('order'\)/);
  assert.doesNotMatch(marketOrderSource, /response\.ok/);
});

// TEST 9: runs the real request-ID helper. Every tap keeps its own ID, a retry of the same body
// reuses the ID, and a changed body gets a new ID.
test('distinct click IDs reach canonical backend idempotency while exact retries keep the same ID', () => {
  // Find the code of the helper "createPayloadBoundClientOrderIdResolver" in the source.
  const source = ts.createSourceFile('placeMarketOrder.ts', marketOrderSource, ts.ScriptTarget.Latest, true);
  let expression: ts.Expression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'createPayloadBoundClientOrderIdResolver') expression = node.initializer;
    ts.forEachChild(node, visit);
  };

  visit(source);

  // Make sure it was found.
  assert.ok(expression);

  // Counts the IDs that the fake generator made.
  let generated = 0;

  // Convert the helper to JavaScript and run it in a sandbox with a fake ID generator.
  const createResolver = runInNewContext(ts.transpileModule(`(${expression.getText(source)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    createMarketOrderClientOrderId: () => `order-fallback-${++generated}`,
  });

  // One body text.
  const body = JSON.stringify({ account_login: 123, symbol: 'BTCUSD', side: 'buy', volume: '0.01' });

  // Ten tap IDs, and one resolver per tap.
  const ids = Array.from({ length: 10 }, (_, index) => `order-click-${index}`);
  const resolvers = ids.map(id => createResolver(id));

  // Each resolver gives its own tap ID for the body...
  assert.deepEqual(resolvers.map(resolveId => resolveId(body)), ids);

  // ...and the same ID again when asked again (a retry).
  assert.deepEqual(resolvers.map(resolveId => resolveId(body)), ids, 'retries reuse each click ID');

  // A new resolver for the same tap and body gives the same ID too.
  assert.equal(createResolver(ids[0])(body), ids[0], 'a replay of the same first attempt remains backend-idempotent');

  // A different body (another symbol spelling)...
  const changedBody = JSON.stringify({ symbol: 'btcusd', volume: '0.01' });

  // ...gets a NEW ID...
  const changedId = resolvers[0](changedBody);
  assert.notEqual(changedId, ids[0], 'a symbol retry with a changed wire body needs a separate idempotency ID');

  // ...which is then reused for that same changed body.
  assert.equal(resolvers[0](changedBody), changedId);

  // Without a tap ID (old callers), every call gets a fresh ID.
  assert.notEqual(createResolver()(body), createResolver()(body), 'legacy independent calls still receive fresh IDs');

  // The source passes the tap ID to the helper...
  assert.match(marketOrderSource, /createPayloadBoundClientOrderIdResolver\(payload\.frontendIntentId\)/);

  // ...checks that the tap ID is valid...
  assert.match(marketOrderSource, /!isValidClientOrderId\(payload\.frontendIntentId\)/);

  // ...and never sends the tap ID field itself to the server.
  assert.doesNotMatch(marketOrderSource, /orderBody\.frontendIntentId|frontendIntentId:\s*payload\.frontendIntentId/);
});

// TEST 10: the time limit for the order request is at least 30 seconds, and it is passed to the
// HTTPS request.
test('market order uses a >= 30 s HTTP budget', () => {
  const match = marketOrderSource.match(/MARKET_ORDER_HTTP_TIMEOUT_MS = ([\d_]+)/);
  assert.ok(match);
  assert.ok(Number(match[1].replace(/_/g, '')) >= 30_000);
  assert.match(
    marketOrderSource,
    /apiClient\('\/orders', \{[\s\S]*timeoutMs: MARKET_ORDER_HTTP_TIMEOUT_MS,/,
  );
});

// TEST 11: status 200 always means "filled"; status 202 means "accepted" and is confirmed by
// polling.
test('a 200 is always a fill and never a rejection; 202 is confirmed by polling', () => {
  // "ok" means exactly status 200.
  assert.match(marketOrderSource, /const ok = response\.status === 200;/);

  // There is no "refusal hidden inside a 200 answer" logic for market orders.
  assert.doesNotMatch(marketOrderSource, /graceful/);
  assert.doesNotMatch(marketOrderSource, /\['rejected', 'failed', 'error'\]\.includes/);

  // A 202 answer is recognised with isOrderAcceptedResponse.
  assert.match(marketOrderSource, /isOrderAcceptedResponse\(response\.status, raw\)/);

  // Cut out the part that handles the 202 answer.
  const confirmSource = marketOrderSource.slice(
    marketOrderSource.indexOf('if (accepted.acceptedAsync) {'),
    marketOrderSource.indexOf("logOrderDiagnostic('[TRADE-RESPONSE]'"),
  );

  // It polls with the accepted request ID and the account number...
  assert.match(confirmSource, /pollOrderCommand\(\{[\s\S]*clientOrderId: accepted\.clientOrderId,[\s\S]*accountLogin: loginInt/);

  // ...a rejection becomes an error...
  assert.match(confirmSource, /outcome\.kind === 'rejected'[\s\S]*createOrderCommandRejectedError\(outcome\)/);

  // ...no final answer becomes the "Confirmation Pending" error...
  assert.match(confirmSource, /outcome\.kind === 'pending'[\s\S]*createOrderConfirmationPendingError\(accepted\.clientOrderId\)/);

  // ...and a fill becomes the result.
  assert.match(confirmSource, /finalData = unwrap\(outcome\.data\)/);
});

// TEST 12: the value 0 in the OLD fields (price_sl, price_tp) means "not set", while 0 in the NEW
// fields (sl, tp) is invalid input.
test('legacy zero protection is omitted while canonical zero remains invalid', () => {
  const orderBodySource = marketOrderSource.slice(
    marketOrderSource.indexOf('const orderBody:'),
    marketOrderSource.indexOf("logOrderDiagnostic('[RTX5 Order] active broker session:'"),
  );

  assert.match(orderBodySource, /if \(!usesCanonical && Number\(value\) === 0\) continue/);
  assert.match(
    orderBodySource,
    /orderBody\[canonicalKey\] = toCanonicalDecimalString\([\s\S]*value as number \| string/,
  );

  assert.match(orderBodySource, /hasOwn\(restWithoutBroker, canonicalKey\)/);
  assert.match(orderBodySource, /hasOwn\(restWithoutBroker, legacyKey\)/);
});

// TEST 13: "fill_mode" is never sent, and the comment is limited to 1024 bytes.
test('market fill mode is never sent and comment bytes are validated before transport', () => {
  const orderBodySource = marketOrderSource.slice(
    marketOrderSource.indexOf('const orderBody:'),
    marketOrderSource.indexOf("logOrderDiagnostic('[RTX5 Order] active broker session:'"),
  );

  // Contract v3 6.1: fill_mode is ignored by the server.
  assert.doesNotMatch(orderBodySource, /orderBody\.fill_mode/);
  assert.match(orderBodySource, /utf8ByteLength\(restWithoutBroker\.comment\) > 1024/);
});

// TEST 14: every symbol spelling is trimmed (its letter case is not changed), at most 20 bytes, and
// cleaned BEFORE its body and ID are made.
test('every market wire candidate is exact-cased, 20-byte bounded, and independently keyed', () => {
  // Trim the spelling...
  assert.match(marketOrderSource, /String\(value \?\? ''\)\.trim\(\)/);

  // ...and limit it to 20 bytes.
  assert.match(marketOrderSource, /utf8ByteLength\(symbol\) > 20/);

  // Cut out the sendOrder helper.
  const sendSource = marketOrderSource.slice(
    marketOrderSource.indexOf('const sendOrder = async'),
    marketOrderSource.indexOf('const isMarketDataMiss'),
  );

  // Find each step in it.
  const canonicalIndex = sendSource.indexOf('normalizeMarketOrderSymbol(symbolToSend)');
  const bodyIndex = sendSource.indexOf('const body = { ...orderBody, symbol: canonicalSymbol }');
  const serializedIndex = sendSource.indexOf('const serializedBody = JSON.stringify(body)');
  const keyIndex = sendSource.indexOf('resolveClientOrderId(serializedBody)');

  // The order must be: clean the symbol, build the body, make the body text, look up the ID.
  assert.ok(canonicalIndex >= 0);
  assert.ok(canonicalIndex < bodyIndex);
  assert.ok(bodyIndex < serializedIndex);
  assert.ok(serializedIndex < keyIndex);
});

// TEST 15: every order that was sent takes part in the shared positions reconciliation (see
// marketOrderReconciliationCoordinator.ts).
test('every dispatched market outcome joins captured-owner coalesced reconciliation', () => {
  // Cut out the part from the "request started" flag to the end of the order function.
  const outcomeSource = marketOrderSource.slice(
    marketOrderSource.indexOf('let createRequestStarted = false'),
    marketOrderSource.indexOf('export function resetAcceptedMarketOrderSymbolCache'),
  );

  // "transport started" is reported before the HTTPS request is sent.
  assert.match(
    outcomeSource,
    /reconciliationHandle\?\.markTransportStarted\(\);[\s\S]*createRequestStarted = true;[\s\S]*await apiClient\('\/orders'/,
  );

  // The work is wrapped in try / finally.
  assert.match(outcomeSource, /try \{[\s\S]*\} finally \{/);

  // The order joins the reconciliation BEFORE the first send.
  const coordinatorIndex = outcomeSource.indexOf('beginCoalescedMarketOrderReconciliation({');
  const firstDispatchIndex = outcomeSource.indexOf('const attempt = await sendOrder(candidate)');
  assert.ok(coordinatorIndex >= 0 && coordinatorIndex < firstDispatchIndex);

  // It holds a positions barrier...
  assert.match(outcomeSource, /releaseBarrier: beginProtectedPositionsMutation\(\)/);

  // ...it is grouped by the session label only (a token refresh stays in the same group)...
  assert.match(outcomeSource, /ownerKey: owner\.cacheNamespace/);
  assert.doesNotMatch(outcomeSource, /ownerKey:[\s\S]{0,120}credentialGeneration|ownerKey:[\s\S]{0,120}credentialIdentity/);

  // ...the reconciliation uses reconcileMarketOrderPositions...
  assert.match(
    outcomeSource,
    /reconcile: async \(reconciliationEvidence, isBatchCurrent\) => \{[\s\S]*reconcileMarketOrderPositions\(reconciliationEvidence/,
  );

  // ...it reads the positions of the account saved at the start...
  assert.match(
    outcomeSource,
    /positionsApi\.getPositionsForReconciliation\(reconciliationAccountLogin\)/,
  );

  // ...it saves only while the batch and the session are still current...
  assert.match(
    outcomeSource,
    /!isBatchCurrent\(\)[\s\S]*!isReconciliationSessionCurrent\(\)[\s\S]*applyPositionsSnapshot\([\s\S]*reconciliationAccountLogin/,
  );

  // ...and "finish" is always called in the finally part.
  assert.match(outcomeSource, /finally \{[\s\S]*reconciliationHandle\?\.finish\(reconciliationResponse\);/);

  // Old approaches must not come back.
  assert.doesNotMatch(outcomeSource, /marketOrderReconciliationGeneration|preserveMissingExisting/);
  assert.doesNotMatch(
    outcomeSource,
    /getPositionsForReconciliation\(reconciliationAccountLogin\)[\s\S]{0,250}\.then\([\s\S]{0,250}applyPositionsSnapshot/,
  );

  assert.doesNotMatch(outcomeSource, /resolveTradingLoginString/);
});

// TEST 16: an old "ticket" field may become the position ticket, but it never becomes the order
// ticket.
test('legacy ticket normalization never promotes a ticket into order_ticket', () => {
  // Cut out the part that fills in missing answer fields.
  const normalizationSource = marketOrderSource.slice(
    marketOrderSource.indexOf("if (finalData && typeof finalData === 'object')"),
    marketOrderSource.indexOf("logOrderDiagnostic('[TRADE-RESPONSE]'"),
  );

  assert.match(normalizationSource, /finalData\.position_ticket = finalData\.ticket/);
  assert.doesNotMatch(normalizationSource, /finalData\.order_ticket = finalData\.ticket/);
});

// TEST 17: a token refresh during the order is accepted only when broker, account, server and
// session are still the same.
test('market response safely adopts only a causal same-session credential refresh', () => {
  // The helper compares all of these before it adopts the new tokens...
  assert.match(
    marketOrderSource,
    /const adoptCurrentCredentialOwner = \(\) => \{[\s\S]*currentOwner\.brokerId !== owner\.brokerId[\s\S]*currentOwner\.accountLogin !== owner\.accountLogin[\s\S]*currentOwner\.cacheNamespace !== owner\.cacheNamespace[\s\S]*owner = currentOwner;/,
  );

  // ...and it runs after the answer was read and before the session check.
  assert.match(
    marketOrderSource,
    /raw = await response\.json\(\);[\s\S]*if \(error instanceof StaleBrokerSessionError\) throw error;[\s\S]*adoptCurrentCredentialOwner\(\);[\s\S]*assertOrderSessionCurrent\(\);/,
  );

  // An unreadable answer body is not silently replaced by an empty object.
  assert.doesNotMatch(marketOrderSource, /response\.json\(\)\.catch\(\(\) => \(\{\}\)\)/);
});

