// =============================================================================
// FILE: ChartConfigDestinationHost.tsx
//
// What this file does:
// ChartConfigDestinationHost is mounted once at the root of the app (in the main layout file). It
// holds four fixed layers for the settings pages that open from Chart Preferences:
// Schema & Colors, Price source, Open order mode and Alerts.
//
// When the user taps one of these rows, the controller (chartConfigDestinationController) says
// which page is open. The host then builds that page inside its layer, still invisible. When the
// page reports its first layout, the controller shows the layer by changing the native view
// directly (setNativeProps), without waiting for React. This makes the page appear complete, with
// no half-drawn frame. Closing (back arrow or Android back button) hides the layer again.
//
// Main pieces, in order:
// 1. DESTINATION_ORDER: the four pages.
// 2. ChartConfigDestinationHost: the native show/hide function, the Android back button, and the
//    four layers in JSX.
// 3. Styles.
// =============================================================================

// React hooks, React Native views and the Android back button, the four settings pages and the
// controller.
import { memo, useCallback, useEffect, useRef, useSyncExternalStore, type ComponentType } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { ChartOpenOrderModeScreen } from './ChartOpenOrderModeScreen';
import { ChartPriceSourceScreen } from './ChartPriceSourceScreen';
import { PriceAlertsScreen } from './PriceAlertsScreen';
import {
  chartConfigDestinationController,
  type ChartConfigDestination,
} from './chartConfigDestinationController';
import type { ChartPropertiesScreenProps } from '../settings/ChartPropertiesScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

// Lazily load `ChartPropertiesScreen` only when the user actually opens Schema & Colors so
// cold-start evaluation of root retained hosts never drags in `LiveChartPreview` / 1.65 MB
// WebView JS strings.
let cachedChartPropertiesScreen: ComponentType<ChartPropertiesScreenProps> | null = null;
function getChartPropertiesScreen(): ComponentType<ChartPropertiesScreenProps> {
  if (!cachedChartPropertiesScreen) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../settings/ChartPropertiesScreen') as typeof import('../settings/ChartPropertiesScreen');
    cachedChartPropertiesScreen = mod.ChartPropertiesScreen;
  }
  return cachedChartPropertiesScreen;
}

function ChartPropertiesScreen(props: ChartPropertiesScreenProps) {
  const ScreenComponent = getChartPropertiesScreen();
  return <ScreenComponent {...props} />;
}

// The four pages that have a layer, in drawing order.
const DESTINATION_ORDER: ChartConfigDestination[] = [
  'schema-colors',
  'price-source',
  'open-order-mode',
  'alerts',
];

// memo = skip redrawing when the props did not change (this component has no props).
/**
 * Sidebar-style retained host for Chart Preferences configuration rows.
 * Native destination layers stay retained. The selected interactive screen
 * mounts behind Chart Preferences and is revealed only after its first layout.
 */
export const ChartConfigDestinationHost = memo(function ChartConfigDestinationHost() {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here: the native
  // views of the four layers, so they can be shown or hidden directly.
  const layerRefs = useRef<Partial<Record<ChartConfigDestination, View | null>>>({});

  // useSyncExternalStore = reads a value kept outside React and redraws when it changes. Here: the
  // controller's state (which page is open and whether it is ready).
  const snapshot = useSyncExternalStore(
    chartConfigDestinationController.subscribe,
    chartConfigDestinationController.getSnapshot,
    chartConfigDestinationController.getSnapshot,
  );

  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  // Shows the given page's layer and hides the others, by changing the native views directly.
  // Hidden layers are see-through, ignore touches and are hidden from screen readers.
  const writeVisibilityNow = useCallback((destination: ChartConfigDestination | null) => {
    for (const key of DESTINATION_ORDER) {
      const layer = layerRefs.current[key];
      const visible = destination === key;
      layer?.setNativeProps({
        accessibilityElementsHidden: !visible,
        importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
        pointerEvents: visible ? 'auto' : 'none',
        style: visible ? styles.layerVisible : styles.layerHidden,
      });
    }
  }, []);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Here it registers the show/hide function with the controller.
  useEffect(
    () => chartConfigDestinationController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave a closed config layer blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      const current = chartConfigDestinationController.getSnapshot();
      writeVisibilityNow(current.visible && current.ready ? current.destination : null);
    }
  }), [writeVisibilityNow]);

  // Closes the open page (used by each page's back arrow and by the Android back button).
  const closeHost = useCallback(() => {
    chartConfigDestinationController.hide();
  }, []);

  // Android back button: when a page is open, close it and stop the press here. Otherwise let the
  // app handle the press normally.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!chartConfigDestinationController.isVisible()) {
        return false;
      }

      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  // The host covers the whole screen but lets touches pass through its empty areas.
  return (
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="chart-config-destination-host"
    >
      {/* One full-screen layer per page. */}
      {DESTINATION_ORDER.map((destination) => {
        // "mounted": this page is open, so it is built. "active": it is also laid out and shown,
        // so it takes touches.
        const mounted = snapshot.visible && snapshot.destination === destination;
        const active = mounted && snapshot.ready;

        return (
          <View
            key={destination}

            // Remember the layer's native view.
            ref={(layer) => {
              layerRefs.current[destination] = layer;
            }}
            collapsable={false}
            pointerEvents={active ? 'auto' : 'none'}
            accessibilityElementsHidden={!active}
            importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
            style={[styles.layer, active ? styles.layerVisible : styles.layerHidden]}
            testID={`chart-config-destination-${destination}`}
          >
            {/* Build the page only while it is open. Its first layout tells the controller it may
                be shown. */}
            {mounted ? (
              <View
                collapsable={false}

                // When the page gets its size, ask the controller to show this exact open.
                onLayout={() => {
                  chartConfigDestinationController.revealMounted(snapshot.revision);
                }}
                style={styles.mountedScreen}
                testID={`chart-config-destination-${destination}-mounted-screen`}
              >
                {/* Pick the page for this layer. Each runs in "hosted" mode: it knows if it is on
                    screen and uses the host's close function as its back action. */}
                <IosRetainedSlideLayer active={active} onSwipeBack={closeHost}>
                  {destination === 'schema-colors' ? (
                    <ChartPropertiesScreen
                      hosted
                      hostedActive={active}
                      onHostedBack={closeHost}
                    />
                  ) : null}

                  {/* Price source page (which price the chart draws). */}
                  {destination === 'price-source' ? (
                    <ChartPriceSourceScreen
                      hosted
                      hostedActive={active}
                      onHostedBack={closeHost}
                    />
                  ) : null}

                  {/* Open order mode page (Regular, Risk calculator or One-click). */}
                  {destination === 'open-order-mode' ? (
                    <ChartOpenOrderModeScreen
                      hosted
                      hostedActive={active}
                      onHostedBack={closeHost}
                    />
                  ) : null}

                  {/* Price alerts page. */}
                  {destination === 'alerts' ? (
                    <PriceAlertsScreen
                      hosted
                      hostedActive={active}
                      onHostedBack={closeHost}
                    />
                  ) : null}
                </IosRetainedSlideLayer>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
});

// Styles for the host and its layers.
const styles = StyleSheet.create({
  // The host fills the screen and sits above the tabs and the Chart Preferences page.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above tabs / chart preferences route, below global ActionSheet (9999).
    elevation: 40,
    zIndex: 40,
  },

  // Each layer fills the host. Its own background is see-through.
  layer: {
    ...StyleSheet.absoluteFillObject,

    // Keep Chart Preferences visible if Android has laid out the destination
    // wrapper but has not composited its opaque screen descendants yet.
    backgroundColor: 'transparent',
  },

  // The built page fills its layer.
  mountedScreen: {
    flex: 1,
  },

  // A hidden layer: fully see-through and at the bottom.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // A visible layer: fully shown and on top.
  layerVisible: {
    elevation: 41,
    opacity: 1,
    zIndex: 41,
  },
});
