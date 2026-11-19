// =============================================================================
// FILE: src/domain/candles/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Barrel (re-export) entry point for the candles domain folder. Lets other
// modules import core candle types, normalization helpers, series mergers, and
// live streaming utilities from one clean path (`domain/candles`).
// =============================================================================

export type * from './core/index';
export * from './core/index';
export * from './normalization/index';
export * from './series/index';
export * from './stream/index';
