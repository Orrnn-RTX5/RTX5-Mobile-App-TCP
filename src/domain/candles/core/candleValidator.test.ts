import assert from 'node:assert/strict';
import test from 'node:test';

import { validateCandles } from './candleValidator';

const makeSeries = (startSec: number, stepSec: number, count: number) =>
  Array.from({ length: count }, (_, idx) => ({
    time: startSec + idx * stepSec,
    open: 1.1,
    high: 1.12,
    low: 1.09,
    close: 1.11,
    volume: 10,
  }));

test('FE-P0-14: explicit timeframeSeconds >= 1000 (M20..MN) is never divided by 1000', () => {
  const start = 1_700_000_000;
  const highTimeframes: Array<[string, number]> = [
    ['M20', 20 * 60],
    ['M30', 30 * 60],
    ['H1', 60 * 60],
    ['H4', 4 * 60 * 60],
    ['D1', 24 * 60 * 60],
    ['W1', 7 * 24 * 60 * 60],
    ['MN', 30 * 24 * 60 * 60],
  ];

  for (const [tf, seconds] of highTimeframes) {
    const cleanSeries = makeSeries(start, seconds, 5);
    const cleanSummary = validateCandles(cleanSeries, {
      symbol: 'EURUSD',
      timeframe: tf,
      timeframeSeconds: seconds,
    });
    assert.equal(
      cleanSummary.suspiciousGaps,
      0,
      `${tf} (${seconds}s) contiguous series must produce 0 suspiciousGaps when passed via timeframeSeconds`,
    );

    // Same duration passed via bare number overload must also avoid false suspiciousGaps.
    const bareSummary = validateCandles(cleanSeries, seconds, 'EURUSD', tf);
    assert.equal(
      bareSummary.suspiciousGaps,
      0,
      `${tf} (${seconds}s) contiguous series must produce 0 suspiciousGaps when passed as bare number`,
    );

    // A genuine 2x gap (> 1.5x expected) MUST still be detected.
    const gappedSeries = [cleanSeries[0], { ...cleanSeries[1], time: start + seconds * 2 }];
    const gappedSummary = validateCandles(gappedSeries, {
      symbol: 'EURUSD',
      timeframe: tf,
      timeframeSeconds: seconds,
    });
    assert.equal(
      gappedSummary.suspiciousGaps,
      1,
      `${tf} (${seconds}s) genuine 2x gap must still report suspiciousGaps=1`,
    );
  }
});

test('FE-P0-14: explicit timeframeMs converts milliseconds to seconds separately from timeframeSeconds', () => {
  const start = 1_700_000_000;
  const h1Series = makeSeries(start, 3600, 4);

  const summary = validateCandles(h1Series, {
    symbol: 'XAUUSD',
    timeframe: 'H1',
    timeframeMs: 3600 * 1000,
  });
  assert.equal(summary.suspiciousGaps, 0);

  // Bare ms overload (`60_000` ms = M1) stays backward compatible.
  const m1Gapped = [
    ...makeSeries(start, 60, 2),
    { time: start + 240, open: 1.1, high: 1.12, low: 1.09, close: 1.11, volume: 10 },
  ];
  assert.equal(validateCandles(m1Gapped, 60_000, 'EURUSD', 'M1').suspiciousGaps, 1);
});
