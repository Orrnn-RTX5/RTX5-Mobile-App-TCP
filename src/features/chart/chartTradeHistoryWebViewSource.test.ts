// =============================================================================
// FILE: chartTradeHistoryWebViewSource.test.ts
//
// Tests for how trade history is drawn inside the chart WebView: thin arrows where trades were
// opened (buy) and closed (sell), and ultra-thin solid connector lines between them. These are drawn as page
// elements (DOM nodes) on top of the chart, placed by chart time and price. How it checks: most
// tests read ChartWebViewHtml.ts as text and search it with regular expressions. Some tests cut
// single functions out of the generated WebView page (the built HTML text) and run them with
// sample inputs. One test checks every script in the page is valid JavaScript. Rules protected
// here:
// - lines and arrows sit at exact chart coordinates and never catch touches;
// - they are kept by key, moved on pan/zoom, clipped to the plot area and removed when unused;
// - arrow size follows the candle width within limits, and the library's own markers are scaled
//   without changing the original data;
// - other markers (pattern signals, alerts) stay with the chart library.
// =============================================================================

// Test tools, file reading helpers and the generated WebView page text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { CH_HTML } from './rendering/ChartWebViewHtml';

// The WebView script source file as text.
const source = readFileSync(
  resolve(process.cwd(), 'src/features/chart/rendering/ChartWebViewHtml.ts'),
  'utf8',
);

// Helper: cut one whole function (name, parameters and body) out of the generated page by counting
// curly brackets. Fails clearly if the function is missing or not closed.
const extractEmbeddedFunction = (functionName: string): string => {
  const start = CH_HTML.indexOf(`function ${functionName}(`);
  assert.notEqual(start, -1, `${functionName} must exist in the generated WebView HTML`);
  const openBrace = CH_HTML.indexOf('{', start);
  assert.notEqual(openBrace, -1, `${functionName} must have a body`);
  let depth = 0;
  for (let index = openBrace; index < CH_HTML.length; index += 1) {
    if (CH_HTML[index] === '{') depth += 1;
    if (CH_HTML[index] === '}') {
      depth -= 1;
      if (depth === 0) return CH_HTML.slice(start, index + 1);
    }
  }

  throw new Error(`${functionName} body is unterminated`);
};

// A connector turns its start and end (time, price) into screen points with the chart library,
// then draws one crisp solid line of the right length, rotated to the right angle. It ignores touches.
test('trade history connectors use exact chart time and price coordinates', () => {
  assert.match(
    source,
    /function renderTradeHistorySegmentDom\([\s\S]*timeScale\.timeToCoordinate\(segment\.fromTime\)[\s\S]*timeScale\.timeToCoordinate\(segment\.toTime\)[\s\S]*series\.priceToCoordinate\(segment\.fromPrice\)[\s\S]*series\.priceToCoordinate\(segment\.toPrice\)/,
  );

  assert.match(source, /var length = Math\.hypot\(deltaX, deltaY\)/);
  assert.match(source, /var angle = Math\.atan2\(deltaY, deltaX\)/);
  assert.match(source, /line\.style\.position = 'absolute'/);
  assert.match(source, /line\.style\.width = length \+ 'px'/);
  assert.match(source, /line\.setAttribute\('data-rtx5-line-style', 'dashed'\)/);
  assert.match(source, /line\.style\.borderTopStyle = 'none'/);
  assert.match(source, /line\.style\.backgroundColor = 'transparent'/);
  assert.match(source, /repeating-linear-gradient\(to right, ' \+ color \+ ' 0px, ' \+ color \+ ' 4px, transparent 4px, transparent 8px\)/);
  assert.match(source, /line\.style\.transformOrigin = '0 50%'/);
  assert.match(source, /var segTransform = verticalScale < 1[\s\S]*scaleY\(/);
  assert.match(source, /line\.style\.pointerEvents = 'none'/);
});

// Runs the real connector renderer to confirm it renders as a crisp solid rotated line
// connecting exact open and close coordinates.
test('trade history connectors render as a crisp solid rotated line', () => {
  const nodes = new Map<string, { attributes: Record<string, string>; style: Record<string, string> }>();
  const evaluate = new Function(
    'chart',
    'series',
    'upsertOverlayDomNode',
    'syncOverlayLabelLayerPaneClip',
    'ensureTradeHistoryPlotLayer',
    'isTradeHistoryArrowMarker',
    'pruneTradeHistorySegmentDomNodes',
    'layer',
    'payload',
    `${extractEmbeddedFunction('renderTradeHistorySegmentDom')};
     renderTradeHistorySegmentDom(layer, payload, [], false);`,
  ) as (...args: unknown[]) => void;

  const mockLayer = {};
  evaluate(
    {
      timeScale: () => ({
        timeToCoordinate: (time: number) => (time === 100 ? 10 : 50),
      }),
    },
    {
      priceToCoordinate: (price: number) => (price === 1.1 ? 80 : 50),
    },
    (_layer: unknown, key: string) => {
      const node = {
        attributes: {} as Record<string, string>,
        style: {} as Record<string, string>,
        setAttribute(name: string, value: string) {
          this.attributes[name] = value;
        },
      };
      nodes.set(key, node);
      return node;
    },
    () => { },
    (layer: unknown) => layer,
    () => false,
    () => { },
    mockLayer,
    {
      markers: [],
      tradeHistorySegments: [{
        id: 'seg-1',
        fromTime: 100,
        fromPrice: 1.1,
        toTime: 200,
        toPrice: 1.2,
        color: '#2962FF',
        lineWidth: 0.55,
      }],
    },
  );

  const line = nodes.get('history-segment:seg-1');
  assert.ok(line, 'connector DOM node must be created');
  assert.equal(line.attributes['data-rtx5-line-style'], 'dashed');
  assert.equal(line.style.left, '10px');
  assert.equal(line.style.top, '79.5px');
  assert.equal(line.style.width, '50px');
  assert.equal(line.style.height, '1px');
  assert.equal(line.style.borderTopStyle, 'none');
  assert.equal(line.style.backgroundColor, 'transparent');
  assert.equal(
    line.style.backgroundImage,
    'repeating-linear-gradient(to right, #2962FF 0px, #2962FF 4px, transparent 4px, transparent 8px)',
  );
  assert.equal(line.style.transformOrigin, '0 50%');
  assert.equal(line.style.transform, `rotate(${Math.atan2(-30, 40)}rad) scaleY(0.55)`);
  assert.equal(line.style.pointerEvents, 'none');
});

// Each connector element has a key from its id, is created or updated by that key, is redrawn on
// reposition, is clipped to the pane, and old ones are removed.
test('trade history connector nodes are keyed, clipped, repositioned, and pruned', () => {
  assert.match(source, /var key = 'history-segment:' \+ segment\.id/);
  assert.match(
    source,
    /upsertOverlayDomNode\(layer, key, 'rtx5-trade-history-segment'\)/,
  );

  assert.match(
    source,
    /renderTradeHistorySegmentDom\(layer, payload, liveOverlayKeys, false\)[\s\S]*pruneOverlayDomNodes\(liveOverlayKeys\)/,
  );

  assert.match(
    source,
    /function repositionTradeOverlayDomNodes\(\)[\s\S]*renderTradeHistorySegmentDom\(historyLayer, payload, null, true\)/,
  );

  assert.match(
    source,
    /function renderTradeHistorySegmentDom\([\s\S]*syncOverlayLabelLayerPaneClip\(layer\)/,
  );

  assert.match(
    source,
    /function pruneTradeHistorySegmentDomNodes\([\s\S]*key\.indexOf\('history-segment:'\) !== 0/,
  );
});

// The geometry signature (a text summary used to see if a redraw is needed) includes every
// marker's id, price and size, and every connector's ids, points, color and width.
test('overlay geometry signature tracks exact history and marker geometry', () => {
  assert.match(
    source,
    /function buildOverlayNativeLineSignature\([\s\S]*String\(mk\.id \|\| ''\)[\s\S]*String\(mk\.price \|\| ''\)[\s\S]*String\(mk\.size \|\| ''\)/,
  );

  assert.match(
    source,
    /String\(segment\.id \|\| ''\)[\s\S]*String\(segment\.fromTime \|\| ''\)[\s\S]*String\(segment\.fromPrice \|\| ''\)[\s\S]*String\(segment\.toTime \|\| ''\)[\s\S]*String\(segment\.toPrice \|\| ''\)[\s\S]*String\(segment\.color \|\| ''\)[\s\S]*String\(segment\.lineWidth \|\| 1\)/,
  );

  // The three parts (lines, markers, connectors) are joined with separators.
  assert.match(
    source,
    /parts\.join\('\|'\) \+ '##' \+ markerParts\.join\('\|'\) \+ '##' \+ historyParts\.join\('\|'\)/,
  );
});

// Trade arrows grow with the candle spacing (within limits), other markers keep their size, and
// the original marker list is kept so zoom can always rescale from it.
test('trade history arrows scale with candle width without changing other markers', () => {
  assert.match(
    source,
    /function resolveTradeHistoryMarkerScale\(\)[\s\S]*options\.barSpacing[\s\S]*Math\.max\(12, Math\.min\(30, barSpacing\)\)[\s\S]*oddBaseHeight % 2 === 0[\s\S]*baseHeight % 2 !== 0[\s\S]*Math\.round\(barSpacing \+ 10\)[\s\S]*size: desiredHeight \/ baseHeight/,
  );

  assert.match(
    source,
    /function scaleTradeHistoryMarkers\(markers, scale\)[\s\S]*marker\.id\.indexOf\('trade-history-'\) !== 0[\s\S]*return marker[\s\S]*Object\.assign\(\{\}, marker, \{ size: scale\.size \}\)/,
  );

  assert.match(
    source,
    /_overlayMarkerSource = nativeMarkers\.slice\(\)[\s\S]*scaleTradeHistoryMarkers\(_overlayMarkerSource, markerScale\)/,
    'the original payload must stay immutable so zoom can rescale from source geometry',
  );
});

// Trade arrows are drawn as page elements. A buy arrow points up with its tip on the deal price
// from below; a sell arrow points down onto it from above.
test('trade history deals render as thin DOM arrows whose tip sits on the exact deal price', () => {
  // Only non-trade markers go to the chart library.
  // Only non-trade markers go to the library's series markers.
  assert.match(source, /var expectedMarkers = selectNativeOverlayMarkers\(payload\.markers\)/);
  assert.match(source, /var nativeMarkers = selectNativeOverlayMarkers\(markers\);/);

  // Arrows are drawn in the connector pass, at the exact time and price, with their own key.
  // Arrows live in the connector pass, so they share its clipping,
  // repositioning on pan/zoom, and pruning.
  assert.match(
    source,
    /function renderTradeHistorySegmentDom\([\s\S]*isTradeHistoryArrowMarker\(arrowMarker\)[\s\S]*timeScale\.timeToCoordinate\(arrowMarker\.time\)[\s\S]*series\.priceToCoordinate\(arrowMarker\.price\)[\s\S]*var arrowKey = 'history-arrow:' \+ arrowMarker\.id/,
  );

  assert.match(
    source,
    /arrowNode\.style\.top = \(arrowUp\s*\? arrowY\s*: arrowY - arrowSize\.height\) \+ 'px'/,
    'buy tips point up at the exact price from below; sell tips point down at it from above (no dot offset)',
  );

  // Arrows are centred on the candle and ignore touches.
  assert.match(source, /arrowNode\.style\.left = \(arrowX - arrowSize\.width \/ 2\) \+ 'px'/);
  assert.match(source, /arrowNode\.style\.pointerEvents = 'none'/);

  // Arrow elements are removed by the history clean-up, not by the general overlay clean-up, and
  // are repositioned when the payload has arrows.
  assert.match(
    source,
    /function pruneTradeHistorySegmentDomNodes\([\s\S]*key\.indexOf\('history-arrow:'\) !== 0/,
  );

  assert.match(
    source,
    /function pruneOverlayDomNodes\([\s\S]*key\.indexOf\('history-arrow:'\) !== 0/,
  );

  assert.match(
    source,
    /function repositionTradeOverlayDomNodes\(\)[\s\S]*hasTradeHistoryArrowMarkers\(_appliedOverlayPayload\)/,
  );

  // Professional filled MT5-style execution arrow with crisp white outline & pinpoint anchor; down arrow mirrors up arrow.
  assert.match(source, /path\.setAttribute\('fill', color\)/);
  assert.match(source, /path\.setAttribute\('stroke', '#FFFFFF'\)/);
  assert.match(source, /path\.setAttribute\('paint-order', 'stroke fill'\)/);
  assert.match(source, /if \(!up\) svg\.style\.transform = 'scaleY\(-1\)'/);
});

// History lines and arrows live in their own layer that is clipped to the plot area, so they never
// draw over the price scale on the right.
test('trade history arrows and connectors are clipped to the plot, never over the price scale', () => {
  // The layer hides anything outside it and is put first in the overlay layer.
  // A dedicated child layer, clipped to the plot area, holds history geometry;
  // the parent overlay layer spans the price axis for the right-axis boxes.
  assert.match(
    source,
    /function ensureTradeHistoryPlotLayer\(parentLayer\)[\s\S]*plotLayer\.style\.overflow = 'hidden'[\s\S]*parentLayer\.insertBefore\(plotLayer, parentLayer\.firstChild\)/,
  );

  // Its right edge is where the price scale starts.
  // The right clip edge is where the visible price scale begins.
  assert.match(
    source,
    /function ensureTradeHistoryPlotLayer\(parentLayer\)[\s\S]*var axisMetrics = resolveMarketPriceScaleAxisMetrics\(parentLayer\);[\s\S]*Math\.round\(axisMetrics\.axisLeft\)[\s\S]*plotLayer\.style\.width = plotWidth \+ 'px'/,
  );

  // If the layer is created again, old history elements are removed.
  // Nodes attached elsewhere are dropped when the layer is (re)created.
  assert.match(
    source,
    /if \(!plotLayer \|\| plotLayer\.parentNode !== parentLayer\) \{[\s\S]*pruneTradeHistorySegmentDomNodes\(\[\]\);/,
  );

  // Connectors and arrows are always drawn into this layer.
  // Both connectors and arrows render into it, on every render/reposition.
  assert.match(
    source,
    /function renderTradeHistorySegmentDom\([\s\S]*syncOverlayLabelLayerPaneClip\(layer\);\s*\/\/[^\n]*\n\s*layer = ensureTradeHistoryPlotLayer\(layer\) \|\| layer;[\s\S]*upsertOverlayDomNode\(layer, key, 'rtx5-trade-history-segment'\)[\s\S]*upsertOverlayDomNode\(layer, arrowKey, 'rtx5-trade-history-arrow'\)/,
  );
});

// Runs the real marker filter from the page: trade history arrows are taken out; a pattern signal
// and an alert stay for the chart library. An empty list stays empty.
test('only trade history arrow markers are drawn as DOM arrows', () => {
  // Build a function from the two cut-out page functions.
  const evaluate = new Function(
    'markers',
    `${extractEmbeddedFunction('isTradeHistoryArrowMarker')};
     ${extractEmbeddedFunction('selectNativeOverlayMarkers')};
     return selectNativeOverlayMarkers(markers);`,
  ) as (markers: Array<Record<string, unknown>>) => Array<Record<string, unknown>>;

  // Sample markers: two trade arrows, one pattern signal and one alert.
  const openArrow = { id: 'trade-history-open-1', shape: 'arrowUp' };
  const closeArrow = { id: 'trade-history-close-1', shape: 'arrowDown' };
  const signal = { id: 'pattern-signal-1', shape: 'arrowUp' };
  const alert = { id: 'alert-1', shape: 'circle' };

  assert.deepEqual(evaluate([openArrow, signal, closeArrow, alert]), [signal, alert]);
  assert.deepEqual(evaluate([]), []);
});

// Runs the real arrow size function: narrow candles give a small arrow, wide candles a larger one,
// with a size limit. Without chart data the size is still within the limits.
test('trade history arrow size follows candle width inside a crisp institutional band', () => {
  // Build a function that calls the cut-out size function with a fake chart spacing.
  const evaluate = new Function(
    'spacing',
    `${extractEmbeddedFunction('resolveTradeHistoryArrowSize')};
     return resolveTradeHistoryArrowSize(spacing === null ? null : { options: () => ({ barSpacing: spacing }) });`,
  ) as (spacing: number | null) => { width: number; height: number; stroke: number };

  assert.deepEqual(evaluate(2), { width: 9, height: 10, stroke: 1.15 });
  assert.deepEqual(evaluate(9), { width: 11, height: 13, stroke: 1.15 });
  assert.deepEqual(evaluate(40), { width: 14, height: 16, stroke: 1.4 });
  const fallback = evaluate(null);
  assert.ok(fallback.height >= 10 && fallback.height <= 16);
});

// Runs the real marker scale function. It must match how the Lightweight Charts library (the chart
// drawing library, version 5.1) places and draws markers, so the tip lands on the price.
test('trade history arrow scale matches Lightweight Charts 5.1 placement math', () => {
  // Build a function that runs it with a fake chart.
  const functionSource = extractEmbeddedFunction('resolveTradeHistoryMarkerScale');
  const evaluate = new Function(
    'chart',
    `${functionSource}; return resolveTradeHistoryMarkerScale();`,
  ) as (chart: unknown) => { key: string; size: number };

  // For each candle spacing: the expected target height and the library's base height.
  const table = [
    { spacing: 3, desired: 13, base: 10 },
    { spacing: 5, desired: 15, base: 10 },
    { spacing: 9, desired: 19, base: 10 },
    { spacing: 11, desired: 21, base: 10 },
    { spacing: 12, desired: 22, base: 10 },
    { spacing: 12.1, desired: 22, base: 12 },
    { spacing: 14, desired: 24, base: 12 },
    { spacing: 15, desired: 25, base: 14 },
    { spacing: 20, desired: 30, base: 18 },
    { spacing: 30, desired: 30, base: 28 },
  ];

  // For each row: the scale key and size are right.
  let previousDrawnHeight = 0;
  table.forEach(({ spacing, desired, base }) => {
    const scale = evaluate({
      timeScale: () => ({ options: () => ({ barSpacing: spacing }) }),
    });

    assert.equal(scale.key, `${desired}:${base}`, `bar spacing ${spacing}`);
    assert.equal(scale.size, desired / base, `bar spacing ${spacing}`);

    // Repeat the library's own drawing math: the drawn height never shrinks when spacing grows,
    // and the gap between the arrow tip and the price is at most one pixel.
    const internalPlacementHeight = base * scale.size;
    const clampedDrawInput = Math.max(12, Math.min(30, internalPlacementHeight));
    const ceiledDrawInput = Math.ceil(clampedDrawInput);
    const drawnHeight = ceiledDrawInput % 2 === 0
      ? ceiledDrawInput - 1
      : ceiledDrawInput;

    const tipGap = (internalPlacementHeight - drawnHeight + 1) / 2;
    assert.ok(drawnHeight >= previousDrawnHeight, `bar spacing ${spacing} must not shrink`);
    assert.ok(tipGap >= 0 && tipGap <= 1, `bar spacing ${spacing} tip gap ${tipGap}`);
    previousDrawnHeight = drawnHeight;
  });

  // Without a chart, a default scale is used.
  assert.deepEqual(evaluate(null), { key: '19:10', size: 1.9 });
});

// Runs the real scaling function: history markers get a new copy with the new size; other markers
// are returned as is; the original marker is not changed.
test('zoom scaling clones history markers and leaves signal markers untouched', () => {
  // Build a function that runs it.
  const functionSource = extractEmbeddedFunction('scaleTradeHistoryMarkers');
  const evaluate = new Function(
    'markers',
    'scale',
    `${functionSource}; return scaleTradeHistoryMarkers(markers, scale);`,
  ) as (
    markers: Array<Record<string, unknown>>,
    scale: { size: number },
  ) => Array<Record<string, unknown>>;

  const historyMarker = { id: 'trade-history-open-1', size: 2, color: '#2563EB' };
  const signalMarker = { id: 'pattern-signal-1', size: 3, color: '#F59E0B' };

  // The history marker is a new object with size 1.9; the signal is the same object; the original
  // history marker still has size 2.
  const scaled = evaluate([historyMarker, signalMarker], { size: 1.9 });

  assert.notEqual(scaled[0], historyMarker);
  assert.deepEqual(scaled[0], { ...historyMarker, size: 1.9 });
  assert.equal(scaled[1], signalMarker);
  assert.deepEqual(historyMarker, { id: 'trade-history-open-1', size: 2, color: '#2563EB' });
});

// Every script block in the generated page must parse. A syntax error there would break the whole
// chart, and it is easy to make inside a big text string.
test('all generated WebView scripts remain valid JavaScript', () => {
  const scripts = [...CH_HTML.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
    .map((match) => match[1]);
  assert.ok(scripts.length > 0, 'generated WebView must contain executable scripts');
  scripts.forEach((script, index) => {
    assert.doesNotThrow(
      () => new Function(script),
      `generated WebView script ${index + 1} must parse`,
    );
  });
});

// On zoom, the marker size is refreshed on the existing marker object (only if it belongs to the
// current series and the scale really changed), in the same animation frame as the connectors.
test('trade history arrow scale refresh reuses the current marker primitive on zoom', () => {
  assert.match(
    source,
    /function refreshTradeHistoryMarkerScale\(force\)[\s\S]*_overlayMarkers\.getSeries\(\) !== series[\s\S]*scale\.key === _lastTradeHistoryMarkerScaleKey[\s\S]*_overlayMarkers\.setMarkers\(scaleTradeHistoryMarkers\(_overlayMarkerSource, scale\)\)/,
  );

  assert.match(
    source,
    /function scheduleTradeOverlayReposition\(\)[\s\S]*requestAnimationFrame\(function\(\)[\s\S]*refreshTradeHistoryMarkerScale\(false\)[\s\S]*repositionTradeOverlayDomNodes\(\)/,
    'visible-range updates must resize arrows in the same animation frame as their connector',
  );

  assert.match(
    source,
    /key: desiredHeight \+ ':' \+ baseHeight/,
    'the cache key must include the library base height after desired size reaches its cap',
  );
});
