/**
 * ============================================================================
 * FILE: src/utils/startupCriticalPath.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This is a static source-code contract test that verifies the app's startup
 * critical path across `app/_layout.tsx`, `RetainedRoutePrewarm.tsx`,
 * `DeferredRouteMount.tsx`, and `app/(tabs)/_layout.tsx`:
 *   1. Anonymous broker discovery (`prefetchBrokerServers`) overlaps with
 *      secure session restoration, and `SplashScreen.hideAsync()` runs after a
 *      visual frame paints.
 *   2. Root account data bootstrap (`bootAccountData`) yields until after first
 *      paint and validates session provenance (`expectedProvenance`).
 *   3. Hidden route prewarming pauses when authentication screens are open,
 *      while focused routes bypass the prewarm gate immediately (`delay = 0`).
 *   4. `RetainedRoutePrewarmGateContext` uses an external store (`useSyncExternalStore`)
 *      so opening/closing auth screens never forces already-built retained
 *      screens to re-render.
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect source code files on disk.
import { readFileSync } from 'node:fs';

// Import the built-in Node test runner function.
import test from 'node:test';

// Helper to read a workspace file as a UTF-8 string.
const read = (file: string) => readFileSync(file, 'utf8');

// Test 1: Verify `app/_layout.tsx` prefetches broker servers in parallel with session restore and hides the native splash after paint.
test('startup overlaps anonymous broker discovery with secure restore and reveals after paint', () => {
  const root = read('app/_layout.tsx');
  assert.match(root, /useEffect\(\(\) => \{[\s\S]*void prefetchBrokerServers\(\)\.catch\(\(\) => undefined\);\s*\}, \[\]\)/);
  assert.match(root, /hasHydrated && sessionRestoreComplete && fontsReady[\s\S]*return scheduleAfterVisualFrame\(\(\) => \{\s*void SplashScreen\.hideAsync\(\)/);
  assert.doesNotMatch(root, /setTimeout\(\(\) => \{\s*void SplashScreen\.hideAsync\(\);\s*\}, 100\)/);
  assert.match(root, /const InnerLayout = memo\(function InnerLayout\(\)/);
  assert.match(root, /const accountLogin = useUserPreferences\(\(s\) => s\.accountDetails\?\.id\)/);
});

// Test 2: Verify `bootAccountData` runs after a visual frame and checks active broker session identity + provenance.
test('root bootstrap yields to the dashboard and rejects stale session work', () => {
  const root = read('app/_layout.tsx');
  assert.match(root, /const bootAccountData = async \(\) => \{\s*if \(!accountLogin \|\| !isActiveBrokerSessionCurrent\(identity\)\) return/);
  assert.match(root, /expectedProvenance: getActiveBrokerSessionProvenance\(capture\.session\)/);
  assert.match(root, /const cancelBootstrap = scheduleAfterVisualFrame\(\(\) => \{ void bootAccountData\(\); \}\);[\s\S]*cancelBootstrap\(\)/);
});

// Test 3: Verify `RetainedRoutePrewarm` and `DeferredRouteMount` gate hidden prewarming behind `allowed` while letting focused routes mount with `0` delay.
test('hidden prewarming yields to authentication but focused routes bypass that gate', () => {
  const provider = read('src/ui/components/RetainedRoutePrewarm.tsx');
  const route = read('src/ui/components/DeferredRouteMount.tsx');
  const tabs = read('app/(tabs)/_layout.tsx');
  assert.match(provider, /if \(!allowed \|\| firstPaintComplete\) return/);
  assert.match(provider, /scheduleAfterVisualFrame\([\s\S]*scheduleIdleWork\([\s\S]*setFirstPaintComplete\(true\)/);
  assert.match(provider, /cancelPaint\(\); cancelIdle\?\.\(\)/);
  assert.match(route, /return useDeferredRouteContentReady\(focused \? 0 : prewarmDelayMs, focused \|\| prewarmAllowed\)/);
  assert.match(tabs, /const AnonymousChartHistoryStartupPrefetch[\s\S]*if \(!backgroundWorkAllowed\) return/);
});

// Test 4: Verify `RetainedRoutePrewarmGateContext` provides a stable store object so auth gate changes don't re-render already-built screens.
test('the prewarm gate cannot re-render retained screens when authentication opens or closes', () => {
  const provider = read('src/ui/components/RetainedRoutePrewarm.tsx');
  const route = read('src/ui/components/DeferredRouteMount.tsx');
  const context = read('src/ui/components/retainedRoutePrewarmContext.ts');

  // The provider hands out one stable store. A boolean context value changed
  // on every auth-dialog open/close and re-rendered every retained screen in
  // that same tap (New Account, Login).
  assert.match(provider, /const \[prewarmGateStore\] = useState\(createRetainedRoutePrewarmGateStore\)/);
  assert.match(provider, /prewarmGateStore\.setAllowed\(prewarmAllowed\)/);
  assert.match(provider, /<RetainedRoutePrewarmGateContext\.Provider value=\{prewarmGateStore\.gate\}>/);
  assert.doesNotMatch(provider, /Provider value=\{allowed && firstPaintComplete\}/);
  assert.doesNotMatch(context, /createContext\(true\)/);

  // A body that is already built ignores later flips; one that is not built
  // yet still follows the gate.
  assert.match(route, /const prewarmGate = useContext\(RetainedRoutePrewarmGateContext\)/);
  assert.match(route, /\(\) => bodyBuiltRef\.current \|\| prewarmGate\.isAllowed\(\)/);
  assert.match(
    route,
    /const prewarmAllowed = useSyncExternalStore\(\s*prewarmGate\.subscribe,\s*readPrewarmAllowed,\s*readPrewarmAllowed,\s*\)/,
  );

  assert.match(route, /const bodyMounted = focused \? ready : \(!releasedForMemory && ready\);[\s\S]*if \(bodyMounted\) \{\s*bodyBuiltRef\.current = true;\s*\}/);
});
