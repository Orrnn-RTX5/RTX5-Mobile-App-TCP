import { useEffect, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { scheduleAfterVisualFrame } from '../../utils/afterVisualFrame';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from '../../utils/startupWorkGate';
import {
  RetainedRoutePrewarmGateContext,
  createRetainedRoutePrewarmGateStore,
} from './retainedRoutePrewarmContext';

// Ordinary routes remain immediately available. Only root-retained hidden
// bodies use this provider to yield to broker selection and authentication.
export function RetainedRoutePrewarmProvider({ children }: PropsWithChildren) {
  const allowed = useSyncExternalStore(
    subscribeStartupBackgroundWork,
    isStartupBackgroundWorkAllowed,
    isStartupBackgroundWorkAllowed,
  );
  const [firstPaintComplete, setFirstPaintComplete] = useState(false);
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
  const prewarmAllowed = allowed && firstPaintComplete;
  useEffect(() => {
    prewarmGateStore.setAllowed(prewarmAllowed);
  }, [prewarmAllowed, prewarmGateStore]);

  return (
    <RetainedRoutePrewarmGateContext.Provider value={prewarmGateStore.gate}>
      {children}
    </RetainedRoutePrewarmGateContext.Provider>
  );
}
