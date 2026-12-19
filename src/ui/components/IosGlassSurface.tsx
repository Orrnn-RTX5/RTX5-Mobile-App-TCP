// =============================================================================
// FILE: src/ui/components/IosGlassSurface.tsx
//
// A rounded background for small iOS controls (round header buttons, the Quotes search field).
// It fills its parent; the parent draws the icon or text on top of it.
//
// How it is drawn:
// - iPhone with iOS 26 or newer: real Apple "Liquid Glass" (the expo-glass-effect package).
// - Older iPhones: a frosted blur (the expo-blur package).
// - Android, and iPhones with the "Reduce Transparency" setting on: a plain solid fill.
//
// Two rules for whoever uses it. They come from the other glass surfaces in the app:
// - Apple's glass stops drawing for good when a view above it turns see-through. So never fade a
//   view that contains this surface; fade the things drawn on top of it instead.
// - Hidden tabs are made see-through. So pass `active={false}` while the screen is hidden. The
//   glass is then swapped for the solid fill, and it is built again when the screen comes back.
// =============================================================================

import { BlurView } from 'expo-blur';
import React, { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState, Platform, StyleSheet, View } from 'react-native';

import { loadNativeIosGlassRuntime } from '../navigation/iosLiquidGlassRuntime';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../utils/devicePerformanceTier';

// Single app-wide subscription for iOS "Reduce Transparency" so N mounted glass
// buttons share 1 native AccessibilityInfo listener instead of N per-instance listeners.
let iosReduceTransparencySnapshot = false;
let iosReduceTransparencyInFlight: Promise<void> | null = null;
let iosReduceTransparencySubscription: { remove?: () => void } | null = null;
let iosReduceTransparencyAppStateSubscription: { remove?: () => void } | null = null;
const iosReduceTransparencyListeners = new Set<() => void>();

function notifyIosReduceTransparency(nextValue: boolean): void {
  if (iosReduceTransparencySnapshot === nextValue) {
    return;
  }
  iosReduceTransparencySnapshot = nextValue;
  iosReduceTransparencyListeners.forEach((listener) => listener());
}

function refreshIosReduceTransparency(): void {
  if (Platform.OS !== 'ios' || iosReduceTransparencyInFlight) {
    return;
  }
  const query = AccessibilityInfo.isReduceTransparencyEnabled?.();
  if (!query || typeof query.then !== 'function') {
    return;
  }
  iosReduceTransparencyInFlight = query
    .then((enabled) => {
      notifyIosReduceTransparency(Boolean(enabled));
    })
    .catch(() => {})
    .finally(() => {
      iosReduceTransparencyInFlight = null;
    });
}

function subscribeIosReduceTransparency(listener: () => void): () => void {
  if (Platform.OS !== 'ios') {
    return () => {};
  }

  iosReduceTransparencyListeners.add(listener);

  if (!iosReduceTransparencySubscription) {
    refreshIosReduceTransparency();
    iosReduceTransparencySubscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (enabled) => notifyIosReduceTransparency(Boolean(enabled)),
    );
    iosReduceTransparencyAppStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        refreshIosReduceTransparency();
      }
    });
  }

  return () => {
    iosReduceTransparencyListeners.delete(listener);
    if (iosReduceTransparencyListeners.size === 0) {
      iosReduceTransparencySubscription?.remove?.();
      iosReduceTransparencySubscription = null;
      iosReduceTransparencyAppStateSubscription?.remove?.();
      iosReduceTransparencyAppStateSubscription = null;
    }
  };
}

function getIosReduceTransparencySnapshot(): boolean {
  return Platform.OS === 'ios' ? iosReduceTransparencySnapshot : false;
}

/**
 * The iOS "Reduce Transparency" accessibility setting. Always false on Android.
 * Refreshes from `AccessibilityInfo.isReduceTransparencyEnabled()` on mount so
 * runtime iOS Accessibility changes take effect immediately without restarting.
 */
export function useIosReduceTransparency(): boolean {
  useEffect(() => {
    if (Platform.OS === 'ios') {
      refreshIosReduceTransparency();
    }
  }, []);

  return useSyncExternalStore(
    subscribeIosReduceTransparency,
    getIosReduceTransparencySnapshot,
    getIosReduceTransparencySnapshot,
  );
}

// What the surface needs.
export type IosGlassSurfaceProps = Readonly<{
  // True while the screen that owns this surface is the visible one.
  active: boolean;

  // Dark or light theme.
  isDark: boolean;

  // Corner radius. Half the height gives a pill or a circle.
  radius: number;

  // Fill and border used when the surface is drawn solid.
  solidColor: string;
  solidBorderColor: string;
}>;

/**
 * The rounded background itself. See the top of this file for how it is drawn and the two rules.
 */
export const IosGlassSurface = React.memo(function IosGlassSurface({
  active,
  isDark,
  radius,
  solidColor,
  solidBorderColor,
}: IosGlassSurfaceProps) {
  const reduceTransparency = useIosReduceTransparency();
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );

  // Apple's glass component. It is null on Android, on iOS older than 26 and on old app builds.
  const nativeGlass = Platform.OS === 'ios' ? loadNativeIosGlassRuntime(Platform.OS) : null;
  const GlassView = nativeGlass?.GlassView ?? null;

  if (Platform.OS === 'ios' && !reduceTransparency && !conserveMemory) {
    // iOS 26+: Apple's own glass, set up the same way as the app's glass tab bar. Only while the
    // owning screen is visible; a hidden screen falls through to the solid fill below.
    if (GlassView && active) {
      return (
        <GlassView
          glassEffectStyle="regular"
          colorScheme={isDark ? 'dark' : 'light'}
          style={[StyleSheet.absoluteFillObject, { borderRadius: radius }]}
        />
      );
    }

    // Older iPhones (iOS 16-18): a frosted blur with a thin light edge. Gate by
    // `active` just like GlassView above so hidden tabs/hosts drop live offscreen
    // CABackdropLayer blur compositors and fall through to the solid fill below.
    if (!GlassView && active) {
      return (
        <View
          pointerEvents="none"
          style={[
            styles.clip,
            {
              borderRadius: radius,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isDark ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.10)',
            },
          ]}
        >
          <BlurView
            tint={isDark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
            intensity={isDark ? 94 : 96}
            style={StyleSheet.absoluteFillObject}
          />

          {/* A light wash, so the control stands out from what is behind it. */}
          <View
            style={[
              StyleSheet.absoluteFillObject,
              { backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(255, 255, 255, 0.35)' },
            ]}
          />
        </View>
      );
    }
  }

  // Android, "Reduce Transparency" on iOS, or a hidden screen: a plain solid fill.
  return (
    <View
      pointerEvents="none"
      style={[
        styles.clip,
        { borderRadius: radius, borderWidth: 1, backgroundColor: solidColor, borderColor: solidBorderColor },
      ]}
    />
  );
});

const styles = StyleSheet.create({
  // Fills the parent and cuts the fill to the rounded shape.
  clip: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
});
