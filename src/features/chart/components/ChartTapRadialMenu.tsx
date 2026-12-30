// =============================================================================
// FILE: ChartTapRadialMenu.tsx
//
// The round "radial" menu that opens where the user taps on the chart, like in the MetaTrader 5
// (MT5) app. It is a colored ring centered on the tap point:
// - On the right part of the ring: the timeframes M1, M5, M15, M30, H1, H4, D1, W1, MN. (M1 =
//   1-minute candles, H1 = 1-hour candles, D1 = daily, W1 = weekly, MN = monthly.)
// - On the left part: icons for Tile windows (split chart), Objects, Drawing tools, Chart options,
//   Select symbol and Indicators.
// Tapping a timeframe or icon runs the matching action; tapping outside the ring or in its empty
// middle closes the menu. The user can also drag the menu around by its ring. The menu opens with
// a short "grow and turn" animation copied from MT5. To open fast, the native Chart screen keeps
// this menu always mounted and only hides it (see-through, not touchable) between taps, so each
// open costs no new layout work. Main pieces, in order: sizes and animation constants, the
// timeframe list, position helpers, styles, the component (position state, open animation, drag
// handling, the ring and its items), and the memo wrapper that is exported.
// =============================================================================

// Imports: the fast button, icons, React, React Native animation and touch tools, the custom chart
// icons for the ring, and translations.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import React from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Reanimated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import {
  TvRadialIndicators,
  TvFx,
  TvRadialPencil,
  TvTileWindows,
} from './ChartToolbarIcons';
import { IosLiquidGlassRadialMenu, type IosRadialOpenSession } from './IosLiquidGlassRadialMenu';
import { useTranslation } from '../../../i18n/useTranslation';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { registerInteractionLifecycleHandler } from '../../../utils/interactionLifecycle';
import { isAndroidWorkletsTeardownSafe } from '../../../utils/workletsTeardownSafety';

/**
 * The tap point on the chart (x, y in screen points) and, when known, the price at that point.
 */
export type ChartTapMenuAnchor = {
  x: number;
  y: number;
  price?: number | null;
  time?: number | null;
};

/**
 * Size of the chart area the menu must stay inside.
 */
export type ChartTapMenuBounds = {
  width: number;
  height: number;
};

/**
 * What the chart screen can ask the menu to do directly, without waiting for a redraw.
 */
export type ChartTapRadialMenuHandle = {
  /**
   * Hides the open ring on the native side in this same touch, before any redraw. Returns true
   * when it was open; false when it was already closed or already hidden this way.
   */
  hideNow: () => boolean;

  /**
   * Shows the ring at this tap point on the native side and starts its opening animation in this
   * same touch, before the chart screen redraws for the open. Returns false when the chart screen
   * already has the menu open.
   */
  showNow: (anchor: ChartTapMenuAnchor) => boolean;
};

// Props: the tap point, shown or hidden, the chart area size, the current timeframe, colors,
// theme, one callback for closing and for each menu choice, and a ref for hideNow.
type ChartTapRadialMenuProps = {
  ref?: React.Ref<ChartTapRadialMenuHandle>;
  anchor: ChartTapMenuAnchor | null;
  visible: boolean;
  bounds: ChartTapMenuBounds;
  activeTimeframe: string;
  accentColor: string;
  mutedColor: string;
  isDark: boolean;
  onDismiss: () => void;
  onSelectTimeframe: (timeframe: string) => void;
  onOpenChartWindows: () => void;
  onOpenObjects?: () => void;
  onOpenDrawingTools: () => void;
  onOpenIndicators: () => void;

  onOpenSymbolPicker: () => void;
  onOpenScaleControls: () => void;
};

// Ring size: the whole menu is 224 points wide and the colored ring is 36 points thick.
// Keep the visible ring compact without shrinking its touch targets; the
// separate hitSlop values below preserve comfortable taps on every option.
const CHART_TAP_MENU_SIZE = 224;
const CHART_TAP_RING_WIDTH = 36;
const CHART_TAP_TIMEFRAME_HEIGHT = 30;

// Distance from the center to the middle of the ring. Timeframes and icons sit on this circle.
const CHART_TAP_OUTER_ITEM_RADIUS = CHART_TAP_MENU_SIZE / 2 - CHART_TAP_RING_WIDTH / 2;
const CHART_TAP_ACTION_RADIUS = CHART_TAP_OUTER_ITEM_RADIUS;

// Keep at least this much space between the menu and the edge of the chart area.
const CHART_TAP_MENU_PADDING = 10;

// Right after opening, ignore "close" taps for this short time (see the backdrop tap handler).
const CHART_TAP_MENU_DISMISS_GRACE_MS = 32;

// Open animation: lasts 165 ms, starts at half size and turned back by 90 degrees.
const CHART_TAP_MENU_OPEN_DURATION_MS = 165;
const CHART_TAP_MENU_OPEN_SCALE_FROM = 0.5;
const CHART_TAP_MENU_OPEN_ROTATION_FROM_DEG = -90;

// Points in time (ms) where the size of the menu was measured on MT5 during its opening.
// These sampled stops reproduce the measured MT5 grow-and-turn entrance.
// One native progress value keeps scale and rotation perfectly synchronized.
const CHART_TAP_MENU_OPEN_SCALE_TIMESTAMPS_MS = [
  0,
  16,
  33,
  50,
  67,
  84,
  100,
  115,
  CHART_TAP_MENU_OPEN_DURATION_MS,
];

// The same points as a share of the whole animation (0 = start, 1 = end).
const CHART_TAP_MENU_OPEN_SCALE_PROGRESS_STOPS = CHART_TAP_MENU_OPEN_SCALE_TIMESTAMPS_MS.map(
  (timestampMs) => timestampMs / CHART_TAP_MENU_OPEN_DURATION_MS,
);

// The menu size at each of those points: from half size up to full size.
const CHART_TAP_MENU_OPEN_SCALE_STOPS = [
  CHART_TAP_MENU_OPEN_SCALE_FROM,
  0.6,
  0.7,
  0.79,
  0.875,
  0.94,
  0.985,
  1,
  1,
];

// Points in time (ms) where the turn of the menu was measured on MT5.
const CHART_TAP_MENU_OPEN_ROTATION_TIMESTAMPS_MS = [
  0,
  16,
  33,
  50,
  67,
  84,
  100,
  116,
  133,
  CHART_TAP_MENU_OPEN_DURATION_MS,
];

// The same points as a share of the whole animation.
const CHART_TAP_MENU_OPEN_ROTATION_PROGRESS_STOPS = CHART_TAP_MENU_OPEN_ROTATION_TIMESTAMPS_MS.map(
  (timestampMs) => timestampMs / CHART_TAP_MENU_OPEN_DURATION_MS,
);

// The turn angle at each point: from 90 degrees back to straight.
const CHART_TAP_MENU_OPEN_ROTATION_STOPS = [
  `${CHART_TAP_MENU_OPEN_ROTATION_FROM_DEG}deg`,
  '-51deg',
  '-40deg',
  '-30deg',
  '-23deg',
  '-16deg',
  '-10deg',
  '-6deg',
  '-2deg',
  '0deg',
];

// Extra touch area around icons and around timeframe labels.
// Large enough for fingers on the ring, but not so large that neighbors collide.
const CHART_TAP_ACTION_HIT_SLOP = { top: 14, bottom: 14, left: 14, right: 14 } as const;
const CHART_TAP_TIMEFRAME_HIT_SLOP = { top: 12, bottom: 12, left: 10, right: 10 } as const;

// The finger must move more than 12 points before the menu treats it as a drag. Smaller moves stay
// normal taps.
// Drag claim must stay looser than a normal tap — capture:true used to steal
// Android presses from timeframe labels before onPress could fire.
const CHART_TAP_MENU_DRAG_CLAIM_PX = 12;

// The timeframes on the ring: name, angle (degrees, clockwise from the top) and label width. They
// run from the upper left (M1) around the right side to the lower left (MN).
const TIMEFRAME_ITEMS: Array<{ key: string; angle: number; width: number }> = [
  { key: 'M1', angle: 312, width: 38 },
  { key: 'M5', angle: 336, width: 38 },
  { key: 'M15', angle: 0, width: 48 },
  { key: 'M30', angle: 24, width: 48 },
  { key: 'H1', angle: 48, width: 38 },
  { key: 'H4', angle: 72, width: 38 },
  { key: 'D1', angle: 96, width: 38 },
  { key: 'W1', angle: 120, width: 38 },
  { key: 'MN', angle: 144, width: 40 },
];

// Keeps a number between a lowest and a highest value.
/**
 * Helper to restrict a value within a given min and max range.
 */
const clampValue = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

// Moves the menu center inward when a tap is too close to an edge, so the whole ring stays
// visible. If the chart is smaller than the menu, the center sticks to the first allowed position.
/**
 * Ensures the radial menu does not render partially off-screen by clamping its center
 * position relative to the container boundaries and its padding.
 */
const clampMenuCenter = (value: number, containerSize: number) =>
  clampValue(
    value,
    CHART_TAP_MENU_PADDING + CHART_TAP_MENU_SIZE / 2,
    Math.max(
      CHART_TAP_MENU_PADDING + CHART_TAP_MENU_SIZE / 2,
      containerSize - CHART_TAP_MENU_SIZE / 2 - CHART_TAP_MENU_PADDING,
    ),
  );

// Works out where to place an item on the ring from its angle and distance from the center.
/**
 * Calculates the absolute (left, top) pixel position of a radial menu item
 * given its angle and distance (radius) from the center.
 */
const getRadialItemPosition = (
  angleFromTop: number,
  radius: number,
  itemWidth: number,
  itemHeight: number = itemWidth,
) => {
  // Turn "degrees from the top" into the angle math uses (radians, counted from the right).
  const radians = ((angleFromTop - 90) * Math.PI) / 180;
  const center = CHART_TAP_MENU_SIZE / 2;

  // Top left corner of the item, so that the item's middle lands on the ring.
  return {
    left: center + Math.cos(radians) * radius - itemWidth / 2,
    top: center + Math.sin(radians) * radius - itemHeight / 2,
  };
};

// Turns each timeframe label along the ring, but flips it when it would be upside down.
/**
 * Numeric rotation angle (degrees) for text items on the radial ring so they remain readable.
 */
const getRadialTextRotationDeg = (angleFromTop: number): number => {
  // Use angles between -180 and 180 degrees, then flip anything beyond 90 degrees either way.
  let rotation = angleFromTop <= 180 ? angleFromTop : angleFromTop - 360;
  if (rotation > 90) {
    rotation -= 180;
  }

  if (rotation < -90) {
    rotation += 180;
  }

  return rotation;
};

/**
 * Calculates the proper rotation angle string for text items on the radial ring
 * so they remain readable (not upside-down).
 */
const getRadialTextRotation = (angleFromTop: number) => `${getRadialTextRotationDeg(angleFromTop)}deg`;

/**
 * Geometry and callback descriptor for one interactive slot on the radial ring.
 */
export type RadialSlotPressTarget = Readonly<{
  key: string;
  angle: number;
  left: number;
  top: number;
  width: number;
  height: number;
  rotationDeg?: number;
  onPress: () => void;
}>;

/**
 * Resolves overlapping rectangular hitSlop touches on the circular ring to the
 * mathematically closest ring slot (exact angular Voronoi partition).
 * Prevents a later-rendered sibling (such as Select Symbol at 200deg) from
 * stealing taps intended for an adjacent icon (such as Chart Options at 228deg).
 */
export function resolveRadialNearestSlotOnPress(
  event: any,
  pressedSlot: RadialSlotPressTarget,
  allSlots: readonly RadialSlotPressTarget[],
): RadialSlotPressTarget {
  const nativeEvent = event?.nativeEvent;
  const locX = nativeEvent?.locationX;
  const locY = nativeEvent?.locationY;
  if (
    typeof locX !== 'number' ||
    typeof locY !== 'number' ||
    !Number.isFinite(locX) ||
    !Number.isFinite(locY) ||
    allSlots.length === 0
  ) {
    return pressedSlot;
  }

  // Ignore synthetic (0, 0) accessibility or programmatic press events without pointer coordinates.
  const pageX = nativeEvent?.pageX;
  const pageY = nativeEvent?.pageY;
  if (
    locX === 0 &&
    locY === 0 &&
    (!Number.isFinite(pageX) || pageX === 0) &&
    (!Number.isFinite(pageY) || pageY === 0)
  ) {
    return pressedSlot;
  }

  // Map local touch coordinates (including negative hitSlop offsets and rotated timeframe boxes)
  // back into the 224x224 radial menu coordinate frame.
  const itemCenterX = pressedSlot.left + pressedSlot.width / 2;
  const itemCenterY = pressedSlot.top + pressedSlot.height / 2;
  const lx = locX - pressedSlot.width / 2;
  const ly = locY - pressedSlot.height / 2;
  const rotRad = ((pressedSlot.rotationDeg ?? 0) * Math.PI) / 180;
  const cosR = rotRad === 0 ? 1 : Math.cos(rotRad);
  const sinR = rotRad === 0 ? 0 : Math.sin(rotRad);
  const menuX = itemCenterX + lx * cosR - ly * sinR;
  const menuY = itemCenterY + lx * sinR + ly * cosR;

  // Verify the reconstructed point lies in the ring + hitSlop band around center (112, 112).
  const center = CHART_TAP_MENU_SIZE / 2;
  const distFromCenter = Math.hypot(menuX - center, menuY - center);
  if (distFromCenter < 32 || distFromCenter > center + 36) {
    return pressedSlot;
  }

  // All ring slots share the same track radius, so minimum Euclidean distance to slot center
  // is identical to minimum angular distance around the 360-degree ring.
  let bestSlot = pressedSlot;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < allSlots.length; i += 1) {
    const candidate = allSlots[i];
    const cx = candidate.left + candidate.width / 2;
    const cy = candidate.top + candidate.height / 2;
    const ddx = menuX - cx;
    const ddy = menuY - cy;
    const distSq = ddx * ddx + ddy * ddy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestSlot = candidate;
    }
  }
  return bestSlot;
}

// Builds the menu styles. Only the shadow strength depends on dark or light mode.
const createStyles = (isDark: boolean) =>
  StyleSheet.create({
    // Full-size layer over the chart that holds the menu, drawn above the chart.
    layer: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 40,
      elevation: 120,
    },

    // Hidden layer: fully see-through (it stays mounted, see the file note).
    // Elevation is also dropped to 0 while hidden so the retained invisible
    // layer cannot keep an Android shadow pass alive on the RenderThread.
    layerHidden: {
      opacity: 0,
      elevation: 0,
    },

    // The square box of the menu. Its top and left are set from the tap point.
    menu: {
      position: 'absolute',
      top: 0,
      left: 0,
      width: CHART_TAP_MENU_SIZE,
      height: CHART_TAP_MENU_SIZE,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 41,
      elevation: 121,
      backgroundColor: 'transparent',
    },

    // The part that grows and turns during the opening animation.
    menuContent: {
      width: CHART_TAP_MENU_SIZE,
      height: CHART_TAP_MENU_SIZE,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'transparent',
    },

    // The colored ring: a circle with a thick border and an empty middle.
    ring: {
      position: 'absolute',
      width: CHART_TAP_MENU_SIZE,
      height: CHART_TAP_MENU_SIZE,
      borderRadius: CHART_TAP_MENU_SIZE / 2,
      borderWidth: CHART_TAP_RING_WIDTH,
      backgroundColor: 'transparent',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.42 : 0.16,
      shadowOffset: { width: 0, height: 3 },
      shadowRadius: isDark ? 10 : 8,
    },

    // One timeframe label box on the ring.
    timeframeItem: {
      position: 'absolute',
      height: CHART_TAP_TIMEFRAME_HEIGHT,
      alignItems: 'center',
      justifyContent: 'center',

      // Above the ring + inner dismiss so TF taps never fall into a dead zone.
      zIndex: 24,
      elevation: 16,
    },

    // Theme-contrasted timeframe text so it reads clearly on the app-colored ring.
    timeframeText: {
      color: isDark ? '#FFFFFF' : '#111827',
      fontSize: FONT_SIZE.md,
      lineHeight: 14,
      fontWeight: FONT_WEIGHT.regular,
      letterSpacing: 0,
      opacity: 0.82,
      textAlign: 'center',
      includeFontPadding: false,
      textAlignVertical: 'center',
      minWidth: '100%',
      textShadowColor: isDark ? 'rgba(0,0,0,0.18)' : 'transparent',
      textShadowOffset: { width: 0, height: 1 },
      textShadowRadius: isDark ? 1 : 0,

      // Text must not compete for the press responder.
      pointerEvents: 'none',
    },

    // The current timeframe is emphasized at full opacity and bolder weight.
    timeframeTextActive: {
      opacity: 1,
      fontWeight: FONT_WEIGHT.regular,
    },

    // One icon box on the ring.
    actionItem: {
      position: 'absolute',
      width: 30,
      height: 30,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 22,
      elevation: 14,
    },

    // A big round app-themed button style for the middle of the ring, with its label style below.
    centerAction: {
      position: 'absolute',
      width: 66,
      height: 66,
      borderRadius: 33,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? '#1E1E1E' : '#F2F4F8',
      borderWidth: 2,
      borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.14)',
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.26 : 0.18,
      shadowOffset: { width: 0, height: 8 },
      shadowRadius: 18,
      elevation: 18,
      gap: 1,
    },

    centerActionLabel: {
      color: isDark ? '#FFFFFF' : '#111827',
      fontSize: FONT_SIZE.micro,
      fontWeight: FONT_WEIGHT.medium,
      letterSpacing: 0.4,
    },

    // The empty middle of the ring. Tapping it closes the menu.
    innerDismissArea: {
      position: 'absolute',
      width: CHART_TAP_MENU_SIZE - CHART_TAP_RING_WIDTH * 2,
      height: CHART_TAP_MENU_SIZE - CHART_TAP_RING_WIDTH * 2,
      top: CHART_TAP_RING_WIDTH,
      left: CHART_TAP_RING_WIDTH,
      borderRadius: (CHART_TAP_MENU_SIZE - CHART_TAP_RING_WIDTH * 2) / 2,
      backgroundColor: 'transparent',

      // Below timeframe / action items so their presses still win on overlap.
      zIndex: 1,
    },
  });

// Build both style sets once when the app loads, not on every redraw.
const DARK_RADIAL_STYLES = createStyles(true);
const LIGHT_RADIAL_STYLES = createStyles(false);

type ChartTapRadialMenuReanimatedDrag = Readonly<{
  androidDragGesture: ReturnType<typeof Gesture.Pan>;
  menuDragAnimatedStyle: ReturnType<typeof useAnimatedStyle>;
  syncBasePosition: (left: number, top: number) => void;
  resetDragOffset: () => void;
}>;

// The radial menu itself. It is exported at the end of the file wrapped in memo.
/**
 * Renders an MT5-style interactive radial menu at a specific tap location on the chart.
 * This menu allows quick access to timeframes, drawing tools, objects, and settings.
 */
function ChartTapRadialMenuComponent(props: ChartTapRadialMenuProps) {
  // Legacy Android builds (`< 103`) run `react-native-worklets@0.13.0`, whose
  // `RetainingSerializableStore::~RetainingSerializableStore` can SIGSEGV/SIGBUS
  // during ART GC / teardown (`RTX5-MOBILE-B` / `RTX5-MOBILE-35`). Skip
  // allocating 8 Frame-0 Reanimated shared values on those binaries while keeping
  // the RN Animated native-driver MT5 open animation intact.
  if (Platform.OS === 'android' && !isAndroidWorkletsTeardownSafe()) {
    return <ChartTapRadialMenuInner {...props} reanimatedDrag={null} />;
  }
  return <ChartTapRadialMenuWithReanimatedDrag {...props} />;
}

function ChartTapRadialMenuWithReanimatedDrag(props: ChartTapRadialMenuProps) {
  const isIOS = Platform.OS === 'ios';
  const containerWidth = props.bounds.width;
  const containerHeight = props.bounds.height;

  // UI-thread Reanimated shared values driving Android drag-to-reposition at 60/120fps without JS bridge chatter.
  const dragTranslateX = useSharedValue(0);
  const dragTranslateY = useSharedValue(0);
  const dragOffsetX = useSharedValue(0);
  const dragOffsetY = useSharedValue(0);
  const baseLeftShared = useSharedValue(0);
  const baseTopShared = useSharedValue(0);
  const containerWidthShared = useSharedValue(containerWidth);
  const containerHeightShared = useSharedValue(containerHeight);

  React.useLayoutEffect(() => {
    containerWidthShared.value = containerWidth;
    containerHeightShared.value = containerHeight;
  }, [containerHeight, containerHeightShared, containerWidth, containerWidthShared]);

  const syncBasePosition = React.useCallback((left: number, top: number) => {
    baseLeftShared.value = left;
    baseTopShared.value = top;
  }, [baseLeftShared, baseTopShared]);

  const resetDragOffset = React.useCallback(() => {
    dragTranslateX.value = 0;
    dragTranslateY.value = 0;
    dragOffsetX.value = 0;
    dragOffsetY.value = 0;
  }, [dragOffsetX, dragOffsetY, dragTranslateX, dragTranslateY]);

  // UI-thread RNGH pan gesture for dragging the menu by its ring on Android/Web.
  // Requires 12px travel before activating so taps on timeframe labels and action icons stay untouched.
  const androidDragGesture = React.useMemo(
    () =>
      Gesture.Pan()
        .enabled(!isIOS)
        .minDistance(CHART_TAP_MENU_DRAG_CLAIM_PX)
        .onUpdate((event) => {
          'worklet';
          const cw = containerWidthShared.value;
          const ch = containerHeightShared.value;
          const minRequired = CHART_TAP_MENU_SIZE + CHART_TAP_MENU_PADDING * 2;
          const fitsWidth = !(cw > 0 && cw < minRequired);
          const fitsHeight = !(ch > 0 && ch < minRequired);

          const rawLeft = baseLeftShared.value + dragOffsetX.value + event.translationX;
          const rawTop = baseTopShared.value + dragOffsetY.value + event.translationY;

          const maxLeft = Math.max(CHART_TAP_MENU_PADDING, cw - CHART_TAP_MENU_SIZE - CHART_TAP_MENU_PADDING);
          const maxTop = Math.max(CHART_TAP_MENU_PADDING, ch - CHART_TAP_MENU_SIZE - CHART_TAP_MENU_PADDING);

          const clampedLeft = fitsWidth
            ? Math.round(Math.min(Math.max(rawLeft, CHART_TAP_MENU_PADDING), maxLeft))
            : Math.round(cw / 2 - CHART_TAP_MENU_SIZE / 2);
          const clampedTop = fitsHeight
            ? Math.round(Math.min(Math.max(rawTop, CHART_TAP_MENU_PADDING), maxTop))
            : Math.round(ch / 2 - CHART_TAP_MENU_SIZE / 2);

          dragTranslateX.value = clampedLeft - baseLeftShared.value;
          dragTranslateY.value = clampedTop - baseTopShared.value;
        })
        .onEnd(() => {
          'worklet';
          dragOffsetX.value = dragTranslateX.value;
          dragOffsetY.value = dragTranslateY.value;
        })
        .onFinalize((_event, success) => {
          'worklet';
          if (!success) {
            dragOffsetX.value = dragTranslateX.value;
            dragOffsetY.value = dragTranslateY.value;
          }
        }),
    [
      baseLeftShared,
      baseTopShared,
      containerHeightShared,
      containerWidthShared,
      dragOffsetX,
      dragOffsetY,
      dragTranslateX,
      dragTranslateY,
      isIOS,
    ],
  );

  const minContainerBound = Math.min(
    containerWidth > 0 ? containerWidth : Number.POSITIVE_INFINITY,
    containerHeight > 0 ? containerHeight : Number.POSITIVE_INFINITY,
  );
  const splitPaneScale = minContainerBound < CHART_TAP_MENU_SIZE + CHART_TAP_MENU_PADDING * 2
    ? Math.max(0.55, (minContainerBound - CHART_TAP_MENU_PADDING * 2) / CHART_TAP_MENU_SIZE)
    : 1;

  // UI-thread Reanimated transform combining Android drag-to-reposition offset and split-pane scale.
  const menuDragAnimatedStyle = useAnimatedStyle(() => ({
    transform: splitPaneScale < 1
      ? [
          { translateX: dragTranslateX.value },
          { translateY: dragTranslateY.value },
          { scale: splitPaneScale },
        ]
      : [
          { translateX: dragTranslateX.value },
          { translateY: dragTranslateY.value },
        ],
  }), [splitPaneScale]);

  const reanimatedDrag = React.useMemo<ChartTapRadialMenuReanimatedDrag>(() => ({
    androidDragGesture,
    menuDragAnimatedStyle,
    syncBasePosition,
    resetDragOffset,
  }), [androidDragGesture, menuDragAnimatedStyle, resetDragOffset, syncBasePosition]);

  return <ChartTapRadialMenuInner {...props} reanimatedDrag={reanimatedDrag} />;
}

function ChartTapRadialMenuInner({
  ref,
  anchor,
  visible: visibleProp,
  bounds,
  activeTimeframe,
  accentColor,
  mutedColor,
  isDark,
  onDismiss,
  onSelectTimeframe,
  onOpenChartWindows,
  onOpenDrawingTools,
  onOpenIndicators,
  onOpenSymbolPicker,
  onOpenScaleControls,
  reanimatedDrag,
}: ChartTapRadialMenuProps & { reanimatedDrag: ChartTapRadialMenuReanimatedDrag | null }) {
  // Function that translates texts into the user's language.
  const { t } = useTranslation();

  // Pick the dark or light styles and read the chart area size.
  const isIOS = Platform.OS === 'ios';
  const styles = isDark ? DARK_RADIAL_STYLES : LIGHT_RADIAL_STYLES;
  const containerWidth = bounds.width;
  const containerHeight = bounds.height;

  // The component stays mounted while hidden. Until a real tap anchor arrives,
  // keep that retained native layer at a harmless center fallback.
  const anchorX = anchor?.x ?? containerWidth / 2;
  const anchorY = anchor?.y ?? containerHeight / 2;

  // Translated word used in screen reader labels.
  const timeframeMenuLabel = t('Timeframes');

  // The open whose ring hideNow already hid on the native side. Drawing the layer as closed for
  // that same open keeps React in step with the native view until the chart screen closes the
  // menu itself. A new tap is a new anchor object, so it shows the menu again.
  const [nativeHiddenAnchor, setNativeHiddenAnchor] = React.useState<ChartTapMenuAnchor | null>(null);

  // Shown = the chart screen says open, and hideNow has not already hidden this same open.
  const visible = visibleProp && anchor !== nativeHiddenAnchor;

  // Timeframe label turns are only needed once the menu has opened at least
  // once. Before the first open the items stay mounted (so the native layer
  // is still reused instantly) but skip their rotate transforms, which avoids
  // a burst of native transform work during the chart's first mount.
  const [hasOpenedOnce, setHasOpenedOnce] = React.useState(visible);
  if (visible && !hasOpenedOnce) {
    setHasOpenedOnce(true);
  }
  const applyItemTransforms = visible || hasOpenedOnce;

  // Link to the full-size layer, so hideNow can hide it directly.
  const layerRef = React.useRef<View>(null);

  // The open the chart screen still has (null while closed), read by hideNow.
  const parentOpenAnchorRef = React.useRef<ChartTapMenuAnchor | null>(null);
  parentOpenAnchorRef.current = visibleProp ? anchor : null;

  // True while hideNow has hidden the native layer and React may still have it drawn as open.
  const nativeLayerHiddenRef = React.useRef(false);

  // The open that showNow already put on screen, so the opening effect does not restart it.
  const nativeOpenedAnchorRef = React.useRef<ChartTapMenuAnchor | null>(null);

  // Per-open geometry session read synchronously by the iOS Liquid Glass dial so rapid
  // double-taps never reuse a stale window center or accidentally trigger clamped ring slots.
  const iosOpenSessionRef = React.useRef<IosRadialOpenSession>({
    openId: 0,
    openedAtMs: 0,
    anchorOffsetX: 0,
    anchorOffsetY: 0,
  });

  const recordIosOpenSession = React.useCallback(
    (tapX: number, tapY: number, menuLeft: number, menuTop: number) => {
      iosOpenSessionRef.current = {
        openId: iosOpenSessionRef.current.openId + 1,
        openedAtMs: Date.now(),
        anchorOffsetX: tapX - (menuLeft + CHART_TAP_MENU_SIZE / 2),
        anchorOffsetY: tapY - (menuTop + CHART_TAP_MENU_SIZE / 2),
      };
    },
    [],
  );

  const resetIosOpenSession = React.useCallback(() => {
    iosOpenSessionRef.current = {
      openId: iosOpenSessionRef.current.openId + 1,
      openedAtMs: 0,
      anchorOffsetX: 0,
      anchorOffsetY: 0,
    };
  }, []);

  // Turns a wanted center point into the menu's top left corner, kept inside the chart area.
  // useCallback = keeps the same function between redraws so children do not redraw for nothing.
  const resolveMenuPosition = React.useCallback(
    (centerX: number, centerY: number) => {
      const clampedCenterX = clampMenuCenter(centerX, containerWidth);
      const clampedCenterY = clampMenuCenter(centerY, containerHeight);
      const minRequired = CHART_TAP_MENU_SIZE + CHART_TAP_MENU_PADDING * 2;
      const fitsWidth = !(containerWidth > 0 && containerWidth < minRequired);
      const fitsHeight = !(containerHeight > 0 && containerHeight < minRequired);

      if (!fitsWidth || !fitsHeight) {
        return {
          left: fitsWidth
            ? Math.round(clampedCenterX - CHART_TAP_MENU_SIZE / 2)
            : Math.round(containerWidth / 2 - CHART_TAP_MENU_SIZE / 2),
          top: fitsHeight
            ? Math.round(clampedCenterY - CHART_TAP_MENU_SIZE / 2)
            : Math.round(containerHeight / 2 - CHART_TAP_MENU_SIZE / 2),
        };
      }

      return {
        left: Math.round(clampedCenterX - CHART_TAP_MENU_SIZE / 2),
        top: Math.round(clampedCenterY - CHART_TAP_MENU_SIZE / 2),
      };
    },
    [containerHeight, containerWidth],
  );

  // Menu position for the current tap point.
  const computeAnchorPosition = React.useCallback(() => (
    resolveMenuPosition(anchorX, anchorY)
  ), [anchorX, anchorY, resolveMenuPosition]);

  // Where the menu is now (changes on open and after a drag). useState = a value the screen
  // remembers; changing it redraws the screen.
  const [menuPosition, setMenuPosition] = React.useState(computeAnchorPosition);

  // Link to the menu view, so a drag can move it directly without a redraw. useRef = a box that
  // keeps a value between redraws without causing a redraw.
  const menuViewRef = React.useRef<View>(null);

  // Latest anchor base position.
  const menuPositionRef = React.useRef(menuPosition);

  const resetDragOffset = React.useCallback(() => {
    reanimatedDrag?.resetDragOffset();
  }, [reanimatedDrag]);

  React.useLayoutEffect(() => {
    reanimatedDrag?.syncBasePosition(menuPositionRef.current.left, menuPositionRef.current.top);
  }, [reanimatedDrag]);

  // Time from which a backdrop tap may close the menu.
  const dismissReadyAtRef = React.useRef(Date.now() + CHART_TAP_MENU_DISMISS_GRACE_MS);

  // The tap point the menu was last placed for ("hidden" while closed).
  // Track the retained layer's real open cycle separately from ordinary parent
  // renders, and make delayed work cancellable when a newer tap opens it again.
  const lastAnchorKeyRef = React.useRef('hidden');

  // Whether the menu was already open, so we can tell a new open from a normal redraw.
  const wasVisibleRef = React.useRef(false);

  // Waiting frame jobs that can be cancelled: one saves the drag position, one resets the
  // animation.
  const syncFrameRef = React.useRef<number | null>(null);
  const hiddenResetFrameRef = React.useRef<number | null>(null);

  // Animation value for the opening: goes from 0 (start) to 1 (fully open).
  const entranceProgress = React.useRef(new Animated.Value(0)).current;

  // Size of the menu during the opening, taken from the measured MT5 size points. useMemo =
  // remembers a calculated value and only recalculates when the listed inputs change.
  const entranceScale = React.useMemo(
    () => entranceProgress.interpolate({
      inputRange: CHART_TAP_MENU_OPEN_SCALE_PROGRESS_STOPS,
      outputRange: CHART_TAP_MENU_OPEN_SCALE_STOPS,
    }),
    [entranceProgress],
  );

  // Turn angle of the menu during the opening, taken from the measured MT5 angle points.
  const entranceRotation = React.useMemo(
    () => entranceProgress.interpolate({
      inputRange: CHART_TAP_MENU_OPEN_ROTATION_PROGRESS_STOPS,
      outputRange: CHART_TAP_MENU_OPEN_ROTATION_STOPS,
    }),
    [entranceProgress],
  );

  // Plays the opening animation. It runs on the native side (useNativeDriver), so it stays smooth
  // even when the JavaScript thread is busy with the chart.
  const startEntranceAnimation = React.useCallback(() => {
    Animated.timing(entranceProgress, {
      toValue: 1,
      duration: CHART_TAP_MENU_OPEN_DURATION_MS,

      // The sampled scale/rotation stops already contain the motion curve.
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  }, [entranceProgress]);

  // Cancels a waiting "reset the animation after hiding" job, if there is one.
  const cancelHiddenResetFrame = React.useCallback(() => {
    if (hiddenResetFrameRef.current !== null) {
      cancelAnimationFrame(hiddenResetFrameRef.current);
      hiddenResetFrameRef.current = null;
    }
  }, []);

  // One text key for "this tap point in this chart size".
  // Resolve a changed anchor during render so the retained menu cannot flash
  // at the previous tap position while the layout effect catches up.
  const anchorKey = `${anchorX}:${anchorY}:${containerWidth}:${containerHeight}`;

  // Use the new tap position right away when the menu opens at a new point, otherwise keep the
  // latest known position (for example after a drag).
  const renderedMenuPosition = visible && lastAnchorKeyRef.current !== anchorKey
    ? computeAnchorPosition()
    : menuPositionRef.current;

  // Moves the menu to a new top left corner (kept inside the chart area). Used while dragging. The
  // last argument says whether to save the position in screen state at once (drag finished).
  const applyMenuPosition = React.useCallback(
    (left: number, top: number, commitToState: boolean | 'nativeOnly' = false) => {
      const nextPosition = resolveMenuPosition(
        left + CHART_TAP_MENU_SIZE / 2,
        top + CHART_TAP_MENU_SIZE / 2,
      );

      // Remember the newest base position and mirror to UI-thread shared values.
      menuPositionRef.current = nextPosition;
      reanimatedDrag?.syncBasePosition(nextPosition.left, nextPosition.top);
      resetDragOffset();

      // Move the native view immediately when opening imperatively. React state is synced
      // at most once per frame when committed.
      menuViewRef.current?.setNativeProps({
        style: { top: nextPosition.top, left: nextPosition.left },
      });

      // Native-only (showNow): the chart screen's open render brings React to this same position.
      if (commitToState === 'nativeOnly') {
        return nextPosition;
      }

      // Save the final position now.
      if (commitToState) {
        setMenuPosition(nextPosition);

      // Save the position on the next frame, at most once per frame.
      } else if (syncFrameRef.current === null) {
        syncFrameRef.current = requestAnimationFrame(() => {
          syncFrameRef.current = null;
          setMenuPosition(menuPositionRef.current);
        });
      }

      return nextPosition;
    },
    [reanimatedDrag, resetDragOffset, resolveMenuPosition],
  );

  // Clean-up when the menu is removed from the screen. useLayoutEffect = like useEffect, but runs
  // right after layout, before the screen is painted.
  // If the retained component itself unmounts, stop its native animation and
  // cancel every queued hidden reset or drag-position state update.
  React.useLayoutEffect(() => {
    return () => {
      entranceProgress.stopAnimation();
      cancelHiddenResetFrame();

      // Also cancel a waiting drag position save.
      if (syncFrameRef.current !== null) {
        cancelAnimationFrame(syncFrameRef.current);
        syncFrameRef.current = null;
      }
    };
  }, [cancelHiddenResetFrame, entranceProgress]);

  // Runs when the menu is shown, hidden or its tap point changes. It places the menu and starts
  // the opening animation once per open.
  React.useLayoutEffect(() => {
    // Menu hidden: forget that it was open and its last tap point, so the next tap is a fresh
    // open. If `showNow` had revealed the native layer before React cancelled the open, force the
    // native layer back to hidden + pointerEvents='none' so the backdrop can never trap chart drags.
    if (!visible) {
      wasVisibleRef.current = false;
      lastAnchorKeyRef.current = 'hidden';
      resetDragOffset();
      try {
        if (nativeOpenedAnchorRef.current !== null) {
          nativeOpenedAnchorRef.current = null;
          layerRef.current?.setNativeProps({
            style: styles.layerHidden,
            pointerEvents: 'none',
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
          });
          resetIosOpenSession();
        }
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
      return;
    }

    // Menu visible: stop any waiting reset from an earlier close, then check if this is a new
    // open.
    cancelHiddenResetFrame();
    const isOpening = !wasVisibleRef.current;
    wasVisibleRef.current = true;

    // New tap point or new chart size: work out and remember the new menu position.
    if (lastAnchorKeyRef.current !== anchorKey) {
      lastAnchorKeyRef.current = anchorKey;
      const nextPosition = computeAnchorPosition();
      menuPositionRef.current = nextPosition;
      reanimatedDrag?.syncBasePosition(nextPosition.left, nextPosition.top);
      resetDragOffset();
    }

    // WebView/layout bounds can settle again after the menu becomes visible.
    // Reposition for those updates, but animate exactly once per open.
    if (!isOpening) {
      return;
    }

    // A new open: start the short "ignore close taps" time, and play the opening from the start.
    dismissReadyAtRef.current = Date.now() + CHART_TAP_MENU_DISMISS_GRACE_MS;

    // showNow already started this same open on the native side: keep that animation running.
    if (nativeOpenedAnchorRef.current === anchor) {
      nativeOpenedAnchorRef.current = null;
      return;
    }

    entranceProgress.setValue(0);
    recordIosOpenSession(anchorX, anchorY, menuPositionRef.current.left, menuPositionRef.current.top);

    // The first visible render already has the final tap position. Start the
    // native clock now so busy chart JS cannot freeze the starting pose.
    startEntranceAnimation();
  }, [
    anchor,
    anchorKey,
    anchorX,
    anchorY,
    cancelHiddenResetFrame,
    computeAnchorPosition,
    entranceProgress,
    reanimatedDrag,
    recordIosOpenSession,
    resetDragOffset,
    resetIosOpenSession,
    startEntranceAnimation,
    visible,
  ]);

  // Hide the parent first, then reset the transform one frame later. Resetting
  // during the hide commit caused a visible half-size flash. A quick reopen
  // cancels this stale reset so it cannot rewind the new entrance animation.
  React.useEffect(() => {
    if (visible) {
      cancelHiddenResetFrame();
      return;
    }

    cancelHiddenResetFrame();
    hiddenResetFrameRef.current = requestAnimationFrame(() => {
      hiddenResetFrameRef.current = null;
      if (!wasVisibleRef.current) {
        entranceProgress.setValue(0);
      }
    });

    return cancelHiddenResetFrame;
  }, [cancelHiddenResetFrame, entranceProgress, visible]);

  // Hides the open ring on the native side right now, then lets React catch up. Tapping an
  // option used to keep the ring on screen until the whole chart screen had redrawn (about
  // 100 to 150 ms on a phone); the chosen sheet or page waited for that redraw too.
  const hideLayerNow = React.useCallback(() => {
    const openAnchor = parentOpenAnchorRef.current;
    const nativeOpenedAnchor = nativeOpenedAnchorRef.current;

    // Closed (neither React nor imperative showNow opened it): nothing to hide.
    if (openAnchor === null && nativeOpenedAnchor === null) {
      return false;
    }

    nativeOpenedAnchorRef.current = null;
    resetIosOpenSession();

    // Already hidden for this open (for example by the option tap itself): still open for the
    // chart screen, so tell it the close may wait.
    if (nativeLayerHiddenRef.current && openAnchor !== null) {
      return true;
    }

    nativeLayerHiddenRef.current = openAnchor !== null;
    try {
      layerRef.current?.setNativeProps({
        style: styles.layerHidden,
        pointerEvents: 'none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
        importantForAccessibility: 'no-hide-descendants',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }

    if (openAnchor !== null) {
      setNativeHiddenAnchor(openAnchor);
    }

    return true;
  }, [resetIosOpenSession, styles]);

  // Shows the ring at the tap point right now and starts its opening animation. Before, nothing
  // appeared until the whole chart screen had redrawn for the open (about 170 ms on a phone).
  const showLayerNow = React.useCallback((nextAnchor: ChartTapMenuAnchor) => {
    // Already open for the chart screen: its own render owns this.
    if (parentOpenAnchorRef.current !== null) {
      return false;
    }

    const position = resolveMenuPosition(nextAnchor.x, nextAnchor.y);
    applyMenuPosition(position.left, position.top, 'nativeOnly');
    recordIosOpenSession(nextAnchor.x, nextAnchor.y, position.left, position.top);

    // A close one frame ago may still want to reset the animation; this open wins.
    cancelHiddenResetFrame();
    nativeOpenedAnchorRef.current = nextAnchor;
    dismissReadyAtRef.current = Date.now() + CHART_TAP_MENU_DISMISS_GRACE_MS;
    try {
      layerRef.current?.setNativeProps({
        style: { opacity: 1 },
        pointerEvents: 'box-none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
        importantForAccessibility: 'auto',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }

    entranceProgress.setValue(0);
    startEntranceAnimation();

    return true;
  }, [
    applyMenuPosition,
    cancelHiddenResetFrame,
    entranceProgress,
    recordIosOpenSession,
    resolveMenuPosition,
    startEntranceAnimation,
    styles,
  ]);

  // Lets the chart screen call hideNow and showNow through its ref.
  React.useImperativeHandle(
    ref,
    () => ({ hideNow: hideLayerNow, showNow: showLayerNow }),
    [hideLayerNow, showLayerNow],
  );

  // Keeps the native layer in step after hideNow. Once React draws the layer as closed, the two
  // agree. If a new tap opened the menu again before that redraw, React still has the layer
  // drawn as open and sends no change, so show the native layer again here.
  React.useLayoutEffect(() => {
    if (!nativeLayerHiddenRef.current) {
      return;
    }

    nativeLayerHiddenRef.current = false;
    if (!visible) {
      return;
    }

    try {
      layerRef.current?.setNativeProps({
        style: { opacity: 1 },
        pointerEvents: 'box-none',
        ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: false } : null),
        importantForAccessibility: 'auto',
      });
    } catch {
      // Ignore transient detached Fabric ShadowNode writes.
    }
  }, [anchor, nativeHiddenAnchor, styles, visible]);

  // Recover on iOS inactive/background transitions so an imperatively revealed radial
  // menu (`showLayerNow`) can never leave its full-screen backdrop intercepting touches.
  React.useEffect(() => registerInteractionLifecycleHandler((phase) => {
    if (phase === 'suspend') {
      const hadOpen = parentOpenAnchorRef.current !== null || nativeOpenedAnchorRef.current !== null;
      nativeOpenedAnchorRef.current = null;
      resetIosOpenSession();
      nativeLayerHiddenRef.current = false;
      cancelHiddenResetFrame();
      // Closed and already hidden: skip the native write entirely so entering
      // the background never commits a Fabric update for an unseen menu.
      try {
        if (hadOpen) {
          layerRef.current?.setNativeProps({
            style: styles.layerHidden,
            pointerEvents: 'none',
            ...(Platform.OS === 'ios' ? { accessibilityElementsHidden: true } : null),
            importantForAccessibility: 'no-hide-descendants',
          });
        }
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
      if (hadOpen) {
        onDismiss();
      }
      return;
    }

    if (Platform.OS === 'ios' && parentOpenAnchorRef.current === null && nativeOpenedAnchorRef.current === null) {
      try {
        layerRef.current?.setNativeProps({
          style: styles.layerHidden,
          pointerEvents: 'none',
          accessibilityElementsHidden: true,
          importantForAccessibility: 'no-hide-descendants',
        });
      } catch {
        // Ignore transient detached Fabric ShadowNode writes.
      }
    }
  }), [cancelHiddenResetFrame, onDismiss, resetIosOpenSession, styles]);

  // Called when the user taps outside the ring or in its empty middle. Closes the menu.
  const handleBackdropPress = React.useCallback(() => {
    // This is still the end of the tap that opened the menu: do not close it.
    // Ignore the chart tap that opened the menu if Android delivers its release
    // to the newly visible backdrop; later taps dismiss normally.
    if (Date.now() < dismissReadyAtRef.current) {
      return;
    }

    // If an imperative showNow opened the native layer while React stayed closed,
    // immediately restore pointerEvents='none' even if onDismiss is a state no-op.
    if (parentOpenAnchorRef.current === null && nativeOpenedAnchorRef.current !== null) {
      hideLayerNow();
    }

    onDismiss();
  }, [hideLayerNow, onDismiss]);

  // Live slot geometry table and originating touch record used to resolve overlapping
  // rectangular hitSlop zones on Android to the nearest circular ring slot.
  const radialSlotTargetsRef = React.useRef<RadialSlotPressTarget[]>([]);
  const pressedRadialSlotEventRef = React.useRef<{ key: string; nativeEvent: unknown } | null>(null);

  // Shared tap handler for every timeframe and icon on the ring.
  // Stop the item press from reaching the chart/backdrop, resolve any overlapping
  // rectangular hitSlop touch to the nearest slot on the ring, then delegate to a
  // destination handler that closes the retained layer before opening new UI.
  const handleActionItemPress = React.useCallback((event: any, onPress: () => void) => {
    event.stopPropagation?.();
    const pressedRecord = pressedRadialSlotEventRef.current;
    pressedRadialSlotEventRef.current = null;
    if (pressedRecord && pressedRecord.nativeEvent === (event?.nativeEvent ?? null)) {
      const slots = radialSlotTargetsRef.current;
      const pressedSlot = slots.find((slot) => slot.key === pressedRecord.key) ?? null;
      if (pressedSlot) {
        const resolvedSlot = resolveRadialNearestSlotOnPress(event, pressedSlot, slots);
        if (resolvedSlot.key !== pressedRecord.key) {
          onPress = resolvedSlot.onPress;
        }
      }
    }

    // The ring disappears in this same touch; the option's own work follows.
    hideLayerNow();
    onPress();
  }, [hideLayerNow]);

  // iOS Liquid Glass radial menu callback for chart tool actions (navigates/opens a sheet).
  const handleIosActionSelect = React.useCallback((onPress: () => void) => {
    hideLayerNow();
    onPress();
  }, [hideLayerNow]);

  // The 5 tool icons evenly spaced across the 168° left arc (28° step from MN at 144° to M1 at 312°):
  // Indicators (172°), Select Symbol (200°), Chart Options (228°), Drawing Tools (256°), Tile Windows (284°).
  const actionItems: Array<{
    key: string;
    angle: number;
    boxSize?: number;
    accessibilityLabel: string;
    render: (color: string) => React.ReactNode;
    onPress: () => void;
  }> = [
    // Tile windows: split the chart into two windows.
    {
      key: 'windows',
      angle: 284,
      boxSize: 24,
      accessibilityLabel: t('Tile windows'),
      render: (color) => <TvTileWindows color={color} />,
      onPress: onOpenChartWindows,
    },

    // Drawing tools.
    {
      key: 'draw',
      angle: 256,
      boxSize: 24,
      accessibilityLabel: t('Drawing Tools'),
      render: (color) => <TvRadialPencil color={color} />,
      onPress: onOpenDrawingTools,
    },

    // Chart options (scale and display settings).
    {
      key: 'scale',
      angle: 228,
      boxSize: 24,
      accessibilityLabel: `${t('Chart')} ${t('Options')}`,
      onPress: onOpenScaleControls,
      render: (color) => <Ionicons name="options-outline" size={22} color={color} />,
    },

    // Select symbol.
    {
      key: 'symbol',
      angle: 200,
      boxSize: 24,
      accessibilityLabel: t('Select Symbol'),
      render: (color) => <TvFx color={color} />,
      onPress: onOpenSymbolPicker,
    },

    // Indicators.
    {
      key: 'indicators',
      angle: 172,
      boxSize: 24,
      accessibilityLabel: t('Indicators'),
      render: (color) => <TvRadialIndicators color={color} />,
      onPress: onOpenIndicators,
    },
  ];

  // Keep the latest geometry + callbacks for all 14 ring slots (9 timeframes + 5 actions)
  // in sync so overlapping hitSlop touches always dispatch to the nearest slot on the circle.
  radialSlotTargetsRef.current = [
    ...TIMEFRAME_ITEMS.map((item) => {
      const position = getRadialItemPosition(
        item.angle,
        CHART_TAP_OUTER_ITEM_RADIUS,
        item.width,
        CHART_TAP_TIMEFRAME_HEIGHT,
      );
      return {
        key: item.key,
        angle: item.angle,
        left: position.left,
        top: position.top,
        width: item.width,
        height: CHART_TAP_TIMEFRAME_HEIGHT,
        rotationDeg: applyItemTransforms ? getRadialTextRotationDeg(item.angle) : 0,
        onPress: () => onSelectTimeframe(item.key),
      };
    }),
    ...actionItems.map((item) => {
      const itemBoxSize = item.boxSize ?? 30;
      const position = getRadialItemPosition(
        item.angle,
        CHART_TAP_ACTION_RADIUS,
        itemBoxSize,
      );
      return {
        key: item.key,
        angle: item.angle,
        left: position.left,
        top: position.top,
        width: itemBoxSize,
        height: itemBoxSize,
        rotationDeg: 0,
        onPress: item.onPress,
      };
    }),
  ];

  // Proportionally scale down when a split chart pane is narrower or shorter
  // than the 244pt ring + padding footprint so the radial menu never overflows.
  const minContainerBound = Math.min(
    containerWidth > 0 ? containerWidth : Number.POSITIVE_INFINITY,
    containerHeight > 0 ? containerHeight : Number.POSITIVE_INFINITY,
  );
  const splitPaneScale = minContainerBound < CHART_TAP_MENU_SIZE + CHART_TAP_MENU_PADDING * 2
    ? Math.max(0.55, (minContainerBound - CHART_TAP_MENU_PADDING * 2) / CHART_TAP_MENU_SIZE)
    : 1;

  const androidDragGesture = reanimatedDrag?.androidDragGesture ?? null;
  const menuAnimatedContent = (
    <>
      {/* The part that grows and turns during the opening. */}
      {/* Hardware texture stays permanently off: toggling it with visibility
          allocated and freed an Android FBO on the chart RenderThread on
          every tap, which risks libhwui teardown crashes. The transform-only
          entrance runs on the normal layer and keeps every option
          synchronized with the measured MT5 curve. */}
      <Animated.View
        accessibilityLabel={timeframeMenuLabel}
        renderToHardwareTextureAndroid={false}
        style={[
          styles.menuContent,
          {
            transform: [
              { scale: entranceScale },
              { rotate: entranceRotation },
            ],
          },
        ]}
      >
        {/* iOS renders an interactive Apple Liquid Glass radial dial with 360° gliding droplet;
            Android keeps the original flat theme ring and UI-thread drag-to-reposition. */}
        {isIOS ? (
          <IosLiquidGlassRadialMenu
            size={CHART_TAP_MENU_SIZE}
            ringWidth={CHART_TAP_RING_WIDTH}
            visible={visible}
            anchorKey={anchorKey}
            openSessionRef={iosOpenSessionRef}
            splitPaneScale={splitPaneScale}
            activeTimeframe={activeTimeframe}
            mutedColor={mutedColor}
            isDark={isDark}
            timeframeItems={TIMEFRAME_ITEMS}
            actionItems={actionItems}
            timeframeMenuLabel={timeframeMenuLabel}
            onSelectTimeframe={onSelectTimeframe}
            onSelectAction={handleIosActionSelect}
            onOutsideTap={handleBackdropPress}
          />
        ) : (
          <>
            {/* The colored ring in the application theme color (borderless, hollow center). */}
            <View style={[styles.ring, { borderColor: accentColor }]} />

            {/* The empty middle of the ring. */}
            {/* Tapping inside the empty inner circle dismisses the menu. */}
            <Pressable
              style={styles.innerDismissArea}
              onPressIn={handleBackdropPress}
              unstable_pressDelay={0}
            />

            {/* One button per timeframe, placed on the ring and turned to follow it. */}
            {TIMEFRAME_ITEMS.map((item) => {
              const position = getRadialItemPosition(
                item.angle,
                CHART_TAP_OUTER_ITEM_RADIUS,
                item.width,
                CHART_TAP_TIMEFRAME_HEIGHT,
              );

              // Mark the timeframe the chart uses now.
              const isActive = String(activeTimeframe ?? '').toUpperCase() === item.key;

              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={`${timeframeMenuLabel} ${item.key}`}
                  accessibilityState={{ selected: isActive }}

                  // Same fast-press path as action icons — plain onPress alone
                  // dropped many Android taps over the WebView chart surface.
                  onTouchStart={(event) => {
                    pressedRadialSlotEventRef.current = { key: item.key, nativeEvent: event?.nativeEvent ?? null };
                  }}
                  onPressIn={(event) => {
                    pressedRadialSlotEventRef.current = { key: item.key, nativeEvent: event?.nativeEvent ?? null };
                  }}
                  onPress={(event) => handleActionItemPress(event, () => onSelectTimeframe(item.key))}
                  activateOnPressIn
                  activateOnTouchStart

                  // Bigger touch area than the label, and no press delay.
                  hitSlop={CHART_TAP_TIMEFRAME_HIT_SLOP}
                  unstable_pressDelay={0}
                  style={[
                    styles.timeframeItem,
                    position,
                    { width: item.width },
                    applyItemTransforms
                      ? { transform: [{ rotate: getRadialTextRotation(item.angle) }] }
                      : null,
                  ]}
                >
                  {/* The timeframe name. */}
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                    maxFontSizeMultiplier={1.2}
                    style={[
                      styles.timeframeText,
                      { color: mutedColor },
                      isActive && styles.timeframeTextActive,
                    ]}
                  >
                    {item.key}
                  </Text>
                </Pressable>
              );
            })}

            {/* One button per icon on the left part of the ring. */}
            {actionItems.map((item) => {
              // Icon box size (30 points when the item does not set one) and its place on the ring.
              const itemBoxSize = item.boxSize ?? 30;
              const position = getRadialItemPosition(
                item.angle,
                CHART_TAP_ACTION_RADIUS,
                itemBoxSize,
              );

              return (
                <Pressable
                  key={item.key}
                  accessibilityRole="button"
                  accessibilityLabel={item.accessibilityLabel}
                  onTouchStart={(event) => {
                    pressedRadialSlotEventRef.current = { key: item.key, nativeEvent: event?.nativeEvent ?? null };
                  }}
                  onPressIn={(event) => {
                    pressedRadialSlotEventRef.current = { key: item.key, nativeEvent: event?.nativeEvent ?? null };
                  }}
                  onPress={(event) => handleActionItemPress(event, item.onPress)}
                  activateOnPressIn
                  activateOnTouchStart
                  hitSlop={CHART_TAP_ACTION_HIT_SLOP}
                  unstable_pressDelay={0}
                  style={[styles.actionItem, position, { width: itemBoxSize, height: itemBoxSize }]}
                >
                  {/* Keep icon glyph non-interactive so touch coordinates stay in the Pressable frame. */}
                  <View pointerEvents="none">
                    {item.render(mutedColor)}
                  </View>
                </Pressable>
              );
            })}
          </>
        )}
      </Animated.View>
    </>
  );

  const menuBox = reanimatedDrag ? (
    <Reanimated.View
      ref={menuViewRef as any}
      collapsable={false}
      style={[
        styles.menu,
        {
          top: renderedMenuPosition.top,
          left: renderedMenuPosition.left,
        },
        // No elevation shadow pass while the retained menu is hidden.
        { elevation: visible ? 121 : 0 },
        reanimatedDrag.menuDragAnimatedStyle,
      ]}
    >
      {menuAnimatedContent}
    </Reanimated.View>
  ) : (
    <View
      ref={menuViewRef}
      collapsable={false}
      style={[
        styles.menu,
        {
          top: renderedMenuPosition.top,
          left: renderedMenuPosition.left,
        },
        { elevation: visible ? 121 : 0 },
        splitPaneScale < 1 ? { transform: [{ scale: splitPaneScale }] } : null,
      ]}
    >
      {menuAnimatedContent}
    </View>
  );

  // What the menu draws.
  // Keep this native subtree mounted between taps. Opacity, pointer events and
  // accessibility hide it without paying a mount/layout cost on the next tap.
  return (
    // Full-size layer over the chart. When hidden it is see-through, ignores touches and is hidden
    // from screen readers. When shown, only its children take touches.
    <View
      ref={layerRef}
      style={[styles.layer, !visible && styles.layerHidden]}
      pointerEvents={visible ? 'box-none' : 'none'}
      {...(Platform.OS === 'ios' ? { accessibilityElementsHidden: !visible } : null)}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}

      // Keep this view as a real native view (Android may otherwise merge it away).
      collapsable={false}
    >
      {/* Invisible backdrop over the whole chart: a touch anywhere outside the ring closes the
          menu. */}
      <Pressable
        style={StyleSheet.absoluteFillObject}
        onPressIn={handleBackdropPress}
        unstable_pressDelay={0}
      />

      {/* The menu box at the tap point. Android attaches UI-thread RNGH drag here; iOS uses radial glass scrubbing inside. */}
      {androidDragGesture ? (
        <>
          {isIOS ? menuBox : (
            <GestureDetector gesture={androidDragGesture}>
              {menuBox}
            </GestureDetector>
          )}
        </>
      ) : menuBox}
    </View>
  );
}

// The radial menu, used by the native Chart screen. React.memo = skip redrawing when the props did
// not change.
// ChartScreen updates continuously with live prices. Skip unchanged radial
// props so unrelated parent renders cannot disturb the entrance animation.
export const ChartTapRadialMenu = React.memo(ChartTapRadialMenuComponent);
ChartTapRadialMenu.displayName = 'ChartTapRadialMenu';
