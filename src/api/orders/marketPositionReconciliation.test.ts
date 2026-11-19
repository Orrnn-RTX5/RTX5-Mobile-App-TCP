// =================================================================================================
// TEST FILE: marketPositionReconciliation.test.ts
//
// WHAT THIS FILE DOES (in simple words)
// It tests marketPositionReconciliation.ts (the code that reads the positions list again after an
// order and decides if the list can be trusted). Every test uses a fake server that returns
// prepared lists, one per read, and checks which list is saved into the app.
//
// WORDS: "commit" = save a list into the app. "ledger" = the broker's real list of open positions.
// "netting" = trades of one symbol are merged into one position.
//
// HOW TO RUN ONLY THIS FILE
//   node ./scripts/run-tsx-cli.js --test src/api/orders/marketPositionReconciliation.test.ts
// =================================================================================================

// "assert" is the checking tool. An assert line fails the test when the real value is not the
// expected value.
import assert from 'node:assert/strict';

// "test" registers one test case: a name and a function to run.
import test from 'node:test';

// The type of one open position.
import type { Position } from '../positions/index.ts';

// The type of an order answer.
import type { PlaceOrderResponse } from './types.ts';

// The three functions that are being tested.
import {
  // Checks whether a positions list agrees with a batch of order outcomes.
  hasMarketPositionReconciliationBatchConverged,

  // Checks whether a positions list agrees with a single order outcome.
  hasMarketPositionReconciliationConverged,

  // Polls and commits the positions list once it converges with order outcomes.
  reconcileMarketOrderPositions,
} from './marketPositionReconciliation.ts';

// Helper: build a fake open position with the given ticket and volume. All other values are fixed.
const position = (ticket: number, volume = 0.1): Position => ({
  // Position ticket ID.
  ticket,

  // Fake account login number.
  account_login: 10,

  // Fixed instrument symbol.
  symbol: 'EURUSD',

  // Fixed buy direction.
  side: 'buy',

  // Position size in lots.
  volume,

  // Fixed entry price.
  price_open: 1.1,

  // Fixed current market price.
  price_current: 1.1,

  // Zero floating profit and swap.
  profit: 0,

  // Zero swap fee.
  swap: 0,

  // Fixed creation timestamp.
  time_create: 1,

  // Fixed update timestamp.
  time_update: 1,
});

// Helper: build a fake order answer with the given action ("opened", "closed" and so on) and
// position ticket.
const response = (action: string, ticket = 55): PlaceOrderResponse => ({
  // Fixed order ticket ID.
  order_ticket: 54,

  // Position ticket ID affected by the order.
  position_ticket: ticket,

  // Fixed execution fill price.
  price: 1.1,

  // Filled status.
  status: 'filled',

  // Fixed execution timestamp.
  time: 1,

  // Position lifecycle action ("opened", "closed", "increased", etc.).
  action,

  // Fixed instrument symbol.
  symbol: 'EURUSD',

  // Fixed buy side.
  side: 'buy',

  // Fixed order volume.
  volume: 0.1,
});

// TEST 1: after an "opened" order, an early empty list must NOT be saved. The list is saved only
// when the new ticket appears in it.
test('opened trade keeps a stale empty ledger off-screen until its ticket appears', async () => {
  // The fake server gives an empty list first, then a list with ticket 55.
  const candidates: Position[][] = [[], [position(55)]];

  // Records every list that was saved.
  const commits: Position[][] = [];

  // Run the reconciliation with fake helpers.
  const result = await reconcileMarketOrderPositions(response('opened'), {
    // Every read returns the next prepared list.
    readPositions: async () => candidates.shift() ?? [],

    // Saving only records the list.
    commitPositions: (positions) => commits.push(positions),

    // The account session stays active.
    isOwnerCurrent: () => true,

    // Waiting takes no time.
    wait: async () => undefined,
  });

  // A list was saved...
  assert.equal(result, 'committed');

  // ...exactly once, and it is the list with ticket 55. The empty list was skipped.
  assert.deepEqual(commits.map((rows) => rows.map((row) => row.ticket)), [[55]]);
});

// TEST 2: after a "closed" order, a truly empty list IS saved, because the position is really gone.
test('closed trade commits a genuine authoritative empty ledger', async () => {
  // The first read still shows the position, the second read is empty.
  const candidates: Position[][] = [[position(55)], []];

  // Records every list that was saved.
  const commits: Position[][] = [];

  // Run the reconciliation with fake helpers.
  const result = await reconcileMarketOrderPositions(response('closed'), {
    readPositions: async () => candidates.shift() ?? [],
    commitPositions: (positions) => commits.push(positions),
    isOwnerCurrent: () => true,
    wait: async () => undefined,
  });

  // A list was saved...
  assert.equal(result, 'committed');

  // ...and it is the empty one.
  assert.deepEqual(commits, [[]]);
});

// TEST 3: netting changes and unknown actions are never accepted on the first read.
test('netting updates and unknown actions require the second read', () => {
  // "increased", first read (attempt 0): not accepted, even though the ticket is there.
  assert.equal(hasMarketPositionReconciliationConverged(response('increased'), [position(55)], 0), false);

  // "increased", second read (attempt 1): accepted.
  assert.equal(hasMarketPositionReconciliationConverged(response('increased'), [position(55, 0.2)], 1), true);

  // Empty action, first read: not accepted.
  assert.equal(hasMarketPositionReconciliationConverged(response(''), [position(55)], 0), false);

  // Empty action, second read: accepted.
  assert.equal(hasMarketPositionReconciliationConverged(response(''), [position(55)], 1), true);
});

// TEST 4: when the list never shows the opened ticket, nothing is saved and the result is
// "unresolved".
test('unresolved confirmed execution never commits a contradictory candidate', async () => {
  // Records every list that was saved.
  const commits: Position[][] = [];

  // Run with only 3 reads. Every read returns an empty list.
  const result = await reconcileMarketOrderPositions(response('opened'), {
    readPositions: async () => [],
    commitPositions: (positions) => commits.push(positions),
    isOwnerCurrent: () => true,
    wait: async () => undefined,
    maxAttempts: 3,
  });

  // The result is "unresolved"...
  assert.equal(result, 'unresolved');

  // ...and nothing was saved.
  assert.deepEqual(commits, []);
});

// TEST 5: when the user leaves the account session during a read, nothing is saved and the result
// is "stale".
test('owner change stops reconciliation without committing', async () => {
  // Says if the session is still active.
  let current = true;

  // Records every list that was saved.
  const commits: Position[][] = [];

  // Run the reconciliation.
  const result = await reconcileMarketOrderPositions(response('opened'), {
    // The fake read switches the session to "not active" and then returns a matching list.
    readPositions: async () => {
      current = false;
      return [position(55)];
    },
    commitPositions: (positions) => commits.push(positions),
    isOwnerCurrent: () => current,
    wait: async () => undefined,
  });

  // The result is "stale"...
  assert.equal(result, 'stale');

  // ...and nothing was saved, even though the list matched.
  assert.deepEqual(commits, []);
});

// TEST 6: for 50 opened orders at once, the list is saved only when ALL 50 tickets are in it.
test('a 50-order batch cannot commit until every distinct opened ticket is present', async () => {
  // 50 answers with the tickets 1 to 50.
  const evidence = Array.from({ length: 50 }, (_, index) => response('opened', index + 1));

  // The full list with all 50 positions.
  const completeLedger = Array.from({ length: 50 }, (_, index) => position(index + 1));

  // First read: only ticket 50. Second read: the full list.
  const candidates: Position[][] = [[position(50)], completeLedger];

  // Records every list that was saved.
  const commits: Position[][] = [];

  // A list with one ticket does not agree with 50 answers.
  assert.equal(
    hasMarketPositionReconciliationBatchConverged(evidence, [position(50)], 1),
    false,
  );

  // Run the reconciliation.
  const result = await reconcileMarketOrderPositions(evidence, {
    readPositions: async () => candidates.shift() ?? [],
    commitPositions: (positions) => commits.push(positions),
    isOwnerCurrent: () => true,
    wait: async () => undefined,
  });

  // A list was saved...
  assert.equal(result, 'committed');

  // ...once...
  assert.equal(commits.length, 1);

  // ...and it holds all 50 positions.
  assert.equal(commits[0].length, 50);
});

// TEST 7: one answer says ticket 55 was opened and another says it was closed. The app cannot know
// the final state, so the careful rule is used: do not accept on the first read, accept from the
// second read.
test('conflicting same-ticket presence falls back to the conservative second-read backstop', () => {
  // First read (attempt 0): not accepted.
  assert.equal(
    hasMarketPositionReconciliationBatchConverged(
      [response('opened', 55), response('closed', 55)],
      [],
      0,
    ),
    false,
  );

  // Second read (attempt 1): accepted.
  assert.equal(
    hasMarketPositionReconciliationBatchConverged(
      [response('opened', 55), response('closed', 55)],
      [],
      1,
    ),
    true,
  );
});

// TEST 8: 50 "increased" answers for the same ticket. The list keeps changing while the broker
// works. It is saved only after two reads in a row show the same list.
test('a same-ticket netting burst waits for two identical ledger-shape reads', async () => {
  // 50 answers, all for ticket 55.
  const evidence = Array.from({ length: 50 }, () => response('increased', 55));

  // The volume grows over three reads (0.2, 0.8, 1.5) and stays at 1.5 on the fourth read.
  const candidates = [
    [position(55, 0.2)],
    [position(55, 0.8)],
    [position(55, 1.5)],
    [position(55, 1.5)],
  ];

  // Records every list that was saved.
  const commits: Position[][] = [];

  // Counts the reads.
  let reads = 0;

  // Run the reconciliation.
  const result = await reconcileMarketOrderPositions(evidence, {
    // Every read returns the next prepared list. After the last one, the last list is returned
    // again and again.
    readPositions: async () => {
      const candidate = candidates[Math.min(reads, candidates.length - 1)];
      reads += 1;
      return candidate;
    },
    commitPositions: (positions) => commits.push(positions),
    isOwnerCurrent: () => true,
    wait: async () => undefined,
  });

  // A list was saved...
  assert.equal(result, 'committed');

  // ...after 4 reads, because only the third and the fourth read were equal...
  assert.equal(reads, 4);

  // ...it was saved once...
  assert.equal(commits.length, 1);

  // ...and it has the final volume 1.5.
  assert.equal(commits[0][0].volume, 1.5);
});

// TEST 9: conflicting answers for one ticket (opened and closed). The second read is different from
// the first, so it is not saved yet. The third read equals the second, so it is saved.
test('conflicting same-ticket actions do not commit a changing second snapshot', async () => {
  // Read 1: the position is there. Read 2 and read 3: an empty list.
  const candidates = [[position(55)], [], []];

  // Records every list that was saved.
  const commits: Position[][] = [];

  // Counts the reads.
  let reads = 0;

  // Run the reconciliation.
  const result = await reconcileMarketOrderPositions(
    [response('opened', 55), response('closed', 55)],
    {
      readPositions: async () => {
        const candidate = candidates[Math.min(reads, candidates.length - 1)];
        reads += 1;
        return candidate;
      },
      commitPositions: (positions) => commits.push(positions),
      isOwnerCurrent: () => true,
      wait: async () => undefined,
    },
  );

  // A list was saved...
  assert.equal(result, 'committed');

  // ...after 3 reads...
  assert.equal(reads, 3);

  // ...and it is the empty one.
  assert.deepEqual(commits, [[]]);
});
