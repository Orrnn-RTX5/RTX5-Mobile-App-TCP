import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fetchAccountDealHistory, type Deal } from '../../api/deals';
import { getPositionHistory } from '../../api/positions/closedHistory';
import {
  computeHistoryViewportConfig,
  computeNextLazyVisibleCount,
  sliceVisibleHistoryRows,
} from './historyViewportLazy';
import {
  calculateClosedPositionsMoneyTotals,
  resolveClosedPositionNetProfit,
} from './historyMoney';
import { deriveClosedPositionsFromDeals } from './derivedClosedPositions';

const readSource = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

test('History scaling benchmark across 0, 1, 100, 1,000, and 5,000 synthetic closed records stays fast with bounded initial viewport mount', () => {
  const viewportCfg = computeHistoryViewportConfig(840);
  const sizes = [0, 1, 100, 1_000, 5_000] as const;

  for (const count of sizes) {
    const t0 = performance.now();
    const baseTime = 1_750_000_000;
    const deals: Deal[] = [];
    for (let i = 0; i < count; i++) {
      const posTicket = 200_000 + i;
      const openTime = baseTime + i * 10;
      const closeTime = openTime + 5;
      deals.push(
        {
          ticket: posTicket * 2,
          account_login: 200034,
          order_ticket: posTicket * 2,
          position_ticket: posTicket,
          symbol: i % 2 === 0 ? 'EURUSD' : 'GBPUSD',
          action: i % 2 === 0 ? 'buy' : 'sell',
          entry: 'entry_in',
          volume: 0.1,
          price: 1.1,
          profit: 0,
          swap: 0,
          commission: -0.5,
          fee: 0,
          magic: 0,
          time: openTime,
          comment: '',
        },
        {
          ticket: posTicket * 2 + 1,
          account_login: 200034,
          order_ticket: posTicket * 2 + 1,
          position_ticket: posTicket,
          symbol: i % 2 === 0 ? 'EURUSD' : 'GBPUSD',
          action: i % 2 === 0 ? 'sell' : 'buy',
          entry: 'entry_out',
          volume: 0.1,
          price: 1.101,
          profit: i % 3 === 0 ? -5.0 : 10.0,
          swap: -0.25,
          commission: -0.5,
          fee: 0,
          magic: 0,
          time: closeTime,
          comment: '',
        },
      );
    }

    const derived = deriveClosedPositionsFromDeals(deals);
    assert.equal(derived.length, count, `Expected ${count} derived closed positions`);

    // Sort descending by close time and slice initial viewport batch.
    derived.sort((a, b) => Number(b.time_close ?? 0) - Number(a.time_close ?? 0));
    const initialVisible = sliceVisibleHistoryRows(derived, viewportCfg.initialVisibleCount);
    assert.ok(
      initialVisible.length <= Math.min(count, viewportCfg.initialVisibleCount),
      `Initial mounted rows (${initialVisible.length}) must stay bounded`,
    );

    const totals = calculateClosedPositionsMoneyTotals(derived);
    assert.ok(Number.isFinite(totals.totalClosedPnl));
    const elapsedMs = performance.now() - t0;
    // Even 5,000 positions (10,000 deals) must derive, sort, total, and slice well under 2 seconds in Node.
    assert.ok(elapsedMs < 2_000, `count=${count} took ${elapsedMs.toFixed(1)}ms`);

    if (count > viewportCfg.initialVisibleCount) {
      const nextLimit = computeNextLazyVisibleCount(
        viewportCfg.initialVisibleCount,
        derived.length,
        viewportCfg.lazyBatchSize,
      );
      assert.ok(nextLimit > viewportCfg.initialVisibleCount);
    }
  }
});

test('fetchAccountDealHistory with 60-row primer page does not truncate 10,000 deals (5,000 round-trip trades) at 9,060', async () => {
  const totalDeals = 10_000;
  let requests = 0;
  const result = await fetchAccountDealHistory({
    initialPageSize: 60,
    fetchPage: async (limit, offset) => {
      requests += 1;
      const sliceLen = Math.max(0, Math.min(limit, totalDeals - offset));
      return Array.from({ length: sliceLen }, (_, idx) => {
        const ticket = offset + idx + 1;
        return {
          ticket,
          account_login: 200034,
          order_ticket: ticket,
          position_ticket: Math.ceil(ticket / 2),
          symbol: 'EURUSD',
          action: ticket % 2 === 1 ? 'buy' : 'sell',
          entry: ticket % 2 === 1 ? 'entry_in' : 'entry_out',
          volume: 0.1,
          price: 1.1,
          profit: ticket % 2 === 0 ? 5 : 0,
          swap: 0,
          commission: 0,
          fee: 0,
          time: 1_750_000_000 + ticket,
          comment: '',
        } as Deal;
      });
    },
  });

  assert.equal(result.deals.length, 10_000, 'Full 10,000 deals must be fetched without primer-page truncation');
  assert.ok(requests <= 12, `Expected bounded page requests, got ${requests}`);
});

test('getPositionHistory bounds deep recursive splitting when maxRecords is reached', async () => {
  let requests = 0;
  const rows = await getPositionHistory(
    200034,
    {
      from: 1_750_000_000,
      to: 1_750_000_000 + 86_400 * 30,
      fetchWindow: async (_login, from, to) => {
        requests += 1;
        return Array.from({ length: 500 }, (_, i) => ({
          ticket: requests * 1000 + i,
          account_login: 200034,
          position_ticket: requests * 1000 + i,
          symbol: 'EURUSD',
          side: 'buy' as const,
          volume: 0.1,
          price_open: 1.1,
          price_close: 1.101,
          profit: 10,
          swap: 0,
          commission: 0,
          fee: 0,
          time_open: from + i,
          time_create: from + i,
          time_update: Math.min(to, from + i + 1),
          time_close: Math.min(to, from + i + 1),
        }));
      },
    },
  );

  assert.ok(rows.length <= 5_000, `Expected <= 5000 rows, got ${rows.length}`);
  assert.ok(requests < 80, `Split recursion must stop promptly instead of firing 511 requests (got ${requests})`);
});

test('HistoryScreen, ActionSheet, SettingsScreen, SidebarDrawer, memoryDiagnostics, and MiniTickChart fixes are wired', () => {
  const historySrc = readSource('src/features/history/HistoryScreen.tsx');
  assert.match(historySrc, /getActiveBrokerTimezoneOffsetSeconds\(\)/);
  assert.match(historySrc, /partialCloseQualifier/);
  assert.match(historySrc, /liveLoginMatchesActive/);
  assert.match(historySrc, /hasActiveDateRangeFilter/);
  assert.match(historySrc, /hasAnyHistoryNote = useMemo\(\s*\(\) => data\.some\(/);

  const prewarmSrc = readSource('src/services/tradeHistoryPrewarm.ts');
  assert.match(prewarmSrc, /const dealsCacheOptions = result\.complete \? undefined : \{ updatedAt: PERSISTED_POSITIONS_UPDATED_AT \}/);
  assert.match(prewarmSrc, /ordersPrewarmCapped \? \{ updatedAt: PERSISTED_POSITIONS_UPDATED_AT \} : undefined/);

  const actionSheetSrc = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(actionSheetSrc, /standardExitGenerationRef/);
  assert.match(actionSheetSrc, /if \(useNativeIosActionSheet\) \{\s*prevVisibleRef\.current = visible;/);
  assert.match(actionSheetSrc, /searchInputRef\.current\?\.blur\(\);\s*Keyboard\.dismiss\(\);/);

  const settingsSrc = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  assert.match(settingsSrc, /cancelWarmup\?\.\(\);/);

  const memDiagSrc = readSource('src/services/memoryDiagnostics.ts');
  assert.match(memDiagSrc, /event\?\.type === 'transition' \|\| event\?\.type === 'transitioning'/);

  const miniTickSrc = readSource('src/features/modify-position/MiniTickChart.tsx');
  assert.match(miniTickSrc, /const appForeground = useAppForeground\(\);/);
  assert.match(miniTickSrc, /const isLiveActive = active && appForeground;/);

  // Verify resolveClosedPositionNetProfit remains exact.
  assert.equal(resolveClosedPositionNetProfit({ profit: 10, swap: -1.5, commission: -0.5, fee: 0 } as any), 8);
});
