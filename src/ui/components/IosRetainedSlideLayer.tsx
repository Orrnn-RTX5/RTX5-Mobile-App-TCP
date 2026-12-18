// =============================================================================
// FILE: src/ui/components/IosRetainedSlideLayer.tsx
//
// PURPOSE:
// Provides Apple UIKit-style UI-thread horizontal slide-in transitions and
// native left-edge interactive swipe-back gestures on iOS for retained overlay
// hosts (Sidebar destinations, Chart Preferences, Chart Config, History Filter,
// Trade Position Actions, About Detail pages).
//
// PLATFORM ISOLATION:
// Strictly active on iOS (`Platform.OS === 'ios'`). On Android and Web this
// component renders a zero-overhead pass-through so Android's instant
// `setNativeProps` latency path remains 100% untouched.
// =============================================================================

import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Dimensions, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { registerInteractionLifecycleHandler } from '../../utils/interactionLifecycle';

export interface IosRetainedSlideLayerProps {
  /** Whether this retained destination is currently revealed. */
  active: boolean;
  /** Skip the right-to-left entry slide (used for Sidebar reveals that uncover cleanly behind the gliding drawer). */
  disableEntrySlide?: boolean;
  /** Optional handler invoked when the user completes an iOS left-edge swipe back. */
  onSwipeBack?: () => void;
  children: ReactNode;
}

// Apple UIKit UINavigationController deceleration timing (~230ms smooth ease-out).
const IOS_PUSH_DURATION_MS = 230;
const IOS_SWIPE_BACK_EDGE_WIDTH_PX = 28;
const IOS_SWIPE_BACK_TRIGGER_RATIO = 0.28;
const IOS_SWIPE_BACK_VELOCITY_PX_S = 520;

const resolveSlideStartOffset = (windowWidth?: number): number => {
  const width = (typeof windowWidth === 'number' && windowWidth > 0 ? windowWidth : Dimensions.get('window').width) || 390;
  // Slide cleanly from the right edge (28% of screen width gives an immediate,
  // responsive native UIKit glide even on the very first painted frame without
  // making the page feel far away or slow).
  return Math.round(Math.min(Math.max(width * 0.28, 84), 160));
};

const IosRetainedSlideLayerImpl = memo(function IosRetainedSlideLayerImpl({
  active,
  disableEntrySlide = false,
  onSwipeBack,
  children,
}: IosRetainedSlideLayerProps) {
  const { width: reactiveWindowWidth } = useWindowDimensions();
  const safeWindowWidth = reactiveWindowWidth > 0 ? reactiveWindowWidth : (Dimensions.get('window').width || 390);
  const screenWidthShared = useSharedValue(safeWindowWidth);
  const translateX = useSharedValue(disableEntrySlide ? 0 : resolveSlideStartOffset(safeWindowWidth));
  const opacity = useSharedValue(disableEntrySlide ? 1 : 0.94);
  const wasActiveRef = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;
  const disableEntrySlideRef = useRef(disableEntrySlide);
  disableEntrySlideRef.current = disableEntrySlide;
  const swipeBackSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeStartValid = useSharedValue(false);

  useEffect(() => {
    if (reactiveWindowWidth > 0 && screenWidthShared.value !== reactiveWindowWidth) {
      screenWidthShared.value = reactiveWindowWidth;
    }
  }, [reactiveWindowWidth, screenWidthShared]);

  const clearSwipeBackSettleTimer = useCallback(() => {
    if (swipeBackSettleTimerRef.current !== null) {
      clearTimeout(swipeBackSettleTimerRef.current);
      swipeBackSettleTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSwipeBackSettleTimer, [clearSwipeBackSettleTimer]);

  // Reset in-flight swipe animations on iOS inactive/background transitions so an
  // interrupted edge drag can never strand the layer partially/fully off-screen.
  useEffect(() => registerInteractionLifecycleHandler(() => {
    clearSwipeBackSettleTimer();
    swipeStartValid.value = false;
    cancelAnimation(translateX);
    cancelAnimation(opacity);
    if (activeRef.current || disableEntrySlideRef.current) {
      translateX.value = 0;
      opacity.value = 1;
    } else {
      translateX.value = resolveSlideStartOffset();
      opacity.value = 0.94;
    }
  }), [clearSwipeBackSettleTimer, opacity, swipeStartValid, translateX]);

  useLayoutEffect(() => {
    const prevActive = wasActiveRef.current;
    wasActiveRef.current = active;

    if (disableEntrySlide) {
      clearSwipeBackSettleTimer();
      swipeStartValid.value = false;
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = 0;
      opacity.value = 1;
      return;
    }

    if (active && !prevActive) {
      clearSwipeBackSettleTimer();
      swipeStartValid.value = false;
      const startOffset = resolveSlideStartOffset();
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = startOffset;
      opacity.value = 0.92;
      translateX.value = withTiming(0, {
        duration: IOS_PUSH_DURATION_MS,
        easing: Easing.out(Easing.cubic),
      });
      opacity.value = withTiming(1, {
        duration: 150,
        easing: Easing.out(Easing.cubic),
      });
    } else if (!active && prevActive) {
      clearSwipeBackSettleTimer();
      swipeStartValid.value = false;
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = resolveSlideStartOffset();
      opacity.value = 0.94;
    }
  }, [active, clearSwipeBackSettleTimer, disableEntrySlide, opacity, swipeStartValid, translateX]);

  const triggerSwipeBackFromUI = useCallback(() => {
    clearSwipeBackSettleTimer();
    onSwipeBack?.();
    // Safety recovery: if `onSwipeBack` did not deactivate this host (e.g. it popped
    // an internal sub-page or presented an unsaved-changes confirmation dialog),
    // `translateX` would otherwise remain parked at `screenWidth` (off-screen) while
    // the parent host's `pointerEvents="auto"` invisibly blocks every tap and scroll
    // on the visible screen beneath. Slide cleanly back to 0 if still active.
    swipeBackSettleTimerRef.current = setTimeout(() => {
      swipeBackSettleTimerRef.current = null;
      if (activeRef.current) {
        cancelAnimation(translateX);
        cancelAnimation(opacity);
        translateX.value = withTiming(0, {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        });
        opacity.value = withTiming(1, {
          duration: 140,
          easing: Easing.out(Easing.cubic),
        });
      }
    }, 80);
  }, [clearSwipeBackSettleTimer, onSwipeBack, opacity, translateX]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }],
  }));

  const edgeSwipeGesture = useMemo(() => {
    if (!onSwipeBack) {
      return null;
    }

    return Gesture.Pan()
      .enabled(active)
      // Restrict RNGH activation strictly to the left 28pt edge so horizontal drags
      // or diagonal scrolls in child ScrollViews, WebViews, or sliders are never hijacked.
      .hitSlop({ left: 0, width: IOS_SWIPE_BACK_EDGE_WIDTH_PX })
      .activeOffsetX(14)
      .failOffsetY([-14, 14])
      .onBegin((event) => {
        'worklet';
        swipeStartValid.value = event.x <= IOS_SWIPE_BACK_EDGE_WIDTH_PX;
      })
      .onUpdate((event) => {
        'worklet';
        if (!swipeStartValid.value) return;
        const screenWidth = screenWidthShared.value || 390;
        const clampedX = Math.max(0, Math.min(screenWidth, event.translationX));
        translateX.value = clampedX;
      })
      .onEnd((event) => {
        'worklet';
        if (!swipeStartValid.value) return;
        swipeStartValid.value = false;
        const screenWidth = screenWidthShared.value || 390;
        const shouldDismiss =
          event.translationX >= screenWidth * IOS_SWIPE_BACK_TRIGGER_RATIO ||
          event.velocityX >= IOS_SWIPE_BACK_VELOCITY_PX_S;
        if (shouldDismiss) {
          translateX.value = withTiming(
            screenWidth,
            { duration: 180, easing: Easing.out(Easing.cubic) },
            (finished) => {
              'worklet';
              if (finished) {
                runOnJS(triggerSwipeBackFromUI)();
              } else {
                // Recover cleanly if iOS interrupted the dismiss animation mid-flight.
                translateX.value = withTiming(0, {
                  duration: 160,
                  easing: Easing.out(Easing.cubic),
                });
              }
            },
          );
          return;
        }
        translateX.value = withTiming(0, {
          duration: 180,
          easing: Easing.out(Easing.cubic),
        });
      })
      .onFinalize(() => {
        'worklet';
        if (swipeStartValid.value) {
          swipeStartValid.value = false;
          translateX.value = withTiming(0, {
            duration: 160,
            easing: Easing.out(Easing.cubic),
          });
        }
      });
  }, [active, onSwipeBack, screenWidthShared, swipeStartValid, translateX, triggerSwipeBackFromUI]);

  const content = (
    <Animated.View collapsable={false} style={[styles.fill, animatedStyle]}>
      {children}
    </Animated.View>
  );

  if (!edgeSwipeGesture) {
    return content;
  }

  return (
    <GestureDetector gesture={edgeSwipeGesture}>
      <View collapsable={false} style={styles.fill}>
        {content}
      </View>
    </GestureDetector>
  );
});

export const IosRetainedSlideLayer = memo(function IosRetainedSlideLayer(
  props: IosRetainedSlideLayerProps,
) {
  if (Platform.OS !== 'ios') {
    return <>{props.children}</>;
  }
  // Avoid allocating Reanimated SharedValues, Pan GestureDetectors, and lifecycle listeners
  // for hidden retained hosts that currently unmount their children while inactive.
  if (!props.active && React.Children.toArray(props.children).length === 0) {
    return null;
  }
  return <IosRetainedSlideLayerImpl {...props} />;
});

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
