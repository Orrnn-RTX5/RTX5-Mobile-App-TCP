/**
 * OTA-safe subtle haptics for Bar Replay controls.
 *
 * Uses dynamic `resolveOptionalExpoHaptics()` so older Play Store / App Store
 * binaries without `ExpoHaptics` linked never crash on OTA updates.
 */

import { Platform } from 'react-native';
import {
  resolveOptionalExpoHaptics,
  type HapticImpactStyle,
  type PlatformDeviceLike,
} from '../../ui/navigation/iosLiquidGlassHaptics';

export function triggerReplayHapticImpact(style: HapticImpactStyle = 'light'): void {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
  try {
    const haptics = resolveOptionalExpoHaptics(Platform as unknown as PlatformDeviceLike);
    if (haptics && typeof haptics.impactAsync === 'function') {
      void Promise.resolve(haptics.impactAsync(style)).catch(() => undefined);
    }
  } catch {
    // Safe no-op on binaries without native ExpoHaptics.
  }
}

export function triggerReplayHapticSelection(): void {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
  try {
    const haptics = resolveOptionalExpoHaptics(Platform as unknown as PlatformDeviceLike);
    if (haptics && typeof haptics.selectionAsync === 'function') {
      void Promise.resolve(haptics.selectionAsync()).catch(() => undefined);
    }
  } catch {
    // Safe no-op.
  }
}
