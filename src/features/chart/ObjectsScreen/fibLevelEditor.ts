// =============================================================================
// FILE: fibLevelEditor.ts
//
// What this file does:
// The logic behind the Fibonacci level editor on the Objects screen.
//
// A Fibonacci retracement drawing shows horizontal lines at set fractions of a price move (0,
// 0.236, 0.382, 0.5, 0.618, 0.786, 1). A Fibonacci extension shows levels beyond the move (1.272,
// 1.618, 2.618...). Traders use these levels to guess where price may turn. Each line is a
// "level". The editor lets the user change a level's value, label, colour, line look, and whether
// it shows its price and percent; and add, remove or reset levels.
//
// Main pieces, in order:
// 1. The default levels and the suggested values for new levels, for both drawing kinds.
// 2. Small cleaners (line width 1-5, level value -10 to 10) and level id and colour helpers.
// 3. makeDefaultLevel / normalizeFibLevel: build a complete, clean level.
// 4. getFibLevelEditorLevels: the levels for the editor list, sorted by value.
// 5. applyFibLevelPatch, addFibLevel, removeFibLevel, resetFibLevels: changes, each returning a
//    new copy of the drawing.
// 6. parseFibLevelValue, formatFibLevelValue, formatFibLevelPercent: text in and out.
//
// Used by ObjectsScreen.
// =============================================================================

// Types of saved drawings and their levels, and the line type from the style editor.
import type {
  ChartDrawingKind,
  PersistedChartDrawing,
  PersistedFibLevel,
} from '../drawingPersistence';
import type { DrawingStyleLineStyle } from './drawingStyleEditor';

// The two Fibonacci drawing kinds: retracement and extension.
type FibDrawingKind = Extract<ChartDrawingKind, 'fib' | 'fibExtension'>;

/**
 * A change to one level (only changed fields are present).
 */
export type FibLevelPatch = Partial<{
  color: string;
  label: string;
  lineStyle: DrawingStyleLineStyle;
  lineWidth: number;
  showPercent: boolean;
  showPrice: boolean;
  value: number;
  visible: boolean;
}>;

// Default retracement levels: value, label and colour. 0 and 1 are blue, the others grey.
const FIB_RETRACEMENT_DEFAULT_VALUES: Array<[number, string, string]> = [
  [0, '0', '#2962FF'],
  [0.236, '0.236', '#64748B'],
  [0.382, '0.382', '#64748B'],
  [0.5, '0.5', '#64748B'],
  [0.618, '0.618', '#64748B'],
  [0.786, '0.786', '#64748B'],
  [1, '1', '#2962FF'],
];

// Default extension levels. The key ones (0, 1.618, 2.618) are orange.
const FIB_EXTENSION_DEFAULT_VALUES: Array<[number, string, string]> = [
  [0, '0', '#F59E0B'],
  [0.618, '0.618', '#64748B'],
  [1, '1', '#64748B'],
  [1.272, '1.272', '#64748B'],
  [1.414, '1.414', '#64748B'],
  [1.618, '1.618', '#F59E0B'],
  [2, '2', '#64748B'],
  [2.618, '2.618', '#F59E0B'],
];

// Values offered, in order, when the user taps "add level" (the first one not used yet).
const FIB_RETRACEMENT_SUGGESTED_VALUES = [0.65, 0.886, 1.272, 1.414, 1.618, 2, 2.618];
const FIB_EXTENSION_SUGGESTED_VALUES = [0.236, 0.382, 0.5, 0.786, 3.618, 4.236];

// True for Fibonacci retracement and extension drawings.
const isFibDrawingKind = (kind: ChartDrawingKind): kind is FibDrawingKind =>
  kind === 'fib' || kind === 'fibExtension';

/**
 * True when the drawing can use the level editor.
 */
export const drawingSupportsFibLevelEditor = (kind: ChartDrawingKind) =>
  isFibDrawingKind(kind);

// Keeps a number between a minimum and a maximum.
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));

// Dashed or dotted when saved so; anything else counts as solid.
const normalizeLineStyle = (value: unknown): DrawingStyleLineStyle =>
  value === 'dashed' || value === 'dotted' ? value : 'solid';

// Line width from 1 to 5 with at most 2 decimals.
const normalizeLineWidth = (value: unknown, fallback = 1) =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(Number(value.toFixed(2)), 1, 5)
    : fallback;

// Level value between -10 and 10.
const normalizeLevelValue = (value: unknown, fallback = 0) =>
  typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, -10, 10)
    : fallback;

// A value written so it can be part of an id: "0.618" becomes "0_618", "-0.5" becomes "neg_0_5".
const formatLevelIdValue = (value: number) =>
  formatFibLevelValue(value).replace('-', 'neg_').replace(/\./g, '_');

// Level id such as "fib_0_618" or "fib_ext_1_618".
const buildLevelId = (kind: FibDrawingKind, value: number) =>
  `${kind === 'fibExtension' ? 'fib_ext' : 'fib'}_${formatLevelIdValue(value)}`;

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

// Builds a new level with default looks: shown, solid line, a very light fill, and showing both
// price and percent. The main levels (0, 1, 1.618, 2.618) get a slightly thicker line.
const makeDefaultLevel = (
  kind: FibDrawingKind,
  value: number,
  label = formatFibLevelValue(value),
  color = kind === 'fibExtension' ? '#F59E0B' : '#64748B',
): PersistedFibLevel => {
  const major = value === 0 || value === 1 || value === 1.618 || value === 2.618;

  // The new level. Its fill is the line colour at 8% strength.
  return {
    id: buildLevelId(kind, value),
    value,
    visible: true,
    label,
    color,
    lineColor: color,
    lineWidth: major ? 1.4 : 1,
    lineStyle: 'solid',
    fillColor: colorWithAlpha(color, 0.08),
    fillOpacity: 0.1,
    showPrice: true,
    showPercent: true,
  };
};

// The full default level list for a drawing kind.
const getDefaultFibLevels = (kind: FibDrawingKind): PersistedFibLevel[] => {
  const source = kind === 'fibExtension'
    ? FIB_EXTENSION_DEFAULT_VALUES
    : FIB_RETRACEMENT_DEFAULT_VALUES;

  return source.map(([value, label, color]) => makeDefaultLevel(kind, value, label, color));
};

// The suggested values for new levels for a drawing kind.
const getSuggestedValues = (kind: FibDrawingKind) =>
  kind === 'fibExtension' ? FIB_EXTENSION_SUGGESTED_VALUES : FIB_RETRACEMENT_SUGGESTED_VALUES;

// Makes one saved level complete and clean. Missing fields are taken from the default level at the
// same position in the list (or a default 0 level).
function normalizeFibLevel(kind: FibDrawingKind, level: Partial<PersistedFibLevel> | undefined, index: number) {
  const fallback = getDefaultFibLevels(kind)[index] ?? makeDefaultLevel(kind, 0);
  const value = normalizeLevelValue(level?.value, fallback.value);

  // Colour: the saved line colour, else the saved colour, else the default.
  const color = typeof level?.lineColor === 'string'
    ? level.lineColor
    : (typeof level?.color === 'string' ? level.color : fallback.lineColor ?? fallback.color ?? '#64748B');

  return {
    ...fallback,

    // Keep the saved id; build one from the value when missing.
    id: typeof level?.id === 'string' && level.id.trim().length > 0 ? level.id.trim() : buildLevelId(kind, value),
    value,
    visible: level?.visible !== false,

    // Label: the saved text, else the value as text.
    label: typeof level?.label === 'string' && level.label.trim().length > 0
      ? level.label.trim()
      : formatFibLevelValue(value),
    color,
    lineColor: color,
    lineWidth: normalizeLineWidth(level?.lineWidth, fallback.lineWidth),
    lineStyle: normalizeLineStyle(level?.lineStyle ?? fallback.lineStyle),
    fillColor: typeof level?.fillColor === 'string' ? level.fillColor : colorWithAlpha(color, 0.08),

    // Fill strength at most 60%. Price and percent show unless saved as hidden.
    fillOpacity: typeof level?.fillOpacity === 'number' && Number.isFinite(level.fillOpacity)
      ? clamp(level.fillOpacity, 0, 0.6)
      : fallback.fillOpacity,
    showPrice: level?.showPrice !== false,
    showPercent: level?.showPercent !== false,
  };
}

// A copy of the levels sorted from smallest to largest value.
const sortedLevels = (levels: PersistedFibLevel[]) =>
  [...levels].sort((first, second) => first.value - second.value);

// The clean, sorted levels of a Fibonacci drawing. A drawing with no saved levels gets the
// defaults. Other drawings get an empty list.
function getNormalizedLevels(drawing: PersistedChartDrawing) {
  if (!isFibDrawingKind(drawing.kind)) {
    return [];
  }

  const source = drawing.levels && drawing.levels.length > 0
    ? drawing.levels
    : getDefaultFibLevels(drawing.kind);

  const seenIds = new Set<string>();
  const normalized = source.map((level, index) => {
    const item = normalizeFibLevel(drawing.kind as FibDrawingKind, level, index);
    let uniqueId = item.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${item.id}_${suffix}`;
      suffix += 1;
    }
    seenIds.add(uniqueId);
    return uniqueId === item.id ? item : { ...item, id: uniqueId };
  });

  return sortedLevels(normalized);
}

/**
 * The levels for the editor list, or an empty list when no drawing is chosen.
 */
export function getFibLevelEditorLevels(drawing: PersistedChartDrawing | null | undefined) {
  return drawing ? getNormalizedLevels(drawing) : [];
}

/**
 * Changes one level and returns a new copy of the drawing with the levels sorted again (a value
 * change can move the level in the list).
 */
export function applyFibLevelPatch(
  drawing: PersistedChartDrawing,
  levelId: string,
  patch: FibLevelPatch,
  now = Date.now(),
): PersistedChartDrawing {
  // Not a Fibonacci drawing: leave it unchanged.
  if (!isFibDrawingKind(drawing.kind)) {
    return drawing;
  }

  const levels = getNormalizedLevels(drawing).map((level) => {
    // Only the chosen level changes.
    if (level.id !== levelId) {
      return level;
    }

    // Clean the new colour and value; keep the old ones when not changed.
    const nextColor = typeof patch.color === 'string' && patch.color.trim().length > 0
      ? patch.color.trim()
      : undefined;

    const nextValue = patch.value !== undefined ? normalizeLevelValue(patch.value, level.value) : level.value;
    const color = nextColor ?? level.lineColor ?? level.color ?? '#64748B';

    return {
      ...level,
      value: nextValue,

      // Label: the new text (max 24 characters). When only the value changed, the label follows
      // the new value. Otherwise the old label stays.
      label: typeof patch.label === 'string' && patch.label.trim().length > 0
        ? patch.label.trim().slice(0, 24)
        : (patch.value !== undefined ? formatFibLevelValue(nextValue) : level.label),
      visible: patch.visible ?? level.visible,
      color,
      lineColor: color,
      lineWidth: patch.lineWidth !== undefined ? normalizeLineWidth(patch.lineWidth, level.lineWidth) : level.lineWidth,
      lineStyle: patch.lineStyle ? normalizeLineStyle(patch.lineStyle) : level.lineStyle,

      // A new colour also gives a matching very light fill.
      fillColor: nextColor ? colorWithAlpha(nextColor, 0.08) : level.fillColor,
      showPrice: patch.showPrice ?? level.showPrice,
      showPercent: patch.showPercent ?? level.showPercent,
    };
  });

  return {
    ...drawing,
    levels: sortedLevels(levels),
    updatedAt: now,
  };
}

/**
 * Adds one level: the first suggested value not used yet. When all are used, a value 0.1 above the
 * highest level (at most 10).
 */
export function addFibLevel(drawing: PersistedChartDrawing, now = Date.now()) {
  if (!isFibDrawingKind(drawing.kind)) {
    return drawing;
  }

  const levels = getNormalizedLevels(drawing);

  // Values already used (rounded so tiny decimal noise does not matter).
  const existingValues = new Set(levels.map((level) => Number(level.value.toFixed(6))));
  const suggested = getSuggestedValues(drawing.kind).find((value) => !existingValues.has(Number(value.toFixed(6))));
  const value = suggested ?? Math.min(10, Math.max(0, levels[levels.length - 1]?.value ?? 0) + 0.1);
  const nextLevel = makeDefaultLevel(drawing.kind, value);

  // Make sure the new id is unique by adding a number when needed.
  const existingIds = new Set(levels.map((level) => level.id));
  let candidateId = nextLevel.id;
  let suffix = 2;
  while (existingIds.has(candidateId)) {
    candidateId = `${nextLevel.id}_${suffix}`;
    suffix += 1;
  }

  // New copy with the new level in sorted place.
  return {
    ...drawing,
    levels: sortedLevels([...levels, { ...nextLevel, id: candidateId }]),
    updatedAt: now,
  };
}

/**
 * Removes one level. The last remaining level cannot be removed.
 */
export function removeFibLevel(
  drawing: PersistedChartDrawing,
  levelId: string,
  now = Date.now(),
) {
  if (!isFibDrawingKind(drawing.kind)) {
    return drawing;
  }

  const levels = getNormalizedLevels(drawing);

  // Only one level left: keep it.
  if (levels.length <= 1) {
    return drawing;
  }

  return {
    ...drawing,
    levels: levels.filter((level) => level.id !== levelId),
    updatedAt: now,
  };
}

/**
 * Puts back the default levels for this drawing kind.
 */
export function resetFibLevels(drawing: PersistedChartDrawing, now = Date.now()) {
  if (!isFibDrawingKind(drawing.kind)) {
    return drawing;
  }

  return {
    ...drawing,
    levels: getDefaultFibLevels(drawing.kind),
    updatedAt: now,
  };
}

/**
 * Reads a level value typed by the user. Null when it is not a number; otherwise kept between -10
 * and 10.
 */
export function parseFibLevelValue(value: string) {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? clamp(parsed, -10, 10) : null;
}

/**
 * A level value as short text without extra zeros, for example "0.618" or "2".
 */
export function formatFibLevelValue(value: number) {
  if (!Number.isFinite(value)) {
    return '0';
  }

  return Number(value.toFixed(6))
    .toString()
    .replace(/\.0+$/g, '')
    .replace(/(\.\d*?)0+$/g, '$1');
}

/**
 * A level value as a percent, for example 0.618 becomes "61.8%".
 */
export function formatFibLevelPercent(value: number) {
  if (!Number.isFinite(value)) {
    return '0%';
  }

  return `${Number((value * 100).toFixed(3)).toString()}%`;
}
