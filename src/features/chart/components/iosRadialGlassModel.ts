// =============================================================================
// FILE: src/features/chart/components/iosRadialGlassModel.ts
//
// Pure, React-Native-free 360° polar geometry, continuous angular unwrapping,
// liquid jelly physics, rendering-tier selection, and exact menubar-matched
// Apple Liquid Glass tokens for the strictly iOS-only interactive radial menu.
// =============================================================================

/**
 * Total slots around the 360° radial menu (9 timeframes + 5 chart tools).
 */
export const IOS_RADIAL_SLOT_COUNT = 14;
export const IOS_RADIAL_SLOT_STEP_DEG = 360 / IOS_RADIAL_SLOT_COUNT;

/**
 * Angles (degrees clockwise from 12 o'clock) separating the Timeframes arc
 * (312°..144°) from the Chart Tool icons arc (168°..288°).
 */
export const IOS_RADIAL_ARC_DIVIDER_ANGLES = [300, 156] as const;

export const IOS_RADIAL_DIVIDER_TICK_WIDTH = 1.5;
export const IOS_RADIAL_DIVIDER_TICK_HEIGHT = 12;

/**
 * Unified watch-crystal droplet dimensions (overhangs the 36pt ring cleanly by
 * 3pt on each side when lifted, morphing down to a 42x26pt inset pill at rest).
 */
export const IOS_RADIAL_LENS_WIDTH = 52;
export const IOS_RADIAL_LENS_HEIGHT = 42;
export const IOS_RADIAL_RESTING_PILL_WIDTH = 42;
export const IOS_RADIAL_RESTING_PILL_HEIGHT = 26;

export const IOS_RADIAL_OUTER_HIT_SLOP_PX = 10;
export const IOS_RADIAL_INNER_HIT_SLOP_PX = 12;
export const IOS_RADIAL_DEFAULT_RING_WIDTH = 36;
export const IOS_RADIAL_CENTER_DEADZONE_RADIUS = 30;
export const IOS_RADIAL_SCRUB_DEADZONE_RADIUS = 20;

export const IOS_RADIAL_NATIVE_GLASS_SETTLE_MS = 175;
export const IOS_RADIAL_ENTRANCE_TRANSFORM_SETTLE_MS = 165;
export const IOS_RADIAL_DOUBLE_TAP_DISMISS_WINDOW_MS = 450;
export const IOS_RADIAL_DOUBLE_TAP_DISMISS_RADIUS_PX = 28;

/**
 * Returns true when an iOS touch on the radial dial lands back on the exact
 * chart spot that opened the menu within the double-tap window (e.g. after the
 * ring was clamped inward near a screen edge so a ring slot shifted underneath
 * the user's finger). Treating it as a dismiss prevents accidental action launches.
 */
export function isIosRadialOpeningDoubleTap(params: Readonly<{
  dx: number;
  dy: number;
  anchorOffsetX: number;
  anchorOffsetY: number;
  elapsedMs: number;
}>): boolean {
  if (
    !Number.isFinite(params.dx) ||
    !Number.isFinite(params.dy) ||
    !Number.isFinite(params.anchorOffsetX) ||
    !Number.isFinite(params.anchorOffsetY) ||
    !Number.isFinite(params.elapsedMs)
  ) {
    return false;
  }
  if (params.elapsedMs < 0 || params.elapsedMs > IOS_RADIAL_DOUBLE_TAP_DISMISS_WINDOW_MS) {
    return false;
  }
  return (
    Math.hypot(params.dx - params.anchorOffsetX, params.dy - params.anchorOffsetY)
    <= IOS_RADIAL_DOUBLE_TAP_DISMISS_RADIUS_PX
  );
}

export type IosRadialGlassBlurTint = 'systemThinMaterialDark' | 'systemThinMaterialLight';

export type IosRadialGlassPalette = Readonly<{
  blurTint: IosRadialGlassBlurTint;
  blurIntensity: number;
  bodyGradient: readonly [string, string];
  ringFallbackGradient: readonly [string, string];
  activePillBg: string;
  lensEdgeBorder: string;
  instantBackingBg: string;
  reducedTransparencyBg: string;
}>;

export type IosRadialGlassMode =
  | 'none'
  | 'instant-backing'
  | 'reduced-transparency'
  | 'masked-blur-ring'
  | 'hollow-ring-fallback';

export type IosRadialTouchZone = 'outside' | 'center' | 'ring';

/**
 * Exact crystal-clear Apple glass tokens copied 1:1 from `IosLiquidGlassTabBar.tsx`
 * (`resolveGlassPalette`) — applied strictly to a perfectly smooth, normal
 * circular hollow 36pt ring (zero middle layer, zero wavy/scalloped edges,
 * zero circumference outline lines, zero vertical divider ticks).
 */
export function buildIosRadialGlassPalette(isDark: boolean): IosRadialGlassPalette {
  if (isDark) {
    return {
      blurTint: 'systemThinMaterialDark',
      blurIntensity: 48,
      bodyGradient: ['rgba(255, 255, 255, 0.03)', 'rgba(14, 17, 23, 0.16)'],
      ringFallbackGradient: ['rgba(36, 40, 48, 0.82)', 'rgba(20, 23, 29, 0.86)'],
      activePillBg: 'rgba(255, 255, 255, 0.16)',
      lensEdgeBorder: 'rgba(255, 255, 255, 0.34)',
      instantBackingBg: 'rgba(22, 24, 29, 0.28)',
      reducedTransparencyBg: 'rgba(22, 24, 29, 0.94)',
    };
  }

  return {
    blurTint: 'systemThinMaterialLight',
    blurIntensity: 56,
    bodyGradient: ['rgba(255, 255, 255, 0.24)', 'rgba(248, 250, 252, 0.18)'],
    ringFallbackGradient: ['rgba(255, 255, 255, 0.88)', 'rgba(241, 245, 249, 0.84)'],
    activePillBg: 'rgba(15, 23, 42, 0.065)',
    lensEdgeBorder: 'rgba(15, 23, 42, 0.14)',
    instantBackingBg: 'rgba(248, 250, 252, 0.34)',
    reducedTransparencyBg: 'rgba(248, 250, 252, 0.96)',
  };
}

/**
 * Resolves which iOS rendering tier to display for the smooth circular hollow radial ring:
 * - Non-iOS (Android, Web): strictly `'none'`.
 * - Reduce Transparency: `'reduced-transparency'` (solid smooth hollow ring).
 * - Hidden (`!visible`): `'instant-backing'` (unmounts live blur for zero idle GPU cost).
 * - Standard iOS (16–26) when `RNCMaskedView` is available: `'masked-blur-ring'`
 *   using the exact menubar `<BlurView>` + `<LinearGradient>` clipped to a smooth circular 36pt ring.
 * - Safe fallback if `RNCMaskedView` is unavailable: `'hollow-ring-fallback'`.
 */
export function resolveIosRadialGlassMode(params: Readonly<{
  platform: string;
  visible: boolean;
  hasMaskedView: boolean;
  reduceTransparency: boolean;
}>): IosRadialGlassMode {
  if (params.platform !== 'ios') {
    return 'none';
  }
  if (params.reduceTransparency) {
    return 'reduced-transparency';
  }
  if (!params.visible) {
    return 'instant-backing';
  }
  if (params.hasMaskedView) {
    return 'masked-blur-ring';
  }
  return 'hollow-ring-fallback';
}

/**
 * Normalizes any degree value into the half-open interval `[0, 360)`.
 */
export function normalizeAngle360(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/**
 * Returns the signed shortest angular delta from `fromDeg` to `toDeg` in `[-180, 180]`.
 */
export function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  if (!Number.isFinite(fromDeg) || !Number.isFinite(toDeg)) return 0;
  let delta = normalizeAngle360(toDeg) - normalizeAngle360(fromDeg);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

/**
 * Continuously unwraps `nextRawDeg` relative to `currentUnwrappedDeg` so
 * gliding across 12 o'clock (`359° <-> 1°`) never spins backwards.
 */
export function unwrapRadialAngle(currentUnwrappedDeg: number, nextRawDeg: number): number {
  if (!Number.isFinite(currentUnwrappedDeg)) return normalizeAngle360(nextRawDeg);
  if (!Number.isFinite(nextRawDeg)) return currentUnwrappedDeg;
  return currentUnwrappedDeg + shortestAngleDelta(currentUnwrappedDeg, nextRawDeg);
}

/**
 * Converts a vector `(dx, dy)` relative to the dial center into polar radius (pt)
 * and clockwise degrees from 12 o'clock in `[0, 360)`.
 */
export function computePolarFromCenter(dx: number, dy: number): { radius: number; angleDeg: number } {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return { radius: 0, angleDeg: 0 };
  }
  const radius = Math.hypot(dx, dy);
  const angleDeg = normalizeAngle360((Math.atan2(dy, dx) * 180) / Math.PI + 90);
  return { radius, angleDeg };
}

/**
 * Resolves the nearest evenly spaced radial slot index `0..slotCount-1` for a
 * clockwise degree angle (slot 0 sits at 0° / 12 o'clock).
 */
export function resolveRadialSlotIndex(
  angleDeg: number,
  slotCount: number = IOS_RADIAL_SLOT_COUNT,
): number {
  if (slotCount <= 1 || !Number.isFinite(angleDeg)) {
    return 0;
  }
  const step = 360 / slotCount;
  const normalized = normalizeAngle360(angleDeg);
  return Math.round(normalized / step) % slotCount;
}

/**
 * Resolves the nearest radial slot's `slotIndex` by shortest angular distance to each
 * slot's actual `angle`, supporting both uniform and mixed-spacing arcs (e.g. 24°
 * timeframe slots on the right + 28° tool slots on the left).
 */
export function resolveNearestRadialSlotIndex(
  angleDeg: number,
  slots: ReadonlyArray<{ slotIndex: number; angle: number }>,
): number {
  if (slots.length === 0 || !Number.isFinite(angleDeg)) {
    return 0;
  }
  let bestSlotIndex = slots[0].slotIndex;
  let bestAbsDelta = Math.abs(shortestAngleDelta(angleDeg, slots[0].angle));
  for (let i = 1; i < slots.length; i += 1) {
    const absDelta = Math.abs(shortestAngleDelta(angleDeg, slots[i].angle));
    if (absDelta < bestAbsDelta) {
      bestAbsDelta = absDelta;
      bestSlotIndex = slots[i].slotIndex;
    }
  }
  return bestSlotIndex;
}

/**
 * Classifies a touch point distance `radius` from the radial menu center.
 * - `'outside'`: outside the circular ring -> dismisses the radial menu.
 * - `'center'`: inside the hollow center aperture -> dismisses on tap, or pauses angle jitter during active scrubs.
 * - `'ring'`: on the interactive 36pt radial track -> engages/glides the Liquid Glass droplet.
 */
export function resolveRadialTouchZone(
  radius: number,
  menuSize: number,
  isScrubbing: boolean = false,
  ringWidth: number = IOS_RADIAL_DEFAULT_RING_WIDTH,
): IosRadialTouchZone {
  if (!Number.isFinite(radius)) return 'center';
  const outerHitRadius = menuSize / 2 + IOS_RADIAL_OUTER_HIT_SLOP_PX;
  const hollowInnerRadius = Math.max(
    IOS_RADIAL_CENTER_DEADZONE_RADIUS,
    menuSize / 2 - ringWidth - IOS_RADIAL_INNER_HIT_SLOP_PX,
  );
  const innerDeadzone = isScrubbing
    ? IOS_RADIAL_SCRUB_DEADZONE_RADIUS
    : hollowInnerRadius;

  if (!isScrubbing && radius > outerHitRadius) {
    return 'outside';
  }
  if (radius < innerDeadzone) {
    return 'center';
  }
  return 'ring';
}

/**
 * Computes tangential stretch and radial squish from angular velocity (deg/s)
 * along the radial ring orbit, mirroring `computeLiquidJellyScale` in the menubar.
 */
export function computeRadialLiquidJellyScale(
  angularVelocityDegPerSec: number,
  trackRadius: number,
): { stretchTangent: number; squishRadial: number } {
  const safeVel = Number.isFinite(angularVelocityDegPerSec) ? Math.abs(angularVelocityDegPerSec) : 0;
  const safeRadius = Number.isFinite(trackRadius) && trackRadius > 0 ? trackRadius : 94;
  const tangentialSpeedPxPerSec = safeVel * (Math.PI / 180) * safeRadius;
  const normalized = Math.min(1, tangentialSpeedPxPerSec / 1800);
  return {
    stretchTangent: 1 + normalized * 0.10,
    squishRadial: 1 - normalized * 0.05,
  };
}

/**
 * Computes position & radial rotation for each arc divider tick along the ring.
 */
export function computeRadialDividerTickLayout(
  angleFromTop: number,
  menuSize: number,
  ringWidth: number,
) {
  const radius = menuSize / 2 - ringWidth / 2;
  const center = menuSize / 2;
  const radians = ((angleFromTop - 90) * Math.PI) / 180;
  return {
    left: center + Math.cos(radians) * radius - IOS_RADIAL_DIVIDER_TICK_WIDTH / 2,
    top: center + Math.sin(radians) * radius - IOS_RADIAL_DIVIDER_TICK_HEIGHT / 2,
    rotate: `${angleFromTop}deg`,
  };
}
