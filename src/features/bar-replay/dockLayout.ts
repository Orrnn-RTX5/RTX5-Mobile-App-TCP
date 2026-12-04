/**
 * Pure layout geometry helpers for the mobile Bar Replay bottom dock.
 *
 * Zero React Native / DOM imports so unit tests can verify dock positioning directly.
 */

/** Exact height of the compact docked full-width ReplayToolbar (42dp content + 1dp top border). */
export const REPLAY_TOOLBAR_DOCK_HEIGHT = 43;

/** Exact height of the compact collapsed ReplayTradingSheet handle bar (34dp content + 1dp top border). */
export const REPLAY_TRADING_HANDLE_HEIGHT = 35;

/** Exact height of the inline Buy/Sell quick trade row matching ChartTradeButtonsFeature (40dp + 2dp borders). */
export const REPLAY_INLINE_TRADE_ROW_HEIGHT = 42;

/** Approximate height of the floating ReplayQuickTradeOverlay card (kept exported for compatibility). */
export const REPLAY_QUICK_TRADE_HEIGHT = REPLAY_INLINE_TRADE_ROW_HEIGHT;

/**
 * Computes the extra bottom inset needed for the Bar Replay dock inside ChartScreen.
 *
 * When `!isChartExpanded`, ChartScreen's `<Screen>` is ALREADY laid out directly above
 * the bottom menubar on both Android (`FastTabView` flex column) and iOS (`chartSceneStyle`
 * / `nativeChartSceneStyle` in `app/(tabs)/_layout.tsx`), so returning `0` docks the Replay
 * bar 0px flush above the menubar with zero double-counted gap.
 * In fullscreen (`isChartExpanded`), the menubar is hidden and `<Screen>` extends to the
 * physical screen bottom, so `safeAreaBottom` keeps controls clear of the Home Indicator /
 * gesture navigation bar.
 */
export function resolveReplayBottomInsetOffset(options: {
  isChartExpanded: boolean;
  safeAreaBottom: number;
}): number {
  if (!options.isChartExpanded) return 0;
  return Number.isFinite(options.safeAreaBottom) && options.safeAreaBottom > 0
    ? options.safeAreaBottom
    : 0;
}

/**
 * Computes the exact height occupied by the opaque edge-to-edge bottom Bar Replay dock
 * (expanded toolbar + collapsed paper trading handle + optional fullscreen safe-area cap).
 */
export function computeReplaySolidDockHeight(options: {
  toolbarCollapsed: boolean;
  tradingEnabled: boolean;
  bottomInsetOffset: number;
}): number {
  const toolbarHeight = options.toolbarCollapsed ? 0 : REPLAY_TOOLBAR_DOCK_HEIGHT;
  const tradingHeight = options.tradingEnabled ? REPLAY_TRADING_HANDLE_HEIGHT : 0;
  const safeInset =
    Number.isFinite(options.bottomInsetOffset) && options.bottomInsetOffset > 0
      ? options.bottomInsetOffset
      : 0;
  return toolbarHeight + tradingHeight + safeInset;
}
