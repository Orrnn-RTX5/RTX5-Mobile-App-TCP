// ============================================================================
// FILE: src/state/userPreferences/chartDrawingHydration.ts
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Merges asynchronously loaded per-symbol chart drawing records (`stored`)
//   from the dedicated `rtx5-chart-drawing-records-v1` AsyncStorage key into
//   the live `useUserPreferences` state in a single atomic publication, and
//   flips `hasHydrated: true`.
//     - Compares each symbol bucket in `current.chartDrawingRecordsBySymbol`
//       against the `beforeRead` snapshot captured before the disk read began.
//     - Any symbol bucket modified or cleared by the user while the disk read
//       was in flight is preserved (`current` wins over `stored`).
//     - Unchanged buckets are populated from `stored` without re-sanitizing or
//       writing back to disk.
//     - If `stored` is empty/missing, any legacy drawings already migrated from
//       the main preferences blob remain intact.
//
// WHAT THIS DOES IN THE UI:
//   - Restores all saved trendlines, horizontal lines, Fibonacci retracements,
//     and other drawing overlays onto the Chart canvas (`chartDrawingRecordsBySymbol`)
//     and populates the active symbol's drawing labels (`chartDrawings`) for
//     the Chart Objects list screen, while marking `hasHydrated: true` so
//     startup gates know user preferences are ready.
// ============================================================================

// Helpers to normalize a symbol into its drawing-bucket key and extract human-readable labels from drawings.
import {
  getChartDrawingBucketKey,
  getChartDrawingLabels,
  type PersistedChartDrawingsBySymbol,
} from '../../features/chart/drawingPersistence';

// Subset of `UserPreferencesState` read and updated during chart-drawing hydration.
type DrawingPreferences = {
  // Currently selected chart symbol (e.g. `'GBPUSD'`).
  chartSymbol: string;

  // UI list of drawing label strings for the currently active `chartSymbol`.
  chartDrawings: string[];

  // Map of normalized symbol bucket keys to their persisted drawing arrays.
  chartDrawingRecordsBySymbol: PersistedChartDrawingsBySymbol;
};

/** Restore sanitized disk buckets in one publication without writing them back. */
export function completeChartDrawingHydration(
  // Latest live store state at the moment the asynchronous disk read resolves.
  current: DrawingPreferences,

  // Snapshot of `chartDrawingRecordsBySymbol` captured right before the disk read started.
  beforeRead: PersistedChartDrawingsBySymbol,

  // Sanitized drawing records read from the dedicated `rtx5-chart-drawing-records-v1` storage key.
  stored: PersistedChartDrawingsBySymbol,
): Pick<DrawingPreferences, 'chartDrawingRecordsBySymbol' | 'chartDrawings'> & { hasHydrated: true } {
  // Start by referencing the current in-memory drawing map (copy-on-write if any bucket changes).
  let records = current.chartDrawingRecordsBySymbol;

  // Preserve the legacy preference fallback when the separate drawing file is
  // absent/invalid/empty, matching the existing restore behavior.
  if (Object.values(stored).some(drawings => drawings.length > 0)) {
    // Iterate over every symbol bucket restored from the dedicated drawing storage key.
    for (const [bucket, drawings] of Object.entries(stored)) {
      // If a bucket was edited/cleared during the asynchronous read, the newer
      // runtime value owns it. Other unchanged buckets can still be restored.
      if (current.chartDrawingRecordsBySymbol[bucket] !== beforeRead[bucket]) continue;

      // Lazily shallow-clone `records` on the first bucket we actually update so `current` is never mutated in place.
      if (records === current.chartDrawingRecordsBySymbol) records = { ...records };

      // Assign the already-sanitized drawing array for this symbol bucket.
      records[bucket] = drawings;
    }
  }

  // Resolve the normalized bucket key for whichever `chartSymbol` is currently selected in the UI.
  const activeBucket = getChartDrawingBucketKey(current.chartSymbol);

  // Publish the merged drawing map, the active symbol's drawing labels, and `hasHydrated: true` in one state update.
  return {
    chartDrawingRecordsBySymbol: records,

    // Recompute `chartDrawings` labels only if the active symbol's bucket changed during hydration.
    chartDrawings: records[activeBucket] === current.chartDrawingRecordsBySymbol[activeBucket]
      ? current.chartDrawings
      : getChartDrawingLabels(records[activeBucket] ?? []),
    hasHydrated: true,
  };
}
