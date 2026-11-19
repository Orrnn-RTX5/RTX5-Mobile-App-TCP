// =============================================================================
// FILE: src/ui/components/AnimatedSlideToggle.tsx
// PURPOSE: Custom pill-shaped toggle switch component used across Settings and
//   sidebar rows (such as Dark/Light theme and One-Click Trading toggles).
// UI ROLE:
//   - Renders a rounded outer track (`46x26px`) and a circular inner thumb
//     (`20x20px`) with subtle elevation/shadow depth.
//   - Flips the track and thumb fill colors synchronously on the same frame as
//     the user's tap (`value ? onTrackColor : offTrackColor`) while sliding the
//     thumb horizontally (`translateX`) over 80ms using the native animation
//     driver (`useNativeDriver: true`) so the slide never stutters even when
//     the JavaScript thread is busy re-theming the entire app.
// =============================================================================

// Import React, `useLayoutEffect` (to start the native slide animation before paint), and `useRef` (to hold the persistent Animated.Value).
import React, { useLayoutEffect, useRef } from 'react';

// Import React Native animation primitives (`Animated`, `Easing`), layout container (`View`), and style types.
import { Animated, Easing, StyleProp, View, ViewStyle } from 'react-native';

// Props contract for the custom animated slide toggle switch.
export type AnimatedSlideToggleProps = Readonly<{
  // Current boolean state of the switch (`true` = ON / right side, `false` = OFF / left side).
  value: boolean;

  // Background color of the pill track when `value` is `true` (ON).
  onTrackColor: string;

  // Background color of the pill track when `value` is `false` (OFF).
  offTrackColor: string;

  // Fill color of the circular sliding knob when `value` is `true` (ON).
  onThumbColor: string;

  // Fill color of the circular sliding knob when `value` is `false` (OFF).
  offThumbColor: string;

  // Optional outer container style overrides (e.g., margins or alignment in a row).
  style?: StyleProp<ViewStyle>;

  // Optional automation / unit-test selector identifier.
  testID?: string;
}>;

// Total horizontal width of the pill track in density-independent pixels.
const TRACK_WIDTH = 46;

// Total vertical height of the pill track in density-independent pixels.
const TRACK_HEIGHT = 26;

// Diameter (width and height) of the circular sliding knob inside the track.
const THUMB_SIZE = 20;

// Inner horizontal padding between the knob edge and the track border on both left and right sides.
const THUMB_INSET = 3;

// Total horizontal distance (in px) the knob travels from the OFF position (left) to the ON position (right): 46 - 20 - 6 = 20px.
const THUMB_TRAVEL = TRACK_WIDTH - THUMB_SIZE - THUMB_INSET * 2;

// Duration of the knob's horizontal slide animation in milliseconds (fast 80ms response).
const TOGGLE_DURATION_MS = 80;

/**
 * Pill toggle whose thumb slides side to side on the native driver while the
 * track/thumb colours flip on the same frame as the press.
 *
 * The platform `Switch` was unusable here: on some OEM skins it renders as a
 * bare knob, and its dark off-track equalled the Settings card colour so the
 * control looked like a static circle. A JS-driven colour tween also janked
 * while the whole app re-themed on the JS thread, which read as a late
 * toggle; animating only `translateX` with `useNativeDriver: true` keeps the
 * slide smooth no matter how busy the JS thread is.
 */
export const AnimatedSlideToggle = React.memo(function AnimatedSlideToggle({
  // Destructure boolean toggle state.
  value,

  // Destructure active track background color.
  onTrackColor,

  // Destructure inactive track background color.
  offTrackColor,

  // Destructure active knob color.
  onThumbColor,

  // Destructure inactive knob color.
  offThumbColor,

  // Destructure optional container style overrides.
  style,

  // Destructure optional testID for testing.
  testID,
}: AnimatedSlideToggleProps) {
  // Persistent Animated.Value normalized between `0` (OFF / left) and `1` (ON / right), initialized to match the initial `value`.
  const slide = useRef(new Animated.Value(value ? 1 : 0)).current;

  // Trigger the horizontal thumb slide synchronously during the commit layout phase whenever `value` changes.
  useLayoutEffect(() => {
    // Configure an 80ms cubic ease-out timing animation toward `1` (ON) or `0` (OFF) on the native UI thread.
    const animation = Animated.timing(slide, {
      // Target normalized position (`1` = right/checked, `0` = left/unchecked).
      toValue: value ? 1 : 0,

      // Keep the transition crisp at 80 milliseconds.
      duration: TOGGLE_DURATION_MS,

      // Decelerate smoothly into the final stop using a cubic ease-out curve.
      easing: Easing.out(Easing.cubic),

      // Offload transform interpolation to the native UI thread so JS re-renders cannot block the thumb motion.
      useNativeDriver: true,
    });

    // Start the native driver animation immediately.
    animation.start();

    // Stop any in-flight animation if `value` flips again or the component unmounts.
    return () => animation.stop();
  }, [slide, value]);

  // Map the normalized `0..1` animated value to pixel translation `0..THUMB_TRAVEL` (`0..20px`).
  const thumbTranslate = slide.interpolate({
    // Normalized input domain from OFF (0) to ON (1).
    inputRange: [0, 1],

    // Corresponding horizontal pixel offset from left rest (0px) to right rest (20px).
    outputRange: [0, THUMB_TRAVEL],
  });

  // Render the pill-shaped track container and the horizontally sliding circular knob inside it.
  return (
    <View

      // Attach optional test identifier for UI inspection.
      testID={testID}

      // Expose native switch semantics to screen readers (TalkBack / VoiceOver).
      accessibilityRole="switch"

      // Announce whether the switch is currently checked (`true`) or unchecked (`false`).
      accessibilityState={{ checked: value }}
      style={[
        {
          // Fixed 46px pill width.
          width: TRACK_WIDTH,

          // Fixed 26px pill height.
          height: TRACK_HEIGHT,

          // Half of height (13px) produces a fully rounded capsule/pill shape.
          borderRadius: TRACK_HEIGHT / 2,

          // Flip track fill color immediately on the render frame when `value` changes.
          backgroundColor: value ? onTrackColor : offTrackColor,

          // Vertically center the circular thumb inside the 26px track height.
          justifyContent: 'center',

          // Inset the thumb 3px from the left/right edges of the track.
          paddingHorizontal: THUMB_INSET,
        },

        // Merge any caller-supplied layout styles (such as margins).
        style,
      ]}
    >
      {/* Circular knob that slides horizontally across the track on the native UI thread */}
      <Animated.View

        // Let all touch events pass directly through to the parent Pressable row or wrapper.
        pointerEvents="none"
        style={{
          // Fixed 20px knob width.
          width: THUMB_SIZE,

          // Fixed 20px knob height.
          height: THUMB_SIZE,

          // Half of diameter (10px) makes the knob a perfect circle.
          borderRadius: THUMB_SIZE / 2,

          // Flip knob fill color immediately on the render frame when `value` changes.
          backgroundColor: value ? onThumbColor : offThumbColor,

          // Subtle Android elevation shadow so the knob stands out from the track.
          elevation: 2,

          // iOS drop-shadow color (black).
          shadowColor: '#000000',

          // iOS drop-shadow opacity (25%).
          shadowOpacity: 0.25,

          // iOS drop-shadow blur radius (2px).
          shadowRadius: 2,

          // iOS drop-shadow vertical offset (1px downward).
          shadowOffset: { width: 0, height: 1 },

          // Apply the native-driver horizontal translation (`0px` when OFF, `20px` when ON).
          transform: [{ translateX: thumbTranslate }],
        }}
      />
    </View>
  );
});
