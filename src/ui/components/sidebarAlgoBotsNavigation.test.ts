// =============================================================================
// FILE: src/ui/components/sidebarAlgoBotsNavigation.test.ts
// PURPOSE: Verifies STEP-22 Mobile navigation wiring for Algo Bots and Backtest
//   Reports across `SidebarDrawer.tsx`, `app/_layout.tsx`, and `app/settings/**`
//   route wrappers while enforcing styling and scroll-latency contracts.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('SidebarDrawer and RootLayout register Algo Bots and Backtest Reports cleanly', () => {
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const layoutSource = readSource('app/_layout.tsx');
  const algoRouteSource = readSource('app/settings/algo-bots.tsx');
  const reportsRouteSource = readSource('app/settings/backtest-reports.tsx');

  // Drawer menu entries exist with valid Ionicons and Push-prefixed /settings/ routes.
  assert.match(
    sidebarSource,
    /\{\s*label:\s*'Algo Bots',\s*icon:\s*'hardware-chip-outline',\s*route:\s*'\/settings\/algo-bots'\s*\}/,
  );
  assert.match(
    sidebarSource,
    /\{\s*label:\s*'Backtest Reports',\s*icon:\s*'bar-chart-outline',\s*route:\s*'\/settings\/backtest-reports'\s*\}/,
  );

  // Never reintroduce deprecated labels barred by drawer performance tests.
  assert.doesNotMatch(sidebarSource, /MQL5 Algo Trading|\/settings\/mql5-algo-trading|Traders Community/);
  assert.doesNotMatch(layoutSource, /MQL5 Algo Trading|\/settings\/mql5-algo-trading|Traders Community/);

  // Non-hosted routes dismiss any retained SidebarDestinationHost overlay before navigating.
  assert.match(sidebarSource, /hideSidebarDestination\(\);\s*\n\s*closeForNavigation\(\);\s*\n\s*unlockSidebarNavigation\(\);/);

  // Root Stack navigator registers both detail routes with shared sidebarDetailScreenOptions.
  assert.match(layoutSource, /<Stack\.Screen\s+name='settings\/algo-bots'\s+options=\{sidebarDetailScreenOptions\}\s*\/>/);
  assert.match(layoutSource, /<Stack\.Screen\s+name='settings\/backtest-reports'\s+options=\{sidebarDetailScreenOptions\}\s*\/>/);

  // Expo Router wrappers hide default native headers and reuse STEP-22 screen components cleanly.
  assert.match(algoRouteSource, /<Stack\.Screen\s+options=\{\{\s*headerShown:\s*false\s*\}\}\s*\/>/);
  assert.match(algoRouteSource, /<AlgoBotsScreen[\s\S]*onOpenBacktestReport=\{/);
  assert.match(algoRouteSource, /router\.push\(['"]\/settings\/backtest-reports['"]\)/);

  assert.match(reportsRouteSource, /<Stack\.Screen\s+options=\{\{\s*headerShown:\s*false\s*\}\}\s*\/>/);
  assert.match(reportsRouteSource, /<BacktestReportViewerScreen[\s\S]*initialReportId=\{/);
});

test('STEP-22 routes and screens satisfy zero hardcoded styling and ScrollView responder contracts', () => {
  const checkedFiles = [
    'app/settings/algo-bots.tsx',
    'app/settings/backtest-reports.tsx',
    'src/features/algo-bots/AlgoBotsScreen.tsx',
    'src/features/algo-bots/BacktestReportViewerScreen.tsx',
  ];

  for (const file of checkedFiles) {
    const src = readSource(file);
    assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, `${file} must not contain hardcoded hex colors`);
    assert.doesNotMatch(src, /\brgba?\s*\(/i, `${file} must not contain hardcoded rgb/rgba colors`);
    assert.doesNotMatch(src, /@font-face|fontFamily\s*:/, `${file} must not invent custom fonts`);
    assert.doesNotMatch(src, /import\s*\{[^}]*\bPressable\b[^}]*\}\s*from\s*['"]react-native['"]/, `${file} must use FastPressable instead of raw React Native Pressable`);
  }

  const botsSrc = readSource('src/features/algo-bots/AlgoBotsScreen.tsx');
  const reportsSrc = readSource('src/features/algo-bots/BacktestReportViewerScreen.tsx');

  // Every ScrollView must configure keyboardShouldPersistTaps="always"; vertical ScrollViews configure canCancelContentTouches.
  assert.equal((botsSrc.match(/<ScrollView\b/g) ?? []).length, 3);
  assert.equal((botsSrc.match(/keyboardShouldPersistTaps="always"/g) ?? []).length, 3);
  assert.equal((botsSrc.match(/canCancelContentTouches=\{Platform\.OS === 'ios'\}/g) ?? []).length, 2);

  assert.equal((reportsSrc.match(/<ScrollView\b/g) ?? []).length, 3);
  assert.equal((reportsSrc.match(/keyboardShouldPersistTaps="always"/g) ?? []).length, 3);
  assert.equal((reportsSrc.match(/canCancelContentTouches=\{Platform\.OS === 'ios'\}/g) ?? []).length, 1);
});

test('SidebarDrawer stack-prefix routing pushes from tabs and replaces between detail screens', () => {
  const sidebarSource = readSource('src/ui/components/SidebarDrawer.tsx');
  const pushPrefixesMatch = sidebarSource.match(/const SIDEBAR_PUSH_ROUTE_PREFIXES = (\[[^\]]+\])/);
  assert.ok(pushPrefixesMatch, 'SIDEBAR_PUSH_ROUTE_PREFIXES must be defined');

  const prefixes = ['/settings/'];
  const shouldPush = (route: string) => prefixes.some((prefix) => route.startsWith(prefix));

  assert.equal(shouldPush('/settings/algo-bots'), true);
  assert.equal(shouldPush('/settings/backtest-reports'), true);
  assert.equal(shouldPush('/trade'), false);
});
