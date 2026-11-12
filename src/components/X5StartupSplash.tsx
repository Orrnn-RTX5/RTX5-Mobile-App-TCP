/**
 * ============================================================================
 *  FOLDER: src/components
 * ============================================================================
 *  What is in this folder
 *  ----------------------
 *  Right now this folder holds ONE component and its test:
 *
 *    X5StartupSplash.tsx      -> the loading screen with the X5 logo (this file)
 *    X5StartupSplash.test.ts  -> automatic checks that this file still works
 *
 *  Note: src/ui/components/X5StartupSplash.tsx is NOT a second copy. It only
 *  passes on ("re-exports") everything from this file, so both import paths
 *  give the same component.
 *
 * ============================================================================
 *  FILE: X5StartupSplash.tsx
 * ============================================================================
 *  What this file does (in one sentence)
 *  -------------------------------------
 *  It draws the full-screen X5 logo that the user sees while the app is
 *  starting up, with a small fade / zoom animation. It is made to look the
 *  same as the loading screen of the Web Terminal (`index.html` and
 *  `TerminalLoadFallback.tsx`).
 *
 *  Who uses this file
 *  ------------------
 *  1. The app's very first start-up code: expo-router's `entry-classic.js`
 *     (that file is written by `scripts/patch-react-native-dev-middleware.js`).
 *     It puts this splash on top of everything on the very first frame and
 *     removes it when the first real screen is ready.
 *  2. `app/_layout.tsx` -> `StartupLogoScreen`. It shows this splash while the
 *     saved settings, the saved broker session and the icon fonts are loading.
 *  Both of them pass `singleSplash`, so the real app shows the steady logo
 *  (see "Mode B" in SECTION 5, step 5.3).
 *
 *  How it works, step by step
 *  --------------------------
 *  1. Choose the colors: dark theme or light theme.
 *  2. Measure the screen and work out how big the logo should be.
 *  3. Create one animated number called `pulse` that moves between 0 and 1.
 *  4. Ask the phone if the user turned on "Reduce Motion".
 *  5. Start the right animation (no animation / show once / one pulse).
 *  6. Turn the `pulse` number into two visual things: how see-through the
 *     logo is (opacity) and how big it is (scale).
 *  7. Draw: background -> phone top bar -> animated box -> the logo picture.
 *
 *  The file has 7 sections. Look for the "SECTION" headings below.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS  (tools this file borrows from other libraries)
// ----------------------------------------------------------------------------

// React itself, plus three "hooks" (small helper functions from React):
//   useEffect -> run some code after the component is shown on screen
//   useRef    -> keep one value alive for the whole life of the component
//   useState  -> remember a value, and redraw the screen when it changes
import React, { useEffect, useRef, useState } from 'react';
// Building blocks from React Native (the library that draws on the phone):
import {
  // Lets us ask the phone about accessibility settings such as "Reduce Motion".
  AccessibilityInfo,
  // Tools for smooth animations.
  Animated,
  // "Speed curves" that make an animation start and stop softly.
  Easing,
  // Controls the phone's top bar (clock, battery, signal icons).
  StatusBar,
  // A tidy way to write styles (sizes, colors, positions).
  StyleSheet,
  // Tells us if the phone is set to dark mode or light mode.
  useColorScheme,
  // Tells us the width and height of the screen.
  useWindowDimensions,
  // A plain rectangle box that can hold other things.
  View,
  // Only a TypeScript type: the list of settings a View accepts.
  type ViewProps,
} from 'react-native';
// Svg draws vector pictures (pictures made of lines and curves, so they stay
// sharp at any size). Path is one shape inside such a picture.
import Svg, { Path } from 'react-native-svg';

// ----------------------------------------------------------------------------
// SECTION 2: PROPS  (the settings another file can pass into this component)
// ----------------------------------------------------------------------------
// All three settings are optional. The "?" after a name means "may be left out".
export interface X5StartupSplashProps {
  /**
   * Which colors to use: 'dark' or 'light'.
   * If left out, the component follows the phone's own dark / light setting.
   */
  theme?: 'dark' | 'light';
  /**
   * true  -> show the logo once (a short fade-in) and then hold it steady and
   *          fully bright. It does not dim again and it does not repeat.
   * false -> play the "pulse" animation instead (this is the default).
   */
  singleSplash?: boolean;
  /**
   * Optional function that is called as soon as the splash has been placed on
   * the screen. The app uses it to hide the phone's own boot splash at the
   * right moment.
   */
  onLayout?: ViewProps['onLayout'];
}

// ----------------------------------------------------------------------------
// SECTION 3: FIXED VALUES  (the logo drawing, its colors and the timing)
// ----------------------------------------------------------------------------
// These values never change while the app runs. They are exported so the test
// file and other files can read exactly the same values.

// The "viewBox" is the part of the drawing sheet that we want to show.
// The four numbers mean: start at x = 15, y = 145 and show an area that is
// 760 wide and 545 tall. The logo shapes below are drawn inside this area.
export const X5_STARTUP_SPLASH_VIEW_BOX = '15 145 760 545';

// The shape of the "X" part of the logo (the wings), written as an SVG path.
// An SVG path is a list of pen commands:
//   M = move the pen to a point (start a new shape)
//   L = draw a straight line to a point
//   C = draw a curve to a point
//   Z = close the shape (go back to where it started)
// This one text holds 4 shapes (4 groups of "M ... Z"): two small slanted
// bars and two large curved wings. Together they make the "X".
// Do not change these numbers by hand. They are the exact logo, and the test
// file checks this text letter by letter.
export const WING_PATH =
  'M137 172L264.5 172L413 342.5L289.5 342.5Z M372 480.5L501.5 480.5L654.5 650.5L525.5 650.5Z M456.5 390L555 390C625 314 700 232 766 161C769.5 157.5 767 155.5 761 158.5C718 184.5 672 202 610 202L512 201.5C484 201.5 466 224 459 250C456.5 260 460 265 470 264.5L526 263C552 263 559 279 544 296L456.5 390Z M335 450L236.5 450C166.5 526 91.5 608 25.5 679C22 682.5 24.5 684.5 30.5 681.5C73.5 655.5 119.5 638 181.5 638L279.5 638.5C307.5 638.5 325.5 616 332.5 590C335 580 331.5 575 321.5 575.5L265.5 577C239.5 577 232.5 561 247.5 544L335 450Z';

// The shape of the number "5" that sits in the middle of the "X".
// Same kind of pen commands as above. The test file checks this text too.
export const FIVE_PATH =
  'M355 367L432.5 367L425 388.5L374.5 388.5L374.5 397L410 397C429 397 438.5 408 438.5 428.5C438.5 449.5 428 460.5 409 460.5L382 460.5C364.5 460.5 355 449 355 432L374.5 432C374.5 437.5 378.5 439.5 385 439.5L408 439.5C416 439.5 419.5 435.5 419.5 428.5C419.5 421.5 416 418 408 418L355 418L355 367Z';

// The two color sets ("themes"). Every color is a hex code (#RRGGBB).
export const X5_STARTUP_SPLASH_THEMES = {
  // Colors used when the app is in DARK mode.
  dark: {
    // The full-screen background (almost black).
    backgroundColor: '#0a0c10',
    // The "X" wings (light grey).
    wingFill: '#e2e8f0',
    // The number "5" (bright green).
    fiveFill: '#7cc623',
    // The glow color. It is the same green as the "5". (The component below
    // reads `fiveFill` for the glow, which has the same value.)
    glowColor: '#7cc623',
  },
  // Colors used when the app is in LIGHT mode.
  light: {
    // The full-screen background (very light grey).
    backgroundColor: '#f0f2f5',
    // The "X" wings (dark grey-blue).
    wingFill: '#334155',
    // The number "5" (a darker green, easier to see on a light background).
    fiveFill: '#4d9e14',
    // The glow color (same green as the "5").
    glowColor: '#4d9e14',
  },
  // "as const" tells TypeScript these values are read-only and never change.
} as const;

// Animation timing. The unit is milliseconds (1000 ms = 1 second).
// Half of one pulse: the time to go from dim to bright. Going back from bright
// to dim takes the same time again.
export const X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS = 700;
// One full pulse: 700 ms up + 700 ms down = 1400 ms (1.4 seconds).
// This file does not use this number itself. It is only exported for other files.
export const X5_STARTUP_SPLASH_PULSE_CYCLE_DURATION_MS = 1400;

// ----------------------------------------------------------------------------
// SECTION 4: HELPER FUNCTION  (how big should the logo be?)
// ----------------------------------------------------------------------------
/**
 * Works out the logo size for the current screen, so the logo looks right on
 * a small phone and on a big tablet.
 *
 * The rules:
 * - Width  = 48% of the SHORTER side of the screen, but never smaller than
 *            160 and never bigger than 240.
 * - Height = follows the width, so the logo keeps its shape. The shape is
 *            760 wide : 545 tall (the same numbers as the viewBox above).
 *
 * Examples (the test file checks these):
 *   screen 280 x 600   -> 48% is 134.4, too small -> width 160
 *   screen 390 x 844   -> 48% is 187.2, allowed   -> width 187.2
 *   screen 768 x 1024  -> 48% is 368.6, too big   -> width 240
 *
 * @param screenWidth  the width of the screen
 * @param screenHeight the height of the screen (optional)
 * @returns `iconWidth` and `iconHeight`: the size to draw the logo
 */
export function resolveX5StartupSplashDimensions(
  screenWidth: number,
  screenHeight?: number,
): { iconWidth: number; iconHeight: number } {
  // Safety check: use the width only if it is a real number bigger than 0.
  // If it is broken (missing, infinite, zero or negative), use 0 instead.
  const safeWidth = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 0;
  // The same safety check for the height. If the height is missing or broken,
  // use the width in its place (as if the screen were a square).
  const safeHeight =
    typeof screenHeight === 'number' && Number.isFinite(screenHeight) && screenHeight > 0
      ? screenHeight
      : safeWidth;
  // Take the SHORTER side of the screen. Because of this the logo keeps the
  // same size when the phone is turned sideways.
  const minDimension = safeHeight > 0 ? Math.min(safeWidth, safeHeight) : safeWidth;
  // 48% of the shorter side, kept between 160 and 240:
  //   Math.max(value, 160) -> never smaller than 160
  //   Math.min(value, 240) -> never bigger than 240
  const iconWidth = Math.min(Math.max(minDimension * 0.48, 160), 240);
  // Height = width x (545 / 760). This keeps the logo from looking stretched
  // or squashed.
  const iconHeight = iconWidth * (545 / 760);
  // Give both numbers back to the code that asked for them.
  return { iconWidth, iconHeight };
}

// ----------------------------------------------------------------------------
// SECTION 5: THE COMPONENT  (the splash screen itself)
// ----------------------------------------------------------------------------
/**
 * The full-screen X5 startup splash.
 *
 * It has three ways of behaving:
 * - Mode A, "Reduce Motion" is on in the phone settings:
 *     no animation at all. The logo is simply shown, fully bright, full size.
 * - Mode B, `singleSplash` is true:
 *     the logo fades in and grows a little, once (380 ms), then stays steady.
 * - Mode C, the default:
 *     one "pulse" of 1400 ms. The logo gets brighter and bigger for 700 ms
 *     (opacity 0.32 -> 1, scale 0.94 -> 1.04), then goes back for 700 ms.
 *
 * Colors:
 * - Dark theme:  background `#0a0c10`, wings `#e2e8f0`, "5" and glow `#7cc623`.
 * - Light theme: background `#f0f2f5`, wings `#334155`, "5" and glow `#4d9e14`.
 */
// "React.FC<X5StartupSplashProps>" means: a React component that accepts the
// settings listed in SECTION 2.
export const X5StartupSplash: React.FC<X5StartupSplashProps> = ({
  // The theme the caller asked for (may be missing).
  theme,
  // The caller's singleSplash choice. If it is missing, use false.
  singleSplash = false,
  // The caller's "I am on screen now" function (may be missing).
  onLayout,
}) => {
  // ---- Step 5.1: choose the theme and the logo size -------------------------

  // Ask the phone: is it in 'light' or 'dark' mode?
  const systemScheme = useColorScheme();
  // Decide the final theme:
  //   - if the caller gave a theme, use that one ("??" means "if missing, use the right side");
  //   - if not, follow the phone: 'light' only when the phone says light,
  //     and 'dark' in every other case.
  const resolvedTheme = theme ?? (systemScheme === 'light' ? 'light' : 'dark');
  // A simple yes / no value that is easier to use below.
  const isLight = resolvedTheme === 'light';

  // Read the current screen size. If the screen size changes (for example the
  // phone is turned), React redraws this component with the new numbers.
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  // Use the helper from SECTION 4 to get the logo width and height.
  const { iconWidth, iconHeight } = resolveX5StartupSplashDimensions(
    screenWidth,
    screenHeight,
  );

  // The ONE animated number that drives the whole animation.
  //   0 = the start (and end) of a pulse: logo dim and a bit small
  //   1 = the top of a pulse: logo fully bright and at its biggest
  // `useRef(...).current` keeps the very same number object for as long as
  // the splash is on screen, so it is not created again on every redraw.
  const pulse = useRef(new Animated.Value(0)).current;
  // Remembers if the phone's "Reduce Motion" setting is on. We start with
  // false (animation allowed) until the phone gives us the real answer.
  const [reduceMotion, setReduceMotion] = useState(false);

  // ---- Step 5.2: find out if "Reduce Motion" is on --------------------------
  // Some people get dizzy from moving pictures, so phones have a "Reduce
  // Motion" setting. This block reads that setting and keeps it up to date.
  useEffect(() => {
    // `mounted` tells us if the splash is still on screen.
    let mounted = true;
    // Ask the phone. The answer does not come at once, it arrives a little later.
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        // The answer arrived. Save it, but only if the splash is still on screen.
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      // If asking failed, do nothing and keep the starting value (false).
      .catch(() => undefined);

    // Also keep listening: if the user switches Reduce Motion on or off while
    // the splash is showing, save the new value straight away.
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => setReduceMotion(Boolean(enabled)),
    );

    // Clean-up. React runs this when the splash is removed from the screen.
    return () => {
      // From now on, ignore an answer that arrives too late.
      mounted = false;
      // Stop listening. ("?." means: only do this if the thing exists.)
      subscription?.remove?.();
    };
    // The empty list [] means: run this block only once, when the splash first appears.
  }, []);

  // ---- Step 5.3: start the right animation ----------------------------------
  // This block runs when the splash first appears, and again each time
  // `reduceMotion` or `singleSplash` changes.
  useEffect(() => {
    // Mode A: Reduce Motion is on -> no animation.
    if (reduceMotion) {
      // Stop any animation that may still be running.
      pulse.stopAnimation();
      // Jump straight to 1 (logo fully shown).
      pulse.setValue(1);
      // Leave this block. Nothing else to do.
      return;
    }

    // Mode B: show the logo once and keep it steady.
    if (singleSplash) {
      // Begin at 0 (logo a bit dim and a bit small).
      pulse.setValue(0);
      // Prepare ONE animation that moves `pulse` from 0 up to 1 and stops
      // there. The four settings are explained on their own lines.
      const reveal = Animated.timing(pulse, {
        toValue: 1, // where to end: 1 = logo fully bright and full size
        duration: 380, // how long it takes: 380 ms (about a third of a second)
        // Speed curve: start fast and slow down softly at the end. If
        // `Easing.out` does not exist, use the soft-start-soft-stop curve
        // instead (the fake Easing in the test file has no `out`).
        easing: Easing.out ? Easing.out(Easing.ease) : Easing.inOut(Easing.ease),
        // Let the phone's own drawing system run the animation. It then stays
        // smooth even while JavaScript is busy loading the rest of the app.
        useNativeDriver: true,
      });
      // Start the animation now.
      reveal.start();
      // Clean-up: if the splash is removed (or the mode changes) before the
      // animation has finished, stop it.
      return () => reveal.stop();
    }

    // Mode C: the default "pulse".
    // Begin at 0 (logo dim and a bit small).
    pulse.setValue(0);
    // Play ONE pulse of 1.4 seconds (`iterations: 1` = play one time only), so
    // the X5 logo pulses just once at startup before the app takes over.
    //   first half : 0 -> 1 in 700 ms (logo gets brighter and bigger)
    //   second half: 1 -> 0 in 700 ms (logo goes back to dim and smaller)
    // `Animated.sequence` plays its steps one after the other.
    // `Animated.loop` repeats that sequence as many times as `iterations` says.
    const loop = Animated.loop(
      Animated.sequence([
        // First half of the pulse: go up to 1.
        Animated.timing(pulse, {
          toValue: 1, // where to end: 1 = brightest and biggest
          duration: X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS, // 700 ms
          easing: Easing.inOut(Easing.ease), // start softly and stop softly
          useNativeDriver: true, // animate with the phone's own drawing system
        }),
        // Second half of the pulse: come back down to 0.
        Animated.timing(pulse, {
          toValue: 0, // where to end: 0 = dim and smaller again
          duration: X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS, // 700 ms
          easing: Easing.inOut(Easing.ease), // start softly and stop softly
          useNativeDriver: true, // animate with the phone's own drawing system
        }),
      ]),
      // Play the up-and-down sequence one time only.
      { iterations: 1 },
    );

    // Start the pulse now.
    loop.start();
    // Clean-up: stop the pulse if the splash is removed or the mode changes.
    return () => loop.stop();
    // The list below means: run this block again when any of these three change.
  }, [pulse, reduceMotion, singleSplash]);

  // ---- Step 5.4: turn the `pulse` number into opacity and size --------------
  // "interpolate" converts one range of numbers into another range. While
  // `pulse` moves from 0 to 1, the result moves between the two output numbers.

  // Opacity = how visible the logo is (0 = invisible, 1 = fully visible).
  //   Mode B (singleSplash): pulse 0 -> 0.42 and pulse 1 -> 1
  //   Mode C (pulse):        pulse 0 -> 0.32 and pulse 1 -> 1
  const animatedOpacity = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: singleSplash ? [0.42, 1] : [0.32, 1],
  });

  // Scale = how big the logo is (1 = normal size, 0.94 = 6% smaller,
  // 1.04 = 4% bigger).
  //   Mode B (singleSplash): pulse 0 -> 0.92 and pulse 1 -> 1
  //   Mode C (pulse):        pulse 0 -> 0.94 and pulse 1 -> 1.04
  const animatedScale = pulse.interpolate({
    inputRange: [0, 1],
    outputRange: singleSplash ? [0.92, 1] : [0.94, 1.04],
  });

  // The final values to draw with. In Mode A (Reduce Motion) we skip the
  // animated values and use a plain 1: fully visible and normal size.
  const opacity = reduceMotion ? 1 : animatedOpacity;
  const scale = reduceMotion ? 1 : animatedScale;

  // ---- Step 5.5: pick the colors --------------------------------------------
  // Take the light or the dark color set from SECTION 3.
  const palette = isLight ? X5_STARTUP_SPLASH_THEMES.light : X5_STARTUP_SPLASH_THEMES.dark;
  // Pull out the three colors that are used below.
  const { backgroundColor, wingFill, fiveFill } = palette;

  // ---- Step 5.6: draw everything --------------------------------------------
  // The layout, from the outside to the inside:
  //   View (full screen, background color)
  //     StatusBar (the phone's top bar)
  //     Animated.View (the box that fades and grows)
  //       Svg (the picture)
  //         Path (the "X" wings)
  //         Path (the number "5")
  return (
    // OUTER BOX: covers the whole screen, paints the background color and
    // keeps the logo in the middle.
    <View
      // Two styles joined together: the fixed layout from SECTION 6 plus the
      // background color of the chosen theme.
      style={[styles.container, { backgroundColor }]}
      // When this box has been placed on the screen, call the function the
      // caller gave us (if there is one).
      onLayout={onLayout}
      // The next three lines are for screen readers (TalkBack / VoiceOver),
      // which read the screen aloud for people who cannot see it.
      // 1) Treat this whole box as one single item.
      accessible
      // 2) Say that it is a "loading" indicator.
      accessibilityRole="progressbar"
      // 3) The words that are read aloud.
      accessibilityLabel="Loading application"
    >
      {/* PHONE TOP BAR (clock, battery...): make it fit the splash colors. */}
      <StatusBar
        // Light theme -> dark icons. Dark theme -> light icons. This keeps
        // the icons easy to see.
        barStyle={isLight ? 'dark-content' : 'light-content'}
        // Also paint the top bar's own background in the splash background
        // color (this setting is for Android). The "as Record<...>" part is
        // only a TypeScript type cast. When the app runs, this line does the
        // same as: backgroundColor={backgroundColor}
        {...({ backgroundColor } as Record<string, unknown>)}
      />
      {/* ANIMATED BOX: the box around the logo. This is the part that fades and grows. */}
      <Animated.View
        style={[
          // The fixed glow settings from SECTION 6.
          styles.iconWrapper,
          // The values that can change:
          {
            // The logo size worked out in step 5.1.
            width: iconWidth,
            height: iconHeight,
            // How visible the logo is right now (step 5.4).
            opacity,
            // How big the logo is right now (step 5.4).
            transform: [{ scale }],
            // The glow uses the same green as the "5".
            shadowColor: fiveFill,
          },
        ]}
      >
        {/* THE PICTURE: the X5 logo, drawn from the two shapes in SECTION 3. */}
        <Svg
          // Fill the whole animated box.
          width="100%"
          height="100%"
          // Show the area of the drawing sheet that holds the logo.
          viewBox={X5_STARTUP_SPLASH_VIEW_BOX}
          // No default color. Each shape below sets its own color.
          fill="none"
        >
          {/* Shape 1: the "X" wings, in the wing color. */}
          <Path d={WING_PATH} fill={wingFill} />
          {/* Shape 2: the number "5", in green. */}
          <Path d={FIVE_PATH} fill={fiveFill} />
        </Svg>
      </Animated.View>
    </View>
  );
};

// ----------------------------------------------------------------------------
// SECTION 6: STYLES  (the fixed look and layout)
// ----------------------------------------------------------------------------
// The values that depend on the theme or on the animation are added in step
// 5.6. Only the parts that never change are written here.
const styles = StyleSheet.create({
  // The full-screen outer box.
  container: {
    // Grow to fill all the space that is available.
    flex: 1,
    // Use the full width and the full height of the parent.
    width: '100%',
    height: '100%',
    // Put the logo in the middle, left-to-right.
    alignItems: 'center',
    // Put the logo in the middle, top-to-bottom.
    justifyContent: 'center',
    // Keep 24 units of empty space on every side.
    padding: 24,
  },
  // The animated box around the logo. These three lines make a soft glow
  // behind it. (React Native draws these shadow settings on iOS only. Android
  // does not draw this kind of shadow, so there the logo has no glow.)
  iconWrapper: {
    // Do not push the glow to any side: it stays centered behind the logo.
    shadowOffset: { width: 0, height: 0 },
    // How strong the glow is: 36%.
    shadowOpacity: 0.36,
    // How far the glow spreads out (how blurry it is).
    shadowRadius: 18,
  },
});

// ----------------------------------------------------------------------------
// SECTION 7: DEFAULT EXPORT
// ----------------------------------------------------------------------------
// Also offer the component as the "default" export. This way both of these
// ways of importing it work:
//   import { X5StartupSplash } from '.../X5StartupSplash';
//   import X5StartupSplash from '.../X5StartupSplash';
export default X5StartupSplash;
