// =============================================================================
// FILE: src/features/settings/JournalScreen/liveJournalMapper.ts
//
// WHAT THIS FILE DOES (in simple words):
// Translates raw trading data from the broker backend (`ClosedPosition` and
// `PositionItem`) into the clean `TradeJournalEntry` shape used by the personal
// trade journal UI, and merges live broker entries with manually logged ones.
//
// HOW IT WORKS:
// Because different broker backends sometimes name fields slightly differently
// (for example `price_open` vs `openPrice`, or timestamps in seconds vs ms),
// this file uses defensive helpers (`pickFiniteNumber`, `pickTrimmedString`,
// `normalizeTimestampToMs`) to safely extract prices, net profit (profit +
// swap + commission + fee), direction, market category (Forex, Gold/Metals,
// Crypto, Indices, Stocks), UTC trading session, close reason (TP Hit / SL Hit
// / Manual Close), reward-to-risk ratio, and final R-multiple.
//
// WORDS USED:
// - Swap / Commission / Fee: broker holding and transaction costs included when
//   computing true net P&L.
// - R-multiple: actual price move divided by the original stop-loss distance
//   (`(exit - entry) / |entry - stopLoss|` for a Buy).
// - Reward-to-Risk Ratio (R:R): planned profit distance to Take Profit divided
//   by planned loss distance to Stop Loss.
// =============================================================================

import type { ClosedPosition } from '../../../api/positions';
import type { PositionItem } from '../../../domain/tradingModels';
import type {
  MarketType,
  TradeCloseType,
  TradeDirection,
  TradeJournalEntry,
  TradeResult,
  TradingSession,
} from './types';
import { getJournalEntryTime } from './journalRetention';

// Fallback note used when a broker closed position has no comment attached.
const UNKNOWN_LIVE_HISTORY_TEXT = 'Imported from account closed-position history.';

type ClosedPositionRecord = ClosedPosition & Record<string, unknown>;

// Safely parses a number or numeric string, returning undefined for NaN, Infinity, or blank values.
function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}

// Reads the first valid numeric field from a list of alternate broker property names.
function pickFiniteNumber(source: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = toFiniteNumber(source[key]);
    if (value !== undefined) {
      return value;
    }
  }

  return undefined;
}

// Reads the first non-empty string (or finite number converted to text) across candidate keys.
function pickTrimmedString(source: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string' && value.trim() !== '') {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  return undefined;
}

// Converts Date objects, formatted date strings, or Unix timestamps (s/ms/us/ns) into epoch milliseconds.
function normalizeTimestampToMs(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) ? time : null;
  }

  let numeric: number | null = null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    numeric = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsedNumber = Number(trimmed);
    if (Number.isFinite(parsedNumber)) {
      numeric = parsedNumber;
    } else {
      const parsedDate = Date.parse(trimmed.replace(/^(\d{4})\.(\d{2})\.(\d{2})/, '$1-$2-$3').replace(' ', 'T'));
      return Number.isFinite(parsedDate) ? parsedDate : null;
    }
  }

  if (numeric === null || numeric <= 0) {
    return null;
  }

  if (numeric > 4.2e16) return Math.floor(numeric / 1_000_000);
  if (numeric > 4.2e13) return Math.floor(numeric / 1_000);
  if (numeric > 4.2e10) return Math.floor(numeric);

  return Math.floor(numeric * 1000);
}

// Extracts the first parseable timestamp in milliseconds from candidate broker date fields.
function pickTimestampMs(source: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const timeMs = normalizeTimestampToMs(source[key]);
    if (timeMs !== null) {
      return timeMs;
    }
  }

  return null;
}

// Computes true net profit: prefers an explicit net P&L field, otherwise sums profit + swap + commission + fee.
function resolveClosedPositionNetProfit(position: ClosedPositionRecord): number {
  const netProfit = pickFiniteNumber(position, ['netPnl', 'net_pnl', 'net_profit']);
  if (netProfit !== undefined) {
    return netProfit;
  }

  const profit = pickFiniteNumber(position, ['profit', 'pnl', 'pl', 'close_profit', 'closed_profit']) ?? 0;
  const swap = pickFiniteNumber(position, ['swap', 'swaps']) ?? 0;
  const commission = pickFiniteNumber(position, ['commission', 'commissions']) ?? 0;
  const rawFee = pickFiniteNumber(position, ['fee', 'fees']) ?? 0;
  const fee = rawFee > 0 ? -rawFee : rawFee;

  return profit + swap + commission + fee;
}

// Normalizes broker side strings into a clean "Buy" or "Sell" direction label.
function resolveTradeDirection(position: ClosedPositionRecord): TradeDirection {
  const side = pickTrimmedString(position, ['side', 'type', 'order_type', 'action', 'cmd'])?.toLowerCase() ?? '';
  return side.includes('sell') ? 'Sell' : 'Buy';
}

// Classifies a closed trade's outcome as Win, Loss, or Breakeven based on net profit.
function resolveTradeResult(netProfit: number): TradeResult {
  if (netProfit > 0) return 'Win';
  if (netProfit < 0) return 'Loss';
  return 'Breakeven';
}

// Guesses the broad asset class (Gold/Metals, Crypto, Indices, Stocks, or Forex) from the symbol ticker.
function inferMarketType(symbol: string): MarketType {
  const normalized = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^(XAU|XAG|GOLD|SILVER)/.test(normalized)) return 'Gold/Metals';
  if (/^(BTC|ETH|LTC|XRP|SOL|DOGE|ADA|BNB)/.test(normalized)) return 'Crypto';
  if (/(US30|NAS100|NASDAQ|SPX|SP500|GER40|DAX|UK100|JP225|HK50)/.test(normalized)) return 'Indices';
  if (/^[A-Z]{1,5}\d*$/.test(normalized)) return 'Stocks';

  return 'Forex';
}

// Maps the trade's UTC hour to the major global trading session window active at that time.
function inferTradingSession(timestampMs: number): TradingSession {
  if (timestampMs <= 0) {
    return 'Out of Session';
  }

  const hour = new Date(timestampMs).getUTCHours();
  if (hour >= 0 && hour < 7) return 'Asian';
  if (hour >= 7 && hour < 12) return 'London';
  if (hour >= 12 && hour < 16) return 'Overlap';
  if (hour >= 16 && hour < 21) return 'New York';

  return 'Out of Session';
}

// Floating-point safe equality check so tiny binary rounding noise does not break TP/SL exit detection.
function almostEqual(left: number | undefined, right: number | undefined): boolean {
  if (left === undefined || right === undefined) {
    return false;
  }

  return Math.abs(left - right) <= Number.EPSILON * Math.max(1, Math.abs(left), Math.abs(right));
}

// Determines whether a trade closed at Take Profit, at Stop Loss, or via a manual close.
function resolveCloseType(
  exitPrice: number | undefined,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
): TradeCloseType {
  if (almostEqual(exitPrice, takeProfit)) return 'TP Hit';
  if (almostEqual(exitPrice, stopLoss)) return 'SL Hit';
  return 'Manual Close';
}

// Computes realized R-multiple by dividing directional price gain/loss by the initial stop-loss distance.
function resolvePriceRMultiple(
  direction: TradeDirection,
  entryPrice: number | undefined,
  exitPrice: number | undefined,
  stopLoss: number | undefined,
): number | undefined {
  if (entryPrice === undefined || exitPrice === undefined || stopLoss === undefined) {
    return undefined;
  }

  const priceRisk = Math.abs(entryPrice - stopLoss);
  if (priceRisk <= 0) {
    return undefined;
  }

  const priceMove = direction === 'Buy'
    ? exitPrice - entryPrice
    : entryPrice - exitPrice;

  return priceMove / priceRisk;
}

// Computes planned reward-to-risk ratio by dividing Take Profit distance by Stop Loss distance.
function resolveRewardToRiskRatio(
  direction: TradeDirection,
  entryPrice: number | undefined,
  stopLoss: number | undefined,
  takeProfit: number | undefined,
): number | undefined {
  if (entryPrice === undefined || stopLoss === undefined || takeProfit === undefined) {
    return undefined;
  }

  const risk = Math.abs(entryPrice - stopLoss);
  if (risk <= 0) {
    return undefined;
  }

  const reward = direction === 'Buy'
    ? takeProfit - entryPrice
    : entryPrice - takeProfit;

  return reward > 0 ? reward / risk : undefined;
}

// Builds a stable deterministic key for a closed broker trade so list items keep consistent React keys.
function buildLiveJournalId(position: ClosedPositionRecord, timestampMs: number): string {
  const ticket = pickTrimmedString(position, ['ticket', 'position_ticket', 'positionTicket', 'order_ticket', 'orderTicket', 'id'])
    ?? 'unknown';
  const symbol = pickTrimmedString(position, ['symbol', 'Symbol', 'instrument', 'name']) ?? 'symbol';
  const volume = pickFiniteNumber(position, ['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed']) ?? 0;
  const closePrice =
    pickFiniteNumber(position, ['price_close', 'priceClose', 'close_price', 'closePrice', 'close']) ??
    pickFiniteNumber(position, ['price_current', 'priceCurrent', 'current_price', 'currentPrice', 'price']) ??
    0;

  const timestampSeconds = timestampMs > 0 ? Math.floor(timestampMs / 1000) : 'unknown-time';

  return `live-${ticket}-${symbol}-${timestampSeconds}-${volume}-${closePrice}`;
}

// Converts a single closed broker position into a complete `TradeJournalEntry`
// with net P&L, inferred session/market, close type, R:R ratio, and R-multiple.
export function mapClosedPositionToJournalEntry(position: ClosedPosition): TradeJournalEntry {
  const source = position as ClosedPositionRecord;
  const closeTimeMs =
    pickTimestampMs(source, ['time_close', 'timeClose', 'close_time', 'closeTime', 'time_done', 'timeDone', 'closed_at', 'time']) ??
    pickTimestampMs(source, ['time_update', 'timeUpdate', 'updated_at']) ??
    pickTimestampMs(source, ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at']) ??
    0;

  const openTimeMs =
    pickTimestampMs(source, ['time_create', 'timeCreate', 'open_time', 'openTime', 'time_open', 'timeOpen', 'created_at']) ??
    closeTimeMs;

  const dateIso = new Date(closeTimeMs).toISOString();
  const symbol = pickTrimmedString(source, ['symbol', 'Symbol', 'instrument', 'name']) ?? '';
  const direction = resolveTradeDirection(source);
  const entryPrice = pickFiniteNumber(source, ['price_open', 'priceOpen', 'open_price', 'openPrice', 'open']);
  const exitPrice =
    pickFiniteNumber(source, ['price_close', 'priceClose', 'close_price', 'closePrice', 'close']) ??
    pickFiniteNumber(source, ['price_current', 'priceCurrent', 'current_price', 'currentPrice', 'price']);

  const stopLoss = pickFiniteNumber(source, ['price_sl', 'priceSl', 'stop_loss', 'stopLoss', 'sl']);
  const takeProfit = pickFiniteNumber(source, ['price_tp', 'priceTp', 'take_profit', 'takeProfit', 'tp']);
  const lotSize = pickFiniteNumber(source, ['volume', 'lots', 'lot', 'volume_closed', 'volumeClosed']);
  const netProfit = resolveClosedPositionNetProfit(source);
  const finalRMultiple = resolvePriceRMultiple(direction, entryPrice, exitPrice, stopLoss);
  const rewardToRiskRatio = resolveRewardToRiskRatio(direction, entryPrice, stopLoss, takeProfit);
  const comment = pickTrimmedString(source, ['comment', 'reason', 'description']);
  const riskAmount = finalRMultiple !== undefined && finalRMultiple !== 0
    ? Math.abs(netProfit / finalRMultiple)
    : undefined;

  return {
    id: buildLiveJournalId(source, closeTimeMs),
    createdAt: new Date(openTimeMs).toISOString(),
    date: dateIso,
    session: inferTradingSession(closeTimeMs),
    market: inferMarketType(symbol),
    symbol,
    tradeType: direction,
    strategy: 'Custom',
    entryPrice,
    stopLoss,
    takeProfit,
    exitPrice,
    lotSize,
    riskAmount,
    rewardToRiskRatio,
    pnlMoney: netProfit,
    finalRMultiple,
    result: resolveTradeResult(netProfit),
    entryReason: comment ?? UNKNOWN_LIVE_HISTORY_TEXT,
    closeType: resolveCloseType(exitPrice, stopLoss, takeProfit),
    followedPlan: 'Partial',
    disciplineScore: 0,
    brokeRule: false,
    didRight: '',
    didWrong: '',
    improveNextTime: '',
    mainLesson: comment ?? '',
  };
}

// Converts a currently open broker position into a `TradeJournalEntry` marked
// with `result: 'Open'` and its floating P&L at `snapshotAt`.
export function mapOpenPositionToJournalEntry(position: PositionItem, snapshotAt = Date.now()): TradeJournalEntry {
  const openedAtMs = normalizeTimestampToMs(position.openTime) ?? snapshotAt;
  const openedAtIso = new Date(openedAtMs).toISOString();
  const direction: TradeDirection = position.side === 'sell' ? 'Sell' : 'Buy';
  const stopLoss = position.sl && position.sl > 0 ? position.sl : undefined;
  const takeProfit = position.tp && position.tp > 0 ? position.tp : undefined;
  // Exclude entry commission already debited from settled balance so open journal
  // P/L matches canonical floating P/L (`profit + swap`) across Trade surfaces.
  const commission = Number.isFinite(position.commission) ? (position.commission ?? 0) : 0;
  const floatingPnl = Number.isFinite(position.pnl) ? position.pnl - commission : 0;

  return {
    id: `open-${position.id}-${position.symbol}-${openedAtMs}`,
    createdAt: openedAtIso,
    date: new Date(snapshotAt).toISOString(),
    session: inferTradingSession(openedAtMs),
    market: inferMarketType(position.symbol),
    symbol: position.symbol,
    tradeType: direction,
    strategy: 'Custom',
    entryPrice: position.openPrice,
    stopLoss,
    takeProfit,
    exitPrice: position.currentPrice,
    lotSize: position.volume,
    pnlMoney: floatingPnl,
    result: 'Open',
    followedPlan: 'Partial',
    disciplineScore: 0,
    brokeRule: false,
  };
}

// Combines broker-imported entries and user-written manual entries into one
// newest-first list, breaking timestamp ties deterministically by `id`.
export function mergeJournalEntries(
  liveEntries: TradeJournalEntry[],
  manualEntries: TradeJournalEntry[],
): TradeJournalEntry[] {
  return [...manualEntries, ...liveEntries].sort((left, right) => {
    const byDate = getJournalEntryTime(right) - getJournalEntryTime(left);
    if (byDate !== 0) return byDate;
    return left.id.localeCompare(right.id);
  });
}
