import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { createChartActionLaunchController } from '../chartActionLaunchController';

// Measured on a phone (dev build) before these changes: the radial ring appeared about 170 ms
// after a chart tap, stayed on screen 100 to 160 ms after an option tap, and Indicators opened
// after about 350 ms. The ring now shows and hides on the native side in the same touch, chart
// touches no longer redraw the whole chart screen, and Indicators opens through a pre-built copy.

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
const radialSource = readSource('src/features/chart/components/ChartTapRadialMenu.tsx');
const indicatorsSource = readSource('src/features/chart/IndicatorsScreen.tsx');
const shellSource = readSource('src/features/chart/ChartActionLaunchShell.tsx');
const hostSource = readSource('src/features/chart/ChartActionLaunchHost.tsx');

test('closing the radial hides its native layer before the chart screen redraws', () => {
  assert.match(
    chartSource,
    /const closeChartTapMenu = useCallback\(\(\) => \{\s*chartTapMenuOpenedAtRef\.current = null;\s*chartTapRadialMenuRef\.current\?\.hideNow\(\);\s*setChartTapMenuAnchor\(null\);\s*\}, \[\]\);/,
  );

  assert.match(chartSource, /<ChartTapRadialMenu[\s\S]*?ref=\{chartTapRadialMenuRef\}/);

  // The ring hides itself on an option tap, before the option's own work.
  assert.match(
    radialSource,
    /const handleActionItemPress = React\.useCallback\(\(event: any, onPress: \(\) => void\) => \{\s*event\.stopPropagation\?\.\(\);[\s\S]*?hideLayerNow\(\);\s*onPress\(\);/,
  );

  // hideNow hides natively, then React agrees through local state (a redraw of the ring only).
  const hide = radialSource.slice(
    radialSource.indexOf('const hideLayerNow = React.useCallback'),
    radialSource.indexOf('const showLayerNow = React.useCallback'),
  );

  assert.match(hide, /layerRef\.current\?\.setNativeProps\(\{\s*style: \[styles\.layer, styles\.layerHidden\],\s*pointerEvents: 'none'/);
  assert.match(hide, /setNativeHiddenAnchor\(openAnchor\);/);
  assert.match(radialSource, /const visible = visibleProp && anchor !== nativeHiddenAnchor;/);
});

test('a chart tap shows the ring natively before the chart screen redraws for the open', () => {
  const chartTapBranch = chartSource.slice(
    chartSource.indexOf("} else if (msg.type === 'CHART_TAP')"),
    chartSource.indexOf("} else if (msg.type === 'CHART_DOUBLE_TAP')"),
  );

  assert.match(
    chartTapBranch,
    /if \(chartTapMenuAnchor === null\) \{[\s\S]*settleChartViewportTouchForRadialOpen\(\);[\s\S]*chartTapRadialMenuRef\.current\?\.showNow\(nextAnchor\);\s*\}\s*setChartTapMenuAnchor/,
  );

  const show = radialSource.slice(
    radialSource.indexOf('const showLayerNow = React.useCallback'),
    radialSource.indexOf('React.useImperativeHandle('),
  );

  assert.match(show, /if \(parentOpenAnchorRef\.current !== null\) \{\s*return false;\s*\}/);
  assert.match(show, /applyMenuPosition\(position\.left, position\.top, 'nativeOnly'\);/);
  assert.match(show, /nativeOpenedAnchorRef\.current = nextAnchor;[\s\S]*startEntranceAnimation\(\);/);

  // The opening effect keeps that animation instead of restarting it for the same open.
  assert.match(
    radialSource,
    /if \(nativeOpenedAnchorRef\.current === anchor\) \{\s*nativeOpenedAnchorRef\.current = null;\s*return;\s*\}\s*entranceProgress\.setValue\(0\);/,
  );

  assert.match(radialSource, /\(\) => \(\{ hideNow: hideLayerNow, showNow: showLayerNow \}\)/);
});

test('chart touches are tracked in a ref and never redraw the chart screen', () => {
  assert.doesNotMatch(chartSource, /setChartViewportTouchActive|const \[chartViewportTouchActive/);
  assert.match(chartSource, /const chartViewportTouchActiveRef = useRef\(false\);/);
});

test('Indicators opens through a pre-built display-only copy of its page', () => {
  const handler = chartSource.slice(
    chartSource.indexOf('const handleRadialOpenIndicators = useCallback'),
    chartSource.indexOf('const handleRadialOpenSymbolPicker = useCallback'),
  );

  assert.match(handler, /closeChartTapMenu\(\);[\s\S]*const launchRevision = showChartActionLaunch\('indicators', ''\);\s*scheduleChartActionLaunchNavigation\(launchRevision, \(\) => \{[\s\S]*router\.push\('\/chart\/indicators'\);[\s\S]*hideChartActionLaunch\(launchRevision\);/);

  assert.match(hostSource, /'indicators',\r?\n\];/);
  assert.match(hostSource, /indicators: '\/chart\/indicators',/);
  assert.match(shellSource, /destination === 'indicators' \? \(\s*<IndicatorsLaunchBody active=\{active\} header=\{header\} onBack=\{onBack\} \/>/);
  assert.match(shellSource, /return built \|\| active \? <IndicatorsLaunchPage onBack=\{onBack\} \/> : header;/);

  // One page view for both; the copy neither scrolls nor takes row taps.
  assert.match(indicatorsSource, /export const IndicatorsLaunchPage = memo\(function IndicatorsLaunchPage\(/);
  assert.match(indicatorsSource, /<IndicatorsPage displayOnly onBack=\{onBack\} onSelect=\{ignoreIndicatorSelection\} \/>/);
  assert.match(indicatorsSource, /pointerEvents=\{displayOnly \? 'none' : 'auto'\}\s*scrollEnabled=\{!displayOnly\}/);
  assert.equal(indicatorsSource.match(/INDICATOR_SECTIONS\.map/g)?.length, 1);

  // The real screen removes the copy once focused and laid out, for the launch that opened it.
  assert.match(indicatorsSource, /useState\(\(\) => getVisibleChartActionLaunchRevision\('indicators'\)\)/);
  assert.match(indicatorsSource, /scheduleChartActionLaunchCovered\('indicators', launchRevision\);/);
  assert.match(indicatorsSource, /onLayout=\{handleBodyLayout\}/);
});

test('a page reads the revision of its own visible launch cover only', () => {
  const controller = createChartActionLaunchController();
  const revisionFor = (destination: 'indicators' | 'objects') => {
    const snapshot = controller.getSnapshot();
    return snapshot.visible && snapshot.destination === destination ? snapshot.revision : undefined;
  };

  assert.equal(revisionFor('indicators'), undefined);
  const revision = controller.show('indicators', 'XAUUSD');
  assert.equal(revisionFor('indicators'), revision);
  assert.equal(revisionFor('objects'), undefined);
  controller.hide(revision);
  assert.equal(revisionFor('indicators'), undefined);

  // The exported helper uses exactly this rule.
  const controllerSource = readSource('src/features/chart/chartActionLaunchController.ts');
  assert.match(
    controllerSource,
    /export function getVisibleChartActionLaunchRevision\([\s\S]*return snapshot\.visible && snapshot\.destination === destination \? snapshot\.revision : undefined;/,
  );
});
