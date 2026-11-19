// ============================================================================
// FILE: src/domain/candles/core/index.ts
// WHAT THIS FILE DOES:
//   Barrel module re-exporting all public types from `candleTypes.ts`,
//   validation helpers from `candleValidator.ts`, and timeframe/timestamp
//   utilities from `timeframeUtils.ts`.
// ============================================================================

// Re-export all core candlestick and stream types (`Timeframe`, `Candle`, `MutableCandle`, `LiveCandle`, `RawCandle`, `CandleStreamKey`, `CandleStreamState`).
export type * from './candleTypes';

// Re-export all candle and series validation functions and diagnostic helpers.
export * from './candleValidator';

// Re-export all timeframe alias normalizers, timestamp converters, and UTC bucket boundary calculators.
export * from './timeframeUtils';
