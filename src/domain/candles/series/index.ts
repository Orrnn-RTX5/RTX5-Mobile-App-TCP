// =============================================================================
// FILE: src/domain/candles/series/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Barrel (re-export) file that exposes all candle series merging, history+live
// blending, and real-time candle/tick aggregation helpers from one import path.
// =============================================================================

export * from './candleSeriesMerger';
export * from './freshHistoryLiveSeries';
export * from './liveCandleAggregator';
export * from './tickCandleAggregator';
