// =============================================================================
// FILE: enhancedDrawingToolsString.test.ts
//
// Tests for the chart drawing tools script (enhancedDrawingToolsString.ts). The chart is drawn
// inside a WebView (a small built-in browser) with the Lightweight Charts library. The drawing
// tools script is plain JavaScript text that the app sends into that WebView. It creates a
// "DrawingToolsManager" that handles the crosshair, the ruler, the Area inspector and every
// drawing tool (trend line, Fibonacci, boxes, text, positions, patterns...), and it talks back to
// the app by posting messages (for example DRAWINGS_CHANGED with the saved drawing list, or
// CHART_CROSSHAIR_CANDLE with the candle under the cursor).
//
// How it checks: the test builds a fake chart world in Node (a fake chart, candle series, time
// axis, WebView message channel, page and touch events), runs the script text in it, and creates a
// real DrawingToolsManager. Then it fakes taps, moves and touches, and checks the messages the
// script posts, the HTML overlay it builds, the shapes it draws on a fake canvas, and the chart
// options it changes. Nothing runs on a phone.
//
// Main parts, in order:
// 1. Helpers: the fake chart world and a fake drawing canvas.
// 2. Crosshair: passive mode, locked viewport, look of the cursor and labels, dragging, snapping,
//    time labels, and the ruler (tap to measure price, percent, bars and time).
// 3. Area inspector: a crosshair mode for Area charts that snaps to the line values.
// 4. Drawing tools one by one: how each is created, edited by touch, saved and restored.
// 5. "Show object descriptions" switch, restore of saved styles and of every registered tool.
// 6. Manager commands: zoom to fit, stay in drawing mode, lock/hide/clear all, undo/redo,
//    teardown, republish, selected-drawing commands, double tap, and listener safety.
//
// Words used: the "host" is the page element that holds the chart; a "primitive" is a drawing
// object attached to the candle series so the chart library draws it; a "record" is the saved form
// of a drawing sent to the app.
// =============================================================================

// Test tools and the drawing tools script text under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { sanitizePersistedChartDrawings } from '../drawingPersistence';
import { ENHANCED_DRAWING_TOOLS_JS } from './enhancedDrawingToolsString';

// A point on the chart in pixels, and the data the chart library passes to click and move
// listeners (the point and the candle time there).
type ChartPoint = { x: number; y: number };

type ChartClickParam = { point: ChartPoint; time: number };

// The shape of a message the script posts to the app. Each test reads only the fields it needs.
type WebViewMessage = {
  active?: boolean;
  candle?: { close: number | null; high: number | null; low: number | null; open: number | null; time: number | null };
  canRedo?: boolean;
  canUndo?: boolean;
  drawing?: any;
  drawings?: Array<any>;
  drawingActive?: boolean;
  label?: string;
  locked?: boolean;
  recordId?: string;
  selectedDrawingId?: string | null;
  text?: string;
  tool?: string;
  type: string;
  visibleDrawingCount?: number;
};

// A function that handles one event.
type Listener<T> = (payload: T) => void;

// Builds the fake chart world, runs the script in it and returns a test "harness". Options: hold
// animation frames until the test flushes them, make the time lookup return nothing after some x
// position (to fake empty space right of the last candle), the price format (decimals and smallest
// step), custom candle data, and touch mode (a phone) or not.
function createFakeChartEnvironment({
  deferredAnimationFrames = false,
  nullCoordinateTimeFromX = Number.POSITIVE_INFINITY,
  priceFormat = { precision: 5 },
  seriesData: suppliedSeriesData,
  touch = false,
}: { deferredAnimationFrames?: boolean; nullCoordinateTimeFromX?: number; priceFormat?: { precision?: number; minMove?: number }; seriesData?: Array<Record<string, number>>; touch?: boolean } = {}) {
  // Lists that record what the script does: listeners it added, messages it posted, options it
  // applied, price and time axis actions, and drawing objects attached or removed.
  const clickListeners: Array<Listener<ChartClickParam>> = [];
  const moveListeners: Array<Listener<ChartClickParam>> = [];
  const messages: WebViewMessage[] = [];
  const appliedOptions: unknown[] = [];
  const priceScaleActions: unknown[] = [];
  const timeScaleActions: string[] = [];
  const attachedPrimitives: unknown[] = [];
  const detachedPrimitives: unknown[] = [];
  const hostListeners: Record<string, Array<Listener<any>>> = {};

  // Queued animation frame callbacks (only used when frames are held).
  const animationFrames = new Map<number, () => void>();
  let nextAnimationFrameId = 0;

  // Price to pixel mapping: price 100 is at the top (y = 0) and each price unit is 10 pixels.
  // Tests can change this to fake a price axis zoom.
  let priceCoordinateOrigin = 100;
  let pixelsPerPriceUnit = 10;

  // Makes a very small fake HTML element: children, parent, style, text, focus and select.
  // Attributes are stored as plain fields so tests can read them.
  const createElement = (tagName = 'div') => {
    const tag = String(tagName || 'div').toLowerCase();
    const element: any = {
      tagName: tag.toUpperCase(),
      children: [] as any[],
      parentNode: null as any,
      style: {} as Record<string, string>,
      textContent: '',
      get innerHTML() {
        if (!element.children.length) return element.textContent || '';
        return element.children
          .map((child: any) => {
            if (child.style && child.style.display === 'none') return '';
            const childTag = String(child.tagName || 'div').toLowerCase();
            return `<${childTag}>${child.innerHTML}</${childTag}>`;
          })
          .join('');
      },
      addEventListener: () => undefined,
      appendChild: (child: any) => {
        child.parentNode = element;
        element.children.push(child);
      },
      focus: () => {
        element.focused = true;
      },
      removeChild: (child: any) => {
        element.children = element.children.filter((item: any) => item !== child);
        child.parentNode = null;
      },
      removeEventListener: () => undefined,
      select: () => {
        element.selectedText = true;
      },
      setAttribute: (name: string, value: string) => {
        element[name] = value;
      },
    };

    return element;
  };

  // The chart host element. It stores touch listeners so the test can fire touch events, and it
  // reports a size of 360 by 320 pixels.
  const host = createElement();
  Object.assign(host, {
    addEventListener: (name: string, listener: Listener<any>) => {
      hostListeners[name] = [...(hostListeners[name] ?? []), listener];
    },
    getBoundingClientRect: () => ({ height: 320, left: 0, top: 0, width: 360 }),
    removeEventListener: (name: string, listener: Listener<any>) => {
      hostListeners[name] = (hostListeners[name] ?? []).filter((item) => item !== listener);
    },
  });

  // Default candles: 30 identical candles (open 2, high 5, low 1, close 4) at times 1 to 30.
  const seriesData: Array<Record<string, number>> = suppliedSeriesData ?? Array.from(
    { length: 30 },
    (_, index) => ({
      close: 4,
      high: 5,
      low: 1,
      open: 2,
      time: index + 1,
    }),
  );

  // Fake time axis: each candle is 10 pixels wide, so x / 10 is the candle number. Times after the
  // last candle have no pixel position, like in the real library.
  const timeScale = {
    coordinateToLogical: (x: number) => x / 10,
    coordinateToTime: (x: number) => (x >= nullCoordinateTimeFromX ? null : Math.max(1, Math.round(x / 10))),
    fitContent: () => timeScaleActions.push('fitContent'),
    logicalToCoordinate: (logical: number) => logical * 10,
    scrollToRealTime: () => timeScaleActions.push('scrollToRealTime'),
    timeToCoordinate: (time: number) => (time > seriesData[seriesData.length - 1].time ? null : time * 10),
    timeToIndex: (time: number) => time,
  };

  // Fake chart: records applied options and price axis options, and keeps click and crosshair move
  // listeners so the test can fire them.
  const chart = {
    applyOptions: (options: unknown) => appliedOptions.push(options),
    priceScale: (id: string) => ({
      applyOptions: (options: unknown) => priceScaleActions.push({ id, options }),
    }),
    subscribeClick: (listener: Listener<ChartClickParam>) => {
      clickListeners.push(listener);
    },
    subscribeCrosshairMove: (listener: Listener<ChartClickParam>) => {
      moveListeners.push(listener);
    },
    timeScale: () => timeScale,
    unsubscribeClick: (listener: Listener<ChartClickParam>) => {
      const index = clickListeners.indexOf(listener);
      if (index >= 0) clickListeners.splice(index, 1);
    },
    unsubscribeCrosshairMove: (listener: Listener<ChartClickParam>) => {
      const index = moveListeners.indexOf(listener);
      if (index >= 0) moveListeners.splice(index, 1);
    },
  };

  // Fake candle series: attaches and removes drawing objects (calling their attach and detach
  // hooks), converts between price and pixels, and returns the candle data and price format.
  const series = {
    attachPrimitive: (primitive: any) => {
      attachedPrimitives.push(primitive);
      if (typeof primitive.attached === 'function') {
        primitive.attached({ chart, requestUpdate: () => undefined, series });
      }
    },

    // Price and pixel conversions use the mapping set above.
    coordinateToPrice: (y: number) => priceCoordinateOrigin - y / pixelsPerPriceUnit,
    data: () => seriesData,
    dataByIndex: (index: number) => ({
      close: 4,
      high: 5,
      low: 1,
      open: 2,
      time: index,
    }),

    // Removing a drawing object records it and calls its detach hook.
    detachPrimitive: (primitive: any) => {
      detachedPrimitives.push(primitive);
      const index = attachedPrimitives.indexOf(primitive);
      if (index >= 0) attachedPrimitives.splice(index, 1);
      if (typeof primitive.detached === 'function') {
        primitive.detached();
      }
    },
    options: () => ({ priceFormat }),
    priceToCoordinate: (price: number) => (priceCoordinateOrigin - price) * pixelsPerPriceUnit,
  };

  // Fake window with the chart library's crosshair modes and the WebView message channel. Every
  // posted message is read back as an object and stored.
  const fakeWindow: any = {
    LightweightCharts: {
      CrosshairMode: {
        Hidden: 2,
        Normal: 0,
      },
    },
    ReactNativeWebView: {
      postMessage: (raw: string) => messages.push(JSON.parse(raw)),
    },
  };

  // In touch mode, the window says it supports touch events.
  if (touch) {
    fakeWindow.ontouchstart = null;
  }

  // When asked, animation frames wait in a list until the test flushes them, so tests can check
  // what happens before and after a frame.
  if (deferredAnimationFrames) {
    fakeWindow.requestAnimationFrame = (callback: () => void) => {
      const id = ++nextAnimationFrameId;
      animationFrames.set(id, callback);
      return id;
    };

    fakeWindow.cancelAnimationFrame = (id: number) => animationFrames.delete(id);
  }

  // Put the fake window, navigator (touch points) and document on the global object, because the
  // script reads them as globals. Without touch mode there is no document at all.
  (globalThis as any).window = fakeWindow;
  (globalThis as any).LightweightCharts = fakeWindow.LightweightCharts;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: touch ? { maxTouchPoints: 1 } : { maxTouchPoints: 0 },
  });

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: touch
      ? {
        addEventListener: () => undefined,
        createElement,
        getElementById: () => host,
        removeEventListener: () => undefined,
      }
      : undefined,
  });

  // Run the script text. It puts the manager class on the window; create one for the fake chart.
  new Function(ENHANCED_DRAWING_TOOLS_JS)();
  const DrawingToolsManager = fakeWindow.DrawingToolsManager;
  const manager = new DrawingToolsManager(chart, series);

  // Helpers to read results: all DRAWINGS_CHANGED messages and the newest drawing list, how many
  // listeners of each kind are attached, tool change messages, and crosshair candle messages.
  const drawingMessages = () => messages.filter((message) => message.type === 'DRAWINGS_CHANGED');
  const latestDrawings = () => {
    const drawingMessageList = drawingMessages();
    return drawingMessageList[drawingMessageList.length - 1]?.drawings ?? [];
  };

  const listenerCounts = () => ({
    click: clickListeners.length,
    crosshairMove: moveListeners.length,
    touchCancel: hostListeners.touchcancel?.length ?? 0,
    touchEnd: hostListeners.touchend?.length ?? 0,
    touchMove: hostListeners.touchmove?.length ?? 0,
    touchStart: hostListeners.touchstart?.length ?? 0,
  });

  const toolsChanged = () => messages.filter((message) => message.type === 'TOOL_ACTIVE_CHANGED');
  const crosshairMessages = () => messages.filter((message) => message.type === 'CHART_CROSSHAIR_CANDLE');

  // Fake a chart click or a crosshair move at a point. The candle time defaults to the candle
  // under x.
  const click = (x: number, y: number, time = Math.max(1, Math.round(x / 10))) => {
    clickListeners.slice().forEach((listener) => listener({ point: { x, y }, time }));
  };

  const move = (x: number, y: number, time = Math.max(1, Math.round(x / 10))) => {
    moveListeners.slice().forEach((listener) => listener({ point: { x, y }, time }));
  };

  // Makes a fake touch event that counts how often the script stops or prevents it. It can also
  // have an empty "changed touches" list, which some phones send on touch end.
  const touchEvent = (x: number, y: number, identifier = 1, emptyChangedTouches = false) => {
    const touchPoint = { clientX: x, clientY: y, identifier };
    const event: any = {
      preventDefaultCalls: 0,
      stopImmediatePropagationCalls: 0,
      stopPropagationCalls: 0,
      changedTouches: emptyChangedTouches ? [] : [touchPoint],
      touches: [touchPoint],
    };

    event.preventDefault = () => { event.preventDefaultCalls += 1; };
    event.stopImmediatePropagation = () => { event.stopImmediatePropagationCalls += 1; };
    event.stopPropagation = () => { event.stopPropagationCalls += 1; };

    return event;
  };

  // Fire touch start, move or end on the host. Touch end has no fingers left on the screen.
  const touchStart = (x: number, y: number) => {
    const event = touchEvent(x, y);
    (hostListeners.touchstart ?? []).slice().forEach((listener) => listener(event));
    return event;
  };

  const touchMove = (x: number, y: number) => {
    const event = touchEvent(x, y);
    (hostListeners.touchmove ?? []).slice().forEach((listener) => listener(event));
    return event;
  };

  const touchEnd = (x: number, y: number, options: { emptyChangedTouches?: boolean } = {}) => {
    const event = touchEvent(x, y, 1, options.emptyChangedTouches === true);
    event.touches = [];
    (hostListeners.touchend ?? []).slice().forEach((listener) => listener(event));

    return event;
  };

  // Everything the tests use. flushAnimationFrames runs held frames; setPriceCoordinateMapping
  // changes the price to pixel mapping.
  return {
    appliedOptions,
    attachedPrimitives,
    click,
    crosshairMessages,
    detachedPrimitives,
    drawingMessages,

    // Runs every held animation frame once, then empties the list.
    flushAnimationFrames: () => {
      const callbacks = [...animationFrames.values()];
      animationFrames.clear();
      callbacks.forEach((callback) => callback());
    },
    host,
    latestDrawings,
    listenerCounts,
    manager,
    messages,
    move,
    priceScaleActions,
    setPriceCoordinateMapping: (origin: number, pixelsPerUnit = 10) => {
      priceCoordinateOrigin = origin;
      pixelsPerPriceUnit = pixelsPerUnit;
    },
    timeScale,
    timeScaleActions,
    toolsChanged,
    touchEnd,
    touchMove,
    touchStart,
  };
}

// A fake drawing canvas. It records ellipses, filled rectangles, line moves and line points,
// rounded rectangles and text, so tests can check what a drawing renderer painted. Text width is
// faked as 7 pixels per letter.
function createFakeBitmapTarget() {
  const arcs: Array<{ radius: number; x: number; y: number }> = [];
  const ellipses: Array<{ centerX: number; centerY: number; radiusX: number; radiusY: number }> = [];
  const fillRects: Array<{ height: number; width: number; x: number; y: number }> = [];
  const moves: Array<{ x: number; y: number }> = [];
  const roundRects: Array<{ height: number; width: number; x: number; y: number }> = [];
  const texts: Array<{ text: string; x: number; y: number }> = [];
  const lines: Array<{ x: number; y: number }> = [];

  // Fake 2D canvas: drawing calls are either recorded in the lists above or ignored.
  const context = {
    arc: (x: number, y: number, radius: number) => {
      arcs.push({ radius, x, y });
    },
    beginPath: () => undefined,
    clip: () => undefined,
    ellipse: (centerX: number, centerY: number, radiusX: number, radiusY: number) => {
      ellipses.push({ centerX, centerY, radiusX, radiusY });
    },
    fill: () => undefined,
    fillRect: (x: number, y: number, width: number, height: number) => {
      fillRects.push({ height, width, x, y });
    },
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y });
    },
    lineTo: (x: number, y: number) => lines.push({ x, y }),
    measureText: (text: string) => ({ width: text.length * 7 }),
    moveTo: (x: number, y: number) => moves.push({ x, y }),
    rect: () => undefined,
    restore: () => undefined,
    roundRect: (x: number, y: number, width: number, height: number) => {
      roundRects.push({ height, width, x, y });
    },
    save: () => undefined,
    setLineDash: () => undefined,
    stroke: () => undefined,
  };

  // The recorded shapes, plus the target object to pass to a renderer.
  return {
    arcs,
    ellipses,
    fillRects,
    lines,
    moves,
    roundRects,
    texts,

    // The object the chart library normally passes to a renderer: it gives a 360 by 320 canvas at
    // pixel ratio 1.
    target: {
      useBitmapCoordinateSpace: (callback: (scope: any) => void) => callback({
        bitmapSize: { height: 320, width: 360 },
        context,
        horizontalPixelRatio: 1,
        verticalPixelRatio: 1,
      }),
    },
  };
}

// With the crosshair tool, clicks only inspect the chart. They must not create drawings.
test('Crosshair stays passive and does not create drawing records', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('crosshair');
  harness.click(10, 100);
  harness.click(20, 90);

  assert.equal(harness.manager.getActiveTool(), 'crosshair');
  assert.deepEqual(harness.latestDrawings(), []);
});

// While the crosshair is on (on phone and desktop), chart scrolling and zooming are turned off, so
// dragging moves the cursor instead of the chart. Turning the tool off gives scroll and zoom back.
test('Crosshair fixes the viewport until inspection is turned off', () => {
  for (const touch of [false, true]) {
    const harness = createFakeChartEnvironment({ touch });
    harness.manager.setActiveTool('crosshair');

    // The last chart options applied: every scroll and zoom input is off.
    const locked = harness.appliedOptions.at(-1) as any;
    assert.deepEqual(locked.handleScroll, {
      mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false,
    });

    assert.deepEqual(locked.handleScale, {
      mouseWheel: false, pinch: false, axisPressedMouseMove: false,
    });

    // A drag with the crosshair: on a phone the crosshair reports a candle, and no drawing is
    // made.
    harness.touchStart(120, 140);
    harness.touchMove(160, 170);
    harness.touchEnd(160, 170);
    harness.move(160, 170);
    if (touch) {
      assert.ok(harness.crosshairMessages().some((message) => message.active === true));
    }

    assert.deepEqual(harness.latestDrawings(), []);

    // Turn the tool off: scroll and zoom work again and the crosshair is not locked.
    harness.manager.setActiveTool('none');
    const restored = harness.appliedOptions.at(-1) as any;
    assert.equal(restored.handleScroll.horzTouchDrag, true);
    assert.equal(restored.handleScroll.pressedMouseMove, true);
    assert.equal(restored.handleScale.pinch, true);
    assert.equal(restored.handleScale.mouseWheel, true);
    assert.deepEqual(restored.handleScale.axisPressedMouseMove, { time: true, price: false });
    assert.equal(harness.manager._crosshairLocked, false);
  }
});

// Turning the crosshair on shows a cursor in the middle of the chart at once, with a price label
// and a time label in the axis style (light gray box, black text). The center mark is four blue
// arms with a clear middle. There is no info popup and no lock badge. The host blocks browser
// touch gestures and the app is told the crosshair is active.
test('Crosshair activation immediately shows a centered cursor with axis labels and no popup or lock badge', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('crosshair');

  // Find the crosshair overlay element. Its children are, in order: vertical line, horizontal
  // line, price label, time label, center mark, info popup and lock badge.
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.ok(overlay);
  const [vertical, horizontal, priceLabel, timeLabel, center, tooltip, lockBadge] = overlay.children;
  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '150px');
  assert.equal(horizontal.style.top, '148px');
  assert.equal(priceLabel.style.display, 'block');
  assert.equal(priceLabel.textContent, '85.2');
  assert.equal(timeLabel.style.display, 'block');
  assert.notEqual(timeLabel.textContent, '');
  assert.equal(center.textContent, '');
  assert.equal(center.children.length, 4);
  assert.ok(center.children.every((arm: any) => arm.style.display === 'block' && arm.style.background === '#2962FF'));

  // No arm covers the exact middle point of the center mark.
  assert.ok(center.children.every((arm: any) => {
    const left = Number.parseFloat(arm.style.left);
    const top = Number.parseFloat(arm.style.top);
    const right = left + Number.parseFloat(arm.style.width);
    const bottom = top + Number.parseFloat(arm.style.height);

    return !(left <= 11 && right >= 11 && top <= 11 && bottom >= 11);
  }), 'four separate arms leave the center clear');

  assert.equal(center.style.color, '#2962FF');
  assert.equal(priceLabel.style.background, '#D3D3D3');
  assert.equal(priceLabel.style.color, '#000000');
  assert.equal(priceLabel.style.font, '400 13px Arial, sans-serif');
  assert.equal(priceLabel.style.borderRadius, '0');
  assert.equal(priceLabel.style.boxShadow, 'none');
  assert.equal(timeLabel.style.background, '#D3D3D3');
  assert.equal(timeLabel.style.color, '#000000');
  assert.equal(tooltip.style.display, 'none');
  assert.equal(tooltip.innerHTML, '');
  assert.equal(lockBadge.style.display, 'none');
  assert.equal(lockBadge.textContent, '');
  assert.equal(harness.manager._crosshairLocked, false);
  assert.equal(harness.host.style.touchAction, 'none');
  assert.ok(harness.crosshairMessages().some((message) => message.active === true));
  assert.deepEqual(harness.latestDrawings(), []);
});

// On a screen with 3 device pixels per point, the dashed guide lines are exactly 2 device pixels
// thick. The ruler anchor dot is filled with the chart background color so it hides the lines
// behind it; when the chart background is see-through, the page color is used, and black when that
// is see-through too. When the Area inspector is turned on, the old thin style comes back.
test('Crosshair native guide geometry respects device pixels, occludes the ruler anchor, and restores Area styling', () => {
  // An Area-style series (value only) on a phone with a dark chart background.
  const harness = createFakeChartEnvironment({
    seriesData: [{ time: 1, value: 85 }, { time: 2, value: 87 }], touch: true,
  });

  const fakeWindow = (globalThis as any).window;
  fakeWindow.devicePixelRatio = 3;
  harness.manager._chart.options = () => ({ layout: { background: { type: 'solid', color: '#121212' } } });
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(180, 180);
  harness.touchEnd(180, 180);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');

  // The vertical guide lines (the cursor's and the ruler's) are 2 device pixels wide and drawn
  // with a repeating dash pattern.
  for (const index of [0, 12]) {
    const guide = overlay.children[index];
    assert.equal(Number.parseFloat(guide.style.width) * fakeWindow.devicePixelRatio, 2);
    assert.equal(guide.style.borderLeft, '0');
    assert.equal(guide.style.background, 'repeating-linear-gradient(to bottom, #D3D3D3 0px, #D3D3D3 4px, transparent 4px, transparent 7px)');
  }

  // The horizontal guide lines are 2 device pixels high with the same dash pattern.
  for (const index of [1, 13]) {
    const guide = overlay.children[index];
    assert.equal(Number.parseFloat(guide.style.height) * fakeWindow.devicePixelRatio, 2);
    assert.equal(guide.style.borderTop, '0');
    assert.equal(guide.style.background, 'repeating-linear-gradient(to right, #D3D3D3 0px, #D3D3D3 4px, transparent 4px, transparent 7px)');
  }

  // The ruler anchor dot uses the chart background color.
  assert.equal(overlay.children[8].style.background, '#121212');

  // See-through chart background: the page color (white) is used instead, then black when the page
  // is see-through too.
  harness.manager._chart.options = () => ({ layout: { background: { type: 'solid', color: 'transparent' } } });
  fakeWindow.getComputedStyle = () => ({ backgroundColor: 'rgb(255, 255, 255)' });
  harness.manager.refreshCrosshairData();
  assert.equal(overlay.children[8].style.background, 'rgb(255, 255, 255)');
  fakeWindow.getComputedStyle = () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' });
  harness.manager.refreshCrosshairData();
  assert.equal(overlay.children[8].style.background, '#000000');

  // Area inspector on: a single thin vertical line, no horizontal line and no anchor dot.
  harness.manager.setCrosshairConfig({ areaSeriesInspector: true });
  assert.equal(overlay.children[0].style.width, '0');
  assert.equal(overlay.children[0].style.background, 'none');
  assert.equal(overlay.children[0].style.marginLeft, '0');
  assert.equal(overlay.children[0].style.borderLeft, '1px solid rgba(148, 163, 184, 0.68)');
  assert.equal(overlay.children[1].style.height, '0');
  assert.equal(overlay.children[1].style.background, 'none');
  assert.equal(overlay.children[1].style.display, 'none');
  assert.equal(overlay.children[8].style.display, 'none');
});

// On a phone the cursor moves by how far the finger moves (relative), not to where the finger is.
// It follows the drag, stays where it ended after release, and stays there when the tool is turned
// on again. A drag start and end do not block the browser event, and no ruler or lock is left
// behind.
test('Crosshair drags update continuously and retain their final location after release and repeated activation', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  const [vertical, horizontal] = overlay.children;

  // Touching far from the cursor does not jump it there. A small move moves it a little.
  const startEvent = harness.touchStart(20, 250);
  assert.equal(vertical.style.left, '150px');
  assert.equal(horizontal.style.top, '148px');
  harness.touchMove(22, 251);
  assert.equal(vertical.style.left, '150px');
  assert.equal(horizontal.style.top, '149px');

  // A chart library move event with the finger position must not move the cursor.
  // The library reports the absolute finger position during and after the
  // gesture; it must never overwrite the bridge's relative cursor movement.
  harness.move(22, 251);
  assert.equal(vertical.style.left, '150px');

  // Finish the drag, send library events, and turn the tool on again.
  harness.touchMove(30, 245);
  const endEvent = harness.touchEnd(30, 245);
  harness.move(30, 245);
  harness.click(30, 245);
  harness.manager.setActiveTool('crosshair');

  // The cursor is where the drag ended, with no lock and no ruler.
  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '160px');
  assert.equal(horizontal.style.top, '143px');
  assert.equal(harness.manager._crosshairLocked, false);
  assert.equal(harness.manager._crosshairRulerAnchor, null);
  assert.equal(startEvent.preventDefaultCalls, 0);
  assert.equal(endEvent.preventDefaultCalls, 0);
  assert.deepEqual(harness.latestDrawings(), []);
});

// The cursor's vertical line always sits on the middle of a candle. Small moves that do not reach
// the next candle are not saved up between drags, so a second small drag does not suddenly jump.
// The cursor moves to the next candle only after the finger passes half a candle width.
test('Crosshair snaps to logical bar centers and starts each drag from the visible cursor without accumulating residual motion', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  harness.touchStart(40, 250);
  harness.touchMove(44, 243);
  assert.equal(overlay.children[0].style.left, '150px');
  harness.touchEnd(44, 243);
  assert.equal(harness.manager._lastCrosshairParam.point.x, 150);

  // A second small drag of 4 pixels: the line must stay on the same candle.
  harness.touchStart(80, 250);
  harness.touchMove(84, 243);
  harness.touchEnd(84, 243);
  assert.equal(overlay.children[0].style.left, '150px', 'a new drag must not accumulate the previous four-pixel residual');

  // Moving right by 6 pixels reaches the next candle; 14 stays there; 16 reaches the one after.
  harness.touchStart(80, 250);
  harness.touchMove(86, 250);
  assert.equal(overlay.children[0].style.left, '160px');
  harness.touchMove(94, 250);
  assert.equal(overlay.children[0].style.left, '160px');
  harness.touchMove(96, 250);
  assert.equal(overlay.children[0].style.left, '170px');
  harness.touchEnd(96, 250);
  assert.equal(harness.manager._lastCrosshairState.logicalIndex, 17);
  assert.equal(harness.manager._lastCrosshairState.time, 17);
});

// On M1 the time label shows weekday, day, month, short year and time in UTC, for example "Mon 5
// Oct '26 12:26".
test('Crosshair regular time labels show the UTC weekday, date, year, and selected bar time', () => {
  // One-minute candles from 12:12 UTC on 5 October 2026, with the time axis matched to them.
  const baseTime = Date.UTC(2026, 9, 5, 12, 11) / 1000;
  const seriesData = Array.from({ length: 30 }, (_, index) => ({
    time: baseTime + (index + 1) * 60, open: 90, high: 95, low: 85, close: 92,
  }));

  const harness = createFakeChartEnvironment({ seriesData, touch: true });
  harness.timeScale.coordinateToTime = (x) => baseTime + Math.max(1, Math.round(x / 10)) * 60;
  harness.timeScale.timeToIndex = (time) => (time - baseTime) / 60;
  harness.manager.setCrosshairConfig({ timeframe: 'M1' });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.equal(overlay.children[3].textContent, "Mon 5 Oct '26 12:26");
});

// With animation frames held, the cursor draw is waiting. If the timeframe changes to D1 before
// that frame, the label uses the new timeframe (date only). If the tool is turned off before a
// frame, the waiting draw must not bring the cursor back.
test('Crosshair pending render uses updated timeframe labels without resurrecting a dismissed cursor', () => {
  const baseTime = Date.UTC(2026, 9, 5, 12, 11) / 1000;
  const harness = createFakeChartEnvironment({ deferredAnimationFrames: true, touch: true });
  harness.timeScale.coordinateToTime = (x) => baseTime + Math.max(1, Math.round(x / 10)) * 60;
  harness.manager.setCrosshairConfig({ timeframe: 'M1' });
  harness.manager.setActiveTool('crosshair');
  assert.equal(harness.manager._crosshairVisible, false);
  harness.manager.setCrosshairConfig({ timeframe: 'D1' });
  harness.flushAnimationFrames();
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.equal(overlay.children[3].textContent, "Mon 5 Oct '26");

  // Turn the tool off, change the timeframe, and run the frames: the cursor stays hidden.
  harness.manager.setActiveTool('none');
  harness.manager.setCrosshairConfig({ timeframe: 'M1' });
  harness.flushAnimationFrames();
  assert.equal(overlay.style.display, 'none');
  assert.equal(harness.manager._pendingCrosshairState, null);
});

// Dragging far past the chart edge stops the cursor at the edge. Moving back moves the cursor at
// once from the edge (the extra distance outside is not counted). Near the top, the ruler info box
// moves below so it stays visible. The ruler start point does not change.
test('Crosshair clipped drag reverses immediately from the visible edge and ruler stats flip below the top', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');

  // A tap starts a ruler; the ruler info box gets a fake size.
  harness.touchStart(180, 100);
  harness.touchEnd(180, 100);
  overlay.children[11].offsetWidth = 100;
  overlay.children[11].offsetHeight = 32;

  // Drag far up and right, out of the chart: the cursor stops at the right and top edges.
  harness.touchStart(100, 100);
  harness.touchMove(500, -200);
  assert.equal(overlay.children[0].style.left, '290px');
  assert.equal(overlay.children[1].style.top, '2px');
  assert.equal(overlay.children[11].style.top, '6px');
  const anchor = harness.manager._crosshairRulerAnchor;

  // Move back 40 pixels left and 50 down: the cursor moves by the same amount from the edge.
  harness.touchMove(460, -150);
  assert.equal(overlay.children[0].style.left, '250px');
  assert.equal(overlay.children[1].style.top, '52px');
  harness.touchEnd(460, -150);
  assert.equal(overlay.children[0].style.left, '250px');
  assert.equal(overlay.children[1].style.top, '52px');
  assert.equal(harness.manager._crosshairRulerAnchor, anchor);
});

// A tap without moving starts a ruler from the cursor to the tap point. The ruler shows a red area
// (price went down), a start dot, price and time labels at both ends, guide lines through the
// start, and an info box: points (using the broker point size), percent and price change, number
// of bars and time passed. No popup, no lock badge, and no drawing is created.
test('Crosshair stationary tap starts a transient ruler with broker points and two price/time labels', () => {
  // One-minute candles around price 190, prices with 3 decimals, a price step of 0.01 and a broker
  // point size of 0.001.
  const seriesData = Array.from({ length: 30 }, (_, index) => ({
    time: (index + 1) * 60, open: 190, high: 191, low: 189, close: 190,
  }));

  const harness = createFakeChartEnvironment({
    priceFormat: { minMove: 0.01, precision: 3 }, seriesData, touch: true,
  });

  harness.setPriceCoordinateMapping(204.8);
  harness.timeScale.coordinateToTime = (x) => Math.max(1, Math.round(x / 10)) * 60;
  harness.timeScale.timeToIndex = (time) => time / 60;
  harness.manager.setCrosshairConfig({ pointSize: 0.001 });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');

  // Name the overlay children: cursor lines and labels, popup, lock badge, then the ruler parts
  // (area, start dot, start price label, start time label, info box).
  const [vertical, horizontal, priceLabel, timeLabel, , tooltip, lockBadge, rectangle, anchor, anchorPriceLabel, anchorTimeLabel, stats] = overlay.children;

  // Tap: the touch start does not move the cursor yet.
  harness.touchStart(208, 148.55);
  assert.equal(vertical.style.left, '150px');
  assert.equal(horizontal.style.top, '148px');
  harness.touchEnd(208, 148.55);

  // The ruler area goes from the start to the tap point, in light red with no border.
  assert.equal(rectangle.style.display, 'block');
  assert.equal(rectangle.style.left, '150px');
  assert.equal(rectangle.style.width, '60px');
  assert.equal(rectangle.style.border, '0');
  assert.equal(rectangle.style.background, 'rgba(244, 67, 54, 0.20)');
  assert.equal(anchor.style.left, '150px');
  assert.equal(anchor.style.top, '148px');
  assert.equal(anchor.style.width, '8px');
  assert.equal(anchor.style.height, '8px');
  assert.equal(priceLabel.textContent, '189.945');
  assert.equal(anchorPriceLabel.textContent, '190');
  assert.equal(anchorPriceLabel.style.display, 'block');
  assert.equal(anchorTimeLabel.style.display, 'block');
  assert.notEqual(anchorTimeLabel.textContent, timeLabel.textContent);

  // Info box text and its axis-label style (gray box, black text).
  assert.equal(stats.textContent, '55 points (-0.03%, -0.055)\n6 bars, 6m');
  assert.equal(stats.style.background, '#D3D3D3');
  assert.equal(stats.style.color, '#000000');
  assert.equal(stats.style.font, '400 13px Arial, sans-serif');

  // The ruler's own guide lines go through the start point.
  assert.equal(overlay.children[12].style.display, 'block');
  assert.equal(overlay.children[12].style.left, '150px');
  assert.equal(overlay.children[12].style.height, '296px');
  assert.equal(overlay.children[13].style.display, 'block');
  assert.equal(overlay.children[13].style.top, '148px');
  assert.equal(overlay.children[13].style.width, '296px');
  assert.equal(tooltip.style.display, 'none');
  assert.equal(lockBadge.style.display, 'none');
  assert.equal(harness.manager.getActiveTool(), 'crosshair');
  assert.deepEqual(harness.latestDrawings(), []);
});

// A ruler where the price went up shows a plus sign and a light blue area. The info box sits above
// the end point and moves to the left when there is not enough room on the right.
test('Crosshair positive ruler uses a signed percent, blue fill, and a gray stats label above its endpoint', () => {
  const harness = createFakeChartEnvironment({ priceFormat: { precision: 3 }, touch: true });
  harness.setPriceCoordinateMapping(204.8);
  harness.manager.setCrosshairConfig({ pointSize: 0.001 });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  overlay.children[11].offsetWidth = 120;
  overlay.children[11].offsetHeight = 32;
  harness.touchStart(180, 147.57);
  harness.touchEnd(180, 147.57);

  assert.match(overlay.children[11].textContent, /^43 points \(\+0.02%, \+0.043\)/);
  assert.equal(overlay.children[7].style.background, 'rgba(33, 150, 243, 0.20)');
  assert.equal(overlay.children[7].style.border, '0');
  assert.equal(overlay.children[11].style.left, '56px', 'label flips left when there is insufficient room to the right');
  assert.equal(overlay.children[11].style.top, '112px');
});

// For a price drop, the info box sits below and to the right of the end point, outside the ruler
// area, so it does not hide the measured candles.
test('Crosshair negative ruler stats sit below and beside the endpoint rather than inside the rectangle', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  overlay.children[11].offsetWidth = 100;
  overlay.children[11].offsetHeight = 32;
  harness.touchStart(120, 180);
  harness.touchEnd(120, 180);
  assert.equal(overlay.children[11].style.left, '124px');
  assert.equal(overlay.children[11].style.top, '184px');
  assert.equal(overlay.children[12].style.height, '296px');
  assert.equal(overlay.children[13].style.width, '296px');
});

// The point count uses the broker's point size (0.001), even if the price step is bigger (0.01).
// Price labels use 2 decimals because the price is large enough.
test('Crosshair ruler retains broker point precision while labels use value-based decimals', () => {
  const harness = createFakeChartEnvironment({ priceFormat: { minMove: 0.01, precision: 3 }, touch: true });
  harness.setPriceCoordinateMapping(76.5276);
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(180, 149.612);
  harness.touchEnd(180, 149.612);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.equal(overlay.children[9].textContent, '61.728');
  assert.equal(overlay.children[2].textContent, '61.566');
  assert.match(overlay.children[11].textContent, /^162 points \(-0.26%, -0.162\)/);
  assert.equal(harness.manager._resolveCrosshairPointSize(), 0.001, 'digit point must not be replaced by a larger trading tick size');
});

// Tapping right on the cursor gives a ruler of zero. The next tap ends inspection: the tool
// becomes "none", the overlay hides, the app is told, and chart scroll and zoom work again.
test('Crosshair tap on the current cursor shows a zero ruler and a second tap exits inspection', () => {
  const harness = createFakeChartEnvironment({ priceFormat: { precision: 3 }, touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  harness.touchStart(148, 148);
  harness.touchEnd(148, 148);
  assert.equal(overlay.children[11].textContent, '0 points (0.00%, +0)\n0 bars, 0m');
  assert.ok(harness.manager._crosshairRulerAnchor);

  // The second tap.
  harness.touchStart(210, 190);
  harness.touchEnd(210, 190);
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(overlay.style.display, 'none');
  assert.equal(harness.manager._crosshairRulerAnchor, null);
  assert.equal(harness.toolsChanged().at(-1)?.tool, 'none');
  const restored = harness.appliedOptions.at(-1) as any;
  assert.equal(restored.handleScroll.horzTouchDrag, true);
  assert.equal(restored.handleScale.pinch, true);
  assert.deepEqual(harness.latestDrawings(), []);
});

// Magnet mode (snapping to candle prices) is only for drawing tools. The crosshair ruler uses the
// exact price under the finger.
test('Crosshair ruler taps inspect the exact pointer price even when drawing magnet snapping is enabled', () => {
  const harness = createFakeChartEnvironment({
    seriesData: Array.from({ length: 30 }, (_, index) => ({
      time: index + 1, open: 85, high: 87, low: 83, close: 84,
    })),
    touch: true,
  });

  harness.manager.setCrosshairConfig({
    snap: { enabled: true, type: 'ohlc-nearest', thresholdPx: 18 },
  });

  harness.manager.setActiveTool('crosshair');
  harness.touchStart(180, 164);
  harness.touchEnd(180, 164);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.equal(overlay.children[2].textContent, '83.6');
  assert.equal(overlay.children[1].style.top, '164px');
  assert.deepEqual(harness.latestDrawings(), []);
});

// After a ruler is started, a drag moves only the end point, by the finger's movement. The start
// stays fixed. Library events, release and turning the tool on again do not change the result.
test('Crosshair ruler drag moves only the endpoint by touch delta and survives library events and release', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setCrosshairConfig({ pointSize: 0.1 });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  harness.touchStart(208, 180);
  harness.touchEnd(208, 180);
  const originalAnchor = harness.manager._crosshairRulerAnchor;

  // Drag from far away by 20 right and 20 up, then send library events.
  harness.touchStart(10, 220);
  assert.equal(overlay.children[0].style.left, '210px');
  harness.touchMove(30, 200);
  harness.move(30, 200);
  harness.touchEnd(30, 200);
  harness.move(30, 200);
  harness.click(30, 200);
  harness.manager.setActiveTool('crosshair');

  // The end moved by 20 and 20; the start dot and the ruler start are unchanged.
  assert.equal(overlay.style.display, 'block');
  assert.equal(overlay.children[0].style.left, '230px');
  assert.equal(overlay.children[1].style.top, '160px');
  assert.equal(overlay.children[8].style.left, '150px');
  assert.equal(overlay.children[8].style.top, '148px');
  assert.equal(harness.manager._crosshairRulerAnchor, originalAnchor);
  assert.match(overlay.children[11].textContent, /^12 points \(-1.41%, -1.2\)\n8 bars, 8s$/);
  assert.deepEqual(harness.latestDrawings(), []);
});

// The ruler can be dragged into the empty area right of the last candle. Bars are counted by
// position there (10 bars), not cut off at the last candle. The candle data index still points to
// the last real candle.
test('Crosshair ruler measures logical bars in future space without clamping them to the final candle', () => {
  // Only two candles, and no time exists right of x = 40.
  const harness = createFakeChartEnvironment({
    nullCoordinateTimeFromX: 40,
    seriesData: [{ time: 1, open: 90, high: 91, low: 80, close: 85 }, { time: 2, open: 90, high: 91, low: 80, close: 85 }],
    touch: true,
  });

  harness.manager.setActiveTool('crosshair');
  harness.touchStart(248, 180);
  harness.touchEnd(248, 180);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.match(overlay.children[11].textContent, /\n10 bars, 10s$/);
  assert.equal(harness.manager._crosshairRulerAnchor.dataIndex, 1);
  assert.equal(harness.manager._lastCrosshairState.dataIndex, 1);
});

// The time passed comes from the real candle times. Across a one-day gap (for example a weekend)
// it shows "1d 6m", not just 6 bars times one minute.
test('Crosshair ruler elapsed time follows actual timestamps across gaps instead of multiplying bars by timeframe', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  // Fake time axis with a one-day jump from candle 20 on.
  harness.timeScale.coordinateToTime = (x) => {
    const bar = Math.max(1, Math.round(x / 10));
    return bar * 60 + (bar >= 20 ? 86400 : 0);
  };

  harness.manager.setActiveTool('crosshair');
  harness.touchStart(208, 180);
  harness.touchEnd(208, 180);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.match(overlay.children[11].textContent, /\n6 bars, 1d 6m$/);
  assert.doesNotMatch(overlay.children[11].textContent, /6 bars, 6m$/);
});

// On M15, 6 bars show "1h 30m" (the minutes are not dropped), and 8 bars show "2h".
test('Crosshair ruler preserves remaining minutes after whole hours', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.timeScale.coordinateToTime = (x) => Math.max(1, Math.round(x / 10)) * 15 * 60;
  harness.manager.setCrosshairConfig({ timeframe: 'M15' });
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(210, 180);
  harness.touchEnd(210, 180);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.match(overlay.children[11].textContent, /\n6 bars, 1h 30m$/);

  // Drag the end two more candles to the right.
  harness.touchStart(10, 250);
  harness.touchMove(30, 250);
  harness.touchEnd(30, 250);
  assert.match(overlay.children[11].textContent, /\n8 bars, 2h$/);
});

// When the price axis zooms or new data arrives, the cursor and ruler keep their screen spots, and
// their prices, times and the info box are worked out again for the new scale.
test('Crosshair live-scale refresh keeps both ruler labels and measurement aligned with retained screen positions', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setCrosshairConfig({ pointSize: 0.01 });
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(180, 160);
  harness.touchEnd(180, 160);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');

  // Change the price scale and shift the times, then refresh.
  harness.setPriceCoordinateMapping(110, 20);
  harness.timeScale.coordinateToTime = (x) => Math.max(1, Math.round(x / 10)) + 3600;
  harness.manager.refreshCrosshairData();

  assert.equal(overlay.children[0].style.left, '180px');
  assert.equal(overlay.children[1].style.top, '160px');
  assert.equal(overlay.children[8].style.left, '150px');
  assert.equal(overlay.children[8].style.top, '148px');
  assert.equal(overlay.children[2].textContent, '102');
  assert.equal(overlay.children[9].textContent, '102.6');
  assert.equal(harness.manager._crosshairRulerAnchor.time, 3615);
  assert.equal(harness.manager._lastCrosshairState.time, 3618);
  assert.match(overlay.children[11].textContent, /^60 points .*\n3 bars, 3s$/);
});

// The broker point size is kept when only other settings change. It is cleared when the symbol
// changes, and invalid sizes are ignored. The code never guesses a size from the symbol name. With
// no point size, the info box shows "Price change" instead of points.
test('Crosshair point metadata clears by context and survives partial magnet config without symbol guesses', () => {
  const harness = createFakeChartEnvironment({ priceFormat: {}, touch: true });
  harness.manager.setCrosshairConfig({ symbol: 'GBPUSD', pointSize: 0.00001 });
  assert.equal(harness.manager._resolveCrosshairPointSize(), 0.00001);

  // Changing only the magnet setting keeps the point size.
  harness.manager.setCrosshairConfig({ snap: { enabled: true } });
  assert.equal(harness.manager._resolveCrosshairPointSize(), 0.00001);

  // A new symbol with no point size: none. Setting a size and then a new symbol: none again. A
  // negative size: none.
  harness.manager.setCrosshairConfig({ symbol: 'BTCUSD', pointSize: null });
  assert.equal(harness.manager._resolveCrosshairPointSize(), null);
  harness.manager.setCrosshairConfig({ pointSize: 0.01 });
  harness.manager.setCrosshairConfig({ symbol: 'XAUUSD' });
  assert.equal(harness.manager._resolveCrosshairPointSize(), null);
  harness.manager.setCrosshairConfig({ pointSize: -1 });
  assert.equal(harness.manager._resolveCrosshairPointSize(), null);
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(180, 170);
  harness.touchEnd(180, 170);
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.match(overlay.children[11].textContent, /^Price change/);
  assert.doesNotMatch(overlay.children[11].textContent, /points/);
});

// Odd events must not move or break the cursor: a move with no point, a cancelled touch, and two
// finger gestures (which belong to pinch zoom).
test('Crosshair survives empty move events, touch cancellation, and suppressed multitouch gestures', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  const [vertical, horizontal] = overlay.children;

  // Two fingers and a helper that builds a touch event from a list of fingers.
  const first = { clientX: 148, clientY: 148, identifier: 1 };
  const second = { clientX: 210, clientY: 180, identifier: 2 };
  const event = (touches: any[], changedTouches = touches) => ({
    touches,
    changedTouches,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
    stopImmediatePropagation: () => undefined,
  });

  // Call the touch and move handlers directly with these odd events.
  harness.manager._handleCrosshairMove({});
  harness.manager._handleTouchCancel(event([]));
  harness.manager._handleTouchStart(event([first, second], [second]));
  harness.manager._handleTouchMove(event([first, second]));
  harness.manager._handleCrosshairMove({ point: { x: 210, y: 180 }, time: 21 });
  harness.manager._handleTouchEnd(event([], [first, second]));

  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '150px');
  assert.equal(horizontal.style.top, '148px');
  assert.equal(harness.manager._crosshairLocked, false);
  assert.deepEqual(harness.latestDrawings(), []);
});

// If the crosshair is turned on before any candles exist, it waits. When data arrives and the
// chart refreshes, the cursor appears in the middle.
test('Crosshair retries its centered seed when candle data arrives after activation', () => {
  const seriesData: Array<Record<string, number>> = [];
  const harness = createFakeChartEnvironment({ seriesData, touch: true });
  harness.manager.setActiveTool('crosshair');
  assert.equal(harness.manager._regularCrosshairSeedPending, true);
  assert.equal(harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true'), undefined);

  seriesData.push({ time: 1, open: 90, high: 95, low: 80, close: 92 });
  harness.manager.refreshCrosshairData();
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');
  assert.equal(overlay.children[0].style.left, '150px');
  assert.equal(harness.manager._regularCrosshairSeedPending, false);
});

// A waiting cursor draw is thrown away when the tool is turned off or when the saved drawings are
// loaded again. Turning the crosshair on again shows it in the middle, as new.
test('Crosshair toggle-off and drawing replay discard any queued cursor render', () => {
  for (const reset of ['toggle-off', 'replay']) {
    const harness = createFakeChartEnvironment({ deferredAnimationFrames: true, touch: true });
    harness.manager.setActiveTool('crosshair');
    harness.flushAnimationFrames();
    const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
    assert.equal(overlay.style.display, 'block');

    // Start a drag so a cursor draw is waiting, then reset in one of the two ways.
    harness.touchStart(148, 148);
    harness.touchMove(160, 170);
    if (reset === 'toggle-off') {
      harness.manager.setActiveTool('none');
    } else {
      harness.manager.setSerializedDrawings([]);
    }

    harness.flushAnimationFrames();
    harness.manager.refreshCrosshairData();
    harness.flushAnimationFrames();
    assert.equal(overlay.style.display, 'none');
    assert.equal(harness.manager._lastCrosshairParam, null);
    assert.equal(harness.manager._pendingCrosshairState, null);

    harness.manager.setActiveTool('crosshair');
    harness.flushAnimationFrames();
    assert.equal(overlay.style.display, 'block');
    assert.equal(overlay.children[0].style.left, '150px');
    assert.equal(overlay.children[1].style.top, '148px');
  }
});

// The Area inspector is a crosshair mode for Area charts (a filled line chart). It is off by
// default, and changing the magnet setting does not switch it on or off.
test('Area inspector configuration is disabled by default and remains settable independently of magnet mode', () => {
  const harness = createFakeChartEnvironment();

  assert.equal(harness.manager._crosshairConfig.areaSeriesInspector, false);

  harness.manager.setCrosshairConfig({ areaSeriesInspector: true });
  harness.manager.setCrosshairConfig({ snap: { enabled: true, type: 'ohlc-nearest' } });
  assert.equal(harness.manager._crosshairConfig.areaSeriesInspector, true);

  harness.manager.setCrosshairConfig({ areaSeriesInspector: false });
  assert.equal(harness.manager._crosshairConfig.areaSeriesInspector, false);
});

// With the Area inspector on, a trend line still uses the exact tapped prices (90 and 80), not the
// Area line values. The inspector only affects the crosshair.
test('Area inspector configuration does not snap ordinary drawing tools to Area values', () => {
  const harness = createFakeChartEnvironment({
    seriesData: [
      { time: 1, value: 92 },
      { time: 2, value: 94 },
    ],
  });

  harness.manager.setCrosshairConfig({ areaSeriesInspector: true });
  harness.manager.setActiveTool('trendline');
  harness.click(10, 100, 1);
  harness.click(20, 200, 2);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.deepEqual(drawings[0].points.map((point: any) => point.price), [90, 80]);
});

// When turned on, the inspector starts on the newest Area point, shows a dot on the line and an
// info popup with the value and date, and hides the horizontal line and axis labels. The popup has
// no open/high/low/close rows. The app gets that point as a candle. When the pointer moves, it
// jumps to the nearest point's time and value, even if the finger is far below the line.
test('Area inspector seeds the latest point and snaps movement to the nearest Area time and value', () => {
  const harness = createFakeChartEnvironment({
    seriesData: [
      { time: 1, value: 92 },
      { time: 2, value: 94 },
      { time: 3, value: 97 },
    ],
    touch: true,
  });

  // Turn on the inspector for a daily chart and turn on the crosshair.
  harness.manager.setCrosshairConfig({ areaSeriesInspector: true, timeframe: '1D' });
  harness.manager.setActiveTool('crosshair');

  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.ok(overlay);
  const [vertical, horizontal, priceLabel, timeLabel, center, tooltip] = overlay.children;

  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '30px');
  assert.equal(horizontal.style.display, 'none');
  assert.equal(center.style.left, '30px');
  assert.equal(center.style.top, '30px');
  assert.equal(priceLabel.style.display, 'none');
  assert.equal(timeLabel.style.display, 'none');
  assert.match(tooltip.innerHTML, />97</);
  assert.match(tooltip.innerHTML, /01 Jan 1970/);
  assert.doesNotMatch(tooltip.innerHTML, />O</);

  // The app gets the point as a candle where open, high, low and close are all the value.
  assert.deepEqual(harness.crosshairMessages().at(-1)?.candle, {
    close: 97,
    high: 97,
    low: 97,
    open: 97,
    time: 3,
    volume: null,
  });

  // Move between points and far below the line.
  // The pointer is between points and far below the series. Area inspection
  // must still land on point 2 rather than deriving a price from pointer Y.
  harness.move(16, 240, 2);

  // The cursor is on point 2 (value 94) and the app is told so.
  assert.equal(vertical.style.left, '20px');
  assert.equal(center.style.left, '20px');
  assert.equal(center.style.top, '60px');
  assert.match(tooltip.innerHTML, />94</);
  assert.equal(harness.crosshairMessages().at(-1)?.candle?.time, 2);
  assert.equal(harness.crosshairMessages().at(-1)?.candle?.close, 94);
});

// If the inspector is turned on before any data exists, it waits. When data arrives and the chart
// refreshes, it shows the newest point.
test('Area inspector retries its initial latest-point seed when data arrives after activation', () => {
  const seriesData: Array<Record<string, number>> = [];
  const harness = createFakeChartEnvironment({ seriesData, touch: true });

  harness.manager.setCrosshairConfig({ areaSeriesInspector: true });
  harness.manager.setActiveTool('crosshair');

  assert.equal(harness.manager._areaInspectorSeedPending, true);
  assert.equal(
    harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true'),
    undefined,
  );

  // Data arrives: two points, then a refresh.
  seriesData.push(
    { time: 1, value: 92 },
    { time: 2, value: 94 },
  );

  harness.manager.refreshCrosshairData();

  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.ok(overlay);
  const [vertical, horizontal, , , center, tooltip] = overlay.children;
  assert.equal(harness.manager._areaInspectorSeedPending, false);
  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '20px');
  assert.equal(horizontal.style.display, 'none');
  assert.equal(center.style.left, '20px');
  assert.match(tooltip.innerHTML, />94</);
});

// A two-finger touch (pinch) hides the inspector and does not lock it. A tap locks it on the
// nearest point and shows a lock badge. A drag while locked moves it. A tap again unlocks and
// hides it, and a later data refresh does not bring it back until the user touches again.
test('Area inspector preserves touch drag, tap lock, unlock, and pinch suppression', () => {
  const harness = createFakeChartEnvironment({
    seriesData: [
      { time: 1, value: 92 },
      { time: 2, value: 94 },
      { time: 3, value: 97 },
    ],
    touch: true,
  });

  // Builds a touch event from a list of fingers.
  const makeGestureEvent = (touches: any[], changedTouches = touches) => ({
    changedTouches,
    preventDefault: () => undefined,
    stopImmediatePropagation: () => undefined,
    stopPropagation: () => undefined,
    touches,
  });

  harness.manager.setCrosshairConfig({ areaSeriesInspector: true });
  harness.manager.setActiveTool('crosshair');
  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  const [vertical, , , , , , lockBadge] = overlay.children;

  // Two fingers down, then one lifts: this is a pinch, not a tap.
  const first = { clientX: 16, clientY: 220, identifier: 1 };
  const second = { clientX: 50, clientY: 220, identifier: 2 };
  harness.manager._handleTouchStart(makeGestureEvent([first, second], [second]));
  assert.equal(overlay.style.display, 'none');
  assert.equal(harness.manager._crosshairLocked, false);
  harness.manager._handleTouchEnd(makeGestureEvent([], [second]));
  assert.equal(harness.manager._crosshairLocked, false);

  // A single tap: the inspector locks on point 2 and shows the lock badge.
  harness.touchStart(16, 220);
  harness.touchEnd(16, 220);
  assert.equal(harness.manager._crosshairLocked, true);
  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '20px');
  assert.equal(lockBadge.style.display, 'block');

  // A drag to the left while locked: it moves to point 1 and stays locked.
  harness.touchStart(26, 220);
  harness.touchMove(6, 260);
  harness.touchEnd(6, 260);
  assert.equal(harness.manager._crosshairLocked, true);
  assert.equal(overlay.style.display, 'block');
  assert.equal(vertical.style.left, '10px');

  // Another tap: unlock and hide.
  harness.touchStart(6, 260);
  harness.touchEnd(6, 260);
  assert.equal(harness.manager._crosshairLocked, false);
  assert.equal(overlay.style.display, 'none');

  // A deliberate unlock is not an incomplete initial seed. Live refreshes
  // must keep the inspector dismissed until the user interacts again.
  harness.manager.refreshCrosshairData();
  assert.equal(overlay.style.display, 'none');
});

// With no tool selected, touches are left to the chart (nothing is blocked), no crosshair overlay
// is built, no crosshair messages are sent and no drawing is made.
test('No drawing tool selected leaves chart touches passive and hides drawing UI', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  assert.equal(harness.manager.getActiveTool(), 'none');
  const startEvent = harness.touchStart(120, 140);
  const moveEvent = harness.touchMove(124, 144);
  const endEvent = harness.touchEnd(124, 144);
  harness.move(124, 144);
  harness.click(124, 144);

  assert.equal(startEvent.preventDefaultCalls, 0);
  assert.equal(moveEvent.preventDefaultCalls, 0);
  assert.equal(endEvent.preventDefaultCalls, 0);
  assert.equal(harness.host.style.touchAction, 'none');
  assert.equal(harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true'), undefined);
  assert.deepEqual(harness.crosshairMessages(), []);
  assert.deepEqual(harness.latestDrawings(), []);
});

// With magnet mode on, a trend line point tapped near a candle's high snaps to that high (5). OHLC
// means the open, high, low and close prices of a candle.
test('Magnet mode snaps drawing anchors to nearby OHLC prices', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setCrosshairConfig({
    snap: { enabled: true, type: 'ohlc-nearest', thresholdPx: 18 },
  });

  harness.manager.setActiveTool('trendline');
  harness.click(10, 954);
  harness.click(20, 954);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'trendline');
  assert.equal(drawings[0].points[0].price, 5);
  assert.equal(drawings[0].points[1].price, 5);
});

// Saved drawings that the app loads back ("serialized" = saved as data) are shown at once and stay
// visible whatever tool is picked. Only "hide all drawings" hides them, and turning it off shows
// them again.
test('Serialized drawings stay visible regardless of the selected drawing tool', () => {
  const harness = createFakeChartEnvironment();

  // Load a saved text level and a saved Fibonacci drawing.
  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'text_level_saved',
      kind: 'textLevel',
      label: 'Entry',
      points: [{ time: 1, price: 90 }],
      text: 'Entry',
    },
    {
      hidden: false,
      id: 'fib_saved',
      kind: 'fib',
      label: 'Fib',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },
  ]);

  // The drawing objects attached to the series, one per saved drawing.
  const textLevelPrimitive: any = harness.attachedPrimitives[0];
  const fibPrimitive: any = harness.attachedPrimitives[1];

  // TradingView parity: restored drawings render immediately, before any
  // drawing tool is armed.
  assert.equal(textLevelPrimitive._options.visible, true);
  assert.equal(fibPrimitive._options.visible, true);
  assert.equal(harness.latestDrawings().length, 2);
  assert.equal(harness.latestDrawings()[0].hidden, false);

  // Switch between tools: both drawings stay visible.
  harness.manager.setActiveTool('textLevel');
  assert.equal(textLevelPrimitive._options.visible, true);
  assert.equal(fibPrimitive._options.visible, true);

  harness.manager.setActiveTool('fib');
  assert.equal(textLevelPrimitive._options.visible, true);
  assert.equal(fibPrimitive._options.visible, true);

  harness.manager.setActiveTool('none');
  assert.equal(textLevelPrimitive._options.visible, true);
  assert.equal(fibPrimitive._options.visible, true);

  // Hide all, then show all again.
  harness.manager.setDrawingsHidden(true);
  assert.equal(textLevelPrimitive._options.visible, false);
  assert.equal(fibPrimitive._options.visible, false);

  harness.manager.setDrawingsHidden(false);
  assert.equal(textLevelPrimitive._options.visible, true);
  assert.equal(fibPrimitive._options.visible, true);
});

// Two clicks make one trend line. The saved record has its kind and type, two points, the main
// pane, no extension, the default blue color and create/update times. The tool stays selected
// after the line is done, and the app is told no drawing is in progress.
test('Trend Line creates a two-point line and keeps only that tool selected', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.move(20, 90);
  harness.click(20, 90);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'trendline');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].type, 'trendline');
  assert.equal(drawings[0].paneId, 'main');
  assert.equal(drawings[0].extendMode, 'none');
  assert.equal(drawings[0].style.color, '#2962FF');
  assert.equal(typeof drawings[0].createdAt, 'number');
  assert.equal(typeof drawings[0].updatedAt, 'number');
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);
  const toolMessages = harness.toolsChanged();
  assert.equal(toolMessages[toolMessages.length - 1]?.drawingActive, false);
});

// In crosshair mode, a click on a trend line selects it, and the Delete key removes it.
test('Trend Line can be selected and deleted from crosshair mode', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(20, 90);
  harness.manager.setActiveTool('crosshair');

  // Clear the short pause after switching tools, so the next click counts at once.
  (harness.manager as any)._ignoreCrosshairClickUntil = 0;
  harness.click(15, 95);

  assert.equal(harness.latestDrawings()[0].selected, true);
  (harness.manager as any)._handleKeyDown({ key: 'Delete', preventDefault: () => undefined });

  assert.equal(harness.latestDrawings().length, 0);
});

// On a phone, dragging a line end moves only that end, and dragging the middle moves the whole
// line. During the drag no drawing messages are sent to the app; only one at the end. This keeps
// the app's screen from redrawing on every finger move.
test('Trend Line direct mobile editing moves endpoints and whole lines without React move spam', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('trendline');

  // Draw a line by dragging.
  harness.touchStart(10, 100);
  harness.touchMove(100, 60);
  harness.touchEnd(100, 60);
  assert.equal(harness.latestDrawings().length, 1);

  // Drag the first end by 10 right and 10 down. No message during the move.
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(10, 100);
  const messagesBeforeEndpointMove = harness.drawingMessages().length;
  harness.touchMove(20, 110);
  assert.equal(harness.drawingMessages().length, messagesBeforeEndpointMove);
  harness.touchEnd(20, 110);

  // The first end moved; the second end did not.
  let drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].points[0].time, 2);
  assert.equal(drawings[0].points[0].price, 89);
  assert.equal(drawings[0].points[1].time, 10);
  assert.equal(drawings[0].points[1].price, 94);

  // Draw the line once on a fake canvas, so its screen position is known for hit testing.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  // Drag the middle of the line: both ends move by one candle and one price unit.
  harness.touchStart(60, 85);
  const messagesBeforeBodyMove = harness.drawingMessages().length;
  harness.touchMove(70, 95);
  assert.equal(harness.drawingMessages().length, messagesBeforeBodyMove);
  harness.touchEnd(70, 95);

  drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 3);
  assert.equal(drawings[0].points[0].price, 88);
  assert.equal(drawings[0].points[1].time, 11);
  assert.equal(drawings[0].points[1].price, 93);
});

// On a phone, one drag draws a trend line. The touch events are blocked from the browser so the
// chart does not scroll while drawing, and the tool stays selected.
test('Trend Line supports direct mobile drag input without chart pan interference', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('trendline');
  const startEvent = harness.touchStart(10, 100);
  const moveEvent = harness.touchMove(40, 80);
  const endEvent = harness.touchEnd(40, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'trendline');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);
  const toolMessages = harness.toolsChanged();
  assert.equal(toolMessages[toolMessages.length - 1]?.drawingActive, false);
  assert.equal(startEvent.preventDefaultCalls, 1);
  assert.equal(moveEvent.preventDefaultCalls, 1);
  assert.equal(endEvent.preventDefaultCalls, 1);
  assert.equal(harness.host.style.touchAction, 'none');
});

// The measure tool (a box) can be finished with taps right of the last candle, where no time
// exists, and even when the phone sends a touch end with an empty finger list. The second point is
// later in time and at another price, and the box with its info label is drawn.
test('Direct touch box tools commit in empty chart space even when touchend has no changed touch', () => {
  const harness = createFakeChartEnvironment({ nullCoordinateTimeFromX: 250, touch: true });

  harness.manager.setActiveTool('measure');
  harness.touchStart(20, 120);
  harness.touchEnd(20, 120, { emptyChangedTouches: true });
  harness.touchStart(320, 80);
  harness.touchEnd(320, 80, { emptyChangedTouches: true });

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'measure');
  assert.equal(drawings[0].points.length, 2);
  assert.ok(drawings[0].points[1].time > drawings[0].points[0].time);
  assert.notEqual(drawings[0].points[1].price, drawings[0].points[0].price);

  // Draw the box on a fake canvas: a wide label box must be painted.
  harness.manager.setActiveTool('measure');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const renderer = primitive.paneViews()[0].renderer();
  const drawTarget = createFakeBitmapTarget();
  renderer.draw(drawTarget.target);
  assert.ok(drawTarget.roundRects.some((rect) => rect.width > 250 && rect.height > 30));
});

// A Fibonacci retracement has levels from 0 to 1 (such as 0.618 and 0.786), with no extra 0.65
// level, no levels above 1, no "golden pocket" zone and no extension by default. The record
// carries the chart symbol and timeframe. Level prices are spread between the two points, and the
// renderer paints fills and one line per level.
test('Fibonacci Retracement creates standard 0-1 retracement levels without default zones', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setCrosshairConfig({ symbol: 'BTCUSD', timeframe: 'M1' });
  harness.manager.setActiveTool('fib');
  harness.click(10, 100);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'fib');
  assert.equal(drawings[0].type, 'fibRetracement');
  assert.equal(drawings[0].symbol, 'BTCUSD');
  assert.equal(drawings[0].timeframe, 'M1');
  assert.equal(drawings[0].points.length, 2);
  assert.ok(drawings[0].levels.some((level: any) => level.value === 0.618));
  assert.ok(drawings[0].levels.some((level: any) => level.value === 0.786));
  assert.equal(drawings[0].levels.some((level: any) => level.value === 0.65), false);
  assert.equal(drawings[0].levels.some((level: any) => level.value > 1), false);
  assert.equal(drawings[0].goldenPocket.enabled, false);
  assert.equal(drawings[0].extendMode, 'none');

  // Check each level's price: 0 is at the second point's price and 1 at the first point's price.
  harness.manager.setActiveTool('fib');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  const prices = primitive.getLevelPrices();
  assert.equal(prices.find((level: any) => level.value === 0).price, 90);
  assert.equal(prices.find((level: any) => level.value === 0.5).price, 91);
  assert.equal(prices.find((level: any) => level.value === 1).price, 92);
  assert.equal(Number(prices.find((level: any) => level.value === 0.618).price.toFixed(3)), 91.236);
  assert.equal(Number(prices.find((level: any) => level.value === 0.786).price.toFixed(3)), 91.572);

  // Draw on a fake canvas.
  primitive.updateAllViews();
  const renderer = primitive.paneViews()[0].renderer();
  const drawTarget = createFakeBitmapTarget();
  renderer.draw(drawTarget.target);
  assert.ok(drawTarget.fillRects.length > 0);
  assert.ok(drawTarget.lines.length >= drawings[0].levels.length);
});

// When the fib is very small, its level labels are moved so they do not cover each other.
test('Fibonacci Retracement stacks crowded horizontal level labels without overlap', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('fib');
  harness.click(10, 300);
  harness.click(30, 310);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);

  // Take the label boxes, sort them from top to bottom, and check each starts below the one
  // before.
  const labelRects = drawTarget.roundRects.filter((rect) => rect.width > 24 && rect.height > 8);
  assert.ok(labelRects.length >= 5);
  const sorted = labelRects.slice().sort((a, b) => a.y - b.y);
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const current = sorted[index];
    assert.ok(current.y >= previous.y + previous.height);
  }
});

// A saved fib that goes down (from 200 to 100) gets the right level prices when loaded back, for
// example 0.618 at 138.2, and no levels above 1.
test('Fibonacci Retracement calculates bearish direction accurately on restore', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([{
    id: 'fib_bearish',
    kind: 'fib',
    label: 'Bearish Fib',
    points: [{ time: 1, price: 200 }, { time: 3, price: 100 }],
  }]);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  const prices = primitive.getLevelPrices();
  assert.equal(prices.find((level: any) => level.value === 0).price, 200);
  assert.equal(prices.find((level: any) => level.value === 0.5).price, 150);
  assert.equal(prices.find((level: any) => level.value === 1).price, 100);
  assert.equal(Number(prices.find((level: any) => level.value === 0.618).price.toFixed(1)), 138.2);
  assert.equal(prices.some((level: any) => level.value > 1), false);
});

// On a phone, a fib end can be dragged alone, and the middle drags the whole fib. No drawing
// messages are sent during a drag, only at the end.
test('Fibonacci Retracement supports mobile anchor and body editing without React move spam', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('fib');
  harness.touchStart(10, 100);
  harness.touchMove(120, 60);
  harness.touchEnd(120, 60);

  let drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'fib');

  // Drag the second end.
  harness.manager.setActiveTool('crosshair');
  harness.touchStart(120, 60);
  const messagesBeforeAnchorMove = harness.drawingMessages().length;
  harness.touchMove(130, 70);
  assert.equal(harness.drawingMessages().length, messagesBeforeAnchorMove);
  harness.touchEnd(130, 70);

  drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 1);
  assert.equal(drawings[0].points[0].price, 90);
  assert.equal(drawings[0].points[1].time, 13);
  assert.equal(drawings[0].points[1].price, 93);

  // After a draw, a touch in the middle is found as the "body" of the fib.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal((harness.manager as any)._hitTestEditableDrawingAtPoint({ x: 70, y: 85 })?.part, 'body');

  // Drag the body: both points move by one candle and one price unit.
  harness.touchStart(70, 85);
  const messagesBeforeBodyMove = harness.drawingMessages().length;
  harness.touchMove(80, 95);
  assert.equal(harness.drawingMessages().length, messagesBeforeBodyMove);
  harness.touchEnd(80, 95);

  drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 2);
  assert.equal(drawings[0].points[0].price, 89);
  assert.equal(drawings[0].points[1].time, 14);
  assert.equal(drawings[0].points[1].price, 92);
});

// The Highlight Box (tool name "brush") marks a price zone. Two clicks make it. The record has its
// type, label, two points, no extension, a "neutral" zone type, light blue fill with a blue
// border, and alert data: the events an alert could watch (enter/exit the zone, touch the top or
// bottom, close inside or beyond) and the zone's top and bottom prices.
test('Highlight Box creates a two-point box drawing with persistence metadata', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('brush');
  harness.click(10, 100);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'brush');
  assert.equal(drawings[0].type, 'highlightBox');
  assert.equal(drawings[0].paneId, 'main');
  assert.equal(drawings[0].label, 'Highlight');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'none');
  assert.equal(drawings[0].extendUntil, 'none');
  assert.equal(drawings[0].zoneType, 'neutral');
  assert.equal(drawings[0].style.fillColor, 'rgba(41, 98, 255, 0.15)');
  assert.equal(drawings[0].style.borderColor, '#2962FF');

  // The alert events this zone supports, then the zone's top and bottom prices.
  assert.deepEqual(drawings[0].alertMetadata.supportedEvents, [
    'enter-zone',
    'exit-zone',
    'touch-top',
    'touch-bottom',
    'close-inside',
    'close-beyond',
  ]);

  assert.equal(drawings[0].alertMetadata.priceTop, 92);
  assert.equal(drawings[0].alertMetadata.priceBottom, 90);
  assert.equal(typeof drawings[0].createdAt, 'number');
  assert.equal(typeof drawings[0].updatedAt, 'number');
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);
});

// The Rectangle is a plain shape, separate from the Highlight Box: it has gray styling, no label,
// and no zone type, zone extension or alert data.
test('Rectangle creates a separate two-point shape drawing without highlight metadata', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('rectangle');
  harness.click(10, 100);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'rectangle');
  assert.equal(drawings[0].type, 'rectangle');
  assert.equal(drawings[0].paneId, 'main');
  assert.equal(drawings[0].label, 'Rectangle');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'none');
  assert.equal(drawings[0].zoneType, undefined);
  assert.equal(drawings[0].extendUntil, undefined);
  assert.equal(drawings[0].alertMetadata, undefined);
  assert.equal(drawings[0].style.fillColor, 'rgba(100, 116, 139, 0.12)');
  assert.equal(drawings[0].style.borderColor, '#64748B');
  assert.equal(drawings[0].style.showLabel, false);
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);
});

// Loading a saved rectangle and a saved highlight box keeps each one's own type and style (the
// rectangle stays dashed with no zone; the box stays a "demand" zone). A touch inside the
// rectangle is found as its body.
test('Rectangle restore keeps shape styling independent from Highlight Box records', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      id: 'saved_rectangle',
      kind: 'rectangle',
      label: 'Rectangle saved',
      points: [{ time: 1, price: 90 }, { time: 8, price: 96 }],
      style: {
        borderColor: '#334155',
        borderStyle: 'dashed',
        fillColor: 'rgba(51, 65, 85, 0.12)',
        showLabel: true,
      },
      type: 'rectangle',
    },
    {
      id: 'saved_highlight',
      kind: 'brush',
      label: 'Demand zone',
      points: [{ time: 2, price: 88 }, { time: 4, price: 92 }],
      type: 'highlightBox',
      zoneType: 'demand',
    },
  ]);

  // Each record keeps its own kind, type, zone data and style.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 2);
  assert.equal(drawings[0].kind, 'rectangle');
  assert.equal(drawings[0].type, 'rectangle');
  assert.equal(drawings[0].zoneType, undefined);
  assert.equal(drawings[0].style.borderStyle, 'dashed');
  assert.equal(drawings[1].kind, 'brush');
  assert.equal(drawings[1].type, 'highlightBox');
  assert.equal(drawings[1].zoneType, 'demand');

  // Draw the rectangle once so its screen position is known, then test a point inside it.
  const primitive: any = harness.attachedPrimitives[0];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(primitive.hitTest({ x: 45, y: 70 }, { isTouch: false })?.part, 'body');
});

// Two clicks make an oval inside the box of the two points. It has purple styling, no label and no
// zone data. The renderer paints one ellipse, and a point inside is found as its body.
test('Circle / Ellipse creates a separate two-point oval drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('ellipse');
  harness.click(10, 120);
  harness.move(70, 60);
  harness.click(70, 60);

  // One oval record with its defaults and no zone data.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'ellipse');
  assert.equal(drawings[0].type, 'ellipse');
  assert.equal(drawings[0].paneId, 'main');
  assert.equal(drawings[0].label, 'Circle / Ellipse');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'none');
  assert.equal(drawings[0].zoneType, undefined);
  assert.equal(drawings[0].extendUntil, undefined);
  assert.equal(drawings[0].alertMetadata, undefined);
  assert.equal(drawings[0].style.fillColor, 'rgba(139, 92, 246, 0.12)');
  assert.equal(drawings[0].style.borderColor, '#8B5CF6');
  assert.equal(drawings[0].style.showLabel, false);

  // Draw on a fake canvas and test a point inside the oval.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.equal(drawTarget.ellipses.length, 1);
  assert.equal(primitive.hitTest({ x: 40, y: 90 }, { isTouch: false })?.part, 'body');
});

// A saved oval loads back with its dashed style and has 8 resize handles (corners and edges). A
// touch on the bottom-left corner is found as that handle.
test('Circle / Ellipse restore keeps oval styling and resize handles', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      id: 'saved_ellipse',
      kind: 'ellipse',
      label: 'Ellipse saved',
      points: [{ time: 1, price: 90 }, { time: 8, price: 96 }],
      style: {
        borderColor: '#7C3AED',
        borderStyle: 'dashed',
        fillColor: 'rgba(124, 58, 237, 0.12)',
        showLabel: true,
      },
      type: 'ellipse',
    },
  ]);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'ellipse');
  assert.equal(drawings[0].type, 'ellipse');
  assert.equal(drawings[0].style.borderStyle, 'dashed');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  assert.equal(primitive.getHandleCoordinates().length, 8);
  assert.equal(primitive.hitTest({ x: 10, y: 100 }, { isTouch: false })?.part, 'bottom-left');
});

// The freehand brush keeps every point of the path (5 here), with its default pink color and width
// 3. It is drawn as connected lines, and a point on the path is found as its body. A saved path
// loads back with all points and its dashed style.
test('Freehand Brush creates and restores a multi-point path', () => {
  const harness = createFakeChartEnvironment();

  // Start with a click, move through three points, and finish with a click.
  harness.manager.setActiveTool('freehand');
  harness.click(10, 100);
  harness.move(20, 94);
  harness.move(30, 98);
  harness.move(40, 90);
  harness.click(50, 88);

  let drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'freehand');
  assert.equal(drawings[0].type, 'freehand');
  assert.equal(drawings[0].label, 'Freehand Brush 1');
  assert.equal(drawings[0].points.length, 5);
  assert.equal(drawings[0].style.color, '#EC4899');
  assert.equal(drawings[0].style.width, 3);

  // Draw on a fake canvas: at least four line pieces, and the path can be hit.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 4);
  assert.equal(primitive.hitTest({ x: 30, y: 98 }, { isTouch: false })?.part, 'body');

  // Load the same points back as a saved path with another style.
  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'freehand_saved',
      kind: 'freehand',
      label: 'Saved path',
      points: drawings[0].points,
      style: { color: '#BE185D', lineStyle: 'dashed', width: 4 },
      type: 'freehand',
    },
  ]);

  drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'freehand');
  assert.equal(drawings[0].points.length, 5);
  assert.equal(drawings[0].style.lineStyle, 'dashed');
});

// On a phone, one finger drag draws a freehand path with all its points, and the touch events are
// blocked so the chart does not scroll.
test('Freehand Brush supports direct mobile drag creation without trimming path points', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('freehand');
  const startEvent = harness.touchStart(10, 100);
  harness.touchMove(20, 96);
  harness.touchMove(30, 94);
  harness.touchMove(40, 92);
  const endEvent = harness.touchEnd(50, 90);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'freehand');
  assert.ok(drawings[0].points.length >= 5);
  assert.equal(startEvent.preventDefaultCalls, 1);
  assert.equal(endEvent.preventDefaultCalls, 1);
});

// Every saved field of a highlight box comes back unchanged: id, label, zone type, extension
// settings, hidden, locked, selected, create and update times, alert settings and style.
test('Highlight Box restore preserves serialized zone metadata and alert settings', () => {
  const harness = createFakeChartEnvironment();

  // A saved "London supply" zone with all fields filled in.
  harness.manager.setSerializedDrawings([{
    alertMetadata: {
      id: 'supply-alert-1',
      supportedEvents: ['enter-zone'],
      triggerOnce: true,
    },
    createdAt: 1000,
    extendMode: 'right',
    extendUntil: 'price-touch',
    hidden: true,
    id: 'supply_zone_saved',
    kind: 'brush',
    label: 'London supply',
    locked: true,
    paneId: 'main',
    points: [{ time: 1, price: 95 }, { time: 4, price: 90 }],
    selected: true,
    style: {
      borderColor: '#EF5350',
      borderStyle: 'dashed',
      fillColor: 'rgba(239, 83, 80, 0.14)',
      showMidline: true,
    },
    type: 'highlightBox',
    updatedAt: 2000,
    zoneType: 'supply',
  }]);

  // Every saved field comes back the same.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].id, 'supply_zone_saved');
  assert.equal(drawings[0].kind, 'brush');
  assert.equal(drawings[0].type, 'highlightBox');
  assert.equal(drawings[0].label, 'London supply');
  assert.equal(drawings[0].zoneType, 'supply');
  assert.equal(drawings[0].extendMode, 'right');
  assert.equal(drawings[0].extendUntil, 'price-touch');
  assert.equal(drawings[0].hidden, true);
  assert.equal(drawings[0].locked, true);
  assert.equal(drawings[0].selected, true);
  assert.equal(drawings[0].createdAt, 1000);
  assert.equal(drawings[0].updatedAt, 2000);
  assert.deepEqual(drawings[0].alertMetadata, {
    id: 'supply-alert-1',
    supportedEvents: ['enter-zone'],
    triggerOnce: true,
  });

  assert.equal(drawings[0].style.borderStyle, 'dashed');
  assert.equal(drawings[0].style.showMidline, true);
});

// A box extended to the right is painted up to the right edge of the chart, but its saved points
// (its anchors) do not move.
test('Highlight Box right extension renders to the pane edge without moving anchors', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([{
    extendMode: 'right',
    id: 'extended_demand_zone',
    kind: 'brush',
    label: 'Extended demand',
    points: [{ time: 1, price: 90 }, { time: 8, price: 96 }],
    style: { showLabel: false },
    type: 'highlightBox',
    zoneType: 'demand',
  }]);

  harness.manager.setActiveTool('brush');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const renderer = primitive.paneViews()[0].renderer();
  const drawTarget = createFakeBitmapTarget();
  renderer.draw(drawTarget.target);

  // The anchor box still ends at the second point; only the visible box reaches the edge.
  const geometry = primitive.getGeometry();
  assert.deepEqual(primitive.getPoints(), [{ time: 1, price: 90 }, { time: 8, price: 96 }]);
  assert.equal(geometry.anchorRect.anchorLeft, 10);
  assert.equal(geometry.anchorRect.anchorRight, 80);
  assert.equal(geometry.visibleRect.left, 10);
  assert.equal(geometry.visibleRect.right, 360);
  assert.ok(drawTarget.roundRects.some((rect) => rect.x === 10 && rect.width >= 349));
});

// On a selected box, a touch on a corner grabs the corner handle, not the body. Touches inside the
// box and inside the extended part are found as the body.
test('Highlight Box hit testing prefers handles over body and extended fill', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([{
    extendMode: 'right',
    id: 'editable_box',
    kind: 'brush',
    label: 'Editable Box',
    points: [{ time: 1, price: 90 }, { time: 8, price: 96 }],
    selected: true,
    style: { showLabel: false },
    type: 'highlightBox',
  }]);

  harness.manager.setActiveTool('brush');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  const hitContext = { isTouch: false, manager: harness.manager };
  assert.equal(primitive.hitTest({ x: 10, y: 40 }, hitContext)?.part, 'top-left');
  assert.equal(primitive.hitTest({ x: 45, y: 70 }, hitContext)?.part, 'body');
  assert.equal(primitive.hitTest({ x: 200, y: 70 }, hitContext)?.part, 'body');
});

// Resize rules: moving a corner changes both its time and price; moving the right edge changes
// only the time of that side; moving the bottom edge changes only the bottom price.
test('Highlight Box edge and corner resize math updates only the intended boundaries', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([{
    id: 'resize_math_box',
    kind: 'brush',
    label: 'Resize Math',
    points: [{ time: 5, price: 90 }, { time: 1, price: 100 }],
    type: 'highlightBox',
  }]);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];

  // The box points are in reverse order on purpose (first point is bottom-right), to prove the
  // math uses the real sides, not the point order.
  const originalPoints = [{ time: 5, price: 90 }, { time: 1, price: 100 }];

  assert.deepEqual(
    primitive.buildEditPoints('top-left', originalPoints, originalPoints[1], { time: 2, price: 110 }),
    [{ time: 5, price: 90 }, { time: 2, price: 110 }],
  );

  assert.deepEqual(
    primitive.buildEditPoints('right', originalPoints, originalPoints[0], { time: 7, price: 95 }),
    [{ time: 7, price: 90 }, { time: 1, price: 100 }],
  );

  assert.deepEqual(
    primitive.buildEditPoints('bottom', originalPoints, originalPoints[0], { time: 3, price: 80 }),
    [{ time: 5, price: 80 }, { time: 1, price: 100 }],
  );
});

// On a phone a box is drawn with one drag, then a corner is dragged to resize, then the body is
// dragged to move it. No drawing messages are sent during any drag, the touch events are blocked
// from the browser, and the tool stays selected.
test('Highlight Box direct mobile drag creation and resize avoid React move spam', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('brush');

  // Draw the box by dragging.
  const startEvent = harness.touchStart(10, 100);
  const messagesBeforeCreateMove = harness.drawingMessages().length;
  const moveEvent = harness.touchMove(80, 40);
  assert.equal(harness.drawingMessages().length, messagesBeforeCreateMove);
  const endEvent = harness.touchEnd(80, 40);

  let drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'brush');
  assert.equal(drawings[0].type, 'highlightBox');
  assert.equal(drawings[0].points[0].time, 1);
  assert.equal(drawings[0].points[0].price, 90);
  assert.equal(drawings[0].points[1].time, 8);
  assert.equal(drawings[0].points[1].price, 96);
  assert.equal(startEvent.preventDefaultCalls, 1);
  assert.equal(moveEvent.preventDefaultCalls, 1);
  assert.equal(endEvent.preventDefaultCalls, 1);
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);

  // Draw once so the box can be hit, then drag its corner in crosshair mode.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  harness.manager.setActiveTool('crosshair');
  const editStartEvent = harness.touchStart(80, 40);
  const messagesBeforeResizeMove = harness.drawingMessages().length;
  const editMoveEvent = harness.touchMove(90, 30);
  assert.equal(harness.drawingMessages().length, messagesBeforeResizeMove);
  const editEndEvent = harness.touchEnd(90, 30);

  // Only the dragged corner moved.
  drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 1);
  assert.equal(drawings[0].points[0].price, 90);
  assert.equal(drawings[0].points[1].time, 9);
  assert.equal(drawings[0].points[1].price, 97);
  assert.equal(editStartEvent.preventDefaultCalls, 1);
  assert.equal(editMoveEvent.preventDefaultCalls, 1);
  assert.equal(editEndEvent.preventDefaultCalls, 1);

  // Draw again, then drag the body: both points move by one candle and one price unit.
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  const bodyStartEvent = harness.touchStart(45, 70);
  const messagesBeforeBodyMove = harness.drawingMessages().length;
  const bodyMoveEvent = harness.touchMove(55, 60);
  assert.equal(harness.drawingMessages().length, messagesBeforeBodyMove);
  const bodyEndEvent = harness.touchEnd(55, 60);

  drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 2);
  assert.equal(drawings[0].points[0].price, 91);
  assert.equal(drawings[0].points[1].time, 10);
  assert.equal(drawings[0].points[1].price, 98);
  assert.equal(bodyStartEvent.preventDefaultCalls, 1);
  assert.equal(bodyMoveEvent.preventDefaultCalls, 1);
  assert.equal(bodyEndEvent.preventDefaultCalls, 1);
});

// One click places a text label at one point, with white text by default.
test('Text Label creates a one-point label drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('text');
  harness.click(10, 100);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'text');
  assert.equal(drawings[0].points.length, 1);
  assert.equal(drawings[0].style.textColor, '#FFFFFF');
});

// "Show object descriptions" hides extra description text on drawings. For a text label and a
// sticker, the text is the drawing itself, so it must still be painted when the switch is off.
test('Show object descriptions does not hide Text Label or Sticker object content', () => {
  for (const tool of ['text', 'smiley']) {
    const harness = createFakeChartEnvironment();
    harness.manager.setActiveTool(tool);
    harness.click(10, 100);
    const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];

    // Draws the drawing on a fake canvas and returns the texts it painted.
    const renderTexts = () => {
      primitive.updateAllViews();
      const drawTarget = createFakeBitmapTarget();
      primitive.paneViews()[0].renderer().draw(drawTarget.target);

      return drawTarget.texts;
    };

    assert.ok(renderTexts().length > 0);
    harness.manager.setShowObjectDescriptions(false);
    assert.ok(renderTexts().length > 0);
  }
});

// A Text Level is a price level with a text label. One click makes it at that candle and price.
// The record carries the symbol and timeframe, the text "Level", a line extended to the right, the
// label on the right, price text shown, a price axis label, a "neutral" type and no label offset.
// The price axis label shows the level price, and the label box has a size.
test('Text Level creates a snapped one-point price level drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setCrosshairConfig({ symbol: 'GBPUSD', timeframe: 'M5' });
  harness.manager.setActiveTool('textLevel');
  harness.click(120, 100, 12);

  // One text level record with its defaults.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'textLevel');
  assert.equal(drawings[0].type, 'textLevel');
  assert.equal(drawings[0].symbol, 'GBPUSD');
  assert.equal(drawings[0].timeframe, 'M5');
  assert.equal(drawings[0].points.length, 1);
  assert.equal(drawings[0].points[0].time, 12);
  assert.equal(drawings[0].points[0].price, 90);
  assert.equal(drawings[0].text, 'Level');
  assert.equal(drawings[0].levelLine.enabled, true);
  assert.equal(drawings[0].levelLine.extendMode, 'right');
  assert.equal(drawings[0].labelPosition, 'right');
  assert.equal(drawings[0].showPrice, true);
  assert.equal(drawings[0].showPriceAxisLabel, true);
  assert.equal(drawings[0].levelType, 'neutral');
  assert.deepEqual(drawings[0].labelOffset, { x: 0, y: 0 });

  // Draw once, then read the price axis label text and the label box size.
  harness.manager.setActiveTool('crosshair');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(primitive.priceAxisViews()[0].text(), '90');
  assert.ok(primitive.getGeometry().labelBox.width > 0);
});

// Turning "show object descriptions" off hides the level's text, its price axis label and makes
// the label area not touchable. Turning it on again brings all of that back. The drawing's own
// saved options (show price, show axis label) are not changed by the switch.
test('Show object descriptions hides Text Level labels without changing its saved options', () => {
  const harness = createFakeChartEnvironment();
  harness.manager.setSerializedDrawings([{
    id: 'text-level-description-test',
    kind: 'textLevel',
    label: 'Entry',
    points: [{ time: 1, price: 90 }],
    text: 'Entry',
    levelLine: {
      enabled: true,
      extendMode: 'right',
      lineColor: '#2962FF',
      lineStyle: 'solid',
      lineWidth: 1,
      opacity: 0.9,
    },
    showPrice: false,
    showPriceAxisLabel: true,
  }]);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];

  // Draws on a fake canvas and returns the painted texts. Also find the middle of the label box.
  const renderTexts = () => {
    primitive.updateAllViews();
    const drawTarget = createFakeBitmapTarget();
    primitive.paneViews()[0].renderer().draw(drawTarget.target);

    return drawTarget.texts;
  };

  const priceAxisView = primitive.priceAxisViews()[0];
  const labelBox = primitive.getGeometry().labelBox;
  const labelCenter = {
    x: (labelBox.left + labelBox.right) / 2,
    y: (labelBox.top + labelBox.bottom) / 2,
  };

  // Switch on (default): text painted, axis label visible, label area touchable.
  assert.ok(renderTexts().length > 0);
  assert.equal(priceAxisView.visible(), true);
  assert.equal(primitive.hitTest(labelCenter, { isTouch: false })?.part, 'label');

  // Switch off: nothing painted, no axis label, label area not touchable.
  harness.manager.setShowObjectDescriptions(false);
  assert.equal(renderTexts().length, 0);
  assert.equal(priceAxisView.visible(), false);
  assert.notEqual(primitive.hitTest(labelCenter, { isTouch: false })?.part, 'label');

  // Switch on again: everything is back and the saved options are unchanged.
  harness.manager.setShowObjectDescriptions(true);
  assert.ok(renderTexts().length > 0);
  assert.equal(priceAxisView.visible(), true);
  assert.equal(primitive.hitTest(labelCenter, { isTouch: false })?.part, 'label');
  assert.equal(primitive._options.showPrice, false);
  assert.equal(primitive._options.showPriceAxisLabel, true);
});

// On a phone, dragging the level line up changes only its price (90 to 92), not its time. No
// drawing messages are sent during the drag.
test('Text Level touch drag moves the level price without changing its time anchor', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'text_level_saved',
      kind: 'textLevel',
      label: 'Entry',
      points: [{ time: 1, price: 90 }],
      text: 'Entry',
      levelLine: { enabled: true, extendMode: 'right', lineColor: '#2962FF', lineWidth: 1, lineStyle: 'solid', opacity: 0.9 },
      showPriceAxisLabel: true,
    },
  ]);

  // Draw once so the line can be hit, then drag it up by 20 pixels.
  harness.manager.setActiveTool('crosshair');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  harness.touchStart(180, 100);
  const messagesBeforeMove = harness.drawingMessages().length;
  harness.touchMove(180, 80);
  assert.equal(harness.drawingMessages().length, messagesBeforeMove);
  harness.touchEnd(180, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 1);
  assert.equal(drawings[0].points[0].price, 92);
});

// Dragging the label (not the line) only moves the label: the level keeps its time and price, and
// the label offset is saved (left and down here).
test('Text Level touch drag on the label stores label offset without moving the level', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'text_level_label_saved',
      kind: 'textLevel',
      label: 'Entry',
      labelOffset: { x: 0, y: 0 },
      points: [{ time: 1, price: 90 }],
      text: 'Entry',
      levelLine: { enabled: true, extendMode: 'right', lineColor: '#2962FF', lineWidth: 1, lineStyle: 'solid', opacity: 0.9 },
      showPriceAxisLabel: true,
    },
  ]);

  harness.manager.setActiveTool('crosshair');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  // Start the drag in the middle of the label box.
  const labelBox = primitive.getGeometry().labelBox;
  const labelX = (labelBox.left + labelBox.right) / 2;
  const labelY = (labelBox.top + labelBox.bottom) / 2;

  harness.touchStart(labelX, labelY);
  const messagesBeforeMove = harness.drawingMessages().length;
  harness.touchMove(labelX - 30, labelY + 20);
  assert.equal(harness.drawingMessages().length, messagesBeforeMove);
  harness.touchEnd(labelX - 30, labelY + 20);

  const drawings = harness.latestDrawings();
  assert.equal(drawings[0].points[0].time, 1);
  assert.equal(drawings[0].points[0].price, 90);
  assert.ok(drawings[0].labelOffset.x < 0);
  assert.ok(drawings[0].labelOffset.y > 0);
});

// A tap on the label asks the app to open its own text editor, with the drawing id and current
// text. When the edit comes back, HTML tags are removed and line breaks become spaces before the
// text is saved, so no code can be stored in a drawing.
test('Text Level mobile tap on the label opens native editing and sanitizes persisted text', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'text_level_edit_saved',
      kind: 'textLevel',
      label: 'Entry',
      points: [{ time: 1, price: 90 }],
      text: 'Entry',
      levelLine: { enabled: true, extendMode: 'right', lineColor: '#2962FF', lineWidth: 1, lineStyle: 'solid', opacity: 0.9 },
      showPriceAxisLabel: true,
    },
  ]);

  harness.manager.setActiveTool('crosshair');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);

  const labelBox = primitive.getGeometry().labelBox;
  const labelX = (labelBox.left + labelBox.right) / 2;
  const labelY = (labelBox.top + labelBox.bottom) / 2;

  harness.touchStart(labelX, labelY);
  harness.touchEnd(labelX, labelY);

  // Exactly one edit request was sent, for this drawing and its text.
  const editRequests = harness.messages.filter((message) => message.type === 'DRAWING_TEXT_EDIT_REQUEST');
  assert.equal(editRequests.length, 1);
  assert.equal(editRequests[0].recordId, 'text_level_edit_saved');
  assert.equal(editRequests[0].text, 'Entry');

  // The app sends back text with HTML tags and a script tag.
  (harness.manager as any).applyTextRecordEdit(
    'text_level_edit_saved',
    '<b>Breakout</b>\n<script>x</script>',
  );

  const drawings = harness.latestDrawings();
  assert.equal(drawings[0].text, 'Breakout x');
  assert.equal(drawings[0].label, 'Breakout x');
});

// Three clicks make a pattern path (connected line pieces) with its purple default color.
test('Pattern Path creates a three-point polyline drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('patterns');
  harness.click(10, 100);
  harness.click(20, 90);
  harness.click(30, 95);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'patterns');
  assert.equal(drawings[0].points.length, 3);
  assert.equal(drawings[0].style.color, '#A855F7');
  assert.equal(drawings[0].style.lineStyle, 'solid');
});

// A pitchfork needs three points. On a phone they can be tapped even right of the last candle and
// with touch ends that have an empty finger list. The last point is later in time, and the
// renderer paints at least three lines.
test('Pitchfork direct touch commits three anchors in empty chart space', () => {
  const harness = createFakeChartEnvironment({ nullCoordinateTimeFromX: 250, touch: true });

  harness.manager.setActiveTool('pitchfork');
  harness.touchStart(20, 120);
  harness.touchEnd(20, 120, { emptyChangedTouches: true });
  harness.touchStart(160, 90);
  harness.touchEnd(160, 90, { emptyChangedTouches: true });
  harness.touchStart(320, 110);
  harness.touchEnd(320, 110, { emptyChangedTouches: true });

  // One pitchfork record with three points; then draw it on a fake canvas.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'pitchfork');
  assert.equal(drawings[0].points.length, 3);
  assert.ok(drawings[0].points[2].time > drawings[0].points[1].time);

  harness.manager.setActiveTool('pitchfork');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const renderer = primitive.paneViews()[0].renderer();
  const drawTarget = createFakeBitmapTarget();
  renderer.draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 3);
});

// The long position tool (tool name "prediction") makes a two-point box with a green border.
test('Long Position creates a two-point position box drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('prediction');
  harness.click(10, 100);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'prediction');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].style.borderColor, '#10B981');
  assert.equal(drawings[0].style.borderStyle, 'solid');
});

// One tap makes a horizontal line (both points at the same price) or a vertical line (both points
// at the same time). Both reach across the whole chart in both directions.
test('Horizontal and Vertical Line create full-axis line drawings from one tap', () => {
  const horizontalHarness = createFakeChartEnvironment();

  horizontalHarness.manager.setActiveTool('horizontalLine');
  horizontalHarness.click(20, 120);

  let drawings = horizontalHarness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'horizontalLine');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].points[0].price, drawings[0].points[1].price);
  assert.equal(drawings[0].extendMode, 'both');

  // The same for a vertical line, in a new fake chart.
  const verticalHarness = createFakeChartEnvironment();
  verticalHarness.manager.setActiveTool('verticalLine');
  verticalHarness.click(30, 110);

  drawings = verticalHarness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'verticalLine');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].points[0].time, drawings[0].points[1].time);
  assert.equal(drawings[0].extendMode, 'both');
});

// A horizontal line shows its price as text. Turning the switch off hides it, and on shows it
// again.
test('Show object descriptions hides and restores an existing horizontal-line price label', () => {
  const harness = createFakeChartEnvironment();
  harness.manager.setActiveTool('horizontalLine');
  harness.click(20, 120);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  const renderTexts = () => {
    primitive.updateAllViews();
    const drawTarget = createFakeBitmapTarget();
    primitive.paneViews()[0].renderer().draw(drawTarget.target);

    return drawTarget.texts;
  };

  assert.ok(renderTexts().length > 0);

  harness.manager.setShowObjectDescriptions(false);
  assert.equal(harness.manager.getShowObjectDescriptions(), false);
  assert.equal(renderTexts().length, 0);

  harness.manager.setShowObjectDescriptions(true);
  assert.equal(harness.manager.getShowObjectDescriptions(), true);
  assert.ok(renderTexts().length > 0);
});

// While the switch is off, drawings loaded from saved data and new drawings also show no text.
// When the switch is turned on, both show their text.
test('Show object descriptions remains off for restored and newly created drawings', () => {
  const harness = createFakeChartEnvironment();
  harness.manager.setActiveTool('horizontalLine');
  harness.click(20, 120);
  const serializedDrawings = harness.latestDrawings();

  // Turn the switch off, then load the saved line back.
  harness.manager.setShowObjectDescriptions(false);
  harness.manager.setSerializedDrawings(serializedDrawings);

  const restoredPrimitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  restoredPrimitive.updateAllViews();
  const restoredTarget = createFakeBitmapTarget();
  restoredPrimitive.paneViews()[0].renderer().draw(restoredTarget.target);
  assert.equal(restoredTarget.texts.length, 0);

  // Draw a new line while the switch is off: it also shows no text.
  harness.manager.setActiveTool('horizontalLine');
  harness.click(30, 110);
  const newPrimitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  newPrimitive.updateAllViews();
  const newTarget = createFakeBitmapTarget();
  newPrimitive.paneViews()[0].renderer().draw(newTarget.target);
  assert.equal(newTarget.texts.length, 0);

  // Switch on: both lines show their text.
  harness.manager.setShowObjectDescriptions(true);
  const restoredAfterEnable = createFakeBitmapTarget();
  restoredPrimitive.paneViews()[0].renderer().draw(restoredAfterEnable.target);
  const newAfterEnable = createFakeBitmapTarget();
  newPrimitive.paneViews()[0].renderer().draw(newAfterEnable.target);
  assert.ok(restoredAfterEnable.texts.length > 0);
  assert.ok(newAfterEnable.texts.length > 0);
});

// The switch also works for drawings with many labels: Fibonacci, long position, Elliott wave and
// XABCD. Each shows text by default, none when off, and text again when on.
test('Show object descriptions hides generated labels across complex drawing renderers', () => {
  // For each tool, the clicks needed to finish one drawing.
  const scenarios = [
    { points: [[10, 100], [40, 70]], tool: 'fib' },
    { points: [[10, 100], [40, 70]], tool: 'prediction' },
    { points: [[10, 100], [20, 80], [30, 110], [40, 70], [50, 90], [60, 60]], tool: 'elliottWave' },
    { points: [[10, 100], [20, 70], [30, 95], [40, 60], [50, 85]], tool: 'xabcd' },
  ] as const;

  for (const scenario of scenarios) {
    const harness = createFakeChartEnvironment();
    harness.manager.setActiveTool(scenario.tool);
    scenario.points.forEach(([x, y]) => harness.click(x, y));

    const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
    const renderTexts = () => {
      primitive.updateAllViews();
      const drawTarget = createFakeBitmapTarget();
      primitive.paneViews()[0].renderer().draw(drawTarget.target);

      return drawTarget.texts;
    };

    assert.ok(renderTexts().length > 0, `${scenario.tool} should render descriptions by default`);
    harness.manager.setShowObjectDescriptions(false);
    assert.equal(renderTexts().length, 0, `${scenario.tool} should hide its descriptions`);
    harness.manager.setShowObjectDescriptions(true);
    assert.ok(renderTexts().length > 0, `${scenario.tool} should restore its descriptions`);
  }
});

// The preview shown while a drawing is still being made also follows the switch at once.
test('Show object descriptions updates an already attached drawing preview', () => {
  const harness = createFakeChartEnvironment();
  harness.manager.setActiveTool('fib');
  harness.click(10, 100);
  harness.move(40, 70);

  // The fib tool's preview drawing, after the first click and a move.
  const preview: any = harness.manager._tools.fib._preview;
  const renderTexts = () => {
    preview.updateAllViews();
    const drawTarget = createFakeBitmapTarget();
    preview.paneViews()[0].renderer().draw(drawTarget.target);

    return drawTarget.texts;
  };

  assert.ok(renderTexts().length > 0);
  harness.manager.setShowObjectDescriptions(false);
  assert.equal(renderTexts().length, 0);
});

// One tap makes a horizontal ray: two points at the same price, one candle apart, extended to the
// right, in sky blue. A point further right on the ray is found as its body.
test('Horizontal Ray creates a one-tap right-extended price ray', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('horizontalRay');
  harness.click(20, 120);

  // One horizontal ray record with its defaults.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'horizontalRay');
  assert.equal(drawings[0].type, 'horizontalRay');
  assert.equal(drawings[0].label, 'Horizontal Ray 1');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].points[0].price, drawings[0].points[1].price);
  assert.equal(drawings[0].points[1].time, drawings[0].points[0].time + 1);
  assert.equal(drawings[0].extendMode, 'right');
  assert.equal(drawings[0].style.color, '#0EA5E9');

  // Draw once, then touch a point on the ray far right of where it started.
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(primitive.hitTest({ x: 180, y: 120 }, { isTouch: false })?.part, 'body');
});

// On a phone, one tap makes the ray, and the touch is blocked from the browser.
test('Horizontal Ray supports direct mobile one-tap input', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('horizontalRay');
  const startEvent = harness.touchStart(20, 120);
  harness.touchEnd(20, 120);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'horizontalRay');
  assert.equal(drawings[0].extendMode, 'right');
  assert.equal(startEvent.preventDefaultCalls, 1);
});

// Two clicks make a ray: a line through both points that goes on to the right.
test('Ray creates a right-extended two-point drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('ray');
  harness.click(10, 100);
  harness.move(40, 70);
  harness.click(40, 70);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'ray');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'right');
});

// Two clicks make an extended line that goes on in both directions. A point beyond the second
// click on the same line is found as its body.
test('Extended Line creates a both-way extended two-point drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('extendedLine');
  harness.click(10, 100);
  harness.move(40, 70);
  harness.click(40, 70);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'extendedLine');
  assert.equal(drawings[0].type, 'extendedLine');
  assert.equal(drawings[0].label, 'Extended Line 1');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'both');
  assert.equal(drawings[0].style.color, '#7C3AED');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(primitive.hitTest({ x: 70, y: 40 }, { isTouch: false })?.part, 'body');
});

// Two clicks make an arrow that stops at the second point (no extension), in orange. The renderer
// paints the shaft and the two arrowhead lines.
test('Arrow / Marker creates a finite two-point drawing with an arrowhead', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('arrow');
  harness.click(10, 100);
  harness.move(40, 70);
  harness.click(40, 70);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'arrow');
  assert.equal(drawings[0].type, 'arrow');
  assert.equal(drawings[0].label, 'Arrow / Marker 1');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].extendMode, 'none');
  assert.equal(drawings[0].style.color, '#F97316');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 3);
});

// A Fibonacci extension is extended to the right and has levels above 1, used as price targets.
test('Fibonacci Extension creates extension levels beyond one', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('fibExtension');
  harness.click(10, 100);
  harness.move(30, 80);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'fibExtension');
  assert.equal(drawings[0].type, 'fibExtension');
  assert.equal(drawings[0].extendMode, 'right');
  assert.ok(drawings[0].levels.some((level: any) => level.value > 1));
});

// Three clicks make a parallel channel extended to the right. The last three lines painted (the
// two rails and the middle line) all have the same slope, so they are truly parallel.
test('Parallel Channel creates three anchors and renders parallel rails', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('parallelChannel');
  harness.click(50, 220);
  harness.click(160, 120);
  harness.click(300, 180);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'parallelChannel');
  assert.equal(drawings[0].points.length, 3);
  assert.equal(drawings[0].extendMode, 'right');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);

  // Take the start and end of the last three painted lines and compare their slopes.
  const strokeStarts = drawTarget.moves.slice(-3);
  const strokeEnds = drawTarget.lines.slice(-3);
  assert.equal(strokeStarts.length, 3);
  assert.equal(strokeEnds.length, 3);
  const slope = (start: { x: number; y: number }, end: { x: number; y: number }) =>
    (end.y - start.y) / (end.x - start.x);
  const baseSlope = slope(strokeStarts[0], strokeEnds[0]);
  assert.ok(Math.abs(slope(strokeStarts[1], strokeEnds[1]) - baseSlope) < 0.000001);
  assert.ok(Math.abs(slope(strokeStarts[2], strokeEnds[2]) - baseSlope) < 0.000001);
});

// The short position tool makes a two-point box with a red border and a label that starts with
// "Short".
test('Short Position creates a two-point short box drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('shortPosition');
  harness.click(10, 100);
  harness.click(30, 120);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'shortPosition');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].style.borderColor, '#F43F5E');
  assert.equal(drawings[0].style.borderStyle, 'solid');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  assert.match(primitive._options.label, /^Short /);
});

// A saved long position plan with a stop loss (SL) and account size loads back with those values.
// It paints its labels: the risk/reward ratio (RR 2.00), the target and the stop with their price
// distance. Each end point and the box body can be touched, and a point far away hits nothing.
test('Position drawings restore risk-reward plans with zones, labels and editable anchors', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'long_plan_saved',
      kind: 'prediction',
      label: 'Long plan',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
      position: { stopPrice: 88, accountSize: 10000, riskPercent: 1 },
    },
  ]);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].position.stopPrice, 88);
  assert.equal(drawings[0].position.accountSize, 10000);

  // Draw on a fake canvas and collect the painted texts.
  harness.manager.setActiveTool('prediction');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  const texts = drawTarget.texts.map((entry) => entry.text);
  assert.ok(texts.includes('Long RR 2.00'));

  // Prices format with value-based precision (trailing zeros trimmed).
  assert.ok(texts.includes('Target 94 (+4.0000)'));
  assert.ok(texts.includes('Stop 88 (-2.0000)'));

  // Hit tests: first point, second point, the body (the stop zone below the entry), and empty
  // space.
  assert.equal(primitive.hitTest({ x: 10, y: 100 }, { isTouch: false })?.part, 'p1');
  assert.equal(primitive.hitTest({ x: 30, y: 60 }, { isTouch: false })?.part, 'p2');
  assert.equal(primitive.hitTest({ x: 20, y: 110 }, { isTouch: false })?.part, 'body');
  assert.equal(primitive.hitTest({ x: 200, y: 200 }, { isTouch: false }), null);
});

// A saved short plan with no stop gets a stop as far above the entry as the target is below it (98
// for entry 94 and target 90), so the ratio is 1.00.
test('Short position restore defaults the stop to a 1:1 mirror above the entry', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'short_plan_saved',
      kind: 'shortPosition',
      label: 'Short plan',
      points: [{ time: 1, price: 94 }, { time: 3, price: 90 }],
    },
  ]);

  harness.manager.setActiveTool('shortPosition');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  const texts = drawTarget.texts.map((entry) => entry.text);
  assert.ok(texts.includes('Short RR 1.00'));
  assert.ok(texts.includes('Target 90 (+4.0000)'));
  assert.ok(texts.includes('Stop 98 (-4.0000)'));
});

// Three clicks make a pitchfork (purple, solid). It paints three lines that start at the three
// clicked points and are all parallel to the middle line, and they stay inside the chart area.
test('Pitchfork creates a three-point pitchfork drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('pitchfork');
  harness.click(50, 220);
  harness.click(160, 120);
  harness.click(300, 180);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'pitchfork');
  assert.equal(drawings[0].points.length, 3);
  assert.equal(drawings[0].style.color, '#8B5CF6');
  assert.equal(drawings[0].style.lineStyle, 'solid');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);

  // Pair the first three painted line starts with their ends.
  const segments = drawTarget.moves.slice(0, 3).map((start, index) => ({
    end: drawTarget.lines[index],
    start,
  }));

  assert.equal(segments.length, 3);
  assert.deepEqual(segments.map((segment) => Math.round(segment.start.x)), [50, 160, 300]);
  assert.deepEqual(segments.map((segment) => Math.round(segment.start.y)), [220, 120, 180]);

  // Compare each line's slope with the middle line's slope, and check every line end is on screen.
  const slope = (segment: { end: { x: number; y: number }; start: { x: number; y: number } }) =>
    (segment.end.y - segment.start.y) / (segment.end.x - segment.start.x);
  const medianSlope = slope(segments[0]);
  assert.ok(Math.abs(slope(segments[1]) - medianSlope) < 0.000001);
  assert.ok(Math.abs(slope(segments[2]) - medianSlope) < 0.000001);
  for (const segment of segments) {
    assert.ok(segment.end.x >= 0 && segment.end.x <= 360);
    assert.ok(segment.end.y >= 0 && segment.end.y <= 320);
  }
});

// One click places a sticker (tool name "smiley") with an amber background.
test('Sticker creates a one-point sticker drawing', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('smiley');
  harness.click(10, 100);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'smiley');
  assert.equal(drawings[0].points.length, 1);
  assert.equal(drawings[0].style.backgroundColor, 'rgba(245, 158, 11, 0.94)');
});

// The Scale (measure) tool makes a two-point box with a gray border. Its label shows the price
// change, the percent change, the number of bars and the time passed, like TradingView does. The
// record carries the symbol and timeframe.
test('Scale creates a two-point measurement box with TradingView-style details', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setCrosshairConfig({ symbol: 'AUDJPY', timeframe: 'M1' });
  harness.manager.setActiveTool('measure');
  harness.click(10, 100);
  harness.click(30, 80);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'measure');
  assert.equal(drawings[0].symbol, 'AUDJPY');
  assert.equal(drawings[0].timeframe, 'M1');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].style.borderColor, '#94A3B8');
  assert.equal(drawings[0].style.borderStyle, 'solid');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  assert.match(primitive._options.label, /\+2\.0000 \(\+2\.22%\) \/ 2 bars \/ 2s/);
});

// Two clicks make a Gann fan (yellow): a set of rays at fixed angles from the first point. It
// paints at least five rays, and both points can be touched to edit. The tool stays selected.
test('Gann Fan creates a two-point fan of angle rays', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('gannFan');
  harness.click(20, 200);
  harness.move(120, 120);
  harness.click(120, 120);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'gannFan');
  assert.equal(drawings[0].type, 'gannFan');
  assert.equal(drawings[0].paneId, 'main');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].style.color, '#EAB308');
  assert.equal(harness.manager.getActiveTool(), 'none');
  assert.equal(harness.manager.getSelectedDrawingId(), drawings[0].id);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 5);
  assert.equal(primitive.hitTest({ x: 20, y: 200 }, { isTouch: false })?.part, 'p1');
  assert.equal(primitive.hitTest({ x: 120, y: 120 }, { isTouch: false })?.part, 'p2');
});

// Two clicks make a regression channel (a best-fit line through the candles between the points,
// with lines above and below). The first point can be touched to edit.
test('Regression Channel fits a two-point channel over the candle range', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('regressionChannel');
  harness.click(20, 200);
  harness.move(200, 100);
  harness.click(200, 100);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'regressionChannel');
  assert.equal(drawings[0].type, 'regressionChannel');
  assert.equal(drawings[0].points.length, 2);
  assert.equal(drawings[0].style.color, '#0EA5E9');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(primitive.hitTest({ x: 20, y: 200 }, { isTouch: false })?.part, 'p1');
});

// Six clicks make an Elliott wave: connected lines with wave numbers (up to "5"). The first and
// the sixth point can be touched to edit.
test('Elliott Wave creates a six-point numbered impulse polyline', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('elliottWave');
  harness.click(10, 200);
  harness.click(40, 150);
  harness.click(70, 180);
  harness.click(110, 90);
  harness.click(150, 130);
  harness.click(200, 60);

  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'elliottWave');
  assert.equal(drawings[0].type, 'elliottWave');
  assert.equal(drawings[0].points.length, 6);
  assert.equal(drawings[0].style.color, '#6366F1');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 5);
  assert.ok(drawTarget.texts.map((entry) => entry.text).includes('5'));
  assert.equal(primitive.hitTest({ x: 10, y: 200 }, { isTouch: false })?.part, 'p1');
  assert.equal(primitive.hitTest({ x: 200, y: 60 }, { isTouch: false })?.part, 'p6');
});

// A saved Elliott wave with custom labels (A to E, first one hidden) loads back with those labels,
// the app gets them back unchanged, and only the custom labels are painted (no "0", no "5").
test('Elliott Wave restores custom wave labels and serializes them back to the host', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'elliott_saved',
      kind: 'elliottWave',
      label: 'Elliott saved',
      points: [
        { time: 1, price: 90 },
        { time: 2, price: 94 },
        { time: 3, price: 91 },
        { time: 4, price: 96 },
        { time: 5, price: 93 },
        { time: 6, price: 98 },
      ],
      waves: [
        { id: 'wave_1', label: '0', visible: false },
        { id: 'wave_2', label: 'A', visible: true },
        { id: 'wave_3', label: 'B', visible: true },
        { id: 'wave_4', label: 'C', visible: true },
        { id: 'wave_5', label: 'D', visible: true },
        { id: 'wave_6', label: 'E', visible: true },
      ],
    },
  ]);

  // The custom labels and visibility come back to the app unchanged.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].waves.length, 6);
  assert.equal(drawings[0].waves[0].visible, false);
  assert.equal(drawings[0].waves[1].label, 'A');

  // Draw on a fake canvas and check which labels were painted.
  harness.manager.setActiveTool('elliottWave');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  const texts = drawTarget.texts.map((entry) => entry.text);
  assert.ok(texts.includes('E'));
  assert.equal(texts.includes('0'), false);
  assert.equal(texts.includes('5'), false);
});

// Five clicks make an XABCD harmonic pattern (pink). It paints the legs and the point names X to
// D, and the first and last points can be touched.
test('XABCD Harmonic creates a five-point pattern with ratio labels', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('xabcd');
  harness.click(10, 80);
  harness.click(60, 220);
  harness.click(110, 110);
  harness.click(160, 200);
  harness.click(210, 60);

  // One XABCD record with five points; then draw it on a fake canvas.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].kind, 'xabcd');
  assert.equal(drawings[0].type, 'xabcd');
  assert.equal(drawings[0].points.length, 5);
  assert.equal(drawings[0].style.color, '#DB2777');

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  assert.ok(drawTarget.lines.length >= 4);
  assert.ok(drawTarget.texts.map((entry) => entry.text).includes('X'));
  assert.ok(drawTarget.texts.map((entry) => entry.text).includes('D'));
  assert.equal(primitive.hitTest({ x: 10, y: 80 }, { isTouch: false })?.part, 'p1');
  assert.equal(primitive.hitTest({ x: 210, y: 60 }, { isTouch: false })?.part, 'p5');
});

// A saved pattern with a target on the AB leg shows "measured / target" for that leg, only the
// measured value for a leg without a target, and nothing for a hidden leg.
test('XABCD Harmonic restores ratio targets and renders measured / target labels', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'xabcd_saved',
      kind: 'xabcd',
      label: 'XABCD saved',
      points: [
        { time: 1, price: 90 },
        { time: 2, price: 96 },
        { time: 3, price: 92 },
        { time: 4, price: 95 },
        { time: 5, price: 99 },
      ],
      ratios: [
        { id: 'ratio_ab', target: 0.618, visible: true },
        { id: 'ratio_bc', target: null, visible: false },
        { id: 'ratio_cd', target: null, visible: true },
      ],
    },
  ]);

  // Saved targets and leg visibility come back unchanged.
  const drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].ratios.length, 3);
  assert.equal(drawings[0].ratios[0].target, 0.618);
  assert.equal(drawings[0].ratios[1].visible, false);

  // Draw and read the painted texts: AB shows both values, CD shows only the measured value, and
  // the hidden BC leg shows nothing.
  harness.manager.setActiveTool('xabcd');
  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  primitive.updateAllViews();
  const drawTarget = createFakeBitmapTarget();
  primitive.paneViews()[0].renderer().draw(drawTarget.target);
  const texts = drawTarget.texts.map((entry) => entry.text);
  assert.ok(texts.includes('0.667 / 0.618'));
  assert.ok(texts.includes('1.333'));
  assert.equal(texts.includes('0.750'), false);
  assert.ok(texts.includes('X'));
  assert.ok(texts.includes('D'));
});

// Saved styles (color, width, line style, see-through level, fill, border, text colors, font size)
// come back exactly for every tool whose style can be changed from the Objects menu: pattern,
// text, long and short position, pitchfork, sticker and scale.
test('Serialized style restores for object-menu drawing tools', () => {
  const harness = createFakeChartEnvironment();

  // Seven saved drawings, each with a custom style.
  harness.manager.setSerializedDrawings([
    {
      hidden: false,
      id: 'patterns_saved',
      kind: 'patterns',
      label: 'Pattern saved',
      points: [{ time: 1, price: 90 }, { time: 2, price: 93 }, { time: 3, price: 91 }],
      style: { color: '#14B8A6', width: 5, lineStyle: 'dashed', opacity: 0.55 },
    },
    {
      hidden: false,
      id: 'text_saved',
      kind: 'text',
      label: 'Text saved',
      points: [{ time: 1, price: 90 }],
      text: 'TXT',
      style: { backgroundColor: '#111827', textColor: '#F59E0B', anchorLineColor: '#F59E0B', fontSize: 13, opacity: 0.66 },
    },
    {
      hidden: false,
      id: 'long_saved',
      kind: 'prediction',
      label: 'Long saved',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
      style: { fillColor: 'rgba(20, 184, 166, 0.22)', borderColor: '#14B8A6', borderWidth: 4, borderStyle: 'dotted', opacity: 0.44 },
    },
    {
      hidden: false,
      id: 'short_saved',
      kind: 'shortPosition',
      label: 'Short saved',
      points: [{ time: 1, price: 90 }, { time: 3, price: 86 }],
      style: { fillColor: 'rgba(239, 68, 68, 0.22)', borderColor: '#EF4444', borderWidth: 3, borderStyle: 'dashed', opacity: 0.5 },
    },
    {
      hidden: false,
      id: 'pitchfork_saved',
      kind: 'pitchfork',
      label: 'Pitchfork saved',
      points: [{ time: 1, price: 90 }, { time: 2, price: 93 }, { time: 3, price: 91 }],
      style: { color: '#EC4899', width: 4, lineStyle: 'dotted', opacity: 0.6 },
    },
    {
      hidden: false,
      id: 'sticker_saved',
      kind: 'smiley',
      label: 'Sticker saved',
      points: [{ time: 1, price: 90 }],
      text: ':)',
      style: { color: '#F59E0B', textColor: '#111827', opacity: 0.7 },
    },
    {
      hidden: false,
      id: 'measure_saved',
      kind: 'measure',
      label: 'Scale saved',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
      style: { fillColor: 'rgba(100, 116, 139, 0.32)', borderColor: '#64748B', borderWidth: 2, borderStyle: 'dashed', opacity: 0.35 },
    },
  ]);

  // The drawing objects, in the same order as the saved list.
  const [
    patternPrimitive,
    textPrimitive,
    longPrimitive,
    shortPrimitive,
    pitchforkPrimitive,
    stickerPrimitive,
    measurePrimitive,
  ] = harness.attachedPrimitives as any[];

  // Pattern line style.
  assert.equal(patternPrimitive._options.color, '#14B8A6');
  assert.equal(patternPrimitive._options.width, 5);
  assert.equal(patternPrimitive._options.lineStyle, 'dashed');
  assert.equal(patternPrimitive._options.opacity, 0.55);

  // Text label colors, font size and see-through level. The saved anchor line color becomes the
  // anchor color.
  assert.equal(textPrimitive._options.backgroundColor, '#111827');
  assert.equal(textPrimitive._options.textColor, '#F59E0B');
  assert.equal(textPrimitive._options.anchorColor, '#F59E0B');
  assert.equal(textPrimitive._options.fontSize, 13);
  assert.equal(textPrimitive._options.opacity, 0.66);

  // Long and short position box styles.
  assert.equal(longPrimitive._options.fillColor, 'rgba(20, 184, 166, 0.22)');
  assert.equal(longPrimitive._options.borderColor, '#14B8A6');
  assert.equal(longPrimitive._options.borderWidth, 4);
  assert.equal(longPrimitive._options.borderStyle, 'dotted');
  assert.equal(longPrimitive._options.opacity, 0.44);

  assert.equal(shortPrimitive._options.fillColor, 'rgba(239, 68, 68, 0.22)');
  assert.equal(shortPrimitive._options.borderColor, '#EF4444');
  assert.equal(shortPrimitive._options.borderWidth, 3);
  assert.equal(shortPrimitive._options.borderStyle, 'dashed');
  assert.equal(shortPrimitive._options.opacity, 0.5);

  // Pitchfork line style.
  assert.equal(pitchforkPrimitive._options.color, '#EC4899');
  assert.equal(pitchforkPrimitive._options.width, 4);
  assert.equal(pitchforkPrimitive._options.lineStyle, 'dotted');
  assert.equal(pitchforkPrimitive._options.opacity, 0.6);

  // Sticker: the saved color becomes the background color.
  assert.equal(stickerPrimitive._options.backgroundColor, '#F59E0B');
  assert.equal(stickerPrimitive._options.textColor, '#111827');
  assert.equal(stickerPrimitive._options.anchorColor, '#F59E0B');
  assert.equal(stickerPrimitive._options.opacity, 0.7);

  // Scale box style.
  assert.equal(measurePrimitive._options.fillColor, 'rgba(100, 116, 139, 0.32)');
  assert.equal(measurePrimitive._options.borderColor, '#64748B');
  assert.equal(measurePrimitive._options.borderWidth, 2);
  assert.equal(measurePrimitive._options.borderStyle, 'dashed');
  assert.equal(measurePrimitive._options.opacity, 0.35);
});

// Every drawing tool can be loaded back from saved data: the record keeps its kind, the number of
// points and its hidden state. Each tool runs as its own small sub-test so a failure names the
// tool.
test('Serialized drawings restore each registered drawing tool through the runtime registry', async (t) => {
  // One saved example per tool kind, with the right number of points.
  const cases = [
    { kind: 'trendline', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'horizontalLine', points: [{ time: 1, price: 90 }, { time: 3, price: 90 }] },
    { kind: 'horizontalRay', points: [{ time: 1, price: 90 }, { time: 3, price: 90 }] },
    { kind: 'verticalLine', points: [{ time: 1, price: 90 }, { time: 1, price: 94 }] },
    { kind: 'ray', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'extendedLine', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'arrow', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'patterns', points: [{ time: 1, price: 90 }, { time: 2, price: 93 }, { time: 3, price: 91 }] },
    { kind: 'fib', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'fibExtension', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'ellipse', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'freehand', points: [{ time: 1, price: 90 }, { time: 2, price: 92 }, { time: 3, price: 94 }] },
    { kind: 'brush', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'text', points: [{ time: 1, price: 90 }], text: 'TXT' },
    { kind: 'textLevel', points: [{ time: 1, price: 90 }], text: 'Entry' },
    { kind: 'parallelChannel', points: [{ time: 1, price: 90 }, { time: 2, price: 93 }, { time: 3, price: 91 }] },
    { kind: 'prediction', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'shortPosition', points: [{ time: 1, price: 90 }, { time: 3, price: 86 }] },
    { kind: 'pitchfork', points: [{ time: 1, price: 90 }, { time: 2, price: 93 }, { time: 3, price: 91 }] },
    { kind: 'gannFan', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
    { kind: 'regressionChannel', points: [{ time: 1, price: 90 }, { time: 5, price: 94 }] },
    { kind: 'elliottWave', points: [{ time: 1, price: 90 }, { time: 2, price: 94 }, { time: 3, price: 91 }, { time: 4, price: 96 }, { time: 5, price: 93 }, { time: 6, price: 98 }] },
    { kind: 'xabcd', points: [{ time: 1, price: 90 }, { time: 2, price: 96 }, { time: 3, price: 92 }, { time: 4, price: 95 }, { time: 5, price: 99 }] },
    { kind: 'smiley', points: [{ time: 1, price: 90 }], text: ':)' },
    { kind: 'measure', points: [{ time: 1, price: 90 }, { time: 3, price: 94 }] },
  ];

  for (const restoreCase of cases) {
    // Load one hidden saved drawing in a fresh fake chart and check what the app gets back.
    await t.test(restoreCase.kind, () => {
      const harness = createFakeChartEnvironment();

      harness.manager.setSerializedDrawings([
        {
          hidden: true,
          id: `${restoreCase.kind}_saved`,
          kind: restoreCase.kind,
          label: `${restoreCase.kind} saved`,
          points: restoreCase.points,
          text: restoreCase.text,
        },
      ]);

      // The app gets back one record with the same kind, number of points and hidden state.
      const drawings = harness.latestDrawings();
      assert.equal(drawings.length, 1);
      assert.equal(drawings[0].kind, restoreCase.kind);
      assert.equal(drawings[0].points.length, restoreCase.points.length);
      assert.equal(drawings[0].hidden, true);
    });
  }
});

// Bad saved data is skipped without a crash: an unknown kind, a trend line with only one point,
// and a text with a price that is not a number. Nothing is loaded.
test('Serialized drawings ignore unknown or incomplete drawing records safely', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setSerializedDrawings([
    { id: 'unknown_saved', kind: 'unknown', label: 'Unknown', points: [{ time: 1, price: 90 }] },
    { id: 'trendline_incomplete', kind: 'trendline', label: 'Incomplete', points: [{ time: 1, price: 90 }] },
    { id: 'bad_price', kind: 'text', label: 'Bad Price', points: [{ time: 1, price: Number.NaN }] },
  ]);

  assert.deepEqual(harness.latestDrawings(), []);
});

// "Zoom to fit" uses the chart library: fit all candles, jump to the newest candle, and turn on
// automatic price fitting on the right price axis.
test('Zoom To Fit delegates to chart time and price scale APIs', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.zoomToFit();

  assert.deepEqual(harness.timeScaleActions, ['fitContent', 'scrollToRealTime']);
  assert.deepEqual(harness.priceScaleActions, [{ id: 'right', options: { autoScale: true } }]);
});

// With "stay in drawing mode" on, the trend line tool stays picked after a line is finished, so
// the user can draw the next one at once.
test('Stay in Drawing Mode keeps the same tool active after completion', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setStayInDrawingMode(true);
  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(30, 80);

  assert.equal(harness.manager.getActiveTool(), 'trendline');
  assert.equal(harness.latestDrawings().length, 1);
});

// While all drawings are locked, picking a drawing tool does nothing (the tool is "none"). After
// unlocking, the tool can be picked again.
test('Lock All Drawings blocks selecting drawing tools until unlocked', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.manager.setDrawingsLocked(true);
  harness.manager.setActiveTool('trendline');

  assert.equal(harness.manager.getActiveTool(), 'none');

  harness.manager.setDrawingsLocked(false);
  harness.manager.setActiveTool('trendline');

  assert.equal(harness.manager.getActiveTool(), 'trendline');
});

// "Hide all" marks existing drawings as hidden in the saved records, and "show all" clears it.
test('Hide All Drawings toggles persisted hidden state for existing drawings', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(30, 80);
  harness.manager.setDrawingsHidden(true);

  assert.equal(harness.latestDrawings()[0].hidden, true);

  harness.manager.setDrawingsHidden(false);

  assert.equal(harness.latestDrawings()[0].hidden, false);
});

// "Clear drawings" removes every drawing and turns the drawing tool off.
test('Clear Drawings removes drawings and returns to inactive mode', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(30, 80);
  harness.manager.removeAllDrawings();

  assert.deepEqual(harness.latestDrawings(), []);
  assert.equal(harness.manager.getActiveTool(), 'none');
});

// Undo removes the new trend line and redo brings back the same line (same id and kind).
test('Undo and redo drawing actions restore drawing snapshots', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(30, 80);

  const created = harness.latestDrawings()[0];
  assert.equal(harness.latestDrawings().length, 1);
  assert.equal(harness.manager.undoDrawingAction(), true);

  assert.deepEqual(harness.latestDrawings(), []);
  assert.equal(harness.manager.redoDrawingAction(), true);
  assert.equal(harness.latestDrawings().length, 1);
  assert.equal(harness.latestDrawings()[0].id, created.id);
  assert.equal(harness.latestDrawings()[0].kind, 'trendline');
});

// "Clear drawings" can also be undone (the fib comes back) and redone (it is cleared again).
test('Undo and redo drawing actions cover clear drawings', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('fib');
  harness.click(10, 100);
  harness.click(40, 70);
  assert.equal(harness.latestDrawings().length, 1);

  harness.manager.removeAllDrawings();
  assert.deepEqual(harness.latestDrawings(), []);
  assert.equal(harness.manager.undoDrawingAction(), true);

  assert.equal(harness.latestDrawings().length, 1);
  assert.equal(harness.latestDrawings()[0].kind, 'fib');
  assert.equal(harness.manager.redoDrawingAction(), true);
  assert.deepEqual(harness.latestDrawings(), []);
});

// When the manager is removed (for example when the chart page is rebuilt), its drawing objects
// are taken off the chart, but no "drawings changed" message is sent. Otherwise the app would
// think the user deleted all drawings and save an empty list.
test('Manager teardown detaches drawings without clearing persisted host state', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('fib');
  harness.click(10, 100);
  harness.click(40, 70);

  assert.equal(harness.latestDrawings().length, 1);
  const messagesBeforeTeardown = harness.drawingMessages().length;
  harness.manager.remove();

  assert.equal(harness.drawingMessages().length, messagesBeforeTeardown);
  assert.equal(harness.latestDrawings().length, 1);
  assert.ok(harness.detachedPrimitives.length > 0);
});

// The app can ask the manager to send the current drawing list again (for example for the Objects
// screen). Exactly one new message is sent with the same drawings.
test('Manager can republish current drawings for host-side objects sync', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('fib');
  harness.click(10, 100);
  harness.click(40, 70);

  const messagesBeforePublish = harness.drawingMessages().length;
  harness.manager.publishDrawingsToHost();

  assert.equal(harness.drawingMessages().length, messagesBeforePublish + 1);
  assert.equal(harness.latestDrawings().length, 1);
  assert.equal(harness.latestDrawings()[0].kind, 'fib');
  assert.equal(harness.latestDrawings()[0].type, 'fibRetracement');
});

// Loading the saved drawings again hides the crosshair overlay and tells the app the crosshair is
// no longer active, so no old cursor stays on screen.
test('setSerializedDrawings clears locked crosshair overlay before replaying records', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('crosshair');
  harness.touchStart(120, 140);
  harness.touchEnd(120, 140);
  harness.click(120, 140);

  const overlay = harness.host.children.find((child: any) => child['data-rtx5-crosshair-overlay'] === 'true');
  assert.ok(overlay);
  assert.equal(overlay.style.display, 'block');

  harness.manager.setSerializedDrawings([]);

  assert.equal(overlay.style.display, 'none');
  assert.ok(harness.crosshairMessages().some((message) => message.active === false));
});

// Switching tools many times does not add more chart listeners (which would make every tap run
// many times and slow the chart down). Removing the manager removes all of them.
test('Repeated tool switching does not duplicate native chart listeners', () => {
  const harness = createFakeChartEnvironment();
  const initialCounts = harness.listenerCounts();

  for (let index = 0; index < 25; index += 1) {
    harness.manager.setActiveTool('trendline');
    harness.manager.setActiveTool('fib');
    harness.manager.setActiveTool('measure');
    harness.manager.setActiveTool('text');
    harness.manager.setActiveTool('crosshair');
  }

  assert.deepEqual(harness.listenerCounts(), initialCounts);

  // After removal no listener of any kind is left.
  harness.manager.remove();

  assert.deepEqual(harness.listenerCounts(), {
    click: 0,
    crosshairMove: 0,
    touchCancel: 0,
    touchEnd: 0,
    touchMove: 0,
    touchStart: 0,
  });
});

// Each drawing message also tells the app if undo and redo are possible, and which drawing is
// selected, so the app can enable its buttons correctly.
test('DRAWINGS_CHANGED reports undo/redo availability and the selected drawing id', () => {
  const harness = createFakeChartEnvironment();

  harness.manager.setActiveTool('trendline');
  harness.click(10, 100);
  harness.click(20, 90);

  let latest = harness.drawingMessages().at(-1);
  assert.equal(latest?.canUndo, true);
  assert.equal(latest?.canRedo, false);
  assert.equal(latest?.selectedDrawingId, harness.latestDrawings()[0].id);

  // After undo: no drawings, undo is not possible, redo is possible.
  harness.manager.undoDrawingAction();
  latest = harness.drawingMessages().at(-1);
  assert.equal(harness.latestDrawings().length, 0);
  assert.equal(latest?.canUndo, false);
  assert.equal(latest?.canRedo, true);

  // After redo: one drawing again, undo possible, redo not possible.
  harness.manager.redoDrawingAction();
  latest = harness.drawingMessages().at(-1);
  assert.equal(harness.latestDrawings().length, 1);
  assert.equal(latest?.canUndo, true);
  assert.equal(latest?.canRedo, false);

  // Click the line in crosshair mode: the message names the selected drawing.
  harness.manager.setActiveTool('crosshair');
  (harness.manager as any)._ignoreCrosshairClickUntil = 0;
  harness.click(15, 95);
  latest = harness.drawingMessages().at(-1);
  assert.equal(latest?.selectedDrawingId, harness.latestDrawings()[0].id);
});

// The commands for the selected drawing act only on that one drawing: lock (with a lock badge, and
// dragging no longer moves it), unlock all, hide (it can no longer be touched), show all, and
// delete. The other drawing is never changed.
test('Selected-drawing commands lock, hide, and delete only the selected drawing', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  const manager: any = harness.manager;

  // Draw two trend lines by dragging, one under the other.
  harness.manager.setActiveTool('trendline');
  harness.touchStart(10, 100);
  harness.touchMove(60, 80);
  harness.touchEnd(60, 80);
  harness.manager.setActiveTool('trendline');
  harness.touchStart(10, 180);
  harness.touchMove(60, 160);
  harness.touchEnd(60, 160);
  assert.equal(harness.latestDrawings().length, 2);

  // Tap the second line's body in crosshair (selection) mode.
  harness.manager.setActiveTool('crosshair');

  // Forget the last tap so this tap is not taken as the second tap of a double tap.
  manager._lastDrawingTap = null;
  harness.touchStart(35, 170);
  harness.touchEnd(35, 170);
  const selectedId = manager.getSelectedDrawingId();
  assert.equal(typeof selectedId, 'string');
  let drawings = harness.latestDrawings();
  assert.equal(drawings[1].id, selectedId);
  assert.equal(drawings[1].selected, true);
  assert.equal(drawings[0].selected, false);

  // Lock only the selected drawing.
  manager.setSelectedDrawingLocked(true);
  drawings = harness.latestDrawings();
  assert.equal(drawings[1].locked, true);
  assert.equal(drawings[0].locked, false);

  // Find the badge layer and a badge with the lock symbol.
  // Locked drawings show a floating lock badge chip.
  const badgeOverlay = (harness.host.children as any[]).find(
    (child) => child['data-rtx5-drawing-badges'] === 'true',
  );

  assert.ok(badgeOverlay, 'expected a drawing badge overlay for the locked drawing');
  assert.ok(
    (badgeOverlay.children as any[]).some(
      (chip) => typeof chip.textContent === 'string'
        && chip.textContent.includes(String.fromCodePoint(0x1f512)),
    ),
    'expected a lock glyph badge chip',
  );

  // Remember the locked line's points before trying to drag it.
  // A drag on the locked drawing selects it but must not move its points.
  const lockedPoints = JSON.stringify(drawings[1].points);
  manager._lastDrawingTap = null;
  harness.touchStart(35, 170);
  harness.touchMove(45, 210);
  harness.touchEnd(45, 210);
  drawings = harness.latestDrawings();
  assert.equal(JSON.stringify(drawings[1].points), lockedPoints);
  assert.equal(manager.getSelectedDrawingId(), selectedId);

  // Both lines are unlocked after "unlock all".
  // Unlock All releases per-record locks.
  manager.unlockAllDrawings();
  drawings = harness.latestDrawings();
  assert.equal(drawings[0].locked, false);
  assert.equal(drawings[1].locked, false);

  // After hiding, a tap at the same place selects nothing.
  // Hide only the selected drawing: record stays stored, loses selection,
  // and no longer receives touches.
  manager.setSelectedDrawingHidden(true);
  drawings = harness.latestDrawings();
  assert.equal(drawings.length, 2);
  assert.equal(drawings[1].hidden, true);
  assert.equal(drawings[1].selected, false);
  assert.equal(harness.drawingMessages().at(-1)?.selectedDrawingId, null);
  manager._lastDrawingTap = null;
  harness.touchStart(35, 170);
  harness.touchEnd(35, 170);
  assert.equal(manager.getSelectedDrawingId(), null);

  // After "show all", the line is visible again.
  // Show All restores the individually hidden drawing.
  harness.manager.setDrawingsHidden(false);
  drawings = harness.latestDrawings();
  assert.equal(drawings[1].hidden, false);

  // Select the second line again and delete it; only the first line (at price 90) is left.
  // Delete Selected removes only the selected drawing.
  manager._lastDrawingTap = null;
  harness.touchStart(35, 170);
  harness.touchEnd(35, 170);
  assert.equal(manager.getSelectedDrawingId(), drawings[1].id);
  manager.removeSelectedDrawing();
  drawings = harness.latestDrawings();
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].points[0].price, 90);
});

// With no tool picked (browse mode), a single tap on an unselected drawing selects it (without
// opening the action menu), a double tap opens its action menu, a single tap on empty space
// deselects the active drawing, and a double tap on empty space opens quick drawing actions.
test('Double-tapping a drawing in browse mode selects it and requests the action menu', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('trendline');
  harness.touchStart(10, 100);
  harness.touchMove(60, 80);
  harness.touchEnd(60, 80);
  harness.manager.clearSelection();
  harness.manager.setActiveTool('none');

  // The action menu requests the script has sent so far.
  const menuRequests = () =>
    harness.messages.filter((message) => message.type === 'DRAWING_ACTION_MENU_REQUEST');

  // First tap on the unselected drawing selects it without opening the action menu.
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  assert.equal(menuRequests().length, 0);
  assert.equal(harness.latestDrawings()[0].selected, true);

  // Second tap on the same drawing keeps it selected and asks the host for the menu.
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  assert.equal(menuRequests().length, 1);
  const drawings = harness.latestDrawings();
  assert.equal(menuRequests()[0].recordId, drawings[0].id);
  assert.equal(menuRequests()[0].locked, false);
  assert.equal(drawings[0].selected, true);

  // First tap on empty chart space deselects the drawing; a second tap on empty space
  // requests the quick drawing-actions shortcut sheet while keeping nothing selected.
  const quickRequests = () =>
    harness.messages.filter((message) => message.type === 'DRAWING_QUICK_ACTIONS_REQUEST');
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(quickRequests().length, 0);
  assert.equal(harness.latestDrawings()[0].selected, false);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(menuRequests().length, 1);
  assert.equal(quickRequests().length, 1);
  assert.equal(harness.latestDrawings()[0].selected, false);
});

// With no drawings on the chart, a double tap on empty space sends nothing, because there is no
// drawing to act on.
test('Empty-chart double tap stays silent while no drawings exist', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('none');
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);

  const quickRequests = harness.messages.filter(
    (message) => message.type === 'DRAWING_QUICK_ACTIONS_REQUEST',
  );

  assert.equal(quickRequests.length, 0);
});

// Double-tap on empty chart space must stay silent when drawings exist in storage
// but none are visible (all hidden globally or individually) or after clearing all drawings.
test('Empty-chart double tap stays silent when all drawings are hidden or cleared', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  harness.manager.setActiveTool('horizontalLine');
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  harness.manager.setActiveTool('none');

  const quickRequests = () =>
    harness.messages.filter((message) => message.type === 'DRAWING_QUICK_ACTIONS_REQUEST');

  // Hide all drawings -> double-tap must NOT request quick actions.
  harness.manager.setDrawingsHidden(true);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(quickRequests().length, 0);

  // Show drawings again -> double-tap opens quick actions with visibleDrawingCount === 1.
  harness.manager.setDrawingsHidden(false);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(quickRequests().length, 1);
  assert.equal(quickRequests()[0].visibleDrawingCount, 1);

  // Individually hide the only drawing -> double-tap must NOT request quick actions.
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  harness.manager.setSelectedDrawingHidden(true);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(quickRequests().length, 1);

  // Restore visibility then clear all drawings -> double-tap must NOT request quick actions.
  harness.manager.setDrawingsHidden(false);
  harness.manager.removeAllDrawings();
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  harness.touchStart(300, 300);
  harness.touchEnd(300, 300);
  assert.equal(quickRequests().length, 1);
});

// Double-tap on empty chart space must stay silent when persisted drawings are off-screen
// (scrolled outside the visible time or price viewport), and explicit deletions/undos must
// tag DRAWINGS_CHANGED with allowEmptySync: true while setSerializedDrawings([]) does not.
test('Empty-chart double tap stays silent when drawings are scrolled off-screen and user empties allow sync', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  const quickRequests = () =>
    harness.messages.filter((message) => message.type === 'DRAWING_QUICK_ACTIONS_REQUEST');
  const drawingChangedMessages = () =>
    harness.messages.filter((message) => message.type === 'DRAWINGS_CHANGED');

  // Price mapping in fake env: y = (100 - price) * 10, viewport is 360x320 (prices ~68..100 visible).
  // All four drawings are hydrated (hidden: false) yet sit strictly outside the visible viewport.
  harness.manager.setSerializedDrawings([
    {
      id: 'offscreen-hline',
      kind: 'horizontalLine',
      label: 'Offscreen HLine',
      hidden: false,
      points: [
        { time: 5, price: 200 },
        { time: 15, price: 200 },
      ],
    },
    {
      id: 'offscreen-trend',
      kind: 'trendline',
      label: 'Offscreen Trend',
      hidden: false,
      points: [
        { time: -50, price: 90 },
        { time: -40, price: 88 },
      ],
    },
    {
      id: 'offscreen-hray-right',
      kind: 'horizontalRay',
      label: 'Offscreen HRay',
      hidden: false,
      points: [
        { time: 90, price: 90 },
        { time: 100, price: 90 },
      ],
    },
    {
      id: 'offscreen-ext-line',
      kind: 'extendedLine',
      label: 'Offscreen Extended Line',
      hidden: false,
      points: [
        { time: 5, price: 200 },
        { time: 15, price: 200 },
      ],
    },
  ]);

  assert.equal(harness.latestDrawings().length, 4);
  assert.equal(harness.manager._getVisibleDrawingCount(), 0);
  harness.touchStart(200, 200);
  harness.touchEnd(200, 200);
  harness.touchStart(200, 200);
  harness.touchEnd(200, 200);
  assert.equal(quickRequests().length, 0);

  // An extended line whose anchors are off-screen to the left but passes through the viewport counts as visible.
  harness.manager.setSerializedDrawings([
    {
      id: 'crossing-ext-line',
      kind: 'extendedLine',
      label: 'Crossing Extended Line',
      hidden: false,
      points: [
        { time: -50, price: 90 },
        { time: -40, price: 90 },
      ],
    },
  ]);
  assert.equal(harness.manager._getVisibleDrawingCount(), 1);

  // setSerializedDrawings([]) must NOT set allowEmptySync: true (preserves accidental-wipe protection).
  harness.manager.setSerializedDrawings([]);
  assert.equal((drawingChangedMessages().at(-1) as any)?.allowEmptySync, false);

  // An on-screen drawing makes undo/delete emit allowEmptySync: true and keeps double-tap silent after removal.
  harness.manager.setActiveTool('horizontalLine');
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  harness.manager.setActiveTool('none');
  assert.equal(harness.manager._getVisibleDrawingCount(), 1);

  harness.manager.undoDrawingAction();
  assert.equal((drawingChangedMessages().at(-1) as any)?.allowEmptySync, true);
  assert.equal((drawingChangedMessages().at(-1) as any)?.visibleDrawingCount, 0);
  assert.equal(harness.manager._getVisibleDrawingCount(), 0);

  harness.touchStart(200, 200);
  harness.touchEnd(200, 200);
  harness.touchStart(200, 200);
  harness.touchEnd(200, 200);
  assert.equal(quickRequests().length, 0);

  // Deleting the selected drawing directly also emits allowEmptySync: true (e.g. hardware keyboard Delete).
  harness.manager.setActiveTool('horizontalLine');
  harness.touchStart(35, 90);
  harness.touchEnd(35, 90);
  harness.manager.setActiveTool('none');
  harness.manager.removeSelectedDrawing();
  assert.equal((drawingChangedMessages().at(-1) as any)?.allowEmptySync, true);
  assert.equal(harness.manager._getVisibleDrawingCount(), 0);

  // Legacy { visible: false } payload sanitizes to hidden: true on native.
  const sanitizedLegacy = sanitizePersistedChartDrawings([
    {
      id: 'legacy-hidden',
      kind: 'horizontalLine',
      visible: false,
      points: [
        { time: 5, price: 90 },
        { time: 15, price: 90 },
      ],
    },
  ]);
  assert.equal(sanitizedLegacy.length, 1);
  assert.equal(sanitizedLegacy[0].hidden, true);
});

// On a phone, the manager adds exactly one listener of each kind (click, move and the four touch
// events). Switching tools many times keeps exactly one of each, and removing the manager removes
// them all.
test('Direct touch bridge stays single-bound through repeated drawing activation', () => {
  const harness = createFakeChartEnvironment({ touch: true });

  assert.deepEqual(harness.listenerCounts(), {
    click: 1,
    crosshairMove: 1,
    touchCancel: 1,
    touchEnd: 1,
    touchMove: 1,
    touchStart: 1,
  });

  // Switch tools 75 times.
  for (let index = 0; index < 25; index += 1) {
    harness.manager.setActiveTool('trendline');
    harness.manager.setActiveTool('fib');
    harness.manager.setActiveTool('crosshair');
  }

  assert.deepEqual(harness.listenerCounts(), {
    click: 1,
    crosshairMove: 1,
    touchCancel: 1,
    touchEnd: 1,
    touchMove: 1,
    touchStart: 1,
  });

  harness.manager.remove();

  assert.deepEqual(harness.listenerCounts(), {
    click: 0,
    crosshairMove: 0,
    touchCancel: 0,
    touchEnd: 0,
    touchMove: 0,
    touchStart: 0,
  });
});

// Long Position and Short Position immediately instantiate RiskRewardPositionPrimitive on creation
// (with Reward + Risk zones, Entry midline, R:R badge, and valid initialized position.stopPrice),
// even when dragged in reverse, and auto-select on commit while exiting to browse mode ('none').
test('Long and Short Position create live RiskRewardPositionPrimitive with valid initial stopPrice and auto-select', () => {
  // Long Position normal drag: entry 90 (y=100), target 94 (y=60) -> stop 86 (1:1 mirror).
  const longHarness = createFakeChartEnvironment({ touch: true });
  longHarness.manager.setActiveTool('prediction');
  longHarness.touchStart(40, 100);
  longHarness.touchMove(160, 60);
  longHarness.touchEnd(160, 60);

  let longDrawings = longHarness.latestDrawings();
  assert.equal(longDrawings.length, 1);
  assert.equal(longDrawings[0].kind, 'prediction');
  assert.equal(longDrawings[0].points[0].price, 90);
  assert.equal(longDrawings[0].points[1].price, 94);
  assert.equal(longDrawings[0].position.stopPrice, 86);
  assert.equal(longDrawings[0].selected, true);
  assert.equal(longHarness.manager.getActiveTool(), 'none');
  assert.equal(longHarness.manager.getSelectedDrawingId(), longDrawings[0].id);

  const longPrimitive: any = longHarness.attachedPrimitives[longHarness.attachedPrimitives.length - 1];
  assert.equal(typeof longPrimitive.getHandleCoordinates, 'function');
  longPrimitive.updateAllViews();
  const longTarget = createFakeBitmapTarget();
  longPrimitive.paneViews()[0].renderer().draw(longTarget.target);
  const longTexts = longTarget.texts.map((entry) => entry.text);
  assert.ok(longTexts.includes('Long RR 1.00'));
  assert.ok(longTexts.some((t) => t.startsWith('Target 94')));
  assert.ok(longTexts.some((t) => t.startsWith('Stop 86')));

  // Reversed Long drag (target dragged below entry): normalizes so sl < entry < tp.
  longHarness.manager.setActiveTool('prediction');
  longHarness.touchStart(40, 100); // entry 90
  longHarness.touchMove(160, 140); // dragged down to 86
  longHarness.touchEnd(160, 140);
  longDrawings = longHarness.latestDrawings();
  assert.equal(longDrawings.length, 2);
  const reversedLong = longDrawings[1];
  assert.ok(reversedLong.position.stopPrice < reversedLong.points[0].price);
  assert.ok(reversedLong.points[0].price < reversedLong.points[1].price);

  // Short Position normal drag: entry 94 (y=60), target 90 (y=100) -> stop 98 (1:1 mirror above entry).
  const shortHarness = createFakeChartEnvironment({ touch: true });
  shortHarness.manager.setActiveTool('shortPosition');
  shortHarness.touchStart(40, 60);
  shortHarness.touchMove(160, 100);
  shortHarness.touchEnd(160, 100);

  let shortDrawings = shortHarness.latestDrawings();
  assert.equal(shortDrawings.length, 1);
  assert.equal(shortDrawings[0].kind, 'shortPosition');
  assert.equal(shortDrawings[0].points[0].price, 94);
  assert.equal(shortDrawings[0].points[1].price, 90);
  assert.equal(shortDrawings[0].position.stopPrice, 98);
  assert.equal(shortDrawings[0].selected, true);
  assert.equal(shortHarness.manager.getActiveTool(), 'none');

  const shortPrimitive: any = shortHarness.attachedPrimitives[shortHarness.attachedPrimitives.length - 1];
  shortPrimitive.updateAllViews();
  const shortTarget = createFakeBitmapTarget();
  shortPrimitive.paneViews()[0].renderer().draw(shortTarget.target);
  const shortTexts = shortTarget.texts.map((entry) => entry.text);
  assert.ok(shortTexts.includes('Short RR 1.00'));
  assert.ok(shortTexts.some((t) => t.startsWith('Target 90')));
  assert.ok(shortTexts.some((t) => t.startsWith('Stop 98')));

  // Reversed Short drag (target dragged above entry): normalizes so tp < entry < sl.
  shortHarness.manager.setActiveTool('shortPosition');
  shortHarness.touchStart(40, 100); // entry 90
  shortHarness.touchMove(160, 60); // dragged up to 94
  shortHarness.touchEnd(160, 60);
  shortDrawings = shortHarness.latestDrawings();
  const reversedShort = shortDrawings[1];
  assert.ok(reversedShort.points[1].price < reversedShort.points[0].price);
  assert.ok(reversedShort.points[0].price < reversedShort.position.stopPrice);
});

// Long Position supports all 5 independent handles (p1, entry, tp, sl, right) + whole-body drag
// (inside both Reward and Risk boxes) directly in browse mode, clamps levels so they never cross,
// and restores both points and position.stopPrice on undo/redo.
test('Long Position supports 5 independent handles, whole-body drag, clamping, and undo/redo of stopPrice', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('prediction');
  // Entry at (t=4, p=90) -> (40, 100), TP at (t=16, p=94) -> (160, 60), SL at p=86 -> y=140.
  harness.touchStart(40, 100);
  harness.touchMove(160, 60);
  harness.touchEnd(160, 60);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  const renderOnce = () => {
    primitive.updateAllViews();
    primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  };
  renderOnce();

  // Verify touch hit-test prioritizes handles (28px touch radius) and detects Reward & Risk bodies.
  assert.equal(primitive.hitTest({ x: 40, y: 100 }, { isTouch: true })?.part, 'p1');
  assert.equal(primitive.hitTest({ x: 100, y: 100 }, { isTouch: true })?.part, 'entry');
  assert.equal(primitive.hitTest({ x: 100, y: 60 }, { isTouch: true })?.part, 'tp');
  assert.equal(primitive.hitTest({ x: 100, y: 140 }, { isTouch: true })?.part, 'sl');
  assert.equal(primitive.hitTest({ x: 160, y: 100 }, { isTouch: true })?.part, 'right');
  assert.equal(primitive.hitTest({ x: 70, y: 80 }, { isTouch: false })?.part, 'body'); // Reward zone
  assert.equal(primitive.hitTest({ x: 70, y: 120 }, { isTouch: false })?.part, 'body'); // Risk zone

  // 1. Drag 'tp' handle UP from y=60 (94) to y=40 (96) directly in browse mode (already selected!).
  harness.touchStart(100, 60);
  harness.touchMove(100, 40);
  harness.touchEnd(100, 40);
  let drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 90);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 86);
  assert.equal(drawing.points[0].time, 4);
  assert.equal(drawing.points[1].time, 16);

  // 2. Drag 'sl' handle DOWN from y=140 (86) to y=160 (84) -> updates position.stopPrice ONLY.
  renderOnce();
  harness.touchStart(100, 140);
  harness.touchMove(100, 160);
  harness.touchEnd(100, 160);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 90);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 84);

  // 3. Drag 'entry' handle UP from y=100 (90) to y=80 (92) -> moves Entry ONLY, keeping TP=96 & SL=84.
  renderOnce();
  harness.touchStart(100, 100);
  harness.touchMove(100, 80);
  harness.touchEnd(100, 80);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 92);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 84);
  assert.equal(drawing.points[0].time, 4);
  assert.equal(drawing.points[1].time, 16);

  // 4. Clamp check: drag 'entry' far above TP (y=10, price 99) -> safely clamped below TP (96).
  renderOnce();
  harness.touchStart(100, 80);
  harness.touchMove(100, 10);
  harness.touchEnd(100, 10);
  drawing = harness.latestDrawings()[0];
  assert.ok(drawing.points[0].price < drawing.points[1].price, 'Long entry stays strictly below TP');
  assert.ok(drawing.points[0].price > drawing.position.stopPrice, 'Long entry stays strictly above SL');

  // Undo the clamped entry drag so Entry returns to 92 cleanly.
  harness.manager.undoDrawingAction();
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 92);
  assert.equal(drawing.position.stopPrice, 84);

  // 5. Drag 'right' handle horizontally from x=160 (t=16) to x=220 (t=22) -> width ONLY!
  const restoredPrimitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  restoredPrimitive.updateAllViews();
  restoredPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  harness.manager._selectRecord(drawing.id);
  harness.touchStart(160, 80);
  harness.touchMove(220, 110); // vertical drift must be ignored by 'right' handle
  harness.touchEnd(220, 110);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[1].time, 22);
  assert.equal(drawing.points[0].time, 4);
  assert.equal(drawing.points[0].price, 92);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 84);

  // 6. Drag 'p1' handle from (40, 80) to (60, 90) -> shifts left time to 6 and entry to 91.
  restoredPrimitive.updateAllViews();
  restoredPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  harness.touchStart(40, 80);
  harness.touchMove(60, 90);
  harness.touchEnd(60, 90);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].time, 6);
  assert.equal(drawing.points[0].price, 91);
  assert.equal(drawing.points[1].time, 22);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 84);

  // 7. Drag 'body' inside Risk zone (x=100, y=130) by (+20px, -20px) -> +2 bars, +2 price across Entry, TP, AND SL!
  restoredPrimitive.updateAllViews();
  restoredPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  harness.touchStart(100, 130);
  harness.touchMove(120, 110);
  harness.touchEnd(120, 110);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].time, 8);
  assert.equal(drawing.points[1].time, 24);
  assert.equal(drawing.points[0].price, 93);
  assert.equal(drawing.points[1].price, 98);
  assert.equal(drawing.position.stopPrice, 86);

  // 8. Undo & Redo preserve BOTH points AND position.stopPrice!
  harness.manager.undoDrawingAction();
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 91);
  assert.equal(drawing.points[1].price, 96);
  assert.equal(drawing.position.stopPrice, 84);

  harness.manager.redoDrawingAction();
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].price, 93);
  assert.equal(drawing.points[1].price, 98);
  assert.equal(drawing.position.stopPrice, 86);
});

// Short Position supports independent sl/tp/entry/right/body drags with Short-direction clamping (tp < entry < sl).
test('Short Position supports independent handles, clamping, and whole-body translation', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('shortPosition');
  // Entry at (t=4, p=94) -> (40, 60), TP at (t=16, p=90) -> (160, 100), SL at p=98 -> y=20.
  harness.touchStart(40, 60);
  harness.touchMove(160, 100);
  harness.touchEnd(160, 100);

  const primitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  const renderOnce = () => {
    primitive.updateAllViews();
    primitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  };
  renderOnce();

  // Drag Short SL handle up from y=20 (98) to y=10 (99).
  harness.touchStart(100, 20);
  harness.touchMove(100, 10);
  harness.touchEnd(100, 10);
  let drawing = harness.latestDrawings()[0];
  assert.equal(drawing.position.stopPrice, 99);
  assert.equal(drawing.points[0].price, 94);
  assert.equal(drawing.points[1].price, 90);

  // Clamp check: attempt to drag Short TP above Entry (y=30, price 97) -> clamped strictly below Entry (94).
  renderOnce();
  harness.touchStart(100, 100);
  harness.touchMove(100, 30);
  harness.touchEnd(100, 30);
  drawing = harness.latestDrawings()[0];
  assert.ok(drawing.points[1].price < drawing.points[0].price, 'Short TP stays strictly below Entry');
  assert.ok(drawing.position.stopPrice > drawing.points[0].price, 'Short SL stays strictly above Entry');

  // Undo clamp drag, then drag body inside Reward zone (x=70, y=85) by (+20px, +10px) -> +2 bars, -1 price.
  harness.manager.undoDrawingAction();
  const currentPrimitive: any = harness.attachedPrimitives[harness.attachedPrimitives.length - 1];
  harness.manager._selectRecord(harness.latestDrawings()[0].id);
  currentPrimitive.updateAllViews();
  currentPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  harness.touchStart(70, 85);
  harness.touchMove(90, 95);
  harness.touchEnd(90, 95);
  drawing = harness.latestDrawings()[0];
  assert.equal(drawing.points[0].time, 6);
  assert.equal(drawing.points[1].time, 18);
  assert.equal(drawing.points[0].price, 93);
  assert.equal(drawing.points[1].price, 89);
  assert.equal(drawing.position.stopPrice, 98);
});

// Direct browse-mode touch editing works without Crosshair Mode: single tap selects & suppresses
// radial menu, dragging selected drawing locks pan & edits smoothly, empty-space drag stays passive,
// empty-space tap deselects, pointer-claim/touch-guard agree, and Magnet Mode never breaks hit-testing.
test('Browse mode supports direct tap-select, drag-edit, empty-tap deselect, pointer claim, and Magnet hit-test isolation', () => {
  const harness = createFakeChartEnvironment({
    seriesData: Array.from({ length: 30 }, (_, index) => ({
      time: index + 1, open: 80, high: 82, low: 78, close: 80,
    })),
    touch: true,
  });

  // Create a trendline from (20, 100) [p=90] to (120, 100) [p=90], then deselect.
  harness.manager.setActiveTool('trendline');
  harness.touchStart(20, 100);
  harness.touchMove(120, 100);
  harness.touchEnd(120, 100);
  assert.equal(harness.manager.getActiveTool(), 'none');
  const createdId = harness.latestDrawings()[0].id;
  assert.equal(harness.manager.getSelectedDrawingId(), createdId);

  const selectionMessages = () =>
    harness.messages.filter((message) => message.type === 'DRAWING_SELECTION_CHANGED');
  assert.equal(selectionMessages().at(-1)?.drawing?.id, createdId);

  // Deselect via empty-space tap in browse mode; radial menu is suppressed on that deselect tap.
  (globalThis as any).window.__rtx5SuppressChartTapUntil = 0;
  const deselectStart = harness.touchStart(260, 260);
  const deselectEnd = harness.touchEnd(260, 260);
  assert.equal(deselectStart.preventDefaultCalls, 0);
  assert.equal(deselectEnd.preventDefaultCalls, 0);
  assert.equal(harness.manager.getSelectedDrawingId(), null);
  assert.equal(selectionMessages().at(-1)?.drawing, null);
  assert.ok((globalThis as any).window.__rtx5SuppressChartTapUntil > Date.now() - 50);

  // Unselected drawing: isPointOverAnyDrawing is true, shouldClaimPointerDownAtClientPoint is false.
  assert.equal(harness.manager.isPointOverAnyDrawing(70, 100), true);
  assert.equal(harness.manager.isPointOverAnyDrawing(260, 260), false);
  assert.equal(harness.manager.shouldClaimPointerDownAtClientPoint(70, 100), false);

  // Enable Magnet Mode (with candle OHLC far away at price 80 / y=200) and verify tap still hits line at y=100!
  harness.manager.setCrosshairConfig({
    snap: { enabled: true, type: 'ohlc-nearest', thresholdPx: 120 },
  });
  (globalThis as any).window.__rtx5SuppressChartTapUntil = 0;
  harness.touchStart(70, 100);
  harness.touchEnd(70, 100);
  assert.equal(harness.manager.getSelectedDrawingId(), createdId);
  assert.ok((globalThis as any).window.__rtx5SuppressChartTapUntil > Date.now() - 50);

  // Now that drawing is selected & unlocked, shouldClaimPointerDownAtClientPoint returns true on handle & body!
  assert.equal(harness.manager.shouldClaimPointerDownAtClientPoint(120, 100), true);
  assert.equal(harness.manager.shouldClaimPointerDownAtClientPoint(70, 100), true);
  assert.equal(harness.manager.shouldClaimPointerDownAtClientPoint(260, 260), false);

  // Dragging empty space leaves chart panning completely passive and keeps selection intact.
  const panStart = harness.touchStart(260, 260);
  const panMove = harness.touchMove(200, 260);
  const panEnd = harness.touchEnd(200, 260);
  assert.equal(panStart.preventDefaultCalls, 0);
  assert.equal(panMove.preventDefaultCalls, 0);
  assert.equal(panEnd.preventDefaultCalls, 0);
  assert.equal(harness.manager.getSelectedDrawingId(), createdId);

  // Dragging selected p2 handle in browse mode locks chart scroll, snaps to nearby OHLC high=82 (y=180), and unlocks cleanly.
  const editStart = harness.touchStart(120, 100);
  assert.equal(editStart.preventDefaultCalls, 1);
  assert.equal((harness.appliedOptions.at(-1) as any).handleScroll.horzTouchDrag, false);
  harness.touchMove(140, 175); // within 120px magnet threshold of high=82 (y=180)
  harness.touchEnd(140, 175);
  assert.equal(harness.latestDrawings()[0].points[1].price, 82);
  const unlocked = harness.appliedOptions.at(-1) as any;
  assert.equal(unlocked.handleScroll.horzTouchDrag, true);
  assert.deepEqual(unlocked.handleScale.axisPressedMouseMove, { time: true, price: false });
  assert.equal(harness.manager._touchGestureMode, 'idle');

  // Touch guard protects raw touchstart during crosshair mode and selected-drawing drag, not empty browse pan.
  const guardEventEmpty: any = {
    touches: [{ clientX: 260, clientY: 260, identifier: 1 }],
    preventDefaultCalls: 0,
    preventDefault() { this.preventDefaultCalls += 1; },
  };
  harness.manager._handlePointerTouchGuard(guardEventEmpty);
  assert.equal(guardEventEmpty.preventDefaultCalls, 0);

  const guardEventHandle: any = {
    touches: [{ clientX: 20, clientY: 100, identifier: 1 }],
    preventDefaultCalls: 0,
    preventDefault() { this.preventDefaultCalls += 1; },
  };
  harness.manager._handlePointerTouchGuard(guardEventHandle);
  assert.equal(guardEventHandle.preventDefaultCalls, 1);

  harness.manager.setActiveTool('crosshair');
  const guardEventCrosshair: any = {
    touches: [{ clientX: 260, clientY: 260, identifier: 1 }],
    preventDefaultCalls: 0,
    preventDefault() { this.preventDefaultCalls += 1; },
  };
  harness.manager._handlePointerTouchGuard(guardEventCrosshair);
  assert.equal(guardEventCrosshair.preventDefaultCalls, 1);
});

// Per-tool editing fixes across ParallelChannel, Patterns, Pitchfork, TrendLine/Measure dynamic labels,
// Text/Sticker editing, Horizontal/Vertical single handle, HighlightBox alertMetadata/handles, and Freehand.
test('Per-tool editing fixes cover ParallelChannel, Patterns, Pitchfork, Measure, Text/Sticker, Axis lines, HighlightBox, and Freehand', () => {
  // 1. ParallelChannel: interior fill hits 'body' and translates all 3 points cleanly.
  const channelHarness = createFakeChartEnvironment({ touch: true });
  channelHarness.manager.setSerializedDrawings([{
    id: 'ch_1',
    kind: 'parallelChannel',
    points: [
      { time: 2, price: 90 },
      { time: 14, price: 90 },
      { time: 8, price: 96 },
    ],
    selected: true,
  }]);
  const chPrimitive: any = channelHarness.attachedPrimitives[0];
  chPrimitive.updateAllViews();
  chPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  // Mid-interior of channel: x=80 (t=8), y=70 (p=93) is inside between y=100 (90) and y=40 (96).
  assert.equal(chPrimitive.hitTest({ x: 80, y: 70 }, { isTouch: false })?.part, 'body');
  channelHarness.touchStart(80, 70);
  channelHarness.touchMove(100, 60); // +2 bars, +1 price
  channelHarness.touchEnd(100, 60);
  const chPoints = channelHarness.latestDrawings()[0].points;
  assert.equal(chPoints[0].time, 4);
  assert.equal(chPoints[0].price, 91);
  assert.equal(chPoints[1].time, 16);
  assert.equal(chPoints[1].price, 91);
  assert.equal(chPoints[2].time, 10);
  assert.equal(chPoints[2].price, 97);

  // 2. Patterns (PolylinePrimitive): 3rd vertex returns 'p3' (not 'body'), drags independently, updates label.
  const patternHarness = createFakeChartEnvironment({ touch: true });
  patternHarness.manager.setActiveTool('patterns');
  patternHarness.touchStart(20, 100); patternHarness.touchEnd(20, 100);
  patternHarness.touchStart(80, 60); patternHarness.touchEnd(80, 60);
  patternHarness.touchStart(140, 90); patternHarness.touchEnd(140, 90);
  const patPrimitive: any = patternHarness.attachedPrimitives[0];
  const initialPatLabel = patPrimitive._options.label;
  assert.equal(patPrimitive.hitTest({ x: 140, y: 90 }, { isTouch: true })?.part, 'p3');
  patternHarness.touchStart(140, 90);
  patternHarness.touchMove(160, 40);
  patternHarness.touchEnd(160, 40);
  const patPoints = patternHarness.latestDrawings()[0].points;
  assert.equal(patPoints[0].price, 90);
  assert.equal(patPoints[1].price, 94);
  assert.equal(patPoints[2].time, 16);
  assert.equal(patPoints[2].price, 96);
  assert.notEqual(patPrimitive._options.label, initialPatLabel);

  // 3. Pitchfork: 3rd vertex returns 'p3', drags independently, and rendered rays hit-test as 'body'.
  const pfHarness = createFakeChartEnvironment({ touch: true });
  pfHarness.manager.setActiveTool('pitchfork');
  pfHarness.touchStart(40, 200); pfHarness.touchEnd(40, 200);
  pfHarness.touchStart(120, 120); pfHarness.touchEnd(120, 120);
  pfHarness.touchStart(120, 200); pfHarness.touchEnd(120, 200);
  const pfPrimitive: any = pfHarness.attachedPrimitives[0];
  pfPrimitive.updateAllViews();
  pfPrimitive.paneViews()[0].renderer().draw(createFakeBitmapTarget().target);
  assert.equal(pfPrimitive.hitTest({ x: 120, y: 200 }, { isTouch: true })?.part, 'p3');
  // Midpoint of p2(120,120) and p3(120,200) is (120,160); median ray goes from (40,200) through (120,160) to (200,120).
  assert.equal(pfPrimitive.hitTest({ x: 200, y: 120 }, { isTouch: false })?.part, 'body');
  pfHarness.touchStart(120, 200);
  pfHarness.touchMove(140, 220);
  pfHarness.touchEnd(140, 220);
  const pfPoints = pfHarness.latestDrawings()[0].points;
  assert.equal(pfPoints[0].time, 4);
  assert.equal(pfPoints[1].time, 12);
  assert.equal(pfPoints[2].time, 14);
  assert.equal(pfPoints[2].price, 78);

  // 4. Measure & TrendLine: updatePoints dynamically recomputes measurement labels.
  const measureHarness = createFakeChartEnvironment({ touch: true });
  measureHarness.manager.setActiveTool('measure');
  measureHarness.touchStart(20, 100);
  measureHarness.touchMove(40, 80);
  measureHarness.touchEnd(40, 80);
  const measurePrimitive: any = measureHarness.attachedPrimitives[0];
  const initialMeasureLabel = measurePrimitive._options.label;
  measureHarness.touchStart(40, 80);
  measureHarness.touchMove(80, 40);
  measureHarness.touchEnd(80, 40);
  assert.notEqual(measurePrimitive._options.label, initialMeasureLabel);
  assert.match(measurePrimitive._options.label, /\+6\.0000/);

  // 5. Text & Sticker (PointLabelPrimitive): getTextEditGeometry & applyTextRecordEdit update text cleanly.
  for (const kind of ['text', 'smiley']) {
    const labelHarness = createFakeChartEnvironment({ touch: true });
    labelHarness.manager.setActiveTool(kind);
    labelHarness.touchStart(60, 120);
    labelHarness.touchEnd(60, 120);
    const record = labelHarness.latestDrawings()[0];
    const primitive: any = labelHarness.attachedPrimitives[0];
    const editGeom = primitive.getTextEditGeometry();
    assert.ok(editGeom && editGeom.labelBox.width > 0);
    assert.equal(labelHarness.manager.applyTextRecordEdit(record.id, 'Breakout'), true);
    assert.equal(labelHarness.latestDrawings()[0].text, 'Breakout');
    assert.equal(primitive._options.text, 'Breakout');
  }

  // 6. HorizontalLine renders one clean handle circle when selected (not two overlapping circles).
  const hlineHarness = createFakeChartEnvironment({ touch: true });
  hlineHarness.manager.setActiveTool('horizontalLine');
  hlineHarness.touchStart(60, 100);
  hlineHarness.touchEnd(60, 100);
  const hlinePrimitive: any = hlineHarness.attachedPrimitives[0];
  hlinePrimitive.updateAllViews();
  const hlineTarget = createFakeBitmapTarget();
  hlinePrimitive.paneViews()[0].renderer().draw(hlineTarget.target);
  assert.equal(hlineTarget.arcs.length, 1);

  // 7. HighlightBox hides handles when unselected and refreshes alertMetadata after resize.
  const boxHarness = createFakeChartEnvironment({ touch: true });
  boxHarness.manager.setActiveTool('brush');
  boxHarness.touchStart(20, 100);
  boxHarness.touchMove(100, 60);
  boxHarness.touchEnd(100, 60);
  const boxPrimitive: any = boxHarness.attachedPrimitives[0];
  // Deselect: zero handles drawn.
  boxHarness.manager.clearSelection();
  boxPrimitive.updateAllViews();
  const unselectedBoxTarget = createFakeBitmapTarget();
  boxPrimitive.paneViews()[0].renderer().draw(unselectedBoxTarget.target);
  assert.equal(unselectedBoxTarget.arcs.length, 0);
  // Select and drag top-right corner up to price 98 (y=20) -> alertMetadata.priceTop refreshes to 98!
  boxHarness.manager._selectRecord(boxHarness.latestDrawings()[0].id);
  boxPrimitive.updateAllViews();
  const selectedBoxTarget = createFakeBitmapTarget();
  boxPrimitive.paneViews()[0].renderer().draw(selectedBoxTarget.target);
  assert.equal(selectedBoxTarget.arcs.length, 8);
  boxHarness.touchStart(100, 60);
  boxHarness.touchMove(120, 20);
  boxHarness.touchEnd(120, 20);
  assert.equal(boxHarness.latestDrawings()[0].alertMetadata.priceTop, 98);
  assert.equal(boxHarness.latestDrawings()[0].alertMetadata.priceBottom, 90);

  // 8. Freehand supports p1/p2 endpoint dragging and body translation when selected.
  const freehandHarness = createFakeChartEnvironment({ touch: true });
  freehandHarness.manager.setSerializedDrawings([{
    id: 'fh_1',
    kind: 'freehand',
    points: [
      { time: 2, price: 90 },
      { time: 6, price: 92 },
      { time: 12, price: 94 },
    ],
    selected: true,
  }]);
  const fhPrimitive: any = freehandHarness.attachedPrimitives[0];
  fhPrimitive.updateAllViews();
  assert.equal(fhPrimitive.hitTest({ x: 20, y: 100 }, { isTouch: true })?.part, 'p1');
  assert.equal(fhPrimitive.hitTest({ x: 120, y: 60 }, { isTouch: true })?.part, 'p2');
  freehandHarness.touchStart(120, 60);
  freehandHarness.touchMove(140, 40);
  freehandHarness.touchEnd(140, 40);
  assert.equal(freehandHarness.latestDrawings()[0].points[2].time, 14);
  assert.equal(freehandHarness.latestDrawings()[0].points[2].price, 96);
});

// Manager live APIs (updateSelectedDrawing, updateDrawingById, duplicateSelectedDrawing) emit
// DRAWING_SELECTION_CHANGED, preserve undo/redo history, and style persistence keeps all custom keys.
test('Manager live edit/duplicate APIs and style persistence preserve custom fields and undo history', () => {
  const harness = createFakeChartEnvironment({ touch: true });
  harness.manager.setActiveTool('prediction');
  harness.touchStart(40, 100);
  harness.touchMove(140, 60);
  harness.touchEnd(140, 60);

  const original = harness.latestDrawings()[0];
  assert.equal(original.position.stopPrice, 86);

  // Update selected drawing live (style + stopPrice + label).
  assert.equal(harness.manager.updateSelectedDrawing({
    label: 'Long Setup A',
    position: { stopPrice: 87 },
    style: {
      rewardFillColor: 'rgba(16, 185, 129, 0.25)',
      riskFillColor: 'rgba(239, 68, 68, 0.25)',
      cornerRadius: 8,
    },
  }), true);

  let updated = harness.latestDrawings()[0];
  assert.equal(updated.label, 'Long Setup A');
  assert.equal(updated.position.stopPrice, 87);
  assert.equal(updated.style.rewardFillColor, 'rgba(16, 185, 129, 0.25)');
  assert.equal(updated.style.cornerRadius, 8);
  const selectionMsgs = harness.messages.filter((m) => m.type === 'DRAWING_SELECTION_CHANGED');
  assert.equal(selectionMsgs.at(-1)?.drawing?.position?.stopPrice, 87);

  // Duplicate selected drawing -> creates offset clone (including stopPrice) and selects clone.
  const cloneId = harness.manager.duplicateSelectedDrawing();
  assert.ok(typeof cloneId === 'string' && cloneId !== original.id);
  const both = harness.latestDrawings();
  assert.equal(both.length, 2);
  const clone = both.find((d: any) => d.id === cloneId);
  assert.ok(clone);
  assert.equal(clone.selected, true);
  assert.equal(harness.manager.getSelectedDrawingId(), cloneId);
  assert.notEqual(clone.points[0].time, updated.points[0].time);
  assert.notEqual(clone.position.stopPrice, updated.position.stopPrice);

  // Undo removes duplicate, second undo reverts updateSelectedDrawing!
  harness.manager.undoDrawingAction();
  assert.equal(harness.latestDrawings().length, 1);
  harness.manager.undoDrawingAction();
  assert.equal(harness.latestDrawings()[0].position.stopPrice, 86);

  // Verify sanitizePersistedChartDrawings preserves all new custom style fields on save/restore.
  const sanitized = sanitizePersistedChartDrawings([{
    id: 'style_persist_1',
    kind: 'prediction',
    label: 'Styled Position',
    points: [{ time: 1, price: 90 }, { time: 5, price: 95 }],
    position: { stopPrice: 85, accountSize: 10000, riskPercent: 1 },
    style: {
      rewardFillColor: 'rgba(16, 185, 129, 0.22)',
      riskFillColor: 'rgba(239, 68, 68, 0.22)',
      cornerRadius: 8,
      handleStrokeColor: '#0F172A',
      deviations: 2.5,
      strutColor: '#F59E0B',
      showRatios: true,
      anchorColor: '#38BDF8',
      labelPosition: 'topLeft',
    },
  }]);
  assert.equal(sanitized.length, 1);
  assert.equal(sanitized[0].style?.rewardFillColor, 'rgba(16, 185, 129, 0.22)');
  assert.equal(sanitized[0].style?.riskFillColor, 'rgba(239, 68, 68, 0.22)');
  assert.equal(sanitized[0].style?.cornerRadius, 8);
  assert.equal(sanitized[0].style?.handleStrokeColor, '#0F172A');
  assert.equal(sanitized[0].style?.deviations, 2.5);
  assert.equal(sanitized[0].style?.strutColor, '#F59E0B');
  assert.equal(sanitized[0].style?.showRatios, true);
  assert.equal(sanitized[0].style?.anchorColor, '#38BDF8');
  assert.equal(sanitized[0].style?.labelPosition, 'topLeft');
});

// Performance: drawing-badges range refreshes coalesce via rAF and defer during horizontal scroll motion,
// and _activePointerTouchList reuses a single array for 0-1 active pointers.
test('Performance guards coalesce badge updates during scroll motion and avoid single-pointer array churn', () => {
  const harness = createFakeChartEnvironment({ deferredAnimationFrames: true, touch: true });
  const manager: any = harness.manager;

  // 1. Single-pointer touch list fast path reuses the same array instance.
  const emptyA = manager._activePointerTouchList();
  const emptyB = manager._activePointerTouchList();
  assert.equal(emptyA, emptyB);
  assert.equal(emptyA.length, 0);

  const syntheticStart = manager._buildPointerTouchEvent(
    { pointerType: 'touch', pointerId: 7, clientX: 50, clientY: 60 },
    'start',
  );
  const syntheticMove = manager._buildPointerTouchEvent(
    { pointerType: 'touch', pointerId: 7, clientX: 54, clientY: 64 },
    'move',
  );
  assert.equal(syntheticStart.touches, syntheticMove.touches);
  assert.equal(syntheticMove.touches.length, 1);
  assert.equal(syntheticMove.touches[0].identifier, 7);

  // 2. Badge refresh coalesces repeated range-change callbacks and defers while horizontal motion is active.
  let badgeRenderCount = 0;
  manager._refreshDrawingBadges = () => { badgeRenderCount += 1; };
  (globalThis as any).window.__rtx5IsHorizontalScrollMotionActive = () => true;
  manager._scheduleDrawingBadgesRefresh();
  manager._scheduleDrawingBadgesRefresh();
  harness.flushAnimationFrames();
  assert.equal(badgeRenderCount, 0, 'badge render is deferred while scroll motion is active');

  (globalThis as any).window.__rtx5IsHorizontalScrollMotionActive = () => false;
  manager._scheduleDrawingBadgesRefresh();
  manager._scheduleDrawingBadgesRefresh();
  assert.equal(badgeRenderCount, 0);
  harness.flushAnimationFrames();
  assert.equal(badgeRenderCount, 1, 'multiple range notifications coalesce into one rAF render');

  // Clean up any pending settle timer cleanly via remove().
  manager.remove();
});

test('crosshair volume formatting inserts thousands commas and Fib Golden Pocket / OTE zones can enable', () => {
  // 1. Escaped regex in stringified enhancedDrawingToolsString properly formats thousands separators.
  assert.match(ENHANCED_DRAWING_TOOLS_JS, /replace\(\/\\B\(\?=\(\\d\{3\}\)\+\(\?!\\d\)\)\/g,\s*','\)/);

  const harness = createFakeChartEnvironment();
  // 2. Fib zone runtime allows enabling Golden Pocket & OTE zones (defaults are false).
  harness.manager.setSerializedDrawings([
    {
      id: 'fib-zones-enabled',
      kind: 'fib',
      type: 'fibRetracement',
      points: [
        { time: 1, price: 100 },
        { time: 10, price: 200 },
      ],
      goldenPocket: { enabled: true, from: 0.618, to: 0.65, showLabel: true },
      oteZone: { enabled: true, from: 0.62, to: 0.79, showLabel: true },
    },
  ]);

  const saved = harness.latestDrawings();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].goldenPocket?.enabled, true);
  assert.equal(saved[0].oteZone?.enabled, true);
  harness.manager.remove();
});
