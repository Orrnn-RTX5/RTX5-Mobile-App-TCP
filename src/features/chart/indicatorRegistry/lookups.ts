// =============================================================================
// FILE: lookups.ts
//
// Quick lookups in the indicator registry:
// - from an indicator's full name to its id (used by the Indicators list when the user taps a
//   name);
// - from an id to the indicator's description (used by the indicator settings screen);
// - the default value of every setting of an indicator.
// =============================================================================

// The registry table and the indicator description type.
import { INDICATOR_REGISTRY } from './registry';
import type { IndicatorMeta } from './types';

// A table from full name (for example "Moving Average") to id (for example "movingAverage"). Built
// once when the app loads, from every registry entry.
/** Fast lookup: canonical display-name → indicator id. */
export const INDICATOR_ID_BY_NAME: Record<string, string> = Object.values(
  INDICATOR_REGISTRY,
).reduce<Record<string, string>>((acc, meta) => {
  acc[meta.name] = meta.id;
  return acc;
}, {});

/**
 * Returns the indicator with this id, or null when there is no id or the id is unknown.
 */
export function getIndicatorMeta(id: string | undefined): IndicatorMeta | null {
  if (!id) return null;
  return INDICATOR_REGISTRY[id] ?? null;
}

/**
 * Returns every setting's default value, by setting key (for example period 14, applyTo close).
 */
export function buildDefaultValues(meta: IndicatorMeta): Record<string, number | string | boolean> {
  const values: Record<string, number | string | boolean> = {};

  // Take each setting's default.
  for (const p of meta.parameters) {
    values[p.key] = p.default;
  }

  return values;
}
