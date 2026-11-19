// =============================================================================
// FILE: src/ui/components/tradeFeedbackPresentation.ts
// PURPOSE: Pure view-model validator and formatter (`resolveConfirmedTradeReceipt`)
//   for trade execution receipts shown on the Chart screen and in
//   `TradeFeedbackModal`.
// UI ROLE:
//   - Enforces strict execution-confirmation integrity in the UI: a compact
//     "confirmed fill" receipt is ONLY produced when `visible === true`,
//     `type === 'success'`, `executionConfirmed === true`, and the broker
//     response includes a non-empty `symbol`, a non-zero `ticket`, a finite
//     positive `price`, a finite positive `volume`, and a valid `'buy' | 'sell'`
//     side.
//   - If any of those fields are missing or unconfirmed, returns `null` so the
//     UI falls back to the explicit "Confirmation Pending" or error dialog
//     instead of fabricating a fill confirmation.
// =============================================================================

// Raw trade execution feedback fields inspected to determine whether a confirmed receipt can be shown.
export type TradeFeedbackPresentationInput = {
  // Whether the trade feedback UI is currently visible.
  visible: boolean;

  // High-level outcome category (`'success'` or `'error'`).
  type: 'success' | 'error';

  // Explicit flag indicating whether the broker returned complete execution evidence (ticket + fill price).
  executionConfirmed?: boolean;

  // Order direction (`'buy'` or `'sell'`).
  side?: 'buy' | 'sell';

  // Instrument symbol (e.g. `'XAUUSD'` or `'EUR/USD'`).
  symbol?: string;

  // Broker-assigned position/order ticket ID string.
  ticket?: string;

  // Broker-confirmed execution fill price.
  price?: number;

  // Executed lot volume (e.g. `0.01`).
  volume?: number;
};

// Validated, pre-formatted view-model rendered by the compact trade receipt bar.
export type ConfirmedTradeReceipt = {
  // Sanitized uppercase symbol without slashes (e.g. `'EURUSD'`).
  symbol: string;

  // Validated trade side (`'buy'` or `'sell'`).
  side: 'buy' | 'sell';

  // Uppercase badge label (`'BUY'` or `'SELL'`).
  sideLabel: 'BUY' | 'SELL';

  // Mixed-case screen-reader label (`'Buy'` or `'Sell'`).
  sideAccessibilityLabel: 'Buy' | 'Sell';

  // Lot volume formatted to 2 decimal places (e.g. `'0.01'`).
  volumeLabel: string;

  // Action button label (`'Done'`).
  doneLabel: 'Done';
};

// Validate `state` and return a formatted `ConfirmedTradeReceipt` only when complete broker fill evidence is present.
export function resolveConfirmedTradeReceipt(
  state: TradeFeedbackPresentationInput,
): ConfirmedTradeReceipt | null {
  // Reject immediately if hidden, not a success state, or not explicitly marked `executionConfirmed === true`.
  if (
    !state.visible
    || state.type !== 'success'
    || state.executionConfirmed !== true
  ) {
    return null;
  }

  // Strip slashes and whitespace from the symbol, trim the ticket string, and coerce price/volume to numbers.
  const symbol = String(state.symbol ?? '').trim().replace(/\//g, '');
  const ticket = String(state.ticket ?? '').trim();
  const price = Number(state.price);
  const volume = Number(state.volume);

  // Require a non-empty symbol, a non-empty non-zero ticket, finite positive fill price and volume, and a valid side.
  if (
    !symbol
    || !ticket
    || ticket === '0'
    || !Number.isFinite(price)
    || price <= 0
    || !Number.isFinite(volume)
    || volume <= 0
    || (state.side !== 'buy' && state.side !== 'sell')
  ) {
    return null;
  }

  // Build and return the display-ready receipt view-model.
  const isBuy = state.side === 'buy';

  return {
    symbol,
    side: state.side,
    sideLabel: isBuy ? 'BUY' : 'SELL',
    sideAccessibilityLabel: isBuy ? 'Buy' : 'Sell',
    volumeLabel: volume.toFixed(2),
    doneLabel: 'Done',
  };
}
