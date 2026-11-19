// =============================================================================
// FILE: chartActionLaunchSource.test.ts
//
// Source checks for the "instant launch" of the four Chart "More" screens (Objects, Trading
// calculator, Analytics, Specification). How it works in the app: light "launch shells" (covers
// that look like each screen) stay mounted above the navigation stack. A tap shows the right cover
// at once; the real screen is built behind it and removes the cover once it has been laid out. How
// it checks: it reads the source files as text and searches them with regular expressions. It does
// not run the screens. So renaming one of the searched pieces of code fails this test on purpose,
// to make the developer check the launch flow still works. Files read: the native Chart screen,
// the launch host and shell, and the app root layout.
// =============================================================================

// Test tools and file reading helpers.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Helper: read a project file as text (paths are relative to the project folder).
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The four source files this test inspects.
const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
const hostSource = readSource('src/features/chart/ChartActionLaunchHost.tsx');
const shellSource = readSource('src/features/chart/ChartActionLaunchShell.tsx');
const rootSource = readSource('app/_layout.tsx');

// The root layout must mount the launch host above the screens, in a fixed order between the other
// global hosts (trade actions, chart settings, config destinations, side drawer).
test('root keeps four lightweight Chart More launch shells mounted above the stack', () => {
  assert.match(rootSource, /import \{ ChartActionLaunchHost \} from/);
  assert.match(
    rootSource,
    /<TradePositionActionHost \/>[\s\S]*<ChartActionLaunchHost \/>[\s\S]*<ChartSettingsHost \/>[\s\S]*<ChartConfigDestinationHost \/>[\s\S]*<SidebarDrawer \/>/,
  );

  // The host shows and hides covers by changing the native view directly (without a React redraw),
  // waits for drawn frames, and registers itself with the launch controller.
  assert.match(hostSource, /setNativeProps/);
  assert.match(hostSource, /subscribeAfterVisualFrame/);
  assert.match(hostSource, /registerVisualApplier\([\s\S]*applyVisualDestinationNow/);

  // The host knows all four destinations and draws one shell per destination.
  for (const destination of ['objects', 'calculator', 'analytics', 'specification']) {
    assert.match(hostSource, new RegExp(`'${destination}'`));
  }

  assert.match(hostSource, /CHART_ACTION_LAUNCH_DESTINATIONS\.map/);
  assert.match(hostSource, /<ChartActionLaunchShell[\s\S]*destination=\{destination\}/);

  // The shell has a light body for each destination.
  assert.match(shellSource, /ObjectsLaunchBody/);
  assert.match(shellSource, /CalculatorLaunchBody/);
  assert.match(shellSource, /AnalyticsLaunchBody/);
  assert.match(shellSource, /SpecificationLaunchBody/);

  // The shells must not load live market data or run calculations. They are always mounted, so any
  // live data hook here would cost work all the time.
  assert.doesNotMatch(shellSource, /useMarketData|useLiveCandles|useInstrumentMeta|useMarketStatus|useMarginCalculation|useProfitCalculation/);
});

// In the Chart "More" sheet, the four actions react when the finger touches down (not on release),
// and the sheet does not wait to close before running them.
test('Chart More route actions reveal on touch-down before deferred route construction', () => {
  assert.match(chartSource, /runActionAfterClose: false[\s\S]*actions: chartMoreActions/);

  // Each of the four menu entries is set to act on touch-down.
  for (const label of ['Objects', 'Trading calculator', 'Analytics', 'Specification']) {
    assert.match(
      chartSource,
      new RegExp(`label: t\\('${label}'\\)[\\s\\S]*?activateOnPressIn: true[\\s\\S]*?onPress:`),
    );
  }

  // Exactly four menu actions let the cover take over before the sheet finishes closing.
  assert.equal(
    (chartSource.match(/deferCloseCommitForVisualHandoff: true/g) ?? []).length,
    4,
  );

  // Cut out the Objects tap handler (from its start to the next handler).
  const objectsHandler = chartSource.slice(
    chartSource.indexOf('const handleOpenObjectsScreen'),
    chartSource.indexOf('const handleOpenSignalDetails'),
  );

  // Objects shows its cover and schedules the navigation with the launch revision.
  assert.match(objectsHandler, /showChartActionLaunch\('objects', chartSymbol\)/);
  assert.match(objectsHandler, /scheduleChartActionLaunchNavigation\(launchRevision/);

  // The cover is shown before the app asks the chart WebView for the current drawings. That
  // request can take time, and the user should already see the Objects cover meanwhile.
  assert.ok(
    objectsHandler.indexOf("showChartActionLaunch('objects', chartSymbol)")
      < objectsHandler.indexOf('requestChartDrawingSyncForObjects(navigateToObjects)'),
  );

  // The handler does not close the sheet itself; the cover hand-off takes care of it.
  assert.doesNotMatch(objectsHandler, /hideActionSheet\(\)/);

  // The other three handlers: each is cut out of the source by name.
  for (const [handler, destination, pathname] of [
    ['handleOpenChartTradingCalculator', 'calculator', '/chart/calculator'],
    ['handleOpenChartAnalytics', 'analytics', '/chart/analytics'],
    ['handleOpenChartSpecification', 'specification', '/chart/specification'],
  ] as const) {
    const start = chartSource.indexOf(`const ${handler}`);
    const end = chartSource.indexOf('/**', start + 10);
    const source = chartSource.slice(start, end);

    // Each one shows its own cover, schedules the navigation, opens the right route and passes the
    // launch revision to the new screen as text, and does not close the sheet itself.
    assert.match(source, new RegExp(`showChartActionLaunch\\('${destination}', chartSymbol\\)`));
    assert.match(source, /scheduleChartActionLaunchNavigation\(launchRevision/);
    assert.match(source, new RegExp(`pathname: '${pathname.replaceAll('/', '\\/')}'`));
    assert.match(source, /launchRevision: String\(launchRevision\)/);
    assert.doesNotMatch(source, /hideActionSheet\(\)/);
  }
});

// Each real screen must remove only its own cover, and only after its body has a layout.
test('real Chart More screens remove only their matching retained cover after native layout', () => {
  for (const [path, destination] of [
    ['src/features/chart/ObjectsScreen/ObjectsScreen.tsx', 'objects'],
    ['src/features/chart/ChartTradingCalculatorScreen.tsx', 'calculator'],
    ['src/features/chart/ChartAnalyticsScreen.tsx', 'analytics'],
    ['src/features/chart/ChartSpecificationScreen.tsx', 'specification'],
  ] as const) {
    // The screen accepts the launch revision as a route parameter, asks to mark its cover as
    // covered with that revision, and listens for the first layout of its body. Turning off
    // "collapsable" stops Android from removing the wrapper view, so the layout event really
    // fires.
    const source = readSource(path);
    assert.match(source, /launchRevision\?: string/);
    assert.match(
      source,
      new RegExp(`scheduleChartActionLaunchCovered\\('${destination}', resolvedLaunchRevision\\)`),
    );

    assert.match(source, /<Screen[\s\S]*collapsable=\{false\}[\s\S]*onLayout=\{handleLaunchBodyLayout\}/);
  }
});
