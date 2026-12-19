import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Memory & Performance screen registers route in app/_layout.tsx', () => {
  const layoutSource = readSource('app/_layout.tsx');

  assert.match(
    layoutSource,
    /<Stack\.Screen\s+name=['"]settings\/memory-performance['"]\s+options={sidebarDetailScreenOptions}\s*\/>/,
  );
});

test('Memory & Performance route file exists as thin wrapper', () => {
  const routeSource = readSource('app/settings/memory-performance.tsx');

  assert.match(
    routeSource,
    /import\s+\{\s*MemoryPerformanceScreen\s*\}\s+from\s+['"]\.\.\/\.\.\/src\/features\/settings\/MemoryPerformanceScreen['"]/,
  );
  assert.match(routeSource, /export\s+default\s+function\s+\w+Route\s*\(\s*\)\s*{/);
  assert.match(routeSource, /return\s+<MemoryPerformanceScreen\s*\/>/);
});

test('SettingsScreen adds Memory & Performance to SETTINGS_READY_ROUTE_PATHS', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /'\/settings\/memory-performance'/);
});

test('SettingsScreen includes Memory & Performance in SEARCHABLE_ITEMS with correct fields', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /title: 'Memory & Performance'/);
  assert.match(settingsSource, /sub: 'RAM, Hermes & cache usage'/);
  assert.match(settingsSource, /icon: 'hardware-chip-outline'/);
  assert.match(settingsSource, /tone: 'secondary'/);
  assert.match(
    settingsSource,
    /keywords: \['RAM', 'Memory', 'Hermes', 'Heap', 'Cache', 'Storage', 'Performance', 'Diagnostics', 'GC'\]/,
  );
  assert.match(settingsSource, /routePath: '\/settings\/memory-performance'/);
});

test('SettingsScreen adds handleOpenMemoryPerformance callback', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /const handleOpenMemoryPerformance = useCallback\(/);
  assert.match(settingsSource, /openReadySettingsRoute\('\/settings\/memory-performance'\)/);
});

test('SettingsScreen adds handlePrepareMemoryPerformance callback', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /const handlePrepareMemoryPerformance = useCallback\(/);
  assert.match(settingsSource, /prepareReadySettingsRoute\('\/settings\/memory-performance'\)/);
});

test('SettingsScreen renders Memory & Performance SettingRow in Card 3', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /icon="hardware-chip-outline"/);
  assert.match(settingsSource, /title=\{t\('Memory & Performance'\)\}/);
  assert.match(settingsSource, /sub=\{t\('RAM, Hermes & cache usage'\)\}/);
  assert.match(settingsSource, /onPress=\{handleOpenMemoryPerformance\}/);
  assert.match(settingsSource, /onPressIn=\{handlePrepareMemoryPerformance\}/);
});

test('SettingsScreen preserves existing Help row after adding Memory & Performance', () => {
  const settingsSource = readSource('src/features/settings/SettingsScreen/SettingsScreen.tsx');

  assert.match(settingsSource, /title=\{t\('Help'\)\}/);
  assert.match(settingsSource, /sub=\{t\('FAQ'\)\}/);
  assert.match(settingsSource, /icon="help-circle-outline"/);
  assert.match(settingsSource, /onPress=\{\(\) => openReadySettingsRoute\('\/settings\/help'\)\}/);
  assert.match(settingsSource, /onPressIn=\{handlePrepareHelp\}/);
});

test('SidebarDestinationHost does not retain MemoryPerformanceScreen', () => {
  const sidebarSource = readSource('src/ui/components/SidebarDestinationHost.tsx');

  assert.doesNotMatch(sidebarSource, /MemoryPerformanceScreen/);
  assert.doesNotMatch(sidebarSource, /memory-performance/);
  assert.doesNotMatch(sidebarSource, /MemoryPerformance/);
});

test('MemoryPerformanceScreen imports required diagnostics helpers, UI primitives, and theme/typography tokens', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  assert.match(screenSource, /collectMemoryDiagnosticsSnapshot/);
  assert.match(screenSource, /optimizeAppMemoryAndMeasure/);
  assert.match(screenSource, /buildMemoryDiagnosticsReportText/);
  assert.match(screenSource, /formatMemoryBytes/);
  assert.match(screenSource, /formatMemoryPercent/);
  assert.match(screenSource, /formatDurationMs/);
  assert.match(screenSource, /type MemoryDiagnosticsSnapshot/);
  assert.match(screenSource, /type MemoryHealthLevel/);
  assert.match(screenSource, /type MemoryOptimizationResult/);
  assert.match(screenSource, /from '\.\.\/\.\.\/services\/memoryDiagnostics'/);
  assert.match(screenSource, /IosSettingsStackBackButton/);
  assert.match(screenSource, /<Screen noBottomInset>/);
  assert.match(screenSource, /FastPressable/);
  assert.match(screenSource, /useIsFocused/);
  assert.match(screenSource, /useThemeMode/);
  assert.match(screenSource, /themeMode === 'light' \? GLight : GDark/);
  assert.match(screenSource, /useTranslation/);
  assert.match(screenSource, /useSafeAreaInsets/);
  assert.match(screenSource, /FONT_SIZE/);
  assert.match(screenSource, /FONT_WEIGHT/);
  assert.match(screenSource, /fontVariant: TABULAR_NUMS/);
  assert.match(screenSource, /StyleSheet\.create\(/);
  assert.match(screenSource, /memo\(/);
});

test('MemoryPerformanceScreen defaults live polling to Live 2s (true) and stops on blur, pause, or background', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  assert.match(screenSource, /LIVE_POLLING_INTERVAL_MS = 2000/);
  assert.match(screenSource, /COPY_CONFIRMATION_DURATION_MS = 2000/);
  assert.match(screenSource, /const \[isLivePolling, setIsLivePolling\] = useState\(true\)/);
  assert.match(screenSource, /setIsLivePolling\(\(prev\) => !prev\)/);
  assert.match(screenSource, /t\('Live 2s'\)/);
  assert.match(screenSource, /t\('Paused'\)/);
  assert.match(screenSource, /collectLiveRamSample/);
  assert.match(screenSource, /subscribeMemoryDiagnosticsSnapshot/);
  assert.match(screenSource, /if \(!isFocused\)/);
  assert.match(screenSource, /!isLivePolling \|\| !isAppActive/);
  assert.match(screenSource, /AppState\.addEventListener\('change'/);
  assert.match(screenSource, /state !== 'active'/);
  assert.match(screenSource, /isMountedRef\.current = true/);
  assert.match(screenSource, /isMountedRef\.current = false/);
  assert.match(screenSource, /setInterval\(collectLiveTick, LIVE_POLLING_INTERVAL_MS\)/);
  assert.match(screenSource, /clearInterval\(pollIntervalRef\.current\)/);
});

test('MemoryPerformanceScreen exposes Live Floating RAM Monitor native Switch, Running Peak RAM, and lazy root LiveRamOverlay', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');
  const overlaySource = readSource('src/ui/components/LiveRamOverlay.tsx');
  const storeSource = readSource('src/state/liveRamOverlayState.ts');
  const layoutSource = readSource('app/_layout.tsx');

  // Screen exposes native Switch toggle, peak running RAM, and live clock timestamp.
  assert.match(screenSource, /t\('Live Floating RAM Monitor'\)/);
  assert.match(screenSource, /<Switch[\s\S]*testID="memory-performance-floating-overlay-toggle"/);
  assert.match(screenSource, /useLiveRamOverlayState/);
  assert.match(screenSource, /t\('Running Peak RAM'\)/);
  assert.match(screenSource, /formatLiveClockTime/);

  // Session-only store defaults to disabled (zero cold-start / idle cost).
  assert.match(storeSource, /enabled:\s*false/);

  // Floating overlay short-circuits before timers/hooks when disabled, is draggable + non-blocking,
  // and pauses in background or during iOS scroll.
  assert.match(overlaySource, /if \(!enabled\) \{\s*return null;\s*\}/);
  assert.match(overlaySource, /LIVE_OVERLAY_POLL_INTERVAL_MS = 4000/);
  assert.match(overlaySource, /pointerEvents="box-none"/);
  assert.match(overlaySource, /PanResponder\.create\(/);
  assert.match(overlaySource, /isIosScrollPaused\(\)/);
  assert.match(overlaySource, /AppState\.addEventListener\('change'/);
  assert.match(overlaySource, /collectLiveRamSample/);

  // Mounted lazily inside DeferredRootRetainedHosts (never Frame-0 InnerLayout).
  const deferredStart = layoutSource.indexOf('const DeferredRootRetainedHosts = memo(');
  const innerStart = layoutSource.indexOf('const InnerLayout = memo(');
  assert.ok(deferredStart > innerStart && innerStart > 0);
  const innerBody = layoutSource.slice(innerStart, deferredStart);
  assert.doesNotMatch(innerBody, /<LiveRamOverlay\b/);
  assert.match(layoutSource.slice(deferredStart), /<LiveRamOverlay \/>/);
});

test('MemoryPerformanceScreen wires IosSettingsStackBackButton with fallbackHref and no onPress prop', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  assert.match(screenSource, /<IosSettingsStackBackButton[\s\S]*fallbackHref="\/\(tabs\)\/settings"/);
  assert.doesNotMatch(screenSource, /<IosSettingsStackBackButton[^>]*onPress=/);
});

test('MemoryPerformanceScreen renders 3 focused pillars ONLY: RAM, ROM, and Hermes', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  // 3 KPI tiles (RAM, ROM, Hermes)
  assert.match(screenSource, /t\('App RAM Usage'\)/);
  assert.match(screenSource, /t\('App ROM'\)/);
  assert.match(screenSource, /t\('Hermes Heap'\)/);
  assert.match(screenSource, /t\('of device RAM'\)/);
  assert.match(screenSource, /t\('App Process RAM'\)/);
  assert.match(screenSource, /t\('Reserved'\)/);

  // 3 progress bars (App RAM Share, ROM Usage, Hermes Heap Utilization)
  assert.match(screenSource, /t\('App RAM Share'\)/);
  assert.match(screenSource, /snapshot\.native\.appShareOfDeviceRamPct/);
  assert.match(screenSource, /t\('ROM Usage'\)/);
  assert.match(screenSource, /snapshot\.native\.storageUsedPct/);
  assert.match(screenSource, /t\('Hermes Heap Utilization'\)/);
  assert.match(screenSource, /snapshot\.hermes\.heapUtilizationPct/);

  // Primary actions & dynamic clipboard require
  assert.match(screenSource, /t\('Optimize & Free Memory'\)/);
  assert.match(screenSource, /handleOptimizeMemory/);
  assert.match(screenSource, /<ActivityIndicator/);
  assert.match(screenSource, /t\('Copy Report'\)/);
  assert.match(screenSource, /t\('Copied'\)/);
  assert.match(screenSource, /require\('expo-clipboard'\)/);
  assert.match(screenSource, /Clipboard\.setStringAsync/);
  assert.doesNotMatch(screenSource, /^import.*expo-clipboard/m);

  // Card 1: App RAM & Memory
  assert.match(screenSource, /t\('App RAM & Memory'\)/);
  assert.match(screenSource, /t\('Total App RAM'\)/);
  assert.match(screenSource, /t\('Private App RAM'\)/);
  assert.match(screenSource, /t\('App Share of Device RAM'\)/);
  assert.match(screenSource, /t\('Memory Source'\)/);
  assert.match(screenSource, /t\('OS Memory Pressure'\)/);

  // Card 2: ROM & Storage
  assert.match(screenSource, /t\('ROM & Storage'\)/);
  assert.match(screenSource, /t\('App ROM \(Data \+ Cache\)'\)/);
  assert.match(screenSource, /t\('App Data'\)/);
  assert.match(screenSource, /t\('App Cache'\)/);
  assert.match(screenSource, /t\('ROM Used \/ Total'\)/);
  assert.match(screenSource, /t\('ROM Free'\)/);
  assert.match(screenSource, /t\('ROM Utilization'\)/);

  // Card 3: Hermes JS Engine
  assert.match(screenSource, /t\('Hermes JS Engine'\)/);
  assert.match(screenSource, /t\('JS Allocated'\)/);
  assert.match(screenSource, /t\('JS Reserved Heap'\)/);
  assert.match(screenSource, /t\('Heap Utilization'\)/);
  assert.match(screenSource, /t\('External Native Bytes'\)/);
  assert.match(screenSource, /t\('Cumulative Allocated'\)/);
  assert.match(screenSource, /t\('Total GC Cycles'\)/);
  assert.match(screenSource, /t\('GC Time & CPU Time'\)/);
  assert.match(screenSource, /t\('Engine & GC'\)/);
});

test('MemoryPerformanceScreen removes device-wide RAM tile/rows, SVG sparkline, raw Hermes counters, WebView card, and subsystems card', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  // Removed SVG sparkline & react-native-svg dependency
  assert.doesNotMatch(screenSource, /react-native-svg/);
  assert.doesNotMatch(screenSource, /<Svg\b/);
  assert.doesNotMatch(screenSource, /<Polyline\b/);
  assert.doesNotMatch(screenSource, /<Circle\b/);
  assert.doesNotMatch(screenSource, /Live Memory Trend/);
  assert.doesNotMatch(screenSource, /SPARKLINE_BUFFER_SIZE/);
  assert.doesNotMatch(screenSource, /sparklineBuffer/);

  // Removed Device RAM KPI tile, progress bar, and device-wide OS rows
  assert.doesNotMatch(screenSource, /t\('Device RAM'\)/);
  assert.doesNotMatch(screenSource, /t\('Device RAM Usage'\)/);
  assert.doesNotMatch(screenSource, /t\('Device & OS RAM'\)/);
  assert.doesNotMatch(screenSource, /Total Physical RAM/);
  assert.doesNotMatch(screenSource, /Used RAM/);
  assert.doesNotMatch(screenSource, /Free RAM/);
  assert.doesNotMatch(screenSource, /Usable RAM/);
  assert.doesNotMatch(screenSource, /Device Storage/);
  assert.doesNotMatch(screenSource, /Thermal State/);
  assert.doesNotMatch(screenSource, /Battery Level/);
  assert.doesNotMatch(screenSource, /Native UI Frames/);

  // Removed 50-row collapsible raw Hermes counters
  assert.doesNotMatch(screenSource, /All Raw Hermes Counters/);
  assert.doesNotMatch(screenSource, /isHermesExpanded/);
  assert.doesNotMatch(screenSource, /rawCounters/);

  // Removed Card 3 (Chart WebView & GPU Canvas) and Card 4 (App Caches & Retained Subsystems)
  assert.doesNotMatch(screenSource, /Chart WebView & GPU Canvas/);
  assert.doesNotMatch(screenSource, /WKWebView Isolation/);
  assert.doesNotMatch(screenSource, /App Caches & Retained Subsystems/);
  assert.doesNotMatch(screenSource, /Conserving Memory Mode/);
});

test('MemoryPerformanceScreen avoids iOS UIScrollView freeze and defers initial main-thread native probe until after push transition', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  // ScrollView must allow iOS content-touch cancellation and pause polling while scrolling.
  assert.match(screenSource, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
  assert.doesNotMatch(screenSource, /canCancelContentTouches=\{false\}/);
  assert.match(screenSource, /useIosScrollPauseHandlers/);
  assert.match(screenSource, /isIosScrollPaused/);
  assert.match(screenSource, /style=\{styles\.scroll\}/);
  assert.match(screenSource, /contentInsetAdjustmentBehavior="never"/);
  assert.match(screenSource, /automaticallyAdjustContentInsets=\{false\}/);

  // Initial snapshot must defer past UIKit push transition on iOS using RN 0.88-safe timers + rAF
  // (NEVER `InteractionManager`, which React Native 0.88 removed at runtime -> undefined crash on iOS).
  assert.doesNotMatch(screenSource, /\bInteractionManager\b/);
  assert.match(screenSource, /POST_TRANSITION_SAMPLE_FALLBACK_MS/);
  assert.match(screenSource, /requestAnimationFrame/);
  assert.match(screenSource, /getLastMemoryDiagnosticsSnapshot/);
});

test('MemoryPerformanceScreen has file header and JSDoc comments', () => {
  const screenSource = readSource('src/features/settings/MemoryPerformanceScreen.tsx');

  assert.match(screenSource, /\/\/ FILE: src\/features\/settings\/MemoryPerformanceScreen\.tsx/);
  assert.match(screenSource, /\/\/ WHAT THIS FILE DOES/);
  assert.match(screenSource, /\/\/ Live polling interval/);
  assert.match(screenSource, /\/\/ Dark\/light theme color tokens/);
  assert.match(screenSource, /\/\*\*/);
  assert.match(screenSource, /Runs the "Optimize & Free Memory" routine/);
});
