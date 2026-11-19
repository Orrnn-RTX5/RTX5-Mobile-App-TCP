// =============================================================================
// FILE: src/features/settings/SettingsScreen/logoutDialogLayout.ts
//
// WHAT THIS FILE DOES (in simple words):
// Calculates the width, maximum height, safe-area padding, and button stacking
// rule (`stackActions`) for LogoutConfirmation so the modal fits cleanly on
// small phones, tablets, landscape mode, and large accessibility font sizes.
// =============================================================================

// Safe-area inset measurements from the current device window.
type Insets = Readonly<{ top: number; bottom: number; left: number; right: number }>;

/** Stable viewport bounds let the card fit its content within the safe area. */
export function getLogoutDialogLayout(width: number, height: number, fontScale: number, insets: Insets) {
  // Reserve a 20px outer margin beyond every safe-area edge (notch, home bar, curved corners).
  const paddingTop = insets.top + 20;
  const paddingBottom = insets.bottom + 20;
  const paddingLeft = insets.left + 20;
  const paddingRight = insets.right + 20;

  // Cap dialog width at 380px on wide tablets and switch buttons to vertical stacking on tight layouts or large fonts.
  const dialogWidth = Math.max(0, Math.min(380, width - paddingLeft - paddingRight));
  const stackActions = dialogWidth < 300 || fontScale >= 1.4;

  return Object.freeze({
    viewportWidth: width,
    viewportHeight: height,
    paddingTop,
    paddingBottom,
    paddingLeft,
    paddingRight,
    contentPaddingHorizontal: dialogWidth < 320 ? 20 : 24,
    contentPaddingVertical: 20,
    stackActions,
    width: dialogWidth,
    maxHeight: Math.max(0, height - paddingTop - paddingBottom),
  });
}
