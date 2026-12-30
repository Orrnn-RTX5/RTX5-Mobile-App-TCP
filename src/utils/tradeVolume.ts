// ============================================================================
// FILE: src/utils/tradeVolume.ts
// WHAT THIS FILE DOES (IN SIMPLE WORDS):
//   Provides lot-size (trade volume) bounds resolution, step snapping,
//   validation, `+`/`-` stepper incrementing, fixed-decimal string formatting,
//   and live text-input sanitization for trading forms.
//
// HOW IT CONNECTS TO THE UI:
//   - Used directly by the Order Ticket screen, Chart quick-trade volume pill,
//     and partial-close modals:
//     * `sanitizeTradeVolumeDraft` filters keystrokes as the user types in the
//       lot-size `<TextInput>`.
//     * `incrementTradeVolume` powers the `-` and `+` volume stepper buttons.
//     * `isValidTradeVolume` highlights invalid manually-typed lots in red and
//       disables the Buy/Sell execution buttons (MT5 behavior).
//     * `formatTradeVolume` formats the normalized lot value back into the UI
//       text field when focus blurs or a stepper button is tapped.
//   - Internal numeric parsing and decimal counting helpers are pure math
//     utilities.
// ============================================================================

// Optional symbol-specific volume constraints supplied by the backend symbol specification.
export type TradeVolumeBounds = {
  // Minimum allowed lot size for the symbol (e.g., 0.01).
  minVolume?: number | null;

  // Maximum allowed lot size for the symbol (e.g., 100).
  maxVolume?: number | null;

  // Allowed increment step between lot sizes (e.g., 0.01).
  stepVolume?: number | null;
};

// Default starting and minimum lot size (0.01 micro-lot) when the symbol spec is missing.
export const DEFAULT_TRADE_VOLUME = 0.01;

// Fallback maximum lot size (100 standard lots) when the symbol spec is missing.
export const FALLBACK_MAX_TRADE_VOLUME = 100;

// Fallback volume step size (0.01 lot) when the symbol spec is missing.
export const FALLBACK_TRADE_VOLUME_STEP = 0.01;

// Pure helper: safely converts an unknown number or numeric string into a finite number, or `null` if invalid.
function toFiniteNumber(value: unknown): number | null {
  // Fast path for finite JavaScript numbers.
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  // If given a non-empty string, parse it and check whether the result is finite.
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  // Anything else (`null`, `undefined`, `NaN`, empty string, non-numeric string) returns `null`.
  return null;
}

// Pure helper: counts the number of decimal places in a standard decimal number representation.
function countDecimals(value: number) {
  // Convert the number to its string representation.
  const normalized = value.toString();

  // Whole numbers have 0 decimal places.
  if (!normalized.includes('.')) {
    return 0;
  }

  // Return the length of the fractional substring after the decimal point.
  return normalized.split('.')[1]?.length ?? 0;
}

// Pure helper: rounds a number to `[0, 6]` decimal places to eliminate IEEE-754 floating-point drift.
function roundToDecimals(value: number, decimals: number) {
  return Number(value.toFixed(Math.min(Math.max(decimals, 0), 6)));
}

// Resolves optional backend volume bounds into guaranteed positive `minVolume`, `maxVolume`, `stepVolume`, and display `decimals`.
export function resolveTradeVolumeBounds(bounds?: TradeVolumeBounds) {
  // Parse `minVolume` and fall back to `DEFAULT_TRADE_VOLUME` (0.01) if missing or non-positive.
  const rawMin = toFiniteNumber(bounds?.minVolume);
  const minVolume = rawMin !== null && rawMin > 0 ? rawMin : DEFAULT_TRADE_VOLUME;

  // Parse `maxVolume`, fall back to 100 if missing/non-positive, and ensure `maxVolume >= minVolume`.
  const rawMax = toFiniteNumber(bounds?.maxVolume);
  const maxVolume = Math.max(rawMax !== null && rawMax > 0 ? rawMax : FALLBACK_MAX_TRADE_VOLUME, minVolume);

  // Parse `stepVolume` and fall back to `FALLBACK_TRADE_VOLUME_STEP` (0.01) if missing or non-positive.
  const rawStep = toFiniteNumber(bounds?.stepVolume);
  const stepVolume = rawStep !== null && rawStep > 0 ? rawStep : FALLBACK_TRADE_VOLUME_STEP;

  // Display at least 2 decimal places (e.g. `0.01`), or more if `minVolume`/`stepVolume` requires finer precision.
  const decimals = Math.max(countDecimals(minVolume), countDecimals(stepVolume), 2);

  // Return the resolved volume specification object.
  return {
    minVolume,
    maxVolume,
    stepVolume,
    decimals,
  };
}

// Clamps an arbitrary input value into `[minVolume, maxVolume]` and snaps it to the nearest valid `stepVolume` multiple.
export function normalizeTradeVolume(value: unknown, bounds?: TradeVolumeBounds) {
  // Resolve the active symbol bounds and precision.
  const { minVolume, maxVolume, stepVolume, decimals } = resolveTradeVolumeBounds(bounds);

  // Parse the input value into a finite number.
  const parsed = toFiniteNumber(value);

  // If the input cannot be parsed as a number, default to `minVolume`.
  if (parsed === null) {
    return minVolume;
  }

  // Clamp the raw number into `[minVolume, maxVolume]`.
  const clamped = Math.min(maxVolume, Math.max(minVolume, parsed));

  // Compute how many whole steps above `minVolume` the clamped value sits.
  const offset = Math.round((clamped - minVolume) / stepVolume);

  // Reconstruct the stepped volume from `minVolume`.
  const stepped = minVolume + offset * stepVolume;

  // Round away floating-point noise and clamp once more to guarantee `[minVolume, maxVolume]`.
  return Math.min(maxVolume, Math.max(minVolume, roundToDecimals(stepped, decimals)));
}

// True only when `value` is a tradeable lot for these bounds: within
// [min, max] AND an exact multiple of the step. Used by the UI to flag a manually-typed
// lot (MT5-style) and disable Buy/Sell buttons instead of silently snapping it.
export function isValidTradeVolume(value: unknown, bounds?: TradeVolumeBounds) {
  // Parse the candidate lot value.
  const parsed = toFiniteNumber(value);

  // Non-numeric or empty inputs are invalid.
  if (parsed === null) {
    return false;
  }

  // Resolve the symbol's min, max, and step bounds.
  const { minVolume, maxVolume, stepVolume } = resolveTradeVolumeBounds(bounds);

  // Reject values outside `[minVolume, maxVolume]` (allowing `1e-9` tolerance for float representation).
  if (parsed < minVolume - 1e-9 || parsed > maxVolume + 1e-9) {
    return false;
  }

  // Calculate how many steps lie between `minVolume` and `parsed`.
  const steps = (parsed - minVolume) / stepVolume;

  // Accept only if `steps` is within `1e-6` of an integer multiple of `stepVolume`.
  return Math.abs(steps - Math.round(steps)) <= 1e-6;
}

// Powers UI `-` (`direction = -1`) and `+` (`direction = 1`) volume stepper buttons by adding one step and normalizing.
export function incrementTradeVolume(value: unknown, direction: -1 | 1, bounds?: TradeVolumeBounds) {
  // Read the resolved `stepVolume`.
  const { stepVolume } = resolveTradeVolumeBounds(bounds);

  // Add or subtract one step from the current value (or `DEFAULT_TRADE_VOLUME` if empty) and snap/clamp.
  return normalizeTradeVolume((toFiniteNumber(value) ?? DEFAULT_TRADE_VOLUME) + direction * stepVolume, bounds);
}

// Formats a volume value into a fixed-decimal string (e.g., `"0.01"`) for display in UI volume inputs and badges.
export function formatTradeVolume(value: unknown, bounds?: TradeVolumeBounds) {
  // Determine how many decimal places the symbol's lot format uses.
  const { decimals } = resolveTradeVolumeBounds(bounds);

  // Normalize the value first, then format with fixed decimal places.
  return normalizeTradeVolume(value, bounds).toFixed(decimals);
}

// Sanitizes live user keystrokes in the UI volume `<TextInput>` by supporting European decimal commas and grouped thousands without concatenating past a second separator.
export function sanitizeTradeVolumeDraft(input: string) {
  const cleaned = input.trim().replace(/[^0-9.,]/g, '');
  if (!cleaned) {
    return '';
  }

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (!hasComma && !hasDot) {
    return cleaned;
  }

  // When both `,` and `.` appear, only collapse valid thousands grouping (e.g. "1,234.56" or "1.234,56" -> "1234.56").
  if (hasComma && hasDot) {
    const decimalSep = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.') ? ',' : '.';
    const groupSep = decimalSep === ',' ? '.' : ',';
    const parts = cleaned.split(decimalSep);
    if (parts.length === 2) {
      const [intPart = '', fracPart = ''] = parts;
      const groupPattern = groupSep === '.' ? /^\d{1,3}(?:\.\d{3})+$/ : /^\d{1,3}(?:,\d{3})+$/;
      if (groupPattern.test(intPart)) {
        const plainInt = groupSep === '.' ? intPart.replace(/\./g, '') : intPart.replace(/,/g, '');
        return `${plainInt}.${fracPart}`;
      }
    }

    // Ambiguous mixed separators (e.g. "0,5.3", "0.5,"): normalize the first separator to `.` and truncate at the second.
    const [head = '', firstFrac = ''] = cleaned.replace(/,/g, '.').split('.');
    return `${head}.${firstFrac}`;
  }

  // Single separator type only: keep at most one `.` and truncate at the second separator (never concatenate "0,5,3" -> "0.53" or "1.2.3" -> "1.23").
  const sep = hasComma ? ',' : '.';
  const [head = '', firstFrac = ''] = cleaned.split(sep);
  return `${head}.${firstFrac}`;
}
