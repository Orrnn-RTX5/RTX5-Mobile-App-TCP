// =============================================================================
// FILE: src/config/appDisplayVersion.ts
//
// WHAT THIS FILE DOES
//   Decides which version number the app SHOWS to people, for example
//   "1.1.62" in Settings, on the About screen and in the side menu.
//
// WHY IT EXISTS
//   The app can receive new JavaScript code "over the air" (an OTA update),
//   without a new install from the app store. The version number stored
//   inside the installed app (the "native" version) does NOT change when an
//   OTA update arrives. So we keep our own version number here and raise it
//   with every release. That way the screen always shows the real version of
//   the code that is running.
//
// WHO USES IT
//   - SettingsScreen, AboutScreen and SidebarDrawer call
//     resolveAppDisplayVersion() to print the version on screen.
//   - src/utils/startupDiagnostics.ts and src/utils/otaUpdates.ts read
//     APP_DISPLAY_VERSION directly.
//
// HOW TO RELEASE A NEW VERSION
//   Change '1.1.62' below AND the same number in appDisplayVersion.test.ts.
//   The test checks this exact number, so it fails if only one is changed.
// =============================================================================

// Step 1: look for a version number given as a build setting.
// - process.env.EXPO_PUBLIC_APP_DISPLAY_VERSION is a build setting. Expo copies
//   every EXPO_PUBLIC_... value into the app code when the app is bundled.
// - "?." means: if the value is missing (undefined), stop here and give back
//   undefined instead of crashing.
// - .trim() removes spaces at the start and the end (" 1.2.0 " -> "1.2.0").
// No build sets this value today (checked 2026-11-12: it is not in eas.json),
// so the result is undefined and the fixed number below is used.
const APP_DISPLAY_VERSION_OVERRIDE = process.env.EXPO_PUBLIC_APP_DISPLAY_VERSION?.trim();

// Step 2: the version number the app shows.
// "||" means "or": use the override if it is a non-empty text, otherwise use
// the fixed number '1.1.62'. Raise this number with every release.
export const APP_DISPLAY_VERSION = APP_DISPLAY_VERSION_OVERRIDE || '1.11.16';

/**
 * Returns the version text to show on screen.
 *
 * fallbackVersion is the version stored in the installed app (the native
 * version). It is used only if APP_DISPLAY_VERSION is empty. Because
 * APP_DISPLAY_VERSION always has a value ('1.1.62' at least), the fallback is
 * a safety net that normally never runs.
 *
 * Examples:
 *   resolveAppDisplayVersion('1.1.19') returns '1.1.62'
 *   resolveAppDisplayVersion('')       returns '1.1.62'
 */
export function resolveAppDisplayVersion(fallbackVersion?: string | null): string {
  // Take our own version number and remove spaces at both ends.
  const displayVersion = APP_DISPLAY_VERSION.trim();

  // A non-empty text counts as "true", so if we have a version, return it.
  if (displayVersion) {
    return displayVersion;
  }

  // Only reached if our own version is empty (should never happen):
  // use the installed app's version, and if that is missing too, show 'Local'.
  return fallbackVersion?.trim() || 'Local';
}
