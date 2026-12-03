// ============================================================================
// FILE: src/query/dealsChartQuerySource.test.ts
// PURPOSE: Source-contract test suite verifying that `useChartDealsQuery` in
//          `src/query/deals.ts` uses an unfiltered, session-scoped cache key
//          under `ACCOUNT_DEALS_KEY` (never reading `useUserPreferences` date
//          filters) and that deal fetching queries paged `/account/deals` first
//          with `/deals/{login}` only as an error fallback.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Read `src/query/deals.ts` source text for static inspection.
const source = readFileSync(resolve(process.cwd(), 'src/query/deals.ts'), 'utf8').replace(/\r\n/g, '\n');

// Helper to extract a substring of `source` between two exact marker strings.
const sliceBetween = (start: string, end: string) => {
  const startIndex = source.indexOf(start);
  const endIndex = source.indexOf(end, startIndex + start.length);
  assert.notEqual(startIndex, -1, `Missing source marker: ${start}`);
  assert.notEqual(endIndex, -1, `Missing source marker: ${end}`);

  return source.slice(startIndex, endIndex);
};

// Verify that `useChartDealsQuery` uses `'chart-unfiltered'` under `ACCOUNT_DEALS_KEY`
// and never reads the History tab's date filter from `useUserPreferences`.
test('chart deals use an unfiltered, broker-session-scoped accountDeals cache entry', () => {
  assert.match(
    source,
    /getChartDealsQueryKey[\s\S]*\[ACCOUNT_DEALS_KEY, cacheNamespace, login \?\? 'session', 'chart-unfiltered'\] as const/,
  );

  const hook = sliceBetween('export function useChartDealsQuery', 'export function useDealsQuery');
  assert.match(hook, /useActiveBrokerQuerySession\(\)/);
  assert.match(hook, /getSessionQueryCacheNamespace\(session\)/);
  assert.match(hook, /runSessionBoundQuery\(\s*cacheNamespace,/);
  assert.match(hook, /fetchAccountDealsWithLoginFallback\(login\)/);
  assert.match(hook, /resolvePollingRefetchInterval\(enabled, 30_000, options\.refetchInterval\)/);
  assert.doesNotMatch(hook, /useUserPreferences|resolveEffectiveHistoryDateRange|options\.(?:from|to)/);
});

// Verify that `fetchAccountDealsWithLoginFallback` calls `fetchAccountDealHistory` first
// and only falls back to `getLoginDealsWithRangeFallback` inside `catch (accountError)`.
test('deals use paged /account/deals first and /deals/{login} only as a fallback', () => {
  // Contract v3 6.4: /account/deals is the primary source (offset paging,
  // 1000 rows per page); /deals/{login} ignores paging and has no
  // position_ticket, so the two are no longer merged.
  const fetcher = sliceBetween(
    'const fetchAccountDealsWithLoginFallback',
    'export function useAccountDealsQuery',
  );

  assert.match(fetcher, /await fetchAccountDealHistory\(\{ from, to \}\)/);
  assert.match(fetcher, /catch \(accountError\)[\s\S]*getLoginDealsWithRangeFallback\(login, from, to\)/);
  assert.doesNotMatch(fetcher, /Promise\.all\(|mergeDealHistorySources\(/);

  const journalHook = sliceBetween('export function useDealsQuery', '\n}');
  assert.match(journalHook, /fetchAccountDealsWithLoginFallback\(login, from, to\)/);
});

// Verify `useAccountDealsQuery` stabilizes `placeholderData` callback and derived result
// so `structuralSharing: false` + `subscribed: false` (app backgrounding) never triggers
// React 19 `useSyncExternalStore` (`updateStoreInstance`) Maximum update depth exceeded.
test('useAccountDealsQuery memoizes placeholderData to prevent React 19 updateStoreInstance infinite loop', () => {
  const accountDealsHook = sliceBetween(
    'export function useAccountDealsQuery',
    'export function useChartDealsQuery',
  );
  assert.match(accountDealsHook, /const placeholderCacheRef = useRef</);
  assert.match(accountDealsHook, /const resolvePlaceholderData = useCallback\(/);
  assert.match(accountDealsHook, /placeholderData:\s*resolvePlaceholderData,/);
});
