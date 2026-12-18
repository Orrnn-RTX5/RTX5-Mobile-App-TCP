// =============================================================================
// FILE: src/features/auth/loginKeyboardAvoidance.ts
//
// WHAT THIS FILE DOES (in simple words):
// Pure layout math for keeping the focused Login/Password input and the Login
// submit card cleanly above the on-screen keyboard on both iOS and Android
// without relying on native ScrollView inset overlap (which lets the card bleed
// behind iOS's rounded/translucent keyboard).
//
// WHY IT IS PURE (zero React Native imports):
// Keeps every iPhone/iPad/Android portrait, landscape, QuickType-resize, and
// small-screen edge case fast and deterministic to unit-test directly in Node.
// =============================================================================

export type KeyboardEndCoordinates = {
  height?: number;
  width?: number;
  screenY?: number;
};

export type LoginKeyboardScrollInput = {
  /** Y position of the focused field block inside the ScrollView content. */
  fieldTop: number;
  /** Measured height of the focused field block (label + input shell). */
  fieldHeight: number;
  /** Bottom Y of the login card / submit button inside the ScrollView content. */
  actionBottom?: number;
  /** Visible height of the ScrollView viewport above the keyboard. */
  viewportHeight: number;
  /** Total ScrollView content height (clamps scrollTo so iOS never rubber-bands). */
  contentHeight?: number;
  /** Current vertical ScrollView offset (avoids unnecessary jumps when already in view). */
  currentScrollOffset?: number;
  /** Minimum breathing gap kept between the header and the focused field top. */
  topGap?: number;
  /** Minimum breathing gap kept above the keyboard top edge. */
  bottomGap?: number;
  /** Tolerance for actionBottom when already scrolled so QuickType toggles don't micro-jump. */
  actionTolerance?: number;
};

export const LOGIN_KEYBOARD_TOP_GAP_PX = 12;
export const LOGIN_KEYBOARD_BOTTOM_GAP_PX = 16;
export const LOGIN_KEYBOARD_ACTION_TOLERANCE_PX = 12;
export const LOGIN_KEYBOARD_SCROLL_EPSILON_PX = 3;

/**
 * Computes the visible bottom-docked iOS keyboard height from UIKit
 * `endCoordinates`. Matches the pure geometric rules in `AndroidKeyboardInsetHost`:
 * - When UIKit reports `screenY >= windowHeight` (closing/hidden), returns 0.
 * - On any window size, floating (`width < 85%`) and undocked/split
 *   (`screenY > 0 && screenY + height < windowHeight - 32`) keyboards return 0
 *   so forms never reserve empty space at the bottom.
 */
export function resolveLoginIosVisibleKeyboardHeight(
  endCoordinates?: KeyboardEndCoordinates | null,
  windowHeight?: number,
  windowWidth?: number,
): number {
  const rawHeight =
    typeof endCoordinates?.height === 'number' && Number.isFinite(endCoordinates.height)
      ? Math.max(0, endCoordinates.height)
      : 0;
  const rawWidth =
    typeof endCoordinates?.width === 'number' && Number.isFinite(endCoordinates.width)
      ? Math.max(0, endCoordinates.width)
      : 0;
  const screenY = endCoordinates?.screenY;
  const hasWindowWidth =
    typeof windowWidth === 'number' && Number.isFinite(windowWidth) && windowWidth > 0;

  // Floating keyboards are narrower than the window width and do not dock to the bottom edge.
  if (hasWindowWidth && rawWidth > 0 && rawWidth < windowWidth * 0.85) {
    return 0;
  }

  if (
    typeof screenY === 'number' &&
    Number.isFinite(screenY) &&
    typeof windowHeight === 'number' &&
    Number.isFinite(windowHeight) &&
    windowHeight > 0
  ) {
    // Undocked / split keyboards sit detached above the bottom edge regardless of screen width.
    if (screenY > 0 && rawHeight > 0 && screenY + rawHeight < windowHeight - 32) {
      return 0;
    }

    const overlap = Math.max(0, windowHeight - screenY);
    return rawHeight > 0 ? Math.min(rawHeight, overlap) : overlap;
  }

  return rawHeight;
}

/**
 * Computes the exact `paddingBottom` to apply on the container wrapping the
 * login `ScrollView` on iOS so the scroll viewport terminates flush with the
 * top edge of the keyboard without double-counting any bottom inset already
 * applied by an ancestor `<Screen>` wrapper.
 */
export function resolveLoginIosKeyboardContainerPadding(
  keyboardHeight: number,
  existingBottomInset = 0,
): number {
  const safeKeyboardHeight =
    typeof keyboardHeight === 'number' && Number.isFinite(keyboardHeight) && keyboardHeight > 0
      ? keyboardHeight
      : 0;
  if (safeKeyboardHeight <= 0) {
    return 0;
  }

  const safeExistingInset =
    typeof existingBottomInset === 'number' &&
    Number.isFinite(existingBottomInset) &&
    existingBottomInset > 0
      ? existingBottomInset
      : 0;

  return Math.max(0, Math.round(safeKeyboardHeight - safeExistingInset));
}

/**
 * Computes the vertical `ScrollView` offset that guarantees:
 * 1. The focused input field (`LOGIN` or `PASSWORD`) is always completely
 *    visible between the top header and the keyboard top edge on every phone
 *    size (including compact screens and landscape).
 * 2. Whenever vertical space allows, the bottom of the login card / `Login`
 *    submit button is also brought cleanly above the keyboard (matching Android).
 * 3. Never exceeds the scrollable range (`contentHeight - viewportHeight`),
 *    preventing iOS rubber-band bounce.
 */
export function resolveLoginKeyboardScrollOffset(input: LoginKeyboardScrollInput): number {
  const {
    fieldTop,
    fieldHeight,
    actionBottom,
    viewportHeight,
    contentHeight,
    currentScrollOffset,
    topGap = LOGIN_KEYBOARD_TOP_GAP_PX,
    bottomGap = LOGIN_KEYBOARD_BOTTOM_GAP_PX,
    actionTolerance = LOGIN_KEYBOARD_ACTION_TOLERANCE_PX,
  } = input;

  if (!Number.isFinite(fieldTop)) {
    return 0;
  }

  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) {
    return typeof currentScrollOffset === 'number' && Number.isFinite(currentScrollOffset)
      ? Math.max(0, Math.round(currentScrollOffset))
      : Math.max(0, Math.round(fieldTop - 176));
  }

  const safeFieldHeight =
    Number.isFinite(fieldHeight) && fieldHeight > 0 ? fieldHeight : 72;
  const safeTopGap = Number.isFinite(topGap) && topGap >= 0 ? topGap : LOGIN_KEYBOARD_TOP_GAP_PX;
  const safeBottomGap =
    Number.isFinite(bottomGap) && bottomGap >= 0 ? bottomGap : LOGIN_KEYBOARD_BOTTOM_GAP_PX;
  const safeActionTolerance =
    Number.isFinite(actionTolerance) && actionTolerance >= 0
      ? actionTolerance
      : LOGIN_KEYBOARD_ACTION_TOLERANCE_PX;

  const fieldBottom = fieldTop + safeFieldHeight;
  const maxScrollForFieldTop = Math.max(0, fieldTop - safeTopGap);
  const minScrollForFieldBottom = Math.max(0, fieldBottom + safeBottomGap - viewportHeight);
  const hasActionBottom =
    typeof actionBottom === 'number' && Number.isFinite(actionBottom) && actionBottom > fieldBottom;

  // If the current scroll offset already keeps the focused input cleanly visible
  // AND either reveals the submit action above the keyboard (within tolerance)
  // or is already scrolled as far as the focused field top allows, stay put so
  // switching between Login <-> Password or toggling the eye icon never jumps.
  if (
    typeof currentScrollOffset === 'number' &&
    Number.isFinite(currentScrollOffset) &&
    currentScrollOffset >= 0 &&
    minScrollForFieldBottom <= maxScrollForFieldTop
  ) {
    const fieldTopInView = fieldTop - currentScrollOffset;
    const fieldBottomInView = fieldBottom - currentScrollOffset;
    const fieldAlreadyInSafeBand =
      fieldTopInView >= safeTopGap - LOGIN_KEYBOARD_SCROLL_EPSILON_PX &&
      fieldBottomInView <= viewportHeight - safeBottomGap + LOGIN_KEYBOARD_SCROLL_EPSILON_PX;

    if (fieldAlreadyInSafeBand) {
      const actionAlreadySatisfied = !hasActionBottom
        || (actionBottom! - currentScrollOffset <= viewportHeight - safeBottomGap + safeActionTolerance)
        || currentScrollOffset >= maxScrollForFieldTop - LOGIN_KEYBOARD_SCROLL_EPSILON_PX;

      if (actionAlreadySatisfied) {
        let stableY = currentScrollOffset;
        if (
          typeof contentHeight === 'number' &&
          Number.isFinite(contentHeight) &&
          contentHeight > 0
        ) {
          stableY = Math.min(stableY, Math.max(0, contentHeight - viewportHeight));
        }
        return Math.max(0, Math.round(stableY));
      }
    }
  }

  let targetY: number;

  if (minScrollForFieldBottom > maxScrollForFieldTop) {
    // Ultra-cramped viewport (e.g. phone landscape): keep the TextInput box
    // (at the bottom of the field block) cleanly above the keyboard edge.
    const slack = Math.max(0, viewportHeight - safeFieldHeight);
    targetY = Math.max(0, fieldBottom + Math.floor(slack / 2) - viewportHeight);
  } else if (hasActionBottom) {
    // Reveal the full login card + Login submit button above the keyboard while
    // guaranteeing the focused field never scrolls under the top header.
    const revealActionY = Math.max(0, actionBottom! + safeBottomGap - viewportHeight);
    targetY = Math.min(maxScrollForFieldTop, Math.max(minScrollForFieldBottom, revealActionY));
  } else {
    // Fallback before actionBottom is measured: place the focused field in the
    // upper quarter of the visible keyboard-safe band.
    const preferredY = Math.max(0, fieldTop - Math.round(viewportHeight * 0.25));
    targetY = Math.min(maxScrollForFieldTop, Math.max(minScrollForFieldBottom, preferredY));
  }

  if (
    typeof contentHeight === 'number' &&
    Number.isFinite(contentHeight) &&
    contentHeight > 0
  ) {
    const maxScrollableY = Math.max(0, contentHeight - viewportHeight);
    targetY = Math.min(targetY, maxScrollableY);
  }

  return Math.max(0, Math.round(targetY));
}
