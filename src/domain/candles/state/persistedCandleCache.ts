// =============================================================================
// FILE: src/domain/candles/state/persistedCandleCache.ts
//
// WHAT THIS FILE DOES (in simple words):
// Saves recently viewed chart candle histories to the phone's local storage
// (`AsyncStorage`) and loads them back into the in-memory Zustand trading store
// (`useTradingState`) so reopening a chart shows candles immediately while
// fresh history downloads from the server.
//
// HOW IT KEEPS STORAGE FAST AND SAFE:
// - Session isolation (`cacheNamespace` + `resetGeneration`): Every broker and
//   account gets its own storage key, and switching/logging out cancels all
//   pending writes and clears in-memory candles so data never leaks across
//   accounts.
// - Write throttling & coalescing: Skips unchanged candle tails via a quick
//   signature check, throttles saves to at most once every 5 seconds per chart,
//   batches overlapping saves, and serializes disk writes through a single
//   Promise queue (`storageWriteQueue`).
// - Eviction & validation: Keeps only the newest `MAX_PERSISTED_CANDLE_CACHE_ENTRIES`
//   charts on disk and silently drops corrupted or untrustworthy entries on read.
//
// WORDS USED:
// - AsyncStorage: React Native's persistent key-value storage on the device.
// - Hydration: Loading saved disk data back into live in-memory app state.
// - Coalesced writer: Combines multiple queued writes into one disk save.
// =============================================================================

import { createCoalescedWriter } from '../../../utils/coalescedWriter';
import { registerMemoryPressureListener } from '../../../utils/memoryPressure';
import { getMemoryBudgetScale } from '../../../utils/devicePerformanceTier';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { sanitizeCandlesForChart } from '../normalization/chartAdapter';
import {
  MAX_PERSISTED_CANDLE_CACHE_ENTRIES,
  MAX_CANDLE_SERIES_LENGTH,
  isRecentCandleBootstrapSeed,
  isTrustworthyCandleBootstrapSeed,
  normalizeSymbol,
  normalizeTimeframeStrict,
} from '../core/candles';
import type { Candle } from '../../../state/tradingState';
import { useTradingState } from '../../../state/tradingState';
import { CANDLE_SESSION_CACHE_STORAGE_PREFIX } from '../../../state/sessionCacheStorage';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  isActiveBrokerSessionCurrent,
  subscribeActiveBrokerSession,
  type ActiveBrokerSessionIdentity,
  type ActiveBrokerSessionProvenance,
} from '../../../state/activeBrokerSession';

const STORAGE_KEY_PREFIX = CANDLE_SESSION_CACHE_STORAGE_PREFIX;

/**
 * Tells whether persisted candles are too old to trust as a fresh seed.
 *
 * A series whose newest bar is more than two timeframe buckets behind now
 * is stale. Stale candles may still paint instantly while fresh REST
 * history loads, but they must not be promoted into the shared store as
 * trusted history — that promotion used to suppress the fresh fetch and
 * strand the chart with a permanent blank gap after a long disconnect.
 */
export const isPersistedCandleSeedStale = (
  candles: Candle[],
  timeframe: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean =>
  candles.length > 0 &&
  !isRecentCandleBootstrapSeed(candles, timeframe, 2, nowSeconds);

/** Schema version. Bump this if `PersistedCandleCacheEntry` structure changes. */
const STORAGE_VERSION = 4;

/** Minimum delay between writing to device storage to prevent flash wear and SQLite IO thrashing. */
const PERSIST_THROTTLE_MS = 60_000;

/** Represents a single cached candle series on disk. */
type PersistedCandleCacheEntry = {
  symbol: string;
  timeframe: string;

  /** Unix timestamp of when this entry was last saved. */
  updatedAt: number;
  candles: Candle[];
};

/** The full payload saved to AsyncStorage. */
type PersistedCandleCacheState = {
  version: typeof STORAGE_VERSION;
  cacheNamespace: string;

  /** Map of normalized string keys (e.g. "EURUSD.M1") to their cache entries. */
  entries: Record<string, PersistedCandleCacheEntry>;
};

/** Returns an empty shell for the persistent state. */
const emptyStorage = (cacheNamespace: string): PersistedCandleCacheState => ({
  version: STORAGE_VERSION,
  cacheNamespace,
  entries: {},
});

type CandleCacheScope = Readonly<{
  cacheNamespace: string;
  identity: ActiveBrokerSessionIdentity;
  resetGeneration: number;
}>;

type PendingPersistedCandleWrite = Readonly<{
  scope: CandleCacheScope;
  entry: PersistedCandleCacheEntry;
}>;

const getPersistedCandleStorageKey = (cacheNamespace: string): string =>
  `${STORAGE_KEY_PREFIX}:${encodeURIComponent(cacheNamespace)}`;

const normalizeCacheKey = (symbol: string, timeframe: string) => {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframeStrict(timeframe);

  if (!normalizedSymbol || !normalizedTimeframe) {
    return null;
  }

  return {
    key: `${normalizedSymbol}.${normalizedTimeframe}`,
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
  };
};

/** Maximum number of bars persisted per chart context (4x viewport, 80% less RAM/JSON). */
const MAX_PERSISTED_CANDLES_PER_ENTRY = Math.min(500, MAX_CANDLE_SERIES_LENGTH);

const getEffectiveMaxPersistedCandlesPerEntry = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_PERSISTED_CANDLES_PER_ENTRY;
  }
  return Math.min(
    MAX_PERSISTED_CANDLES_PER_ENTRY,
    Math.max(200, Math.round(MAX_PERSISTED_CANDLES_PER_ENTRY * scale)),
  );
};

const getEffectiveMaxPersistedEntries = (): number => {
  const scale = getMemoryBudgetScale();
  if (scale >= 1) {
    return MAX_PERSISTED_CANDLE_CACHE_ENTRIES;
  }
  return Math.min(
    MAX_PERSISTED_CANDLE_CACHE_ENTRIES,
    Math.max(2, Math.round(MAX_PERSISTED_CANDLE_CACHE_ENTRIES * scale)),
  );
};

/** Ensures a restored array of candles fits within safe memory limits. */
const sanitizeCandles = (candles: Candle[], timeframe: string): Candle[] =>
  sanitizeCandlesForChart(candles, { timeframe }).slice(-getEffectiveMaxPersistedCandlesPerEntry());

/** 
 * Enforces a maximum number of cached chart series on disk. 
 * Evicts the least-recently-updated charts if the limit is exceeded.
 */
const trimEntries = (entries: Record<string, PersistedCandleCacheEntry>) => {
  const ordered = Object.entries(entries).sort(
    (left, right) => right[1].updatedAt - left[1].updatedAt,
  );

  return Object.fromEntries(ordered.slice(0, getEffectiveMaxPersistedEntries()));
};

/**
 * Safely parses the raw JSON string from AsyncStorage into the typed state object.
 * Validates OHLCV structure and silently discards corrupted or outdated entries.
 */
const parseStorage = (
  raw: string | null,
  expectedCacheNamespace: string,
): PersistedCandleCacheState => {
  if (!raw) {
    return emptyStorage(expectedCacheNamespace);
  }

  try {
    const parsed = JSON.parse(raw) as Partial<PersistedCandleCacheState>;
    if (
      parsed.version !== STORAGE_VERSION ||
      parsed.cacheNamespace !== expectedCacheNamespace ||
      !parsed.entries ||
      typeof parsed.entries !== 'object'
    ) {
      return emptyStorage(expectedCacheNamespace);
    }

    const sanitizedEntries: Record<string, PersistedCandleCacheEntry> = {};
    for (const [key, entry] of Object.entries(parsed.entries as Record<string, Partial<PersistedCandleCacheEntry> & { candles?: Candle[] }>)) {
      if (!entry.symbol || !entry.timeframe || !Array.isArray(entry.candles)) {
        continue;
      }

      const timeframe = normalizeTimeframeStrict(entry.timeframe);
      if (!timeframe) {
        continue;
      }

      const candles = sanitizeCandles(entry.candles, timeframe);
      if (!isTrustworthyCandleBootstrapSeed(candles, timeframe)) {
        continue;
      }

      sanitizedEntries[key] = {
        symbol: normalizeSymbol(entry.symbol),
        timeframe,
        updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : 0,
        candles,
      };
    }

    return {
      version: STORAGE_VERSION,
      cacheNamespace: expectedCacheNamespace,
      entries: trimEntries(sanitizedEntries),
    };
  } catch (error) {
    console.error('[persistedCandleCache] Failed to parse candle cache', error);
    return emptyStorage(expectedCacheNamespace);
  }
};

let storageSnapshot: PersistedCandleCacheState | null = null;
let storageReadPromise: Promise<PersistedCandleCacheState> | null = null;
let storageWriteQueue: Promise<void> = Promise.resolve();
let diskWriter: ReturnType<typeof createCoalescedWriter<string, PendingPersistedCandleWrite>> | null = null;
let boundCacheNamespace: string | null = null;
let candleCacheResetGeneration = 0;
const pendingWrites = new Map<string, PendingPersistedCandleWrite>();
const writeTimers = new Map<string, ReturnType<typeof setTimeout>>();
const lastWriteAt = new Map<string, number>();
const lastScheduledSignature = new Map<string, string>();
const lastRawInputSignature = new Map<string, string>();
const hydrationPromises = new Map<string, Promise<Candle[]>>();

// Non-essential candle persistence pauses for 5 minutes after an OS
// `memoryWarning`, and for 5 minutes after a storage-full write failure, so
// low-RAM / low-storage devices stop churning disk writes and GC pressure
// (`RTX5-MOBILE-2C` `DEVICE_STORAGE_LOW`).
const CANDLE_CACHE_MEMORY_WARNING_COOLDOWN_MS = 5 * 60_000;
const CANDLE_CACHE_STORAGE_FULL_COOLDOWN_MS = 5 * 60_000;

let lastCandleCacheMemoryWarningAtMs = 0;
let candleCacheStorageFullCooldownUntilMs = 0;

/** True while a recent OS `memoryWarning` should suppress candle-cache disk writes. */
export const hasRecentMemoryPressure = (nowMs: number = Date.now()): boolean =>
  lastCandleCacheMemoryWarningAtMs > 0 &&
  nowMs - lastCandleCacheMemoryWarningAtMs < CANDLE_CACHE_MEMORY_WARNING_COOLDOWN_MS;

const isPersistedCandleCacheWriteCoolingDown = (nowMs: number = Date.now()): boolean =>
  hasRecentMemoryPressure(nowMs) || nowMs < candleCacheStorageFullCooldownUntilMs;

// Recognizes storage-full failures from AsyncStorage/SQLite (`SQLiteFull`,
// `database is full`, `ENOSPC`, "no space left on device", quota errors) so
// only genuine disk-full writes trip the 5-minute persistence cooldown.
const isStorageFullError = (error: unknown): boolean => {
  const parts: string[] = [];
  if (error instanceof Error) {
    parts.push(error.name, error.message);
  } else if (typeof error === 'string') {
    parts.push(error);
  }
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') {
    parts.push(code);
  }
  const haystack = parts.join(' ').toLowerCase();
  return /sqlitefull|database is full|database full|disk full|no space left|enospc|storage.*full|quota.*exceed/.test(haystack);
};

// Drops dedupe signatures for keys whose write was skipped/cooled down so a
// later persist of the same candles re-queues instead of being skipped forever.
const clearPersistedCandleCacheSignatures = (keys: Iterable<string>): void => {
  for (const key of keys) {
    lastScheduledSignature.delete(key);
    lastRawInputSignature.delete(key);
  }
};

/** Test helper: clears both candle-cache write cooldowns (memory warning + storage full). */
export const __resetPersistedCandleCacheWriteGuardsForTests = (): void => {
  lastCandleCacheMemoryWarningAtMs = 0;
  candleCacheStorageFullCooldownUntilMs = 0;
};

// Cancels all pending write timers, clears in-memory snapshots/queues, and
// bumps `candleCacheResetGeneration` so any in-flight async read/write ignores its result.
const clearPersistedCandleCacheRuntime = (): void => {
  candleCacheResetGeneration += 1;
  for (const timer of writeTimers.values()) {
    clearTimeout(timer);
  }

  writeTimers.clear();
  pendingWrites.clear();
  lastWriteAt.clear();
  lastScheduledSignature.clear();
  lastRawInputSignature.clear();
  hydrationPromises.clear();
  // A fresh broker session may persist again immediately after a storage-full
  // episode; the device-level memory-warning clock intentionally survives.
  candleCacheStorageFullCooldownUntilMs = 0;
  storageSnapshot = null;
  storageReadPromise = null;
  diskWriter?.cancel();
  diskWriter = null;

  // Keep existing I/O ordered even when a new session binds during a write.
  boundCacheNamespace = null;
};

const bindPersistedCandleCacheNamespace = (cacheNamespace: string): void => {
  if (boundCacheNamespace === cacheNamespace) {
    return;
  }

  clearPersistedCandleCacheRuntime();
  boundCacheNamespace = cacheNamespace;
};

// Captures an immutable snapshot of the currently active broker session so
// every disk read/write can verify the user hasn't switched accounts mid-operation.
const captureCandleCacheScope = (
  expectedProvenance?: ActiveBrokerSessionProvenance,
): CandleCacheScope | null => {
  const capture = captureActiveBrokerSession();
  if (!capture) {
    return null;
  }

  if (
    expectedProvenance &&
    (
      expectedProvenance.cacheNamespace !== capture.session.cacheNamespace ||
      !isActiveBrokerSessionCurrent(expectedProvenance.identity)
    )
  ) {
    return null;
  }

  bindPersistedCandleCacheNamespace(capture.session.cacheNamespace);

  return Object.freeze({
    cacheNamespace: capture.session.cacheNamespace,
    identity: expectedProvenance?.identity ?? getActiveBrokerSessionIdentity(capture.session),
    resetGeneration: candleCacheResetGeneration,
  });
};

const isCandleCacheScopeCurrent = (scope: CandleCacheScope): boolean => {
  const capture = captureActiveBrokerSession();

  return (
    scope.resetGeneration === candleCacheResetGeneration &&
    boundCacheNamespace === scope.cacheNamespace &&
    capture?.session.cacheNamespace === scope.cacheNamespace &&
    isActiveBrokerSessionCurrent(scope.identity)
  );
};

// Reads and parses the current session's AsyncStorage blob once, sharing the
// in-flight Promise across concurrent callers for the same session.
const readStorage = async (
  scope: CandleCacheScope,
): Promise<PersistedCandleCacheState> => {
  if (!isCandleCacheScopeCurrent(scope)) {
    return emptyStorage(scope.cacheNamespace);
  }

  if (storageSnapshot) {
    return storageSnapshot;
  }

  if (!storageReadPromise) {
    storageReadPromise = AsyncStorage.getItem(getPersistedCandleStorageKey(scope.cacheNamespace))
      .then((raw) => parseStorage(raw, scope.cacheNamespace))
      .catch((error) => {
        console.error('[persistedCandleCache] Failed to read candle cache', error);
        return emptyStorage(scope.cacheNamespace);
      })
      .then((state) => {
        if (isCandleCacheScopeCurrent(scope)) {
          storageSnapshot = state;
        }

        return state;
      });
  }

  return storageReadPromise;
};

/**
 * Asynchronously writes a specific pending entry to disk.
 * Uses a chained Promise queue (`storageWriteQueue`) to ensure atomic writes
 * and prevent data corruption from overlapping saves.
 */
const flushPersistedEntry = (key: string, scheduledScope: CandleCacheScope) => {
  const pendingWrite = pendingWrites.get(key);
  if (
    !pendingWrite ||
    pendingWrite.scope.resetGeneration !== scheduledScope.resetGeneration ||
    pendingWrite.scope.cacheNamespace !== scheduledScope.cacheNamespace
  ) {
    return;
  }

  pendingWrites.delete(key);
  if (!isCandleCacheScopeCurrent(pendingWrite.scope)) {
    return;
  }

  // Timer fired during a memory-pressure / storage-full cooldown: drop this
  // non-essential write (signatures cleared so a later persist can re-queue)
  // instead of churning disk IO and GC on a distressed device.
  if (isPersistedCandleCacheWriteCoolingDown()) {
    clearPersistedCandleCacheSignatures([key]);
    return;
  }

  lastWriteAt.set(key, Date.now());
  if (!diskWriter) {
    diskWriter = createCoalescedWriter<string, PendingPersistedCandleWrite>((batch) => {
      const operation = storageWriteQueue.then(async () => {
        const currentBatch = batch.filter(([, item]) => isCandleCacheScopeCurrent(item.scope));
        if (!currentBatch.length) return;
        // Cooldown reached while this batch waited: skip the disk write
        // entirely and clear signatures so post-cooldown persists can retry.
        if (isPersistedCandleCacheWriteCoolingDown()) {
          clearPersistedCandleCacheSignatures(currentBatch.map(([entryKey]) => entryKey));
          return;
        }
        const scope = currentBatch[0][1].scope;
        const current = await readStorage(scope);
        if (!isCandleCacheScopeCurrent(scope)) return;
        const entries = { ...current.entries };
        for (const [entryKey, item] of currentBatch) entries[entryKey] = item.entry;
        const nextState: PersistedCandleCacheState = {
          version: STORAGE_VERSION, cacheNamespace: scope.cacheNamespace, entries: trimEntries(entries),
        };

        try {
          await AsyncStorage.setItem(getPersistedCandleStorageKey(scope.cacheNamespace), JSON.stringify(nextState));
        } catch (error) {
          // Storage-full (`SQLiteFull`/`ENOSPC`/...): swallow the failure and
          // cool down candle persistence for 5 minutes so low-storage devices
          // stop retrying disk writes. Other errors keep the old behavior of
          // clearing signatures + logging, minus the throw into the writer.
          if (isStorageFullError(error)) {
            candleCacheStorageFullCooldownUntilMs = Date.now() + CANDLE_CACHE_STORAGE_FULL_COOLDOWN_MS;
          }
          clearPersistedCandleCacheSignatures(currentBatch.map(([entryKey]) => entryKey));
          console.error('[persistedCandleCache] Failed to write candle cache', error);
          return;
        }
        if (isCandleCacheScopeCurrent(scope)) {
          // Keep the parsed snapshot warm in memory on Android too (released by
          // `registerMemoryPressureListener` on background/memory warnings) so
          // subsequent flushes and hydrations avoid re-reading and re-parsing
          // the entire ~0.6 MB AsyncStorage blob on every write cycle.
          storageSnapshot = nextState;
        }
      });

      storageWriteQueue = operation.catch(() => undefined);
      return operation;
    }, (error, batch) => {
      for (const [entryKey, item] of batch) {
        if (isCandleCacheScopeCurrent(item.scope)) {
          lastScheduledSignature.delete(entryKey);
          lastRawInputSignature.delete(entryKey);
        }
      }

      console.error('[persistedCandleCache] Failed to write candle cache', error);
    });
  }

  diskWriter.enqueue(key, pendingWrite);
};

/**
 * Throttles writes to disk for a specific chart key.
 * Ensures we don't hammer the device storage when a high-frequency WS stream
 * tries to cache every few seconds.
 */
const schedulePersistedEntry = (key: string, scope: CandleCacheScope) => {
  if (writeTimers.has(key)) {
    return;
  }

  const elapsed = Date.now() - (lastWriteAt.get(key) ?? 0);
  const delay = Math.max(0, PERSIST_THROTTLE_MS - elapsed);
  const timer = setTimeout(() => {
    writeTimers.delete(key);
    flushPersistedEntry(key, scope);
  }, delay);

  writeTimers.set(key, timer);
};

/**
 * Creates a fast string representation of the tail of the candle series.
 * Used to skip redundant disk writes if the newest candle hasn't changed.
 */
const buildSignature = (candles: Candle[]): string => {
  const last = candles[candles.length - 1];
  return last ? `${candles.length}:${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}` : 'empty';
};

/**
 * Cheap pre-sanitization signature (length + first/last timestamp & close) so
 * unchanged candle series skip expensive `sanitizeCandles` sorting and cloning.
 */
const buildRawInputSignature = (candles: Candle[]): string => {
  const len = candles.length;
  if (len === 0) return 'empty';
  const first = candles[0];
  const mid = candles[len >> 1];
  const last = candles[len - 1];
  return `${len}:${first.time}:${first.close}:${mid.time}:${mid.close}:${last.time}:${last.open}:${last.high}:${last.low}:${last.close}:${last.volume}`;
};

/**
 * Queues an array of historical candles to be saved to device storage.
 * - Rejects empty arrays or data lacking enough candles to bootstrap a chart.
 * - Deduplicates writes using a string signature of the latest candle.
 * - Throttles the actual disk IO.
 */
export const persistCanonicalCandleCache = (
  symbol: string,
  timeframe: string,
  candles: Candle[],
  provenance?: ActiveBrokerSessionProvenance,
): void => {
  const scope = captureCandleCacheScope(provenance);
  if (!scope) {
    return;
  }

  const normalized = normalizeCacheKey(symbol, timeframe);
  if (!normalized || candles.length === 0) {
    return;
  }

  // Non-essential persistence is skipped under recent memory pressure or a
  // storage-full cooldown (checked before signature/sanitize work so a
  // distressed device does no wasted CPU either). Signatures stay untouched,
  // so the next post-cooldown persist retries this exact series.
  if (isPersistedCandleCacheWriteCoolingDown()) {
    return;
  }

  const rawSignature = buildRawInputSignature(candles);
  if (lastRawInputSignature.get(normalized.key) === rawSignature) {
    return;
  }

  const safeCandles = sanitizeCandles(candles, normalized.timeframe);
  if (!isTrustworthyCandleBootstrapSeed(safeCandles, normalized.timeframe)) {
    return;
  }

  const signature = buildSignature(safeCandles);
  if (lastScheduledSignature.get(normalized.key) === signature) {
    lastRawInputSignature.set(normalized.key, rawSignature);
    return;
  }

  lastRawInputSignature.set(normalized.key, rawSignature);
  lastScheduledSignature.set(normalized.key, signature);
  pendingWrites.set(normalized.key, {
    scope,
    entry: {
      symbol: normalized.symbol,
      timeframe: normalized.timeframe,
      updatedAt: Date.now(),
      candles: safeCandles,
    },
  });

  schedulePersistedEntry(normalized.key, scope);
};

/**
 * Loads a cached series from device storage and injects it into the in-memory Zustand state.
 * Enables "zero-latency" chart rendering when navigating back to a previously viewed symbol.
 * - Deduplicates concurrent hydration requests for the same key.
 * - Silently catches and handles corrupted storage scenarios.
 */
export const hydratePersistedCandleCache = async (
  symbol: string,
  timeframe: string,
): Promise<Candle[]> => {
  const scope = captureCandleCacheScope();
  if (!scope) {
    return [];
  }

  const normalized = normalizeCacheKey(symbol, timeframe);
  if (!normalized) {
    return [];
  }

  const existingHydration = hydrationPromises.get(normalized.key);
  if (existingHydration) {
    return existingHydration;
  }

  const hydration = readStorage(scope)
    .then((state) => {
      if (!isCandleCacheScopeCurrent(scope)) {
        return [];
      }

      const entry = state.entries[normalized.key];
      if (!entry || !Array.isArray(entry.candles)) {
        return [];
      }

      const safeCandles = sanitizeCandles(entry.candles, normalized.timeframe);
      if (!isTrustworthyCandleBootstrapSeed(safeCandles, normalized.timeframe)) {
        return [];
      }

      if (!isCandleCacheScopeCurrent(scope)) {
        return [];
      }

      // Stale seeds still return so the chart can paint instantly, but they
      // are not promoted into the shared store as trusted history. The
      // candle stream manager treats stale seeds as a cue to fetch fresh
      // REST history, so a stale disk series can never suppress that fetch.
      if (!isPersistedCandleSeedStale(safeCandles, normalized.timeframe)) {
        useTradingState.getState().setCandleHistory(
          normalized.symbol,
          normalized.timeframe,
          safeCandles,
        );
      }

      return safeCandles;
    })
    .catch((error) => {
      console.error('[persistedCandleCache] Failed to hydrate candle cache', error);
      return [];
    })
    .finally(() => {
      if (hydrationPromises.get(normalized.key) === hydration) {
        hydrationPromises.delete(normalized.key);
      }
    });

  hydrationPromises.set(normalized.key, hydration);

  return hydration;
};

/**
 * Cancels delayed persistence/hydration work and clears the in-memory candle
 * state for the broker session being left. The coordinator separately removes
 * the now-unreachable on-disk namespace during login, restore, and logout.
 */
export const resetPersistedCandleCacheSession = (): void => {
  clearPersistedCandleCacheRuntime();
  useTradingState.setState({ candles: {} });
};

// Automatically wipe cached candles whenever the active broker/account changes.
subscribeActiveBrokerSession((event) => {
  if (event.type === 'transition') {
    resetPersistedCandleCacheSession();
  }
});

// Release the duplicate in-memory AsyncStorage snapshot under memory pressure or backgrounding;
// disk data remains intact and reloads lazily if needed again. A genuine OS
// `memoryWarning` also starts the 5-minute write cooldown above.
registerMemoryPressureListener((reason) => {
  if (reason === 'memoryWarning') {
    lastCandleCacheMemoryWarningAtMs = Date.now();
  }
  storageSnapshot = null;
  storageReadPromise = null;
});
