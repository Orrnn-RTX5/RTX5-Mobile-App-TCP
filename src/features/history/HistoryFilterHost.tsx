// =============================================================================
// FILE: HistoryFilterHost.tsx
//
// What this file does:
// A full-screen layer that shows the History Filter screen on top of the History tab when the user
// taps the clock (filter) icon, without a normal page change. This makes the filter open at once.
//
// How it works:
// - The layer is placed once in the app's root layout and stays there all the time.
// - While closed it is invisible (opacity 0) and ignores touches. The filter screen inside is only
//   built while the layer is open.
// - The controller in historyFilterHostController says whether the layer is open. Opening and
//   closing first change the native view directly (fast), then React redraws.
// - The Android back button closes the layer when it is open.
//
// Used by: the root layout. Opened from the History screen, closed by the filter screen's back
// button, the Android back button, or when the tab layout leaves History.
// =============================================================================

// React tools, React Native building blocks, the filter screen and its open/close controller.
import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { HistoryFilterScreen } from './HistoryFilterScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  historyFilterHostController,
  hideHistoryFilterHost,
} from './historyFilterHostController';

// The always-present layer that holds the History Filter screen. memo means: skip redrawing when
// the props did not change (this component has no props).
/**
 * Chart-options-class retained host for History date filter (clock icon).
 * The native layer stays retained, while the interactive calendar only exists
 * for the visible lifetime of the host.
 */
export const HistoryFilterHost = memo(function HistoryFilterHost() {
  // A handle to the native layer view, so its visibility can be changed directly without waiting
  // for React to redraw. useRef keeps a value between redraws without causing a redraw.
  const layerRef = useRef<View | null>(null);

  // Follow the controller's open/closed state. useSyncExternalStore redraws this component
  // whenever the controller announces a change.
  const snapshot = useSyncExternalStore(
    historyFilterHostController.subscribe,
    historyFilterHostController.getSnapshot,
    historyFilterHostController.getSnapshot,
  );

  const appliedNativeVisibleRef = useRef<boolean | null>(null);

  // Shows or hides the layer by writing straight to the native view. Skips redundant
  // hidden->hidden writes so RN 0.88 Android Fabric never stamps `nativeProps_DEPRECATED`
  // on untouched hidden hosts (`RTX5-MOBILE-3X`).
  const writeVisibilityNow = useCallback((visible: boolean) => {
    if (!visible && appliedNativeVisibleRef.current === null) {
      return;
    }
    if (appliedNativeVisibleRef.current === visible && Platform.OS === 'android') {
      return;
    }
    appliedNativeVisibleRef.current = visible;
    try {
      layerRef.current?.setNativeProps({
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
        importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
        pointerEvents: visible ? 'auto' : 'none',
        style: visible ? styles.layerVisible : styles.layerHidden,
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, []);

  // Give the controller this fast show/hide function while the layer exists. useEffect runs after
  // drawing; the function it returns (here: unregister) runs when the layer goes away.
  useEffect(
    () => historyFilterHostController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave this retained host blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      writeVisibilityNow(historyFilterHostController.isVisible());
    }
  }), [writeVisibilityNow]);

  // Closes the layer through the controller.
  const closeHost = useCallback(() => {
    hideHistoryFilterHost();
  }, []);

  // Listen to the Android back button while the layer exists, and stop listening on cleanup.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      // The filter is not open: let Android (or other screens) handle the back press as usual.
      if (!historyFilterHostController.isVisible()) {
        return false;
      }

      // The filter is open: close it and tell Android the back press was handled.
      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  // Is the filter open right now?
  const active = snapshot.visible;

  return (
    // Outer full-screen frame. "box-none" means it never catches touches itself; only its children
    // can.
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="history-filter-host"
    >
      {/* The layer itself. While closed it is invisible, ignores touches and is hidden from screen
          readers. "collapsable" is off so Android keeps this view, because it is changed directly. */}
      <View
        ref={layerRef}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, active ? styles.layerVisible : styles.layerHidden]}
        testID="history-filter-host-layer"
      >
        {/* Build the filter screen and iOS slide layer only while open, avoiding idle SharedValues/GestureDetectors. */}
        {active ? (
          <IosRetainedSlideLayer active={active} onSwipeBack={closeHost}>
            <HistoryFilterScreen
              hosted
              hostedActive
              onHostedBack={closeHost}
            />
          </IosRetainedSlideLayer>
        ) : null}
      </View>
    </View>
  );
});

// Layer styles.
const styles = StyleSheet.create({
  // The outer frame covers the whole screen and sits above the History tab.
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above History tab chrome; below ActionSheet (9999) and RegisterLaunch (50).
    elevation: 42,
    zIndex: 42,
  },

  // The layer covers the whole screen with a see-through background.
  layer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },

  // Closed: invisible and at the bottom of the stack.
  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  // Open: fully visible and on top.
  layerVisible: {
    elevation: 43,
    opacity: 1,
    zIndex: 43,
  },
});
