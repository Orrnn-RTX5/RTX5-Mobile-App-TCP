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

  // Chart styles enforce explicit lineHeight and TEXT_METRICS on symbolText and symbolSubText,
  // and prohibit percentage maxWidth:'100%', flexShrink:1, or negative marginLeft inside the
  // auto-width position:'absolute' overlay container (which collapses symbolText to 0px beside
  // the flexShrink:0 dropdown chevron on RN 0.88 Android Fabric / Yoga 3.x).
  assert.match(chartStyles, /symbolText:\s*\{[\s\S]*lineHeight:\s*LINE_HEIGHT\.md[\s\S]*flexShrink:\s*0[\s\S]*maxWidth:\s*\d+[\s\S]*\.\.\.TEXT_METRICS/);
  assert.match(chartStyles, /symbolSubText:\s*\{[\s\S]*lineHeight:\s*LINE_HEIGHT\.xs[\s\S]*flexShrink:\s*0[\s\S]*maxWidth:\s*\d+[\s\S]*\.\.\.TEXT_METRICS/);
  assert.match(chartStyles, /chartTradeSheetSymbolText:\s*\{[\s\S]*flexShrink:\s*0[\s\S]*maxWidth:\s*\d+/);
  assert.match(chartStyles, /chartOverlaySymbolSection:\s*\{[\s\S]*maxWidth:\s*\d+[\s\S]*alignItems:\s*'flex-start'/);

  const extractStyleBlock = (source: string, key: string) => {
    const match = source.match(new RegExp(`${key}:\\s*\\{([\\s\\S]*?)\\n\\s*\\},`));
    if (!match) {
      throw new Error(`style block ${key} must exist`);
    }
    return match[1];
  };

  for (const key of ['symbolSection', 'symbolSectionContent', 'symbolNameRow', 'symbolMetaRow', 'chartTradeSheetSymbolButton']) {
    const block = extractStyleBlock(chartStyles, key);
    assert.doesNotMatch(block, /maxWidth:\s*'100%'/, `${key} must not use percentage maxWidth:'100%' inside auto-width overlay`);
    assert.doesNotMatch(block, /flexShrink:\s*1\b/, `${key} must not flexShrink:1 inside auto-width overlay`);
    assert.doesNotMatch(block, /marginLeft:\s*-/, `${key} must not apply negative marginLeft`);
  }

  // Main overlay renders symbolText directly inside a single flat collapsable={false} symbolNameRow
  // without nested flexShrink:1 wrappers or Android ShadowStyleSpan / ReactOpacitySpan layers,
  // and keeps the symbolNameRow (ticker + chevron) unconditionally rendered so toggling showTicker
  // can never blank out the active symbol dropdown on the chart.
  assert.match(overlayBlock, /collapsable=\{false\}\s+style=\{styles\.symbolNameRow\}>\s*<Text/);
  const symbolNameRowPos = overlayBlock.indexOf('style={styles.symbolNameRow}');
  assert.ok(symbolNameRowPos > 0, 'symbolNameRow must exist in overlayBlock');
  assert.doesNotMatch(
    overlayBlock.slice(0, symbolNameRowPos),
    /chartDisplay\.showTicker\s*\?/,
    'active symbolNameRow (symbol name + chevron) must never be hidden when showTicker is false',
  );
  assert.doesNotMatch(overlayBlock, /flexShrink:\s*1\b/, 'overlay symbol row must not wrap symbolText in a flexShrink:1 view');
  assert.match(overlayBlock, /Platform\.OS === 'android'\s*\?\s*null\s*:/, 'Android symbolText must omit ShadowStyleSpan and ReactOpacitySpan');
  assert.match(overlayBlock, /maxFontSizeMultiplier=\{1\.2\}/, 'symbolText must bound Android system font scale');

  // Split-chart auxiliary header also pins symbolText and fullNameText with flexShrink:0 + numeric maxWidth.
  assert.match(auxHeaderCode, /symbolText:\s*\{[\s\S]*flexShrink:\s*0[\s\S]*maxWidth:\s*\d+/);
  assert.match(auxHeaderCode, /fullNameText:\s*\{[\s\S]*flexShrink:\s*0[\s\S]*maxWidth:\s*\d+/);

  // OHLC row under the symbol dropdown shows only O/H/L/C (never a V: volume readout line below OHLC)
  // and keeps all 4 values (including C: close) on a single non-wrapping line.
  const ohlcRowStart = chartNative.indexOf('const ChartLiveOhlcRow =');
  const ohlcRowEnd = chartNative.indexOf('type ChartManualPriceScaleSnapshot', ohlcRowStart);
  assert.ok(ohlcRowStart > 0 && ohlcRowEnd > ohlcRowStart, 'ChartLiveOhlcRow must exist');
  const ohlcRowBlock = stripComments(chartNative.slice(ohlcRowStart, ohlcRowEnd));
  assert.doesNotMatch(ohlcRowBlock, /label:\s*'V'/, 'ChartLiveOhlcRow must not render V: volume below OHLC');
  assert.doesNotMatch(ohlcRowBlock, /\badjustsFontSizeToFit\b/, 'ChartLiveOhlcRow must not use adjustsFontSizeToFit inside auto-width overlay');
  assert.match(ohlcRowBlock, /numberOfLines=\{1\}\s*maxFontSizeMultiplier=\{1\.05\}/);

  const symbolOhlcRowBlock = extractStyleBlock(chartStyles, 'symbolOhlcRow');
  assert.match(symbolOhlcRowBlock, /flexWrap:\s*'nowrap'/);
  assert.doesNotMatch(symbolOhlcRowBlock, /flexWrap:\s*'wrap'/);

  const auxOhlcRowBlock = extractStyleBlock(auxHeaderCode, 'ohlcRow');
  assert.match(auxOhlcRowBlock, /flexWrap:\s*'nowrap'/);
  assert.doesNotMatch(auxOhlcRowBlock, /flexWrap:\s*'wrap'/);
});
