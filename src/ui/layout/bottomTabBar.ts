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
//    - On Android: uses a standard 84px base height in portrait
//      (`MT5_BOTTOM_TAB_BAR_BASE_HEIGHT`) and a compact 64px base height
//      (`MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT`) in landscape or short
//      portrait windows (`viewportHeight < 600`), plus `safeAreaBottom` + 2px.
//    - On iOS: uses the floating centered Liquid Glass capsule pill geometry
//      (`IOS_FLOATING_TAB_BAR_PILL_HEIGHT` + floating bottom clearance above
//      the Home Indicator) via `resolveIosFloatingTabBarMetrics`.
//    - Dynamically expands if the user's OS accessibility `fontScale` (capped at
//      `1.6x` via `BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER`) makes the stacked
//      icon slot + scaled label + vertical padding taller than the base height.
//
// 2. `resolveBottomTabBarLayout` (used by `ThemedTabsChrome` in `app/(tabs)/_layout.tsx`):
//    - Returns the bar's `height`, `paddingTop`, `paddingBottom`, and
//      `useInlineLabels` (horizontal side-by-side layout only in wide
//      landscape when each of the 5 tabs has at least `112 * labelScale` px).
// =============================================================================

// Default base height (84px, before bottom safe-area inset) for the bottom tab bar in standard portrait windows on Android.
export const MT5_BOTTOM_TAB_BAR_BASE_HEIGHT = 84;

// Reduced base height (64px, before bottom safe-area inset) used in landscape or short (<600px) portrait windows on Android to save vertical screen space.
export const MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT = 64;

// Apple HIG legacy reference height kept exported for compatibility.
export const IOS_BOTTOM_TAB_BAR_BASE_HEIGHT = 49;

// Compact iPhone landscape reference height kept exported for compatibility.
export const IOS_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT = 40;

// iOS floating centered Liquid Glass capsule pill height (portrait and compact/landscape).
export const IOS_FLOATING_TAB_BAR_PILL_HEIGHT = 62;
export const IOS_FLOATING_TAB_BAR_COMPACT_PILL_HEIGHT = 52;

// Horizontal side margin and centered maximum width (for iPads & wide landscape phones) of the iOS floating Liquid Glass pill.
export const IOS_FLOATING_TAB_BAR_HORIZONTAL_MARGIN = 16;
export const IOS_FLOATING_TAB_BAR_MAX_WIDTH = 420;

// Inner inset separating the resting active glass selection capsule from the outer pill rim.
export const IOS_FLOATING_TAB_BAR_INNER_PADDING = 4;

// Extra 2px vertical buffer added to the resolved Android tab bar height for the top hairline border and pixel rounding headroom.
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

  // Optional runtime platform ('ios' | 'android' | 'web'); iOS uses the floating centered Liquid Glass capsule.
  platform?: string;
};

// Resolved pixel geometry for the iOS-only floating centered Liquid Glass tab bar pill.
export type IosFloatingTabBarMetrics = Readonly<{
  // Total vertical footprint reserved by the floating capsule (`pillHeight + bottomOffset`).
  height: number;

  // Height of the floating glass pill capsule itself.
  pillHeight: number;

  // Centered horizontal width of the floating glass pill capsule (`<= IOS_FLOATING_TAB_BAR_MAX_WIDTH`).
  pillWidth: number;

  // Full capsule corner radius (`pillHeight / 2`).
  pillRadius: number;

  // Distance between the bottom of the floating pill and the bottom edge of the screen.
  bottomOffset: number;

  // Horizontal margin enforced on each side of the pill on narrow iPhones.
  horizontalMargin: number;

  // Inner inset between the outer pill rim and the resting active glass capsule.
  innerPadding: number;
}>;

// Base single-line height (16px) of each bottom tab text label at `fontScale = 1` (matches `styles.tabLabel.lineHeight` in `app/(tabs)/_layout.tsx`).
const BOTTOM_TAB_LABEL_LINE_HEIGHT = 16;

// Base single-line height (13pt) of each iOS tab label at `fontScale = 1` (matches `styles.tabLabelIos.lineHeight`).
const IOS_BOTTOM_TAB_LABEL_LINE_HEIGHT = 13;

// Maximum font-scale multiplier (1.6x) allowed on bottom tab labels and the Trade tab's live floating P/L readout so oversized OS text never overflows a tab item.
export const BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER = 1.6;

// Returns `true` when the tab bar should use compact vertical chrome: either in landscape mode or when the window height is under 600px.
const isCompactViewport = (isLandscape: boolean, viewportHeight?: number) =>
  isLandscape || (viewportHeight !== undefined && viewportHeight < 600);

// Resolves the floating centered Liquid Glass pill dimensions continuously from viewport geometry, safe-area insets, and Dynamic Type scale.
export function resolveIosFloatingTabBarMetrics({
  availableWidth,
  safeAreaBottom,
  isLandscape = false,
  viewportHeight,
  fontScale = 1,
}: Omit<BottomTabBarHeightInput, 'platform' | 'isChartTab'> & {
  availableWidth?: number;
}): IosFloatingTabBarMetrics {
  const compact = isCompactViewport(isLandscape, viewportHeight);
  const safeBottom = Math.max(Number.isFinite(safeAreaBottom) ? safeAreaBottom : 0, 0);
  const labelScale = Math.max(1, Math.min(fontScale, BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER));

  const basePillHeight = compact
    ? IOS_FLOATING_TAB_BAR_COMPACT_PILL_HEIGHT
    : IOS_FLOATING_TAB_BAR_PILL_HEIGHT;

  // Ensure the 25pt icon slot + scaled label + inner top/bottom capsule margins never clip under Dynamic Type.
  const scaledContentHeight =
    25 + IOS_BOTTOM_TAB_LABEL_LINE_HEIGHT * labelScale + 1 + (compact ? 10 : 18);

  const pillHeight = Math.ceil(Math.max(basePillHeight, scaledContentHeight, 48));

  // Position the floating capsule cleanly above the bottom safe-area inset:
  // - When a native iOS `UITabBarController` child `SafeAreaProvider` already bakes the
  //   native tab bar height into `safeAreaBottom` (>48pt portrait, or >=28pt compact landscape),
  //   preserve that measured footprint instead of double-adding `pillHeight` on top of it.
  // - Otherwise float the pill cleanly above the measured bottom safe-area inset.
  const includesNativeTabBar = safeBottom > 48 || (compact && safeBottom >= 28);
  const bottomOffset = includesNativeTabBar
    ? Math.max(Math.ceil(safeBottom) - pillHeight, 8)
    : compact
      ? (safeBottom > 0 ? Math.max(safeBottom - 11, 8) : 8)
      : safeBottom > 24
        ? safeBottom - 12
        : safeBottom > 0
          ? Math.max(safeBottom - 6, 12)
          : 10;

  const hasExplicitWidth =
    typeof availableWidth === 'number' && Number.isFinite(availableWidth);
  const normalizedWidth = hasExplicitWidth ? Math.max(0, availableWidth) : 0;
  const horizontalMargin =
    (hasExplicitWidth && normalizedWidth < 360) || compact
      ? 12
      : IOS_FLOATING_TAB_BAR_HORIZONTAL_MARGIN;
  const maxUsableWidth = hasExplicitWidth
    ? Math.max(0, normalizedWidth - horizontalMargin * 2)
    : IOS_FLOATING_TAB_BAR_MAX_WIDTH;
  const pillWidth = Math.min(maxUsableWidth, IOS_FLOATING_TAB_BAR_MAX_WIDTH);
  const nativeTabBarHeight = compact
    ? Math.max(Math.ceil(safeBottom), IOS_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT)
    : Math.max(Math.ceil(safeBottom), pillHeight + 8);

  return {
    height: includesNativeTabBar ? nativeTabBarHeight : pillHeight + bottomOffset,
    pillHeight,
    pillWidth,
    pillRadius: pillHeight / 2,
    bottomOffset,
    horizontalMargin,
    innerPadding: IOS_FLOATING_TAB_BAR_INNER_PADDING,
  };
}

// Computes the total pixel height of the bottom tab bar (including the bottom safe-area inset) so both the navigation bar and Chart trade dock reserve identical space.
export function resolveBottomTabBarHeight({
  safeAreaBottom,
  isChartTab = false,
  isLandscape = false,
  viewportHeight,
  fontScale = 1,
  platform,
}: BottomTabBarHeightInput) {
  // `isChartTab` is accepted for call-site parity with `ChartScreen.native.tsx`; both Chart and regular tabs share the exact same height formula.
  void isChartTab;

  if (platform === 'ios') {
    return resolveIosFloatingTabBarMetrics({
      safeAreaBottom,
      isLandscape,
      viewportHeight,
      fontScale,
    }).height;
  }

  // Check whether the current window qualifies for compact vertical chrome (landscape or height < 600px).
  const compact = isCompactViewport(isLandscape, viewportHeight);

  // Select the 64px compact base height or the 84px standard portrait base height (Android default).
  const baseHeight = compact
    ? MT5_BOTTOM_TAB_BAR_LANDSCAPE_BASE_HEIGHT
    : MT5_BOTTOM_TAB_BAR_BASE_HEIGHT;

  // Keep the icon, scaled label, and a 44px touch target inside the bar even
  // on a short window. Insets belong to the bar, never to a scaled phone frame.
  // Clamp the effective font scale between 1x and 1.6x (`BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER`).
  const labelScale = Math.max(1, Math.min(fontScale, BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER));

  // Compute the height needed to fit the icon slot + scaled label + vertical bar padding.
  const contentHeight = 28 + BOTTOM_TAB_LABEL_LINE_HEIGHT * labelScale + 4 + (compact ? 8 : 16);

  // Use whichever is tallest (base height, scaled contentHeight, or 44px minimum touch target), then add non-negative bottom safe-area inset and 2px buffer.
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
  platform,
}: BottomTabBarHeightInput & { availableWidth: number; isLandscape: boolean }) {
  const isIos = platform === 'ios';

  // Determine whether compact vertical padding applies.
  const compact = isCompactViewport(isLandscape, viewportHeight);

  // Clamp the accessibility font scale between 1x and 1.6x so inline-label width checks account for enlarged text.
  const labelScale = Math.max(1, Math.min(fontScale, BOTTOM_TAB_LABEL_MAX_FONT_MULTIPLIER));

  if (isIos) {
    const floating = resolveIosFloatingTabBarMetrics({
      availableWidth,
      viewportHeight,
      safeAreaBottom,
      isLandscape,
      fontScale,
    });

    return {
      // Total floating vertical footprint (pill height + bottom clearance above Home Indicator).
      height: floating.height,

      // Symmetric vertical inner padding inside the floating glass capsule.
      paddingTop: compact ? 4 : 6,
      paddingBottom: compact ? 4 : 6,

      // Centered floating pill keeps compact stacked icons + labels so all 5 items stay balanced inside the capsule.
      useInlineLabels: false,

      // Full iOS floating capsule geometry for `IosLiquidGlassTabBar`.
      iosFloating: floating,
    };
  }

  return {
    // Total pixel height of the bottom tab bar container.
    height: resolveBottomTabBarHeight({ safeAreaBottom, isLandscape, viewportHeight, fontScale, platform }),

    // Top inner padding above the tab icons (8px on portrait Android, 4px compact).
    paddingTop: compact ? 4 : 8,

    // Bottom inner padding below the tab labels: at least `safeAreaBottom` so system gesture bars never overlap the text.
    paddingBottom: Math.max(safeAreaBottom, compact ? 4 : 8),

    // Five equal tab items need room for both the icon and a readable label.
    // Rotation alone is insufficient on small phones or with larger text.
    // Place icon and label side-by-side (`flexDirection: 'row'`) only in landscape when each of the 5 tabs has at least `112 * labelScale` px of horizontal space.
    useInlineLabels: isLandscape && availableWidth / 5 >= 112 * labelScale,
  };
}
