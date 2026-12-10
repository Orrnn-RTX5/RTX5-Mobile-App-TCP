// ============================================================================
// FILE: src/ui/navigation/iosNativeTabsRuntime.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Safely probes at runtime whether the running iOS device & binary support
//   Apple's real built-in `UITabBarController` via `expo-router/native-tabs`
//   (`react-native-screens` `RNSTabsHostIOS` + `RNSTabsScreenIOS`) across ALL
//   iOS 16.4–26+ versions.
//
//   OTA SAFETY:
//   - Always returns `null` on Android (protecting Android's Chart WebView from
//     `TabsContainer.kt`'s `Fragment.detach()`), Web, Node tests, or any older
//     App Store iOS binary compiled without `RNSTabsHostIOS` / `RNSTabsScreenIOS`.
//   - On iOS 16.4–18 binaries with `RNSTabsHostIOS` + `RNSTabsScreenIOS` linked,
//     returns `{ NativeTabs, isLiquidGlass: false }` so the app renders Apple's
//     crisp native `UITabBarController` with native material styling instead of
//     the heavy JS `IosLiquidGlassTabBar`.
//   - On iOS 26+ binaries with native Liquid Glass active, returns
//     `{ NativeTabs, isLiquidGlass: true }` for authentic WindowServer Liquid
//     Glass refraction, live drag highlight, and Apple Taptic Engine haptics.
// ============================================================================

import type { NativeTabs as NativeTabsComponent } from 'expo-router/native-tabs';
import { loadNativeIosGlassRuntime } from './iosLiquidGlassRuntime';

export type IosNativeLiquidGlassTabsRuntime = Readonly<{
  NativeTabs: typeof NativeTabsComponent;
  isLiquidGlass: boolean;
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

function hasNativeTabsHostConfig(
  hasNativeComponent: (componentName: string) => boolean = defaultHasNativeComponent,
): boolean {
  return hasNativeComponent('RNSTabsHostIOS') && hasNativeComponent('RNSTabsScreenIOS');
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
 * Pure, testable capability resolver for Apple's built-in `UITabBarController`
 * (`expo-router/native-tabs`) across ALL iOS 16.4–26+ devices whose binary links
 * `RNSTabsHostIOS` and `RNSTabsScreenIOS`.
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
    // Step 1: Confirm `react-native-screens` v4.30+ native Fabric tabs components are linked
    // in this iOS binary before loading `expo-router/native-tabs` (100% OTA-safe on older
    // App Store binaries). Applies across ALL iOS 16.4–26+ versions.
    if (!hasNativeTabsHostConfig(hasNativeComponent)) {
      return null;
    }

    const mod = loadNativeTabsModule();
    if (!mod?.NativeTabs) {
      return null;
    }

    // Step 2: Detect iOS 26+ native Liquid Glass solely to select native UITabBar
    // appearance styling (iOS 16–18 crisp material bar vs. iOS 26+ WindowServer glass).
    let isLiquidGlass = false;
    try {
      isLiquidGlass = Boolean(isIos26LiquidGlassAvailable());
    } catch {
      isLiquidGlass = false;
    }

    return { NativeTabs: mod.NativeTabs, isLiquidGlass };
  } catch {
    return null;
  }
}

/**
 * Cached runtime loader for Apple's built-in `UITabBarController` (`NativeTabs`).
 * Active on all iOS 16.4–26+ binaries linking `RNSTabsHostIOS` / `RNSTabsScreenIOS`;
 * always returns `null` on Android, Web, or legacy App Store iOS binaries.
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

/**
 * Boolean capability helper indicating whether native iOS `UITabBarController`
 * (`NativeTabs`) should be used for the given platform and runtime binary.
 */
export function shouldUseIosNativeLiquidGlassTabs(
  platform: string,
  deps?: ResolveIosNativeTabsDeps,
): boolean {
  if (platform !== 'ios') {
    return false;
  }
  return Boolean(
    deps
      ? resolveIosNativeLiquidGlassTabsRuntime(platform, deps)
      : loadIosNativeLiquidGlassTabsRuntime(platform),
  );
}
