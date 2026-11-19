// =============================================================================
// FILE: src/dev/uiPerformanceDiagnostics.helpers.ts
//
// WHAT THIS FILE DOES
//   Small "pure" helper functions for the developer speed checker
//   (uiPerformanceDiagnostics.ts). "Pure" means they only use their inputs:
//   they do not change anything outside, and they do not touch the screen,
//   timers or storage. That makes them easy to test
//   (see uiPerformanceDiagnostics.helpers.test.ts).
//
// WHAT IS A "SAMPLE"
//   One measurement. There are four kinds:
//   - interaction: the user did something, for example tapped a button.
//   - navigation:  the app moved from one screen (route) to another.
//   - stall:       the JavaScript thread was blocked (busy) for too long, so
//                  the app could not react. Found by a timer that fired late.
//   - feed:        a long pause between two live data messages from the server.
//
// THE THREE TIMES MEASURED FOR A TAP OR A SCREEN CHANGE (in milliseconds, ms)
//   handlerMs    how long our own code (the "handler") took to run.
//   nextFrameMs  time until the next screen frame. At 60 frames per second
//                there is one frame about every 16.7 ms.
//   settledMs    time until the app was idle again (all the work was done).
//
// SEVERITY (THE GRADE)
//   Every sample gets a grade: 'ok', 'warning' or 'slow'.
//   resolveUiPerformanceSeverity() in SECTION 3 holds the exact limits.
//
// SECTIONS
//   1 Types   2 Time limits   3 Grading   4 Trimming the list
//   5 Building samples   6 Text for the on-screen panel
// =============================================================================

// -----------------------------------------------------------------------------
// SECTION 1 - Types (the shape of the data)
// -----------------------------------------------------------------------------

// The three grades a sample can get.
export type UiPerformanceSeverity = 'ok' | 'warning' | 'slow';

// The four kinds of samples (see the top of this file).
export type UiPerformanceSampleKind = 'interaction' | 'navigation' | 'stall' | 'feed';

// One recorded measurement. All times are in milliseconds.
// A "?" after a field name means the field is optional (it may be missing).
export type UiPerformanceSample = {
  id: string; // unique id, so the on-screen list can tell samples apart
  kind: UiPerformanceSampleKind; // which of the four kinds this is
  label: string; // short name, for example 'js.thread.blocked' or 'quotes.ws.gap'
  startedAtMs: number; // when it started (a timer reading, not a clock time)
  handlerMs: number; // how long our own code ran
  nextFrameMs: number; // time until the next screen frame
  settledMs: number; // time until the app was idle again
  blockedMs?: number; // only for 'stall': how long the thread was blocked
  gapMs?: number; // only for 'feed': how long no live data arrived
  context?: string; // optional extra info, for example the screen path
  recordedAtIso: string; // real date and time it was saved, like '2026-04-21T11:00:00.000Z'
  severity: UiPerformanceSeverity; // the grade: 'ok', 'warning' or 'slow'
};

// One row in the detailed view of a sample: a label and its value, as text.
// Example: { label: 'Blocked', value: '420ms' }
export type UiPerformanceTraceMetric = {
  label: string;
  value: string;
};

// The input that resolveUiPerformanceSeverity() needs.
// Pick<Type, 'a' | 'b'> means "only these fields of Type".
type UiPerformanceSeverityInput = Pick<
  UiPerformanceSample,
  'kind' | 'handlerMs' | 'nextFrameMs' | 'settledMs' | 'blockedMs' | 'gapMs'
>;

// -----------------------------------------------------------------------------
// SECTION 2 - Time limits for taps and screen changes (in milliseconds)
// -----------------------------------------------------------------------------

// The next frame must come within 20 ms (about one frame, plus a little
// room). More than 20 ms counts as 'slow'.
const UI_INTERACTION_FIRST_FRAME_BUDGET_MS = 20;

// Our own code running 12 ms or more counts as a 'warning'.
const UI_INTERACTION_HANDLER_WARNING_MS = 12;

// Our own code running 20 ms or more counts as 'slow'.
const UI_INTERACTION_HANDLER_SLOW_MS = 20;

// The app still busy 80 ms or more after the start counts as a 'warning'.
const UI_INTERACTION_SETTLED_WARNING_MS = 80;

// The app still busy 140 ms or more after the start counts as 'slow'.
const UI_INTERACTION_SETTLED_SLOW_MS = 140;

// -----------------------------------------------------------------------------
// SECTION 3 - Give a sample its grade
// -----------------------------------------------------------------------------

/**
 * Decides if a sample is 'ok', 'warning' or 'slow'.
 *
 * The limits:
 *   stall (blocked thread):     180 ms or more = warning, 700 ms or more = slow
 *   feed (pause in live data): 1200 ms or more = warning, 3000 ms or more = slow
 *   interaction or navigation:
 *     slow    if next frame is MORE than 20 ms, or settled 140 ms or more,
 *             or handler 20 ms or more
 *     warning if settled 80 ms or more, or handler 12 ms or more
 *     ok      in all other cases
 */
export function resolveUiPerformanceSeverity(input: UiPerformanceSeverityInput): UiPerformanceSeverity {
  // Case 1: a blocked JavaScript thread.
  if (input.kind === 'stall') {
    // Use blockedMs. If it is missing, use settledMs instead.
    // ("a ?? b" means "use a, but if a is missing, use b".)
    const blockedMs = input.blockedMs ?? input.settledMs;
    if (blockedMs >= 700) return 'slow';
    if (blockedMs >= 180) return 'warning';

    return 'ok';
  }

  // Case 2: a pause in live data.
  // (3_000 is just 3000. The "_" only makes big numbers easier to read.)
  if (input.kind === 'feed') {
    // Use gapMs. If it is missing, use settledMs instead.
    const gapMs = input.gapMs ?? input.settledMs;
    if (gapMs >= 3_000) return 'slow';
    if (gapMs >= 1_200) return 'warning';

    return 'ok';
  }

  // Case 3: a tap or a screen change. Check the 'slow' limits first.
  // "||" means "or": breaking one limit is enough.
  if (
    input.nextFrameMs > UI_INTERACTION_FIRST_FRAME_BUDGET_MS ||
    input.settledMs >= UI_INTERACTION_SETTLED_SLOW_MS ||
    input.handlerMs >= UI_INTERACTION_HANDLER_SLOW_MS
  ) {
    return 'slow';
  }

  // Not slow. Now check the 'warning' limits.
  if (
    input.settledMs >= UI_INTERACTION_SETTLED_WARNING_MS ||
    input.handlerMs >= UI_INTERACTION_HANDLER_WARNING_MS
  ) {
    return 'warning';
  }

  // Every limit was kept.
  return 'ok';
}

// -----------------------------------------------------------------------------
// SECTION 4 - Keep the list short
// -----------------------------------------------------------------------------

/**
 * Keeps only the first `limit` samples of the list.
 * The newest sample is always put at the FRONT of the list, so "the first N"
 * means "the N newest". A limit of 0 or less gives an empty list.
 */
export function trimUiPerformanceSamples(
  samples: UiPerformanceSample[],
  limit: number,
): UiPerformanceSample[] {
  // Nothing allowed: give back an empty list.
  if (limit <= 0) {
    return [];
  }

  // slice(0, limit) copies the items from position 0 up to (but not
  // including) position `limit`. The original list is not changed.
  return samples.slice(0, limit);
}

// -----------------------------------------------------------------------------
// SECTION 5 - Build ready-made samples
// -----------------------------------------------------------------------------

// What buildUiThreadStallSample() needs.
type BuildUiThreadSampleInput = {
  blockedMs: number; // how long the thread was blocked
  context?: string; // optional extra info
  id: string; // unique id
  recordedAtIso: string; // real date and time
  startedAtMs: number; // timer reading when the block started
};

/**
 * Builds a 'stall' sample (the JavaScript thread was blocked).
 * The blocked time is also copied into handlerMs, nextFrameMs and settledMs,
 * because during a block nothing else could run.
 */
export function buildUiThreadStallSample(input: BuildUiThreadSampleInput): UiPerformanceSample {
  const sample: UiPerformanceSample = {
    id: input.id,
    kind: 'stall',
    label: 'js.thread.blocked', // the same name for every stall sample
    startedAtMs: input.startedAtMs,
    handlerMs: input.blockedMs,
    nextFrameMs: input.blockedMs,
    settledMs: input.blockedMs,
    blockedMs: input.blockedMs,
    context: input.context,
    recordedAtIso: input.recordedAtIso,
    severity: 'ok', // temporary value, replaced just below
  };

  // Work out the real grade from the times above, and store it.
  sample.severity = resolveUiPerformanceSeverity(sample);
  return sample;
}

// What buildUiFeedGapSample() needs.
type BuildUiFeedGapSampleInput = {
  context?: string; // optional extra info
  gapMs: number; // how long no live data arrived
  id: string; // unique id
  label: string; // which feed, for example 'quotes.ws.gap'
  recordedAtIso: string; // real date and time
  startedAtMs: number; // timer reading when the pause started
};

/**
 * Builds a 'feed' sample (a long pause between two live data messages).
 * handlerMs is 0 because none of our own code ran during the pause; the
 * gap time is copied into nextFrameMs and settledMs.
 */
export function buildUiFeedGapSample(input: BuildUiFeedGapSampleInput): UiPerformanceSample {
  const sample: UiPerformanceSample = {
    id: input.id,
    kind: 'feed',
    label: input.label,
    startedAtMs: input.startedAtMs,
    handlerMs: 0,
    nextFrameMs: input.gapMs,
    settledMs: input.gapMs,
    gapMs: input.gapMs,
    context: input.context,
    recordedAtIso: input.recordedAtIso,
    severity: 'ok', // temporary value, replaced just below
  };

  // Work out the real grade from the gap time, and store it.
  sample.severity = resolveUiPerformanceSeverity(sample);
  return sample;
}

// -----------------------------------------------------------------------------
// SECTION 6 - Turn samples into text for the on-screen panel
// -----------------------------------------------------------------------------

// Turns a number of milliseconds into text like '420ms'.
// Math.round removes the decimals (419.6 -> 420). A missing value counts as 0.
const formatMetricValue = (value: number | undefined) => `${Math.round(value ?? 0)}ms`;

// A short tag for the kind of sample, shown in the list.
export function formatUiPerformanceSampleKind(sample: UiPerformanceSample): string {
  if (sample.kind === 'navigation') return 'NAV'; // screen change
  if (sample.kind === 'stall') return 'STALL'; // blocked thread
  if (sample.kind === 'feed') return 'FEED'; // pause in live data

  return 'ACT'; // 'interaction': a user action
}

// A one-line summary of the times, shown in the list:
//   stall  -> 'Blocked 420ms'
//   feed   -> 'Gap 1500ms'
//   others -> 'H 4ms  F 21ms  I 40ms'
//             (H = handler, F = next frame, I = idle again / settled)
export function formatUiPerformanceSampleMetrics(sample: UiPerformanceSample): string {
  if (sample.kind === 'stall') {
    return `Blocked ${formatMetricValue(sample.blockedMs ?? sample.settledMs)}`;
  }

  if (sample.kind === 'feed') {
    return `Gap ${formatMetricValue(sample.gapMs ?? sample.settledMs)}`;
  }

  return `H ${formatMetricValue(sample.handlerMs)}  F ${formatMetricValue(sample.nextFrameMs)}  I ${formatMetricValue(sample.settledMs)}`;
}

// All the details of one sample, as a list of label/value rows, for the
// detail view. The rows are: the main time (Blocked, Gap or Handler),
// Next frame, Settled, Severity (in capital letters), Recorded (date and
// time) and, only when there is one, Context.
export function buildUiPerformanceTraceMetrics(sample: UiPerformanceSample): UiPerformanceTraceMetric[] {
  // Rows for a blocked-thread sample.
  if (sample.kind === 'stall') {
    return [
      { label: 'Blocked', value: formatMetricValue(sample.blockedMs ?? sample.settledMs) },
      { label: 'Next frame', value: formatMetricValue(sample.nextFrameMs) },
      { label: 'Settled', value: formatMetricValue(sample.settledMs) },
      { label: 'Severity', value: sample.severity.toUpperCase() },
      { label: 'Recorded', value: sample.recordedAtIso },

      // Add the Context row only if there is a context text.
      // "condition ? [row] : []" gives a list with one row, or an empty list,
      // and the "..." in front pours that list into this list.
      ...(sample.context ? [{ label: 'Context', value: sample.context }] : []),
    ];
  }

  // Rows for a live-data-pause sample.
  if (sample.kind === 'feed') {
    return [
      { label: 'Gap', value: formatMetricValue(sample.gapMs ?? sample.settledMs) },
      { label: 'Next frame', value: formatMetricValue(sample.nextFrameMs) },
      { label: 'Settled', value: formatMetricValue(sample.settledMs) },
      { label: 'Severity', value: sample.severity.toUpperCase() },
      { label: 'Recorded', value: sample.recordedAtIso },
      ...(sample.context ? [{ label: 'Context', value: sample.context }] : []),
    ];
  }

  // Rows for a tap (interaction) or screen-change (navigation) sample.
  return [
    { label: 'Handler', value: formatMetricValue(sample.handlerMs) },
    { label: 'Next frame', value: formatMetricValue(sample.nextFrameMs) },
    { label: 'Settled', value: formatMetricValue(sample.settledMs) },
    { label: 'Severity', value: sample.severity.toUpperCase() },
    { label: 'Recorded', value: sample.recordedAtIso },
    ...(sample.context ? [{ label: 'Context', value: sample.context }] : []),
  ];
}
