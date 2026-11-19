// =============================================================================
// FILE: ChartFixedHorizontalGridOverlay.tsx
//
// Dashed horizontal grid lines drawn over the chart area, like in MetaTrader 5 (MT5). The lines
// stay fixed on the screen: when the user moves the price scale up or down, the lines do not move.
// (Vertical time lines are drawn inside the chart WebView instead, because they must move with the
// candles.) The component spreads a fixed number of lines evenly over the plot area and draws them
// with SVG (vector drawing). It ignores touches, so the chart below still gets them. The native
// Chart screen imports the plot area type from here.
// =============================================================================

// Imports: React, SVG drawing, and the shared grid settings (line count, dash pattern, line
// width).
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';
import {
  CHART_GRID_DASH_PATTERN,
  CHART_GRID_HORIZONTAL_LINE_COUNT,
  CHART_GRID_STROKE_WIDTH,
} from '../ChartScreen.constants';

/**
 * Where the price plot is on the screen: left and top edge, width and height, in points.
 */
export type FixedHorizontalGridPlotArea = {
  left: number;
  top: number;
  width: number;
  height: number;
};

// Props: line color, optional dash pattern and line count, the plot area, and on / off.
type ChartFixedHorizontalGridOverlayProps = {
  color: string;
  dashPattern?: string;
  lineCount?: number;
  plotArea: FixedHorizontalGridPlotArea | null;
  visible: boolean;
};

// How many lines to draw when the caller does not say.
const DEFAULT_LINE_COUNT = CHART_GRID_HORIZONTAL_LINE_COUNT;

/**
 * Draws evenly spaced dashed horizontal lines over the chart plot area. Draws nothing when turned
 * off or when the plot area is not known yet.
 */
export function ChartFixedHorizontalGridOverlay({
  color,
  dashPattern = CHART_GRID_DASH_PATTERN,
  lineCount = DEFAULT_LINE_COUNT,
  plotArea,
  visible,
}: ChartFixedHorizontalGridOverlayProps) {
  // Work out the height of each line. Only recalculated when the count, area or on / off changes.
  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  const horizontalLines = useMemo(() => {
    // No lines when the grid is off, the chart has not been measured yet, or no lines are wanted.
    if (!visible || !plotArea || plotArea.width <= 0 || plotArea.height <= 0 || lineCount <= 0) {
      return [];
    }

    const safeCount = Math.max(1, lineCount);

    // Place the lines at equal steps between the top and bottom edge (not on the edges
    // themselves).
    return Array.from({ length: safeCount }, (_, index) => {
      const progress = (index + 1) / (safeCount + 1);

      // Round to half a point so thin lines look sharp on the screen.
      const y = Math.round((plotArea.top + plotArea.height * progress) * 2) / 2;

      return {
        key: `fixed-grid-horizontal-${index}`,
        y,
      };
    });
  }, [lineCount, plotArea, visible]);

  // Nothing to draw.
  if (!horizontalLines.length || !plotArea) {
    return null;
  }

  // A see-through layer over the whole chart that lets touches pass through, with one SVG dashed
  // line per grid line from the left to the right edge of the plot.
  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Svg width="100%" height="100%">
        {horizontalLines.map((line) => (
          // MT5 keeps horizontal price guides fixed on screen while the price
          // scale pans underneath them; vertical time guides are drawn in the
          // WebView so they can move with the candles during left/right scroll.
          <Line
            key={line.key}
            x1={plotArea.left}
            y1={line.y}
            x2={plotArea.left + plotArea.width}
            y2={line.y}
            stroke={color}
            strokeWidth={CHART_GRID_STROKE_WIDTH}
            strokeDasharray={dashPattern}
            strokeLinecap="round"
          />
        ))}
      </Svg>
    </View>
  );
}

// The layer covers its parent fully.
const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
  },
});
