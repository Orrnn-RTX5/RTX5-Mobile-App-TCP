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
import { pathToFileURL } from 'node:url';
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

test('deployed Store OTA builds never stall unpacking MaterialIcons.ttf and use pure SVG CandlestickChartIcon', () => {
  const warmup = readSource('src/services/startupWarmup.ts');
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const settingsScreen = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');
  const iconComponent = readSource('src/ui/components/CandlestickChartIcon.tsx');

  // STARTUP_ICON_FONTS only loads natively pre-bundled Ionicons so useFonts resolves synchronously on Frame 0.
  assert.match(warmup, /export const STARTUP_ICON_FONTS = \{\s*\.\.\.Ionicons\.font,\s*\};/);
  assert.doesNotMatch(warmup, /@expo\/vector-icons\/MaterialIcons/);

  // Both runtime call sites use the lightweight SVG component instead of MaterialIcons.
  assert.doesNotMatch(tabsLayout, /@expo\/vector-icons\/MaterialIcons/);
  assert.match(tabsLayout, /<CandlestickChartIcon\b/);
  assert.doesNotMatch(settingsScreen, /@expo\/vector-icons\/MaterialIcons/);
  assert.match(settingsScreen, /<CandlestickChartIcon\b/);
  assert.match(iconComponent, /export const CandlestickChartIcon/);
  assert.match(iconComponent, /viewBox="0 0 24 24"/);
});

test('cold-start restoreBrokerSession verifies bridge broker in ~2ms without blocking on cold 4s SuperAdmin directory RPC', () => {
  const broker = readSource('src/api/broker.ts');
  const coordinator = readSource('src/services/brokerSessionCoordinator.ts');
  const root = readSource('app/_layout.tsx');

  // Exported loopback check supports bounded timeout and case-insensitive match for restore fast-path.
  assert.match(broker, /export async function isTcpBridgeOnBroker\(/);
  assert.match(broker, /timeoutMs\?: number;\s*caseInsensitive\?: boolean/);

  // Coordinator pre-warms SecureStore reads, skips cold-boot module teardown, defers logged-out cleanup,
  // and activates immediately when the embedded bridge is already connected to manifest.brokerId.
  assert.match(coordinator, /export const prewarmBrokerSessionRestoreReads = \(\)/);
  assert.match(coordinator, /const awaitUserPreferencesHydrated = \(\): Promise<void> =>/);
  assert.match(coordinator, /let hasSessionRuntimeBeenTouched = false/);
  assert.match(coordinator, /if \(hasSessionRuntimeBeenTouched \|\| captureActiveBrokerSession\(\)\) \{\s*await teardownBrokerSessionRuntime\(\);/);
  assert.match(coordinator, /isTcpBridgeOnBroker\(manifest\.brokerId, '', undefined, \{\s*timeoutMs: 450,\s*caseInsensitive: true,\s*useStartupCache: true,\s*\}\)/);
  assert.match(coordinator, /reconcileRestoredBrokerSessionInBackground\(/);
  assert.match(root, /prewarmBrokerSessionRestoreReads\(\);/);
});

test('cold-start SecureStore and AsyncStorage hydration avoid duplicate reads, delete storms, and drawing-blocked startup', () => {
  const secureStorage = readSource('src/utils/secureStorage.ts');
  const bundle = readSource('src/state/secureCredentialBundle.ts');
  const manifestStorage = readSource('src/state/activeBrokerSessionStorage.ts');
  const prefStore = readSource('src/state/userPreferences/store.ts');

  // Read-through cache + single-flight deduplication invalidated on writes/deletes.
  assert.match(secureStorage, /const cachedSecureValues = new Map<string, string>\(\)/);
  assert.match(secureStorage, /const inFlightSecureReads = new Map<string, Promise<string \| null>>\(\)/);

  // Clean cold start with canonical bundle skips the 7-key legacy Keychain/Keystore delete storm.
  assert.match(bundle, /if \(existingBundle\) \{[\s\S]*?if \(cleanString\(input\.credentials\?\.accessToken\)\) \{\s*await this\.removeLegacyCredentials\(\);\s*\}/);

  // Legacy v1 manifest deletion is non-blocking.
  assert.match(manifestStorage, /void removeSecureItemAsync\(LEGACY_ACTIVE_BROKER_SESSION_MANIFEST_KEY\)/);

  // Core preference hydration flips hasHydrated immediately before merging chart drawings in the background.
  const rehydrateStart = prefStore.indexOf('onRehydrateStorage:');
  const rehydrateSlice = prefStore.slice(rehydrateStart, rehydrateStart + 1800);
  const hydrateTruePos = rehydrateSlice.indexOf('state?.setHasHydrated(true);');
  const drawingsPos = rehydrateSlice.indexOf('readChartDrawingRecordsBySymbol(');
  assert.ok(hydrateTruePos > 0 && drawingsPos > hydrateTruePos, 'setHasHydrated(true) must fire before chart drawing AsyncStorage read');
});

test('Frame-0 root, tabs, OTA modal, and entry bootstrap eliminate redundant mounts and tick delays', () => {
  const root = readSource('app/_layout.tsx');
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  const otaModal = readSource('src/ui/components/OtaUpdateModal.tsx');
  const crashRecovery = readSource('src/utils/otaCrashRecovery.ts');
  const patchScript = readSource('scripts/patch-react-native-dev-middleware.js');

  // StartupLogoScreen skips mounting a duplicate X5StartupSplash beneath entry-classic's overlay.
  assert.match(root, /__rtx5BootstrapSplashActive === true/);

  // Tab retained overlay hosts defer until right after Frame 0 paints.
  assert.match(tabsLayout, /<DeferredTabRetainedHosts \/>/);
  assert.match(tabsLayout, /const DeferredTabRetainedHosts = memo\(function DeferredTabRetainedHosts\(\)/);

  // Hidden OtaUpdateModal short-circuits before hooks/StyleSheet allocation.
  assert.match(otaModal, /export function OtaUpdateModal\(props: OtaUpdateModalProps\) \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*if \(!props\.visible\) \{\s*return null;\s*\}/);

  // Boot watchdog timeout is tightened and DeferredAppHost awaits it directly in useEffect without setTimeout(..., 0).
  assert.match(crashRecovery, /const OTA_BOOT_WATCH_READ_TIMEOUT_MS = 100;/);
  const entryStart = patchScript.indexOf('const entryClassicSrc = `');
  const entryEnd = patchScript.indexOf('const currentEntryClassic', entryStart);
  const entryTemplate = patchScript.slice(entryStart, entryEnd);
  assert.doesNotMatch(entryTemplate, /const timer = setTimeout\(async \(\) =>/);
  assert.match(entryTemplate, /require\('\.\.\/\.\.\/src\/utils\/startupIoPrewarm'\)\.prewarmStartupIo\(\)/);
});

test('v1.5.23 direct-to-Quotes native intent, prewarmed startup I/O, deferred Sentry, and zero-cost Frame-0 gates', async () => {
  const nativeIntent = await import(pathToFileURL(resolve(process.cwd(), 'app/+native-intent.ts')).href);
  assert.equal(nativeIntent.redirectSystemPath({ path: '/', initial: true }), '/quotes');
  assert.equal(nativeIntent.redirectSystemPath({ path: '/index', initial: true }), '/quotes');
  assert.equal(nativeIntent.redirectSystemPath({ path: 'rtx5:///', initial: true }), '/quotes');
  assert.equal(nativeIntent.redirectSystemPath({ path: 'rtx5://', initial: true }), '/quotes');
  assert.equal(nativeIntent.redirectSystemPath({ path: 'exp://192.168.1.5:8081/--/', initial: true }), '/quotes');
  assert.equal(nativeIntent.redirectSystemPath({ path: 'rtx5:///chart', initial: true }), 'rtx5:///chart');
  assert.equal(nativeIntent.redirectSystemPath({ path: '/', initial: false }), '/');

  const prewarm = readSource('src/utils/startupIoPrewarm.ts');
  const ioCache = readSource('src/utils/startupIoCache.ts');
  assert.match(ioCache, /USER_PREFERENCES_STORAGE_KEY = 'rtx5-user-preferences-v2'/);
  assert.match(prewarm, /export function prewarmStartupIo\(\): void/);
  assert.match(ioCache, /export function consumePrefetchedUserPreferencesRaw\(/);
  assert.match(ioCache, /export async function readPrewarmedTcpBridgeStatus\(/);

  // Android SQLite queue: userPreferencesStorage.getItem never reads chart drawings ahead of core preferences.
  const prefStore = readSource('src/state/userPreferences/store.ts');
  const getItemStart = prefStore.indexOf('getItem: async (name) =>');
  const getItemEnd = prefStore.indexOf('setItem: (name, value) =>', getItemStart);
  const getItemBody = prefStore.slice(getItemStart, getItemEnd);
  assert.match(getItemBody, /consumePrefetchedUserPreferencesRaw\(\)/);
  assert.doesNotMatch(getItemBody, /readChartDrawingRecordsBySymbol\(/);

  // Sentry init is deferred off synchronous module load and called on demand for crashes.
  const sentry = readSource('src/services/sentry.ts');
  assert.match(sentry, /export const ensureSentryInitialized = \(\): void =>/);
  const root = readSource('app/_layout.tsx');
  assert.match(root, /ensureSentryInitialized\(\);/);

  // Heavy invisible hosts (GuestFlowHost, NotificationResponseBridge, BlownAccountJournalNavigator) stay out of Frame-0 InnerLayout.
  const innerStart = root.indexOf('const InnerLayout = memo(function InnerLayout()');
  const innerEnd = root.indexOf('function DeferredHostsMountGate(', innerStart);
  const innerBody = root.slice(innerStart, innerEnd);
  assert.doesNotMatch(innerBody, /<GuestFlowHost \/>|<NotificationResponseBridge \/>|<BlownAccountJournalNavigator \/>/);

  // BiometricLockGate and PendingOrderEventBanner short-circuit before theme/safe-area hooks when inactive.
  const biometric = readSource('src/features/settings/BiometricLockGate.tsx');
  assert.match(biometric, /if \(!biometricLockEnabled \|\| !isLoggedIn\) \{\s*return null;\s*\}/);
  const pendingBanner = readSource('src/ui/components/PendingOrderEventBanner.tsx');
  assert.match(pendingBanner, /if \(notifications\.length === 0\) \{\s*return null;\s*\}/);
});

test('Android cold-start eliminates sans-serif-medium IOExceptions, dark-to-light splash flash, serial I/O prewarm, eager TradeSoundHost WebView, and bridge poll/churn', () => {
  const root = readSource('app/_layout.tsx');
  const patchScript = readSource('scripts/patch-react-native-dev-middleware.js');
  const tradeSoundHost = readSource('src/ui/components/TradeSoundHost.tsx');
  const plugin = readSource('withRtx5BinaryTcpBridge.js');
  const mainAppKt = readSource('android/app/src/main/java/com/rtx5/app/MainApplication.kt');

  // 1. Android navigation themes omit fontFamily so ReactFontManager never throws fonts/sans-serif-medium.ttf/.otf IOExceptions.
  assert.match(root, /const ANDROID_SYSTEM_NAVIGATION_FONTS =[\s\S]*Platform\.OS === 'android'/);
  assert.match(root, /const DARK_NAVIGATION_THEME = \{[\s\S]*ANDROID_SYSTEM_NAVIGATION_FONTS/);
  assert.match(root, /const LIGHT_NAVIGATION_THEME = \{[\s\S]*ANDROID_SYSTEM_NAVIGATION_FONTS/);
  assert.doesNotMatch(root.replace(/\/\/[^\n]*/g, ''), /sans-serif-medium/);

  // 2. entry-classic.js passes theme:'dark' to X5StartupSplash and overlaps prewarmStartupIo() with beginOtaBootWatch().
  const entryStart = patchScript.indexOf('const entryClassicSrc = `');
  const entryEnd = patchScript.indexOf('const currentEntryClassic', entryStart);
  assert.ok(entryStart > 0 && entryEnd > entryStart);
  const entryTemplate = patchScript.slice(entryStart, entryEnd);

  assert.match(entryTemplate, /React\.createElement\(X5StartupSplash, \{[\s\S]*?singleSplash: true,\s*theme: 'dark',/);
  const bootWatchPos = entryTemplate.indexOf('void beginOtaBootWatch();');
  const prewarmTopPos = entryTemplate.indexOf("require('../../src/utils/startupIoPrewarm').prewarmStartupIo()");
  const deferredHostPos = entryTemplate.indexOf('const DeferredAppHost = memo(');
  assert.ok(bootWatchPos > 0 && prewarmTopPos > bootWatchPos && prewarmTopPos < deferredHostPos,
    'prewarmStartupIo() must start alongside beginOtaBootWatch() before DeferredAppHost');

  // 3. TradeSoundHost skips Android cold-start idle Chromium WebView prewarm and avoids about:blank CookieManager URISyntaxException.
  assert.match(tradeSoundHost, /baseUrl:\s*Platform\.OS === 'android' \? 'https:\/\/localhost\/' : 'about:blank'/);
  assert.match(tradeSoundHost, /url === 'https:\/\/localhost\/'/);
  assert.match(tradeSoundHost, /if \(Platform\.OS === 'android' \|\| !isLoggedIn \|\| !tradeSoundsEnabled \|\| mounted\) return undefined;/);

  // 4. Both Android MainApplication.kt and withRtx5BinaryTcpBridge.js use v4 non-polling bridge start and background-only resume recovery.
  for (const [label, src] of [['withRtx5BinaryTcpBridge.js', plugin], ['MainApplication.kt', mainAppKt]] as const) {
    const startIdx = src.indexOf('private fun startRtx5BinaryTcpBridge()');
    const lifecycleIdx = src.indexOf('private fun registerRtx5BridgeLifecycleCallbacks()', startIdx);
    const networkIdx = src.indexOf('private fun registerRtx5NetworkCallback()', lifecycleIdx);
    assert.ok(startIdx > 0 && lifecycleIdx > startIdx && networkIdx > lifecycleIdx, `${label} must define bridge start + lifecycle`);

    const startBody = src.slice(startIdx, lifecycleIdx);
    const lifecycleBody = src.slice(lifecycleIdx, networkIdx);

    assert.doesNotMatch(startBody, /1200L|java\.net\.Socket\(\)/, `${label} must not run a 1200ms socket poll loop on rtx5LifecycleExecutor`);
    assert.match(src, /@Volatile private var rtx5WasBackgrounded = false/);
    assert.match(lifecycleBody, /val resumedFromBackground = rtx5StartedActivities == 0 && rtx5WasBackgrounded/);
    assert.match(lifecycleBody, /rtx5WasBackgrounded = true/);
  }
});
