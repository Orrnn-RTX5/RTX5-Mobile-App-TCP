// ============================================================================
// FILE: src/query/positionsSource.test.ts
// PURPOSE: Source-contract tests for `src/query/positions.ts` and
//          `src/services/tradeHistoryPrewarm.ts`. Verifies net P/L calculation
//          (`profit + swap + commission`), bounded Journal query key fields,
//          unpaged open-positions fetching, slow 5-minute safety-net polling
//          for closed positions with 30-second error retries, and `updatedAt: 0`
//          stamping for disk-restored closed positions.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper that reads `src/query/positions.ts` as UTF-8 text.
const source = () => readFileSync(resolve(process.cwd(), 'src/query/positions.ts'), 'utf8');

// Verify `mapPositionToItem` computes `pnl: dto.profit + (dto.swap || 0) + (dto.commission || 0)` and keeps `swap` and `commission` fields.
test('positions query mapper preserves swap and commission separately from net pnl', () => {
  const positionsSource = source();

  assert.match(positionsSource, /pnl: dto\.profit \+ \(dto\.swap \|\| 0\) \+ \(dto\.commission \|\| 0\)/);
  assert.match(positionsSource, /swap: dto\.swap \|\| 0/);
  assert.match(positionsSource, /commission: dto\.commission \|\| 0/);
});

// Verify `getPositionHistoryQueryKey` includes `pageLimit`, `maxPages`, `from`, and `to`, and `getPositionHistory` receives `maxWindows`, `from`, and `to`.
test('position history supports an isolated bounded Journal cache and time-window ranges', () => {
  const positionsSource = source();

  assert.match(
    positionsSource,
    /export const getPositionHistoryQueryKey = \([\s\S]*pageLimit\?: number[\s\S]*maxPages\?: number[\s\S]*from\?: number[\s\S]*to\?: number[\s\S]*pageLimit \?\? null,\s*maxPages \?\? null,\s*from \?\? null,\s*to \?\? null/,
  );

  // Contract v3 6.4: the history endpoint ignores limit/offset, so maxPages
  // bounds the number of from/to windows and pageLimit is never sent.
  assert.match(
    positionsSource,
    /positionsApi\.getPositionHistory\(login!, \{[\s\S]*maxWindows: options\.maxPages,[\s\S]*from: options\.from,[\s\S]*to: options\.to,/,
  );
});

// Verify open positions are fetched with `positionsApi.getPositions(login!)` without pagination params.
test('open positions are fetched without paging', () => {
  assert.match(source(), /positionsApi\.getPositions\(login!\)/);
});

// Verify closed-position history polling constants, `staleTime`, and disk hydration timestamps.
test('closed-position history is refreshed by events; its poll is only a slow safety net', () => {
  const positionsSource = source();
  const hookStart = positionsSource.indexOf('export function usePositionHistoryQuery(');
  const hookEnd = positionsSource.indexOf('export function useClosePositionMutation(', hookStart);
  const hook = positionsSource.slice(hookStart, hookEnd);

  // Every history request is journaled by the gateway, so a fast poll fills
  // the account journal with "Position history loaded" rows.
  assert.match(positionsSource, /export const POSITION_HISTORY_FALLBACK_POLL_MS = 5 \* 60_000;/);

  // A failed walk may have cached only some windows: retry at the fast cadence.
  assert.match(positionsSource, /export const POSITION_HISTORY_RETRY_POLL_MS = 30_000;/);
  assert.match(
    positionsSource,
    /export const resolvePositionHistoryPollMs = \(lastLoadFailed: boolean\): number =>\s*lastLoadFailed \? POSITION_HISTORY_RETRY_POLL_MS : POSITION_HISTORY_FALLBACK_POLL_MS;/,
  );

  // A caller's own interval (including `false`) still wins; a disabled query never polls.
  assert.match(
    hook,
    /refetchInterval: enabled\s*\? options\.refetchInterval\s*\?\? \(\(query\) => resolvePositionHistoryPollMs\(query\.state\.status === 'error'\)\)\s*: false,/,
  );

  // Re-entering a screen reuses the cache unless a close invalidated it.
  assert.match(hook, /staleTime: options\.staleTime \?\? POSITION_HISTORY_FALLBACK_POLL_MS/);
  assert.doesNotMatch(hook, /30000|30_000|15_000/);

  // Open positions keep their fast poll: that reconciliation is what detects a close.
  assert.match(positionsSource, /refetchInterval: resolvePollingRefetchInterval\(enabled, 5000, options\.refetchInterval\)/);

  // Rows restored from disk must not count as a fresh fetch for that stale
  // window, or the first screen would keep an old, capped copy for minutes.
  const prewarmSource = readFileSync(resolve(process.cwd(), 'src/services/tradeHistoryPrewarm.ts'), 'utf8');
  assert.match(prewarmSource, /const PERSISTED_POSITIONS_UPDATED_AT = 0;/);
  assert.equal(
    (prewarmSource.match(/parsed\.closedPositions, \{\s*updatedAt: PERSISTED_POSITIONS_UPDATED_AT,\s*\}\)/g) ?? []).length,
    2,
    'both the all-time and the ranged snapshot are stamped as not yet fetched',
  );

  assert.doesNotMatch(prewarmSource, /setQueryData\((?:allTimePosKey|rangedPosKey), parsed\.closedPositions\);/);
});
