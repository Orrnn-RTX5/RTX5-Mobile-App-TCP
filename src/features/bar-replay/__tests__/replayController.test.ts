import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REPLAY_NOTICE_DATA_POINT_UNAVAILABLE,
  REPLAY_NOTICE_EARLY_DATE_CLAMPED,
  REPLAY_NOTICE_END_OF_REPLAY,
  ReplayController,
  type ReplayControllerNotice,
} from '../replayController';
import type { ReplayCandle, ReplayHistoryFetcher } from '../types';

function makeBars(startSec: number, count: number, stepSec: number): ReplayCandle[] {
  const out: ReplayCandle[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = startSec + i * stepSec;
    out.push({
      time: t,
      open: 1.1 + i * 0.0001,
      high: 1.1005 + i * 0.0001,
      low: 1.0995 + i * 0.0001,
      close: 1.1002 + i * 0.0001,
      volume: 5,
    });
  }
  return out;
}

test('ReplayController supports stepForward, stepBack (zero broker ticks), and same-base 0-network TF switch', async () => {
  const m1Bars = makeBars(1_700_000_000, 300, 60);
  let fetchCount = 0;
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) => {
      fetchCount += 1;
      return m1Bars.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      );
    },
  };

  let stepBaseBarCallbacks = 0;
  const controller = new ReplayController({
    symbol: 'EURUSD',
    timeframe: 'M5',
    fetcher,
    nowSecProvider: () => m1Bars[m1Bars.length - 1].time,
    retryDelaysMs: [0],
    callbacks: {
      onStepBaseBars: (bars) => {
        stepBaseBarCallbacks += bars.length;
      },
    },
  });

  // Start via synchronous seed hydration
  const startTime = m1Bars[120].time;
  const ok = await controller.startAtTime(startTime, 60, m1Bars);
  assert.equal(ok, true);
  assert.equal(controller.getState().status, 'paused');
  assert.equal(controller.getState().cursorSec, startTime);
  assert.equal(controller.getState().canStepBack, true);

  // Step forward 1 M5 interval (5 M1 bars) -> invokes broker base-bar callback
  const stepped = await controller.stepForward();
  assert.equal(stepped, true);
  assert.equal(controller.getState().cursorSec, startTime + 300);
  assert.equal(stepBaseBarCallbacks, 5);

  // Step back -> rewinds cursor with ZERO simulated broker ticks!
  const beforeRewindTicks = stepBaseBarCallbacks;
  const rewound = await controller.stepBack();
  assert.equal(rewound, true);
  assert.equal(controller.getState().cursorSec, startTime);
  assert.equal(stepBaseBarCallbacks, beforeRewindTicks);

  // Same-base timeframe switch (M5 -> H1): ZERO network calls!
  const fetchesBeforeSwitch = fetchCount;
  const switched = await controller.switchTimeframe('H1');
  assert.equal(switched, true);
  assert.equal(fetchCount, fetchesBeforeSwitch);
  assert.equal(controller.getState().timeframe, 'H1');
  assert.equal(controller.getState().cursorSec, startTime);

  controller.dispose();
});

test('ReplayController cross-base TF switch rolls back cleanly with "Data point unavailable" warning', async () => {
  const m1Bars = makeBars(1_700_000_000, 120, 60);
  const notices: ReplayControllerNotice[] = [];

  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) => {
      if (opts.timeframe === 'D1') return []; // No D1 data available -> force rollback
      return m1Bars.filter((b) => opts.to === undefined || b.time <= opts.to);
    },
  };

  const controller = new ReplayController({
    symbol: 'XAUUSD',
    timeframe: 'H1',
    fetcher,
    nowSecProvider: () => m1Bars[m1Bars.length - 1].time,
    retryDelaysMs: [0],
    callbacks: {
      onNotice: (n) => notices.push(n),
    },
  });

  await controller.startAtTime(m1Bars[80].time, 60, m1Bars);
  const switched = await controller.switchTimeframe('W1');
  assert.equal(switched, false);
  assert.equal(controller.getState().timeframe, 'H1');
  assert.equal(controller.getState().status, 'paused');
  assert.ok(
    notices.some(
      (n) =>
        n.kind === 'warning' &&
        n.placement === 'bottom-left' &&
        n.message === REPLAY_NOTICE_DATA_POINT_UNAVAILABLE,
    ),
  );

  controller.dispose();
});

test('ReplayController clamps early date with info notice, supports random bar, and emits End of replay', async () => {
  const m1Bars = makeBars(1_700_000_000, 150, 60);
  const notices: ReplayControllerNotice[] = [];

  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) =>
      m1Bars.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      ),
  };

  const controller = new ReplayController({
    symbol: 'EURUSD',
    timeframe: 'M1',
    fetcher,
    nowSecProvider: () => m1Bars[m1Bars.length - 1].time,
    randomProvider: () => 0.5,
    retryDelaysMs: [0],
    callbacks: {
      onNotice: (n) => notices.push(n),
    },
  });

  // Request date earlier than earliest bar -> clamps and shows info notice
  await controller.startAtTime(1_600_000_000);
  assert.equal(controller.getState().cursorSec, m1Bars[0].time);
  assert.ok(notices.some((n) => n.message === REPLAY_NOTICE_EARLY_DATE_CLAMPED));

  // Random bar respects warmup >= 60 & lookahead >= 30 and avoids repeating previous cursor
  await controller.startAtRandomBar();
  const firstRand = controller.getState().cursorSec!;
  assert.ok(firstRand >= m1Bars[60].time && firstRand <= m1Bars[m1Bars.length - 1 - 30].time);
  await controller.startAtRandomBar();
  const secondRand = controller.getState().cursorSec!;
  assert.notEqual(secondRand, firstRand);

  // Start at second-to-last bar and step forward -> transitions to ended + "End of replay"
  await controller.startAtTime(m1Bars[m1Bars.length - 2].time, 60, m1Bars);
  // Advance until ended
  for (let i = 0; i < 4 && controller.getState().status !== 'ended'; i += 1) {
    await controller.stepForward();
  }
  assert.equal(controller.getState().status, 'ended');
  assert.ok(notices.some((n) => n.message === REPLAY_NOTICE_END_OF_REPLAY));

  controller.dispose();
});

test('ReplayController honors 1x..30x speed scaling, live speed switching, and changedBars output', async () => {
  const m1Bars = makeBars(1_700_000_000, 400, 60);
  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: async (opts) =>
      m1Bars.filter(
        (b) =>
          (opts.from === undefined || b.time >= opts.from) &&
          (opts.to === undefined || b.time <= opts.to),
      ),
  };

  const changedBarTimes = new Set<number>();
  let brokerBaseBarsTotal = 0;
  const controller = new ReplayController({
    symbol: 'EURUSD',
    timeframe: 'M1',
    fetcher,
    nowSecProvider: () => m1Bars[m1Bars.length - 1].time,
    retryDelaysMs: [0],
    callbacks: {
      onStepBaseBars: (bars) => {
        brokerBaseBarsTotal += bars.length;
      },
      onData: (out) => {
        if (out.incremental && out.changedBars) {
          for (const bar of out.changedBars) {
            if (bar.time > m1Bars[80].time) {
              changedBarTimes.add(bar.time);
            }
          }
        }
      },
    },
  });

  await controller.startAtTime(m1Bars[80].time, 60, m1Bars);

  // Start playing at 0.1x (10s/step), then immediately switch live to 30x!
  controller.setSpeed(0.1);
  controller.play();
  controller.setSpeed(30);
  assert.equal(controller.getState().speed, 30);

  // Wait ~260ms at 30x -> should advance ~6-10 bars (NOT stuck waiting 10s for 0.1x!)
  await new Promise((resolve) => setTimeout(resolve, 260));
  controller.pause();

  const advancedBars = Math.round((controller.getState().cursorSec! - m1Bars[80].time) / 60);
  assert.ok(advancedBars >= 4, `expected >= 4 bars in 260ms at 30x, got ${advancedBars}`);
  assert.equal(brokerBaseBarsTotal, advancedBars);
  assert.equal(changedBarTimes.size, advancedBars);

  controller.dispose();
});

test('ReplayController bumps sessionEpoch on cross-base TF switch so stale async fetches are discarded', async () => {
  const m1Bars = makeBars(1_700_000_000, 120, 60);
  const d1Bars = makeBars(1_700_000_000 - 100 * 86_400, 120, 86_400);
  const slowD1Deferred: { resolve?: (bars: ReplayCandle[]) => void } = {};
  let d1Calls = 0;

  const fetcher: ReplayHistoryFetcher = {
    fetchCandles: (opts) => {
      if (opts.timeframe === 'D1') {
        d1Calls += 1;
        if (d1Calls === 1) {
          return new Promise<ReplayCandle[]>((resolve) => {
            slowD1Deferred.resolve = resolve;
          });
        }
        return Promise.resolve(d1Bars);
      }
      return Promise.resolve(m1Bars);
    },
  };

  const controller = new ReplayController({
    symbol: 'EURUSD',
    timeframe: 'M1',
    fetcher,
    nowSecProvider: () => m1Bars[m1Bars.length - 1].time,
    retryDelaysMs: [0],
  });

  await controller.startAtTime(m1Bars[100].time, 60, m1Bars);

  // Start first cross-base switch (M1 -> W1, slow) then immediately switch to MN (faster)
  const staleSwitchPromise = controller.switchTimeframe('W1');
  const latestSwitchPromise = controller.switchTimeframe('MN');

  const latestOk = await latestSwitchPromise;
  assert.equal(latestOk, true);
  assert.equal(controller.getState().timeframe, 'MN');

  // Now resolve the stale first W1 fetch: it must be discarded cleanly without overwriting MN!
  slowD1Deferred.resolve?.(d1Bars);
  const staleOk = await staleSwitchPromise;
  assert.equal(staleOk, false);
  assert.equal(controller.getState().timeframe, 'MN');

  controller.dispose();
});
