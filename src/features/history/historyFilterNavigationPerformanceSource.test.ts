// =============================================================================
// FILE: historyFilterNavigationPerformanceSource.test.ts
//
// What this test file protects:
// That the History date filter opens and closes instantly, and that its calendar stays accessible
// and safe.
//
// How it checks: it reads source files as text (History screen, filter host, filter controller,
// filter screen and the root layout) and checks that the fast-open setup is still in place: the
// clock button reacts on the first touch, the filter is shown by revealing an always-present layer
// instead of moving to a new page, and the back button just hides that layer.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

// Reads a project file as text.
const readSource = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// The clock button must open the filter layer on touch-down, without a page change, and the layer
// must be placed in the root layout.
test('History clock opens its retained filter host on touch-down (chart-options class)', () => {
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

  // Opening the filter goes through the timed fast action and shows the host layer, and does not
  // push a new page.
  assert.match(
    source,
    /const openHistoryFilter = useCallback\(\(\) => \{[\s\S]*runImmediateAction\('history\.filter\.open'[\s\S]*showHistoryFilterHost\(\);/,
  );

  assert.doesNotMatch(
    source.slice(
      source.indexOf('const openHistoryFilter'),
      source.indexOf('const { historyRange'),
    ),
    /router\.push\(['"]\/history\/filter['"]\)/,
  );

  // The clock button opens the filter and reacts on the very first touch with no delay.
  assert.match(clockSource, /onPress=\{openHistoryFilter\}/);
  assert.match(clockSource, /activateOnPressIn/);
  assert.match(clockSource, /activateOnTouchStart/);
  assert.match(clockSource, /unstable_pressDelay=\{0\}/);

  // The host builds the filter screen in hosted mode, changes the native view directly, the
  // controller shows it at once, and the root layout includes the host.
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

// The filter's back button reacts on the first touch and, when hosted, only hides the layer. The
// route version of the filter also opens without animation.
test('History filter backs on touch-down via hosted hide (no stack pop lag)', () => {
  const rootSource = readSource('app/_layout.tsx');
  const filterSource = readSource(
    'src/features/history/HistoryFilterScreen/HistoryFilterScreen.tsx',
  );

  assert.match(
    rootSource,
    /const historyFilterScreenOptions = useMemo\(\(\) => \(\{[\s\S]*headerShown: false,[\s\S]*animation: isIosNativeStack \? \('ios_from_right' as const\) : \('none' as const\),[\s\S]*presentation: isIosNativeStack \? \('card' as const\) : \('containedTransparentModal' as const\),[\s\S]*gestureEnabled: isIosNativeStack,[\s\S]*contentStyle: \{ backgroundColor: T\.bg \},[\s\S]*\} as const\)/,
  );

  assert.match(
    rootSource,
    /name='history\/filter' options=\{historyFilterScreenOptions\}/,
  );

  assert.match(
    filterSource,
    /onPress=\{handleBack\}[\s\S]*activateOnPressIn[\s\S]*activateOnTouchStart[\s\S]*unstable_pressDelay=\{0\}[\s\S]*latencyLabel="history\.filter\.back"/,
  );

  assert.match(
    filterSource,
    /const handleBack = useCallback\(\(\) => \{[\s\S]*if \(hosted && onHostedBack\) \{[\s\S]*onHostedBack\(\);/,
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
