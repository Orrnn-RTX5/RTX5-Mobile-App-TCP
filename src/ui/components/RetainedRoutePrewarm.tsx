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
import { useEffect, useState, useSyncExternalStore, type PropsWithChildren } from 'react';

// Import single-frame visual RAF scheduler so prewarming waits until after the first painted frame.
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';

// Import idle-time scheduler to defer `firstPaintComplete` until the JS thread is idle after first paint.
import { scheduleIdleWork } from '../../utils/startupScheduler';

// Import the global startup background work gate subscription and snapshot reader.
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from '../../utils/startupWorkGate';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';

// Import the prewarm gate React context and external store factory.
import {
  RetainedRoutePrewarmGateContext,
  createRetainedRoutePrewarmGateStore,
} from './retainedRoutePrewarmContext';

// Ordinary routes remain immediately available. Only root-retained hidden
// bodies use this provider to yield to broker selection and authentication.
export function RetainedRoutePrewarmProvider({ children }: PropsWithChildren) {
  // Subscribe to the global startup work gate (`false` while startup critical path or auth modal is active).
  const allowed = useSyncExternalStore(
    subscribeStartupBackgroundWork,
    isStartupBackgroundWorkAllowed,
    isStartupBackgroundWorkAllowed,
  );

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
