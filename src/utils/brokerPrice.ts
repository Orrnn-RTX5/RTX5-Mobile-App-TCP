// ============================================================================
// FILE: src/utils/brokerPrice.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Formats a trading price using the instrument's exact broker decimal precision
//   (`digits` between 0 and 10), preserving trailing zeros, or returns an
//   em-dash placeholder (`—`) if the price or digit count is invalid.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used by Order Ticket, Modify/Close Position screens, and Symbol Details
//     where prices must be displayed at the instrument's exact tick precision.
// ============================================================================

/** Trading price values follow the active instrument's backend decimal digits, including trailing zeros. */
export function formatBrokerPrice(value: number, digits: number, placeholder = '—'): string {
  // Format with `toFixed(digits)` when `value` is finite and `digits` is an integer in [0, 10]; otherwise return `placeholder`.
  return Number.isFinite(value) && Number.isInteger(digits) && digits >= 0 && digits <= 10
    ? value.toFixed(digits) : placeholder;
}
