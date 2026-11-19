// ============================================================================
// FILE: src/utils/decimalInput.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Parses a user-typed string from a mobile decimal keypad into a positive
//   finite number, treating a single comma (`,`) or dot (`.`) as the decimal
//   point and rejecting zero, negative numbers, or multiple separators.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used by Order Ticket, Modify Position, Close Position, and Chart trade
//     sheets to parse lot volume, Stop Loss, Take Profit, and pending order
//     price `TextInput` fields across iOS and Android locales.
// ============================================================================

/** Decimal keypad input: comma or dot is a decimal separator, never grouping. */
export function parsePositiveDecimalInput(value: string): number | undefined {
  // Trim whitespace and replace the first comma with a dot so European decimal keypads work identically.
  const normalized = value.trim().replace(',', '.');

  // Require digits with at most one decimal point (e.g. "1.25", ".005", "12."); reject multiple commas/dots or exponents.
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return undefined;
  const number = Number(normalized);

  // Return the parsed number only if it is finite and strictly greater than 0.
  return Number.isFinite(number) && number > 0 ? number : undefined;
}
