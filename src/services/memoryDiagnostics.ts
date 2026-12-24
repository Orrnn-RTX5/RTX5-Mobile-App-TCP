// =============================================================================
// FILE: src/services/memoryDiagnostics.ts
//
// WHAT THIS FILE DOES (in simple words):
// Production real-time RAM, OS Memory, Hermes JS Engine, Chart WebView/GPU,
// and RTX5 subsystem cache diagnostics service. Collects ONLY real runtime
// telemetry from APIs already compiled into the live Play Store (#102) and
// App Store (#43) binaries — zero fabricated numbers and zero new native deps.
//
// DATA SOURCES (100% OTA ABI-SAFE):
// 1. `globalThis.HermesInternal.getInstrumentedStats()` & `getRuntimeProperties()`:
//    Real Hermes JS allocated bytes, reserved heap size, external native bytes,
//    virtual address space, cumulative allocations, GC cycles, GC time, CPU time.
// 2. `RNSentry` TurboModule (`@sentry/react-native ~8.28.0` statically linked):
//    `fetchNativeDeviceContexts()` -> real OS `app_memory` (iOS `phys_footprint` /
//    Android JVM+Native heap), `memory_size`, `free_memory`, `usable_memory`,
//    `low_memory`, `storage_size`, `free_storage`, `thermal_state`, `battery_level`,
//    `model`, `brand`, `arch`, `processor_count`, plus `fetchNativeFrames()`.
// 3. `expo-file-system` (`Paths.totalDiskSpace` / `Paths.availableDiskSpace`,
//    with `expo-file-system/legacy` fallback) for device storage capacity.
// 4. `chartWebViewMemoryProbe.ts` (zero-polling on-demand bridge) for live
//    Chromium `performance.memory` (Android) and `<canvas>` GPU RGBA bitmap bytes.
// 5. Live RTX5 in-memory caches & Zustand/React Query stores.
//
// NODE / UNIT TEST SAFETY:
// All React Native, Expo, and UI imports use literal `require(...)` inside
// try/catch helpers invoked at collection time (never top-level), so Metro
// bundles cleanly and pure Node tests (`tsx --test`) run without RN mocks.
// =============================================================================

import { APP_DISPLAY_VERSION } from '../config/appDisplayVersion';
import {
  requestChartWebViewMemoryStats,
  type ChartWebViewMemorySnapshot,
} from '../features/chart/chartWebViewMemoryProbe';
import {
  getObservedTotalDeviceRamBytes,
  hasObservedMemoryPressure,
  isLowEndDeviceTier,
  reportObservedTotalDeviceRamBytes,
  shouldConserveDeviceMemory,
} from '../utils/devicePerformanceTier';
import {
  dispatchMemoryPressureTrim,
  getMemoryPressureDiagnostics,
} from '../utils/memoryPressure';

// =============================================================================
// TYPES
// =============================================================================

/** Overall memory health classification. */
export type MemoryHealthLevel = 'optimal' | 'moderate' | 'high';

/** Single raw counter returned by `HermesInternal.getInstrumentedStats()`. */
export type RawHermesCounter = {
  key: string;
  name: string;
  value: string;
  rawValue: number | string;
};

/** Array of raw Hermes counters for collapsible inspector. */
export type RawHermesCounters = RawHermesCounter[];

/** Native OS RAM, process footprint, ROM/storage, thermal, and frame telemetry. */
export type NativeMemoryStats = {
  /** Real app process memory in bytes (iOS `phys_footprint`, Android `PSS`), or `null` if unavailable. */
  appMemoryBytes: number | null;
  /** Private unique app memory in bytes (Android `USS` = Private_Dirty + Private_Clean + SwapPss), or `null`. */
  appPrivateMemoryBytes: number | null;
  /** Accurate label identifying the OS metric source (never fabricated). */
  appMemoryLabel: string;
  /** App process share of total physical device RAM (0-100), or `null`. */
  appShareOfDeviceRamPct: number | null;
  /** Total physical device RAM in bytes, or `null`. */
  deviceTotalRamBytes: number | null;
  /** Currently used device RAM in bytes (`total - free`), or `null`. */
  deviceUsedRamBytes: number | null;
  /** Currently free device RAM in bytes, or `null`. */
  deviceFreeRamBytes: number | null;
  /** OS usable RAM budget in bytes (e.g., iOS `os_proc_available_memory` / usable_memory), or `null`. */
  deviceUsableRamBytes: number | null;
  /** Used share of total physical RAM (0-100), or `null`. */
  deviceRamUsedPct: number | null;
  /** OS low-memory indicator (`ActivityManager.MemoryInfo.lowMemory` / iOS), or `null`. */
  lowMemory: boolean | null;
  /** Free device ROM / internal storage in bytes, or `null`. */
  storageFreeBytes: number | null;
  /** Total device ROM / internal storage capacity in bytes, or `null`. */
  storageTotalBytes: number | null;
  /** Currently used device ROM (`total - free`) in bytes, or `null`. */
  storageUsedBytes: number | null;
  /** Used share of total device ROM (0-100), or `null`. */
  storageUsedPct: number | null;
  /** App ROM usage (app Documents/Data + Cache directories) in bytes, or `null`. */
  appStorageBytes: number | null;
  /** App cache directory size in bytes, or `null`. */
  appCacheBytes: number | null;
  /** App documents/data directory size in bytes, or `null`. */
  appDocumentsBytes: number | null;
  /** Device thermal state (e.g., `nominal`, `fair`, `serious`, `critical`), or `null`. */
  thermalState: string | null;
  /** Device battery percentage (0-100), or `null`. */
  batteryLevel: number | null;
  /** Total native UI frames measured since launch, or `null`. */
  totalFrames: number | null;
  /** Slow native UI frames (>16ms), or `null`. */
  slowFrames: number | null;
  /** Frozen native UI frames (>700ms), or `null`. */
  frozenFrames: number | null;
  /** Hardware device model name (e.g. `iPhone15,2`, `Pixel 8`), or `null`. */
  deviceModel: string | null;
  /** Hardware brand/manufacturer, or `null`. */
  deviceBrand: string | null;
  /** CPU architecture (e.g. `arm64`, `arm64-v8a`), or `null`. */
  arch: string | null;
  /** Hardware logical CPU core count, or `null`. */
  cpuCores: number | null;
  /** Operating system name (`iOS`, `Android`), or `null`. */
  osName: string | null;
  /** Operating system version string, or `null`. */
  osVersion: string | null;
  /** Telemetry source actually used. */
  source: 'RNSentry' | 'procfs' | 'storage-only' | 'unavailable';
};

/** Hermes JS runtime heap & GC statistics. */
export type HermesMemoryStats = {
  /** True when `globalThis.HermesInternal` is present in this runtime. */
  available: boolean;
  /** Hermes OSS release version (e.g. `for RN 0.88.1`), or `null`. */
  ossReleaseVersion: string | null;
  /** Hermes build type (e.g. `Release`), or `null`. */
  build: string | null;
  /** Hermes GC name (e.g. `hades`), or `null`. */
  gcName: string | null;
  /** Hermes bytecode format version, or `null`. */
  bytecodeVersion: string | null;
  /** Live allocated JS heap bytes (`js_allocatedBytes`), or `null`. */
  allocatedBytes: number | null;
  /** Reserved JS heap capacity in bytes (`js_heapSize`), or `null`. */
  heapSizeBytes: number | null;
  /** External native bytes retained by JS objects (`js_externalBytes`), or `null`. */
  externalBytes: number | null;
  /** Virtual address space reserved by Hermes (`js_vaSize`), or `null`. */
  vaSizeBytes: number | null;
  /** Cumulative bytes allocated since launch (`js_totalAllocatedBytes`), or `null`. */
  totalAllocatedBytes: number | null;
  /** `allocatedBytes / heapSizeBytes * 100`, or `null`. */
  heapUtilizationPct: number | null;
  /** Total GC collections completed (`js_numGCs`), or `null`. */
  numGCs: number | null;
  /** Total wall-clock GC time in milliseconds (`js_gcTime * 1000`), or `null`. */
  gcTimeMs: number | null;
  /** Total CPU time spent in GC in milliseconds (`js_gcCPUTime * 1000`), or `null`. */
  gcCpuTimeMs: number | null;
  /** Number of raw counters returned by `getInstrumentedStats()`. */
  rawCounterCount: number;
  /** Sorted raw Hermes counters for expandable diagnostics view. */
  rawCounters: RawHermesCounters;
};

/** Chart WebView JS heap, GPU canvas bitmap, and DOM telemetry. */
export type WebViewMemoryStats = ChartWebViewMemorySnapshot;

/** Live RTX5 JS caches, Zustand stores, and retained host counts. */
export type SubsystemsMemoryStats = {
  queryCacheTotal: number;
  queryCacheActive: number;
  queryCacheInactive: number;
  queryCacheHeavy: number;
  candleCacheSeries: number;
  candleCacheMaxSeries: number;
  candleCacheBars: number;
  liveCandleStreams: number;
  liveCandleHistoryBars: number;
  liveCandleBufferedEvents: number;
  liveCandlePrefetches: number;
  tradingStoreQuotes: number;
  tradingStoreCandleSeries: number;
  tradingStoreCandleBars: number;
  openPositions: number;
  pendingOrders: number;
  sidebarMountedCount: number;
  sidebarMountedDestinations: string[];
  sidebarActiveDestination: string | null;
  instrumentMetaEntries: number;
  brokerLogoEntries: number;
  brokerLogoApproxBytes: number;
  newsChartCatalogEntries: number;
  newsChartSeriesEntries: number;
  journalCacheInstances: number;
  journalCacheEntries: number;
  journalCacheRows: number;
  terminalJournalEntries: number;
  translationDictCount: number;
  deferredRouteModulesLoaded: number;
  memoryPressureListeners: number;
  memoryPressureTrimCount: number;
  memoryPressureLastReason: string | null;
  memoryPressureLastTrimAtMs: number;
  lowEndDeviceTier: boolean;
  conservingMemory: boolean;
};

/** Session-level memory flags. */
export type SessionMemoryFlags = {
  memoryWarningObserved: boolean;
};

/** Scalar-only live running RAM session metrics (zero unbounded arrays). */
export type LiveRamSessionStats = {
  /** Most recently measured real OS app RAM in bytes, or `null`. */
  currentAppMemoryBytes: number | null;
  /** Highest real OS app RAM observed during this running session, or `null`. */
  peakAppMemoryBytes: number | null;
  /** Lowest real OS app RAM observed during this running session, or `null`. */
  minAppMemoryBytes: number | null;
  /** Epoch timestamp (ms) of the last live RAM observation, or `null`. */
  lastSampledAtMs: number | null;
  /** Total number of valid live RAM samples recorded this session. */
  sampleCount: number;
};

/** Options controlling optional, heavier diagnostics probes (all default to `false`). */
export type CollectMemoryDiagnosticsOptions = {
  includeWebView?: boolean;
  includeSubsystems?: boolean;
  includeRawCounters?: boolean;
  includeFrames?: boolean;
  includeStorage?: boolean;
  forceRefreshStorage?: boolean;
  /**
   * Fast live-polling path: skips disk directory walks and (on Android) reads
   * kernel `/proc/self/smaps_rollup` directly without re-serializing Sentry scope.
   */
  liveRamOnly?: boolean;
  /**
   * When `true` and `includeStorage` is `false`, preserves the previously measured
   * ROM/storage fields so live RAM ticks do not blank out ROM telemetry.
   */
  preserveLastStorage?: boolean;
};

/** Complete point-in-time memory & performance diagnostics snapshot. */
export type MemoryDiagnosticsSnapshot = {
  capturedAtMs: number;
  health: MemoryHealthLevel;
  healthSummary: string;
  platform: string;
  otaVersion: string;
  nativeVersion: string | null;
  nativeBuild: string | null;
  native: NativeMemoryStats;
  hermes: HermesMemoryStats;
  webView: WebViewMemoryStats;
  subsystems: SubsystemsMemoryStats;
  session: SessionMemoryFlags;
};

/** Before/after result of manual `"Optimize & Free Memory"` action. */
export type MemoryOptimizationResult = {
  before: MemoryDiagnosticsSnapshot;
  after: MemoryDiagnosticsSnapshot;
  /** Positive means bytes freed (`before - after`); `null` if OS metric unavailable. */
  appMemoryDeltaBytes: number | null;
  /** Positive means Hermes allocated bytes freed (`before - after`); `null` if unavailable. */
  hermesAllocatedDeltaBytes: number | null;
  /** Positive means Hermes reserved heap bytes freed (`before - after`); `null` if unavailable. */
  hermesHeapDeltaBytes: number | null;
  /** Number of inactive React Query entries evicted. */
  removedQueries: number;
  /** Whether an explicit JS GC hook was available and invoked. */
  gcInvoked: boolean;
};

// =============================================================================
// CONSTANTS
// =============================================================================

const HEAVY_QUERY_HEADS = new Set<unknown>([
  'candles',
  'deals',
  'accountDeals',
  'positionHistory',
  'ordersByLogin',
  'accountOrders',
  'equityHistory',
  'transactions',
  'history',
  'orders',
  'market',
  'market-status',
  'instrument',
  'instruments',
  'alerts',
  'positions',
  'pendingOrders',
  'accountSummary',
  'accountDetail',
  'accounts',
  'broker',
  'brokerConfig',
  'brokerServers',
  'publicBrokerSignUpConfig',
  'calc',
  'calculators',
  'watchlist',
  'health',
  'orrnnDemoStatus',
  'orrnnDemoGroups',
]);

const NATIVE_PROBE_TIMEOUT_MS = 600;
const WEBVIEW_PROBE_TIMEOUT_MS = 650;
const OPTIMIZE_SETTLE_DELAY_MS = 350;

const MIB = 1024 * 1024;
const HIGH_APP_MEMORY_BYTES = 650 * MIB;
const MODERATE_APP_MEMORY_BYTES = 350 * MIB;
const MIN_DYNAMIC_MODERATE_APP_MEMORY_BYTES = 160 * MIB;
const MIN_DYNAMIC_HIGH_APP_MEMORY_BYTES = 260 * MIB;
const HIGH_HERMES_ALLOC_BYTES = 160 * MIB;
const MODERATE_HERMES_ALLOC_BYTES = 85 * MIB;
const MIN_DYNAMIC_MODERATE_HERMES_BYTES = 50 * MIB;
const MIN_DYNAMIC_HIGH_HERMES_BYTES = 95 * MIB;

// =============================================================================
// PURE FORMATTERS
// =============================================================================

/**
 * Formats byte counts into a concise human-readable string (`"128.4 MB"`, `"3.72 GB"`).
 * Returns `"—"` when the metric is unavailable (`null`, `undefined`, non-finite, or negative).
 */
export function formatMemoryBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }
  if (bytes === 0) {
    return '0 B';
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, exponent);

  if (exponent === 0) {
    return `${Math.round(value)} B`;
  }
  if (exponent >= 3) {
    return `${value.toFixed(2)} ${units[exponent]}`;
  }
  return `${value.toFixed(1)} ${units[exponent]}`;
}

/**
 * Formats a percentage value (`0–100`) with 1 decimal place (`"64.2%"`), or `"—"` if unavailable.
 */
export function formatMemoryPercent(pct: number | null | undefined): string {
  if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0) {
    return '—';
  }
  return `${pct.toFixed(1)}%`;
}

/**
 * Formats a millisecond duration (`"14.2 ms"` or `"1.85 s"`), or `"—"` if unavailable.
 */
export function formatDurationMs(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return '—';
  }
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)} s`;
  }
  return `${ms.toFixed(1)} ms`;
}

// =============================================================================
// PURE HELPERS: VALUE COERCION & TIMEOUT
// =============================================================================

function toNonNegativeNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return null;
}

function toPositiveNumber(value: unknown): number | null {
  const n = toNonNegativeNumber(value);
  return n !== null && n > 0 ? n : null;
}

function toCleanString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function toOptionalBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }
  return null;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, timeoutMs);

    promise
      .then((value) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(value);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        }
      });
  });
}

// =============================================================================
// HERMES RUNTIME TELEMETRY (PURE & REAL)
// =============================================================================

type HermesInternalLike = {
  getInstrumentedStats?: () => Record<string, unknown>;
  getRuntimeProperties?: () => Record<string, unknown>;
  getNumGCs?: () => number;
  getGCTime?: () => number;
  getGCCPUTime?: () => number;
};

function formatRawHermesCounterValue(key: string, value: number | string): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return String(value);
  }
  const lower = key.toLowerCase();
  if (lower.includes('bytes') || lower.includes('size')) {
    return formatMemoryBytes(value);
  }
  if (lower.includes('time') && !lower.includes('num')) {
    // Hermes `js_gcTime` / `js_gcCPUTime` in `getInstrumentedStats()` are reported in seconds.
    return formatDurationMs(value * 1000);
  }
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

/**
 * Reads live Hermes runtime statistics from `globalThis.HermesInternal` (or an injected mock in tests).
 * Uses the real `getInstrumentedStats()` and `getRuntimeProperties()` APIs available in
 * React Native production Hermes builds.
 *
 * By default in production (`hermesOverride === undefined`), `includeRawCounters` is `false`
 * to avoid allocating ~50 formatted counter objects on every snapshot. Pass `{ includeRawCounters: true }`
 * when full raw counters are explicitly requested.
 */
export function readHermesMemorySnapshot(
  hermesOverride?: unknown,
  options?: { includeRawCounters?: boolean },
): HermesMemoryStats {
  const includeRawCounters =
    options?.includeRawCounters !== undefined
      ? options.includeRawCounters
      : hermesOverride !== undefined;

  const hermesObj = (
    hermesOverride !== undefined
      ? hermesOverride
      : (globalThis as { HermesInternal?: unknown }).HermesInternal
  ) as HermesInternalLike | null | undefined;

  if (!hermesObj || typeof hermesObj !== 'object') {
    return {
      available: false,
      ossReleaseVersion: null,
      build: null,
      gcName: null,
      bytecodeVersion: null,
      allocatedBytes: null,
      heapSizeBytes: null,
      externalBytes: null,
      vaSizeBytes: null,
      totalAllocatedBytes: null,
      heapUtilizationPct: null,
      numGCs: null,
      gcTimeMs: null,
      gcCpuTimeMs: null,
      rawCounterCount: 0,
      rawCounters: [],
    };
  }

  let stats: Record<string, unknown> = {};
  try {
    if (typeof hermesObj.getInstrumentedStats === 'function') {
      const raw = hermesObj.getInstrumentedStats();
      if (raw && typeof raw === 'object') {
        stats = raw;
      }
    }
  } catch {
    stats = {};
  }

  let props: Record<string, unknown> = {};
  try {
    if (typeof hermesObj.getRuntimeProperties === 'function') {
      const rawProps = hermesObj.getRuntimeProperties();
      if (rawProps && typeof rawProps === 'object') {
        props = rawProps;
      }
    }
  } catch {
    props = {};
  }

  const allocatedBytes = toNonNegativeNumber(stats.js_allocatedBytes);
  const heapSizeBytes = toNonNegativeNumber(stats.js_heapSize);
  const externalBytes = toNonNegativeNumber(stats.js_externalBytes);
  const vaSizeBytes = toNonNegativeNumber(stats.js_vaSize);
  const totalAllocatedBytes = toNonNegativeNumber(stats.js_totalAllocatedBytes);

  let numGCs = toNonNegativeNumber(stats.js_numGCs);
  if (numGCs === null && typeof hermesObj.getNumGCs === 'function') {
    try {
      numGCs = toNonNegativeNumber(hermesObj.getNumGCs());
    } catch {
      numGCs = null;
    }
  }

  // Hermes `getInstrumentedStats()` exposes `js_gcTime` and `js_gcCPUTime` in seconds;
  // direct getters `getGCTime()` / `getGCCPUTime()` report milliseconds.
  const gcTimeSec = toNonNegativeNumber(stats.js_gcTime);
  let gcTimeMs = gcTimeSec !== null ? gcTimeSec * 1000 : null;
  if (gcTimeMs === null && typeof hermesObj.getGCTime === 'function') {
    try {
      gcTimeMs = toNonNegativeNumber(hermesObj.getGCTime());
    } catch {
      gcTimeMs = null;
    }
  }

  const gcCpuTimeSec = toNonNegativeNumber(stats.js_gcCPUTime);
  let gcCpuTimeMs = gcCpuTimeSec !== null ? gcCpuTimeSec * 1000 : null;
  if (gcCpuTimeMs === null && typeof hermesObj.getGCCPUTime === 'function') {
    try {
      gcCpuTimeMs = toNonNegativeNumber(hermesObj.getGCCPUTime());
    } catch {
      gcCpuTimeMs = null;
    }
  }

  const heapUtilizationPct =
    allocatedBytes !== null && heapSizeBytes !== null && heapSizeBytes > 0
      ? Math.min(100, Number(((allocatedBytes / heapSizeBytes) * 100).toFixed(1)))
      : null;

  const rawCounters: RawHermesCounters = includeRawCounters
    ? Object.keys(stats)
        .sort()
        .flatMap((key): RawHermesCounter[] => {
          const rawVal = stats[key];
          if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
            return [{ key, name: key, value: formatRawHermesCounterValue(key, rawVal), rawValue: rawVal }];
          }
          if (typeof rawVal === 'string' && rawVal.length > 0) {
            return [{ key, name: key, value: rawVal, rawValue: rawVal }];
          }
          return [];
        })
    : [];

  return {
    available: true,
    ossReleaseVersion: toCleanString(props['OSS Release Version']),
    build: toCleanString(props.Build),
    gcName: toCleanString(props.GC),
    bytecodeVersion: toCleanString(props['Bytecode Version']),
    allocatedBytes,
    heapSizeBytes,
    externalBytes,
    vaSizeBytes,
    totalAllocatedBytes,
    heapUtilizationPct,
    numGCs,
    gcTimeMs,
    gcCpuTimeMs,
    rawCounterCount: rawCounters.length,
    rawCounters,
  };
}

// =============================================================================
// NATIVE OS MEMORY PARSER (iOS & ANDROID RNSentry + STORAGE FALLBACK)
// =============================================================================

export type FallbackStorageStats = {
  totalBytes: number | null;
  freeBytes: number | null;
  appStorageBytes?: number | null;
  appCacheBytes?: number | null;
  appDocumentsBytes?: number | null;
};

/**
 * Normalizes `RNSentry.fetchNativeDeviceContexts()` and `RNSentry.fetchNativeFrames()`
 * responses (plus optional `expo-file-system` storage fallback) into `NativeMemoryStats`.
 * Works uniformly for both iOS (Sentry Cocoa) and Android (Sentry Android) payloads.
 */
export function parseNativeDeviceContextsToMemorySnapshot(
  payload: unknown,
  framesPayload: unknown,
  platformOs: string,
  fallbackStorage?: FallbackStorageStats,
): NativeMemoryStats {
  const root = toRecord(payload);
  // Both iOS (`RNSentry.mm`) and Android (`InternalSentrySdk.serializeScope`) return `contexts`,
  // while older/custom scopes may nest under `context` or top-level keys.
  const contexts = toRecord(root?.contexts) ?? toRecord(root?.context) ?? root;
  const deviceCtx = toRecord(contexts?.device);
  const appCtx = toRecord(contexts?.app);
  const osCtx = toRecord(contexts?.os);
  const frames = toRecord(framesPayload);

  const appMemoryBytes = toPositiveNumber(appCtx?.app_memory);
  const deviceTotalRamBytes = toPositiveNumber(deviceCtx?.memory_size);
  const deviceFreeRamBytes = toNonNegativeNumber(deviceCtx?.free_memory);
  const deviceUsableRamBytes = toPositiveNumber(deviceCtx?.usable_memory);
  const lowMemory = toOptionalBoolean(deviceCtx?.low_memory);

  const deviceUsedRamBytes =
    deviceTotalRamBytes !== null && deviceFreeRamBytes !== null
      ? Math.max(0, deviceTotalRamBytes - deviceFreeRamBytes)
      : null;

  const deviceRamUsedPct =
    deviceTotalRamBytes !== null && deviceUsedRamBytes !== null && deviceTotalRamBytes > 0
      ? Math.min(100, Number(((deviceUsedRamBytes / deviceTotalRamBytes) * 100).toFixed(1)))
      : null;

  const appShareOfDeviceRamPct =
    deviceTotalRamBytes !== null && appMemoryBytes !== null && deviceTotalRamBytes > 0
      ? Math.min(100, Number(((appMemoryBytes / deviceTotalRamBytes) * 100).toFixed(1)))
      : null;

  const sentryStorageTotal = toPositiveNumber(deviceCtx?.storage_size);
  const sentryStorageFree = toNonNegativeNumber(deviceCtx?.free_storage);
  const storageTotalBytes = fallbackStorage?.totalBytes ?? sentryStorageTotal ?? null;
  const storageFreeBytes = fallbackStorage?.freeBytes ?? sentryStorageFree ?? null;
  const storageUsedBytes =
    storageTotalBytes !== null && storageFreeBytes !== null
      ? Math.max(0, storageTotalBytes - storageFreeBytes)
      : null;
  const storageUsedPct =
    storageTotalBytes !== null && storageUsedBytes !== null && storageTotalBytes > 0
      ? Math.min(100, Number(((storageUsedBytes / storageTotalBytes) * 100).toFixed(1)))
      : null;
  const appCacheBytes = toNonNegativeNumber(fallbackStorage?.appCacheBytes);
  const appDocumentsBytes = toNonNegativeNumber(fallbackStorage?.appDocumentsBytes);
  const explicitAppStorage = toNonNegativeNumber(fallbackStorage?.appStorageBytes);
  const appStorageBytes =
    explicitAppStorage !== null
      ? explicitAppStorage
      : appCacheBytes !== null || appDocumentsBytes !== null
        ? (appCacheBytes ?? 0) + (appDocumentsBytes ?? 0)
        : null;

  const rawBattery = toNonNegativeNumber(deviceCtx?.battery_level);
  const batteryLevel =
    rawBattery !== null ? Math.max(0, Math.min(100, Math.round(rawBattery))) : null;

  const totalFrames = toNonNegativeNumber(frames?.totalFrames);
  const slowFrames = toNonNegativeNumber(frames?.slowFrames);
  const frozenFrames = toNonNegativeNumber(frames?.frozenFrames);

  const hasSentryMemoryData =
    appMemoryBytes !== null ||
    deviceTotalRamBytes !== null ||
    deviceFreeRamBytes !== null ||
    deviceUsableRamBytes !== null ||
    deviceCtx !== null ||
    appCtx !== null;

  const hasStorageOnly =
    !hasSentryMemoryData && (storageTotalBytes !== null || storageFreeBytes !== null);

  const normalizedOs = platformOs.toLowerCase();
  const appMemoryLabel = hasSentryMemoryData
    ? normalizedOs === 'ios'
      ? 'iOS Physical Footprint (RNSentry)'
      : normalizedOs === 'android'
        ? 'Android Process Memory (RNSentry)'
        : 'Native Process Memory (RNSentry)'
    : hasStorageOnly
      ? 'Storage Only (RNSentry inactive)'
      : 'Unavailable (Native OS module inactive)';

  const deviceModel =
    toCleanString(deviceCtx?.model) ??
    toCleanString(deviceCtx?.model_id) ??
    toCleanString(deviceCtx?.family);
  const deviceBrand =
    toCleanString(deviceCtx?.brand) ?? toCleanString(deviceCtx?.manufacturer);

  return {
    appMemoryBytes,
    appPrivateMemoryBytes: null,
    appMemoryLabel,
    appShareOfDeviceRamPct,
    deviceTotalRamBytes,
    deviceUsedRamBytes,
    deviceFreeRamBytes,
    deviceUsableRamBytes,
    deviceRamUsedPct,
    lowMemory,
    storageFreeBytes,
    storageTotalBytes,
    storageUsedBytes,
    storageUsedPct,
    appStorageBytes,
    appCacheBytes,
    appDocumentsBytes,
    thermalState: toCleanString(deviceCtx?.thermal_state),
    batteryLevel,
    totalFrames,
    slowFrames,
    frozenFrames,
    deviceModel,
    deviceBrand,
    arch: toCleanString(deviceCtx?.arch),
    cpuCores: toPositiveNumber(deviceCtx?.processor_count),
    osName: toCleanString(osCtx?.name),
    osVersion: toCleanString(osCtx?.version),
    source: hasSentryMemoryData ? 'RNSentry' : hasStorageOnly ? 'storage-only' : 'unavailable',
  };
}

// =============================================================================
// HEALTH CLASSIFICATION (PURE)
// =============================================================================

/**
 * Computes continuous app-process RAM and Hermes JS heap health thresholds from
 * real observed device memory (`deviceUsableRamBytes` when reported, falling back
 * to `deviceTotalRamBytes`), clamped smoothly with zero step-cliffs across all RAM tiers.
 */
export function resolveAppMemoryHealthThresholds(
  deviceTotalRamBytes: number | null,
  deviceUsableRamBytes?: number | null,
): {
  moderateBytes: number;
  highBytes: number;
  hermesModerateBytes: number;
  hermesHighBytes: number;
} {
  const usableRam =
    typeof deviceUsableRamBytes === 'number' &&
    Number.isFinite(deviceUsableRamBytes) &&
    deviceUsableRamBytes > 0
      ? deviceUsableRamBytes
      : null;
  const totalRam =
    typeof deviceTotalRamBytes === 'number' &&
    Number.isFinite(deviceTotalRamBytes) &&
    deviceTotalRamBytes > 0
      ? deviceTotalRamBytes
      : null;
  const effectiveRamBytes = usableRam ?? totalRam;

  if (effectiveRamBytes === null) {
    return {
      moderateBytes: MODERATE_APP_MEMORY_BYTES,
      highBytes: HIGH_APP_MEMORY_BYTES,
      hermesModerateBytes: MODERATE_HERMES_ALLOC_BYTES,
      hermesHighBytes: HIGH_HERMES_ALLOC_BYTES,
    };
  }

  const moderateBytes = Math.min(
    MODERATE_APP_MEMORY_BYTES,
    Math.max(MIN_DYNAMIC_MODERATE_APP_MEMORY_BYTES, Math.round(effectiveRamBytes * 0.085)),
  );
  const highBytes = Math.min(
    HIGH_APP_MEMORY_BYTES,
    Math.max(MIN_DYNAMIC_HIGH_APP_MEMORY_BYTES, Math.round(effectiveRamBytes * 0.145)),
  );
  const hermesModerateBytes = Math.min(
    MODERATE_HERMES_ALLOC_BYTES,
    Math.max(MIN_DYNAMIC_MODERATE_HERMES_BYTES, Math.round(effectiveRamBytes * 0.021)),
  );
  const hermesHighBytes = Math.min(
    HIGH_HERMES_ALLOC_BYTES,
    Math.max(MIN_DYNAMIC_HIGH_HERMES_BYTES, Math.round(effectiveRamBytes * 0.039)),
  );
  return { moderateBytes, highBytes, hermesModerateBytes, hermesHighBytes };
}

/**
 * Classifies memory pressure into `'optimal' | 'moderate' | 'high'` strictly from
 * actual app process RAM, Hermes JS heap usage, and real OS low-memory signals.
 *
 * Intentionally ignores device-wide `deviceRamUsedPct` because iOS/Android keep
 * 90–98% of physical RAM occupied by OS file caches during completely healthy runs.
 */
export function resolveMemoryHealthStatus(input: {
  native: NativeMemoryStats;
  hermes: HermesMemoryStats;
  memoryWarningObserved: boolean;
}): { health: MemoryHealthLevel; healthSummary: string } {
  const { native, hermes, memoryWarningObserved } = input;
  const { moderateBytes, highBytes, hermesModerateBytes, hermesHighBytes } =
    resolveAppMemoryHealthThresholds(native.deviceTotalRamBytes, native.deviceUsableRamBytes);

  if (memoryWarningObserved || native.lowMemory === true) {
    return {
      health: 'high',
      healthSummary: 'OS low-memory pressure detected. Tap Optimize & Free Memory.',
    };
  }

  if (
    (native.appMemoryBytes !== null && native.appMemoryBytes >= highBytes) ||
    (hermes.allocatedBytes !== null && hermes.allocatedBytes >= hermesHighBytes)
  ) {
    return {
      health: 'high',
      healthSummary: 'High app memory usage detected. Consider trimming caches.',
    };
  }

  if (
    (native.appMemoryBytes !== null && native.appMemoryBytes >= moderateBytes) ||
    (hermes.allocatedBytes !== null && hermes.allocatedBytes >= hermesModerateBytes)
  ) {
    return {
      health: 'moderate',
      healthSummary: 'Moderate app memory usage. Caches are actively managed.',
    };
  }

  if (native.source !== 'RNSentry' && native.source !== 'procfs' && !hermes.available) {
    return {
      health: 'optimal',
      healthSummary: 'App memory is healthy (native OS memory probe unavailable).',
    };
  }

  return {
    health: 'optimal',
    healthSummary: 'App RAM and Hermes heap usage are healthy.',
  };
}

// =============================================================================
// ANDROID PROCFS PARSERS & FALLBACK ENRICHMENT (PURE & 100% OTA ABI-SAFE)
// =============================================================================

export type AndroidProcMemoryReading = {
  appMemoryBytes: number | null;
  appPrivateMemoryBytes?: number | null;
  sourceLabel: string | null;
  deviceTotalRamBytes?: number | null;
};

export type AndroidSmapsRollupStats = {
  /** Proportional Set Size (`Pss + SwapPss`) — exact Android `TOTAL PSS` reported by `dumpsys meminfo`. */
  pssBytes: number;
  /** Unique Set Size (`Private_Dirty + Private_Clean + SwapPss`) — strictly private app RAM, zero shared libs. */
  privateBytes: number | null;
};

function parseProcKbLine(text: string, fieldName: string): number | null {
  const match = new RegExp(`(?:^|\\r?\\n)${fieldName}:\\s*(\\d+)\\s*kB\\b`, 'i').exec(text);
  if (!match) {
    return null;
  }
  const kb = Number(match[1]);
  return Number.isFinite(kb) && kb >= 0 ? kb * 1024 : null;
}

/**
 * Parses Linux `/proc/self/smaps_rollup` (Android 10–16 / Linux 4.14+) and returns exact
 * kernel-aggregated `Pss + SwapPss` (Android's official `TOTAL PSS` matching `dumpsys meminfo`
 * and Android Settings -> Memory, without double-counting ~250–300 MB of shared Zygote/ART/WebView
 * system libraries) plus exact private `USS` (`Private_Dirty + Private_Clean + SwapPss`).
 */
export function parseAndroidProcSmapsRollup(
  smapsRollupText: string | null | undefined,
): AndroidSmapsRollupStats | null {
  if (typeof smapsRollupText !== 'string' || smapsRollupText.length === 0) {
    return null;
  }
  const pss = parseProcKbLine(smapsRollupText, 'Pss');
  if (pss === null || pss <= 0) {
    return null;
  }
  const swapPss = parseProcKbLine(smapsRollupText, 'SwapPss') ?? 0;
  const privateDirty = parseProcKbLine(smapsRollupText, 'Private_Dirty');
  const privateClean = parseProcKbLine(smapsRollupText, 'Private_Clean');
  const privateBytes =
    privateDirty !== null || privateClean !== null
      ? (privateDirty ?? 0) + (privateClean ?? 0) + swapPss
      : null;

  return {
    pssBytes: pss + swapPss,
    privateBytes: privateBytes !== null && privateBytes > 0 ? privateBytes : null,
  };
}

/**
 * Parses full Linux `/proc/self/smaps` (available on ALL Android 7–16 / Linux 2.6.14+ kernels,
 * used only when `/proc/self/smaps_rollup` is absent on Android 7–9) by summing every VMA's
 * `Pss:`, `SwapPss:`, `Private_Dirty:`, and `Private_Clean:` lines with zero regex overhead.
 */
export function parseAndroidProcSmapsFull(
  smapsText: string | null | undefined,
): AndroidSmapsRollupStats | null {
  if (typeof smapsText !== 'string' || smapsText.length === 0) {
    return null;
  }
  let pssKb = 0;
  let swapPssKb = 0;
  let privateDirtyKb = 0;
  let privateCleanKb = 0;
  let sawPss = false;
  let sawPrivate = false;

  let pos = 0;
  const len = smapsText.length;
  while (pos < len) {
    let lineEnd = smapsText.indexOf('\n', pos);
    if (lineEnd === -1) {
      lineEnd = len;
    }

    // Check prefixes directly at `pos` without slicing non-matching lines (~80k lines on Android 7-9).
    const firstChar = smapsText.charCodeAt(pos);
    if (firstChar === 80 /* 'P' */) {
      if (smapsText.startsWith('Pss:', pos)) {
        const kb = Number.parseInt(smapsText.slice(pos + 4, lineEnd), 10);
        if (Number.isFinite(kb) && kb >= 0) {
          pssKb += kb;
          sawPss = true;
        }
      } else if (smapsText.startsWith('Private_Dirty:', pos)) {
        const kb = Number.parseInt(smapsText.slice(pos + 14, lineEnd), 10);
        if (Number.isFinite(kb) && kb >= 0) {
          privateDirtyKb += kb;
          sawPrivate = true;
        }
      } else if (smapsText.startsWith('Private_Clean:', pos)) {
        const kb = Number.parseInt(smapsText.slice(pos + 14, lineEnd), 10);
        if (Number.isFinite(kb) && kb >= 0) {
          privateCleanKb += kb;
          sawPrivate = true;
        }
      }
    } else if (firstChar === 83 /* 'S' */ && smapsText.startsWith('SwapPss:', pos)) {
      const kb = Number.parseInt(smapsText.slice(pos + 8, lineEnd), 10);
      if (Number.isFinite(kb) && kb >= 0) {
        swapPssKb += kb;
      }
    }

    pos = lineEnd + 1;
  }

  const totalPssBytes = (pssKb + swapPssKb) * 1024;
  if (!sawPss || totalPssBytes <= 0) {
    return null;
  }
  const privateBytes = sawPrivate ? (privateDirtyKb + privateCleanKb + swapPssKb) * 1024 : null;
  return {
    pssBytes: totalPssBytes,
    privateBytes: privateBytes !== null && privateBytes > 0 ? privateBytes : null,
  };
}

/**
 * Parses Linux `/proc/self/status` and returns private anonymous memory (`RssAnon + VmSwap`)
 * in bytes, strictly excluding `RssFile` (~250–300 MB of shared Android framework/Zygote/WebView
 * read-only library mappings that inflate raw `VmRSS` and fluctuate with OS page-cache activity).
 */
export function parseAndroidProcStatusPrivateAnonBytes(
  procStatusText: string | null | undefined,
): number | null {
  if (typeof procStatusText !== 'string' || procStatusText.length === 0) {
    return null;
  }
  const rssAnon = parseProcKbLine(procStatusText, 'RssAnon');
  if (rssAnon === null || rssAnon <= 0) {
    return null;
  }
  const vmSwap = parseProcKbLine(procStatusText, 'VmSwap') ?? 0;
  return rssAnon + vmSwap;
}

/**
 * Parses Linux `/proc/self/status` text and returns `VmRSS` in bytes, or `null` if absent.
 * Kept exported for diagnostic parity; runtime Android reporting prefers `/proc/self/smaps_rollup`
 * (`Pss + SwapPss`) and `RssAnon + VmSwap` so shared Android OS libraries are never double-counted.
 */
export function parseAndroidProcStatusVmRssBytes(
  procStatusText: string | null | undefined,
): number | null {
  if (typeof procStatusText !== 'string' || procStatusText.length === 0) {
    return null;
  }
  const rss = parseProcKbLine(procStatusText, 'VmRSS');
  return rss !== null && rss > 0 ? rss : null;
}

const DEFAULT_PAGE_SIZE_BYTES = 4096;
const SUPPORTED_KERNEL_PAGE_SIZES_BYTES = [4096, 16384, 65536] as const;
let observedAndroidKernelPageSizeBytes: number | null = null;
let androidKernelPageSizeSyncAttempted = false;
let androidKernelPageSizeMeasured = false;
let androidKernelPageSizeProbePromise: Promise<number> | null = null;

/**
 * Computes the actual OS kernel page size in bytes by comparing `/proc/self/status`
 * (`VmRSS: <kb> kB`) with `/proc/self/statm` (`<size> <resident> ...` in pages)
 * and snapping to the nearest supported power-of-two kernel page size in `[4096, 65536]`
 * (`4096`, `16384`, `65536`). Works accurately on 4 KB, 16 KB, and 64 KB kernels across
 * every Android/Linux version without API-level heuristics.
 */
export function parseKernelPageSizeFromStatusAndStatm(
  statusText: string | null | undefined,
  statmText: string | null | undefined,
): number | null {
  const vmRssBytes = parseAndroidProcStatusVmRssBytes(statusText);
  if (vmRssBytes === null || vmRssBytes <= 0) {
    return null;
  }
  if (typeof statmText !== 'string' || statmText.length === 0) {
    return null;
  }
  const parts = statmText.trim().split(/\s+/);
  if (parts.length < 2) {
    return null;
  }
  const residentPages = Number(parts[1]);
  if (!Number.isFinite(residentPages) || residentPages <= 0) {
    return null;
  }

  const rawPage = vmRssBytes / residentPages;
  if (!Number.isFinite(rawPage) || rawPage < 2048 || rawPage > 131072) {
    return null;
  }

  const rawLog2 = Math.log2(rawPage);
  let bestCandidate: number = SUPPORTED_KERNEL_PAGE_SIZES_BYTES[0];
  let bestDistance = Math.abs(rawLog2 - Math.log2(bestCandidate));
  for (let i = 1; i < SUPPORTED_KERNEL_PAGE_SIZES_BYTES.length; i += 1) {
    const candidate = SUPPORTED_KERNEL_PAGE_SIZES_BYTES[i];
    const distance = Math.abs(rawLog2 - Math.log2(candidate));
    if (distance < bestDistance) {
      bestDistance = distance;
      bestCandidate = candidate;
    }
  }
  return bestCandidate;
}

/**
 * Parses `KernelPageSize: N kB` from Linux `/proc/self/smaps` text when present.
 */
export function parseAndroidProcSmapsKernelPageSizeBytes(
  smapsText: string | null | undefined,
): number | null {
  if (typeof smapsText !== 'string' || smapsText.length === 0) {
    return null;
  }
  const bytes = parseProcKbLine(smapsText, 'KernelPageSize');
  return bytes !== null && bytes >= DEFAULT_PAGE_SIZE_BYTES ? bytes : null;
}

function tryMeasureAndroidKernelPageSizeBytesSync(): number | null {
  if (observedAndroidKernelPageSizeBytes !== null && observedAndroidKernelPageSizeBytes > 0) {
    return observedAndroidKernelPageSizeBytes;
  }
  if (androidKernelPageSizeSyncAttempted) {
    return null;
  }
  const rn = loadReactNative();
  if (rn?.Platform?.OS?.toLowerCase() !== 'android') {
    return null;
  }
  androidKernelPageSizeSyncAttempted = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsModern = require('expo-file-system') as {
      File?: new (uri: string) => { textSync?: () => string };
    };
    if (typeof fsModern?.File === 'function') {
      const statusFile = new fsModern.File('file:///proc/self/status');
      const statmFile = new fsModern.File('file:///proc/self/statm');
      if (typeof statusFile?.textSync === 'function' && typeof statmFile?.textSync === 'function') {
        const measured = parseKernelPageSizeFromStatusAndStatm(
          statusFile.textSync(),
          statmFile.textSync(),
        );
        if (measured !== null) {
          observedAndroidKernelPageSizeBytes = measured;
          androidKernelPageSizeMeasured = true;
          return measured;
        }
      }
    }
  } catch {
    // Fall back cleanly to async measurement or 4096 B default when sync procfs is unavailable.
  }
  return null;
}

/**
 * Lazily measures the actual Android kernel page size once per session by reading
 * `/proc/self/status` + `/proc/self/statm` (falling back to `KernelPageSize:` from
 * `/proc/self/smaps`, or `4096` if procfs measurement is unavailable).
 */
export async function measureAndroidKernelPageSizeBytes(): Promise<number> {
  if (observedAndroidKernelPageSizeBytes !== null && observedAndroidKernelPageSizeBytes > 0) {
    return observedAndroidKernelPageSizeBytes;
  }
  const syncMeasured = tryMeasureAndroidKernelPageSizeBytesSync();
  if (syncMeasured !== null) {
    return syncMeasured;
  }
  if (androidKernelPageSizeMeasured) {
    return DEFAULT_PAGE_SIZE_BYTES;
  }
  if (androidKernelPageSizeProbePromise) {
    return androidKernelPageSizeProbePromise;
  }
  const rn = loadReactNative();
  if (rn?.Platform?.OS?.toLowerCase() !== 'android') {
    return DEFAULT_PAGE_SIZE_BYTES;
  }

  androidKernelPageSizeProbePromise = (async () => {
    try {
      const [statusText, statmText] = await Promise.all([
        readAndroidProcFileText('file:///proc/self/status'),
        readAndroidProcFileText('file:///proc/self/statm'),
      ]);
      const measured = parseKernelPageSizeFromStatusAndStatm(statusText, statmText);
      if (measured !== null) {
        observedAndroidKernelPageSizeBytes = measured;
        return measured;
      }

      const smapsText = await readAndroidProcFileText('file:///proc/self/smaps', 900);
      const smapsPageSize = parseAndroidProcSmapsKernelPageSizeBytes(smapsText);
      if (smapsPageSize !== null) {
        observedAndroidKernelPageSizeBytes = smapsPageSize;
        return smapsPageSize;
      }
    } catch {
      // Ignore procfs access errors and fall back safely to 4096 B.
    } finally {
      androidKernelPageSizeMeasured = true;
      androidKernelPageSizeProbePromise = null;
    }
    return observedAndroidKernelPageSizeBytes ?? DEFAULT_PAGE_SIZE_BYTES;
  })();

  return androidKernelPageSizeProbePromise;
}

/**
 * Resolves the kernel page size in bytes for `/proc/self/statm` page-count conversion
 * strictly from measured kernel telemetry (`observedAndroidKernelPageSizeBytes` or explicit
 * override), falling back to `4096` only when kernel measurement is unavailable.
 */
export function resolveDefaultPageSizeBytes(runtimeOverride?: {
  os?: string;
  apiLevel?: number | null;
  kernelPageSizeBytes?: number | null;
}): number {
  const explicitKernel = runtimeOverride?.kernelPageSizeBytes;
  if (typeof explicitKernel === 'number' && Number.isFinite(explicitKernel) && explicitKernel > 0) {
    return explicitKernel;
  }
  if (
    runtimeOverride === undefined &&
    observedAndroidKernelPageSizeBytes !== null &&
    observedAndroidKernelPageSizeBytes > 0
  ) {
    return observedAndroidKernelPageSizeBytes;
  }
  if (runtimeOverride === undefined) {
    const measured = tryMeasureAndroidKernelPageSizeBytesSync();
    if (measured !== null) {
      return measured;
    }
  }
  return DEFAULT_PAGE_SIZE_BYTES;
}

/**
 * Parses Linux `/proc/self/statm` (`<size> <resident> <shared> ...` in pages) and
 * returns resident physical memory in bytes, or `null` if unparseable.
 */
export function parseAndroidProcStatmRssBytes(
  procStatmText: string | null | undefined,
  pageSizeBytes?: number,
): number | null {
  if (typeof procStatmText !== 'string' || procStatmText.length === 0) {
    return null;
  }
  const parts = procStatmText.trim().split(/\s+/);
  if (parts.length < 2) {
    return null;
  }
  const resolvedPageSizeBytes =
    pageSizeBytes !== undefined ? pageSizeBytes : resolveDefaultPageSizeBytes();
  const residentPages = Number(parts[1]);
  return Number.isFinite(residentPages) && residentPages > 0 && resolvedPageSizeBytes > 0
    ? residentPages * resolvedPageSizeBytes
    : null;
}

/**
 * Parses Linux `/proc/meminfo` text and returns `MemTotal` in bytes, or `null` if absent.
 */
export function parseAndroidProcMemInfoTotalBytes(
  procMemInfoText: string | null | undefined,
): number | null {
  if (typeof procMemInfoText !== 'string' || procMemInfoText.length === 0) {
    return null;
  }
  const memTotal = parseProcKbLine(procMemInfoText, 'MemTotal');
  return memTotal !== null && memTotal > 0 ? memTotal : null;
}

/**
 * Enriches an Android `NativeMemoryStats` snapshot when Sentry Android omitted
 * `contexts.app.app_memory` (standard behavior in `@sentry/react-native ~8.28.0`).
 * Priority order (strictly real OS kernel metrics — NEVER fabricated or substituted with JS heap):
 *   1. Existing `native.appMemoryBytes` (if already reported by native OS/RNSentry).
 *   2. Exact kernel `PSS` (`Pss + SwapPss`) from `/proc/self/smaps_rollup` (Android 10–16)
 *      or `/proc/self/smaps` (Android 7–9), or private `RssAnon + VmSwap` from `/proc/self/status`.
 */
export function applyAndroidProcessMemoryFallback(
  native: NativeMemoryStats,
  platformOs: string,
  procReading: AndroidProcMemoryReading | null,
): NativeMemoryStats {
  if (platformOs.toLowerCase() !== 'android') {
    return native;
  }

  const resolvedDeviceTotalRamBytes =
    native.deviceTotalRamBytes ?? toPositiveNumber(procReading?.deviceTotalRamBytes) ?? null;

  if (native.appMemoryBytes !== null && native.appMemoryBytes > 0) {
    const sharePct =
      native.appShareOfDeviceRamPct ??
      (resolvedDeviceTotalRamBytes !== null && resolvedDeviceTotalRamBytes > 0
        ? Math.min(100, Number(((native.appMemoryBytes / resolvedDeviceTotalRamBytes) * 100).toFixed(1)))
        : null);
    return {
      ...native,
      appPrivateMemoryBytes:
        native.appPrivateMemoryBytes ?? toPositiveNumber(procReading?.appPrivateMemoryBytes) ?? null,
      deviceTotalRamBytes: resolvedDeviceTotalRamBytes,
      appShareOfDeviceRamPct: sharePct,
    };
  }

  const procBytes = toPositiveNumber(procReading?.appMemoryBytes);
  if (procBytes !== null) {
    const appShareOfDeviceRamPct =
      resolvedDeviceTotalRamBytes !== null && resolvedDeviceTotalRamBytes > 0
        ? Math.min(100, Number(((procBytes / resolvedDeviceTotalRamBytes) * 100).toFixed(1)))
        : null;
    return {
      ...native,
      appMemoryBytes: procBytes,
      appPrivateMemoryBytes: toPositiveNumber(procReading?.appPrivateMemoryBytes) ?? null,
      appMemoryLabel: procReading?.sourceLabel || 'Android Process PSS (/proc/self/smaps_rollup)',
      deviceTotalRamBytes: resolvedDeviceTotalRamBytes,
      appShareOfDeviceRamPct,
      source: native.source === 'RNSentry' ? 'RNSentry' : 'procfs',
    };
  }

  return {
    ...native,
    deviceTotalRamBytes: resolvedDeviceTotalRamBytes,
  };
}

// =============================================================================
// NODE-SAFE STATIC-LITERAL LAZY LOADERS (METRO COMPATIBLE)
// =============================================================================

type MinimalRN = {
  Platform?: { OS?: string; Version?: string | number };
  TurboModuleRegistry?: { get?: (name: string) => unknown };
  NativeModules?: Record<string, unknown>;
};

type RNSentryNativeModule = {
  fetchNativeDeviceContexts?: () => Promise<unknown>;
  fetchNativeFrames?: () => Promise<unknown>;
};

function loadReactNative(): MinimalRN | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('react-native') as MinimalRN;
  } catch {
    return null;
  }
}

function loadExpoApplication(): {
  nativeApplicationVersion?: string | null;
  nativeBuildVersion?: string | null;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-application') as {
      nativeApplicationVersion?: string | null;
      nativeBuildVersion?: string | null;
    };
  } catch {
    return null;
  }
}

// Cached app sandbox directory sizes (Cache + Documents) so 5s live polls don't walk disk repeatedly.
const APP_STORAGE_CACHE_TTL_MS = 15_000;
let cachedAppStorageSizes: {
  measuredAtMs: number;
  appStorageBytes: number | null;
  appCacheBytes: number | null;
  appDocumentsBytes: number | null;
} | null = null;

type ExpoDirectoryLike = {
  uri?: string;
  exists?: boolean;
  size?: number | null;
  parentDirectory?: ExpoDirectoryLike;
};

type ExpoDirectoryConstructor = new (...uris: (string | ExpoDirectoryLike)[]) => ExpoDirectoryLike;

function sumDistinctDirectorySizes(
  dirs: Array<ExpoDirectoryLike | null | undefined>,
  seenUris: Set<string>,
): number | null {
  let total = 0;
  let measuredAny = false;
  for (const dir of dirs) {
    if (!dir) continue;
    const key = typeof dir.uri === 'string' ? dir.uri.replace(/\/+$/, '') : '';
    if (key.length > 0) {
      if (seenUris.has(key)) continue;
      seenUris.add(key);
    }
    try {
      if (dir.exists === false) {
        continue;
      }
      const size = toNonNegativeNumber(dir.size);
      if (size !== null) {
        total += size;
        measuredAny = true;
      }
    } catch {
      // Directory may not exist yet or be inaccessible on a specific OS build; skip cleanly.
    }
  }
  return measuredAny ? total : null;
}

function safeChildDirectory(
  DirectoryCtor: ExpoDirectoryConstructor | undefined,
  parent: ExpoDirectoryLike | null | undefined,
  ...segments: string[]
): ExpoDirectoryLike | null {
  if (!DirectoryCtor || !parent) return null;
  try {
    return new DirectoryCtor(parent, ...segments);
  } catch {
    return null;
  }
}

/**
 * Measures the app's real on-device ROM usage across ALL owned sandbox data and cache folders:
 * - Android: `files/`, `databases/` (AsyncStorage RKStorage SQLite), `shared_prefs/`,
 *   `app_webview/` (Chromium WebView storage), `no_backup/`, plus `cache/` & `code_cache/`
 *   (strictly skipping symlinks such as `lib`).
 * - iOS: `Documents/`, `Library/Application Support/` (AsyncStorage, Expo OTA bundles, Sentry),
 *   `Library/WebKit/`, `Library/Preferences/`, plus `Library/Caches/` & `tmp/`.
 */
function readAppSandboxDirectorySizes(
  platformOs: string,
  forceRefresh = false,
): {
  appStorageBytes: number | null;
  appCacheBytes: number | null;
  appDocumentsBytes: number | null;
} {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedAppStorageSizes &&
    now - cachedAppStorageSizes.measuredAtMs < APP_STORAGE_CACHE_TTL_MS
  ) {
    return {
      appStorageBytes: cachedAppStorageSizes.appStorageBytes,
      appCacheBytes: cachedAppStorageSizes.appCacheBytes,
      appDocumentsBytes: cachedAppStorageSizes.appDocumentsBytes,
    };
  }

  let appCacheBytes: number | null = null;
  let appDocumentsBytes: number | null = null;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsModern = require('expo-file-system') as {
      Directory?: ExpoDirectoryConstructor;
      Paths?: {
        cache?: ExpoDirectoryLike;
        document?: ExpoDirectoryLike;
      };
    };
    const DirectoryCtor = fsModern?.Directory;
    const cacheDir = fsModern?.Paths?.cache ?? null;
    const docDir = fsModern?.Paths?.document ?? null;
    let sandboxRoot: ExpoDirectoryLike | null = null;
    try {
      sandboxRoot = docDir?.parentDirectory ?? null;
    } catch {
      sandboxRoot = null;
    }

    const seenUris = new Set<string>();
    const normalizedOs = platformOs.toLowerCase();

    if (normalizedOs === 'android') {
      appDocumentsBytes = sumDistinctDirectorySizes(
        [
          docDir,
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'databases'),
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'shared_prefs'),
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'app_webview'),
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'no_backup'),
        ],
        seenUris,
      );
      appCacheBytes = sumDistinctDirectorySizes(
        [cacheDir, safeChildDirectory(DirectoryCtor, sandboxRoot, 'code_cache')],
        seenUris,
      );
    } else if (normalizedOs === 'ios') {
      appDocumentsBytes = sumDistinctDirectorySizes(
        [
          docDir,
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'Library', 'Application Support'),
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'Library', 'WebKit'),
          safeChildDirectory(DirectoryCtor, sandboxRoot, 'Library', 'Preferences'),
        ],
        seenUris,
      );
      appCacheBytes = sumDistinctDirectorySizes(
        [cacheDir, safeChildDirectory(DirectoryCtor, sandboxRoot, 'tmp')],
        seenUris,
      );
    } else {
      appDocumentsBytes = sumDistinctDirectorySizes([docDir], seenUris);
      appCacheBytes = sumDistinctDirectorySizes([cacheDir], seenUris);
    }
  } catch {
    // Sandbox directory walking unavailable in Node tests or unsupported runtimes.
  }

  const appStorageBytes =
    appCacheBytes !== null || appDocumentsBytes !== null
      ? (appCacheBytes ?? 0) + (appDocumentsBytes ?? 0)
      : null;

  cachedAppStorageSizes = {
    measuredAtMs: now,
    appStorageBytes,
    appCacheBytes,
    appDocumentsBytes,
  };

  return { appStorageBytes, appCacheBytes, appDocumentsBytes };
}

async function readFallbackDiskStorage(
  platformOs: string,
  forceRefresh = false,
): Promise<FallbackStorageStats> {
  const appDirs = readAppSandboxDirectorySizes(platformOs, forceRefresh);

  // Prefer Expo SDK 54+ (`expo-file-system`) synchronous `Paths.totalDiskSpace` / `availableDiskSpace`.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsModern = require('expo-file-system') as {
      Paths?: { totalDiskSpace?: number; availableDiskSpace?: number };
    };
    const total = toPositiveNumber(fsModern?.Paths?.totalDiskSpace);
    const free = toNonNegativeNumber(fsModern?.Paths?.availableDiskSpace);
    if (total !== null || free !== null) {
      return {
        totalBytes: total,
        freeBytes: free,
        ...appDirs,
      };
    }
  } catch {
    // Fall through to legacy helper.
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsLegacy = require('expo-file-system/legacy') as {
      getTotalDiskCapacityAsync?: () => Promise<number>;
      getFreeDiskStorageAsync?: () => Promise<number>;
    };
    const [totalRaw, freeRaw] = await Promise.all([
      typeof fsLegacy?.getTotalDiskCapacityAsync === 'function'
        ? withTimeout(fsLegacy.getTotalDiskCapacityAsync(), NATIVE_PROBE_TIMEOUT_MS, -1)
        : Promise.resolve(-1),
      typeof fsLegacy?.getFreeDiskStorageAsync === 'function'
        ? withTimeout(fsLegacy.getFreeDiskStorageAsync(), NATIVE_PROBE_TIMEOUT_MS, -1)
        : Promise.resolve(-1),
    ]);
    return {
      totalBytes: toPositiveNumber(totalRaw),
      freeBytes: toNonNegativeNumber(freeRaw),
      ...appDirs,
    };
  } catch {
    return {
      totalBytes: null,
      freeBytes: null,
      ...appDirs,
    };
  }
}

function getRNSentryNativeModule(rn: MinimalRN | null): RNSentryNativeModule | null {
  if (!rn) return null;
  try {
    const turbo = rn.TurboModuleRegistry?.get?.('RNSentry');
    if (turbo && typeof turbo === 'object') {
      return turbo as RNSentryNativeModule;
    }
  } catch {
    // Fall through to legacy NativeModules bridge lookup.
  }
  try {
    const legacy = rn.NativeModules?.RNSentry;
    if (legacy && typeof legacy === 'object') {
      return legacy as RNSentryNativeModule;
    }
  } catch {
    // Ignore bridge lookup errors.
  }
  return null;
}

async function readAndroidProcFileText(
  fileUri: string,
  timeoutMs = NATIVE_PROBE_TIMEOUT_MS,
): Promise<string | null> {
  // Prefer modern `expo-file-system` File.text() (runs off JS thread on Dispatchers.IO, no deprecation warnings).
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsModern = require('expo-file-system') as {
      File?: new (uri: string) => { text?: () => Promise<string> };
    };
    if (typeof fsModern?.File === 'function') {
      const file = new fsModern.File(fileUri);
      if (typeof file?.text === 'function') {
        const text = await withTimeout(Promise.resolve(file.text()), timeoutMs, '');
        if (typeof text === 'string' && text.length > 0) {
          return text;
        }
      }
    }
  } catch {
    // Fall through to legacy `readAsStringAsync`.
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fsLegacy = require('expo-file-system/legacy') as {
      readAsStringAsync?: (uri: string) => Promise<string>;
    };
    if (typeof fsLegacy?.readAsStringAsync === 'function') {
      const text = await withTimeout(
        Promise.resolve(fsLegacy.readAsStringAsync(fileUri)),
        timeoutMs,
        '',
      );
      if (typeof text === 'string' && text.length > 0) {
        return text;
      }
    }
  } catch {
    // Procfs unavailable or blocked by ROM policy.
  }

  return null;
}

async function readAndroidProcMemoryReading(
  needsTotalRam: boolean,
): Promise<AndroidProcMemoryReading | null> {
  let appMemoryBytes: number | null = null;
  let appPrivateMemoryBytes: number | null = null;
  let sourceLabel: string | null = null;

  // Priority 1: `/proc/self/smaps_rollup` (Android 10-16 / Linux 4.14+).
  // Reports exact kernel `Pss + SwapPss` (same `TOTAL PSS` as `adb shell dumpsys meminfo` and
  // Android Settings -> Memory) plus `Private_Dirty + Private_Clean + SwapPss` (USS), avoiding
  // the ~250-300 MB shared OS library (`RssFile`) over-reporting and random fluctuations of `VmRSS`.
  const smapsRollupText = await readAndroidProcFileText('file:///proc/self/smaps_rollup');
  const smapsRollup = parseAndroidProcSmapsRollup(smapsRollupText);
  if (smapsRollup !== null) {
    appMemoryBytes = smapsRollup.pssBytes;
    appPrivateMemoryBytes = smapsRollup.privateBytes;
    sourceLabel = 'Android Process PSS (/proc/self/smaps_rollup)';
  } else {
    // Priority 2 (Android 7-9 / Linux 2.6.14-4.13 where `smaps_rollup` does not exist):
    // sum exact `Pss + SwapPss` and `Private_Dirty + Private_Clean` directly from `/proc/self/smaps`.
    const smapsFullText = await readAndroidProcFileText('file:///proc/self/smaps', 900);
    const kernelPageSize = parseAndroidProcSmapsKernelPageSizeBytes(smapsFullText);
    if (kernelPageSize !== null) {
      observedAndroidKernelPageSizeBytes = kernelPageSize;
    }
    const smapsFull = parseAndroidProcSmapsFull(smapsFullText);
    if (smapsFull !== null) {
      appMemoryBytes = smapsFull.pssBytes;
      appPrivateMemoryBytes = smapsFull.privateBytes;
      sourceLabel = 'Android Process PSS (/proc/self/smaps)';
    } else {
      // Priority 3 (if custom ROM restricts smaps*): private anonymous RAM (`RssAnon + VmSwap`)
      // from `/proc/self/status`, strictly excluding shared OS `RssFile` library mappings.
      const statusText = await readAndroidProcFileText('file:///proc/self/status');
      const privateAnonBytes = parseAndroidProcStatusPrivateAnonBytes(statusText);
      if (privateAnonBytes !== null) {
        appMemoryBytes = privateAnonBytes;
        appPrivateMemoryBytes = privateAnonBytes;
        sourceLabel = 'Android Private RAM (/proc/self/status)';
      }
    }
  }

  let deviceTotalRamBytes: number | null = null;
  if (needsTotalRam) {
    const memInfoText = await readAndroidProcFileText('file:///proc/meminfo');
    deviceTotalRamBytes = parseAndroidProcMemInfoTotalBytes(memInfoText);
  }

  if (appMemoryBytes === null && deviceTotalRamBytes === null) {
    return null;
  }

  return {
    appMemoryBytes,
    appPrivateMemoryBytes,
    sourceLabel,
    deviceTotalRamBytes,
  };
}

// Single-flight native RNSentry device-contexts promise so concurrent callers or timed-out
// probes never stack overlapping blocks on iOS `dispatch_get_main_queue()`.
let inFlightNativeDeviceContextsPromise: Promise<unknown> | null = null;

function fetchNativeDeviceContextsSingleFlight(
  rnSentry: RNSentryNativeModule | null,
): Promise<unknown> {
  if (typeof rnSentry?.fetchNativeDeviceContexts !== 'function') {
    return Promise.resolve(null);
  }
  if (!inFlightNativeDeviceContextsPromise) {
    let rawPromise: Promise<unknown>;
    try {
      rawPromise = Promise.resolve(rnSentry.fetchNativeDeviceContexts());
    } catch {
      return Promise.resolve(null);
    }
    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    const trackedPromise = rawPromise
      .catch(() => null)
      .finally(() => {
        if (releaseTimer !== null) {
          clearTimeout(releaseTimer);
          releaseTimer = null;
        }
        if (inFlightNativeDeviceContextsPromise === trackedPromise) {
          inFlightNativeDeviceContextsPromise = null;
        }
      });
    releaseTimer = setTimeout(() => {
      releaseTimer = null;
      if (inFlightNativeDeviceContextsPromise === trackedPromise) {
        inFlightNativeDeviceContextsPromise = null;
      }
    }, NATIVE_PROBE_TIMEOUT_MS + 1000);
    inFlightNativeDeviceContextsPromise = trackedPromise;
  }
  return withTimeout(inFlightNativeDeviceContextsPromise, NATIVE_PROBE_TIMEOUT_MS, null);
}

// Cached static native device/OS metadata so Android 2s live ticks skip Sentry scope serialization.
type CachedStaticNativeMeta = {
  deviceTotalRamBytes: number | null;
  lowMemory: boolean | null;
  deviceModel: string | null;
  deviceBrand: string | null;
  arch: string | null;
  cpuCores: number | null;
  osName: string | null;
  osVersion: string | null;
  source: NativeMemoryStats['source'];
};

let cachedStaticNativeMeta: CachedStaticNativeMeta | null = null;

function mergePreservedStorageFields(
  current: NativeMemoryStats,
  previous: NativeMemoryStats | null | undefined,
): NativeMemoryStats {
  if (!previous) {
    return current;
  }
  const storageTotalBytes = current.storageTotalBytes ?? previous.storageTotalBytes;
  const storageFreeBytes = current.storageFreeBytes ?? previous.storageFreeBytes;
  const storageUsedBytes =
    current.storageUsedBytes ??
    (storageTotalBytes !== null && storageFreeBytes !== null
      ? Math.max(0, storageTotalBytes - storageFreeBytes)
      : previous.storageUsedBytes);
  const storageUsedPct =
    current.storageUsedPct ??
    (storageTotalBytes !== null && storageUsedBytes !== null && storageTotalBytes > 0
      ? Math.min(100, Number(((storageUsedBytes / storageTotalBytes) * 100).toFixed(1)))
      : previous.storageUsedPct);

  return {
    ...current,
    storageTotalBytes,
    storageFreeBytes,
    storageUsedBytes,
    storageUsedPct,
    appStorageBytes: current.appStorageBytes ?? previous.appStorageBytes,
    appCacheBytes: current.appCacheBytes ?? previous.appCacheBytes,
    appDocumentsBytes: current.appDocumentsBytes ?? previous.appDocumentsBytes,
  };
}

async function probeNativeOsMemory(
  platformOs: string,
  rn: MinimalRN | null,
  options?: {
    includeFrames?: boolean;
    includeStorage?: boolean;
    forceRefreshStorage?: boolean;
    liveRamOnly?: boolean;
    preserveLastStorage?: boolean;
  },
): Promise<NativeMemoryStats> {
  const includeFrames = options?.includeFrames === true;
  const includeStorage = options?.includeStorage === true;
  const forceRefreshStorage = options?.forceRefreshStorage === true;
  const liveRamOnly = options?.liveRamOnly === true;
  const preserveLastStorage = options?.preserveLastStorage === true;
  const normalizedOs = platformOs.toLowerCase();
  const previousNative = lastCollectedDiagnosticsSnapshot?.native ?? null;

  // Fast Android live-RAM path: read live Linux kernel PSS/USS directly from
  // `/proc/self/smaps_rollup` (off JS thread on Dispatchers.IO) without re-serializing
  // Sentry's scope HashMaps every 2 seconds or synchronously walking sandbox directories.
  if (liveRamOnly && normalizedOs === 'android') {
    const knownTotalRam =
      cachedStaticNativeMeta?.deviceTotalRamBytes ??
      getObservedTotalDeviceRamBytes() ??
      previousNative?.deviceTotalRamBytes ??
      null;
    const [procReading, fallbackStorage] = await Promise.all([
      readAndroidProcMemoryReading(knownTotalRam === null),
      includeStorage
        ? readFallbackDiskStorage(platformOs, forceRefreshStorage)
        : Promise.resolve(undefined),
    ]);
    if (procReading && procReading.appMemoryBytes !== null && procReading.appMemoryBytes > 0) {
      const base = parseNativeDeviceContextsToMemorySnapshot(
        null,
        null,
        platformOs,
        fallbackStorage,
      );
      const seededBase: NativeMemoryStats = {
        ...base,
        deviceTotalRamBytes: knownTotalRam,
        lowMemory: cachedStaticNativeMeta?.lowMemory ?? previousNative?.lowMemory ?? null,
        deviceModel: cachedStaticNativeMeta?.deviceModel ?? previousNative?.deviceModel ?? null,
        deviceBrand: cachedStaticNativeMeta?.deviceBrand ?? previousNative?.deviceBrand ?? null,
        arch: cachedStaticNativeMeta?.arch ?? previousNative?.arch ?? null,
        cpuCores: cachedStaticNativeMeta?.cpuCores ?? previousNative?.cpuCores ?? null,
        osName: cachedStaticNativeMeta?.osName ?? previousNative?.osName ?? 'Android',
        osVersion: cachedStaticNativeMeta?.osVersion ?? previousNative?.osVersion ?? null,
        source: cachedStaticNativeMeta?.source === 'RNSentry' ? 'RNSentry' : 'procfs',
      };
      let liveParsed = applyAndroidProcessMemoryFallback(seededBase, platformOs, procReading);
      if (
        getObservedTotalDeviceRamBytes() === null &&
        liveParsed.deviceTotalRamBytes !== null &&
        liveParsed.deviceTotalRamBytes > 0
      ) {
        reportObservedTotalDeviceRamBytes(liveParsed.deviceTotalRamBytes);
      }
      if (preserveLastStorage && !includeStorage) {
        liveParsed = mergePreservedStorageFields(liveParsed, previousNative);
      }
      return liveParsed;
    }
  }

  const rnSentry = getRNSentryNativeModule(rn);
  const contextsPromise = fetchNativeDeviceContextsSingleFlight(rnSentry);
  const framesPromise =
    includeFrames && typeof rnSentry?.fetchNativeFrames === 'function'
      ? withTimeout(Promise.resolve(rnSentry.fetchNativeFrames()), NATIVE_PROBE_TIMEOUT_MS, null)
      : Promise.resolve(null);
  const storagePromise: Promise<FallbackStorageStats | undefined> = includeStorage
    ? readFallbackDiskStorage(platformOs, forceRefreshStorage)
    : Promise.resolve(undefined);

  const [contextsPayload, framesPayload, fallbackStorage] = await Promise.all([
    contextsPromise,
    framesPromise,
    storagePromise,
  ]);

  let parsed = parseNativeDeviceContextsToMemorySnapshot(
    contextsPayload,
    framesPayload,
    platformOs,
    fallbackStorage,
  );

  // Sentry Android (`InternalSentrySdk.serializeScope`) does not populate `contexts.app.app_memory`.
  // Read real Linux kernel process PSS from `/proc/self/smaps_rollup` (Android 10-16), `/proc/self/smaps`
  // (Android 7-9), or private `RssAnon + VmSwap` from `/proc/self/status` — never raw `VmRSS`.
  if (normalizedOs === 'android' && parsed.appMemoryBytes === null) {
    const procReading = await readAndroidProcMemoryReading(parsed.deviceTotalRamBytes === null);
    parsed = applyAndroidProcessMemoryFallback(parsed, platformOs, procReading);
  }

  // Cache static OS/device metadata so subsequent live ticks avoid redundant serialization.
  if (
    parsed.deviceTotalRamBytes !== null ||
    parsed.osVersion !== null ||
    parsed.deviceModel !== null
  ) {
    cachedStaticNativeMeta = {
      deviceTotalRamBytes: parsed.deviceTotalRamBytes ?? cachedStaticNativeMeta?.deviceTotalRamBytes ?? null,
      lowMemory: parsed.lowMemory ?? cachedStaticNativeMeta?.lowMemory ?? null,
      deviceModel: parsed.deviceModel ?? cachedStaticNativeMeta?.deviceModel ?? null,
      deviceBrand: parsed.deviceBrand ?? cachedStaticNativeMeta?.deviceBrand ?? null,
      arch: parsed.arch ?? cachedStaticNativeMeta?.arch ?? null,
      cpuCores: parsed.cpuCores ?? cachedStaticNativeMeta?.cpuCores ?? null,
      osName: parsed.osName ?? cachedStaticNativeMeta?.osName ?? null,
      osVersion: parsed.osVersion ?? cachedStaticNativeMeta?.osVersion ?? null,
      source: parsed.source,
    };
  }

  if (preserveLastStorage && !includeStorage) {
    parsed = mergePreservedStorageFields(parsed, previousNative);
  }

  // Feed real physical RAM back into the runtime tier detector at most once per session
  // so <= 4 GB devices automatically enable conservative memory limits.
  if (parsed.deviceTotalRamBytes !== null && parsed.deviceTotalRamBytes > 0) {
    deviceTotalRamProbeCompleted = true;
    if (getObservedTotalDeviceRamBytes() === null) {
      reportObservedTotalDeviceRamBytes(parsed.deviceTotalRamBytes);
    }
  }

  return parsed;
}

const MAX_DEVICE_TOTAL_RAM_PROBE_ATTEMPTS = 3;
const DEVICE_TOTAL_RAM_PROBE_RETRY_COOLDOWN_MS = 1_000;
let deviceTotalRamProbeCompleted = false;
let deviceTotalRamProbeAttempts = 0;
let lastDeviceTotalRamProbeFailureAtMs = 0;
let deviceTotalRamProbePromise: Promise<number | null> | null = null;

/**
 * Safely probes physical device RAM (via `/proc/meminfo` on Android or
 * `RNSentry.fetchNativeDeviceContexts()` on iOS/fallback, without native frames,
 * disk storage, or subsystem probes) to report device RAM into `devicePerformanceTier`
 * early on startup. Retries up to 3 bounded attempts with a short cooldown if an early
 * probe returns `null` (e.g. before native Sentry finishes initializing on iOS).
 */
export async function probeDeviceTotalRamOnce(options?: {
  bypassCooldown?: boolean;
}): Promise<number | null> {
  const existing = getObservedTotalDeviceRamBytes();
  if (existing !== null) {
    deviceTotalRamProbeCompleted = true;
    return existing;
  }
  if (deviceTotalRamProbePromise) {
    return deviceTotalRamProbePromise;
  }
  if (deviceTotalRamProbeCompleted) {
    return getObservedTotalDeviceRamBytes();
  }
  if (deviceTotalRamProbeAttempts >= MAX_DEVICE_TOTAL_RAM_PROBE_ATTEMPTS) {
    return getObservedTotalDeviceRamBytes();
  }
  if (
    options?.bypassCooldown !== true &&
    deviceTotalRamProbeAttempts > 0 &&
    lastDeviceTotalRamProbeFailureAtMs > 0 &&
    Date.now() - lastDeviceTotalRamProbeFailureAtMs < DEVICE_TOTAL_RAM_PROBE_RETRY_COOLDOWN_MS
  ) {
    return getObservedTotalDeviceRamBytes();
  }

  deviceTotalRamProbeAttempts += 1;
  deviceTotalRamProbePromise = (async (): Promise<number | null> => {
    try {
      const rn = loadReactNative();
      const platformOs = rn?.Platform?.OS ?? 'unknown';
      if (platformOs.toLowerCase() === 'android') {
        // Read `/proc/meminfo` directly on Android first so cold-start tier detection
        // avoids `RNSentry.fetchNativeDeviceContexts()` JVM scope serialization and
        // redundant `/proc/self/smaps_rollup` double-probing.
        const memInfoText = await readAndroidProcFileText('file:///proc/meminfo');
        const totalRamBytes = parseAndroidProcMemInfoTotalBytes(memInfoText);
        if (totalRamBytes !== null && totalRamBytes > 0) {
          deviceTotalRamProbeCompleted = true;
          if (getObservedTotalDeviceRamBytes() === null) {
            reportObservedTotalDeviceRamBytes(totalRamBytes);
          }
          cachedStaticNativeMeta = {
            deviceTotalRamBytes: totalRamBytes,
            lowMemory: cachedStaticNativeMeta?.lowMemory ?? null,
            deviceModel: cachedStaticNativeMeta?.deviceModel ?? null,
            deviceBrand: cachedStaticNativeMeta?.deviceBrand ?? null,
            arch: cachedStaticNativeMeta?.arch ?? null,
            cpuCores: cachedStaticNativeMeta?.cpuCores ?? null,
            osName: cachedStaticNativeMeta?.osName ?? 'Android',
            osVersion: cachedStaticNativeMeta?.osVersion ?? null,
            source: cachedStaticNativeMeta?.source ?? 'procfs',
          };
          return totalRamBytes;
        }
      }
      const native = await probeNativeOsMemory(platformOs, rn, {
        includeFrames: false,
        includeStorage: false,
      });
      if (native.deviceTotalRamBytes !== null && native.deviceTotalRamBytes > 0) {
        deviceTotalRamProbeCompleted = true;
        return native.deviceTotalRamBytes;
      }
      lastDeviceTotalRamProbeFailureAtMs = Date.now();
      return null;
    } catch {
      lastDeviceTotalRamProbeFailureAtMs = Date.now();
      return null;
    } finally {
      deviceTotalRamProbePromise = null;
    }
  })();

  return deviceTotalRamProbePromise;
}

/** Most recently collected diagnostics snapshot, used to avoid Frame-0 layout jumps on revisit. */
let lastCollectedDiagnosticsSnapshot: MemoryDiagnosticsSnapshot | null = null;

let sessionTeardownCleanupBound = false;

/** Releases cached diagnostics snapshot retention on session teardown/logout. */
export function clearMemoryDiagnosticsSessionSnapshot(): void {
  lastCollectedDiagnosticsSnapshot = null;
}

function ensureSessionTeardownCleanupBound(): void {
  if (sessionTeardownCleanupBound) return;
  sessionTeardownCleanupBound = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sessionMod = require('../state/activeBrokerSession') as {
      subscribeActiveBrokerSession?: (listener: (event: { type?: string }) => void) => () => void;
    };
    sessionMod?.subscribeActiveBrokerSession?.((event) => {
      if (event?.type === 'transition' || event?.type === 'transitioning' || event?.type === 'cleared') {
        lastCollectedDiagnosticsSnapshot = null;
      }
    });
  } catch {
    // Safe fallback in isolated Node tests where activeBrokerSession is not loaded.
  }
}

/** Scalar-only live running RAM session metrics across the current app run. */
let liveRamSessionStats: LiveRamSessionStats = {
  currentAppMemoryBytes: null,
  peakAppMemoryBytes: null,
  minAppMemoryBytes: null,
  lastSampledAtMs: null,
  sampleCount: 0,
};

/** Lightweight subscribers notified whenever a new diagnostics snapshot is captured. */
const snapshotSubscribers = new Set<(snapshot: MemoryDiagnosticsSnapshot) => void>();

/** Single-flight guard for deduplicated 2s live RAM sampling across Screen + Floating Overlay. */
let inFlightLiveRamSamplePromise: Promise<MemoryDiagnosticsSnapshot> | null = null;
const LIVE_RAM_SAMPLE_MIN_INTERVAL_MS = 900;

/** Records a real observed OS app memory reading into scalar-only session peak/min stats. */
export function recordLiveRamObservation(
  appMemoryBytes: number | null,
  sampledAtMs = Date.now(),
): LiveRamSessionStats {
  if (typeof appMemoryBytes === 'number' && Number.isFinite(appMemoryBytes) && appMemoryBytes > 0) {
    liveRamSessionStats = {
      currentAppMemoryBytes: appMemoryBytes,
      peakAppMemoryBytes:
        liveRamSessionStats.peakAppMemoryBytes === null
          ? appMemoryBytes
          : Math.max(liveRamSessionStats.peakAppMemoryBytes, appMemoryBytes),
      minAppMemoryBytes:
        liveRamSessionStats.minAppMemoryBytes === null
          ? appMemoryBytes
          : Math.min(liveRamSessionStats.minAppMemoryBytes, appMemoryBytes),
      lastSampledAtMs: sampledAtMs,
      sampleCount: liveRamSessionStats.sampleCount + 1,
    };
  }
  return { ...liveRamSessionStats };
}

/** Returns scalar-only live running RAM session stats (current, peak, min, count). */
export function getLiveRamSessionStats(): LiveRamSessionStats {
  return { ...liveRamSessionStats };
}

/** Resets live running RAM session stats (peak/min/count). */
export function resetLiveRamSessionStats(): void {
  liveRamSessionStats = {
    currentAppMemoryBytes: null,
    peakAppMemoryBytes: null,
    minAppMemoryBytes: null,
    lastSampledAtMs: null,
    sampleCount: 0,
  };
}

/** Subscribes to live diagnostics snapshot updates so screen and floating overlay stay in sync. */
export function subscribeMemoryDiagnosticsSnapshot(
  listener: (snapshot: MemoryDiagnosticsSnapshot) => void,
): () => void {
  snapshotSubscribers.add(listener);
  return () => {
    snapshotSubscribers.delete(listener);
  };
}

/** Formats an epoch timestamp (ms) into local `HH:MM:SS` for live ticking verification. */
export function formatLiveClockTime(timestampMs: number | null | undefined): string {
  if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs) || timestampMs <= 0) {
    return '—';
  }
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

/** Lightweight static native hardware model/brand identity (OTA-safe on Play Store #102 & App Store #43). */
export type NativeDeviceIdentity = Readonly<{
  deviceModel: string | null;
  deviceBrand: string | null;
}>;

/**
 * Synchronously returns cached native hardware model/brand metadata (if already
 * observed by startup RAM probing or Memory Diagnostics) with zero native IPC.
 */
export function getCachedNativeDeviceIdentity(): NativeDeviceIdentity {
  const deviceModel =
    cachedStaticNativeMeta?.deviceModel ??
    lastCollectedDiagnosticsSnapshot?.native.deviceModel ??
    null;
  const deviceBrand =
    cachedStaticNativeMeta?.deviceBrand ??
    lastCollectedDiagnosticsSnapshot?.native.deviceBrand ??
    null;
  return { deviceModel, deviceBrand };
}

/**
 * Safely probes static native device model/brand via single-flight
 * `RNSentry.fetchNativeDeviceContexts()` when not yet cached (primarily iOS
 * cold starts before startup RAM probing finishes). Never walks disk storage,
 * never runs Android procfs probes, and always respects the bounded timeout.
 */
export async function probeNativeDeviceIdentityOnce(options?: {
  timeoutMs?: number;
}): Promise<NativeDeviceIdentity> {
  const existing = getCachedNativeDeviceIdentity();
  if (existing.deviceModel) {
    return existing;
  }

  try {
    const rn = loadReactNative();
    const platformOs = rn?.Platform?.OS ?? 'unknown';
    const rnSentry = getRNSentryNativeModule(rn);
    if (!rnSentry) {
      return existing;
    }

    const baseProbe = fetchNativeDeviceContextsSingleFlight(rnSentry);
    const boundedTimeout =
      typeof options?.timeoutMs === 'number' &&
      Number.isFinite(options.timeoutMs) &&
      options.timeoutMs > 0
        ? Math.min(options.timeoutMs, NATIVE_PROBE_TIMEOUT_MS)
        : NATIVE_PROBE_TIMEOUT_MS;
    const contextsPayload =
      boundedTimeout < NATIVE_PROBE_TIMEOUT_MS
        ? await withTimeout(baseProbe, boundedTimeout, null)
        : await baseProbe;

    if (!contextsPayload) {
      return getCachedNativeDeviceIdentity();
    }

    const parsed = parseNativeDeviceContextsToMemorySnapshot(
      contextsPayload,
      null,
      platformOs,
    );

    if (
      parsed.deviceModel !== null ||
      parsed.deviceBrand !== null ||
      parsed.deviceTotalRamBytes !== null ||
      parsed.osVersion !== null
    ) {
      cachedStaticNativeMeta = {
        deviceTotalRamBytes:
          parsed.deviceTotalRamBytes ?? cachedStaticNativeMeta?.deviceTotalRamBytes ?? null,
        lowMemory: parsed.lowMemory ?? cachedStaticNativeMeta?.lowMemory ?? null,
        deviceModel: parsed.deviceModel ?? cachedStaticNativeMeta?.deviceModel ?? null,
        deviceBrand: parsed.deviceBrand ?? cachedStaticNativeMeta?.deviceBrand ?? null,
        arch: parsed.arch ?? cachedStaticNativeMeta?.arch ?? null,
        cpuCores: parsed.cpuCores ?? cachedStaticNativeMeta?.cpuCores ?? null,
        osName: parsed.osName ?? cachedStaticNativeMeta?.osName ?? null,
        osVersion: parsed.osVersion ?? cachedStaticNativeMeta?.osVersion ?? null,
        source:
          cachedStaticNativeMeta?.source && cachedStaticNativeMeta.source !== 'unavailable'
            ? cachedStaticNativeMeta.source
            : parsed.source,
      };
      if (
        parsed.deviceTotalRamBytes !== null &&
        parsed.deviceTotalRamBytes > 0 &&
        getObservedTotalDeviceRamBytes() === null
      ) {
        reportObservedTotalDeviceRamBytes(parsed.deviceTotalRamBytes);
      }
    }

    return getCachedNativeDeviceIdentity();
  } catch {
    return getCachedNativeDeviceIdentity();
  }
}

/** Returns the last collected diagnostics snapshot (if any) without triggering a native probe. */
export function getLastMemoryDiagnosticsSnapshot(): MemoryDiagnosticsSnapshot | null {
  return lastCollectedDiagnosticsSnapshot;
}

/** Test-only reset helper for `probeDeviceTotalRamOnce()` session latch and cached snapshot. */
export function __resetMemoryDiagnosticsProbeForTests(): void {
  deviceTotalRamProbeCompleted = false;
  deviceTotalRamProbeAttempts = 0;
  lastDeviceTotalRamProbeFailureAtMs = 0;
  deviceTotalRamProbePromise = null;
  observedAndroidKernelPageSizeBytes = null;
  androidKernelPageSizeSyncAttempted = false;
  androidKernelPageSizeMeasured = false;
  androidKernelPageSizeProbePromise = null;
  inFlightNativeDeviceContextsPromise = null;
  inFlightLiveRamSamplePromise = null;
  lastCollectedDiagnosticsSnapshot = null;
  cachedAppStorageSizes = null;
  cachedStaticNativeMeta = null;
  snapshotSubscribers.clear();
  resetLiveRamSessionStats();
}

function createBaseSubsystemMemoryStats(): SubsystemsMemoryStats {
  const pressure = getMemoryPressureDiagnostics();

  return {
    queryCacheTotal: 0,
    queryCacheActive: 0,
    queryCacheInactive: 0,
    queryCacheHeavy: 0,
    candleCacheSeries: 0,
    candleCacheMaxSeries: 0,
    candleCacheBars: 0,
    liveCandleStreams: 0,
    liveCandleHistoryBars: 0,
    liveCandleBufferedEvents: 0,
    liveCandlePrefetches: 0,
    tradingStoreQuotes: 0,
    tradingStoreCandleSeries: 0,
    tradingStoreCandleBars: 0,
    openPositions: 0,
    pendingOrders: 0,
    sidebarMountedCount: 0,
    sidebarMountedDestinations: [],
    sidebarActiveDestination: null,
    instrumentMetaEntries: 0,
    brokerLogoEntries: 0,
    brokerLogoApproxBytes: 0,
    newsChartCatalogEntries: 0,
    newsChartSeriesEntries: 0,
    journalCacheInstances: 0,
    journalCacheEntries: 0,
    journalCacheRows: 0,
    terminalJournalEntries: 0,
    translationDictCount: 0,
    deferredRouteModulesLoaded: 0,
    memoryPressureListeners: pressure.listenerCount,
    memoryPressureTrimCount: pressure.trimCount,
    memoryPressureLastReason: pressure.lastTrimReason,
    memoryPressureLastTrimAtMs: pressure.lastTrimAtMs,
    lowEndDeviceTier: isLowEndDeviceTier(),
    conservingMemory: shouldConserveDeviceMemory(),
  };
}

function collectSubsystemMemoryStats(): SubsystemsMemoryStats {
  const stats = createBaseSubsystemMemoryStats();

  // React Query cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const providers = require('../state/providers/AppProviders') as {
      appQueryClient?: {
        getQueryCache?: () => {
          getAll: () => Array<{
            queryKey: readonly unknown[];
            getObserversCount: () => number;
          }>;
        };
      };
    };
    const queries = providers?.appQueryClient?.getQueryCache?.().getAll() ?? [];
    stats.queryCacheTotal = queries.length;
    for (let i = 0; i < queries.length; i += 1) {
      const q = queries[i];
      if (q.getObserversCount() > 0) {
        stats.queryCacheActive += 1;
      } else {
        stats.queryCacheInactive += 1;
      }
      if (HEAVY_QUERY_HEADS.has(q.queryKey[0])) {
        stats.queryCacheHeavy += 1;
      }
    }
  } catch {
    // Ignore when running outside full RN app tree.
  }

  // Candle RAM LRU cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const candleCacheMod = require('../domain/candles/stream/candleMemoryCache') as {
      candleMemoryCache?: {
        getStats?: () => { entryCount: number; maxEntries: number; totalCandles?: number };
      };
    };
    const cStats = candleCacheMod?.candleMemoryCache?.getStats?.();
    if (cStats) {
      stats.candleCacheSeries = cStats.entryCount;
      stats.candleCacheMaxSeries = cStats.maxEntries;
      stats.candleCacheBars = cStats.totalCandles ?? 0;
    }
  } catch {
    // Ignore.
  }

  // Live candle stream manager
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const streamMod = require('../domain/candles/stream/liveCandleStream') as {
      liveCandleStream?: {
        getMemoryStats?: () => {
          streamCount: number;
          totalCandleCount: number;
          totalBufferedEventCount: number;
          prefetchCount: number;
        };
      };
    };
    const sStats = streamMod?.liveCandleStream?.getMemoryStats?.();
    if (sStats) {
      stats.liveCandleStreams = sStats.streamCount;
      stats.liveCandleHistoryBars = sStats.totalCandleCount;
      stats.liveCandleBufferedEvents = sStats.totalBufferedEventCount;
      stats.liveCandlePrefetches = sStats.prefetchCount;
    }
  } catch {
    // Ignore.
  }

  // Trading store (quotes + candles)
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const tradingMod = require('../state/tradingState') as {
      getTradingStateMemoryStats?: () => {
        quoteCount: number;
        candleEntryCount: number;
        candleSeriesCount?: number;
        totalCandleBars?: number;
      };
    };
    const tStats = tradingMod?.getTradingStateMemoryStats?.();
    if (tStats) {
      stats.tradingStoreQuotes = tStats.quoteCount;
      stats.tradingStoreCandleSeries = tStats.candleSeriesCount ?? tStats.candleEntryCount;
      stats.tradingStoreCandleBars = tStats.totalCandleBars ?? 0;
    }
  } catch {
    // Ignore.
  }

  // Open positions store
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const posMod = require('../state/positionsState') as {
      usePositionsState?: { getState: () => { positions?: unknown[] } };
    };
    stats.openPositions = posMod?.usePositionsState?.getState?.().positions?.length ?? 0;
  } catch {
    // Ignore.
  }

  // Pending orders store
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ordersMod = require('../state/pendingOrdersState') as {
      usePendingOrdersState?: { getState: () => { orders?: unknown[] } };
    };
    stats.pendingOrders = ordersMod?.usePendingOrdersState?.getState?.().orders?.length ?? 0;
  } catch {
    // Ignore.
  }

  // Sidebar retained host
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sidebarMod = require('../ui/components/SidebarDestinationHost') as {
      getSidebarDestinationHostDiagnostics?: () => {
        mountedCount: number;
        mountedDestinations: string[];
        activeDestination: string | null;
      };
    };
    const sbStats = sidebarMod?.getSidebarDestinationHostDiagnostics?.();
    if (sbStats) {
      stats.sidebarMountedCount = sbStats.mountedCount;
      stats.sidebarMountedDestinations = Array.isArray(sbStats.mountedDestinations)
        ? [...sbStats.mountedDestinations]
        : [];
      stats.sidebarActiveDestination = sbStats.activeDestination;
    }
  } catch {
    // Ignore.
  }

  // Instrument metadata cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const metaMod = require('../api/instrumentMeta') as {
      getInstrumentMetaCacheStats?: () => { entryCount: number };
    };
    stats.instrumentMetaEntries = metaMod?.getInstrumentMetaCacheStats?.().entryCount ?? 0;
  } catch {
    // Ignore.
  }

  // Super Admin broker logos cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const logoMod = require('../api/superAdminBrokerLogos') as {
      getSuperAdminBrokerLogoCacheStats?: () => { entryCount: number; approxBytes?: number };
    };
    const lStats = logoMod?.getSuperAdminBrokerLogoCacheStats?.();
    if (lStats) {
      stats.brokerLogoEntries = lStats.entryCount;
      stats.brokerLogoApproxBytes = lStats.approxBytes ?? 0;
    }
  } catch {
    // Ignore.
  }

  // News market chart cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const newsMod = require('../features/news/newsMarketChart') as {
      getNewsMarketChartCacheStats?: () => {
        instrumentCatalogCount: number;
        candleSeriesCount: number;
      };
    };
    const nStats = newsMod?.getNewsMarketChartCacheStats?.();
    if (nStats) {
      stats.newsChartCatalogEntries = nStats.instrumentCatalogCount;
      stats.newsChartSeriesEntries = nStats.candleSeriesCount;
    }
  } catch {
    // Ignore.
  }

  // Server journal result cache
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const journalCacheMod = require('../features/settings/JournalScreen/serverJournal/journalResultCache') as {
      getJournalResultCacheStats?: () => {
        cacheInstances: number;
        entryCount: number;
        rowCount: number;
      };
    };
    const jStats = journalCacheMod?.getJournalResultCacheStats?.();
    if (jStats) {
      stats.journalCacheInstances = jStats.cacheInstances;
      stats.journalCacheEntries = jStats.entryCount;
      stats.journalCacheRows = jStats.rowCount;
    }
  } catch {
    // Ignore.
  }

  // Local terminal journal store
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const termJournalMod = require('../state/terminalJournalState') as {
      useTerminalJournalState?: { getState: () => { entries?: unknown[] } };
    };
    stats.terminalJournalEntries =
      termJournalMod?.useTerminalJournalState?.getState?.().entries?.length ?? 0;
  } catch {
    // Ignore.
  }

  // Loaded i18n translation dictionaries
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nMod = require('../i18n/translations') as {
      getCachedTranslationDictionaryCount?: () => number;
    };
    stats.translationDictCount = i18nMod?.getCachedTranslationDictionaryCount?.() ?? 0;
  } catch {
    // Ignore.
  }

  // Loaded deferred route modules
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const deferredMod = require('../ui/components/DeferredRouteMount') as {
      getDeferredRouteModuleCacheStats?: () => { cachedModuleCount: number };
    };
    stats.deferredRouteModulesLoaded =
      deferredMod?.getDeferredRouteModuleCacheStats?.().cachedModuleCount ?? 0;
  } catch {
    // Ignore.
  }

  return stats;
}

// =============================================================================
// MAIN COLLECTOR (ASYNC — REAL TELEMETRY)
// =============================================================================

/**
 * Collects a real-time memory diagnostics snapshot from Hermes and native OS (`RNSentry`).
 * Heavier optional probes (`includeWebView`, `includeSubsystems`, `includeRawCounters`,
 * `includeFrames`, `includeStorage`) all default to `false` to prevent observer-effect
 * allocations, Chart WebView wakeups, and eager loading of deferred feature modules.
 */
export async function collectMemoryDiagnosticsSnapshot(
  options?: CollectMemoryDiagnosticsOptions,
): Promise<MemoryDiagnosticsSnapshot> {
  const includeWebView = options?.includeWebView === true;
  const includeSubsystems = options?.includeSubsystems === true;
  const includeRawCounters = options?.includeRawCounters === true;
  const includeFrames = options?.includeFrames === true;
  const includeStorage = options?.includeStorage === true;
  const forceRefreshStorage = options?.forceRefreshStorage === true;
  const liveRamOnly = options?.liveRamOnly === true;
  const preserveLastStorage = options?.preserveLastStorage === true;

  const capturedAtMs = Date.now();
  const rn = loadReactNative();
  const platformOs = rn?.Platform?.OS ?? 'unknown';
  const appInfo = loadExpoApplication();

  // Synchronous Hermes snapshot (zero bridge overhead).
  const hermes = readHermesMemorySnapshot(undefined, { includeRawCounters });

  // Only probe Chart WebView when explicitly requested (avoids waking off-screen WebView).
  const webViewPromise: Promise<WebViewMemoryStats> = includeWebView
    ? requestChartWebViewMemoryStats(WEBVIEW_PROBE_TIMEOUT_MS)
    : Promise.resolve({
        mounted: false,
        sampledAtMs: capturedAtMs,
        usedJSHeapSizeBytes: null,
        totalJSHeapSizeBytes: null,
        jsHeapSizeLimitBytes: null,
        canvasCount: 0,
        canvasBitmapBytes: 0,
        rawCandlesCount: 0,
        snapshotCacheCount: 0,
        domNodeCount: 0,
        drawingCount: 0,
        undoSnapshotCount: 0,
        dpr: null,
      });

  const [native, webView] = await Promise.all([
    probeNativeOsMemory(platformOs, rn, {
      includeFrames,
      includeStorage,
      forceRefreshStorage,
      liveRamOnly,
      preserveLastStorage,
    }),
    webViewPromise,
  ]);

  // Avoid eagerly `require()`ing 13 deferred feature modules unless explicitly requested.
  const subsystems = includeSubsystems
    ? collectSubsystemMemoryStats()
    : createBaseSubsystemMemoryStats();
  const memoryWarningObserved = hasObservedMemoryPressure();
  const { health, healthSummary } = resolveMemoryHealthStatus({
    native,
    hermes,
    memoryWarningObserved,
  });

  const displayPlatform =
    platformOs === 'ios'
      ? 'iOS'
      : platformOs === 'android'
        ? 'Android'
        : platformOs === 'web'
          ? 'Web'
          : platformOs;

  const snapshot: MemoryDiagnosticsSnapshot = {
    capturedAtMs,
    health,
    healthSummary,
    platform: displayPlatform,
    otaVersion: APP_DISPLAY_VERSION,
    nativeVersion: toCleanString(appInfo?.nativeApplicationVersion),
    nativeBuild: toCleanString(appInfo?.nativeBuildVersion),
    native,
    hermes,
    webView,
    subsystems,
    session: {
      memoryWarningObserved,
    },
  };

  ensureSessionTeardownCleanupBound();
  recordLiveRamObservation(snapshot.native.appMemoryBytes, capturedAtMs);
  lastCollectedDiagnosticsSnapshot = snapshot;
  for (const listener of snapshotSubscribers) {
    try {
      listener(snapshot);
    } catch {
      // Never allow a UI subscriber error to break memory diagnostics sampling.
    }
  }
  return snapshot;
}

/**
 * Ultra-lightweight, single-flight live running RAM & Hermes sampler shared by
 * `MemoryPerformanceScreen` and `LiveRamOverlay`.
 * - Skips synchronous disk directory walks while preserving previously measured ROM stats.
 * - On Android, reads `/proc/self/smaps_rollup` directly off-thread without re-serializing Sentry scope.
 * - On iOS, calls single-flight `RNSentry.fetchNativeDeviceContexts()` for real Mach `phys_footprint`.
 * - Coalesces concurrent/rapid calls within 900ms so screen + floating overlay never double-probe.
 */
export async function collectLiveRamSample(options?: {
  force?: boolean;
}): Promise<MemoryDiagnosticsSnapshot> {
  const force = options?.force === true;
  if (
    !force &&
    lastCollectedDiagnosticsSnapshot &&
    Date.now() - lastCollectedDiagnosticsSnapshot.capturedAtMs < LIVE_RAM_SAMPLE_MIN_INTERVAL_MS
  ) {
    return lastCollectedDiagnosticsSnapshot;
  }
  if (inFlightLiveRamSamplePromise) {
    return inFlightLiveRamSamplePromise;
  }

  const run = collectMemoryDiagnosticsSnapshot({
    includeStorage: false,
    liveRamOnly: true,
    preserveLastStorage: true,
  }).finally(() => {
    if (inFlightLiveRamSamplePromise === run) {
      inFlightLiveRamSamplePromise = null;
    }
  });

  inFlightLiveRamSamplePromise = run;
  return run;
}

// =============================================================================
// ONE-TAP OPTIMIZER & BEFORE/AFTER MEASUREMENT
// =============================================================================

/**
 * Trims inactive React Query caches, clears optional caches, dispatches `'manual'`
 * memory pressure across all subsystems (including off-screen Chart WebView),
 * waits briefly for reclamation to settle, and returns exact before/after deltas.
 * Positive delta values indicate bytes freed (`before - after`).
 */
export async function optimizeAppMemoryAndMeasure(
  options?: { includeStorage?: boolean },
): Promise<MemoryOptimizationResult> {
  const includeStorage = options?.includeStorage === true;
  const isAndroid = (loadReactNative()?.Platform?.OS ?? '').toLowerCase() === 'android';
  const buildMeasureOptions = (): CollectMemoryDiagnosticsOptions => ({
    includeStorage,
    forceRefreshStorage: includeStorage,
    liveRamOnly: isAndroid && (!includeStorage || cachedStaticNativeMeta !== null),
    preserveLastStorage: !includeStorage,
  });
  const before = await collectMemoryDiagnosticsSnapshot(buildMeasureOptions());

  // Yield one visual frame before running synchronous cache eviction and GC so iOS/Android
  // paints the spinner cleanly without appearing frozen on tap.
  await new Promise<void>((resolve) => setTimeout(resolve, 16));

  let removedQueries = 0;
  let gcInvoked = false;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const providers = require('../state/providers/AppProviders') as {
      runAppMemoryOptimization?: (
        reason?: 'background' | 'memoryWarning' | 'manual',
      ) => { removedQueries: number; gcInvoked: boolean };
    };
    if (typeof providers?.runAppMemoryOptimization === 'function') {
      const outcome = providers.runAppMemoryOptimization('manual');
      removedQueries = outcome.removedQueries;
      gcInvoked = outcome.gcInvoked;
    } else {
      dispatchMemoryPressureTrim('manual');
    }
  } catch {
    // Fallback in pure Node test environments where AppProviders cannot load RN modules.
    dispatchMemoryPressureTrim('manual');
  }

  // Give WebView async JS trim and Hermes/OS allocator a brief moment to reclaim memory.
  await new Promise<void>((resolve) => setTimeout(resolve, OPTIMIZE_SETTLE_DELAY_MS));

  const after = await collectMemoryDiagnosticsSnapshot(buildMeasureOptions());

  const appMemoryDeltaBytes =
    before.native.appMemoryBytes !== null && after.native.appMemoryBytes !== null
      ? before.native.appMemoryBytes - after.native.appMemoryBytes
      : null;

  const hermesAllocatedDeltaBytes =
    before.hermes.allocatedBytes !== null && after.hermes.allocatedBytes !== null
      ? before.hermes.allocatedBytes - after.hermes.allocatedBytes
      : null;

  const hermesHeapDeltaBytes =
    before.hermes.heapSizeBytes !== null && after.hermes.heapSizeBytes !== null
      ? before.hermes.heapSizeBytes - after.hermes.heapSizeBytes
      : null;

  return {
    before,
    after,
    appMemoryDeltaBytes,
    hermesAllocatedDeltaBytes,
    hermesHeapDeltaBytes,
    removedQueries,
    gcInvoked,
  };
}

// =============================================================================
// COPY-READY REDACTED DIAGNOSTIC REPORT
// =============================================================================

/**
 * Generates a concise, plain-text, PII-free memory & performance diagnostics report
 * focused strictly on actual App RAM usage, Total App Memory, and Hermes JS Heap.
 * Never includes tokens, account logins, broker URLs, or personal identifiers.
 */
export function buildMemoryDiagnosticsReportText(snapshot: MemoryDiagnosticsSnapshot): string {
  const lines: string[] = [];

  const nativeVer = snapshot.nativeVersion
    ? `${snapshot.nativeVersion}${snapshot.nativeBuild ? ` (${snapshot.nativeBuild})` : ''}`
    : '—';
  const osLabel =
    [snapshot.native.osName, snapshot.native.osVersion].filter(Boolean).join(' ') ||
    snapshot.platform;

  lines.push('=== RTX5 Memory & Performance Report ===');
  lines.push(`Captured: ${new Date(snapshot.capturedAtMs).toISOString()}`);
  lines.push(`Health: ${snapshot.health.toUpperCase()} — ${snapshot.healthSummary}`);
  lines.push(`Platform: ${osLabel} | OTA: v${snapshot.otaVersion} | Native: ${nativeVer}`);
  lines.push('');

  lines.push('--- App RAM & Memory ---');
  lines.push(
    `Total App RAM: ${formatMemoryBytes(snapshot.native.appMemoryBytes)} (${formatMemoryPercent(snapshot.native.appShareOfDeviceRamPct)} of device RAM)`,
  );
  if (liveRamSessionStats.peakAppMemoryBytes !== null) {
    lines.push(`Running Peak App RAM: ${formatMemoryBytes(liveRamSessionStats.peakAppMemoryBytes)}`);
  }
  if (snapshot.native.appPrivateMemoryBytes !== null) {
    lines.push(`Private App RAM (USS): ${formatMemoryBytes(snapshot.native.appPrivateMemoryBytes)}`);
  }
  lines.push(`Memory Source: ${snapshot.native.appMemoryLabel}`);
  lines.push(
    `OS Memory Pressure: ${snapshot.session.memoryWarningObserved || snapshot.native.lowMemory === true ? 'Yes' : 'No'}`,
  );
  lines.push('');

  lines.push('--- ROM & Storage ---');
  lines.push(`App ROM (Data + Cache): ${formatMemoryBytes(snapshot.native.appStorageBytes)}`);
  if (snapshot.native.appDocumentsBytes !== null || snapshot.native.appCacheBytes !== null) {
    lines.push(
      `App Data / Cache: ${formatMemoryBytes(snapshot.native.appDocumentsBytes)} / ${formatMemoryBytes(snapshot.native.appCacheBytes)}`,
    );
  }
  lines.push(
    `Device ROM Used / Total: ${formatMemoryBytes(snapshot.native.storageUsedBytes)} / ${formatMemoryBytes(snapshot.native.storageTotalBytes)} (${formatMemoryPercent(snapshot.native.storageUsedPct)})`,
  );
  lines.push(`Device ROM Free: ${formatMemoryBytes(snapshot.native.storageFreeBytes)}`);
  lines.push('');

  lines.push('--- Hermes JS Engine ---');
  lines.push(`Available: ${snapshot.hermes.available ? 'Yes' : 'No'}`);
  lines.push(
    `Engine & GC: ${snapshot.hermes.ossReleaseVersion ?? '—'} / ${snapshot.hermes.gcName ?? '—'}`,
  );
  lines.push(
    `JS Allocated / Reserved Heap: ${formatMemoryBytes(snapshot.hermes.allocatedBytes)} / ${formatMemoryBytes(snapshot.hermes.heapSizeBytes)} (${formatMemoryPercent(snapshot.hermes.heapUtilizationPct)})`,
  );
  lines.push(`External Native Bytes: ${formatMemoryBytes(snapshot.hermes.externalBytes)}`);
  lines.push(`Cumulative Allocated: ${formatMemoryBytes(snapshot.hermes.totalAllocatedBytes)}`);
  lines.push(
    `GC Cycles / Time / CPU: ${snapshot.hermes.numGCs ?? '—'} cycles · ${formatDurationMs(snapshot.hermes.gcTimeMs)} · ${formatDurationMs(snapshot.hermes.gcCpuTimeMs)}`,
  );
  lines.push('=== End of Report ===');

  return lines.join('\n');
}
