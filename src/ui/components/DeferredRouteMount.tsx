// =============================================================================
// FILE: src/ui/components/DeferredRouteMount.tsx
// PURPOSE: Route module caching, frame-deferred mounting, and focus/prewarm-gated
//   readiness hooks that keep tab switches and sidebar navigation instant.
// UI ROLE:
//   - Prevents heavy secondary screens (Settings sub-pages, Economic Calendar,
//     Journal, Messages, etc.) from blocking the first visual frame of a tap or
//     slowing down initial cold startup.
//   - Latches readiness (`ready = true`) once a screen body has been built so
//     subsequent visits to a retained screen render immediately with zero
//     loading flicker.
// =============================================================================

// Import React types and hooks for state, lifecycle effects, context consumption, and external store subscriptions.
import {
  type ComponentType,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

// Import the startup/modal prewarm gate context that blocks speculative background mounts during critical interactions.
import { RetainedRoutePrewarmGateContext } from './retainedRoutePrewarmContext';

// Import the multi-frame RAF scheduler utility used to defer heavy mounts until after visual frames paint.
import { scheduleAfterVisualFrames } from '../../utils/afterVisualFrame';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';

// Import AppState and Platform so Android background releases can be staggered
// and re-checked against the live app state before unmounting hidden bodies.
import { AppState, Platform } from 'react-native';

// Props for the pass-through `DeferredRouteMount` wrapper component.
type DeferredRouteMountProps = {
  // Child elements rendered directly by `DeferredRouteMount`.
  children: ReactNode;
};

// Props for `DeferredRouteModule`, which lazily loads and caches a route component module.
type DeferredRouteModuleProps = {
  // Asynchronous loader function returning the route's React component.
  load: () => Promise<ComponentType>;

  // Optional unique cache key so repeated visits reuse the already-resolved component synchronously.
  cacheKey?: string;

  // Optional fallback UI rendered while the module is loading or waiting for `mountDelayMs`.
  fallback?: ReactNode;

  // Optional delay in milliseconds before mounting the loaded route component.
  mountDelayMs?: number;
};

// Delay (0ms = next macrotask tick) before kicking off dynamic route module loading.
const ROUTE_MODULE_LOAD_DELAY_MS = 0;

// Default delay (1200ms) before mounting heavy secondary content when no explicit delay is passed.
const ROUTE_HEAVY_CONTENT_DELAY_MS = 1200;

// Entry stored in `routeModuleCache` holding either the resolved component or its in-flight load promise.
type CachedRouteModule = {
  // Resolved React component once the async `load()` promise succeeds.
  component?: ComponentType;

  // In-flight promise while `load()` is currently executing, used to deduplicate concurrent preloads.
  promise?: Promise<ComponentType>;
};

// Module-level singleton map caching loaded route components by `cacheKey` for the lifetime of the JS runtime.
const routeModuleCache = new Map<string, CachedRouteModule>();

// Monotonic counter giving every retained-body mount a deterministic small
// stagger slot, so Android background releases never unmount every hidden
// body in the same JS turn (the +350ms background trim/unmount burst).
let deferredRouteMountInstanceCounter = 0;

// Preload and cache a lazy route component by `cacheKey`, deduplicating in-flight requests and evicting failed loads.
export function preloadDeferredRouteModule(
  cacheKey: string,
  load: () => Promise<ComponentType>,
): Promise<ComponentType> {
  // Look up any existing cache entry for this route key.
  const cached = routeModuleCache.get(cacheKey);

  // If the component has already finished loading, return it immediately as a resolved promise.
  if (cached?.component) {
    return Promise.resolve(cached.component);
  }

  // If a load is already in progress for this key, return the shared in-flight promise.
  if (cached?.promise) {
    return cached.promise;
  }

  // Start loading the component module and update the cache on completion or error.
  const promise = load()
    .then((Component) => {
      // Replace the in-flight promise with the resolved component constructor for synchronous future reads.
      routeModuleCache.set(cacheKey, { component: Component });
      return Component;
    })
    .catch((error) => {
      // Evict the failed promise from the cache so a subsequent navigation retry can call `load()` again.
      if (routeModuleCache.get(cacheKey)?.promise === promise) {
        routeModuleCache.delete(cacheKey);
      }

      // Re-throw the error to the caller.
      throw error;
    });

  // Store the in-flight promise before returning so concurrent callers share it.
  routeModuleCache.set(cacheKey, { promise });

  return promise;
}

// Schedule `action` to run after `frameCount` visual animation frames, returning a cancellation callback.
function scheduleDeferredFrameWork(frameCount: number, action: () => void) {
  return scheduleAfterVisualFrames(action, frameCount);
}

// Hook that returns `true` once a route's heavy body content is allowed to mount, latching `true` permanently after first activation.
export function useDeferredRouteContentReady(
  delayMs = ROUTE_HEAVY_CONTENT_DELAY_MS,
  active = true,
) {
  // Initialize `ready` to `true` synchronously on the first render when `active` is true and `delayMs <= 0`.
  const [ready, setReady] = useState(() => active && delayMs <= 0);

  // Manage the delayed or frame-deferred transition from `ready = false` to `ready = true`.
  useEffect(() => {
    // Readiness stays latched after the first activation. Retained hosts may
    // still focus-gate their native body while hidden, then reuse this ready
    // value on the next reveal without showing a loading shell.
    if (!active || ready) {
      return undefined;
    }

    // Track whether this effect instance has been cleaned up before timers/frames complete.
    let cancelled = false;

    // Hold the cleanup callback for any scheduled timer or multi-frame RAF callback.
    let cancelFrameWork: (() => void) | null = null;

    // Transition `ready` to `true` either on the next macrotask (`delayMs <= 0`) or after 2 visual frames (`delayMs > 0`).
    const markReady = () => {
      if (cancelled) {
        return;
      }

      // delayMs <= 0: mount body on the next microtask so the first focused
      // paint already has content (no multi-frame blank "loading" body).
      // Positive delays still wait two frames after the timer for boot prewarm.
      if (delayMs <= 0) {
        const immediate = setTimeout(() => {
          if (!cancelled) {
            setReady(true);
          }
        }, 0);

        cancelFrameWork = () => clearTimeout(immediate);
        return;
      }

      cancelFrameWork = scheduleDeferredFrameWork(2, () => {
        if (!cancelled) {
          setReady(true);
        }
      });
    };

    // Wait `delayMs` milliseconds before invoking `markReady` when a positive delay is configured.
    const delayTimer = delayMs > 0 ? setTimeout(markReady, delayMs) : null;

    // When `delayMs <= 0`, schedule `markReady` immediately without an outer delay timer.
    if (delayTimer === null) {
      markReady();
    }

    // Cancel any pending delay timer or frame callback if dependencies change or the component unmounts.
    return () => {
      cancelled = true;
      if (delayTimer) {
        clearTimeout(delayTimer);
      }

      cancelFrameWork?.();
    };
  }, [active, delayMs, ready]);

  // Return the boolean readiness state (`true` once the route body should be rendered).
  return ready;
}

// Lightweight pass-through wrapper component for route trees that manage deferral via hooks.
export function DeferredRouteMount({ children }: DeferredRouteMountProps) {
  return children;
}

// Internal helper hook that prioritizes explicit user focus (`delay = 0`) over background speculative prewarming (`prewarmDelayMs`).
function useGatedRouteContentReady(
  focused: boolean,
  prewarmDelayMs: number,
  prewarmAllowed: boolean,
) {
  // A real navigation request always wins over speculative startup work.
  // Once built, the existing hook keeps the complete body retained.
  return useDeferredRouteContentReady(focused ? 0 : prewarmDelayMs, focused || prewarmAllowed);
}

// Hook used by retained tab/sidebar screens to either mount immediately when focused or prewarm in the background once the startup/modal gate opens.
export function useRetainedRouteContentReady(focused: boolean, prewarmDelayMs = 0) {
  // Read the global prewarm gate controller from context.
  const prewarmGate = useContext(RetainedRoutePrewarmGateContext);

  // The gate only decides whether a hidden body may START building. Once this
  // body exists, later flips (the authentication dialog opening or closing)
  // are irrelevant to it, so they must not re-render the retained screen that
  // owns it in the same tap that opens or closes that dialog.
  const bodyBuiltRef = useRef(false);

  // Snapshot reader that returns `true` permanently once `bodyBuiltRef.current` is latched, ignoring future gate pauses.
  const readPrewarmAllowed = useCallback(
    () => bodyBuiltRef.current || prewarmGate.isAllowed(),
    [prewarmGate],
  );

  // Subscribe to the prewarm gate external store without triggering re-renders after the body is already built.
  const prewarmAllowed = useSyncExternalStore(
    prewarmGate.subscribe,
    readPrewarmAllowed,
    readPrewarmAllowed,
  );

  // Compute whether the retained route's heavy content should be mounted now.
  const ready = useGatedRouteContentReady(focused, prewarmDelayMs, prewarmAllowed);

  // Release hidden retained bodies on backgrounding or OS memory warnings so off-screen
  // sidebar screens drop their view trees, FlatLists, and query observers. Re-focusing
  // immediately remounts the body because `ready` remains latched.
  const [releasedForMemory, setReleasedForMemory] = useState(false);
  const focusedRef = useRef(focused);
  focusedRef.current = focused;

  // Per-mount staggered delay (150ms + 0..5 slots of 120ms) for Android
  // background releases, assigned once from the module counter.
  const backgroundReleaseStaggerRef = useRef(-1);
  if (backgroundReleaseStaggerRef.current < 0) {
    backgroundReleaseStaggerRef.current = 150 + (deferredRouteMountInstanceCounter % 6) * 120;
    deferredRouteMountInstanceCounter += 1;
  }
  const backgroundReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cancel any pending staggered Android background release.
  const clearBackgroundReleaseTimer = useCallback(() => {
    if (backgroundReleaseTimerRef.current !== null) {
      clearTimeout(backgroundReleaseTimerRef.current);
      backgroundReleaseTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (focused && releasedForMemory) {
      setReleasedForMemory(false);
    }
    if (focused) {
      // A focused body must never be released by a stale background timer.
      clearBackgroundReleaseTimer();
    }
  }, [clearBackgroundReleaseTimer, focused, releasedForMemory]);

  const bodyMounted = focused ? ready : (!releasedForMemory && ready);

  // Re-arm `bodyBuiltRef.current = true` whenever the body is mounted (including
  // after a previous memory-pressure eviction + revisit) so future memory warnings
  // and background transitions reliably reclaim hidden sidebar trees every time.
  useEffect(() => {
    if (bodyMounted) {
      bodyBuiltRef.current = true;
    }
  }, [bodyMounted]);

  useEffect(() => registerMemoryPressureListener((reason) => {
    if (!focusedRef.current && bodyBuiltRef.current) {
      if (reason === 'background' && Platform.OS === 'android') {
        // Stagger Android background releases per mount instead of unmounting
        // every hidden body in one turn. The timer re-checks the live app
        // state, so a quick foreground return cancels the release for free.
        clearBackgroundReleaseTimer();
        backgroundReleaseTimerRef.current = setTimeout(() => {
          backgroundReleaseTimerRef.current = null;
          if (
            AppState.currentState === 'background' &&
            !focusedRef.current &&
            bodyBuiltRef.current
          ) {
            bodyBuiltRef.current = false;
            setReleasedForMemory(true);
          }
        }, backgroundReleaseStaggerRef.current);
        return;
      }
      // Memory warnings (and non-Android backgrounding) release immediately.
      clearBackgroundReleaseTimer();
      bodyBuiltRef.current = false;
      setReleasedForMemory(true);
    }
  }), [clearBackgroundReleaseTimer]);

  // Cancel any pending staggered background release on unmount.
  useEffect(() => () => clearBackgroundReleaseTimer(), [clearBackgroundReleaseTimer]);

  // Return whether the retained screen's heavy body content should be mounted in the UI.
  return bodyMounted;
}

/**
 * Route-level deferral for heavy screens. Renders nothing (the navigator's
 * `contentStyle` background shows through) for the first ~2 frames, then mounts
 * the screen. This lets a Settings row tap swap to the destination instantly
 * instead of freezing while the heavy screen mounts on the navigation commit —
 * the heavy mount now runs AFTER the new screen is already on-screen.
 *
 * Use for thin route wrappers whose screen does NOT already defer its own body
 * (e.g. EconomicCalendarScreen uses useDeferredRouteContentReady internally and
 * should NOT be double-wrapped).
 */
export function DeferredRouteScreen({
  // Target screen component to render once `useDeferredRouteContentReady` resolves.
  Screen,

  // Optional fallback element displayed before `Screen` mounts (defaults to `null` so background shows cleanly).
  fallback = null,

  // Optional deferral delay in milliseconds (defaults to `0`, mounting on the next tick).
  delayMs = 0,
}: {
  Screen: ComponentType;
  fallback?: ReactNode;
  delayMs?: number;
}) {
  // Wait until the route content readiness hook signals that mounting is allowed.
  const ready = useDeferredRouteContentReady(delayMs);

  // While waiting, render the lightweight fallback (or nothing).
  if (!ready) {
    return <>{fallback}</>;
  }

  // Once ready, mount and render the full `Screen` component.
  return <Screen />;
}

// Internal helper hook for `DeferredRouteModule` that waits `delayMs` plus 2 visual frames when `mountDelayMs` is specified.
function useOptionalDeferredRouteMountReady(delayMs: number | undefined) {
  // If `delayMs` is omitted (`undefined`), the module is ready to mount immediately (`true`).
  const [ready, setReady] = useState(delayMs === undefined);

  // Run the timer + 2-frame deferral whenever a numeric `delayMs` is provided.
  useEffect(() => {
    if (delayMs === undefined) {
      setReady(true);
      return;
    }

    let cancelled = false;
    let cancelFrameWork: (() => void) | null = null;

    // Reset readiness to `false` when starting a new delayed mount cycle.
    setReady(false);

    // Wait 2 visual animation frames before flipping `ready` to `true`.
    const markReady = () => {
      cancelFrameWork = scheduleDeferredFrameWork(2, () => {
        if (!cancelled) {
          setReady(true);
        }
      });
    };

    // Start the outer timer if `delayMs > 0`, or invoke `markReady` immediately if `delayMs <= 0`.
    const delayTimer = delayMs > 0 ? setTimeout(markReady, delayMs) : null;
    if (delayTimer === null) {
      markReady();
    }

    // Clean up any pending timer or RAF callback on unmount or prop change.
    return () => {
      cancelled = true;
      if (delayTimer) {
        clearTimeout(delayTimer);
      }

      cancelFrameWork?.();
    };
  }, [delayMs]);

  return ready;
}

// Component that asynchronously loads a route component via `load()`, caches it under `cacheKey`, and renders `fallback` until ready.
export function DeferredRouteModule({ load, cacheKey, fallback = null, mountDelayMs }: DeferredRouteModuleProps) {
  // Synchronously initialize `RouteComponent` from `routeModuleCache` if `cacheKey` was already preloaded earlier.
  const [RouteComponent, setRouteComponent] = useState<ComponentType | null>(() => (
    cacheKey ? routeModuleCache.get(cacheKey)?.component ?? null : null
  ));

  // Check whether the optional `mountDelayMs` + 2-frame gate has completed.
  const mountReady = useOptionalDeferredRouteMountReady(mountDelayMs);

  // Trigger asynchronous module loading when `RouteComponent` is not yet in state.
  useEffect(() => {
    if (RouteComponent) {
      return;
    }

    let cancelled = false;

    // Schedule the module load after `ROUTE_MODULE_LOAD_DELAY_MS` (0ms).
    const timer = setTimeout(() => {
      // Use the shared deduplicating cache when `cacheKey` is provided, or call `load()` directly otherwise.
      const routeModule = cacheKey
        ? preloadDeferredRouteModule(cacheKey, load)
        : load();

      // Store the resolved component constructor into state if still mounted.
      void routeModule
        .then((Component) => {
          if (!cancelled) {
            setRouteComponent(() => Component);
          }
        })
        .catch(() => undefined);
    }, ROUTE_MODULE_LOAD_DELAY_MS);

    // Cancel the timer and ignore late promise resolutions on unmount.
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [RouteComponent, cacheKey, load]);

  if (!RouteComponent || !mountReady) {
    return <>{fallback}</>;
  }

  // Render the loaded route component once both module resolution and mount readiness have completed.
  return <RouteComponent />;
}

/** Returns read-only statistics about the deferred route module cache. */
export function getDeferredRouteModuleCacheStats(): {
  cachedModuleCount: number;
  cachedKeys: string[];
} {
  return {
    cachedModuleCount: routeModuleCache.size,
    cachedKeys: Array.from(routeModuleCache.keys()),
  };
}
