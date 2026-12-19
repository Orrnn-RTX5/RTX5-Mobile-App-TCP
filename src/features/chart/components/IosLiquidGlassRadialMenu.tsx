// =============================================================================
// FILE: src/features/chart/components/IosLiquidGlassRadialMenu.tsx
//
// Strictly iOS-only interactive frosted glass hollow radial ring menu.
// Applies the EXACT same frosted glass material as `IosLiquidGlassTabBar.tsx`
// (`BlurView` `systemThinMaterialDark`/`Light` `48`/`56` + menubar `LinearGradient`)
// strictly to a perfectly smooth, normal circular hollow 36pt ring (zero wavy
// edges, zero middle layer, zero circumference border lines, zero vertical
// divider ticks):
//   - z0: Smooth circular hollow 36pt ring masked via runtime-probed
//     `RNCMaskedView` (`borderRadius: size / 2, borderWidth: ringWidth`,
//     1-frame Fabric-safe `BlurView` attach) with a smooth hollow SVG fallback.
//   - z1: Unified, always-mounted 120Hz radial Liquid Glass capsule & lifted
//     watch-crystal droplet gliding smoothly 360° around the ring track.
//   - z2: All 15 radial slots (9 timeframes + 6 chart tools) rendered ABOVE the
//     droplet with 120Hz UI-thread optical proximity magnification + dual-layer
//     instant active trading-blue highlight + smooth iOS Taptic Engine haptics.
//   - Dismiss UX: tapping outside the ring OR inside its empty hollow center
//     immediately dismisses the menu; switching timeframes keeps it open.
// =============================================================================

import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import React, { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  Text,
  UIManager,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, {
  Circle,
  Defs,
  LinearGradient as SvgLinearGradient,
  Stop,
} from 'react-native-svg';
import {
  SMOOTH_GLIDE_COOLDOWN_MS,
  SMOOTH_GLIDE_STEP_PX,
  createIphoneMenubarHapticsController,
} from '../../../ui/navigation/iosLiquidGlassHaptics';
import { GDark, GLight } from '../../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import {
  shouldConserveDeviceMemory,
  subscribeDeviceMemoryConservation,
} from '../../../utils/devicePerformanceTier';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import {
  IOS_RADIAL_CENTER_DEADZONE_RADIUS,
  IOS_RADIAL_ENTRANCE_TRANSFORM_SETTLE_MS,
  IOS_RADIAL_INNER_HIT_SLOP_PX,
  IOS_RADIAL_LENS_HEIGHT,
  IOS_RADIAL_LENS_WIDTH,
  IOS_RADIAL_OUTER_HIT_SLOP_PX,
  IOS_RADIAL_RESTING_PILL_HEIGHT,
  IOS_RADIAL_RESTING_PILL_WIDTH,
  IOS_RADIAL_SCRUB_DEADZONE_RADIUS,
  buildIosRadialGlassPalette,
  computePolarFromCenter,
  isIosRadialOpeningDoubleTap,
  normalizeAngle360,
  resolveIosRadialGlassMode,
  resolveRadialTouchZone,
  unwrapRadialAngle,
} from './iosRadialGlassModel';

// Safely probe `@react-native-masked-view/masked-view` strictly on iOS (already
// linked transitively via `expo-router` in App Store builds, 100% OTA-safe).
let cachedIosMaskedView: ComponentType<any> | null | undefined;
function loadOptionalIosMaskedView(platform: string): ComponentType<any> | null {
  if (platform !== 'ios') {
    return null;
  }
  if (cachedIosMaskedView !== undefined) {
    return cachedIosMaskedView;
  }
  try {
    const hasNativeConfig =
      typeof UIManager?.getViewManagerConfig === 'function' &&
      UIManager.getViewManagerConfig('RNCMaskedView') != null;
    if (!hasNativeConfig) {
      cachedIosMaskedView = null;
      return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-masked-view/masked-view') as { default?: ComponentType<any> };
    cachedIosMaskedView = mod?.default ?? null;
    return cachedIosMaskedView;
  } catch {
    cachedIosMaskedView = null;
    return null;
  }
}

// Timing & spring physics copied directly from `IosLiquidGlassTabBar.tsx`.
const HOLD_LENS_DELAY_MS = 85;
const SCRUB_START_DISTANCE_PX = 3;

const PILL_SETTLE_SPRING = {
  damping: 22,
  stiffness: 320,
  mass: 0.68,
};

const DRAG_FOLLOW_SPRING = {
  damping: 24,
  stiffness: 520,
  mass: 0.42,
};

const LENS_INFLATE_SPRING = {
  damping: 19,
  stiffness: 310,
  mass: 0.60,
};

const RESTING_SCALE_X = IOS_RADIAL_RESTING_PILL_WIDTH / IOS_RADIAL_LENS_WIDTH;
const RESTING_SCALE_Y = IOS_RADIAL_RESTING_PILL_HEIGHT / IOS_RADIAL_LENS_HEIGHT;

// Worklet-safe 360° polar geometry and liquid jelly math running directly on the 120Hz UI thread.
function workletNormalizeAngle360(deg: number): number {
  'worklet';
  if (!Number.isFinite(deg)) return 0;
  const wrapped = deg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

function workletShortestAngleDelta(fromDeg: number, toDeg: number): number {
  'worklet';
  if (!Number.isFinite(fromDeg) || !Number.isFinite(toDeg)) return 0;
  let delta = workletNormalizeAngle360(toDeg) - workletNormalizeAngle360(fromDeg);
  if (delta > 180) delta -= 360;
  if (delta < -180) delta += 360;
  return delta;
}

function workletUnwrapRadialAngle(currentUnwrappedDeg: number, nextRawDeg: number): number {
  'worklet';
  if (!Number.isFinite(currentUnwrappedDeg)) return workletNormalizeAngle360(nextRawDeg);
  if (!Number.isFinite(nextRawDeg)) return currentUnwrappedDeg;
  return currentUnwrappedDeg + workletShortestAngleDelta(currentUnwrappedDeg, nextRawDeg);
}

function workletComputePolarFromCenter(dx: number, dy: number): { radius: number; angleDeg: number } {
  'worklet';
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return { radius: 0, angleDeg: 0 };
  }
  const radius = Math.sqrt(dx * dx + dy * dy);
  const angleDeg = workletNormalizeAngle360((Math.atan2(dy, dx) * 180) / Math.PI + 90);
  return { radius, angleDeg };
}

function workletResolveNearestSlotIndex(angleDeg: number, slotAngles: readonly number[]): number {
  'worklet';
  const count = slotAngles.length;
  if (count === 0 || !Number.isFinite(angleDeg)) {
    return 0;
  }
  let bestSlotIndex = 0;
  let bestAbsDelta = Math.abs(workletShortestAngleDelta(angleDeg, slotAngles[0]));
  for (let i = 1; i < count; i += 1) {
    const absDelta = Math.abs(workletShortestAngleDelta(angleDeg, slotAngles[i]));
    if (absDelta < bestAbsDelta) {
      bestAbsDelta = absDelta;
      bestSlotIndex = i;
    }
  }
  return bestSlotIndex;
}

function workletResolveTouchZone(
  radius: number,
  menuSize: number,
  isScrubbing: boolean,
  ringWidth: number,
): 'outside' | 'center' | 'ring' {
  'worklet';
  if (!Number.isFinite(radius)) return 'center';
  const outerHitRadius = menuSize / 2 + IOS_RADIAL_OUTER_HIT_SLOP_PX;
  const hollowInnerRadius = Math.max(
    IOS_RADIAL_CENTER_DEADZONE_RADIUS,
    menuSize / 2 - ringWidth - IOS_RADIAL_INNER_HIT_SLOP_PX,
  );
  const innerDeadzone = isScrubbing ? IOS_RADIAL_SCRUB_DEADZONE_RADIUS : hollowInnerRadius;
  if (!isScrubbing && radius > outerHitRadius) {
    return 'outside';
  }
  if (radius < innerDeadzone) {
    return 'center';
  }
  return 'ring';
}

function workletComputeJellyScale(
  angularVelocityDegPerSec: number,
  trackRadius: number,
): { stretchTangent: number; squishRadial: number } {
  'worklet';
  const safeVel = Number.isFinite(angularVelocityDegPerSec) ? Math.abs(angularVelocityDegPerSec) : 0;
  const safeRadius = Number.isFinite(trackRadius) && trackRadius > 0 ? trackRadius : 94;
  const tangentialSpeedPxPerSec = safeVel * (Math.PI / 180) * safeRadius;
  const normalized = Math.min(1, tangentialSpeedPxPerSec / 1800);
  return {
    stretchTangent: 1 + normalized * 0.10,
    squishRadial: 1 - normalized * 0.05,
  };
}

export type IosRadialTimeframeSlotInput = Readonly<{
  key: string;
  angle: number;
  width: number;
}>;

export type IosRadialActionSlotInput = Readonly<{
  key: string;
  angle: number;
  boxSize?: number;
  accessibilityLabel: string;
  render: (color: string) => React.ReactNode;
  onPress: () => void;
}>;

export type IosRadialOpenSession = Readonly<{
  openId: number;
  openedAtMs: number;
  anchorOffsetX: number;
  anchorOffsetY: number;
}>;

export type IosLiquidGlassRadialMenuProps = Readonly<{
  size: number;
  ringWidth: number;
  visible: boolean;
  anchorKey: string;
  openSessionRef?: React.RefObject<IosRadialOpenSession | null>;
  splitPaneScale: number;
  activeTimeframe: string;
  mutedColor: string;
  isDark: boolean;
  timeframeItems: readonly IosRadialTimeframeSlotInput[];
  actionItems: readonly IosRadialActionSlotInput[];
  timeframeMenuLabel: string;
  onSelectTimeframe: (timeframe: string) => void;
  onSelectAction: (onPress: () => void) => void;
  onOutsideTap: () => void;
}>;

type UnifiedRadialSlot =
  | Readonly<{
    kind: 'timeframe';
    slotIndex: number;
    key: string;
    angle: number;
    width: number;
    label: string;
  }>
  | Readonly<{
    kind: 'action';
    slotIndex: number;
    key: string;
    angle: number;
    boxSize: number;
    label: string;
    render: (color: string) => React.ReactNode;
    onPress: () => void;
  }>;

// Computes upright tangential rotation for timeframe labels around the dial.
function getUprightRadialTextRotation(angleFromTop: number): string {
  let rotation = angleFromTop <= 180 ? angleFromTop : angleFromTop - 360;
  if (rotation > 90) rotation -= 180;
  if (rotation < -90) rotation += 180;
  return `${rotation}deg`;
}

// Computes exact top-left corner so an item of (width, height) sits centered on the ring.
function getRadialSlotPosition(
  angleFromTop: number,
  radius: number,
  menuSize: number,
  itemWidth: number,
  itemHeight: number,
) {
  const rad = ((angleFromTop - 90) * Math.PI) / 180;
  const center = menuSize / 2;
  return {
    left: center + Math.cos(rad) * radius - itemWidth / 2,
    top: center + Math.sin(rad) * radius - itemHeight / 2,
  };
}

// 120Hz UI-thread optical proximity magnifier + dual-layer active blue highlight
// for each of the 15 radial items (exact radial mirror of `TabSlotMagnifier` + `FastTabVisualItem`).
const RadialSlotView = memo(function RadialSlotView({
  slot,
  menuSize,
  trackRadius,
  mutedColor,
  activeColor,
  isDark,
  lensAngleDeg,
  lensProgress,
  highlightedSlotShared,
}: {
  slot: UnifiedRadialSlot;
  menuSize: number;
  trackRadius: number;
  mutedColor: string;
  activeColor: string;
  isDark: boolean;
  lensAngleDeg: SharedValue<number>;
  lensProgress: SharedValue<number>;
  highlightedSlotShared: SharedValue<number>;
}) {
  const itemWidth = slot.kind === 'timeframe' ? slot.width : slot.boxSize;
  const itemHeight = slot.kind === 'timeframe' ? 30 : slot.boxSize;
  const pos = getRadialSlotPosition(slot.angle, trackRadius, menuSize, itemWidth, itemHeight);
  const rad = ((slot.angle - 90) * Math.PI) / 180;
  const cosAngle = Math.cos(rad);
  const sinAngle = Math.sin(rad);
  const baseRotation = slot.kind === 'timeframe' ? getUprightRadialTextRotation(slot.angle) : '0deg';
  const slotAngle = slot.angle;
  const slotIndex = slot.slotIndex;

  // Smooth 120Hz proximity optical magnification directly above the gliding watch-crystal droplet.
  const magnifierStyle = useAnimatedStyle(() => {
    const p = lensProgress.value;
    if (p <= 0.01) {
      return {
        transform: [
          { translateX: 0 },
          { translateY: 0 },
          { rotate: baseRotation },
          { scale: 1 },
        ],
      };
    }

    const wrappedDiff = (((lensAngleDeg.value - slotAngle) % 360) + 540) % 360 - 180;
    const distDeg = Math.abs(wrappedDiff);
    const rawProx = Math.max(0, 1 - distDeg / 26);
    const smoothProx = rawProx * rawProx * (3 - 2 * rawProx);
    const lift = 1.8 * p * smoothProx;

    return {
      transform: [
        { translateX: cosAngle * lift },
        { translateY: sinAngle * lift },
        { rotate: baseRotation },
        { scale: 1 + 0.18 * p * smoothProx },
      ],
    };
  });

  // Zero-render 120Hz dual-layer active blue highlight directly under the moving glass droplet.
  const inactiveOpacityStyle = useAnimatedStyle(() => ({
    opacity: highlightedSlotShared.value === slotIndex ? 0 : 1,
  }));
  const activeOpacityStyle = useAnimatedStyle(() => ({
    opacity: highlightedSlotShared.value === slotIndex ? 1 : 0,
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.slotWrap,
        {
          left: pos.left,
          top: pos.top,
          width: itemWidth,
          height: itemHeight,
        },
        magnifierStyle,
      ]}
    >
      {/* Inactive layer */}
      <Animated.View style={[styles.slotLayer, inactiveOpacityStyle]}>
        {slot.kind === 'timeframe' ? (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={1.2}
            style={[
              styles.timeframeText,
              isDark ? styles.timeframeTextDark : styles.timeframeTextLight,
              { color: mutedColor },
            ]}
          >
            {slot.key}
          </Text>
        ) : (
          slot.render(mutedColor)
        )}
      </Animated.View>

      {/* Active / hovered layer (crisp iOS trading blue matching the Liquid Glass menubar) */}
      <Animated.View style={[styles.slotLayer, activeOpacityStyle]}>
        {slot.kind === 'timeframe' ? (
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            maxFontSizeMultiplier={1.2}
            style={[
              styles.timeframeText,
              styles.timeframeTextActive,
              { color: activeColor },
            ]}
          >
            {slot.key}
          </Text>
        ) : (
          slot.render(activeColor)
        )}
      </Animated.View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    backgroundColor: 'transparent',
    overflow: 'visible',
  },
  hollowRingSvg: {
    ...StyleSheet.absoluteFillObject,
  },
  lensContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: IOS_RADIAL_LENS_WIDTH,
    height: IOS_RADIAL_LENS_HEIGHT,
    borderRadius: IOS_RADIAL_LENS_HEIGHT / 2,
    borderCurve: 'continuous',
    overflow: 'visible',
    zIndex: 10,
  },
  restingPillFill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: IOS_RADIAL_LENS_HEIGHT / 2,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  dropletShell: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: IOS_RADIAL_LENS_HEIGHT / 2,
    borderCurve: 'continuous',
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  slotsHost: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 20,
    overflow: 'visible',
  },
  slotWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  slotLayer: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timeframeText: {
    fontSize: FONT_SIZE.md,
    lineHeight: 14,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0,
    textAlign: 'center',
    includeFontPadding: false,
  },
  timeframeTextDark: {
    opacity: 0.86,
  },
  timeframeTextLight: {
    opacity: 0.78,
  },
  timeframeTextActive: {
    fontWeight: FONT_WEIGHT.semibold,
    opacity: 1,
  },
});

export const IosLiquidGlassRadialMenu = memo(function IosLiquidGlassRadialMenu({
  size,
  ringWidth,
  visible,
  anchorKey,
  openSessionRef,
  splitPaneScale,
  activeTimeframe,
  mutedColor,
  isDark,
  timeframeItems,
  actionItems,
  timeframeMenuLabel,
  onSelectTimeframe,
  onSelectAction,
  onOutsideTap,
}: IosLiquidGlassRadialMenuProps) {
  const isIOS = Platform.OS === 'ios';

  // Runtime-probed native `RNCMaskedView` for smooth circular hollow-ring BlurView masking on iOS 16–26.
  const NativeMaskedView = useMemo(
    () => (isIOS ? loadOptionalIosMaskedView(Platform.OS) : null),
    [isIOS],
  );

  // Strictly iOS-only smooth Taptic Engine controller matching the menubar.
  const hapticsRef = useRef<ReturnType<typeof createIphoneMenubarHapticsController> | null>(null);
  if (isIOS && hapticsRef.current === null) {
    hapticsRef.current = createIphoneMenubarHapticsController({
      platform: Platform as {
        OS?: string;
        isPad?: boolean;
        isTV?: boolean;
        isVision?: boolean;
        isMacCatalyst?: boolean;
        constants?: { interfaceIdiom?: string; isMacCatalyst?: boolean };
      },
    });
  }

  const [reduceMotion, setReduceMotion] = useState(false);
  const [reduceTransparency, setReduceTransparency] = useState(false);
  const conserveMemory = useSyncExternalStore(
    subscribeDeviceMemoryConservation,
    shouldConserveDeviceMemory,
    shouldConserveDeviceMemory,
  );
  // Defer BlurView attach by 1 animation frame inside MaskedView so iOS Fabric initializes
  // the native alpha mask frame before UIVisualEffectView captures its backdrop.
  const [blurReady, setBlurReady] = useState(false);

  useEffect(() => {
    if (!isIOS || !visible) {
      setBlurReady(false);
      return undefined;
    }

    setBlurReady(false);
    const rafId = requestAnimationFrame(() => {
      setBlurReady(true);
    });
    return () => cancelAnimationFrame(rafId);
  }, [anchorKey, isIOS, visible]);

  useEffect(() => {
    if (!isIOS) return undefined;
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => { });
    AccessibilityInfo.isReduceTransparencyEnabled?.()
      .then((enabled) => {
        if (mounted) setReduceTransparency(Boolean(enabled));
      })
      .catch(() => { });

    const motionSub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      setReduceMotion(Boolean(enabled));
    });
    const transparencySub = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      (enabled) => {
        setReduceTransparency(Boolean(enabled));
      },
    );
    return () => {
      mounted = false;
      motionSub.remove();
      transparencySub.remove();
    };
  }, [isIOS]);

  const palette = useMemo(() => buildIosRadialGlassPalette(isDark), [isDark]);
  const activeColor = isDark ? GDark.trading.buy.primary : GLight.trading.buy.primary;

  // Unified clockwise slot list sorted by angle `[0, 360)` and indexed sequentially `0..N-1`.
  const unifiedSlots = useMemo<UnifiedRadialSlot[]>(() => {
    const slots: UnifiedRadialSlot[] = [];
    for (const item of timeframeItems) {
      slots.push({
        kind: 'timeframe',
        slotIndex: 0,
        key: item.key,
        angle: item.angle,
        width: item.width,
        label: item.key,
      });
    }
    for (const item of actionItems) {
      slots.push({
        kind: 'action',
        slotIndex: 0,
        key: item.key,
        angle: item.angle,
        boxSize: item.boxSize ?? 30,
        label: item.accessibilityLabel,
        render: item.render,
        onPress: item.onPress,
      });
    }
    slots.sort((a, b) => normalizeAngle360(a.angle) - normalizeAngle360(b.angle));
    return slots.map((slot, index) => ({ ...slot, slotIndex: index }));
  }, [actionItems, timeframeItems]);

  const unifiedSlotsRef = useRef<UnifiedRadialSlot[]>(unifiedSlots);
  unifiedSlotsRef.current = unifiedSlots;

  const slotByIndexRef = useRef<Map<number, UnifiedRadialSlot>>(new Map());
  slotByIndexRef.current = useMemo(() => {
    const map = new Map<number, UnifiedRadialSlot>();
    for (const slot of unifiedSlots) {
      map.set(slot.slotIndex, slot);
    }
    return map;
  }, [unifiedSlots]);

  const normalizedActiveTf = String(activeTimeframe ?? '').toUpperCase();
  const activeTimeframeSlot = useMemo(
    () =>
      unifiedSlots.find((s) => s.kind === 'timeframe' && s.key === normalizedActiveTf)
      ?? unifiedSlots[0],
    [normalizedActiveTf, unifiedSlots],
  );
  const activeSlotIndex = activeTimeframeSlot?.slotIndex ?? 0;
  const activeSlotAngle = activeTimeframeSlot?.angle ?? 0;

  const trackRadius = size / 2 - ringWidth / 2;
  const center = size / 2;
  const outerRadius = size / 2;

  // Measured window-space center of the radial dial for rock-solid polar tracking even when
  // the finger glides slightly outside the 224x224 bounds during continuous radial scrubbing.
  const dialRef = useRef<View>(null);
  const dialCenterPageRef = useRef<{ x: number; y: number } | null>(null);
  const hasMeasuredCenterShared = useSharedValue(false);
  const dialCenterXShared = useSharedValue(0);
  const dialCenterYShared = useSharedValue(0);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const measureGenRef = useRef(0);
  const lastSeenOpenIdRef = useRef(openSessionRef?.current?.openId ?? 0);
  const openSessionHolderRef = useRef(openSessionRef);
  openSessionHolderRef.current = openSessionRef;
  const measureDialCenter = useCallback(() => {
    if (!visibleRef.current) {
      return;
    }
    const gen = measureGenRef.current;
    dialRef.current?.measureInWindow?.((x, y, width, height) => {
      if (!visibleRef.current || gen !== measureGenRef.current) {
        return;
      }
      if (
        typeof x === 'number' && Number.isFinite(x) &&
        typeof y === 'number' && Number.isFinite(y) &&
        typeof width === 'number' && width > 0 &&
        typeof height === 'number' && height > 0
      ) {
        const cx = x + width / 2;
        const cy = y + height / 2;
        dialCenterPageRef.current = { x: cx, y: cy };
        dialCenterXShared.value = cx;
        dialCenterYShared.value = cy;
        hasMeasuredCenterShared.value = true;
      }
    });
  }, [dialCenterXShared, dialCenterYShared, hasMeasuredCenterShared]);

  useEffect(() => {
    measureGenRef.current += 1;
    dialCenterPageRef.current = null;
    hasMeasuredCenterShared.value = false;
    if (openSessionHolderRef.current?.current) {
      lastSeenOpenIdRef.current = openSessionHolderRef.current.current.openId;
    }
    if (!visible) return undefined;
    measureDialCenter();
    const rafId = requestAnimationFrame(() => {
      measureDialCenter();
    });
    return () => cancelAnimationFrame(rafId);
  }, [anchorKey, hasMeasuredCenterShared, measureDialCenter, splitPaneScale, visible]);

  // Live refs read synchronously inside discrete JS gesture callbacks.
  const geometryRef = useRef({
    size,
    ringWidth,
    trackRadius,
    splitPaneScale,
    reduceMotion,
    activeSlotIndex,
    activeSlotAngle,
  });
  geometryRef.current = {
    size,
    ringWidth,
    trackRadius,
    splitPaneScale,
    reduceMotion,
    activeSlotIndex,
    activeSlotAngle,
  };

  const callbacksRef = useRef({
    onSelectTimeframe,
    onSelectAction,
    onOutsideTap,
  });
  callbacksRef.current = {
    onSelectTimeframe,
    onSelectAction,
    onOutsideTap,
  };

  // UI-thread 120Hz Reanimated shared values driving the radial glass droplet, jelly physics, and magnifiers.
  const lensAngleDeg = useSharedValue(activeSlotAngle);
  const lensProgress = useSharedValue(0);
  const stretchTangent = useSharedValue(1);
  const squishRadial = useSharedValue(1);
  const highlightedSlotShared = useSharedValue(activeSlotIndex);

  const unwrappedAngleShared = useSharedValue(activeSlotAngle);
  const isTouchingShared = useSharedValue(false);
  const isScrubbingShared = useSharedValue(false);
  const panActivatedShared = useSharedValue(false);
  const dismissedOnBeginShared = useSharedValue(false);
  const lastHoveredSlotShared = useSharedValue(-1);
  const lastRawAngleShared = useSharedValue(activeSlotAngle);
  const lastMoveTimestampShared = useSharedValue(0);
  const lastJellyTimestampShared = useSharedValue(0);
  const lastHapticTimestampShared = useSharedValue(0);
  const cumulativeArcPxShared = useSharedValue(0);
  const lastHapticArcPxShared = useSharedValue(0);
  const reduceMotionShared = useSharedValue(reduceMotion);
  const activeSlotIndexShared = useSharedValue(activeSlotIndex);
  const activeSlotAngleShared = useSharedValue(activeSlotAngle);
  const slotAngles = useMemo(() => unifiedSlots.map((slot) => slot.angle), [unifiedSlots]);
  const slotIsTimeframe = useMemo(
    () => unifiedSlots.map((slot) => (slot.kind === 'timeframe' ? 1 : 0)),
    [unifiedSlots],
  );
  const slotAnglesShared = useSharedValue<number[]>(slotAngles);
  const slotIsTimeframeShared = useSharedValue<number[]>(slotIsTimeframe);

  useEffect(() => {
    reduceMotionShared.value = reduceMotion;
  }, [reduceMotion, reduceMotionShared]);

  useEffect(() => {
    activeSlotIndexShared.value = activeSlotIndex;
    activeSlotAngleShared.value = activeSlotAngle;
  }, [activeSlotAngle, activeSlotAngleShared, activeSlotIndex, activeSlotIndexShared]);

  useEffect(() => {
    slotAnglesShared.value = slotAngles;
    slotIsTimeframeShared.value = slotIsTimeframe;
  }, [slotAngles, slotAnglesShared, slotIsTimeframe, slotIsTimeframeShared]);

  const unwrappedAngleRef = useRef(activeSlotAngle);
  const isTouchingRef = useRef(false);
  const isScrubbingRef = useRef(false);
  const dismissedOnGrantRef = useRef(false);
  const lastHoveredSlotRef = useRef<number | null>(null);
  const lastRawAngleRef = useRef(activeSlotAngle);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasVisibleRef = useRef(false);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  // Keep resting glass pill synchronized with the active timeframe on open and updates.
  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;

    if (!visible) {
      clearHoldTimer();
      isTouchingRef.current = false;
      isScrubbingRef.current = false;
      lastHoveredSlotRef.current = null;
      isTouchingShared.value = false;
      isScrubbingShared.value = false;
      panActivatedShared.value = false;
      dismissedOnBeginShared.value = false;
      lastHoveredSlotShared.value = -1;
      hapticsRef.current?.reset();
      cancelAnimation(lensAngleDeg);
      cancelAnimation(lensProgress);
      cancelAnimation(stretchTangent);
      cancelAnimation(squishRadial);
      unwrappedAngleRef.current = activeSlotAngle;
      unwrappedAngleShared.value = activeSlotAngle;
      lensAngleDeg.value = activeSlotAngle;
      lensProgress.value = 0;
      stretchTangent.value = 1;
      squishRadial.value = 1;
      highlightedSlotShared.value = activeSlotIndex;
      return;
    }

    if (isTouchingRef.current || isScrubbingRef.current) {
      return;
    }

    highlightedSlotShared.value = activeSlotIndex;
    if (justOpened || reduceMotion) {
      unwrappedAngleRef.current = activeSlotAngle;
      unwrappedAngleShared.value = activeSlotAngle;
      lensAngleDeg.value = activeSlotAngle;
      lensProgress.value = 0;
      stretchTangent.value = 1;
      squishRadial.value = 1;
    } else {
      const nextAngle = unwrapRadialAngle(unwrappedAngleRef.current, activeSlotAngle);
      unwrappedAngleRef.current = nextAngle;
      unwrappedAngleShared.value = nextAngle;
      lensAngleDeg.value = withSpring(nextAngle, PILL_SETTLE_SPRING);
    }
  }, [
    activeSlotAngle,
    activeSlotIndex,
    clearHoldTimer,
    dismissedOnBeginShared,
    highlightedSlotShared,
    isScrubbingShared,
    isTouchingShared,
    lastHoveredSlotShared,
    lensAngleDeg,
    lensProgress,
    panActivatedShared,
    reduceMotion,
    squishRadial,
    stretchTangent,
    unwrappedAngleShared,
    visible,
  ]);

  useEffect(
    () => () => {
      clearHoldTimer();
      hapticsRef.current?.reset();
    },
    [clearHoldTimer],
  );

  // Cleanly settle if iOS interrupts an active scrub (Face ID, Control Center, backgrounding).
  useEffect(() => {
    if (!isIOS) return undefined;
    return registerInteractionLifecycleHandler((phase) => {
      if (phase !== 'suspend') return;
      clearHoldTimer();
      const wasActive = isTouchingRef.current || isScrubbingRef.current;
      isTouchingRef.current = false;
      isScrubbingRef.current = false;
      lastHoveredSlotRef.current = null;
      isTouchingShared.value = false;
      isScrubbingShared.value = false;
      panActivatedShared.value = false;
      dismissedOnBeginShared.value = false;
      lastHoveredSlotShared.value = -1;
      hapticsRef.current?.reset();
      if (!wasActive) return;
      const { activeSlotIndex: restIdx, activeSlotAngle: restAngle } = geometryRef.current;
      cancelAnimation(lensAngleDeg);
      cancelAnimation(lensProgress);
      cancelAnimation(stretchTangent);
      cancelAnimation(squishRadial);
      unwrappedAngleRef.current = restAngle;
      unwrappedAngleShared.value = restAngle;
      lensAngleDeg.value = restAngle;
      lensProgress.value = 0;
      stretchTangent.value = 1;
      squishRadial.value = 1;
      highlightedSlotShared.value = restIdx;
    });
  }, [
    clearHoldTimer,
    dismissedOnBeginShared,
    highlightedSlotShared,
    isIOS,
    isScrubbingShared,
    isTouchingShared,
    lastHoveredSlotShared,
    lensAngleDeg,
    lensProgress,
    panActivatedShared,
    squishRadial,
    stretchTangent,
    unwrappedAngleShared,
  ]);

  // Discrete JS callbacks invoked from UI-thread RNGH worklets ONLY for session validation,
  // hold-to-inflate timer, discrete segment/stride haptics, and final tap/scrub commits.
  const handleOutsideDismissJs = useCallback(() => {
    clearHoldTimer();
    dismissedOnGrantRef.current = true;
    isTouchingRef.current = false;
    isScrubbingRef.current = false;
    lastHoveredSlotRef.current = null;
    hapticsRef.current?.reset();
    callbacksRef.current.onOutsideTap();
  }, [clearHoldTimer]);

  const handleRingTouchBeginJs = useCallback((
    absoluteX: number,
    absoluteY: number,
    localX: number,
    localY: number,
    landingIdx: number,
    rawAngleDeg: number,
  ) => {
    clearHoldTimer();
    dismissedOnGrantRef.current = false;

    // Invalidate any stale window-space center from a prior open cycle when
    // `showLayerNow` moved the native view before React updated `anchorKey`.
    const openSession = openSessionHolderRef.current?.current ?? null;
    if (openSession && openSession.openId !== lastSeenOpenIdRef.current) {
      lastSeenOpenIdRef.current = openSession.openId;
      measureGenRef.current += 1;
      dialCenterPageRef.current = null;
      hasMeasuredCenterShared.value = false;
    }
    const elapsedSinceOpenMs =
      openSession && openSession.openedAtMs > 0
        ? Date.now() - openSession.openedAtMs
        : Number.POSITIVE_INFINITY;
    const entranceSettled = elapsedSinceOpenMs >= IOS_RADIAL_ENTRANCE_TRANSFORM_SETTLE_MS;

    // Calibrate exact dial center synchronously from absoluteX/localX once the
    // grow-and-turn entrance transform (`scale: 0.5 -> 1`, `rotate: -90deg -> 0deg`)
    // has settled; before that, `localX/Y` are distorted in rotated/scaled space.
    const { size: dialSize, ringWidth: dialRingWidth, splitPaneScale: scale, activeSlotIndex: restIdx, reduceMotion: reduced } = geometryRef.current;
    if (
      entranceSettled &&
      dialCenterPageRef.current === null &&
      Number.isFinite(absoluteX) &&
      Number.isFinite(absoluteY) &&
      Number.isFinite(localX) &&
      Number.isFinite(localY)
    ) {
      const cx = absoluteX + (dialSize / 2 - localX) * scale;
      const cy = absoluteY + (dialSize / 2 - localY) * scale;
      dialCenterPageRef.current = { x: cx, y: cy };
      dialCenterXShared.value = cx;
      dialCenterYShared.value = cy;
      hasMeasuredCenterShared.value = true;
    }

    const measuredCenter = dialCenterPageRef.current;
    const hasMeasuredCenter = measuredCenter !== null;
    const dx = hasMeasuredCenter ? (absoluteX - measuredCenter.x) / scale : localX - dialSize / 2;
    const dy = hasMeasuredCenter ? (absoluteY - measuredCenter.y) / scale : localY - dialSize / 2;
    const polar = computePolarFromCenter(dx, dy);
    const zone = resolveRadialTouchZone(polar.radius, dialSize, false, dialRingWidth);

    // Tapping outside the radial ring OR inside its empty hollow center dismisses cleanly.
    if (zone === 'outside' || zone === 'center') {
      dismissedOnGrantRef.current = true;
      callbacksRef.current.onOutsideTap();
      dismissedOnBeginShared.value = true;
      isTouchingShared.value = false;
      highlightedSlotShared.value = restIdx;
      return;
    }

    // Guard against rapid double-taps firing a ring action (such as Drawing Tools at 256°)
    // either before the center is measured during the entrance rotation/scale or when edge
    // clamping shifted a ring slot directly underneath the original tap point.
    if (
      (!hasMeasuredCenter && !entranceSettled) ||
      (
        hasMeasuredCenter &&
        openSession !== null &&
        openSession.openedAtMs > 0 &&
        isIosRadialOpeningDoubleTap({
          dx,
          dy,
          anchorOffsetX: openSession.anchorOffsetX,
          anchorOffsetY: openSession.anchorOffsetY,
          elapsedMs: elapsedSinceOpenMs,
        })
      )
    ) {
      dismissedOnGrantRef.current = true;
      callbacksRef.current.onOutsideTap();
      dismissedOnBeginShared.value = true;
      isTouchingShared.value = false;
      highlightedSlotShared.value = restIdx;
      return;
    }

    isTouchingRef.current = true;
    isScrubbingRef.current = false;
    lastHoveredSlotRef.current = landingIdx;
    lastRawAngleRef.current = rawAngleDeg;
    hapticsRef.current?.beginGesture(landingIdx, 0);

    // Holding finger steady on the ring inflates the watch-crystal glass droplet right under it.
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      if (!isTouchingRef.current || isScrubbingRef.current) return;
      isScrubbingRef.current = true;
      isScrubbingShared.value = true;
      const holdIdx = lastHoveredSlotRef.current ?? landingIdx;
      hapticsRef.current?.notifyScrubEngage(holdIdx, 0);
      highlightedSlotShared.value = holdIdx;
      cancelAnimation(lensProgress);
      lensProgress.value = reduced
        ? withTiming(1, { duration: 75 })
        : withSpring(1, LENS_INFLATE_SPRING);
      const nextAngle = unwrapRadialAngle(unwrappedAngleRef.current, lastRawAngleRef.current);
      unwrappedAngleRef.current = nextAngle;
      unwrappedAngleShared.value = nextAngle;
      lensAngleDeg.value = reduced
        ? nextAngle
        : withSpring(nextAngle, DRAG_FOLLOW_SPRING);
    }, HOLD_LENS_DELAY_MS);
  }, [
    clearHoldTimer,
    dialCenterXShared,
    dialCenterYShared,
    dismissedOnBeginShared,
    hasMeasuredCenterShared,
    highlightedSlotShared,
    isScrubbingShared,
    isTouchingShared,
    lensAngleDeg,
    lensProgress,
    unwrappedAngleShared,
  ]);

  const handleScrubEngageJs = useCallback((hoveredIdx: number) => {
    clearHoldTimer();
    isScrubbingRef.current = true;
    lastHoveredSlotRef.current = hoveredIdx;
    hapticsRef.current?.notifyScrubEngage(hoveredIdx, 0);
  }, [clearHoldTimer]);

  const handleScrubHapticStepJs = useCallback((hoveredIdx: number, cumulativeArcPx: number) => {
    lastHoveredSlotRef.current = hoveredIdx;
    hapticsRef.current?.notifyScrubMove({
      tabIndex: hoveredIdx,
      localX: cumulativeArcPx,
      atEdge: false,
    });
  }, []);

  const commitSlotSelectionJs = useCallback((
    releaseIdx: number,
    wasScrubbing: boolean,
    settledAngle: number,
  ) => {
    clearHoldTimer();
    isTouchingRef.current = false;
    isScrubbingRef.current = false;
    lastHoveredSlotRef.current = null;
    unwrappedAngleRef.current = settledAngle;

    if (dismissedOnGrantRef.current) {
      dismissedOnGrantRef.current = false;
      return;
    }

    if (releaseIdx < 0) {
      hapticsRef.current?.reset();
      return;
    }

    const slot = slotByIndexRef.current.get(releaseIdx);
    if (!slot) {
      hapticsRef.current?.reset();
      return;
    }

    if (!wasScrubbing) {
      hapticsRef.current?.notifyTap(releaseIdx);
    }
    hapticsRef.current?.reset();

    if (slot.kind === 'timeframe') {
      // Switch timeframe immediately while keeping the radial menu OPEN on the chart!
      callbacksRef.current.onSelectTimeframe(slot.key);
    } else {
      callbacksRef.current.onSelectAction(slot.onPress);
    }
  }, [clearHoldTimer]);

  const cancelScrubJs = useCallback((restAngle: number) => {
    clearHoldTimer();
    isTouchingRef.current = false;
    isScrubbingRef.current = false;
    lastHoveredSlotRef.current = null;
    dismissedOnGrantRef.current = false;
    unwrappedAngleRef.current = restAngle;
    hapticsRef.current?.reset();
  }, [clearHoldTimer]);

  // UI-thread RNGH `Gesture.Pan()` + `Gesture.Tap()` driving 120Hz orbital lens tracking,
  // tangential jelly physics, and optical slot magnification with ZERO 120Hz JS bridge chatter:
  // - Tap outside the circular dial or inside its empty hollow center -> dismisses immediately.
  // - Touch & hold or slide radially around the ring -> inflates the Liquid Glass droplet at 120Hz,
  //   updates `lensAngleDeg`, `stretchTangent`, `squishRadial`, and `highlightedSlotShared` directly
  //   in UI-thread worklets, calling `runOnJS` ONLY for discrete segment detents & final commits.
  const composedGesture = useMemo(() => {
    const resolveDeltaWorklet = (absoluteX: number, absoluteY: number, localX: number, localY: number) => {
      'worklet';
      if (hasMeasuredCenterShared.value && Number.isFinite(absoluteX) && Number.isFinite(absoluteY)) {
        return {
          dx: (absoluteX - dialCenterXShared.value) / splitPaneScale,
          dy: (absoluteY - dialCenterYShared.value) / splitPaneScale,
        };
      }
      return {
        dx: localX - size / 2,
        dy: localY - size / 2,
      };
    };

    const inflateLensWorklet = () => {
      'worklet';
      cancelAnimation(lensProgress);
      lensProgress.value = reduceMotionShared.value
        ? withTiming(1, { duration: 75 })
        : withSpring(1, LENS_INFLATE_SPRING);
    };

    const glideLensWorklet = (rawAngleDeg: number, angularVelocityDegPerSec: number, nowMs: number) => {
      'worklet';
      const nextUnwrapped = workletUnwrapRadialAngle(unwrappedAngleShared.value, rawAngleDeg);
      unwrappedAngleShared.value = nextUnwrapped;

      if (reduceMotionShared.value) {
        lensAngleDeg.value = nextUnwrapped;
        return;
      }

      lensAngleDeg.value = withSpring(nextUnwrapped, DRAG_FOLLOW_SPRING);

      // Coalesce secondary tangential jelly springs (~32ms) directly on the UI thread.
      if (nowMs - lastJellyTimestampShared.value >= 32) {
        lastJellyTimestampShared.value = nowMs;
        const jelly = workletComputeJellyScale(angularVelocityDegPerSec, trackRadius);
        stretchTangent.value = withSpring(jelly.stretchTangent, { damping: 18, stiffness: 320, mass: 0.45 });
        squishRadial.value = withSpring(jelly.squishRadial, { damping: 18, stiffness: 320, mass: 0.45 });
      }
    };

    const settleToRestWorklet = (targetAngleDeg: number, targetSlotIndex: number, pulse: boolean): number => {
      'worklet';
      const snappedAngle = workletUnwrapRadialAngle(unwrappedAngleShared.value, targetAngleDeg);
      unwrappedAngleShared.value = snappedAngle;
      highlightedSlotShared.value = targetSlotIndex;

      if (reduceMotionShared.value) {
        lensAngleDeg.value = snappedAngle;
        lensProgress.value = 0;
        stretchTangent.value = 1;
        squishRadial.value = 1;
        return snappedAngle;
      }

      lensAngleDeg.value = withSpring(snappedAngle, PILL_SETTLE_SPRING);
      if (pulse) {
        lensProgress.value = withSequence(
          withTiming(0.65, { duration: 100 }),
          withSpring(0, LENS_INFLATE_SPRING),
        );
        stretchTangent.value = withSequence(
          withTiming(1.06, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
        squishRadial.value = withSequence(
          withTiming(0.96, { duration: 90 }),
          withSpring(1, PILL_SETTLE_SPRING),
        );
      } else {
        lensProgress.value = withSpring(0, LENS_INFLATE_SPRING);
        stretchTangent.value = withSpring(1, PILL_SETTLE_SPRING);
        squishRadial.value = withSpring(1, PILL_SETTLE_SPRING);
      }
      return snappedAngle;
    };

    const settleReleaseSlotWorklet = (
      absoluteX: number,
      absoluteY: number,
      localX: number,
      localY: number,
      wasScrubbing: boolean,
    ) => {
      'worklet';
      const { dx, dy } = resolveDeltaWorklet(absoluteX, absoluteY, localX, localY);
      const polar = workletComputePolarFromCenter(dx, dy);
      const zone = workletResolveTouchZone(polar.radius, size, wasScrubbing, ringWidth);
      const angles = slotAnglesShared.value;
      const isTfFlags = slotIsTimeframeShared.value;
      const releaseIdx = zone === 'ring' ? workletResolveNearestSlotIndex(polar.angleDeg, angles) : -1;

      const currentActiveIdx = activeSlotIndexShared.value;
      const currentActiveAngle = activeSlotAngleShared.value;
      let settledAngle = currentActiveAngle;

      if (releaseIdx >= 0 && releaseIdx < angles.length && isTfFlags[releaseIdx] === 1) {
        const changed = releaseIdx !== currentActiveIdx;
        settledAngle = settleToRestWorklet(angles[releaseIdx], releaseIdx, !wasScrubbing && changed);
      } else {
        settledAngle = settleToRestWorklet(currentActiveAngle, currentActiveIdx, false);
      }

      runOnJS(commitSlotSelectionJs)(releaseIdx, wasScrubbing, settledAngle);
    };

    const panGesture = Gesture.Pan()
      .minDistance(SCRUB_START_DISTANCE_PX)
      .shouldCancelWhenOutside(false)
      .onBegin((event) => {
        'worklet';
        const { dx, dy } = resolveDeltaWorklet(event.absoluteX, event.absoluteY, event.x, event.y);
        const polar = workletComputePolarFromCenter(dx, dy);
        const zone = workletResolveTouchZone(polar.radius, size, false, ringWidth);

        if (zone === 'outside' || zone === 'center') {
          dismissedOnBeginShared.value = true;
          isTouchingShared.value = false;
          isScrubbingShared.value = false;
          panActivatedShared.value = false;
          runOnJS(handleOutsideDismissJs)();
          return;
        }

        const landingIdx = workletResolveNearestSlotIndex(polar.angleDeg, slotAnglesShared.value);
        dismissedOnBeginShared.value = false;
        isTouchingShared.value = true;
        isScrubbingShared.value = false;
        panActivatedShared.value = false;
        cumulativeArcPxShared.value = 0;
        lastHapticArcPxShared.value = 0;
        lastMoveTimestampShared.value = Date.now();
        lastJellyTimestampShared.value = 0;
        lastHapticTimestampShared.value = 0;
        lastHoveredSlotShared.value = landingIdx;
        lastRawAngleShared.value = polar.angleDeg;
        highlightedSlotShared.value = landingIdx;

        runOnJS(handleRingTouchBeginJs)(
          event.absoluteX,
          event.absoluteY,
          event.x,
          event.y,
          landingIdx,
          polar.angleDeg,
        );
      })
      .onStart((event) => {
        'worklet';
        if (dismissedOnBeginShared.value || !isTouchingShared.value) {
          return;
        }
        panActivatedShared.value = true;
        const { dx, dy } = resolveDeltaWorklet(event.absoluteX, event.absoluteY, event.x, event.y);
        const polar = workletComputePolarFromCenter(dx, dy);
        const zone = workletResolveTouchZone(polar.radius, size, true, ringWidth);
        const hoveredIdx = zone === 'ring'
          ? workletResolveNearestSlotIndex(polar.angleDeg, slotAnglesShared.value)
          : lastHoveredSlotShared.value;
        const nowMs = Date.now();

        if (!isScrubbingShared.value) {
          isScrubbingShared.value = true;
          lastRawAngleShared.value = polar.angleDeg;
          lastMoveTimestampShared.value = nowMs;
          cumulativeArcPxShared.value = 0;
          lastHapticArcPxShared.value = 0;
          if (hoveredIdx >= 0) {
            lastHoveredSlotShared.value = hoveredIdx;
            highlightedSlotShared.value = hoveredIdx;
          }
          inflateLensWorklet();
          glideLensWorklet(polar.angleDeg, 0, nowMs);
          runOnJS(handleScrubEngageJs)(hoveredIdx >= 0 ? hoveredIdx : 0);
        }
      })
      .onUpdate((event) => {
        'worklet';
        if (dismissedOnBeginShared.value || !isTouchingShared.value) {
          return;
        }

        const { dx, dy } = resolveDeltaWorklet(event.absoluteX, event.absoluteY, event.x, event.y);
        const polar = workletComputePolarFromCenter(dx, dy);
        const zone = workletResolveTouchZone(polar.radius, size, true, ringWidth);

        if (zone !== 'ring') {
          lastHoveredSlotShared.value = -1;
          return;
        }

        const hoveredIdx = workletResolveNearestSlotIndex(polar.angleDeg, slotAnglesShared.value);
        highlightedSlotShared.value = hoveredIdx;

        const nowMs = Date.now();
        const prevMs = lastMoveTimestampShared.value > 0 ? lastMoveTimestampShared.value : nowMs - 8;
        const dtSec = Math.max(0.008, (nowMs - prevMs) / 1000);
        const deltaDeg = workletShortestAngleDelta(lastRawAngleShared.value, polar.angleDeg);
        const angularVel = deltaDeg / dtSec;

        lastRawAngleShared.value = polar.angleDeg;
        lastMoveTimestampShared.value = nowMs;
        cumulativeArcPxShared.value += Math.abs(deltaDeg) * (Math.PI / 180) * trackRadius;

        // 120Hz orbital follow + tangential liquid jelly directly on UI thread.
        glideLensWorklet(polar.angleDeg, angularVel, nowMs);

        // Cross to JS ONLY on discrete slot changes or Taptic glide stride thresholds.
        const slotChanged = hoveredIdx !== lastHoveredSlotShared.value;
        const glideStrideReached =
          cumulativeArcPxShared.value - lastHapticArcPxShared.value >= SMOOTH_GLIDE_STEP_PX &&
          nowMs - lastHapticTimestampShared.value >= SMOOTH_GLIDE_COOLDOWN_MS;

        if (slotChanged || glideStrideReached) {
          lastHoveredSlotShared.value = hoveredIdx;
          lastHapticArcPxShared.value = cumulativeArcPxShared.value;
          lastHapticTimestampShared.value = nowMs;
          runOnJS(handleScrubHapticStepJs)(hoveredIdx, cumulativeArcPxShared.value);
        }
      })
      .onEnd((event) => {
        'worklet';
        panActivatedShared.value = false;
        if (dismissedOnBeginShared.value) {
          dismissedOnBeginShared.value = false;
          isTouchingShared.value = false;
          isScrubbingShared.value = false;
          return;
        }
        isTouchingShared.value = false;
        isScrubbingShared.value = false;
        lastHoveredSlotShared.value = -1;
        settleReleaseSlotWorklet(event.absoluteX, event.absoluteY, event.x, event.y, true);
      })
      .onFinalize((_event, success) => {
        'worklet';
        if (!panActivatedShared.value) {
          return;
        }
        panActivatedShared.value = false;
        if (!success) {
          isTouchingShared.value = false;
          isScrubbingShared.value = false;
          lastHoveredSlotShared.value = -1;
          const settledAngle = settleToRestWorklet(
            activeSlotAngleShared.value,
            activeSlotIndexShared.value,
            false,
          );
          runOnJS(cancelScrubJs)(settledAngle);
        }
      });

    const tapGesture = Gesture.Tap()
      .maxDistance(SCRUB_START_DISTANCE_PX + 2)
      .maxDuration(10_000)
      .shouldCancelWhenOutside(false)
      .onEnd((event, success) => {
        'worklet';
        if (!success) {
          return;
        }
        if (dismissedOnBeginShared.value) {
          dismissedOnBeginShared.value = false;
          isTouchingShared.value = false;
          isScrubbingShared.value = false;
          return;
        }
        const wasScrubbing = isScrubbingShared.value;
        isTouchingShared.value = false;
        isScrubbingShared.value = false;
        lastHoveredSlotShared.value = -1;
        settleReleaseSlotWorklet(event.absoluteX, event.absoluteY, event.x, event.y, wasScrubbing);
      })
      .onFinalize((_event, success) => {
        'worklet';
        if (!success && !panActivatedShared.value && isTouchingShared.value) {
          isTouchingShared.value = false;
          isScrubbingShared.value = false;
          lastHoveredSlotShared.value = -1;
          if (dismissedOnBeginShared.value) {
            dismissedOnBeginShared.value = false;
            return;
          }
          const settledAngle = settleToRestWorklet(
            activeSlotAngleShared.value,
            activeSlotIndexShared.value,
            false,
          );
          runOnJS(cancelScrubJs)(settledAngle);
        }
      });

    return Gesture.Exclusive(panGesture, tapGesture);
  }, [
    activeSlotAngleShared,
    activeSlotIndexShared,
    cancelScrubJs,
    commitSlotSelectionJs,
    cumulativeArcPxShared,
    dialCenterXShared,
    dialCenterYShared,
    dismissedOnBeginShared,
    handleOutsideDismissJs,
    handleRingTouchBeginJs,
    handleScrubEngageJs,
    handleScrubHapticStepJs,
    hasMeasuredCenterShared,
    highlightedSlotShared,
    isScrubbingShared,
    isTouchingShared,
    lastHapticArcPxShared,
    lastHapticTimestampShared,
    lastHoveredSlotShared,
    lastJellyTimestampShared,
    lastMoveTimestampShared,
    lastRawAngleShared,
    lensAngleDeg,
    lensProgress,
    panActivatedShared,
    reduceMotionShared,
    ringWidth,
    size,
    slotAnglesShared,
    slotIsTimeframeShared,
    splitPaneScale,
    squishRadial,
    stretchTangent,
    trackRadius,
    unwrappedAngleShared,
  ]);

  // z1 unified Liquid Glass lens orbital transform (120Hz UI thread).
  const unifiedLensAnimatedStyle = useAnimatedStyle(() => {
    const rad = ((lensAngleDeg.value - 90) * Math.PI) / 180;
    const p = lensProgress.value;
    const orbitRadius = trackRadius + p * 1.5;
    const cx = center + Math.cos(rad) * orbitRadius;
    const cy = center + Math.sin(rad) * orbitRadius;
    return {
      transform: [
        { translateX: cx - IOS_RADIAL_LENS_WIDTH / 2 },
        { translateY: cy - IOS_RADIAL_LENS_HEIGHT / 2 },
        { rotate: `${lensAngleDeg.value}deg` },
        { scaleX: interpolate(p, [0, 1], [RESTING_SCALE_X, 1]) * stretchTangent.value },
        { scaleY: interpolate(p, [0, 1], [RESTING_SCALE_Y, 1]) * squishRadial.value },
      ],
    };
  });

  // Resting inset selection pill dissolves cleanly to 100% transparent crystal interior when lifted.
  const restingFillAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lensProgress.value, [0, 0.45, 1], [1, 0.2, 0]),
  }));

  // Crystal-clear overhanging droplet rim fades in seamlessly as droplet lifts (matches `IosLiquidGlassTabBar`).
  const dropletShellAnimatedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(lensProgress.value, [0, 0.18, 1], [0, 0.72, 1]),
  }));

  // Pure alpha-channel smooth circular hollow donut mask (1.0 on the 36pt ring, 0.0 inside the middle hole & outside).
  const hollowRingMaskElement = useMemo(
    () => (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: outerRadius,
          borderWidth: ringWidth,
          borderColor: '#000000',
          backgroundColor: 'transparent',
        }}
      />
    ),
    [outerRadius, ringWidth, size],
  );

  // Strictly iOS-only safeguard.
  if (!isIOS) {
    return null;
  }

  const glassColorScheme = isDark ? 'dark' : 'light';
  const bodyGradientId = `iosRadialRingBody-${glassColorScheme}`;
  const mode = resolveIosRadialGlassMode({
    platform: Platform.OS,
    visible,
    hasMaskedView: Boolean(NativeMaskedView),
    reduceTransparency: reduceTransparency || conserveMemory,
  });

  return (
    <GestureDetector gesture={composedGesture}>
      <View
        ref={dialRef}
        collapsable={false}
        onLayout={measureDialCenter}
        accessibilityLabel={timeframeMenuLabel}
        testID="ios-liquid-glass-radial-menu"
        style={[styles.root, { width: size, height: size, borderRadius: outerRadius }]}
      >
        {/* z0: Exact menubar frosted glass (`BlurView` 48/56 + `LinearGradient`) clipped strictly to
          a perfectly smooth, normal circular hollow 36pt ring via `RNCMaskedView` (no wavy edges,
          no middle layer, no circumference outline lines, no vertical divider ticks). */}
        {mode === 'masked-blur-ring' && NativeMaskedView ? (
          <NativeMaskedView
            pointerEvents="none"
            testID="ios-radial-masked-blur-ring"
            style={StyleSheet.absoluteFillObject}
            maskElement={hollowRingMaskElement}
          >
            {/* Single stable content host so RNCMaskedView never re-indexes its mask child when blurReady flips. */}
            <View pointerEvents="none" style={StyleSheet.absoluteFillObject}>
              {blurReady ? (
                <BlurView
                  tint={palette.blurTint}
                  intensity={palette.blurIntensity}
                  style={StyleSheet.absoluteFillObject}
                />
              ) : (
                <View
                  style={[
                    StyleSheet.absoluteFillObject,
                    { backgroundColor: palette.instantBackingBg },
                  ]}
                />
              )}
              <LinearGradient
                colors={[palette.bodyGradient[0], palette.bodyGradient[1]]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFillObject}
              />
            </View>
          </NativeMaskedView>
        ) : (
          <Svg
            pointerEvents="none"
            testID={
              mode === 'reduced-transparency'
                ? 'ios-radial-reduced-transparency'
                : mode === 'instant-backing'
                  ? 'ios-radial-instant-backing'
                  : 'ios-radial-hollow-ring'
            }
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            style={styles.hollowRingSvg}
          >
            <Defs>
              <SvgLinearGradient id={bodyGradientId} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={palette.ringFallbackGradient[0]} />
                <Stop offset="1" stopColor={palette.ringFallbackGradient[1]} />
              </SvgLinearGradient>
            </Defs>

            {/* Hollow 36pt ring body only — zero pixels painted in the center aperture */}
            <Circle
              cx={center}
              cy={center}
              r={trackRadius}
              stroke={
                mode === 'reduced-transparency'
                  ? palette.reducedTransparencyBg
                  : mode === 'instant-backing'
                    ? palette.instantBackingBg
                    : `url(#${bodyGradientId})`
              }
              strokeWidth={ringWidth}
              fill="none"
            />
          </Svg>
        )}

        {/* z1 & z2: Mount the gliding glass lens and 15 animated radial slots (45 useAnimatedStyle
          worklets + 30 icon slots) only while visible; when hidden only the lightweight static
          instant-backing SVG ring remains mounted for instant frame-0 showNow() reveal. */}
        {visible ? (
          <>
            <Animated.View
              pointerEvents="none"
              testID="ios-radial-liquid-glass-lens"
              style={[styles.lensContainer, unifiedLensAnimatedStyle]}
            >
              <Animated.View
                style={[
                  styles.restingPillFill,
                  { backgroundColor: palette.activePillBg },
                  restingFillAnimatedStyle,
                ]}
              />
              <Animated.View
                style={[
                  styles.dropletShell,
                  {
                    borderWidth: 0.75,
                    borderColor: palette.lensEdgeBorder,
                  },
                  dropletShellAnimatedStyle,
                ]}
              />
            </Animated.View>

            <View pointerEvents="none" style={styles.slotsHost}>
              {unifiedSlots.map((slot) => (
                <RadialSlotView
                  key={slot.key}
                  slot={slot}
                  menuSize={size}
                  trackRadius={trackRadius}
                  mutedColor={mutedColor}
                  activeColor={activeColor}
                  isDark={isDark}
                  lensAngleDeg={lensAngleDeg}
                  lensProgress={lensProgress}
                  highlightedSlotShared={highlightedSlotShared}
                />
              ))}
            </View>
          </>
        ) : null}
      </View>
    </GestureDetector>
  );
});

IosLiquidGlassRadialMenu.displayName = 'IosLiquidGlassRadialMenu';
