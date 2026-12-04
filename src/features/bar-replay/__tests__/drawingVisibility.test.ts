import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isLiveDrawingVisibleAtCursor,
  ReplayDrawingIsolationManager,
  type ReplayDrawingRecordLike,
} from '../drawingVisibility';
import { ReplayIndicatorSyncScheduler } from '../indicatorSyncScheduler';

test('drawingVisibility hides future drawings, allows Long/Short Position boxes anchored <= cursor, and isolates ephemeral replay drawings', () => {
  const pastTrendline: ReplayDrawingRecordLike = {
    id: 'live-trend-past',
    type: 'trend_line',
    points: [
      { time: 1_000, price: 1.1 },
      { time: 1_500, price: 1.2 },
    ],
  };
  const futureTrendline: ReplayDrawingRecordLike = {
    id: 'live-trend-future',
    type: 'trend_line',
    points: [
      { time: 1_200, price: 1.1 },
      { time: 2_500, price: 1.3 },
    ],
  };
  const positionBox: ReplayDrawingRecordLike = {
    id: 'live-long-pos',
    type: 'long_position',
    points: [
      { time: 1_400, price: 1.15 }, // entry anchor <= cursor 2_000
      { time: 3_000, price: 1.25 }, // projected right edge > cursor 2_000 (allowed!)
    ],
  };
  const horizontalLine: ReplayDrawingRecordLike = {
    id: 'live-hline',
    type: 'horizontal_line',
    price: 1.12,
  };

  assert.equal(isLiveDrawingVisibleAtCursor(pastTrendline, 2_000), true);
  assert.equal(isLiveDrawingVisibleAtCursor(futureTrendline, 2_000), false);
  assert.equal(isLiveDrawingVisibleAtCursor(positionBox, 2_000), true);
  assert.equal(isLiveDrawingVisibleAtCursor(positionBox, 1_300), false);
  assert.equal(isLiveDrawingVisibleAtCursor(horizontalLine, 2_000), true);

  const mgr = new ReplayDrawingIsolationManager([
    pastTrendline,
    futureTrendline,
    positionBox,
    horizontalLine,
  ]);

  const at2000 = mgr.getVisibleDrawingsAtCursor(2_000).map((d) => d.id);
  assert.deepEqual(at2000, ['live-trend-past', 'live-long-pos', 'live-hline']);

  // Create an ephemeral drawing at cursor 2_000
  const ephemeralDrawing: ReplayDrawingRecordLike = {
    id: 'replay-fib-1',
    type: 'fib_retracement',
    points: [
      { time: 1_800, price: 1.11 },
      { time: 2_000, price: 1.19 },
    ],
  };
  mgr.syncFromReplayChartDrawings(
    [pastTrendline, positionBox, horizontalLine, ephemeralDrawing],
    2_000,
  );
  assert.equal(mgr.isEphemeralDrawing('replay-fib-1'), true);
  assert.ok(mgr.getVisibleDrawingsAtCursor(2_000).some((d) => d.id === 'replay-fib-1'));

  // Stepping back before creation bar hides the ephemeral drawing
  assert.equal(mgr.getVisibleDrawingsAtCursor(1_900).some((d) => d.id === 'replay-fib-1'), false);

  // Exiting replay deletes ALL ephemeral drawings and restores ALL untouched live drawings
  const restored = mgr.exitAndRestoreLiveDrawings().map((d) => d.id);
  assert.deepEqual(restored, [
    'live-trend-past',
    'live-trend-future',
    'live-long-pos',
    'live-hline',
  ]);
  assert.equal(mgr.getEphemeralDrawings().length, 0);
});

test('ReplayIndicatorSyncScheduler does zero work without indicators, syncs immediately at <5x, and throttles >=5x with sync flush', () => {
  let active = false;
  let syncCalls = 0;
  let lastCount = 0;
  let fakeNow = 1_000;

  const scheduler = new ReplayIndicatorSyncScheduler({
    hasActiveIndicators: () => active,
    onSyncOhlc: (bars) => {
      syncCalls += 1;
      lastCount = bars.length;
    },
    nowMsProvider: () => fakeNow,
    throttleMs: 120,
  });

  // Zero work when no indicators exist
  scheduler.replaceAll(
    [{ time: 60, open: 1, high: 2, low: 1, close: 1.5, volume: 1 }],
    { isPlaying: true, speed: 1 },
  );
  assert.equal(syncCalls, 0);

  // Sync immediately when speed < 5
  active = true;
  scheduler.replaceAll(
    [{ time: 60, open: 1, high: 2, low: 1, close: 1.5, volume: 1 }],
    { isPlaying: true, speed: 2 },
  );
  assert.equal(syncCalls, 1);
  assert.equal(lastCount, 1);

  // Throttled when playing at speed >= 5, then flushed synchronously on pause/step
  fakeNow = 1_020;
  scheduler.applyIncremental(
    { time: 120, open: 1.5, high: 2.2, low: 1.4, close: 2.0, volume: 2 },
    { isPlaying: true, speed: 10 },
  );
  assert.equal(syncCalls, 1); // throttled (only 20ms elapsed < 120ms)

  scheduler.flush();
  assert.equal(syncCalls, 2);
  assert.equal(lastCount, 2);

  scheduler.dispose();
});
