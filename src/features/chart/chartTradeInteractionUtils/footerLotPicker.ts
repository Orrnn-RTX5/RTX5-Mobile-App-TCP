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

// Quick buttons change the lot by 1, 10 or 50 steps.
const FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS = [1, 10, 50] as const;

// The grid in "absolute" mode shows 10 values, each 10 steps apart (for example 0.1, 0.2 ... 1.0
// when the step is 0.01).
const FOOTER_LOT_PICKER_GRID_MULTIPLIER = 10;
const FOOTER_LOT_PICKER_GRID_ENTRY_COUNT = 10;

/**
 * Picker mode: pick a lot directly, or pick an amount to add or to take away.
 */
export type FooterLotPickerMode = 'absolute' | 'increase' | 'decrease';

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
 * Builds the quick buttons of the lot picker (1, 10 and 50 steps). In "absolute" mode each button
 * shows the real change after the lot is kept inside the bounds; buttons that would change
 * nothing, or give the same lot as another button, are left out. In "increase" / "decrease" mode
 * each button shows the asked change with its sign.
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

  // One button per step count.
  for (const multiplier of FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS) {
    // How much this button changes the lot: negative in "decrease" mode.
    const rawAmount = roundLotPickerAmount(resolved.stepVolume * multiplier, resolved.decimals);
    const signedAmount = mode === 'decrease' ? -rawAmount : rawAmount;

    // The lot after the change, kept inside the bounds, and the real change that gives.
    const nextValue = normalizeTradeVolume(currentValue + signedAmount, bounds);
    const actualAmount = roundLotPickerAmount(nextValue - currentValue, resolved.decimals);

    // The text shows the real change in "absolute" mode, the asked change otherwise.
    const labelAmount = mode === 'absolute' ? actualAmount : signedAmount;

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
 * Builds the grid values of the lot picker. "absolute" mode: up to 10 lots, 10 steps apart, inside
 * the allowed range. "increase" / "decrease" mode: amounts to add or take away, starting at the
 * quick button the user chose and counting up through that range (for example 1 to 10 steps, or 10
 * to 100 steps).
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

  // "increase" / "decrease" mode: add or take away.
  const direction = mode === 'decrease' ? -1 : 1;

  // The step count of the chosen quick button (1 when none is chosen), as a whole number of at
  // least 1.
  const selectedMultiplier =
    typeof selectedQuickMultiplier === 'number' && Number.isFinite(selectedQuickMultiplier)
      ? Math.max(1, Math.floor(selectedQuickMultiplier))
      : FOOTER_LOT_PICKER_QUICK_ADJUSTMENT_MULTIPLIERS[0];

  // Count in steps of the chosen button's size class (1 for 1, 10 for 10 or 50) up to ten of those
  // (10 or 100 steps).
  const rangeStep = Math.max(1, Math.pow(10, Math.floor(Math.log10(selectedMultiplier))));
  const startMultiplier = selectedMultiplier;
  const endMultiplier = rangeStep * FOOTER_LOT_PICKER_GRID_MULTIPLIER;

  // One grid value per step count: the amount, the lot it gives (kept inside the bounds) and the
  // signed text.
  for (let multiplier = startMultiplier; multiplier <= endMultiplier; multiplier += rangeStep) {
    const amount = roundLotPickerAmount(resolved.stepVolume * multiplier, resolved.decimals);
    const candidate = normalizeTradeVolume(currentValue + direction * amount, bounds);
    const displayAmount = roundLotPickerAmount(direction * amount, resolved.decimals);

    // Skip doubles.
    if (seen.has(multiplier)) {
      continue;
    }

    seen.add(multiplier);
    values.push({
      key: `${mode}:${selectedMultiplier}:${multiplier}:${candidate}`,
      label: formatSignedTradeVolumePickerLabel(displayAmount, bounds),
      value: candidate,
      multiplier,
      rangeMultiplier: multiplier,
    });
  }

  return values;
}
