// =============================================================================
// FILE: objectsLaunchPageSource.test.ts
//
// Tests for the "instant" Objects page that opens when the user taps Objects on the chart. Objects
// is the screen that lists the drawings on the chart (lines, text, fib tools...). To make the tap
// feel instant, the app builds a display-only copy of the Objects page (ObjectsLaunchPage) before
// the tap. It is shown at once, and the real Objects screen takes over underneath it.
//
// This file protects four rules:
// 1. The real screen and the launch copy build their rows with the same shared code
//    (ObjectsHomeView), so the copy looks exactly like the real page.
// 2. The launch copy reads the same stored chart data and only its Back button works.
// 3. The copy is built ahead of time and stays mounted after the launch.
// 4. The chart keeps reporting which chart pane Objects will open for.
//
// How it checks: mostly it reads the source files as text and searches for exact code patterns.
// For the shared row builder it also compiles ObjectsHomeView.tsx with the TypeScript compiler and
// runs it in a sandbox with fake imports, so the real functions run without React Native. The last
// test runs the real launch-scope store (chartObjectsLaunchScope).
// =============================================================================

// Test tools, file reading, a sandbox to run compiled code (node:vm), the TypeScript compiler, and
// the launch-scope store functions under test.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {
  __resetChartObjectsLaunchScopeForTests,
  getChartObjectsLaunchScope,
  prepareChartObjectsLaunch,
  subscribeChartObjectsLaunchScope,
} from '../chartObjectsLaunchScope';

// Opening Objects from the chart used to reveal a cover with a blank body,
// then a placeholder that differed from the real page, then the real page
// about 0.7 s after the tap. The tap now reveals a pre-built, display-only
// copy of the real page, and the real screen takes over underneath it.

// Reads a project file as text, starting from the project root folder.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// The source text of the five files whose code this test inspects: the shared view, the launch
// copy, the real Objects screen, the launch shell that shows the copy, and the chart screen.
const homeViewSource = readSource('src/features/chart/ObjectsScreen/ObjectsHomeView.tsx');
const launchPageSource = readSource('src/features/chart/ObjectsScreen/ObjectsLaunchPage.tsx');
const screenSource = readSource('src/features/chart/ObjectsScreen/ObjectsScreen.tsx');
const shellSource = readSource('src/features/chart/ChartActionLaunchShell.tsx');
const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

// The three functions the test takes out of the compiled shared view. "t" is the translate
// function that turns a text key into the user's language.
type HomeView = {
  buildObjectsDisplayDrawings: (drawings: unknown[], legacy: string[], scoped: boolean, t: (key: string) => string) => any[];
  formatObjectsHomeSubtitle: (symbol: string, t: (key: string) => string) => string;
  selectObjectsChartDrawings: (drawings: any[], scoped: boolean, paneId: string | undefined) => any[];
};

// Compiles ObjectsHomeView.tsx to plain JavaScript and runs it in a sandbox. Every import is
// replaced by a small fake, so only the plain row-building logic runs.
function loadHomeView(): HomeView {
  // Turn the TypeScript + JSX text into plain CommonJS JavaScript.
  const compiled = ts.transpileModule(homeViewSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  // Fake versions of the modules the view imports. Only the drawing descriptions matter here:
  // two tool descriptions and a builder for the text of old-style ("legacy") drawings.
  const modules: Record<string, unknown> = {
    '../../../ui/components/FastPressable': {},
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    react: {},
    'react-native': {},
    '../components/ChartToolbarIcons': {},
    './drawingMeta': {
      DRAWING_TOOL_META: {
        trendline: { description: 'Two-point line' },
        text: { description: 'Text label' },
      },
      buildLegacyDrawingDescription: (label: string) => `Legacy ${label}`,
    },
    './rows': {},
  };

  // Run the compiled code. Any import that is not in the fake list fails the test, so a new
  // dependency in the shared view is noticed at once.
  const exports = {} as HomeView;
  runInNewContext(compiled, {
    exports,
    require: (id: string) => {
      assert.ok(id in modules, `unexpected home view dependency: ${id}`);
      return modules[id];
    },
  });

  return exports;
}

// Fake translate function: it wraps the key in brackets so the test can see which texts were
// passed through translation.
const t = (key: string) => `[${key}]`;

// Copies a value into plain objects so it can be compared with objects made outside the sandbox.
// Values built inside the VM context carry that context's prototypes.
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

// Two sample drawings: a locked trend line on the left pane and a hidden text note on the right
// pane.
const records = [
  { id: 'a', kind: 'trendline', label: 'Trend 1', hidden: false, locked: true, chartWindowPaneId: 'left' },
  { id: 'b', kind: 'text', label: 'Note', text: 'hello', hidden: true, chartWindowPaneId: 'right' },
];

// Rule 1: the rows come from one shared builder, so the copy cannot drift from the real page.
// First it runs the real builder functions, then it checks both screens call them.
test('Objects rows come from one builder for the real screen and its launch copy', () => {
  const view = loadHomeView();

  // Picking drawings: with no split chart, all drawings are listed. With a split chart, only the
  // drawings of the chosen pane are listed, and an unknown pane lists nothing.
  assert.deepEqual(plain(view.selectObjectsChartDrawings(records, false, undefined)), records);
  assert.deepEqual(plain(view.selectObjectsChartDrawings(records, true, 'right')), [records[1]]);
  assert.deepEqual(plain(view.selectObjectsChartDrawings(records, true, 'missing')), []);

  // Each drawing becomes one row with a translated description. The text note also shows its text.
  assert.deepEqual(
    plain(view.buildObjectsDisplayDrawings(records, ['Old line'], false, t)),
    [
      { id: 'a', label: 'Trend 1', description: '[Two-point line]', hidden: false, locked: true, kind: 'trendline', supportsVisibility: true },
      { id: 'b', label: 'Note', description: '[Text label] | hello', hidden: true, locked: false, kind: 'text', text: 'hello', supportsVisibility: true },
    ],
  );

  // Legacy labels list only for an unsplit chart that has no drawing records.
  assert.deepEqual(
    plain(view.buildObjectsDisplayDrawings([], ['Old line'], false, t)),
    [{ id: 'Old line', label: 'Old line', description: '[Legacy Old line]', hidden: false, locked: false, kind: null, supportsVisibility: false }],
  );

  assert.deepEqual(plain(view.buildObjectsDisplayDrawings([], ['Old line'], true, t)), []);

  // The subtitle shows the symbol without the slash (symbol = the traded market, such as XAUUSD).
  assert.equal(view.formatObjectsHomeSubtitle('XAU/USD', t), 'XAUUSD [chart objects]');

  // Both the real screen and the launch copy must use the shared builder, the same header, the
  // same sections, the same screen style and the same bottom padding.
  for (const source of [screenSource, launchPageSource]) {
    assert.match(source, /buildObjectsDisplayDrawings\(/);
    assert.match(source, /formatObjectsHomeSubtitle\(chartSymbol, t\)/);
    assert.match(source, /<ObjectsScreenHeader\s/);
    assert.match(source, /<ObjectsHomeSections\s/);
    assert.match(source, /<Screen[\s\S]*style=\{styles\.screen\}/);
    assert.match(source, /contentContainerStyle=\{\{ paddingBottom: Math\.max\(insets\.bottom, 20\) \+ 24 \}\}/);
  }

  // The section titles live only in the shared view, never copied into either screen.
  // The sections exist once, in the shared view.
  assert.match(homeViewSource, /t\('Actions'\)[\s\S]*t\('Controls'\)[\s\S]*t\('Main chart'\)[\s\S]*t\('No objects on this chart'\)/);
  assert.doesNotMatch(screenSource, /t\('Main chart'\)|t\('No objects on this chart'\)/);
  assert.doesNotMatch(launchPageSource, /t\('Main chart'\)|t\('No objects on this chart'\)/);
});

// Rule 2: the copy reads the same saved chart fields as the real screen, so it shows the same
// drawings. Every button except Back is wired to a do-nothing function, and the list cannot scroll
// or be touched. This stops the user from changing anything on a page that is only a picture.
test('the launch copy shows the stored chart objects and only Back responds', () => {
  // Each stored chart field must be read by both screens.
  for (const field of ['chartSymbol', 'chartLockAll', 'chartHideAll', 'chartDrawings', 'chartDrawingRecordsBySymbol']) {
    assert.match(launchPageSource, new RegExp(`state\\.${field}\\b`));
    assert.match(screenSource, new RegExp(`state\\.${field}\\b`));
  }

  assert.match(launchPageSource, /chartDrawingRecordsBySymbol\[getChartDrawingBucketKey\(chartSymbol\)\]/);
  assert.match(launchPageSource, /selectObjectsChartDrawings\(allChartDrawings \?\? \[\], chartWindowScoped, chartWindowPaneId\)/);
  assert.match(launchPageSource, /onBack=\{onBack\}/);
  assert.match(launchPageSource, /onAction=\{ignore\}/);
  assert.match(launchPageSource, /<ScrollView\s+pointerEvents="none"\s+scrollEnabled=\{false\}/);

  // Each action button on the copy must do nothing.
  for (const handler of ['onOpenAddObject', 'onSelectTool', 'onSetLockAll', 'onSetHideAll', 'onSelectDrawing']) {
    assert.match(launchPageSource, new RegExp(`${handler}=\\{ignore\\}`));
  }

  // The copy must not use navigation, sheets, text inputs, local state, effects or live chart
  // data.
  // No route, sheet, editor or chart data hooks: it is a picture of the page.
  assert.doesNotMatch(
    launchPageSource,
    /useLocalSearchParams|useIsFocused|router\.|ActionSheet|Modal|TextInput|useState|useEffect|useMarketData|useLiveCandles/,
  );
});

// Rule 3: the launch shell builds the copy during idle time before the tap (or at once if the tap
// comes first), and never throws it away again. This keeps the next tap instant too.
test('the Objects copy is built before the tap and outlives the launch', () => {
  assert.match(shellSource, /import \{ ObjectsLaunchPage \} from '.\/ObjectsScreen\/ObjectsLaunchPage'/);

  // Cut out only the part of the launch shell source that belongs to the Objects body component.
  const body = shellSource.slice(
    shellSource.indexOf('function ObjectsLaunchBody'),
    shellSource.indexOf('function CalculatorLaunchBody'),
  );

  // The body listens to the launch-scope store, stops early once built, builds at once when the
  // launch is active, waits until the chart has prepared a scope, and otherwise builds in idle
  // time.
  assert.match(body, /useSyncExternalStore\(\s*subscribeChartObjectsLaunchScope,/);
  assert.match(body, /if \(built\) \{\s*return undefined;\s*\}/);
  assert.match(body, /if \(active\) \{\s*setBuilt\(true\);/);
  assert.match(body, /if \(!prepared\) \{\s*return undefined;\s*\}/);
  assert.match(body, /return scheduleIdleWork\(\(\) => setBuilt\(true\), \{/);

  // Once built (or when active), the copy is shown; before that only the header is shown.
  // Normal close keeps the built body mounted; only OS/manual memory pressure releases it while hidden.
  assert.match(body, /return built \|\| active\s*\? <ObjectsLaunchPage isDark=\{isDark\} onBack=\{onBack\} \/>\s*: header;/);
  assert.match(body, /registerMemoryPressureListener\(\(reason\) => \{[\s\S]*!activeRef\.current[\s\S]*setBuilt\(false\);/);

  // The Objects body must appear before the block that only renders while a launch is active.
  // It is mounted outside the block that drops the other placeholder bodies.
  const objectsBody = shellSource.indexOf('<ObjectsLaunchBody active={active} header={header} isDark={isDark} onBack={onBack} />');
  assert.notEqual(objectsBody, -1);
  assert.ok(objectsBody < shellSource.indexOf('{active ? ('));
});

// Rule 4: the chart tells the launch-scope store which pane Objects will open for. It runs the
// real store: it starts empty, a repeat of the same pane does not notify again, a new pane
// notifies, and after unsubscribing no more notices arrive. Then it checks the chart screen uses
// the same pane rule as the real Objects route.
test('Chart reports the pane Objects opens for while it is on screen', async (context) => {
  // Clear the shared store before and after the test so other tests start clean.
  context.after(__resetChartObjectsLaunchScopeForTests);
  __resetChartObjectsLaunchScopeForTests();
  assert.equal(getChartObjectsLaunchScope(), null);

  // Count how many times the store tells its listeners about a change.
  let notifications = 0;
  const unsubscribe = subscribeChartObjectsLaunchScope(() => { notifications += 1; });

  // No split chart: the scope has no pane. Calling again with the same value keeps the same object
  // and sends no second notice.
  prepareChartObjectsLaunch(null);
  assert.deepEqual(getChartObjectsLaunchScope(), { chartWindowPaneId: null });
  const unsplit = getChartObjectsLaunchScope();
  prepareChartObjectsLaunch(null);
  assert.equal(getChartObjectsLaunchScope(), unsplit);
  assert.equal(notifications, 1);

  // A split chart with the second pane chosen sends one new notice.
  prepareChartObjectsLaunch('pane-2');
  assert.deepEqual(getChartObjectsLaunchScope(), { chartWindowPaneId: 'pane-2' });
  assert.equal(notifications, 2);

  // After unsubscribing, changes no longer reach this listener.
  unsubscribe();
  prepareChartObjectsLaunch(null);
  assert.equal(notifications, 2);

  // On a split chart the pane is the toolbar target pane, or else the active pane. The chart only
  // reports it while the chart screen is focused (on top).
  // Same pane rule as the route parameters the real screen receives.
  assert.match(
    chartSource,
    /const chartObjectsLaunchPaneId = chartWindows\.isSplit\s*\? chartWindows\.toolbarTargetPaneId \?\? chartWindows\.activePane\.id\s*: null;/,
  );

  assert.match(
    chartSource,
    /if \(isScreenFocused\) \{[^}]*prepareChartObjectsLaunch\(chartObjectsLaunchPaneId\);\s*\}\s*\}, \[chartObjectsLaunchPaneId, isScreenFocused\]\);/,
  );

  assert.match(
    chartSource,
    /const chartWindowPaneId = chartWindows\.toolbarTargetPaneId\s*\?\? chartWindows\.activePane\.id;[\s\S]*chartWindowSplit: String\(chartWindows\.isSplit\)/,
  );
});
