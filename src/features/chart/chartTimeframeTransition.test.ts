// =============================================================================
// FILE: chartTimeframeTransition.test.ts
//
// Tests for chartTimeframeTransition.ts, which handles switching the chart to another timeframe
// (for example from M1 to M5). The old chart stays on screen until the new one has really been
// painted in the WebView; only then the switch is "committed" (saved as the new state). Steps:
// wait one frame (so the picker can close smoothly), try candles already in memory ("warm"); if
// there are none, load history ("cold"), hand it to the WebView, and wait for the WebView to
// confirm the paint. A time limit makes sure the normal error/retry path is reached. How it
// checks: it runs the real transition controller with a fake frame scheduler and a fake request
// whose steps the test finishes by hand, and records each commit (true = painted, false = failed).
// =============================================================================

// Test tools and the controller factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChartTimeframeTransition } from './chartTimeframeTransition';

// Helper: build a controller and a fake switch request. Frames are queued until the test runs
// them; history loading and paint confirmation wait until the test calls resolve and paint.
function harness(timeoutMs = 10_000) {
  const frames: Array<() => void> = [];

  // The fake frame scheduler: queue the work and return a function that removes it again.
  const controller = createChartTimeframeTransition<string>(work => {
    frames.push(work);
    return () => { const i = frames.indexOf(work); if (i >= 0) frames.splice(i, 1); };
  }, timeoutMs);

  const commits: boolean[] = [];
  let resolveHistory!: (data: string) => void;
  let settlePaint!: (painted: boolean) => void;
  let prepared = 0;
  let current = true;

  // The fake request: no warm candles by default, loading history counts calls and waits, handing
  // history to the WebView stores the paint callback, and commits are recorded.
  const request = {
    isCurrent: () => current,
    activateCached: () => false,
    prepare: () => { prepared++; return new Promise<string>(resolve => { resolveHistory = resolve; }); },
    activatePrepared: (data: string, settle: (painted: boolean) => void) => {
      assert.equal(data, 'M5 history'); settlePaint = settle; return true;
    },
    commit: (activated: boolean) => { commits.push(activated); },
  };

  // Easy handles for the tests: how many loads started, finish the load, confirm the paint, and
  // make the request out of date (as if the user left or changed account).
  return { controller, request, commits, frames, get prepared() { return prepared; },
    resolve: (data: string) => resolveHistory(data), paint: (hit: boolean) => settlePaint(hit),
    invalidate: () => { current = false; } };
}

// Helper: let pending promise steps run.
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); };

// Nothing loads before the first frame. After it, history loads; nothing is committed until the
// WebView confirms the paint, and a second confirmation does nothing.
test('timeframe dismissal gets a frame and cold history cannot commit before exact paint', async () => {
  const h = harness();
  h.controller.request(h.request);
  assert.equal(h.prepared, 0);
  h.frames.shift()!();
  await flush();
  assert.equal(h.prepared, 1);
  assert.deepEqual(h.commits, []);
  h.resolve('M5 history');
  await flush();
  assert.deepEqual(h.commits, []);
  h.paint(true);
  assert.deepEqual(h.commits, [true]);
  h.paint(true);
  assert.deepEqual(h.commits, [true]);
  h.controller.cancel();
});

// With candles already in memory, the chart paints from them and commits without loading.
test('warm timeframe paints without fetching or forcing a history refresh', () => {
  const h = harness();
  h.controller.request({ ...h.request, activateCached: settle => { settle(true); return true; } });
  h.frames.shift()!();
  assert.equal(h.prepared, 0);
  assert.deepEqual(h.commits, [true]);
  h.controller.cancel();
});

// The user picks a timeframe and then quickly another one (warm). The late history of the first
// choice must be ignored; only the second choice commits.
test('rapid reselection discards the previous timeframe history result', async () => {
  const h = harness();
  h.controller.request(h.request);
  h.frames.shift()!();
  await flush();
  h.controller.request({ ...h.request, activateCached: settle => { settle(true); return true; } });
  h.frames.shift()!();
  h.resolve('M5 history');
  await flush();
  assert.deepEqual(h.commits, [true]);
  h.controller.cancel();
});

// If the request is no longer current (screen left, account changed, WebView gone) when the
// history arrives, nothing is committed.
test('blur, account change, or WebView loss rejects a prepared timeframe', async () => {
  const h = harness();
  h.controller.request(h.request);
  h.frames.shift()!();
  await flush();
  h.invalidate();
  h.resolve('M5 history');
  await flush();
  assert.deepEqual(h.commits, []);
  h.controller.cancel();
});

// With a very short time limit, a paint that never comes leads to a "failed" commit, and a late
// confirmation afterwards is ignored.
test('paint timeout commits normal error/retry path and ignores late activation', async () => {
  const h = harness(5);
  h.controller.request(h.request);
  h.frames.shift()!();
  await flush();
  h.resolve('M5 history');
  await flush();
  await new Promise(resolve => setTimeout(resolve, 15));
  assert.deepEqual(h.commits, [false]);
  h.paint(true);
  assert.deepEqual(h.commits, [false]);
  h.controller.cancel();
});

// The memory check reports it could not paint. The controller then loads history instead of
// committing a failure, and commits once that paint is confirmed.
test('warm cache miss falls back to prepared history rather than a loading commit', async () => {
  const h = harness();
  h.controller.request({ ...h.request, activateCached: settle => { settle(false); return true; } });
  h.frames.shift()!();
  await flush();
  assert.equal(h.prepared, 1);
  assert.deepEqual(h.commits, []);
  h.resolve('M5 history');
  await flush();
  h.paint(true);
  assert.deepEqual(h.commits, [true]);
  h.controller.cancel();
});

// A failed history load ("offline") or a crash while handing data to the WebView both end in one
// "failed" commit, with no unhandled error.
test('preparation and bridge exceptions reach normal recovery without an unhandled rejection', async () => {
  for (const failure of ['fetch', 'paint']) {
    const h = harness();
    h.controller.request({
      ...h.request,
      prepare: () => failure === 'fetch' ? Promise.reject(new Error('offline')) : Promise.resolve('M5 history'),
      activatePrepared: () => { throw new Error('renderer gone'); },
    });

    h.frames.shift()!();
    await flush();
    await flush();
    assert.deepEqual(h.commits, [false]);
    h.controller.cancel();
  }
});
