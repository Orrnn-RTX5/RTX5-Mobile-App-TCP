// ============================================================================
// FILE: src/api/accounts.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Unit tests for `buildAccountDetailPath` and `mapRawAccount`.
//   Verifies that:
//   - Account detail routes use the singular `/account/{login}` path.
//   - Numeric string fields and legacy metric aliases (`margin`, `margin_used`,
//     `freeMargin`, `marginLevel`, `floating`) coerce cleanly to numbers.
//   - Omitted server metrics retain the previous values for the same login and
//     record their names in `staleMetrics` (never reusing another login's data).
//   - Raw account groups and explicit environment fields (`is_demo`,
//     `account_type`) map accurately to `accountEnvironment` and its source.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

// Import the account mapper and raw DTO type under test
import { mapRawAccount, type TradingAccountRaw } from './accountsMapper.ts';

// Import the route builder under test
import { buildAccountDetailPath } from './accountsRoutes.ts';

// Verify that the account detail path uses the Contract v3 singular route
test('buildAccountDetailPath uses the singular account detail contract route', () => {
  assert.equal(buildAccountDetailPath(200082), '/account/200082');
});

// Verify that numeric strings from the backend are coerced into JavaScript numbers
test('mapRawAccount coerces numeric string fields to numbers', () => {
  const account = mapRawAccount({
    login: '200082',
    name: 'Arijit',
    group: 'real_standard',
    currency: 'USD',
    leverage: '500',
    balance: '119701.53',
    credit: '0',
    equity: '119705.25',
    used_margin: '25.5',
    free_margin: '119679.75',
    margin_level: '469432.35',
    floating_pnl: '3.72',
    total_swap: '-0.15',
    open_positions: '2',
    status: 'active',
    created_at: '1773500000',
    updated_at: '1773500300',
  } satisfies TradingAccountRaw);

  // Check each mapped numeric property
  assert.equal(account.login, 200082);
  assert.equal(account.balance, 119701.53);
  assert.equal(account.equity, 119705.25);
  assert.equal(account.usedMargin, 25.5);
  assert.equal(account.freeMargin, 119679.75);
  assert.equal(account.floatingPnl, 3.72);
  assert.equal(account.openPositions, 2);
  assert.equal(typeof account.balance, 'number');
});

// Verify that legacy singular account metric aliases (`margin`, `margin_free`, `floating`) are accepted
test('mapRawAccount accepts singular account detail metric aliases', () => {
  const account = mapRawAccount({
    login: 200082,
    name: 'Arijit',
    group: 'real_standard',
    currency: 'USD',
    leverage: 500,
    balance: 119701.53,
    credit: 0,
    equity: 119705.25,
    margin: 25.5,
    margin_free: 119679.75,
    margin_level: 469432.35,
    floating: 3.72,
    status: 'active',
  } satisfies TradingAccountRaw);

  assert.equal(account.usedMargin, 25.5);
  assert.equal(account.freeMargin, 119679.75);
  assert.equal(account.floatingPnl, 3.72);
});

// Verify that blank string aliases do not shadow valid fallback aliases
test('mapRawAccount accepts margin_used and skips blank aliases', () => {
  const account = mapRawAccount({
    login: 200082,
    currency: 'USD',
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10050,
    margin_used: ' ',
    used_margin: '125.5',
    free_margin: '',
    freeMargin: '9924.5',
    margin_level: null,
    marginLevel: '8007.97',
  } satisfies TradingAccountRaw);

  assert.equal(account.usedMargin, 125.5);
  assert.equal(account.freeMargin, 9924.5);
  assert.equal(account.marginLevel, 8007.97);
});

// Verify mapping against the exact Contract v3 GET /account/{login} example payload
test('mapRawAccount maps the contract v3 GET /account/{login} example', () => {
  const account = mapRawAccount({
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
  } satisfies TradingAccountRaw);

  assert.equal(account.login, 200074);
  assert.equal(account.name, 'John Doe');
  assert.equal(account.usedMargin, 11.37);
  assert.equal(account.freeMargin, 9988.78);
  assert.equal(account.marginLevel, 87952.5);
  assert.equal(account.floatingPnl, 0.15);

  // open_positions is not sent; the UI derives it from the positions list.
  assert.equal(account.openPositions, 0);
  assert.deepEqual(account.staleMetrics, []);
});

// Verify that omitted server-calculated metrics preserve previous values for the same login and mark them stale
test('mapRawAccount keeps last known values for omitted server metrics and flags them stale', () => {
  // First snapshot has all metrics present
  const previous = mapRawAccount({
    login: 200082,
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10100,
    used_margin: 100,
    free_margin: 10000,
    margin_level: 10100,
    floating_pnl: 100,
  } satisfies TradingAccountRaw);

  // Second snapshot omits used_margin, free_margin, margin_level, and floating_pnl
  const account = mapRawAccount({
    login: 200082,
    currency: 'USD',
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10150,
  } satisfies TradingAccountRaw, previous);

  // Fresh equity is updated; omitted metrics keep their prior values and are listed in staleMetrics
  assert.equal(account.equity, 10150);
  assert.equal(account.usedMargin, 100);
  assert.equal(account.freeMargin, 10000);
  assert.equal(account.marginLevel, 10100);
  assert.equal(account.floatingPnl, 100);
  assert.deepEqual(
    [...account.staleMetrics].sort(),
    ['floatingPnl', 'freeMargin', 'marginLevel', 'usedMargin'],
  );

  // Values from a different account are never reused.
  const other = mapRawAccount({ login: 200083, leverage: 500, balance: 1, credit: 0, equity: undefined }, previous);
  assert.equal(other.equity, 0);
  assert.equal(other.staleMetrics.includes('equity'), true);
});

// Verify safe defaults when all optional and numeric fields are undefined or empty
test('mapRawAccount falls back to zero for missing numeric fields', () => {
  const account = mapRawAccount({
    login: undefined,
    name: '',
    group: '',
    currency: '',
    leverage: undefined,
    balance: undefined,
    credit: undefined,
    equity: undefined,
    used_margin: undefined,
    free_margin: undefined,
    margin_level: undefined,
    floating_pnl: undefined,
    total_swap: undefined,
    status: '',
    created_at: undefined,
    updated_at: undefined,
  } satisfies TradingAccountRaw);

  assert.equal(account.login, 0);
  assert.equal(account.name, 'Account 0');
  assert.equal(account.balance, 0);
  assert.equal(account.currency, 'USD');
  assert.equal(account.status, 'active');
  assert.equal(account.group, '');
});

// Verify that raw group strings are kept intact and missing groups resolve to 'unknown' environment
test('mapRawAccount preserves raw group values without inventing a lot type', () => {
  const demo = mapRawAccount({
    login: 200082,
    group: 'demo\\RTX5-Demo',
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10000,
  } satisfies TradingAccountRaw);

  const missing = mapRawAccount({
    login: 200083,
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10000,
  } satisfies TradingAccountRaw);

  assert.equal(demo.group, 'demo\\RTX5-Demo');
  assert.equal(demo.accountEnvironment, 'demo');
  assert.equal(demo.accountEnvironmentSource, 'backend-group');
  assert.equal(missing.group, '');
  assert.equal(missing.accountEnvironment, 'unknown');
  assert.equal(missing.accountEnvironmentSource, 'unknown');
});

// Verify that explicit environment flags (`is_demo`, `account_type`) take priority over group heuristics
test('mapRawAccount preserves explicit environment aliases before UI normalization', () => {
  const explicitDemo = mapRawAccount({
    login: 200084,
    is_demo: true,
    group: 'standard',
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10000,
  } satisfies TradingAccountRaw);

  const nestedContest = mapRawAccount({
    login: 200085,
    user: {
      account: {
        account_type: 'competition-pro',
        account_group: '  contest/raw-group  ',
      },
    },
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10000,
  } satisfies TradingAccountRaw);

  assert.equal(explicitDemo.accountEnvironment, 'demo');
  assert.equal(explicitDemo.accountEnvironmentSource, 'backend-explicit');
  assert.equal(nestedContest.accountEnvironment, 'contest');
  assert.equal(nestedContest.accountEnvironmentSource, 'backend-explicit');
  assert.equal(nestedContest.group, '  contest/raw-group  ');
});

// Verify that an ambiguous group name like 'standard' without demo/real markers resolves to 'unknown'
test('mapRawAccount preserves an unrecognized group as undefined environment evidence', () => {
  const account = mapRawAccount({
    login: 200086,
    group: 'standard',
    leverage: 500,
    balance: 10000,
    credit: 0,
    equity: 10000,
  } satisfies TradingAccountRaw);

  assert.equal(account.group, 'standard');
  assert.equal(account.accountEnvironment, 'unknown');
  assert.equal(account.accountEnvironmentSource, 'backend-group');
});
