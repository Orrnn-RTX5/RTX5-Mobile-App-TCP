// =============================================================================
// FILE: auxiliaryChartPaneLayout.ts
//
// Size rules for the second chart window (the "auxiliary pane") when the Chart screen is split.
// From the real width and height of the pane, it decides if the pane is "compact" (narrow) or
// "short" (low), and then picks the header height, trade row height, lot box width, how many
// candles to keep and how often to redraw candles. Used by AuxiliaryChartPane. This file has no
// screen of its own; it only does math.
// =============================================================================

import type { ChartWindowLayout } from '../chartWindowState';

/**
 * Width and height of a pane, in screen points.
 */
export type AuxiliaryChartPaneBounds = Readonly<{
  width: number;
  height: number;
}>;

/**
 * The chosen sizes for a pane: narrow or not, low or not, and the sizes that follow from that.
 */
export type AuxiliaryChartPaneDensity = Readonly<{
  compact: boolean;
  short: boolean;
  headerHeight: number;
  tradeRowHeight: number;
  lotSlotWidth: number;
  maxCandles: number;
  candleCommitIntervalMs: number;
}>;

// Turns a size into a whole positive number. Missing or broken sizes become 0 ("not known yet").
const toSafeDimension = (value: number | undefined): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;

// Picks the pane sizes from its width, height and layout (see the note below).
/**
 * Resolve a stable pane density from its real bounds. Layout is included so a
 * caller may provide only the total split area before child measurements land.
 */
export function resolveAuxiliaryChartPaneDensity(
  bounds: Partial<AuxiliaryChartPaneBounds> | null | undefined,
  layout: ChartWindowLayout = 'horizontal',
): AuxiliaryChartPaneDensity {
  // Clean up the measured width and height first.
  const width = toSafeDimension(bounds?.width);
  const height = toSafeDimension(bounds?.height);

  // Narrow when thinner than 320 points. Before the width is known, guess from the layout:
  // side-by-side windows are narrow.
  const compact = width > 0 ? width < 320 : layout === 'vertical';

  // Low when the height is known and under 220 points.
  const short = height > 0 && height < 220;

  // Return the sizes as a frozen (read-only) object.
  return Object.freeze({
    compact,
    short,

    // Compact side-by-side panes mirror the main chart's intentionally terse
    // ticker row. Full-width panes reserve all three metadata rows.
    headerHeight: compact ? (short ? 22 : 26) : 58,
    tradeRowHeight: short ? 36 : 40,

    // Narrow panes get a small lot box, wide panes the same box as the main chart.
    // Full-width panes reuse the existing Chart trade strip proportions.
    lotSlotWidth: compact ? 82 : 172,

    // Small panes keep fewer candles to save memory and drawing time.
    maxCandles: compact || short ? 180 : 320,

    // Two visible panes share the JS thread. A 32 ms candle commit still looks
    // live while preventing both WebViews from repainting every burst tick.
    candleCommitIntervalMs: 32,
  });
}
