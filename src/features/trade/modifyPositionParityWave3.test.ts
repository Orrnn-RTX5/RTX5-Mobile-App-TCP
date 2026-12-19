import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';

const screenPath = resolve(process.cwd(), 'src/features/trade/ModifyPositionScreen.tsx');
const iosLayoutPath = resolve(process.cwd(), 'src/features/trade/ModifyPositionIosLayout.tsx');
const screenSource = readFileSync(screenPath, 'utf8');
const iosLayoutSource = readFileSync(iosLayoutPath, 'utf8');

function extractValidHelper(source: string): (rawText: string | null) => boolean {
  const start = source.indexOf('const VALID_POSITIVE_DECIMAL_INPUT_RE');
  const end = source.indexOf('// Formats a broker price', start);
  assert.ok(start > -1 && end > start);
  const snippet = source.slice(start, end).replace('export function ', 'function ');
  const js = ts.transpileModule(`${snippet}\nexports.fn = isValidModifyStopInputText;`, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const exports: Record<string, any> = {};
  runInNewContext(js, { exports });
  return exports.fn;
}

test('BUG-0149 isValidModifyStopInputText rejects non-numeric, lone dot, and negative inputs while preserving empty/decimal typing', () => {
  const isValid = extractValidHelper(screenSource);

  for (const valid of [null, '', '   ', '0', '1.085', '4140.', '.5', '100']) {
    assert.equal(isValid(valid), true, `expected valid for ${JSON.stringify(valid)}`);
  }

  for (const invalid of ['abc', '.', '-1', '-0.5', '1.2.3', '1.08abc', '1e5', '+1']) {
    assert.equal(isValid(invalid), false, `expected invalid for ${JSON.stringify(invalid)}`);
  }
});

test('BUG-0149 ModifyPositionIosLayout disables submit button unless modifyReady (canModify && !hasValidationError && hasChanges)', () => {
  const compiled = ts.transpileModule(iosLayoutSource, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  const createEl = (type: any, props: any, ...children: any[]) => ({ type, props: props ?? {}, children });
  const fakeReact = {
    ...React,
    createElement: createEl,
    memo: (fn: any) => fn,
    useMemo: (fn: () => any) => fn(),
    useRef: (v: any) => ({ current: v }),
    useState: (v: any) => [typeof v === 'function' ? v() : v, () => {}],
  };

  let mockInvestorReadOnly = false;
  const modules: Record<string, any> = {
    react: fakeReact,
    '@expo/vector-icons': { Ionicons: 'Ionicons' },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Ionicons' },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Platform: { OS: 'ios' },
      ScrollView: 'ScrollView',
      StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
      Text: 'Text',
      TextInput: 'TextInput',
      View: 'View',
    },
    '../../hooks/useInvestorReadOnlySession': { useInvestorReadOnlySession: () => mockInvestorReadOnly },
    '../../ui/components/FastPressable': { FastPressable: 'FastPressable' },
    '../../ui/components/IosGlassSurface': { IosGlassSurface: 'IosGlassSurface' },
    '../../ui/components/IosOptionSelector': { IosOptionSelector: 'IosOptionSelector' },
    '../../ui/theme/typography': {
      FONT_SIZE: { nano: 9, micro: 10, xs: 11, sm: 12, md: 13, base: 14, lg: 15, xl: 16, titleSm: 17, title: 18, heading: 20, hero: 24, displaySm: 28, display: 32, displayLg: 36 },
      FONT_WEIGHT: { regular: '400', medium: '500', semibold: '600', uiSemibold: '600', bold: '700' },
      TABULAR_NUMS: ['tabular-nums'],
    },
    '../../utils/actionLatency': { CRITICAL_TRADE_ACTION_MAX_LATENCY_MS: 200 },
    '../../utils/backendPrice': { formatBackendPrice: (v: number) => String(v) },
    '../../utils/brokerPrice': { formatBrokerPrice: (v: number) => String(v) },
    '../chart/chartSymbolMetadata': { resolveChartSymbolFullName: () => 'Euro / US Dollar' },
    '../chart/chartTradeOrderUtils': { CHART_ORDER_TYPES: [] },
    './OrderTicketIosLayout': { splitIosTicketPrice: (s: string) => ({ lead: s, big: '', raised: '' }) },
    './tradeBackendCapabilities': { isPendingOrderTypeBackendLocked: () => false },
  };

  const exports: Record<string, any> = {};
  runInNewContext(compiled, {
    exports,
    React: fakeReact,
    require: (id: string) => modules[id],
  });

  const descendants = (node: any): any[] => {
    if (Array.isArray(node)) return node.flatMap(descendants);
    if (!node || typeof node !== 'object') return [];
    return [node, ...(node.children ?? []).flatMap(descendants)];
  };

  const renderWith = (overrides: Record<string, unknown>) => {
    const tree = exports.ModifyPositionIosLayout({
      T: { bg: '#000', glass2: '#111', border: '#222', text: '#fff', textSub: '#ccc', textDimmed: '#888', up: '#0f0', down: '#f00', trading: { buy: { primary: '#00f' }, sell: { primary: '#f00' } } },
      isDark: true,
      t: (s: string) => s,
      topInset: 0,
      bottomInset: 0,
      leftInset: 0,
      rightInset: 0,
      active: true,
      positionId: '1001',
      positionSide: 'buy',
      positionVolume: 0.1,
      positionOpenPrice: 1.08,
      viewSymbol: 'EURUSD',
      symbolsMatch: true,
      decimals: 5,
      onBack: () => {},
      onOpenPositionPicker: () => {},
      onSelectOrderType: () => {},
      stopLoss: 1.07,
      takeProfit: 1.09,
      slInputText: null,
      tpInputText: null,
      slInputRef: { current: null },
      tpInputRef: { current: null },
      fieldsDisabled: false,
      onStepSlDown: () => {},
      onStepSlUp: () => {},
      onStepTpDown: () => {},
      onStepTpUp: () => {},
      onSlChange: () => {},
      onTpChange: () => {},
      onSlBlur: () => {},
      onTpBlur: () => {},
      onClearSl: () => {},
      onClearTp: () => {},
      bid: 1.081,
      ask: 1.0812,
      tickTimestamp: 1700000000,
      graphReady: false,
      warningMessage: null,
      hasValidationError: false,
      hasChanges: true,
      canModify: true,
      coordinatorSaving: false,
      coordinatorReconciling: false,
      onModify: () => {},
      ...overrides,
    });
    return descendants(tree).find((el) => el.props?.testID === 'modify-position-submit');
  };

  assert.equal(renderWith({ canModify: true, hasValidationError: false, hasChanges: true }).props.disabled, false);
  assert.equal(renderWith({ canModify: true, hasValidationError: false, hasChanges: false }).props.disabled, true);
  assert.equal(renderWith({ canModify: true, hasValidationError: true, hasChanges: true }).props.disabled, true);
  assert.equal(renderWith({ canModify: false, hasValidationError: false, hasChanges: true }).props.disabled, true);

  // Investor read-only accounts keep the CTA enabled (matching Android) so tapping opens Master Password prompt.
  mockInvestorReadOnly = true;
  assert.equal(renderWith({ canModify: true, hasValidationError: false, hasChanges: false }).props.disabled, false);
  assert.equal(renderWith({ canModify: false, hasValidationError: true, hasChanges: false }).props.disabled, false);
  mockInvestorReadOnly = false;
  assert.doesNotMatch(iosLayoutSource, /LiveOrderTickExecutionGraph|graphSection|graphTelemetryBar/);
});

test('BUG-0149 ModifyPositionScreen gates Android on modifyReady, allows zero-clearing without live quote, and preserves contract', () => {
  assert.match(screenSource, /const canModifyBase = Boolean\([\s\S]*\(hasUsableMarketPrice \|\| isClearingStopOnly\)/);
  assert.match(screenSource, /const canModifyPosition = Boolean\([\s\S]*canModifyBase && !stopValidationError && hasStopChanges/);
  assert.match(screenSource, /disabled=\{!canModifyPosition\}/);
  assert.match(screenSource, /\(!currentMarket\.availability\.allowed \|\| currentMarket\.price === null\) && !isClearingStopOnly/);
  assert.match(screenSource, /!isValidModifyStopInputText\(slInputText\)/);
  assert.match(screenSource, /!isValidModifyStopInputText\(tpInputText\)/);
  assert.doesNotMatch(screenSource, /trailing_stop:\s*0|trailing_step:\s*0/);
});
