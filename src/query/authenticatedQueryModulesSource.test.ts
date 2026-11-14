// ============================================================================
// FILE: src/query/authenticatedQueryModulesSource.test.ts
// PURPOSE: Source-contract test suite verifying that authenticated query
//          modules (`alerts.ts`, `watchlist.ts`, `equityHistory.ts`,
//          `transactions.ts`, `positions.ts`) strictly scope their query keys,
//          network calls, and cache invalidations to the active broker session
//          namespace, and that retired v2 endpoints (`exposure`, `mt5`,
//          `accountsList`) are never referenced.
// ============================================================================

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper to read a TypeScript file from `src/query/<name>.ts` as UTF-8 text.
const readQueryModule = (name: string) =>
  readFileSync(resolve(process.cwd(), 'src', 'query', `${name}.ts`), 'utf8');

// Helper asserting that a query module reads the active session, derives `cacheNamespace`,
// gates execution on `Boolean(session)`, and wraps fetches in `runSessionBoundQuery(`.
const assertUsesActiveSessionScope = (source: string) => {
  assert.match(source, /useActiveBrokerQuerySession\(\)/);
  assert.match(source, /getSessionQueryCacheNamespace\(session\)/);
  assert.match(source, /Boolean\(session\)/);
  assert.match(source, /runSessionBoundQuery\(/);
};

// Verify that alerts, watchlist, equityHistory, and transactions include `cacheNamespace`
// in the second slot of their query key tuple and never use un-namespaced global keys.
test('authenticated polling queries key every request by the active cache namespace', () => {
  const cases = [
    {
      name: 'alerts',
      key: /\[ALERTS_KEY, cacheNamespace\] as const/,
    },
    {
      name: 'watchlist',
      key: /\[WATCHLIST_KEY, cacheNamespace\] as const/,
    },
    {
      name: 'equityHistory',
      key: /\[EQUITY_HISTORY_KEY, cacheNamespace, period\] as const/,
    },
    {
      name: 'transactions',
      key: /\[TRANSACTIONS_KEY, cacheNamespace, type, limit, page, from, to\] as const/,
    },
  ] as const;

  for (const { name, key } of cases) {
    const source = readQueryModule(name);
    assertUsesActiveSessionScope(source);
    assert.match(source, key);
    assert.doesNotMatch(source, /queryKey:\s*\[[A-Z_]+_KEY(?:,|\])/);
  }
});

// Verify that mutations in `alerts.ts` and `watchlist.ts` guard their mutationFn with
// `runSessionBoundQuery` and invalidate via `invalidateSessionQueryRoots` rather than raw global invalidation.
test('alerts and watchlist mutations remain bound to their captured session namespace', () => {
  for (const name of ['alerts', 'watchlist']) {
    const source = readQueryModule(name);
    assert.match(source, /mutationFn:[\s\S]*runSessionBoundQuery\(/);
    assert.match(source, /invalidateSessionQueryRoots\(queryClient, cacheNamespace,/);
    assert.doesNotMatch(source, /queryClient\.invalidateQueries\(/);
  }
});

// Verify that removed v2 modules (`exposure`, `mt5`, `mt5Account`) no longer exist in `src/query` or `src/api`.
test('contract v3: /exposure and /api/mt5/* modules no longer exist', () => {
  for (const dir of ['query', 'api']) {
    for (const name of ['exposure', 'mt5', 'mt5Account']) {
      assert.equal(existsSync(resolve(process.cwd(), 'src', dir, `${name}.ts`)), false, `${dir}/${name}`);
    }
  }
});

// Verify that no trade or auth file invalidates the retired `'exposure'` or `'accountsList'` query roots.
test('no invalidation list names the removed exposure or accounts-list query roots', () => {
  for (const path of [
    'src/features/trade/BulkOperationScreen.tsx',
    'src/features/trade/ClosePositionScreen.tsx',
    'src/features/trade/OrderTicketScreen.tsx',
    'src/features/trade/closePositionFlow.ts',
    'src/query/positions.ts',
    'app/login.tsx',
    'app/register.tsx',
    'src/features/settings/BrokerDetailScreen.tsx',
  ]) {
    const source = readFileSync(resolve(process.cwd(), path), 'utf8');
    assert.doesNotMatch(source, /'exposure'|'accountsList'/, path);
  }
});

// Verify that `transactions.ts` and `equityHistory.ts` read `session?.accountLogin` and gate on `Boolean(session) && Boolean(login)`.
test('transactions and equity history are scoped to the session account login', () => {
  for (const name of ['transactions', 'equityHistory']) {
    const source = readQueryModule(name);
    assert.match(source, /const login = session\?\.accountLogin/);
    assert.match(source, /Boolean\(session\) && Boolean\(login\)/);
  }
});
