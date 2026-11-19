// =============================================================================
// FILE: src/features/settings/shakeToReport/ShakeToReportBugHost.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Root-level host that powers "Shake to Report a Bug" across the whole mobile
// app (iOS and Android). When a user shakes their phone while the app is open
// (and they are not already on the Bug Report screen), this host captures the
// current screen's diagnostic context, dismisses the keyboard, and opens
// BugReportScreen inside a full-screen modal.
//
// HOW IT WORKS:
// - Connects ReanimatedShakeMotionSensor (hardware accelerometer) ->
//   createReanimatedShakeSensorBridge -> subscribeToShake (foreground-only
//   lifecycle + 3-second cooldown + 3-impulse shake detector).
// - Only mounts the hardware sensor component while `sensorGeneration > 0` so
//   no battery is used when the app is in the background.
// =============================================================================

import { usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard, Modal, Platform } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { OVERLAY_MODAL_PROPS } from '../../../ui/overlayModalProps';
import { BugReportScreen } from '../BugReportScreen';
import { primeBugReportContext, requestBugReportClose } from '../bugReportRuntime';
import { aboutDetailDestinationController } from '../aboutDetailDestinationController';
import { subscribeToShake } from './shakeSubscription';
import { createReanimatedShakeSensorBridge } from './reanimatedShakeSensorBridge';
import { ReanimatedShakeMotionSensor } from './ReanimatedShakeMotionSensor';

// Global host mounted near the app root that listens for phone shakes and opens the Bug Report overlay.
export function ShakeToReportBugHost() {
  const T = useTheme();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const openRef = useRef(false);
  const [visible, setVisible] = useState(false);

  // Create one sensor bridge instance and track its active generation so hardware polling stops in background.
  const sensorBridge = useMemo(createReanimatedShakeSensorBridge, []);
  const sensorGeneration = useSyncExternalStore(
    sensorBridge.subscribeActivity, sensorBridge.getSnapshot, sensorBridge.getSnapshot,
  );

  // Wire up foreground-only shake detection on iOS and Android, blocking duplicate openings on Bug Report routes.
  useEffect(() => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;

    return subscribeToShake({
      loadSensor: async () => sensorBridge.sensor,
      lifecycle: AppState,
      canOpen: () => {
        const detail = aboutDetailDestinationController.getSnapshot();

        return !openRef.current
          && pathnameRef.current !== '/settings/contact-developer'
          && !(detail.visible && detail.destination === 'contact-developer');
      },
      onShake: () => {
        primeBugReportContext(pathnameRef.current);
        openRef.current = true;
        Keyboard.dismiss();
        setVisible(true);
      },
    });
  }, [sensorBridge]);

  // Closes the Bug Report overlay and unlocks future shake triggers.
  const close = useCallback(() => {
    setVisible(false);
    openRef.current = false;
  }, []);

  return (
    <>
      {/* Mount the native motion sensor only while the bridge has an active foreground listener */}
      {sensorGeneration > 0 && (Platform.OS === 'android' || Platform.OS === 'ios') ? (
        <ReanimatedShakeMotionSensor
          key={sensorGeneration}
          generation={sensorGeneration}
          onSample={sensorBridge.emit}
        />
      ) : null}

      {/* Full-screen Bug Report popup presented above whichever app screen the user shook from */}
      <Modal
        {...OVERLAY_MODAL_PROPS}
        visible={visible}
        animationType="none"
        onRequestClose={() => requestBugReportClose(close)}
      >
        <SafeAreaProvider style={{ flex: 1, backgroundColor: T.bg }}>
          {visible ? <ShakeBugReportPage onClose={close} /> : null}
        </SafeAreaProvider>
      </Modal>
    </>
  );
}

// Wraps BugReportScreen with fresh safe-area insets and matching status-bar contrast inside the overlay.
function ShakeBugReportPage({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const dark = useIsDarkTheme();

  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <BugReportScreen insetsTop={insets.top} insetsBottom={insets.bottom} onClose={onClose} />
    </>
  );
}
