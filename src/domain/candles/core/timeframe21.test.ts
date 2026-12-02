import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
} from '../../../state/activeBrokerSession';
import { CHART_CANDLE_COUNTDOWN_FIXED_SECONDS } from '../../../features/chart/chartCandleCountdown';
import {
  SUPPORTED_TIMEFRAMES,
  canAggregateTimeframe,
  computeBaseAggregationFetchCount,
  getBaseAggregationTimeframe,
  getBucketStart,
  getTimeframeSeconds,
  normalizeCandleHistoryTimeframeStrict,
  normalizeTimeframeStrict,
} from './timeframeUtils';
import {
  aggregateBaseBarsForTargetTimeframe,
  getCandleHistory,
  readCandleHistoryPayload,
} from '../api/candles';

const EXPECTED_21_TIMEFRAMES = [
  'M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30',
  'H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'H12',
  'D1', 'W1', 'MN',
] as const;

const activateMockSession = () =>
  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-tf21',
      accountLogin: '9003',
      apiBase: 'https://services.broker-tf21.example/api/v2',
      feedWsBase: 'wss://services.broker-tf21.example/ws/feed',
      feedStatusUrl: 'https://services.broker-tf21.example/ws/feed/status',
      servicesDomain: 'services.broker-tf21.example',
      investor: false,
      configVersion: 'cfg-1',
    },
    {
      accessToken: 'token-tf21',
      refreshToken: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );

let originalFetch: typeof globalThis.fetch;
let originalHistoryPath: string | undefined;
let originalHistoryQueryStyle: string | undefined;

test.beforeEach(() => {
  __resetActiveBrokerSessionForTests();
  originalFetch = globalThis.fetch;
  originalHistoryPath = process.env.EXPO_PUBLIC_CANDLE_HISTORY_PATH;
  originalHistoryQueryStyle = process.env.EXPO_PUBLIC_CANDLE_HISTORY_QUERY_STYLE;
  process.env.EXPO_PUBLIC_CANDLE_HISTORY_PATH = 'candles';
  process.env.EXPO_PUBLIC_CANDLE_HISTORY_QUERY_STYLE = 'timeframeLimit';
});

test.afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalHistoryPath === undefined) {
    delete process.env.EXPO_PUBLIC_CANDLE_HISTORY_PATH;
  } else {
    process.env.EXPO_PUBLIC_CANDLE_HISTORY_PATH = originalHistoryPath;
  }
  if (originalHistoryQueryStyle === undefined) {
    delete process.env.EXPO_PUBLIC_CANDLE_HISTORY_QUERY_STYLE;
  } else {
    process.env.EXPO_PUBLIC_CANDLE_HISTORY_QUERY_STYLE = originalHistoryQueryStyle;
  }
  __resetActiveBrokerSessionForTests();
});

test('SUPPORTED_TIMEFRAMES exposes all 21 standard chart timeframes and aliases normalize cleanly', () => {
  assert.deepEqual(SUPPORTED_TIMEFRAMES, EXPECTED_21_TIMEFRAMES);
  assert.equal(SUPPORTED_TIMEFRAMES.length, 21);

  for (const tf of EXPECTED_21_TIMEFRAMES) {
    assert.equal(normalizeTimeframeStrict(tf), tf);
    assert.equal(normalizeCandleHistoryTimeframeStrict(tf), tf);
    assert.ok(getTimeframeSeconds(tf) > 0);
    assert.ok(Object.prototype.hasOwnProperty.call(CHART_CANDLE_COUNTDOWN_FIXED_SECONDS, tf));
  }

  assert.equal(normalizeTimeframeStrict('MN1'), 'MN');
  assert.equal(normalizeTimeframeStrict('2m'), 'M2');
  assert.equal(normalizeTimeframeStrict('3m'), 'M3');
  assert.equal(normalizeTimeframeStrict('4m'), 'M4');
  assert.equal(normalizeTimeframeStrict('6m'), 'M6');
  assert.equal(normalizeTimeframeStrict('10m'), 'M10');
  assert.equal(normalizeTimeframeStrict('12m'), 'M12');
  assert.equal(normalizeTimeframeStrict('20m'), 'M20');
  assert.equal(normalizeTimeframeStrict('2h'), 'H2');
  assert.equal(normalizeTimeframeStrict('3h'), 'H3');
  assert.equal(normalizeTimeframeStrict('6h'), 'H6');
  assert.equal(normalizeTimeframeStrict('8h'), 'H8');
  assert.equal(normalizeTimeframeStrict('12h'), 'H12');
});

test('base aggregation map covers M1->M2..H1, H1->H2..H12, and D1->W1/MN', () => {
  assert.equal(getBaseAggregationTimeframe('M1'), null);
  for (const tf of ['M2', 'M3', 'M4', 'M5', 'M6', 'M10', 'M12', 'M15', 'M20', 'M30', 'H1'] as const) {
    assert.equal(getBaseAggregationTimeframe(tf), 'M1');
    assert.equal(canAggregateTimeframe('M1', tf), true);
  }

  for (const tf of ['H2', 'H3', 'H4', 'H6', 'H8', 'H12'] as const) {
    assert.equal(getBaseAggregationTimeframe(tf), 'H1');
    assert.equal(canAggregateTimeframe('H1', tf), true);
  }

  assert.equal(getBaseAggregationTimeframe('D1'), null);
  assert.equal(getBaseAggregationTimeframe('W1'), 'D1');
  assert.equal(getBaseAggregationTimeframe('MN'), 'D1');
  assert.equal(canAggregateTimeframe('D1', 'W1'), true);
  assert.equal(canAggregateTimeframe('D1', 'MN'), true);
  assert.equal(canAggregateTimeframe('H1', 'M5'), false);
  assert.equal(computeBaseAggregationFetchCount(100, 'M1', 'M3'), 300);
});

test('readCandleHistoryPayload aggregates when backend returns base timeframe bars', () => {
  const baseStart = Date.UTC(2026, 0, 5, 10, 0, 0) / 1000;
  const payload = {
    symbol: 'EURUSD',
    timeframe: 'M1',
    candles: [
      { time: baseStart, open: 1.100, high: 1.105, low: 1.098, close: 1.102, volume: 10, closed: true },
      { time: baseStart + 60, open: 1.102, high: 1.108, low: 1.101, close: 1.104, volume: 15, closed: true },
      { time: baseStart + 120, open: 1.104, high: 1.107, low: 1.099, close: 1.106, volume: 12, closed: true },
      { time: baseStart + 180, open: 1.106, high: 1.110, low: 1.105, close: 1.109, volume: 8, closed: true },
    ],
  };

  const attempt = readCandleHistoryPayload(payload, true, 200, 'M1', 100, 'bid', 'M3');
  assert.equal(attempt.resolvedTimeframe, 'M3');
  assert.equal(attempt.normalizedCandles.length, 2);
  assert.deepEqual(
    {
      time: attempt.normalizedCandles[0].time,
      open: attempt.normalizedCandles[0].open,
      high: attempt.normalizedCandles[0].high,
      low: attempt.normalizedCandles[0].low,
      close: attempt.normalizedCandles[0].close,
      volume: attempt.normalizedCandles[0].volume,
    },
    {
      time: baseStart,
      open: 1.100,
      high: 1.108,
      low: 1.098,
      close: 1.106,
      volume: 37,
    },
  );
});

test('getCandleHistory falls back to base timeframe aggregation for derived timeframes (M3, H6, W1)', async () => {
  activateMockSession();

  const requestedUrls: string[] = [];
  const baseM1Time = Date.UTC(2026, 0, 5, 10, 0, 0) / 1000;
  const baseH1Time = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
  const baseD1Time = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000; // Monday

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requestedUrls.push(url);

    if (url.includes('timeframe=M1')) {
      return new Response(
        JSON.stringify({
          symbol: 'EURUSD',
          timeframe: 'M1',
          candles: [
            { time: baseM1Time, open: 1.10, high: 1.12, low: 1.09, close: 1.11, volume: 5, closed: true },
            { time: baseM1Time + 60, open: 1.11, high: 1.13, low: 1.10, close: 1.12, volume: 6, closed: true },
            { time: baseM1Time + 120, open: 1.12, high: 1.14, low: 1.11, close: 1.13, volume: 7, closed: true },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes('timeframe=H1')) {
      return new Response(
        JSON.stringify({
          symbol: 'EURUSD',
          timeframe: 'H1',
          candles: Array.from({ length: 6 }, (_, index) => ({
            time: baseH1Time + index * 3600,
            open: 1.2 + index * 0.001,
            high: 1.205 + index * 0.001,
            low: 1.199 + index * 0.001,
            close: 1.201 + index * 0.001,
            volume: 10 + index,
            closed: true,
          })),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes('timeframe=W1')) {
      // Simulate backend returning empty W1 so D1 fallback triggers
      return new Response(
        JSON.stringify({ symbol: 'EURUSD', timeframe: 'W1', candles: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    if (url.includes('timeframe=D1')) {
      return new Response(
        JSON.stringify({
          symbol: 'EURUSD',
          timeframe: 'D1',
          candles: [
            { time: baseD1Time, open: 1.10, high: 1.15, low: 1.08, close: 1.12, volume: 100, closed: true },
            { time: baseD1Time + 86400, open: 1.12, high: 1.16, low: 1.11, close: 1.14, volume: 110, closed: true },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    return new Response(JSON.stringify({ candles: [] }), { status: 200 });
  }) as typeof globalThis.fetch;

  const m3 = await getCandleHistory('EURUSD', 'M3', 100);
  assert.equal(m3.timeframe, 'M3');
  assert.equal(m3.candles.length, 1);
  assert.equal(m3.candles[0].volume, 18);
  assert.equal(m3.candles[0].open, 1.10);
  assert.equal(m3.candles[0].close, 1.13);

  const h6 = await getCandleHistory('EURUSD', 'H6', 100);
  assert.equal(h6.timeframe, 'H6');
  assert.equal(h6.candles.length, 1);
  assert.equal(h6.candles[0].time, getBucketStart(baseH1Time, 'H6'));
  assert.equal(h6.candles[0].volume, 10 + 11 + 12 + 13 + 14 + 15);

  const w1 = await getCandleHistory('EURUSD', 'W1', 100);
  assert.equal(w1.timeframe, 'W1');
  assert.equal(w1.candles.length, 1);
  assert.equal(w1.candles[0].volume, 210);
  assert.ok(requestedUrls.some((url) => url.includes('timeframe=M1')));
  assert.ok(requestedUrls.some((url) => url.includes('timeframe=H1')));
  assert.ok(requestedUrls.some((url) => url.includes('timeframe=D1')));
});

test('aggregateBaseBarsForTargetTimeframe marks currently-open bucket as forming', () => {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const currentBucket = getBucketStart(nowSeconds, 'M3')!;
  const result = aggregateBaseBarsForTargetTimeframe(
    [{ time: currentBucket, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 5, closed: true }],
    'M1',
    'M3',
    10,
    nowSeconds,
  );
  assert.equal(result.length, 1);
  assert.equal(result[0].closed, false);
});

test('ChartTimeframePickerSheet presents M1/M5/M15/M30 under Minutes, H1/H4 under Hours, and D1/W1/MN under Days', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/ChartTimeframePickerSheet.tsx'),
    'utf8',
  );
  assert.match(source, /TIMEFRAME_PICKER_GROUPS[\s\S]*title: 'Minutes'[\s\S]*options: \['M1', 'M5', 'M15', 'M30'\]/);
  assert.match(source, /title: 'Hours'[\s\S]*options: \['H1', 'H4'\]/);
  assert.match(source, /title: 'Days'[\s\S]*options: \['D1', 'W1', 'MN'\]/);
  assert.doesNotMatch(source, /'M2'|'M3'|'M4'|'M6'|'M10'|'M12'|'M20'|'H2'|'H3'|'H6'|'H8'|'H12'/);
});
