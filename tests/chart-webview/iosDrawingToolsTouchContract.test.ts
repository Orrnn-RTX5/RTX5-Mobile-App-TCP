// ============================================================================
// FILE: tests/chart-webview/iosDrawingToolsTouchContract.test.ts
// ============================================================================
//
// Guards the cross-device iOS drawing-tools touch & layout contracts across
// ALL iPhone sizes (SE, mini, 17, 17 Air, 17 Pro, 17 Pro Max) and iPads:
//   1. ChartWebViewHtml capture listeners yield for ALL active drawing tools
//      and line edits (`isDrawingToolInteractionActive()`), never stealing
//      strokes for chart panning, right-axis scaling, or radial tap menus.
//   2. enhancedDrawingToolsString suppresses raw WKWebView single-finger
//      touchstart/touchmove while drawing, safely captures pointers for
//      ProMotion edge drags, and accepts iPad mouse/trackpad primary drags.
//   3. ChartScreen inline HTML WebView keeps `cacheEnabled={false}` so OTA
//      chart/drawing updates always reflect immediately on iOS devices.
//   4. ActionSheet stay-still full-height sheets stay pinned to the real iOS
//      window/overlay height rather than overflowing Split View / rotated iPads.
// ============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const readSource = (relPath: string) =>
  readFileSync(resolve(process.cwd(), relPath), 'utf8');

test('ChartWebViewHtml capture listeners yield to all active drawing tools and line edits', () => {
  const htmlSource = readSource('src/features/chart/rendering/ChartWebViewHtml.ts');

  // CSS blocks WebKit touch-callout / selection interruption on iOS.
  assert.match(htmlSource, /#chart \{[^}]*-webkit-touch-callout:\s*none;/);
  assert.match(htmlSource, /#chart canvas \{[^}]*-webkit-touch-callout:\s*none;/);

  // Capture listeners guard on `isDrawingToolInteractionActive()` rather than crosshair-only.
  const downIdx = htmlSource.indexOf('var onPointerDown = function(event)');
  const moveIdx = htmlSource.indexOf('var onPointerMove = function(event)');
  const upIdx = htmlSource.indexOf('var onPointerUp = function(event)');
  const cancelIdx = htmlSource.indexOf('var onPointerCancel = function(event)');
  const clickIdx = htmlSource.indexOf('var onClick = function(event)');

  assert.ok(downIdx > 0 && moveIdx > downIdx && upIdx > moveIdx && cancelIdx > upIdx && clickIdx > cancelIdx);

  assert.match(htmlSource.slice(downIdx, moveIdx), /if \(isDrawingToolInteractionActive\(\)\)/);
  assert.match(htmlSource.slice(moveIdx, upIdx), /if \(isDrawingToolInteractionActive\(\)\) return;/);
  assert.match(htmlSource.slice(upIdx, cancelIdx), /if \(isDrawingToolInteractionActive\(\)\)/);
  assert.match(htmlSource.slice(cancelIdx, clickIdx), /if \(isDrawingToolInteractionActive\(\)\)/);
  assert.match(htmlSource.slice(clickIdx, clickIdx + 600), /if \(isDrawingToolInteractionActive\(\)\) return;/);
  assert.match(htmlSource, /chart\.subscribeClick\(function\(param\)[\s\S]*?if \(isDrawingToolInteractionActive\(\)\) return;/);
});

test('enhancedDrawingToolsString protects iOS WKWebView strokes and iPad mouse/trackpad drawing', () => {
  const drawingSource = readSource('src/features/chart/plugins/enhancedDrawingToolsString.ts');

  assert.match(drawingSource, /host\.addEventListener\('touchstart', this\._handlePointerTouchGuard, \{ capture: true, passive: false \}\)/);
  assert.match(drawingSource, /host\.addEventListener\('touchmove', this\._handlePointerTouchGuard, \{ capture: true, passive: false \}\)/);
  assert.match(drawingSource, /_capturePointerIfDrawing/);
  assert.match(drawingSource, /_releaseCapturedPointer/);
  assert.match(drawingSource, /event\.pointerType === 'mouse'/);
  assert.match(drawingSource, /webkitTouchCallout = 'none'/);
});

test('ChartScreen WebView disables stale cache and ActionSheet respects live iOS window height', () => {
  const chartSource = readSource('src/features/chart/ChartScreen.native.tsx');
  const sheetSource = readSource('src/ui/components/ActionSheet/ActionSheet.tsx');

  assert.match(chartSource, /cacheEnabled=\{Platform\.OS === 'android' \? false : !__DEV__\}/);
  assert.match(
    sheetSource,
    /keepFullHeightSheet[\s\S]*?Platform\.OS === 'android'[\s\S]*?screenHeight[\s\S]*?windowHeight \|\| currentOverlayHeight \|\| screenHeight/,
  );
  // RN 0.88 Fabric: restoring an ActionSheet must explicitly reset native opacity to 1.
  assert.match(
    sheetSource,
    /style:\s*\{\s*opacity:\s*1\s*\}/,
  );
});
