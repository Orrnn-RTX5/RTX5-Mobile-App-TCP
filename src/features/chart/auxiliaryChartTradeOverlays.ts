// =============================================================================
// FILE: auxiliaryChartTradeOverlays.ts
//
// What this file does:
// Builds the horizontal price lines (open price, SL, TP) for the second chart pane when the chart
// is split into two windows. Each pane can show a different symbol (EURUSD, XAUUSD...), so the
// lines for open positions (open trades) are built for that pane's own symbol and live prices.
// SL/TP means stop loss / take profit. Bid/ask are the sell/buy prices.
//
// Main piece: buildAuxiliaryChartTradeOverlayPriceLines. It reuses the shared overlay builder from
// the chart overlays file, then adds any extra lines (for example draft SL/TP lines) that the
// split-window code sent only to this pane.
//
// Used by the auxiliary (second) chart pane component.
// =============================================================================

// Types for positions, colours and the "show on chart" settings, the shared overlay builder, and
// the type of one price line drawn by the chart preview.
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import type { ChartColorsConfig } from '../../state/userPreferences';
import type { ConversionQuotesMap } from '../../utils/currencyConversion';
import type { ChartShowOnChartSettings } from './chartShowOnChart';
import { buildChartOverlayPayload } from './chartOverlays';
import type { PreviewOverlayPriceLine } from './preview/LiveChartPreview.native';

/**
 * Inputs: the pane's symbol, all account positions, the chart colours, the colour for sell trades,
 * the live bid and ask, what the user chose to show on the chart, and optional extra lines.
 */
export type BuildAuxiliaryChartTradeOverlayPriceLinesInput = Readonly<{
  symbol: string;
  positions: readonly PositionItem[];
  colors: ChartColorsConfig;
  sellColor: string;
  liveBid: number | null;
  liveAsk: number | null;
  liveQuote?: Partial<QuoteItem>;
  accountCurrency?: string;
  priceDigits?: number;
  conversionQuotes?: ConversionQuotesMap;
  showOnChart: ChartShowOnChartSettings;
  extraPriceLines?: readonly PreviewOverlayPriceLine[];
}>;

// Returns all price lines for one auxiliary pane, sorted from the lowest price to the highest.
/**
 * Account positions are symbol-owned, not pane-owned. Build them against the
 * auxiliary pane's own symbol and quote, then append only the pane-owned draft
 * lines that the split-window controller explicitly routed to this pane.
 */
export const buildAuxiliaryChartTradeOverlayPriceLines = ({
  symbol,
  positions,
  colors,
  sellColor,
  liveBid,
  liveAsk,
  liveQuote,
  accountCurrency,
  priceDigits,
  conversionQuotes,
  showOnChart,
  extraPriceLines = [],
}: BuildAuxiliaryChartTradeOverlayPriceLinesInput): readonly PreviewOverlayPriceLine[] => {
  // Build the position lines with the shared builder. No candles are needed for lines, no drawing
  // tool is active, and SL/TP lines cannot be dragged in this pane.
  const positionLines = buildChartOverlayPayload({
    chartSymbol: symbol,
    candles: [],
    positions: [...positions],
    colors,
    sellColor,
    liveBid,
    liveAsk,
    liveQuote,
    accountCurrency,
    priceDigits,
    conversionQuotes,
    showOnChart,
    activeTool: 'none',
    allowPositionStopDragging: false,
  }).priceLines;

  // No positions on this symbol: only the extra lines are left.
  if (positionLines.length === 0) return extraPriceLines;

  // No extra lines: return the position lines as they are.
  if (extraPriceLines.length === 0) return positionLines;

  // Both kinds exist: join them and sort by price.
  return [...positionLines, ...extraPriceLines]
    .sort((left, right) => left.price - right.price);
};
