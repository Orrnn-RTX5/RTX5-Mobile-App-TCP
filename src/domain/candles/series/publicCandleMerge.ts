// =============================================================================
// FILE: src/domain/candles/series/publicCandleMerge.ts
//
// WHAT THIS FILE DOES (in simple words):
// Merges two lists of public demo candles (such as REST history bars and live
// WebSocket candle updates) into one chronologically sorted array capped at
// `limit` bars (default 500). Because public bars carry cumulative volume,
// matching timestamps replace instead of summing volume, closed bars are never
// reopened by an unclosed update, and older `updateTime` snapshots are skipped.
// =============================================================================

import type { LiveCandle } from '../core/candleTypes';

const mergeOptionalMax = (left?: number, right?: number): number | undefined => {
  const hasLeft = typeof left === 'number' && Number.isFinite(left);
  const hasRight = typeof right === 'number' && Number.isFinite(right);
  if (!hasLeft && !hasRight) return undefined;
  return Math.max(hasLeft ? left! : 0, hasRight ? right! : 0);
};

/** REST and live rows contain cumulative volume; replacements must not add it again. */
export function mergePublicBars<T extends LiveCandle>(existing: readonly T[], incoming: readonly T[], limit = 500): T[] {
  const buckets = new Map<number, T>(existing.map(bar => [bar.time, bar]));
  for (const bar of incoming) {
    const previous = buckets.get(bar.time);
    if (previous?.closed === true && bar.closed !== true) continue;
    if (previous?.updateTime && bar.updateTime && previous.updateTime > bar.updateTime && bar.closed !== true) continue;
    if (previous && bar.closed !== true) {
      const mergedTickVolume = mergeOptionalMax(previous.tickVolume, bar.tickVolume);
      const mergedRealVolume = mergeOptionalMax(previous.realVolume, bar.realVolume);
      buckets.set(bar.time, {
        ...previous,
        ...bar,
        volume: Math.max(previous.volume ?? 0, bar.volume ?? 0),
        ...(mergedTickVolume !== undefined ? { tickVolume: mergedTickVolume } : {}),
        ...(mergedRealVolume !== undefined ? { realVolume: mergedRealVolume } : {}),
      });
    } else {
      buckets.set(bar.time, { ...previous, ...bar });
    }
  }

  return [...buckets.values()].sort((a, b) => a.time - b.time).slice(-limit);
}
