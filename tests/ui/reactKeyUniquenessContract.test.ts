// =============================================================================
// FILE: tests/ui/reactKeyUniquenessContract.test.ts
//
// PURPOSE:
//   Permanent whole-app React key uniqueness & data-pipeline deduplication guard:
//     1. Whole-app TypeScript AST sibling-key uniqueness check across EVERY
//        non-test `.tsx` file under `app/` and `src/` (311+ files), permanently
//        preventing duplicate direct-sibling JSX `key` collisions (such as the
//        ChartScreen.native.tsx ChartLiveQuoteHeadlessBridge /
//        ChartTradeOverlayLiveBridge sibling collision class of bug).
//     2. Runtime deduplication regression tests for all 7 hardened backing data
//        pipelines plus `QuotesScreen`'s `filtered` watchlist pipeline:
//          - `publishPendingOrdersSnapshot` (`src/state/pendingOrdersState.ts`)
//          - `buildBrokerDirectoryRows` & `BrokersScreen` `brokerKeyExtractor`
//          - `sanitizePersistedChartDrawings` & `buildObjectsDisplayDrawings`
//          - `mapPriceAlertList` (`src/api/alerts.ts`)
//          - `mapMailList` (`src/api/mail.ts`)
//          - `normalizeActiveSubscriptionsResponse` (`src/api/subscriptions.ts`)
//          - `getFibLevelEditorLevels` / `getNormalizedLevels` (`fibLevelEditor.ts`)
//          - `QuotesScreen` `filtered` symbol list deduplication
// =============================================================================

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import { mapPriceAlertList } from '../../src/api/alerts';
import { mapMailList } from '../../src/api/mail';
import type { PendingOrderReadModel } from '../../src/api/orders/pendingOrders';
import { normalizeActiveSubscriptionsResponse } from '../../src/api/subscriptions';
import {
  sanitizePersistedChartDrawings,
  type PersistedChartDrawing,
} from '../../src/features/chart/drawingPersistence';
import {
  applyFibLevelPatch,
  getFibLevelEditorLevels,
  removeFibLevel,
} from '../../src/features/chart/ObjectsScreen/fibLevelEditor';
import {
  buildBrokerDirectoryRows,
  type BrokerDirectoryRow,
} from '../../src/features/settings/BrokersScreen/brokerDirectoryRows';
import {
  __resetActiveBrokerSessionForTests,
  activateBrokerSession,
  beginActiveBrokerSessionTransition,
  captureActiveBrokerSessionOwnerStamp,
} from '../../src/state/activeBrokerSession';
import {
  publishPendingOrdersSnapshot,
  removePendingOrder,
  resetPendingOrdersSessionState,
  usePendingOrdersState,
} from '../../src/state/pendingOrdersState';

const PROJECT_ROOT = process.cwd();
const TSX_SCAN_ROOTS = ['app', 'src'] as const;

type TsxFileEntry = {
  relPath: string;
  source: string;
  sourceFile: ts.SourceFile;
};

function collectAllAppTsxFiles(): TsxFileEntry[] {
  const collected: TsxFileEntry[] = [];

  const walk = (absDir: string) => {
    if (!existsSync(absDir)) return;
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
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
        const sourceFile = ts.createSourceFile(
          relPath,
          source,
          ts.ScriptTarget.Latest,
          true,
          ts.ScriptKind.TSX,
        );
        collected.push({ relPath, source, sourceFile });
      }
    }
  };

  for (const root of TSX_SCAN_ROOTS) {
    walk(resolve(PROJECT_ROOT, root));
  }

  collected.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return collected;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function unwrapExpr(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
 * Normalizes a JSX element's `key` attribute into a canonical comparable signature:
 * - Static string/numeric/no-sub template literals normalize to `lit:<stringified>`
 *   (so `key="a"`, `key={'a'}`, ``key={`a`}`` and `key={1}` vs `key="1"` compare equal).
 * - Dynamic expressions normalize whitespace so formatting differences cannot mask collisions.
 */
function extractNormalizedJsxKey(
  node: ts.JsxElement | ts.JsxSelfClosingElement,
  sf: ts.SourceFile,
): { canonical: string; display: string } | null {
  const attrs = ts.isJsxElement(node) ? node.openingElement.attributes : node.attributes;
  for (const prop of attrs.properties) {
    if (!ts.isJsxAttribute(prop) || prop.name.getText(sf) !== 'key' || !prop.initializer) {
      continue;
    }

    if (ts.isStringLiteral(prop.initializer)) {
      return {
        canonical: `lit:${JSON.stringify(prop.initializer.text)}`,
        display: JSON.stringify(prop.initializer.text),
      };
    }

    if (ts.isJsxExpression(prop.initializer) && prop.initializer.expression) {
      const expr = unwrapExpr(prop.initializer.expression);
      if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
        return {
          canonical: `lit:${JSON.stringify(expr.text)}`,
          display: JSON.stringify(expr.text),
        };
      }
      if (ts.isNumericLiteral(expr)) {
        return {
          canonical: `lit:${JSON.stringify(String(Number(expr.text)))}`,
          display: expr.text,
        };
      }
      const rawText = expr.getText(sf).replace(/\s+/g, ' ').trim();
      return {
        canonical: `expr:${rawText}`,
        display: rawText,
      };
    }
  }
  return null;
}

type KeyedElementRef = {
  canonical: string;
  display: string;
  tag: string;
  line: number;
};

/**
 * Extracts all JSX elements that may be rendered directly in a single sibling slot.
 * Elements returned from the SAME slot (e.g. `cond ? <A key="k" /> : <B key="k" />`) are
 * mutually exclusive with each other, but CAN collide with elements in OTHER sibling slots
 * of the same parent!
 */
function collectSlotJsxElements(
  node: ts.Node,
  sf: ts.SourceFile,
): KeyedElementRef[] {
  if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
    const keyInfo = extractNormalizedJsxKey(node, sf);
    if (!keyInfo) return [];
    const tag = ts.isJsxElement(node)
      ? node.openingElement.tagName.getText(sf)
      : node.tagName.getText(sf);
    return [{ ...keyInfo, tag, line: lineOf(sf, node) }];
  }

  if (ts.isJsxExpression(node)) {
    if (!node.expression) return [];
    return collectExpressionJsxElements(node.expression, sf);
  }

  return [];
}

function collectExpressionJsxElements(
  rawExpr: ts.Expression,
  sf: ts.SourceFile,
): KeyedElementRef[] {
  const expr = unwrapExpr(rawExpr);

  if (ts.isJsxElement(expr) || ts.isJsxSelfClosingElement(expr)) {
    return collectSlotJsxElements(expr, sf);
  }

  if (ts.isConditionalExpression(expr)) {
    return [
      ...collectExpressionJsxElements(expr.whenTrue, sf),
      ...collectExpressionJsxElements(expr.whenFalse, sf),
    ];
  }

  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return collectExpressionJsxElements(expr.right, sf);
    }
    if (
      op === ts.SyntaxKind.BarBarToken ||
      op === ts.SyntaxKind.QuestionQuestionToken
    ) {
      return [
        ...collectExpressionJsxElements(expr.left, sf),
        ...collectExpressionJsxElements(expr.right, sf),
      ];
    }
  }

  return [];
}

function checkSiblingSlots(
  relPath: string,
  parentLabel: string,
  slots: readonly ts.Node[],
  sf: ts.SourceFile,
  violations: string[],
): void {
  // Maps canonical key -> first sibling slot index + ref that emitted it.
  const seenBySlot = new Map<string, { slotIndex: number; ref: KeyedElementRef }>();

  for (let slotIndex = 0; slotIndex < slots.length; slotIndex += 1) {
    const refs = collectSlotJsxElements(slots[slotIndex], sf);
    for (const ref of refs) {
      const prior = seenBySlot.get(ref.canonical);
      if (prior && prior.slotIndex !== slotIndex) {
        violations.push(
          `${relPath}:${prior.ref.line} & :${ref.line} — duplicate sibling JSX key ${ref.display} on <${prior.ref.tag}> and <${ref.tag}> inside ${parentLabel}`,
        );
      } else if (!prior) {
        seenBySlot.set(ref.canonical, { slotIndex, ref });
      }
    }
  }
}

// =============================================================================
// 1. Whole-App TypeScript AST Sibling JSX Key Uniqueness Guard
// =============================================================================

test('whole-app AST guard: zero parents across all app/ and src/ TSX files emit duplicate direct-sibling React keys', () => {
  const tsxFiles = collectAllAppTsxFiles();
  assert.ok(
    tsxFiles.length >= 250,
    `Expected whole-app TSX scan to cover 250+ files, found ${tsxFiles.length}`,
  );

  const violations: string[] = [];

  for (const file of tsxFiles) {
    const sf = file.sourceFile;
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node)) {
        const tag = node.openingElement.tagName.getText(sf);
        checkSiblingSlots(file.relPath, `<${tag}>`, node.children, sf, violations);
      } else if (ts.isJsxFragment(node)) {
        checkSiblingSlots(file.relPath, '<>', node.children, sf, violations);
      } else if (ts.isArrayLiteralExpression(node)) {
        const jsxElements = node.elements.filter(
          (el) => ts.isJsxElement(el) || ts.isJsxSelfClosingElement(el) || ts.isConditionalExpression(el) || ts.isBinaryExpression(el),
        );
        if (jsxElements.length >= 2) {
          const slotSeen = new Map<string, { slotIndex: number; ref: KeyedElementRef }>();
          for (let i = 0; i < node.elements.length; i += 1) {
            const el = node.elements[i];
            if (ts.isSpreadElement(el) || ts.isOmittedExpression(el)) continue;
            const refs = collectExpressionJsxElements(el, sf);
            for (const ref of refs) {
              const prior = slotSeen.get(ref.canonical);
              if (prior && prior.slotIndex !== i) {
                violations.push(
                  `${file.relPath}:${prior.ref.line} & :${ref.line} — duplicate array-sibling JSX key ${ref.display} on <${prior.ref.tag}> and <${ref.tag}>`,
                );
              } else if (!prior) {
                slotSeen.set(ref.canonical, { slotIndex: i, ref });
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  assert.deepEqual(
    violations,
    [],
    `Found duplicate sibling JSX keys:\n${violations.join('\n')}`,
  );
});

// =============================================================================
// 2. Runtime Data-Pipeline Deduplication Regression Tests (All 7 + Quotes)
// =============================================================================

const makePendingOrder = (
  overrides: Partial<PendingOrderReadModel> & Pick<PendingOrderReadModel, 'ticket'>,
): PendingOrderReadModel => ({
  accountLogin: 1001,
  symbol: 'EURUSD',
  type: 'buy_limit',
  status: 'pending',
  timeSetup: 1_700_000_000,
  volume: '0.10',
  price: '1.08500',
  priceLimit: null,
  sl: null,
  tp: null,
  expiry: null,
  timeDone: null,
  comment: null,
  stateVersion: null,
  triggerPhase: null,
  timeInForce: 'GTC',
  ...overrides,
});

test('pipeline 1: publishPendingOrdersSnapshot deduplicates duplicate order.ticket preferring higher finite stateVersion or later row on tie/missing', (t) => {
  __resetActiveBrokerSessionForTests();
  resetPendingOrdersSessionState();

  activateBrokerSession(
    beginActiveBrokerSessionTransition(),
    {
      brokerId: 'broker-dedupe',
      accountLogin: '1001',
      apiBase: 'https://services.broker-dedupe.example/api/v2',
      feedWsBase: 'wss://services.broker-dedupe.example/ws/feed',
      feedStatusUrl: 'https://services.broker-dedupe.example/ws/feed/status',
      servicesDomain: 'services.broker-dedupe.example',
      configVersion: 'cfg-1',
    },
    {
      accessToken: 'jwt-dedupe',
      refreshToken: '',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
  );
  const owner = captureActiveBrokerSessionOwnerStamp()!;
  assert.ok(owner);

  t.after(() => {
    resetPendingOrdersSessionState();
    __resetActiveBrokerSessionForTests();
  });

  // Tombstone ticket 999 to verify tombstoned rows are still excluded.
  removePendingOrder(owner, 999);

  publishPendingOrdersSnapshot(owner, [
    // Ticket 101: older version 2 followed by newer version 5 -> version 5 wins.
    makePendingOrder({ ticket: 101, price: '1.0800', stateVersion: '2', timeSetup: 100 }),
    makePendingOrder({ ticket: 101, price: '1.0825', stateVersion: '5', timeSetup: 100 }),
    // Ticket 102: higher version 9 followed by stale version 4 -> version 9 stays.
    makePendingOrder({ ticket: 102, price: '1.0950', stateVersion: '9', timeSetup: 200 }),
    makePendingOrder({ ticket: 102, price: '1.0910', stateVersion: '4', timeSetup: 200 }),
    // Ticket 103: tied finite version -> later row wins.
    makePendingOrder({ ticket: 103, price: '1.1000', stateVersion: '3', timeSetup: 300 }),
    makePendingOrder({ ticket: 103, price: '1.1010', stateVersion: '3', timeSetup: 300 }),
    // Ticket 104: both missing stateVersion -> later row wins.
    makePendingOrder({ ticket: 104, price: '1.1100', stateVersion: null, timeSetup: 400 }),
    makePendingOrder({ ticket: 104, price: '1.1150', stateVersion: null, timeSetup: 400 }),
    // Ticket 105: missing version followed by versioned row -> versioned row wins.
    makePendingOrder({ ticket: 105, price: '1.1200', stateVersion: null, timeSetup: 500 }),
    makePendingOrder({ ticket: 105, price: '1.1250', stateVersion: '1', timeSetup: 500 }),
    // Ticket 106: versioned row followed by unversioned row -> versioned row stays.
    makePendingOrder({ ticket: 106, price: '1.1350', stateVersion: '7', timeSetup: 600 }),
    makePendingOrder({ ticket: 106, price: '1.1300', stateVersion: null, timeSetup: 600 }),
    // Non-pending & tombstoned rows must remain filtered out.
    makePendingOrder({ ticket: 998, status: 'filled', stateVersion: '10', timeSetup: 700 }),
    makePendingOrder({ ticket: 999, status: 'pending', stateVersion: '10', timeSetup: 800 }),
  ]);

  const stored = usePendingOrdersState.getState().orders;
  const tickets = stored.map((row) => row.ticket);

  assert.equal(new Set(tickets).size, tickets.length, 'Stored pending orders must have unique ticket keys');
  assert.deepEqual(tickets, [106, 105, 104, 103, 102, 101]);

  const byTicket = new Map(stored.map((row) => [row.ticket, row]));
  assert.equal(byTicket.get(101)?.price, '1.0825');
  assert.equal(byTicket.get(102)?.price, '1.0950');
  assert.equal(byTicket.get(103)?.price, '1.1010');
  assert.equal(byTicket.get(104)?.price, '1.1150');
  assert.equal(byTicket.get(105)?.price, '1.1250');
  assert.equal(byTicket.get(106)?.price, '1.1350');
});

test('pipeline 2: BrokersScreen brokerKeyExtractor and buildBrokerDirectoryRows emit unique keys when merged directories share numeric DB id', () => {
  const rows = buildBrokerDirectoryRows([
    {
      kind: 'identity_only',
      id: '7',
      brokerId: 'Alpha-Broker',
      brokerName: 'Alpha Broker',
    },
    {
      kind: 'identity_only',
      id: '7',
      brokerId: 'Beta-Broker',
      brokerName: 'Beta Broker',
    },
    {
      kind: 'identity_only',
      id: '7',
      brokerId: 'alpha-broker',
      brokerName: 'Duplicate Alpha',
    },
  ]);

  assert.equal(rows.length, 2);
  // First row keeps `srv-7`, colliding second row gets disambiguated so `row.id` is unique too.
  assert.equal(rows[0].id, 'srv-7');
  assert.notEqual(rows[0].id, rows[1].id);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);

  // Verify BrokersScreen.tsx extracts composite `(brokerId, serverUrl)` keys (matching
  // `rowsByBrokerId` for identity-only rows and preventing multi-server collisions).
  const brokersScreenSource = readFileSync(
    resolve(PROJECT_ROOT, 'src/features/settings/BrokersScreen/BrokersScreen.tsx'),
    'utf8',
  );
  assert.match(
    brokersScreenSource,
    /const brokerKeyExtractor = \(item: BrokerDirectoryRow\) => \{\s*const brokerKey = item\.brokerId\.trim\(\)\.toLowerCase\(\);\s*const serverKey = item\.selectable \? item\.serverUrl\.trim\(\)\.toLowerCase\(\) : '';\s*if \(brokerKey && serverKey\) return `\$\{brokerKey\}\|\$\{serverKey\}`;\s*return brokerKey \|\| item\.id;\s*\};/,
  );
  assert.match(brokersScreenSource, /keyExtractor=\{brokerKeyExtractor\}/);

  const canonicalKey = (item: BrokerDirectoryRow) => {
    const brokerKey = item.brokerId.trim().toLowerCase();
    const serverKey = item.selectable ? item.serverUrl.trim().toLowerCase() : '';
    if (brokerKey && serverKey) return `${brokerKey}|${serverKey}`;
    return brokerKey || item.id;
  };
  const extractedKeys = rows.map(canonicalKey);
  assert.deepEqual(extractedKeys, ['alpha-broker', 'beta-broker']);
  assert.equal(new Set(extractedKeys).size, extractedKeys.length);

  // Multi-server brokers sharing a canonical brokerId must produce distinct composite keys.
  const multiServerSample = [
    { ...rows[0], selectable: true as const, serverUrl: 'https://live.alpha.example' },
    { ...rows[0], selectable: true as const, serverUrl: 'https://demo.alpha.example' },
  ] as unknown as BrokerDirectoryRow[];
  const compositeKeys = multiServerSample.map(canonicalKey);
  assert.deepEqual(compositeKeys, [
    'alpha-broker|https://live.alpha.example',
    'alpha-broker|https://demo.alpha.example',
  ]);
  assert.equal(new Set(compositeKeys).size, compositeKeys.length);
});

test('pipeline 3: sanitizePersistedChartDrawings and buildObjectsDisplayDrawings deduplicate drawing IDs and disambiguate duplicate legacy labels', () => {
  // 3a. sanitizePersistedChartDrawings preserves first *valid* occurrence and drops duplicate IDs.
  const sanitized = sanitizePersistedChartDrawings([
    // Invalid record with id 'dup_trend' (too few points) -> must NOT block valid record below.
    { id: 'dup_trend', kind: 'trendline', label: 'Broken Trend', points: [{ time: 1, price: 100 }] },
    // First valid record with id 'dup_trend' -> preserved.
    {
      id: 'dup_trend',
      kind: 'trendline',
      label: 'First Valid Trend',
      points: [{ time: 1, price: 100 }, { time: 2, price: 105 }],
    },
    // Duplicate valid record with same id 'dup_trend' -> dropped.
    {
      id: 'dup_trend',
      kind: 'trendline',
      label: 'Second Duplicate Trend',
      points: [{ time: 3, price: 110 }, { time: 4, price: 115 }],
    },
    // Distinct valid drawing -> preserved.
    {
      id: 'unique_text',
      kind: 'text',
      label: 'Note 1',
      text: 'Entry',
      points: [{ time: 5, price: 108 }],
    },
  ]);

  assert.equal(sanitized.length, 2);
  assert.deepEqual(sanitized.map((d) => d.id), ['dup_trend', 'unique_text']);
  assert.equal(sanitized[0].label, 'First Valid Trend');

  // 3b. Load real `buildObjectsDisplayDrawings` from ObjectsHomeView.tsx in VM sandbox.
  const homeViewSource = readFileSync(
    resolve(PROJECT_ROOT, 'src/features/chart/ObjectsScreen/ObjectsHomeView.tsx'),
    'utf8',
  );
  const compiled = ts.transpileModule(homeViewSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  const stubModules: Record<string, unknown> = {
    '../../../ui/components/FastPressable': {},
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    react: {},
    'react-native': {},
    '../components/ChartToolbarIcons': {},
    './drawingMeta': {
      DRAWING_TOOL_META: {
        trendline: { description: 'Trend Line' },
        text: { description: 'Text' },
      },
      buildLegacyDrawingDescription: (label: string) => `Legacy ${label}`,
    },
    './rows': {},
  };

  const exportsObj: Record<string, unknown> = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    require: (id: string) => stubModules[id] ?? {},
  });

  const buildObjectsDisplayDrawings = exportsObj.buildObjectsDisplayDrawings as (
    drawings: PersistedChartDrawing[],
    legacy: string[],
    scoped: boolean,
    t: (key: string) => string,
  ) => Array<{ id: string; label: string }>;

  const t = (key: string) => key;

  // Duplicate PersistedChartDrawing IDs passed directly to buildObjectsDisplayDrawings are deduplicated.
  const displayFromDrawings = buildObjectsDisplayDrawings(
    [
      sanitized[0],
      { ...sanitized[0], label: 'Duplicate Should Be Skipped' },
      sanitized[1],
    ],
    [],
    false,
    t,
  );
  assert.deepEqual(Array.from(displayFromDrawings, (r) => r.id), ['dup_trend', 'unique_text']);
  assert.equal(displayFromDrawings[0].label, 'First Valid Trend');

  // Legacy labels: first keeps exact `id === label`; duplicates and `#2` collisions are disambiguated.
  const displayFromLegacy = buildObjectsDisplayDrawings(
    [],
    ['Horizontal Line', 'Horizontal Line#2', 'Horizontal Line', 'Horizontal Line'],
    false,
    t,
  );
  const legacyIds = displayFromLegacy.map((r) => r.id);
  assert.equal(legacyIds[0], 'Horizontal Line');
  assert.equal(legacyIds[1], 'Horizontal Line#2');
  assert.equal(new Set(legacyIds).size, legacyIds.length, `Legacy IDs must be unique, got: ${legacyIds.join(', ')}`);
  assert.equal(displayFromLegacy.length, 4);
});

test('pipeline 4: mapPriceAlertList deduplicates duplicate alert.id entries across bare array and envelope payloads', () => {
  const bare = mapPriceAlertList([
    { id: 10, symbol: 'EURUSD', condition: 'above', price: 1.10, message: 'first' },
    { id: 10, symbol: 'EURUSD', condition: 'above', price: 1.11, message: 'duplicate' },
    { id: 20, symbol: 'XAUUSD', condition: 'below', price: 2300 },
    { id: 20, symbol: 'XAUUSD', condition: 'cross', price: 2350 },
    { id: -1, symbol: 'INVALID', condition: 'above', price: 1 },
  ]);

  assert.deepEqual(bare.map((a) => a.id), [10, 20]);
  assert.equal(bare[0].message, 'first');

  const wrapped = mapPriceAlertList({
    data: [
      { id: 5, symbol: 'BTCUSD', condition: 'cross', price: 90000 },
      { id: 5, symbol: 'BTCUSD', condition: 'cross', price: 91000 },
    ],
  });
  assert.deepEqual(wrapped.map((a) => a.id), [5]);
});

test('pipeline 5: mapMailList deduplicates duplicate message.id preserving newest entry (or first on timestamp tie)', () => {
  const list = mapMailList({
    mails: [
      { id: 'm-1', subject: 'Older Copy', timestamp: 1_700_000_100, read: false },
      { mail_id: 'm-1', subject: 'Newest Copy', timestamp: 1_700_000_900, read: true },
      { id: 'm-2', subject: 'First Tie', timestamp: 1_700_000_500, read: false },
      { id: 'm-2', subject: 'Second Tie', timestamp: 1_700_000_500, read: true },
      { id: 'm-3', subject: 'Unique', timestamp: 1_700_000_300, read: false },
    ],
  });

  assert.deepEqual(list.map((m) => m.id), ['m-1', 'm-2', 'm-3']);
  assert.equal(list[0].subject, 'Newest Copy');
  assert.equal(list[0].read, true);
  assert.equal(list[1].subject, 'First Tie');
  assert.equal(list[2].subject, 'Unique');
});

test('pipeline 6: normalizeActiveSubscriptionsResponse deduplicates non-empty subscriptionId without collapsing empty-ID rows', () => {
  const fromEnvelope = normalizeActiveSubscriptionsResponse({
    subscriptions: [
      { SubscriptionID: 'sub-1', ProductID: 'Level2', TierID: 'Pro', Status: 'active' },
      { subscription_id: 'sub-1', product_id: 'Level2-Dup', tier_id: 'Pro', status: 'active' },
      { SubscriptionID: 'sub-2', ProductID: 'Signals', TierID: 'Starter', Status: 'trial' },
      { ProductID: 'Legacy-A', TierID: 'Standard', Status: 'active' },
      { ProductID: 'Legacy-B', TierID: 'Standard', Status: 'active' },
    ],
  });

  assert.equal(fromEnvelope.subscriptions.length, 4);
  assert.deepEqual(
    fromEnvelope.subscriptions.map((s) => s.subscriptionId),
    ['sub-1', 'sub-2', '', ''],
  );
  assert.equal(fromEnvelope.subscriptions[0].productId, 'Level2');

  const fromBareArray = normalizeActiveSubscriptionsResponse([
    { id: 'sub-9', product: 'Plan-1', status: 'active' },
    { id: 'sub-9', product: 'Plan-1-Dup', status: 'active' },
  ]);
  assert.deepEqual(fromBareArray.subscriptions.map((s) => s.subscriptionId), ['sub-9']);
});

test('pipeline 7: getFibLevelEditorLevels guarantees strictly unique level.id when persisted levels repeat IDs or values without IDs', () => {
  const corruptedFib: PersistedChartDrawing = {
    id: 'fib_corrupted',
    kind: 'fib',
    label: 'Fib Corrupted',
    hidden: false,
    points: [
      { time: 1, price: 100 },
      { time: 2, price: 120 },
    ],
    levels: [
      { id: 'fib_0_618', value: 0.618, visible: true, label: '0.618 A' },
      { id: 'fib_0_618', value: 0.618, visible: false, label: '0.618 B' },
      { id: '', value: 0.5, visible: true, label: '0.5 A' },
      { id: 'fib_0_5_2', value: 0.5, visible: true, label: '0.5 Pre-existing _2' },
      { id: '', value: 0.5, visible: false, label: '0.5 C' },
    ],
  };

  const levels = getFibLevelEditorLevels(corruptedFib);
  assert.equal(levels.length, 5);
  const ids = levels.map((l) => l.id);
  assert.equal(new Set(ids).size, ids.length, `Fib level IDs must be strictly unique, got: ${ids.join(', ')}`);
  assert.ok(ids.includes('fib_0_618'));
  assert.ok(ids.includes('fib_0_618_2'));
  assert.ok(ids.includes('fib_0_5'));
  assert.ok(ids.includes('fib_0_5_2'));
  assert.ok(ids.includes('fib_0_5_3'));

  // Patching & removing a disambiguated ID targets only that exact level.
  const patched = applyFibLevelPatch(corruptedFib, 'fib_0_618_2', { label: 'Edited Second' }, 5000);
  const patchedTarget = patched.levels?.find((l) => l.id === 'fib_0_618_2');
  const untouchedFirst = patched.levels?.find((l) => l.id === 'fib_0_618');
  assert.equal(patchedTarget?.label, 'Edited Second');
  assert.equal(untouchedFirst?.label, '0.618 A');

  const afterRemove = removeFibLevel(patched, 'fib_0_618_2', 5001);
  assert.equal(afterRemove.levels?.length, 4);
  assert.equal(afterRemove.levels?.some((l) => l.id === 'fib_0_618_2'), false);
});

test('pipeline 8: QuotesScreen filtered memo deduplicates duplicate symbol strings cleanly', () => {
  const quotesSource = readFileSync(
    resolve(PROJECT_ROOT, 'src/features/quotes/QuotesScreen.tsx'),
    'utf8',
  );

  // Extract the real `const filtered = useMemo(() => { ... }, [...])` body via TypeScript AST and run it!
  const sf = ts.createSourceFile('QuotesScreen.tsx', quotesSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let memoBodyText: string | null = null;
  const findFiltered = (node: ts.Node) => {
    if (memoBodyText) return;
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'filtered' &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'useMemo'
    ) {
      const fnArg = node.initializer.arguments[0];
      if (fnArg && ts.isArrowFunction(fnArg) && ts.isBlock(fnArg.body)) {
        memoBodyText = fnArg.body.getText(sf);
      }
    }
    ts.forEachChild(node, findFiltered);
  };
  findFiltered(sf);

  assert.ok(memoBodyText, 'Could not locate `const filtered = useMemo(...)` in QuotesScreen.tsx');
  assert.match(memoBodyText, /new Set<string>\(\)/);

  const transpiled = ts.transpileModule(
    `exports.run = function(activeQuoteDisplaySymbols: string[], deferredSearch: string) ${memoBodyText}`,
    { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } },
  ).outputText;

  const exportsObj: { run?: (symbols: string[], search: string) => string[] } = {};
  runInNewContext(transpiled, { exports: exportsObj });
  assert.ok(typeof exportsObj.run === 'function');

  const unfiltered = Array.from(exportsObj.run(['EURUSD', 'XAUUSD', 'EURUSD', '', 'BTCUSD', 'XAUUSD'], ''));
  assert.deepEqual(unfiltered, ['EURUSD', 'XAUUSD', 'BTCUSD']);

  const searched = Array.from(exportsObj.run(['EURUSD', 'XAUUSD', 'EURUSD', 'USDJPY', 'EURUSD'], 'eur'));
  assert.deepEqual(searched, ['EURUSD']);
});
