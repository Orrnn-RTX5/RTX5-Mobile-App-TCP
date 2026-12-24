// =============================================================================
// FILE: chartPositionControls.ts
//
// What this file does:
// Rules and helpers for the position controls drawn on the chart. A position is an open trade. The
// chart (inside a WebView, a small built-in browser) draws a line for each position with buttons:
// details, TP, SL, close, share, add and reverse. TP/SL are take profit / stop loss. The user can
// also drag the TP or SL line to a new price. Each tap or drag is sent to the app as a message
// ("intent"); this file checks those messages before the app acts on them.
//
// Main pieces, in order:
// 1. POSITION_ACTIONS and the types of a control, an action message and a drag message.
// 2. positionControlKey: one safe key per position.
// 3. formatPositionLots: the position size as text (lot = the trade size unit).
// 4. positionProfitDisplay: the P/L (profit/loss) to show, only as reported by the server.
// 5. validatePositionIntent and validatePositionLevelIntent: accept a message only if it belongs
//    to the current chart, account and position, and its values make sense.
// 6. createPositionActionGate: stops double runs; only one action at a time per position.
// 7. reverseConfirmedPosition: closes a position, then opens the opposite one.
//
// Used by the position controls hook (useChartPositionControls), the chart overlay builder and the
// chart screen.
// =============================================================================

// Position and quote types, the stale-quote time limit, the live P/L helper, and helpers for
// symbol names and drag keys.
import type { PositionItem, QuoteItem } from '../../domain/tradingModels';
import { MARKET_QUOTE_STALE_AFTER_MS } from '../../market/quotePolicy';
import { resolveLivePositionEquityPnl } from '../trade/livePositionMetrics';
import { resolvePositionPriceToAccountPnlFactor, type ConversionQuotesMap } from '../../utils/currencyConversion';
import { normalizeChartOverlaySymbol } from './chartOverlays/symbolUtils';
import { parseChartPositionStopDragKey } from './chartOverlays/positionStopDragKeys';

// The actions a position button on the chart can ask for.
export const POSITION_ACTIONS = ['details', 'tp', 'sl', 'close', 'share', 'add', 'reverse'] as const;

export type ChartPositionAction = typeof POSITION_ACTIONS[number];

// What makes a chart message current: the login session, the chart's data context, how many times
// the chart page was rebuilt, and the symbol. Messages from an older chart are ignored.
export type ChartPositionScope = Readonly<{
  sessionScope: string;
  dataContextSig: string;
  chartGeneration: number;
  symbol: string;
}>;

// What the app sends to the chart for one position's controls: ids, why changing or trading is
// blocked (if it is), and the text size.
export type ChartPositionControl = ChartPositionScope & {
  positionId: string;
  positionKey: string;
  modifyDisabledReason?: string;
  tradingDisabledReason?: string;
  fontScale: number;
};

// A button tap sent by the chart: the position, a request number, the action, and optionally a
// group of positions (for actions on several positions at once).
export type ChartPositionIntent = ChartPositionScope & {
  type: 'CHART_POSITION_ACTION';
  positionId: string;
  positionKey: string;
  requestId: number;
  action: ChartPositionAction;
  groupPositionIds?: string[];
};

// A TP or SL line drag sent by the chart: the drag step (start, move, end, cancel), which line,
// and the new price.
export type ChartPositionLevelIntent = ChartPositionScope & {
  type: 'CHART_TRADE_LINE_DRAG'; positionId: string; positionKey: string; requestId: number;
  dragKey: string; phase: 'start' | 'move' | 'end' | 'cancel'; levelRole: 'tp' | 'sl'; price: number;
};

// One key per position in a session, written as a small JSON list. The ticket number stays text,
// so very long broker ticket numbers are never changed.
// JSON tuples avoid delimiter collisions and never convert broker tickets to Number.
export const positionControlKey = (scope: string, id: string, symbol: string): string =>
  JSON.stringify([scope, id, symbol]);

/**
 * The position size as text, for example "0.01". Shows a dash when the size is missing or 0.
 */
export function formatPositionLots(volume: number, step?: number): string {
  if (!Number.isFinite(volume) || volume <= 0) return '—';

  const countSignificantDecimals = (num: number): number => {
    const fixed = num.toFixed(8).replace(/0+$/, '');
    const dotIndex = fixed.indexOf('.');
    return dotIndex === -1 ? 0 : fixed.length - dotIndex - 1;
  };

  const volumeDecimals = countSignificantDecimals(volume);

  // With a volume step (the smallest change allowed), use as many decimals as the step needs.
  // Without one, use the size's own decimals (at least 2). Never more than 8.
  const decimals = Number.isFinite(step) && step! > 0
    ? Math.min(8, Math.max(0, countSignificantDecimals(step!), Math.ceil(-Math.log10(step!))))
    : Math.min(8, Math.max(2, volumeDecimals));

  // Also keep every decimal the real size has, so it is never shown rounded.
  // Never round an actual remaining volume to the broker's order increment.
  return volume.toFixed(Math.max(decimals, volumeDecimals));
}

// Computes live tick-by-tick position P/L for the chart trade line and details sheet:
// 1. When a fresh live Bid (BUY) / Ask (SELL) tick is available, projects live P/L using the
//    broker-calibrated price-to-P/L factor (when the snapshot moved away from entry) or falls back
//    to the shared Trade-row live estimator (`resolveLivePositionPnl`) so newly opened trades at
//    entry price stream live from the very first tick.
// 2. When the quote is missing, stale, or missing the liquidation side, falls back to the
//    server-reported P/L snapshot.
export function positionProfitDisplay(
  position: PositionItem,
  quote?: Partial<QuoteItem>,
  now = Date.now(),
  accountCurrency?: string | null,
  conversionQuotes?: ConversionQuotesMap,
) {
  const reported = Number(position.pnl);

  // The server did not report a P/L for this position: return null so callers know no authoritative
  // baseline was present (chart labels fall back to live tick estimation when a quote is active).
  if (position.pnlReported === false || !Number.isFinite(reported)) {
    return { value: null, estimated: false };
  }

  // Canonical unrealized floating P/L (`profit + swap`, excluding entry commission already
  // settled into Balance at open) so Chart line, Trade Row, Top Header, Bottom Tab Badge,
  // and `Equity - Balance - Credit` agree to the exact cent.
  const commission = Number.isFinite(Number(position.commission)) ? Number(position.commission) : 0;
  const reportedFloating = reported - commission;

  const liquidation = position.side === 'buy' ? quote?.bid : quote?.ask;
  const hasLiquidation =
    typeof liquidation === 'number' && Number.isFinite(liquidation) && liquidation > 0;
  // Freshness: the latest valid timestamp among every field a quote may carry
  // must be recent. Explicit zero/invalid or too old timestamps are never
  // fresh. A quote carrying no timestamp at all is undated: the chart overlay
  // builder only passes those built from the current tick's live bid/ask, so
  // they are accepted here (still blocked by the stale/tradable flags below).
  const looseQuote = quote as unknown as Record<string, unknown> | undefined;
  const stampFields: unknown[] = [
    quote?.lastReceivedAt,
    quote?.lastTickAt,
    quote?.feedTickAt,
    quote?.lastPriceChangedAt,
    looseQuote?.receivedAt,
    looseQuote?.updatedAt,
    looseQuote?.quoteTime,
  ];
  const presentStamps = stampFields.filter((value) => value !== undefined && value !== null);
  const validStamps = presentStamps.filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
  const stamp = validStamps.length > 0 ? Math.max(...validStamps) : undefined;
  const fresh =
    quote?.stale !== true &&
    quote?.tradable !== false &&
    (presentStamps.length === 0 || (
      stamp !== undefined &&
      now - stamp >= -5_000 &&
      now - stamp <= MARKET_QUOTE_STALE_AFTER_MS
    ));

  if (fresh && hasLiquidation) {
    const direction = position.side === 'buy' ? 1 : -1;
    const currentPrice = Number(position.currentPrice);
    const openPrice = Number(position.openPrice);
    const hasCurrentPrice = Number.isFinite(currentPrice) && currentPrice > 0;
    const hasOpenPrice = Number.isFinite(openPrice) && openPrice > 0;

    // 1. Broker-calibrated live P/L when the position snapshot moved away from entry price.
    //    Skipped when the snapshot is an unpaired `'pnl'` fast-path update (profit refreshed
    //    without its price, `priceTimeMsc` cleared by positionsMapper) and bounded to
    //    within +/-25% of the theoretical converted factor when an explicit contract
    //    size is known, so a stale snapshot price can never inflate the live label.
    const calibrationPairTrusted = !(position.updateKind === 'pnl' && position.priceTimeMsc === undefined);
    if (calibrationPairTrusted && hasCurrentPrice && hasOpenPrice) {
      const delta = direction * (currentPrice - openPrice);
      const charges = (Number(position.swap) || 0) + commission;
      if (Math.abs(delta) > 1e-10) {
        const factor = (reported - charges) / delta;
        if (Number.isFinite(factor) && factor > 0) {
          let effectiveFactor = factor;
          const explicitContractSize = Number(position.contractSize);
          if (
            Number.isFinite(explicitContractSize) && explicitContractSize > 0
            && Number.isFinite(position.volume) && position.volume > 0
          ) {
            const theoretical = resolvePositionPriceToAccountPnlFactor({
              symbol: position.symbol,
              volume: position.volume,
              accountCurrency,
              quote: quote ? {
                bid: quote.bid,
                ask: quote.ask,
                contractSize: explicitContractSize,
                profitCurrency: quote.profitCurrency,
                baseCurrency: quote.baseCurrency,
                digits: quote.digits,
                point: quote.point,
              } : undefined,
              entryPrice: openPrice,
              targetPrice: liquidation,
              conversionQuotes,
            });
            if (
              theoretical?.converted && Number.isFinite(theoretical.factor) && theoretical.factor > 0
              && (factor < theoretical.factor * 0.75 || factor > theoretical.factor * 1.25)
            ) {
              effectiveFactor = theoretical.factor;
            }
          }
          if (liquidation === currentPrice) {
            return { value: reportedFloating, estimated: false };
          }

          return {
            value: reportedFloating + direction * (liquidation - currentPrice) * effectiveFactor,
            estimated: true,
          };
        }
      }
    }

    // 2. Newly opened trade at entry (currentPrice === openPrice) or uncalibrated snapshot:
    //    stream live P/L using the exact same canonical formula as TradePositionRow. Freshness was
    //    already verified above against `now`, so omit timestamp re-parsing inside `resolveLivePositionEquityPnl`.
    if (hasOpenPrice && (!hasCurrentPrice || liquidation !== currentPrice || liquidation !== openPrice)) {
      // Freshness was verified above against `now`; stamp the handoff quote as
      // received at `now` so the shared estimator (which now requires a dated
      // quote) accepts this already-verified live tick.
      const verifiedLiveQuote = { ...quote, lastReceivedAt: now, lastTickAt: undefined };
      const liveValue = resolveLivePositionEquityPnl(position, verifiedLiveQuote, now, accountCurrency, conversionQuotes);
      if (Number.isFinite(liveValue)) {
        return {
          value: liveValue,
          estimated: liveValue !== reportedFloating || liquidation !== currentPrice,
        };
      }
    }
  }

  // Fallback to the server's last reported canonical floating P/L when no fresh quote is available.
  return { value: reportedFloating, estimated: false };
}

/**
 * Checks a button message from the chart. Returns it as a typed message when it is valid, else
 * null (and the app ignores it).
 */
export function validatePositionIntent(raw: Record<string, unknown>, scope: ChartPositionScope,
  positions: readonly PositionItem[]): ChartPositionIntent | null {
  // Reject the message when: it is another kind of message; it comes from another session, data
  // context or chart build; it is for another symbol; the position id is missing or too long; the
  // request number is not a positive whole number; the action is unknown; the group list is broken
  // (not a list, too long, empty or too long ids, or repeated ids); or its key does not match.
  if (raw.type !== 'CHART_POSITION_ACTION' || !scope.sessionScope
    || raw.sessionScope !== scope.sessionScope || raw.dataContextSig !== scope.dataContextSig
    || raw.chartGeneration !== scope.chartGeneration || typeof raw.symbol !== 'string'
    || normalizeChartOverlaySymbol(raw.symbol) !== normalizeChartOverlaySymbol(scope.symbol)
    || typeof raw.positionId !== 'string' || !raw.positionId || raw.positionId.length > 256
    || !Number.isSafeInteger(raw.requestId) || Number(raw.requestId) <= 0
    || !POSITION_ACTIONS.includes(raw.action as ChartPositionAction)
    || (raw.groupPositionIds !== undefined && (!Array.isArray(raw.groupPositionIds) || raw.groupPositionIds.length > 5000
      || raw.groupPositionIds.some(id => typeof id !== 'string' || !id || id.length > 256)
      || new Set(raw.groupPositionIds).size !== raw.groupPositionIds.length))
    || raw.positionKey !== positionControlKey(scope.sessionScope, raw.positionId, raw.symbol)) return null;

  // The position must still be open and have a real open price and size.
  const position = positions.find(row => row.id === raw.positionId && row.symbol === raw.symbol);
  if (!position || !Number.isFinite(position.openPrice) || position.openPrice <= 0
    || !Number.isFinite(position.volume) || position.volume <= 0) return null;

  return raw as ChartPositionIntent;
}

/**
 * Checks a TP/SL drag message from the chart. Returns it as a typed message when valid, else null.
 */
export function validatePositionLevelIntent(raw: Record<string, unknown>, scope: ChartPositionScope,
  positions: readonly PositionItem[]): ChartPositionLevelIntent | null {
  // Must be a drag message with a known drag step.
  if (raw.type !== 'CHART_TRADE_LINE_DRAG' || !['start','move','end','cancel'].includes(String(raw.phase))) return null;

  // Run the same checks as for a button tap, with "tp" or "sl" as the action.
  const intent = validatePositionIntent({ ...raw, type:'CHART_POSITION_ACTION', action:raw.levelRole }, scope, positions);

  // The drag key must point to the same position and the same line. Non-cancel phases
  // require a strictly positive finite price; a cancel message may arrive with price 0.
  const target = parseChartPositionStopDragKey(raw.dragKey);
  const isCancelPhase = raw.phase === 'cancel';
  if (!intent || !target || target.positionId !== intent.positionId || target.kind !== intent.action
    || (!isCancelPhase && (typeof raw.price !== 'number' || !Number.isFinite(raw.price) || raw.price <= 0))) return null;

  return raw as ChartPositionLevelIntent;
}

// Builds a gate that guards position actions. It remembers which requests already ran (so a
// message sent twice runs once) and which positions are busy (so two actions never run on the same
// position at once). Screens can listen to a position's busy state to show a spinner.
/** Independent from React ticks; one busy mutation per scoped ticket. */
export function createPositionActionGate() {
  // Requests already accepted, positions with a running action, listeners per position, and the
  // chart scope the seen list belongs to.
  const seen = new Set<string>();
  const busy = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();
  let requestScope = '';

  // Tells the listeners of one position that its busy state changed.
  const publish = (key: string) => listeners.get(key)?.forEach(listener => listener());

  return {
    // True while an action runs for this position.
    isBusy: (key: string) => busy.has(key),

    // Listen to one position's busy state. Returns a function that stops listening.
    subscribe(key: string, listener: () => void) {
      const group = listeners.get(key) ?? new Set<() => void>();
      group.add(listener); listeners.set(key, group);

      return () => { group.delete(listener); if (!group.size) listeners.delete(key); };
    },

    // Accepts a new request once. Returns false when it is a repeat or the position is busy.
    claim(intent: ChartPositionIntent): boolean {
      const nextScope = JSON.stringify([intent.sessionScope, intent.dataContextSig, intent.chartGeneration]);

      // A new chart scope (new session, data or chart build): forget the old request numbers.
      if (nextScope !== requestScope) { seen.clear(); requestScope = nextScope; }
      const requestKey = JSON.stringify([intent.sessionScope, intent.dataContextSig, intent.chartGeneration, intent.requestId]);
      if (seen.has(requestKey) || busy.has(intent.positionKey)) return false;
      seen.add(requestKey);

      return true;
    },

    // Runs the work for one position, marked busy until it ends (even when it fails). Fails at
    // once if another action is still running for that position.
    async run<T>(key: string, work: () => Promise<T>): Promise<T> {
      if (busy.has(key)) throw new Error('A position action is already pending.');
      busy.add(key);
      publish(key);
      try { return await work(); } finally { busy.delete(key); publish(key); }
    },
  };
}

/**
 * Reverse a position after the user confirmed: close it, then open the same size in the other
 * direction. If the chart changed meanwhile, the new order is not sent.
 */
export async function reverseConfirmedPosition(deps: {
  close: () => Promise<void>; isCurrent: () => boolean; openOpposite: () => Promise<void>;
}): Promise<void> {
  await deps.close();
  if (!deps.isCurrent()) return;

  // The close worked but the new order failed: raise a clear error that says so, keeping the
  // broker's reason.
  try { await deps.openOpposite(); } catch (error) {
    const failure: Error & { replacementFailure?: unknown } = new Error(
      `Position closed, but the replacement order failed: ${error instanceof Error ? error.message : 'Broker rejected the order.'}`,
    );

    failure.replacementFailure = error;
    throw failure;
  }
}
