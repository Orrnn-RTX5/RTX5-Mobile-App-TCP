/*
 * ============================================================================
 * FILE: tradeSide.ts
 * FOLDER: src/domain
 * ============================================================================
 *
 * WHAT THIS FILE DOES
 * A trade has a "side": you either BUY or you SELL. This file is the one place
 * in the app that says which side names are allowed. It also gives small
 * helper functions to check and clean up a side value that comes from
 * somewhere else (a button, the server, a saved setting).
 *
 * WHY IT EXISTS
 * Sending an order with the wrong side would buy when the user wanted to sell.
 * So every part of the app uses these helpers instead of comparing loose text
 * like "Buy" or " SELL " by hand.
 *
 * HOW IT WORKS (short version)
 * 1. TRADE_SIDE holds the two allowed words: 'buy' and 'sell'.
 * 2. isTradeSide(value)        -> true only if the value is exactly one of them.
 * 3. normalizeTradeSide(value) -> cleans up text ("  BUY " becomes 'buy') and
 *                                 gives back null when it is not a valid side.
 * 4. assertTradeSide(value)    -> same clean-up, but stops with an error when
 *                                 the value is not a valid side.
 */

// ----------------------------------------------------------------------------
// TRADE_SIDE
// The only two side names the app accepts. Other files write TRADE_SIDE.buy
// instead of typing the text 'buy' again, so a spelling mistake cannot happen.
// ----------------------------------------------------------------------------
export const TRADE_SIDE = {
  // The side used when the user wants to buy.
  buy: 'buy',

  // The side used when the user wants to sell.
  sell: 'sell',

  // "as const" (next line) freezes the values, so TypeScript knows they are
  // exactly 'buy' and 'sell' and not just "any text".
} as const;

// ----------------------------------------------------------------------------
// TradeSide (a type)
// A type that means: "the text 'buy' or the text 'sell', nothing else".
// It is built from TRADE_SIDE above, so if a side is ever added there, this
// type picks it up automatically.
// ----------------------------------------------------------------------------
export type TradeSide = (typeof TRADE_SIDE)[keyof typeof TRADE_SIDE];

// ----------------------------------------------------------------------------
// TRADE_SIDE_VALUES
// The same two sides as a list: ['buy', 'sell'].
// Handy when code needs to go through every side one by one.
// "readonly" means other code is not allowed to change this list.
// ----------------------------------------------------------------------------
export const TRADE_SIDE_VALUES: readonly TradeSide[] = [TRADE_SIDE.buy, TRADE_SIDE.sell];

// ----------------------------------------------------------------------------
// isTradeSide
// Question it answers: "Is this value exactly 'buy' or exactly 'sell'?"
// Input:  any value at all (text, a number, nothing...).
// Output: true or false.
// The "value is TradeSide" part tells TypeScript that after a true answer it
// can safely treat the value as a TradeSide.
// ----------------------------------------------------------------------------
export function isTradeSide(value: unknown): value is TradeSide {
  // True only when the value matches one of the two allowed words exactly.
  // 'Buy' or ' buy' give false here - this function does no clean-up.
  return value === TRADE_SIDE.buy || value === TRADE_SIDE.sell;
}

// ----------------------------------------------------------------------------
// normalizeTradeSide
// Cleans up a side value and gives it back only if it is valid.
// Input:  any value (often text from a button or the server, like " BUY ").
// Output: 'buy' or 'sell' when valid, otherwise null (meaning "not a side").
// Examples: "  SELL " -> 'sell'      "hold" -> null      42 -> null
// ----------------------------------------------------------------------------
export function normalizeTradeSide(value: unknown): TradeSide | null {
  // Step 1: tidy the value.
  // If it is text: remove spaces at both ends and make it lower-case.
  // If it is not text: leave it as it is (it will fail the check in step 2).
  const normalized =
    typeof value === 'string'
      ? value.trim().toLowerCase()
      : value;

  // Step 2: keep the tidy value only if it is a real side, otherwise give null.
  return isTradeSide(normalized) ? normalized : null;
}

// ----------------------------------------------------------------------------
// assertTradeSide
// Same clean-up as normalizeTradeSide, but strict: a wrong value is treated as
// a mistake, and the code stops with an error instead of giving back null.
// Use it right before something important (like placing an order), where
// carrying on with a wrong side would be dangerous.
// Input:  any value.
// Output: 'buy' or 'sell'. Throws an Error when the value is not a valid side.
// ----------------------------------------------------------------------------
export function assertTradeSide(value: unknown): TradeSide {
  // Clean the value. "side" is now 'buy', 'sell' or null.
  const side = normalizeTradeSide(value);

  // A valid side was found, so hand it back.
  if (side) {
    return side;
  }

  // No valid side: stop here and say which value was wrong.
  throw new Error(`Invalid trade side: ${String(value)}`);
}
