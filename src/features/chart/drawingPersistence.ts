// =============================================================================
// FILE: drawingPersistence.ts
//
// The saved format of chart drawings, and the code that cleans drawing data before it is saved or
// loaded. A drawing is a shape the user puts on the chart: a trend line, a horizontal line, a
// Fibonacci tool, a rectangle, text, a long/short position box and so on. Drawings are made inside
// the chart WebView (a small built-in browser that draws the chart). The WebView sends them to the
// app as data, and the app saves them on the phone per symbol (for example EURUSD). Data from the
// WebView or from old saved versions may be broken or incomplete. So every field is checked: wrong
// types are dropped, numbers must be real numbers, texts are trimmed, and a drawing without enough
// points is thrown away. This keeps bad data from breaking the chart. Main pieces, in order:
// - types: drawing kinds, times, points, style options, level lines, Fibonacci levels, Elliott
//   waves, XABCD ratios, position plans, zones, alert data, and the full drawing record
// - lookup tables: the list of kinds, how many points each kind needs, default names
// - sanitize helpers: one per part of a drawing (point, text, style, levels, waves...)
// - getChartDrawingBucketKey: the save "bucket" (folder) name for a symbol
// - default labels, and sanitizePersistedChartDrawings: cleans a whole list of drawings
// Used by the user settings store (state/userPreferences), ChartScreen.native.tsx and
// chartWindowDrawingScope.ts.
// =============================================================================

/**
 * Every kind of drawing tool the chart supports. Some names: fib = Fibonacci retracement,
 * prediction = long position box, shortPosition = short position box, xabcd = harmonic pattern,
 * smiley = sticker, measure = price/time ruler.
 */
export type ChartDrawingKind =
  | 'trendline'
  | 'arrow'
  | 'horizontalLine'
  | 'horizontalRay'
  | 'verticalLine'
  | 'ray'
  | 'extendedLine'
  | 'fib'
  | 'fibExtension'
  | 'rectangle'
  | 'ellipse'
  | 'freehand'
  | 'brush'
  | 'text'
  | 'textLevel'
  | 'patterns'
  | 'parallelChannel'
  | 'prediction'
  | 'shortPosition'
  | 'pitchfork'
  | 'gannFan'
  | 'regressionChannel'
  | 'elliottWave'
  | 'xabcd'
  | 'smiley'
  | 'measure';

/**
 * A time on the chart as saved: a number (seconds), a text, or a calendar day (year/month/day).
 */
export type SerializedChartTime =
  | number
  | string
  | {
      year: number;
      month: number;
      day: number;
    };

/**
 * One anchor point of a drawing: its time and price, plus optional extra data (exact time in
 * milliseconds, candle position, and which chart pane it sits in).
 */
export type PersistedChartDrawingPoint = {
  time: SerializedChartTime;
  price: number;
  timestamp?: number;
  dataIndex?: number;
  paneId?: string;
};

/**
 * All look options a drawing may have: line colors, width and style, fill and border, label colors
 * and position, handles (the small circles to drag), fonts, and which parts to show. Every field
 * is optional; each tool uses only some of them.
 */
export type PersistedDrawingStyle = {
  // Main line: colors (normal, selected, under the finger), width, style and opacity, and the size
  // of an arrow head.
  color?: string;
  selectedColor?: string;
  hoverColor?: string;
  width?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  opacity?: number;
  arrowHeadLength?: number;
  arrowHeadWidth?: number;

  // Inside fill and border.
  fillColor?: string;
  previewFillColor?: string;
  rewardFillColor?: string;
  riskFillColor?: string;
  rewardEdgeColor?: string;
  riskEdgeColor?: string;
  rewardLabelBackgroundColor?: string;
  riskLabelBackgroundColor?: string;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: 'solid' | 'dashed' | 'dotted';
  selectedBorderColor?: string;
  hoverBorderColor?: string;
  cornerRadius?: number;

  // Handle fill, label colors and background.
  handleFillColor?: string;
  handleStrokeColor?: string;
  labelBackgroundColor?: string;
  labelTextColor?: string;
  labelColor?: string;
  label?: string;
  backgroundColor?: string;
  anchorColor?: string;
  strutColor?: string;
  ratioBackgroundColor?: string;
  ratioMatchBackgroundColor?: string;
  ratioTextColor?: string;
  deviations?: number;
  showRatios?: boolean;

  // Switches for border, background, fill and label.
  showBorder?: boolean;
  showBackground?: boolean;
  showFill?: boolean;
  showLabel?: boolean;

  // Other line and text options: colors, font size, font family and weight, line width.
  lineColor?: string;
  textColor?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: number | string;
  lineWidth?: number;

  // The anchor line (a guide line some tools draw from their first point).
  anchorLineColor?: string;
  anchorLineWidth?: number;
  anchorLineStyle?: 'solid' | 'dashed' | 'dotted';

  // Fill see-through amount, label background, and the middle line of channels and boxes.
  fillOpacity?: number;
  labelBackground?: string;
  midlineColor?: string;
  midlineStyle?: 'solid' | 'dashed' | 'dotted';

  // Switches for the extra labels and parts of measuring and Fibonacci tools.
  showLevelLabels?: boolean;
  showPriceLabels?: boolean;
  showPercentLabels?: boolean;
  showPriceRange?: boolean;
  showPercentRange?: boolean;
  showTimeRange?: boolean;
  showBarCount?: boolean;
  showMidline?: boolean;
  showZoneFills?: boolean;
  showAnchorLine?: boolean;
  showLabels?: boolean;
  showHandles?: boolean;

  // Size, border and color of the drag handles, and the corner radius.
  handleSize?: number;
  handleRadius?: number;
  selectedHandleRadius?: number;
  selectedHandleSize?: number;
  handleBorderWidth?: number;
  handleColor?: string;
  borderRadius?: number;

  // Inner padding of text boxes and whether the anchor dot is shown.
  paddingX?: number;
  paddingY?: number;
  showAnchor?: boolean;

  // Text alignment, where the label sits, and whether labels avoid covering each other.
  align?: 'left' | 'center' | 'right';
  labelPosition?:
    | 'left'
    | 'right'
    | 'inside'
    | 'outside'
    | 'inside-top-left'
    | 'inside-top-right'
    | 'center'
    | 'outside-top'
    | 'outside-right'
    | 'topLeft'
    | 'topRight'
    | 'bottomLeft'
    | 'bottomRight';
  avoidLabelOverlap?: boolean;
};

/**
 * The line under a "Text Level" drawing: on/off, how far it extends (left, right, both, none),
 * color, width, line style and opacity.
 */
export type PersistedTextLevelLineStyle = {
  enabled: boolean;
  extendMode: 'none' | 'left' | 'right' | 'both';
  lineColor: string;
  lineWidth: number;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  opacity: number;
};

/**
 * Where the text of a "Text Level" sits along its line.
 */
export type PersistedTextLevelLabelPosition = 'left' | 'right' | 'center' | 'anchor' | 'price-axis';

/**
 * The meaning of a "Text Level" (entry, stop loss, take profit, support, resistance, daily open,
 * session high/low...). It sets the default look.
 */
export type PersistedTextLevelType =
  | 'neutral'
  | 'entry'
  | 'stopLoss'
  | 'takeProfit'
  | 'support'
  | 'resistance'
  | 'liquidity'
  | 'orderBlock'
  | 'fairValueGap'
  | 'dailyOpen'
  | 'weeklyOpen'
  | 'sessionHigh'
  | 'sessionLow';

/**
 * How far the label was dragged from its default place, in pixels.
 */
export type PersistedTextLevelLabelOffset = {
  x: number;
  y: number;
};

/**
 * The meaning of a highlight box (supply, demand, support, resistance, order block, fair value
 * gap, liquidity, or neutral).
 */
export type PersistedHighlightBoxZoneType =
  | 'neutral'
  | 'supply'
  | 'demand'
  | 'support'
  | 'resistance'
  | 'orderBlock'
  | 'fairValueGap'
  | 'liquidity';

/**
 * How far a highlight box extends to the right: not at all, to the right edge, until price touches
 * it, or until a candle closes through it.
 */
export type PersistedHighlightBoxExtendUntil =
  | 'none'
  | 'right'
  | 'price-touch'
  | 'candle-close-through';

/**
 * Free-form alert data stored with a drawing: plain values, lists or nested objects (like JSON).
 */
export type PersistedDrawingAlertMetadata =
  | null
  | boolean
  | number
  | string
  | PersistedDrawingAlertMetadata[]
  | { [key: string]: PersistedDrawingAlertMetadata };

/**
 * One Fibonacci level line (for example 0.618): its value, on/off, label, colors, line look and
 * whether to show the price and percent.
 */
export type PersistedFibLevel = {
  id: string;
  value: number;
  visible: boolean;
  label: string;
  color?: string;
  lineColor?: string;
  lineWidth?: number;
  lineStyle?: 'solid' | 'dashed' | 'dotted';
  fillColor?: string;
  fillOpacity?: number;
  showPrice?: boolean;
  showPercent?: boolean;
};

/**
 * One Elliott Wave point label (for example "1", "2", "A") and whether it is shown.
 */
export type PersistedElliottWave = {
  id: string;
  label: string;
  visible: boolean;
};

/**
 * One ratio of an XABCD harmonic pattern: its target value (or none) and whether it is shown.
 */
export type PersistedXabcdRatio = {
  id: string;
  target: number | null;
  visible: boolean;
};

/**
 * The risk plan of a long/short position drawing: stop price, account size and risk in percent.
 */
export type PersistedPositionPlan = {
  stopPrice: number | null;
  accountSize: number | null;
  riskPercent: number | null;
};

/**
 * A colored zone between two Fibonacci values (used for the "golden pocket" and "OTE" zones).
 */
export type PersistedFibZoneRange = {
  enabled: boolean;
  from: number;
  to: number;
  color?: string;
  label?: string;
  showLabel?: boolean;
};

/**
 * One saved drawing. The main fields:
 * - id, kind, label (name in the list), hidden, locked, selected
 * - symbol and timeframe it belongs to; paneId: chart pane (main price or indicator pane)
 * - chartWindowPaneId: which split-chart window owns it (see chartWindowDrawingScope.ts)
 * - points: its anchor points; text; style
 * - tool-specific extras: level line, Fibonacci levels and zones, waves, ratios, position plan,
 *   extend options, zone type, alert data
 * - createdAt / updatedAt: times in milliseconds
 */
export type PersistedChartDrawing = {
  id: string;
  kind: ChartDrawingKind;
  type?: string;
  symbol?: string;
  timeframe?: string;
  paneId?: string;

  /** Split-chart window owner. `paneId` above remains the chart-series pane. */
  chartWindowPaneId?: string;

  // Name, hidden flag, anchor points and text.
  label: string;
  hidden: boolean;
  points: PersistedChartDrawingPoint[];
  text?: string;

  // Look, and the options of "Text Level" drawings.
  style?: PersistedDrawingStyle;
  levelLine?: PersistedTextLevelLineStyle;
  labelPosition?: PersistedTextLevelLabelPosition;
  labelOffset?: PersistedTextLevelLabelOffset;
  showPrice?: boolean;
  showPriceAxisLabel?: boolean;
  levelType?: PersistedTextLevelType;
  followLastPrice?: boolean;

  // Tool-specific parts: Fibonacci levels, Elliott waves, XABCD ratios, the position risk plan,
  // extend options, highlight box options and alert data.
  levels?: PersistedFibLevel[];
  waves?: PersistedElliottWave[];
  ratios?: PersistedXabcdRatio[];
  position?: PersistedPositionPlan;
  extendMode?: 'none' | 'left' | 'right' | 'both';
  zoneType?: PersistedHighlightBoxZoneType;
  extendUntil?: PersistedHighlightBoxExtendUntil;
  alertMetadata?: PersistedDrawingAlertMetadata;

  // Fibonacci options: reversed direction, and the two special zones.
  reverse?: boolean;
  goldenPocket?: PersistedFibZoneRange;
  oteZone?: PersistedFibZoneRange;

  // Locked (cannot be moved), selected, and created / last changed times.
  locked?: boolean;
  selected?: boolean;
  createdAt?: number;
  updatedAt?: number;
};

/**
 * All saved drawings, grouped by symbol bucket.
 */
export type PersistedChartDrawingsBySymbol = Record<string, PersistedChartDrawing[]>;

/**
 * The list of all valid drawing kinds, used to reject unknown kinds.
 */
export const CHART_DRAWING_KINDS: ChartDrawingKind[] = [
  'trendline',
  'arrow',
  'horizontalLine',
  'horizontalRay',
  'verticalLine',
  'ray',
  'extendedLine',
  'fib',
  'fibExtension',
  'rectangle',
  'ellipse',
  'freehand',
  'brush',
  'text',
  'textLevel',
  'patterns',
  'parallelChannel',
  'prediction',
  'shortPosition',
  'pitchfork',
  'gannFan',
  'regressionChannel',
  'elliottWave',
  'xabcd',
  'smiley',
  'measure',
];

// How many points each kind needs at least (for example a trend line needs 2, text needs 1, an
// Elliott wave needs 6). A saved drawing with fewer points is dropped.
const REQUIRED_POINT_COUNT: Record<ChartDrawingKind, number> = {
  trendline: 2,
  arrow: 2,
  horizontalLine: 2,
  horizontalRay: 2,
  verticalLine: 2,
  ray: 2,
  extendedLine: 2,
  fib: 2,
  fibExtension: 2,
  rectangle: 2,
  ellipse: 2,
  freehand: 2,
  brush: 2,
  text: 1,
  textLevel: 1,
  patterns: 3,
  parallelChannel: 3,
  prediction: 2,
  shortPosition: 2,
  pitchfork: 3,
  gannFan: 2,
  regressionChannel: 2,
  elliottWave: 6,
  xabcd: 5,
  smiley: 1,
  measure: 2,
};

// The default name of each kind, used when a drawing has no name (a number is added after it).
const DEFAULT_DRAWING_LABELS: Record<ChartDrawingKind, string> = {
  trendline: 'Trend Line',
  arrow: 'Arrow / Marker',
  horizontalLine: 'Horizontal Line',
  horizontalRay: 'Horizontal Ray',
  verticalLine: 'Vertical Line',
  ray: 'Ray',
  extendedLine: 'Extended Line',
  fib: 'Fibonacci Retracement',
  fibExtension: 'Fibonacci Extension',
  rectangle: 'Rectangle',
  ellipse: 'Circle / Ellipse',
  freehand: 'Freehand Brush',
  brush: 'Highlight',
  text: 'Text',
  textLevel: 'Text Level',
  patterns: 'Pattern',
  parallelChannel: 'Parallel Channel',
  prediction: 'Long Position',
  shortPosition: 'Short Position',
  pitchfork: 'Pitchfork',
  gannFan: 'Gann Fan',
  regressionChannel: 'Regression Channel',
  elliottWave: 'Elliott Wave',
  xabcd: 'XABCD Harmonic',
  smiley: 'Sticker',
  measure: 'Scale',
};

// Most kinds keep only their needed points; freehand drawings may keep up to 512 points.
const MAX_POINT_COUNT: Partial<Record<ChartDrawingKind, number>> = {
  freehand: 512,
};

// True when the value is one of the known drawing kinds.
function isChartDrawingKind(value: unknown): value is ChartDrawingKind {
  return typeof value === 'string' && CHART_DRAWING_KINDS.includes(value as ChartDrawingKind);
}

// True when the value is a usable chart time: a real number, a non-empty text, or a year/month/day
// object with whole numbers.
function isSerializedChartTime(value: unknown): value is SerializedChartTime {
  // A number must be real (not NaN or infinity).
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }

  // A text must not be empty.
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }

  // Anything else that is not an object is not a time.
  if (!value || typeof value !== 'object') {
    return false;
  }

  // A day object needs whole numbers for year, month and day.
  const candidate = value as Partial<Record<'year' | 'month' | 'day', unknown>>;

  return (
    Number.isInteger(candidate.year) &&
    Number.isInteger(candidate.month) &&
    Number.isInteger(candidate.day)
  );
}

// Cleans one point. Returns null when it has no usable time or price.
function sanitizeDrawingPoint(value: unknown): PersistedChartDrawingPoint | null {
  // Not an object: not a point.
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as Partial<PersistedChartDrawingPoint>;

  // The time and the price are required.
  if (!isSerializedChartTime(candidate.time) || typeof candidate.price !== 'number' || !Number.isFinite(candidate.price)) {
    return null;
  }

  // Keep the optional extras only when they are valid; the pane id is trimmed.
  return {
    time: candidate.time,
    price: candidate.price,
    timestamp: typeof candidate.timestamp === 'number' && Number.isFinite(candidate.timestamp) ? candidate.timestamp : undefined,
    dataIndex: typeof candidate.dataIndex === 'number' && Number.isFinite(candidate.dataIndex) ? candidate.dataIndex : undefined,
    paneId: typeof candidate.paneId === 'string' && candidate.paneId.trim().length > 0 ? candidate.paneId.trim() : undefined,
  };
}

// Cleans the text of a text drawing so it is safe to show: removes HTML tags, control characters
// and angle brackets, joins spaces, and keeps at most 120 characters.
function sanitizeDrawingText(value: unknown): string | undefined {
  // Not text: no text.
  if (typeof value !== 'string') {
    return undefined;
  }

  // Apply each clean-up step in turn.
  const text = value
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  // Nothing left after cleaning: no text.
  return text.length > 0 ? text : undefined;
}

// Cleans the style options. Each option is copied only when it has the right type (text for
// colors, real numbers for sizes, true/false for show options, and only the allowed words for line
// styles, alignments and label positions). Returns nothing when no option is valid.
function sanitizeDrawingStyle(value: unknown): PersistedDrawingStyle | undefined {
  // No style object.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  // Start with an empty style and add each valid option.
  const candidate = value as Partial<PersistedDrawingStyle>;
  const style: PersistedDrawingStyle = {};

  // Line colors, width, line style, opacity and arrow head size.
  if (typeof candidate.color === 'string') style.color = candidate.color;
  if (typeof candidate.selectedColor === 'string') style.selectedColor = candidate.selectedColor;
  if (typeof candidate.hoverColor === 'string') style.hoverColor = candidate.hoverColor;
  if (typeof candidate.width === 'number' && Number.isFinite(candidate.width)) style.width = candidate.width;
  if (candidate.lineStyle === 'solid' || candidate.lineStyle === 'dashed' || candidate.lineStyle === 'dotted') {
    style.lineStyle = candidate.lineStyle;
  }

  if (typeof candidate.opacity === 'number' && Number.isFinite(candidate.opacity)) style.opacity = candidate.opacity;
  if (typeof candidate.arrowHeadLength === 'number' && Number.isFinite(candidate.arrowHeadLength)) style.arrowHeadLength = candidate.arrowHeadLength;
  if (typeof candidate.arrowHeadWidth === 'number' && Number.isFinite(candidate.arrowHeadWidth)) style.arrowHeadWidth = candidate.arrowHeadWidth;

  // Fill, border and handle colors.
  if (typeof candidate.fillColor === 'string') style.fillColor = candidate.fillColor;
  if (typeof candidate.previewFillColor === 'string') style.previewFillColor = candidate.previewFillColor;
  if (typeof candidate.rewardFillColor === 'string') style.rewardFillColor = candidate.rewardFillColor;
  if (typeof candidate.riskFillColor === 'string') style.riskFillColor = candidate.riskFillColor;
  if (typeof candidate.rewardEdgeColor === 'string') style.rewardEdgeColor = candidate.rewardEdgeColor;
  if (typeof candidate.riskEdgeColor === 'string') style.riskEdgeColor = candidate.riskEdgeColor;
  if (typeof candidate.rewardLabelBackgroundColor === 'string') style.rewardLabelBackgroundColor = candidate.rewardLabelBackgroundColor;
  if (typeof candidate.riskLabelBackgroundColor === 'string') style.riskLabelBackgroundColor = candidate.riskLabelBackgroundColor;
  if (typeof candidate.borderColor === 'string') style.borderColor = candidate.borderColor;
  if (typeof candidate.borderWidth === 'number' && Number.isFinite(candidate.borderWidth)) style.borderWidth = candidate.borderWidth;
  if (candidate.borderStyle === 'solid' || candidate.borderStyle === 'dashed' || candidate.borderStyle === 'dotted') {
    style.borderStyle = candidate.borderStyle;
  }

  if (typeof candidate.selectedBorderColor === 'string') style.selectedBorderColor = candidate.selectedBorderColor;
  if (typeof candidate.hoverBorderColor === 'string') style.hoverBorderColor = candidate.hoverBorderColor;
  if (typeof candidate.cornerRadius === 'number' && Number.isFinite(candidate.cornerRadius)) style.cornerRadius = candidate.cornerRadius;
  if (typeof candidate.handleFillColor === 'string') style.handleFillColor = candidate.handleFillColor;
  if (typeof candidate.handleStrokeColor === 'string') style.handleStrokeColor = candidate.handleStrokeColor;

  // Label and background colors, and on/off switches for border, background, fill and label.
  if (typeof candidate.labelBackgroundColor === 'string') style.labelBackgroundColor = candidate.labelBackgroundColor;
  if (typeof candidate.labelTextColor === 'string') style.labelTextColor = candidate.labelTextColor;
  if (typeof candidate.labelColor === 'string') style.labelColor = candidate.labelColor;
  if (typeof candidate.label === 'string') style.label = candidate.label;
  if (typeof candidate.backgroundColor === 'string') style.backgroundColor = candidate.backgroundColor;
  if (typeof candidate.anchorColor === 'string') style.anchorColor = candidate.anchorColor;
  if (typeof candidate.strutColor === 'string') style.strutColor = candidate.strutColor;
  if (typeof candidate.ratioBackgroundColor === 'string') style.ratioBackgroundColor = candidate.ratioBackgroundColor;
  if (typeof candidate.ratioMatchBackgroundColor === 'string') style.ratioMatchBackgroundColor = candidate.ratioMatchBackgroundColor;
  if (typeof candidate.ratioTextColor === 'string') style.ratioTextColor = candidate.ratioTextColor;
  if (typeof candidate.deviations === 'number' && Number.isFinite(candidate.deviations)) style.deviations = candidate.deviations;
  if (typeof candidate.showRatios === 'boolean') style.showRatios = candidate.showRatios;
  if (typeof candidate.showBorder === 'boolean') style.showBorder = candidate.showBorder;
  if (typeof candidate.showBackground === 'boolean') style.showBackground = candidate.showBackground;
  if (typeof candidate.showFill === 'boolean') style.showFill = candidate.showFill;
  if (typeof candidate.showLabel === 'boolean') style.showLabel = candidate.showLabel;

  // Line and text color, and font size, family and weight.
  if (typeof candidate.lineColor === 'string') style.lineColor = candidate.lineColor;
  if (typeof candidate.textColor === 'string') style.textColor = candidate.textColor;
  if (typeof candidate.fontSize === 'number' && Number.isFinite(candidate.fontSize)) style.fontSize = candidate.fontSize;
  if (typeof candidate.fontFamily === 'string') style.fontFamily = candidate.fontFamily;

  // Font weight may be a number (like 600) or text (like "bold").
  if (
    (typeof candidate.fontWeight === 'number' && Number.isFinite(candidate.fontWeight)) ||
    typeof candidate.fontWeight === 'string'
  ) {
    style.fontWeight = candidate.fontWeight;
  }

  // Line width, the anchor line, fill opacity, label background, and the middle line.
  if (typeof candidate.lineWidth === 'number' && Number.isFinite(candidate.lineWidth)) style.lineWidth = candidate.lineWidth;
  if (typeof candidate.anchorLineColor === 'string') style.anchorLineColor = candidate.anchorLineColor;
  if (typeof candidate.anchorLineWidth === 'number' && Number.isFinite(candidate.anchorLineWidth)) style.anchorLineWidth = candidate.anchorLineWidth;
  if (candidate.anchorLineStyle === 'solid' || candidate.anchorLineStyle === 'dashed' || candidate.anchorLineStyle === 'dotted') {
    style.anchorLineStyle = candidate.anchorLineStyle;
  }

  if (typeof candidate.fillOpacity === 'number' && Number.isFinite(candidate.fillOpacity)) style.fillOpacity = candidate.fillOpacity;
  if (typeof candidate.labelBackground === 'string') style.labelBackground = candidate.labelBackground;
  if (typeof candidate.midlineColor === 'string') style.midlineColor = candidate.midlineColor;
  if (candidate.midlineStyle === 'solid' || candidate.midlineStyle === 'dashed' || candidate.midlineStyle === 'dotted') {
    style.midlineStyle = candidate.midlineStyle;
  }

  // On/off switches for labels, prices, percents, ranges, bar count, middle line, zones and
  // handles.
  if (typeof candidate.showLevelLabels === 'boolean') style.showLevelLabels = candidate.showLevelLabels;
  if (typeof candidate.showPriceLabels === 'boolean') style.showPriceLabels = candidate.showPriceLabels;
  if (typeof candidate.showPercentLabels === 'boolean') style.showPercentLabels = candidate.showPercentLabels;
  if (typeof candidate.showPriceRange === 'boolean') style.showPriceRange = candidate.showPriceRange;
  if (typeof candidate.showPercentRange === 'boolean') style.showPercentRange = candidate.showPercentRange;
  if (typeof candidate.showTimeRange === 'boolean') style.showTimeRange = candidate.showTimeRange;
  if (typeof candidate.showBarCount === 'boolean') style.showBarCount = candidate.showBarCount;
  if (typeof candidate.showMidline === 'boolean') style.showMidline = candidate.showMidline;
  if (typeof candidate.showZoneFills === 'boolean') style.showZoneFills = candidate.showZoneFills;
  if (typeof candidate.showAnchorLine === 'boolean') style.showAnchorLine = candidate.showAnchorLine;
  if (typeof candidate.showLabels === 'boolean') style.showLabels = candidate.showLabels;
  if (typeof candidate.showHandles === 'boolean') style.showHandles = candidate.showHandles;

  // Handle sizes and colors, corner radius, inner padding and the anchor switch.
  if (typeof candidate.handleSize === 'number' && Number.isFinite(candidate.handleSize)) style.handleSize = candidate.handleSize;
  if (typeof candidate.handleRadius === 'number' && Number.isFinite(candidate.handleRadius)) style.handleRadius = candidate.handleRadius;
  if (typeof candidate.selectedHandleRadius === 'number' && Number.isFinite(candidate.selectedHandleRadius)) style.selectedHandleRadius = candidate.selectedHandleRadius;
  if (typeof candidate.selectedHandleSize === 'number' && Number.isFinite(candidate.selectedHandleSize)) style.selectedHandleSize = candidate.selectedHandleSize;
  if (typeof candidate.handleBorderWidth === 'number' && Number.isFinite(candidate.handleBorderWidth)) style.handleBorderWidth = candidate.handleBorderWidth;
  if (typeof candidate.handleColor === 'string') style.handleColor = candidate.handleColor;
  if (typeof candidate.borderRadius === 'number' && Number.isFinite(candidate.borderRadius)) style.borderRadius = candidate.borderRadius;
  if (typeof candidate.paddingX === 'number' && Number.isFinite(candidate.paddingX)) style.paddingX = candidate.paddingX;
  if (typeof candidate.paddingY === 'number' && Number.isFinite(candidate.paddingY)) style.paddingY = candidate.paddingY;
  if (typeof candidate.showAnchor === 'boolean') style.showAnchor = candidate.showAnchor;

  // Text alignment: only left, center or right.
  if (candidate.align === 'left' || candidate.align === 'center' || candidate.align === 'right') {
    style.align = candidate.align;
  }

  // Label position: only the listed places are allowed.
  if (
    candidate.labelPosition === 'left' ||
    candidate.labelPosition === 'right' ||
    candidate.labelPosition === 'inside' ||
    candidate.labelPosition === 'outside' ||
    candidate.labelPosition === 'inside-top-left' ||
    candidate.labelPosition === 'inside-top-right' ||
    candidate.labelPosition === 'center' ||
    candidate.labelPosition === 'outside-top' ||
    candidate.labelPosition === 'outside-right' ||
    candidate.labelPosition === 'topLeft' ||
    candidate.labelPosition === 'topRight' ||
    candidate.labelPosition === 'bottomLeft' ||
    candidate.labelPosition === 'bottomRight'
  ) {
    style.labelPosition = candidate.labelPosition;
  }

  // Move labels so they do not cover each other.
  if (typeof candidate.avoidLabelOverlap === 'boolean') style.avoidLabelOverlap = candidate.avoidLabelOverlap;

  // No valid option found: no style at all.
  return Object.keys(style).length > 0 ? style : undefined;
}

// Cleans one Fibonacci level. The value is required; a missing id becomes "fib_1", "fib_2"...; a
// missing label becomes the value as text; a missing "visible" counts as shown.
function sanitizeFibLevel(value: unknown, index: number): PersistedFibLevel | null {
  // Not an object: drop it.
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as Partial<PersistedFibLevel>;

  // No real level value: drop it.
  if (typeof candidate.value !== 'number' || !Number.isFinite(candidate.value)) {
    return null;
  }

  // Copy each optional look field only when it has the right type.
  return {
    id: typeof candidate.id === 'string' && candidate.id.trim().length > 0 ? candidate.id.trim() : `fib_${index + 1}`,
    value: candidate.value,
    visible: candidate.visible !== false,
    label: typeof candidate.label === 'string' ? candidate.label : String(candidate.value),
    color: typeof candidate.color === 'string' ? candidate.color : undefined,
    lineColor: typeof candidate.lineColor === 'string' ? candidate.lineColor : undefined,
    lineWidth: typeof candidate.lineWidth === 'number' && Number.isFinite(candidate.lineWidth) ? candidate.lineWidth : undefined,
    lineStyle: candidate.lineStyle === 'solid' || candidate.lineStyle === 'dashed' || candidate.lineStyle === 'dotted' ? candidate.lineStyle : undefined,
    fillColor: typeof candidate.fillColor === 'string' ? candidate.fillColor : undefined,
    fillOpacity: typeof candidate.fillOpacity === 'number' && Number.isFinite(candidate.fillOpacity) ? candidate.fillOpacity : undefined,
    showPrice: typeof candidate.showPrice === 'boolean' ? candidate.showPrice : undefined,
    showPercent: typeof candidate.showPercent === 'boolean' ? candidate.showPercent : undefined,
  };
}

// Cleans a list of Fibonacci levels, dropping broken ones. An empty result means "no list".
function sanitizeFibLevels(value: unknown): PersistedFibLevel[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const levels = value
    .map((level, index) => sanitizeFibLevel(level, index))
    .filter((level): level is PersistedFibLevel => level !== null);

  return levels.length > 0 ? levels : undefined;
}

// Cleans one Elliott Wave label. The label text is required; a missing id becomes "wave_1"...
function sanitizeElliottWave(value: unknown, index: number): PersistedElliottWave | null {
  // Not an object: drop it.
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as Partial<PersistedElliottWave>;

  // No label text: drop it.
  if (typeof candidate.label !== 'string') {
    return null;
  }

  return {
    id: typeof candidate.id === 'string' && candidate.id.trim().length > 0 ? candidate.id.trim() : `wave_${index + 1}`,
    label: candidate.label,
    visible: candidate.visible !== false,
  };
}

// Cleans a list of Elliott Wave labels. An empty result means "no list".
function sanitizeElliottWaves(value: unknown): PersistedElliottWave[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const waves = value
    .map((wave, index) => sanitizeElliottWave(wave, index))
    .filter((wave): wave is PersistedElliottWave => wave !== null);

  return waves.length > 0 ? waves : undefined;
}

// Cleans one XABCD ratio. A missing id becomes "ratio_1"...; the target must be above zero, or it
// becomes "no target".
function sanitizeXabcdRatio(value: unknown, index: number): PersistedXabcdRatio | null {
  // Not an object: drop it.
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as Partial<PersistedXabcdRatio>;

  return {
    id: typeof candidate.id === 'string' && candidate.id.trim().length > 0 ? candidate.id.trim() : `ratio_${index + 1}`,
    target: typeof candidate.target === 'number' && Number.isFinite(candidate.target) && candidate.target > 0
      ? candidate.target
      : null,
    visible: candidate.visible !== false,
  };
}

// Cleans a list of XABCD ratios. An empty result means "no list".
function sanitizeXabcdRatios(value: unknown): PersistedXabcdRatio[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const ratios = value
    .map((ratio, index) => sanitizeXabcdRatio(ratio, index))
    .filter((ratio): ratio is PersistedXabcdRatio => ratio !== null);

  return ratios.length > 0 ? ratios : undefined;
}

// Returns a number above zero, capped at the given maximum, or null.
function sanitizePositionPlanNumber(value: unknown, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, max)
    : null;
}

// Cleans the risk plan of a position drawing. Risk percent is capped at 100.
function sanitizePositionPlan(value: unknown): PersistedPositionPlan | undefined {
  // No plan object.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const candidate = value as Partial<PersistedPositionPlan>;

  return {
    stopPrice: sanitizePositionPlanNumber(candidate.stopPrice, Number.MAX_SAFE_INTEGER),
    accountSize: sanitizePositionPlanNumber(candidate.accountSize, Number.MAX_SAFE_INTEGER),
    riskPercent: sanitizePositionPlanNumber(candidate.riskPercent, 100),
  };
}

// Cleans a Fibonacci zone. Both ends must be real numbers; a missing "enabled" counts as on.
function sanitizeFibZoneRange(value: unknown): PersistedFibZoneRange | undefined {
  // No zone object.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const candidate = value as Partial<PersistedFibZoneRange>;

  // A zone without two real end values is dropped.
  if (
    typeof candidate.from !== 'number' ||
    !Number.isFinite(candidate.from) ||
    typeof candidate.to !== 'number' ||
    !Number.isFinite(candidate.to)
  ) {
    return undefined;
  }

  return {
    enabled: candidate.enabled !== false,
    from: candidate.from,
    to: candidate.to,
    color: typeof candidate.color === 'string' ? candidate.color : undefined,
    label: typeof candidate.label === 'string' ? candidate.label : undefined,
    showLabel: typeof candidate.showLabel === 'boolean' ? candidate.showLabel : undefined,
  };
}

// Keeps the extend mode only when it is none, left, right or both.
function sanitizeExtendMode(value: unknown): PersistedChartDrawing['extendMode'] | undefined {
  return value === 'none' || value === 'left' || value === 'right' || value === 'both' ? value : undefined;
}

// Keeps the text level label position only when it is one of the allowed places.
function sanitizeTextLevelLabelPosition(value: unknown): PersistedTextLevelLabelPosition | undefined {
  return value === 'left' ||
    value === 'right' ||
    value === 'center' ||
    value === 'anchor' ||
    value === 'price-axis'
    ? value
    : undefined;
}

// Keeps the text level type only when it is one of the known meanings.
function sanitizeTextLevelType(value: unknown): PersistedTextLevelType | undefined {
  return value === 'neutral' ||
    value === 'entry' ||
    value === 'stopLoss' ||
    value === 'takeProfit' ||
    value === 'support' ||
    value === 'resistance' ||
    value === 'liquidity' ||
    value === 'orderBlock' ||
    value === 'fairValueGap' ||
    value === 'dailyOpen' ||
    value === 'weeklyOpen' ||
    value === 'sessionHigh' ||
    value === 'sessionLow'
    ? value
    : undefined;
}

// Cleans the label offset; a missing or broken x or y becomes 0.
function sanitizeTextLevelLabelOffset(value: unknown): PersistedTextLevelLabelOffset | undefined {
  // No offset object.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const candidate = value as Partial<PersistedTextLevelLabelOffset>;
  const x = typeof candidate.x === 'number' && Number.isFinite(candidate.x) ? candidate.x : 0;
  const y = typeof candidate.y === 'number' && Number.isFinite(candidate.y) ? candidate.y : 0;

  return { x, y };
}

// Cleans the line of a text level and fills in defaults: on, extends right, blue, width 1 to 6,
// solid unless dashed or dotted, opacity between 0 and 1 (default 0.9).
function sanitizeTextLevelLineStyle(value: unknown): PersistedTextLevelLineStyle | undefined {
  // No line style object.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const candidate = value as Partial<PersistedTextLevelLineStyle>;

  return {
    enabled: candidate.enabled !== false,
    extendMode: sanitizeExtendMode(candidate.extendMode) ?? 'right',
    lineColor: typeof candidate.lineColor === 'string' ? candidate.lineColor : '#2962FF',
    lineWidth: typeof candidate.lineWidth === 'number' && Number.isFinite(candidate.lineWidth)
      ? Math.max(1, Math.min(6, candidate.lineWidth))
      : 1,
    lineStyle: candidate.lineStyle === 'dashed' || candidate.lineStyle === 'dotted' ? candidate.lineStyle : 'solid',
    opacity: typeof candidate.opacity === 'number' && Number.isFinite(candidate.opacity)
      ? Math.max(0, Math.min(1, candidate.opacity))
      : 0.9,
  };
}

// Keeps the highlight box zone type only when it is one of the known types.
function sanitizeHighlightBoxZoneType(value: unknown): PersistedChartDrawing['zoneType'] | undefined {
  return (
    value === 'neutral' ||
    value === 'supply' ||
    value === 'demand' ||
    value === 'support' ||
    value === 'resistance' ||
    value === 'orderBlock' ||
    value === 'fairValueGap' ||
    value === 'liquidity'
  ) ? value : undefined;
}

// Keeps the highlight box "extend until" option only when it is one of the known options.
function sanitizeHighlightBoxExtendUntil(value: unknown): PersistedChartDrawing['extendUntil'] | undefined {
  return (
    value === 'none' ||
    value === 'right' ||
    value === 'price-touch' ||
    value === 'candle-close-through'
  ) ? value : undefined;
}

// Cleans free-form alert data, going into lists and objects. It keeps only JSON-like values:
// null, text, true/false, real numbers, lists and objects with non-empty keys.
function sanitizeAlertMetadata(value: unknown): PersistedDrawingAlertMetadata | undefined {
  // Simple values are kept as they are.
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }

  // Numbers only when they are real (not NaN or infinity).
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  // Lists: clean each item and drop the unusable ones.
  if (Array.isArray(value)) {
    const items = value
      .map((item) => sanitizeAlertMetadata(item))
      .filter((item): item is PersistedDrawingAlertMetadata => item !== undefined);

    return items;
  }

  // Anything else that is not an object (for example a function) is dropped.
  if (!value || typeof value !== 'object') {
    return undefined;
  }

  // Objects: clean each value, trim each key, and drop empty keys and unusable values.
  const sanitized: { [key: string]: PersistedDrawingAlertMetadata } = {};
  Object.entries(value as Record<string, unknown>).forEach(([key, item]) => {
    const trimmedKey = key.trim();
    const sanitizedItem = sanitizeAlertMetadata(item);
    if (trimmedKey.length > 0 && sanitizedItem !== undefined) {
      sanitized[trimmedKey] = sanitizedItem;
    }
  });

  // An empty object counts as no data.
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

/**
 * Returns the save "bucket" name for a symbol: the app's standard symbol key, or "DEFAULT" when
 * the symbol is empty. Drawings are saved per bucket.
 */
export function getChartDrawingBucketKey(symbol: string): string {
  const trimmed = normalizeSymbol(symbol);
  return trimmed.length > 0 ? trimmed : 'DEFAULT';
}

/**
 * Returns a default name such as "Trend Line 3". A broken number becomes 1.
 */
export function getDefaultChartDrawingLabel(kind: ChartDrawingKind, index: number): string {
  const baseLabel = DEFAULT_DRAWING_LABELS[kind];
  const safeIndex = Number.isInteger(index) && index > 0 ? index : 1;
  return `${baseLabel} ${safeIndex}`;
}

/**
 * Returns the names of the given drawings, in order.
 */
export function getChartDrawingLabels(drawings: PersistedChartDrawing[]): string[] {
  return drawings.map((drawing) => drawing.label);
}

// Cleans one whole drawing. Returns null when it is not an object, has an unknown kind, or has too
// few valid points. index is its place in the list, used for default names and ids.
function sanitizePersistedChartDrawing(
  value: unknown,
  index: number,
): PersistedChartDrawing | null {
  // Not an object: drop it.
  if (!value || typeof value !== 'object') {
    return null;
  }

  const candidate = value as Partial<PersistedChartDrawing>;

  // Unknown kind (for example from a newer or broken version): drop it.
  if (!isChartDrawingKind(candidate.kind)) {
    return null;
  }

  // Clean the points and keep at most the allowed number for this kind.
  const requiredPointCount = REQUIRED_POINT_COUNT[candidate.kind];
  const maxPointCount = Math.max(requiredPointCount, MAX_POINT_COUNT[candidate.kind] ?? requiredPointCount);
  const points = Array.isArray(candidate.points)
    ? candidate.points
        .map((point) => sanitizeDrawingPoint(point))
        .filter((point): point is PersistedChartDrawingPoint => point !== null)
        .slice(0, maxPointCount)
    : [];

  // Too few good points to draw the shape: drop it.
  if (points.length < requiredPointCount) {
    return null;
  }

  // Use the saved name, or a default name like "Rectangle 2".
  const label = typeof candidate.label === 'string' && candidate.label.trim().length > 0
    ? candidate.label.trim()
    : getDefaultChartDrawingLabel(candidate.kind, index + 1);

  // Use the saved id, or make one from the kind and position, like "rectangle_2".
  const id = typeof candidate.id === 'string' && candidate.id.trim().length > 0
    ? candidate.id.trim()
    : `${candidate.kind}_${index + 1}`;

  // Build the clean drawing: trimmed texts, cleaned parts, and true/false values for hidden,
  // reverse, locked and selected. Optional parts that are broken become missing.
  return {
    id,
    kind: candidate.kind,

    // Text fields are kept only when not empty, and trimmed: tool type, symbol, timeframe, chart
    // pane and split-window owner.
    type: typeof candidate.type === 'string' && candidate.type.trim().length > 0 ? candidate.type.trim() : undefined,
    symbol: typeof candidate.symbol === 'string' && candidate.symbol.trim().length > 0 ? candidate.symbol.trim() : undefined,
    timeframe: typeof candidate.timeframe === 'string' && candidate.timeframe.trim().length > 0 ? candidate.timeframe.trim() : undefined,
    paneId: typeof candidate.paneId === 'string' && candidate.paneId.trim().length > 0 ? candidate.paneId.trim() : undefined,
    chartWindowPaneId: typeof candidate.chartWindowPaneId === 'string' && candidate.chartWindowPaneId.trim().length > 0
      ? candidate.chartWindowPaneId.trim()
      : undefined,

    // Name, hidden flag and the cleaned points.
    label,
    hidden: Boolean(candidate.hidden),
    points,

    // Text, style and the "Text Level" options.
    text: sanitizeDrawingText(candidate.text),
    style: sanitizeDrawingStyle(candidate.style),
    levelLine: sanitizeTextLevelLineStyle(candidate.levelLine),
    labelPosition: sanitizeTextLevelLabelPosition(candidate.labelPosition),
    labelOffset: sanitizeTextLevelLabelOffset(candidate.labelOffset),

    // Switches for price labels and for following the last price.
    showPrice: typeof candidate.showPrice === 'boolean' ? candidate.showPrice : undefined,
    showPriceAxisLabel: typeof candidate.showPriceAxisLabel === 'boolean' ? candidate.showPriceAxisLabel : undefined,
    levelType: sanitizeTextLevelType(candidate.levelType),
    followLastPrice: typeof candidate.followLastPrice === 'boolean' ? candidate.followLastPrice : undefined,

    // Tool-specific parts, each cleaned by its own helper.
    levels: sanitizeFibLevels(candidate.levels),
    waves: sanitizeElliottWaves(candidate.waves),
    ratios: sanitizeXabcdRatios(candidate.ratios),
    position: sanitizePositionPlan(candidate.position),
    extendMode: sanitizeExtendMode(candidate.extendMode),
    zoneType: sanitizeHighlightBoxZoneType(candidate.zoneType),
    extendUntil: sanitizeHighlightBoxExtendUntil(candidate.extendUntil),
    alertMetadata: sanitizeAlertMetadata(candidate.alertMetadata),

    // Fibonacci options.
    reverse: Boolean(candidate.reverse),
    goldenPocket: sanitizeFibZoneRange(candidate.goldenPocket),
    oteZone: sanitizeFibZoneRange(candidate.oteZone),

    // Locked and selected flags, and the created / changed times.
    locked: Boolean(candidate.locked),
    selected: Boolean(candidate.selected),
    createdAt: typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt) ? candidate.createdAt : undefined,
    updatedAt: typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt) ? candidate.updatedAt : undefined,
  };
}

/**
 * Cleans a whole list of drawings (from the WebView or from storage) and drops broken ones.
 * Anything that is not a list gives an empty list.
 */
export function sanitizePersistedChartDrawings(value: unknown): PersistedChartDrawing[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item, index) => sanitizePersistedChartDrawing(item, index))
    .filter((item): item is PersistedChartDrawing => item !== null);
}

/** Separator used to build multi-tenant chart persistence keys (`${brokerId}::${accountLogin}::${symbol}`). */
export const CHART_SCOPE_KEY_SEPARATOR = '::';

/** Sentinel broker segment used when no authenticated session is active. */
export const GUEST_CHART_BROKER_ID = '__guest__';

/** Sentinel login segment used when no authenticated session is active. */
export const GUEST_CHART_ACCOUNT_LOGIN = '__guest__';

export interface ChartPersistenceTenant {
  readonly brokerId: string;
  readonly accountLogin: string;
}

export interface ParsedScopedChartBucketKey {
  readonly brokerId: string;
  readonly accountLogin: string;
  readonly symbol: string;
  readonly isGuest: boolean;
  readonly isLegacyUnscoped: boolean;
}

export type DrawingLineStyle = 'solid' | 'dashed' | 'dotted';

export interface PersistedChartIndicator {
  id: string;
  indicatorId: string;
  symbol?: string;
  timeframe?: string;
  paneId?: string;
  chartWindowPaneId?: string;
  label?: string;
  visible: boolean;
  params: Record<string, string | number | boolean>;
  colors?: Record<string, string>;
  levels?: Array<{
    value: number;
    color?: string;
    label?: string;
    style?: DrawingLineStyle;
    lineWidth?: number;
  }>;
  createdAt?: number;
  updatedAt?: number;
}

export type PersistedChartIndicatorsBySymbol = Record<string, PersistedChartIndicator[]>;

export function normalizeChartPersistenceTenant(
  tenant?: Partial<ChartPersistenceTenant> | null,
): ChartPersistenceTenant {
  const rawBroker = typeof tenant?.brokerId === 'string' ? tenant.brokerId.trim().toLowerCase() : '';
  const rawLogin = typeof tenant?.accountLogin === 'string' ? tenant.accountLogin.trim() : '';

  if (
    !rawBroker ||
    !rawLogin ||
    rawBroker === GUEST_CHART_BROKER_ID ||
    rawLogin === GUEST_CHART_ACCOUNT_LOGIN
  ) {
    return {
      brokerId: GUEST_CHART_BROKER_ID,
      accountLogin: GUEST_CHART_ACCOUNT_LOGIN,
    };
  }

  return {
    brokerId: rawBroker.replace(/::/g, '_'),
    accountLogin: rawLogin.replace(/::/g, '_'),
  };
}

export function isGuestChartPersistenceTenant(
  tenant?: Partial<ChartPersistenceTenant> | null,
): boolean {
  const normalized = normalizeChartPersistenceTenant(tenant);
  return (
    normalized.brokerId === GUEST_CHART_BROKER_ID ||
    normalized.accountLogin === GUEST_CHART_ACCOUNT_LOGIN
  );
}

export function getChartTenantScopePrefix(
  tenant?: Partial<ChartPersistenceTenant> | null,
): string {
  const normalized = normalizeChartPersistenceTenant(tenant);
  return `${normalized.brokerId}${CHART_SCOPE_KEY_SEPARATOR}${normalized.accountLogin}`;
}

export function buildScopedChartBucketKey(
  tenant: Partial<ChartPersistenceTenant> | null | undefined,
  symbol: string,
): string {
  const scopePrefix = getChartTenantScopePrefix(tenant);
  const symbolBucket = getChartDrawingBucketKey(symbol);
  return `${scopePrefix}${CHART_SCOPE_KEY_SEPARATOR}${symbolBucket}`;
}

export function parseScopedChartBucketKey(rawKey: string): ParsedScopedChartBucketKey | null {
  if (typeof rawKey !== 'string') {
    return null;
  }

  const trimmed = rawKey.trim();
  if (!trimmed) {
    return null;
  }

  const parts = trimmed.split(CHART_SCOPE_KEY_SEPARATOR);
  if (parts.length === 3) {
    const [rawBroker, rawLogin, rawSymbol] = parts;
    const brokerId = rawBroker.trim().toLowerCase();
    const accountLogin = rawLogin.trim();
    if (!brokerId || !accountLogin || !rawSymbol.trim()) {
      return null;
    }
    const isGuest =
      brokerId === GUEST_CHART_BROKER_ID || accountLogin === GUEST_CHART_ACCOUNT_LOGIN;
    return {
      brokerId: isGuest ? GUEST_CHART_BROKER_ID : brokerId,
      accountLogin: isGuest ? GUEST_CHART_ACCOUNT_LOGIN : accountLogin,
      symbol: getChartDrawingBucketKey(rawSymbol),
      isGuest,
      isLegacyUnscoped: false,
    };
  }

  if (parts.length === 1) {
    return {
      brokerId: GUEST_CHART_BROKER_ID,
      accountLogin: GUEST_CHART_ACCOUNT_LOGIN,
      symbol: getChartDrawingBucketKey(trimmed),
      isGuest: true,
      isLegacyUnscoped: true,
    };
  }

  return null;
}

function sanitizeIndicatorParams(value: unknown): Record<string, string | number | boolean> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const result: Record<string, string | number | boolean> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const trimmedKey = key.trim();
    if (!trimmedKey) {
      continue;
    }
    if (typeof entry === 'string') {
      result[trimmedKey] = entry;
    } else if (typeof entry === 'number' && Number.isFinite(entry)) {
      result[trimmedKey] = entry;
    } else if (typeof entry === 'boolean') {
      result[trimmedKey] = entry;
    }
  }
  return result;
}

function sanitizeIndicatorColors(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }

  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || typeof entry !== 'string') {
      continue;
    }
    const trimmedColor = entry.trim();
    if (trimmedColor.length > 0) {
      result[trimmedKey] = trimmedColor;
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function sanitizeIndicatorLevelLineStyle(value: unknown): DrawingLineStyle | undefined {
  return value === 'solid' || value === 'dashed' || value === 'dotted' ? value : undefined;
}

function sanitizeIndicatorLevels(value: unknown): PersistedChartIndicator['levels'] {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const result: NonNullable<PersistedChartIndicator['levels']> = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.value !== 'number' || !Number.isFinite(record.value)) {
      continue;
    }
    const style = sanitizeIndicatorLevelLineStyle(record.style);
    result.push({
      value: record.value,
      ...(typeof record.color === 'string' && record.color.trim().length > 0
        ? { color: record.color.trim() }
        : {}),
      ...(typeof record.label === 'string' && record.label.trim().length > 0
        ? { label: record.label.trim() }
        : {}),
      ...(style ? { style } : {}),
      ...(typeof record.lineWidth === 'number' && Number.isFinite(record.lineWidth) && record.lineWidth > 0
        ? { lineWidth: record.lineWidth }
        : {}),
    });
  }
  return result.length > 0 ? result : undefined;
}

export function sanitizePersistedChartIndicator(
  value: unknown,
  index = 0,
): PersistedChartIndicator | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const candidate = value as Record<string, unknown>;
  const indicatorId = typeof candidate.indicatorId === 'string' && candidate.indicatorId.trim().length > 0
    ? candidate.indicatorId.trim()
    : typeof candidate.type === 'string' && candidate.type.trim().length > 0
      ? candidate.type.trim()
      : '';
  if (!indicatorId) {
    return null;
  }

  const id = typeof candidate.id === 'string' && candidate.id.trim().length > 0
    ? candidate.id.trim()
    : `${indicatorId}_${index + 1}`;
  const symbol = typeof candidate.symbol === 'string' && candidate.symbol.trim().length > 0
    ? candidate.symbol.trim()
    : undefined;
  const timeframe = typeof candidate.timeframe === 'string' && candidate.timeframe.trim().length > 0
    ? candidate.timeframe.trim()
    : undefined;
  const paneId = typeof candidate.paneId === 'string' && candidate.paneId.trim().length > 0
    ? candidate.paneId.trim()
    : undefined;
  const chartWindowPaneId = typeof candidate.chartWindowPaneId === 'string' && candidate.chartWindowPaneId.trim().length > 0
    ? candidate.chartWindowPaneId.trim()
    : undefined;
  const label = typeof candidate.label === 'string' && candidate.label.trim().length > 0
    ? candidate.label.trim()
    : undefined;
  const colors = sanitizeIndicatorColors(candidate.colors);
  const levels = sanitizeIndicatorLevels(candidate.levels);

  return {
    id,
    indicatorId,
    ...(symbol ? { symbol } : {}),
    ...(timeframe ? { timeframe } : {}),
    ...(paneId ? { paneId } : {}),
    ...(chartWindowPaneId ? { chartWindowPaneId } : {}),
    ...(label ? { label } : {}),
    visible: typeof candidate.visible === 'boolean' ? candidate.visible : true,
    params: sanitizeIndicatorParams(candidate.params),
    ...(colors ? { colors } : {}),
    ...(levels ? { levels } : {}),
    ...(typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
      ? { createdAt: candidate.createdAt }
      : {}),
    ...(typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
      ? { updatedAt: candidate.updatedAt }
      : {}),
  };
}

export function sanitizePersistedChartIndicators(value: unknown): PersistedChartIndicator[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item, index) => sanitizePersistedChartIndicator(item, index))
    .filter((item): item is PersistedChartIndicator => item !== null);
}

/**
 * Normalizes a persisted per-bucket map into canonical `${brokerId.toLowerCase()}::${accountLogin}::${symbol}`
 * keys while migrating any legacy unscoped symbol keys at most once without leaking across accounts.
 */
export function migrateLegacyScopedRecords<T>(
  rawValue: unknown,
  activeTenant: Partial<ChartPersistenceTenant> | null | undefined,
  sanitizeItems: (value: unknown) => T[],
): {
  recordsByScopedKey: Record<string, T[]>;
  migratedLegacyKeys: boolean;
} {
  const rawRecord =
    rawValue && typeof rawValue === 'object' && !Array.isArray(rawValue)
      ? (rawValue as Record<string, unknown>)
      : {};
  const normalizedActiveTenant = normalizeChartPersistenceTenant(activeTenant);
  const activeScopePrefix = getChartTenantScopePrefix(normalizedActiveTenant);
  const recordsByScopedKey: Record<string, T[]> = {};
  const legacyEntries: Array<{ symbol: string; items: T[] }> = [];
  const authenticatedScopePrefixes = new Set<string>();
  let migratedLegacyKeys = false;

  for (const [rawKey, rawItems] of Object.entries(rawRecord)) {
    const parsedKey = parseScopedChartBucketKey(rawKey);
    if (!parsedKey) {
      migratedLegacyKeys = true;
      continue;
    }

    const items = sanitizeItems(rawItems);
    if (parsedKey.isLegacyUnscoped) {
      migratedLegacyKeys = true;
      if (items.length > 0) {
        legacyEntries.push({ symbol: parsedKey.symbol, items });
      }
      continue;
    }

    const canonicalKey = buildScopedChartBucketKey(
      { brokerId: parsedKey.brokerId, accountLogin: parsedKey.accountLogin },
      parsedKey.symbol,
    );
    if (canonicalKey !== rawKey) {
      migratedLegacyKeys = true;
    }
    if (!parsedKey.isGuest) {
      authenticatedScopePrefixes.add(
        getChartTenantScopePrefix({
          brokerId: parsedKey.brokerId,
          accountLogin: parsedKey.accountLogin,
        }),
      );
    }

    // Preserve explicit scoped entries (deduplicating normalized equivalent keys deterministically).
    const existing = recordsByScopedKey[canonicalKey];
    if (!existing) {
      recordsByScopedKey[canonicalKey] = items;
    } else if (items.length > 0) {
      recordsByScopedKey[canonicalKey] = items;
    }
  }

  // Only claim unscoped legacy entries for the active authenticated tenant when no OTHER
  // authenticated tenant has already claimed scoped storage; otherwise quarantine to guest so
  // legacy keys never leak into a second account.
  const hasOtherAuthenticatedTenant = Array.from(authenticatedScopePrefixes).some(
    (prefix) => prefix !== activeScopePrefix,
  );
  const migrationTargetTenant: ChartPersistenceTenant =
    hasOtherAuthenticatedTenant || isGuestChartPersistenceTenant(normalizedActiveTenant)
      ? {
          brokerId: GUEST_CHART_BROKER_ID,
          accountLogin: GUEST_CHART_ACCOUNT_LOGIN,
        }
      : normalizedActiveTenant;

  for (const entry of legacyEntries) {
    const scopedKey = buildScopedChartBucketKey(migrationTargetTenant, entry.symbol);
    if (!Object.prototype.hasOwnProperty.call(recordsByScopedKey, scopedKey)) {
      recordsByScopedKey[scopedKey] = entry.items;
    }
  }

  return {
    recordsByScopedKey,
    migratedLegacyKeys,
  };
}

/** Projects a multi-tenant scoped map down to symbol-keyed buckets strictly for `tenant`. */
export function projectTenantRecordsBySymbol<T>(
  recordsByScopedKey: Readonly<Record<string, T[]>>,
  tenant: Partial<ChartPersistenceTenant> | null | undefined,
): Record<string, T[]> {
  const targetPrefix = getChartTenantScopePrefix(tenant);
  const projected: Record<string, T[]> = {};

  for (const [rawKey, items] of Object.entries(recordsByScopedKey)) {
    const parsedKey = parseScopedChartBucketKey(rawKey);
    if (!parsedKey || parsedKey.isLegacyUnscoped) {
      continue;
    }

    const entryPrefix = getChartTenantScopePrefix({
      brokerId: parsedKey.brokerId,
      accountLogin: parsedKey.accountLogin,
    });
    if (entryPrefix !== targetPrefix) {
      continue;
    }

    projected[parsedKey.symbol] = items;
  }

  return projected;
}

/** Updates only `tenant`'s buckets inside a multi-tenant scoped map while preserving all other tenants. */
export function mergeTenantSymbolRecordsIntoScopedMap<T>(
  recordsByScopedKey: Readonly<Record<string, T[]>>,
  tenant: Partial<ChartPersistenceTenant> | null | undefined,
  symbolRecords: Readonly<Record<string, T[]>>,
): Record<string, T[]> {
  const targetPrefix = getChartTenantScopePrefix(tenant);
  const nextScoped: Record<string, T[]> = {};

  for (const [rawKey, items] of Object.entries(recordsByScopedKey)) {
    const parsedKey = parseScopedChartBucketKey(rawKey);
    if (!parsedKey || parsedKey.isLegacyUnscoped) {
      continue;
    }

    const entryPrefix = getChartTenantScopePrefix({
      brokerId: parsedKey.brokerId,
      accountLogin: parsedKey.accountLogin,
    });
    if (entryPrefix === targetPrefix) {
      continue;
    }

    const canonicalOtherKey = buildScopedChartBucketKey(
      { brokerId: parsedKey.brokerId, accountLogin: parsedKey.accountLogin },
      parsedKey.symbol,
    );
    nextScoped[canonicalOtherKey] = items;
  }

  for (const [symbol, items] of Object.entries(symbolRecords)) {
    const scopedKey = buildScopedChartBucketKey(tenant, symbol);
    nextScoped[scopedKey] = items;
  }

  return nextScoped;
}

// The app's standard symbol key maker, used by getChartDrawingBucketKey above. (Imports are loaded
// before the file runs, so placing it at the end still works.)
import { normalizeSymbol } from '../../domain/symbols';
