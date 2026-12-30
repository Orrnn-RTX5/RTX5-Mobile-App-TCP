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

// Makes a symbol name standard: trims the spaces and uses capital letters, so
// " eurusd " and "EURUSD" are treated as the same symbol.
const normalizeSymbolKey = (symbol: string) => symbol.trim().toUpperCase();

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
