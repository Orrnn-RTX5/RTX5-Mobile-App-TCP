// =============================================================================
// FILE: src/features/settings/shakeToReport/shakeSubscription.ts
//
// WHAT THIS FILE DOES (in simple words):
// Manages the single app-wide accelerometer subscription for Shake-to-Report.
// Automatically starts listening when the app is active in the foreground,
// stops immediately when the app goes to the background (saving battery), and
// enforces a 3-second cooldown (`SHAKE_COOLDOWN_MS`) plus a `canOpen()` check
// so shaking repeatedly cannot stack multiple Bug Report modals.
// =============================================================================

import { createShakeDetector, type MotionSample } from './shakeDetector';
import { shouldConserveDeviceMemory } from '../../../utils/devicePerformanceTier';

// Minimal sensor and app-lifecycle interfaces so the subscription stays easy to mock in unit tests.
type Subscription = { remove: () => void };

export type ShakeSensor = {
  isAvailableAsync: () => Promise<boolean>;
  setUpdateInterval: (intervalMs: number) => void;
  addListener: (listener: (sample: MotionSample) => void) => Subscription;
};

type Lifecycle = {
  readonly currentState: string | null;
  addEventListener: (event: 'change', listener: (state: string) => void) => Subscription;
};

// Minimum quiet window after opening a bug report before another shake can trigger again.
export const SHAKE_COOLDOWN_MS = 3000;

let cachedPlatformOs: string | null | undefined;
function detectPlatformOs(): string | null {
  if (cachedPlatformOs !== undefined) {
    return cachedPlatformOs;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as { Platform?: { OS?: string } };
    cachedPlatformOs = typeof rn?.Platform?.OS === 'string' ? rn.Platform.OS : null;
  } catch {
    cachedPlatformOs = null;
  }
  return cachedPlatformOs;
}

/** One foreground-only subscription shared by every app screen. */
export function subscribeToShake({ loadSensor, lifecycle, canOpen, onShake, now = Date.now, platform }: {
  loadSensor: () => Promise<ShakeSensor>;
  lifecycle: Lifecycle;
  canOpen: () => boolean;
  onShake: () => void;
  now?: () => number;
  platform?: string;
}): () => void {
  const isIos = (platform ?? detectPlatformOs()) === 'ios';
  const detector = createShakeDetector();
  let sensorSubscription: Subscription | null = null;
  let disposed = false;
  let foreground = isIos
    ? lifecycle.currentState !== 'background'
    : lifecycle.currentState === 'active';
  let generation = 0;
  let lastOpenedAt = -Infinity;

  // Detaches the accelerometer listener, invalidates any in-flight start(), and clears detector history.
  const stop = () => {
    generation += 1;
    sensorSubscription?.remove();
    sensorSubscription = null;
    detector.reset();
  };

  // Lazily loads the accelerometer sensor when foregrounded and routes samples into the shake detector.
  const start = async () => {
    const currentGeneration = ++generation;
    const isCurrent = () => !disposed && foreground && generation === currentGeneration;
    try {
      const sensor = await loadSensor();
      if (!isCurrent() || !await sensor.isAvailableAsync() || !isCurrent()) return;

// 20 Hz on normal devices; step down to ~8.3 Hz (120 ms, still well within the 250 ms
      // detector sample gap) on 2 GB-class / low-memory phones to cut continuous JS bridge wakeups by 60%.
      sensor.setUpdateInterval(shouldConserveDeviceMemory() ? 120 : 50);
      sensorSubscription = sensor.addListener((sample) => {
        if (!isCurrent()) return;
        const time = now();
        if (time - lastOpenedAt < SHAKE_COOLDOWN_MS || !canOpen()) {
          detector.reset();
          return;
        }

        const sampleTime = Number.isFinite(sample.timestamp) ? sample.timestamp! * 1000 : time;
        if (detector.add(sample, sampleTime)) {
          lastOpenedAt = time;
          onShake();
        }
      });
    } catch {
      // No sensor / an older native binary must not interrupt the app.
    }
  };

  // Pause sensor polling whenever the app leaves the foreground and resume when it returns.
  // On iOS, ignore brief 'inactive' transitions (alerts, Face ID, Control Center) so
  // CMMotionManager does not repeatedly tear down and remount.
  const lifecycleSubscription = lifecycle.addEventListener('change', (state) => {
    if (!state || state === 'unknown') return;
    if (isIos && state === 'inactive') return;
    const nextForeground = isIos ? state !== 'background' : state === 'active';
    if (foreground === nextForeground) return;
    foreground = nextForeground;
    stop();
    if (foreground) void start();
  });

  // Start immediately if the app is already active when mounted.
  if (foreground) void start();

  // Return cleanup callback for the hosting React effect.
  return () => {
    disposed = true;
    stop();
    lifecycleSubscription.remove();
  };
}
