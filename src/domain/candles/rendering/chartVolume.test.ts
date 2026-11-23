// =============================================================================
// FILE: src/domain/candles/rendering/chartVolume.test.ts
//
// Comprehensive unit tests covering the full Chart Volume (Tick Volumes & Real
// Volumes) contract:
// - Step 2: Candle volume parsing across all REST/WS key aliases, array tuple
//   indices [5] and [7], priority resolution, and 64-byte LE binary decoding.
// - Step 3: Live tick +1 volume & tickVolume increments, timeframe rollover
//   marking prior candle closed:true and starting new bar at volume:1/tickVolume:1,
//   Math.max merging for forming server updates, closed:true finality, and
//   client-side M1 -> higher-TF aggregation summing volume/tickVolume/realVolume.
// - Step 4: Visibility rules (hidden on Area), getDisplayVolume selection,
//   quick Volumes toggle logic, and integer formatting (`1,245`).
// - Step 5: Custom volume renderer geometry (columns 1px gap & zero horizontal
//   overlap, zoomed-out pixel-column Math.max merging with dominant bar color,
//   spikes width clamping 1px / 1.5px / <=25% spacing & 1px bottom padding,
//   skip <=0, min 1 physical pixel height for >0, and <1.8 contrast fallback).
// - Step 6: ES5 WebView bundle parity (window.RTX5VolumeUtils &
//   window.addRTX5CustomVolumeSeries execute cleanly inside VM context).
// =============================================================================

import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  aggregateCandlesToTimeframe,
  BINARY_CANDLE_RECORD_BYTES,
  decodeBinaryCandles64,
  extractCandleVolumeFields,
  resolveCandleVolumeFields,
} from '../core/candleUtils';
import { normalizeHistoryCandle, normalizeLiveCandle } from '../normalization/candleNormalizer';
import {
  applyLiveCandleToCandleMap,
  applyQuoteTickExtensionToCandleMap,
} from '../series/liveCandleAggregator';
import { createCandleMap, materializeCandleMap } from '../series/candleSeriesMerger';
import {
  accumulateChartBidTick,
  projectChartLiveTickCandles,
} from '../../../features/chart/chartLiveTickAccumulator';
import { captureExactChartQuote } from '../../../features/chart/exactChartQuote';
import {
  computeColorContrastRatio,
  formatVolumeValue,
  getDisplayVolume,
  resolveVolumeBarColors,
  resolveVolumeBarStyle,
  shouldShowChartVolume,
  toggleQuickChartVolume,
} from './chartVolume';
import {
  buildRTX5CustomVolumeSeriesOptions,
  computeVolumeDrawRects,
  createRTX5CustomVolumePaneView,
} from './customVolumeSeries';
import { RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS } from './customVolumeSeriesWebView';

test('Step 2: parses tickVolume, realVolume, legacyVolume aliases and tuple indices [5] & [7]', () => {
  const tickAliases = [
    'tick_volume',
    'tickVolume',
    'tick_count',
    'tickCount',
    'ticks',
    'TICK_VOLUME',
    'TICK_COUNT',
  ] as const;

  for (const key of tickAliases) {
    const candle = normalizeHistoryCandle({
      time: 1_710_000_000,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      [key]: 42,
    });
    assert.ok(candle, `alias ${key} should parse`);
    assert.equal(candle.tickVolume, 42, `alias ${key} should populate tickVolume`);
    assert.equal(candle.volume, 42, `alias ${key} should populate volume`);
  }

  for (const key of ['real_volume', 'realVolume', 'REAL_VOLUME'] as const) {
    const candle = normalizeHistoryCandle({
      time: 1_710_000_000,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      [key]: 950,
    });
    assert.ok(candle, `alias ${key} should parse`);
    assert.equal(candle.realVolume, 950, `alias ${key} should populate realVolume`);
    assert.equal(candle.volume, 950, `alias ${key} should fall back to realVolume`);
  }

  // Priority: first finite number > 0 in [tickVolume, legacyVolume, realVolume]
  assert.deepEqual(resolveCandleVolumeFields(0, 15, 300), {
    volume: 15,
    tickVolume: 0,
    realVolume: 300,
  });
  assert.deepEqual(resolveCandleVolumeFields(0, 0, 300), {
    volume: 300,
    tickVolume: 0,
    realVolume: 300,
  });
  assert.deepEqual(resolveCandleVolumeFields(25, 15, 300), {
    volume: 25,
    tickVolume: 25,
    realVolume: 300,
  });
  assert.deepEqual(resolveCandleVolumeFields(undefined, undefined, undefined), {
    volume: 0,
  });

  // Array tuple: index 5 = volume / tick_volume, index 7 = real_volume
  const tupleCandle = normalizeHistoryCandle([
    1_710_000_000,
    100,
    110,
    95,
    105,
    77,
    0,
    1250,
  ]);
  assert.ok(tupleCandle);
  assert.equal(tupleCandle.volume, 77);
  assert.equal(tupleCandle.tickVolume, 77);
  assert.equal(tupleCandle.realVolume, 1250);

  const liveTuple = normalizeLiveCandle([1_710_000_060, 105, 108, 104, 107, 12, 0, 400]);
  assert.ok(liveTuple);
  assert.equal(liveTuple.volume, 12);
  assert.equal(liveTuple.tickVolume, 12);
  assert.equal(liveTuple.realVolume, 400);

  // Tuple with zero tick_volume still resolves volume from index 7 real_volume
  const zeroTickTuple = extractCandleVolumeFields([1_710_000_000, 1, 2, 1, 1.5, 0, 0, 500]);
  assert.deepEqual(zeroTickTuple, { volume: 500, tickVolume: 0, realVolume: 500 });
});

test('Step 2: decodes 64-byte little-endian binary candles with Uint32LE tickVolume at offset 56 and closed bit at offset 60', () => {
  const buf = new ArrayBuffer(BINARY_CANDLE_RECORD_BYTES * 2);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  // Candle 0: closed = true, tickVolume = 135, realVolume = 4200
  view.setBigInt64(0, BigInt(1_710_000_000), true);
  view.setFloat64(8, 1.1000, true);
  view.setFloat64(16, 1.1050, true);
  view.setFloat64(24, 1.0980, true);
  view.setFloat64(32, 1.1020, true);
  view.setFloat64(40, 4200, true);
  view.setUint32(56, 135, true);
  bytes[60] = 0x01;

  // Candle 1: closed = false, tickVolume = 9, realVolume = 0
  const o2 = BINARY_CANDLE_RECORD_BYTES;
  view.setBigInt64(o2 + 0, BigInt(1_710_000_060), true);
  view.setFloat64(o2 + 8, 1.1020, true);
  view.setFloat64(o2 + 16, 1.1040, true);
  view.setFloat64(o2 + 24, 1.1010, true);
  view.setFloat64(o2 + 32, 1.1030, true);
  view.setFloat64(o2 + 40, 0, true);
  view.setUint32(o2 + 56, 9, true);
  bytes[o2 + 60] = 0x00;

  const decoded = decodeBinaryCandles64(buf);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].time, 1_710_000_000);
  assert.equal(decoded[0].tickVolume, 135);
  assert.equal(decoded[0].realVolume, 4200);
  assert.equal(decoded[0].volume, 135);
  assert.equal(decoded[0].closed, true);

  assert.equal(decoded[1].time, 1_710_000_060);
  assert.equal(decoded[1].tickVolume, 9);
  assert.equal(decoded[1].volume, 9);
  assert.equal(decoded[1].closed, false);
});

test('Step 3: live ticks increment volume & tickVolume by +1, rollover closes old candle & starts at 1, and forming server updates never shrink volume', () => {
  const map = createCandleMap();
  const bucket0 = 1_710_000_000;
  const bucket1 = 1_710_000_060;

  // First tick opens bucket0 with volume=1, tickVolume=1, closed=false
  const t1 = applyQuoteTickExtensionToCandleMap(map, { price: 100, time: bucket0 + 5 }, 'M1');
  assert.equal(t1.candle?.volume, 1);
  assert.equal(t1.candle?.tickVolume, 1);
  assert.equal(map.get(bucket0)?.closed, false);

  // Two more live ticks increment to 3
  applyQuoteTickExtensionToCandleMap(map, { price: 102, time: bucket0 + 10 }, 'M1');
  const t3 = applyQuoteTickExtensionToCandleMap(map, { price: 99, time: bucket0 + 15 }, 'M1');
  assert.equal(t3.candle?.volume, 3);
  assert.equal(t3.candle?.tickVolume, 3);
  assert.equal(t3.candle?.high, 102);
  assert.equal(t3.candle?.low, 99);

  // Delayed/lower forming server snapshot must NOT shrink volume (Math.max)
  const serverForming = applyLiveCandleToCandleMap(
    map,
    {
      time: bucket0,
      updateTime: bucket0 + 20,
      open: 100,
      high: 102,
      low: 99,
      close: 101,
      volume: 2,
      tickVolume: 2,
      realVolume: 50,
      closed: false,
    },
    'M1',
  );
  assert.equal(serverForming.candle?.volume, 3);
  assert.equal(serverForming.candle?.tickVolume, 3);
  assert.equal(serverForming.candle?.realVolume, 50);

  // Rollover into bucket1 marks bucket0 closed:true and starts bucket1 with volume:1, tickVolume:1, closed:false
  const rolled = applyQuoteTickExtensionToCandleMap(map, { price: 103, time: bucket1 + 1 }, 'M1');
  assert.equal(map.get(bucket0)?.closed, true);
  assert.equal(rolled.candle?.time, bucket1);
  assert.equal(rolled.candle?.volume, 1);
  assert.equal(rolled.candle?.tickVolume, 1);
  assert.equal(map.get(bucket1)?.closed, false);

  // Closed server snapshot on bucket1 is trusted verbatim and protected from older partial updates
  const closedServer = applyLiveCandleToCandleMap(
    map,
    {
      time: bucket1,
      updateTime: bucket1 + 59,
      open: 103,
      high: 105,
      low: 102,
      close: 104,
      volume: 27,
      tickVolume: 27,
      realVolume: 800,
      closed: true,
    },
    'M1',
  );
  assert.equal(closedServer.candle?.volume, 27);
  assert.equal(map.get(bucket1)?.closed, true);

  const latePartial = applyLiveCandleToCandleMap(
    map,
    {
      time: bucket1,
      updateTime: bucket1 + 65,
      open: 103,
      high: 104,
      low: 103,
      close: 103.5,
      volume: 5,
      tickVolume: 5,
      closed: false,
    },
    'M1',
  );
  assert.equal(latePartial.ignored, true);
  assert.equal(map.get(bucket1)?.volume, 27);

  // Materialize with metadata preserves closed + volumes
  const bars = materializeCandleMap(map, undefined, { preserveMetadata: true });
  assert.equal(bars.length, 2);
  assert.equal(bars[0].closed, true);
  assert.equal(bars[1].closed, true);
  assert.equal(bars[1].tickVolume, 27);
  assert.equal(bars[1].realVolume, 800);
});

test('Step 3: chartLiveTickAccumulator increments +1 per live tick and marks prior candle closed on rollover', () => {
  const ctx = 'broker:acct:EURUSD:M1';
  const q1 = captureExactChartQuote(ctx, { bid: 1.1, ask: 1.1002, receivedAt: 1_785_000_010_000 })!;
  const q2 = captureExactChartQuote(ctx, { bid: 1.101, ask: 1.1012, receivedAt: 1_785_000_020_000 })!;
  const q3 = captureExactChartQuote(ctx, { bid: 1.102, ask: 1.1022, receivedAt: 1_785_000_065_000 })!;

  const s1 = accumulateChartBidTick(null, { contextKey: ctx, timeframe: 'M1', quote: q1 });
  assert.equal(s1?.candle.volume, 1);
  assert.equal(s1?.candle.tickVolume, 1);
  assert.equal(s1?.candle.closed, false);

  const s2 = accumulateChartBidTick(s1, { contextKey: ctx, timeframe: 'M1', quote: q2 });
  assert.equal(s2?.candle.volume, 2);
  assert.equal(s2?.candle.tickVolume, 2);

  // Rollover into next minute
  const s3 = accumulateChartBidTick(s2, { contextKey: ctx, timeframe: 'M1', quote: q3 });
  assert.equal(s3?.candle.volume, 1);
  assert.equal(s3?.candle.tickVolume, 1);
  assert.equal(s3?.candle.closed, false);

  const projected = projectChartLiveTickCandles(
    [{ time: s2!.candle.time, open: 1.1, high: 1.101, low: 1.1, close: 1.101, volume: 2, tickVolume: 2, closed: false }],
    s3,
    ctx,
  );
  assert.equal(projected.candles.length, 2);
  assert.equal(projected.candles[0].closed, true);
  assert.equal(projected.candles[1].volume, 1);
  assert.equal(projected.candles[1].tickVolume, 1);
  assert.equal(projected.candles[1].closed, false);
});

test('Step 3: client-side timeframe aggregation sums volume, tickVolume, and realVolume across M1 candles', () => {
  const base = 1_710_000_000; // divisible by 300 (M5)
  const m1 = [
    { time: base, open: 100, high: 105, low: 99, close: 104, volume: 10, tickVolume: 10, realVolume: 100, closed: true },
    { time: base + 60, open: 104, high: 108, low: 103, close: 106, volume: 15, tickVolume: 15, realVolume: 250, closed: true },
    { time: base + 120, open: 106, high: 107, low: 98, close: 101, volume: 5, tickVolume: 5, realVolume: 50, closed: true },
    { time: base + 300, open: 101, high: 103, low: 100, close: 102, volume: 7, tickVolume: 7, realVolume: 90, closed: false },
  ];

  const m5 = aggregateCandlesToTimeframe(m1, 'M5');
  assert.equal(m5.length, 2);
  assert.deepEqual(m5[0], {
    time: base,
    open: 100,
    high: 108,
    low: 98,
    close: 101,
    volume: 30,
    tickVolume: 30,
    realVolume: 400,
    closed: true,
  });
  assert.deepEqual(m5[1], {
    time: base + 300,
    open: 101,
    high: 103,
    low: 100,
    close: 102,
    volume: 7,
    tickVolume: 7,
    realVolume: 90,
    closed: false,
  });
});

test('Step 4 & Step 6: visibility, getDisplayVolume, quick toggle, style selection, contrast fallback, and formatting', () => {
  assert.equal(shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'candles'), true);
  assert.equal(shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'bars'), true);
  assert.equal(shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'line'), true);
  assert.equal(shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'area'), false);
  assert.equal(shouldShowChartVolume({ showTickVolumes: false, showRealVolumes: false }, 'candles'), false);

  assert.equal(resolveVolumeBarStyle('candles'), 'columns');
  assert.equal(resolveVolumeBarStyle('hollow'), 'columns');
  assert.equal(resolveVolumeBarStyle('bars'), 'spikes');
  assert.equal(resolveVolumeBarStyle('line'), 'spikes');
  assert.equal(resolveVolumeBarStyle('area'), 'hidden');

  const candle = { open: 10, close: 12, volume: 50, tickVolume: 40, realVolume: 900 };
  assert.equal(getDisplayVolume(candle, { showTickVolumes: false, showRealVolumes: true }), 900);
  assert.equal(getDisplayVolume({ open: 10, close: 12, volume: 50, tickVolume: 40 }, { showTickVolumes: false, showRealVolumes: true }), 0);
  assert.equal(getDisplayVolume(candle, { showTickVolumes: true, showRealVolumes: false }), 40);
  assert.equal(getDisplayVolume(candle, { showTickVolumes: true, showRealVolumes: true }), 40);
  assert.equal(getDisplayVolume({ open: 10, close: 12, volume: 50 }, { showTickVolumes: true, showRealVolumes: false }), 50);

  // Quick Volumes toggle rule
  assert.deepEqual(toggleQuickChartVolume({ showTickVolumes: false, showRealVolumes: false }), {
    showTickVolumes: true,
    showRealVolumes: false,
  });
  assert.deepEqual(toggleQuickChartVolume({ showTickVolumes: false, showRealVolumes: true }), {
    showTickVolumes: false,
    showRealVolumes: false,
  });
  assert.deepEqual(toggleQuickChartVolume({ showTickVolumes: true, showRealVolumes: false }), {
    showTickVolumes: false,
    showRealVolumes: false,
  });

  // Formatting as rounded integer with thousands separators
  assert.equal(formatVolumeValue(1245), '1,245');
  assert.equal(formatVolumeValue(1245.6), '1,246');
  assert.equal(formatVolumeValue(1_234_567), '1,234,567');
  assert.equal(formatVolumeValue(0), '0');

  // Contrast fallback (< 1.8) for hollow candles or blending fills
  assert.ok(computeColorContrastRatio('#000000', '#000000') < 1.8);
  assert.ok(computeColorContrastRatio('transparent', '#000000') < 1.8);
  const hollowResolved = resolveVolumeBarColors(
    {
      background: '#000000',
      foreground: '#FFFFFF',
      hollowBody: '#000000',
      candlesUptrend: '#00FF00',
      candlesDowntrend: '#FF0000',
      barsUptrend: '#22C55E',
      barsDowntrend: '#EF4444',
    },
    'hollow',
  );
  assert.equal(hollowResolved.upColor, '#22C55E');
  assert.equal(hollowResolved.downColor, '#EF4444');
  assert.equal(hollowResolved.opacity, 0.5);
  assert.equal(hollowResolved.style, 'columns');

  // Fallback all the way to foreground when both fill and bar colors blend into background
  const blendedResolved = resolveVolumeBarColors(
    {
      background: '#111111',
      foreground: '#F8FAFC',
      candlesUptrend: '#121212',
      candlesDowntrend: '#131313',
      barsUptrend: '#121212',
      barsDowntrend: '#131313',
    },
    'line',
  );
  assert.equal(blendedResolved.upColor, '#F8FAFC');
  assert.equal(blendedResolved.downColor, '#F8FAFC');
  assert.equal(blendedResolved.opacity, 1);
  assert.equal(blendedResolved.style, 'spikes');
});

test('Step 5: customVolumeSeries prevents horizontal overlap, merges zoomed-out spikes with Math.max + color, enforces min 1px height, and styles spikes', () => {
  // 1. Columns mode at normal zoom: strictly non-overlapping physical pixels + skip <= 0 + min 1px height
  const normalColumns = computeVolumeDrawRects({
    bars: [
      { x: 10, value: 0, color: '#00FF00', topY: 400 },
      { x: 20, value: 1, color: '#00FF00', topY: 400 }, // tiny positive value at baseline -> at least 1px tall
      { x: 30, value: 100, color: '#FF0000', topY: 360 },
      { x: 40, value: 80, color: '#00FF00', topY: 370 },
    ],
    barSpacing: 10,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 2,
    zeroBaselineY: 400,
    bitmapHeight: 400,
    style: 'columns',
  });
  assert.equal(normalColumns.length, 3);
  assert.ok(normalColumns[0].height >= 1, 'positive volume must render at least 1 physical pixel tall');
  for (let i = 1; i < normalColumns.length; i += 1) {
    assert.ok(
      normalColumns[i].left > normalColumns[i - 1].right,
      'adjacent semi-transparent columns must never overlap horizontally',
    );
  }

  // 2. Zoomed far out: multiple bars land on the same physical pixel column -> merge keeping Math.max and winning color
  const zoomedOut = computeVolumeDrawRects({
    bars: [
      { x: 10.0, value: 25, color: '#22C55E', topY: 380 },
      { x: 10.1, value: 500, color: '#EF4444', topY: 330 },
      { x: 10.2, value: 120, color: '#22C55E', topY: 365 },
    ],
    barSpacing: 0.4,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 2,
    zeroBaselineY: 400,
    bitmapHeight: 400,
    style: 'columns',
  });
  assert.equal(zoomedOut.length, 1);
  assert.equal(zoomedOut[0].value, 500);
  assert.equal(zoomedOut[0].color, '#EF4444');
  assert.equal(zoomedOut[0].top, 330);

  // 3. Spikes mode (Bar / Line): 1px normal, 1.5px when barSpacing >= 18, <=25% spacing, 1px bottom padding
  const normalSpikes = computeVolumeDrawRects({
    bars: [{ x: 50, value: 200, color: '#22C55E', topY: 350 }],
    barSpacing: 10,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 2,
    zeroBaselineY: 400,
    bitmapHeight: 400,
    style: 'spikes',
  });
  assert.equal(normalSpikes[0].width, 2); // 1px CSS * dpr 2
  assert.equal(normalSpikes[0].bottom, 398); // 1px CSS (2 physical px) padding above 400

  const zoomedInSpikes = computeVolumeDrawRects({
    bars: [{ x: 50, value: 200, color: '#22C55E', topY: 350 }],
    barSpacing: 20,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 2,
    zeroBaselineY: 400,
    bitmapHeight: 400,
    style: 'spikes',
  });
  assert.equal(zoomedInSpikes[0].width, 3); // 1.5px CSS * dpr 2

  const narrowSpikes = computeVolumeDrawRects({
    bars: [{ x: 50, value: 200, color: '#22C55E', topY: 350 }],
    barSpacing: 2,
    horizontalPixelRatio: 2,
    verticalPixelRatio: 2,
    zeroBaselineY: 400,
    bitmapHeight: 400,
    style: 'spikes',
  });
  // 25% of barSpacing=2 is 0.5px CSS -> 1 physical pixel at dpr=2
  assert.equal(narrowSpikes[0].width, 1);
});

test('Step 6: ES5 WebView volume script executes cleanly and matches TypeScript helpers', () => {
  const sandbox: Record<string, any> = { window: {} };
  sandbox.window = sandbox;
  runInNewContext(RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS, sandbox);

  assert.equal(typeof sandbox.window.addRTX5CustomVolumeSeries, 'function');
  assert.equal(typeof sandbox.window.RTX5VolumeUtils.getDisplayVolume, 'function');
  assert.equal(
    sandbox.window.RTX5VolumeUtils.formatVolumeValue(1245),
    '1,245',
  );
  assert.equal(
    sandbox.window.RTX5VolumeUtils.shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'area'),
    false,
  );
  assert.equal(
    sandbox.window.RTX5VolumeUtils.shouldShowChartVolume({ showTickVolumes: true, showRealVolumes: false }, 'line'),
    true,
  );
  assert.equal(
    sandbox.window.RTX5VolumeUtils.getDisplayVolume(
      { volume: 10, tickVolume: 12, realVolume: 99 },
      { showTickVolumes: false, showRealVolumes: true },
    ),
    99,
  );
});

test('Step 7: CustomVolumeRenderer paints per-candle barColor when Lightweight Charts v5 strips color from originalData', () => {
  // Lightweight Charts v5 `getCustomSeriesPlotRow` strips `color` out of `originalData`
  // and passes it on the bar item as `bar.barColor`. Verify both the TypeScript renderer
  // and the ES5 WebView renderer honor `bar.barColor` for bullish/bearish candles and
  // live color flips instead of falling back to `defaultColor` (green).
  const collectDrawnFills = (drawFn: (target: any, priceToCoordinate: (p: number) => number) => void) => {
    const fills: string[] = [];
    let currentFillStyle = '';
    const ctx = {
      save() {},
      restore() {},
      get fillStyle() {
        return currentFillStyle;
      },
      set fillStyle(value: string) {
        currentFillStyle = value;
      },
      globalAlpha: 1,
      fillRect() {
        fills.push(currentFillStyle);
      },
    };
    const target = {
      useBitmapCoordinateSpace(cb: (scope: any) => void) {
        cb({
          context: ctx,
          bitmapSize: { width: 400, height: 400 },
          horizontalPixelRatio: 2,
          verticalPixelRatio: 2,
        });
      },
    };
    const priceToCoordinate = (price: number) => 200 - price;
    drawFn(target, priceToCoordinate);
    return fills;
  };

  const barsWithStrippedOriginalColor = [
    { x: 20, time: 0, originalData: { value: 40 }, barColor: '#26A69A' }, // bullish green
    { x: 40, time: 1, originalData: { value: 65 }, barColor: '#EF5350' }, // bearish red
    { x: 60, time: 2, originalData: { value: 50 }, barColor: '#2563EB' }, // custom bullish blue
    { x: 80, time: 3, originalData: { value: 80 }, barColor: '#EC4899' }, // custom bearish pink
  ];

  // 1. TypeScript renderer (web / preview)
  const paneView = createRTX5CustomVolumePaneView();
  const options = buildRTX5CustomVolumeSeriesOptions({
    volumeStyle: 'columns',
    defaultColor: '#26A69A',
  }) as any;
  paneView.update(
    {
      bars: barsWithStrippedOriginalColor as any,
      barSpacing: 12,
      visibleRange: { from: 0, to: barsWithStrippedOriginalColor.length },
      conflationFactor: 1,
    },
    options,
  );
  const tsFills = collectDrawnFills((target, priceToCoordinate) =>
    paneView.renderer().draw(target, priceToCoordinate as any),
  );
  assert.deepEqual(tsFills, ['#26A69A', '#EF5350', '#2563EB', '#EC4899']);

  // Live candle flips from bullish green to bearish red on the latest bar
  const flippedBars = [
    barsWithStrippedOriginalColor[0],
    { x: 40, time: 1, originalData: { value: 70 }, barColor: '#EF5350' },
  ];
  paneView.update(
    {
      bars: flippedBars as any,
      barSpacing: 12,
      visibleRange: { from: 0, to: flippedBars.length },
      conflationFactor: 1,
    },
    options,
  );
  const tsFlippedFills = collectDrawnFills((target, priceToCoordinate) =>
    paneView.renderer().draw(target, priceToCoordinate as any),
  );
  assert.deepEqual(tsFlippedFills, ['#26A69A', '#EF5350']);

  // 2. ES5 WebView renderer (native iOS/Android ChartScreen & LiveChartPreview)
  const sandbox: Record<string, any> = { window: {} };
  sandbox.window = sandbox;
  runInNewContext(RTX5_CUSTOM_VOLUME_SERIES_WEBVIEW_JS, sandbox);

  const webViewPaneView = sandbox.window.createRTX5CustomVolumePaneView();
  webViewPaneView.update(
    {
      bars: barsWithStrippedOriginalColor,
      barSpacing: 12,
      visibleRange: { from: 0, to: barsWithStrippedOriginalColor.length },
      conflationFactor: 1,
    },
    {
      volumeStyle: 'columns',
      opacity: 0.5,
      defaultColor: '#26A69A',
      color: '#26A69A',
    },
  );
  const webViewFills = collectDrawnFills((target, priceToCoordinate) =>
    webViewPaneView.renderer().draw(target, priceToCoordinate),
  );
  assert.deepEqual(webViewFills, ['#26A69A', '#EF5350', '#2563EB', '#EC4899']);
});
