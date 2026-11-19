// =============================================================================
// FILE: src/features/settings/loginKeyboardLayout.ts
//
// WHAT THIS FILE DOES (in simple words):
// Computes the exact vertical scroll offset needed to keep a focused input
// field comfortably visible above the on-screen keyboard on the Login screen.
// =============================================================================

/** Scroll just enough to keep the complete focused field above the keyboard. */
export function resolveLoginFieldScrollOffset(input: {
  fieldTop: number;
  fieldHeight: number;
  viewportTop: number;
  viewportHeight: number;
  keyboardTop: number;
  scrollOffset: number;
}): number {
  const { fieldTop, fieldHeight, viewportTop, viewportHeight, keyboardTop, scrollOffset } = input;

  // Bail out safely if any layout measurement is missing or non-positive.
  if (!Object.values(input).every(Number.isFinite) || viewportHeight <= 0 || fieldHeight <= 0) {
    return scrollOffset;
  }

  // Reserve a 16px breathing gap above the keyboard and below the top edge of the scroll viewport.
  const gap = 16;
  const visibleTop = viewportTop + gap;
  const visibleBottom = Math.min(viewportTop + viewportHeight, keyboardTop) - gap;
  if (visibleBottom <= visibleTop) return scrollOffset;

  // Scroll down when the bottom of the field is covered by the keyboard.
  const fieldBottom = fieldTop + fieldHeight;
  if (fieldBottom > visibleBottom) {
    return Math.max(0, scrollOffset + fieldBottom - visibleBottom);
  }

  // Scroll up when the top of the field has drifted above the visible viewport.
  if (fieldTop < visibleTop) {
    return Math.max(0, scrollOffset + fieldTop - visibleTop);
  }

  // Field is already fully visible inside the safe band — leave scroll unchanged.
  return scrollOffset;
}
