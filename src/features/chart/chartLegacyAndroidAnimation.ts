// =============================================================================
// FILE: src/features/chart/chartLegacyAndroidAnimation.ts
//
// Zero-worklet animation adapter for `ChartScreen.native.tsx` and
// `ChartTradeFeature.tsx` on legacy Android binaries (`< 103`) that bundle
// unpatched `react-native-worklets@0.13.0` and `react-native-reanimated@4.7.1`.
//
// - On iOS and Android Build `#103+` (`isAndroidWorkletsTeardownSafe() === true`),
//   every hook/helper delegates directly to Reanimated (`useSharedValue`,
//   `cancelAnimation`, `Animated.View`) with zero overhead.
// - On legacy Android Build `#102` (`USE_LEGACY_ANDROID_CHART_ANIM === true`),
//   ZERO Reanimated shared values, worklets, `ReanimatedCommitHook` bindings,
//   or `ViewStylesRepository` ShadowNode roots are allocated; GPU transforms
//   run on RN Core `Animated.Value` (`useNativeDriver: true`) instead,
//   eliminating the final OTA worklet/ShadowNode crash vector (`RTX5-MOBILE-1Z`,
//   `RTX5-MOBILE-3X`, `RTX5-MOBILE-3W`, `RTX5-MOBILE-B`).
// =============================================================================

import { useRef } from 'react';
import { Animated as RNAnimated, Easing as RNEasing, Platform } from 'react-native';
import Reanimated, {
  cancelAnimation as cancelReanimatedAnimation,
  useSharedValue as useReanimatedSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { isAndroidWorkletsTeardownSafe } from '../../utils/workletsTeardownSafety';

// Process-lifetime constant (never flips between renders -> Rules-of-Hooks safe).
export const USE_LEGACY_ANDROID_CHART_ANIM =
  Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe();

export type LegacyChartAnimSpec = Readonly<{
  __rtx5LegacyChartAnim: 'timing' | 'spring';
  toValue: number;
  duration?: number;
  easing?: (value: number) => number;
  damping?: number;
  stiffness?: number;
  mass?: number;
  overshootClamping?: boolean;
  onFinish?: (finished: boolean) => void;
}>;

export interface LegacyChartSharedValue {
  value: number;
  readonly __rnAnim: RNAnimated.Value | null;
  readonly __stop: () => void;
}

export type ChartSharedNumberValue = SharedValue<number> | LegacyChartSharedValue;

export function isLegacyChartAnimSpec(value: unknown): value is LegacyChartAnimSpec {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__rtx5LegacyChartAnim' in value
  );
}

export function legacyChartTiming(
  toValue: number,
  config?: { duration?: number; easing?: (value: number) => number },
  onFinish?: (finished: boolean) => void,
): number {
  const spec: LegacyChartAnimSpec = {
    __rtx5LegacyChartAnim: 'timing',
    toValue,
    duration: config?.duration ?? 180,
    easing: config?.easing ?? RNEasing.out(RNEasing.cubic),
    onFinish,
  };
  return spec as unknown as number;
}

export function legacyChartSpring(
  toValue: number,
  config?: {
    damping?: number;
    stiffness?: number;
    mass?: number;
    overshootClamping?: boolean;
  },
  onFinish?: (finished: boolean) => void,
): number {
  const spec: LegacyChartAnimSpec = {
    __rtx5LegacyChartAnim: 'spring',
    toValue,
    damping: config?.damping,
    stiffness: config?.stiffness,
    mass: config?.mass,
    overshootClamping: config?.overshootClamping,
    onFinish,
  };
  return spec as unknown as number;
}

function createLegacyChartSharedValue(
  initialValue: number,
  useRnAnimatedDriver: boolean,
): LegacyChartSharedValue {
  let currentValue = initialValue;
  const rnAnim = useRnAnimatedDriver ? new RNAnimated.Value(initialValue) : null;
  let activeComposite: RNAnimated.CompositeAnimation | null = null;
  let generation = 0;

  const stopActive = () => {
    generation += 1;
    if (activeComposite) {
      try {
        activeComposite.stop();
      } catch {
        // Ignore teardown stop races.
      }
      activeComposite = null;
    }
  };

  return {
    get value(): number {
      return currentValue;
    },
    set value(next: number) {
      if (isLegacyChartAnimSpec(next)) {
        stopActive();
        const myGen = generation;
        currentValue = next.toValue;
        if (!rnAnim) {
          next.onFinish?.(true);
          return;
        }
        const anim =
          next.__rtx5LegacyChartAnim === 'spring'
            ? RNAnimated.spring(rnAnim, {
                toValue: next.toValue,
                damping: next.damping ?? 26,
                stiffness: next.stiffness ?? 280,
                mass: next.mass ?? 0.72,
                overshootClamping: next.overshootClamping ?? true,
                useNativeDriver: true,
              })
            : RNAnimated.timing(rnAnim, {
                toValue: next.toValue,
                duration: next.duration ?? 180,
                easing: next.easing ?? RNEasing.out(RNEasing.cubic),
                useNativeDriver: true,
              });
        activeComposite = anim;
        anim.start(({ finished }) => {
          if (generation === myGen) {
            activeComposite = null;
            next.onFinish?.(finished);
          }
        });
        return;
      }

      stopActive();
      currentValue = next;
      if (rnAnim) {
        rnAnim.setValue(next);
      }
    },
    __rnAnim: rnAnim,
    __stop: stopActive,
  };
}

export function useChartSharedValue(
  initialValue: number,
  options?: { driver?: 'rnAnimated' },
): SharedValue<number> {
  if (USE_LEGACY_ANDROID_CHART_ANIM) {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const ref = useRef<LegacyChartSharedValue | null>(null);
    if (!ref.current) {
      ref.current = createLegacyChartSharedValue(initialValue, options?.driver === 'rnAnimated');
    }
    return ref.current as unknown as SharedValue<number>;
  }
  // eslint-disable-next-line react-hooks/rules-of-hooks
  return useReanimatedSharedValue(initialValue);
}

export function getLegacyChartRnAnimValue(sv: SharedValue<number>): RNAnimated.Value | null {
  return (sv as unknown as LegacyChartSharedValue | null)?.__rnAnim ?? null;
}

export function cancelChartSharedValue(sv: SharedValue<number>): void {
  if (USE_LEGACY_ANDROID_CHART_ANIM) {
    (sv as unknown as LegacyChartSharedValue | null)?.__stop?.();
    return;
  }
  cancelReanimatedAnimation(sv);
}

export const ChartAnimatedView: typeof Reanimated.View = USE_LEGACY_ANDROID_CHART_ANIM
  ? (RNAnimated.View as unknown as typeof Reanimated.View)
  : Reanimated.View;
