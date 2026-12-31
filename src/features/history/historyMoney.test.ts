// =============================================================================
// FILE: historyMoney.test.ts
//
// What this test file protects:
// The money maths of the History screens (historyMoney): net profit of a closed trade, the deposit
// total, and telling deposits and withdrawals apart from trades.
//
// How it checks: it runs the real functions with small hand-made closed trades and deals and
// compares the numbers. P/L means profit/loss; swap, commission and fee are costs sent as negative
// numbers.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import type { Deal } from '../../api/deals';
import type { ClosedPosition } from '../../api/positions';
import {
  calculateHistoryFinancialSummary,
  calculateHistoryMoneySummary,
  normalizeDealFeeDebit,
  resolveClosedPositionDisplayProfit,
  resolveClosedPositionNetProfit,
  resolveDealBalanceOperation,
  resolveDealDisplayProfit,
} from './historyMoney';

// Builds a sample closed trade with zero money values; each test sets only the fields it needs.
function makeClosedPosition(overrides: Partial<ClosedPosition> & Record<string, unknown>): ClosedPosition {
  return {
    ticket: 1,
    account_login: 200074,
    symbol: 'GBPUSD',
    side: 'buy',
    volume: 0.02,
    price_open: 1.33,
    price_close: 1.331,
    profit: 0,
    swap: 0,
    commission: 0,
    time_create: 1_700_000_000,
    time_update: 1_700_000_100,
    time_close: 1_700_000_100,
    ...overrides,
  } as ClosedPosition;
}

// Builds a sample deal (one executed buy or sell) in the same way.
function makeDeal(overrides: Partial<Deal> & Record<string, unknown>): Deal {
  return {
    ticket: 1,
    order_ticket: 1,
    position_ticket: 1,
    account_login: 200074,
    symbol: 'GBPUSD',
    action: 'deal_buy',
    entry: 'entry_in',
    volume: 0.02,
    price: 1.33,
    profit: 0,
    swap: 0,
    commission: 0,
    fee: 0,
    magic: 0,
    comment: '',
    time: 1_700_000_000,
    ...overrides,
  } as Deal;
}

// Net profit = profit + swap + commission + fee, each counted once (10 - 0.5 - 0.25 - 0.05 = 9.2).
test('resolveClosedPositionNetProfit includes swap, commission, and fee once', () => {
  const position = makeClosedPosition({
    profit: 10,
    swap: -0.5,
    commission: -0.25,
    fee: -0.05,
  });

  assert.equal(Number(resolveClosedPositionNetProfit(position).toFixed(2)), 9.2);
});

// When the broker already sends a net profit, that value is used as it is.
test('resolveClosedPositionNetProfit prefers broker-provided net profit when present', () => {
  const position = makeClosedPosition({
    net_profit: 8.75,
    profit: 10,
    swap: -0.5,
    commission: -0.25,
  });

  assert.equal(resolveClosedPositionNetProfit(position), 8.75);
});

// A deposit row in the deals gives the exact deposit, and the closed-trade totals add up
// correctly.
test('calculateHistoryMoneySummary reads exact deposit from balance-operation deals', () => {
  const closedPositions = [
    makeClosedPosition({ profit: -10, swap: -1, commission: -2 }),
  ];

  const deals = [
    makeDeal({ action: 'deal_balance', entry: 'balance', symbol: '', profit: 10_000 }),
    makeDeal({ action: 'deal_sell', entry: 'entry_out', profit: -10, swap: -1, commission: -2 }),
  ];

  const summary = calculateHistoryMoneySummary({
    closedPositions,
    deals,
    balance: 9_987,
  });

  assert.equal(summary.depositSource, 'balance-operations');
  assert.equal(summary.deposit, 10_000);
  assert.equal(summary.closedSwap, -1);
  assert.equal(summary.closedCommission, -2);
  assert.equal(summary.totalClosedPnl, -13);
});

// A withdrawal (even with a positive amount) is not counted as money paid in.
test('calculateHistoryMoneySummary does not count withdrawals as deposits', () => {
  const summary = calculateHistoryMoneySummary({
    closedPositions: [],
    deals: [
      makeDeal({ action: 'withdrawal', entry: 'balance', symbol: '', amount: 500, profit: 500 }),
    ],
    balance: 9_500,
  });

  assert.equal(summary.depositSource, 'balance-operations');
  assert.equal(summary.deposit, 0);
});

// Without any deposit rows, the deposit is estimated as balance minus closed P/L (9947 + 53 =
// 10000).
test('calculateHistoryMoneySummary keeps old fallback when deposit ledger rows are absent', () => {
  const closedPositions = [
    makeClosedPosition({ profit: -50, swap: -1, commission: -2 }),
  ];

  const summary = calculateHistoryMoneySummary({
    closedPositions,
    deals: [
      makeDeal({ action: 'deal_sell', entry: 'entry_out', profit: -50, swap: -1, commission: -2 }),
    ],
    balance: 9_947,
  });

  assert.equal(summary.depositSource, 'balance-minus-closed-pnl');
  assert.equal(summary.totalClosedPnl, -53);
  assert.equal(summary.deposit, 10_000);
});

// A normal trade whose comment happens to contain the word "deposit" is still a trade, not a
// deposit.
test('calculateHistoryMoneySummary does not treat normal trade comments as deposits', () => {
  const summary = calculateHistoryMoneySummary({
    closedPositions: [],
    deals: [
      makeDeal({ action: 'deal_buy', entry: 'entry_out', comment: 'deposit setup note', profit: 20 }),
    ],
    balance: 10_020,
  });

  assert.equal(summary.depositSource, 'balance-minus-closed-pnl');
  assert.equal(summary.deposit, 10_020);
});

// A balance row with a positive amount is a deposit.
test('resolveDealBalanceOperation classifies deposit rows without treating them as trades', () => {
  const operation = resolveDealBalanceOperation(
    makeDeal({ action: 'deal_balance', entry: 'balance', symbol: '', profit: 10_000 }),
  );

  assert.deepEqual(operation, {
    amount: 10_000,
    kind: 'deposit',
  });
});

// A withdrawal sent with a positive amount is turned into a negative amount (money going out).
test('resolveDealBalanceOperation classifies positive withdrawal amounts as negative cash flow', () => {
  const operation = resolveDealBalanceOperation(
    makeDeal({ action: 'withdrawal', entry: 'balance', symbol: '', amount: 250, profit: 250 }),
  );

  assert.deepEqual(operation, {
    amount: -250,
    kind: 'withdrawal',
  });
});

// Closing a trade in profit on a commission account must display as profit (`profit + swap`)
// on the History row (matching Trade, Close Position, Chart, MT5, and WebTerminal), while
// keeping Commission itemized separately and account-level net summary / deposit fallback exact.
test('resolveClosedPositionDisplayProfit keeps profitable closes positive on commission accounts while preserving net totals', () => {
  const profitableWithCommission = makeClosedPosition({
    profit: 3.5,
    swap: 0,
    commission: -7.0,
    fee: -0.25,
  });

  // Row shows trade profit (+3.50), NOT -3.75 loss.
  assert.equal(Number(resolveClosedPositionDisplayProfit(profitableWithCommission).toFixed(2)), 3.5);
  // Account-level net P/L still includes commission & fee so balance conservation holds.
  assert.equal(Number(resolveClosedPositionNetProfit(profitableWithCommission).toFixed(2)), -3.75);

  const summary = calculateHistoryMoneySummary({
    closedPositions: [profitableWithCommission],
    deals: [],
    balance: 9_996.25,
  });
  assert.equal(summary.closedCommission, -7.0);
  assert.equal(summary.totalClosedPnl, -3.75);
  assert.equal(summary.deposit, 10_000);

  // Overnight swap is included in trade display P/L (matches open Trade/Close `profit + swap`).
  const profitableWithSwap = makeClosedPosition({
    profit: 10.0,
    swap: -1.5,
    commission: -7.0,
  });
  assert.equal(Number(resolveClosedPositionDisplayProfit(profitableWithSwap).toFixed(2)), 8.5);

  // Genuine losing trades stay negative.
  const losingTrade = makeClosedPosition({
    profit: -4.25,
    swap: -0.75,
    commission: -7.0,
  });
  assert.equal(Number(resolveClosedPositionDisplayProfit(losingTrade).toFixed(2)), -5.0);

  // Legacy net-only payloads without `profit` strip commission & fee back to `profit + swap`.
  const legacyNetOnly = {
    ticket: 9,
    account_login: 200074,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 1,
    price_open: 1.1,
    price_close: 1.10035,
    net_profit: -3.5,
    commission: -7.0,
    fee: 0,
    swap: 0,
    time_create: 1_700_000_000,
    time_update: 1_700_000_100,
    time_close: 1_700_000_100,
  } as unknown as ClosedPosition;
  assert.equal(Number(resolveClosedPositionDisplayProfit(legacyNetOnly).toFixed(2)), 3.5);
});

// History -> Deals closing rows display `profit + swap` (excluding exit commission/fee)
// across `entry_out`, `entry_inout`, and `entry_out_by`, while `entry_in` returns null.
test('resolveDealDisplayProfit keeps closing deal rows consistent with closed-position profit', () => {
  assert.equal(
    resolveDealDisplayProfit(makeDeal({ entry: 'entry_in', profit: 0, commission: -7.0 })),
    null,
  );
  assert.equal(
    Number(
      resolveDealDisplayProfit(
        makeDeal({ entry: 'entry_out', profit: 3.5, swap: -0.5, commission: -3.0, fee: -0.25 }),
      )!.toFixed(2),
    ),
    3.0,
  );
  assert.equal(
    Number(
      resolveDealDisplayProfit(
        makeDeal({ entry: 'entry_inout', profit: 5.0, swap: 0, commission: -4.0 }),
      )!.toFixed(2),
    ),
    5.0,
  );
  assert.equal(
    Number(
      resolveDealDisplayProfit(
        makeDeal({ entry: 'entry_out_by', profit: 2.25, swap: -0.25, commission: -3.0 }),
      )!.toFixed(2),
    ),
    2.0,
  );
});

// Static wiring check: HistoryScreen row mappers must use display profit (never net profit with commission),
// and depositFromDeals must scan the date-ranged dealHistory (matching ranged totalClosedPnl).
test('HistoryScreen maps closed position and deal rows using display profit helpers', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/history/HistoryScreen.tsx'),
    'utf8',
  );
  assert.match(source, /const displayProfit = resolveClosedPositionDisplayProfit\(position\);/);
  assert.match(source, /const displayProfit = resolveDealDisplayProfit\(d\);/);
  assert.doesNotMatch(source, /const netProfit = resolveClosedPositionNetProfit\(position\);/);
  assert.match(source, /calculateDepositFromBalanceOperations\(dealHistory\)/);
  assert.doesNotMatch(source, /calculateDepositFromBalanceOperations\(rawDeals\)/);
});

// Gateway `/account/deals` and `/deals/{login}` emit raw storage-sign positive `+fee` debits
// (`fee_mt5_sign_p09s2_test.go`), while some payloads carry MT5 negative `-fee`.
// Fees must ALWAYS subtract from closed net P&L and never add to profit.
test('positive gateway deal fees normalize to negative debits across net P&L and financial summaries', () => {
  assert.equal(normalizeDealFeeDebit(1.5), -1.5);
  assert.equal(normalizeDealFeeDebit(-0.25), -0.25);
  assert.equal(normalizeDealFeeDebit(0), 0);

  const posWithPositiveFee = makeClosedPosition({
    profit: 10,
    swap: -0.5,
    commission: -3.0,
    fee: 1.5,
  });
  // 10 - 0.5 - 3.0 - 1.5 = 5.00 (NOT 10 - 0.5 - 3.0 + 1.5 = 8.00!)
  assert.equal(Number(resolveClosedPositionNetProfit(posWithPositiveFee).toFixed(2)), 5.0);
  // Display profit remains trade P/L (`profit + swap = 9.50`).
  assert.equal(Number(resolveClosedPositionDisplayProfit(posWithPositiveFee).toFixed(2)), 9.5);

  const financial = calculateHistoryFinancialSummary([
    makeDeal({ action: 'deal_buy', entry: 'entry_in', profit: 0, commission: -3.0, fee: 0.5 }),
    makeDeal({ action: 'deal_sell', entry: 'entry_out', profit: 10, swap: -0.5, commission: -3.0, fee: 1.5 }),
  ]);
  assert.equal(Number(financial.grossProfit!.toFixed(2)), 10.0);
  assert.equal(Number(financial.commission!.toFixed(2)), -6.0);
  assert.equal(Number(financial.swap!.toFixed(2)), -0.5);
  assert.equal(Number(financial.fee!.toFixed(2)), -2.0);
  assert.equal(Number(financial.profit!.toFixed(2)), 1.5);
});
