import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEPTH_UNAVAILABLE_501_MESSAGE,
  decodeBinaryDepthBatchPayload,
  DepthUnavailableError,
  normalizeDepthSymbol,
  normalizeOrderBookPayload,
} from './depth.ts';

test('normalizeOrderBookPayload parses Gateway GET /api/v2/depth/{symbol} decimal text levels', () => {
  const book = normalizeOrderBookPayload({
    symbol: 'EURUSD',
    bids: [
      { price: '1.10500', size: '100000' },
      { price: '1.10490', size: '250000' },
    ],
    asks: [
      { price: '1.10510', size: '150000' },
      { price: '1.10520', size: '300000' },
    ],
    spread: '0.0001',
    timestamp: 1763860000000,
  }, 'EUR/USD');

  assert.ok(book);
  if (!book) throw new Error('Expected normalized order book');
  assert.equal(book.symbol, 'EURUSD');
  assert.equal(book.spread, '0.0001');
  assert.equal(book.bids.length, 2);
  assert.equal(book.bids[0].priceText, '1.10500');
  assert.equal(book.bids[1].total, 350000);
  assert.equal(book.asks.length, 2);
  assert.equal(book.asks[1].total, 450000);
});

test('normalizeOrderBookPayload never fabricates empty depth snapshots', () => {
  assert.equal(normalizeOrderBookPayload({ symbol: 'EURUSD', bids: [], asks: [] }, 'EURUSD'), null);
  assert.equal(normalizeOrderBookPayload(null, 'EURUSD'), null);
  assert.equal(new DepthUnavailableError(501).message, DEPTH_UNAVAILABLE_501_MESSAGE);
  assert.equal(normalizeDepthSymbol('eur/usd'), 'EURUSD');
});

test('decodeBinaryDepthBatchPayload decodes 0x24 360-byte binary depth records', () => {
  const buf = new Uint8Array(2 + 360);
  const view = new DataView(buf.buffer);
  view.setUint16(0, 1, true); // count = 1

  const sym = 'BTCUSD';
  for (let i = 0; i < sym.length; i += 1) {
    buf[2 + i] = sym.charCodeAt(i);
  }
  // timestamp ms at off+16
  view.setUint32(2 + 16, 1000, true);
  buf[2 + 32] = 1; // bidCount
  buf[2 + 33] = 1; // askCount

  // Bid level 0 at off+40
  view.setFloat64(2 + 40, 95000.5, true);
  view.setFloat64(2 + 48, 1.25, true);

  // Ask level 0 at off+40+10*16 = off+200
  view.setFloat64(2 + 200, 95001.5, true);
  view.setFloat64(2 + 208, 2.5, true);

  const books = decodeBinaryDepthBatchPayload(buf);
  assert.equal(books.length, 1);
  assert.equal(books[0].symbol, 'BTCUSD');
  assert.equal(books[0].bids[0].price, 95000.5);
  assert.equal(books[0].bids[0].size, 1.25);
  assert.equal(books[0].asks[0].price, 95001.5);
  assert.equal(books[0].asks[0].size, 2.5);
  assert.equal(books[0].source, 'tcp');
});
