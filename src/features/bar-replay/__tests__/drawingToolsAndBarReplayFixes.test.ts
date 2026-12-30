import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ReplayChunkBuffer } from '../chunkBuffer';
import { SimulatedReplayBroker } from '../simulatedBroker';
import { assertLiveOrdersAllowed, isLiveTradingBlockedByReplay } from '../liveOrderGuard';
import type { ReplayCandle, ReplaySymbolSnapshot } from '../types';

const readSource = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8');

test('Drawing tools registry exposes all 27 selectable tools and 14 commands, and all D1-D11 fixes are wired', () => {
  const registrySrc = readSource('src/features/chart/drawingTools/index.ts');
  const mainToolsMatch = registrySrc.match(/export const DRAWING_TOOL_OPTIONS[^=]*=\s*\[([\s\S]*?)\];/);
  const sheetToolsMatch = registrySrc.match(/export const DRAWING_SHEET_OPTIONS[^=]*=\s*\[([\s\S]*?)\];/);
  const commandsMatch = registrySrc.match(/export const DRAWING_TOOL_COMMANDS[^=]*=\s*\[([\s\S]*?)\];/);
  assert.ok(mainToolsMatch && sheetToolsMatch && commandsMatch);
  const mainCount = (mainToolsMatch[1].match(/\b\w+DrawingTool\b/g) ?? []).length;
  const extraCount = (sheetToolsMatch[1].match(/\b\w+DrawingTool\b/g) ?? []).length;
  const commandCount = (commandsMatch[1].match(/\b\w+ToolAction\b/g) ?? []).length;
  assert.equal(mainCount + extraCount, 27, 'Expected 27 selectable drawing tools');
  assert.equal(commandCount, 14, 'Expected 14 drawing tool commands');

  // D1 & D2: Ellipse and HighlightBox early-return off-screen, draw unclamped, and clear/recompute cached box in PaneView.update.
  const ellipseSrc = readSource('src/features/chart/drawingTools/runtime/ellipseRuntime.ts');
  assert.match(ellipseSrc, /box\.right < -2 \|\| box\.left > paneWidth \+ 2/);
  assert.match(ellipseSrc, /var left = box\.left \* ratioX;/);
  assert.match(ellipseSrc, /this\._geometry = \{ p1: p1, p2: p2, box: null \};/);

  const highlightSrc = readSource('src/features/chart/drawingTools/runtime/highlightBoxRuntime.ts');
  assert.match(highlightSrc, /box\.right < -2 \|\| box\.left > paneWidth \+ 2/);
  assert.match(highlightSrc, /var left = box\.left \* ratioX;/);
  assert.match(highlightSrc, /var nextBox =[\s\S]*: null;\s*this\._geometry = \{ p1: p1, p2: p2, box: nextBox \};/);

  // D2 & D11: FibZone clears cached range and honors reverse in calculateFibPrice.
  const fibSrc = readSource('src/features/chart/drawingTools/runtime/fibZoneRuntime.ts');
  assert.match(fibSrc, /function calculateFibPrice\(anchorA, anchorB, levelValue, reverse\)/);
  assert.match(fibSrc, /var effectiveLevel = reverse \? \(1 - levelValue\) : levelValue;/);
  assert.match(fibSrc, /range: null \};/);

  // D2 & D7: ParallelChannel, GannFan, TextLevel clear stale derived geometry; multi-point tools implement _resetDrawingSession.
  const pcSrc = readSource('src/features/chart/drawingTools/runtime/parallelChannelRuntime.ts');
  assert.match(pcSrc, /channel: null/);
  assert.match(pcSrc, /ParallelChannelTool\.prototype\._resetDrawingSession = function \(\) \{\s*this\._points = \[\];\s*\};/);

  assert.match(readSource('src/features/chart/drawingTools/runtime/gannFanRuntime.ts'), /rays: null/);
  assert.match(readSource('src/features/chart/drawingTools/runtime/textLevelRuntime.ts'), /labelBox: null, lineRange: null/);
  assert.match(
    readSource('src/features/chart/drawingTools/runtime/patternPathRuntime.ts'),
    /PatternTool\.prototype\._resetDrawingSession = function \(\) \{\s*this\._points = \[\];\s*\};/,
  );
  assert.match(
    readSource('src/features/chart/drawingTools/runtime/pitchforkRuntime.ts'),
    /PitchforkTool\.prototype\._resetDrawingSession = function \(\) \{\s*this\._points = \[\];\s*\};/,
  );

  // D4, D6, D9, D10: Enhanced drawing manager filled-shape body pan protection, Undo after Hide All, lock refresh, pinch undo cleanup.
  const mgrSrc = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');
  assert.match(mgrSrc, /_isFilledShapeBodyHit/);
  assert.match(mgrSrc, /!this\._isFilledShapeBodyHit\(browseHit\)/);
  assert.match(mgrSrc, /this\._hidden = nextRecords\.length > 0 && nextRecords\.every\(/);
  assert.match(mgrSrc, /this\._refreshRecordPresentationVisibility\(\);/);
  assert.match(mgrSrc, /_gestureUndoDepthBaseline/);

  // D8: ChartWebViewHtml initChart invokes real setDrawingsLocked / setDrawingsHidden methods.
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(htmlSrc, /window\._drawingManager\.setDrawingsLocked === 'function'/);
  assert.match(htmlSrc, /window\._drawingManager\.setDrawingsHidden === 'function'/);
  assert.doesNotMatch(htmlSrc, /window\._drawingManager\.setLocked\b/);
  assert.doesNotMatch(htmlSrc, /window\._drawingManager\.setHidden\b/);

  // D3 & D5: ChartScreen deduplicates cross-timeframe symbol drawings cleanly and isolates chartHideAll from unrelated controls.
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartSrc, /deduplicatedCrossTimeframeDrawings/);
  assert.match(chartSrc, /lastBridgedChartHideAllRef/);
});

test('R1: ReplayChunkBuffer never leaks disjoint present-day seedBars past historical cut cursor', async () => {
  const historicalBaseSec = 1_700_000_000;
  const presentBaseSec = 1_770_000_000; // ~2.2 years later

  const historicalBars: ReplayCandle[] = Array.from({ length: 10 }, (_, idx) => ({
    time: historicalBaseSec + idx * 60,
    open: 1.1 + idx * 0.0001,
    high: 1.1005 + idx * 0.0001,
    low: 1.0995 + idx * 0.0001,
    close: 1.1002 + idx * 0.0001,
    volume: 100,
  }));
  const disjointPresentTail: ReplayCandle[] = Array.from({ length: 5 }, (_, idx) => ({
    time: presentBaseSec + idx * 60,
    open: 1.25 + idx * 0.0001,
    high: 1.2505 + idx * 0.0001,
    low: 1.2495 + idx * 0.0001,
    close: 1.2502 + idx * 0.0001,
    volume: 200,
  }));

  const buffer = new ReplayChunkBuffer({
    symbol: 'EURUSD',
    baseTimeframe: 'M1',
    fetcher: {
      fetchCandles: async (req) => {
        // Return only historical warmup bars up to historicalBaseSec + 5*60; no forward bars available.
        if (typeof req.to === 'number' && req.to <= historicalBaseSec + 1000) {
          return historicalBars.filter((b) => b.time <= req.to!);
        }
        return [];
      },
    },
  });

  const cutSec = historicalBaseSec + 5 * 60;
  const res = await buffer.loadInitialWindow(cutSec, 10, {
    seedBars: disjointPresentTail,
    awaitForwardBuffer: false,
  });

  assert.equal(res.actualCursorSec, cutSec);
  // Step 1 must NOT jump 2 years forward into disjoint present-day seedBars!
  const step1 = buffer.getNextStepSlice(cutSec, 60);
  assert.equal(step1.bars.length, 0, 'Disjoint future seedBars must never leak as next replay step');
  const latestBuffered = buffer.getLatestBufferedTimeSec();
  assert.ok(latestBuffered !== null && latestBuffered <= cutSec, `Expected latest <= ${cutSec}, got ${latestBuffered}`);
  buffer.dispose();
});

test('R3, R4, R5, R6, R7: Bar Replay guards live ticks/updates, restores countdown on exit, fixes USDJPY preview math, and validates modified pending orders', () => {
  // R3 & R5 in ChartWebViewHtml.
  const htmlSrc = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');
  assert.match(htmlSrc, /function updateTick\(tick\) \{\s*if \(replayModeActive\) return;/);
  assert.match(htmlSrc, /function updateLiveTick\(update\) \{\s*if \(replayModeActive\) return;/);
  assert.match(htmlSrc, /if \(replayModeActive && updateOptions\.replayMode !== true\) \{\s*return false;\s*\}/);
  assert.match(htmlSrc, /_preReplayCandleCountdownActive/);

  // R4 & R5 in useChartScreenReplayBridge and ChartScreen.
  const bridgeSrc = readSource('src/features/bar-replay/useChartScreenReplayBridge.ts');
  assert.match(bridgeSrc, /availablePaneIds/);
  assert.match(bridgeSrc, /onReplayExitedRef\.current\?\.\(\)/);
  const chartSrc = readSource('src/features/chart/ChartScreen.native.tsx');
  assert.match(chartSrc, /liveDrawings: chartDrawingRecords/);
  assert.match(chartSrc, /onReplayExited: handleReplayExited/);

  // R6: USDJPY base_account PnL conversion in ReplayTradeOverlays.
  const overlaySrc = readSource('src/features/bar-replay/components/ReplayTradeOverlays.tsx');
  assert.match(overlaySrc, /parseSymbolBaseQuote/);
  assert.match(overlaySrc, /isCurrencyEquivalent\(parsed\.base, cur\)/);
  assert.match(overlaySrc, /rawDelta \/ num/);

  // R7: SimulatedReplayBroker.modifyPendingOrder enforces side-vs-quote rules & USDJPY computePnL divides by closePrice.
  const snapshot: ReplaySymbolSnapshot = {
    symbol: 'USDJPY',
    digits: 3,
    tickSize: 0.001,
    contractSize: 100_000,
    lotDivisor: 1,
    minVolume: 0.01,
    maxVolume: 100,
    volumeStep: 0.01,
    stopsLevel: 0,
    spreadPoints: 20,
    accountCurrency: 'USD',
    quoteToAccountRate: 1,
    leverage: 100,
    commissionPerLot: 0,
  };
  const broker = new SimulatedReplayBroker(snapshot);
  broker.syncFromBar({ time: 1_700_000_000, open: 150.0, high: 150.1, low: 149.9, close: 150.0, volume: 10 });
  // 0.1 lot USDJPY bought at 150.00, closed at 151.00 = (1.0 * 0.1 * 100_000) / 151.00 = $66.23 (NOT $10,000!).
  const pnlUsd = broker.computePnL('BUY', 150.0, 151.0, 0.1);
  assert.ok(pnlUsd > 65 && pnlUsd < 67, `Expected ~$66.23 USDJPY PnL, got ${pnlUsd}`);

  // Place valid BUY_LIMIT below ask (150.02), then reject invalid modify above ask.
  const pending = broker.placePendingOrder({
    type: 'BUY_LIMIT',
    volume: 0.1,
    price: 149.5,
    isPlaying: false,
  });
  assert.throws(
    () => broker.modifyPendingOrder({ orderId: pending.id, price: 150.5, isPlaying: false }),
    /BUY LIMIT price must be below current Ask/,
  );
  const updated = broker.modifyPendingOrder({ orderId: pending.id, price: 149.4, isPlaying: false });
  assert.equal(updated.price, 149.4);

  // Live order guard stays false when idle.
  assert.equal(isLiveTradingBlockedByReplay(), false);
  assert.doesNotThrow(() => assertLiveOrdersAllowed('test'));
});
