// ============================================================================
// FILE: equity.ts (folder: src/domain/account)
//
// WHAT THIS FILE DOES (in simple words):
// Money maths for a trading account.
// balance = money in the account, not counting open trades.
// floating = profit or loss of the trades that are still open (floating P/L).
// equity = what the account is worth right now.
//
// IMPORTANT, HOW IT WORKS TODAY:
// The app does NOT calculate profit by itself from live prices any more. The
// backend (server) already sends the profit of every open position, and the
// app trusts those numbers. So:
// - floating = the sum of the "pnl" value of every open position,
// - equity = the balance exactly as it was given to the function.
// The "tick" and "contractSizes" inputs are still accepted so old callers keep
// working, but they are not used in the result.
//
// WORDS USED HERE:
// tick = one new price for one symbol.
// position = one open trade.
// pnl = profit and loss.
// swap = overnight fee. commission = broker fee.
// contract size = how many units one lot is (for example 100,000 for forex).
// ============================================================================
//
// Type only: the shape of one open position (symbol, volume, prices, pnl, swap...).
import type { PositionItem } from '../../domain/tradingModels';

// EquityTick = one price update: which symbol, and its new price.
export type EquityTick = {
  symbol: string;
  price: number;
};

// InstrumentContractSpec = one symbol together with its contract size.
export type InstrumentContractSpec = {
  symbol: string;

  // The contract size can be missing or null.
  contractSize?: number | null;
};

// Default contract size, used when a symbol has none: 100,000 (one standard forex lot).
// The "_" inside the number is only there to make it easy to read.
export const DEFAULT_CONTRACT_SIZE = 100_000;

// Makes a symbol name standard: trims the spaces and uses capital letters, so
// " eurusd " and "EURUSD" are treated as the same symbol.
const normalizeSymbolKey = (symbol: string) => symbol.trim().toUpperCase();

// netPositionCharges: adds the swap and the commission of one position.
// NOTE: nothing in this file calls this helper right now.
// Live ticks recalculate only price profit. Swap and commission are already
// part of open-position net P/L, so keep them once when rebuilding floating P/L.
const netPositionCharges = (position: PositionItem): number =>
  // "Number(x) || 0" means: turn x into a number, and use 0 if it is missing or not a number.
  (Number(position.swap) || 0) + (Number(position.commission) || 0);

// derivePriceToPnlFactor: how much money (in account currency) the position
// gains or loses when the price moves by 1.
// NOTE: nothing in this file calls this helper right now. It is kept for reference.
/**
 * Account-currency P&L per unit of price move for a position.
 *
 * A raw `volume * contractSize` factor is computed in the symbol's QUOTE
 * currency, so it is only correct when that equals the account currency. For
 * USDJPY, EURGBP, XAUUSD, indices, crypto, etc. it silently under/over-states
 * floating P&L. Instead we reverse-engineer the factor from the server's
 * authoritative snapshot `(pnl - swap - commission) / priceDelta` — this
 * implicitly carries the contract size AND the quote→account FX conversion the
 * broker already applied. `volume * contractSize` is only the last-resort
 * fallback for a position that has not moved from its open price yet (so no
 * calibration signal exists, and its P&L is ~0 anyway).
 *
 * This mirrors `derivePriceToPnlFactor` in features/trade/livePositionMetrics.ts
 * (the canonical per-row implementation); keep the two in sync.
 */
const derivePriceToPnlFactor = (
  // position = the open trade.
  position: PositionItem,

  // direction = +1 for a buy trade, -1 for a sell trade.
  direction: number,

  // volume = the size of the trade in lots.
  volume: number,

  // contractSize = units per lot for this symbol.
  contractSize: number,
): number => {
  // The swap fee of the position (0 if missing).
  const swap = Number(position.swap) || 0;

  // The commission fee of the position (0 if missing).
  const commission = Number(position.commission) || 0;

  // Profit that came only from the price move: total pnl minus the two fees.
  const basePnl = (Number(position.pnl) || 0) - swap - commission;

  // The current price that the server sent in its snapshot.
  const snapshotPrice = Number(position.currentPrice);

  // The price at which the trade was opened.
  const openPrice = Number(position.openPrice);

  // How far the price moved in the trade's favour (a negative value means against it).
  const snapshotDelta = (snapshotPrice - openPrice) * direction;

  // Use the server numbers only when the price really moved (the move is a real
  // number and is bigger than the smallest possible number).
  if (Number.isFinite(snapshotDelta) && Math.abs(snapshotDelta) > Number.EPSILON) {
    // factor = profit divided by the price move = money per 1 unit of price.
    const factor = basePnl / snapshotDelta;

    // Use it only if it is a real number and not zero.
    if (Number.isFinite(factor) && factor !== 0) {
      return factor;
    }
  }

  // Fallback when the price did not move yet: volume multiplied by contract size.
  return volume * contractSize;
};

// ---- buildContractSizeMap ---------------------------------------------------
// Turns a list of instruments into a lookup table: { SYMBOL: contractSize }.
export function buildContractSizeMap(
  // If no list is given, an empty list is used.
  instruments: InstrumentContractSpec[] = [],
): Record<string, number> {
  // Go through the instruments one by one and fill the table "acc".
  return instruments.reduce<Record<string, number>>((acc, instrument) => {
    // The standard symbol name is the key of the table.
    const key = normalizeSymbolKey(instrument.symbol);

    // The contract size as a number.
    const size = Number(instrument.contractSize);

    // Keep it only when the symbol is not empty and the size is a real number above 0.
    if (key && Number.isFinite(size) && size > 0) {
      // Store it in the table.
      acc[key] = size;
    }

    // Give the table to the next round of the loop.
    return acc;

  // The loop starts with an empty table {}.
  }, {});
}

// ---- calculateFloatingPnlFromTick -------------------------------------------
// Returns the total floating profit/loss of all open positions.
/**
 * Returns the sum of backend-reported position P/L values without recalculating
 * profit from frontend ticks or contract sizes.
 */
export function calculateFloatingPnlFromTick({
  // positions = the list of open trades.
  positions,

  // tick is renamed to _tick. The "_" shows that it is not used.
  tick: _tick,

  // contractSizes is renamed to _contractSizes. It is also not used.
  contractSizes: _contractSizes,
}: {
  positions: PositionItem[];
  tick: EquityTick;
  contractSizes?: Record<string, number>;
}): number {
  // "void x" does nothing. It only tells the code checker that we know x is unused.
  void _tick;
  void _contractSizes;

  // Add up the pnl of every position. Start from 0. A missing pnl counts as 0.
  return positions.reduce((sum, position) => sum + (Number(position.pnl) || 0), 0);
}

// ---- calculateEquityFromTick -------------------------------------------------
// Returns two numbers: { equity, floating }.
/**
 * Preserves backend-reported floating P/L and balance without frontend tick
 * recalculation.
 */
export function calculateEquityFromTick({
  // balance = the account balance.
  balance,

  // positions = the list of open trades.
  positions,

  // tick = the new price (passed on, but it does not change the result).
  tick,

  // contractSizes = lookup table of contract sizes (also does not change the result).
  contractSizes,
}: {
  balance: number;
  positions: PositionItem[];
  tick: EquityTick;
  contractSizes?: Record<string, number>;
}): { equity: number; floating: number } {
  // If the balance is not a real number (NaN or Infinity), use 0.
  const numericBalance = Number.isFinite(balance) ? balance : 0;

  // floating = the sum of the backend pnl of all positions (function above).
  const floating = calculateFloatingPnlFromTick({ positions, tick, contractSizes });

  return {
    // floating profit/loss.
    floating,

    // equity is returned as the balance itself. The floating amount is NOT added here.
    equity: numericBalance,
  };
}
