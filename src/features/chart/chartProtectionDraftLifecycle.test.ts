// =============================================================================
// FILE: chartProtectionDraftLifecycle.test.ts
//
// Tests for chartProtectionDraftLifecycle.ts. A "protection draft" is the SL/TP (stop loss / take
// profit) the user prepares on the chart before a Market Execution order (buy or sell now). Each
// draft gets a unique id. The app follows the draft through sending, broker answer and
// "reconciled" (the position list really shows the result), and only then clears it. How it
// checks: it runs the real functions: id creation, the one-sender lock, the small event channels
// (subscribe / publish / unsubscribe), and the reconcile check.
// =============================================================================

// Test tools and the draft lifecycle functions under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChartProtectionPositionSignature,
  createChartProtectionDraftId,
  hasChartProtectionDraftReconciled,
  publishChartProtectionDraftExecution,
  publishChartProtectionDraftSubmission,
  releaseChartProtectionDraftSubmission,
  subscribeChartProtectionDraftExecution,
  subscribeChartProtectionDraftSubmission,
  tryBeginChartProtectionDraftSubmission,
  type ChartProtectionDraftExecutionEvent,
} from './chartProtectionDraftLifecycle';

// Two ids made for the same session and symbol are different, and both start with that scope.
test('chart protection draft ids remain unique within one chart session scope', () => {
  const first = createChartProtectionDraftId('broker:login:XAUUSD');
  const second = createChartProtectionDraftId('broker:login:XAUUSD');

  assert.notEqual(first, second);
  assert.match(first, /^broker:login:XAUUSD:/);
});

// Only one send can hold a draft at a time. After it is released, it can be taken again.
test('only one Market Execution submission can own a protection draft', () => {
  const draftId = createChartProtectionDraftId('broker:login:XAUUSD');

  assert.equal(tryBeginChartProtectionDraftSubmission(draftId), true);
  assert.equal(tryBeginChartProtectionDraftSubmission(draftId), false);
  releaseChartProtectionDraftSubmission(draftId);
  assert.equal(tryBeginChartProtectionDraftSubmission(draftId), true);
  releaseChartProtectionDraftSubmission(draftId);
});

// A listener gets the "draft sent" event with the trimmed draft id. After unsubscribing it gets
// nothing more.
test('chart protection submission events identify the exact draft and unsubscribe', () => {
  const draftIds: string[] = [];
  const unsubscribe = subscribeChartProtectionDraftSubmission((draftId) => {
    draftIds.push(draftId);
  });

  publishChartProtectionDraftSubmission(' draft-1 ');
  unsubscribe();
  publishChartProtectionDraftSubmission('draft-2');

  assert.deepEqual(draftIds, ['draft-1']);
});

// On a netting account (one position per symbol, new orders change it), the position already
// existed before the order. Seeing it unchanged does not prove the order worked.
test('pre-existing ticket presence does not confirm an unconfirmed netting submission', () => {
  const position = {
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 1,
    openPrice: 4053.25,
    sl: 4050,
    tp: 4060,
    openTime: '2026-07-24T00:00:00.000Z',
  } as const;

  // Take a "signature" (a short summary) of the position before sending.
  const baselineSignature = buildChartProtectionPositionSignature(position);

  // Unchanged position: not reconciled. Volume grew from 1 to 2: reconciled.
  assert.equal(
    hasChartProtectionDraftReconciled({
      baselineSignature,
      currentPosition: position,
      terminalTicketObserved: false,
    }),
    false,
  );

  assert.equal(
    hasChartProtectionDraftReconciled({
      baselineSignature,
      currentPosition: { ...position, volume: 2 },
      terminalTicketObserved: false,
    }),
    true,
  );
});

// Without a baseline, a position for the ticket appearing counts as reconciled. The ticket showing
// up in closed history also counts.
test('new-ticket presence or exact terminal history reconciles the draft', () => {
  const position = {
    symbol: 'XAUUSD',
    side: 'buy',
    volume: 1,
    openPrice: 4053.25,
  } as const;

  assert.equal(
    hasChartProtectionDraftReconciled({
      currentPosition: position,
      terminalTicketObserved: false,
    }),
    true,
  );

  assert.equal(
    hasChartProtectionDraftReconciled({
      currentPosition: null,
      terminalTicketObserved: true,
    }),
    true,
  );
});

// A listener gets the "draft executed" event with trimmed draft id and ticket. After unsubscribing
// it gets nothing more.
test('chart protection execution events are exact-draft and unsubscribe cleanly', () => {
  const events: ChartProtectionDraftExecutionEvent[] = [];
  const unsubscribe = subscribeChartProtectionDraftExecution((event) => {
    events.push(event);
  });

  publishChartProtectionDraftExecution({
    draftId: ' draft-1 ',
    executionConfirmed: false,
    ticket: ' 123 ',
  });

  unsubscribe();
  publishChartProtectionDraftExecution({
    draftId: 'draft-2',
    executionConfirmed: true,
  });

  assert.deepEqual(events, [{
    draftId: 'draft-1',
    executionConfirmed: false,
    ticket: '123',
  }]);
});
