// ============================================================================
// FILE: src/ui/navigation/ChartTradeSheetPortal.tsx
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Lifts the Chart screen's interactive trade bottom sheet and trade execution
//   feedback UI (receipt bar and success/error dialog) into root-level overlay
//   views rendered ABOVE the bottom tab bar, without using a native `<Modal>`:
//     1. `ChartTradeSheetPortalProvider`: Creates two isolated portal store
//        controllers (one for the trade sheet at `zIndex: 37`, and one for
//        trade feedback at `zIndex: 38`) and provides them via React Context.
//     2. `ChartTradeSheetPortal` & `ChartTradeSheetPortalHost`: Moves the live
//        Chart SL/TP trade sheet UI above the bottom tab chrome (`zIndex: 37`)
//        when enabled, or renders it inline when disabled.
//     3. `ChartTradeFeedbackPortal` & `ChartTradeFeedbackPortalHost`: Moves
//        trade execution receipts and dialogs to `zIndex: 38` so they appear
//        ON TOP of the portaled trade sheet (`zIndex: 37`) instead of being
//        hidden underneath it, and automatically releases the host whenever
//        the Chart screen loses focus.
// ============================================================================

// Import React hooks, context helpers, memoization, and types.
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type PropsWithChildren,
  type ReactNode,
} from 'react';

// Import React Native layout container (`View`), platform detection, and stylesheet utility (`StyleSheet`).
import { Platform, StyleSheet, View } from 'react-native';

// Import safe-area insets so the portaled trade sheet clears landscape notches and Dynamic Island.
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// Import React Navigation hook to check whether the current screen is actively focused.
import { useIsFocused } from '@react-navigation/native';

// Import the external-store portal controller factory and its TypeScript interface.
import {
  createChartTradeSheetPortalController,
  type ChartTradeSheetPortalController,
} from './chartTradeSheetPortalController';

// Context holding the single-slot portal controller for the Chart trade bottom sheet (`zIndex: 37`).
const ChartTradeSheetPortalContext = createContext<ChartTradeSheetPortalController | null>(null);

// Trade execution feedback (receipt bar / result dialog) must stack ABOVE the
// sheet entry, so it gets its own single-slot controller and host.
const ChartTradeFeedbackPortalContext = createContext<ChartTradeSheetPortalController | null>(null);

// Root provider mounted in `app/(tabs)/_layout.tsx` that supplies both portal controllers to the tab tree and overlay hosts.
export function ChartTradeSheetPortalProvider({ children }: PropsWithChildren) {
  // Lazily create and retain the trade-sheet portal controller instance across renders.
  const controllerRef = useRef<ChartTradeSheetPortalController | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createChartTradeSheetPortalController();
  }

  // Lazily create and retain the trade-feedback portal controller instance across renders.
  const feedbackControllerRef = useRef<ChartTradeSheetPortalController | null>(null);
  if (feedbackControllerRef.current === null) {
    feedbackControllerRef.current = createChartTradeSheetPortalController();
  }

  // Provide both controllers to all descendant screens and root portal hosts.
  return (
    <ChartTradeSheetPortalContext.Provider value={controllerRef.current}>
      <ChartTradeFeedbackPortalContext.Provider value={feedbackControllerRef.current}>
        {children}
      </ChartTradeFeedbackPortalContext.Provider>
    </ChartTradeSheetPortalContext.Provider>
  );
}

// Props accepted by `ChartTradeSheetPortal` inside the Chart screen.
type ChartTradeSheetPortalProps = PropsWithChildren<{
  // Whether portaling to the root host is enabled (`true`) or children should render inline (`false`).
  enabled: boolean;

  // Whether the portaled subtree should stay mounted in the root host even while hidden.
  keepMounted: boolean;

  // Whether the portaled trade sheet is currently visible and interactive on screen.
  visible: boolean;

  // Top inset (in pixels) bounding the portaled sheet container.
  top: number;

  // Bottom inset (in pixels) bounding the portaled sheet container.
  bottom: number;

  // Optional one-shot idle pre-warm token: when changed while `keepMounted` is
  // true and hidden, triggers a single host commit so pre-warmed sheet views
  // materialize during idle time instead of on the first user tap.
  prewarmKey?: boolean | number;
}>;

/** Moves one live sheet branch above tab chrome without a native Modal/window. */
export function ChartTradeSheetPortal({
  bottom,
  children,
  enabled,
  keepMounted,
  prewarmKey,
  top,
  visible,
}: ChartTradeSheetPortalProps) {
  // Read the trade-sheet portal controller from context.
  const controller = useContext(ChartTradeSheetPortalContext);

  // Unique symbol identifying this `ChartTradeSheetPortal` instance as the portal owner.
  const ownerRef = useRef<symbol | null>(null);

  // Mutable ref holding the latest `children` JSX so the host can render updated content without re-registering.
  const latestChildrenRef = useRef<ReactNode>(children);
  latestChildrenRef.current = children;

  // Tracks the last committed `prewarmKey` so idle body pre-warming flushes once while hidden.
  const lastPrewarmKeyRef = useRef<boolean | number | undefined>(prewarmKey);

  // Initialize the unique owner symbol once on first render.
  if (ownerRef.current === null) {
    ownerRef.current = Symbol('chart-trade-sheet-portal-owner');
  }

  const owner = ownerRef.current;

  // Stable getter function passed to the controller so the host can pull the latest `children`.
  const renderCurrent = useCallback(() => latestChildrenRef.current, []);

  // Register this owner and its `renderCurrent` callback with the portal controller when `enabled` is true.
  useLayoutEffect(() => {
    if (!controller || !enabled) {
      return undefined;
    }

    return controller.register(owner, renderCurrent);
  }, [controller, enabled, owner, renderCurrent]);

  // Synchronize presentation bounds (`keepMounted`, `visible`, `top`, `bottom`) and invalidate visible content when `children` change.
  useLayoutEffect(() => {
    if (!controller || !enabled) {
      return;
    }

    // Publish updated visibility or insets; returns `true` if any presentation field changed.
    const presentationChanged = controller.setPresentation(owner, {
      keepMounted,
      visible,
      top,
      bottom,
    });

    const prewarmChanged = lastPrewarmKeyRef.current !== prewarmKey;
    lastPrewarmKeyRef.current = prewarmKey;

    // If presentation fields didn't change, bump `revision` when visible or when a one-shot
    // idle pre-warm transition needs the hidden host to materialize its warmed subtree.
    if (!presentationChanged && (visible || (keepMounted && prewarmChanged))) {
      controller.invalidate(owner);
    }
  }, [bottom, children, controller, enabled, keepMounted, owner, prewarmKey, top, visible]);

  // When portaled into the root host, render `null` inline; otherwise render `children` directly in place.
  return controller && enabled ? null : <>{children}</>;
}

// Memoized subscriber component that listens to `controller` and renders the portaled trade sheet in the root overlay layer.
const SubscribedChartTradeSheetPortalHost = memo(function SubscribedChartTradeSheetPortalHost({
  controller,
}: {
  controller: ChartTradeSheetPortalController;
}) {
  // Subscribe to the portal controller store so only this host re-renders when sheet state/content changes.
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const insets = useSafeAreaInsets();

  // Render nothing in the UI if the sheet is not kept mounted or no owner is registered.
  if (!snapshot.keepMounted || !snapshot.renderCurrent) {
    return null;
  }

  // Render the full-screen pass-through host (`zIndex: 37`) and the positioned sheet entry container.
  return (
    <View
      pointerEvents="box-none"
      style={styles.host}
      testID="chart-trade-sheet-portal-host"
    >
      {/* Inner container bounded by `top` and `bottom`; blocks touches and screen readers when hidden (`!snapshot.visible`).
          Disable offscreen alpha compositing so Android HWUI never allocates a hardware layer for descendant inputs (`RTX5-MOBILE-2M`). */}
      <View
        pointerEvents={snapshot.visible ? 'box-none' : 'none'}
        accessibilityElementsHidden={Platform.OS === 'ios' ? !snapshot.visible : undefined}
        importantForAccessibility={snapshot.visible ? 'auto' : 'no-hide-descendants'}
        needsOffscreenAlphaCompositing={false}
        style={[
          styles.entry,
          {
            top: snapshot.top,
            bottom: snapshot.bottom,
            paddingLeft: insets.left,
            paddingRight: insets.right,
            opacity: snapshot.visible ? 1 : 0,
          },
          snapshot.visible && styles.entryVisible,
        ]}
      >
        {/* Render the live trade sheet JSX supplied by `ChartTradeSheetPortal`. */}
        {snapshot.renderCurrent()}
      </View>
    </View>
  );
});

// Public root host component mounted above the tab bar in `app/(tabs)/_layout.tsx` for the Chart trade sheet.
export function ChartTradeSheetPortalHost() {
  const controller = useContext(ChartTradeSheetPortalContext);

  return controller
    ? <SubscribedChartTradeSheetPortalHost controller={controller} />
    : null;
}

/**
 * Returns `true` only while the portaled Chart SL/TP & Pending Order trade sheet
 * is mounted and visible. Subscribes strictly to the boolean visibility state so
 * live quote invalidations never re-render the tab chrome.
 */
export function useIsChartTradeSheetPortalVisible(): boolean {
  const controller = useContext(ChartTradeSheetPortalContext);

  const subscribe = useCallback(
    (listener: () => void) => (controller ? controller.subscribe(listener) : () => {}),
    [controller],
  );

  const getVisibilitySnapshot = useCallback(() => {
    if (!controller) {
      return false;
    }

    const snapshot = controller.getSnapshot();
    return snapshot.keepMounted && snapshot.visible;
  }, [controller]);

  return useSyncExternalStore(subscribe, getVisibilitySnapshot, getVisibilitySnapshot);
}

// Props accepted by `ChartTradeFeedbackPortal`.
type ChartTradeFeedbackPortalProps = PropsWithChildren<{
  /**
   * When true, the children render through the elevated feedback host (above
   * the trade sheet). When false they render inline, exactly where declared —
   * the normal chart flow is untouched.
   */
  enabled: boolean;
}>;

/**
 * Lifts trade execution feedback (receipt bar, success/error dialog) above the
 * SL/TP trade sheet. The sheet portals over the whole tab scene, so feedback
 * declared inside ChartScreen would otherwise be buried underneath it.
 */
export function ChartTradeFeedbackPortal({ children, enabled }: ChartTradeFeedbackPortalProps) {
  // Check whether the enclosing screen (`ChartScreen`) is currently focused in React Navigation.
  const isFocused = useIsFocused();

  // Only portal into the global host when both `enabled` AND the Chart screen is actively focused.
  const portalEnabled = enabled && isFocused;

  // Read the elevated trade-feedback portal controller (`zIndex: 38`) from context.
  const controller = useContext(ChartTradeFeedbackPortalContext);

  // Unique symbol identifying this feedback portal instance as the owner.
  const ownerRef = useRef<symbol | null>(null);

  // Mutable ref holding the latest feedback `children` JSX.
  const latestChildrenRef = useRef<ReactNode>(children);
  latestChildrenRef.current = children;

  // Initialize the unique owner symbol once on first render.
  if (ownerRef.current === null) {
    ownerRef.current = Symbol('chart-trade-feedback-portal-owner');
  }

  const owner = ownerRef.current;

  // Stable callback returning the latest feedback JSX to the root host.
  const renderCurrent = useCallback(() => latestChildrenRef.current, []);

  // Register ownership with the feedback portal controller while `portalEnabled` is true; automatically unregisters on blur or unmount.
  useLayoutEffect(() => {
    if (!controller || !portalEnabled) {
      return undefined;
    }

    return controller.register(owner, renderCurrent);
  }, [controller, portalEnabled, owner, renderCurrent]);

  // Mark the feedback portal host as mounted and full-screen (`top: 0, bottom: 0`), and invalidate whenever `children` update.
  useLayoutEffect(() => {
    if (!controller || !portalEnabled) {
      return;
    }

    // Full-screen entry; visibility is managed by the children themselves.
    const presentationChanged = controller.setPresentation(owner, {
      keepMounted: true,
      visible: true,
      top: 0,
      bottom: 0,
    });

    if (!presentationChanged) {
      controller.invalidate(owner);
    }
  }, [children, controller, portalEnabled, owner]);

  // When the Chart screen is not focused, render nothing so background trade feedback cannot appear.
  if (!isFocused) return null;

  // Render `null` inline when portaled to the root host, or render `children` inline when `portalEnabled` is false.
  return controller && portalEnabled ? null : <>{children}</>;
}

// Memoized subscriber component that renders the elevated trade execution feedback host (`zIndex: 38`).
const SubscribedChartTradeFeedbackPortalHost = memo(function SubscribedChartTradeFeedbackPortalHost({
  controller,
}: {
  controller: ChartTradeSheetPortalController;
}) {
  // Subscribe to the feedback portal controller store.
  const snapshot = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );

  // Render nothing when not mounted or when no feedback owner is registered.
  if (!snapshot.keepMounted || !snapshot.renderCurrent) {
    return null;
  }

  // Render the full-screen pass-through feedback host at `zIndex: 38` (above the `zIndex: 37` trade sheet).
  return (
    <View
      pointerEvents="box-none"
      style={styles.feedbackHost}
      testID="chart-trade-feedback-portal-host"
    >
      {snapshot.renderCurrent()}
    </View>
  );
});

// Public root host component mounted above `ChartTradeSheetPortalHost` in `app/(tabs)/_layout.tsx`.
export function ChartTradeFeedbackPortalHost() {
  const controller = useContext(ChartTradeFeedbackPortalContext);

  return controller
    ? <SubscribedChartTradeFeedbackPortalHost controller={controller} />
    : null;
}

// Styles controlling the z-index/elevation stacking and positioning of the trade sheet and feedback portal hosts.
const styles = StyleSheet.create({
  // Full-screen transparent overlay container for the trade sheet host (`zIndex: 37`).
  host: {
    ...StyleSheet.absoluteFillObject,
    elevation: 37,
    pointerEvents: 'box-none',
    zIndex: 37,
  },

  // Positioned inner slot for the trade sheet, defaulting to `zIndex: 0` when hidden.
  entry: {
    position: 'absolute',
    left: 0,
    right: 0,
    elevation: 0,
    zIndex: 0,
  },

  // Elevated stacking applied to the trade sheet slot when visible (`zIndex: 37`).
  entryVisible: {
    // Above bottom tab chrome; below OrderTicketLaunchHost (38/39).
    elevation: 37,
    zIndex: 37,
  },

  // Full-screen overlay container for trade execution feedback (`zIndex: 38`, above the `37` trade sheet).
  feedbackHost: {
    ...StyleSheet.absoluteFillObject,

    // Above the trade sheet entry (37); declared before OrderTicketLaunchHost
    // so the launch shell still wins ties.
    elevation: 38,
    pointerEvents: 'box-none',
    zIndex: 38,
  },
});
