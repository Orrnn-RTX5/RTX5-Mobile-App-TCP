// =============================================================================
// FILE: tests/ui/keyboardAndIos26FocusSafetyContract.test.ts
//
// Guards iOS 26 UITextSelectionDisplayInteraction background focus safety,
// dynamic Android root keyboard inset avoidance (AndroidKeyboardInsetHost),
// non-modal iOS keyboard avoidance across all hardened TextInput screens
// without double-padding Android, and whole-app AST enforcement over every
// non-modal ScrollView containing TextInput descendants.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const PROJECT_ROOT = process.cwd();
const UI_ROOTS = ['app', 'src/ui', 'src/components', 'src/features'] as const;

const HARDENED_IOS_TEXT_INPUT_SCREENS = [
  'src/features/chart/ChartTradingCalculatorScreen.tsx',
  'src/features/settings/SecuritySettingsScreen.tsx',
  'src/features/settings/JournalScreen/components/ReviewTab.tsx',
  'src/features/settings/JournalScreen/serverJournal/ServerJournalPanel.tsx',
  'src/features/bar-replay/components/ReplayTradingSheet.tsx',
  'src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx',
  'src/features/chart/components/ChartDrawingSelectionBar.tsx',
  'src/features/settings/HelpScreen.tsx',
  'src/features/settings/SettingsScreen/SettingsScreen.tsx',
  'src/features/settings/BrokersScreen/BrokersScreen.tsx',
] as const;

// Non-modal files that are intentionally rendered inside a native <Modal> (where root
// AndroidKeyboardInsetHost cannot reach) or overlay sheet that owns its own KAV on Android.
const MODAL_HOSTED_COMPONENTS = new Set([
  'src/features/auth/DemoAccountScreen.tsx',
  'src/features/auth/LoginAccountScreen.tsx',
  'src/ui/components/ActionSheet/ActionSheet.tsx',
]);

type UiFileEntry = {
  relPath: string;
  source: string;
  _sourceFile?: ts.SourceFile;
  getSourceFile(): ts.SourceFile;
};

function collectUiTsxFiles(): UiFileEntry[] {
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
        !entry.name.endsWith('.web.tsx') &&
        !/(?:SettingsScreen_old|SettingsScreen_restore)\.tsx$/.test(entry.name) &&
        !/^(?:tmp_|old_)/.test(entry.name)
      ) {
        const relPath = relative(PROJECT_ROOT, absPath).replace(/\\/g, '/');
        const source = readFileSync(absPath, 'utf8');
        collected.push({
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
        });
      }
    }
  };

  for (const root of UI_ROOTS) {
    walk(resolve(PROJECT_ROOT, root));
  }
  collected.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return collected;
}

const uiFiles = collectUiTsxFiles();

function readUiFile(relPath: string): UiFileEntry {
  const found = uiFiles.find((f) => f.relPath === relPath);
  assert.ok(found, `Missing expected UI file: ${relPath}`);
  return found;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function getJsxAttrMap(
  opening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): Map<string, ts.JsxAttribute> {
  const map = new Map<string, ts.JsxAttribute>();
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      map.set(prop.name.getText(sf), prop);
    }
  }
  return map;
}

function unwrapJsxExpr(initializer: ts.JsxAttributeValue | undefined): ts.Expression | true | null {
  if (!initializer) return true;
  if (ts.isStringLiteral(initializer)) return initializer;
  if (ts.isJsxExpression(initializer)) return initializer.expression ?? null;
  return null;
}

function extractExportedFunctions<T extends Record<string, (...args: never[]) => unknown>>(
  relPath: string,
  fnNames: readonly (keyof T)[],
  bindings: Record<string, unknown> = {},
): T {
  const parsed = readUiFile(relPath);
  const sf = parsed.getSourceFile();
  const chunks: string[] = [];

  // Include module-scope numeric/easing constants needed by the extracted pure functions.
  for (const stmt of sf.statements) {
    if (ts.isVariableStatement(stmt)) {
      const txt = parsed.source.slice(stmt.getStart(sf), stmt.getEnd());
      if (/IOS_KEYBOARD_CURVE_DURATION_MS\s*=/.test(txt)) {
        chunks.push(txt.replace(/^export\s+/, ''));
      }
    }
    if (ts.isFunctionDeclaration(stmt) && stmt.name && fnNames.includes(stmt.name.text as keyof T)) {
      const txt = parsed.source.slice(stmt.getStart(sf), stmt.getEnd());
      chunks.push(txt.replace(/^export\s+/, ''));
    }
  }

  const transpiled = ts.transpileModule(chunks.join('\n\n'), {
    compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const argNames = Object.keys(bindings);
  const argValues = Object.values(bindings);
  const returnExpr = `{ ${fnNames.map(String).join(', ')} }`;
  const factory = new Function(...argNames, `${transpiled}\nreturn ${returnExpr};`);
  return factory(...argValues) as T;
}

function isKavActiveOnAndroid(
  kavOpening: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): boolean {
  const attrs = getJsxAttrMap(kavOpening, sf);
  const enabledAttr = attrs.get('enabled');
  if (enabledAttr) {
    const expr = unwrapJsxExpr(enabledAttr.initializer);
    if (expr !== true && expr !== null) {
      const txt = expr.getText(sf).replace(/\s+/g, ' ').trim();
      if (
        expr.kind === ts.SyntaxKind.FalseKeyword ||
        txt === "Platform.OS === 'ios'" ||
        txt === 'Platform.OS === "ios"' ||
        txt === 'keyboardAvoidEnabled'
      ) {
        return false;
      }
    }
  }

  const behaviorAttr = attrs.get('behavior');
  if (!behaviorAttr) return false;
  const behaviorExpr = unwrapJsxExpr(behaviorAttr.initializer);
  if (!behaviorExpr || behaviorExpr === true) return false;
  if (ts.isIdentifier(behaviorExpr) && behaviorExpr.text === 'undefined') return false;
  if (ts.isConditionalExpression(behaviorExpr)) {
    const cond = behaviorExpr.condition.getText(sf).replace(/\s+/g, ' ').trim();
    const whenFalse = behaviorExpr.whenFalse.getText(sf).trim();
    if (/Platform\.OS\s*===\s*['"]ios['"]|keyboardAvoidEnabled/.test(cond) && whenFalse === 'undefined') {
      return false;
    }
  }
  return true;
}

test('app/_layout.tsx implements universal iOS AppState === "background" focus blur + Keyboard.dismiss guard while leaving transient "inactive" intact', () => {
  const rootLayout = readUiFile('app/_layout.tsx');
  const rootSf = rootLayout.getSourceFile();

  // Locate the exact useEffect callback containing TextInput.State.currentlyFocusedInput via AST.
  let guardCallback: ts.ArrowFunction | ts.FunctionExpression | null = null;
  let guardEffectNode: ts.CallExpression | null = null;

  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useEffect' &&
      node.arguments.length >= 1
    ) {
      const txt = node.getText(rootSf);
      if (txt.includes('currentlyFocusedInput') && txt.includes('Keyboard.dismiss')) {
        guardEffectNode = node;
        // Find the AppState.addEventListener('change', callback) inside this useEffect.
        const findListener = (inner: ts.Node) => {
          if (
            ts.isCallExpression(inner) &&
            ts.isPropertyAccessExpression(inner.expression) &&
            inner.expression.expression.getText(rootSf) === 'AppState' &&
            inner.expression.name.text === 'addEventListener' &&
            inner.arguments.length >= 2 &&
            (ts.isArrowFunction(inner.arguments[1]) || ts.isFunctionExpression(inner.arguments[1]))
          ) {
            guardCallback = inner.arguments[1];
          }
          ts.forEachChild(inner, findListener);
        };
        findListener(node);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(rootSf);

  assert.ok(guardEffectNode, 'app/_layout.tsx must have an iOS background focus-safety useEffect');
  assert.ok(guardCallback, 'app/_layout.tsx focus-safety useEffect must attach AppState.addEventListener("change", ...)');

  const effectSource = (guardEffectNode as ts.CallExpression).getText(rootSf);
  assert.match(effectSource, /if\s*\(\s*Platform\.OS\s*!==\s*'ios'\s*\)\s*\{\s*return undefined;/);
  assert.match(effectSource, /subscription\.remove\(\)/);

  // Execute the REAL extracted AppState listener callback in an isolated harness!
  const cbText = (guardCallback as ts.ArrowFunction).getText(rootSf);
  const cbJs = ts.transpileModule(`const handler = ${cbText};`, {
    compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let blurMethodCalls = 0;
  let blurStateCalls = 0;
  let dismissCalls = 0;
  let shouldThrowOnBlur = false;

  const focusedNode = {
    blur() {
      blurMethodCalls += 1;
      if (shouldThrowOnBlur) throw new Error('native teardown');
    },
  };

  const handler = new Function(
    'TextInput',
    'Keyboard',
    `${cbJs}\nreturn handler;`,
  )(
    {
      State: {
        currentlyFocusedInput: () => focusedNode,
        blurTextInput: () => {
          blurStateCalls += 1;
        },
      },
    },
    {
      dismiss: () => {
        dismissCalls += 1;
      },
    },
  ) as (nextState: string) => void;

  // Transient 'inactive' (Face ID / Control Center / notification banner) & 'active' MUST NOT blur or dismiss!
  handler('inactive');
  handler('active');
  assert.equal(blurMethodCalls, 0, 'transient iOS inactive/active must NOT blur focused TextInput');
  assert.equal(blurStateCalls, 0, 'transient iOS inactive/active must NOT call blurTextInput');
  assert.equal(dismissCalls, 0, 'transient iOS inactive/active must NOT dismiss keyboard');

  // Entering 'background' MUST blur active input and dismiss keyboard.
  handler('background');
  assert.equal(blurMethodCalls, 1, 'iOS background must blur focused input');
  assert.equal(blurStateCalls, 1, 'iOS background must call TextInput.State.blurTextInput');
  assert.equal(dismissCalls, 1, 'iOS background must call Keyboard.dismiss()');

  // Native blur failure must NEVER prevent Keyboard.dismiss().
  shouldThrowOnBlur = true;
  handler('background');
  assert.equal(dismissCalls, 2, 'Keyboard.dismiss() must still run even if focusedInput.blur() throws');
});

test('AndroidKeyboardInsetHost.tsx handles dynamic Android/iOS keyboard avoidance without hardcoded device dimensions', () => {
  const hostFile = readUiFile('src/ui/components/AndroidKeyboardInsetHost.tsx');
  const hostSf = hostFile.getSourceFile();

  // Verify dynamic viewport sizing & edge-to-edge animated keyboard config.
  assert.match(hostFile.source, /useAnimatedKeyboard\(\{\s*isStatusBarTranslucentAndroid:\s*true,\s*isNavigationBarTranslucentAndroid:\s*true,?\s*\}\)/);
  assert.match(hostFile.source, /useWindowDimensions\(\)/);
  assert.match(hostFile.source, /ANDROID_KEYBOARD_PADDING_QUANTIZE_STEP_DP\s*=\s*8/);

  // Verify zero hardcoded device screen widths/heights (e.g. 375, 390, 393, 412, 430, 768, 844, 852, 915).
  const FORBIDDEN_DEVICE_SIZES = new Set([360, 375, 390, 393, 412, 430, 667, 768, 812, 844, 852, 915, 1024]);
  const hardcodedDims: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isNumericLiteral(node)) {
      const value = Number(node.text);
      if (FORBIDDEN_DEVICE_SIZES.has(value)) {
        hardcodedDims.push(
          `src/ui/components/AndroidKeyboardInsetHost.tsx:${lineOf(hostSf, node)} numeric literal ${value}`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(hostSf);
  assert.deepEqual(
    hardcodedDims,
    [],
    `AndroidKeyboardInsetHost.tsx must not hardcode device dimensions:\n${hardcodedDims.join('\n')}`,
  );

  // Verify pure exported math helpers across phone / 3-button nav / foldable / tablet geometries.
  const helpers = extractExportedFunctions<{
    resolveAndroidKeyboardPaddingBottom: (kb: number, inset: number) => number;
    resolveAndroidRootKeyboardPaddingBottom: (kb: number) => number;
    resolveIosKeyboardGlideDurationMs: (ev?: { duration?: number; easing?: string }) => number;
    resolveIosVisibleKeyboardHeight: (
      endCoords?: { height?: number; width?: number; screenY?: number } | null,
      windowHeight?: number,
      windowWidth?: number,
    ) => number;
  }>('src/ui/components/AndroidKeyboardInsetHost.tsx', [
    'resolveAndroidKeyboardPaddingBottom',
    'resolveAndroidRootKeyboardPaddingBottom',
    'resolveIosKeyboardGlideDurationMs',
    'resolveIosVisibleKeyboardHeight',
  ]);

  // Root Android padding keeps full IME height (zero 48dp shortfall on 3-button nav).
  assert.equal(helpers.resolveAndroidRootKeyboardPaddingBottom(312.4), 312);
  assert.equal(helpers.resolveAndroidRootKeyboardPaddingBottom(0), 0);
  assert.equal(helpers.resolveAndroidRootKeyboardPaddingBottom(Number.NaN), 0);

  // Chart dock GPU lift subtracts bottom safe inset already reserved under the dock.
  assert.equal(helpers.resolveAndroidKeyboardPaddingBottom(312, 48), 264);
  assert.equal(helpers.resolveAndroidKeyboardPaddingBottom(20, 48), 0);

  // iOS glide duration honors 0ms hardware keyboard & maps UIKit curve 7 to 450ms.
  assert.equal(helpers.resolveIosKeyboardGlideDurationMs({ duration: 0 }), 0);
  assert.equal(helpers.resolveIosKeyboardGlideDurationMs({ duration: 250, easing: 'keyboard' }), 450);

  // Docked phone, closing keyboard (screenY >= windowHeight), floating iPad keyboard, undocked split keyboard.
  assert.equal(helpers.resolveIosVisibleKeyboardHeight({ height: 336, width: 393, screenY: 516 }, 852, 393), 336);
  assert.equal(helpers.resolveIosVisibleKeyboardHeight({ height: 336, width: 393, screenY: 852 }, 852, 393), 0);
  assert.equal(helpers.resolveIosVisibleKeyboardHeight({ height: 280, width: 320, screenY: 488 }, 768, 1024), 0);
  assert.equal(helpers.resolveIosVisibleKeyboardHeight({ height: 260, width: 1024, screenY: 360 }, 768, 1024), 0);
});

test('all 10 hardened iOS non-modal TextInput screens provide iOS keyboard avoidance without double-padding Android', () => {
  const violations: string[] = [];

  for (const relPath of HARDENED_IOS_TEXT_INPUT_SCREENS) {
    const file = readUiFile(relPath);
    const { source } = file;
    const sourceFile = file.getSourceFile();

    let hasIosKav = false;
    let hasIosAutoAdjust = false;
    let hasIosKbListener = false;

    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sourceFile);
        const attrs = getJsxAttrMap(node, sourceFile);

        if (tag === 'KeyboardAvoidingView') {
          if (isKavActiveOnAndroid(node, sourceFile)) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, node)} non-modal <KeyboardAvoidingView> would double-pad Android (AndroidKeyboardInsetHost already pads root)`,
            );
          } else {
            hasIosKav = true;
          }
        }

        if (attrs.has('automaticallyAdjustKeyboardInsets')) {
          const val = attrs.get('automaticallyAdjustKeyboardInsets')!.initializer?.getText(sourceFile) ?? 'true';
          if (/Platform\.OS\s*===\s*['"]ios['"]|true/.test(val)) {
            hasIosAutoAdjust = true;
          }
        }
      }

      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(sourceFile) === 'Keyboard' &&
        node.expression.name.text === 'addListener'
      ) {
        hasIosKbListener = true;
      }

      ts.forEachChild(node, visit);
    };
    visit(sourceFile);

    if (hasIosKbListener && !hasIosKav && !hasIosAutoAdjust) {
      // Confirm Keyboard.addListener-driven overlays guard against double-padding Android.
      assert.match(
        source,
        /if\s*\(\s*Platform\.OS\s*!==\s*'ios'/,
        `${relPath} Keyboard listener must be iOS-only so Android does not double-pad`,
      );
    }

    if (!hasIosKav && !hasIosAutoAdjust && !hasIosKbListener) {
      violations.push(
        `${relPath} is missing iOS keyboard avoidance (KeyboardAvoidingView, automaticallyAdjustKeyboardInsets, or iOS Keyboard listener)`,
      );
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Hardened iOS non-modal TextInput screen violations:\n${violations.join('\n')}`,
  );
});

test('whole-app AST invariant: zero unprotected non-modal ScrollViews containing TextInputs and zero Android double-padding KeyboardAvoidingViews', () => {
  const violations: string[] = [];

  // Map component JSX render sites so child components rendered ONLY inside an ancestor KAV
  // (e.g. ChangePasswordSheet inside AccountsScreen's KeyboardAvoidingView) are verified cleanly.
  const wrappedByParentKav = new Set<string>();
  for (const file of uiFiles) {
    if (!file.source.includes('KeyboardAvoidingView')) continue;
    const sourceFile = file.getSourceFile();
    const scanParent = (node: ts.Node, inKav: boolean) => {
      const nextInKav =
        inKav ||
        (ts.isJsxElement(node) &&
          node.openingElement.tagName.getText(sourceFile) === 'KeyboardAvoidingView');
      if (inKav && (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node))) {
        const tag = node.tagName.getText(sourceFile);
        if (/^[A-Z]/.test(tag)) wrappedByParentKav.add(tag);
      }
      ts.forEachChild(node, (c) => scanParent(c, nextInKav));
    };
    scanParent(sourceFile, false);
  }

  for (const file of uiFiles) {
    if (!file.source.includes('KeyboardAvoidingView') && !file.source.includes('TextInput')) {
      continue;
    }
    const { relPath, source } = file;
    const sourceFile = file.getSourceFile();
    const hasFileKbListener =
      /\bKeyboard\.addListener\b|\buseAndroidChartFooterLotKeyboardSync\b/.test(source);

    // Check if the file's primary exported component is wrapped by a parent <KeyboardAvoidingView>.
    const exportedNames: string[] = [];
    for (const stmt of sourceFile.statements) {
      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        exportedNames.push(stmt.name.text);
      } else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (ts.isIdentifier(decl.name)) exportedNames.push(decl.name.text);
        }
      }
    }
    const isWrappedExternally =
      exportedNames.length > 0 && exportedNames.some((n) => wrappedByParentKav.has(n));

    const visit = (
      node: ts.Node,
      stack: Array<{ tag: string; opening: ts.JsxOpeningElement }>,
    ) => {
      const inModal = stack.some((s) => s.tag === 'Modal');

      // 1. Non-modal KeyboardAvoidingView must NOT double-pad Android (unless Screen.tsx iOS branch
      //    or a component exclusively hosted inside a Modal / sheet outside AndroidKeyboardInsetHost).
      if (
        !inModal &&
        !MODAL_HOSTED_COMPONENTS.has(relPath) &&
        relPath !== 'src/ui/components/Screen.tsx' &&
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(sourceFile) === 'KeyboardAvoidingView'
      ) {
        if (isKavActiveOnAndroid(node, sourceFile)) {
          violations.push(
            `${relPath}:${lineOf(sourceFile, node)} non-modal <KeyboardAvoidingView> activates on Android and risks double-padding with AndroidKeyboardInsetHost`,
          );
        }
      }

      // 2. Every non-modal <ScrollView> containing <TextInput> descendants must have iOS avoidance.
      if (
        ts.isJsxElement(node) &&
        (node.openingElement.tagName.getText(sourceFile) === 'ScrollView' ||
          node.openingElement.tagName.getText(sourceFile) === 'Animated.ScrollView') &&
        !inModal
      ) {
        const inputLines: number[] = [];
        const findInputs = (inner: ts.Node) => {
          if (
            (ts.isJsxOpeningElement(inner) || ts.isJsxSelfClosingElement(inner)) &&
            inner.tagName.getText(sourceFile) === 'TextInput'
          ) {
            inputLines.push(lineOf(sourceFile, inner));
          }
          ts.forEachChild(inner, findInputs);
        };
        findInputs(node);

        if (inputLines.length > 0) {
          const scrollAttrs = getJsxAttrMap(node.openingElement, sourceFile);
          const hasKavAncestor = stack.some((s) => s.tag === 'KeyboardAvoidingView');
          const hasAutoAdjust = scrollAttrs.has('automaticallyAdjustKeyboardInsets');
          const hasScreenScroll = stack.some(
            (s) => s.tag === 'Screen' && getJsxAttrMap(s.opening, sourceFile).has('scroll'),
          );

          if (
            !hasKavAncestor &&
            !hasAutoAdjust &&
            !hasScreenScroll &&
            !hasFileKbListener &&
            !isWrappedExternally
          ) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, node)} non-modal <ScrollView> wraps ${inputLines.length} <TextInput>(s) [lines ${inputLines.join(', ')}] without iOS keyboard avoidance (add KeyboardAvoidingView or automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'})`,
            );
          }
        }
      }

      const nextStack = ts.isJsxElement(node)
        ? [...stack, { tag: node.openingElement.tagName.getText(sourceFile), opening: node.openingElement }]
        : stack;
      ts.forEachChild(node, (child) => visit(child, nextStack));
    };

    visit(sourceFile, []);
  }

  assert.deepEqual(
    violations,
    [],
    `Whole-app non-modal keyboard safety violations:\n${violations.join('\n')}`,
  );
});
