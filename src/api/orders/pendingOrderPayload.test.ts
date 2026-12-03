// =================================================================================================
// TEST FILE: pendingOrderPayload.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests pendingOrderPayload.ts (checking a pending order and building its request body). Good
// input must give the right body, and bad input must be stopped with an error before anything could
// be sent.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/pendingOrderPayload.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// The error class and the two functions that are being tested.
import { PendingOrderPayloadError, buildPendingOrderRequestBody, normalizePendingOrderType } from './pendingOrderPayload';

// The list of pending order types.
import type { PendingOrderType } from './types';

// A pattern that matches a random UUID (version 4), for example
// "3f2c1a9e-8b7d-4c6e-9f10-2a3b4c5d6e7f".
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// A valid Buy Limit order. Each test changes only a few of its fields.
const base = { account_login: 200019, symbol: 'BTCUSD', side: 'buy' as const, type: 'buy_limit', volume: 0.01, price: 100 };

// All six pending order types.
const types: PendingOrderType[] = ['buy_limit','sell_limit','buy_stop','sell_stop','buy_stop_limit','sell_stop_limit'];

// TESTS 1 to 6 (one for each type): the body has the right values, numbers stay numbers, and each
// body gets a new UUID.
for (const type of types) test(type + ' sends a strict numeric payload and a new UUID for each submission', () => {
  // The side that belongs to the type.
  const side: 'sell' | 'buy' = type.startsWith('sell') ? 'sell' : 'buy';

  // The order, plus extra fields that must NOT be sent: broker_id, trailing stop and step, and the
  // robot number.
  const input = { ...base, type, side, price_limit: 99, broker_id: 'local-only', trailing_stop: 3, trailing_step: 1, magic: 42 };

  // Build the body.
  const body = buildPendingOrderRequestBody(input);

  // The ID is a UUID...
  assert.match(String(body.client_order_id), UUID);

  // ...and building again gives a different ID.
  assert.notEqual(buildPendingOrderRequestBody(input).client_order_id, body.client_order_id);

  // Account login is serialized as a number.
  assert.equal(body.account_login, 200019);

  // Side is serialized in uppercase ("BUY" or "SELL").
  assert.equal(body.side, side.toUpperCase());

  // Type matches the canonical pending order type.
  assert.equal(body.type, type);

  // Volume is serialized as a number.
  assert.equal(body.volume, 0.01);

  // Trigger price is serialized as a number.
  assert.equal(body.price, 100);

  // Default time-in-force is "GTC".
  assert.equal(body.time_in_force, 'GTC');

  // "price_limit" is sent only for the two stop-limit types.
  assert.equal(Object.hasOwn(body, 'price_limit'), type.endsWith('_stop_limit'));

  // None of these fields may be in the body.
  for(const field of ['broker_id','trailing_stop','trailing_step','magic','price_sl','price_tp','stopLimitPrice','expiration','expiry']) {
    // Verify that each forbidden or legacy field is omitted from `body`.
    assert.equal(Object.hasOwn(body,field), false, field);
  }
});

// TEST 7: type labels are normalized, and wrong types or sides are refused.
test('all six labels normalize and unsupported types fail closed', () => {
  // "Buy Stop Limit" -> "buy_stop_limit".
  assert.equal(normalizePendingOrderType('Buy Stop Limit'),'buy_stop_limit');

  // "SELL-STOP-LIMIT" -> "sell_stop_limit".
  assert.equal(normalizePendingOrderType('SELL-STOP-LIMIT'),'sell_stop_limit');

  // "market" is not a pending type.
  assert.equal(normalizePendingOrderType('market'),null);

  // Building a body with the type "market" fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,type:'market'}),PendingOrderPayloadError);

  // A stop-limit order without a limit price fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,type:'buy_stop_limit'}),PendingOrderPayloadError);

  // A buy side with the "sell_limit" type fails with a message about the side.
  assert.throws(()=>buildPendingOrderRequestBody({...base,type:'sell_limit'}), /side/);
});

// TEST 8: an empty, null or 0 Stop Loss / Take Profit is left out; positive values are rounded to the
// price step.
test('blank, null and zero protection are omitted; positive values are tick-rounded numbers', () => {
  // Three ways of "not set": null, 0, and empty text.
  for(const input of [{sl:null,tp:null},{sl:0,tp:0},{sl:'',tp:'0'}]) {
    // Build the request body for this unset-protection variant.
    const body=buildPendingOrderRequestBody({...base,...input});

    // `sl` must be omitted from the body.
    assert.equal(Object.hasOwn(body,'sl'),false);

    // `tp` must be omitted from the body.
    assert.equal(Object.hasOwn(body,'tp'),false);
  }

  // Prices with 2 decimals and a price step of 0.25.
  const body=buildPendingOrderRequestBody({...base,price:100.12,sl:98.87,tp:101.13,digits:2,tickSize:0.25});

  // Trigger price 100.12 rounds to nearest 0.25 tick -> 100.
  assert.equal(body.price,100);

  // Stop Loss 98.87 rounds to nearest 0.25 tick -> 98.75.
  assert.equal(body.sl,98.75);

  // Take Profit 101.13 rounds to nearest 0.25 tick -> 101.25.
  assert.equal(body.tp,101.25);

  // A buy with its Stop Loss ABOVE the entry price fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,sl:101}), /entry price/);

  // A negative Stop Loss fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,sl:-1}), PendingOrderPayloadError);
});

// TEST 9: for a stop-limit order the Stop Loss is compared with the LIMIT price, not with the
// trigger price.
test('stop-limit protection is validated against price_limit', () => {
  // Trigger 110, limit 100, Stop Loss 99 (below 100) and Take Profit 101: valid.
  const body=buildPendingOrderRequestBody({...base,type:'buy_stop_limit',price:110,price_limit:100,sl:99,tp:101});

  // The limit price is in the body.
  assert.equal(body.price_limit,100);

  // A Stop Loss of 105 is above the limit price 100, so it fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,type:'buy_stop_limit',price:110,price_limit:100,sl:105}), /entry price/);
});

// TEST 10: expiry rules.
test('GTC omits expiry, GTD uses whole seconds and DAY chooses UTC end-of-day', () => {
  // One hour from now, in Unix seconds.
  const future=Math.floor(Date.now()/1000)+3600;

  // GTD sends the given expiry time.
  assert.equal(buildPendingOrderRequestBody({...base,time_in_force:'GTD',expiry:future}).expiry,future);

  // GTC never sends an expiry, even when one is given.
  assert.equal(Object.hasOwn(buildPendingOrderRequestBody({...base,time_in_force:'GTC',expiry:future}),'expiry'),false);

  // DAY sets the expiry to the end of today...
  const day=buildPendingOrderRequestBody({...base,time_in_force:'DAY'});

  // ...that is 23:59:59 UTC (matching gateway pendingUTCEndOfDay).
  const end=new Date(Number(day.expiry)*1000);
  assert.equal(end.getUTCHours(),23); assert.equal(end.getUTCMinutes(),59); assert.equal(end.getUTCSeconds(),59);

  // A GTD expiry that is in milliseconds, not a whole number, or 0 fails.
  for(const expiry of [Date.now(),future+0.5,0]) assert.throws(()=>buildPendingOrderRequestBody({...base,time_in_force:'GTD',expiry}),PendingOrderPayloadError);
});

// TEST 11: bad input never reaches the server.
test('invalid account, volume, precision and ambiguous protection aliases cannot reach the wire', () => {
  // A bad account number, a zero or invalid volume, too many decimals, or an endless price all
  // fail.
  for(const input of [{account_login:'200019x'},{account_login:1.5},{volume:0},{volume:NaN},{volume:0.123456789},{price:Infinity}]) {
    assert.throws(()=>buildPendingOrderRequestBody({...base,...input}), PendingOrderPayloadError);
  }

  // Giving both "sl" and "price_sl" fails.
  assert.throws(()=>buildPendingOrderRequestBody({...base,sl:99,price_sl:99}),PendingOrderPayloadError);

  // Giving both "expiry" and "expiration" fails.
  const future=Math.floor(Date.now()/1000)+3600;
  assert.throws(()=>buildPendingOrderRequestBody({...base,expiry:future,expiration:future}),PendingOrderPayloadError);
});
