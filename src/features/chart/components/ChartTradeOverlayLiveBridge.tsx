// =============================================================================
// FILE: ChartTradeOverlayLiveBridge.tsx
//
// An invisible helper that keeps the open-trade labels on the chart up to date. The chart shows
// lines for open positions (open trades) with their P/L (profit / loss). These labels must change
// on every new price, but redrawing the whole chart screen on every price would be slow. So the
// chart screen places this tiny component. It listens to the live price of the chart's symbol and
// to the P/L numbers the server sends for its positions. When either changes, it calls the
// "onQuote" function, which updates the label inside the chart WebView (the small built-in browser
// that draws the chart). It draws nothing itself. Used by: ChartScreen.native.tsx.
// =============================================================================

// Imports: React, the quote data type, the live price hook, and the shared positions store.
import React, { useLayoutEffect } from 'react';
import type { QuoteItem } from '../../../domain/tradingModels';
import { hasLiveQuoteFeedData, useLiveSymbolQuote } from '../../../query/websocket';
import { usePositionsState } from '../../../state/positionsState';
import { normalizeChartOverlaySymbol } from '../chartOverlays/symbolUtils';

/**
 * The price data passed to the chart screen. Any field may be missing.
 */
export type ChartTradeOverlayLiveQuote = Partial<QuoteItem>;

// Props: "active" turns listening on or off (for example while the chart is not ready), "symbol"
// is the chart's symbol (EURUSD, XAUUSD...), "onQuote" receives each update.
type ChartTradeOverlayLiveBridgeProps = {
  active: boolean;
  symbol: string;
  onQuote: (quote: ChartTradeOverlayLiveQuote) => void;
};

// Invisible component that forwards live prices and server P/L changes for one symbol to the
// chart. React.memo = skip redrawing when the props did not change.
/**
 * Tiny tick-owned bridge for open-position labels. It deliberately renders no
 * UI, so each quote or backend position P/L update can refresh the WebView
 * label without waking ChartScreen.
 */
export const ChartTradeOverlayLiveBridge = React.memo(
  function ChartTradeOverlayLiveBridge({
    active,
    symbol,
    onQuote,
  }: ChartTradeOverlayLiveBridgeProps) {
    // Subscribe to the live price of the symbol. The zero means: give every new price at once,
    // with no waiting to group several prices together.
    const liveQuote = useLiveSymbolQuote(symbol, active, 0);

    // Build a short signature from every open position on this symbol (matching broker suffixes
    // and slashes via `normalizeChartOverlaySymbol`) so backend snapshot P/L, currentPrice, volume,
    // swap, or commission updates immediately re-calibrate the chart trade line label.
    const backendPnlSignature = usePositionsState((state) => {
      // While switched off, return a fixed empty text so no change wakes the component.
      if (!active) return '';

      const target = normalizeChartOverlaySymbol(symbol);
      let sig = '';

      for (let i = 0; i < state.positions.length; i += 1) {
        const pos = state.positions[i];
        if (normalizeChartOverlaySymbol(pos.symbol) === target) {
          sig += `${pos.id}:${pos.pnl}:${pos.currentPrice}:${pos.volume}:${pos.swap ?? 0}:${pos.commission ?? 0};`;
        }
      }

      return sig;
    });

    // useLayoutEffect = like useEffect, but runs right after the screen update, before it is
    // shown. It sends the newest price or P/L to the chart.
    useLayoutEffect(() => {
      // A price is usable only when it is a real number above zero. Bid is the sell price, ask is
      // the buy price.
      const hasUsableBid =
        typeof liveQuote?.bid === 'number' &&
        Number.isFinite(liveQuote.bid) &&
        liveQuote.bid > 0;

      const hasUsableAsk =
        typeof liveQuote?.ask === 'number' &&
        Number.isFinite(liveQuote.ask) &&
        liveQuote.ask > 0;

      // Require an active chart and a fresh live quote with at least one usable bid/ask price;
      // if the quote feed is temporarily quiet but backend position P/L changed, still push a
      // snapshot refresh so the chart trade line never lags behind server updates.
      if (
        !active ||
        !liveQuote ||
        !hasLiveQuoteFeedData(liveQuote) ||
        (!hasUsableBid && !hasUsableAsk)
      ) {
        if (active && backendPnlSignature) {
          onQuote(liveQuote ?? {});
        }
        return;
      }

      onQuote(liveQuote);
    }, [active, backendPnlSignature, liveQuote, onQuote]);

    // This component draws nothing on screen.
    return null;
  },
);
