// =============================================================================
// FILE: src/features/trade/TradePositionActionHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// An always-mounted overlay container ("retained host") that instantly opens
// the Close Position, Close By, or Modify Position screen on top of the Trade
// or Chart tab without waiting for a full route navigation push.
//
// HOW IT WORKS:
// - Subscribes to `tradePositionActionHostController` to know which destination
//   (`close`, `close-by`, or `modify`) and `positionId` are currently active.
// - Registers a `writeVisibilityNow` visual applier that uses native
//   `setNativeProps` to toggle opacity, zIndex, and touch handling immediately.
// - Mounts only the active screen (`HostedModifyPositionModal` for Close and
//   Modify, `CloseByScreen` for Close By) in `hosted` mode and intercepts the
//   Android hardware Back button to dismiss the overlay cleanly.
//
// WORDS USED:
// - Retained host: A root overlay view kept permanently mounted so switching it
//   visible feels instant and avoids jarring screen transitions.
// =============================================================================

import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { CloseByScreen } from './CloseByScreen';
import { HostedModifyPositionModal } from '../modify-position/ModifyPositionModalHost';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import {
  hideTradePositionActionHost,
  tradePositionActionHostController,
} from './tradePositionActionHostController';

// Retained overlay host that opens Close, Close By, or Modify screens immediately without a router push.
/**
 * Chart-options-class retained host for Close / Close By / Modify.
 * The native cover stays retained, while only the visible position-action
 * screen is mounted.
 */
export const TradePositionActionHost = memo(function TradePositionActionHost() {
  // Ref to the full-screen native layer so we can toggle visibility immediately on show/hide.
  const layerRef = useRef<View | null>(null);

  // Subscribe to the external host controller for the current destination, visibility, and ticket ID.
  const snapshot = useSyncExternalStore(
    tradePositionActionHostController.subscribe,
    tradePositionActionHostController.getSnapshot,
    tradePositionActionHostController.getSnapshot,
  );

  const appliedNativeVisibleRef = useRef<boolean | null>(null);

  // Applies opacity, touch interception, and accessibility flags directly on the native view.
  // Skips redundant hidden->hidden writes so RN 0.88 Android Fabric never stamps
  // `nativeProps_DEPRECATED` on untouched hidden hosts (`RTX5-MOBILE-3X`).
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

  // Register the direct native visibility applier with the controller on mount.
  useEffect(
    () => tradePositionActionHostController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave this retained host blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      writeVisibilityNow(tradePositionActionHostController.isVisible());
    }
  }), [writeVisibilityNow]);

  // Stable dismissal callback passed into hosted child screens' Back buttons.
  const closeHost = useCallback(() => {
    hideTradePositionActionHost();
  }, []);

  // Intercept the Android hardware Back button while a hosted position action screen is open.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!tradePositionActionHostController.isVisible()) {
        return false;
      }

      closeHost();
      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  const active = snapshot.visible;
  const destination = snapshot.destination;
  const positionId = snapshot.positionId;

  // Render the permanently mounted overlay shell and mount only the active destination panel
  // (`close` -> HostedModifyPositionModal in close mode, `close-by` -> CloseByScreen,
  //  `modify` -> HostedModifyPositionModal in modify mode).
  return (
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="trade-position-action-host"
    >
      <View
        ref={layerRef}
        collapsable={false}
        needsOffscreenAlphaCompositing={false}
        pointerEvents={active ? 'auto' : 'none'}
        accessibilityElementsHidden={!active}
        importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
        style={[styles.layer, active ? styles.layerVisible : styles.layerHidden]}
        testID="trade-position-action-host-layer"
      >
        {active ? (
          <IosRetainedSlideLayer active={active} onSwipeBack={closeHost}>
            {destination === 'close' ? (
              <View
                pointerEvents="auto"
                style={styles.panelVisible}
              >
                <HostedModifyPositionModal initialMode="close" positionId={positionId} onClose={closeHost} />
              </View>
            ) : null}

            {destination === 'close-by' ? (
              <View
                pointerEvents="auto"
                style={styles.panelVisible}
              >
                <CloseByScreen
                  hosted
                  hostedActive
                  hostedPositionId={positionId}
                  onHostedBack={closeHost}
                />
              </View>
            ) : null}

            {destination === 'modify' ? (
              <View
                pointerEvents="auto"
                style={styles.panelVisible}
              >
                <HostedModifyPositionModal initialMode="modify" positionId={positionId} protectionLevel={snapshot.protectionLevel} onClose={closeHost} />
              </View>
            ) : null}
          </IosRetainedSlideLayer>
        ) : null}
      </View>
    </View>
  );
});

// Full-screen overlay stacking styles keeping the host above tabs but beneath top-level action sheets.
const styles = StyleSheet.create({
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above Trade tab chrome; below ActionSheet (9999).
    elevation: 44,
    zIndex: 44,
  },

  layer: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'transparent',
  },

  layerHidden: {
    elevation: 0,
    opacity: 0,
    zIndex: 0,
  },

  layerVisible: {
    elevation: 45,
    opacity: 1,
    zIndex: 45,
  },

  panelVisible: {
    ...StyleSheet.absoluteFillObject,
    opacity: 1,
    zIndex: 1,
  },
});
