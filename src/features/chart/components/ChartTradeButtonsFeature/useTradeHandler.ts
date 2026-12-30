// =============================================================================
// FILE: useTradeHandler.ts
//
// The brain behind the chart Buy / Sell buttons. ChartTradeButtons calls this hook and gets back a
// tap handler plus "busy" and "disabled" flags. What a Buy / Sell tap does:
// - With one-click trading OFF: open the Order Ticket screen for this symbol and side.
// - With one-click trading ON: check everything (right symbol, fresh price, logged in, account
//   chosen, valid lot size, valid SL / TP) and then send a market order to the broker at once.
//   Every tap is its own order: there is no queue and taps do not wait for each other.
// While the order is on its way, a "pending" receipt is shown; when the server answers, the
// receipt becomes "confirmed", "unconfirmed" (accepted but without full proof) or "failed".
// Receipts are shown by the chart's receipt stack (ChartTradeReceiptStack) through callbacks. Main
// pieces, in order: optional debug logging, types, the hook (refs and helpers, sending one
// accepted trade and handling the answer, the tap checks, the busy / disabled flags). Words used:
// market order = buy or sell now at the current price; lot / volume = trade size; SL / TP = stop
// loss / take profit; ticket = the broker's number for the order; MT5 = the MetaTrader 5 trading
// server the app talks to.
// =============================================================================

// Imports: React, navigation, error helpers, the order sender and its "in flight" state,
// preferences, price checks, order building helpers, SL / TP rules and receipt types.
/**
 * Chart Buy/Sell executes directly with One Click enabled and immediately
 * opens the order ticket with One Click disabled.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Keyboard } from 'react-native';
import { router } from 'expo-router';
import { classifyTradingError, getTradingErrorReceiptReason } from '../../../../api/tradingErrors';
import { usePlaceOrderExecutor, usePendingMarketOrderSides } from '../../../../query/orders';
import { createMarketOrderIntentId } from '../../../../api/orders/marketOrderInFlight';
import { resolveTradingLogin } from '../../../../state/tradingLogin';
import { useUserPreferences } from '../../../../state/userPreferences';
import { runCriticalTradeAction } from '../../../../utils/actionLatency';
import { getApiLatencyNow } from '../../../../utils/apiLatency';
import type { TradeSide } from '../../../../domain/tradeSide';
import {
  quoteActionBlockMessage,
  recordBlockedPriceAction,
  type QuoteActionAvailability,
} from '../../../../market/quoteIntegrity';
import { buildChartMarketOrderPayload, getChartTradeAction } from '../../chartTradeActions';
import { validateChartTradeProtectionLevels } from '../../chartTradeOrderUtils';
import { dispatchChartTradeImmediately } from './chartTradeDispatch';
import { resolveChartTradeActionDisabled } from './tradeAvailability';
import { redactDiagnosticValue } from '../../../../utils/securityRedaction';
import { resolveBrokerExecutionEvidence } from '../../../../api/orders/executionEvidence';
import { normalizeSymbol } from '../../../../domain/symbols';
import {
  publishChartProtectionDraftSubmission,
  releaseChartProtectionDraftSubmission,
} from '../../chartProtectionDraftLifecycle';
import {
  getActiveSltpUnavailableMessage,
  isNewMarketOrderProtectionBackendLocked,
  SLTP_COMING_SOON_TITLE,
} from '../../../trade/tradeBackendCapabilities';
import type { ChartTradeQueueEvent } from '../ChartTradeReceiptStack';
import { requestOrrnnDemoTradeAuth } from '../../../trade/tradeAuthPrompt';
import { blockInvestorTradeAction } from '../../../../hooks/useInvestorReadOnlySession';
import {
  isLiveTradingBlockedByReplay,
  REPLAY_TRADING_DISABLED_TOOLTIP,
} from '../../../bar-replay/liveOrderGuard';
import { markTradeIntent } from '../../../../utils/tradeIntent';
import { safeRouterNavigate } from '../../../../utils/navigation';
import { getCachedInstrumentMeta } from '../../../../api/instrumentMeta';
import { resolveInstrumentExecutionMode } from '../../../trade/executionMode';

// Debug logging is off unless the build sets a special environment flag.
const CHART_TRADE_DIAGNOSTICS_ENABLED =
  typeof process !== 'undefined' && process.env.EXPO_PUBLIC_DEBUG_CHART_TRADE === 'true';

// Short same-signature bounce guard (ms) blocking accidental double-taps without delaying distinct scalping clicks.
const ONE_CLICK_BOUNCE_WINDOW_MS = 250;

// A growing number that gives every accepted tap its own receipt id (shared by all buttons).
let nextChartTradeReceiptId = 1;

// Debug log helpers. They print only when debug logging is on, and hide private values (tokens,
// passwords) first.
const logChartTradeDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (CHART_TRADE_DIAGNOSTICS_ENABLED) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

const warnChartTradeDiagnostic = (...args: Parameters<typeof console.log>) => {
  if (CHART_TRADE_DIAGNOSTICS_ENABLED) {
    console.log(...args.map(redactDiagnosticValue));
  }
};

// What the user is told about a trade: success or error, title and message, and the trade details
// (side, symbol, ticket, price, volume, time). It also says whether the broker fully confirmed it,
// which SL / TP draft it belongs to, and which chart window it came from.
type TradeFeedback = {
  visible: boolean;
  type: 'success' | 'error';
  title?: string;
  message?: string;
  detail?: string | null;
  code?: string | null;
  side?: TradeSide;
  symbol?: string;
  ticket?: string;
  price?: number;
  volume?: number;
  executedAt?: string;
  executionConfirmed?: boolean;
  protectionDraftId?: string;

  /** Immutable chart-window owner captured when the action was submitted. */
  chartWindowPaneId?: string;
};

// One Buy / Sell tap that passed all checks and will be sent: its receipt id, a unique id for the
// server, side, symbol, trading account, volume, comment, optional SL / TP, its SL / TP draft, its
// chart window, and the time it was accepted.
type AcceptedChartTrade = {
  id: number;
  frontendIntentId: string;
  side: TradeSide;
  symbol: string;
  tradingLogin: string | number;
  volume: number;
  comment: string;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  protectionDraftId?: string;
  chartWindowPaneId?: string;
  executionMode?: 'instant' | 'market' | 'request' | 'exchange';
  referencePrice?: number;
  deviation?: number;
  acceptedAtMs: number;
};

/**
 * Settings for the hook: the symbol, the button style, an off switch, order comment, SL / TP
 * prices, lot size, price checks, the chart window that owns the buttons, and the callbacks that
 * show results and receipts.
 */
export type TradeHandlerOptions = {
  symbol: string;
  variant?: 'compact' | 'mt5-market';
  executionDisabled?: boolean;

  /** True when the market/trade session is confirmed closed for this symbol. */
  isMarketClosed?: boolean;

  /** Human market-closed reason (may include the next opening time). */
  marketClosedReason?: string;
  comment?: string;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  protectionDraftId?: string;

  // Smallest price step of the symbol, used to check SL / TP distances.
  pointSize?: number;
  lotSize: number;
  quoteActionAllowed: boolean;

  /** Imperative per-symbol read used at tap time, never a render snapshot. */
  getCurrentQuoteActionAvailability: () => QuoteActionAvailability;

  /** Optional visible-pane gate, rechecked synchronously on every trade tap. */
  isSymbolExecutionOwner?: () => boolean;

  /** Stable owner used to keep asynchronous trade feedback in its source pane. */
  chartWindowPaneId?: string;
  onTradeResult?: (feedback: TradeFeedback) => void;
  onTradeQueueEvent?: (event: ChartTradeQueueEvent) => void;
};

/**
 * Hook that handles chart Buy / Sell taps (see the file note above). Returns the tap handler and
 * flags for busy and disabled buttons.
 */
export function useTradeHandler({
  symbol,
  variant = 'compact',
  executionDisabled = false,
  isMarketClosed = false,
  marketClosedReason,
  comment,
  stopLossPrice,
  takeProfitPrice,
  protectionDraftId,
  pointSize = 0.00001,
  lotSize,
  quoteActionAllowed,
  getCurrentQuoteActionAvailability,
  isSymbolExecutionOwner,
  chartWindowPaneId,
  onTradeResult,
  onTradeQueueEvent,
}: TradeHandlerOptions) {
  // Latest "trading switched off" value, read at tap time. useRef = a box that keeps a value
  // between redraws without causing a redraw.
  const executionDisabledRef = useRef(executionDisabled);
  executionDisabledRef.current = executionDisabled;
  const marketClosedRef = useRef(isMarketClosed);
  marketClosedRef.current = isMarketClosed;
  const marketClosedReasonRef = useRef(marketClosedReason);
  marketClosedReasonRef.current = marketClosedReason;
  const pendingVolumeOverrideRef = useRef<number | null>(null);

  // The symbol the main chart shows now.
  const currentChartSymbol = useUserPreferences((s) => s.chartSymbol);

  // True when nobody is logged in (the public demo): a tap then asks the user to sign in.
  const isPublicDemoTradePrompt = useUserPreferences(
    (state) => !state.isLoggedIn,
  );

  // Function that sends an order to the server.
  const placeOrder = usePlaceOrderExecutor();

  // Which sides (buy, sell) of this symbol have a market order on its way right now.
  const pendingMarketSides = usePendingMarketOrderSides(symbol);

  // Whether the buttons are still on screen; late answers are not shown after they are gone.
  const mountedRef = useRef(true);

  // Per-signature (login:symbol:side:volume) bounce lock preventing duplicate accidental double-taps while keeping distinct Buy/Sell scalping clicks instant.
  const oneClickBounceGuardRef = useRef<{
    scope: string;
    inFlightKeys: Set<string>;
    recentTapAtMs: Map<string, number>;
  }>({
    scope: '',
    inFlightKeys: new Set(),
    recentTapAtMs: new Map(),
  });
  const pendingTradeReleaseLocksRef = useRef<Map<number, () => void>>(new Map());
  const releaseTradeSubmitLock = useCallback((bounceKey: string) => {
    oneClickBounceGuardRef.current.inFlightKeys.delete(bounceKey);
  }, []);

  // Keep the newest callbacks, pane id and price check in refs, so late server answers and taps
  // always use the current ones.
  const onTradeResultRef = useRef(onTradeResult);
  onTradeResultRef.current = onTradeResult;
  const onTradeQueueEventRef = useRef(onTradeQueueEvent);
  onTradeQueueEventRef.current = onTradeQueueEvent;
  const chartWindowPaneIdRef = useRef(chartWindowPaneId);
  chartWindowPaneIdRef.current = chartWindowPaneId;
  const currentQuoteActionAvailabilityRef = useRef(getCurrentQuoteActionAvailability);
  currentQuoteActionAvailabilityRef.current = getCurrentQuoteActionAvailability;

  // Asks "may we trade with the current price?" right now. If the check itself fails, the answer
  // is "no price", so trading is blocked (safe default). useCallback = keeps the same function
  // between redraws so children do not redraw for nothing.
  const resolveCurrentQuoteActionAvailability = useCallback((): QuoteActionAvailability => {
    try {
      return currentQuoteActionAvailabilityRef.current();
    } catch {
      return { allowed: false, reason: 'missing_quote' };
    }
  }, []);

  const symbolExecutionOwnerRef = useRef(isSymbolExecutionOwner);
  symbolExecutionOwnerRef.current = isSymbolExecutionOwner;

  // Checks that these buttons may trade this symbol now. A chart window can give its own check;
  // otherwise the symbol must match the main chart's symbol.
  const resolveSymbolExecutionOwnership = useCallback(() => {
    const customOwnershipCheck = symbolExecutionOwnerRef.current;

    // Use the chart window's own check. An error in it counts as "no".
    if (customOwnershipCheck) {
      try {
        return customOwnershipCheck() === true;
      } catch {
        // A custom chart-window ownership check must fail closed.
        return false;
      }
    }

    return normalizeSymbol(useUserPreferences.getState().chartSymbol) === normalizeSymbol(symbol);
  }, [symbol]);

  // The same check for drawing (enables or disables the buttons on screen).
  const isCurrentChartSymbol = isSymbolExecutionOwner
    ? resolveSymbolExecutionOwnership()
    : normalizeSymbol(currentChartSymbol) === normalizeSymbol(symbol);

  // Shows a result message (for example an error) through the parent's callback, tagged with the
  // chart window it belongs to. Errors while showing it are only logged.
  const emitTradeResult = useCallback((
    feedback: TradeFeedback,
    ownerPaneId = chartWindowPaneIdRef.current,
  ) => {
    // The buttons are gone: show nothing.
    if (!mountedRef.current) return;
    try {
      onTradeResultRef.current?.(
        ownerPaneId
          ? { ...feedback, chartWindowPaneId: ownerPaneId }
          : feedback,
      );
    } catch (error) {
      warnChartTradeDiagnostic('[Trade] result presentation failed', error);
    }
  }, []);

  // Sends a receipt update (pending, confirmed, failed...) for one accepted trade to the receipt
  // stack, with its id, side, symbol, volume, chart window and message.
  const emitTradeQueueEvent = useCallback((
    acceptedTrade: AcceptedChartTrade,
    status: ChartTradeQueueEvent['status'],
    feedback?: TradeFeedback,
  ) => {
    // The buttons are gone: send nothing.
    if (!mountedRef.current) return;

    // Tag the message with the chart window the trade came from, so it shows in that window.
    const ownedFeedback = feedback && acceptedTrade.chartWindowPaneId
      ? { ...feedback, chartWindowPaneId: acceptedTrade.chartWindowPaneId }
      : feedback;

    // Send the receipt update. The pane id and message are added only when they exist. Errors
    // while showing it are only logged; they must not affect the trade.
    try {
      const failureReason = status === 'failed' && ownedFeedback
        ? getTradingErrorReceiptReason(ownedFeedback)
        : undefined;
      onTradeQueueEventRef.current?.({
        queueId: acceptedTrade.id,
        status,
        side: acceptedTrade.side,
        symbol: acceptedTrade.symbol,
        volume: acceptedTrade.volume,
        ...(acceptedTrade.chartWindowPaneId
          ? { chartWindowPaneId: acceptedTrade.chartWindowPaneId }
          : {}),
        ...(ownedFeedback ? { feedback: ownedFeedback } : {}),
        ...(failureReason ? { failureReason } : {}),
      });
    } catch (error) {
      warnChartTradeDiagnostic('[Trade] receipt presentation failed', error);
    }
  }, []);

  // Reports the final result of an accepted trade: through the receipt stack when there is one,
  // otherwise as a normal result message.
  const reportAcceptedTradeResult = (
    acceptedTrade: AcceptedChartTrade,
    status: Extract<ChartTradeQueueEvent['status'], 'confirmed' | 'failed' | 'unconfirmed'>,
    feedback: TradeFeedback,
  ) => {
    // The parent shows receipts: update this trade's receipt.
    if (onTradeQueueEventRef.current) {
      emitTradeQueueEvent(acceptedTrade, status, feedback);
      return;
    }

    // Backward-compatible fallback for any chart button host that has not yet
    // mounted the independent MT5-style receipt stack.
    emitTradeResult(feedback, acceptedTrade.chartWindowPaneId);
  };

  // Mark the hook as on screen, and as gone when it is removed. useEffect = runs after the screen
  // is drawn and again when the listed values change; the function it returns cleans up.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Sends one accepted trade to the broker and handles the answer. Returns true while the request
  // is still open, false when it already finished.
  const dispatchAcceptedChartTrade = (acceptedTrade: AcceptedChartTrade) => {
    // Side details (buy or sell, labels, which price it uses).
    const action = getChartTradeAction(acceptedTrade.side);

    // Build the order request for the server, with a unique id for this tap (so the server can
    // spot a duplicate of the same tap).
    // Every accepted tap reaches this function independently in the same turn.
    const payload = { ...buildChartMarketOrderPayload({
      accountLogin: acceptedTrade.tradingLogin,
      symbol: acceptedTrade.symbol,
      side: action.side,
      volume: acceptedTrade.volume,
      comment: acceptedTrade.comment,
      stopLossPrice: acceptedTrade.stopLossPrice,
      takeProfitPrice: acceptedTrade.takeProfitPrice,
      ...(acceptedTrade.executionMode === 'instant' &&
        typeof acceptedTrade.referencePrice === 'number' &&
        Number.isFinite(acceptedTrade.referencePrice) &&
        acceptedTrade.referencePrice > 0
        ? {
            executionMode: 'instant' as const,
            price: acceptedTrade.referencePrice,
            deviation: acceptedTrade.deviation ?? 0,
          }
        : {}),
    }), frontendIntentId: acceptedTrade.frontendIntentId };

    // Time between the tap being accepted and the request starting, for latency logs.
    const requestStartedAtMs = getApiLatencyNow();
    const dispatchDelayMs = Math.max(
      0,
      Math.round(requestStartedAtMs - acceptedTrade.acceptedAtMs),
    );

    // Debug log of the request timing.
    logChartTradeDiagnostic('[TRADE-DISPATCH]', {
      queueId: acceptedTrade.id,
      side: action.side,
      symbol: acceptedTrade.symbol,
      volume: acceptedTrade.volume,
      dispatchDelayMs,
      mode: 'immediate-concurrent',
      timestamp: new Date().toISOString(),
    });

    // Debug log of the exact request sent to the server.
    logChartTradeDiagnostic('[TRADE-PAYLOAD]', {
      queueId: acceptedTrade.id,
      symbol: payload.symbol,
      side: payload.side,
      action: payload.side,
      orderType: action.orderType,
      command: payload.side,
      tradeType: action.orderType,
      volume: acceptedTrade.volume,
      priceSource: action.priceSource,
      rawPayload: payload,
    });

    // The SL / TP lines drawn on the chart for this trade are now being sent; mark them so.
    if (acceptedTrade.protectionDraftId) {
      publishChartProtectionDraftSubmission(acceptedTrade.protectionDraftId);
    }

    // Only the first answer counts (success, error or cancelled). Later ones are ignored.
    let settled = false;
    const claimSettlement = () => {
      if (settled) return false;
      settled = true;
      const releasePendingLock = pendingTradeReleaseLocksRef.current.get(acceptedTrade.id);
      if (releasePendingLock) {
        pendingTradeReleaseLocksRef.current.delete(acceptedTrade.id);
        releasePendingLock();
      }
      return true;
    };

    // Send the order. The callbacks below run when the server answers.
    placeOrder(payload, {
      // The server answered without a network error.
      onSuccess: (data: any) => {
        if (!claimSettlement()) return;

        // The buttons are gone: free the SL / TP draft and show nothing.
        if (!mountedRef.current) {
          if (acceptedTrade.protectionDraftId) {
            releaseChartProtectionDraftSubmission(acceptedTrade.protectionDraftId);
          }

          return;
        }

        // How long the server took, for the debug log.
        const backendMs = Math.max(0, Math.round(getApiLatencyNow() - requestStartedAtMs));
        logChartTradeDiagnostic('[TRADE-RESPONSE]', {
          queueId: acceptedTrade.id,
          requestSide: action.side,
          result: data?.status ?? 'success',
          backendSide: data?.side ?? null,
          dispatchDelayMs,
          backendMs,
          rawResponse: data,
        });

        // The server can answer "OK" at network level but still say the order was rejected.
        const responseStatus = String(data?.status ?? '').trim().toLowerCase();

        // The broker refused the order: turn its message into a friendly error and mark the
        // receipt failed.
        if (['rejected', 'failed', 'error'].includes(responseStatus)) {
          const feedback = classifyTradingError(
            {
              status: 400,
              data: {
                message: data?.comment || `Server returned status: ${data?.status}`,
              },
            },
            { action: 'place-order' },
          );

          // The red error message for the receipt.
          const rejectedFeedback: TradeFeedback = {
            visible: true,
            type: 'error',
            title: feedback.title,
            message: feedback.message,
            detail: feedback.detail ?? null,
            code: feedback.code ?? null,
            side: action.side,
          };

          // Report the failure, and always free the SL / TP draft afterwards.
          try {
            reportAcceptedTradeResult(acceptedTrade, 'failed', rejectedFeedback);
          } finally {
            if (acceptedTrade.protectionDraftId) {
              releaseChartProtectionDraftSubmission(acceptedTrade.protectionDraftId);
            }
          }

          return;
        }

        // Check the answer for proof of execution (a ticket number and a fill price).
        const executionEvidence = resolveBrokerExecutionEvidence(data);

        // Build the success message. Two cases:
        const executionFeedback: TradeFeedback = executionEvidence.confirmed

          // Full proof: "Order Executed" with ticket, price, volume and time.
          ? {
            visible: true,
            type: 'success',
            executionConfirmed: true,
            title: 'Order Executed',
            side: action.side,
            symbol: acceptedTrade.symbol,
            ticket: String(executionEvidence.ticket),
            price: executionEvidence.executionPrice,
            volume: acceptedTrade.volume,
            executedAt: new Date().toLocaleTimeString(),
            ...(acceptedTrade.protectionDraftId
              ? { protectionDraftId: acceptedTrade.protectionDraftId }
              : {}),
          }

          // No full proof: the broker accepted the request, but the user should check Positions or
          // Orders. Ticket and price are shown only when the server sent them.
          : {
            visible: true,
            type: 'success',
            executionConfirmed: false,
            title: 'Order Submitted — Confirmation Pending',
            message: 'The broker accepted the request but did not return both a ticket and execution price. Verify it in Positions or Orders before acting on it.',
            side: action.side,
            symbol: acceptedTrade.symbol,

            // Add the ticket and price only when the server sent them.
            ...(executionEvidence.ticket !== undefined
              ? { ticket: String(executionEvidence.ticket) }
              : {}),
            ...(executionEvidence.executionPrice !== undefined
              ? { price: executionEvidence.executionPrice }
              : {}),
            volume: acceptedTrade.volume,
            ...(acceptedTrade.protectionDraftId
              ? { protectionDraftId: acceptedTrade.protectionDraftId }
              : {}),
          };

        // Mark the receipt confirmed or unconfirmed.
        reportAcceptedTradeResult(
          acceptedTrade,
          executionEvidence.confirmed ? 'confirmed' : 'unconfirmed',
          executionFeedback,
        );
      },

      // The request failed (network error, server error, refused by the app's own checks).
      onError: (err: any) => {
        if (!claimSettlement()) return;
        const backendMs = Math.max(0, Math.round(getApiLatencyNow() - requestStartedAtMs));

        // Turn the error into a friendly title and message, and log the details for debugging.
        const feedback = classifyTradingError(err, { action: 'place-order' });
        warnChartTradeDiagnostic('[TRADE-RESPONSE]', {
          queueId: acceptedTrade.id,
          requestSide: action.side,
          result: 'error',
          backendSide: err?.response?.data?.side ?? err?.data?.side ?? null,
          dispatchDelayMs,
          backendMs,
          rawResponse: err?.response?.data ?? err?.data ?? err,
        });

        warnChartTradeDiagnostic('[Trade] error', feedback.kind, feedback.title, '|', feedback.detail ?? feedback.message);

        // Mark the receipt failed and always free the SL / TP draft.
        const rejectedFeedback: TradeFeedback = {
          visible: true,
          type: 'error',
          title: feedback.title,
          message: feedback.message,
          detail: feedback.detail ?? null,
          code: feedback.code ?? null,
          side: action.side,
        };

        // Always free the SL / TP draft, even if showing the receipt fails.
        try {
          reportAcceptedTradeResult(acceptedTrade, 'failed', rejectedFeedback);
        } finally {
          if (acceptedTrade.protectionDraftId) {
            releaseChartProtectionDraftSubmission(acceptedTrade.protectionDraftId);
          }
        }
      },

      // Runs when the request ends with no success or error answer (for example the user switched
      // broker account meanwhile).
      onSettled: () => {
        // Broker-session changes intentionally suppress stale response data.
        // Remove only this receipt and release only its exact draft in that case.
        if (!claimSettlement()) return;

        // Remove this receipt and free its SL / TP draft.
        try {
          emitTradeQueueEvent(acceptedTrade, 'cancelled');
        } finally {
          if (acceptedTrade.protectionDraftId) {
            releaseChartProtectionDraftSubmission(acceptedTrade.protectionDraftId);
          }
        }
      },
    });

    // True when the request is still open (normal case).
    return !settled;
  };

  // Runs all checks for one Buy or Sell tap, then opens the Order Ticket or sends the order.
  const executeTrade = (side: TradeSide) => {
    const volumeOverride =
      typeof pendingVolumeOverrideRef !== 'undefined' ? pendingVolumeOverrideRef.current : null;
    if (typeof pendingVolumeOverrideRef !== 'undefined') {
      pendingVolumeOverrideRef.current = null;
    }
    // Trading is switched off for these buttons: ignore the tap.
    if (executionDisabledRef.current) return;
    const action = getChartTradeAction(side);

    if (isLiveTradingBlockedByReplay()) {
      emitTradeResult({
        visible: true,
        type: 'error',
        title: 'Bar Replay Active',
        message: REPLAY_TRADING_DISABLED_TOOLTIP,
        side: action.side,
      });
      return;
    }

    // The chart symbol right now (read fresh, not from the last redraw).
    const stateChartSymbol = useUserPreferences.getState().chartSymbol;

    // These buttons no longer belong to the shown symbol or chart window (an old tap): log and
    // ignore it.
    if (!resolveSymbolExecutionOwnership()) {
      logChartTradeDiagnostic('[TRADE-BUTTON-PRESS]', {
        side,
        buttonPressed: action.buttonPressed,
        symbol,
        currentChartSymbol: stateChartSymbol,
        displayedLabel: variant === 'mt5-market' ? action.marketLabel : action.displayLabel,
        sidePassedToHandler: action.side,
        ignored: true,
        reason: isSymbolExecutionOwner ? 'stale-chart-window' : 'stale-symbol',
        timestamp: new Date().toISOString(),
      });

      return;
    }

    const oneClickState = useUserPreferences.getState();
    const isOneClickTradingActive =
      oneClickState.oneClickAccepted && oneClickState.oneClickDisclaimerAccepted !== false;

    // Not logged in (public demo): show the sign-in prompt instead of trading.
    if (requestOrrnnDemoTradeAuth({
      // Tell the prompt what the user tried to do, so it can continue after sign-in.
      kind: isOneClickTradingActive ? 'market-order' : 'order-ticket',
      symbol,
      side,
      origin: 'chart',
    })) {
      return;
    }

    // Logged in with an investor (read-only) password: keep Buy/Sell visible and
    // show the centered popup asking the user to login using their user password.
    if (blockInvestorTradeAction()) {
      return;
    }

    // Market/trade session confirmed closed: never fire a doomed order (and
    // never open the ticket for one). Tell the user clearly, with the next
    // opening time when the caller supplied it. The typeof guards keep this
    // retained callback safe when evaluated without these refs in scope.
    if (typeof marketClosedRef !== 'undefined' && marketClosedRef?.current) {
      emitTradeResult({
        visible: true,
        type: 'error',
        title: 'Market Closed',
        message: (typeof marketClosedReasonRef !== 'undefined' ? marketClosedReasonRef?.current : undefined) || `Market is closed for ${symbol}.`,
        side: action.side,
      });
      return;
    }

    // One-click trading is OFF: open the Order Ticket screen directly with no One-Click popup.
    // Read at tap time so a retained chart callback respects setting changes.
    if (!isOneClickTradingActive) {
      if (typeof pendingVolumeOverrideRef !== 'undefined') {
        pendingVolumeOverrideRef.current = null;
      }
      // Dismiss any active chart lot-size keyboard before presenting the native iOS formSheet
      // so an in-flight keyboard animation never races with ScrollView keyboard-inset layout.
      if (typeof Keyboard !== 'undefined' && typeof Keyboard.dismiss === 'function') {
        Keyboard.dismiss();
      }
      safeRouterNavigate(router, {
        pathname: '/trade/order-ticket',
        params: {
          symbol,
          side: action.side,
          origin: 'chart',

          // Pass the SL / TP prices, the SL / TP draft and the comment only when they are set.
          ...(Number.isFinite(Number(stopLossPrice)) && Number(stopLossPrice) > 0 ? { sl: String(stopLossPrice) } : {}),
          ...(Number.isFinite(Number(takeProfitPrice)) && Number(takeProfitPrice) > 0 ? { tp: String(takeProfitPrice) } : {}),
          ...(protectionDraftId ? { protectionDraftId } : {}),
          ...(comment?.trim() ? { comment: comment.trim() } : {}),
        },
      });

      return;
    }

    // Main chart buttons only: the chart symbol changed after the redraw, so ignore this old tap.
    // Normalize once — hot path used to normalize both sides twice.
    if (!isSymbolExecutionOwner && normalizeSymbol(stateChartSymbol) !== normalizeSymbol(symbol)) {
      logChartTradeDiagnostic('[TRADE-BUTTON-PRESS]', {
        side,
        buttonPressed: action.buttonPressed,
        symbol,
        currentChartSymbol: stateChartSymbol,
        displayedLabel: variant === 'mt5-market' ? action.marketLabel : action.displayLabel,
        sidePassedToHandler: action.side,
        ignored: true,
        reason: 'stale-symbol',
        timestamp: new Date().toISOString(),
      });

      return;
    }

    // Is the current price good enough to trade?
    // Read the exact pane symbol from the imperative quote cache at touch time.
    // Split panes render independently, so a render-captured quote must not
    // block a newly fresh pane or authorize one whose final tick went stale.
    const currentQuoteAvailability = resolveCurrentQuoteActionAvailability();

    // No fresh price (market closed, feed stale, no data): record it and show "Market Data
    // Unavailable" — or the clearer "Market Closed" reason when the session is closed.
    if (!currentQuoteAvailability.allowed) {
      recordBlockedPriceAction('chart_trade', currentQuoteAvailability);
      if (typeof marketClosedRef !== 'undefined' && marketClosedRef?.current) {
        emitTradeResult({
          visible: true,
          type: 'error',
          title: 'Market Closed',
          message: (typeof marketClosedReasonRef !== 'undefined' ? marketClosedReasonRef?.current : undefined) || `Market is closed for ${symbol}.`,
          side: action.side,
        });
      } else {
        emitTradeResult({
          visible: true,
          type: 'error',
          title: 'Market Data Unavailable',
          message: quoteActionBlockMessage(currentQuoteAvailability),
          side: action.side,
        });
      }

      return;
    }

    // Prepare the order values: lot size, comment, SL / TP prices and whether each is set.
    // One Click is enabled; submit this explicit Buy/Sell tap directly.
    const volume = Number(lotSize);
    const effectiveVolume =
      typeof volumeOverride === 'number' && Number.isFinite(volumeOverride) && volumeOverride > 0
        ? volumeOverride
        : volume;
    const trimmedComment = typeof comment === 'string' ? comment.trim() : '';
    const normalizedStopLossPrice = Number(stopLossPrice);
    const normalizedTakeProfitPrice = Number(takeProfitPrice);
    const hasStopLossPrice = Number.isFinite(normalizedStopLossPrice) && normalizedStopLossPrice > 0;
    const hasTakeProfitPrice = Number.isFinite(normalizedTakeProfitPrice) && normalizedTakeProfitPrice > 0;

    // Login token and trading account number.
    const authState = useUserPreferences.getState();
    const authToken = authState.accountDetails?.credentials?.accessToken;
    const tradingLogin = resolveTradingLogin();

    // Debug log of the tap.
    logChartTradeDiagnostic('[TRADE-BUTTON-PRESS]', {
      side,
      buttonPressed: action.buttonPressed,
      symbol,
      displayedLabel: variant === 'mt5-market' ? action.marketLabel : action.displayLabel,
      sidePassedToHandler: action.side,
      timestamp: new Date().toISOString(),
    });

    // Not signed in to a trading account: show an error.
    if (!authToken) {
      emitTradeResult({
        visible: true, type: 'error',
        title: 'Sign In Required',
        message: 'Please sign in to your trading account before placing orders.',
        side: action.side,
      });

      return;
    }

    // No trading account chosen: show an error.
    if (!tradingLogin) {
      emitTradeResult({
        visible: true, type: 'error',
        title: 'No Trading Account',
        message: 'No active trading account is selected. Open the account menu and choose one, then try again.',
        side: action.side,
      });

      return;
    }

    // Lot size is not a positive number: show an error.
    if (!Number.isFinite(effectiveVolume) || effectiveVolume <= 0) {
      emitTradeResult({
        visible: true, type: 'error',
        title: 'Invalid Lot Size',
        message: `Volume must be greater than 0. Current: ${volumeOverride ?? lotSize}`,
        side: action.side,
      });

      return;
    }

    // SL / TP is set but this broker cannot take SL / TP on new market orders yet: show a message.
    if (
      (hasStopLossPrice || hasTakeProfitPrice) &&
      isNewMarketOrderProtectionBackendLocked()
    ) {
      emitTradeResult({
        visible: true,
        type: 'error',
        title: SLTP_COMING_SOON_TITLE,
        message: getActiveSltpUnavailableMessage(),
        side: action.side,
      });

      return;
    }

    // Check the SL / TP prices against the current entry price (ask for buy, bid for sell):
    // they must be on the correct side and far enough away.
    // Skip SL/TP math when neither protection is set (common one-click path).
    if (hasStopLossPrice || hasTakeProfitPrice) {
      const protectionValidation = validateChartTradeProtectionLevels({
        side: action.side,
        entryPrice: action.side === 'buy'
          ? currentQuoteAvailability.ask
          : currentQuoteAvailability.bid,
        slEnabled: hasStopLossPrice,
        slPrice: hasStopLossPrice ? normalizedStopLossPrice : 0,
        tpEnabled: hasTakeProfitPrice,
        tpPrice: hasTakeProfitPrice ? normalizedTakeProfitPrice : 0,
        pointSize,
      });

      // SL / TP is on the wrong side or too close: show "Invalid SL/TP".
      if (!protectionValidation.valid) {
        emitTradeResult({
          visible: true,
          type: 'error',
          title: 'Invalid SL/TP',
          message: protectionValidation.message,
          side: action.side,
        });

        return;
      }
    }

    // Same-signature bounce guard: blocks accidental identical double-tap while allowing instant opposite-side or different-lot scalping.
    const bounceGuard = typeof oneClickBounceGuardRef !== 'undefined' ? oneClickBounceGuardRef.current : null;
    const bounceScope = String(tradingLogin);
    const bounceKey = `${bounceScope}:${normalizeSymbol(symbol)}:${action.side}:${effectiveVolume}`;
    let acquiredBounceKey: string | null = null;
    const releaseLock = () => {
      if (!acquiredBounceKey) return;
      const keyToRelease = acquiredBounceKey;
      acquiredBounceKey = null;
      if (typeof releaseTradeSubmitLock === 'function') {
        releaseTradeSubmitLock(keyToRelease);
      } else {
        bounceGuard?.inFlightKeys.delete(keyToRelease);
      }
    };
    if (bounceGuard) {
      if (bounceGuard.scope !== bounceScope) {
        bounceGuard.scope = bounceScope;
        bounceGuard.inFlightKeys.clear();
        bounceGuard.recentTapAtMs.clear();
        if (typeof pendingTradeReleaseLocksRef !== 'undefined') {
          pendingTradeReleaseLocksRef.current.clear();
        }
      }
      const nowMs = Date.now();
      const lastTapMs = bounceGuard.recentTapAtMs.get(bounceKey) ?? 0;
      if (bounceGuard.inFlightKeys.has(bounceKey) || nowMs - lastTapMs < ONE_CLICK_BOUNCE_WINDOW_MS) {
        return;
      }
      if (bounceGuard.recentTapAtMs.size > 32) {
        for (const [k, ts] of bounceGuard.recentTapAtMs) {
          if (nowMs - ts >= ONE_CLICK_BOUNCE_WINDOW_MS) {
            bounceGuard.recentTapAtMs.delete(k);
          }
        }
      }
      bounceGuard.inFlightKeys.add(bounceKey);
      bounceGuard.recentTapAtMs.set(bounceKey, nowMs);
      acquiredBounceKey = bounceKey;
    }

    let pendingAcceptedTrade: AcceptedChartTrade | null = null;
    // Build & send inside try/catch so any synchronous throw always releases the bounce lock.
    try {
      logChartTradeDiagnostic('[Trade] one-click path, login=', tradingLogin);

      // For Instant Execution symbols, forward the live tap-time Bid/Ask reference price so the
      // broker enforces price/slippage protection (matching OrderTicketScreen) instead of sending 0.
      const cachedMeta = typeof getCachedInstrumentMeta === 'function' ? getCachedInstrumentMeta(symbol) : undefined;
      const activeExecutionMode =
        typeof resolveInstrumentExecutionMode === 'function'
          ? resolveInstrumentExecutionMode(cachedMeta)
          : 'market';
      const instantReferencePrice =
        activeExecutionMode === 'instant'
          ? (action.side === 'buy' ? currentQuoteAvailability.ask : currentQuoteAvailability.bid)
          : undefined;

      // All checks passed: describe this trade with a new receipt id and a unique id for the server.
      const acceptedTrade: AcceptedChartTrade = {
        id: nextChartTradeReceiptId,
        frontendIntentId: createMarketOrderIntentId(),
        side: action.side,
        symbol,
        tradingLogin,
        volume: effectiveVolume,
        comment: trimmedComment,
        ...(hasStopLossPrice ? { stopLossPrice: normalizedStopLossPrice } : {}),
        ...(hasTakeProfitPrice ? { takeProfitPrice: normalizedTakeProfitPrice } : {}),
        ...(protectionDraftId ? { protectionDraftId } : {}),
        ...(chartWindowPaneId ? { chartWindowPaneId } : {}),
        ...(activeExecutionMode === 'instant' &&
          typeof instantReferencePrice === 'number' &&
          Number.isFinite(instantReferencePrice) &&
          instantReferencePrice > 0
          ? {
              executionMode: 'instant' as const,
              referencePrice: instantReferencePrice,
              deviation: 0,
            }
          : {}),
        acceptedAtMs: getApiLatencyNow(),
      };
      pendingAcceptedTrade = acceptedTrade;
      nextChartTradeReceiptId += 1;
      if (typeof pendingTradeReleaseLocksRef !== 'undefined') {
        pendingTradeReleaseLocksRef.current.set(acceptedTrade.id, releaseLock);
      }

      dispatchChartTradeImmediately({
        trade: acceptedTrade,

        // Show the "pending" receipt and log it.
        emitPending: (trade) => {
          emitTradeQueueEvent(trade, 'pending');
          logChartTradeDiagnostic('[TRADE-ACCEPTED]', {
            queueId: trade.id,
            side: trade.side,
            symbol: trade.symbol,
            volume: trade.volume,
            mode: 'immediate-concurrent',
            timestamp: new Date().toISOString(),
          });
        },
        dispatch: dispatchAcceptedChartTrade,
      });

    // Sending failed at once: release lock, show a failed receipt and free the SL / TP draft.
    } catch (error) {
      if (pendingAcceptedTrade && typeof pendingTradeReleaseLocksRef !== 'undefined') {
        pendingTradeReleaseLocksRef.current.delete(pendingAcceptedTrade.id);
      }
      releaseLock();
      const feedback = classifyTradingError(error, { action: 'place-order' });
      const dispatchFailure: TradeFeedback = {
        visible: true,
        type: 'error',
        title: feedback.title,
        message: feedback.message,
        detail: feedback.detail ?? null,
        code: feedback.code ?? null,
        side: action.side,
      };

      // Always free the SL / TP draft, even if showing the receipt fails.
      try {
        if (pendingAcceptedTrade) {
          reportAcceptedTradeResult(pendingAcceptedTrade, 'failed', dispatchFailure);
        } else {
          emitTradeResult(dispatchFailure);
        }
      } finally {
        if (pendingAcceptedTrade?.protectionDraftId) {
          releaseChartProtectionDraftSubmission(pendingAcceptedTrade.protectionDraftId);
        }
      }
    }
  };

  // The tap handler the buttons call. It notes the tap time and runs the trade as a "critical
  // action" (measured for speed).
  const handleTrade = (side: TradeSide, volumeOverride?: number) => {
    if (executionDisabledRef.current) return;

    // Tap time for the Journal's order latency telemetry.
    markTradeIntent();
    if (typeof pendingVolumeOverrideRef !== 'undefined') {
      pendingVolumeOverrideRef.current =
        typeof volumeOverride === 'number' && Number.isFinite(volumeOverride) && volumeOverride > 0
          ? volumeOverride
          : null;
    }
    return runCriticalTradeAction(`chart.${variant}.trade.${side}`, () => executeTrade(side));
  };

  // Stabilized wrapper returned to callers so memoized Buy/Sell buttons do not
  // re-render on every quote or lot change, while preserving latest closure state.
  const handleTradeRef = useRef(handleTrade);
  handleTradeRef.current = handleTrade;
  const stableHandleTrade = useCallback(
    (side: TradeSide, volumeOverride?: number) => handleTradeRef.current(side, volumeOverride),
    [],
  );

  // True when an order for this side is on its way. Buy and sell are two bits in one number (1 =
  // buy, 2 = sell). Memoized on `pendingMarketSides` so memoized buttons keep stable callback identity.
  const { isChartTradeActionBusy, isChartTradeActionVisuallyLocked } = useMemo(() => {
    const isChartTradeActionBusy = (side: TradeSide) => Boolean(pendingMarketSides & (side === 'buy' ? 1 : 2));
    // This side-specific signal is reserved for in-flight feedback. Quote
    // readiness disables and dims both controls through chartTradeActionDisabled.
    const isChartTradeActionVisuallyLocked = (side: TradeSide) => isChartTradeActionBusy(side);
    return { isChartTradeActionBusy, isChartTradeActionVisuallyLocked };
  }, [pendingMarketSides]);

  // Both buttons are disabled when trading is switched off, the symbol is not current, or the
  // price is not tradable.
  const chartTradeActionDisabled = executionDisabled || resolveChartTradeActionDisabled({
    isCurrentChartSymbol,
    oneClickAccepted: true,
    quoteActionAllowed,
    isMarketClosed,
  });

  // What the buttons get: the tap handler, busy / locked checks per side, the disabled flag,
  // whether this is the public demo, and whether the symbol is current.
  return {
    handleTrade: stableHandleTrade,
    isChartTradeActionBusy,
    isChartTradeActionVisuallyLocked,
    chartTradeActionDisabled,
    isPublicDemoTradePrompt,
    isCurrentChartSymbol,
  };
}

// Also export the feedback type for the receipt and message components.
export type { TradeFeedback };
