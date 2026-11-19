// =============================================================================
// FILE: src/features/trade/modifyPositionChartLayout.ts
//
// WHAT THIS FILE DOES (in simple words):
// Calculates clean, non-overlapping vertical pixel positions (`y`) for the
// price markers drawn on the Modify Position chart (`ask`, `bid`, `sl`, `tp`).
//
// HOW IT WORKS:
// When two price levels (for example Bid and Stop Loss) are very close on the
// chart, their labels would overlap and become unreadable. This helper:
// 1. Sorts markers from highest price (top of chart) to lowest price (bottom).
// 2. Groups markers whose prices are effectively equal (`<= sameValueEpsilon`).
// 3. Pushes groups apart in two passes (top-down, then bottom-up) so every
//    distinct price group stays within the chart bounds and keeps at least
//    `minGapPx` pixels of breathing room between labels.
//
// WORDS USED:
// - SL (Stop Loss): Automatic exit price to limit losses on an open trade.
// - TP (Take Profit): Automatic exit price to lock in profit on an open trade.
// - Epsilon (`sameValueEpsilon`): Tiny tolerance used to treat nearly identical
//   floating-point prices as the same price level.
// =============================================================================

// Identifiers for the horizontal price lines drawn on the Modify Position chart.
export type ModifyPositionChartMarkerKey = 'ask' | 'bid' | 'sl' | 'tp';

// Input marker with its underlying market price and its ideal unadjusted pixel Y coordinate.
export type ModifyPositionChartMarker = {
  key: ModifyPositionChartMarkerKey;
  value: number;
  y: number;
};

// Output dictionary mapping each marker key to its final non-overlapping pixel Y coordinate.
export type ModifyPositionChartMarkerYMap = Partial<Record<ModifyPositionChartMarkerKey, number>>;

// Internal cluster of markers that share effectively the same price and therefore share one Y position.
type MarkerGroup = {
  markers: ModifyPositionChartMarker[];
  value: number;
  targetY: number;
  resolvedY: number;
};

// Default minimum vertical pixel spacing between labels and padding away from top/bottom chart edges.
const DEFAULT_MIN_MARKER_GAP_PX = 24;
const DEFAULT_MARKER_EDGE_INSET_PX = 10;

// Restricts a numeric value to stay within the inclusive [min, max] range.
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

// Computes adjusted Y positions for chart price markers so close labels stay readable and inside bounds.
export function resolveModifyPositionMarkerYPositions(
  markers: readonly ModifyPositionChartMarker[],
  options: {
    chartHeight: number;
    sameValueEpsilon: number;
    minGapPx?: number;
    edgeInsetPx?: number;
  },
): ModifyPositionChartMarkerYMap {
  // Drop any marker with non-finite price or Y coordinate; return raw Y if chart height is unusable.
  const finiteMarkers = markers.filter(
    (marker) => Number.isFinite(marker.value) && Number.isFinite(marker.y),
  );

  const chartHeight = options.chartHeight;
  if (!Number.isFinite(chartHeight) || chartHeight <= 0 || finiteMarkers.length === 0) {
    return finiteMarkers.reduce<ModifyPositionChartMarkerYMap>((acc, marker) => {
      acc[marker.key] = marker.y;
      return acc;
    }, {});
  }

  // Establish safe vertical boundaries and sort markers from highest price (top) to lowest price (bottom).
  const edgeInset = Math.max(0, options.edgeInsetPx ?? DEFAULT_MARKER_EDGE_INSET_PX);
  const top = Math.min(edgeInset, chartHeight / 2);
  const bottom = Math.max(top, chartHeight - edgeInset);
  const sameValueEpsilon = Math.max(0, options.sameValueEpsilon);

  // Cluster markers whose prices are within `sameValueEpsilon` so identical levels share one Y coordinate.
  const groups: MarkerGroup[] = [];
  const sortedMarkers = [...finiteMarkers].sort((a, b) => b.value - a.value);

  for (const marker of sortedMarkers) {
    const previousGroup = groups[groups.length - 1];
    if (previousGroup && Math.abs(marker.value - previousGroup.value) <= sameValueEpsilon) {
      previousGroup.markers.push(marker);
      previousGroup.targetY =
        previousGroup.markers.reduce((sum, groupMarker) => sum + groupMarker.y, 0) /
        previousGroup.markers.length;

      continue;
    }

    groups.push({
      markers: [marker],
      value: marker.value,
      targetY: marker.y,
      resolvedY: marker.y,
    });
  }

  // Shrink the required gap proportionally if the chart is too short to fit all groups at full spacing.
  const availableHeight = Math.max(0, bottom - top);
  const requestedGap = Math.max(0, options.minGapPx ?? DEFAULT_MIN_MARKER_GAP_PX);
  const minGap =
    groups.length > 1
      ? Math.min(requestedGap, availableHeight / (groups.length - 1))
      : 0;

  // Pass 1 (top-down): clamp inside the chart and push lower groups down to keep at least `minGap`.
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    group.resolvedY = clamp(group.targetY, top, bottom);
    if (index > 0) {
      group.resolvedY = Math.max(group.resolvedY, groups[index - 1].resolvedY + minGap);
    }
  }

  // Pass 2 (bottom-up): pull overflowing groups back above `bottom` while preserving spacing upward.
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index];
    group.resolvedY = Math.min(group.resolvedY, bottom);
    if (index < groups.length - 1) {
      group.resolvedY = Math.min(group.resolvedY, groups[index + 1].resolvedY - minGap);
    }
  }

  // Final safety clamp: if pass 2 pushed the top group above `top`, pin it and cascade downward again.
  if (groups[0]?.resolvedY < top) {
    groups[0].resolvedY = top;
    for (let index = 1; index < groups.length; index += 1) {
      groups[index].resolvedY = Math.max(groups[index].resolvedY, groups[index - 1].resolvedY + minGap);
    }
  }

  // Flatten grouped Y coordinates back into a lookup map keyed by each marker key.
  return groups.reduce<ModifyPositionChartMarkerYMap>((acc, group) => {
    for (const marker of group.markers) {
      acc[marker.key] = group.resolvedY;
    }

    return acc;
  }, {});
}
