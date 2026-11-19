// =============================================================================
// FILE: xabcdRatioEditor.ts
//
// What this file does:
// The logic behind the XABCD ratio editor on the Objects screen.
//
// An XABCD (harmonic) drawing has five points X, A, B, C and D joined by lines (legs). On the
// chart, three legs show a ratio: how long one leg is compared with the leg before it (AB/XA,
// BC/AB, CD/BC). For each of these the user can set a target ratio; the chart then shows "measured
// / target" and marks when the measured ratio matches the target. The user can also hide a ratio
// label, or pick a famous pattern (Gartley, Bat, Butterfly, Crab) that fills in all three targets
// at once.
//
// Main pieces, in order:
// 1. Types, the three legs and the four pattern presets.
// 2. Cleaners that keep a target between 0.01 and 10 and always give 3 ratio entries.
// 3. getXabcdRatioEditorRatios, getActiveXabcdPresetId: data for the editor screen.
// 4. applyXabcdRatioPatch, applyXabcdRatioPreset, resetXabcdRatios: changes, each returning a new
//    copy of the drawing.
// 5. parseXabcdTargetValue, formatXabcdTargetValue: text in and out for the text boxes.
//
// Used by ObjectsScreen.
// =============================================================================

// Types of saved drawings and their ratio settings.
import type {
  ChartDrawingKind,
  PersistedChartDrawing,
  PersistedXabcdRatio,
} from '../drawingPersistence';

/**
 * A change to one ratio: a new target (null removes it) and/or shown/hidden.
 */
export type XabcdRatioPatch = Partial<{
  target: number | null;
  visible: boolean;
}>;

/**
 * The ids of the pattern presets.
 */
export type XabcdPresetId = 'gartley' | 'bat' | 'butterfly' | 'crab';

/**
 * One pattern preset: id, name, description and the three target ratios.
 */
export type XabcdPreset = {
  id: XabcdPresetId;
  label: string;
  description: string;
  targets: number[];
};

/**
 * One ratio row in the editor: id, title (for example "AB / XA") and description.
 */
export type XabcdRatioLeg = {
  id: string;
  title: string;
  description: string;
};

// There are always three ratios.
export const XABCD_RATIO_COUNT = 3;

// Allowed target range, and how close a target must be to a preset value to count as equal.
const XABCD_TARGET_MIN = 0.01;
const XABCD_TARGET_MAX = 10;
const XABCD_PRESET_EPSILON = 0.0005;

// The three ratio rows, in order.
export const XABCD_RATIO_LEGS: XabcdRatioLeg[] = [
  { id: 'ratio_ab', title: 'AB / XA', description: 'Retracement at B' },
  { id: 'ratio_bc', title: 'BC / AB', description: 'Retracement at C' },
  { id: 'ratio_cd', title: 'CD / BC', description: 'Projection at D' },
];

// Well-known harmonic patterns and their target ratios for B, C and D.
export const XABCD_PRESETS: XabcdPreset[] = [
  {
    id: 'gartley',
    label: 'Gartley',
    description: 'B 0.618 | C 0.618 | D 1.272',
    targets: [0.618, 0.618, 1.272],
  },
  {
    id: 'bat',
    label: 'Bat',
    description: 'B 0.5 | C 0.618 | D 1.618',
    targets: [0.5, 0.618, 1.618],
  },
  {
    id: 'butterfly',
    label: 'Butterfly',
    description: 'B 0.786 | C 0.618 | D 1.618',
    targets: [0.786, 0.618, 1.618],
  },
  {
    id: 'crab',
    label: 'Crab',
    description: 'B 0.618 | C 0.618 | D 2.618',
    targets: [0.618, 0.618, 2.618],
  },
];

/**
 * True only for XABCD drawings.
 */
export const drawingSupportsXabcdRatioEditor = (kind: ChartDrawingKind) =>
  kind === 'xabcd';

// Keeps a target between 0.01 and 10, rounded to 3 decimals.
const clampTarget = (value: number) =>
  Number(Math.max(XABCD_TARGET_MIN, Math.min(XABCD_TARGET_MAX, value)).toFixed(3));

// Cleans one saved ratio: id by position, target only when it is a number above zero (else none),
// and shown unless it was saved as hidden.
function normalizeXabcdRatio(
  ratio: Partial<PersistedXabcdRatio> | undefined,
  index: number,
): PersistedXabcdRatio {
  return {
    // Leg order is the identity, so ids are always positional.
    id: XABCD_RATIO_LEGS[index]?.id ?? `ratio_${index + 1}`,
    target: typeof ratio?.target === 'number' && Number.isFinite(ratio.target) && ratio.target > 0
      ? clampTarget(ratio.target)
      : null,
    visible: ratio?.visible !== false,
  };
}

// Returns exactly 3 clean ratios for an XABCD drawing (missing ones get no target). Other drawings
// get an empty list.
function getNormalizedRatios(drawing: PersistedChartDrawing): PersistedXabcdRatio[] {
  if (!drawingSupportsXabcdRatioEditor(drawing.kind)) {
    return [];
  }

  const source = drawing.ratios ?? [];

  return Array.from({ length: XABCD_RATIO_COUNT }, (_, index) =>
    normalizeXabcdRatio(source[index], index));
}

/**
 * The 3 ratios for the editor list, or an empty list when no drawing is chosen.
 */
export function getXabcdRatioEditorRatios(drawing: PersistedChartDrawing | null | undefined) {
  return drawing ? getNormalizedRatios(drawing) : [];
}

/**
 * Which preset matches the current targets (all shown, all set, each within a tiny margin), so the
 * editor can highlight it. Null when none matches.
 */
export function getActiveXabcdPresetId(
  ratios: PersistedXabcdRatio[],
): XabcdPresetId | null {
  const preset = XABCD_PRESETS.find((candidate) =>
    candidate.targets.length === ratios.length &&
    ratios.every((ratio, index) =>
      ratio.visible &&
      ratio.target !== null &&
      Math.abs(ratio.target - candidate.targets[index]) <= XABCD_PRESET_EPSILON));

  return preset?.id ?? null;
}

/**
 * Changes the target and/or visibility of one ratio and returns a new copy of the drawing.
 */
export function applyXabcdRatioPatch(
  drawing: PersistedChartDrawing,
  ratioId: string,
  patch: XabcdRatioPatch,
  now = Date.now(),
): PersistedChartDrawing {
  // Not an XABCD drawing: leave it unchanged.
  if (!drawingSupportsXabcdRatioEditor(drawing.kind)) {
    return drawing;
  }

  // Change only the chosen ratio. A null target removes it; a number is kept in range.
  const ratios = getNormalizedRatios(drawing).map((ratio) => {
    if (ratio.id !== ratioId) {
      return ratio;
    }

    return {
      ...ratio,
      target: patch.target !== undefined
        ? (patch.target === null ? null : clampTarget(patch.target))
        : ratio.target,
      visible: patch.visible ?? ratio.visible,
    };
  });

  // New copy with the new ratios and a new "last changed" time.
  return {
    ...drawing,
    ratios,
    updatedAt: now,
  };
}

/**
 * Sets all three targets from a preset and shows all ratio labels.
 */
export function applyXabcdRatioPreset(
  drawing: PersistedChartDrawing,
  presetId: XabcdPresetId,
  now = Date.now(),
): PersistedChartDrawing {
  if (!drawingSupportsXabcdRatioEditor(drawing.kind)) {
    return drawing;
  }

  // Unknown preset id: leave the drawing unchanged.
  const preset = XABCD_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) {
    return drawing;
  }

  // New copy with the preset targets.
  return {
    ...drawing,
    ratios: Array.from({ length: XABCD_RATIO_COUNT }, (_, index) => ({
      id: XABCD_RATIO_LEGS[index]?.id ?? `ratio_${index + 1}`,
      target: clampTarget(preset.targets[index] ?? 1),
      visible: true,
    })),
    updatedAt: now,
  };
}

/**
 * Removes all ratio settings, so the drawing shows only the measured ratios again.
 */
export function resetXabcdRatios(drawing: PersistedChartDrawing, now = Date.now()) {
  if (!drawingSupportsXabcdRatioEditor(drawing.kind)) {
    return drawing;
  }

  return {
    ...drawing,
    ratios: undefined,
    updatedAt: now,
  };
}

/**
 * Reads a target typed by the user. Null when it is not a number above zero; otherwise kept in
 * range.
 */
export function parseXabcdTargetValue(value: string): number | null {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? clampTarget(parsed) : null;
}

/**
 * A target as short text without extra zeros, for example "1.272". Empty text for no target.
 */
export function formatXabcdTargetValue(value: number | null) {
  if (value === null || !Number.isFinite(value)) {
    return '';
  }

  return Number(value.toFixed(3))
    .toString()
    .replace(/\.0+$/g, '')
    .replace(/(\.\d*?)0+$/g, '$1');
}
