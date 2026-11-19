// =============================================================================
// FILE: index.ts
//
// Entry point of the indicator registry. Other code imports from here. The registry describes
// every chart indicator the app knows (settings, lines, levels), in the MT5 style. MT5 is the
// MetaTrader 5 trading platform. It is split into: the types, the choice lists (prices, MA kinds,
// line styles, colors), small builders for common settings, the big registry table, and lookups.
// Used by the Indicators list and the indicator settings screens.
// =============================================================================

// All the indicator types.
/**
 * Public entry point for the chart indicator registry.
 *
 * The original `indicatorRegistry.ts` was split for the 500-line ceiling:
 *   - `types.ts`          — type defs (ApplyTo, MaMethod, IndicatorMeta, ...)
 *   - `options.ts`        — APPLY_TO_OPTIONS, MA_METHOD_OPTIONS, LINE_STYLE_OPTIONS, COLOR_PALETTE
 *   - `paramBuilders.ts`  — periodParam, shiftParam, applyToParam, maMethodParam, line
 *   - `registry.ts`       — INDICATOR_REGISTRY (the big metadata table)
 *   - `lookups.ts`        — INDICATOR_ID_BY_NAME, getIndicatorMeta, buildDefaultValues
 */
export type {
  ApplyTo,
  MaMethod,
  LineStyle,
  NumberParam,
  ApplyToParam,
  MaMethodParam,
  SelectParam,
  BooleanParam,
  IndicatorParam,
  IndicatorStyleLine,
  IndicatorMeta,
} from './types';

// Choice lists for "Apply to", "MA method", line styles, and the color palette.
export {
  APPLY_TO_OPTIONS,
  MA_METHOD_OPTIONS,
  LINE_STYLE_OPTIONS,
  COLOR_PALETTE,
} from './options';

// The table of all indicators.
export { INDICATOR_REGISTRY } from './registry';

// Lookups: name to id, id to indicator, and default values.
export {
  INDICATOR_ID_BY_NAME,
  getIndicatorMeta,
  buildDefaultValues,
} from './lookups';
