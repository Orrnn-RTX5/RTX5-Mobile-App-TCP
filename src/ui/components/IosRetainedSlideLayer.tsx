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

import React, { memo, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Dimensions, Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export interface IosRetainedSlideLayerProps {
  /** Whether this retained destination is currently revealed. */
  active: boolean;
  /** Optional handler invoked when the user completes an iOS left-edge swipe back. */
  onSwipeBack?: () => void;
  children: ReactNode;
}

// Apple UIKit UINavigationController deceleration timing (~230ms smooth ease-out).
const IOS_PUSH_DURATION_MS = 230;
const IOS_SWIPE_BACK_EDGE_WIDTH_PX = 28;
const IOS_SWIPE_BACK_TRIGGER_RATIO = 0.28;
const IOS_SWIPE_BACK_VELOCITY_PX_S = 520;

const resolveSlideStartOffset = (): number => {
  const width = Dimensions.get('window').width || 390;
  // Slide cleanly from the right edge (28% of screen width gives an immediate,
  // responsive native UIKit glide even on the very first painted frame without
  // making the page feel far away or slow).
  return Math.round(Math.min(Math.max(width * 0.28, 84), 160));
};

const IosRetainedSlideLayerImpl = memo(function IosRetainedSlideLayerImpl({
  active,
  onSwipeBack,
  children,
}: IosRetainedSlideLayerProps) {
  const translateX = useSharedValue(active ? 0 : resolveSlideStartOffset());
  const opacity = useSharedValue(active ? 1 : 0.94);
  const wasActiveRef = useRef(active);
  const swipeStartValid = useSharedValue(false);

  useLayoutEffect(() => {
    const prevActive = wasActiveRef.current;
    wasActiveRef.current = active;

    if (active && !prevActive) {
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
      cancelAnimation(translateX);
      cancelAnimation(opacity);
      translateX.value = resolveSlideStartOffset();
      opacity.value = 0.94;
    }
  }, [active, opacity, translateX]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: translateX.value }],
  }));

  const edgeSwipeGesture = useMemo(() => {
    if (!onSwipeBack) {
      return null;
    }

    const screenWidth = Dimensions.get('window').width || 390;

    return Gesture.Pan()
      .enabled(active)
      .activeOffsetX(14)
      .failOffsetY([-14, 14])
      .onBegin((event) => {
        'worklet';
        swipeStartValid.value = event.x <= IOS_SWIPE_BACK_EDGE_WIDTH_PX;
      })
      .onUpdate((event) => {
        'worklet';
        if (!swipeStartValid.value) return;
        const clampedX = Math.max(0, Math.min(screenWidth, event.translationX));
        translateX.value = clampedX;
      })
      .onEnd((event) => {
        'worklet';
        if (!swipeStartValid.value) return;
        swipeStartValid.value = false;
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
                runOnJS(onSwipeBack)();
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
  }, [active, onSwipeBack, swipeStartValid, translateX]);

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
  return <IosRetainedSlideLayerImpl {...props} />;
});

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
});
