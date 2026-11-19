// =============================================================================
// FILE: liveChartPreviewPriceColor.ts
//
// Chooses the color of the live price line and price label in a chart preview. It uses the user's
// rising-candle color when the price goes up and the falling-candle color when it goes down. Used
// by the phone version of the live chart preview.
// =============================================================================

// The user's chart colors and the preview candle type.
import type { ChartColorsConfig } from '../../../state/userPreferences';
import type { PreviewSourceCandle } from './chartPreviewShared';

/**
 * Whether the last price move was up or down.
 */
export type PreviewLivePriceDirection = 'up' | 'down';

/**
 * Full divided panes tint the live-price line and badge from the forming
 * candle, exactly like the retained chart. Standalone previews keep their
 * historical last-tick direction fallback.
 */
export const resolvePreviewLivePriceColor = ({
  fullChartParity,
  latestCandle,
  fallbackDirection,
  colors,
}: Readonly<{
  fullChartParity: boolean;
  latestCandle: Pick<PreviewSourceCandle, 'open' | 'close'> | null;
  fallbackDirection: PreviewLivePriceDirection;
  colors: Pick<ChartColorsConfig, 'candlesUptrend' | 'candlesDowntrend'>;
}>): string => {
  // A full split-screen chart window takes the direction from the newest candle (close at or above
  // open = up), like the main chart. Other previews use the direction of the last price tick.
  const direction = fullChartParity && latestCandle
    ? (latestCandle.close >= latestCandle.open ? 'up' : 'down')
    : fallbackDirection;

  // Use the user's candle colors, or default blue / red when a color is missing.
  return direction === 'up'
    ? (colors.candlesUptrend || '#2962FF')
    : (colors.candlesDowntrend || '#EF5350');
};
