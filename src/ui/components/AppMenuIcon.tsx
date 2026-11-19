// =============================================================================
// FILE: src/ui/components/AppMenuIcon.tsx
// PURPOSE: Staggered 3-bar vector hamburger menu icon rendered in `AppHeader`
//   and top navigation bars to open the global `SidebarDrawer`.
// UI ROLE:
//   - Draws three horizontal rounded strokes of decreasing width (top: full
//     width `3.5 -> 20.5`, middle: medium width `3.5 -> 16`, bottom: short
//     width `3.5 -> 11.5`) inside a `24x24` SVG viewBox.
//   - Memoized with `React.memo` so header re-renders do not recreate the SVG
//     unless `color` or `size` changes.
// =============================================================================

// Import React and `memo` to prevent unnecessary re-renders of the static vector icon.
import React, { memo } from 'react';

// Import `Svg` root container and `Path` vector drawing primitive from `react-native-svg`.
import Svg, { Path } from 'react-native-svg';

// Use one balanced staggered vector menu icon across all screen headers; the parent retains its full tap area.
export const AppMenuIcon = memo(function AppMenuIcon({
  // Stroke color passed from the active theme (`T.text`).
  color,

  // Square icon dimension in density-independent pixels (defaults to 22px).
  size = 22,
}: {
  // Required CSS/hex color string for the three horizontal bars.
  color: string;

  // Optional pixel width and height override.
  size?: number;
}) {
  // Render a 24x24 coordinate-space SVG scaled to `size x size` pixels.
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      {/* Single compound SVG path drawing the top (y=6), middle (y=12), and bottom (y=18) staggered bars */}
      <Path

        // Move-to and horizontal-line commands for the 3 staggered menu bars.
        d="M3.5 6H20.5M3.5 12H16M3.5 18H11.5"

        // Tint the bars with the caller-provided theme color.
        stroke={color}

        // Balanced 2.15px stroke weight so the icon looks crisp on both 2x and 3x displays.
        strokeWidth="2.15"

        // Round the left and right endpoints of each bar.
        strokeLinecap="round"
      />
    </Svg>
  );
});
