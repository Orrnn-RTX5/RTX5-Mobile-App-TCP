// ============================================================================
// FILE: src/query/ordersMarketSuccessSource.test.ts
// PURPOSE: Source-contract test suite verifying that market order completion
//          in `src/query/orders.ts` delegates open-position state updates
//          exclusively to the API-owned coalesced reconciliation worker
//          (`src/api/orders/placeMarketOrder.ts` and
//          `src/api/orders/marketPositionReconciliation.ts`), never fabricating
//          optimistic positions or using `order_ticket` as a position ticket.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper to read a repository source file as UTF-8 text.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const querySource = readSource('src/query/orders.ts');
const orderSource = readSource('src/api/orders/placeMarketOrder.ts');
const reconciliationSource = readSource('src/api/orders/marketPositionReconciliation.ts');

const coordinatorSource = readSource(
  'src/api/orders/marketOrderReconciliationCoordinator.ts',
);

// Verify `handlePlaceOrderSuccess` in `orders.ts` schedules summary refresh only and never touches positions directly.
test('market success delegates position ownership to the API reconciliation coordinator', () => {
  const successSource = querySource.slice(
    querySource.indexOf('const handlePlaceOrderSuccess'),
    querySource.indexOf('type PlaceOrderExecutorOptions'),
  );

  assert.match(orderSource, /beginCoalescedMarketOrderReconciliation\(\{/);
  assert.match(orderSource, /reconcileMarketOrderPositions\(reconciliationEvidence/);
  assert.match(coordinatorSource, /batch\.version === targetVersion/);
  assert.match(querySource, /placeOrderCacheRefreshScheduler\.schedule\([\s\S]*invalidateSessionQueryRoots/);
  assert.doesNotMatch(successSource, /position_ticket|order_ticket|getPositionsForReconciliation|refreshPositions/);
  assert.doesNotMatch(successSource, /applyPositionsSnapshot|upsertPosition/);
});

// Verify `orders.ts` never calls `upsertPosition` and only `placeMarketOrder.ts` inserts confirmed fills.
test('market execution responses never create a fabricated position', () => {
  assert.doesNotMatch(querySource, /canOptimisticallyInsertPosition|\.upsertPosition\(/);
  assert.match(
    orderSource,
    /assertOrderSessionCurrent\(\);\s*const confirmedPosition = confirmedPositionFill\(finalData\);\s*if \(confirmedPosition\) usePositionsState\.getState\(\)\.upsertPosition\(confirmedPosition\);/,
  );

  assert.equal([...orderSource.matchAll(/\.upsertPosition\(/g)].length, 1);
  assert.doesNotMatch(reconciliationSource, /\.upsertPosition\(/);
  assert.match(orderSource, /applyPositionsSnapshot\(/);
});

// Verify position reconciliation matches by `position_ticket ?? ticket`, never `order_ticket`.
test('reconciliation uses position_ticket and never order_ticket as position identity', () => {
  assert.match(reconciliationSource, /response\?\.position_ticket \?\? response\?\.ticket/);
  assert.doesNotMatch(reconciliationSource, /response\?\.order_ticket|response\.order_ticket/);
});

// Verify opened, closed, and netting actions require matching broker ledger state before converging.
test('opened, closed, and netting actions require matching broker-ledger evidence', () => {
  assert.match(reconciliationSource, /action === 'closed'[\s\S]*return !ticketPresent/);
  assert.match(reconciliationSource, /action === 'opened' \|\| action === 'open'[\s\S]*return ticketPresent/);
  assert.match(reconciliationSource, /\['increased', 'decreased', 'reversed'\]\.includes\(action\)[\s\S]*ticketPresent && attempt >= 1/);
  assert.match(reconciliationSource, /return ticketPresent && attempt >= 1/);
});

// Verify SL/TP levels are read only from confirmed position records, not copied from the order request/response.
test('requested SL and TP are never painted as backend-confirmed after market execution', () => {
  assert.doesNotMatch(
    reconciliationSource,
    /response\?*\.price_(?:sl|tp)|\b(?:sl|tp):\s*response/,
  );

  assert.match(
    reconciliationSource,
    /position\.price_sl \?\? null[\s\S]*position\.price_tp \?\? null/,
  );

  assert.doesNotMatch(orderSource, /commitPositions:[\s\S]{0,300}price_sl|commitPositions:[\s\S]{0,300}price_tp/);
});

// Verify position reconciliation stays bound to the immutable dispatch session owner.
test('market reconciliation remains bound to the immutable dispatch session', () => {
  assert.match(orderSource, /getPositionsForReconciliation\(reconciliationAccountLogin\)/);
  assert.match(orderSource, /ownerKey: owner\.cacheNamespace/);
  assert.match(orderSource, /isOwnerCurrent: isReconciliationSessionCurrent/);
  assert.match(orderSource, /isBatchCurrent\(\) && isReconciliationSessionCurrent\(\)/);
  assert.match(orderSource, /applyPositionsSnapshot\([\s\S]*reconciliationAccountLogin/);
  assert.doesNotMatch(orderSource, /resolveTradingLoginString/);
  assert.doesNotMatch(querySource, /refreshPositions\(/);
});
