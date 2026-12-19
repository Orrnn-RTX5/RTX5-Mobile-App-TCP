// =============================================================================
// FILE: tests/ui/allRoutesWiringAndNavContract.test.ts
//
// PURPOSE:
//   Layer 2 route completeness, navigation wiring, indicator lock integrity,
//   and cross-platform (Android + iOS) tab shell & deep-link contract suite:
//     1. Dynamically discovers EVERY route/layout/intent file under `app/`
//        (all 58 files), parses each with TypeScript AST (0 syntax errors),
//        verifies default exports and resolves every local relative import.
//     2. Verifies root `<Stack.Screen>` completeness in `app/_layout.tsx`
//        with ZERO duplicate entries and ZERO orphan entries (e.g. deleted
//        routes like `quotes/details`), plus Android/iOS Stack presentation
//        safety.
//     3. Explicitly validates all 15 previously zero-coverage / route-only
//        routes and verifies their target screen implementations export the
//        exact bound React components.
//     4. Verifies Indicator Lock Integrity (`INDICATORS_AVAILABLE === false`),
//        confirming all 4 indicator routes render the non-destructive locked
//        banner & guard mutations while 100% of underlying indicator UI code
//        remains preserved.
//     5. Verifies the 5-tab shell (`app/(tabs)/_layout.tsx`) across Android
//        (`FastTabNavigator`) and iOS (`IosNativeLiquidGlassTabs` +
//        `IosLiquidGlassTabBar`), plus runtime verification of `app/index.tsx`
//        and `app/+native-intent.ts` cold-boot / deep-link routing.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { redirectSystemPath } from '../../app/+native-intent';
import {
  INDICATORS_AVAILABLE,
  INDICATORS_LOCKED_MESSAGE,
  INDICATORS_LOCKED_TITLE,
} from '../../src/config/indicatorAvailability';

const ROOT_DIR = process.cwd();

function readSource(relativePath: string): string {
  return readFileSync(resolve(ROOT_DIR, relativePath), 'utf8').replace(/\r\n/g, '\n');
}

function collectFilesRecursively(dirRelative: string): string[] {
  const results: string[] = [];
  const walk = (absDir: string) => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (entry.isFile()) {
        results.push(relative(ROOT_DIR, absPath).replace(/\\/g, '/'));
      }
    }
  };
  walk(resolve(ROOT_DIR, dirRelative));
  return results.sort();
}

function parseTsSourceFile(relativePath: string): {
  sourceText: string;
  sourceFile: ts.SourceFile;
  parseDiagnostics: readonly ts.Diagnostic[];
} {
  const sourceText = readSource(relativePath);
  const scriptKind = relativePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    relativePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const internalDiagnostics =
    (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] })
      .parseDiagnostics ?? [];
  return { sourceText, sourceFile, parseDiagnostics: internalDiagnostics };
}

function resolveRelativeModuleFile(fromRelativeFile: string, specifier: string): string | null {
  const baseAbs = resolve(dirname(resolve(ROOT_DIR, fromRelativeFile)), specifier);
  const candidates = [
    baseAbs,
    `${baseAbs}.ts`,
    `${baseAbs}.tsx`,
    `${baseAbs}.native.ts`,
    `${baseAbs}.native.tsx`,
    `${baseAbs}.web.ts`,
    `${baseAbs}.web.tsx`,
    `${baseAbs}.js`,
    join(baseAbs, 'index.ts'),
    join(baseAbs, 'index.tsx'),
    join(baseAbs, 'index.native.ts'),
    join(baseAbs, 'index.native.tsx'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return relative(ROOT_DIR, candidate).replace(/\\/g, '/');
    }
  }
  return null;
}

function fileHasDefaultExport(sourceFile: ts.SourceFile): boolean {
  for (const statement of sourceFile.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      return true;
    }
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.DefaultKeyword)
    ) {
      return true;
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause) &&
      statement.exportClause.elements.some((el) => el.name.text === 'default')
    ) {
      return true;
    }
  }
  return false;
}

function fileExportsSymbol(sourceFile: ts.SourceFile, symbolName: string): boolean {
  for (const statement of sourceFile.statements) {
    const hasExportModifier = Boolean(
      ts.canHaveModifiers(statement) &&
        ts.getModifiers(statement)?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword),
    );

    if (hasExportModifier && ts.isFunctionDeclaration(statement) && statement.name?.text === symbolName) {
      return true;
    }
    if (hasExportModifier && ts.isClassDeclaration(statement) && statement.name?.text === symbolName) {
      return true;
    }
    if (hasExportModifier && ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === symbolName) {
          return true;
        }
      }
    }
    if (
      ts.isExportDeclaration(statement) &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const spec of statement.exportClause.elements) {
        if (spec.name.text === symbolName) {
          return true;
        }
      }
    }
  }
  return false;
}

function extractRelativeSpecifiers(sourceFile: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const spec = node.moduleSpecifier.text;
      if (spec.startsWith('.')) {
        specifiers.push(spec);
      }
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const spec = node.arguments[0].text;
      if (spec.startsWith('.')) {
        specifiers.push(spec);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

function extractStackScreenNames(layoutPath: string): string[] {
  const { sourceFile } = parseTsSourceFile(layoutPath);
  const names: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      if (node.tagName.getText(sourceFile) === 'Stack.Screen') {
        for (const attr of node.attributes.properties) {
          if (
            ts.isJsxAttribute(attr) &&
            ts.isIdentifier(attr.name) &&
            attr.name.text === 'name' &&
            attr.initializer
          ) {
            if (ts.isStringLiteral(attr.initializer)) {
              names.push(attr.initializer.text);
            } else if (
              ts.isJsxExpression(attr.initializer) &&
              attr.initializer.expression &&
              ts.isStringLiteral(attr.initializer.expression)
            ) {
              names.push(attr.initializer.expression.text);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return names;
}

// =============================================================================
// 1. Dynamic Discovery of ALL 58 Route / Layout / Intent Files under `app/`
// =============================================================================

test('Dynamic app/ route discovery: all 58 route files parse cleanly, export default components, and have zero broken local imports', () => {
  const allAppFiles = collectFilesRecursively('app');
  assert.ok(
    allAppFiles.length >= 58,
    `Expected at least 58 route/layout/intent files under app/, found ${allAppFiles.length}`,
  );

  const syntaxErrors: string[] = [];
  const missingDefaultExports: string[] = [];
  const brokenImports: string[] = [];

  for (const file of allAppFiles) {
    assert.match(file, /\.(ts|tsx)$/, `Unexpected non-TS file under app/: ${file}`);
    const { sourceFile, parseDiagnostics } = parseTsSourceFile(file);

    if (parseDiagnostics.length > 0) {
      syntaxErrors.push(`${file}: ${parseDiagnostics.length} syntax diagnostic(s)`);
    }

    if (file !== 'app/+native-intent.ts' && !fileHasDefaultExport(sourceFile)) {
      missingDefaultExports.push(file);
    }

    for (const specifier of extractRelativeSpecifiers(sourceFile)) {
      const resolved = resolveRelativeModuleFile(file, specifier);
      if (!resolved) {
        brokenImports.push(`${file} -> ${specifier}`);
      }
    }
  }

  assert.deepEqual(syntaxErrors, [], `Route syntax errors: ${syntaxErrors.join(', ')}`);
  assert.deepEqual(
    missingDefaultExports,
    [],
    `Route files missing default React export: ${missingDefaultExports.join(', ')}`,
  );
  assert.deepEqual(
    brokenImports,
    [],
    `Route files with broken relative imports: ${brokenImports.join(', ')}`,
  );
});

// =============================================================================
// 2. Root `<Stack.Screen>` Completeness & Zero Orphan Entries (`app/_layout.tsx`)
// =============================================================================

test('Root Stack wiring: every screen route is declared in app/_layout.tsx with zero duplicates, zero orphans, and safe Android/iOS Stack options', () => {
  const allAppFiles = collectFilesRecursively('app');
  const declaredStackScreens = extractStackScreenNames('app/_layout.tsx');

  // No duplicate <Stack.Screen name="..."> registrations.
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const name of declaredStackScreens) {
    if (seen.has(name)) {
      duplicates.push(name);
    }
    seen.add(name);
  }
  assert.deepEqual(duplicates, [], `Duplicate <Stack.Screen> entries: ${duplicates.join(', ')}`);

  // Derive every non-tab, non-layout, non-+native-intent route from `app/`.
  const diskStackRoutes = allAppFiles
    .filter(
      (file) =>
        file !== 'app/_layout.tsx' &&
        file !== 'app/+native-intent.ts' &&
        !file.startsWith('app/(tabs)/'),
    )
    .map((file) => file.replace(/^app\//, '').replace(/\.(tsx|ts)$/, ''));

  const diskRouteSet = new Set(diskStackRoutes);

  // Zero orphan <Stack.Screen> declarations (every entry except '(tabs)' must map to a file on disk).
  const orphanStackScreens = declaredStackScreens.filter(
    (name) => name !== '(tabs)' && !diskRouteSet.has(name),
  );
  assert.deepEqual(
    orphanStackScreens,
    [],
    `Orphan <Stack.Screen> entries pointing to deleted/missing routes: ${orphanStackScreens.join(', ')}`,
  );
  assert.ok(
    !seen.has('quotes/details'),
    'Deleted legacy route quotes/details must never reappear in app/_layout.tsx',
  );
  assert.ok(seen.has('(tabs)'), 'Main (tabs) navigator must be declared in app/_layout.tsx');
  assert.ok(seen.has('index'), 'Root index route must be declared in app/_layout.tsx');

  // Every non-tab screen route on disk must be declared in <Stack.Screen>.
  // `contest-login` is currently a redirect-only alias (`<Redirect href="/login" />`)
  // relying on Expo Router auto-registration; verify it stays strictly redirect-only if
  // undeclared, and reject ANY other undeclared route immediately.
  const undeclaredRoutes = diskStackRoutes.filter((route) => !seen.has(route));
  const unexpectedUndeclared = undeclaredRoutes.filter((route) => route !== 'contest-login');
  assert.deepEqual(
    unexpectedUndeclared,
    [],
    `Routes under app/ missing <Stack.Screen> in app/_layout.tsx: ${unexpectedUndeclared.join(', ')}`,
  );
  if (undeclaredRoutes.includes('contest-login')) {
    const contestSrc = readSource('app/contest-login.tsx');
    assert.match(
      contestSrc,
      /return\s*<Redirect\s+href=["']\/login["']\s*\/>/,
      'Auto-registered contest-login alias must remain a pure <Redirect href="/login" />',
    );
  }

  // Verify cross-platform root Stack presentation safety in app/_layout.tsx:
  // - iOS: native UIKit `card` + `ios_from_right` + `formSheet` with `fullScreenGestureEnabled: false`
  // - Android: `containedTransparentModal` so `(tabs)` and warm Chart WebView remain attached underneath
  const layoutSource = readSource('app/_layout.tsx');
  assert.match(layoutSource, /animation:\s*isIosNativeStack\s*\?\s*\('ios_from_right' as const\)\s*:\s*\('default' as const\)/);
  assert.match(layoutSource, /presentation:\s*isIosNativeStack\s*\?\s*\('card' as const\)\s*:\s*\('containedTransparentModal' as const\)/);
  assert.match(layoutSource, /fullScreenGestureEnabled:\s*false/);
  assert.match(layoutSource, /presentation:\s*'formSheet' as const/);
  assert.match(layoutSource, /enableFreeze\(true\)/);
  assert.match(layoutSource, /<Stack\.Screen name='\(tabs\)' options=\{TABS_SCREEN_OPTIONS\} \/>/);
});

// =============================================================================
// 3. Explicit Contract Validation of All 15 Previously Zero-Coverage Routes
// =============================================================================

test('All 15 previously zero-coverage / route-only routes bind cleanly to valid screen implementations', () => {
  // 1) Redirect route: app/contest-login.tsx
  const contestLoginSource = readSource('app/contest-login.tsx');
  const contestParsed = parseTsSourceFile('app/contest-login.tsx');
  assert.equal(contestParsed.parseDiagnostics.length, 0);
  assert.equal(fileHasDefaultExport(contestParsed.sourceFile), true);
  assert.match(contestLoginSource, /import\s*\{\s*Redirect\s*\}\s*from\s*['"]expo-router['"]/);
  assert.match(contestLoginSource, /<Redirect\s+href=["']\/login["']\s*\/>/);

  // 2) All 14 screen-bound routes and their target component files & exported names.
  const routeBindings: ReadonlyArray<{
    routeFile: string;
    expectedImportSymbol: string;
    expectedTargetFile: string;
  }> = [
    {
      routeFile: 'app/chart/analytics.tsx',
      expectedImportSymbol: 'ChartAnalyticsScreen',
      expectedTargetFile: 'src/features/chart/ChartAnalyticsScreen.tsx',
    },
    {
      routeFile: 'app/chart/colors.tsx',
      expectedImportSymbol: 'ChartColorsScreen',
      expectedTargetFile: 'src/features/chart/ChartColorsScreen.tsx',
    },
    {
      routeFile: 'app/chart/indicator-level.tsx',
      expectedImportSymbol: 'IndicatorLevelScreen',
      expectedTargetFile: 'src/features/chart/IndicatorLevelScreen.tsx',
    },
    {
      routeFile: 'app/chart/indicator-line-style.tsx',
      expectedImportSymbol: 'IndicatorLineStyleScreen',
      expectedTargetFile: 'src/features/chart/IndicatorLineStyleScreen.tsx',
    },
    {
      routeFile: 'app/chart/objects.tsx',
      expectedImportSymbol: 'ObjectsScreen',
      expectedTargetFile: 'src/features/chart/ObjectsScreen/index.ts',
    },
    {
      routeFile: 'app/chart/settings.tsx',
      expectedImportSymbol: 'ChartSettingsScreen',
      expectedTargetFile: 'src/features/chart/ChartSettingsScreen.tsx',
    },
    {
      routeFile: 'app/chart/alerts.tsx',
      expectedImportSymbol: 'PriceAlertsScreen',
      expectedTargetFile: 'src/features/chart/PriceAlertsScreen/index.ts',
    },
    {
      routeFile: 'app/settings/charts.tsx',
      expectedImportSymbol: 'ChartPropertiesScreen',
      expectedTargetFile: 'src/features/settings/ChartPropertiesScreen.tsx',
    },
    {
      routeFile: 'app/settings/security.tsx',
      expectedImportSymbol: 'SecuritySettingsScreen',
      expectedTargetFile: 'src/features/settings/SecuritySettingsScreen.tsx',
    },
    {
      routeFile: 'app/settings/interface.tsx',
      expectedImportSymbol: 'InterfaceScreen',
      expectedTargetFile: 'src/features/settings/InterfaceScreen.tsx',
    },
    {
      routeFile: 'app/trade/bulk.tsx',
      expectedImportSymbol: 'BulkOperationScreen',
      expectedTargetFile: 'src/features/trade/BulkOperationScreen.tsx',
    },
    {
      routeFile: 'app/trade/close-by.tsx',
      expectedImportSymbol: 'CloseByScreen',
      expectedTargetFile: 'src/features/trade/CloseByScreen.tsx',
    },
    {
      routeFile: 'app/trade/one-click-terms.tsx',
      expectedImportSymbol: 'OneClickTermsScreen',
      expectedTargetFile: 'src/features/trade/OneClickTermsScreen.tsx',
    },
    {
      routeFile: 'app/mail.tsx',
      expectedImportSymbol: 'MailboxScreen',
      expectedTargetFile: 'src/features/mail/MailboxScreen.tsx',
    },
  ];

  assert.equal(routeBindings.length, 14, 'Expected 14 screen-bound routes + contest-login = 15 routes');

  for (const { routeFile, expectedImportSymbol, expectedTargetFile } of routeBindings) {
    assert.ok(existsSync(resolve(ROOT_DIR, routeFile)), `Missing route file ${routeFile}`);
    const { sourceText, sourceFile, parseDiagnostics } = parseTsSourceFile(routeFile);
    assert.equal(parseDiagnostics.length, 0, `${routeFile} has syntax errors`);
    assert.equal(fileHasDefaultExport(sourceFile), true, `${routeFile} must export a default component`);
    assert.ok(
      sourceText.includes(expectedImportSymbol),
      `${routeFile} must bind ${expectedImportSymbol}`,
    );

    // Resolve the local import specifier in the route file and confirm it reaches the target screen module.
    const resolvedTargets = extractRelativeSpecifiers(sourceFile).map((spec) =>
      resolveRelativeModuleFile(routeFile, spec),
    );
    assert.ok(
      resolvedTargets.includes(expectedTargetFile),
      `${routeFile} expected to import ${expectedTargetFile}, resolved: ${resolvedTargets.join(', ')}`,
    );

    const targetParsed = parseTsSourceFile(expectedTargetFile);
    assert.equal(targetParsed.parseDiagnostics.length, 0, `${expectedTargetFile} has syntax errors`);
    assert.equal(
      fileExportsSymbol(targetParsed.sourceFile, expectedImportSymbol),
      true,
      `${expectedTargetFile} must export ${expectedImportSymbol}`,
    );
  }

  // Close-by route keeps header title explicitly centered on native stack headers.
  assert.match(
    readSource('app/trade/close-by.tsx'),
    /<Stack\.Screen\s+options=\{\{\s*headerTitleAlign:\s*'center'\s*\}\}\s*\/>/,
  );
});

// =============================================================================
// 4. Indicator Lock Integrity (Non-Destructive Lock + 100% Preserved UI Code)
// =============================================================================

test('Indicator Lock Integrity: INDICATORS_AVAILABLE === false locks all 4 indicator routes while preserving 100% of underlying indicator UI', () => {
  // 1. Runtime flag verification.
  assert.strictEqual(INDICATORS_AVAILABLE, false, 'Technical indicators must remain locked');
  assert.ok(INDICATORS_LOCKED_TITLE.trim().length > 0, 'Locked banner title must be non-empty');
  assert.ok(INDICATORS_LOCKED_MESSAGE.trim().length > 0, 'Locked banner message must be non-empty');

  // 2. All 4 indicator route wrappers exist and bind their indicator screens.
  const indicatorRoutes = [
    ['app/chart/indicators.tsx', 'IndicatorsScreen'],
    ['app/chart/indicator-config.tsx', 'IndicatorConfigScreen'],
    ['app/chart/indicator-level.tsx', 'IndicatorLevelScreen'],
    ['app/chart/indicator-line-style.tsx', 'IndicatorLineStyleScreen'],
  ] as const;

  for (const [routePath, symbol] of indicatorRoutes) {
    const src = readSource(routePath);
    assert.ok(src.includes(symbol), `${routePath} must render ${symbol}`);
  }

  // 3. All 4 indicator screens enforce the lock guard AND render the locked banner non-destructively.
  const indicatorScreens = [
    'src/features/chart/IndicatorsScreen.tsx',
    'src/features/chart/IndicatorConfigScreen/IndicatorConfigScreen.tsx',
    'src/features/chart/IndicatorLevelScreen.tsx',
    'src/features/chart/IndicatorLineStyleScreen.tsx',
  ] as const;

  for (const screenPath of indicatorScreens) {
    const src = readSource(screenPath);
    assert.match(src, /import\s*\{[\s\S]*INDICATORS_AVAILABLE[\s\S]*\}\s*from\s*['"][^'"]*config\/indicatorAvailability['"]/, `${screenPath} must import INDICATORS_AVAILABLE`);
    assert.match(src, /if\s*\(!INDICATORS_AVAILABLE\)\s*return;/, `${screenPath} must defensively guard mutation handlers when locked`);
    assert.match(src, /INDICATORS_LOCKED_TITLE/, `${screenPath} must display INDICATORS_LOCKED_TITLE`);
    assert.match(src, /INDICATORS_LOCKED_MESSAGE/, `${screenPath} must display INDICATORS_LOCKED_MESSAGE`);
    assert.match(src, /!INDICATORS_AVAILABLE\s*\?/, `${screenPath} must conditionally render locked state based on INDICATORS_AVAILABLE`);
  }

  // 4. All 4 indicator categories remain intact in IndicatorsScreen.tsx.
  const indicatorsListSrc = readSource('src/features/chart/IndicatorsScreen.tsx');
  for (const sectionTitle of ['Trend', 'Oscillators', 'Volumes', 'Bill Williams']) {
    assert.match(
      indicatorsListSrc,
      new RegExp(`title:\\s*'${sectionTitle}'`),
      `IndicatorsScreen must preserve the ${sectionTitle} category`,
    );
  }

  // 5. 100% of underlying indicator editor code remains intact and parseable.
  const configBody = parseTsSourceFile('src/features/chart/IndicatorConfigScreen/ConfigBody.tsx');
  assert.equal(configBody.parseDiagnostics.length, 0);
  assert.equal(fileExportsSymbol(configBody.sourceFile, 'ConfigBody'), true);
  assert.match(configBody.sourceText, /OVERLAY_MODAL_PROPS/);
  assert.match(configBody.sourceText, /useIndicatorEditState/);
  assert.match(configBody.sourceText, /ActionSheet/);

  const primitives = parseTsSourceFile('src/features/chart/components/IndicatorConfigPrimitives.tsx');
  assert.equal(primitives.parseDiagnostics.length, 0);
  for (const exported of [
    'LinePreview',
    'SectionHeader',
    'Card',
    'Separator',
    'Row',
    'MT5_COLOR_PALETTE',
  ]) {
    assert.equal(
      fileExportsSymbol(primitives.sourceFile, exported),
      true,
      `IndicatorConfigPrimitives.tsx must preserve export ${exported}`,
    );
  }

  const registry = parseTsSourceFile('src/features/chart/indicatorRegistry/index.ts');
  assert.equal(registry.parseDiagnostics.length, 0);
  for (const exported of [
    'INDICATOR_REGISTRY',
    'INDICATOR_ID_BY_NAME',
    'getIndicatorMeta',
    'buildDefaultValues',
    'LINE_STYLE_OPTIONS',
  ]) {
    assert.equal(
      fileExportsSymbol(registry.sourceFile, exported),
      true,
      `indicatorRegistry/index.ts must preserve export ${exported}`,
    );
  }

  const editState = parseTsSourceFile('src/features/chart/indicatorEditState.ts');
  assert.equal(editState.parseDiagnostics.length, 0);
  assert.equal(fileExportsSymbol(editState.sourceFile, 'useIndicatorEditState'), true);
});

// =============================================================================
// 5. 5-Tab Shell (Android & iOS) + Initial Launch & Deep-Link Safety
// =============================================================================

test('5-Tab shell wires quotes/chart/trade/history/settings across Android (FastTabNavigator) and iOS (IosNativeLiquidGlassTabs & IosLiquidGlassTabBar)', () => {
  const expectedTabs = ['quotes', 'chart', 'trade', 'history', 'settings'] as const;

  // All 5 tab route files exist under app/(tabs)/ and export default React components.
  for (const tabName of expectedTabs) {
    const tabFile = `app/(tabs)/${tabName}.tsx`;
    assert.ok(existsSync(resolve(ROOT_DIR, tabFile)), `Missing tab route ${tabFile}`);
    const parsed = parseTsSourceFile(tabFile);
    assert.equal(parsed.parseDiagnostics.length, 0, `${tabFile} has syntax errors`);
    assert.equal(fileHasDefaultExport(parsed.sourceFile), true, `${tabFile} must export default`);
  }

  // app/(tabs)/_layout.tsx wires FastTabNavigator (Android + iOS fallback) and IosNativeLiquidGlassTabs (iOS 16.4-26+).
  const tabsLayout = readSource('app/(tabs)/_layout.tsx');
  assert.match(tabsLayout, /import\s*\{\s*FastTabs as Tabs\s*\}\s*from\s*'\.\.\/\.\.\/src\/ui\/navigation\/FastTabNavigator'/);
  assert.match(tabsLayout, /import\s*\{\s*IosNativeLiquidGlassTabs\s*\}\s*from\s*'\.\.\/\.\.\/src\/ui\/navigation\/IosNativeLiquidGlassTabs'/);
  assert.match(tabsLayout, /if\s*\(Platform\.OS === 'ios' && iosNativeTabsRuntime\)\s*\{\s*return\s*\(\s*<IosNativeLiquidGlassTabs/);
  assert.match(tabsLayout, /const shouldLazyMountTab = Platform\.OS === 'android';/);

  for (const tabName of expectedTabs) {
    assert.match(
      tabsLayout,
      new RegExp(`<Tabs\\.Screen\\s+name=['"]${tabName}['"]`),
      `app/(tabs)/_layout.tsx must declare <Tabs.Screen name='${tabName}' />`,
    );
  }

  // Native iOS UITabBarController wrapper wires all 5 <NativeTabs.Trigger> tabs.
  const iosNativeTabs = readSource('src/ui/navigation/IosNativeLiquidGlassTabs.tsx');
  for (const tabName of expectedTabs) {
    assert.match(
      iosNativeTabs,
      new RegExp(`<NativeTabs\\.Trigger\\s+name=["']${tabName}["']`),
      `IosNativeLiquidGlassTabs must wire <NativeTabs.Trigger name="${tabName}">`,
    );
  }

  // FastTabNavigator wires IosLiquidGlassTabBar on iOS and FastAndroidBottomTabBar on Android.
  const fastTabNav = readSource('src/ui/navigation/FastTabNavigator.tsx');
  assert.match(fastTabNav, /import\s*\{\s*IosLiquidGlassTabBar\s*\}\s*from\s*'\.\/IosLiquidGlassTabBar'/);
  assert.match(fastTabNav, /if\s*\(Platform\.OS === 'ios'\)\s*\{\s*return\s*\(\s*<IosLiquidGlassTabBar/);
  assert.match(fastTabNav, /function FastAndroidBottomTabBar/);
});

test('Initial launch (app/index.tsx) and native deep-link intent (app/+native-intent.ts) redirect root cold boots to /quotes while preserving deep links', () => {
  // app/index.tsx redirects "/" -> "/quotes".
  const indexSrc = readSource('app/index.tsx');
  assert.match(indexSrc, /import\s*\{\s*Redirect\s*\}\s*from\s*['"]expo-router['"]/);
  assert.match(indexSrc, /return\s*<Redirect\s+href=['"]\/quotes['"]\s*\/>/);

  // Direct runtime verification of redirectSystemPath in app/+native-intent.ts.
  const coldBootRootUrls = [
    '',
    '   ',
    '/',
    '/index',
    'rtx5://',
    'rtx5:///',
    'exp://127.0.0.1:8081',
    'exp://192.168.1.42:8081/',
    'exp://192.168.1.42:8081/--/',
    'exps://u.expo.dev',
    'exps://u.expo.dev/',
    'exps://u.expo.dev/--/',
  ];
  for (const url of coldBootRootUrls) {
    assert.equal(
      redirectSystemPath({ path: url, initial: true }),
      '/quotes',
      `Cold-boot root URL "${url}" must redirect directly to /quotes`,
    );
  }

  // Deep links on cold boot must pass through untouched.
  const deepLinks = [
    '/chart',
    '/trade/order-ticket',
    '/chart/alerts',
    '/settings/security',
    'rtx5:///chart',
    'rtx5:///trade/modify-position?id=123',
    'exp://127.0.0.1:8081/--/trade/order-ticket',
  ];
  for (const url of deepLinks) {
    assert.equal(
      redirectSystemPath({ path: url, initial: true }),
      url,
      `Initial deep link "${url}" must pass through untouched`,
    );
  }

  // Non-initial runtime links must never be hijacked to /quotes.
  for (const url of ['/', '/index', '/chart', 'rtx5:///']) {
    assert.equal(
      redirectSystemPath({ path: url, initial: false }),
      url,
      `Non-initial URL "${url}" must pass through untouched`,
    );
  }
});
