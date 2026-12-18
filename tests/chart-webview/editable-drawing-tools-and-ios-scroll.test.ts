import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseChartBridgeMessage } from '../../src/features/chart/chartWebViewBoundary';

const readSource = (relativePath: string) =>
  readFileSync(resolve(process.cwd(), relativePath), 'utf8');

test('chartWebViewBoundary accepts DRAWING_SELECTION_CHANGED with string or null id and rejects malformed payloads', () => {
  const selected = parseChartBridgeMessage(
    JSON.stringify({
      type: 'DRAWING_SELECTION_CHANGED',
      selectedDrawingId: 'drawing-long-1',
      drawing: { id: 'drawing-long-1', kind: 'prediction' },
    }),
  );
  assert.ok(selected, 'valid DRAWING_SELECTION_CHANGED with string id should pass');
  assert.equal(selected.selectedDrawingId, 'drawing-long-1');

  const cleared = parseChartBridgeMessage(
    JSON.stringify({
      type: 'DRAWING_SELECTION_CHANGED',
      selectedDrawingId: null,
      drawing: null,
    }),
  );
  assert.ok(cleared, 'valid DRAWING_SELECTION_CHANGED with null id should pass');
  assert.equal(cleared.selectedDrawingId, null);

  const malformedId = parseChartBridgeMessage(
    JSON.stringify({
      type: 'DRAWING_SELECTION_CHANGED',
      selectedDrawingId: 12345,
    }),
  );
  assert.equal(malformedId, null, 'non-string selectedDrawingId must be dropped');

  const malformedDrawing = parseChartBridgeMessage(
    JSON.stringify({
      type: 'DRAWING_SELECTION_CHANGED',
      selectedDrawingId: 'drawing-long-1',
      drawing: ['not', 'an', 'object'],
    }),
  );
  assert.equal(malformedDrawing, null, 'array drawing payload must be dropped');
});

test('ChartScreen.native wires floating selection bar, in-place drawing updates, and iOS scroll optimizations', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');

  // Selection change bridge & floating bar
  assert.match(chartSource, /msg\.type === 'DRAWING_SELECTION_CHANGED'/);
  assert.match(chartSource, /<ChartDrawingSelectionBar[\s\S]*onUpdateDrawing=\{handleUpdateSelectedDrawing\}/);
  assert.match(chartSource, /updateDrawingById\(/);
  assert.match(chartSource, /duplicateSelectedDrawing\(\)/);
  assert.match(chartSource, /onEditProperties:/);
  assert.match(chartSource, /onDuplicate:\s*handleDuplicateSelectedDrawing/);

  // iOS chart scroll / WebView IPC optimizations (bounded 200ms deferral cap + 66ms coalescing)
  assert.match(
    chartSource,
    /Platform\.OS === 'ios' &&\s*isIosScrollPaused\(\) &&\s*!chartTradeLineDragActiveRef\.current &&[\s\S]{0,120}sinceLastIosPaint < 200[\s\S]{0,40}livePaintTimer = setTimeout\(flushCanonicalLivePaint, 66\);\s*return;/,
  );
  assert.match(
    chartSource,
    /if \(Platform\.OS === 'ios'\) \{\s*if \(!chartTradeLineDragActiveRef\.current && \(chartViewportTouchActiveRef\.current \|\| isIosScrollPaused\(\)\)\) \{\s*livePaintTimer = setTimeout\(flushCanonicalLivePaint, 66\);\s*return;\s*\}/,
  );
  assert.match(
    chartSource,
    /const nextSeparatorKey = `\$\{chartReadyEpoch\}:\$\{periodSeparatorPayloadSignature\}`;\s*if \(lastInjectedPeriodSeparatorKeyRef\.current === nextSeparatorKey\) \{\s*return;\s*\}/,
  );
  assert.match(
    chartSource,
    /!webViewRef\.current[\s\S]{0,80}!isAppForegroundRef\.current[\s\S]{0,80}Platform\.OS === 'ios' && chartViewportTouchActiveRef\.current/,
  );
  assert.match(
    chartSource,
    /Platform\.OS === 'ios' \? \(\{ delaysContentTouches: false \} as object\) : undefined/,
  );
});

test('ChartDrawingSelectionBar supports Long/Short Position levels and all drawing property controls', () => {
  const barSource = readSource('src/features/chart/components/ChartDrawingSelectionBar.tsx');

  assert.match(barSource, /drawingSupportsPositionPlanEditor/);
  assert.match(barSource, /applyPositionPlanPatch/);
  assert.match(barSource, /resetPositionPlan/);
  assert.match(barSource, /Take Profit/);
  assert.match(barSource, /Entry/);
  assert.match(barSource, /Stop Loss/);
  assert.match(barSource, /Risk %/);
  assert.match(barSource, /applyDrawingStylePatch/);
  assert.match(barSource, /DRAWING_STYLE_COLOR_SWATCHES/);
  assert.match(barSource, /DRAWING_STYLE_LINE_STYLE_OPTIONS/);
  assert.match(barSource, /DRAWING_STYLE_EXTEND_MODE_OPTIONS/);
  assert.match(barSource, /onDuplicate/);
  assert.match(barSource, /onToggleLock/);
  assert.match(barSource, /onHide/);
  assert.match(barSource, /onDelete/);
  assert.match(barSource, /onDeselect/);
});
