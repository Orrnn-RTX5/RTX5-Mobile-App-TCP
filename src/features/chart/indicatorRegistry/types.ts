// =============================================================================
// FILE: types.ts
//
// Types that describe chart indicators for the indicator settings screen. An indicator is a
// calculated line drawn on or under the chart (Moving Average, RSI, MACD...). Each indicator has:
// settings ("parameters") the user can change, the lines it draws ("styles"), and optional
// horizontal level lines (for example 30 and 70 for RSI). The names and defaults follow MT5 (the
// MetaTrader 5 trading platform). Used by the registry table, the helper files of this folder and
// the indicator settings screens.
// =============================================================================

/**
 * Type definitions for the chart indicator registry.
 *
 * MT5-aligned metadata that the configuration screen uses to render
 * parameter controls and default style lines for each indicator.
 */

/**
 * Which price of each candle the indicator uses: close, open, high, low, median (high+low)/2,
 * typical (high+low+close)/3 or weighted (high+low+close+close)/4.
 */
export type ApplyTo =
  | 'close'
  | 'open'
  | 'high'
  | 'low'
  | 'median'
  | 'typical'
  | 'weighted';

/**
 * Kind of moving average (MA): simple, exponential, smoothed or linear weighted.
 */
export type MaMethod = 'simple' | 'exponential' | 'smoothed' | 'linearWeighted';

/**
 * How a line is drawn: solid, dashed, dotted, dash-dot or dash-dot-dot.
 */
export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'dashdot' | 'dashdotdot';

/**
 * A number setting (for example Period). key is its internal name, label the text shown, default
 * the starting value; min / max limit what the user may enter; step and decimals say how fine it
 * is.
 */
export type NumberParam = {
  kind: 'number';
  key: string;
  label: string;
  default: number;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
};

/**
 * An "Apply to" setting (which candle price to use).
 */
export type ApplyToParam = {
  kind: 'applyTo';
  key: string;
  label: string;
  default: ApplyTo;
};

/**
 * A "MA method" setting (which kind of moving average).
 */
export type MaMethodParam = {
  kind: 'maMethod';
  key: string;
  label: string;
  default: MaMethod;
};

/**
 * A setting with its own list of choices (value + label shown).
 */
export type SelectParam = {
  kind: 'select';
  key: string;
  label: string;
  options: Array<{ value: string; label: string }>;
  default: string;
};

/**
 * A yes/no setting, shown as a switch.
 */
export type BooleanParam = {
  kind: 'boolean';
  key: string;
  label: string;
  default: boolean;
};

/**
 * Any one of the setting kinds above. The "kind" field tells which one it is.
 */
export type IndicatorParam =
  | NumberParam
  | ApplyToParam
  | MaMethodParam
  | SelectParam
  | BooleanParam;

/**
 * One line the indicator draws: internal key, name shown, color, width and line style.
 */
export type IndicatorStyleLine = {
  key: string;
  name: string;
  color: string;
  width: number;
  style: LineStyle;
};

/**
 * Everything about one indicator: id, full name, short name, group (trend, oscillator, volume or
 * Bill Williams), its settings, its lines, its default level values, and whether it supports level
 * lines at all.
 */
export type IndicatorMeta = {
  id: string;
  name: string;
  shortName: string;
  category: 'trend' | 'oscillator' | 'volume' | 'billWilliams';
  parameters: IndicatorParam[];
  styles: IndicatorStyleLine[];
  defaultLevels?: number[];
  levelsEnabled?: boolean;
};
