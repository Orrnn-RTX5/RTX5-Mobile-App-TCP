// =============================================================================
// FILE: src/ui/components/RetainedRoutePrewarm.tsx
// PURPOSE: Context provider (`RetainedRoutePrewarmProvider`) that coordinates
//   when hidden root-retained screens (unfocused tabs and sidebar destinations)
//   are allowed to speculatively build their heavy UI trees in the background.
// UI ROLE:
//   - Waits until BOTH the global startup work gate (`isStartupBackgroundWorkAllowed`,
//     which pauses during login/broker-selection dialogs and startup critical
//     paths) AND the first visual paint + idle callback (`firstPaintComplete`)
//     have finished before opening the prewarm gate.
//   - Provides a stable external-store gate (`prewarmGateStore.gate`) via
//     context so flipping the gate never forces already-mounted retained screens
//     to re-render.
// =============================================================================

// Import React hooks and `PropsWithChildren` type for the provider component.
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';

// Import single-frame visual RAF scheduler so prewarming waits until after the first painted frame.
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';

// Import idle-time scheduler to defer `firstPaintComplete` until the JS thread is idle after first paint.
import { scheduleIdleWork } from '../../utils/startupScheduler';

// Import the global startup background work gate subscription and snapshot reader.
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from '../../utils/startupWorkGate';
import {
  hasConfirmedHighRamDevice,
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { useThemeMode } from '../../state/themeMode';
import { GDark, GLight } from '../theme/glass';
import {
  isLazyTabRoutePreloaded,
  subscribeLazyTabRoutePreload,
} from '../navigation/lazyTabPreloadBridge';
import {
  getChartSurfacePrewarmRequest,
  subscribeChartSurfacePrewarm,
} from '../../features/chart/chartSurfacePrewarmController';

// Import the prewarm gate React context and external store factory.
import {
  RetainedRoutePrewarmGateContext,
  createRetainedRoutePrewarmGateStore,
} from './retainedRoutePrewarmContext';

const lazyTabStyles = StyleSheet.create({
  placeholder: {
    flex: 1,
  },
});

export type LazyTabGateProps = {
  /** Logical tab identifier (for readability and debugging). */
  tabName: string;
  /** Optional idle blur eviction timeout (ms) when memory conservation is active. */
  evictAfterBlurMs?: number;
  /** Whether to evict the unfocused tab subtree immediately on OS `memoryWarning` while conserving memory. Defaults to `true`. */
  evictOnMemoryWarning?: boolean;
  children: ReactNode;
};

/**
 * Defers mounting heavy tab screen subtrees on iOS (where iOS 26 `NativeTabs`
 * mounts all 5 tabs eagerly at Frame 0) and memory-conserving devices until
 * the tab actually gains focus — or, on confirmed high-RAM devices (> 4.25 GiB)
 * after startup settles, when an explicit preload (`preloadFastTabRoute`) warms
 * the tab offscreen so the very first switch to Chart has zero mount/WebView lag.
 * Once visited, high-RAM devices keep the subtree mounted for instant switching
 * while memory-conserving devices can evict unfocused tabs cleanly back to a
 * minimal themed placeholder on `memoryWarning` or after an optional idle blur
 * cooldown.
 */
export function LazyTabGate({
  tabName,
  evictAfterBlurMs,
  evictOnMemoryWarning = true,
  children,
}: LazyTabGateProps) {
  const isFocused = useIsFocused();
  const themeMode = useThemeMode();
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  const confirmedHighRam = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );
  const routePreloaded = useSyncExternalStore(
    subscribeLazyTabRoutePreload,
    () => isLazyTabRoutePreloaded(tabName),
    () => isLazyTabRoutePreloaded(tabName),
  );
  const immediateChartPrewarmRequested = useSyncExternalStore(
    subscribeChartSurfacePrewarm,
    () => tabName === 'chart' && getChartSurfacePrewarmRequest()?.immediate === true,
    () => false,
  );
  const deferInitialMount = Platform.OS === 'ios' || conserveMemory;
  const [hasMounted, setHasMounted] = useState(() => isFocused || !deferInitialMount);

  useEffect(() => {
    if (hasMounted) {
      return;
    }
    const allowHighRamOffscreenPreload =
      routePreloaded && !conserveMemory && confirmedHighRam;
    if (isFocused || allowHighRamOffscreenPreload || immediateChartPrewarmRequested) {
      setHasMounted(true);
    }
  }, [
    confirmedHighRam,
    conserveMemory,
    hasMounted,
    immediateChartPrewarmRequested,
    isFocused,
    routePreloaded,
  ]);

  // On memory-conserving devices, evict unfocused tab subtrees on OS `memoryWarning`.
  useEffect(() => {
    if (!conserveMemory || !evictOnMemoryWarning || !hasMounted || isFocused) {
      return undefined;
    }
    return registerMemoryPressureListener((reason) => {
      if (reason === 'memoryWarning') {
        setHasMounted(false);
      }
    });
  }, [conserveMemory, evictOnMemoryWarning, hasMounted, isFocused]);

  // On memory-conserving devices, optionally evict unfocused heavy tabs after an idle cooldown.
  useEffect(() => {
    if (
      !conserveMemory ||
      !hasMounted ||
      isFocused ||
      !evictAfterBlurMs ||
      evictAfterBlurMs <= 0
    ) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setHasMounted(false);
    }, evictAfterBlurMs);
    return () => clearTimeout(timer);
  }, [conserveMemory, evictAfterBlurMs, hasMounted, isFocused]);

  if (isFocused || hasMounted) {
    return <>{children}</>;
  }

  const backgroundColor = themeMode === 'dark' ? GDark.bg : GLight.bg;
  return <View style={[lazyTabStyles.placeholder, { backgroundColor }]} />;
}

// Ordinary routes remain immediately available. Only root-retained hidden
// bodies use this provider to yield to broker selection and authentication.
export function RetainedRoutePrewarmProvider({ children }: PropsWithChildren) {
  // Subscribe to the global startup work gate (`false` while startup critical path or auth modal is active).
  const startupAllowed = useSyncExternalStore(
    subscribeStartupBackgroundWork,
    isStartupBackgroundWorkAllowed,
    isStartupBackgroundWorkAllowed,
  );

  // Wait until physical RAM is confirmed > 4.25 GiB on mobile so Frame-0 iOS RAM probe
  // races never flip hidden route prewarming on for 4 GB phones.
  const highRamConfirmed = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    hasConfirmedHighRamDevice,
    hasConfirmedHighRamDevice,
  );

  const allowed = startupAllowed && highRamConfirmed;

  // Track whether the initial visual frame has painted and an idle slice has elapsed.
  const [firstPaintComplete, setFirstPaintComplete] = useState(false);

  // Once startup background work is allowed, wait for one visual frame plus an idle slice before latching `firstPaintComplete`.
  useEffect(() => {
    if (!allowed || firstPaintComplete) return;
    let cancelIdle: (() => void) | undefined;
    const cancelPaint = scheduleAfterVisualFrame(() => {
      cancelIdle = scheduleIdleWork(() => setFirstPaintComplete(true));
    });

    return () => { cancelPaint(); cancelIdle?.(); };
  }, [allowed, firstPaintComplete]);

  // The gate object keeps one identity for the provider's lifetime, so this
  // provider never re-renders the retained screens below it. Bodies that are
  // not built yet follow the gate through their own subscription; bodies that
  // are already built ignore every later flip.
  const [prewarmGateStore] = useState(createRetainedRoutePrewarmGateStore);

  // Subscribe reactively to device memory conservation changes (e.g., async RAM probes or
  // `onTrimMemory` / `memoryWarning` flips after mount) so hidden prewarming halts immediately.
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );

  // Hidden retained routes may only start prewarming when startup work is allowed, first paint is complete,
  // and the device is not in 2 GB-class / memory-pressure conservation mode.
  const prewarmAllowed = allowed && firstPaintComplete && !conserveMemory;

  // Push changes in `prewarmAllowed` into the imperative gate store so only unbuilt subscribers wake up.
  useEffect(() => {
    prewarmGateStore.setAllowed(prewarmAllowed);
  }, [prewarmAllowed, prewarmGateStore]);

  // Provide the stable `prewarmGateStore.gate` reference to all descendant retained screens.
  return (
    <RetainedRoutePrewarmGateContext.Provider value={prewarmGateStore.gate}>
      {children}
    </RetainedRoutePrewarmGateContext.Provider>
  );
}
