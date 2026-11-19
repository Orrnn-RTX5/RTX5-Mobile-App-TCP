// =============================================================================
// FILE: src/ui/layout/responsiveLayout.ts
//
// What this file does in the UI (in simple words):
// Converts raw window dimensions (`width`, `height`, `fontScale`) and device
// safe-area insets (`top`, `right`, `bottom`, `left`) into safe, ready-to-use
// UI layout flags and spacing tokens (`resolveResponsiveLayout`):
//
// 1. Usable Area Calculation (`availableWidth` & `availableHeight`):
//    Subtracts notches, status bars, landscape camera cutouts, and system
//    navigation bars from the window dimensions (clamping transient `0` or
//    `NaN` measurements to at least `1px` so UI calculations never go negative).
// 2. Text-Scale-Aware Breakpoints (`isCompact` & `isWide`):
//    Divides `availableWidth` by `fontScale` (`readableWidth`) so a phone with
//    large accessibility text (`fontScale = 1.5`) automatically switches to the
//    compact single-column UI layout (`readableWidth < 360`) without shrinking
//    the user's text, while tablets in split-screen follow the actual app-window
//    width rather than the physical device model.
// 3. UI Chrome & Container Tokens (`isShort`, `isLandscape`, `horizontalPadding`,
//    `contentMaxWidth`):
//    Drives compact top-bar padding (`AppHeader.tsx`), scrollable vs. pinned
//    account summaries on Trade/History (`shouldScrollTradingSummary`), and
//    responsive header stacking in Settings (`SettingsEnterpriseComponents.tsx`).
// =============================================================================

// Raw window dimensions and optional accessibility font scale reported by React Native's `useWindowDimensions()`.
export type ViewportSize = Readonly<{ width: number; height: number; fontScale?: number }>;

// Safe-area edge insets in pixels reported by `useSafeAreaInsets()` (status bar/notch at top, gesture bar at bottom, camera cutouts on left/right).
export type LayoutInsets = Readonly<{ top: number; right: number; bottom: number; left: number }>;

// Returns `value` when it is a finite number greater than 0; otherwise returns `fallback` (guards against transient `0`, `NaN`, or `Infinity` during app boot/rotation).
const finitePositive = (value: number, fallback: number) =>
  Number.isFinite(value) && value > 0 ? value : fallback;

// Normalizes a safe-area inset so negative, `NaN`, or infinite values safely become `0`.
const safeInset = (value: number) => Number.isFinite(value) ? Math.max(0, value) : 0;

/** Breakpoints use the usable app window, including split-screen and rotation. */
export function resolveResponsiveLayout(viewport: ViewportSize, insets: LayoutInsets) {
  // Sanitize total window width (fallback to 1px if temporarily 0 or invalid).
  const width = finitePositive(viewport.width, 1);

  // Sanitize total window height (fallback to 1px if temporarily 0 or invalid).
  const height = finitePositive(viewport.height, 1);

  // Sanitize accessibility font scale multiplier (defaults to 1 when omitted or invalid).
  const fontScale = finitePositive(viewport.fontScale ?? 1, 1);

  // Usable horizontal width inside left and right safe-area cutouts (never less than 1px).
  const availableWidth = Math.max(1, width - safeInset(insets.left) - safeInset(insets.right));

  // Usable vertical height inside top status bar/notch and bottom home indicator/gesture bar (never less than 1px).
  const availableHeight = Math.max(1, height - safeInset(insets.top) - safeInset(insets.bottom));

  // Larger text needs the same single-column layout as a narrower window.
  // Effective width in "normal-font pixels" so larger accessibility text triggers compact layouts early before labels wrap or clip.
  const readableWidth = availableWidth / Math.max(1, fontScale);

  // True on narrow phones (<360px usable width) or when enlarged text makes the effective width narrower than 360px.
  const isCompact = readableWidth < 360;

  // True on tablet / desktop windows with at least 768px of effective readable width.
  const isWide = readableWidth >= 768;

  // Standard outer left/right screen padding: 12px on compact screens, 24px on wide tablet/desktop windows, and 16px on regular phones.
  const horizontalPadding = isCompact ? 12 : isWide ? 24 : 16;

  return {
    // Sanitized total window dimensions, font scale, and inset-adjusted usable dimensions.
    width, height, fontScale, availableWidth, availableHeight,

    // Width breakpoint flags for compact single-column UI vs. wide multi-column/tablet UI.
    isCompact, isWide,

    // True when usable vertical height is under 500px (e.g., phone in landscape, split-screen, or soft keyboard open); compacts `AppHeader` and scrolls Trade/History summaries.
    isShort: availableHeight < 500,

    // True when the app window is wider than it is tall.
    isLandscape: width > height,

    // Recommended horizontal screen edge padding in pixels (12, 16, or 24).
    horizontalPadding,

    // Maximum readable width for centered content cards/containers (capped at 960px on wide screens, 600px on standard screens, and never exceeding `availableWidth`).
    contentMaxWidth: Math.min(availableWidth, isWide ? 960 : 600),
  };
}
