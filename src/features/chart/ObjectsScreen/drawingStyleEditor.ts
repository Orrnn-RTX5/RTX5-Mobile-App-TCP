// =============================================================================
// FILE: drawingStyleEditor.ts
//
// What this file does:
// The logic behind the "Style" editor on the Objects screen, where the user changes how one
// drawing looks: colour, line width, line type (solid, dashed, dotted), opacity (how see-through
// it is) and, for some tools, whether the line extends to the left, right or both sides.
//
// Saved drawings have grown many style field names over time (color, lineColor, borderColor...),
// and different tools use different ones. This file reads the current look from whichever field is
// set, and when the user changes something it writes the new value into all of those fields, so
// every tool picks it up.
//
// Main pieces, in order:
// 1. Types and the choices offered in the editor (colours, line types, extend modes).
// 2. Default colour per tool, and which tools support the editor and the extend option.
// 3. Small number cleaners (width 1-8, opacity 0.1-1).
// 4. getDrawingStyleEditorValues: reads the current look of a drawing for the editor.
// 5. applyDrawingStylePatch: returns a copy of the drawing with the user's changes applied.
//
// Used by ObjectsScreen.
// =============================================================================

// Types of saved drawings and their styles.
import type {
  ChartDrawingKind,
  PersistedChartDrawing,
  PersistedDrawingStyle,
  PersistedTextLevelLineStyle,
} from '../drawingPersistence';

/**
 * How a line is drawn.
 */
export type DrawingStyleLineStyle = 'solid' | 'dashed' | 'dotted';

/**
 * Whether the line continues past its end points: not at all, to the left, right or both ways.
 */
export type DrawingStyleExtendMode = 'none' | 'left' | 'right' | 'both';

/**
 * The current look of a drawing as the editor shows it, and whether it can extend.
 */
export type DrawingStyleEditorValues = {
  color: string;
  width: number;
  lineStyle: DrawingStyleLineStyle;
  opacity: number;
  extendMode: DrawingStyleExtendMode;
  supportsExtendMode: boolean;
};

/**
 * One or more changes the user made in the editor (only the changed fields are present).
 */
export type DrawingStylePatch = Partial<{
  color: string;
  width: number;
  lineStyle: DrawingStyleLineStyle;
  opacity: number;
  extendMode: DrawingStyleExtendMode;
}>;

// The colour circles offered in the editor.
export const DRAWING_STYLE_COLOR_SWATCHES = [
  '#2962FF',
  '#14B8A6',
  '#F59E0B',
  '#EF4444',
  '#8B5CF6',
  '#EC4899',
  '#64748B',
  '#FFFFFF',
  '#111827',
] as const;

// Choices for the line type buttons.
export const DRAWING_STYLE_LINE_STYLE_OPTIONS: Array<{ label: string; value: DrawingStyleLineStyle }> = [
  { label: 'Solid', value: 'solid' },
  { label: 'Dashed', value: 'dashed' },
  { label: 'Dotted', value: 'dotted' },
];

// Choices for the extend buttons.
export const DRAWING_STYLE_EXTEND_MODE_OPTIONS: Array<{ label: string; value: DrawingStyleExtendMode }> = [
  { label: 'None', value: 'none' },
  { label: 'Left', value: 'left' },
  { label: 'Right', value: 'right' },
  { label: 'Both', value: 'both' },
];

// Colour used when a drawing has no colour saved, per tool.
const DEFAULT_COLOR_BY_KIND: Record<ChartDrawingKind, string> = {
  trendline: '#2962FF',
  arrow: '#F97316',
  horizontalLine: '#14B8A6',
  horizontalRay: '#0EA5E9',
  verticalLine: '#6366F1',
  ray: '#0891B2',
  extendedLine: '#7C3AED',
  fib: '#D97706',
  fibExtension: '#F59E0B',
  rectangle: '#64748B',
  ellipse: '#8B5CF6',
  freehand: '#EC4899',
  brush: '#3B82F6',
  text: '#1D4ED8',
  textLevel: '#2962FF',
  patterns: '#A855F7',
  parallelChannel: '#14B8A6',
  prediction: '#10B981',
  shortPosition: '#F43F5E',
  pitchfork: '#8B5CF6',
  gannFan: '#EAB308',
  regressionChannel: '#0EA5E9',
  elliottWave: '#6366F1',
  xabcd: '#DB2777',
  smiley: '#D97706',
  measure: '#94A3B8',
};

// Tools that can use the style editor (today: all tools).
const STYLE_EDITOR_KINDS = new Set<ChartDrawingKind>([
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
]);

// Tools that offer the left/right/both extend option.
const EXTEND_MODE_KINDS = new Set<ChartDrawingKind>([
  'trendline',
  'extendedLine',
  'fib',
  'fibExtension',
  'brush',
  'parallelChannel',
  'textLevel',
]);

/**
 * True when this tool can use the style editor.
 */
export const drawingSupportsStyleEditor = (kind: ChartDrawingKind) =>
  STYLE_EDITOR_KINDS.has(kind);

/**
 * True when this tool offers the extend option.
 */
export const drawingSupportsExtendMode = (kind: ChartDrawingKind) =>
  EXTEND_MODE_KINDS.has(kind);

// Extend setting when nothing is saved: an extended line goes both ways, a parallel channel goes
// right, all others do not extend.
const getDefaultExtendMode = (kind: ChartDrawingKind): DrawingStyleExtendMode => {
  if (kind === 'extendedLine') {
    return 'both';
  }

  if (kind === 'parallelChannel') {
    return 'right';
  }

  return 'none';
};

// Keeps a number between a minimum and a maximum.
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

// Line width as a whole number from 1 to 8 (fallback when missing).
const normalizeWidth = (value: unknown, fallback = 2) =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(Math.round(value), 1, 8)
    : fallback;

// Opacity from 0.1 (almost see-through) to 1 (solid). Never fully invisible.
const normalizeOpacity = (value: unknown, fallback = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, 0.1, 1)
    : fallback;

// Dashed or dotted when saved so; anything else counts as solid.
const normalizeLineStyle = (value: unknown): DrawingStyleLineStyle =>
  value === 'dashed' || value === 'dotted' ? value : 'solid';

// A valid extend value, or the fallback.
const normalizeExtendMode = (value: unknown, fallback: DrawingStyleExtendMode): DrawingStyleExtendMode =>
  value === 'none' || value === 'left' || value === 'right' || value === 'both'
    ? value
    : fallback;

// The drawing's colour: the first colour field that is set (the text level line first), else the
// tool's default colour.
const getStyleColor = (
  drawing: PersistedChartDrawing,
  style: PersistedDrawingStyle,
  levelLine?: PersistedTextLevelLineStyle,
) =>
  levelLine?.lineColor ||
  style.color ||
  style.lineColor ||
  style.borderColor ||
  style.anchorLineColor ||
  style.midlineColor ||
  style.textColor ||
  DEFAULT_COLOR_BY_KIND[drawing.kind];

// The drawing's line width from the first width field that is set, else 2.
const getStyleWidth = (
  style: PersistedDrawingStyle,
  levelLine?: PersistedTextLevelLineStyle,
) =>
  normalizeWidth(
    levelLine?.lineWidth ??
    style.width ??
    style.lineWidth ??
    style.borderWidth ??
    style.anchorLineWidth,
    2,
  );

// The drawing's opacity, else fully solid.
const getStyleOpacity = (
  style: PersistedDrawingStyle,
  levelLine?: PersistedTextLevelLineStyle,
) =>
  normalizeOpacity(levelLine?.opacity ?? style.opacity, 1);

// Turns "#RRGGBB" or "#RGB" into an "rgba(...)" colour with the given transparency. Other colour
// texts are returned unchanged.
const colorWithAlpha = (color: string, alpha: number) => {
  const match = color.trim().match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) {
    return color;
  }

  // Short form: each digit is doubled. Then read red, green and blue.
  const raw = match[1].length === 3
    ? match[1].split('').map((part) => part + part).join('')
    : match[1];

  const red = Number.parseInt(raw.slice(0, 2), 16);
  const green = Number.parseInt(raw.slice(2, 4), 16);
  const blue = Number.parseInt(raw.slice(4, 6), 16);

  return `rgba(${red}, ${green}, ${blue}, ${clamp(alpha, 0, 1).toFixed(2)})`;
};

/**
 * Reads the current look of a drawing for the style editor. Text levels keep their line look in a
 * separate "level line" part, so that part is read first for them.
 */
export function getDrawingStyleEditorValues(
  drawing: PersistedChartDrawing,
): DrawingStyleEditorValues {
  const style = drawing.style ?? {};

  // Only text levels use the level line part.
  const levelLine = drawing.kind === 'textLevel' ? drawing.levelLine : undefined;
  const supportsExtendMode = drawingSupportsExtendMode(drawing.kind);

  // Text levels extend to the right by default; other tools use their own default.
  const extendMode = drawing.kind === 'textLevel'
    ? normalizeExtendMode(levelLine?.extendMode, 'right')
    : normalizeExtendMode(drawing.extendMode, getDefaultExtendMode(drawing.kind));

  return {
    color: getStyleColor(drawing, style, levelLine),
    width: getStyleWidth(style, levelLine),

    // Line type from the first field that is set.
    lineStyle: normalizeLineStyle(levelLine?.lineStyle ?? style.lineStyle ?? style.borderStyle ?? style.anchorLineStyle),
    opacity: getStyleOpacity(style, levelLine),
    extendMode,
    supportsExtendMode,
  };
}

// Writes a new colour into every colour field, so all tools show it.
function applyColorToStyle(
  drawing: PersistedChartDrawing,
  style: PersistedDrawingStyle,
  color: string,
  opacity: number,
) {
  style.color = color;
  style.lineColor = color;
  style.borderColor = color;
  style.anchorLineColor = color;
  style.midlineColor = color;

  // Text drawings also change their text colour.
  if (drawing.kind === 'text') {
    style.textColor = color;
  }

  // Tools with a filled area get a see-through fill of the same colour (at most 32% strength), so
  // candles stay visible under it.
  if (drawing.kind === 'brush' || drawing.kind === 'rectangle' || drawing.kind === 'ellipse' || drawing.kind === 'parallelChannel' || drawing.kind === 'fib' || drawing.kind === 'fibExtension' || drawing.kind === 'regressionChannel' || drawing.kind === 'xabcd' || drawing.kind === 'prediction' || drawing.kind === 'shortPosition' || drawing.kind === 'measure') {
    style.fillColor = colorWithAlpha(color, Math.min(opacity, 0.32));
  }
}

// Writes a new width into every width field.
function applyWidthToStyle(style: PersistedDrawingStyle, width: number) {
  style.width = width;
  style.lineWidth = width;
  style.borderWidth = width;
  style.anchorLineWidth = width;
}

// Writes a new line type into every line type field.
function applyLineStyleToStyle(style: PersistedDrawingStyle, lineStyle: DrawingStyleLineStyle) {
  style.lineStyle = lineStyle;
  style.borderStyle = lineStyle;
  style.anchorLineStyle = lineStyle;
  style.midlineStyle = lineStyle;
}

// Builds the new "level line" part for text levels (or drawings that already have one): changed
// values from the edit, else the saved values, else the values the editor showed.
function getNextLevelLine(
  drawing: PersistedChartDrawing,
  values: DrawingStyleEditorValues,
  patch: DrawingStylePatch,
): PersistedTextLevelLineStyle | undefined {
  // This drawing has no level line part.
  if (drawing.kind !== 'textLevel' && !drawing.levelLine) {
    return undefined;
  }

  const current = drawing.levelLine;

  return {
    enabled: current?.enabled ?? true,
    extendMode: patch.extendMode ?? current?.extendMode ?? values.extendMode,
    lineColor: patch.color ?? current?.lineColor ?? values.color,
    lineWidth: patch.width !== undefined ? normalizeWidth(patch.width, values.width) : (current?.lineWidth ?? values.width),
    lineStyle: patch.lineStyle ?? current?.lineStyle ?? values.lineStyle,
    opacity: patch.opacity !== undefined ? normalizeOpacity(patch.opacity, values.opacity) : (current?.opacity ?? values.opacity),
  };
}

/**
 * Returns a copy of the drawing with the user's style changes applied and a new "last changed"
 * time. The original drawing is not changed.
 */
export function applyDrawingStylePatch(
  drawing: PersistedChartDrawing,
  patch: DrawingStylePatch,
  now = Date.now(),
): PersistedChartDrawing {
  // Start from the current look and a copy of the style fields.
  const values = getDrawingStyleEditorValues(drawing);
  const style: PersistedDrawingStyle = { ...(drawing.style ?? {}) };

  // Clean each changed value. Values the user did not change stay undefined.
  const nextColor = typeof patch.color === 'string' && patch.color.trim().length > 0
    ? patch.color.trim()
    : undefined;

  const nextWidth = patch.width !== undefined ? normalizeWidth(patch.width, values.width) : undefined;
  const nextOpacity = patch.opacity !== undefined ? normalizeOpacity(patch.opacity, values.opacity) : undefined;
  const nextLineStyle = patch.lineStyle ? normalizeLineStyle(patch.lineStyle) : undefined;

  // Write each changed value into the style fields.
  if (nextColor) {
    applyColorToStyle(drawing, style, nextColor, nextOpacity ?? values.opacity);
  }

  if (nextWidth !== undefined) {
    applyWidthToStyle(style, nextWidth);
  }

  if (nextLineStyle) {
    applyLineStyleToStyle(style, nextLineStyle);
  }

  // New opacity. Filled tools also get a fill strength of at most 45%.
  if (nextOpacity !== undefined) {
    style.opacity = nextOpacity;
    if (drawing.kind === 'brush' || drawing.kind === 'rectangle' || drawing.kind === 'ellipse' || drawing.kind === 'parallelChannel' || drawing.kind === 'fib' || drawing.kind === 'fibExtension' || drawing.kind === 'regressionChannel' || drawing.kind === 'xabcd' || drawing.kind === 'prediction' || drawing.kind === 'shortPosition' || drawing.kind === 'measure') {
      style.fillOpacity = Math.min(nextOpacity, 0.45);
    }
  }

  // The new drawing with the new style.
  const next: PersistedChartDrawing = {
    ...drawing,
    style,
    updatedAt: now,
  };

  // Text levels also get their level line part updated.
  const nextLevelLine = getNextLevelLine(drawing, values, patch);
  if (nextLevelLine) {
    next.levelLine = nextLevelLine;
  }

  // Save the new extend setting when the tool supports it.
  if (patch.extendMode && drawingSupportsExtendMode(drawing.kind)) {
    next.extendMode = patch.extendMode;
  }

  // Drawings with levels (such as Fibonacci) apply the change to every level too.
  if (drawing.levels && (nextColor || nextWidth !== undefined || nextLineStyle || nextOpacity !== undefined)) {
    next.levels = drawing.levels.map((level) => ({
      ...level,
      lineColor: nextColor ?? level.lineColor,
      lineWidth: nextWidth ?? level.lineWidth,
      lineStyle: nextLineStyle ?? level.lineStyle,
      fillOpacity: nextOpacity !== undefined ? Math.min(nextOpacity, 0.45) : level.fillOpacity,
    }));
  }

  return next;
}
