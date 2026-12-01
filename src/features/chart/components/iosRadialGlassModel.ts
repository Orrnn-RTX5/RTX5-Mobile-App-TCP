// =============================================================================
// FILE: src/features/chart/components/iosRadialGlassModel.ts
//
// Pure, React-Native-free palette, rendering-tier selection, and geometry math
// for the strictly iOS-only Liquid Glass Chart Tap Radial Menu surface.
// =============================================================================

/**
 * Angles (degrees clockwise from 12 o'clock) separating the Timeframes arc
 * (312°..144°) from the Chart Tool icons arc (168°..288°).
 */
export const IOS_RADIAL_ARC_DIVIDER_ANGLES = [300, 156] as const;

export const IOS_RADIAL_DIVIDER_TICK_WIDTH = 1.5;
export const IOS_RADIAL_DIVIDER_TICK_HEIGHT = 12;
export const IOS_RADIAL_CENTER_HUB_SIZE = 32;

export type IosRadialGlassBlurTint = 'systemThinMaterialDark' | 'systemThinMaterialLight';

export type IosRadialGlassPalette = Readonly<{
  blurTint: IosRadialGlassBlurTint;
  blurIntensity: number;
  rimGradient: readonly [string, string, string, string];
  bodyGradient: readonly [string, string];
  nativeGlassOuterBorderColor: string;
  nativeGlassInnerRimColor: string;
  innerBevelBorderColor: string;
  instantBackingBg: string;
  reducedTransparencyBg: string;
  trackHighlightBorderColor: string;
  innerApertureBg: string;
  innerApertureBorderColor: string;
  dividerTickColor: string;
  centerHubBg: string;
  centerHubBorderColor: string;
  centerHubIconColor: string;
  shadowColor: string;
  shadowOpacity: number;
  shadowRadius: number;
  shadowOffsetY: number;
}>;

export type IosRadialGlassMode =
  | 'none'
  | 'instant-backing'
  | 'reduced-transparency'
  | 'native-liquid-glass'
  | 'blur-fallback';

/**
 * Pure monochrome Apple Liquid Glass color tokens tuned for legibility over
 * live dark and light candlestick charts (zero harsh rainbow tints or blue wash).
 */
export function buildIosRadialGlassPalette(isDark: boolean): IosRadialGlassPalette {
  if (isDark) {
    return {
      blurTint: 'systemThinMaterialDark',
      blurIntensity: 94,
      rimGradient: [
        'rgba(255, 255, 255, 0.58)',
        'rgba(255, 255, 255, 0.16)',
        'rgba(255, 255, 255, 0.08)',
        'rgba(255, 255, 255, 0.44)',
      ],
      bodyGradient: ['rgba(255, 255, 255, 0.09)', 'rgba(18, 22, 32, 0.34)'],
      nativeGlassOuterBorderColor: 'rgba(255, 255, 255, 0.28)',
      nativeGlassInnerRimColor: 'rgba(255, 255, 255, 0.10)',
      innerBevelBorderColor: 'rgba(255, 255, 255, 0.14)',
      instantBackingBg: 'rgba(22, 26, 36, 0.78)',
      reducedTransparencyBg: 'rgba(20, 24, 34, 0.96)',
      trackHighlightBorderColor: 'rgba(255, 255, 255, 0.055)',
      innerApertureBg: 'rgba(0, 0, 0, 0.16)',
      innerApertureBorderColor: 'rgba(255, 255, 255, 0.18)',
      dividerTickColor: 'rgba(255, 255, 255, 0.28)',
      centerHubBg: 'rgba(255, 255, 255, 0.08)',
      centerHubBorderColor: 'rgba(255, 255, 255, 0.18)',
      centerHubIconColor: 'rgba(255, 255, 255, 0.56)',
      shadowColor: '#000000',
      shadowOpacity: 0.46,
      shadowRadius: 22,
      shadowOffsetY: 10,
    };
  }

  return {
    blurTint: 'systemThinMaterialLight',
    blurIntensity: 96,
    rimGradient: [
      'rgba(255, 255, 255, 0.98)',
      'rgba(255, 255, 255, 0.56)',
      'rgba(15, 23, 42, 0.13)',
      'rgba(255, 255, 255, 0.94)',
    ],
    bodyGradient: ['rgba(255, 255, 255, 0.56)', 'rgba(244, 248, 255, 0.42)'],
    nativeGlassOuterBorderColor: 'rgba(15, 23, 42, 0.12)',
    nativeGlassInnerRimColor: 'rgba(255, 255, 255, 0.82)',
    innerBevelBorderColor: 'rgba(255, 255, 255, 0.64)',
    instantBackingBg: 'rgba(246, 249, 255, 0.84)',
    reducedTransparencyBg: 'rgba(248, 250, 252, 0.97)',
    trackHighlightBorderColor: 'rgba(255, 255, 255, 0.24)',
    innerApertureBg: 'rgba(15, 23, 42, 0.045)',
    innerApertureBorderColor: 'rgba(15, 23, 42, 0.12)',
    dividerTickColor: 'rgba(15, 23, 42, 0.20)',
    centerHubBg: 'rgba(255, 255, 255, 0.52)',
    centerHubBorderColor: 'rgba(15, 23, 42, 0.12)',
    centerHubIconColor: 'rgba(15, 23, 42, 0.46)',
    shadowColor: '#0F172A',
    shadowOpacity: 0.18,
    shadowRadius: 20,
    shadowOffsetY: 10,
  };
}

/**
 * Resolves which iOS rendering tier to display for the radial glass dial.
 * Strictly returns `'none'` on non-iOS platforms (Android, Web).
 */
export function resolveIosRadialGlassMode(params: Readonly<{
  platform: string;
  visible: boolean;
  hasNativeGlass: boolean;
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
  if (params.hasNativeGlass) {
    return 'native-liquid-glass';
  }
  return 'blur-fallback';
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
