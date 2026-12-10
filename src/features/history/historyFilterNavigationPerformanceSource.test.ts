// =============================================================================
// FILE: historyFilterNavigationPerformanceSource.test.ts
//
// What this test file protects:
// That the History date filter opens natively and responsively on iOS (`formSheet`) and Android
// (`containedTransparentModal` with `default` transition), falls back cleanly to its retained host
// on non-mobile platforms, and keeps its calendar accessible and safe.
//
// How it checks: it reads source files as text (History screen, filter host, filter controller,
// filter screen and the root layout) and checks the native route push on mobile, native sheet
// presentation options in `app/_layout.tsx`, touch-down responsiveness, and calendar safety.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// The clock button opens `/history/filter` via native `router.push` on iOS & Android (with the
// retained host preserved as fallback) and reacts on touch-down.
test('History clock opens native /history/filter route on mobile touch-down with retained host fallback', () => {
  const source = readSource('src/features/history/HistoryScreen.tsx');
  const hostSource = readSource('src/features/history/HistoryFilterHost.tsx');
  const controllerSource = readSource(
    'src/features/history/historyFilterHostController.ts',
  );

  const rootSource = readSource('app/_layout.tsx');

  // Find the clock button in the History source and take the text around it.
  const clockStart = source.indexOf('latencyLabel="history.range.open"');
  const clockSource = source.slice(
    Math.max(0, clockStart - 240),
    clockStart + 240,
  );

  assert.notEqual(clockStart, -1);

  // Opening the filter goes through the timed fast action, pushes `/history/filter` natively on
  // iOS & Android, and falls back to `showHistoryFilterHost()` on non-mobile platforms.
  const openHistoryFilterSource = source.slice(
    source.indexOf('const openHistoryFilter'),
    source.indexOf('const { historyRange'),
  );
  assert.match(
    openHistoryFilterSource,
    /const openHistoryFilter = useCallback\(\(\) => \{[\s\S]*runImmediateAction\('history\.filter\.open', \(\) => \{[\s\S]*if \(Platform\.OS === 'ios' \|\| Platform\.OS === 'android'\) \{\s*router\.push\('\/history\/filter'\);\s*return;\s*\}[\s\S]*showHistoryFilterHost\(\);/,
  );

  // The clock button opens the filter and reacts on the very first touch with no delay.
  assert.match(clockSource, /onPress=\{openHistoryFilter\}/);
  assert.match(clockSource, /activateOnPressIn/);
  assert.match(clockSource, /activateOnTouchStart/);
  assert.match(clockSource, /unstable_pressDelay=\{0\}/);

  // The retained fallback host builds the filter screen in hosted mode, changes the native view
  // directly, the controller shows it at once, and the root layout includes the host.
  assert.match(
    hostSource,
    /HistoryFilterScreen[\s\S]*hosted[\s\S]*onHostedBack=\{closeHost\}/,
  );

  assert.match(hostSource, /setNativeProps/);
  assert.match(controllerSource, /export function showHistoryFilterHost/);
  assert.match(controllerSource, /visualApplier\?\.\(true\)/);
  assert.match(rootSource, /import \{ HistoryFilterHost \} from/);
  assert.match(rootSource, /<HistoryFilterHost \/>/);
});

// The `/history/filter` route uses native `historyFilterSheetOptions` (`formSheet` on iOS,
// `default` + `containedTransparentModal` on Android) and the back button reacts on touch-down.
test('History filter uses native formSheet/modal options and backs immediately on touch-down', () => {
  const rootSource = readSource('app/_layout.tsx');
  const filterSource = readSource(
    'src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx',
  );

  assert.match(
    rootSource,
    /const historyFilterSheetOptions = useMemo\(\(\) => \(\s*Platform\.OS === 'ios'\s*\?\s*\{\s*headerShown: false,\s*presentation: 'formSheet' as const,\s*sheetGrabberVisible: true,\s*sheetAllowedDetents: \[0\.75, 1\.0\],\s*gestureEnabled: true,\s*contentStyle: \{ backgroundColor: T\.bg \},\s*\}\s*:\s*\{\s*headerShown: false,\s*animation: 'default' as const,\s*presentation: 'containedTransparentModal' as const,\s*gestureEnabled: false,\s*contentStyle: \{ backgroundColor: T\.bg \},\s*\}\s*\), \[T\.bg\]\);/,
  );

  assert.match(
    rootSource,
    /name='history\/filter' options=\{historyFilterSheetOptions\}/,
  );

  assert.match(
    filterSource,
    /onPress=\{handleBack\}[\s\S]*activateOnPressIn[\s\S]*activateOnTouchStart[\s\S]*unstable_pressDelay=\{0\}[\s\S]*latencyLabel="history\.filter\.back"/,
  );

  assert.match(
    filterSource,
    /const handleBack = useCallback\(\(\) => \{[\s\S]*if \(hosted && onHostedBack\) \{[\s\S]*onHostedBack\(\);[\s\S]*safeRouterBack\(router, '\/\(tabs\)\/history'\);/,
  );
});

// Periods are radio buttons with a "checked" state, future days are disabled, the next-month arrow
// and the Apply button can be disabled, and the chosen start and end dates are shown.
test('History filter keeps accessible selections and prevents future dates', () => {
  const filterSource = readSource(
    'src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx',
  );

  assert.match(filterSource, /PRESETS\.map/);
  assert.match(
    filterSource,
    /accessibilityRole="radio"[\s\S]*accessibilityState=\{\{ checked: selected \}\}/,
  );

  assert.match(filterSource, /const isFuture = key > today/);
  assert.match(filterSource, /disabled=\{isFuture\}/);
  assert.match(
    filterSource,
    /accessibilityState=\{\{\s*disabled: isFuture,\s*selected,\s*\}\}/,
  );

  assert.match(filterSource, /disabled=\{!canNavigateNextMonth\}/);
  assert.match(filterSource, /disabled=\{!customSelectionReady\}/);
  assert.match(filterSource, /onPress=\{applyCustomRange\}/);
  assert.match(filterSource, /selectionFields[\s\S]*Start date[\s\S]*End date/);
});
