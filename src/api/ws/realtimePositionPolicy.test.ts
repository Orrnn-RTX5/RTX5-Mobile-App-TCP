/**
 * ============================================================================
 * TEST FILE: realtimePositionPolicy.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE CHECKS (in simple words)
 *   It tests the trust rules for position rows that come from the trade
 *   socket (the file with the same name, without ".test"):
 *     - the row filter: socket rows with a general event id can never be added
 *       as new positions (this once turned 8 real positions into 808),
 *     - the stop loss / take profit change finder: only real changes give a hint,
 *     - the full-list check: only a batch that clearly says "full" counts,
 *     - the volume check: it sees when volume left a known position.
 *   The last test makes sure that the normal REST mapper still accepts rows
 *   that only have a plain id, because the strict socket rules are not meant
 *   for REST answers.
 *
 *   Two real helpers from the app state are used as well: the helper that
 *   merges rows into the list of positions, and the REST position mapper.
 *
 * HOW TO READ A TEST
 *   - the first text is the name of the rule being proved
 *   - "assert.equal(a, b)" means: a must be equal to b, otherwise the test fails
 *   - "assert.deepEqual(a, b)" is the same check for whole objects and lists
 *
 * WORDS YOU WILL SEE
 *   - ledger : the app's list of open positions.
 *   - ticket : the number the broker gives to one position.
 */

// Node's built-in tools: "assert" compares values, "test" registers one test.
import assert from 'node:assert/strict';
import test from 'node:test';

// The real helper that merges rows into the list of positions.
import { buildMergedPositions } from '../../state/positionsState.helpers.ts';

// The real REST mapper that turns one server row into an app position.
import { mapPositionToItem } from '../../state/positionsMapper.ts';

// The four helpers under test.
import {
  filterRealtimePositionRows,
  isAuthoritativeRealtimePositionsBatch,
  resolveProtectionChangeHintTickets,
  rowsReduceKnownPositions,
} from './realtimePositionPolicy.ts';

// Builds one fake position row: the given id fields plus fixed values.
// The index makes the open time different for every row.
const makePositionRow = (identity: Record<string, unknown>, index: number) => ({
  ...identity,
  symbol: 'EURUSD',
  side: 'buy',
  volume: 0.01,
  price_open: 1.08,
  price_current: 1.081,
  profit: 0,
  time_create: 1_779_000_000 + index,
});

// RULE: socket rows that only carry a general event id can never be added as new
// positions. Without the filter, 8 real positions plus 800 such rows gave 808.
test('realtime generic event ids cannot reproduce the 808-position accumulation', () => {
  // 8 real positions, each with a real broker ticket, become the ledger.
  const canonicalRows = Array.from({ length: 8 }, (_, index) =>
    makePositionRow({ ticket: 81_000 + index }, index));
  const canonicalLedger = buildMergedPositions([], canonicalRows);

  // 800 rows whose only id is a general event id (not a broker ticket).
  const genericEventRows = Array.from({ length: 800 }, (_, index) =>
    makePositionRow({ id: `position-event-${index}` }, index + 8));

  // Merge without the filter: 808 positions and 8.08 lots appear.
  // This is the observed failure mode before the realtime boundary guard.
  const unsafeMerge = buildMergedPositions(canonicalLedger, genericEventRows, {
    preserveMissingExisting: true,
  });

  assert.equal(unsafeMerge.length, 808);
  assert.equal(Number(unsafeMerge.reduce((sum, row) => sum + row.volume, 0).toFixed(2)), 8.08);

  // The filter throws away all 800 rows and keeps none.
  const filtered = filterRealtimePositionRows(genericEventRows, canonicalLedger);
  assert.equal(filtered.acceptedRows.length, 0);
  assert.equal(filtered.rejectedRows, 800);

  // Merge with the filter: still 8 positions and 0.08 lots.
  const guardedMerge = buildMergedPositions(canonicalLedger, filtered.acceptedRows, {
    preserveMissingExisting: true,
  });

  assert.equal(guardedMerge.length, 8);
  assert.equal(Number(guardedMerge.reduce((sum, row) => sum + row.volume, 0).toFixed(2)), 0.08);
});

// RULE: only a real ticket or position ticket may ADD a new position. A plain id
// may only UPDATE a position the app already holds.
test('realtime creates only canonical position tickets while generic aliases may update known rows', () => {
  // The app already holds one position: ticket 91001.
  const knownLedger = buildMergedPositions([], [makePositionRow({ ticket: 91_001 }, 1)]);
  const filtered = filterRealtimePositionRows(
    [
      // kept: a new real ticket,
      makePositionRow({ ticket: 91_002 }, 2),

      // kept: a new real position ticket (sent as text),
      makePositionRow({ position_ticket: '91003' }, 3),

      // kept: a plain id, but it names the known position,
      makePositionRow({ id: 91_001 }, 4),

      // thrown away: a plain id that names no known position,
      makePositionRow({ id: 'unseen-event-id' }, 5),

      // thrown away: an order ticket is not the number of a position,
      makePositionRow({ order_ticket: 91_004 }, 6),

      // thrown away: zero is not a real ticket.
      makePositionRow({ ticket: 0 }, 7),
    ],
    knownLedger,
  );

  // Exactly the three kept rows, in their original order.
  assert.deepEqual(
    filtered.acceptedRows.map((row) => row.ticket ?? row.position_ticket ?? row.id),
    [91_002, '91003', 91_001],
  );

  // And three rows were thrown away.
  assert.equal(filtered.rejectedRows, 3);
});

// RULE: a stop loss / take profit hint is given only when a row really suggests a
// change. Price ticks and unchanged values give no hint.
test('modify reconciliation hints ignore ordinary ticks and unchanged protection rows', () => {
  // The confirmed position: stop loss 1.07 and take profit 1.1.
  const current = [{ id: '91001', sl: 1.07, tp: 1.1 }];

  // A price tick, and a row with the same stop loss and take profit: no hint.
  assert.deepEqual(resolveProtectionChangeHintTickets([
    { ticket: 91_001, price_current: 1.081, profit: 1.25 },
    { ticket: 91_001, price_sl: 1.07, price_tp: 1.1, profit: 1.5 },
  ], current), []);

  // A new stop loss (long and short field names): one hint, listed only once.
  assert.deepEqual(resolveProtectionChangeHintTickets([
    { ticket: 91_001, price_sl: 1.071, price_tp: 1.1 },
    { ticket: 91_001, sl: 1.071, tp: 1.1 },
  ], current), [91_001]);

  // The stop loss was removed (empty value): a hint.
  assert.deepEqual(resolveProtectionChangeHintTickets([
    { ticket: 91_001, price_sl: null, price_tp: 1.1 },
  ], current), [91_001]);

  // An unreadable stop loss value: a hint, so the app checks with the server.
  assert.deepEqual(resolveProtectionChangeHintTickets([
    { ticket: 91_001, price_sl: 'malformed' },
  ], current), [91_001]);
});

// RULE: a batch may replace the whole list only when it says clearly that it is
// full. Update, delta and scoped batches, and batches with no label, never may.
test('explicit full snapshots replace while scoped and default arrays remain incremental', () => {
  // Clear "full" labels or flags: yes.
  assert.equal(isAuthoritativeRealtimePositionsBatch('positions.snapshot'), true);
  assert.equal(isAuthoritativeRealtimePositionsBatch('positions.full'), true);
  assert.equal(isAuthoritativeRealtimePositionsBatch('', { snapshot: true }), true);
  assert.equal(isAuthoritativeRealtimePositionsBatch('account.snapshot'), true);

  // Update and delta labels: no.
  assert.equal(isAuthoritativeRealtimePositionsBatch('positions.update'), false);
  assert.equal(isAuthoritativeRealtimePositionsBatch('positions.delta'), false);

  // A snapshot that is limited (scoped) to one symbol: no.
  assert.equal(
    isAuthoritativeRealtimePositionsBatch('positions.snapshot', { scope: 'symbol.scoped' }),
    false,
  );

  // No label at all: no.
  assert.equal(isAuthoritativeRealtimePositionsBatch(''), false);
});

// RULE: a row that takes volume off a known position (smaller size or flipped
// side) is a reduction. Price updates and bigger sizes are not.
test('a row that takes volume off a known position is a reduction; reprices and increases are not', () => {
  // The gateway sends a partial close as a plain `position_updated` row, the
  // same event name as a routine reprice, so only the row itself can tell.
  // The ledger: two known positions.
  const ledger = [
    { id: '5201234', volume: 0.02, side: 'buy' as const },
    { id: '5201235', volume: 1, side: 'sell' as const },
  ];

  // Partial close / netting reduction: volume went down.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.01, side: 'buy' }], ledger), true);
  assert.equal(rowsReduceKnownPositions([{ position_ticket: '5201235', volume: '0.5' }], ledger), true);
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201235, volume_lots: 0.99 }], ledger), true);

  // Netting reversal: the side flipped, whatever the new volume is.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.05, side: 'SELL' }], ledger), true);

  // One reduced row is enough in a batch.
  assert.equal(
    rowsReduceKnownPositions([
      { ticket: 5201234, volume: 0.02, price_current: 4050.1, profit: 2.4 },
      { ticket: 5201235, volume: 0.4 },
    ], ledger),
    true,
  );

  // Routine reprice: same volume, or no volume at all.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.02, price_current: 4050.1, profit: 2.4 }], ledger), false);
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, price_current: 4050.1, profit: 2.4 }], ledger), false);

  // A tiny rounding error in the volume is not a reduction.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.020000000000000004 }], ledger), false);

  // Increase: an entry deal only.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.03, side: 'buy' }], ledger), false);

  // A position the ledger has never seen cannot have been reduced.
  assert.equal(rowsReduceKnownPositions([{ ticket: 999, volume: 0.01, side: 'buy' }], ledger), false);

  // Unreadable fields are not evidence.
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 'n/a', side: 'deal_sell' }], ledger), false);

  // No ticket, no rows, or an empty ledger: never a reduction.
  assert.equal(rowsReduceKnownPositions([{ volume: 0.01 }], ledger), false);
  assert.equal(rowsReduceKnownPositions([], ledger), false);
  assert.equal(rowsReduceKnownPositions([{ ticket: 5201234, volume: 0.01 }], []), false);
});

// RULE: the normal REST mapper still accepts a row that only has a plain id.
// The strict socket rules must not change how REST answers are read.
test('REST mapping remains compatible with valid id-only position rows', () => {
  const mapped = mapPositionToItem(makePositionRow({ id: 'rest-position-42' }, 42));

  // The plain id becomes the position id, and the other fields are read normally.
  assert.equal(mapped.id, 'rest-position-42');
  assert.equal(mapped.symbol, 'EURUSD');
  assert.equal(mapped.volume, 0.01);
});
