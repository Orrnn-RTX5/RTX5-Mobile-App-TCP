/**
 * ============================================================================
 * FILE: src/utils/startupBootLogoContract.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies the app's startup
 * splash / boot logo behavior across `app/_layout.tsx`, `src/components/X5StartupSplash.tsx`,
 * `src/services/startupWarmup.ts`, and `scripts/patch-react-native-dev-middleware.js`:
 *   1. The boot logo waits only for real startup work (never artificial minimum
 *      timers).
 *   2. The boot logo animates once to full opacity (`singleSplash: true`) and
 *      holds steady without dimming in a pulse loop.
 *   3. `startupWarmup.ts` starts prefetching the anonymous broker directory and
 *      icon fonts before the full app module graph finishes evaluating, right
 *      after installing the security-redacted console.
 *   4. The boot logo is lifted only after the first real screen (`pathname !== '/'`)
 *      paints a visual frame (with bounded safety fallback timers).
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect source files on disk.
import { readFileSync } from 'node:fs';

// Import the built-in Node test runner function.
import test from 'node:test';

// Helper to read a workspace file as a UTF-8 string.
const read = (file: string) => readFileSync(file, 'utf8');

/** The entry-classic.js source the postinstall patch writes into expo-router. */
const readBootEntryTemplate = () => {
  const patch = read('scripts/patch-react-native-dev-middleware.js');
  const start = patch.indexOf('const entryClassicSrc = `');
  const end = patch.indexOf('const currentEntryClassic', start);
  assert.ok(start > 0 && end > start, 'boot entry template must stay in the postinstall patch');

  return patch.slice(start, end);
};

// Test 1: Verify neither `app/_layout.tsx` nor the entry wrapper holds the splash screen for an artificial minimum duration.
test('the boot logo holds for real startup work only, never for a minimum display time', () => {
  const root = read('app/_layout.tsx');
  const entry = readBootEntryTemplate();

  // RootLayout used to hold a finished session restore until 480 ms had
  // passed, and the entry overlay held a ready app until 1400 ms had passed.
  assert.doesNotMatch(root, /SINGLE_STARTUP_SPLASH_DURATION_MS|remainingSplashMs|startupMountedAtRef/);
  assert.match(
    root,
    /\.finally\(\(\) => \{[\s\S]*?initialSessionRestoreDone = true;\s*if \(!cancelled\) \{\s*setSessionRestoreComplete\(true\);\s*\}\s*\}\);/,
  );

  assert.doesNotMatch(entry, /X5_STARTUP_SPLASH_PULSE_CYCLE_DURATION_MS|splashStartMs|setAppReady/);
  assert.match(
    entry,
    /globalThis\.__rtx5NotifyAppReady = \(\) => \{\s*setSplashVisible\(false\);\s*\};/,
  );
});

// Test 2: Verify `X5StartupSplash` runs with `singleSplash: true` and animates once to full opacity (`toValue: 1`).
test('the boot logo is steady instead of pulsing down to a dimmed logo', () => {
  const entry = readBootEntryTemplate();
  const splash = read('src/components/X5StartupSplash.tsx');

  assert.match(entry, /React\.createElement\(X5StartupSplash, \{[\s\S]*?singleSplash: true,/);

  // singleSplash reveals once to full opacity and holds there.
  assert.match(splash, /if \(singleSplash\) \{[\s\S]*?Animated\.timing\(pulse, \{\s*toValue: 1,/);
  assert.match(splash, /outputRange: singleSplash \? \[0\.42, 1\] : \[0\.32, 1\]/);
});

// Test 3: Verify `startStartupWarmup()` runs before `qualified-entry`, installs the redacted console first, and prefetches broker servers + icon fonts.
test('first-screen reads start before the app module graph is evaluated', () => {
  const root = read('app/_layout.tsx');
  const entry = readBootEntryTemplate();
  const warmup = read('src/services/startupWarmup.ts');

  const warmupCall = entry.indexOf("require('../../src/services/startupWarmup').startStartupWarmup()");
  const appRequire = entry.indexOf("require('expo-router/build/qualified-entry')");
  assert.ok(warmupCall > 0, 'the boot entry must start the warm-up');
  assert.ok(appRequire > warmupCall, 'the warm-up must be dispatched before the app is evaluated');

  // An optional head start may never be able to block the launch.
  assert.match(
    entry,
    /try \{\s*require\('\.\.\/\.\.\/src\/services\/startupWarmup'\)\.startStartupWarmup\(\);\s*\} catch \(error\) \{/,
  );

  // The warm-up is the first application code evaluated, so it must open with
  // the root layout's own leading side-effect imports, redacting console first.
  const firstBindingImport = warmup.search(/^import \{/m);
  const gestureHandlerImport = warmup.indexOf("import 'react-native-gesture-handler';");
  const consoleImport = warmup.indexOf("import '../utils/installRuntimeConsole';");
  assert.ok(gestureHandlerImport >= 0 && consoleImport > gestureHandlerImport);
  assert.ok(firstBindingImport > consoleImport, 'no application module may load before the redacting console');
  assert.match(root, /^import 'react-native-gesture-handler';\s*import '\.\.\/src\/utils\/installRuntimeConsole';/);

  // Same anonymous directory read and same font map RootLayout waits on, so
  // QueryClient and expo-font deduplicate instead of repeating the work.
  assert.match(warmup, /void prefetchBrokerServers\(\)\.catch\(\(\) => undefined\);/);
  assert.match(warmup, /void loadAsync\(STARTUP_ICON_FONTS\)\.catch\(\(\) => undefined\);/);
  assert.match(warmup, /if \(startupWarmupStarted\) return;\s*startupWarmupStarted = true;/);
  assert.match(root, /useFonts\(STARTUP_ICON_FONTS\)/);
  assert.match(root, /useEffect\(\(\) => \{[\s\S]*?void prefetchBrokerServers\(\)\.catch\(\(\) => undefined\);\s*\}, \[\]\)/);

  // The warm-up must stay a plain read: it may not restore or activate a session.
  assert.doesNotMatch(warmup, /restoreBrokerSession|activateBrokerSession|SecureStore|brokerSessionStorage/);
});

// Test 4: Verify `StartupFirstScreenReveal` lifts the boot logo only after `pathname !== '/'` commits and paints a visual frame.
test('the boot logo is lifted by the first real screen, not by the redirect hop', () => {
  const root = read('app/_layout.tsx');
  const reveal = root.slice(
    root.indexOf('function StartupFirstScreenReveal()'),
    root.indexOf('const InnerLayout = memo('),
  );

  assert.match(reveal, /const pathname = usePathname\(\);\s*const firstScreenCommitted = pathname !== '\/';/);
  assert.match(reveal, /if \(firstScreenCommitted\) \{\s*return scheduleAfterVisualFrame\(reveal\);\s*\}/);

  // A redirect that never resolves must not strand the user on the logo.
  assert.match(
    reveal,
    /const fallback = setTimeout\(reveal, STARTUP_FIRST_SCREEN_FALLBACK_MS\);\s*return \(\) => clearTimeout\(fallback\);/,
  );

  assert.match(reveal, /revealedRef\.current = true;[\s\S]*?notifyBootLogoReady\(\);/);
  assert.match(root, /const InnerLayout = memo\(function InnerLayout\(\) \{[\s\S]*?<StartupFirstScreenReveal \/>/);

  // RootLayout itself only drops the native splash; it no longer lifts the
  // boot logo as soon as the navigator shell has committed.
  const readyEffect = root.slice(
    root.indexOf('if (hasHydrated && sessionRestoreComplete && fontsReady) {'),
    root.indexOf('}, [hasHydrated, sessionRestoreComplete, fontsReady]);'),
  );

  assert.match(readyEffect, /return scheduleAfterVisualFrame\(\(\) => \{\s*void SplashScreen\.hideAsync\(\)(?:\.catch\(\(\) => undefined\))?;\s*\}\);/);
  assert.doesNotMatch(readyEffect, /__rtx5NotifyAppReady|notifyBootLogoReady/);

  // The hard safety net still exists for a wedged startup.
  assert.match(root, /const fallback = setTimeout\(\(\) => \{[\s\S]*?__rtx5NotifyAppReady[\s\S]*?\}, 8000\);/);
});
