// ============================================================================
// FILE: src/state/positionsState.test.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Unit tests for `buildMergedPositions`, `buildOpenPositionsCacheSignature`,
//   `dedupePositionsById`, `hasPositionPresenceConverged`,
//   `isTerminalPositionUpdate`, and `shouldClearPositionsForLoginSwitch` in
//   `src/state/positionsState.helpers.ts`.
//   Verifies that:
//     1. Updating 1 position in a 200-row ledger preserves object references
//        for all 199 unchanged rows, and an identical snapshot preserves the
//        outer array reference.
//     2. Indexed merging preserves first-duplicate lookup, exact ticket string
//        identity, and stable ordering across equal timestamps.
//     3. `buildOpenPositionsCacheSignature` ignores live `currentPrice` and
//        `pnl` ticks, while changing on volume, SL/TP, or ticket additions/removals.
//     4. Authoritative snapshots drop closed positions while preserving recent
//        unconfirmed optimistic positions (`clientCreatedAt`).
//     5. Once an optimistic position is confirmed by a full snapshot, its
//        `clientCreatedAt` marker is cleared so a later close/SL/TP hit removes it.
//     6. Incremental WebSocket batches (`preserveMissingExisting: true`) retain
//        `clientCreatedAt` and other symbols' rows while evicting terminal rows.
// ============================================================================

// Strict assertion helpers from Node's built-in `assert` module.
import assert from 'node:assert/strict';

// Built-in Node.js test runner.
import test from 'node:test';

// Import position ledger helpers under test.
import {
  buildOpenPositionsCacheSignature,
  buildMergedPositions,
  dedupePositionsById,
  hasPositionPresenceConverged,
  isTerminalPositionUpdate,
  shouldClearPositionsForLoginSwitch,
} from './positionsState.helpers.ts';

// Baseline `PositionItem` fixture used across tests.
const cachedPositionFixture = {
  id: '9101',
  symbol: 'EURUSD',
  side: 'buy' as const,
  volume: 0.1,
  openPrice: 1.14,
  currentPrice: 1.1401,
  pnl: 1,
  swap: 0,
  commission: -0.25,
  openTime: '2026-07-22T05:00:00.000Z',
  sl: 1.13,
  tp: 1.16,
};

// Test 1: Identical snapshots return the exact same array reference, and single-row updates preserve all other row references.
test('a changed position preserves unchanged row references and identical snapshots preserve the ledger', () => {
  const dtos = Array.from({ length: 200 }, (_, index) => ({
    ...cachedPositionFixture, id: String(10000 + index), profit: 1.25,
  }));

  const current = buildMergedPositions([], dtos);

  // Merging identical DTOs returns the exact `current` array reference.
  assert.equal(buildMergedPositions(current, dtos), current);

  // Modify only index 50 (`profit: 9`).
  const changed = buildMergedPositions(current, dtos.map((dto, index) => index === 50 ? { ...dto, profit: 9 } : dto));
  assert.notEqual(changed, current);
  assert.equal(changed[50].pnl, 8.75);

  // Every index except 50 retains its exact object reference.
  for (let index = 0; index < current.length; index++) {
    if (index === 50) assert.notEqual(changed[index], current[index]);
    else assert.equal(changed[index], current[index], `unchanged ticket ${current[index].id}`);
  }
});

// Test 2: Indexed lookup matches the first duplicate row, preserves exact `id` whitespace, and sorts equal `openTime` stably.
test('indexed merge preserves first duplicate lookup, exact ticket spelling and stable equal-time order', () => {
  const first = { ...cachedPositionFixture, id: ' 9101 ', sl: 1.2 };
  const second = { ...first, sl: 1.3 };
  const merged = buildMergedPositions([first, second], [
    { ticket: ' 9101 ', price_current: 1.15 },
    { ticket: 9102, symbol: 'GBPUSD', openTime: first.openTime },
  ], { preserveMissingExisting: true });

  assert.deepEqual(merged.map(position => position.id), [' 9101 ', '9102']);
  assert.equal(merged[0].sl, first.sl);
  assert.equal(merged[0].currentPrice, 1.15);
});

// Test 3: `buildOpenPositionsCacheSignature` is invariant when only `currentPrice` and `pnl` change.
test('open-position cache signature ignores price and PnL-only websocket ticks', () => {
  const before = buildOpenPositionsCacheSignature([cachedPositionFixture]);
  const after = buildOpenPositionsCacheSignature([
    {
      ...cachedPositionFixture,
      currentPrice: 1.145,
      pnl: 50,
    },
  ]);

  assert.equal(after, before);
});

// Test 4: `buildOpenPositionsCacheSignature` changes when volume, SL, TP, or ticket count changes.
test('open-position cache signature changes for open, close, size, and SL/TP ledger updates', () => {
  const initial = buildOpenPositionsCacheSignature([cachedPositionFixture]);

  assert.notEqual(
    buildOpenPositionsCacheSignature([{ ...cachedPositionFixture, volume: 0.05 }]),
    initial,
  );

  assert.notEqual(
    buildOpenPositionsCacheSignature([{ ...cachedPositionFixture, sl: 1.135 }]),
    initial,
  );

  assert.notEqual(
    buildOpenPositionsCacheSignature([{ ...cachedPositionFixture, tp: 1.17 }]),
    initial,
  );

  assert.notEqual(
    buildOpenPositionsCacheSignature([
      cachedPositionFixture,
      { ...cachedPositionFixture, id: '9102' },
    ]),
    initial,
  );

  assert.notEqual(buildOpenPositionsCacheSignature([]), initial);
});

// Test 5: `shouldClearPositionsForLoginSwitch` returns `true` only when switching between two distinct non-null logins.
test('shouldClearPositionsForLoginSwitch only clears when the account really changed', () => {
  assert.equal(shouldClearPositionsForLoginSwitch(null, '2001'), false);
  assert.equal(shouldClearPositionsForLoginSwitch('2001', '2001'), false);
  assert.equal(shouldClearPositionsForLoginSwitch('2001', '2002'), true);
});

// Test 6: Authoritative snapshots remove non-optimistic positions that are missing from `dtos`.
test('buildMergedPositions replaces missing positions from a fresh snapshot so closed trades disappear', () => {
  const merged = buildMergedPositions(
    [
      {
        id: '301',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        openPrice: 1.1,
        currentPrice: 1.101,
        pnl: 4,
        swap: 0,
        openTime: '2026-04-16T10:00:00.000Z',
      },
      {
        id: '302',
        symbol: 'EURUSD',
        side: 'sell',
        volume: 0.2,
        openPrice: 1.102,
        currentPrice: 1.101,
        pnl: 7,
        swap: 0,
        openTime: '2026-04-16T10:01:00.000Z',
      },
    ],
    [
      {
        ticket: 302,
        symbol: 'EURUSD',
        side: 'sell',
        volume: 0.2,
        price_open: 1.102,
        price_current: 1.1005,
        profit: 14,
        swap: 0,
        commission: 0,
        time_create: 1_775_000_100,
      },
    ],
  );

  // Ticket `'301'` was omitted from the fresh snapshot and is removed; `'302'` remains and updates.
  assert.deepEqual(merged.map((position) => position.id), ['302']);
  assert.equal(merged[0]?.currentPrice, 1.1005);
});

// Test 7: Recent optimistic positions (`clientCreatedAt` within 60 s) survive an empty REST snapshot.
test('buildMergedPositions preserves recent optimistic positions that are still waiting for backend confirmation', () => {
  const optimisticCreatedAt = Date.now() - 5000;

  const merged = buildMergedPositions(
    [
      {
        id: '401',
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.3,
        openPrice: 3240,
        currentPrice: 3241,
        pnl: 15,
        swap: 0,
        openTime: '2026-04-16T10:00:00.000Z',
        clientCreatedAt: optimisticCreatedAt,
      },
    ],
    [],
  );

  assert.deepEqual(merged.map((position) => position.id), ['401']);
});

// Test 8: Full-snapshot confirmation clears `clientCreatedAt` so a subsequent empty snapshot removes the closed position.
test('buildMergedPositions clears optimistic state after backend confirmation so SL/TP closes disappear', () => {
  const optimisticCreatedAt = Date.now() - 5000;

  // Confirm ticket `411` via a full snapshot.
  const confirmed = buildMergedPositions(
    [
      {
        id: '411',
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.3,
        openPrice: 3240,
        currentPrice: 3241,
        pnl: 15,
        swap: 0,
        openTime: '2026-04-16T10:00:00.000Z',
        sl: 3230,
        tp: 3260,
        clientCreatedAt: optimisticCreatedAt,
      },
    ],
    [
      {
        ticket: 411,
        symbol: 'XAUUSD',
        side: 'buy',
        volume: 0.3,
        price_open: 3240,
        price_current: 3241,
        price_sl: 3230,
        price_tp: 3260,
        profit: 15,
        swap: 0,
        commission: 0,
        time_create: 1_775_000_000,
      },
    ],
  );

  // `clientCreatedAt` is cleared once the full snapshot confirms the ticket.
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0]?.clientCreatedAt, undefined);

  // When a later snapshot omits `411` (after an SL/TP close), it is removed immediately.
  const afterHitSnapshot = buildMergedPositions(confirmed, []);
  assert.deepEqual(afterHitSnapshot, []);
});

// Test 9: Incremental WebSocket batches (`preserveMissingExisting: true`) keep `clientCreatedAt` and other open rows.
test('incremental websocket confirmation keeps optimistic convergence without dropping other rows', () => {
  const optimisticCreatedAt = Date.now() - 5000;
  const current = [
    {
      id: '421',
      symbol: 'EURUSD',
      side: 'buy' as const,
      volume: 0.1,
      openPrice: 1.14,
      currentPrice: 1.1401,
      pnl: 1,
      swap: 0,
      openTime: '2026-07-22T05:00:00.000Z',
      clientCreatedAt: optimisticCreatedAt,
    },
    {
      id: '422',
      symbol: 'XAUUSD',
      side: 'sell' as const,
      volume: 0.2,
      openPrice: 4120,
      currentPrice: 4119,
      pnl: 20,
      swap: 0,
      openTime: '2026-07-22T04:59:00.000Z',
    },
  ];

  // Apply an incremental WebSocket batch containing only ticket `421`.
  const incremental = buildMergedPositions(
    current,
    [
      {
        ticket: 421,
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        price_open: 1.14,
        price_current: 1.1402,
        profit: 2,
        time_create: 1_779_252_400,
      },
    ],
    { preserveMissingExisting: true },
  );

  // Both `clientCreatedAt` on `421` and the unmentioned `422` row remain intact.
  assert.equal(incremental.find((position) => position.id === '421')?.clientCreatedAt, optimisticCreatedAt);
  assert.deepEqual(incremental.map((position) => position.id).sort(), ['421', '422']);

  // A subsequent empty incremental batch still retains both rows.
  const laterEmptyIncremental = buildMergedPositions(
    incremental,
    [],
    { preserveMissingExisting: true },
  );

  assert.deepEqual(laterEmptyIncremental.map((position) => position.id).sort(), ['421', '422']);
});

// Test 10: `hasPositionPresenceConverged` requires `clientCreatedAt === undefined` for open convergence and absence for close convergence.
test('position presence converges only after authoritative confirmation or actual removal', () => {
  const optimisticPosition = {
    id: '431',
    symbol: 'EURUSD',
    side: 'buy' as const,
    volume: 0.1,
    openPrice: 1.14,
    currentPrice: 1.1401,
    pnl: 1,
    swap: 0,
    openTime: '2026-07-22T05:00:00.000Z',
    clientCreatedAt: Date.now(),
  };

  assert.equal(hasPositionPresenceConverged([optimisticPosition], '431', true), false);
  assert.equal(
    hasPositionPresenceConverged(
      [{ ...optimisticPosition, clientCreatedAt: undefined }],
      '431',
      true,
    ),
    true,
  );

  assert.equal(hasPositionPresenceConverged([optimisticPosition], '431', false), false);
  assert.equal(hasPositionPresenceConverged([], '431', false), true);
});

// Test 11: `dedupePositionsById` keeps the first occurrence when two rows share the same `id`.
test('dedupePositionsById keeps the newest optimistic row when a ticket collides', () => {
  const firstCreatedAt = Date.now();
  const deduped = dedupePositionsById([
    {
      id: '1774502954924',
      symbol: 'GBPUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.342,
      currentPrice: 1.342,
      pnl: 0,
      swap: 0,
      openTime: '2026-05-20T14:27:53.000Z',
      clientCreatedAt: firstCreatedAt,
    },
    {
      id: '1774502954924',
      symbol: 'GBPUSD',
      side: 'buy',
      volume: 0.1,
      openPrice: 1.341,
      currentPrice: 1.341,
      pnl: 0,
      swap: 0,
      openTime: '2026-05-20T14:27:52.000Z',
    },
  ]);

  assert.equal(deduped.length, 1);
  assert.equal(deduped[0]?.id, '1774502954924');
  assert.equal(deduped[0]?.clientCreatedAt, firstCreatedAt);
});

// Test 12: `buildMergedPositions` deduplicates incoming DTOs that resolve to the same ticket ID.
test('buildMergedPositions deduplicates duplicate ticket records from websocket snapshots', () => {
  const merged = buildMergedPositions(
    [],
    [
      {
        order_ticket: 1774502954924,
        symbol: 'GBPUSD',
        side: 'buy',
        volume: 0.1,
        price_open: 1.3419,
        price_current: 1.3421,
        profit: 0,
        time_create: 1_779_285_473,
      },
      {
        position_ticket: 1774502954924,
        symbol: 'GBPUSD',
        side: 'buy',
        volume: 0.1,
        price_open: 1.3419,
        price_current: 1.3421,
        profit: 0,
        time_create: 1_779_285_473,
      },
    ],
  );

  assert.deepEqual(merged.map((position) => position.id), ['1774502954924']);
});

// Test 13: Scoped WebSocket batches (`preserveMissingExisting: true`) update matching tickets without dropping other symbols.
test('buildMergedPositions can merge scoped websocket batches without dropping other symbols', () => {
  const merged = buildMergedPositions(
    [
      {
        id: '601',
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        openPrice: 1.1,
        currentPrice: 1.101,
        pnl: 4,
        swap: 0,
        openTime: '2026-04-16T10:00:00.000Z',
      },
      {
        id: '602',
        symbol: 'XAUUSD',
        side: 'sell',
        volume: 0.2,
        openPrice: 3245,
        currentPrice: 3241,
        pnl: 80,
        swap: 0,
        openTime: '2026-04-16T10:01:00.000Z',
      },
    ],
    [
      {
        ticket: 601,
        symbol: 'EURUSD',
        side: 'buy',
        volume: 0.1,
        price_open: 1.1,
        price_current: 1.102,
        profit: 20,
        swap: 0,
        commission: 0,
        time_create: 1_775_000_000,
      },
    ],
    { preserveMissingExisting: true },
  );

  assert.deepEqual(merged.map((position) => position.id).sort(), ['601', '602']);
  assert.equal(merged.find((position) => position.id === '601')?.currentPrice, 1.102);
  assert.equal(merged.find((position) => position.id === '602')?.symbol, 'XAUUSD');
});

// Test 14: Partial updates for unknown tickets without a `symbol` are dropped so `'UNKNOWN'` placeholder rows never appear.
test('buildMergedPositions does not create visible placeholder positions from symbol-less updates', () => {
  const merged = buildMergedPositions(
    [],
    [
      {
        ticket: 701,
        profit: 11.5,
      },
    ],
    { preserveMissingExisting: true },
  );

  assert.deepEqual(merged, []);
});

// Test 15: `isTerminalPositionUpdate` recognizes close and SL/TP hit status/action/event strings.
test('isTerminalPositionUpdate detects close-like lifecycle payloads so stale trades can be removed immediately', () => {
  assert.equal(isTerminalPositionUpdate({ ticket: 501, status: 'closed' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 502, action: 'closed_by' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 503, event: 'position.close' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 504, event: 'sl_hit' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 505, event: 'position.sl_hit' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 506, event: 'position.tp_hit' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 507, status: 'take_profit_hit' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 507, type: 'position.tp_hit' }), true);
  assert.equal(isTerminalPositionUpdate({ ticket: 508, status: 'open' }), false);
});

// Test 16: Terminal DTOs inside an incremental batch remove that ticket from the merged result.
test('buildMergedPositions removes terminal rows from incremental batches', () => {
  const hitPosition = { ...cachedPositionFixture, id: '507' };
  const openPosition = { ...cachedPositionFixture, id: '508', symbol: 'XAUUSD' };

  const merged = buildMergedPositions(
    [hitPosition, openPosition],
    [
      { ticket: 507, status: 'take_profit_hit' },
      { ticket: 508, profit: 12 },
    ],
    { preserveMissingExisting: true },
  );

  assert.deepEqual(merged.map((position) => position.id), ['508']);
});

// Test 17: Sparse batches keep omitted SL/TP (`preserveMissingExisting: true`), while authoritative snapshots clear them (`preserveMissingExisting: false`).
test('buildMergedPositions distinguishes authoritative protection omission from sparse updates', () => {
  const existing = { ...cachedPositionFixture, id: '509' };
  const row = {
    ticket: 509,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.1,
    price_open: 1.14,
    price_current: 1.141,
    profit: 2,
    time_create: 1_775_000_000,
  };

  const sparse = buildMergedPositions([existing], [row], { preserveMissingExisting: true });
  assert.equal(sparse[0]?.sl, existing.sl);
  assert.equal(sparse[0]?.tp, existing.tp);

  const authoritative = buildMergedPositions([existing], [row], {
    preserveMissingExisting: false,
    preserveModifiedMs: 0,
  });

  assert.equal(authoritative[0]?.sl, 0);
  assert.equal(authoritative[0]?.tp, 0);
});

// Test 18: Equal-timestamp positions stay in one locked deterministic order across partial WS pnl ticks and randomized REST snapshots.
test('buildMergedPositions keeps equal-openTime positions locked in deterministic order without shuffling or signature churn', () => {
  const sharedOpenTime = '2026-11-24T19:00:08.000Z';
  const makeDto = (ticket: number, profit: number) => ({
    ticket,
    symbol: 'EURUSD',
    side: 'buy',
    volume: 0.01,
    price_open: 1.09621,
    price_current: 1.09453,
    profit,
    swap: 0,
    commission: 0,
    openTime: sharedOpenTime,
  });

  // Initial full snapshot arrives in randomized Go map order.
  const initial = buildMergedPositions([], [
    makeDto(11862436, -1.68),
    makeDto(11862430, -1.68),
    makeDto(11862438, -1.68),
    makeDto(11862434, -1.68),
    makeDto(11862432, -1.68),
  ]);
  const expectedOrder = ['11862430', '11862432', '11862434', '11862436', '11862438'];
  assert.deepEqual(initial.map((p) => p.id), expectedOrder);
  const initialSignature = buildOpenPositionsCacheSignature(initial);

  // Incremental WebSocket PnL update touching only a subset of tickets must keep the exact same row order and cache signature.
  const afterWsTick = buildMergedPositions(
    initial,
    [
      { ticket: 11862438, update_kind: 'pnl', price_current: 1.09460, profit: -1.61 },
      { ticket: 11862434, update_kind: 'pnl', price_current: 1.09460, profit: -1.61 },
    ],
    { preserveMissingExisting: true },
  );
  assert.deepEqual(afterWsTick.map((p) => p.id), expectedOrder);
  assert.equal(buildOpenPositionsCacheSignature(afterWsTick), initialSignature);

  // Subsequent 3s REST poll arriving in yet another shuffled order must still preserve the exact same order and signature.
  const afterShuffledRestPoll = buildMergedPositions(afterWsTick, [
    makeDto(11862438, -1.59),
    makeDto(11862434, -1.59),
    makeDto(11862432, -1.59),
    makeDto(11862436, -1.59),
    makeDto(11862430, -1.59),
  ]);
  assert.deepEqual(afterShuffledRestPoll.map((p) => p.id), expectedOrder);
  assert.equal(buildOpenPositionsCacheSignature(afterShuffledRestPoll), initialSignature);
});
