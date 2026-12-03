// =============================================================================
// FILE: chartResumeHistoryRefresh.test.ts
//
// WHAT THIS TEST CHECKS (in simple words)
// After the app was in the background, the chart must reload its latest
// candles ONCE, so the candles of the missing time appear. These tests check
// the timing rules of that reload, and that the chart screen is connected to
// the real app state, price feed and candle engine.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS,
  createChartResumeHistoryRefresh,
} from './chartResumeHistoryRefresh';

// A small fake app: a clock we can move, a price feed we can fire by hand,
// and counters for what the helper asked for.
const createHarness = () => {
  let nowMs = 1_000_000;
  let listeners: Array<() => void> = [];
  const calls = { refresh: 0, subscribed: 0, released: 0 };
  const refresh = createChartResumeHistoryRefresh({
    now: () => nowMs,
    waitForFirstLiveTick: (onTick) => {
      calls.subscribed += 1;
      listeners.push(onTick);

      return () => {
        calls.released += 1;
        listeners = listeners.filter((listener) => listener !== onTick);
      };
    },
    refreshHistory: () => { calls.refresh += 1; },
  });

  return {
    calls,
    refresh,
    advance: (ms: number) => { nowMs += ms; },

    // A live price arrives: call every listener that is still waiting.
    tick: () => { for (const listener of [...listeners]) listener(); },
    waiting: () => listeners.length,
  };
};

test('a short absence does not reload the candles', () => {
  const h = createHarness();
  h.refresh.handleAppState('active');
  h.refresh.handleAppState('background');
  h.advance(CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS - 1);
  h.refresh.handleAppState('active');
  h.tick();

  assert.equal(h.calls.subscribed, 0);
  assert.equal(h.calls.refresh, 0);
});

test('a real absence reloads the candles once, on the first live price', () => {
  const h = createHarness();
  h.refresh.handleAppState('background');
  h.advance(CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS);
  h.refresh.handleAppState('active');

  // Back on screen, but no price yet: nothing is reloaded.
  assert.equal(h.calls.subscribed, 1);
  assert.equal(h.calls.refresh, 0);

  h.tick();
  assert.equal(h.calls.refresh, 1);

  // The price listener is released after the first price.
  assert.equal(h.calls.released, 1);
  assert.equal(h.waiting(), 0);

  // Later prices and later "active" reports do not reload again.
  h.tick();
  h.refresh.handleAppState('active');
  h.tick();
  assert.equal(h.calls.refresh, 1);
  assert.equal(h.calls.subscribed, 1);
});

test('no live price (for example a closed market) means no reload', () => {
  const h = createHarness();
  h.refresh.handleAppState('background');
  h.advance(60_000);
  h.refresh.handleAppState('active');
  h.advance(600_000);

  assert.equal(h.calls.refresh, 0);
  assert.equal(h.waiting(), 1);
});

test('leaving again before the first price keeps the reload owed', () => {
  const h = createHarness();
  h.refresh.handleAppState('background');
  h.advance(60_000);
  h.refresh.handleAppState('active');
  assert.equal(h.waiting(), 1);

  // The user leaves again before any price arrived: stop listening.
  h.refresh.handleAppState('background');
  assert.equal(h.waiting(), 0);
  h.tick();
  assert.equal(h.calls.refresh, 0);

  // A short second absence: the reload is still owed for the first one.
  h.advance(1_000);
  h.refresh.handleAppState('active');
  assert.equal(h.waiting(), 1);
  h.tick();
  assert.equal(h.calls.refresh, 1);
});

test('the time away is counted from the first moment the app left', () => {
  const h = createHarness();

  // iOS reports "inactive" and then "background" for one departure.
  h.refresh.handleAppState('inactive');
  h.advance(CHART_RESUME_HISTORY_REFRESH_MIN_AWAY_MS - 5_000);
  h.refresh.handleAppState('background');
  h.advance(5_000);
  h.refresh.handleAppState('active');
  h.tick();

  assert.equal(h.calls.refresh, 1);
});

test('an unknown app state is ignored', () => {
  const h = createHarness();
  h.refresh.handleAppState('unknown');
  h.refresh.handleAppState(null);
  h.advance(60_000);
  h.refresh.handleAppState('active');
  h.tick();

  assert.equal(h.calls.subscribed, 0);
  assert.equal(h.calls.refresh, 0);
});

test('dispose stops waiting and nothing is reloaded afterwards', () => {
  const h = createHarness();
  h.refresh.handleAppState('background');
  h.advance(60_000);
  h.refresh.handleAppState('active');
  assert.equal(h.waiting(), 1);

  h.refresh.dispose();
  assert.equal(h.waiting(), 0);
  h.tick();
  h.refresh.handleAppState('background');
  h.advance(60_000);
  h.refresh.handleAppState('active');
  h.tick();

  assert.equal(h.calls.refresh, 0);
});

test('a price that arrives while the listener is being set up still reloads once', () => {
  let nowMs = 0;
  const calls = { refresh: 0, released: 0 };
  const refresh = createChartResumeHistoryRefresh({
    now: () => nowMs,

    // This feed answers at once, before it has returned its "stop" function.
    waitForFirstLiveTick: (onTick) => {
      onTick();
      return () => { calls.released += 1; };
    },
    refreshHistory: () => { calls.refresh += 1; },
  });

  refresh.handleAppState('background');
  nowMs += 60_000;
  refresh.handleAppState('active');

  assert.equal(calls.refresh, 1);
  assert.equal(calls.released, 1);
});

test('the chart screen connects the reload to the app state, live prices and candle engine', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );

  const start = source.indexOf('const resumeHistoryRefresh = createChartResumeHistoryRefresh({');
  assert.ok(start >= 0, 'the chart screen must create the resume reload helper');
  const effect = source.slice(start, source.indexOf('\n  }, [', start) + 60);

  assert.match(
    effect,
    /waitForFirstLiveTick: \(onTick\) => \{[\s\S]*if \(!isScreenFocusedRef\.current\) \{[\s\S]*return \(\) => \{\};[\s\S]*\}[\s\S]*return quotesWsService\.subscribeToSymbol\(chartSymbol, onTick\);[\s\S]*\}/,
  );
  assert.match(
    effect,
    /refreshHistory: \(\) => \{[\s\S]*if \(!isScreenFocusedRef\.current\) return Promise\.resolve\(\);[\s\S]*return liveCandlesEngine\.refreshHistoryForContext\(chartSymbol, chartTimeframe\);[\s\S]*\}/,
  );
  assert.match(effect, /resumeHistoryRefresh\.handleAppState\(AppState\.currentState\);/);
  assert.match(effect, /AppState\.addEventListener\('change', resumeHistoryRefresh\.handleAppState\)/);
  assert.match(effect, /subscription\.remove\(\);\s*resumeHistoryRefresh\.dispose\(\);/);
  assert.match(effect, /\}, \[chartSymbol, chartTimeframe, isPublicDemoMarket\]\);/);

  // The guest market does not use the candle engine, so it is skipped.
  assert.match(
    source.slice(Math.max(0, start - 120), start),
    /if \(isPublicDemoMarket\) return undefined;/,
  );
});
