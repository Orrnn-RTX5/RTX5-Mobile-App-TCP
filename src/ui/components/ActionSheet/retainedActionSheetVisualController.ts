// =============================================================================
// FILE: src/ui/components/ActionSheet/retainedActionSheetVisualController.ts
//
// What this file does in the UI (in simple words):
// Controls the instant native visual state of pre-mounted ("retained")
// ActionSheets so they can prepare on finger touch-down and appear on the very
// first frame of finger release — before a full React state render finishes:
//
// 1. `requestRetainedActionSheetPreview(visualKey)` -> `mode: 'preview'`:
//    Called on touch-down (`onPressIn`). Pre-positions the matching hidden
//    ActionSheet at its starting animation pose while keeping `opacity: 0` and
//    `pointerEvents: 'none'` so a scroll or long-press never flashes the sheet.
// 2. `commitRetainedActionSheetPreview(revision, visualKey)` -> `mode: 'committed'`:
//    Called when the tap is confirmed on finger release. Immediately reveals
//    the native ActionSheet (`opacity: 1`, `pointerEvents: 'auto'`) and starts
//    its UI-thread slide/fade animation in the same touch turn.
// 3. `cancelRetainedActionSheetPreview(revision)` -> `mode: 'hidden'`:
//    Called if the user drags/scrolls instead of tapping, keeping the sheet hidden.
// 4. `acknowledgeRetainedActionSheetVisible(visualKey)`:
//    Called by `ActionSheet.tsx` in `useLayoutEffect` once React's `visible=true`
//    prop has caught up, handing ownership back to React without hiding the UI.
// 5. `parkRetainedActionSheetHostForConfigSwap(activeVisualKey)`:
//    Synchronously hides (`opacity: 0`) a mounted ActionSheet host right before
//    Zustand swaps its rows to a different menu so the new menu's rows never
//    flash at the old menu's open position on Android.
// =============================================================================

// The three visual states a retained ActionSheet can be in before React takes over.
export type RetainedActionSheetVisualMode = 'hidden' | 'preview' | 'committed';

// Immutable snapshot describing which retained sheet (`visualKey`) is currently armed or revealed and at which gesture `revision`.
export type RetainedActionSheetVisualSnapshot = Readonly<{
  mode: RetainedActionSheetVisualMode;
  visualKey: string | null;
  revision: number;
}>;

// Callback registered by each mounted `ActionSheet` instance to apply native `setNativeProps` / Reanimated updates for a snapshot.
type RetainedActionSheetVisualApplier = (
  snapshot: RetainedActionSheetVisualSnapshot,
) => boolean;

// Callback registered by each mounted `ActionSheet` instance to park (`opacity: 0`) its native host before a config swap.
type RetainedActionSheetHostParker = (activeVisualKey: string) => boolean;

// Helper that constructs a clean `'hidden'` snapshot for a given revision number.
const hiddenSnapshot = (revision: number): RetainedActionSheetVisualSnapshot => ({
  mode: 'hidden',
  visualKey: null,
  revision,
});

// Monotonically increasing counter so stale gestures can never commit or cancel a newer tap.
let nextRevision = 0;

// Current active visual snapshot across the app (starts hidden at revision 0).
let snapshot = hiddenSnapshot(nextRevision);

// Set of native visual applier callbacks registered by currently mounted `ActionSheet` hosts.
const visualAppliers = new Set<RetainedActionSheetVisualApplier>();

// Set of host parker callbacks registered by currently mounted `ActionSheet` hosts.
const hostParkers = new Set<RetainedActionSheetHostParker>();

// Broadcasts `nextSnapshot` to all mounted `ActionSheet` visual appliers and returns `true` if any host matched and applied it.
const applySnapshot = (nextSnapshot: RetainedActionSheetVisualSnapshot) => {
  let applied = false;
  visualAppliers.forEach((applier) => {
    applied = applier(nextSnapshot) || applied;
  });

  return applied;
};

// Stores `nextSnapshot` as the current state and optionally applies it to mounted native hosts immediately.
const publishVisualSnapshot = (
  nextSnapshot: RetainedActionSheetVisualSnapshot,
  apply = true,
) => {
  snapshot = nextSnapshot;
  if (apply) {
    return applySnapshot(snapshot);
  }

  return false;
};

/**
 * Arms an exact already-mounted sheet without revealing it. The caller must
 * still confirm the press or cancel it when a scroll/long-press wins.
 */
export function requestRetainedActionSheetPreview(visualKey: string) {
  // Increment revision so any earlier unfinished gesture is invalidated.
  const revision = ++nextRevision;

  // If a previous preview or commit was still active, reset native hosts to hidden first.
  if (snapshot.mode !== 'hidden') {
    publishVisualSnapshot(hiddenSnapshot(revision));
  }

  // Publish the invisible `'preview'` state so the matching mounted sheet parks its starting pose.
  publishVisualSnapshot({
    mode: 'preview',
    visualKey,
    revision,
  });

  return revision;
}

/** Promotes a matching prepared sheet to visible pixels in the release turn. */
export function commitRetainedActionSheetPreview(
  revision: number,
  visualKey: string,
) {
  // Reject the commit if a newer gesture started, the visualKey doesn't match, or the preview was already cancelled.
  if (
    snapshot.revision !== revision ||
    snapshot.visualKey !== visualKey ||
    snapshot.mode === 'hidden'
  ) {
    return false;
  }

  // Promote to `'committed'` — the matching `ActionSheet` immediately reveals its native host and starts its entry animation.
  return publishVisualSnapshot({
    mode: 'committed',
    visualKey,
    revision,
  });
}

/** Hides a preview immediately; stale gestures cannot hide a newer request. */
export function cancelRetainedActionSheetPreview(revision?: number) {
  // Ignore if already hidden or if the caller is trying to cancel an older superseded gesture revision.
  if (
    snapshot.mode === 'hidden' ||
    (revision !== undefined && snapshot.revision !== revision)
  ) {
    return false;
  }

  // Reset the snapshot to `'hidden'` and ensure any armed host remains invisible.
  publishVisualSnapshot(hiddenSnapshot(++nextRevision));
  return true;
}

/**
 * React has adopted the committed visibility. Release controller ownership
 * without writing a hidden native state over the now-visible sheet.
 */
export function acknowledgeRetainedActionSheetVisible(visualKey: string) {
  // Only acknowledge if the controller is currently holding a `'committed'` state for this exact `visualKey`.
  if (snapshot.mode !== 'committed' || snapshot.visualKey !== visualKey) {
    return false;
  }

  // Pass `apply = false` so we clear controller state to `'hidden'` WITHOUT calling `setNativeProps` to hide the open sheet.
  publishVisualSnapshot(hiddenSnapshot(++nextRevision), false);
  return true;
}

// Returns the current retained visual snapshot (read during render and effects in `ActionSheet.tsx`).
export function getRetainedActionSheetVisualSnapshot() {
  return snapshot;
}

/** Re-checks a pending preparation after its exact hidden content has committed. */
export function syncRetainedActionSheetVisual() {
  return applySnapshot(snapshot);
}

// Registers a mounted `ActionSheet`'s visual applier callback and immediately syncs it with the current snapshot.
export function registerRetainedActionSheetVisualApplier(
  applier: RetainedActionSheetVisualApplier,
) {
  visualAppliers.add(applier);
  applier(snapshot);

  return () => {
    visualAppliers.delete(applier);
  };
}

/**
 * Hides the exact currently mounted host before React replaces its rows with a
 * different sheet configuration. This one-off preparation deliberately does
 * not change the retained preview snapshot.
 */
export function parkRetainedActionSheetHostForConfigSwap(activeVisualKey: string) {
  let parked = false;
  hostParkers.forEach((parker) => {
    parked = parker(activeVisualKey) || parked;
  });

  return parked;
}

// Registers a mounted `ActionSheet`'s host-parker callback so config swaps can hide it synchronously before new props arrive.
export function registerRetainedActionSheetHostParker(
  parker: RetainedActionSheetHostParker,
) {
  hostParkers.add(parker);

  return () => {
    hostParkers.delete(parker);
  };
}

// Resets module state between unit tests.
export function resetRetainedActionSheetVisualControllerForTests() {
  nextRevision = 0;
  snapshot = hiddenSnapshot(nextRevision);
  visualAppliers.clear();
  hostParkers.clear();
}
