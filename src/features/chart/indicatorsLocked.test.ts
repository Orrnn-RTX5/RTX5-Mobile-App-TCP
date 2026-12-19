// =============================================================================
// FILE: src/features/chart/indicatorsLocked.test.ts
//
// Verifies that technical chart indicators are cleanly and non-destructively
// locked behind `INDICATORS_AVAILABLE = false` while preserving 100% of the
// existing indicator catalog, configuration, level, and line-style code.
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../config/indicatorAvailability';
import { INDICATOR_ID_BY_NAME } from './indicatorRegistry';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const EXPECTED_INDICATOR_GROUPS: Record<string, string[]> = {
  Trend: [
    'Average Directional Movement Index',
    'Bollinger Bands',
    'Envelopes',
    'Ichimoku Kinko Hyo',
    'Moving Average',
    'Parabolic SAR',
    'Standard Deviation',
    'ZigZag',
  ],
  Oscillators: [
    'Average True Range',
    'Bears Power',
    'Bulls Power',
    'Commodity Channel Index',
    'DeMarker',
    'Force Index',
    'MACD',
    'Momentum',
    'Moving Average of Oscillator',
    'Relative Strength Index',
    'Relative Vigor Index',
    'Stochastic Oscillator',
    "Williams' Percent Range",
  ],
  Volumes: [
    'Accumulation/Distribution',
    'Market Profile',
    'Money Flow Index',
    'On Balance Volume',
    'Volumes',
  ],
  'Bill Williams': [
    'Accelerator Oscillator',
    'Alligator',
    'Awesome Oscillator',
    'Fractals',
    'Gator Oscillator',
    'Market Facilitation Index',
  ],
};

test('indicatorAvailability locks indicators with expected banner copy', () => {
  assert.equal(INDICATORS_AVAILABLE, false);
  assert.equal(INDICATORS_LOCKED_TITLE, 'Indicators Coming Soon');
  assert.equal(
    INDICATORS_LOCKED_MESSAGE,
    'Indicator backend functionality is not available yet. Technical indicators will unlock once server support is live.',
  );
});

test('IndicatorsScreen preserves all 32 indicators and full selection logic while locking selection & UI', () => {
  const source = readSource('src/features/chart/IndicatorsScreen.tsx');

  // All 4 sections and all 32 indicator entries remain intact in INDICATOR_SECTIONS.
  const sectionsStart = source.indexOf('const INDICATOR_SECTIONS: IndicatorSection[] = [');
  const sectionsEnd = source.indexOf('];', sectionsStart);
  assert.ok(sectionsStart > 0 && sectionsEnd > sectionsStart, 'INDICATOR_SECTIONS must remain intact');
  const sectionsSlice = source.slice(sectionsStart, sectionsEnd);

  let totalIndicators = 0;
  for (const [groupTitle, items] of Object.entries(EXPECTED_INDICATOR_GROUPS)) {
    assert.ok(
      sectionsSlice.includes(`title: '${groupTitle}'`),
      `Section "${groupTitle}" must remain intact`,
    );
    for (const name of items) {
      totalIndicators += 1;
      assert.ok(
        sectionsSlice.includes(name),
        `Indicator "${name}" must remain in INDICATOR_SECTIONS`,
      );
      assert.ok(
        Boolean(INDICATOR_ID_BY_NAME[name]),
        `Indicator "${name}" must remain mapped in INDICATOR_ID_BY_NAME`,
      );
    }
  }
  assert.equal(totalIndicators, 32, 'Expected all 32 MT5 indicators across 4 groups');

  // handleSelectIndicator guards at the very top while keeping both 'volumes' and router.push intact.
  const selectStart = source.indexOf('const handleSelectIndicator = useCallback(');
  const selectEnd = source.indexOf('}, []);', selectStart);
  assert.ok(selectStart > 0 && selectEnd > selectStart);
  const selectBody = source.slice(selectStart, selectEnd);

  assert.match(
    selectBody,
    /const handleSelectIndicator = useCallback\(\(name: string\) => \{\s*if \(!INDICATORS_AVAILABLE\) return;/,
    'handleSelectIndicator must short-circuit immediately when !INDICATORS_AVAILABLE',
  );
  assert.match(selectBody, /if \(id === 'volumes'\)/, "'volumes' branch must remain intact");
  assert.match(selectBody, /prefs\.setChartDisplaySetting\('showTickVolumes', true\);/);
  assert.match(selectBody, /prefs\.setChartDisplaySetting\('showRealVolumes', false\);/);
  assert.match(
    selectBody,
    /router\.push\(\{ pathname: '\/chart\/indicator-config', params: \{ id \} \}\);/,
    'router.push to /chart/indicator-config must remain intact',
  );

  // IndicatorsPage renders the theme-aware locked banner, disables rows with muted styling & lock icon,
  // and keeps the Back button + IndicatorsLaunchPage parity intact.
  assert.match(source, /\{!INDICATORS_AVAILABLE \? \(\s*<View style=\{s\.lockedBanner\}>/);
  assert.match(source, /\{t\(INDICATORS_LOCKED_TITLE\)\}/);
  assert.match(source, /\{t\(INDICATORS_LOCKED_MESSAGE\)\}/);
  assert.match(source, /disabled=\{!INDICATORS_AVAILABLE\}/);
  assert.match(source, /opacity:\s*0\.52/);
  assert.match(source, /name="lock-closed-outline"/);
  assert.match(
    source,
    /<Pressable\s+onPress=\{onBack\}\s+activateOnPressIn\s+hitSlop=\{16\}\s+style=\{s\.headerBackBtn\}/,
    'Header back button must remain immediately responsive and unlocked',
  );
  assert.match(
    source,
    /export const IndicatorsLaunchPage = memo\(function IndicatorsLaunchPage\(/,
    'IndicatorsLaunchPage must remain intact',
  );
  assert.match(
    source,
    /<IndicatorsPage displayOnly onBack=\{onBack\} onSelect=\{ignoreIndicatorSelection\} \/>/,
  );
});

test('IndicatorConfigScreen, IndicatorLevelScreen, and IndicatorLineStyleScreen defensively lock mutations without deleting code', () => {
  const configSource = readSource(
    'src/features/chart/IndicatorConfigScreen/IndicatorConfigScreen.tsx',
  );
  const levelSource = readSource('src/features/chart/IndicatorLevelScreen.tsx');
  const lineStyleSource = readSource('src/features/chart/IndicatorLineStyleScreen.tsx');

  // 1. IndicatorConfigScreen: guards volume mutation, preserves ConfigBody + setChartDisplaySetting, shows locked banner.
  assert.match(configSource, /from '\.\.\/\.\.\/\.\.\/config\/indicatorAvailability'/);
  assert.match(configSource, /if \(!INDICATORS_AVAILABLE\) return;/);
  assert.match(configSource, /prefs\.setChartDisplaySetting\('showTickVolumes', true\);/);
  assert.match(configSource, /<ConfigBody[\s\S]*?onDone=\{\(\) => \{/);
  assert.match(configSource, /\{t\(INDICATORS_LOCKED_TITLE\)\}/);
  assert.match(configSource, /\{t\(INDICATORS_LOCKED_MESSAGE\)\}/);

  // 2. IndicatorLevelScreen: guards commitEdit/removeLevel/updateLevel/setEdit, keeps all cards & modal, wraps modal in KeyboardAvoidingView.
  assert.match(levelSource, /from '\.\.\/\.\.\/config\/indicatorAvailability'/);
  assert.match(
    levelSource,
    /const commitEdit = \(\) => \{\s*if \(!INDICATORS_AVAILABLE\) return;/,
  );
  assert.match(
    levelSource,
    /const handleRemoveLevel = \(\) => \{\s*if \(!INDICATORS_AVAILABLE\) return;\s*removeLevel\(levelId\);/,
  );
  assert.match(
    levelSource,
    /const handleUpdateLevel = \([\s\S]*?\) => \{\s*if \(!INDICATORS_AVAILABLE\) return;\s*updateLevel\(levelId, patch\);/,
  );
  assert.match(levelSource, /MT5_COLOR_PALETTE\.map/);
  assert.match(levelSource, /LINE_STYLE_OPTIONS\.map/);
  assert.match(levelSource, /WIDTHS\.map/);
  assert.match(levelSource, /\{t\(INDICATORS_LOCKED_TITLE\)\}/);
  assert.match(levelSource, /\{t\(INDICATORS_LOCKED_MESSAGE\)\}/);
  assert.match(
    levelSource,
    /\{edit !== null \? \(\s*<Modal[\s\S]*?<KeyboardAvoidingView\s+behavior="padding"/,
    'IndicatorLevelScreen Modal body must be wrapped in KeyboardAvoidingView behavior="padding"',
  );

  // 3. IndicatorLineStyleScreen: guards updateLine, keeps color/style/width editors intact, shows locked banner.
  assert.match(lineStyleSource, /from '\.\.\/\.\.\/config\/indicatorAvailability'/);
  assert.match(
    lineStyleSource,
    /const handleUpdateLine = \([\s\S]*?\) => \{\s*if \(!INDICATORS_AVAILABLE\) return;\s*updateLine\(lineKey, patch\);/,
  );
  assert.match(lineStyleSource, /MT5_COLOR_PALETTE\.map/);
  assert.match(lineStyleSource, /LINE_STYLE_OPTIONS\.map/);
  assert.match(lineStyleSource, /WIDTHS\.map/);
  assert.match(lineStyleSource, /\{t\(INDICATORS_LOCKED_TITLE\)\}/);
  assert.match(lineStyleSource, /\{t\(INDICATORS_LOCKED_MESSAGE\)\}/);
});
