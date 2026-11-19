// =============================================================================
// FILE: calculatorInput.ts
//
// What this file does:
// Helpers for the plus and minus buttons in the trading calculator on the chart. When the user
// taps plus or minus next to a price or volume field, the value moves by one step (for example one
// price tick such as 0.00001 for EURUSD).
//
// Main pieces, in order:
// 1. resolveCalculatorPriceStep: finds the smallest price step of a symbol from its details.
// 2. stepCalculatorInput: moves the typed value one step up or down and returns it as text.
//
// Used by the trading calculator screen.
// =============================================================================

// Helpers to read a positive number from typed text and to count decimals of a price step.
import { parsePositiveDecimalInput } from '../../utils/decimalInput';
import { resolveDecimalsFromPriceStep } from '../../utils/pricePrecision';

/**
 * Finds the price step of a symbol. It tries the tick size first, then the point size. If both are
 * missing it builds the step from the number of digits (5 digits gives 0.00001). Returns undefined
 * when nothing usable is known.
 */
export function resolveCalculatorPriceStep(meta: {
  tickSize?: number; point?: number; digits?: number;
} | undefined): number | undefined {
  // Use the first of tick size or point that is a real number above 0.
  for (const step of [meta?.tickSize, meta?.point]) {
    if (typeof step === 'number' && Number.isFinite(step) && step > 0) return step;
  }

  // Fall back to the digit count, but only a whole number from 0 to 8.
  const digits = meta?.digits;

  return typeof digits === 'number' && Number.isInteger(digits) && digits >= 0 && digits <= 8
    ? 10 ** -digits : undefined;
}

/**
 * Moves the value in a calculator field one step up (direction 1) or down (direction -1). The
 * result stays between the minimum (by default one step) and the maximum. Returns the new value as
 * text, or undefined when the field cannot be stepped.
 */
export function stepCalculatorInput(
  value: string,
  direction: -1 | 1,
  step: number | undefined,
  fallback?: number,
  minimum = step,
  maximum = Infinity,
): string | undefined {
  // No usable step is known for this symbol, so the buttons do nothing.
  if (step === undefined || !Number.isFinite(step) || step <= 0) return undefined;

  // Read the typed value. If the field is empty, start from the fallback value (for example the
  // live price).
  const current = value.trim() ? parsePositiveDecimalInput(value) : fallback;

  // The text is not a positive number and there is no fallback, so do nothing.
  if (current === undefined || !Number.isFinite(current) || current <= 0) return undefined;

  // Add or remove one step, then keep the result inside the allowed range.
  const next = Math.min(maximum, Math.max(minimum ?? step, current + direction * step));
  if (!Number.isFinite(next) || next <= 0) return undefined;

  // Write the result with as many decimals as the step or the minimum needs (for example five
  // decimals for a 0.00001 step), so no digit is lost or rounded away.
  const decimals = Math.max(resolveDecimalsFromPriceStep(step) ?? 0,
    resolveDecimalsFromPriceStep(minimum) ?? 0);

  return next.toFixed(decimals);
}
