// =============================================================================
// FILE: tests/ui/featureUiFlowCoverage.test.ts
//
// PURPOSE:
//   Comprehensive A-to-Z Android & iOS UI contract, AST integrity, and runtime
//   layout verification across EVERY feature domain (A through I):
//     A — Auth & Guest Flow (contest-login, AuthEntry, Login, Demo, GuestFlowHost, AccountPageGate)
//     B — Bar Replay (ALL 11 UI components + pure dockLayout runtime tests)
//     C — Chart Sub-Screens, Controls, ALL Drawing Tools (43 TSX files) & WebView GPU safety
//     D — Company, Mail & News (NewsArticleReader iOS pageSheet + Android translucent modal)
//     E — History (Android & iOS, HistoryFilterHost, HistoryIosDetails, HistoryIosHeaderActions)
//     F — Modify Position (ModifyPositionModalHost zero dormant RAM, ModifyPositionModal, MiniMarketDepth)
//     G — Quotes & Specification (QuotesScreen fallback modal, QuoteInfoLaunchShell, SymbolSpecificationModal)
//     H — Settings, Accounts, Brokers, Calendar, Journal & Bug Report (ShakeToReportBugHost + BugReportScreen)
//     I — Trade Execution & Position Actions (Trade, OrderTicket, Pending, Close, CloseBy, Bulk, OneClick, Requote)
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  computeReplaySolidDockHeight,
  IOS_MAX_HARDWARE_BOTTOM_INSET,
  IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT,
  IOS_REPLAY_TOOLBAR_DOCK_HEIGHT,
  IOS_REPLAY_TRADING_HANDLE_HEIGHT,
  REPLAY_INLINE_TRADE_ROW_HEIGHT,
  REPLAY_TOOLBAR_DOCK_HEIGHT,
  REPLAY_TRADING_HANDLE_HEIGHT,
  resolveReplayBottomInsetOffset,
  resolveReplayInlineTradeRowHeight,
  resolveReplayToolbarDockHeight,
  resolveReplayTradingHandleHeight,
  resolveReplayTradingSheetHeights,
} from '../../src/features/bar-replay/dockLayout';
import { resolveAcceptedRequotePrice } from '../../src/features/trade/executionMode';

const ROOT_DIR = process.cwd();

function readSource(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8').replace(/\r\n/g, '\n');
}

function parseTsxFile(relativePath: string): {
  source: string;
  sourceFile: ts.SourceFile;
} {
  assert.ok(existsSync(resolve(ROOT_DIR, relativePath)), `Expected file to exist: ${relativePath}`);
  const source = readSource(relativePath);
  const sourceFile = ts.createSourceFile(
    relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const diagnostics =
    (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] })
      .parseDiagnostics ?? [];
  assert.equal(diagnostics.length, 0, `${relativePath} has ${diagnostics.length} syntax error(s)`);
  return { source, sourceFile };
}

function assertNoRawRnPressables(relativePath: string, source: string): void {
  assert.doesNotMatch(
    source,
    /import\s*\{[^}]*\b(Pressable|TouchableOpacity|TouchableHighlight|TouchableWithoutFeedback)\b[^}]*\}\s*from\s*['"]react-native['"]/,
    `${relativePath} must use FastPressable instead of raw React Native Pressable/Touchable*`,
  );
}

function assertNoRawNumericFontSize(relativePath: string, source: string): void {
  assert.doesNotMatch(
    source,
    /\bfontSize\s*:\s*\d+(?:\.\d+)?\b/,
    `${relativePath} must use FONT_SIZE/TYPE tokens instead of raw numeric fontSize`,
  );
}

function collectTsxFiles(dirRelative: string): string[] {
  const results: string[] = [];
  const walk = (absDir: string) => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (entry.isFile() && entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx')) {
        results.push(relative(ROOT_DIR, absPath).replace(/\\/g, '/'));
      }
    }
  };
  walk(resolve(ROOT_DIR, dirRelative));
  return results.sort();
}

function findJsxOpeningElements(
  sourceFile: ts.SourceFile,
  tagName: string,
): Array<{ line: number; attrsText: string }> {
  const found: Array<{ line: number; attrsText: string }> = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(sourceFile) === tagName) {
        const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
        found.push({ line, attrsText: node.attributes.getText(sourceFile) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

// =============================================================================
// DOMAIN A — Auth & Guest Flow
// =============================================================================

test('Domain A (Auth & Guest Flow): all auth screens parse cleanly, GuestFlowHost keeps zero idle RAM when closed, and AccountPageGate resets on session change', () => {
  const authFiles = [
    'app/contest-login.tsx',
    'src/features/auth/AuthEntryScreen.tsx',
    'src/features/auth/LoginAccountScreen.tsx',
    'src/features/auth/DemoAccountScreen.tsx',
    'src/features/auth/GuestFlowHost.tsx',
    'src/features/auth/AccountPageGate.tsx',
  ] as const;

  for (const file of authFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);
  }

  // GuestFlowHost: zero idle RAM when closed (!guestModalOpen -> return null), single full-screen translucent Modal + SafeAreaProvider initialMetrics.
  const guestHost = readSource('src/features/auth/GuestFlowHost.tsx');
  assert.match(
    guestHost,
    /const guestModalOpen = brokerPickerVisible \|\| \(visible && \(Boolean\(context\) \|\| flow\.screen === 'select-broker'\)\);/,
  );
  assert.match(guestHost, /if\s*\(!guestModalOpen\)\s*\{\s*return null;\s*\}/);
  assert.match(guestHost, /presentationStyle="overFullScreen"/);
  assert.match(guestHost, /statusBarTranslucent/);
  assert.match(guestHost, /navigationBarTranslucent/);
  assert.match(guestHost, /<SafeAreaProvider\s+initialMetrics=\{initialWindowMetrics\}/);
  assert.match(guestHost, /<DemoAccountScreen/);
  assert.match(guestHost, /<LoginAccountScreen/);

  // AccountPageGate: subscribes to BOTH userPreferences and activeBrokerSession and swaps fragment key cleanly.
  const gate = readSource('src/features/auth/AccountPageGate.tsx');
  assert.match(gate, /useUserPreferences\.subscribe\(listener\)/);
  assert.match(gate, /subscribeActiveBrokerSession\(listener\)/);
  assert.match(gate, /<React\.Fragment key=\{authenticated \? 'authenticated' : 'guest'\}>\{children\}<\/React\.Fragment>/);
});

// =============================================================================
// DOMAIN B — Bar Replay (ALL 11 UI Components + Dock Layout Geometry Runtime)
// =============================================================================

test('Domain B (Bar Replay): all 11 UI components satisfy OVERLAY_MODAL_PROPS, safe-area insets, cross-platform KAV, touch-cancel, and minHeight button contracts', () => {
  const expectedBarReplayComponents = [
    'src/features/bar-replay/components/ChartBarReplayHost.tsx',
    'src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx',
    'src/features/bar-replay/components/ReplayDatePickerModal.tsx',
    'src/features/bar-replay/components/ReplayExitConfirmModal.tsx',
    'src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx',
    'src/features/bar-replay/components/ReplayResumeModal.tsx',
    'src/features/bar-replay/components/ReplaySessionSummaryModal.tsx',
    'src/features/bar-replay/components/ReplayStatusBadge.tsx',
    'src/features/bar-replay/components/ReplayToolbar.tsx',
    'src/features/bar-replay/components/ReplayTradeOverlays.tsx',
    'src/features/bar-replay/components/ReplayTradingSheet.tsx',
  ] as const;

  const discovered = collectTsxFiles('src/features/bar-replay/components');
  assert.equal(discovered.length, 11, `Expected all 11 Bar Replay components, found ${discovered.length}`);
  assert.deepEqual(discovered, [...expectedBarReplayComponents].sort());

  let totalModalsChecked = 0;
  let totalScrollViewsChecked = 0;

  for (const file of expectedBarReplayComponents) {
    const { source, sourceFile } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);

    const modals = findJsxOpeningElements(sourceFile, 'Modal');
    for (const modal of modals) {
      totalModalsChecked += 1;
      assert.ok(
        modal.attrsText.includes('OVERLAY_MODAL_PROPS'),
        `${file}:${modal.line} <Modal> must spread OVERLAY_MODAL_PROPS`,
      );
      assert.match(
        source,
        /useSafeAreaInsets\(\)/,
        `${file} hosts a <Modal> and must apply dynamic useSafeAreaInsets()`,
      );
    }

    const scrollViews = findJsxOpeningElements(sourceFile, 'ScrollView');
    for (const sv of scrollViews) {
      totalScrollViewsChecked += 1;
      assert.match(
        sv.attrsText,
        /canCancelContentTouches=\{Platform\.OS === 'ios'\}/,
        `${file}:${sv.line} <ScrollView> must set canCancelContentTouches={Platform.OS === 'ios'}`,
      );
    }
  }

  assert.ok(totalModalsChecked >= 6, `Expected >= 6 Bar Replay modals checked, got ${totalModalsChecked}`);
  assert.ok(totalScrollViewsChecked >= 4, `Expected >= 4 Bar Replay ScrollViews checked, got ${totalScrollViewsChecked}`);

  // Input modals must wrap content in KeyboardAvoidingView on BOTH Android & iOS (behavior="padding" enabled).
  for (const inputModalFile of [
    'src/features/bar-replay/components/ReplayDatePickerModal.tsx',
    'src/features/bar-replay/components/ReplayTradeOverlays.tsx',
  ]) {
    const src = readSource(inputModalFile);
    assert.match(src, /<KeyboardAvoidingView[\s\S]*?behavior="padding"[\s\S]*?enabled/);
  }

  // Min-height touch targets across Bar Replay toolbar, quick trade, and selector controls.
  assert.match(readSource('src/features/bar-replay/components/ReplayToolbar.tsx'), /minHeight:\s*34/);
  assert.match(readSource('src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx'), /minHeight:\s*44/);
  assert.match(readSource('src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx'), /minHeight:\s*24/);

  // ChartBarReplayHost lifecycle: Android BackHandler priority stack, AppState pause, and dock spacer.
  const hostSrc = readSource('src/features/bar-replay/components/ChartBarReplayHost.tsx');
  assert.match(hostSrc, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(hostSrc, /AppState\.addEventListener\('change'/);
  assert.match(hostSrc, /export const ReplayDockLayoutSpacer/);
  assert.match(hostSrc, /computeReplaySolidDockHeight\(/);
});

test('Domain B (Bar Replay dockLayout runtime): Android & iOS dock height, bottom inset stripping, and viewport-proportional trading sheet limits', () => {
  // Platform dock constants.
  assert.equal(resolveReplayToolbarDockHeight('android'), REPLAY_TOOLBAR_DOCK_HEIGHT);
  assert.equal(resolveReplayToolbarDockHeight('ios'), IOS_REPLAY_TOOLBAR_DOCK_HEIGHT);
  assert.equal(resolveReplayTradingHandleHeight('android'), REPLAY_TRADING_HANDLE_HEIGHT);
  assert.equal(resolveReplayTradingHandleHeight('ios'), IOS_REPLAY_TRADING_HANDLE_HEIGHT);
  assert.equal(resolveReplayInlineTradeRowHeight('android'), REPLAY_INLINE_TRADE_ROW_HEIGHT);
  assert.equal(resolveReplayInlineTradeRowHeight('ios'), IOS_REPLAY_INLINE_TRADE_ROW_HEIGHT);

  // Solid dock height with expanded vs collapsed toolbar & trading toggle.
  assert.equal(
    computeReplaySolidDockHeight({
      toolbarCollapsed: false,
      tradingEnabled: true,
      bottomInsetOffset: 24,
      platform: 'android',
    }),
    REPLAY_TOOLBAR_DOCK_HEIGHT + REPLAY_TRADING_HANDLE_HEIGHT + 24,
  );
  assert.equal(
    computeReplaySolidDockHeight({
      toolbarCollapsed: true,
      tradingEnabled: true,
      bottomInsetOffset: 34,
      platform: 'ios',
    }),
    IOS_REPLAY_TRADING_HANDLE_HEIGHT + 34,
  );
  assert.equal(
    computeReplaySolidDockHeight({
      toolbarCollapsed: true,
      tradingEnabled: false,
      bottomInsetOffset: -10,
      platform: 'android',
    }),
    0,
  );

  // Bottom inset offset: 0 when menubar visible; preserves hardware inset when hidden; strips iOS tab-bar-inflated inset.
  assert.equal(
    resolveReplayBottomInsetOffset({
      isChartExpanded: false,
      isMenubarHidden: false,
      safeAreaBottom: 34,
      platform: 'ios',
    }),
    0,
  );
  assert.equal(
    resolveReplayBottomInsetOffset({
      isChartExpanded: false,
      isMenubarHidden: true,
      safeAreaBottom: 48,
      platform: 'android',
    }),
    48,
  );
  assert.equal(
    resolveReplayBottomInsetOffset({
      isChartExpanded: true,
      safeAreaBottom: 83,
      platform: 'ios',
      hardwareBottomInset: 34,
    }),
    34,
  );
  assert.equal(
    resolveReplayBottomInsetOffset({
      isChartExpanded: true,
      safeAreaBottom: 83,
      platform: 'ios',
      tabBarHeight: 49,
    }),
    34,
  );
  assert.equal(
    resolveReplayBottomInsetOffset({
      isChartExpanded: true,
      safeAreaBottom: 83,
      platform: 'ios',
    }),
    IOS_MAX_HARDWARE_BOTTOM_INSET,
  );

  // Trading sheet heights stay bounded on compact landscape (375px), standard portrait (844px), and tall tablets (1366px).
  for (const platform of ['android', 'ios'] as const) {
    const compact = resolveReplayTradingSheetHeights(375, platform);
    const standard = resolveReplayTradingSheetHeights(844, platform);
    const tall = resolveReplayTradingSheetHeights(1366, platform);
    assert.ok(compact.listScrollMaxHeight >= 76, `${platform} compact viewport must keep >= 76px scroll body`);
    assert.ok(compact.expandedMaxHeight <= standard.expandedMaxHeight);
    assert.ok(standard.expandedMaxHeight <= tall.expandedMaxHeight);
    assert.equal(tall.expandedMaxHeight, platform === 'ios' ? 392 : 268);
  }
});

// =============================================================================
// DOMAIN C — Chart Sub-Screens, Controls, ALL Drawing Tools & WebView GPU Safety
// =============================================================================

test('Domain C (Chart Sub-Screens & Launch Host): all 20 chart screens/controls parse cleanly, use FastPressable, spread OVERLAY_MODAL_PROPS, and guard Android Back + iOS Fabric lifecycle', () => {
  const chartFiles = [
    'src/features/chart/ChartOpenOrderModeScreen.tsx',
    'src/features/chart/ChartPriceSourceScreen.tsx',
    'src/features/chart/ChartPreferencesScreen.tsx',
    'src/features/chart/ChartTradingCalculatorScreen.tsx',
    'src/features/chart/ChartColorsScreen.tsx',
    'src/features/chart/ChartAnalyticsScreen.tsx',
    'src/features/chart/ChartSettingsScreen.tsx',
    'src/features/chart/ChartMenuOrderScreen.tsx',
    'src/features/chart/DepthOfMarketScreen.tsx',
    'src/features/chart/PriceAlertsScreen/PriceAlertsScreen.tsx',
    'src/features/chart/TradingSignalDetailsModal.tsx',
    'src/features/chart/ObjectsScreen/ObjectsScreen.tsx',
    'src/features/chart/ObjectsScreen/rows.tsx',
    'src/features/chart/components/IndicatorConfigPrimitives.tsx',
    'src/features/chart/components/PendingOrderPreviewChart.tsx',
    'src/features/chart/components/ChartDrawingSelectionBar.tsx',
    'src/features/chart/components/ChartTimeframePickerSheet.tsx',
    'src/features/chart/components/ChartTradeControls.tsx',
    'src/features/chart/ChartActionLaunchShell.tsx',
    'src/features/chart/ChartActionLaunchHost.tsx',
  ] as const;

  for (const file of chartFiles) {
    const { source, sourceFile } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);

    for (const modal of findJsxOpeningElements(sourceFile, 'Modal')) {
      assert.ok(
        modal.attrsText.includes('OVERLAY_MODAL_PROPS'),
        `${file}:${modal.line} <Modal> must spread OVERLAY_MODAL_PROPS`,
      );
    }
  }

  // ChartActionLaunchHost: Android BackHandler, iOS Fabric suspend/resume pointerEvents sync, zero idle shell mount.
  const launchHost = readSource('src/features/chart/ChartActionLaunchHost.tsx');
  assert.match(launchHost, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(launchHost, /registerInteractionLifecycleHandler\(\(phase\) => \{/);
  assert.match(launchHost, /if\s*\(phase === 'suspend'\)/);
  assert.match(launchHost, /if\s*\(phase === 'resume'\)/);
  assert.match(launchHost, /sweepVisualDestinationNow\(null\)/);
  assert.match(launchHost, /const skipInactiveShellMount = !snapshot\.visible;\s*if\s*\(skipInactiveShellMount\)\s*\{\s*return null;\s*\}/);

  // ChartActionLaunchShell: 4-edge safe-area insets + press-in back button.
  const launchShell = readSource('src/features/chart/ChartActionLaunchShell.tsx');
  assert.match(launchShell, /paddingTop:\s*Math\.max\(insets\.top,\s*0\)\s*\+\s*8/);
  assert.match(launchShell, /paddingLeft:\s*16\s*\+\s*insets\.left/);
  assert.match(launchShell, /paddingRight:\s*16\s*\+\s*insets\.right/);
  assert.match(launchShell, /paddingBottom:\s*insets\.bottom/);
  assert.match(launchShell, /activateOnPressIn[\s\S]*?activateOnTouchStart[\s\S]*?unstable_pressDelay=\{0\}/);
});

test('Domain C (ALL Drawing Tools): every .tsx file under src/features/chart/drawingTools/ parses cleanly, uses zero raw fontSize/RN Pressables, and connects to drawingTools/index.ts', () => {
  const drawingToolTsxFiles = collectTsxFiles('src/features/chart/drawingTools');
  assert.ok(
    drawingToolTsxFiles.length >= 38,
    `Expected at least 38 drawing tool TSX files, found ${drawingToolTsxFiles.length}`,
  );

  const indexSource = readSource('src/features/chart/drawingTools/index.ts');
  const unwiredTools: string[] = [];

  for (const file of drawingToolTsxFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawNumericFontSize(file, source);
    assertNoRawRnPressables(file, source);

    const baseName = file.replace(/^src\/features\/chart\/drawingTools\//, '').replace(/\.tsx$/, '');
    // Every *Tool.tsx or selectedDrawingActionSheet.tsx must be imported in drawingTools/index.ts
    // (TextLevelEditOverlay is an overlay component imported directly by ChartScreen).
    if (baseName !== 'TextLevelEditOverlay') {
      if (!indexSource.includes(`'./${baseName}'`)) {
        unwiredTools.push(baseName);
      }
    }
  }

  assert.deepEqual(
    unwiredTools,
    [],
    `Drawing tool files not wired into src/features/chart/drawingTools/index.ts: ${unwiredTools.join(', ')}`,
  );

  // Confirm drawingTools/index.ts exports the tool lists and combined WebView runtime script.
  assert.match(indexSource, /export const DRAWING_TOOL_OPTIONS/);
  assert.match(indexSource, /export const DRAWING_SHEET_OPTIONS/);
  assert.match(indexSource, /ENHANCED_DRAWING_TOOLS_RUNTIME_JS/);
  assert.match(readSource('src/features/chart/ChartScreen.native.tsx'), /TextLevelEditOverlay/);
});

test('Domain C (Android GPU Crash Invariant): 100% of JSX <WebView> components across the entire app preserve androidLayerType="none"', () => {
  const allTsxFiles = [...collectTsxFiles('src'), ...collectTsxFiles('app')];
  const webViewUsages: Array<{ file: string; line: number; hasNone: boolean }> = [];

  for (const file of allTsxFiles) {
    const source = readSource(file);
    if (!source.includes('<WebView')) continue;
    const { sourceFile } = parseTsxFile(file);
    for (const el of findJsxOpeningElements(sourceFile, 'WebView')) {
      const hasNone = /androidLayerType\s*=\s*(?:["']none["']|\{\s*["']none["']\s*\})/.test(
        el.attrsText,
      );
      webViewUsages.push({ file, line: el.line, hasNone });
    }
  }

  // Must find at least the 4 known production WebViews (ChartScreen, LiveChartPreview, CompanyScreen, TradeSoundHost).
  const foundFiles = new Set(webViewUsages.map((u) => u.file));
  for (const expected of [
    'src/features/chart/ChartScreen.native.tsx',
    'src/features/chart/preview/LiveChartPreview.native.tsx',
    'src/features/company/CompanyScreen.tsx',
    'src/ui/components/TradeSoundHost.tsx',
  ]) {
    assert.ok(foundFiles.has(expected), `Expected <WebView> in ${expected}`);
  }

  const violations = webViewUsages.filter((u) => !u.hasNone);
  assert.deepEqual(
    violations,
    [],
    `WebViews missing androidLayerType="none": ${violations.map((v) => `${v.file}:${v.line}`).join(', ')}`,
  );
});

// =============================================================================
// DOMAIN D — Company, Mail & News
// =============================================================================

test('Domain D (Company, Mail & News): all components satisfy cross-platform safe-area, inert plain-text reader, and modal invariants', () => {
  const domainDFiles = [
    'src/features/company/CompanyScreen.tsx',
    'src/features/mail/MailboxScreen.tsx',
    'src/features/news/NewsScreen.tsx',
    'src/features/news/components/NewsArticleReader.tsx',
    'src/features/news/components/NewsToolbar.tsx',
    'src/features/news/components/NewsEditorialArtwork.tsx',
    'src/features/news/components/NewsListItem.tsx',
    'src/features/news/components/NewsSummaryBar.tsx',
  ] as const;

  for (const file of domainDFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);
  }

  // NewsArticleReader: iOS pageSheet + Android translucent OVERLAY_MODAL_PROPS modal with safe-area padding & no hardcoded paddingBottom: 32 in bodyContent.
  const reader = readSource('src/features/news/components/NewsArticleReader.tsx');
  assert.match(reader, /const isIosPageSheet = mode === 'modal' && Platform\.OS === 'ios';/);
  assert.match(reader, /presentationStyle="pageSheet"/);
  assert.match(reader, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(reader, /paddingTop:\s*insets\.top/);
  assert.match(reader, /paddingBottom:\s*Math\.max\(32,\s*effectiveBottomInset\s*\+\s*16\)/);
  assert.match(reader, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
  const bodyContentStyle = reader.match(/bodyContent:\s*\{([^}]*)\}/);
  assert.ok(bodyContentStyle, 'NewsArticleReader styles.bodyContent must exist');
  assert.doesNotMatch(bodyContentStyle[1], /paddingBottom:\s*32\b/);
  // Security invariant: plain-text reader never embeds WebView or opens external URLs.
  assert.doesNotMatch(reader, /<WebView|Linking\.openURL/);

  // CompanyScreen: lazy mount + AppState spin pause + BackHandler + androidLayerType="none".
  const company = readSource('src/features/company/CompanyScreen.tsx');
  assert.match(company, /RetainedLazyMount/);
  assert.match(company, /AppState\.addEventListener\('change'/);
  assert.match(company, /androidLayerType="none"/);

  // MailboxScreen & NewsToolbar: touch-cancel safety & OVERLAY_MODAL_PROPS.
  assert.match(readSource('src/features/mail/MailboxScreen.tsx'), /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);
  assert.match(readSource('src/features/news/components/NewsToolbar.tsx'), /OVERLAY_MODAL_PROPS/);
});

// =============================================================================
// DOMAIN E — History (Android & iOS)
// =============================================================================

test('Domain E (History): Android & iOS screens, HistoryFilterHost, HistoryIosDetails, and HistoryIosHeaderActions satisfy lifecycle and layout contracts', () => {
  const domainEFiles = [
    'src/features/history/HistoryScreen.tsx',
    'src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx',
    'src/features/history/HistoryFilterHost.tsx',
    'src/features/history/HistoryIosDetails.tsx',
    'src/features/history/HistoryIosHeaderActions.tsx',
  ] as const;

  for (const file of domainEFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);
  }

  // HistoryFilterHost: Android BackHandler + iOS Fabric resume pointerEvents sync + IosRetainedSlideLayer.
  const filterHost = readSource('src/features/history/HistoryFilterHost.tsx');
  assert.match(filterHost, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(filterHost, /registerInteractionLifecycleHandler\(\(phase\) => \{\s*if\s*\(phase === 'resume'\)/);
  assert.match(filterHost, /IosRetainedSlideLayer/);
  assert.match(filterHost, /pointerEvents=\{active \? 'auto' : 'none'\}/);
});

// =============================================================================
// DOMAIN F — Modify Position (Unified Modal & Screen)
// =============================================================================

test('Domain F (Modify Position): zero dormant Modal or store subscriptions when closed, instant press-in Back, responsive domColumn width, and MiniMarketDepth minHeight', () => {
  const domainFFiles = [
    'src/features/modify-position/ModifyPositionModalHost.tsx',
    'src/features/modify-position/ModifyPositionModal.tsx',
    'src/features/modify-position/MiniMarketDepth.tsx',
    'src/features/trade/ModifyPositionScreen.tsx',
    'src/features/trade/ModifyPositionIosLayout.tsx',
  ] as const;

  for (const file of domainFFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    if (file !== 'src/features/trade/ModifyPositionScreen.tsx') {
      assertNoRawNumericFontSize(file, source);
    }
  }

  // ModifyPositionModalHost: outer hosts return null BEFORE mounting live store subscriptions & Modal.
  const modalHost = readSource('src/features/modify-position/ModifyPositionModalHost.tsx');
  const outerHostBody = modalHost.slice(modalHost.indexOf('export const ModifyPositionModalHost'));
  assert.match(outerHostBody, /if\s*\(!snapshot\.visible \|\| !snapshot\.target\)\s*\{\s*return null;\s*\}/);
  assert.doesNotMatch(
    outerHostBody,
    /usePositionsState|usePendingOrdersState|<ModifyPositionModal/,
    'Outer ModifyPositionModalHost must NOT subscribe to live stores or render ModifyPositionModal directly while closed',
  );
  const hostedBody = modalHost.slice(
    modalHost.indexOf('export const HostedModifyPositionModal'),
    modalHost.indexOf('interface ActiveModifyPositionModalHostProps'),
  );
  assert.match(hostedBody, /if\s*\(!props\.positionId\)\s*\{\s*return null;\s*\}/);
  assert.doesNotMatch(hostedBody, /usePositionsState|usePendingOrdersState/);

  // ModifyPositionModal: press-in Back button, responsive domColumnWidth, OVERLAY_MODAL_PROPS, cross-platform KAV.
  const modalSrc = readSource('src/features/modify-position/ModifyPositionModal.tsx');
  assert.match(
    modalSrc,
    /<FastPressable[\s\S]*?activateOnPressIn[\s\S]*?activateOnTouchStart[\s\S]*?unstable_pressDelay=\{0\}[\s\S]*?accessibilityLabel="Back"/,
  );
  assert.match(
    modalSrc,
    /const domColumnWidth = useMemo\(\(\) => \{[\s\S]*?Math\.round\(Math\.min\(196,\s*Math\.max\(148,\s*availablePanelWidth \* 0\.38\)\)\)/,
  );
  const domColStyle = modalSrc.match(/domColumn:\s*\{([^}]*)\}/);
  assert.ok(domColStyle, 'styles.domColumn must exist');
  assert.doesNotMatch(domColStyle[1], /\bwidth\s*:\s*\d+/);
  assert.match(modalSrc, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(modalSrc, /behavior=\{Platform\.OS === 'ios' \? 'padding' : 'height'\}/);
  assert.match(modalSrc, /canCancelContentTouches=\{Platform\.OS === 'ios'\}/);

  // Runtime test of pure layout/key functions extracted from ModifyPositionModal.tsx.
  const helperStart = modalSrc.indexOf('export function buildModifyDialogKey');
  const helperEnd = modalSrc.indexOf('// Props for the keyed inner content');
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const helperCode = ts.transpileModule(
    modalSrc.slice(helperStart, helperEnd).replace(/export function /g, 'function '),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const helpers = new Function(
    `${helperCode}; return { buildModifyDialogKey, computeModifyPositionPhoneLayout };`,
  )() as {
    buildModifyDialogKey: (
      kind: 'position' | 'pending-order',
      pos: { id: number; symbol: string },
      mode: 'modify' | 'close',
    ) => string;
    computeModifyPositionPhoneLayout: (
      windowHeight: number,
      topInset: number,
      bottomInset: number,
    ) => {
      usableHeight: number;
      isCompactPhone: boolean;
      isVeryShortPhone: boolean;
      chartHeight: number;
      footerBottomPadding: number;
    };
  };

  assert.equal(
    helpers.buildModifyDialogKey('position', { id: 42, symbol: ' eurusd ' }, 'modify'),
    'position:42:EURUSD:modify',
  );
  const shortPhone = helpers.computeModifyPositionPhoneLayout(667, 20, 0);
  assert.equal(shortPhone.isVeryShortPhone, true);
  assert.ok(shortPhone.chartHeight >= 124 && shortPhone.chartHeight <= 220);
  const tallPhone = helpers.computeModifyPositionPhoneLayout(932, 59, 34);
  assert.equal(tallPhone.isCompactPhone, false);
  assert.equal(tallPhone.footerBottomPadding, 34);
  assert.ok(tallPhone.chartHeight >= 140 && tallPhone.chartHeight <= 248);

  // MiniMarketDepth: minHeight: 22 trade button + tabular numerals.
  const domSrc = readSource('src/features/modify-position/MiniMarketDepth.tsx');
  assert.match(domSrc, /tradeButton:\s*\{[\s\S]*?minHeight:\s*22,/);
  assert.match(domSrc, /fontVariant:\s*TABULAR_NUMS/);
});

// =============================================================================
// DOMAIN G — Quotes & Specification
// =============================================================================

test('Domain G (Quotes & Specification): conditional Quotes modal + KAV, cross-platform QuoteInfoLaunchShell insets, and SymbolSpecificationModal with zero metatrader5.com URL leak', () => {
  const domainGFiles = [
    'src/features/quotes/QuotesScreen.tsx',
    'src/features/quotes/QuotesHeaderSearch.tsx',
    'src/features/quotes/QuotesSymbolActionSheet.tsx',
    'src/features/quotes/QuoteInfoLaunchShell.tsx',
    'src/features/quotes/MarketStatisticsScreen/MarketStatisticsScreen.tsx',
    'src/features/quotes/SymbolPropertiesScreen/SymbolPropertiesScreen.tsx',
    'src/features/specification/SymbolSpecificationModal.tsx',
  ] as const;

  for (const file of domainGFiles) {
    const { source } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);
  }

  // QuotesScreen: conditional fallback modal (if (!visible) return null) + OVERLAY_MODAL_PROPS + KAV on Android & iOS.
  const quotes = readSource('src/features/quotes/QuotesScreen.tsx');
  assert.match(
    quotes,
    /if\s*\(!visible\)\s*\{\s*return null;\s*\}[\s\S]{0,400}<Modal[\s\S]*?\{\.\.\.OVERLAY_MODAL_PROPS\}[\s\S]*?<KeyboardAvoidingView[\s\S]*?behavior="padding"[\s\S]*?enabled/,
  );

  // QuoteInfoLaunchShell: cross-platform 4-edge safe-area insets.
  const quoteShell = readSource('src/features/quotes/QuoteInfoLaunchShell.tsx');
  assert.match(quoteShell, /paddingTop:\s*insets\.top/);
  assert.match(quoteShell, /paddingLeft:\s*10\s*\+\s*insets\.left/);
  assert.match(quoteShell, /paddingRight:\s*10\s*\+\s*insets\.right/);
  assert.match(quoteShell, /paddingBottom:\s*Math\.max\(16,\s*insets\.bottom\)/);

  // SymbolSpecificationModal: OVERLAY_MODAL_PROPS, 4-edge safe-area insets, minHeight chrome, internal Help route, ZERO metatrader5.com URL leak.
  const specModal = readSource('src/features/specification/SymbolSpecificationModal.tsx');
  assert.match(specModal, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(specModal, /presentationStyle="pageSheet"/);
  assert.match(specModal, /paddingTop:\s*topInset\s*\+\s*12/);
  assert.match(specModal, /paddingBottom:\s*bottomInset\s*\+\s*12/);
  assert.match(specModal, /paddingLeft:\s*leftInset\s*\+\s*12/);
  assert.match(specModal, /paddingRight:\s*rightInset\s*\+\s*12/);
  assert.match(specModal, /modalHeader:\s*\{[\s\S]*?minHeight:\s*48,/);
  assert.match(specModal, /closeFooterBtn:\s*\{[\s\S]*?minHeight:\s*36,/);
  assert.match(specModal, /router\.push\('\/settings\/user-guide'\)/);

  // Confirm ZERO external `metatrader5.com` URL leak anywhere in `src/features/specification/`.
  const specFiles = readdirSync(resolve(ROOT_DIR, 'src/features/specification'), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts'))
    .map((entry) => `src/features/specification/${entry.name}`);

  for (const file of specFiles) {
    assert.doesNotMatch(
      readSource(file),
      /metatrader5\.com/i,
      `${file} must never leak external metatrader5.com URLs`,
    );
  }
});

// =============================================================================
// DOMAIN H — Settings, Accounts, Brokers, Calendar, Journal & Bug Report
// =============================================================================

test('Domain H (Settings, Brokers, Calendar, Journal & Bug Report): all 19 components parse cleanly, BiometricLockGate is zero-cost when disabled, and BugReport avoids nested iOS Modals', () => {
  const domainHFiles = [
    'src/features/settings/SettingsScreen/SettingsScreen.tsx',
    'src/features/settings/SettingsEnterpriseComponents.tsx',
    'src/features/settings/BrokersScreen/BrokerSubComponents.tsx',
    'src/features/settings/BrokersScreen/BrokersScreen.tsx',
    'src/features/settings/BrokerDetailScreen.tsx',
    'src/features/settings/BrokerDetailLaunchShell.tsx',
    'src/features/settings/SecuritySettingsScreen.tsx',
    'src/features/settings/BiometricLockGate.tsx',
    'src/features/settings/ChangePasswordSheet.tsx',
    'src/features/settings/ChartPropertiesScreen.tsx',
    'src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx',
    'src/features/settings/HelpScreen.tsx',
    'src/features/settings/InterfaceScreen.tsx',
    'src/features/settings/JournalScreen/JournalScreen.tsx',
    'src/features/settings/JournalScreen/components/JournalTabs.tsx',
    'src/features/settings/JournalScreen/components/ReviewTab.tsx',
    'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
    'src/features/settings/BugReportScreen.tsx',
    'src/features/settings/shakeToReport/ShakeToReportBugHost.tsx',
  ] as const;

  for (const file of domainHFiles) {
    const { source, sourceFile } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);

    for (const modal of findJsxOpeningElements(sourceFile, 'Modal')) {
      assert.ok(
        modal.attrsText.includes('OVERLAY_MODAL_PROPS'),
        `${file}:${modal.line} <Modal> must spread OVERLAY_MODAL_PROPS`,
      );
    }
  }

  // BiometricLockGate: zero-cost Frame-0 fast-path when disabled or signed out.
  const bioGate = readSource('src/features/settings/BiometricLockGate.tsx');
  assert.match(bioGate, /if\s*\(!biometricLockEnabled \|\| !isLoggedIn\)\s*\{\s*return null;\s*\}/);

  // ShakeToReportBugHost: conditional Modal only when open + OVERLAY_MODAL_PROPS + passes inModal to BugReportScreen.
  const shakeHost = readSource('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  assert.match(shakeHost, /\{visible\s*\?\s*\(\s*<Modal\s*\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(shakeHost, /<BugReportScreen\s+inModal/);

  // BugReportScreen: non-nested inline absolute-fill preview when inModal + Android modal KAV + BackHandler guard.
  const bugReport = readSource('src/features/settings/BugReportScreen.tsx');
  assert.match(bugReport, /const keyboardAvoidEnabled = inModal \|\| Platform\.OS === 'ios';/);
  assert.match(
    bugReport,
    /<KeyboardAvoidingView[\s\S]*?behavior=\{keyboardAvoidEnabled \? 'padding' : undefined\}[\s\S]*?enabled=\{keyboardAvoidEnabled\}/,
  );
  assert.match(
    bugReport,
    /inModal\s*\?\s*\(\s*<View[\s\S]*?accessibilityViewIsModal[\s\S]*?StyleSheet\.absoluteFillObject[\s\S]*?\{previewBody\}[\s\S]*?<\/View>\s*\)\s*:\s*\(\s*<Modal\s*\{\.\.\.OVERLAY_MODAL_PROPS\}/,
  );
  assert.match(bugReport, /BackHandler\.addEventListener\('hardwareBackPress'/);
});

// =============================================================================
// DOMAIN I — Trade Execution & Position Actions
// =============================================================================

test('Domain I (Trade Execution & Position Actions): all 16 trade components parse cleanly, preserve modal/safe-area contracts, and resolve requote prices accurately', () => {
  const domainIFiles = [
    'src/features/trade/TradeScreen/TradeScreen.tsx',
    'src/features/trade/TradeScreen/SummaryHeader.tsx',
    'src/features/trade/TradeScreen/TradeIosLayout.tsx',
    'src/features/trade/OrderTicketScreen.tsx',
    'src/features/trade/OrderTicketIosLayout.tsx',
    'src/features/trade/OrderTicketLaunchShell.tsx',
    'src/features/trade/OrderTypePreviewCard.tsx',
    'src/features/trade/PendingOrderScreen.tsx',
    'src/features/trade/PendingOrderFields.tsx',
    'src/features/trade/ClosePositionScreen.tsx',
    'src/features/trade/CloseByScreen.tsx',
    'src/features/trade/BulkOperationScreen.tsx',
    'src/features/trade/PendingBulkOperationScreen.tsx',
    'src/features/trade/OneClickTermsScreen.tsx',
    'src/features/trade/OneClickDisableModal.tsx',
    'src/features/trade/RequotePromptModal.tsx',
  ] as const;

  for (const file of domainIFiles) {
    const { source, sourceFile } = parseTsxFile(file);
    assertNoRawRnPressables(file, source);
    assertNoRawNumericFontSize(file, source);

    for (const modal of findJsxOpeningElements(sourceFile, 'Modal')) {
      assert.ok(
        modal.attrsText.includes('OVERLAY_MODAL_PROPS'),
        `${file}:${modal.line} <Modal> must spread OVERLAY_MODAL_PROPS`,
      );
    }
  }

  // OneClickDisableModal: zero-cost closed wrapper + BackHandler + OVERLAY_MODAL_PROPS.
  const oneClickDisable = readSource('src/features/trade/OneClickDisableModal.tsx');
  assert.match(oneClickDisable, /if\s*\(!prompt\)\s*\{\s*return null;\s*\}/);
  assert.match(oneClickDisable, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(oneClickDisable, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);

  // RequotePromptModal: zero-cost closed guard + OVERLAY_MODAL_PROPS + 4-edge safe-area insets.
  const requoteModal = readSource('src/features/trade/RequotePromptModal.tsx');
  assert.match(requoteModal, /if\s*\(!state\.visible\)\s*\{\s*return null;\s*\}/);
  assert.match(requoteModal, /\{\.\.\.OVERLAY_MODAL_PROPS\}/);
  assert.match(requoteModal, /paddingTop:\s*Math\.max\(24,\s*insets\.top\s*\+\s*12\)/);
  assert.match(requoteModal, /paddingBottom:\s*Math\.max\(24,\s*insets\.bottom\s*\+\s*12\)/);
  assert.match(requoteModal, /paddingLeft:\s*Math\.max\(24,\s*insets\.left\s*\+\s*16\)/);
  assert.match(requoteModal, /paddingRight:\s*Math\.max\(24,\s*insets\.right\s*\+\s*16\)/);

  // Real runtime verification of Instant Execution requote price resolution (Buy -> Ask, Sell -> Bid, fallback -> offeredPrice).
  assert.equal(
    resolveAcceptedRequotePrice({ side: 'buy', offeredBid: 1.085, offeredAsk: 1.0852, offeredPrice: 1.0851 }),
    1.0852,
  );
  assert.equal(
    resolveAcceptedRequotePrice({ side: 'sell', offeredBid: 1.085, offeredAsk: 1.0852, offeredPrice: 1.0851 }),
    1.085,
  );
  assert.equal(
    resolveAcceptedRequotePrice({ side: 'buy', offeredPrice: 1.0855 }),
    1.0855,
  );
  assert.equal(
    resolveAcceptedRequotePrice({ side: 'sell', offeredBid: 0, offeredAsk: -1, offeredPrice: 0 }),
    undefined,
  );
});
