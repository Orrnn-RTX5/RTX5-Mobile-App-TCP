// =============================================================================
// FILE: useChartSurfaceStartupBoot.ts
//
// React hook that starts the chart early, in the background, soon after the app opens. The chart
// is drawn in a WebView (a small built-in browser) that is slow to start. If it only started when
// the user first taps the Chart tab, that tap felt slow. This hook says "start now" about one
// second after the saved settings are loaded and the phone is not busy, even while the user is on
// another tab. Then the first visit to Chart can show the chart at once. It only starts the
// WebView; live data work still waits until the Chart screen is really used. The long note above
// the constants explains the full reasoning. Used by ChartScreen.native.tsx to decide if the chart
// WebView may be mounted.
// =============================================================================

// React hooks, platform detection, the saved user settings store, and helpers for idle work and RAM conservation.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { useUserPreferences } from '../../state/userPreferences';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import {
  isChartSurfacePrewarmRequested,
  subscribeChartSurfacePrewarm,
} from './chartSurfacePrewarmController';

// Wait at least 1 second; if the phone never becomes idle, run anyway after at most 3 seconds.
/**
 * Idle-scheduled startup boot for the chart WebView surface.
 *
 * Fresh app opens paid the entire chart cost (WebView document boot,
 * lightweight-charts parse and initChart handshake) on the
 * first Chart tab tap, which made that tap feel multi-second slow. Returning
 * true from this hook lets the surface mount while another tab is visible so
 * that surface work completes at app open; the first Chart visit can then
 * reveal the retained WebView and paint its focused data immediately. Hidden
 * tab scenes keep their full layout size
 * (opacity 0, never display:none), so the WebView boots and paints normally.
 *
 * An unconditional boot-prewarm was removed once before because it competed
 * with the login transition and first tab paint on low-memory devices. This
 * boot therefore holds back until:
 * - preferences have hydrated (the saved chart symbol/timeframe are available,
 *   so the surface boots against the right visual context), and
 * - CHART_SURFACE_STARTUP_BOOT_DELAY_MS has passed since those gates opened
 *   AND the JS thread reports an idle slot (scheduleIdleWork), so the boot
 *   never races startup navigation or the first visible tab's paint.
 *
 * The focused path still owns the boot when the user reaches Chart before the
 * idle boot fires (`surfaceAlreadyActivated` cancels the pending schedule).
 * Everything gated by chartRuntimeActive (including anonymous candle history,
 * quote hooks and positions polling) stays paused. The idle boot only mounts
 * the WebView surface; authenticated retained candle+Bid work still follows
 * its existing session-safe lifecycle.
 */
export const CHART_SURFACE_STARTUP_BOOT_DELAY_MS = 1000;
const CHART_SURFACE_STARTUP_BOOT_IDLE_TIMEOUT_MS = 1500;

/**
 * Returns true once the chart WebView may start in the background. surfaceAlreadyActivated: true
 * when the early start is not needed (for example the user already opened Chart).
 */
export function useChartSurfaceStartupBoot(surfaceAlreadyActivated: boolean): boolean {
  // True once the saved settings (like the last chart symbol and timeframe) are loaded from disk.
  const preferencesHydrated = useUserPreferences((state) => state.hasHydrated);

  // Reactively observe memory conservation transitions (e.g. async startup RAM probe classifying
  // a <= 4 GB device or an OS memoryWarning arriving before the idle boot timer fires).
  const conserveDeviceMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const confirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );

  // True once an explicit user interaction on Quotes (ActionSheet settle or
  // "Chart" tap) requested the Chart WebView surface to warm up on demand.
  const prewarmRequested = useSyncExternalStore(
    subscribeChartSurfacePrewarm,
    isChartSurfacePrewarmRequested,
    () => false,
  );

  // useState is a value the hook remembers; changing it redraws. True once the early start fired.
  const [startupBooted, setStartupBooted] = useState(false);

  // useEffect runs after the screen is drawn and again when the listed values change; the function
  // it returns cleans up (here it cancels a waiting start).
  useEffect(() => {
    // Nothing to schedule: already started, the user already opened Chart, or settings not loaded
    // yet.
    if (startupBooted || surfaceAlreadyActivated || !preferencesHydrated) {
      return undefined;
    }

    // On Android, skip speculative idle background Chromium WebView boot (~100-140 MB PSS) so
    // cold-start RAM stays minimal; the Chart WebView boots cleanly on demand when opened.
    if (Platform.OS === 'android') {
      return undefined;
    }

    // On <= 4 GB-class / older devices (or after an OS memoryWarning), skip spinning up
    // an invisible background Chart WebView (~80-120 MB) during idle startup; the Chart
    // WebView still boots cleanly on demand when the user opens the Chart tab.
    if (shouldConserveDeviceMemory()) {
      return undefined;
    }

    if (conserveDeviceMemory) {
      return undefined;
    }

    if (!confirmedHighRam || !hasConfirmedHighRamDevice()) {
      return undefined;
    }

    // Re-check right before committing so an async RAM probe completing during the idle delay
    // never boots a background WebView on 3-4 GB devices.
    const guardStartupBoot = (commitBoot: () => void) => () => {
      if (Platform.OS === 'android' || shouldConserveDeviceMemory() || !hasConfirmedHighRamDevice()) {
        return;
      }
      commitBoot();
    };

    // Plan the start for when the phone is idle (after the delay). The returned cancel function
    // runs if the inputs change first.
    return scheduleIdleWork(
      guardStartupBoot(
        () => setStartupBooted(true),
      ),
      {
        delayMs: CHART_SURFACE_STARTUP_BOOT_DELAY_MS,
        timeoutMs: CHART_SURFACE_STARTUP_BOOT_IDLE_TIMEOUT_MS,
      },
    );
  }, [confirmedHighRam, conserveDeviceMemory, preferencesHydrated, startupBooted, surfaceAlreadyActivated]);

  // Tell the caller if the chart may start now. On-demand Quotes ActionSheet /
  // Chart taps bypass the cold-start Android idle skip once preferences are
  // hydrated and market demand is allowed (`!surfaceAlreadyActivated`), but
  // Android never boots a brand-new RNCWebView while backgrounded (`RTX5-MOBILE-4D`).
  const allowAndroidActivePrewarm =
    Platform.OS !== 'android' ||
    AppState?.currentState == null ||
    AppState.currentState === 'active';
  return startupBooted || (prewarmRequested && preferencesHydrated && !surfaceAlreadyActivated && allowAndroidActivePrewarm);
}
