// ============================================================================
// FILE: src/ui/navigation/iosNativeTabsRuntime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Safely probes at runtime whether the running iOS device & binary support
//   Apple's real built-in iOS 26 Liquid Glass `UITabBarController` via
//   `expo-router/native-tabs` (`react-native-screens` `RNSTabsHostIOS` +
//   `RNSTabsScreenIOS`).
//
//   OTA SAFETY:
//   - Always returns `null` on Android, Web, Node tests, iOS < 26, or any older
//     App Store iOS binary compiled without Xcode 26 / `RNSTabsHostIOS`.
//   - When returning non-null (iOS 26+ on an Xcode 26+ binary), the app renders
//     Apple's genuine system-native Liquid Glass `UITabBarController` (exact
//     native refraction lens, live blue highlight during drag, and Apple Taptic
//     Engine haptics). Otherwise, it seamlessly falls back to `FastTabs` +
//     `IosLiquidGlassTabBar` with zero crashes.
// ============================================================================

import type { NativeTabs as NativeTabsComponent } from 'expo-router/native-tabs';
import { loadNativeIosGlassRuntime } from './iosLiquidGlassRuntime';

export type IosNativeLiquidGlassTabsRuntime = Readonly<{
  NativeTabs: typeof NativeTabsComponent;
}>;

export type ResolveIosNativeTabsDeps = {
  isIos26LiquidGlassAvailable?: () => boolean;
  hasNativeComponent?: (componentName: string) => boolean;
  loadNativeTabsModule?: () => { NativeTabs?: typeof NativeTabsComponent } | null;
};

let cachedNativeTabsRuntime: IosNativeLiquidGlassTabsRuntime | null | undefined;

function defaultHasNativeComponent(componentName: string): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require('react-native') as {
      UIManager?: {
        hasViewManagerConfig?: (name: string) => boolean;
      };
    };
    if (typeof rn?.UIManager?.hasViewManagerConfig === 'function') {
      return Boolean(rn.UIManager.hasViewManagerConfig(componentName));
    }
    return false;
  } catch {
    return false;
  }
}

function defaultLoadNativeTabsModule(): { NativeTabs?: typeof NativeTabsComponent } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-router/native-tabs') as { NativeTabs?: typeof NativeTabsComponent };
  } catch {
    return null;
  }
}

/**
 * Pure, testable capability resolver for Apple's built-in iOS 26 Liquid Glass
 * `UITabBarController` (`expo-router/native-tabs`).
 */
export function resolveIosNativeLiquidGlassTabsRuntime(
  platform: string,
  deps: ResolveIosNativeTabsDeps = {},
): IosNativeLiquidGlassTabsRuntime | null {
  if (platform !== 'ios') {
    return null;
  }

  const isIos26LiquidGlassAvailable =
    deps.isIos26LiquidGlassAvailable ?? (() => Boolean(loadNativeIosGlassRuntime(platform)));
  const hasNativeComponent = deps.hasNativeComponent ?? defaultHasNativeComponent;
  const loadNativeTabsModule = deps.loadNativeTabsModule ?? defaultLoadNativeTabsModule;

  try {
    // Step 1: Confirm iOS 26+ native Liquid Glass is actually active on this device & binary.
    if (!isIos26LiquidGlassAvailable()) {
      return null;
    }

    // Step 2: Confirm `react-native-screens` v4.30+ native Fabric tabs components are linked
    // in this iOS binary before loading `expo-router/native-tabs`.
    if (!hasNativeComponent('RNSTabsHostIOS') || !hasNativeComponent('RNSTabsScreenIOS')) {
      return null;
    }

    const mod = loadNativeTabsModule();
    if (!mod?.NativeTabs) {
      return null;
    }

    return { NativeTabs: mod.NativeTabs };
  } catch {
    return null;
  }
}

/**
 * Cached runtime loader for Apple's built-in iOS 26 Liquid Glass `NativeTabs`.
 * Always returns `null` on Android, Web, iOS < 26, or legacy iOS binaries.
 */
export function loadIosNativeLiquidGlassTabsRuntime(
  platform: string,
): IosNativeLiquidGlassTabsRuntime | null {
  if (platform !== 'ios') {
    return null;
  }

  if (cachedNativeTabsRuntime !== undefined) {
    return cachedNativeTabsRuntime;
  }

  cachedNativeTabsRuntime = resolveIosNativeLiquidGlassTabsRuntime(platform);
  return cachedNativeTabsRuntime;
}
