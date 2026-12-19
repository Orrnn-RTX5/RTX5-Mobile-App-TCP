// =============================================================================
// FILE: drawingPersistence.test.ts
//
// Tests the cleaning of saved chart drawings. Drawings are the lines, shapes, Fibonacci tools,
// text labels and zones the user draws on the chart. They are saved on the phone and loaded again
// later. Saved data may be old, broken or changed, so before use every record goes through a
// cleaner that keeps good records and good fields, fixes or drops bad values, and removes unsafe
// text.
//
// How it checks: it runs the real cleaner on a long list of sample records (good, broken and
// mixed) and checks each field of the result. It also checks the key used to store drawings per
// symbol.
//
// Rules protected:
// 1. Records with too few points are dropped; good records keep all their settings.
// 2. Fib levels that are not numbers are dropped; text loses HTML tags; extra data keeps only
//    plain values (no functions, no "not a number", no infinity).
// 3. The storage key uses the symbol in upper case with no spaces.
// 4. All newer TradingView-style drawing kinds are kept, and their bad parts are fixed.
// =============================================================================

// Test tools and the three helpers under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getChartDrawingBucketKey,
  getChartDrawingLabels,
  MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL,
  sanitizePersistedChartDrawings,
} from './drawingPersistence';

// Rule: the cleaner keeps valid drawings with all their settings and drops or fixes the bad parts.
// Seven sample records go in; the broken measure tool is dropped, so six come out.
test('sanitizePersistedChartDrawings keeps only structurally valid drawing records', () => {
  const drawings = sanitizePersistedChartDrawings([
    // A full trend line: right extension, locked, dashed blue style, two points with bar index and
    // pane.
    {
      id: 'trend_1',
      kind: 'trendline',
      type: 'trendline',
      label: 'Trend Line 1',
      hidden: false,
      paneId: 'main',
      extendMode: 'right',
      locked: true,
      style: {
        color: '#2962FF',
        lineStyle: 'dashed',
        opacity: 0.7,
        width: 2,
      },
      createdAt: 1710000000000,
      updatedAt: 1710000002000,
      points: [
        { time: 1710000000, price: 1.2345, dataIndex: 10, paneId: 'main', timestamp: 1710000000 },
        { time: 1710003600, price: 1.2365, dataIndex: 11, paneId: 'main', timestamp: 1710003600 },
      ],
    },

    // A measure tool with only one point. It needs two, so it must be dropped.
    {
      id: 'bad_measure',
      kind: 'measure',
      points: [{ time: 1710000000, price: 1.2 }],
    },

    // A Fibonacci zone with one good level and one level that is not a number, plus the "golden
    // pocket" and "OTE" zone settings.
    {
      id: 'fib_1',
      kind: 'fib',
      type: 'fibZone',
      label: 'Fib Zone 1',
      hidden: false,
      paneId: 'main',
      extendMode: 'right',
      reverse: true,
      levels: [
        {
          id: 'fib_0_618',
          value: 0.618,
          visible: true,
          label: '0.618',
          lineColor: '#F59E0B',
          lineStyle: 'dashed',
          fillColor: 'rgba(245, 158, 11, 0.16)',
          fillOpacity: 0.2,
          showPrice: true,
          showPercent: true,
        },

        // A level whose value is not a number. It must be dropped.
        { id: 'bad_level', value: Number.NaN, visible: true, label: 'Bad' },
      ],
      style: {
        anchorLineColor: '#2962FF',
        fillOpacity: 0.14,
        labelPosition: 'right',
        showPercentLabels: true,
      },

      // The "golden pocket" band (0.618 to 0.65) and the OTE (optimal trade entry) band settings.
      goldenPocket: {
        enabled: true,
        from: 0.618,
        to: 0.65,
        color: 'rgba(245, 158, 11, 0.22)',
        label: 'Golden Pocket',
        showLabel: true,
      },
      oteZone: {
        enabled: false,
        from: 0.62,
        to: 0.79,
        label: 'OTE',
      },
      points: [
        { time: 1710000000, price: 1.2, dataIndex: 20 },
        { time: 1710003600, price: 1.3, dataIndex: 25 },
      ],
    },

    // A text drawing with no name. Its time is a calendar date object instead of a number.
    {
      id: 'text_1',
      kind: 'text',
      points: [{ time: { year: 2026, month: 4, day: 14 }, price: 1.245 }],
      text: 'TXT',
    },

    // A text level marked "entry" whose text holds an HTML script tag. The tag must be removed. It
    // also has a level line and label style settings.
    {
      id: 'text_level_1',
      kind: 'textLevel',
      type: 'textLevel',
      label: 'Entry',
      hidden: false,
      paneId: 'main',
      points: [{ time: 1710000000, price: 1.0845, dataIndex: 32, paneId: 'main' }],

      // Text with an HTML script tag, to prove unsafe tags are removed.
      text: '<script>Entry</script>',
      levelType: 'entry',
      labelPosition: 'price-axis',
      labelOffset: { x: 4, y: -2 },
      showPrice: true,
      showPriceAxisLabel: true,
      followLastPrice: false,
      levelLine: {
        enabled: true,
        extendMode: 'both',
        lineColor: '#2962FF',
        lineWidth: 2,
        lineStyle: 'dotted',
        opacity: 0.8,
      },
      style: {
        textColor: '#FFFFFF',
        backgroundColor: 'rgba(41, 98, 255, 0.85)',
        borderRadius: 4,
        paddingX: 6,
        paddingY: 3,
        fontWeight: 700,
        showBackground: true,
        showAnchor: true,
        align: 'center',
      },
    },

    // A highlight box (demand zone) that extends until the price touches it, with many style
    // settings and alert data. The alert data holds bad values (not a number, infinity, a
    // function).
    {
      id: 'highlight_1',
      kind: 'brush',
      type: 'highlightBox',
      label: 'Demand Zone',
      zoneType: 'demand',
      extendUntil: 'price-touch',

      // Many box style settings: fill, border, label, middle line, ranges shown, and handle sizes.
      style: {
        fillColor: 'rgba(59, 130, 246, 0.16)',
        previewFillColor: 'rgba(59, 130, 246, 0.08)',
        borderColor: '#3B82F6',
        borderWidth: 1.5,
        borderStyle: 'dashed',
        selectedBorderColor: '#5B9DFF',
        hoverBorderColor: '#8AB4FF',
        labelColor: '#3B82F6',
        showBorder: true,
        showFill: true,
        showLabel: true,
        labelBackgroundColor: 'rgba(15, 23, 42, 0.92)',
        labelBackground: 'rgba(15, 23, 42, 0.72)',
        labelTextColor: '#FFFFFF',
        fontFamily: 'Inter, Arial, sans-serif',
        showMidline: true,
        midlineColor: '#787B86',
        midlineStyle: 'dotted',
        showPriceRange: true,
        showPercentRange: true,
        showTimeRange: true,
        showBarCount: true,
        showLabels: true,
        labelPosition: 'inside-top-right',
        handleRadius: 4,
        selectedHandleRadius: 5,
        handleBorderWidth: 2,
        handleFillColor: '#FFFFFF',
      },

      // Alert data with bad values mixed in: a "not a number", an infinity and a function.
      alertMetadata: {
        enabled: true,
        trigger: 'enter',
        price: 1.24,
        nested: {
          sound: 'default',
          invalid: Number.NaN,
        },
        steps: [1, 'notify', false, Number.POSITIVE_INFINITY],
        invalidFunction: () => undefined,
      },
      points: [
        { time: 1710000000, price: 1.23 },
        { time: 1710003600, price: 1.25 },
      ],
    },

    // A highlight box with an unknown zone type and an unknown extend rule. Both must be cleared.
    {
      id: 'highlight_invalid_metadata',
      kind: 'brush',
      label: 'Invalid metadata',
      zoneType: 'unknown-zone',
      extendUntil: 'session-close',
      points: [
        { time: 1710000000, price: 1.23 },
        { time: 1710003600, price: 1.25 },
      ],
    },
  ]);

  // Six records survive, in order, with their names. The unnamed text gets a default name.
  assert.equal(drawings.length, 6);
  assert.deepEqual(getChartDrawingLabels(drawings), ['Trend Line 1', 'Fib Zone 1', 'Text 4', 'Entry', 'Demand Zone', 'Invalid metadata']);

  // The trend line keeps its extension, lock, line style and point details.
  assert.equal(drawings[0]?.extendMode, 'right');
  assert.equal(drawings[0]?.locked, true);
  assert.equal(drawings[0]?.style?.lineStyle, 'dashed');
  assert.equal(drawings[0]?.points[0]?.dataIndex, 10);
  assert.equal(drawings[0]?.points[0]?.paneId, 'main');

  // The Fib zone keeps only its good level and keeps its zone settings and reverse flag.
  assert.equal(drawings[1]?.type, 'fibZone');
  assert.equal(drawings[1]?.levels?.length, 1);
  assert.equal(drawings[1]?.levels?.[0]?.value, 0.618);
  assert.equal(drawings[1]?.goldenPocket?.from, 0.618);
  assert.equal(drawings[1]?.goldenPocket?.to, 0.65);
  assert.equal(drawings[1]?.oteZone?.enabled, false);
  assert.equal(drawings[1]?.reverse, true);

  // The text keeps its text. The text level keeps its settings, and its text is now just "Entry".
  assert.equal(drawings[2]?.text, 'TXT');
  assert.equal(drawings[3]?.kind, 'textLevel');
  assert.equal(drawings[3]?.type, 'textLevel');
  assert.equal(drawings[3]?.text, 'Entry');
  assert.equal(drawings[3]?.levelType, 'entry');
  assert.equal(drawings[3]?.labelPosition, 'price-axis');
  assert.deepEqual(drawings[3]?.labelOffset, { x: 4, y: -2 });
  assert.equal(drawings[3]?.levelLine?.extendMode, 'both');
  assert.equal(drawings[3]?.levelLine?.lineStyle, 'dotted');
  assert.equal(drawings[3]?.style?.backgroundColor, 'rgba(41, 98, 255, 0.85)');
  assert.equal(drawings[3]?.style?.showAnchor, true);
  assert.equal(drawings[3]?.style?.align, 'center');

  // The highlight box keeps every style setting.
  assert.equal(drawings[4]?.kind, 'brush');
  assert.equal(drawings[4]?.type, 'highlightBox');
  assert.equal(drawings[4]?.zoneType, 'demand');
  assert.equal(drawings[4]?.extendUntil, 'price-touch');
  assert.equal(drawings[4]?.style?.fillColor, 'rgba(59, 130, 246, 0.16)');
  assert.equal(drawings[4]?.style?.previewFillColor, 'rgba(59, 130, 246, 0.08)');
  assert.equal(drawings[4]?.style?.borderColor, '#3B82F6');
  assert.equal(drawings[4]?.style?.borderWidth, 1.5);
  assert.equal(drawings[4]?.style?.borderStyle, 'dashed');

  // Border, label, fill and middle line settings are all kept.
  assert.equal(drawings[4]?.style?.selectedBorderColor, '#5B9DFF');
  assert.equal(drawings[4]?.style?.hoverBorderColor, '#8AB4FF');
  assert.equal(drawings[4]?.style?.labelColor, '#3B82F6');
  assert.equal(drawings[4]?.style?.showBorder, true);
  assert.equal(drawings[4]?.style?.showFill, true);
  assert.equal(drawings[4]?.style?.showLabel, true);
  assert.equal(drawings[4]?.style?.labelBackground, 'rgba(15, 23, 42, 0.72)');
  assert.equal(drawings[4]?.style?.fontFamily, 'Inter, Arial, sans-serif');
  assert.equal(drawings[4]?.style?.showMidline, true);
  assert.equal(drawings[4]?.style?.midlineColor, '#787B86');
  assert.equal(drawings[4]?.style?.midlineStyle, 'dotted');

  // Range display, label position and handle sizes are kept too.
  assert.equal(drawings[4]?.style?.showPriceRange, true);
  assert.equal(drawings[4]?.style?.showPercentRange, true);
  assert.equal(drawings[4]?.style?.showTimeRange, true);
  assert.equal(drawings[4]?.style?.showBarCount, true);
  assert.equal(drawings[4]?.style?.showLabels, true);
  assert.equal(drawings[4]?.style?.labelPosition, 'inside-top-right');
  assert.equal(drawings[4]?.style?.handleRadius, 4);
  assert.equal(drawings[4]?.style?.selectedHandleRadius, 5);
  assert.equal(drawings[4]?.style?.handleBorderWidth, 2);

  // The alert data keeps only plain values: the bad number, the infinity and the function are
  // gone.
  assert.deepEqual(drawings[4]?.alertMetadata, {
    enabled: true,
    trigger: 'enter',
    price: 1.24,
    nested: {
      sound: 'default',
    },
    steps: [1, 'notify', false],
  });

  // Unknown zone type and extend rule are removed.
  assert.equal(drawings[5]?.zoneType, undefined);
  assert.equal(drawings[5]?.extendUntil, undefined);
});

// Rule: drawings are stored per symbol under the symbol in upper case without spaces, so " gbpusd
// " and "GBPUSD" share drawings. An empty symbol uses a default key.
test('getChartDrawingBucketKey normalizes symbol casing and whitespace', () => {
  assert.equal(getChartDrawingBucketKey('  gbpusd  '), 'GBPUSD');
  assert.equal(getChartDrawingBucketKey(''), 'DEFAULT');
});

// Rule: the newer drawing kinds (horizontal and vertical lines, rays, arrows, Fib extension,
// channel, rectangle, ellipse, free hand, short position, Elliott wave, XABCD pattern) are all
// kept in order with their settings. Bad sub-values are fixed: bad account size becomes empty,
// risk is capped at 100%, bad wave and ratio entries are dropped or cleared, and missing ids get
// new ones.
test('sanitizePersistedChartDrawings supports the added TradingView-style drawing kinds', () => {
  const drawings = sanitizePersistedChartDrawings([
    // Line kinds: horizontal line, horizontal ray, vertical line, ray and extended line.
    {
      id: 'horizontal_saved',
      kind: 'horizontalLine',
      points: [{ time: 1, price: 90 }, { time: 2, price: 90 }],
    },
    {
      id: 'horizontal_ray_saved',
      kind: 'horizontalRay',
      type: 'horizontalRay',
      extendMode: 'right',
      points: [{ time: 1, price: 90 }, { time: 2, price: 90 }],
      style: {
        color: '#0EA5E9',
        lineStyle: 'dotted',
      },
    },

    // A vertical line, a ray, and an extended line that goes on both ways.
    {
      id: 'vertical_saved',
      kind: 'verticalLine',
      points: [{ time: 2, price: 89 }, { time: 2, price: 91 }],
    },
    {
      id: 'ray_saved',
      kind: 'ray',
      extendMode: 'right',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },
    {
      id: 'extended_line_saved',
      kind: 'extendedLine',
      type: 'extendedLine',
      extendMode: 'both',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
      style: {
        color: '#7C3AED',
        width: 3,
      },
    },

    // Arrow with head size, Fib extension with one level, and a three-point parallel channel.
    {
      id: 'arrow_saved',
      kind: 'arrow',
      type: 'arrow',
      style: {
        arrowHeadLength: 16,
        arrowHeadWidth: 13,
        color: '#F97316',
        lineStyle: 'dotted',
        width: 3,
      },
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },
    {
      id: 'fib_extension_saved',
      kind: 'fibExtension',
      type: 'fibExtension',
      levels: [{ id: 'fib_ext_1_618', value: 1.618, visible: true, label: '1.618' }],
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },
    {
      id: 'parallel_channel_saved',
      kind: 'parallelChannel',
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }, { time: 2, price: 88 }],
    },

    // Shapes: rectangle, ellipse, and a five-point free hand line.
    {
      id: 'rectangle_saved',
      kind: 'rectangle',
      type: 'rectangle',
      style: {
        borderColor: '#64748B',
        borderStyle: 'dashed',
        fillColor: 'rgba(100, 116, 139, 0.12)',
      },
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },

    // An ellipse and a free hand line.
    {
      id: 'ellipse_saved',
      kind: 'ellipse',
      type: 'ellipse',
      style: {
        borderColor: '#8B5CF6',
        borderStyle: 'dotted',
        fillColor: 'rgba(139, 92, 246, 0.12)',
      },
      points: [{ time: 1, price: 90 }, { time: 3, price: 94 }],
    },
    {
      id: 'freehand_saved',
      kind: 'freehand',
      type: 'freehand',
      style: {
        color: '#EC4899',
        lineStyle: 'dashed',
        width: 4,
      },
      points: Array.from({ length: 5 }, (_, index) => ({
        time: index + 1,
        price: 90 + index,
      })),
    },

    // A short position tool with a bad account size and a risk above 100%.
    {
      id: 'short_position_saved',
      kind: 'shortPosition',
      points: [{ time: 1, price: 90 }, { time: 3, price: 86 }],
      position: { stopPrice: 92, accountSize: 'bad', riskPercent: 250 },
    },

    // An Elliott wave with two good waves, one wave with no id, and one entry that is just text.
    {
      id: 'elliott_saved',
      kind: 'elliottWave',
      waves: [
        { id: 'wave_1', label: '0', visible: false },
        { id: 'wave_2', label: 'A', visible: true },
        { label: 'B' },
        'bad wave entry',
      ],
      points: Array.from({ length: 6 }, (_, index) => ({
        time: index + 1,
        price: 90 + (index % 2 === 0 ? 0 : 4) + index,
      })),
    },

    // An XABCD pattern with a good ratio, a ratio that is text, a negative ratio, and a text
    // entry.
    {
      id: 'xabcd_saved',
      kind: 'xabcd',
      ratios: [
        { id: 'ratio_ab', target: 0.618, visible: true },
        { id: 'ratio_bc', target: 'bad', visible: false },
        { target: -2 },
        'bad ratio entry',
      ],
      points: [
        { time: 1, price: 90 },
        { time: 2, price: 96 },
        { time: 3, price: 92 },
        { time: 4, price: 95 },
        { time: 5, price: 99 },
      ],
    },
  ]);

  // All 14 kinds come out in the same order.
  assert.deepEqual(drawings.map((drawing) => drawing.kind), [
    'horizontalLine',
    'horizontalRay',
    'verticalLine',
    'ray',
    'extendedLine',
    'arrow',
    'fibExtension',
    'parallelChannel',
    'rectangle',
    'ellipse',
    'freehand',
    'shortPosition',
    'elliottWave',
    'xabcd',
  ]);

  // A missing name gets a default name. Lines, arrow, Fib, channel and shapes keep their settings.
  assert.equal(drawings[0]?.label, 'Horizontal Line 1');
  assert.equal(drawings[1]?.type, 'horizontalRay');
  assert.equal(drawings[1]?.extendMode, 'right');
  assert.equal(drawings[1]?.style?.lineStyle, 'dotted');
  assert.equal(drawings[4]?.type, 'extendedLine');
  assert.equal(drawings[4]?.extendMode, 'both');
  assert.equal(drawings[4]?.style?.width, 3);
  assert.equal(drawings[5]?.type, 'arrow');
  assert.equal(drawings[5]?.style?.arrowHeadLength, 16);
  assert.equal(drawings[5]?.style?.arrowHeadWidth, 13);
  assert.equal(drawings[5]?.style?.lineStyle, 'dotted');

  // The Fib extension keeps its level, the channel keeps its three points, and shapes keep styles.
  assert.equal(drawings[6]?.levels?.[0]?.value, 1.618);
  assert.equal(drawings[7]?.points.length, 3);
  assert.equal(drawings[8]?.type, 'rectangle');
  assert.equal(drawings[8]?.style?.borderStyle, 'dashed');
  assert.equal(drawings[9]?.type, 'ellipse');
  assert.equal(drawings[9]?.style?.borderStyle, 'dotted');
  assert.equal(drawings[10]?.type, 'freehand');
  assert.equal(drawings[10]?.points.length, 5);
  assert.equal(drawings[10]?.style?.lineStyle, 'dashed');

  // Short position: the stop stays, the bad account size becomes empty, and the risk is capped at
  // 100.
  assert.equal(drawings[11]?.position?.stopPrice, 92);
  assert.equal(drawings[11]?.position?.accountSize, null);
  assert.equal(drawings[11]?.position?.riskPercent, 100);

  // Elliott wave: the text entry is dropped, and the wave without an id gets one from its place.
  assert.equal(drawings[12]?.waves?.length, 3);
  assert.equal(drawings[12]?.waves?.[0]?.visible, false);
  assert.equal(drawings[12]?.waves?.[1]?.label, 'A');
  assert.equal(drawings[12]?.waves?.[2]?.id, 'wave_3');

  // XABCD: the text entry is dropped, bad and negative targets become empty, and a missing id is
  // made.
  assert.equal(drawings[13]?.ratios?.length, 3);
  assert.equal(drawings[13]?.ratios?.[0]?.target, 0.618);
  assert.equal(drawings[13]?.ratios?.[1]?.target, null);
  assert.equal(drawings[13]?.ratios?.[1]?.visible, false);
  assert.equal(drawings[13]?.ratios?.[2]?.target, null);
  assert.equal(drawings[13]?.ratios?.[2]?.id, 'ratio_3');
});

test('sanitizePersistedChartDrawings caps drawings per symbol to prevent SQLite CursorWindow overflow', () => {
  const oversized = Array.from({ length: MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL + 35 }, (_, idx) => ({
    id: `tline_${idx + 1}`,
    kind: 'trendline',
    label: `Trend ${idx + 1}`,
    points: [
      { time: 1710000000 + idx * 60, price: 1.1 + idx * 0.0001 },
      { time: 1710003600 + idx * 60, price: 1.12 + idx * 0.0001 },
    ],
  }));

  const capped = sanitizePersistedChartDrawings(oversized);
  assert.equal(capped.length, MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL);
  assert.equal(capped[0]?.id, 'tline_36', 'oldest drawings should be dropped first');
  assert.equal(
    capped[capped.length - 1]?.id,
    `tline_${MAX_PERSISTED_CHART_DRAWINGS_PER_SYMBOL + 35}`,
    'newest drawings should be retained',
  );
});
