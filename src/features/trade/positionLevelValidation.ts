// =============================================================================
// FILE: src/features/trade/positionLevelValidation.ts
//
// WHAT THIS FILE DOES (in simple words):
// Validates a proposed Stop Loss (SL) or Take Profit (TP) price change on an
// open position before sending it to the broker. Returns `null` if the price is
// valid, or a plain-English error message explaining why the broker would
// reject it.
//
// RULES CHECKED:
// - `0` means "remove SL/TP", unless the existing level is currently locked
//   inside the broker's freeze distance.
// - Non-zero prices must fall on an exact multiple of the symbol's `tickSize`.
// - The price must be on the correct side of the current liquidation quote
//   (Bid for BUY positions, Ask for SELL positions) — validated against live
//   Bid/Ask rather than entry price so profitable trailing Stop Losses work.
// - The price must stay outside both the broker's `stopsLevel` and `freezeLevel`.
//
// WORDS USED:
// - Stops level: Minimum distance (in points) from the live market price where
//   the broker allows placing a new SL or TP.
// - Freeze level: Distance (in points) around the live market price where an
//   existing SL/TP is too close to execution and can no longer be edited/removed.
// =============================================================================

// Validates a proposed SL/TP price change against broker tick size, side of market, stops level, and freeze level.
export function validatePositionLevelChange(input: {
  side: 'buy' | 'sell'; role: 'sl' | 'tp'; proposed: number; previous: number;
  marketPrice: number; tickSize: number; point?: number; stopsLevel?: string | number; freezeLevel?: string | number;
}): string | null {
  const { proposed, previous, marketPrice, role, side, tickSize } = input;

  // Unchanged values need no validation; negative or non-finite prices are rejected immediately.
  if (proposed === previous) return null;
  if (!Number.isFinite(proposed) || proposed < 0) return 'Enter a valid protection price, or zero to remove it.';

  // Ensure we have a live closing quote and valid broker tick/point sizes before checking distances.
  const point = input.point && input.point > 0 ? input.point : tickSize;
  const stopPoints = Number(input.stopsLevel);
  const freezePoints = Number(input.freezeLevel);
  const hasFreeze = Number.isFinite(freezePoints) && freezePoints > 0;
  if (!(marketPrice > 0) || (proposed > 0 && !(tickSize > 0)) || (hasFreeze && !(point > 0))) {
    return 'A broker tick size and live liquidation quote are required.';
  }

  // Block editing or removing an existing level if the market is already inside the broker's freeze zone.
  const freeze = hasFreeze ? freezePoints * point : 0;
  if (previous > 0 && freeze > 0 && Math.abs(previous - marketPrice) <= freeze + tickSize * 1e-7) {
    return 'This level is inside the broker freeze distance and cannot be changed or removed.';
  }

  // `0` removes the SL/TP; otherwise enforce exact tick-size alignment.
  if (proposed === 0) return null;
  if (Math.abs(proposed / tickSize - Math.round(proposed / tickSize)) > 1e-6) return 'The protection price must match the broker tick size.';

  // Validate against Bid/Ask, not the executed entry: profitable trailing SLs are valid.
  const direction = (side === 'buy' ? 1 : -1) * (role === 'tp' ? 1 : -1);
  const distance = direction * (proposed - marketPrice);
  if (!(distance > tickSize * 1e-7)) return `${role.toUpperCase()} is on the wrong side of the current ${side === 'buy' ? 'Bid' : 'Ask'}.`;

  // Confirm the new price stays at least stopsLevel/freezeLevel away from the live quote.
  const stop = Number.isFinite(stopPoints) && stopPoints > 0 ? stopPoints * point : 0;
  if (distance + tickSize * 1e-7 < Math.max(stop, freeze)) return 'The protection price is inside the broker stop/freeze distance.';

  return null;
}
