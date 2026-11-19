// =============================================================================
// FILE: indicatorEditState.ts
//
// A small shared store for the indicator the user is editing right now. An indicator is a
// calculated line on the chart, such as a moving average or RSI. When the user adds or edits one,
// the app opens a settings screen, and from there sub-screens for the line style and for "levels"
// (fixed horizontal lines such as 30 and 70 on RSI). All these screens read and write this one
// store, so going back and forth keeps the values, like the MT5 (MetaTrader 5) indicator dialog.
// The store is made with Zustand (a small state library). It is not saved to disk. Main pieces, in
// order:
// - types for a level and for the "Visualization" options
// - the store's shape and default values
// - useIndicatorEditState: the store with its actions (start, clear, change values, change line
//   styles, add / change / remove levels, change visualization)
// Used by IndicatorConfigScreen, ConfigBody, IndicatorLineStyleScreen and IndicatorLevelScreen.
// =============================================================================

/**
 * Indicator Edit State
 *
 * Ephemeral store holding the indicator currently being edited. Sub-screens
 * (line style, level) read and write through this store so the main config
 * screen stays in sync across navigations — mirroring MT5's flow.
 */

// Zustand's store maker, and the indicator types from the indicator list.
import { create } from 'zustand';
import {
  IndicatorMeta,
  IndicatorStyleLine,
  LineStyle,
} from './indicatorRegistry';

/**
 * One level line: its id, the value where it is drawn, color, width, line style and a short
 * description.
 */
export type IndicatorLevel = {
  id: string;
  value: number;
  color: string;
  width: number;
  style: LineStyle;
  description: string;
};

/**
 * The "Visualization" options: show values in the data window, show on all timeframes, and an
 * optional fixed minimum and maximum for the indicator's own scale.
 */
export type IndicatorVisualization = {
  showInDataWindow: boolean;
  allTimeframes: boolean;
  fixedMinEnabled: boolean;
  fixedMin: number;
  fixedMaxEnabled: boolean;
  fixedMax: number;
};

// What the store holds: the indicator being edited (meta), its input values, its line styles, its
// levels and its visualization options.
type State = {
  meta: IndicatorMeta | null;
  values: Record<string, number | string | boolean>;
  styleLines: IndicatorStyleLine[];
  levels: IndicatorLevel[];
  visualization: IndicatorVisualization;

  // The actions screens can call to change the store.
  initialize: (meta: IndicatorMeta) => void;
  clear: () => void;

  setValue: (key: string, value: number | string | boolean) => void;
  updateLine: (key: string, patch: Partial<IndicatorStyleLine>) => void;

  addLevel: () => string;
  updateLevel: (id: string, patch: Partial<IndicatorLevel>) => void;
  removeLevel: (id: string) => void;

  setVisualization: (patch: Partial<IndicatorVisualization>) => void;
};

// Default visualization: shown everywhere, no fixed scale, range 0 to 100 if one is turned on.
const DEFAULT_VIZ: IndicatorVisualization = {
  showInDataWindow: true,
  allTimeframes: true,
  fixedMinEnabled: false,
  fixedMin: 0,
  fixedMaxEnabled: false,
  fixedMax: 100,
};

// Makes a unique id for each new level from a counter and the current time.
let levelIdCounter = 0;
const nextLevelId = () => `lvl-${++levelIdCounter}-${Date.now()}`;

/**
 * The edit store. Screens use it as a hook; a screen redraws when the part it reads changes.
 */
export const useIndicatorEditState = create<State>((set) => ({
  // Start empty: no indicator is being edited.
  meta: null,
  values: {},
  styleLines: [],
  levels: [],
  visualization: { ...DEFAULT_VIZ },

  // Starts editing an indicator: fill in its default input values, its default levels and a copy
  // of its default line styles.
  initialize: (meta) => {
    // Each input (for example "Period") starts at its default value.
    const values: Record<string, number | string | boolean> = {};
    for (const p of meta.parameters) {
      values[p.key] = p.default;
    }

    // Each default level becomes a gray, thin, dotted line with no description.
    const levels: IndicatorLevel[] = (meta.defaultLevels ?? []).map((v) => ({
      id: nextLevelId(),
      value: v,
      color: '#808080',
      width: 1,
      style: 'dotted',
      description: '',
    }));

    // Replace the whole store with the new indicator's data.
    set({
      meta,
      values,
      styleLines: meta.styles.map((l) => ({ ...l })),
      levels,
      visualization: { ...DEFAULT_VIZ },
    });
  },

  // Forget the indicator (for example after the user taps Done on the settings screen).
  clear: () =>
    set({
      meta: null,
      values: {},
      styleLines: [],
      levels: [],
      visualization: { ...DEFAULT_VIZ },
    }),

  // Changes one input value, keeping the others.
  setValue: (key, value) =>
    set((s) => ({ values: { ...s.values, [key]: value } })),

  // Changes some style fields of one line (color, width...), found by its key.
  updateLine: (key, patch) =>
    set((s) => ({
      styleLines: s.styleLines.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    })),

  // Adds a new level at value 0 with the default look and returns its id, so the screen can open
  // it.
  addLevel: () => {
    const id = nextLevelId();
    set((s) => ({
      levels: [
        ...s.levels,
        { id, value: 0, color: '#808080', width: 1, style: 'dotted', description: '' },
      ],
    }));

    return id;
  },

  // Changes some fields of one level, found by its id.
  updateLevel: (id, patch) =>
    set((s) => ({
      levels: s.levels.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    })),

  // Deletes one level.
  removeLevel: (id) =>
    set((s) => ({ levels: s.levels.filter((l) => l.id !== id) })),

  // Changes some visualization options, keeping the others.
  setVisualization: (patch) =>
    set((s) => ({ visualization: { ...s.visualization, ...patch } })),
}));
