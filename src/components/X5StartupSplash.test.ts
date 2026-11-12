/**
 * ============================================================================
 *  FILE: src/components/X5StartupSplash.test.ts
 * ============================================================================
 *  What this file is
 *  -----------------
 *  Automatic checks ("tests") for the startup splash screen that lives in
 *  X5StartupSplash.tsx. Tests are not part of the app on the phone. A
 *  developer runs them on a computer to make sure nobody broke the splash by
 *  accident.
 *
 *  How to run only this file (from the project's main folder)
 *  ----------------------------------------------------------
 *    node ./scripts/run-tsx-cli.js --test src/components/X5StartupSplash.test.ts
 *
 *  The big idea: how can a computer test a phone screen?
 *  -----------------------------------------------------
 *  The real splash needs React and React Native, and those need a phone. So
 *  this test does a trick:
 *    1. It reads X5StartupSplash.tsx as plain text.
 *    2. It converts that text from TypeScript + JSX into plain JavaScript.
 *    3. It runs that JavaScript inside a small closed room (a "sandbox").
 *    4. Inside the room it gives the splash FAKE versions of `react`,
 *       `react-native` and `react-native-svg`. The fakes draw nothing. They
 *       only write down what the splash asked them to do.
 *    5. It calls the splash like a normal function and looks at the result.
 *
 *  The 3 tests in this file
 *  ------------------------
 *    Test 1 - the logo shape, the dark / light colors and the pulse animation
 *    Test 2 - "Reduce Motion" switches the animation off; logo size limits
 *    Test 3 - the app's root file (app/_layout.tsx) and app.json really use
 *             this splash in the right way
 *
 *  The file has 4 sections. Look for the "SECTION" headings below.
 */

// ----------------------------------------------------------------------------
// SECTION 1: IMPORTS  (tools this file borrows)
// ----------------------------------------------------------------------------

// `assert` checks that something is true. If it is not, the test fails.
// The "strict" version compares values exactly.
import assert from 'node:assert/strict';
// Reads a file from the disk and gives back its text.
import { readFileSync } from 'node:fs';
// Builds a full file path from pieces.
import { resolve } from 'node:path';
// `test(name, function)` registers one test with Node's built-in test runner.
import test from 'node:test';
// Runs JavaScript text inside a fresh, closed "sandbox".
import { runInNewContext } from 'node:vm';
// The TypeScript compiler. Used here to turn TypeScript + JSX into plain JavaScript.
import ts from 'typescript';

// ----------------------------------------------------------------------------
// SECTION 2: SMALL HELPERS AND EXPECTED VALUES
// ----------------------------------------------------------------------------

// Reads a project file as text. `process.cwd()` is the folder the test was
// started from (the project's main folder), so `filePath` is written from there.
const readSource = (filePath: string) =>
  readFileSync(resolve(process.cwd(), filePath), 'utf8');

// The exact shape of the "X" wings that we EXPECT the component to have.
// It is kept here as a separate copy on purpose: if someone changes the logo
// in the component by accident, the two texts stop matching and Test 1 fails.
const EXPECTED_WING_PATH =
  'M137 172L264.5 172L413 342.5L289.5 342.5Z M372 480.5L501.5 480.5L654.5 650.5L525.5 650.5Z M456.5 390L555 390C625 314 700 232 766 161C769.5 157.5 767 155.5 761 158.5C718 184.5 672 202 610 202L512 201.5C484 201.5 466 224 459 250C456.5 260 460 265 470 264.5L526 263C552 263 559 279 544 296L456.5 390Z M335 450L236.5 450C166.5 526 91.5 608 25.5 679C22 682.5 24.5 684.5 30.5 681.5C73.5 655.5 119.5 638 181.5 638L279.5 638.5C307.5 638.5 325.5 616 332.5 590C335 580 331.5 575 321.5 575.5L265.5 577C239.5 577 232.5 561 247.5 544L335 450Z';

// The exact shape of the number "5" that we expect. Same idea as above.
const EXPECTED_FIVE_PATH =
  'M355 367L432.5 367L425 388.5L374.5 388.5L374.5 397L410 397C429 397 438.5 408 438.5 428.5C438.5 449.5 428 460.5 409 460.5L382 460.5C364.5 460.5 355 449 355 432L374.5 432C374.5 437.5 378.5 439.5 385 439.5L408 439.5C416 439.5 419.5 435.5 419.5 428.5C419.5 421.5 416 418 408 418L355 418L355 367Z';

// ----------------------------------------------------------------------------
// SECTION 3: THE LOADER  (builds the fake world and loads the splash into it)
// ----------------------------------------------------------------------------
// Each test calls this function to get a fresh copy of the splash file. The
// test can choose the "phone" it wants to pretend to be:
//   colorScheme  -> is the pretend phone in 'dark' or 'light' mode
//   width/height -> the pretend screen size
//   reduceMotion -> is the pretend phone's "Reduce Motion" setting on
function loadSplashModule(options?: {
  colorScheme?: 'dark' | 'light' | null;
  width?: number;
  height?: number;
  reduceMotion?: boolean;
}) {
  // Use the caller's choices. If a choice is missing, use a default value:
  // a dark phone with a 390 x 844 screen and Reduce Motion off.
  const colorScheme = options?.colorScheme ?? 'dark';
  const width = options?.width ?? 390;
  const height = options?.height ?? 844;
  let reduceMotionState = options?.reduceMotion ?? false;
  // A notebook: the settings of every `Animated.timing(...)` call are saved here.
  const timingCalls: Array<Record<string, unknown>> = [];
  // Counters: how many times the pulse animation was started and stopped.
  let loopStarts = 0;
  let loopStops = 0;
  // The last value that was put into the animated `pulse` number.
  let pulseValue = 0;

  // ---- Fake "react" ---------------------------------------------------------
  // Only the four things the splash uses, in the simplest possible form.
  const react = {
    // Real useRef keeps a value alive between redraws. The fake just wraps it.
    useRef: (initial: unknown) => ({ current: initial }),
    // Real useState remembers a value. The splash has only one useState (the
    // Reduce Motion flag), so the fake always hands back this test's Reduce
    // Motion choice, together with a function that can change it.
    useState: (initial: unknown) => [
      reduceMotionState ?? initial,
      (next: boolean) => {
        reduceMotionState = next;
      },
    ],
    // Real useEffect runs its code after the screen is drawn. The fake runs
    // it straight away, so the animation set-up code runs during the test.
    useEffect: (effect: () => void | (() => void)) => {
      effect();
    },
    // JSX such as <View style={...}> becomes a call to createElement. The fake
    // does not draw anything. It gives back a simple object that says: which
    // element (type), which settings (props) and what is inside it (children).
    // The tests then read this object to see what the splash wanted to draw.
    createElement: (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) => ({
      type,
      props: { ...(props ?? {}), children },
    }),
  };

  // ---- Fake animated number -------------------------------------------------
  // Stands in for React Native's `Animated.Value` (the `pulse` number).
  class MockAnimatedValue {
    // The current value of the number.
    value: number;
    // A list of every "interpolate" request that was made on this number.
    interpolations: Array<{ inputRange: number[]; outputRange: number[] }> = [];
    // Runs when the splash writes `new Animated.Value(0)`.
    constructor(initial: number) {
      // Remember the starting value, here and in the counter outside.
      this.value = initial;
      pulseValue = initial;
    }
    // Runs when the splash writes `pulse.setValue(...)`.
    setValue(next: number) {
      // Remember the new value, here and in the counter outside.
      this.value = next;
      pulseValue = next;
    }
    // The splash calls this in Reduce Motion mode. The fake has nothing to stop.
    stopAnimation() {}
    // The real interpolate gives back a new animated number. The fake gives
    // back the settings themselves, so a test can read the input and output
    // ranges directly from the style it receives.
    interpolate(config: { inputRange: number[]; outputRange: number[] }) {
      this.interpolations.push(config);
      return config;
    }
  }

  // ---- Load the real splash file into the sandbox ---------------------------
  // Empty boxes. The splash file will put the things it exports into them.
  const exports: Record<string, any> = {};
  const moduleObj = { exports };
  // Read the real splash file as text and convert it to plain JavaScript.
  const transpiled = ts.transpileModule(readSource('src/components/X5StartupSplash.tsx'), {
    compilerOptions: {
      // Use the old `require(...)` / `exports` style, which the sandbox understands.
      module: ts.ModuleKind.CommonJS,
      // Turn JSX (<View ...>) into `React.createElement(...)` calls.
      jsx: ts.JsxEmit.React,
      // Write modern JavaScript (the 2020 version of the language).
      target: ts.ScriptTarget.ES2020,
    },
    // `.outputText` is the finished JavaScript text.
  }).outputText;

  // Run the JavaScript text in a closed sandbox. The code inside can only see
  // the three things we hand to it here: `exports`, `module` and `require`.
  runInNewContext(transpiled, {
    exports,
    module: moduleObj,
    // The fake `require`. When the splash file asks for a library by name,
    // this function decides what it gets.
    require: (name: string) => {
      // It asks for 'react' -> give it the fake react from above.
      if (name === 'react') {
        return {
          ...react,
          default: react,
        };
      }
      // It asks for 'react-native' -> give it fakes of the parts it uses.
      if (name === 'react-native') {
        return {
          // Fake accessibility settings.
          AccessibilityInfo: {
            // Answers with this test's Reduce Motion choice.
            isReduceMotionEnabled: () => Promise.resolve(reduceMotionState),
            // Pretends to listen for changes. Gives back an object with a
            // `remove` function that does nothing.
            addEventListener: () => ({ remove() {} }),
          },
          // Fake animation tools.
          Animated: {
            // The fake animated number defined above.
            Value: MockAnimatedValue,
            // Only a name. The tests just need to recognise this element.
            View: 'Animated.View',
            // Writes the animation settings into the notebook and gives back
            // a simple object. Note: this object has no start() or stop(), so
            // these tests cover the default pulse mode and the Reduce Motion
            // mode, but not the `singleSplash` mode.
            timing: (_val: unknown, config: Record<string, unknown>) => {
              timingCalls.push(config);
              return { type: 'timing', config };
            },
            // Just remembers the list of steps.
            sequence: (steps: unknown[]) => ({ type: 'sequence', steps }),
            // A fake loop. It counts how often it is started and stopped.
            loop: (animation: unknown) => ({
              type: 'loop',
              animation,
              start() {
                loopStarts += 1;
              },
              stop() {
                loopStops += 1;
              },
            }),
          },
          // Fake speed curves. They give back plain text, so a test can
          // compare it easily. For example `Easing.inOut(Easing.ease)` becomes
          // the text 'inOut(ease)'. There is no `out` here on purpose.
          Easing: {
            ease: 'ease',
            inOut: (fn: unknown) => `inOut(${String(fn)})`,
          },
          // Only a name for the phone's top bar element.
          StatusBar: 'StatusBar',
          // The fake `StyleSheet.create` gives the styles back unchanged.
          StyleSheet: {
            create: <T,>(styles: T): T => styles,
          },
          // The pretend phone's dark / light mode.
          useColorScheme: () => colorScheme,
          // The pretend phone's screen size.
          useWindowDimensions: () => ({ width, height }),
          // Only a name for the plain box element.
          View: 'View',
        };
      }
      // It asks for 'react-native-svg' -> the drawing elements are only names.
      if (name === 'react-native-svg') {
        return {
          default: 'Svg',
          Svg: 'Svg',
          Path: 'Path',
        };
      }
      // It asks for anything else -> stop with a clear error. So if someone
      // adds a new import to the splash file, this test tells them about it.
      throw new Error(`Unexpected module required in X5StartupSplash: ${name}`);
    },
  });

  // Hand back everything a test needs to look at.
  return {
    // Everything the splash file exported (the component, the constants, ...).
    exports: moduleObj.exports,
    // The notebook with all `Animated.timing` settings.
    timingCalls,
    // The three values below are "getters": every time a test reads them it
    // gets the newest value, not an old copy.
    get loopStarts() {
      return loopStarts;
    },
    get loopStops() {
      return loopStops;
    },
    get pulseValue() {
      return pulseValue;
    },
  };
}

// ----------------------------------------------------------------------------
// SECTION 4: THE TESTS
// ----------------------------------------------------------------------------

// ---- Test 1 -----------------------------------------------------------------
// Checks the logo shape, the dark and light colors, and the pulse animation.
test('X5StartupSplash renders exact SVG geometry and dark/light theme palettes', () => {
  // Load the splash on a pretend dark phone with a 400 x 800 screen.
  const splashModule = loadSplashModule({
    colorScheme: 'dark',
    width: 400,
    height: 800,
  });
  // Take out the two things this test uses most.
  const { exports, timingCalls } = splashModule;

  // The exported fixed values must be exactly the expected ones.
  assert.equal(exports.X5_STARTUP_SPLASH_VIEW_BOX, '15 145 760 545');
  assert.equal(exports.WING_PATH, EXPECTED_WING_PATH);
  assert.equal(exports.FIVE_PATH, EXPECTED_FIVE_PATH);

  // "Draw" the splash with the dark theme. `JSON.parse(JSON.stringify(...))`
  // makes a clean copy that holds plain data only. Objects made inside the
  // sandbox are not quite the same kind as objects made out here, and the
  // plain copy makes them easy to compare.
  const darkTree = JSON.parse(JSON.stringify(exports.X5StartupSplash({ theme: 'dark' })));
  // The outside element must be a View ...
  assert.equal(darkTree.type, 'View');
  // ... that tells screen readers it is a loading indicator ...
  assert.equal(darkTree.props.accessibilityRole, 'progressbar');
  // ... with these words to read aloud ...
  assert.equal(darkTree.props.accessibilityLabel, 'Loading application');
  // ... and with the dark background color. (`style[0]` is the fixed layout,
  // `style[1]` is the part that changes with the theme.)
  assert.deepEqual(darkTree.props.style[1], { backgroundColor: '#0a0c10' });

  // Inside the outer View there are two things: the top bar and the animated box.
  const [darkStatusBar, darkAnimatedView] = darkTree.props.children;
  // Dark theme -> the top bar icons must be light, so they can be seen.
  assert.equal(darkStatusBar.props.barStyle, 'light-content');
  // The top bar background must be the dark splash color.
  assert.equal(darkStatusBar.props.backgroundColor, '#0a0c10');

  // The changing part of the animated box's style.
  const darkWrapperStyle = darkAnimatedView.props.style[1];
  // Logo width: 48% of the shorter screen side (400) = 192.
  assert.equal(darkWrapperStyle.width, 192);
  // Logo height: the width times 545 / 760, so the logo keeps its shape.
  assert.equal(darkWrapperStyle.height, 192 * (545 / 760));
  // The glow must be the green of the "5".
  assert.equal(darkWrapperStyle.shadowColor, '#7cc623');
  // Opacity: pulse 0 -> 0.32 (dim) and pulse 1 -> 1 (fully visible).
  assert.deepEqual(darkWrapperStyle.opacity, {
    inputRange: [0, 1],
    outputRange: [0.32, 1],
  });
  // Size: pulse 0 -> 0.94 (a bit smaller) and pulse 1 -> 1.04 (a bit bigger).
  assert.deepEqual(darkWrapperStyle.transform, [
    {
      scale: {
        inputRange: [0, 1],
        outputRange: [0.94, 1.04],
      },
    },
  ]);

  // Inside the animated box there is the Svg picture.
  const darkSvg = darkAnimatedView.props.children[0];
  // It must show the right area of the drawing sheet.
  assert.equal(darkSvg.props.viewBox, '15 145 760 545');
  // The picture holds two shapes: the wings and the "5".
  const [darkWingPath, darkFivePath] = darkSvg.props.children;
  // The wings: the right shape and the light grey color.
  assert.equal(darkWingPath.props.d, EXPECTED_WING_PATH);
  assert.equal(darkWingPath.props.fill, '#e2e8f0');
  // The "5": the right shape and the green color.
  assert.equal(darkFivePath.props.d, EXPECTED_FIVE_PATH);
  assert.equal(darkFivePath.props.fill, '#7cc623');

  // Verify 1400ms (700ms + 700ms) native-driver pulse loop
  // The pulse must have been started at least once ...
  assert.ok(splashModule.loopStarts >= 1);
  // ... and it must be built from at least two timing steps.
  assert.equal(timingCalls.length >= 2, true);
  // Step 1: go up to 1 in 700 ms, with a soft start and a soft stop, run by
  // the phone's own drawing system.
  assert.deepEqual(JSON.parse(JSON.stringify(timingCalls[0])), {
    toValue: 1,
    duration: 700,
    easing: 'inOut(ease)',
    useNativeDriver: true,
  });
  // Step 2: come back down to 0 in 700 ms, with the same settings.
  assert.deepEqual(JSON.parse(JSON.stringify(timingCalls[1])), {
    toValue: 0,
    duration: 700,
    easing: 'inOut(ease)',
    useNativeDriver: true,
  });

  // Verify light theme palette
  // "Draw" the splash again, this time with the light theme.
  const lightTree = JSON.parse(JSON.stringify(exports.X5StartupSplash({ theme: 'light' })));
  // Light background color.
  assert.deepEqual(lightTree.props.style[1], { backgroundColor: '#f0f2f5' });
  // Again: the top bar and the animated box.
  const [lightStatusBar, lightAnimatedView] = lightTree.props.children;
  // Light theme -> the top bar icons must be dark.
  assert.equal(lightStatusBar.props.barStyle, 'dark-content');
  // The top bar background must be the light splash color.
  assert.equal(lightStatusBar.props.backgroundColor, '#f0f2f5');
  // The glow must be the darker green of the light theme.
  assert.equal(lightAnimatedView.props.style[1].shadowColor, '#4d9e14');
  // The picture and its two shapes.
  const lightSvg = lightAnimatedView.props.children[0];
  const [lightWingPath, lightFivePath] = lightSvg.props.children;
  // The wings must be dark grey-blue and the "5" must be the darker green.
  assert.equal(lightWingPath.props.fill, '#334155');
  assert.equal(lightFivePath.props.fill, '#4d9e14');
});

// ---- Test 2 -----------------------------------------------------------------
// Checks that "Reduce Motion" switches the animation off, and that the logo
// size stays inside its limits on small and large screens.
test('X5StartupSplash respects reduceMotion and clamps responsive icon dimensions', () => {
  // Load the splash on a small pretend phone (320 x 568) with Reduce Motion ON.
  const reduced = loadSplashModule({
    colorScheme: 'dark',
    width: 320,
    height: 568,
    reduceMotion: true,
  });

  // "Draw" the splash with no settings at all, and make a plain copy of the result.
  const tree = JSON.parse(JSON.stringify(reduced.exports.X5StartupSplash({})));
  // Skip the first thing inside (the top bar) and take the animated box.
  const [, animatedView] = tree.props.children;
  // The changing part of the animated box's style.
  const wrapperStyle = animatedView.props.style[1];

  // With Reduce Motion on, the pulse must never be started ...
  assert.equal(reduced.loopStarts, 0);
  // ... the `pulse` number must be set straight to 1 ...
  assert.equal(reduced.pulseValue, 1);
  // ... the logo must be fully visible (a plain 1, not an animated value) ...
  assert.equal(wrapperStyle.opacity, 1);
  // ... and at normal size (a plain 1, not an animated value).
  assert.deepEqual(wrapperStyle.transform, [{ scale: 1 }]);

  // Responsive sizing clamp [160, 240] with 760:545 aspect ratio
  // Small screen: 48% of 280 is 134.4, which is too small -> the width is 160.
  const small = reduced.exports.resolveX5StartupSplashDimensions(280, 600);
  assert.equal(small.iconWidth, 160);
  assert.equal(small.iconHeight, 160 * (545 / 760));

  // Normal phone: 48% of 390 is 187.2, which is allowed -> the width is 187.2.
  const medium = reduced.exports.resolveX5StartupSplashDimensions(390, 844);
  assert.equal(medium.iconWidth, 390 * 0.48);
  assert.equal(medium.iconHeight, 390 * 0.48 * (545 / 760));

  // Tablet: 48% of 768 is 368.6, which is too big -> the width is 240.
  const tablet = reduced.exports.resolveX5StartupSplashDimensions(768, 1024);
  assert.equal(tablet.iconWidth, 240);
  assert.equal(tablet.iconHeight, 240 * (545 / 760));
});

// ---- Test 3 -----------------------------------------------------------------
// This test does not run the splash. It reads two other project files as text
// and checks that they are still "wired" to the splash in the right way. Each
// check uses a pattern (a "regular expression", the text between the two "/"
// signs) and passes when the pattern is found in the file.
test('RootLayout wires X5StartupSplash into StartupLogoScreen with #0a0c10 native splash handoff', () => {
  // The app's root layout file, as text.
  const rootLayoutSource = readSource('app/_layout.tsx');
  // The app's configuration file, as text.
  const appConfigSource = readSource('app.json');

  // Check 1: the root layout imports the splash from this folder.
  assert.match(rootLayoutSource, /from '\.\.\/src\/components\/X5StartupSplash'/);
  // Check 2: the root layout has a `StartupLogoScreen` function that reads the
  // app's theme, hides the phone's own boot splash, and shows <X5StartupSplash>
  // with that theme. (`[\s\S]*` in the pattern means "any text in between".)
  assert.match(
    rootLayoutSource,
    /function StartupLogoScreen\(\) \{[\s\S]*const themeMode = useThemeMode\(\);[\s\S]*SplashScreen\.hideAsync\(\)[\s\S]*<X5StartupSplash[\s\S]*theme=\{themeMode\}/,
  );
  // Check 3: the real app (`InnerLayout`) is shown only when three things are
  // ready: the saved settings, the saved session and the fonts. Until then the
  // splash screen (`StartupLogoScreen`) is shown.
  assert.match(
    rootLayoutSource,
    /\{hasHydrated && sessionRestoreComplete && fontsReady \? <InnerLayout \/> : <StartupLogoScreen \/>\}/,
  );
  // Check 4: in app.json, the phone's own boot splash has one of three allowed
  // dark background colors (#0a0c10, #0e1117 or #2d2c31). A dark boot splash
  // means no bright flash before this splash takes over.
  assert.match(
    appConfigSource,
    /"(?:expo-splash-screen|splash)"[\s\S]*?"backgroundColor":\s*"#(?:0a0c10|0e1117|2d2c31)"/,
  );
});
