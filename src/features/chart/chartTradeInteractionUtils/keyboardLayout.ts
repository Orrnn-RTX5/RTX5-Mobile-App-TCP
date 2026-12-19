// =============================================================================
// FILE: keyboardLayout.ts
//
// Keyboard maths for the trade controls on the chart screen. When the user types a lot in the Sell
// / Lot / Buy row under the chart, the phone keyboard opens and may cover that row. These two
// functions turn raw keyboard numbers into what the layout needs:
// - resolveKeyboardDockOffset: how many points of the screen's bottom the keyboard covers;
// - resolveKeyboardResizesHost: whether Android has already shrunk the screen area for the
//   keyboard (then the app must not move the row up a second time).
// No React here. The chart screen calls these on every keyboard change; unit tests check them.
// =============================================================================

/**
 * Keyboard layout helpers shared across the chart trade UI. They translate raw
 * keyboard geometry (height, screen-Y, host bottom) into normalised offsets
 * and decide whether the host should resize on Android.
 */

// The screen area counts as "shrunk for the keyboard" when it got smaller by at least 64 points or
// a quarter of the keyboard height, whichever is larger (but never more than the keyboard height).
const KEYBOARD_HOST_RESIZE_MIN_DELTA = 64;
const KEYBOARD_HOST_RESIZE_RATIO = 0.25;

// Keyboard height, the keyboard's top edge on screen (when known), the bottom edge of the area
// that holds the controls (when known), the screen height and the bottom system bar height.
type KeyboardDockOffsetInput = {
  platform: string;
  keyboardHeight: number;
  keyboardScreenY?: number | null;
  containerBottom?: number | null;
  screenHeight: number;
  safeAreaBottom: number;
};

// Platform, whether the lot field has focus, whether the trade sheet is open, the keyboard height,
// the area height without the keyboard, and the area height now.
type KeyboardHostResizeInput = {
  platform: string;
  footerLotEditorFocused: boolean;
  showChartTradeSheet: boolean;
  keyboardVisibleHeight: number;
  keyboardFreeHostHeight: number;
  currentHostHeight: number;
};

/**
 * Returns how many points the keyboard covers at the bottom of the controls area. Returns 0 when
 * no keyboard is shown.
 */
export function resolveKeyboardDockOffset({
  platform,
  keyboardHeight,
  keyboardScreenY,
  containerBottom,
  screenHeight,
  safeAreaBottom,
}: KeyboardDockOffsetInput) {
  // Clean the measured numbers: anything not positive counts as 0.
  const normalizedKeyboardHeight =
    Number.isFinite(keyboardHeight) && keyboardHeight > 0
      ? keyboardHeight
      : 0;

  const normalizedScreenHeight =
    Number.isFinite(screenHeight) && screenHeight > 0
      ? screenHeight
      : 0;

  // `platform` and `safeAreaBottom` are retained in the input contract for caller compatibility.
  // React Native 0.88+ (`ReactRootView.java`) already subtracts `barInsets.bottom` from
  // Android's `keyboardDidShow` `endCoordinates.height`, so subtracting `safeAreaBottom`
  // here would double-subtract 48–56 dp on 3-button navigation devices.
  void platform;
  void safeAreaBottom;

  // No keyboard: nothing is covered.
  if (normalizedKeyboardHeight <= 0) {
    return 0;
  }

  // Best case: the keyboard's top edge is known. The covered part is from that edge down to the
  // bottom of the controls area (or of the screen, whichever is higher).
  if (Number.isFinite(keyboardScreenY)) {
    const effectiveWindowBottom = Math.min(
      Number.isFinite(containerBottom) ? (containerBottom as number) : Number.POSITIVE_INFINITY,
      normalizedScreenHeight > 0 ? normalizedScreenHeight : Number.POSITIVE_INFINITY,
    );

    if (Number.isFinite(effectiveWindowBottom)) {
      return Math.max(0, effectiveWindowBottom - (keyboardScreenY as number));
    }
  }

  // Fallback: use the keyboard height directly on both Android and iOS.
  return normalizedKeyboardHeight;
}

/**
 * True when, on Android, the screen area really got smaller because the keyboard opened while the
 * user edits the lot (with the trade sheet closed).
 */
export function resolveKeyboardResizesHost({
  platform,
  footerLotEditorFocused,
  showChartTradeSheet,
  keyboardVisibleHeight,
  keyboardFreeHostHeight,
  currentHostHeight,
}: KeyboardHostResizeInput) {
  // Clean the measured numbers: anything not positive counts as 0.
  const normalizedKeyboardHeight =
    Number.isFinite(keyboardVisibleHeight) && keyboardVisibleHeight > 0
      ? keyboardVisibleHeight
      : 0;

  const normalizedKeyboardFreeHostHeight =
    Number.isFinite(keyboardFreeHostHeight) && keyboardFreeHostHeight > 0
      ? keyboardFreeHostHeight
      : 0;

  const normalizedCurrentHostHeight =
    Number.isFinite(currentHostHeight) && currentHostHeight > 0
      ? currentHostHeight
      : 0;

  // Only Android with the lot field focused and the trade sheet closed counts, and all three
  // heights must be known. Otherwise the answer is no.
  if (
    platform !== 'android' ||
    !footerLotEditorFocused ||
    showChartTradeSheet ||
    normalizedKeyboardHeight <= 0 ||
    normalizedKeyboardFreeHostHeight <= 0 ||
    normalizedCurrentHostHeight <= 0
  ) {
    return false;
  }

  // How much smaller the area is now than without the keyboard.
  const hostShrink = normalizedKeyboardFreeHostHeight - normalizedCurrentHostHeight;

  // How much shrinking counts as "resized for the keyboard" (see the constants above).
  const resizeThreshold = Math.min(
    normalizedKeyboardHeight,
    Math.max(KEYBOARD_HOST_RESIZE_MIN_DELTA, normalizedKeyboardHeight * KEYBOARD_HOST_RESIZE_RATIO),
  );

  return hostShrink >= resizeThreshold;
}
