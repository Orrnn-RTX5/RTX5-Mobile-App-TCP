// =============================================================================
// FILE: chartPriceScaleTypography.ts
//
// What this file does:
// Holds the text size settings for the price labels on the right side of the chart (the price
// scale). The full chart and the split chart panes use the same values, so they look the same. The
// values are put into the chart WebView page and the chart preview script.
// =============================================================================

// Height of one price label box in pixels, the font size, and a medium font weight.
/**
 * Visible right-price-axis typography shared by the full chart and divided
 * chart panes. Keeping this separate from Lightweight Charts' layout fontSize
 * avoids accidentally changing the time axis while preserving a true medium
 * weight on the price scale.
 */
export const CHART_PRICE_SCALE_LABEL_HEIGHT = 17;
export const CHART_PRICE_SCALE_LABEL_FONT_SIZE = 12;
export const CHART_PRICE_SCALE_LABEL_FONT_WEIGHT = '500';

