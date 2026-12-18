// =============================================================================
// FILE: tests/ui/modalLifecycleAndEdgeToEdgeContract.test.ts
//
// Whole-app TypeScript AST contract guarding native <Modal> lifecycle hygiene,
// conditional mounting (zero dormant closed root modals), edge-to-edge Android
// translucent system bars, zero nested <Modal> freezes on iOS, and cross-platform
// KeyboardAvoidingView coverage inside every text-input <Modal>.
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { MODAL_SUPPORTED_ORIENTATIONS, OVERLAY_MODAL_PROPS } from '../../src/ui/overlayModalProps';

const PROJECT_ROOT = process.cwd();
const UI_ROOTS = ['app', 'src/ui', 'src/components', 'src/features'] as const;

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
  cachedUiFiles = collected;
  return collected;
}

function readUiFile(relPath: string): UiFileEntry {
  const found = collectUiTsxFiles().find((f) => f.relPath === relPath);
  assert.ok(found, `Expected UI file to exist: ${relPath}`);
  return found;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function getJsxProps(opening: ts.JsxOpeningLikeElement, sf: ts.SourceFile) {
  const attrs = new Map<string, ts.JsxAttribute>();
  const spreads: string[] = [];
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxAttribute(prop)) {
      attrs.set(prop.name.getText(sf), prop);
    } else if (ts.isJsxSpreadAttribute(prop)) {
      spreads.push(prop.expression.getText(sf));
    }
  }
  return { attrs, spreads };
}

function unwrapJsxExpr(initializer: ts.JsxAttributeValue | undefined): ts.Expression | true | null {
  if (!initializer) return true;
  if (ts.isStringLiteral(initializer)) return initializer;
  if (ts.isJsxExpression(initializer)) return initializer.expression ?? null;
  return null;
}

function isLiteralFalse(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpr(attr.initializer);
  return val !== null && val !== true && val.kind === ts.SyntaxKind.FalseKeyword;
}

function isLiteralTrue(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpr(attr.initializer);
  return val === true || (val !== null && val.kind === ts.SyntaxKind.TrueKeyword);
}

function isStringLiteralValue(attr: ts.JsxAttribute | undefined, expected: string): boolean {
  if (!attr) return false;
  const val = unwrapJsxExpr(attr.initializer);
  return (
    val !== null &&
    val !== true &&
    (ts.isStringLiteral(val) || ts.isNoSubstitutionTemplateLiteral(val)) &&
    val.text === expected
  );
}

function findEnclosingFunction(node: ts.Node): ts.FunctionLikeDeclaration | null {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (
      ts.isFunctionDeclaration(cur) ||
      ts.isFunctionExpression(cur) ||
      ts.isArrowFunction(cur)
    ) {
      return cur;
    }
    cur = cur.parent;
  }
  return null;
}

function getComponentNameForFunction(fn: ts.FunctionLikeDeclaration): string | null {
  if (ts.isFunctionDeclaration(fn) && fn.name) return fn.name.text;
  if (ts.isFunctionExpression(fn) && fn.name) return fn.name.text;
  let parent: ts.Node | undefined = fn.parent;
  while (parent && (ts.isCallExpression(parent) || ts.isParenthesizedExpression(parent))) {
    parent = parent.parent;
  }
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
    return parent.name.text;
  }
  return null;
}

function hasEarlyReturnNullBefore(
  fn: ts.FunctionLikeDeclaration,
  beforePos: number,
  sf: ts.SourceFile,
): boolean {
  if (!fn.body) return false;
  let found = false;
  const visit = (n: ts.Node) => {
    if (found || n.getStart(sf) >= beforePos) return;
    if (
      n !== fn &&
      (ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n))
    ) {
      return;
    }
    if (
      ts.isReturnStatement(n) &&
      n.expression &&
      n.expression.kind === ts.SyntaxKind.NullKeyword
    ) {
      found = true;
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(fn.body);
  return found;
}

function isInsideConditionalJsx(node: ts.Node): boolean {
  let cur: ts.Node | undefined = node.parent;
  while (cur) {
    if (
      ts.isFunctionDeclaration(cur) ||
      ts.isFunctionExpression(cur) ||
      ts.isArrowFunction(cur)
    ) {
      return false;
    }
    if (
      ts.isConditionalExpression(cur) ||
      (ts.isBinaryExpression(cur) &&
        cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken)
    ) {
      return true;
    }
    cur = cur.parent;
  }
  return false;
}

function collectJsxByTag(root: ts.Node, tagName: string, sf: ts.SourceFile): ts.JsxOpeningLikeElement[] {
  const matches: ts.JsxOpeningLikeElement[] = [];
  const visit = (n: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) &&
      n.tagName.getText(sf) === tagName
    ) {
      matches.push(n);
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return matches;
}

function isKavDisabledOnAndroid(
  kavNode: ts.JsxOpeningLikeElement,
  sf: ts.SourceFile,
): string | null {
  const { attrs } = getJsxProps(kavNode, sf);

  // Check `enabled` prop: must not evaluate to false on Android (e.g. `enabled={false}` or `enabled={Platform.OS === 'ios'}`).
  const enabledAttr = attrs.get('enabled');
  if (enabledAttr) {
    const expr = unwrapJsxExpr(enabledAttr.initializer);
    if (expr !== true && expr !== null) {
      const txt = expr.getText(sf).replace(/\s+/g, ' ');
      if (
        expr.kind === ts.SyntaxKind.FalseKeyword ||
        /Platform\.OS\s*===\s*['"]ios['"]/.test(txt) && !/android/i.test(txt)
      ) {
        return `enabled=${txt}`;
      }
    }
  }

  // Check `behavior` prop: inside a Modal, behavior must be active on BOTH iOS and Android
  // (never `behavior={Platform.OS === 'ios' ? 'padding' : undefined}` or `behavior={undefined}`).
  const behaviorAttr = attrs.get('behavior');
  if (!behaviorAttr) {
    return 'missing behavior prop';
  }
  const behaviorExpr = unwrapJsxExpr(behaviorAttr.initializer);
  if (!behaviorExpr || behaviorExpr === true) {
    return 'invalid behavior prop';
  }
  if (ts.isIdentifier(behaviorExpr) && behaviorExpr.text === 'undefined') {
    return 'behavior={undefined}';
  }
  if (ts.isConditionalExpression(behaviorExpr)) {
    const whenTrueTxt = behaviorExpr.whenTrue.getText(sf).trim();
    const whenFalseTxt = behaviorExpr.whenFalse.getText(sf).trim();
    if (whenTrueTxt === 'undefined' || whenFalseTxt === 'undefined') {
      return `behavior=${behaviorExpr.getText(sf).replace(/\s+/g, ' ')}`;
    }
  }
  return null;
}

test('OVERLAY_MODAL_PROPS enforces edge-to-edge translucent Android system bars, GPU acceleration, and full orientation support', () => {
  assert.equal(OVERLAY_MODAL_PROPS.hardwareAccelerated, true);
  assert.equal(OVERLAY_MODAL_PROPS.statusBarTranslucent, true);
  assert.equal(OVERLAY_MODAL_PROPS.navigationBarTranslucent, true);
  assert.equal(OVERLAY_MODAL_PROPS.presentationStyle, 'overFullScreen');
  assert.deepEqual(OVERLAY_MODAL_PROPS.supportedOrientations, MODAL_SUPPORTED_ORIENTATIONS);
  assert.ok(MODAL_SUPPORTED_ORIENTATIONS.includes('portrait'));
  assert.ok(MODAL_SUPPORTED_ORIENTATIONS.includes('landscape'));
});

test('every <Modal> across all UI files sets onRequestClose, never disables translucent bars, and spreads OVERLAY_MODAL_PROPS (or both translucent props) on non-pageSheet modals', () => {
  const violations: string[] = [];
  let modalCount = 0;

  for (const file of collectUiTsxFiles()) {
    if (!file.source.includes('<Modal')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (
        (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
        node.tagName.getText(sourceFile) === 'Modal'
      ) {
        modalCount += 1;
        const loc = `${relPath}:${lineOf(sourceFile, node)}`;
        const { attrs, spreads } = getJsxProps(node, sourceFile);

        if (!attrs.has('onRequestClose')) {
          violations.push(`${loc} <Modal> is missing onRequestClose`);
        }

        if (isLiteralFalse(attrs.get('statusBarTranslucent'))) {
          violations.push(`${loc} <Modal> must not set statusBarTranslucent={false}`);
        }
        if (isLiteralFalse(attrs.get('navigationBarTranslucent'))) {
          violations.push(`${loc} <Modal> must not set navigationBarTranslucent={false}`);
        }

        const isPurePageSheet = isStringLiteralValue(attrs.get('presentationStyle'), 'pageSheet');
        if (!isPurePageSheet) {
          const spreadsOverlayProps = spreads.some((s) => s.includes('OVERLAY_MODAL_PROPS'));
          const hasBothTranslucent =
            isLiteralTrue(attrs.get('statusBarTranslucent')) &&
            isLiteralTrue(attrs.get('navigationBarTranslucent'));

          if (!spreadsOverlayProps && !hasBothTranslucent) {
            violations.push(
              `${loc} non-pageSheet <Modal> must spread {...OVERLAY_MODAL_PROPS} or declare both statusBarTranslucent and navigationBarTranslucent`,
            );
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.ok(modalCount >= 30, `Expected at least 30 <Modal> elements across the app, found ${modalCount}`);
  assert.deepEqual(
    violations,
    [],
    `<Modal> edge-to-edge / back-button contract violations:\n${violations.join('\n')}`,
  );
});

test('zero dormant root <Modal visible={false}> mounts without conditional rendering guard', () => {
  const violations: string[] = [];
  const uiFiles = collectUiTsxFiles();

  const modalFiles = uiFiles.filter((f) => f.source.includes('<Modal'));
  const neededComponentNames = new Set<string>();

  // First pass: check direct guards on all <Modal> files and collect component names needing caller-site lookup.
  type PendingModalCheck = {
    relPath: string;
    sourceFile: ts.SourceFile;
    node: ts.JsxElement;
    compName: string | null;
  };
  const pendingChecks: PendingModalCheck[] = [];

  for (const file of modalFiles) {
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sourceFile) === 'Modal') {
        const loc = `${relPath}:${lineOf(sourceFile, node)}`;
        const { attrs } = getJsxProps(node.openingElement, sourceFile);

        if (isLiteralFalse(attrs.get('visible'))) {
          violations.push(`${loc} mounts a dormant literal <Modal visible={false}>`);
          return;
        }

        const directConditional = isInsideConditionalJsx(node);
        const enclosingFn = findEnclosingFunction(node);
        const directEarlyNull = enclosingFn
          ? hasEarlyReturnNullBefore(enclosingFn, node.getStart(sourceFile), sourceFile)
          : false;

        if (!directConditional && !directEarlyNull) {
          const compName = enclosingFn ? getComponentNameForFunction(enclosingFn) : null;
          if (compName) neededComponentNames.add(compName);
          pendingChecks.push({ relPath, sourceFile, node, compName });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  // Only scan caller files that actually mention one of the inner modal component names.
  const findRenderSites = (compName: string) => {
    const sites: Array<{ relPath: string; sourceFile: ts.SourceFile; node: ts.JsxOpeningLikeElement }> = [];
    const needle = `<${compName}`;
    for (const file of uiFiles) {
      if (!file.source.includes(needle)) continue;
      const sf = file.getSourceFile();
      const scan = (n: ts.Node) => {
        if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && n.tagName.getText(sf) === compName) {
          sites.push({ relPath: file.relPath, sourceFile: sf, node: n });
        }
        ts.forEachChild(n, scan);
      };
      scan(sf);
    }
    return sites;
  };

  for (const { relPath, sourceFile, node, compName } of pendingChecks) {
    const loc = `${relPath}:${lineOf(sourceFile, node)}`;
    const sites = compName ? findRenderSites(compName) : [];
    if (!compName || sites.length === 0) {
      violations.push(`${loc} <Modal> has no conditional mount guard or early return null`);
      continue;
    }
    for (const site of sites) {
      const siteFn = findEnclosingFunction(site.node);
      const siteConditional = isInsideConditionalJsx(site.node);
      const siteEarlyNull = siteFn
        ? hasEarlyReturnNullBefore(siteFn, site.node.getStart(site.sourceFile), site.sourceFile)
        : false;
      let hostGuarded = siteConditional || siteEarlyNull;
      if (!hostGuarded && siteFn) {
        const hostCompName = getComponentNameForFunction(siteFn);
        const hostSites = hostCompName ? findRenderSites(hostCompName) : [];
        if (hostSites.length > 0) {
          hostGuarded = hostSites.every((hs) => {
            const hsFn = findEnclosingFunction(hs.node);
            return (
              isInsideConditionalJsx(hs.node) ||
              Boolean(
                hsFn &&
                  hasEarlyReturnNullBefore(
                    hsFn,
                    hs.node.getStart(hs.sourceFile),
                    hs.sourceFile,
                  ),
              )
            );
          });
        }
      }
      if (!hostGuarded) {
        violations.push(
          `${loc} <Modal> inside ${compName} is mounted unconditionally at ${site.relPath}:${lineOf(site.sourceFile, site.node)}`,
        );
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Dormant / unguarded <Modal> mounts detected:\n${violations.join('\n')}`,
  );

  // Explicit verification of critical root/host modal gates:
  const modifyHost = readUiFile('src/features/modify-position/ModifyPositionModalHost.tsx');
  assert.match(modifyHost.source, /if\s*\(\s*!snapshot\.visible\s*\|\|\s*!snapshot\.target\s*\)\s*\{\s*return null;/);
  assert.match(modifyHost.source, /if\s*\(\s*!props\.positionId\s*\)\s*\{\s*return null;/);

  const quotesScreen = readUiFile('src/features/quotes/QuotesScreen.tsx');
  assert.match(
    quotesScreen.source,
    /if\s*\(\s*!visible\s*\)\s*\{\s*return null;\s*\}\s*(?:\/\/[^\n]*\r?\n\s*)*return\s*\(\s*<Modal/,
  );

  const actionSheet = readUiFile('src/ui/components/ActionSheet/ActionSheet.tsx');
  assert.match(actionSheet.source, /if\s*\(\s*!props\.visible\s*&&\s*!hasEverOpenedRef\.current\s*\)\s*\{\s*return null;/);
  assert.match(actionSheet.source, /if\s*\(\s*!visible\s*&&\s*!mounted\s*\)\s*\{\s*return null;/);
});

test('zero nested <Modal> inside <Modal>, including BugReportScreen inline overlay when hosted in ShakeToReportBugHost', () => {
  const violations: string[] = [];

  for (const file of collectUiTsxFiles()) {
    if (!file.source.includes('<Modal')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node, modalDepth: number) => {
      const isModalEl =
        ts.isJsxElement(node) && node.openingElement.tagName.getText(sourceFile) === 'Modal';
      const isSelfClosingModal =
        ts.isJsxSelfClosingElement(node) && node.tagName.getText(sourceFile) === 'Modal';

      if ((isModalEl || isSelfClosingModal) && modalDepth > 0) {
        violations.push(`${relPath}:${lineOf(sourceFile, node)} nests <Modal> inside another <Modal>`);
      }

      const nextDepth = isModalEl ? modalDepth + 1 : modalDepth;
      ts.forEachChild(node, (child) => visit(child, nextDepth));
    };
    visit(sourceFile, 0);
  }

  assert.deepEqual(
    violations,
    [],
    `Nested <Modal> inside <Modal> detected:\n${violations.join('\n')}`,
  );

  // Cross-component nested-Modal prevention: ShakeToReportBugHost mounts BugReportScreen inside a
  // native <Modal> and passes `inModal`, which MUST switch BugReportScreen's attachment preview
  // from a second <Modal> to an inline absolute-fill <View accessibilityViewIsModal> overlay.
  const shakeHost = readUiFile('src/features/settings/shakeToReport/ShakeToReportBugHost.tsx');
  const shakeHostSf = shakeHost.getSourceFile();
  const shakeModals = collectJsxByTag(shakeHostSf, 'Modal', shakeHostSf);
  assert.equal(shakeModals.length, 1, 'ShakeToReportBugHost should render one native <Modal>');
  const bugReportUsages = collectJsxByTag(shakeHostSf, 'BugReportScreen', shakeHostSf);
  assert.equal(bugReportUsages.length, 1, 'ShakeToReportBugHost should mount <BugReportScreen>');
  const { attrs: bugReportAttrs } = getJsxProps(bugReportUsages[0], shakeHostSf);
  assert.ok(
    isLiteralTrue(bugReportAttrs.get('inModal')),
    'ShakeToReportBugHost must pass inModal={true} to <BugReportScreen> to avoid nested <Modal>',
  );

  const bugReport = readUiFile('src/features/settings/BugReportScreen.tsx');
  const bugReportSf = bugReport.getSourceFile();
  let foundInModalConditionalAvoidingModal = false;
  const checkBugPreview = (node: ts.Node) => {
    if (ts.isConditionalExpression(node) && node.condition.getText(bugReportSf).trim() === 'inModal') {
      const trueHasModal = collectJsxByTag(node.whenTrue, 'Modal', bugReportSf).length > 0;
      const trueHasView = collectJsxByTag(node.whenTrue, 'View', bugReportSf).length > 0;
      const falseHasModal = collectJsxByTag(node.whenFalse, 'Modal', bugReportSf).length > 0;
      if (!trueHasModal && trueHasView && falseHasModal) {
        foundInModalConditionalAvoidingModal = true;
      }
    }
    ts.forEachChild(node, checkBugPreview);
  };
  checkBugPreview(bugReportSf);
  assert.ok(
    foundInModalConditionalAvoidingModal,
    'BugReportScreen must render an inline <View> overlay (not a nested <Modal>) when inModal is true',
  );
});

test('every <Modal> containing <TextInput> wraps its input tree in <KeyboardAvoidingView> enabled on BOTH iOS and Android', () => {
  const violations: string[] = [];
  let textInputModalsChecked = 0;

  for (const file of collectUiTsxFiles()) {
    if (!file.source.includes('<Modal')) continue;
    const { relPath } = file;
    const sourceFile = file.getSourceFile();
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sourceFile) === 'Modal') {
        const directInputs = collectJsxByTag(node, 'TextInput', sourceFile);
        const kavNodes = collectJsxByTag(node, 'KeyboardAvoidingView', sourceFile);

        // Check every <KeyboardAvoidingView> inside ANY <Modal> — it must NEVER disable Android!
        for (const kav of kavNodes) {
          const reason = isKavDisabledOnAndroid(kav, sourceFile);
          if (reason) {
            violations.push(
              `${relPath}:${lineOf(sourceFile, kav)} <KeyboardAvoidingView> inside <Modal> disables Android avoidance (${reason})`,
            );
          }
        }

        // For every direct <TextInput> inside <Modal>, assert it has an enclosing <KeyboardAvoidingView>
        // inside the same <Modal>.
        if (directInputs.length > 0) {
          textInputModalsChecked += 1;
          for (const input of directInputs) {
            let cur: ts.Node | undefined = input.parent;
            let wrappedByKav = false;
            while (cur && cur !== node) {
              if (
                ts.isJsxElement(cur) &&
                cur.openingElement.tagName.getText(sourceFile) === 'KeyboardAvoidingView'
              ) {
                wrappedByKav = true;
                break;
              }
              cur = cur.parent;
            }
            if (!wrappedByKav) {
              violations.push(
                `${relPath}:${lineOf(sourceFile, input)} <TextInput> inside <Modal> is not wrapped by <KeyboardAvoidingView>`,
              );
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  assert.ok(
    textInputModalsChecked >= 8,
    `Expected at least 8 <Modal> subtrees with direct <TextInput>, found ${textInputModalsChecked}`,
  );

  // Also verify modal hosts that mount TextInput-bearing child components:
  // 1. ChartTradeControls.tsx: uses ModalLayer = KeyboardAvoidingView with { behavior: 'padding', enabled: true }
  const chartControls = readUiFile('src/features/chart/components/ChartTradeControls.tsx');
  assert.match(
    chartControls.source,
    /const ModalLayer = typeof KeyboardAvoidingView !== 'undefined' \? KeyboardAvoidingView : View;/,
  );
  assert.match(
    chartControls.source,
    /behavior:\s*'padding'(?:\s+as\s+const)?,\s*enabled:\s*true/,
    'ChartTradeControls modal must enable KeyboardAvoidingView padding on both iOS and Android',
  );

  // 2. BugReportScreen.tsx when hosted inside ShakeToReportBugHost's <Modal> (`inModal={true}`):
  const bugReport = readUiFile('src/features/settings/BugReportScreen.tsx');
  assert.match(
    bugReport.source,
    /const keyboardAvoidEnabled = inModal \|\| Platform\.OS === 'ios';/,
    'BugReportScreen must enable KeyboardAvoidingView on Android as well as iOS when inModal is true',
  );

  // 3. GuestFlowHost.tsx modal children: DemoAccountScreen & LoginAccountScreen handle BOTH Android & iOS
  const demoScreen = readUiFile('src/features/auth/DemoAccountScreen.tsx');
  const demoSf = demoScreen.getSourceFile();
  const demoKavs = collectJsxByTag(demoSf, 'KeyboardAvoidingView', demoSf);
  assert.ok(demoKavs.length >= 1, 'DemoAccountScreen inside GuestFlowHost modal must use KeyboardAvoidingView');
  for (const kav of demoKavs) {
    const reason = isKavDisabledOnAndroid(kav, demoSf);
    assert.equal(reason, null, `DemoAccountScreen KAV must work on Android & iOS (${reason})`);
  }

  const loginModalScreen = readUiFile('src/features/auth/LoginAccountScreen.tsx');
  assert.match(
    loginModalScreen.source,
    /behavior=\{Platform\.OS === 'ios' \? undefined : 'padding'\}/,
    'LoginAccountScreen inside GuestFlowHost modal must keep Android KAV padding active alongside custom iOS keyboard padding',
  );
  assert.match(
    loginModalScreen.source,
    /iosLoginKeyboardBottomPadding/,
    'LoginAccountScreen must compute iOS keyboard bottom padding inside GuestFlowHost modal',
  );

  assert.deepEqual(
    violations,
    [],
    `Modal <KeyboardAvoidingView> Android/iOS coverage violations:\n${violations.join('\n')}`,
  );
});
