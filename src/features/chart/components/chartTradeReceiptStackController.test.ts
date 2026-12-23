// =============================================================================
// FILE: chartTradeReceiptStackController.test.ts
//
// Tests the receipt stack controller of the chart. When the user taps Buy or Sell, each trade gets
// a receipt row (a small bar: pending with a spinner, then confirmed, failed or unconfirmed). Many
// fast taps make a stack of rows. The controller keeps that list and closes rows on timers.
//
// How it checks: it runs the real reducer (a function that takes the list and one event and
// returns the new list) and the real controller with many sample events. For the timer tests it
// swaps the global timer functions for fakes, so the test can fire each timer by hand. One test
// also reads the controller source as text to make sure there is no size limit.
//
// Rules protected: no row is ever dropped by a limit; rows stay in tap order; each event changes
// only its own row and keeps the other row objects the same; timers close only their own row and
// are all cleared when the controller is thrown away.
// =============================================================================

// Test tools, the file reading helpers, and the controller, reducer and types under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  createChartTradeReceiptStackController,
  reduceChartTradeReceiptStack,
  type ChartTradeQueueEvent,
  type ChartTradeQueueFeedback,
  type ChartTradeReceiptSnapshot,
} from './chartTradeReceiptStackController';

// Number of fast trades for the stress tests, and one fixed fill time shared by all results.
const RAPID_TRADE_COUNT = 100;
const SHARED_EXECUTED_AT = '2026-08-08T12:34:56.789Z';

// A "pending" event: a 0.01 lot Bitcoin (BTCUSD) sell just sent, with its queue id.
const pendingEvent = (queueId: number): ChartTradeQueueEvent => ({
  queueId,
  status: 'pending',
  side: 'sell',
  symbol: 'BTCUSD',
  volume: 0.01,
});

// One success result used for every confirmed trade. All use the same ticket on purpose, to prove
// rows are matched by queue id and not by ticket.
const sharedConfirmedFeedback: ChartTradeQueueFeedback = {
  visible: true,
  type: 'success',
  side: 'sell',
  symbol: 'BTCUSD',
  ticket: 'same-ticket-for-identity-stress',
  price: 116_250.25,
  volume: 0.01,
  executedAt: SHARED_EXECUTED_AT,
  executionConfirmed: true,
};

// A "confirmed" event for a queue id, with the shared success result.
const confirmedEvent = (queueId: number): ChartTradeQueueEvent => ({
  ...pendingEvent(queueId),
  status: 'confirmed',
  feedback: sharedConfirmedFeedback,
});

// Builds a list with the given number of pending rows, added one by one in tap order.
const buildPendingSnapshot = (count = RAPID_TRADE_COUNT): ChartTradeReceiptSnapshot => {
  let snapshot: ChartTradeReceiptSnapshot = [];
  for (let queueId = 1; queueId <= count; queueId += 1) {
    snapshot = reduceChartTradeReceiptStack(snapshot, pendingEvent(queueId));
  }

  return snapshot;
};

// Returns just the queue ids of the rows, in order.
const queueIds = (snapshot: ChartTradeReceiptSnapshot): number[] =>
  snapshot.map((entry) => entry.queueId);

// Rule: 100 fast trades give 100 rows, all different, the first tap at the top and the newest at
// the bottom.
test('100 rapid pending trades are never truncated and remain in click order from top to bottom', () => {
  const snapshot = buildPendingSnapshot();
  const ids = queueIds(snapshot);

  assert.equal(snapshot.length, RAPID_TRADE_COUNT);
  assert.equal(new Set(ids).size, RAPID_TRADE_COUNT);
  assert.equal(ids[0], 1, 'the first trade must remain at the top');
  assert.equal(ids.at(-1), RAPID_TRADE_COUNT, 'the newest trade must appear at the bottom');
  assert.deepEqual(ids, Array.from({ length: RAPID_TRADE_COUNT }, (_, index) => index + 1));
});

// Rule: results that arrive newest first still update the right rows, and the row order never
// changes. Every row ends up confirmed with its own data.
test('100 out-of-order confirmations settle by queue identity without changing click order', () => {
  let snapshot = buildPendingSnapshot();
  const originalOrder = queueIds(snapshot);

  // Confirm from the last trade back to the first, checking the order after each step.
  for (let queueId = RAPID_TRADE_COUNT; queueId >= 1; queueId -= 1) {
    snapshot = reduceChartTradeReceiptStack(snapshot, confirmedEvent(queueId));
    assert.deepEqual(queueIds(snapshot), originalOrder, `confirmation ${queueId} must update its existing row`);
  }

  assert.deepEqual(queueIds(snapshot), originalOrder);
  assert.equal(new Set(queueIds(snapshot)).size, RAPID_TRADE_COUNT);
  for (const receipt of snapshot) {
    assert.equal(receipt.status, 'confirmed');
    assert.equal(receipt.feedback, sharedConfirmedFeedback);
    assert.equal(receipt.feedback?.executedAt, SHARED_EXECUTED_AT);
    assert.equal(receipt.symbol, 'BTCUSD');
    assert.equal(receipt.side, 'sell');
    assert.equal(receipt.volume, 0.01);
  }
});

// Rule: closing three rows by hand removes only those three. The other 97 stay in order as the
// very same objects, so their list items do not redraw.
test('arbitrary dismissals remove only their queue IDs and leave the other 97 unchanged', () => {
  const controller = createChartTradeReceiptStackController();
  const dismissedIds = new Set([3, 51, 88]);

  // Fill the controller with 100 rows, close three of them, and compare before and after. The
  // controller is always thrown away at the end, even if a check fails.
  try {
    for (let queueId = 1; queueId <= RAPID_TRADE_COUNT; queueId += 1) {
      controller.applyEvent(pendingEvent(queueId));
    }

    const before = controller.getSnapshot();

    dismissedIds.forEach((queueId) => controller.dismiss(queueId));

    const after = controller.getSnapshot();
    assert.equal(after.length, 97);
    assert.deepEqual(
      queueIds(after),
      queueIds(before).filter((queueId) => !dismissedIds.has(queueId)),
    );

    for (const receipt of after) {
      assert.equal(
        receipt,
        before.find((candidate) => candidate.queueId === receipt.queueId),
        `queue ${receipt.queueId} must retain its object identity`,
      );
    }
  } finally {
    controller.dispose();
  }
});

// Rule: a "cancelled" event (for example from an old login session) removes its row only, and the
// other rows stay the same objects.
test('cancelled removes exactly its pending receipt', () => {
  const before = buildPendingSnapshot(5);
  const cancelled = reduceChartTradeReceiptStack(before, {
    ...pendingEvent(3),
    status: 'cancelled',
  });

  assert.deepEqual(queueIds(cancelled), [1, 2, 4, 5]);
  assert.equal(cancelled.length, before.length - 1);
  for (const receipt of cancelled) {
    assert.equal(
      receipt,
      before.find((candidate) => candidate.queueId === receipt.queueId),
      `cancelling queue 3 must not replace queue ${receipt.queueId}`,
    );
  }
});

// Rule: a failed result and an unconfirmed result (sent, but no proof it was filled) each update
// only their own row, keep the order, and leave the other rows untouched.
test('failed and unconfirmed events update only their exact queue IDs', () => {
  const pending = buildPendingSnapshot(5);

  // Sample error results: one refused by the broker, one not confirmed.
  const failedFeedback: ChartTradeQueueFeedback = {
    visible: true,
    type: 'error',
    title: 'Order failed',
    message: 'Rejected by broker',
    executionConfirmed: false,
  };

  const unconfirmedFeedback: ChartTradeQueueFeedback = {
    visible: true,
    type: 'error',
    title: 'Execution unconfirmed',
    message: 'Verify the position before retrying',
    executionConfirmed: false,
  };

  // Row 2 fails and row 4 is unconfirmed.
  const withFailure = reduceChartTradeReceiptStack(pending, {
    ...pendingEvent(2),
    status: 'failed',
    feedback: failedFeedback,
  });

  const settled = reduceChartTradeReceiptStack(withFailure, {
    ...pendingEvent(4),
    status: 'unconfirmed',
    feedback: unconfirmedFeedback,
  });

  assert.deepEqual(queueIds(settled), queueIds(pending));
  assert.equal(settled.find((entry) => entry.queueId === 2)?.status, 'failed');
  assert.equal(settled.find((entry) => entry.queueId === 2)?.feedback, failedFeedback);
  assert.equal(settled.find((entry) => entry.queueId === 4)?.status, 'unconfirmed');
  assert.equal(settled.find((entry) => entry.queueId === 4)?.feedback, unconfirmedFeedback);
  for (const queueId of [1, 3, 5]) {
    assert.equal(
      settled.find((entry) => entry.queueId === queueId),
      pending.find((entry) => entry.queueId === queueId),
      `queue ${queueId} must remain untouched`,
    );
  }
});

// Rule: each finished row (confirmed, failed, unconfirmed) gets its own close timer. A timer
// closes only its row. Throwing the controller away clears all timers and empties the list, and a
// late timer then does nothing.
test('terminal timers independently dismiss only their own rows and dispose cleanly', () => {
  // Keep the real timer functions so they can be put back at the end.
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const scheduled = new Map<number, {
    callback: () => void;
    delay: number | undefined;
    cleared: boolean;
  }>();

  let nextTimerId = 1;

  // Fake timer start: saves the callback and delay under a new id instead of waiting.
  globalThis.setTimeout = ((callback: (...args: any[]) => void, delay?: number) => {
    const timerId = nextTimerId;
    nextTimerId += 1;
    scheduled.set(timerId, {
      callback: () => callback(),
      delay,
      cleared: false,
    });

    return timerId as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  // Fake timer stop: marks the saved timer as cleared.
  globalThis.clearTimeout = ((timer: ReturnType<typeof setTimeout>) => {
    const scheduledTimer = scheduled.get(Number(timer));
    if (scheduledTimer) scheduledTimer.cleared = true;
  }) as typeof clearTimeout;

  try {
    // A controller that closes finished rows after 7 ms, with four pending rows.
    const controller = createChartTradeReceiptStackController({ terminalDismissMs: 7 });
    for (let queueId = 1; queueId <= 4; queueId += 1) {
      controller.applyEvent(pendingEvent(queueId));
    }

    // Finish rows 1, 2 and 3 in three ways. Each gets one timer of 7 ms.
    controller.applyEvent(confirmedEvent(1));
    controller.applyEvent({
      ...pendingEvent(2),
      status: 'failed',
      feedback: { visible: true, type: 'error', message: 'failed' },
    });

    controller.applyEvent({
      ...pendingEvent(3),
      status: 'unconfirmed',
      feedback: { visible: true, type: 'error', message: 'unconfirmed' },
    });

    assert.equal(scheduled.size, 3);
    assert.deepEqual([...scheduled.values()].map((timer) => timer.delay), [7, 7, 7]);

    // Fire timer 2 then timer 1: only their own rows disappear.
    scheduled.get(2)?.callback();
    assert.deepEqual(queueIds(controller.getSnapshot()), [1, 3, 4]);

    scheduled.get(1)?.callback();
    assert.deepEqual(queueIds(controller.getSnapshot()), [3, 4]);

    // Finish row 4 too, then throw the controller away: the list is empty and open timers are
    // cleared.
    controller.applyEvent(confirmedEvent(4));
    assert.equal(scheduled.size, 4);
    controller.dispose();

    assert.deepEqual(controller.getSnapshot(), []);
    assert.equal(scheduled.get(3)?.cleared, true, 'queue 3 timer must be cleared on dispose');
    assert.equal(scheduled.get(4)?.cleared, true, 'queue 4 timer must be cleared on dispose');

    // Firing the old timers after that changes nothing.
    scheduled.get(3)?.callback();
    scheduled.get(4)?.callback();
    assert.deepEqual(controller.getSnapshot(), [], 'disposed callbacks must be harmless');

  // Always put the real timer functions back.
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

// Rule: the controller code has no "keep only the first N rows" cut and no constant named like a
// maximum or limit for receipts or trades. It only copies the full list.
test('controller source has no receipt-count cap or truncating slice', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/chartTradeReceiptStackController.ts'),
    'utf8',
  );

  assert.doesNotMatch(source, /\.slice\(\s*0\s*,/);
  assert.doesNotMatch(
    source,
    /\b(?:MAX|LIMIT|CAP)[A-Z0-9_]*(?:RECEIPT|STACK|ROW|TRADE)[A-Z0-9_]*\s*=/i,
  );

  assert.doesNotMatch(
    source,
    /\b(?:RECEIPT|STACK|ROW|TRADE)[A-Z0-9_]*(?:MAX|LIMIT|CAP)[A-Z0-9_]*\s*=/i,
  );

  assert.match(source, /const next = snapshot\.slice\(\);/);
});

// Rule: with a pending close time set, each new row starts a 1 second timer at once, so a row can
// never stay forever. When the result arrives, the pending timer is replaced with a new full 1
// second timer. Rows then close one by one in tap order.
test('pendingDismissMs starts each popup 1s timer on click and never leaves popups stuck', () => {
  // Same fake timers as above.
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const scheduled = new Map<number, {
    callback: () => void;
    delay: number | undefined;
    cleared: boolean;
  }>();

  let nextTimerId = 1;

  globalThis.setTimeout = ((callback: (...args: any[]) => void, delay?: number) => {
    const timerId = nextTimerId++;
    scheduled.set(timerId, {
      callback: () => callback(),
      delay,
      cleared: false,
    });

    return timerId as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  globalThis.clearTimeout = ((timer: ReturnType<typeof setTimeout>) => {
    const scheduledTimer = scheduled.get(Number(timer));
    if (scheduledTimer) scheduledTimer.cleared = true;
  }) as typeof clearTimeout;

  try {
    // A controller with 1 second for pending rows and 1 second for finished rows, and two taps.
    const controller = createChartTradeReceiptStackController({
      pendingDismissMs: 1_000,
      terminalDismissMs: 1_000,
    });

    controller.applyEvent(pendingEvent(1));
    controller.applyEvent(pendingEvent(2));
    assert.equal(scheduled.size, 2);
    assert.deepEqual([...scheduled.values()].map((t) => t.delay), [1_000, 1_000]);

    // Row 1 is confirmed: its pending timer is cleared and a new 1 second timer starts.
    // Confirming within the 1s window replaces the pending timer with a full 1s terminal timer.
    controller.applyEvent(confirmedEvent(1));
    assert.equal(scheduled.size, 3);
    assert.equal(scheduled.get(1)?.cleared, true);
    assert.equal(scheduled.get(3)?.delay, 1_000);
    assert.equal(controller.getSnapshot()[0]?.status, 'confirmed');

    // Fire the timers in tap order: row 1 goes, then row 2 goes.
    // Expiring in click sequence removes popups one by one after 1 second.
    scheduled.get(3)?.callback();
    assert.deepEqual(queueIds(controller.getSnapshot()), [2]);
    scheduled.get(2)?.callback();
    assert.deepEqual(queueIds(controller.getSnapshot()), []);
    controller.dispose();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test('default controller gives failed order receipts a longer 2s dismiss window than 1s confirmed receipts', () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const delays: number[] = [];
  let nextTimerId = 1;

  globalThis.setTimeout = ((_callback: (...args: any[]) => void, delay?: number) => {
    delays.push(delay ?? -1);
    return (nextTimerId++) as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;
  globalThis.clearTimeout = (() => undefined) as typeof clearTimeout;

  try {
    const controller = createChartTradeReceiptStackController();
    controller.applyEvent(confirmedEvent(1));
    controller.applyEvent({
      ...pendingEvent(2),
      status: 'failed',
      feedback: { visible: true, type: 'error', message: 'Insufficient margin' },
    });
    assert.deepEqual(delays, [1_000, 2_000]);
    controller.dispose();
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

// Rule: six identical failed taps (same symbol + side + volume + reason)
// coalesce into ONE failed row whose count grows, instead of stacking six
// identical red rows. The pending row of each repeat is dropped on failure.
test('identical consecutive failures coalesce into one row with a growing count', () => {
  const reason = 'Market closed · next opening at Mon 09:00';
  const failedFeedback: ChartTradeQueueFeedback = {
    visible: true,
    type: 'error',
    title: 'Market Closed',
    message: 'Market is closed for XAUUSD; next opening at Mon 09:00',
    detail: 'Market is closed for XAUUSD; next opening at Mon 09:00',
    code: 'MARKET_CLOSED',
  };
  const failedEvent = (queueId: number): ChartTradeQueueEvent => ({
    queueId,
    status: 'failed',
    side: 'buy',
    symbol: 'XAUUSD',
    volume: 0.01,
    failureReason: reason,
    feedback: failedFeedback,
  });

  let snapshot: ChartTradeReceiptSnapshot = [];
  for (let queueId = 1; queueId <= 6; queueId += 1) {
    snapshot = reduceChartTradeReceiptStack(snapshot, pendingEvent(queueId));
    // pendingEvent is a BTCUSD sell; rebuild the pending row for this tap.
    snapshot = snapshot.map((entry) =>
      entry.queueId === queueId
        ? { ...entry, side: 'buy' as const, symbol: 'XAUUSD' }
        : entry);
    snapshot = reduceChartTradeReceiptStack(snapshot, failedEvent(queueId));
  }

  assert.equal(snapshot.length, 1, 'six identical failures must be one row');
  assert.equal(snapshot[0].status, 'failed');
  assert.equal(snapshot[0].queueId, 1, 'the surviving row keeps the first failure identity');
  assert.equal(snapshot[0].failureCount, 6);
  assert.equal(snapshot[0].failureReason, reason);
  assert.equal(snapshot[0].feedback, failedFeedback);
});

// Rule: failures that differ in side, volume or reason stay separate rows;
// a directly-failed new event (no pending row) also coalesces.
test('different failures stay separate and direct failures coalesce', () => {
  const marketClosed = (queueId: number): ChartTradeQueueEvent => ({
    queueId, status: 'failed', side: 'buy', symbol: 'XAUUSD', volume: 0.01,
    failureReason: 'Market closed',
  });

  let snapshot: ChartTradeReceiptSnapshot = [];
  snapshot = reduceChartTradeReceiptStack(snapshot, marketClosed(1));
  snapshot = reduceChartTradeReceiptStack(snapshot, marketClosed(2));
  assert.equal(snapshot.length, 1);
  assert.equal(snapshot[0].failureCount, 2);

  snapshot = reduceChartTradeReceiptStack(snapshot, { ...marketClosed(3), side: 'sell' });
  snapshot = reduceChartTradeReceiptStack(snapshot, { ...marketClosed(4), volume: 0.02 });
  snapshot = reduceChartTradeReceiptStack(snapshot, {
    ...marketClosed(5),
    failureReason: 'Insufficient margin',
  });
  assert.equal(snapshot.length, 4);
  assert.deepEqual(
    snapshot.map((entry) => entry.failureCount ?? 1),
    [2, 1, 1, 1],
  );
});

// Rule: through the controller, a repeated identical failure refreshes the
// surviving row (count + timer) and leaves exactly one row on screen.
test('controller coalesces repeated identical failures into one timed row', () => {
  const controller = createChartTradeReceiptStackController();
  try {
    for (let queueId = 1; queueId <= 3; queueId += 1) {
      controller.applyEvent({
        queueId, status: 'pending', side: 'sell', symbol: 'XAUUSD', volume: 0.01,
      });
      controller.applyEvent({
        queueId, status: 'failed', side: 'sell', symbol: 'XAUUSD', volume: 0.01,
        failureReason: 'Market closed',
        feedback: {
          visible: true, type: 'error', title: 'Market Closed',
          message: 'Market is closed for XAUUSD', code: 'MARKET_CLOSED',
        },
      });
    }
    const snap = controller.getSnapshot();
    assert.equal(snap.length, 1);
    assert.equal(snap[0].queueId, 1);
    assert.equal(snap[0].failureCount, 3);
    assert.equal(snap[0].failureReason, 'Market closed');
  } finally {
    controller.dispose();
  }
});
