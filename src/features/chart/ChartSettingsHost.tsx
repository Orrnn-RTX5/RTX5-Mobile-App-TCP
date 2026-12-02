// =============================================================================
// FILE: ChartSettingsHost.tsx
//
// The always-present layer that holds the Chart Preferences panel. The user opens Chart
// Preferences from the chart toolbar. This layer is mounted once in the root layout of the app and
// stays there. When the panel is closed the layer is invisible and ignores touches; when it opens,
// the layer becomes visible in the same frame and draws ChartSettingsScreen over the chart. Main
// pieces, in order:
// - ChartSettingsHost: reads the open / closed state, shows or hides the layer, and handles the
//   Android back button.
// - styles: full-screen layer and its visible / hidden looks.
// The open / closed state lives in chartSettingsHostController.ts.
// =============================================================================

// Imports: React tools, the settings screen itself and the two controllers (this panel, and the
// deeper config pages opened from it).
import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { ChartSettingsScreen } from './ChartSettingsScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  chartSettingsHostController,
  hideChartSettingsHost,
} from './chartSettingsHostController';
import { hideChartConfigDestination } from './chartConfigDestinationController';

// React.memo = skip redrawing when the props did not change (this component has no props).
/**
 * Sidebar-style retained host for Chart Preferences (toolbar options icon).
 * The native layer stays retained, while the interactive settings tree only
 * exists for the visible lifetime of the host.
 */
export const ChartSettingsHost = memo(function ChartSettingsHost() {
  // useRef = a box that keeps a value between redraws without causing a redraw. Here it holds the
  // native layer view so we can show or hide it directly.
  const layerRef = useRef<View | null>(null);

  // useSyncExternalStore = reads a value that lives outside React and redraws when it changes.
  // Here it is the open / closed state of the panel.
  const snapshot = useSyncExternalStore(
    chartSettingsHostController.subscribe,
    chartSettingsHostController.getSnapshot,
    chartSettingsHostController.getSnapshot,
  );

  // Shows or hides the layer at once by changing the native view directly (setNativeProps),
  // without waiting for a React redraw. This makes the tap feel instant. useCallback = keeps the
  // same function between redraws so children do not redraw for nothing. When hidden: screen
  // readers skip it, touches pass through, and it is fully transparent.
  const writeVisibilityNow = useCallback((visible: boolean) => {
    layerRef.current?.setNativeProps({
      accessibilityElementsHidden: !visible,
      importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
      pointerEvents: visible ? 'auto' : 'none',
      style: visible ? styles.layerVisible : styles.layerHidden,
    });
  }, []);

  // useEffect = runs after the screen is drawn and again when the listed values change; the
  // function it returns cleans up. Give the controller our "show / hide now" function; remove it
  // when this view goes away.
  useEffect(
    () => chartSettingsHostController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave this retained host blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      writeVisibilityNow(chartSettingsHostController.isVisible());
    }
  }), [writeVisibilityNow]);

  // Closes the panel (used by the back arrow inside the panel and by the Android back button).
  const closeHost = useCallback(() => {
    // Close nested config layers first so they never flash over the chart.
    hideChartConfigDestination();
    hideChartSettingsHost();
  }, []);

  // Android hardware back button: while the panel is open, close it instead of leaving the chart.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // Panel is closed: return false so the normal back behaviour of the app runs.
      if (!chartSettingsHostController.isVisible()) {
        return false;
      }

      // Panel is open: close it and return true to say "back press handled".
      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  // True while the panel is open.
  const active = snapshot.visible;

  return (
    // Outer full-screen wrapper. "box-none" lets touches reach the chart below when the inner
    // layer does not take them.
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="chart-settings-host"
    >
      {/* The panel layer. collapsable false keeps a real native view so setNativeProps can reach
          it. Touches and screen reader access are only on while the panel is open. */}
      <View
        ref={layerRef}
        collapsable={false}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, active ? styles.layerVisible : styles.layerHidden]}
        testID="chart-settings-host-layer"
      >
        {/* Build the settings screen only while the panel is open, so it does no work while closed.
            "hosted" tells the screen it lives in this layer, and its back arrow calls closeHost. */}
        <IosRetainedSlideLayer active={active} onSwipeBack={closeHost}>
          {active ? (
            <ChartSettingsScreen
              hosted
              hostedActive
              onHostedBack={closeHost}
            />
          ) : null}
        </IosRetainedSlideLayer>
      </View>
    </View>
  );
});

// Styles for the host.
const styles = StyleSheet.create({
  // Full-screen wrapper stacked above the chart and tab bar.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above chart chrome / tabs; below ChartConfigDestinationHost (40) and ActionSheet (9999).
    elevation: 35,
    zIndex: 35,
  },

  // Full-screen panel layer with a see-through background.
  layer: {
    ...StyleSheet.absoluteFillObject,

    // ChartSettingsScreen paints its own opaque T.bg; keep this neutral so light
    // mode does not flash a dark plate when the retained layer appears.
    backgroundColor: 'transparent',
  },

  // Closed look: invisible and pushed to the back.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // Open look: fully visible and in front of the chart.
  layerVisible: {
    elevation: 36,
    opacity: 1,
    zIndex: 36,
  },
});
