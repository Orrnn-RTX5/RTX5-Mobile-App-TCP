/**
 * Pure layout geometry helpers for the mobile Bar Replay bottom dock.
 *
 * Zero React Native / DOM imports so unit tests can verify dock positioning directly.
 */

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

/** Physical hardware Home Indicator bottom inset on Face ID iPhones (prevents stale iOS 26 UITabBarController >48pt ghost voids). */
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
 * Computes responsive expanded height limits for ReplayTradingSheet.
 * Android keeps its exact proven compact limits (268 / 212); iOS scales smoothly
 * so the full Pending Order Form (including submit CTA) renders unclipped while
 * keeping live chart candles clearly visible above the sheet.
 */
export function resolveReplayTradingSheetHeights(
  windowHeight: number,
  platform?: string,
): { expandedMaxHeight: number; listScrollMaxHeight: number } {
  if (platform !== 'ios') {
    return {
      expandedMaxHeight: 268,
      listScrollMaxHeight: 212,
    };
  }
  const safeHeight = Number.isFinite(windowHeight) && windowHeight > 0 ? windowHeight : 844;
  // Tab header (~44pt) + footer metrics (~30pt) = 74pt chrome around the scrollable body.
  const chromeHeight = 74;
  if (safeHeight < 500) {
    const expandedMaxHeight = Math.max(150, Math.round(safeHeight * 0.42));
    return {
      expandedMaxHeight,
      listScrollMaxHeight: Math.max(76, expandedMaxHeight - chromeHeight),
    };
  }
  const expandedMaxHeight = Math.max(250, Math.min(392, Math.round(safeHeight * 0.45)));
  return {
    expandedMaxHeight,
    listScrollMaxHeight: Math.max(176, expandedMaxHeight - chromeHeight),
  };
}

/**
 * Computes the extra bottom inset needed for the Bar Replay dock inside ChartScreen.
 *
 * When the bottom menubar is visible (`!isChartExpanded && !isMenubarHidden`), ChartScreen's
 * `<Screen>` is ALREADY laid out directly above the bottom menubar on both Android and iOS,
 * so returning `0` docks the Replay bar 0px flush above the menubar with zero double-counted gap.
 * When the menubar is hidden (during Bar Replay or Chart fullscreen), `<Screen>` extends to the
 * physical screen bottom, so `safeAreaBottom` keeps controls clear of the iOS Home Indicator /
 * Android system navigation bar (clamping stale iOS 26 NativeTabs `>48pt` insets to 34pt).
 */
export function resolveReplayBottomInsetOffset(options: {
  isChartExpanded: boolean;
  isMenubarHidden?: boolean;
  safeAreaBottom: number;
  platform?: string;
}): number {
  const menubarHidden = options.isChartExpanded || options.isMenubarHidden === true;
  if (!menubarHidden) return 0;
  const raw =
    Number.isFinite(options.safeAreaBottom) && options.safeAreaBottom > 0
      ? options.safeAreaBottom
      : 0;
  if (raw <= 0) return 0;
  if (options.platform === 'ios' && raw > 48) {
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
