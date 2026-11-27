// =============================================================================
// FILE: footerLotPicker.ts
//
// Small rule functions for the lot field in the Sell / Lot / Buy row under the chart. The lot
// (also called volume) is the trade size, for example 0.01 or 1.00. Every symbol has a smallest
// lot, a largest lot and a step (the smallest change, often 0.01) - these are the "bounds". The
// user can type a lot, tap the arrows (chevrons) next to the lot, or open the lot picker: a small
// pop-up with quick buttons (for example +0.01, +0.1, +0.5) and a grid of values. The picker has
// three modes: "absolute" (pick a lot directly), "increase" and "decrease" (pick how much to add
// or take away). Functions in order:
// - resolveFooterLotCommitDraft: which typed text to save as the new lot;
// - resolveFooterLotChevronState: whether the down/up arrows can still change the lot;
// - resolveFooterLotChevronPressBehavior: whether an arrow opens the picker or steps the lot;
// - buildFooterLotPickerQuickAdjustments: the quick buttons of the picker;
// - buildFooterLotPickerValues: the grid values of the picker.
// No React state here. The chart screen and the chart trade controls component call these; the lot
// maths itself (rounding to the step, keeping inside the bounds) comes from the trade volume
// utilities.
// =============================================================================

// Shared lot helpers: format a lot as text, step it up or down, round it to the step and keep it
// inside the bounds, read the bounds, and clean typed lot text.
/**
 * Pure helpers for the footer lot picker UI.
 * Build quick-adjustment buttons, grid value lists, and chevron press behaviour
 * from a (lot, bounds) pair without touching React state.
 */
import {
  formatTradeVolume,
  incrementTradeVolume,
  normalizeTradeVolume,
  resolveTradeVolumeBounds,
  sanitizeTradeVolumeDraft,
  type TradeVolumeBounds,
} from '../../../utils/tradeVolume';

// Quick buttons change the lot by 1, 10, 50 or 100 steps (+0.01, +0.1, +0.5, +1 for 0.01 step).
const FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS = [1, 10, 50, 100] as const;

// The grid in "absolute" mode and fractional "increase" ranges steps in groups of 10.
const FOOTER_LOT_PICKER_GRID_MULTIPLIER = 10;
const FOOTER_LOT_PICKER_GRID_ENTRY_COUNT = 10;

// In the whole-lot (+1) range, list every integer lot continuously from +1 through +100
// (+1, +2, ..., +10, +11, +12, ..., +100), capped by the symbol's maxVolume.
const FOOTER_LOT_PICKER_CONTINUOUS_WHOLE_LOT_MAX = 100;

/**
 * Picker mode: pick a lot directly, or pick a positive amount to add.
 */
export type FooterLotPickerMode = 'absolute' | 'increase';

/**
 * One quick button: a unique key, the text shown (for example "+0.1"), the lot after the tap, and
 * how many steps it moves.
 */
export type FooterLotPickerQuickAdjustment = {
  key: string;
  label: string;
  nextValue: number;
  multiplier: number;
};

/**
 * One grid value: key, text shown, the lot it gives, its step count, and (in increase/decrease
 * mode) the step count used to mark which range is chosen.
 */
export type FooterLotPickerValueOption = {
  key: string;
  label: string;
  value: number;
  multiplier: number;
  rangeMultiplier?: number;
};

// Places where typed lot text may be: a value passed in directly, the latest text kept outside the
// redraw cycle, and the text the screen currently shows.
type FooterLotCommitDraftInput = {
  draftOverride?: string;
  draftRef?: string;
  currentDraft?: string;
};

// The current lot, its bounds, and whether the screen has down/up actions at all.
type FooterLotChevronStateInput = {
  lotSize: number;
  bounds?: TradeVolumeBounds;
  hasDecreaseAction: boolean;
  hasIncreaseAction: boolean;
};

// Whether the screen gave a step action and/or a picker action for the arrows.
type FooterLotChevronPressBehaviorInput = {
  hasStepAction: boolean;
  hasLotPickerAction: boolean;
};

// Lot as short text for the picker: drop useless zeros at the end ("0.10" becomes "0.1", "1.00"
// becomes "1").
const formatTradeVolumePickerLabel = (value: number, bounds?: TradeVolumeBounds) =>
  formatTradeVolume(value, bounds).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');

// Same, with a "+" or "-" in front.
const formatSignedTradeVolumePickerLabel = (value: number, bounds?: TradeVolumeBounds) =>
  `${value > 0 ? '+' : value < 0 ? '-' : ''}${formatTradeVolumePickerLabel(Math.abs(value), bounds)}`;

// Rounds away tiny computer maths errors (like 0.30000000000000004), keeping at least 6 decimals.
const roundLotPickerAmount = (value: number, decimals: number) =>
  Number(value.toFixed(Math.max(decimals, 6)));

/**
 * Chooses the typed lot text to save. It tries the passed-in value, then the latest kept text,
 * then the shown text, and returns the first one that is not empty after cleaning. Returns empty
 * text when there is nothing usable (the caller then keeps the old lot).
 */
export function resolveFooterLotCommitDraft({
  draftOverride,
  draftRef,
  currentDraft,
}: FooterLotCommitDraftInput) {
  const candidates = [draftOverride, draftRef, currentDraft];

  for (const candidate of candidates) {
    // Not given: try the next place.
    if (typeof candidate !== 'string') {
      continue;
    }

    // Clean the text (remove characters that cannot be part of a number).
    const sanitized = sanitizeTradeVolumeDraft(candidate);
    if (sanitized.trim()) {
      return sanitized;
    }
  }

  return '';
}

/**
 * Tells whether the down and up arrows can still change the lot. An arrow is disabled when the lot
 * is already at the smallest / largest value.
 */
export function resolveFooterLotChevronState({
  lotSize,
  bounds,
  hasDecreaseAction,
  hasIncreaseAction,
}: FooterLotChevronStateInput) {
  // Round the lot to a valid value, and allow a tiny tolerance (a thousandth of a step) when
  // comparing.
  const { stepVolume } = resolveTradeVolumeBounds(bounds);
  const normalizedLotSize = normalizeTradeVolume(lotSize, bounds);
  const lotStepEpsilon = stepVolume / 1000;

  // The lot one step down and one step up (kept inside the bounds).
  const nextDecreaseLot = incrementTradeVolume(normalizedLotSize, -1, bounds);
  const nextIncreaseLot = incrementTradeVolume(normalizedLotSize, 1, bounds);

  // An arrow works only if the screen has that action and the step really changes the lot.
  return {
    canDecreaseLot: hasDecreaseAction && nextDecreaseLot < normalizedLotSize - lotStepEpsilon,
    canIncreaseLot: hasIncreaseAction && nextIncreaseLot > normalizedLotSize + lotStepEpsilon,
  };
}

/**
 * Decides what an arrow tap does: open the lot picker (preferred when the screen offers it), step
 * the lot, or nothing.
 */
export function resolveFooterLotChevronPressBehavior({
  hasStepAction,
  hasLotPickerAction,
}: FooterLotChevronPressBehaviorInput) {
  if (hasLotPickerAction) {
    return 'picker';
  }

  if (hasStepAction) {
    return 'step';
  }

  return 'none';
}

/**
 * Builds the positive quick buttons of the lot picker (+0.01, +0.1, +0.5, +1 for 0.01 step).
 * In "absolute" mode each button shows the real change after clamping inside bounds; buttons that
 * would change nothing or duplicate another option are skipped. In "increase" mode each button
 * selects a positive step range up to the symbol's maxVolume.
 */
export function buildFooterLotPickerQuickAdjustments(
  value: number,
  mode: FooterLotPickerMode,
  bounds?: TradeVolumeBounds,
) {
  // Read the bounds, round the current lot, and set a tiny tolerance for comparisons.
  const resolved = resolveTradeVolumeBounds(bounds);
  const currentValue = normalizeTradeVolume(value, bounds);
  const epsilon = resolved.stepVolume / 1000;

  // Lots already offered, to skip doubles.
  const seen = new Set<number>();
  const options: FooterLotPickerQuickAdjustment[] = [];

  // One button per step count (always positive).
  for (let index = 0; index < FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS.length; index += 1) {
    const multiplier = FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS[index];
    const rawAmount = roundLotPickerAmount(resolved.stepVolume * multiplier, resolved.decimals);

    // Do not offer a quick-jump larger than the symbol's max lot (always keep the first step).
    if (index > 0 && rawAmount > resolved.maxVolume + epsilon) {
      continue;
    }

    // The lot after the change, kept inside the bounds, and the real change that gives.
    const nextValue = normalizeTradeVolume(currentValue + rawAmount, bounds);
    const actualAmount = roundLotPickerAmount(nextValue - currentValue, resolved.decimals);

    // The text shows the real change in "absolute" mode, the positive jump amount otherwise.
    const labelAmount = mode === 'absolute' ? actualAmount : rawAmount;

    // The lot is already at the limit, so this button would do nothing: skip it.
    if (mode === 'absolute' && Math.abs(actualAmount) <= epsilon) {
      continue;
    }

    // Another button already gives this lot: skip it.
    if (mode === 'absolute' && seen.has(nextValue)) {
      continue;
    }

    // Remember this lot and add the button.
    seen.add(nextValue);
    options.push({
      key: `${mode}:${multiplier}:${nextValue}`,
      label: formatSignedTradeVolumePickerLabel(labelAmount, bounds),
      nextValue,
      multiplier,
    });
  }

  return options;
}

/**
 * Builds the scrollable values of the lot picker.
 * - "absolute" mode: up to 10 lots, 10 steps apart, inside the allowed range.
 * - "increase" mode: positive amounts to add. Fractional ranges (+0.01..+0.1, +0.1..+1, +0.5..+1)
 *   step in decades; once at whole lots (+1 and above), lists every whole lot continuously from
 *   +1 through +100 (+1, +2, ..., +10, +11, +12, ..., +100), capped by the symbol's maxVolume
 *   (and continuing in clean coarse steps above +100 if maxVolume > 100).
 */
export function buildFooterLotPickerValues(
  value: number,
  mode: FooterLotPickerMode,
  bounds?: TradeVolumeBounds,
  selectedQuickMultiplier?: number,
) {
  // Read the bounds and round the current lot. The set remembers what was already added.
  const resolved = resolveTradeVolumeBounds(bounds);
  const currentValue = normalizeTradeVolume(value, bounds);
  const epsilon = resolved.stepVolume / 1000;
  const seen = new Set<number>();
  const values: FooterLotPickerValueOption[] = [];

  // "absolute" mode: lots in big steps of 10 steps each.
  if (mode === 'absolute') {
    const coarseStep = resolved.stepVolume * FOOTER_LOT_PICKER_GRID_MULTIPLIER;

    // Try 10, 20, 30 ... 100 steps.
    for (let index = 1; index <= FOOTER_LOT_PICKER_GRID_ENTRY_COUNT; index += 1) {
      const candidate = normalizeTradeVolume(coarseStep * index, bounds);

      // Skip lots outside the allowed range and doubles.
      if (candidate < resolved.minVolume || candidate > resolved.maxVolume || seen.has(candidate)) {
        continue;
      }

      seen.add(candidate);
      values.push({
        key: `${mode}:${candidate}`,
        label: formatTradeVolumePickerLabel(candidate, bounds),
        value: candidate,
        multiplier: index,
      });
    }

    // None fitted (for example a very small largest lot): offer at least the smallest lot.
    if (values.length === 0) {
      values.push({
        key: `${mode}:${resolved.minVolume}`,
        label: formatTradeVolumePickerLabel(resolved.minVolume, bounds),
        value: resolved.minVolume,
        multiplier: 1,
      });
    }

    return values;
  }

  // "increase" mode: positive increments only.
  const selectedMultiplier =
    typeof selectedQuickMultiplier === 'number' && Number.isFinite(selectedQuickMultiplier)
      ? Math.max(1, Math.floor(selectedQuickMultiplier))
      : FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS[0];

  // Number of stepVolume units in 1 whole lot (e.g., 100 for 0.01 step, 10 for 0.1 step, 1 for >=1 step).
  const wholeLotMultiplier = resolved.stepVolume >= 1
    ? 1
    : Math.max(1, Math.round(1 / resolved.stepVolume));
  const maxStepMultiplier = Math.max(1, Math.floor((resolved.maxVolume + epsilon) / resolved.stepVolume));

  // Whole-lot ladder (+1, +2, ..., +10, +11, +12, ..., +100 up to maxVolume).
  if (selectedMultiplier >= wholeLotMultiplier) {
    const lotIncrement = Math.max(1, resolved.stepVolume);
    const maxWholeSteps = Math.max(1, Math.floor((resolved.maxVolume + epsilon) / lotIncrement));
    const continuousEnd = Math.min(maxWholeSteps, FOOTER_LOT_PICKER_CONTINUOUS_WHOLE_LOT_MAX);

    const lotAmounts: number[] = [];
    for (let count = 1; count <= continuousEnd; count += 1) {
      lotAmounts.push(roundLotPickerAmount(count * lotIncrement, resolved.decimals));
    }

    // For symbols with maxVolume > 100 lots, append clean coarse steps up to maxVolume so the
    // picker stays fast without rendering thousands of rows.
    if (resolved.stepVolume < 1 && maxWholeSteps > FOOTER_LOT_PICKER_CONTINUOUS_WHOLE_LOT_MAX) {
      const coarseRanges: ReadonlyArray<readonly [number, number, number]> = [
        [110, Math.min(maxWholeSteps, 200), 10],
        [250, Math.min(maxWholeSteps, 500), 50],
        [600, Math.min(maxWholeSteps, 1000), 100],
      ];
      for (const [start, end, step] of coarseRanges) {
        for (let lot = start; lot <= end; lot += step) {
          lotAmounts.push(roundLotPickerAmount(lot, resolved.decimals));
        }
      }
      const maxExact = roundLotPickerAmount(maxWholeSteps * lotIncrement, resolved.decimals);
      if (lotAmounts[lotAmounts.length - 1] !== maxExact) {
        lotAmounts.push(maxExact);
      }
    }

    for (const amount of lotAmounts) {
      const multiplier = Math.max(1, Math.round(amount / resolved.stepVolume));
      if (seen.has(multiplier)) {
        continue;
      }

      seen.add(multiplier);
      const candidate = normalizeTradeVolume(currentValue + amount, bounds);
      values.push({
        key: `${mode}:${wholeLotMultiplier}:${multiplier}:${candidate}`,
        label: formatSignedTradeVolumePickerLabel(amount, bounds),
        value: candidate,
        multiplier,
        // Keep the +1 whole-lot range active when tapping +10, +11, ..., +100 so the list stays
        // in place and the +1 quick pill stays highlighted.
        rangeMultiplier: wholeLotMultiplier,
      });
    }

    return values;
  }

  // Fractional decade ranges (+0.01..+0.1, +0.1..+1, +0.5..+1).
  const rangeStep = Math.max(1, Math.pow(10, Math.floor(Math.log10(selectedMultiplier))));
  const startMultiplier = selectedMultiplier;
  const endMultiplier = Math.min(
    rangeStep * FOOTER_LOT_PICKER_GRID_MULTIPLIER,
    Math.max(startMultiplier, maxStepMultiplier),
  );

  for (let multiplier = startMultiplier; multiplier <= endMultiplier; multiplier += rangeStep) {
    const amount = roundLotPickerAmount(resolved.stepVolume * multiplier, resolved.decimals);
    const candidate = normalizeTradeVolume(currentValue + amount, bounds);

    if (seen.has(multiplier)) {
      continue;
    }

    seen.add(multiplier);
    values.push({
      key: `${mode}:${selectedMultiplier}:${multiplier}:${candidate}`,
      label: formatSignedTradeVolumePickerLabel(amount, bounds),
      value: candidate,
      multiplier,
      rangeMultiplier: multiplier,
    });
  }

  return values;
}
