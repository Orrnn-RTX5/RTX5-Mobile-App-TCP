// =============================================================================
// FILE: src/ui/theme/typography.test.ts
//
// Guards the global cross-platform typography system (`src/ui/theme/typography.ts`)
// and protects the full application from regressing to arbitrary/fractional font
// sizes or heavy `'800'`/`'900'` weights on iOS and Android.
// =============================================================================

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';

import {
  FONT_SIZE,
  LETTER_SPACING,
  LINE_HEIGHT,
  TABULAR_NUMS,
  createTypographySystem,
} from './typography';
import { GDark, GLight } from './glass';

const EXCLUDED_CONTRACT_PATTERNS = [
  /^src\/ui\/theme\/typography\.ts$/,
  /^src\/features\/chart\/chartPriceScaleTypography\.ts$/,
  /^src\/features\/chart\/rendering\//,
  /^src\/features\/chart\/plugins\/enhancedDrawingToolsString\.ts$/,
  /^src\/features\/chart\/drawingTools\/runtime\//,
  /^src\/features\/chart\/preview\//,
  /^src\/features\/chart\/components\/ChartCandleCountdownBadge\.web\.tsx$/,
  /\.test\.(ts|tsx)$/,
];

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

test('global FONT_SIZE and LINE_HEIGHT scales use clean strictly ascending integers', () => {
  const orderedKeys = [
    'nano',
    'micro',
    'xs',
    'sm',
    'md',
    'base',
    'lg',
    'xl',
    'titleSm',
    'title',
    'heading',
    'hero',
    'displaySm',
    'display',
    'displayLg',
  ] as const;

  let prevSize = 0;
  for (const key of orderedKeys) {
    const size = FONT_SIZE[key];
    const lineHeight = LINE_HEIGHT[key];
    assert.ok(Number.isInteger(size), `FONT_SIZE.${key} must be an integer, got ${size}`);
    assert.ok(Number.isInteger(lineHeight), `LINE_HEIGHT.${key} must be an integer, got ${lineHeight}`);
    assert.ok(size > prevSize, `FONT_SIZE.${key} (${size}) must strictly exceed previous (${prevSize})`);
    assert.ok(
      lineHeight >= Math.ceil(size * 1.15),
      `LINE_HEIGHT.${key} (${lineHeight}) must safely clear FONT_SIZE.${key} (${size}) across multi-script locales`,
    );
    prevSize = size;
  }

  // Dark and Light glass themes expose the exact same global typography scale.
  assert.deepEqual(GDark.fontSize, GLight.fontSize);
  assert.equal(GDark.fontSize.xl, FONT_SIZE.xl);
  assert.equal(GLight.fontSize.base, FONT_SIZE.base);
});

test('iOS and Android typography systems calibrate weights, navigation titles, and Android font padding', () => {
  const ios = createTypographySystem('ios');
  const android = createTypographySystem('android');

  // Shared baseline weights across platforms (no heavy 800/900 bloat).
  for (const sys of [ios, android]) {
    assert.equal(sys.fontWeight.regular, '400');
    assert.equal(sys.fontWeight.medium, '500');
    assert.equal(sys.fontWeight.semibold, '600');
    assert.equal(sys.fontWeight.bold, '700');
  }

  // Platform-calibrated uiSemibold: SF Pro Semibold (600) on iOS, Roboto Medium (500) on Android.
  assert.equal(ios.fontWeight.uiSemibold, '600');
  assert.equal(android.fontWeight.uiSemibold, '500');

  // Native navigation title parity: Apple HIG 17pt Semibold vs Material 3 18sp Medium.
  assert.equal(ios.type.screenTitle.fontSize, 17);
  assert.equal(ios.type.screenTitle.fontWeight, '600');
  assert.equal(android.type.screenTitle.fontSize, 18);
  assert.equal(android.type.screenTitle.fontWeight, '500');

  // Android disables extra vertical font padding globally on presets; iOS leaves it unset.
  assert.equal(android.textMetrics.includeFontPadding, false);
  assert.equal(android.type.body.includeFontPadding, false);
  assert.equal(ios.textMetrics.includeFontPadding, undefined);
  assert.equal(ios.type.body.includeFontPadding, undefined);

  // All numeric financial presets enforce tabular-nums so live ticks never jitter.
  for (const variant of ['displayLg', 'display', 'hero', 'kpi', 'kpiCompact', 'price', 'priceCompact', 'dataValue', 'dataValueStrong', 'rowValue', 'mono'] as const) {
    assert.deepEqual(ios.type[variant].fontVariant, TABULAR_NUMS, `ios.type.${variant} must enable tabular-nums`);
    assert.deepEqual(android.type[variant].fontVariant, TABULAR_NUMS, `android.type.${variant} must enable tabular-nums`);
  }

  // Tight negative tracking on hero/display, open positive tracking on uppercase overlines.
  assert.ok(LETTER_SPACING.hero < 0);
  assert.ok(LETTER_SPACING.overline > 0);
});

test('full application UI code uses global typography tokens without fractional sizes or 800/900 weights', () => {
  const root = process.cwd();
  const files = [
    ...collectSourceFiles(resolve(root, 'src')),
    ...collectSourceFiles(resolve(root, 'app')),
  ];

  const violations: string[] = [];

  for (const abs of files) {
    const rel = relative(root, abs).replace(/\\/g, '/');
    if (EXCLUDED_CONTRACT_PATTERNS.some((pattern) => pattern.test(rel))) continue;

    const source = readFileSync(abs, 'utf8');
    const lines = source.split(/\r?\n/);

    lines.forEach((line, idx) => {
      if (/\bfontSize\s*:\s*\d+\.\d+/.test(line)) {
        violations.push(`${rel}:${idx + 1} fractional fontSize -> ${line.trim()}`);
      }
      if (/\bfontWeight\s*:\s*['"](?:800|900|bold)['"]/.test(line)) {
        violations.push(`${rel}:${idx + 1} heavy hardcoded fontWeight -> ${line.trim()}`);
      }
      if (/\bfontSize\s*:\s*(?:[3-9]|\d{2,})\b/.test(line)) {
        violations.push(`${rel}:${idx + 1} raw numeric fontSize -> ${line.trim()}`);
      }
    });
  }

  assert.deepEqual(violations, [], `Found raw/non-global typography values:\n${violations.join('\n')}`);
});
