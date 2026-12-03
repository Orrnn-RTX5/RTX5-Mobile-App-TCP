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

// React hooks, the saved user settings store, and a helper that runs work when the phone is idle.
import { useEffect, useState } from 'react';
import { useUserPreferences } from '../../state/userPreferences';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import { shouldConserveDeviceMemory } from '../../utils/devicePerformanceTier';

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

    // On 2 GB-class / older devices (or after an OS memoryWarning), skip spinning up
    // an invisible background Chart WebView (~80-120 MB) during idle startup; the Chart
    // WebView still boots cleanly on demand when the user opens the Chart tab.
    if (shouldConserveDeviceMemory()) {
      return undefined;
    }

    // Plan the start for when the phone is idle (after the delay). The returned cancel function
    // runs if the inputs change first.
    return scheduleIdleWork(
      () => setStartupBooted(true),
      {
        delayMs: CHART_SURFACE_STARTUP_BOOT_DELAY_MS,
        timeoutMs: CHART_SURFACE_STARTUP_BOOT_IDLE_TIMEOUT_MS,
      },
    );
  }, [preferencesHydrated, startupBooted, surfaceAlreadyActivated]);

  // Tell the caller if the chart may start now.
  return startupBooted;
}
