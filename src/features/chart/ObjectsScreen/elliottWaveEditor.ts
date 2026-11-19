// =============================================================================
// FILE: elliottWaveEditor.ts
//
// What this file does:
// The logic behind the Elliott wave editor on the Objects screen.
//
// An Elliott wave drawing has 6 points (pivots): a starting point and the ends of waves 1 to 5.
// Each point shows a small label such as "1", "2"... or "I", "II"... The editor lets the user
// change each label, hide a label, or pick a ready-made label set (a preset).
//
// Main pieces, in order:
// 1. Types and the presets (Impulse 1-5, I-V, i-v, Triangle A-E, Combo W-Z).
// 2. Helpers that make every saved wave list complete and clean (always 6 entries).
// 3. getElliottWaveEditorWaves, describeElliottWavePivot, getActiveElliottWavePresetId: data for
//    the editor screen.
// 4. applyElliottWavePatch, applyElliottWavePreset, resetElliottWaves: changes, each returning a
//    new copy of the drawing.
//
// Used by ObjectsScreen.
// =============================================================================

// Types of saved drawings and their wave labels.
import type {
  ChartDrawingKind,
  PersistedChartDrawing,
  PersistedElliottWave,
} from '../drawingPersistence';

/**
 * A change to one wave label: new text and/or shown/hidden.
 */
export type ElliottWavePatch = Partial<{
  label: string;
  visible: boolean;
}>;

/**
 * The ids of the ready-made label sets.
 */
export type ElliottWavePresetId =
  | 'impulse'
  | 'impulseMajor'
  | 'impulseMinute'
  | 'triangle'
  | 'combo';

/**
 * One ready-made label set: id, name, description and the 6 labels.
 */
export type ElliottWavePreset = {
  id: ElliottWavePresetId;
  label: string;
  description: string;
  labels: string[];
};

// An Elliott wave drawing always has 6 points.
export const ELLIOTT_WAVE_POINT_COUNT = 6;

// Longest allowed label text.
const ELLIOTT_WAVE_LABEL_MAX_LENGTH = 12;

// The ready-made label sets. The first point (the start) has no label in all of them. "Degree" is
// the size of the wave (cycle, minor, minute); each uses its own numbering style.
export const ELLIOTT_WAVE_PRESETS: ElliottWavePreset[] = [
  {
    id: 'impulse',
    label: 'Impulse 1-5',
    description: 'Minor degree impulse (1 2 3 4 5)',
    labels: ['', '1', '2', '3', '4', '5'],
  },
  {
    id: 'impulseMajor',
    label: 'Impulse I-V',
    description: 'Cycle degree impulse (I II III IV V)',
    labels: ['', 'I', 'II', 'III', 'IV', 'V'],
  },
  {
    id: 'impulseMinute',
    label: 'Impulse i-v',
    description: 'Minute degree impulse (i ii iii iv v)',
    labels: ['', 'i', 'ii', 'iii', 'iv', 'v'],
  },
  {
    id: 'triangle',
    label: 'Triangle A-E',
    description: 'Corrective triangle (A B C D E)',
    labels: ['', 'A', 'B', 'C', 'D', 'E'],
  },
  {
    id: 'combo',
    label: 'Combo W-Z',
    description: 'Double/triple combination (W X Y X Z)',
    labels: ['', 'W', 'X', 'Y', 'X', 'Z'],
  },
];

// The default labels are 1 to 5.
const DEFAULT_ELLIOTT_WAVE_PRESET = ELLIOTT_WAVE_PRESETS[0];

/**
 * True only for Elliott wave drawings.
 */
export const drawingSupportsElliottWaveEditor = (kind: ChartDrawingKind) =>
  kind === 'elliottWave';

// Id of a point from its position: "wave_1" for the start, up to "wave_6".
const buildWaveId = (index: number) => `wave_${index + 1}`;

// Trims spaces and cuts the label to 12 characters.
const sanitizeWaveLabel = (value: string) =>
  value.trim().slice(0, ELLIOTT_WAVE_LABEL_MAX_LENGTH).trim();

// A point with the default label, shown.
const makeDefaultWave = (index: number): PersistedElliottWave => ({
  id: buildWaveId(index),
  label: DEFAULT_ELLIOTT_WAVE_PRESET.labels[index] ?? '',
  visible: true,
});

// Cleans one saved point: id by position, label cleaned (default label when none was saved), and
// shown unless it was saved as hidden.
function normalizeElliottWave(
  wave: Partial<PersistedElliottWave> | undefined,
  index: number,
): PersistedElliottWave {
  const fallback = makeDefaultWave(index);

  return {
    // Pivot order is the identity, so ids are always positional.
    id: fallback.id,
    label: typeof wave?.label === 'string' ? sanitizeWaveLabel(wave.label) : fallback.label,
    visible: wave?.visible !== false,
  };
}

// Returns exactly 6 clean points for an Elliott wave drawing (missing ones get defaults). Other
// drawings get an empty list.
function getNormalizedWaves(drawing: PersistedChartDrawing): PersistedElliottWave[] {
  if (!drawingSupportsElliottWaveEditor(drawing.kind)) {
    return [];
  }

  const source = drawing.waves ?? [];

  return Array.from({ length: ELLIOTT_WAVE_POINT_COUNT }, (_, index) =>
    normalizeElliottWave(source[index], index));
}

/**
 * The 6 points for the editor list, or an empty list when no drawing is chosen.
 */
export function getElliottWaveEditorWaves(drawing: PersistedChartDrawing | null | undefined) {
  return drawing ? getNormalizedWaves(drawing) : [];
}

/**
 * Row title for a point: "Origin pivot" for the start, "Wave 1 pivot" and so on for the others.
 */
export function describeElliottWavePivot(index: number) {
  return index === 0 ? 'Origin pivot' : `Wave ${index} pivot`;
}

/**
 * Which preset matches the current labels exactly (all shown), so the editor can highlight it.
 * Null when the user changed labels by hand.
 */
export function getActiveElliottWavePresetId(
  waves: PersistedElliottWave[],
): ElliottWavePresetId | null {
  const preset = ELLIOTT_WAVE_PRESETS.find((candidate) =>
    candidate.labels.length === waves.length &&
    waves.every((wave, index) => wave.visible && wave.label === candidate.labels[index]));

  return preset?.id ?? null;
}

/**
 * Changes the label text and/or visibility of one point and returns a new copy of the drawing.
 */
export function applyElliottWavePatch(
  drawing: PersistedChartDrawing,
  waveId: string,
  patch: ElliottWavePatch,
  now = Date.now(),
): PersistedChartDrawing {
  // Not an Elliott wave drawing: leave it unchanged.
  if (!drawingSupportsElliottWaveEditor(drawing.kind)) {
    return drawing;
  }

  // Change only the chosen point; the others stay as they are.
  const waves = getNormalizedWaves(drawing).map((wave) => {
    if (wave.id !== waveId) {
      return wave;
    }

    return {
      ...wave,
      label: patch.label !== undefined ? sanitizeWaveLabel(patch.label) : wave.label,
      visible: patch.visible ?? wave.visible,
    };
  });

  // New copy with the new labels and a new "last changed" time.
  return {
    ...drawing,
    waves,
    updatedAt: now,
  };
}

/**
 * Replaces all 6 labels with a preset and shows them all.
 */
export function applyElliottWavePreset(
  drawing: PersistedChartDrawing,
  presetId: ElliottWavePresetId,
  now = Date.now(),
): PersistedChartDrawing {
  if (!drawingSupportsElliottWaveEditor(drawing.kind)) {
    return drawing;
  }

  // Unknown preset id: leave the drawing unchanged.
  const preset = ELLIOTT_WAVE_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) {
    return drawing;
  }

  // New copy with the preset labels.
  return {
    ...drawing,
    waves: Array.from({ length: ELLIOTT_WAVE_POINT_COUNT }, (_, index) => ({
      id: buildWaveId(index),
      label: preset.labels[index] ?? '',
      visible: true,
    })),
    updatedAt: now,
  };
}

/**
 * Removes all custom labels, so the drawing goes back to the default 1 to 5 labels.
 */
export function resetElliottWaves(drawing: PersistedChartDrawing, now = Date.now()) {
  if (!drawingSupportsElliottWaveEditor(drawing.kind)) {
    return drawing;
  }

  return {
    ...drawing,
    waves: undefined,
    updatedAt: now,
  };
}
