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

    // Build a short text from the id and P/L of every open position on this symbol. The text
    // changes whenever the server sends a new P/L, and that wakes this component.
    // Track backend-streamed position P/L updates for the active symbol so the
    // chart trade line reflects backend P/L immediately without frontend math.
    const backendPnlSignature = usePositionsState((state) => {
      // While switched off, return a fixed empty text so no change wakes the component.
      if (!active) return '';

      // Compare symbols without spaces and without caring about upper or lower case.
      const target = symbol.trim().toUpperCase();
      let sig = '';

      // Add "id:pnl;" for each position on this symbol.
      for (let i = 0; i < state.positions.length; i += 1) {
        const pos = state.positions[i];
        if (pos.symbol.trim().toUpperCase() === target) {
          sig += `${pos.id}:${pos.pnl};`;
        }
      }

      return sig;
    });

    // useLayoutEffect = like useEffect, but runs right after the screen update, before it is
    // shown. It sends the newest price or P/L to the chart.
    useLayoutEffect(() => {
      // Do nothing while switched off.
      if (!active) {
        return;
      }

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

      // Send the quote when it is fresh (not too old) and has at least one usable price.
      if (
        liveQuote &&
        hasLiveQuoteFeedData(liveQuote) &&
        (hasUsableBid || hasUsableAsk)
      ) {
        onQuote(liveQuote);

      // No fresh price, but there are positions on this symbol: still send an update so the new
      // server P/L shows on the labels.
      } else if (backendPnlSignature) {
        onQuote(liveQuote ?? {});
      }
    }, [active, backendPnlSignature, liveQuote, onQuote]);

    // This component draws nothing on screen.
    return null;
  },
);
