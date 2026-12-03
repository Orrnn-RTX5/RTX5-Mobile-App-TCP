// =============================================================================
// FILE: src/domain/candles/stream/liveCandleStream/index.ts
//
// WHAT THIS FILE DOES (in simple words):
// Public barrel (entry point) for the live candlestick stream system. Any screen
// or hook that needs chart history or real-time candle updates imports from here.
//
// HOW IT WORKS:
// - Re-exports the `LiveCandleStreamManager` class, tuning constants, and types
//   from the split submodules (`types.ts`, `helpers.ts`, `historyFetching.ts`,
//   `manager.ts`) while preserving the original import path.
// - Creates one shared singleton instance (`liveCandleStream`) anchored on
//   `globalThis` so Metro hot-reload during development reuses the existing
//   stream manager instead of leaking duplicate buffers and listeners.
//
// WORDS USED:
// - Singleton: A single shared instance of a class reused across the whole app.
// - Fast-refresh / hot-reload: Metro reloading edited JS files without fully
//   restarting the app during development.
// =============================================================================

import { LiveCandleStreamManager } from './manager';
import { registerMemoryPressureListener } from '../../../../utils/memoryPressure';

// Re-export the stream manager class for direct instantiation in unit tests.
export { LiveCandleStreamManager } from './manager';

// Re-export candle history limits, buffer caps, and UI flush cadence constants.
export {
  EMPTY_CANDLES,
  DEFAULT_HISTORY_LIMIT,
  CLOSED_MARKET_HISTORY_WARM_LIMIT,
  INITIAL_HISTORY_LIMIT,
  MAX_BUFFERED_LIVE_EVENTS,
  FLUSH_INTERVAL_MS,
} from './types';

// Re-export public stream parameter, listener, and snapshot types.
export type {
  CandleParams,
  StreamListener,
  BufferedLiveEvent,
  UnorderedLiveEvent,
  StreamEntry,
  CandleHistorySnapshot,
  HistorySeedSnapshot,
} from './types';

// Augment globalThis with a private slot holding the app-wide stream manager.
type GlobalLiveCandleStreamRegistry = typeof globalThis & {
  __RTX5_LIVE_CANDLE_STREAM__?: LiveCandleStreamManager;
  __RTX5_LIVE_CANDLE_STREAM_MEMORY_WIRED__?: boolean;
};

const liveCandleStreamRegistry = globalThis as GlobalLiveCandleStreamRegistry;

// Shared app-wide live candle stream manager, reused across Metro fast-refresh reloads.
export const liveCandleStream =
  liveCandleStreamRegistry.__RTX5_LIVE_CANDLE_STREAM__ ??
  (liveCandleStreamRegistry.__RTX5_LIVE_CANDLE_STREAM__ = new LiveCandleStreamManager());

if (!liveCandleStreamRegistry.__RTX5_LIVE_CANDLE_STREAM_MEMORY_WIRED__) {
  liveCandleStreamRegistry.__RTX5_LIVE_CANDLE_STREAM_MEMORY_WIRED__ = true;
  registerMemoryPressureListener((reason) => {
    liveCandleStream.trimMemoryForPressure(reason);
  });
}
