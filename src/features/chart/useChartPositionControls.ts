// =============================================================================
// FILE: useChartPositionControls.ts
//
// React hook that handles taps and drags on open trades ("positions") drawn on the chart. A
// position is an open trade (buy or sell) with a volume in lots. It may have SL/TP: stop loss /
// take profit, prices where the trade closes by itself. P/L means profit or loss. The chart is
// drawn in a WebView (a small built-in browser). It draws each position as a line with small
// buttons. When the user taps one, the WebView only sends a request ("intent") to the app. The app
// checks it, asks for confirmation when needed, and calls the real trading services. The WebView
// never trades by itself. Actions on a position: details (a menu), set take profit, set stop loss,
// close, share, add the same volume again, and reverse (close, then open the opposite trade). The
// hook also sends the state of each action (pending / success / error) back into the WebView by
// calling its updatePositionControlState function, so the buttons can show a spinner or error.
// Main pieces, in order:
// - volumeError: checks a volume against the broker's limits
// - an effect that cleans up open menus when the chart changes
// - an effect that keeps the WebView updated about SL/TP edits and running actions
// - handle: processes one action request from the WebView
// - validateDrag: checks a drag of an SL/TP line on the chart
// Used by ChartScreen.native.tsx. Checks and helpers come from chartPositionControls.ts and the
// trade feature (closing positions, the SL/TP edit screen, error messages).
// =============================================================================

// React hooks, phone alerts and share sheet, trading types and APIs, app state stores (account
// session, positions, settings, UI), trading rules, and chart position helpers.
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Alert, Share } from 'react-native';
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import { ordersApi } from '../../api/orders';
import { classifyTradingError } from '../../api/tradingErrors';
import { captureActiveBrokerSession } from '../../state/activeBrokerSession';
import { usePositionsState } from '../../state/positionsState';
import { useUserPreferences } from '../../state/userPreferences';
import { useUIState, type ActionSheetConfig } from '../../state/uiState';
import { isActiveSessionInvestorReadOnly, INVESTOR_READ_ONLY_MESSAGE } from '../../state/investorReadOnlySession';
import { assertLiveOrdersAllowed } from '../bar-replay/liveOrderGuard';
import { closePositionConfirmed } from '../trade/closePositionFlow';
import { showTradePositionAction, hideTradePositionActionHost } from '../trade/tradePositionActionHostController';
import { getActiveSltpUnavailableMessage, isExistingPositionModifyBackendLocked } from '../trade/tradeBackendCapabilities';
import {
  resolveClosePositionQuoteAvailability,
  resolveSessionQuoteActionAvailability,
  quoteActionBlockMessage,
} from '../../market/quoteIntegrity';
import { buildChartMarketOrderPayload } from './chartTradeActions';
import {
  createPositionActionGate, formatPositionLots, positionProfitDisplay, reverseConfirmedPosition,
  validatePositionIntent, validatePositionLevelIntent, positionControlKey, type ChartPositionScope, type ChartPositionAction
} from './chartPositionControls';
import { formatLivePositionPnl } from '../trade/livePositionMetrics';
import { getModifyPositionTicketState, subscribeModifyPositionTicket } from '../trade/modifyPositionCoordinator';
import { normalizeChartOverlaySymbol } from './chartOverlays/symbolUtils';
import { getRegisteredConversionQuotes } from '../../utils/currencyConversion';

// What the hook needs:
// - scope: which account, chart data and chart instance the positions belong to
// - active: the chart is on screen and running
// - quote: the latest price for the symbol; currency: the account currency
// - priceDigits: decimals to show for prices; volumeBounds: broker min / max / step volume
// - positions: the open positions; inject: runs a script inside the chart WebView
// - feedback: shows a message to the user
type Inputs = {
  scope: ChartPositionScope;
  active: boolean;
  quote?: Partial<QuoteItem>;
  currency?: string;
  priceDigits: number;
  volumeBounds: { minVolume?: number; maxVolume?: number; stepVolume?: number };
  positions?: readonly PositionItem[];
  inject: (script: string) => void;
  feedback: (title: string, message: string) => void;
  onCancelStopLevel?: (position: PositionItem, role: 'sl' | 'tp') => Promise<void>;
};

// Returns an error text when a volume cannot be traded with the broker's limits, or nothing when
// it is fine.
function volumeError(volume: number, bounds: Inputs['volumeBounds']): string | undefined {
  const { minVolume: min, maxVolume: max, stepVolume: step } = bounds;

  // The broker's limits are missing or broken.
  if (!(min && min > 0 && max && max >= min && step && step > 0)) return 'Broker volume limits and step are unavailable.';

  // The volume is below the minimum, above the maximum, or not a whole number of volume steps.
  if (volume < min || volume > max || Math.abs(volume / step - Math.round(volume / step)) > 1e-7) {
    return 'The remaining volume does not satisfy the current broker order limits and volume step.';
  }
}

// Compact structural scope key avoiding per-render and per-callback JSON.stringify allocations.
function buildPositionScopeKey(scope: ChartPositionScope): string {
  return `${scope.sessionScope}|${scope.dataContextSig}|${scope.chartGeneration}|${scope.symbol}`;
}

// Handles position actions coming from the chart WebView. Returns two functions:
// handle (for a tap on a position button) and validateDrag (for dragging an SL/TP line).
/** Native services own every authenticated operation; the WebView sends intents only. */
export function useChartPositionControls(inputs: Inputs) {
  // useRef is a box that keeps a value between redraws without causing a redraw. It always holds
  // the newest inputs, so later async steps read fresh data.
  const latest = useRef(inputs);
  latest.current = inputs;

  // The "gate" allows only one running action per position and ignores repeated requests.
  // Lazily initialized once so re-renders of ChartScreenInner never allocate throwaway gates.
  const gateRef = useRef<ReturnType<typeof createPositionActionGate> | null>(null);
  if (!gateRef.current) {
    gateRef.current = createPositionActionGate();
  }
  const gate = gateRef.current;

  // The id of the SL/TP edit screen this hook opened, so it can close it later.
  const modifyHostRevision = useRef<number | null>(null);

  // Retained per-ticket subscription map so opening/closing 1 ticket diffs add/remove instead of
  // tearing down and rebuilding all 2N listeners for every open position.
  const positionSubscriptionsRef = useRef<Map<string, () => void>>(new Map());
  const positionSubscriptionsScopeKeyRef = useRef<string>('');

  // Compact structural keys avoiding per-render JSON.stringify allocations.
  const scopeKey = buildPositionScopeKey(inputs.scope);
  const ticketSignature = useMemo(() => {
    const rows = inputs.positions;
    if (!rows || rows.length === 0) return '';
    let sig = '';
    for (let i = 0; i < rows.length; i += 1) {
      sig += `${rows[i].id}:${rows[i].symbol}|`;
    }
    return sig;
  }, [inputs.positions]);

  // useEffect runs after the screen is drawn; the function it returns cleans up. When the account
  // or chart changes (or the screen closes), hide the position menu and close the SL/TP edit
  // screen this hook opened.
  useEffect(() => () => {
    useUIState.getState().hideChartActionSheet();
    if (modifyHostRevision.current !== null) hideTradePositionActionHost(modifyHostRevision.current);
    modifyHostRevision.current = null;
  }, [scopeKey]);

  // Clear all retained ticket subscriptions on unmount.
  useEffect(() => () => {
    const activeSubs = positionSubscriptionsRef.current;
    activeSubs.forEach(unsubscribe => unsubscribe());
    activeSubs.clear();
    positionSubscriptionsScopeKeyRef.current = '';
  }, []);

  // Keep the WebView told about each position's SL/TP edit state and running actions.
  useEffect(() => {
    const activeSubs = positionSubscriptionsRef.current;

    // The chart is hidden: detach any retained listeners.
    if (!inputs.active) {
      if (activeSubs.size > 0) {
        activeSubs.forEach(unsubscribe => unsubscribe());
        activeSubs.clear();
      }
      positionSubscriptionsScopeKeyRef.current = '';
      return;
    }

    // Scope changed (account/symbol/timeframe/generation): reset all retained listeners for the new scope.
    if (positionSubscriptionsScopeKeyRef.current !== scopeKey) {
      if (activeSubs.size > 0) {
        activeSubs.forEach(unsubscribe => unsubscribe());
        activeSubs.clear();
      }
      positionSubscriptionsScopeKeyRef.current = scopeKey;
    }

    const normalizedScopeSymbol = normalizeChartOverlaySymbol(inputs.scope.symbol);
    const matchingPositions = (inputs.positions ?? []).filter(
      row => normalizeChartOverlaySymbol(row.symbol) === normalizedScopeSymbol,
    );

    const nextSubKeys = new Set<string>();
    for (let i = 0; i < matchingPositions.length; i += 1) {
      nextSubKeys.add(`${matchingPositions[i].id}|${matchingPositions[i].symbol}`);
    }

    // Unsubscribe only tickets that closed or left this chart symbol.
    activeSubs.forEach((unsubscribe, key) => {
      if (!nextSubKeys.has(key)) {
        unsubscribe();
        activeSubs.delete(key);
      }
    });

    const initialScripts: string[] = [];

    // Subscribe only newly added positions for this scope and batch their initial state updates.
    for (let i = 0; i < matchingPositions.length; i += 1) {
      const position = matchingPositions[i];
      const subKey = `${position.id}|${position.symbol}`;
      if (activeSubs.has(subKey)) continue;

      const buildModificationScript = (): string | null => {
        const owner = latest.current;

        // Skip when the chart changed, is hidden, or another account is now logged in.
        if (buildPositionScopeKey(owner.scope) !== scopeKey || !owner.active
          || captureActiveBrokerSession()?.session.cacheNamespace !== owner.scope.sessionScope) return null;

        // Read the SL/TP edit state: still running, or finished with an error.
        const state = getModifyPositionTicketState(position.id);
        const pending = state.mutationInFlight || state.phase === 'pending' || state.phase === 'reconciling';
        const error = state.lastResult?.error;

        // Error text for the user: the broker's error, or a note that the change was not
        // confirmed.
        const message = error ? classifyTradingError(error, { action: 'modify-position' }).message
          : ['unknown', 'changed_elsewhere', 'position_unavailable', 'rate_limited'].includes(state.phase)
            ? 'SL/TP was not confirmed. The latest broker levels were retained.' : undefined;

        return `if(typeof updatePositionControlState==='function')updatePositionControlState(${JSON.stringify({
          ...owner.scope, positionId: position.id, symbol: position.symbol,
          positionKey: positionControlKey(owner.scope.sessionScope, position.id, position.symbol),
          source: 'modification', state: pending ? 'pending' : state.phase === 'saved' || state.phase === 'idle' ? 'success' : 'error', message,
        })});`;
      };

      const publish = () => {
        const script = buildModificationScript();
        if (script) latest.current.inject(`${script}true;`);
      };

      // Run the function above every time the SL/TP edit state of this position changes.
      const unsubscribe = subscribeModifyPositionTicket(position.id, publish);
      const buildTradeStateScript = (): string | null => {
        const owner = latest.current;

        // Skip when the chart is hidden, changed, or another account is now logged in.
        if (!owner.active || buildPositionScopeKey(owner.scope) !== scopeKey
          || captureActiveBrokerSession()?.session.cacheNamespace !== owner.scope.sessionScope) return null;

        const key = positionControlKey(owner.scope.sessionScope, position.id, position.symbol);

        return `if(typeof updatePositionControlState==='function')updatePositionControlState(${JSON.stringify({
          ...owner.scope, positionId: position.id, symbol: position.symbol, positionKey: key,
          source: 'position-mutation', state: gate.isBusy(key) ? 'pending' : 'success',
        })});`;
      };

      const publishTradeState = () => {
        const script = buildTradeStateScript();
        if (script) latest.current.inject(`${script}true;`);
      };

      // Run it every time the gate starts or ends an action for this position.
      const unsubscribeGate = gate.subscribe(positionControlKey(inputs.scope.sessionScope, position.id, position.symbol), publishTradeState);

      // Batch initial per-position control updates into one WebView bridge call so adding a trade
      // with 50-150 open positions does not fire 100-300 synchronous `injectJavaScript` crossings.
      const initialMod = buildModificationScript();
      if (initialMod) initialScripts.push(initialMod);
      const initialTrade = buildTradeStateScript();
      if (initialTrade) initialScripts.push(initialTrade);

      activeSubs.set(subKey, () => { unsubscribe(); unsubscribeGate(); });
    }

    if (initialScripts.length > 0) {
      latest.current.inject(`${initialScripts.join('\n')}\ntrue;`);
    }
  }, [gate, scopeKey, ticketSignature, inputs.active]);

  // Processes one action request from the WebView. useCallback keeps the same function between
  // redraws.
  const handle = useCallback((raw: Record<string, unknown>) => {
    // Take a copy of the inputs as they are at the time of the tap.
    const owner = { ...latest.current, scope: { ...latest.current.scope } };

    // Ignore the tap when the chart is hidden or the logged-in account differs from the chart's.
    if (!owner.active || captureActiveBrokerSession()?.session.cacheNamespace !== owner.scope.sessionScope) return;

    // Check the request: it must match this chart and point at a real open position.
    const intent = validatePositionIntent(raw, owner.scope, usePositionsState.getState().positions);
    if (!intent) return;

    // The same request was already handled, or this position already has an action running:
    // tell the WebView with an error state and stop.
    if (!gate.claim(intent)) {
      owner.inject(`if(typeof updatePositionControlState==='function')updatePositionControlState(${JSON.stringify({
        ...intent,
        state: 'error', message: 'This position already has a pending action, or this request has already been handled.',
      })});true;`);

      return;
    }

    // The position the user works on. It can change when the user picks one from a group menu.
    let selectedId = intent.positionId;
    let selectedSymbol = intent.symbol;

    // True while the chart is still on screen, still the same chart, and the same account is
    // logged in.
    const ownerScopeKey = buildPositionScopeKey(owner.scope);
    const current = () => latest.current.active
      && buildPositionScopeKey(latest.current.scope) === ownerScopeKey
      && captureActiveBrokerSession()?.session.cacheNamespace === owner.scope.sessionScope;

    // Finds the selected position in the latest position list, or throws an error when the chart
    // or account changed or the position is no longer open.
    const resolve = (): PositionItem => {
      if (!current()) throw new Error('The chart or account changed.');
      const position = usePositionsState.getState().positions.find(row => row.id === selectedId && row.symbol === selectedSymbol);
      if (!position || position.volume <= 0) throw new Error('This position is no longer open.');

      return position;
    };

    // Sends a state for this request to the WebView (only while the chart is still current).
    const status = (state: 'pending' | 'success' | 'error', message?: string) => {
      if (!current()) return;
      owner.inject(`if(typeof updatePositionControlState==='function')updatePositionControlState(${JSON.stringify({ ...intent, state, message })});true;`);
    };

    // Shows an error: marks the request as failed in the WebView and shows a message to the user.
    const report = (error: unknown) => {
      if (!current()) return;

      // A reverse can fail after the close worked; that case gets its own title and text. Other
      // errors use their own text, or a trading error text from the broker error.
      const replacementFailure = error && typeof error === 'object' && 'replacementFailure' in error
        ? (error as { replacementFailure: unknown }).replacementFailure : undefined;
      const result = replacementFailure !== undefined ? {
        title: 'Replacement Order Failed',
        message: `Position closed, but the replacement order failed: ${classifyTradingError(replacementFailure, { action: 'place-order' }).message}`,
      } : error instanceof Error ? { title: 'Position Action', message: error.message }
        : classifyTradingError(error, { action: 'place-order' });

      status('error', result.message);
      latest.current.feedback(result.title, result.message);
    };

    // Returns the latest price for opening/modifying, or throws when not executable.
    const quote = () => {
      const value = latest.current.quote;
      const availability = resolveSessionQuoteActionAvailability(value);
      if (!availability.allowed) throw new Error(quoteActionBlockMessage(availability));

      return value;
    };

    // Risk-reducing close allows stale local quotes so traders are never trapped on Chart.
    const closeQuote = () => {
      const value = latest.current.quote;
      const availability = resolveClosePositionQuoteAvailability(value);
      if (!availability.allowed) throw new Error(quoteActionBlockMessage(availability));

      return value;
    };

    // Throws when trading is not allowed now: the chart or account changed, the account is
    // read-only (investor login), an SL/TP edit for this position is still running, or no usable
    // price.
    const assertTrading = (forClose = false) => {
      assertLiveOrdersAllowed('chart-position-controls');
      if (!current()) throw new Error('The chart or account changed.');
      if (isActiveSessionInvestorReadOnly()) throw new Error(INVESTOR_READ_ONLY_MESSAGE);
      const ticketState = getModifyPositionTicketState(selectedId);
      if (ticketState.mutationInFlight || ticketState.phase === 'pending' || ticketState.phase === 'reconciling') {
        throw new Error('Wait for this position’s pending SL/TP modification.');
      }
      if (forClose) {
        closeQuote();
      } else {
        quote();
      }
    };

    // Why SL/TP cannot be changed, or nothing when it can: the server does not allow it right now,
    // or the position ticket number is too big to send safely.
    const modifyReason = () => isExistingPositionModifyBackendLocked()
      ? getActiveSltpUnavailableMessage() : !Number.isSafeInteger(Number(selectedId))
        ? 'The current modification API requires a safe integer ticket; this broker ticket cannot be converted safely.'
        : undefined;

    // Places a market order (buy or sell at the current price) with the same symbol and volume as
    // the position.
    const order = async (position: PositionItem, side: 'buy' | 'sell') => {
      if (!current()) return;

      // Check trading is allowed and the volume fits the broker's limits.
      assertTrading();
      const error = volumeError(position.volume, latest.current.volumeBounds);
      if (error) throw new Error(error);

      // Make sure the same account is still logged in, then send the order.
      const capture = captureActiveBrokerSession();
      if (!capture || capture.session.cacheNamespace !== intent.sessionScope) throw new Error('The account changed.');
      await ordersApi.placeMarketOrder(buildChartMarketOrderPayload({
        accountLogin: capture.session.accountLogin, symbol: position.symbol, side, volume: position.volume,
      }));
    };

    // Runs one action on the selected position, through the gate (one action per position at a
    // time).
    const execute = (action: ChartPositionAction) => {
      const work = async () => {
        // Ask the user to confirm: always for reverse; for close and add only when one-click
        // trading is not turned on.
        const oneClickState = useUserPreferences.getState();
        const isOneClickTradingActive =
          oneClickState.oneClickAccepted && oneClickState.oneClickDisclaimerAccepted !== false;
        if (['close', 'add', 'reverse'].includes(action)
          && (action === 'reverse' || !isOneClickTradingActive)) {
          const selected = resolve();
          const message = action === 'reverse'
            ? 'Close this exact position, wait for broker confirmation, then place the opposite trade using its remaining volume. The replacement can fail after the close succeeds.'
            : `${action === 'close' ? 'Close' : 'Add'} ${selected.side.toUpperCase()} ${formatPositionLots(selected.volume, latest.current.volumeBounds.stepVolume)} ${selected.symbol}?`;

          // Show the confirm dialog and wait for the answer. Closing the dialog counts as
          // "Cancel".
          const approved = await new Promise<boolean>(answer => Alert.alert(action === 'reverse' ? 'Reverse position' : 'Confirm position action', message, [
            { text: 'Cancel', style: 'cancel', onPress: () => answer(false) },
            { text: 'Confirm', onPress: () => answer(true) },
          ], { cancelable: true, onDismiss: () => answer(false) }));

          // The user cancelled, or the chart changed while the dialog was open.
          if (!approved || !current()) return;
        }

        // Get the latest data for the position.
        const position = resolve();

        // Share: show a preview of the position (symbol, side, lots, entry price, floating P/L)
        // and let the user share it with another app. No account ids are included.
        if (action === 'share') {
          const profit = positionProfitDisplay(position, latest.current.quote, Date.now(), latest.current.currency, getRegisteredConversionQuotes());
          const data = `${position.symbol} ${position.side.toUpperCase()} ${formatPositionLots(position.volume, latest.current.volumeBounds.stepVolume)} lots\nEntry ${position.openPrice.toFixed(2)}\nFloating P/L ${profit.estimated ? '≈' : ''}${profit.value === null ? 'Unavailable' : formatLivePositionPnl(profit.value)} ${latest.current.currency || '(currency unavailable)'}`;

          // Explicit preview contains display data only, never session/account identifiers.
          await new Promise<void>((resolvePreview) => Alert.alert('Share position preview', data, [
            { text: 'Cancel', style: 'cancel', onPress: () => resolvePreview() },
            { text: 'Share', onPress: () => { if (current()) void Share.share({ message: data }).then(() => resolvePreview(), error => { report(error); resolvePreview(); }); else resolvePreview(); } },
          ], { cancelable: true, onDismiss: resolvePreview }));

          return;
        }

        // All other actions need trading to be allowed (risk-reducing close uses closeQuote).
        assertTrading(action === 'close');

        // Take profit / stop loss: open the SL/TP edit screen, unless SL/TP changes are not
        // possible now.
        if (action === 'tp' || action === 'sl') {
          const reason = modifyReason();
          if (reason) throw new Error(reason);
          modifyHostRevision.current = showTradePositionAction('modify', position.id, action);

          return;
        }

        // Close: close the position (never blocked by stale local quote blips).
        if (action === 'close') await closePositionConfirmed(position, { quote: closeQuote() });

        // Add: open another trade with the same side and volume.
        if (action === 'add') await order(position, position.side);

        // Reverse: close the position, then open the opposite side with the same volume.
        if (action === 'reverse') {
          // Validate replacement volume before risking the confirmed close.
          const error = volumeError(position.volume, latest.current.volumeBounds);
          if (error) throw new Error(error);
          await reverseConfirmedPosition({
            close: () => closePositionConfirmed(position, { quote: quote() }),
            isCurrent: current,
            openOpposite: () => order(position, position.side === 'buy' ? 'sell' : 'buy'),
          });
        }
      };

      // Show "pending" in the WebView, run the work through the gate, then show success or the
      // error.
      status('pending');
      void gate.run(positionControlKey(intent.sessionScope, selectedId, selectedSymbol), work).then(() => status('success'), report);
    };

    // Checks the position still exists, then runs the action; any error is reported.
    const confirm = (action: ChartPositionAction) => {
      try {
        resolve();
        execute(action);
      } catch (error) { report(error); }
    };

    // Runs a direct Stop Loss or Take Profit cancellation for the selected open position through the gate.
    const executeCancelStopLevel = (role: 'sl' | 'tp') => {
      const work = async () => {
        const position = resolve();
        assertTrading();
        const reason = modifyReason();
        if (reason) throw new Error(reason);
        const cancelStopLevel = latest.current.onCancelStopLevel;
        if (typeof cancelStopLevel !== 'function') {
          throw new Error('SL/TP cancellation is unavailable right now.');
        }
        await cancelStopLevel(position, role);
      };

      status('pending');
      void gate.run(positionControlKey(intent.sessionScope, selectedId, selectedSymbol), work).then(() => status('success'), report);
    };

    // A direct action button was tapped: run it now.
    if (intent.action !== 'details') { confirm(intent.action); return; }

    // "details": open a menu (action sheet) with all actions for the selected position.
    const openDetails = () => {
      try {
        const position = resolve();

        // Work out why buttons must be disabled: read-only account, no usable price, SL/TP not
        // possible, or a volume the broker would not accept. Risk-reducing Close uses
        // resolveClosePositionQuoteAvailability so stale quotes never trap users.
        const availability = resolveSessionQuoteActionAvailability(owner.quote);
        const closeAvailability = resolveClosePositionQuoteAvailability(owner.quote);
        const tradingReason = isActiveSessionInvestorReadOnly() ? INVESTOR_READ_ONLY_MESSAGE
          : !availability.allowed ? quoteActionBlockMessage(availability) : undefined;
        const closeReason = isActiveSessionInvestorReadOnly() ? INVESTOR_READ_ONLY_MESSAGE
          : !closeAvailability.allowed ? quoteActionBlockMessage(closeAvailability) : undefined;
        const modifyDisabled = tradingReason || modifyReason();
        const addDisabled = tradingReason || volumeError(position.volume, owner.volumeBounds);

        // Add the P/L to the title only when it is an estimate (normally it is the server value).
        const profit = positionProfitDisplay(position, owner.quote, Date.now(), owner.currency, getRegisteredConversionQuotes());
        const estimateDetails = profit.estimated && profit.value !== null
          ? ` · Estimated P/L ${formatLivePositionPnl(profit.value)} ${owner.currency || '(currency unavailable)'}` : '';

        // Builds one menu row. A disabled row shows the reason under its label. Close is shown in
        // red.
        const row = (action: ChartPositionAction, label: string, disabledReason?: string, subtitle?: string): ActionSheetConfig['actions'][number] => ({
          label, disabled: Boolean(disabledReason), subtitle: disabledReason || subtitle,
          danger: action === 'close', onPress: () => confirm(action),
        });

        const cancelStopRows: ActionSheetConfig['actions'] = [];
        if (typeof owner.onCancelStopLevel === 'function') {
          const levelDigits = Math.max(2, Number.isFinite(owner.priceDigits) ? owner.priceDigits : 2);
          if (typeof position.sl === 'number' && Number.isFinite(position.sl) && position.sl > 0) {
            cancelStopRows.push({
              label: 'Cancel Stop Loss',
              disabled: Boolean(modifyDisabled),
              subtitle: modifyDisabled || `Remove SL (${position.sl.toFixed(levelDigits)})`,
              danger: true,
              onPress: () => executeCancelStopLevel('sl'),
            });
          }
          if (typeof position.tp === 'number' && Number.isFinite(position.tp) && position.tp > 0) {
            cancelStopRows.push({
              label: 'Cancel Take Profit',
              disabled: Boolean(modifyDisabled),
              subtitle: modifyDisabled || `Remove TP (${position.tp.toFixed(levelDigits)})`,
              danger: true,
              onPress: () => executeCancelStopLevel('tp'),
            });
          }
        }

        // Show the menu: title with symbol, side, lots and ticket; rows for take profit, stop loss,
        // conditional cancel SL/TP, close, share, add and reverse. The chosen action runs after the menu has closed.
        useUIState.getState().showChartActionSheet({
          title: `Position actions · ${position.symbol} · ${position.side.toUpperCase()} ${formatPositionLots(position.volume, owner.volumeBounds.stepVolume)} · ${position.id}${estimateDetails}`,
          detent: 'adaptive', runActionAfterClose: true,
          actions: [row('tp', 'Take profit', modifyDisabled, position.tp ? position.tp.toFixed(2) : 'Add take profit'),
          row('sl', 'Stop loss', modifyDisabled, position.sl ? position.sl.toFixed(2) : 'Add stop loss'),
          ...cancelStopRows,
          row('close', 'Close position', closeReason), row('share', 'Share position'),
          row('add', 'Add same volume', addDisabled, 'Submit one additional market order'),
          row('reverse', 'Reverse position', addDisabled, 'Confirmed close, then opposite market order')],
        });

        // The menu opened: mark the request as done in the WebView.
        status('success');
      } catch (error) { report(error); }
    };

    // Several positions share one line on the chart: first show a list to pick one.
    if (intent.groupPositionIds && intent.groupPositionIds.length > 1) {
      const positions = usePositionsState.getState().positions;
      const group = intent.groupPositionIds.map(id => positions.find(position => position.id === id));

      // If any position in the group closed or changed, ask the user to open the group again.
      if (group.some(position => !position || !validatePositionIntent({
        ...intent, positionId: position.id,
        symbol: position.symbol, positionKey: positionControlKey(intent.sessionScope, position.id, position.symbol)
      }, owner.scope, positions))) {
        report(new Error('The position group changed. Open it again.')); return;
      }

      // Show a searchable list: one row per position with side, lots, P/L, ticket and entry price.
      useUIState.getState().showChartActionSheet({
        title: `${owner.scope.symbol} · Open positions`, detent: 'adaptive', searchable: true, runActionAfterClose: true,
        actions: group.map(position => {
          const row = position!; const profit = positionProfitDisplay(row, latest.current.quote, Date.now(), owner.currency, getRegisteredConversionQuotes());

          return {
            label: `${row.side.toUpperCase()} ${formatPositionLots(row.volume, owner.volumeBounds.stepVolume)} · ${profit.estimated ? '≈' : ''}${profit.value === null ? '—' : formatLivePositionPnl(profit.value)} ${owner.currency || ''}`,
            subtitle: `Position ${row.id} · Entry ${row.openPrice.toFixed(2)}`,

            // Picking a row selects that position and opens its action menu.
            onPress: () => { selectedId = row.id; selectedSymbol = row.symbol; openDetails(); }
          };
        }),
      });

      status('success');

      // A single position: open its action menu at once.
    } else openDetails();
  }, [gate]);

  // Checks a drag of an SL/TP line on the chart. Returns true when the drag is allowed.
  const validateDrag = useCallback((raw: Record<string, unknown>) => {
    const state = latest.current;

    // Not allowed when the chart is hidden or another account is logged in.
    if (!state.active || captureActiveBrokerSession()?.session.cacheNamespace !== state.scope.sessionScope) return false;

    // Check the drag request; refuse it when SL/TP changes are not possible now, an edit or
    // reconciliation is already running for this position, the account is read-only, or the ticket is too big.
    const intent = validatePositionLevelIntent(raw, state.scope, usePositionsState.getState().positions);
    const ticketState = intent ? getModifyPositionTicketState(intent.positionId) : null;
    if (!intent || isExistingPositionModifyBackendLocked()
      || ticketState?.mutationInFlight || ticketState?.phase === 'pending' || ticketState?.phase === 'reconciling'
      || gate.isBusy(intent.positionKey)
      || isActiveSessionInvestorReadOnly() || !Number.isSafeInteger(Number(intent.positionId))) return false;

    // When the finger lifts, the drop counts as a new request and must pass the gate once. Moves
    // before that are always allowed.
    return intent.phase === 'end' ? gate.claim({ ...intent, type: 'CHART_POSITION_ACTION', action: intent.levelRole }) : true;
  }, [gate]);

  // Give both functions to the chart screen in a stable memoized object.
  return useMemo(() => ({ handle, validateDrag }), [handle, validateDrag]);
}
