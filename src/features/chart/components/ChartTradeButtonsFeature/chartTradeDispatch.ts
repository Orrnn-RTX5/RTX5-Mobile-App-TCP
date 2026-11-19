// =============================================================================
// FILE: chartTradeDispatch.ts
//
// Sends a one-click market trade from the chart Buy / Sell buttons, in the right order:
// first the request to the broker, then the "order pending" receipt on the screen. Showing the
// receipt can never delay or block the real order. Used by the trade handler (useTradeHandler) of
// the chart trade buttons.
// =============================================================================

/**
 * Input: the trade to send, a function that shows the "pending" receipt, and a function that sends
 * the trade to the broker.
 */
export type ImmediateChartTradeDispatchOptions<TTrade> = Readonly<{
  trade: TTrade;
  emitPending: (trade: TTrade) => void;

  /** False means the request already settled synchronously. */
  dispatch: (trade: TTrade) => void | boolean;
}>;

// Sends the trade, then shows its pending receipt, all within the same tap.
/**
 * Starts transport before receipt rendering, all in the same tap call.
 * There is deliberately no queue, concurrency limit, timer, or prior-result
 * dependency here: every invocation owns an independent broker request.
 */
export function dispatchChartTradeImmediately<TTrade>({
  trade,
  emitPending,
  dispatch,
}: ImmediateChartTradeDispatchOptions<TTrade>): void {
  // Send the trade first. If the sender says the request already finished right away (for example
  // it was refused before sending), there is nothing pending to show.
  if (dispatch(trade) === false) return;

  // Show the pending receipt. Any error here is ignored on purpose: the order is already on its
  // way.
  try {
    emitPending(trade);
  } catch {
    // Receipt presentation is secondary; it must never block broker transport.
  }
}
