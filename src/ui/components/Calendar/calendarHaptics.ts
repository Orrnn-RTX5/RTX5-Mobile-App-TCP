// =============================================================================
// FILE: src/ui/components/Calendar/calendarHaptics.ts
//
// Small, safe phone vibration ("haptic") helper for the Calendar.
//
// What it does, in simple words:
//   - Tapping a day gives a tiny selection tick.
//   - Moving to the previous or next month/week gives a soft light tap.
//   - If the phone has no vibration support, or the app is running in a
//     plain Node test, everything stays silent and nothing crashes.
//
// OTA safety (important):
//   The native vibration module is looked up lazily at call time, first in
//   the Expo modules core registry and then in the global Expo registry.
//   This file never statically imports the haptics package, so an older
//   app binary without that native module compiled in stays safe after
//   an over-the-air (OTA) JavaScript update.
// =============================================================================

export type CalendarHapticsImpactStyle = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';

export type CalendarExpoHapticsModule = {
  selectionAsync?: () => Promise<void> | void;
  impactAsync?: (style: CalendarHapticsImpactStyle) => Promise<void> | void;
};

let cachedCalendarHapticsModule: CalendarExpoHapticsModule | null = null;

function isUsableCalendarHapticsModule(candidate: unknown): candidate is CalendarExpoHapticsModule {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const mod = candidate as CalendarExpoHapticsModule;
  return typeof mod.selectionAsync === 'function' || typeof mod.impactAsync === 'function';
}

// Runs a native haptic call and quietly swallows rejected promises so a
// failed vibration can never surface as an unhandled error in the app.
function swallowCalendarHapticResult(result: Promise<void> | void): void {
  try {
    void Promise.resolve(result).catch(() => undefined);
  } catch {
    // Ignore native bridge errors.
  }
}

// Day tap: prefer the soft selection tick, falling back to a light tap when
// the native module only exposes impact feedback.
function fireCalendarSelectionHaptic(mod: CalendarExpoHapticsModule): void {
  try {
    if (typeof mod.selectionAsync === 'function') {
      swallowCalendarHapticResult(mod.selectionAsync());
      return;
    }
  } catch {
    // Fall through to the light impact fallback below.
  }
  try {
    if (typeof mod.impactAsync === 'function') {
      swallowCalendarHapticResult(mod.impactAsync('light'));
    }
  } catch {
    // Ignore native bridge errors.
  }
}

// Month/week navigation: prefer a light impact tap, falling back to the
// selection tick when the native module only exposes selection feedback.
function fireCalendarNavigationHaptic(mod: CalendarExpoHapticsModule): void {
  try {
    if (typeof mod.impactAsync === 'function') {
      swallowCalendarHapticResult(mod.impactAsync('light'));
      return;
    }
  } catch {
    // Fall through to the selection fallback below.
  }
  try {
    if (typeof mod.selectionAsync === 'function') {
      swallowCalendarHapticResult(mod.selectionAsync());
    }
  } catch {
    // Ignore native bridge errors.
  }
}

// Lazily resolves the native vibration module. A successful lookup is
// cached; a missing module is not cached, so a module that appears later
// (for example a test double installed after import) is picked up.
function resolveCalendarHapticsModule(): CalendarExpoHapticsModule | null {
  if (cachedCalendarHapticsModule) {
    return cachedCalendarHapticsModule;
  }

  // 1. Optional native module through the Expo modules core registry.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expoCore = require('expo-modules-core') as {
      requireOptionalNativeModule?: (name: string) => unknown;
    };
    const nativeModule = expoCore?.requireOptionalNativeModule?.('ExpoHaptics');
    if (isUsableCalendarHapticsModule(nativeModule)) {
      cachedCalendarHapticsModule = nativeModule;
      return cachedCalendarHapticsModule;
    }
  } catch {
    // Continue probing the global Expo registry.
  }

  // 2. Global Expo module registry on the runtime global object.
  try {
    const globalExpo = (globalThis as { expo?: { modules?: Record<string, unknown> } }).expo;
    const globalModule = globalExpo?.modules?.ExpoHaptics;
    if (isUsableCalendarHapticsModule(globalModule)) {
      cachedCalendarHapticsModule = globalModule;
      return cachedCalendarHapticsModule;
    }
  } catch {
    // Optional native module absent; stay silent.
  }

  return null;
}

/** Clears the cached native module lookup. Used by tests between scenarios. */
export function resetCalendarHapticsCacheForTests(): void {
  cachedCalendarHapticsModule = null;
}

/**
 * Fires the soft selection tick for a day tap. Pass `false` to disable.
 * Silently does nothing when haptics are unavailable.
 */
export function triggerCalendarSelectionHaptic(enabled: boolean = true): void {
  if (!enabled) {
    return;
  }
  const mod = resolveCalendarHapticsModule();
  if (!mod) {
    return;
  }
  fireCalendarSelectionHaptic(mod);
}

/**
 * Fires a light impact tap for month/week navigation. Pass `false` to
 * disable. Silently does nothing when haptics are unavailable.
 */
export function triggerCalendarNavigationHaptic(enabled: boolean = true): void {
  if (!enabled) {
    return;
  }
  const mod = resolveCalendarHapticsModule();
  if (!mod) {
    return;
  }
  fireCalendarNavigationHaptic(mod);
}
