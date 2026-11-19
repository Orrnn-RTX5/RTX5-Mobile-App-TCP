// ============================================================================
// FILE: src/utils/exactBackendValue.ts
// ============================================================================
//
// WHAT THIS FILE DOES (in simple words):
//   Formats a backend numeric or string value into a plain decimal string
//   without rounding or truncating any server-supplied digits, expanding
//   scientific notation (like `1e-9`) into standard decimal form.
//
//   HOW IT CONNECTS TO THE UI:
//   - Used by trade execution receipts, deal/order history detail rows, and
//     commission/swap/contract-size readouts where exact backend precision
//     must be shown on screen without client rounding.
// ============================================================================

/** Preserve server precision for execution results and calculated amounts. */
export function formatExactBackendValue(value: unknown, placeholder = '--'): string {
  // Only numbers and strings can represent exact backend numeric values.
  if (typeof value !== 'number' && typeof value !== 'string') return placeholder;
  const text = String(value).trim();

  // Validate that the text is a well-formed finite decimal or scientific-notation number.
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text))) return placeholder;

  // If not in scientific notation, return the trimmed decimal text verbatim.
  const match = /^([+-]?)(\d+)(?:\.(\d+))?e([+-]?\d+)$/i.exec(text);
  if (!match) return text;

  // Expand scientific notation (`sign`, `whole`, `fraction`, `exponent`) into a plain decimal string.
  const [, sign, whole, fraction = '', exponent] = match;
  const digits = whole + fraction;
  const index = whole.length + Number(exponent);
  if (index <= 0) return `${sign}0.${'0'.repeat(-index)}${digits}`;
  if (index >= digits.length) return sign + digits + '0'.repeat(index - digits.length);

  return `${sign}${digits.slice(0, index)}.${digits.slice(index)}`;
}
