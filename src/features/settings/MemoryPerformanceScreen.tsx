// =============================================================================
// FILE: src/features/settings/MemoryPerformanceScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Implements the focused, low-overhead "Memory & Performance" screen showing
// ONLY 3 core areas: actual live running App RAM (iOS phys_footprint / Android
// kernel PSS), ROM / Storage (App ROM + Device ROM usage/free), and Hermes JS
// engine heap/GC metrics. Runs lightweight 2-second live RAM/Hermes polling by
// default while focused in foreground (zero disk walks on live ticks, auto-
// paused in background and during iOS scroll) and provides a native Switch to
// pin a draggable Live Floating RAM Monitor across Quotes, Chart, Trade, and
// History while actively using the app.
//
// WHY IT EXISTS:
// Gives users clear, accurate live visibility into the RTX5 app's real running
// memory footprint and Hermes JS heap without noisy device-wide OS cache
// percentages, continuous SVG redraws, or observer-effect subsystem probing.
// Not retained in SidebarDestinationHost (0 KB RAM when closed).
// =============================================================================

import { useIsFocused } from '@react-navigation/native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import {
  type MemoryDiagnosticsSnapshot,
  type MemoryHealthLevel,
  type MemoryOptimizationResult,
} from '../../services/memoryDiagnostics';
import { useLiveRamOverlayState } from '../../state/liveRamOverlayState';
import { useThemeMode } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { IosSettingsStackBackButton } from '../../ui/components/IosSettingsStackBackButton';
import { Screen } from '../../ui/components/Screen';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT, MAX_FONT_SIZE_MULTIPLIER, TABULAR_NUMS } from '../../ui/theme/typography';
import { isIosScrollPaused, useIosScrollPauseHandlers } from '../../utils/iosScrollPauseState';

type MemoryDiagnosticsModule = typeof import('../../services/memoryDiagnostics');

let cachedMemoryDiagnosticsModule: MemoryDiagnosticsModule | null = null;
function getMemoryDiagnostics(): MemoryDiagnosticsModule {
  if (!cachedMemoryDiagnosticsModule) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    cachedMemoryDiagnosticsModule = require('../../services/memoryDiagnostics') as MemoryDiagnosticsModule;
  }
  return cachedMemoryDiagnosticsModule;
}

const buildMemoryDiagnosticsReportText: MemoryDiagnosticsModule['buildMemoryDiagnosticsReportText'] = (...args) =>
  getMemoryDiagnostics().buildMemoryDiagnosticsReportText(...args);
const collectLiveRamSample: MemoryDiagnosticsModule['collectLiveRamSample'] = (...args) =>
  getMemoryDiagnostics().collectLiveRamSample(...args);
const collectMemoryDiagnosticsSnapshot: MemoryDiagnosticsModule['collectMemoryDiagnosticsSnapshot'] = (...args) =>
  getMemoryDiagnostics().collectMemoryDiagnosticsSnapshot(...args);
const formatDurationMs: MemoryDiagnosticsModule['formatDurationMs'] = (...args) =>
  getMemoryDiagnostics().formatDurationMs(...args);
const formatLiveClockTime: MemoryDiagnosticsModule['formatLiveClockTime'] = (...args) =>
  getMemoryDiagnostics().formatLiveClockTime(...args);
const formatMemoryBytes: MemoryDiagnosticsModule['formatMemoryBytes'] = (...args) =>
  getMemoryDiagnostics().formatMemoryBytes(...args);
const formatMemoryPercent: MemoryDiagnosticsModule['formatMemoryPercent'] = (...args) =>
  getMemoryDiagnostics().formatMemoryPercent(...args);
const getLastMemoryDiagnosticsSnapshot: MemoryDiagnosticsModule['getLastMemoryDiagnosticsSnapshot'] = (...args) =>
  getMemoryDiagnostics().getLastMemoryDiagnosticsSnapshot(...args);
const getLiveRamSessionStats: MemoryDiagnosticsModule['getLiveRamSessionStats'] = (...args) =>
  getMemoryDiagnostics().getLiveRamSessionStats(...args);
const optimizeAppMemoryAndMeasure: MemoryDiagnosticsModule['optimizeAppMemoryAndMeasure'] = (...args) =>
  getMemoryDiagnostics().optimizeAppMemoryAndMeasure(...args);
const subscribeMemoryDiagnosticsSnapshot: MemoryDiagnosticsModule['subscribeMemoryDiagnosticsSnapshot'] = (...args) =>
  getMemoryDiagnostics().subscribeMemoryDiagnosticsSnapshot(...args);

// Live polling interval (2 seconds) for real-time running App RAM & Hermes monitoring.
const LIVE_POLLING_INTERVAL_MS = 2000;

// Bounded fallback delay for post-transition snapshot collection on iOS push animations.
const POST_TRANSITION_SAMPLE_FALLBACK_MS = 280;

// Paint Header + Hero Summary + Optimize/Copy action row on Frame 0 during the native
// push transition and mount below-the-fold detail cards + Switch after the slide finishes.
const MEMORY_DETAILS_DEFER_MS = 260;

// Duration (2 seconds) to show "Copied" confirmation after copying report.
const COPY_CONFIRMATION_DURATION_MS = 2000;

const ACCENT_BLUE = '#3B82F6';
const ACCENT_PURPLE = '#8B5CF6';
const ACCENT_GREEN = '#10B981';
const ACCENT_AMBER = '#F59E0B';
const ACCENT_RED = '#EF4444';

type TelemetryRow = {
  label: string;
  value: string;
};

function formatDeltaSummary(deltaBytes: number | null): string {
  if (deltaBytes === null || !Number.isFinite(deltaBytes)) {
    return '';
  }
  if (deltaBytes === 0) {
    return ' (0 B)';
  }
  return deltaBytes > 0
    ? ` (-${formatMemoryBytes(deltaBytes)})`
    : ` (+${formatMemoryBytes(Math.abs(deltaBytes))})`;
}

const HEALTH_BADGE_STYLES: Record<
  MemoryHealthLevel,
  { bg: string; text: string; key: 'Optimal' | 'Moderate' | 'High Pressure' }
> = {
  optimal: { bg: 'rgba(16, 185, 129, 0.15)', text: ACCENT_GREEN, key: 'Optimal' },
  moderate: { bg: 'rgba(245, 158, 11, 0.15)', text: ACCENT_AMBER, key: 'Moderate' },
  high: { bg: 'rgba(239, 68, 68, 0.15)', text: ACCENT_RED, key: 'High Pressure' },
};

const HealthBadge = memo(function HealthBadge({
  health,
  label,
}: {
  health: MemoryHealthLevel;
  label: string;
}) {
  const cfg = HEALTH_BADGE_STYLES[health];
  return (
    <View style={[styles.healthBadge, { backgroundColor: cfg.bg }]}>
      <Text style={[styles.healthBadgeText, { color: cfg.text }]}>{label}</Text>
    </View>
  );
});

const KpiTile = memo(function KpiTile({
  label,
  value,
  subtitle,
  tileBg,
  textColor,
  mutedColor,
}: {
  label: string;
  value: string;
  subtitle: string;
  tileBg: string;
  textColor: string;
  mutedColor: string;
}) {
  return (
    <View style={[styles.kpiTile, { backgroundColor: tileBg }]}>
      <Text style={[styles.kpiLabel, { color: mutedColor }]} numberOfLines={1}>
        {label}
      </Text>
      <Text
        style={[styles.kpiValue, { color: textColor }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.78}
      >
        {value}
      </Text>
      <Text
        style={[styles.kpiSubtitle, { color: mutedColor }]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
      >
        {subtitle}
      </Text>
    </View>
  );
});

const ProgressBarRow = memo(function ProgressBarRow({
  label,
  percentage,
  color,
  textColor,
  mutedColor,
  trackColor,
  isLast,
}: {
  label: string;
  percentage: number | null;
  color: string;
  textColor: string;
  mutedColor: string;
  trackColor: string;
  isLast?: boolean;
}) {
  const clampedPct =
    percentage !== null && Number.isFinite(percentage)
      ? Math.max(0, Math.min(100, percentage))
      : 0;

  return (
    <View style={isLast ? styles.progressRowLast : styles.progressRow}>
      <View style={styles.progressHeader}>
        <Text style={[styles.progressLabel, { color: mutedColor }]}>{label}</Text>
        <Text style={[styles.progressPct, { color: textColor }]}>
          {formatMemoryPercent(percentage)}
        </Text>
      </View>
      <View style={[styles.progressTrack, { backgroundColor: trackColor }]}>
        <View
          style={[
            styles.progressFill,
            {
              width: `${clampedPct}%`,
              backgroundColor: color,
            },
          ]}
        />
      </View>
    </View>
  );
});

const TelemetryRowItem = memo(function TelemetryRowItem({
  label,
  value,
  textColor,
  mutedColor,
  borderColor,
  isLast,
}: {
  label: string;
  value: string;
  textColor: string;
  mutedColor: string;
  borderColor: string;
  isLast: boolean;
}) {
  return (
    <View
      style={[
        styles.telemetryRow,
        !isLast && { borderBottomWidth: 1, borderBottomColor: borderColor },
      ]}
    >
      <Text style={[styles.telemetryLabel, { color: mutedColor }]}>{label}</Text>
      <Text style={[styles.telemetryValue, { color: textColor }]}>{value}</Text>
    </View>
  );
});

/**
 * Simplified Memory & Performance diagnostics screen showing actual app RAM
 * usage, total app memory status, and Hermes JS heap metrics.
 */
export function MemoryPerformanceScreen() {
  const isFocused = useIsFocused();
  const themeMode = useThemeMode();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  // Dark/light theme color tokens.
  const T = themeMode === 'light' ? GLight : GDark;
  const cardBg = themeMode === 'dark' ? '#1E1E1E' : GLight.glass2;
  const tileBg = themeMode === 'dark' ? 'rgba(255, 255, 255, 0.06)' : T.glass1;
  const optimizeButtonBg =
    themeMode === 'dark' ? 'rgba(59, 130, 246, 0.16)' : 'rgba(59, 130, 246, 0.10)';
  const resultBannerBg =
    themeMode === 'dark' ? 'rgba(16, 185, 129, 0.12)' : 'rgba(16, 185, 129, 0.08)';
  const switchOffTrack = themeMode === 'dark' ? 'rgba(255, 255, 255, 0.18)' : 'rgba(15, 23, 42, 0.16)';
  const switchOnTrack = 'rgba(16, 185, 129, 0.42)';
  const switchThumbOff = themeMode === 'dark' ? '#E2E8F0' : '#FFFFFF';

  // Floating Live RAM Monitor overlay state (persists across Quotes, Chart, Trade, History).
  const isFloatingOverlayEnabled = useLiveRamOverlayState((state) => state.enabled);
  const setFloatingOverlayEnabled = useLiveRamOverlayState((state) => state.setEnabled);

  // Pause background native/store work while dragging/flinging on iOS.
  const iosScrollPauseHandlers = useIosScrollPauseHandlers();

  // Current memory snapshot from diagnostics service (seeded from last cached snapshot to prevent Frame-0 jump).
  const [snapshot, setSnapshot] = useState<MemoryDiagnosticsSnapshot | null>(() =>
    getLastMemoryDiagnosticsSnapshot(),
  );

  // Live polling enabled/disabled toggle (default: live 2s running RAM telemetry).
  const [isLivePolling, setIsLivePolling] = useState(true);

  // Track foreground app state so polling pauses in background and resumes cleanly in foreground.
  const [isAppActive, setIsAppActive] = useState(() => AppState.currentState === 'active');

  // Pull-to-refresh indicator state.
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Whether "Optimize & Free Memory" is currently running.
  const [isOptimizing, setIsOptimizing] = useState(false);

  // Last optimization result to show in result banner.
  const [lastOptimizationResult, setLastOptimizationResult] =
    useState<MemoryOptimizationResult | null>(null);

  // Whether "Copy Report" confirmation is showing.
  const [copyConfirmationVisible, setCopyConfirmationVisible] = useState(false);

  // Defer below-the-fold telemetry cards and native Switch strictly past the ~250ms push slide.
  const [detailsReady, setDetailsReady] = useState(
    Platform.OS !== 'android' && Platform.OS !== 'ios',
  );
  useEffect(() => {
    if (detailsReady || !isFocused) {
      return undefined;
    }
    const timerId = setTimeout(() => {
      setDetailsReady(true);
    }, MEMORY_DETAILS_DEFER_MS);
    return () => clearTimeout(timerId);
  }, [detailsReady, isFocused]);

  // Ref to hold the live polling interval ID.
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Ref to guard overlapping async collection passes.
  const isCollectingRef = useRef(false);

  // Ref to clear clipboard confirmation timer cleanly on unmount.
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Ref to track if component is mounted (to prevent state updates after unmount).
  const isMountedRef = useRef(true);

  // Ref tracking whether a fresh snapshot has been collected during this visit.
  const hasSnapshotRef = useRef(false);

  /**
   * Collects a full snapshot including App/Device ROM storage (used on initial open,
   * manual pull-to-refresh, and post-optimization).
   */
  const collectFullSnapshot = useCallback(async (force = false) => {
    if (isCollectingRef.current) return;
    if (!force && Platform.OS === 'ios' && isIosScrollPaused()) return;
    isCollectingRef.current = true;

    try {
      const newSnapshot = await collectMemoryDiagnosticsSnapshot({
        includeStorage: true,
        forceRefreshStorage: force,
      });
      if (!isMountedRef.current) return;

      setSnapshot(newSnapshot);
      hasSnapshotRef.current = true;
    } catch {
      // Diagnostics collection failed gracefully; preserve last valid snapshot.
    } finally {
      isCollectingRef.current = false;
    }
  }, []);

  /**
   * Ultra-lightweight 2s live running RAM & Hermes tick (zero disk walks, preserves ROM,
   * reads kernel `/proc/self/smaps_rollup` directly on Android, skips while iOS scrolls).
   */
  const collectLiveTick = useCallback(async () => {
    if (isCollectingRef.current) return;
    if (Platform.OS === 'ios' && isIosScrollPaused()) return;
    isCollectingRef.current = true;

    try {
      const nextSnapshot = await collectLiveRamSample();
      if (!isMountedRef.current) return;

      setSnapshot(nextSnapshot);
      hasSnapshotRef.current = true;
    } catch {
      // Preserve last valid snapshot on transient probe failure.
    } finally {
      isCollectingRef.current = false;
    }
  }, []);

  /**
   * Pull-to-refresh handler for immediate manual re-sampling (including fresh ROM scan).
   */
  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await collectFullSnapshot(true);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, [collectFullSnapshot]);

  /**
   * Runs the "Optimize & Free Memory" routine and displays exact before/after deltas.
   */
  const handleOptimizeMemory = useCallback(async () => {
    if (isOptimizing) return;
    setIsOptimizing(true);
    setLastOptimizationResult(null);

    try {
      // Yield one frame so the ActivityIndicator paints smoothly before native probes/GC run.
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      if (!isMountedRef.current) return;

      const result = await optimizeAppMemoryAndMeasure({ includeStorage: true });
      if (!isMountedRef.current) return;

      setLastOptimizationResult(result);
      setSnapshot(result.after);
      hasSnapshotRef.current = true;
    } catch {
      // Optimization failed silently without crashing.
    } finally {
      if (isMountedRef.current) {
        setIsOptimizing(false);
      }
    }
  }, [isOptimizing]);

  /**
   * Copies the concise redacted diagnostics report to clipboard.
   */
  const handleCopyReport = useCallback(async () => {
    if (!snapshot) return;

    try {
      // Dynamically require expo-clipboard to avoid static dependency in Node tests.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const Clipboard = require('expo-clipboard') as {
        setStringAsync: (text: string) => Promise<boolean>;
      };
      const reportText = buildMemoryDiagnosticsReportText(snapshot);
      await Clipboard.setStringAsync(reportText);

      if (!isMountedRef.current) return;
      setCopyConfirmationVisible(true);
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) {
          setCopyConfirmationVisible(false);
        }
      }, COPY_CONFIRMATION_DURATION_MS);
    } catch {
      // Clipboard API unavailable or failed.
    }
  }, [snapshot]);

  const handleToggleLivePolling = useCallback(() => {
    setIsLivePolling((prev) => !prev);
  }, []);

  /**
   * Tracks mounted lifecycle, syncs shared live snapshots, and clears pending timers on unmount.
   */
  useEffect(() => {
    isMountedRef.current = true;
    const unsubscribe = subscribeMemoryDiagnosticsSnapshot((next) => {
      if (isMountedRef.current) {
        setSnapshot(next);
      }
    });
    return () => {
      isMountedRef.current = false;
      unsubscribe();
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  /**
   * Stops polling when app goes to background and resumes cleanly on foreground return.
   */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      setIsAppActive(active);
      if (state !== 'active' && pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    });

    return () => {
      subscription.remove();
    };
  }, []);

  /**
   * Collects an initial full snapshot (including ROM) after the native push transition settles
   * so iOS `RNSentry.fetchNativeDeviceContexts()` on `dispatch_get_main_queue()` never stalls
   * the UIKit slide-in animation, then drives lightweight 2-second live RAM/Hermes updates
   * while focused in foreground (stopping immediately on blur, pause, background, or unmount).
   */
  useEffect(() => {
    if (!isFocused) {
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let initialTriggered = false;
    let rafId: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const startLiveLoopIfEligible = () => {
      if (cancelled || !isLivePolling || !isAppActive) {
        return;
      }
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
      }
      pollIntervalRef.current = setInterval(collectLiveTick, LIVE_POLLING_INTERVAL_MS);
    };

    const runInitialAndStartLoop = () => {
      if (cancelled || initialTriggered) return;
      initialTriggered = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      void collectFullSnapshot(true);
      startLiveLoopIfEligible();
    };

    const schedulePostTransition = (task: () => void) => {
      if (Platform.OS === 'ios' || Platform.OS === 'android') {
        // Defer past UIKit's `ios_from_right` and Android's ScreenStackFragment push
        // animations using RN 0.88-safe timers + rAF so native memory/ROM probes never
        // stall Frame 0 of the Settings transition.
        fallbackTimer = setTimeout(() => {
          fallbackTimer = null;
          if (cancelled) return;
          if (typeof requestAnimationFrame === 'function') {
            rafId = requestAnimationFrame(() => {
              rafId = null;
              if (!cancelled) task();
            });
          } else {
            task();
          }
        }, POST_TRANSITION_SAMPLE_FALLBACK_MS);
      } else {
        task();
      }
    };

    if (!hasSnapshotRef.current) {
      schedulePostTransition(runInitialAndStartLoop);
    } else if (isLivePolling && isAppActive) {
      schedulePostTransition(() => {
        void collectLiveTick();
        startLiveLoopIfEligible();
      });
    } else if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }

    return () => {
      cancelled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pollIntervalRef.current) {
        clearInterval(pollIntervalRef.current);
        pollIntervalRef.current = null;
      }
    };
  }, [isFocused, isLivePolling, isAppActive, collectFullSnapshot, collectLiveTick]);

  const hardwareMetaStrip = useMemo(() => {
    if (!snapshot) return '';
    const updatedClock = formatLiveClockTime(snapshot.capturedAtMs);
    return [
      snapshot.native.osName && snapshot.native.osVersion
        ? `${snapshot.native.osName} ${snapshot.native.osVersion}`
        : snapshot.platform,
      `OTA v${snapshot.otaVersion}`,
      snapshot.nativeVersion
        ? `Native ${snapshot.nativeVersion}${snapshot.nativeBuild ? ` (${snapshot.nativeBuild})` : ''}`
        : null,
      updatedClock !== '—' ? `${t('Updated')} ${updatedClock}` : null,
    ]
      .filter(Boolean)
      .join(' • ');
  }, [snapshot, t]);

  const appMemoryRows = useMemo<TelemetryRow[]>(() => {
    if (!snapshot) return [];
    const sessionStats = getLiveRamSessionStats();
    const hasPressure =
      snapshot.session.memoryWarningObserved || snapshot.native.lowMemory === true;
    const rows: TelemetryRow[] = [
      {
        label: t('Total App RAM'),
        value: formatMemoryBytes(snapshot.native.appMemoryBytes),
      },
    ];
    if (sessionStats.peakAppMemoryBytes !== null) {
      rows.push({
        label: t('Running Peak RAM'),
        value: formatMemoryBytes(sessionStats.peakAppMemoryBytes),
      });
    }
    if (snapshot.native.appPrivateMemoryBytes !== null) {
      rows.push({
        label: t('Private App RAM'),
        value: formatMemoryBytes(snapshot.native.appPrivateMemoryBytes),
      });
    }
    rows.push(
      {
        label: t('App Share of Device RAM'),
        value: formatMemoryPercent(snapshot.native.appShareOfDeviceRamPct),
      },
      {
        label: t('Memory Source'),
        value: snapshot.native.appMemoryLabel,
      },
      {
        label: t('OS Memory Pressure'),
        value: hasPressure ? t('Yes') : t('No'),
      },
    );
    return rows;
  }, [snapshot, t]);

  const romRows = useMemo<TelemetryRow[]>(() => {
    if (!snapshot) return [];
    const rows: TelemetryRow[] = [
      {
        label: t('App ROM (Data + Cache)'),
        value: formatMemoryBytes(snapshot.native.appStorageBytes),
      },
    ];
    if (snapshot.native.appDocumentsBytes !== null) {
      rows.push({
        label: t('App Data'),
        value: formatMemoryBytes(snapshot.native.appDocumentsBytes),
      });
    }
    if (snapshot.native.appCacheBytes !== null) {
      rows.push({
        label: t('App Cache'),
        value: formatMemoryBytes(snapshot.native.appCacheBytes),
      });
    }
    rows.push(
      {
        label: t('ROM Used / Total'),
        value:
          snapshot.native.storageUsedBytes !== null && snapshot.native.storageTotalBytes !== null
            ? `${formatMemoryBytes(snapshot.native.storageUsedBytes)} / ${formatMemoryBytes(snapshot.native.storageTotalBytes)}`
            : formatMemoryBytes(snapshot.native.storageTotalBytes),
      },
      {
        label: t('ROM Free'),
        value: formatMemoryBytes(snapshot.native.storageFreeBytes),
      },
      {
        label: t('ROM Utilization'),
        value: formatMemoryPercent(snapshot.native.storageUsedPct),
      },
    );
    return rows;
  }, [snapshot, t]);

  const hermesRows = useMemo<TelemetryRow[]>(() => {
    if (!snapshot) return [];
    const engineGcLabel =
      snapshot.hermes.ossReleaseVersion || snapshot.hermes.gcName
        ? `${snapshot.hermes.ossReleaseVersion ?? '—'} / ${snapshot.hermes.gcName ?? '—'}`
        : '—';
    return [
      {
        label: t('JS Allocated'),
        value: formatMemoryBytes(snapshot.hermes.allocatedBytes),
      },
      {
        label: t('JS Reserved Heap'),
        value: formatMemoryBytes(snapshot.hermes.heapSizeBytes),
      },
      {
        label: t('Heap Utilization'),
        value: formatMemoryPercent(snapshot.hermes.heapUtilizationPct),
      },
      {
        label: t('External Native Bytes'),
        value: formatMemoryBytes(snapshot.hermes.externalBytes),
      },
      {
        label: t('Cumulative Allocated'),
        value: formatMemoryBytes(snapshot.hermes.totalAllocatedBytes),
      },
      {
        label: t('Total GC Cycles'),
        value: snapshot.hermes.numGCs !== null ? String(snapshot.hermes.numGCs) : '—',
      },
      {
        label: t('GC Time & CPU Time'),
        value: `${formatDurationMs(snapshot.hermes.gcTimeMs)} / ${formatDurationMs(snapshot.hermes.gcCpuTimeMs)}`,
      },
      {
        label: t('Engine & GC'),
        value: engineGcLabel,
      },
    ];
  }, [snapshot, t]);

  const appRamSubtitle = snapshot
    ? snapshot.native.appShareOfDeviceRamPct !== null
      ? `${formatMemoryPercent(snapshot.native.appShareOfDeviceRamPct)} ${t('of device RAM')}`
      : t('App Process RAM')
    : '';

  const romTileValue = snapshot
    ? snapshot.native.appStorageBytes !== null
      ? formatMemoryBytes(snapshot.native.appStorageBytes)
      : formatMemoryBytes(snapshot.native.storageUsedBytes ?? snapshot.native.storageFreeBytes)
    : '—';

  const romTileSubtitle = snapshot
    ? snapshot.native.storageFreeBytes !== null
      ? `${formatMemoryBytes(snapshot.native.storageFreeBytes)} ${t('free')}`
      : t('App Storage')
    : '';

  const scrollContentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: insets.bottom + 24,
    }),
    [insets.bottom, insets.left, insets.right],
  );

  const scrollRefreshControl = useMemo(
    () => (
      <RefreshControl
        refreshing={isRefreshing}
        onRefresh={handleManualRefresh}
        tintColor={T.textMuted}
      />
    ),
    [T.textMuted, handleManualRefresh, isRefreshing],
  );

  return (
    <Screen noBottomInset>
      {/* Top Header with Native Stack Back Button and Live 2s Toggle */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insets.top + 12,
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        <IosSettingsStackBackButton
          color={T.text}
          latencyLabel="memory-performance-back"
          fallbackHref="/(tabs)/settings"
        />
        <Text
          style={[styles.headerTitle, { color: T.text }]}
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
        >
          {t('Memory & Performance')}
        </Text>
        <FastPressable
          onPress={handleToggleLivePolling}
          hitSlop={10}
          latencyLabel="memory-performance-live-toggle"
          accessibilityRole="button"
          style={[
            styles.liveChip,
            {
              backgroundColor: isLivePolling ? 'rgba(16, 185, 129, 0.15)' : tileBg,
            },
          ]}
        >
          <View
            style={[
              styles.liveDot,
              { backgroundColor: isLivePolling ? ACCENT_GREEN : T.textMuted },
            ]}
          />
          <Text
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
            style={[
              styles.liveChipText,
              { color: isLivePolling ? ACCENT_GREEN : T.textMuted },
            ]}
          >
            {isLivePolling ? t('Live 2s') : t('Paused')}
          </Text>
        </FastPressable>
      </View>

      <ScrollView
        style={styles.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        refreshControl={scrollRefreshControl}
        contentContainerStyle={scrollContentContainerStyle}
        {...iosScrollPauseHandlers}
      >
        {/* Hero Summary Card */}
        <View style={[styles.heroCard, { backgroundColor: cardBg }]}>
          <View style={styles.healthRow}>
            {snapshot ? (
              <HealthBadge
                health={snapshot.health}
                label={t(HEALTH_BADGE_STYLES[snapshot.health].key)}
              />
            ) : null}
            <Text style={[styles.healthSummaryText, { color: T.textMuted }]}>
              {snapshot?.healthSummary ?? t('Collecting telemetry...')}
            </Text>
          </View>

          {hardwareMetaStrip.length > 0 && (
            <Text style={[styles.metaStripText, { color: T.textMuted }]}>
              {hardwareMetaStrip}
            </Text>
          )}

          {/* 3 KPI Tiles ONLY: App RAM, App ROM, & Hermes Heap */}
          {snapshot && (
            <View style={styles.kpiRow}>
              <KpiTile
                label={t('App RAM Usage')}
                value={formatMemoryBytes(snapshot.native.appMemoryBytes)}
                subtitle={appRamSubtitle}
                tileBg={tileBg}
                textColor={T.text}
                mutedColor={T.textMuted}
              />
              <KpiTile
                label={t('App ROM')}
                value={romTileValue}
                subtitle={romTileSubtitle}
                tileBg={tileBg}
                textColor={T.text}
                mutedColor={T.textMuted}
              />
              <KpiTile
                label={t('Hermes Heap')}
                value={formatMemoryBytes(snapshot.hermes.allocatedBytes)}
                subtitle={`${t('Reserved')}: ${formatMemoryBytes(snapshot.hermes.heapSizeBytes)}`}
                tileBg={tileBg}
                textColor={T.text}
                mutedColor={T.textMuted}
              />
            </View>
          )}

          {/* Progress Bars: App RAM Share, ROM Usage & Hermes Heap Utilization */}
          {snapshot && (
            <>
              <ProgressBarRow
                label={t('App RAM Share')}
                percentage={snapshot.native.appShareOfDeviceRamPct}
                color={ACCENT_BLUE}
                textColor={T.text}
                mutedColor={T.textMuted}
                trackColor={T.borderSubtle}
              />
              <ProgressBarRow
                label={t('ROM Usage')}
                percentage={snapshot.native.storageUsedPct}
                color={ACCENT_PURPLE}
                textColor={T.text}
                mutedColor={T.textMuted}
                trackColor={T.borderSubtle}
              />
              <ProgressBarRow
                label={t('Hermes Heap Utilization')}
                percentage={snapshot.hermes.heapUtilizationPct}
                color={ACCENT_GREEN}
                textColor={T.text}
                mutedColor={T.textMuted}
                trackColor={T.borderSubtle}
                isLast
              />
            </>
          )}
        </View>

        {/* Primary Action Row */}
        <View style={styles.actionRow}>
          <FastPressable
            onPress={handleOptimizeMemory}
            disabled={isOptimizing}
            latencyLabel="memory-performance-optimize"
            accessibilityRole="button"
            style={[styles.actionButton, { backgroundColor: optimizeButtonBg }]}
          >
            {isOptimizing ? (
              <ActivityIndicator color={ACCENT_BLUE} />
            ) : (
              <Text
                maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                style={[styles.actionButtonText, { color: ACCENT_BLUE }]}
              >
                {t('Optimize & Free Memory')}
              </Text>
            )}
          </FastPressable>

          <FastPressable
            onPress={handleCopyReport}
            disabled={!snapshot}
            latencyLabel="memory-performance-copy"
            accessibilityRole="button"
            style={[styles.actionButton, { backgroundColor: cardBg }]}
          >
            <Text
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
              style={[styles.actionButtonText, { color: T.text }]}
            >
              {copyConfirmationVisible ? t('Copied') : t('Copy Report')}
            </Text>
          </FastPressable>
        </View>

        {/* Below-the-fold Live Floating Monitor + Telemetry Breakdown cards (mounted after push settles) */}
        {detailsReady ? (
          <>
            {/* Live Floating RAM Monitor Toggle (watch live running RAM across Quotes, Chart, Trade & History) */}
            <View style={[styles.overlayToggleCard, { backgroundColor: cardBg }]}>
              <View style={styles.overlayToggleCopy}>
                <Text style={[styles.overlayToggleTitle, { color: T.text }]}>
                  {t('Live Floating RAM Monitor')}
                </Text>
                <Text style={[styles.overlayToggleSub, { color: T.textMuted }]}>
                  {t('Show live running RAM & Hermes while using Quotes, Chart, Trade & History')}
                </Text>
              </View>
              <Switch
                testID="memory-performance-floating-overlay-toggle"
                value={isFloatingOverlayEnabled}
                onValueChange={setFloatingOverlayEnabled}
                trackColor={{ false: switchOffTrack, true: switchOnTrack }}
                thumbColor={isFloatingOverlayEnabled ? ACCENT_GREEN : switchThumbOff}
                ios_backgroundColor={switchOffTrack}
              />
            </View>

            {/* Last Optimization Result Banner */}
            {lastOptimizationResult && (
              <View style={[styles.resultBanner, { backgroundColor: resultBannerBg }]}>
                <Text style={[styles.resultBannerTitle, { color: T.text }]}>
                  {t('Optimization Complete')}
                </Text>
                <Text style={[styles.resultBannerLine, { color: T.textMuted }]}>
                  {t('App Memory')}:{' '}
                  {formatMemoryBytes(lastOptimizationResult.before.native.appMemoryBytes)} →{' '}
                  {formatMemoryBytes(lastOptimizationResult.after.native.appMemoryBytes)}
                  {formatDeltaSummary(lastOptimizationResult.appMemoryDeltaBytes)}
                </Text>
                <Text style={[styles.resultBannerLine, { color: T.textMuted }]}>
                  {t('Hermes Allocated')}:{' '}
                  {formatMemoryBytes(lastOptimizationResult.before.hermes.allocatedBytes)} →{' '}
                  {formatMemoryBytes(lastOptimizationResult.after.hermes.allocatedBytes)}
                  {formatDeltaSummary(lastOptimizationResult.hermesAllocatedDeltaBytes)}
                </Text>
                <Text style={[styles.resultBannerLine, { color: T.textMuted }]}>
                  {t('Inactive Queries Removed')}: {lastOptimizationResult.removedQueries} · GC:{' '}
                  {lastOptimizationResult.gcInvoked ? t('Yes') : t('Auto')}
                </Text>
              </View>
            )}

            {/* Card 1: App RAM & Memory */}
            {snapshot && (
              <View style={[styles.sectionCard, { backgroundColor: cardBg }]}>
                <View style={[styles.sectionHeader, { borderBottomColor: T.borderSubtle }]}>
                  <Text style={[styles.sectionTitle, { color: T.text }]}>
                    {t('App RAM & Memory')}
                  </Text>
                </View>
                {appMemoryRows.map((row, idx) => (
                  <TelemetryRowItem
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    textColor={T.text}
                    mutedColor={T.textMuted}
                    borderColor={T.borderSubtle}
                    isLast={idx === appMemoryRows.length - 1}
                  />
                ))}
              </View>
            )}

            {/* Card 2: ROM & Storage */}
            {snapshot && (
              <View style={[styles.sectionCard, { backgroundColor: cardBg }]}>
                <View style={[styles.sectionHeader, { borderBottomColor: T.borderSubtle }]}>
                  <Text style={[styles.sectionTitle, { color: T.text }]}>
                    {t('ROM & Storage')}
                  </Text>
                </View>
                {romRows.map((row, idx) => (
                  <TelemetryRowItem
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    textColor={T.text}
                    mutedColor={T.textMuted}
                    borderColor={T.borderSubtle}
                    isLast={idx === romRows.length - 1}
                  />
                ))}
              </View>
            )}

            {/* Card 3: Hermes JS Engine */}
            {snapshot && (
              <View style={[styles.sectionCard, { backgroundColor: cardBg }]}>
                <View style={[styles.sectionHeader, { borderBottomColor: T.borderSubtle }]}>
                  <Text style={[styles.sectionTitle, { color: T.text }]}>
                    {t('Hermes JS Engine')}
                  </Text>
                </View>
                {hermesRows.map((row, idx) => (
                  <TelemetryRowItem
                    key={row.label}
                    label={row.label}
                    value={row.value}
                    textColor={T.text}
                    mutedColor={T.textMuted}
                    borderColor={T.borderSubtle}
                    isLast={idx === hermesRows.length - 1}
                  />
                ))}
              </View>
            )}
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
    minHeight: 0,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerTitle: {
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.uiSemibold,
    flex: 1,
    textAlign: 'center',
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  liveChipText: {
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  heroCard: {
    marginHorizontal: 16,
    borderRadius: 24,
    padding: 18,
    marginBottom: 18,
  },
  healthRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    marginBottom: 12,
  },
  healthBadge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  healthBadgeText: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  healthSummaryText: {
    fontSize: FONT_SIZE.xs,
    flex: 1,
    textAlign: 'right',
  },
  metaStripText: {
    fontSize: FONT_SIZE.xs,
    marginBottom: 16,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  kpiTile: {
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderRadius: 14,
  },
  kpiLabel: {
    fontSize: FONT_SIZE.xs,
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontVariant: TABULAR_NUMS,
  },
  kpiSubtitle: {
    fontSize: FONT_SIZE.xs,
    marginTop: 4,
    fontVariant: TABULAR_NUMS,
  },
  progressRow: {
    marginBottom: 12,
  },
  progressRowLast: {
    marginBottom: 0,
  },
  progressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  progressLabel: {
    fontSize: FONT_SIZE.sm,
  },
  progressPct: {
    fontSize: FONT_SIZE.sm,
    fontVariant: TABULAR_NUMS,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 18,
  },
  actionButton: {
    flex: 1,
    minHeight: 48,
    padding: 14,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionButtonText: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  overlayToggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 18,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 18,
  },
  overlayToggleCopy: {
    flex: 1,
  },
  overlayToggleTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
    marginBottom: 2,
  },
  overlayToggleSub: {
    fontSize: FONT_SIZE.xs,
    lineHeight: 16,
  },
  resultBanner: {
    marginHorizontal: 16,
    marginBottom: 18,
    padding: 14,
    borderRadius: 14,
    borderLeftWidth: 3,
    borderLeftColor: ACCENT_GREEN,
  },
  resultBannerTitle: {
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.uiSemibold,
    marginBottom: 6,
  },
  resultBannerLine: {
    fontSize: FONT_SIZE.xs,
    fontVariant: TABULAR_NUMS,
  },
  sectionCard: {
    marginHorizontal: 16,
    marginBottom: 18,
    borderRadius: 24,
    overflow: 'hidden',
  },
  sectionHeader: {
    padding: 16,
    borderBottomWidth: 1,
  },
  sectionTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  telemetryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  telemetryLabel: {
    fontSize: FONT_SIZE.sm,
    flex: 1,
  },
  telemetryValue: {
    fontSize: FONT_SIZE.sm,
    fontVariant: TABULAR_NUMS,
    flex: 1,
    textAlign: 'right',
  },
});
