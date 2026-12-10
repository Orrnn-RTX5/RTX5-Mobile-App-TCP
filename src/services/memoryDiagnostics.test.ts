import assert from 'node:assert/strict';
import test from 'node:test';

import {
  __resetMemoryDiagnosticsProbeForTests,
  applyAndroidProcessMemoryFallback,
  buildMemoryDiagnosticsReportText,
  collectLiveRamSample,
  collectMemoryDiagnosticsSnapshot,
  formatDurationMs,
  formatLiveClockTime,
  formatMemoryBytes,
  formatMemoryPercent,
  getLastMemoryDiagnosticsSnapshot,
  getLiveRamSessionStats,
  optimizeAppMemoryAndMeasure,
  parseAndroidProcMemInfoTotalBytes,
  parseAndroidProcSmapsFull,
  parseAndroidProcSmapsRollup,
  parseAndroidProcStatmRssBytes,
  parseAndroidProcStatusPrivateAnonBytes,
  parseAndroidProcStatusVmRssBytes,
  parseNativeDeviceContextsToMemorySnapshot,
  probeDeviceTotalRamOnce,
  readHermesMemorySnapshot,
  recordLiveRamObservation,
  resetLiveRamSessionStats,
  resolveMemoryHealthStatus,
  subscribeMemoryDiagnosticsSnapshot,
} from './memoryDiagnostics';
import { useLiveRamOverlayState } from '../state/liveRamOverlayState';
import {
  publishChartWebViewMemoryStats,
  registerChartWebViewMemoryProbe,
} from '../features/chart/chartWebViewMemoryProbe';
import {
  __resetDevicePerformanceTierForTests,
  getObservedTotalDeviceRamBytes,
  reportObservedTotalDeviceRamBytes,
  shouldConserveDeviceMemory,
} from '../utils/devicePerformanceTier';
import {
  __resetMemoryPressureForTests,
  registerMemoryPressureListener,
} from '../utils/memoryPressure';

const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

test('formatMemoryBytes, formatMemoryPercent, and formatDurationMs handle valid and missing values cleanly', () => {
  assert.equal(formatMemoryBytes(null), '—');
  assert.equal(formatMemoryBytes(undefined), '—');
  assert.equal(formatMemoryBytes(-1), '—');
  assert.equal(formatMemoryBytes(Number.NaN), '—');
  assert.equal(formatMemoryBytes(0), '0 B');
  assert.equal(formatMemoryBytes(512), '512 B');
  assert.equal(formatMemoryBytes(1536), '1.5 KB');
  assert.equal(formatMemoryBytes(42.5 * MIB), '42.5 MB');
  assert.equal(formatMemoryBytes(6 * GIB), '6.00 GB');

  assert.equal(formatMemoryPercent(null), '—');
  assert.equal(formatMemoryPercent(undefined), '—');
  assert.equal(formatMemoryPercent(-5), '—');
  assert.equal(formatMemoryPercent(64.24), '64.2%');

  assert.equal(formatDurationMs(null), '—');
  assert.equal(formatDurationMs(14.26), '14.3 ms');
  assert.equal(formatDurationMs(1850), '1.85 s');
});

test('readHermesMemorySnapshot reads real getInstrumentedStats and getRuntimeProperties counters and supports includeRawCounters toggle', () => {
  const mockHermes = {
    getInstrumentedStats: () => ({
      js_allocatedBytes: 38 * MIB,
      js_heapSize: 64 * MIB,
      js_externalBytes: 4.5 * MIB,
      js_vaSize: 256 * MIB,
      js_totalAllocatedBytes: 512 * MIB,
      js_numGCs: 17,
      js_gcTime: 0.245, // seconds -> 245 ms
      js_gcCPUTime: 0.19, // seconds -> 190 ms
      js_numCollections: 17,
    }),
    getRuntimeProperties: () => ({
      'OSS Release Version': 'for RN 0.88.1',
      Build: 'Release',
      GC: 'hades',
      'Bytecode Version': 96,
    }),
  };

  const stats = readHermesMemorySnapshot(mockHermes);
  assert.equal(stats.available, true);
  assert.equal(stats.ossReleaseVersion, 'for RN 0.88.1');
  assert.equal(stats.build, 'Release');
  assert.equal(stats.gcName, 'hades');
  assert.equal(stats.bytecodeVersion, '96');
  assert.equal(stats.allocatedBytes, 38 * MIB);
  assert.equal(stats.heapSizeBytes, 64 * MIB);
  assert.equal(stats.externalBytes, 4.5 * MIB);
  assert.equal(stats.vaSizeBytes, 256 * MIB);
  assert.equal(stats.totalAllocatedBytes, 512 * MIB);
  assert.equal(stats.heapUtilizationPct, 59.4);
  assert.equal(stats.numGCs, 17);
  assert.equal(stats.gcTimeMs, 245);
  assert.equal(stats.gcCpuTimeMs, 190);
  assert.equal(stats.rawCounterCount, 9);
  assert.equal(stats.rawCounters[0].key, 'js_allocatedBytes');
  assert.equal(stats.rawCounters[0].value, '38.0 MB');

  // Lightweight polling mode skips building raw counter objects while keeping core heap/GC stats.
  const lightweight = readHermesMemorySnapshot(mockHermes, { includeRawCounters: false });
  assert.equal(lightweight.available, true);
  assert.equal(lightweight.allocatedBytes, 38 * MIB);
  assert.equal(lightweight.heapSizeBytes, 64 * MIB);
  assert.equal(lightweight.numGCs, 17);
  assert.equal(lightweight.rawCounterCount, 0);
  assert.deepEqual(lightweight.rawCounters, []);
});

test('readHermesMemorySnapshot degrades cleanly when HermesInternal is absent (Node/Web)', () => {
  const stats = readHermesMemorySnapshot(null);
  assert.equal(stats.available, false);
  assert.equal(stats.allocatedBytes, null);
  assert.equal(stats.heapSizeBytes, null);
  assert.equal(stats.rawCounterCount, 0);
  assert.deepEqual(stats.rawCounters, []);
});

test('parseNativeDeviceContextsToMemorySnapshot parses iOS RNSentry payload with phys_footprint and frames', () => {
  const iosPayload = {
    contexts: {
      app: {
        app_memory: 215 * MIB,
      },
      device: {
        memory_size: 6 * GIB,
        free_memory: 2 * GIB,
        usable_memory: 3.5 * GIB,
        low_memory: false,
        storage_size: 128 * GIB,
        free_storage: 48 * GIB,
        model: 'iPhone15,2',
        brand: 'Apple',
        arch: 'arm64',
        processor_count: 6,
        thermal_state: 'nominal',
        battery_level: 82,
      },
      os: {
        name: 'iOS',
        version: '18.3',
      },
    },
  };
  const frames = { totalFrames: 4200, slowFrames: 12, frozenFrames: 0 };

  const native = parseNativeDeviceContextsToMemorySnapshot(iosPayload, frames, 'ios');
  assert.equal(native.source, 'RNSentry');
  assert.equal(native.appMemoryLabel, 'iOS Physical Footprint (RNSentry)');
  assert.equal(native.appMemoryBytes, 215 * MIB);
  assert.equal(native.deviceTotalRamBytes, 6 * GIB);
  assert.equal(native.deviceFreeRamBytes, 2 * GIB);
  assert.equal(native.deviceUsedRamBytes, 4 * GIB);
  assert.equal(native.deviceUsableRamBytes, 3.5 * GIB);
  assert.equal(native.deviceRamUsedPct, 66.7);
  assert.equal(native.appShareOfDeviceRamPct, 3.5);
  assert.equal(native.lowMemory, false);
  assert.equal(native.thermalState, 'nominal');
  assert.equal(native.batteryLevel, 82);
  assert.equal(native.totalFrames, 4200);
  assert.equal(native.slowFrames, 12);
  assert.equal(native.frozenFrames, 0);
  assert.equal(native.deviceModel, 'iPhone15,2');
  assert.equal(native.cpuCores, 6);
});

test('parseNativeDeviceContextsToMemorySnapshot parses Android RNSentry payload and storage fallback', () => {
  const androidPayload = {
    contexts: {
      app: {
        app_memory: 180 * MIB,
      },
      device: {
        memory_size: 4 * GIB,
        free_memory: 900 * MIB,
        low_memory: false,
        model: 'SM-A546E',
        brand: 'samsung',
        arch: 'arm64-v8a',
        processor_count: 8,
        battery_level: 67,
      },
      os: {
        name: 'Android',
        version: '14',
      },
    },
  };

  const native = parseNativeDeviceContextsToMemorySnapshot(
    androidPayload,
    null,
    'android',
    {
      totalBytes: 128 * GIB,
      freeBytes: 30 * GIB,
      appCacheBytes: 8 * MIB,
      appDocumentsBytes: 24 * MIB,
    },
  );
  assert.equal(native.source, 'RNSentry');
  assert.equal(native.appMemoryLabel, 'Android Process Memory (RNSentry)');
  assert.equal(native.storageTotalBytes, 128 * GIB);
  assert.equal(native.storageFreeBytes, 30 * GIB);
  assert.equal(native.storageUsedBytes, 98 * GIB);
  assert.equal(native.storageUsedPct, 76.6);
  assert.equal(native.appStorageBytes, 32 * MIB);
  assert.equal(native.appCacheBytes, 8 * MIB);
  assert.equal(native.appDocumentsBytes, 24 * MIB);
  assert.equal(native.deviceModel, 'SM-A546E');
  assert.equal(native.deviceBrand, 'samsung');

  // When RNSentry returns null, fallback storage reports storage-only cleanly (never fake 0 B app memory).
  const storageOnly = parseNativeDeviceContextsToMemorySnapshot(null, null, 'android', {
    totalBytes: 64 * GIB,
    freeBytes: 12 * GIB,
  });
  assert.equal(storageOnly.source, 'storage-only');
  assert.equal(storageOnly.appMemoryBytes, null);
  assert.equal(storageOnly.deviceTotalRamBytes, null);
  assert.equal(storageOnly.storageTotalBytes, 64 * GIB);
  assert.equal(storageOnly.storageFreeBytes, 12 * GIB);
});

test('Android procfs parsers use exact kernel PSS (smaps_rollup) or private RssAnon+VmSwap (excluding shared RssFile bloat) and compute device RAM share', () => {
  const sampleSmapsRollup = [
    '12c00000-7ffffffff000 ---p 00000000 00:00 0 [rollup]',
    'Rss:              461720 kB',
    'Pss:              168960 kB',
    'Shared_Clean:     280000 kB',
    'Shared_Dirty:       9200 kB',
    'Private_Clean:     42000 kB',
    'Private_Dirty:    118000 kB',
    'SwapPss:            1024 kB',
  ].join('\n');

  const rollup = parseAndroidProcSmapsRollup(sampleSmapsRollup);
  assert.ok(rollup !== null);
  // Pss (168960) + SwapPss (1024) = 169984 KiB (166.0 MiB) — excludes 280 MB shared OS libraries!
  assert.equal(rollup.pssBytes, (168960 + 1024) * 1024);
  // Private_Dirty + Private_Clean + SwapPss = 161024 KiB (157.25 MiB) exact USS.
  assert.equal(rollup.privateBytes, (118000 + 42000 + 1024) * 1024);
  assert.equal(parseAndroidProcSmapsRollup(''), null);

  const sampleProcStatus = [
    'Name:\tcom.yoforex.rtx5',
    'State:\tS (sleeping)',
    'VmPeak:\t15234120 kB',
    'VmSize:\t14892100 kB',
    'VmRSS:\t  461720 kB',
    'RssAnon:\t  143360 kB',
    'RssFile:\t  308200 kB',
    'RssShmem:\t   10160 kB',
    'VmSwap:\t    2048 kB',
  ].join('\n');

  // Private anonymous fallback excludes 308 MB shared RssFile libraries!
  assert.equal(parseAndroidProcStatusPrivateAnonBytes(sampleProcStatus), (143360 + 2048) * 1024);
  assert.equal(parseAndroidProcStatusPrivateAnonBytes('Name:\tfoo\n'), null);
  assert.equal(parseAndroidProcStatusVmRssBytes(sampleProcStatus), 461720 * 1024);
  assert.equal(parseAndroidProcStatusVmRssBytes('Name:\tfoo\n'), null);
  assert.equal(parseAndroidProcStatusVmRssBytes(null), null);

  assert.equal(parseAndroidProcStatmRssBytes('3723025 46080 18200 12 0 28100 0'), 46080 * 4096);
  assert.equal(parseAndroidProcStatmRssBytes(''), null);

  const sampleMemInfo = 'MemTotal:        7812400 kB\nMemFree:          412000 kB\n';
  assert.equal(parseAndroidProcMemInfoTotalBytes(sampleMemInfo), 7812400 * 1024);
  assert.equal(parseAndroidProcMemInfoTotalBytes(''), null);

  // Realistic Android Sentry payload: device RAM + OS info present, contexts.app.app_memory OMITTED.
  const androidSentryWithoutAppMem = parseNativeDeviceContextsToMemorySnapshot(
    {
      contexts: {
        device: {
          memory_size: 8 * GIB,
          free_memory: 2 * GIB,
          low_memory: false,
        },
        os: { name: 'Android', version: '14' },
      },
    },
    null,
    'android',
  );
  assert.equal(androidSentryWithoutAppMem.appMemoryBytes, null);
  assert.equal(androidSentryWithoutAppMem.appShareOfDeviceRamPct, null);

  const enrichedFromSmapsRollup = applyAndroidProcessMemoryFallback(
    androidSentryWithoutAppMem,
    'android',
    {
      appMemoryBytes: rollup.pssBytes,
      appPrivateMemoryBytes: rollup.privateBytes,
      sourceLabel: 'Android Process PSS (/proc/self/smaps_rollup)',
    },
  );
  assert.equal(enrichedFromSmapsRollup.appMemoryBytes, 166 * MIB);
  assert.equal(enrichedFromSmapsRollup.appPrivateMemoryBytes, 157.25 * MIB);
  assert.equal(enrichedFromSmapsRollup.appShareOfDeviceRamPct, 2.0);
  assert.equal(enrichedFromSmapsRollup.appMemoryLabel, 'Android Process PSS (/proc/self/smaps_rollup)');
  assert.equal(enrichedFromSmapsRollup.source, 'RNSentry');

  // If RNSentry was inactive (unavailable) and procfs succeeded, source becomes 'procfs' and MemTotal computes share.
  const unavailableBase = parseNativeDeviceContextsToMemorySnapshot(null, null, 'android');
  const procfsOnly = applyAndroidProcessMemoryFallback(unavailableBase, 'android', {
    appMemoryBytes: 160 * MIB,
    appPrivateMemoryBytes: 140 * MIB,
    sourceLabel: 'Android Process PSS (/proc/self/smaps_rollup)',
    deviceTotalRamBytes: 4 * GIB,
  });
  assert.equal(procfsOnly.source, 'procfs');
  assert.equal(procfsOnly.appMemoryBytes, 160 * MIB);
  assert.equal(procfsOnly.appPrivateMemoryBytes, 140 * MIB);
  assert.equal(procfsOnly.deviceTotalRamBytes, 4 * GIB);
  assert.equal(procfsOnly.appShareOfDeviceRamPct, 3.9);

  // Full `/proc/self/smaps` parser (Android 7-9 fallback without `smaps_rollup`) sums every VMA identically.
  const sampleSmapsFull = [
    '12c00000-13000000 rw-p 00000000 00:00 0 [anon:dalvik-main space]',
    'Size:               4096 kB',
    'Rss:                4096 kB',
    'Pss:                4096 kB',
    'Pss_Dirty:          4096 kB',
    'Private_Clean:         0 kB',
    'Private_Dirty:      4096 kB',
    'SwapPss:             512 kB',
    '7f80000000-7f90000000 r-xp 00000000 fd:01 1234 /system/lib64/libandroid_runtime.so',
    'Size:             163840 kB',
    'Rss:              150000 kB',
    'Pss:                2048 kB',
    'Shared_Clean:     148000 kB',
    'Private_Clean:      1024 kB',
    'Private_Dirty:         0 kB',
    'SwapPss:               0 kB',
  ].join('\n');
  const fullSmaps = parseAndroidProcSmapsFull(sampleSmapsFull);
  assert.ok(fullSmaps !== null);
  // Pss (4096 + 2048) + SwapPss (512) = 6656 KiB; strictly excludes 148 MB shared lib!
  assert.equal(fullSmaps.pssBytes, (4096 + 2048 + 512) * 1024);
  assert.equal(fullSmaps.privateBytes, (4096 + 1024 + 512) * 1024);
  assert.equal(parseAndroidProcSmapsFull(''), null);

  // If a hardened ROM blocks all procfs sources, stay honest (`null` -> '—') — NEVER fabricate or substitute JS heap.
  const noProcfsFallback = applyAndroidProcessMemoryFallback(
    androidSentryWithoutAppMem,
    'android',
    null,
  );
  assert.equal(noProcfsFallback.appMemoryBytes, null);
  assert.equal(noProcfsFallback.appPrivateMemoryBytes, null);
  assert.equal(noProcfsFallback.appShareOfDeviceRamPct, null);

  // Never alters iOS snapshots.
  const iosSnap = parseNativeDeviceContextsToMemorySnapshot(null, null, 'ios');
  assert.equal(
    applyAndroidProcessMemoryFallback(iosSnap, 'ios', { appMemoryBytes: 100 * MIB, sourceLabel: 'x' }),
    iosSnap,
  );
});

test('resolveMemoryHealthStatus classifies strictly from app RAM, Hermes heap, and OS low-memory signals (ignores device-wide RAM %)', () => {
  const baseNative = parseNativeDeviceContextsToMemorySnapshot(
    {
      contexts: {
        app: { app_memory: 150 * MIB },
        device: { memory_size: 4 * GIB, free_memory: 99 * MIB, low_memory: false },
      },
    },
    null,
    'ios',
  );
  const baseHermes = readHermesMemorySnapshot({
    getInstrumentedStats: () => ({ js_allocatedBytes: 35 * MIB, js_heapSize: 64 * MIB }),
  });

  // Device-wide RAM is 97.6% used by OS file cache, while app uses only ~3.7%: MUST be optimal!
  assert.ok((baseNative.deviceRamUsedPct ?? 0) > 95);
  const optimalResult = resolveMemoryHealthStatus({
    native: baseNative,
    hermes: baseHermes,
    memoryWarningObserved: false,
  });
  assert.equal(optimalResult.health, 'optimal');
  assert.equal(optimalResult.healthSummary, 'App RAM and Hermes heap usage are healthy.');

  // App memory >= 350 MiB -> moderate.
  assert.equal(
    resolveMemoryHealthStatus({
      native: { ...baseNative, appMemoryBytes: 420 * MIB },
      hermes: baseHermes,
      memoryWarningObserved: false,
    }).health,
    'moderate',
  );

  // Hermes allocated >= 85 MiB -> moderate.
  assert.equal(
    resolveMemoryHealthStatus({
      native: baseNative,
      hermes: { ...baseHermes, allocatedBytes: 90 * MIB },
      memoryWarningObserved: false,
    }).health,
    'moderate',
  );

  // App memory >= 650 MiB -> high.
  assert.equal(
    resolveMemoryHealthStatus({
      native: { ...baseNative, appMemoryBytes: 660 * MIB },
      hermes: baseHermes,
      memoryWarningObserved: false,
    }).health,
    'high',
  );

  // Hermes allocated >= 160 MiB -> high.
  assert.equal(
    resolveMemoryHealthStatus({
      native: baseNative,
      hermes: { ...baseHermes, allocatedBytes: 170 * MIB },
      memoryWarningObserved: false,
    }).health,
    'high',
  );

  // OS memoryWarning or native lowMemory flag -> high.
  assert.equal(
    resolveMemoryHealthStatus({
      native: baseNative,
      hermes: baseHermes,
      memoryWarningObserved: true,
    }).health,
    'high',
  );

  assert.equal(
    resolveMemoryHealthStatus({
      native: { ...baseNative, lowMemory: true },
      hermes: baseHermes,
      memoryWarningObserved: false,
    }).health,
    'high',
  );
});

test('collectMemoryDiagnosticsSnapshot defaults skip WebView, subsystems, raw counters, frames, and storage to prevent observer-effect overhead', async () => {
  __resetMemoryPressureForTests();
  __resetDevicePerformanceTierForTests(false);
  __resetMemoryDiagnosticsProbeForTests();

  let webViewProbeInvocations = 0;
  const unregisterProbe = registerChartWebViewMemoryProbe(() => {
    webViewProbeInvocations += 1;
    publishChartWebViewMemoryStats({
      sampledAtMs: Date.now(),
      canvasCount: 2,
      canvasBitmapBytes: 12 * MIB,
    });
  });

  try {
    // Default call MUST NOT wake or probe the Chart WebView.
    const defaultSnap = await collectMemoryDiagnosticsSnapshot();
    assert.equal(webViewProbeInvocations, 0, 'Default snapshot must not invoke WebView probe');
    assert.equal(defaultSnap.webView.mounted, false);
    assert.equal(defaultSnap.native.totalFrames, null);
    assert.equal(defaultSnap.native.storageTotalBytes, null);
    assert.equal(defaultSnap.hermes.rawCounterCount, 0);
    assert.equal(defaultSnap.subsystems.queryCacheTotal, 0);

    // Explicitly opting into includeWebView: true invokes the probe.
    const webViewSnap = await collectMemoryDiagnosticsSnapshot({ includeWebView: true });
    assert.equal(webViewProbeInvocations, 1, 'Opt-in includeWebView must invoke WebView probe');
    assert.equal(webViewSnap.webView.mounted, true);
    assert.equal(webViewSnap.webView.canvasCount, 2);
  } finally {
    unregisterProbe();
  }
});

test('probeDeviceTotalRamOnce safely probes at most once per session and reuses observed RAM', async () => {
  __resetDevicePerformanceTierForTests(false);
  __resetMemoryDiagnosticsProbeForTests();

  // In pure Node (no RNSentry native module), returns null cleanly and latches once per session.
  const first = await probeDeviceTotalRamOnce();
  assert.equal(first, null);
  const second = await probeDeviceTotalRamOnce();
  assert.equal(second, null);

  // If device RAM is already observed, returns it immediately without probing.
  __resetMemoryDiagnosticsProbeForTests();
  reportObservedTotalDeviceRamBytes(4 * GIB);
  assert.equal(getObservedTotalDeviceRamBytes(), 4 * GIB);
  const observed = await probeDeviceTotalRamOnce();
  assert.equal(observed, 4 * GIB);
});

test('collectMemoryDiagnosticsSnapshot, optimizeAppMemoryAndMeasure, and concise report text work cleanly in Node', async () => {
  __resetMemoryPressureForTests();
  __resetDevicePerformanceTierForTests(false);
  __resetMemoryDiagnosticsProbeForTests();

  const reasons: string[] = [];
  const unsub = registerMemoryPressureListener((reason) => {
    reasons.push(reason);
  });

  try {
    const snap = await collectMemoryDiagnosticsSnapshot();
    assert.equal(getLastMemoryDiagnosticsSnapshot(), snap);
    assert.ok(snap.capturedAtMs > 0);
    assert.equal(typeof snap.otaVersion, 'string');
    assert.ok(snap.otaVersion.length > 0);
    assert.equal(snap.hermes.available, false);
    assert.equal(snap.webView.mounted, false);
    assert.ok(snap.subsystems.memoryPressureListeners >= 1);
    assert.equal(shouldConserveDeviceMemory(), false);

    const opt = await optimizeAppMemoryAndMeasure();
    assert.ok(reasons.includes('manual'), 'optimizeAppMemoryAndMeasure must dispatch manual trim');
    assert.equal(opt.appMemoryDeltaBytes, null);
    assert.equal(opt.hermesAllocatedDeltaBytes, null);
    assert.ok(opt.after.subsystems.memoryPressureTrimCount >= 1);

    const report = buildMemoryDiagnosticsReportText(snap);
    assert.match(report, /RTX5 Memory & Performance Report/);
    assert.match(report, /--- App RAM & Memory ---/);
    assert.match(report, /Total App RAM:/);
    assert.match(report, /--- ROM & Storage ---/);
    assert.match(report, /App ROM \(Data \+ Cache\):/);
    assert.match(report, /--- Hermes JS Engine ---/);
    assert.match(report, /JS Allocated \/ Reserved Heap:/);
    // Cluttered device-wide RAM, Chart WebView, and App Caches sections must be omitted.
    assert.doesNotMatch(report, /--- Device & OS RAM ---/);
    assert.doesNotMatch(report, /Used \/ Free RAM:/);
    assert.doesNotMatch(report, /--- Chart WebView & GPU Canvas ---/);
    assert.doesNotMatch(report, /--- App Caches & Retained Subsystems ---/);
    // Ensure no raw tokens or secrets ever leak into the report.
    assert.doesNotMatch(report, /Bearer\s+|EOO_TOKEN|RX5_TOKEN/i);
  } finally {
    unsub();
  }
});

test('Live running RAM session tracking, clock formatting, pub-sub sync, deduplicated live sampling, and overlay store work cleanly', async () => {
  __resetMemoryDiagnosticsProbeForTests();

  // Clock formatting handles valid timestamps and missing/invalid inputs cleanly.
  assert.equal(formatLiveClockTime(null), '—');
  assert.equal(formatLiveClockTime(undefined), '—');
  assert.equal(formatLiveClockTime(0), '—');
  assert.match(formatLiveClockTime(Date.now()), /^\d{2}:\d{2}:\d{2}$/);

  // Scalar-only live session peak/min/count ignores invalid inputs and tracks real observations.
  assert.equal(getLiveRamSessionStats().sampleCount, 0);
  assert.equal(getLiveRamSessionStats().peakAppMemoryBytes, null);

  recordLiveRamObservation(null, 1000);
  recordLiveRamObservation(0, 1001);
  assert.equal(getLiveRamSessionStats().sampleCount, 0);

  recordLiveRamObservation(120 * MIB, 2000);
  recordLiveRamObservation(168 * MIB, 4000);
  recordLiveRamObservation(135 * MIB, 6000);

  const session = getLiveRamSessionStats();
  assert.equal(session.currentAppMemoryBytes, 135 * MIB);
  assert.equal(session.peakAppMemoryBytes, 168 * MIB);
  assert.equal(session.minAppMemoryBytes, 120 * MIB);
  assert.equal(session.lastSampledAtMs, 6000);
  assert.equal(session.sampleCount, 3);

  // Report includes Running Peak App RAM when observed.
  const observedSnap = await collectMemoryDiagnosticsSnapshot();
  const reportWithPeak = buildMemoryDiagnosticsReportText(observedSnap);
  assert.match(reportWithPeak, /Running Peak App RAM:\s*168\.0 MB/);

  resetLiveRamSessionStats();
  assert.equal(getLiveRamSessionStats().sampleCount, 0);
  assert.equal(getLiveRamSessionStats().peakAppMemoryBytes, null);

  // Snapshot pub-sub notifies listeners and cleans up on unsubscribe.
  let receivedCount = 0;
  const unsubSnap = subscribeMemoryDiagnosticsSnapshot(() => {
    receivedCount += 1;
  });
  try {
    const firstLive = await collectLiveRamSample({ force: true });
    assert.equal(receivedCount, 1);

    // Immediate non-forced call within 900ms coalesces and returns the fresh snapshot without double-probing.
    const coalescedLive = await collectLiveRamSample();
    assert.equal(coalescedLive, firstLive);
    assert.equal(receivedCount, 1);

    // Forced call bypasses freshness coalescing and notifies subscribers.
    await collectLiveRamSample({ force: true });
    assert.equal(receivedCount, 2);
  } finally {
    unsubSnap();
  }
  await collectLiveRamSample({ force: true });
  assert.equal(receivedCount, 2, 'unsubscribed listener must no longer fire');

  // Floating Live RAM overlay store defaults to false and toggles cleanly.
  useLiveRamOverlayState.getState().setEnabled(false);
  assert.equal(useLiveRamOverlayState.getState().enabled, false);
  useLiveRamOverlayState.getState().toggle();
  assert.equal(useLiveRamOverlayState.getState().enabled, true);
  useLiveRamOverlayState.getState().setEnabled(false);
  assert.equal(useLiveRamOverlayState.getState().enabled, false);
});
