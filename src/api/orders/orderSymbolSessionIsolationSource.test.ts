// =================================================================================================
// TEST FILE: orderSymbolSessionIsolationSource.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// This is a "source test": it does not run the order code. It reads the code files as plain text
// and checks that certain important lines are still there. The rule it protects: what the app
// learns about symbol names must stay inside ONE login session. Symbol names learned for one
// account must never be used for another account or another broker.
//
// NOTE FOR THE FUTURE
// If you rename or rewrite one of the checked lines in symbolResolver.ts, placeMarketOrder.ts or
// placePendingOrder.ts, this test fails. Then update the patterns below so they check the same rule
// in the new code.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/orderSymbolSessionIsolationSource.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// readFileSync reads a file from the disk as text.
import { readFileSync } from 'node:fs';

// resolve builds a full file path.
import { resolve } from 'node:path';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// Helper: read a project file as text. The path is relative to the project folder.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// THE TEST: symbol lookups and remembered symbols are kept per login session.
test('order symbol discovery and accepted candidates are scoped to one session epoch', () => {
  // Read the symbol resolver source file.
  const resolver = readSource('src/api/orders/symbolResolver.ts');

  // Read the market order placement source file.
  const market = readSource('src/api/orders/placeMarketOrder.ts');

  // Read the pending order placement source file.
  const pending = readSource('src/api/orders/placePendingOrder.ts');

  // Read the broker session coordinator source file.
  const coordinator = readSource('src/services/brokerSessionCoordinator.ts');

  // symbolResolver.ts keeps one instrument list PER session label (in a Map), not one shared list.
  assert.match(resolver, /instrumentCaches = new Map<string, InstrumentCacheEntry>/);

  // It saves a list only when the answer belongs to this same session...
  assert.match(resolver, /commitApiJson\(result, cacheNamespace,/);

  // ...and it checks that the session label is still the current one.
  assert.match(resolver, /capture\.session\.cacheNamespace !== cacheNamespace/);

  // The old single shared list must not come back.
  assert.doesNotMatch(resolver, /let instrumentCache: string\[] \| null/);

  // For both placeMarketOrder.ts and placePendingOrder.ts:
  for (const source of [market, pending]) {
    // the session owner is saved at the start of the order...
    assert.match(
      source,
      /const (?:initialOwner|owner) = captureActiveBrokerSessionOwnerStamp\(\)/,
    );

    // ...it is checked again later...
    assert.match(source, /isActiveBrokerSessionOwnerStampCurrent\(owner\)/);

    // ...the remembered symbol key includes the session label...
    assert.match(source, /getAcceptedSymbolCacheKey\(cacheNamespace, callerSymbol\)/);

    // ...the quick lookup in memory uses the session label...
    assert.match(source, /resolveBrokerSymbolFromCache\(callerSymbol, cacheNamespace\)/);

    // ...and the network lookup uses the session label too.
    assert.match(source, /resolveBrokerSymbol\(callerSymbol, cacheNamespace\)/);
  }

  // When the session changes, brokerSessionCoordinator.ts clears the symbol resolver cache...
  assert.match(coordinator, /resetBrokerSymbolResolverCache\(\)/);

  // ...clears the accepted market-order symbol cache...
  assert.match(coordinator, /resetAcceptedMarketOrderSymbolCache\(\)/);

  // ...and clears the accepted pending-order symbol cache.
  assert.match(coordinator, /resetAcceptedPendingOrderSymbolCache\(\)/);
});
