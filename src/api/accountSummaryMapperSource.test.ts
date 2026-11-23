// ============================================================================
// FILE: src/api/accountSummaryMapperSource.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Source-contract and unit tests for `src/api/account.ts` (`mapAccountSummaryApiResponse`,
//   `formatMarginLevel`, and `isInvestorReadOnlySession`).
//   Verifies that:
//   - `src/api/account.ts` reads `raw.used_margin` before legacy margin aliases
//     and never locally recomputes equity, free margin, or margin level.
//   - Fractional balances, currency aliases, and margin aliases are mapped
//     accurately without blank strings masking valid numbers.
//   - Omitted server metrics retain previous values and are listed in
//     `staleMetrics`.
//   - `formatMarginLevel` displays `'0%'` for zero/non-finite inputs and
//     retains backend percentages.
//   - `isInvestorReadOnlySession` detects investor read-only logins.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Import functions and types under test from `./account.ts`
import {
  formatMarginLevel,
  isInvestorReadOnlySession,
  mapAccountSummaryApiResponse,
  type AccountSummaryApiResponse,
} from './account.ts';

// Helper to read `src/api/account.ts` source text for static contract checks
const source = () => readFileSync(resolve(process.cwd(), 'src/api/account.ts'), 'utf8');

// Contract v3 example: GET /account/{login}
const CONTRACT_ACCOUNT = {
  login: 200074,
  name: 'John Doe',
  group: 'real\\standard',
  leverage: 100,
  currency: 'USD',
  balance: 10000,
  credit: 0,
  status: 'active',
  created_at: 1789659971,
  updated_at: 1790241500,
  equity: 10000.15,
  used_margin: 11.37,
  free_margin: 9988.78,
  margin_level: 87952.5,
  floating_pnl: 0.15,
  total_swap: 0,
} as const;

// Verify both source-code key priority (`used_margin` first, no client-side math) and runtime mapping
test('account summary mapper reads the contract keys, used_margin first', () => {
  const accountSource = source();
  assert.match(accountSource, /export function mapAccountSummaryApiResponse/);
  assert.match(accountSource, /raw\.used_margin,[\s\S]*raw\.margin_used,[\s\S]*raw\.margin,/);

  // Missing server metrics are never recomputed from balance/credit.
  assert.doesNotMatch(accountSource, /balance \+ credit \+ profit|equity - margin|\(equity \/ margin\) \* 100/);

  const summary = mapAccountSummaryApiResponse(CONTRACT_ACCOUNT as unknown as AccountSummaryApiResponse);
  assert.equal(summary.balance, 10000);
  assert.equal(summary.credit, 0);
  assert.equal(summary.equity, 10000.15);
  assert.equal(summary.margin, 11.37);
  assert.equal(summary.freeMargin, 9988.78);
  assert.equal(summary.marginLevel, 87952.5);
  assert.equal(summary.profit, 0.15);
  assert.equal(summary.totalSwap, 0);
  assert.equal(summary.leverage, 100);
  assert.equal(summary.name, 'John Doe');
  assert.equal(summary.group, 'real\\standard');
  assert.deepEqual(summary.staleMetrics, []);
  assert.equal('openPositions' in summary, false);
  assert.equal('pendingOrders' in summary, false);
});

// Verify that blank string aliases are skipped in favor of valid numeric aliases
test('account summary mapper normalizes margin aliases without blank-value masking', () => {
  const summary = mapAccountSummaryApiResponse({
    id: '200082',
    balance: '10000',
    credit: '25',
    equity: '10050',
    margin_used: ' ',
    used_margin: '125.5',
    free_margin: '',
    freeMargin: '9924.5',
    margin_level: null,
    marginLevel: '8007.97',
    floating: '50',
    currency: 'USD',
    leverage: '500',
  } satisfies AccountSummaryApiResponse);

  assert.equal(summary.margin, 125.5);
  assert.equal(summary.freeMargin, 9924.5);
  assert.equal(summary.marginLevel, 8007.97);
  assert.deepEqual(summary.staleMetrics, []);
});

// Verify that decimal cents in `balance` are preserved without integer truncation
test('account summary mapper preserves a fractional backend balance', () => {
  const summary = mapAccountSummaryApiResponse({
    id: '200082',
    balance: '1233.73',
    equity: '1233.73',
    currency: 'USD',
    leverage: 500,
  } satisfies AccountSummaryApiResponse);

  assert.equal(summary.balance, 1233.73);
});

// Verify that omitted server-calculated metrics retain previous values and populate `staleMetrics`
test('missing server metrics keep the last known values and are marked stale', () => {
  const previous = mapAccountSummaryApiResponse(CONTRACT_ACCOUNT as unknown as AccountSummaryApiResponse);
  const {
    equity: _equity,
    used_margin: _usedMargin,
    free_margin: _freeMargin,
    margin_level: _marginLevel,
    floating_pnl: _floating,
    ...failedCalculation
  } = CONTRACT_ACCOUNT;

  const next = mapAccountSummaryApiResponse(
    { ...failedCalculation, balance: 10005 } as unknown as AccountSummaryApiResponse,
    previous,
  );

  assert.equal(next.balance, 10005);
  assert.equal(next.equity, 10000.15);
  assert.equal(next.margin, 11.37);
  assert.equal(next.freeMargin, 9988.78);
  assert.equal(next.marginLevel, 87952.5);
  assert.equal(next.profit, 0.15);
  assert.deepEqual([...next.staleMetrics].sort(), ['equity', 'freeMargin', 'margin', 'marginLevel', 'profit']);

  // Partial `/metrics`-only response omitting `balance` and `credit` preserves previous settled balance instead of zeroing it.
  const metricsOnly = mapAccountSummaryApiResponse(
    { equity: 10005, used_margin: 0, free_margin: 10005, margin_level: 0, floating_pnl: 0 } as unknown as AccountSummaryApiResponse,
    next,
  );
  assert.equal(metricsOnly.balance, 10005);
  assert.equal(metricsOnly.equity, 10005);
  assert.equal(metricsOnly.freeMargin, 10005);

  // First load with no earlier value: placeholder 0, flagged stale, not recomputed.
  const first = mapAccountSummaryApiResponse(
    { ...failedCalculation, balance: 10005, credit: 25 } as unknown as AccountSummaryApiResponse,
  );

  assert.equal(first.equity, 0);
  assert.equal(first.freeMargin, 0);
  assert.equal(first.staleMetrics.includes('equity'), true);
});

// Verify `formatMarginLevel` output for 0, NaN, null, undefined, Infinity, and positive numbers
test('explicit zero and unavailable margin levels display zero while backend percentages are retained', () => {
  const zero = mapAccountSummaryApiResponse({
    id: '200082',
    balance: 10000,
    equity: 10000,
    used_margin: 0,
    free_margin: 10000,
    margin_level: 0,
    floating_pnl: 0,
    currency: null,
    account_currency: 'EUR',
    leverage: 500,
  } satisfies AccountSummaryApiResponse);

  assert.equal(zero.margin, 0);
  assert.equal(zero.marginLevel, 0);
  assert.equal(zero.currency, 'EUR');
  assert.deepEqual(zero.staleMetrics, []);
  assert.equal(formatMarginLevel(zero.marginLevel), '0%');
  assert.equal(formatMarginLevel(Number.NaN), '0%');
  assert.equal(formatMarginLevel(undefined), '0%');
  assert.equal(formatMarginLevel(null), '0%');
  assert.equal(formatMarginLevel(Infinity), '0%');
  assert.equal(formatMarginLevel(87952.5), '87952.50%');
  assert.equal(formatMarginLevel(150, (value) => value.toFixed(0)), '150%');
});

// Verify investor session detection from `login_type` and `investor` boolean
test('investor sessions are read-only', () => {
  assert.equal(isInvestorReadOnlySession({ login_type: 'investor' }), true);
  assert.equal(isInvestorReadOnlySession({ login_type: 'master', investor: true }), true);
  assert.equal(isInvestorReadOnlySession({ login_type: 'master', investor: false }), false);
  assert.equal(isInvestorReadOnlySession(null), false);
});
