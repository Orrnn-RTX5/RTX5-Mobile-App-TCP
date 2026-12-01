// =============================================================================
// FILE: chartPendingRender.test.ts
//
// Tests that the chart trade panel can be drawn for every pending order type without crashing. A
// pending order is an order waiting for a price (Buy Limit, Sell Stop, ...). Its panel shows the
// price field, the expiration choice and a "Place ..." button.
//
// How it checks: it loads the real panel files (pending order fields, price drag control and the
// chart trade panel), removes their imports, turns them into plain JavaScript and runs them with
// simple stand-ins for the native parts. Then it draws the panel to HTML text with React's server
// renderer and looks for key words. A special stand-in for the native View also checks that every
// accessibility number is a whole number, because the new native layer (Fabric) crashes on
// decimals there.
//
// It runs one test for each pending order type, for the old ("legacy") and the newer ("pinned")
// panel layout, and for two sample prices with decimals.
// =============================================================================

// Test tools, the sandbox runner, React, the TypeScript compiler, and the real helpers the panel
// files need (price format, price drag math, expiry date helpers, order type helpers).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import React from 'react';
import ts from 'typescript';
import { formatBackendPrice } from '../../../utils/backendPrice';
import { priceAfterVerticalDrag } from '../../trade/priceDrag';
import {
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryEndOfLocalDate,
  pendingExpiryWithLocalDate,
  pendingExpiryWithLocalTime,
} from '../../trade/pendingExpirationDate';
import { endOfLocalDaySeconds } from '../../../domain/pendingOrders';
import { FONT_SIZE, FONT_WEIGHT } from '../../../ui/theme/typography';
import { CHART_ORDER_TYPES, getChartOrderSide, isPendingChartOrderType } from '../chartTradeOrderUtils';
import { shouldShowChartTradeSheetMarketExecutionButtons } from '../chartTradeInteractionUtils';

// Load React's server renderer from the project, to draw a component to HTML text.
const { renderToStaticMarkup } = createRequire(resolve(process.cwd(), 'package.json'))('react-dom/server') as {
  renderToStaticMarkup: (element: React.ReactElement) => string;
};

// Loads a component file without its imports: the test gives every needed name in the scope
// instead. Extra code can be added at the end to export inner parts. Returns what the file
// exports.
function load(file: string, scope: Record<string, unknown>, extra = ''): any {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const compiled = ts.transpileModule(source.statements.filter(node => !ts.isImportDeclaration(node))
    .map(node => node.getText(source)).join('\n') + extra, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  const exports = {};
  runInNewContext(compiled, { exports, React, ...scope });

  return exports;
}

// A simple stand-in for native parts: it just draws its children inside a div.
const host = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children);

// Stand-in for the native View that fails the test if an accessibility value (now, min, max) is
// not a whole number in the 32-bit range.
const nativeView = (props: { children?: React.ReactNode; accessibilityValue?: Record<string, unknown> }) => {
  // Fabric's AccessibilityValue uses optional<int> for all numeric fields.
  // Enforce that boundary so native-only decimal conversion crashes are caught.
  for (const key of ['now', 'min', 'max']) {
    const value = props.accessibilityValue?.[key];
    if (value != null) assert.ok(Number.isInteger(value) && Number(value) >= -2147483648 && Number(value) <= 2147483647,
      `Loss of precision in native accessibilityValue.${key}: ${value}`);
  }

  return host(props);
};

// Simple theme colours, and the shared stand-ins every loaded file gets.
const theme = { text: '#000', textSub: '#555', textMuted: '#888', border: '#ddd', accent: '#00f',
  trading: { profit: '#080', sell: { primary: '#f00' }, buy: { primary: '#00f' } } };

const common = {
  View: nativeView, Text: host, TextInput: host, Pressable: host, FastPressable: host, ScrollView: host,
  Ionicons: host, Platform: { OS: 'ios' }, useTheme: () => theme,
  useTranslation: () => ({ t: (value: string) => value }), formatBackendPrice,
  FONT_SIZE, FONT_WEIGHT,
};

// Load the pending order fields (with the expiration picker) using React's real state and effects.
const pending = load('src/features/trade/PendingOrderFields.tsx', {
  ...common, memo: React.memo, useState: React.useState, useEffect: React.useEffect, endOfLocalDaySeconds,
  Calendar: host,
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryEndOfLocalDate,
  pendingExpiryWithLocalDate,
  pendingExpiryWithLocalTime,
});

// Load the price drag control; touch handling is replaced by an empty stand-in.
const drag = load('src/features/trade/PriceDragControl.tsx', {
  ...common, useMemo: React.useMemo, useRef: React.useRef,
  PanResponder: { create: () => ({ panHandlers: {} }) }, priceAfterVerticalDrag,
});

// Load the chart trade panel with the parts above, fixed sizes, and nothing locked. Its two inner
// panel versions are exported for the test.
const feature = load('src/features/chart/components/ChartTradeFeature.tsx', {
  ...common, ...drag, PendingExpirationPicker: pending.PendingExpirationPicker,
  CHART_ORDER_TYPES, getChartOrderSide, isPendingChartOrderType,
  COMPACT_TRADE_FOOTER_ROW_HEIGHT: 44,
  shouldShowChartTradeSheetMarketExecutionButtons,
  isPendingOrderPlacementBackendLocked: () => false,
  isPendingOrderTypeBackendLocked: () => false,
  getActiveSltpUnavailableMessage: () => '',
}, '\nexports.PendingBody = ChartTradeSheetBody; exports.PendingContent = ChartTradeSheetContent;');

// Make one test for each pending order type, each panel layout, and each sample price.
for (const type of CHART_ORDER_TYPES.filter(isPendingChartOrderType)) for (const legacy of [false, true]) for (const price of [3999.72, 4001.62]) {
  // Rule: the panel draws fully for this order type and price, shows the price field, the
  // expiration field and the "Place <type>" button, and never passes a decimal accessibility
  // value.
  test(`${type} at ${price} mounts the complete ${legacy ? 'legacy' : 'pinned'} panel with native-safe prices`, () => {
    // Draw the chosen panel version with sample data: BTCUSD with 2 decimals, the order type and
    // price, a stop-limit price a little above it, 0.01 lots, no SL/TP, and expiration and comment
    // shown.
    const render = () => renderToStaticMarkup(React.createElement(legacy ? feature.PendingContent : feature.PendingBody, {
      styles: {}, isDark: false, colors: { blue: '#00f', sellPrimary: '#f00', textMuted: '#888' },
      symbolHeader: { displaySymbol: 'BTCUSD', displayDecimals: 2 },
      components: { ChartTradeVolumeSlider: host, LiveTradeButtons: host },
      tabs: {},
      handlers: {},
      sheet: {
        chartTradeOrderType: type, chartTradePrice: price, chartTradeStopLimitPrice: price + 0.15,
        chartTradeComment: '', chartTradeCommentFocused: false,
        chartTradeVolumePrimaryDisplay: '0.01', chartTradeVolumeModeLabel: 'Lots',
        chartTradeVolumeDisplayMode: 'lots', chartTradeStopUnit: 'Price',
        chartTradeStopUnitOptions: ['Price', 'Pips', 'Currency'],
        chartPositionCandidates: [], chartPendingTimeInForce: 'GTC', chartPendingExpiry: null,
        chartPointSize: 0.01, chartProtectionTickSize: 0.01, chartTradeSlEnabled: false, chartTradeTpEnabled: false,
        tradeVolume: 0.01, tradeVolumeBounds: {}, accountCurrency: 'USD',
        showChartTradeExpiration: true, showChartTradeComment: true, useMtPendingTradeSheetLayout: true,
      },
    }));

    // The drawn panel must contain the key labels and must NOT render the live tick execution graph.
    const html = render();
    assert.ok(html.includes('Price'));
    assert.ok(html.includes('Expiration'));
    assert.ok(html.includes(`Place ${type}`));
    assert.ok(!html.includes('Live Tick Execution'));
    assert.ok(!html.includes('LIVE TICK EXECUTION'));
  });
}

test('chart SL/TP trade sheet omits LiveOrderTickExecutionGraph and avoids duplicate comment box layers', () => {
  const tradeFeatureSource = readFileSync('src/features/chart/components/ChartTradeFeature.tsx', 'utf8');
  const nativeChartSource = readFileSync('src/features/chart/ChartScreen.native.tsx', 'utf8');
  const stylesSource = readFileSync('src/features/chart/ChartScreen.styles.ts', 'utf8');
  assert.doesNotMatch(tradeFeatureSource, /LiveOrderTickExecutionGraph/);
  assert.doesNotMatch(nativeChartSource, /LiveOrderTickExecutionGraph/);
  assert.match(stylesSource, /chartTradeCommentEditorInlineInputWrap:\s*\{[\s\S]*borderWidth:\s*0,[\s\S]*backgroundColor:\s*'transparent'/);
  assert.match(stylesSource, /chartTradeCommentEditorInlineSubmitDisabled:\s*\{[\s\S]*backgroundColor:\s*'transparent',[\s\S]*borderWidth:\s*0/);

  // Comment editor scrolls cleanly above the keyboard on all Android & iOS devices and applies on checkmark tap.
  assert.match(nativeChartSource, /const scrollChartTradeCommentIntoView = useCallback\(/);
  assert.match(nativeChartSource, /chartTradeSheetScrollRef\.current\?\.scrollToEnd\(\{ animated \}\)/);
  assert.match(nativeChartSource, /keyboardWillChangeFrame/);
  assert.match(nativeChartSource, /onCommentContentSizeChange: scrollChartTradeCommentIntoView/);
  assert.match(tradeFeatureSource, /removeClippedSubviews=\{Platform\.OS === 'android' && !sheet\.chartTradeCommentFocused\}/);
  assert.match(tradeFeatureSource, /onContentSizeChange=\{\(\) => \{\s*if \(sheet\.chartTradeCommentFocused\) \{\s*handlers\.onCommentContentSizeChange\?\.\(\);/);
  assert.match(tradeFeatureSource, /accessibilityLabel=\{t\('Apply comment'\)\}\s*onPress=\{handlers\.onSubmitComment\}/);
});
