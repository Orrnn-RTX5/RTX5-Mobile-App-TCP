// =============================================================================
// FILE: src/features/chart/compactHeaderToolbarLayout.ts
//
// Pure layout & overflow-mirroring logic for the Chart screen's compact top
// toolbar (9 total slots: 4 feature icons on Page 1, 4 feature icons on Page 2,
// plus 1 permanently pinned 3-dot (`⋮`) More button on the right side in both
// views).
//
// Default (Page 1, no scrolling):
//   [Crosshair] [Timeframe] [Pending Order & SL/TP] [One-Click] | [⋮ More]
//   -> Tapping ⋮ surfaces the 4 off-screen Page 2 features at the top of the sheet.
//
// Scrolled horizontally (Page 2):
//   [Bar Replay*] [Drawing tools] [Chart Preferences] [Indicators] | [⋮ More]
//   (*Bar Replay is hidden when logged out.)
//   -> Tapping ⋮ dynamically swaps to surface the 4 off-screen Page 1 features.
//
// Wide screens (tablets / iPad / wide landscape):
//   All feature icons fit in a single row beside the pinned right ⋮ More button
//   with zero scrolling needed.
// =============================================================================

export type CompactHeaderToolbarPage = 0 | 1;

export type CompactHeaderPageOneAction =
  | 'crosshair'
  | 'timeframe'
  | 'pending'
  | 'oneClick';

export type CompactHeaderPageTwoAction =
  | 'replay'
  | 'drawings'
  | 'settings'
  | 'indicators';

export type CompactHeaderFeatureAction =
  | CompactHeaderPageOneAction
  | CompactHeaderPageTwoAction;

/**
 * Page 1 (default visible without scrolling): 4 primary trading icons to the
 * left of the permanently pinned right 3-dot (`⋮`) button (= 5 visible icons).
 */
export const COMPACT_HEADER_PAGE_ONE_ACTIONS: readonly CompactHeaderPageOneAction[] = [
  'crosshair',
  'timeframe',
  'pending',
  'oneClick',
] as const;

/**
 * Full Page 2 feature set (when Bar Replay is available for logged-in users).
 */
export const COMPACT_HEADER_PAGE_TWO_ALL_ACTIONS: readonly CompactHeaderPageTwoAction[] = [
  'replay',
  'drawings',
  'settings',
  'indicators',
] as const;

/**
 * ScrollView viewport width threshold (in dp/pt) at or above which all 8
 * feature icons fit cleanly in one row beside the pinned right ⋮ button
 * without needing 2-page horizontal scrolling (e.g., iPad / tablets / wide landscape).
 * Every portrait phone (320pt..440pt iOS, 360dp..430dp Android) has a ScrollView
 * viewport width below 360dp and uses the clean 2-page (4 + pinned ⋮) layout.
 */
export const COMPACT_HEADER_SINGLE_ROW_MIN_VIEWPORT_WIDTH = 360;

/**
 * Fixed horizontal reserve (dp/pt) consumed by the left Menu button, Ping badge,
 * hairline divider, and permanently pinned right 3-dot (`⋮`) button before `onLayout`
 * measures the exact ScrollView viewport width.
 */
export function resolveCompactHeaderFixedChromeWidth(screenWidth: number): number {
  const pingMargins = screenWidth > 0 && screenWidth < 350 ? 6 : 10;
  // 56 (menu) + 82 (ping) + pingMargins + 1 (divider) + 42 (pinned ⋮ + right inset)
  return 56 + 82 + pingMargins + 1 + 42;
}

/**
 * Returns the ordered feature icons shown on Page 2 (hiding Bar Replay when logged out).
 */
export function getCompactHeaderPageTwoActions(
  isBarReplayAllowed: boolean,
): readonly CompactHeaderPageTwoAction[] {
  return isBarReplayAllowed
    ? COMPACT_HEADER_PAGE_TWO_ALL_ACTIONS
    : ['drawings', 'settings', 'indicators'];
}

/**
 * Returns true when the top toolbar should render as 2 horizontal pages (4 icons
 * per page + pinned right ⋮ = 5 visible icons per view), and false on wide
 * tablets/landscape screens where all 8 feature icons fit in one row.
 */
export function resolveCompactHeaderUsesTwoPages(viewportWidth: number): boolean {
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return true;
  }
  return viewportWidth < COMPACT_HEADER_SINGLE_ROW_MIN_VIEWPORT_WIDTH;
}

/**
 * Maps the horizontal ScrollView offset to the active toolbar page (0 = Page 1,
 * 1 = Page 2) using a clean 50% midpoint threshold.
 */
export function resolveCompactHeaderPageFromOffset(
  offsetX: number,
  pageWidth: number,
): CompactHeaderToolbarPage {
  if (!Number.isFinite(offsetX) || !Number.isFinite(pageWidth) || pageWidth <= 0) {
    return 0;
  }
  return offsetX >= pageWidth * 0.5 ? 1 : 0;
}

/**
 * Resolves the exact off-screen toolbar feature actions to mirror inside the
 * pinned 3-dot (`⋮`) More sheet so whichever 4 icons are currently off-screen
 * are always equally reachable inside `⋮`:
 * - Page 1 active -> returns Page 2 features (Bar Replay*, Drawings, Chart Preferences, Indicators)
 * - Page 2 active -> returns Page 1 features (Crosshair, Timeframe, Pending Order & SL/TP, One-Click)
 * - Single-row wide mode -> returns [] (all toolbar features are already on-screen)
 */
export function resolveCompactHeaderOverflowActions(params: {
  usesTwoPages: boolean;
  activePage: CompactHeaderToolbarPage;
  isBarReplayAllowed: boolean;
}): readonly CompactHeaderFeatureAction[] {
  if (!params.usesTwoPages) {
    return [];
  }
  return params.activePage === 0
    ? getCompactHeaderPageTwoActions(params.isBarReplayAllowed)
    : COMPACT_HEADER_PAGE_ONE_ACTIONS;
}
