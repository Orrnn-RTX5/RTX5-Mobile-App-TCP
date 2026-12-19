// =============================================================================
// FILE: tests/ui/pressableAndTouchContract.test.ts
//
// Whole-app TypeScript AST contract guarding touch responsiveness, pressable
// consistency, instant header back-button activation, and vertical ScrollView /
// FlatList / SectionList touch-handling parity across Android and iOS.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const PROJECT_ROOT = process.cwd();
const UI_ROOTS = ['app', 'src/ui', 'src/components', 'src/features'] as const;

const LEGACY_TOUCHABLE_NAMES = new Set([
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
]);

// Explicitly documented architectural exceptions that MUST import raw RN `Pressable`:
// - FastPressable.tsx: shared touch-latency wrapper over RN Pressable.
// - ErrorBoundary.tsx, OtaUpdateModal.tsx & OtaSafeRecoveryScreen.tsx: anti-brick recovery UI
//   that must remain tappable even if app-level gesture / interaction lifecycle state is wedged.
const RAW_RN_PRESSABLE_ALLOWLIST = new Set([
  'src/ui/components/FastPressable.tsx',
  'src/ui/components/ErrorBoundary.tsx',
  'src/ui/components/OtaUpdateModal.tsx',
  'src/ui/components/OtaSafeRecoveryScreen.tsx',
]);

const ANTI_BRICK_OTA_FILES = [
  'src/ui/components/ErrorBoundary.tsx',
  'src/ui/components/OtaUpdateModal.tsx',
  'src/ui/components/OtaSafeRecoveryScreen.tsx',
] as const;

const VERTICAL_SCROLL_TAGS = new Set([
  'ScrollView',
  'Animated.ScrollView',
  'FlatList',
  'Animated.FlatList',
  'SectionList',
]);

type UiFileEntry = {
  relPath: string;
  source: string;
  _sourceFile?: ts.SourceFile;
  getSourceFile(): ts.SourceFile;
};

let cachedUiFiles: UiFileEntry[] | null = null;

function collectUiTsxFiles(): UiFileEntry[] {
  if (cachedUiFiles) return cachedUiFiles;

  const collected: UiFileEntry[] = [];

  const walk = (absDir: string) => {
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        walk(absPath);
      } else if (
        entry.isFile() &&
        entry.name.endsWith('.tsx') &&
        !entry.name.endsWith('.test.tsx') &&
        !/(?:SettingsScreen_old|SettingsScreen_restore)\.tsx$/.test(entry.name) &&
        !/^(?:tmp_|old_)/.test(entry.name)
      ) {
        const relPath = relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
        const source = readFileSync(absPath, 'utf8');
        const item: UiFileEntry = {
          relPath,
          source,
          getSourceFile() {
            if (!this._sourceFile) {
              this._sourceFile = ts.createSourceFile(
                this.relPath,
                this.source,
                ts.ScriptTarget.Latest,
                true,
                ts.ScriptKind.TSX,
              );
            }
            return this._sourceFile;
          },
        };
        collected.push(item);
      }
    }
  };

  for (const root of UI_ROOTS) {
    walk(resolve(PROJECT_ROOT, root));
  }
  collected.sort((a, b) => a.relPath.localeCompare(b.relPath));
  cachedUiFiles = collected;
  return collected;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function getJsxAttributeMap(
  attrs: ts.JsxAttributes,
  sf: ts.SourceFile,
): Map<string, ts.JsxAttribute> {
  const map = new Map<string, ts.JsxAttribute>();
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop)) {
      map.set(prop.name.getText(sf), prop);
    }
  }
  return map;
}

function unwrapJsxExpression(
  initializer: ts.JsxAttributeValue | undefined,
): ts.Expression | true | null {
  if (!initializer) return true;
  if (ts.isStringLiteral(initializer)) return initializer;
  if (ts.isJsxExpression(initializer)) {
    return initializer.expression ?? null;
  }
  return null;
}

function isBooleanLiteralTrue(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpression(attr.initializer);
  return val === true || (val !== null && val.kind === ts.SyntaxKind.TrueKeyword);
}

function isBooleanLiteralFalse(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpression(attr.initializer);
  return val !== null && val !== true && val.kind === ts.SyntaxKind.FalseKeyword;
}

function isNumericZero(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpression(attr.initializer);
  return val !== null && val !== true && ts.isNumericLiteral(val) && Number(val.text) === 0;
}

function isStringValue(attr: ts.JsxAttribute | undefined, expected: string): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpression(attr.initializer);
  return (
    val !== null &&
    val !== true &&
    (ts.isStringLiteral(val) || ts.isNoSubstitutionTemplateLiteral(val)) &&
    val.text === expected
  );
}

function isPlatformIosEquality(expr: ts.Expression, sf: ts.SourceFile): boolean {
  if (ts.isParenthesizedExpression(expr)) {
    return isPlatformIosEquality(expr.expression, sf);
  }
  if (!ts.isBinaryExpression(expr)) return false;
  if (
    expr.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken &&
    expr.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsToken
  ) {
    return false;
  }
  const left = expr.left.getText(sf).trim();
  const right = expr.right.getText(sf).trim();
  return (
    (left === 'Platform.OS' && (right === "'ios'" || right === '"ios"')) ||
    (right === 'Platform.OS' && (left === "'ios'" || left === '"ios"'))
  );
}

test('whole-app scan covers all 300+ UI TSX files under app/, src/ui/, src/components/, src/features/', () => {
  const uiFiles = collectUiTsxFiles();
  assert.ok(
    uiFiles.length >= 300,
    `Expected at least 300 UI .tsx files across ${UI_ROOTS.join(', ')}, found ${uiFiles.length}`,
  );
});

test('zero legacy TouchableOpacity / TouchableHighlight / TouchableWithoutFeedback imports from react-native', () => {
  const violations: string[] = [];

  for (const file of collectUiTsxFiles()) {
    if (
      !file.source.includes('TouchableOpacity') &&
      !file.source.includes('TouchableHighlight') &&
      !file.source.includes('TouchableWithoutFeedback')
    ) {
      continue;
    }
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === 'react-native'
      ) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const spec of bindings.elements) {
            const importedName = spec.propertyName?.text ?? spec.name.text;
            if (LEGACY_TOUCHABLE_NAMES.has(importedName)) {
              violations.push(`${relPath}:${lineOf(sourceFile, spec)} imports legacy ${importedName}`);
            }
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
    `Found forbidden legacy react-native Touchable imports:\n${violations.join('\n')}`,
  );
});

test('zero raw react-native Pressable imports outside documented anti-brick allowlist, and anti-brick OTA Pressables enforce zero-delay touch hardening', () => {
  const unauthorizedImports: string[] = [];
  const otaHardeningViolations: string[] = [];
  const observedRawPressableFiles = new Set<string>();

  for (const file of collectUiTsxFiles()) {
    if (!/from\s*['"]react-native['"]/.test(file.source) || !/\bPressable\b/.test(file.source)) {
      continue;
    }
    // Fast pre-check: only parse files where `Pressable` appears inside an import block from react-native.
    if (!/import\s*\{[^}]*\bPressable\b[^}]*\}\s*from\s*['"]react-native['"]/.test(file.source)) {
      continue;
    }
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (
        ts.isImportDeclaration(node) &&
        ts.isStringLiteral(node.moduleSpecifier) &&
        node.moduleSpecifier.text === 'react-native'
      ) {
        const bindings = node.importClause?.namedBindings;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const spec of bindings.elements) {
            const importedName = spec.propertyName?.text ?? spec.name.text;
            if (importedName === 'Pressable') {
              observedRawPressableFiles.add(relPath);
              if (!RAW_RN_PRESSABLE_ALLOWLIST.has(relPath)) {
                unauthorizedImports.push(
                  `${relPath}:${lineOf(sourceFile, spec)} imports raw Pressable from react-native`,
                );
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.deepEqual(
    unauthorizedImports,
    [],
    `Raw react-native Pressable imports found outside allowlist:\n${unauthorizedImports.join('\n')}`,
  );

  // Confirm every allowlisted anti-brick file still exists and actually hardens every <Pressable>.
  for (const otaFile of ANTI_BRICK_OTA_FILES) {
    assert.ok(
      observedRawPressableFiles.has(otaFile),
      `Expected anti-brick file ${otaFile} to import RN Pressable`,
    );
    const parsed = collectUiTsxFiles().find((f) => f.relPath === otaFile);
    assert.ok(parsed, `Missing ${otaFile}`);
    const parsedSf = parsed.getSourceFile();

    let pressableCount = 0;
    const visit = (node: ts.Node) => {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(parsedSf) === 'Pressable'
      ) {
        pressableCount += 1;
        const attrs = getJsxAttributeMap(node.attributes, parsedSf);
        const loc = `${otaFile}:${lineOf(parsedSf, node)}`;
        if (!isNumericZero(attrs.get('unstable_pressDelay'))) {
          otaHardeningViolations.push(`${loc} <Pressable> must set unstable_pressDelay={0}`);
        }
        if (!attrs.has('pressRetentionOffset')) {
          otaHardeningViolations.push(`${loc} <Pressable> must set pressRetentionOffset`);
        }
        if (!attrs.has('hitSlop')) {
          otaHardeningViolations.push(`${loc} <Pressable> must set hitSlop`);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(parsedSf);

    assert.ok(
      pressableCount >= 2,
      `Expected at least 2 hardened <Pressable> buttons in ${otaFile}, found ${pressableCount}`,
    );
  }

  assert.deepEqual(
    otaHardeningViolations,
    [],
    `Anti-brick OTA Pressable hardening violations:\n${otaHardeningViolations.join('\n')}`,
  );
});

test('every visible arrow-back / header back button opts into instant press-in activation', () => {
  const violations: string[] = [];
  let backButtonsChecked = 0;

  // Verify shared IosSettingsStackBackButton itself enforces instant press-in + 0ms press delay.
  const iosBackButtonFile = collectUiTsxFiles().find(
    (f) => f.relPath === 'src/ui/components/IosSettingsStackBackButton.tsx',
  );
  assert.ok(iosBackButtonFile, 'IosSettingsStackBackButton.tsx must exist');
  const iosBackSf = iosBackButtonFile.getSourceFile();
  let iosBackButtonHasPressIn = false;
  const checkIosBack = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(iosBackSf) === 'FastPressable'
    ) {
      const attrs = getJsxAttributeMap(node.attributes, iosBackSf);
      if (isBooleanLiteralTrue(attrs.get('activateOnPressIn')) && isNumericZero(attrs.get('unstable_pressDelay'))) {
        iosBackButtonHasPressIn = true;
      }
    }
    ts.forEachChild(node, checkIosBack);
  };
  checkIosBack(iosBackSf);
  assert.ok(
    iosBackButtonHasPressIn,
    'IosSettingsStackBackButton.tsx must render FastPressable with activateOnPressIn and unstable_pressDelay={0}',
  );

  for (const file of collectUiTsxFiles()) {
    if (!file.source.includes('arrow-back')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const attrs = getJsxAttributeMap(node.attributes, sourceFile);
        const nameAttr = attrs.get('name');
        const nameText = nameAttr?.initializer?.getText(sourceFile) ?? '';
        const isArrowBackIcon =
          /['"]arrow-back(?:-outline|-sharp)?['"]/.test(nameText);

        if (isArrowBackIcon) {
          backButtonsChecked += 1;
          let parent: ts.Node | undefined = node.parent;
          let foundPressableAncestor = false;

          while (parent) {
            if (ts.isJsxElement(parent)) {
              const parentTag = parent.openingElement.tagName.getText(sourceFile);
              if (
                parentTag === 'Pressable' ||
                parentTag === 'FastPressable' ||
                parentTag === 'IosSettingsStackBackButton'
              ) {
                foundPressableAncestor = true;
                if (parentTag !== 'IosSettingsStackBackButton') {
                  const parentAttrs = getJsxAttributeMap(
                    parent.openingElement.attributes,
                    sourceFile,
                  );
                  const hasPressIn =
                    isBooleanLiteralTrue(parentAttrs.get('activateOnPressIn')) ||
                    isBooleanLiteralTrue(parentAttrs.get('activateOnTouchStart'));
                  if (!hasPressIn) {
                    violations.push(
                      `${relPath}:${lineOf(sourceFile, parent.openingElement)} <${parentTag}> wrapping arrow-back is missing activateOnPressIn / activateOnTouchStart`,
                    );
                  }
                }
                break;
              }
            }
            parent = parent.parent;
          }

          if (!foundPressableAncestor) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, node)} arrow-back icon is not enclosed in a Pressable / FastPressable / IosSettingsStackBackButton`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.ok(
    backButtonsChecked >= 40,
    `Expected at least 40 arrow-back buttons across the app, found ${backButtonsChecked}`,
  );
  assert.deepEqual(
    violations,
    [],
    `Header back buttons missing instant press-in activation:\n${violations.join('\n')}`,
  );
});

test('every vertical ScrollView / FlatList / SectionList specifies keyboardShouldPersistTaps and respects canCancelContentTouches on iOS & Android', () => {
  const violations: string[] = [];
  let verticalScrollablesChecked = 0;

  for (const file of collectUiTsxFiles()) {
    if (
      !file.source.includes('ScrollView') &&
      !file.source.includes('FlatList') &&
      !file.source.includes('SectionList')
    ) {
      continue;
    }
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sourceFile);
        if (VERTICAL_SCROLL_TAGS.has(tag)) {
          const attrs = getJsxAttributeMap(node.attributes, sourceFile);
          if (isBooleanLiteralTrue(attrs.get('horizontal'))) {
            return;
          }

          verticalScrollablesChecked += 1;
          const loc = `${relPath}:${lineOf(sourceFile, node)}`;

          // 1. Every vertical scrollable MUST set keyboardShouldPersistTaps="always" (or "handled").
          const persistAttr = attrs.get('keyboardShouldPersistTaps');
          if (!persistAttr) {
            violations.push(`${loc} <${tag}> is missing keyboardShouldPersistTaps`);
          } else if (
            !isStringValue(persistAttr, 'always') &&
            !isStringValue(persistAttr, 'handled')
          ) {
            violations.push(
              `${loc} <${tag}> uses unexpected keyboardShouldPersistTaps=${persistAttr.initializer?.getText(sourceFile)}`,
            );
          }

          // 2. Scrollable vertical containers MUST NEVER hardcode canCancelContentTouches={false}
          //    (doing so locks iOS vertical scroll whenever a gesture starts on a FastPressable row).
          const scrollDisabled = isBooleanLiteralFalse(attrs.get('scrollEnabled'));
          const cancelAttr = attrs.get('canCancelContentTouches');

          if (!scrollDisabled && isBooleanLiteralFalse(cancelAttr)) {
            violations.push(
              `${loc} scrollable <${tag}> must not set canCancelContentTouches={false} (locks iOS scroll over Pressables)`,
            );
          }

          // 3. Every vertical ScrollView MUST explicitly declare canCancelContentTouches
          //    (Platform.OS === 'ios', true, or false only when scrollEnabled={false}).
          if (tag === 'ScrollView' || tag === 'Animated.ScrollView') {
            if (!cancelAttr) {
              violations.push(
                `${loc} vertical <${tag}> is missing explicit canCancelContentTouches`,
              );
            } else {
              const expr = unwrapJsxExpression(cancelAttr.initializer);
              const isValidCancelProp =
                expr === true ||
                (expr !== null && expr.kind === ts.SyntaxKind.TrueKeyword) ||
                (expr !== null && isPlatformIosEquality(expr, sourceFile)) ||
                (scrollDisabled && expr !== null && expr.kind === ts.SyntaxKind.FalseKeyword);

              if (!isValidCancelProp) {
                violations.push(
                  `${loc} vertical <${tag}> has invalid canCancelContentTouches=${cancelAttr.initializer?.getText(sourceFile)}`,
                );
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.ok(
    verticalScrollablesChecked >= 100,
    `Expected at least 100 vertical ScrollView/FlatList/SectionList elements, found ${verticalScrollablesChecked}`,
  );
  assert.deepEqual(
    violations,
    [],
    `Vertical ScrollView / FlatList / SectionList touch contract violations:\n${violations.join('\n')}`,
  );
});
