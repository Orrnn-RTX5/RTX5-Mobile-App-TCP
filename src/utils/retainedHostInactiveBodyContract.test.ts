/**
 * ============================================================================
 * FILE: src/utils/retainedHostInactiveBodyContract.test.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * This file tests the retained overlay host architecture used for instant sub-screen
 * transitions (Chart Actions, Quote Info, History Filter, Chart Settings, Chart
 * Config destinations, About Detail destinations, and Trade Position Actions):
 *   1. Retained launch shells keep their lightweight header bar mounted for
 *      instant visual feedback, but unmount heavy placeholder bodies when inactive.
 *   2. Retained interactive hosts keep their outer native `View` layer (`collapsable={false}`
 *      + `registerVisualApplier`) mounted, but unmount the full interactive inner
 *      screen when inactive.
 *   3. Host controllers invoke their native visual applier in the exact expected
 *      order (`visual` before `publish`, or after `revealMounted` for two-phase
 *      chart config destinations).
 *
 * UI NOTE:
 * This is a Node test file and does not render UI directly.
 * ============================================================================
 */

// Import strict assertion helpers from Node's built-in assert module.
import assert from 'node:assert/strict';

// Import readFileSync to inspect component source code on disk.
import { readFileSync } from 'node:fs';

// Import resolve to construct absolute paths from the project root.
import { resolve } from 'node:path';

// Import the built-in Node test runner function.
import test from 'node:test';

// Import the five retained host controllers to test their runtime visual/publish sequencing.
import { createChartConfigDestinationController } from '../features/chart/chartConfigDestinationController';
import { createChartSettingsHostController } from '../features/chart/chartSettingsHostController';
import { createHistoryFilterHostController } from '../features/history/historyFilterHostController';
import { createAboutDetailDestinationController } from '../features/settings/aboutDetailDestinationController';
import { createTradePositionActionHostController } from '../features/trade/tradePositionActionHostController';

// Helper to read a workspace-relative source file as a UTF-8 string.
const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

// Test 1: Verify `ChartActionLaunchShell` and `QuoteInfoLaunchShell` keep their header mounted but gate their body on `active`.
test('retained launch shells keep their instant header but drop inactive preview bodies', () => {
  const chartHost = readSource('src/features/chart/ChartActionLaunchHost.tsx');
  const chartShell = readSource('src/features/chart/ChartActionLaunchShell.tsx');
  const quoteHost = readSource('src/features/quotes/QuoteInfoLaunchHost.tsx');
  const quoteShell = readSource('src/features/quotes/QuoteInfoLaunchShell.tsx');

  assert.match(chartHost, /<ChartActionLaunchShell\s+active=\{visualActive\}/);
  assert.match(chartShell, /<View\s+style=\{\[\s*styles\.header/);

  // Objects and Indicators are the exceptions: they keep a display-only copy of their real page
  // (see objectsLaunchPageSource.test.ts and radialMenuInstantSource.test.ts). The placeholder
  // bodies still drop. Comment lines may sit between the branch and its first destination.
  assert.match(chartShell, /\{active \? \(\s*(?:\/\/[^\n]*\n\s*)*destination === 'calculator' \? \(/);
  const chartHeaderIndex = chartShell.search(/<View\s+style=\{\[\s*styles\.header/);
  const chartActiveIndex = chartShell.indexOf('{active ? (');
  assert.ok(chartHeaderIndex >= 0 && chartActiveIndex > chartHeaderIndex);

  assert.equal((quoteHost.match(/<QuoteInfoLaunchShell/g) ?? []).length, 3);
  assert.match(quoteHost, /active=\{propertiesActive\}/);
  assert.match(quoteHost, /active=\{statisticsActive\}/);
  assert.match(quoteHost, /active=\{detailsActive\}/);
  assert.match(quoteShell, /<View\s+style=\{\[\s*styles\.header/);
  assert.match(quoteShell, /\{active \? \(\s*<View style=\{styles\.body\}>/);
  const quoteHeaderIndex = quoteShell.search(/<View\s+style=\{\[\s*styles\.header/);
  const quoteActiveIndex = quoteShell.indexOf('{active ? (');
  assert.ok(quoteHeaderIndex >= 0 && quoteActiveIndex > quoteHeaderIndex);
});

// Test 2: Verify retained interactive hosts keep their outer native layer (`collapsable={false}`) but unmount inner screens when inactive.
test('inactive retained hosts keep native layers but unmount full interactive screens', () => {
  const historyHost = readSource('src/features/history/HistoryFilterHost.tsx');
  const chartSettingsHost = readSource('src/features/chart/ChartSettingsHost.tsx');
  const chartConfigHost = readSource('src/features/chart/ChartConfigDestinationHost.tsx');
  const aboutHost = readSource('src/features/settings/AboutDetailDestinationHost.tsx');
  const tradeHost = readSource('src/features/trade/TradePositionActionHost.tsx');

  // Every retained host must register a native visual applier and prevent Android view flattening.
  for (const source of [historyHost, chartSettingsHost, chartConfigHost, aboutHost, tradeHost]) {
    assert.match(source, /registerVisualApplier/);
    assert.match(source, /collapsable=\{false\}/);
  }

  assert.match(historyHost, /\{active \? \(\s*<IosRetainedSlideLayer[\s\S]*<HistoryFilterScreen[\s\S]*hostedActive/);
  assert.match(chartSettingsHost, /\{active \? \(\s*<IosRetainedSlideLayer[\s\S]*<ChartSettingsScreen[\s\S]*hostedActive/);

  assert.match(
    chartConfigHost,
    /const mounted = snapshot\.visible && snapshot\.destination === destination/,
  );

  assert.match(chartConfigHost, /\{mounted \? \(\s*<View[\s\S]*onLayout=/);
  assert.match(chartConfigHost, /hostedActive=\{active\}/);
  for (const destination of ['schema-colors', 'price-source', 'open-order-mode', 'alerts']) {
    assert.match(chartConfigHost, new RegExp(`\\{destination === '${destination}' \\? \\(`));
  }

  assert.match(aboutHost, /const active = snapshot\.visible && snapshot\.destination === destination;/);
  assert.match(aboutHost, /\{active \? \(\s*<IosRetainedSlideLayer/);
  for (const destination of ['privacy-policy', 'account-deletion', 'contact-developer']) {
    assert.match(aboutHost, new RegExp(`\\{destination === '${destination}' \\? \\(`));
  }

  assert.match(tradeHost, /\{active \? \(\s*<IosRetainedSlideLayer/);
  for (const destination of ['close', 'close-by', 'modify']) {
    assert.match(tradeHost, new RegExp(`\\{destination === '${destination}' \\? \\(`));
  }

  assert.doesNotMatch(tradeHost, /useState|latched|panelHidden/);
});

// Test 3: Verify the runtime event ordering (`visual` applier vs. store `publish`) for all five retained host controllers.
test('retained host controllers reveal wrappers only when their body is safe to show', () => {
  // Verify HistoryFilterHostController fires `visual` before `publish` on show and hide.
  const history = createHistoryFilterHostController();
  const historyEvents: string[] = [];
  history.registerVisualApplier((visible) => historyEvents.push(`visual:${visible}`));
  historyEvents.length = 0;
  history.subscribe(() => historyEvents.push(`publish:${history.getSnapshot().visible}`));
  history.show();
  assert.deepEqual(historyEvents, ['visual:true', 'publish:true']);
  historyEvents.length = 0;
  history.hide();
  assert.deepEqual(historyEvents, ['visual:false', 'publish:false']);

  // Verify ChartSettingsHostController fires `visual:true` before `publish:true`.
  const chartSettings = createChartSettingsHostController();
  const chartSettingsEvents: string[] = [];
  chartSettings.registerVisualApplier((visible) => chartSettingsEvents.push(`visual:${visible}`));
  chartSettingsEvents.length = 0;
  chartSettings.subscribe(() => chartSettingsEvents.push(`publish:${chartSettings.getSnapshot().visible}`));
  chartSettings.show();
  assert.deepEqual(chartSettingsEvents, ['visual:true', 'publish:true']);

  // Verify ChartConfigDestinationController publishes `ready:false` first, then fires `visual` when `revealMounted` is called.
  const chartConfig = createChartConfigDestinationController();
  const chartConfigEvents: string[] = [];
  chartConfig.registerVisualApplier((destination) => chartConfigEvents.push(`visual:${destination}`));
  chartConfigEvents.length = 0;
  chartConfig.subscribe(() => {
    const current = chartConfig.getSnapshot();
    chartConfigEvents.push(`publish:${current.destination}:${current.ready}`);
  });

  const chartConfigRevision = chartConfig.show('alerts');
  assert.deepEqual(chartConfigEvents, ['publish:alerts:false']);
  chartConfigEvents.length = 0;
  assert.equal(chartConfig.revealMounted(chartConfigRevision), true);
  assert.deepEqual(chartConfigEvents, ['visual:alerts', 'publish:alerts:true']);

  // Verify AboutDetailDestinationController fires `visual` before `publish`.
  const about = createAboutDetailDestinationController();
  const aboutEvents: string[] = [];
  about.registerVisualApplier((destination) => aboutEvents.push(`visual:${destination}`));
  aboutEvents.length = 0;
  about.subscribe(() => aboutEvents.push(`publish:${about.getSnapshot().destination}`));
  about.show('privacy-policy');
  assert.deepEqual(aboutEvents, ['visual:privacy-policy', 'publish:privacy-policy']);

  // Verify TradePositionActionHostController fires `visual:true` before `publish:modify`.
  const trade = createTradePositionActionHostController();
  const tradeEvents: string[] = [];
  trade.registerVisualApplier((visible) => tradeEvents.push(`visual:${visible}`));
  tradeEvents.length = 0;
  trade.subscribe(() => tradeEvents.push(`publish:${trade.getSnapshot().destination}`));
  trade.show('modify', 'position-1');
  assert.deepEqual(tradeEvents, ['visual:true', 'publish:modify']);
});
