// =============================================================================
// FILE: src/dev/uiPerformanceDiagnostics.helpers.test.ts
//
// WHAT THIS FILE DOES
//   Automatic tests for uiPerformanceDiagnostics.helpers.ts: the grading
//   limits, the sample builders, the list trimming and the text formatting.
//
// THE GRADING LIMITS BEING TESTED (all in milliseconds)
//   tap or screen change: slow if next frame is more than 20, or settled is
//                         140 or more, or handler is 20 or more;
//                         warning if settled is 80 or more, or handler is 12
//                         or more; otherwise ok
//   stall (blocked thread): warning from 180, slow from 700
//   feed (pause in live data): warning from 1200, slow from 3000
//
// HOW TO RUN IT
//   node ./scripts/run-tsx-cli.js --test src/dev/uiPerformanceDiagnostics.helpers.test.ts
// =============================================================================

// Check functions. "strict" means values are compared with ===.
import assert from 'node:assert/strict';

// Node's built-in test runner. Each test(...) call is one test case.
import test from 'node:test';

// Everything under test. ("type" marks a name that is only a TypeScript type.)
import {
  buildUiPerformanceTraceMetrics,
  buildUiFeedGapSample,
  buildUiThreadStallSample,
  formatUiPerformanceSampleKind,
  formatUiPerformanceSampleMetrics,
  resolveUiPerformanceSeverity,
  trimUiPerformanceSamples,
  type UiPerformanceSample,
} from './uiPerformanceDiagnostics.helpers.ts';

// TEST 1: a tap whose next frame took 140 ms is 'slow'
// (140 is far over the 20 ms frame limit).
test('resolveUiPerformanceSeverity marks slow interactions from long next-frame latency', () => {
  assert.equal(
    resolveUiPerformanceSeverity({
      kind: 'interaction',
      handlerMs: 4,
      nextFrameMs: 140,
      settledMs: 180,
    }),
    'slow',
  );
});

// TEST 2: a next frame of 21 ms is just over the 20 ms limit, so it is 'slow',
// even though the other two times are small.
test('resolveUiPerformanceSeverity treats over-20ms first-frame latency as slow', () => {
  assert.equal(
    resolveUiPerformanceSeverity({
      kind: 'navigation',
      handlerMs: 4,
      nextFrameMs: 21,
      settledMs: 40,
    }),
    'slow',
  );
});

// TEST 3: exactly 20 ms is still allowed (the rule is "more than 20"), and the
// other times are small, so the grade is 'ok'.
test('resolveUiPerformanceSeverity allows a clean 20ms first frame when handler work is tiny', () => {
  assert.equal(
    resolveUiPerformanceSeverity({
      kind: 'interaction',
      handlerMs: 4,
      nextFrameMs: 20,
      settledMs: 40,
    }),
    'ok',
  );
});

// TEST 4: a thread blocked for 860 ms is 'slow' (700 or more).
test('buildUiThreadStallSample marks long JS thread blocks as slow', () => {
  // Build a stall sample with made-up values.
  const sample = buildUiThreadStallSample({
    id: 'stall-1',
    startedAtMs: 500,
    blockedMs: 860,
    recordedAtIso: '2026-04-21T11:00:00.000Z',
    context: 'watchdog drift',
  });

  // It has the right kind, keeps the blocked time, and is graded 'slow'.
  assert.equal(sample.kind, 'stall');
  assert.equal(sample.blockedMs, 860);
  assert.equal(sample.severity, 'slow');
});

// TEST 5: a 1.5 second pause in WebSocket data is a 'warning'
// (1200 or more, but less than 3000).
test('buildUiFeedGapSample marks websocket gaps over 1.2s as warnings', () => {
  // Build a feed-gap sample with made-up values. (1_500 is just 1500.)
  const sample = buildUiFeedGapSample({
    id: 'feed-1',
    label: 'quotes.ws.gap',
    startedAtMs: 100,
    gapMs: 1_500,
    recordedAtIso: '2026-04-21T11:00:00.000Z',
    context: 'BTCUSD',
  });

  // It has the right kind, keeps the gap time, and is graded 'warning'.
  assert.equal(sample.kind, 'feed');
  assert.equal(sample.gapMs, 1_500);
  assert.equal(sample.severity, 'warning');
});

// TEST 6: trimming to 2 keeps the FIRST two samples. The newest sample is
// always at the front of the list, so these are the two most recent.
test('trimUiPerformanceSamples keeps only the requested most-recent sample count', () => {
  // Three tiny fake samples. "as UiPerformanceSample[]" tells TypeScript to
  // treat them as full samples; only the id matters for this test.
  const samples = [
    { id: '1' },
    { id: '2' },
    { id: '3' },
  ] as UiPerformanceSample[];

  // Trim to 2, take only the ids, and compare with ['1', '2'].
  assert.deepEqual(
    trimUiPerformanceSamples(samples, 2).map((sample) => sample.id),
    ['1', '2'],
  );
});

// TEST 7: the text shown on the panel for a 420 ms stall.
test('formatUiPerformanceSampleMetrics and trace details expose the full stall timing trace', () => {
  // A stall of 420 ms: between 180 and 700, so it is graded 'warning'.
  const sample = buildUiThreadStallSample({
    id: 'stall-2',
    startedAtMs: 900,
    blockedMs: 420,
    recordedAtIso: '2026-04-21T12:00:00.000Z',
    context: 'watchdog drift over 500ms cadence',
  });

  // The short tag in the list.
  assert.equal(formatUiPerformanceSampleKind(sample), 'STALL');

  // The one-line summary in the list.
  assert.equal(formatUiPerformanceSampleMetrics(sample), 'Blocked 420ms');

  // Every row of the detail view, in this exact order.
  assert.deepEqual(buildUiPerformanceTraceMetrics(sample), [
    { label: 'Blocked', value: '420ms' },
    { label: 'Next frame', value: '420ms' },
    { label: 'Settled', value: '420ms' },
    { label: 'Severity', value: 'WARNING' },
    { label: 'Recorded', value: '2026-04-21T12:00:00.000Z' },
    { label: 'Context', value: 'watchdog drift over 500ms cadence' },
  ]);
});
