/**
 * Pure layout geometry helpers for the mobile Bar Replay bottom dock.
 *
 * Zero React Native / DOM imports so unit tests can verify dock positioning directly.
 */

import { IOS_BOTTOM_TAB_BAR_BASE_HEIGHT } from '../../ui/layout/bottomTabBar';

/** Exact height of the compact docked full-width ReplayToolbar on Android (42dp content + 1dp top border). */
export const REPLAY_TOOLBAR_DOCK_HEIGHT = 43;

/** Exact height of the docked ReplayToolbar on iOS (48pt content + 1pt top border). */
export const IOS_REPLAY_TOOLBAR_DOCK_HEIGHT = 49;

/** Exact height of the compact collapsed ReplayTradingSheet handle bar on Android (34dp content + 1dp top border). */
export const REPLAY_TRADING_HANDLE_HEIGHT = 35;

/** Exact height of the collapsed ReplayTradingSheet handle bar on iOS (40pt content + 1pt top border). */
export const IOS_REPLAY_TRADING_HANDLE_HEIGHT = 41;

/** Exact height of the inline Buy/Sell quick trade row on Android matching ChartTradeButtonsFeature (40dp + 2dp borders). */
export const REPLAY_INLINE_TRADE_ROW_HEIGHT = 42;

/** Exact height of the refined rounded inline Buy/Sell quick trade bar on iOS (44pt row + 6pt top + 4pt bottom). */
export const IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT = 54;

/** Approximate height of the floating ReplayQuickTradeOverlay card (kept exported for compatibility). */
export const REPLAY_QUICK_TRADE_HEIGHT = REPLAY_INLINE_TRADE_ROW_HEIGHT;

/** Fallback upper-bound hardware bottom inset exported for compatibility when callers omit measured window insets. */
export const IOS_MAX_HARDWARE_BOTTOM_INSET = 34;

export function resolveReplayToolbarDockHeight(platform?: string): number {
  return platform === 'ios' ? IOS_REPLAY_TOOLBAR_DOCK_HEIGHT : REPLAY_TOOLBAR_DOCK_HEIGHT;
}

export function resolveReplayTradingHandleHeight(platform?: string): number {
  return platform === 'ios' ? IOS_REPLAY_TRADING_HANDLE_HEIGHT : REPLAY_TRADING_HANDLE_HEIGHT;
}

export function resolveReplayInlineTradeRowHeight(platform?: string): number {
  return platform === 'ios' ? IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT : REPLAY_INLINE_TRADE_ROW_HEIGHT;
}

/**
 * Computes continuous viewport-proportional expanded height limits for ReplayTradingSheet
 * on BOTH Android and iOS so landscape, split-screen, compact, and tall viewports all
 * preserve chart visibility above the sheet while avoiding order-form clipping.
 */
export function resolveReplayTradingSheetHeights(
  windowHeight: number,
  platform?: string,
): { expandedMaxHeight: number; listScrollMaxHeight: number } {
  const safeHeight = Number.isFinite(windowHeight) && windowHeight > 0 ? windowHeight : 844;
  const isIos = platform === 'ios';
  // Platform-measured tab header + footer metrics chrome surrounding the scrollable body.
  const chromeHeight = isIos ? 74 : 56;
  const minScrollableBodyHeight = 76;
  const minExpandedHeight = chromeHeight + minScrollableBodyHeight;
  const maxExpandedHeight = isIos ? 392 : 268;
  const proportionalExpandedHeight = Math.round(safeHeight * 0.45);
  const expandedMaxHeight = Math.max(
    minExpandedHeight,
    Math.min(maxExpandedHeight, proportionalExpandedHeight),
  );
  return {
    expandedMaxHeight,
    listScrollMaxHeight: Math.max(minScrollableBodyHeight, expandedMaxHeight - chromeHeight),
  };
}

/**
 * Computes the extra bottom inset needed for the Bar Replay dock inside ChartScreen.
 *
 * When the bottom menubar is visible (`!isChartExpanded && !isMenubarHidden`), ChartScreen's
 * `<Screen>` is ALREADY laid out directly above the bottom menubar on both Android and iOS,
 * so returning `0` docks the Replay bar 0px flush above the menubar with zero double-counted gap.
 * When the menubar is hidden (during Bar Replay or Chart fullscreen), `<Screen>` extends to the
 * physical screen bottom, so `safeAreaBottom` keeps controls clear of system navigation chrome.
 * When a child `SafeAreaProvider` inside a native iOS `UITabBarController` reports a tab-bar-inflated
 * inset (`>= IOS_BOTTOM_TAB_BAR_BASE_HEIGHT`), strips the measured tab-bar / hardware inset dynamically.
 */
export function resolveReplayBottomInsetOffset(options: {
  isChartExpanded: boolean;
  isMenubarHidden?: boolean;
  safeAreaBottom: number;
  platform?: string;
  hardwareBottomInset?: number;
  tabBarHeight?: number;
}): number {
  const menubarHidden = options.isChartExpanded || options.isMenubarHidden === true;
  if (!menubarHidden) return 0;
  const raw =
    Number.isFinite(options.safeAreaBottom) && options.safeAreaBottom > 0
      ? options.safeAreaBottom
      : 0;
  if (raw <= 0) return 0;
  if (options.platform === 'ios' && raw >= IOS_BOTTOM_TAB_BAR_BASE_HEIGHT) {
    if (
      typeof options.hardwareBottomInset === 'number' &&
      Number.isFinite(options.hardwareBottomInset) &&
      options.hardwareBottomInset >= 0
    ) {
      return Math.min(raw, options.hardwareBottomInset);
    }
    if (
      typeof options.tabBarHeight === 'number' &&
      Number.isFinite(options.tabBarHeight) &&
      options.tabBarHeight > 0 &&
      raw > options.tabBarHeight
    ) {
      return Math.max(0, raw - options.tabBarHeight);
    }
    return IOS_MAX_HARDWARE_BOTTOM_INSET;
  }
  return raw;
}

/**
 * Computes the exact height occupied by the opaque edge-to-edge bottom Bar Replay dock
 * (expanded toolbar + collapsed paper trading handle + optional safe-area cap).
 */
export function computeReplaySolidDockHeight(options: {
  toolbarCollapsed: boolean;
  tradingEnabled: boolean;
  bottomInsetOffset: number;
  platform?: string;
}): number {
  const toolbarHeight = options.toolbarCollapsed
    ? 0
    : resolveReplayToolbarDockHeight(options.platform);
  const tradingHeight = options.tradingEnabled
    ? resolveReplayTradingHandleHeight(options.platform)
    : 0;
  const safeInset =
    Number.isFinite(options.bottomInsetOffset) && options.bottomInsetOffset > 0
      ? options.bottomInsetOffset
      : 0;
  return toolbarHeight + tradingHeight + safeInset;
}
