// =============================================================================
// FILE: src/features/chart/components/iosRadialGlassModel.ts
//
// Pure, React-Native-free 360° polar geometry, continuous angular unwrapping,
// liquid jelly physics, rendering-tier selection, and exact menubar-matched
// Apple Liquid Glass tokens for the strictly iOS-only interactive radial menu.
// =============================================================================

/**
 * Total evenly spaced slots around the 360° radial menu (9 timeframes + 6 tools).
 * Each slot occupies an exact 24° sector (`360 / 15 = 24`).
 */
export const IOS_RADIAL_SLOT_COUNT = 15;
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
export const IOS_RADIAL_CENTER_DEADZONE_RADIUS = 30;
export const IOS_RADIAL_SCRUB_DEADZONE_RADIUS = 20;

/**
 * Delay (ms) after `visible` flips true so `layer` commits `opacity: 1` and the
 * 165ms MT5 scale/rotate entrance reaches exact 1:1 geometry before attaching
 * UIKit `UIGlassEffect` (`GlassView`) — guaranteeing iOS 26 never drops or
 * distorts the native Liquid Glass effect.
 */
export const IOS_RADIAL_NATIVE_GLASS_SETTLE_MS = 175;

export type IosRadialGlassBlurTint = 'systemThinMaterialDark' | 'systemThinMaterialLight';

export type IosRadialGlassPalette = Readonly<{
  blurTint: IosRadialGlassBlurTint;
  blurIntensity: number;
  bodyGradient: readonly [string, string];
  outerBorderColor: string;
  innerRingBorderColor: string;
  activePillBg: string;
  lensEdgeBorder: string;
  dividerTickColor: string;
  centerReadoutBg: string;
  centerReadoutBorderColor: string;
  centerReadoutTextColor: string;
  instantBackingBg: string;
  reducedTransparencyBg: string;
}>;

export type IosRadialGlassMode =
  | 'none'
  | 'instant-backing'
  | 'reduced-transparency'
  | 'native-liquid-glass'
  | 'blur-fallback';

export type IosRadialTouchZone = 'outside' | 'center' | 'ring';

/**
 * Exact crystal-clear Apple iOS 26 Liquid Glass tokens copied directly from
 * `IosLiquidGlassTabBar.tsx` (`resolveGlassPalette`): pure neutral monochrome
 * glass with ZERO dark shadow smudge, ZERO white inner-border glow bands, ZERO
 * BlurView fog inside the lifted droplet, and identical Dark/Light clarity.
 */
export function buildIosRadialGlassPalette(isDark: boolean): IosRadialGlassPalette {
  if (isDark) {
    return {
      blurTint: 'systemThinMaterialDark',
      blurIntensity: 48,
      bodyGradient: ['rgba(255, 255, 255, 0.03)', 'rgba(14, 17, 23, 0.16)'],
      outerBorderColor: 'rgba(255, 255, 255, 0.16)',
      innerRingBorderColor: 'rgba(255, 255, 255, 0.12)',
      activePillBg: 'rgba(255, 255, 255, 0.16)',
      lensEdgeBorder: 'rgba(255, 255, 255, 0.34)',
      dividerTickColor: 'rgba(255, 255, 255, 0.22)',
      centerReadoutBg: 'rgba(255, 255, 255, 0.12)',
      centerReadoutBorderColor: 'rgba(255, 255, 255, 0.20)',
      centerReadoutTextColor: '#FFFFFF',
      instantBackingBg: 'rgba(22, 24, 29, 0.36)',
      reducedTransparencyBg: 'rgba(22, 24, 29, 0.94)',
    };
  }

  return {
    blurTint: 'systemThinMaterialLight',
    blurIntensity: 56,
    bodyGradient: ['rgba(255, 255, 255, 0.24)', 'rgba(248, 250, 252, 0.18)'],
    outerBorderColor: 'rgba(15, 23, 42, 0.08)',
    innerRingBorderColor: 'rgba(15, 23, 42, 0.08)',
    activePillBg: 'rgba(15, 23, 42, 0.065)',
    lensEdgeBorder: 'rgba(15, 23, 42, 0.14)',
    dividerTickColor: 'rgba(15, 23, 42, 0.16)',
    centerReadoutBg: 'rgba(255, 255, 255, 0.56)',
    centerReadoutBorderColor: 'rgba(15, 23, 42, 0.10)',
    centerReadoutTextColor: '#0F172A',
    instantBackingBg: 'rgba(248, 250, 252, 0.44)',
    reducedTransparencyBg: 'rgba(248, 250, 252, 0.96)',
  };
}

/**
 * Resolves which iOS rendering tier to display for the radial glass dial.
 * - Non-iOS (Android, Web): strictly `'none'`.
 * - Hidden (`!visible`): `'instant-backing'` (unmounts live blur & GlassView).
 * - Reduce Transparency: `'reduced-transparency'`.
 * - iOS 26+ after ancestor `opacity: 1` & 1:1 geometry settle (`nativeGlassReady`):
 *   `'native-liquid-glass'`.
 * - During the 165ms entrance spin-in or on iOS 16–18: `'blur-fallback'`.
 */
export function resolveIosRadialGlassMode(params: Readonly<{
  platform: string;
  visible: boolean;
  hasNativeGlass: boolean;
  nativeGlassReady: boolean;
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
  if (params.hasNativeGlass && params.nativeGlassReady) {
    return 'native-liquid-glass';
  }
  return 'blur-fallback';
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
 * Classifies a touch point distance `radius` from the radial menu center.
 * - `'outside'`: outside the circular glass dial -> dismisses the radial menu.
 * - `'center'`: inside the inner deadzone -> keeps menu open without spurious angle jitter.
 * - `'ring'`: on the interactive radial track -> engages/glides the Liquid Glass droplet.
 */
export function resolveRadialTouchZone(
  radius: number,
  menuSize: number,
  isScrubbing: boolean = false,
): IosRadialTouchZone {
  if (!Number.isFinite(radius)) return 'center';
  const outerHitRadius = menuSize / 2 + IOS_RADIAL_OUTER_HIT_SLOP_PX;
  const innerDeadzone = isScrubbing
    ? IOS_RADIAL_SCRUB_DEADZONE_RADIUS
    : IOS_RADIAL_CENTER_DEADZONE_RADIUS;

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
