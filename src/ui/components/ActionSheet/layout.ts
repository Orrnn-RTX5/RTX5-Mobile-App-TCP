// =============================================================================
// FILE: src/ui/components/ActionSheet/layout.ts
//
// What this file does in the UI (in simple words):
// Pure UI geometry and visibility helpers used by `ActionSheet.tsx` to size,
// position, and reveal the bottom sheet without visual jumps or flashes:
//
// 1. `resolveActionSheetVisibilityBarrierOpen`:
//    Decides whether the outermost full-screen wrapper View (`opacity: 1` vs `0`)
//    should let the sheet be seen on screen, ensuring an imperatively hidden or
//    parked sheet never flashes stale pixels.
// 2. `resolveActionSheetMt5EntryTranslateY`:
//    Calculates the starting vertical pixel offset (`translateY`) for MT5 slide
//    animations so the sheet starts just below the bottom edge of the screen and
//    slides up smoothly on the very first frame.
// 3. `resolveActionSheetBottomInset`:
//    Computes safe bottom padding above the iOS Home Indicator or Android
//    navigation bar while clamping oversized transient Android inset spikes.
// 4. `resolveActionSheetFloor`:
//    Computes the minimum sheet height (`minHeight`) for `large` (~88% window),
//    `adaptive` (~54% searchable / ~46% standard), and `auto` (content-sized)
//    detents so sheets stay visually stable when filtering or switching content.
// 5. `resolveActionSheetInitialMeasuredHeight`, `resolveActionSheetOpenMeasuredHeight`,
//    and `resolveActionSheetMeasuredHeight`:
//    Seed the sheet host from the visible window height on frame 1 and only
//    ratchet upward on subsequent layout passes so the sheet never visibly drops
//    lower after opening on Android.
// =============================================================================

type InitialHeightInput = {
  instantOpen: boolean;
  screenHeight: number;
  windowHeight: number;
};

type LayoutHeightInput = {
  previousHeight: number;
  layoutHeight: number;
  instantOpen: boolean;
  hasMeasuredLayout: boolean;
  platform?: 'android' | 'ios' | string;
  allowShrink?: boolean;
};

type OpenHeightInput = InitialHeightInput & {
  previousHeight: number;
  platform?: 'android' | 'ios' | string;
};

type FloorInput = {
  detent: 'auto' | 'adaptive' | 'large';
  searchable?: boolean;
  availableWindowHeight: number;
};

type Mt5EntryTranslateInput = {
  estimatedTranslateY: number;
  measuredSheetBodyHeight: number;
};

type VisibilityBarrierInput = {
  visible: boolean;
  hiddenImperatively: boolean;
  configSwapParked: boolean;
  startingClose: boolean;
  retainedCommitOwnsHost: boolean;
};

// Safe minimum fallback window height (260px) if both window and screen dimensions report 0 during early boot.
const MIN_FALLBACK_HEIGHT = 260;

// Minimum 12px bottom breathing room below the last action row even on devices without a gesture bar.
const MIN_BOTTOM_INSET = 12;

// Fallback maximum bottom inset (80dp) preserved on Android when `windowHeight` is omitted.
const ANDROID_MAX_BOTTOM_INSET = 80;

// Maximum fraction of visible window height (20%) an Android bottom safe-area inset may occupy
// before it is treated as a transient IME-leaked inset and rejected proportionally.
const ANDROID_MAX_BOTTOM_INSET_VIEWPORT_RATIO = 0.2;

// Maximum fraction of available window height any detent minimum floor may consume so landscape and split-screen sheets are never forced to full height.
const DETENT_FLOOR_MAX_VIEWPORT_RATIO = 0.72;

// Minimum pixel height (360px) for a `detent="large"` sheet on very short screens.
const LARGE_DETENT_MIN_HEIGHT = 360;

// Target window height ratio (88% of available height) for `detent="large"` sheets (e.g., Drawing Tools, Symbol Picker).
const LARGE_DETENT_HEIGHT_RATIO = 0.88;

// Minimum pixel height (320px) for a searchable `detent="adaptive"` sheet.
const SEARCHABLE_ADAPTIVE_MIN_HEIGHT = 320;

// Target window height ratio (54% of available height) for searchable `detent="adaptive"` sheets so the list doesn't collapse when filtering.
const SEARCHABLE_ADAPTIVE_HEIGHT_RATIO = 0.54;

// Minimum pixel height (420px) for a non-searchable `detent="adaptive"` sheet.
const ADAPTIVE_MIN_HEIGHT = 420;

// Target window height ratio (46% of available height) for non-searchable `detent="adaptive"` sheets.
const ADAPTIVE_HEIGHT_RATIO = 0.46;

// Clamps invalid, NaN, infinite, or negative height numbers to 0.
const normalizeHeight = (height: number) =>
  Number.isFinite(height) && height > 0 ? height : 0;

// Determines whether the outermost native visibility barrier View should be visible (`true` -> opacity 1) or hidden (`false` -> opacity 0).
export function resolveActionSheetVisibilityBarrierOpen({
  visible,
  hiddenImperatively,
  configSwapParked,
  startingClose,
  retainedCommitOwnsHost,
}: VisibilityBarrierInput): boolean {
  // An imperative hide/config park is the last native-pixel authority. React
  // must never reopen that barrier from a stale close or retained snapshot on
  // the following render; valid retained adoption clears these refs first.
  if (hiddenImperatively || configSwapParked) {
    return false;
  }

  // Keep the barrier open when React says `visible`, while a standard close animation is starting, or when a retained press commit owns the host.
  return visible || startingClose || retainedCommitOwnsHost;
}

// Computes the starting vertical offscreen offset (`translateY` in px) from which an MT5 sheet slides up to `0`.
export function resolveActionSheetMt5EntryTranslateY({
  estimatedTranslateY,
  measuredSheetBodyHeight,
}: Mt5EntryTranslateInput): number {
  // Prefer the capped sheet geometry estimate (`sheetMaxHeight + 1`) so virtualized lists don't start thousands of pixels offscreen.
  const resolvedTranslateY = normalizeHeight(estimatedTranslateY);
  if (resolvedTranslateY > 0) {
    return resolvedTranslateY;
  }

  // Fallback to the measured sheet body height + 1px (or at least 1px) if the estimate is 0.
  return Math.max(1, normalizeHeight(measuredSheetBodyHeight) + 1);
}

// Computes the bottom safe-area padding (in px) below the sheet's action rows for Android vs. iOS.
export function resolveActionSheetBottomInset(
  safeAreaBottom: number,
  platform: 'android' | 'ios' | string,
  windowHeight?: number,
): number {
  // Sanitize the raw bottom inset reported by `useSafeAreaInsets()`.
  const normalizedSafeAreaBottom = normalizeHeight(safeAreaBottom);

  // On Android, preserve real gesture / 3-button nav bar insets while rejecting transient
  // oversized IME-leaked inset spikes proportionally to viewport height when `windowHeight`
  // is provided (keeping the legacy 80dp clamp only when `windowHeight` is omitted).
  if (platform === 'android') {
    if (normalizedSafeAreaBottom <= 0) {
      return MIN_BOTTOM_INSET;
    }

    const normalizedWindowHeight = windowHeight !== undefined ? normalizeHeight(windowHeight) : 0;
    if (normalizedWindowHeight > 0) {
      const maxProportionalInset = Math.round(
        normalizedWindowHeight * ANDROID_MAX_BOTTOM_INSET_VIEWPORT_RATIO,
      );
      if (normalizedSafeAreaBottom > maxProportionalInset) {
        return MIN_BOTTOM_INSET;
      }

      return Math.max(normalizedSafeAreaBottom, MIN_BOTTOM_INSET);
    }

    return Math.max(Math.min(normalizedSafeAreaBottom, ANDROID_MAX_BOTTOM_INSET), MIN_BOTTOM_INSET);
  }

  // On iOS, preserve the true Home Indicator inset with a 12px minimum on devices without a gesture bar.
  return Math.max(normalizedSafeAreaBottom, MIN_BOTTOM_INSET);
}

// Computes the minimum height floor (in px) for the sheet card based on its `detent` ('large', 'adaptive', or 'auto') and `searchable` state.
export function resolveActionSheetFloor({
  detent,
  searchable,
  availableWindowHeight,
}: FloorInput): number {
  // Ensure available window height is at least `MIN_FALLBACK_HEIGHT` (260px).
  const normalizedAvailableWindowHeight = Math.max(
    MIN_FALLBACK_HEIGHT,
    normalizeHeight(availableWindowHeight),
  );

  const maxScaledFloor = Math.round(normalizedAvailableWindowHeight * DETENT_FLOOR_MAX_VIEWPORT_RATIO);

  // `large` detent sheets occupy at least 88% of the available window height (with a scaled floor on short landscape/split-screen windows).
  if (detent === 'large') {
    const scaledLargeMin = Math.min(LARGE_DETENT_MIN_HEIGHT, maxScaledFloor);
    return Math.round(Math.max(
      scaledLargeMin,
      normalizedAvailableWindowHeight * LARGE_DETENT_HEIGHT_RATIO,
    ));
  }

  // `adaptive` detent sheets maintain a comfortable mid-screen height floor so short lists don't look tiny.
  if (detent === 'adaptive') {
    // Searchable adaptive sheets use 54% of window height (scaled min up to 320px) so typing a filter doesn't collapse the sheet height.
    if (searchable) {
      const scaledSearchableMin = Math.min(SEARCHABLE_ADAPTIVE_MIN_HEIGHT, maxScaledFloor);
      return Math.round(Math.max(
        scaledSearchableMin,
        normalizedAvailableWindowHeight * SEARCHABLE_ADAPTIVE_HEIGHT_RATIO,
      ));
    }

    // Non-searchable adaptive sheets use 46% of window height (scaled min up to 420px).
    const scaledAdaptiveMin = Math.min(ADAPTIVE_MIN_HEIGHT, maxScaledFloor);
    return Math.round(Math.max(
      scaledAdaptiveMin,
      normalizedAvailableWindowHeight * ADAPTIVE_HEIGHT_RATIO,
    ));
  }

  // `auto` detent sheets have no artificial minimum floor (0px) and size tightly to their action rows.
  return 0;
}

// Resolves the initial host height before `onLayout` fires, preferring `windowHeight` so frame 1 matches the visible viewport.
export function resolveActionSheetInitialMeasuredHeight({
  screenHeight,
  windowHeight,
}: InitialHeightInput): number {
  const normalizedScreenHeight = normalizeHeight(screenHeight);
  const normalizedWindowHeight = normalizeHeight(windowHeight);

  // Use visible windowHeight first, falling back to physical screenHeight or 260px.
  return normalizedWindowHeight || normalizedScreenHeight || MIN_FALLBACK_HEIGHT;
}

// Resolves the measured host height when a sheet opens or reopens.
export function resolveActionSheetOpenMeasuredHeight({
  previousHeight,
  instantOpen,
  screenHeight,
  windowHeight,
  platform,
}: OpenHeightInput): number {
  // Compute the baseline height for the current window/screen dimensions.
  const initialHeight = resolveActionSheetInitialMeasuredHeight({
    instantOpen,
    screenHeight,
    windowHeight,
  });

  // On iOS, always adopt the live visible window height (supports portrait <->
  // landscape rotation and iPad Split View / Slide Over / Stage Manager resizes).
  if (platform === 'ios') {
    return initialHeight;
  }

  // Animated (non-instant) sheets reset cleanly to the current visible window height on every open.
  if (!instantOpen) {
    return initialHeight;
  }

  // Instant sheets preserve their previous settled height (capped to current device height) so reopening never shifts downward.
  const normalizedPreviousHeight = normalizeHeight(previousHeight);
  const normalizedScreenHeight = normalizeHeight(screenHeight);
  const normalizedWindowHeight = normalizeHeight(windowHeight);
  const deviceHeightCap = Math.max(
    normalizedScreenHeight,
    normalizedWindowHeight,
    MIN_FALLBACK_HEIGHT,
  );

  return Math.min(
    Math.max(normalizedPreviousHeight, initialHeight),
    deviceHeightCap,
  );
}

// Updates the measured host height when the overlay View fires `onLayout`.
export function resolveActionSheetMeasuredHeight({
  previousHeight,
  layoutHeight,
  instantOpen,
  hasMeasuredLayout,
  platform,
  allowShrink = false,
}: LayoutHeightInput): number {
  const normalizedLayoutHeight = normalizeHeight(layoutHeight);

  // Ignore zero/invalid layout measurements.
  if (normalizedLayoutHeight === 0) {
    return previousHeight;
  }

  // On iOS, or when an explicit viewport/orientation/split-screen resize allows
  // shrinking on Android, follow the live layout height so rotation or foldable
  // transitions never stay ratcheted at the taller previous dimension.
  if (platform === 'ios' || allowShrink) {
    return normalizedLayoutHeight;
  }

  // Android reports a physical screen height before the transparent Modal's
  // real layout height is available. Replacing that first value with the
  // shorter Modal height makes sheets visibly drop after they appear, so every
  // layout pass only ratchets upward unless `allowShrink` is set.
  return Math.max(previousHeight, normalizedLayoutHeight);
}
