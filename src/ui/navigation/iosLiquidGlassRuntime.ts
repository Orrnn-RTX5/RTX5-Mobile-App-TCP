// ============================================================================
// FILE: src/ui/navigation/iosLiquidGlassRuntime.ts
// ============================================================================
//
// Lightweight, strictly iOS-only runtime loader for Apple's native iOS 26
// Liquid Glass API (`expo-glass-effect` -> UIKit `UIGlassEffect` /
// `UIGlassContainerEffect`, already bundled via `expo-router` so 100% OTA-safe).
//
// Why this replaces Skia `makeImageFromView`:
//   - Zero blocking synchronous `RNSkiaModule.install()` at app launch.
//   - Zero `drawViewHierarchyInRect:afterScreenUpdates:YES` main-thread stalls
//     over live `<BlurView>` / `WKWebView` hierarchies (eliminates iOS hang).
//   - Zero Metal `<Canvas>` mount/unmount churn or Retina texture leaks.
//   - On iOS 26+ (Xcode 26+ builds / Expo Go), renders authentic hardware
//     Apple Liquid Glass directly in WindowServer at 120fps.
//   - On iOS 16-18 or builds without Xcode 26 SDK, returns `null` cleanly so
//     `IosLiquidGlassTabBar` uses the zero-hang native `<BlurView>` crystal
//     glass surface.
// ============================================================================

import type { ComponentType } from 'react';

export type NativeIosGlassRuntime = Readonly<{
  GlassView: ComponentType<any>;
  GlassContainer: ComponentType<any> | null;
}>;

type OptionalExpoGlassEffectNativeModule = {
  isGlassEffectAPIAvailable?: boolean;
  isLiquidGlassAvailable?: boolean;
};

type ExpoGlassEffectJsModule = {
  GlassView?: ComponentType<any>;
  GlassContainer?: ComponentType<any>;
  isGlassEffectAPIAvailable?: () => boolean;
  isLiquidGlassAvailable?: () => boolean;
};

type ExpoGlobalWithViewConfig = typeof globalThis & {
  expo?: {
    getViewConfig?: (moduleName: string, viewName?: string) => unknown;
  };
};

export type LoadNativeIosGlassDeps = {
  getOptionalNativeModule?: (name: string) => OptionalExpoGlassEffectNativeModule | null;
  hasNativeViewConfig?: (moduleName: string, viewName: string) => boolean;
  loadJsModule?: () => ExpoGlassEffectJsModule | null;
};

let cachedNativeGlassRuntime: NativeIosGlassRuntime | null | undefined;

function defaultGetOptionalNativeModule(name: string): OptionalExpoGlassEffectNativeModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as {
      requireOptionalNativeModule?: (moduleName: string) => OptionalExpoGlassEffectNativeModule | null;
    };
    return expoCore?.requireOptionalNativeModule?.(name) ?? null;
  } catch {
    return null;
  }
}

function defaultHasNativeViewConfig(moduleName: string, viewName: string): boolean {
  const getViewConfig = (globalThis as ExpoGlobalWithViewConfig).expo?.getViewConfig;
  if (typeof getViewConfig !== 'function') {
    return true;
  }
  try {
    return Boolean(getViewConfig(moduleName, viewName));
  } catch {
    return false;
  }
}

function defaultLoadJsModule(): ExpoGlassEffectJsModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-glass-effect') as ExpoGlassEffectJsModule;
  } catch {
    return null;
  }
}

/**
 * Pure, testable resolver for `expo-glass-effect` on iOS.
 *
 * Probes `requireOptionalNativeModule('ExpoGlassEffect')` and view configs
 * BEFORE evaluating `require('expo-glass-effect')` so older iOS binaries
 * without `ExpoGlassEffect` linked (and iOS 16.4–18 devices) never register
 * missing native view managers or log view-config warnings.
 */
export function resolveNativeIosGlassRuntime(
  platform: string,
  deps: LoadNativeIosGlassDeps = {},
): NativeIosGlassRuntime | null {
  if (platform !== 'ios') {
    return null;
  }

  const getOptionalNativeModule = deps.getOptionalNativeModule ?? defaultGetOptionalNativeModule;
  const hasNativeViewConfig = deps.hasNativeViewConfig ?? defaultHasNativeViewConfig;
  const loadJsModule = deps.loadJsModule ?? defaultLoadJsModule;

  try {
    // Step 1: Confirm the native ExpoGlassEffect module is linked in this iOS binary
    // and reports both Liquid Glass flags true before touching `requireNativeView`.
    const nativeModule = getOptionalNativeModule('ExpoGlassEffect');
    if (
      !nativeModule ||
      nativeModule.isGlassEffectAPIAvailable !== true ||
      nativeModule.isLiquidGlassAvailable !== true
    ) {
      return null;
    }

    // Step 2: Confirm `GlassView` actually has a native view config in this binary.
    if (!hasNativeViewConfig('ExpoGlassEffect', 'GlassView')) {
      return null;
    }

    const mod = loadJsModule();
    const apiAvailable =
      typeof mod?.isGlassEffectAPIAvailable === 'function' && mod.isGlassEffectAPIAvailable();
    const liquidGlassAvailable =
      typeof mod?.isLiquidGlassAvailable === 'function' && mod.isLiquidGlassAvailable();

    if (!apiAvailable || !liquidGlassAvailable || !mod?.GlassView) {
      return null;
    }

    const canUseGlassContainer =
      Boolean(mod.GlassContainer) && hasNativeViewConfig('ExpoGlassEffect', 'GlassContainer');

    return {
      GlassView: mod.GlassView,
      GlassContainer: canUseGlassContainer ? (mod.GlassContainer ?? null) : null,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves `expo-glass-effect` strictly on iOS when Apple's native `UIGlassEffect`
 * API is available at runtime. Always returns `null` on Android, Web, Node
 * tests, iOS < 26, or binaries built without Xcode 26+ / `ExpoGlassEffect`.
 */
export function loadNativeIosGlassRuntime(platform: string): NativeIosGlassRuntime | null {
  if (platform !== 'ios') {
    return null;
  }

  if (cachedNativeGlassRuntime !== undefined) {
    return cachedNativeGlassRuntime;
  }

  cachedNativeGlassRuntime = resolveNativeIosGlassRuntime(platform);
  return cachedNativeGlassRuntime;
}
