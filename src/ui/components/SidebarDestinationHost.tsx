// =============================================================================
// FILE: src/ui/components/SidebarDestinationHost.tsx
// PURPOSE: Root-level retained overlay host for all 7 sidebar/settings detail
//   destinations (`journal`, `economic-calendar`, `user-guide`, `help`, `about`,
//   `accounts`, `interface`).
// UI ROLE:
//   - Keeps lightweight header shells for all 7 destinations mounted off-focus
//     above the root tab navigator (`zIndex: 20`) and below `SidebarDrawer`.
//   - When the user selects a destination in `SidebarDrawer` or Settings, the
//     host reveals the target layer in the same touch turn via imperative
//     `setNativeProps` (`opacity: 1`, `pointerEvents: 'auto'`) before hiding
//     the previous layer so the underlying tab never flashes through.
//   - Focus-gated heavy bodies (`active` prop) activate after the first visual
//     paint via `controller.getFocusSnapshot()`, keeping the tap frame instant.
//   - Intercepts the Android hardware Back button (`BackHandler`) to delegate
//     to the active destination's sub-page back handler or close the overlay.
// =============================================================================

// Import React `ComponentType` for typing screen view constructors.
import type { ComponentType } from 'react';

// Import React memoization, lifecycle, ref, state, and external-store subscription hooks.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type RefCallback } from 'react';
import { SidebarHostedDestinationContext } from './sidebarHostedDestinationContext';

// Import React Native `BackHandler` (Android hardware back), `Platform`, `StyleSheet`, and `View`.
import { BackHandler, Platform, StyleSheet, View } from 'react-native';

// Import the 8 active-aware inner screen components hosted by this retained overlay.
import { NewsScreenInner } from '../../features/news/NewsScreen';
import { AboutScreenInner } from '../../features/settings/AboutScreen';
import { AccountsScreenInner } from '../../features/settings/AccountsScreen';
import { EconomicCalendarScreenInner } from '../../features/settings/EconomicCalendarScreen/EconomicCalendarScreen';
import { HelpScreenInner } from '../../features/settings/HelpScreen';
import { InterfaceScreenInner } from '../../features/settings/InterfaceScreen';
import { JournalScreenInner } from '../../features/settings/JournalScreen/JournalScreen';
import { UserGuideScreenInner } from '../../features/settings/UserGuideScreen';

// Import destination identifiers, controller contract, and singleton controller instance.
import {
  SIDEBAR_HOST_DESTINATIONS,
  sidebarDestinationController,
  type SidebarDestinationController,
  type SidebarHostDestination,
} from './sidebarDestinationHostController';

// Import theme render-priority context so visible layers re-theme immediately while hidden retained layers defer theme work.
import { ThemeModeRenderPriorityContext } from '../../state/themeMode';

// Import foreground resume lifecycle hook to re-sync native layer visibility when returning from background.
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { IosRetainedSlideLayer } from './IosRetainedSlideLayer';

/** Maximum number of inactive sidebar destinations kept warm simultaneously (LRU). */
export const SIDEBAR_HOST_MAX_WARM_INACTIVE_DESTINATIONS = 2;

/** Hidden idle duration after which inactive sidebar destinations are evicted from RAM. */
export const SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS = 90_000;

/**
 * Pure LRU + idle-expiry selector for retained inactive sidebar destinations.
 * Never includes any currently active/visible destination, drops entries whose
 * hidden idle age meets or exceeds `idleEvictMs`, and retains at most
 * `maxWarmInactive` most recently activated destinations.
 */
export function selectRetainedInactiveSidebarDestinations(
  lastActivatedAtByDestination: Readonly<Partial<Record<SidebarHostDestination, number>>>,
  activeDestinations: ReadonlySet<SidebarHostDestination>,
  nowMs: number,
  maxWarmInactive: number = SIDEBAR_HOST_MAX_WARM_INACTIVE_DESTINATIONS,
  idleEvictMs: number = SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS,
): SidebarHostDestination[] {
  if (maxWarmInactive <= 0) {
    return [];
  }
  const candidates: Array<{ destination: SidebarHostDestination; lastActivatedAt: number }> = [];
  for (const destination of SIDEBAR_HOST_DESTINATIONS) {
    if (activeDestinations.has(destination)) {
      continue;
    }
    const lastActivatedAt = lastActivatedAtByDestination[destination];
    if (typeof lastActivatedAt !== 'number' || !Number.isFinite(lastActivatedAt)) {
      continue;
    }
    if (nowMs - lastActivatedAt >= idleEvictMs) {
      continue;
    }
    candidates.push({ destination, lastActivatedAt });
  }
  if (candidates.length <= maxWarmInactive) {
    return candidates.map((entry) => entry.destination);
  }
  candidates.sort((a, b) => b.lastActivatedAt - a.lastActivatedAt);
  return candidates.slice(0, maxWarmInactive).map((entry) => entry.destination);
}

function areDestinationListsEqual(
  prev: readonly SidebarHostDestination[],
  next: readonly SidebarHostDestination[],
): boolean {
  if (prev.length !== next.length) {
    return false;
  }
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i] !== next[i]) {
      return false;
    }
  }
  return true;
}

// Props passed by `SidebarDestinationHost` to each destination adapter's `View`.
export type SidebarDestinationViewProps = Readonly<{
  /**
   * The host keeps active-aware views mounted and changes only this flag. A
   * view must gate focus-only queries, timers, animation and large bodies with
   * it, while leaving its lightweight header mounted.
   */
  active: boolean;
}>;

// Adapter descriptor pairing a destination `View` component with its inactive-mount capability flag.
export type SidebarDestinationAdapter = Readonly<{
  // React component accepting `{ active: boolean }`.
  View: ComponentType<SidebarDestinationViewProps>;

  /** True only when View is safe to mount with active=false. */
  supportsInactiveMount: boolean;
}>;

// Complete map from every `SidebarHostDestination` key to its `SidebarDestinationAdapter`.
export type SidebarDestinationRegistry = Readonly<
  Record<SidebarHostDestination, SidebarDestinationAdapter>
>;

// Standard focus prop signature (`{ isScreenFocused: boolean }`) implemented by the `*ScreenInner` feature views.
export type ActiveAwareSidebarFeatureViewProps = Readonly<{
  isScreenFocused: boolean;
}>;

/**
 * Adapts the existing feature-view prop to the host contract. After each
 * private *ScreenInner is exported, this helper is the only adapter boilerplate
 * needed to make its lightweight shell eagerly mountable.
 */
export function createActiveAwareSidebarDestinationAdapter(
  ScreenView: ComponentType<ActiveAwareSidebarFeatureViewProps>,
): SidebarDestinationAdapter {
  // Memoized bridge component translating `active` into `isScreenFocused`.
  const ActiveAwareView = memo(function ActiveAwareView({ active }: SidebarDestinationViewProps) {
    return <ScreenView isScreenFocused={active} />;
  });

  // Return a frozen adapter descriptor marking this view as safe to keep mounted while inactive.
  return Object.freeze({
    View: ActiveAwareView,
    supportsInactiveMount: true,
  });
}

/**
 * Per-destination lazy adapter cache so Hermes + Metro `inlineRequires` never
 * evaluates all 8 heavy screen modules at module load time when `SidebarDestinationHost`
 * is idle (especially on Android & iOS where native Stack is used and
 * `skipEagerInactiveMount` is true). Each destination's screen module is required
 * and wrapped at most once on first actual access.
 */
const cachedSidebarDestinationAdapters: Partial<
  Record<SidebarHostDestination, SidebarDestinationAdapter>
> = {};

const SIDEBAR_DESTINATION_ADAPTER_LOADERS: Readonly<
  Record<SidebarHostDestination, () => SidebarDestinationAdapter>
> = Object.freeze({
  news: () => ({ news: createActiveAwareSidebarDestinationAdapter(NewsScreenInner) }).news,
  journal: () => ({ journal: createActiveAwareSidebarDestinationAdapter(JournalScreenInner) }).journal,
  'economic-calendar': () =>
    ({ 'economic-calendar': createActiveAwareSidebarDestinationAdapter(EconomicCalendarScreenInner) })['economic-calendar'],
  'user-guide': () =>
    ({ 'user-guide': createActiveAwareSidebarDestinationAdapter(UserGuideScreenInner) })['user-guide'],
  help: () => ({ help: createActiveAwareSidebarDestinationAdapter(HelpScreenInner) }).help,
  about: () => ({ about: createActiveAwareSidebarDestinationAdapter(AboutScreenInner) }).about,
  accounts: () => ({ accounts: createActiveAwareSidebarDestinationAdapter(AccountsScreenInner) }).accounts,
  interface: () => ({ interface: createActiveAwareSidebarDestinationAdapter(InterfaceScreenInner) }).interface,
});

function getOrCreateSidebarDestinationAdapter(
  destination: SidebarHostDestination,
): SidebarDestinationAdapter {
  const cached = cachedSidebarDestinationAdapters[destination];
  if (cached) {
    return cached;
  }
  const adapter = SIDEBAR_DESTINATION_ADAPTER_LOADERS[destination]();
  cachedSidebarDestinationAdapters[destination] = adapter;
  return adapter;
}

const lazySidebarDestinationCompatibilityRegistry = {} as Record<
  SidebarHostDestination,
  SidebarDestinationAdapter
>;
for (const destination of SIDEBAR_HOST_DESTINATIONS) {
  Object.defineProperty(lazySidebarDestinationCompatibilityRegistry, destination, {
    enumerable: true,
    get: () => getOrCreateSidebarDestinationAdapter(destination),
  });
}

export const SIDEBAR_DESTINATION_COMPATIBILITY_REGISTRY: SidebarDestinationRegistry =
  Object.freeze(lazySidebarDestinationCompatibilityRegistry);

// Props accepted by the root `SidebarDestinationHost` component.
export type SidebarDestinationHostProps = Readonly<{
  // Optional custom controller instance (defaults to singleton `sidebarDestinationController`; overridable in tests).
  controller?: SidebarDestinationController;

  // Optional custom destination registry (defaults to `SIDEBAR_DESTINATION_COMPATIBILITY_REGISTRY`).
  registry?: SidebarDestinationRegistry;

  // Optional callback notified whenever the active destination changes visibility.
  onVisibilityChange?: (visible: boolean, destination: SidebarHostDestination | null) => void;
}>;

// Internal props for each individual destination layer View inside the host.
type SidebarDestinationLayerProps = Readonly<{
  // Identifier of this destination (e.g. `'journal'`, `'economic-calendar'`).
  destination: SidebarHostDestination;

  // Adapter containing the destination's `View` component.
  adapter: SidebarDestinationAdapter;

  // Delayed focus/query boolean (`true` after the first painted frame when this destination is active).
  active: boolean;

  /**
   * React-committed visibility from the controller's synchronous visual
   * subscription. The Reanimated flip and this plain style drive the same
   * swap through two independent engines; whichever lands first shows or
   * hides the layer (each alone was observed lagging >1s on a congested
   * fresh-boot JS loop).
   */
  visualActive: boolean;

  // Ref callback used by the host to store the native `View` handle for imperative `setNativeProps` swaps.
  layerRef: RefCallback<View>;

  // Handler invoked when the user completes an iOS native left-edge swipe back.
  onIosSwipeBack: () => void;
}>;

// Memoized full-screen layer wrapping a single sidebar destination view.
const SidebarDestinationLayer = memo(function SidebarDestinationLayer({
  destination,
  adapter,
  active,
  visualActive,
  layerRef,
  onIosSwipeBack,
}: SidebarDestinationLayerProps) {
  // Extract the adapted destination component.
  const DestinationView = adapter.View;

  // Render an absolute-fill native View whose opacity and pointerEvents flip between visible and hidden.
  return (
    <View

      // Attach ref callback so `SidebarDestinationHost` can imperatively flip `setNativeProps` in the tap turn.
      ref={layerRef}

      // Prevent Android view-flattening from removing this native container node.
      collapsable={false}
      needsOffscreenAlphaCompositing={false}
      style={[
        // Full-screen absolute positioning.
        styles.destination,

        // Apply visible (`opacity: 1, zIndex: 1`) or hidden (`opacity: 0, zIndex: 0`) style.
        visualActive ? styles.destinationVisible : styles.destinationHidden,
      ]}

      // Only intercept touches when this destination layer is visually active.
      pointerEvents={visualActive ? 'auto' : 'none'}

      // Hide inactive layers from iOS VoiceOver.
      accessibilityElementsHidden={!active}

      // Hide inactive layers and their descendants from Android TalkBack.
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}

      // Stable testID for e2e and unit testing.
      testID={`sidebar-destination-${destination}`}
    >
      <IosRetainedSlideLayer active={visualActive} disableEntrySlide onSwipeBack={onIosSwipeBack}>
        <SidebarHostedDestinationContext.Provider value={true}>
          {/* Give visible/active destination layers immediate theme-switch priority, and hidden layers retained priority */}
          <ThemeModeRenderPriorityContext.Provider
            value={active || visualActive ? 'immediate' : 'retained'}
          >
            {/* Render the destination screen shell, passing `active` to gate heavy body queries/effects */}
            <DestinationView active={active} />
          </ThemeModeRenderPriorityContext.Provider>
        </SidebarHostedDestinationContext.Provider>
      </IosRetainedSlideLayer>
    </View>
  );
});

// Tracks currently mounted destination layers for live memory diagnostics.
const mountedSidebarDestinations = new Set<SidebarHostDestination>();

/**
 * Root-level, navigation-independent host for sidebar-only detail pages.
 *
 * Place it as a sibling immediately above the root Stack and immediately below
 * SidebarDrawer. Trade/Settings remain real bottom tabs; selecting either must
 * hide this host before the normal mounted-tab navigation runs.
 */
export const SidebarDestinationHost = memo(function SidebarDestinationHost({
  controller = sidebarDestinationController,
  registry = SIDEBAR_DESTINATION_COMPATIBILITY_REGISTRY,
  onVisibilityChange,
}: SidebarDestinationHostProps) {
  // Mutable map of mounted native `View` instances keyed by destination ID.
  const layerRefs = useRef<Partial<Record<SidebarHostDestination, View | null>>>({});

  // Track which destination is currently revealed at the native layer level so swaps only touch the old and new layers.
  const nativeVisualDestinationRef = useRef<SidebarHostDestination | null>(
    controller.getSnapshot().activeDestination,
  );

  // Per-destination last activation timestamps driving the 2-slot LRU warm cap and 90s idle eviction.
  const lastActivatedAtByDestinationRef = useRef<Partial<Record<SidebarHostDestination, number>>>({});
  const lastActivationClockRef = useRef(0);
  const [warmInactiveDestinations, setWarmInactiveDestinations] = useState<SidebarHostDestination[]>([]);

  const recordDestinationActivatedNow = useCallback((destination: SidebarHostDestination) => {
    const now = Date.now();
    const monotonicNow = now > lastActivationClockRef.current ? now : lastActivationClockRef.current + 1;
    lastActivationClockRef.current = monotonicNow;
    lastActivatedAtByDestinationRef.current[destination] = monotonicNow;
  }, []);

  const appliedNativeVisibleRef = useRef<Partial<Record<SidebarHostDestination, boolean>>>({});

  // Build stable per-destination ref setter callbacks. Only touch `setNativeProps`
  // during ref attach when the destination is ALREADY active (diverging from initial
  // hidden JSX); calling `setNativeProps` on hidden mounts stamps RN 0.88 Fabric's
  // `nativeProps_DEPRECATED` on idle layers (`RTX5-MOBILE-3X`).
  const layerRefSetters = useMemo(() => Object.fromEntries(
    SIDEBAR_HOST_DESTINATIONS.map((destination) => [
      destination,
      (layer: View | null) => {
        layerRefs.current[destination] = layer;
        if (layer) {
          mountedSidebarDestinations.add(destination);
          const visible = controller.getSnapshot().activeDestination === destination;
          if (visible) {
            appliedNativeVisibleRef.current[destination] = true;
            try {
              layer.setNativeProps({
                ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
                importantForAccessibility: 'auto',
                pointerEvents: 'auto',
                style: styles.destinationVisible,
              });
            } catch {
              // Ignore transient detached Fabric ShadowNode writes.
            }
          }
        } else {
          mountedSidebarDestinations.delete(destination);
          delete appliedNativeVisibleRef.current[destination];
        }
      },
    ]),
  ) as Record<SidebarHostDestination, RefCallback<View>>, [controller]);

  // Full sweep helper that synchronizes revealed layers with `visualDestination`
  // while skipping untouched hidden layers (`RTX5-MOBILE-3X`).
  const sweepVisualDestinationNow = useCallback((visualDestination: SidebarHostDestination | null) => {
    for (const destination of SIDEBAR_HOST_DESTINATIONS) {
      const visible = destination === visualDestination;
      const prev = appliedNativeVisibleRef.current[destination];
      if (!visible && prev === undefined) {
        continue;
      }
      if (prev === visible && Platform.OS === 'android') {
        continue;
      }
      appliedNativeVisibleRef.current[destination] = visible;
      try {
        layerRefs.current[destination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
          importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
          pointerEvents: visible ? 'auto' : 'none',
          style: visible ? styles.destinationVisible : styles.destinationHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    nativeVisualDestinationRef.current = visualDestination;
  }, []);

  // Fast differential swap helper: reveals the incoming destination layer first, then hides the outgoing layer.
  const applyVisualDestinationNow = useCallback((visualDestination: SidebarHostDestination | null) => {
    const previousDestination = nativeVisualDestinationRef.current;

    if (visualDestination) {
      recordDestinationActivatedNow(visualDestination);
    }

    // Reveal the replacement before hiding the previous layer, so its cached
    // header never flashes the underlying tab's hamburger during the swap.
    if (visualDestination) {
      appliedNativeVisibleRef.current[visualDestination] = true;
      try {
        layerRefs.current[visualDestination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
          importantForAccessibility: 'auto',
          pointerEvents: 'auto',
          style: styles.destinationVisible,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    if (previousDestination && previousDestination !== visualDestination) {
      appliedNativeVisibleRef.current[previousDestination] = false;
      try {
        layerRefs.current[previousDestination]?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
          importantForAccessibility: 'no-hide-descendants',
          pointerEvents: 'none',
          style: styles.destinationHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }

    nativeVisualDestinationRef.current = visualDestination;
  }, [recordDestinationActivatedNow]);

  // Re-sweep native layer visibility whenever the app resumes to the foreground.
  useLayoutEffect(() => registerInteractionLifecycleHandler(phase => {
    if (phase === 'resume') sweepVisualDestinationNow(controller.getSnapshot().activeDestination);
  }), [controller, sweepVisualDestinationNow]);

  // Focus/query state rides the deliberately after-paint subscription
  // so heavy destination work never runs in the tap turn...
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getFocusSnapshot,
    controller.getFocusSnapshot,
  );

  // Extract the focus-committed active destination (`null` when closed).
  const activeDestination = snapshot.activeDestination;

  // Visibility is applied imperatively in the touch turn. React adopts the
  // same value with the intentionally delayed focus snapshot; subscribing a
  // second time here reconciled all seven retained screens during the tap.
  const visualDestination = controller.getSnapshot().activeDestination;

  const activeDestinationRef = useRef<SidebarHostDestination | null>(activeDestination);
  activeDestinationRef.current = activeDestination;
  const visualDestinationRef = useRef<SidebarHostDestination | null>(visualDestination);
  visualDestinationRef.current = visualDestination;

  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  // On iOS and Android, skip cold-start eager inactive mount; after activation,
  // retain at most 2 recently used inactive destinations (0 when conserving memory),
  // evicting the oldest on a 3rd activation, after 90s hidden idle, or on OS memory pressure.
  const skipEagerInactiveMount = Platform.OS === 'ios' || Platform.OS === 'android' || conserveMemory;
  const maxWarmInactiveDestinations = conserveMemory ? 0 : SIDEBAR_HOST_MAX_WARM_INACTIVE_DESTINATIONS;

  // Update LRU activation timestamps and enforce the 2-slot inactive warm cap whenever
  // the active or visually revealed destination changes.
  useEffect(() => {
    const now = Date.now();
    const currentActiveSet = new Set<SidebarHostDestination>();
    if (activeDestination) {
      currentActiveSet.add(activeDestination);
      recordDestinationActivatedNow(activeDestination);
    }
    if (visualDestination) {
      currentActiveSet.add(visualDestination);
      recordDestinationActivatedNow(visualDestination);
    }

    const nextWarm = selectRetainedInactiveSidebarDestinations(
      lastActivatedAtByDestinationRef.current,
      currentActiveSet,
      now,
      maxWarmInactiveDestinations,
      SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS,
    ).filter((destination) => registry[destination].supportsInactiveMount);

    // Prune timestamps of evicted inactive destinations so they cannot silently return.
    const keepSet = new Set<SidebarHostDestination>([...currentActiveSet, ...nextWarm]);
    for (const destination of SIDEBAR_HOST_DESTINATIONS) {
      if (!keepSet.has(destination)) {
        delete lastActivatedAtByDestinationRef.current[destination];
      }
    }

    setWarmInactiveDestinations((prev) => (areDestinationListsEqual(prev, nextWarm) ? prev : nextWarm));
  }, [
    activeDestination,
    maxWarmInactiveDestinations,
    recordDestinationActivatedNow,
    registry,
    visualDestination,
  ]);

  // Evict hidden inactive destinations automatically after 90s idle (never evicting active).
  useEffect(() => {
    if (warmInactiveDestinations.length === 0) {
      return undefined;
    }

    const now = Date.now();
    let earliestExpiryAt = Number.POSITIVE_INFINITY;
    for (const destination of warmInactiveDestinations) {
      const activatedAt = lastActivatedAtByDestinationRef.current[destination];
      if (typeof activatedAt === 'number' && Number.isFinite(activatedAt)) {
        const expiryAt = activatedAt + SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS;
        if (expiryAt < earliestExpiryAt) {
          earliestExpiryAt = expiryAt;
        }
      }
    }

    const delayMs = Number.isFinite(earliestExpiryAt)
      ? Math.max(16, earliestExpiryAt - now)
      : SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS;

    const timer = setTimeout(() => {
      const checkNow = Date.now();
      const liveActiveSet = new Set<SidebarHostDestination>();
      if (activeDestinationRef.current) liveActiveSet.add(activeDestinationRef.current);
      if (visualDestinationRef.current) liveActiveSet.add(visualDestinationRef.current);

      const remaining = selectRetainedInactiveSidebarDestinations(
        lastActivatedAtByDestinationRef.current,
        liveActiveSet,
        checkNow,
        maxWarmInactiveDestinations,
        SIDEBAR_HOST_INACTIVE_IDLE_EVICT_MS,
      ).filter((destination) => registry[destination].supportsInactiveMount);

      const keepSet = new Set<SidebarHostDestination>([...liveActiveSet, ...remaining]);
      for (const destination of SIDEBAR_HOST_DESTINATIONS) {
        if (!keepSet.has(destination)) {
          delete lastActivatedAtByDestinationRef.current[destination];
        }
      }

      setWarmInactiveDestinations((prev) => (areDestinationListsEqual(prev, remaining) ? prev : remaining));
    }, delayMs);

    return () => clearTimeout(timer);
  }, [maxWarmInactiveDestinations, registry, warmInactiveDestinations]);

  // Immediately evict all inactive warm destinations under OS memory pressure or backgrounding,
  // while strictly preserving any currently active/visible destination.
  useEffect(() => registerMemoryPressureListener(() => {
    const liveActiveSet = new Set<SidebarHostDestination>();
    if (activeDestinationRef.current) liveActiveSet.add(activeDestinationRef.current);
    if (visualDestinationRef.current) liveActiveSet.add(visualDestinationRef.current);

    for (const destination of SIDEBAR_HOST_DESTINATIONS) {
      if (!liveActiveSet.has(destination)) {
        delete lastActivatedAtByDestinationRef.current[destination];
      }
    }

    setWarmInactiveDestinations((prev) => (prev.length === 0 ? prev : []));
  }), []);

  // Notify optional parent listener whenever `activeDestination` changes.
  useEffect(() => {
    onVisibilityChange?.(activeDestination !== null, activeDestination);
  }, [activeDestination, onVisibilityChange]);

  // Register the imperative native layer applier with the controller so `show()`/`hide()` flip `setNativeProps` synchronously in the tap turn.
  useLayoutEffect(() => {
    let firstApplication = true;

    return controller.registerVisualApplier((destination) => {
      if (firstApplication) {
        firstApplication = false;
        sweepVisualDestinationNow(destination);
        return;
      }

      applyVisualDestinationNow(destination);
    });
  }, [applyVisualDestinationNow, controller, sweepVisualDestinationNow]);

  // Intercept Android hardware Back presses whenever a sidebar destination is visible.
  useEffect(() => {
    // The retained visual layer switches before focus subscribers are
    // notified. Read the controller directly so hardware Back is intercepted
    // during that intentional focus delay as well as after the
    // React commit.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!controller.isVisible()) {
        return false;
      }

      if (controller.requestBack()) {
        return true;
      }

      controller.hide();

      return true;
    });

    return () => subscription.remove();
  }, [controller]);

  const handleIosSwipeBack = useCallback(() => {
    if (!controller.isVisible()) {
      return;
    }
    if (controller.requestBack()) {
      return;
    }
    controller.hide();
  }, [controller]);

  // If no destination is active, visible, or retained in the 2-slot LRU warm pool, render nothing.
  if (!activeDestination && !visualDestination && warmInactiveDestinations.length === 0) {
    const hasEagerAdapter =
      !skipEagerInactiveMount &&
      SIDEBAR_HOST_DESTINATIONS.some(
        (destination) => registry[destination].supportsInactiveMount,
      );

    if (!hasEagerAdapter) {
      return null;
    }
  }

  // Render the absolute-fill host container and active + bounded LRU warm destination layers.
  return (
    <View
      style={styles.host}
      needsOffscreenAlphaCompositing={false}
      pointerEvents="box-none"
      accessibilityElementsHidden={!activeDestination}
      importantForAccessibility={activeDestination ? 'auto' : 'no-hide-descendants'}
      testID="sidebar-destination-host"
    >
      {SIDEBAR_HOST_DESTINATIONS.map((destination) => {
        const active = activeDestination === destination;
        const visualActive = visualDestination === destination;
        const retainedWarmInactive = warmInactiveDestinations.includes(destination);
        if (!active && !visualActive && !retainedWarmInactive) {
          return null;
        }
        const adapter = registry[destination];
        if (!active && !visualActive && !adapter.supportsInactiveMount) {
          return null;
        }

        return (
          <SidebarDestinationLayer
            key={destination}
            destination={destination}
            adapter={adapter}
            active={active}
            visualActive={visualActive}
            layerRef={layerRefSetters[destination]}
            onIosSwipeBack={handleIosSwipeBack}
          />
        );
      })}
    </View>
  );
});

// Static styles for the full-screen destination host and individual destination layers.
const styles = StyleSheet.create({
  // Root overlay container sitting above the bottom tab screens (`zIndex: 20`) and below `SidebarDrawer` (`zIndex: 9998+`).
  host: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 20,
    elevation: 20,
  },

  // Full-screen absolute positioning for each retained destination layer.
  destination: {
    ...StyleSheet.absoluteFillObject,
  },

  // Visible layer state: full opacity and positive z-index.
  destinationVisible: {
    opacity: 1,
    zIndex: 1,
  },

  // Hidden layer state: zero opacity and zero z-index (kept mounted for instant reveal).
  destinationHidden: {
    opacity: 0,
    zIndex: 0,
  },
});

/** Read-only diagnostics for sidebar destination host memory state. */
export function getSidebarDestinationHostDiagnostics(): {
  mountedCount: number;
  mountedDestinations: SidebarHostDestination[];
  activeDestination: SidebarHostDestination | null;
  hasEagerInactiveMount: boolean;
  skipEagerInactiveMount: boolean;
} {
  const skipEagerInactiveMount =
    Platform.OS === 'ios' || Platform.OS === 'android' || shouldConserveDeviceMemory();
  return {
    mountedCount: mountedSidebarDestinations.size,
    mountedDestinations: Array.from(mountedSidebarDestinations),
    activeDestination: sidebarDestinationController.getSnapshot().activeDestination,
    hasEagerInactiveMount: !skipEagerInactiveMount,
    skipEagerInactiveMount,
  };
}
