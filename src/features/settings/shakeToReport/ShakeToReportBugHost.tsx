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
import { isBiometricAppLocked, subscribeBiometricAppLocked } from '../BiometricLockGate';
import { primeBugReportContext, requestBugReportClose } from '../bugReportRuntime';
import { aboutDetailDestinationController } from '../aboutDetailDestinationController';
import { subscribeToShake, type ShakeSensor } from './shakeSubscription';
import { createReanimatedShakeSensorBridge } from './reanimatedShakeSensorBridge';
import { ReanimatedShakeMotionSensor } from './ReanimatedShakeMotionSensor';

const UNAVAILABLE_SHAKE_SENSOR: ShakeSensor = {
  isAvailableAsync: async () => false,
  setUpdateInterval: () => undefined,
  addListener: () => ({ remove: () => undefined }),
};

async function loadPlatformShakeSensor(reanimatedFallback: ShakeSensor): Promise<ShakeSensor> {
  // Prefer expo-sensors' native Accelerometer on BOTH Android and iOS:
  // - iOS: delivers CoreMotion updates on a background OperationQueue (off main thread).
  // - Android: SensorProxy natively unregisters SensorManager in Activity.onPause() and
  //   avoids Reanimated's 20Hz Main-UI-Thread SensorEventListener + WindowManager Binder IPC
  //   as well as `useAnimatedSensor` HybridClass finalization during background GC (`RTX5-MOBILE-B`).
  // Fall back cleanly to Reanimated ONLY on legacy binaries where `expo-sensors` is absent;
  // if `expo-sensors` is linked and explicitly reports no accelerometer hardware, return an
  // unavailable no-op sensor instead of mounting `ReanimatedShakeMotionSensor`.
  if (Platform.OS === 'ios' || Platform.OS === 'android') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const expoSensors = require('expo-sensors') as { Accelerometer?: ShakeSensor };
      const accel = expoSensors?.Accelerometer;
      if (
        accel
        && typeof accel.isAvailableAsync === 'function'
        && typeof accel.setUpdateInterval === 'function'
        && typeof accel.addListener === 'function'
      ) {
        let available = false;
        try {
          available = await accel.isAvailableAsync();
        } catch {
          // RTX5-MOBILE-B: `expo-sensors` is linked on this binary (the require
          // above succeeded), so a hardware failure here means "no accelerometer".
          // Return the unavailable sensor instead of falling into the outer catch,
          // which would mount the Reanimated shake sensor on this binary.
          return UNAVAILABLE_SHAKE_SENSOR;
        }
        return available ? accel : UNAVAILABLE_SHAKE_SENSOR;
      }
    } catch {
      // Fall back to Reanimated sensor on legacy native binaries.
    }
  }
  return reanimatedFallback;
}

// Global host mounted near the app root that listens for phone shakes and opens the Bug Report overlay.
export function ShakeToReportBugHost() {
  const [visible, setVisible] = useState(false);
  const T = useTheme({ active: visible });
  const rootInsets = useSafeAreaInsets();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;
  const openRef = useRef(false);

  // Create one sensor bridge instance and track its active generation so hardware polling stops in background.
  const sensorBridge = useMemo(createReanimatedShakeSensorBridge, []);
  const sensorGeneration = useSyncExternalStore(
    sensorBridge.subscribeActivity, sensorBridge.getSnapshot, sensorBridge.getSnapshot,
  );

  // Dismiss any open Bug Report modal immediately if the biometric lock gate engages
  // so a native <Modal> window can never render above the lock screen.
  useEffect(() => subscribeBiometricAppLocked(() => {
    if (isBiometricAppLocked() && openRef.current) {
      setVisible(false);
      openRef.current = false;
    }
  }), []);

  // Wire up foreground-only shake detection on iOS and Android, blocking duplicate openings on Bug Report routes
  // and whenever the biometric lock gate or privacy curtain is active.
  useEffect(() => {
    if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;

    return subscribeToShake({
      loadSensor: () => loadPlatformShakeSensor(sensorBridge.sensor),
      lifecycle: AppState,
      canOpen: () => {
        if (isBiometricAppLocked()) {
          return false;
        }
        const detail = aboutDetailDestinationController.getSnapshot();

        return !openRef.current
          && pathnameRef.current !== '/settings/contact-developer'
          && !(detail.visible && detail.destination === 'contact-developer');
      },
      onShake: () => {
        if (isBiometricAppLocked()) {
          return;
        }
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

      {/* Full-screen Bug Report popup presented above whichever app screen the user shook from.
          Conditionally mounted only while open so hidden native Modal hosts never sit in UIKit's root VC chain. */}
      {visible ? (
        <Modal
          {...OVERLAY_MODAL_PROPS}
          visible
          animationType="none"
          onRequestClose={() => requestBugReportClose(close)}
        >
          <SafeAreaProvider style={{ flex: 1, backgroundColor: T.bg }}>
            <ShakeBugReportPage
              onClose={close}
              rootTopInset={rootInsets.top}
              rootBottomInset={rootInsets.bottom}
            />
          </SafeAreaProvider>
        </Modal>
      ) : null}
    </>
  );
}

// Wraps BugReportScreen with fresh safe-area insets and matching status-bar contrast inside the overlay.
function ShakeBugReportPage({
  onClose,
  rootTopInset,
  rootBottomInset,
}: {
  onClose: () => void;
  rootTopInset: number;
  rootBottomInset: number;
}) {
  const insets = useSafeAreaInsets();
  const dark = useIsDarkTheme();

  return (
    <>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <BugReportScreen
        inModal
        insetsTop={Math.max(insets.top, rootTopInset)}
        insetsBottom={Math.max(insets.bottom, rootBottomInset)}
        onClose={onClose}
      />
    </>
  );
}
