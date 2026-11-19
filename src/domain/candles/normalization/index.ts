/*
 * ============================================================================
 * FILE: index.ts
 * FOLDER: src/domain/candles/normalization
 * ============================================================================
 *
 * WHAT THIS FILE DOES
 * This is the "front door" of the normalization folder. It has no logic of
 * its own. It only passes on (re-exports) everything the two other files of
 * this folder make public. The main candles front door
 * (src/domain/candles/index.ts) pulls this file in, so other code can import
 * these helpers from one place instead of naming each file.
 *
 * WHAT "NORMALIZATION" MEANS HERE
 * A candle is one bar on the price chart: the open, high, low and close
 * price of one time slot. The server sends candles in many different shapes
 * (short field names, numbers written as text, times in seconds or in
 * milliseconds...). "Normalizing" means turning all of them into one clean,
 * checked shape that the rest of the app can trust.
 *
 * WHAT IS BEHIND THIS DOOR
 * 1. candleNormalizer.ts - raw server data  -> one clean candle (or null
 *                          when the data is broken).
 * 2. chartAdapter.ts     - clean candles    -> the tidy list the chart
 *                          library draws on the screen.
 */

// Makes available everything public in candleNormalizer.ts:
// normalizeHistoryCandle, normalizeHistoryCandles, normalizeLiveCandle and
// normalizeRawCandleRecord. They turn raw server data into clean candles.
export * from './candleNormalizer';

// Makes available everything public in chartAdapter.ts:
// sanitizeCandlesForChart, convertCandlesForChart, convertCandlesToLinePoints,
// hasOnlyRepeatedFlatCandles and the types ChartCandle, ChartLinePoint and
// SanitizeCandlesForChartOptions. They prepare clean candles for the chart.
export * from './chartAdapter';
