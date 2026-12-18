/**
 * ============================================================================
 *  FILE: src/components/X5StartupSplash.test.ts
 * ============================================================================
 *  What this file does (in simple words)
 *  -------------------------------------
 *  This is an automated test file for `src/components/X5StartupSplash.tsx`.
 *  NOTE ON UI: This file is purely for automated logical/verification testing
 *  on a developer's computer (or CI server). It is NOT bundled into the mobile
 *  app and does NOT directly render or run anything on the phone's UI.
 *
 *  How to run only this file (from the project root folder)
 *  --------------------------------------------------------
 *    node ./scripts/run-tsx-cli.js --test src/components/X5StartupSplash.test.ts
 *
 *  How this test runs a React Native component in Node.js without a phone
 *  ----------------------------------------------------------------------
 *  `X5StartupSplash.tsx` imports `react`, `react-native`, and `react-native-svg`,
 *  which normally require a mobile runtime. To test the component in plain Node:
 *    1. `readSource(...)` reads `src/components/X5StartupSplash.tsx` from disk as UTF-8 text.
 *    2. `ts.transpileModule(...)` compiles the TypeScript + JSX source into plain
 *       CommonJS JavaScript (`React.createElement(...)` calls).
 *    3. `runInNewContext(...)` executes that compiled JavaScript inside an isolated
 *       Node VM sandbox with a custom `require(...)` function.
 *    4. The custom `require(...)` injects lightweight in-memory mocks for `react`,
 *       `react-native`, and `react-native-svg` that record hook state, animation
 *       calls (`Animated.timing`, `Animated.loop`, `pulse.interpolate`), and return
 *       plain JSON-inspectable element trees (`{ type, props }`).
 *
 *  What the 3 tests verify
 *  -----------------------
 *    Test 1 - Exact SVG geometry (`viewBox`, `WING_PATH`, `FIVE_PATH`), dark and
 *             light theme color palettes, responsive 48% width calculation, and
 *             the default 1400ms (700ms up + 700ms down) native-driver pulse loop.
 *    Test 2 - OS "Reduce Motion" accessibility support (disables the loop and locks
 *             `pulse = 1`, `opacity = 1`, `scale = 1`) and responsive logo width
 *             clamping between `160px` (small phones) and `240px` (tablets) at a
 *             strict `760:545` aspect ratio.
 *    Test 3 - Source-level integration contract verifying that `app/_layout.tsx`
 *             wires `X5StartupSplash` into `StartupLogoScreen` with `SplashScreen.hideAsync()`
 *             and that `app.json` configures a dark boot splash background (`#0a0c10`)
 *             for a flash-free handoff.
 * ============================================================================
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS
// ----------------------------------------------------------------------------

// Node's strict assertion module: throws a test failure whenever an expected value does not strictly match.
import assert from 'node:assert/strict';

// Synchronous file-system reader used to load source files (`X5StartupSplash.tsx`, `app/_layout.tsx`, `app.json`) as text.
import { readFileSync } from 'node:fs';

// Path resolver used to join `process.cwd()` with a relative project file path.
import { resolve } from 'node:path';

// Node's built-in test runner registration function (`test(name, fn)`).
import test from 'node:test';

// Node's VM sandbox runner used to execute transpiled component code with custom mocked `require(...)` modules.
import { runInNewContext } from 'node:vm';

// The TypeScript compiler API used to transpile `.tsx` (TypeScript + JSX) into runnable CommonJS JavaScript on the fly.
import ts from 'typescript';

// ----------------------------------------------------------------------------
// SECTION 2: SOURCE READER & EXPECTED SVG GEOMETRY CONSTANTS
// ----------------------------------------------------------------------------

// Helper function that resolves `filePath` from the project root (`process.cwd()`) and returns its UTF-8 text content.
const readSource = (filePath: string) =>
  // Read the resolved file path synchronously as a UTF-8 string.
  readFileSync(resolve(process.cwd(), filePath), 'utf8');

// Expected SVG path string for the four "X" wing shapes of the X5 logo; kept as an independent copy so accidental edits fail Test 1.
const EXPECTED_WING_PATH =
  // Exact SVG path commands (`M`, `L`, `C`, `Z`) defining the two slanted bars and two curved wings of the "X".
  'M137 172L264.5 172L413 342.5L289.5 342.5Z M372 480.5L501.5 480.5L654.5 650.5L525.5 650.5Z M456.5 390L555 390C625 314 700 232 766 161C769.5 157.5 767 155.5 761 158.5C718 184.5 672 202 610 202L512 201.5C484 201.5 466 224 459 250C456.5 260 460 265 470 264.5L526 263C552 263 559 279 544 296L456.5 390Z M335 450L236.5 450C166.5 526 91.5 608 25.5 679C22 682.5 24.5 684.5 30.5 681.5C73.5 655.5 119.5 638 181.5 638L279.5 638.5C307.5 638.5 325.5 616 332.5 590C335 580 331.5 575 321.5 575.5L265.5 577C239.5 577 232.5 561 247.5 544L335 450Z';

// Expected SVG path string for the centered green "5" emblem; kept as an independent copy so accidental edits fail Test 1.
const EXPECTED_FIVE_PATH =
  // Exact SVG path commands (`M`, `L`, `C`, `Z`) defining the geometric "5" at the center of the X5 mark.
  'M355 367L432.5 367L425 388.5L374.5 388.5L374.5 397L410 397C429 397 438.5 408 438.5 428.5C438.5 449.5 428 460.5 409 460.5L382 460.5C364.5 460.5 355 449 355 432L374.5 432C374.5 437.5 378.5 439.5 385 439.5L408 439.5C416 439.5 419.5 435.5 419.5 428.5C419.5 421.5 416 418 408 418L355 418L355 367Z';

// ----------------------------------------------------------------------------
// SECTION 3: SANDBOX MODULE LOADER (`loadSplashModule`)
// ----------------------------------------------------------------------------

// Compiles `X5StartupSplash.tsx` and loads it into an isolated VM sandbox configured with simulated device settings.
function loadSplashModule(options?: {
  // Simulated OS color scheme returned by `useColorScheme()` ('dark', 'light', or null).
  colorScheme?: 'dark' | 'light' | null;

  // Simulated screen width in points returned by `useWindowDimensions()`.
  width?: number;

  // Simulated screen height in points returned by `useWindowDimensions()`.
  height?: number;

  // Simulated OS "Reduce Motion" accessibility state returned by `AccessibilityInfo.isReduceMotionEnabled()`.
  reduceMotion?: boolean;
}) {
  // Default simulated OS color scheme to `'dark'` when not provided by the caller.
  const colorScheme = options?.colorScheme ?? 'dark';

  // Default simulated screen width to `390` points (standard phone width) when not provided.
  const width = options?.width ?? 390;

  // Default simulated screen height to `844` points (standard phone height) when not provided.
  const height = options?.height ?? 844;

  // Track the simulated Reduce Motion boolean state, defaulting to `false` (animations enabled).
  let reduceMotionState = options?.reduceMotion ?? false;

  // Array recording the configuration object passed to every `Animated.timing(value, config)` call.
  const timingCalls: Array<Record<string, unknown>> = [];

  // Counter tracking how many times `Animated.loop(...).start()` was invoked.
  let loopStarts = 0;

  // Counter tracking how many times `Animated.loop(...).stop()` was invoked.
  let loopStops = 0;

  // Tracks the latest numeric value stored in the component's `pulse` (`MockAnimatedValue`) instance.
  let pulseValue = 0;

  // ---- Lightweight mock of the `react` module -------------------------------
  // Provides minimal synchronous implementations of `useRef`, `useState`, `useEffect`, and `createElement`.
  const react = {
    // Mock `useRef`: wraps the initial value inside `{ current: initial }`.
    useRef: (initial: unknown) => ({ current: initial }),

    // Mock `useState`: returns `[reduceMotionState, setter]` so the component reads and updates `reduceMotionState`.
    useState: (initial: unknown) => [
      // Current state value (`reduceMotionState` if defined, otherwise the hook's `initial` argument).
      reduceMotionState ?? initial,

      // State setter function that updates `reduceMotionState` in place.
      (next: boolean) => {
        // Store the new boolean state value.
        reduceMotionState = next;
      },
    ],

    // Mock `useEffect`: executes the effect callback synchronously during render so animation setup runs immediately.
    useEffect: (effect: () => void | (() => void)) => {
      // Invoke the effect body right away.
      effect();
    },

    // Mock `createElement`: returns a plain `{ type, props }` object representing each JSX node instead of mounting native views.
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
      // The element tag name or component reference (e.g., `'View'`, `'StatusBar'`, `'Animated.View'`, `'Svg'`, `'Path'`).
      type,

      // Merge the element's props with its `children` array so tests can traverse the rendered tree.
      props: { ...(props ?? {}), children },
    }),
  };

  // ---- Lightweight mock of React Native's `Animated.Value` ------------------
  // Records numeric updates (`setValue`) and interpolation mappings (`interpolate`) for test assertions.
  class MockAnimatedValue {
    // Holds the current numeric value of this `Animated.Value`.
    value: number;

    // Stores every `{ inputRange, outputRange }` config passed to `.interpolate(...)`.
    interpolations: Array<{ inputRange: number[]; outputRange: number[] }> = [];

    // Initializes the animated value when `new Animated.Value(initial)` is called.
    constructor(initial: number) {
      // Save the starting number on the instance.
      this.value = initial;

      // Also mirror the starting number to `pulseValue` for outer test inspection.
      pulseValue = initial;
    }

    // Updates the animated number when `pulse.setValue(next)` is called.
    setValue(next: number) {
      // Save the new value on the instance.
      this.value = next;

      // Also mirror the new value to `pulseValue` so tests can assert `reduced.pulseValue === 1`.
      pulseValue = next;
    }

    // No-op stub for `pulse.stopAnimation()` called when Reduce Motion is enabled.
    stopAnimation() {}

    // Records and returns the interpolation config object directly so style assertions can inspect `inputRange` and `outputRange`.
    interpolate(config: { inputRange: number[]; outputRange: number[] }) {
      // Append the interpolation config to the instance's `interpolations` history list.
      this.interpolations.push(config);

      // Return the config object itself as the stand-in animated style value.
      return config;
    }
  }

  // ---- Transpile and execute `src/components/X5StartupSplash.tsx` -----------
  // Create the `exports` object that the CommonJS module will populate inside the VM.
  const exports: Record<string, any> = {};

  // Wrap `exports` in a `module` container matching Node's CommonJS `module.exports` shape.
  const moduleObj = { exports };

  // Read `src/components/X5StartupSplash.tsx` from disk and compile it from TypeScript + JSX into CommonJS JavaScript.
  const transpiled = ts.transpileModule(readSource('src/components/X5StartupSplash.tsx'), {
    // Configure the TypeScript compiler options for the sandbox environment.
    compilerOptions: {
      // Emit CommonJS (`require` / `exports`) so `runInNewContext` can supply dependencies via a custom `require`.
      module: ts.ModuleKind.CommonJS,

      // Transform JSX tags (`<View>`, `<Svg>`, etc.) into `React.createElement(...)` calls.
      jsx: ts.JsxEmit.React,

      // Target ES2020 JavaScript syntax supported natively by Node.js.
      target: ts.ScriptTarget.ES2020,
    },

    // Extract the compiled JavaScript source string from the compiler output.
  }).outputText;

  // Execute the compiled JavaScript inside a fresh VM context with only `exports`, `module`, and our custom `require`.
  runInNewContext(transpiled, {
    // Expose `exports` to the CommonJS module.
    exports,

    // Expose `module` (`{ exports }`) to the CommonJS module.
    module: moduleObj,

    // Custom `require` interceptor that supplies mocked modules when imported by `X5StartupSplash.tsx`.
    require: (name: string) => {
      // When `X5StartupSplash.tsx` imports `'react'`, return our mock `react` object (both named and `default`).
      if (name === 'react') {
        // Return named hooks (`useRef`, `useState`, `useEffect`, `createElement`) plus `default: react`.
        return {
          // Spread all mock React functions as top-level properties.
          ...react,

          // Provide `default` for `import React from 'react'`.
          default: react,
        };
      }

      // When `X5StartupSplash.tsx` imports `'react-native'`, return mocks for all React Native APIs it uses.
      if (name === 'react-native') {
        // Return the mocked React Native primitives and hooks.
        return {
          // Mock `AccessibilityInfo` API used to query and listen for OS Reduce Motion changes.
          AccessibilityInfo: {
            // Return a resolved promise with the test's current `reduceMotionState` boolean.
            isReduceMotionEnabled: () => Promise.resolve(reduceMotionState),

            // Return a dummy subscription object with a no-op `remove()` cleanup method.
            addEventListener: () => ({ remove() {} }),
          },

          // Mock `Animated` namespace used to drive the logo pulse animation.
          Animated: {
            // Provide `MockAnimatedValue` as `Animated.Value`.
            Value: MockAnimatedValue,

            // Represent `<Animated.View>` as the string tag `'Animated.View'` in the virtual element tree.
            View: 'Animated.View',

            // Record each `Animated.timing(_val, config)` call in `timingCalls` and return a descriptor object.
            timing: (_val: unknown, config: Record<string, unknown>) => {
              // Save the timing configuration (`toValue`, `duration`, `easing`, `useNativeDriver`) for assertions.
              timingCalls.push(config);

              // Return a lightweight descriptor representing this timing step.
              return { type: 'timing', config };
            },

            // Wrap an array of animation steps into a sequence descriptor object.
            sequence: (steps: unknown[]) => ({ type: 'sequence', steps }),

            // Wrap an animation into a controllable loop descriptor that increments `loopStarts` and `loopStops`.
            loop: (animation: unknown) => ({
              // Tag this descriptor as a loop animation.
              type: 'loop',

              // Keep a reference to the inner animation sequence.
              animation,

              // Increment `loopStarts` whenever `loop.start()` is called by the component.
              start() {
                // Count one loop start.
                loopStarts += 1;
              },

              // Increment `loopStops` whenever `loop.stop()` is called by effect cleanup.
              stop() {
                // Count one loop stop.
                loopStops += 1;
              },
            }),
          },

          // Mock `Easing` curves as readable strings so tests can assert `easing: 'inOut(ease)'`.
          Easing: {
            // Base ease curve identifier string.
            ease: 'ease',

            // Format `Easing.inOut(fn)` as the string `'inOut(ease)'` for straightforward equality checks.
            inOut: (fn: unknown) => `inOut(${String(fn)})`,
          },

          // Represent `<StatusBar>` as the string tag `'StatusBar'` in the virtual element tree.
          StatusBar: 'StatusBar',

          // Mock `StyleSheet.create` as an identity function that returns the style object unchanged.
          StyleSheet: {
            // Return the passed-in styles dictionary directly.
            create: <T,>(styles: T): T => styles,
          },

          // Mock `useColorScheme` returning the test's configured `colorScheme` ('dark' | 'light' | null).
          useColorScheme: () => colorScheme,

          // Mock `useWindowDimensions` returning the test's configured `{ width, height }`.
          useWindowDimensions: () => ({ width, height }),

          // Represent `<View>` as the string tag `'View'` in the virtual element tree.
          View: 'View',
        };
      }

      // When `X5StartupSplash.tsx` imports `'react-native-svg'`, return string tag names for `<Svg>` and `<Path>`.
      if (name === 'react-native-svg') {
        // Return both default and named `Svg` plus `Path` as string identifiers.
        return {
          // Default export `import Svg from 'react-native-svg'`.
          default: 'Svg',

          // Named export `Svg`.
          Svg: 'Svg',

          // Named export `Path`.
          Path: 'Path',
        };
      }

      // Fail immediately if `X5StartupSplash.tsx` ever imports an unexpected module not mocked above.
      throw new Error(`Unexpected module required in X5StartupSplash: ${name}`);
    },
  });

  // Return the loaded module's exports along with live inspection getters for animation state.
  return {
    // All named and default exports from `X5StartupSplash.tsx`.
    exports: moduleObj.exports,

    // Array of recorded `Animated.timing` configuration objects.
    timingCalls,

    // Live getter returning how many times `loop.start()` has been called.
    get loopStarts() {
      // Return the current `loopStarts` count.
      return loopStarts;
    },

    // Live getter returning how many times `loop.stop()` has been called.
    get loopStops() {
      // Return the current `loopStops` count.
      return loopStops;
    },

    // Live getter returning the current numeric value inside `pulse` (`MockAnimatedValue`).
    get pulseValue() {
      // Return the latest `pulseValue`.
      return pulseValue;
    },
  };
}

// ----------------------------------------------------------------------------
// SECTION 4: AUTOMATED TEST CASES
// ----------------------------------------------------------------------------

// ---- Test 1: SVG geometry, dark & light palettes, and 1400ms pulse loop ----
test('X5StartupSplash renders exact SVG geometry and dark/light theme palettes', () => {
  // Load `X5StartupSplash` into the sandbox simulating a dark-mode phone with a 400x800 screen.
  const splashModule = loadSplashModule({
    // Simulate system dark mode.
    colorScheme: 'dark',

    // Simulate a 400pt screen width (`400 * 0.48 = 192pt` logo width).
    width: 400,

    // Simulate an 800pt screen height.
    height: 800,
  });

  // Destructure `exports` (component + constants) and `timingCalls` from the loaded sandbox module.
  const { exports, timingCalls } = splashModule;

  // Verify the exported SVG `viewBox` constant matches `'15 145 760 545'` exactly.
  assert.equal(exports.X5_STARTUP_SPLASH_VIEW_BOX, '15 145 760 545');

  // Verify the exported `WING_PATH` constant matches `EXPECTED_WING_PATH` character for character.
  assert.equal(exports.WING_PATH, EXPECTED_WING_PATH);

  // Verify the exported `FIVE_PATH` constant matches `EXPECTED_FIVE_PATH` character for character.
  assert.equal(exports.FIVE_PATH, EXPECTED_FIVE_PATH);

  // Render `X5StartupSplash({ theme: 'dark' })` and normalize the VM object tree via JSON round-trip.
  const darkTree = JSON.parse(JSON.stringify(exports.X5StartupSplash({ theme: 'dark' })));

  // Verify the root element is a `<View>`.
  assert.equal(darkTree.type, 'View');

  // Verify the root `<View>` exposes `accessibilityRole="progressbar"` for screen readers.
  assert.equal(darkTree.props.accessibilityRole, 'progressbar');

  // Verify the root `<View>` announces `'Loading application'` to assistive technologies.
  assert.equal(darkTree.props.accessibilityLabel, 'Loading application');

  // Verify the dynamic theme style (`style[1]`) sets the dark background color `#0a0c10`.
  assert.deepEqual(darkTree.props.style[1], { backgroundColor: '#0a0c10' });

  // Extract the two direct child elements of the root `<View>`: `<StatusBar>` and `<Animated.View>`.
  const [darkStatusBar, darkAnimatedView] = darkTree.props.children;

  // Verify dark mode uses `'light-content'` (white status bar icons) for contrast against `#0a0c10`.
  assert.equal(darkStatusBar.props.barStyle, 'light-content');

  // Verify deprecated Android StatusBar.backgroundColor is omitted under RN 0.88+ edge-to-edge (root View paints #0a0c10).
  assert.equal(darkStatusBar.props.backgroundColor, undefined);

  // Read the dynamic style object (`style[1]`) applied to `<Animated.View>`.
  const darkWrapperStyle = darkAnimatedView.props.style[1];

  // Verify logo width is 48% of the shorter screen dimension (`400 * 0.48 = 192`).
  assert.equal(darkWrapperStyle.width, 192);

  // Verify logo height preserves the `760:545` viewBox aspect ratio (`192 * (545 / 760)`).
  assert.equal(darkWrapperStyle.height, 192 * (545 / 760));

  // Verify the iOS glow `shadowColor` uses the dark-theme green (`#7cc623`).
  assert.equal(darkWrapperStyle.shadowColor, '#7cc623');

  // Verify `opacity` interpolates `pulse` from `[0, 1]` to `[0.32, 1]` in default pulse mode.
  assert.deepEqual(darkWrapperStyle.opacity, {
    // Input `pulse` range from `0` (dim) to `1` (bright).
    inputRange: [0, 1],

    // Output opacity range from `0.32` to `1`.
    outputRange: [0.32, 1],
  });

  // Verify `transform` scales the logo from `0.94` (at `pulse = 0`) to `1.04` (at `pulse = 1`).
  assert.deepEqual(darkWrapperStyle.transform, [
    // First transform entry is the animated `scale` object.
    {
      // Animated scale interpolation configuration.
      scale: {
        // Input `pulse` range from `0` to `1`.
        inputRange: [0, 1],

        // Output scale range from `0.94` (6% smaller) to `1.04` (4% larger).
        outputRange: [0.94, 1.04],
      },
    },
  ]);

  // Extract the `<Svg>` element rendered inside `<Animated.View>`.
  const darkSvg = darkAnimatedView.props.children[0];

  // Verify `<Svg>` uses the exact `'15 145 760 545'` coordinate `viewBox`.
  assert.equal(darkSvg.props.viewBox, '15 145 760 545');

  // Extract the two `<Path>` children inside `<Svg>`: the "X" wings and the "5" mark.
  const [darkWingPath, darkFivePath] = darkSvg.props.children;

  // Verify the first `<Path>` draws `EXPECTED_WING_PATH`.
  assert.equal(darkWingPath.props.d, EXPECTED_WING_PATH);

  // Verify the dark-theme wing fill color is light slate grey (`#e2e8f0`).
  assert.equal(darkWingPath.props.fill, '#e2e8f0');

  // Verify the second `<Path>` draws `EXPECTED_FIVE_PATH`.
  assert.equal(darkFivePath.props.d, EXPECTED_FIVE_PATH);

  // Verify the dark-theme "5" fill color is bright brand green (`#7cc623`).
  assert.equal(darkFivePath.props.fill, '#7cc623');

  // Verify the 1400ms (`700ms` up + `700ms` down) native-driver pulse loop was started.
  assert.ok(splashModule.loopStarts >= 1);

  // Verify both timing steps (upward pulse and downward pulse) were registered.
  assert.equal(timingCalls.length >= 2, true);

  // Verify Step 1 animates `pulse` to `1` over `700ms` with `Easing.inOut(Easing.ease)` and `useNativeDriver: true`.
  assert.deepEqual(JSON.parse(JSON.stringify(timingCalls[0])), {
    // Animate up to peak brightness/scale (`1`).
    toValue: 1,

    // First half duration is `700` ms.
    duration: 700,

    // Smooth ease-in-out curve.
    easing: 'inOut(ease)',

    // Run on the native UI thread so JS startup work never stutters the animation.
    useNativeDriver: true,
  });

  // Verify Step 2 animates `pulse` back to `0` over `700ms` with `Easing.inOut(Easing.ease)` and `useNativeDriver: true`.
  assert.deepEqual(JSON.parse(JSON.stringify(timingCalls[1])), {
    // Animate back down to `0`.
    toValue: 0,

    // Second half duration is `700` ms.
    duration: 700,

    // Smooth ease-in-out curve.
    easing: 'inOut(ease)',

    // Run on the native UI thread.
    useNativeDriver: true,
  });

  // Render `X5StartupSplash({ theme: 'light' })` and verify the light theme color palette.
  const lightTree = JSON.parse(JSON.stringify(exports.X5StartupSplash({ theme: 'light' })));

  // Verify the outer `<View>` background color switches to light grey (`#f0f2f5`).
  assert.deepEqual(lightTree.props.style[1], { backgroundColor: '#f0f2f5' });

  // Extract `<StatusBar>` and `<Animated.View>` from the light-theme element tree.
  const [lightStatusBar, lightAnimatedView] = lightTree.props.children;

  // Verify light mode uses `'dark-content'` (dark status bar icons) so icons remain legible on `#f0f2f5`.
  assert.equal(lightStatusBar.props.barStyle, 'dark-content');

  // Verify deprecated Android StatusBar.backgroundColor is omitted under RN 0.88+ edge-to-edge (root View paints #f0f2f5).
  assert.equal(lightStatusBar.props.backgroundColor, undefined);

  // Verify the iOS glow `shadowColor` uses the darker light-theme green (`#4d9e14`).
  assert.equal(lightAnimatedView.props.style[1].shadowColor, '#4d9e14');

  // Extract `<Svg>` and its two `<Path>` children from the light-theme tree.
  const lightSvg = lightAnimatedView.props.children[0];

  // Destructure the wing `<Path>` and the "5" `<Path>`.
  const [lightWingPath, lightFivePath] = lightSvg.props.children;

  // Verify the light-theme wing fill color is dark slate (`#334155`).
  assert.equal(lightWingPath.props.fill, '#334155');

  // Verify the light-theme "5" fill color is darker green (`#4d9e14`).
  assert.equal(lightFivePath.props.fill, '#4d9e14');
});

// ---- Test 2: Reduce Motion accessibility & responsive dimension clamping ---
test('X5StartupSplash respects reduceMotion and clamps responsive icon dimensions', () => {
  // Load `X5StartupSplash` simulating a small phone (320x568) with OS "Reduce Motion" turned ON.
  const reduced = loadSplashModule({
    // Simulate dark mode.
    colorScheme: 'dark',

    // Simulate a 320pt wide screen.
    width: 320,

    // Simulate a 568pt tall screen.
    height: 568,

    // Turn Reduce Motion ON (`true`).
    reduceMotion: true,
  });

  // Render `X5StartupSplash({})` with default props and normalize the returned element tree.
  const tree = JSON.parse(JSON.stringify(reduced.exports.X5StartupSplash({})));

  // Skip `<StatusBar>` (index 0) and grab `<Animated.View>` (index 1).
  const [, animatedView] = tree.props.children;

  // Read the dynamic style object (`style[1]`) on `<Animated.View>`.
  const wrapperStyle = animatedView.props.style[1];

  // Verify the pulse animation loop was NEVER started when Reduce Motion is enabled.
  assert.equal(reduced.loopStarts, 0);

  // Verify `pulse` was set immediately to `1`.
  assert.equal(reduced.pulseValue, 1);

  // Verify `opacity` is a static `1` (fully opaque, not an interpolation object).
  assert.equal(wrapperStyle.opacity, 1);

  // Verify `transform` is a static `[{ scale: 1 }]` (normal size, not an interpolation object).
  assert.deepEqual(wrapperStyle.transform, [{ scale: 1 }]);

  // Verify `resolveX5StartupSplashDimensions` clamps small screens up to the `160px` minimum width (`280 * 0.48 = 134.4 -> 160`).
  const small = reduced.exports.resolveX5StartupSplashDimensions(280, 600);

  // Minimum clamped width must be `160`.
  assert.equal(small.iconWidth, 160);

  // Height must scale proportionally by `545 / 760`.
  assert.equal(small.iconHeight, 160 * (545 / 760));

  // Verify `resolveX5StartupSplashDimensions` uses the exact 48% width on standard phones (`390 * 0.48 = 187.2`, within `[160, 240]`).
  const medium = reduced.exports.resolveX5StartupSplashDimensions(390, 844);

  // Unclamped width on a 390pt screen is `390 * 0.48` (`187.2`).
  assert.equal(medium.iconWidth, 390 * 0.48);

  // Height scales proportionally by `545 / 760`.
  assert.equal(medium.iconHeight, 390 * 0.48 * (545 / 760));

  // Verify `resolveX5StartupSplashDimensions` clamps large tablets down to the `240px` maximum width (`768 * 0.48 = 368.64 -> 240`).
  const tablet = reduced.exports.resolveX5StartupSplashDimensions(768, 1024);

  // Maximum clamped width must be `240`.
  assert.equal(tablet.iconWidth, 240);

  // Height must scale proportionally by `545 / 760`.
  assert.equal(tablet.iconHeight, 240 * (545 / 760));
});

// ---- Test 3: RootLayout & app.json startup splash handoff contract ---------
test('RootLayout wires X5StartupSplash into StartupLogoScreen with #0a0c10 native splash handoff', () => {
  // Read `app/_layout.tsx` as UTF-8 text to verify the root layout's splash wiring.
  const rootLayoutSource = readSource('app/_layout.tsx');

  // Read `app.json` as UTF-8 text to verify the native OS boot splash background color.
  const appConfigSource = readSource('app.json');

  // Verify `app/_layout.tsx` imports `X5StartupSplash` from `'../src/components/X5StartupSplash'`.
  assert.match(rootLayoutSource, /from '\.\.\/src\/components\/X5StartupSplash'/);

  // Verify `StartupLogoScreen` reads `useThemeMode()`, calls `SplashScreen.hideAsync()`, and renders `<X5StartupSplash theme={themeMode} ...>`.
  assert.match(
    // Source text of `app/_layout.tsx`.
    rootLayoutSource,

    // Pattern matching `StartupLogoScreen` body order: `useThemeMode()` -> `SplashScreen.hideAsync()` -> `<X5StartupSplash ... theme={themeMode}`.
    /function StartupLogoScreen\(\) \{[\s\S]*const themeMode = useThemeMode\(\);[\s\S]*SplashScreen\.hideAsync\(\)[\s\S]*<X5StartupSplash[\s\S]*theme=\{themeMode\}/,
  );

  // Verify `RootLayout` gates `<InnerLayout />` behind `hasHydrated && sessionRestoreComplete && fontsReady`, rendering `<StartupLogoScreen />` until all three finish.
  assert.match(
    // Source text of `app/_layout.tsx`.
    rootLayoutSource,

    // Conditional ternary rendering `<InnerLayout />` when ready or `<StartupLogoScreen />` while loading.
    /\{hasHydrated && sessionRestoreComplete && fontsReady \? <InnerLayout \/> : <StartupLogoScreen \/>\}/,
  );

  // Verify `app.json` sets the native splash `backgroundColor` to an approved dark tone (`#0a0c10`, `#0e1117`, or `#2d2c31`) so launch never flashes white.
  assert.match(
    // Source text of `app.json`.
    appConfigSource,

    // Pattern matching `"splash"` or `"expo-splash-screen"` config with dark `backgroundColor`.
    /"(?:expo-splash-screen|splash)"[\s\S]*?"backgroundColor":\s*"#(?:0a0c10|0e1117|2d2c31)"/,
  );
});
