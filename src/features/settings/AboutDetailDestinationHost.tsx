// =============================================================================
// FILE: src/features/settings/AboutDetailDestinationHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the full-screen detail pages opened from the About screen —
// specifically Privacy Policy, Account Deletion, and Contact Developer (Bug
// Report) — as instant overlays instead of slow standard navigation pushes.
//
// HOW IT WORKS:
// It acts as a "retained host" (a permanently mounted overlay container whose
// invisible layers already exist in native memory). When the user taps a row on
// the About screen, `aboutDetailDestinationController` flips the matching layer
// to visible right away via `setNativeProps` (bypassing slow screen transitions)
// and mounts only the active child screen. It also listens to the Android
// hardware Back button so pressing Back closes the active overlay cleanly.
//
// WORDS USED:
// - Retained host: a container that stays mounted in the background and shows
//   or hides full-screen layers with opacity and touch flags instead of pushing
//   a new route onto the navigation stack.
// - useSyncExternalStore: a React hook that subscribes to a plain JS controller
//   outside React and re-renders whenever its snapshot changes.
// - pointerEvents="box-none" / "none": controls whether invisible overlay views
//   block finger taps meant for screens underneath.
// =============================================================================

import { memo, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';
import { DeveloperContactRequestScreen } from './AboutScreen';
import { LegalDocumentScreen } from './LegalDocumentScreen';
import { IosRetainedSlideLayer } from '../../ui/components/IosRetainedSlideLayer';
import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';
import { requestBugReportClose } from './bugReportRuntime';
import {
  ABOUT_DETAIL_DESTINATIONS,
  aboutDetailDestinationController,
  type AboutDetailDestination,
} from './aboutDetailDestinationController';

/**
 * Sidebar-style retained host for About action rows that are not already
 * sidebar destinations (User Guide is). Native layers stay retained, while
 * only the active detail screen is mounted.
 */
export const AboutDetailDestinationHost = memo(function AboutDetailDestinationHost() {
  // Keep direct native view references for each overlay layer so we can toggle visibility immediately.
  const layerRefs = useRef<Partial<Record<AboutDetailDestination, View | null>>>({});

  // Subscribe to the external controller so React mounts the active detail screen when opened.
  const snapshot = useSyncExternalStore(
    aboutDetailDestinationController.subscribe,
    aboutDetailDestinationController.getSnapshot,
    aboutDetailDestinationController.getSnapshot,
  );

  const appliedNativeVisibleRef = useRef<Partial<Record<AboutDetailDestination, boolean>>>({});

  // Immediately updates opacity, z-order, touch handling, and screen-reader visibility on native views.
  // Skips untouched hidden layers so RN 0.88 Android Fabric never stamps `nativeProps_DEPRECATED` (`RTX5-MOBILE-3X`).
  const writeVisibilityNow = useCallback((destination: AboutDetailDestination | null) => {
    for (const key of ABOUT_DETAIL_DESTINATIONS) {
      const layer = layerRefs.current[key];
      const visible = destination === key;
      const prev = appliedNativeVisibleRef.current[key];
      if (!visible && prev === undefined) {
        continue;
      }
      if (prev === visible && Platform.OS === 'android') {
        continue;
      }
      appliedNativeVisibleRef.current[key] = visible;
      try {
        layer?.setNativeProps({
          ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null),
          importantForAccessibility: visible ? 'auto' : 'no-hide-descendants',
          pointerEvents: visible ? 'auto' : 'none',
          style: visible ? styles.layerVisible : styles.layerHidden,
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
  }, []);

  // Register our native-visibility callback with the controller while this host is mounted.
  useEffect(
    () => aboutDetailDestinationController.registerVisualApplier(writeVisibilityNow),
    [writeVisibilityNow],
  );

  // Re-assert native pointerEvents & opacity on foreground resume so stale iOS
  // Fabric `nativeProps_DEPRECATED` can never leave a closed About detail layer blocking touches.
  useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'resume') {
      const current = aboutDetailDestinationController.getSnapshot();
      writeVisibilityNow(current.visible ? current.destination : null);
    }
  }), [writeVisibilityNow]);

  // Closes whichever About detail overlay is currently open.
  const closeHost = useCallback(() => {
    aboutDetailDestinationController.hide();
  }, []);

  const closeContactDeveloperHost = useCallback(() => {
    requestBugReportClose(closeHost);
  }, [closeHost]);

  // Intercept the Android hardware Back button while an overlay is open.
  // For the bug-report form, ask the bug-report runtime first in case there are unsaved draft edits.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!aboutDetailDestinationController.isVisible()) {
        return false;
      }

      if (aboutDetailDestinationController.getSnapshot().destination === 'contact-developer') requestBugReportClose(closeHost);
      else closeHost();

      return true;
    });

    return () => subscription.remove();
  }, [closeHost]);

  // Render one retained full-screen layer per destination, mounting child screen content only when active.
  return (
    <View
      pointerEvents="box-none"
      style={styles.hostRoot}
      testID="about-detail-destination-host"
    >
      {ABOUT_DETAIL_DESTINATIONS.map((destination) => {
        const active = snapshot.visible && snapshot.destination === destination;

        return (
          <View
            key={destination}
            ref={(layer) => {
              layerRefs.current[destination] = layer;
            }}
            collapsable={false}
            needsOffscreenAlphaCompositing={false}
            pointerEvents={active ? 'auto' : 'none'}
            accessibilityElementsHidden={!active}
            importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
            style={[styles.layer, active ? styles.layerVisible : styles.layerHidden]}
            testID={`about-detail-destination-${destination}`}
          >
            {active ? (
              <IosRetainedSlideLayer
                active={active}
                onSwipeBack={destination === 'contact-developer' ? closeContactDeveloperHost : closeHost}
              >
                {/* Privacy Policy legal reader */}
                {destination === 'privacy-policy' ? (
                  <LegalDocumentScreen
                    document="privacy"
                    hosted
                    hostedActive
                    onHostedBack={closeHost}
                  />
                ) : null}

                {/* Account Deletion request form */}
                {destination === 'account-deletion' ? (
                  <DeveloperContactRequestScreen
                    mode="account-deletion"
                    hosted
                    hostedActive
                    onHostedBack={closeHost}
                  />
                ) : null}

                {/* Contact Developer / Bug Report form */}
                {destination === 'contact-developer' ? (
                  <DeveloperContactRequestScreen
                    mode="contact-developer"
                    hosted
                    hostedActive
                    onHostedBack={closeHost}
                  />
                ) : null}
              </IosRetainedSlideLayer>
            ) : null}
          </View>
        );
      })}
    </View>
  );
});

// Absolute overlay container and show/hide layer stacking styles.
const styles = StyleSheet.create({
  hostRoot: {
    ...StyleSheet.absoluteFillObject,

    // Above SidebarDestinationHost (20); below ChartSettingsHost (35) / ActionSheet.
    elevation: 28,
    zIndex: 28,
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
    elevation: 29,
    opacity: 1,
    zIndex: 29,
  },
});
