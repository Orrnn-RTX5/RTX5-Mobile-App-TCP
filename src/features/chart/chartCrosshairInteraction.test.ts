// =============================================================================
// FILE: chartCrosshairInteraction.test.ts
//
// Tests for the "Cross" cursor (crosshair) inside the chart WebView. The chart is drawn in a
// WebView (a small built-in browser) by a script stored as text in ChartWebViewHtml.ts. While the
// Cross tool is on, the user's finger moves the cursor, so the chart must not pan, zoom or pinch
// at the same time. How it checks: it reads the WebView script as text, cuts out a few functions
// by name and runs them in the test with a fake "window". The second test only searches the
// function bodies as text.
// =============================================================================

// Test tools, file reading helpers, and a helper that cuts one function body out of source text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { extractFunctionBody } from './testing/chartStabilityTestUtils';

// The chart WebView script as text.
const html = readFileSync(resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'), 'utf8');

// Build a real function from the cut-out script code. It works out which touch actions (scroll,
// zoom, pinch) the chart library may use, given the app's normal options and a flag that turns
// touch on or off. A tiny copy helper is added because the script needs it.
const resolveInteractions = new Function('window', 'lastInitHostOptions', 'enabled', `
  function cloneSerializableValue(value) { return JSON.parse(JSON.stringify(value)); }
  function isCrosshairInteractionActive() { ${extractFunctionBody(html, 'isCrosshairInteractionActive')} }
  function isDrawingToolInteractionActive() { ${extractFunctionBody(html, 'isDrawingToolInteractionActive')} }
  function resolveChartTouchInteractionOptions(enabled) { ${extractFunctionBody(html, 'resolveChartTouchInteractionOptions')} }
  return resolveChartTouchInteractionOptions(enabled);
`);

// When touch is turned back on while Cross is active, panning and zooming must stay off. When
// Cross is off again, the app's normal options come back unchanged.
test('restoring temporary touch ownership cannot unlock an active Cross cursor', () => {
  // The app's normal touch options for the chart library, and a copy to check they are never
  // changed in place.
  const hostOptions = {
    handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false },
    handleScale: { mouseWheel: true, pinch: true, axisPressedMouseMove: { time: true, price: false } },
  };

  const original = JSON.parse(JSON.stringify(hostOptions));

  // A fake drawing manager that reports the active tool. It starts with Cross on.
  let tool = 'crosshair';
  const window = { _drawingManager: { getActiveTool: () => tool, _isDrawingToolActive: () => false } };

  // With Cross on, every scroll and zoom switch is off, even though touch is "on".
  const locked = resolveInteractions(window, hostOptions, true);
  assert.ok(Object.values(locked.handleScroll).every((value) => value === false));
  assert.ok(Object.values(locked.handleScale).every((value) => value === false));

  // With Cross off, the normal options come back, and the original object was not changed.
  tool = 'none';
  assert.deepEqual(resolveInteractions(window, hostOptions, true), hostOptions);
  assert.deepEqual(hostOptions, original);

  // With touch turned off by the app, everything is off as well.
  const suspended = resolveInteractions(window, hostOptions, false);
  assert.ok(Object.values(suspended.handleScroll).every((value) => value === false));
  assert.ok(Object.values(suspended.handleScale).every((value) => value === false));
});

// The app's own finger handlers (down, move, up, and the pinch clean-up) must step aside when
// Cross is active, but without blocking the touch event, so the cursor still gets it.
test('Cross bypasses the owned pan, axis and pinch-recovery handlers without cancelling cursor input', () => {
  const drawingGuardBody = extractFunctionBody(html, 'isDrawingToolInteractionActive');
  assert.match(
    drawingGuardBody,
    /if\s*\(\s*isCrosshairInteractionActive\(\)\s*\)\s*return\s+true\s*;/,
    'isDrawingToolInteractionActive must treat active Cross cursor as an owned interaction',
  );

  for (const name of ['onPointerDown', 'onPointerMove', 'onPointerUp', 'settlePinchPriceScale']) {
    // Some handlers are written as "var name = function(...)"; rewrite that to the normal function
    // form so the cut-out helper can find them.
    const body = extractFunctionBody(html.replace(`var ${name} = function(`, `function ${name}(`), name);

    // The handler must check for Cross (via isDrawingToolInteractionActive) and return early.
    const guard = body.indexOf('if (isDrawingToolInteractionActive())');
    assert.ok(guard >= 0, `${name} must respect Cross ownership`);
    const returnAt = body.indexOf('return;', guard);
    assert.ok(returnAt >= 0);

    // Before and between the check and the return there must be no call that stops or swallows the event.
    assert.doesNotMatch(body.slice(0, returnAt), /stopChartEvent|preventDefault|stopPropagation/);
  }
});
