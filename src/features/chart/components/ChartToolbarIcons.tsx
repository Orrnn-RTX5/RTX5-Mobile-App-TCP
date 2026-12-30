// =============================================================================
// FILE: ChartToolbarIcons.tsx
//
// Small vector icons (SVG) used around the chart. Each icon is a tiny component that takes a color
// (and sometimes a size) and draws lines, circles and shapes in a fixed 24, 28 or 20 unit box. SVG
// = vector drawing, so the icons stay sharp at any size. Groups of icons, in order:
// - Chart header icons: trade clock (show trades / SL-TP), one-click trading lightning, crosshair.
// - Drawing tool icons (28 unit box, 26 points on screen): trend line, horizontal / vertical
//   lines, rays, channels, positions, Fibonacci, brush, shapes, text, measure, magnet, zoom, lock,
//   hide, trash, layers, candles, undo / redo, pitchfork, Gann fan, Elliott wave, XABCD and
//   others. The drawing tool definitions (drawingTools folder) and the Objects list use them.
// - Radial menu icons (20 unit box, 18 points on screen): objects, shapes, pencil, settings, plus,
//   one-click and indicators, used by the round tap menu and the drawing sidebar "+" button.
// SL / TP = stop loss / take profit. Fibonacci = levels traders draw between two prices.
// =============================================================================

/**
 * Chart Feature UI: ChartToolbarIcons
 * 
 * A collection of reusable, scalable SVG vector icons specifically designed
 * for the various drawing tools and indicators in the chart's sidebar toolbar.
 */

import React from 'react';

// SVG drawing parts: Path (free shape), Circle, Rect (box), Line, Polyline (connected lines).
import Svg, { Path, Circle, Rect, Line, Polyline } from 'react-native-svg';

// Default size of icons in the chart header.
export const CHART_HEADER_ICON_SIZE = 22;

// Pencil and menu-dot font glyphs need a smaller size to visually balance
// with the crosshair and clock SVGs in the header.
export const CHART_HEADER_GLYPH_SIZE = 18;

/**
 * Clock icon in the chart header: a ring split in two halves with clock hands. Blue when its
 * feature is on (active).
 */
export const TvTradeClock = React.memo(({
  color = '#0F172A',
  size = CHART_HEADER_ICON_SIZE,
  active = false,
}: {
  color?: string;
  size?: number;
  active?: boolean;
}) => {
  // Use blue when active, otherwise the given color.
  const iconColor = active ? '#2962FF' : color;

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Left half of split trade-clock ring */}
      <Path
        d="M11.35 2.77A9.25 9.25 0 0 0 11.35 21.23L11.35 18.32A6.35 6.35 0 0 1 11.35 5.68Z"
        fill={iconColor}
      />

      {/* Right half of split trade-clock ring */}
      <Path
        d="M12.65 2.77A9.25 9.25 0 0 1 12.65 21.23L12.65 18.32A6.35 6.35 0 0 0 12.65 5.68Z"
        fill={iconColor}
      />

      {/* Center trade-clock hands (12 o'clock to 4:30) */}
      <Path
        d="M12 7.65V12.15L14.4 14.55"
        stroke={iconColor}
        strokeWidth="2.2"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
    </Svg>
  );
});

/**
 * Bar Replay rewind (`<<`) icon in the chart header. Blue when replay is active;
 * displays a small accent indicator dot while playback is running.
 */
export const TvReplay = React.memo(({
  color = '#0F172A',
  size = CHART_HEADER_ICON_SIZE,
  active = false,
  playing = false,
}: {
  color?: string;
  size?: number;
  active?: boolean;
  playing?: boolean;
}) => {
  const iconColor = active ? '#2962FF' : color;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M11.6 6.2L5.2 12L11.6 17.8V6.2Z"
        stroke={iconColor}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? iconColor : 'none'}
      />
      <Path
        d="M18.8 6.2L12.4 12L18.8 17.8V6.2Z"
        stroke={iconColor}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill={active ? iconColor : 'none'}
      />
      {playing ? <Circle cx="19.5" cy="4.5" r="2.6" fill="#22C55E" /> : null}
    </Svg>
  );
});

/**
 * Indicators (`f(x)`) icon in the chart header. Crisp italic `fx` vector matching
 * the stroke weight and visual balance of TvCrosshair, TvTradeClock, TvReplay, and TvOneClick.
 */
export const TvIndicators = React.memo(({
  color = '#0F172A',
  size = CHART_HEADER_ICON_SIZE,
  active = false,
}: {
  color?: string;
  size?: number;
  active?: boolean;
}) => {
  const iconColor = active ? '#2962FF' : color;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Classic italic function stem `f` */}
      <Path
        d="M15.4 5.1C14.3 4.3 12.7 4.4 11.9 5.7C11.1 7.0 10.4 11.3 9.5 16.5C9.0 19.0 7.9 20.0 6.4 19.7"
        stroke={iconColor}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Horizontal crossbar of `f` */}
      <Path
        d="M7.6 11.0H14.2"
        stroke={iconColor}
        strokeWidth="2"
        strokeLinecap="round"
      />
      {/* Crisp `x` subscript beside `f` */}
      <Path
        d="M14.1 13.4L18.5 18.6M18.5 13.4L14.1 18.6"
        stroke={iconColor}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});

/**
 * Lightning icon for one-click trading in the chart header. Blue when one-click trading is on.
 */
export const TvOneClick = React.memo(({
  color,
  size = CHART_HEADER_ICON_SIZE,
  active = false,
}: {
  color: string;
  size?: number;
  active?: boolean;
}) => {
  const iconColor = active ? '#2962FF' : color;

  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* The filled lightning bolt. */}
      <Path
        d="M13.6 2.6L5.6 13.4H11.7L10.4 21.4L18.4 10.6H12.3L13.6 2.6Z"
        fill={iconColor}
        stroke={iconColor}
        strokeWidth="0.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
});

/**
 * Crosshair icon (the cross that shows price and time under the finger).
 */
export const TvCrosshair = React.memo(({ color, size = 26, strokeWidth = 2, active = false }: { color: string; size?: number; strokeWidth?: number; active?: boolean }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    {/* When active: a full cross with small arrow heads on all four ends. */}
    {active ? (
      <Path
        d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

    // When not active: four short lines with a gap and a dot in the middle.
    ) : (
      <>
        <Path
          d="M12 3v5.5M12 15.5V21M3 12h5.5M15.5 12H21"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
        <Circle cx="12" cy="12" r="1" fill={color} />
      </>
    )}
  </Svg>
));

/**
 * Trend line tool: a slanted line with a dot at each end.
 */
export const TvTrendLine = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="7" y1="21" x2="21" y2="7" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="7" cy="21" r="2" fill={color} />
    <Circle cx="21" cy="7" r="2" fill={color} />
  </Svg>
));

/**
 * Horizontal line tool: a flat line with a dot in the middle.
 */
export const TvHorizontalLine = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="5" y1="14" x2="23" y2="14" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="14" cy="14" r="2" fill={color} />
  </Svg>
));

/**
 * Horizontal ray tool: a flat line that starts at a dot and ends with an arrow to the right.
 */
export const TvHorizontalRay = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="7" y1="14" x2="22" y2="14" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M19 11l3 3-3 3" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="7" cy="14" r="2" fill={color} />
  </Svg>
));

/**
 * Vertical line tool: an up-down line with a dot in the middle.
 */
export const TvVerticalLine = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="14" y1="5" x2="14" y2="23" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="14" cy="14" r="2" fill={color} />
  </Svg>
));

/**
 * Ray tool: a slanted line from a dot, with an arrow at the far end.
 */
export const TvRay = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="7" y1="20" x2="20" y2="8" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M18 7.5l3 0.2-0.4 3" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="7" cy="20" r="2" fill={color} />
  </Svg>
));

/**
 * Extended line tool: a slanted line with arrows at both ends and two dots on it.
 */
export const TvExtendedLine = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="5" y1="21" x2="23" y2="7" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M8 18.5L5 21l3.8.3" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M20 9.5L23 7l-3.8-.3" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="11" cy="16.3" r="1.6" fill={color} />
    <Circle cx="17" cy="11.7" r="1.6" fill={color} />
  </Svg>
));

/**
 * Arrow marker tool: a slanted arrow pointing up and right.
 */
export const TvArrowMarker = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="7" y1="21" x2="20" y2="8" stroke={color} strokeWidth="1.7" strokeLinecap="round" />
    <Path d="M15.8 8.3H20v4.2" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <Circle cx="7" cy="21" r="1.8" fill={color} />
  </Svg>
));

/**
 * Parallel channel tool: two parallel slanted lines with a dashed middle line and three dots.
 */
export const TvParallelChannel = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M7 19l11-11" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M10 22l11-11" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M8.5 20.5l11-11" stroke={color} strokeWidth="1" strokeDasharray="2 2" opacity={0.65} />
    <Circle cx="7" cy="19" r="1.7" fill={color} />
    <Circle cx="18" cy="8" r="1.7" fill={color} />
    <Circle cx="10" cy="22" r="1.7" fill={color} />
  </Svg>
));

/**
 * Short position tool: a box split in two with a down arrow (a sell trade plan).
 */
export const TvShortPosition = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="9" y="7" width="10" height="14" rx="1" stroke={color} strokeWidth="1.5" />
    <Line x1="9" y1="14" x2="19" y2="14" stroke={color} strokeWidth="1.5" />
    <Path d="M14 11v6M14 17l-2.2-2.2M14 17l2.2-2.2" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

/**
 * Fibonacci retracement tool: three horizontal levels (top and bottom dashed) joined by a dashed
 * line.
 */
export const TvFib = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="6" y1="8" x2="22" y2="8" stroke={color} strokeWidth="1.5" strokeDasharray="2 2" />
    <Line x1="6" y1="14" x2="22" y2="14" stroke={color} strokeWidth="1.5" />
    <Line x1="6" y1="20" x2="22" y2="20" stroke={color} strokeWidth="1.5" strokeDasharray="2 2" />
    <Circle cx="14" cy="8" r="1.5" fill={color} />
    <Circle cx="14" cy="20" r="1.5" fill={color} />
    <Line x1="14" y1="8" x2="14" y2="20" stroke={color} strokeWidth="1" strokeDasharray="2 2" opacity={0.5} />
  </Svg>
));

/**
 * Fibonacci extension tool: four levels with a dashed slanted line from the top to the bottom.
 */
export const TvFibExtension = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Line x1="6" y1="8" x2="22" y2="8" stroke={color} strokeWidth="1.4" />
    <Line x1="6" y1="13" x2="22" y2="13" stroke={color} strokeWidth="1.4" strokeDasharray="2 2" />
    <Line x1="6" y1="18" x2="22" y2="18" stroke={color} strokeWidth="1.4" strokeDasharray="2 2" />
    <Line x1="6" y1="23" x2="22" y2="23" stroke={color} strokeWidth="1.4" />
    <Path d="M10 8l7 15" stroke={color} strokeWidth="1" strokeDasharray="2 2" opacity={0.55} />
    <Circle cx="10" cy="8" r="1.5" fill={color} />
    <Circle cx="17" cy="23" r="1.5" fill={color} />
  </Svg>
));

/**
 * Paint brush icon, used by the highlight box tool.
 */
export const TvBrush = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M18.5 5.5c1 1 2.5 3.5 1 5l-5.5 5.5c-2 2-5 3.5-7.5 3.5 0-2 1.5-5 3.5-7.5l5.5-5.5c1.5-1.5 4-2 5-1z" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Path d="M12 13l3 3" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * Freehand drawing tool: a wavy line with a small pen tip.
 */
export const TvFreehandBrush = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    {/* The wavy line drawn by the pen. */}
    <Path
      d="M5.5 18.5c2.2-4 4.2-5.4 6-4.2 1.8 1.2 1.4 4.6 4 4.9 2.4.3 4.2-2.1 6.8-7.2"
      stroke={color}
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* The pen body and its tip. */}
    <Path d="M18.6 5.6l3.8 3.8-4.2 4.2-3.8-3.8 4.2-4.2z" stroke={color} strokeWidth="1.4" strokeLinejoin="round" />
    <Path d="M15 10.2l-1.6 4.4 4.4-1.6" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

/**
 * Rectangle tool: a box with a light fill inside and dots on two corners.
 */
export const TvRectangle = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="6" y="8" width="16" height="12" rx="1.5" stroke={color} strokeWidth="1.5" />
    <Rect x="9" y="11" width="10" height="6" rx="0.8" fill={color} opacity={0.14} />
    <Circle cx="6" cy="8" r="1.5" fill={color} />
    <Circle cx="22" cy="20" r="1.5" fill={color} />
  </Svg>
));

/**
 * Ellipse tool: a lightly filled oval with a dot on each side.
 */
export const TvEllipse = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path
      d="M6 14c0-4.1 3.6-7 8-7s8 2.9 8 7-3.6 7-8 7-8-2.9-8-7z"
      stroke={color}
      strokeWidth="1.5"
      fill={color}
      fillOpacity={0.12}
    />
    <Circle cx="6" cy="14" r="1.5" fill={color} />
    <Circle cx="22" cy="14" r="1.5" fill={color} />
  </Svg>
));

/**
 * Patterns tool: a zig-zag line with a dot on every point.
 */
export const TvPatterns = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Polyline points="7,21 11,8 14,18 18,10 21,21" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Circle cx="7" cy="21" r="1.5" fill={color} />
    <Circle cx="11" cy="8" r="1.5" fill={color} />
    <Circle cx="14" cy="18" r="1.5" fill={color} />
    <Circle cx="18" cy="10" r="1.5" fill={color} />
    <Circle cx="21" cy="21" r="1.5" fill={color} />
  </Svg>
));

/**
 * Prediction icon: a box split in two with a short line in the middle. Used by the long position
 * tool (a buy trade plan).
 */
export const TvPrediction = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="9" y="7" width="10" height="14" rx="1" stroke={color} strokeWidth="1.5" />
    <Line x1="9" y1="14" x2="19" y2="14" stroke={color} strokeWidth="1.5" />
    <Path d="M14 11v6" stroke={color} strokeWidth="1.5" />
  </Svg>
));

/**
 * Smiley face icon, used by the sticker tool.
 */
export const TvSmiley = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Circle cx="14" cy="14" r="8" stroke={color} strokeWidth="1.5" />
    <Path d="M10 16.5a4.5 4.5 0 008 0" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="10.5" cy="11.5" r="1" fill={color} />
    <Circle cx="17.5" cy="11.5" r="1" fill={color} />
  </Svg>
));

/**
 * Text tool: a large letter T.
 */
export const TvText = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M6 7h16M14 7v15M11 22h6M6 7v3M22 7v3" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

/**
 * Measure tool: a tilted ruler with tick marks.
 */
export const TvMeasure = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="5" y="8" width="18" height="12" rx="2" transform="rotate(-30 5 8)" stroke={color} strokeWidth="1.5" />
    <Line x1="10" y1="7" x2="11" y2="9" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="14" y1="5" x2="16" y2="8" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="19" y1="2" x2="20" y2="4" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * Magnet mode icon: a U-shaped magnet. In magnet mode new points snap to candle prices.
 */
export const TvMagnet = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M8 7v7c0 3.314 2.686 6 6 6s6-2.686 6-6V7" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M8 7h4v5H8V7zM16 7h4v5h-4V7z" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Line x1="8" y1="12" x2="12" y2="12" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="16" y1="12" x2="20" y2="12" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="14" cy="20" r="1.4" fill={color} />
  </Svg>
));

/**
 * Zoom icon: a magnifying glass with a plus sign.
 */
export const TvZoom = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Circle cx="12" cy="12" r="6" stroke={color} strokeWidth="1.5" />
    <Line x1="17" y1="17" x2="22" y2="22" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="9" y1="12" x2="15" y2="12" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="12" y1="9" x2="12" y2="15" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * Pencil icon.
 */
export const TvPencil = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M19.5 5.5l3 3-13 13-4.5 1 1-4.5 13-13z" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Path d="M16 9l3 3" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
  </Svg>
));

/**
 * Lock icon: a padlock. Used for "lock all drawings" (drawings cannot be moved).
 */
export const TvLock = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="7" y="12" width="14" height="10" rx="2" stroke={color} strokeWidth="1.5" />
    <Path d="M10 12V8c0-2.209 1.791-4 4-4s4 1.791 4 4v4" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="14" cy="17" r="1.5" fill={color} />
  </Svg>
));

/**
 * "Stay in drawing mode" icon: a pencil with a small padlock. When on, the tool stays selected
 * after one drawing.
 */
export const TvStayInDrawingMode = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M16 5l4 4-8 8-4 1 1-4 8-8z" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Path d="M14 7l4 4" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Rect x="15" y="16" width="7" height="5" rx="1" stroke={color} strokeWidth="1" fill={color} fillOpacity="0.2" />
    <Path d="M16.5 16v-1.5a2 2 0 014 0v1.5" stroke={color} strokeWidth="1" />
  </Svg>
));

/**
 * Hide icon: an eye with a small brush. Used for "hide all drawings".
 */
export const TvHide = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M4 13c0 0 4-6 10-6s10 6 10 6-3 5-7.5 5.8" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M4 13c0 0 2.5 4.5 7 5.7" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Circle cx="14" cy="13" r="3" stroke={color} strokeWidth="1.5" />
    <Path d="M22 17l-3 3-2-2 3-3 2 2zM17 22c-1 1-2 1-2 0s1-2 2-2" stroke={color} strokeWidth="1.2" strokeLinejoin="round" />
  </Svg>
));

/**
 * Trash can icon. Used for "remove all drawings".
 */
export const TvTrash = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M5 8h18M11 5h6M8 8v14a2 2 0 002 2h8a2 2 0 002-2V8M12 12v6M16 12v6" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

/**
 * Layers icon: three stacked flat sheets. Used for "Objects" (the list of drawings and
 * indicators).
 */
export const TvLayers = React.memo(({ color, size = 26 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 28 28" fill="none">
    <Path d="M14 6l-8 4 8 4 8-4-8-4z" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
    <Path d="M6 14l8 4 8-4M6 19l8 4 8-4" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
  </Svg>
));

/**
 * Candles icon: two candlesticks, each a box with a wick above and below.
 */
export const TvCandles = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="8" y="10" width="4" height="8" rx="0.5" stroke={color} strokeWidth="1.5" />
    <Line x1="10" y1="6" x2="10" y2="10" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="10" y1="18" x2="10" y2="22" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Rect x="16" y="8" width="4" height="6" rx="0.5" stroke={color} strokeWidth="1.5" />
    <Line x1="18" y1="4" x2="18" y2="8" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Line x1="18" y1="14" x2="18" y2="20" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * "fx" letters icon. Used for "Select symbol" in the radial menu.
 */
export const TvFx = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M9 20V14M9 14h3M9 14C9 8 13 8 13 8" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M14 20l5-6m-5 0l5 6" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

// Tile windows icon (split the chart into two windows), used in the radial menu.
/** MT5-style chart-window layout icon: two offset, overlapping panes. */
export const TvTileWindows = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    {/* The back window: an open frame behind. */}
    <Path
      d="M6 18V7h14v3M6 18h3"
      stroke={color}
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    />

    {/* The front window: a full box in front. */}
    <Rect x="9" y="10" width="13" height="11" rx="0.8" stroke={color} strokeWidth="1.6" />
  </Svg>
));

/**
 * Grid icon: four small squares in a 2 by 2 grid.
 */
export const TvGrid4 = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="6" y="6" width="6" height="6" rx="1" stroke={color} strokeWidth="1.5" />
    <Rect x="16" y="6" width="6" height="6" rx="1" stroke={color} strokeWidth="1.5" />
    <Rect x="6" y="16" width="6" height="6" rx="1" stroke={color} strokeWidth="1.5" />
    <Rect x="16" y="16" width="6" height="6" rx="1" stroke={color} strokeWidth="1.5" />
  </Svg>
));

/**
 * Undo icon: an arrow turning back to the left.
 */
export const TvUndo = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M10 10l-4 4 4 4" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M6 14h8c4.418 0 8 3.582 8 8v1" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * Redo icon: an arrow turning to the right.
 */
export const TvRedo = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M18 10l4 4-4 4" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M22 14h-8c-4.418 0-8 3.582-8 8v1" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
  </Svg>
));

/**
 * A plain square outline.
 */
export const TvSaveSquare = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Rect x="7" y="7" width="14" height="14" rx="2" stroke={color} strokeWidth="1.5" />
  </Svg>
));

/**
 * Pitchfork tool (Andrews' pitchfork): a fork shape with three prongs and a handle.
 */
export const TvPitchfork = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M12 9V8c0-1.1.9-2 2-2s2 .9 2 2v1" stroke={color} strokeWidth="1.5" />
    <Path d="M7 11V6" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M21 11V6" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Path d="M7 11c0 3.866 3.134 7 7 7s7-3.134 7-7" stroke={color} strokeWidth="1.5" />
    <Path d="M14 18v6" stroke={color} strokeWidth="1.5" />
  </Svg>
));

/**
 * Gann fan tool: several lines fanning out from one corner point at different angles.
 */
export const TvGannFan = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M7 21H23" stroke={color} strokeWidth="1.3" />
    <Path d="M7 21L23 21" stroke={color} strokeWidth="1.3" opacity={0.6} />
    <Path d="M7 21L23 5" stroke={color} strokeWidth="1.5" />
    <Path d="M7 21L23 12" stroke={color} strokeWidth="1.2" opacity={0.75} />
    <Path d="M7 21L23 16.5" stroke={color} strokeWidth="1.2" opacity={0.6} />
    <Path d="M7 21L15 5" stroke={color} strokeWidth="1.2" opacity={0.75} />
    <Path d="M7 21L11 5" stroke={color} strokeWidth="1.2" opacity={0.6} />
    <Circle cx="7" cy="21" r="2" fill={color} />
  </Svg>
));

/**
 * Regression channel tool: a solid middle line between two dashed lines, with scattered dots.
 */
export const TvRegressionChannel = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    <Path d="M6 9L22 5" stroke={color} strokeWidth="1.2" strokeDasharray="2 2" opacity={0.7} />
    <Path d="M6 15L22 11" stroke={color} strokeWidth="1.6" />
    <Path d="M6 21L22 17" stroke={color} strokeWidth="1.2" strokeDasharray="2 2" opacity={0.7} />
    <Circle cx="9" cy="18" r="1.4" fill={color} />
    <Circle cx="13" cy="12" r="1.4" fill={color} />
    <Circle cx="17" cy="15" r="1.4" fill={color} />
    <Circle cx="19" cy="9.5" r="1.4" fill={color} />
  </Svg>
));

/**
 * Elliott wave tool: a rising zig-zag line with a dot at each turn.
 */
export const TvElliottWave = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    {/* The wave line, then a dot on each turning point. */}
    <Polyline
      points="5,20 9,13 12,16 17,7 20,10 23,4"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />
    <Circle cx="9" cy="13" r="1.4" fill={color} />
    <Circle cx="12" cy="16" r="1.4" fill={color} />
    <Circle cx="17" cy="7" r="1.4" fill={color} />
    <Circle cx="20" cy="10" r="1.4" fill={color} />
    <Circle cx="23" cy="4" r="1.4" fill={color} />
  </Svg>
));

/**
 * XABCD pattern tool: a zig-zag of five points with dashed lines joining some of them.
 */
export const TvXabcd = React.memo(({ color }: { color: string }) => (
  <Svg width="26" height="26" viewBox="0 0 28 28" fill="none">
    {/* The zig-zag through the five points X, A, B, C, D. */}
    <Polyline
      points="5,7 12,21 17,9 21,19 24,6"
      stroke={color}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />

    {/* Faint dashed lines between the pattern points, then a dot on each point. */}
    <Path d="M5 7L17 9" stroke={color} strokeWidth="1" strokeDasharray="2 2" opacity={0.6} />
    <Path d="M17 9L24 6" stroke={color} strokeWidth="1" strokeDasharray="2 2" opacity={0.6} />
    <Circle cx="5" cy="7" r="1.4" fill={color} />
    <Circle cx="12" cy="21" r="1.4" fill={color} />
    <Circle cx="17" cy="9" r="1.4" fill={color} />
    <Circle cx="21" cy="19" r="1.4" fill={color} />
    <Circle cx="24" cy="6" r="1.4" fill={color} />
  </Svg>
));

/**
 * Radial menu icon for Drawing tools: a pencil.
 */
export const TvRadialPencil = React.memo(({ color }: { color: string }) => (
  <Svg width="18" height="18" viewBox="0 0 20 20" fill="none">
    {/* Pencil body and tip. */}
    <Path
      d="M5 13.9L4.2 16L6.3 15.2L14.8 6.7L13.5 5.4L5 13.9Z"
      stroke={color}
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />

    {/* Eraser end at the top of the pencil. */}
    <Path
      d="M12.7 4.8L14 3.5C14.5 3 15.2 3 15.7 3.5L16.7 4.5C17.2 5 17.2 5.7 16.7 6.2L15.4 7.5"
      stroke={color}
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
    />

    {/* Line that separates the eraser from the body. */}
    <Path
      d="M11.9 6.9L15.2 10.2"
      stroke={color}
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

/**
 * Radial menu settings icon: three slider lines, each with a round knob.
 */
export const TvRadialSettings = React.memo(({ color }: { color: string }) => (
  <Svg width="18" height="18" viewBox="0 0 20 20" fill="none">
    {/* The three slider lines. */}
    <Line x1="3.5" y1="5.5" x2="16.5" y2="5.5" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="3.5" y1="10" x2="16.5" y2="10" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="3.5" y1="14.5" x2="16.5" y2="14.5" stroke={color} strokeWidth="1.4" strokeLinecap="round" />

    {/* The white knobs on the sliders. */}
    <Circle cx="7.5" cy="5.5" r="1.6" fill="#FFFFFF" stroke={color} strokeWidth="1.3" />
    <Circle cx="12.5" cy="10" r="1.6" fill="#FFFFFF" stroke={color} strokeWidth="1.3" />
    <Circle cx="8.5" cy="14.5" r="1.6" fill="#FFFFFF" stroke={color} strokeWidth="1.3" />
  </Svg>
));

/**
 * Plus icon used on the blue "+" button of the drawing sidebar. It is drawn from short line pieces
 * that together make a plus sign.
 */
export const TvRadialPlus = React.memo(({ color }: { color: string }) => (
  <Svg width="18" height="18" viewBox="0 0 20 20" fill="none">
    <Line x1="10" y1="3.6" x2="10" y2="7.4" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="10" y1="12.6" x2="10" y2="16.4" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="3.6" y1="10" x2="7.4" y2="10" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="12.6" y1="10" x2="16.4" y2="10" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="10" y1="7.9" x2="10" y2="12.1" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
    <Line x1="7.9" y1="10" x2="12.1" y2="10" stroke={color} strokeWidth="1.4" strokeLinecap="round" />
  </Svg>
));

/**
 * Radial menu icon for Indicators: a small price line chart.
 */
export const TvRadialIndicators = React.memo(({ color }: { color: string }) => (
  <Svg width="18" height="18" viewBox="0 0 20 20" fill="none">
    <Path d="M2.5 12.1H4.9L6.9 8.1L8.9 13.2L11.1 9.6L13.2 10.2L17.5 6.5" stroke={color} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

type ChartPreferenceIconProps = Readonly<{
  color: string;
  size?: number;
}>;

/**
 * Chart Preferences section icon: CHART CONFIGURATION (precision 3-track tuner).
 */
export const TvChartConfigIcon = React.memo(({ color, size = 15 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="4" y1="6.5" x2="20" y2="6.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Line x1="4" y1="12" x2="20" y2="12" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Line x1="4" y1="17.5" x2="20" y2="17.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Circle cx="9" cy="6.5" r="2.1" fill={color} />
    <Circle cx="15.5" cy="12" r="2.1" fill={color} />
    <Circle cx="10.5" cy="17.5" r="2.1" fill={color} />
  </Svg>
));

/**
 * Chart Preferences section icon: CHART SCALE (calibrated vertical price axis + bidirectional scale arrows).
 */
export const TvChartScaleIcon = React.memo(({ color, size = 15 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    {/* Bidirectional vertical price-scale arrow */}
    <Line x1="8" y1="4.5" x2="8" y2="19.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Polyline points="5 7.5 8 4.5 11 7.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    <Polyline points="5 16.5 8 19.5 11 16.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
    {/* Calibrated right price axis with precision ticks */}
    <Line x1="16.5" y1="4.5" x2="16.5" y2="19.5" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Line x1="16.5" y1="7" x2="20" y2="7" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
    <Line x1="16.5" y1="12" x2="20.5" y2="12" stroke={color} strokeWidth="1.9" strokeLinecap="round" />
    <Line x1="16.5" y1="17" x2="20" y2="17" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
  </Svg>
));

/**
 * Chart Preferences section icon: SHOW ON CHART (institutional chart viewport with candlestick overlays).
 */
export const TvShowOnChartIcon = React.memo(({ color, size = 15 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3" y="4" width="18" height="16" rx="3" stroke={color} strokeWidth="1.85" />
    {/* Two crisp mini candlesticks */}
    <Line x1="8.5" y1="8.2" x2="8.5" y2="16" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Rect x="7.1" y="10.4" width="2.8" height="3.8" rx="0.8" fill={color} />
    <Line x1="15.5" y1="7.2" x2="15.5" y2="15.4" stroke={color} strokeWidth="1.5" strokeLinecap="round" />
    <Rect x="14.1" y="8.8" width="2.8" height="4.4" rx="0.8" fill={color} />
    {/* Subtle horizontal overlay price line */}
    <Line x1="5.2" y1="12" x2="18.8" y2="12" stroke={color} strokeWidth="1.2" strokeDasharray="2 2" strokeLinecap="round" />
  </Svg>
));

/**
 * Chart Scale row icon: Scroll to last bar (arrow snapping cleanly to latest right bar).
 */
export const TvScrollToLastBarIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="4.5" y1="12" x2="15" y2="12" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    <Polyline points="11 7.8 15.2 12 11 16.2" stroke={color} strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="19" y1="5.5" x2="19" y2="18.5" stroke={color} strokeWidth="2" strokeLinecap="round" />
  </Svg>
));

/**
 * Chart Scale row icon: Reset vertical scale (vertical range arrows fitted between upper/lower bounds).
 */
export const TvResetScaleIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="6" y1="4.5" x2="18" y2="4.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    <Line x1="6" y1="19.5" x2="18" y2="19.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    <Line x1="12" y1="7.5" x2="12" y2="16.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    <Polyline points="9.2 10.2 12 7.4 14.8 10.2" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Polyline points="9.2 13.8 12 16.6 14.8 13.8" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </Svg>
));

/**
 * Chart Scale row icon: Auto-scale (corner calibration frame around a centered candlestick).
 */
export const TvAutoScaleIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d="M4.5 8.5V6A1.5 1.5 0 0 1 6 4.5H8.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M15.5 4.5H18A1.5 1.5 0 0 1 19.5 6V8.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M19.5 15.5V18A1.5 1.5 0 0 1 18 19.5H15.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Path d="M8.5 19.5H6A1.5 1.5 0 0 1 4.5 18V15.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="12" y1="7.5" x2="12" y2="16.5" stroke={color} strokeWidth="1.65" strokeLinecap="round" />
    <Rect x="10.2" y="9.8" width="3.6" height="4.4" rx="0.9" fill={color} />
  </Svg>
));

/**
 * Show on Chart row icon: Symbol ticker pill positioned in the chart top-left corner.
 */
export const TvTickerBadgeIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="3.5" y="4.5" width="17" height="15" rx="2.8" stroke={color} strokeWidth="1.75" />
    <Rect x="6.2" y="7.4" width="7.2" height="3.2" rx="1" fill={color} />
    <Line x1="6.5" y1="14.5" x2="10.5" y2="12.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    <Line x1="10.5" y1="12.5" x2="13.5" y2="15" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
    <Line x1="13.5" y1="15" x2="17.5" y2="11" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
  </Svg>
));

/**
 * Show on Chart row icon: Horizontal dashed last-price line with a right-axis price marker.
 */
export const TvLastPriceLineIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="3.5" y1="12" x2="13.5" y2="12" stroke={color} strokeWidth="1.8" strokeDasharray="2.5 2.5" strokeLinecap="round" />
    <Rect x="14.2" y="8.8" width="6.3" height="6.4" rx="1.6" stroke={color} strokeWidth="1.75" />
    <Circle cx="17.35" cy="12" r="1.15" fill={color} />
  </Svg>
));

/**
 * Show on Chart row icon: Vertical dashed period separators over a chart baseline.
 */
export const TvPeriodSeparatorsIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="8" y1="4.5" x2="8" y2="18.5" stroke={color} strokeWidth="1.8" strokeDasharray="2.5 2.6" strokeLinecap="round" />
    <Line x1="16" y1="4.5" x2="16" y2="18.5" stroke={color} strokeWidth="1.8" strokeDasharray="2.5 2.6" strokeLinecap="round" />
    <Line x1="3.5" y1="19.5" x2="20.5" y2="19.5" stroke={color} strokeWidth="1.75" strokeLinecap="round" />
  </Svg>
));

/**
 * Show on Chart row icon: Real exchange volume histogram anchored on a clean baseline.
 */
export const TvRealVolumesIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Rect x="4.5" y="12.2" width="2.8" height="6.3" rx="0.8" stroke={color} strokeWidth="1.65" />
    <Rect x="9.1" y="7.5" width="2.8" height="11" rx="0.8" fill={color} />
    <Rect x="13.7" y="10.2" width="2.8" height="8.3" rx="0.8" stroke={color} strokeWidth="1.65" />
    <Rect x="18.2" y="5.5" width="2.4" height="13" rx="0.8" fill={color} />
    <Line x1="3.5" y1="19.5" x2="21" y2="19.5" stroke={color} strokeWidth="1.65" strokeLinecap="round" />
  </Svg>
));

/**
 * Show on Chart row icon: Trade levels (dashed TP / solid entry / dashed SL price levels).
 */
export const TvTradeLevelsIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Line x1="4" y1="6.5" x2="15.5" y2="6.5" stroke={color} strokeWidth="1.75" strokeDasharray="2.4 2.2" strokeLinecap="round" />
    <Rect x="16.5" y="5" width="3.8" height="3" rx="0.8" fill={color} />
    <Line x1="4" y1="12" x2="15.5" y2="12" stroke={color} strokeWidth="1.95" strokeLinecap="round" />
    <Rect x="16.5" y="10.5" width="3.8" height="3" rx="0.8" stroke={color} strokeWidth="1.5" />
    <Line x1="4" y1="17.5" x2="15.5" y2="17.5" stroke={color} strokeWidth="1.75" strokeDasharray="2.4 2.2" strokeLinecap="round" />
    <Rect x="16.5" y="16" width="3.8" height="3" rx="0.8" fill={color} />
  </Svg>
));

/**
 * Show on Chart row icon: Trade history entry/exit markers linked by a dashed connector.
 */
export const TvTradeHistoryIcon = React.memo(({ color, size = 18 }: ChartPreferenceIconProps) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    {/* Entry arrow */}
    <Polyline points="4.5 16.5 7 14 9.5 16.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="7" y1="14.5" x2="7" y2="19.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
    {/* Dotted trade connector */}
    <Line x1="9.5" y1="14.5" x2="14.5" y2="9.5" stroke={color} strokeWidth="1.7" strokeDasharray="2.1 2.2" strokeLinecap="round" />
    {/* Exit arrow */}
    <Polyline points="14.5 7.5 17 10 19.5 7.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round" />
    <Line x1="17" y1="4.5" x2="17" y2="9.5" stroke={color} strokeWidth="1.85" strokeLinecap="round" />
  </Svg>
));
