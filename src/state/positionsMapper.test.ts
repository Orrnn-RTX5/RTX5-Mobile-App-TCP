// ============================================================================
// FILE: src/state/positionsMapper.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `mapPositionToItem` and `isRenderablePositionSymbol` in
//   `src/state/positionsMapper.ts`.
//   Verifies that:
//     1. Partial WebSocket updates (`{ ticket, profit, price_current }`) merge
//        into `existing` while preserving `symbol`, `volume`, `openPrice`,
//        `swap`, `commission`, `sl`, and `tp`.
//     2. Explicit `null` or `''` SL/TP values clear `sl`/`tp` to `0`, whereas
//        omitted SL/TP fields preserve `existing.sl`/`existing.tp` on sparse
//        updates (`preserveMissingProtection: true`) and clear them on
//        authoritative rows (`preserveMissingProtection: false`).
//     3. Fresh positions without a `ticket` receive a deterministic fallback ID
//        (`pos_<symbol>_<side>_<time>_<volume>_<openPrice>`).
//     4. Broker symbol suffixes (e.g. `'XAUUSDm'` -> `'XAUUSDM'`) and common
//        wire aliases (`open_price`, `current_price`, `pnl`) are normalized.
//     5. Net open-position `pnl` adds `profit + swap + commission` exactly once,
//        including on profit-only incremental updates.
//     6. Sentinel strings (`'undefined'`, `'UNKNOWN'`, `'UNKNOW'`) are rejected
//        as non-renderable symbols and never overwrite a valid existing symbol.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Domain type for an open position item.
import type { PositionItem } from '../dev/mock/tradingData';

// Functions under test from `positionsMapper.ts`.
import { isRenderablePositionSymbol, mapPositionToItem } from './positionsMapper.ts';

// Test 1: Sparse WebSocket updates merge `profit` and `price_current` into `existing` while keeping all other fields.
test('mapPositionToItem merges partial websocket updates into the existing position', () => {
  const existing: PositionItem = {
    id: '50123',
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.2,
    openPrice: 3245.5,
    currentPrice: 3248.1,
    pnl: 47.75,
    swap: -1.25,
    commission: -0.5,
    openTime: '2026-04-11T10:00:00.000Z',
    sl: 3230,
    tp: 3270,
  };

  // Merge a partial update containing only `ticket`, `profit`, and `price_current`.
  const mapped = mapPositionToItem(
    {
      ticket: 50123,
      profit: 61.5,
      price_current: 3249.8,
    },
    existing,
  );

  // Verify existing fields are preserved and `pnl` equals `61.5 + (-1.25) + (-0.5) = 59.75`.
  assert.equal(mapped.id, '50123');
  assert.equal(mapped.symbol, 'XAUUSD');
  assert.equal(mapped.volume, 0.2);
  assert.equal(mapped.openPrice, 3245.5);
  assert.equal(mapped.currentPrice, 3249.8);
  assert.equal(mapped.swap, -1.25);
  assert.equal(mapped.commission, -0.5);
  assert.equal(mapped.pnl, 59.75);
  assert.equal(mapped.sl, 3230);
  assert.equal(mapped.tp, 3270);
});

// Test 2: Omitted SL/TP fields preserve `existing` values on sparse updates, while explicit `null` or `''` clears them to `0`.
test('mapPositionToItem clears explicit null SL/TP without letting sparse updates erase them', () => {
  const existing: PositionItem = {
    id: '50124',
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 0.2,
    openPrice: 3245.5,
    currentPrice: 3248.1,
    pnl: 47.75,
    swap: 0,
    openTime: '2026-04-11T10:00:00.000Z',
    sl: 3230,
    tp: 3270,
  };

  // Sparse update without `price_sl` / `price_tp` keeps `3230` and `3270`.
  const sparse = mapPositionToItem({ ticket: 50124, profit: 50 }, existing);
  assert.equal(sparse.sl, 3230);
  assert.equal(sparse.tp, 3270);

  // Explicit `null` / `''` clears `sl` and `tp` to `0`.
  const cleared = mapPositionToItem(
    { ticket: 50124, price_sl: null, price_tp: '' },
    existing,
  );

  assert.equal(cleared.sl, 0);
  assert.equal(cleared.tp, 0);
});

// Test 3: `preserveMissingProtection: false` clears omitted SL/TP fields on authoritative REST/reconciliation rows.
test('mapPositionToItem clears omitted protection only for authoritative rows', () => {
  const existing: PositionItem = {
    id: '50125',
    symbol: 'XAUUSD',
    side: 'sell',
    volume: 0.1,
    openPrice: 4140,
    currentPrice: 4139,
    pnl: 10,
    swap: 0,
    openTime: '2026-07-22T10:00:00.000Z',
    sl: 4150,
    tp: 4130,
  };

  // Default (`preserveMissingProtection: true`) keeps `4150` and `4130`.
  const sparse = mapPositionToItem({ ticket: 50125, profit: 11 }, existing);
  assert.equal(sparse.sl, 4150);
  assert.equal(sparse.tp, 4130);

  // Authoritative mode (`preserveMissingProtection: false`) resets omitted SL/TP to `0`.
  const authoritative = mapPositionToItem(
    { ticket: 50125, symbol: 'XAUUSD', side: 'sell', profit: 11 },
    existing,
    { preserveMissingProtection: false },
  );

  assert.equal(authoritative.sl, 0);
  assert.equal(authoritative.tp, 0);
});

// Test 4: When `ticket` / `id` is absent, a deterministic composite ID is generated.
test('mapPositionToItem builds stable ids for fresh positions without random fallbacks', () => {
  const mapped = mapPositionToItem({
    symbol: 'EURUSD',
    side: 'sell',
    volume: 0.1,
    price_open: 1.135,
    price_current: 1.1335,
    profit: 15,
    time_create: 1775901600,
  });

  assert.equal(mapped.id, 'pos_EURUSD_sell_1775901600_0.1_1.135');
  assert.equal(mapped.symbol, 'EURUSD');
  assert.equal(mapped.side, 'sell');
  assert.equal(mapped.pnl, 15);
});

// Test 5: Uppercases broker symbol suffixes (`'XAUUSDm'` -> `'XAUUSDM'`) and parses string-encoded numbers.
test('mapPositionToItem preserves broker symbol suffix identity and common live update aliases', () => {
  const mapped = mapPositionToItem({
    ticket: 801,
    symbol: 'XAUUSDm',
    side: 'BUY',
    volume: '0.2',
    open_price: '3245.5',
    current_price: '3249.8',
    pnl: '61.5',
    time_create: 1775901600,
  });

  assert.equal(mapped.id, '801');
  assert.equal(mapped.symbol, 'XAUUSDM');
  assert.equal(mapped.side, 'buy');
  assert.equal(mapped.openPrice, 3245.5);
  assert.equal(mapped.currentPrice, 3249.8);
  assert.equal(mapped.pnl, 61.5);
});

// Test 6: Net `pnl` equals `profit + swap + commission` (`10 + (-1.25) + (-0.5) = 8.25`).
test('mapPositionToItem calculates net open-position pnl from profit swap and commission once', () => {
  const mapped = mapPositionToItem({
    ticket: 802,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    price_open: 1.1,
    price_current: 1.101,
    profit: 10,
    swap: -1.25,
    commission: -0.5,
    time_create: 1775901600,
  });

  assert.equal(mapped.pnl, 8.25);
  assert.equal(mapped.swap, -1.25);
  assert.equal(mapped.commission, -0.5);
});

// Test 7: Profit-only updates add `existing.swap` and `existing.commission` to the new `profit`.
test('mapPositionToItem preserves existing swap and commission on profit-only updates', () => {
  const existing: PositionItem = {
    id: '803',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 8.25,
    swap: -1.25,
    commission: -0.5,
    openTime: '2026-04-11T10:00:00.000Z',
  };

  const mapped = mapPositionToItem({ ticket: 803, profit: 12 }, existing);

  assert.equal(mapped.pnl, 10.25);
  assert.equal(mapped.swap, -1.25);
  assert.equal(mapped.commission, -0.5);
});

// Test 8: A literal `'undefined'` symbol string in a partial update falls back to `existing.symbol` (`'GBPUSD'`).
test('mapPositionToItem ignores undefined symbol sentinels in partial updates', () => {
  const existing: PositionItem = {
    id: '902',
    symbol: 'GBPUSD',
    side: 'sell',
    volume: 0.1,
    openPrice: 1.251,
    currentPrice: 1.248,
    pnl: 30,
    swap: 0,
    openTime: '2026-04-11T10:00:00.000Z',
  };

  const mapped = mapPositionToItem(
    {
      position_ticket: 902,
      symbol: 'undefined',
      profit: '31.5',
    },
    existing,
  );

  assert.equal(mapped.id, '902');
  assert.equal(mapped.symbol, 'GBPUSD');
  assert.equal(mapped.pnl, 31.5);
});

// Test 9: `isRenderablePositionSymbol` rejects placeholder strings and accepts real symbols.
test('isRenderablePositionSymbol rejects placeholder symbol sentinels', () => {
  assert.equal(isRenderablePositionSymbol('UNKNOWN'), false);
  assert.equal(isRenderablePositionSymbol('UNKNOW'), false);
  assert.equal(isRenderablePositionSymbol('undefined'), false);
  assert.equal(isRenderablePositionSymbol('EURUSD'), true);
});

// Test 10: A `'pnl'` fast-path tick that refreshes profit WITHOUT a fresh price
// must not leave a stale profit/price pairing for calibration: `priceTimeMsc`
// is cleared so live estimators skip calibration for this snapshot.
test('pnl fast-path profit without fresh price clears priceTimeMsc pairing', () => {
  const existing: PositionItem = {
    id: '904',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 10,
    swap: -1.25,
    commission: -0.5,
    openTime: '2026-04-11T10:00:00.000Z',
    priceTimeMsc: 111,
    hasBackendCurrentPrice: true,
  };

  const mapped = mapPositionToItem({
    ticket: 904,
    update_kind: 'pnl',
    profit: 61.5,
    price_time_msc: 999,
  }, existing);

  assert.equal(mapped.pnl, 59.75);
  assert.equal(mapped.currentPrice, 1.101);
  assert.equal(mapped.priceTimeMsc, undefined);
  assert.equal(mapped.hasBackendCurrentPrice, true);
});

// Test 11: A `'pnl'` fast-path tick carrying BOTH fresh price and profit keeps
// the pair aligned (price and its timestamp advance together).
test('pnl fast-path with fresh price and profit keeps the pairing aligned', () => {
  const existing: PositionItem = {
    id: '905',
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    openPrice: 1.1,
    currentPrice: 1.101,
    pnl: 10,
    swap: -1.25,
    commission: -0.5,
    openTime: '2026-04-11T10:00:00.000Z',
    priceTimeMsc: 111,
  };

  const mapped = mapPositionToItem({
    ticket: 905,
    update_kind: 'pnl',
    profit: 61.5,
    price_current: 1.102,
    price_time_msc: 999,
  }, existing);

  assert.equal(mapped.pnl, 59.75);
  assert.equal(mapped.currentPrice, 1.102);
  assert.equal(mapped.priceTimeMsc, 999);
  assert.equal(mapped.hasBackendCurrentPrice, true);
});
