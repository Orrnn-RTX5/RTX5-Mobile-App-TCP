// ============================================================================
// FILE: src/ui/navigation/iosLiquidGlassHaptics.ts
// ============================================================================
//
// Smooth, balanced iOS Taptic Engine feedback for the floating iOS Liquid Glass
// bottom menubar (`IosLiquidGlassTabBar.tsx`) across ALL iPhones and iPads.
//
// Tactile profile (balanced: smooth, clear & proper — never harsh, never weak):
//   - Quick tap on a tab: crisp `UIImpactFeedbackGenerator(.light)` tap.
//   - Hold / drag engage: cushioned `UIImpactFeedbackGenerator(.medium)` lift
//     pulse as the crystal glass droplet inflates.
//   - Continuous gliding without removing finger:
//       * Velvety `UISelectionFeedbackGenerator.selectionChanged()` rolling
//         micro-tick every ~14pt of continuous travel (min 32ms cadence) —
//         Apple's exact native continuous wheel/scrubber Taptic feel — falling
//         back to `impactAsync('soft')` if `selectionAsync` is unavailable.
//       * Proper `UIImpactFeedbackGenerator(.medium)` detent whenever crossing
//         into a new tab slot (resets the glide stride so pulses never clash).
//       * Crisp `UIImpactFeedbackGenerator(.rigid)` bump once when hitting the
//         left/right rubber-band edge overshoot.
//   - Strictly iOS-only (all iPhones + iPads via optional `ExpoHaptics` native
//     module; completely silent on Android, Web, Apple TV, Vision Pro, and
//     Mac Catalyst).
//   - 100% OTA-safe: resolves `ExpoHaptics` exclusively via
//     `requireOptionalNativeModule('ExpoHaptics')` and
//     `globalThis.expo?.modules?.ExpoHaptics` (never a static JS package
//     require, and never falls back to React Native's harsh 400ms iOS telephone
//     buzz when `ExpoHaptics` is absent on older native binaries).
// ============================================================================

export type PlatformDeviceLike = {
  OS?: string;
  isPad?: boolean;
  isTV?: boolean;
  isVision?: boolean;
  isMacCatalyst?: boolean;
  constants?: {
    interfaceIdiom?: string;
    isMacCatalyst?: boolean;
  };
};

export type HapticImpactStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';

export type OptionalExpoHapticsModule = {
  impactAsync?: (style: HapticImpactStyle) => Promise<void> | void;
  selectionAsync?: () => Promise<void> | void;
};

// Smooth continuous glide stride (pt) while dragging the glass droplet without lifting.
export const SMOOTH_GLIDE_STEP_PX = 14;

// Minimum time spacing (ms) between velvety continuous glide ticks.
export const SMOOTH_GLIDE_COOLDOWN_MS = 32;

// Minimum spacing (ms) for proper `.medium` tab-slot detent pulses.
export const SLOT_DETENT_COOLDOWN_MS = 24;

/**
 * Returns `true` strictly for iPhone devices (`Platform.OS === 'ios'` with
 * phone idiom). Returns `false` for iPad, Android, Web, TV, Vision, and Mac Catalyst.
 */
export function isIphoneDevice(platform: PlatformDeviceLike | null | undefined): boolean {
  if (!platform || platform.OS !== 'ios') {
    return false;
  }

  if (
    platform.isPad === true ||
    platform.isTV === true ||
    platform.isVision === true ||
    platform.isMacCatalyst === true
  ) {
    return false;
  }

  if (platform.constants?.isMacCatalyst === true) {
    return false;
  }

  const idiom = platform.constants?.interfaceIdiom;
  if (typeof idiom === 'string' && idiom.trim().length > 0 && idiom.trim().toLowerCase() !== 'phone') {
    return false;
  }

  return true;
}

/**
 * Returns `true` for ALL iOS handheld & tablet devices (every iPhone model +
 * every iPad model). Always returns `false` on Android, Web, Apple TV,
 * Vision Pro, and Mac Catalyst.
 */
export function isIosHapticsDevice(platform: PlatformDeviceLike | null | undefined): boolean {
  if (!platform || platform.OS !== 'ios') {
    return false;
  }

  if (
    platform.isTV === true ||
    platform.isVision === true ||
    platform.isMacCatalyst === true ||
    platform.constants?.isMacCatalyst === true
  ) {
    return false;
  }

  const idiom = platform.constants?.interfaceIdiom?.trim().toLowerCase();
  if (idiom && idiom !== 'phone' && idiom !== 'pad') {
    return false;
  }

  return true;
}

function isUsableHapticsModule(candidate: unknown): candidate is OptionalExpoHapticsModule {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const mod = candidate as OptionalExpoHapticsModule;
  return typeof mod.impactAsync === 'function' || typeof mod.selectionAsync === 'function';
}

let cachedExpoHaptics: OptionalExpoHapticsModule | null | undefined;

/**
 * Lazily resolves the native `ExpoHaptics` module directly via
 * `expo-modules-core` and the global Expo module registry without any static
 * JS package dependency so OTA updates stay 100% crash-safe on binaries both
 * with and without `ExpoHaptics` compiled in. Always returns `null` outside
 * iOS phones & iPads.
 */
export function resolveOptionalExpoHaptics(
  platform: PlatformDeviceLike | null | undefined,
): OptionalExpoHapticsModule | null {
  if (!isIosHapticsDevice(platform)) {
    return null;
  }

  if (cachedExpoHaptics !== undefined) {
    return cachedExpoHaptics;
  }

  // 1. expo-modules-core optional native module directly (calls Swift @JS impactAsync & selectionAsync)
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    const nativeMod = expoCore?.requireOptionalNativeModule?.('ExpoHaptics');
    if (isUsableHapticsModule(nativeMod)) {
      cachedExpoHaptics = nativeMod;
      return cachedExpoHaptics;
    }
  } catch {
    // Continue probing global Expo registry.
  }

  // 2. globalThis.expo.modules (Expo runtime global registry)
  try {
    const globalExpo = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo;
    const globalMod = globalExpo?.modules?.ExpoHaptics;
    if (isUsableHapticsModule(globalMod)) {
      cachedExpoHaptics = globalMod;
      return cachedExpoHaptics;
    }
  } catch {
    // Optional native module absent; stay silent without harsh legacy buzz.
  }

  cachedExpoHaptics = null;
  return null;
}

export type ScrubMoveEvent = {
  tabIndex: number;
  localX: number;
  atEdge?: boolean;
};

export type MenubarHapticsKind = 'tap' | 'engage' | 'glide' | 'slot' | 'edge' | 'none';

export type MenubarHapticsController = {
  /** Resets gesture tracking when touch ends or cancels. */
  reset: () => void;
  /** Seeds initial touch position & tab slot without firing immediately. */
  beginGesture: (initialTabIndex: number, initialLocalX?: number) => void;
  /** Fires a crisp light tap pulse when tapping a menu tab. */
  notifyTap: (tabIndex: number) => MenubarHapticsKind;
  /** Fires a clear medium lift pulse when the Liquid Glass droplet inflates or starts gliding. */
  notifyScrubEngage: (tabIndex: number, localX: number) => MenubarHapticsKind;
  /**
   * Fires velvety continuous selection ticks as the finger moves without
   * lifting, `.medium` detents on tab-slot crossings, and a single `.rigid`
   * elastic stopper bump when reaching the rubber-band edge.
   */
  notifyScrubMove: (event: ScrubMoveEvent) => MenubarHapticsKind;
};

/**
 * Creates a pure, testable iOS-only (all iPhones & iPads) smooth tactile
 * controller for the floating Liquid Glass bottom menubar.
 */
export function createIphoneMenubarHapticsController(options: {
  platform: PlatformDeviceLike | null | undefined;
  getHapticsModule?: () => OptionalExpoHapticsModule | null;
  now?: () => number;
}): MenubarHapticsController {
  const {
    platform,
    getHapticsModule = () => resolveOptionalExpoHaptics(platform),
    now = () => Date.now(),
  } = options;

  let lastTabIndex = -1;
  let lastGlideX = Number.NaN;
  let wasAtEdge = false;
  let lastPulseAtMs = -Infinity;

  const fireTapticSelection = (haptics: OptionalExpoHapticsModule): boolean => {
    try {
      if (typeof haptics.selectionAsync === 'function') {
        const result = haptics.selectionAsync();
        if (result && typeof (result as Promise<void>).catch === 'function') {
          void (result as Promise<void>).catch(() => {
            try {
              void Promise.resolve(haptics.impactAsync?.('soft')).catch(() => {});
            } catch {
              // Ignore secondary failure.
            }
          });
        }
        return true;
      }
      if (typeof haptics.impactAsync === 'function') {
        void Promise.resolve(haptics.impactAsync('soft')).catch(() => {});
        return true;
      }
    } catch {
      // Ignore native bridge error.
    }
    return false;
  };

  const fireTapticImpact = (
    haptics: OptionalExpoHapticsModule,
    style: HapticImpactStyle,
  ): boolean => {
    try {
      if (typeof haptics.impactAsync === 'function') {
        const result = haptics.impactAsync(style);
        if (result && typeof (result as Promise<void>).catch === 'function') {
          void (result as Promise<void>).catch(() => {
            try {
              void Promise.resolve(haptics.selectionAsync?.()).catch(() => {});
            } catch {
              // Ignore secondary failure.
            }
          });
        }
        return true;
      }
      if (typeof haptics.selectionAsync === 'function') {
        void Promise.resolve(haptics.selectionAsync()).catch(() => {});
        return true;
      }
    } catch {
      // Ignore native bridge error.
    }
    return false;
  };

  const dispatchPulse = (
    kind: Exclude<MenubarHapticsKind, 'none'>,
  ): MenubarHapticsKind => {
    if (!isIosHapticsDevice(platform)) {
      return 'none';
    }

    const haptics = getHapticsModule();
    if (!haptics) {
      return 'none';
    }

    const currentMs = now();
    const minCooldown =
      kind === 'glide'
        ? SMOOTH_GLIDE_COOLDOWN_MS
        : SLOT_DETENT_COOLDOWN_MS;
    if (currentMs - lastPulseAtMs < minCooldown) {
      return 'none';
    }

    const fired =
      kind === 'glide'
        ? fireTapticSelection(haptics)
        : fireTapticImpact(
            haptics,
            kind === 'tap'
              ? 'light'
              : kind === 'edge'
                ? 'rigid'
                : 'medium',
          );

    if (fired) {
      lastPulseAtMs = currentMs;
      return kind;
    }

    return 'none';
  };

  return {
    reset() {
      lastTabIndex = -1;
      lastGlideX = Number.NaN;
      wasAtEdge = false;
    },

    beginGesture(initialTabIndex: number, initialLocalX?: number) {
      lastTabIndex = initialTabIndex;
      lastGlideX =
        typeof initialLocalX === 'number' && Number.isFinite(initialLocalX)
          ? initialLocalX
          : Number.NaN;
      wasAtEdge = false;
    },

    notifyTap(tabIndex: number) {
      lastTabIndex = tabIndex;
      return dispatchPulse('tap');
    },

    notifyScrubEngage(tabIndex: number, localX: number) {
      lastTabIndex = tabIndex;
      lastGlideX = Number.isFinite(localX) ? localX : lastGlideX;
      return dispatchPulse('engage');
    },

    notifyScrubMove({ tabIndex, localX, atEdge = false }: ScrubMoveEvent) {
      if (!isIosHapticsDevice(platform)) {
        return 'none';
      }

      // 1. Entering rubber-band overshoot past the left/right edges -> single elastic bump.
      if (atEdge && !wasAtEdge) {
        wasAtEdge = true;
        lastTabIndex = tabIndex;
        lastGlideX = Number.isFinite(localX) ? localX : lastGlideX;
        return dispatchPulse('edge');
      }
      if (!atEdge) {
        wasAtEdge = false;
      }

      // 2. Crossing into a different tab slot -> proper medium detent (resets glide stride).
      if (tabIndex !== lastTabIndex) {
        lastTabIndex = tabIndex;
        if (Number.isFinite(localX)) {
          lastGlideX = localX;
        }
        return dispatchPulse('slot');
      }

      // 3. Smooth continuous gliding without lifting the finger -> velvety Taptic selection stride.
      if (!atEdge && Number.isFinite(localX)) {
        if (!Number.isFinite(lastGlideX)) {
          lastGlideX = localX;
          return 'none';
        }
        if (Math.abs(localX - lastGlideX) >= SMOOTH_GLIDE_STEP_PX) {
          const fired = dispatchPulse('glide');
          if (fired !== 'none') {
            lastGlideX = localX;
          }
          return fired;
        }
      }

      return 'none';
    },
  };
}
