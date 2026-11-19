// =============================================================================
// FILE: src/ui/layout/bottomTabBar.ts
//
// What this file does in the UI (in simple words):
// Computes the responsive pixel geometry of the 5-tab bottom navigation bar
// (Quotes, Chart, Trade, History, Settings) and keeps the Chart tab's bottom
// trade dock aligned to the exact same height:
//
// 1. `resolveBottomTabBarHeight` (used by `app/(tabs)/_layout.tsx` and
//    `ChartScreen.native.tsx`):
//    - Uses a standard 84px base height in portrait (`MT5_BOTTOM_TAB_BAR_BASE_HEIGHT`)
//      and a compact 64px base height (`MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT`)
//      in landscape or short portrait windows (`viewportHeight < 600`).
//    - Dynamically expands if the user's OS accessibility `fontScale` (capped at
//      `1.6x` via `BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER`) makes the stacked
//      28px icon slot + scaled 16px label + vertical padding taller than the
//      base height, preventing text from clipping under system navigation bars.
//    - Guarantees at least a 44px touch target above the device's bottom safe-area
//      inset (`safeAreaBottom`) plus 2px of extra breathing room.
//
// 2. `resolveBottomTabBarLayout` (used by `ThemedTabsChrome` in `app/(tabs)/_layout.tsx`):
//    - Returns the bar's `height`, `paddingTop` (4px compact / 8px standard),
//      and `paddingBottom` (at least `safeAreaBottom` so labels clear the iOS
//      Home Indicator or Android gesture bar).
//    - Computes `useInlineLabels`: switches the 5 tab buttons from vertical
//      icon-above-label stacking to horizontal side-by-side layout only when in
//      landscape AND each of the 5 tabs has at least `112 * labelScale` px of
//      usable width.
// =============================================================================

// Default base height (84px, before bottom safe-area inset) for the bottom tab bar in standard portrait windows.
export const MT5_BOTTOM_TAB_BAR_BASE_HEIGHT = 84;

// Reduced base height (64px, before bottom safe-area inset) used in landscape or short (<600px) portrait windows to save vertical screen space.
export const MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT = 64;

// Extra 2px vertical buffer added to the resolved tab bar height for the top hairline border and pixel rounding headroom.
export const BOTTOM_TAB_BAR_EXTRA_HEIGHT = 2;

// Input parameters used to calculate the bottom tab bar's height across screen orientations and text sizes.
type BottomTabBarHeightInput = {
  // Bottom safe-area inset in pixels (e.g., iOS Home Indicator or Android 3-button / gesture navigation bar).
  safeAreaBottom: number;

  // Optional flag indicating whether the caller is resolving height for the Chart tab dock.
  isChartTab?: boolean;

  // True when the app window width is greater than its height.
  isLandscape?: boolean;

  // Total height of the app viewport in pixels (used to detect short portrait / split-screen windows).
  viewportHeight?: number;

  // System accessibility text scale multiplier from `useWindowDimensions().fontScale` (defaults to 1).
  fontScale?: number;
};

// Base single-line height (16px) of each bottom tab text label at `fontScale = 1` (matches `styles.tabLabel.lineHeight` in `app/(tabs)/_layout.tsx`).
const BOTTOM_TAB_LABEL_LINE_HEIGHT = 16;

// Maximum font-scale multiplier (1.6x) allowed on bottom tab labels and the Trade tab's live floating P/L readout so oversized OS text never overflows a tab item.
export const BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER = 1.6;

// Returns `true` when the tab bar should use compact vertical chrome: either in landscape mode or when the window height is under 600px.
const isCompactViewport = (isLandscape: boolean, viewportHeight?: number) =>
  isLandscape || (viewportHeight !== undefined && viewportHeight < 600);

// Computes the total pixel height of the bottom tab bar (including the bottom safe-area inset) so both the navigation bar and Chart trade dock reserve identical space.
export function resolveBottomTabBarHeight({
  safeAreaBottom,
  isChartTab = false,
  isLandscape = false,
  viewportHeight,
  fontScale = 1,
}: BottomTabBarHeightInput) {
  // `isChartTab` is accepted for call-site parity with `ChartScreen.native.tsx`; both Chart and regular tabs share the exact same height formula.
  void isChartTab;

  // Check whether the current window qualifies for compact vertical chrome (landscape or height < 600px).
  const compact = isCompactViewport(isLandscape, viewportHeight);

  // Select the 64px compact base height or the 84px standard portrait base height.
  const baseHeight = compact
    ? MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT
    : MT5_BOTTOM_TAB_BAR_BASE_HEIGHT;

  // Keep the icon, scaled label, and a 44px touch target inside the bar even
  // on a short window. Insets belong to the bar, never to a scaled phone frame.
  // Clamp the effective font scale between 1x and 1.6x (`BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER`).
  const labelScale = Math.max(1, Math.min(fontScale, BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER));

  // Compute the height needed to fit the 28px icon slot + scaled 16px label + 4px label margin + top/bottom bar padding (8px total in compact, 16px in standard).
  const contentHeight = 28 + BOTTOM_TAB_LABEL_LINE_HEIGHT * labelScale + 4 + (compact ? 8 : 16);

  // Use whichever is tallest (baseHeight, scaled contentHeight, or 44px minimum touch target), then add non-negative bottom safe-area inset and 2px extra buffer.
  return Math.ceil(Math.max(baseHeight, contentHeight, 44))
    + Math.max(safeAreaBottom, 0)
    + BOTTOM_TAB_BAR_EXTRA_HEIGHT;
}

// Computes the full style/layout metrics (`height`, `paddingTop`, `paddingBottom`, and `useInlineLabels`) applied to the bottom tab bar in `app/(tabs)/_layout.tsx`.
export function resolveBottomTabBarLayout({
  availableWidth,
  viewportHeight,
  safeAreaBottom,
  isLandscape,
  fontScale = 1,
}: BottomTabBarHeightInput & { availableWidth: number; isLandscape: boolean }) {
  // Determine whether compact vertical padding (4px instead of 8px) applies.
  const compact = isCompactViewport(isLandscape, viewportHeight);

  // Clamp the accessibility font scale between 1x and 1.6x so inline-label width checks account for enlarged text.
  const labelScale = Math.max(1, Math.min(fontScale, BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER));

  return {
    // Total pixel height of the bottom tab bar container.
    height: resolveBottomTabBarHeight({ safeAreaBottom, isLandscape, viewportHeight, fontScale }),

    // Top inner padding above the tab icons (4px in compact/landscape, 8px in standard portrait).
    paddingTop: compact ? 4 : 8,

    // Bottom inner padding below the tab labels: at least `safeAreaBottom` so system gesture bars never overlap the text, with a 4px/8px floor when `safeAreaBottom` is 0.
    paddingBottom: Math.max(safeAreaBottom, compact ? 4 : 8),

    // Five equal tab items need room for both the icon and a readable label.
    // Rotation alone is insufficient on small phones or with larger text.
    // Place icon and label side-by-side (`flexDirection: 'row'`) only in landscape when each of the 5 tabs has at least `112 * labelScale` px of horizontal space.
    useInlineLabels: isLandscape && availableWidth / 5 >= 112 * labelScale,
  };
}
