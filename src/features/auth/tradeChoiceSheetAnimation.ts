// =============================================================================
// FILE: src/features/auth/tradeChoiceSheetAnimation.ts
//
// What this file does (in simple words):
// Pure geometry and timing rules for the logged-out "Trading Account Required"
// bottom choice sheet (`TradeAccountChoiceSheet` in `LoginAccountScreen.tsx`).
//
// Why this exists:
// On Android, a newly mounted `<Modal statusBarTranslucent navigationBarTranslucent>`
// briefly lays out at pre-edge-to-edge height (floating ~165 px above the bottom
// navigation bar) and its inner `<SafeAreaProvider>` can momentarily emit
// `insets.bottom = 0` (~40 px shrink) before native `WindowInsets` arrive.
// These pure helpers keep safe-area padding constant from Frame 0 and gate the
// UI-thread slide-up reveal until the Android modal root reaches full height
// (or a bounded 85 ms fallback for split-screen / 3-button nav).
// =============================================================================

export const CHOICE_SHEET_OPEN_BACKDROP_MS = 180;
export const CHOICE_SHEET_OPEN_SLIDE_MS = 220;
export const CHOICE_SHEET_CLOSE_BACKDROP_MS = 140;
export const CHOICE_SHEET_CLOSE_SLIDE_MS = 155;
export const CHOICE_SHEET_ANDROID_MODAL_SETTLE_MAX_MS = 85;
export const CHOICE_SHEET_FALLBACK_OPEN_MS = 24;

export type EdgeInsetsLike = Readonly<{
  top: number;
  right: number;
  bottom: number;
  left: number;
}>;

/**
 * Resolves stable safe-area insets for a freshly mounted Modal so a transient
 * all-zero inset emission on Frame 0–2 never shrinks the bottom sheet padding.
 * Only falls back to `initial` when every edge of `current` is 0 so portrait
 * boot metrics (e.g. 59pt top Dynamic Island) never leak into landscape.
 */
export const resolveStableChoiceSheetInsets = (
  current: EdgeInsetsLike,
  initial: EdgeInsetsLike | null | undefined,
): EdgeInsetsLike => {
  if (
    current.top === 0 &&
    current.right === 0 &&
    current.bottom === 0 &&
    current.left === 0 &&
    initial
  ) {
    return {
      top: initial.top,
      right: initial.right,
      bottom: initial.bottom,
      left: initial.left,
    };
  }

  return {
    top: current.top,
    right: current.right,
    bottom: current.bottom,
    left: current.left,
  };
};

/**
 * Computes the offscreen starting `translateY` distance so the sheet emerges
 * cleanly from the bottom edge of the screen with no dead frames and no scale
 * distortion.
 */
export const resolveChoiceSheetEntryTranslateY = (
  measuredSheetHeight: number,
  windowHeight: number,
  extraOffset = 12,
): number => {
  if (Number.isFinite(measuredSheetHeight) && measuredSheetHeight > 0) {
    return Math.ceil(measuredSheetHeight) + extraOffset;
  }

  const safeWindowHeight = Number.isFinite(windowHeight) && windowHeight > 0 ? windowHeight : 800;
  return Math.min(440, Math.max(300, Math.round(safeWindowHeight * 0.42)));
};

/**
 * True when the translucent Modal root container has finished expanding to
 * full edge-to-edge height on Android (always true immediately on iOS/Web).
 */
export const isChoiceSheetModalRootSettled = (
  platformOs: string,
  layoutHeight: number,
  windowHeight: number,
  screenHeight: number,
): boolean => {
  if (platformOs !== 'android') {
    return true;
  }

  if (!Number.isFinite(layoutHeight) || layoutHeight <= 0) {
    return false;
  }

  const expectedFullHeight = Math.max(
    Number.isFinite(windowHeight) ? windowHeight : 0,
    Number.isFinite(screenHeight) ? screenHeight : 0,
  );
  if (expectedFullHeight <= 0) {
    return true;
  }

  return layoutHeight >= expectedFullHeight - 2;
};
