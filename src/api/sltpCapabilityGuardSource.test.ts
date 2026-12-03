// ============================================================================
// FILE: src/api/sltpCapabilityGuardSource.test.ts
// PURPOSE: Source-contract tests verifying that every market order, pending
//          order, position modification, and chart one-click trade handler
//          invokes the SL/TP capability guards in `src/api/sltpCapabilityGuard.ts`
//          before issuing any network transport call.
// NOTE: This is a test file and does not directly interact with the UI.
// ============================================================================

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect source code across order, position, and chart trade modules.
import { readFileSync } from 'node:fs';

// Import resolve to build absolute file paths from workspace-relative paths.
import { resolve } from 'node:path';

// Import the built-in Node test runner.
import test from 'node:test';

// Helper to read a repository source file as UTF-8 text.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// Helper asserting that `earlier` appears before `later` within `source`.
const assertBefore = (
  source: string,
  earlier: string,
  later: string,
  label: string,
) => {
  const earlierIndex = source.indexOf(earlier);
  const laterIndex = source.indexOf(later);
  assert.ok(earlierIndex >= 0, `${label}: missing ${earlier}`);
  assert.ok(laterIndex >= 0, `${label}: missing ${later}`);
  assert.ok(earlierIndex < laterIndex, `${label}: guard must run before transport`);
};

// Verify that market order placement, pending order placement, position PUT, and the modify position coordinator
// all run their SL/TP capability guard before calling `apiClient` or `coordinator.submit`.
test('every direct SL/TP mutation helper fails before transport', () => {
  const market = readSource('src/api/orders/placeMarketOrder.ts');
  const pending = readSource('src/api/orders/placePendingOrder.ts');
  const positions = readSource('src/api/positions/index.ts');
  const coordinator = readSource('src/features/trade/modifyPositionCoordinator.ts');

  assertBefore(
    market,
    'assertActiveMarketProtectionAllowed(',
    "apiClient('/orders'",
    'market order',
  );

  assertBefore(
    pending,
    'assertActivePendingProtectionAllowed(',
    "apiClient('/orders/pending'",
    'pending order',
  );

  assertBefore(
    positions.slice(positions.indexOf('modifyPosition: async')),
    'assertActiveExistingPositionSltpAllowed()',
    'apiClient(`/positions/${normalizedTicket.path}`',
    'position PUT',
  );

  assertBefore(
    coordinator.slice(coordinator.indexOf('export const submitModifyPosition')),
    'assertActiveExistingPositionSltpAllowed()',
    'coordinator.submit(',
    'modify coordinator',
  );
});

// Verify that the chart one-click trade handler checks `isNewMarketOrderProtectionBackendLocked()` before dispatching.
test('one-click immediate trades check protection before dispatch', () => {
  const source = readSource(
    'src/features/chart/components/ChartTradeButtonsFeature/useTradeHandler.ts',
  );

  const occurrences = source.match(/isNewMarketOrderProtectionBackendLocked\(\)/g) ?? [];
  assert.ok(occurrences.length >= 1);
  assert.match(
    source,
    /\(hasStopLossPrice \|\| hasTakeProfitPrice\) &&[\s\S]*isNewMarketOrderProtectionBackendLocked\(\)[\s\S]*getActiveSltpUnavailableMessage\(\)[\s\S]*return;/,
  );

  assertBefore(
    source.slice(source.indexOf('const executeTrade =')),
    'isNewMarketOrderProtectionBackendLocked()',
    'dispatchChartTradeImmediately({',
    'chart one-click order',
  );
});

// Verify `src/api/sltpCapabilityGuard.ts` uses the canonical `SLTP_UNAVAILABLE` error code and capability flags.
test('capability failures use a stable error code and broker-specific message', () => {
  const source = readSource('src/api/sltpCapabilityGuard.ts');
  assert.match(source, /error: 'SLTP_UNAVAILABLE'/);
  assert.match(source, /message: getSltpUnavailableMessage\(brokerId\)/);
  assert.match(source, /isExistingPositionSltpEnabled\(active\.capabilities\)/);
  assert.match(source, /active\.capabilities\.newMarketOrderProtection/);
  assert.match(source, /PENDING_ORDER_PLACEMENT_AVAILABLE/);
  assert.match(source, /active\.capabilities\.trailingStop/);

  const pendingGuard = source.slice(source.indexOf('export function assertActivePendingProtectionAllowed'));
  assert.match(pendingGuard, /trailingIntent/);
});

// Verify `hasPendingOrderProtectionIntent` gates explicit `null` clears as mutations (by only skipping `undefined`).
test('pending protection gates explicit null clears as mutations', () => {
  const source = readSource('src/api/sltpCapabilityGuard.ts');
  const pendingIntent = source.slice(
    source.indexOf('export const hasPendingOrderProtectionIntent'),
    source.indexOf('export const hasTrailingStopIntent'),
  );

  assert.match(pendingIntent, /hasOwn\(payload, key\)/);
  assert.match(pendingIntent, /payload\[key\] !== undefined/);
  assert.doesNotMatch(pendingIntent, /payload\[key\] !== null/);
});

// Verify `hasMarketOrderProtectionIntent` treats `0` as unset only on legacy `price_sl`/`price_tp` aliases.
test('market protection preserves only the documented legacy zero-as-unset rule', () => {
  const source = readSource('src/api/sltpCapabilityGuard.ts');
  const marketIntent = source.slice(
    source.indexOf('export const hasMarketOrderProtectionIntent'),
    source.indexOf('export const hasPendingOrderProtectionIntent'),
  );

  assert.match(marketIntent, /hasSubmittedStopValue\(payload, \['sl', 'tp'\]\)/);
  assert.match(marketIntent, /\['price_sl', 'price_tp'\]\.some/);
  assert.match(marketIntent, /!Number\.isFinite\(numeric\) \|\| numeric !== 0/);
});
