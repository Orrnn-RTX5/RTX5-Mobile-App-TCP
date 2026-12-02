// =============================================================================
// FILE: tests/startup/coldStartPerformance.test.ts
//
// WHAT THIS FILE TESTS:
//   Locks in the cold-start speed optimizations for BOTH installed native builds
//   (iOS & Android) and local Expo Go so future edits never reintroduce startup
//   stalls before the first Quotes screen paints and lifts the X5 boot logo:
//     1. Android `MainApplication.onCreate()` never blocks the Main UI Thread
//        waiting on `librtx5tcp.so` / `127.0.0.1:18404`.
//     2. `app.json` natively pre-bundles BOTH `Ionicons.ttf` and `MaterialIcons.ttf`
//        so `STARTUP_ICON_FONTS` never stall on runtime font asset loading.
//     3. `metro.config.js` enables `inlineRequires: true` while preserving
//        Expo's default transform options.
//     4. Cold-start session restore skips blocking on optional SuperAdmin logos
//        (`skipAdditionalLogos: true`) and uses fast bridge bind retry delays.
//     5. `userPreferencesStorage.getItem` skips redundant `JSON.stringify` and
//        blocking disk rewrites on clean cold launches while keeping fail-closed
//        and legacy-secret rewrites intact.
//     6. Hidden tabs (`Chart`, `Trade`, `History`, `Settings`) and the 1.5 MB
//        inline `ChartWebViewHtml` bundle load lazily on first render / surface
//        activation instead of synchronously during cold module evaluation.
//     7. `FastTabNavigator` mounts only the initial focused tab on Frame 0 and
//        staggers hidden `lazy: false` tabs one per visual frame afterward.
//     8. `app/_layout.tsx` defers the 12 invisible root overlay hosts & drawer
//        until after the first real screen paints a visual frame.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Android native bridge startup runs off the Main UI Thread in withRtx5BinaryTcpBridge.js', () => {
  const plugin = readSource('withRtx5BinaryTcpBridge.js');
  const startFnStart = plugin.indexOf('private fun startRtx5BinaryTcpBridge()');
  const startFnEnd = plugin.indexOf('private fun registerRtx5BridgeLifecycleCallbacks()', startFnStart);
  assert.ok(startFnStart > 0 && startFnEnd > startFnStart, 'startRtx5BinaryTcpBridge must exist');

  const startFn = plugin.slice(startFnStart, startFnEnd);
  assert.match(startFn, /rtx5LifecycleExecutor\.execute\s*\{/);
  assert.match(startFn, /System\.loadLibrary\("rtx5tcp"\)/);
  assert.match(startFn, /nativeStartRtx5Bridge\(bridgeDataDir\)/);
  assert.match(startFn, /return@execute/);
});

test('app.json natively pre-bundles both Ionicons and MaterialIcons startup fonts', () => {
  const appJson = JSON.parse(readSource('app.json'));
  const plugins = appJson.expo?.plugins ?? [];
  const fontPlugin = plugins.find(
    (entry: unknown) => Array.isArray(entry) && entry[0] === 'expo-font',
  );
  assert.ok(fontPlugin, 'expo-font plugin entry must exist in app.json');
  const fonts: string[] = fontPlugin[1]?.fonts ?? [];
  assert.ok(fonts.some((f) => f.endsWith('/Ionicons.ttf')), 'Ionicons.ttf must be pre-bundled');
  assert.ok(fonts.some((f) => f.endsWith('/MaterialIcons.ttf')), 'MaterialIcons.ttf must be pre-bundled');
});

test('metro.config.js enables inlineRequires while preserving Expo defaults', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const metroConfig = require(resolve(process.cwd(), 'metro.config.js'));
  assert.equal(typeof metroConfig.transformer?.getTransformOptions, 'function');
  const options = await metroConfig.transformer.getTransformOptions([], {}, () => []);
  assert.equal(options.transform.inlineRequires, true);
  assert.equal(options.transform.experimentalImportSupport, true);
});

test('cold-start session restore skips blocking on secondary SuperAdmin logos and uses fast loopback retries', () => {
  const brokerApi = readSource('src/api/broker.ts');
  const coordinator = readSource('src/services/brokerSessionCoordinator.ts');

  assert.match(brokerApi, /export interface GetBrokerDirectoryForBrokerOptions[\s\S]*skipAdditionalLogos\?: boolean/);
  assert.match(
    brokerApi,
    /if \(options\?\.skipAdditionalLogos\)\s*\{\s*void additionalBrokerDirectoryReadCache\.read\([\s\S]*?\)\.catch\(\(\) => null\);\s*return primary;\s*\}/,
  );
  assert.match(coordinator, /const DIRECTORY_RESTORE_RETRY_DELAYS_MS = \[80, 250, 800(?:, 1500)?\] as const/);
  assert.match(
    coordinator,
    /getBrokerDirectoryForBroker\(manifest\.brokerId,\s*\{\s*skipAdditionalLogos: true,[\s\S]*?\}\)/,
  );
});

test('userPreferencesStorage.getItem avoids redundant JSON.stringify and blocking disk rewrites on clean cold starts', () => {
  const store = readSource('src/state/userPreferences/store.ts');
  const getItemStart = store.indexOf('getItem: async (name) =>');
  const getItemEnd = store.indexOf('setItem: (name, value) =>', getItemStart);
  assert.ok(getItemStart > 0 && getItemEnd > getItemStart);
  const getItemBody = store.slice(getItemStart, getItemEnd);

  assert.match(getItemBody, /let didFailClosedRewrite = false/);
  assert.match(getItemBody, /if \(authSnapshot\.containedAuthSecrets \|\| didFailClosedRewrite\)/);
  assert.doesNotMatch(getItemBody, /JSON\.stringify\(persistedStorageValue\) !== value/);
});

test('hidden tabs and 1.5 MB ChartWebViewHtml load lazily instead of evaluating synchronously on cold start', () => {
  const chartEntry = readSource('src/features/chart/ChartScreen.ts');
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const tradeEntry = readSource('src/features/trade/TradeScreen/index.ts');
  const settingsEntry = readSource('src/features/settings/SettingsScreen/index.ts');
  const historyEntry = readSource('src/features/history/index.ts');
  const historyRoute = readSource('app/(tabs)/history.tsx');

  assert.match(chartEntry, /function loadChartScreen\(\)/);
  assert.match(chartEntry, /createElement\(loadChartScreen\(\)\)/);
  assert.doesNotMatch(chartNative, /^import \{ CH_HTML \} from ['"]\.\/rendering\/ChartWebViewHtml['"];/m);
  assert.match(chartNative, /function getChartWebViewPayload\(\)/);
  assert.match(chartNative, /const chartWebViewPayload = chartSurfaceReady \? getChartWebViewPayload\(\) : null/);

  assert.match(tradeEntry, /function loadTradeScreen\(\)/);
  assert.match(settingsEntry, /function loadSettingsScreen\(\)/);
  assert.match(historyEntry, /function loadHistoryScreen\(\)/);
  assert.match(historyRoute, /from '\.\.\/\.\.\/src\/features\/history'/);
});

test('FastTabNavigator mounts only the focused tab on Frame 0 and staggers hidden eager tabs post-paint', () => {
  const nav = readSource('src/ui/navigation/FastTabNavigator.tsx');

  assert.match(nav, /const \[stagedEagerCount, setStagedEagerCount\] = useState\(0\)/);
  assert.match(nav, /scheduleAfterVisualFrame\(\(\) => \{\s*setStagedEagerCount\(/);
  assert.match(nav, /if \(!loaded && !navigationFocused && route\.name !== visibleRouteName\) \{\s*return null;\s*\}/);
});

test('app/_layout.tsx defers invisible root overlay hosts and drawer until after the first screen paints', () => {
  const root = readSource('app/_layout.tsx');

  assert.match(root, /<DeferredRootRetainedHosts \/>/);
  assert.match(root, /function DeferredHostsMountGate\(/);
  assert.match(root, /const DeferredRootRetainedHosts = memo\(function DeferredRootRetainedHosts\(\)/);
  assert.match(root, /if \(!mounted\) \{\s*return <DeferredHostsMountGate onReady=\{handleReady\} \/>;\s*\}/);

  const innerStart = root.indexOf('const InnerLayout = memo(function InnerLayout()');
  const innerEnd = root.indexOf('function DeferredHostsMountGate(', innerStart);
  assert.ok(innerStart > 0 && innerEnd > innerStart);
  const innerBody = root.slice(innerStart, innerEnd);
  assert.doesNotMatch(innerBody, /<SidebarDestinationHost \/>|<ShakeToReportBugHost \/>|<SidebarDrawer \/>/);
});
