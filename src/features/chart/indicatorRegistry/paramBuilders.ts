// =============================================================================
// FILE: paramBuilders.ts
//
// Small builders for settings and lines that many indicators share, so the registry table stays
// short. Each builder takes the default value and returns a full setting (or line) description.
// =============================================================================

// Types of the settings and lines these builders return.
/** Helpers for the common parameter shapes shared across indicator definitions. */
import type {
  ApplyTo,
  ApplyToParam,
  IndicatorStyleLine,
  LineStyle,
  MaMethod,
  MaMethodParam,
  NumberParam,
} from './types';

/**
 * "Period" setting: how many candles the indicator looks back. 1 to 10000, default 14 unless
 * given.
 */
export const periodParam = (def = 14): NumberParam => ({
  kind: 'number', key: 'period', label: 'Period', default: def, min: 1, max: 10000,
});

/**
 * "Shift" setting: moves the indicator line left or right by this many candles (-1000 to 1000).
 */
export const shiftParam = (def = 0): NumberParam => ({
  kind: 'number', key: 'shift', label: 'Shift', default: def, min: -1000, max: 1000,
});

/**
 * "Apply to" setting: which candle price to use (close unless given).
 */
export const applyToParam = (def: ApplyTo = 'close'): ApplyToParam => ({
  kind: 'applyTo', key: 'applyTo', label: 'Apply to', default: def,
});

/**
 * "MA method" setting: which kind of moving average (simple unless given).
 */
export const maMethodParam = (def: MaMethod = 'simple'): MaMethodParam => ({
  kind: 'maMethod', key: 'maMethod', label: 'MA method', default: def,
});

/**
 * One drawn line: key, name shown, color, width (1 unless given) and style (solid unless given).
 */
export const line = (
  key: string,
  name: string,
  color: string,
  width = 1,
  style: LineStyle = 'solid',
): IndicatorStyleLine => ({ key, name, color, width, style });
