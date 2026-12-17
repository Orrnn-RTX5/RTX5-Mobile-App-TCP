// =============================================================================
// FILE: src/features/settings/EconomicCalendarScreen/economicCalendarLightTheme.test.ts
//
// Contract tests locking the balanced institutional financial table layout for
// EconomicCalendarScreen (Today, Tomorrow, and This Week — Light & Dark):
//   - Crisp vector SVG national flags (`react-native-svg`) inside 26×18 CountryBadge
//   - Streamlined 3-layer masthead (Header + Underline Tabs + Unified Filter Rail)
//   - Sticky per-day 3-column table header (`EVENT | ACTUAL | FORECAST | PREVIOUS`)
//   - Balanced left-identity / right-aligned 3-column tabular figures with zero tap-to-expand box
//   - Automatic scroll-to-top on tab & filter changes so Tomorrow never opens half-scrolled
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('Economic Calendar styles enforce clean Light/Dark canvases and 3-column tabular figures without expand card boxes', () => {
  const stylesSource = readSource('src/features/settings/EconomicCalendarScreen/styles.ts');

  assert.match(stylesSource, /const canvasBg = isDark \? T\.bg : '#FFFFFF';/);
  assert.match(stylesSource, /const primaryText = isDark \? T\.text : '#0F172A';/);
  assert.match(stylesSource, /tabActiveIndicator:\s*\{[\s\S]*?height: 2\.5,/);
  assert.match(stylesSource, /weekStrip:\s*\{/);
  assert.match(stylesSource, /tableColHeaderRow:\s*\{/);
  assert.match(stylesSource, /rowMetricsCols:\s*\{/);
  assert.match(stylesSource, /metricValueActual:\s*\{/);
  assert.match(stylesSource, /metricValueForecast:\s*\{/);
  assert.match(stylesSource, /metricValuePrevious:\s*\{/);
  assert.doesNotMatch(stylesSource, /\btabCount:\s*\{/);
  assert.doesNotMatch(stylesSource, /\bsummaryBar:\s*\{/);
  assert.doesNotMatch(stylesSource, /\bhighOnlyChip:\s*\{/);
  assert.doesNotMatch(stylesSource, /\bvaluesGrid:\s*\{/);
  assert.doesNotMatch(stylesSource, /\bexpandedRowWrap:\s*\{/);
});

test('Economic Calendar renders vector SVG flags, sticky Actual/Forecast/Previous columns, and no tap-to-expand box', () => {
  const screenSource = readSource('src/features/settings/EconomicCalendarScreen/EconomicCalendarScreen.tsx');
  const subComponentsSource = readSource('src/features/settings/EconomicCalendarScreen/subComponents.tsx');

  assert.match(subComponentsSource, /from 'react-native-svg'/);
  assert.match(subComponentsSource, /function renderFlagSvg\(/);
  assert.match(screenSource, /style=\{styles\.tabActiveIndicator\}/);
  assert.match(screenSource, /getCurrentWeekDays\(\)/);
  assert.match(screenSource, /style=\{styles\.weekStrip\}/);
  assert.match(screenSource, /t\('Actual'\)/);
  assert.match(screenSource, /t\('Forecast'\)/);
  assert.match(screenSource, /t\('Previous'\)/);
  assert.match(screenSource, /stickyHeaderIndices=\{dayHeaderIndices\}/);
  assert.match(screenSource, /showImpactLabel=\{impactFilterActive\}/);
  assert.match(screenSource, /handleSelectDateTab[\s\S]*?scrollToOffset\(\{ offset: 0, animated: false \}\)/);
  assert.doesNotMatch(screenSource, /tabCounts\[tab\]/);
  assert.doesNotMatch(screenSource, /weekDayDot/);
  assert.doesNotMatch(screenSource, /highOnlyChip|handleToggleHighOnly/);
  assert.doesNotMatch(screenSource, /expandedEventId|valuesGrid|expandedRowWrap|chevron-forward/);
  assert.doesNotMatch(screenSource, /t\('Upcoming'\)/);
  assert.doesNotMatch(screenSource, /UTC · \$\{t\('Updated'\)\}/);
});
