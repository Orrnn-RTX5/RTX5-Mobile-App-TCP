// ============================================================================
// FILE: tests/chart-webview/chart-context-commit-scheduler.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the chart context commit scheduler used when switching
//   symbols or timeframes. Verifies that lightweight data preparation runs
//   synchronously while heavy state commits wait for the next frame, rapid
//   taps keep only the latest request, and cancellation is idempotent.
// ============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createChartContextCommitScheduler,
} from '../../src/features/chart/chartContextCommitScheduler';

type ScheduledJob = {
  work: () => void;
  cancelCount: number;
};

// Creates a controllable fake frame scheduler that records queued jobs and cancellation counts
const createFakeSchedule = () => {
  const jobs: ScheduledJob[] = [];
  const schedule = (work: () => void) => {
    const job: ScheduledJob = { work, cancelCount: 0 };
    jobs.push(job);
    let cancelled = false;

    return () => {
      if (cancelled) return;
      cancelled = true;
      job.cancelCount += 1;
    };
  };

  return { jobs, schedule };
};

// Checks that prepare() runs immediately to warm history while commit() executes when the scheduled job fires
test('chart context scheduler starts preparation before deferring the heavy commit', () => {
  const { jobs, schedule } = createFakeSchedule();
  const scheduler = createChartContextCommitScheduler(schedule);
  const events: string[] = [];

  scheduler.request({
    prepare: () => events.push('prepare:EURJPY:M1'),
    commit: () => events.push('commit:EURJPY:M1'),
  });

  assert.deepEqual(events, ['prepare:EURJPY:M1']);
  assert.equal(jobs.length, 1);

  jobs[0].work();
  assert.deepEqual(events, ['prepare:EURJPY:M1', 'commit:EURJPY:M1']);
});

// Checks that submitting a second symbol request cancels the first and commits only the newest selection once
test('chart context scheduler keeps only the latest rapid symbol request', () => {
  const { jobs, schedule } = createFakeSchedule();
  const scheduler = createChartContextCommitScheduler(schedule);
  const prepared: string[] = [];
  const committed: string[] = [];

  scheduler.request({
    prepare: () => prepared.push('A'),
    commit: () => committed.push('A'),
  });

  scheduler.request({
    prepare: () => prepared.push('B'),
    commit: () => committed.push('B'),
  });

  assert.deepEqual(prepared, ['A', 'B']);
  assert.equal(jobs[0].cancelCount, 1);

  jobs[0].work();
  assert.deepEqual(committed, []);
  jobs[1].work();
  jobs[0].work();
  jobs[1].work();
  assert.deepEqual(committed, ['B']);
});

// Checks that calling cancelPending() repeatedly cancels once and blocks any late execution of the job
test('chart context scheduler cleanup is idempotent and rejects a cancelled callback', () => {
  const { jobs, schedule } = createFakeSchedule();
  const scheduler = createChartContextCommitScheduler(schedule);
  const committed: string[] = [];

  scheduler.request({
    prepare: () => undefined,
    commit: () => committed.push('A'),
  });

  scheduler.cancelPending();
  scheduler.cancelPending();

  assert.equal(jobs[0].cancelCount, 1);
  jobs[0].work();
  assert.deepEqual(committed, []);
});

// Checks that once a scheduled commit has already run, a subsequent cancelPending() does not cancel the finished handle
test('chart context scheduler clears a completed handle before later cleanup', () => {
  const { jobs, schedule } = createFakeSchedule();
  const scheduler = createChartContextCommitScheduler(schedule);
  let commitCount = 0;

  scheduler.request({
    prepare: () => undefined,
    commit: () => {
      commitCount += 1;
    },
  });

  jobs[0].work();
  scheduler.cancelPending();

  assert.equal(commitCount, 1);
  assert.equal(jobs[0].cancelCount, 0);
});
