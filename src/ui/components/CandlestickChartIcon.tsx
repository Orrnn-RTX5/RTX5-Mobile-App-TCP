// =============================================================================
// FILE: src/ui/components/CandlestickChartIcon.tsx
//
// WHAT THIS FILE DOES:
//   Renders the exact Material Icons `candlestick-chart` 24x24 vector glyph
//   using `react-native-svg` (already loaded on Frame 0 for X5StartupSplash).
//
// WHY THIS EXISTS (COLD-START PERFORMANCE ON SHIPPED STORE BINARIES):
//   Live Play Store (#102) and App Store (#43) binaries natively pre-bundle
//   `Ionicons.ttf` but NOT `MaterialIcons.ttf` (357 KB). Replacing the only
//   two `MaterialIcons` usages (`candlestick-chart` on the Chart bottom tab and
//   Settings -> Charts row) with this pixel-identical vector path eliminates
//   runtime `.ttf` unpacking and CoreText/Typeface registration from cold start,
//   allowing `useFonts(STARTUP_ICON_FONTS)` to resolve synchronously on Render 1.
// =============================================================================

import React, { memo } from 'react';
import Svg, { Path } from 'react-native-svg';

export const CANDLESTICK_CHART_ICON_PATH =
  'M9 4H7v2H5v12h2v2h2v-2h2V6H9V4zm10 4h-2V4h-2v4h-2v7h2v5h2v-5h2V8z';

export interface CandlestickChartIconProps {
  size: number;
  color: string;
}

export const CandlestickChartIcon = memo(function CandlestickChartIcon({
  size,
  color,
}: CandlestickChartIconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={CANDLESTICK_CHART_ICON_PATH} fill={color} />
    </Svg>
  );
});
