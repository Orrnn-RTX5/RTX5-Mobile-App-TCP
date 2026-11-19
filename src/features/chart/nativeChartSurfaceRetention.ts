// =============================================================================
// FILE: nativeChartSurfaceRetention.ts
//
// Decides if the chart screen may keep showing the old chart picture while a new timeframe loads.
// When the user changes only the timeframe (for example from M1 to H1) on Android, the chart
// WebView (the small built-in browser that draws the chart) can keep its last drawn picture until
// the new candles are drawn. This avoids a flash of an empty chart or a loading screen. It is only
// safe when everything else is the same: same symbol, same broker data, same WebView and same
// chart look. Used by ChartScreen.native.tsx.
// =============================================================================

/**
 * What a drawn chart picture belongs to: the symbol, timeframe, broker data area (cacheNamespace),
 * the WebView's generation number (it goes up when the WebView is rebuilt) and a text that sums up
 * the chart look (visualShellSig).
 */
export type PaintedChartSurfaceScope = Readonly<{
  symbol: string;
  timeframe: string;
  cacheNamespace: string;
  generation: number;
  visualShellSig: string;
}>;

// True when the old picture may stay on screen: the phone is Android, the chart is ready, the new
// timeframe is not drawn yet, an old picture exists, and that picture differs from the selected
// chart ONLY by its timeframe.
/** Android can keep its confirmed canvas during a timeframe-only replacement. */
export function shouldRetainNativeChartSurface(
  platform: string,
  ready: boolean,
  currentPaintConfirmed: boolean,
  painted: PaintedChartSurfaceScope | null,
  selected: PaintedChartSurfaceScope,
): boolean {
  // Only Android, only when the WebView and its canvas are ready, and only while the new chart has
  // not been confirmed as drawn.
  return platform === 'android'
    && ready
    && !currentPaintConfirmed

    // There is a confirmed old picture.
    && painted !== null

    // Same symbol, broker data, WebView and look as the chart the user wants now...
    && painted.symbol === selected.symbol
    && painted.cacheNamespace === selected.cacheNamespace
    && painted.generation === selected.generation
    && painted.visualShellSig === selected.visualShellSig

    // ...but a different timeframe.
    && painted.timeframe !== selected.timeframe;
}
