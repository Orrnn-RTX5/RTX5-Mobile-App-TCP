// =============================================================================
// FILE: chartPreferencesLatencySource.test.ts
//
// Source checks that keep Chart Preferences and the Schema & Colors page fast to open and close.
// Instead of pushing a new screen on the navigation stack on every tap, the app keeps ("retains")
// these screens mounted in hidden "host" layers at the app root and just shows or hides them. Back
// buttons react on touch-down. Heavy parts (live candles, the chart WebView preview) load a moment
// later so the first frame is quick. How it checks: it reads the screens, hosts, controllers and
// the root layout as text and searches them with regular expressions. Nothing is run.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Opening Schema & Colors (and the other config rows) uses the retained host, not a route change,
// and the route warm-up list no longer prefetches it.
test('Chart Preferences opens Schema & Colors on the immediate hosted path without route prefetch', () => {
  // Read the files and cut out the Schema & Colors row and the navigation row component.
  const warmupSource = readSource('src/utils/actionRouteWarmup.ts');
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const hostSource = readSource('src/features/chart/ChartConfigDestinationHost.tsx');
  const controllerSource = readSource('src/features/chart/chartConfigDestinationController.ts');
  const schemaRowStart = settingsSource.indexOf('label="Chart Schema & Colors"');
  const schemaRowSource = settingsSource.slice(schemaRowStart, schemaRowStart + 260);
  const navRowStart = settingsSource.indexOf('function NavRow(');
  const navRowSource = settingsSource.slice(navRowStart, navRowStart + 900);

  // No route warm-up or prefetch for this page anymore.
  assert.doesNotMatch(
    warmupSource,
    /ACTION_ROUTE_WARMUP_PATHS|router\.prefetch|'\/chart\/schema-colors'/,
  );

  // The Schema & Colors tap opens the config destination; the other three config rows do too. The
  // chart tab visual is also prepared so going back is instant.
  // Sidebar-style retained host — no router.push on the tap path for config rows.
  assert.match(
    settingsSource,
    /const handleOpenSchemaColors = useCallback\(\(\) => \{\s*openConfigDestination\('schema-colors', 'schemaColors'\);\s*\}, \[openConfigDestination\]\)/,
  );

  assert.match(settingsSource, /showChartConfigDestination\(destination\)/);
  assert.match(settingsSource, /openConfigDestination\('price-source'/);
  assert.match(settingsSource, /openConfigDestination\('open-order-mode'/);
  assert.match(settingsSource, /openConfigDestination\('alerts'/);
  assert.match(settingsSource, /showFastTabVisual\('chart'\)/);

  // The host and controller exist; showing a page publishes "visible, not ready yet" first.
  assert.match(hostSource, /ChartConfigDestinationHost/);
  assert.match(hostSource, /schema-colors|price-source|open-order-mode|alerts/);
  assert.match(controllerSource, /export function showChartConfigDestination/);
  assert.match(controllerSource, /revealMounted: \(revision\) =>/);
  assert.match(
    controllerSource,
    /show: \(destination\) => \{[\s\S]*ready: false,[\s\S]*visible: true/,
  );

  // The host mounts the page first and makes it active only when it is ready; the page's first
  // layout tells the controller it may be revealed.
  assert.match(
    hostSource,
    /const mounted = snapshot\.visible && snapshot\.destination === destination[\s\S]*const active = mounted && snapshot\.ready/,
  );

  assert.match(
    hostSource,
    /onLayout=\{\(\) => \{[\s\S]*chartConfigDestinationController\.revealMounted\(snapshot\.revision\)/,
  );

  // The host layer is see-through (no dark background flash).
  assert.match(hostSource, /backgroundColor: 'transparent'/);
  assert.doesNotMatch(hostSource, /backgroundColor: '#0B1220'/);

  // The row uses the open handler, and navigation rows act on press with no delay (not on
  // touch-down, so scrolling does not open them).
  assert.notEqual(schemaRowStart, -1);
  assert.match(schemaRowSource, /onPress=\{handleOpenSchemaColors\}/);
  assert.notEqual(navRowStart, -1);
  assert.match(navRowSource, /onPress=\{onPress\}[\s\S]*unstable_pressDelay=\{0\}/);
  assert.doesNotMatch(navRowSource, /activateOnPressIn|activateOnTouchStart/);
});

// Back buttons on both pages react as soon as the finger touches them.
test('Chart Preferences and Schema & Colors back controls fire on touch-down', () => {
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const schemaSource = readSource('src/features/settings/ChartPropertiesScreen.tsx');

  // Cut out the two back buttons.
  const settingsBackStart = settingsSource.indexOf('onPress={handleReturnToChart}');
  const settingsBackSource = settingsSource.slice(settingsBackStart, settingsBackStart + 360);
  const schemaBackStart = schemaSource.indexOf('onPress={handleReturnFromSchema}');
  const schemaBackSource = schemaSource.slice(schemaBackStart, schemaBackStart + 380);

  // Both act on touch-down with no press delay.
  assert.notEqual(settingsBackStart, -1);
  assert.match(settingsBackSource, /activateOnPressIn[\s\S]*activateOnTouchStart[\s\S]*unstable_pressDelay=\{0\}/);
  assert.notEqual(schemaBackStart, -1);
  assert.match(schemaBackSource, /activateOnPressIn[\s\S]*activateOnTouchStart[\s\S]*unstable_pressDelay=\{0\}/);

  // When hosted, Schema & Colors back just calls the host's close function.
  assert.match(
    schemaSource,
    /const handleReturnFromSchema = useCallback\(\(\) => \{[\s\S]*if \(hosted && onHostedBack\) \{[\s\S]*onHostedBack\(\);/,
  );

  // When hosted, Chart Preferences back hides the layer; otherwise it goes back in the stack after
  // the next drawn frame.
  // Hosted toolbar open: hide retained layer immediately. Route path still uses deferred stack back.
  assert.match(
    settingsSource,
    /const handleReturnToChart = useCallback\(\(\) => \{[\s\S]*if \(hosted && onHostedBack\) \{[\s\S]*onHostedBack\(\);[\s\S]*scheduleBackNavigationAfterVisualFrame\(\(\) => \{[\s\S]*safeRouterBack\(router, '\/\(tabs\)\/chart'\)/,
  );
});

// "Chart Preferences" on the top Chart toolbar shows the retained settings host; it never pushes
// the settings route and is no longer duplicated in the 3-dot More menu.
test('Chart toolbar Preferences opens and closes via retained host (no stack push on tap)', () => {
  const nativeSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const hostSource = readSource('src/features/chart/ChartSettingsHost.tsx');
  const controllerSource = readSource('src/features/chart/chartSettingsHostController.ts');
  const settingsSource = readSource('src/features/chart/ChartSettingsScreen.tsx');
  const rootSource = readSource('app/_layout.tsx');

  // The open handler shows the settings host and does not push a route.
  assert.match(
    nativeSource,
    /const handleOpenSettingsScreen = useCallback\(\(\) => \{[\s\S]*showChartSettingsHost\(\);/,
  );

  assert.doesNotMatch(
    nativeSource.slice(
      nativeSource.indexOf('const handleOpenSettingsScreen'),
      nativeSource.indexOf('const handleToggleChartExpanded'),
    ),
    /router\.push\(['"]\/chart\/settings['"]\)/,
  );

  // Chart Preferences lives on the top Chart toolbar (not inside the 3-dot More menu).
  const moreActionsSource = nativeSource.slice(
    nativeSource.indexOf('const chartMoreActions'),
    nativeSource.indexOf('const chartScaleActions'),
  );
  assert.doesNotMatch(moreActionsSource, /label: t\('Chart Preferences'\)/);

  const toolbarSource = nativeSource.slice(
    nativeSource.indexOf('const renderCompactHeaderToolbar'),
    nativeSource.indexOf('const renderChartTradeSheetTopHeader'),
  );
  assert.match(
    toolbarSource,
    /accessibilityLabel=\{t\('Chart Preferences'\)\}[\s\S]*onPress=\{\(\) => routeChartWindowToolbarAction\('settings'\)\}[\s\S]*name="options-outline"/,
  );

  // The chart window toolbar's settings button uses the same handler.
  assert.match(
    nativeSource,
    /useChartWindowToolbarRouter\([\s\S]*settings: handleOpenSettingsScreen/,
  );

  // The host draws the settings screen in hosted mode, shows and hides it by changing the native
  // view directly, and the controller switches it on and off.
  assert.match(hostSource, /ChartSettingsScreen[\s\S]*hosted[\s\S]*onHostedBack=\{closeHost\}/);
  assert.match(hostSource, /setNativeProps/);
  assert.match(controllerSource, /export function showChartSettingsHost/);
  assert.match(controllerSource, /visualApplier\?\.\(true\)/);
  assert.match(controllerSource, /visualApplier\?\.\(false\)/);

  // The settings screen accepts the hosted flag and the hosted back callback.
  assert.match(settingsSource, /hosted\?: boolean/);
  assert.match(settingsSource, /onHostedBack\?: \(\) => void/);

  // The root layout mounts the settings host in the right order with the other hosts.
  assert.match(rootSource, /import \{ ChartSettingsHost \} from/);
  assert.match(
    rootSource,
    /<ChartSettingsHost \/>[\s\S]*<ChartConfigDestinationHost \/>[\s\S]*<SidebarDrawer \/>/,
  );
});

// Schema & Colors starts the live bid (sell price) at once, but waits 120 ms before loading
// candles and the chart WebView preview, so the page appears quickly.
test('Schema & Colors primes Bid immediately while deferring candles and WebView content', () => {
  const source = readSource('src/features/settings/ChartPropertiesScreen.tsx');
  const previewHostStart = source.indexOf('<View style={[styles.previewChart');
  const previewHostSource = source.slice(previewHostStart, previewHostStart + 1600);

  // The delay and the hook that waits for it.
  assert.match(source, /SCHEMA_COLORS_PREVIEW_DELAY_MS = 120/);
  assert.match(source, /useDeferredRouteContentReady\(\s*SCHEMA_COLORS_PREVIEW_DELAY_MS,\s*isScreenFocused,\s*\)/);

  // The live quote runs only while the page is focused/active; the preview runs only after the
  // delay. Both stop while the color editor is open.
  assert.match(source, /const quoteActive = isScreenFocused && !colorEditorOpen/);
  assert.match(source, /const previewActive = previewContentReady && isScreenFocused && !colorEditorOpen/);

  // The quote uses the early flag, the candles use the delayed flag.
  assert.match(source, /useLiveSymbolQuote\(chartSymbol, quoteActive, 0\)/);
  assert.doesNotMatch(source, /useLiveSymbolQuote\(chartSymbol, previewActive, 0\)/);
  assert.match(source, /useLiveCandles\(chartSymbol, chartTimeframe, previewActive\)/);

  // A hosted page counts as focused only when its host says it is active.
  // Hosted layers must not inherit useIsFocused() (always true outside a
  // navigator screen); only hostedActive may activate a hosted instance.
  assert.match(source, /const isScreenFocused = hosted \? hostedActive : navigationFocused/);

  // Until ready, the preview area shows a placeholder that fills it; the preview is 240 high.
  assert.notEqual(previewHostStart, -1);
  assert.match(previewHostSource, /\{previewContentReady && \(Platform\.OS === 'android' \|\| isScreenFocused\) \? \([\s\S]*<LiveChartPreview/);
  assert.match(previewHostSource, /active=\{previewActive\}/);
  assert.match(previewHostSource, /testID="chart-live-preview-placeholder"[\s\S]*style=\{StyleSheet\.absoluteFillObject\}/);
  assert.match(source, /previewChart: \{\s*height: 240,/);

  // The pop-up windows are created only when opened.
  // Closed Android Modal windows must not be created during the destination's
  // first mount; their dialog surface can otherwise flash before visible=false
  // reaches the native window.
  assert.match(source, /\{schemeModalOpen \? \(\s*<Modal/);
  assert.match(source, /\{activeColorKey !== null \? \(\s*<Modal/);
});

// The timeframe picker on Schema & Colors is a kept-mounted overlay driven by a controller.
// Opening it must not change React state, so the chart preview does not redraw.
test('Schema & Colors reuses the retained Chart timeframe picker without reconciling the preview', () => {
  const source = readSource('src/features/settings/ChartPropertiesScreen.tsx');

  // Cut out the ticker area (extracted into the memoized live-meta header), the picker host
  // component, the screen, and both open handlers.
  const metaStart = source.indexOf('{showTicker && (');
  const metaEnd = source.indexOf('{showOhlcRow && (', metaStart);
  const metaSource = source.slice(metaStart, metaEnd);
  const hostStart = source.indexOf('const ChartPropertiesTimeframePickerHost =');
  const screenStart = source.indexOf('export function ChartPropertiesScreen');
  const hostSource = source.slice(hostStart, screenStart);
  const screenSource = source.slice(screenStart);
  const openStart = screenSource.indexOf('const handleOpenTimeframePicker');
  const openEnd = screenSource.indexOf('const handleTimeframeSelect', openStart);
  const openSource = screenSource.slice(openStart, openEnd);
  const hostOpenStart = hostSource.indexOf('const open = useCallback');
  const hostOpenEnd = hostSource.indexOf('React.useImperativeHandle', hostOpenStart);
  const hostOpenSource = hostSource.slice(hostOpenStart, hostOpenEnd);

  // It imports the timeframe list, the shared picker overlay and its controller.
  assert.match(source, /import \{ CANDLE_HISTORY_TIMEFRAMES \} from '\.\.\/\.\.\/domain\/candles\/core\/timeframeUtils'/);
  assert.match(source, /import \{ ChartTimeframePickerOverlay \} from '\.\.\/chart\/components\/ChartTimeframePickerSheet'/);
  assert.match(source, /import \{[\s\S]*createChartTimeframePickerController,[\s\S]*type ChartTimeframePickerController,[\s\S]*\} from '\.\.\/chart\/chartTimeframePickerController'/);

  // The picker host is memoized (skips redraws when props did not change), creates its controller
  // once, and offers an open function to the parent.
  assert.notEqual(hostStart, -1);
  assert.notEqual(screenStart, -1);
  assert.match(hostSource, /React\.memo\(React\.forwardRef</);
  assert.match(hostSource, /const \[controller\] = useState<ChartTimeframePickerController>\([\s\S]*createChartTimeframePickerController/);
  assert.match(hostSource, /React\.useImperativeHandle\(ref, \(\) => \(\{ open \}\), \[open\]\)/);

  // Open only works while active, and only tells the controller to show (no state setters, no
  // timers, no preference reads).
  assert.match(hostOpenSource, /if \(!active\) return;[\s\S]*controller\.show\(\)/);
  assert.doesNotMatch(hostOpenSource, /\bset[A-Z]\w*\s*\(|requestAnimationFrame|setTimeout|useUserPreferences/);

  // When the page becomes inactive the picker hides; choosing a timeframe hides it and reports the
  // choice.
  assert.match(hostSource, /useEffect\(\(\) => \{\s*if \(!active\) \{\s*controller\.hide\(\)/);
  assert.match(hostSource, /const handleSelect = useCallback\(\(timeframe: string\) => \{\s*controller\.hide\(\);\s*onSelect\(timeframe\)/);

  // The overlay is always drawn with all its settings, never removed or replaced by a pop-up.
  assert.match(hostSource, /return \(\s*<ChartTimeframePickerOverlay/);
  assert.match(hostSource, /<ChartTimeframePickerOverlay[\s\S]*controller=\{controller\}[\s\S]*activeTimeframe=\{activeTimeframe\}[\s\S]*supportedTimeframes=\{CANDLE_HISTORY_TIMEFRAMES\}[\s\S]*accentColor=\{accentColor\}[\s\S]*isDark=\{isDark\}[\s\S]*textColor=\{textColor\}[\s\S]*mutedColor=\{mutedColor\}[\s\S]*onSelect=\{handleSelect\}/);
  assert.doesNotMatch(hostSource, /\bhostReady\b|\bsetHostReady\b|return null|<Modal|<ActionSheet/);
  assert.doesNotMatch(hostSource, /\{(?:timeframePickerOpen|visible)\s*\?\s*\(/);

  // The screen has no "picker open" state of its own; it opens the picker through a ref.
  assert.doesNotMatch(screenSource, /const \[timeframePickerOpen, setTimeframePickerOpen\]|setTimeframePickerOpen\(|<ActionSheet/);
  assert.match(source, /const timeframePickerHostRef = useRef<ChartPropertiesTimeframePickerHostHandle>\(null\)/);
  assert.match(openSource, /timeframePickerHostRef\.current\?\.open\(\)/);
  assert.doesNotMatch(openSource, /\bset[A-Z]\w*\s*\(|requestAnimationFrame|setTimeout|useUserPreferences/);

  // Choosing a timeframe saves it in the user preferences.
  assert.match(source, /const handleTimeframeSelect = useCallback\(\(nextTimeframe: string\) => \{[\s\S]*useUserPreferences\.getState\(\)[\s\S]*preferences\.setChartTimeframe\(nextTimeframe\)/);

  // The timeframe button in the ticker area is accessible, opens on touch-down and shows the
  // symbol, timeframe and a down arrow.
  assert.notEqual(metaStart, -1);
  assert.notEqual(metaEnd, -1);
  assert.match(screenSource, /showTicker=\{Boolean\(chartDisplay\.showTicker\)\}/);
  assert.match(metaSource, /<Pressable[\s\S]*accessibilityRole="button"[\s\S]*accessibilityLabel=\{t\('Select Timeframe'\)\}[\s\S]*accessibilityValue=\{\{ text: chartTimeframe \}\}[\s\S]*onPress=\{handleOpenTimeframePicker\}/);
  assert.match(metaSource, /activateOnPressIn[\s\S]*unstable_pressDelay=\{0\}[\s\S]*latencyLabel="chartProperties\.timeframePicker\.open"/);
  assert.match(metaSource, /chartSymbol\.replace[\s\S]*chartTimeframe[\s\S]*name="chevron-down"/);

  // The picker host sits after the scroll view with all its settings, the old global picker
  // functions are not used, and candles and the preview follow the chosen timeframe.
  assert.match(screenSource, /<\/ScrollView>\s*<ChartPropertiesTimeframePickerHost[\s\S]*ref=\{timeframePickerHostRef\}[\s\S]*active=\{isScreenFocused\}[\s\S]*activeTimeframe=\{chartTimeframe\}[\s\S]*accentColor=\{T\.trading\.buy\.primary\}[\s\S]*isDark=\{isDark\}[\s\S]*textColor=\{T\.text\}[\s\S]*mutedColor=\{T\.textMuted\}[\s\S]*onSelect=\{handleTimeframeSelect\}/);
  assert.doesNotMatch(source, /showChartTimeframePicker|hideChartTimeframePicker/);
  assert.match(source, /useLiveCandles\(chartSymbol, chartTimeframe, previewActive\)/);
  assert.match(source, /<LiveChartPreview[\s\S]*timeframe=\{chartTimeframe\}/);
});

// The root layout imports and mounts the hosts in the expected order.
test('root layout mounts ChartSettingsHost and ChartConfigDestinationHost with other retained hosts', () => {
  const rootSource = readSource('app/_layout.tsx');
  assert.match(rootSource, /import \{ ChartConfigDestinationHost \} from/);
  assert.match(rootSource, /import \{ ChartSettingsHost \} from/);
  assert.match(rootSource, /import \{ TradePositionActionHost \} from/);
  assert.match(
    rootSource,
    /<TradePositionActionHost \/>[\s\S]*<ChartSettingsHost \/>[\s\S]*<ChartConfigDestinationHost \/>[\s\S]*<SidebarDrawer \/>/,
  );
});

