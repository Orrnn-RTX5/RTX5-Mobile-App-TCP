// =============================================================================
// FILE: chartContextCommitScheduler.ts
//
// What this file does:
// Helps the chart switch to a new symbol or timeframe without freezing. A switch has two steps:
// 1. prepare: start loading data for the new choice at once (for example ask the server for
//    candles and symbol details).
// 2. commit: one drawn frame later, apply the new choice to the big chart screen, which is slow.
// If the user picks again before the commit, the older request is dropped, so only the last choice
// is applied.
//
// Main piece: createChartContextCommitScheduler. It returns "request" (start a switch) and
// "cancelPending" (drop a switch that has not been applied yet, for example when the user leaves
// the chart). Used by the chart screen on the phone.
// =============================================================================

// Runs work after the next drawn frame.
import { scheduleAfterFirstFrame } from '../../utils/startupScheduler';

// A function that runs work later and returns a cancel function. Tests can pass their own.
type ScheduleCommit = (work: () => void) => () => void;

// One switch: the quick "prepare" step and the later "commit" step.
type ChartContextCommitRequest = {
  prepare: () => void;
  commit: () => void;
};

/**
 * What the scheduler offers: start a switch, or cancel the waiting one.
 */
export type ChartContextCommitScheduler = {
  request: (request: ChartContextCommitRequest) => void;
  cancelPending: () => void;
};

/**
 * Builds a scheduler. By default it waits one drawn frame before the commit step.
 */
export function createChartContextCommitScheduler(
  schedule: ScheduleCommit = scheduleAfterFirstFrame,
): ChartContextCommitScheduler {
  // A counter that grows with each request or cancel, so an old request knows it is out of date.
  // Also the cancel function of the waiting commit.
  let revision = 0;
  let pendingCancel: (() => void) | null = null;

  // Drops the waiting commit: make every older request out of date and cancel its timer.
  const cancelPending = () => {
    revision += 1;
    const cancel = pendingCancel;
    pendingCancel = null;
    cancel?.();
  };

  // Starts a new switch and drops any older one that was still waiting.
  const request = ({ prepare, commit }: ChartContextCommitRequest) => {
    // Give this request its own number.
    revision += 1;
    const requestRevision = revision;

    // Cancel the older waiting commit, if any.
    const cancelPrevious = pendingCancel;
    pendingCancel = null;
    cancelPrevious?.();

    // Starting the request before scheduling is the important boundary: React
    // Native can dispatch it while the symbol-changing Chart render is deferred.
    prepare();

    // The prepare step itself started a newer request or a cancel: stop here.
    if (requestRevision !== revision) {
      return;
    }

    // Plan the commit step for after the next frame. It runs at most once.
    let callbackRan = false;
    const cancel = schedule(() => {
      if (callbackRan) {
        return;
      }

      callbackRan = true;

      // A newer request or a cancel came meanwhile: skip this commit.
      if (requestRevision !== revision) {
        return;
      }

      // Nothing is waiting any more; apply the new symbol or timeframe.
      pendingCancel = null;
      commit();
    });

    // A scheduler that ran the work at once: nothing is waiting.
    // The production scheduler is asynchronous, but keep this safe for injected
    // schedulers and for a re-entrant cancellation during scheduling.
    if (callbackRan) {
      return;
    }

    // The request became out of date while it was being planned: cancel the plan.
    if (requestRevision !== revision) {
      cancel();
      return;
    }

    // Remember how to cancel this waiting commit.
    pendingCancel = cancel;
  };

  // The two functions the chart screen uses.
  return {
    request,
    cancelPending,
  };
}
