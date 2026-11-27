import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

const stripComments = (source: string) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

test('Android chart top-left symbol dropdown header avoids adjustsFontSizeToFit collapse', () => {
  const chartNative = readSource('src/features/chart/ChartScreen.native.tsx');
  const chartStyles = readSource('src/features/chart/ChartScreen.styles.ts');
  const auxHeader = readSource('src/features/chart/components/ChartSymbolHeaderOverlay.tsx');
  const tradeFeature = readSource('src/features/chart/components/ChartTradeFeature.tsx');

  // Main chart top-left overlay symbol block: must use ellipsizeMode="tail" and never adjustsFontSizeToFit
  // because RN 0.88 Android Fabric TextLayoutManager passes YogaMeasureMode.EXACTLY with NaN width
  // inside auto-width (alignSelf: 'flex-start' / position: 'absolute') rows, collapsing the ticker.
  const overlayStart = chartNative.indexOf('styles.chartOverlaySymbolSection');
  const overlayEnd = chartNative.indexOf('ChartLiveOhlcRow', overlayStart);
  assert.ok(overlayStart > 0 && overlayEnd > overlayStart, 'overlay symbol section must exist');
  const overlayBlock = stripComments(chartNative.slice(overlayStart, overlayEnd));

  assert.doesNotMatch(overlayBlock, /\badjustsFontSizeToFit\b/, 'chart overlay symbol/name must not use adjustsFontSizeToFit');
  assert.match(overlayBlock, /styles\.symbolText[\s\S]*numberOfLines=\{1\}[\s\S]*ellipsizeMode="tail"[\s\S]*\{displaySymbol\}/);
  assert.match(overlayBlock, /styles\.symbolSubText[\s\S]*numberOfLines=\{1\}[\s\S]*ellipsizeMode="tail"[\s\S]*\{symbolName\}/);
  assert.doesNotMatch(overlayBlock, /minHeight:\s*'auto'/);

  // Split-chart auxiliary window header: same protection.
  const auxHeaderCode = stripComments(auxHeader);
  assert.doesNotMatch(auxHeaderCode, /\badjustsFontSizeToFit\b/, 'auxiliary chart symbol header must not use adjustsFontSizeToFit');
  assert.match(auxHeaderCode, /styles\.symbolText[\s\S]*numberOfLines=\{1\}[\s\S]*ellipsizeMode="tail"[\s\S]*\{displaySymbol\}/);
  assert.match(auxHeaderCode, /styles\.fullNameText[\s\S]*numberOfLines=\{1\}[\s\S]*ellipsizeMode="tail"[\s\S]*\{fullName\}/);

  // Trade sheet symbol dropdown triggers in ChartScreen.native.tsx and ChartTradeFeature.tsx: same protection.
  const chartNativeCode = stripComments(chartNative);
  const tradeFeatureCode = stripComments(tradeFeature);
  assert.doesNotMatch(chartNativeCode, /styles\.chartTradeSheetSymbolText[^>]*adjustsFontSizeToFit/);
  assert.doesNotMatch(chartNativeCode, /styles\.chartTradeSheetSymbolMeta[^>]*adjustsFontSizeToFit/);
  assert.doesNotMatch(tradeFeatureCode, /styles\.chartTradeSheetSymbolText[^>]*adjustsFontSizeToFit/);
  assert.doesNotMatch(tradeFeatureCode, /styles\.chartTradeSheetSymbolMeta[^>]*adjustsFontSizeToFit/);

  // Chart styles enforce explicit lineHeight and TEXT_METRICS on symbolText and symbolSubText.
  assert.match(chartStyles, /symbolText:\s*\{[\s\S]*lineHeight:\s*LINE_HEIGHT\.md[\s\S]*\.\.\.TEXT_METRICS/);
  assert.match(chartStyles, /symbolSubText:\s*\{[\s\S]*lineHeight:\s*LINE_HEIGHT\.xs[\s\S]*\.\.\.TEXT_METRICS/);
});
