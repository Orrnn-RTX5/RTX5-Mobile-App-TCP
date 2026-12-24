/**
 * Phase 2: 100% In-Memory Simulated Paper Trading Broker for Bar Replay.
 *
 * Zero network calls, zero trade persistence, completely discarded on replay exit.
 *
 * Parity rules:
 * - Bid OHLC candles + fixed/overridden spread: bid = close, ask = close + spread,
 *   askOpen/High/Low = open/high/low + spread.
 * - Market BUY fills at ask, SELL at bid. Opening commission debited immediately.
 * - Per-base-bar sequential evaluation (`syncFromBar(baseBar)`):
 *   1. SL/TP on pre-existing positions (conservative tie-break: SL wins if both hit).
 *   2. Pending orders (BUY_LIMIT / SELL_LIMIT / BUY_STOP / SELL_STOP) with gap fills
 *      and free-margin check; newly filled positions do NOT evaluate SL/TP on the same bar.
 *   3. Mark-to-market revaluation + equity/margin/peakEquity/maxDrawdown updates.
 * - Partial & full close with minVolume remaining validation and proportional commission.
 * - Full `ReplaySessionSummary` including profit factor (Infinity / null edge cases).
 */

import { isReplayTradingAllowedWhilePaused } from './flags';
import {
  createDefaultReplayOverrides,
  DEFAULT_REPLAY_INITIAL_BALANCE,
  DEFAULT_REPLAY_LEVERAGE,
  DEFAULT_REPLAY_SPREAD_POINTS,
  isCurrencyEquivalent,
  parseSymbolBaseQuote,
} from './symbolMath';
import type {
  ReplayBrokerOverrides,
  ReplayCandle,
  ReplayPriceQuote,
  ReplaySessionSummary,
  ReplaySymbolSnapshot,
  ReplayTimeframe,
  SimulatedAccountMetrics,
  SimulatedClosedTrade,
  SimulatedPendingOrder,
  SimulatedPendingOrderType,
  SimulatedPosition,
  SimulatedSide,
} from './types';

export { DEFAULT_REPLAY_INITIAL_BALANCE, DEFAULT_REPLAY_LEVERAGE, DEFAULT_REPLAY_SPREAD_POINTS };

export const REPLAY_MAX_RETAINED_CLOSED_TRADES = 200;
export const REPLAY_STOP_OUT_MARGIN_LEVEL_PERCENT = 50;

type ConversionMode = 'quote_account' | 'base_account' | 'cross';

function roundMoney(value: number): number {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function getVolumePrecision(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 2;
  const s = step.toString().toLowerCase();
  if (s.includes('e-')) {
    const exp = Number(s.split('e-')[1]);
    return Number.isFinite(exp) ? Math.min(8, Math.max(0, exp)) : 2;
  }
  const dot = s.indexOf('.');
  return dot >= 0 ? Math.min(8, s.length - dot - 1) : 0;
}

export class SimulatedReplayBroker {
  private readonly snapshot: ReplaySymbolSnapshot;
  private readonly conversionMode: ConversionMode;
  private readonly volumePrecision: number;
  private readonly volumeTolerance: number;

  private overrides: ReplayBrokerOverrides;
  private timeframe?: ReplayTimeframe;

  private balance: number;
  private peakEquity: number;
  private maxDrawdown = 0;
  private maxDrawdownPercent = 0;

  private quote: ReplayPriceQuote | null = null;
  private positions: SimulatedPosition[] = [];
  private pendingOrders: SimulatedPendingOrder[] = [];
  private closedTrades: SimulatedClosedTrade[] = [];
  private realizedPnLTotal = 0;
  private totalClosedTradesCount = 0;
  private winningTradesCount = 0;
  private losingTradesCount = 0;
  private grossProfitTotal = 0;
  private grossLossTotal = 0;
  private closedCommissionTotal = 0;
  private closedTradesVersion = 0;
  private cachedClosedTradesCopy: SimulatedClosedTrade[] = [];
  private cachedClosedTradesCopyVersion = -1;
  private nextSeq = 1;

  constructor(
    snapshot: ReplaySymbolSnapshot,
    overrides?: Partial<ReplayBrokerOverrides>,
    timeframe?: ReplayTimeframe,
  ) {
    this.snapshot = { ...snapshot };
    this.overrides = createDefaultReplayOverrides(overrides);
    this.timeframe = timeframe;
    this.balance = roundMoney(this.overrides.initialBalance);
    this.peakEquity = this.balance;

    this.volumePrecision = getVolumePrecision(this.snapshot.volumeStep);
    this.volumeTolerance = 1 / 10 ** (this.volumePrecision + 2);

    const parsed = parseSymbolBaseQuote(this.snapshot.symbol);
    if (!parsed) {
      this.conversionMode = 'quote_account';
    } else if (isCurrencyEquivalent(parsed.quote, this.snapshot.accountCurrency)) {
      this.conversionMode = 'quote_account';
    } else if (isCurrencyEquivalent(parsed.base, this.snapshot.accountCurrency)) {
      this.conversionMode = 'base_account';
    } else {
      this.conversionMode = 'cross';
    }
  }

  setTimeframe(tf: ReplayTimeframe): void {
    this.timeframe = tf;
  }

  getSymbolSnapshot(): ReplaySymbolSnapshot {
    return { ...this.snapshot };
  }

  getOverrides(): ReplayBrokerOverrides {
    return { ...this.overrides };
  }

  getQuote(): ReplayPriceQuote | null {
    return this.quote ? { ...this.quote } : null;
  }

  getPositions(): SimulatedPosition[] {
    return this.positions.map((p) => ({ ...p }));
  }

  getPendingOrders(): SimulatedPendingOrder[] {
    return this.pendingOrders.map((o) => ({ ...o }));
  }

  getClosedTrades(): SimulatedClosedTrade[] {
    if (this.cachedClosedTradesCopyVersion !== this.closedTradesVersion) {
      this.cachedClosedTradesCopy = this.closedTrades.map((t) => ({ ...t }));
      this.cachedClosedTradesCopyVersion = this.closedTradesVersion;
    }
    return this.cachedClosedTradesCopy;
  }

  getEffectiveSpreadPoints(): number {
    const raw =
      this.overrides.spreadPointsOverride !== null
        ? this.overrides.spreadPointsOverride
        : this.snapshot.spreadPoints;
    return Math.max(0, Math.round(Number.isFinite(raw) ? raw : DEFAULT_REPLAY_SPREAD_POINTS));
  }

  getEffectiveLeverage(): number {
    const raw =
      this.overrides.leverageOverride !== null
        ? this.overrides.leverageOverride
        : this.snapshot.leverage;
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REPLAY_LEVERAGE;
  }

  getEffectiveCommissionPerLot(): number {
    const raw =
      this.overrides.commissionPerLotOverride !== null
        ? this.overrides.commissionPerLotOverride
        : this.snapshot.commissionPerLot;
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }

  private getPointSize(): number {
    return 10 ** -this.snapshot.digits;
  }

  private getSpreadPrice(): number {
    return this.getEffectiveSpreadPoints() * this.getPointSize();
  }

  private roundPrice(price: number): number {
    return Number(price.toFixed(this.snapshot.digits));
  }

  private assertTradingAllowed(isPlaying: boolean, bypassPauseGuard = false): void {
    if (bypassPauseGuard) return;
    if (!isPlaying && !isReplayTradingAllowedWhilePaused()) {
      throw new Error('Simulated trading is only available while replay is playing');
    }
  }

  private normalizeAndValidateVolume(rawVolume: number): number {
    if (!Number.isFinite(rawVolume) || rawVolume <= 0) {
      throw new Error('Order volume must be a positive number');
    }
    const min = this.snapshot.minVolume;
    const max = this.snapshot.maxVolume;
    const step = this.snapshot.volumeStep;

    if (rawVolume < min - this.volumeTolerance) {
      throw new Error(`Volume ${rawVolume} is below minimum ${min}`);
    }
    if (max !== undefined && rawVolume > max + this.volumeTolerance) {
      throw new Error(`Volume ${rawVolume} exceeds maximum ${max}`);
    }

    const steps = Math.round((rawVolume - min) / step);
    const snapped = Number((min + steps * step).toFixed(this.volumePrecision));
    if (Math.abs(rawVolume - snapped) > this.volumeTolerance) {
      throw new Error(`Volume ${rawVolume} must align to step ${step}`);
    }
    return Math.max(min, snapped);
  }

  private validateSlTp(
    side: SimulatedSide,
    sl: number | null | undefined,
    tp: number | null | undefined,
    referencePrice?: number | null,
  ): { sl: number | null; tp: number | null } {
    let nextSl: number | null = null;
    let nextTp: number | null = null;

    if (sl !== undefined && sl !== null) {
      if (!Number.isFinite(sl) || sl <= 0) {
        throw new Error('Stop Loss must be a positive price');
      }
      nextSl = this.roundPrice(sl);
    }

    if (tp !== undefined && tp !== null) {
      if (!Number.isFinite(tp) || tp <= 0) {
        throw new Error('Take Profit must be a positive price');
      }
      nextTp = this.roundPrice(tp);
    }

    if (nextSl !== null && nextTp !== null) {
      if (side === 'BUY' && !(nextSl < nextTp)) {
        throw new Error('Stop Loss must be below Take Profit for BUY orders');
      }
      if (side === 'SELL' && !(nextSl > nextTp)) {
        throw new Error('Stop Loss must be above Take Profit for SELL orders');
      }
    }

    if (
      typeof referencePrice === 'number' &&
      Number.isFinite(referencePrice) &&
      referencePrice > 0
    ) {
      const stopsLevel = Math.max(0, Number(this.snapshot.stopsLevel) || 0);
      const pointSize = this.getPointSize();
      const minDistance = stopsLevel * pointSize;
      const eps = pointSize * 0.01;

      if (side === 'BUY') {
        if (nextSl !== null) {
          if (nextSl >= referencePrice + eps) {
            throw new Error('Stop Loss must be below reference price for BUY orders');
          }
          if (minDistance > 0 && nextSl > referencePrice - minDistance + eps) {
            throw new Error(
              `Stop Loss must be at least ${stopsLevel} points below reference price`,
            );
          }
        }
        if (nextTp !== null) {
          if (nextTp <= referencePrice - eps) {
            throw new Error('Take Profit must be above reference price for BUY orders');
          }
          if (minDistance > 0 && nextTp < referencePrice + minDistance - eps) {
            throw new Error(
              `Take Profit must be at least ${stopsLevel} points above reference price`,
            );
          }
        }
      } else {
        if (nextSl !== null) {
          if (nextSl <= referencePrice - eps) {
            throw new Error('Stop Loss must be above reference price for SELL orders');
          }
          if (minDistance > 0 && nextSl < referencePrice + minDistance - eps) {
            throw new Error(
              `Stop Loss must be at least ${stopsLevel} points above reference price`,
            );
          }
        }
        if (nextTp !== null) {
          if (nextTp >= referencePrice + eps) {
            throw new Error('Take Profit must be below reference price for SELL orders');
          }
          if (minDistance > 0 && nextTp > referencePrice - minDistance + eps) {
            throw new Error(
              `Take Profit must be at least ${stopsLevel} points below reference price`,
            );
          }
        }
      }
    }

    return { sl: nextSl, tp: nextTp };
  }

  computeCommission(volume: number): number {
    return roundMoney(volume * this.getEffectiveCommissionPerLot());
  }

  computePnL(side: SimulatedSide, openPrice: number, closePrice: number, volume: number): number {
    const direction = side === 'BUY' ? 1 : -1;
    const raw =
      ((closePrice - openPrice) * direction * volume * this.snapshot.contractSize) /
      this.snapshot.lotDivisor;

    if (this.conversionMode === 'base_account') {
      return closePrice > 0 ? roundMoney(raw / closePrice) : 0;
    }
    if (this.conversionMode === 'cross') {
      return roundMoney(raw * (this.snapshot.quoteToAccountRate ?? 1));
    }
    return roundMoney(raw);
  }

  computeMargin(volume: number, openPrice: number): number {
    let conversion = 1;
    if (this.conversionMode === 'base_account') {
      conversion = openPrice > 0 ? 1 / openPrice : 0;
    } else if (this.conversionMode === 'cross') {
      conversion = this.snapshot.quoteToAccountRate ?? 1;
    }
    const margin =
      (volume * this.snapshot.contractSize * openPrice * conversion) /
      (this.snapshot.lotDivisor * this.getEffectiveLeverage());
    return roundMoney(margin);
  }

  getMetrics(): SimulatedAccountMetrics {
    const margin = roundMoney(this.positions.reduce((sum, pos) => sum + pos.margin, 0));
    const floatingPnL = roundMoney(
      this.positions.reduce((sum, pos) => sum + pos.unrealizedPnL, 0),
    );
    const realizedPnL = roundMoney(this.realizedPnLTotal);
    const balance = roundMoney(this.balance);
    const equity = roundMoney(balance + floatingPnL);
    const freeMargin = roundMoney(equity - margin);
    const marginLevel = margin > 0 ? roundMoney((equity / margin) * 100) : null;

    return {
      currency: this.snapshot.accountCurrency,
      initialBalance: roundMoney(this.overrides.initialBalance),
      balance,
      equity,
      margin,
      freeMargin,
      marginLevel,
      floatingPnL,
      realizedPnL,
      peakEquity: roundMoney(this.peakEquity),
      maxDrawdown: roundMoney(this.maxDrawdown),
      maxDrawdownPercent: roundMoney(this.maxDrawdownPercent),
    };
  }

  private revaluePositions(): void {
    if (!this.quote) return;
    for (let i = 0; i < this.positions.length; i += 1) {
      const pos = this.positions[i];
      const mark = pos.side === 'BUY' ? this.quote.bid : this.quote.ask;
      pos.currentPrice = mark;
      pos.unrealizedPnL = this.computePnL(pos.side, pos.openPrice, mark, pos.volume);
    }
  }

  private updateDrawdown(): void {
    const floating = this.positions.reduce((sum, pos) => sum + pos.unrealizedPnL, 0);
    const equity = roundMoney(this.balance + floating);
    if (equity > this.peakEquity) {
      this.peakEquity = equity;
    }
    const dd = Math.max(0, this.peakEquity - equity);
    if (dd > this.maxDrawdown) {
      this.maxDrawdown = roundMoney(dd);
    }
    const ddPct = this.peakEquity > 0 ? (dd / this.peakEquity) * 100 : 0;
    if (ddPct > this.maxDrawdownPercent) {
      this.maxDrawdownPercent = roundMoney(ddPct);
    }
  }

  /**
   * Seeds quote price from a candle without evaluating SL/TP or pending triggers
   * (used on initial cut, stepBack rewind, or full non-incremental rebuild).
   */
  seedFromCandle(candle: ReplayCandle | null): void {
    if (!candle || !Number.isFinite(candle.close) || candle.close <= 0) return;
    const spread = this.getSpreadPrice();
    this.quote = {
      bid: this.roundPrice(candle.close),
      ask: this.roundPrice(candle.close + spread),
      spreadPoints: this.getEffectiveSpreadPoints(),
      timeSec: Math.floor(candle.time),
    };
    this.revaluePositions();
    this.updateDrawdown();
  }

  /**
   * Evaluates a single base bar sequentially:
   * 1. Check SL/TP on pre-existing open positions (SL wins on same-bar tie).
   * 2. Check pending orders (with gap fill pricing + margin gate; NO SL/TP on trigger bar).
   * 3. Mark all open positions to market & update drawdown.
   */
  syncFromBar(bar: ReplayCandle): void {
    if (!bar || !Number.isFinite(bar.close) || bar.close <= 0) return;

    const spread = this.getSpreadPrice();
    const bid = this.roundPrice(bar.close);
    const bidHigh = this.roundPrice(bar.high);
    const bidLow = this.roundPrice(bar.low);
    const ask = this.roundPrice(bar.close + spread);
    const askOpen = this.roundPrice(bar.open + spread);
    const askHigh = this.roundPrice(bar.high + spread);
    const askLow = this.roundPrice(bar.low + spread);
    const timeSec = Math.floor(bar.time);
    const pinpointEps = Math.max(this.getPointSize() * 1e-4, 1e-12);

    this.quote = {
      bid,
      ask,
      spreadPoints: this.getEffectiveSpreadPoints(),
      timeSec,
    };

    // Step 1: Check SL/TP on pre-existing open positions.
    const remainingPositions: SimulatedPosition[] = [];
    let closedAny = false;

    for (let i = 0; i < this.positions.length; i += 1) {
      const pos = this.positions[i];
      let slHit = false;
      let tpHit = false;

      if (pos.side === 'BUY') {
        slHit = pos.sl !== null && bidLow <= pos.sl + pinpointEps;
        tpHit = pos.tp !== null && bidHigh >= pos.tp - pinpointEps;
      } else {
        slHit = pos.sl !== null && askHigh >= pos.sl - pinpointEps;
        tpHit = pos.tp !== null && askLow <= pos.tp + pinpointEps;
      }

      // Conservative tie-break: SL ALWAYS wins if both hit in the same bar.
      if (slHit && pos.sl !== null) {
        this.finalizePositionClose(pos, pos.volume, pos.sl, timeSec, 'sl');
        closedAny = true;
      } else if (tpHit && pos.tp !== null) {
        this.finalizePositionClose(pos, pos.volume, pos.tp, timeSec, 'tp');
        closedAny = true;
      } else {
        remainingPositions.push(pos);
      }
    }

    this.positions = remainingPositions;
    if (closedAny) {
      this.revaluePositions();
      this.updateDrawdown();
    }

    // Step 2: Check pending orders (newly filled positions are NOT evaluated for SL/TP on this bar).
    const survivingPending: SimulatedPendingOrder[] = [];

    for (let i = 0; i < this.pendingOrders.length; i += 1) {
      const order = this.pendingOrders[i];
      let triggered = false;
      let fillPrice = order.price;

      switch (order.type) {
        case 'BUY_LIMIT':
          if (askLow <= order.price) {
            triggered = true;
            fillPrice = Math.min(askOpen, order.price);
          }
          break;
        case 'SELL_LIMIT':
          if (bar.high >= order.price) {
            triggered = true;
            fillPrice = Math.max(this.roundPrice(bar.open), order.price);
          }
          break;
        case 'BUY_STOP':
          if (askHigh >= order.price) {
            triggered = true;
            fillPrice = Math.max(askOpen, order.price);
          }
          break;
        case 'SELL_STOP':
          if (bar.low <= order.price) {
            triggered = true;
            fillPrice = Math.min(this.roundPrice(bar.open), order.price);
          }
          break;
      }

      if (!triggered) {
        survivingPending.push(order);
        continue;
      }

      const roundedFill = this.roundPrice(fillPrice);
      const requiredMargin = this.computeMargin(order.volume, roundedFill);
      const metrics = this.getMetrics();
      if (metrics.freeMargin < requiredMargin) {
        // Margin insufficient at trigger: keep pending (do not cancel).
        survivingPending.push(order);
        continue;
      }

      const commission = this.computeCommission(order.volume);
      this.balance = roundMoney(this.balance - commission);
      const mark = order.side === 'BUY' ? bid : ask;

      this.positions.push({
        id: `sim-pos-${this.nextSeq++}`,
        symbol: order.symbol,
        side: order.side,
        volume: order.volume,
        openPrice: roundedFill,
        currentPrice: mark,
        openTimeSec: timeSec,
        sl: order.sl,
        tp: order.tp,
        commission,
        unrealizedPnL: this.computePnL(order.side, roundedFill, mark, order.volume),
        margin: requiredMargin,
        digits: this.snapshot.digits,
        contractSize: this.snapshot.contractSize,
      });
    }

    this.pendingOrders = survivingPending;

    // Step 3: Mark-to-market, stop-out liquidation (worst losing position first), & drawdown update.
    this.revaluePositions();
    this.enforceStopOutLiquidation(timeSec);
    this.updateDrawdown();
  }

  private enforceStopOutLiquidation(timeSec: number): void {
    if (!this.quote || this.positions.length === 0) return;

    while (this.positions.length > 0) {
      const metrics = this.getMetrics();
      const belowMarginStopOut =
        metrics.margin > 0 &&
        metrics.marginLevel !== null &&
        metrics.marginLevel <= REPLAY_STOP_OUT_MARGIN_LEVEL_PERCENT;
      const equityExhausted = metrics.equity <= 0;
      if (!belowMarginStopOut && !equityExhausted) {
        break;
      }

      // Standard MT5 stop-out: liquidate the single largest losing position first, then re-check.
      let worstIdx = 0;
      for (let i = 1; i < this.positions.length; i += 1) {
        if (this.positions[i].unrealizedPnL < this.positions[worstIdx].unrealizedPnL) {
          worstIdx = i;
        }
      }
      const [liquidated] = this.positions.splice(worstIdx, 1);
      const closePrice = liquidated.side === 'BUY' ? this.quote.bid : this.quote.ask;
      this.finalizePositionClose(liquidated, liquidated.volume, closePrice, timeSec, 'sl');
      this.revaluePositions();
    }
  }

  private finalizePositionClose(
    pos: SimulatedPosition,
    closeVolume: number,
    closePrice: number,
    closeTimeSec: number,
    reason: 'manual' | 'sl' | 'tp' | 'session_end',
  ): SimulatedClosedTrade {
    const isFullClose = closeVolume >= pos.volume - this.volumeTolerance;
    const effectiveVolume = isFullClose ? pos.volume : closeVolume;
    const grossPnL = this.computePnL(pos.side, pos.openPrice, closePrice, effectiveVolume);
    const tradeCommission = isFullClose
      ? roundMoney(pos.commission)
      : roundMoney(pos.commission * (effectiveVolume / pos.volume));
    const realizedPnL = roundMoney(grossPnL - tradeCommission);

    // Opening commission was already debited on open; credit gross P&L to balance.
    this.balance = roundMoney(this.balance + grossPnL);

    const closedTrade: SimulatedClosedTrade = {
      id: `sim-trade-${this.nextSeq++}`,
      positionId: pos.id,
      symbol: pos.symbol,
      side: pos.side,
      volume: effectiveVolume,
      openPrice: pos.openPrice,
      closePrice: this.roundPrice(closePrice),
      openTimeSec: pos.openTimeSec,
      closeTimeSec,
      closeReason: reason,
      commission: tradeCommission,
      realizedPnL,
      digits: pos.digits,
    };

    this.realizedPnLTotal = roundMoney(this.realizedPnLTotal + realizedPnL);
    this.totalClosedTradesCount += 1;
    if (realizedPnL > 0) {
      this.winningTradesCount += 1;
      this.grossProfitTotal = roundMoney(this.grossProfitTotal + realizedPnL);
    } else if (realizedPnL < 0) {
      this.losingTradesCount += 1;
      this.grossLossTotal = roundMoney(this.grossLossTotal + Math.abs(realizedPnL));
    }
    this.closedCommissionTotal = roundMoney(this.closedCommissionTotal + tradeCommission);

    this.closedTrades.push(closedTrade);
    if (this.closedTrades.length > REPLAY_MAX_RETAINED_CLOSED_TRADES) {
      this.closedTrades.splice(0, this.closedTrades.length - REPLAY_MAX_RETAINED_CLOSED_TRADES);
    }
    this.closedTradesVersion += 1;
    return closedTrade;
  }

  placeMarketOrder(params: {
    side: SimulatedSide;
    volume: number;
    sl?: number | null;
    tp?: number | null;
    isPlaying: boolean;
  }): SimulatedPosition {
    this.assertTradingAllowed(params.isPlaying);
    if (!this.quote) {
      throw new Error('Select a starting bar before placing simulated trades');
    }

    const volume = this.normalizeAndValidateVolume(params.volume);
    const openPrice = params.side === 'BUY' ? this.quote.ask : this.quote.bid;
    const markPrice = params.side === 'BUY' ? this.quote.bid : this.quote.ask;
    const { sl, tp } = this.validateSlTp(params.side, params.sl, params.tp, markPrice);
    const requiredMargin = this.computeMargin(volume, openPrice);
    const metrics = this.getMetrics();

    if (metrics.freeMargin < requiredMargin) {
      throw new Error('Insufficient free margin for simulated order');
    }

    const commission = this.computeCommission(volume);
    this.balance = roundMoney(this.balance - commission);

    const position: SimulatedPosition = {
      id: `sim-pos-${this.nextSeq++}`,
      symbol: this.snapshot.symbol,
      side: params.side,
      volume,
      openPrice,
      currentPrice: markPrice,
      openTimeSec: this.quote.timeSec,
      sl,
      tp,
      commission,
      unrealizedPnL: this.computePnL(params.side, openPrice, markPrice, volume),
      margin: requiredMargin,
      digits: this.snapshot.digits,
      contractSize: this.snapshot.contractSize,
    };

    this.positions.push(position);
    this.updateDrawdown();
    return { ...position };
  }

  placePendingOrder(params: {
    type: SimulatedPendingOrderType;
    volume: number;
    price: number;
    sl?: number | null;
    tp?: number | null;
    isPlaying: boolean;
  }): SimulatedPendingOrder {
    this.assertTradingAllowed(params.isPlaying);
    if (!this.quote) {
      throw new Error('Select a starting bar before placing simulated pending orders');
    }

    if (!Number.isFinite(params.price) || params.price <= 0) {
      throw new Error('Pending order price must be positive');
    }

    const side: SimulatedSide =
      params.type === 'BUY_LIMIT' || params.type === 'BUY_STOP' ? 'BUY' : 'SELL';
    const volume = this.normalizeAndValidateVolume(params.volume);
    const roundedPrice = this.roundPrice(params.price);
    const { sl, tp } = this.validateSlTp(side, params.sl, params.tp, roundedPrice);

    // Validate pending order side relative to current replay quote.
    if (params.type === 'BUY_LIMIT' && roundedPrice >= this.quote.ask) {
      throw new Error('BUY LIMIT price must be below current Ask');
    }
    if (params.type === 'SELL_LIMIT' && roundedPrice <= this.quote.bid) {
      throw new Error('SELL LIMIT price must be above current Bid');
    }
    if (params.type === 'BUY_STOP' && roundedPrice <= this.quote.ask) {
      throw new Error('BUY STOP price must be above current Ask');
    }
    if (params.type === 'SELL_STOP' && roundedPrice >= this.quote.bid) {
      throw new Error('SELL STOP price must be below current Bid');
    }

    const order: SimulatedPendingOrder = {
      id: `sim-ord-${this.nextSeq++}`,
      symbol: this.snapshot.symbol,
      type: params.type,
      side,
      volume,
      price: roundedPrice,
      sl,
      tp,
      createdTimeSec: this.quote.timeSec,
      digits: this.snapshot.digits,
    };

    this.pendingOrders.push(order);
    return { ...order };
  }

  modifyPosition(params: {
    positionId: string;
    sl?: number | null;
    tp?: number | null;
    isPlaying: boolean;
  }): SimulatedPosition {
    this.assertTradingAllowed(params.isPlaying);
    const idx = this.positions.findIndex((p) => p.id === params.positionId);
    if (idx < 0) {
      throw new Error('Simulated position not found');
    }

    const pos = this.positions[idx];
    const nextSl = params.sl !== undefined ? params.sl : pos.sl;
    const nextTp = params.tp !== undefined ? params.tp : pos.tp;
    const markRef = this.quote
      ? (pos.side === 'BUY' ? this.quote.bid : this.quote.ask)
      : pos.currentPrice;
    const validated = this.validateSlTp(pos.side, nextSl, nextTp, markRef);

    pos.sl = validated.sl;
    pos.tp = validated.tp;
    return { ...pos };
  }

  modifyPendingOrder(params: {
    orderId: string;
    price?: number;
    sl?: number | null;
    tp?: number | null;
    isPlaying: boolean;
  }): SimulatedPendingOrder {
    this.assertTradingAllowed(params.isPlaying);
    const idx = this.pendingOrders.findIndex((o) => o.id === params.orderId);
    if (idx < 0) {
      throw new Error('Simulated pending order not found');
    }

    const order = this.pendingOrders[idx];
    const nextPrice = params.price !== undefined ? this.roundPrice(params.price) : order.price;
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      throw new Error('Pending order price must be positive');
    }

    if (params.price !== undefined && this.quote) {
      if (order.type === 'BUY_LIMIT' && nextPrice >= this.quote.ask) {
        throw new Error('BUY LIMIT price must be below current Ask');
      }
      if (order.type === 'SELL_LIMIT' && nextPrice <= this.quote.bid) {
        throw new Error('SELL LIMIT price must be above current Bid');
      }
      if (order.type === 'BUY_STOP' && nextPrice <= this.quote.ask) {
        throw new Error('BUY STOP price must be above current Ask');
      }
      if (order.type === 'SELL_STOP' && nextPrice >= this.quote.bid) {
        throw new Error('SELL STOP price must be below current Bid');
      }
    }

    const nextSl = params.sl !== undefined ? params.sl : order.sl;
    const nextTp = params.tp !== undefined ? params.tp : order.tp;
    const validated = this.validateSlTp(order.side, nextSl, nextTp, nextPrice);

    order.price = nextPrice;
    order.sl = validated.sl;
    order.tp = validated.tp;
    return { ...order };
  }

  cancelPendingOrder(orderId: string, isPlaying: boolean): boolean {
    this.assertTradingAllowed(isPlaying);
    const prevLen = this.pendingOrders.length;
    this.pendingOrders = this.pendingOrders.filter((o) => o.id !== orderId);
    return this.pendingOrders.length < prevLen;
  }

  closePosition(
    positionId: string,
    params: {
      volume?: number;
      isPlaying: boolean;
      reason?: 'manual' | 'session_end';
    },
  ): SimulatedClosedTrade {
    const reason = params.reason ?? 'manual';
    this.assertTradingAllowed(params.isPlaying, reason === 'session_end');
    if (!this.quote) {
      throw new Error('No replay quote available to close position');
    }

    const idx = this.positions.findIndex((p) => p.id === positionId);
    if (idx < 0) {
      throw new Error('Simulated position not found');
    }

    const pos = this.positions[idx];
    const closePrice = pos.side === 'BUY' ? this.quote.bid : this.quote.ask;

    let closeVolume = pos.volume;
    let isFullClose = true;

    if (params.volume !== undefined) {
      if (!Number.isFinite(params.volume) || params.volume <= 0) {
        throw new Error('Close volume must be positive');
      }
      if (params.volume >= pos.volume - this.volumeTolerance) {
        closeVolume = pos.volume;
        isFullClose = true;
      } else {
        const normalizedClose = this.normalizeAndValidateVolume(params.volume);
        if (normalizedClose >= pos.volume - this.volumeTolerance) {
          closeVolume = pos.volume;
          isFullClose = true;
        } else {
          const remainingVolume = Number(
            (pos.volume - normalizedClose).toFixed(this.volumePrecision),
          );
          if (remainingVolume < this.snapshot.minVolume - this.volumeTolerance) {
            throw new Error(
              `Remaining volume ${remainingVolume} would be below minimum ${this.snapshot.minVolume}`,
            );
          }
          closeVolume = normalizedClose;
          isFullClose = false;
        }
      }
    }

    const trade = this.finalizePositionClose(
      pos,
      closeVolume,
      closePrice,
      this.quote.timeSec,
      reason,
    );

    if (isFullClose) {
      this.positions.splice(idx, 1);
    } else {
      pos.volume = Number((pos.volume - closeVolume).toFixed(this.volumePrecision));
      pos.commission = Math.max(0, roundMoney(pos.commission - trade.commission));
      pos.margin = this.computeMargin(pos.volume, pos.openPrice);
      pos.currentPrice = closePrice;
      pos.unrealizedPnL = this.computePnL(pos.side, pos.openPrice, closePrice, pos.volume);
    }

    this.revaluePositions();
    this.updateDrawdown();
    return { ...trade };
  }

  closeAllPositions(params: {
    isPlaying: boolean;
    reason?: 'manual' | 'session_end';
  }): SimulatedClosedTrade[] {
    const reason = params.reason ?? 'manual';
    this.assertTradingAllowed(params.isPlaying, reason === 'session_end');
    const ids = this.positions.map((p) => p.id);
    const closed: SimulatedClosedTrade[] = [];
    for (const id of ids) {
      closed.push(this.closePosition(id, { isPlaying: params.isPlaying, reason }));
    }
    return closed;
  }

  doublePosition(positionId: string, isPlaying: boolean): SimulatedPosition {
    this.assertTradingAllowed(isPlaying);
    const pos = this.positions.find((p) => p.id === positionId);
    if (!pos) {
      throw new Error('Simulated position not found');
    }
    return this.placeMarketOrder({
      side: pos.side,
      volume: pos.volume,
      sl: pos.sl,
      tp: pos.tp,
      isPlaying,
    });
  }

  reversePosition(positionId: string, isPlaying: boolean): SimulatedPosition {
    this.assertTradingAllowed(isPlaying);
    const pos = this.positions.find((p) => p.id === positionId);
    if (!pos) {
      throw new Error('Simulated position not found');
    }
    const oppositeSide: SimulatedSide = pos.side === 'BUY' ? 'SELL' : 'BUY';
    const volume = pos.volume;
    this.closePosition(positionId, { isPlaying, reason: 'manual' });
    return this.placeMarketOrder({
      side: oppositeSide,
      volume,
      isPlaying,
    });
  }

  updateOverrides(patch: Partial<ReplayBrokerOverrides>): ReplayBrokerOverrides {
    const next: ReplayBrokerOverrides = {
      initialBalance:
        patch.initialBalance !== undefined &&
        Number.isFinite(patch.initialBalance) &&
        patch.initialBalance > 0
          ? roundMoney(patch.initialBalance)
          : this.overrides.initialBalance,
      leverageOverride:
        patch.leverageOverride !== undefined
          ? patch.leverageOverride !== null &&
            Number.isFinite(patch.leverageOverride) &&
            patch.leverageOverride > 0
            ? patch.leverageOverride
            : null
          : this.overrides.leverageOverride,
      spreadPointsOverride:
        patch.spreadPointsOverride !== undefined
          ? patch.spreadPointsOverride !== null &&
            Number.isFinite(patch.spreadPointsOverride) &&
            patch.spreadPointsOverride >= 0
            ? Math.round(patch.spreadPointsOverride)
            : null
          : this.overrides.spreadPointsOverride,
      commissionPerLotOverride:
        patch.commissionPerLotOverride !== undefined
          ? patch.commissionPerLotOverride !== null &&
            Number.isFinite(patch.commissionPerLotOverride) &&
            patch.commissionPerLotOverride >= 0
            ? patch.commissionPerLotOverride
            : null
          : this.overrides.commissionPerLotOverride,
    };

    const initialBalanceChanged = next.initialBalance !== this.overrides.initialBalance;
    this.overrides = next;

    if (initialBalanceChanged && this.positions.length === 0 && this.totalClosedTradesCount === 0) {
      this.balance = next.initialBalance;
      this.peakEquity = next.initialBalance;
      this.maxDrawdown = 0;
      this.maxDrawdownPercent = 0;
    }

    if (this.quote) {
      this.quote = {
        ...this.quote,
        ask: this.roundPrice(this.quote.bid + this.getSpreadPrice()),
        spreadPoints: this.getEffectiveSpreadPoints(),
      };
    }

    for (let i = 0; i < this.positions.length; i += 1) {
      const pos = this.positions[i];
      pos.margin = this.computeMargin(pos.volume, pos.openPrice);
    }

    this.revaluePositions();
    this.updateDrawdown();
    return this.getOverrides();
  }

  resetAccount(overridesPatch?: Partial<ReplayBrokerOverrides>): SimulatedAccountMetrics {
    if (overridesPatch) {
      this.updateOverrides(overridesPatch);
    }
    this.positions = [];
    this.pendingOrders = [];
    this.closedTrades = [];
    this.realizedPnLTotal = 0;
    this.totalClosedTradesCount = 0;
    this.winningTradesCount = 0;
    this.losingTradesCount = 0;
    this.grossProfitTotal = 0;
    this.grossLossTotal = 0;
    this.closedCommissionTotal = 0;
    this.closedTradesVersion += 1;
    this.cachedClosedTradesCopy = [];
    this.cachedClosedTradesCopyVersion = -1;
    this.balance = roundMoney(this.overrides.initialBalance);
    this.peakEquity = this.balance;
    this.maxDrawdown = 0;
    this.maxDrawdownPercent = 0;
    return this.getMetrics();
  }

  hasActivity(): boolean {
    return this.totalClosedTradesCount > 0 || this.positions.length > 0;
  }

  buildSessionSummary(): ReplaySessionSummary {
    const metrics = this.getMetrics();
    const totalTrades = this.totalClosedTradesCount;
    const winningTrades = this.winningTradesCount;
    const losingTrades = this.losingTradesCount;
    const grossProfit = roundMoney(this.grossProfitTotal);
    const grossLoss = roundMoney(this.grossLossTotal);

    const winRatePercent =
      totalTrades > 0 ? roundMoney((winningTrades / totalTrades) * 100) : 0;

    let profitFactor: number | null;
    if (grossLoss > 0) {
      profitFactor = roundMoney(grossProfit / grossLoss);
    } else if (grossProfit > 0) {
      profitFactor = Number.POSITIVE_INFINITY;
    } else {
      profitFactor = null;
    }

    const totalCommission = roundMoney(
      this.closedCommissionTotal +
        this.positions.reduce((sum, p) => sum + p.commission, 0),
    );

    const netPnL = roundMoney(metrics.equity - metrics.initialBalance);
    const returnPercent =
      metrics.initialBalance > 0
        ? roundMoney((netPnL / metrics.initialBalance) * 100)
        : 0;

    return {
      symbol: this.snapshot.symbol,
      timeframe: this.timeframe,
      currency: metrics.currency,
      initialBalance: metrics.initialBalance,
      finalBalance: metrics.balance,
      finalEquity: metrics.equity,
      returnPercent,
      totalTrades,
      winningTrades,
      losingTrades,
      winRatePercent,
      netPnL,
      realizedPnL: metrics.realizedPnL,
      floatingPnL: metrics.floatingPnL,
      grossProfit,
      grossLoss,
      profitFactor,
      totalCommission,
      maxDrawdown: metrics.maxDrawdown,
      maxDrawdownPercent: metrics.maxDrawdownPercent,
      openPositionsAtExit: this.positions.length,
    };
  }
}
