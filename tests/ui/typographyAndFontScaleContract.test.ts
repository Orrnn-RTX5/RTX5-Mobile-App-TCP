// =============================================================================
// FILE: tests/ui/typographyAndFontScaleContract.test.ts
//
// Whole-app TypeScript AST & runtime contract guarding:
//   1. Zero raw numeric `fontSize` across `app/` & `src/` (must use `FONT_SIZE.*`).
//   2. `AppText`, `TYPE`, and `MAX_FONT_SIZE_MULTIPLIER` produce valid finite
//      scaled typography across `fontScale` 0.85, 1.0, 1.35, 1.7, 2.0 and all
//      15 supported locales/scripts (Latin, Arabic RTL, Devanagari, Bengali,
//      Cyrillic, CJK).
//   3. All 19 hardened text-bearing button/pill/header/footer chrome files use
//      `minHeight` (never clipped fixed `height` paired with `overflow: 'hidden'`).
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  FONT_SIZE,
  LINE_HEIGHT,
  MAX_FONT_SIZE_MULTIPLIER,
  TYPE,
  createTypographySystem,
  type TypographyVariant,
} from '../../src/ui/theme/typography';
import {
  SUPPORTED_LANGUAGES,
  evictUnusedTranslationDictionaries,
  isRTL,
  translateNormalized,
} from '../../src/i18n/translations';

const PROJECT_ROOT = process.cwd();

// Files intentionally outside RN UI typography token enforcement (token definitions themselves,
// WebView / Lightweight-Charts HTML canvas configs, and web DOM canvas badges).
const EXCLUDED_RAW_FONT_SIZE_PATTERNS = [
  /^src\/ui\/theme\/typography\.ts$/,
  /^src\/features\/chart\/chartPriceScaleTypography\.ts$/,
  /^src\/features\/chart\/rendering\//,
  /^src\/features\/chart\/plugins\/enhancedDrawingToolsString\.ts$/,
  /^src\/features\/chart\/drawingTools\/runtime\//,
  /^src\/features\/chart\/preview\//,
  /^src\/features\/chart\/components\/ChartCandleCountdownBadge\.web\.tsx$/,
];

// Hardened text-bearing chrome styles across all 19 files that MUST use `minHeight`
// (never regressing to clipped fixed `height` or fixed `height` + `overflow: 'hidden'`).
const HARDENED_MIN_HEIGHT_CHROME: ReadonlyArray<{
  file: string;
  requiredMinHeightStyles: readonly string[];
}> = [
  {
    file: 'src/features/trade/TradeScreen/TradeIosLayout.tsx',
    requiredMinHeightStyles: ['metricRow', 'band', 'bandMenuButton'],
  },
  {
    file: 'src/features/modify-position/MiniMarketDepth.tsx',
    requiredMinHeightStyles: ['volumeCell', 'tradeButton'],
  },
  {
    file: 'src/features/bar-replay/components/ReplayBarSelectorOverlay.tsx',
    requiredMinHeightStyles: ['timeAxisPill'],
  },
  {
    file: 'src/features/bar-replay/components/ReplayToolbar.tsx',
    requiredMinHeightStyles: [
      'toolbarContainer',
      'splitGroup',
      'splitMainBtn',
      'splitChevronBtn',
      'pillBtn',
      'cursorBadge',
      'collapsedPill',
      'speedCell',
    ],
  },
  {
    file: 'src/features/company/CompanyScreen.tsx',
    requiredMinHeightStyles: ['refreshBtn', 'retryBtn'],
  },
  {
    file: 'src/features/news/components/NewsEditorialArtwork.tsx',
    requiredMinHeightStyles: ['timeAxisRow'],
  },
  {
    file: 'src/features/news/components/NewsToolbar.tsx',
    requiredMinHeightStyles: ['topicChip', 'tabletSelectPill', 'tabletRefreshBtn'],
  },
  {
    file: 'src/features/news/components/NewsArticleReader.tsx',
    requiredMinHeightStyles: ['textSizeBtn'],
  },
  {
    file: 'src/features/news/NewsScreen.tsx',
    requiredMinHeightStyles: ['tabletHeaderRow'],
  },
  {
    file: 'src/features/specification/SymbolSpecificationModal.tsx',
    requiredMinHeightStyles: ['jumpPill', 'kvRow', 'sessionRow', 'modalHeader', 'modalFooter', 'closeFooterBtn'],
  },
  {
    file: 'src/features/chart/ChartOpenOrderModeScreen.tsx',
    requiredMinHeightStyles: ['header', 'headerBtn', 'row'],
  },
  {
    file: 'src/features/chart/ChartPriceSourceScreen.tsx',
    requiredMinHeightStyles: ['header', 'headerBtn', 'row'],
  },
  {
    file: 'src/features/chart/components/ChartTimeframePickerSheet.tsx',
    requiredMinHeightStyles: ['option'],
  },
  {
    file: 'src/features/chart/components/ChartDrawingSelectionBar.tsx',
    requiredMinHeightStyles: ['barActionChip', 'stepBtn', 'priceInput', 'metaInput'],
  },
  {
    file: 'src/features/chart/ChartActionLaunchShell.tsx',
    requiredMinHeightStyles: ['segmented', 'segment', 'stepperField', 'selectField', 'summaryRow'],
  },
  {
    file: 'src/features/settings/BiometricLockGate.tsx',
    requiredMinHeightStyles: ['unlockBtn'],
  },
  {
    file: 'src/features/settings/ChartPropertiesScreen.tsx',
    requiredMinHeightStyles: ['previewMetaTickerButton', 'navRow', 'modalRow', 'doneButton'],
  },
  {
    file: 'src/features/trade/OneClickTermsScreen.tsx',
    requiredMinHeightStyles: ['button'],
  },
  {
    file: 'app/register.tsx',
    requiredMinHeightStyles: ['inlineRetryBtn', 'retryBtn', 'groupLoadingOption', 'groupOption', 'inputShell', 'phoneCodeButton', 'input'],
  },
];

function collectSourceFiles(roots: readonly string[]): Array<{ relPath: string; source: string; isTsx: boolean }> {
  const out: Array<{ relPath: string; source: string; isTsx: boolean }> = [];

  const walk = (absDir: string) => {
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (
        entry.isFile() &&
        /\.tsx?$/.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !/(?:SettingsScreen_old|SettingsScreen_restore)\.tsx$/.test(entry.name) &&
        !/^(?:tmp_|old_)/.test(entry.name)
      ) {
        const relPath = relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
        const source = readFileSync(absPath, 'utf8');
        out.push({ relPath, source, isTsx: entry.name.endsWith('.tsx') });
      }
    }
  };

  for (const root of roots) {
    walk(resolve(PROJECT_ROOT, root));
  }
  out.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return out;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function getPropertyNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  return null;
}

function isInvisibleHiddenInputStyle(obj: ts.ObjectLiteralExpression): boolean {
  let hasZeroOpacity = false;
  let hasTransparentColor = false;
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const key = getPropertyNameText(prop.name);
    if (key === 'opacity' && ts.isNumericLiteral(prop.initializer) && Number(prop.initializer.text) === 0) {
      hasZeroOpacity = true;
    }
    if (
      key === 'color' &&
      ts.isStringLiteral(prop.initializer) &&
      prop.initializer.text === 'transparent'
    ) {
      hasTransparentColor = true;
    }
  }
  return hasZeroOpacity && hasTransparentColor;
}

test('zero raw numeric fontSize and zero 800/900/bold hardcoded fontWeight across app/ & src/ via TypeScript AST', () => {
  const files = collectSourceFiles(['app', 'src']);
  const violations: string[] = [];

  for (const { relPath, source, isTsx } of files) {
    if (EXCLUDED_RAW_FONT_SIZE_PATTERNS.some((re) => re.test(relPath))) continue;
    if (!/\bfontSize\s*:\s*\d|\bfontWeight\s*:\s*['"](?:800|900|bold)['"]/.test(source)) continue;
    const sourceFile = ts.createSourceFile(
      relPath,
      source,
      ts.ScriptTarget.Latest,
      true,
      isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node)) {
        const key = getPropertyNameText(node.name);
        if (key === 'fontSize' && ts.isNumericLiteral(node.initializer)) {
          const val = Number(node.initializer.text);
          const parentObj = ts.isObjectLiteralExpression(node.parent) ? node.parent : null;
          // Invisible 1px touch-capture hidden input (opacity: 0, color: 'transparent') is non-visual.
          const isInvisibleOverlay = val <= 1 && parentObj !== null && isInvisibleHiddenInputStyle(parentObj);
          if (!isInvisibleOverlay) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, node)} raw numeric fontSize: ${node.initializer.text} (must use FONT_SIZE.*)`,
            );
          }
        }
        if (
          key === 'fontWeight' &&
          ts.isStringLiteral(node.initializer) &&
          (node.initializer.text === '800' ||
            node.initializer.text === '900' ||
            node.initializer.text === 'bold')
        ) {
          violations.push(
            `${relPath}:${lineOf(sourceFile, node)} forbidden fontWeight: '${node.initializer.text}' (must use FONT_WEIGHT.*)`,
          );
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.deepEqual(
    violations,
    [],
    `Found raw numeric fontSize or forbidden fontWeight values:\n${violations.join('\n')}`,
  );
});

test('AppText, TYPE, and MAX_FONT_SIZE_MULTIPLIER produce valid finite scaled typography across fontScale 0.85..2.0 and all supported locales/scripts', () => {
  // 1. Parse AppText.tsx via AST to extract its real DEFAULT_MULTIPLIER_BY_VARIANT mapping.
  const appTextPath = resolve(PROJECT_ROOT, 'src/ui/components/AppText.tsx');
  const appTextSrc = readFileSync(appTextPath, 'utf8');
  const appTextSf = ts.createSourceFile('AppText.tsx', appTextSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const variantMultiplierKey = new Map<string, keyof typeof MAX_FONT_SIZE_MULTIPLIER>();
  const walkAppText = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'DEFAULT_MULTIPLIER_BY_VARIANT' &&
      node.initializer &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const prop of node.initializer.properties) {
        if (ts.isPropertyAssignment(prop) && ts.isPropertyAccessExpression(prop.initializer)) {
          const variant = getPropertyNameText(prop.name);
          const multKey = prop.initializer.name.text as keyof typeof MAX_FONT_SIZE_MULTIPLIER;
          if (variant && multKey in MAX_FONT_SIZE_MULTIPLIER) {
            variantMultiplierKey.set(variant, multKey);
          }
        }
      }
    }
    ts.forEachChild(node, walkAppText);
  };
  walkAppText(appTextSf);

  assert.ok(
    variantMultiplierKey.size >= 10,
    `Expected AppText.tsx DEFAULT_MULTIPLIER_BY_VARIANT to map >= 10 variants, found ${variantMultiplierKey.size}`,
  );
  assert.match(appTextSrc, /maxFontSizeMultiplier=\{resolvedMultiplier\}/);

  // 2. Verify MAX_FONT_SIZE_MULTIPLIER ceilings are finite and monotonically ordered.
  for (const [tier, mult] of Object.entries(MAX_FONT_SIZE_MULTIPLIER)) {
    assert.ok(
      Number.isFinite(mult) && mult >= 1.2 && mult <= 2.0,
      `MAX_FONT_SIZE_MULTIPLIER.${tier} (${mult}) must be a finite multiplier in [1.2, 2.0]`,
    );
  }
  assert.ok(MAX_FONT_SIZE_MULTIPLIER.chrome <= MAX_FONT_SIZE_MULTIPLIER.heading);
  assert.ok(MAX_FONT_SIZE_MULTIPLIER.heading <= MAX_FONT_SIZE_MULTIPLIER.body);

  // 3. Test every TYPE variant on BOTH iOS and Android across fontScales 0.85, 1.0, 1.35, 1.7, 2.0.
  const FONT_SCALES = [0.85, 1.0, 1.35, 1.7, 2.0] as const;
  const ios = createTypographySystem('ios');
  const android = createTypographySystem('android');

  for (const sys of [ios, android]) {
    for (const variant of Object.keys(TYPE) as TypographyVariant[]) {
      const style = sys.type[variant];
      const multTier = variantMultiplierKey.get(variant) ?? 'body';
      const maxMult = MAX_FONT_SIZE_MULTIPLIER[multTier];

      assert.ok(
        typeof style.fontSize === 'number' && Number.isFinite(style.fontSize) && style.fontSize >= FONT_SIZE.nano,
        `${sys.platform}.TYPE.${variant} fontSize invalid: ${style.fontSize}`,
      );
      assert.ok(
        typeof style.lineHeight === 'number' &&
          Number.isFinite(style.lineHeight) &&
          style.lineHeight >= style.fontSize + 2,
        `${sys.platform}.TYPE.${variant} lineHeight (${style.lineHeight}) must exceed fontSize (${style.fontSize}) by >= 2px for tall multi-script diacritics`,
      );
      if (sys.platform === 'android') {
        assert.equal(
          style.includeFontPadding,
          false,
          `android.TYPE.${variant} must set includeFontPadding: false`,
        );
      }

      for (const fontScale of FONT_SCALES) {
        const effectiveScale = Math.min(fontScale, maxMult);
        const scaledFont = style.fontSize * effectiveScale;
        const scaledLineHeight = style.lineHeight * effectiveScale;

        assert.ok(
          Number.isFinite(scaledFont) && scaledFont > 0,
          `${sys.platform}.TYPE.${variant} @ ${fontScale}x produced invalid scaledFont=${scaledFont}`,
        );
        assert.ok(
          Number.isFinite(scaledLineHeight) && scaledLineHeight >= scaledFont * 1.12,
          `${sys.platform}.TYPE.${variant} @ ${fontScale}x lineHeight (${scaledLineHeight}) clips scaledFont (${scaledFont})`,
        );
        assert.ok(
          scaledFont <= style.fontSize * maxMult + 0.001,
          `${sys.platform}.TYPE.${variant} @ ${fontScale}x exceeded maxFontSizeMultiplier=${maxMult}`,
        );
      }
    }
  }

  // 4. Verify all 15 supported locales across Latin, Arabic RTL, Devanagari, Bengali, Cyrillic, and CJK.
  assert.equal(SUPPORTED_LANGUAGES.length, 15, 'Expected all 15 supported languages');
  assert.equal(isRTL('ar'), true, 'Arabic must be RTL');
  for (const lang of SUPPORTED_LANGUAGES) {
    if (lang.code !== 'ar') {
      assert.equal(isRTL(lang.code), false, `${lang.code} must be LTR`);
    }
  }

  const scriptProbes: ReadonlyArray<{
    code: (typeof SUPPORTED_LANGUAGES)[number]['code'];
    scriptName: string;
    regex: RegExp;
  }> = [
    { code: 'en', scriptName: 'Latin (English)', regex: /[A-Za-z]/ },
    { code: 'es', scriptName: 'Latin (Spanish)', regex: /[A-Za-zÁÉÍÓÚÑáéíóúñ]/ },
    { code: 'tr', scriptName: 'Latin (Turkish)', regex: /[A-Za-zÇĞİÖŞÜçğıöşü]/ },
    { code: 'ar', scriptName: 'Arabic RTL', regex: /[\u0600-\u06FF]/ },
    { code: 'hi', scriptName: 'Devanagari', regex: /[\u0900-\u097F]/ },
    { code: 'bn', scriptName: 'Bengali', regex: /[\u0980-\u09FF]/ },
    { code: 'ru', scriptName: 'Cyrillic', regex: /[\u0400-\u04FF]/ },
    { code: 'zh', scriptName: 'CJK (Chinese)', regex: /[\u4E00-\u9FFF]/ },
    { code: 'ja', scriptName: 'CJK (Japanese)', regex: /[\u3040-\u30FF\u4E00-\u9FFF]/ },
    { code: 'ko', scriptName: 'CJK (Korean)', regex: /[\uAC00-\uD7AF]/ },
  ];

  const sampleKeys = ['Quotes', 'Chart', 'Trade', 'History', 'Settings', 'Login', 'Cancel'] as const;
  try {
    for (const probe of scriptProbes) {
      let scriptMatches = 0;
      for (const key of sampleKeys) {
        const translated = translateNormalized(key, probe.code);
        assert.ok(
          typeof translated === 'string' && translated.trim().length > 0,
          `Empty translation for "${key}" in ${probe.code}`,
        );
        if (probe.regex.test(translated)) {
          scriptMatches += 1;
        }
      }
      assert.ok(
        scriptMatches >= 4,
        `Expected ${probe.scriptName} (${probe.code}) glyphs in translated UI labels, matched ${scriptMatches}/${sampleKeys.length}`,
      );
    }
  } finally {
    evictUnusedTranslationDictionaries(null);
  }

  // Confirm every LINE_HEIGHT token leaves breathing room for tall multi-script ascenders/descenders.
  for (const key of Object.keys(FONT_SIZE) as Array<keyof typeof FONT_SIZE>) {
    assert.ok(
      LINE_HEIGHT[key] >= FONT_SIZE[key] + 2,
      `LINE_HEIGHT.${key} (${LINE_HEIGHT[key]}) must clear FONT_SIZE.${key} (${FONT_SIZE[key]}) by >= 2px`,
    );
  }
});

test('all 19 hardened text-bearing button/pill/header/footer chrome files use minHeight and never clip text with fixed height + overflow: hidden', () => {
  const violations: string[] = [];

  for (const { file, requiredMinHeightStyles } of HARDENED_MIN_HEIGHT_CHROME) {
    const absPath = resolve(PROJECT_ROOT, file);
    assert.ok(existsSync(absPath), `Missing hardened chrome file: ${file}`);
    const source = readFileSync(absPath, 'utf8');
    const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

    const styleObjects = new Map<
      string,
      { line: number; props: Map<string, ts.Expression> }
    >();

    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.initializer)) {
        const styleName = getPropertyNameText(node.name);
        if (styleName) {
          const props = new Map<string, ts.Expression>();
          for (const prop of node.initializer.properties) {
            if (ts.isPropertyAssignment(prop)) {
              const key = getPropertyNameText(prop.name);
              if (key) props.set(key, prop.initializer);
            }
          }
          styleObjects.set(styleName, { line: lineOf(sf, node), props });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);

    for (const styleName of requiredMinHeightStyles) {
      const entry = styleObjects.get(styleName);
      if (!entry) {
        violations.push(`${file} is missing hardened style definition "${styleName}"`);
        continue;
      }

      const loc = `${file}:${entry.line} (${styleName})`;
      if (!entry.props.has('minHeight')) {
        violations.push(`${loc} must declare minHeight so scaled text cannot clip`);
      }
      const heightExpr = entry.props.get('height');
      if (heightExpr) {
        const heightText = heightExpr.getText(sf);
        const scalesWithFontScale = /\bfontScale\b/.test(heightText);
        if (!scalesWithFontScale) {
          violations.push(
            `${loc} must not declare fixed height (${heightText}) alongside/instead of minHeight`,
          );
        }
      }
      const overflowExpr = entry.props.get('overflow');
      if (
        overflowExpr &&
        ts.isStringLiteral(overflowExpr) &&
        overflowExpr.text === 'hidden' &&
        heightExpr
      ) {
        violations.push(`${loc} pairs height with overflow: 'hidden'`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Hardened chrome minHeight / Dynamic Type clipping regressions:\n${violations.join('\n')}`,
  );
});
