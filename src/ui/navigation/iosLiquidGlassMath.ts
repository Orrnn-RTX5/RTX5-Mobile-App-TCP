// ============================================================================
// FILE: src/ui/navigation/iosLiquidGlassMath.ts
// ============================================================================
//
// Pure, zero-dependency worklet-compatible physics & geometry helpers for the
// iOS-only Floating Centered Liquid Glass tab bar (`IosLiquidGlassTabBar.tsx`).
// ============================================================================

// Maximum horizontal rubber-band overshoot (pt) when dragging past the first or last tab.
export const LENS_MAX_OVERSHOOT_PX = 18;

/**
 * Maps a raw horizontal touch `x` inside the floating pill track to a smooth
 * center-X coordinate with rubber-band resistance past the first/last tab centers.
 */
export function computeRubberBandCenterX(
  rawX: number,
  minCenterX: number,
  maxCenterX: number,
  maxOvershoot: number = LENS_MAX_OVERSHOOT_PX,
): number {
  'worklet';
  if (!Number.isFinite(rawX)) return minCenterX;
  if (maxCenterX <= minCenterX) return minCenterX;
  if (rawX < minCenterX) {
    const delta = minCenterX - rawX;
    return minCenterX - (delta * maxOvershoot) / (delta + maxOvershoot * 1.8);
  }
  if (rawX > maxCenterX) {
    const delta = rawX - maxCenterX;
    return maxCenterX + (delta * maxOvershoot) / (delta + maxOvershoot * 1.8);
  }
  return rawX;
}

/**
 * Resolves which tab slot `[0, tabCount - 1]` corresponds to an `x` coordinate
 * inside the floating pill's inner track width.
 */
export function resolveTabIndexForTrackX(
  x: number,
  trackWidth: number,
  tabCount: number,
): number {
  'worklet';
  if (tabCount <= 1 || trackWidth <= 0 || !Number.isFinite(x)) {
    return 0;
  }
  const slotWidth = trackWidth / tabCount;
  const rawIndex = Math.floor(x / slotWidth);
  if (rawIndex < 0) return 0;
  if (rawIndex >= tabCount) return tabCount - 1;
  return rawIndex;
}

/**
 * Computes fluid horizontal stretch and subtle vertical compression from pan
 * velocity for authentic iOS 26 Liquid Glass droplet inertia.
 */
export function computeLiquidJellyScale(velocityX: number): { scaleX: number; scaleY: number } {
  'worklet';
  const speed = Math.abs(Number.isFinite(velocityX) ? velocityX : 0);
  const normalized = Math.min(1, speed / 2200);
  return {
    scaleX: 1 + normalized * 0.2,
    scaleY: 1 - normalized * 0.08,
  };
}
