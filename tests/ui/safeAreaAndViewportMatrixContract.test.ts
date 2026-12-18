// =============================================================================
// FILE: tests/ui/safeAreaAndViewportMatrixContract.test.ts
//
// Whole-app TypeScript AST invariants for dynamic viewport/safe-area safety
// (zero module-scope Dimensions.get, zero StatusBar.currentHeight hacks outside
// anti-brick OtaSafeRecoveryScreen, Android + iOS safe-area parity across all
// hardened screens/modals/shells) PLUS a parameterized runtime viewport matrix
// across 7 real Android & iOS form factors × 5 accessibility font scales.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  resolveBottomTabBarHeight,
  resolveBottomTabBarLayout,
  resolveIosFloatingTabBarMetrics,
} from '../../src/ui/layout/bottomTabBar';
import { resolveQuoteCardLayout } from '../../src/features/quotes/quoteCardLayout';
import {
  computeReplaySolidDockHeight,
  resolveReplayBottomInsetOffset,
  resolveReplayTradingSheetHeights,
} from '../../src/features/bar-replay/dockLayout';
import {
  resolveLoginIosKeyboardContainerPadding,
  resolveLoginIosVisibleKeyboardHeight,
  resolveLoginKeyboardScrollOffset,
} from '../../src/features/auth/loginKeyboardAvoidance';
import {
  resolveActionSheetBottomInset,
  resolveActionSheetFloor,
  resolveActionSheetOpenMeasuredHeight,
} from '../../src/ui/components/ActionSheet/layout';

const PROJECT_ROOT = process.cwd();
const UI_ROOTS = ['app', 'src/ui', 'src/components', 'src/features'] as const;

// Explicitly allowed sole exception for StatusBar.currentHeight:
// OtaSafeRecoveryScreen intentionally mounts outside <SafeAreaProvider> as an anti-brick bunker.
const STATUS_BAR_HEIGHT_ALLOWLIST = new Set([
  'src/ui/components/OtaSafeRecoveryScreen.tsx',
]);

// The 9 screens / modals / overlays / launch shells whose safe-area insets were previously
// iOS-gated and must now apply safe-area insets on BOTH Android and iOS.
const CROSS_PLATFORM_SAFE_AREA_FILES = [
  'src/features/chart/ChartOpenOrderModeScreen.tsx',
  'src/features/chart/ChartPriceSourceScreen.tsx',
  'src/features/chart/components/ChartTradeControls.tsx',
  'src/features/chart/ChartActionLaunchShell.tsx',
  'src/features/chart/TradingSignalDetailsModal.tsx',
  'src/features/quotes/QuoteInfoLaunchShell.tsx',
  'src/features/settings/BrokerDetailScreen.tsx',
  'src/features/trade/OrderTicketLaunchShell.tsx',
  'src/ui/components/ChartConnectionBadge.tsx',
] as const;

type FileEntry = {
  relPath: string;
  source: string;
  isTsx: boolean;
  _sourceFile?: ts.SourceFile;
  getSourceFile(): ts.SourceFile;
};

function collectFiles(roots: readonly string[], extensions: RegExp): FileEntry[] {
  const collected: FileEntry[] = [];

  const walk = (absDir: string) => {
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (
        entry.isFile() &&
        extensions.test(entry.name) &&
        !/\.test\.tsx?$/.test(entry.name) &&
        !/(?:SettingsScreen_old|SettingsScreen_restore)\.tsx$/.test(entry.name) &&
        !/^(?:tmp_|old_)/.test(entry.name)
      ) {
        const relPath = relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
        const source = readFileSync(absPath, 'utf8');
        const isTsx = entry.name.endsWith('.tsx');
        collected.push({
          relPath,
          source,
          isTsx,
          getSourceFile() {
            if (!this._sourceFile) {
              this._sourceFile = ts.createSourceFile(
                this.relPath,
                this.source,
                ts.ScriptTarget.Latest,
                true,
                this.isTsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
              );
            }
            return this._sourceFile;
          },
        });
      }
    }
  };

  for (const root of roots) {
    walk(resolve(PROJECT_ROOT, root));
  }
  collected.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return collected;
}

const uiFiles = collectFiles(UI_ROOTS, /\.tsx$/);
const allAppAndSrcFiles = collectFiles(['app', 'src'], /\.tsx?$/);

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function isIosOnlyCondition(expr: ts.Expression, sf: ts.SourceFile): boolean {
  const txt = expr.getText(sf).trim();
  return (
    /^Platform\.OS\s*===\s*['"]ios['"]$/.test(txt) ||
    /^['"]ios['"]\s*===\s*Platform\.OS$/.test(txt) ||
    /^(?:isIos|IS_IOS)$/.test(txt)
  );
}

function isZeroOrEmptyBranch(expr: ts.Expression): boolean {
  return (
    (ts.isNumericLiteral(expr) && Number(expr.text) === 0) ||
    expr.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(expr) && expr.text === 'undefined')
  );
}

test('zero module-scope Dimensions.get("window" | "screen") calls across all UI files', () => {
  const violations: string[] = [];

  for (const file of allAppAndSrcFiles) {
    if (!file.source.includes('Dimensions.get')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node, fnDepth: number) => {
      const nextDepth =
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node)
          ? fnDepth + 1
          : fnDepth;

      if (
        fnDepth === 0 &&
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(sourceFile) === 'Dimensions' &&
        node.expression.name.text === 'get'
      ) {
        const arg0 = node.arguments[0]?.getText(sourceFile) ?? '';
        if (/['"](?:window|screen)['"]/.test(arg0)) {
          violations.push(
            `${relPath}:${lineOf(sourceFile, node)} module-scope ${node.getText(sourceFile)} (must use useWindowDimensions() or compute inside render/callback)`,
          );
        }
      }

      ts.forEachChild(node, (child) => visit(child, nextDepth));
    };
    visit(sourceFile, 0);
  }

  assert.deepEqual(
    violations,
    [],
    `Found frozen module-scope Dimensions.get() calls:\n${violations.join('\n')}`,
  );
});

test('zero StatusBar.currentHeight hacks outside anti-brick OtaSafeRecoveryScreen.tsx', () => {
  const violations: string[] = [];

  for (const file of allAppAndSrcFiles) {
    if (STATUS_BAR_HEIGHT_ALLOWLIST.has(file.relPath)) continue;
    if (!file.source.includes('currentHeight')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();

    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAccessExpression(node) &&
        node.expression.getText(sourceFile) === 'StatusBar' &&
        node.name.text === 'currentHeight'
      ) {
        violations.push(
          `${relPath}:${lineOf(sourceFile, node)} accesses StatusBar.currentHeight (must use useSafeAreaInsets())`,
        );
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.deepEqual(
    violations,
    [],
    `StatusBar.currentHeight hacks found outside OtaSafeRecoveryScreen.tsx:\n${violations.join('\n')}`,
  );
});

test('all 9 hardened screens/modals/shells and the whole UI tree apply safe-area insets on BOTH Android and iOS', () => {
  const violations: string[] = [];

  // 1. Explicitly verify all 9 previously iOS-gated files read useSafeAreaInsets() and never
  //    gate raw safe-area insets behind Platform.OS === 'ios'.
  for (const targetPath of CROSS_PLATFORM_SAFE_AREA_FILES) {
    const parsed = uiFiles.find((f) => f.relPath === targetPath);
    assert.ok(parsed, `Missing expected safe-area hardened file: ${targetPath}`);

    let importsUseSafeAreaInsets = false;
    let callsUseSafeAreaInsets = false;

    const visit = (node: ts.Node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === 'react-native-safe-area-context'
      ) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const el of bindings.elements) {
            if ((el.propertyName?.text ?? el.name.text) === 'useSafeAreaInsets') {
              importsUseSafeAreaInsets = true;
            }
          }
        }
      }
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'useSafeAreaInsets'
      ) {
        callsUseSafeAreaInsets = true;
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed.getSourceFile());

    if (!importsUseSafeAreaInsets || !callsUseSafeAreaInsets) {
      violations.push(`${targetPath} must import and call useSafeAreaInsets()`);
    }
  }

  // 2. Whole-app AST scan across ALL 300+ UI .tsx files: zero `Platform.OS === 'ios' ? ...insets.<edge>... : 0`
  //    gating raw safe-area insets (excluding iOS-only floating Liquid Glass tab bar / portal clearance helpers).
  for (const file of uiFiles) {
    if (!file.source.includes('insets.') && !file.source.includes('safeInsets.')) continue;
    if (!/(?:Platform\.OS|isIos|IS_IOS)/.test(file.source)) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (ts.isConditionalExpression(node)) {
        if (isIosOnlyCondition(node.condition, sourceFile) && isZeroOrEmptyBranch(node.whenFalse)) {
          const trueText = node.whenTrue.getText(sourceFile);
          const referencesRawInset = /\b(?:insets|safeInsets)\.(?:top|bottom|left|right)\b/.test(trueText);
          const isIosFloatingPortalHelper =
            /\bresolveBottomTabBarHeight\b|\bresolveIosChartTradeSheetCollapsedBottomInset\b/.test(trueText);
          if (referencesRawInset && !isIosFloatingPortalHelper) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, node)} gates safe-area inset behind iOS only: ${node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 120)}`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.deepEqual(
    violations,
    [],
    `Found iOS-only safe-area inset gating:\n${violations.join('\n')}`,
  );
});

type ViewportProfile = Readonly<{
  name: string;
  platform: 'ios' | 'android';
  width: number;
  height: number;
  insets: Readonly<{ top: number; bottom: number; left: number; right: number }>;
}>;

const VIEWPORT_MATRIX: readonly ViewportProfile[] = [
  { name: 'iPhone SE', platform: 'ios', width: 375, height: 667, insets: { top: 20, bottom: 0, left: 0, right: 0 } },
  { name: 'iPhone 16 Pro (Dynamic Island)', platform: 'ios', width: 393, height: 852, insets: { top: 59, bottom: 34, left: 0, right: 0 } },
  { name: 'iPhone Landscape', platform: 'ios', width: 852, height: 393, insets: { top: 0, bottom: 21, left: 59, right: 59 } },
  { name: 'Android Compact (3-button nav)', platform: 'android', width: 360, height: 640, insets: { top: 24, bottom: 48, left: 0, right: 0 } },
  { name: 'Android Midrange (gesture nav)', platform: 'android', width: 412, height: 915, insets: { top: 32, bottom: 24, left: 0, right: 0 } },
  { name: 'Android Foldable', platform: 'android', width: 674, height: 841, insets: { top: 28, bottom: 24, left: 0, right: 0 } },
  { name: 'iPad', platform: 'ios', width: 1024, height: 768, insets: { top: 24, bottom: 20, left: 0, right: 0 } },
];

const FONT_SCALES = [0.85, 1.0, 1.35, 1.7, 2.0] as const;

test('parameterized viewport matrix across 7 Android & iOS form factors × 5 font scales has zero overlap, negative dimensions, or clipping', () => {
  for (const device of VIEWPORT_MATRIX) {
    const isLandscape = device.width > device.height;
    const safeWidth = device.width - device.insets.left - device.insets.right;
    assert.ok(safeWidth > 200, `${device.name}: safeWidth must remain usable, got ${safeWidth}`);

    for (const fontScale of FONT_SCALES) {
      const label = `${device.name} (${device.width}x${device.height}, ${device.platform}, fontScale=${fontScale})`;

      // 1. Bottom Tab Bar geometry
      const tabBarHeight = resolveBottomTabBarHeight({
        safeAreaBottom: device.insets.bottom,
        isLandscape,
        viewportHeight: device.height,
        fontScale,
        platform: device.platform,
      });
      const tabBarLayout = resolveBottomTabBarLayout({
        availableWidth: safeWidth,
        viewportHeight: device.height,
        safeAreaBottom: device.insets.bottom,
        isLandscape,
        fontScale,
        platform: device.platform,
      });

      assert.ok(Number.isFinite(tabBarHeight) && tabBarHeight >= 44, `${label}: invalid tabBarHeight=${tabBarHeight}`);
      assert.equal(tabBarLayout.height, tabBarHeight, `${label}: layout height must match tabBarHeight`);
      assert.ok(
        device.height - device.insets.top - tabBarHeight > 180,
        `${label}: remaining vertical content viewport must stay > 180px`,
      );

      if (device.platform === 'ios') {
        const floating = resolveIosFloatingTabBarMetrics({
          availableWidth: safeWidth,
          safeAreaBottom: device.insets.bottom,
          isLandscape,
          viewportHeight: device.height,
          fontScale,
        });
        assert.ok(floating.pillWidth > 0, `${label}: pillWidth must be positive`);
        assert.ok(
          floating.pillWidth + floating.horizontalMargin * 2 <= safeWidth + 0.01,
          `${label}: iOS floating tab bar pill overflows safeWidth (${floating.pillWidth + floating.horizontalMargin * 2} > ${safeWidth})`,
        );
        assert.ok(floating.pillHeight >= 48, `${label}: pillHeight too short (${floating.pillHeight})`);
        assert.ok(floating.bottomOffset >= 8, `${label}: bottomOffset clipped (${floating.bottomOffset})`);
      } else {
        assert.ok(
          tabBarLayout.paddingBottom >= device.insets.bottom,
          `${label}: Android tab bar paddingBottom (${tabBarLayout.paddingBottom}) must clear nav bar inset (${device.insets.bottom})`,
        );
      }

      // 2. Quotes Card Layout geometry (zero overlap & positive columns)
      const quoteLayout = resolveQuoteCardLayout(safeWidth, fontScale);
      assert.ok(quoteLayout.contentWidth > 0, `${label}: quote contentWidth must be positive`);
      assert.ok(quoteLayout.priceColumnWidth > 0, `${label}: quote priceColumnWidth must be positive`);
      if (quoteLayout.stacked) {
        const stackedUsedWidth = quoteLayout.priceColumnWidth * 2 + quoteLayout.priceGap;
        assert.ok(
          stackedUsedWidth <= quoteLayout.contentWidth + 0.01,
          `${label}: stacked quote price columns overflow contentWidth (${stackedUsedWidth} > ${quoteLayout.contentWidth})`,
        );
      } else {
        const minSymbolWidth = 100 * Math.max(1, fontScale);
        const inlineUsedWidth =
          minSymbolWidth + quoteLayout.priceColumnWidth * 2 + quoteLayout.columnGap + quoteLayout.priceGap;
        assert.ok(
          inlineUsedWidth <= quoteLayout.contentWidth + 0.01,
          `${label}: inline quote row overflows contentWidth (${inlineUsedWidth} > ${quoteLayout.contentWidth})`,
        );
      }

      // 3. Bar Replay Dock & Trading Sheet geometry
      const dockedOffset = resolveReplayBottomInsetOffset({
        isChartExpanded: false,
        isMenubarHidden: false,
        safeAreaBottom: device.insets.bottom,
        platform: device.platform,
      });
      assert.equal(dockedOffset, 0, `${label}: docked replay bar above visible menubar must not double-add bottom inset`);

      const fullscreenOffset = resolveReplayBottomInsetOffset({
        isChartExpanded: true,
        isMenubarHidden: true,
        safeAreaBottom: device.insets.bottom,
        platform: device.platform,
      });
      assert.equal(
        fullscreenOffset,
        device.insets.bottom,
        `${label}: fullscreen replay bar must clear safeAreaBottom (${device.insets.bottom})`,
      );

      const solidDockHeight = computeReplaySolidDockHeight({
        toolbarCollapsed: false,
        tradingEnabled: true,
        bottomInsetOffset: fullscreenOffset,
        platform: device.platform,
      });
      assert.ok(
        solidDockHeight > 0 && solidDockHeight < device.height - device.insets.top - 120,
        `${label}: replay dock height (${solidDockHeight}) must leave chart space visible`,
      );

      const sheetHeights = resolveReplayTradingSheetHeights(device.height, device.platform);
      assert.ok(
        sheetHeights.expandedMaxHeight > 0 && sheetHeights.expandedMaxHeight < device.height - 60,
        `${label}: replay sheet expandedMaxHeight (${sheetHeights.expandedMaxHeight}) clips viewport`,
      );
      assert.ok(
        sheetHeights.listScrollMaxHeight >= 76,
        `${label}: replay sheet scrollable body (${sheetHeights.listScrollMaxHeight}) collapsed`,
      );

      // 4. ActionSheet bottom inset & detent geometry
      const sheetBottomInset = resolveActionSheetBottomInset(
        device.insets.bottom,
        device.platform,
        device.height,
      );
      assert.ok(
        sheetBottomInset >= Math.max(12, device.insets.bottom),
        `${label}: ActionSheet bottom inset (${sheetBottomInset}) must clear safeAreaBottom (${device.insets.bottom})`,
      );

      // Transient Android IME-leaked inset (>20% viewport) must be rejected cleanly.
      if (device.platform === 'android') {
        const imeLeakedInset = resolveActionSheetBottomInset(
          Math.round(device.height * 0.35),
          'android',
          device.height,
        );
        assert.equal(
          imeLeakedInset,
          12,
          `${label}: transient IME-leaked Android bottom inset must fall back to 12px`,
        );
      }

      for (const detent of ['auto', 'adaptive', 'large'] as const) {
        const floor = resolveActionSheetFloor({
          detent,
          searchable: detent === 'adaptive',
          availableWindowHeight: device.height - device.insets.top,
        });
        assert.ok(
          floor >= 0 && floor <= device.height - device.insets.top,
          `${label}: ActionSheet ${detent} floor (${floor}) must fit within usable height`,
        );
      }

      const openHeight = resolveActionSheetOpenMeasuredHeight({
        previousHeight: device.height + 120,
        instantOpen: true,
        screenHeight: device.height,
        windowHeight: device.height,
        platform: device.platform,
      });
      assert.equal(
        openHeight,
        device.height,
        `${label}: ActionSheet open height must never exceed current viewport height`,
      );

      // 5. Login keyboard avoidance geometry
      const simulatedKeyboardHeight = Math.round(device.height * (isLandscape ? 0.44 : 0.34));
      const visibleKbHeight = resolveLoginIosVisibleKeyboardHeight(
        {
          height: simulatedKeyboardHeight,
          width: device.width,
          screenY: device.height - simulatedKeyboardHeight,
        },
        device.height,
        device.width,
      );
      assert.equal(visibleKbHeight, simulatedKeyboardHeight, `${label}: docked keyboard height mismatch`);

      const kbContainerPad = resolveLoginIosKeyboardContainerPadding(
        visibleKbHeight,
        device.insets.bottom,
      );
      assert.equal(
        kbContainerPad,
        Math.max(0, Math.round(visibleKbHeight - device.insets.bottom)),
        `${label}: keyboard container padding must not double-count bottom inset`,
      );

      const visibleViewportAboveKb = Math.max(120, device.height - device.insets.top - 56 - visibleKbHeight);
      const contentHeight = 640;
      const scrollY = resolveLoginKeyboardScrollOffset({
        fieldTop: 280,
        fieldHeight: 74,
        actionBottom: 460,
        viewportHeight: visibleViewportAboveKb,
        contentHeight,
      });
      const maxScrollableY = Math.max(0, contentHeight - visibleViewportAboveKb);
      assert.ok(
        Number.isFinite(scrollY) && scrollY >= 0 && scrollY <= maxScrollableY,
        `${label}: login scroll offset (${scrollY}) out of bounds [0, ${maxScrollableY}]`,
      );
    }
  }
});
