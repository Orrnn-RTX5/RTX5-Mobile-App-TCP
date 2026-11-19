// =============================================================================
// FILE: pricePresentation.ts
//
// Splits a price text into two parts for the chart Buy / Sell buttons, the way MT5 shows prices:
// the last two decimal digits are drawn bigger than the rest (for example "1.085" + "42"). Used by
// the price text inside ChartTradeButtons.
// =============================================================================

/**
 * The two parts of the price: the normal-size start and the big last digits.
 */
export type FormattedChartTradePriceParts = Readonly<{
  leading: string;
  trailing: string;
}>;

// Splits a price text such as "1.08542" into "1.085" and "42".
/**
 * Split only fractional digits from the complete price readout.
 * MT5 emphasizes at most the final two decimals; zero- and one-decimal
 * instruments remain valid and placeholders are left untouched.
 */
export function splitFormattedChartTradePrice(
  formattedPrice: string,
): FormattedChartTradePriceParts {
  // Find the decimal point and count the digits after it.
  const decimalIndex = formattedPrice.lastIndexOf('.');
  const fractionalDigitCount = decimalIndex >= 0
    ? formattedPrice.length - decimalIndex - 1
    : 0;

  // Make at most the last two decimals big (fewer when the price has only one decimal).
  const trailingDigitCount = Math.min(2, Math.max(0, fractionalDigitCount));

  // No decimals (a whole-number price, or a placeholder like "---"): keep the text as it is.
  if (trailingDigitCount === 0) {
    return { leading: formattedPrice, trailing: '' };
  }

  // Cut the text into the start and the last digits.
  return {
    leading: formattedPrice.slice(0, -trailingDigitCount),
    trailing: formattedPrice.slice(-trailingDigitCount),
  };
}
