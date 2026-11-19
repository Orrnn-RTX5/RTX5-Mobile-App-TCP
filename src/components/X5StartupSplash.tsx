/**
 * ============================================================================
 *  FILE: src/components/X5StartupSplash.tsx
 * ============================================================================
 *  What this file does in the codebase
 *  -----------------------------------
 *  Defines the branded full-screen `X5StartupSplash` React Native component,
 *  its SVG path constants (`WING_PATH`, `FIVE_PATH`, `X5_STARTUP_SPLASH_VIEW_BOX`),
 *  its dark/light theme palettes (`X5_STARTUP_SPLASH_THEMES`), and its pure
 *  responsive sizing helper (`resolveX5StartupSplashDimensions`).
 *  Note: `src/ui/components/X5StartupSplash.tsx` is a barrel re-export of this
 *  file so both import paths resolve to the exact same module.
 *
 *  What this file does in the UI (what the user sees on screen)
 *  ------------------------------------------------------------
 *  When the user taps the RTX5 app icon on their phone, this component draws
 *  the full-screen startup loading screen that matches the Web Terminal's boot
 *  screen (`index.html` and `TerminalLoadFallback.tsx`):
 *    1. Full-screen background: covers 100% of the screen in deep carbon-black
 *       (`#0a0c10`) in dark mode or soft light grey (`#f0f2f5`) in light mode,
 *       seamlessly matching the native OS boot splash in `app.json` so there is
 *       zero white flash during launch.
 *    2. System StatusBar: switches the phone's top status bar icons (clock,
 *       Wi-Fi, battery) to white (`light-content`) on dark backgrounds or dark
 *       (`dark-content`) on light backgrounds.
 *    3. Centered Vector X5 Logo (`<Svg>`): draws the crisp two-part geometric
 *       X5 emblem in the exact center of the screen:
 *         - The "X" wings (`WING_PATH`): painted light slate (`#e2e8f0`) in
 *           dark mode or dark slate (`#334155`) in light mode.
 *         - The centered "5" (`FIVE_PATH`): painted bright green (`#7cc623`) in
 *           dark mode or rich green (`#4d9e14`) in light mode, with a matching
 *           soft green ambient glow behind the logo on iOS (`shadowColor`).
 *    4. Responsive Logo Size: scales to 48% of the screen's shorter side,
 *       clamped between `160px` (small phones) and `240px` (tablets), while
 *       locking the `760:545` aspect ratio so rotating the device never
 *       stretches or distorts the logo.
 *    5. Smooth Native-Driver Animation (3 modes):
 *         - Mode A (`reduceMotion === true`): no motion at all; renders the
 *           logo immediately at `opacity: 1` and `scale: 1`.
 *         - Mode B (`singleSplash === true`, used by the real app boot sequence):
 *           fades in once from `opacity: 0.42 -> 1` and `scale: 0.92 -> 1` over
 *           `380ms` on the native UI thread, then holds steady until the first
 *           real screen (`Quotes` or `Login`) has painted underneath.
 *         - Mode C (`singleSplash === false`, default standalone mode): plays
 *           one `1400ms` pulse cycle (`700ms` up from `opacity 0.32 -> 1` and
 *           `scale 0.94 -> 1.04`, then `700ms` back down).
 *    6. Screen-Reader Accessibility: marks the screen as an accessible
 *       `progressbar` announcing `"Loading application"` for VoiceOver/TalkBack.
 *
 *  Where it is mounted during app startup
 *  --------------------------------------
 *    1. Frame-0 Bootstrap Overlay (`expo-router/entry-classic.js`, patched by
 *       `scripts/patch-react-native-dev-middleware.js`): mounts `<X5StartupSplash
 *       singleSplash />` on Frame 0 before the heavy app module graph loads,
 *       and removes it only when `globalThis.__rtx5NotifyAppReady()` fires.
 *    2. Root Layout Fallback (`StartupLogoScreen` in `app/_layout.tsx`): keeps
 *       `<X5StartupSplash theme={themeMode} singleSplash />` visible while
 *       persisted preferences, broker session restore, and icon fonts finish
 *       loading.
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Import React and core hooks (`useEffect` for lifecycle side-effects, `useRef` for persistent animated value, `useState` for Reduce Motion state).
import React, { useEffect, useRef, useState } from 'react';

// Import React Native UI components, animation primitives, hooks, and device APIs:
import {
  // Queries and subscribes to OS accessibility settings ("Reduce Motion").
  AccessibilityInfo,

  // Runs hardware-accelerated opacity and scale animations on the native UI thread.
  Animated,

  // Provides easing curves (`Easing.ease`, `Easing.out`, `Easing.inOut`) for smooth acceleration/deceleration.
  Easing,

  // Controls the top system status bar icon contrast and Android status bar background color.
  StatusBar,

  // Compiles static style rules for the full-screen container and logo wrapper.
  StyleSheet,

  // Hook that reads the device's current OS color scheme (`'dark'`, `'light'`, or `null`).
  useColorScheme,

  // Hook that reads live screen `width` and `height` and updates automatically on rotation/resize.
  useWindowDimensions,

  // Fundamental native container view used for the full-screen backdrop.
  View,

  // TypeScript type for `<View>` props, used to type the optional `onLayout` callback prop.
  type ViewProps,
} from 'react-native';

// Import `Svg` (vector canvas) and `Path` (vector shape element) to draw the X5 logo crisply at any screen resolution.
import Svg, { Path } from 'react-native-svg';

// ----------------------------------------------------------------------------
// SECTION 2: COMPONENT PROPS INTERFACE
// ----------------------------------------------------------------------------

// Props accepted by `<X5StartupSplash />`; all fields are optional.
export interface X5StartupSplashProps {
  /**
   * Explicit color theme override (`'dark'` or `'light'`).
   * When omitted, the splash automatically follows the device's system color scheme (defaulting to `'dark'`).
   */
  theme?: 'dark' | 'light';

  /**
   * When `true`, plays a single `380ms` reveal (`opacity: 0.42 -> 1`, `scale: 0.92 -> 1`) and holds the logo steady at full brightness.
   * When `false` (default), plays one `1400ms` (`700ms` up + `700ms` down) pulse cycle.
   */
  singleSplash?: boolean;

  /**
   * Optional callback fired as soon as the outer full-screen `<View>` finishes its native layout measurement;
   * used by callers to call `SplashScreen.hideAsync()` at the exact moment this view is ready on screen.
   */
  onLayout?: ViewProps['onLayout'];
}

// ----------------------------------------------------------------------------
// SECTION 3: SVG GEOMETRY, THEME PALETTES & TIMING CONSTANTS
// ----------------------------------------------------------------------------

// SVG coordinate `viewBox` (`min-x = 15`, `min-y = 145`, `width = 760`, `height = 545`) framing the X5 artwork.
export const X5_STARTUP_SPLASH_VIEW_BOX = '15 145 760 545';

// Exact SVG path data (`M`, `L`, `C`, `Z` commands) for the four outer "X" wing segments of the X5 logo.
export const WING_PATH =
  // Two diagonal bars plus two sweeping curved wings that form the "X" silhouette around the center.
  'M137 172L264.5 172L413 342.5L289.5 342.5Z M372 480.5L501.5 480.5L654.5 650.5L525.5 650.5Z M456.5 390L555 390C625 314 700 232 766 161C769.5 157.5 767 155.5 761 158.5C718 184.5 672 202 610 202L512 201.5C484 201.5 466 224 459 250C456.5 260 460 265 470 264.5L526 263C552 263 559 279 544 296L456.5 390Z M335 450L236.5 450C166.5 526 91.5 608 25.5 679C22 682.5 24.5 684.5 30.5 681.5C73.5 655.5 119.5 638 181.5 638L279.5 638.5C307.5 638.5 325.5 616 332.5 590C335 580 331.5 575 321.5 575.5L265.5 577C239.5 577 232.5 561 247.5 544L335 450Z';

// Exact SVG path data (`M`, `L`, `C`, `Z` commands) for the number "5" nestled in the center of the "X".
export const FIVE_PATH =
  // Geometric "5" emblem path coordinates inside the `15 145 760 545` viewBox.
  'M355 367L432.5 367L425 388.5L374.5 388.5L374.5 397L410 397C429 397 438.5 408 438.5 428.5C438.5 449.5 428 460.5 409 460.5L382 460.5C364.5 460.5 355 449 355 432L374.5 432C374.5 437.5 378.5 439.5 385 439.5L408 439.5C416 439.5 419.5 435.5 419.5 428.5C419.5 421.5 416 418 408 418L355 418L355 367Z';

// Color palettes for the UI in dark mode and light mode (`as const` locks literal hex types).
export const X5_STARTUP_SPLASH_THEMES = {
  // Dark mode UI palette (matches the `#0a0c10` native launch background in `app.json`).
  dark: {
    // Full-screen backdrop color: deep carbon black.
    backgroundColor: '#0a0c10',

    // Fill color for the "X" wings: crisp light slate grey.
    wingFill: '#e2e8f0',

    // Fill color for the centered "5" mark: vibrant lime green.
    fiveFill: '#7cc623',

    // Ambient shadow glow color behind the logo: matches `fiveFill`.
    glowColor: '#7cc623',
  },

  // Light mode UI palette for daytime/light appearance settings.
  light: {
    // Full-screen backdrop color: soft cool off-white/grey.
    backgroundColor: '#f0f2f5',

    // Fill color for the "X" wings: high-contrast dark slate blue-grey.
    wingFill: '#334155',

    // Fill color for the centered "5" mark: deeper forest/lime green for contrast on light backgrounds.
    fiveFill: '#4d9e14',

    // Ambient shadow glow color behind the logo: matches `fiveFill`.
    glowColor: '#4d9e14',
  },

  // Freeze the theme object as deeply read-only literal types.
} as const;

// Duration in milliseconds (`700ms`) for one half of a pulse cycle (`0 -> 1` or `1 -> 0`).
export const X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS = 700;

// Total duration in milliseconds (`1400ms` = `700ms` up + `700ms` down) for one complete pulse cycle.
export const X5_STARTUP_SPLASH_PULSE_CYCLE_DURATION_MS = 1400;

// ----------------------------------------------------------------------------
// SECTION 4: RESPONSIVE LOGO DIMENSION HELPER (pure calculation logic)
// ----------------------------------------------------------------------------
/**
 * Pure sizing helper that computes the responsive width and height of the X5
 * logo from the device's screen dimensions:
 *   - `iconWidth`  = 48% of the shorter screen side, clamped to `[160, 240]`.
 *   - `iconHeight` = `iconWidth * (545 / 760)` to preserve the SVG `viewBox` aspect ratio.
 */
export function resolveX5StartupSplashDimensions(
  // Current screen width in density-independent points.
  screenWidth: number,

  // Optional current screen height in density-independent points.
  screenHeight?: number,
): { iconWidth: number; iconHeight: number } {
  // Sanitize `screenWidth`: keep it if it is a finite positive number, otherwise fall back to `0`.
  const safeWidth = Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 0;

  // Sanitize `screenHeight`: keep it if it is a finite positive number, otherwise fall back to `safeWidth`.
  const safeHeight =
    // Check that `screenHeight` was passed as a finite number greater than `0`.
    typeof screenHeight === 'number' && Number.isFinite(screenHeight) && screenHeight > 0

      // Use the valid positive `screenHeight`.
      ? screenHeight

      // Otherwise treat the viewport as square (`safeWidth`) so sizing still succeeds.
      : safeWidth;

  // Pick the shorter screen side (`Math.min`) so portrait and landscape orientations produce the same logo size.
  const minDimension = safeHeight > 0 ? Math.min(safeWidth, safeHeight) : safeWidth;

  // Take 48% of `minDimension` and clamp it between a minimum of `160px` and a maximum of `240px`.
  const iconWidth = Math.min(Math.max(minDimension * 0.48, 160), 240);

  // Derive `iconHeight` from `iconWidth` using the exact `545 / 760` aspect ratio of `X5_STARTUP_SPLASH_VIEW_BOX`.
  const iconHeight = iconWidth * (545 / 760);

  // Return the calculated pixel dimensions used to style the `<Animated.View>` logo wrapper.
  return { iconWidth, iconHeight };
}

// ----------------------------------------------------------------------------
// SECTION 5: THE `X5StartupSplash` UI COMPONENT
// ----------------------------------------------------------------------------
/**
 * Renders the full-screen branded X5 startup splash screen with adaptive
 * dark/light theming, responsive SVG scaling, and Reduce-Motion-aware animation.
 */
export const X5StartupSplash: React.FC<X5StartupSplashProps> = ({
  // Optional caller-provided theme override ('dark' | 'light').
  theme,

  // Whether to reveal the logo once and hold steady (`true`) or play a pulse cycle (`false`, default).
  singleSplash = false,

  // Optional layout callback triggered as soon as the root container mounts and measures on screen.
  onLayout,
}) => {
  // ---- Step 5.1: Resolve theme, screen dimensions, and animation state ------
  // Read the OS-level color scheme ('dark', 'light', or null/unspecified).
  const systemScheme = useColorScheme();

  // Use the explicit `theme` prop if given; otherwise use `'light'` only when the OS reports `'light'`, defaulting to `'dark'`.
  const resolvedTheme = theme ?? (systemScheme === 'light' ? 'light' : 'dark');

  // Boolean shorthand (`true` when rendering the light palette, `false` when rendering the dark palette).
  const isLight = resolvedTheme === 'light';

  // Read live window `width` and `height` so the logo resizes automatically if the screen rotates.
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  // Compute the clamped `{ iconWidth, iconHeight }` for the current screen dimensions.
  const { iconWidth, iconHeight } = resolveX5StartupSplashDimensions(
    // Pass current viewport width in points.
    screenWidth,

    // Pass current viewport height in points.
    screenHeight,
  );

  // Create and persist a single `Animated.Value` starting at `0` (`0` = initial/dim state, `1` = full brightness/scale).
  const pulse = useRef(new Animated.Value(0)).current;

  // Track whether the user has enabled "Reduce Motion" in OS accessibility settings (defaults to `false` until resolved).
  const [reduceMotion, setReduceMotion] = useState(false);

  // ---- Step 5.2: Query and subscribe to OS "Reduce Motion" setting ----------
  // Run once on mount to read the initial OS Reduce Motion flag and listen for runtime toggles.
  useEffect(() => {
    // Guard flag to prevent calling `setReduceMotion` if the splash unmounts before the async query resolves.
    let mounted = true;

    // Query the current OS Reduce Motion setting asynchronously.
    AccessibilityInfo.isReduceMotionEnabled()

      // Handle the resolved boolean flag from the native accessibility bridge.
      .then((enabled) => {
        // Update `reduceMotion` state only if this component is still mounted.
        if (mounted) setReduceMotion(Boolean(enabled));
      })

      // Ignore unexpected platform errors and keep the default `false` state.
      .catch(() => undefined);

    // Subscribe to live OS changes in case the user toggles Reduce Motion while the splash is visible.
    const subscription = AccessibilityInfo.addEventListener(
      // Native accessibility event name for Reduce Motion state changes.
      'reduceMotionChanged',

      // Immediately update React state with the new boolean setting.
      (enabled) => setReduceMotion(Boolean(enabled)),
    );

    // Cleanup on unmount: mark unmounted and remove the accessibility event listener.
    return () => {
      // Prevent any in-flight `isReduceMotionEnabled()` promise from updating state after unmount.
      mounted = false;

      // Remove the native event listener if present.
      subscription?.remove?.();
    };

  // Empty dependency array: run once when the splash mounts and clean up when it unmounts.
  }, []);

  // ---- Step 5.3: Start and clean up the active animation mode ---------------
  // Re-run whenever `pulse`, `reduceMotion`, or `singleSplash` changes.
  useEffect(() => {
    // Mode A (Reduce Motion enabled): disable all motion and show the logo at full opacity and scale (`1`).
    if (reduceMotion) {
      // Stop any currently running native animation on `pulse`.
      pulse.stopAnimation();

      // Jump `pulse` straight to `1` so the logo renders static and fully visible.
      pulse.setValue(1);

      // Exit early; no animation timer is started in Reduce Motion mode.
      return;
    }

    // Mode B (`singleSplash === true`): fade and scale in once over `380ms`, then hold steady at `1`.
    if (singleSplash) {
      // Reset `pulse` to `0` (`opacity: 0.42`, `scale: 0.92`) before starting the entrance reveal.
      pulse.setValue(0);

      // Build a single native-driver timing animation from `0` to `1` over `380ms`.
      const reveal = Animated.timing(pulse, {
        toValue: 1, // Animate `pulse` to `1` (full opacity `1` and normal scale `1`).
        duration: 380, // Complete the smooth entrance reveal in `380ms`.
        easing: Easing.out ? Easing.out(Easing.ease) : Easing.inOut(Easing.ease), // Decelerate smoothly at the end (falling back to `inOut` in test mocks).
        useNativeDriver: true, // Run on the native UI thread so JS startup work never blocks the animation.
      });

      // Start the single-splash reveal animation immediately.
      reveal.start();

      // Stop the reveal animation if the splash unmounts or changes mode before `380ms`.
      return () => reveal.stop();
    }

    // Mode C (default pulse mode): play one `1400ms` pulse cycle (`0 -> 1` in `700ms`, then `1 -> 0` in `700ms`).
    pulse.setValue(0);

    // Wrap the two-step up-and-down sequence in a single-iteration `Animated.loop`.
    const loop = Animated.loop(
      // Run the upward timing step followed immediately by the downward timing step.
      Animated.sequence([
        // First half (`700ms`): brighten (`0.32 -> 1`) and expand (`0.94 -> 1.04`).
        Animated.timing(pulse, {
          // Target peak pulse value (`1`).
          toValue: 1,

          // Duration of the upward half-cycle (`700ms`).
          duration: X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS,

          // Smooth ease-in-out acceleration and deceleration curve.
          easing: Easing.inOut(Easing.ease),

          // Offload animation execution to the native UI thread.
          useNativeDriver: true,
        }),

        // Second half (`700ms`): dim (`1 -> 0.32`) and contract (`1.04 -> 0.94`).
        Animated.timing(pulse, {
          // Return `pulse` back to `0`.
          toValue: 0,

          // Duration of the downward half-cycle (`700ms`).
          duration: X5_STARTUP_SPLASH_PULSE_HALF_DURATION_MS,

          // Smooth ease-in-out acceleration and deceleration curve.
          easing: Easing.inOut(Easing.ease),

          // Offload animation execution to the native UI thread.
          useNativeDriver: true,
        }),
      ]),

      // Run exactly `1` pulse cycle (`iterations: 1`).
      { iterations: 1 },
    );

    // Start the pulse animation loop now.
    loop.start();

    // Stop the pulse animation loop on unmount or mode change.
    return () => loop.stop();

  // Re-evaluate animation mode only if `pulse`, `reduceMotion`, or `singleSplash` changes.
  }, [pulse, reduceMotion, singleSplash]);

  // ---- Step 5.4: Map `pulse` (`0..1`) to UI `opacity` and `scale` -----------
  // Map `pulse` (`0 -> 1`) to logo opacity: `0.42 -> 1` in `singleSplash` mode, or `0.32 -> 1` in pulse mode.
  const animatedOpacity = pulse.interpolate({
    // Input `pulse` domain `[0, 1]`.
    inputRange: [0, 1],

    // Output opacity range (`[0.42, 1]` for singleSplash or `[0.32, 1]` for default pulse).
    outputRange: singleSplash ? [0.42, 1] : [0.32, 1],
  });

  // Map `pulse` (`0 -> 1`) to logo scale: `0.92 -> 1` in `singleSplash` mode, or `0.94 -> 1.04` in pulse mode.
  const animatedScale = pulse.interpolate({
    // Input `pulse` domain `[0, 1]`.
    inputRange: [0, 1],

    // Output scale factor range (`[0.92, 1]` for singleSplash or `[0.94, 1.04]` for default pulse).
    outputRange: singleSplash ? [0.92, 1] : [0.94, 1.04],
  });

  // When Reduce Motion is active, bypass `animatedOpacity` and lock UI opacity to static `1`.
  const opacity = reduceMotion ? 1 : animatedOpacity;

  // When Reduce Motion is active, bypass `animatedScale` and lock UI scale to static `1`.
  const scale = reduceMotion ? 1 : animatedScale;

  // ---- Step 5.5: Select active theme colors for the UI ----------------------
  // Pick the active color palette (`light` or `dark`) from `X5_STARTUP_SPLASH_THEMES`.
  const palette = isLight ? X5_STARTUP_SPLASH_THEMES.light : X5_STARTUP_SPLASH_THEMES.dark;

  // Extract the background color, "X" wing fill color, and "5" emblem / glow color.
  const { backgroundColor, wingFill, fiveFill } = palette;

  // ---- Step 5.6: Render the UI on screen ------------------------------------
  return (
    // Full-screen root container: paints the themed backdrop (`#0a0c10` or `#f0f2f5`) and centers the X5 logo on screen.
    <View

      // Combine static centering layout (`styles.container`) with the active theme's `backgroundColor`.
      style={[styles.container, { backgroundColor }]}

      // Fire `onLayout` as soon as the container finishes measuring on screen so the native boot splash can hide cleanly.
      onLayout={onLayout}

      // Group the splash container as a single accessible element for VoiceOver and TalkBack.
      accessible

      // Announce to screen readers that this screen represents an active loading progress indicator.
      accessibilityRole="progressbar"

      // Spoken label read aloud by screen readers while the app is starting up.
      accessibilityLabel="Loading application"
    >
      {/* System StatusBar: syncs top clock/wifi/battery icon colors and Android bar background with the splash theme. */}
      <StatusBar

        // Show dark icons on the light `#f0f2f5` splash background, and light (white) icons on the dark `#0a0c10` background.
        barStyle={isLight ? 'dark-content' : 'light-content'}

        // Set the Android status bar background color to match the splash backdrop (`as Record` satisfies cross-platform TS types).
        {...({ backgroundColor } as Record<string, unknown>)}
      />

      {/* Animated logo wrapper: applies responsive width/height, animated opacity & scale, and the iOS green glow shadow. */}
      <Animated.View
        style={[
          // Static iOS ambient glow shadow properties (`shadowOffset`, `shadowOpacity`, `shadowRadius`).
          styles.iconWrapper,

          // Dynamic responsive dimensions, animated opacity/scale transform, and green glow color.
          {
            // Responsive logo width in points (`160..240`).
            width: iconWidth,

            // Responsive logo height preserving the `760:545` aspect ratio.
            height: iconHeight,

            // Current logo opacity (`1` in Reduce Motion, or interpolated `animatedOpacity`).
            opacity,

            // Current logo zoom scale (`1` in Reduce Motion, or interpolated `animatedScale`).
            transform: [{ scale }],

            // Tint the iOS ambient shadow glow with the same green hex color as the "5" mark.
            shadowColor: fiveFill,
          },
        ]}
      >
        {/* Vector SVG canvas: stretches to fill `<Animated.View>` and maps coordinates to `15 145 760 545`. */}
        <Svg

          // Fill 100% of `iconWidth` on the wrapper `<Animated.View>`.
          width="100%"

          // Fill 100% of `iconHeight` on the wrapper `<Animated.View>`.
          height="100%"

          // Coordinate window framing the X5 vector paths.
          viewBox={X5_STARTUP_SPLASH_VIEW_BOX}

          // Disable default SVG container fill so each `<Path>` uses its own explicit `fill` color.
          fill="none"
        >
          {/* Vector Path 1: renders the four "X" wing segments in `#e2e8f0` (dark mode) or `#334155` (light mode). */}
          <Path d={WING_PATH} fill={wingFill} />

          {/* Vector Path 2: renders the centered "5" emblem in `#7cc623` (dark mode) or `#4d9e14` (light mode). */}
          <Path d={FIVE_PATH} fill={fiveFill} />
        </Svg>
      </Animated.View>
    </View>
  );
};

// ----------------------------------------------------------------------------
// SECTION 6: STATIC UI STYLESHEET
// ----------------------------------------------------------------------------

// Static layout and shadow styles compiled once at module load.
const styles = StyleSheet.create({
  // Full-screen outer `<View>` layout style.
  container: {
    // Expand to fill all available flex space in the root viewport.
    flex: 1,

    // Span 100% of the viewport width.
    width: '100%',

    // Span 100% of the viewport height.
    height: '100%',

    // Center the X5 logo horizontally on screen.
    alignItems: 'center',

    // Center the X5 logo vertically on screen.
    justifyContent: 'center',

    // Keep 24pt of breathing room between the logo and screen edges.
    padding: 24,
  },

  // Ambient green glow shadow behind the `<Animated.View>` logo wrapper (rendered on iOS).
  iconWrapper: {
    // Keep the glow centered directly behind the X5 logo (`0` horizontal and `0` vertical offset).
    shadowOffset: { width: 0, height: 0 },

    // Set glow intensity to 36% opacity.
    shadowOpacity: 0.36,

    // Spread the glow softly with an 18pt blur radius.
    shadowRadius: 18,
  },
});

// ----------------------------------------------------------------------------
// SECTION 7: DEFAULT EXPORT
// ----------------------------------------------------------------------------

// Export `X5StartupSplash` as the default export as well as a named export for caller convenience.
export default X5StartupSplash;
