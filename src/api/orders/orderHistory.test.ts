// =================================================================================================
// TEST FILE: orderHistory.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests orderHistory.ts: reading the order history page by page, and cleaning (normalizing) the
// rows.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/orderHistory.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';
// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// The page size and the two functions that are being tested.
import {
  ACCOUNT_ORDERS_PAGE_SIZE,
  fetchAllAccountOrders,
  normalizeOrderHistoryRow,
} from './orderHistory';

// TEST 1: 1500 orders are read in two pages (1000 + 500), and the rows get the standard field
// names.
test('order history walks /account/orders with limit=1000 offset paging', async () => {
  // 1500 fake orders on the fake server. They use the field names of the account-orders endpoint
  // ("price", "time_create").
  const all = Array.from({ length: 1500 }, (_, index) => ({
    ticket: index + 1,
    account_login: 200074,
    symbol: 'EURUSD',
    type: 'market',
    side: 'buy',
    volume: 0.01,
    price: 1.13745,
    status: 'filled',
    comment: '',
    time_create: 1790241500 + index,
  }));
  // Records the "limit" and "offset" of every page request.
  const calls: Array<[number, number]> = [];
  // Read all pages with a fake page reader that cuts the requested piece out of the 1500 orders.
  const orders = await fetchAllAccountOrders({
    fetchPage: async (limit, offset) => {
      calls.push([limit, offset]);
      return all.slice(offset, offset + limit);
    },
  });
  // One page is 1000 rows.
  assert.equal(ACCOUNT_ORDERS_PAGE_SIZE, 1000);
  // Exactly two pages were asked for: first offset 0, then offset 1000.
  assert.deepEqual(calls, [[1000, 0], [1000, 1000]]);
  // All 1500 rows came back.
  assert.equal(orders.length, 1500);
  // "price" was copied into "price_open".
  assert.equal(orders[0].price_open, 1.13745);
  // "time_create" was copied into "time_setup".
  assert.equal(orders[0].time_setup, 1790241500);
});

// TEST 2: when a row already has the standard field names, their values are kept and not
// overwritten.
test('account order rows are normalised to the LoginOrder names without overriding them', () => {
  // A row that has BOTH the old and the new names, with different values.
  const legacy = normalizeOrderHistoryRow({
    ticket: 1,
    price_open: 1.2,
    price: 1.3,
    time_setup: 10,
    time_create: 20,
    time_done: 30,
  });
  // The values of the standard names (price_open, time_setup, time_done) win.
  assert.equal(legacy.price_open, 1.2);
  assert.equal(legacy.time_setup, 10);
  assert.equal(legacy.time_done, 30);
});
